#!/usr/bin/env node
// manju-add.mjs — 抖小-汪自立-漫剧库（storeType=43 短剧漫剧）添加商品 · 独立项目
// 任务明细真源：docs/任务明细-漫剧上库.md（作者 2026-11-02）
//
// 用法（D 机）: ~/.local/node25/bin/node runner/manju-add.mjs <专辑ID> [短剧名]
//   DRY=1        零保存冒烟（预检+剧集查询+传图+载荷就绪，不 POST save）
//   ALLOW_DUP=1  强制建同名行（重复行作者手删）
//   MANJU_SIM_5XX=1 零写入演练档（跳过 save POST 模拟 502→exit 9，禁真实批使用）
//   DUP_FAIL=1   严格拦同名（缺省=12h 窗口内同名跳过 exit 0，与 ocean-add 2026-10-26 口径一致）
//   MANJU_PORT=9286 / MANJU_EBPID / MANJU_LIB 可覆盖目标
//
// 固定口径（作者 2026-11-02，所有本一致）：
//   投放载体=端原生组件  版权方主体名称=番茄  付费模式=付费变现  categoryType="2"
// 逐本给定：短剧名 + 专辑ID；**商品类目/短剧男女频=按平台媒资数据逐本落值**
//   （作者 2026-11-02 批量前裁决「按平台数据」，推翻测试期固定 古言/女频 口径）
//   剧集数据 名称/图片/类目/男女频/集数/时长/起始解锁集 全走 get_playlet_info 平台真值
//
// 退出码：0 成功(含重复跳过) / 2 同名重复未放行 / 3 未登录或页面异常 /
//         4 书名与专辑ID查询结果不符(串档阻断) / 5 剧集查询失败或专辑ID无效 /
//         6 图片上传失败 / 7 保存被拒 / 8 保存成功但回查未命中(禁重跑防重复行)
//         9 保存结果未明(5xx/非JSON/响应丢失，批末回读裁决)
//
// stdout=单行中文契约 JSON（日志全走 stderr，禁混入 stdout）
// SKIP_CHECK=1：保存即走不回查（批量档；批末由 manju-batch.mjs 统一回查）

const PORT = +(process.env.MANJU_PORT || 9286);
const EBPID = process.env.MANJU_EBPID || '1867790684473355';
const LIB = process.env.MANJU_LIB || '1966373005821734';
const LIB_NAME = process.env.MANJU_LIB_NAME || '抖小-汪自立-漫剧库';
const { fileURLToPath } = await import('node:url');
const IMG_LOCAL = fileURLToPath(new URL('./assets/商品图片.jpeg', import.meta.url));

// 作者固定口径（2026-11-02；类目/男女频已改按平台数据，见头部注释）
const FIXED = {
  adCarrier: '["端原生组件"]',
  copyrightOwner: '番茄',
  hasPaidContent: '["付费变现"]',
  categoryType: '2',
};

const ALBUM = String(process.argv[2] || '').trim();
const NAME_ARG = String(process.argv[3] || '').trim();
if (!/^\d{10,25}$/.test(ALBUM)) {
  console.error('用法: manju-add.mjs <专辑ID> [短剧名]（专辑ID须为纯数字）');
  process.exit(2);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error(...a);
const die = (code, msg) => { log(msg); process.exit(code); };

// ---- CDP 骨架（开新 tab，三层健壮：ws 死 reject 全 pend + send 硬超时）----
let ws, send, ev, closeTab;
{
  const nt = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  log(`[manju] newTab=${nt.id} port=${PORT} lib=${LIB}`);
  ws = new WebSocket(nt.webSocketDebuggerUrl);
  let id = 0; const pend = new Map(); let dead = null;
  const killAll = r => { dead = r; for (const [, p] of pend) p.reject(new Error(r)); pend.clear(); };
  ws.onclose = () => killAll('ws-closed');
  ws.onerror = () => killAll('ws-error');
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); p.resolve(m); } };
  send = (m, p = {}) => new Promise((res, rej) => {
    if (dead) return rej(new Error(dead));
    const i = ++id; const to = setTimeout(() => { pend.delete(i); rej(new Error('send-timeout:' + m)); }, 30000);
    pend.set(i, { resolve: v => { clearTimeout(to); res(v); } });
    ws.send(JSON.stringify({ id: i, method: m, params: p }));
  });
  const evRaw = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result?.result?.value ?? ('EXC:' + (r.result?.exceptionDetails?.text || JSON.stringify(r.result?.exceptionDetails || {}).slice(0, 300)));
  };
  ev = async expr => { for (let i = 0; i < 3; i++) { try { return await evRaw(expr); } catch (e) { if (dead) throw e; await sleep(3000); } } return 'EV-FAIL'; };
  closeTab = async () => { try { ws.close(); } catch {} try { await fetch(`http://127.0.0.1:${PORT}/json/close/${nt.id}`); } catch {} };
  await send('Runtime.enable').catch(() => {});
  await send('Page.enable').catch(() => {});
}

// 页内 POST JSON（同域带 cookie/csrf）
const jf = async (path, body) => String(await ev(`(async () => {
  const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||'';
  const r=await fetch(${JSON.stringify(path)},{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:${JSON.stringify(JSON.stringify(body))}});
  const t=await r.text(); try{return JSON.stringify({status:r.status,j:JSON.parse(t)});}catch{return JSON.stringify({status:r.status,raw:String(t).slice(0,300)});}
})()`));
const jParse = s => { try { return JSON.parse(s); } catch { return null; } };
// GET 封装（get_playlet_info 等读接口是 GET，POST 会被判「对组织账户无权限」code=9）
const gf = async q => String(await ev(`(async()=>{const r=await fetch(${JSON.stringify(q)},{credentials:'include'});const t=await r.text();try{return JSON.stringify({status:r.status,j:JSON.parse(t)});}catch{return JSON.stringify({status:r.status,raw:String(t).slice(0,300)});}})()`));

// ---- ① 落新建页（判登录态；轮询落地替代固定 9s，批量省时）----
const newUrl = `https://business.oceanengine.com/ebp/asset/dpa/platform/library/${LIB}/product/new?ebpid=${EBPID}&originPage=2&storeType=43`;
await send('Page.navigate', { url: newUrl });
let href = '';
for (let i = 0; i < 40; i++) {
  href = String(await ev('location.href'));
  if (/\/login|\/passport/.test(href)) break;
  if (/product\/new/.test(href) && i >= 2) break; // i>=2：给导航起步时间，防 URL 先变页面未起
  await sleep(500);
}
if (/\/login|\/passport|version-select/.test(href)) die(3, `[manju] 未登录/被甩登录页: ${href.slice(0, 150)}`);
if (!/product\/new/.test(href)) die(3, `[manju] 未落新建页: ${href.slice(0, 150)}`);
log('[manju] 新建页就绪', LIB_NAME);

// ---- ② 剧集查询（平台真值）----
const tQ = Date.now();
const qRaw = jParse(await gf(`/api/ebp/macro_asset/platform_dpa/profession/get_playlet_info?ebpid=${EBPID}&playletId=${ALBUM}`));
const info = qRaw && qRaw.j && qRaw.j.code === 0 ? qRaw.j.data : null;
if (!info || !info.name) die(5, `[manju] 剧集查询失败/专辑ID无效: ${JSON.stringify(qRaw).slice(0, 300)}`);
const infoCat = [info.category?.firstCategory?.name, info.category?.subCategory?.name, info.category?.ThirdCategory?.name].join('/');
log(`[manju] 剧集查询 ${Date.now() - tQ}ms: ${info.name} | 类目=${infoCat} | 性别=${info.playletGender} | 集数=${info.playletNum} 时长=${info.playletDuration} 解锁集=${info.startPayPlaylet}`);
if (NAME_ARG && info.name !== NAME_ARG) die(4, `[manju] 书名串档阻断：作者给「${NAME_ARG}」 vs 专辑ID查询「${info.name}」`);
// 类目/男女频按平台媒资真值落（作者 2026-11-02「按平台数据」）；缺值=必填项缺失，交 save 裁决
if (!info.category?.firstCategory?.id || !info.playletGender) log(`[manju] ⚠ 平台媒资缺 类目或男女频（cat=${infoCat} gender=${info.playletGender}），可能被 save 拒`);

// ---- ③ 同名预检（12h 窗口口径同 ocean-add）----
const listBody = { platformId: LIB, pageSize: 50, page: 1, reviewStatus: '0', productName: info.name };
const lq = jParse(await jf(`/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}`, listBody));
const hits = ((lq && lq.j && lq.j.data && lq.j.data.dpaProducts) || []).filter(x => String(x.name || '').trim() === info.name.trim());
log(`[manju] 同名预检命中=${hits.length}`);
if (hits.length) {
  const toMs = v => { if (v === null || v === undefined || v === '') return 0; const s = String(v).trim(); if (/^-?\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? n : n * 1000; } const p = Date.parse(s.replace(' ', 'T')); return isNaN(p) ? 0 : p; };
  const now = Date.now();
  const fresh = hits.filter(x => { const t = toMs(x.onlineTime); return !t || (now - t) < 12 * 3600e3; });
  const desc = fresh.map(x => `${x.productID}[onlineTime=${x.onlineTime}]`).join(',');
  if (process.env.ALLOW_DUP === '1') log(`[manju] 重复提醒（ALLOW_DUP=1 放行）：12h 内同名×${fresh.length}（${desc}）`);
  else if (process.env.DUP_FAIL === '1') die(2, `[manju] 同名重复拦：「${info.name}」${hits.length} 条（${desc}）`);
  else if (fresh.length) { console.log(JSON.stringify({ 短剧名: info.name, 专辑ID: ALBUM, 结果: '重复跳过', 备注: `库内已有同名×${fresh.length}` })); await closeTab(); process.exit(0); }
  else log(`[manju] 同名行均超 12h 窗口 → 放行重新建行`);
}

// ---- ④ 传图（优先平台海报，失败回落本地商品图片）----
const tU = Date.now();
let imgUrl = null, imgSrc = '';
try {
  const poster = info.image && info.image.url ? String(info.image.url) : '';
  let b64 = null, fname = 'poster.jpg', mime = 'image/jpeg';
  if (poster) {
    try {
      const r = await fetch(poster, { signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 1000) {
          b64 = buf.toString('base64');
          const isPng = buf[0] === 0x89 && buf[1] === 0x50;
          fname = isPng ? 'poster.png' : 'poster.jpg'; mime = isPng ? 'image/png' : 'image/jpeg';
          imgSrc = '平台海报';
        }
      }
    } catch (e) { log(`[manju] 海报拉取失败(${e.message}) → 回落本地图`); }
  }
  if (!b64) { b64 = (await import('node:fs')).readFileSync(IMG_LOCAL).toString('base64'); fname = '商品图片.jpeg'; mime = 'image/jpeg'; imgSrc = '本地兜底图'; }
  const up = jParse(await ev(`(async () => { const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0)); const f=new FormData(); f.append('file',new File([bytes],${JSON.stringify(fname)},{type:${JSON.stringify(mime)}})); const j=await (await fetch('/nbs/api/bm/dpa/upload?aadvid=',{method:'POST',body:f,credentials:'include'})).json(); return JSON.stringify(j); })()`));
  if (!(up && up.code === 0 && typeof up.data === 'string')) throw new Error('upload resp=' + JSON.stringify(up).slice(0, 160));
  imgUrl = up.data;
  log(`[manju] 传图 ok ${Date.now() - tU}ms（${imgSrc}）`);
} catch (e) { die(6, `[manju] 图片上传失败: ${e.message}`); }

// ---- ⑤ 组装载荷（作者固定口径 + 平台剧集真值）----
const nowS = Math.floor(Date.now() / 1000);
const OTHER_FIELDS = [
  'profession.adCarrier', 'profession.contentId', 'profession.playletId', 'profession.categoryType',
  'category.firstCategory.name', 'category.firstCategory.id',
  'category.subCategory.name', 'category.subCategory.id',
  'category.ThirdCategory.name', 'category.ThirdCategory.id',
  'name', 'profession.copyrightOwner', 'profession.description', 'profession.playletGender',
  'profession.playletNum', 'profession.hasPaidContent', 'profession.playletDuration', 'profession.startPayPlaylet',
  'profession.maxCharge', 'profession.minCharge', 'profession.recommendedCharge',
  'price.price', 'image.url', 'images', 'videos',
  'landingUrl.targetUrl', 'landingUrl.targetUrlMobile', 'landingUrl.targetUrlAndroidApp', 'landingUrl.targetUrlIosApp',
];
const payload = {
  platformId: LIB, storeType: 43, mode: 1,
  dpaProducts: [{
    baseField: '', productID: '',
    category: info.category, // 平台媒资类目真值（作者 2026-11-02「按平台数据」）
    profession: {
      categoryType: FIXED.categoryType,
      adCarrier: FIXED.adCarrier,
      contentId: '',
      playletId: ALBUM,
      albumId: '',
      compassId: '',
      copyrightOwner: FIXED.copyrightOwner,
      description: '',
      playletGender: String(info.playletGender ?? ''), // 平台媒资男女频真值
      playletNum: String(info.playletNum ?? ''),
      hasPaidContent: FIXED.hasPaidContent,
      playletDuration: String(info.playletDuration ?? ''),
      startPayPlaylet: String(info.startPayPlaylet ?? ''),
      maxCharge: '', minCharge: '', recommendedCharge: '',
      productionType: '',
    },
    price: { price: '' },
    onlineTime: String(nowS), offlineTime: String(nowS + 94694400),
    name: info.name, OuterID: '', description: '', status: '1', label: '',
    image: { url: imgUrl }, images: '', videos: '', titles: '', promoteField: '',
    landingUrl: { targetUrl: '', targetUrlMobile: '', targetUrlAndroidApp: '', targetUrlIosApp: '', universalLink: '' },
  }],
  otherFields: OTHER_FIELDS,
};

if (process.env.DRY === '1') {
  log(`[manju] DRY 冒烟：预检无重名 + 剧集查询 ok + 传图 ok，载荷 ${JSON.stringify(payload).length} bytes，跳过保存`);
  log(JSON.stringify(payload));
  await closeTab();
  process.exit(0);
}

// ---- ⑥ 保存（只发一次，绝不重试；5xx/非JSON/响应丢失=结果未明 → exit 9 交批末回读裁决）----
const tS = Date.now();
let sv = null;
if (process.env.MANJU_SIM_5XX === '1') {
  log('[manju] MANJU_SIM_5XX 演练档：跳过 save POST，模拟 502 响应（零保存）');
  sv = { status: 502, raw: 'Bad Gateway' };
} else {
  sv = jParse(await jf(`/api/ebp/macro_asset/platform_dpa/product/save?ebpid=${EBPID}`, payload));
}
if (sv && sv.j && sv.j.code === 0) { log(`[manju] 保存 ok ${Date.now() - tS}ms`); }
else if (!sv || !sv.j || (Number(sv.status) || 0) >= 500)
  die(9, `[manju] 保存结果未明(5xx/非JSON/响应丢失): ${JSON.stringify(sv).slice(0, 400)} — 禁直接重跑，批末回读裁决`);
else die(7, `[manju] 保存被拒(业务拒绝 code≠0): ${JSON.stringify(sv).slice(0, 400)}`);

// ---- ⑦ 批量档 SKIP_CHECK=1：保存即走，批末由 manju-batch.mjs 统一回查 ----
if (process.env.SKIP_CHECK === '1') {
  console.log(JSON.stringify({
    短剧名: info.name, 专辑ID: ALBUM,
    投放载体: '端原生组件',
    商品类目: [info.category?.firstCategory?.name, info.category?.subCategory?.name, info.category?.ThirdCategory?.name].join('/'),
    版权方: FIXED.copyrightOwner,
    男女频: String(info.playletGender) === '2' ? '女频' : String(info.playletGender) === '1' ? '男频' : String(info.playletGender ?? ''),
    变现模式: FIXED.hasPaidContent,
    结果: '已保存(待批末回查)',
  }));
  await closeTab();
  process.exit(0);
}

// ---- ⑦ 回查裁决（productName 索引滞后兜底：无过滤页1 精确名；6 轮×10s）----
const tV = Date.now();
let row = null;
for (let i = 0; i < 6 && !row; i++) {
  const a = jParse(await jf(`/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}`, listBody));
  row = (((a && a.j && a.j.data && a.j.data.dpaProducts) || []).find(x => String(x.name || '').trim() === info.name.trim())) || null;
  if (!row) {
    const b = jParse(await jf(`/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}`, { platformId: LIB, pageSize: 50, page: 1, reviewStatus: '0' }));
    row = (((b && b.j && b.j.data && b.j.data.dpaProducts) || []).find(x => String(x.name || '').trim() === info.name.trim())) || null;
  }
  if (!row && i < 5) { log(`[manju] 回查第${i + 1}轮未命中，10s 后再查…`); await sleep(10000); }
}
if (!row) die(8, `[manju] 保存成功但回查未命中（${Date.now() - tV}ms）——禁重跑防重复行，请人工核对库「${LIB_NAME}」`);
log(`[manju] 回查命中 productID=${row.productID}（${Date.now() - tV}ms）`);

const contract = {
  短剧名: row.name, 专辑ID: ALBUM, 商品ID: String(row.productID),
  投放载体: '端原生组件',
  商品类目: [row.category?.firstCategory?.name, row.category?.subCategory?.name, row.category?.ThirdCategory?.name].join('/'),
  版权方: row.profession?.copyrightOwner ?? '',
  男女频: String(row.profession?.playletGender) === '2' ? '女频' : String(row.profession?.playletGender) === '1' ? '男频' : String(row.profession?.playletGender ?? ''),
  变现模式: row.profession?.hasPaidContent ?? '',
  集数: row.profession?.playletNum ?? '', 时长: row.profession?.playletDuration ?? '', 起始解锁集: row.profession?.startPayPlaylet ?? '',
  专辑ID落位: row.profession?.playletId ?? '', 媒资ID: row.profession?.compassId ?? '',
  结果: '成功',
};
console.log(JSON.stringify(contract));
await closeTab();
process.exit(0);
