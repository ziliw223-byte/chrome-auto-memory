// 七猫一阶段·环境识别跑手（2026-10-09 教学固化；口径见 memories/七猫平台.md）
// 用法: node runner/qm-env.mjs   （9230 实例；登录态失效自动填登）
// 流程: 登录判定 → 选平台（A=微信小程序 / B=抖音小程序）→ 选小程序（A=子御读书 / B=豌豆阅读）（下拉虚拟滚动必须滚到底）→ 回读 appId/URL → 写 tmp/qm-env[-b].json（分账号，2026-10-19）
// 退出码: 0 成功；2 页面异常；3 登录失败（停下问）；4 选择器/候选失败
import fs from 'node:fs';
import { readQmIdentity } from './qm-identity.mjs';
import { readRunContext } from './acc-set-context.mjs';
import { probeRenderer, probeRendererEx, hardRestartPort } from './cdp-heal.mjs'; // 2026-10-29 renderer 卡死自愈（batch-20261029-1525-c RCA 根治；见主流程注释）
import { cfgName, portOf, isB, isC, isT1, miniappOf, qmEnvFile, MINIAPP_T1_B } from './account.mjs'; // A/B 双账号 2026-10-16；qmEnvFile=分账号环境文件 2026-10-19；TIER 档位 2026-10-21；**2026-11-02 补 isC/miniappOf（1102 换号改码加了 isC() 调用却漏 import → ReferenceError 双侧 L1 全灭，本次根治）**
import { bSetLoginCred } from './acc-sets.mjs'; // 2026-11-15 P2 掉登自愈：档账号密码（两值齐）覆盖 config 登录凭据（作者裁定2/6；缺=回落 config 零变化）
const formProbe = process.env.QM_LIST_FORM === '1';
if (formProbe && (!process.env.L1_PROBE_SESSION || !process.env.QM_PORT || !process.env.QM_APP)) throw Error('请先登录七猫并选择小程序');
const scopedProbe = process.env.L1_PROBE_SESSION && process.env.QM_PORT && (formProbe || process.env.QM_LIST_APP === '1');
const CFG = scopedProbe ? {} : JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-qimao.json'), import.meta.url))); // ACCOUNT=B → config-qimao-b.json
const PORT = process.env.QM_PORT || String(CFG.port || 9230);
const QM_CONTEXT = readRunContext();
if (QM_CONTEXT && QM_CONTEXT.platform !== '七猫') throw new Error('qm-context-platform-mismatch');
const QM_SELECTED_ANCHOR = String(QM_CONTEXT?.entry?.plats?.七猫?.idAnchor || '').trim();
const QM_EXPECTED_ANCHOR = String(process.env.QM_ID_ANCHOR || QM_SELECTED_ANCHOR).trim();
const QM_VERIFIED = !!process.env.L1_PROBE_SESSION || !!QM_CONTEXT;
if (QM_CONTEXT && (!process.env.L1_PROBE_SESSION || !QM_SELECTED_ANCHOR || (QM_EXPECTED_ANCHOR !== QM_SELECTED_ANCHOR))) throw new Error('qm-verified-identity-anchor-required');

// 平台缺省按账号分档（2026-10-16 作者明令「甲」；**2026-11-02 作者令七猫全换 Qimao07 → 小程序=豌豆阅读·抖音小程序档**）
//   → A/B 现同号同小程序，恒走「抖音小程序」档（原 A=微信档、一类B=微信档 作废——豌豆阅读只在抖音档）
//   → **2026-11-08 C 新表：C=书白小故事（AppID ttd922af9f4615f54901）=抖音小程序 → C 同步切抖音档**（原 风沐小说·微信档 作废）；QM_PLATFORM 仍可覆盖
const WANT_PLATFORM = process.env.QM_PLATFORM || '抖音小程序';
const WANT_APP = process.env.QM_LIST_APP === '1' ? '' : process.env.QM_APP || (isB() && isT1() ? MINIAPP_T1_B['七猫'] : '') || miniappOf('七猫') || CFG.miniProgram || '豌豆阅读'; // 2026-11-02 作者令七猫全换 Qimao07/豌豆阅读（原 子御读书/江月故事会 作废）；取值源对齐 qm-run1.mjs 的 wantApp（miniappOf 优先，防 config 残留旧名→「≠期望」死循环）
const QM_LIST_APP = process.env.QM_LIST_APP === '1'; // 2026-11-14 v3（小程序先行令）：零写入枚举档——只选平台+开小程序下拉收全候选，不选小程序不写 env
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── CDP ──
let ws, id = 0; const pend = new Map();
async function connect(port) {
  let pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(x => x.type === 'page');
  // 残留 tab 清理（2026-10-13）：历史 chapter-detail/推广 tab 累积致定位错乱，只留一个 qimao 页
  const qt = pages.filter(p => (p.url || '').includes('qimao'));
  if (qt.length > 1) {
    const keep = qt.find(p => p.url.includes('summary-data')) || qt[0];
    for (const p of qt) {
      if (p.id === keep.id) continue;
      try { await fetch(`http://127.0.0.1:${port}/json/close/${p.id}`); } catch {}
    }
    console.error(`清理残留 tab：${qt.length} → 1`);
    pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(x => x.type === 'page');
  }
  const t = pages.find(p => (p.url || '').includes('qimao')) || pages[pages.length - 1];
  if (!t) { console.error(`端口 ${port} 无页面`); process.exit(2); }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  // 有头窗口失焦=点击被吞（2026-10-09 实测：不开 front 点选择器 dropdown 不挂载），交互前置顶
  await send('Page.enable');
  await send('Page.bringToFront');
  await new Promise(r => setTimeout(r, 800));
}
const QM_WS_TIMEOUT = +(process.env.QM_WS_TIMEOUT || 90000); // 2026-10-29 补超时闸（batch-20261029-1525-c 根治）：原 send 无超时——renderer 卡死时本脚本永久挂死，被父进程 240s SIGTERM 杀成 status=null → 调用方只见「qm-env exit=null」（L4 path-fetch 实锤）
let wsRetry = 0;
const send = (m, p = {}) => new Promise((res, rej) => {   // 2026-10-29：镜像 qm-run1 的超时+重连重发口径（缺省自愈预算 1 次，QM_WS_RETRY=0 关闭）
  const i = ++id;
  const to = setTimeout(async () => {
    pend.delete(i);
    if (!QM_VERIFIED && wsRetry < +(process.env.QM_WS_RETRY ?? 1)) {
      wsRetry++;
      console.error(`[CDP] send 超时: ${m}（${QM_WS_TIMEOUT}ms）→ ws 疑似断连，重连重发（第${wsRetry}次）`);
      try { await connect(PORT); } catch (e) { console.error('[CDP] 重连失败:', String(e && e.message || e).slice(0, 120)); process.exit(2); }
      try { res(await send(m, p)); } catch { process.exit(2); }
      return;
    }
    console.error(`[CDP] send 超时: ${m}（${QM_WS_TIMEOUT}ms）→ ws 疑似断连，exit 2`); process.exit(2);
  }, QM_WS_TIMEOUT);
  pend.set(i, r => { clearTimeout(to); res(r); });
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
});
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (!r || !r.result) { console.error('[CDP] Runtime.evaluate 空响应（ws 半开/重连竞态）→ 视同断连 exit 2（2026-10-29：防未捕获 TypeError exit 1 不可诊断）'); process.exit(2); } if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200)); return r.result?.result?.value; };
const q = async js => JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${js}); } catch (e) { return JSON.stringify({err:String(e)}); } })()`)));
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(180); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(130); } };
const nav = async url => { await send('Page.enable'); await send('Page.navigate', { url }); await sleep(5000); };
const esc = async () => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500); };

// ── 登录（凭据自读 config 不打印）──
async function ensureLogin() {
  if (QM_VERIFIED) return readQmIdentity({ ws, send, ev }, { expectedId: QM_EXPECTED_ANCHOR });
  await nav(CFG.startUrl);
  // 2026-10-31 RCA 根治（A批 t09-std + B批 t05/t09 path-fetch 共 5 任务「自动登录→登录框未找到」exit2 实锤）：
  //   原实现 nav 后 **5s 单次快照**判 /login——批启动端口齐拉 / 整机内存抖动下 SPA 重定向未完成时 href 仍停在
  //   /backend/login → 误判掉登 → 表单未挂载即查 → 恒 exit 2。修：①轮询 ≤20s——href 离开 /login（重定向完成=
  //   登录态活着）直接返回、表单已挂载立即进填表；②填表/登录按钮轮询 ≤15s（antd 挂载慢不再秒退）；
  //   ③仍失败 → 带页面诊断（href/inputs/iframe/body 头）exit 2，下次可直接定位。
  const hrefIsLogin = async () => String(await ev('location.href.includes("/login")')) === 'true';
  const FORM_JS = `[...document.querySelectorAll('input')].some(x => x.placeholder === '账号' && x.getBoundingClientRect().width > 0)`;
  let needLogin = await hrefIsLogin();
  let formVisible = needLogin ? await ev(FORM_JS) : false;
  for (let i = 0; i < 10 && needLogin && !formVisible; i++) {
    await sleep(2000);
    needLogin = await hrefIsLogin();
    if (!needLogin) break;
    formVisible = await ev(FORM_JS);
  }
  if (!needLogin) return;
  console.error('登录态失效，自动登录');
  // 2026-11-15 P2（作者裁定2/6）：档 plats.七猫 account+password 两值齐 → 覆盖 config 登录凭据；缺任一回落 config（零变化）。值不回显。
  const DC = bSetLoginCred('七猫');
  if (DC) console.error('登录凭据=档覆盖（L1_ACC_SET，值不回显）');
  const LU = DC ? DC.account : CFG.accounts.user;
  const LP = DC ? DC.password : CFG.accounts.pass;
  let filled = 0;
  for (let a = 0; a < 15 && !filled; a++) {
    filled = await ev(`(() => {
      const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
      const vis = sel => [...document.querySelectorAll(sel)].find(x => x.getBoundingClientRect().width > 0);
      const u = vis('input[placeholder=账号]'), p = vis('input[placeholder=密码]');
      if (!u || !p) return 0;
      set(u, ${JSON.stringify(LU)}); set(p, ${JSON.stringify(LP)});
      return 1;
    })()`);
    if (!filled) await sleep(1000);
  }
  if (!filled) {
    const dbg = await ev(`JSON.stringify({ href: location.href, inputs: [...document.querySelectorAll('input')].map(x => ({ ph: x.placeholder, w: Math.round(x.getBoundingClientRect().width) })), iframes: document.querySelectorAll('iframe').length, body: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 160) })`);
    console.error('登录框未找到', dbg);
    process.exit(2);
  }
  let btn = null;
  for (let a = 0; a < 8 && !btn; a++) {
    btn = await q(`(() => { const b = [...document.querySelectorAll('button')].find(x => ((x.innerText||'').replace(/\\s+/g,'')).includes('登录') && x.getBoundingClientRect().width>0); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
    if (!btn) await sleep(1000);
  }
  if (!btn) { console.error('登录按钮未找到'); process.exit(2); }
  await clickAt(btn.x, btn.y);
  for (let i = 0; i < 15; i++) { await sleep(1000); if (String(await ev('location.href.includes("/login")')) !== 'true') break; }
  if (String(await ev('location.href.includes("/login")')) === 'true') { console.error('登录失败，停下问用户'); process.exit(3); }
  console.error('登录成功', await ev('location.href'));
}

// ── 选择器 idx 现值 ──
// 2026-11-09 修（文海燕机「菜单未解锁」实锤）：原取整棵 .ant-select innerText（含全部选项文本）→ 目标词恒命中
//   =假阳性放行（实际仍停「全部」→ 菜单不解锁 exit 4）；改只读实选值 .ant-select-selection-item（无则回落原值）
const selText = async idx => String(await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (!s) return '(无)'; const it = s.querySelector('.ant-select-selection-item'); return ((it && it.innerText) || s.innerText || '').replace(/\\s+/g,' ').trim(); })()`));
// ── 选择器 idx 坐标（null=未挂载）──
const selBox = async idx => await q(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (!s) return null; const r = s.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);

// ── 下拉可见项：listItems()=文本数组；findItem(want)=命中项坐标（want=null 返回首项）──
const listItems = async () => await q(`[...document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item')].filter(x=>x.getBoundingClientRect().width>0).map(x=>(x.innerText||'').replace(/\\s+/g,' ').trim())`);
async function findItem(want) {
  const r = await q(`(() => { const items = [...document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item')].filter(x=>x.getBoundingClientRect().width>0); if (!items.length) return null; const el = ${want ? `items.find(x => (x.innerText||'').replace(/\\s+/g,'').includes(${JSON.stringify(want)}))` : 'items[0]'}; if (!el) return null; const b = el.getBoundingClientRect(); return {x: Math.round(b.x+b.width/2), y: Math.round(b.y+b.height/2), t: (el.innerText||'').replace(/\\s+/g,' ').trim()}; })()`);
  return (r && !r.err) ? r : null;
}

// ── 选择器点选：打开 → 候选里滚到目标（虚拟滚动）→ 真实鼠标点 ──
async function pick(idx, want) {
  for (let att = 1; att <= 3; att++) {
    const cur = await selText(idx);
    if (cur.includes(want)) { console.error(`  选择器${idx} 已是「${cur}」`); return true; }
    await esc();
    // 2026-10-27 修（batch-20261027-1453 t1《山水不相逢》exit4 实锤）：原实现点名即查坐标、查不到连败 3 次
    //   秒退「选择器0 不存在」——env 重跑场景页面 antd 挂载慢（重载后 ~10s 级）时假阴性必死。
    //   同 qm-run1「全部书库」tab 的治法：轮询 ≤15s 等选择器挂载，仍无才判结构变化。
    let box = null;
    for (let w = 0; w < 15 && !box; w++) {
      box = await selBox(idx);
      if (box && box.err) box = null;
      if (!box) await sleep(1000);
    }
    if (!box || box.err) { console.error(`  选择器${idx} 不存在（等 15s 仍未挂载）`); continue; }
    await clickAt(box.x, box.y);
    // 等下拉真正渲染；不渲染 → DOM .click() 兜底再等（2026-11-09 文海燕机 nb 档「3 次下拉未渲染」实锤）
    let opened = false;
    for (let i = 0; i < 8; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
    if (!opened) {
      // 2026-11-09 二修：rc-select 在 mousedown 开启——el.click() 只发 click 不算「按下」，必须补 mousedown 序列
      await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (s) { const fire=t=>s.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})); fire('mousedown'); fire('mouseup'); fire('click'); } return '1'; })()`);
      for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
    }
    // 2026-11-09 C 侧 9310 RCA 实锤（H2）：根节点 .ant-select 派发 mousedown 恒不开下拉（探针四路实验 ②false/③true/④true）
    //   → 兜底必须派到 .ant-select-selector 子节点；仍不开再走键盘路（focus+ArrowDown，未开补 Enter）
    if (!opened) {
      await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (!s) return '0'; const t = s.querySelector('.ant-select-selector') || s.querySelector('input') || s; const fire=e=>t.dispatchEvent(new MouseEvent(e,{bubbles:true,cancelable:true,view:window})); fire('mousedown'); fire('mouseup'); fire('click'); return '1'; })()`);
      for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
    }
    if (!opened) {
      await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (!s) return '0'; (s.querySelector('input') || s).focus(); return '1'; })()`);
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
      if (!opened) {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
      }
    }
    if (!opened) { console.error(`  第${att}次下拉未渲染（真鼠标/根DOM/子节点/键盘四路全灭）`); continue; }
    // 虚拟滚动（2026-10-09 实测定稿）：hover 首个可见项 → mouseWheel 翻页（rc-virtual-list 无传统滚动条，scrollTop 无效，滚轮必须 hover 在列表上）
    let hit = null;
    for (let i = 0; i < 6; i++) {
      const f = await findItem(want);
      if (f) { hit = f; break; }
      const first = await findItem(null);          // 首个可见项坐标=hover 点
      if (!first) { console.error(`  第${att}次下拉中途关闭`); break; }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: first.x, y: first.y });
      await sleep(400);
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: first.x, y: first.y, deltaX: 0, deltaY: 240 });
      await sleep(800);
      if (i === 5) console.error(`  滚 6 屏仍无「${want}」`);
    }
    if (!hit) { console.error(`  第${att}次无候选「${want}」，重开`); await esc(); continue; }
    console.error(`  候选「${hit.t}」@${hit.x},${hit.y} → 点击`);
    // 2026-11-09 修：选项矩形可飘出视口（文海燕机实测 -9652,-9929，鼠标点击必打空）——视口外坐标跳过鼠标点；
    //   点后强校验**实选值**（selText 已改读 .ant-select-selection-item），未变更回落 DOM el.click()（React 合成事件同效）
    if (hit.x > -20 && hit.y > -20) await clickAt(hit.x, hit.y);
    let got = '';
    for (let i = 0; i < 5; i++) { await sleep(500); got = await selText(idx); if (got.includes(want)) break; }
    if (!got.includes(want)) {
      const dom = await ev(`(() => { const items = [...document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option, .ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item')].filter(x=>x.getBoundingClientRect().width>0); const el = items.find(x => (x.innerText||'').replace(/\\s+/g,'').includes(${JSON.stringify(want)})); if (!el) return 'no-el'; const fire=t=>el.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})); fire('mousedown'); fire('mouseup'); fire('click'); return 'clicked'; })()`);
      console.error(`  鼠标点后实选未变更 → DOM 点兜底（${dom}）`);
      for (let i = 0; i < 5; i++) { await sleep(500); got = await selText(idx); if (got.includes(want)) break; }
    }
    if (got.includes(want)) { console.error(`  选择器${idx} 实选=「${got}」`); return true; }
    console.error(`  第${att}次点后实选仍「${got}」不含「${want}」`);
  }
  return false;
}

// ── 2026-11-14 v3（小程序先行令）：下拉全量枚举（虚拟滚动滚到底收全；只开不合选、零业务写）────
//   开合路复用 pick 的四路兜底（真鼠标/根DOM/子节点/键盘）；收集=每轮读可见项 → hover 首项 mouseWheel 翻页，
//   连续 2 轮无新增即停（≤30 轮护栏）。返回去重后的候选文本数组。
async function listAll(idx) {
  await esc();
  let box = null;
  for (let w = 0; w < 15 && !box; w++) { box = await selBox(idx); if (box && box.err) box = null; if (!box) await sleep(1000); }
  if (!box || box.err) { console.error(`  listAll: 选择器${idx} 不存在（等 15s 未挂载）`); return []; }
  await clickAt(box.x, box.y);
  let opened = false;
  for (let i = 0; i < 8; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
  if (!opened) {
    await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (s) { const fire=t=>s.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})); fire('mousedown'); fire('mouseup'); fire('click'); } return '1'; })()`);
    for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
  }
  if (!opened) {
    await ev(`(() => { const s = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0)[${idx}]; if (!s) return '0'; const t = s.querySelector('.ant-select-selector') || s.querySelector('input') || s; const fire=e=>t.dispatchEvent(new MouseEvent(e,{bubbles:true,cancelable:true,view:window})); fire('mousedown'); fire('mouseup'); fire('click'); return '1'; })()`);
    for (let i = 0; i < 6; i++) { await sleep(500); if ((await listItems()).length) { opened = true; break; } }
  }
  if (!opened) { console.error('  listAll: 下拉未渲染（三路全灭）'); return []; }
  const seen = new Set();
  let idle = 0;
  for (let round = 0; round < 30 && idle < 2; round++) {
    const cur = await listItems();
    let fresh = 0;
    for (const t of cur) { const k = String(t || '').trim(); if (k && !seen.has(k)) { seen.add(k); fresh++; } }
    idle = fresh ? 0 : idle + 1;
    const first = await findItem(null);
    if (!first) break; // 下拉中途关闭
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: first.x, y: first.y });
    await sleep(300);
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: first.x, y: first.y, deltaX: 0, deltaY: 240 });
    await sleep(700);
  }
  await esc();
  console.error(`  listAll: 收集 ${seen.size} 项（滚 ${idle >= 2 ? '至无新增' : '满30轮'}）`);
  return [...seen];
}

// ── 主流程 ──
// ── 2026-10-29 renderer 卡死自愈（batch-20261029-1525-c RCA 根治）：开跑前探针 ×2 → 仍死即本机杀实例 + ensure-port 重拉
//   （登录态在持久 profile 不丢；此刻无任何写入=安全重启点）。远端哑代理模式不自动重启 → 保持 exit 2 呈报。
let rendererHealth = await probeRendererEx(PORT, { match: 'qimao' });
if (!rendererHealth.ok) rendererHealth = await probeRendererEx(PORT, { match: 'qimao' });
if (!rendererHealth.ok && rendererHealth.reason === 'no-target') {
  console.error(`[heal] ${PORT} no-target：无可探测页面，保留测试登录会话，不重启 → exit 2`);
  process.exit(2);
}
if (!rendererHealth.ok) {
  if (QM_VERIFIED) { console.error('verified-qm-session-unavailable：禁止重启或回落生产会话'); process.exit(2); }
  console.error(`[heal] ${PORT} renderer 卡死（/json/version 活、页面 CDP 无响应）→ 重启实例`);
  const hr = await hardRestartPort(PORT);
  if (!hr.ok) { console.error(`[heal] 实例自愈失败: ${hr.msg} → exit 2`); process.exit(2); }
  console.error(`[heal] 实例已自愈: ${hr.msg}`);
}
await connect(PORT);
const verifiedIdentity = await ensureLogin();
async function finishFormProbe(scope) {
  const {readQmFormOptions} = await import('./qm-form-options.mjs');
  let result;
  try {
    result = await readQmFormOptions(+PORT, scope, verifiedIdentity.accountId);
  } catch (error) {
    const note = String(error.message);
    const message = /^(七猫|当前小程序|推广后|已看到页面变化|点击推广后)/.test(note) ? note : '读取七猫候选页面时连接中断，请重新刷新';
    await new Promise(resolve => process.stderr.write('QM_FORM_ERROR ' + message + '\n',resolve));
    process.exit(1);
  }
  const identity = await readQmIdentity({ws,send,ev},{expectedId:verifiedIdentity.accountId});
  await new Promise(resolve => process.stdout.write(JSON.stringify({...result,whoami:identity.accountId}) + '\n', resolve));
  process.exit(0);
}
// ── 2026-11-14 v3（小程序先行令）：QM_LIST_APP=1 零写入枚举档 ─────────────────────
//   干净态重导航 → 选平台（UI 过滤，零业务写）→ 开小程序下拉滚到底收全 → stdout 单行 JSON
//   {小程序:[{名,id:''}]}（params-probe 七猫 miniapp 适配器契约）→ exit 0；不选小程序、不写 env。
if (QM_LIST_APP) {
  const identity = verifiedIdentity || await readQmIdentity({ ws, send, ev }, { expectedId: QM_EXPECTED_ANCHOR });
  {
    const u = String(await ev('location.href'));
    const nav = await send('Page.navigate', { url: u });
    const loader = nav.result?.loaderId;
    if (!loader || nav.result?.errorText) throw new Error('七猫小程序探针页面导航失败');
    const deadline = Date.now() + 10800;
    let ready = false;
    while (Date.now() < deadline) {
      const tree = await send('Page.getFrameTree');
      ready = tree.result?.frameTree?.frame?.loaderId === loader && (await selBox(0))?.x > 0;
      if (ready) break;
      await sleep(200);
    }
    if (!ready) throw new Error('七猫小程序探针未读到目标页平台选择器');
  }
  if (!await pick(0, WANT_PLATFORM)) { console.error(`[LIST_APP] 平台选择失败「${WANT_PLATFORM}」`); process.exit(4); }
  const names = await listAll(1);
  if (!names.length) { console.error('[LIST_APP] 小程序候选为空 → 停问（下拉未渲染/列表空）'); process.exit(4); }
  console.log(JSON.stringify({ 小程序: names.map(n => ({ 名: n, id: '' })), 登录身份: { 账号: identity.accountId } }));
  process.exit(0);
}
// ── 2026-11-13 H1 主路·零点击直航（雷霆机 qm-h1/qm-h1b 两发零写入探针实证）──────────────
//   裁决：菜单解锁/选择器回显 = **URL 参数驱动**——无参裸航=菜单锁+回显「全部」；带三元组直航=菜单解锁+回显目标值。
//   故 env 三元组在位且档位匹配 → 带参直航即完成「选平台选小程序」，全程零鼠标事件（根治低内存机悬停点击卡死渲染）。
//   覆盖位：QM_SELECT=click 强制旧点击路；QM_RESET=1（点击链路验证档）同跳过；env 缺失/miniProgram 不符=发现场景走原 pick 路。
//   校验三件套=菜单解锁+URL 保参+回显命中（回显只作辅证，菜单+URL 为主判据）；15s 条件轮询（低内存机宽 cap）。
if (process.env.QM_SELECT !== 'click' && process.env.QM_RESET !== '1') {
  let ej = null;
  try { ej = JSON.parse(fs.readFileSync(new URL('./tmp/' + qmEnvFile(), import.meta.url), 'utf8')); } catch {}
  if (ej && ej.appId && ej.projectId && ej.accountId && ej.miniProgram === WANT_APP) {
    console.error(`[H1] env 三元组在位（${ej.miniProgram}）→ 带参直航，零点击`);
    await nav(`https://new-media-fx.qimao.com/backend/data-statistic/summary-data?projectId=${encodeURIComponent(ej.projectId)}&appId=${encodeURIComponent(ej.appId)}&accountId=${encodeURIComponent(ej.accountId)}`);
    let ok = false, snap = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      snap = await q(`(() => {
        const sels = [...document.querySelectorAll('.ant-select')].filter(x => x.getBoundingClientRect().width > 0).map(s => { const it = s.querySelector('.ant-select-selection-item'); return ((it && it.innerText) || '').trim().slice(0, 30); });
        const menu = ((document.querySelector('aside,[class*=aside]') || {}).innerText || '');
        return { href: location.href, sels, unlocked: menu.includes('链接管理') && menu.includes('推广链接') };
      })()`);
      const urlOk = String(snap && snap.href || '').includes(`appId=${ej.appId}`);
      const echoOk = !!(snap && snap.sels || []).some(x => x.includes(WANT_PLATFORM)) && !!(snap && snap.sels || []).some(x => x.includes(WANT_APP));
      if (snap && !snap.err && snap.unlocked && urlOk && echoOk) { ok = true; break; }
      await sleep(500);
    }
    if (ok) {
      const env = { platform: 'qimao', port: +PORT, projectId: ej.projectId, appId: ej.appId, accountId: ej.accountId, group: CFG.group || '', miniProgram: WANT_APP, url: String(snap.href), updatedAt: new Date().toISOString() };
      if (formProbe) await finishFormProbe(env);
      fs.writeFileSync(new URL('./tmp/' + qmEnvFile(), import.meta.url), JSON.stringify(env, null, 1));
      console.error(`[H1] 直航校验过（菜单解锁+URL 保参+回显「${(snap.sels || []).filter(Boolean).join('｜')}」，${Date.now() - t0}ms）→ 零点击完成`);
      console.error(JSON.stringify(env, null, 1));   // 走 stderr 禁污染 stdout（同尾段口径）
      console.error(`✅ 环境识别完成（H1 直航路） → tmp/${qmEnvFile()}`);
      process.exit(0);
    }
    console.error(`[H1] 直航校验 15s 未过 → 回落点击路；[ENV-DUMP] ` + JSON.stringify(snap).slice(0, 400));
  } else {
    console.error(`[H1] env 缺失或档位不符（env=${ej && ej.miniProgram || '无'} ≠ WANT=${WANT_APP}）→ 走原点击路发现`);
  }
}
if (process.env.QM_RESET === '1') {           // 验证点击链路：先选回「全部」再选目标
  await pick(0, '全部'); await pick(1, '全部');
}
// 2026-11-09 根治（文海燕机「3 次下拉未渲染（DOM 兜底仍无）」间歇复现）：pick 前重导航到当前页取干净态
//   （残留遮罩/半挂载 SPA 会让 ant-select 点不开下拉）；重载后等选择器挂载再进 pick（同 pick 内 15s 轮询口径）
{
  const u = String(await ev('location.href'));
  await send('Page.navigate', { url: u });
  for (let i = 0; i < 20; i++) { await sleep(500); if (String(await ev('document.querySelectorAll(\'.ant-select\').length')) !== '0') break; }
  await sleep(800);
}
if (!await pick(0, WANT_PLATFORM)) { console.error(`平台选择失败「${WANT_PLATFORM}」`); process.exit(4); }
if (!await pick(1, WANT_APP)) { console.error(`小程序选择失败「${WANT_APP}」`); process.exit(4); }
await sleep(2000);
const state = await q(`(() => {
  const sels = [...document.querySelectorAll('.ant-select')].filter(x=>x.getBoundingClientRect().width>0).map((s,i)=>({i, txt:(s.innerText||'').replace(/\\s+/g,' ').trim().slice(0,40)}));
  const menu = (document.querySelector('aside,[class*=aside]')||{innerText:''}).innerText.replace(/\\n+/g,'|');
  return { sels, menu, url: location.href };
})()`);
if (state.err) { console.error('状态读取异常', state.err); process.exit(2); }
const appId = (new URL(state.url)).searchParams.get('appId') || '';
const projectId = (new URL(state.url)).searchParams.get('projectId') || '';
const accountId = (new URL(state.url)).searchParams.get('accountId') || '';
if (!state.menu.includes('链接管理') || !state.menu.includes('推广链接')) {
  console.error(`菜单未解锁（menu=${state.menu}），停下问用户`); process.exit(4);
}
if (!appId) { console.error('URL 无 appId，停下问用户'); process.exit(4); }
const env = { platform: 'qimao', port: +PORT, projectId, appId, accountId, group: CFG.group || '', miniProgram: WANT_APP, url: state.url, updatedAt: new Date().toISOString() };
if (formProbe) await finishFormProbe(env);
fs.writeFileSync(new URL('./tmp/' + qmEnvFile(), import.meta.url), JSON.stringify(env, null, 1));
console.error(JSON.stringify(env, null, 1));   // 2026-10-12：改走 stderr，禁污染 stdout（曾致 qm-run1 契约被双 JSON 吞）
console.error(`✅ 环境识别完成 → tmp/${qmEnvFile()}`);
process.exit(0);
