// screenshots.html を、ストアに出す画像にする (out/、git には入れない)。
//   node store/listing/capture.mjs     (先に、拡張の本物の画面を shots/ に撮っておく)
//   node store/listing/render.mjs
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { screenshot } from '../../scripts/headless-shell.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const FRAMES = [
  ['s1', 'screenshot-1.png', 1280, 800],
  ['s2', 'screenshot-2.png', 1280, 800],
  ['s3', 'screenshot-3.png', 1280, 800],
  ['s4', 'screenshot-4.png', 1280, 800],
  ['small', 'promo-small.png', 440, 280],
  ['marquee', 'promo-marquee.png', 1400, 560],
];
if (!existsSync(join(HERE, 'shots/panel-speakers.png'))) throw new Error('先に node store/listing/capture.mjs で、拡張の画面を撮ってください');
mkdirSync(OUT, { recursive: true });
const page = pathToFileURL(join(HERE, 'screenshots.html')).href;
for (const [id, name, width, height] of FRAMES) {
  // ウェブフォント (Noto Sans JP) を読みこむまで待つ
  screenshot(`${page}?only=${id}`, join(OUT, name), { width, height, wait: 8000 });
  console.log(`out/${name}`);
}
