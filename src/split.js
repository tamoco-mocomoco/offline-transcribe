// 無音のところで音声を区切る。
// Transcribe 2 Nano に 1 分の会議をまとめて渡すと、30 秒あたりから句読点が付かなくなった。
// 短く切りすぎると文の途中に「。」が入るので、区切りが minSec〜maxSec 秒になる範囲で、いちばん長い無音の真ん中で切る。
export function splitAtPauses(audio, sr = 16000, minSec = 10, maxSec = 25) {
  const hop = Math.round(sr * 0.03); // 30 ms ごとに見る
  const n = Math.floor(audio.length / hop);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) s += audio[j] * audio[j];
    rms[i] = Math.sqrt(s / hop);
  }
  const loud = [...rms].sort((x, y) => x - y)[Math.floor(n * 0.9)] || 0;
  // 静かなところの [真ん中のフレーム, 長さ (フレーム数)]
  const gaps = [];
  for (let i = 0, run = 0; i <= n; i++) {
    if (i < n && rms[i] < loud * 0.05) { run++; continue; }
    if (run > 0) gaps.push([i - Math.ceil(run / 2), run]);
    run = 0;
  }
  const fps = sr / hop, pieces = [];
  let start = 0;
  while ((n - start) / fps > maxSec) {
    const inRange = gaps.filter(([mid]) => mid - start >= minSec * fps && mid - start <= maxSec * fps);
    const cut = inRange.length
      ? inRange.reduce((best, g) => (g[1] > best[1] ? g : best))[0]
      : start + Math.floor(maxSec * fps);
    pieces.push([start * hop, cut * hop]);
    start = cut;
  }
  pieces.push([start * hop, audio.length]);
  return pieces;
}

// 10 ms ごとの声の大きさと、「無音」とみなすしきい値 (静かなところと大きなところのあいだの 5% の高さ)。diarize.js でも使う
export const HOP = 160; // 16 kHz で 10 ms
export function loudness(audio) {
  const n = Math.floor(audio.length / HOP), rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) s += audio[j] * audio[j];
    rms[i] = Math.sqrt(s / HOP);
  }
  const sorted = [...rms].sort((x, y) => x - y);
  const quiet = sorted[Math.floor(n * 0.1)] || 0, loud = sorted[Math.floor(n * 0.9)] || 0;
  // まったくの無音 (ミュートしたタブなど) でも「声」とみなさないよう、しきい値は -80 dBFS より下げない
  return { rms, thr: Math.max(1e-4, quiet + (loud - quiet) * 0.05) };
}

// [a, b) の前後の無音を削り、声の前後に lead 秒だけ残す。声がなければ null。
// Transcribe 2 Nano は、区切りの頭に 0.2 秒以上の無音があると、段落まるごと句読点を付けないことがあった
// (3 人の会議で 4 段落のうち 1 つ)。0.05〜0.1 秒にそろえると、どの段落にも付いた。
export function trimSilence({ rms, thr }, a, b, lead = 0.1, sr = 16000) {
  let f0 = Math.ceil(a / HOP), f1 = Math.min(rms.length, Math.floor(b / HOP)) - 1;
  while (f0 <= f1 && rms[f0] < thr) f0++;
  while (f1 >= f0 && rms[f1] < thr) f1--;
  if (f0 > f1) return null;
  return [Math.max(a, f0 * HOP - Math.round(lead * sr)), Math.min(b, (f1 + 1) * HOP + Math.round(lead * sr))];
}

// [a, b) の中で、いちばん長い無音の真ん中 (両はしから minSec 秒以上はなれたところ)。なければ null
export function longestPause({ rms, thr }, a, b, minSec = 1, sr = 16000) {
  const m = Math.round(minSec * sr / HOP);
  let best = null, run = 0;
  for (let f = Math.ceil(a / HOP) + m; f < Math.floor(b / HOP) - m; f++) {
    if (rms[f] < thr) { run++; if (!best || run > best[1]) best = [f - Math.floor(run / 2), run]; } else run = 0;
  }
  return best ? best[0] * HOP : null;
}
