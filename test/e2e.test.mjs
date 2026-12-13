// E2E: 組み立てた拡張を Chrome for Testing に読みこませ、答えのわかっている音声で、書き起こし・話者分け・通信を確かめる
//   npm run test:e2e        (先に sh scripts/setup.sh で extension/ を組み立てておく)
//   CHROME=<パス>            Chrome for Testing の場所 (なければ Playwright / Puppeteer のキャッシュから探す)
//   E2E_HEADED=1            画面を出して動かす (ふだんは headless)
//
// 基準 (下回ったら失敗):
//   - 人の声 (FLEURS 2 本): Cohere が Python で出した Nano の書き起こしとの文字の誤り率 2% 以下 (いまは 0%)
//   - 3 人の会議: 答えとの文字の誤り率 3% 以下 (句読点・空白は除く。いまは約 0.6%)。セリフの 9 割以上が「。」「？」で終わる
//     話者分けなし (3 人・4 人の会議) でも、句読点が 1 つもない段落がなく、文の終わりの「。」「？」を 8.5 割以上残す
//     (いまは 3 人で 10 割、4 人で約 9 割。4 人のほうは、0.3 秒で話者が替わるところの「。」が 1 つ抜ける)
//   - 話者分け: 人数は自動で、3 人・4 人の会議の人数を当て、セリフの 9 割以上で話者が合う (いまはすべて合う)
//   - タブの音声: 録音して止めると、ファイルと同じ基準で書き起こせる
//   - 拡張のページ・ワーカーから、chrome-extension: / data: / blob: 以外への通信が 0 件
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { launch, extensionIdFor } from './cdp.mjs';
import { unpunctuated } from '../src/piece.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXT = join(ROOT, 'extension');
const FIX = join(ROOT, 'test/fixtures');
const json = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));

// 文字の誤り率 (句読点・空白を除き、全角半角をそろえて比べる)
const norm = (s) => s.normalize('NFKC').replace(/[\s、。，．,.!?！？「」『』・:：]/g, '');
export function cer(ref, hyp) {
  const a = [...norm(ref)], b = [...norm(hyp)];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] / a.length;
}

// 答えの 1 セリフごとに、いちばん長く重なった話者を出し、話者と番号を 1 対 1 に対応させて、合っているセリフを数える
export function speakerScore(answers, lines) {
  const got = answers.map((l) => {
    const ov = new Map();
    for (const x of lines) {
      const o = Math.min(x.end, l.end) - Math.max(x.start, l.start);
      if (o > 0) ov.set(x.speaker, (ov.get(x.speaker) ?? 0) + o);
    }
    return [...ov].sort((p, q) => q[1] - p[1])[0]?.[0];
  });
  const count = new Map();
  answers.forEach((l, i) => { const k = `${l.speaker}\t${got[i]}`; count.set(k, (count.get(k) ?? 0) + 1); });
  const name = new Map(), used = new Set();
  for (const [k] of [...count].sort((p, q) => q[1] - p[1])) {
    const [n, g] = k.split('\t');
    if (!name.has(n) && !used.has(g)) { name.set(n, g); used.add(g); }
  }
  return answers.filter((l, i) => name.get(l.speaker) === String(got[i])).length / answers.length;
}

let browser, panel, server, port;
const report = {};

before(async () => {
  for (const f of ['sidepanel.js', 'ort', 'models/onnx-community/cohere-transcribe-2.0-nano-ONNX', 'models/onnx-community/pyannote-segmentation-3.0', 'models/onnx-community/wespeaker-voxceleb-resnet34-LM']) {
    assert.ok(existsSync(join(EXT, f)), `extension/${f} がありません。先に sh scripts/setup.sh を動かしてください`);
  }
  // 音声は拡張の中 (extension/test/、git には入れない) に写して、拡張のページから読む
  mkdirSync(join(EXT, 'test'), { recursive: true });
  for (const f of ['meeting3.wav', 'meeting4.wav', 'fleurs-ja-1744.wav', 'fleurs-ja-1961.wav']) copyFileSync(join(FIX, f), join(EXT, 'test', f));
  // タブの音声のテストで流すページ
  server = createServer((req, res) => {
    if (req.url === '/meeting.html') return res.end('<!doctype html><audio src="/meeting3.wav" preload="auto"></audio>');
    if (req.url === '/meeting3.wav') { res.setHeader('content-type', 'audio/wav'); return res.end(readFileSync(join(FIX, 'meeting3.wav'))); }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  // --allowlisted-extension-id: ツールバーのボタンを押さずにタブを録れるようにする (テストのためだけ)
  browser = await launch(EXT, { headed: !!process.env.E2E_HEADED, args: [`--allowlisted-extension-id=${extensionIdFor(EXT)}`] });
  panel = await browser.open(`chrome-extension://${await browser.extensionId()}/sidepanel.html`);
});

after(async () => {
  console.log('\n' + JSON.stringify(report, null, 1));
  await browser?.close();
  server?.close();
});

const setOpts = ({ spk = false, nspk = 0, clean = false, device = 'webgpu' } = {}) => panel.eval((o) => {
  const $ = (id) => document.getElementById(id);
  $('spk').checked = o.spk; $('nspk').value = String(o.nspk); $('clean').checked = o.clean; $('device').value = o.device;
}, { spk, nspk, clean, device });
const run = (file) => panel.eval((f) => window.__test(f), `test/${file}`);
const joined = (r) => r.lines.map((l) => l.text).join('');

test('拡張のページが cross-origin isolated で、WebGPU が使える', async () => {
  const r = await panel.eval(async () => ({ isolated: crossOriginIsolated, webgpu: !!(navigator.gpu && await navigator.gpu.requestAdapter()) }));
  report.env = r;
  assert.equal(r.isolated, true, 'COOP/COEP が効いていません (WASM のスレッドが使えない)');
  assert.equal(r.webgpu, true, 'WebGPU が使えません');
});

test('人の声 (FLEURS) は、Python で出した Nano の書き起こしとほぼ同じ', async () => {
  const { samples } = json('fleurs.json');
  await setOpts();
  for (const [name, s] of Object.entries(samples)) {
    const r = await run(`${name}.wav`);
    const e = cer(s.verbatim, joined(r));
    report[name] = { cer: +e.toFixed(4), same: joined(r) === s.verbatim, sec: +r.sec.toFixed(2) };
    assert.ok(e <= 0.02, `${name}: 誤り率 ${(e * 100).toFixed(1)}%\n  期待: ${s.verbatim}\n  結果: ${joined(r)}`);
  }
});

test('3 人の会議を、句読点つきで書き起こせる', async () => {
  const ans = json('meeting3.json');
  await setOpts({ spk: true });
  const r = await run('meeting3.wav');
  const e = cer(ans.map((l) => l.text).join(''), joined(r));
  const ended = r.lines.filter((l) => /[。？?！!]$/.test(l.text)).length / r.lines.length;
  report.meeting3 = { cer: +e.toFixed(4), ended: +ended.toFixed(2), speakers: r.speakers, speakerAcc: +speakerScore(ans, r.lines).toFixed(2), sec: +r.sec.toFixed(2), diarizeSec: +r.diarizeSec.toFixed(2), speed: +(r.len / r.sec).toFixed(1) };
  assert.ok(e <= 0.03, `誤り率 ${(e * 100).toFixed(1)}%\n${r.text}`);
  assert.deepEqual(r.lines.filter((l) => unpunctuated(l.text)).map((l) => l.text), [], '句読点が 1 つもないセリフがあります');
  assert.ok(ended >= 0.9, `「。」「？」で終わるセリフが ${(ended * 100).toFixed(0)}%\n${r.text}`);
});

test('話者分けなしでも、長い音声を区切って、句読点を落とさずに書き起こせる', async () => {
  // まとめて渡すと 30 秒あたりから句読点が消えるので、無音で 10〜25 秒に区切って渡している (src/split.js)。
  // 区切りの頭に無音が長く残ると、段落まるごと句読点が付かないことがあったので、前後の無音は削っている (src/piece.js)
  const marks = (s) => (s.match(/[。？?！!]/g) ?? []).length;
  for (const file of ['meeting3', 'meeting4']) {
    const ans = json(`${file}.json`), ref = ans.map((l) => l.text).join('');
    await setOpts();
    const r = await run(`${file}.wav`);
    const e = cer(ref, joined(r)), kept = marks(joined(r)) / marks(ref);
    const bare = r.lines.filter((l) => unpunctuated(l.text));
    report[`${file}-plain`] = { pieces: r.lines.length, cer: +e.toFixed(4), kept: +kept.toFixed(2), retried: r.lines.filter((l) => l.retried).length };
    assert.ok(r.lines.length >= 2, `${file}: ${r.lines.length} 段落しかありません (区切っていない？)`);
    assert.ok(e <= 0.03, `${file}: 誤り率 ${(e * 100).toFixed(1)}%\n${r.text}`);
    assert.deepEqual(bare.map((l) => l.text), [], `${file}: 句読点が 1 つもない段落があります`);
    assert.ok(kept >= 0.85, `${file}: 文の終わりの「。」「？」が答えの ${(kept * 100).toFixed(0)}% しかありません\n${r.text}`);
  }
});

test('話者分け: 人数は自動で、3 人・4 人の会議の人数と話者を当てる', async () => {
  for (const [file, n] of [['meeting3', 3], ['meeting4', 4]]) {
    const ans = json(`${file}.json`);
    await setOpts({ spk: true });
    const r = await run(`${file}.wav`);
    const acc = speakerScore(ans, r.lines);
    report[`${file}-speakers`] = { speakers: r.speakers, acc: +acc.toFixed(2) };
    assert.equal(r.speakers, n, `${file}: ${n} 人のところ ${r.speakers} 人と判定\n${r.text}`);
    assert.ok(acc >= 0.9, `${file}: 話者が合ったセリフ ${(acc * 100).toFixed(0)}%\n${r.text}`);
  }
});

test('話者分け: 人数を指定すると、その人数に分ける', async () => {
  const ans = json('meeting4.json');
  await setOpts({ spk: true, nspk: 4 });
  const r = await run('meeting4.wav');
  assert.equal(r.speakers, 4);
  assert.ok(speakerScore(ans, r.lines) >= 0.9, r.text);
});

test('「えーと」などを消す (clean) で、つなぎの言葉が消える', async () => {
  await setOpts({ spk: true, clean: true });
  const r = await run('meeting3.wav');
  report.clean = joined(r).match(/ええと|えーと|あのー/g) ?? [];
  assert.equal(report.clean.length, 0, r.text);
});

test('CPU (WASM) でも書き起こせる', async () => {
  const { samples } = json('fleurs.json');
  await setOpts({ device: 'wasm' });
  const r = await run('fleurs-ja-1744.wav');
  const e = cer(samples['fleurs-ja-1744'].verbatim, joined(r));
  report.wasm = { cer: +e.toFixed(4), sec: +r.sec.toFixed(2) };
  assert.ok(e <= 0.02, `誤り率 ${(e * 100).toFixed(1)}%: ${joined(r)}`);
  await setOpts();
});

test('タブの音声を録音して、話者つきで書き起こせる', async () => {
  const ans = json('meeting3.json');
  const tab = await browser.open(`http://127.0.0.1:${port}/meeting.html`);
  // 拡張は tabs の権限を持たないので、タブの URL は見えない。いちばん新しく開いたタブ (このページ以外) を録る
  const tabId = await panel.eval(async () => {
    const me = (await chrome.tabs.getCurrent()).id;
    return Math.max(...(await chrome.tabs.query({})).map((t) => t.id).filter((id) => id !== me));
  });
  assert.ok(tabId > 0, 'タブが見つかりません');
  await setOpts({ spk: true });
  await panel.eval((id) => window.__rec.start(id), tabId);
  await tab.eval(() => new Promise((resolve, reject) => {
    const a = document.querySelector('audio');
    a.onended = resolve; a.onerror = () => reject(new Error('音声を流せません'));
    a.play().catch(reject);
  }));
  const r = await panel.eval(() => window.__rec.stop());
  const e = cer(ans.map((l) => l.text).join(''), joined(r));
  const acc = speakerScore(ans, r.lines); // 録音のはじまりと再生のはじまりは少しずれるが、セリフのあいだ (0.5 秒) よりは小さい
  report.tab = { len: +r.len.toFixed(1), cer: +e.toFixed(4), speakers: r.speakers, acc: +acc.toFixed(2) };
  assert.ok(r.len > 60, `録れた音声が ${r.len.toFixed(1)} 秒しかありません`);
  assert.ok(e <= 0.04, `誤り率 ${(e * 100).toFixed(1)}%\n${r.text}`);
  assert.equal(r.speakers, 3, r.text);
});

test('拡張から外への通信が 0 件', () => {
  const ours = browser.requests.filter((r) => r.from.startsWith('chrome-extension://') || r.from.startsWith('blob:chrome-extension://'));
  const outside = ours.filter((r) => !/^(chrome-extension|data|blob):/.test(r.url));
  report.requests = { extension: ours.length, outside: outside.length };
  assert.ok(ours.length > 0, '拡張の通信を記録できていません');
  assert.deepEqual(outside, []);
});
