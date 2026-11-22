// runner/l8-fetch.mjs —— L8 起量素材数据抓取（2026-11-18 作者令「开始执行」）
//
// 只读采集：CDP 连 9240（.central-profile）→ 页内 fetch 回放 GET /admin/DpAdvMaterialCostNewData?dadui=3
//   （不带日期参数＝平台默认「当天」）→ 按模式采集全量统计或在平台侧按最高档位的转化成本上限预筛
//   → 按表头名取列（禁固定下标）→ 判据 → 原子落盘 runner/tmp/l8-state.json
//
// 判据（作者 2026-11-18 定稿）：
//   起量素材 = 转化数(计费时间) >= minConv(2) 且 转化成本(计费时间) ≤ 该行档位客单价 × 120%
//   档位 = 「剧集」列名最后一段（如 净身出户协议生效-凤凰网-抖小 → 抖小），客单价查 runner/l8-price.json
//   未配置档位 → 不判，单列 unpriced（禁猜价）
//
// 退出码：0 成功 / 1 无 central 页面 / 2 页面状态异常 / 3 登录失败（停问）/ 4 表头结构变更（停问，禁自动重试）/ 5 全量 0 行
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manualLogin = process.env.L8_MANUAL_LOGIN === '1';
const CFG = manualLogin ? {} : JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', 'config-central.json'), 'utf8')); // 凭据：只在内存用，禁打印禁落盘
const PORT = +(process.env.CENTRAL_PORT || CFG.port || 9240);
const CENTRAL_ORIGIN = 'https://central.server68.cn';
const TARGET = new URL('/admin/DpAdvMaterialCostNewData?dadui=3', CENTRAL_ORIGIN).href;
const STATE = path.join(ROOT, 'runner', 'tmp', 'l8-state.json');
const PRICE = JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', 'l8-price.json'), 'utf8'));
const MAX_PAGE = +(process.env.L8_MAX_PAGE || 120); // 2026-11-19 作者令「调大到120」（原 60；2026-11-18 实测顶到 60 页上限 rows=6000 疑截尾）

const HEADERS = ['投放', '剧集', '素材id', '素材类型', '素材名称', '总绑定计划数', '今日绑定计划数', '消耗',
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

const costLimit = price => price * 12 / 10;
const highestCostLimit = Math.max(...Object.values(PRICE.price).map(costLimit));
const isPricedHit = (price,conv,cost,minConv) => price!=null && conv!=null && conv>=minConv && cost!=null && cost<=costLimit(price);
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.\-]/g, '')); return Number.isFinite(n) ? n : null; };

let ws, id = 0; const pend = new Map();

async function connect() {
  let target;
  const deadline = Date.now() + 15000;
  do {
    const response = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(3000) });
    const pages = await response.json();
    target = pages.find(page => {
      try { return page.type === 'page' && new URL(page.url).origin === CENTRAL_ORIGIN; }
      catch { return false; }
    });
    if (!target && manualLogin) await sleep(500);
  } while (!target && manualLogin && Date.now() < deadline);
  if (!target) throw fail(1, `端口 ${PORT} 没有小说后台页面，请检查专用 Chrome 窗口`);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(fail(1, '连接小说后台页面超时')); }, 5000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(fail(1, '无法连接小说后台页面')); };
  });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw fail(2, '页面求值异常: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
};

async function centralPageState(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const state = await ev(`location.origin === ${JSON.stringify(CENTRAL_ORIGIN)} && document.readyState !== 'loading'
      ? (/login/i.test(location.pathname) || document.querySelector('input[type=password]') ? 'login' : 'ready')
      : 'loading'`);
    if (state === 'login' || state === 'ready') return state;
    await sleep(500);
  } while (Date.now() < deadline);
  throw fail(2, '小说后台页面尚未就绪，请保持专用窗口打开');
}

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

// 首页校验通过后分批并发翻页，按页码消费结果。
export async function grabAll(maxCandidateCost, evaluate=ev, pageSizeOverride) {
  const raw = await evaluate(`(async () => {
    const maxPage = ${MAX_PAGE};
    const concurrency = 3;
    const headers = ${JSON.stringify(HEADERS)};
    const maxCandidateCost = ${JSON.stringify(maxCandidateCost ?? null)};
    const pageSize = ${JSON.stringify(pageSizeOverride ?? (maxCandidateCost==null ? 100 : 1000))};
    const out = [];
    let pages = 0;
    let expectedRows;

    async function readPage(page) {
      const url = new URL(${JSON.stringify(TARGET)});
      if (page > 1) url.searchParams.set('page', page);
      if (maxCandidateCost !== null) {
        url.searchParams.set('convert_cost_max', maxCandidateCost);
      }
      if (maxCandidateCost !== null || pageSize !== 100) url.searchParams.set('per_page', pageSize);
      if (location.origin !== ${JSON.stringify(CENTRAL_ORIGIN)}) return { error: 'page-not-ready' };
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (r.status === 401 || r.status === 403) return { error: 'login-required' };
        if (r.status !== 200) return { error: 'http ' + r.status + '（第 ' + page + ' 页）' };
        const d = new DOMParser().parseFromString(await r.text(), 'text/html');
        if (new URL(r.url).pathname.includes('/login') || d.querySelector('input[type=password]')) return { error: 'login-required' };
        const team = d.querySelector('select[name="dadui"] option:checked');
        if (team?.value !== '3' || team.textContent.trim() !== 'C队') return { error: '未确认后台已选中 C 队' };
        const th = [...d.querySelectorAll('table thead th')].map(x => (x.innerText || x.textContent || '').replace(/\\s+/g, ' ').trim()).filter(Boolean);
        if (JSON.stringify(th) !== JSON.stringify(headers)) return { error: 'header-mismatch', th };
        const rows = [...d.querySelectorAll('table tbody tr')]
          .filter(tr => tr.cells.length !== 1 || tr.cells[0].colSpan !== headers.length)
          .map(tr => [...tr.cells].map(td => (td.textContent || '').replace(/\\s+/g, ' ').trim()));
        if (rows.some(row => row.length !== headers.length)) return { error: '报表行字段不完整' };
        const pagination = d.querySelector('.pagination');
        const pagerText = pagination?.parentElement?.parentElement?.textContent || '';
        const count = (pagerText.match(/总共\\s*([\\d,]+)\\s*条/) || [])[1];
        const more = [...(pagination?.querySelectorAll('a[href]') || [])].some(a =>
          Number(new URL(a.getAttribute('href'), url).searchParams.get('page')) > page);
        return { rows, more, hasPager: !!pagination?.querySelector('a[href], li.active'), total: count === undefined ? undefined : Number(count.replace(/,/g, '')) };
      } catch (error) {
        return { error: '第 ' + page + ' 页读取失败：' + error.message };
      }
    }

    for (let start = 1; start <= maxPage;) {
      const count = start === 1 ? 1 : Math.min(concurrency, maxPage - start + 1);
      const batch = await Promise.all(Array.from({ length: count }, (_, offset) => readPage(start + offset)));
      for (const result of batch) {
        if (result.error) return JSON.stringify(result);
        pages++;
        out.push(...result.rows);
        if (result.total !== undefined && expectedRows !== undefined && result.total !== expectedRows)
          return JSON.stringify({ error: '报表总行数在翻页期间变化（第 '+pages+' 页，先前 '+expectedRows+' 条，本页 '+result.total+' 条）' });
        expectedRows = result.total ?? expectedRows;
        if (expectedRows !== undefined && (out.length > expectedRows || (result.more && out.length >= expectedRows)))
          return JSON.stringify({ error: '报表总行数与分页不一致' });
        const hasMore = result.more || (expectedRows !== undefined ? out.length < expectedRows :
          !result.hasPager && result.rows.length >= pageSize);
        if (!result.rows.length && hasMore) return JSON.stringify({ error: '报表分页不完整' });
        if (!hasMore) return JSON.stringify({ headers, rows: out, pages });
      }
      start += count;
    }
    return JSON.stringify({ error: '报表分页超过采集上限，完整性未确认' });
  })()`);
  const r = J(raw);
  if (!r) throw fail(2, '采集结果解析失败');
  if (r.error === 'page-not-ready') throw fail(2, '小说后台正在跳转，请等待页面加载完成');
  if (r.error === 'login-required') throw fail(3, '会话失效（登录页）');
  if (r.error === 'header-mismatch') throw fail(4, `表头结构变更: ${JSON.stringify(r.th)}`);
  if (r.error) throw fail(2, '采集失败: ' + r.error);
  if (!r.headers || !r.rows) throw fail(2, '采集结果缺字段');
  if (JSON.stringify(r.headers) !== JSON.stringify(HEADERS)) throw fail(4, `表头与契约不符: ${JSON.stringify(r.headers)}`);
  return r;
}

export async function runOnce({ candidateOnly = false, statePath = STATE, direct = false, credentials = CFG } = {}) {
  const maxCandidateCost = candidateOnly ? highestCostLimit : undefined;
  if (candidateOnly && !Number.isFinite(maxCandidateCost)) throw fail(2, '无法从客单价表确定筛选上限');
  const reportDay = () => new Date().toLocaleDateString('sv-SE', {timeZone:'Asia/Shanghai'});
  const requestedDay = reportDay();
  let data;
  if (direct) {
    const {withCentralReportSession} = await import('./l8-verify-http.mjs');
    const {runInNewContext} = await import('node:vm');
    data = await withCentralReportSession({credentials,target:TARGET}, ({request,browser,origin}) =>
      grabAll(maxCandidateCost, source => runInNewContext(source,{
        URL, location:{origin}, DOMParser:browser.window.DOMParser, fetch:url=>request(url.href),
      })));
  } else {
    await connect();
  }
  if (!direct && manualLogin) {
    if (await centralPageState() === 'ready') {
      console.log('[l8-phase] collecting');
      try { data = await grabAll(maxCandidateCost); }
      catch (error) { if (error.code !== 3) throw error; }
    }
    if (!data) {
      console.log('[l8-phase] waiting-login');
      if (await centralPageState() === 'ready') {
        await send('Page.navigate', { url: TARGET });
        await sleep(1500);
      }
      const deadline = Date.now() + 10 * 60 * 1000;
      while (await centralPageState() === 'login') {
        if (Date.now() >= deadline) throw fail(3, '等待人工登录超时，请登录后重新抓取');
        await sleep(1000);
      }
      console.log('[l8-phase] collecting');
      data = await grabAll(maxCandidateCost);
    }
  } else if (!direct) {
    await centralPageState();
    await ensureLogin();
    await centralPageState();
    console.log('[l8-phase] collecting');
    data = await grabAll(maxCandidateCost);
  }
  const { headers, rows, pages } = data;
  if (!candidateOnly && !rows.length) throw fail(5, '全量 0 行（列表空/筛选异常）');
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
      投放: get('投放'), 剧集: series, 档位: tier, 客单价: price ?? null,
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
      else if (isPricedHit(price,conv,cost,minConv)) hits.push(base);
    } else if (price == null) unpricedRows++;
  }
  hits.sort((a, b) => (num(b.消耗) ?? 0) - (num(a.消耗) ?? 0)); // 起量优先＝消耗大
  unpriced.sort((a, b) => (num(b.消耗) ?? 0) - (num(a.消耗) ?? 0));
  const now = new Date();
  const ts = now.toISOString();
  const date = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  if (date !== requestedDay) throw fail(2, '采集跨越报表日期，请重新刷新');
  let fullStatsAt = ts;
  let totalRows = rows.length;
  let fullUnpriced = unpriced;
  let fullStats = { unpricedRows, noCost, convGe2 };
  if (candidateOnly) {
    let previous;
    try { previous = J(fs.readFileSync(statePath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const sameDay = previous?.date === date && previous.dadui === '3';
    const previousFullAt = previous && (Object.hasOwn(previous, 'fullStatsAt') ? previous.fullStatsAt
      : previous.ok === true ? previous.ts : previous.lastSuccessAt);
    const hasFullStats = sameDay && Number.isFinite(Date.parse(previousFullAt));
    fullStatsAt = hasFullStats ? previousFullAt : null;
    totalRows = hasFullStats ? previous.totalRows ?? null : null;
    fullUnpriced = hasFullStats ? previous.unpriced ?? [] : [];
    fullStats = {
      unpricedRows: hasFullStats ? previous.stats?.unpricedRows ?? null : null,
      noCost: hasFullStats ? previous.stats?.noCost ?? null : null,
      convGe2: hasFullStats ? previous.stats?.convGe2 ?? null : null,
    };
  }
  const state = {
    ok: true, ts, date, fullStatsAt, dadui: '3',
    src: new URL(TARGET).host + new URL(TARGET).pathname + new URL(TARGET).search, port: PORT,
    pages, totalRows, minConv, priceMap: PRICE.price,
    hits, unpriced: fullUnpriced,
    stats: { hits: hits.length, ...fullStats },
    alert: null,
  };
  const tmp = statePath + '.tmp';
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
  fs.renameSync(tmp, statePath);
  if (ws) try { ws.close(); } catch {}
  return state;
}

// CLI：直接跑一轮；异常按退出码呈报（禁改参重试）
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes('--verify-http')) {
  // A separate, read-only run with an in-memory login; never publish verification data as a live snapshot.
  try {
    const {verifyCentralReports}=await import('./l8-verify-http.mjs');
    const result=await verifyCentralReports({credentials:CFG,target:TARGET,headers:HEADERS,maxPage:MAX_PAGE,
      maxCost:highestCostLimit,grabAll,benchmark:process.argv.includes('--benchmark'),
      eligible:row=>{
        const price=PRICE.price[tierOf(row[HEADERS.indexOf('剧集')])];
        const conv=num(row[HEADERS.indexOf('转化数(计费时间)')]), cost=num(row[HEADERS.indexOf('转化成本(计费时间)')]);
        return isPricedHit(price,conv,cost,PRICE.minConv??2) && row[HEADERS.indexOf('素材id')];
      }});
    console.log(JSON.stringify(result));
  } catch(error) {console.error('L8 HTTP 核验失败：'+error.message);process.exitCode=1;}
} else if (isMain) {
  try {
    // 已运行的旧 Panel 也会给子进程同时传入专用端口和登录模式。
    const panelLaunch = Boolean(process.env.CENTRAL_PORT) && ['0', '1'].includes(process.env.L8_MANUAL_LOGIN);
    const candidateOnly = (process.env.L8_CANDIDATE_ONLY ?? (panelLaunch ? '1' : '0')) === '1';
    const s = await runOnce({ candidateOnly });
    console.log(JSON.stringify({ ok: true, date: s.date, pages: s.pages, totalRows: s.totalRows, hits: s.stats.hits, unpriced: s.stats.unpricedRows, state: STATE }));
    process.exit(0);
  } catch (e) {
    console.error(`L8 采集失败 exit=${e.code || 1}: ${e.message}`);
    try { // 登录/页面类失败也留痕到 state，供面板展示
      const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
      const next = { ...prev, ok: false, ts: new Date().toISOString(), lastSuccessAt: prev.ok === true ? prev.ts : prev.lastSuccessAt, alert: `exit=${e.code || 1} ${e.message}` };
      fs.writeFileSync(STATE + '.tmp', JSON.stringify(next, null, 1));
      fs.renameSync(STATE + '.tmp', STATE);
    } catch {}
    process.exit(e.code || 1);
  }
}
