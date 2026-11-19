// 创量(mobgi) 登录 + 进工作台 + 直达目标页，按 memories/创量平台.md 步骤1~3
// 凭据由本脚本自读 runner/config-mobgi[-b/-c/-t1b].json，不打印、不外传
import fs from 'fs';
import { mobgiCfgName, assertDNotRunning, accountForPort } from './account.mjs'; // 2026-10-21 一类档：一类 B 创量号 yifen6488 走 config-mobgi-t1b.json；二类/C 原样零变化；D 守卫 2026-10-23；2026-11-12 RCA 加端口锚定
import { resolveAccounts } from './machine.mjs'; // 2026-11-12 L5 RCA：推导档凭据本机缺失时按本机服务集定锚（见下方注释）
assertDNotRunning('mobgi-login'); // D 未回填 → exit 4（防 ENOENT 误判成「凭据丢失」）
const PORT = +(process.argv[2] || 9225);
let loginError = 'login-failed', loginStage = 'connect';
const requestedBudget = Number(process.env.MOBGI_LOGIN_BUDGET_MS);
const deadline = Date.now() + (Number.isFinite(requestedBudget) && requestedBudget > 0 ? Math.min(requestedBudget, 175000) : 175000);
const remaining = cap => Math.max(1, Math.min(cap, deadline - Date.now()));
const loginWatchdog = setTimeout(() => { loginError = loginStage + '-timeout'; console.error(loginError); process.exit(3); }, remaining(175000));
process.on('exit', code => { clearTimeout(loginWatchdog); console.log(JSON.stringify({runner:'mobgi-login',ok:code===0,error:code===0?null:loginError,stage:loginStage,retryable:false})); });
process.on('uncaughtException', error => { loginError = /timeout/.test(error.message) ? 'login-infrastructure-timeout' : 'login-infrastructure-error'; console.error(loginError); process.exit(3); });
process.on('unhandledRejection', error => { loginError = /timeout/.test(String(error?.message || error)) ? 'login-infrastructure-timeout' : 'login-infrastructure-error'; console.error(loginError); process.exit(3); });
// ── 2026-11-12 RCA 步骤4A：凭据按端口锚定（根治「不带 ACCOUNT 的调用缺省拿 A 凭据登进 B 口」）──
//   判定序：accountForPort(PORT) 推导 vs env.ACCOUNT 显式值。
//     · 推导与显式冲突 → exit 6 停问（禁猜哪边对）；
//     · 推导为 null 但 env.ACCOUNT ∈ {A,B,C,D} 显式给出 → 放行 + stderr warn 一行；
//     · 两者皆无 → exit 6 停问，**禁默认按 A 取凭据**（原 acc() 缺省 'A' 即本案病根）。
//   tier 判定沿用现有 TIER/isT1() 口径，本段不新增 tier 判定；日志仍只打 port + 凭据文件名。
const _derived = accountForPort(PORT);
const _envAcc = ['A', 'B', 'C', 'D'].includes(process.env.ACCOUNT) ? process.env.ACCOUNT : null;
if (_derived && _envAcc && _derived !== _envAcc) {
  console.error(`port=${PORT} 推导=${_derived} 与 env.ACCOUNT=${_envAcc} 冲突 → 停问（exit 6，不取凭据）`);
  process.exit(6);
}
let USE_ACC = _derived || _envAcc;
if (!USE_ACC) {
  console.error(`port=${PORT} 端口不可判定（accountForPort=null）且未显式给 ACCOUNT → 停问（exit 6，禁默认按 A 取凭据）`);
  process.exit(6);
}
if (!_derived && _envAcc) console.error(`[warn] port=${PORT} 端口不可判定，按显式 env.ACCOUNT=${_envAcc} 取凭据（accountForPort=null）`);
// 2026-10-16 双账号：B 创量号走 -b 凭据；2026-10-20 三账号：C 走 -c 凭据；2026-10-21 一类 B 走 -t1b（旧 -b 凭据保留不覆盖）
// mobgiCfgName() 内部读 acc()（=env.ACCOUNT）→ 按给定档临时锚定后立即还原（其它调用零扰动）
const cfgNameFor = acc => {
  const p = process.env.ACCOUNT;
  process.env.ACCOUNT = acc;
  const n = mobgiCfgName();
  if (p === undefined) delete process.env.ACCOUNT; else process.env.ACCOUNT = p;
  return n;
};
// ── 2026-11-12 L5 RCA 根治（机器C 9226 换票 SESSION_REFRESH_FAIL → keepalive「换票 exit=1」吞病灶）──
//   病根：accountForPort(9226) 按 A 侧 START[9226] 判 A，但本机只服务 C（panel env L4_ACCS=C /
//   hostname 兜底 DESKTOP_30EVFLN→C），runner/config-mobgi.json 不存在 → readFileSync ENOENT
//   未捕获崩 exit 1（死在凭据行之前 → stdout 空 → keepalive 只回显 stdout，真实病灶 stderr 被吞）。
//   根治：推导档凭据文件在本机缺失时，按本机服务集 resolveAccounts()（env L4_ACCS > machine.json
//   > hostname > ['A']）定锚——恰 1 个候选且其凭据存在 → 锚定（warn 一行）；0 或多候选 → exit 6
//   停问禁猜（不回落、不猜账号）。推导档凭据存在时本段零扰动（存量机行为逐字节不变）。
if (!(process.env.MOBGI_USER && process.env.MOBGI_PASS) && !fs.existsSync(new URL('./' + cfgNameFor(USE_ACC), import.meta.url))) {
  const served = resolveAccounts({ env: process.env });
  const cands = [...new Set(served)].map(a => ({ acc: a, cfg: cfgNameFor(a) }))
    .filter(c => fs.existsSync(new URL('./' + c.cfg, import.meta.url)));
  if (cands.length !== 1) {
    console.error(`port=${PORT} 推导档 ${USE_ACC} 凭据在本机缺失且服务集无法唯一定锚（服务集=${served.join(',') || '空'} 候选=${cands.map(c => c.acc).join(',') || '无'}）→ 停问（exit 6，禁猜账号）`);
    process.exit(6);
  }
  console.error(`[mobgi-login] 推导档 ${USE_ACC} 凭据在本机缺失 → 按本机服务集锚定 ${cands[0].acc}（${cands[0].cfg}）`);
  USE_ACC = cands[0].acc;
}
const _prevAcc = process.env.ACCOUNT;
process.env.ACCOUNT = USE_ACC;
const CFG_NAME = mobgiCfgName();
if (_prevAcc === undefined) delete process.env.ACCOUNT; else process.env.ACCOUNT = _prevAcc;
const cfg = fs.existsSync(new URL('./' + CFG_NAME, import.meta.url)) ? JSON.parse(fs.readFileSync(new URL('./' + CFG_NAME, import.meta.url), 'utf8')) : {};
const FILL = (process.env.MOBGI_USER && process.env.MOBGI_PASS)
  ? { u: String(process.env.MOBGI_USER).trim(), p: String(process.env.MOBGI_PASS) }
  : { u: cfg.username, p: cfg.password };
if (!FILL.u || !FILL.p) { console.error('login-credentials-missing'); process.exit(6); }
console.log(`[mobgi-login] port=${PORT} 凭据文件=${CFG_NAME}（值不打印）`);
const TARGET = cfg.baseUrl || 'https://cl.mobgi.com';

const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`, {signal:AbortSignal.timeout(8000)})).json()).filter(x => x.type === 'page');
const t = pages.find(p => (p.url || '').includes('mobgi.com')) || pages[pages.length - 1];
if (!t) { console.error('无匹配页面'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise((r,j) => { const timer=setTimeout(()=>j(new Error('ws-open-timeout')),8000); ws.onopen=()=>{clearTimeout(timer);r();};ws.onerror=ws.onclose=()=>{clearTimeout(timer);j(new Error('ws-open-failed'));}; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise((r,j) => { const i = ++id,timer=setTimeout(()=>{pend.delete(i);j(new Error('cdp-timeout:'+method));},remaining(20000)); pend.set(i, m=>{clearTimeout(timer);m.error?j(new Error(/context|navigat/i.test(m.error.message||'')?'cdp-context-unavailable':'cdp-error')):r(m);}); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) { const detail = r.result.exceptionDetails; throw new Error(/context|navigat|destroyed/i.test(String(detail.text || '') + String(detail.exception?.description || '')) ? 'cdp-context-unavailable' : 'page-evaluate-error'); } return r.result?.result?.value; };
const url = async () => (await ev('location.href'));
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(250); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(150); } };

// 等真实页面状态；导航暂态继续等，登录按钮只点击一次。身份API及退出预留18s。
const state = () => ev(`(()=>{const visible=e=>!!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;return {origin:location.origin,path:location.pathname,ready:document.readyState,form:[...document.querySelectorAll('input[type=password]')].some(visible),authRejected:[...document.querySelectorAll('.el-message--error,.ant-message-error')].some(e=>visible(e)&&/账号或密码错误|账号或密码不正确|用户名或密码错误/.test(e.innerText||'')),business:!![...document.querySelectorAll('button,a,div')].find(e=>visible(e)&&/保存策略组/.test(e.innerText||'')&&(e.innerText||'').length<80)};})()`);
async function waitFor(name, read, accept, ms = 60000) {
  loginStage = name;
  const end = Math.min(deadline - 18000, Date.now() + ms);
  while (Date.now() < end) {
    try {
      const value = await read();
      if (value?.authRejected) { loginError = 'credentials-rejected'; console.error(loginError); process.exit(4); }
      if (accept(value)) return value;
    } catch (error) { if (error.message !== 'cdp-context-unavailable') throw error; }
    await sleep(Math.min(500, Math.max(1, end - Date.now())));
  }
  loginError = name + '-timeout'; console.error(loginError); process.exit(4);
}

// 2026-10-16 登录救援（作者令「全做」）：步骤0 见 about:blank/非 /login 即「跳过填值」是假阴性——
// 实例从未真正登录过，页面能渲染但 API 报 code -10002 请先登录（9236/.mobgi-profile2 实测踩坑）。
// MOBGI_FORCE_LOGIN=1 → 先强导登录页，逼走完整填值+提交，重建 cli1 会话。
if (process.env.MOBGI_FORCE_LOGIN === '1') {
  console.log('→ MOBGI_FORCE_LOGIN=1 强制进登录页重建会话');
  // 2026-10-29 根治（batch-20261029-1218-a 三本 -10002 重登 exit=4/null 实锤）：
  //   旧票据/cookie 残留会让 /login SPA 表单提交后仍停在 /login（服务端拒登或前端守卫拦）。
  //   强制重登前清光 mobgi 域 cookie + localStorage，逼走干净填值提交。
  try {
    const cookieRows = (await (await fetch(`http://127.0.0.1:${PORT}/json`, {signal:AbortSignal.timeout(8000)})).json()).filter(x => x.type === 'page');
    const cpage = cookieRows.find(p => (p.url || '').includes('mobgi.com')) || cookieRows[cookieRows.length - 1];
    if (cpage) {
      const cws = new WebSocket(cpage.webSocketDebuggerUrl);
      let cid = 0; const cpend = new Map();
      await new Promise((r,j) => { const timer=setTimeout(()=>j(new Error('ws-open-timeout')),8000); cws.onopen=()=>{clearTimeout(timer);r();};cws.onerror=cws.onclose=()=>{clearTimeout(timer);j(new Error('ws-open-failed'));}; });
      cws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && cpend.has(m.id)) { cpend.get(m.id)(m); cpend.delete(m.id); } };
      const csend = (method, params = {}) => new Promise((r,j) => { const i = ++cid,timer=setTimeout(()=>{cpend.delete(i);j(new Error('cdp-timeout:'+method));},20000); cpend.set(i,m=>{clearTimeout(timer);m.error?j(new Error('cdp-error')):r(m);}); cws.send(JSON.stringify({ id: i, method, params })); });
      await csend('Network.enable');
      await csend('Network.clearBrowserCookies');
      await csend('Network.clearBrowserCache');
      cws.close();
      console.log('→ 已清 mobgi 浏览器 cookie/cache');
    }
  } catch (e) { console.log('→ 清 cookie 跳过（' + String(e && e.message || e).slice(0, 60) + '）'); }
  await send('Page.navigate', { url: `${TARGET}/login` });
  await waitFor('login-page', state, s => s?.origin === TARGET && s.ready !== 'loading' && s.form);
}
console.log('步骤0 当前 URL:', await url());
if (!(await url()).includes('/login')) {
  console.log('→ 未跳 /login，可能已登录，跳过填值');
} else {
  // 步骤1 登录：原生 setter + input/change
  // 先等可见表单挂载；网络慢不能直接判错密码。
  await waitFor('login-form', state, s => s?.origin === TARGET && s.ready !== 'loading' && s.form);
  const filled = await waitFor('login-form-fields', () => ev(`(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const em = document.querySelector('input[placeholder*="邮箱"]');
    const pw = document.querySelector('input[placeholder*="密码"]');
    if (!em || !pw) return {err: '未找到邮箱/密码输入框'};
    set(em, ${JSON.stringify(FILL.u)}); set(pw, ${JSON.stringify(FILL.p)});
    return {em: em.value.length, pw: pw.value.length};
  })()`), value => !!value && !value.err);
  console.log('步骤1 填值:', JSON.stringify(filled));
  if (filled?.err) { console.error('填值失败:', filled.err); process.exit(2); }

  const btn = await waitFor('login-button', () => ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText||'').replace(/\\s+/g,'') === '登录' && !x.disabled && x.getAttribute('aria-disabled') !== 'true' && x.getBoundingClientRect().width > 0); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2), dis: b.disabled}; })()`), Boolean, 30000);
  console.log('步骤1 登录按钮:', JSON.stringify(btn));
  if (!btn) { console.error('未找到登录按钮'); process.exit(3); }
  await clickAt(btn.x, btn.y);
  const ok1 = await waitFor('login-transition', state, s => s?.origin === TARGET && s.ready !== 'loading' && !s.form && (s.path.startsWith('/pdconfig') || s.business));
  console.log('步骤1 结果:', JSON.stringify(ok1));
}

// 步骤2 进工作台（标准版）：.content-title 文本=「标准版」卡片，标题坐标 y+40
if ((await url()).includes('/pdconfig')) {
  const card = await waitFor('workspace-card', () => ev(`(() => { const t = [...document.querySelectorAll('.content-title')].find(x => (x.innerText||'').trim() === '标准版' && x.getBoundingClientRect().width > 0); if (!t) return null; const r = t.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + 40)}; })()`), Boolean, 45000);
  console.log('步骤2 标准版卡片:', JSON.stringify(card));
  await clickAt(card.x, card.y);
  await waitFor('workspace-transition', state, s => s?.origin === TARGET && s.ready !== 'loading' && !s.form && !s.path.startsWith('/pdconfig'), 45000);
  console.log('步骤2 结果 URL:', await url());
} else console.log('步骤2 跳过（不在 /pdconfig）');

// 步骤3 直达目标页
await send('Page.navigate', { url: `${TARGET}/promotion/ad/toutiao/smart-assistant/batch` });
const ok3 = await waitFor('business-page', state, s => s?.origin === TARGET && s.ready !== 'loading' && !s.form && s.business);
console.log('步骤3 结果:', JSON.stringify(ok3));
console.log('最终 URL:', await url());
loginStage = 'identity';

// ── 2026-11-12 RCA 步骤4B：会话身份核验（含「跳过填值」路径——本案错号会话长期存活的直接机制）──
//   实际身份（零写入）：localStorage login_user + POST getMainUserInfo（cl-keepalive probe 同款）；
//   期望身份 = 本脚本所选凭据文件的 username（脚本内读允许；**身份值禁打印**，日志只打 匹配/不匹配 + port + 凭据文件名）。
//   判定：实际身份值集合不含期望 username → 不匹配 → exit 6 停问，**不自动动会话**（重建须显式 FORCE 档，由主代理/保活触发）。
{
  const _href = String(await url() || '');
  // L6 切号档（2026-11-10 MOBGI_USER/MOBGI_PASS，机器1 现有改动）期望身份=所给账号；缺省=所选凭据 username
  const _want = String(FILL.u || '');
  let _actual = null;
  if (/cl\.mobgi\.com/.test(_href)) {
    const _out = await ev(`(async () => {
      try {
        const ls = JSON.parse(localStorage.getItem("login_user") || "{}");
        const headers = { "client-user": String(ls.user_id || ""), "ff-request-id": String(Date.now()), "Content-Type": "application/json" };
        const tok = localStorage.getItem("qf_token"); if (tok) headers["Qf-Access-Token"] = tok;
        const r = await fetch("https://cli1.mobgi.com/User/AdminUser/getMainUserInfo", { method: "POST", headers, credentials: "include", body: "{}", signal: AbortSignal.timeout(15000) });
        const j = await r.json();
        const flat = {};
        const walk = (o, p) => { for (const k of Object.keys(o || {})) { const v = o[k]; const kp = p ? p + "." + k : k; if (v && typeof v === "object" && !Array.isArray(v)) walk(v, kp); else if (typeof v === "string" || typeof v === "number") flat[kp] = String(v); } };
        walk(j.data, "data");
        for (const k of Object.keys(ls)) if (typeof ls[k] === "string" || typeof ls[k] === "number") flat["ls." + k] = String(ls[k]);
        return JSON.stringify({ code: j.code, flat });
      } catch (e) { return JSON.stringify({ err: String(e) }); }
    })()`);
    try { _actual = JSON.parse(_out || '{}'); } catch { _actual = null; }
  }
  const _vals = _actual && _actual.flat ? Object.values(_actual.flat) : [];
  const _matched = Number(_actual?.code) === 0 && !!_want && _vals.length > 0 && _vals.some(value => String(value).toLowerCase() === _want.toLowerCase());
  const _force = process.env.MOBGI_FORCE_LOGIN === '1';
  if (!_matched) {
    const _why = !_actual ? `身份不可判定（当前页非 cl.mobgi.com 或取数失败：${_href.slice(0, 60)}）`
      : (_actual.err ? `身份取数失败: ${_actual.err}` : `身份不匹配（code=${_actual.code}）`);
    console.error(`[mobgi-login] 身份核验 不匹配 port=${PORT} 凭据文件=${CFG_NAME} ${_why}（身份值不打印）`);
    if (_force) { console.error('MOBGI_FORCE_LOGIN=1 档登录后核验仍不符 → 停问（exit 6）'); process.exit(6); }
    console.error(`处置：CL_PORT=${PORT} 以 MOBGI_FORCE_LOGIN=1 跑 mobgi-login.mjs ${PORT} 重建会话后复核（本跑手不自动动会话）`);
    process.exit(6);
  }
  console.error(`[mobgi-login] 身份核验 匹配 port=${PORT} 凭据文件=${CFG_NAME}`);
}
ws.close(); process.exit(0);
