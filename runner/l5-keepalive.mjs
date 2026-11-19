#!/usr/bin/env node
// runner/l5-keepalive.mjs —— L5 素材上传面板 · 掉线自愈守护（2026-11-07 作者批「刷新一下就无法访问」根治配套）
// 每 60s 探 http://127.0.0.1:<PORT>/api/ping；DOWN → 按同参重新拉起（detached，脱离本守护进程组）。
//
// 2026-11-07 竞态修复（开机双开 EADDRINUSE 教训）：
//   ① 首跳延后 15s（等 boot-services 里同批拉起的面板 listen）；
//   ② ping 失败先探端口——端口有人听 = 正在启动/健康 → 不拉；
//   ③ 再 pgrep 复核——已有 panel 进程在跑 → 不拉；
//   ④ 进程在但端口持续 3 轮（约 3min）不通 → 判卡死，杀掉重拉。
//
// 用法: node runner/l5-keepalive.mjs [端口=19226]
// 日志: /home/lenovo/panel-l5.log（持久路径，WSL 重启不丢；L5_KA_LOG 可覆盖）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PANEL = path.join(HERE, 'panel', 'panel.mjs');
const ROOT = path.resolve(HERE, '..');
const PORT = +(process.argv[2] || 19226);
const FIRST_TICK_MS = 15000;        // 首跳延后：给同批拉起的面板留 listen 时间
const TICK_MS = 60000;              // 探活周期
const COOLDOWN_MS = 45000;          // 刚拉起还没 listen 完 → 不重复拉（防双开撞端口）
const STUCK_ROUNDS = 3;             // 进程在、端口不通连续 N 轮 → 判卡死
const LOG = process.env.L5_KA_LOG || path.join(os.homedir(), 'panel-l5.log'); // 2026-11-11 按机取家目录（机器1 lenovo 同值零变化）

let lastSpawn = 0;
let stuck = 0;

function log(m) {
  const line = `[${new Date().toISOString()}] [l5-keepalive] ${m}\n`;
  try { fs.appendFileSync(LOG, line); } catch { try { process.stdout.write(line); } catch {} }
}

async function ping() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/ping`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch { return false; }
}

// 端口是否有人监听（连得上 = 启动中或健康）
function portBusy() {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port: PORT });
    const done = v => { try { s.destroy(); } catch {} resolve(v); };
    s.setTimeout(1500, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// 已有 panel 进程在跑？—— 用 /proc 精确匹配：必须是 node 进程、argv 含 panel.mjs 且下一参数=本端口。
// （原 pgrep -f 会把 cmdline 里含 "panel.mjs 19226" 的 shell/测试命令误判成面板 → 有误杀风险，2026-11-07 当场实测到）
function panelPids() {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)); } catch { return out; }
  for (const d of entries) {
    const pid = +d;
    if (pid === process.pid) continue;
    let argv = [];
    try { argv = fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { continue; }
    if (!argv.length) continue;
    if (!/^node(?:\.exe)?$/i.test(path.basename(argv[0]))) continue;          // 只认 node 进程
    const i = argv.findIndex(a => a.endsWith('panel.mjs'));
    if (i < 0) continue;
    if (String(argv[i + 1] || '') !== String(PORT)) continue;                 // 端口必须一致
    out.push(pid);
  }
  return out;
}

function spawnPanel() {
  if (!fs.existsSync(PANEL)) { log(`面板文件不存在: ${PANEL}`); return; }
  let fd = null;
  try { fd = fs.openSync(LOG, 'a'); } catch {}
  let p;
  try {
    p = spawn(process.execPath, [PANEL, String(PORT)], {
      cwd: ROOT, detached: true, stdio: ['ignore', fd ?? 'ignore', fd ?? 'ignore'],
    });
  } catch (e) { log(`拉起失败: ${String((e && e.message) || e)}`); return; }
  if (fd != null) { try { fs.closeSync(fd); } catch {} }
  p.unref();
  lastSpawn = Date.now();
  log(`已拉起 panel(${PORT}) pid=${p.pid}`);
}

async function tick() {
  if (await ping()) { stuck = 0; return; }
  if (await portBusy()) { stuck = 0; return; }              // 有人听 = 启动中/健康 → 不拉（防双开）
  const pids = panelPids();
  if (pids.length) {
    stuck += 1;
    if (stuck < STUCK_ROUNDS) { log(`panel 进程在(pid=${pids.join(',')})但端口不通，第 ${stuck}/${STUCK_ROUNDS} 轮再看`); return; }
    log(`panel 卡死 ${stuck} 轮 → 杀掉重拉 (pid=${pids.join(',')})`);
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    stuck = 0;
    await new Promise(r => setTimeout(r, 1000));
  }
  if (Date.now() - lastSpawn < COOLDOWN_MS) return;
  log(`panel(${PORT}) DOWN → 拉起`);
  spawnPanel();
}

log(`守护启动 port=${PORT} tick=${TICK_MS}ms 首跳=${FIRST_TICK_MS}ms`);
setTimeout(() => { tick(); setInterval(tick, TICK_MS); }, FIRST_TICK_MS);
