#!/usr/bin/env node
// 创量 日期目录ID 只读诊断（2026-10-31 收编入仓：原 /tmp/opencode/cl_getids.mjs 随服务端重启丢失教训）
// 用法: CL_PORT=9226 node runner/cl-getids.mjs <日期>
//   日期=创量目录原名（如 10.31）；双格式容错：10.31 / 10-31 / 2026-10-31 均可（纯数字后缀匹配，短侧≥3位）
// 契约: stdout 单行 "special_id,group_id"（进度日志全在 stderr）
// 退出码: 0 成功；2 用法错/API异常；3 登录失效；4 日期目录未命中（列现有子目录，禁新建，停问作者）
// 口径: 品精组(special) > 精测C组（子龙+自立）(group) > <日期>(group)；ID 按日期，别用组层ID
const SPECIAL_NAME = process.env.CL_SPECIAL_NAME || '品精组';
const GROUP_NAME = process.env.CL_GROUP_NAME || '精测C组（子龙+自立）';
const PORT = process.env.CL_PORT || '9226';

const DATE = (process.argv[2] || '').trim();
if (!DATE) { console.error('用法: CL_PORT=9226 node runner/cl-getids.mjs <日期>'); process.exit(2); }

const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(5000) }).then(r => r.ok).catch(() => false);   // 2026-11-12 RCA F5b：半死连接 5s 超时
if (!ok) { console.error(`[cl_getids] 端口 ${PORT} DOWN`); process.exit(2); }
let pages;
try { pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) })).json()).filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://')); }
catch (e) { console.error(`[cl_getids] 页面列表获取失败: ${e.message}`); process.exit(2); }   // F5b：原无 catch，超时/断连=未捕获崩（exit1）
if (!pages.length) { console.error(`[cl_getids] ${PORT} 无页面`); process.exit(2); }
const tab = pages.find(p => (p.url || '').includes('cl.mobgi.com')) || pages[pages.length - 1];
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let seq = 0; const pend = new Map();
// 2026-11-12 RCA F5：CDP 连接 15s 超时 + onerror（原裸 await onopen 无超时 → ws 半开= unsettled top-level await exit 13，
//   实锤于 wyh 2026-11-11 20:02:01Z 取ID失败）；超时/错一律明确文案 + exit 2（用法/API异常档）
await new Promise((res2, rej2) => {
  const tm = setTimeout(() => { try { ws.close(); } catch {} rej2(new Error('CDP 连接超时(15s)')); }, 15000);
  ws.onopen = () => { clearTimeout(tm); res2(); };
  ws.onerror = () => { clearTimeout(tm); rej2(new Error('CDP 连接失败')); };
}).catch(e => { console.error(`[cl_getids] ${e.message}`); process.exit(2); });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
// F5：send 30s 超时（原无超时 → CDP 不 settle 悬置 exit13）；超时删 pend + 明确文案 + exit 2
const send = (m, p = {}) => new Promise((res2, rej2) => {
  const i = ++seq;
  const tm = setTimeout(() => { pend.delete(i); console.error(`[cl_getids] CDP 响应超时(30s) ${m}`); process.exit(2); }, 30000);
  pend.set(i, v => { clearTimeout(tm); res2(v); });
  try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { clearTimeout(tm); pend.delete(i); rej2(e); }
});
const ev = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200));
  return r.result?.result?.value;
};
const call = async (path, params) => {
  const expr = `(async () => {
    const params = ${JSON.stringify(params)};
    const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
    const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()) };
    const tok = localStorage.getItem('qf_token') || ''; if (tok) headers['Qf-Access-Token'] = tok;
    const qs = new URLSearchParams(); for (const k in params) qs.append(k, String(params[k]));
    const r = await fetch('https://cli1.mobgi.com' + ${JSON.stringify(path)} + '?' + qs.toString(), { headers, credentials: 'include' });
    return await r.text();
  })()`;
  const txt = await ev(expr);
  try { return JSON.parse(txt); } catch { throw new Error('响应不可解析: ' + String(txt).slice(0, 120)); }
};

const CHILD = '/Material/Group/childList';
const norm = s => String(s).replace(/\D+/g, '');
const b1 = await call(CHILD, { special_id: 0, page: 1, page_size: 100, not_with_group_child: 1, search: SPECIAL_NAME });
if (b1.code === -10002) { console.error('[cl_getids] 登录失效（-10002），人工登录后再跑'); ws.close(); process.exit(3); }
if (b1.code !== 0) { console.error(`[cl_getids] 目录树API异常 code=${b1.code} ${b1.message || ''}`); ws.close(); process.exit(2); }
const sp = (b1.data || []).find(x => x.name === SPECIAL_NAME);
if (!sp) { console.error(`[cl_getids] 未找到顶层「${SPECIAL_NAME}」`); ws.close(); process.exit(4); }

const b2 = await call(CHILD, { special_id: sp.special_id, page: 1, page_size: 300, not_with_group_child: 1 });
if (b2.code !== 0) { console.error(`[cl_getids] 分组API异常 code=${b2.code}`); ws.close(); process.exit(2); }
const gp = (b2.data || []).find(x => x.name === GROUP_NAME);
if (!gp) { console.error(`[cl_getids] 未找到「${GROUP_NAME}」，现有: ${JSON.stringify((b2.data || []).map(x => x.name))}`); ws.close(); process.exit(4); }

const b3 = await call(CHILD, { special_id: sp.special_id, group_id: gp.group_id, page: 1, page_size: 500, not_with_group_child: 1 });
if (b3.code !== 0) { console.error(`[cl_getids] 日期层API异常 code=${b3.code}`); ws.close(); process.exit(2); }
const dirs = b3.data || [];
const exact = dirs.filter(x => x.name === DATE);
let hit = null;
if (exact.length === 1) hit = exact[0];
else if (!exact.length) {
  const dn = norm(DATE);
  const cands = dirs.filter(x => { const cn = norm(x.name); if (cn.length < 3 || dn.length < 3) return false; return cn === dn || (cn.length <= dn.length ? dn.endsWith(cn) : cn.endsWith(dn)); });
  const maxLen = Math.max(0, ...cands.map(x => norm(x.name).length));
  const top = cands.filter(x => norm(x.name).length === maxLen);
  if (top.length === 1) hit = top[0];
  else if (top.length > 1) { console.error(`[cl_getids] 「${DATE}」多命中（禁猜）: ${JSON.stringify(top.map(x => x.name))}，请用目录原名`); ws.close(); process.exit(4); }
}
if (!hit) { console.error(`[cl_getids] 「${DATE}」不存在于 ${SPECIAL_NAME}>${GROUP_NAME} 下。现有子目录: ${JSON.stringify(dirs.map(x => x.name))}（禁新建，停问作者）→ 二选一：①作者在创量后台建 ${DATE} 目录后原批重试；②改入队 date 为上列现有目录之一`); ws.close(); process.exit(4); }
console.error(`[cl_getids] ${SPECIAL_NAME}>${GROUP_NAME}>${hit.name} → special=${sp.special_id} group=${hit.group_id}`);
console.log(`${sp.special_id},${hit.group_id}`);
ws.close();
process.exit(0);
