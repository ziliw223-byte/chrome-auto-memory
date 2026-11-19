#!/usr/bin/env node
// 第六阶段·步骤2 建组 P1b 真建组（2026-11-04，专用端口9251，作者令「执行」）
// 全链：恢复现场(名称/分类/选择器35张升序/提交回填) → 注入音频 → 真保存(无守卫) → getList回查
// 硬超时：每次 Runtime.evaluate 8s，超时=渲染僵死 → exit 8（非0禁重跑，呈报作者）
// 退出码：2=无标签/WS 3=前置 4=选图/回填 5=音频 6=保存 7=回查 8=CDP僵死
// 用法: CL_PORT=9251 CL_NAME=<图文素材名> CL_KW=<书名关键词> CL_AUDIO=<mp3路径> CL_CATE=<分类ID> CL_CATE_NAME=<分类名> node runner/cl-group6.mjs
// 缺省=风止天晴人各天涯本（2026-11-04 已实测 exit 0 全绿：id=10002858842）
// 2026-11-06 第六阶段API化（作者裁决②「保留」）：缺省纯API建组（真行取数→Carousel/save multipart直调）；UI=1 走旧UI全路（弹窗/选择器/音频注入/点保存）
import fs from 'node:fs';
import path from 'node:path';
import { acquire as semAcquire, release as semRelease } from './l6-cdpsem.mjs';   // 2026-11-14 方案A：CDP 段跨进程信号量（与上传槽/探针互斥）
const UI = process.env.UI === '1';
const PORT = process.env.CL_PORT || '9251';
const AUDIO = process.env.CL_AUDIO || (process.platform === 'win32'
  ? `${process.env.USERPROFILE || process.env.HOME || 'C:\\Users\\Public'}\\Desktop\\图文素材\\11月\\风止天晴人各天涯 (1)\\bgm01-fakelove.mp3`   // win32（客户机分发适配 2026-11-09）：Windows 路径喂 Windows Chrome
  : '/mnt/c/Users/lenovo/Desktop/图文素材/11月/风止天晴人各天涯 (1)/bgm01-fakelove.mp3'); // 必须Linux路径（WSL侧Chrome；喂C:\会bad IPC杀渲染进程）
const NAME = process.env.CL_NAME || 'A画-风止天晴人各天涯-X爽01-261104-图文';
let KW = process.env.CL_KW || '风止天晴人各天涯';   // 2026-11-05 改 let：步5.5 全库唯一性预检可自动降级为 CL_NAME（KW=多书共用命名码时选择器全库搜共≠35 必炸）
const CATE_ID = process.env.CL_CATE || '2597';        // 分类ID（品精组=2597）
const CATE_NAME = process.env.CL_CATE_NAME || '品精组'; // 分类名
const EXPECT = Number(process.env.CL_EXPECT || 35);   // 2026-11-05 作者令「有多少上多少」：本批实际张数（32/34 等非35批）；缺省35=旧行为
const WANT_SEQ = Array.from({ length: EXPECT }, (_, i) => String(i + 1).padStart(2, '0'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error('[p1b]', ...a);
let ws = null;
const fail = (code, msg) => { console.error(`FAIL(${code}): ${msg}`); try { ws && ws.close(); } catch {} process.exit(code); };
let svReqId = '';   // 2026-11-18 exit7 RCA：save 响应回传的 request_id，供步13 fail(7) 证据化文案（UI 路无则空串）

// B（流水线双tab隔离，2026-11-12）：CL_TAB_URL_MATCH 有值 → 只按该 URL 模式精确选 tab，匹配不到就
//   /json/new 新建目标页 tab（新版 Chrome 该接口要 PUT，GET 405 → 改 PUT）；为空 → 旧选择逻辑零扰动。
const TAB_MATCH = process.env.CL_TAB_URL_MATCH || '';
const GROUP_URL = 'https://cl.mobgi.com/material/common/carousel-material';
const matchTabUrl = u => {
  if (!TAB_MATCH) return false;
  const s = String(u || '');
  try { return new RegExp(TAB_MATCH).test(s); } catch { return s.includes(TAB_MATCH); }   // 正则优先，编译失败回落子串
};
async function newTab(url) {
  const u = `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`;
  let r = await fetch(u, { method: 'GET' }).catch(() => null);
  if (r && r.status === 405) r = await fetch(u, { method: 'PUT' }).catch(() => null);   // 新版 Chrome /json/new 只收 PUT
  if (!r || !r.ok) {
    const tx = r ? String(await r.text().catch(() => '')).slice(0, 150) : 'fetch 失败';
    throw new Error(`新建tab失败 http=${r ? r.status : 'ERR'} ${tx}`);
  }
  return r.json();
}
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
let t = TAB_MATCH
  ? pages.find(p => matchTabUrl(p.url))
  : (pages.find(p => /\/material\/common\/carousel-material(\?|$)/.test(p.url || ''))
     || pages.find(p => /^https:\/\/cl\.mobgi\.com\//.test(p.url || '')));
if (!t && TAB_MATCH) {
  try { t = await newTab(GROUP_URL); log('[tab] 无匹配标签 → 新建: ' + GROUP_URL); }
  catch (e) { fail(2, String(e.message || e)); }
}
if (!t) fail(2, '无可用 cl 标签');
let id = 0; const pend = new Map();
// 2026-11-13 RCA 第2轮：握手加 5s 上限 + connect 拆函数（自愈需重连）；send 加缺省 8s 超时（原零超时 → 挂死 tab 首条消息无限挂起，直到 l6-orch 20min 被杀成 code -1）
async function connect(tt) {
  if (ws) { try { ws.close(); } catch {} pend.clear(); }
  ws = new WebSocket(tt.webSocketDebuggerUrl);
  await new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('ws 握手 5s 超时')), 5000); ws.onopen = () => { clearTimeout(to); res(); }; ws.onerror = () => { clearTimeout(to); rej(new Error('WS连接失败')); }; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
try { await connect(t); } catch (e) { log('[connect] 初连失败: ' + String(e.message || e) + ' → 交由下方体检/自愈处理'); }
const sendRaw = (m, p = {}, toMs = 8000) => new Promise((res, rej) => {
  const i = ++id;
  const to = setTimeout(() => { pend.delete(i); const e = new Error(`CDP ${m} ${toMs}ms 无响应`); e.cdpTimeout = true; rej(e); }, toMs);
  pend.set(i, r => { clearTimeout(to); res(r); });
  try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { clearTimeout(to); pend.delete(i); e.cdpTimeout = true; rej(e); }
});
// 2026-11-14 方案A：CDP 消息经跨进程信号量（同进程重入不互挡；跨进程与上传槽/探针互斥）；
// 锁等待发生在 toMs 计时器启动前 → 不计入超时（防等待被误判成通道挂死 fail(8)）。
const send = async (m, p = {}, toMs = 8000) => { await semAcquire(); try { return await sendRaw(m, p, toMs); } finally { semRelease(); } };
// 裸 send 调用点统一走 sendT：通道超时 → 分型 fail(8)（换票救不了通道）；非通道错误原样上抛（保持旧行为）
const sendT = async (m, p = {}) => { try { return await send(m, p); } catch (e) { if (e.cdpTimeout) fail(8, `CDP通道挂死@${m}：通道层非登录态，禁跑 cl-keepalive 换票（换票救不了通道）`); throw e; } };
// 2026-11-14 RCA 第3轮：kwTotal 等 5 处长异步表达式 8s 必超（双槽争抢）→ 调用点放宽 60000 + 4 处 40s 页内预算 -3 分型；默认 8000=通道挂死快速分型位不动
async function ev(js, ms = 8000) {
  // 2026-11-14 方案A：锁在 race 计时器创建**之前**拿 —— 否则等锁时间被 race 计入 ms → 误判 __to → fail(8) 假警。
  //    同进程重入：ev 持锁期间内部 send 再拿锁=depth++ 直接过，不自锁。
  await semAcquire();
  let to = null;
  try {
    const timeout = new Promise(res => { to = setTimeout(() => res({ __to: true }), ms); });
    let r;
    try {
      r = await Promise.race([send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }, ms + 2000), timeout]);
    } catch (e) { clearTimeout(to); if (e.cdpTimeout) fail(8, 'CDP通道挂死@Runtime.evaluate：通道层非登录态，禁跑 cl-keepalive 换票（换票救不了通道）'); throw e; }
    clearTimeout(to);
    if (r.__to) { let alive = false; try { alive = (await send('Runtime.evaluate', { expression: '1+1', awaitPromise: true, returnByValue: true }, 5000))?.result?.result?.value === 2; } catch {} fail(8, `CDP评估超时(${ms}ms)：步0体检${alive ? '绿(页活) → ①长异步业务表达式超其专属超时(见上一条log的步名) ②页面渲染慢' : '红(1+1不通) → 通道挂死(同刻其它CDP方法也超时)，禁跑 cl-keepalive 换票'} @ ` + js.slice(0, 100)); }
    if (r.result?.exceptionDetails) throw new Error('EXC ' + (r.result.exceptionDetails.exception?.description || JSON.stringify(r.result.exceptionDetails)).slice(0, 300));
    return r.result?.result?.value;
  } finally { semRelease(); }
}
// ── 步0: 通道体检 + 自愈（2026-11-13 RCA 第2轮，同构 cl-upload6；health 用 send 直查——ev 超时会 fail(8) 不宜做体检）──
//    判据 = 5s evaluate `1+1`；不通 → 自愈1 重选同模式 tab → 自愈2 /json/new 新建目标页 → 重连再体检 → 仍不通 fail(8) 分型
const health = async () => { try { const r = await send('Runtime.evaluate', { expression: '1+1', awaitPromise: true, returnByValue: true }, 5000); return r?.result?.result?.value === 2; } catch { return false; } };
if (!(await health())) {
  log('⚠ tab 通道 5s 无响应 → 自愈1：重选同模式 tab');
  try {
    const ps = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
    const alt = TAB_MATCH
      ? ps.find(p => p.id !== t.id && matchTabUrl(p.url))
      : ps.find(p => p.id !== t.id && (/\/material\/common\/carousel-material(\?|$)/.test(p.url || '') || /^https:\/\/cl\.mobgi\.com\//.test(p.url || '')));
    if (alt) { await connect(alt); if (await health()) { t = alt; log('✓ 自愈1 生效: ' + String(alt.url).slice(0, 110)); } else log('✗ 自愈1 重选后仍无响应'); }
    else log('✗ 自愈1 无可重选 tab');
  } catch (e) { log('[自愈1] ' + String(e.message || e)); }
}
if (!(await health())) {
  log('⚠ 自愈1 无效 → 自愈2：/json/new 新建目标页');
  try { const nt = await newTab(GROUP_URL); await connect(nt); if (await health()) { t = nt; log('✓ 自愈2 生效: ' + GROUP_URL); } else log('✗ 自愈2 新建后仍无响应'); }
  catch (e) { log('[自愈2] ' + String(e.message || e)); }
}
if (!(await health())) fail(8, 'CDP 通道挂死（选中 tab 5s evaluate 无响应，重选+新建 tab 后仍无响应）：通道层非登录态，禁跑 cl-keepalive 换票（换票救不了通道）');
try { await sendT('Fetch.disable'); } catch {}
const DIALOG_JS = `(()=>{let c=null;for(const el of document.querySelectorAll("*")){const k=Object.keys(el).find(k=>k.startsWith("__vue__"));if(k&&el[k]&&(el[k].$options.name||"")==="CreateCarouselDialog"){c=el[k];break;}}return c;})()`;
const dlgOpen = () => ev(`(()=>{const ds=[...document.querySelectorAll(".el-dialog")].filter(d=>d.getBoundingClientRect().width>0);return ds.some(d=>/新建图文素材/.test(d.innerText||""));})()`);

// ── 步1: 打开图文素材页 ──
log('步1 打开图文素材页');
if (!/\/material\/common\/carousel-material(\?|$)/.test((await ev('location.href')) || '')) {
  await sendT('Page.navigate', { url: 'https://cl.mobgi.com/material/common/carousel-material' });
}
let ok = false;
const waitReady = async () => {
  for (let i = 0; i < 20; i++) {
    await sleep(1500);
    const r = await ev(`(()=>{if(!document.body)return {rs:"loading"};return {rs:document.readyState,blocked:/ERR_BLOCKED/.test(document.body.innerText),has:document.body.innerText.includes("新建图文素材")};})()`);
    if (r.blocked) fail(2, '页面被拦 ERR_BLOCKED');
    if (r.rs === 'complete' && r.has) return true;
  }
  return false;
};
ok = await waitReady();
// 2026-11-05 复盘根治：加载管线死锁在 interactive（Vue 未挂载、body 空）静置不自愈（exit8/exit2 实踩）
// → 渲染超时先自愈 Page.reload 一次再等（本批 21:44 真页实证：刷新即恢复 complete+按钮渲染）
if (!ok) {
  log('⚠ 30s 未渲染出「新建图文素材」→ 自愈 Page.reload 一次');
  try { await sendT('Page.reload', { ignoreCache: false }); } catch (e) { fail(2, '自愈刷新失败: ' + String(e).slice(0, 120)); }
  ok = await waitReady();
}
if (!ok) fail(2, '图文素材页未渲染出「新建图文素材」（已自愈刷新1次仍失败）');
log('✓ 页面就绪');

// ── 步5.5: KW 全库唯一性预检（2026-11-05 根治：X焕01 等为多书共用命名码，全库142张/4目录 → 选择器全库搜 共≠35 fail4；2026-11-08 再根治：total_count 索引滞后失真（报34实35/报34实70）→ 改 page_size=100 翻页数行真值） ──
const kwTotal = kw => ev(`(async()=>{
 try{
  const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
  const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
  const base={search_type:"name",search_keyword:${JSON.stringify(kw)},app_id:[],script_ids:[],requirement_ids:[],frame_ids:[],playlet_id:"",audit_status:"",keyword:"",sources:[],origin_type:"",material_type:"",is_deactivate:"",is_copy:"",file_direction:"",toutiao_reject:"",qianchuan_reject:"",jinniu_reject:"",gdt_reject:"",kuaishou_reject:"",ucx_reject:"",localads_reject:"",media_project_id:[],manage_status:"",system_label_ids:[],label_ids:[],person_label_ids:[],video_duration_range:[],qianchuan_universe:{reject_reg:">="},day_time:7,creative_users:"",make_users:"",shoot_user_id:[],performer_user_id:[],dub_user_id:[],screencap_user_id:[],producer_user_id:[],script_user_id:[],dataFilter:[],ad_rel:{},page_size:100,total_count:0,order_type:"DESC",order_filed:"create_time",sort_platform:"all_media",req_page_source:"common_material_list"};
  // 2026-11-08 根治：page_info.total_count 索引滞后失真（X天01 按名搜报34实35、目录报34实70）→ 改翻页数行真值，行数才是真值
  let page=1,total=0,full=true;
  const t0=Date.now();
  while(page<=50&&full){
    if(Date.now()-t0>40000)return -3;
    const body={...base,page};
    const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
    const j=await r.json();
    if(j.code!==0)return -1;
    const d=(j.body&&j.data)||(j.body&&j.body.data)||j.data||{};
    const list=d.list||[];total+=list.length;
    full=list.length>=100;page++;
  }
  return total;
 }catch(e){return -2;}})()`, 60000);
// 2026-11-05 根治：搜索框组件只支持 ≤2 个空格词（placeholder「支持两个关键词查询（空格分隔）」+
// getSpaceSplitWords/notifyIfExceedSpaceSplitMax），KW 含 ≥3 个空格词会被截断成前 2 词
// （A炽批实踩：`A 炽 - 爱意随烟火燃尽-…` 被截成 `A 炽` → 全库搜出1505 ≠ EXPECT → fail4）。
// 故候选词必须不含空格：原 KW 无空格 → 行为与旧版完全一致（存量批零影响）；含空格 → 取
// KW/CL_NAME 的无空格子串按长度降序逐个 API 预检，首个 全库==EXPECT 者当选（搜索+批次校验同词）。
const mkCands = s => {
  const out = [];
  if (s && !/\s/.test(s)) out.push(s);
  for (const t of String(s || '').split(/\s+/).filter(x => x.length >= 2).sort((a, b) => b.length - a.length)) if (!out.includes(t)) out.push(t);
  return out;
};
// 2026-11-18 症状2根治（RCA第1轮步骤6·步5.5 候选集扩展）：素材命名中段由「固定01」改「逐张序号」后
// （本地实证 01-A炽-书名-01-261118-…/02-…-02-261118-…；11-17 成功批库内取证实锤当时中段全=固定01 30行），
// KW=`01-261118-图文-新` 与 CL_NAME 都只命中每书 01 号图（全库 632/1 实证）→ 追加第三候选 = 书名主体
// （去 `-\d+-\d{6}-图文[-新]` 尾）。加法式扩展：原两候选、==EXPECT 闸、KW=chosen 下游同词机制全保留；
// 存量批第三候选排尾部、首个 ==EXPECT 即 break → 根本不被查询（零扰动）；NAME 无日期尾 → SUBJ===NAME 不入列。
const SUBJ = NAME.replace(/-\d+-\d{6}-图文(?:-新)?$/, '');
const cands = [...mkCands(KW), ...mkCands(NAME)];
if (SUBJ && SUBJ !== NAME) for (const c of mkCands(SUBJ)) if (!cands.includes(c)) cands.push(c);   // 顺序 KW→NAME→SUBJ（含空格走 mkCands 分词）
if (!cands.length) fail(4, 'KW/CL_NAME 无可用无空格候选: ' + JSON.stringify({ KW, NAME }));
log('步5.5 KW全库唯一性预检: ' + KW + (cands[0] !== KW ? ' → 候选=' + JSON.stringify(cands.slice(0, 3)) + '…' : '（无空格直通）') + (cands.length > 2 ? '，候选数=' + cands.length : ''));
const counts = [];
let chosen = null;
for (const c of cands) {
  const t = await kwTotal(c);
  if (t === -3) fail(3, 'KW预检页内40s预算超时 code=-3（页面活着但翻页>40s，疑流水线双槽并行争抢；非通道挂死，禁跑 cl-keepalive 换票） kw=' + c);
  if (t < 0) fail(3, 'KW预检接口失败 code=' + t + ' kw=' + c);
  counts.push(c + '=' + t);
  if (t === EXPECT) { chosen = c; break; }
}
if (!chosen) fail(4, '无全库唯一无空格候选（须==' + EXPECT + '）: ' + counts.join(', '));
if (chosen !== KW) log('  ⚠ KW 含空格或不唯一 → 改用无空格唯一子串 ' + JSON.stringify(chosen) + '（全库=' + EXPECT + '）');
KW = chosen;
log('  ✓ KW 全库唯一=' + EXPECT + ' KW=' + KW);


if (UI) {
// ── 步2: 打开新建弹窗 ──
log('步2 打开新建图文素材');
if (!(await dlgOpen())) {
  await ev(`(()=>{const b=[...document.querySelectorAll("button,.el-button")].find(b=>(b.innerText||"").trim()==="新建图文素材"&&b.getBoundingClientRect().width>0);if(!b)throw new Error("无按钮");b.click();return 1;})()`);
  for (let i = 0; i < 10 && !(await dlgOpen()); i++) await sleep(600);
}
if (!(await dlgOpen())) fail(3, '新建图文素材弹窗未打开');
log('✓ 弹窗开');

// ── 步3: 填名称（幂等：已填则跳过） ──
log('步3 填名称');
const cur = JSON.parse(await ev(`(()=>{const c=${DIALOG_JS};return JSON.stringify({name:c.carouselForm.file_name,cate:c.carouselForm.cate_ids});})()`));
if (cur.name !== NAME) {
  const nm = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/新建图文素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input,textarea")].find(i=>(i.placeholder||"")==="请输入");if(!i)return "NOINPUT";const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;s.call(i,${JSON.stringify(NAME)});i.dispatchEvent(new Event("input",{bubbles:true}));return i.value;})()`);
  if (nm !== NAME) fail(3, '名称写入失败: ' + nm);
  await sleep(400);
} else log('  已填，跳过');

// ── 步4: 分类=品精组（幂等：已选则跳过，防二次点击反选） ──
if (JSON.stringify(cur.cate) === '[' + CATE_ID + ']') {
  log('步4 分类已=' + CATE_ID + '，跳过');
} else {
log('步4 分类=' + CATE_NAME);
await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/新建图文素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/请选择分类/.test(i.placeholder||""));if(!i)throw new Error("无分类框");i.click();return 1;})()`);
await sleep(1200);
let optFound = await ev(`(()=>{const pops=[...document.querySelectorAll(".el-popover.el-popper,.el-select-dropdown")].filter(d=>d.getBoundingClientRect().width>0&&new RegExp(${JSON.stringify(CATE_NAME)}).test(d.innerText||""));if(!pops.length)return false;const pop=pops[pops.length-1];const c=[...pop.querySelectorAll("*")].filter(e=>(e.innerText||"").trim()===${JSON.stringify(CATE_NAME)}&&e.children.length<=3&&e.getBoundingClientRect().width>0);if(!c.length)return false;c[c.length-1].click();return true;})()`);
if (!optFound) {
  // JS click 没开下拉 → 坐标点击兜底
  const xy = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/新建图文素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/请选择分类/.test(i.placeholder||""));const r=i.getBoundingClientRect();return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});})()`);
  const o = JSON.parse(xy);
  await sendT('Input.dispatchMouseEvent', { type: 'mouseMoved', x: o.x, y: o.y }); await sleep(250);
  await sendT('Input.dispatchMouseEvent', { type: 'mousePressed', x: o.x, y: o.y, button: 'left', clickCount: 1 }); await sleep(120);
  await sendT('Input.dispatchMouseEvent', { type: 'mouseReleased', x: o.x, y: o.y, button: 'left', clickCount: 1 }); await sleep(1500);
  optFound = await ev(`(()=>{const pops=[...document.querySelectorAll(".el-popover.el-popper,.el-select-dropdown")].filter(d=>d.getBoundingClientRect().width>0&&new RegExp(${JSON.stringify(CATE_NAME)}).test(d.innerText||""));if(!pops.length)return false;const pop=pops[pops.length-1];const c=[...pop.querySelectorAll("*")].filter(e=>(e.innerText||"").trim()===${JSON.stringify(CATE_NAME)}&&e.children.length<=3&&e.getBoundingClientRect().width>0);if(!c.length)return false;c[c.length-1].click();return true;})()`);
}
if (!optFound) fail(3, '分类' + CATE_NAME + '选项未找到/未点中');
await sleep(800);
const pre4 = JSON.parse(await ev(`(()=>{const c=${DIALOG_JS};const f=c.carouselForm;return JSON.stringify({name:f.file_name,cate:f.cate_ids});})()`));
if (JSON.stringify(pre4.cate) !== '[' + CATE_ID + ']') fail(3, '分类回读≠[' + CATE_ID + ']: ' + JSON.stringify(pre4));
}
log('✓ 名称+' + CATE_NAME + '(' + CATE_ID + ')');

// ── 步5: 打开素材库选择器 ──
log('步5 打开选择器');
const pickerOpen = () => ev(`[...document.querySelectorAll(".el-dialog")].some(d=>d.getBoundingClientRect().width>0&&/上传素材/.test(d.innerText||""))`);
if (!(await pickerOpen())) {
  await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/新建图文素材/.test(x.innerText||""));const b=[...d.querySelectorAll("button,.el-button")].find(b=>(b.innerText||"").trim()==="上传图片"&&b.getBoundingClientRect().width>0);if(!b)throw new Error("无上传图片按钮");b.click();return 1;})()`);
  for (let i = 0; i < 10 && !(await pickerOpen()); i++) await sleep(600);
}
if (!(await pickerOpen())) fail(4, '选择器未打开');
log('✓ 选择器开');

// ── 步6: 搜书名（幂等：已过滤则跳过；Enter 后必须验证过滤生效） ──
log('步6 搜 ' + KW);
const st6 = JSON.parse(await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/空格分隔/.test(i.placeholder||""));const m=d.innerText.match(/共\\s*(\\d+)/);return JSON.stringify({kw:i?String(i.value):null,total:m?Number(m[1]):-1});})()`));
if (st6.total === EXPECT && st6.kw === KW) {
  log('  已过滤(共' + EXPECT + '且搜索词=KW)，跳过搜索');
} else {
  if (st6.total === EXPECT) log('  共' + EXPECT + '但搜索词="' + st6.kw + '"≠KW → 强制重搜（防上一批残留过滤：2026-11-05 双组同图事故根因）');
  await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/空格分隔/.test(i.placeholder||""));if(!i)throw new Error("无搜索框");i.focus();const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;s.call(i,"");i.dispatchEvent(new Event("input",{bubbles:true}));return 1;})()`);
  await sleep(400);
  await sendT('Input.insertText', { text: KW });
  await sleep(800); // 根因：insertText 后立刻 Enter 不触发过滤，需间隔
  let filtered = false;
  for (let a = 0; a < 4 && !filtered; a++) {
    await sendT('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sendT('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sleep(4000);
    const tt = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const m=d.innerText.match(/共\\s*(\\d+)/);return m?Number(m[1]):-1;})()`);
    if (tt === EXPECT) filtered = true;
    else log('  Enter第' + (a + 1) + '次未过滤 total=' + tt);
  }
  if (!filtered) fail(4, '搜索未过滤(共≠' + EXPECT + ')');
}
const kwAfter = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/空格分隔/.test(i.placeholder||""));return i?String(i.value):null;})()`);
if (kwAfter !== KW) fail(4, '搜索框值≠KW: ' + JSON.stringify(kwAfter) + '（残留上一批过滤嫌疑）');
const hit = JSON.parse(await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const cards=[...d.querySelectorAll(".material-item")].filter(e=>(e.innerText||"").includes(${JSON.stringify(KW)}));const total=(d.innerText.match(/共\\s*(\\d+)/)||[])[1];return JSON.stringify({cards:cards.length,vis:d.querySelectorAll(".material-item").length,total:Number(total||-1),uniq:new Set(cards.map(e=>(e.querySelector(".material-name")?.innerText||"").trim().slice(0,2))).size});})()`));
if (hit.total !== EXPECT) fail(4, '搜索未过滤到' + EXPECT + ': ' + JSON.stringify(hit)); // uniq≥EXPECT 由步7开100/页后校验（默认20/页只见20个，非搜索问题）
if (!(hit.cards > 0) || hit.cards !== hit.vis) fail(4, '可见卡片未全含KW(残留上批过滤?): ' + JSON.stringify(hit));
log('✓ 命中 ' + JSON.stringify(hit));

// ── 步7: 页大小100（作者令：开100/页再去选图；35张单页全显） ──
await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const pg=d.querySelector(".el-pagination");if(!pg)return "NOPG";let v=null,n=pg;while(n){if(n.__vue__){v=n.__vue__;break;}n=n.parentElement;}if(!v)return "NOVUE";v.$emit("size-change",100);return "ok";})()`);
let per7 = null;
for (let a = 0; a < 4; a++) {
  await sleep(2500);
  per7 = JSON.parse(await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const i=[...d.querySelectorAll("input")].find(i=>/条\\/页/.test(i.value||""));const names=[...d.querySelectorAll(".material-item .material-name")].map(e=>(e.innerText||"").trim().slice(0,2));return JSON.stringify({per:i?i.value:"?",uniq:new Set(names).size});})()`));
  if (per7.uniq === EXPECT) break;
}
log('页大小=' + per7.per + ' 单页序号数=' + per7.uniq);
if (per7.uniq !== EXPECT) fail(4, '100/页后单页未齐' + EXPECT + ': ' + JSON.stringify(per7));

// ── 步8: 升序全选35（JS click + 延时验证） ──
log('步8 升序全选35');
const selState = async n => ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));let f=false,o=false;for(const el of d.querySelectorAll(".material-item")){const sp=el.querySelector(".material-name");if(!sp||!(sp.innerText||"").trim().startsWith(${JSON.stringify(n + '-')}))continue;f=true;const cb=el.querySelector("i.mg-icon-checkbox");if(cb&&/checked/.test(String(cb.className))&&!/unchecked/.test(String(cb.className))){o=true;break;}}return f?o:"NOCARD";})()`);
const clickCard = n => ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));for(const el of d.querySelectorAll(".material-item")){const sp=el.querySelector(".material-name");if(!sp||!(sp.innerText||"").trim().startsWith(${JSON.stringify(n + '-')}))continue;const cb=el.querySelector("i.mg-icon-checkbox");if(!cb)return "NOCB";cb.click();return "ok";}return "NOCARD";})()`);
const missing0 = [];
for (const n of WANT_SEQ) { if ((await selState(n)) !== true) missing0.push(n); }
log('初始未选: ' + JSON.stringify(missing0));
for (const n of missing0) {
  for (let a = 0; a < 4; a++) {
    if ((await selState(n)) === true) break;
    const r = await clickCard(n);
    if (r !== 'ok' && r !== 'NOCARD') log('  click ' + n + '=' + r);
    await sleep(600);
  }
}
const notOn = [];
for (const n of WANT_SEQ) if ((await selState(n)) !== true) notOn.push(n);
log('卡片未选中: ' + JSON.stringify(notOn));

// ── 步9: 校验 MaterialSelector.selectMaterial（缺则 API 行直注） ──
const getSM = async () => ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));if(!d)return null;for(const el of d.querySelectorAll(".material-item")){const cb=el.querySelector("i.mg-icon-checkbox");if(cb&&cb.__vue__){let p=cb.__vue__.$parent,ms=null;while(p){if((p.$options.name||"")==="MaterialSelector"){ms=p;break;}p=p.$parent;}if(ms)return ms;}}return null;})()`);
let sm = JSON.parse(await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));for(const el of d.querySelectorAll(".material-item")){const cb=el.querySelector("i.mg-icon-checkbox");if(cb&&cb.__vue__){let p=cb.__vue__.$parent,ms=null;while(p){if((p.$options.name||"")==="MaterialSelector"){ms=p;break;}p=p.$parent;}if(ms){const keys=Object.keys(ms.selectMaterial||{});return JSON.stringify({n:keys.length,names:keys.map(k=>(ms.selectMaterial[k].material_name||"").slice(0,2))});}}}return "NONE";})()`));
log('selectMaterial: ' + JSON.stringify(sm));
if (sm === 'NONE' || sm.n !== EXPECT || sm.names.join(',') !== WANT_SEQ.join(',')) {
  // 找缺号，用 API 真实行补注
  const have = sm === 'NONE' ? [] : sm.names;
  const gap = WANT_SEQ.filter(n => !have.includes(n));
  log('缺口: ' + JSON.stringify(gap));
  // 页面内一次完成：取 API 真实行 + 直注 + 重排
  const fix = await ev(`(async()=>{
    const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));
    let ms=null;
    for(const el of d.querySelectorAll(".material-item")){const cb=el.querySelector("i.mg-icon-checkbox");if(cb&&cb.__vue__){let p=cb.__vue__.$parent;while(p){if((p.$options.name||"")==="MaterialSelector"){ms=p;break;}p=p.$parent;}if(ms)break;}}
    if(!ms)return JSON.stringify({err:"noMS"});
    const want=${JSON.stringify(WANT_SEQ)};
    const byN={};
    for(const k of Object.keys(ms.selectMaterial||{})){const v=ms.selectMaterial[k];const m=/^(\\d{2})-/.exec(v.material_name||"");if(m&&String(v.material_name||"").includes(${JSON.stringify(KW)}))byN[m[1]]=v;}
    const gap=want.filter(n=>!byN[n]);
    const t0=Date.now();
    if(gap.length){
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
      for(const n of gap){
        if(Date.now()-t0>40000)return JSON.stringify({err:"budget40s"});
        const body={search_type:"name",search_keyword:n+"-${KW.slice(0,4)}",special_id:"",group_id:"",page:1,page_size:20,total_count:0,order_type:"ASC",order_filed:"create_time",req_page_source:"common_material_list"};
        const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
        const j=await r.json();
        const row=((j.data&&j.data.list)||[]).find(x=>new RegExp("^"+n+"-").test(String(x.material_name))&&String(x.material_name||"").includes(${JSON.stringify(KW)}));
        if(!row)return JSON.stringify({err:"api"+n});
        try{ms.handleSelectMaterial(row,false);}catch(e){return JSON.stringify({err:"inject"+n+":"+String(e).slice(0,80)});}
        byN[n]=ms.selectMaterial[row.material_id];
      }
    }
    const ordered={};
    for(const n of want){if(!byN[n])return JSON.stringify({err:"stillMissing"+n});ordered[byN[n].material_id]=byN[n];}
    ms.selectMaterial=ordered;
    const keys=Object.keys(ms.selectMaterial);
    return JSON.stringify({ok:true,n:keys.length,seq:keys.map(k=>(ms.selectMaterial[k].material_name||"").slice(0,2))});
  })()`, 60000);
  log('selectMaterial修复: ' + fix);
  const fj = JSON.parse(fix);
  if (fj.err === 'budget40s') fail(3, 'selectMaterial修复页内40s预算超时（页活接口慢；非通道挂死禁换票）');
  if (fj.err) fail(4, 'selectMaterial修复失败: ' + fix);
  if (fj.n !== EXPECT || fj.seq.join(',') !== WANT_SEQ.join(',')) fail(4, 'selectMaterial非' + EXPECT + '升序: ' + fix);
}
log('✓ selectMaterial ' + EXPECT + '升序');

// ── 步9.5: 批次校验 —— 35张 material_name 必须全含 KW（防上一批残留过滤选错批；2026-11-05 双组同图事故） ──
const smBatch = JSON.parse(await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));for(const el of d.querySelectorAll(".material-item")){const cb=el.querySelector("i.mg-icon-checkbox");if(cb&&cb.__vue__){let p=cb.__vue__.$parent,ms=null;while(p){if((p.$options.name||"")==="MaterialSelector"){ms=p;break;}p=p.$parent;}if(ms){const keys=Object.keys(ms.selectMaterial||{});const bad=keys.filter(k=>!String((ms.selectMaterial[k]||{}).material_name||"").includes(${JSON.stringify(KW)}));return JSON.stringify({n:keys.length,bad:bad.length,badNames:bad.slice(0,3).map(k=>(ms.selectMaterial[k]||{}).material_name)});}}}return "NONE";})()`));
if (smBatch === 'NONE' || smBatch.n !== EXPECT || smBatch.bad > 0) fail(4, 'selectMaterial批次校验不过(' + EXPECT + '张名必须全含KW): ' + JSON.stringify(smBatch));
log('✓ 批次校验 ' + EXPECT + '张全含KW');

// ── 步10: 提交 → 回填 images=35（缺则补） ──
log('步10 提交选择');
await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));const b=[...d.querySelectorAll("button,.el-button")].find(b=>/提\\s*交/.test((b.innerText||"").trim())&&b.getBoundingClientRect().width>0);if(!b)throw new Error("无提交按钮");b.click();return 1;})()`);
await sleep(4000);
// 关闭可能未自动关的选择器
await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/上传素材/.test(x.innerText||""));if(!d)return "closed";const x=d.querySelector(".el-dialog__headerbtn");if(x){x.click();return "X";}return "open";})()`);
await sleep(2500);
let imgs = JSON.parse(await ev(`(()=>{const c=${DIALOG_JS};const im=c.carouselForm.images||[];const seq=im.map(x=>(/^(\\d\\d)-/.exec(x.material_name||"")||["","??"])[1]);return JSON.stringify({n:im.length,seq});})()`));
log('回填: ' + JSON.stringify(imgs));
if (imgs.n !== EXPECT || imgs.seq.join(',') !== WANT_SEQ.join(',')) {
  // 补差：找缺号 API 行插入正确位置
  const fix = await ev(`(async()=>{
    const c=${DIALOG_JS};
    const im=c.carouselForm.images||[];
    const want=${JSON.stringify(WANT_SEQ)};
    const have=new Set(im.map(x=>(/^(\\d\\d)-/.exec(x.material_name||"")||["","??"])[1]));
    const gap=want.filter(n=>!have.has(n));
    const t0=Date.now();
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    for(const n of gap){
      if(Date.now()-t0>40000)return JSON.stringify({err:"budget40s"});
      const body={search_type:"name",search_keyword:n+"-${KW.slice(0,4)}",special_id:"",group_id:"",page:1,page_size:20,total_count:0,order_type:"ASC",order_filed:"create_time",req_page_source:"common_material_list"};
      const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
      const j=await r.json();
      const row=((j.data&&j.data.list)||[]).find(x=>new RegExp("^"+n+"-").test(String(x.material_name))&&String(x.material_name||"").includes(${JSON.stringify(KW)}));
      if(!row)return JSON.stringify({err:"api"+n});
      const pos=want.indexOf(n);
      const slim={material_id:row.material_id,file_uri:row.file_uri,width:row.width,height:row.height,material_name:row.material_name};
      // 插到正确序位：按已有序号推算
      let idx=im.length;
      for(let i=0;i<im.length;i++){const m=/^(\\d\\d)-/.exec(im[i].material_name||"");if(m&&m[1]>n){idx=i;break;}}
      im.splice(idx,0,slim);
    }
    const seq=im.map(x=>(/^(\\d\\d)-/.exec(x.material_name||"")||["","??"])[1]);
    return JSON.stringify({n:im.length,seq});
  })()`, 60000);
  log('补差: ' + fix);
  imgs = JSON.parse(fix);
  if (imgs.err === 'budget40s') fail(3, '补差页内40s预算超时（页活接口慢；非通道挂死禁换票）');
  if (imgs.err) fail(4, '补差失败: ' + fix);
}
if (imgs.n !== EXPECT || imgs.seq.join(',') !== WANT_SEQ.join(',')) fail(4, 'images≠' + EXPECT + '升序: ' + JSON.stringify(imgs));
// 提交前批次校验：carouselForm.images 35张名必须全含 KW（保存前最后一道闸）
const imgBatch = JSON.parse(await ev(`(()=>{const c=${DIALOG_JS};const im=c.carouselForm.images||[];const bad=im.filter(x=>!String(x.material_name||"").includes(${JSON.stringify(KW)}));return JSON.stringify({n:im.length,bad:bad.length,badNames:bad.slice(0,3).map(x=>x.material_name)});})()`));
if (imgBatch.n !== EXPECT || imgBatch.bad > 0) fail(4, '提交前批次校验不过(images名必须全含KW): ' + JSON.stringify(imgBatch));
log('✓ 提交前批次校验 ' + EXPECT + '张全含KW');
log('✓ images ' + EXPECT + '升序');

// ── 步11: 注入音频（硬超时防护） ──
log('步11 注入音频');
await sendT('DOM.enable');
const doc = await sendT('DOM.getDocument', { depth: -1 });
const fsel = await sendT('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: 'input[type="file"][accept="audio"]' });
if (!fsel.result?.nodeId) fail(5, '音频 file input 未找到');
await sendT('DOM.setFileInputFiles', { files: [AUDIO], nodeId: fsel.result.nodeId });
log('已下发，轮询上传…');
let ast = null;
for (let i = 0; i < 30; i++) {
  await sleep(2000);
  ast = JSON.parse(await ev(`(()=>{const c=${DIALOG_JS};return JSON.stringify({audio:c.carouselForm.audio,audio_url:c.carouselForm.audio_url||null,audioList:(c.audioList||[]).length,
    errs:[...document.querySelectorAll(".el-message")].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.innerText||"").trim().slice(0,60))});})()`));
  if (ast.audio || ast.audio_url || ast.audioList > 0) break;
  if (ast.errs.length && i > 3) break;
}
log('音频: ' + JSON.stringify(ast));
if (!ast.audio && !ast.audio_url && !(ast.audioList > 0)) fail(5, '音频上传未完成: ' + JSON.stringify(ast));
log('✓ 音频就位');

// ── 步12: 真保存 ──
log('步12 真保存');
await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].filter(x=>x.getBoundingClientRect().width>0).find(x=>/新建图文素材/.test(x.innerText||""));if(!d)throw new Error("无弹窗");const b=[...d.querySelectorAll("button,.el-button")].find(b=>/保\\s*存/.test((b.innerText||"").trim())&&b.getBoundingClientRect().width>0&&!b.disabled);if(!b)throw new Error("无保存按钮");b.click();return 1;})()`);
let saved = false, tip = false;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  const st = JSON.parse(await ev(`(()=>{
    const tip=[...document.querySelectorAll(".el-dialog")].filter(d=>d.getBoundingClientRect().width>0).find(d=>/未上传音频/.test(d.innerText||""));
    let tb=false;if(tip){const b=[...tip.querySelectorAll("button,.el-button")].find(b=>/确\\s*定/.test((b.innerText||"").trim())&&b.getBoundingClientRect().width>0);if(b){b.click();tb=true;}}
    const c=${DIALOG_JS};
    return JSON.stringify({tb,vis:c?c.visible:null,sl:c?c.submitLoading:null,
      msgs:[...document.querySelectorAll(".el-message,.el-notification")].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.innerText||"").trim().slice(0,80))});})()`));
  if (st.tb) { tip = true; log('确认弹窗已点'); }
  if (st.msgs.some(m => /保存成功/.test(m))) { saved = true; break; }
  if (st.vis === false && i > 3) { saved = true; break; }
  if (st.msgs.some(m => /失败|重复|失效|错误|超限/.test(m))) fail(6, '保存被拒: ' + JSON.stringify(st.msgs));
}
if (!saved) {
  const st = await ev(`JSON.stringify({dlgs:[...document.querySelectorAll(".el-dialog")].filter(d=>d.getBoundingClientRect().width>0).map(d=>(d.innerText||"").trim().replace(/\\s+/g," ").slice(0,90)),msgs:[...document.querySelectorAll(".el-message")].map(e=>(e.innerText||"").trim().slice(0,80))})`);
  fail(6, '保存未成功: ' + st);
}
log('✓ 保存成功 tip=' + tip);
} else {
// ── API建组段（2026-11-06 API化；契约= cl-grp-p0-capture.json Carousel/save multipart 五part：id/file_name/images/cate_ids[]/audio）──
//   取数=后端 lists 按名ASC（无选择器「≤2空格词」组件限制）；音频=Node读字节+CDP cookie直调（绕开 DOM.setFileInputFiles bad IPC 坑）
log('API建组（无弹窗/选择器/音频注入）');

// 1) 真行取数：全库按名(KW) ASC 翻页取全 → 本地严格匹配（每序号恰1行 + 图名含KW；与UI选择器全库搜同构）
const rowsRaw = await ev(`(async()=>{
  try{
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const base={search_type:"name",search_keyword:${JSON.stringify(KW)},app_id:[],script_ids:[],requirement_ids:[],frame_ids:[],playlet_id:"",audit_status:"",keyword:"",special_id:"",group_id:"",sources:[],origin_type:"",material_type:"",is_deactivate:"",is_copy:"",file_direction:"",toutiao_reject:"",qianchuan_reject:"",jinniu_reject:"",gdt_reject:"",kuaishou_reject:"",ucx_reject:"",localads_reject:"",media_project_id:[],manage_status:"",system_label_ids:[],label_ids:[],person_label_ids:[],video_duration_range:[],qianchuan_universe:{reject_reg:">="},day_time:7,creative_users:"",make_users:"",shoot_user_id:[],performer_user_id:[],dub_user_id:[],screencap_user_id:[],producer_user_id:[],script_user_id:[],dataFilter:[],ad_rel:{},page_size:100,total_count:0,order_type:"ASC",order_filed:"create_time",sort_platform:"all_media",req_page_source:"common_material_list"};
    const all=[];let page=1,full=true;   // 2026-11-08 根治：total_page 同源于失真计数 → 改「满页续翻、短页即停」行数真值
    const t0=Date.now();
    while(page<=50&&full){
      if(Date.now()-t0>40000)return JSON.stringify({code:-3,msg:"页内40s预算超时(接口慢/并行争抢)"});
      const body={...base,page};
      const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
      const j=await r.json();
      if(j.code!==0)return JSON.stringify({code:j.code,msg:String(j.message||"").slice(0,150)});
      const d=(j.body&&j.body.data)||j.data||{};
      const list=d.list||[];all.push(...list);
      full=list.length>=100;page++;
    }
    return JSON.stringify({code:0,list:all});
  }catch(e){return "ERR "+String(e);}})()`, 60000).catch(e => 'ERR ' + e);
let rowsJ = null; try { rowsJ = JSON.parse(rowsRaw); } catch {}
if (rowsJ && rowsJ.code === -3) fail(3, '真行取数页内40s预算超时 code=-3（页活接口慢；非通道挂死禁换票）');
if (!rowsJ || rowsJ.code !== 0) fail(4, '真行取数失败: ' + String(rowsRaw).slice(0, 250));
const cands = (rowsJ.list || []).filter(r => /^\d{2}-/.test(String(r.material_name || '')) && String(r.material_name).includes(KW));
const bySeq = {};
for (const r of cands) { const sq = String(r.material_name).slice(0, 2); (bySeq[sq] = bySeq[sq] || []).push(r); }
const dupSeq = WANT_SEQ.filter(n => (bySeq[n] || []).length > 1);
const missSeq = WANT_SEQ.filter(n => !(bySeq[n] || []).length);
if (dupSeq.length || missSeq.length) fail(4, `真行匹配失败 缺=${JSON.stringify(missSeq)} 撞=${JSON.stringify(dupSeq)}（库内含KW带序号行=${cands.length}/${EXPECT}）`);
const images = WANT_SEQ.map(n => bySeq[n][0]).map(r => ({ material_id: r.material_id, file_uri: r.file_uri, width: r.width, height: r.height, material_name: r.material_name }));
const badField = images.find(x => !x.material_id || !x.file_uri || !x.width || !x.height);
if (badField) fail(4, '真行字段缺失(需material_id/file_uri/width/height): ' + JSON.stringify(badField));
log(`真行取数 ${images.length}/${EXPECT} 升序OK 首=${images[0].material_name} 尾=${images[images.length - 1].material_name}`);

// 2) 手拼 multipart → Node fetch（cookie 走 CDP getCookies，含 httpOnly；client-user 走 localStorage）
let audioBuf;
try { audioBuf = fs.readFileSync(AUDIO); } catch (e) { fail(5, '音频读取失败 ' + AUDIO + ': ' + String(e).slice(0, 150)); }
if (!audioBuf.length) fail(5, '音频为空: ' + AUDIO);
const ckR = await sendT('Network.getCookies', { urls: ['https://cl.mobgi.com', 'https://cli1.mobgi.com'] });
const cookies = ((ckR.result && ckR.result.cookies) || []).map(c => `${c.name}=${c.value}`).join('; ');
if (!cookies) fail(3, 'CDP取cookie为空 → exit 3');
const uid = String(await ev(`JSON.parse(localStorage.getItem("login_user")||"{}").user_id||""`));
if (!uid) fail(3, 'login_user.user_id 缺失 → exit 3');
const B = '----cl6grp' + Date.now();
const CRLF = '\r\n';
const enc = s => Buffer.from(String(s), 'utf8');
const seg = [];
seg.push(enc(`--${B}${CRLF}Content-Disposition: form-data; name="id"${CRLF}${CRLF}${CRLF}`));
seg.push(enc(`--${B}${CRLF}Content-Disposition: form-data; name="file_name"${CRLF}${CRLF}${NAME}${CRLF}`));
seg.push(enc(`--${B}${CRLF}Content-Disposition: form-data; name="images"${CRLF}${CRLF}${JSON.stringify(images)}${CRLF}`));
seg.push(enc(`--${B}${CRLF}Content-Disposition: form-data; name="cate_ids[]"${CRLF}${CRLF}${CATE_ID}${CRLF}`));
seg.push(enc(`--${B}${CRLF}Content-Disposition: form-data; name="audio"; filename="${path.basename(AUDIO)}"${CRLF}Content-Type: audio/mpeg${CRLF}${CRLF}`));
seg.push(audioBuf, enc(CRLF));
seg.push(enc(`--${B}--${CRLF}`));
const bodyBuf = Buffer.concat(seg);
let svRes, svText;
try {
  svRes = await fetch('https://cli1.mobgi.com/Toutiao/Carousel/save', {
    method: 'POST',
    headers: { 'client-user': uid, 'ff-request-id': String(Date.now()), 'Content-Type': `multipart/form-data; boundary=${B}`, 'Cookie': cookies },
    body: bodyBuf, signal: AbortSignal.timeout(60000),
  });
  svText = await svRes.text();
} catch (e) { fail(6, 'Carousel/save 网络失败: ' + String(e.message || e).slice(0, 200)); }
let sv = null; try { sv = JSON.parse(svText); } catch {}
const svCode = sv && (sv.code ?? (sv.body && sv.body.code));
svReqId = String((sv && (sv.request_id ?? (sv.body && sv.body.request_id))) || (/["']?request_id["']?\s*[:=]\s*["']?(\d{6,})/.exec(String(svText)) || [])[1] || '');   // save 成功段提取 request_id 供 fail(7) 文案
if (!svRes.ok || svCode !== 0) fail(6, `Carousel/save 被拒 http=${svRes.status} code=${svCode} request_id=${svReqId || '?'}: ${svText.slice(0, 300)}`);
log(`✓ 保存成功 code=0 request_id=${svReqId || '?'}（响应: ${svText.slice(0, 200)}）`);
}

// ── 步13: 按名回查（2026-11-18 exit7 RCA 根治·主证=后端直查 Carousel/list 精确匹配 + 重试；页面路只在预算尽时采一次对照快照进文案、不参与判分） ──
//   旧路=页内 handleSearch+getList 单次零重试、读 listData 前不校验搜索落地 → 新查询未落地时读到上一单元残留列表、精确等值落空 → 误报 exit 7（实测组其实已建成）。
await sleep(3000);
const RC_MAX = Math.max(1, Number(process.env.CL_RC_MAX || 5));      // 缺省 5 轮
const RC_GAP = Math.max(500, Number(process.env.CL_RC_GAP || 2500)); // 轮间隔 2500ms（5轮 4×2.5s+查询 ≈12s，总预算≤20s）
const rcSnaps = [];
let rcRow = null, rcLastTotal = 0;
for (let attempt = 1; attempt <= RC_MAX; attempt++) {
  const rawRc = await ev(`(async()=>{
    try{
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
      const tok=localStorage.getItem("qf_token")||''; if(tok) h["Qf-Access-Token"]=tok;
      const r=await fetch("https://cli1.mobgi.com/Toutiao/Carousel/list",{method:"POST",headers:h,credentials:"include",body:JSON.stringify({page:1,page_size:50,file_name:${JSON.stringify(NAME)}})});
      const t=await r.text();
      return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,400);}})()});
    }catch(e){return JSON.stringify({err:String(e)})}})()`, 30000).catch(e => JSON.stringify({ err: String(e.message || e) }));
  let rj = null; try { rj = JSON.parse(rawRc); } catch {}
  if (!rj) rj = { err: '响应不可解析: ' + String(rawRc).slice(0, 200) };
  if (rj.err) { rcSnaps.push({ attempt, err: rj.err }); if (attempt < RC_MAX) await sleep(RC_GAP); continue; }
  if (!rj.body) { rcSnaps.push({ attempt, err: '空响应 http=' + rj.http }); if (attempt < RC_MAX) await sleep(RC_GAP); continue; }
  if (rj.body.code === -10002) fail(3, '回查登录失效(-10002) → exit 3');
  if (rj.body.code !== 0) { rcSnaps.push({ attempt, err: `API异常 code=${rj.body.code} ${String(rj.body.message || '').slice(0, 120)}` }); if (attempt < RC_MAX) await sleep(RC_GAP); continue; }
  const rowsRc = Array.isArray(rj.body.data && rj.body.data.list) ? rj.body.data.list : [];
  rcLastTotal = rowsRc.length;
  const hitRc = rowsRc.find(x => String(x.file_name) === NAME && !Number(x.is_delete));   // 本地精确等值 + 排除已删（接口是模糊过滤）
  rcSnaps.push({ attempt, total: rowsRc.length, query: NAME, names: rowsRc.map(x => String(x.file_name)).slice(0, 8), exact: !!hitRc });
  if (hitRc) { rcRow = hitRc; break; }
  if (attempt < RC_MAX) await sleep(RC_GAP);
}
if (!rcRow) {
  // 预算尽未中 → 页面路采一次对照快照（只进文案不判分），并清过滤还原现场（保留旧 L545 行为）
  let pageSnap = null;
  try {
    pageSnap = JSON.parse(await ev(`(async()=>{
      let c=null;for(const el of document.querySelectorAll("*")){const k=Object.keys(el).find(k=>k.startsWith("__vue__"));if(k&&el[k]&&(el[k].$options.name||"")==="CarouselMaterial"){c=el[k];break;}}
      if(!c)return JSON.stringify({err:"noCarouselMaterial"});
      try{c.handleSearch({file_name:${JSON.stringify(NAME)}});}catch(e){}
      await new Promise(r=>setTimeout(r,2500));
      try{await c.getList();}catch(e){}
      await new Promise(r=>setTimeout(r,1500));
      const back={queryEcho:c.searchForm&&c.searchForm.file_name,total:(c.listData||[]).length,
        names:(c.listData||[]).map(x=>x.file_name).slice(0,8),
        exact:(c.listData||[]).filter(x=>x.file_name===${JSON.stringify(NAME)}).length};
      try{c.handleSearch({file_name:""});}catch(e){}   // 清过滤，还原列表现场
      return JSON.stringify(back);
    })()`, 60000));
  } catch (e) { pageSnap = { err: String(e.message || e) }; }
  fail(7, `回查失败(直查${rcSnaps.length}轮未命中): attempts=${JSON.stringify(rcSnaps)} save_request_id=${svReqId || '?'} 页面对照=${JSON.stringify(pageSnap)} 直查末轮total=${rcLastTotal}`);
}
const r = rcRow;
const seq = (r.images || []).map(x => (/^(\d\d)-/.exec(x.material_name || '') || ['', '??'])[1]);
const cateIds = (r.category_ids || []).map(x => x.cate_id);   // 真字段=category_ids（对象数组）；cate_ids/cate 均不存在→曾恒 null
const bad = (r.images || []).filter(x => !String(x.material_name || '').includes(KW));  // 批次校验：图名必须全含KW
const verify = { ok: true, id: r.id, imgs: (r.images || []).length, seq: seq.join(','),
  keys: Object.keys(r).filter(k => /cate|audio|classif/i.test(k)),
  bad: bad.length, badNames: bad.slice(0, 3).map(x => x.material_name),
  cate: cateIds, cateNames: (r.category_ids || []).map(x => x.name), audio: r.audio || r.audio_url || r.audio_name || null };
log('回查: ' + JSON.stringify(verify));
if (verify.err) fail(7, '回查失败: ' + JSON.stringify(verify));
if (verify.imgs !== EXPECT) fail(7, '回查图片数=' + verify.imgs + '≠' + EXPECT);
if (verify.seq !== WANT_SEQ.join(',')) fail(7, '回查非升序: ' + verify.seq);
if (!Array.isArray(verify.cate) || !verify.cate.includes(Number(CATE_ID))) fail(7, '回查分类≠[' + CATE_ID + ']: ' + JSON.stringify(verify.cate));
if (verify.bad > 0) fail(7, '回查批次不符: ' + verify.bad + '张图名不含KW「' + KW + '」（疑似选错批）: ' + JSON.stringify(verify.badNames));

console.log(JSON.stringify({ ok: true, id: verify.id, imgs: verify.imgs, seq: verify.seq, cate: verify.cate, audio: verify.audio, keys: verify.keys, tip: typeof tip !== 'undefined' ? tip : 'api' }));
ws.close();
process.exit(0);
