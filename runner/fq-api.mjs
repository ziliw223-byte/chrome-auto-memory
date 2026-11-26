#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// 番茄（常读内容分销平台 changdupingtai.com）一阶段·数据采集跑手
// 作者令 2026-10-14/15：「第一阶段加新平台番茄…只需要数据采集层进入第二第四阶段跑通」
//   采集路径（= 页面「数据统计→推广链明细」/sale/data/promote 的真实请求）：
//     GET /novelsale/distributor/promotion_overview/v1?book_name=…&begin_date=…&end_date=…
//   ⚠️ 该接口要 msToken 签名 → 裸 fetch 回 "User not login" → 本跑手让页面自己发请求：
//      一次性小号标签 + CDP addScriptToEvaluateOnNewDocument 挂 XHR/fetch 钩子截响应
//      （作者窗口零打扰；任何退出路径都会关掉小号标签）
// 零写入：只查不改（番茄侧没有任何 POST/提交）
// ─────────────────────────────────────────────────────────────────────────────
// 用法: node runner/fq-api.mjs "书名"
// ENV:
//   FQ_PORT=9234            常驻端口（.fanqie-profile，headless=new；登录救援才临时有头）
//   FQ_APP_NAME=渐吾        目标应用（微信小程序付费网文→渐吾（长篇）→直投）
//   FQ_OPERATOR=汪自立      推广链名称必含（作者令「汪自立（必填）」）
//   FQ_PROMOTION_ID=        同书多条推广链时按 promotion_id 选定（不指定则 exit 4）
//   FQ_BEGIN/FQ_END=        时间窗，缺省=三天内 today-2~today（作者令 2026-10-15「时间窗口应该在三天之内」）
//   FQ_GENDER=女频 FQ_FIRST_PAID=1 FQ_MARK=2   固定口径（作者令 2026-10-15）
//   防重复（作者令 2026-10-16「番茄改成12个小时内不能重复建链接」，判据经作者定点）：
//     同账号同书 fq-handoff-<账号>-<书名>.json 已存在 且 写入距今 <30min → exit 7 阻断；≥30min 放行可重跑
//     （2026-10-16 作者定调「番茄账号都是独立的」→ handoff 按 A/B 账号分键，互不干扰）
//     （本跑手零写入不建链，此为拦截护栏，防同书 30min 内重复走链 → 下游重复商品/重复策略）
// 退出码: 0 成功 / 2 连接·页面·采集异常 / 3 未登录 / 4 多条命中待裁决 /
//         5 未命中（时间窗内无推广链） / 6 应用清单里没有目标应用 /
//         7 防重复：同书 30 分钟内已跑过（30min 内不能重复建链接）
// stdout: 单行中文契约 JSON（进度日志全在 stderr，禁混）
// ─────────────────────────────────────────────────────────────────────────────
import { platformPage } from './login-window-tab.mjs';
import fs from 'node:fs';
import { L1_DUP_WIN_MS } from './l1dup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ncBook } from './nc.mjs';
import { holder, edan, portOf, acc, isB, isT1, miniappOf, assertDNotRunning } from './account.mjs'; // A/B 双账号 2026-10-16；isB/isT1/miniappOf=档位轴 2026-10-21；D 守卫 2026-10-23
assertDNotRunning('fq-api'); // D 未回填 → exit 4（禁用 A 的 APP_NAME/OPERATOR 跑 D）

const BOOK = process.argv[2] || '';
// 2026-10-21 只读枚举档（作者授权）：FQ_LIST_TPL=1 → 只把「充值模板/回传配置」候选表原样打出后 exit 0
//   不查书不建链零写入；书名可省。用法：FQ_LIST_TPL=1 FQ_APP_NAME=<目标小程序> node runner/fq-api.mjs
const LIST_TPL = process.env.FQ_LIST_TPL === '1';
const LIST_APP = process.env.FQ_LIST_APP === '1';
if (!BOOK && !LIST_TPL) { console.error('用法: node runner/fq-api.mjs "书名"（或 FQ_LIST_TPL=1 只读枚举充值/回传候选表）'); process.exit(2); }

const PORT = +(process.env.FQ_PORT || portOf(9234)); // 2026-10-16：ACCOUNT=B → 9274
const BASE = 'https://www.changdupingtai.com';
// 2026-10-15 作者令 A：自动开页/启动 start URL 一律用控制台路由（登录页出生会让「pathname 含 /login 即判失效」的旧判据误炸 exit 3——无头化后实测踩中）
const OPEN_U = `${BASE}/sale/monitor/center`;
const FQ_APP_TYPE = process.env.FQ_APP_TYPE || '';
const APP_NAME = LIST_APP ? '' : (process.env.FQ_APP_NAME || miniappOf('番茄') || '跃雾小说'); // 2026-11-02 作者令番茄 A/B 全换 yifen6149/跃雾小说（原 A=渐吾、B=椰辰读读 作废；miniappOf 已带 l1-params 覆盖）
const OPERATOR = process.env.FQ_OPERATOR || holder(); // A=汪自立 / B=向子龙（推广链名称必含主体，2026-10-16 双账号）
const PROMO_ID_ARG = process.env.FQ_PROMOTION_ID || '';
const GENDER = process.env.FQ_GENDER || '女频';
const FIRST_PAID = String(process.env.FQ_FIRST_PAID || '1');
const MARK = String(process.env.FQ_MARK || '2');
const p2 = n => String(n).padStart(2, '0');
const dstr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => dstr(new Date());
// 缺省=三天之内（作者令 2026-10-15「时间窗口应该在三天之内」→ today-2 ~ today）
const BEGIN = process.env.FQ_BEGIN || dstr(new Date(Date.now() - 2 * 864e5));
const END = process.env.FQ_END || today();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp');

console.error(`审题: 书=《${BOOK || '(枚举档·不查书)'}》 端口=${PORT} 应用=${APP_NAME} 必含=${OPERATOR} 时间窗=${BEGIN}~${END}${PROMO_ID_ARG ? ` 指定推广ID=${PROMO_ID_ARG}` : ''}${LIST_TPL ? ' 【只读枚举档 FQ_LIST_TPL=1】' : '（零写入档：一阶段纯采集）'}`);

// ── 0) 防重复：同书 30 分钟内不能重复建链接（作者令 2026-10-16；判据经作者定点＝同书 handoff 已跑过）──
// 本跑手零写入不建链 → 做成拦截护栏：handoff 存在且写入距今 <30min 即阻断，防同书 30min 内重复走链
// （放最前：在开小号标签/导航之前拦，零副作用；30min 窗口外重跑放行）
{
  const hfPrev = path.join(TMP, `fq-handoff-${acc()}-${BOOK}.json`); // 2026-10-16 按账号分键
  if (fs.existsSync(hfPrev)) {
    const ageMs = Date.now() - fs.statSync(hfPrev).mtimeMs;
    const ageH = ageMs / 3600e3;
    if (ageMs < L1_DUP_WIN_MS) {
      await die(7, `防重复：《${BOOK}》距上次跑仅 ${ageH.toFixed(1)} 小时（<30min），30 分钟内不能重复建链接 → 阻断\n  已有产物: ${hfPrev}\n  超过 30 分钟后重跑即放行；确需立刻放行请作者明令删该 handoff`);
    }
    console.error(`  防重复: 上次 handoff 距今 ${ageH.toFixed(1)}h ≥30min → 放行`);
  }
}

// ── 收尾：任何退出都关小号标签（绝不碰作者窗口） ──
let _sc = null, _tab = null;
async function die(code, ...msgs) {
  for (const m of msgs) if (m) console.error(m);
  try { if (_sc) _sc.close(); } catch {}
  try { if (_tab) await fetch(`http://127.0.0.1:${PORT}/json/close/${_tab.id}`); } catch {}
  process.exit(code);
}

// ── CDP 底座 ──
async function listPages() {
  try { return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page'); }
  catch { return null; }
}
async function openPage(url) {
  for (const method of ['PUT', 'GET']) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method });
      if (r.ok) return await r.json();
    } catch {}
  }
  return null;
}
async function connTo(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map(); const evts = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) evts.push(m); };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws连不上')); });
  const c = {
    ws, evts, tabId: t.id,
    send: (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); }),
    close: () => { try { ws.close(); } catch {} },
  };
  c.evalJS = async e => {
    const r = await c.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __err: String(r.result.exceptionDetails.text || '').slice(0, 200) };
    return r.result?.result?.value;
  };
  return c;
}

// ── 1) 找/开平台标签 ──
let pages = await listPages();
if (!pages) await die(2, `端口 ${PORT} CDP 无响应 → 停问作者（实例未起？）`);
let main = platformPage(pages, BASE);
if (!main) {
  console.error(`端口 ${PORT} 无常读平台标签 → 自动开页：${OPEN_U}`);
  main = await openPage(OPEN_U);
  if (!main) await die(2, '开页失败 → 停问作者');
  for (let i = 0; i < 25 && !main; i++) {
    await sleep(700);
    pages = await listPages();
    main = platformPage(pages || [], BASE);
  }
  if (!main) await die(2, '开页后仍无 changdu* 标签 → 停问作者');
  console.error('  开页成功');
}

// ── 2) 登录态 + 应用清单（裸 fetch 即可，这两个接口不验签） ──
const mc = await connTo(main);
let st = await mc.evalJS(`({ path: location.pathname, href: location.href })`);
if (!st || st.__err) { mc.close(); await die(2, `读页面态失败: ${JSON.stringify(st)}`); }
// 2026-10-15 作者令 A：登录判定=先导航控制台路由、看守卫是否弹回 /sale/login。
// 旧判据「当前 pathname 含 /login 即 exit 3」在标签出生/停留于登录路由时必误炸（start URL=登录页的无头常驻实测踩中）。
if (/\/login/i.test(st.path || '')) {
  console.error(`  标签在登录路由（${st.path}）→ 导航控制台验守卫：${BASE}/sale/monitor/center`);
  await mc.send('Page.navigate', { url: `${BASE}/sale/monitor/center` });
  for (let i = 0; i < 20; i++) {
    await sleep(700);
    const q = await mc.evalJS(`({ path: location.pathname, href: location.href })`);
    if (!q || q.__err) break;
    st = q;
    if (!/\/login/i.test(q.path || '')) break;
  }
  if (/\/login/i.test(st.path || '')) { mc.close(); await die(3, `登录态失效（守卫弹回 ${st.path}）→ 需人工登录（临时有头救援）后重跑`); }
  console.error(`  守卫放行 → ${(st.href || '').slice(0, 72)}`);
}
console.error(`页面态（${(st.href || '').slice(0, 64)}…）→ 登录态以下方「应用清单实测」为准`);

const pkTxt = await mc.evalJS(`(async () => { const r = await fetch('/novelsale/distributor/get_available_packages/v2/', { credentials: 'include' }); return await r.text(); })()`);
mc.close();
let apps = [];
let pkj = null;
try {
  pkj = JSON.parse(pkTxt);
  for (const arr of Object.values(pkj.available_packages || {})) for (const a of arr || []) apps.push(a);
} catch (e) { await die(2, `应用清单解析失败: ${String(e && e.message || e)}`); }
// 2026-10-16 作者令「12执行」：登录判据补强。
// 实测根因（9234 只读诊断）：会话失效后页面被弹到 /page/home?show=true —— pathname 不含 /login
// → 上方守卫条件不成立被跳过、且旧版无条件打印「登录态 OK」→ 假阳性；
// 应用清单此时返回 {code:4001,"User not login"}，它本身是【合法 JSON】parse 得过 → apps 空
// → 被 L160 误报成「exit 6 应用清单里没有渐吾（共 0 个）」，把未登录说成没这应用。
// 现以接口实测判：4001/User not login → exit 3（与守卫弹回同口径，人工登录救援后重跑）。
if (pkj && (+pkj.code === 4001 || /User not login/i.test(String(pkj.message || '')))) {
  await die(3, `登录态失效：应用清单返回 ${pkj.code} ${pkj.message}（页面态 ${(st.href || '').slice(0, 70)}）\n  → exit 3 人工登录（临时有头救援）后重跑；页面停在非 /sale/ 路由时守卫不会弹回，旧判据会误报 OK`);
}
console.error(`登录态 OK（应用清单实测通过，共 ${apps.length} 个应用）`);
// 新账号发现小程序时只取已登录账号的应用清单，不要求命中旧默认应用。
if (LIST_APP) {
  console.log(JSON.stringify({ 应用清单: apps.filter(a => !FQ_APP_TYPE || String(a.app_type) === FQ_APP_TYPE).map(a => ({ 名: String(a.app_name), id: String(a.app_id || ''), type: a.app_type })) }));
  process.stdout.write('', () => process.exit(0));
  await new Promise(() => {});
}
const acands = apps.filter(a => a.app_name === APP_NAME && (!FQ_APP_TYPE || String(a.app_type) === FQ_APP_TYPE));
if (!acands.length) await die(6, `应用清单里没有「${APP_NAME}」（共 ${apps.length} 个：${apps.map(a => a.app_name).join('/')}）`);
// 渐吾（长篇）：优先 app_type=12 且 novel_genre_tag=2（长篇）
const app = acands.find(a => +a.app_type === 12 && +a.novel_genre_tag === 2) || acands[0];
console.error(`应用命中: ${app.app_name} app_type=${app.app_type} app_id=${app.app_id} distributor_id=${app.distributor_id} 长短篇tag=${app.novel_genre_tag}`);

// ── 3) 小号标签：挂钩子 → 切应用上下文 → 带书名导航 → 截签名请求的响应 ──
_tab = await openPage('about:blank');
if (!_tab) await die(2, '小号标签开不出来 → 停问作者');
_sc = await connTo(_tab);
await _sc.send('Page.enable');
// 钩子跨导航存活（每个新文档都注入）
await _sc.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.__FQCAP = window.__FQCAP || [];
    try {
      const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (m, u) { this.__fqU = u; this.__fqM = m; return XO.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function () {
        this.addEventListener('load', () => { try { window.__FQCAP.push({ u: this.__fqU, m: this.__fqM, st: this.status, body: (this.responseText || '').slice(0, 200000) }); } catch (e) {} });
        return XS.apply(this, arguments);
      };
      const OF = window.fetch;
      window.fetch = async function () {
        const resp = await OF.apply(this, arguments);
        try { const cu = resp.clone(); const tx = await cu.text(); window.__FQCAP.push({ u: String(arguments[0]), m: (arguments[1] && arguments[1].method) || 'GET', st: resp.status, body: tx.slice(0, 200000) }); } catch (e) {}
        return resp;
      };
    } catch (e) {}
  })();`,
});

// 3.1 先落同源页，才能写 sessionStorage 应用上下文
await _sc.send('Page.navigate', { url: `${BASE}/sale/monitor/center` });
if (LIST_TPL) {
  const deadline = Date.now() + 4500;
  let ready = false;
  while (Date.now() < deadline) {
    ready = await _sc.evalJS(`location.origin === ${JSON.stringify(BASE)} && document.readyState !== 'loading'`).catch(() => false);
    if (ready === true) break;
    await sleep(150);
  }
  if (ready !== true) await die(2, '番茄探针应用上下文页面未就绪');
} else {
  await sleep(4500);
}
const ctxSet = await _sc.evalJS(`(() => {
  const cur = JSON.parse(sessionStorage.AppInfo || '{}');
  const next = Object.assign({}, cur, { appType: ${+app.app_type}, appId: ${+app.app_id}, appName: ${JSON.stringify(app.app_name)}, distributorId: ${+app.distributor_id}, distributorName: ${JSON.stringify(app.distributor_name || app.app_name)}, channel: ${+app.channel || 0}, allocateStatus: 1 });
  sessionStorage.setItem('AppInfo', JSON.stringify(next));
  sessionStorage.setItem('AppInfo_Promotion', JSON.stringify(next));
  return sessionStorage.AppInfo;
})()`);
if (!ctxSet || ctxSet.__err) await die(2, `应用上下文写入失败: ${JSON.stringify(ctxSet)} → 停问作者`);
console.error(`  应用上下文已切: ${String(ctxSet).slice(0, 120)}…`);

// 3.2 带书名+时间窗导航（页面自己发签名请求）
const target = `${BASE}/sale/data/promote?book_name=${encodeURIComponent(BOOK)}&begin_date=${encodeURIComponent(BEGIN)}&end_date=${encodeURIComponent(END)}&scene=0&page_index=0&page_size=20`;
console.error(`  导航采集页: ${decodeURIComponent(target).slice(0, 150)}…`);
await _sc.send('Page.navigate', { url: target });

// 3.2b 只读枚举档（2026-10-21 一类档 L1 参数分档实测；作者授权「给跑手加只读枚举档」）
//   动机：充值模板/回传配置的选项只在「新建推广链接」表单打开时才请求，外部探针进不去（会被公告中心重定向）
//   做法：复用本跑手已有的 __FQCAP 全量响应钩子 → 点开新建表单 → 逐个点开下拉 → 把命中的候选响应原样打出
//   零写入：只点开弹窗、只点开下拉，不填任何值、不提交；命中后 exit 0
if (LIST_TPL) {
  // 2026-11-14 v3（小程序先行令）：应用清单随枚举档一并吐出（本档登录检查已拉全 available_packages，零额外请求）
  //   → 档管理「刷新小程序」候选来源；既有 recharge_template_list/config_list 解析按键取值不受影响。
  console.log(JSON.stringify({ 应用清单: apps.map(a => ({ 名: String(a.app_name), id: String(a.app_id || ''), type: a.app_type })) }));
  // Wait for the application's sidebar before clicking the configuration menus.
  const menuDeadline = Date.now() + 5000;
  while (Date.now() < menuDeadline) {
    const ready = await _sc.evalJS(`[...document.querySelectorAll('a,li,span,div')].some(el =>
      (el.innerText || '').trim() === '充值设置' && el.getBoundingClientRect().width > 0)`).catch(() => false);
    if (ready === true) break;
    await sleep(150);
  }
  // 候选接口判定放 Node 侧做（正则进页面 eval 容易被转义搞坏）；body 逐条回取，避免一次拉爆
  const RE = /recharge|callback|postback|template|charge|option|select|config|rule/i;
  const SKIP = /get_available_packages|frontend_version_update_config|assistant\/config\/runtime|bytetcc|get_announcement_by_type|monitor_web|zijieapi|mcs\.|mssdk|feelgood|help_desk|login\/v1|\.(js|mjs|css|png|jpe?g|svg|woff2?|ico|gif|webp)(\?|$)/i; // 2026-10-21 补：公告中心一次回 171 条 HTML 会把输出刷爆，连同遥测一并跳过
  const seen = new Set();
  const capturePosition = () => _sc.evalJS('[performance.timeOrigin, (window.__FQCAP || []).length]');
  const waitForCapture = async (position, kind, timeout) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const ready = await _sc.evalJS(`(() => {
        const [origin, offset] = ${JSON.stringify(Array.isArray(position) ? position : [null, 0])};
        const rows = (window.__FQCAP || []).slice(origin === performance.timeOrigin ? offset : 0);
        return rows.some(entry => {
          if (${JSON.stringify(kind)} === 'overview') return String(entry.u).includes('ad_overview_config/get') && entry.st === 200;
          try { return Array.isArray(JSON.parse(entry.body)[${JSON.stringify(kind)}]); }
          catch { return false; }
        });
      })()`).catch(() => false);
      if (ready === true) return;
      await sleep(200);
    }
  };
  const meta = async () => { const m = await _sc.evalJS(`(window.__FQCAP || []).map((c,i) => ({ i, u: String(c.u||''), m: c.m, st: c.st }))`); return Array.isArray(m) ? m : []; };
  const bodyOf = async i => String(await _sc.evalJS(`(window.__FQCAP[${i}] && window.__FQCAP[${i}].body) || ''`) || '');
  // 走侧栏菜单页（模板不在新建表单里——2026-10-21 实测：推广链明细页无「新建」按钮，空态只给引导链接）
  // 充值模板在「充值设置」、回传配置在「回传管理」
  for (const menu of ['充值设置', '回传管理', '回传统计']) {
    const position = await capturePosition();
    const hit = await _sc.evalJS(`(() => {
      const el = [...document.querySelectorAll('a,li,span,div')].filter(x => (x.innerText || '').trim() === ${JSON.stringify(menu)} && x.getBoundingClientRect().width > 0);
      if (!el.length) return 'not-found';
      el[el.length - 1].click(); return 'clicked';
    })()`);
    console.error(`\n### 菜单「${menu}」→ ${hit}`);
    if (hit === 'clicked' && menu === '充值设置') await waitForCapture(position, 'recharge_template_list', 10000);
    if (hit === 'clicked' && menu === '回传管理') await waitForCapture(position, 'overview', 10000);
    if (hit === 'clicked' && menu === '回传统计') await sleep(10000);
    console.error(`  落位: ${await _sc.evalJS('location.href')}`);
    const rows = (await meta()).filter(x => !SKIP.test(x.u) && !seen.has(x.u));
    if (rows.length) {
      for (const r of rows) {
        seen.add(r.u);
        console.error(`--- ${r.m} ${r.u.slice(0, 170)} (st=${r.st}) ---`);
        console.log((await bodyOf(r.i)).slice(0, 20000));
      }
    } else console.error('  （无新增候选接口）');

    // 2026-10-21 作者授权扩枚举档（回传配置列表实证）：「回传管理」页只吐 ad_overview_config/get 的
    //   媒体源×配置数统计（实测 {1:2条, 4:1条, 8:1条}），**配置列表本体要点进媒体源行才请求** →
    //   逐个点开媒体源行捕获（作者给的回传 id `1875910540311604` 待实证）。
    //   零写入：只点行、只捕获响应，不改值不保存不动表单。
    if (menu === '回传管理') {
      for (const src of ['巨量引擎', '抖音', '快手', '广点通', '腾讯广告', '百度', '其他']) {
        const mediaPosition = await capturePosition();
        const hit2 = await _sc.evalJS(`(() => {
          const el = [...document.querySelectorAll('a,li,span,div,button,td')].filter(x => (x.innerText || '').trim() === ${JSON.stringify(src)} && x.getBoundingClientRect().width > 0);
          if (!el.length) return 'not-found';
          el[el.length - 1].click(); return 'clicked';
        })()`);
        if (hit2 !== 'clicked') { console.error(`  [媒体源「${src}」] ${hit2}`); continue; }
        await waitForCapture(mediaPosition, 'config_list', 6000);
        console.error(`\n#### 媒体源「${src}」→ clicked（落位 ${await _sc.evalJS('location.href')}）`);
        const rows2 = (await meta()).filter(x => !SKIP.test(x.u) && !seen.has(x.u));
        if (!rows2.length) { console.error('  （无新增候选接口）'); continue; }
        for (const r of rows2) {
          seen.add(r.u);
          console.error(`--- ${r.m} ${r.u.slice(0, 170)} (st=${r.st}) ---`);
          console.log((await bodyOf(r.i)).slice(0, 20000));
        }
      }
    }
  }
  if (!seen.size) console.error('  三条菜单都没拉出候选接口 → 请把菜单命中情况报给作者');
  await new Promise(resolve => process.stdout.write('', resolve));
  await die(0);
}

// 3.3 等钩子截获 promotion_overview 响应
let cap = null;
for (let i = 0; i < 40 && !cap; i++) {
  await sleep(800);
  const got = await _sc.evalJS(`(window.__FQCAP || []).filter(c => /promotion_overview/.test(c.u || ''))`);
  if (Array.isArray(got) && got.length) cap = got;
}
// 3.4 没截到 → 点页面「搜索」再逼一次
if (!cap) {
  console.error('  首次未截获 → 点页面「搜索」重逼一次');
  await _sc.evalJS(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '搜索'); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()`);
  for (let i = 0; i < 15 && !cap; i++) {
    await sleep(800);
    const got = await _sc.evalJS(`(window.__FQCAP || []).filter(c => /promotion_overview/.test(c.u || ''))`);
    if (Array.isArray(got) && got.length) cap = got;
  }
}
const pageNow = await _sc.evalJS(`({ href: location.href, title: document.title })`);
if (!cap) {
  const extra = /announcement-center|login/.test((pageNow && pageNow.href) || '') ? '\n  → 疑似被重定向（应用上下文没吃上或该应用无此页权限）' : '';
  await die(2, `采集失败：未截获 promotion_overview 响应`, `  页面态: ${JSON.stringify(pageNow)}${extra}`);
}
console.error(`  截获 ${cap.length} 条，取最新（页面态: ${((pageNow && pageNow.href) || '').slice(0, 80)}）`);

// ── 4) 解析 ──
const last = cap[cap.length - 1];
let j = null;
try { j = JSON.parse(last.body); } catch {}
if (!j || j.code !== 0) {
  if (j && /not login/i.test(j.message || '')) await die(3, '响应 User not login → 登录态失效，需人工登录');
  await die(2, `响应异常: ${String(last.body || '').slice(0, 220)}`);
}
const rows = Array.isArray(j.data) ? j.data : [];
console.error(`  code=0 total=${j.total} 行数=${rows.length}`);
if (!rows.length) await die(5, `未命中：${BEGIN}~${END} 窗口内无《${BOOK}》的推广链（书建链若非当天，用 FQ_BEGIN/FQ_END 放宽）`);

const withOp = rows.filter(r => String(r.promotion_name || '').includes(OPERATOR));
if (!withOp.length) {
  console.error(`命中 ${rows.length} 条但无一含「${OPERATOR}」→ 停问作者（可设 FQ_OPERATOR 覆盖）`);
  rows.forEach(r => console.error(`  候选: promotion_id=${r.promotion_id} 名=${r.promotion_name} 书=${r.book_name} 建于=${r.create_time}`));
  await die(4);
}

let pick = null;
if (PROMO_ID_ARG) {
  pick = withOp.find(r => String(r.promotion_id) === String(PROMO_ID_ARG));
  if (!pick) {
    console.error(`指定 promotion_id=${PROMO_ID_ARG} 不在命中集合 → 停问作者`);
    withOp.forEach(r => console.error(`  候选: promotion_id=${r.promotion_id} 名=${r.promotion_name}`));
    await die(4);
  }
  console.error(`按 FQ_PROMOTION_ID 选定: promotion_id=${pick.promotion_id}`);
} else if (withOp.length === 1) {
  pick = withOp[0];
} else {
  console.error(`同书 ${withOp.length} 条推广链（均含「${OPERATOR}」）→ 停问作者（可设 FQ_PROMOTION_ID=<promotion_id> 指定）`);
  withOp.forEach(r => console.error(`  候选: promotion_id=${r.promotion_id} 名=${r.promotion_name} 书=${r.book_name} 建于=${r.create_time}`));
  await die(4);
}

// ── 5) 固定口径校验 ──
const promoUrl = String(pick.promotion_url || '');
if (!promoUrl.startsWith('pages/')) await die(2, `推广链接不是 pages/ 开头（实得 ${promoUrl.slice(0, 80)}）→ 停问作者`);
const fg = String(pick.promotion_id || '');
if (!/^18790/.test(fg)) console.error(`⚠️ 推广ID 非 18790 开头（${fg}）——照实上报，不停`);

// ── 6) 产物：handoff + stdout 契约 ──
const namingCode = `【T${holder()}-B${ncBook(BOOK)}-P番茄-PF中短-E${edan()}-FG${fg}】`;
const handoff = {
  书名: BOOK, 库书名: pick.book_name, 命名码: namingCode,
  推广ID: fg, 推广链接: promoUrl,
  首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER,
  书籍id: pick.book_id, item_id: pick.item_id, app_key: pick.app_key,
  包名: pick.package_name, package_id: pick.package_id,
  h5_url: pick.h5_url, 落地页: pick.promotion_http_url,
  回传配置: pick.ad_callback_config_name, 回传配置id: pick.ad_callback_config_id,
  媒体: pick.media_source_text, 充值模版: pick.recharge_template_name,
  建于: pick.create_time, 应用: { appType: app.app_type, appId: app.app_id, distributorId: app.distributor_id },
  采集窗: `${BEGIN}~${END}`, 采集于: new Date().toISOString(),
};
const hf = path.join(TMP, `fq-handoff-${acc()}-${BOOK}.json`); // 2026-10-16 按账号分键（作者令：番茄账号独立）
fs.mkdirSync(TMP, { recursive: true });
fs.writeFileSync(hf, JSON.stringify(handoff, null, 2));
console.error(`  handoff → ${hf}`);
console.error(`✅ 番茄一阶段采集完成（FG=${fg} 链接=${promoUrl.slice(0, 44)}… 首付=${FIRST_PAID} 标号=${MARK} ${GENDER}）`);
// 契约（stdout 唯一内容；网关 parseL1Output 只读 stdout 中文键）
console.log(JSON.stringify({ 命名码: namingCode, 推广ID: fg, 推广链接: promoUrl, 首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER }));
await die(0);
