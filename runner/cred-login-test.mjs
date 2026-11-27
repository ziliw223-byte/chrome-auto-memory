// runner/cred-login-test.mjs —— 各平台账号密码「真登录测试」（2026-11-16 作者令③「测试用户输入各平台账号后，
//   是否真的登录」；2026-11-17 五平台有头登录+5s缓存，其余无头；消费方=panel POST /api/accsets op=testlogin）
//
// 用法: LOGIN_TEST_USER=… LOGIN_TEST_PASS=… node runner/cred-login-test.mjs <点众|七猫|掌阅|知乎|番茄|创量|巨量> [--dry|--from-config] [--slot A|B]
//   --dry         只开登录页验表单通路（不填不提交，零凭据可跑；创量/巨量不适用）
//   --from-config 账密取自各平台 config（自测/排障用；**值禁打印**）——掌阅/知乎不传参即 login-heal 适配器自取
//   --slot A|B    点众双槽（**A=中短 / B=超短**，2026-11-16 点众双槽令）：configCreds 按槽取 accounts.<槽>，两账号分开测
// 九州扫码另走 runner/jz-login-qr.mjs；边锋/凤凰网有头人工验证，成功后自动核验身份并缓冲5s。
//
// 机制: scratch Chrome（全新 profile = 必然未登录态；2026-11-17 作者令：知乎/番茄/边锋/凤凰网有头+5s缓存，其余直接无头）
//   → 不碰任何真口/真 profile/真会话（失败清理；成功切无头保留 scratch profile；创量保留原有头进程及会话 cookie）
// 契约: stdout **末行单 JSON** {ok,plat,mode,detail,ms}（panel 取末条）；日志全 stderr；值禁打印
// 退出: 0=登录成功（--dry=表单通路 OK） / 1=登录未过 / 2=用法·不适用·缺凭据 / 3=环境失败（起不来 Chrome 等）
import fs from 'node:fs';
import { LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient } from './login-wait.mjs';
import { authFingerprint as loginAuthFingerprint } from './retained-session.mjs';
import { automaticSession } from './account-session-policy.mjs';
import { captureBrowserState, resetBrowserState } from './browser-session-state.mjs';
import { openClHttp } from './cl-http.mjs';
import {readOceanSession} from './system-session.mjs';
import { safeQmFormPage } from './accset-diagnostics.mjs';
import { readQmIdentity } from './qm-identity.mjs';
import { readDzOwner } from './dz-owner.mjs';
import { loginDzApi } from './dz-login-api.mjs';
import { readDzBindings } from './dz-authswitch.mjs';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import * as chromeCtl from './chrome-ctl.mjs';
import { yyReadSession } from './yy-pool-params.mjs';
import { fhReadSession } from './fh-session.mjs';
import { captureRetainedSession, restoreRetainedSession, retainedProof, authFingerprint as readAuthFingerprint } from './retained-session.mjs';
import { SESSION_SCHEMA, sessionReusable, sessionResultReady, probeSessionVersion } from './probe-session-guard.mjs'; // 2026-11-17 RCA：会话版本闸（回执 retained 时带 sessionVersion，与 panel 同源裁决）
const SESSION_VERSION = probeSessionVersion(fileURLToPath(new URL('..', import.meta.url))); // 项目根源码现读 hash（每次进程启动现算，供 panel 复用闸比对）

process.env.ACCOUNT = process.env.ACCOUNT || 'B'; // 档注册表=B 账号口径（config-dz-t1b / config-qimao-b 等按 B 解析）
const { dzCfgName, cfgName } = await import('./account.mjs');
const { loginHeal, ADAPTERS } = await import('./login-heal.mjs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PLAT = String(process.argv[2] || '').trim();
const MODE = process.argv.includes('--dry') ? 'dry' : process.argv.includes('--from-config') ? 'config' : 'form';
const SLOT = (() => { const i = process.argv.indexOf('--slot'); const v = String(process.argv[i + 1] || '').toUpperCase(); return i > 0 && /^[AB]$/.test(v) ? v : ''; })(); // 点众双槽：A=中短/B=超短
const NA = { '九州': '扫码登录走 runner/jz-login-qr.mjs（面板「九州登录测试」按钮）' };
const CUSTOM = ['点众', '七猫', '番茄', '宜阅', '凤凰网', '边锋'];   // 本文件自写适配器
const HEAL = { '掌阅': 'gaia', '知乎': 'zhihu' }; // login-heal 适配器（production-proven 2026-11-08）
const SYS = ['创量', '巨量']; // 2026-11-16 sysCred 分体令「分开来探针·同样拉有头」：scratch 口跑既有登录跑手（cl-keepalive/ocean-login）真登测
const ALL = [...CUSTOM, ...Object.keys(HEAL), ...SYS];
const HEADED_PLATFORMS = ['知乎', '番茄', '九州', '边锋', '凤凰网', '巨量'];
const MANUAL_CL = PLAT === '创量' && MODE === 'form' && process.argv.includes('--manual-cl');
const MANUAL_DZ = PLAT === '点众' && SLOT === 'A' && MODE === 'form' && process.argv.includes('--manual-dz');
const AUTO_LOGIN = automaticSession(PLAT) && !MANUAL_CL;
const QM_HEADED_TEST = PLAT === '七猫' && MODE === 'form' && process.env.LOGIN_TEST_QM_HEADED === '1';
const START_HEADED = !AUTO_LOGIN || QM_HEADED_TEST || MANUAL_DZ;
const CACHE_WARMUP_MS = 5000; // 五平台有头登录成功后停留5s加载缓存

const t0 = Date.now();
const LOGIN_DEADLINE = t0 + LOGIN_WAIT.totalMs;
const out = o => { console.log(JSON.stringify({ plat: PLAT, mode: MODE, ms: Date.now() - t0, ...o })); };
const dieOut = (code, o) => { out(o); process.exit(code); };
const YIYUE_ENTRY_URL = 'http://yft.onefun.net';

if (!PLAT) dieOut(2, { ok: false, error: 'usage', detail: '缺平台参数（点众|七猫|掌阅|知乎|番茄|创量|巨量）' });
if (NA[PLAT]) dieOut(2, { ok: false, error: 'not-applicable', detail: NA[PLAT] });
if (!ALL.includes(PLAT)) dieOut(2, { ok: false, error: 'bad-plat', detail: `不支持的平台「${PLAT}」（可测：${ALL.join('/')}）` });

// ── 凭据（form=env；config=各平台 config，值只进内存不打印）──────────────────────────
async function configCreds(plat) {
  if (MODE !== 'config' && ['点众','七猫'].includes(plat)) return {user:'',pass:'',url:plat==='点众'?'https://admin.wqxsw.com/admin/index/login':'https://new-media-fx.qimao.com/backend/login'};
  if (plat === '点众') {
    const c = JSON.parse(fs.readFileSync(new URL('./' + dzCfgName(), import.meta.url), 'utf8'));
    // 2026-11-16 点众双槽令：--slot A(中短)/B(超短) 按槽取 accounts.<槽>；未给槽=旧口径取首键（零变化）
    const k = SLOT && (c.accounts || {})[SLOT] ? SLOT : Object.keys(c.accounts || {})[0];
    const a = (c.accounts || {})[k] || {};
    return { user: a.user || '', pass: a.pass || '', url: c.startUrl || a.startUrl || '' };
  }
  if (plat === '七猫') {
    const c = JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-qimao.json'), import.meta.url), 'utf8'));
    return { user: (c.accounts || {}).user || '', pass: (c.accounts || {}).pass || '', url: c.startUrl || '' };
  }
  if (plat === '宜阅') {
    // 客户机分发包不含 config*.json；表单/干跑模式已经由面板传入账号，
    // 这里只需公开登录入口，不能为了取 URL 强读凭据文件。
    if (MODE !== 'config') return { user: '', pass: '', url: YIYUE_ENTRY_URL };
    let c;
    try { c = JSON.parse(fs.readFileSync(new URL('./' + cfgName('config.json'), import.meta.url), 'utf8')); }
    catch (error) {
      if (error && error.code === 'ENOENT') dieOut(2, { ok: false, error: 'config-missing', detail: '宜阅 --from-config 需要本机 config.json；请改用表单账号密码测试' });
      throw error;
    }
    return { user: c.username || '', pass: c.password || '', url: c.baseUrl || '' };
  }
  if (plat === '边锋') return { user: '', pass: '', url: 'https://nds.sweetystory.com/works' };
  if (plat === '凤凰网') return { user: '', pass: '', url: 'https://cp.yc.ifeng.com/cp/' }; // 人工验证码登录，不读/填平台凭据
  if (plat === '番茄') return { user: '', pass: '', url: 'https://www.changdupingtai.com/sale/login' }; // 番茄无 config 账密（只走 form）
  if (plat === '掌阅' || plat === '知乎') return { user: '', pass: '', url: '' }; // login-heal 适配器自取 config（不传参=自取）
  if (plat === '创量' || plat === '巨量') return { user: '', pass: '', url: '' }; // 登录跑手自取 config（--from-config=不传 env 让跑手用 config 账密）
  return { user: '', pass: '', url: '' };
}
let CREDS = null;
if (MODE === 'config') {
  CREDS = await configCreds(PLAT);
  if ((PLAT === '点众' || PLAT === '七猫') && (!CREDS.user || !CREDS.pass)) dieOut(2, { ok: false, error: 'config-missing', detail: 'config 缺账密（键位=代码观测形状 accounts.*.user/pass）' });
} else if (MODE === 'form') {
  const u = String(process.env.LOGIN_TEST_USER || '').trim(), p = String(process.env.LOGIN_TEST_PASS || '');
  if (!u || !p) dieOut(2, { ok: false, error: 'missing-creds', detail: '缺 LOGIN_TEST_USER / LOGIN_TEST_PASS（两值齐才能测）' });
  CREDS = { user: u, pass: p, url: (await configCreds(PLAT)).url }; // 番茄/七猫/点众 登录页 URL 仍自 config（账密用表单值）
} else { // dry：只要登录页 URL（自 config），不要账密
  CREDS = await configCreds(PLAT);
}
// 掌阅/知乎 form 模式：URL 交给 login-heal 适配器（entryUrl），CREDS.user/pass 传入覆盖位

// ── scratch Chrome（新 profile=必然未登录；五平台有头+5s缓存，其余无头；成功复核保留，失败清理）───
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function waitReady(port, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }); if (r.ok) return true; } catch { /* 还没起 */ }
    await sleep(500);
  }
  return false;
}
async function waitDown(port, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!(await chromeCtl.probePort(port, 500))) return true;
    await sleep(250);
  }
  return !(await chromeCtl.probePort(port, 500));
}
const KEEP = process.env.LOGIN_TEST_KEEP === '1';
const REUSE_PORT = Number(process.env.LOGIN_TEST_PORT || 0);
const REUSE = REUSE_PORT > 0;
const MANAGED_WORKER = process.env.LOGIN_TEST_MANAGED === '1';
const REVERIFY_MANUAL = REUSE && !AUTO_LOGIN && process.env.LOGIN_TEST_REVERIFY === '1';
const SCRATCH = String(process.env.LOGIN_TEST_PROFILE || `credtest-${PLAT}`);
const PROF = chromeCtl.profilePath(SCRATCH);
let PORT = REUSE_PORT || Number(process.env.LOGIN_TEST_ALLOCATED_PORT||0);
async function cleanup(force = false) {
  if (MANAGED_WORKER || REVERIFY_MANUAL) return; // Shared worker lifecycle belongs to the parent lease.
  if (KEEP && !force) return;
  let down = !PORT;
  try { if (PORT) down = (await chromeCtl.killPort(PORT)).status !== 'alive'; } catch { /* 已死 */ }
  if (down) try { fs.rmSync(PROF, { recursive: true, force: true }); } catch { /* 残留无害 */ }
}

// ── CDP 最小通道 ──────────────────────────────────────────────────────────────────
async function cdp(port, tabId, businessHost = '') {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  const pg = list.find(t => {
    if (t.type !== 'page' || (tabId && t.id !== tabId)) return false;
    if (!businessHost) return true;
    try { const u = new URL(t.url); return u.protocol === 'https:' && u.hostname === businessHost && !u.port && !/(?:login|signin)/i.test(u.pathname); } catch { return false; }
  });
  if (!pg) throw new Error('无 page tab');
  const ws = new WebSocket(pg.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws 连接失败')); });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('cdp 超时 ' + method)); } }, 25000); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval 异常').slice(0, 200)); return r.result?.value; };
  const clickAt = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(350); };
  return { ws, send, ev, clickAt };
}
const nav = async (ctx, url) => { try { await ctx.send('Page.navigate', { url }); } catch(error) { if(!isNavigationTransient(error))throw error; } await waitLoginPage(ctx, { deadline: LOGIN_DEADLINE }); };
const href = ctx => ctx.ev('location.href');
const onLogin = async ctx => { const url = await waitLoginRead(() => ctx.ev('location.href'), { timeoutMs: LOGIN_WAIT.pageMs, deadline: LOGIN_DEADLINE, accept: value => /^https?:/.test(String(value || '')) }); return /\/login|\/signin/i.test(url); };
// 离开 /login 轮询（各平台登录成功判据的公共底座）
async function waitLeaveLogin(ctx, sec = 15) {
  for (let i = 0; i < sec; i++) { await sleep(1000); if (!(await onLogin(ctx))) return true; }
  return false;
}
// 登录按钮（可见、空白剥离后含「登录」、排除 注册/问题/遇到/验证码/密码登录）——七猫/点众共用
// ⚠️ 必须剥空白：点众/七猫生产按钮文本是「登 录」带空格（dz ensureLogin / qm-env 同款 find 生产实证，2026-11-16 首跑漏剥=按钮找不到）
async function findLoginBtn(ctx) {
  // Form mount precedes final CSS/font layout; require stable, unobstructed coordinates.
  let previous = '', stable = 0;
  return waitLoginRead(async () => {
    const button = await ctx.ev(`(() => {
  const txt = e => String(e.textContent || e.value || '').replace(/\\s+/g, '');
  const bs = [...document.querySelectorAll('button,a,input[type=submit],input[type=button]')].filter(b => { const t = txt(b); return t.includes('登录') && !t.includes('注册') && !t.includes('问题') && !t.includes('遇到') && !t.includes('验证码') && !t.includes('密码登录') && b.getBoundingClientRect().width > 0 && !b.disabled; });
  if (!bs.length || document.readyState !== 'complete' || (document.fonts && document.fonts.status !== 'loaded')) return null;
  const b = bs[bs.length - 1], r = b.getBoundingClientRect();
  const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(hit === b || b.contains(hit))) return null;
  return { x, y };
})()`);
    const position = button ? JSON.stringify(button) : '';
    stable = position && position === previous ? stable + 1 : 0; previous = position;
    return stable >= 2 ? button : null;
  }, {timeoutMs: LOGIN_WAIT.formMs, deadline: LOGIN_DEADLINE, pollMs: 150, code: 'login-submit-unavailable'});
}

// 宜阅复用生产跑手已验证的用户名/密码输入框与 /data 成功判据。
// 凤凰网沿用测试登录会话协议；账号密码与验证码由用户在新窗口输入。
async function recheckManual(initial) {
  const hosts={番茄:'www.changdupingtai.com',知乎:'ecom.zhihu.com',边锋:'nds.sweetystory.com',凤凰网:'cp.yc.ifeng.com',巨量:'business.oceanengine.com'};
  const ctx=await cdp(PORT,undefined,hosts[PLAT]);
  try{
    if(PLAT==='巨量'){await readOceanSession(ctx);return {ok:true,detail:'巨量原窗口人工登录态已确认'};}
    if(PLAT==='凤凰网'){const session=await fhReadSession(ctx.ev,{idAnchor:process.env.LOGIN_TEST_EXPECTED_ID||'',authOnly:true});return {ok:true,whoami:session.whoami,land:await href(ctx),detail:'凤凰网原窗口身份已复核'};}
    if(PLAT==='边锋')return testSweetystory(ctx);
    await readAuthFingerprint(ctx,PLAT,CREDS.user);return {ok:true,land:await href(ctx),detail:PLAT+'原窗口登录态已复核'};
  }finally{ctx.ws.close()}
}
async function testPhoenix(ctx) {
  // Observe the native login function; do not fill or submit credentials. Only the boolean comparison survives navigation.
  const guard = `((user,pass)=>{
    if(location.hostname!=='cp.yc.ifeng.com')return;
    const install=()=>{if(window.__fhTestGuard)return true;if(typeof window.severCheck!=='function')return false;const original=window.severCheck;window.severCheck=function(...args){const u=document.getElementById('loginname'),p=document.getElementById('password');sessionStorage.setItem('fh-test-creds-match',String(!!u&&!!p&&u.value.trim()===user&&p.value===pass));return original.apply(this,args);};window.__fhTestGuard=true;return true;};
    if(!install()){const t=setInterval(()=>{if(install())clearInterval(t);},100);}
  })(${JSON.stringify(CREDS.user)},${JSON.stringify(CREDS.pass)})`;
  await ctx.send('Page.addScriptToEvaluateOnNewDocument',{source:guard});
  await nav(ctx, CREDS.url);
  await ctx.ev(guard);
  if (MODE === 'dry') return {ok:true,detail:'凤凰网人工登录窗口已打开（未填值未提交）'};
  const seconds = Number(process.env.LT_ASSIST_SEC || 240);
  console.error('[test] 请在凤凰网窗口使用所填账号完成人工验证码登录，自动核验中…');
  let pendingCode = 'login-required';
  let pendingDetail = ''; 
  for (let elapsed=0;elapsed<seconds;elapsed+=2) {
    try {
      const session = await fhReadSession(ctx.ev,{authOnly:true});
      const matched=await ctx.ev(`sessionStorage.getItem('fh-test-creds-match')`);
      if(matched!=='true')return {ok:false,detail:'凤凰网窗口中实际使用的账号密码与表单不一致，请重新测试登录'};
      return {ok:true,whoami:session.whoami,detail:'凤凰网登录成功，所填账密与原生登录身份均已核验'};
    } catch(e) {
      // Native server identity may initialize after leaving login; cookie presence is optional. Keep the bounded manual-login wait.
      if (!['login-required','whoami-unavailable'].includes(e.code)) return {ok:false,detail:e.message};
      pendingCode = e.code;
      pendingDetail = e.message;
    }
    await sleep(2000);
  }
  let page = null;
  try {page = await ctx.ev(`({origin:location.origin,path:location.pathname,ready:document.readyState,loginForm:!!document.querySelector('#loginForm'),identityCookiePresent:document.cookie.split(';').some(x=>x.trim().startsWith('session_user_name=')),userInfoPresent:!!document.querySelector('#user_info')})`);} catch { /* 页面正跳转时仅报最后的拒绝原因 */ }
  console.error('[test] 凤凰网等待超时',JSON.stringify({error:pendingCode,page}));
  return {ok:false,detail:pendingCode==='whoami-unavailable' ? pendingDetail + '（whoami-unavailable：等待结束后原生身份仍未返回）' : '凤凰网人工验证码登录未在等待时间内完成'};
}

// 边锋沿用生产请求头取证口径：只读 profile 核验当前身份，不自动填登或建链。
async function testSweetystory(ctx) {
  let authorization = '';
  const observe = event => {
    try {
      const m = JSON.parse(event.data);
      if (m.method !== 'Network.requestWillBeSent') return;
      const req = m.params.request;
      if (new URL(req.url).origin !== 'https://nds.sweetystory.com') return;
      authorization = req.headers.Authorization || req.headers.authorization || authorization;
    } catch {}
  };
  ctx.ws.addEventListener('message', observe);
  try {
    await ctx.send('Network.enable');
    await nav(ctx, CREDS.url);
    if (MODE === 'dry') return { ok: true, detail: '边锋有头登录页已打开（未填值未提交）' };
    console.error('[test] 请在边锋有头窗口完成登录或短信验证，自动核验当前账号…');
    const end = Math.min(LOGIN_DEADLINE, Date.now() + Number(process.env.LT_ASSIST_SEC || 240) * 1000);
    while (Date.now() < end) {
      if (authorization) {
        const token = authorization; authorization = '';
        const response = await ctx.ev(`(async()=>{const r=await fetch('/api/distribution/v1/account/profile',{credentials:'include',headers:{Authorization:${JSON.stringify(token)}}});if(!r.ok)return null;const j=await r.json();return {email:String(j.email||'')};})()`);
        if (response && response.email) {
          if (response.email !== CREDS.user) return { ok: false, detail: '边锋当前登录身份与所填账号不一致' };
          ctx.swAuthorization = token;
          return { ok: true, whoami: response.email, land: await href(ctx), detail: '边锋登录成功，profile身份已核验', swAuthorization: token };
        }
      }
      await sleep(1000);
    }
    return { ok: false, detail: '边锋未在等待时间内完成登录身份核验' };
  } finally { ctx.ws.removeEventListener('message', observe); }
}

async function testYiyue(ctx) {
  if (!CREDS.url) return { ok: false, detail: '宜阅登录入口缺失' };
  await nav(ctx, CREDS.url.replace(/\/$/, '') + '/data');
  await waitLoginRead(() => ctx.ev(`!!document.querySelector('input[placeholder="用户名"]') && !!document.querySelector('input[placeholder="密码"]')`),{timeoutMs:LOGIN_WAIT.formMs,deadline:LOGIN_DEADLINE,code:'login-form-timeout'});
  if (MODE === 'dry') return { ok: true, detail: '宜阅登录表单就绪（未填值未提交）' };
  await ctx.ev(`(() => { const set=(e,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};set(document.querySelector('input[placeholder="用户名"]'),${JSON.stringify(CREDS.user)});set(document.querySelector('input[placeholder="密码"]'),${JSON.stringify(CREDS.pass)});})()`);
  const b = await findLoginBtn(ctx); if (!b) return { ok: false, detail: '宜阅登录按钮未就绪' };
  await ctx.clickAt(b.x,b.y);
  const session = await waitLoginRead(async()=>{try{return await yyReadSession(ctx.ev,{baseUrl:CREDS.url});}catch(error){if(['login-required','whoami-unavailable'].includes(error.code)||/未登录|登录态|缺.*token|未取得/.test(String(error.message)))return false;throw error;}},{timeoutMs:LOGIN_WAIT.authMs,deadline:LOGIN_DEADLINE,code:'login-auth-timeout'});
  return { ok: true, detail: '宜阅测试登录及鉴权身份核验成功', yyIdentity: session.identity, yyOrigin: session.origin };
}
// ── 平台适配器 ────────────────────────────────────────────────────────────────────
// 2026-11-17 作者令①「点众双槽测试登陆成功之后，小程序是固定绑在点众账号昵称名上的直接拿出来即可」：
//   登录成功后在**本 scratch 登录会话内**零写入读绑定列表（复用 dz-run1 DZ_LIST_ACCT=1 单一真源：
//   账号→昵称→小程序=昵称首段「翰墨书城-抖小-超短1355-一分传媒」→「翰墨书城」），按所测账号命中带出。
//   值随 testlogin 回执透传（panel test → jz1 表单直接落小程序，免另点「刷新小程序」去真口旧会话探）。
//   只吐 账号/昵称/小程序 三键（dz-run1 侧已禁吐 password/salt/token）；带出失败不拦登录成功（回执空值前端提示补探）。
async function dzBindOut(ctx) {
  const list = await readDzBindings(ctx.ev);
  if (!list.length) throw new Error('dz-bindout-empty-list');
  const hit = list.find(x => String(x.账号) === String(CREDS.user || '').trim());
  if (!hit) throw new Error('dz-bindout-account-miss');
  return { accts: list, miniapp: String(hit.小程序 || ''), nick: String(hit.昵称 || '') };
}
async function testDianzhong(ctx) {
  if (!CREDS.url) return { ok: false, detail: 'config 缺 startUrl' };
  await nav(ctx, CREDS.url);
  await waitLoginRead(()=>ctx.ev(`!!document.querySelector('input[name=username]')&&!!document.querySelector('input[name=password]')`),{timeoutMs:LOGIN_WAIT.formMs,deadline:LOGIN_DEADLINE,code:'login-form-timeout'});
  if (MODE === 'dry') {
    const f = await ctx.ev(`(() => { const u = document.querySelector('input[name=username]'), p = document.querySelector('input[name=password]'); return { u: !!u, p: !!p }; })()`);
    return f && f.u && f.p ? { ok: true, detail: '登录表单已发现（username/password 框齐；--dry 不填不提交）' } : { ok: false, detail: '登录页没找到 username/password 框（页面形状变了？报我）' };
  }
  if (MANUAL_DZ) {
    console.error('[test] 请在点众中短有头窗口手动完成登录');
  } else {
    const authenticated = await loginDzApi(ctx, {account:CREDS.user,password:CREDS.pass});
    if (!authenticated?.ok) return {ok:false,error:authenticated?.error||'login-rejected',detail:'点众原生登录接口未通过'};
    await nav(ctx, authenticated.url);
  }
  await waitLoginRead(() => ctx.ev("({origin:location.origin,path:location.pathname,ready:document.readyState,password:!!document.querySelector('input[type=password]')})"), {
    timeoutMs: MANUAL_DZ ? LOGIN_WAIT.humanMs : LOGIN_WAIT.authMs, deadline: LOGIN_DEADLINE,
    code: MANUAL_DZ ? 'dz-manual-login-timeout' : 'login-auth-timeout',
    accept: state => !!state && state.origin === 'https://admin.wqxsw.com' && !/login|signin/i.test(state.path) && state.ready === 'complete' && !state.password
  });
  const land = await href(ctx);   // Only the verified platform origin may advance to bindings.
  const bo = MODE !== 'dry' ? await dzBindOut(ctx) : {};
  if (MANUAL_DZ) {
    // The binding list can include other linked accounts. Verify the active header identity.
    if (!bo.nick || bo.accts.filter(row => row.昵称 === bo.nick).length !== 1) {
      return {ok:false,error:'account-mismatch',detail:'点众绑定列表无法唯一核对中短账号昵称'};
    }
    await waitLoginRead(() => ctx.ev(`Array.from(document.querySelectorAll('header a, #header a, .main-header a, .navbar a'))
      .some(link => link.textContent.trim() === ${JSON.stringify(bo.nick)})`),
      {timeoutMs:LOGIN_WAIT.formMs,deadline:LOGIN_DEADLINE,code:'account-mismatch'});
  }
  const owner = await readDzOwner(ctx.ev);   // 2026-11-17 作者令①：登录成功 → 会话内直接带出小程序（昵称绑定）
  return { ok: true, detail: `登录成功（落点 ${land}）${bo.miniapp ? `·小程序 ${bo.miniapp}（昵称 ${bo.nick || '?'}）已带出` : (Array.isArray(bo.accts) && bo.accts.length ? '·绑定列表无该账号行（小程序未带出）' : '')}`, whoami: owner.adminId, ...bo };
}

async function testQimao(ctx, expectedId = '', headed = false) {
  if (!CREDS.url) return { ok: false, detail: 'config 缺 startUrl' };
  await nav(ctx, CREDS.url);
  try {
    const waitForEntry = () => waitLoginRead(() => ctx.ev(`(() => {
      if (location.origin !== 'https://new-media-fx.qimao.com') return null;
      const dashboard = ['/backend/data-statistic/summary-data','/backend/summary-data'].includes(location.pathname);
      const visible = label => [...document.querySelectorAll('input')].some(e => e.placeholder === label && e.getBoundingClientRect().width > 0);
      return {dashboard, u:visible('账号'), p:visible('密码')};
    })()`), {timeoutMs:LOGIN_WAIT.formMs,deadline:LOGIN_DEADLINE,accept:v=>!!(v && (v.dashboard || (v.u && v.p))),code:'login-form-timeout'});
    if ((await waitForEntry()).dashboard) {
      // Only a native ID already bound to this credential record can authorize reuse.
      const identity = await readQmIdentity(ctx).catch(() => null);
      if (expectedId && identity?.accountId === expectedId) {
        return {ok:true,land:await href(ctx),whoami:expectedId,detail:'七猫后台已登录，已核对本档账号身份'};
      }
      if (MODE === 'dry') return {ok:false,error:'identity-verification-failed',detail:'后台会话未与本档身份核实'};
      // On this runner's isolated worker only. A fresh login proves first-time or changed credentials.
      await ctx.ev("if(location.origin==='https://new-media-fx.qimao.com')sessionStorage.clear()");
      await ctx.send('Page.navigate',{url:'about:blank'});
      await ctx.send('Storage.clearDataForOrigin',{origin:'https://new-media-fx.qimao.com',storageTypes:'all'});
      await nav(ctx,CREDS.url);
      if ((await waitForEntry()).dashboard) {
        return {ok:false,error:'identity-verification-failed',detail:'七猫仍返回未核实的后台会话，请核对本档登录身份'};
      }
    }
  } catch (error) {
    if (error.code !== 'login-form-timeout') throw error;
    const qmPage = await waitLoginRead(() => ctx.ev(`(() => {
      const title = document.title || '';
      const url = location;
      const labels = [...document.querySelectorAll('input')].filter(e => e.getBoundingClientRect().width > 0);
      return (${safeQmFormPage.toString()})({
        host: url.protocol === 'chrome-error:' ? 'chrome-error' : url.protocol === 'about:' ? 'about' : url.hostname,
        path: ['/backend/login','/backend/summary-data','/backend/data-statistic/summary-data','/'].includes(url.pathname) ? url.pathname : url.pathname.startsWith('/backend/') ? '/backend/…' : 'other',
        title: /验证/.test(title) ? '验证' : /登录/.test(title) ? '登录' : /七猫/.test(title) ? '七猫' : /无法访问|无法连接|not available/i.test(title) ? '网页错误' : title ? 'other' : '空',
        ready: document.readyState, inputs: labels.map(e => e.placeholder || e.type),
        verificationPrompt: /验证码|安全验证|滑块|人机验证/.test(document.body?.innerText || ''),
        hasIframe: !!document.querySelector('iframe')
      });
    })()`), { timeoutMs: 1800, deadline: LOGIN_DEADLINE }).catch(() => ({host:'unavailable',path:'unavailable'}));
    return {ok:false,error:'login-form-timeout',qmPage:safeQmFormPage(qmPage)};
  }
  if (MODE === 'dry') {
    const f = await ctx.ev(`(() => ({ u: !!([...document.querySelectorAll('input')].find(x => x.placeholder === '账号' && x.getBoundingClientRect().width > 0)), p: !!([...document.querySelectorAll('input')].find(x => x.placeholder === '密码' && x.getBoundingClientRect().width > 0)) }))()`);
    return f && f.u && f.p ? { ok: true, detail: '登录表单已发现（账号/密码 placeholder 框齐；--dry 不填不提交）' } : { ok: false, detail: `登录页没找到 账号/密码 框（inputs=${JSON.stringify(await ctx.ev(`[...document.querySelectorAll('input')].map(x=>x.placeholder).slice(0,8)`))}）` };
  }
  let filled = 0;
  for (let a = 0; a < 15 && !filled; a++) { // qm-env 同款：antd 挂载慢，填表轮询 ≤15s（native setter 生产实证）
    filled = await ctx.ev(`(() => {
      const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
      const vis = sel => [...document.querySelectorAll(sel)].find(x => x.getBoundingClientRect().width > 0);
      const u = vis('input[placeholder=账号]'), p = vis('input[placeholder=密码]');
      if (location.origin !== 'https://new-media-fx.qimao.com' || !u || !p) return 0;
      set(u, ${JSON.stringify(CREDS.user)}); set(p, ${JSON.stringify(CREDS.pass)});
      return 1;
    })()`);
    if (!filled) await sleep(1000);
  }
  if (!filled) return { ok: false, detail: '登录框未找到（页面形状变了？报我）' };
  const btn = await findLoginBtn(ctx);
  if (!btn) return { ok: false, detail: '登录按钮未找到' };
  // Closed categories only: mentioning password is not evidence of a bad password.
  const loginTextReason = (text, promptOnly = false) => {
    const value = String(text || '');
    const human = promptOnly
      ? /(?:请|需要|须)(?:先|完成|输入|填写|进行|通过|重新|正确|校验|验证|一下|一次|[ :：])*?(?:验证码|滑块|人机验证)|(?:验证码|滑块|人机验证)(?:输入|校验|验证|已|不|[ :：])*?(?:错误|失败|过期|失效|未通过)|(?:complete|solve|required|failed|invalid|expired).{0,24}(?:captcha|verification)|(?:captcha|verification).{0,24}(?:required|failed|invalid|expired)/i.test(value)
      : /captcha|验证码|滑块|人机验证/i.test(value);
    if (human) return 'human-verification-required';
    if (/(?:账号|帐号|账户|用户名|用户|密码|口令)(?:或(?:账号|帐号|账户|用户名|用户|密码|口令))?(?:输入)?(?:不正确|错误|有误|不匹配|不存在|无效)|(?:invalid|incorrect|wrong|bad)\s+(?:password|credentials?|username|account)|(?:password|credentials?|username|account)\s+(?:is\s+|are\s+)?(?:invalid|incorrect|wrong|mismatch|not\s+(?:found|exist))|(?:user|account)\s+(?:does\s+not|doesn't)\s+exist/i.test(value)) return 'credentials-rejected';
    return '';
  };
  let nativeRejection='';const loginResponses=new Map(),loginBodyReads=[];
  // Observe only the platform's exact login response; raw bodies and messages never leave this scope.
  const onLoginResponse=event=>{
    let message;try{message=JSON.parse(String(event.data))}catch{return}const params=message.params||{};
    if(message.method==='Network.responseReceived'){
      let url;try{url=new URL(params.response?.url)}catch{return}
      if(url.origin==='https://new-media-fx.qimao.com'&&url.pathname==='/api/account/login')loginResponses.set(params.requestId,Number(params.response.status));
    }
    if(message.method==='Network.loadingFinished'&&loginResponses.has(params.requestId)){
      const status=loginResponses.get(params.requestId);loginResponses.delete(params.requestId);
      const reading=ctx.send('Network.getResponseBody',{requestId:params.requestId}).then(packet=>{
        const raw=packet?.body!==undefined?packet:packet?.result;let body=raw?.body;if(typeof body!=='string')return;if(raw.base64Encoded)body=Buffer.from(body,'base64').toString('utf8');
        let parsed;try{parsed=JSON.parse(body)}catch{return}
        const code=parsed?.code??parsed?.status??parsed?.error_code,text=String(parsed?.message||parsed?.msg||parsed?.error?.message||'');
        const rejected=(status>=400)||(code!==undefined&&code!==null&&String(code)!=='200'&&String(code)!=='0');
        if (rejected) {
          const reason = loginTextReason(text);
          if (headed && (reason === 'human-verification-required' || (!reason && /密码(?:强度)?(?:较弱|过弱|不够强)|弱密码/.test(text)))) return;
          nativeRejection = reason || 'login-rejected';
        }
      }).catch(()=>{});loginBodyReads.push(reading);
    }
  };
  ctx.ws.addEventListener('message',onLoginResponse);
  try {
    await ctx.send('Network.enable');
    await ctx.clickAt(btn.x, btn.y); // Exactly one login submission; polling performs reads only.
    const waitMs = headed ? LOGIN_WAIT.humanMs : LOGIN_WAIT.authMs;
    let left=false;const end=Math.min(LOGIN_DEADLINE,Date.now()+waitMs);
    while(Date.now()<end){await sleep(1000);if(nativeRejection)break;if(!(await onLogin(ctx))){left=true;break;}}
    if(nativeRejection)return {ok:false,error:nativeRejection,detail:'七猫平台拒绝本次登录（'+nativeRejection+'）'};
    const land = left ? String(await href(ctx)) : '';
    const identity = left ? await readQmIdentity(ctx, {expectedId}) : null;
    if (left) return { ok: true, land, whoami: identity.accountId, detail: `登录成功（落点 ${land}）` };
    const loginReason = await ctx.ev(`(() => {
      const classify = ${loginTextReason.toString()};
      const visible = e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const alerts = [...document.querySelectorAll('[role="alert"],.ant-message-notice-content,.ant-form-item-explain-error,.el-message__content')].filter(visible).map(e => e.innerText || '').join(' ');
      return classify(alerts) || classify(document.body?.innerText || '', true) || 'login-auth-timeout';
    })()`).catch(()=>'login-auth-timeout');
    return {ok:false,error:loginReason,detail:'七猫'+(waitMs/1000)+'s内未完成认证（'+loginReason+'）'};
  } finally {ctx.ws.removeEventListener('message',onLoginResponse);loginResponses.clear();await Promise.allSettled(loginBodyReads);}
}

async function testFanqie(ctx) {
  // 实测（2026-11-16 四轮零写入探 runner/tmp/fq-login-where{1..4}）：真登录入口 = /page/home 点「登录 / 注册」
  //   开弹窗（请输入邮箱 + 密码；登录按钮空表单 disabled、勾协议后可点）；/sale/login 被弹去 home、/login 是空路由
  //   → 旧「导航到 /login 再找框」判据作废。填表=真鼠标三击+insertText（React setter 会被洗，fq-login-fill 同通道）。
  const hasPwd = async () => !!(await ctx.ev(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; return [...document.querySelectorAll('input')].some(i => vis(i) && i.type === 'password'); })()`));
  await nav(ctx, 'https://www.changdupingtai.com/page/home?show=true');
  const entry = await waitLoginRead(async () => {
    if (await hasPwd()) return { form: true };
    return ctx.ev(`(() => { const vis = e => { const r=e.getBoundingClientRect();return r.width>0&&r.height>0; };const e=[...document.querySelectorAll('span,div,a,button')].filter(e=>vis(e)&&(e.textContent||'').trim()==='登录 / 注册').pop();if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  }, { timeoutMs: LOGIN_WAIT.formMs, deadline: LOGIN_DEADLINE, code: 'login-entry-timeout' });
  if (!entry.form) await ctx.clickAt(entry.x, entry.y); // Open once; polling never repeats clicks.
  await waitLoginRead(hasPwd, { timeoutMs: LOGIN_WAIT.formMs, deadline: LOGIN_DEADLINE, code: 'login-form-timeout' });
  if (MODE === 'dry') return { ok: true, detail: '登录弹窗已打开（邮箱+密码框齐；--dry 不填不提交）' };
  console.error('[test] 请在番茄有头窗口手动登录，等待认证检查…');
  await waitLoginRead(async () => { try { return await readAuthFingerprint(ctx,'番茄',CREDS.user); } catch (error) { if (/登录态或身份复核未通过|auth-http/.test(String(error.message))) return false; throw error; } }, { timeoutMs: Number(process.env.LT_ASSIST_SEC||240)*1000, deadline: LOGIN_DEADLINE, code: 'login-auth-timeout' });return {ok:true,land:await href(ctx),detail:'番茄人工登录认证通过'};
  return {ok:false,detail:'番茄人工登录等待超时'};

}

async function testHeal(ctx) {
  const key = HEAL[PLAT];
  if(PLAT==='知乎' && MODE!=='dry'){await nav(ctx,ADAPTERS[key].entryUrl({}));console.error('[test] 请在知乎有头窗口手动登录…');for(let n=0;n<Number(process.env.LT_ASSIST_SEC||240)&&Date.now()<LOGIN_DEADLINE;n+=2){await sleep(2000);try{const tabs=await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();const page=tabs.find(p=>p.type==='page'&&String(p.url).includes('ecom.zhihu.com'));if(!page)continue;const live=await cdp(PORT,page.id);try{if(await live.ev(ADAPTERS[key].probeExpr))return {ok:true,land:await href(live),detail:'知乎人工登录认证通过'};}finally{live.ws.close()}}catch{}}return {ok:false,detail:'知乎人工登录等待超时'};}
  if (MODE === 'dry') { // 委托 login-heal 官方 --dry（零写入：含「密码登录」tab 真实点击发现——知乎 signin 默认验证码态、自写探针会假阴性）
    const { spawnSync } = await import('node:child_process');
    const heal = fileURLToPath(new URL('./login-heal.mjs', import.meta.url));
    const r = spawnSync(process.execPath, [heal, String(PORT), key, '--dry'], { encoding: 'utf8', timeout: 90000 });
    const s = String(r.stderr || '') + String(r.stdout || '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    let j = null; try { j = JSON.parse(s.slice(a, b + 1)); } catch { /* 下方兜底报 */ }
    if (!j) return { ok: false, detail: `login-heal --dry 无 JSON 回执（exit=${r.status}）：${s.slice(-200)}` };
    if (j.loggedIn) return { ok: false, detail: `scratch 新档不该已登录（entryUrl=${j.entryUrl}）——报我` };
    return j.formOk ? { ok: true, detail: `登录表单已发现（user=${j.userField || '?'} pass=${j.passField || '?'} btn=${(j.button && j.button.txt) || '?'}；--dry 不填不提交）` }
      : { ok: false, detail: `表单未发现（why=${j.why || '?'}）${j.why === 'no-password-input' && key === 'zhihu' ? '——知乎 signin 默认验证码页签，密码框在「密码登录」页签后（dry 不点页签=预期；真测模式会自动点，实测能填）' : '——页面形状变了？报我'}` };
  }
  // 真测：loginHeal 自管入口/填登/探针（掌阅/知乎 production-proven 2026-11-08）；config 模式不传参=适配器自取 config 账密
  const successDelayMs = AUTO_LOGIN ? 0 : CACHE_WARMUP_MS; // loginHeal 会关闭登录标签，须在关闭前加载缓存
  const h = await loginHeal({ port: PORT, platform: key, successDelayMs, deadline: LOGIN_DEADLINE, ...(MODE === 'form' ? { user: CREDS.user, pass: CREDS.pass } : {}) });
  if (h && h.ok) {await nav(ctx,ADAPTERS[key].afterUrl);return { ok: true, cacheWarmed: successDelayMs > 0, whoami: await readAuthFingerprint(ctx,PLAT,CREDS.user), detail: `登录成功（login-heal: ${h.detail}）` };}
  const d = String((h && h.detail) || '');
  if (AUTO_LOGIN && /(slider|captcha|滑块|验证码|人工过验证)/.test(d)) {
    return { ok: false, detail: `自动登录需要人工验证（${d}）；未打开有头窗口` };
  }
  if (!AUTO_LOGIN && /(slider|captcha|滑块|验证码|人工过验证)/.test(d)) {
    console.error('[test] 请在知乎有头窗口完成人工验证，自动复核中…');
    const end = Math.min(LOGIN_DEADLINE, Date.now() + Number(process.env.LT_ASSIST_SEC || 240) * 1000);
    while (Date.now() < end) {
      await sleep(2000);
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(4000) })).json();
      const tab = tabs.find(x => x.type === 'page' && String(x.url || '').includes('zhihu.com'));
      if (!tab) continue;
      const live = await cdp(PORT, tab.id);
      try { if (await live.ev(ADAPTERS[key].probeExpr)) return { ok: true, detail: '知乎人工验证成功，登录态复核通过' }; }
      finally { live.ws.close(); }
    }
    return { ok: false, detail: '知乎未在等待时间内完成人工验证' };
  }
  return { ok: false, detail: `login-heal 未过（${d || '无返回'}）——密码错/风控？` };
}

// ── 创量/巨量（sysCred）：scratch 口跑既有登录跑手真登测（2026-11-16 sysCred 分体令「分开来探针·同样拉有头」）──
//   复用生产登录跑手本体（cl-keepalive=创量换票复核 / ocean-login=巨量邮箱登录+识别），零手搓登录表单；
//   跑在 scratch 全新 profile 上 → 必然走「真填登」路；值经 env 进子进程（不落日志）。
//   巨量仅认证档必须 exit 0 且返回明确认证契约；非 0 不以成功日志片段豁免。
async function testSysRunner(checkOnly = false) {
  if(PLAT==='巨量'){const ctx=await cdp(PORT);try{if(!checkOnly)await nav(ctx,'https://business.oceanengine.com/ebp/home');console.error('[test] 请在巨量有头窗口手动登录…');for(let n=0;n<Number(process.env.LT_ASSIST_SEC||240)&&Date.now()<LOGIN_DEADLINE;n+=2){try{await readOceanSession(ctx);return {ok:true,detail:'巨量人工登录认证通过'};}catch{}await sleep(2000)}return {ok:false,detail:'巨量人工登录等待超时'};}finally{ctx.ws.close()}}
  const { spawnSync } = await import('node:child_process');
  const env = { ...process.env, ACCOUNT: process.env.ACCOUNT || 'B' };
  let script = '';
  if (PLAT === '创量') {
    script = 'cl-keepalive.mjs';
    env.CL_PORT = String(PORT);
    if (MODE === 'form') { env.MOBGI_USER = CREDS.user; env.MOBGI_PASS = CREDS.pass; }
  } else {
    script = 'ocean-login.mjs';
    env.OCEAN_PORT = String(PORT);
    env.OCEAN_LOGIN_ONLY = '1';
    if (MODE === 'form') { env.OCEAN_USER = CREDS.user; env.OCEAN_PASS = CREDS.pass; }
  }
  // 初登与保留复核共享从启动算起的260s截止，余40s供签发/清理，避免240s+90s撞panel的300s强杀。
  const authDeadline = LOGIN_DEADLINE;
  const budget = Math.floor(authDeadline - Date.now());
  if (budget <= 0) return { ok: false, error: 'login-test-budget-exhausted', detail: `${PLAT}登录测试总等待已到上限，未签发会话` };
  console.error(`[test] ${PLAT} 登录跑手 ${script} @scratch:${PORT}（mode=${MODE}）…`);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./' + script, import.meta.url)), ...(PLAT === '创量' && checkOnly ? ['--check'] : [])], { env, encoding: 'utf8', timeout: Math.min(checkOnly ? 90000 : 240000, budget) });
  if (Date.now() >= authDeadline) return { ok: false, error: 'login-test-budget-exhausted', detail: `${PLAT}登录测试总等待已到上限，未签发会话` };
  const se = String(r.stderr || '') + String(r.stdout || '');
  let auth = null;
  try { auth = JSON.parse(String(r.stdout || '').trim().split('\n').at(-1)); } catch {}
  const logged = !r.error && r.status === 0 && (PLAT === '创量'
    ? auth?.runner === 'cl-keepalive' && auth.ok === true && auth.fresh === true && auth.stage === 'done'
    : auth?.ok === true && auth.mode === 'login-only' && auth.authenticated === true);
  const tail = se.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300);
  return logged
    ? { ok: true, detail: `${PLAT} 登录成功（跑手 exit=0）` }
    : { ok: false, detail: `${PLAT} 登录未过（跑手 exit=${r.status}）：${r.error ? String(r.error.code || r.error.message) + '；' : ''}${tail || '无认证成功契约'}` };
}

// ── 主流程 ────────────────────────────────────────────────────────────────────────
async function testManualCl(ctx) {
  await nav(ctx, 'https://cl.mobgi.com/login');
  try {
    await waitLoginRead(async () => {
      try {
        const authorizedPage = await ctx.ev("location.origin === 'https://cl.mobgi.com' && !location.pathname.includes('/login') && !!localStorage.getItem('login_user')");
        if (!authorizedPage) return false;
        await openClHttp(await captureBrowserState(ctx), CREDS.user);
        return true;
      } catch { return false; }
    }, { timeoutMs: 180000, deadline: LOGIN_DEADLINE, pollMs: 1500, code: 'cl-manual-login-timeout' });
    return { ok:true, cacheWarmed:true, detail:'创量手动登录，账户身份已核验' };
  } catch (error) {
    if (error.message !== 'cl-manual-login-timeout') throw error;
    return { ok:false, error:'cl-manual-login-timeout', detail:'未在窗口内完成本档创量账号的登录核验' };
  }
}

try {
  if (!REUSE) {
    fs.rmSync(PROF, { recursive: true, force: true });          // 新账密=新端口+新 profile
    await chromeCtl.mkdirProfile(SCRATCH);
    PORT ||= await freePort();
  }
  if (START_HEADED && !process.env.DISPLAY) process.env.DISPLAY = ':0'; // 人工及系统登录测试窗口使用 WSLg
  const args = [
    ...(START_HEADED ? [] : ['--headless=new']),
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROF}`,
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900',
    '--disable-dev-shm-usage', '--disable-extensions', '--disable-background-networking',
    '--disable-sync', '--disable-component-update', '--disable-default-apps',
    '--metrics-recording-only', '--no-pings', '--mute-audio',
    // WSLg 有头 GPU 合成不稳（ensure-port 2026-10-23 口径）：软渲染 + 软 WebGL（知乎指纹要 WebGL）
    '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--js-flags=--max-old-space-size=256', '--renderer-process-limit=2',
  ]; // 五平台与巨量/创量有头，其余直接无头
  if (!REUSE) await chromeCtl.launchChrome(PORT, args);
  if (!(await waitReady(PORT))) { await cleanup(true); dieOut(3, { ok: false, error: 'launch-fail', detail: `scratch Chrome 30s 未就绪（port=${PORT}；DISPLAY=${process.env.DISPLAY}）` }); }   // 2026-11-17 令⑩：失败分支补 cleanup，防残留有头 scratch 窗给手登
  const ctx = await cdp(PORT,undefined,REVERIFY_MANUAL ? ({番茄:'www.changdupingtai.com',知乎:'ecom.zhihu.com',边锋:'nds.sweetystory.com',凤凰网:'cp.yc.ifeng.com',巨量:'business.oceanengine.com'}[PLAT]||''):'');
  try {
    if(REUSE&&!REVERIFY_MANUAL){if(!MANAGED_WORKER)throw Error('unmanaged-port-reuse-denied');const pages=await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();ctx.pages=pages;ctx.page=pages.find(p=>p.type==='page');await resetBrowserState(ctx);await ctx.send('Emulation.setDeviceMetricsOverride',{width:1400,height:900,deviceScaleFactor:1,mobile:false});}
    const r = MANUAL_CL ? await testManualCl(ctx) : REVERIFY_MANUAL ? await recheckManual(ctx) : PLAT === '凤凰网' ? await testPhoenix(ctx) : PLAT === '边锋' ? await testSweetystory(ctx) : PLAT === '宜阅' ? await testYiyue(ctx) : PLAT === '点众' ? await testDianzhong(ctx)
      : PLAT === '七猫' ? await testQimao(ctx,process.env.LOGIN_TEST_EXPECTED_ID || '',QM_HEADED_TEST)
        : PLAT === '番茄' ? await testFanqie(ctx)
          : SYS.includes(PLAT) ? await testSysRunner()
            : await testHeal(ctx);
    if (r.ok && !AUTO_LOGIN && !r.cacheWarmed && MODE !== 'dry') {
      console.error('[test] ' + PLAT + '登录成功，有头停留5s加载缓存…');
      await sleep(CACHE_WARMUP_MS);
    }
    // 2026-11-17 作者令「其他平台也改」：仅捕获本次验证会话；禁止继承生产口/旧账号缓存。
    let retainedSession = null;
    if (r.ok && KEEP && MODE !== 'dry' && ['点众', '掌阅', '知乎', '番茄', '边锋'].includes(PLAT)) {
      // Edge login can verify the account before the redirect leaves the login page.
      const target = PLAT === '边锋' ? CREDS.url : HEAL[PLAT] ? ADAPTERS[HEAL[PLAT]].afterUrl : (r.land || await href(ctx));
      retainedSession = await captureRetainedSession(ctx, { platform: PLAT, url: target, expectedAccount: CREDS.user });
    }
    // Preserve only this verified Phoenix session's cookies in memory across the headed-to-headless restart.
    const phoenixCookies = r.ok && KEEP && PLAT === '凤凰网' ? ((await ctx.send('Network.getCookies',{urls:['https://cp.yc.ifeng.com/cp/']})).cookies || []) : null;
    // Keep only this verified Yiyue session's cookies in memory across the restart.
    const yiyueCookies = r.ok && KEEP && PLAT === '宜阅' ? ((await ctx.send('Network.getCookies', { urls: [r.yyOrigin + '/data'] })).cookies || []) : null;
    if (r.ok && KEEP && !MANAGED_WORKER && ['宜阅', '七猫'].includes(PLAT)) {
      // Browser.close flushes localStorage; SIGTERM immediately after login can lose it.
      await ctx.send('Browser.close').catch(() => {});
      if (!(await waitDown(PORT))) throw new Error(PLAT + '测试登录窗口未能正常关闭，拒绝切换会话');
    }
    ctx.ws.close();
    let retained = false, authProof = '', verifiedHost = '';
    let authFingerprint = retainedSession?.fingerprint || ''; 
    let headlessNote = '';
    if (r.ok && KEEP) {
      try {
        const processScopedSession = SYS.includes(PLAT) || !AUTO_LOGIN || MANAGED_WORKER || MANUAL_DZ;
        if (!processScopedSession) {
          const stopped = await chromeCtl.killPort(PORT);
          if (stopped.status === 'alive' || !(await waitDown(PORT))) throw new Error('测试登录会话未能关闭');
          await chromeCtl.launchChrome(PORT, ['--headless=new', ...args.filter(a => !a.startsWith('--headless'))]);
          if (!(await waitReady(PORT))) throw new Error('无头测试会话未就绪');
        }
        const verify = await cdp(PORT, undefined, SYS.includes(PLAT) ? (PLAT === '巨量' ? 'business.oceanengine.com' : 'cl.mobgi.com') : '');
        try {
          await verify.send('Page.enable'); // 恢复脚本依赖 Page 域；启用失败必须清理并拒绝保留。
          if (PLAT === '创量') {
            const checked = await testSysRunner(true); // --check 仅探当前会话与所填账号；不重登、不新开 tab。
            if (!checked.ok) throw new Error('创量原进程认证复核失败：' + checked.detail);
          }
          if (!processScopedSession && ['点众', '掌阅', '知乎', '番茄', '边锋'].includes(PLAT) && MODE !== 'dry') {
            if (!retainedSession) throw new Error(PLAT + '已验证会话未捕获，拒绝保留');
            await restoreRetainedSession(verify, retainedSession);
          }
          if (PLAT === '宜阅' && !processScopedSession) {
            const cookies = (yiyueCookies || []).map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, ...(c.sameSite ? { sameSite: c.sameSite } : {}), ...(c.expires > 0 ? { expires: c.expires } : {}) }));
            if (cookies.length) await verify.send('Network.setCookies', { cookies });
            await nav(verify, r.yyOrigin + '/data');
            await yyReadSession(verify.ev, { baseUrl: r.yyOrigin, expectedIdentity: r.yyIdentity });
          }
          if (PLAT === '凤凰网' && !processScopedSession) {
            const cookies = (phoenixCookies || []).map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path,secure:c.secure,httpOnly:c.httpOnly,...(c.sameSite?{sameSite:c.sameSite}:{}),...(c.expires>0?{expires:c.expires}:{})}));
            if (cookies.length) await verify.send('Network.setCookies',{cookies});
            await nav(verify, 'https://cp.yc.ifeng.com/cp/main/index');
            await fhReadSession(verify.ev,{idAnchor:r.whoami,authOnly:true});
          }
          // ── RCA-2026-11-17 步骤3·七猫无头保留三道闸（QM-RETAIN-GATE-START）：业务URL + 离登录 + renderer 三项全过才 retained=true ──
          if (PLAT === '七猫') {
            const _land = String(r.land || '');                       // 只用登录时实际回读的落点，不猜 URL
            let _lh = ''; try { _lh = new URL(CREDS.url).hostname; } catch { _lh = ''; }
            let _lhost = ''; try { _lhost = _land ? new URL(_land).hostname : ''; } catch { _lhost = ''; }
            const _reg = h => String(h).split('.').slice(-2).join('.');
            if (!/^https?:\/\//i.test(_land) || !_lhost) throw new Error(`登录落点非 http(s) URL（${_land || '空'}），拒绝保留`);
            if (!_lh || _reg(_lhost) !== _reg(_lh)) throw new Error(`登录落点域 ${_lhost || '-'} 非七猫域（登录页 ${_lh || '-'}），拒绝保留`);
            await verify.send('Page.navigate', { url: _land });        // ① 回已验证业务 URL + 有界轮询 ≤15s 落定
            let _h = '', _loaded = false;
            for (let _i = 0; _i < 15; _i++) {
              await sleep(1000);
              try { _h = String(await verify.ev('location.href')); } catch { _h = ''; }
              if (/^https?:\/\//i.test(_h) && !_h.includes('/login') && String(await verify.ev('document.readyState')) !== 'loading') { _loaded = true; break; }
            }
            if (!_loaded || !_h || _h === 'about:blank' || _h.startsWith('chrome:')) throw new Error(`七猫无头导航未落定（${_h || '空'}）`);
            let _actualHost = ''; try { _actualHost = new URL(_h).hostname; } catch {}
            if (!/^https?:\/\//i.test(_h) || _reg(_actualHost) !== _reg(_lh)) throw new Error('七猫无头落点不是已验证业务域');
            if (await onLogin(verify) || await verify.ev(`Array.from(document.querySelectorAll('input')).some(x => x.type === 'password' && x.getBoundingClientRect().width > 0)`)) throw new Error(`七猫无头仍停登录表单（${await href(verify)}）`);   // ② 复核已离开登录表单
            const _alive = await Promise.race([verify.ev('1').then(v => v === 1, () => false), sleep(10000).then(() => false)]); // ③ renderer 响应有界 10s
            if (!_alive) throw new Error('七猫无头 renderer 10s 无响应');
            const nativeIdentity = await readQmIdentity(verify, { expectedId: r.whoami });
            authFingerprint = nativeIdentity.accountId;
          }
          // ── RCA-2026-11-17 步骤3·七猫无头保留三道闸（QM-RETAIN-GATE-END）──
          if (processScopedSession && ['掌阅','知乎','番茄','边锋'].includes(PLAT)) {if(retainedSession?.swAuthorization)verify.swAuthorization=retainedSession.swAuthorization;const actual=await readAuthFingerprint(verify,PLAT,CREDS.user);if(actual!==authFingerprint)throw Error('retained-identity-mismatch');}
          if(processScopedSession&&PLAT==='宜阅')await yyReadSession(verify.ev,{baseUrl:r.yyOrigin,expectedIdentity:r.yyIdentity});
          if(processScopedSession&&PLAT==='凤凰网')await fhReadSession(verify.ev,{idAnchor:r.whoami,authOnly:true});
          if (PLAT === '点众') await readDzOwner(verify.ev, { expectedId: r.whoami });
          verifiedHost = new URL(String(await verify.ev('location.href'))).hostname;
          if (PLAT === '创量' && verifiedHost !== 'cl.mobgi.com') throw new Error('创量原进程业务页已离开认证域');
          if (PLAT === '巨量') { const verified = await readOceanSession(verify); authFingerprint = verified.proof; }
          authProof = await retainedProof(verify);
        } finally {verify.ws.close();}
        retained = true;
      } catch (e) {
        headlessNote = String((e && e.message) || e).slice(0, 160);
      }
    }
    if (!retained) await cleanup(true);
    if (KEEP && r.ok && !retained) { r.ok = false; r.detail = PLAT + (SYS.includes(PLAT) ? '登录会话原进程保留复核未通过，请重新测试登录' : '登录会话无头保留复核未通过，请重新测试登录'); } // 所有平台保留失败均失败，不回吐 port

    out({ ok: !!r.ok, ...(r.qmPage && {qmPage:r.qmPage}), ...(typeof r.error==='string'&&/^[a-z][a-z0-9-]{0,70}$/.test(r.error)?{error:r.error}:{}), ...((r.whoami || r.yyIdentity) ? {whoami:String(r.whoami || r.yyIdentity)} : {}), port: retained ? PORT : undefined, retained, ...(retained ? { sessionVersion: SESSION_VERSION, authProof, authFingerprint, verifiedHost } : {}), form: retained ? (START_HEADED && !QM_HEADED_TEST ? 'headed' : 'headless') : 'closed', detail: [r.detail, headlessNote ? `${PLAT === '创量' ? '原进程' : '无头'}会话保留失败（${headlessNote}），已尝试清理` : ''].filter(Boolean).join('；'), ...(Array.isArray(r.accts) ? { accts: r.accts, miniapp: String(r.miniapp || ''), nick: String(r.nick || '') } : {}) }); // 创量 chuangliang_session 为进程级 cookie，保留原 Chrome 进程；其余平台仍转无头
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    try { ctx.ws.close(); } catch { /* 已断 */ }
    await cleanup(true);
    const error = MANUAL_DZ && ['dz-manual-login-timeout','account-mismatch'].includes(e?.code) ? e.code : 'run-fail';
    dieOut(1, { ok: false, error, detail: String((e && e.message) || e).slice(0, 300) });
  }
} catch (e) {
  await cleanup(true);
  dieOut(3, { ok: false, error: 'env-fail', detail: String((e && e.message) || e).slice(0, 300) });
}
