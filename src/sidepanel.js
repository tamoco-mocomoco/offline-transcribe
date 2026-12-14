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
let asr = null, asrDevice = ''; // asr: 読みこみ中か、読みこみ済みのモデルの Promise
let rec = null; // 録音中の { stream, ctx, bufs, t0, timer }
let busy = false; // 書き起こし中
let lastText = '';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const status = (s) => { $('status').textContent = s; };

// 書き起こしのモデル。読みこみ中に録音や書き起こしがはじまっても、同じ読みこみを待つ (2 つ読まない)
const LOADING = 'モデルを読みこみ中… (数秒かかります)';
const READY = '準備ができました。録音するか、音声ファイルを選んでください';
function getAsr() {
  const device = $('device').value;
  if (asr && asrDevice === device) return asr;
  const old = asr;
  asrDevice = device;
  const p = asr = (async () => {
    if (old) await (await old.catch(() => null))?.dispose();
    status(LOADING);
    const t0 = performance.now();
    const m = await pipeline('automatic-speech-recognition', MODEL, { device, dtype: DTYPE });
    $('stat').textContent = `モデルの読みこみ ${((performance.now() - t0) / 1000).toFixed(1)} 秒 (${device})`;
    return m;
  })();
  p.catch(() => { if (asr === p) asr = null; });
  return p;
}

// パネルを開いたとき (と、動かす所や話者分けを変えたとき) に、モデルを先に読んでおく。
// モデルは拡張の中にあるので、通信はしない。録音や書き起こしがはじまっていたら、その表示は上書きしない
function preload() {
  Promise.all([getAsr(), $('spk').checked && loadDiarizer()]).then(
    () => { if ([LOADING, '待機中'].includes($('status').textContent)) status(READY); },
    (e) => { console.error(e); status('エラー: ' + e.message); },
  );
}

// 音声 (16 kHz の Float32Array) を、無音のところで区切りながら書き起こす。
// 「話者を分ける」なら、先に話者の替わり目で区切り、それぞれに「話者 A」などを付ける
const SPK = 'ABCDEFGHIJ';
async function transcribe(audio, label) {
  busy = true;
  try { return await transcribeAll(audio, label); } finally { busy = false; }
}
async function transcribeAll(audio, label) {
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

// 録る音: このタブ (tabCapture) か、画面全体の音 (getDisplayMedia で、OS の音)。どちらにも、自分のマイクを足せる
const SOURCES = {
  tab: { label: 'このタブの音', button: '● このタブを録音' },
  tabmic: { label: 'このタブの音とマイク', button: '● このタブとマイクを録音' },
  os: { label: '画面全体の音 (OS)', button: '● 画面の音を録音' },
  osmic: { label: '画面全体の音 (OS) とマイク', button: '● 画面の音とマイクを録音' },
};
// エラーではなく、使う人にしてほしいことを伝える
const ask = (msg) => Object.assign(new Error(msg), { ask: true });

// ツールバーのボタンでパネルを開いたタブの音
async function tabAudio(tabId) {
  if (!tabId) [{ id: tabId }] = await chrome.tabs.query({ active: true, currentWindow: true });
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  return navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
  });
}

// 画面全体の音。Chrome の共有の画面で「画面全体」を選び、「システムの音声も共有する」を入れてもらう。
// 画面の映像は使わないので、すぐ止める
async function osAudio() {
  const s = await navigator.mediaDevices.getDisplayMedia({
    video: true, audio: true, systemAudio: 'include', monitorTypeSurfaces: 'include',
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude',
  });
  s.getVideoTracks().forEach((t) => t.stop());
  if (!s.getAudioTracks().length) {
    throw ask('音が共有されませんでした。「画面全体」を選び、「システムの音声も共有する」を入れてください。');
  }
  return new MediaStream(s.getAudioTracks());
}

// マイク。サイドパネルからは許可を聞く画面が出ないので、まだ許可がなければ、許可のページ (mic.html) をタブで開く
async function micAudio() {
  const st = await navigator.permissions.query({ name: 'microphone' }).catch(() => null);
  if (st?.state !== 'granted') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
    throw ask('マイクの許可が要ります。開いたタブで「マイクを許可する」を押してから、もう一度録音してください。');
  }
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}

async function startRec(tabId) {
  const source = $('source').value;
  const streams = [];
  try {
    // 画面の共有は、ボタンを押した直後でないと呼べないので、いちばん先に呼ぶ
    streams.push(source.startsWith('os') ? await osAudio() : await tabAudio(tabId));
    if (source.endsWith('mic')) streams.push(await micAudio());
  } catch (e) {
    for (const s of streams) s.getTracks().forEach((t) => t.stop());
    throw e;
  }
  const ctx = new AudioContext({ sampleRate: SR });
  await ctx.audioWorklet.addModule('recorder-worklet.js');
  // 音はぜんぶ 1 つにまぜて、モノラルで集める
  const node = new AudioWorkletNode(ctx, 'recorder', { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const bufs = [];
  node.port.onmessage = (e) => bufs.push(e.data);
  streams.forEach((stream, i) => {
    const src = ctx.createMediaStreamSource(stream);
    src.connect(node);
    // タブの音は、録っているあいだ聞こえなくなるので、スピーカーにも流す (OS の音はもともと聞こえる。マイクは流さない)
    if (i === 0 && !source.startsWith('os')) src.connect(ctx.destination);
  });
  // 共有の「停止」や、タブを閉じたときは、そこまでを書き起こす
  streams[0].getAudioTracks()[0].onended = guard(async () => { if (rec?.streams === streams) await stopRec(); });
  const t0 = performance.now();
  const timer = setInterval(() => { $('clock').textContent = fmt((performance.now() - t0) / 1000); }, 250);
  rec = { streams, ctx, bufs, timer, label: SOURCES[source].label };
  $('rec').classList.add('on'); $('rec').disabled = true; $('stop').disabled = false; $('source').disabled = true;
  status(`録音中… (${rec.label}を録っています)`);
  // 録っているあいだにモデルを読んでおく
  Promise.all([getAsr(), $('spk').checked && loadDiarizer()]).then(() => rec && status(`録音中… (${rec.label}。モデルの準備はできています)`));
}

async function stopRec() {
  const { streams, ctx, bufs, timer, label } = rec; rec = null;
  clearInterval(timer);
  for (const s of streams) s.getTracks().forEach((t) => t.stop());
  await ctx.close();
  $('rec').classList.remove('on'); $('rec').disabled = false; $('stop').disabled = true; $('source').disabled = false;
  const audio = new Float32Array(bufs.reduce((n, b) => n + b.length, 0));
  let o = 0; for (const b of bufs) { audio.set(b, o); o += b.length; }
  return await transcribe(audio, label);
}

async function fromFile(file) {
  status(`読みこみ中… ${file.name}`);
  const url = URL.createObjectURL(file);
  try { await transcribe(await read_audio(url, SR), file.name); } finally { URL.revokeObjectURL(url); }
}

function guard(fn) {
  return async (...a) => {
    try { await fn(...a); } catch (e) { console.error(e); status(e.ask ? e.message : 'エラー: ' + e.message); }
  };
}
$('source').onchange = () => { $('rec').textContent = SOURCES[$('source').value].button; };
// 動かす所を変えたら、そちらで読みなおしておく (録音中・書き起こし中は、次の書き起こしのときに読む)
$('device').onchange = () => { if (!rec && !busy) preload(); };
$('spk').onchange = () => { if ($('spk').checked && !busy) preload(); };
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
window.__rec = { start: (tabId) => startRec(tabId), stop: () => stopRec(), active: () => !!rec };
window.__ready = () => getAsr().then(() => true); // 自動テスト用: 先読みが終わるのを待つ

preload();
