#!/usr/bin/env node
// runner/cl-unitprobe6.mjs —— 第六阶段·单元跑前双探针（2026-11-14 作者裁决①②③：去人工勾选，平台真值裁决）
// 用法: CL_PORT=9251 CL_NAME=<组名> CL_KW=<图文KW> CL_EXPECT=<张数> [CL_TAB_URL_MATCH=…] node runner/cl-unitprobe6.mjs
// 探两值（全只读、零写入）：
//   ① 组是否已建：POST /Toutiao/Carousel/list {file_name} → 精确匹配且未删 → {exists,id,imgs}
//      （已建 → 直接返回，不再探图——「已建组就显示完成」短路省时）
//   ② 图是否全在库（逐序号严判，裁决③）：POST /Material/Manage/lists 按 CL_KW 搜全（与 cl-group6 真行取数同口径）
//      → filter `^\d{2}-` 且含 KW → 按序号 01..EXPECT 每序号恰 1 行才算 complete（宁漏判为「不全」走正常上传，禁误判）
// 契约: stdout 单行 JSON {"ok":true,"group":{...}|null,"imgs":{...}|null}；进度日志全在 stderr
// 退出码: 0 探明（无论结果）；2 端口DOWN/无标签/API异常/通道挂死；3 登录失效；4 用法错（缺 CL_NAME）
// 纪律: 纯只读（只 list 查询），禁任何写操作；页内 fetch 经 CDP ev → 与双槽共用同一把信号量（l6-cdpsem）。

const NAME = String(process.env.CL_NAME || '').trim();
const KW = String(process.env.CL_KW || '').trim();
const EXPECT = Math.max(1, parseInt(process.env.CL_EXPECT || '35', 10) || 35);
const PORT = process.env.CL_PORT || '9251';
const TAB_MATCH = process.env.CL_TAB_URL_MATCH || '';
if (!NAME) { console.error('用法: CL_NAME=<组名> node runner/cl-unitprobe6.mjs'); process.exit(4); }

const { acquire: semAcquire, release: semRelease } = await import('./l6-cdpsem.mjs');

// ── CDP 连接（精简自 cl-upload6：精确 tab → 无则新建 → 任意 cl tab；5s 体检，不通快速失败 exit 2） ──
const okPort = await fetch(`http://127.0.0.1:${PORT}/json/version`).then(r => r.ok).catch(() => false);
if (!okPort) { console.error(`[probe] 端口 ${PORT} DOWN`); process.exit(2); }
const matchTabUrl = u => {
  if (!TAB_MATCH) return false;
  try { return String(u || '').includes(TAB_MATCH); } catch { return false; }
};
const newTab = async url => {
  const u = `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`;
  let r = await fetch(u).catch(() => null);
  if (r && r.status === 405) r = await fetch(u, { method: 'PUT' }).catch(() => null);   // 新版 Chrome /json/new 收 PUT
  if (!r || !r.ok) throw new Error(`新建tab失败 http=${r ? r.status : 'ERR'}`);
  return r.json();
};
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://'));
let tab = TAB_MATCH
  ? pages.find(p => matchTabUrl(p.url))
  : (pages.find(p => (p.url || '').includes('material/common/material/create'))
     || pages.find(p => /^https:\/\/cl\.mobgi\.com\//.test(p.url || '')));
if (!tab && TAB_MATCH) {
  try { tab = await newTab('https://cl.mobgi.com/material/common/material/create'); console.error('  [tab] 无匹配标签 → 新建 upload 页'); }
  catch (e) { console.error('  [tab] ' + String(e.message || e)); process.exit(2); }
}
if (!tab) { console.error('[probe] 无 cl.mobgi.com 标签'); process.exit(2); }

let ws, seq = 0; const pend = new Map();
try {
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('ws 握手 5s 超时')), 5000); ws.onopen = () => { clearTimeout(to); res(); }; ws.onerror = () => { clearTimeout(to); rej(new Error('WS连接失败')); }; });
} catch (e) { console.error('[probe] 连接失败: ' + String(e.message || e)); process.exit(2); }
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const sendRaw = (m, p = {}, toMs = 60000) => new Promise((res, rej) => {
  const i = ++seq;
  const to = setTimeout(() => { pend.delete(i); const er = new Error(`CDP ${m} ${toMs}ms 无响应`); er.cdpTimeout = true; rej(er); }, toMs);
  pend.set(i, r => { clearTimeout(to); res(r); });
  try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (er) { clearTimeout(to); pend.delete(i); rej(er); }
});
// 2026-11-14 方案A：send 亦经信号量（覆盖体检等裸调用点）；ev 持锁期间重入=depth++ 不自锁
const send = async (m, p = {}, toMs = 60000) => { await semAcquire(); try { return await sendRaw(m, p, toMs); } finally { semRelease(); } };
// 页内 fetch（经信号量：与 upload/group 双槽串行，防争抢；锁在 race 计时器之前拿 → 等锁不计入超时）
async function ev(js, ms = 45000) {
  await semAcquire();
  let to = null;
  try {
    const timeout = new Promise(res => { to = setTimeout(() => res({ __to: true }), ms); });
    const r = await Promise.race([
      send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }, ms + 2000),
      timeout,
    ]);
    if (r.__to) { const e = new Error('页内表达式超时(' + ms + 'ms)——页活接口慢/争抢，非通道挂死'); e.cdpTimeout = false; throw e; }
    if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200));
    return r.result?.result?.value;
  } finally { clearTimeout(to); semRelease(); }
}
// 通道体检（5s 1+1；探针不做重自愈，快速失败交编排分型）
try {
  const h = await send('Runtime.evaluate', { expression: '1+1', awaitPromise: true, returnByValue: true }, 5000);
  if (h?.result?.result?.value !== 2) throw new Error('1+1 无响应');
} catch (e) { console.error('[probe] CDP 通道挂死（5s 体检不过）: ' + String(e.message || e)); ws.close(); process.exit(2); }

const pageFetch = async (url, body, ms) => ev(`(async()=>{
  try{
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const tok=localStorage.getItem("qf_token")||''; if(tok) h["Qf-Access-Token"]=tok;
    const r=await fetch(${JSON.stringify(url)},{method:"POST",headers:h,credentials:"include",body:JSON.stringify(${JSON.stringify(body)})});
    const t=await r.text();
    return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,400);}})()});
  }catch(e){return JSON.stringify({err:String(e)})}})()`, ms);

const die = (code, msg) => { console.error(msg); try { ws.close(); } catch {} process.exit(code); };
const parseResp = raw => {
  let j = null; try { j = JSON.parse(raw); } catch {}
  if (!j) return { error: '响应不可解析: ' + String(raw).slice(0, 200) };
  if (j.err) return { error: j.err };
  const b = j.body;
  if (!b) return { error: '空响应 http=' + j.http };
  if (b.code === -10002) return { login: true };
  if (b.code !== 0) return { error: `API异常 code=${b.code} ${String(b.message || '').slice(0, 150)}` };
  return { data: b.data || {} };
};

console.error(`[probe] 「${NAME}」双探针开始（EXPECT=${EXPECT}${KW ? ' KW=' + KW : ''}）`);

// ── ① 组按名查（裁决②平台真值；已建 → 短路返回，不探图） ──
// 2026-11-18 exit7 RCA 步骤6：组按名查加重试（缺省 3 次、间隔 2000ms，任一命中即短路；全未中才判 exists=false）
//   —— 防「save 成功但索引/查询瞬时未落地」时漏检 → 上游误判组未建 → 补跑重复建同名组。
let group = null;
{
  const RC_N = Math.max(1, Number(process.env.CL_GRP_RETRY || 3));
  const RC_GAP = Math.max(0, Number(process.env.CL_GRP_RETRY_GAP || 2000));
  let attempts = 0, lastScanned = 0, lastErr = null;
  for (let attempt = 1; attempt <= RC_N; attempt++) {
    attempts = attempt;
    const raw = await pageFetch('https://cli1.mobgi.com/Toutiao/Carousel/list', { page: 1, page_size: 50, file_name: NAME }).catch(e => JSON.stringify({ err: String(e.message || e) }));
    const p = parseResp(raw);
    if (p.login) die(3, '[probe] 登录失效（-10002）→ exit 3（跑 cl-keepalive 换票后重试）');
    if (p.error) { lastErr = p.error; if (attempt < RC_N) { console.error(`  ↻ 第${attempt}轮组查询失败（${p.error}）→ ${RC_GAP}ms 后重试`); if (RC_GAP) await new Promise(r => setTimeout(r, RC_GAP)); continue; } die(2, '[probe] 组查询失败 → exit 2: ' + p.error); }
    const rows = Array.isArray(p.data.list) ? p.data.list : [];
    lastScanned = rows.length;
    const hit = rows.find(r => String(r.file_name) === NAME && !Number(r.is_delete));   // 接口是模糊过滤 → 本地精确匹配 + 排除已删
    if (hit) {
      group = { exists: true, id: Number(hit.id) || null, imgs: Array.isArray(hit.images) ? hit.images.length : null, attempts };
      console.error(`  ✓ 组已建：id=${group.id} imgs=${group.imgs}（第${attempt}轮命中${attempt > 1 ? '（重试后命中，防漏检）' : ''}；短路，不再探图）`);
      break;
    }
    lastErr = null;
    if (attempt < RC_N) { console.error(`  ↻ 第${attempt}轮组未建（接口返回 ${rows.length} 条无精确同名未删行）→ ${RC_GAP}ms 后重试（防索引延迟漏检）`); if (RC_GAP) await new Promise(r => setTimeout(r, RC_GAP)); }
  }
  if (!group) group = { exists: false, id: null, imgs: null, scanned: lastScanned, attempts };
  if (!group.exists) console.error(`  ○ 组未建（${attempts} 轮均无精确同名未删行，末轮返回 ${lastScanned} 条${lastErr ? ' 末错=' + lastErr : ''}）→ 继续探图`);
}

// ── ② 图逐序号严判（裁决③；仅组未建时跑）──
//    与 cl-group6 步5.5/真行取数同构：先按 KW 严判；KW 撞车/搜不到（多书共用 KW 段实证 65 行）→ 降级按 CL_NAME 重判
//    （组名=文件名基准，唯一标识本单元；后端 API 无「≤2空格词」限制，含空格组名可直搜）。两词都不 complete → 才判不全。
let imgs = null;
if (!group.exists) {
  const strictCheck = async kw => {
    // 与 cl-group6 真行取数同口径：按 kw 搜全（page_size=500 单页；短页即停语义由 total_page 兜底）、filter `^\d{2}-` 且含 kw
    const raw = await pageFetch('https://cli1.mobgi.com/Material/Manage/lists', {
      search_type: 'name', search_keyword: kw, app_id: [], script_ids: [], requirement_ids: [], frame_ids: [], playlet_id: '',
      audit_status: '', keyword: '', special_id: '', group_id: '', sources: [], origin_type: '', material_type: '', is_deactivate: '',
      is_copy: '', file_direction: '', toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '', gdt_reject: '', kuaishou_reject: '',
      ucx_reject: '', localads_reject: '', media_project_id: [], manage_status: '', system_label_ids: [], label_ids: [],
      person_label_ids: [], video_duration_range: [], qianchuan_universe: { reject_reg: '>=' }, day_time: 7, creative_users: '',
      make_users: '', shoot_user_id: [], performer_user_id: [], dub_user_id: [], screencap_user_id: [], producer_user_id: [],
      script_user_id: [], dataFilter: [], ad_rel: {}, page_size: 500, total_count: 0, order_type: 'ASC', order_filed: 'create_time',
      sort_platform: 'all_media', req_page_source: 'common_material_list',
    }, 50000).catch(e => JSON.stringify({ err: String(e.message || e) }));
    const p = parseResp(raw);
    if (p.login) die(3, '[probe] 登录失效（-10002）→ exit 3');
    if (p.error) die(2, '[probe] 图查询失败 → exit 2: ' + p.error);
    const rows = (Array.isArray(p.data.list) ? p.data.list : []).filter(r => /^\d{2}-/.test(String(r.material_name || '')) && String(r.material_name).includes(kw));
    const bySeq = {};
    for (const r of rows) { const sq = String(r.material_name).slice(0, 2); (bySeq[sq] = bySeq[sq] || []).push(r); }
    const want = Array.from({ length: EXPECT }, (_, i) => String(i + 1).padStart(2, '0'));
    const missing = want.filter(n => !(bySeq[n] || []).length);
    const dup = want.filter(n => (bySeq[n] || []).length > 1);
    return { kw, complete: !missing.length && !dup.length, found: want.length - missing.length, missing, dup, kwRows: rows.length };
  };
  // 与 cl-group6 步5.5 同构（2026-11-18 症状2根治·步骤7 strictCheck 候选链同步）：候选链 KW→NAME→SUBJ，
  // 首个 complete 者当选；都不 complete → 沿用现行为（报 found/dup → 正常上传，宁漏判不误判契约不变）。
  // SUBJ 命中后行数=本单元图数≤500，顺带消掉现 KW 路 page_size=500 单页截断（命中行=500）盲区。
  const SUBJ = NAME.replace(/-\d+-\d{6}-图文(?:-新)?$/, '');
  const chain = [KW, NAME, SUBJ].filter((v, i, a) => v && a.indexOf(v) === i);
  let r1 = null;
  for (const kwCand of chain) {
    const r = await strictCheck(kwCand);
    if (!r1) r1 = r;
    else if (r.complete && !r1.complete) {
      console.error(`  ⚠ 「${r1.kw}」严判不全（缺=${r1.missing.join(',') || '无'} 撞=${r1.dup.slice(0, 5).join(',') || '无'} 命中行=${r1.kwRows}）→ 降级按「${r.kw}」重判`);
      r1 = r;
    } else if (!r1.complete && r.found > r1.found) {
      console.error(`  重判（${r.kw}）：${r.found}/${EXPECT} ${r.complete ? '齐全✓' : `缺=${r.missing.join(',') || '无'} 撞=${r.dup.slice(0, 5).join(',') || '无'}`}`);
      r1 = r;
    }
    if (r1.complete) break;
  }
  if (!r1) r1 = { kw: '(缺)', complete: false, found: 0, missing: [], dup: [], kwRows: 0 };
  imgs = { complete: r1.complete, found: r1.found, expect: EXPECT, missing: r1.missing.slice(0, 10), dup: r1.dup.slice(0, 10), kwRows: r1.kwRows, judgedBy: r1.kw };
  console.error(`  ${imgs.complete ? '✓' : '○'} 图严判（按「${imgs.judgedBy}」）：${imgs.found}/${EXPECT} 序号齐全${imgs.missing.length ? ' 缺=' + imgs.missing.join(',') : ''}${imgs.dup.length ? ' 撞=' + imgs.dup.slice(0, 5).join(',') + (imgs.dup.length > 5 ? '…' : '') : ''}（命中行=${imgs.kwRows}）`);
}

console.log(JSON.stringify({ ok: true, group, imgs }));
try { ws.close(); } catch {}
process.exit(0);
