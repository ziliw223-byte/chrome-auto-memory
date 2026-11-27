// 掌阅 Gaia 第一阶段·单本全流程（2026-10-03 教学固化；2026-10-12 入 V3 无人批）
// 提交口径（2026-10-12 作者授权「掌阅平台修复计划」）：GAIA_SUBMIT=1 自动点「生成推广链接」；
// 不带该 env 仍走人工闸等手点。除此之外的写操作一律未授权。
// 用法: node runner/tmp/gaia-run1.mjs <端口> <页面match> <应用搜索词> <书名> <开始付费章节> <收银台名> <价格> [回传策略]
// P1+P2（2026-10-19 作者令「一起做」，Gaia 版七猫终态）新开关（均缺省开、=0 逃生回 UI 旧路，命令表零改动）:
//   GAIA_API=1           读段(登录/搜书/章节判定) + 回查(link/list) 走页内 API 直调；=0 回 UI 旧路
//   GAIA_API_SUBMIT=1    跳抽屉纯 API POST link/create；=0 走抽屉（DOM 提交按钮 / 对账截获）
//   双开(缺省)=全API流不碰页面筛选与抽屉；GAIA_DUMP_POST=1 零写入截获 UI 提交 payload（配 GAIA_API=0 跑）
//   GAIA_API_DRY=1       零写入构造打印（与 dump 契约键集/常量对账）；GAIA_LOOKUP=1 回查历史（时间闸自动跳过）
//   API 建后核验提交前后的推广链接 ID 差集；UI 回查继续使用时间闸防误取旧链。
// 流程: 刷新页 → 应用筛选(搜索选择) → 书籍名称筛选(搜索选择) → 行内生成推广链接 → 抽屉填 5 项 → 全字段回读
// 退出码: 0 全部通过；4 有字段不符；2 页面/行/抽屉异常（停下问）；5 书籍名多候选
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { ncBook } from './nc.mjs';
import { holder, edan, chanName, isB, isC, isT1, acc, miniappOf, l1NbTplOf, assertDNotRunning } from './account.mjs'; // A/B 双账号 2026-10-16；isB/isT1/miniappOf=档位轴 2026-10-21；isC=三账号 2026-10-23；D 守卫 2026-10-23；acc 2026-11-02 三参数真源
import { l1Callback, l1Recharge, l1Miniapp, l1AppType, l1Chain } from './l1-params.mjs'; // 2026-11-02 三参数真源；l1Chain=账户档定价
import { loginHeal } from './login-heal.mjs'; // 2026-11-08 登录态自愈·自动填登（四段式第 3 段；滑块/验证码挡路仍 exit 3 停问）
import { loadAutomaticTicket, gaiaRequest, gaiaAppType } from './automatic-l1-ticket.mjs';
import { readRunContext } from './acc-set-context.mjs';
import { bSetLoginCred } from './acc-sets.mjs'; // 2026-11-15 P2 掉登自愈：档账号密码（两值齐）覆盖 login-heal 的 config 凭据（作者裁定2/6；缺=回落 config 零变化）
import { l1ShouldReuse } from './l1dup.mjs'; // 2026-11-02 作者令·L1 30min 统一防重窗（⚠️ 2026-11-15 加 import 时曾被误挤掉、当日补回——ReferenceError 只在 761 行跑批时爆，--check 抓不到）
assertDNotRunning('gaia-run1'); // D 未回填 → exit 4（禁用 A 的 STRAT/PRICE/cashOf 跑 D）
const [PORT_ARG, MATCH, APP_ARG, BOOK, PAYCH_ARG, CASHIER_ARG, PRICE_ARG, STRAT_ARG] = process.argv.slice(2);
const NB_CHAIN = process.env.L1_CHAIN === 'nb'; // 2026-10-24 两链拆分（2026-11-09 上移：小程序/回传/充值按链取须先知链）
const listApps = process.env.GAIA_LIST_APP === '1';
const listTemplates = process.env.GAIA_LIST_TPL === '1';
if (listTemplates && process.env.L1_PROBE_SESSION && !process.env.GAIA_APP) throw Error('请先选择掌阅小程序');
const APP = listApps ? '' : process.env.GAIA_APP || l1Miniapp('掌阅', acc(), NB_CHAIN ? 'nb' : 'std') || APP_ARG || miniappOf('掌阅') || ''; // 2026-11-02 三参数真源优先；2026-11-09 掌阅新表=抖音小程序 墨影故事会（AB 同·std+nb 同）→ 缺文件回落命令行第3参 / account.MINIAPP（C=晓看书局 沿用）；2026-11-14 v3 加 GAIA_APP 首位（档管理探针按所选小程序分域取候选，零写入档用）
// 名字匹配：**精确相等优先**，仅当精确 0 命中才回落 includes（一类 B「中篇小额」与「中篇小额W」同表并存，
//   纯 includes 必 2 命中 die4——2026-10-21 枚举实测陷阱；结果仍不唯一一律交上游 die4，不猜）
const matchName = (lst, want) => {
  const ex = (lst || []).filter(x => String(x.name || '') === want);
  if (ex.length) return ex;
  return (lst || []).filter(x => String(x.name || '').includes(want));
};
const PORT = process.env.GAIA_PORT || PORT_ARG; // 2026-10-16：ACCOUNT=B 时网关注入 GAIA_PORT=9263（argv 兼容不变）
let PAYCH = PAYCH_ARG || null, CASHIER = CASHIER_ARG || null;
const NAME = listApps || listTemplates ? '' : chanName(BOOK, '掌阅'); // 掌阅不在 2026-11-02 渠道名前缀改版名单 → 保持 A=微大-汪自立-书名 / B(一类)=微小-向子龙-书名
const API_MODE = process.env.GAIA_API !== '0';           // P1 总闸（缺省开）
const API_SUBMIT = process.env.GAIA_API_SUBMIT !== '0';  // P2 写段闸（缺省开）
const SKIP_DRAWER = API_MODE && API_SUBMIT;              // 双开=全API流（自包含，终点必 exit）
const T0 = Date.now();                                   // 本次运行起点（回查时间闸真源）
const sleep = ms => new Promise(r => setTimeout(r, ms));
const gaiaKey = process.env.GAIA_TICKET_KEY;
let ticket;
if (gaiaKey) {
  const ctx = readRunContext();
  if (!SKIP_DRAWER || ctx?.platform !== '掌阅' || !process.env.GAIA_TICKET_UID || gaiaKey.slice(0,16) !== process.env.L1_PROBE_SESSION) throw Error('gaia-ticket-context-required');
  ticket = loadAutomaticTicket(process.cwd(),gaiaKey,'掌阅',acc(),ctx.entry.plats.掌阅.idAnchor);
}
async function browserSocket() {
  let pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  let t = MATCH ? pages.find(p => (p.url || '').includes(MATCH)) : pages[pages.length - 1];
  if (!t && MATCH) {
    // 自愈（2026-10-13 实测）：端口上无匹配页（如 9223 只有宜阅页）→ 新建 tab 导航（复用同 profile 登录态）
    console.error(`无匹配页面（${MATCH}）→ 新建 tab`);
    let created = null;
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('https://' + MATCH)}`, { method: 'PUT' });
      created = await r.json();
    } catch (e) { console.error('新建 tab 失败', String(e)); }
    await sleep(5000);
    pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
    t = MATCH ? pages.find(p => (p.url || '').includes(MATCH)) : pages[pages.length - 1];
    if (!t && created && created.webSocketDebuggerUrl) t = created; // 兜底用新建 tab
  }
  if (!t) { console.error('无匹配页面（新建 tab 后仍无）'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  return ws;
}
const ws = ticket ? null : await browserSocket();
let id = 0; const pend = new Map();
if (ws) ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200)); return r.result?.result?.value; };
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(180); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(120); } };
const q = async js => JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${js}); } catch (e) { return JSON.stringify({err:String(e)}); } })()`)));

// 字段定位：drawer=true 走抽屉内，否则走抽屉外的筛选区
const fld = (L, inDrawer) => inDrawer
  ? `[...document.querySelectorAll('.arco-drawer .arco-form-item')].find(f => (f.querySelector('label,[class*=label]')?.innerText||'').trim() === ${JSON.stringify(L)})`
  : `[...document.querySelectorAll('.arco-form-item')].filter(f => !f.closest('.arco-drawer')).find(f => (f.querySelector('label,[class*=label]')?.innerText||'').trim() === ${JSON.stringify(L)})`;
// ⚠️「应用」下拉在筛选栏(推广链接列表页)是 arco-cascader 级联，选项是 .arco-cascader-option /
//    .arco-cascader-option-label（书籍管理页则是普通 select）。书籍管理页保持原集合不动，
//    仅当在列表页且字段=「应用」时，才用下面这个加宽集合（否则会误匹配页面别处的级联选项）
const OPTCLS = '.arco-select-option, .arco-cascader-option';
const OPTCLS_APP_LIST = '.arco-select-option, .arco-cascader-option, .arco-cascader-option-label';
// 列表页「应用」候选固定点击点：控件水平中心 + 框底边下方 14px
// 作者 2026-10-05 逐 y 实测 5/5 通过：真实候选中心 (788,224)，点 (788,215) 稳定命中同一元素且顶层可点
const APP_PICK_DY = 14;
const readField = async (L, inDrawer) => String(await ev(`(() => { const f = ${fld(L, inDrawer)}; if (!f) return '(无此字段)'; const s = f.querySelector('.arco-select-view'); if (s) return (s.innerText||'').replace(/\\s+/g,' ').trim(); const i = f.querySelector('input:not(.arco-select-view-input),textarea'); return i ? String(i.value) : '(空)'; })()`));

// ── 稳定性等待：筛选栏挂完事件、坐标稳定后才发真实点击（否则点击被吞）
async function waitStable() {
  let prev = null;
  for (let i = 0; i < 20; i++) {
    const st = await q(`(() => { const f = [...document.querySelectorAll('.arco-form-item')].filter(x=>!x.closest('.arco-drawer')).find(x => (x.querySelector('label,[class*=label]')?.innerText||'').trim().startsWith('应用')); const v = f && f.querySelector('.arco-select-view'); if (!v) return null; const r = v.getBoundingClientRect(); return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), rows: document.querySelectorAll('.arco-table-tr').length}; })()`);
    if (st && st.w > 0 && st.rows > 1 && prev && st.x === prev.x && st.y === prev.y && st.w === prev.w) return st;
    prev = st;
    await sleep(500);
  }
  return prev;
}
async function pick(L, search, optText, want, inDrawer) {
  // 点击点优先用「倒三角」：框内右侧的 suffix 图标；没有图标就点框内右侧 1/4 处
  const viewJs = `(() => { const f = ${fld(L, inDrawer)}; if (!f) return null; const v = f.querySelector('.arco-select-view'); if (!v) return null; const r = v.getBoundingClientRect(); const car = v.querySelector('.arco-select-view-suffix, .arco-icon-down, svg[class*=down], [class*=caret], [class*=arrow]'); let px = Math.round(r.x + r.width*0.85), py = Math.round(r.y + r.height/2), how = '框内右侧'; if (car) { const cr = car.getBoundingClientRect(); if (cr.width > 0 && cr.height > 0) { px = Math.round(cr.x + cr.width/2); py = Math.round(cr.y + cr.height/2); how = '倒三角'; } } const top = document.elementFromPoint(px, py); return {x: px, y: py, how, topOk: !!(top && (v.contains(top) || car === top || (car && car.contains(top)))), opened: v.className.includes('opened')}; })()`;
  for (let att = 1; att <= 3; att++) {
    // ── 跨字段串选防护（2026-10-13《旧故里草木深》复现）：上一字段选完其下拉弹层可能残留未关，
    //    弹层里留着同文本选项 → 本字段「候选 2 个」取到 y 最小的残留项 → 点了也选不中，回读恒空。
    //    第 1 次尝试时目标字段尚未打开，此刻视口内所有可见 popup wrapper 都是垃圾，直接拔掉。
    if (att === 1) {
      const cleared = await ev(`(() => { let n = 0; for (const w of [...document.querySelectorAll('.arco-trigger-popup-wrapper, [class*=popup-wrapper]')]) { const r = w.getBoundingClientRect(); if (r.width > 0 && r.height > 0) { w.remove(); n++; } } return n; })()`);
      if (cleared) console.error(`  [${L}] 清掉 ${cleared} 个残留下拉弹层（防跨字段串选）`);
    }
    let v = await q(viewJs);
    if (!v) return { ok: false, why: `字段「${L}」不存在` };
    if (v.opened) { await clickAt(v.x, v.y); await sleep(900); v = await q(viewJs); }
    // 剥掉卡死的进场过渡类（与抽屉同款 bug）：残留弹层 wrapper 带着 enter-from/enter-active，
    // 新下拉会被接走到屏幕外（y=965，尺寸 0）→ 表现为「点开无效」
    const cleaned = await ev(`(() => { let n = 0; for (const w of document.querySelectorAll('.arco-trigger-popup-wrapper, .arco-drawer, .arco-drawer-container')) { const c = [...w.classList].filter(x => /enter-from|enter-active|slide-dynamic-origin/.test(x)); if (c.length) { w.classList.remove(...c); n++; } } for (const d of document.querySelectorAll('.arco-drawer')) d.classList.remove('slide-right-drawer-enter-from','slide-right-drawer-enter-active'); return n; })()`);
    if (cleaned) console.error(`  [${L}] 清掉 ${cleaned} 个卡死过渡容器`);
    v = await q(viewJs);
    console.error(`  [${L}] 点${v.how} @${v.x},${v.y} 顶层命中=${v.topOk}`);
    await clickAt(v.x, v.y);
    await sleep(1200);
    // 某些 arco 下拉真实鼠标点不开：先用 DOM focus+click 的方式补一次
    await ev(`(() => { const f = ${fld(L, inDrawer)}; const v = f && f.querySelector('.arco-select-view'); const i = f && f.querySelector('input'); if (i) { i.focus(); i.click(); i.dispatchEvent(new Event('focus', { bubbles: true })); } if (v) v.click(); return 'ok'; })()`);
    await sleep(1200);
    // 打开瞬间过渡类会被再加回来，必须点完再剥一次，否则弹层停在 0×0/屏幕外
    await ev(`(() => { let n = 0; for (const w of document.querySelectorAll('.arco-trigger-popup-wrapper, [class*=popup-wrapper]')) { const c = [...w.classList].filter(x => /enter-from|enter-active|slide-dynamic-origin|fade-in/.test(x)); if (c.length) { w.classList.remove(...c); n++; } } return n; })()`);
    await sleep(1400);          // 等下拉真正渲染出来，再做赋值
    // 不只看 opened 类：级联/自定义选择器可能不加该类，只要视口内已有可见候选即视为已开
    const st = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f.querySelector('.arco-select-view'); const opened = v.className.includes('opened'); const hasOpts = [...document.querySelectorAll(${JSON.stringify(OPTCLS)})].some(e => { const r = e.getBoundingClientRect(); return r.width>0 && r.height>0 && r.x>=0 && r.y>=0 && r.x+r.width<=innerWidth+2 && r.y+r.height<=innerHeight+2; }); return {opened, hasOpts}; })()`);
    if (!st.opened && !st.hasOpts) {
      // 兜底：点在 .arco-select-view-suffix 倒三角上时，suffix 图标与 view 的处理器互相抵消（开→立刻关），
      // 表现为「顶层命中=true 但点开无效」。改点控件水平中心（2026-10-05《风为旧梦送葬》实测中心可开）。
      // 只在倒三角失败后兜底，列表页已验证的固定点路径不受影响。
      const c = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f && f.querySelector('.arco-select-view'); if (!v) return null; const r = v.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2)}; })()`);
      if (!c) { console.error(`  [${L}] 第${att}次点开无效`); await sleep(600); continue; }
      console.error(`  [${L}] 第${att}次点开无效 → 改点控件中心 @${c.x},${c.y}`);
      await clickAt(c.x, c.y);
      await sleep(1600);
      await ev(`(() => { for (const w of document.querySelectorAll('.arco-trigger-popup-wrapper, [class*=popup-wrapper]')) { const cc = [...w.classList].filter(x => /enter-from|enter-active|slide-dynamic-origin|fade-in/.test(x)); if (cc.length) w.classList.remove(...cc); } return 1; })()`);
      await sleep(1200);
      const st2 = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f.querySelector('.arco-select-view'); const opened = v.className.includes('opened'); const hasOpts = [...document.querySelectorAll(${JSON.stringify(OPTCLS)})].some(e => { const r = e.getBoundingClientRect(); return r.width>0 && r.height>0 && r.x>=0 && r.y>=0 && r.x+r.width<=innerWidth+2 && r.y+r.height<=innerHeight+2; }); return {opened, hasOpts}; })()`);
      if (!(st2.opened || st2.hasOpts)) {
        console.error(`  [${L}] 中心点击也无效 → 尝试控件底边中心+6px`);
        const b = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f && f.querySelector('.arco-select-view'); if (!v) return null; const r = v.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height + 6)}; })()`);
        if (b) {
          await clickAt(b.x, b.y);
          await sleep(1600);
          await ev(`(() => { for (const w of document.querySelectorAll('.arco-trigger-popup-wrapper, [class*=popup-wrapper]')) { const cc = [...w.classList].filter(x => /enter-from|enter-active|slide-dynamic-origin|fade-in/.test(x)); if (cc.length) w.classList.remove(...cc); } return 1; })()`);
          await sleep(1200);
        }
        const st3 = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f.querySelector('.arco-select-view'); const opened = v.className.includes('opened'); const hasOpts = [...document.querySelectorAll(${JSON.stringify(OPTCLS)})].some(e => { const r = e.getBoundingClientRect(); return r.width>0 && r.height>0 && r.x>=0 && r.y>=0 && r.x+r.width<=innerWidth+2 && r.y+r.height<=innerHeight+2; }); return {opened, hasOpts}; })()`);
        if (!(st3.opened || st3.hasOpts)) { console.error(`  [${L}] 底边点击也无效`); await sleep(600); continue; }
        console.error(`  [${L}] 底边点击成功 opened=${st3.opened} hasOpts=${st3.hasOpts}`);
      } else {
        console.error(`  [${L}] 中心点击成功 opened=${st2.opened} hasOpts=${st2.hasOpts}`);
      }
    }
    if (search) {
      const inLinkList = String(await ev(`location.href.includes('promotion-link-list')`)) === 'true';
      const jsSet = `(() => { const f = ${fld(L, inDrawer)}; const i = f.querySelector('input'); if (!i) return 'no-input'; const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'); d.set.call(i, ${JSON.stringify(search)}); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); try { i.focus(); } catch(e){} return 'ok'; })()`;
      const resSet = await ev(jsSet);
      if (resSet === 'no-input' && !inDrawer) {
        // 某些级联在未打开时输入框可能挂在不同节点；先 focus+click view 再试
        await ev(`(() => { const f = ${fld(L, false)}; const v = f.querySelector('.arco-select-view'); const i = f.querySelector('input'); if (i) i.focus(); if (v) v.click(); return 1; })()`);
        await sleep(800);
        await ev(jsSet);
      }
      await sleep(1600);
    }
    const inLinkList = String(await ev(`location.href.includes('promotion-link-list')`)) === 'true';
    // 候选取「视口内 + y 最小（最上层）」者；并回报全部候选供复核
    // 列表页的「应用」是级联，候选集合需含 cascader 类；书籍管理页保持原集合不动
    const optSel = (L === '应用' && inLinkList) ? OPTCLS_APP_LIST : OPTCLS;
    const o = await q(`(() => { const K = ${JSON.stringify(optText)}; const visSel = [...document.querySelectorAll(${JSON.stringify(optSel)})].filter(e => { const r = e.getBoundingClientRect(); return r.width>0 && r.height>0 && r.x>=0 && r.y>=0 && r.x+r.width<=innerWidth+2 && r.y+r.height<=innerHeight+2; }); const exq = visSel.filter(e => (String(e.innerText||'').replace(/\\s+/g,' ')).trim()===K); const list = (exq.length ? exq : visSel.filter(e => (e.innerText||'').includes(K))).sort((a,b)=>a.getBoundingClientRect().y-b.getBoundingClientRect().y); const all = [...document.querySelectorAll(${JSON.stringify(optSel)})].filter(e => (e.innerText||'').includes(K)).map(e=>(e.innerText||'').replace(/\\s+/g,' ').slice(0,44)); if (!list.length) return { none: true, all }; const r = list[0].getBoundingClientRect(); const x = Math.round(r.x + Math.min(40, Math.max(16, r.width / 4))), y = Math.round(r.y+r.height/2); const top = document.elementFromPoint(x,y); return {x, y, n: list.length, covered: !(top && (list[0].contains(top) || top.contains(list[0]))), all, hit: (list[0].innerText||'').replace(/\\s+/g,' ').slice(0,44)}; })()`);
    if (o.none) { console.error(`  [${L}] 第${att}次无候选「${optText}」（DOM 里同名 ${o.all.length} 个：${o.all.join(' / ').slice(0, 100)}）`); await sleep(1200); continue; }
    if (o.covered) {
      // ── 2026-10-10《此生不与君白头》：遮挡通用三层兜底（原仅列表页「应用」走固定点，
      //    书籍管理页 headless「应用」与有头「书籍名称」均复现纯 continue 干耗 3 次失败）
      // 层1：候选 pe:none（2026-10-10 UI取证根因：视觉在最上层但指针事件穿透到底层表单）
      //      → 先把候选+其弹层容器 pe 改回 auto，elementFromPoint/真实鼠标即恢复命中；
      //      再清掉压着候选点、又不含候选的陈旧弹层，疏通则落回下方正常坐标点击
      const diag = await q(`(() => { const K = ${JSON.stringify(optText)}; const cand = [...document.querySelectorAll(${JSON.stringify(optSel)})].find(e => { const r = e.getBoundingClientRect(); return (e.innerText||'').includes(K) && r.width > 0 && ${o.x} >= r.x && ${o.x} <= r.x + r.width && ${o.y} >= r.y && ${o.y} <= r.y + r.height; }); const top0 = document.elementFromPoint(${o.x}, ${o.y}); let removed = 0; if (cand) { cand.style.pointerEvents = 'auto'; const pw = cand.closest('.arco-trigger-popup-wrapper, [class*=popup-wrapper]'); if (pw) pw.style.pointerEvents = 'auto'; for (const w of [...document.querySelectorAll('.arco-trigger-popup-wrapper, [class*=popup-wrapper]')]) { const r = w.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) continue; if (${o.x} >= r.x && ${o.x} <= r.x + r.width && ${o.y} >= r.y && ${o.y} <= r.y + r.height && !w.contains(cand)) { w.remove(); removed++; } } } const top1 = document.elementFromPoint(${o.x}, ${o.y}); const free = !!(top1 && cand && (cand.contains(top1) || top1.contains(cand))); return { cover: top0 ? String(top0.className || top0.tagName).slice(0, 60) : '(null)', removed, free }; })()`);
      console.error(`  [${L}] 遮挡层「${diag.cover || diag.err}」→ 清${diag.removed || 0}个陈旧弹层 → 疏通=${diag.free}`);
      if (!diag.free) {
        // ── UI 视觉取证（2026-10-10 作者令「从 UI 角度判断」）：候选/遮挡层的渲染属性 + 现场截图
        const ui = await q(`(() => { const K = ${JSON.stringify(optText)}; const cand = [...document.querySelectorAll(${JSON.stringify(optSel)})].find(e => { const r = e.getBoundingClientRect(); return (e.innerText||'').includes(K) && r.width > 0 && ${o.x} >= r.x && ${o.x} <= r.x + r.width && ${o.y} >= r.y && ${o.y} <= r.y + r.height; }); const top0 = document.elementFromPoint(${o.x}, ${o.y}); const info = el => { if (!el) return null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); const w = el.closest('.arco-trigger-popup-wrapper, [class*=popup-wrapper]'); const wr = w ? w.getBoundingClientRect() : null; return { cls: String(el.className || el.tagName).slice(0, 70), text: String(el.innerText || el.value || '').replace(/\\s+/g, ' ').slice(0, 40), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], z: s.zIndex, pos: s.position, op: s.opacity, vis: s.visibility, pe: s.pointerEvents, popup: w ? { cls: String(w.className).slice(0, 70), rect: [Math.round(wr.x), Math.round(wr.y), Math.round(wr.width), Math.round(wr.height)], z: getComputedStyle(w).zIndex, style: String(w.getAttribute('style') || '').slice(0, 120) } : null }; }; return { cand: info(cand), cover: info(top0) }; })()`);
        console.error(`  [${L}] UI候选=${JSON.stringify(ui.cand)}`);
        console.error(`  [${L}] UI遮挡=${JSON.stringify(ui.cover)}`);
        try {
          const shot = await send('Page.captureScreenshot', { format: 'png' });
          const sf = `/tmp/gaia-cover-${L}.png`;
          writeFileSync(sf, Buffer.from(shot.result.data, 'base64'));
          console.error(`  [${L}] 截图 → ${sf}`);
        } catch (e) { console.error(`  [${L}] 截图失败 ${String(e).slice(0, 80)}`); }
        // 层2：DOM 直点候选（绕开真实鼠标命中被吞）
        const dc = await ev(`(() => { const K = ${JSON.stringify(optText)}; const cand = [...document.querySelectorAll(${JSON.stringify(optSel)})].find(e => (e.innerText||'').includes(K) && e.getBoundingClientRect().width > 0); if (!cand) return 'no-cand'; cand.click(); return 'clicked'; })()`);
        await sleep(1200);
        const g2 = await readField(L, inDrawer);
        if (g2.includes(want)) return { ok: true, got: g2 };
        console.error(`  [${L}] DOM直点(${dc})回读「${g2}」不含「${want}」`);
        if (dc === 'no-cand') continue;   // 弹层已收起，固定点也点不中：重开一轮
        // 层3：固定点真实点击（控件水平中心 + 框底边下方 14px；作者 2026-10-05 列表页实测 5/5）
        const box = await q(`(() => { const f = ${fld(L, inDrawer)}; const v = f && f.querySelector('.arco-select-view'); if (!v) return null; const r = v.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height)}; })()`);
        if (box) {
          console.error(`  [${L}] 固定点(框中心+${APP_PICK_DY}px) @${box.x},${box.y + APP_PICK_DY}`);
          await clickAt(box.x, box.y + APP_PICK_DY);
          await sleep(1500);
          const g3 = await readField(L, inDrawer);
          if (g3.includes(want)) return { ok: true, got: g3 };
          console.error(`  [${L}] 固定点回读「${g3}」不含「${want}」`);
        }
        continue;
      }
    }
    console.error(`  [${L}] 候选 ${o.n} 个 → ${o.all.join(' / ').slice(0, 100)}`);
    if (o.n > 1) {
      console.error(`  ⚠ 多候选，取第一本（含「${optText}」）`);
      // 2026-10-21 一类B防呆：「中篇小额」与「中篇小额W」同表并存 → 取第一本可能点错，而 `got.includes(want)`
      //   判不住（'中篇小额W' 同样含 '中篇小额'）→ 一类档首项非精确即不猜、直接失败；二类路径原行为不动。
      if (isB1() && String(o.hit || '').trim() !== String(optText).trim()) {
        console.error(`  [${L}] 一类B多候选且首项非精确「${optText}」→ 不猜，判失败（首项=${o.hit}）`);
        return { ok: false, got: String(o.hit || '') };
      }
    }
    await clickAt(o.x, o.y);
    await sleep(1500);
    const got = await readField(L, inDrawer);
    if (got.includes(want)) return { ok: true, got };
    console.error(`  [${L}] 已点但回读「${got}」不含「${want}」`);
  }
  return { ok: false, got: await readField(L, inDrawer) };
}

// ══ P1+P2 公共 API 段（2026-10-19「一起做」重构；字段真源=P0抓包+dump截获+v8 搜索抓包，零猜）══
// 鉴权=Bearer localStorage token（path-fetch 实证，无签名无 CSRF）
// 2026-10-23 作者令「开工」改造：gfetch 优先走 node 直跑（缓存 token 纯 HTTP 免浏览器；
//   探针 gaia-token-probe 实证 token 离开页面 status=200 agent_id 正常，TTL≥60min）
//   缓存缺失/401 → 回落页内 fetch（原逻辑零改动）= 零回归；页内通道成功后回写缓存
const GAIA_AUTH_FILE = new URL(`./tmp/gaia-auth${process.env.L1_PROBE_SESSION ? '-probe-' + process.env.L1_PROBE_SESSION : ''}.json`, import.meta.url);
function gaiaLoadAuth() {
  try {
    const c = JSON.parse(readFileSync(GAIA_AUTH_FILE, 'utf8'));
    const age = Date.now() - c.capturedAt;
    if (c && c.token && age < 55 * 60000) return c.token;
    console.error('[gaia-node] 缓存存在但过期/无效 ageMin=' + (age / 60000).toFixed(1) + ' → 走页内通道并刷新缓存');
  } catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[gaia-node] 缓存读取失败: ' + String(e && e.message || e)); } // ENOENT=首跑无缓存，静默
  return null;
}
function gaiaSaveAuth(token) {
  try { mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); writeFileSync(GAIA_AUTH_FILE, JSON.stringify({ token, capturedAt: Date.now() }), { mode: 0o600 }); } catch {}
}
let GAIA_NODE_TRIED = false; // 401 后禁再走 node（防止死循环），本进程内恒走页内
let GAIA_NODE_LOGGED = false; // 只打首条直跑日志（全链十几次调用，逐条打会刷屏）
async function gfetch(path, opts = {}) {
  if (ticket) return gaiaRequest(ticket,path,opts);
  const cached = GAIA_NODE_TRIED ? null : gaiaLoadAuth();
  if (cached) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch('https://gaia.zhangyue.com' + path, Object.assign({
        signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cached },
      }, opts));
      clearTimeout(to);
      if (r.status === 401) { GAIA_NODE_TRIED = true; console.error('[gaia-node] 缓存 token 401 → 回落页内通道'); }
      else {
        const t = await r.text();
        if (!GAIA_NODE_LOGGED) { GAIA_NODE_LOGGED = true; console.error('[gaia-node] 纯 HTTP 直跑命中缓存 token（免浏览器）: ' + path.slice(0, 60)); }
        try { return JSON.parse(t); } catch { return { err: '非JSON响应: ' + t.slice(0, 160) }; }
      }
    } catch (e) { clearTimeout(to); GAIA_NODE_TRIED = true; console.error('[gaia-node] node 直跑异常 → 回落页内通道: ' + String(e && e.message || e)); }
  }
  return ev(`(async () => {
    const token = localStorage.getItem('token') || localStorage.getItem('zyToken');
    if (!token) return '{"err":"no-token"}';
    const H = {'Content-Type':'application/json','Authorization':'Bearer ' + token};
    const init = Object.assign({ credentials: 'include', headers: H }, ${JSON.stringify(opts)});
    const r = await fetch(${JSON.stringify(path)}, init);
    return await r.text();
  })()`).then(raw => { try { return JSON.parse(String(raw)); } catch (e) { return { err: '非JSON响应: ' + String(raw).slice(0, 160) }; } });
}
function die4(msg) { console.error(msg + ' → 停下问'); process.exit(4); }
// ── 2026-11-08 登录态自愈（login-heal）：探针→自动填登（独立临时 tab）→本页归位重验；失败 exit 3 停问，禁硬闯 ──
async function ensureSession(why) {
  const probe = async () => { try { const me = await gfetch('/gaia/v1/open_api/user'); return (me && me.body && me.body.agent_id) ? me : null; } catch { return null; } };
  const me0 = await probe();
  if (me0) return me0;
  console.error(`[login-heal] 登录态失效（${why}）→ 自动填登自愈`);
  // 2026-11-15 P2（作者裁定2/6）：档 plats.掌阅 account+password 两值齐 → 覆盖 login-heal 的 config 凭据；缺任一回落 config（零变化）。值不回显。
  const dcG = bSetLoginCred('掌阅');
  if (dcG) console.error('[login-heal] 凭据=档覆盖（L1_ACC_SET，值不回显）');
  const h = await loginHeal({ port: PORT, platform: 'gaia', ...(dcG ? { user: dcG.account, pass: dcG.password } : {}) });
  if (!h.ok) { console.error(`[login-heal] 自动填登未成功（${h.detail}）→ exit 3 停问人工（禁硬闯）`); process.exit(3); }
  await send('Page.navigate', { url: 'https://gaia.zhangyue.com/promotion-config/promotion-link-list' }).catch(() => {}); // 自愈走独立临时 tab → 本页归位后重验
  await sleep(2500);
  const me1 = await probe();
  if (!me1) { console.error('[login-heal] 自愈后仍无 agent_id → exit 3 停问人工'); process.exit(3); }
  console.error('[login-heal] 登录态自愈成功');
  return me1;
}
let API_CTX = null;
async function apiLoginResolve() {
  if (API_CTX) return API_CTX;
  const me = ticket ? await gfetch('/gaia/v1/open_api/user') : await ensureSession('apiLoginResolve');
  if (ticket && (String(me.body?.agent_id) !== String(ticket.identity) || String(me.body?.id) !== process.env.GAIA_TICKET_UID)) throw Error('gaia-ticket-identity-changed');
  const agentId = me.body.agent_id, uid = me.body.id;
  // 2026-10-23 改造：页内通道登录成功后回写 token 缓存（供下次 node 直跑；值禁打印）
  if (!ticket) try { const t = await ev(`localStorage.getItem('token') || localStorage.getItem('zyToken') || ''`); if (typeof t === 'string' && t.length > 20) { gaiaSaveAuth(t); console.error('[gaia] token 已缓存（供 node 直跑）'); } } catch {}
  const apps = await gfetch(`/gaia/v1/open_api/pay/book/reseller_app/list?reseller_id=${agentId}`);
  if ((listApps || listTemplates) && !Array.isArray(apps?.body?.items)) throw Error('掌阅应用列表查询失败，请重新刷新');
  const flat = [];
  for (const it of (apps && apps.body && apps.body.items) || []) for (const c of (it.children || [])) flat.push({ ...c, __group: String((it && it.name) || '') }); // 2026-11-09 留资产类型分组名（消歧用）
  // 小程序发现不依赖作者内置应用；新账号没有旧应用也能完整枚举。
  if (process.env.GAIA_LIST_APP === '1') return { agentId, uid, apps: flat };
  let appHit = listTemplates || ticket ? flat.filter(x => x.name === APP) : flat.filter(x => String(x.name || '').includes(APP));
  // 2026-11-09 appType 消歧（掌阅新表「抖音小程序：墨影故事会」）：同名应用跨资产类型多命中时按 l1-params appType 收窄
  const APP_TYPE = process.env.GAIA_APP_TYPE || (listTemplates ? '' : l1AppType('掌阅', acc(), NB_CHAIN ? 'nb' : 'std') || '');
  if (process.env.GAIA_APP_TYPE) appHit = appHit.filter(x => gaiaAppType(x.name, x.__group) === APP_TYPE);
  else if (appHit.length > 1 && APP_TYPE) {
    const g = appHit.filter(x => gaiaAppType(x.name, x.__group) === APP_TYPE);
    if (g.length) { console.error(`[API] 应用「${APP}」跨资产类型 ${appHit.length} 命中 → 按 appType「${APP_TYPE}」收窄 ${g.length} 个（分组: ${appHit.map(x => x.__group || '?').join('/')}）`); appHit = g; }
  }
  if (appHit.length !== 1) die4(`[API] 应用「${APP}」命中 ${appHit.length} 个，候选: ` + flat.map(x => `${x.name}${x.__group ? '[' + x.__group + ']' : ''}`).join(' / ').slice(0, 240));
  API_CTX = { agentId, uid, APPU: appHit[0].uniq_id, APPN: appHit[0].name, apps: flat }; // 2026-11-14 v3：全量应用清单带出（GAIA_LIST_TPL 吐「应用」候选，零额外请求）
  console.error(`[API] 登录OK reseller_id=${agentId} uid=${uid}｜应用=${API_CTX.APPN} (${API_CTX.APPU})`);
  return API_CTX;
}
async function apiGetBookRow(agentId, APPU, bookId) {
  // URL=页面终查参数集全同款（v8 抓包真值；psize=10 分页位——漏它后端 page_size=0 恒空表）
  const r = await gfetch(`/gaia/v1/open_api/pay/book/getBookInfoList?reseller_id=${agentId}&application_key=${APPU}&page=1&psize=10&audit_status=3&scheme_id=39&book_ids=${bookId}&book_content_type=&author=&category_sex=&is_complete=&total=0&size=10&sort=&order=`);
  return (r && r.body && ((r.body.list || []).find(x => String(x.book_id) === String(bookId)) || (r.body.list || [])[0])) || null;
}
// 写段主体（01 档与全API流共用）：行查询→选项解析→构造→dump对账→DRY出口→POST
async function apiSubmitFlow(ctx) {
  const { agentId, APPU, APPN } = await apiLoginResolve();
  const row = ctx.apiRow || await apiGetBookRow(agentId, APPU, ctx.bookId);
  if (!row) die4(`[API建链] getBookInfoList 无行 book_id=${ctx.bookId}`);
  if (!row.third_book_id) die4('[API建链] 行缺 third_book_id（禁猜）: ' + JSON.stringify(row).slice(0, 240));
  console.error(`[API] 行: ${row.book_name} third_book_id=${row.third_book_id}`);
  const cb = await gfetch('/gaia/v1/open_api/price/book/callback/select/findIdName', { method: 'POST', body: JSON.stringify({ keyword: STRAT, page: 1, page_size: 20, reseller_id: agentId, business_type: 'read' }) });
  const cbList = (cb && cb.body && cb.body.list) || [];
  const cbHits = matchName(cbList, STRAT);
  let cbHit = null;
  if (cbHits.length === 1) cbHit = cbHits[0];
  else if (cbHits.length > 1) {
    const pin = CB_WANT_ID || CB_ID_PIN[STRAT] || ''; // 2026-11-09 真源 ID 优先（l1-params callback.id），旧表 CB_ID_PIN 兜底
    cbHit = (pin && cbHits.find(x => String(x.id) === String(pin))) || null;
    if (cbHit) console.error(`[API] 回传「${STRAT}」重名${cbHits.length}条 → 按 ID 钉选 #${cbHit.id}`);
  }
  if (!cbHit) die4(`[API建链] 回传策略「${STRAT}」命中 ${cbHits.length}，候选: ` + cbList.map(x => `${x.name}#${x.id}`).join(' / ').slice(0, 260));
  // 2026-11-09 回传 ID 复核（真源 l1-params callback.id）：同名不同 ID=串档风险 → 停下问（同 NB 收银台复核口径）
  if (CB_WANT_ID && String(cbHit.id) !== String(CB_WANT_ID)) die4(`[API建链] 回传 ID 漂移：真源 ${CB_WANT_ID} 实际 ${cbHit.id}（${cbHit.name}）→ 停下问`);
  const CBID = cbHit.id;
  const CBID_NUM = /^\d+$/.test(String(CBID)) ? +CBID : String(CBID); // 2026-11-09 C 档回传 ID 为十六进制串（9527591d）→ 禁裸 + 转数字（NaN 会把 payload 打成 null）；数值 ID 零变化
  console.error(`[API] 回传策略=${cbHit.name} → ${CBID}`);
  const cKey = CASHIER.replace(/W$/, '');
  // 2026-11-09 收银台 ID 复核扩到常规链（真源 l1-params recharge.id 按名反查标号档；A 标1=抖大A-wzl(0e2c223e)/标2=抖大B-wzl(2b66a2b1)、B=抖小-xzl(45bc074e)、NB=抖汐-xzl(5ba6135b)）
  const cashWantId = (() => {
    if (NB_CHAIN) return String(NB_CASHIER_ID || '');
    for (const m of [1, 2]) { const c = l1Recharge('掌阅', acc(), 'std', m); if (c && c.name === CASHIER && c.id) return String(c.id); }
    return '';
  })();
  const pickTpl = async rtype => {
    const rr = await gfetch('/gaia/v1/open_api/pay/book/search/recharge', { method: 'POST', body: JSON.stringify({ name: cKey, page: 1, page_size: 10, reseller_id: agentId, app_id: APPU, recharge_type: rtype }) });
    const lst = (rr && rr.body && rr.body.list) || [];
    let hits = matchName(lst, CASHIER);
    if (hits.length > 1 && cashWantId) { const byId = hits.find(x => String(x.id) === cashWantId); if (byId) { console.error(`[API] 收银台「${CASHIER}」重名${hits.length}条 → 按 ID 钉选 #${byId}`); hits = [byId]; } }
    if (hits.length !== 1) die4(`[API建链] 收银台(type=${rtype})「${CASHIER}」命中 ${hits.length}，候选: ` + lst.map(x => `${x.name}#${x.id}`).join(' / ').slice(0, 260));
    // 名称命中后**按 ID 复核**（NB 链 A/B 同名不同 ID 防串档；2026-11-09 常规链同闸，真源 l1-params id）
    if (cashWantId && String(hits[0].id) !== cashWantId) die4(`[API建链] 收银台(type=${rtype}) ID 漂移：真源 ${cashWantId} 实际 ${hits[0].id}（${hits[0].name}）→ 停下问`);
    console.error(`[API] 收银台 type${rtype}=${hits[0].name} → ${hits[0].id}${cashWantId ? '（ID 复核通过）' : ''}`);
    return hits[0].id;
  };
  const FIRST_R = await pickTpl(1), FOLLOW_R = await pickTpl(2);
  const sp = await gfetch(`/gaia/v1/open_api/applications/${APPU}/source/has_permission`);
  const enums = ((sp && sp.body && sp.body.items) || []).map(x => x.enum);
  if (!enums.includes('toutiao2')) die4('[API建链] 媒体枚举无 toutiao2（dump 常量失效，禁猜）: ' + enums.join('/'));
  console.error(`[API] 媒体枚举含 toutiao2 ✓（${enums.length} 项）`);
  const payload = {
    name: NAME, source: 'toutiao2', start_pay_section: +PAYCH, book_chapter: 1,
    book_id: +row.book_id, book_name: row.book_name,
    first_recharge: FIRST_R, follow_recharge: FOLLOW_R,
    pay_type: 30, price: +PRICE, callback_conf_reseller_id: CBID_NUM, count: 1,
    application_uniq_id: APPU, app_type: APPU, application_name: APPN,
    reseller_id: +agentId, third_book_id: row.third_book_id
  };
  // 与 P0 dump 契约对账：键集全等（硬闸）+ 常量4项全等（硬闸）
  try {
    const dump = JSON.parse(readFileSync('runner/tmp/gaia-dump-post.json', 'utf8')).payload;
    const dk = Object.keys(dump).sort().join(','), pk = Object.keys(payload).sort().join(',');
    if (dk !== pk) die4(`[API建链] payload 键集 ≠ dump 契约\ndump: ${dk}\nnew : ${pk}`);
    for (const k of ['source', 'pay_type', 'book_chapter', 'count']) {
      if (String(dump[k]) !== String(payload[k])) die4(`[API建链] 常量字段 ${k} ≠ dump: dump=${dump[k]} new=${payload[k]}`);
    }
    console.error('[API] payload 键集+常量4项与 dump 契约全等 ✓');
  } catch (e) { console.error('[API] dump 对账跳过（' + String(e).slice(0, 80) + '）'); }
  if (process.env.GAIA_API_DRY === '1') { console.error('【GAIA_API_DRY】payload 就绪，不提交（零写入）:'); console.error(JSON.stringify(payload, null, 1)); process.exit(0); }
  const cr = await gfetch('/gaia/v1/open_api/price/book/link/create', { method: 'POST', body: JSON.stringify(payload) });
  if (!cr || cr.code !== 0) die4('[API建链] create 失败: ' + JSON.stringify(cr).slice(0, 300));
  console.error('✅ API 建链成功 code=0｜响应=' + JSON.stringify(cr.data !== undefined ? cr.data : (cr.body || {})).slice(0, 260));
  await sleep(2500);
  return payload;
}
// API 回查：link/list 按书过滤、同名优先、created_at 最新排序（自建排序=不赌页面表序）
// FG=channel_id（10位真值口径，对照 DOM 表列推广链接ID=1007355779；行主键 id 是另一个字段不许用）
async function apiFindLinkHttp(bookId) {
  const { agentId, uid, APPU } = await apiLoginResolve();
  const r0 = await gfetch('/gaia/v1/open_api/price/book/link/list', { method: 'POST', body: JSON.stringify({ reseller_id: [agentId], application_uniq_id: [APPU], users: [uid], total: 0, page: 1, size: 50, limit: 50, book_id: [+bookId] }) });
  // 2026-10-30 根治（零写入探针 gaia-linklist-probe 实证）：link/list 的服务端 book_id 过滤**不生效**
  //   （带过滤与不带过滤 total 同为 798），而原实现只取 page1 50 行 → 账号链接数过 50 后建后回查必假阴性 exit 2
  //   （《灰烬里的勋章》FG=1007355779 已在库却落在 page2）。改分页扫全（同 path-fetch 掌阅段口径，total 封顶+页数上限防失控）。
  const all = [];
  let total = 0;
  for (let page = 1; page <= 40; page++) {
    const r = page === 1 ? r0 : await gfetch('/gaia/v1/open_api/price/book/link/list', { method: 'POST', body: JSON.stringify({ reseller_id: [agentId], application_uniq_id: [APPU], users: [uid], total: 0, page, size: 50, limit: 50, book_id: [+bookId] }) });
    const l = (r && r.body && r.body.list) || [];
    all.push(...l);
    total = (r && r.body && (r.body.total_count || r.body.total)) || 0;
    if (!l.length || all.length >= total) break;
  }
  let mine = all.filter(x => String(x.book_id) === String(bookId) && String(x.name || '') === NAME);
  if (!mine.length) mine = all.filter(x => String(x.book_id) === String(bookId));
  if (!mine.length) { console.error(`[API] 回查未命中 book_id=${bookId}（link/list 扫全 ${all.length} 行/total=${total}）→ 停下问`); process.exit(2); }
  mine.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const m = mine[0];
  // 2026-10-30 补 rowId=行主键 id（invert_config 的入参是它，不是 channel_id）
  const hit = { id: String(m.channel_id), name: m.name, create: m.created_at, rowId: String(m.id) };
  if (!/^\d{8,}$/.test(hit.id)) die4(`[API] 回查行 channel_id 异常「${hit.id}」（FG=channel_id 口径核验失败）`);
  console.error(`[API] 回查命中: ${hit.id}｜${hit.name}｜创建=${hit.create}｜同书 ${mine.length} 条（取最新）`);
  return hit;
}
// 时间闸：建后回查命中行必须晚于本次启动（同名旧链静默错数防护）；LOOKUP（查历史）与 30min 窗复用（REUSED_WIN）在调用点跳过
function assertFresh(hit, phase) {
  const ts = Date.parse(hit.create);
  if (!isFinite(ts) || ts < T0 - 5000) {
    console.error(`【时间闸】${phase}：命中行创建=${hit.create} 早于本次运行起点（同名旧链嫌疑）→ 停下问`);
    process.exit(4);
  }
}
// API 新建以提交前后的完整同名 FG 集合核验，不依赖平台与本机时钟同步。
async function apiExactLinkSnapshot(bookId) {
  const { agentId, uid, APPU } = await apiLoginResolve();
  const rows = new Map(), rowIds = new Set();
  let total;
  for (let page = 1; page <= 40; page++) {
    const r = await gfetch('/gaia/v1/open_api/price/book/link/list', { method:'POST', body:JSON.stringify({
      reseller_id:[agentId], application_uniq_id:[APPU], users:[uid], total:0, page, size:50, limit:50, book_id:[+bookId],
    }) });
    const list = r?.body?.list, rawTotal = r?.body?.total_count ?? r?.body?.total;
    const count = /^\d+$/.test(String(rawTotal ?? '')) ? Number(rawTotal) : NaN;
    if ((r?.code != null && Number(r.code) !== 0) || !Array.isArray(list) || !Number.isSafeInteger(count) ||
        (total !== undefined && count !== total) || list.length > 50 ||
        (!list.length && rowIds.size < count)) throw Error('掌阅推广链接列表返回不完整');
    total = count;
    for (const row of list) {
      const rowId = String(row?.id ?? '');
      if (!/^\d+$/.test(rowId) || rowIds.has(rowId)) throw Error('掌阅推广链接列表行异常或重复');
      rowIds.add(rowId);
      if (String(row.book_id) !== String(bookId) || String(row.name || '') !== NAME) continue;
      const id = String(row.channel_id ?? '');
      if (!/^\d{8,}$/.test(id) || rows.has(id)) throw Error('掌阅同书同名推广链接 ID 异常或重复');
      rows.set(id, { id, name:row.name, create:row.created_at, rowId });
    }
    if (rowIds.size === total) return rows;
    if (rowIds.size > total) throw Error('掌阅推广链接列表总数不一致');
  }
  throw Error('掌阅推广链接列表超过分页上限');
}
function gaiaNewLink(before, after) {
  const added = [...after].filter(([id]) => !before.has(id));
  if (added.length !== 1) throw Error(`掌阅建链已返回成功，回查新增同名链接 ${added.length} 条，无法唯一确认。请核对链接列表`);
  return added[0][1];
}

// ── 30min 预检（2026-11-02 作者令·L1 30min 统一防重窗，真源 runner/l1dup.mjs）──────
//   同 book_id+链接名（名含 E 段 → NB/常规分键互不相通）最新一条（created_at 倒序）；
//   查无/接口异常 → null（放行建链，照旧）。与 apiFindLinkHttp 同分页扫全口径，但不 exit（预检≠回查）。
async function apiPreCheckLink(bookId) {
  try {
    const { agentId, uid, APPU } = await apiLoginResolve();
    const all = [];
    let total = 0;
    for (let page = 1; page <= 40; page++) {
      const r = await gfetch('/gaia/v1/open_api/price/book/link/list', { method: 'POST', body: JSON.stringify({ reseller_id: [agentId], application_uniq_id: [APPU], users: [uid], total: 0, page, size: 50, limit: 50, book_id: [+bookId] }) });
      const l = (r && r.body && r.body.list) || [];
      all.push(...l);
      total = (r && r.body && (r.body.total_count || r.body.total)) || 0;
      if (!l.length || all.length >= total) break;
    }
    const mine = all.filter(x => String(x.book_id) === String(bookId) && String(x.name || '') === NAME);
    if (!mine.length) return null;
    mine.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return mine[0];
  } catch (e) { console.error('[30min窗] 预检异常 → 放行建链: ' + String(e && e.message || e)); return null; }
}
// 2026-10-30 作者令「逆 gfetch token 把路径参数接口打通（根治：掌阅以后每本自动有 path）」：
//   回查命中后用同一套 Bearer 通道（缓存 token 纯 HTTP 直跑 / 401 回落页内）调 invert_config
//   取 start_page+start_params 拼推广链接 → 契约自带 pages/ 开头路径，网关 L4 不再走 path-fetch（免浏览器页内取数）。
//   拼法与 path-fetch.mjs 掌阅段逐字节同款（start_page 尾 '?' 与 start_params 头 '?' 归一，杜绝双问号）。
//   取不到只留空不阻断建链（与宜阅 2026-10-22 口径一致）→ 网关自动回落 path-fetch 保底，零回归。
async function gaiaPromoteUrl(rowId) {
  if (!rowId) return '';
  const cfg = await gfetch('/gaia/v1/open_api/price/book/link/invert_config?id=' + rowId);
  const body = (cfg && cfg.body) || {};
  const pu = body.start_page && body.start_params
    ? (String(body.start_page).replace(/\?+$/, '') + '?' + String(body.start_params).replace(/^\?+/, ''))
    : '';
  if (!pu) console.error(`[path] invert_config 无路径 rowId=${rowId} code=${cfg && cfg.code} msg=${String(cfg && cfg.msg || '').slice(0, 80)} → 契约留空，L4 回落 path-fetch`);
  else console.error(`[path] 推广链接已直取（免 path-fetch）: ${pu.slice(0, 90)}`);
  return pu;
}
async function emitContract(hit, markVal) {
  const code = `【T${holder()}-B${ncBook(BOOK)}-P掌阅-PF中短-E${edan('掌阅')}-FG${hit.id}】`;
  const promoteUrl = await gaiaPromoteUrl(hit.rowId);   // DOM 保底路 hit 无 rowId → 恒空 = 旧行为零回归
  console.error(`契约命中: ${hit.id} ${hit.name} 创建=${hit.create}${promoteUrl ? '｜推广链接=' + promoteUrl : '｜推广链接=空（回落 path-fetch）'}`);
  console.log(JSON.stringify({ 命名码: code, 推广ID: hit.id, 推广链接: promoteUrl, 首个付费章: Number(PAYCH) || 0, 标号: markVal, 书名: BOOK }));
}

// ── 只读枚举档（2026-10-21 一类档 L1 充值/回传参数分档实测；作者授权「给跑手加只读枚举档」）──
//   GAIA_LIST_TPL=1 → 把「回传策略 / 收银台(recharge_type 1/2)」候选表原样打出后 exit 0。
//   不搜书不建链不改价零写入；走本跑手自带的页内 Bearer 通道（外部探针拿不到 localStorage token，
//   番茄/七猫同款原因）。收银台按 app_id 分域 → 必须先经 apiLoginResolve 按 APP 命中应用再取表。
//   用法：GAIA_LIST_TPL=1 node runner/gaia-run1.mjs <端口> <页面match> <应用搜索词>（书名可省）
if (process.env.GAIA_LIST_APP === '1') {
  const { agentId, uid, apps } = await apiLoginResolve();
  console.log(JSON.stringify({ 应用: apps.map(a => ({ 名: String(a.name || ''), id: String(a.uniq_id || ''), 组: String(a.__group || ''), 类型: gaiaAppType(a.name, a.__group) })), 登录身份: { agent_id: String(agentId || ''), uid: String(uid || '') } }));
  process.stdout.write('', () => process.exit(0));
  await new Promise(() => {});
} else if (process.env.GAIA_LIST_TPL === '1') {
  const { agentId, APPU, APPN } = await apiLoginResolve();
  async function candidates(endpoint, query, pageSize) {
    const result = new Map();
    for (let page = 1; ; page++) {
      const response = await gfetch(endpoint, { method: 'POST', body: JSON.stringify({ ...query, page, page_size: pageSize }) });
      if (Number(response?.code) !== 0 || !Array.isArray(response?.body?.list)) throw Error('掌阅候选查询失败，请重新刷新');
      const rows = response.body.list;
      const before = result.size;
      for (const row of rows) result.set(String(row.id), { 名: row.name, ID: row.id });
      if (rows.length < pageSize) return [...result.values()];
      if (result.size === before) throw Error('掌阅候选分页重复，请重新刷新');
    }
  }
  const callbacks = await candidates('/gaia/v1/open_api/price/book/callback/select/findIdName',
    { keyword: '', reseller_id: agentId, business_type: 'read' }, 50);
  const cashiers = await Promise.all([1, 2].map(recharge_type => candidates('/gaia/v1/open_api/pay/book/search/recharge',
    { name: '', reseller_id: agentId, app_id: APPU, recharge_type }, 10)));
  for (const table of [callbacks, ...cashiers]) console.log(JSON.stringify(table));
  // 2026-11-14 v3（小程序先行令）：全量应用清单随枚举档吐出（apiLoginResolve 已拉 reseller_app/list，零额外请求）
  //   → 档管理「刷新小程序」候选；必须打在三段数组之后（既有适配器按 vals[0..2] 取回传/收银台，按键取值更稳）
  console.log(JSON.stringify({ 应用: (API_CTX.apps || []).map(a => ({ 名: String(a.name || ''), id: String(a.uniq_id || ''), 组: String(a.__group || '') })) }));
  // 2026-11-16 作者令「回传和充值必须在指定的账号中探针」：身份段（apiLoginResolve 登录所得 reseller_id，零额外请求；锚值）
  console.log(JSON.stringify({ 登录身份: { agent_id: String(agentId || ''), uid: String((API_CTX || {}).uid || '') } }));
  await new Promise(resolve => process.stdout.write('', resolve));
  process.exit(0);
}

// 2026-10-21 档位落值：V3 命令表不传第6位（收银台）/第8位（回传）→ 缺省按 isB×isT1 取《一类账号配置.txt》实测值；
//   一类 A 沿用二类 A（作者令「一类 A 全沿用二类 A」）；一类 B=回传「微小-卡50%」(L92) + 支付模板「中篇小额」(L94)。
//   显式传值优先级不变 → 二类路径零回归。
const isB1 = () => isB() && isT1();
// 2026-10-21 作者裁决两条（双端口零写入枚举实证后定）：
//   ① 回传默认=「卡50%」(#3857)：原「卡50%W」实证**不在回传表**（9223/9263 双端口枚举 10 条 0 命中，表内只有卡50%=3857）→
//      死值修复，不是换档；A 账号侧其余参数（小程序/收银台/价）一律不动（作者令「A账号侧的所有平台均不变！」）。
//   ② 价「均为2」（作者答「一类 B 价格口径」）→ 一类 B 定价 2（对小额档收银台「中篇小额」）；A 与二类 B 沿用 4（大额档）。
//   两者都仍显式传参优先（STRAT_ARG/PRICE_ARG）→ 命令表显式值零回归。
// 2026-10-23 三账号 C（王伟）：回传=卡50(3198)／收银台=微小-新(f1429414)／价格=2（作者确认「确认是2」，微小=小额档）〔旧档=晓看书局时代史实；2026-11-09 换表后 C 现行值=青檐小说/微高39.9/抖超超小/回传卡50 3198+NB卡25 3196，真源 l1-params 掌阅 C〕
const STRAT = STRAT_ARG || (l1Callback('掌阅', acc(), NB_CHAIN ? 'nb' : 'std') || {}).name || (isC() ? '卡50' : (isB1() ? '微小-卡50%' : '卡50%')); // 2026-11-03 NB 回传按链取；2026-11-09 掌阅新表 AB 公用 std+nb 均=卡50%W(3121)（原 A=卡50%/B=ROI 作废）
// 2026-10-30 作者令「按推荐」：掌阅回传「卡50%」现重名 3 条(#3857/#3825/#3726) → 撞名时按 ID 钉选 #3857（跑手原缺省本意）。
//   仅当 STRAT 名字面命中本表才钉选；其它 STRAT（卡50/微小-卡50% 等）不受影响，仍要求唯一命中，歧义照旧 die4 停问。
//   2026-11-09 起真源 id（l1-params callback.id）优先于本表（新表 卡50%W#3121）→ CB_WANT_ID。
const CB_ID_PIN = { '卡50%': 3857 };
const CB_WANT_ID = (l1Callback('掌阅', acc(), NB_CHAIN ? 'nb' : 'std') || {}).id || ''; // 2026-11-09 回传按真源 ID 钉选/复核（防同名不同 ID 串档，同 NB 收银台复核口径）
const PRICE = PRICE_ARG || (l1Chain('掌阅', acc(), NB_CHAIN ? 'nb' : 'std') || {}).price || (isC() ? '2' : (isB1() ? '2' : '4'));
// ── 2026-10-24 两链拆分：NB 链（网关注入 L1_CHAIN=nb）充值换 NB 模板（真源 account.L1_NB_TPL → 2026-11-03=抖汐-xzl 5ba6135b）──
//   回传 2026-11-03 起按链取（NB 单列 ROI 3903·AB同值，见上方 STRAT）；未回填 → exit 4 停问作者，**禁回落常规充值**（作者令）
const NB_CASHIER_ID = NB_CHAIN ? l1NbTplOf('掌阅', acc()) : null; // 2026-11-09 串档修（同 11-08 dz/qm/zh 族）：原 isB()?'B':'A' 致 C 拿 A 的 NB 收银台
if (NB_CHAIN && !NB_CASHIER_ID) { console.error('STOP: 掌阅 NB 链收银台未回填（account.L1_NB_TPL.掌阅）→ 停问作者，禁回落常规充值'); process.exit(4); }
const cashOf = m => ((l1Recharge('掌阅', acc(), NB_CHAIN ? 'nb' : 'std', m) || {}).name) || (NB_CHAIN ? '抖汐-xzl' : (isC() ? '微小-新' : (isB1() ? '中篇小额' : (m === 1 ? '中短大额W' : '超短大额W')))); // 2026-11-02 l1-params 优先
console.error('[stage] start');
// ── 全API流（SKIP_DRAWER=缺省档；自包含，成功/失败终点必 exit，UI 段自然不执行）──
if (SKIP_DRAWER) {
  console.error('[stage] login');
  const { agentId, uid, APPU } = await apiLoginResolve();
  console.error('[stage] search');
  const nb = await gfetch(`/gaia/v1/open_api/search/pay/book/channel/price/getBookNameList?application_uniq_id=${APPU}&name=${encodeURIComponent(BOOK)}&page=1&size=10&reseller_id=${agentId}&scheme_id=39`);
  const items = (nb && nb.body && nb.body.items) || [];
  if (!items.length) { console.error(`书库无「${BOOK}」（联想0命中；code=${nb && nb.code} msg=${nb && nb.msg}）→ 停下问`); process.exit(2); }
  if (items.length > 1) console.error(`⚠ 联想 ${items.length} 命中，取第一本（UI 同款口径）: ` + items.map(x => x.name).join(' / ').slice(0, 200));
  const bookId = items[0].id;
  console.error(`[API] 联想命中: ${bookId} ${items[0].name}`);
  console.error('[stage] prep');
  const row = await apiGetBookRow(agentId, APPU, bookId);
  if (!row) { console.error(`getBookInfoList 无行 book_id=${bookId} → 停下问`); process.exit(2); }
  if (!PAYCH) PAYCH = String(row.default_pay_section || '').trim();
  const diff = (parseInt(row.chapter_count, 10) || 0) - (parseInt(row.default_pay_section, 10) || 0);
  const mark = diff >= 4 ? 1 : 2;
  if (!CASHIER) CASHIER = cashOf(mark);
  console.error(`收集信息(API): 章节=${row.chapter_count} 默认付费章=${row.default_pay_section} 差值=${diff} → 标号${mark} → 收银台=${CASHIER} 开始付费章节=${PAYCH}`);
  console.error('[stage] create');
  let hit;
  if (ticket) {
    const before = await apiExactLinkSnapshot(row.book_id);
    const latest = [...before.values()].sort((a,b)=>String(b.create).localeCompare(String(a.create)))[0];
    if (latest && (process.env.GAIA_LOOKUP === '1' || l1ShouldReuse(latest.create))) {
      hit = latest;
      console.error('[API] 已复用同名推广链接 '+hit.id);
    } else {
      if (process.env.GAIA_LOOKUP === '1') throw Error('所选档未找到同名推广链接');
      await apiSubmitFlow({bookId:row.book_id,apiRow:row});
      hit = gaiaNewLink(before,await apiExactLinkSnapshot(row.book_id));
    }
  } else {
    if (process.env.GAIA_LOOKUP !== '1') await apiSubmitFlow({bookId:row.book_id,apiRow:row});
    hit = await apiFindLinkHttp(String(row.book_id));
    if (process.env.GAIA_LOOKUP !== '1') assertFresh(hit,'建后回查');
  }
  console.error('[stage] verify');
  await emitContract(hit, mark);
  // 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
  process.stdout.write('', () => process.exit(0));
  await new Promise(() => {});
}

console.error('[stage] login');
// ── 0) 刷新，从干净状态起步（清掉残留弹层/残留 opened 标记）
await ensureSession('启动自检'); // 2026-11-08 登录态自愈：UI/API 双模统一开跑前自检（含自动填登），正常态零成本探针即过
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await sleep(6000);
const BOOK_URL = 'https://gaia.zhangyue.com/promotion-config/reseller-book-list';
let inBook = await ev(`location.href.includes('reseller-book-list')`);
if (!inBook) {  // 刷新会保留原路由（可能停在推广链接列表等），直接回书籍管理
  await send('Page.navigate', { url: BOOK_URL });
  await sleep(6000);
  inBook = await ev(`location.href.includes('reseller-book-list')`);
}
if (!inBook) { console.error('进不了书籍管理页，URL=', await ev('location.href'), '停下问用户'); process.exit(2); }

console.error('[stage] search');
// ── 1) 应用筛选
const stable = await waitStable();
if (!stable) { console.error('筛选栏始终未稳定，停下问用户'); process.exit(2); }
console.error('筛选栏已稳定', JSON.stringify(stable));
let r = await pick('应用', APP, APP, APP, false);
if (!r.ok) { console.error('应用筛选失败:', JSON.stringify(r)); process.exit(2); }
console.error(`应用 = ${r.got}`);
// ── 2) 书籍名称筛选（多候选 → 取第一本 + 记账）
const probe = await q(`(() => { const K = ${JSON.stringify(BOOK)}; const l = [...document.querySelectorAll('.arco-select-option')].filter(e => (e.innerText||'').includes(K)); return l.map(e => (e.innerText||'').replace(/\\s+/g,' ').trim()); })()`);
r = await pick('书籍名称', BOOK, BOOK, BOOK, false);
if (!r.ok) { console.error('书籍筛选失败:', JSON.stringify(r)); process.exit(2); }
console.error(`书籍名称 = ${r.got}`);

// ── 3) 取行数据（书籍ID/分类/章节数/默认付费章节）+ 多候选判定
const READ_ROW = `(() => { const rows = [...document.querySelectorAll('.arco-table-tr')].slice(1).map(tr => { const td = [...tr.querySelectorAll('td')].map(c => (c.innerText||'').replace(/\\s+/g,' ').trim()); return { id: td[0], name: td[1], cat: td[2], app: td[4], author: td[6], gender: td[8], words: td[9], chapters: td[11], payCh: td[12], ops: td[21] }; }).filter(x => x.id); return rows; })()`;
// 表格刷新是异步的：必须等到目标书籍ID 出现在行里，否则会读到上一屏/别的书（2026-10-04 曾错读《曾笑明月不照她》）
const WANT_ID = String(r.got || '').match(/(\d{6,})/);   // 2026-10-10 修：原 \\d 匹配字面反斜杠数字，WANT_ID 恒 null → 永远取 row[0] 错行
let row = [], target = null;
for (let i = 0; i < 20; i++) {
  row = await q(READ_ROW);
  target = WANT_ID ? row.find(x => x.id === WANT_ID[1]) : (row[0] || null);
  if (target) break;
  await sleep(1000);
}
if (!target) { console.error(`表格未出现目标书籍ID ${WANT_ID ? WANT_ID[1] : '(未知)'}（现有行：${row.map(x => x.id + ' ' + x.name).join(' / ')}），停下问用户`); process.exit(2); }
if (row.length > 1) { console.error(`筛选后表格有 ${row.length} 行，按书籍ID ${target.id} 取目标行：`); row.forEach(x => console.error(`   ${x.id} ${x.name}`)); }
if (target.cat && target.name && !target.name.includes(BOOK.slice(0, 4))) console.error(`⚠ 目标行书名与搜索词不符：行=${target.name} 搜索=${BOOK}`);
// 收集信息兜底：开始付费章节取行内「默认付费章节」；标号 = 章节数 - 默认付费章节（>=4→1）→ 收银台
if (!PAYCH) PAYCH = String(target.payCh || '').trim();
const diff = (parseInt(target.chapters, 10) || 0) - (parseInt(target.payCh, 10) || 0);
const mark = diff >= 4 ? 1 : 2;
if (!CASHIER) CASHIER = cashOf(mark); // 与 API 路(395行)同源：按档位取（C=微小-新／一类B=中篇小额／A=中短|超短大额W）
console.error(`收集信息: 章节=${target.chapters} 默认付费章=${target.payCh} 差值=${diff} → 标号${mark} → 收银台=${CASHIER} 开始付费章节=${PAYCH}`);
const multi = await q(`(() => { const K = ${JSON.stringify(BOOK)}; const l = [...document.querySelectorAll('.arco-select-option')].filter(e => (e.innerText||'').includes(K)); return l.length; })()`);
console.error(`选中行: ${target.id} ${target.name} | 分类=${target.cat} | 章节=${target.chapters} | 默认付费章=${target.payCh} | 下拉候选数=${multi}`);

// ── 4) 开抽屉（先关掉筛选弹层，再校验点击点顶层元素）
async function closeOpenPopups() {
  for (let i = 0; i < 4; i++) {
    const o = await q(`(() => { const v = [...document.querySelectorAll('.arco-select-view-opened, .arco-cascader-view-opened')].filter(x => !x.closest('.arco-drawer'))[0]; if (!v) return null; const r = v.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
    if (!o) return;
    await clickAt(o.x, o.y);
    await sleep(600);
  }
}
let opened = false;
for (let att = 1; att <= 3 && !opened; att++) {
  await closeOpenPopups();
  const b = await q(`(() => { const tr = [...document.querySelectorAll('.arco-table-tr')].find(r => (r.innerText||'').includes(${JSON.stringify(target.id)})); if (!tr) return {err:'no-row'}; const a = [...tr.querySelectorAll('a')].find(e => (e.innerText||'').trim() === '生成推广链接'); if (!a) return {err:'no-link'}; const r = a.getBoundingClientRect(); const x = Math.round(r.x+r.width/2), y = Math.round(r.y+r.height/2); const top = document.elementFromPoint(x,y); return {x, y, okTop: !!(top && (a===top || a.contains(top))), topTxt: top ? (top.innerText||'').replace(/\\s+/g,' ').slice(0,20) : null}; })()`);
  if (b.err) { console.error('行内链接异常:', b.err, '停下问用户'); process.exit(2); }
  if (!b.okTop) { console.error(`  [开抽屉] 第${att}次点击点被「${b.topTxt}」盖住，重试`); await sleep(800); continue; }
  await clickAt(b.x, b.y);
  await sleep(3000);
  opened = await q(`!!document.querySelector('.arco-drawer-body')`);
  if (!opened) console.error(`  [开抽屉] 第${att}次点完抽屉未开`);
}
if (!opened) { console.error('抽屉未打开，停下问用户'); process.exit(2); }
let dr = await q(`(() => { const d = document.querySelector('.arco-drawer'); const r = d.getBoundingClientRect(); return {x: Math.round(r.x), inVp: r.x>=0 && r.x<innerWidth}; })()`);
for (let i = 0; i < 8 && !dr.inVp; i++) { await sleep(500); dr = await q(`(() => { const d = document.querySelector('.arco-drawer'); const r = d.getBoundingClientRect(); return {inVp: r.x>=0 && r.x<innerWidth}; })()`); }
if (!dr.inVp) { await ev(`(() => { const d = document.querySelector('.arco-drawer'); d.classList.remove('slide-right-drawer-enter-from','slide-right-drawer-enter-active'); return 1; })()`); await sleep(500); console.error('⚠ 抽屉过渡被 resize 打断，已强制归位'); }
console.error('抽屉已打开');

console.error('[stage] prep');
// ── 5) 填字段
const steps = [];
const setInput = async (L, val) => { await ev(`(() => { const f = ${fld(L, true)}; const i = f.querySelector('input:not(.arco-select-view-input),textarea'); if (!i) return 0; const d = Object.getOwnPropertyDescriptor(i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value'); d.set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); return 1; })()`); await sleep(400); };
await setInput('推广名称', NAME);
let got = await readField('推广名称', true); steps.push(['推广名称', got, got === NAME]);
got = await readField('开始付费章节', true);
if (got.trim() === String(PAYCH)) { steps.push(['开始付费章节', got, true]); console.error(`开始付费章节 = ${got}（一致，不动）`); }
else { await setInput('开始付费章节', String(PAYCH)); got = await readField('开始付费章节', true); steps.push(['开始付费章节', got, got === String(PAYCH)]); console.error(`开始付费章节 → ${got}`); }
const cKey = CASHIER.replace(/W$/, '');
const r1 = await pick('首充收银台', cKey, CASHIER, CASHIER, true); steps.push(['首充收银台', r1.got || '', !!r1.ok]);
const r2 = await pick('复充收银台', cKey, CASHIER, CASHIER, true); steps.push(['复充收银台', r2.got || '', !!r2.ok]);
const r3 = await pick('书籍定价', null, '按章价格', '按章价格', true); steps.push(['书籍定价', r3.got || '', !!r3.ok]);
if (r3.ok) {
  // 价格必须真实键盘输入：原生 setter 只改 DOM，Vue 模型不更新 → 提交落库仍是旧值 0.9（2026-10-03 实测）
  const pb = await q(`(() => { const f = ${fld('书籍定价', true)}; const i = [...f.querySelectorAll('input')].find(x => x.placeholder === '' && x.getBoundingClientRect().width > 0); if (!i) return null; i.scrollIntoView({block:'center'}); const r = i.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2), before: i.value}; })()`);
  if (!pb) { console.error('价格输入框未找到'); steps.push(['价格(元)', '(无)', false]); }
  else {
    await clickAt(pb.x, pb.y); await sleep(400);
    await ev(`(() => { const f = ${fld('书籍定价', true)}; const i = [...f.querySelectorAll('input')].find(x => x.placeholder === '' && x.getBoundingClientRect().width > 0); if (i) i.focus(); return document.activeElement === i; })()`);
    await sleep(300);
    // 光标推到末尾，再逐字符删除直到清空（不依赖全选快捷键）
    for (let i = 0; i < 12; i++) await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    for (let i = 0; i < 14; i++) {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    }
    await sleep(400);
    const cleared = await ev(`(() => { const f = ${fld('书籍定价', true)}; const i = [...f.querySelectorAll('input')].find(x => x.placeholder === '' && x.getBoundingClientRect().width > 0); return i ? String(i.value) : '(无)'; })()`);
    console.error(`  [价格] 原「${pb.before}」→ 删除后「${cleared}」`);
    if (cleared !== '') { console.error('  [价格] 未清空，停下问用户'); process.exit(2); }
    await send('Input.insertText', { text: String(PRICE) });
    await sleep(500);
    const tb = await q(`(() => { const t = document.querySelector('.arco-drawer-title'); if (!t) return null; const r = t.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
    if (tb) await clickAt(tb.x, tb.y);          // 失焦，触发 change
    await sleep(600);
    const pv = String(await ev(`(() => { const f = ${fld('书籍定价', true)}; const i = [...f.querySelectorAll('input')].find(x => x.placeholder === '' && x.getBoundingClientRect().width > 0); return i ? String(i.value) : '(无)'; })()`));
    console.error(`价格(元): 原「${pb.before}」→ 全选删除后「${cleared}」→ 真实输入「${PRICE}」→ 回读「${pv}」`);
    const priceOk = parseFloat(pv) === parseFloat(PRICE);
    steps.push(['价格(元)', pv, priceOk]);
    if (!priceOk) console.error('  [价格] 数值不符');
  }
}
const r4 = await pick('回传策略', STRAT, STRAT, STRAT, true); steps.push(['回传策略', r4.got || '', !!r4.ok]);
const untouched = JSON.parse(String(await ev(`(() => { const g = L => { const f = ${fld('__x__', true)}; return null; }; const gv = L => { const f = [...document.querySelectorAll('.arco-drawer .arco-form-item')].find(x => (x.querySelector('label,[class*=label]')?.innerText||'').trim() === L); if (!f) return '(无)'; const s = f.querySelector('.arco-select-view'); if (s) return (s.innerText||'').replace(/\\s+/g,' ').trim(); const i = f.querySelector('input:not(.arco-select-view-input),textarea'); return i ? String(i.value) : '(空)'; }; return JSON.stringify({应用: gv('应用'), 媒体: gv('媒体'), 调起章节: gv('调起章节'), 生成数量: gv('生成数量')}); })()`)));
const bad = steps.filter(s => !s[2]);
console.log(JSON.stringify({ 书名: BOOK, 书籍ID: target.id, 分类: target.cat, 章节数: target.chapters, 默认付费章: target.payCh, 差值: diff, 标号: mark, steps, untouched, allOk: bad.length === 0, 多候选数: multi, 未提交: true }, null, 1));
if (bad.length) process.exit(4);
// GW_DRY 冒烟保护（2026-10-12）：DRY/DZ_NO_SUBMIT=1 强制测试态，压住 GAIA_SUBMIT，防假批真提交
const FORCE_DRY = process.env.DRY === '1' || process.env.DZ_NO_SUBMIT === '1';
if (FORCE_DRY || process.env.GAIA_PHASE1_ONLY === '1' || process.env.GAIA_NO_WAIT === '1' || process.env.GAIA_TEST === '1') {
  console.error(`【测试模式】跳过等待提交和 Phase 2（未提交）${FORCE_DRY ? '（DRY 强制）' : ''}`);
  console.log(JSON.stringify({ 命名码: '', 推广ID: '', 推广链接: '', 首个付费章: Number(PAYCH) || Number(target.payCh) || 0, 标号: mark, 书名: BOOK, 未提交: true }));
  // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
  process.stdout.write('', () => process.exit(0));
}

console.error('[stage] create');
// ── 6) 提交闸口：测试时可自动点击「生成推广链接」，否则等人手动点
// P2 payload 截获（GAIA_DUMP_POST=1，2026-10-19 作者令「p2」）：装 XHR/fetch 钩子拦 link/create 不放行=零写入，
// 拿 UI 真实提交契约 → runner/tmp/gaia-dump-post.json（dz DZ_DUMP_POST 同款对账金标准）
if (process.env.GAIA_DUMP_POST === '1') {
  console.error('【P2截获】安装钩子（拦 price/book/link/create 不放行，零写入）...');
  await ev(`(() => {
    window.__GADUMP = null;
    const match = u => typeof u === 'string' && u.indexOf('price/book/link/create') >= 0;
    const X = XMLHttpRequest.prototype, oOpen = X.open, oSend = X.send;
    X.open = function (m, u) { this.__ga = { m, u: String(u) }; return oOpen.apply(this, arguments); };
    X.send = function (body) {
      if (this.__ga && match(this.__ga.u)) {
        window.__GADUMP = { via: 'xhr', method: this.__ga.m, url: this.__ga.u, body: typeof body === 'string' ? body : String(body) };
        throw new Error('GAIA_DUMP拦截');
      }
      return oSend.apply(this, arguments);
    };
    const of = window.fetch;
    window.fetch = function (input, init) {
      const u = typeof input === 'string' ? input : (input && input.url) || '';
      if (match(u)) {
        window.__GADUMP = { via: 'fetch', method: (init && init.method) || (input && input.method) || 'POST', url: u, body: init && typeof init.body === 'string' ? init.body : String((init && init.body) || '') };
        return Promise.reject(new Error('GAIA_DUMP拦截'));
      }
      return of.apply(this, arguments);
    };
    return 'hook-ok';
  })()`);
  const dBtn = await q(`(() => { const b = [...document.querySelectorAll('.arco-drawer button')].find(x => (x.innerText||'').replace(/\\s+/g,'').trim() === '生成推广链接'); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
  if (!dBtn) { console.error('【P2截获】找不到抽屉「生成推广链接」按钮'); process.exit(2); }
  console.error(`【P2截获】点「生成推广链接」（钩子拦截不发出）@${dBtn.x},${dBtn.y}`);
  await clickAt(dBtn.x, dBtn.y);
  let dump = null;
  for (let i = 0; i < 24 && !dump; i++) { await sleep(500); const g = String(await ev('JSON.stringify(window.__GADUMP || null)')); if (g && g !== 'null') dump = JSON.parse(g); }
  if (!dump) { console.error('【P2截获】24 次轮询未捕获 link/create（钩子未触发），停下问'); process.exit(2); }
  let payload = {}; try { payload = JSON.parse(dump.body); } catch (e) { console.error('payload 非 JSON:', dump.body.slice(0, 300)); }
  writeFileSync('runner/tmp/gaia-dump-post.json', JSON.stringify({ capturedAt: new Date().toISOString(), via: dump.via, url: dump.url, payload }, null, 1));
  console.error('✅ 已捕获 link/create payload（请求未发出=零写入）→ runner/tmp/gaia-dump-post.json');
  console.error(JSON.stringify(payload, null, 1));
  process.exit(0);
}
// ── 6) 提交闸口（正文）
// GAIA_LOOKUP=1（2026-10-13）：零写入回查——不提交、不等抽屉，直接进 Phase2 查真实 FG（防重复建行）
// ── P2 写段分发（「一起做」重构：主体抽至 apiSubmitFlow，01 档与全API流共用；LOOKUP 恒跳过提交）──
let REUSED_WIN = false; // 30min 窗复用标记（2026-11-02）：复用旧链时跳过建后回查时间闸
let apiVerifiedHit;
if (API_MODE && API_SUBMIT && process.env.GAIA_LOOKUP !== '1') {
  try {
    const bookId = String(target.id);
    const before = await apiExactLinkSnapshot(bookId);
    const latest = [...before.values()].sort((a,b) => String(b.create || '').localeCompare(String(a.create || '')))[0];
    if (latest && l1ShouldReuse(latest.create)) {
      apiVerifiedHit = latest;
      console.error(`[30min窗] 已有同名推广链 FG=${latest.id}，复用不重建`);
    } else {
      await apiSubmitFlow({ bookId:target.id });
      apiVerifiedHit = gaiaNewLink(before, await apiExactLinkSnapshot(bookId));
      console.error(`[API] 核验唯一新增推广链 FG=${apiVerifiedHit.id}｜创建=${apiVerifiedHit.create}`);
    }
  } catch (error) { die4(error.message); }
} else if (API_SUBMIT && process.env.GAIA_LOOKUP !== '1') {
  // ── 2026-11-02 作者令·L1 30min 统一防重窗：同名最新一条 <30min → 复用跳过建链；≥30min → 放行重建（旧链保留）──
  const pre = await apiPreCheckLink(String(target.id));
  if (pre && l1ShouldReuse(pre.created_at)) {
    REUSED_WIN = true;
    console.error(`[30min窗] 已有同名推广链 FG=${pre.channel_id}（创建=${pre.created_at}，<30min）→ 复用不重建，直接回查吐契约`);
  } else {
    if (pre) console.error(`[30min窗] 已有同名推广链 FG=${pre.channel_id}（创建=${pre.created_at}，≥30min）→ 按 2026-11-02 统一口径重建（旧链保留）`);
    await apiSubmitFlow({ bookId: target.id });
  }
} else if (process.env.GAIA_LOOKUP === '1') {
  console.error('【回查模式】跳过提交与抽屉等待，直接查推广链接列表（零写入）');
} else {
let submitted = false;
if (process.env.GAIA_SUBMIT === '1') {
  const btn = await q(`(() => { const b = [...document.querySelectorAll('.arco-drawer button')].find(x => (x.innerText||'').replace(/\\s+/g,' ').trim() === '生成推广链接'); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2), txt: (b.innerText||'').trim()}; })()`);
  if (!btn) { console.error('找不到「生成推广链接」按钮，停下问'); process.exit(2); }
  console.error(`【自动提交】点击「${btn.txt}」 @${btn.x},${btn.y}`);
  await clickAt(btn.x, btn.y);
  for (let i = 0; i < 120; i++) {
    const closed = await ev(`!document.querySelector('.arco-drawer-body')`);
    if (closed) { submitted = true; break; }
    await sleep(1000);
  }
} else {
  console.error('【Phase 2】请点抽屉底部的「生成推广链接」；我检测到抽屉关闭后会自动去推广链接列表查新链ID。');
  for (let i = 0; i < 180; i++) {
    const closed = await ev(`!document.querySelector('.arco-drawer-body')`);
    if (closed) { submitted = true; break; }
    await sleep(1000);
  }
}
if (!submitted) { console.error('等待提交超时，退出码2'); process.exit(2); }
console.error('✅ 检测到抽屉已关闭，继续查推广链接列表...');
}

console.error('[stage] verify');
// ── 7) 推广链接列表页：先把「应用」切到 APP（2026-11-09 去硬编码「夏叶书楼」→ 真源 APP=墨影故事会；本段仅 GAIA_API=0 UI 保底路）──
// API 回查分发（GAIA_API=1 缺省：页内 link/list 直查，不导航不切应用；LOOKUP 跳时间闸）
if (API_MODE) {
  const hit = apiVerifiedHit || await apiFindLinkHttp(String(target.id));
  if (!apiVerifiedHit && process.env.GAIA_LOOKUP !== '1' && !REUSED_WIN) assertFresh(hit, '建后回查');
  await emitContract(hit, mark);
  // 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
  process.stdout.write('', () => process.exit(0));
}
await send('Page.navigate', { url: 'https://gaia.zhangyue.com/promotion-config/promotion-link-list' });
await sleep(8000);
const onList = String(await ev(`location.href.includes('promotion-link-list')`)) === 'true';
if (!onList) { console.error('未能进入推广链接列表页', await ev('location.href')); process.exit(2); }

// 应用筛选是否已为 APP？若不是，走作者给的准确四步：点应用旁框/倒三角 → 输入 APP → 选第一项
const alreadyApp = await ev(`(()=>{const f=[...document.querySelectorAll('.arco-form-item')].find(x=>!x.closest('.arco-drawer')&&((x.querySelector('label,[class*=label]')||{}).innerText||'').trim()==='应用');
 return f?(f.querySelector('.arco-select-view').innerText||'').includes(${JSON.stringify(APP)}):false;})()`);
if (!alreadyApp) {
  // ── 切换修复（2026-10-13）：手写切换段点候选后值不变（点空）→ 废弃，复用 Phase1 同款 pick()：
  //    pick 内置列表页级联候选集合（OPTCLS_APP_LIST，inLinkList 自动识别）+ 遮挡疏通 + 回读校验重试。
  const rp = await pick('应用', APP, APP, APP, false);
  if (!rp.ok) { console.error('列表页应用筛选切换失败: ' + JSON.stringify(rp)); process.exit(2); }
  console.error(`  [应用] 切换成功 → ${rp.got}`);
}
const appNow = String(await ev(`(()=>{const f=[...document.querySelectorAll('.arco-form-item')].find(x=>!x.closest('.arco-drawer')&&((x.querySelector('label,[class*=label]')||{}).innerText||'').trim()==='应用');
 return f?(f.querySelector('.arco-select-view').innerText||'').replace(/\\s+/g,' ').trim():'';})()`));
console.error('应用筛选确认:', appNow);
// ── 断言（2026-10-13 单本实测教训：筛选没切过去时表格是别人应用的行，下游 rows[0] 兜底错拿别人 FG）：
if (!appNow.includes(APP)) {
  console.error(`应用筛选未切到 ${APP}（当前「${appNow}」），表格数据不可信，停下问用户`);
  process.exit(2);
}

// ── 8) 搜目标书名并读新链
await clickAt(423, 289);
await sleep(500);
await ev(`(()=>{const i=[...document.querySelectorAll('input')].find(x=>{const r=x.getBoundingClientRect();return r.width>0&&r.placeholder==='请输入'&&r.y>270&&r.y<310;});
 if(!i)return 'no-input'; const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; d.call(i,${JSON.stringify(BOOK)}); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true})); return 'ok';})()`);
await sleep(6000);
// 表头映射（2026-10-12 加固）：列位以表头文字为准，缺列才回退固定位（防平台改表错位）
const HEADS = await q(`[...document.querySelectorAll('.arco-table-th')].map(c=>(c.innerText||'').split('\\n').join('|').trim())`);
const pickIdx = (n, fb) => HEADS.indexOf(n) >= 0 ? HEADS.indexOf(n) : fb;
const COL = {
  id: pickIdx('推广链接ID', 1), name: pickIdx('推广链接名称', 2), bookId: pickIdx('书籍ID', 3), bookTitle: pickIdx('书籍名称', 4),
  app: pickIdx('应用名称', 8), media: pickIdx('媒体', 9), recharge: pickIdx('回传策略', 10), payStart: pickIdx('开始付费章节', 11),
  first: pickIdx('首充收银台', 12), second: pickIdx('复充收银台', 13), price: pickIdx('书籍定价', 14), create: pickIdx('创建时间', 15),
};
console.error('表头映射:', JSON.stringify(COL), '表头数=', HEADS.length);
const raw = await ev(`(()=>{const C=${JSON.stringify(COL)}; const rows=[...document.querySelectorAll('.arco-table-tr')].slice(1).map(tr=>{const td=[...tr.querySelectorAll('td')].map(c=>(c.innerText||'').replace(/\\n/g,'|').trim());return td.length>Math.max(...Object.values(C))?td:null}).filter(Boolean);
 return JSON.stringify(rows.map(td=>({id:td[C.id],name:td[C.name],bookId:td[C.bookId],bookTitle:td[C.bookTitle],app:td[C.app],media:td[C.media],recharge:td[C.recharge],payStart:td[C.payStart],first:td[C.first],second:td[C.second],price:td[C.price],create:td[C.create]}),null,1));})()`);
console.log(JSON.stringify({阶段:'Phase2查新链',表:raw}, null, 2));
// 命中行=推广名称+书籍ID 精确匹配 → 书籍ID兜底；【2026-10-13 删掉 rows[0] 兜底】曾错拿别人行当 FG
const rows = JSON.parse(raw);
const hit = rows.find(x => x.name === NAME && x.bookId === target.id) || rows.find(x => x.bookId === target.id);
if (!hit || !hit.id) { console.error('未命中本书推广链接行（精确+书籍ID均未命中），现有行：' + rows.map(x => x.id + ' ' + x.bookTitle + ' ' + x.name).join(' / ') + '，停下问用户'); process.exit(2); }
if (process.env.GAIA_LOOKUP !== '1' && !REUSED_WIN) assertFresh(hit, '建后回查');   // 时间闸（LOOKUP 查历史 / 30min 窗复用 跳过）
await emitContract(hit, mark);
// 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
process.stdout.write('', () => process.exit(0));
