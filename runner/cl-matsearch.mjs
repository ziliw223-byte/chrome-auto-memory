// runner/cl-matsearch.mjs —— L4 选素材·创意云素材库检索/核验/条目构造（P2.5 生产工具；只读零写入）
// 契约真源: docs/superpowers/specs/2026-11-17-L4自动提交广告-design.md §9.1
//
// 用法: node runner/cl-matsearch.mjs <port> <search 关键词|check 素材名|entry material_id> [day_time]
//   search <关键词>  按书名/关键词检索（人工闸双路之①「按书名提示候选」）→ 候选行（id/名/时长/创建）
//   check  <素材名>  精确名存在性核验（双路之②「用户给素材名」）→ 命中行 + 33 字段条目
//   entry  <id>      按 material_id 取 detail 行 → 33 字段 materials 条目（入队用；不存在=found:false）
//
// stdout=单行 JSON；进度日志全在 stderr。
// 退出码：0 成功（含 found:false）／1 连接或用法／2 接口失败／3 未登录
import { carouselLookup } from './cl-carousel.mjs';
import { buildMaterialEntry } from './cl-submit-api.mjs';

const [portArg, mode, kwArg, dayArg] = process.argv.slice(2);
const PORT = +(portArg || process.env.CL_PORT || 9225);
const DAY = String(dayArg ?? '7');
if (!['search', 'check', 'entry', 'carousel-search', 'carousel-check'].includes(mode) || !kwArg) {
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

const SEARCH_BODY = (kw) => ({
  search_type: 'name', search_keyword: kw, app_id: [], script_ids: [], requirement_ids: [], frame_ids: [], playlet_id: '',
  audit_status: '', keyword: '', special_id: '', group_id: '', sources: [], origin_type: '', material_type: '',
  is_deactivate: '', is_copy: '', file_direction: '', toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '',
  gdt_reject: '', kuaishou_reject: '', ucx_reject: '', localads_reject: '', media_project_id: [], manage_status: '',
  system_label_ids: [], label_ids: [], person_label_ids: [], video_duration_range: [], qianchuan_universe: { reject_reg: '>=' },
  day_time: DAY, creative_users: '', make_users: '', shoot_user_id: [], performer_user_id: [], dub_user_id: [],
  screencap_user_id: [], producer_user_id: [], script_user_id: [], dataFilter: [], ad_rel: {},
  page: 1, page_size: 100, total_count: 0, order_type: 'DESC', order_filed: 'create_time',
  sort_platform: 'all_media', req_page_source: 'common_material_list',
});

const pickLite = r => ({
  material_id: r.material_id, material_name: r.material_name, material_type: r.material_type,
  video_duration: r.video_duration, width: r.width, height: r.height,
  create_time: r.create_time, file_md5: r.file_md5, audit_status: r.audit_status,
});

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
  const raw = await apiPost('/Material/Manage/lists', SEARCH_BODY(kwArg));
  const j = J(raw);
  if (!j || j.__err || badCode(j)) { console.error(guardWhy('检索', j, raw)); process.exit(j && j.code === -10002 ? 3 : 2); }
  const d = j.data || (j.body && j.body.data) || {};
  const list = d.list || [];
  out = { ok: true, mode, kw: kwArg, day: DAY, total: (d.page_info && d.page_info.total_count) ?? list.length, candidates: list.map(pickLite) };
} else if (mode === 'check') {
  // 精确名核验：search 后精确名过滤；命中 → detail 取条目（存在性确认）
  const raw = await apiPost('/Material/Manage/lists', SEARCH_BODY(kwArg));
  const j = J(raw);
  if (!j || j.__err || badCode(j)) { console.error(guardWhy('检索', j, raw)); process.exit(j && j.code === -10002 ? 3 : 2); }
  const list = (j.data && j.data.list) || [];
  const hit = list.find(r => (r.material_name || '') === kwArg);
  if (!hit) {
    const total = j.data?.page_info?.total_count;
    const exactLookupComplete = Array.isArray(j.data?.list) &&
      (total == null ? list.length < 100 : Number(total) <= list.length);
    out = { ok: true, mode, name: kwArg, found: false, exactLookupComplete, near: list.slice(0, 5).map(pickLite) };
  }
  else {
    const dRaw = await apiPost('/Material/Manage/detail', { material_id: hit.material_id });
    const dj = J(dRaw);
    const row = dj && dj.data && (dj.data.material_id ? dj.data : ((dj.data.list || [])[0] || null));
    out = row
      ? { ok: true, mode, name: kwArg, found: true, row: pickLite(row), entry: buildMaterialEntry(row) }
      : { ok: false, mode, name: kwArg, found: false, error: 'detail 无行（检索命中但详情缺失）' };
  }
} else {
  const mid = Number(kwArg);
  if (!Number.isFinite(mid)) { console.error('entry 档须传 material_id 数字'); process.exit(1); }
  const dRaw = await apiPost('/Material/Manage/detail', { material_id: mid });
  const dj = J(dRaw);
  if (!dj || dj.__err || badCode(dj)) { console.error(guardWhy('detail', dj, dRaw)); process.exit(dj && dj.code === -10002 ? 3 : 2); }
  const row = dj.data && (dj.data.material_id ? dj.data : ((dj.data.list || [])[0] || null));
  out = row
    ? { ok: true, mode, material_id: mid, found: true, row: pickLite(row), entry: buildMaterialEntry(row) }
    : { ok: true, mode, material_id: mid, found: false };
}

console.log(JSON.stringify(out));
ws.close(); process.exit(0);
