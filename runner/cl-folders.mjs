#!/usr/bin/env node
// runner/cl-folders.mjs —— 创意云目录树分层列出（2026-11-06 作者拍板「列全三层让用户选择」；
//   同日数据现实修正：顶层12专辑/组层947个 → 全量一次拉≈2min且下拉爆炸 → 三级联动懒加载）
// 用法: CL_PORT=9226 node runner/cl-folders.mjs specials
//       CL_PORT=9226 node runner/cl-folders.mjs groups  <special名>
//       CL_PORT=9226 node runner/cl-folders.mjs dates   <special名> <组名>
// 数据源: /Material/Group/childList 只读 API（同 cl_getids 口径），CDP 连创量页面内 fetch（登录态走页面 localStorage，不碰凭据文件）
// 契约: stdout 单行 JSON {ok:true, items:[{name,id}...]}（dates 层 items=[{name}...]）；进度日志全在 stderr
// 退出码: 0 成功；2 端口DOWN/用法/API异常；3 登录失效；4 层级未命中（列现有同层名，禁新建，停问）
// 纪律: 纯只读（只 GET childList），禁任何写操作、不新建目录。
const MODE = (process.argv[2] || '').trim();
const A3 = (process.argv[3] || '').trim();
const A4 = (process.argv[4] || '').trim();
const PORT = process.env.CL_PORT || '9226';
if (!['specials', 'groups', 'dates'].includes(MODE) || (MODE === 'groups' && !A3) || (MODE === 'dates' && (!A3 || !A4))) {
  console.error('用法: cl-folders.mjs specials | groups <special> | dates <special> <group>');
  process.exit(2);
}

const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
if (!ok) { console.error(`[cl-folders] 端口 ${PORT} DOWN`); process.exit(2); }
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://'));
if (!pages.length) { console.error(`[cl-folders] ${PORT} 无页面`); process.exit(2); }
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
const call = async (apiPath, params) => {
  const expr = `(async () => {
    const params = ${JSON.stringify(params)};
    const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
    const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()) };
    const tok = localStorage.getItem('qf_token') || ''; if (tok) headers['Qf-Access-Token'] = tok;
    const qs = new URLSearchParams(); for (const k in params) qs.append(k, String(params[k]));
    const r = await fetch('https://cli1.mobgi.com' + ${JSON.stringify(apiPath)} + '?' + qs.toString(), { headers, credentials: 'include' });
    return await r.text();
  })()`;
  const txt = await ev(expr);
  try { return JSON.parse(txt); } catch { throw new Error('响应不可解析: ' + String(txt).slice(0, 120)); }
};

const CHILD = '/Material/Group/childList';
const die = (code, msg) => { console.error(msg); ws.close(); process.exit(code); };
const done = items => { console.log(JSON.stringify({ ok: true, mode: MODE, items })); ws.close(); process.exit(0); };

if (MODE === 'specials') {
  const b = await call(CHILD, { special_id: 0, page: 1, page_size: 200, not_with_group_child: 1 });
  if (b.code === -10002) die(3, '[cl-folders] 登录失效（-10002），人工登录后再跑');
  if (b.code !== 0) die(2, `[cl-folders] 顶层API异常 code=${b.code} ${b.message || ''}`);
  const items = (b.data || []).filter(x => x && x.name).map(x => ({ name: x.name, id: x.special_id }));
  if (!items.length) die(4, '[cl-folders] 顶层专辑为空');
  done(items);
}

const b1 = await call(CHILD, { special_id: 0, page: 1, page_size: 200, not_with_group_child: 1 });
if (b1.code === -10002) die(3, '[cl-folders] 登录失效（-10002），人工登录后再跑');
const sp = (b1.data || []).find(x => x && x.name === A3);
if (!sp) die(4, `[cl-folders] 未找到顶层「${A3}」，现有: ${JSON.stringify((b1.data || []).map(x => x.name))}`);

if (MODE === 'groups') {
  const b = await call(CHILD, { special_id: sp.special_id, page: 1, page_size: 500, not_with_group_child: 1 });
  if (b.code !== 0) die(2, `[cl-folders] 分组API异常 code=${b.code}`);
  const items = (b.data || []).filter(x => x && x.name).map(x => ({ name: x.name, id: x.group_id }));
  done(items);
}

// MODE === 'dates'
const b2 = await call(CHILD, { special_id: sp.special_id, page: 1, page_size: 500, not_with_group_child: 1 });
if (b2.code !== 0) die(2, `[cl-folders] 分组API异常 code=${b2.code}`);
const gp = (b2.data || []).find(x => x && x.name === A4);
if (!gp) die(4, `[cl-folders] 未找到「${A4}」，现有: ${JSON.stringify((b2.data || []).map(x => x.name).slice(0, 40))}`);
const b3 = await call(CHILD, { special_id: sp.special_id, group_id: gp.group_id, page: 1, page_size: 500, not_with_group_child: 1 });
if (b3.code !== 0) die(2, `[cl-folders] 日期层API异常 code=${b3.code}`);
done((b3.data || []).filter(x => x && x.name).map(x => ({ name: x.name, id: x.group_id })));
