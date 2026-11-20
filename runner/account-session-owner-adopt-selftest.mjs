// 2026-11-20 RCA（session-worker-owner-changed / session-worker-registry-changed）自测。
// 纯函数 + 注入式 spawnProcess：零真 Chrome、零真 registry（临时 root 落 runner/tmp/rca-owner-adopt-selftest/）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { findOwnedSessionProcess } from './login-session-process.mjs';
import { createSessionRuntime } from './account-session-runtime.mjs';

let checks = 0;
const check = fn => { fn(); checks++; };
const checkA = async fn => { await fn(); checks++; };

const PROFILE = 'accworker-点众-465df1ff01feec8d5763';
const PORT = 44737;
const record = { profilePath: '/home/lenovo/chrome-auto-memory/' + PROFILE, port: PORT };
const row = (pid, dir = record.profilePath, port = record.port) => ({ pid, commandLine: '/opt/google/chrome/chrome --user-data-dir="' + dir + '" --remote-debugging-port=' + port + ' about:blank' });
const ps = rows => rows.map(r => '  ' + r.pid + ' ' + r.commandLine).join('\n') + '\n';
// 注入式假 ps：不 spawn 任何真进程；hang=永不 close（用于超时路径）、error=spawn 失败
const fakeSpawn = (rows, { hang = false, error = false } = {}) => () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.kill = () => {};
  queueMicrotask(() => {
    if (error) { child.emit('error', new Error('synthetic spawn failure')); return; }
    child.stdout.write(ps(rows));
    if (!hang) { child.stdout.end(); child.emit('close', 0, null); }
  });
  return child;
};

const base = new URL('./tmp/rca-owner-adopt-selftest/', import.meta.url);
const root = name => path.join(base.pathname, name);
const registryOf = r => path.join(r, 'runner/tmp/account-session-workers-v1.json');
const diskWorkers = r => JSON.parse(fs.readFileSync(registryOf(r), 'utf8')).workers;
const mkRuntime = (r, spawnProcess) => createSessionRuntime({
  root: r,
  chrome: { profilePath: p => path.join('/home/lenovo/chrome-auto-memory', p) },
  records: new Map(),
  version: () => 'fixture-v1',
  verify: async () => ({ ok: true }),
  spawn: async () => ({ exitCode: 1, stdout: '' }),
  ...(spawnProcess ? { spawnProcess } : {})
});

const logs = [];
const origError = console.error;
console.error = (...args) => { logs.push(args.join(' ')); };

try {
  fs.rmSync(base.pathname, { recursive: true, force: true });
  fs.mkdirSync(base.pathname, { recursive: true });

  // ① findOwnedSessionProcess 注入假 spawnProcess
  await checkA(async () => assert.equal(await findOwnedSessionProcess(record, { spawnProcess: fakeSpawn([row(59391)]) }), 59391, '唯一精确命中'));
  await checkA(async () => assert.equal(await findOwnedSessionProcess(record, { spawnProcess: fakeSpawn([row(59391), row(59394)]) }), null, '多命中 → null'));
  await checkA(async () => assert.equal(await findOwnedSessionProcess(record, { spawnProcess: fakeSpawn([row(59391, record.profilePath + '-other')]) }), null, 'profile 前缀相似但不全等 → null'));
  await checkA(async () => assert.equal(await findOwnedSessionProcess(record, { spawnProcess: fakeSpawn([], { hang: true }), timeoutMs: 60 }), null, 'ps 超时 → null'));
  await checkA(async () => assert.equal(await findOwnedSessionProcess(record, { spawnProcess: fakeSpawn([], { error: true }) }), null, 'spawn 失败 → null'));

  // ①-采纳分支：记录 PID stale（外部重拉）→ 精确命中新 PID → 采纳回写内存 + 落盘
  const adoptRoot = root('adopt');
  const rt = mkRuntime(adoptRoot, fakeSpawn([row(59391)]));
  const w = { profile: PROFILE, platform: '点众', account: 'B', port: PORT, chromePid: 53119 };
  const logsBefore = logs.length;
  await checkA(async () => assert.equal(await rt.owns(w), true, '采纳后 owns=true'));
  check(() => assert.equal(w.chromePid, 59391, 'w.chromePid 回正'));
  check(() => assert.equal(rt.workerRecords.get(PROFILE).chromePid, 59391, '内存 map 回正'));
  check(() => assert.equal(diskWorkers(adoptRoot).find(x => x.profile === PROFILE).chromePid, 59391, 'registry 落盘回正'));
  check(() => assert(logs.slice(logsBefore).some(l => l.includes('[sess-adopt]') && l.includes('53119→59391')), '打 [sess-adopt]'));

  // ①-不采纳分支：多命中 / profile 不符 → 照旧 false（零放宽），记录 PID 不动
  for (const [name, spawnProcess] of [
    ['多命中', fakeSpawn([row(59391), row(59394)])],
    ['profile 前缀相似', fakeSpawn([row(59391, record.profilePath + '-other')])],
    ['扫描失败', fakeSpawn([], { error: true })]
  ]) {
    const r2 = root('reject-' + name);
    const rt2 = mkRuntime(r2, spawnProcess);
    const w2 = { profile: PROFILE, platform: '点众', account: 'B', port: PORT, chromePid: 53119 };
    await checkA(async () => assert.equal(await rt2.owns(w2), false, name + ' → owns=false'));
    check(() => assert.equal(w2.chromePid, 53119, name + ' → 记录不被改'));
    check(() => assert.equal(rt2.workerRecords.size, 0, name + ' → 不落盘'));
  }

  // ② set() 写前重读 upsert：先写 A，再用「旧内存」的写者写 B
  const upRoot = root('upsert');
  const rtOld = mkRuntime(upRoot);   // 旧内存：A 落盘前就已构造，内存里没有 A
  const rtA = mkRuntime(upRoot);
  const A = { profile: 'accworker-点众-aaaa1111', port: 44737, chromePid: 111, platform: '点众', account: 'B' };
  const B = { profile: 'accworker-点众-bbbb2222', port: 44995, chromePid: 222, platform: '点众', account: 'B' };
  rtA.workerRecords.set(A.profile, { ...A });
  check(() => assert.equal(diskWorkers(upRoot).length, 1, 'A 先落盘'));

  let err = null;
  try { rtOld.workerRecords.set(B.profile, { ...B }); } catch (e) { err = e; }
  check(() => assert(!err || !/registry-changed/.test(err.message), '不再抛 session-worker-registry-changed：' + (err && err.message)));
  const afterB = diskWorkers(upRoot);
  check(() => assert.equal(afterB.length, 2, 'A 条目不丢'));
  check(() => assert.equal(afterB.find(x => x.profile === A.profile).chromePid, 111, 'A 的条目未被改'));
  check(() => assert.equal(afterB.find(x => x.profile === B.profile).chromePid, 222, 'B 已写入'));
  check(() => assert(rtOld.workerRecords.has(A.profile), '旧内存写者同步到盘上其余 key'));

  // B 只改自己那条：再写一次 B，A 仍不动
  rtOld.workerRecords.set(B.profile, { ...B, chromePid: 333 });
  const afterB2 = diskWorkers(upRoot);
  check(() => assert.equal(afterB2.find(x => x.profile === A.profile).chromePid, 111, '二次写 B 后 A 仍=111'));
  check(() => assert.equal(afterB2.find(x => x.profile === B.profile).chromePid, 333, '二次写 B 后 B=333'));

  console.log('account-session-owner-adopt: ' + checks + '/' + checks + ' passed; injected ps + temp registry only, zero real Chrome');
} finally {
  console.error = origError;
  fs.rmSync(base.pathname, { recursive: true, force: true });
}
