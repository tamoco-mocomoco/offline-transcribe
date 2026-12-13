// 話者分け: 「いつ、だれが話したか」を、2 つの小さなモデルで決める。どちらも拡張の中 (models/) から読み、CPU (WASM) で動かす
//   1. pyannote segmentation-3.0 (約 6 MB): 10 秒ほどの区間ごとに、「話している人 (区間の中で最大 3 人)」をコマ (約 17 ms) ごとに出す
//   2. WeSpeaker ResNet34 (約 26 MB): 声の特徴を 256 個の数 (埋め込み) にする
// 区間をまたいで同じ人かどうかは、埋め込みの近さでまとめて (クラスタリング) 決める。
// pyannote は、短い間 (0.2 秒ほど) で話し手が替わると、2 人を 1 人とみなすことがあった。
// そこで、声の大きさが下がる息つぎでも細かく切り、その 1 つずつを、いちばん近い人に割り当てる。
import {
  AutoProcessor, AutoModelForAudioFrameClassification, AutoFeatureExtractor, AutoModel,
} from '@huggingface/transformers';
import { splitAtPauses, loudness, HOP } from './split.js';

const SEG = 'onnx-community/pyannote-segmentation-3.0';
const EMB = 'onnx-community/wespeaker-voxceleb-resnet34-LM';
const SR = 16000;
// 「人数は自動」のとき、声の近さ (コサイン類似度) がこれ以上なら同じ人とみなす
export const SAME_SPEAKER = 0.7;
// これより長い声は、自分の特徴で話者を決める (短い声は特徴がぶれるので、区間の中の同じ人の声の特徴を使う)
export const MIN_OWN = 0.5;

// parts の声をつなぐ (長いときは、うしろの max サンプルだけ)
function concat(audio, parts, max) {
  const len = parts.reduce((n, [a, b]) => n + b - a, 0), out = new Float32Array(Math.min(len, max));
  let o = out.length;
  for (let i = parts.length - 1; i >= 0 && o > 0; i--) {
    const [a, b] = parts[i], n = Math.min(b - a, o);
    out.set(audio.subarray(b - n, b), o - n); o -= n;
  }
  return out;
}

let models = null;
export async function loadDiarizer() {
  if (!models) {
    models = Promise.all([
      AutoModelForAudioFrameClassification.from_pretrained(SEG, { device: 'wasm', dtype: 'fp32' }),
      AutoProcessor.from_pretrained(SEG),
      AutoModel.from_pretrained(EMB, { device: 'wasm', dtype: 'fp32' }),
      AutoFeatureExtractor.from_pretrained(EMB),
    ]).catch((e) => { models = null; throw e; });
  }
  return models;
}

// pyannote 3.0 の出力は 7 クラス (powerset): 無音, 1, 2, 3, 1+2, 1+3, 2+3
const HAS = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]];

// 1 区間ぶんの「だれが話しているか」を、話している人ごとの [開始, 終了] (サンプル) の並びにする
async function segmentWindow(seg, proc, audio, a, b) {
  const { logits } = await seg(await proc(audio.subarray(a, b)));
  const [, frames, classes] = logits.dims;
  const data = logits.data;
  const per = (b - a) / proc.feature_extractor.samples_to_frames(b - a); // 1 コマのサンプル数
  const label = new Int8Array(frames).fill(-1);
  for (let f = 0; f < frames; f++) {
    const row = data.subarray(f * classes, (f + 1) * classes);
    const mx = Math.max(...row);
    const p = Array.from(row, (x) => Math.exp(x - mx));
    const sum = p.reduce((s, x) => s + x, 0);
    if (p[0] / sum >= 0.5) continue; // 無音
    const m = [0, 0, 0];
    for (let c = 1; c < classes; c++) for (const k of HAS[c]) m[k] += p[c];
    label[f] = m.indexOf(Math.max(...m)); // 重なっているときは、より確かな人にする
  }
  // 同じ人のあいだの短いすき間 (0.2 秒未満) は埋め、短すぎる発話 (0.2 秒未満) は捨てる
  const runs = [];
  for (let f = 0; f < frames;) {
    if (label[f] < 0) { f++; continue; }
    let g = f;
    while (g < frames && label[g] === label[f]) g++;
    const prev = runs.at(-1);
    if (prev && prev.k === label[f] && (f - prev.f1) * per < 0.2 * SR) prev.f1 = g;
    else runs.push({ k: label[f], f0: f, f1: g });
    f = g;
  }
  return runs
    .filter((r) => (r.f1 - r.f0) * per >= 0.2 * SR)
    .map((r) => ({ k: r.k, a: a + Math.round(r.f0 * per), b: Math.min(b, a + Math.round(r.f1 * per)) }));
}

async function embed(emb, fx, audio) {
  const out = await emb(await fx(audio));
  const v = Float32Array.from(Object.values(out)[0].data);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

const dot = (x, y) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * y[i]; return s; };
const centroid = (items) => {
  const c = new Float32Array(items[0].v.length);
  for (const it of items) for (let i = 0; i < c.length; i++) c[i] += it.v[i] * it.w;
  const n = Math.hypot(...c) || 1;
  return c.map((x) => x / n);
};

// 声の近い順にまとめていく。人数が決まっていればその数まで、自動なら近さが SAME_SPEAKER を下回るまで
export function cluster(items, speakers = 0, same = SAME_SPEAKER) {
  let cs = items.map((it) => ({ items: [it], c: it.v }));
  while (cs.length > 1) {
    let best = -2, bi = 0, bj = 1;
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
      const s = dot(cs[i].c, cs[j].c);
      if (s > best) { best = s; bi = i; bj = j; }
    }
    if (speakers ? cs.length <= speakers : best < same) break;
    const merged = [...cs[bi].items, ...cs[bj].items];
    cs = cs.filter((_, k) => k !== bi && k !== bj).concat({ items: merged, c: centroid(merged) });
  }
  return cs.map((c) => c.c);
}

// 声の大きさが 0.1 秒以上下がるところで、[a, b) をさらに切る (話者の替わり目は、たいてい短い息つぎのところにある)
function splitAtDips({ rms, thr }, a, b, minGap = 10) {
  const out = [];
  let f0 = Math.ceil(a / HOP), cur = null, gap = 0;
  const f1 = Math.min(rms.length, Math.floor(b / HOP));
  for (let f = f0; f < f1; f++) {
    if (rms[f] >= thr) {
      if (cur && gap >= minGap) { out.push(cur); cur = null; }
      if (!cur) cur = [f, f + 1]; else cur[1] = f + 1;
      gap = 0;
    } else gap++;
  }
  if (cur) out.push(cur);
  return out.filter(([x, y]) => y - x >= 15).map(([x, y]) => [Math.max(a, x * HOP), Math.min(b, y * HOP)]);
}

// 音声 (16 kHz) を、話者の替わり目で区切る。返す pieces は [開始, 終了, 話者番号 (0 から、出てきた順)]
export async function diarize(audio, { speakers = 0, onProgress = () => {}, debug = false } = {}) {
  const t0 = performance.now();
  const [seg, proc, emb, fx] = await loadDiarizer();
  const loud = loudness(audio);
  // 1. 5〜10 秒の区間 (無音のところで区切る) ごとに、話している人を出す。
  //    区間の中の 1 人ぶんの声をまとめて特徴を取り (items)、さらに息つぎで細かく切ったものの特徴も取る (chunks)
  const windows = splitAtPauses(audio, SR, 5, 10);
  const items = [], chunks = []; // items: { w (秒), v }, chunks: { a, b, v, item }
  for (let i = 0; i < windows.length; i++) {
    onProgress(i + 1, windows.length);
    const runs = await segmentWindow(seg, proc, audio, ...windows[i]);
    for (const k of new Set(runs.map((r) => r.k))) {
      const mine = runs.filter((r) => r.k === k).map((r) => [r.a, r.b]);
      const item = { w: mine.reduce((n, [a, b]) => n + b - a, 0) / SR, v: await embed(emb, fx, concat(audio, mine, 20 * SR)) };
      items.push(item);
      for (const [x, y] of mine) for (const [a, b] of splitAtDips(loud, x, y)) {
        chunks.push({ a, b, item, v: b - a >= MIN_OWN * SR ? await embed(emb, fx, audio.subarray(a, b)) : null });
      }
    }
  }
  if (!chunks.length) return { pieces: splitAtPauses(audio, SR).map(([a, b]) => [a, b, 0]), count: 1, sec: (performance.now() - t0) / 1000 };
  chunks.sort((x, y) => x.a - y.a);

  // 2. 1 秒以上話している人の声でまとめる (クラスタリング)。
  // 3. 細かく切った声は、長ければ自分の特徴で、短ければ区間の中の声の特徴で、いちばん近いまとまりに入れる
  const strong = items.filter((it) => it.w >= 1);
  const centers = cluster(strong.length ? strong : items, speakers);
  const near = (v) => { const sims = centers.map((c) => dot(c, v)); return sims.indexOf(Math.max(...sims)); };
  const turns = chunks.map((c) => ({ s: near(c.v ?? c.item.v), a: c.a, b: c.b }));

  // 4. 同じ人が続くところはつなぎ、話者番号を出てきた順に振りなおす
  const merged = [];
  for (const t of turns) {
    const prev = merged.at(-1);
    if (prev && prev.s === t.s) prev.b = Math.max(prev.b, t.b);
    else merged.push({ ...t });
  }
  const order = [];
  for (const t of merged) if (!order.includes(t.s)) order.push(t.s);

  // 5. 替わり目と替わり目のあいだを 1 つずつ書き起こせるよう、すき間の真ん中で切る。25 秒より長いところは、無音でさらに切る
  const pieces = [];
  for (let i = 0, a = 0; i < merged.length; i++) {
    const b = i === merged.length - 1 ? audio.length : Math.max(a, Math.round((merged[i].b + merged[i + 1].a) / 2));
    if (b <= a) continue;
    const s = order.indexOf(merged[i].s);
    for (const [x, y] of splitAtPauses(audio.subarray(a, b), SR)) pieces.push([a + x, a + y, s]);
    a = b;
  }
  const res = { pieces, count: order.length, sec: (performance.now() - t0) / 1000 };
  if (debug) { // テスト用: 細かく切った声と、割り当てた話者
    res.items = chunks.map((c, i) => ({ a: c.a / SR, b: c.b / SR, w: (c.b - c.a) / SR, s: turns[i].s, own: !!c.v }));
  }
  return res;
}
