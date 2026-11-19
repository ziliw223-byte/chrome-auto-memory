#!/usr/bin/env node
// runner/cl-cate6.mjs —— 第六阶段·建组分类目录只读列出（L6 面板「建组目录」下拉数据源；2026-11-07 立项）
// 用法: CL_PORT=9251 node runner/cl-cate6.mjs
// 数据源: GET https://cli1.mobgi.com/Toutiao/CarouselCate/list?page=1&page_size=9999（cl-grp-p0-capture 同款，纯只读）
// 契约: stdout 单行 JSON {ok:true, items:[{id,name}...]}；进度日志全在 stderr
// 退出码: 0 成功；2 端口DOWN/无标签/API异常；3 登录失效；4 分类列表为空
// 纪律: 纯只读（只 GET），禁任何写操作、禁新建分类。
const PORT = process.env.CL_PORT || '9251';

const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
if (!ok) { console.error(`[cl-cate6] 端口 ${PORT} DOWN`); process.exit(2); }
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://'));
if (!pages.length) { console.error(`[cl-cate6] ${PORT} 无页面`); process.exit(2); }
const tab = pages.find(p => (p.url || '').includes('cl.mobgi.com')) || pages[pages.length - 1];
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let seq = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++seq; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200));
  return r.result?.result?.value;
};
const die = (code, msg) => { console.error(msg); ws.close(); process.exit(code); };

const txt = await ev(`(async () => {
  const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
  const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()) };
  const tok = localStorage.getItem('qf_token') || ''; if (tok) headers['Qf-Access-Token'] = tok;
  const r = await fetch('https://cli1.mobgi.com/Toutiao/CarouselCate/list?page=1&page_size=9999', { headers, credentials: 'include' });
  return await r.text();
})()`);
let body; try { body = JSON.parse(txt); } catch { die(2, '[cl-cate6] 响应不可解析: ' + String(txt).slice(0, 160)); }
if (body && body.code === -10002) die(3, '[cl-cate6] 登录失效（-10002），先跑 CL_PORT=' + PORT + ' node runner/cl-keepalive.mjs 自愈');
if (!body || body.code !== 0) die(2, `[cl-cate6] API异常 code=${body?.code} ${body?.message || ''}`);

// 响应结构容错：data 可能是数组，或 {list|data|rows|items} 包一层
const d = body.data;
const rows = Array.isArray(d) ? d : (Array.isArray(d?.list) ? d.list : Array.isArray(d?.data) ? d.data
  : Array.isArray(d?.rows) ? d.rows : Array.isArray(d?.items) ? d.items : null);
if (!rows) die(2, '[cl-cate6] 未识别的响应结构 keys=' + JSON.stringify(Object.keys(d || {})));
const pick = (o, ks) => { for (const k of ks) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
const items = rows.filter(o => o && typeof o === 'object').map(o => ({
  id: pick(o, ['id', 'cate_id', 'category_id', 'cateId']),
  name: pick(o, ['name', 'cate_name', 'category_name', 'title'])
})).filter(x => x.id !== undefined && x.name);
if (!items.length) die(4, '[cl-cate6] 分类列表为空（行数=' + rows.length + '）');
console.error(`[cl-cate6] 分类 ${items.length} 个: ` + items.slice(0, 8).map(x => `${x.name}(${x.id})`).join('、'));
console.log(JSON.stringify({ ok: true, items }));
ws.close();
process.exit(0);
