#!/usr/bin/env node
// runner/l6-ensure9251.mjs —— 第六阶段专用 Chrome(9251) 自行拉起 + 会话保活（2026-11-09 作者批）
//
// 背景: 网页/纯脚本点运行 → cl_getids 探 9251 → DOWN → exit 2 →「日期目录解析失败」，用户必须手工拉起。
// 口径: 按 memories/创量平台.md「专用端口 9251」执行 —— 探 DOWN 再拉（用时拉齐）、拉前删 Singleton* 残留锁、
//       登录失效自愈走 cl-keepalive（仅 exit 2/5 转人工）。命令硬编码于本文件，不读记忆文件、不读凭据。
// 用法: import { ensurePort, ensureSession } from './l6-ensure9251.mjs';
//   ensurePort({ port, log })     → { ok, launched, tail }   探活→(DOWN)删锁→拉起→等就绪→等 cl.mobgi.com 页
//   ensureSession({ port, log })  → { ok, fresh, healed, tail }  --check→过期则换票→复核
// 纪律: 单飞（并发调用共享同一次动作，防双开/并发换票互踢）；零平台写入；凭据不碰。
// win32（2026-11-09 客户机分发适配）: profile 落仓库目录、Chrome 走标准安装路径、进程探测走 PowerShell CIM
//       （Win11 24H2 已移除 wmic，禁用 Win32_Process via wmic）；env L6_CHROME / CL_P6_PROFILE 可覆盖。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clProfileDir } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：profile 按机解析

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const isWin = process.platform === 'win32';
const NODE = (() => {
  const c = [process.env.L6_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
  return c.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;
})();

// 9251 专用实例（memories/创量平台.md 原文口径；profile 专用勿挪他用）
// 2026-11-13 作者令「L6网页运行创量端口默认无头」→ 9251 缺省无头拉起（原无 headless 字段=有头开窗）；
//   逃生位 L6_9251_FORM=headed 临时恢复有头（人工看盘/救援），缺省零扰动走无头。
// 9226（2026-11-10 客户机「目录树浏览端口DOWN」接入，丹妮机截图实锤）：L5 创量会话口，profile 口径同 tt5-pre LAUNCH
// （客户机 A=.mobgi-profile6 / 机器1 WSL B=.b-mobgi-profile6，CL_CL_PROFILE 可覆盖）；恒 headless（account.mjs START 规格）
const CHROME = process.env.L6_CHROME || (isWin
  ? (['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || 'chrome.exe')
  : 'google-chrome');
const CFG = {
  '9251': {
    profile: process.env.CL_P6_PROFILE || path.join(ROOT, '.b-mobgi-profile-p6'),
    url: 'https://cl.mobgi.com/',
    chrome: CHROME,
    headless: (process.env.L6_9251_FORM || 'headless') !== 'headed', // 2026-11-13 作者令：L6 网页运行创量口缺省无头
  },
  '9226': {
    profile: process.env.CL_CL_PROFILE || clProfileDir('9226'),
    url: 'https://cl.mobgi.com/',
    chrome: CHROME,
    headless: true,
  },
  // 2026-11-11 作者令「三个客户机多余的创量口完全删掉」（留 9225 主口+9236 池2，9226 删）：
  //   客户机 L5/目录树会话口改走 9225（panel clPort 归一到此）；作者机/执行机恒走 9226，本条目零使用零变化。
  '9225': {
    profile: process.env.CL_CL_PROFILE_A || path.join(ROOT, '.mobgi-profile'),
    url: 'https://cl.mobgi.com/',
    chrome: CHROME,
    headless: true,
  },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = async (u, ms = 3000) => {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(u, { signal: ac.signal }); return r.ok ? await r.json() : null; }
  catch { return null; } finally { clearTimeout(t); }
};

function runNode(script, args, env = {}, timeoutMs = 180000) {
  return new Promise(resolve => {
    let out = '', err = '';
    const abs = path.isAbsolute(script) ? script : path.join(HERE, script);
    let p;
    try { p = spawn(NODE, [abs, ...args], { cwd: HERE, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }); }
    catch (e) { return resolve({ code: -1, out, err: String(e.message || e) }); }
    p.stdout.on('data', b => { out += b; if (out.length > 20000) out = out.slice(-20000); });
    p.stderr.on('data', b => { err += b; if (err.length > 20000) err = err.slice(-20000); });
    const tm = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeoutMs);
    p.on('error', e => { clearTimeout(tm); resolve({ code: -1, out, err: String(e.message || e) }); });
    p.on('close', code => { clearTimeout(tm); resolve({ code, out, err }); });
  });
}

const pgrepProfile = profile => new Promise(resolve => {
  let o = '';
  let p;
  if (isWin) {
    // Win11 24H2 无 wmic → PowerShell CIM 查命令行含 profile 的 chrome 进程
    const q = `(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' } | ForEach-Object { $_.ProcessId }) -join [char]10`;
    try { p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', q], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
    catch { return resolve([]); }
  } else {
    try { p = spawn('pgrep', ['-f', profile], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { return resolve([]); }
  }
  p.stdout.on('data', b => { o += b; });
  p.on('error', () => resolve([]));
  p.on('close', () => resolve(o.split('\n').map(s => s.trim()).filter(Boolean)));
});

// ── 端口就绪探活 ──
async function portAlive(port) { return !!(await getJSON(`http://127.0.0.1:${port}/json/version`)); }

// ── 等 cl.mobgi.com 页面就绪：有 tab 且 document.readyState=complete ──
// 实测坑（2026-11-09 首跑）：端口就绪≠页面加载完。刚拉起就换票 → mobgi-login 读到加载中的 URL
// （还不是 /login）判「可能已登录，跳过填值」→ 页面随后跳 /login → 换票 exit 2 假失败。故必须等加载完。
async function waitClPage(port, timeoutMs, log) {
  const t0 = Date.now();
  let warned = false;
  while (Date.now() - t0 < timeoutMs) {
    const pages = await getJSON(`http://127.0.0.1:${port}/json`, 3000);
    const tab = Array.isArray(pages) ? pages.find(p => p.type === 'page' && String(p.url || '').includes('cl.mobgi.com')) : null;
    if (tab && tab.webSocketDebuggerUrl) {
      const state = await new Promise(res => {
        let ws, done = false;
        const finish = v => { if (done) return; done = true; try { ws && ws.close(); } catch {} res(v); };
        const tm = setTimeout(() => finish(null), 4000);
        try { ws = new WebSocket(tab.webSocketDebuggerUrl); } catch { clearTimeout(tm); return finish(null); }
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'document.readyState', returnByValue: true } }));
        ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.id === 1) { clearTimeout(tm); finish(m.result?.result?.value || null); } } catch { /* 忽略 */ } };
        ws.onerror = () => { clearTimeout(tm); finish(null); };
      });
      if (state === 'complete') return true;
      if (!warned && Date.now() - t0 > 8000) { log?.('[ensure9251] 等页面加载完成…'); warned = true; }
    }
    await sleep(600);
  }
  log?.(`[ensure9251] 提示: ${timeoutMs / 1000}s 内 cl.mobgi.com 页未加载完（继续，后续 keepalive 自愈会补）`);
  return false;
}

// ── 拉起：探 DOWN → 无活进程才删 Singleton* → 启动 → 等端口 → 等页面 ──
async function doEnsurePort(port, log) {
  if (await portAlive(port)) return { ok: true, launched: false };
  const cfg = CFG[port];
  if (!cfg) return { ok: false, launched: false, tail: `端口 ${port} DOWN —— 无该端口的自动拉起配置（仅 9225/9226/9251 有专用实例）` };

  log?.(`[ensure9251] 端口 ${port} DOWN → 自动拉起专用实例…`);
  const live = await pgrepProfile(cfg.profile);
  if (live.length) {
    // 有活进程占着 profile 却没监听端口 → 可能在启动中或已卡死；等 10s，仍不起来则不硬拉（防双开损坏 profile）
    log?.(`[ensure9251] profile 已被 pid=${live.join(',')} 占用 → 等待其就绪 10s…`);
    for (let i = 0; i < 20; i++) { if (await portAlive(port)) return { ok: true, launched: false }; await sleep(500); }
    return { ok: false, launched: false, tail: `profile 被 pid=${live.join(',')} 占用但端口 ${port} 未监听（可能卡死）—— 请人工处理，不硬拉防双开` };
  }

  // 残留锁（死进程遗留）：有活进程时绝不删，上面已拦
  for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
    try { fs.rmSync(path.join(cfg.profile, f), { force: true }); } catch { /* 忽略 */ }
  }
  log?.('[ensure9251] 残留锁已清 → 启动 chrome…');

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${cfg.profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble',
    ...(cfg.headless ? ['--headless=new'] : []),
    cfg.url,
  ];
  try {
    const ch = spawn(cfg.chrome, args, {
      detached: true, stdio: 'ignore', unref: true,
      env: isWin ? { ...process.env } : { ...process.env, DISPLAY: process.env.DISPLAY || ':0' },
    });
    ch.on('error', e => { log?.(`[ensure9251] 启动失败: ${String(e.message || e)}`); });
  } catch (e) {
    return { ok: false, launched: false, tail: `chrome 启动异常: ${String(e.message || e)}` };
  }

  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    if (await portAlive(port)) {
      log?.(`[ensure9251] ✓ 端口 ${port} 就绪（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
      await waitClPage(port, 15000, log);
      return { ok: true, launched: true };
    }
    await sleep(500);
  }
  return { ok: false, launched: false, tail: `拉起后 30s 内端口 ${port} 仍未监听 —— 查显示或 profile 是否损坏${isWin ? '' : `（DISPLAY=${process.env.DISPLAY || ':0'}）`}` };
}

// ── 会话：--check 只读预检 → 过期自动换票 → 复核（仅 exit 2/5 转人工，与记忆口径一致） ──
// ── 会话：--check 只读预检 → 过期自动换票 → 复核（仅 exit 2/5 转人工，与记忆口径一致） ──
// 2026-11-10 作者批「L6 输入层加创量账号密码」：clUser/clPass 非空 → 透传 MOBGI_USER/MOBGI_PASS，
//  cl-keepalive 探活加验「登录账号==所给账号」，不符按过期处理 → mobgi-login 走退出登录+按所给账号登入+回查；
//  双空 = 缺省路径逐字零变化（四/五阶段共用链不受影响）。
async function doEnsureSession(port, log, clUser = '', clPass = '') {
  const cred = clUser ? { MOBGI_USER: String(clUser), MOBGI_PASS: String(clPass || '') } : {};
  // 2026-11-11 排障根治：runNode cwd=runner/ → logx 落 runner/logs/ 与仓库根 logs/ 分家（换票排障被误导）
  //   → 显式 TT_LOG_DIR 钉到仓库根，全部 ka_* 事件单文件合流
  const LOG_DIR = path.join(HERE, '..', 'logs');
  const ck = await runNode('cl-keepalive.mjs', ['--check'], { CL_PORT: port, TT_LOG_DIR: LOG_DIR, ...cred }, 120000);
  if (ck.code === 0) { log?.(clUser ? '[ensure9251] ✓ 会话新鲜（登录账号==所给账号）' : '[ensure9251] ✓ 会话新鲜'); return { ok: true, fresh: true, healed: false }; }
  if (ck.code !== 3) {
    return { ok: false, fresh: false, healed: false, code: ck.code, tail: `会话预检异常（exit ${ck.code}）—— 仅 exit 2/5 转人工手登\n${String(ck.err || ck.out || '').slice(-600)}` };
  }
  log?.(clUser ? '[ensure9251] 会话过期/账号不符 → 按所给账号换票…' : '[ensure9251] 会话过期 → 自动换票…');
  const heal = await runNode('cl-keepalive.mjs', [], { CL_PORT: port, TT_LOG_DIR: LOG_DIR, ...cred }, 300000);
  if (heal.code === 0) { log?.('[ensure9251] ✓ 换票完成、会话已续期'); return { ok: true, fresh: false, healed: true }; }
  return { ok: false, fresh: false, healed: true, code: heal.code, tail: `登录自愈失败（exit ${heal.code}）—— 仅 exit 2/5 转人工手登\n${String(heal.err || heal.out || '').slice(-600)}` };
}

// ── 单飞：并发调用共享同一次动作（面板/编排/纯脚本同进程内防重入；跨进程由 chrome profile 锁天然防双开） ──
// 单飞按「端口+账号」分键：同参并发共用一发；不同账号不并错车（2026-11-10 加账号参数）
let portFlight = null;
let sessionFlight = null;   // { key, p }

export async function ensurePort({ port = '9251', log = null } = {}) {
  if (portFlight) return portFlight;
  portFlight = doEnsurePort(String(port), log).catch(e => ({ ok: false, launched: false, tail: String((e && e.message) || e) }))
    .finally(() => { portFlight = null; });
  return portFlight;
}

export async function ensureSession({ port = '9251', log = null, clUser = '', clPass = '' } = {}) {
  const key = `${String(port)}|${clUser}`;
  if (sessionFlight && sessionFlight.key === key) return sessionFlight.p;
  const prev = sessionFlight ? sessionFlight.p : null;
  const p = (async () => {
    if (prev) await prev.catch(() => {});                 // 异参在途 → 排队等前一发完再跑自己的
    return doEnsureSession(String(port), log, clUser, clPass);
  })().catch(e => ({ ok: false, tail: String((e && e.message) || e) }))
    .finally(() => { if (sessionFlight && sessionFlight.p === p) sessionFlight = null; });
  sessionFlight = { key, p };
  return p;
}

// ── CLI 自检（只读，便于人工验证）: node runner/l6-ensure9251.mjs [port] ──
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const port = process.argv[2] || '9251';
  const log = m => console.error(m);
  const a = await ensurePort({ port, log });
  console.log(JSON.stringify({ step: 'port', ...a }));
  if (!a.ok) process.exit(2);
  const b = await ensureSession({ port, log });
  console.log(JSON.stringify({ step: 'session', ...b }));
  process.exit(b.ok ? 0 : (b.code === 2 || b.code === 5 ? b.code : 3));
}
