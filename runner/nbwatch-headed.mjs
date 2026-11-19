#!/usr/bin/env node
// D机监测网页常驻有头（2026-10-29 作者令「D机监测网页常驻有头」）
// 用独立有头 Chrome 把管理端「NB 消耗监测」页（127.0.0.1:19224/nbwatch.html）常驻开在本机桌面
//
// 用法：
//   node runner/nbwatch-headed.mjs          # 幂等确保窗口在（已在则什么都不做）后退出
//   node runner/nbwatch-headed.mjs serve    # 常驻守护：60s 巡检，窗口挂了自动拉起（配 boot-services/setsid）
// env：
//   NBWATCH_URL     缺省 http://127.0.0.1:19224/nbwatch.html
//   NBWATCH_PROFILE 缺省 .nbwatch-headed（仓库根下独立 profile；绝不碰任何受管端口 profile）
//
// 边界：
//   - 只负责「开窗口看页面」，不接 CDP、不碰受管端口；admin.mjs 没起时窗口自然显示连不上，守护不反复杀 Chrome
//   - Linux 有头必须有 X（D机 WSLg=DISPLAY=:0；SSH 手工跑须带 DISPLAY=:0，否则 Chrome 秒退）
//   - Chrome 二进制复用 chrome-path.mjs 口径（Mac=/Applications/…，Linux=google-chrome 候选链）
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { CHROME } from './chrome-path.mjs';

const ROOT = new URL('..', import.meta.url).pathname; // 仓库根（本文件在 runner/ 下）
const URL_ = process.env.NBWATCH_URL || 'http://127.0.0.1:19224/nbwatch.html';
const PROFILE = process.env.NBWATCH_PROFILE || '.nbwatch-headed';
const PROFILE_ABS = path.join(ROOT, PROFILE);
const SERVE = process.argv[2] === 'serve';
const TICK = +(process.env.NBWATCH_TICK_MS || 60 * 1000);

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 该常驻窗口是否在跑（按 profile 路径匹配进程，实例唯一不误伤别的 Chrome）
function alive() {
  try {
    const pid = execFileSync('pgrep', ['-f', `user-data-dir=${PROFILE_ABS}`], { encoding: 'utf8' }).trim();
    return !!pid;
  } catch { return false; }
}

function ensureProfile() {
  if (fs.existsSync(PROFILE_ABS)) return '复用';
  fs.mkdirSync(PROFILE_ABS, { recursive: true });
  return '新建';
}

function launch() {
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    console.error('[nbwatch-headed] ✗ Linux 有头必须带 DISPLAY（D机=DISPLAY=:0），拒绝拉起');
    process.exit(2);
  }
  const prof = ensureProfile();
  const bin = CHROME;
  const flags = [
    `--user-data-dir=${PROFILE_ABS}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--hide-crash-restore-bubble',
    '--window-size=1680,1000',
    '--window-position=0,0',
    URL_,
  ];
  const chrome = spawn(bin, flags, { detached: true, stdio: 'ignore' });
  chrome.unref();
  console.log(`[nbwatch-headed] 拉起有头 Chrome（profile ${PROFILE}：${prof}）→ ${URL_}（pid ${chrome.pid}）`);
}

// ── 单次模式：幂等确保在跑 ──────────────────────────────────────────────
if (!SERVE) {
  if (alive()) {
    console.log(`[nbwatch-headed] 已在常驻（profile ${PROFILE}），不动`);
  } else {
    launch();
    // 3s 后回验一次进程存活（Chrome 秒退=环境异常，如无 X server）
    await sleep(3000);
    if (!alive()) { console.error('[nbwatch-headed] ✗ 拉起后 3s 内进程不在（查 DISPLAY/二进制路径）'); process.exit(3); }
    console.log('[nbwatch-headed] ✓ 回验进程在跑');
  }
  process.exit(0);
}

// ── serve 模式：常驻守护（挂了才拉，不主动重启健康的窗口）────────────────
console.log(`[nbwatch-headed] 守护启动 tick=${TICK}ms url=${URL_}`);
for (;;) {
  if (!alive()) {
    try { launch(); } catch (e) { console.error('[nbwatch-headed] 拉起失败:', e.message); }
  }
  await sleep(TICK);
}
