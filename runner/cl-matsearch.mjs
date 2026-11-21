// runner/cl-matsearch.mjs —— L4 选素材·创意云素材库检索/核验/条目构造（P2.5 生产工具；只读零写入）
// 契约真源: docs/superpowers/specs/2026-11-17-L4自动提交广告-design.md §9.1
//
// 用法: node runner/cl-matsearch.mjs <port> <search 关键词|check 素材名|entry material_id|group 关键词 [书名]> [day_time]
//   search <关键词>  按书名/关键词检索（人工闸双路之①「按书名提示候选」）→ 候选行（id/名/时长/创建）
//   check  <素材名>  精确名存在性核验（双路之②「用户给素材名」）→ 命中行 + 33 字段条目
//   entry  <id>      按 material_id 取 detail 行 → 33 字段 materials 条目（入队用；不存在=found:false）
//   group  <关键词> [书名]  2026-11-20 P2：L6 图文素材组（Carousel）检索 → 组行（id/组名/图片数/创建时间/匹配来源）
//
// stdout=单行 JSON；进度日志全在 stderr。
// 退出码：0 成功（含 found:false）／1 连接或用法／2 接口失败／3 未登录
import { materialSearchBody } from './cl-material-query.mjs';
import { carouselLookup } from './cl-carousel.mjs';
import { buildMaterialEntry } from './cl-submit-api.mjs';

const [portArg, mode, kwArg, dayArg] = process.argv.slice(2);
const PORT = +(portArg || process.env.CL_PORT || 9225);
const DAY = String(dayArg ?? '7');
if (!['search', 'check', 'entry', 'carousel-search', 'carousel-check', 'group'].includes(mode) || !kwArg) {
  console.error('用法: node runner/cl-matsearch.mjs <port> <search 关键词|check 素材名|entry material_id> [day_time]');
  process.exit(1);
}

const base = `http://127.0.0.1:${PORT}`;
let pages;
try { pages = (await (await fetch(`${base}/json`)).json()).filter(x => x.type === 'page'); }
catch (e) { console.error(`[${PORT}] CDP 不可达: ${String(e)}`); process.exit(1); }
const isBusinessPage = url => /^https:\/\/cl\.mobgi\.com(?:\/|$)/.test(url || '');
const t = pages.find(p => isBusinessPage(p.url)) || pages[pages.length - 1];
if (!t) { console.error(`[${PORT}] 无页面`); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (e, ms = 60000) => {
  const r = await Promise.race([
    send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }),
    new Promise(r2 => setTimeout(() => r2({ timeout: true }), ms)),
  ]);
  if (r && r.timeout) throw new Error('ev 超时');
  if (r.error || r.result?.exceptionDetails) throw new Error('创量页面执行失败，请检查业务页是否已切换或关闭');
  return r.result?.result?.value;
};
const J = s => { try { return JSON.parse(s); } catch { return null; } };
// 2026-11-17 硬闸（假 found:false 误报实锤）：code 非 0/200（尤其 -10002=会话失效与未登录同码）→ 报错退出，
//   ⛔ 禁把会话失效当「搜到 0 条/素材不存在」返回——存在性核验的假阴性比假阳性更危险。
const badCode = j => !!(j && j.code !== undefined && j.code !== 0 && j.code !== 200);
const guardWhy = (seg, j, raw) => `${seg}失败` + (j && j.code === -10002 ? '（code -10002=会话失效，禁判素材不存在；先 mobgi-login 续登）' : '') + '：' + String(raw).slice(0, 200);

// 会话就绪：页面须在 mobgi 域（fetch 跨域会被 CORS 挡）；不在则导航创编页（非业务写入）
const href = await ev('location.href');
if (!isBusinessPage(href)) {
  console.error(`[导航] 当前页 ${String(href).slice(0, 60)} 非 mobgi 域 → 导航创编页`);
  await send('Page.enable');
  await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' });
  await new Promise(r => setTimeout(r, 6000));
}

/** 页内 POST（cli1 直连，plain 头——素材接口非 envelope 家族，禁加 Content-Encoding 假头） */
const apiPost = (path, body, inspect = false) => ev(`(async()=>{
  try{
    if (location.origin !== 'https://cl.mobgi.com') return JSON.stringify({__err:'创量业务页未就绪'});
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const token=localStorage.getItem("qf_token"); if(token) h["Qf-Access-Token"]=token;
    const r=await fetch("https://cli1.mobgi.com${path}",{method:"POST",headers:h,credentials:"include",body:${JSON.stringify(JSON.stringify(body))}});
    const text=await r.text();
    if (${inspect}) return {status:r.status, type:(r.headers.get('content-type') || '').split(';')[0], text};
    return text;
  }catch(e){ return JSON.stringify({__err:String(e).slice(0,200)}); }
})()`);

const pickLite = r => ({
  material_id: r.material_id, material_name: r.material_name, material_type: r.material_type,
  video_duration: r.video_duration, width: r.width, height: r.height,
  create_time: r.create_time, file_md5: r.file_md5, audit_status: r.audit_status,
});

// ── 2026-11-20 P2：图文组（Carousel）检索（只读）─────────────────────────────
//   查询=POST /Toutiao/Carousel/list {file_name:<词>}（接口模糊过滤）；本地精确字符串判定 + !is_delete；
//   匹配来源三类（2026-11-20 作者验收口径）：组名=书名（file_name 等值）/ 组名含KW（含检索词）/ 组名含SUBJ（含书名主体）。
//   SUBJ=书名去《》与标点主体（同 L6「书名主体」口径方向）；-10002 硬闸（会话失效禁判 0 条）；分页扫全 + 索引延迟重试。
const subjOf = s => String(s || '').replace(/[《》〈〉「」【】（）()，。！？、；：""''…—\-\s]/g, '');
const GROUP_RETRY = Math.max(1, Number(process.env.CL_GRP_RETRY || 3));
const GROUP_RETRY_GAP = Math.max(0, Number(process.env.CL_GRP_RETRY_GAP || 2000));
const groupList = async (term) => {
  // 2026-11-21 作者令「在本地素材这里去检索」：请求体对齐创量「批量选素材→素材类型图文→素材分配方式全部相同→本地素材」
  //   弹层实捕黄金体（同端点 /Toutiao/Carousel/list；media_account_id 实测非作用域=0/缺省/任意值同结果 → 传 0；
  //   report_media_type='toutiao_oc' + search_field/search_type/search_keyword 照 UI）。原最小体 {page,page_size,file_name} 退役。
  // 检索词变体容错：书名带《》等包裹符时接口模糊过滤恒 0 行（实测）→ 去书名号变体同搜、首变体命中即用。
  const variants = [...new Set([term, String(term).replace(/[《》〈〉「」【】]/g, '')])].filter(Boolean);
  const merged = new Map();   // id → row
  for (const vt of variants) {
    // 单词扫全（分页 ≤20 页 × 100）；空结果加重试（防索引延迟漏检——cl-unitprobe6 同款口径）
    for (let attempt = 1; attempt <= GROUP_RETRY; attempt++) {
      const rows = [];
      let total = 0, code = null;
      for (let page = 1; page <= 20; page++) {
        const raw = await apiPost('/Toutiao/Carousel/list', {
          file_name: '', media_account_id: 0, cate_ids: [], owner_user_id: '',
          page, page_size: 100, total_count: 0,
          search_field: 'file_name', search_type: 'like', search_keyword: vt,
          report_media_type: 'toutiao_oc',
        });
        const j = J(raw);
        if (!j || j.__err || badCode(j)) {
          if (j && j.code === -10002) { console.error(guardWhy('组检索', j, raw)); process.exit(3); }
          code = j && j.code; break;
        }
        const d = j.data || {};
        const list = d.list || [];
        rows.push(...list);
        total = (d.page_info && d.page_info.total_count) ?? rows.length;
        if (!list.length || rows.length >= total) break;
      }
      if (rows.length) {
        for (const r of rows) { const id = Number(r.id) || 0; if (!merged.has(id)) merged.set(id, r); }
        break;
      }
      if (attempt < GROUP_RETRY) {
        console.error(`  ↻ 组检索「${vt}」第${attempt}轮 0 行${code != null ? '（code=' + code + '）' : ''} → ${GROUP_RETRY_GAP}ms 后重试（防索引延迟漏检）`);
        if (GROUP_RETRY_GAP) await new Promise(r => setTimeout(r, GROUP_RETRY_GAP));
      }
    }
    if (merged.size) break;   // 变体顺序优先：首变体命中即返回（去书名号变体仅兜底）
  }
  return [...merged.values()];
};


let out;
if (mode.startsWith('carousel-')) {
  try {
    out = await carouselLookup(async body => {
      const reply = await apiPost('/Toutiao/Carousel/list', body, true);
      if (typeof reply === 'string') {
        const why = J(reply)?.__err;
        throw new Error(why === '创量业务页未就绪' ? why : '图文请求未取得响应，请检查创量业务页与网络连接');
      }
      if (!reply) throw new Error('图文请求未取得页面执行结果');
      const status = reply.status;
      const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(reply.type) ? reply.type : '未知类型';
      if (status === 401) throw Object.assign(new Error('图文接口要求登录（HTTP 401）'), { exit: 3 });
      if (status < 200 || status >= 300) throw new Error('图文接口请求失败（HTTP ' + status + '，' + type + '）');
      const result = J(reply.text);
      if (result?.code == null) {
        const reason = !reply.text?.trim() ? '空响应' : result == null ? '未取得有效 JSON 对象' : '响应缺少业务码';
        throw new Error('图文检索失败：' + reason + '（HTTP ' + status + '，' + type + '）');
      }
      return result;
    }, kwArg, {
      search: mode === 'carousel-search', id: dayArg,
    });
  } catch (error) { console.error(error.message); process.exit(error.exit || 2); }
} else if (mode === 'search') {
  const raw = await apiPost('/Material/Manage/lists', materialSearchBody(kwArg,DAY));
  const j = J(raw);
  if (!j || j.__err || badCode(j)) { console.error(guardWhy('检索', j, raw)); process.exit(j && j.code === -10002 ? 3 : 2); }
  const d = j.data || (j.body && j.body.data) || {};
  const all = d.list || [];
  // 2026-11-20 P1 素材抓取优化（作者令）：白名单 material_type==='video'——单张图片素材直接过滤不展示；
  //   total=过滤后计数，附 filteredImages（单图滤除数）+ unknownTypes（非 video 非 image 计数，只留痕禁放行）。
  //   逃生位：CL_MAT_IMG_FILTER=0 停用过滤（快速回滚）。
  const FILTER_ON = process.env.CL_MAT_IMG_FILTER !== '0';
  const list = FILTER_ON ? all.filter(r => r.material_type === 'video') : all;
  const filteredImages = FILTER_ON ? all.filter(r => r.material_type === 'image').length : 0;
  const unknownTypes = FILTER_ON ? all.filter(r => r.material_type !== 'video' && r.material_type !== 'image').length : 0;
  out = { ok: true, mode, kw: kwArg, day: DAY, total: list.length, filteredImages, unknownTypes, candidates: list.map(pickLite) };
} else if (mode === 'check') {
  // 精确名核验：search 后精确名过滤；命中 → detail 取条目（存在性确认）
  const raw = await apiPost('/Material/Manage/lists', materialSearchBody(kwArg,DAY));
  const j = J(raw);
  if (!j || j.__err || badCode(j)) { console.error(guardWhy('检索', j, raw)); process.exit(j && j.code === -10002 ? 3 : 2); }
  const list = (j.data && j.data.list) || [];
  const hit = list.find(r => (r.material_name || '') === kwArg);
  if (!hit) {
    // 2026-11-20 P2：rejected 枚举化（not-found / single-image / group-not-found / group-deleted）
    const total = j.data?.page_info?.total_count;
    const exactLookupComplete = Array.isArray(j.data?.list) &&
      (total == null ? list.length < 100 : Number(total) <= list.length);
    out = { ok: true, mode, name: kwArg, found: false, rejected: 'not-found', note: '素材库无精确命中标', exactLookupComplete, near: list.slice(0, 5).map(pickLite) };
  }
  else if (hit.material_type === 'image' && process.env.CL_MAT_IMG_FILTER !== '0') {
    // 2026-11-20 P1：单图明确拒绝、不产 entry（白名单 video；CL_MAT_IMG_FILTER=0 逃生）
    out = { ok: true, mode, name: kwArg, found: false, rejected: 'single-image', note: '单张图片素材不入提交队列', row: pickLite(hit) };
  }
  else {
    const dRaw = await apiPost('/Material/Manage/detail', { material_id: hit.material_id });
    const dj = J(dRaw);
    const row = dj && dj.data && (dj.data.material_id ? dj.data : ((dj.data.list || [])[0] || null));
    out = row
      ? { ok: true, mode, name: kwArg, found: true, row: pickLite(row), entry: buildMaterialEntry(row) }
      : { ok: false, mode, name: kwArg, found: false, error: 'detail 无行（检索命中但详情缺失）' };
  }
} else if (mode === 'entry') {
  const mid = Number(kwArg);
  if (!Number.isFinite(mid)) { console.error('entry 档须传 material_id 数字'); process.exit(1); }
  const dRaw = await apiPost('/Material/Manage/detail', { material_id: mid });
  const dj = J(dRaw);
  if (!dj || dj.__err || badCode(dj)) { console.error(guardWhy('detail', dj, dRaw)); process.exit(dj && dj.code === -10002 ? 3 : 2); }
  const row = dj.data && (dj.data.material_id ? dj.data : ((dj.data.list || [])[0] || null));
  if (row && row.material_type === 'image' && process.env.CL_MAT_IMG_FILTER !== '0') {
    // 2026-11-20 P1：单图明确拒绝、不产 entry（白名单 video；CL_MAT_IMG_FILTER=0 逃生）
    out = { ok: true, mode, material_id: mid, found: true, rejected: 'single-image', note: '单张图片素材不入提交队列', row: pickLite(row) };
  } else
  out = row
    ? { ok: true, mode, material_id: mid, found: true, row: pickLite(row), entry: buildMaterialEntry(row) }
    : { ok: true, mode, material_id: mid, found: false, rejected: 'not-found', note: '素材库无此 material_id' };
} else if (mode === 'group') {
  // ── 2026-11-20 P2：图文组检索（Carousel/list；只读；feature flag CL_MAT_GROUP_FILTER=0 停用） ──
  if (process.env.CL_MAT_GROUP_FILTER === '0') {
    out = { ok: true, mode, disabled: true, kw: kwArg, total: 0, groups: [], note: '图文组检索已停用（CL_MAT_GROUP_FILTER=0）' };
  } else {
    const book = String(dayArg && dayArg !== '7' ? dayArg : '') || '';   // 4th 位=书名（组名=书名/含SUBJ 判据）；缺省仅按 KW
    const terms = [...new Set([kwArg, book].filter(Boolean))];
    const seen = new Map();   // id → row（多词去重）
    for (const term of terms) {
      for (const r of await groupList(term)) {
        const id = Number(r.id) || 0;
        if (!seen.has(id)) seen.set(id, r);
      }
    }
    const subj = subjOf(book || kwArg);
    const groups = [];
    let deleted = 0;
    for (const r of seen.values()) {
      const fname = String(r.file_name || '');
      if (Number(r.is_delete)) { deleted++; continue; }   // !is_delete 过滤（P0-B 口径）
      // 匹配来源三类（2026-11-20 作者验收口径）：组名=书名 / 组名含KW / 组名含SUBJ（书名主体，双侧去标点比对）
      let match = null;
      if ((book && fname === book) || fname === kwArg) match = '组名=书名';
      else if (fname.includes(kwArg)) match = '组名含KW';
      else if (subj && subjOf(fname).includes(subj)) match = '组名含SUBJ';
      if (!match) continue;   // 本地精确字符串判定：不匹配三类的模糊命中不收
      groups.push({
        group_id: Number(r.id) || null, file_name: fname,
        images: Array.isArray(r.images) ? r.images.length : 0,
        create_time: String(r.create_time || ''), match,
      });
    }
    out = { ok: true, mode, kw: kwArg, book: book || null, total: groups.length, deletedFiltered: deleted, groups };
  }
}

console.log(JSON.stringify(out));
ws.close(); process.exit(0);
