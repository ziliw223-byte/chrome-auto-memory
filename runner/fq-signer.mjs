// runner/fq-signer.mjs —— 番茄 a_bogus 本地签名器（node vm 沙箱跑 bdms.js，零浏览器）
// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-09 2a 立项落成（RE 全图=memories/番茄平台.md；POC=runner/tmp/fq-signer-poc.mjs 实测 code=0）：
//   bdms.js v1.0.1.20（字节 mssdk 签名器，自定义字节码 VM）在 node 沙箱里注入 DOM 桩后照常工作，
//   其 fetch/XHR 钩子对 ^/novelsale 请求生成 a_bogus 追加到 query —— 服务端校验通过（实测 code=0 rows=10）。
//   **msToken 对本平台接口非必需**（a_bogus-only 实测通过；msToken 是 SDK 顺手换的，沙箱里换不到也不影响）。
//   init 配置=页面内联公开静态值：aid=4842, pageId=34653, include=["^/novelsale"],
//   exclude=["^/novelsale/openapi","^/novelsale/open_api_proxy/post_transfer"]（fq-login.html 实证）。
// ⚠️ SDK 升级会换签名器：bdms 版本钉死（assets/bdms-1.0.1.20.js），签名失效（空响应/4000）先查版本与站上
//   `.../web/stable/<ver>/bdms.js` 是否已升（sdk-glue.js 里 bdmsVersion 真源），升级=换 assets 里的 bundle 重验。
// 纪律：本模块零网络写入（mssdk token 请求可选转发、失败静默）；捕获值不打印。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BDMS_PATH = process.env.FQ_BDMS || path.join(HERE, 'assets', 'bdms-1.0.1.20.js');
export const UA_DEFAULT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 与页面内联一致（公开静态配置）
const INIT_CFGS = [
  { aid: 4842, paths: { include: ['^/novelsale'], exclude: ['^/novelsale/openapi', '^/novelsale/open_api_proxy/post_transfer'] }, pageId: 34653 },
  { aid: 4842, enablePathList: ['^/novelsale'], pageId: 1 },
];

export function createSigner(opts = {}) {
  const ua = opts.ua || UA_DEFAULT;
  const base = opts.base || 'https://www.changdupingtai.com';
  const CAPTURED = [];
  const noop = () => {};

  class XMLHttpRequest {
    constructor() { this.withCredentials = false; this._h = {}; this.readyState = 0; this.status = 0; this.responseText = ''; }
    open(m, u) { this._m = m; this._u = u; }
    setRequestHeader(k, v) { this._h[k] = v; }
    addEventListener(t, f) { this['on' + t] = f; }
    getResponseHeader() { return null; }
    getAllResponseHeaders() { return ''; }
    abort() {}
    send(body) {
      const u = String(this._u || '');
      if (/changdupingtai\.com\/novelsale\//.test(u)) {
        CAPTURED.push({ via: 'xhr', url: u, method: this._m || 'GET', headers: { ...this._h }, body: body == null ? null : String(body) });
        this.status = 0; this.onerror && this.onerror(new Error('captured')); return;
      }
      fetch(u, { method: this._m || 'GET', headers: this._h, body: body == null ? undefined : body, redirect: 'manual' }).then(async r => {
        this.status = r.status; this.responseText = await r.text();
        this.getResponseHeader = k => r.headers.get(k);
        this.onload && this.onload();
      }).catch(e => { this.onerror && this.onerror(e); }); // mssdk token 转发，失败静默
    }
  }
  async function fetchStub(input, init) {
    const url = String(typeof input === 'string' ? input : (input && input.url) || '');
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const headers = Object.assign({}, (init && init.headers) || (input && input.headers) || {});
    const body = (init && init.body) != null ? String(init.body) : null;
    if (/changdupingtai\.com\/novelsale\//.test(url)) {
      CAPTURED.push({ via: 'fetch', url, method, headers, body });
      return { ok: false, status: 0, text: async () => '', json: async () => ({}), headers: { get: () => null }, clone() { return this; } };
    }
    try {
      const r = await fetch(url, { method, headers, body: body ?? undefined, redirect: 'manual' });
      const text = await r.text();
      return { ok: r.ok, status: r.status, text: async () => text, json: async () => JSON.parse(text), headers: { get: k => r.headers.get(k) }, clone() { return this; } };
    } catch {
      return { ok: false, status: 0, text: async () => '', json: async () => ({}), headers: { get: () => null }, clone() { return this; } };
    }
  }

  const storage = new Map();
  const sandbox = {
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    atob: s => Buffer.from(s, 'base64').toString('binary'), btoa: s => Buffer.from(s, 'binary').toString('base64'),
    URL, URLSearchParams, TextDecoder, TextEncoder, Uint8Array, Uint16Array, Uint32Array, Int8Array, ArrayBuffer, DataView, Map, Set, WeakMap, WeakSet, Promise, Symbol, Proxy, Reflect, JSON, Math, Date, RegExp, Error, TypeError, RangeError, encodeURIComponent, decodeURIComponent, encodeURI, decodeURI, isNaN, parseInt, parseFloat, Infinity, NaN, undefined,
    AbortController, AbortSignal,
    Event: class Event { constructor(t) { this.type = t; } },
    EventTarget: class EventTarget { addEventListener = noop; removeEventListener = noop; dispatchEvent = noop; },
    Image: class Image { constructor() { this.src = ''; this.onload = null; this.onerror = null; } },
    performance: { now: () => Date.now(), timeOrigin: Date.now() },
    requestAnimationFrame: cb => setTimeout(() => cb(Date.now()), 16),
    cancelAnimationFrame: clearTimeout,
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24 },
    localStorage: { getItem: k => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k), clear: () => storage.clear() },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop, clear: noop },
    navigator: { userAgent: ua, language: 'zh-CN', languages: ['zh-CN'], platform: 'Win32', sendBeacon: () => true, webdriver: false, hardwareConcurrency: 8, deviceMemory: 8, maxTouchPoints: 0, cookieEnabled: true, appName: 'Netscape', appVersion: ua, vendor: 'Google Inc.' },
    location: { href: `${base}/sale/monitor/center`, pathname: '/sale/monitor/center', protocol: 'https:', host: 'www.changdupingtai.com', hostname: 'www.changdupingtai.com', origin: base, search: '', hash: '', toString() { return this.href; } },
    document: {
      visibilityState: 'visible', hidden: false, referrer: '', cookie: '',
      addEventListener: noop, removeEventListener: noop, dispatchEvent: noop,
      createElement: () => ({ style: {}, setAttribute: noop, getAttribute: () => null, appendChild: noop, remove: noop, addEventListener: noop, getContext: () => null, toDataURL: () => 'data:,' }),
      createTextNode: () => ({}), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], head: { appendChild: noop }, body: { appendChild: noop },
      currentScript: null, documentElement: { style: {} },
    },
    XMLHttpRequest, FormData: class FormData { constructor() { this._e = []; } append(k, v) { this._e.push([k, v]); } },
    Headers: class Headers { constructor(h) { this._h = Object.assign({}, h || {}); } get(k) { return this._h[k] ?? this._h[String(k).toLowerCase()] ?? null; } has(k) { return k in this._h; } forEach(f) { for (const [k, v] of Object.entries(this._h)) f(v, k); } },
    fetch: fetchStub,
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.top = sandbox; sandbox.parent = sandbox;
  const ctx = vm.createContext(sandbox);

  let loaded = false, inited = false, initNote = '';
  const ensure = () => {
    if (loaded) return;
    const src = fs.readFileSync(BDMS_PATH, 'utf8');
    vm.runInContext(src, ctx, { filename: 'bdms.js', timeout: 30000 });
    loaded = true;
  };
  const init = () => {
    if (inited) return;
    ensure();
    for (const cfg of INIT_CFGS) {
      try {
        const r = vm.runInContext(`(function(){ try { window.bdms.init(${JSON.stringify(cfg)}); return 'ok'; } catch (e) { return 'ERR:' + e.message; } })()`, ctx);
        if (r === 'ok') { inited = true; initNote = `aid=${cfg.aid}`; return; }
        initNote = r;
      } catch (e) { initNote = 'EXC:' + e.message; }
    }
    // init 全失败不致命：实测钩子装载即签名（POC 变体1 init 失败仍出有效签名）
  };

  // sign(urlPath, method, body, extraHeaders) → {url, method, headers, body}（已带 a_bogus 的完整请求素材）
  async function sign(urlPath, method = 'GET', body = null, extraHeaders = {}) {
    init();
    for (let attempt = 0; attempt < 3; attempt++) {
      CAPTURED.length = 0;
      const initObj = { method: String(method).toUpperCase(), credentials: 'include', headers: { accept: 'application/json, text/plain, */*', ...extraHeaders } };
      if (body != null) { initObj.headers['Content-Type'] = 'application/json'; initObj.body = body; }
      try { vm.runInContext(`fetch(${JSON.stringify(urlPath)}, ${JSON.stringify(initObj)}).then(()=>{}).catch(()=>{})`, ctx); } catch {}
      for (let w = 0; w < 40 && !CAPTURED.length; w++) await sleep(150);
      if (!CAPTURED.length) continue;
      const c = CAPTURED[CAPTURED.length - 1];
      if (/a_bogus=/.test(c.url) || attempt === 2) return c;
      await sleep(500); // 钩子竞态重触发
    }
    return null;
  }

  return { sign, init, get note() { return initNote; }, get loaded() { return loaded; } };
}
