// サイドパネルの本体。esbuild で extension/sidepanel.js にまとめる (scripts/build.mjs)
import { pipeline, env, read_audio } from '@huggingface/transformers';
import { splitAtPauses, loudness } from './split.js';
import { asrPiece } from './piece.js';
import { diarize, loadDiarizer } from './diarize.js';

const MODEL = 'onnx-community/cohere-transcribe-2.0-nano-ONNX';
const DTYPE = 'q4f16';
const SR = 16000;

// モデルは拡張の中 (models/) からだけ読む。Hugging Face には取りに行かない
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('ort/');

const $ = (id) => document.getElementById(id);
let asr = null, asrDevice = '';
let rec = null; // 録音中の { stream, ctx, bufs, t0, timer }
let lastText = '';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const status = (s) => { $('status').textContent = s; };

async function getAsr() {
  const device = $('device').value;
  if (asr && asrDevice === device) return asr;
  if (asr) await asr.dispose();
  status('モデルを読みこみ中… (はじめは数秒かかります)');
  const t0 = performance.now();
  asr = await pipeline('automatic-speech-recognition', MODEL, { device, dtype: DTYPE });
  asrDevice = device;
  $('stat').textContent = `モデルの読みこみ ${((performance.now() - t0) / 1000).toFixed(1)} 秒`;
  return asr;
}

// 音声 (16 kHz の Float32Array) を、無音のところで区切りながら書き起こす。
// 「話者を分ける」なら、先に話者の替わり目で区切り、それぞれに「話者 A」などを付ける
const SPK = 'ABCDEFGHIJ';
async function transcribe(audio, label) {
  $('out').textContent = ''; lastText = '';
  $('copy').disabled = $('save').disabled = true;
  let pieces = splitAtPauses(audio, SR).map(([a, b]) => [a, b, -1]), dz = null;
  if ($('spk').checked) {
    status('話者を聞き分け中…');
    dz = await diarize(audio, { speakers: +$('nspk').value, onProgress: (i, n) => status(`話者を聞き分け中… ${i} / ${n}`) });
    pieces = dz.pieces;
  }
  const model = await getAsr();
  const opts = { language: 'ja', transcript_mode: $('clean').checked ? 'clean' : 'verbatim' };
  const loud = loudness(audio);
  const t0 = performance.now(), lines = [];
  for (let i = 0; i < pieces.length; i++) {
    const [a, b, s] = pieces[i];
    status(`書き起こし中… ${i + 1} / ${pieces.length}`);
    const r = await asrPiece(model, audio, loud, a, b, opts);
    if (!r.text) continue;
    const p = document.createElement('p');
    const t = document.createElement('time');
    t.textContent = fmt(r.start / SR);
    p.append(t);
    if (s >= 0) {
      const who = document.createElement('b');
      who.className = `spk s${s % 5}`;
      who.textContent = `話者 ${SPK[s] ?? s + 1}`;
      p.append(who);
    }
    p.append(r.text);
    $('out').append(p);
    lastText += `[${fmt(r.start / SR)}] ${s >= 0 ? `話者 ${SPK[s] ?? s + 1}: ` : ''}${r.text}\n`;
    lines.push({ start: a / SR, end: b / SR, speaker: s, text: r.text, retried: r.retried });
  }
  const sec = (performance.now() - t0) / 1000, len = audio.length / SR;
  status(`できました (${label})`);
  $('stat').textContent = `音声 ${len.toFixed(1)} 秒を ${sec.toFixed(1)} 秒で書き起こし (${(len / sec).toFixed(1)} 倍速、${asrDevice})`
    + (dz ? `。話者分け ${dz.sec.toFixed(1)} 秒 (${dz.count} 人)` : '');
  $('copy').disabled = $('save').disabled = !lastText;
  return { text: lastText, sec, len, lines, diarizeSec: dz?.sec, speakers: dz?.count };
}

// このタブの音声を録る (ツールバーのボタンでパネルを開いたタブ)
async function startRec(tabId) {
  if (!tabId) [{ id: tabId }] = await chrome.tabs.query({ active: true, currentWindow: true });
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
  });
  const ctx = new AudioContext({ sampleRate: SR });
  const src = ctx.createMediaStreamSource(stream);
  src.connect(ctx.destination); // 録っているあいだも、タブの音が聞こえるようにする
  await ctx.audioWorklet.addModule('recorder-worklet.js');
  const node = new AudioWorkletNode(ctx, 'recorder');
  const bufs = [];
  node.port.onmessage = (e) => bufs.push(e.data);
  src.connect(node);
  const t0 = performance.now();
  const timer = setInterval(() => { $('clock').textContent = fmt((performance.now() - t0) / 1000); }, 250);
  rec = { stream, ctx, bufs, timer };
  $('rec').classList.add('on'); $('rec').disabled = true; $('stop').disabled = false;
  status('録音中… (タブの音を録っています)');
  // 録っているあいだにモデルを読んでおく
  Promise.all([getAsr(), $('spk').checked && loadDiarizer()]).then(() => rec && status('録音中… (モデルの準備はできています)'));
}

async function stopRec() {
  const { stream, ctx, bufs, timer } = rec; rec = null;
  clearInterval(timer);
  stream.getTracks().forEach((t) => t.stop());
  await ctx.close();
  $('rec').classList.remove('on'); $('rec').disabled = false; $('stop').disabled = true;
  const audio = new Float32Array(bufs.reduce((n, b) => n + b.length, 0));
  let o = 0; for (const b of bufs) { audio.set(b, o); o += b.length; }
  return await transcribe(audio, 'タブの音声');
}

async function fromFile(file) {
  status(`読みこみ中… ${file.name}`);
  const url = URL.createObjectURL(file);
  try { await transcribe(await read_audio(url, SR), file.name); } finally { URL.revokeObjectURL(url); }
}

const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); status('エラー: ' + e.message); } };
$('rec').onclick = guard(() => startRec(window.__targetTab)); // __targetTab は録画・テスト用 (ふだんは未設定で、パネルを開いたタブを録る)
$('stop').onclick = guard(stopRec);
$('file').onchange = guard(async () => { if ($('file').files[0]) await fromFile($('file').files[0]); });
document.body.ondragover = (e) => { e.preventDefault(); document.body.classList.add('drag'); };
document.body.ondragleave = () => document.body.classList.remove('drag');
document.body.ondrop = guard(async (e) => { e.preventDefault(); document.body.classList.remove('drag'); if (e.dataTransfer.files[0]) await fromFile(e.dataTransfer.files[0]); });
$('copy').onclick = () => navigator.clipboard.writeText(lastText);
$('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lastText], { type: 'text/plain' }));
  a.download = `書き起こし-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.txt`;
  a.click();
};

// 自動テスト用: 拡張の中の音声ファイルを書き起こす
window.__test = async (path) => transcribe(await read_audio(chrome.runtime.getURL(path), SR), path);
window.__diarize = async (path, speakers = 0) => diarize(await read_audio(chrome.runtime.getURL(path), SR), { speakers, debug: true });
window.__rec = { start: (tabId) => startRec(tabId), stop: () => stopRec() };
