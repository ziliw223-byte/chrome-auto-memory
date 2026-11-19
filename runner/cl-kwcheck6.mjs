#!/usr/bin/env node
// runner/cl-kwcheck6.mjs —— 第六阶段·建组关键词（CL_KW）全库唯一性只读预检（L6 面板确认弹窗用；2026-11-07 立项）
// 用法: CL_PORT=9251 node runner/cl-kwcheck6.mjs <关键词>
// 口径: 与 cl-group6.mjs 步5.5 同源 —— POST /Material/Manage/lists（name 关键词、page_size=1）读 data.page_info.total_count
// 契约: stdout 单行 JSON {ok:true, kw, count}；进度日志全在 stderr
// 退出码: 0 成功；2 端口DOWN/无标签/API异常；3 登录失效；4 用法错（缺关键词）
// 纪律: 纯只读（只 lists 计数），禁任何写操作。
const KW = (process.argv[2] || '').trim();
if (!KW) { console.error('用法: cl-kwcheck6.mjs <关键词>'); process.exit(4); }
const PORT = process.env.CL_PORT || '9251';
const { acquire: semAcquire, release: semRelease } = await import('./l6-cdpsem.mjs');   // 2026-11-14 方案A：与双槽/探针互斥（只读短查询）

const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
if (!ok) { console.error(`[cl-kwcheck6] 端口 ${PORT} DOWN`); process.exit(2); }
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://'));
if (!pages.length) { console.error(`[cl-kwcheck6] ${PORT} 无页面`); process.exit(2); }
// 2026-11-14 方案配套：CL_TAB_URL_MATCH 有值 → 精确选 tab（防流水线双槽期误贴对槽 tab）；为空 → 旧选择逻辑零扰动
const TAB_MATCH = process.env.CL_TAB_URL_MATCH || '';
const tab = (TAB_MATCH && pages.find(p => { const s = String(p.url || ''); try { return new RegExp(TAB_MATCH).test(s); } catch { return s.includes(TAB_MATCH); } }))
  || pages.find(p => (p.url || '').includes('cl.mobgi.com')) || pages[pages.length - 1];
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let seq = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++seq; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async expr => {
  await semAcquire();   // 2026-11-14 方案A：锁在超时计时之外（本 ev 无独立计时器，等锁不计入任何超时）
  try {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200));
    return r.result?.result?.value;
  } finally { semRelease(); }
};
const die = (code, msg) => { console.error(msg); ws.close(); process.exit(code); };

const txt = await ev(`(async () => {
  const kw = ${JSON.stringify(KW)};
  const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
  const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()), 'Content-Type': 'application/json' };
  const tok = localStorage.getItem('qf_token') || ''; if (tok) headers['Qf-Access-Token'] = tok;
  const r = await fetch('https://cli1.mobgi.com/Material/Manage/lists', {
    method: 'POST', headers, credentials: 'include',
    body: JSON.stringify({ search_type: 'name', search_keyword: kw, order_type: 'ASC', page: 1, page_size: 1 })
  });
  return await r.text();
})()`);
let body; try { body = JSON.parse(txt); } catch { die(2, '[cl-kwcheck6] 响应不可解析: ' + String(txt).slice(0, 160)); }
if (body && body.code === -10002) die(3, '[cl-kwcheck6] 登录失效（-10002），先跑 CL_PORT=' + PORT + ' node runner/cl-keepalive.mjs 自愈');
if (!body || body.code !== 0) die(2, `[cl-kwcheck6] API异常 code=${body?.code} ${body?.message || ''}`);
const pi = body.data && body.data.page_info;
if (!pi || pi.total_count === undefined) die(2, '[cl-kwcheck6] 响应缺 data.page_info.total_count，结构: ' + JSON.stringify(Object.keys(body.data || {})));
console.error(`[cl-kwcheck6] 「${KW}」全库命中 ${pi.total_count} 张`);
console.log(JSON.stringify({ ok: true, kw: KW, count: pi.total_count }));
ws.close();
process.exit(0);
