// 巨量引擎·登录跑手（第二阶段登录优化，2026-10-09 作者令：换账号 + 有头观看）
// 用法: node runner/ocean-login.mjs；OCEAN_LOGIN_ONLY=1 仅验证本次真实填登，不识别业务资产、不写 env
// 凭据自读 runner/config-ocean.json（禁打印禁回显）；登录成功后识别 ebpid + 商品库 → runner/tmp/ocean-env.json（非凭据）
// 退出码: 0 成功；1 端口/无页面；2 登录表单异常；3 登录失败（验证码/被拒）停手问作者；4 ebpid/商品库识别失败
import { platformPage } from './login-window-tab.mjs';
import fs from 'fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import path from 'path';
import os from 'os';
import { spawnSync } from 'node:child_process'; // 2026-10-19：version-select 点击交一次性新进程助手
import { oceanCfgName, oceanPort, envBFile, goodsLibName, libIdOf, isT1, acc, EBPID_T1 } from './account.mjs'; // A/B/C 三账号 2026-10-16；2026-10-21 一类档（新巨量账号 yifen7287 + 新组织新库）

// 2026-10-20 修：原 os.homedir()+'Projects/chrome-auto-memory' 是 Mac 硬编码，WSL 侧项目在 ~/chrome-auto-memory 差一层 Projects → 读不到 config
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 2026-10-21 一类档：一类走 config-ocean-t1[-b].json（新账号 yifen7287）；二类/C 原样零变化
const CFG_NAME = process.env.OCEAN_CFG || oceanCfgName(); // 2026-11-09 C·NB：OCEAN_CFG 可指定凭据文件（鹏市新主体 config-ocean-cnb.json）；缺省零变化
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', CFG_NAME), 'utf8'));
// 端口按 档位×账号：一类 A=9286 / 一类 B=9287 / 二类 9224·9264 / C=9304（原 portOf(9224) 只认账号轴，一类会指到二类口）
const PORT = +(process.env.OCEAN_PORT || oceanPort() || CFG.port);
console.log(`[ocean-login] 账号=${acc()} 档=${acc() === 'C' || acc() === 'D' ? '不涉及' : (isT1() ? '一类' : '二类')} port=${PORT} 凭据文件=${CFG_NAME}（值不打印）`);
// 2026-10-19 改：B 库名缺省取真源 GOODS_LIB.B（2026-10-16 阶段3 探查实名回填「抖小-向子龙-智擎」，非猜）——
//   旧护栏「B 必须显式 OCEAN_LIB_NAME」写于实名回填之前已过时，致 batch-20261019-0334 B 侧 L2 五本全堵 exit4
// 2026-10-20 三账号修（作者令「改」）：原 isB()?B:A 二分支 → C 档 isB()=false 误取 A 库名「微大-汪自立-智擎版」
//   → 商品库匹配必 exit4（ebpid/登录态其实均已识别成功，仅库名取错）；改 acc() 三分支读 GOODS_LIB 真源（C=炫洋茂-小说-微小ww）
const LOGIN_ONLY = process.env.OCEAN_LOGIN_ONLY === '1';
const LIB_NAME = LOGIN_ONLY ? '' : (process.env.OCEAN_LIB_NAME || goodsLibName()); // 2026-10-21：按档位取（一类 A=微大-汪自立-智擎版-一类 / 一类 B=微小-向子龙-智擎版-一类）
if (!LOGIN_ONLY && !LIB_NAME) { console.error(`缺内容库名：OCEAN_LIB_NAME 未设且 account 无该账号×档位条目（账号=${acc()}），停下问作者`); process.exit(4); }
const ENTRY = process.env.OCEAN_ENTRY || 'https://business.oceanengine.com/ebp/home';
const OUT = path.join(ROOT, 'runner', 'tmp', process.env.OCEAN_ENV_FILE || envBFile()); // B → ocean-env-b.json（分库）；2026-11-09 OCEAN_ENV_FILE 可指定产物名（NB= ocean-env-cnb.json，防覆盖炫洋茂分库）

const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
// 2026-11-01 RCA（batch-20261101-1816-a/b 三本 l2:exit4）：die 原「失败: → 页面状态」顺序使关键消息落在 stderr
//   前部，被网关 errorMsg 的 tail(400) 截掉（只见页面快照、不见判据）→ 对调：页面状态先打、**失败消息最后打**，
//   保证 actionable 判据在 stderr 尾部存活，下次 exit4 直接可定位分支。
const die = async (code, msg) => { try { console.error('页面状态:', String(await ev(`JSON.stringify({href:location.href,txt:(document.body.innerText||'').slice(0,300)})`))); } catch {} console.error('失败:', msg); ws.close(); process.exit(code); };

let ws, id = 0; const pend = new Map();
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
const t = platformPage(pages, 'https://business.oceanengine.com') ||
  (pages.length === 1 && ['about:blank','chrome://newtab/'].includes(pages[0].url) ? pages[0] : null);
if (!t) { console.error(`[${PORT}] 无页面`); process.exit(1); }
ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'EXC:' + JSON.stringify(r.result.exceptionDetails).slice(0, 200); return r.result?.result?.value; };
// 2026-10-19 深挖修复：无头/多窗口并发下失焦窗口的 CDP 鼠标事件被吞（页面 0 click 实证，qm-env 同款坑）→ 每次点击前置顶
const clickAt = async (x, y) => { await send('Page.bringToFront'); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(150); for (const tp of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(200); };
// 2026-10-19 深挖记录：主会话（历经导航）点击偶发 0 落地；会话内重连会被导航期目标置换搞死（ws 断→pending await 挂起→exit 13）
//   → 定稿方案=点击交一次性新进程助手 tmp/ocean-click.mjs（见其头注释）

await send('Page.enable');
// 2026-10-09：当前页已带 ebpid 则带参跳（裸跳 /ebp/home 会被甩回 /version-select 选版本页）
const curHref0 = String(await ev('location.href'));
const curEb0 = LOGIN_ONLY ? '' : (process.env.OCEAN_EBPID || ((/ebpid=(\d+)/.exec(curHref0) || [])[1] || ''));
const entryUrl = curEb0 ? `https://business.oceanengine.com/ebp/home?ebpid=${curEb0}` : ENTRY;
console.log('[step1] 导航入口', entryUrl);
await send('Page.navigate', { url: entryUrl });
await sleep(4500);

// ── 登录检测（有密码框=未登录） ──
const st = J(await ev(`JSON.stringify({href:location.href, em:!!document.querySelector('input[placeholder*="邮箱"]'), pw:!!document.querySelector('input[placeholder*="密码"]')})`));
if (!st) await die(2, '页面状态读取失败');
let submittedLogin = false;
if (st.em || st.pw) {
  console.log('[step2] 登录页 detected');
  // 2a. 双 tab：先切「邮箱登录」tab（真实鼠标），断言邮箱输入可见（2026-10-09 首跑坑：默认手机 tab，填隐藏框无效）
  const tab = J(await ev(`(() => {
    const vis = e => e.getClientRects().length > 0;
    const em = [...document.querySelectorAll('input[placeholder*="邮箱"]')].find(vis);
    if (em) return JSON.stringify({skip:true});
    const tabs = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && vis(e) && (e.innerText||'').replace(/\\s+/g,'') === '邮箱登录');
    if (!tabs.length) return null;
    const r = tabs[0].getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) });
  })()`));
  if (tab && !tab.skip) { console.log('[step2] 切邮箱登录 tab', JSON.stringify(tab)); await clickAt(tab.x, tab.y); await sleep(600); }
  const visChk = J(await ev(`JSON.stringify({emVis:[...document.querySelectorAll('input[placeholder*="邮箱"]')].some(e=>e.getClientRects().length>0), pwVis:[...document.querySelectorAll('input[placeholder*="密码"]')].some(e=>e.getClientRects().length>0)})`));
  if (!visChk || !visChk.emVis || !visChk.pwVis) await die(2, '邮箱/密码输入框不可见: ' + JSON.stringify(visChk));
  // 2b. 填值（只填可见框）
  // 2026-11-16 作者令「在保存档前输入巨量和创量账户密码」：OCEAN_USER/OCEAN_PASS 两值齐 → 按所给账密填登（覆盖 config）；
  //   缺任一 → config 现值逐字节零变化（混搭=必败登录，故必须两值齐才覆盖）；值不打印不入日志。
  const FILL = (process.env.OCEAN_USER && process.env.OCEAN_PASS)
    ? { u: String(process.env.OCEAN_USER), p: String(process.env.OCEAN_PASS) }
    : { u: CFG.username, p: CFG.password };
  const filled = await ev(`(() => {
    const vis = e => e.getClientRects().length > 0;
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const em = [...document.querySelectorAll('input[placeholder*="邮箱"]')].find(vis), pw = [...document.querySelectorAll('input[placeholder*="密码"]')].find(vis);
    if (!em || !pw) return 0;
    set(em, ${JSON.stringify(FILL.u)}); set(pw, ${JSON.stringify(FILL.p)});
    return (em.value.length > 0 && pw.value.length > 0) ? 1 : 0;
  })()`);
  if (filled !== 1) await die(2, '邮箱/密码填值失败');
  // 2c. 勾协议（2026-10-09 探测定稿：真实勾选框=.check-box-container 内 .account-center-agreement-check div，
  //     无 input 无 checked class，状态=内层 bg 色（白=未勾/rgb(42,85,229)=已勾）；JS click 不翻转，只认真实鼠标）
  const readChk = `(() => {
    const box = document.querySelector('.check-box-container');
    if (!box) return JSON.stringify({found:false});
    const inner = box.querySelector('.account-center-agreement-check');
    const bg = inner ? getComputedStyle(inner).backgroundColor : '';
    const b = [...document.querySelectorAll('button')].find(e => (e.innerText||'').replace(/\\s+/g,'') === '登录');
    const r = box.getBoundingClientRect();
    return JSON.stringify({found:true, bg, on: bg !== '' && bg !== 'rgb(255, 255, 255)', btnDis: b ? b.disabled : null, x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)});
  })()`;
  let c1 = J(await ev(readChk));
  console.log('[step2] 勾选前状态:', JSON.stringify(c1));
  if (!c1 || !c1.found) await die(2, '协议勾选元素未找到');
  if (!c1.on) {
    await clickAt(c1.x, c1.y);                 // 真实鼠标（唯一有效通道）
    await sleep(500);
    c1 = J(await ev(readChk));
    console.log('[step2] 真实鼠标后:', JSON.stringify(c1));
  }
  if (!c1 || !c1.on) await die(2, '协议勾选未生效(按钮将禁用): ' + JSON.stringify(c1));
  await sleep(300);
  // 2d. 登录按钮：回读全部候选 + disabled；勾选生效后轮询 ≤3s 等按钮解禁
  let btns = null, btn = null;
  for (let i = 0; i < 4 && !btn; i++) {
    btns = J(await ev(`JSON.stringify([...document.querySelectorAll('button,input[type=submit],a')].filter(e => /登录/.test((e.innerText||e.value||'').replace(/\\s+/g,''))).map(e => { const r = e.getBoundingClientRect(); return {t:(e.innerText||e.value||'').replace(/\\s+/g,'').slice(0,12), vis:e.getClientRects().length>0, dis:!!e.disabled, x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; }))`));
    btn = (btns || []).find(b => b.vis && !b.dis && b.t === '登录') || (btns || []).find(b => b.vis && !b.dis && /登录/.test(b.t) && !/其他/.test(b.t));
    if (!btn) await sleep(1000);
  }
  console.log('[step2] 登录按钮候选:', JSON.stringify(btns));
  if (!btn) await die(2, '无可用登录按钮(可见且未禁用): ' + JSON.stringify(btns));
  // 2e. 点登录 + 每秒留存 body 文本（防 toast 漏读）
  console.log('[step2] 点登录', JSON.stringify(btn));
  await clickAt(btn.x, btn.y);
  let ok = false, seen = '', humanNotified = false;
  const loginWaitSeconds = LOGIN_ONLY ? 85 : 25; // 2026-11-18：巨量人工验证测试增加60秒等待，生产档不变
  for (let i = 0; i < loginWaitSeconds; i++) {
    await sleep(1000);
    const s2 = J(await ev(`JSON.stringify({href:location.href, emVis:[...document.querySelectorAll('input[placeholder*="邮箱"]')].some(e=>e.getClientRects().length>0), txt:(document.body.innerText||'').slice(0,500)})`));
    if (s2) {
      seen += s2.txt + ' § ';
      if (/安全验证|进行安全验证|请完成验证|拖动滑块|滑动验证/.test(s2.txt)) {
        if (!LOGIN_ONLY) await die(3, '触发安全验证（新号/异地人机），停下交作者有头窗口手动过（过完重跑本跑手做识别）');
        if (!humanNotified) console.log(`[step2] 请在有头窗口完成人工验证，登录等待上限${loginWaitSeconds}秒（已增加60秒）`);
        humanNotified = true;
        continue;
      }
      if (!s2.emVis && /oceanengine\.com/.test(s2.href) && !s2.href.includes('/login')) { ok = true; break; }
    }
  }
  if (!ok) {
    const err = /([^\n]*(?:验证码|人机|滑动|频繁|不正确|错误|失败|已被|异地|禁用)[^\n]*)/.exec(seen);
    await die(3, (LOGIN_ONLY ? `登录未在${loginWaitSeconds}秒内完成` : '登录未成功') + (err ? '，错误行: ' + err[1].trim().slice(0, 120) : '（无错误行，留存文本见上）'));
  }
  submittedLogin = true;
  console.log('[step2] 登录成功（已离开登录表单）');
} else {
  console.log('[step2] 已有登录态，跳过登录表单（若账号有变请作者核对下方识别结果归属）');
}

// 仅登录档只签发本次填登的认证结果；新 scratch 未出现表单不能冒充已登录。
// 原生产档仍完整执行下面的组织/内容库硬校验。
if (LOGIN_ONLY) {
  if (!submittedLogin) await die(3, '仅登录测试未观察到本次真实登录表单与提交，无法确认所填账号已认证');
  const auth = J(await ev(`JSON.stringify({href:location.href,ready:document.readyState,loginForm:[...document.querySelectorAll('input[placeholder*="邮箱"],input[placeholder*="密码"],input[type="password"]')].some(e=>e.getClientRects().length>0)})`));
  let landed = false;
  try { const u = new URL(auth?.href); landed = u.protocol === 'https:' && u.hostname === 'business.oceanengine.com' && /^(?:\/ebp(?:\/|$)|\/site\/index(?:\/|$)|\/version-select(?:\/|$))/.test(u.pathname); } catch {}
  if (!landed || auth.ready === 'loading' || auth.loginForm) await die(3, '仅登录测试未到已验证业务入口或仍在登录表单，拒绝签发认证成功');
  ws.close();
  console.log(JSON.stringify({ ok: true, mode: 'login-only', authenticated: true }));
  process.exit(0);
}

// ── 识别 ebpid（URL 参数 → 版本选择页选升级版 → 兜底商品库列表页重定向；2026-10-09 作者令） ──
const readEbpid = async () => { const m = /ebpid=(\d+)/.exec(String(await ev('location.href'))); return m ? m[1] : ''; };
let ebpid = '';
for (let i = 0; i < 8 && !ebpid; i++) { await sleep(1000); ebpid = await readEbpid(); }
// 2026-10-26 API 组织识别主路（C 首识 exit4×2 排障定稿：version-select 坐标点击 4 连败落不了地，作者令「API 角度去尝试」）：
//   页面同源 fetch GET /api/ebp/ebp_info/get_root_ebp 取「我管理的组织」根列表（纯读），
//   单组织自动取 rootId 即 ebpid（2026-10-26 探针 runner/tmp/ocean-ebpid-probe.mjs 实证 C=rootId 1879126774472089
//   「武汉炫洋茂科技有限公司经开区分公司」单组织超管，与 GOODS_LIB.C「炫洋茂-…」互证）→ 带参直达升级版唯一入口，
//   免一切点击；多组织须 OCEAN_EBPID 指定（禁猜禁选错）。A/B 零扰动：URL 已带 ebpid 本路整段跳过，
//   识别成功后仍走下方商品库名匹配 + libId 交叉校验兜底；API 失败/直达后 URL 仍无 ebpid → 原样回落点击路。
if (!ebpid) {
  try {
    const roots = J(await ev(`(async () => { const r = await fetch('/api/ebp/ebp_info/get_root_ebp', { credentials: 'include' }); const j = await r.json(); return JSON.stringify((j && j.data) || []); })()`)) || [];
    console.log('[step3] API 组织识别 get_root_ebp →', roots.length, '个组织', JSON.stringify(roots.map(x => ({ id: x.rootId, name: x.rootName }))));
    const wantOrg = process.env.OCEAN_EBPID;
    const pickOrg = (wantOrg && roots.find(x => String(x.rootId) === String(wantOrg))) || (roots.length === 1 ? roots[0] : null);
    if (!pickOrg && roots.length > 1) await die(4, `API 组织识别多组织(${roots.length})，请给 OCEAN_EBPID 指定: ` + JSON.stringify(roots.map(x => ({ id: x.rootId, name: x.rootName }))));
    if (pickOrg) {
      console.log('[step3] API 组织识别 → 带参直达', pickOrg.rootName, pickOrg.rootId);
      await send('Page.navigate', { url: `${ENTRY}?ebpid=${pickOrg.rootId}` });
      for (let i = 0; i < 10 && !ebpid; i++) { await sleep(1000); ebpid = await readEbpid(); }
      if (!ebpid) console.log('[step3] API 直达后 URL 仍无 ebpid（疑似未落升级版），回落点击路');
    }
  } catch (e) { console.log('[step3] API 组织识别异常，回落点击路:', String(e).slice(0, 200)); }
}
// 2026-10-19 自愈：新起实例首入必弹 version-select，首次点「进入」只落偏好不一定跳转 → 失败再走一轮（重导航入口，偏好落库后直通）
for (let ebRound = 0; ebRound < 2 && !ebpid; ebRound++) {
  // 2026-10-22 根治：原此处「页面未到 /version-select 就 skip」会**白烧一轮**——preflight 新拉起的实例
  //   导航后 8s 内页面可能还在 about:blank/重定向途中，探针一查不是 version-select 就整轮跳过，
  //   两轮烧完直接 die(4)（batch-20261022-1346 t01 A/B 实证：末态页面恰恰就是 version-select，处理块却从未触发）。
  //   改：每轮先「等页面落定」——最多 20s 轮询等 ebpid 出现 或 落到 /version-select，二者皆无才视为本轮无事可做。
  for (let w = 0; w < 20 && !ebpid; w++) {
    ebpid = await readEbpid();
    if (ebpid || String(await ev('location.href')).includes('/version-select')) break;
    await sleep(1000);
  }
  if (ebpid) break;
  // 新账号首入可能落 /version-select（工作台版本选择）→ 点「升级版」区「进入」
  const vs = J(await ev(`(() => {
    if (!location.href.includes('/version-select')) return JSON.stringify({skip:true, href:location.href.slice(0,80)});
    const vis = e => e.getClientRects().length > 0;
    const title = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && vis(e) && (e.innerText || '').trim() === '升级版巨量引擎工作台');
    if (!title) return JSON.stringify({skip:false, err:'无升级版卡片', txt:(document.body.innerText||'').slice(0,160)});
    let p = title, enter = null;
    for (let d = 0; d < 6 && p && !enter; d++, p = p.parentElement)
      enter = [...p.querySelectorAll('button,a,div,span')].filter(b => vis(b) && (b.innerText || '').replace(/\\s+/g,'') === '进入').pop() || null;
    if (!enter) return JSON.stringify({skip:false, err:'升级版区无进入按钮'});
    const r = enter.getBoundingClientRect();
    return JSON.stringify({skip:false, x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)});
  })()`));
  if (vs && !vs.skip) {
    // 2026-10-22 根治：原「无升级版卡片/无进入按钮」直接 die(4)，把下方 OCEAN_EBPID 直达路也一起挡死
    //   （卡片文案改版即全灭）→ 改为记日志继续，让直达路/库列表路兜底
    if (vs.err) console.log('[step3] 版本选择页处理跳过:', JSON.stringify(vs));
    if (!vs.err) {
    // 2026-10-26 点击兜底升级（C 实证：坐标 Input 事件 4 连败，DOM 侧 button-text 只是普通 span）：
    //   先 DOM .click()（免坐标免焦点，触发真实合成 click 事件）→ 未落再交坐标助手
    const domClk = await ev(`(() => {
      const vis = e => e.getClientRects().length > 0;
      const btns = [...document.querySelectorAll('button,a,div,span')].filter(b => vis(b) && (b.innerText || '').replace(/\\s+/g,'') === '进入');
      const el = btns.pop();
      if (!el) return 'no-btn';
      el.click();
      return 'dom-clicked:' + el.tagName;
    })()`);
    console.log('[step3] DOM .click() 「进入」:', domClk);
    for (let dc = 0; dc < 6 && !ebpid; dc++) { await sleep(1000); ebpid = await readEbpid(); }
    if (!ebpid) {
    // 2026-10-19 深挖定稿：主会话（历经导航）点击偶发 0 落地/不跳转（3 实证）→ 点击交【一次性新进程+新会话】
    //   助手 tmp/ocean-click.mjs（沉降+置顶+落地自检，手工 3 实证必中；同 path-fetch→qm-link 的 spawn 模式）
    console.log('[step3] 版本选择页 → 坐标点击助手点「进入」', JSON.stringify({ x: vs.x, y: vs.y }));
    const clk = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/ocean-click.mjs', import.meta.url)), String(PORT), String(vs.x), String(vs.y)], { encoding: 'utf8', timeout: 60000 });
    console.log('[step3] 点击助手:', ((clk.stdout || '').trim() || '(无输出)'), 'exit=' + clk.status);
    }
    // 进入后可能是 SPA「请选择要访问的一级组织」页（URL 不变）→ 点组织卡
    for (let i = 0; i < 12 && !ebpid; i++) {
      await sleep(1000);
      ebpid = await readEbpid();
      if (ebpid) break;
      const org = J(await ev(`(() => {
        const vis = e => e.getClientRects().length > 0;
        const scope = [...document.querySelectorAll('div,section')].filter(d => vis(d) && (d.innerText || '').includes('请选择要访问的一级组织') && (d.innerText || '').length < 3000).pop();
        // 2026-10-19 深挖实证：新版页面点「进入」后组织卡直接可见但**无该标题文本** → 无标题时降级全页找「ID：数字」卡
        const root = scope || document.body;
        const ids = [...root.querySelectorAll('*')].filter(e => e.children.length === 0 && vis(e) && /^ID：\\d+$/.test((e.innerText || '').trim()));
        const cards = ids.map(e => { let p = e, c = null; for (let d = 0; d < 6 && p; d++, p = p.parentElement) if (/card|item|oc-/i.test(String(p.className))) { c = p; break; } c = c || e.parentElement; const r = c.getBoundingClientRect(); return { id: (e.innerText || '').trim().replace('ID：', ''), name: ((c.innerText || '').split('\\n')[0] || '').slice(0, 40), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; });
        return JSON.stringify({ st: 1, n: cards.length, cards });
      })()`));
      if (org && org.st === 1 && org.n > 0) {
        const want = process.env.OCEAN_EBPID;
        const pick = (want && org.cards.find(c => c.id === want)) || (org.n === 1 ? org.cards[0] : null);
        if (!pick) await die(4, `组织选择页多组织(${org.n})，请给 OCEAN_EBPID 指定: ` + JSON.stringify(org.cards));
        console.log('[step3] 组织选择页 → 点', pick.name, pick.id);
        await clickAt(pick.x, pick.y);
        for (let i2 = 0; i2 < 12 && !ebpid; i2++) { await sleep(1000); ebpid = await readEbpid(); }
        break;
      }
    }
    if (!ebpid) {
      console.log('[step3] URL 无 ebpid → 跳商品库列表页取默认组织');
      await send('Page.navigate', { url: 'https://business.oceanengine.com/ebp/asset/dpa/platform/list' });
      await sleep(5000);
      ebpid = await readEbpid();
    }
    if (!ebpid && ebRound === 0) {
      console.log('[step3] 自愈重试：偏好应已落库 → 重导航入口再走一遍');
      await send('Page.navigate', { url: ENTRY });
      await sleep(6000);
      ebpid = await readEbpid();
    }
    } // end if (!vs.err)
  }
}
if (!ebpid && process.env.OCEAN_EBPID) {
  // 2026-10-21 一类新账号实测（yifen7287 首登）：登录后落**旧版首页 /site/index**（不是 /version-select），
  //   上面三条识别路（URL 参数 / version-select 点进入 / 跳库列表取默认组织）全落空 → exit 4。
  //   补第 4 条：作者已给 OCEAN_EBPID 时，直接带参进升级版**唯一入口** /ebp/home?ebpid=<org>
  //   （组织 ID 来自旧版首页「我管理的组织」卡文本，非猜值；仍由下方商品库名匹配做二次校验）
  console.log('[step3] 落点无 ebpid → 带 OCEAN_EBPID 直接进升级版入口', process.env.OCEAN_EBPID);
  await send('Page.navigate', { url: `${ENTRY}?ebpid=${process.env.OCEAN_EBPID}` });
  await sleep(6000);
  ebpid = await readEbpid();
}
if (!ebpid) await die(4, 'ebpid 识别失败（URL 无 ebpid 参数，需作者指认组织入口）');
console.log('[step3] ebpid =', ebpid);

// 2026-10-21 一类档硬校验②：组织 ID 也必须对得上（该账号多组织，自动点卡有选错风险；库名/libId 校验之外的第二道闸）
//   优先级：作者显式 OCEAN_EBPID > 真源 EBPID_T1；二类/C/D 不设期望值 → 不校验（零扰动）
//   ⚠ 2026-10-26 修：原 `isT1() ? EBPID_T1 : ''` 对 C/D 也生效（tier() 缺省='1'）→ C 首识拿到真 ebpid 后会被
//   误拦「组织 ID 交叉校验不符」exit 4，与本注释「二类/C 不设期望值」相悖 → 补 acc() 排除，与 libIdOf() 口径对齐
const WANT_EBPID = process.env.OCEAN_EBPID || (acc() !== 'C' && acc() !== 'D' && isT1() ? EBPID_T1 : '');
if (WANT_EBPID && String(ebpid) !== String(WANT_EBPID)) {
  await die(4, `组织 ID 交叉校验不符：识别=${ebpid}，期望=${WANT_EBPID}（${process.env.OCEAN_EBPID ? '作者 OCEAN_EBPID 指定' : 'account.EBPID_T1'}）——疑似多组织选错，停手问作者，禁写 env 文件`);
}

// ── 识别商品库 LIB_ID（2026-10-09 新版：表格无 <a> 链接，按行文本「库名|ID: xxx」解析） ──
await send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/list?ebpid=${ebpid}` });
await sleep(5000);
let libId = '';
let lastRows = [];
// 2026-11-01 RCA（batch-20261101-1816-a/b：荔枝宴A/与故同行B/被困暴雨夜B 三本同刻 l2:exit4，双机 3 实例
//   10:19:47-48 同时刻 die 实锤=平台 dpa 列表接口慢渲染事件；die 分支=下方「商品库未命中」（页面态 dump 显示
//   已到列表页、组织 1867790684473355 正确、表头已渲染、行未出）——原 12×2s=24s 硬窗不够 → 扩 24×2s=48s，
//   并每 ~10s 打进度（tbody 行数）留证：慢渲染续等、真未建库仍稳落 exit 4（判据不放宽，只是等得更久+报得更清）。
const LIB_SCAN_ROUNDS = 24;
for (let i = 0; i < LIB_SCAN_ROUNDS && !libId; i++) {
  const rows = J(await ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r => (r.innerText || '').replace(/\\n/g, '|')).filter(t => t.length > 5))`));
  lastRows = rows || [];
  const hitRow = lastRows.find(t => t.includes(LIB_NAME));
  if (hitRow) {
    const m = /ID[:：]\s*(\d+)/.exec(hitRow);
    if (m) libId = m[1];
  }
  if (!libId) {
    if (i === 5 || i === 11 || i === 17) console.error(`[lib-scan] 第 ${(i + 1) * 2}s 未命中「${LIB_NAME}」（当前 tbody 行数=${lastRows.length}）续等…`);
    await sleep(2000);
  }
}
// 2026-11-16 RCA 第2轮（9287 prelogin-smoke C3 残留卡点，分支⑤「库在其它页」实测根治）：dpa 列表按
//   「最后更新时间」倒序、共 179 条/18 页，期望库「微小-向子龙-智擎版-一类」(6863231234639643) 末次更新
//   2026-11-02 已被挤到**第 2 页**（2026-11-16 零写入探针 runner/tmp/ocean9287-probe.mjs 实测：第 1 页 10 行
//   全无此名、第 2 页行文本含全名+libId 精确一致）→ 原单页扫描只读默认第 1 页，48s 恒 miss 落 exit 4。
//   根治=单页扫不中且**分页>1** 时追加只读**翻页扫描**：点页码翻页、每页复用同一 2s 轮询与同一全名 includes
//   匹配（禁前缀放宽、下方 libId 交叉校验与 ebpid 组织闸原样不动）。总预算显式由 48s 扩到 ≤72s（+24s：
//   LIB_PAGE_BUDGET_MS=24000，快路径 2s/页可再扫 12 页、慢路径 4s/页可再扫 6 页，覆盖 18 页列表常见位次；
//   预算尽即停、落原 die 4 文案）。只点分页页码，不点新建/删除/提交类按钮。
const LIB_PAGE_BUDGET_MS = 24000;
if (!libId) {
  const pg = J(await ev(`(() => {
    const c = [...document.querySelectorAll('[class*=pagination] li,[class*=pagination] button,[class*=pagination] a,[class*=pager] li,[class*=pager] button,[class*=pager] a')];
    const act = c.find(e => /active|current|selected/i.test(String(e.className || '')) && /^\\d+$/.test((e.innerText || '').trim()));
    const nums = c.map(e => (e.innerText || '').trim()).filter(t => /^\\d{1,3}$/.test(t)).map(Number);
    return JSON.stringify({ cur: act ? parseInt(act.innerText.trim(), 10) : 1, max: nums.length ? Math.max(...nums) : 1, pager: c.length > 0 });
  })()`) || '{}');
  if (pg && pg.pager && pg.max > 1) {
    const pageScanStart = Date.now();
    const deadline = pageScanStart + LIB_PAGE_BUDGET_MS;
    let prevRows = JSON.stringify(lastRows);
    for (let p = (pg.cur || 1) + 1; p <= pg.max && !libId && Date.now() < deadline; p++) {
      const clicked = await ev(`(() => {
        const els = [...document.querySelectorAll('[class*=pagination] li,[class*=pagination] button,[class*=pagination] a,[class*=pager] li,[class*=pager] button,[class*=pager] a')]
          .filter(e => (e.innerText || '').trim() === ${JSON.stringify(String(p))} && e.offsetParent !== null);
        if (!els.length) return false; els[els.length - 1].click(); return true;
      })()`);
      if (clicked !== true) { console.error(`[lib-scan] 翻页扫描页码 ${p} 无可点元素，停翻`); break; }
      let rows = null, changed = false;
      for (let r = 0; r < 2 && Date.now() < deadline; r++) {
        await sleep(2000);
        rows = J(await ev(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r => (r.innerText || '').replace(/\\n/g, '|')).filter(t => t.length > 5))`));
        if (JSON.stringify(rows) !== prevRows) { changed = true; break; }
      }
      if (!rows) break;
      lastRows = rows || [];
      prevRows = JSON.stringify(lastRows);
      const hitRow = lastRows.find(t => t.includes(LIB_NAME));
      if (hitRow) {
        const m = /ID[:：]\s*(\d+)/.exec(hitRow);
        if (m) libId = m[1];
      }
      if (!libId) console.error(`[lib-scan] 翻页扫描第 ${p}/${pg.max} 页未命中「${LIB_NAME}」（tbody 行数=${lastRows.length}${changed ? '' : '，行集未刷新'}）`);
    }
    console.error(`[lib-scan] 翻页扫描结束：命中=${libId || '无'}，耗时 ${Math.round((Date.now() - pageScanStart) / 1000)}s/${Math.round(LIB_PAGE_BUDGET_MS / 1000)}s 预算`);
  } else {
    console.error('[lib-scan] 无分页控件或仅 1 页，跳过翻页扫描');
  }
}
if (!libId) await die(4, `商品库「${LIB_NAME}」未命中（ebpid=${ebpid}，${LIB_SCAN_ROUNDS * 2}s 窗内 tbody 行数=${lastRows.length}），现有行=${JSON.stringify(lastRows).slice(0, 400)}；库名变了用 OCEAN_LIB_NAME=… 重跑`);
console.log('[step4] 商品库命中:', libId, LIB_NAME);

// 2026-10-21 一类档硬校验：识别出的 libId 必须等于作者给定值（禁猜值、防登错组织/选错库后静默把书进错库）
// 2026-11-09 客户机接线（作者拍板「L2 必接」）：OCEAN_LIB_ID 显式覆盖（仿 OCEAN_EBPID 先例）——客户档案
//   libIdOf() 走的是作者内置 LIB_ID_T1，客户库不同恒拦；客户机以 OCEAN_LIB_ID=自己库ID 过闸，禁猜值。
const WANT_LIB_ID = process.env.OCEAN_LIB_ID || libIdOf();
if (WANT_LIB_ID && String(libId) !== String(WANT_LIB_ID)) {
  await die(4, `一类库 ID 交叉校验不符：识别=${libId}，作者给定=${WANT_LIB_ID}（库名=${LIB_NAME}，ebpid=${ebpid}）——疑似登错账号或选错库，停手问作者，禁写 env 文件`);
}

const env = { ebpid, libId, libName: LIB_NAME, port: PORT, tier: isT1() ? '1' : '2', account: acc(), identifiedAt: new Date().toISOString() };
fs.writeFileSync(OUT, JSON.stringify(env, null, 1));
console.log('[done] 登录+识别成功 →', OUT);
console.log(JSON.stringify(env));
ws.close();
// 2026-10-30 根治：stdout=管道异步写，写完 JSON 立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
process.stdout.write('', () => process.exit(0));
