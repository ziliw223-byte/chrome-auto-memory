// runner/l8-fetch.mjs —— L8 起量素材数据抓取（2026-11-18 作者令「开始执行」）
//
// 只读采集：CDP 连 9240（.central-profile）→ 页内 fetch 回放 GET /admin/DpAdvMaterialCostNew
//   （不带日期参数＝平台默认「当天」，2026-11-18 P0 实测：默认 vs 昨天数值确实不同）→ 全量翻页
//   → 按表头名取列（禁固定下标）→ 判据 → 原子落盘 runner/tmp/l8-state.json
//
// 判据（作者 2026-11-18 定稿）：
//   起量素材 = 转化数(计费时间) >= minConv(2) 且 转化成本(计费时间) < 该行档位客单价
//   档位 = 「剧集」列名最后一段（如 净身出户协议生效-凤凰网-抖小 → 抖小），客单价查 runner/l8-price.json
//   未配置档位 → 不判，单列 unpriced（禁猜价）
//
// 退出码：0 成功 / 1 无 central 页面 / 2 页面状态异常 / 3 登录失败（停问）/ 4 表头结构变更（停问，禁自动重试）/ 5 全量 0 行
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', 'config-central.json'), 'utf8')); // 凭据：只在内存用，禁打印禁落盘
const PORT = +(process.env.CENTRAL_PORT || CFG.port || 9240);
const TARGET = '/admin/DpAdvMaterialCostNew';
const STATE = path.join(ROOT, 'runner', 'tmp', 'l8-state.json');
const PRICE = JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', 'l8-price.json'), 'utf8'));
const MAX_PAGE = +(process.env.L8_MAX_PAGE || 120); // 2026-11-19 作者令「调大到120」（原 60；2026-11-18 实测顶到 60 页上限 rows=6000 疑截尾）

const HEADERS = ['剧集', '素材id', '素材类型', '素材名称', '总绑定计划数', '今日绑定计划数', '消耗',
  '转化数(计费时间)', '转化成本(计费时间)', '时速', '激活数', '激活成本', '编辑', '剪辑', '剪辑分组'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
const fail = (code, msg) => { const e = new Error(msg); e.code = code; return e; };

// 档位尾段：取「剧集」名最后一段；按价格表键（长的先匹配）判归属
const priceKeys = Object.keys(PRICE.price).sort((a, b) => b.length - a.length);
const tierOf = name => {
  for (const k of priceKeys) if (name.endsWith('-' + k)) return k;
  const i = String(name).lastIndexOf('-');
  return i >= 0 ? name.slice(i + 1) : String(name); // 未命中 → 返回尾段本身（unpriced 用）
};

const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : null; };

let ws, id = 0; const pend = new Map();

async function connect() {
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  const t = pages.find(p => p.url.includes('central.server68.cn')) || pages.find(p => p.url.includes('server68.cn'));
  if (!t) throw fail(1, `[${PORT}] 无 central 页面（先跑 runner/ensure-port.mjs ${PORT}）`);
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw fail(2, '页面求值异常: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
};

async function ensureLogin() {
  const st = J(await ev(`JSON.stringify({href:location.href, un:!!document.querySelector('input[name="username"]'), pw:!!document.querySelector('input[name="password"]')})`));
  if (!st) throw fail(2, '页面状态读取失败');
  if (!(st.un && st.pw)) return 'already'; // 已有登录态
  const filled = await ev(`(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const un = document.querySelector('input[name="username"]'), pw = document.querySelector('input[name="password"]');
    if (!un || !pw) return 0;
    set(un, ${JSON.stringify(CFG.username)}); set(pw, ${JSON.stringify(CFG.password)});
    return (un.value.length > 0 && pw.value.length > 0) ? 1 : 0;
  })()`);
  if (filled !== 1) throw fail(2, '登录表单填值失败');
  await ev(`(() => { const b = document.querySelector('form button[type=submit], form .btn-primary, button.btn-block'); if (b) b.click(); else document.querySelector('form').submit(); return 1; })()`);
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    const s = J(await ev(`JSON.stringify({href:location.href, pw:!!document.querySelector('input[name="password"]')})`));
    if (s && !s.pw && /central\.server68\.cn/.test(s.href) && !/\/login/.test(s.href)) return 'relogin';
  }
  throw fail(3, '登录未成功（需人工处理，停问）');
}

// 全量翻页采集（页内 fetch，同源带 cookie；返回扁平行数组）
async function grabAll() {
  const raw = await ev(`(async () => {
    const out = []; let headers = null; let pages = 0;
    for (let p = 1; p <= ${MAX_PAGE}; p++) {
      const q = p === 1 ? '' : ('?page=' + p);
      const r = await fetch(${JSON.stringify(TARGET)} + q, { credentials: 'include' });
      if (r.status !== 200) return JSON.stringify({ error: 'http ' + r.status, pages });
      const html = await r.text();
      if (/input\\[name=["']password["']\\]/.test(html) || /\\/admin\\/login/.test(html)) return JSON.stringify({ error: 'login-required', pages });
      const d = new DOMParser().parseFromString(html, 'text/html');
      const th = [...d.querySelectorAll('table thead th')].map(x => (x.innerText || '').replace(/\\s+/g, ' ').trim()).filter(Boolean);
      if (!headers) headers = th;
      else if (th.join('|') !== headers.join('|')) return JSON.stringify({ error: 'header-mismatch', headers, th, pages });
      const rows = [...d.querySelectorAll('table tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => (td.innerText || '').replace(/\\s+/g, ' ').trim()));
      pages++;
      if (!rows.length) break;
      out.push(...rows);
      if (rows.length < 100) break;
    }
    return JSON.stringify({ headers, rows: out, pages });
  })()`);
  const r = J(raw);
  if (!r) throw fail(2, '采集结果解析失败');
  if (r.error === 'login-required') throw fail(3, '会话失效（登录页）');
  if (r.error === 'header-mismatch') throw fail(4, `表头结构变更: ${JSON.stringify(r.th)}`);
  if (r.error) throw fail(2, '采集失败: ' + r.error);
  if (!r.headers || !r.rows) throw fail(2, '采集结果缺字段');
  if (JSON.stringify(r.headers) !== JSON.stringify(HEADERS)) throw fail(4, `表头与契约不符: ${JSON.stringify(r.headers)}`);
  return r;
}

export async function runOnce() {
  await connect();
  const login = await ensureLogin();
  const { headers, rows, pages } = await grabAll();
  if (!rows.length) throw fail(5, '全量 0 行（列表空/筛选异常）');
  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
  const minConv = PRICE.minConv ?? 2;
  const hits = [], unpriced = [];
  let noCost = 0, convGe2 = 0, unpricedRows = 0;
  for (const rd of rows) {
    const get = h => rd[idx[h]];
    const series = get('剧集') || '';
    const tier = tierOf(series);
    const price = PRICE.price[tier];
    const conv = num(get('转化数(计费时间)'));
    const cost = num(get('转化成本(计费时间)'));
    const base = {
      剧集: series, 档位: tier, 客单价: price ?? null,
      素材id: get('素材id'), 素材类型: get('素材类型'), 素材名称: get('素材名称'),
      总绑定计划数: get('总绑定计划数'), 今日绑定计划数: get('今日绑定计划数'),
      消耗: get('消耗'), 转化数: conv, 转化成本: cost,
      时速: get('时速'), 激活数: get('激活数'), 激活成本: get('激活成本'),
      编辑: get('编辑'), 剪辑: get('剪辑'), 剪辑分组: get('剪辑分组'),
    };
    if (cost == null) noCost++;
    if (conv != null && conv >= minConv) {
      convGe2++;
      if (price == null) { unpricedRows++; unpriced.push(base); }
      else if (cost != null && cost < price) hits.push(base);
    } else if (price == null) unpricedRows++;
  }
  hits.sort((a, b) => (num(b.消耗) ?? 0) - (num(a.消耗) ?? 0)); // 起量优先＝消耗大
  unpriced.sort((a, b) => (num(b.消耗) ?? 0) - (num(a.消耗) ?? 0));
  const now = new Date();
  const state = {
    ok: true, ts: now.toISOString(),
    date: now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }),
    src: 'central.server68.cn' + TARGET, port: PORT,
    pages, totalRows: rows.length, minConv, priceMap: PRICE.price,
    hits, unpriced,
    stats: { hits: hits.length, unpricedRows, noCost, convGe2 },
    alert: null,
  };
  const tmp = STATE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, STATE);
  if (ws) try { ws.close(); } catch {}
  return state;
}

// CLI：直接跑一轮；异常按退出码呈报（禁改参重试）
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const s = await runOnce();
    console.log(JSON.stringify({ ok: true, date: s.date, pages: s.pages, totalRows: s.totalRows, hits: s.stats.hits, unpriced: s.stats.unpricedRows, state: STATE }));
    process.exit(0);
  } catch (e) {
    console.error(`L8 采集失败 exit=${e.code || 1}: ${e.message}`);
    try { // 登录/页面类失败也留痕到 state，供面板展示
      const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
      const next = { ...prev, ok: false, ts: new Date().toISOString(), alert: `exit=${e.code || 1} ${e.message}` };
      fs.writeFileSync(STATE + '.tmp', JSON.stringify(next, null, 1));
      fs.renameSync(STATE + '.tmp', STATE);
    } catch {}
    process.exit(e.code || 1);
  }
}
