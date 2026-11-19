#!/usr/bin/env node
// runner/sw-keepalive.mjs —— 边锋（nds.sweetystory.com）登录态心跳保活（P2，2026-11-05 作者令「走p2心跳落码」）
//
// 背景（2026-11-03~04 深挖实证）：
//   ① 边锋唯一 JWT 出口 = POST /auth/login + 阿里云滑块（服务端真校验），跑手禁自动填登 → 无登录态跑 L1 的唯一活路=保住既有会话
//   ② JWT exp≈30 天是幌子，命门在服务端会话表：cache token 空闲 ≤37min 即 401；store token 每 5min 心跳连打 20 轮（95min）全 200
//      → 会话是**滑动续期**（活动即续命），纯 HTTP 打 profile 即可保活（心跳已实证，非推测）
//   ③ 跨 IP 复用已实证（D 机 token 走 Mac 出口打 profile 200）→ JWT 不绑 IP，心跳在哪跑都行
//
// 职责（零业务写入，只读 GET）：
//   每 INTERVAL 读 runner/tmp/sw-auth.json（sw-api 落的缓存，0600）→ GET /account/profile 续会话
//   —— 不重登、不改缓存文件、不碰浏览器、不碰网关；token 值禁打印（探针同款纪律）
//   会话已死（401）时大声告警并继续轮询：作者人工重登 + 跑一次 sw-api 刷新缓存后，本进程自动接管续命
//
// 用法：
//   node runner/sw-keepalive.mjs --once              # 单发探测（测试用）：200=活 exit 0 / 401=死 exit 1 / 无缓存·网络错 exit 2
//   node runner/sw-keepalive.mjs                     # 守护循环（缺省 30s 一跳）
//   node runner/sw-keepalive.mjs --interval-sec 60   # 自定义间隔（秒）
//   node runner/sw-keepalive.mjs --interval-min 5    # 自定义间隔（分钟，兼容旧口径）
//   后台常驻：setsid node runner/sw-keepalive.mjs >> runner/tmp/sw-keepalive.log 2>&1 < /dev/null &
//
// 间隔依据（2026-11-07 实测定案，探针 runner/tmp/sw-observe-probe.mjs）：
//   ⚠️ **「TTL=600s 滑动续期」是高估，已被 11-07 推翻** —— 11-05 那次 42min 存活是 30s 密采**持续续期**续出来的，
//      不是 TTL 本身有 10min。同一会话换 3min 间隔即 9min23s 亡（登录#1：07:32:15 登录 → 07:38:38 末次 200 → 07:41:38 401）。
//   11-07 双测收敛 TTL ∈ (30s, 180s)：
//      ① 30s 密采（登录#2）：20 跳全 200、609s 未死、PAGE-KICKED=false → 30s 间隔续得住
//      ② 3min 间隔（登录#1）：第 3 跳即 401，存活仅 9min23s → 3min 间隔必死
//      ③ 静默对照（登录#2 后无请求）：17min25s 后 401 → 无请求必死，印证「活动即续命」
//   → 缺省 30s（=观测实测有效值，且 < TTL 下界）：必续得住；代价=每 30s 一次只读 GET，可忽略。
//   排除项：cookie（页面 hasCookie=false）、Bearer 前缀（已归一）、token 来源（磁盘最新=页面内存那枚，已同源）。

import { loadBestToken } from './sw-disk-token.mjs';

const BASE = 'https://nds.sweetystory.com';
const AUTH_FILE = new URL('./tmp/sw-auth.json', import.meta.url);
const ONCE = process.argv.includes('--once');
// 测试用：--profile <dir> 指定 profile 目录（缺省=仓库根 .sweety-profile）
const PROFILE_DIR = (() => {
  const i = process.argv.indexOf('--profile');
  return i >= 0 ? process.argv[i + 1] : undefined;
})();
// 心跳间隔（2026-11-07 改：3min → **30s**）
//   实测 TTL ∈ (30s,180s)：30s 密采能持续续期（609s 未死），3min 间隔必死（登录后 9min23s 亡）。
//   「TTL=600s 滑动续期」是高估 —— 11-05 的 42min 存活是 30s 密采续出来的，非 TTL 本身够长。
//   故取 30s（观测实测有效值）：TTL 下界之上、必续得住；代价=每 30s 一次只读 GET，可忽略。
const INTERVAL_SEC = (() => {
  const iS = process.argv.indexOf('--interval-sec');
  const iM = process.argv.indexOf('--interval-min');
  const v = iS >= 0 ? Number(process.argv[iS + 1])
    : iM >= 0 ? Number(process.argv[iM + 1]) * 60
      : Number(process.env.SW_KEEPALIVE_INTERVAL_SEC || 30);
  return Number.isFinite(v) && v >= 1 ? v : 30;
})();
const NET_RETRY_MS = 15000; // 网络错误（status=0）15s 补跳：单次失败也远小于 TTL

const log = s => console.log(`[${new Date().toISOString()}] ${s}`);

// ⚠️ 2026-11-07 改：token 来源从「只读 sw-auth.json 缓存」改为**优先读磁盘最新**，缓存降为兜底。
//   根因（详见 memories/边锋平台.md 2026-11-07 节）：页面每 3~8min 换一枚新 token 落 localStorage，
//   服务端只认最新、旧的随即作废；sw-auth.json 只在人工登录后刷一次 → 永远滞后 → 拿旧 token 打必 401。
//   旧口径「TTL 不到 600s」是表象，真因是 token 被替换。磁盘按 exp 取最大即得页面当前活 token。
//   红线不变：不自动重登、不碰浏览器、token 值禁打印，只回 sha8/exp/src。
function loadToken() { // 只回 token，禁打印其值
  const t = loadBestToken({ cachePath: AUTH_FILE.pathname, profileDir: PROFILE_DIR });
  if (!t.token) return { err: t.err || 'no-token' };
  return {
    token: t.token,
    src: t.src,               // 'disk' | 'cache' —— 日志用它标明走哪条路
    sha8: t.sha8,
    expIso: t.expIso,
    candidates: t.candidates,
    capturedAt: t.src === 'cache' ? (t.capturedAgeMin ?? 0) : 0,
  };
}

async function ping(token) { // 纯只读 GET，30s 超时（对齐 sw-api api() 口径）
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
  try {
    // ⚠️ 2026-11-07 修：`Bearer ` 前缀归一。
    //   缓存 sw-auth.json 里存的是 `Bearer eyJ…`（带前缀），磁盘 accessToken 是裸 JWT。
    //   服务端只认带前缀的（裸 token 恒 401）→ 两条来源必须在这里归一，否则走磁盘路必假阴性。
    //   此前闭环实证：裸=401、Bearer=200（同一个 token）。
    const auth = /^Bearer\s/i.test(token) ? token : 'Bearer ' + token;
    const r = await fetch(BASE + '/api/distribution/v1/account/profile', {
      method: 'GET', signal: ctl.signal,
      headers: { Authorization: auth, Accept: 'application/json' },
    });
    return { status: r.status };
  } catch (e) { return { status: 0, err: String(e && e.message || e) }; }
  finally { clearTimeout(to); }
}

function verdict(status) {
  if (status === 200) return 'ok';
  if (status === 401) return 'DEAD';   // 服务端会话已死 → 需作者人工重登后跑一次 sw-api 刷缓存
  return 'abnormal';
}

async function once() {
  const t = loadToken();
  if (t.err) { log(`once ${t.err} → 无法探测（先跑一次 sw-api 落缓存）`); process.exit(2); }
  const r = await ping(t.token);
  const v = verdict(r.status);
  const srcInfo = t.src === 'disk'
    ? `src=disk exp=${t.expIso || '?'} candidates=${t.candidates}`
    : `src=cache ageMin=${t.capturedAt}min`;
  log(`once status=${r.status} verdict=${v} ${srcInfo}${r.err ? ' err=' + r.err : ''}`);
  if (v === 'ok') process.exit(0);
  if (v === 'DEAD') { log('once 会话已死（401）→ 必须作者人工重登（9233 有头开窗，跑手禁自动填登），重登后跑一次 sw-api 刷新缓存'); process.exit(1); }
  process.exit(2);
}

async function loop() {
  log(`sw-keepalive start mode=loop interval=${INTERVAL_SEC}s netRetry=${NET_RETRY_MS / 1000}s auth=${AUTH_FILE.pathname}（token 来源=磁盘最新优先/缓存兜底；token 禁打印；零业务写入，只读 GET profile）`);
  let deadLogged = false;
  for (;;) {
    let nextDelay = INTERVAL_SEC * 1000;
    const t = loadToken();
    if (t.err) {
      log(`心跳跳过 ${t.err}（等待 sw-api 落缓存后自动接管）`);
    } else {
      const r = await ping(t.token);
      const v = verdict(r.status);
      const srcInfo = t.src === 'disk'
        ? `src=disk exp=${t.expIso || '?'} candidates=${t.candidates}`
        : `src=cache ageMin=${t.capturedAt}min`;
      if (v === 'ok') {
        if (deadLogged) { log(`会话已恢复（页面换新 token 被磁盘读到）status=200 → 恢复正常续命`); deadLogged = false; }
        log(`心跳 ok status=200 ${srcInfo}`);
      } else if (v === 'DEAD') {
        if (!deadLogged) log(`⚠️ 会话已死 status=401 ${srcInfo} → 该枚服务端已作废（页面可能已停 code-login）；需作者人工重登（跑手禁自动重登）`);
        deadLogged = true;
      } else {
        log(`心跳异常 status=${r.status}${r.err ? ' err=' + r.err : ''}（${r.status === 0 ? NET_RETRY_MS / 1000 + 's 后补跳' : '下轮自愈'}）`);
        if (r.status === 0) nextDelay = NET_RETRY_MS; // 网络错误快补：距上次成功最多 30s+3min < 600s
      }
    }
    await new Promise(res => setTimeout(res, nextDelay));
  }
}

if (ONCE) await once();
else await loop();
