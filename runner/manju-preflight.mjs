#!/usr/bin/env node
// manju-preflight.mjs —— 跑书书单「漫剧库铺库预检」（2026-11-03 batch-20261103-120031-f43d-b RCA 分支 a 产出）
// 任务明细真源：docs/任务明细-漫剧上库.md
//
// 用法（执行机）: DISPLAY=:0 node runner/manju-preflight.mjs [--acc A|B] [--port <n>] [--ebpid <id>] [--lib <libId>] [--names-file <path>] ["书名" ...]
//   缺省 acc=B → 一类巨量口 9287 / lib=LIB_MANJU_B 2218498600257330（真源 account.mjs，禁猜）
//   acc=A      → 一类巨量口 9286 / lib=LIB_MANJU_A 5244691188549439（2026-11-10 新库·勤乐短剧-汪自立）
//   --names-file 一行一本（可含空行/# 注释），与位置参数合并去重
//   端口没起先拉：DISPLAY=:0 node runner/ensure-port.mjs <port>（有头口缺 DISPLAY 会 30s 拉起超时）
//
// 只读纪律：**仅** POST /api/ebp/macro_asset/platform_dpa/product/list（列表查询），
//   全程不碰 save/上传等任何写接口——本脚本是零写入预检，禁改成写档。
// 退出码：0=全部在库；1=有缺行（缺行清单在 stdout 契约里，供派批 preflight 附注）；2=用法/连接/页面异常
// stdout=单行中文契约 JSON（进度日志全在 stderr，禁混 stdout）

const { LIB_MANJU_A, LIB_MANJU_B, GOODS_LIB_MANJU, EBPID_T1, TIER_PORT, tier } = await import('./account.mjs');

const argv = process.argv.slice(2);
const opts = { acc: 'B', port: '', ebpid: '', lib: '', namesFile: '' };
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--acc') opts.acc = String(argv[++i] || '').toUpperCase();
  else if (a === '--port') opts.port = argv[++i];
  else if (a === '--ebpid') opts.ebpid = argv[++i];
  else if (a === '--lib') opts.lib = argv[++i];
  else if (a === '--names-file') opts.namesFile = argv[++i];
  else if (a === '-h' || a === '--help') { usage(); process.exit(2); }
  else if (a.startsWith('--')) { console.error(`未知参数: ${a}`); usage(); process.exit(2); }
  else pos.push(a);
}
function usage() {
  console.error('用法: DISPLAY=:0 node runner/manju-preflight.mjs [--acc A|B] [--port <n>] [--ebpid <id>] [--lib <libId>] [--names-file <path>] ["书名" ...]');
}
if (!['A', 'B'].includes(opts.acc)) { console.error(`--acc 只认 A/B（收到 ${opts.acc}）`); process.exit(2); }

const EBPID = opts.ebpid || EBPID_T1;
const LIB = opts.lib || (opts.acc === 'B' ? LIB_MANJU_B : LIB_MANJU_A);
const LIB_NAME = opts.acc === 'B' ? GOODS_LIB_MANJU.B : GOODS_LIB_MANJU.A;
const PORT = +(opts.port || TIER_PORT[tier()][opts.acc]);
if (!EBPID || !LIB) { console.error('EBPID/libId 取不到（account.mjs 真源缺值）→ 停问作者，禁猜'); process.exit(2); }

const fs = await import('node:fs');
let names = [...pos];
if (opts.namesFile) {
  const txt = fs.readFileSync(opts.namesFile, 'utf8');
  names = names.concat(txt.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')));
}
names = [...new Set(names.map(s => s.trim()).filter(Boolean))];
if (!names.length) { console.error('未给任何书名'); usage(); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
console.error(`[preflight] acc=${opts.acc} port=${PORT} lib=${LIB}(${LIB_NAME}) ebpid=${EBPID} 待检=${names.length} 本（只读列表查询，零写入）`);

// ── CDP 通道（复用 ocean-manju-probe12.mjs 的只读取数手法）──
let ws, nt;
try {
  const c = await fetch(`http://127.0.0.1:${PORT}/json/version`);
  if (!c.ok) throw new Error(`port ${PORT} /json/version status=${c.status}`);
} catch (e) {
  console.error(`端口 ${PORT} 不可达：${String(e && e.message || e)} → 先 DISPLAY=:0 node runner/ensure-port.mjs ${PORT}`);
  process.exit(2);
}
try {
  nt = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(nt.webSocketDebuggerUrl);
} catch (e) { console.error(`开页失败: ${String(e && e.message || e)}`); process.exit(2); }
let id = 0; const pend = new Map(); let dead = null;
const killAll = r => { dead = r; for (const [, p] of pend) p.reject(new Error(r)); pend.clear(); };
ws.onclose = () => killAll('ws-closed');
ws.onerror = () => killAll('ws-error');
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); p.resolve(m); } };
const send = (m, p = {}) => new Promise((res, rej) => {
  if (dead) return rej(new Error(dead));
  const i = ++id; const to = setTimeout(() => { pend.delete(i); rej(new Error('send-timeout')); }, 30000);
  pend.set(i, { resolve: v => { clearTimeout(to); res(v); } });
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
});
const evRaw = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value ?? ('EXC:' + String((r.result?.result?.exceptionDetails || {}).exception?.description || '').slice(0, 200));
};
const ev = async expr => { for (let i = 0; i < 3; i++) { try { return await evRaw(expr); } catch (e) { if (dead) throw e; await sleep(3000); } } return 'EV-FAIL'; };
const closeAll = () => { try { ws.close(); } catch {} try { fetch(`http://127.0.0.1:${PORT}/json/close/${nt.id}`); } catch {} };
process.on('exit', closeAll);
await send('Runtime.enable').catch(() => {});
await send('Page.enable').catch(() => {});
await send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/library/${LIB}/product/new?ebpid=${EBPID}&originPage=2&storeType=43` });
let okPage = false;
for (let i = 0; i < 60; i++) { const h = String(await ev('location.href')); if (/product\/new/.test(h)) { okPage = true; break; } await sleep(500); }
if (!okPage) { console.error('页面未就绪（可能未登录/无该库权限）→ 停问作者，禁换路'); process.exit(2); }

const PAGE_SIZE = 100, MAX_PAGE = 30;
const fetchPage = async page => {
  const raw = String(await ev(`(async () => {
    const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||'';
    const r=await fetch('/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}',{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:JSON.stringify({platformId:'${LIB}',pageSize:${PAGE_SIZE},page:${page},reviewStatus:'0'})});
    return await r.text();
  })()`));
  try { return JSON.parse(raw); } catch { console.error(`page=${page} 非 JSON: ${raw.slice(0, 200)}`); return null; }
};
const rows = [];
let total = null;
for (let page = 1; page <= MAX_PAGE; page++) {
  const j = await fetchPage(page);
  if (!j || !j.data) { console.error(`[preflight] 第 ${page} 页取数失败 → 中止（已取 ${rows.length} 行不作结论）`); process.exit(2); }
  if (total == null) total = j.data.totalCount;
  const arr = j.data.dpaProducts || [];
  rows.push(...arr.map(r => ({ name: String(r.name || '').trim(), productID: r.productID || '', playletId: (r.profession && r.profession.playletId) || '' })));
  console.error(`[page ${page}] rows=${arr.length} 累计=${rows.length}/${total}`);
  if (arr.length < PAGE_SIZE || rows.length >= Number(total || 0)) break;
  await sleep(300);
}
const libNames = rows.map(r => r.name);
const byName = new Map(rows.map(r => [r.name, r]));
const hit = [], miss = [];
for (const n of names) {
  if (byName.has(n)) hit.push({ bookName: n, ...byName.get(n) });
  else miss.push(n);
}
const near = m => rows.filter(r => r.name.slice(0, 6) === m.slice(0, 6)).map(r => `${r.name}(productID=${r.productID})`);
const contract = {
  库: LIB_NAME, libId: LIB, 库总行数: libNames.length, 待检: names.length, 在库: hit.length, 缺行: miss.length,
  缺行清单: miss.map(n => ({ 书名: n, 同前6字候选: near(n) })),
  在库清单: hit.map(h => ({ 书名: h.bookName, productID: h.productID, 专辑ID: h.playletId })),
};
console.log(JSON.stringify(contract));
console.error(`[preflight] 在库 ${hit.length}/${names.length}，缺行 ${miss.length}；缺行=该书未铺进漫剧库 → L4 必停「[商品] 第N轮未见」`);
process.exit(miss.length ? 1 : 0);
