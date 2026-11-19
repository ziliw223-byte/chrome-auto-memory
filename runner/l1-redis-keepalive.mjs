#!/usr/bin/env node
// runner/l1-redis-keepalive.mjs —— L1 认证状态服务（lite）掉线自愈 + 只读告警守护
//
// 2026-11-19 作者定稿；风格照抄 runner/l5-keepalive.mjs（首跳延后 / 端口有人听=健康不拉 / 防双开），
// 但存活判定**弃用裸 pgrep -f**（AGENTS 实测 pgrep -f 会自匹配 bash、且 PID 复用会误判）→ 统一 pidfile+cmdline：
//   ① 读 <dir>/lite.pid → /proc/<pid>/cmdline 必须含 l1-redis-lite.mjs 才算在跑；
//   ② 在跑 + PING 通 → 健康：再看 INFO，read_only=1 → **只告警不重启**（磁盘级故障重启不解决且会掩盖现场）；
//   ③ 不在跑/端口没人听 → 重新拉起（detached，脱离本进程组）；
//   ④ 端口有人听但 pidfile 不符 → 端口冲突态：只告警不杀（服务菜单之外没有操作）。
// 用法: node runner/l1-redis-keepalive.mjs [端口=6379] [数据目录]
// 日志: $HOME/l1-redis-lite-<port>.log（与 lite 同文件；L1_KA_LOG 可覆盖）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConf } from './l1-redis-conf.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LITE = path.join(HERE, 'l1-redis-lite.mjs');
const argv = process.argv.slice(2);
const CONF = resolveConf(process.env, argv);
const LOG = process.env.L1_KA_LOG || CONF.log;
const FIRST_TICK_MS = +(process.env.L1_KA_FIRST_MS || 15000);   // 给同批 boot 拉起的 lite 留 listen 时间
const TICK_MS = +(process.env.L1_KA_TICK_MS || 60000);

const say = line => { try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] [l1-ka] ${line}\n`); } catch { /* 日志不可写不致命 */ } };

function pidAlive() {                                          // pidfile + cmdline 双验
  let pid = 0;
  try { pid = Number(fs.readFileSync(CONF.pidfile, 'utf8').trim()); } catch { return 0; }
  if (!pid) return 0;
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('l1-redis-lite.mjs') ? pid : 0; }
  catch { return 0; }
}
function ping() {                                              // 0=PONG 可达
  return new Promise(resolve => {
    const s = net.connect({ port: CONF.port, host: CONF.host });
    const t = setTimeout(() => { try { s.destroy(); } catch { /* 已断 */ } resolve(false); }, 1000);
    s.on('connect', () => s.write('*1\r\n$4\r\nPING\r\n'));
    s.on('data', d => { clearTimeout(t); try { s.destroy(); } catch { /* 已断 */ } resolve(String(d).includes('PONG')); });
    s.on('error', () => { clearTimeout(t); resolve(false); });
  });
}
function info() {                                              // 只读 {read_only}；异常=读不到
  return new Promise(resolve => {
    const s = net.connect({ port: CONF.port, host: CONF.host });
    let buf = '';
    const t = setTimeout(() => { try { s.destroy(); } catch { /* 已断 */ } resolve(null); }, 1000);
    s.on('connect', () => s.write('*1\r\n$4\r\nINFO\r\n'));
    s.on('data', d => {
      buf += d;
      const i = buf.indexOf('\r\n');
      if (buf.startsWith('$') && i > 0) {
        const len = Number(buf.slice(1, i));
        if (len < 0) { clearTimeout(t); s.destroy(); resolve(null); return; }
        if (buf.length >= i + 2 + len + 2) {
          clearTimeout(t); s.destroy();
          const body = buf.slice(i + 2, i + 2 + len);
          const ro = /^read_only:1$/m.test(body);
          const st = (body.match(/^state:(.*)$/m) || [])[1] || 'ok';
          resolve({ read_only: ro, state: st });
        }
      }
    });
    s.on('error', () => { clearTimeout(t); resolve(null); });
  });
}
function start() {
  const base = { ...process.env, L1_REDIS_PORT: String(CONF.port), L1_REDIS_DIR: CONF.dir };
  const child = spawn(process.execPath, [LITE, '--port', String(CONF.port), '--dir', CONF.dir], {
    cwd: HERE, env: base, detached: true, stdio: ['ignore', 'ignore', 'ignore'],
  });
  child.unref();
  return child.pid;
}

let alarmRo = 0;
async function tick() {
  const up = await ping();
  if (up) {
    const i = await info();
    if (i && i.read_only) {
      alarmRo++;
      if (alarmRo === 1 || alarmRo % 10 === 0) {              // 首次 + 每 10 轮（约 10 分钟）汇总一行，防刷屏
        say(`AOF_READ_ONLY port=${CONF.port} state=${i.state} 连续 ${alarmRo} 轮只读：登录/登出/踢出全拒、认证全红；` +
          '不自动重启（磁盘级故障重启不解决）→ 修/换 AOF 后人工重启 lite');
      }
    } else alarmRo = 0;
    return;                                                    // PING 通=在跑（含只读态，只告警）
  }
  const pid = pidAlive();
  if (pid) { say(`PING_FAIL_BUT_PROC pid=${pid} port=${CONF.port}（进程在、端口不通，下轮再判；连续 3 轮按卡死处置）`); return; }
  const occupied = await new Promise(resolve => {              // 端口有人听但 pidfile 不符 → 冲突态
    const s = net.connect({ port: CONF.port, host: CONF.host });
    const t = setTimeout(() => { try { s.destroy(); } catch { /* 已断 */ } resolve(false); }, 600);
    s.on('connect', () => { clearTimeout(t); s.destroy(); resolve(true); });
    s.on('error', () => { clearTimeout(t); resolve(false); });
  });
  if (occupied) { say(`PORT_CONFLICT port=${CONF.port}（有监听但非本守护管理的 lite，不杀不抢，待作者裁决）`); return; }
  const np = start();
  say(`RESPAWN pid=${np} port=${CONF.port} dir=${CONF.dir}`);
}

setTimeout(async () => {                                        // 首跳延后（同 l5-keepalive 竞态经验）
  await tick();
  setInterval(() => { tick().catch(e => say('tick-error ' + String(e && e.message || e))); }, TICK_MS);
}, FIRST_TICK_MS);
say(`watch port=${CONF.port} dir=${CONF.dir} pid=${process.pid}`);
