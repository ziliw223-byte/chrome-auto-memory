// runner/chrome-path.mjs —— Chrome 可执行文件跨平台解析（2026-10-19 Windows/WSL 迁移作者令）
// 用法: import { CHROME } from './chrome-path.mjs';
// CHROME_BIN 环境变量可覆盖（装在非默认位置时用，如便携版/企业部署路径/WSL 自定义）。
// 平台: win32=Windows 原生；darwin=macOS；linux=Linux 含 WSL2（按常见安装路径探测，首个可执行命中即用）。
import fs from 'node:fs';

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  if (process.platform === 'win32') return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  // linux（含 WSL）: deb/rpm 安装的常见落点 + chromium 备选
  const cands = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const c of cands) {
    try { fs.accessSync(c, fs.constants.X_OK); return c; } catch {}
  }
  // 未命中：返回缺省值让后续 spawn 报 ENOENT 时路径可辨识（也提示装 Chrome）
  return '/usr/bin/google-chrome';
}

export const CHROME = findChrome();
