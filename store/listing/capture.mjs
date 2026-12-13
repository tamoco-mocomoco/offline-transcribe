// ストアの画面写真に使う、拡張の本物の画面を撮る。
// 組み立てた extension/ を Chrome for Testing に読みこませ (E2E と同じ test/cdp.mjs)、テスト用の会議の音声を実際に書き起こす。
//   sh scripts/setup.sh                    (extension/ を組み立てる)
//   node store/listing/capture.mjs            (--render: 撮りなおさず、shots/*.html から PNG だけ作りなおす)
//
// 出力 (shots/、git には入れない):
//   speakers.html  架空の会議のページ (demo/meeting.html) を開いたタブの音を録って、話者つきで書き起こしたパネル
//   verbatim.html / clean.html  3 人の会議のファイルを、そのまま・「えーと」などを消して書き起こしたパネル
//   recording.html  「このタブ＋マイク」で録っているところのパネル
//   *.png  上の HTML を撮ったもの (panel-* はパネル全体、out-* は書き起こしの欄だけ)。meeting.png は会議のページ
// パネルの HTML は、書き起こしたあとの DOM をそのまま写して、拡張の sidepanel.css で表示したもの
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, extensionIdFor } from '../../test/cdp.mjs';
import { screenshot } from '../../scripts/headless-shell.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const EXT = join(ROOT, 'extension');
const FIX = join(ROOT, 'test/fixtures');
const SHOTS = join(HERE, 'shots');
const W = 360; // サイドパネルの幅 (Chrome のサイドパネルの、ふつうの幅くらい)

if (!existsSync(join(EXT, 'sidepanel.js')) || !existsSync(join(EXT, 'models'))) throw new Error('extension/ を組み立ててください (sh scripts/setup.sh)');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(join(EXT, 'test'), { recursive: true });
copyFileSync(join(FIX, 'meeting3.wav'), join(EXT, 'test/meeting3.wav'));
copyFileSync(join(EXT, 'sidepanel.css'), join(SHOTS, 'sidepanel.css'));

if (!process.argv.includes('--render')) await capture();

async function capture() {
  // 架空の会議のページと、その音声 (4 人の会議)
  const server = createServer((req, res) => {
    if (req.url === '/meeting.html') return res.end(readFileSync(join(HERE, 'demo/meeting.html')));
    if (req.url === '/meeting4.wav') { res.setHeader('content-type', 'audio/wav'); return res.end(readFileSync(join(FIX, 'meeting4.wav'))); }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const PAGE = `http://127.0.0.1:${server.address().port}/meeting.html`;

  // --allowlisted-extension-id: ツールバーのボタンを押さずにタブを録る。マイクは Chrome のにせもの (E2E と同じ)
  const browser = await launch(EXT, { args: [`--allowlisted-extension-id=${extensionIdFor(EXT)}`, '--use-fake-device-for-media-stream'] });
  const id = await browser.extensionId();
  const PANEL = `chrome-extension://${id}/sidepanel.html`;
  let panel = await browser.open(PANEL);

  const set = (o) => panel.eval((o) => {
    const $ = (id) => document.getElementById(id);
    for (const [k, v] of Object.entries(o)) {
      if ($(k).type === 'checkbox') $(k).checked = v; else $(k).value = String(v);
      $(k).dispatchEvent(new Event('change'));
    }
  }, o);

  // いまのパネルの DOM を、そのまま HTML にする (チェックや選んだ項目も属性に写す)
  async function snap(name) {
    const body = await panel.eval(() => {
      for (const el of document.querySelectorAll('input, select, button')) {
        el.toggleAttribute('disabled', el.disabled);
        if (el.type === 'checkbox') el.toggleAttribute('checked', el.checked);
        if (el.tagName === 'SELECT') for (const o of el.options) o.toggleAttribute('selected', o.selected);
      }
      const b = document.body.cloneNode(true);
      b.querySelectorAll('script').forEach((s) => s.remove());
      return b.outerHTML;
    });
    writeFileSync(join(SHOTS, `${name}.html`), `<!doctype html><html lang="ja"><head><meta charset="utf-8"><link rel="stylesheet" href="sidepanel.css"><style>/*extra*/</style></head>${body}</html>`);
  }

  // 会議のページを開いて、そのタブの音を録る。stop: 流し終わったら止めて書き起こす。数字なら、その秒数だけ録って止めずに返す
  async function recordMeeting(stop) {
    const tab = await browser.open(PAGE);
    const tabId = await panel.eval(async () => {
      const me = (await chrome.tabs.getCurrent()).id;
      return Math.max(...(await chrome.tabs.query({})).map((t) => t.id).filter((x) => x !== me));
    });
    await panel.eval((id) => window.__rec.start(id), tabId);
    const played = tab.eval(() => new Promise((resolve, reject) => {
      const a = document.querySelector('audio');
      a.onended = resolve; a.onerror = () => reject(new Error('音声を流せません'));
      a.play().catch(reject);
    }));
    if (stop !== true) return new Promise((r) => setTimeout(r, stop * 1000));
    await played;
    const r = await panel.eval(() => window.__rec.stop());
    await browser.send('Target.closeTarget', { targetId: tab.targetId });
    return r;
  }

  try {
    // 1. 会議のタブを録って、話者つきで (ページに 4 人いるので、人数は 4 人と指定する)
    await set({ spk: true, nspk: 4, clean: false, source: 'tab' });
    const r = await recordMeeting(true);
    console.log(`speakers: ${r.speakers} 人、${r.len.toFixed(1)} 秒\n${r.text}`);
    await snap('speakers');

    // 2. 3 人の会議のファイルを、そのまま・つなぎの言葉を消して
    for (const clean of [false, true]) {
      await set({ clean, nspk: 0 });
      const f = await panel.eval(() => window.__test('test/meeting3.wav'));
      console.log(`${clean ? 'clean' : 'verbatim'}:\n${f.text}`);
      await snap(clean ? 'clean' : 'verbatim');
    }

    // 3. 「このタブ＋マイク」で録っているところ (新しいパネルで。マイクは許可のページで許可したことにする)
    await browser.send('Target.closeTarget', { targetId: panel.targetId });
    await browser.send('Browser.grantPermissions', { origin: `chrome-extension://${id}`, permissions: ['audioCapture'] });
    panel = await browser.open(PANEL);
    await set({ spk: true, clean: false, source: 'tabmic' });
    await recordMeeting(12);
    for (let i = 0; i < 60 && !(await panel.eval(() => document.getElementById('status').textContent)).includes('準備'); i++) await new Promise((r) => setTimeout(r, 500));
    await snap('recording');
  } finally {
    await browser.close();
    server.close();
  }
}

// HTML を撮る (2 倍の画素で。ストアの画像では縮めて使う)
const ONLY_OUT = 'body>header, body>section:not(:last-of-type) { display: none; }';
const FIRST = (n) => `#out p:nth-child(n+${n + 1}) { display: none; }`;
const VARIANTS = [
  ['panel-speakers', 'speakers', '', 1100],
  ['panel-recording', 'recording', '', 600],
  ['out-speakers', 'speakers', ONLY_OUT, 760],
  ['out-verbatim', 'verbatim', ONLY_OUT + FIRST(1), 200],
  ['out-clean', 'clean', ONLY_OUT + FIRST(1), 200],
];
for (const [out, src, css, h] of VARIANTS) {
  const f = join(SHOTS, `_${out}.html`);
  writeFileSync(f, readFileSync(join(SHOTS, `${src}.html`), 'utf8').replace('/*extra*/', css));
  screenshot(f, join(SHOTS, `${out}.png`), { width: W, height: h, scale: 2 });
  console.log(`shots/${out}.png`);
}
screenshot(join(HERE, 'demo/meeting.html'), join(SHOTS, 'meeting.png'), { width: 520, height: 520, scale: 2 });
console.log('shots/meeting.png');
