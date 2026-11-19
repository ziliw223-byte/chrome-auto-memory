#!/usr/bin/env node
// runner/l1-redis-lite.mjs —— Redis RESP2 协议兼容的本机认证状态服务（L1 登录缓存真源存储）
//
// ══ 定位与不变式（2026-11-19 作者定稿：零 apt / 零 root / 零外部二进制的 lite 默认路线）══
//  1. 协议/端口/Key 与 Redis 同构 → runner/redis-client.mjs 与 l1-auth.mjs 零改动可切真 Redis。
//  2. **独立进程**（非 panel 内嵌）→ kill 本进程 = 连接拒绝 = 真实触发 REDIS_ERROR，fail-closed 可测。
//  3. fail-closed：任何异常/只读态一律拒绝，宁可全红等修复，绝不默认放行。
//
// ══ 写序临界区（硬性）：计算 → AOF+fsync → 更新内存 → 回 +OK/值 ═══════════════════════
//  · 单线程事件循环 + **同步 fs**（appendFileSync+fsyncSync）→ 临界区天然不可插入其它命令，无需锁；
//  · 回包成功 = 已持久（杜绝假回执）；fsync 失败 → 置 readOnly(state=fsync-failed) → 本条与后续写全拒；
//  · 存在"已 fsync 但未回包"窗口（客户端超时）→ 该写已持久、调用方视为失败：只可能产生无主 session，
//    由 TTL 自清，**token 未发出即无人可用**，无安全影响。
//
// ══ AOF 损坏策略（2026-11-19 作者令：禁止跳过继续 + compact 固化）═════════════════════
//  · 记录=终态 upsert：{"s":序号,"k":键,"v":值,"e":绝对过期毫秒|null} / {"s":序号,"k":键,"d":1}(删除)；
//    INCR 落盘即 SET 新值并**保留原绝对 e**（对齐 Redis「INCR 不改 TTL」），AOF 中永不出现 op:incr；
//  · **尾行截断**（末行无换行 = fsync 完成前/中断电）→ 截断丢弃 + WARN `AOF_TRUNCATED_TAIL`。
//    ⚠️ 边界：尾行丢弃的安全依据 = 「该写从未回过 +OK」；**fsync 成功但未回包的行是完整行，不属截断**。
//    此依据**只适用于尾行**——中间行损坏绝不可套用"丢弃"（见下条）；
//  · **中间行损坏** → **停止回放 + 复制留证 + WARN `AOF_CORRUPT_STOP` + 强制 readOnly(state=corrupt)**，
//    只响应 PING/INFO，其余命令一律 -ERR read-only → 判定层 503 全红。
//    禁止跳过、禁止 compact（终态流里一条损坏行可能正是失效写入〔logout墓碑/ver自增/active切换/lock〕，
//    跳过+compact = 把失效洗掉 = 旧 Token 复活显示绿 = 打穿「无法写入失效指令与显示绿绝不可能并存」）；
//  · 恢复 = 显式人工：停服务 → 修/换 AOF → 重启（不提供 repair 命令）。
//
// ══ readOnly 白名单（读也 fail-closed 在服务端成立）═══════════════════════════════
//   仅 PING / INFO 可用；GET/SET/SETEX/PSETEX/DEL/EXISTS/INCR/PEXPIRE/PTTL → -ERR read-only。
//   → 判定层拿不到任何 session/ver/active/lock 数据，**不可能显示绿**；登录/登出/踢出同拒。
//
// ══ 信任边界（docs/L1认证缓存-架构.md 同步注明）══════════════════════════════════
//   只绑 127.0.0.1、无 AUTH：防护对象=网络侧与跨机；**同机本机进程可直连**（同机信任域，
//   与 config*.json 0600 同口径）。不实现 FLUSHALL/FLUSHDB/CONFIG/DEBUG/KEYS（防一键清库与任意路径写）。
//
// 用法: node runner/l1-redis-lite.mjs [--port 6379] [--dir runner/tmp/l1-redis-lite-6379]
//       node runner/l1-redis-lite.mjs --ping [--port 6379]   → 服务在→exit 0，不在→exit 1
// 退出: 0=正常退出 · 2=用法/在跑/端口冲突/测试钩子入生产 · 1=其它启动失败
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveConf } from './l1-redis-conf.mjs';

const argv = process.argv.slice(2);
const CONF = resolveConf(process.env, argv);
const LITE_VERSION = '1.0.0';
const LIMITS = {
  frameMax: 1024 * 1024 + 64 * 1024,   // 单帧上限（值 1MB + 头）
  keyMax: 512,
  valMax: 1024 * 1024,
  keysMax: 100000,
  idleMs: 60000,                        // 连接空闲 60s 断开（防 fd 悬挂）
  frameIdleMs: 10000,                   // 半包 10s 不齐 → 断开
  compactLines: 50000,
  compactBytes: 32 * 1024 * 1024,
};

// ─────────────────────────── --ping 就绪闸（不依赖 redis-cli）／主入口（见文件末尾派发）───────────────────────────

// ─────────────────────────────── 内存态 ───────────────────────────────
const db = new Map();                 // key → { v:string, e:number|null(绝对毫秒) }
let readOnly = false;
let state = 'ok';                     // ok | fsync-failed | corrupt
let aofCorruptLines = 0, corruptAtLine = 0, corruptCopy = '', tailTruncated = 0;
let aofFd = -1, recordsLoaded = 0;
const startedAt = Date.now();

const nowMs = () => Date.now();
const alive = e => e && (e.e === null || e.e > nowMs());
const getLive = k => { const e = db.get(k); if (!e) return null; if (!alive(e)) { db.delete(k); return null; } return e; };

// ─────────────────────────────── AOF ───────────────────────────────
function parseRec(line) {
  let r;
  try { r = JSON.parse(line); } catch { return null; }
  if (!r || typeof r !== 'object' || typeof r.k !== 'string' || !r.k) return null;
  if (r.d === 1) return { k: r.k, d: 1 };
  if (typeof r.v === 'string' && (r.e === null || typeof r.e === 'number')) return { k: r.k, v: r.v, e: r.e };
  return null;
}
function markCorrupt(lineNo, raw) {
  state = 'corrupt'; readOnly = true; corruptAtLine = lineNo; aofCorruptLines++;
  if (!corruptCopy) {
    try {
      corruptCopy = path.join(CONF.dir, `auth.aof.corrupt-${Date.now()}`);
      fs.copyFileSync(CONF.aof, corruptCopy);          // 原样留证（AOF 本体不改一字节）
      fs.chmodSync(corruptCopy, 0o600);
    } catch (e) { corruptCopy = ''; console.error(`[lite] AOF_CORRUPT_COPY_FAIL ${String(e.message)}`); }
  }
  console.error(`[lite] AOF_CORRUPT_STOP line=${lineNo} aof=${CONF.aof} copy=${corruptCopy || '-'} raw=${JSON.stringify(String(raw).slice(0, 160))}`);
}
function loadAof() {
  fs.mkdirSync(CONF.dir, { recursive: true, mode: 0o700 });
  let text;
  try { text = fs.readFileSync(CONF.aof, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
  const parts = text.split('\n');
  if (parts[parts.length - 1] === '') parts.pop();           // 结尾换行产生的空尾
  else if (parts.length) { parts.pop(); tailTruncated++; console.error(`[lite] AOF_TRUNCATED_TAIL dropped=1 aof=${CONF.aof}`); }
  let stopped = false;
  for (let i = 0; i < parts.length; i++) {
    const ln = parts[i];
    if (!ln.trim()) continue;
    const rec = parseRec(ln);
    if (!rec) {                                               // 中间行损坏 → 停止回放（后续行不再应用）
      markCorrupt(i + 1, ln);
      for (let j = i + 1; j < parts.length; j++) if (parts[j].trim() && !parseRec(parts[j])) aofCorruptLines++;
      stopped = true;
      break;
    }
    if (rec.d) db.delete(rec.k);
    else db.set(rec.k, { v: rec.v, e: rec.e });
    recordsLoaded++;
  }
  if (!stopped) {
    // 健康回放：清掉已过期项
    for (const [k, e] of [...db]) if (!alive(e)) db.delete(k);
  }
  return recordsLoaded;
}
function aofAppend(lines) {                                   // 返回 false = 已置 readOnly（fail-closed）
  if (readOnly) return false;
  if (process.env.L1_TEST_FAIL_SYNC === '1') {                // 测试钩子（生产禁用，main() 已做守卫）
    console.error('[lite] AOF_FSYNC_FAILED(hook) simulated');
    state = 'fsync-failed'; readOnly = true; return false;
  }
  try {
    fs.appendFileSync(aofFd, lines);
    fs.fsyncSync(aofFd);                                      // 回包成功=已持久的唯一凭据
    return true;
  } catch (e) {
    console.error(`[lite] AOF_FSYNC_FAILED err=${e.code || ''} ${String(e.message)}`);
    if (state === 'ok') state = 'fsync-failed';
    readOnly = true;
    return false;
  }
}
function fsyncDir(dir) {                                      // rename 后目录 fsync：掉电后快照目录项可见
  let fd = -1;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* 非致命：尽力而为 */ } finally { if (fd >= 0) try { fs.closeSync(fd); } catch { /* 已关 */ } }
}
function maybeCompact() {
  if (readOnly) return;                                       // ⛔ 只读/损坏态永不 compact（禁把损坏洗成"合法终态"）
  let size = 0, lines = 0;
  try { size = fs.statSync(CONF.aof).size; } catch { return; }
  try { lines = recordsLoaded; } catch { /* 忽略 */ }
  if (lines < LIMITS.compactLines && size < LIMITS.compactBytes) return;
  doCompact();
}
function doCompact() {
  if (readOnly) return;
  const keep = [];
  let s = 0;
  for (const [k, e] of db) {
    if (!alive(e)) continue;
    keep.push(JSON.stringify({ s: ++s, k, v: e.v, e: e.e }));
  }
  const tmp = CONF.aof + '.tmp';
  try {
    const fd = fs.openSync(tmp, 'w', 0o600);
    fs.writeFileSync(fd, keep.length ? keep.join('\n') + '\n' : '');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(tmp, CONF.aof);
    fsyncDir(CONF.dir);
    if (aofFd >= 0) try { fs.closeSync(aofFd); } catch { /* 已关 */ }
    aofFd = fs.openSync(CONF.aof, 'a', 0o600);
    recordsLoaded = keep.length;
    console.error(`[lite] AOF_COMPACT ok entries=${keep.length}`);
  } catch (e) {
    console.error(`[lite] AOF_COMPACT_FAIL ${String(e.message)}`);
    try { fs.unlinkSync(tmp); } catch { /* 无残片 */ }
  }
}

// ─────────────────────────────── 命令执行 ───────────────────────────────
const err = m => ({ t: 'error', v: m });
const simple = v => ({ t: 'simple', v });
const bulk = v => ({ t: 'bulk', v });
const int = n => ({ t: 'int', v: n });

function infoText() {
  return [
    '# Server', 'mode:lite', `lite_version:${LITE_VERSION}`, 'redis_compatible:resp2',
    `port:${CONF.port}`, `host:${CONF.host}`,
    '# Persistence', `aof_path:${CONF.aof}`, 'aof_state:enabled',
    `read_only:${readOnly ? 1 : 0}`, `state:${state}`,
    `aof_corrupt_lines:${aofCorruptLines}`, `corrupt_at_line:${corruptAtLine || 0}`,
    `aof_corrupt_copy:${corruptCopy || ''}`, `tail_truncated:${tailTruncated}`,
    '# Stats', `keys:${db.size}`, `uptime:${Math.floor((nowMs() - startedAt) / 1000)}`,
    '',
  ].join('\r\n');
}
function needKey(v) {
  if (typeof v !== 'string' || !v) return { e: err('ERR wrong number of arguments') };
  if (Buffer.byteLength(v) > LIMITS.keyMax) return { e: err('ERR key too long') };
  return { k: v };
}
function setTtlOf(args, base) {                               // SET k v [EX s|PX ms] → {err|null, ttl|null}
  if (args.length <= base) return { err: null, ttl: null };
  const unit = String(args[base] || '').toUpperCase();
  const n = Number(args[base + 1]);
  if ((unit !== 'EX' && unit !== 'PX') || !Number.isFinite(n) || n <= 0) return { err: err('ERR syntax error'), ttl: null };
  return { err: null, ttl: nowMs() + (unit === 'EX' ? n * 1000 : n) };
}
function commitSet(k, v, e) {
  if (typeof v === 'string' && Buffer.byteLength(v) > LIMITS.valMax) return err('ERR value too large');
  if (!db.has(k) && !getLive(k) && db.size >= LIMITS.keysMax) return err('ERR out of keys limit');
  const rec = JSON.stringify({ s: 0, k, v, e }) + '\n';
  if (!aofAppend(rec)) return err('read-only');
  db.set(k, { v, e });
  return simple('OK');
}
function execCmd(args) {
  const name = String(args[0] || '').toUpperCase();
  if (readOnly && name !== 'PING' && name !== 'INFO') return err('read-only');   // ① 白名单 ② 否则拒
  switch (name) {
    case 'PING': return simple('PONG');
    case 'INFO': return bulk(infoText());
    case 'QUIT': return simple('OK');
    case 'GET': {
      const key = needKey(args[1]); if (key.e) return key.e;
      const e = getLive(key.k);
      return bulk(e ? e.v : null);
    }
    case 'SET': {
      if (args.length < 3) return err('ERR wrong number of arguments');
      const key = needKey(args[1]); if (key.e) return key.e;
      const ttl = setTtlOf(args, 3); if (ttl.err) return ttl.err;
      return commitSet(key.k, String(args[2]), ttl.ttl);       // SET 会清掉旧 TTL（Redis 语义）
    }
    case 'SETEX': case 'PSETEX': {
      if (args.length !== 4) return err('ERR wrong number of arguments');
      const key = needKey(args[1]); if (key.e) return key.e;
      const n = Number(args[2]);
      if (!Number.isFinite(n) || n <= 0) return err('ERR invalid expire time');
      const e = nowMs() + (name === 'SETEX' ? n * 1000 : n);
      return commitSet(key.k, String(args[3]), e);
    }
    case 'DEL': {
      const keys = args.slice(1).map(needKey).filter(x => !x.e).map(x => x.k);
      if (!keys.length) return err('ERR wrong number of arguments');
      const hit = keys.filter(k => getLive(k));
      if (!hit.length) return int(0);                          // 无命中 = 无终态可记 → 不写 AOF
      const rec = hit.map(k => JSON.stringify({ s: 0, k, d: 1 })).join('\n') + '\n';  // 逐键终态，一次 fsync
      if (!aofAppend(rec)) return err('read-only');
      for (const k of hit) db.delete(k);
      return int(hit.length);
    }
    case 'EXISTS': {
      const keys = args.slice(1).map(needKey).filter(x => !x.e).map(x => x.k);
      return int(keys.filter(k => getLive(k)).length);
    }
    case 'INCR': {
      const key = needKey(args[1]); if (key.e) return key.e;
      const e = getLive(key.k);
      if (e && !/^-?\d+$/.test(e.v)) return err('ERR value is not an integer or out of range');
      const base = e ? Number(e.v) : 0;
      const next = base + 1;
      if (!Number.isSafeInteger(next)) return err('ERR increment or decrement would overflow');
      // ⚠️ INCR 落盘 = SET 终态（新值 + **保留原绝对 e**，对齐 Redis「INCR 不改 TTL」）
      const rec = JSON.stringify({ s: 0, k: key.k, v: String(next), e: e ? e.e : null }) + '\n';
      if (!aofAppend(rec)) return err('read-only');
      db.set(key.k, { v: String(next), e: e ? e.e : null });
      return int(next);
    }
    case 'PEXPIRE': {
      const key = needKey(args[1]); if (key.e) return key.e;
      const n = Number(args[2]);
      if (!Number.isFinite(n)) return err('ERR value is not an integer or out of range');
      const e = getLive(key.k);
      if (!e) return int(0);                                   // ⚠️ 键不存在 → 0 且不写 AOF
      if (n <= 0) {                                            // 过期即删（终态 d:1）
        if (!aofAppend(JSON.stringify({ s: 0, k: key.k, d: 1 }) + '\n')) return err('read-only');
        db.delete(key.k);
        return int(1);
      }
      const ne = nowMs() + n;
      if (!aofAppend(JSON.stringify({ s: 0, k: key.k, v: e.v, e: ne }) + '\n')) return err('read-only');
      db.set(key.k, { v: e.v, e: ne });
      return int(1);
    }
    case 'PTTL': {
      const key = needKey(args[1]); if (key.e) return key.e;
      const e = getLive(key.k);
      if (!e) return int(-2);
      if (e.e === null) return int(-1);
      return int(Math.max(0, e.e - nowMs()));
    }
    default:
      return err(`ERR unknown command '${name}'`);
  }
}

// ─────────────────────────────── RESP 协议 ───────────────────────────────
function parseFrame(buf) {                                    // {args, consumed} | null(不完整) | throw(协议错)
  let off = 0;
  const readLine = () => {
    const i = buf.indexOf('\r\n', off);
    if (i < 0) return null;
    const s = buf.toString('utf8', off, i); off = i + 2; return s;
  };
  const first = readLine();
  if (first === null) return null;
  if (first.startsWith('*')) {
    const n = Number.parseInt(first.slice(1), 10);
    if (!Number.isInteger(n) || n < 1 || n > 1024) throw new Error('protocol error: bad array length');
    const out = [];
    for (let i = 0; i < n; i++) {
      const h = readLine(); if (h === null) return null;
      if (!h.startsWith('$')) throw new Error('protocol error: expected bulk string');
      const len = Number.parseInt(h.slice(1), 10);
      if (!Number.isInteger(len) || len < 0 || len > LIMITS.valMax + LIMITS.keyMax) throw new Error('protocol error: bad bulk length');
      if (buf.length < off + len + 2) return null;
      out.push(buf.toString('utf8', off, off + len));
      off += len + 2;
    }
    return { args: out, consumed: off };
  }
  const args = first.split(/\s+/).filter(Boolean);             // 内联命令（redis-cli 兼容便利）
  if (!args.length) return { args: [], consumed: off };
  return { args, consumed: off };
}
function encodeReply(r) {
  if (r.t === 'simple') return `+${r.v}\r\n`;
  if (r.t === 'error') return `-ERR ${String(r.v).replace(/^ERR\s*/, '')}\r\n`;
  if (r.t === 'int') return `:${r.v}\r\n`;
  if (r.v === null) return '$-1\r\n';
  const b = Buffer.from(String(r.v), 'utf8');
  return `$${b.length}\r\n${b.toString('utf8')}\r\n`;
}

// ─────────────────────────────── 启动 ───────────────────────────────
function pidfileAlive() {
  let pid = 0;
  try { pid = Number(fs.readFileSync(CONF.pidfile, 'utf8').trim()); } catch { return 0; }
  if (!pid || pid === process.pid) return 0;
  try {
    const cl = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    if (!cl.includes('l1-redis-lite.mjs')) return 0;           // PID 被无关进程复用 → 视为陈旧
    return pid;
  } catch { return 0; }                                        // 进程不在 → 陈旧
}
function main() {
  // ① 测试钩子守卫：L1_TEST_FAIL_SYNC 只在自检环境生效（否则拒绝启动，防误置把生产变只读）
  if (process.env.L1_TEST_FAIL_SYNC !== undefined) {
    const inTmp = path.resolve(CONF.dir).startsWith(path.resolve(os.tmpdir()));
    if (process.env.L1_SELFTEST !== '1' || !inTmp) {
      console.error(`[lite] TEST_HOOK_IN_PROD hook=L1_TEST_FAIL_SYNC selftest=${process.env.L1_SELFTEST || ''} dir=${CONF.dir}`);
      process.exit(2);
    }
  }
  // ② 防双开：pidfile + cmdline 双验
  const alivePid = pidfileAlive();
  if (alivePid) { console.error(`[lite] ALREADY_RUNNING pid=${alivePid}`); process.exit(2); }
  // ③ 载 AOF（中间损坏 → readOnly=corrupt；尾行截断 → 丢最后一写）
  let loaded = 0;
  try { loaded = loadAof(); } catch (e) { console.error(`[lite] AOF_LOAD_FAIL ${String(e.message)}`); process.exit(1); }
  if (state === 'ok') { try { aofFd = fs.openSync(CONF.aof, 'a', 0o600); fs.chmodSync(CONF.aof, 0o600); } catch (e) { console.error(`[lite] AOF_OPEN_FAIL ${String(e.message)}`); process.exit(1); } maybeCompact(); }
  // ④ 只听回环（信任边界）
  const server = net.createServer(sock => {
    sock.setNoDelay(true);
    let buf = Buffer.alloc(0);
    let idle = setTimeout(() => sock.destroy(), LIMITS.idleMs);
    let frameT = buf.length ? setTimeout(() => sock.destroy(), LIMITS.frameIdleMs) : null;
    const rearmFrame = () => {
      if (frameT) clearTimeout(frameT);
      frameT = buf.length ? setTimeout(() => sock.destroy(), LIMITS.frameIdleMs) : null;
    };
    sock.on('data', b => {
      clearTimeout(idle); idle = setTimeout(() => sock.destroy(), LIMITS.idleMs);
      buf = Buffer.concat([buf, b]);
      if (buf.length > LIMITS.frameMax) { try { sock.write('-ERR protocol error: frame too large\r\n'); } catch { /* 断 */ } sock.destroy(); return; }
      try {
        for (;;) {
          const f = parseFrame(buf);
          if (!f) break;
          buf = buf.slice(f.consumed);
          if (!f.args.length) continue;
          sock.write(encodeReply(execCmd(f.args)));
        }
      } catch (e) {
        try { sock.write(`-ERR ${String(e.message)}\r\n`); } catch { /* 断 */ }
        sock.destroy();
        return;
      }
      rearmFrame();
    });
    sock.on('error', () => sock.destroy());
    sock.on('close', () => { clearTimeout(idle); if (frameT) clearTimeout(frameT); });
  });
  server.on('error', e => {
    if (e.code === 'EADDRINUSE') { console.error(`[lite] PORT_CONFLICT port=${CONF.port} dir=${CONF.dir}`); process.exit(2); }
    console.error(`[lite] LISTEN_FAIL ${String(e.message)}`);
    process.exit(1);
  });
  server.listen(CONF.port, CONF.host, () => {
    try { fs.writeFileSync(CONF.pidfile, String(process.pid), { mode: 0o600 }); } catch { /* 只读目录：不致命，靠端口兜底 */ }
    // 主动清扫（与读路径惰性删除并存的第二条过期路径；L1_REDIS_SWEEP_MS 仅自检提速）
    const sweepMs = +(process.env.L1_REDIS_SWEEP_MS || 30000);
    if (sweepMs > 0) setInterval(() => { for (const [k, e] of [...db]) if (!alive(e)) db.delete(k); }, sweepMs).unref();
    console.error(`[lite] listening host=${CONF.host} port=${CONF.port} dir=${CONF.dir} aof=${CONF.aof} state=${state} readOnly=${readOnly ? 1 : 0} keys=${db.size} loaded=${loaded}`);
    if (state === 'corrupt') console.error('[lite] AOF_CORRUPT_READONLY 已进入只读全红：修/换 AOF 后重启恢复（不自动修复）');
  });
  const bye = () => {
    try { server.close(); } catch { /* 已关 */ }
    if (aofFd >= 0) try { fs.closeSync(aofFd); } catch { /* 已关 */ }
    try { if (fs.readFileSync(CONF.pidfile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(CONF.pidfile); } catch { /* 无 */ }
    process.exit(0);
  };
  process.on('SIGTERM', bye);
  process.on('SIGINT', bye);
}

// ─────────────────────────── 派发（必须置于全部声明之后：state/aofFd 等为 let/const，存在 TDZ）──────────────────────────
function pingGate() {
  const s = net.connect({ port: CONF.port, host: CONF.host });
  let done = false;
  const finish = code => { if (done) return; done = true; try { s.destroy(); } catch { /* 已断 */ } process.exit(code); };
  setTimeout(() => finish(1), 1000);
  s.on('connect', () => s.write('*1\r\n$4\r\nPING\r\n'));
  s.on('data', d => finish(String(d).includes('PONG') ? 0 : 1));
  s.on('error', () => finish(1));
}
if (argv.includes('--ping')) pingGate();
else main();
