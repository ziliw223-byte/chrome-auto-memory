#!/usr/bin/env node
// ttclip-autologin.mjs —— ttclip 登录自愈（作者 2026-11-13 令：「这个平台没有任何滑块和验证完全可以做自愈登录」）
//
// 用法（跑手内）：检测到 #/login 或会话探活 code≠200 → await ensureTtclipLogin(PORT)
//   true  = 已登录 / 自愈成功（调用方继续原流程）
//   false = 自愈失败（调用方按原口径 die(3) 呈报人工）
//
// 凭据：config-tt.json accounts.user/pass —— 模块内 readFileSync 读取、**永不打印、永不落日志**；
//       CDP evaluate 的 expression 在运行时拼装（值不经过调用方上下文）。
// 实现：CDP Runtime.evaluate 原生 setter 填表（React 受控兼容）+ 按钮点击 + 轮询 URL 离开 /login。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

function loadAccounts() {
  const cfg = JSON.parse(readFileSync(join(HERE, 'config-tt.json'), 'utf8'));
  const u = cfg?.accounts?.user, p = cfg?.accounts?.pass;
  if (!u || !p) throw new Error('config-tt.json 缺 accounts.user/pass');
  return { u, p };
}

// 填表+提交+等离开 login 的页内 JS（USER/PASS 运行时注入；返回 'ok'|'no-form'|'no-btn'|'still-login'）
function loginJs(user, pass) {
  const u = JSON.stringify(user), p = JSON.stringify(pass);
  return `(async () => {
  const inputs = [...document.querySelectorAll('input')];
  const user = inputs.find(i => (i.type === 'text' || i.type === 'tel' || !i.type) && !/password/i.test(i.type)) || inputs.find(i => i.type !== 'password');
  const pass = inputs.find(i => i.type === 'password');
  if (!user || !pass) return 'no-form';
  const set = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    if (setter) setter.call(el, v); else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  set(user, ${u}); set(pass, ${p});
  await new Promise(r => setTimeout(r, 300));
  const btn = [...document.querySelectorAll('button')].find(b => /登录|登\\s*录|sign\\s*in/i.test(b.textContent || '')) ||
              document.querySelector('button[type="submit"]') || document.querySelector('input[type="submit"]');
  if (!btn) return 'no-btn';
  btn.click();
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 250));
    if (!location.href.includes('/login')) return 'ok';
  }
  return 'still-login';
})()`;
}

async function cdpEvaluate(port, tab, expression, timeoutMs = 20000) {
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } } catch {} };
  const send = (m, params = {}) => new Promise(r => {
    const i = ++id; pend.set(i, r);
    setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, timeoutMs);
    ws.send(JSON.stringify({ id: i, method: m, params }));
  });
  try {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r?.result?.result?.value;
  } finally { try { ws.close(); } catch {} }
}

/**
 * 确保 ttclip 登录态。
 * @param {number} port CDP 端口（如 9231）
 * @param {(…args:any[])=>void} [log] 日志回调（只打状态与结果，绝不打凭据）
 * @returns {Promise<{ok:boolean, action:'already'|'healed'|'fail', why?:string}>}
 */
export async function ensureTtclipLogin(port, log = () => {}) {
  let pages;
  try { pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(8000) })).json(); }
  catch (e) { return { ok: false, action: 'fail', why: `CDP /json 不可达: ${String(e.message || e)}` }; }
  const tab = (Array.isArray(pages) ? pages : []).find(x => x.type === 'page' && (x.url || '').includes('ttclip.onefun.cc'))
           || (Array.isArray(pages) ? pages : []).find(x => x.type === 'page');
  if (!tab) return { ok: false, action: 'fail', why: `${port} 无 ttclip 页面` };
  if (!(tab.url || '').includes('/login')) return { ok: true, action: 'already' };

  let acc;
  try { acc = loadAccounts(); }
  catch (e) { return { ok: false, action: 'fail', why: `凭据读取失败: ${String(e.message || e)}` }; }

  log(`[ttclip-autologin] 检测到 #/login → 自愈填表（端口 ${port}）`);
  let res;
  try { res = await cdpEvaluate(port, tab, loginJs(acc.u, acc.p)); }
  catch (e) { return { ok: false, action: 'fail', why: `CDP 执行失败: ${String(e.message || e)}` }; }
  // 复核（以页面实际 URL 为准）
  try {
    const pages2 = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(8000) })).json();
    const tab2 = (pages2 || []).find(x => x.type === 'page' && (x.url || '').includes('ttclip.onefun.cc')) || tab;
    if (res === 'ok' && !(tab2.url || '').includes('/login')) {
      log('[ttclip-autologin] 自愈成功（已离开 /login）');
      return { ok: true, action: 'healed' };
    }
    return { ok: false, action: 'fail', why: `页内返回=${res} 复核URL=${String(tab2.url || '').slice(0, 80)}` };
  } catch (e) {
    return { ok: false, action: 'fail', why: `复核失败: ${String(e.message || e)}` };
  }
}

// CLI 冒烟：node ttclip-autologin.mjs <port>（只读探测当前态；不主动登录——登录只在跑手判定失效时触发）
if (process.argv[1] && process.argv[1].endsWith('ttclip-autologin.mjs')) {
  const port = Number(process.argv[2] || 9231);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const tab = (pages || []).find(x => x.type === 'page' && (x.url || '').includes('ttclip'));
  console.log(JSON.stringify({ port, url: tab ? tab.url : null, hasLogin: tab ? String(tab.url).includes('/login') : null }));
}
