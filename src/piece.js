// 1 区切りぶんの音声を書き起こす (句読点が消えたときのやりなおしつき)。ブラウザに依存しないので、node でもテストできる
import { trimSilence, longestPause } from './split.js';

// 句読点が 1 つもない、ある程度長い書き起こし (Transcribe 2 Nano がたまにこうなる)
export const unpunctuated = (t) => t.length >= 20 && !/[。、？！?!]/.test(t);

// 1 区切りぶんを書き起こす。前後の無音は 0.1 秒を残して削る。
// それでも句読点が 1 つも付かなければ、残す無音の長さを変えて、それでもだめなら、いちばん長い無音で 2 つに分けて、やりなおす
export async function asrPiece(model, audio, loud, a, b, opts, depth = 0) {
  let first = null;
  for (const lead of [0.1, 0.05, 0.2]) {
    const r = trimSilence(loud, a, b, lead);
    if (!r) return { text: '', start: a };
    const text = (await model(audio.subarray(...r), opts)).text ?? '';
    first ??= { text, start: r[0] };
    if (!unpunctuated(text)) return { text, start: r[0], retried: lead !== 0.1 };
  }
  const mid = depth < 2 ? longestPause(loud, a, b) : null;
  if (mid) {
    const x = await asrPiece(model, audio, loud, a, mid, opts, depth + 1);
    const y = await asrPiece(model, audio, loud, mid, b, opts, depth + 1);
    const text = x.text + y.text;
    if (!unpunctuated(text)) return { text, start: x.text ? x.start : y.start, retried: true };
  }
  return first;
}
