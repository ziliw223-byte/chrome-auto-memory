#!/usr/bin/env node
// runner/l1-auth-selftest.mjs —— L1 登录缓存状态判定层自检（T2–T12；T1 属前端，见 l1-auth-ui-selftest + 浏览器验收）
//
// 覆盖（2026-11-19 作者定稿 12 条验收用例的后端部分）：
//   T2  无 session → EXPIRED / can_run=false / need_login=true
//   T3  auto 模式签发 → VALID（登录成功后变绿的判定面）
//   T4  manual 模式签发 → VALID + pending 回执读写
//   T5  session status=logout（墓碑）→ LOGOUT，绝不绿
//   T6  single 策略新登录 → 旧 jti KICKED、新 jti VALID
//   T7  multi 策略（policy 缺省/显式）→ 同账号多 jti 同时 VALID
//   T8  INCR auth:ver:{platform}:{account_id} → 旧 Token REVOKED，且旧 session key 仍在（零遍历删除）
//   T9  auth:lock 存在 → LOCKED
//   T10 Redis 异常（kill 存储）→ REDIS_ERROR / can_run=false / 503 / AUTH_BACKEND_UNAVAILABLE（fail-closed，禁默认放行）
//   T11 Token 缺 platform / 请求 platform≠Token platform / 签名错 / 过期 / 账号不符 → 401(或过期 200) 直接拒绝
//   T12 平台维贯穿：Key/版本号/判定顺序全含 platform，禁 account_id-only
// 用法: node runner/l1-auth-selftest.mjs   → 末行单 JSON {ok,pass,fail}
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAuth, issueToken, logoutSession, kickAll, setLock, delLock, policyOf, storeHealth, tierFingerprint,
  classifyLoginError, setLoginErr, getLoginErr, clearLoginErr, kLoginErr,
  kSession, kVer, kActive, kLock, kPolicy, kPending, kCur, setPending, getPending,
  LOGIN_MODE, L1_LOGIN_SUPPORT, AUTH_STATUS, isPlatId, isAccId,
} from './l1-auth.mjs';
import { jwtSign } from './l1-jwt.mjs';
import { cmd, rexists, rget, rpttl, rping, RedisDown } from './redis-client.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LITE = path.join(HERE, 'l1-redis-lite.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'l1-selftest-auth-'));
const PORT = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });   // 随机空闲口：杜绝上一轮泄漏实例污染状态（2026-11-19 实测教训）
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name) => { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.error('  ✗ ' + name); } };
// 顶层异常也必须收尾：否则 temp lite 泄漏 → 下一轮 bind 失败、测试打到旧存储产生假红（2026-11-19 实测教训）
process.on('uncaughtException', e => { console.error('UNCAUGHT: ' + ((e && e.stack) || e)); fail = Math.max(fail, 1); cleanupAndExit(); });
process.on('unhandledRejection', e => { console.error('UNHANDLED: ' + ((e && e.stack) || e)); fail = Math.max(fail, 1); cleanupAndExit(); });
function cleanupAndExit() {
  try { if (store && store.proc && store.proc.exitCode === null) store.proc.kill('SIGKILL'); } catch { /* store 可能未初始化 */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 尽力 */ }
  console.log(JSON.stringify({ ok: false, pass, fail, suite: 'T1-T16(auth后端; T1=前端另测)' }));
  process.exit(1);
}

process.env.L1_REDIS_PORT = String(PORT);
process.env.L1_REDIS_DIR = path.join(TMP, 'store');

function startStore() {
  const base = { ...process.env };
  delete base.L1_TEST_FAIL_SYNC; delete base.L1_SELFTEST;
  const p = spawn(process.execPath, [LITE, '--port', String(PORT), '--dir', process.env.L1_REDIS_DIR], {
    env: { ...base, L1_REDIS_PORT: String(PORT), L1_REDIS_DIR: process.env.L1_REDIS_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  p.stderr.on('data', b => { err += b; });
  const rec = { proc: p, err: () => err };
  rec.exited = new Promise(res => p.on('exit', c => res(c)));
  return rec;
}
async function waitReady(ms = 6000) {
  const t0 = Date.now();
  for (;;) { try { await rping(); return true; } catch { if (Date.now() - t0 > ms) return false; await sleep(80); } }
}
const ACC = 'B';

let store = startStore();
if (!(await waitReady())) { console.error(store.err()); console.log(JSON.stringify({ ok: false, pass, fail, suite: 'T1-T12(auth)' })); process.exit(1); }

// ── T2 无 token / 无 session ──────────────────────────────────────────────
{
  const r = await checkAuth({ platform: 'qm', account_id: ACC, token: '' });
  ok(r.auth_status === 'EXPIRED' && r.can_run === false && r.need_login === true && r.http === 200,
    'T2: 无 token → EXPIRED / can_run=false / need_login=true / 200');
  ok(AUTH_STATUS.includes(r.auth_status), 'T2: 状态取值在闭集内');
}

// ── T3 auto 模式签发 → VALID ─────────────────────────────────────────────
{
  ok(LOGIN_MODE.qm === 'auto' && L1_LOGIN_SUPPORT.includes('qm'), 'T3: login_mode 真源（qm=auto 且执行体支持）');
  const t = await issueToken({ platform: 'qm', account_id: ACC, login_mode: 'auto' });
  ok(typeof t.token === 'string' && t.token.split('.').length === 3, 'T3: 签发 JWT 三段');
  const r = await checkAuth({ platform: 'qm', account_id: ACC, token: t.token });
  ok(r.auth_status === 'VALID' && r.can_run === true && r.need_login === false, 'T3: VALID + can_run=true（绿灯双条件）');
  ok(r.ttl_seconds > 7100 && r.ttl_seconds <= 7200 + 300, `T3: ttl_seconds 合理（${r.ttl_seconds}）`);
}

// ── T4 manual 模式签发 + pending 回执 ───────────────────────────────────
{
  ok(LOGIN_MODE.fh === 'manual' && LOGIN_MODE.jz === 'manual', 'T4: login_mode 真源（fh/jz=manual）');
  const t = await issueToken({ platform: 'fh', account_id: ACC, login_mode: 'manual' });
  const r = await checkAuth({ platform: 'fh', account_id: ACC, token: t.token });
  ok(r.auth_status === 'VALID' && r.can_run === true, 'T4: manual 签发 → VALID');
  await setPending('fh', ACC, 'sid-1', { done: false }, 300);
  const p1 = await getPending('fh', ACC, 'sid-1');
  await setPending('fh', ACC, 'sid-1', { done: true, token: t.token }, 300);
  const p2 = await getPending('fh', ACC, 'sid-1');
  ok(p1 && p1.done === false && p2 && p2.done === true && p2.token === t.token, 'T4: pending 回执读写（manual 拿票通道）');
  ok((await getPending('fh', ACC, 'no-such-sid')) === null, 'T4: pending 不存在 → null');
}

// ── T5 登出墓碑 → LOGOUT ─────────────────────────────────────────────────
{
  const t = await issueToken({ platform: 'dz', account_id: ACC, login_mode: 'auto' });
  ok((await checkAuth({ platform: 'dz', account_id: ACC, token: t.token })).auth_status === 'VALID', 'T5: 登出前 VALID');
  await logoutSession({ platform: 'dz', account_id: ACC, jti: t.jti });
  const r = await checkAuth({ platform: 'dz', account_id: ACC, token: t.token });
  ok(r.auth_status === 'LOGOUT' && r.can_run === false, 'T5: status=logout → LOGOUT，不得绿');
  const ttl = await rpttl(kSession('dz', ACC, t.jti));
  ok(ttl > 0 && ttl <= 300000, `T5: 墓碑短 TTL（${ttl}ms ≤300s），能区分 logout 与 expired`);
  const r2 = await checkAuth({ platform: 'dz', account_id: ACC, token: (await issueToken({ platform: 'dz', account_id: ACC })).token });
  ok(r2.auth_status === 'VALID', 'T5: 登出只影响该 jti，新登录照常 VALID');
}

// ── T6 single 策略：新登录踢旧端 ─────────────────────────────────────────
{
  await cmd(['SET', kPolicy('sw'), 'single']);
  ok((await policyOf('sw')) === 'single', 'T6: auth:policy:{platform}=single 读到');
  const old = await issueToken({ platform: 'sw', account_id: ACC, login_mode: 'auto' });
  const now = await issueToken({ platform: 'sw', account_id: ACC, login_mode: 'auto' });
  ok((await checkAuth({ platform: 'sw', account_id: ACC, token: now.token })).auth_status === 'VALID', 'T6: 新 jti VALID');
  const rOld = await checkAuth({ platform: 'sw', account_id: ACC, token: old.token });
  ok(rOld.auth_status === 'KICKED' && rOld.can_run === false, 'T6: 旧 jti → KICKED（未遍历删除）');
  ok((await rexists(kSession('sw', ACC, old.jti))) === 1, 'T6: 旧 session key 仍在（踢出不删 Key）');
  ok(await rget(kActive('sw', ACC)) === now.jti, 'T6: auth:active 指向新 jti');
}

// ── T7 multi 策略：多 jti 同时 VALID ─────────────────────────────────────
{
  await cmd(['DEL', kPolicy('fq')]);
  ok((await policyOf('fq')) === 'multi', 'T7: policy 缺省 → multi');
  const a = await issueToken({ platform: 'fq', account_id: ACC, login_mode: 'auto' });
  const b = await issueToken({ platform: 'fq', account_id: ACC, login_mode: 'auto' });
  const ra = await checkAuth({ platform: 'fq', account_id: ACC, token: a.token });
  const rb = await checkAuth({ platform: 'fq', account_id: ACC, token: b.token });
  ok(ra.auth_status === 'VALID' && rb.auth_status === 'VALID', 'T7: 同账号两个 jti 同时 VALID');
}

// ── T8 INCR 版本号批量失效 → REVOKED ─────────────────────────────────────
{
  const t = await issueToken({ platform: 'ga', account_id: ACC, login_mode: 'auto' });
  const v0 = await rget(kVer('ga', ACC));
  ok(v0 == null, `T8: 版本号未写时 nil（判定按 0 初始化，实测 ${v0}）`);
  const nv = await kickAll('ga', ACC);
  ok(nv === 1 && (await rget(kVer('ga', ACC))) === '1', `T8: INCR auth:ver:ga:B → ${nv}（按 platform+account 维度）`);
  const r = await checkAuth({ platform: 'ga', account_id: ACC, token: t.token });
  ok(r.auth_status === 'REVOKED' && r.can_run === false, 'T8: 旧 Token → REVOKED（无需遍历删除）');
  ok((await rexists(kSession('ga', ACC, t.jti))) === 1, 'T8: 旧 session key 仍在（零遍历删除实证）');
}

// ── T9 锁 → LOCKED ───────────────────────────────────────────────────────
{
  const t = await issueToken({ platform: 'zh', account_id: ACC, login_mode: 'auto' });
  ok((await checkAuth({ platform: 'zh', account_id: ACC, token: t.token })).auth_status === 'VALID', 'T9: 加锁前 VALID');
  await setLock('zh', ACC, 'selftest');
  const r = await checkAuth({ platform: 'zh', account_id: ACC, token: t.token });
  ok(r.auth_status === 'LOCKED' && r.can_run === false, 'T9: auth:lock 存在 → LOCKED');
  await delLock('zh', ACC);
  ok((await checkAuth({ platform: 'zh', account_id: ACC, token: t.token })).auth_status === 'VALID', 'T9: 解锁后恢复 VALID');
}

// ── T11 Token 硬校验（缺 platform / 平台不一致 / 签名错 / 过期 / 账号不符）──
{
  const base = { iss: 'l1-panel', aud: 'l1-runner', typ: 'access', account_id: ACC, jti: 'j1', ver: 0, iat: Math.floor(Date.now() / 1000), nbf: 0, exp: Math.floor(Date.now() / 1000) + 600 };
  const noPlat = jwtSign({ ...base, platform: undefined });           // JSON.stringify 会丢掉 undefined → 缺 platform
  const r1 = await checkAuth({ platform: 'qm', account_id: ACC, token: noPlat });
  ok(r1.http === 401 && r1.reason === 'missing-claim:platform' && r1.can_run === false, 'T11: Token 缺 platform → 401 直接拒绝');
  const okTok = (await issueToken({ platform: 'qm', account_id: ACC, login_mode: 'auto' })).token;
  const r2 = await checkAuth({ platform: 'dz', account_id: ACC, token: okTok });
  ok(r2.http === 401 && r2.reason === 'platform-mismatch', 'T11: 请求 platform ≠ Token platform → 401 直接拒绝');
  const tampered = okTok.slice(0, -3) + (okTok.endsWith('AAA') ? 'BBB' : 'AAA');
  const r3 = await checkAuth({ platform: 'qm', account_id: ACC, token: tampered });
  ok(r3.http === 401 && r3.reason === 'bad-signature', 'T11: 签名被改 → 401');
  const expired = jwtSign({ ...base, platform: 'qm', iat: Math.floor(Date.now() / 1000) - 7000, exp: Math.floor(Date.now() / 1000) - 10 });
  const r4 = await checkAuth({ platform: 'qm', account_id: ACC, token: expired });
  ok(r4.auth_status === 'EXPIRED' && r4.reason === 'expired' && r4.can_run === false, 'T11: exp 已过 → EXPIRED 不放行');
  const r5 = await checkAuth({ platform: 'qm', account_id: 'C', token: okTok });
  ok(r5.http === 401 && r5.reason === 'account-mismatch', 'T11: 账号不符 → 401');
  const r6 = await checkAuth({ platform: 'QQ', account_id: ACC, token: okTok });
  ok(r6.http === 400, 'T11: platform 参数非法 → 400');
  const r7 = await checkAuth({ platform: 'qm', account_id: 'X', token: okTok });
  ok(r7.http === 400, 'T11: account_id 参数非法 → 400');
}

// ── T12 平台维贯穿（Key/版本号/定位全部含 platform；禁 account-only）──────
{
  ok(kSession('qm', ACC, 'j1') === `auth:session:qm:${ACC}:j1`, 'T12: session Key 含 platform+account+jti');
  ok(kVer('qm', ACC) === `auth:ver:qm:${ACC}`, 'T12: 版本 Key 按 platform+account 维度');
  ok(kActive('qm', ACC) === `auth:active:qm:${ACC}`, 'T12: active Key 含 platform');
  ok(kLock('qm', ACC) === `auth:lock:qm:${ACC}`, 'T12: lock Key 含 platform');
  ok(kPolicy('qm') === 'auth:policy:qm', 'T12: policy Key 含 platform');
  ok(kPending('qm', ACC, 's1') === `auth:pending:qm:${ACC}:s1`, 'T12: pending Key 含 platform');
  ok(kCur('qm', ACC) === `auth:cur:qm:${ACC}`, 'T12: 当前票 Key 按 platform+account 定位（服务端持票）');
  for (const k of [kSession('qm', ACC, 'j1'), kVer('qm', ACC), kActive('qm', ACC), kLock('qm', ACC), kPolicy('qm'), kPending('qm', ACC, 's1'), kCur('qm', ACC)]) {
    ok(k.includes(':qm') || k.endsWith(':qm'), `T12: 键 ${k.split(':').slice(0, 2).join(':')}… 含 platform 段`);
  }
  // 动态：各平台版本号互相独立（改 dz 绝不影响 qm → platform 贯穿实证）
  await cmd(['SET', kVer('dz', ACC), '77']);
  ok((await rexists(kVer('dz', ACC))) === 1, 'T12: dz 版本号存在');
  ok((await rget(kVer('dz', ACC))) === '77' && (await rget(kVer('qm', ACC))) !== '77',
    'T12: 改 dz 版本不影响 qm（按 platform 定位、互不串）');
  const sQm = kSession('qm', ACC, 'j1'), sZh = kSession('zh', ACC, 'j1');
  await cmd(['SET', sQm, JSON.stringify({ platform: 'qm', account_id: ACC, jti: 'j1', status: 'active', expires_at: Math.floor(Date.now() / 1000) + 60 })]);
  ok((await rexists(sQm)) === 1 && (await rexists(sZh)) === 0, 'T12: 同 account+jti 的 session 按 platform 分键（zh 侧不存在）');
}

// ── T13 换档重检：档管理配置的平台账号比对（2026-11-19 作者令「换挡要重新检测平台账号」）──
{
  const t = await issueToken({ platform: 'dz', account_id: ACC, login_mode: 'auto', login_accounts: ['acct-x'], tier: 'std:bid-1' });
  const a1 = await checkAuth({ platform: 'dz', account_id: ACC, token: t.token, expectAccounts: ['acct-x'] });
  ok(a1.auth_status === 'VALID' && a1.can_run === true, 'T13: 换档但平台账号没变 → VALID（直接绿）');
  const a2 = await checkAuth({ platform: 'dz', account_id: ACC, token: t.token, expectAccounts: ['acct-y'] });
  ok(a2.auth_status === 'EXPIRED' && a2.reason === 'account-changed' && a2.can_run === false, 'T13: 换档后平台账号变更 → EXPIRED/account-changed（红 + 登录入口）');
  const a3 = await checkAuth({ platform: 'dz', account_id: ACC, token: t.token, expectAccounts: [] });
  ok(a3.auth_status === 'VALID', 'T13: 新档未配置平台账号 → 不比对、不误红');
  const a4 = await checkAuth({ platform: 'dz', account_id: ACC, token: t.token, expectAccounts: ['acct-x', 'acct-z'] });
  ok(a4.auth_status === 'EXPIRED' && a4.reason === 'account-changed', 'T13: 账号集合不同（双槽并集口径）→ account-changed');
  const lg = await issueToken({ platform: 'ga', account_id: ACC, login_mode: 'auto' });          // 旧口径会话：无 login_accounts
  const l1 = await checkAuth({ platform: 'ga', account_id: ACC, token: lg.token, expectAccounts: ['acct-new'] });
  ok(l1.auth_status === 'EXPIRED' && l1.reason === 'account-changed', 'T13: 旧会话缺账号记录 + 档配了账号 → 保守红（重登补记）');
  const l2 = await checkAuth({ platform: 'ga', account_id: ACC, token: lg.token, expectAccounts: [] });
  ok(l2.auth_status === 'VALID', 'T13: 旧会话 + 档未配账号 → 照 8 步判绿');
}

// ── T14 服务端持票：无 Bearer 也能跑完整 8 步（「账号没变直接变绿」的载体）──────────
{
  const t = await issueToken({ platform: 'zh', account_id: ACC, login_mode: 'auto', login_accounts: ['a1'], tier: 'std:bid-1' });
  const r1 = await checkAuth({ platform: 'zh', account_id: ACC, token: '', expectAccounts: ['a1'] });
  ok(r1.auth_status === 'VALID' && r1.can_run === true, 'T14: 无 Bearer → 用 auth:cur 服务端票判 VALID（换档无需重登即绿）');
  const r2 = await checkAuth({ platform: 'zh', account_id: ACC, token: '', expectAccounts: ['a2'] });
  ok(r2.auth_status === 'EXPIRED' && r2.reason === 'account-changed', 'T14: 服务端票 + 档账号变更 → 红 account-changed');
  const ttl = await rpttl(kCur('zh', ACC));
  ok(ttl > 0 && ttl <= 7200000, `T14: auth:cur 有 TTL（${ttl}ms ≤ token TTL）`);
  await logoutSession({ platform: 'zh', account_id: ACC, jti: t.jti });
  const r3 = await checkAuth({ platform: 'zh', account_id: ACC, token: '' });
  ok(r3.auth_status === 'EXPIRED' && r3.reason === 'no-token', 'T14: 登出撤当前票 → 无票=EXPIRED（不误绿）');
  const r4 = await checkAuth({ platform: 'zh', account_id: ACC, token: t.token });
  ok(r4.auth_status === 'LOGOUT', 'T14: 持旧票 → logout 墓碑判 LOGOUT（与 T5 同口径）');
}

// ── T15 第一层·档指纹入缓存 + 第二层·读回执比对（2026-11-19 作者令）────────────────
{
  const fpA = tierFingerprint('fq', ['acc-1'], ['pw-1']);
  const fpB = tierFingerprint('fq', ['acc-1'], ['pw-2']);          // 同账号、改密码
  const fpC = tierFingerprint('fq', ['acc-2'], ['pw-1']);          // 换账号
  ok(typeof fpA === 'string' && fpA.length === 64 && fpA !== fpB && fpA !== fpC, 'T15: 指纹含账号+密码材料，任一变更指纹即变');
  ok(tierFingerprint('fq', [], []) === '' && tierFingerprint('fq', [], ['pw']) !== '', 'T15: 无材料→空指纹（无基准不比对）；仅有密码也建基准');
  ok(tierFingerprint('fq', ['acc-1'], ['pw-1']) === fpA, 'T15: 同材料同值（稳定）');
  const t = await issueToken({ platform: 'fq', account_id: ACC, login_mode: 'auto', login_accounts: ['acc-1'], tier: 'std:bid-9', tier_fp: fpA });
  const s1 = await checkAuth({ platform: 'fq', account_id: ACC, token: t.token, expectAccounts: ['acc-1'], expectFp: fpA, receiptAccounts: ['acc-1'] });
  ok(s1.auth_status === 'VALID' && s1.can_run === true, 'T15: 指纹一致 + 回执账号∈档集合 → VALID');
  const s2 = await checkAuth({ platform: 'fq', account_id: ACC, token: t.token, expectAccounts: ['acc-1'], expectFp: fpB, receiptAccounts: [] });
  ok(s2.auth_status === 'EXPIRED' && s2.reason === 'tier-changed' && s2.can_run === false, 'T15: 同账号改密码（指纹变）→ tier-changed 红');
  const s3 = await checkAuth({ platform: 'fq', account_id: ACC, token: t.token, expectAccounts: ['acc-2'], expectFp: fpC, receiptAccounts: [] });
  ok(s3.auth_status === 'EXPIRED' && s3.reason === 'account-changed', 'T15: 换账号 → 先撞 step9 account-changed');
  const s4 = await checkAuth({ platform: 'fq', account_id: ACC, token: t.token, expectAccounts: ['acc-1'], expectFp: fpA, receiptAccounts: ['config-acc'] });
  ok(s4.auth_status === 'EXPIRED' && s4.reason === 'receipt-mismatch', 'T15: 回执实际登录账号∉档集合 → 第二层 receipt-mismatch');
  const s5 = await checkAuth({ platform: 'fq', account_id: ACC, token: t.token, expectAccounts: [], expectFp: '', receiptAccounts: ['whatever'] });
  ok(s5.auth_status === 'VALID', 'T15: 档无基准 → 两层都跳过（不误红）');
  const legacy = await issueToken({ platform: 'sw', account_id: ACC, login_mode: 'auto', login_accounts: ['acc-1'] });
  const s6 = await checkAuth({ platform: 'sw', account_id: ACC, token: legacy.token, expectAccounts: ['acc-1'], expectFp: fpA, receiptAccounts: [] });
  ok(s6.auth_status === 'VALID', 'T15: 旧票缺指纹 → 只按账号比对兜底，不额外加严');
  const s7 = await checkAuth({ platform: 'sw', account_id: ACC, token: legacy.token, expectAccounts: ['acc-9'], expectFp: fpA, receiptAccounts: [] });
  ok(s7.auth_status === 'EXPIRED' && s7.reason === 'account-changed', 'T15: 旧票 + 账号不符 → account-changed');
}

// ── T16 环境未就绪分类 + 登录失败现场（2026-11-19 作者令「失败原因映射到认证状态」）──────────
{
  ok(classifyLoginError('端口 null 不可达（Chrome 未起或已空闲关闭）：ERR_INVALID_URL → 先跑 node runner/ensure-port.mjs null 拉起后再执行本跑手') === 'env-not-ready',
    'T16: 作者实测原始报错串 → env-not-ready');
  ok(classifyLoginError('[env-not-ready] 端口 9290 仍不可达（ensure-port 已试一次）') === 'env-not-ready', 'T16: 新报态文案 → env-not-ready');
  ok(classifyLoginError('ws-send-failed: Cannot read properties of undefined') === 'env-not-ready', 'T16: ws 发送前未连接 → env-not-ready');
  ok(classifyLoginError('登录失败，停下问用户') === 'login-dead', 'T16: 真登录失败 → login-dead（不与环境混淆）');
  ok(classifyLoginError('随便一句话') === 'unknown' && classifyLoginError('') === 'unknown', 'T16: 未知 → unknown');
  ok(kLoginErr('dz', ACC) === `auth:loginerr:dz:${ACC}`, 'T16: 失败现场 Key 按 platform+account 定位');
  await setLoginErr('dz', ACC, { code: 'login-env-not-ready', detail: '端口 9290 仍不可达（ensure-port 已试一次）', tier: 'std:bid-2' });
  const le = await getLoginErr('dz', ACC);
  ok(le && le.code === 'login-env-not-ready' && le.detail.includes('9290') && le.tier === 'std:bid-2', 'T16: 失败现场写入+读出（TTL 600s）');
  await clearLoginErr('dz', ACC);
  ok((await getLoginErr('dz', ACC)) === null, 'T16: 登录成功后清除失败现场');
}

// ── T10 Redis 异常 → REDIS_ERROR / 503（fail-closed）────────────────────
{
  ok((await storeHealth()).ok === true, 'T10: 存储健康时 storeHealth.ok=true');
  store.proc.kill('SIGKILL'); await store.exited;
  await sleep(120);
  const h = await storeHealth();
  ok(h.ok === false, 'T10: 存储被 kill → storeHealth.ok=false');
  const r = await checkAuth({ platform: 'qm', account_id: ACC, token: '' });
  ok(r.auth_status === 'REDIS_ERROR' && r.can_run === false && r.http === 503 && r.error === 'AUTH_BACKEND_UNAVAILABLE',
    'T10: REDIS_ERROR / can_run=false / 503 / AUTH_BACKEND_UNAVAILABLE');
  const r2 = await checkAuth({ platform: 'qm', account_id: ACC, token: 'any.bearer.x' });
  ok(r2.auth_status === 'REDIS_ERROR' && r2.can_run === false && r2.http === 503, 'T10: 存储不可达时连验签前都 fail-closed（第 0 步即拒）');
  let threw = false;
  try { await issueToken({ platform: 'qm', account_id: ACC, login_mode: 'auto' }); } catch (e) { threw = e instanceof RedisDown; }
  ok(threw, 'T10: 存储不可达时签发抛 RedisDown（路由层 503，不发 token）');
  store = startStore();
  ok(await waitReady(), 'T10: 重启存储后恢复');
  const back = await checkAuth({ platform: 'qm', account_id: ACC, token: (await issueToken({ platform: 'qm', account_id: ACC, login_mode: 'auto' })).token });
  ok(back.auth_status === 'VALID', 'T10: 恢复后重新登录可回绿（AOF 在，重启不丢会话）');
}

try { store.proc.kill('SIGTERM'); } catch { /* 已退 */ }
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 尽力清理 */ }
const okAll = fail === 0 && pass >= 45;
console.log(JSON.stringify({ ok: okAll, pass, fail, suite: 'T1-T16(auth后端; T1=前端另测)' }));
process.exit(okAll ? 0 : 1);
