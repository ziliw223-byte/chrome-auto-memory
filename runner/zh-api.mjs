// 知乎知山海·全链跑手 v3 —— API 主路（2026-10-14 作者令「A，改，改」接入二/四阶段；口径见 memories/知乎平台.md）
// 用法: node runner/zh-api.mjs "书名"
// 阶段: ZH_STAGES 缺省 `1`（只一阶段，与命令表 env:{} 一致）；`1-4` 全链；`2` 起跑（跳过一阶段，读既有 handoff）
//   阶段1 推广链接(IAP) → 阶段2 ocean-add 商品上库 → 阶段4 cl-run4 创量存策略（三阶段封存不接）
// 开关: ZH_NO_SUBMIT=1 全链零写入（1 不 POST / 2 注 DRY=1 / 4 注 CL_NO_SAVE=1）
//       ZH_APP / ZH_APP_TYPE / ZH_MEDIA / ZH_CALLBACK / ZH_TPL / ZH_PORT
//       ZH_GENDER=男 才翻男频；**缺省固定女频**（作者令 2026-10-14「默认女频」，不随账本撞名带跑）
// 路线: 页面内 fetch（自带 Cookie，凭据不读不显）；接口取自前端 JS 包与实测抓包，非猜
//   查书 GET /api/km-agent/works ｜ 选项 GET /api/km-agent/ad-link/config-options
//   创建 POST /api/km-agent/ad-link（payload = validateFields() 表单值 + section_id）
//   回查 GET /api/km-agent/ad-links（ad_link_id=FG、ad_link=推广链接）
// 二阶段口径（作者令 2026-10-14 选 A：沿用宜阅账本规则）:
//   起始付费章 = section_list 里首个 is_free=false 的 1-based 序号；差值 = 总章节 − 起始付费章
//   标号 = 差值 ≥4 → 1（minPriceLevel 10）；<4 → 2（minPriceLevel 30）；全本免费无付费章 → exit 4 停问
// 退出码: 0 成功；2 连接/页面异常；3 未登录；4 回查未命中/字段不符/缺 handoff；5 内容库无此书；6 创建接口失败
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawnSync } from 'node:child_process';
import { holder, edan, chanName, cfgName, isB, isC, isT1, acc, miniappOf, l1NbTplOf, assertDNotRunning, chanSfx } from './account.mjs'; // A/B 双账号 2026-10-16；isT1/miniappOf=档位轴 2026-10-21；isC=三账号 2026-10-23；D 守卫 2026-10-23；acc 2026-11-02 三参数真源；chanSfx=2026-11-13 C·cid-2 分键
import { loginHeal } from './login-heal.mjs'; // 2026-11-08 登录态自愈·自动填登（四段式第 3 段；滑块/验证码挡路仍 exit 3 停问）
import { bSetLoginCred, bSetActive, bSetPlatNode } from './acc-sets.mjs';
import { readRunContext, resolveZhAsset, pickSetOption } from './acc-set-context.mjs'; // 2026-11-15 P2 掉登自愈：档账号密码（两值齐）覆盖 login-heal 的 config 凭据（作者裁定2/6；缺=回落 config 零变化）
import { l1Callback, l1Recharge, l1Miniapp, l1AppType } from './l1-params.mjs'; // 2026-11-02 三参数真源；l1AppType=资产类型链级分档（同日 A std 切抖音小程序）
import { l1ShouldReuse } from './l1dup.mjs'; // 2026-11-02 作者令·L1 12h 统一防重窗
import { acquirePageLock, releasePageLock } from './page-lock.mjs'; // 2026-11-09 多路并行·回落锁（页内通道互斥）
assertDNotRunning('zh-api'); // D 未回填 → exit 4（禁用 A 的 WANT_CALLBACK/WANT_TPL 跑 D）
import { loadZhTicket, zhTicketRequest } from './zh-ticket.mjs';
import { ncBook } from './nc.mjs';
const ZH_CONTEXT = readRunContext();
if (ZH_CONTEXT && ZH_CONTEXT.platform !== '知乎') throw Error('zh-context-platform-mismatch');
const ZH_VERIFIED = !!process.env.L1_PROBE_SESSION;
const zhSessionPort = String(process.env.ZH_PORT || '');
const zhSetAnchor = String(ZH_CONTEXT?.entry.plats?.知乎?.idAnchor || '').trim();
const zhExpectedAnchor = String(process.env.ZH_ID_ANCHOR || zhSetAnchor).trim();
if (ZH_CONTEXT && (!ZH_VERIFIED || !zhSetAnchor || zhExpectedAnchor !== zhSetAnchor)) {
  throw Error('zh-verified-identity-anchor-required');
}
const ticketKey = process.env.ZH_TICKET_KEY;
if (ticketKey && (!ZH_CONTEXT || !ZH_VERIFIED || process.env.L1_PROBE_SESSION !== ticketKey.slice(0,16))) throw Error('zh-ticket-context-required');
const scopedTicket = ticketKey ? loadZhTicket(process.cwd(),ticketKey,ZH_CONTEXT.entry.acc,zhExpectedAnchor) : null;
if (ZH_VERIFIED && !scopedTicket && (!/^\d+$/.test(zhSessionPort) || Number(zhSessionPort) < 1 || Number(zhSessionPort) > 65535)) {
  throw Error('zh-verified-port-required');
}
const CFG = ZH_VERIFIED ? {} : JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-zhihu.json'), import.meta.url))); // ACCOUNT=B → config-zhihu-b.json
const PORT = process.env.ZH_PORT || String(CFG.port || 9232);
const BASE = 'https://ecom.zhihu.com/vip-apps/out-distribution';
// B 档默认=抖音小程序体系（2026-10-16 《三世选夫》B 链实测定型；产品名须带 (IAP) 接口实名——config miniProgram 无后缀不可靠）
// A 档默认=原四值，零变化；env 覆盖位优先级不变
// 2026-10-21 档位落值（TIER 轴）：一类 B **整套切回微信体系**——资产分组/产品/回传/模版 四值按《一类账号配置.txt》
//   L119-121 实测（产品「忍冬短篇」、回传「卡50%」、支付模板「微小zm」），产品名取 account.MINIAPP_T1_B（真源）。
//   ⚠️ config-zhihu-b.json 的 miniProgram=茯神草阅读 属**二类 B**，一类档不读它；二类 B 与两类 A 零变化。
//   ★ 2026-11-01 作者模板分配表（1920-a/b NB 400400 失败后给定）：**B NB 链小程序切栀清**（10-31「B侧知乎NB换栀清」的 L1 侧补全，
//     与 L4 CL_MINIAPP_NB.B.知乎=栀清 对齐；原忍冬+28122 作废）——NB_CHAIN && isB1 → WANT_APP=栀清短篇；
//     B 常规不换仍忍冬（10-31 令「B侧常规不换」），常规模板27950→27957 待作者后台改绑忍冬后另行落码（27957 现绑栀清，忍冬候选表无此条）。
const isB1 = () => isB() && isT1();
const NB_CHAIN = process.env.L1_CHAIN === 'nb';
const ZH_SET = bSetActive(acc(), NB_CHAIN ? 'nb' : 'std');
const ZH_SET_NODE = ZH_SET ? bSetPlatNode(ZH_SET, '知乎') : null; // 2026-11-01 上移至此：B NB 按链切小程序，须先于 WANT_APP 求值
// ★ 2026-11-02 作者令「A侧常规改成这个」：A std 资产类型切**抖音小程序**（l1-params 知乎.A.std.appType，与新小程序茯神草阅读配套）；
//   A NB=微信小程序（栀清短篇）→ nb 链单列 appType=微信小程序。链级未列时回落下方硬编码分档（B/C/T1 零变化）。
let WANT_APP_TYPE = process.env.ZH_ROUTE_APP_TYPE || (ZH_SET ? (ZH_SET_NODE.appType || '') : (process.env.ZH_APP_TYPE || l1AppType('知乎', acc(), NB_CHAIN ? 'nb' : 'std') || (isB1() ? '微信小程序' : (isB() ? '抖音小程序' : '微信小程序'))));
const WANT_APP = ZH_SET ? l1Miniapp('知乎', acc(), NB_CHAIN ? 'nb' : 'std') : (process.env.ZH_APP || l1Miniapp('知乎', acc(), NB_CHAIN ? 'nb' : 'std') || (isB1() ? (NB_CHAIN ? '栀清短篇' : (miniappOf('知乎') || '忍冬短篇')) : (isB() ? '茯神草阅读(IAP)' : (CFG.miniProgram || '栀清短篇')))); // 2026-11-02 l1-params 优先
const WANT_MEDIA = ZH_SET ? (ZH_SET_NODE.media || '头条媒体渠道') : (process.env.ZH_MEDIA || '头条媒体渠道');
// 2026-10-23 三账号 C（王伟）：回传=卡50(ID 2047119297751823522)/支付模板=菠萝微小(ID 24581)，产品=菠萝短篇（读 config-zhihu-c.json miniProgram）
const WANT_CALLBACK = ZH_SET ? ZH_SET_NODE.callback.name : (process.env.ZH_CALLBACK || (l1Callback('知乎', acc(), NB_CHAIN ? 'nb' : 'std') || {}).name || (isC() ? '卡50' : (isB1() ? '卡50%' : (isB() ? 'ROI' : '卡50%W')))); // 2026-11-02 l1-params 优先
// ── 2026-10-24 两链拆分：NB 链（网关注入 L1_CHAIN=nb）充值换 NB 模板·2026-11-03=抖汐-xzl 28365（真源 account.L1_NB_TPL）──
//   回传=与常规一致不在此处动；未回填 → exit 4 停问作者，**禁回落常规充值**（作者令）
const NB_TPL_ID = NB_CHAIN ? l1NbTplOf('知乎', acc()) : null;
if (NB_CHAIN && !NB_TPL_ID) { console.error('STOP: 知乎 NB 链付费页模版未回填（account.L1_NB_TPL.知乎）→ 停问作者，禁回落常规充值'); process.exit(4); }
// ★ 2026-11-01 作者分配表：A 常规（T1）走 zl-超超小|28143（原超短大额|23001 作废）→ **2026-11-02 作者令「A侧常规改成这个」再改**：
//   A std=抖大A-汪自立|28343（标1）/抖大B-汪自立|28342（标2）。顶层此处按 **标1** 起步（供 ZH_LIST_OPT/查书前使用），
//   查书算出标号后在「规则 A」段按标号重算（l1-params std.recharge{1,2} 分档）；env ZH_TPL/ZH_TPL_ID 覆盖位全程最高。
let WANT_TPL = ZH_SET ? l1Recharge('知乎', acc(), NB_CHAIN ? 'nb' : 'std', 1).name : (process.env.ZH_TPL || (l1Recharge('知乎', acc(), NB_CHAIN ? 'nb' : 'std', 1) || {}).name || (NB_CHAIN ? '抖汐-xzl' : (isC() ? '抖大39.9' : (isB1() ? '微小zm' : (isB() ? '抖小' : (isT1() ? 'zl-超超小' : '超短大额')))))); // 2026-11-02 l1-params 优先；C=2026-11-08 新表抖大39.9（原菠萝微小作废）
// 2026-10-23 同名多行按 ID 钉选：C 菠萝短篇「付费页模版」实测有两行同名「菠萝微小」（25158 / 24581），
//   缺省 find 按名取到 25158 → 作者裁决取 **24581**。A/B 空钉=原「按名首行」行为零变化。
// ★ 2026-11-01 起 A（T1 非 NB）钉 28143（作者分配表）→ 2026-11-02 起 A std 按标号钉 28343/28342（查书后重算）
let TPL_ID_PIN = ZH_SET ? l1Recharge('知乎', acc(), NB_CHAIN ? 'nb' : 'std', 1).id : (process.env.ZH_TPL_ID || (l1Recharge('知乎', acc(), NB_CHAIN ? 'nb' : 'std', 1) || {}).id || (NB_CHAIN ? String(NB_TPL_ID) : (isC() ? '28416' : ((isT1() && !isB()) ? '28143' : '')))); // 2026-11-02 l1-params 优先（id 空=按名，回落原钉选）；C=2026-11-08 新表 28416（原 24581 作废）
const LIST_OPT = process.env.ZH_LIST_OPT === '1';  // 2026-10-21 只读枚举档：解析产品后打候选表 exit 0（零写入）
let ZH_WHO = ''; // 2026-11-16 账号优先探针：登录判定段落定的当前登录身份（member_name 等），枚举档随 out.登录身份 吐出（锚值）
const NO_SUBMIT = process.env.ZH_NO_SUBMIT === '1';
// 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名可空但必须给 ZH_WORK_ID → 查书段按ID反查书名
let BOOK = process.argv[2] || '';
if (!BOOK && !LIST_OPT && !String(process.env.ZH_WORK_ID || '').trim()) { console.error('用法: node runner/zh-api.mjs "书名"（或 ZH_LIST_OPT=1 只读枚举回传/模版候选表；或书名传空 + ZH_WORK_ID=<work_id> 按ID反查书名）'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let LINK_NAME = BOOK ? chanName(BOOK) : '';   // 链接名称口径（作者令 2026-10-14；A=抖小-汪自立-书名 / B=抖小-向子龙-书名〔2026-11-02 渠道名前缀改版，原 A=微大 作废〕）

// 审题（沿用 dz-run1 口径）：ZH_STAGES 范围语义，缺省 1
const STG = String(process.env.ZH_STAGES || '1').match(/\d+/g).map(Number);
const STG_LO = Math.min(...STG), STG_HI = Math.max(...STG);
const WANT1 = STG_LO <= 1 && STG_HI >= 1;
const WANT2 = STG_LO <= 2 && STG_HI >= 2;
const WANT4 = STG_LO <= 4 && STG_HI >= 4;
console.error(`审题: ZH_STAGES=${process.env.ZH_STAGES || '1(缺省)'} → 一阶段${WANT1 ? '跑' : '跳'} 二阶段${WANT2 ? '跑' : '跳'} 四阶段${WANT4 ? '跑' : '跳'}${NO_SUBMIT ? '（零写入档）' : ''}`);

// handoff 分账号（2026-10-16 修互覆坑）：B=`-b` 后缀；A 保持原名（存量兼容）。
// 读取时校验命名码 T 段=当前账号主体，防 A/B 同书互覆后误用他账号 handoff（《三世选夫》实锤案例）。
// 2026-11-09 纯ID行档：书名派生值（链接名/handoff 键）统一 bakeNameDeps() 落值——书名由 ZH_WORK_ID 反查后再调一次
let HANDOFF_U = null, HANDOFF_LEGACY_U = null;
const bakeNameDeps = () => {
  LINK_NAME = chanName(BOOK);
  HANDOFF_U = new URL(`./tmp/zh-handoff-${BOOK}${isB() ? '-b' : ''}${process.env.L1_CHAIN === 'nb' ? '-nb' : ''}${chanSfx()}.json`, import.meta.url); // 2026-11-03 链分键：nb=zh-handoff-<书>[-b]-nb（NB/常规 handoff 互不相通，对齐番茄 10-26 先例）；2026-11-13 cid-2 分键：追加 -c2
  HANDOFF_LEGACY_U = new URL(`./tmp/zh-handoff-${BOOK}.json`, import.meta.url); // A 原名=B 改名前旧档
};
if (BOOK) bakeNameDeps();
function loadHandoff() {
  const cands = isB() ? [HANDOFF_U, HANDOFF_LEGACY_U] : [HANDOFF_U];
  for (const u of cands) {
    if (!fs.existsSync(u)) continue;
    const h = JSON.parse(fs.readFileSync(u, 'utf8'));
    if (String(h.namingCode || '').includes(`T${holder()}`)) return h;
    console.error(`handoff ${u.pathname} 主体不符（namingCode 非 T${holder()}），忽略`);
  }
  return null;
}

// ── CDP：在页面上下文内 fetch（Cookie 天然带上，凭据不外泄）──
let ws, id = 0; const pend = new Map();
// ── 自动开页（作者令 2026-10-14「C」）：9232 缺知山海标签时新建并导航，杜绝批与批之间卡 exit 2 ──
// 背景：实测 9232 可能只剩别的标签（如 cl.mobgi.com），跑手原逻辑直接 exit 2；开的页若落到 /login，
// 后续登录判定会照旧 exit 3 停问人工，不绕过登录校验。
async function openZhihuPage() {
  // 2026-11-09 多路并行·回落锁：开页=导航级动作，只准一个进程占用该口页面
  if (!(await acquirePageLock(`zh-${PORT}`))) { console.error('[zh] 开页互斥锁等待超时 → 停下问作者'); process.exit(2); }
  try {
  const find = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .filter(x => x.type === 'page' && (x.url || '').includes('out-distribution'));
  const target = `${BASE}/home`;
  if ((await find()).length) return;
  console.error(`端口 ${PORT} 无知山海页面 → 自动开页：${target}`);
  let created = null;
  for (const method of ['PUT', 'GET']) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(target)}`, { method });
      if (r.ok) { created = await r.json(); break; }
      console.error(`  /json/new ${method} → HTTP ${r.status}`);
    } catch (e) { console.error(`  /json/new ${method} 异常：${String(e && e.message || e)}`); }
  }
  for (let i = 0; i < 25 && !(await find()).length; i++) await sleep(700);
  if ((await find()).length) { console.error('  开页成功'); return; }
  if (created && created.webSocketDebuggerUrl) {
    // 兜底：标签建出来了但 URL 没落位 → 对该标签直接 Page.navigate
    try {
      const w = new WebSocket(created.webSocketDebuggerUrl);
      await new Promise((res, rej) => { w.onopen = res; w.onerror = () => rej(new Error('ws')); });
      let wid = 0; const wp = new Map();
      w.onmessage = e => { const m = JSON.parse(e.data); if (m.id && wp.has(m.id)) { wp.get(m.id)(m); wp.delete(m.id); } };
      const wsend = (m, p = {}) => new Promise(res => { const i = ++wid; wp.set(i, res); w.send(JSON.stringify({ id: i, method: m, params: p })); });
      await wsend('Page.enable');
      await wsend('Page.navigate', { url: target });
      await sleep(1200);
      w.close();
      for (let i = 0; i < 15 && !(await find()).length; i++) await sleep(700);
    } catch (e) { console.error(`  导航兜底失败：${String(e && e.message || e)}`); }
  }
  if (!(await find()).length) { console.error('自动开页后仍无 out-distribution 标签，停问作者（禁手搓救场）'); process.exit(2); }
  console.error('  开页成功（兜底导航）');
  } finally { releasePageLock(`zh-${PORT}`); }
}

async function connect() {
  const getPages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page' && (x.url || '').includes('out-distribution'));
  let pages = await getPages();
  if (!pages.length) { await openZhihuPage(); pages = await getPages(); }
  if (!pages.length) { console.error(`端口 ${PORT} 无知山海页面`); process.exit(2); }
  const t = pages[pages.length - 1];
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await send('Page.enable');
  await send('Page.bringToFront');
  await sleep(600);
}
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 240)); return r.result?.result?.value; };

// 页面内 fetch：返回 {status, json}；JSON 解析失败给 raw
// 2026-10-23 作者令「开工」改造：api 优先走 node 直跑（缓存 cookie 纯 HTTP 免浏览器；
//   探针 cookie-probe 实证知乎 session cookie 离开页面 status=200 真数据，TTL≥49min）
//   缓存缺失/401|302 → 回落页内 fetch（原逻辑零改动）= 零回归；页内通道成功后回写缓存
const ZH_AUTH_FILE = new URL(`./tmp/zh-auth${process.env.L1_PROBE_SESSION ? '-probe-' + process.env.L1_PROBE_SESSION : (isB() ? '-b' : '')}.json`, import.meta.url);
function zhLoadAuth() {
  try {
    const c = JSON.parse(fs.readFileSync(ZH_AUTH_FILE, 'utf8'));
    const age = Date.now() - c.capturedAt;
    if (c && c.cookie && age < 40 * 60000) return c.cookie;
    console.error('[zh-node] 缓存存在但过期/无效 ageMin=' + (age / 60000).toFixed(1) + ' → 走页内通道并刷新缓存');
  } catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[zh-node] 缓存读取失败: ' + String(e && e.message || e)); }
  return null;
}
function zhSaveAuth(cookie) {
  try { fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); fs.writeFileSync(ZH_AUTH_FILE, JSON.stringify({ cookie, capturedAt: Date.now() }), { mode: 0o600 }); } catch {}
}
let ZH_NODE_TRIED = false, ZH_NODE_LOGGED = false;
async function api(path, opt = {}) {
  if (scopedTicket) return zhTicketRequest(scopedTicket,path,opt);
  const cached = ZH_VERIFIED || ZH_NODE_TRIED ? null : zhLoadAuth();
  if (cached) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch('https://ecom.zhihu.com' + path, { // ⚠️ 页内 fetch('/api/…') 是根相对路径 → origin=https://ecom.zhihu.com（2026-10-23 实测：拼 out-distribution 前缀会回落 SPA HTML）
        method: opt.method || 'GET', signal: ctl.signal, redirect: 'manual',
        headers: { Cookie: cached, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Accept: 'application/json', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) },
        body: opt.body ? JSON.stringify(opt.body) : undefined,
      });
      clearTimeout(to);
      if (r.status === 401 || r.status === 302) { ZH_NODE_TRIED = true; console.error(`[zh-node] 缓存 cookie 失效（${r.status}）→ 回落页内通道`); }
      else {
        const t = await r.text();
        if (!ZH_NODE_LOGGED) { ZH_NODE_LOGGED = true; console.error('[zh-node] 纯 HTTP 直跑命中缓存 cookie（免浏览器）: ' + path.slice(0, 60)); }
        zhSaveAuth(cached); // 2026-11-09 验证续期制（对齐点众「200 即续期」）：fetch 位并行时防同刻按龄集体回落页内通道
        let j = null; try { j = JSON.parse(t); } catch {}
        return { status: r.status, json: j, raw: j ? null : t.slice(0, 300) };
      }
    } catch (e) { clearTimeout(to); ZH_NODE_TRIED = true; console.error('[zh-node] node 直跑异常 → 回落页内通道: ' + String(e && e.message || e)); }
  }
  // 2026-11-09 多路并行·回落锁：页内通道只准一个进程占用该口页面（防并发 evaluate/导航互踩；纯 HTTP 主路不受锁影响）
  if (!(await acquirePageLock(`zh-${PORT}`))) { console.error('[zh] 页内通道互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2); }
  try {
  // body 必须是 JSON 字符串：嵌对象字面量会被 Fetch ToString 成 "[object Object]"（2026-10-14 实测 400/400400）
  const bodyStr = opt.body ? JSON.stringify(JSON.stringify(opt.body)) : '';
  const expr = `fetch(${JSON.stringify(path)}, {credentials:'include'${opt.method ? `,method:${JSON.stringify(opt.method)}` : ''}${opt.body ? `,headers:{'content-type':'application/json'},body:${bodyStr}` : ''}}).then(async r => { const t = await r.text(); let j=null; try { j = JSON.parse(t); } catch(e) {} return JSON.stringify({status:r.status, json:j, raw: j?null:t.slice(0,300)}); })`;
  const s = await ev(expr);
  if (!s) { console.error('页面 fetch 无返回（页面可能在跳转）'); process.exit(2); }
  // 页内通道成功后回写 cookie 缓存（供下次 node 直跑；值禁打印）
  try {
    const cks = await send('Network.getCookies', { urls: ['https://ecom.zhihu.com/'] });
    const list = ((cks.result && cks.result.cookies) || []);
    if (list.length) zhSaveAuth(list.map(x => `${x.name}=${x.value}`).join('; '));
  } catch {}
  return JSON.parse(s);
  } finally { releasePageLock(`zh-${PORT}`); }
}

console.error('[stage] start');
if (!scopedTicket) await connect();
console.error('[stage] login');
// ── 1. 登录判定（2026-11-08 登录态自愈：失效→login-heal 自动填登（独立临时 tab）→本页归位重验；
//    自愈失败/滑块验证码挡路 → 仍 exit 3 停问人工，不绕过登录校验、禁硬闯）──
const zhBad = r => r.status === 401 || r.status === 302 || (r.json && (r.json.code === 40100 || r.json.error));
{
  let r = await api('/api/km-agent/user_info');
  if (zhBad(r)) {
    if (ZH_VERIFIED) { console.error('已核验知乎会话失效，请重新登录所选 BID'); process.exit(3); }
    console.error(`[login-heal] 登录态失效（status=${r.status}）→ 自动填登自愈`);
    // 2026-11-09 多路并行·回落锁：自愈=导航级动作（独立临时 tab+本页归位），只准一个进程占用该口页面
    if (!(await acquirePageLock(`zh-${PORT}`))) { console.error('[zh] 登录自愈互斥锁等待超时 → 停下问作者'); process.exit(2); }
    let h;
    try {
      // 2026-11-15 P2（作者裁定2/6）：档 plats.知乎 account+password 两值齐 → 覆盖 login-heal 的 config 凭据；缺任一回落 config（零变化）。值不回显。
      const dcZ = bSetLoginCred('知乎');
      if (dcZ) console.error('[login-heal] 凭据=档覆盖（L1_ACC_SET，值不回显）');
      h = await loginHeal({ port: PORT, platform: 'zhihu', ...(dcZ ? { user: dcZ.account, pass: dcZ.password } : {}) });
      if (!h.ok) { console.error(`[login-heal] 自动填登未成功（${h.detail}）→ exit 3 停问人工（知乎可能有滑块/验证码）`); process.exit(3); }
      await send('Page.navigate', { url: BASE + '/home' });   // 自愈走独立临时 tab → 本页归位后重验
      await sleep(2500);
    } finally { releasePageLock(`zh-${PORT}`); }
    r = await api('/api/km-agent/user_info');
    if (zhBad(r)) { console.error('[login-heal] 自愈后登录判定仍失败 → exit 3 停问人工'); process.exit(3); }
    console.error('[login-heal] 登录态自愈成功');
  }
  const name = r.json && (r.json.data?.member_name || r.json.data?.name || r.json.data?.staff_name || r.json.data?.member_id); // 2026-11-16 实测本平台 user_info 只回 member_id/merchant_id → 身份键=member_id（锚值）
  if (!name && process.env.ZH_WHO_DUMP === '1') console.error('[WHOAMI-DUMP] user_info=' + JSON.stringify(r.json, (k, v) => /^(phone|mobile|email|token|pwd|password|secret|cookie|authorization)$/i.test(k) ? '***' : v).slice(0, 900)); // 2026-11-16 探字段用（凭据键打码；缺省不打）
  ZH_WHO = String(name || ''); // 2026-11-16 账号优先探针：登录身份落模块变量（枚举档 out.登录身份 用）
  const anchor = zhExpectedAnchor || String(ZH_SET_NODE?.idAnchor || '');
  if (anchor && anchor !== ZH_WHO) {
    console.error('所选档登录身份与当前知乎会话不一致，禁止沿用旧账号查书或建链；请先登录该档账号'); process.exit(4);
  }
  console.error(`登录态 OK${name ? '｜' + name : ''}`);
}

// ── 2. 解析目标产品 app_id（查书接口 app_id 必填，2026-10-14 实测漏传返回 0 条）──
const appsR = await api('/api/km-agent/agent/apps');
const appsRoot = appsR.json?.data?.apps || appsR.json?.apps || [];
const allApps = appsRoot.filter(g => !process.env.ZH_ROUTE_APP_TYPE || g.app_type_name === process.env.ZH_ROUTE_APP_TYPE).flatMap(g => g.data || []);
if (process.env.ZH_LIST_APP === '1') {
  console.log(JSON.stringify({ 资产分组: appsRoot.map(g => ({ 组: g.app_type_name, 产品: (g.data || []).map(a => String(a.app_name || '')) })), 登录身份: ZH_WHO }));
  process.stdout.write('', () => process.exit(0));
  await new Promise(() => {});
}

// ★ 2026-11-03 修（测试批 batch-20261103-0323-a/-b 双侧 l1:exit4 根因）：/api/km-agent/agent/apps
//   返回的产品名带类型后缀（如「茯神草阅读(IAP)」「异想谱故事会(IAA)」），而 l1-params 真源值=裸名
//   「茯神草阅读」→ 精确匹配落空 exit 4。作者裁决「修跑手剥后缀容错」：精确命中优先（存量裸名
//   行为零变化），未中再剥 (IAP)/(IAA) 后缀容错比对（l1-params 真源值不动）。
const stripAppSuffix = s => String(s || '').replace(/[（(]\s*(?:IAP|IAA)\s*[)）]\s*$/i, '').trim();
const myApp = allApps.find(a => a.app_name === WANT_APP)
  || allApps.find(a => stripAppSuffix(a.app_name) === stripAppSuffix(WANT_APP));
if (!myApp) { console.error(`无产品「${WANT_APP}」（候选：${allApps.map(a => a.app_name).join('/')}）`); process.exit(4); }
const appId = myApp.app_id;
console.error(`产品：${WANT_APP} app_id=${appId}`);

// ── 3. 只读枚举档（2026-10-21 一类档接线验证；作者授权「给跑手加只读枚举档」）──
//   ZH_LIST_OPT=1 → 解析产品后拉 config-options 候选表（回传规则/付费页模版/资产分组）打出 exit 0。
//   零写入：不查书名不建链不 POST；section_id 取内容库任一行（候选按 app 取，非按书）；
//   取不到也照打已解析的档位常量后 exit 0（本档是探针，不吞真实跑手的失败语义）。
if (LIST_OPT) {
  const out = { 账号: process.env.ACCOUNT || 'A', TIER: process.env.TIER || '(缺省一类)', WANT_APP_TYPE, WANT_APP, WANT_CALLBACK, WANT_TPL, appId, 登录身份: ZH_WHO }; // 2026-11-16 账号优先探针：登录身份随档吐出（锚值）
  let sec = '';
  for (const kw of ['', '的', '一', '了']) {
    const r = await api(`/api/km-agent/works?work=${encodeURIComponent(kw)}&app_type=6&app_id=${appId}&offset=0&limit=5`);
    const rows = r.json?.data || [];
    if (rows.length) { sec = String(rows[0].work_id); out.取章节样例 = `${kw || '(空词)'} → ${rows[0].work_title || ''}`; break; }
  }
  out.section_id = sec || '(未取到，候选表未拉)';
  if (sec) {
    const cfg = await api(`/api/km-agent/ad-link/config-options?app_id=${appId}&section_id=${sec}&media_channel_type=5`);
    const C = cfg.json?.data || cfg.json || {};
    out.回传规则 = (C.callback_rules || []).map(x => ({ 名: x.name, ID: x.id }));
    out.付费页模版 = (C.payment_templates || []).map(x => ({ 名: x.name, ID: x.id }));
    out.资产分组 = (C.apps || []).map(g => ({ 组: g.app_type_name, 产品: (g.data || []).map(a => a.app_name) }));
    out.目标回传命中 = (C.callback_rules || []).filter(x => x.name === WANT_CALLBACK).map(x => x.id);
    out.目标模版命中 = (C.payment_templates || []).filter(x => x.name === WANT_TPL).map(x => x.id);
    if (ZH_SET) { const asset = resolveZhAsset(C.apps, appId, WANT_APP_TYPE); WANT_APP_TYPE = asset.type; out.WANT_APP_TYPE = asset.type; }
    out.目标资产命中 = (C.apps || []).some(g => g.app_type_name === WANT_APP_TYPE && (g.data || []).some(a => a.app_id === appId)) ? '命中' : '未命中';
  }
  console.error('=== [枚举档] 档位解析 + config-options 候选表（零写入）===');
  console.log(JSON.stringify(out, null, 1));
  // 2026-10-28 根治（同下 406 处）：stdout=管道异步写，立即 exit 会截断 → 等排空再退
  process.stdout.write('', () => process.exit(0));
}

console.error('[stage] search');
// ── 3. 查书（app_id 必填；一阶段建链与二阶段算标号都靠它）──
// 2026-11-09 ID 直选（ZH_WORK_ID 直查档，对齐 QM_BOOK_ID/JZ_BOOK_UID；2026-11-08 零写入探针 zh-idsearch-probe 实测：
//   works 无专用 ID 参数（work_id=/id= 被忽略），但 work=<work_id> 可精确命中该本）——
//   给 ID → work=<id> 直查命中即取（书名对照只 warn 不阻断，作者 ID 优先）；直查未中 → warn 回落按名搜旧口径（零猜测）。
const q = encodeURIComponent(BOOK);
const ZH_PIN = (process.env.ZH_WORK_ID || '').trim();
let whits = null;
if (ZH_PIN) {
  const wd = await api(`/api/km-agent/works?work=${encodeURIComponent(ZH_PIN)}&app_type=6&app_id=${appId}&offset=0&limit=20`);
  const _hit = (wd.json?.data || []).find(w => String(w.work_id) === ZH_PIN);
  if (_hit) {
    // 2026-11-09 纯ID行档：书名空 → 按ID反查书名（链名/handoff 键/命名码全用反查名，禁拿ID当书名）
    if (!BOOK) {
      BOOK = String(_hit.work_title || '').trim();
      if (!BOOK) { console.error(`[ID反查] ZH_WORK_ID=${ZH_PIN} 直查命中但行缺 work_title，反查不到书名 → exit 5 停问`); process.exit(5); }
      bakeNameDeps();
      console.error(`[ID反查] ZH_WORK_ID=${ZH_PIN} → 《${BOOK}》`);
    } else if (String(_hit.work_title || '').trim() !== BOOK) console.error(`[ID直选] ⚠ 书名对照：ZH_WORK_ID=${ZH_PIN} 对应《${_hit.work_title}》≠ 请求名《${BOOK}》→ 以 ID 为准`);
    console.error(`[ID直选] ZH_WORK_ID=${ZH_PIN} 直查命中 → 跳过按名搜`);
    whits = [_hit];
  } else {
    if (!BOOK) { console.error(`[ID直选] ZH_WORK_ID=${ZH_PIN} 直查未命中（返回 ${(wd.json?.data || []).length} 行）且纯ID行无书名可回落按名搜 → exit 5 停问`); process.exit(5); }
    console.error(`[ID直选] ZH_WORK_ID=${ZH_PIN} 直查未命中 → 回落按名搜旧口径`);
  }
}
if (!whits) {
  const works = await api(`/api/km-agent/works?work=${q}&app_type=6&app_id=${appId}&offset=0&limit=20`);
  const wlist = works.json?.data || [];
  // 2026-10-29 根治（batch-20261029-1352 t6《26度的选择》exit5 假阴性）：作者书单无空格、内容库真名带
  //   U+0020（`26 度的选择`）→ 旧 trim+=== 对书名内部空白敏感 0 命中。先精确命中；不中再双侧去空白归一
  //   回退（BOOK 原样保留，链名/命名码/回查不受影响）；归一后仍多本沿用下方「取第一本/ZH_WORK_ID」。
  const normWs = s => String(s || '').trim().replace(/\s+/g, '');
  let _whits = wlist.filter(w => String(w.work_title || '').trim() === BOOK);
  if (!_whits.length) {
    const wn = wlist.filter(w => normWs(w.work_title) === normWs(BOOK));
    if (wn.length) console.error(`精确名 0 命中，按去空白归一命中 ${wn.length} 本（平台标题内部空白与书单不一致）`);
    _whits = wn;
  }
  if (!_whits.length) { console.error(`内容库无此书「${BOOK}」（接口返回 ${wlist.length} 条）`); process.exit(5); }
  if (_whits.length > 1) {
    // 2026-10-16 作者令「以后出现多本书选择第一本」→ 缺省取命中第一本（接口返回序），不再停问；
    // ZH_WORK_ID 仍可覆盖：指定值必须落在命中集合内，否则仍 exit 4 不猜（2026-10-14 口径保留）
    const pin = ZH_PIN;
    const p = pin ? _whits.find(w => String(w.work_id) === pin) : _whits[0];
    if (!p) { console.error(`命中 ${_whits.length} 本同名，ZH_WORK_ID=${pin} 不在候选内，停问作者：` + JSON.stringify(_whits.map(w => w.work_id))); process.exit(4); }
    console.error(`同名 ${_whits.length} 本，${pin ? '按 ZH_WORK_ID' : '缺省取第一本'}选定：work_id=${p.work_id}；候选 ` + JSON.stringify(_whits.map(w => w.work_id)));
    _whits = [p];
  }
  whits = _whits;
}
const W = whits[0];
const wApp = (W.app_list || []).find(a => a.app_id === appId);
console.error(`命中：work_id=${W.work_id} 章节=${W.section_count}免费=${W.free_section_count}字数=${W.word_count} app=${wApp?.app_name}/${appId} type=${wApp?.app_type}`);
const SECTION_ID = W.work_id;   // 实测：短篇单章节 section_id === work_id

// ══════════ 规则 A（作者令 2026-10-14）：起始付费章=首个 is_free=false 的 1-based 序号 ══════════
// 2026-10-14 V3 接网关：一阶段契约必须带「首个付费章/标号」（网关 runL2 缺则判 l1:no-params），
//   故从 if (WANT2) 提出统一算，阶段范围不再影响参数计算。
// 2026-11-02（作者令「A侧常规改成这个」）再前移到查书后、一阶段建链前：**充值模板按标号分档**
//   （A std 标1=抖大A-汪自立|28343／标2=抖大B-汪自立|28342）→ 建链 payload 前必须已知标号。
const secs = W.section_list || [];
const paidIdx = secs.findIndex(s => !s.is_free);
if (paidIdx < 0) { console.error(`全本免费无付费章节，算不出起始付费章，停问作者（section_count=${W.section_count}）`); process.exit(4); }
const firstPaid = paidIdx + 1;
const diff = W.section_count - firstPaid;
const biao = diff >= 4 ? '1' : '2';
console.error('[stage] prep');
console.error(`规则A：起始付费章=${firstPaid} 总章节=${W.section_count} 差值=${diff} 标号=${biao}`);

// 充值模板按标号取档（l1-params std.recharge{1,2} 分档；env ZH_TPL/ZH_TPL_ID 显式给定则不覆盖）
if (ZH_SET || (!process.env.ZH_TPL && !process.env.ZH_TPL_ID)) {
  const rc = l1Recharge('知乎', acc(), NB_CHAIN ? 'nb' : 'std', Number(biao));
  if (rc && rc.name && (rc.name !== WANT_TPL || String(rc.id || '') !== String(TPL_ID_PIN || ''))) {
    console.error(`[标号${biao}] 充值模板按标号取档：${rc.name}|${rc.id || '按名'}（顶层起步值=${WANT_TPL}|${TPL_ID_PIN || '按名'}）`);
    WANT_TPL = rc.name;
    TPL_ID_PIN = rc.id || '';
  }
}

// 产物（一阶段产出，或跳过一阶段时读既有 handoff）
let HO = null;

// ══════════ 一阶段：推广链接（IAP） ══════════
if (WANT1) {
  const cfg = await api(`/api/km-agent/ad-link/config-options?app_id=${appId}&section_id=${SECTION_ID}&media_channel_type=5`);
  const C = cfg.json?.data || cfg.json || {};
  let cb, tpl, appOpt;
  if (ZH_SET) {
    try {
      cb = pickSetOption(C.callback_rules, ZH_SET_NODE.callback, '回传');
      tpl = pickSetOption(C.payment_templates, { id: TPL_ID_PIN, name: WANT_TPL }, '充值');
      const asset = resolveZhAsset(C.apps, appId, WANT_APP_TYPE);
      WANT_APP_TYPE = asset.type; appOpt = asset.app;
    } catch (e) { console.error(e.message); process.exit(4); }
  } else cb = (C.callback_rules || []).find(x => x.name === WANT_CALLBACK);
  // 2026-10-24 修：TPL_ID_PIN 此前**定义了却从未被使用**（C 档 24581 钉选静默失效）→ 有钉选时按 ID 命中、
  //   再按名兜底；NB 链（A/B 同名「zl-超超小」不同 ID）正是靠这条钉选防串档
  if (!ZH_SET) tpl = TPL_ID_PIN
    ? (C.payment_templates || []).find(x => String(x.id) === String(TPL_ID_PIN)) || (C.payment_templates || []).find(x => x.name === WANT_TPL)
    : (C.payment_templates || []).find(x => x.name === WANT_TPL);
  const media = (C.media_channels || []).find(x => x.media_channel_name === WANT_MEDIA);
  const appGrp = (C.apps || []).find(g => g.app_type_name === WANT_APP_TYPE);
  if (!ZH_SET) appOpt = appGrp?.data?.find(a => a.app_id === appId);
  if (!cb) { console.error(`回传规则无「${WANT_CALLBACK}」（候选：${(C.callback_rules || []).map(x => x.name).join('/')}）`); process.exit(4); }
  if (!tpl) { console.error(`付费页模版无「${WANT_TPL}」（候选：${(C.payment_templates || []).map(x => x.name).join('/')}）`); process.exit(4); }
  if (!media) { console.error(`媒体渠道无「${WANT_MEDIA}」`); process.exit(4); }
  if (!appOpt) { console.error(`config-options 内无 ${WANT_APP_TYPE}/${WANT_APP}`); process.exit(4); }
  if (TPL_ID_PIN && String(tpl.id) !== String(TPL_ID_PIN)) { console.error(`付费页模版钉选 ID ${TPL_ID_PIN} 未命中（实得 ${tpl.id}「${tpl.name}」）→ 停下问`); process.exit(4); }
  console.error(`选项：回传=${cb.name}|${cb.id} 模版=${tpl.name}|${tpl.id}${TPL_ID_PIN ? '（ID 钉选通过）' : ''} 渠道=${media.media_channel_type} 资产=${appOpt.app_type}`);

  const payload = {
    multi_sections: '0',                 // 章节类型=短篇（单章节），前端 initialValue "0"（禁改）
    ad_link_name: LINK_NAME,
    media_channel_id: media.media_channel_type,
    app_type: appOpt.app_type,
    app_id: appOpt.app_id,
    callback_type: 0,                    // 0=系统回传（callback_rule_id 仅在 callback_type=0 时提交）
    callback_rule_id: cb.id,
    payment_template_id: tpl.id,
    num: 1,
    section_id: SECTION_ID
  };
  console.error('payload：' + JSON.stringify(payload));

  if (NO_SUBMIT) {
    console.error('ZH_NO_SUBMIT=1 零写入：一阶段不 POST（链继续，二/四阶段各注 dry 开关）');
  } else {
    console.error('[stage] create');
    // 前置查重：防重复建行
    // ── 2026-11-02 作者令·L1 12h 统一防重窗（真源 runner/l1dup.mjs）──────────
    //   同 ad_link_name（链名含 E 段：std=抖大/抖小、nb=抖超超小〔2026-11-05 改名，原抖汐作废〕 → NB/常规分键互不相通）
    //   **最新一条**（created_at 倒序）<12h → 复用吐契约；≥12h → 放行重建（旧链保留，行会累积）。
    //   原「同名 >1 条 exit 4」废除——重建一次后同名必 ≥2 条，留着=首次重建后永久停问。
    const before = await api(`/api/km-agent/ad-links?ad_link_name=${encodeURIComponent(LINK_NAME)}&offset=0&limit=20`);
    const pre = (before.json?.data || []).filter(x => x.ad_link_name === LINK_NAME)
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const row = pre[0];
    const preFresh = row ? l1ShouldReuse(row.created_at) : false;
    if (row && !preFresh) console.error(`[12h窗] 同名链接 ${pre.length} 条，最新 ${row.ad_link_id} 创建=${row.created_at}（≥12h）→ 按 2026-11-02 统一口径重建（旧链保留）`);
    if (row && preFresh) {
      // 已有同名链接（<12h）：不判死，回读复用（幂等；2026-10-14 作者令接链后需支持续跑）
      if (pre.length > 1) console.error(`[12h窗] 同名链接 ${pre.length} 条 → 取最新 ${row.ad_link_id}（${row.created_at}）复用（多条=历史重建累积，旧「>1 条停问」2026-11-02 废除）`);
      console.error(`已有同名链接 ${row.ad_link_id}（${row.created_at}，<12h），复用（幂等，不重复建行）`);
      HO = {
        bookName: BOOK, workId: String(W.work_id), sectionId: String(SECTION_ID),
        chapterTotal: W.section_count, wordCount: W.word_count,
        fgId: row.ad_link_id, promoteUrl: row.ad_link, promoteUrlPath: row.ad_link_url,
        appId, appName: row.app_name, appTypeName: row.app_type_name,
        mediaChannel: row.media_channel, callbackRule: row.callback_rule_name, paymentTemplate: row.payment_template_name,
        linkName: LINK_NAME, namingCode: `【T${holder()}-B${ncBook(BOOK)}-P知乎-PF中短-E${edan()}-FG${row.ad_link_id}】`,
        reused: true, updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(HANDOFF_U, JSON.stringify(HO, null, 1));
    } else {
      const created = await api('/api/km-agent/ad-link', { method: 'POST', body: payload });
      if (created.status !== 200 || !created.json?.success) {
        const rawBody = String(created.raw || JSON.stringify(created.json) || '');
        console.error(`创建失败 status=${created.status} body=${rawBody.slice(0, 300)}`);
        // 2026-11-01 RCA（batch-20261101-1920-a/b 双机同错；同日二次追证修正根因）：创建接口 400400 细分两类平台侧停问，防再犯——
        //   ①「充值模版绑定失败」=**平台侧模板级内部状态异常（黑盒）**。二次追证（零写入探针）实锤：
        //     · 模板绑定**完好**——管理页 /api/km-agent/payment_templates 全字段 dump：28143→栀清/28122→忍冬，is_banned=false，
        //       绑定 app 与 payload 完全一致（「绑定被解除」假设证伪，原注释作废）；
        //     · 书/新书/app 均无罪——同秒上架的新书（08:46 批）10.4~11.9h 后用其它模板建链成功（失败前后 1h 内实证），
        //       忍冬 app 20:41 三模板成功、栀清 app std 23001 当日 18:18 成功；
        //     · 唯一变量=模板本身：同参 10-31 1107 批三连绿 → 11-01 双机同错，可见字段零变化 → 平台侧不可见的模板级状态在窗口内变化。
        //     平台无只读接口暴露该状态（config-options/管理页列表均全绿）→ 建链前无法探测，只能在此明确停问。
        //     → exit 4 停问作者：后台核对/重建该模板（重建致 ID 变化 → 同步改 runner/account.mjs L1_NB_TPL.知乎），禁重跑禁换路（AGENTS.md 红线 1）。
        //   ②「请等待微信审核通过」=作品/小程序微信审核中（约 3-4h）→ 稍后补跑该本安全（同名预检幂等不重复建链），仍按 exit 6 呈报。
        if (created.status === 400 && rawBody.includes('400400') && rawBody.includes('充值模版绑定失败')) {
          console.error(`STOP: 充值模板 ${tpl.id}「${tpl.name}」被创建接口拒绝（400400 充值模版绑定失败）——平台侧模板级内部状态异常`);
          console.error('  已排除（2026-11-01 零写入追证）：模板未删/未封禁/绑定小程序正确（管理页+接口全字段正常）；书与新书窗口期无关（同秒上架他书同窗口建链成功）；同 app 其它模板可用。');
          console.error(`  人工步骤：知乎后台「充值模板管理」核对/重建 ID ${tpl.id}「${tpl.name}」；若重建致 ID 变化 → 同步改 runner/account.mjs L1_NB_TPL.知乎（现 A=B=28365·1103NB换号）`);
          console.error('  禁重跑：同参重发必然同错；本本待作者处理该模板后另行明令补跑（同名预检幂等，不重复建链）');
          process.exit(4);
        }
        if (created.status === 400 && rawBody.includes('400400') && rawBody.includes('微信审核')) {
          console.error('STOP: 平台提示微信审核中（提交后约 3-4 小时）→ 审核通过后补跑该本即可（同名预检幂等，安全）');
          process.exit(6);
        }
        process.exit(6);
      }
      const D = created.json.data || {};
      console.error(`创建成功：广告ID=${D.adLinkId || D.ad_link_id} 链接=${(D.adLink || D.ad_link || '').slice(0, 80)}...`);

      console.error('[stage] verify');
      let hit = null;
      // 2026-10-24 扩窗：8×8s≈64s 仍等不到列表索引（batch-20261024-2006《弹幕之外》创建成功回 id 但 64s 内回查未命中实证）→ 20×8s=160s
      // 2026-11-02：同名多行（12h 窗外重建后旧链并存）→ 取 created_at 最新一条裁决，废除「>1 行 exit 4」（否则重建后必停问）
      for (let i = 0; i < 20; i++) {
        const after = await api(`/api/km-agent/ad-links?ad_link_name=${encodeURIComponent(LINK_NAME)}&offset=0&limit=20`);
        const rows = (after.json?.data || []).filter(x => x.ad_link_name === LINK_NAME && String(x.work_id) === String(W.work_id))
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        if (rows.length >= 1) {
          hit = rows[0];
          if (rows.length > 1) console.error(`回查命中 ${rows.length} 同名行 → 取 created_at 最新 ${hit.ad_link_id}（${hit.created_at}）`);
          break;
        }
        await sleep(8000);
      }
      if (!hit) { console.error('回查未命中刚建链接（链大概率已落库）→ 停问作者；重跑安全：前置同名预检会复用不重建（2026-10-24 注）'); process.exit(4); }
      HO = {
        bookName: BOOK, workId: String(W.work_id), sectionId: String(SECTION_ID),
        chapterTotal: W.section_count, wordCount: W.word_count,
        fgId: hit.ad_link_id, promoteUrl: hit.ad_link, promoteUrlPath: hit.ad_link_url,
        appId, appName: hit.app_name, appTypeName: hit.app_type_name,
        mediaChannel: hit.media_channel, callbackRule: hit.callback_rule_name, paymentTemplate: hit.payment_template_name,
        linkName: LINK_NAME, namingCode: `【T${holder()}-B${ncBook(BOOK)}-P知乎-PF中短-E${edan()}-FG${hit.ad_link_id}】`,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(HANDOFF_U, JSON.stringify(HO, null, 1));
      console.error('✅ 一阶段完成 → ' + HANDOFF_U.pathname);
    }
  }
  if (!HO && NO_SUBMIT) {
    console.error(JSON.stringify({ bookName: BOOK, workId: W.work_id, sectionId: SECTION_ID, chapterTotal: W.section_count, wordCount: W.word_count, linkName: LINK_NAME, payload, noSubmit: true }));
  }
}

// 跳过一阶段（或零写入档没建）时，读既有 handoff 供二/四阶段用（含主体校验）
if (!HO) {
  HO = loadHandoff();
  if (HO) console.error(`读既有 handoff：FG=${HO.fgId}`);
}

// 规则 A（起始付费章/标号）已前移至查书后统一算（见「规则 A」段，2026-11-02 充值按标号分档所需），此处不再重复定义。

// ══════════ 二阶段：ocean-add 商品上库（平台无关，复用巨量商品库） ══════════
if (WANT2) {
  console.error(`── 二阶段 ocean-add：《${BOOK}》起始付费章=${firstPaid} 总章节=${W.section_count} 差值=${diff} 标号=${biao}（minPriceLevel=${biao === '1' ? 10 : 30}） ──`);
  const env2 = { ...process.env, OCEAN_PLATFORM: '知乎' }; // 2026-10-23 作者令：版权方=书单平台名（本链=知乎）、作者=佚名，缺了 ocean-add 白名单 exit 1
  if (NO_SUBMIT) env2.DRY = '1';
  // 男女频（作者令 2026-10-14「默认女频」）：显式置「女」而非留空——ocean-add 取值链是 OCEAN_GENDER || LEDGER_GENDER，
  // 留空会让知乎书名若与掌阅/宜阅账本撞名时被账本带成男频；ZH_GENDER=男 才翻男频
  env2.OCEAN_GENDER = process.env.ZH_GENDER === '男' ? '男' : '女';
  const r2 = spawnSync(process.execPath, [fileURLToPath(new URL('./ocean-add.mjs', import.meta.url)), BOOK, String(firstPaid), biao], {
    stdio: 'inherit', env: env2, timeout: 600000
  });
  if (r2.status !== 0) { console.error(`ocean-add 退出码 ${r2.status}，停下问作者`); process.exit(r2.status == null ? 2 : r2.status); }
  console.error('✅ 二阶段完成' + (NO_SUBMIT ? '（DRY 预演，未保存）' : ''));
}

// ══════════ 四阶段：cl-run4 创量存策略 ══════════
if (WANT4) {
  if (!HO || !HO.fgId || !HO.promoteUrl) {
    console.error(`缺 handoff（FG/推广链接），四阶段无法起跑——先跑一阶段或确认 tmp/zh-handoff-<书名>${isB() ? '-b' : ''}.json 存在，停问作者`);
    process.exit(4);
  }
  console.error(`── 四阶段 cl-run4：《${BOOK}》FG=${HO.fgId} 平台=知乎 → 存为新策略${NO_SUBMIT ? '（CL_NO_SAVE 预演）' : ''} ──`);
  const env4 = { ...process.env };
  if (NO_SUBMIT) env4.CL_NO_SAVE = '1';
  env4.CL_BOOK_FULL = String(BOOK || '').trim(); // 2026-11-05 作者令「策略名书名全称」：本路给的是命名码（B 段已截 8 字）→ 显式补全名
  const r4 = spawnSync(process.execPath, [fileURLToPath(new URL('./cl-run4.mjs', import.meta.url)), HO.namingCode, HO.promoteUrl], {
    stdio: 'inherit', env: env4, timeout: 900000
  });
  if (r4.status !== 0) { console.error(`cl-run4 退出码 ${r4.status}，停下问作者`); process.exit(r4.status == null ? 2 : r4.status); }
  console.error(NO_SUBMIT ? '✅ 四阶段 VAR 段完成（CL_NO_SAVE 预演，**未保存策略**）；素材/预览/提交=人工段' : '✅ 四阶段 VAR 段完成（已存为新策略）；素材/预览/提交=人工段');
}

// V3 网关契约 → **stdout**（网关 parseL1Output 只读 stdout 且只认中文键：命名码/推广ID/推广链接/首个付费章/标号/男女频；
// 进度日志一律在 stderr，勿混）。缺此行则 V3 批全判 l1:output-parse-fail（2026-10-14 知乎首接网关实测静态审出）
if (HO) {
  console.log(JSON.stringify({
    '书名': BOOK,
    '命名码': HO.namingCode,
    '推广ID': HO.fgId,
    '推广链接': HO.promoteUrl,
    '首个付费章': firstPaid,
    '标号': biao,
    '男女频': process.env.ZH_GENDER === '男' ? '男频' : '女频'
  }));
}
if (HO) console.error(JSON.stringify({ fgId: HO.fgId, namingCode: HO.namingCode, promoteUrl: HO.promoteUrl }, null, 1));
console.error(`✅ 知乎链完成（ZH_STAGES=${process.env.ZH_STAGES || '1'}${NO_SUBMIT ? '，零写入档' : ''}）`);
// 2026-10-28 根治（batch-20261028-0150-b t02-nb 实锤：exit 0 但网关 outLen=0 → l1:output-parse-fail）：
//   stdout 是管道（异步写），console.log 后立即 process.exit(0) 会截断未刷出的契约（同代码 std 出373B、
//   nb 出 0B 的偶发竞态）。等 stdout 排空后再退，契约必达网关。
process.stdout.write('', () => process.exit(0));
