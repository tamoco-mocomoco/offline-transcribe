// assets/icon*.svg から、拡張のアイコン (extension/icons/icon-<size>.png) を作る。
// 依存を足さないよう、Chrome の headless shell の --screenshot で、透明な背景のまま撮る。
//   node scripts/icons.mjs        (HEADLESS_SHELL=<パス> で場所を渡せる。なければ Playwright のキャッシュから探す)
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'extension/icons');
// ツールバー用 (16・32・48) は余白なしの太い絵、ストアと拡張の一覧用 (128) は 16 px の余白つき
const SIZES = [[16, 'icon-small.svg'], [32, 'icon-small.svg'], [48, 'icon-small.svg'], [128, 'icon.svg']];

function findShell() {
  if (process.env.HEADLESS_SHELL) return process.env.HEADLESS_SHELL;
  const cache = join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse() : [];
  for (const d of dirs) {
    for (const sub of readdirSync(join(cache, d))) {
      const exe = join(cache, d, sub, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
      if (existsSync(exe)) return exe;
    }
  }
  throw new Error('chrome-headless-shell が見つかりません (npx playwright install chromium-headless-shell などで入れて、HEADLESS_SHELL=<パス> で渡してください)');
}

const shell = findShell();
const tmp = mkdtempSync(join(tmpdir(), 'ote-icons-'));
mkdirSync(OUT, { recursive: true });
try {
  for (const [size, file] of SIZES) {
    copyFileSync(join(ROOT, 'assets', file), join(tmp, file));
    writeFileSync(join(tmp, 'i.html'), `<!doctype html><body style="margin:0"><img src="${file}" width="${size}" height="${size}"></body>`);
    const out = join(OUT, `icon-${size}.png`);
    const r = spawnSync(shell, [
      '--hide-scrollbars', '--default-background-color=00000000', `--window-size=${size},${size}`,
      `--user-data-dir=${join(tmp, 'profile')}`, `--screenshot=${out}`, `file://${join(tmp, 'i.html')}`,
    ], { encoding: 'utf8', timeout: 60000 });
    if (r.status !== 0 || !existsSync(out)) throw new Error(`icon-${size}.png を作れません\n${r.stderr}`);
    console.log(`extension/icons/icon-${size}.png`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
