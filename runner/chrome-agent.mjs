#!/usr/bin/env node
// runner/chrome-agent.mjs —— Chrome 哑代理（部署在代跑机器；零业务逻辑，可开源给代跑方审阅）
//
// 职责边界（哑字诀）：只做三件事——按调用方下发的**完整 args 原样**拉起 Chrome、按端口关闭 Chrome、
//   profile 目录克隆。不含任何平台知识/启动规格/账号信息；flag 清单的单一真源永远在调用方
//   （你侧 ensure-port.mjs / 各 pool），本文件永不产生业务分歧。
// 用法: node chrome-agent.mjs
// ENV: AGENT_PORT=9300     监听端口（**仅绑 127.0.0.1**；调用方经 SSH 隧道触达，禁直连暴露公网/LAN）
//      AGENT_ROOT=<目录>    profile 根目录（缺省=本文件所在目录；调用方 CHROME_AGENT_ROOT 须与此一致）
//      AGENT_TOKEN=<token>  可选 Bearer 鉴权（设置后所有端点要求 Authorization: Bearer <token>）
//      CHROME_BIN=<路径>    Chrome 可执行覆盖（缺省按平台探测）
// 端点:
//   GET  /health            → {ok, chrome, root, pid, ts}
//   GET  /probe?port=N      → {up}（探本机 127.0.0.1:N/json/version）
//   GET  /stat?name=<prof>  → {exists}（相对 AGENT_ROOT 查 profile 目录存在性）
//   POST /start {port,args} → {status:'started', pid}（args 原样 spawn detached；--user-data-dir 必须落在 AGENT_ROOT 内）
//   POST /kill {port}       → {status:'closed'|'down'|'alive'}（SIGTERM→5s→SIGKILL；win32=taskkill /T /F 树杀）
//   POST /clone {src,dst}   → {status:'cloned'|'reuse'}（相对 AGENT_ROOT；幂等；去锁与大缓存）
//   POST /mkdir {name}      → {status:'ok'}（相对 AGENT_ROOT；幂等；建空 profile 目录）
// 安全: 仅听 127.0.0.1；clone/mkdir 的名字与 start 的 --user-data-dir 解析后必须落在 AGENT_ROOT 内（防目录穿越）。
import http from 'node:http';
import { spawn, exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = +(process.env.AGENT_PORT || 9300);
const ROOT = process.env.AGENT_ROOT || path.dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.AGENT_TOKEN || '';
const IS_WIN = process.platform === 'win32';

// Chrome 可执行探测（chrome-path.mjs 逻辑内联；非机密）
function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  if (IS_WIN) return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const cands = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const c of cands) { try { fs.accessSync(c, fs.constants.X_OK); return c; } catch {} }
  return '/usr/bin/google-chrome';
}
const CHROME = findChrome();

const inRoot = (p) => {           // 目录穿越闸：解析后必须落在 ROOT 内
  const r = path.resolve(ROOT), x = path.resolve(p);
  return x === r || x.startsWith(r + path.sep);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function probe(port, ms = 2500) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

// 监听端口的 PID（win32=netstat -ano 解析 LISTENING；posix=lsof -ti）
function listenPids(port) {
  return new Promise(res => {
    const cmd = IS_WIN ? `netstat -ano -p tcp` : `lsof -ti tcp:${port} -sTCP:LISTEN`;
    exec(cmd, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (e, out) => {
      if (e) return res([]);
      const pids = [];
      for (const line of String(out || '').split('\n')) {
        if (IS_WIN) {
          const cols = line.trim().split(/\s+/);   // 形如: TCP  0.0.0.0:9100  0.0.0.0:0  LISTENING  1234
          if (cols.length >= 5 && cols[3] === 'LISTENING' && new RegExp(`:${port}$`).test(cols[1])) {
            const pid = parseInt(cols[4], 10);
            if (Number.isFinite(pid) && pid > 0) pids.push(pid);
          }
        } else {
          const pid = parseInt(line.trim(), 10);
          if (Number.isFinite(pid) && pid > 0) pids.push(pid);
        }
      }
      res([...new Set(pids)]);
    });
  });
}

async function killPort(port) {
  let pids = await listenPids(port);
  if (!pids.length) return { status: 'down' };
  // 第一刀（SIGTERM 语义档）：win32 无优雅关闭概念 → taskkill /T /F 树杀；posix 杀进程组
  for (const p of pids) {
    if (IS_WIN) { try { exec(`taskkill /PID ${p} /T /F`); } catch {} }
    else { try { process.kill(-p, 'SIGTERM'); } catch {}; try { process.kill(p, 'SIGTERM'); } catch {} }
  }
  await new Promise(r => setTimeout(r, 5000));
  if (!(await probe(port, 1500))) return { status: 'closed' };
  pids = await listenPids(port);                    // 补刀：重查 PID（期间可能换代）再杀
  for (const p of pids) {
    if (IS_WIN) { try { exec(`taskkill /PID ${p} /T /F`); } catch {} }
    else { try { process.kill(-p, 'SIGKILL'); } catch {}; try { process.kill(p, 'SIGKILL'); } catch {} }
  }
  await new Promise(r => setTimeout(r, 1000));
  return { status: (await probe(port, 1500)) ? 'alive' : 'closed' };
}

// profile 克隆（幂等；排除表与 ensure-port 历史 strict 版一致：去实例锁与大缓存，登录态/Cookies 保留）
const SKIP = new Set(['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'RunningChromeVersion', 'DevToolsActivePort']);
const SKIPDIR = new Set(['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache', 'DawnCache', 'Service Worker', 'Media Cache', 'Crashpad']);
function cloneProfile(srcName, dstName) {
  const src = path.resolve(ROOT, srcName), dst = path.resolve(ROOT, dstName);
  if (!inRoot(src) || !inRoot(dst)) throw new Error('clone 路径必须落在 AGENT_ROOT 内');
  if (fs.existsSync(dst)) return { status: 'reuse' };
  if (!fs.existsSync(src)) throw new Error(`源 profile 不存在: ${srcName}`);
  fs.cpSync(src, dst, {
    recursive: true,
    filter: (s) => {
      const base = path.basename(s);
      if (SKIP.has(base)) return false;
      if (fs.statSync(s).isDirectory() && SKIPDIR.has(base)) return false;
      return true;
    },
  });
  return { status: 'cloned' };
}

function startChrome(port, args) {
  if (!Array.isArray(args) || !args.length || args.some(a => typeof a !== 'string')) throw new Error('args 须为非空字符串数组');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port 非法');
  const udd = args.find(a => a.startsWith('--user-data-dir='));
  if (!udd) throw new Error('args 缺 --user-data-dir');
  if (!inRoot(udd.slice('--user-data-dir='.length))) throw new Error('--user-data-dir 必须落在 AGENT_ROOT 内');
  const child = spawn(CHROME, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return { status: 'started', pid: child.pid };
}

// ── HTTP 路由（仅 127.0.0.1）──
function json(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b) });
  res.end(b);
}
function readBody(req) {
  return new Promise((res, rej) => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 1024 * 1024) { rej(new Error('body 过大')); req.destroy(); } });
    req.on('end', () => { try { res(s ? JSON.parse(s) : {}); } catch (e) { rej(new Error('JSON 解析失败: ' + e.message)); } });
    req.on('error', rej);
  });
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: 'unauthorized' });
  try {
    if (req.method === 'GET' && u.pathname === '/health') return json(res, 200, { ok: true, chrome: CHROME, root: ROOT, pid: process.pid, ts: Date.now() });
    if (req.method === 'GET' && u.pathname === '/probe') return json(res, 200, { up: await probe(+u.searchParams.get('port')) });
    if (req.method === 'GET' && u.pathname === '/stat') return json(res, 200, statProfile(String(u.searchParams.get('name') || '')));
    if (req.method === 'POST' && u.pathname === '/start') { const b = await readBody(req); return json(res, 200, startChrome(+b.port, b.args)); }
    if (req.method === 'POST' && u.pathname === '/kill') { const b = await readBody(req); return json(res, 200, await killPort(+b.port)); }
    if (req.method === 'POST' && u.pathname === '/clone') { const b = await readBody(req); return json(res, 200, cloneProfile(String(b.src), String(b.dst))); }
    if (req.method === 'POST' && u.pathname === '/mkdir') { const b = await readBody(req); return json(res, 200, mkdirProfile(String(b.name))); }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { error: String(e && e.message || e) });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`[chrome-agent] 监听 127.0.0.1:${PORT} root=${ROOT} chrome=${CHROME}`);
});

function mkdirProfile(name) {
  const dst = path.resolve(ROOT, name);
  if (!inRoot(dst)) throw new Error('mkdir 路径必须落在 AGENT_ROOT 内');
  if (!fs.existsSync(dst)) fs.mkdirSync(dst, { recursive: true });
  return { status: 'ok' };
}

function statProfile(name) {
  const p = path.resolve(ROOT, name);
  if (!inRoot(p)) throw new Error('stat 路径必须落在 AGENT_ROOT 内');
  return { exists: fs.existsSync(p) };
}
