// assets/icon*.svg から、拡張のアイコン (extension/icons/icon-<size>.png) を作る。
// 依存を足さないよう、Chrome の headless shell の --screenshot で、透明な背景のまま撮る。
//   node scripts/icons.mjs        (HEADLESS_SHELL=<パス> で場所を渡せる。なければ Playwright のキャッシュから探す)
import { writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screenshot } from './headless-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'extension/icons');
// ツールバー用 (16・32・48) は余白なしの太い絵、ストアと拡張の一覧用 (128) は 16 px の余白つき
const SIZES = [[16, 'icon-small.svg'], [32, 'icon-small.svg'], [48, 'icon-small.svg'], [128, 'icon.svg']];

const tmp = mkdtempSync(join(tmpdir(), 'ote-icons-'));
mkdirSync(OUT, { recursive: true });
try {
  for (const [size, file] of SIZES) {
    copyFileSync(join(ROOT, 'assets', file), join(tmp, file));
    writeFileSync(join(tmp, 'i.html'), `<!doctype html><body style="margin:0"><img src="${file}" width="${size}" height="${size}"></body>`);
    screenshot(join(tmp, 'i.html'), join(OUT, `icon-${size}.png`), { width: size, height: size, transparent: true });
    console.log(`extension/icons/icon-${size}.png`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
