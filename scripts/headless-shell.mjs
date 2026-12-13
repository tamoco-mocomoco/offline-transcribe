// Chrome の headless shell で、HTML を PNG に撮る (アイコンとストアの画像で使う。依存は足さない)
//   HEADLESS_SHELL=<パス> で場所を渡せる。なければ Playwright のキャッシュから探す
import { existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function findShell() {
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

// html (ファイルのパスか URL) を width×height で撮る。
// transparent: 背景を透明に。scale: 画素の倍率。wait: ウェブフォントなどを待つ時間 (ミリ秒)
export function screenshot(html, out, { width, height, transparent = false, scale = 1, wait = 0 }) {
  const profile = mkdtempSync(join(tmpdir(), 'ote-shell-'));
  try {
    const url = /^[a-z]+:/.test(html) ? html : pathToFileURL(html).href;
    const r = spawnSync(findShell(), [
      '--hide-scrollbars', `--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`,
      ...(transparent ? ['--default-background-color=00000000'] : []),
      ...(wait ? [`--virtual-time-budget=${wait}`] : []),
      `--user-data-dir=${profile}`, `--screenshot=${out}`, url,
    ], { encoding: 'utf8', timeout: 120000 });
    if (r.status !== 0 || !existsSync(out)) throw new Error(`${out} を撮れません\n${r.stderr}`);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}
