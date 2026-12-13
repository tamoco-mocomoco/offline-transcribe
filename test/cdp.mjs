// 依存なしの小さな CDP (Chrome DevTools Protocol) クライアント。
// Chrome for Testing (または Chromium) を、拡張を読みこませて立ちあげ、拡張のページで JS を動かす。
// ブラウザの中の通信は、拡張のページ・ワーカー・Service Worker のぶんまで、すべて記録する。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir, homedir, platform } from 'node:os';
import { join } from 'node:path';

// 拡張を --load-extension で読めるのは Chrome for Testing と Chromium (ふつうの Chrome 137 以降は読めない)
export function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const bins = {
    darwin: ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'],
    linux: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
  }[platform()] ?? [];
  const caches = [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')];
  for (const c of caches) {
    if (!existsSync(c)) continue;
    const dirs = readdirSync(c).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]);
    for (const d of dirs) for (const b of bins) if (existsSync(join(c, d, b))) return join(c, d, b);
  }
  const pup = join(homedir(), '.cache/puppeteer/chrome');
  if (existsSync(pup)) {
    for (const d of readdirSync(pup).sort().reverse()) for (const b of bins) if (existsSync(join(pup, d, b))) return join(pup, d, b);
  }
  throw new Error('Chrome for Testing が見つかりません。CHROME にパスを入れてください (例: npx @puppeteer/browsers install chrome@stable)');
}

// パッケージ化されていない拡張の ID は、フォルダのパスの SHA-256 から決まる
export function extensionIdFor(ext) {
  return [...createHash('sha256').update(realpathSync(ext)).digest('hex').slice(0, 32)]
    .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

export async function launch(ext, { headed = false, args = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ote2e-'));
  const proc = spawn(findChrome(), [
    `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required',
    ...(headed ? [] : ['--headless=new']), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('Chrome が立ちあがりません')), 30000);
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on('exit', (c) => reject(new Error(`Chrome が終了しました (${c})`)));
  });
  const b = new Browser(new WebSocket(wsUrl), proc, dir);
  b.ext = ext;
  await new Promise((r, j) => { b.ws.onopen = r; b.ws.onerror = j; });
  // 新しいページ・ワーカーには、動きだす前につないで通信を記録する
  await b.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  await b.send('Target.setDiscoverTargets', { discover: true });
  return b;
}

class Browser {
  constructor(ws, proc, dir) {
    Object.assign(this, { ws, proc, dir, id: 0, pending: new Map(), handlers: [], sessions: new Map(), requests: [] });
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result);
        return;
      }
      if (m.method === 'Target.attachedToTarget') this.#attached(m.params, m.sessionId);
      if (m.method === 'Network.requestWillBeSent') {
        this.requests.push({ url: m.params.request.url, from: this.sessions.get(m.sessionId)?.url ?? '' });
      }
      for (const h of this.handlers) h(m);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }
  async #attached({ sessionId, targetInfo, waitingForDebugger }, parent) {
    this.sessions.set(sessionId, targetInfo);
    try {
      // ワーカーの中で作られたワーカーにもつなぐ
      await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => {});
      await this.send('Network.enable', {}, sessionId).catch(() => {});
    } finally {
      if (waitingForDebugger) await this.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
    }
  }
  waitFor(pred, ms = 30000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('待ちきれませんでした')), ms);
      const h = (m) => { const r = pred(m); if (r) { clearTimeout(t); this.handlers.splice(this.handlers.indexOf(h), 1); resolve(r); } };
      this.handlers.push(h);
    });
  }
  // 読みこまれた拡張の ID (読みこまれるまで待つ)
  async extensionId() {
    const id = extensionIdFor(this.ext);
    for (let i = 0; i < 100; i++) {
      const { targetInfos } = await this.send('Target.getTargets');
      if (targetInfos.some((t) => t.url.startsWith(`chrome-extension://${id}/`))) return id;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('拡張が読みこまれていません (extension/ を組み立てましたか？)');
  }
  // 新しいタブで url を開き、そこで JS を動かせるようにする
  // (about:blank から chrome-extension:// へは移れないので、はじめから url で開く。自動でつながり、通信も記録される)
  async open(url) {
    const { targetId } = await this.send('Target.createTarget', { url });
    let sessionId;
    for (let i = 0; i < 200 && !sessionId; i++) {
      sessionId = [...this.sessions].find(([, t]) => t.targetId === targetId)?.[0];
      if (!sessionId) await new Promise((r) => setTimeout(r, 50));
    }
    if (!sessionId) throw new Error(`開けませんでした: ${url}`);
    const page = new Page(this, sessionId, targetId);
    for (let i = 0; i < 300; i++) {
      const s = await page.eval(() => location.href + ' ' + document.readyState).catch(() => '');
      if (s === `${url} complete`) return page;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`読みこみが終わりません: ${url}`);
  }
  async close() {
    try { await this.send('Browser.close'); } catch { this.proc.kill(); }
    await new Promise((r) => (this.proc.exitCode !== null ? r() : this.proc.once('exit', r)));
    rmSync(this.dir, { recursive: true, force: true });
  }
}

class Page {
  constructor(browser, sessionId, targetId) { Object.assign(this, { browser, sessionId, targetId }); }
  // 式を評価して、結果 (JSON にできる値) を返す。Promise なら待つ
  async eval(fn, ...args) {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await this.browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, this.sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
}
