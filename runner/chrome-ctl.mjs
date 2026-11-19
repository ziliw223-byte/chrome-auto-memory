// runner/chrome-ctl.mjs —— Chrome 生命周期「本地/远端」分流客户端（2026-10-23 方案A：代跑机只放哑代理）
//
// 用法：ensure-port.mjs 与五个 pool 统一经本模块拉起/关闭/克隆 Chrome；调用方不感知落点。
//   CHROME_AGENT 未设            → 本地模式：行为与历史逐字节一致（本地 spawn/lsof/cpSync）。
//   CHROME_AGENT=http://127.0.0.1:9300
//        → 远端模式：HTTP 调远端 chrome-agent.mjs（**必须经 SSH -L 隧道触达**，CDP 无鉴权禁直连）。
//   CHROME_AGENT_ROOT=<路径>     → 远端 profile 根（如 C:\chrome-br 或 /home/user/chrome-br）；
//        远端模式下 profilePath() 按它拼远端绝对路径，--user-data-dir 由调用方用 profilePath() 构造。
//        根路径含反斜杠或盘符（C:）→ 按 Windows 路径拼接，否则 POSIX 拼接（控制机与代跑机可异构 OS）。
// 铁律：业务 flag 清单/启动规格真源仍在调用方（account.mjs START / 各 pool 内），本模块与远端代理零业务逻辑。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { CHROME } = await import('./chrome-path.mjs');

export const AGENT = (process.env.CHROME_AGENT || '').replace(/\/+$/, '');
export const isAgent = () => !!AGENT;

// ── 混服分流（2026-10-23 机器1 网关 GW_ACCOUNTS=B,C：B 段本机 Chrome、C 段代跑机 Chrome）──
//   CHROME_AGENT_PORTS="9303-9330,9350" 设了=只这些端口走远端（其余本机）；未设=全局远端（纯代跑机部署）。
//   profile 同理：CHROME_AGENT_PROFILES=".c-" 设了=前缀命中走远端；未设=跟随端口策略。
//   判据双维度：端口段（ensure-port/pool 的拉起关闭）+ profile 前缀（克隆/建目录——profile 名是
//   account.mjs PROFILE_PREFIX 真源的镜像，.c- = C 段=代跑机）。
const PORT_RANGES = String(process.env.CHROME_AGENT_PORTS || '')
  .split(',').map(s => s.trim()).filter(Boolean)
  .map(s => { const m = s.match(/^(\d+)-(\d+)$/); return m ? [+m[1], +m[2]] : (/^\d+$/.test(s) ? [+s, +s] : null); })
  .filter(Boolean);
const PROFILE_PREFIXES = String(process.env.CHROME_AGENT_PROFILES || '')
  .split(',').map(s => s.trim()).filter(Boolean);

// 该端口是否走远端（isAgent 总开关 + 端口段过滤；PORT_RANGES 未设=全局远端）
export const isRemotePort = (port) => {
  if (!isAgent()) return false;
  if (!PORT_RANGES.length) return true;
  const p = +port;
  return PORT_RANGES.some(([a, b]) => p >= a && p <= b);
};
// 该 profile 是否走远端（PROFILE_PREFIXES 未设=跟随端口策略的逆否：有端口表时 profile 未知→按前缀表；无前缀表→全局远端）
export const isRemoteProfile = (name) => {
  if (!isAgent()) return false;
  if (!PORT_RANGES.length) return true;                 // 纯代跑机部署：一切远端
  if (PROFILE_PREFIXES.length) return PROFILE_PREFIXES.some(pre => name.startsWith(pre));
  return name.startsWith('.c-');                        // 混服缺省：.c- 前缀（account.mjs PROFILE_PREFIX.C 镜像）=C 段=代跑机
};

// profile 绝对路径：本地=项目根下；远端=CHROME_AGENT_ROOT 下（异构 OS 分隔符自适应）
export const profilePath = (name) => {
  if (!isRemoteProfile(name)) return path.join(ROOT, name);
  const root = process.env.CHROME_AGENT_ROOT || '';
  if (!root) throw new Error('远端模式缺 CHROME_AGENT_ROOT（远端 profile 根路径）');
  const sep = /[\\]/.test(root) || /^[a-zA-Z]:/.test(root) ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + name;
};

// ── agent HTTP（经隧道；超时兜底防挂死）──
async function agentCall(pathname, body, timeoutMs = 40000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(AGENT + pathname, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`agent ${pathname} ${r.status}: ${j.error || ''}`);
    return j;
  } finally { clearTimeout(t); }
}

// ── 拉起（本地=原 spawn 语义 detached+unref；远端=agent /start 原样 args）──
// 返回 pid（远端=代跑机上的 pid，仅作日志参考；勿在控制机对该 pid 做 process.kill）
export async function launchChrome(port, args) {
  if (isRemotePort(port)) {
    const j = await agentCall('/start', { port, args });
    return j.pid;
  }
  // 2026-11-09 RCA 根治（C·NB 入库自愈重拉失败实锤：SIGKILL 杀死主后残留 Singleton 锁三件套，新实例
  //   拖过 ensure-port 30s 就绪窗被判「拉起超时」→ 自愈回落 exit 2）：拉起前清「死主」残留锁——
  //   锁目标 pid 不存活（或无锁）才清；主还活着绝不动（防抢活实例 profile 拉出第二实例互踩）。
  //   远端模式不动（代跑机代理自理）。清锁失败不拦拉起（原行为）。
  try {
    const udd = String((args.find(a => String(a).startsWith('--user-data-dir=')) || '').slice('--user-data-dir='.length));
    if (udd) {
      let alive = false;
      try {
        const tgt = fs.readlinkSync(path.join(udd, 'SingletonLock'));
        const pid = parseInt(String(tgt).split('-').pop(), 10);
        if (Number.isFinite(pid) && pid > 0) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = !!(e && e.code === 'EPERM'); } }
      } catch { /* 无锁/非链接=按死主处理 */ }
      if (!alive) for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) { try { fs.rmSync(path.join(udd, f), { force: true }); } catch {} }
    }
  } catch { /* 清锁异常不拦拉起 */ }
  const child = spawn(CHROME, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return child.pid;
}

// ── 关闭端口（按监听 PID；本地=lsof/netstat 语义同 ensure-port 历史 closePort；远端=agent /kill）──
export async function killPort(port) {
  if (isRemotePort(port)) {
    const j = await agentCall('/kill', { port }, 60000);
    return { port, status: j.status || 'unknown' };
  }
  const pids = await listenPids(port);
  if (!pids.length) return { port, status: 'down' };
  for (const p of pids) { try { process.kill(p, 'SIGTERM'); } catch {} }
  await new Promise(r => setTimeout(r, 5000));
  const still = await probePort(port, 1500);
  if (still) for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch {} }
  await new Promise(r => setTimeout(r, 1000));
  return { port, status: (await probePort(port, 1500)) ? 'alive' : 'closed' };
}

// 本地监听 PID 枚举（win32=netstat；posix=lsof）——原 ensure-port.closePort 内联逻辑平移
function listenPids(port) {
  return new Promise(res => {
    import('node:child_process').then(({ exec }) => {
      const cmd = process.platform === 'win32' ? `netstat -ano -p tcp` : `lsof -ti tcp:${port} -sTCP:LISTEN`;
      exec(cmd, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (e, out) => {
        if (e) return res([]);
        const pids = [];
        for (const line of String(out || '').split('\n')) {
          if (process.platform === 'win32') {
            const cols = line.trim().split(/\s+/);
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
  });
}

export async function probePort(port, ms = 2500) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

// ── profile 存在性 / 建空目录 / 克隆 ──
export async function profileExists(name) {
  if (isRemoteProfile(name)) return !!(await agentCall(`/stat?name=${encodeURIComponent(name)}`)).exists;
  return fs.existsSync(path.join(ROOT, name));
}

export async function mkdirProfile(name) {
  if (isRemoteProfile(name)) { await agentCall('/mkdir', { name }); return; }
  const p = path.join(ROOT, name);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

// 目录就位（缺失即建；本地=mkdirSync 语义，远端=agent /mkdir）——pool startChrome 前置用
export async function ensureProfileDir(name) {
  if (!(await profileExists(name))) await mkdirProfile(name);
}

// 克隆（幂等：dst 已存在直接返回 'reuse'；排除实例锁与大缓存，登录态/Cookies 保留）
// mode='strict'（ensure-port 档，排除大缓存目录）｜'plain'（pool 档，仅去锁——历史行为）
export async function cloneProfile(srcName, dstName, mode = 'strict') {
  if (isRemoteProfile(dstName)) { const j = await agentCall('/clone', { src: srcName, dst: dstName }); return j.status === 'reuse' ? '复用' : `克隆自 ${srcName}`; }
  const src = path.join(ROOT, srcName), dst = path.join(ROOT, dstName);
  if (fs.existsSync(dst)) return '复用';
  if (!fs.existsSync(src)) throw new Error(`源 profile 不存在: ${srcName}`);
  if (mode === 'strict') {
    const SKIP = new Set(['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'RunningChromeVersion', 'DevToolsActivePort']);
    const SKIPDIR = new Set(['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache', 'DawnCache', 'Service Worker', 'Media Cache', 'Crashpad']);
    fs.cpSync(src, dst, { recursive: true, filter: (s) => { const b = path.basename(s); if (SKIP.has(b)) return false; if (fs.statSync(s).isDirectory() && SKIPDIR.has(b)) return false; return true; } });
  } else {
    fs.cpSync(src, dst, { recursive: true });
    for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) { try { fs.rmSync(path.join(dst, f), { recursive: true, force: true }); } catch {} }
  }
  return `克隆自 ${srcName}`;
}

// ── 池登记项辅助：pid 存活性 / 单项关闭 ──
// 远端 pid 在代跑机上，控制机 process.kill(pid,0) 无意义 → 恒 false，收尾自检改由端口 probe 裁决
export const pidAlive = (pid, port) => {
  if (isRemotePort(port)) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

// 关闭池登记项：本地=对 pid SIGTERM（原池语义）；远端=按端口 agent /kill
export async function killEntry({ pid, port }) {
  if (isRemotePort(port)) return killPort(port);
  try { process.kill(-pid, 'SIGTERM'); } catch {}
  try { process.kill(pid, 'SIGTERM'); } catch {}
  return { port, status: 'term-sent' };
}
