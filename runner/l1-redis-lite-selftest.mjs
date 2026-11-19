#!/usr/bin/env node
// runner/l1-redis-lite-selftest.mjs —— lite 存储服务本体自检（L1–L7；零外部依赖，全部临时目录+临时端口）
//
// 覆盖（2026-11-19 作者定稿测试清单）：
//   L1 RESP 编解码：数组/内联/整数/bulk/错误/半包分片/大数组分片到达
//   L2 命令语义：SET EX 覆盖、空串、DEL 逐键终态+计数+幂等、INCR(nil/非整数/TTL保留/落盘=SET终态)、
//                 PEXPIRE 不存在→0 且不写 AOF、PTTL -2/-1、EXISTS、未知命令 -ERR
//   L3 过期：惰性删除路径 + 主动 sweep 路径（L1_REDIS_SWEEP_MS 提速）
//   L4 持久化与损坏：重启回放一致 · 尾行截断丢弃(仅尾行) · 中间损坏=停回放+留证+全红不 compact ·
//                 L1_TEST_FAIL_SYNC → readOnly 白名单（L4b：仅 PING/INFO）· 钩子入生产=拒绝启动(L4')
//   L5 故障注入：kill → client RedisDown；垃圾帧 → 断连且数据不污染
//   L6 限制与安全：FLUSHALL/CONFIG/DEBUG 不实现、超限值/键、只绑回环、0600/0700 权限
//   L7 启动纪律：端口冲突=lite 自身输出 PORT_CONFLICT+exit 2+不杀占用者；pidfile+cmdline 双验不误判
// 用法: node runner/l1-redis-lite-selftest.mjs   → 末行单 JSON {ok,pass,fail}
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cmd, rget, rset, rsetex, rdel, rexists, rincr, rpexpire, rpttl, rping, rinfo, RedisDown } from './redis-client.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LITE = path.join(HERE, 'l1-redis-lite.mjs');
const NODE = process.execPath;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'l1-selftest-'));   // 必须在 os.tmpdir 下（测试钩子守卫认这个）
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name) => { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.error('  ✗ ' + name); } };
const procs = [];

function startLite(port, dir, env = {}) {
  const base = { ...process.env };
  delete base.L1_TEST_FAIL_SYNC; delete base.L1_SELFTEST; delete base.L1_REDIS_SWEEP_MS;
  const proc = spawn(NODE, [LITE, '--port', String(port), '--dir', dir], {
    env: { ...base, ...env, L1_REDIS_PORT: String(port), L1_REDIS_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '', out = '';
  proc.stderr.on('data', b => { err += b; });
  proc.stdout.on('data', b => { out += b; });
  const rec = { proc, getErr: () => err, getOut: () => out };
  rec.exited = new Promise(res => proc.on('exit', c => res(c)));
  procs.push(proc);
  return rec;
}
async function waitReady(port, ms = 6000) {
  const t0 = Date.now();
  for (;;) {
    try { await rping(); return true; } catch { if (Date.now() - t0 > ms) return false; await sleep(80); }
  }
}
async function expectDown(fn) {
  try { await fn(); return false; } catch (e) { return e instanceof RedisDown; }
}
const portOf = p => { process.env.L1_REDIS_PORT = String(p); };
const aofLines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

// ─────────────────────────── 起常驻实例（L1/L2/L3/L5/L6）───────────────────────────
const P_MAIN = 16471, P_RESTART = 16472, P_TAIL = 16473, P_CORRUPT = 16474, P_FS = 16475, P_CONF = 16476;
const D_MAIN = path.join(TMP, 'main'), D_RESTART = path.join(TMP, 'restart'), D_TAIL = path.join(TMP, 'tail'),
  D_CORRUPT = path.join(TMP, 'corrupt'), D_FS = path.join(TMP, 'fsync');

const main = startLite(P_MAIN, D_MAIN, { L1_REDIS_SWEEP_MS: '200' });
portOf(P_MAIN);
const ready = await waitReady(P_MAIN);
ok(ready, 'L1: 实例就绪（--ping 语义）');
if (!ready) { console.error(main.getErr()); finish(); }

// ── L1 协议 ───────────────────────────────────────────────────────────────
{
  const raw = await new Promise(resolve => {
    const s = net.connect({ port: P_MAIN, host: '127.0.0.1' });
    let got = '';
    s.on('connect', () => {
      s.write('*2\r\n$3\r\nGET\r\n$1\r\n');             // 半包：先发头部+第一参
      setTimeout(() => s.write('x\r\n'), 60);            // 60ms 后补齐 → 分片到达
      setTimeout(() => { s.end(); resolve(got); }, 400);
    });
    s.on('data', b => { got += b; });
    s.on('error', () => resolve(got));
  });
  ok(raw === '$-1\r\n', 'L1: RESP 数组命令 + 半包分片 → $-1');
  const inline = await new Promise(resolve => {
    const s = net.connect({ port: P_MAIN, host: '127.0.0.1' });
    let got = '';
    s.on('connect', () => s.write('PING\r\n'));
    s.on('data', b => { got += b; s.end(); resolve(got); });
    s.on('error', () => resolve(got));
  });
  ok(inline === '+PONG\r\n', 'L1: 内联命令 → +PONG');
  const unk = await new Promise(resolve => {
    const s = net.connect({ port: P_MAIN, host: '127.0.0.1' });
    let got = '';
    s.on('connect', () => s.write('BOGUS\r\n'));
    s.on('data', b => { got += b; s.end(); resolve(got); });
    s.on('error', () => resolve(got));
  });
  ok(/^-ERR unknown command 'BOGUS'\r\n$/.test(unk), 'L1: 未知命令 → -ERR 帧');
  const big = await new Promise(resolve => {            // 40 参数数组按 97B 小片分帧到达
    const s = net.connect({ port: P_MAIN, host: '127.0.0.1' });
    const lines = ['*40'];
    for (let i = 0; i < 40; i++) { const p = String(i); lines.push(`$${Buffer.byteLength('k' + p)}`, 'k' + p); }
    const frame = lines.join('\r\n') + '\r\n';
    let got = '';
    const chunks = [];
    for (let i = 0; i < frame.length; i += 97) chunks.push(frame.slice(i, i + 97));
    s.on('connect', () => { for (const c of chunks) s.write(c); });
    s.on('data', b => { got += b; if (got.includes('\r\n')) { s.end(); resolve(got); } });
    s.on('error', () => resolve(got));
    setTimeout(() => { s.end(); resolve(got); }, 3000);
  });
  ok(big.startsWith('+OK') || big.startsWith('-ERR'), 'L1: 40 参数数组按 97B 小片分帧仍可解析');
}

// ── L2 语义 ───────────────────────────────────────────────────────────────
{
  ok(await (async () => (await cmd(['SET', 'k1', 'v1'])) === 'OK')(), 'L2: SET → +OK');
  ok(await rget('k1') === 'v1', 'L2: GET 命中');
  ok(await (async () => (await cmd(['SET', 'withex', 'w', 'EX', '30'])) === 'OK')(), 'L2: SET … EX 30 → +OK（TTL 分支回归）');
  ok(await rpttl('withex') > 0 && await rpttl('withex') <= 30000, 'L2: SET … EX 生效 → PTTL 在 0~30s');
  ok(await rset('empty', '') === 'OK' && await rget('empty') === '', 'L2: SET k "" → GET 返回空串（$0）而非 nil');
  ok(await rget('no-such-key') === null, 'L2: GET 缺失 → null（$-1，与空串区分）');
  await rsetex('exp1', 30, 'v');
  ok(await rpttl('exp1') > 0 && await rpttl('exp1') <= 30000, 'L2: SETEX + PTTL 有剩余');
  ok(await rpttl('k1') === -1, 'L2: 无 TTL → PTTL -1');
  ok(await rpttl('nope') === -2, 'L2: 不存在 → PTTL -2');
  const n0 = aofLines(path.join(D_MAIN, 'auth.aof')).length;
  ok(await rpexpire('not-here-key', 1000) === 0, 'L2: PEXPIRE 不存在键 → 0');
  ok(aofLines(path.join(D_MAIN, 'auth.aof')).length === n0, 'L2: PEXPIRE 不存在键 → AOF 无新增行');
  ok(await rincr('cnt') === 1 && await rincr('cnt') === 2, 'L2: INCR nil→1→2');
  await rsetex('numttl', 30, '5');
  const t1 = await rpttl('numttl');
  ok(await rincr('numttl') === 6, 'L2: INCR 命中带 TTL 键');
  const t2 = await rpttl('numttl');
  ok(t1 - t2 > 0 && t1 - t2 < 1500 && t2 > 20000, 'L2: INCR 保留原 TTL（未重置为 30s）');
  const inAof = aofLines(path.join(D_MAIN, 'auth.aof')).filter(l => l.includes('"k":"numttl"')).pop();
  let rec = null; try { rec = JSON.parse(inAof); } catch { /* 下面断言 */ }
  ok(rec && rec.v === '6' && typeof rec.e === 'number' && !('op' in rec), 'L2: INCR 落盘=SET 终态(v=6, 绝对 e 保留, 无 op:incr)');
  ok(await (async () => { try { await rincr('k1'); return false; } catch (e) { return /not an integer/.test(String(e.message)); } })(), 'L2: INCR 非整数 → -ERR（client 归一 RedisDown）');
  await rset('d1', '1'); await rset('d2', '2'); await rset('d3', '3');
  ok(await rdel('d1', 'd2', 'd3') === 3, 'L2: DEL 多键计数=3');
  const delRecs = aofLines(path.join(D_MAIN, 'auth.aof')).filter(l => /"k":"d[123]"/.test(l) && l.includes('"d":1'));
  ok(delRecs.length >= 3, 'L2: DEL 多键 → 逐键 d:1 终态记录（回放幂等）');
  ok(await rexists('d1') === 0 && await rexists('k1') === 1, 'L2: EXISTS 0/1');
  ok(await (async () => { try { await cmd(['FLUSHALL']); return false; } catch { return true; } })(), 'L6: FLUSHALL 不实现 → -ERR unknown');
}

// ── L3 过期（惰性 + 主动 sweep 两条路径）─────────────────────────────────
{
  await cmd(['SET', 'lazyk', 'x', 'PX', '250']);            // PX=毫秒（SETEX 是秒）
  await sleep(400);
  ok(await rget('lazyk') === null, 'L3: 惰性路径——过期后 GET → nil');
  const n1 = (await rinfo()).keys;
  await cmd(['SET', 'sweepk', 'y', 'PX', '300']);
  const n2 = (await rinfo()).keys;
  ok(Number(n2) === Number(n1) + 1, `L3: 写入后 keys 计数 +1（n1=${n1} n2=${n2}）`);
  await sleep(900);                                       // sweep=200ms 已跑 ≥4 轮，期间没人碰 sweepk
  const n3 = Number((await rinfo()).keys);
  ok(n3 <= Number(n1), `L3: 主动 sweep 路径——无人读也回收（n1=${n1} n3=${n3}）`);
}

// ── L6 限制与安全 ─────────────────────────────────────────────────────────
{
  ok(await (async () => { try { await cmd(['SET', 'big', 'x'.repeat(1024 * 1024 + 10)]); return false; } catch { return true; } })(), 'L6: 超限值（>1MB）被拒');
  ok(await (async () => { try { await cmd(['SET', 'k'.repeat(600), 'v']); return false; } catch { return true; } })(), 'L6: 超限键（>512B）被拒');
  ok(await (async () => { try { await cmd(['CONFIG', 'SET', 'dir', '/tmp/x']); return false; } catch { return true; } })(), 'L6: CONFIG 不实现（防任意路径写）');
  ok(await (async () => { try { await cmd(['DEBUG', 'X']); return false; } catch { return true; } })(), 'L6: DEBUG 不实现');
  ok(await (async () => { try { await cmd(['KEYS', '*']); return false; } catch { return true; } })(), 'L6: KEYS 不实现');
  const m = f => (fs.existsSync(f) ? (fs.statSync(f).mode & 0o777).toString(8) : 'x');
  ok(m(path.join(D_MAIN, 'auth.aof')) === '600', 'L6: AOF 0600');
  ok(m(D_MAIN) === '700', 'L6: 数据目录 0700');
  ok(m(path.join(D_MAIN, 'lite.pid')) === '600', 'L6: pidfile 0600');
  const ifs = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal);
  if (ifs.length) {
    const reachable = await new Promise(resolve => {
      const s = net.connect({ port: P_MAIN, host: ifs[0].address });
      const t = setTimeout(() => { s.destroy(); resolve(false); }, 400);
      s.on('connect', () => { clearTimeout(t); s.destroy(); resolve(true); });
      s.on('error', () => { clearTimeout(t); resolve(false); });
    });
    ok(!reachable, `L6: 只绑回环（连 ${ifs[0].address} 不通）`);
  } else ok(true, 'L6: 只绑回环（无非回环网卡，跳过外部探测）');
}

// ── L7a 端口冲突：lite 自身输出 PORT_CONFLICT、exit 2、不杀占用者 ─────────
{
  const occupant = net.createServer(() => {});
  await new Promise(r => occupant.listen(P_CONF, '127.0.0.1', r));
  const occPidAlive = () => new Promise(resolve => {
    const s = net.connect({ port: P_CONF, host: '127.0.0.1' });
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
  });
  const c = startLite(P_CONF, path.join(TMP, 'conflict'));
  const code = await Promise.race([c.exited, sleep(5000).then(() => 'timeout')]);
  ok(code === 2, `L7a: 端口冲突 → lite 自身 exit 2（实际 ${code}）`);
  ok(c.getErr().includes('PORT_CONFLICT'), 'L7a: lite stderr 含 PORT_CONFLICT');
  ok(await occPidAlive(), 'L7a: 占用者进程未被杀（不抢端口不杀陌生人）');
  await new Promise(r => occupant.close(r));
}

// ── L7c pidfile + cmdline 双验 ────────────────────────────────────────────
{
  const dFake = path.join(TMP, 'pidfake');
  fs.mkdirSync(dFake, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dFake, 'lite.pid'), String(process.pid));     // 自检进程 PID（cmdline 无 l1-redis-lite.mjs）
  portOf(16479);
  const f = startLite(16479, dFake);
  ok(await waitReady(16479, 4000), 'L7c: pidfile 里是无关 PID（复用）→ 不误判在跑，正常启动');
  await f.proc.kill('SIGTERM'); await f.exited;
  // 真在跑的实例：第二实例同 pidfile 同端口 → ALREADY_RUNNING exit 2
  const second = startLite(P_MAIN, D_MAIN);
  const code2 = await Promise.race([second.exited, sleep(5000).then(() => 'timeout')]);
  ok(code2 === 2 && second.getErr().includes('ALREADY_RUNNING'), `L7c: 真实例存活 → 第二实例 exit 2 ALREADY_RUNNING（实际 ${code2}）`);
}

// ── L4a 重启回放一致 ──────────────────────────────────────────────────────
{
  const r1 = startLite(P_RESTART, D_RESTART);
  portOf(P_RESTART);
  ok(await waitReady(P_RESTART), 'L4: restart 实例就绪');
  await rsetex('pk', 60, 'pv');
  const before = await rpttl('pk');
  r1.proc.kill('SIGKILL'); await r1.exited;                       // kill -9（非优雅关闭）
  const r2 = startLite(P_RESTART, D_RESTART);
  ok(await waitReady(P_RESTART), 'L4: kill -9 后重启成功');
  ok(await rget('pk') === 'pv', 'L4: 重启回放值一致');
  const after = await rpttl('pk');
  ok(after > 0 && after <= 60000 && after <= before, 'L4: 重启回放 TTL 仍在（fsync 先于回包）');
  r2.proc.kill('SIGTERM'); await r2.exited;
}

// ── L4b 尾行截断：仅尾行允许丢弃 ──────────────────────────────────────────
{
  fs.mkdirSync(D_TAIL, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(D_TAIL, 'auth.aof'),
    JSON.stringify({ s: 1, k: 'good', v: 'gv', e: null }) + '\n' +
    JSON.stringify({ s: 2, k: 'partial', v: 'lost', e: null }),   // ← 无结尾换行 = 物理截断
    { mode: 0o600 });
  const t = startLite(P_TAIL, D_TAIL);
  portOf(P_TAIL);
  ok(await waitReady(P_TAIL), 'L4: 尾行截断实例可起');
  const ti = await rinfo();
  ok(ti.state === 'ok' && ti.read_only === '0', 'L4: 尾行截断 ≠ 损坏（state=ok 可写）');
  ok(Number(ti.tail_truncated) === 1, 'L4: INFO tail_truncated=1（WARN 可观测）');
  ok(await rget('good') === 'gv' && await rget('partial') === null, 'L4: 截断只丢最后一写（前序键完好）');
  t.proc.kill('SIGTERM'); await t.exited;
}

// ── L4c 中间行损坏：停回放 + 留证 + 全红 + 禁 compact ─────────────────────
{
  fs.mkdirSync(D_CORRUPT, { recursive: true, mode: 0o700 });
  const bad = JSON.stringify({ s: 2, k: 'badline', v: 'x', e: null }) + 'X}\n';  // 完整换行但 JSON 非法 = 中间损坏
  const aof = path.join(D_CORRUPT, 'auth.aof');
  fs.writeFileSync(aof,
    JSON.stringify({ s: 1, k: 'c1', v: 'v1', e: null }) + '\n' +
    bad +
    JSON.stringify({ s: 3, k: 'c3', v: 'v3', e: null }) + '\n', { mode: 0o600 });
  const bytesBefore = fs.readFileSync(aof);
  const c = startLite(P_CORRUPT, D_CORRUPT);
  portOf(P_CORRUPT);
  ok(await waitReady(P_CORRUPT), 'L4: 中间损坏实例仍监听（可观测，不是进程死）');
  ok(c.getErr().includes('AOF_CORRUPT_STOP'), 'L4: stderr 含 AOF_CORRUPT_STOP（日志可见）');
  const ci = await rinfo();
  ok(ci.state === 'corrupt' && ci.read_only === '1', 'L4: state=corrupt + read_only=1');
  ok(Number(ci.aof_corrupt_lines) >= 1 && Number(ci.corrupt_at_line) === 2, 'L4: aof_corrupt_lines≥1 / corrupt_at_line=2');
  ok(!!ci.aof_corrupt_copy && fs.existsSync(ci.aof_corrupt_copy), 'L4: 损坏副本已生成且路径在 INFO 暴露');
  ok(!!ci.aof_path && ci.aof_path === aof, 'L4: INFO 暴露 aof_path（人工恢复用）');
  ok(Buffer.compare(fs.readFileSync(aof), bytesBefore) === 0, 'L4: AOF 字节未被改写（未 compact 固化）');
  ok(!fs.existsSync(aof + '.tmp'), 'L4: 未产生 compact 临时文件（损坏态禁 compact）');
  ok(await (async () => { try { await rping(); return true; } catch { return false; } })(), 'L4: 白名单 PING 可用');
  ok(await expectDown(() => rget('c1')), 'L4: GET 也 -ERR read-only（全红，非"个别键 EXPIRED"）');
  ok(await expectDown(() => rset('x', 'y')), 'L4: SET 被拒');
  ok(await expectDown(() => rincr('auth:ver:qm:B')), 'L4: INCR（踢出/失效指令）被拒 → 不变量成立');
  c.proc.kill('SIGTERM'); await c.exited;
}

// ── L4d fsync 失败钩子 + L4b 白名单 + L4\' 钩子生产禁用 ───────────────────
{
  const f = startLite(P_FS, D_FS, { L1_TEST_FAIL_SYNC: '1', L1_SELFTEST: '1' });
  portOf(P_FS);
  ok(await waitReady(P_FS), 'L4: FAIL_SYNC 实例就绪');
  ok(await (async () => { try { await rping(); return true; } catch { return false; } })(), 'L4b: readOnly 白名单 PING 可用');
  ok(await expectDown(() => rset('a', 'b')), 'L4d: 首个写失败 → 无 +OK（client RedisDown）');
  const fi = await rinfo();                                // 首个写失败之后再看 INFO（写前 state 还是 ok）
  ok(fi.state === 'fsync-failed' && fi.read_only === '1', 'L4d: 写失败 → state=fsync-failed + read_only=1');
  ok(await expectDown(() => rget('a')), 'L4b: readOnly 下 GET -ERR read-only');
  ok(await expectDown(() => rpexpire('a', 100)), 'L4b: readOnly 下 PEXPIRE -ERR read-only');
  ok(await expectDown(() => rpttl('a')), 'L4b: readOnly 下 PTTL -ERR read-only');
  ok(await expectDown(() => rexists('a')), 'L4b: readOnly 下 EXISTS -ERR read-only');
  ok(f.getErr().includes('AOF_FSYNC_FAILED'), 'L4d: fsync 失败日志可见');
  f.proc.kill('SIGTERM'); await f.exited;
  // L4\' 钩子入生产：非 tmp 目录 → 拒绝启动
  const dProd = path.join(HERE, 'tmp', `l1-selftest-guard-${process.pid}`);
  const g = startLite(16478, dProd, { L1_TEST_FAIL_SYNC: '1', L1_SELFTEST: '' });
  const gcode = await Promise.race([g.exited, sleep(5000).then(() => 'timeout')]);
  ok(gcode === 2 && g.getErr().includes('TEST_HOOK_IN_PROD'), `L4': 测试钩子非 tmp 目录 → exit 2 拒绝启动（实际 ${gcode}）`);
  ok(!fs.existsSync(dProd), 'L4\' : 拒绝启动发生在建目录之前（零残留）');
}

// ── L5 故障注入 ───────────────────────────────────────────────────────────
{
  portOf(P_MAIN);
  ok(await (async () => { try { await rset('survive', 'ok'); return true; } catch { return false; } })(), 'L5: 垃圾帧前数据就绪');
  const closed = await new Promise(resolve => {
    const s = net.connect({ port: P_MAIN, host: '127.0.0.1' });
    let got = '';
    s.on('connect', () => s.write('*abc\r\nGARBAGE\r\n'));
    s.on('data', b => { got += b; });
    s.on('close', () => resolve(got));
    s.on('error', () => resolve(got));
    setTimeout(() => { s.destroy(); resolve(got); }, 2000);
  });
  ok(closed.includes('protocol error') || closed.includes('bad array'), 'L5: 垃圾帧 → 协议错误断连');
  ok(await rget('survive') === 'ok', 'L5: 垃圾帧不污染数据');
  main.proc.kill('SIGKILL'); await main.exited;
  ok(await expectDown(() => rget('survive')), 'L5: kill 进程 → client 全部归一 RedisDown（→ REDIS_ERROR/503 fail-closed）');
  ok(await expectDown(() => rping()), 'L5: PING 同样 RedisDown');
}

finish();

function finish() {
  for (const p of procs) { try { if (p.exitCode === null) p.kill('SIGKILL'); } catch { /* 已退 */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 尽力清理 */ }
  const okAll = fail === 0 && pass >= 40;
  console.log(JSON.stringify({ ok: okAll, pass, fail, suite: 'L1-L7(lite)' }));
  process.exit(okAll ? 0 : 1);
}
