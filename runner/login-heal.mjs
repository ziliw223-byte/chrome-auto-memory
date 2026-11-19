// runner/login-heal.mjs —— 登录态自愈·自动填登公共模块（2026-11-08 作者令「所有平台无论是拉有头还是无头都自动加上登陆态自愈」）
// 职责=四段式第 3 段「自动填登」（缓存判龄/401 回落/回写缓存三段仍由各跑手自带，本模块不越界）：
//   跑手判登录失效后调本模块 → 在**独立临时 tab**（不动跑手原页与其 fetch 钩子）：导航登录入口 →
//   通用启发式定位账密框（可见 input[type=password] + 同 form 最近文本输入）→ native setter 填登（值禁打印）→
//   点登录（CDP Input 鼠标事件，dz ensureLogin 同款；无按钮回车兜底）→ 轮询平台探针 → 成功归位 afterUrl 关临时 tab。
// 失败口径（尽力自愈，禁硬闯）：config 缺账密 / 无账密框 / 滑块验证码挡路（连现 3 次）/ 超时 → {ok:false}，
//   跑手一律 exit 3 停问人工——与「知乎可能有滑块」「边锋滑块」「九州扫码」等物理边界共存，不绕过登录校验。
// 有头无头同路：全程 CDP 页内 JS + Input 事件，与 ENSURE_FORM=headed/headless 无关（mobgi-login 无头重登已验）。
// 登录态为 profile 级共享（cookie/localStorage）→ 临时 tab 登录成功 = 全 profile 生效，跑手原 tab 直接受益。
//
// 用法：import { loginHeal } from './login-heal.mjs'
//   const h = await loginHeal({ port, platform: 'zhihu' | 'gaia' });        // 凭据/URL/探针按平台适配器自取 config
//   const h = await loginHeal({ port, platform, user, pass, entryUrl, afterUrl, probeExpr });  // 逐项覆盖位
//   → { ok: true, detail: 'logged-in' | 'already-logged-in' } | { ok: false, detail: '…' }
//
// CLI（跑手自测，走本文件本体）：
//   node runner/login-heal.mjs <port> <platform> --dry   零写入档：探登录态 + 发现表单打印将填字段名/登录按钮，不填不点
//   node runner/login-heal.mjs <port> <platform>         完整填登（等价跑手内调用）
import fs from 'node:fs';
import { LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient } from './login-wait.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cfgName } from './account.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── 平台适配器：凭据取数（值禁打印禁落盘）/ 入口 URL / 归位 URL / 登录探针（页内 JS，truthy=已登录）──
export const ADAPTERS = {
  // 知乎知山海（ecom.zhihu.com）：user_info 探针与 zh-api 登录判定同判据（401/302/code 40100/json.error=未登录）
  // 2026-11-08 登录 UI 实测（runner/tmp/zh-login-probe.mjs）：/out-distribution/login 是营销页，
  //   点「立即登录」→ 同 tab 跳 www.zhihu.com/signin?next=…/merchant（知乎统一登录：验证码/密码双模式+网易易盾滑块）；
  //   收敛=直进 signin，probe 用落点判据（留 signin=未登录，弹回 ecom=已登录）。
  zhihu: {
    cfg: () => JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-zhihu.json'), import.meta.url), 'utf8')),
    user: c => (c.accounts || {}).user,
    pass: c => (c.accounts || {}).pass,
    entryUrl: () => 'https://www.zhihu.com/signin?next=https://ecom.zhihu.com/vip-apps/out-distribution/merchant',
    afterUrl: 'https://ecom.zhihu.com/vip-apps/out-distribution/home',
    probeExpr: `!/(signin|\\/login)/i.test(location.href)`,
  },
  // 掌阅 Gaia（gaia.zhangyue.com）：open_api/user 探针与 gaia-run1 apiLoginResolve 同判据（body.agent_id）
  gaia: {
    cfg: () => {
      for (const n of [cfgName('config-gaia.json'), 'config-gaia.json']) {
        try { return JSON.parse(fs.readFileSync(new URL('./' + n, import.meta.url), 'utf8')); } catch {}
      }
      return null;
    },
    user: c => c && c.username,
    pass: c => c && c.password,
    entryUrl: c => (c && c.loginUrl) || 'https://gaia.zhangyue.com/',
    afterUrl: 'https://gaia.zhangyue.com/promotion-config/promotion-link-list',
    probeExpr: `fetch('/gaia/v1/open_api/user',{credentials:'include',headers:{'Content-Type':'application/json','Authorization':'Bearer '+(localStorage.getItem('token')||localStorage.getItem('zyToken')||'')}}).then(async r=>{if(r.status!==200)return false;let j=null;try{j=JSON.parse(await r.text())}catch(e){};return !!(j&&j.body&&j.body.agent_id);}).catch(()=>false)`,
  },
};

// 滑块/验证码挡路探测（可见性粗判；登录成功后 probe 先过，误报无害）——含网易易盾 yidun（知乎 2026-11-08 实测）
const SLIDER_EXPR = `(() => { const sels = ['.nc-container','[id*="captcha" i]','[class*="captcha" i]','[class*="slider" i]','[class*="yidun" i]','iframe[src*="captcha" i]','iframe[src*="verify" i]']; for (const s of sels) { try { for (const e of document.querySelectorAll(s)) { const r = e.getBoundingClientRect(); if (r.width > 40 && r.height > 8) return true; } } catch (e) {} } return false; })()`;

// 「密码登录」模式切换（2026-11-08 知乎 signin 实测：默认验证码模式无密码框，须先点切换）：
//   连续无密码框时尝试真实点击 /密码登录|密码登陆|password/i 文本元素；其他平台无此文案=零动作
const PWD_MODE_EXPR = `(() => {
  try {
    const re = /(密码登录|密码登陆|password\\s*login)/i;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while ((n = w.nextNode())) { if (re.test(n.nodeValue || '')) { let e = n.parentElement; while (e && e.getBoundingClientRect().width < 20) e = e.parentElement; if (e) { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; } } }
  } catch (e) {}
  return null;
})()`;

// 通用账密框发现 + native setter 填登（dz ensureLogin 同款 setter；只回字段名不回值）
const FILL_EXPR = (u, p) => `(() => {
  try {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const pw = [...document.querySelectorAll('input[type=password]')].filter(vis)[0];
    if (!pw) return JSON.stringify({ ok: 0, why: 'no-password-input' });
    const form = pw.closest('form') || document;
    const cands = [...form.querySelectorAll('input,textarea')].filter(i => vis(i) && i !== pw && !['hidden','password','checkbox','radio','submit','button','file','image'].includes(i.type));
    const before = cands.filter(i => (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING));
    const user = before.length ? before[before.length - 1] : cands[0];
    if (!user) return JSON.stringify({ ok: 0, why: 'no-user-input' });
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const doFill = ${p == null ? 'false' : 'true'};   // --dry 只发现不填值
    if (doFill) { set(user, ${JSON.stringify(u)}); set(pw, ${JSON.stringify(p)}); }
    const nm = el => el.name || el.id || el.placeholder || el.getAttribute('aria-label') || '(未命名)';
    return JSON.stringify({ ok: 1, filled: doFill, userField: nm(user), passField: nm(pw) });
  } catch (e) { return JSON.stringify({ ok: 0, why: String(e) }); }
})()`;

// 登录按钮发现：**语义优先**（type=submit / class 含 submit，如知乎 .SignFlow-submitButton），
//   再按文本 [登录|登陆|sign in] 且排除模式切换词（验证码登录/密码登录/扫码/短信…）；
//   2026-11-08 知乎 signin 实测坑：「验证码登录」模式 tab 含「登录」二字排 DOM 靠前，纯文本正则必误中 → 排除词+submit 优先
const BTN_EXPR = `(() => {
  try {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const re = /(登录|登陆|sign\\s*in|log\\s*in)/i;
    const bad = /(验证码|密码登录|密码登陆|扫码|短信|忘记|下载)/;
    const all = [...document.querySelectorAll('button, input[type=submit], a, [role=button], [class*="btn" i], [class*="submit" i]')].filter(vis);
    const pick = lst => lst.find(e => { const t = (e.innerText || e.value || '').trim(); return re.test(t) && !bad.test(t); }) || null;
    const sem = all.filter(e => e.type === 'submit' || /submit/i.test((e.className || '').toString()));
    const hit = pick(sem) || pick(all) || sem[0] || null;
    if (!hit) return null;
    const r = hit.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), txt: (hit.innerText || hit.value || '').trim().slice(0, 12) };
  } catch (e) { return null; }
})()`;

export async function loginHeal(o = {}) {
  const port = +o.port;
  const A = ADAPTERS[o.platform];
  if (!port || !A) return { ok: false, detail: `未知平台或缺端口（platform=${o.platform} port=${o.port}）` };
  let cfg = null;
  try { cfg = A.cfg(); } catch (e) { /* cfg=null → 覆盖位仍可用 */ }
  const user = o.user != null ? o.user : A.user(cfg || {});
  const pass = o.pass != null ? o.pass : A.pass(cfg || {});
  const entryUrl = o.entryUrl || A.entryUrl(cfg || {});
  const afterUrl = o.afterUrl || A.afterUrl;
  const probeExpr = o.probeExpr || A.probeExpr;
  const deadlineAt = Math.min(Number(o.deadline) || Infinity, Date.now() + LOGIN_WAIT.totalMs);
  const successDelayMs = Math.max(0, Number(o.successDelayMs) || 0); // 测试登录可在成功后缓冲，默认不延迟生产自愈
  if (!user || !pass) return { ok: false, detail: 'config 缺账号/密码（禁猜值禁代填）' };

  // ── 1) 独立临时 tab（/json/new PUT→GET 双法，zh-api openZhihuPage 同款）──
  let tab = null;
  for (const method of ['PUT', 'GET']) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(entryUrl)}`, { method });
      if (r.ok) { tab = await r.json(); break; }
    } catch {}
  }
  if (!tab || !tab.webSocketDebuggerUrl) return { ok: false, detail: `端口 ${port} 开临时 tab 失败（Chrome 不在/接口拒）` };

  let ws = null, id = 0; const pend = new Map();
  const send = (m, p = {}) => new Promise((res, rej) => {
    const i = ++id; const to = setTimeout(() => { pend.delete(i); rej(new Error('cdp-timeout:' + m)); }, 20000);
    pend.set(i, v => { clearTimeout(to); v.error ? rej(new Error(v.error.message || 'cdp-error')) : res(v); });
    try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { clearTimeout(to); pend.delete(i); rej(e); }
  });
  const ev = async e => {
    const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error(String(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || 'login-read-failed'));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sleep(150);
    for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(120); }
  };
  const closeTab = async () => { try { await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(tab.id)}`); } catch {} };

  try {
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws-connect-fail')); });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    await send('Page.enable');

    // ── 2) 导航登录入口 + 就绪轮询（最高90s，成功即继续）──
    await send('Page.navigate', { url: entryUrl }).catch(error => { if(!isNavigationTransient(error))throw error; });
    await waitLoginPage({ ev }, { deadline: deadlineAt });
    const read = (expression, until = deadlineAt) => waitLoginRead(() => ev(expression), { timeoutMs: LOGIN_WAIT.pageMs, deadline: until, accept: () => true });
    if (await read(probeExpr)) { if (successDelayMs) await sleep(successDelayMs); await closeTab(); return { ok: true, detail: 'already-logged-in' }; }

    // ── 3) 发现表单（最高60s只读轮询）→ 密码模式切换（如需）→ 填登 ──
    const discover = async () => {
      const raw = await ev(FILL_EXPR(null, null));
      let form; try { form = JSON.parse(String(raw || '{}')); } catch { throw new Error('login-form-read-failed'); }
      if (form?.ok) return { form };
      if (form?.why && form.why !== 'no-password-input') throw new Error('login-form-unavailable');
      const pointRaw = await ev(`(() => { try { return JSON.stringify(${PWD_MODE_EXPR}); } catch (e) { return 'null'; } })()`);
      let point; try { point = JSON.parse(String(pointRaw)); } catch {}
      return point?.x != null ? { point } : false;
    };
    const discovered = await waitLoginRead(discover, { timeoutMs: LOGIN_WAIT.formMs, deadline: deadlineAt, code: 'login-form-timeout' });
    if (discovered.point) {
      await clickAt(discovered.point.x, discovered.point.y); // Switch password mode once, outside all read retries.
      await waitLoginRead(async () => { const form=JSON.parse(String(await ev(FILL_EXPR(null,null))||'{}'));return form.ok?form:false; }, { timeoutMs: LOGIN_WAIT.formMs, deadline: deadlineAt, code: 'login-form-timeout' });
    }
    const filled = JSON.parse(String(await ev(FILL_EXPR(user, pass)) || '{}')); // Fill exactly once after read-only discovery.
    if (!filled.ok) return { ok: false, detail: 'login-form-unavailable' };
    console.error(`[login-heal] 已填账密（值不显）：userField=${filled.userField} passField=${filled.passField}`);

    // ── 4) 点登录（Input 鼠标事件；无按钮→密码框回车兜底）──
    const btn = await read(`(() => { try { return JSON.stringify(${BTN_EXPR}); } catch (e) { return 'null'; } })()`).then(s => { try { return JSON.parse(String(s)); } catch { return null; } });
    if (btn && btn.x != null) {
      console.error(`[login-heal] 点登录按钮「${btn.txt}」@${btn.x},${btn.y}`);
      await clickAt(btn.x, btn.y);
    } else {
      const focused = await ev(`(() => { const pw = [...document.querySelectorAll('input[type=password]')].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled && !e.readOnly; }); if (!pw) return false; pw.focus(); return document.activeElement === pw; })()`);
      if (!focused) return { ok: false, detail: 'login-submit-unavailable：未发现登录按钮，密码框无法聚焦；未提交登录' };
      console.error('[login-heal] 未找到登录按钮 → 已聚焦密码框，回车兜底');
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 13, key: 'Enter', code: 'Enter' }).catch(() => {});
      await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, key: 'Enter', code: 'Enter' }).catch(() => {});
    }

    // ── 5) 轮询探针（≤60s）：登录成功 → 归位 afterUrl 关 tab；滑块/验证码连现 3 次 → 停问（禁硬闯）──
    const deadline = Math.min(deadlineAt, Date.now() + LOGIN_WAIT.authMs);
    let sliderStrikes = 0;
    while (Date.now() < deadline) {
      await sleep(1000);
      if (await read(probeExpr, deadline)) {
        if (successDelayMs) await sleep(successDelayMs); // 先等会话落稳，再导航/关闭登录页
        await send('Page.navigate', { url: afterUrl }).catch(() => {});
        await closeTab();
        return { ok: true, detail: 'logged-in' };
      }
      if (await read(SLIDER_EXPR, deadline)) { if (++sliderStrikes >= 3) { console.error('[login-heal] 滑块/验证码挡路 → 停问（禁硬闯）'); return { ok: false, detail: 'slider/captcha 挡路（留临时 tab 现场，需人工过验证）' }; } }
    }
    return { ok: false, detail: '填登后 60s 探针仍未过（账密错/验证变体/网络），留临时 tab 现场' };
  } catch (e) {
    return { ok: false, detail: 'CDP 异常: ' + String(e && e.message || e).slice(0, 120) };
  } finally {
    try { if (ws) ws.close(); } catch {}
  }
}

// ── CLI（跑手自测走本文件本体；--dry 零写入：只探登录态+发现表单，不填不点）──
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [portS, platform, ...rest] = process.argv.slice(2);
  const dry = rest.includes('--dry');
  const port = +portS;
  if (!port || !ADAPTERS[platform]) { console.error('用法: node runner/login-heal.mjs <port> <zhihu|gaia> [--dry]'); process.exit(2); }
  if (dry) {
    const A = ADAPTERS[platform];
    let cfg = null; try { cfg = A.cfg(); } catch {}
    const entryUrl = A.entryUrl(cfg || {});
    const r = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(entryUrl)}`, { method: 'PUT' }).catch(() => null);
    if (!r || !r.ok) { console.error(JSON.stringify({ dry: true, ok: false, detail: '开临时 tab 失败' })); process.exit(1); }
    const tab = await r.json();
    await sleep(3500);
    let ws = null, id = 0; const pend = new Map();
    try {
      ws = new WebSocket(tab.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
      ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
      const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; const to = setTimeout(() => rej(new Error('cdp-timeout')), 20000); pend.set(i, v => { clearTimeout(to); res(v); }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
      const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
      await send('Page.enable');
      const logged = !!(await ev(A.probeExpr));
      const form = JSON.parse(String(await ev(FILL_EXPR(null, null)) || '{}'));
      let btn = null; try { btn = JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${BTN_EXPR}); } catch (e) { return 'null'; } })()`))); } catch {}
      console.error(JSON.stringify({ dry: true, platform, port, entryUrl, loggedIn: logged, formOk: !!form.ok, userField: form.userField || null, passField: form.passField || null, why: form.why || null, button: btn ? btn.txt : null }, null, 1));
    } finally {
      try { if (ws) ws.close(); } catch {}
      try { await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(tab.id)}`); } catch {}
    }
    process.exit(0);
  }
  // 2026-11-17 令⑪（真口接管登录）：L1_LOGIN_ACCOUNT/L1_LOGIN_PASSWORD 注入位（探针前置登录段用，值不入日志）
  const ovU = String(process.env.L1_LOGIN_ACCOUNT || '').trim();
  const ovP = String(process.env.L1_LOGIN_PASSWORD || '');
  const h = await loginHeal({ port, platform, ...(ovU && ovP ? { user: ovU, pass: ovP } : {}) });
  console.error(JSON.stringify(h));
  process.exit(h.ok ? 0 : 1);
}
