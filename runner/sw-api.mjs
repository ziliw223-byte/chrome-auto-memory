// runner/sw-api.mjs —— 边锋（sweetystory/nds，平台 UI 自称「掌心故事」）一阶段跑手 · 纯 API 主路
// 作者定名 2026-10-19「把掌心换成边锋，这个平台就叫边锋」：平台名/命名码 P 段=边锋；UI 自称「掌心故事」只是平台旧皮，不再作口径
// 作者令 2026-10-19「l1新加一个平台」「开无头，纯api法完成AB账号的任务（AB公用一个账号）」
//
// 用法: node runner/sw-api.mjs "书名"
// 开关: SW_TEST=1 零写入试跑（不 POST 创建，打印 payload 后 exit 0）
//       SW_PORT 覆盖端口（缺省 config-sweety.json 的 port=9233；**A/B 共用同端口同账号**，不走 B+40）
//       SW_GENDER=男 才翻男频；缺省固定女频
//
// ── 平台契约（接口取自前端 JS 包 + 实测抓包，非猜）──────────────────────────
//   鉴权: Authorization: Bearer <JWT>。**页面裸 fetch 不带此头**（axios 实例才带）
//        → 跑手用 CDP Network.enable 捕获真实请求头，token 脚本内持有、禁打印禁落盘
//   小程序 GET  /api/distribution/v1/miniprogram            → items[{id,name}]（紫藤故事会=59 卓雅故事汇=87）
//   搜书   POST /api/distribution/v1/book/list              → {books:[…],total}   ⚠️ 数组键是 books
//        body {page,pageSize,**miniProgramId**(大写P),keyword}  ⚠️ 与创建接口大小写不一致
//   详情   GET  /api/distribution/v1/book/detail/<bookId>   → {book:{totalWords},chapterList:[{freeWords,bookPaidPointList}]}
//   充值模板 POST /api/distribution/v1/ad/payment_template/list  body {page:'1',pageSize:'9999'} → items[{id,templateName}]
//   回传模板 POST /api/distribution/v1/ad/callback_template/list body {page:1,pageSize:9999,callbackType:2} → items[{id,templateName}]
//   创建   POST /api/distribution/v1/ad/link                （LinkCreateDrawer Oe() 逐字段复刻）
//   回查   GET  /api/distribution/v1/ad/link?linkType=iap&page=1&pageSize=50 → items[{linkName,launchPage,launchParam,bookName}]
//
// ── A/B 分工（同一登录账号 yifen6298，只差 充值模板/链接名前缀）────────────
//   A = 紫藤故事会(59) · 充值 抖大A-wzl(1245,标1)/抖大B-wzl(1246,标2) · 回传 ROI(585) · 链接名 抖小-汪自立-书名（2026-11-02 渠道名前缀改版）
//   B = 紫藤故事会(59) · 充值 抖小-xzl(1247) · 回传 ROI(585) · 链接名 抖小-向子龙-书名（同日改版，原一类 微小-向子龙 作废）
//     2026-11-02 作者表（B侧二轮「B侧L1全部更换以这个为准」）：B 常规=紫藤故事会／ROI(585)／抖小-xzl(1247)
//     ——推翻 2026-10-28「B常规=卓雅故事汇·卡50%W·小额W」；同日晚 A侧三轮（作者卡「改成这一套」，只改 A）：
//     A 常规=紫藤故事会／ROI(585)／充值按标号两档 标1=抖大A-wzl(1245)·标2=抖大B-wzl(1246)（同七猫A 1102 口径；
//     10-28 A「卓雅·大额W(324)·卡50%W(88)」作废；本跑手 l1Recharge 恒取标1 → 实际落 1245）
//     真源=runner/l1-params.json（本跑手 WANT_* 优先读它，下方常量仅为缺文件兜底）；NB 链充值仍 zl-超超小未动，
//     NB 小程序/回传按 l1-params「未单列即继承 std」= 紫藤故事会／ROI
//   ⚠️ 一类 B 的 E 段 2026-11-02 渠道名前缀改版后=**抖小**（缺省值）；二类 B 才是「微小」→ account.mjs EDAN_B_OVERRIDE.sweetystory
//
// 退出码: 0 成功；2 连接/页面异常；3 未登录；4 模板未命中/payload 非法；5 内容库无此书；6 创建接口失败
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { isB, isC, holder, chanName, nc, portOf, acc, l1NbTplOf, assertDNotRunning } from './account.mjs';
import { l1Callback, l1Recharge, l1Miniapp } from './l1-params.mjs'; // 2026-11-02 三参数真源
assertDNotRunning('sw-api'); // D 未回填 → exit 4（禁用 A 的 WANT_PAY_TPL/WANT_CB_TPL 跑 D）
import { ncBook } from './nc.mjs';
import { l1ShouldReuse, l1DupTsMs } from './l1dup.mjs'; // 2026-11-02 作者令·L1 30min 统一防重窗
import { acquirePageLock, releasePageLock } from './page-lock.mjs'; // 2026-11-09 多路并行·回落锁（页内通道互斥）

const CFG_FILE = 'config-sweety.json';
// 2026-10-23 三账号 C：边锋 C 端口=A+80=9313（account.mjs portOf(9233)）；A/B 仍读 config-sweety.json port（共享 9233，SHARED_PORTS 口径零变化）
const PORT = process.env.SW_PORT || String(acc() === 'C' ? portOf(9233) : (() => { try { return JSON.parse(fs.readFileSync(new URL('./' + CFG_FILE, import.meta.url))).port || 9233; } catch { return 9233; } })());
const BASE = 'https://nds.sweetystory.com';
const NO_SUBMIT = process.env.SW_TEST === '1';
const LIST_TPL = process.env.SW_LIST_TPL === '1'; // 2026-10-24 只读枚举档（作者令「自己去探针」）：书名可省
const LOGIN_PROBE = process.env.SW_LOGIN_PROBE === '1'; // 2026-11-03 A/B 双机掉登 RCA 判定探针（只读档，同 SW_LIST_TPL 先例）：不搜书不 POST 不建链
const FETCH_MODE = (process.env.SW_FETCH || 'auto').toLowerCase(); // 2026-11-06 RCA 三轮·作者令「c1+c2」：auto=C1 页内执行+失败回落 C2 浏览器头；node=仅 C2；raw=旧三头裸 fetch（对拍逃生）
const BOOK = process.argv[2] || (LIST_TPL ? '(枚举档)' : LOGIN_PROBE ? '(探针档)' : '');
if (!BOOK) { console.error('用法: node runner/sw-api.mjs "书名"（或 SW_LIST_TPL=1 只读枚举充值/回传候选表；SW_LOGIN_PROBE=1 只读登录判定探针）'); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
let PAGE_INFO = null; // 2026-11-06 C1+C2：connect 时取页面 navigator 真值（C2 浏览器头来源）
async function connect(soft) { // soft=true：CDP 不可达/无页时返回 null 不 exit（C1 回落 C2 用；缺省旧行为一字不变）
  let pages = [];
  try { pages = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page' && (x.url || '').includes('sweetystory')); }
  catch (e) { if (soft) return null; console.error(`端口 ${PORT} CDP 不可达（${String(e && e.message || e)}）→ 先跑 ensure-port.mjs ${PORT}`); process.exit(2); }
  if (!pages.length) {
    if (soft) return null; // C1 回落档不自动开页（开页属额外副作用）；正式抓 token 路仍走下方自动开页
    console.error(`端口 ${PORT} 无边锋页面 → 自动开页`);
    try { await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(BASE + '/works')}`, { method: 'PUT' }); } catch {}
    for (let i = 0; i < 25 && !pages.length; i++) {
      await sleep(700);
      try { pages = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page' && (x.url || '').includes('sweetystory')); } catch {}
    }
  }
  if (!pages.length) { if (soft) return null; console.error(`端口 ${PORT} 无边锋页面（自动开页后仍无），停问作者`); process.exit(2); }
  ws = new WebSocket(pages[pages.length - 1].webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await send('Page.enable');
  try { PAGE_INFO = JSON.parse(await ev(`JSON.stringify({ua:navigator.userAgent,platform:(navigator.userAgentData&&navigator.userAgentData.platform)||'',mobile:!!(navigator.userAgentData&&navigator.userAgentData.mobile)})`)); } catch {}
}
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 240)); return r.result?.result?.value; };

// ── token：CDP 捕获真实请求头（脚本内持有；禁打印/禁写盘）────────────────────
let TOKEN = null;
// 2026-11-03 RCA 探针档两参（默认值=旧行为逐字节不变）：
//   navUrl=覆盖导航目标（缺省 BASE+'/works'，正式路零变化）；soft=两轮皆空不 exit、返回 null 交调用方裁决
async function grabToken(navUrl, soft) {
  // 2026-11-09 多路并行·回落锁：token 捕获=导航级动作（location.href 触发鉴权请求），只准一个进程占用该口页面
  if (!(await acquirePageLock(`sw-${PORT}`))) {
    if (soft) { console.error('[probe] token 捕获互斥锁等待超时（soft 档不退出）'); return null; }
    console.error('token 捕获互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2);
  }
  try {
  await send('Network.enable');
  const seen = new Promise(res => {
    const h = e => { const m = JSON.parse(e.data); if (m.method === 'Network.requestWillBeSent') { const a = m.params.request.headers.Authorization; if (a) { ws.removeEventListener('message', h); res(a); } } };
    ws.addEventListener('message', h);
  });
  // 导航触发一次鉴权请求（profile/miniprogram 都带 Authorization）
  // 2026-10-27 修（batch-20261027-1625 t10/t11 双本 exit2「20s 内未捕获 Authorization」实锤）：
  //   执行机→边锋站点慢链路（同日 jz open.duanju.com connect 实测 11~20s 级），SPA bundle 下载+执行后
  //   才会发出带 Authorization 的 axios 请求，20s 单轮窗不够 → 捕获窗放大到 SW_TOKEN_TIMEOUT（缺省 60s）
  //   ＋首轮未捕获自动再触发一轮导航重捕（同七猫 2026-10-26 根治①模式），两轮皆空才 exit 2。
  const WIN = +(process.env.SW_TOKEN_TIMEOUT || 60000);
  for (let round = 1; round <= 2 && !TOKEN; round++) {
    await ev(`location.href=${JSON.stringify(navUrl || BASE + '/works')}`).catch(() => {});
    const to = new Promise(res => setTimeout(() => res(null), WIN));
    TOKEN = await Promise.race([seen, to]);
    if (!TOKEN) console.error(`[token] 第 ${round} 轮 ${WIN / 1000}s 未捕获 Authorization → ${round < 2 ? '再触发一轮导航重捕' : '两轮皆空'}`);
  }
  if (!TOKEN) {
    let diag = '';
    try { diag = String(await ev('JSON.stringify({href:location.href,title:document.title})')); } catch (e) { diag = '（取页面状态失败: ' + String(e && e.message || e).slice(0, 120) + '）'; }
    const atLogin = /login/i.test(diag);
    if (soft) { console.error(`[probe] 两轮共 ${WIN * 2 / 1000}s 未捕获 Authorization（soft 档不退出）页面状态=${diag}`); return null; }
    console.error(`两轮共 ${WIN * 2 / 1000}s 内未捕获 Authorization（页面未加载或登录态异常）页面状态=${diag} → ${atLogin ? '页面停在登录页=登录态失效，需作者人工登录（登录救援：ENSURE_FORM=headed 开有头 9233，跑手禁自动填登）' : '停问作者'}`);
    process.exit(atLogin ? 3 : 2);   // 2026-10-27：停在登录页=未登录（exit 3 对齐文档退出码），其余仍 exit 2
  }
  console.error(`token 捕获成功（len=${TOKEN.length}）`);
  return TOKEN;
  } finally { releasePageLock(`sw-${PORT}`); }
}

// ── C1 页内执行（2026-11-06 RCA 三轮·作者令「c1+c2」）────────────────────────
// 根因证据：12/12 会话猝死前 ≤60min 均有跑书活动（11/12 有 sw-api 缓存写入），死亡=服务端主动
//   销毁（上一跳 200、下一跳 401、body 中性、exp 30 天未到期）→ 头号触发源=node undici 裸 fetch
//   打业务端点（无浏览器头/TLS 非 Chrome）。C1=请求改在页内发（CDP Runtime.evaluate 复用页面
//   UA/TLS/sec-fetch/cookie 全真指纹）；C2=CDP 不可用时 node fetch 补浏览器头族回落。
//   SW_FETCH=node 只走 C2；SW_FETCH=raw 回旧三头裸 fetch（对拍逃生）。
//   幂等纪律不变：POST /ad/link 只发一次——C1 已派发而失败**绝不**经 C2 重发（防重复建链）。
function c2Headers(method) {
  const ua = (PAGE_INFO && PAGE_INFO.ua) || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
  const h = { Authorization: TOKEN, 'Content-Type': 'application/json', Accept: 'application/json',
    'User-Agent': ua, 'Accept-Language': 'zh-CN,zh;q=0.9' };
  if (method !== 'GET') h['Origin'] = BASE; // Chrome 同源 POST 带 Origin、GET 不带
  h['Referer'] = BASE + '/works';
  const v = (/Chrome\/(\d+)/.exec(ua) || [])[1] || '156';
  h['sec-ch-ua'] = `"Chromium";v="${v}", "Google Chrome";v="${v}", "Not?A_Brand";v="24"`;
  h['sec-ch-ua-mobile'] = '?0';
  h['sec-ch-ua-platform'] = JSON.stringify((PAGE_INFO && PAGE_INFO.platform) || 'Linux');
  h['sec-fetch-mode'] = 'cors'; h['sec-fetch-site'] = 'same-origin'; h['sec-fetch-dest'] = 'empty';
  return h;
}
// 页内 fetch：sent=false=确定未派出（可安全回落 C2）；sent=true+status=HTTP 码=已回包；
// sent=true+status=0=已派发但失败/未知（禁对创建重发；读请求可回落 C2 补一次）
async function pageFetch(method, path, body) {
  if (!ws) { try { await connect(true); } catch { ws = null; } if (!ws) return { sent: false, err: 'cdp-unavailable' }; }
  const expr = `(async () => {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch(${JSON.stringify(BASE + path)}, { method: ${JSON.stringify(method)},
        headers: { Authorization: ${JSON.stringify(TOKEN)}, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: ${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}, signal: ctl.signal });
      const text = await r.text();
      return JSON.stringify({ status: r.status, text });
    } catch (e) { return JSON.stringify({ status: 0, err: String((e && e.message) || e) }); }
    finally { clearTimeout(to); }
  })()`;
  let out;
  try {
    let to; const limit = new Promise((_, rej) => { to = setTimeout(() => rej(new Error('ev-timeout 35s')), 35000); });
    try { out = await Promise.race([ev(expr), limit]); } finally { clearTimeout(to); }
  } catch (e) { return { sent: true, status: 0, err: 'ev:' + String((e && e.message) || e).slice(0, 160) }; }
  let o; try { o = JSON.parse(String(out)); } catch { return { sent: true, status: 0, err: 'bad-out' }; }
  if (!o || typeof o.status !== 'number') return { sent: true, status: 0, err: 'bad-out' };
  if (o.status === 0) return { sent: true, status: 0, err: String(o.err || 'page-fetch-fail').slice(0, 160) };
  let json = null; try { json = JSON.parse(o.text); } catch {}
  return { sent: true, status: o.status, json, raw: json ? null : String(o.text || '').slice(0, 300) };
}

// ── node 侧 fetch（带 token；与 axios 同源等价）────────────────────────────
// 2026-10-27 网络自愈（作者令「失败自己找问题」；照 clFetch 先例「网络级瞬时错误自愈 ≤2 次」）：
//   批跑实测 8 连 7 挂 UND_ERR_CONNECT_TIMEOUT（机器1→nds 线路/负载分钟级抖动：失败时刻总伴随
//   preflight Chrome 冷启或 L4 池负载；同机手跑 21 连 0 挂、无代理、AAAA 无记录、带头复刻亦全通
//   ——环境无差异，纯时段性网络抖）。对策=**幂等 GET** 2s 间隔自愈重试 ≤2 次；
//   POST /ad/link 维持「只发一次绝不重试」（sw 幂等纪律：重试=重复建链，红线不破）。
// 2026-11-06 C1+C2：缺省先走页内执行（pageFetch）；CDP 不可用/页内失败按下方规则回落本函数。
async function api(method, path, body) {
  const isCreate = /\/ad\/link$/.test(path);
  // 2026-10-27 根治三修：重试判据从 method=GET 改「排除创建」——模板/小程序/搜书等**只读查询在 HTTP 层也是 POST**
  //   （枚举档实测 POST /ad/payment_template/list 挂 UND_ERR_CONNECT_TIMEOUT 无自愈裸奔）；
  //   唯一禁重试的=创建 `POST /ad/link`（sw 幂等纪律：POST 只发一次，重试=重复建链）。回查 GET 带 query 不受 `$` 影响。
  const tries = (method === 'GET' || !isCreate) ? 4 : 1;
  const BACKOFF = [4000, 8000, 15000]; // 2026-10-27 根治二修：退避 2s→4/8/15s——复刻实测 Chrome 冷启负载高峰
  //   持续 20~40s（fetch connect max 10578ms 撞穿 undici 10s 线），2s 间隔重试=在高峰里连环撞死；40s 窗口覆盖之。
  //   依据=受控对照：安静 20/20（avg 146ms）vs 负载 19/20（max 10578ms）——重试晚于高峰即可成。
  let lastErr = null;
  for (let att = 1; att <= tries; att++) {
    // ── C1 页内执行（auto 档；node/raw 档跳过）──────────────────────────
    if (FETCH_MODE === 'auto') {
      const p = await pageFetch(method, path, body);
      if (p.sent && p.status) return { status: p.status, json: p.json, raw: p.raw };
      if (p.sent && !p.status) { // 已派发但失败/未知
        if (isCreate) { console.error(`请求异常 ${method} ${path}: ${p.err}（创建请求已派发，禁重发防重复建链）`); process.exit(2); }
        console.error(`C1 页内请求异常(第${att}次) ${method} ${path}: ${p.err} → 回落 C2${att < tries ? '' : '（末次）'}`);
        // 读请求：同轮直接落 C2 补一次（页内已派发失败，读重发无副作用）
      } else {
        // sent=false（CDP 不可用）→ 直接落 C2，不计页内异常
      }
    }
    // ── C2 node fetch（auto 回落 / node 档；raw 档=旧三头裸 fetch）────────
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
    let r;
    try {
      r = await fetch(BASE + path, {
        method, signal: ctl.signal,
        headers: FETCH_MODE === 'raw'
          ? { Authorization: TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' }
          : c2Headers(method),
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      clearTimeout(to);
      lastErr = e;
      const c = (e && e.cause) || {}; const cc = c.cause || {};
      const det = `cause=${c.code || cc.code || '?'} ${c.message || cc.message || ''} ${c.address ? `addr=${c.address}:${c.port || ''}` : ''}`;
      if (att < tries) { const wait = BACKOFF[att - 1] || 15000; console.error(`请求异常(第${att}次) ${method} ${path}: ${e && e.message || e} | ${det} → ${wait / 1000}s 后 GET 自愈重试`); await sleep(wait); continue; }
      console.error(`请求异常 ${method} ${path}: ${e && e.message || e} | ${det}${tries > 1 ? `（GET 已自愈重试 ${tries - 1} 次仍失败）` : ''}`);
      process.exit(2);
    }
    clearTimeout(to);
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, raw: json ? null : text.slice(0, 300) };
  }
  process.exit(2); // 不可达（循环内已 exit）；防 lastErr 未用告警
}

// 2026-10-23 改造：connect/grabToken 改懒加载——缓存命中时全程不碰浏览器（纯 HTTP）
// await connect(); await grabToken();  // ← 移入下方鉴权段按需执行

console.error('[stage] login');
// ── 1. 登录判定（401=失效 → exit 3 人工）────────────────────────────────
// 2026-10-23 作者令「开工」改造：鉴权缓存优先
//   策略=批启动时优先用缓存 token 纯 HTTP 验证；401/缺失才回 CDP 现场抓（几秒）；抓到即刷缓存
//   缓存文件 tmp/sw-auth.json（0600，探针同款纪律：token 值禁打印禁入文档）
// 2026-11-01 二改（作者令「登录态时间太短…多角度抓tokenid 争取纯fetch」；取证=runner/tmp/sw-token-angles-probe.mjs）：
//   ① token=JWT，claims 仅 exp/iss/jti/sub，**exp≈30 天**、jti 固定**非滑动续期**（同页二次抓取逐字节相同）
//   ② 纯 fetch 立即可用；**完全空闲 30min 后同一 token 仍 200**、15min 连续采样全 200
//      → 老口径「服务端会话短命≈20min」**被实测推翻**（该口径仍在 gateway.mjs RESIDENT 注释与记忆文档，本次只改跑手段）
//   ③ 多角度抓取实测：localStorage `core-access`=Vben encrypted-string 加密拿不到明文、sessionStorage 无 token、
//      cookie 仅 `_c_WBKFRo` 非 JWT → **唯一可用角度仍是 CDP Network 抓 Authorization**；抓到后纯 fetch 复用已可行
//   ④ 缓存寿命旧口径写死 25min → 隔 25min 必回浏览器重抓，把 SPA 渲染/慢链路风险全暴露
//      （10-27「20s 内未捕获 Authorization」事故源头）→ **改按 JWT exp 提前 5min 失效**（解不出 exp 才回落 25min）
//   ⑤ 僵尸 token 自愈：实证 CDP 能抓到 len=220 的 token 而纯 fetch 立即 401、页面仍停应用内不跳登录页
//      =服务端会话已死而前端不知情、页面里躺着僵尸 token → 抓后 401 自动重导航重抓一次（同值即判死不再空转）
const AUTH_FILE = new URL(`./tmp/sw-auth${process.env.L1_PROBE_SESSION ? '-probe-' + process.env.L1_PROBE_SESSION : ''}.json`, import.meta.url);
function jwtExpMs(t) { // 解 JWT exp（毫秒）；解不出返回 null（回落旧 25min 判龄）
  try { const p = String(t).replace(/^Bearer\s+/i, '').split('.')[1]; const j = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); return j.exp ? j.exp * 1000 : null; } catch { return null; }
}
function loadCachedToken() {
  try {
    const { token, capturedAt } = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (!token) return null;
    const exp = jwtExpMs(token);
    if (exp) return Date.now() < exp - 5 * 60000 ? token : null;    // 2026-11-01：按 exp 提前 5min（实测 exp≈30天）
    return Date.now() - capturedAt < 25 * 60000 ? token : null;     // exp 解不出才回落旧口径
  } catch {}
  return null;
}
async function validateToken(t) {
  TOKEN = t;
  const r = await api('GET', '/api/distribution/v1/account/profile');
  return { ok: r.status === 200 && r.json && !!r.json.email, r };
}
function saveTokenCache(t) {
  try { fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); fs.writeFileSync(AUTH_FILE, JSON.stringify({ token: t, capturedAt: Date.now() }), { mode: 0o600 }); } catch {}
}

// ── 1.0 登录判定探针（2026-11-03 A/B 双机掉登 RCA；SW_LOGIN_PROBE=1 只读档）────────
//   零业务写入：不搜书、不 POST、不建链；只记 nds 请求 URL 序列（去 query、禁 header/cookie 值）。
//   E1 基线：不清存储导航 /works → 复现 401/停 code-login；
//   E2（仅 E1 未 200）：清 nds 域存储（Storage.clearDataForOrigin + Network.clearBrowserCookies）
//       → 导航根域 https://nds.sweetystory.com/ → 60s 抓 Authorization → GET /account/profile 复验；
//   E3（E2 仍败）：再清一次 → 导航 /works → 同法复验。
//   每步打印 `E? final=<url> profile=<status> 免登=<触发/未触发>`（免登=页面未停登录页、进了系统）；
//   任一 200 → saveTokenCache 回写 + exit 0；全败 → exit 3（退出码语义一字不动）。
if (LOGIN_PROBE) {
  console.error('[probe] SW_LOGIN_PROBE=1 只读登录判定探针（不搜书不 POST 不建链；只记请求 URL 序列）');
  await connect();
  await send('Network.enable');
  const seq = [];
  const rec = e => { try { const m = JSON.parse(e.data); if (m.method === 'Network.requestWillBeSent') { const u = String((m.params.request && m.params.request.url) || ''); if (u.startsWith(BASE)) seq.push((u.slice(BASE.length) || '/').split('?')[0]); } } catch {} };
  ws.addEventListener('message', rec);
  const pageState = async () => { try { return JSON.parse(await ev('JSON.stringify({href:location.href,title:document.title})')); } catch { return {}; } };
  const mianDeng = st => /login/i.test(String(st && st.href || '')) ? '未触发' : '触发';
  const clearNd = async () => {
    try { await send('Storage.clearDataForOrigin', { origin: BASE, storageTypes: 'all' }); console.error('[probe] 清 nds 域存储完成（Storage.clearDataForOrigin）'); } catch (e) { console.error('[probe] 清 nds 域存储失败: ' + String(e && e.message || e)); }
    try { await send('Network.clearBrowserCookies'); console.error('[probe] 清浏览器 cookies 完成（Network.clearBrowserCookies）'); } catch (e) { console.error('[probe] 清 cookies 失败: ' + String(e && e.message || e)); }
  };
  const verify = async () => { if (!TOKEN) return 'no-token'; try { const r = await api('GET', '/api/distribution/v1/account/profile'); return String(r.status); } catch (e) { return 'err:' + String(e && e.message || e).slice(0, 60); } };
  const done = tag => { const u = seq.slice(-8); console.error(`[probe] ${tag} 请求URL序列(末${u.length}条)=${u.join(' → ') || '（无）'}`); };
  const finish = (code, why) => { console.error(`[probe] 结论: ${why}`); process.stdout.write('', () => process.exit(code)); };

  // E1 基线：不清存储导航 /works
  TOKEN = null;
  await grabToken(BASE + '/works', true);            // soft 档：两轮皆空不 exit
  const e1 = await pageState(); const e1p = await verify();
  console.error(`E1 final=${e1.href || '?'} profile=${e1p} 免登=${mianDeng(e1)}`); done('E1');
  if (e1p.startsWith('200')) { saveTokenCache(TOKEN); finish(0, 'E1 即 200（登录态存活，无需清存储）→ 缓存已回写'); }

  // E2 主实验：仅当 E1 未 200 → 清 nds 域存储 → 导航根域 → 复验
  await clearNd();
  TOKEN = null;
  await grabToken(BASE + '/', true);
  const e2 = await pageState(); const e2p = await verify();
  console.error(`E2 final=${e2.href || '?'} profile=${e2p} 免登=${mianDeng(e2)}`); done('E2');
  if (e2p.startsWith('200')) { saveTokenCache(TOKEN); finish(0, 'E2 可自愈：清存储后根域免登进系统、profile 200 → 缓存已回写'); }

  // E3：再清一次 → 导航 /works → 同法复验
  await clearNd();
  TOKEN = null;
  await grabToken(BASE + '/works', true);
  const e3 = await pageState(); const e3p = await verify();
  console.error(`E3 final=${e3.href || '?'} profile=${e3p} 免登=${mianDeng(e3)}`); done('E3');
  if (e3p.startsWith('200')) { saveTokenCache(TOKEN); finish(0, 'E3 可自愈：清存储后 /works 免登进系统、profile 200 → 缓存已回写'); }
  finish(3, 'E1/E2/E3 全败（清存储后仍停 code-login = 免登真死）→ 需作者人工登录（ENSURE_FORM=headed 开有头 9233，跑手禁自动填登）');
}
{
  const freshToken = async () => { TOKEN = null; if (!ws) await connect(); await grabToken(); }; // 懒连接：仅缓存失效时才碰浏览器；清空 TOKEN 免 grabToken 短路
  const cached = loadCachedToken();
  if (cached) {
    const v = await validateToken(cached);
    if (v.ok) { console.error(`鉴权: 复用缓存 token（纯 HTTP，免浏览器）｜登录态 OK: ${v.r.json.email}`); }
    else { console.error(`缓存 token 已失效（status=${v.r.status}）→ 回 CDP 现场抓取`); await freshToken(); }
  } else {
    await freshToken(); // 无缓存（首跑/过期）→ CDP 现场抓
  }
  if (!TOKEN) { console.error('无可用 token'); process.exit(3); }
  let fin = await validateToken(TOKEN);
  // 2026-11-01 僵尸 token 自愈（实证：CDP 抓到 len=220 而纯 fetch 401，页面仍停应用内不跳登录页=前端不知情）
  //   服务端会话已死时页面里躺着僵尸 token → 重导航触发 SPA 重发鉴权请求，多数可重建会话；同值=无新会话可取即判死
  if (fin.r.status === 401 || (fin.r.json && fin.r.json.code === 401)) {
    const first = TOKEN;
    console.error('现场 token 401（疑似僵尸 token：服务端会话已死、页面未跳登录页）→ 3s 后重导航重抓一次');
    await sleep(3000);
    await freshToken();
    if (!TOKEN) { console.error('重抓未拿到 token（页面已停登录页）→ 需作者人工登录（登录救援：ENSURE_FORM=headed 开有头 9233，跑手禁自动填登）'); process.exit(3); }
    if (TOKEN === first) { console.error('重抓到同一枚 token（页面无新会话可取）→ 仍 401，需作者人工登录'); process.exit(3); }
    fin = await validateToken(TOKEN);
    console.error(`重抓后复验: status=${fin.r.status}`);
    if (fin.r.status === 401 || (fin.r.json && fin.r.json.code === 401)) { console.error('重抓后仍 401（服务端会话真失效），需作者人工登录'); process.exit(3); }
  }
  if (!fin.ok) { console.error(`profile 异常 status=${fin.r.status} raw=${fin.r.raw || ''}`); process.exit(2); }
  saveTokenCache(TOKEN);
  if (!cached) console.error(`登录态 OK: ${fin.r.json.email} / ${fin.r.json.name} / 分销商=${fin.r.json.distributorName}（token 已缓存）`);
}

// ── 1.9 只读枚举档（2026-10-24，同 fq/qm/gaia/zh/yy/jz 先例）──────────────
//   SW_LIST_TPL=1 → 打「充值模板 / 回传模板」两张候选表后 exit 0；不搜书不建链零写入
if (LIST_TPL) {
  function candidateItems(response) {
    if (response.status === 401 || response.status === 403) throw Error('边锋登录已失效，请重新登录');
    if (response.status !== 200 || !Array.isArray(response.json?.items)) throw Error('边锋候选查询失败，请重新刷新');
    return response.json.items;
  }
  let items = [], items2 = [];
  if (process.env.SW_LIST_APP !== '1') {
    const r = await api('POST', '/api/distribution/v1/ad/payment_template/list', { page: '1', pageSize: '9999' });
    items = candidateItems(r);
    const r2 = await api('POST', '/api/distribution/v1/ad/callback_template/list', { page: 1, pageSize: 9999, callbackType: 2 });
    items2 = candidateItems(r2);
  }
  const r3 = await api('GET', '/api/distribution/v1/miniprogram'); // 2026-01-08 T3b-b：探针选型补小程序候选（仍只读）
  const items3 = candidateItems(r3);
  // 2026-11-16 作者令「回传和充值必须在指定的账号中探针」：当前登录身份（profile.email=登录账号同源键，纯 HTTP 只读）
  const vw = await validateToken(TOKEN);
  const who = vw && vw.ok && vw.r && vw.r.json ? String(vw.r.json.email || '') : '';
  console.log(JSON.stringify({ 充值模板: items.map(x => ({ 名: x.templateName, id: x.id })), 回传模板: items2.map(x => ({ 名: x.templateName, id: x.id })), 小程序: items3.map(x => ({ 名: x.name, id: x.id })), 登录身份: who }, null, 1));
  // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
  await new Promise(resolve => process.stdout.write('', resolve));
  process.exit(0);
}

// A/B 固定口径（作者令 2026-10-19 两条流程逐字段对齐）
// 2026-10-23 三账号 C（王伟，登录号 yifen8433）：小程序=卓雅故事汇（同名）／支付模板=微小(ID 371)／回传=卡50(ID 143)
// ── NB 链接线（2026-10-27 作者给定「ABNB 均为这一套」；1102 起小程序/回传随 std=紫藤／ROI）────────
//   充值真源=account.L1_NB_TPL 边锋键（2026-11-03 起 NB 按 id 钉选命中 1261 抖汐-xzl；std 仍按名——A/B 共用 yifen6298 同一模板列表，同名即同 ID，
//   区别于七猫/知乎 A/B 同名不同 ID 须钉 ID）；链接名/命名码 E 段由 chanName/edan 按 L1_CHAIN=nb
//   自动变「超超小-<主体>-<书名>」→ std/nb 两条链名不同、预检不互吞；回传 std/nb 恒同（现值 ROI·585）。
//   C/D 无 NB 键（L1_NB_TPL 只回填 A/B，acc() 取键天然 null）→ 停问禁回落（同 assertDNotRunning 思路）。
//   2026-11-02 作者表（B侧二轮）：B 常规=紫藤故事会／ROI(585)／抖小-xzl(1247)（10-28 卓雅·卡50%W·小额W 作废）。
//   2026-11-02 同日晚（A侧三轮·只改 A）：A 常规=紫藤故事会／ROI(585)／标1 抖大A-wzl(1245)·标2 抖大B-wzl(1246)。
const NB_CHAIN = process.env.L1_CHAIN === 'nb';
const NB_TPL = NB_CHAIN ? l1NbTplOf('边锋', acc()) : null;
if (NB_CHAIN && NB_TPL == null) { console.error(`边锋 NB 链未接线（账号 ${acc()} 无 L1_NB_TPL 键）→ 停问作者，禁回落常规充值`); process.exit(4); }
const WANT_MP_NAME = l1Miniapp('边锋', acc(), NB_CHAIN ? 'nb' : 'std') || '紫藤故事会'; // 2026-11-02 l1-params 优先；2026-11-08 C 新表=紫藤故事会（原卓雅故事汇作废）→ 回落全账号统一紫藤；2026-11-14 v3 补链参（nbid 档 env 防链不匹配 throw）
const WANT_PAY_TPL = NB_CHAIN ? NB_TPL : ((l1Recharge('边锋', acc(), 'std', 1) || {}).name || (isC() ? '微高-39.9' : (isB() ? '抖小-xzl' : '抖大A-wzl'))); // 2026-11-02 l1-params 优先（兜底：A=抖大A-wzl〔标1·1102A三轮〕、B=抖小-xzl、C=微高-39.9〔2026-11-08 平台实测 912，作者裁决以实测为准，原微小作废〕）
const WANT_CB_TPL = (l1Callback('边锋', acc(), NB_CHAIN ? 'nb' : 'std') || {}).name || (isC() ? '卡50' : 'ROI'); // 2026-11-03 NB 回传按链取（nb 单列 ROI 585·AB同值=与 std 同值零行为差）；2026-11-02 l1-params 优先（A/B 兜底=ROI·585〔A 1102A三轮起〕、C=卡50）
const LINK_NAME = chanName(BOOK, 'sweetystory'); // A=抖小-汪自立-书名 / B=抖小-向子龙-书名（2026-11-02 渠道名前缀改版；二类 B 才走 EDAN_B_OVERRIDE）
const PLAT = '边锋'; // 作者定名 2026-10-19：命名码 P 段用「边锋」（原「掌心」作废）
console.error('[stage] start');
console.error(`审题: 书名=${BOOK} 账号=${isB() ? 'B' : 'A'} 小程序=${WANT_MP_NAME} 充值模板=${WANT_PAY_TPL} 回传模板=${WANT_CB_TPL} 链接名=${LINK_NAME}${NO_SUBMIT ? '（零写入档 SW_TEST=1）' : ''}`);
console.error(`fetch: ${FETCH_MODE === 'auto' ? 'C1 页内执行（CDP Runtime.evaluate，失败回落 C2 浏览器头）' : FETCH_MODE === 'node' ? 'C2 node 浏览器头' : 'raw 旧三头裸 fetch（逃生档）'}`);

// ── 2. 小程序按名命中 ───────────────────────────────────────────────────
let MP = null;
{
  const r = await api('GET', '/api/distribution/v1/miniprogram');
  const items = (r.json && r.json.items) || [];
  MP = items.find(x => x.name === WANT_MP_NAME);
  if (!MP) { console.error(`小程序未命中: 要「${WANT_MP_NAME}」，候选=${items.map(x => `${x.id}:${x.name}`).join(' / ') || '空'}`); process.exit(4); }
  console.error(`小程序: ${MP.name} (id=${MP.id})`);
}

console.error('[stage] search');
// ── 3. 搜书（books[]；0 本 exit 5；多本取第一本并打印候选，同知乎口径）───────
let BOOKID = null, BOOKNAME = null;
{
  const r = await api('POST', '/api/distribution/v1/book/list', { page: 1, pageSize: 20, miniProgramId: String(MP.id), keyword: BOOK });
  if (r.status === 401) { console.error('搜书 401：登录态失效'); process.exit(3); }
  const books = (r.json && r.json.books) || [];
  const hit = books.filter(b => b.displayName === BOOK);
  const pool = hit.length ? hit : books;
  if (!pool.length) { console.error(`内容库无此书: 「${BOOK}」（小程序=${MP.name}）`); process.exit(5); }
  if (pool.length > 1) console.error(`同名书 ${pool.length} 本，按返回序取第一本；候选=${pool.map(b => `${b.bookId}:${b.displayName}`).join(' / ')}`);
  BOOKID = pool[0].bookId; BOOKNAME = pool[0].displayName;
  console.error(`搜书命中: ${BOOKNAME} (bookId=${BOOKID})`);
}

console.error('[stage] prep');
// ── 4. 详情 → 免费阅读字数（选「原书付费点」= freeType origin）──────────────
let FREEWORD = 0;
{
  const r = await api('GET', `/api/distribution/v1/book/detail/${BOOKID}`);
  const ch = (r.json && r.json.chapterList || [])[0] || {};
  FREEWORD = Number(ch.freeWords || 0);
  if (!FREEWORD) { console.error(`详情未取到 freeWords（bookId=${BOOKID}）`); process.exit(2); }
  const paid = ch.bookPaidPointList || [];
  console.error(`免费阅读字数=${FREEWORD}（原书付费点/系统自带）；编辑付费点候选 ${paid.length} 个`);
}

// ── 5. 模板按名命中（充值 + 回传 callbackType=2）────────────────────────
let PAY_TPL = null, CB_TPL = null;
{
  const r = await api('POST', '/api/distribution/v1/ad/payment_template/list', { page: '1', pageSize: '9999' });
  const items = (r.json && r.json.items) || [];
  // 2026-11-03 NB 充值改按 id 钉选（NB_TPL=l1NbTplOf 返回 id=1261 抖汐-xzl；原纯按名会把 id 当名字找→必 miss exit4）：
  //   先按 id 精确命中，miss 回落按名（std 链 WANT=模板名，id 比较恒 false → 行为零变化；id+名皆 miss 照旧 exit4 停问）
  PAY_TPL = items.find(x => String(x.id) === String(WANT_PAY_TPL)) || items.find(x => x.templateName === WANT_PAY_TPL);
  if (!PAY_TPL) { console.error(`充值模板未命中: 要「${WANT_PAY_TPL}」，候选=${items.map(x => `${x.id}:${x.templateName}`).join(' / ')}`); process.exit(4); }
  const r2 = await api('POST', '/api/distribution/v1/ad/callback_template/list', { page: 1, pageSize: 9999, callbackType: 2 });
  const items2 = (r2.json && r2.json.items) || [];
  CB_TPL = items2.find(x => x.templateName === WANT_CB_TPL);
  if (!CB_TPL) { console.error(`回传模板未命中: 要「${WANT_CB_TPL}」，候选=${items2.map(x => `${x.id}:${x.templateName}`).join(' / ')}`); process.exit(4); }
  console.error(`充值模板: ${PAY_TPL.templateName} (id=${PAY_TPL.id})；回传模板: ${CB_TPL.templateName} (id=${CB_TPL.id})`);
}

// ── 6. 提交 payload（LinkCreateDrawer Oe() 逐字段复刻）─────────────────────
const PAYLOAD = {
  linkName: LINK_NAME,
  bookId: BOOKID,
  freeType: 'origin',            // 选「原书付费点」
  freeWord: String(FREEWORD),    // 原书免费字数（chapterList[0].freeWords）
  times: '1',                    // 批量创建数量
  fromType: 101,
  linkType: 'iap',
  unlockWord: '350',             // IAP 无广告解锁字数校验（表单默认值，恒传）
  miniprogramId: String(MP.id),  // ⚠️ 小写 p（与搜书接口 miniProgramId 大小写不一致）
  callbackTemplateId: CB_TPL.id,
  paymentTemplateId: PAY_TPL.id,
};
console.error('提交 payload: ' + JSON.stringify(PAYLOAD));

if (NO_SUBMIT) {
  console.error('✅ 零写入档：未 POST /ad/link。payload 已就绪，等作者放行真发');
  process.exit(0);
}

console.error('[stage] create');
// ── 7. 幂等预检 + 创建 ──────────────────────────────────────────────────
//  ⚠️ 创建接口响应体不可信（2026-10-19 实测：POST 成功建出 linkId=11454230 却回 {"ids":[]}
//     前端 Oe() 预期 items/successNum，实际回 ids → 若按响应体判成败会误判 exit 6）
//  故：① 建前按 linkName+bookId 预检，已存在即复用（不重复建链）
//      ② POST 只发一次、绝不重试（重试=重复建链）
//      ③ 成败一律由第 8 步回查裁决
const FETCH_PAGES = 6;
async function findLink() {
  for (let page = 1; page <= FETCH_PAGES; page++) {
    const r = await api('GET', `/api/distribution/v1/ad/link?linkType=iap&page=${page}&pageSize=50`);
    const items = (r.json && r.json.items) || [];
    const hit = items.filter(x => x.linkName === LINK_NAME && String(x.bookId) === String(BOOKID));
    // 2026-11-02：排序改 l1DupTsMs 稳健解析（createdAt 数字秒/毫秒/本地串均可；原 Number() 对非数字=NaN 排序失真）
    if (hit.length) return hit.sort((a, b) => (l1DupTsMs(b.createdAt) || 0) - (l1DupTsMs(a.createdAt) || 0))[0];
    if (!items.length) break;
  }
  return null;
}

let pre = null;
try { pre = await findLink(); } catch (e) { console.error('预检回查异常: ' + String(e && e.message || e)); }
// ── 2026-11-02 作者令·L1 30min 统一防重窗（真源 runner/l1dup.mjs）────────────
//   同 linkName+bookId（链名含 E 段：std=微大/抖小、nb=抖超超小 → NB/常规分键互不相通）
//   最新一条 <30min → 复用；≥30min → 放行重建（旧链保留）；createdAt 不可解析 → 保守复用。
const preFresh = pre ? l1ShouldReuse(pre.createdAt) : false;
if (pre && !preFresh) console.error(`[30min窗] 预检命中既有链接但已超 30min（createdAt=${pre.createdAt}）→ 按 2026-11-02 统一口径重建（旧链保留）`);
if (pre && preFresh) {
  console.error(`[30min窗] 预检命中既有链接（createdAt=${pre.createdAt}，<30min），复用不重建: linkId=${pre.id}（linkName=${LINK_NAME} bookId=${BOOKID}）`);
} else {
  const r = await api('POST', '/api/distribution/v1/ad/link', PAYLOAD);
  if (r.status === 401) { console.error('创建 401：登录态失效'); process.exit(3); }
  if (r.status !== 200) { console.error(`创建接口非 200: status=${r.status} resp=${r.raw || ''}`); process.exit(6); }
  if (r.json && r.json.status === 2) {
    console.error(`创建被拦截（status=2）：该账户已关联本书链接，needRemoveAdList=${JSON.stringify(r.json.needRemoveAdList || [])}`);
    console.error('  ⚠️ 若这是 30min 窗外重建触发（平台疑不放行同名第二条）→ 呈报作者裁决（禁换路救、禁删旧链自作主张）'); process.exit(6);
  }
  console.error(`创建接口已返回（status=200），响应体=${JSON.stringify(r.json).slice(0, 200)}；成败待回查裁决`);
}

console.error('[stage] verify');
// ── 8. 回查投放链接（launchPage + launchParam）—— 成败裁决点 ──────────────
{
  let L = null;
  for (let i = 0; i < 10 && !L; i++) {   // 新建的链接可能延迟落库，等 ≤20s
    L = await findLink();
    if (!L) await sleep(2000);
  }
  if (!L) { console.error(`回查未命中: linkName=${LINK_NAME} bookId=${BOOKID}（创建可能失败）`); process.exit(6); }
  const linkId = String(L.id || '');
  const promoteUrl = `${L.launchPage}?${L.launchParam}`;
  if (!L.launchPage || !L.launchParam) { console.error(`回查字段缺失: launchPage=${L.launchPage} launchParam=${L.launchParam}`); process.exit(4); }
  console.error(`回查命中: linkId=${linkId} launchPage=${L.launchPage}`);
  console.error(`推广链接=${promoteUrl}`);

  const HO = {
    namingCode: nc({ book: ncBook(BOOK), plat: PLAT, pf: '中短', fg: linkId }),
    fgId: linkId,
    promoteUrl,
  };
  // V3 网关契约 → stdout 单行中文 JSON（进度日志全在 stderr，勿混）
  console.log(JSON.stringify({
    '命名码': HO.namingCode,
    '推广ID': HO.fgId,
    '推广链接': HO.promoteUrl,
    '首个付费章': 1,
    '标号': 2,
    '男女频': process.env.SW_GENDER === '男' ? '男频' : '女频',
  }));
  console.error(JSON.stringify({ fgId: HO.fgId, namingCode: HO.namingCode }, null, 1));
}
console.error(`✅ 边锋链完成（账号=${isB() ? 'B' : 'A'}，小程序=${MP.name}）`);
// 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，emit 后立即 exit(0) 会截断契约 → 等排空再退
process.stdout.write('', () => process.exit(0));
