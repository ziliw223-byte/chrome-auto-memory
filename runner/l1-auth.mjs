// runner/l1-auth.mjs —— L1 登录缓存状态判定核心（Token 签发 / 8 步判定 / 版本失效 / 单端多端 / 登出墓碑）
//
// ══ 硬性约束（2026-11-19 作者定稿，逐条落地）══════════════════════════════════
//  ① **平台维贯穿**：Token claims 必含 platform；所有 Redis Key 必含 platform；版本号按 platform+account_id；
//     判定 step2 必须校验 请求 platform == Token.platform，不一致直接拒绝（401）。禁只按 account_id 定位。
//  ② **缓存存在 ≠ 登录有效**：状态枚举闭集 VALID/EXPIRED/LOGOUT/KICKED/REVOKED/LOCKED/REDIS_ERROR；
//     只有 auth_status=VALID 且 can_run=true 才算绿（EXISTS 只可用于 lock 辅助，绝不作有效依据）。
//  ③ **判定顺序固定**（见 checkAuth，禁改序）：验签/claims → platform 一致 → lock → ver → session →
//     会话一致性/过期 → single 策略 active 比对 → VALID。
//  ④ **fail-closed**：任一 Redis 读异常 / 存储只读（INFO read_only=1）→ REDIS_ERROR + 503 + can_run=false；
//     禁止把"缓存存在"当有效、禁止默认 VALID、禁止跳版本校验。
//  ⑤ 批量失效只走 INCR auth:ver:{platform}:{account_id}（零遍历删除）；单端踢出只写 auth:active（不删旧 session）；
//     登出写 logout 短 TTL 墓碑（禁只 DEL——要能区分 logout 与 expired）。
import { cmd, rget, rsetex, rdel, rexists, rincr, rinfo, RedisDown } from './redis-client.mjs';
import { jwtSign, jwtVerify, newJti, authSecret } from './l1-jwt.mjs';
import { createHash } from 'node:crypto';

export { authSecret };
export const ISS = 'l1-panel', AUD = 'l1-runner', TYP = 'access';
export const AUTH_STATUS = Object.freeze(['VALID', 'EXPIRED', 'LOGOUT', 'KICKED', 'REVOKED', 'LOCKED', 'REDIS_ERROR']);
export const AUTH_TTL = () => +(process.env.L1_AUTH_TTL || 7200);          // Token 有效期 7200s

// login_mode 唯一真源（与 runner/l1-login.mjs 分流一致：jz=扫码、fh=禁自动填登 → 人工）
export const LOGIN_MODE = Object.freeze({ dz: 'auto', qm: 'auto', zh: 'auto', fq: 'auto', sw: 'auto', ga: 'auto', yy: 'auto', jz: 'manual', fh: 'manual' });
// 执行体 l1-login.mjs 实际支持的平台（PLATS）；yy=宜阅已放弃、执行体未接 → auto-login 明确 400 不静默
export const L1_LOGIN_SUPPORT = Object.freeze(['jz', 'dz', 'qm', 'zh', 'fq', 'sw', 'ga', 'fh']);

export const isPlatId = s => /^[a-z]{1,12}$/.test(String(s || ''));
export const isAccId = s => /^[ABC]$/.test(String(s || ''));

// ── Key 构造（唯一入口；签名强制 platform 在前，杜绝 account_id-only 定位）──────────
export const kSession = (p, a, jti) => `auth:session:${p}:${a}:${jti}`;   // 值=JSON：platform/account_id/jti/token_ver/status/created_at/expires_at/login_mode/last_seen
export const kVer = (p, a) => `auth:ver:${p}:${a}`;                       // 版本号（INCR 批量失效）
export const kActive = (p, a) => `auth:active:${p}:${a}`;                 // single 策略当前 jti
export const kLock = (p, a) => `auth:lock:${p}:${a}`;                     // 存在即 LOCKED
export const kPolicy = p => `auth:policy:${p}`;                           // multi|single；nil → multi
export const kPending = (p, a, sid) => `auth:pending:${p}:${a}:${sid}`;   // manual 登录回执
// 2026-11-19 作者令（换档重检）：当前票索引 = 服务端持票，status 无 Bearer 时用它跑完整 8 步（验签照做）
//   值 JSON {jti, token, login_accounts:[…], tier, expires_at}，TTL=token 剩余 TTL
export const kCur = (p, a) => `auth:cur:${p}:${a}`;

// 档位配置的平台账号集合（panel 解析后传入）：登录时写进 session，换档时比对——不一致=红 account-changed
const normSet = arr => [...new Set((Array.isArray(arr) ? arr : []).map(x => String(x || '').trim()).filter(Boolean))].sort().join('\u0001');

// ── 登录失败原因分类 + 失败现场（2026-11-19 作者令「失败原因映射到认证状态，不要只 exit 2」）────
//   env-not-ready = 环境未就绪（Chrome 调试端口/CDP/URL），**可自动重试一次**、重试后仍失败=明确报环境问题（非账号问题）
//   login-dead    = 登录态真死/填登失败（需人工或重登）；unknown = 其它（原样透传 detail）
export function classifyLoginError(text) {
  const s = String(text || '');
  if (!s) return 'unknown';
  if (/env-not-ready|ERR_INVALID_URL|端口 null|端口未就绪|端口非法|端口配置缺失|端口不可达|仍不可达|ensure-port|ws-not-connected|ws-send-failed|CDP 连接不可用|CDP 连接未建立|Chrome 未起|已空闲关闭|环境未就绪/.test(s)) return 'env-not-ready';
  if (/登录失败|登录框未找到|登录按钮未找到|仍停登录页|落登录页|登录态死|填登/.test(s)) return 'login-dead';
  return 'unknown';
}
export const kLoginErr = (p, a) => `auth:loginerr:${p}:${a}`;   // 登录失败现场（TTL 600s；Key 含 platform）
export async function setLoginErr(platform, account_id, { code = '', detail = '', tier = '' } = {}) {
  await rsetex(kLoginErr(platform, account_id), 600, JSON.stringify({ code: String(code), detail: String(detail).slice(0, 400), tier: String(tier), at: nowSec() }));
}
export async function getLoginErr(platform, account_id) {        // 读失败一律 null（不改判定、不制造假红）
  try {
    const raw = await rget(kLoginErr(platform, account_id));
    if (raw == null) return null;
    const j = JSON.parse(raw);
    return { code: String(j.code || ''), detail: String(j.detail || ''), tier: String(j.tier || ''), at: +j.at || 0 };
  } catch { return null; }
}
export async function clearLoginErr(platform, account_id) { try { await rdel(kLoginErr(platform, account_id)); } catch { /* 尽力：现场过期也会自清 */ } }

// ── 档指纹（2026-11-19 作者令「档指纹入缓存 + auto-login 前配置一致性校验」第一层闭环）─────
//   材料 = platform + 档配置的账号集合 + **各密码的 sha256**（只落哈希，绝不落明文密码）
//   ⇒ 换档但账号/密码完全相同（如 bid-2→bid-3 同号）= 指纹相同 → 照旧绿；账号或密码变了 → 指纹变 → 红 tier-changed
//   无任何材料（档未配置该平台凭据）→ 返回 ''（无基准、不比对，第二层回执比对兜底）
export function tierFingerprint(platform, accounts, passwords) {
  const accs = normSet(accounts);
  const pws = [...new Set((Array.isArray(passwords) ? passwords : []).map(x => String(x || '')).filter(Boolean))]
    .map(x => createHash('sha256').update(x).digest('hex')).sort().join(',');
  if (!accs && !pws) return '';
  return createHash('sha256').update(`${String(platform || '')}\u0000${accs}\u0000${pws}`).digest('hex');
}

const CLAIMS = ['platform', 'account_id', 'jti', 'ver', 'exp', 'iat', 'nbf', 'iss', 'aud', 'typ'];
const nowSec = () => Math.floor(Date.now() / 1000);
const parseInt0 = v => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

const R = (auth_status, reason, http, ttl = 0) => ({ auth_status, can_run: false, need_login: true, reason, ttl_seconds: Math.max(0, ttl), http });
const VALID = ttl => ({ auth_status: 'VALID', can_run: true, need_login: false, reason: null, ttl_seconds: Math.max(0, ttl), http: 200 });
const redisErr = () => ({ auth_status: 'REDIS_ERROR', can_run: false, need_login: true, reason: 'redis_error', ttl_seconds: 0, http: 503, error: 'AUTH_BACKEND_UNAVAILABLE' });

// ── 存储健康/只读探测（fail-closed 第 0 道闸；登录/登出/签发前同样先过这道）──────────
export async function storeHealth() {
  try {
    const info = await rinfo();
    const ro = String(info.read_only) === '1';
    return { ok: !ro, read_only: ro, state: String(info.state || 'ok'), aof_path: String(info.aof_path || ''), corrupt_copy: String(info.aof_corrupt_copy || '') };
  } catch (e) {
    return { ok: false, read_only: false, state: 'unreachable', error: String((e && e.message) || e) };
  }
}

export async function policyOf(platform) {
  const v = await rget(kPolicy(platform));                 // RedisDown → 抛 → 调用方 503
  return v === 'single' ? 'single' : 'multi';              // nil 缺省 multi（2026-11-19 作者拍板）
}

// ── 签发（auto/manual 登录成功后调用）──────────────────────────────────────
// RedisDown → 抛（路由层 503，**不发 token**：签了也判不出 = 无效票，fail-closed）
// 2026-11-19 作者令（换档重检）：新增 login_accounts（登录时所选档配置的平台账号集合）+ tier；
//   同时写 auth:cur 当前票 → status 无需浏览器持票即可做完整 8 步判定（"账号没变直接变绿"的载体）
export async function issueToken({ platform, account_id, login_mode, login_accounts = [], tier = '', tier_fp = '' }) {
  const now = nowSec();
  const ttl = AUTH_TTL();
  const ver = parseInt0(await rget(kVer(platform, account_id)));           // nil → 0
  const jti = newJti();
  const exp = now + ttl;
  const token = jwtSign({ iss: ISS, aud: AUD, typ: TYP, platform, account_id, jti, ver, iat: now, nbf: now - 5, exp }, authSecret());
  const accts = [...new Set((Array.isArray(login_accounts) ? login_accounts : []).map(x => String(x || '').trim()).filter(Boolean))];
  const rec = {
    platform, account_id, jti, token_ver: ver, status: 'active',
    created_at: now, expires_at: exp,
    login_mode: login_mode || LOGIN_MODE[platform] || 'auto', last_seen: now,
    login_accounts: accts, login_account: accts[0] || '', tier: String(tier || ''),   // 换档比对依据
    tier_fp: String(tier_fp || ''),                                                    // 档指纹（账号+密码哈希），第一层闭环
  };
  await rsetex(kSession(platform, account_id, jti), ttl + 300, JSON.stringify(rec));  // session TTL = token TTL + 300s 墓碑宽限
  await rsetex(kCur(platform, account_id), ttl, JSON.stringify({ jti, token, login_accounts: accts, tier: String(tier || ''), tier_fp: String(tier_fp || ''), expires_at: exp }));
  if (await policyOf(platform) === 'single') {
    await rsetex(kActive(platform, account_id), ttl, jti);                  // 单端：只写 active，不删旧 jti（旧 jti 判定→KICKED）
  }
  return { token, jti, ttl, ver };
}

// ── 登出（logout 短 TTL 墓碑；禁只 DEL）────────────────────────────────────
export async function logoutSession({ platform, account_id, jti }) {
  const now = nowSec();
  const k = kSession(platform, account_id, jti);
  let old = null;
  try { const raw = await rget(k); if (raw != null) old = JSON.parse(raw); } catch { old = null; }
  const tomb = {
    platform, account_id, jti,
    token_ver: old && Number.isFinite(+old.token_ver) ? +old.token_ver : 0,
    status: 'logout',
    created_at: old && +old.created_at ? +old.created_at : now,
    expires_at: now + 300,                                                 // 墓碑 TTL 300s（区分 logout vs expired）
    login_mode: (old && old.login_mode) || LOGIN_MODE[platform] || 'auto',
    last_seen: now,
  };
  await rsetex(k, 300, JSON.stringify(tomb));
  try { const act = await rget(kActive(platform, account_id)); if (act != null && act === jti) await rdel(kActive(platform, account_id)); } catch { /* single 才有 active */ }
  // 2026-11-19：登出同时撤当前票（cur 指向该 jti 才删；即便 cur 清理失败，logout 墓碑也会把后续判定判成 LOGOUT，不会误绿）
  try { const cur = await rget(kCur(platform, account_id)); if (cur) { const c = JSON.parse(cur); if (c && String(c.jti) === String(jti)) await rdel(kCur(platform, account_id)); } } catch { /* 尽力 */ }
  return { ok: true };
}

// ── 版本号失效 / 锁（运维与测试口；均含 platform）──────────────────────────
export const kickAll = (platform, account_id) => rincr(kVer(platform, account_id));   // INCR → 旧 Token.ver 不一致 = REVOKED
export const setLock = (platform, account_id, reason = 'manual') => cmd(['SET', kLock(platform, account_id), JSON.stringify({ reason, since: nowSec() })]);
export const delLock = (platform, account_id) => rdel(kLock(platform, account_id));

// ── manual 登录回执（pending）───────────────────────────────────────────────
export const setPending = (p, a, sid, obj, ttlSec = 300) => rsetex(kPending(p, a, sid), ttlSec, JSON.stringify(obj));
export async function getPending(p, a, sid) {
  const raw = await rget(kPending(p, a, sid));
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// ── 仅验签解析（不走 8 步有效性；供登出等"按 jti 定向操作"用）──────────────────
// 仍然强制：九 claims 完整 + 平台一致由调用方比对（platform/account_id 不匹配 → 401）
export function parseBearer(token) {
  const v = jwtVerify(token, authSecret());
  if (!v.ok) return null;
  const p = v.payload;
  for (const f of CLAIMS) if (p[f] === undefined || p[f] === null || p[f] === '') return null;
  if (p.iss !== ISS || p.aud !== AUD || p.typ !== TYP) return null;
  return p;
}

// ══ 登录有效性判定（顺序固定，禁改序；EXISTS 只用于 lock 辅助）═══════════════════════
// 返回 {auth_status, can_run, need_login, reason, ttl_seconds, http[, error]}
export async function checkAuth({ platform, account_id, token, expectAccounts = [], expectFp = '', receiptAccounts = [] }) {
  if (!isPlatId(platform)) return { http: 400, error: 'platform-required', auth_status: null, can_run: false, need_login: false, reason: 'bad-param', ttl_seconds: 0 };
  if (!isAccId(account_id)) return { http: 400, error: 'account-required', auth_status: null, can_run: false, need_login: false, reason: 'bad-param', ttl_seconds: 0 };
  // ── step0：存储可用性 + 只读探测（读也 fail-closed 在判定层的第一道闸）────
  const health = await storeHealth();
  if (!health.ok) return redisErr();
  // ── step1：取票 + 解析验签 + 九 claims 完整性（缺 platform 直接拒绝）＋ 时序/iss/aud/typ ──
  //   2026-11-19 作者令：浏览器未持票（Bearer 空）→ 用服务端当前票 auth:cur；**仍走完整 8 步验签**，
  //   这样"换档后平台账号没变"可无需重新登录直接回绿；显式给了错票则照旧 401（不回落）
  let bearer = token;
  if (!bearer) {
    try {
      const cur = await rget(kCur(platform, account_id));
      if (cur) { try { const c = JSON.parse(cur); bearer = c && c.token ? String(c.token) : ''; } catch { bearer = ''; } }
    } catch (e) { console.error(`[l1-auth] cur-read-fail ${platform}/${account_id}: ${String((e && e.message) || e)}`); return redisErr(); }
  }
  if (!bearer) return R('EXPIRED', 'no-token', 200);
  const v = jwtVerify(bearer, authSecret());
  if (!v.ok) return R('EXPIRED', 'bad-signature', 401);
  const p = v.payload;
  for (const f of CLAIMS) if (p[f] === undefined || p[f] === null || p[f] === '') return R('EXPIRED', `missing-claim:${f}`, 401);
  if (p.iss !== ISS || p.aud !== AUD || p.typ !== TYP) return R('EXPIRED', 'bad-claim', 401);
  const now = nowSec();
  if (now >= +p.exp) return R('EXPIRED', 'expired', 200);
  if (now < +p.nbf || +p.iat - 300 > now) return R('EXPIRED', 'not-yet-valid', 401);
  if (String(p.account_id) !== String(account_id)) return R('EXPIRED', 'account-mismatch', 401);
  // ── step2：请求 platform == Token.platform，不一致直接拒绝 ────────────────
  if (p.platform !== platform) return R('EXPIRED', 'platform-mismatch', 401);
  if (!Number.isInteger(+p.ver)) return R('EXPIRED', 'missing-claim:ver', 401);
  // ── step3~8（Redis 读；任一 RedisDown → REDIS_ERROR fail-closed）──────────
  try {
    if ((await rexists(kLock(platform, account_id))) > 0) return R('LOCKED', 'locked', 200);                       // 3
    const cur = parseInt0(await rget(kVer(platform, account_id)));                                                 // 4（nil→0）
    if (+p.ver !== cur) return R('REVOKED', 'revoked', 200);
    const sRaw = await rget(kSession(platform, account_id, p.jti));                                                // 5
    if (sRaw == null) return R('EXPIRED', 'expired', 200);
    let s; try { s = JSON.parse(sRaw); } catch { return R('EXPIRED', 'session-mismatch', 200); }
    if (s.status === 'logout') return R('LOGOUT', 'logout', 200);
    if (s.status !== 'active') return R('EXPIRED', 'unknown-status', 200);                                         // 未知状态=保守拒绝
    if (String(s.platform) !== String(platform) || String(s.account_id) !== String(account_id) || String(s.jti) !== String(p.jti)) return R('EXPIRED', 'session-mismatch', 200); // 6
    if (!(+s.expires_at > now)) return R('EXPIRED', 'expired', 200);
    if (await policyOf(platform) === 'single') {                                                                   // 7
      const act = await rget(kActive(platform, account_id));
      if (act == null || String(act) !== String(p.jti)) return R('KICKED', 'kicked', 200);
    }
    // ── step9（2026-11-19 作者令「换挡必须重检平台账号」）：当前所选档配置的平台账号集合
    //    vs 登录时所选档写进会话的账号集合——不一致 → 红 account-changed（点登录换登后回绿）。
    //    档未配置账号（expectAccounts 空）→ 无法比对，不误红；老会话缺 login_accounts → 保守红，重登即补记。
    if (Array.isArray(expectAccounts) && expectAccounts.length) {
      if (!Array.isArray(s.login_accounts) || normSet(s.login_accounts) !== normSet(expectAccounts)) {
        return R('EXPIRED', 'account-changed', 200);
      }
    }
    // step9b 档指纹（2026-11-19 作者令·第一层闭环）：账号集合相同但密码改过 → 指纹不同即红 tier-changed；
    //   旧票缺指纹 → 只按 step9 账号比对兜底（不因缺指纹额外加严），下次登录自动补记指纹。
    if (expectFp && s.tier_fp && String(s.tier_fp) !== String(expectFp)) {
      return R('EXPIRED', 'tier-changed', 200);
    }
    // step10 读回执比对（第二层）：面板登录回执里的**实际登录账号**必须全部落在档期望集合内；
    //   回执没有账号信息 / 档无基准 → 跳过（禁猜、不误红）；命中集合外账号 → receipt-mismatch（换登即修复）
    if (Array.isArray(expectAccounts) && expectAccounts.length && Array.isArray(receiptAccounts) && receiptAccounts.length) {
      const want = new Set(expectAccounts.map(x => String(x || '').trim()).filter(Boolean));
      const bad = receiptAccounts.map(x => String(x || '').trim()).filter(Boolean).filter(a => !want.has(a));
      if (bad.length) return R('EXPIRED', 'receipt-mismatch', 200);
    }
    if (now - (+s.last_seen || 0) > 60) {                                                                          // 8：惰性续期（节流，尽力而为）
      try { await rsetex(kSession(platform, account_id, p.jti), Math.max(1, +s.expires_at - now + 300), JSON.stringify({ ...s, last_seen: now })); } catch { /* 续期失败不改判 */ }
    }
    return VALID(+s.expires_at - now);
  } catch (e) {
    console.error(`[l1-auth] check-fail ${platform}/${account_id}: ${String((e && e.message) || e)}`);
    return redisErr();
  }
}
