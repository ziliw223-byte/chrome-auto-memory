// runner/fq-api2.mjs —— 番茄一阶段「纯 fetch 档」跑手（2b 改造：去 DOM 化，页面只签名、node 执行）
// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-09 作者令「都做」立项（REA 逆向实证：请求级纯 fetch 重放 ✅ 可行——签名 URL+cookie+页面同款头可脱浏览器复用、
//   可重复重放；a_bogus 绑 (查询,UA)、msToken 由 SDK 换取，换参数需新签名）→ 本跑手用【签名 oracle】架构：
//   小号标签页只负责对任意请求生成 msToken+a_bogus（bdms SDK 自动钩 fetch），
//   CDP Fetch 域在网络层截获**已签名请求**后立即 failRequest（页面零真实流量）→ node 侧纯 fetch 携 cookie+同款头执行。
//   相比 fq-create1.mjs：删除全部 DOM 点击/键入/抽屉表单（arco 真实键入/release 穿透/两段确认等坑整体消失），
//   读写全走已逆向的 6 接口契约（memories/番茄平台.md P0 契约表）。
//
// ⚠️ 与 RULES.md §2「番茄暂留逐本串行……fetch 化=逆向平台签名不碰（A 案）」存在冲突：
//   本文件为 2026-11-09 作者现场令「都做」的产物，属并行实验档；**切命令表/接 jz1 前须作者终裁**。
//   fq-create1.mjs 原样保留为生产档，本文件未接 panel。
//
// 契约（与 fq-create1 逐键一致）：stdout 单行中文 JSON {书名/命名码/推广ID/推广链接/首个付费章/标号/男女频}，日志全 stderr。
// 退出码：0 成功 / 2 连接·签名·写入·回查异常 / 3 未登录 / 4 回传或充值模板候选未命中 / 5 无可用精确同名本（含 ID 反查失败）
//         / 6 无应用 / 8 付费节点越界停问（≥30min 放行重建、<30min 回放复用；FQ_REUSE=1 强制回放）
// env：FQ_BOOK_ID / FQ_REUSE / FQ_DRY / FQ_MARK / FQ_APP_NAME / FQ_CB_NAME / FQ_RC_NAME / FQ_LINK_NAME /
//      FQ_TOTAL_PRICE / FQ_KW_PRICE / FQ_GENDER / FQ_FIRST_PAID / FQ_OPERATOR?（取 holder()）/ FQ_PORT /
//      FQ_ROUNDS(6) / FQ_MAX_PAGE(12) / FQ_PAYNODE_CSV / FQ_BUDGET_S(540) / L1_CHAIN(std|nb)
// DRY：set_price / promotion/create 一律不发（打印 payload 即止）；读接口照发（只读零写入）。
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ncBook } from './nc.mjs';
import { holder, edan, portOf, acc, isB, miniappOf, assertDNotRunning, FQ_C, chanSfx } from './account.mjs';
import { l1Callback, l1Recharge } from './l1-params.mjs';
// 2026-11-13 C·常规 cid-2 双档（spec §3 #1b/#4/#5）：单源=account.chanSfx()（同判据：C + 非nb + L1_ACC_SET=cid-2）
//   ① _cInj 的 CB/RC 两键改取 std2（否则 env 注入把 std2 静默遮蔽=错值建链不报错）
//   ② 链名尾拼 -c2（防与 C·NB 同名被 30min 预检互吞）③ handoff 文件名加 c2 分键（防同书跨池回放错契约）
const CID2 = chanSfx() === '-c2';
import { L1_DUP_WIN_MS } from './l1dup.mjs';
assertDNotRunning('fq-api2');

const FQ_BID = String(process.env.FQ_BOOK_ID || '').trim();
let BOOK = process.argv[2] || '';
if (!BOOK && !FQ_BID) { console.error('用法: node runner/fq-api2.mjs "书名"（或书名传空 + FQ_BOOK_ID=<book_id> 按ID反查书名）'); process.exit(2); }

const PORT = +(process.env.FQ_PORT || portOf(9234));
const BASE = 'https://www.changdupingtai.com';
const OPEN_U = `${BASE}/sale/monitor/center`;
const T0 = Date.now();
const BUDGET_MS = +(process.env.FQ_BUDGET_S || 540) * 1000;
const walkedPgs = [];
let interrupt = null;
const die = async (code, ...msgs) => {
  for (const m of msgs) console.error(String(m));
  await new Promise(res => process.stdout.write('', res)); // stdout 排空再退（同 fq-create1 口径）
  process.exit(code);
};
const checkBudget = async (what) => {
  if (Date.now() - T0 <= BUDGET_MS) return;
  const used = Math.round((Date.now() - T0) / 1000);
  await die(2, `时间预算耗尽 FQ_BUDGET_S=${BUDGET_MS / 1000}s 已用=${used}s 已扫页=[${walkedPgs.join(',')}] 中断=${interrupt ? `第${interrupt}页` : '否'} 发生于${what} → 停问作者`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── C 档注入 + 五值守卫（与 fq-create1 同源语义）──
if (acc() === 'C') {
  const _cInj = { FQ_APP_NAME: FQ_C.APP_NAME, FQ_CB_NAME: (CID2 ? ((l1Callback('番茄', 'C', 'std') || {}).name || '') : FQ_C.CB_NAME), FQ_RC_NAME: (process.env.L1_CHAIN === 'nb' ? ((l1Recharge('番茄', 'C', 'nb', '2') || {}).name || '') : CID2 ? ((l1Recharge('番茄', 'C', 'std', '2') || {}).name || '') : FQ_C.RC_NAME), FQ_TOTAL_PRICE: FQ_C.TOTAL_PRICE, FQ_KW_PRICE: FQ_C.KW_PRICE }; // 与 fq-api3 同改 2026-11-10；2026-11-13 cid-2：CB/RC 优先取 std2（经 l1Chain 自动走 std2），cid-1 逐字节保持 FQ_C.*（spec §3 #1b）
  for (const [k, v] of Object.entries(_cInj)) if (v && !process.env[k]) process.env[k] = String(v);
}
const APP_NAME = process.env.FQ_APP_NAME || miniappOf('番茄') || '跃雾小说';
const E段 = edan('番茄');
const OPERATOR = holder();
const sanitizeName = s => String(s).replace(/[^一-龥a-zA-Z0-9-]/g, '');
let LINK_NAME_RAW = '', LINK_NAME = '';
const CB_NAME = process.env.FQ_CB_NAME || (l1Callback('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {}).name || 'roi';
const FQ_MARK_V = String(process.env.FQ_MARK || '2');
const RC_NAME = process.env.FQ_RC_NAME || (l1Recharge('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std', FQ_MARK_V) || {}).name
  || (process.env.L1_CHAIN === 'nb' || acc() === 'B' ? '抖小-xzl' : (FQ_MARK_V === '2' ? '抖大B-wzl' : '抖大A-wzl'));
const TOTAL_PRICE = process.env.FQ_TOTAL_PRICE || (isB() ? '6.9' : '19.9');
const KW_PRICE = process.env.FQ_KW_PRICE || (isB() ? '2' : '4');
if (acc() === 'C') {
  const _need = [['FQ_APP_NAME', process.env.FQ_APP_NAME], ['FQ_CB_NAME', process.env.FQ_CB_NAME], ['FQ_RC_NAME', process.env.FQ_RC_NAME], ['FQ_TOTAL_PRICE', process.env.FQ_TOTAL_PRICE], ['FQ_KW_PRICE', process.env.FQ_KW_PRICE]].filter(([, v]) => !v).map(([k]) => k);
  if (_need.length) { console.error(`C 档番茄配置未回填（作者未给定，2026-10-29 守卫）：缺 ${_need.join('/')} → exit 4 停问；禁回落 A 档`); process.exit(4); }
}
const DRY = process.env.FQ_DRY === '1';
const GENDER = process.env.FQ_GENDER || '女频';
const FIRST_PAID = String(process.env.FQ_FIRST_PAID || '1');
const MARK = FQ_MARK_V;
const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp');
const CSV_PATH = process.env.FQ_PAYNODE_CSV || path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', '番茄-付费节点.csv');
const CHAIN_NB = process.env.L1_CHAIN === 'nb';
let HF = '';
const bakeNames = () => {
  LINK_NAME_RAW = process.env.FQ_LINK_NAME || `${E段}-${OPERATOR}-${BOOK}${chanSfx()}`; // 2026-11-13 cid-2 尾标 -c2（cid-1/NB/A/B 恒空=零扰动）
  LINK_NAME = sanitizeName(LINK_NAME_RAW);
  HF = path.join(TMP, `fq-handoff-${acc()}-${CHAIN_NB ? 'nb-' : ''}${CID2 ? 'c2-' : ''}${BOOK}.json`); // 2026-11-13 cid-2 handoff 分键（防同书跨池 30min 回放错契约）
};

// ── 0) handoff 回放（与 fq-create1 逐语义一致）──
const replayHandoff = async (why) => {
  const hf0 = HF;
  if (!fs.existsSync(hf0)) await die(5, `回放：handoff 不存在 ${hf0} → 该书本链没跑过一阶段，停问作者（禁猜禁建链）`);
  let h = null;
  try { h = JSON.parse(fs.readFileSync(hf0, 'utf8')); } catch (e) { await die(2, `回放：handoff 解析失败 ${hf0}`); }
  if (String(h.书名) !== BOOK) await die(2, `回放：handoff 书名不符（${h.书名} ≠ ${BOOK}）→ 停问作者`);
  if (!h.推广ID || !String(h.推广链接 || '').startsWith('pages/')) await die(2, `回放：handoff 缺推广ID或链接非 pages/ → 停问作者`);
  const namingCode = h.命名码 || `【T${holder()}-B${ncBook(BOOK)}-P番茄-PF中短-E${edan('番茄')}-FG${h.推广ID}】`;
  console.error(`✅ 番茄一阶段【${why}】${BOOK}（零写入：链/价均用已有真值）FG=${h.推广ID} 链名=${h.链名 || '—'} 收费=${JSON.stringify(h.收费 || {})}`);
  console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: String(h.推广ID), 推广链接: String(h.推广链接), 首个付费章: String(h.首个付费章 || '1'), 标号: String(h.标号 || '2'), 男女频: String(h.男女频 || '女频') }));
  await new Promise(res => process.stdout.write('', res));
  process.exit(0);
};
const preflight = async () => {
  bakeNames();
  console.error(`审题: 书=《${BOOK}》 端口=${PORT} 应用=${APP_NAME} 链=${CHAIN_NB ? 'NB(充值=抖汐-xzl)' : '常规'} 链名=${LINK_NAME} 回传=${CB_NAME} 充值=${RC_NAME} ${DRY ? '【零写入 DRY 档】' : '【真写档】'} 【fq-api2 纯fetch档】`);
  if (LINK_NAME !== LINK_NAME_RAW) console.error(`  ⚠️ 链名已按平台规则清洗（去非法字符）: ${LINK_NAME_RAW} → ${LINK_NAME}`);
  if (process.env.FQ_REUSE === '1') await replayHandoff('复用档');
  const hfPrev = HF;
  if (fs.existsSync(hfPrev)) {
    const ageMs = Date.now() - fs.statSync(hfPrev).mtimeMs;
    if (ageMs < L1_DUP_WIN_MS) {
      console.error(`  [30min窗] 《${BOOK}》上次 handoff 距今仅 ${(ageMs / 3600e3).toFixed(1)}h（<30min）→ 自动复用（回放契约）`);
      await replayHandoff('30min窗内自动复用');
    } else {
      console.error(`  [30min窗] 上次 handoff 距今 ${(ageMs / 3600e3).toFixed(1)}h ≥30min → 放行重建（旧链保留）`);
    }
  }
};

// ── 0.5) 付费节点表（同 fq-create1）──
let PAYNODE = null;
if (fs.existsSync(CSV_PATH)) {
  PAYNODE = new Map();
  const txt = fs.readFileSync(CSV_PATH, 'utf8').trim().split(/\r?\n/);
  for (let i = 1; i < txt.length; i++) {
    const c = txt[i].split(',');
    if (!c[0]) continue;
    const key = String(Number(c[0]));
    if (!PAYNODE.has(key)) PAYNODE.set(key, { 拆章字数: +c[2], 节点: +c[3] });
  }
  console.error(`  付费节点表: ${CSV_PATH}（${PAYNODE.size} 条）`);
} else {
  console.error(`  ⚠️ 付费节点表不存在: ${CSV_PATH}（章数>1 的书将全部 exit 5）`);
}

// ═════════════════════════ 签名 oracle（页面签名 → node 执行）═════════════════════════
// 小号标签自持：恒开新标签、用完 /json/close，不碰既有标签。
// CDP Fetch 域截获 /novelsale/ 下已签名请求 → 记录 (URL,headers,body) → failRequest（页面零真实流量）→ node 纯 fetch 复刻执行。
// ⚠ 2026-11-09 fq-oracle-probe 实证（⑥⑦⑧⑨ 对照）：合成请求**必须带 5 个业务上下文头**
//   aduserid / agw-js-conv(str) / appid / apptype / distributorid（=axios 层由 AppInfo+用户态注入），
//   缺任一 → 服务端 4000「参数错误」（签名本身无恙——⑥ 同签名改 page_index 照样过）；
//   业务头值：appid/apptype/distributorid 取自应用命中行，aduserid/agw-js-conv 从页面自发流量收割。
let ws, wsId = 0; const pend = new Map();
let TAB = null;
let CAPQ = null;       // 当前等待的捕获（pathname 匹配制，防应用自发请求串单）
let EXPECT = null;     // 当前期待的 pathname
const BIZ = { aduserid: '', 'agw-js-conv': 'str' }; // 业务头（收割补全）
const CTX = {}; // 应用上下文三头（应用命中后注入：appid/apptype/distributorid）
const harvestBiz = (hdrs) => {
  for (const [k, v] of Object.entries(hdrs || {})) {
    const lk = k.toLowerCase();
    if (['aduserid', 'agw-js-conv'].includes(lk) && v) BIZ[lk] = String(v);
  }
};
const send = (m, p = {}) => new Promise((res, rej) => {
  const i = ++wsId;
  const to = setTimeout(() => { pend.delete(i); rej(new Error('cdp-send-timeout')); }, 15000); // 竞速闸（fq-create1 同款病：ws 卡死→pend 永不 settle→整跑手永挂，2026-11-09 僵尸实锤）
  pend.set(i, (r) => { clearTimeout(to); res(r); });
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
});
const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('evalJS EXC'); return r.result?.result?.value; };

async function oracleInit() {
  try { const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(5000) }); if (!ok.ok) throw 0; }
  catch (e) { await die(2, `端口 ${PORT} CDP 不可达 → 先跑 ensure-port.mjs ${PORT}（fq-api2 exit 2）`); }
  try { TAB = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(OPEN_U)}`, { method: 'PUT', signal: AbortSignal.timeout(15000) })).json(); }
  catch (e) { await die(2, `小号标签开启失败: ${e.message}`); }
  ws = new WebSocket(TAB.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws 连接失败')); }).catch(async (e) => { await die(2, `小号标签 ws 连接失败: ${e.message}`); });
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (m.method === 'Fetch.requestPaused') {
      const p = m.params || {};
      const u = String((p.request && p.request.url) || '');
      const pn = (() => { try { return new URL(u).pathname; } catch { return ''; } })();
      harvestBiz(p.request && p.request.headers);
      if (/\/novelsale\//.test(u) && EXPECT && pn === EXPECT && !CAPQ) {
        CAPQ = { url: u, method: String((p.request && p.request.method) || 'GET'), headers: (p.request && p.request.headers) || {}, postData: (p.request && p.request.postData) || null };
        try { await send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }); } catch {}
      } else {
        // 非期待路径=应用自发流量（公告等）→ 放行 + 收割业务头，绝不拦（拦了会污染页面态）
        try { await send('Fetch.continueRequest', { requestId: p.requestId }); } catch {}
      }
    }
  };
  try {
    await send('Network.enable');
    await send('Fetch.enable', { patterns: [{ urlPattern: '*://www.changdupingtai.com/novelsale/*' }] });
  } catch (e) { await die(2, `CDP 域启用失败: ${e.message} → 停问作者`); }
  // 等小号标签落到平台源（about:blank 期间 fetch 不可用）
  let href = '';
  for (let i = 0; i < 30 && !/changdupingtai\.com/.test(href); i++) { await sleep(700); try { href = String(await ev('location.href')); } catch {} }
  if (!/changdupingtai\.com/.test(href)) await die(2, `小号标签未落到平台源（${String(href).slice(0, 80)}）`);
  if (/\/login/.test(href)) await die(3, `⚠️ 当前落在登录页 → 会话未登录，需作者有头登录后重跑`);
  // ⚠ 等 bdms 签名 SDK 装载完成（sdk-glue 异步拉 bdms；未装钩时合成 fetch 不会被签名 → 4000）
  //   2026-11-09 fq-oracle-probe 实证：SDK 就绪后 裸fetch/XHR/带头fetch 四变体全部被签 msToken+a_bogus
  let sdkReady = false;
  for (let i = 0; i < 24 && !sdkReady; i++) {
    const sdk = await ev(`typeof window.bdms + '|' + typeof window.use`).catch(() => 'err');
    sdkReady = /object|function/.test(String(sdk));
    if (!sdkReady) await sleep(500);
  }
  if (!sdkReady) await die(2, `bdms 签名 SDK 12s 未就绪 → 停问作者（合成请求无法签名，禁裸发防 4000）`);
  // 收割 aduserid（业务头）：等页面自发 /novelsale/ 流量 ≤10s；无则导航列表页逼自发请求（只读零写入）
  for (let i = 0; i < 20 && !BIZ.aduserid; i++) await sleep(500);
  if (!BIZ.aduserid) {
    console.error('  aduserid 未从自发流量收割到 → 导航列表页逼应用自发请求');
    try { await send('Page.navigate', { url: `${BASE}/sale/novel/list?permission_statuses=3%2C4&search_type=2&page_index=0&page_size=10` }); } catch {}
    for (let i = 0; i < 24 && !BIZ.aduserid; i++) await sleep(500);
  }
  if (!BIZ.aduserid) await die(2, `业务头 aduserid 未收割到（页面自发流量缺失）→ 停问作者（缺业务头必 4000 参数错误）`);
  console.error(`签名 oracle 就绪（${href.slice(0, 60)}；bdms SDK 已装载；业务头 aduserid=已收割 agw-js-conv=${BIZ['agw-js-conv']}）`);
}

// signSend：让页面对 (method,path,body) 签名 → 网络层截获 → node 纯 fetch 执行 → 回 {status,json,text}
async function signSend(label, method, urlPath, body) {
  await checkBudget(label);
  const pn = new URL(urlPath, BASE).pathname;
  for (let attempt = 0; attempt < 3; attempt++) {
    CAPQ = null; EXPECT = pn;
    const init = { method: method.toUpperCase(), credentials: 'include', headers: {
      'accept': 'application/json, text/plain, */*',
      'aduserid': BIZ.aduserid, 'agw-js-conv': BIZ['agw-js-conv'] || 'str',
      ...CTX,
    } };
    if (body != null) { init.headers['Content-Type'] = 'application/json'; init.body = body; }
    try { ev(`fetch(${JSON.stringify(urlPath)}, ${JSON.stringify(init)}).then(()=>{}).catch(()=>{})`).catch(() => {}); } catch {}
    for (let i = 0; i < 80 && !CAPQ; i++) await sleep(250);
    EXPECT = null;
    if (!CAPQ) { interrupt = label; await die(2, `签名截获超时（${label} ${method} ${String(urlPath).slice(0, 80)}）→ 停问作者（页面签名链未出请求，禁裸发防 4000/5000）`); }
    if (/msToken=/.test(CAPQ.url) || attempt === 2) break; // 未被签名（SDK 钩子竞态）→ 退避重触发
    console.error(`  [oracle] ${label}: 截获但未签名（第${attempt + 1}次）→ 0.8s 后重触发`);
    await sleep(800);
  }
  // 头过滤：去伪头/逐跳头；非 ASCII 值 latin1 字节透传（字节系 cookie 值带中文的老坑）
  const hs = {};
  for (const [k, v] of Object.entries(CAPQ.headers)) {
    const lk = k.toLowerCase();
    if (lk.startsWith(':') || ['host', 'content-length', 'connection', 'accept-encoding'].includes(lk)) continue;
    hs[k] = Buffer.from(String(v), 'utf8').toString('latin1');
  }
  const ctl = AbortSignal.timeout(25000);
  let r;
  try { r = await fetch(CAPQ.url, { method: CAPQ.method, headers: hs, body: CAPQ.method === 'GET' ? undefined : (CAPQ.postData ?? body), redirect: 'manual', signal: ctl }); }
  catch (e) { interrupt = label; await die(2, `node fetch 异常（${label}）: ${e.message} → 停问作者`); }
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  console.error(`  [oracle] ${label}: ${CAPQ.method} ${new URL(CAPQ.url).pathname} → status=${r.status} code=${json && json.code}${json && json.message ? ' msg=' + String(json.message).slice(0, 40) : ''} 截获头=[${Object.keys(CAPQ.headers).map(x => x.toLowerCase()).filter(x => !x.startsWith(':')).join(',')}]`);
  return { status: r.status, json, text };
}

// ═════════════════════════ API 契约层（P0 六接口）═════════════════════════
const rowsOf = (j) => {
  const d = (j && j.data) !== undefined ? j.data : j;
  if (Array.isArray(d)) return d;
  for (const src of [d, j]) {
    if (src && typeof src === 'object') {
      for (const k of ['list', 'items', 'records', 'config_list', 'template_list', 'recharge_template_list']) if (Array.isArray(src[k])) return src[k];
    }
  }
  return [];
};

async function getPackages() {
  const r = await signSend('应用清单', 'GET', '/novelsale/distributor/get_available_packages/v2/');
  if (r.json && +r.json.code === 4001) await die(3, `应用清单 4001 "User not login" → 会话未登录，需作者有头登录后重跑`);
  const apps = [];
  for (const arr of Object.values((r.json && r.json.available_packages) || {})) for (const a of arr || []) apps.push(a);
  return apps;
}

async function detailBook(bid) {
  const r = await signSend(`详情 ${bid}`, 'GET', `/novelsale/distributor/content/book/detail/v1/?book_id=${bid}`);
  return (r.json && r.json.data) || null;
}

async function chapterInfo(bid) {
  const r = await signSend(`章节 ${bid}`, 'GET', `/novelsale/distributor/content/chapter/info/v1?book_id=${bid}&page_index=0&page_size=20`);
  const first = rowsOf(r.json)[0];
  return first && first.item_id ? String(first.item_id) : '';
}

async function searchBooks(query, pageIndex) {
  const r = await signSend(`搜书 p${pageIndex}`, 'GET', `/novelsale/distributor/content/book/list/v1?permission_statuses=3,4&search_type=2&query=${encodeURIComponent(query)}&page_index=${pageIndex}&page_size=10`);
  return { rows: rowsOf(r.json), raw: r.json };
}

async function listCallbacks() {
  const r = await signSend('回传配置', 'GET', '/novelsale/distributor/ad_callback_config/config_list/v1/?page_index=0&page_size=50&media_source=1');
  const rows = rowsOf(r.json);
  if (!rows.length) console.error(`  [响应形态] config_list: ${String(r.text).slice(0, 300)}`);
  return rows;
}

async function listRecharge(bid) {
  const r = await signSend('充值模板', 'GET', `/novelsale/distributor/template/get_recharge_template_list/v2?page_index=0&page_size=50&book_id=${bid}`);
  const rows = rowsOf(r.json);
  if (!rows.length) console.error(`  [响应形态] recharge_template: ${String(r.text).slice(0, 300)}`);
  return rows;
}

// 写接口：DRY 一律不发（打印 payload 即止）；真写档经 oracle 签名后 node 执行
async function setPrice(payload) {
  const body = JSON.stringify(payload);
  if (DRY) { console.error(`  【DRY 档】set_price 不发（payload: ${body}）`); return { json: { code: 0, data: {} } }; }
  const r = await signSend('自定义收费(set_price)', 'POST', '/novelsale/distributor/book/set_price/v1', body);
  return r;
}

async function createPromotion(payload) {
  const body = JSON.stringify(payload);
  if (DRY) { console.error(`  【DRY 档】promotion/create 不发（payload: ${body}）`); return { json: { code: 0, data: {} } }; }
  const r = await signSend('建链(promotion/create)', 'POST', '/novelsale/distributor/promotion/create/v1', body);
  return r;
}

// ═════════════════════════ 主流程 ═════════════════════════
await oracleInit();
if (BOOK) await preflight();

// 应用清单 + 登录判据 + 应用命中
const apps = await getPackages();
const acands = apps.filter(a => String(a.app_name) === APP_NAME);
if (!acands.length) await die(6, `应用清单无 ${APP_NAME}（候选: ${apps.map(a => a.app_name).join('、') || '空'}）→ exit 6 停问`);
const app = acands.find(a => +a.novel_genre_tag === 2) || acands[0];
console.error(`应用命中: ${app.app_name} app_type=${app.app_type} app_id=${app.app_id} distributor_id=${app.distributor_id} 长短篇tag=${app.novel_genre_tag}`);
CTX.appid = String(app.app_id); CTX.apptype = String(app.app_type); CTX.distributorid = String(app.distributor_id); // 业务头三元组（⑨ 实证必带）

// ── 纯ID行：按 FQ_BOOK_ID 详情接口反查书名（fq-create1 同语义：三路兜底收敛为 detail API 主路 + 失败停问）──
if (!BOOK) {
  const d = await detailBook(FQ_BID);
  const nm = d && d.book_name ? String(d.book_name) : '';
  if (!nm) await die(5, `ID 反查书名失败：FQ_BOOK_ID=${FQ_BID} 详情接口未回书名 → 停问作者（纯ID行无书名可回落，禁猜）`);
  BOOK = nm;
  console.error(`[ID反查] FQ_BOOK_ID=${FQ_BID} → 《${nm}》`);
  await preflight();
}

// ── 搜书：多轮重搜 + 翻页（结果集随机打散 → 跨轮去重收候选）──
const ROUNDS = +(process.env.FQ_ROUNDS || 6);
const MAX_PAGE = +(process.env.FQ_MAX_PAGE || 12);
const cands = new Map(); // book_id -> row（首见序）
for (let rd = 1; rd <= ROUNDS; rd++) {
  await checkBudget(`搜书第${rd}轮`);
  for (let pg = 0; pg < MAX_PAGE; pg++) { // 0 基分页（应用 page_index=0=首页，2026-11-09 fq-oracle-probe ⑤ 实证）
    await checkBudget(`搜书第${rd}轮第${pg}页`);
    walkedPgs.push(`${rd}-${pg}`);
    let rows = [];
    try { ({ rows } = await searchBooks(BOOK, pg)); } catch (e) { interrupt = `第${pg}页`; await die(2, `搜书异常: ${e.message}`); }
    if (!rows.length) break;
    if (rd === 1 && pg === 0) console.error(`  [样本] 首页 ${rows.length} 行: ${rows.slice(0, 5).map(x => `${x.book_name || x.name || '?'}(${x.book_id || x.id || '?'}|${x.chapter_amount ?? x.chapter_count ?? '?'}章)`).join('、')}`);
    for (const r of rows) {
      const id = String(r.book_id || '');
      if (!id) continue;
      const exact = String(r.book_name || '') === BOOK;
      const idHit = FQ_BID && id === FQ_BID;
      if ((exact || idHit) && !cands.has(id)) cands.set(id, r);
    }
    if (FQ_BID && cands.has(FQ_BID)) break;
    if (rows.length < 10) break;
  }
  if (FQ_BID && cands.has(FQ_BID)) { console.error(`  已按 FQ_BOOK_ID=${FQ_BID} 命中指定书籍（第${rd}轮）→ 收候选 ${cands.size} 本，不再凑副本`); break; }
}
if (FQ_BID && !cands.has(FQ_BID)) {
  await die(5, `搜索未见作者指定的书籍 ID=${FQ_BID}（书《${BOOK}》，给定 FQ_BOOK_ID 直选档）→ 停问作者（已走查页=[${walkedPgs.join(',')}]）`);
}
if (!cands.size) await die(5, `搜索无精确同名本（书《${BOOK}》）→ 停问作者（已走查页=[${walkedPgs.join(',')}] 中断=${interrupt || '否'}）`);
console.error(`  候选 ${cands.size} 本: ${[...cands.keys()].join('、')}`);

// ── 定候选：FQ_BID 直选；否则同名序取第一本「付费节点可解析」的（章数=1 直接整本模式）──
let picked = null;
for (const [id, r] of cands) {
  if (FQ_BID && id !== FQ_BID) continue;
  const chapters = +(r.chapter_amount ?? r.chapter_count ?? 0);
  const genre = r.genre !== undefined ? +r.genre : undefined;
  const row = { id, name: String(r.book_name || ''), chapters, genre, start: r.start_percentage, root: r.root_book_id, multi: !!r.is_multi_version, raw: r };
  if (chapters === 1) { picked = { ...row, mode: '整本', node: null }; break; }
  const pn = PAYNODE && PAYNODE.get(String(Number(id)));
  if (!pn) { console.error(`  ⚠️ 付费节点表无 ID=${id}（${row.name}，章数=${chapters}）→ 换下一本同名`); continue; }
  if (pn.节点 > chapters) {
    await die(8, `付费节点越界：ID=${id}（${row.name}）章数=${chapters} < 付费节点章节=${pn.节点} → exit 8 停问作者`);
  }
  picked = { ...row, mode: '章节', node: pn.节点 }; break;
}
if (!picked) await die(5, `无可用精确同名本（付费节点表全查不到）：《${BOOK}》候选=[${[...cands.keys()].join(',')}] → 停问作者（表查不到换下一本同名、全查不到停问）`);
if (FQ_BID && picked.name && picked.name !== BOOK) console.error(`  ⚠️ 对照警告：FQ_BOOK_ID=${FQ_BID} 命中书名「${picked.name}」≠ 请求名「${BOOK}」→ 以 ID 为准（jz1 2026-11-09 口径）`);
console.error(`  定候选: ID=${picked.id} 章数=${picked.chapters} mode=${picked.mode}${picked.node ? ` 起始收费章节=${picked.node}` : ''} genre=${picked.genre}`);

// ── 详情补 genre + 章节 item_id（多版本书 chapter/info 对 root 形态恒空 → 双 ID 兜底）──
if (picked.genre === undefined) {
  const d = await detailBook(picked.id);
  if (d && d.genre !== undefined) picked.genre = +d.genre;
}
if (picked.genre === undefined) await die(2, `genre 未取到（book_id=${picked.id}）→ 停问作者`);
let item_id = await chapterInfo(picked.id);
if (!item_id && picked.root && String(picked.root) !== picked.id) item_id = await chapterInfo(String(picked.root));
if (!item_id) await die(2, `章节 item_id 未取到（book_id=${picked.id}，含 root 兜底）→ 停问作者`);
console.error(`  item_id（第一章）= ${item_id}  genre=${picked.genre}`);

// ── 回传/充值模板按名取 id（表单候选未命中=exit 4，同 fq-create1 语义）──
const cbRows = await listCallbacks();
const nameOf = x => String(x.name || x.config_name || x.ad_callback_config_name || x.template_name || x.recharge_template_name || x.recharge_name || '');
const cb = cbRows.find(x => nameOf(x) === CB_NAME);
if (!cb) await die(4, `回传规则「${CB_NAME}」未命中（候选: ${cbRows.map(nameOf).filter(Boolean).join('、') || '空'}）→ exit 4 停问`);
const rcRows = await listRecharge(picked.id);
const rc = rcRows.find(x => nameOf(x) === RC_NAME);
if (!rc) await die(4, `充值模版「${RC_NAME}」未命中（候选: ${rcRows.map(nameOf).filter(Boolean).join('、') || '空'}）→ exit 4 停问`);
const cbId = cb.id ?? cb.config_id ?? cb.ad_callback_config_id;
const rcId = rc.id ?? rc.template_id ?? rc.recharge_template_id;
console.error(`  回传=${CB_NAME}(${cbId}) 充值=${RC_NAME}(${rcId})`);

// ── 写 payload（P0 契约；整本=元→分，千字价恒填不换算；阅读百分比=保持现值）──
let pricePayload;
if (picked.mode === '整本') {
  if (picked.start === undefined || picked.start === null) await die(2, `start_percentage 未取到（book_id=${picked.id}，整本模式需回填「保持现值」值）→ 停问作者`);
  pricePayload = { book_id: picked.id, start_percentage: +picked.start, total_price: Math.round(parseFloat(TOTAL_PRICE) * 100), genre: picked.genre };
} else {
  pricePayload = { book_id: picked.id, short_start_chapter: picked.node, short_thousand_words_price: Math.round(parseFloat(KW_PRICE) * 100), genre: picked.genre };
}
const createPayload = {
  book_id: picked.id, oa_book_store_scene: 2, item_id, promotion_name: LINK_NAME, media_source: 1,
  ad_callback_config_id: cbId, recharge_template_id: rcId, batch_num: 1, landing_info: { landing_type: 1, content_type: 1 },
};
console.error(`  set_price payload: ${JSON.stringify(pricePayload)}`);
console.error(`  建链 payload: ${JSON.stringify(createPayload)}`);

// ── 执行两写（DRY 内部跳过）──
const sp = await setPrice(pricePayload);
if (!DRY && !(sp.json && +sp.json.code === 0)) await die(2, `自定义收费失败: ${String(sp.text).slice(0, 200)} → 停问作者（禁重跑）`);
console.error(`  ✅ 自定义收费已${DRY ? '（DRY 未发）' : '写入'}`);
const cr = await createPromotion(createPayload);
const crj = cr.json || {};
if (!DRY && !(crj && +crj.code === 0)) await die(2, `建链失败: ${String(cr.text).slice(0, 200)} → 停问作者（禁重跑，防重复建链）`);
console.error(`  ✅ 建链${DRY ? '（DRY 未发）' : '已提交'}`);

// ── 回查裁决（同 fq-create1：链名过滤取末条；未命中 → 建链回包兜底；再无 → die 2）──
let fg = String(crj?.data?.promotion_id || '');
let promoUrl = String(crj?.data?.promotion_url || '');
if (DRY) {
  console.error(`  【DRY 档】跳过回查（链未真建）`);
} else {
  let ov = null;
  for (let a = 0; a < 4 && !ov; a++) {
    const rr = await signSend(`回查 p${a + 1}`, 'GET', `/novelsale/distributor/promotion_overview/v1?book_name=${encodeURIComponent(BOOK)}&begin_date=&end_date=&scene=0&page_index=0&page_size=20`);
    try {
      const mine = rowsOf(rr.json).filter(x => String(x.promotion_name || '') === LINK_NAME);
      if (mine.length) ov = mine[mine.length - 1];
    } catch {}
    if (!ov) await sleep(2000);
  }
  if (!ov) {
    const fgc = String(crj?.data?.promotion_id || crj?.data?.id || '');
    const urlc = String(crj?.data?.promotion_url || '');
    if (fgc && urlc.startsWith('pages/')) {
      console.error(`  ⚠️ 回查未命中，采用建链回包真值 promotion_id=${fgc}（请人工在后台核对该链存在）`);
      fg = fgc; promoUrl = urlc;
    } else {
      await die(2, `建后回查未命中链名「${LINK_NAME}」→ 停问作者（禁重跑，防重复建链）`);
    }
  } else {
    fg = String(ov.promotion_id || '');
    promoUrl = String(ov.promotion_url || '');
    console.error(`  回查命中: promotion_id=${fg} url=${String(promoUrl).slice(0, 60)}…`);
  }
}

// ── 固定口径校验 + 产物（同 fq-create1）──
if (!DRY && !promoUrl.startsWith('pages/')) await die(2, `推广链接不是 pages/ 开头（实得 ${String(promoUrl).slice(0, 80)}）→ 停问作者`);
if (!DRY && !/^1879|^1880/.test(fg)) console.error(`⚠️ 推广ID 非 1879/1880 段（${fg}）——照实上报，不停`);
const namingCode = `【T${OPERATOR}-B${ncBook(BOOK)}-P番茄-PF中短-E${E段}-FG${fg || 'DRY'}】`;
const handoff = {
  书名: BOOK, 库书名: picked.name, 命名码: namingCode,
  推广ID: fg, 推广链接: promoUrl,
  首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER,
  书籍id: picked.id, item_id, 章节数: picked.chapters, genre: picked.genre,
  收费: picked.mode === '整本' ? { 模式: '整本', 整本价: TOTAL_PRICE, 阅读百分比: '保持现值' } : { 模式: '章节', 起始收费章节: picked.node, 千字价格: KW_PRICE },
  回传规则: CB_NAME, 充值模板: RC_NAME, 媒体渠道: '巨量引擎',
  链名: LINK_NAME, 应用: { appType: app.app_type, appId: app.app_id, distributorId: app.distributor_id },
  DRY, set_price_payload: JSON.stringify(pricePayload), create_payload: JSON.stringify(createPayload),
  采集于: new Date().toISOString(),
};
if (DRY) {
  console.error(`  【DRY 档】不落 handoff（防污染 30min 防重判据）；内容: ${JSON.stringify(handoff).slice(0, 400)}…`);
} else {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(HF, JSON.stringify(handoff, null, 2));
  console.error(`  handoff → ${HF}`);
}
console.error(`✅ 番茄一阶段建链${DRY ? '（DRY 未真写）' : '完成'}（fq-api2 纯fetch档 FG=${fg || 'DRY'} 链=${LINK_NAME} 收费=${picked.mode === '整本' ? '整本' + TOTAL_PRICE : '第' + picked.node + '章起·千字' + KW_PRICE}）`);
console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: fg, 推广链接: promoUrl, 首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER }));
try { if (TAB && TAB.id) await fetch(`http://127.0.0.1:${PORT}/json/close/${TAB.id}`, { signal: AbortSignal.timeout(5000) }); } catch {}
await die(0);
