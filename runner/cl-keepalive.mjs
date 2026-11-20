#!/usr/bin/env node
// Bounded session check -> at most one login for an expired/other-identity session -> check again.
// Infrastructure failures stop before login and never claim that the browser was repaired.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { accountForPort, mobgiCfgName } from './account.mjs';
import { sessionIdentity, keepaliveFailure } from './mobgi-session-policy.mjs';
import { logx } from './logx.mjs';
const PORT = process.env.CL_PORT || '9225', CHECK_ONLY = process.argv.includes('--check');
const deadline = Date.now() + 200000; // scratch 外层240s，给启动和退出留余量
const remaining = cap => Math.max(1, Math.min(cap, deadline - Date.now()));
let stage = 'identity', ws, timer, id = 0, pageState; const pending = new Map();
// ── 2026-11-19 观测补强（B1，纯观测零行为改动）：ws-closed 分不清「被并发关页」还是「renderer 早已无响应」──
//   判据=evalGapMs：ws 关闭时刻 − 最后一次成功 CDP 往返。gap 大→renderer 早就不响应（内存/渲染层）；
//   gap 小→刚被外部 Target.closeTarget / Page.navigate 关掉（并发 resetBrowserState 嫌疑）。
//   全同步可得，不改 fail() 签名（它有 10 个同步调用点 + 顶层 2 个，改 async 会破坏控制流）。
let curPageUrl = '', lastCdpAt = 0, wsClosedAt = 0;
function finish(code, result) {
  clearTimeout(timer); for (const p of pending.values()) clearTimeout(p.timer);
  try { ws?.close(); } catch {}
  console.log(JSON.stringify(result)); process.exit(code);
}
function fail(error, code = 3, extra = {}) {
  console.error(`[keepalive] ${stage}: ${error}；本次停止，未恢复浏览器、未重跑保存`);
  // wsDiag 仅在 ws 层异常时带出（否则字段为空不落，避免污染既有 ka_check 行）
  const wsDiag = wsClosedAt ? { port: PORT, pageUrl: curPageUrl, wsClosedAt, lastCdpAt, evalGapMs: wsClosedAt - lastCdpAt, wsReadyState: ws?.readyState ?? -1, pageOrigin: pageState?.origin || '', pagePath: pageState?.path || '', pageReady: pageState?.ready || '' } : { port: PORT, pageUrl: curPageUrl };
  logx('ka_check', { fresh: false, error, stage, checkOnly: CHECK_ONLY, ...wsDiag });
  finish(code, keepaliveFailure(error, stage, { checkOnly: CHECK_ONLY, ...extra }));
}
function arm(ms = 75000) { clearTimeout(timer); timer = setTimeout(() => fail('session-stage-timeout', 3, { watchdog: true }), remaining(ms)); }
const owned = accountForPort(PORT);
if (owned && process.env.ACCOUNT && owned !== process.env.ACCOUNT) fail('port-account-conflict', 6);
let staticUser = '';
const checkAccount = CHECK_ONLY ? String(process.env.MOBGI_CHECK_ACCOUNT || '').trim().toLowerCase() : '';
if (!checkAccount && !(process.env.MOBGI_USER && process.env.MOBGI_PASS)) {
  const previous = process.env.ACCOUNT;
  if (owned) process.env.ACCOUNT = owned;
  try { const file = mobgiCfgName(); staticUser = JSON.parse(fs.readFileSync(new URL('./' + file, import.meta.url), 'utf8')).username || ''; }
  catch { fail('identity-config-unavailable', 6); }
  finally { if (previous === undefined) delete process.env.ACCOUNT; else process.env.ACCOUNT = previous; }
}
const identity = sessionIdentity({ user: process.env.MOBGI_USER, pass: process.env.MOBGI_PASS, staticUser, account: process.env.ACCOUNT, portAccount: owned });
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const n = ++id, timeout = setTimeout(() => { pending.delete(n); reject(new Error('cdp-timeout:' + method)); }, remaining(18000));
  // B1 观测：每次成功 CDP 往返打点 → ws 关闭时算 evalGapMs（区分 renderer 无响应 vs 被并发关页）
  pending.set(n, { resolve: m => { lastCdpAt = Date.now(); resolve(m); }, reject, timer: timeout });
  ws.send(JSON.stringify({ id: n, method, params }));
});
async function connect() {
  stage = 'connect';
  let pages;
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error(); pages = await r.json(); }
  catch { throw new Error('port-unavailable'); }
  let page = pages.find(p => p.type === 'page' && /^https:\/\/cl\.mobgi\.com(?:\/|$)/.test(p.url || ''));
  if (!page) {
    if (CHECK_ONLY) throw new Error('business-page-missing');
    const url = process.env.CL_NAV_URL || 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch';
    page = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT', signal: AbortSignal.timeout(5000) })).json();
  }
  ws = new WebSocket(page.webSocketDebuggerUrl);
  curPageUrl = String(page.url || ''); // B1 观测：记录连上的页面 URL（被并发导航到 about:blank 时可从这里对比）
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('ws-open-timeout')), 8000);
    ws.onopen = () => { clearTimeout(timeout); resolve(); };
    ws.onerror = ws.onclose = () => { clearTimeout(timeout); reject(new Error('ws-open-failed')); };
  });
  ws.onmessage = e => { let m; try { m = JSON.parse(String(e.data)); } catch { return; } const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(new Error(/context|navigat/i.test(m.error.message || '') ? 'cdp-context-unavailable' : 'cdp-error')) : p.resolve(m); };
  ws.onclose = ws.onerror = () => { wsClosedAt = Date.now(); for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('ws-closed')); } pending.clear(); };
  await send('Page.enable');
  stage = 'page-ready';
  const end = Date.now() + remaining(60000);
  while (Date.now() < end) {
    try {
    const r = await send('Runtime.evaluate', { expression: `(()=>{const visible=e=>!!e&&e.getBoundingClientRect().width>0;const ls=JSON.parse(localStorage.getItem('login_user')||'{}');return {origin:location.origin,path:location.pathname,ready:document.readyState,form:[...document.querySelectorAll('input[type=password]')].some(visible),body:(document.body?.innerText||'').trim().length,user:!!ls.user_id};})()`, returnByValue: true });
    if (!r.result?.exceptionDetails) {
      const state = r.result?.result?.value;
      if (state?.origin === 'https://cl.mobgi.com' && state.ready !== 'loading' && (state.form || (state.user && state.body > 20 && !/login/i.test(state.path)))) { pageState = state; return; }
    }
    } catch (error) { if (error.message !== 'cdp-context-unavailable') throw error; }
    await new Promise(r => setTimeout(r, remaining(500)));
  }
  throw new Error('page-render-timeout');
}
async function probe() {
  stage = 'probe';
  if (pageState?.form) return { code: -10002, email: '' }; // 已显示登录表单，不能把未渲染页面当密码错误
  const expression = `(async()=>{const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),12000);try{
    const ls=JSON.parse(localStorage.getItem('login_user')||'{}'),headers={'client-user':String(ls.user_id||''),'ff-request-id':String(Date.now()),'Content-Type':'application/json'};
    const tok=localStorage.getItem('qf_token');if(tok)headers['Qf-Access-Token']=tok;
    const r=await fetch('https://cli1.mobgi.com/User/AdminUser/getMainUserInfo',{method:'POST',headers,credentials:'include',body:'{}',signal:ctl.signal});
    if(!r.ok)return {error:'session-http-error',status:r.status};const j=await r.json();return {code:j.code,email:String(ls.email||'')};
  }catch(e){return {error:e.name==='AbortError'?'page-fetch-timeout':'page-fetch-failed'};}finally{clearTimeout(timer);}})()`;
  let r;
  const end = Date.now() + remaining(20000);
  while (Date.now() < end) {
    try { r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); break; }
    catch (error) {
      if (error.message !== 'cdp-context-unavailable') throw error;
      await new Promise(resolve => setTimeout(resolve, remaining(500)));
    }
  }
  if (!r) throw new Error('page-context-timeout');
  if (r.result?.exceptionDetails) throw new Error('page-evaluate-error');
  const result = r.result?.result?.value;
  if (!result || result.error) throw new Error(result?.error || 'page-evaluate-empty');
  if (result.code === undefined) throw new Error('session-response-invalid');
  return result;
}
const expectedAccount = checkAccount || identity.expected;
const matches = p => Number(p.code) === 0 && !!expectedAccount && String(p.email || '').trim().toLowerCase() === expectedAccount;
// ── E1 容错（2026-11-19 作者令）：新 Chrome 初始化期 CDP 约 200ms 瞬时断 → 重连重试 1 次 ──
//   实锤（D 机 11:40，B1 取证）：arm 空闲关停 5 个创量 worker → 下批 L4 集中到来同时 launch →
//   cl-keepalive 连上 probe 时 CDP 200ms 内被重置（evalGapMs=198~202、pageUrl ready=complete、wsRS=1）
//   → ws-closed → cred-login-test exit=1 → automatic-login-failed → 整本起跑前被拒。
//   只重试 ws 层瞬时断；port-unavailable / business-page-missing / 登录与身份失败等真问题照旧立即上抛（禁拖时间）。
//   注意：必须 `return await probe()`——写成 `return probe()` 则 rejection 会跳过本函数 catch、直接漏到外层，重试失效。
const WS_TRANSIENT = new Set(['ws-closed', 'ws-open-failed', 'ws-open-timeout']);
async function connectProbe(rearmMs) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      console.error(`[keepalive] ws 层瞬时断（${String((lastErr && lastErr.message) || lastErr)}）→ 2s 后重连重试（第 ${attempt} 次）`);
      try { ws?.close(); } catch { /* 已断 */ }
      pending.clear();
      pageState = undefined; wsClosedAt = 0; lastCdpAt = 0;  // 重置诊断与页面缓存：防上一轮的值串进本轮 evalGapMs/pageUrl
      await new Promise(r => setTimeout(r, 2000));
      if (rearmMs) arm(rearmMs);   // 重新武装 watchdog：否则旧 timer 在重试窗口内触发会把整个进程 fail 掉，重试白做
    }
    try {
      await connect();
      return await probe();
    } catch (e) {
      lastErr = e;
      if (!WS_TRANSIENT.has(String((e && e.message) || e))) throw e;
    }
  }
  throw lastErr;
}
try {
  arm(); let p = await connectProbe(75000); clearTimeout(timer);
  if (matches(p)) { logx('ka_check', { fresh: true, checkOnly: CHECK_ONLY }); finish(0, { runner: 'cl-keepalive', ok: true, fresh: true, stage: 'done' }); }
  const reason = Number(p.code) === 0 ? 'identity-mismatch' : 'session-expired';
  if (CHECK_ONLY) fail(reason);
  if (Number(p.code) !== 0 && ![-10001, -10002].includes(Number(p.code))) fail('session-business-error', 3, { businessCode: p.code });
  stage = 'login';
  if (!fs.existsSync(new URL('./mobgi-login.mjs', import.meta.url))) fail('login-runner-missing', 5, { dependency: 'mobgi-login.mjs' });
  const loginBudget = remaining(200000) - 30000; // 后验连接与身份请求至少留30s
  if (loginBudget < 1000) fail('login-budget-exhausted', 5);
  const login = spawnSync(process.execPath, [fileURLToPath(new URL('./mobgi-login.mjs', import.meta.url)), String(PORT)], { cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8', timeout: loginBudget, killSignal: 'SIGKILL', env: { ...process.env, MOBGI_FORCE_LOGIN: '1', MOBGI_LOGIN_BUDGET_MS: String(loginBudget - 1000) } });
  if (login.status !== 0) {
    let detail; for (const line of String(login.stdout || '').trim().split('\n').reverse()) { try { detail = JSON.parse(line); break; } catch {} }
    fail(login.error?.code === 'ETIMEDOUT' ? 'login-timeout' : detail?.error || 'login-failed', 5, { loginExit: login.status });
  }
  try { ws.close(); } catch {} pending.clear();
  arm(30000); p = await connectProbe(30000); clearTimeout(timer);
  if (!matches(p)) fail(Number(p.code) === 0 ? 'identity-mismatch' : 'session-invalid-after-login', 2);
  logx('ka_refresh', { ok: true }); finish(0, { runner: 'cl-keepalive', ok: true, fresh: true, relogin: true, stage: 'done' });
} catch (error) { fail(String(error.message || error)); }
