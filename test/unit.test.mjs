// ブラウザなしで動く確認: manifest の権限と、無音で区切る処理
//   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitAtPauses } from '../src/split.js';

const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));

test('manifest: 権限は sidePanel と tabCapture の 2 つだけで、どのサイトにも触れない', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['sidePanel', 'tabCapture']);
  for (const k of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources']) {
    assert.equal(manifest[k], undefined, `${k} が付いています`);
  }
});

test('manifest: スクリプトは拡張の中のものだけ (WASM のために wasm-unsafe-eval だけ許す)', () => {
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'(;|$)/);
  assert.doesNotMatch(csp, /https?:|'unsafe-eval'|'unsafe-inline'|\*/);
});

test('manifest: WASM のスレッドのために COOP/COEP を付けている', () => {
  assert.equal(manifest.cross_origin_embedder_policy?.value, 'require-corp');
  assert.equal(manifest.cross_origin_opener_policy?.value, 'same-origin');
});

test('サイドパネルは、モデルを拡張の中からだけ読む', () => {
  const src = readFileSync(new URL('../src/sidepanel.js', import.meta.url), 'utf8');
  assert.match(src, /env\.allowRemoteModels = false;/);
  assert.match(src, /env\.localModelPath = '\/models\/';/);
  assert.doesNotMatch(src + readFileSync(new URL('../src/diarize.js', import.meta.url), 'utf8'), /https?:\/\//);
});

// 声の代わりに、[音の長さ, 無音の長さ] の並びで、16 kHz の音を作る
function fake(parts, sr = 16000) {
  const len = parts.reduce((n, [on, off]) => n + Math.round((on + off) * sr), 0), a = new Float32Array(len);
  let o = 0;
  for (const [on, off] of parts) {
    for (let i = 0; i < Math.round(on * sr); i++) a[o + i] = 0.3 * Math.sin(i / 5);
    o += Math.round((on + off) * sr);
  }
  return a;
}

test('splitAtPauses: 長い音声を、10〜25 秒の範囲で、無音のところで切る', () => {
  const sr = 16000;
  const parts = Array.from({ length: 30 }, (_, i) => [2 + (i % 3), i % 4 === 0 ? 0.8 : 0.3]);
  const a = fake(parts);
  const pieces = splitAtPauses(a, sr);
  assert.equal(pieces[0][0], 0);
  assert.equal(pieces.at(-1)[1], a.length);
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i][0], pieces[i - 1][1], 'すき間や重なりがある');
  for (const [s, e] of pieces.slice(0, -1)) {
    assert.ok((e - s) / sr >= 10 && (e - s) / sr <= 25.05, `${((e - s) / sr).toFixed(1)} 秒`);
    assert.ok(Math.abs(a[e]) < 1e-6, '音のあるところで切っている');
  }
});

test('splitAtPauses: 短い音声と、無音のない音声', () => {
  assert.deepEqual(splitAtPauses(fake([[5, 0]])), [[0, 80000]]);
  const long = fake([[60, 0]]), pieces = splitAtPauses(long);
  assert.ok(pieces.every(([s, e]) => (e - s) / 16000 <= 25.05));
  assert.equal(pieces.at(-1)[1], long.length);
});

// ---- 前後の無音を削る・句読点が消えたらやりなおす (src/piece.js) ----
import { loudness, trimSilence, longestPause } from '../src/split.js';
import { asrPiece, unpunctuated } from '../src/piece.js';

test('trimSilence: 声の前後に 0.1 秒だけ無音を残す。声がなければ null', () => {
  const a = fake([[0, 1], [3, 1]]); // 1 秒無音、3 秒の音、1 秒無音
  const [s, e] = trimSilence(loudness(a), 0, a.length, 0.1);
  assert.ok(Math.abs(s / 16000 - 0.9) < 0.02 && Math.abs(e / 16000 - 4.1) < 0.02, `${s / 16000}〜${e / 16000}`);
  assert.equal(trimSilence(loudness(a), 0, 15000), null);
});

test('longestPause: いちばん長い無音の真ん中を返す', () => {
  const a = fake([[3, 0.3], [3, 1.0], [3, 0.2]]);
  const m = longestPause(loudness(a), 0, a.length) / 16000;
  assert.ok(Math.abs(m - 6.8) < 0.05, `${m}`);
});

test('unpunctuated: 20 文字以上で句読点が 1 つもないものだけ', () => {
  assert.equal(unpunctuated('その場合はCPUで動きますただ10分の音声に3分ほどかかります'), true);
  assert.equal(unpunctuated('その場合はCPUで動きます。ただ10分の音声に3分ほどかかります'), false);
  assert.equal(unpunctuated('はい'), false);
});

// 呼ばれた音声の長さを記録し、決めた答えを返すにせものの書き起こし
const fakeModel = (answer) => {
  const calls = [];
  const model = async (x) => { calls.push(x.length / 16000); return { text: answer(x.length / 16000, calls.length) }; };
  return { model, calls };
};
const OK = '書き起こしの速さは、前のバージョンの2.5倍になりました。', NG = '書き起こしの速さは前のバージョンの2.5倍になりました';

test('asrPiece: 句読点が付けば 1 回で終わる (前後の無音は削る)', async () => {
  const a = fake([[0, 1], [8, 1]]), { model, calls } = fakeModel(() => OK);
  const r = await asrPiece(model, a, loudness(a), 0, a.length, {});
  assert.equal(r.text, OK); assert.equal(calls.length, 1);
  assert.ok(Math.abs(calls[0] - 8.2) < 0.05, `${calls[0]} 秒`);
});

test('asrPiece: 句読点が消えたら、残す無音を変えてやりなおす', async () => {
  const a = fake([[0, 1], [8, 1]]), { model, calls } = fakeModel((_, n) => (n === 1 ? NG : OK));
  const r = await asrPiece(model, a, loudness(a), 0, a.length, {});
  assert.equal(r.text, OK); assert.equal(r.retried, true); assert.equal(calls.length, 2);
});

test('asrPiece: それでもだめなら、いちばん長い無音で 2 つに分ける', async () => {
  const a = fake([[0, 0.5], [5, 0.8], [5, 0.5]]), { model, calls } = fakeModel((sec) => (sec > 6 ? NG : OK));
  const r = await asrPiece(model, a, loudness(a), 0, a.length, {});
  assert.equal(r.text, OK + OK); assert.equal(r.retried, true);
  assert.equal(calls.length, 5); // 長いまま 3 回 + 半分ずつ 1 回ずつ
});

test('asrPiece: どうやっても付かなければ、はじめの結果を返す。無音なら空', async () => {
  const a = fake([[0, 0.5], [5, 0.8], [5, 0.5]]), { model } = fakeModel(() => NG);
  assert.equal((await asrPiece(model, a, loudness(a), 0, a.length, {})).text, NG);
  const z = new Float32Array(16000 * 3), m2 = fakeModel(() => OK);
  assert.equal((await asrPiece(m2.model, z, loudness(z), 0, z.length, {})).text, '');
  assert.equal(m2.calls.length, 0);
});

test('manifest: アイコンのファイルがあり、書いた大きさの PNG になっている', () => {
  const all = { ...manifest.icons, ...manifest.action.default_icon };
  assert.deepEqual(Object.keys(manifest.icons).sort((a, b) => a - b), ['16', '32', '48', '128']);
  for (const [size, path] of Object.entries(all)) {
    const png = readFileSync(new URL(`../extension/${path}`, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG', path);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [+size, +size], path);
  }
});
