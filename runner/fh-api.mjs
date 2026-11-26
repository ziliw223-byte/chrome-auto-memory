// runner/fh-api.mjs —— 网易…凤凰网 L1 建链跑手（cp.yc.ifeng.com 分销后台「FH Admin」）
// 2026-11-17：凤凰网开放所有本机账户池账号；登录身份、作用域与候选均实时核验。
//
// 用法：node runner/fh-api.mjs "<书名>" [std|nb]
//   L1_CHAIN=std|nb   链（缺省 std）；nb 换 NB 充值/回传模版与备注前缀（真源 config-fh.json tpl）
//   FH_SUBMIT=1       **真建链**（缺省=零写入：只搜书/验模版/查重/打印 payload，绝不 POST save.do）
//   FH_FORCE=1        跳过 30min 同名防重窗强制新建（缺省：同书同备注 <30min 复用吐契约、≥30min 重建）
//   FH_MARK=<n>       标号缺省 1（平台无付费章字段，同九州 JZ_MARK 口径）
//   FH_BOOK_ID=<id>   钉选书籍ID（跳过按名检索）
//   FH_PORT=9298      CDP 端口缺省
//   FH_SESSION_DIAG=1 独立只读会话诊断（无书名/模板依赖、禁候选/作用域写入、输出无凭据元数据）
//
// 退出码：0 成功 / 2 连接或接口异常 / 3 未登录 / 4 模板未命中或参数缺失 / 5 内容库无此书 / 6 创建后回查未命中
//
// 成功契约以 stdout 单行 JSON 返回账号代号、书籍身份和推广参数。
//   推广链接 = 启动页面 + '?' + 启动参数（pages/novel_plugin/index?bookId=…&utm=…&lid=…&book_id=…，pages/ 开头 L4 免 path-fetch）
//   首个付费章 = ''（凤凰分销无卡点字段，定价在充值模版里）；标号 = FH_MARK 缺省 1（与卡点无推导关系）
//   日志一律 stderr，禁混 stdout（同知乎/番茄/边锋/九州口径）
import { readRunContext } from './acc-set-context.mjs';
import { readBrowserSnapshot } from './browser-session-state.mjs';
import { platformPage } from './login-window-tab.mjs';
import fs from 'node:fs';
import { L1_DUP_WIN_MS } from './l1dup.mjs';
import { bSetOf } from './acc-sets.mjs';
import { holder, edan } from './account.mjs';
import { fhReadSession, fhPickApp, fhScopeError, fhScopeKey } from './fh-session.mjs';
const BOOK = process.argv[2] || '';
const CHAIN = (process.argv[3] || process.env.L1_CHAIN || 'std').toLowerCase() === 'nb' ? 'nb' : 'std';
const ACC = String(process.env.ACCOUNT || 'B').toUpperCase();
process.env.ACCOUNT = ACC;
if (!['A','B','C'].includes(ACC)) { console.error('凤凰网账号侧须为 A/B/C');process.exit(4); }
const READ_ONLY = ['FH_POOL_PROBE','FH_LIST_TPL','FH_LOGIN_PROBE','FH_SCOPE_DISCOVER','FH_SESSION_DIAG'].some(k=>process.env[k]==='1');
if (!BOOK && !READ_ONLY && !(process.env.FH_TICKET_KEY && process.env.FH_BOOK_ID)) { console.error('用法: node runner/fh-api.mjs "<书名>" [std|nb]');process.exit(2); }
const PORT = Number(process.env.FH_PORT || 9298);
const SUBMIT = process.env.FH_SUBMIT === '1';
const FORCE = process.env.FH_FORCE === '1';
const MARK = process.env.FH_MARK || '1';
const PLAT = '凤凰网';
// Diagnostics must never consult legacy credentials, even when invoked without probe flags.
if (process.env.FH_SESSION_DIAG === '1') process.env.L1_PROBE_SESSION = '1';
const rawSetId = String(process.env.L1_ACC_SET || '').trim();
const ticketKey = process.env.FH_TICKET_KEY;
const context = ticketKey ? readRunContext() : null;
if (ticketKey && (READ_ONLY || context?.platform !== '凤凰网' || ticketKey.slice(0,16) !== process.env.L1_PROBE_SESSION)) throw Error('fh-ticket-context-required');
const fhSetPick = context?.entry || (rawSetId ? bSetOf(rawSetId, ACC, CHAIN) : null);
const fhSet = fhSetPick && !fhSetPick.builtin ? fhSetPick : null;
if (rawSetId && !fhSetPick) {console.error('凤凰网账户池未注册或链不匹配，禁止回落原配置');process.exit(4);}
const fhNode = fhSet?.plats?.凤凰网;
const LEGACY = ACC === 'B' && !fhSet && !process.env.L1_LOGIN_ACCOUNT && !process.env.L1_PROBE_SESSION;
let cfg = {};
if (LEGACY) {try {cfg=JSON.parse(fs.readFileSync(new URL('./config-fh.json',import.meta.url),'utf8'));} catch { /* 缺配置只影响本机原配置，不借其他侧 */ }}
let lpNode = null;
if (LEGACY) {try {lpNode=JSON.parse(fs.readFileSync(new URL('./l1-params.json',import.meta.url),'utf8')).platforms?.凤凰网?.[ACC] || null;} catch {}}
const HOLDER_NAME = holder();
const E_STD = fhSet ? String(fhSet.edan || '') : edan(PLAT);
const E_NB = '抖超超小';
const E = CHAIN === 'nb' ? E_NB : E_STD;
const PF = process.env.FH_PF || '中短';
const die = (code,msg)=>{console.error(msg);process.exit(code);};
const log = (...args)=>console.error('[fh]',...args);
const flushExit = async(code=0)=>{await new Promise(r=>process.stdout.write('',r));process.exit(code);};
const nodeOf = n => {
 if (!n?.recharge) return null;
 const rc=(n.recharge['1'] || n.recharge['2']) ? n.recharge['1'] : n.recharge;
 return {short_template_id:String(rc?.id || ''),short_name:String(rc?.name || ''),deduction_template_id:String(n.callback?.id || ''),deduct_name:String(n.callback?.name || '')};
};
const tpl = fhSet ? nodeOf(fhNode) : (lpNode && nodeOf(lpNode[CHAIN])) || cfg.tpl?.[CHAIN] || null;
const tplSrc = fhSet ? '本机账户池' : '本机原配置';
if (!READ_ONLY && (!tpl?.short_template_id || !tpl?.deduction_template_id)) die(4,'凤凰网缺本账号的回传/充值配置，请先新建并配置账户池');
if (fhSet && (!fhNode?.account || !fhNode?.password || !fhNode?.miniapp || fhScopeError(fhNode.fhScope))) die(4,'凤凰网账户池缺账号、小程序或原生作用域，请测试登录并重新选择小程序后保存');
let requestedScope = fhNode?.fhScope || (LEGACY ? cfg.scope : null);
if (process.env.FH_SCOPE) {try {requestedScope=JSON.parse(process.env.FH_SCOPE);}catch {die(4,'凤凰网小程序作用域格式错误');}}
let FH_MP = String(process.env.FH_APP || fhNode?.miniapp || (LEGACY ? lpNode?.miniapp || cfg.scope?.packageLabel || '' : ''));
const LOGIN_ACCOUNT = String(process.env.L1_LOGIN_ACCOUNT || fhNode?.account || '');
const SFX = fhSet ? String(fhSet.chanSfx || '') : '';
if (fhSet && !SFX) die(4,'凤凰网账户池缺链名尾标，禁止跨池复用');
if (process.env.FH_LIST_TPL === '1') {
 console.log(JSON.stringify({平台:PLAT,账号:ACC,端口:PORT,参数真源:tplSrc,小程序:FH_MP,std:nodeOf(lpNode?.std),nb:nodeOf(lpNode?.nb),提示:'新账号候选须在测试登录会话中实时获取，不回落其他账号配置'}));await flushExit(0);
}

// ── CDP 连接（附着凤凰页；页面内 fetch 走浏览器会话，凭据/cookie 零外泄）────────────────
let _ws, _id = 0; const _pend = new Map();
const connect = async () => {
  let list;
  try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(4000) })).json(); }
  catch { die(2, `端口 ${PORT} CDP 不可达 → 先跑 DISPLAY=:0 node runner/ensure-port.mjs ${PORT}`); }
  const page = platformPage(list, 'https://cp.yc.ifeng.com');
  if (!page) die(2, `端口 ${PORT} 无凤凰页面（自动开页后仍无），停问作者`);
  if (process.env.FH_SESSION_DIAG !== '1' && process.env.FH_SCOPE_DISCOVER !== '1' && /login/i.test(page.url) && !/main\/index/.test(page.url)) die(3, `页面停登录页（${page.url}）→ 需作者人工登录（有头口 ${PORT} 输验证码；跑手禁自动填登）`);
  _ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { _ws.onopen = res; _ws.onerror = () => rej(new Error('ws')); }).catch(() => die(2, 'CDP ws 连接失败'));
  _ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && _pend.has(m.id)) { const p = _pend.get(m.id); _pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  };
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++_id; _pend.set(i, { res, rej }); _ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) die(2, `页面执行异常: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result?.value;
};

// ── 作用域（cookie 三件套；不设=模版下拉全空，2026-11-11 实测）─────────────────────────
const setScope = scope => ev(`(() => {
  const s = ${JSON.stringify(scope)};
  document.cookie = 'session_distributor_id=' + s.session_distributor_id + ';path=/';
  document.cookie = 'session_platform_id=' + s.session_platform_id + ';path=/';
  document.cookie = 'session_package_value=' + s.session_package_value + ';path=/';
  return document.cookie;
})()`);

// ── 页面内 fetch 工具（POST 表单 / GET 页，返回 HTML 由页面自己解析）────────────────────
const postForm = (url, obj) => ev(`(async () => {
  const b = new URLSearchParams(${JSON.stringify(obj)});
  const t = await fetch(${JSON.stringify(url)}, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b }).then(r => r.text());
  if (/login/i.test(location.href) || t.includes('login_login')) return { __loginDead: true };
  const d = new DOMParser().parseFromString(t, 'text/html');
  const ths = [...d.querySelectorAll('th')].map(x => x.innerText.trim()).filter(Boolean);
  const rows = [...d.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.trim().replace(/\\s+/g, ' ')));
  return { ths, rows, htmlLen: t.length };
})()`);
const getHtml = url => ev(`(async () => {
  const t = await fetch(${JSON.stringify(url)}).then(r => r.text());
  if (t.includes('login_login')) return { __loginDead: true };
  return { html: t };
})()`);

const cellIdx = (ths, name, nTd) => {           // 列定位：表头数 vs 单元格数差 1 = 首列复选框
  const i = ths.indexOf(name); if (i < 0) return -1;
  return nTd === ths.length + 1 ? i + 1 : i;
};

// ── 1. 登录判定 + 作用域 ────────────────────────────────────────────────────────────────
let http;
if (ticketKey) {
  const { openFhHttp } = await import('./fh-http.mjs');
  http = await openFhHttp(readBrowserSnapshot(process.cwd(), ticketKey), ACC, fhNode, {allowSubmit:SUBMIT, appType:process.env.FH_APP_TYPE});
} else {
  await connect();
}
// Independent read-only diagnosis: never set scope, request candidates, search books or build links.
if (process.env.FH_SESSION_DIAG === '1') {
 const cookies = ((await send('Network.getCookies',{urls:['https://cp.yc.ifeng.com/','https://cp.yc.ifeng.com/cp/main/index']})).cookies || []).filter(c=>c.name==='session_user_name');
 const diagnostic = await ev(`(async()=>{
  const r=await fetch('/cp/main/index',{credentials:'include'}),html=await r.text(),d=new DOMParser().parseFromString(html,'text/html');
  const u=new URL(r.url),cookieValues=document.cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith('session_user_name=')).map(x=>{try{return decodeURIComponent(x.slice('session_user_name='.length));}catch{return '';}});
  const base=new URL(d.querySelector('base[href]')?.getAttribute('href')||r.url,r.url);
  const scripts=[...d.querySelectorAll('script[src]')].map(x=>{const u=new URL(x.getAttribute('src'),base);return {origin:u.origin,path:u.pathname};});
  const nativeResponse=await fetch('/cp/head/getUname.do?tm='+Date.now(),{method:'POST',credentials:'include',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:''});
  const nativeText=await nativeResponse.text();let nativeData;try{nativeData=JSON.parse(nativeText);}catch{}
  const rows=Array.isArray(nativeData?.list)?nativeData.list:[];
  const fields=rows.map(row=>row&&typeof row==='object'?Object.entries(row).map(([name,value])=>({name,type:value===null?'null':typeof value,nonempty:value!==null&&value!==undefined&&String(value).trim()!==''})):[]);
  const equality=rows.map(row=>({cookieEqualsUsername:cookieValues.length>0&&cookieValues.every(value=>value===String(row?.USERNAME??'')),cookieEqualsUserId:cookieValues.length>0&&cookieValues.every(value=>value===String(row?.USER_ID??''))}));
  return {page:{origin:location.origin,path:location.pathname,ready:document.readyState,baseOrigin:new URL(document.baseURI).origin,basePath:new URL(document.baseURI).pathname,headScripts:[...document.querySelectorAll('script[src]')].map(x=>new URL(x.src)).filter(x=>x.pathname.endsWith('/head.js')).map(x=>({origin:x.origin,path:x.pathname}))},response:{status:r.status,origin:u.origin,path:u.pathname,loginForm:html.includes('login_login')||!!d.querySelector('#loginForm')},identity:{documentCookiePresent:cookieValues.length>0,documentCookieNonempty:cookieValues.some(Boolean),scripts,native:{status:nativeResponse.status,contentType:nativeResponse.headers.get('content-type'),origin:new URL(nativeResponse.url).origin,path:new URL(nativeResponse.url).pathname,loginHtml:nativeText.includes('login_login')||!!new DOMParser().parseFromString(nativeText,'text/html').querySelector('#loginForm'),jsonObject:!!nativeData&&typeof nativeData==='object'&&!Array.isArray(nativeData),topFields:nativeData&&typeof nativeData==='object'?Object.keys(nativeData):[],listArray:Array.isArray(nativeData?.list),count:rows.length,fields,equality}}};
 })()`);
 console.log(JSON.stringify({ok:true,diagnostic,cookies:cookies.map(c=>({present:true,nonempty:!!c.value,domain:c.domain,path:c.path,httpOnly:!!c.httpOnly,secure:!!c.secure,sameSiteNonempty:!!c.sameSite})),cookieConflict:new Set(cookies.map(c=>c.value).filter(Boolean)).size>1}));
 if(_ws)_ws.close();await flushExit(0);
}
async function selectBrowserScope() {
  let session;
  try {session=await fhReadSession(ev,{loginAccount:LOGIN_ACCOUNT,idAnchor:String(process.env.FH_ID_ANCHOR || fhNode?.idAnchor || ''),scope:(process.env.FH_LOGIN_PROBE==='1'||process.env.FH_SCOPE_DISCOVER==='1') ? null : requestedScope,authOnly:process.env.FH_LOGIN_PROBE==='1',appType:process.env.FH_APP_TYPE});}
  catch(e){if(process.env.FH_SCOPE_DISCOVER==='1'){console.log(JSON.stringify({ok:false,error:e.code,detail:e.message}));if(_ws)_ws.close();await flushExit(0);}die(e.code==='login-required'?3:4,e.message);}
  if (process.env.FH_LOGIN_PROBE === '1') {console.log(JSON.stringify({ok:true,whoami:session.whoami,detail:'凤凰网当前账号登录态有效'}));if(_ws)_ws.close();await flushExit(0);}
  if (process.env.FH_SCOPE_DISCOVER === '1' || (process.env.FH_POOL_PROBE==='1' && !FH_MP)) {console.log(JSON.stringify({...session,manualLogin:true}));if(_ws)_ws.close();await flushExit(0);}
  // 兼容已打开旧页面的组合键：仅从本次已核验会话的同作用域唯一候选取真实名。
  if (requestedScope && process.env.FH_APP === fhScopeKey(requestedScope)) {
   const scopedApps = session.miniapp.filter(app => fhScopeKey(app.scope) === fhScopeKey(requestedScope));
   if (scopedApps.length !== 1) die(4,'凤凰网所选小程序未在当前账号中唯一命中，请刷新并选择对应分销主体的小程序');
   FH_MP = scopedApps[0].名;
  }
  let selected;
  try {selected=fhPickApp(session.miniapp,FH_MP,requestedScope);}catch(e){die(4,e.message);}
  await setScope(selected.scope);
  log('已核验当前账号及小程序作用域');
  if (process.env.FH_POOL_PROBE === '1') {
   const c=await ev(`(async () => {
    const html=await fetch('put/rule/add.do?is_iaa=0').then(r=>r.text());
    if(html.includes('login_login'))return {loginDead:true};
    const doc=new DOMParser().parseFromString(html,'text/html');
    const list=name=>[...doc.querySelectorAll('select[name="'+name+'"] option')]
      .filter(option=>option.value&&option.textContent.trim())
      .map(option=>({名:option.textContent.trim(),id:String(option.value)}));
    return {recharge:list('short_template_id'),callback:list('deduction_template_id')};
   })()`);
   if(c.loginDead)die(3,'凤凰网当前会话需人工验证码登录');
   if(!c.recharge.length||!c.callback.length)die(4,'凤凰网当前小程序无充值/回传候选');
   console.log(JSON.stringify({...c,miniapp:[selected],whoami:session.whoami,scope:selected.scope,manualLogin:true}));if(_ws)_ws.close();await flushExit(0);
  }
}
if (!http) await selectBrowserScope();

// ── 2. 搜书（可选书单，按名精确匹配）──────────────────────────────────────────────────
const readTable = http ? http.table : postForm;
let bookId = process.env.FH_BOOK_ID || '';
let verifiedBookName = '';
let gender = '', bookTypeSel = '1';
if (!bookId || http) {
  const r = await readTable('put/books/list.do', { bookName: bookId ? '' : BOOK, bookIdsExt: bookId, bookCatId: '', sync_status: '', auth_status: '', bookType: '1' });
  if (r.__loginDead) die(3, '搜书被弹回登录页 → 登录态失效，需作者人工登录');
  const { ths, rows } = r;
  const iId = cellIdx(ths, '书籍ID', rows[0]?.length ?? 0), iNm = cellIdx(ths, '书籍名称', rows[0]?.length ?? 0),
        iCat = cellIdx(ths, '分类', rows[0]?.length ?? 0), iAudit = cellIdx(ths, '抖音审核状态', rows[0]?.length ?? 0),
        iAuth = cellIdx(ths, '抖音授权状态', rows[0]?.length ?? 0);
  if (iId < 0 || iNm < 0) die(2, `可选书单返回结构不符（表头=${ths.join('/')}）`);
  const exact = rows.filter(x => bookId ? x[iId] === bookId && (!BOOK || BOOK === bookId || x[iNm] === BOOK) : x[iNm] === BOOK);
  if (!exact.length) die(5, `内容库无此书: 「${BOOK}」（候选=${rows.slice(0, 5).map(x => x[iNm]).join(' / ') || '空'}）`);
  if (exact.length > 1) log(`⚠️ 同名 ${exact.length} 本，取返回序第一本（bookId=${exact[0][iId]}）`);
  const row = exact[0];
  bookId = row[iId];
  verifiedBookName = row[iNm];
  const cat = row[iCat] || '';
  gender = cat.includes('女频') ? '女频' : cat.includes('男频') ? '男频' : '';
  if (iAudit >= 0 && row[iAudit] && row[iAudit] !== '上架') log(`⚠️ 抖音审核状态=${row[iAudit]}（非上架）`);
  if (iAuth >= 0 && row[iAuth] && row[iAuth] !== '已授权') log(`⚠️ 抖音授权状态=${row[iAuth]}（非已授权）`);
}
const nameForLink = verifiedBookName || BOOK;
const REMARK = `${fhSet?.namingEdan || E}-${HOLDER_NAME}-${String(nameForLink).trim()}${SFX}`;
log(`bookId=${bookId} 备注=${REMARK}`);

// ── 3. 模版校验（id 钉选；miss=exit 4 禁猜）──────────────────────────────────────────
// ⛔ 2026-11-12 RCA 根治（UI 真实请求 diff 实证）：**必须 `?is_iaa=0`**——UI 弹窗 URL 带 `is_iaa=0`、
//   hidden 提交 `is_iaa=0`；我方原先用 `?is_iaa=`（空）→ 服务端回 `msg="success"` 页却**静默不落行**
//   （4 次实证零落行，全维扫描查无）。其余字段与 UI 逐字段一致（diff 见 runner/tmp/fh-rca3-report 系列）。
const addPage = http ? null : await getHtml('put/rule/add.do?is_iaa=0');
if (addPage?.__loginDead) die(3, '创建页被弹回登录页 → 登录态失效，需作者人工登录');
const formInfo = http ? await http.form() : await ev(`(() => {
  const d = new DOMParser().parseFromString(${JSON.stringify(addPage.html)}, 'text/html');
  const f = d.querySelector('form'); if (!f) return { noForm: true };
  const opts = n => { const s = f.querySelector('select[name=' + n + ']'); return s ? [...s.options].map(o => o.value) : null; };
  const radios = {};
  [...f.querySelectorAll('input[type=radio]')].forEach(r => { if (r.checked || radios[r.name] === undefined) radios[r.name] = r.value; });
  const hidden = {}; [...f.querySelectorAll('input[type=hidden]')].forEach(i => hidden[i.name] = i.value);
  return { action: f.getAttribute('action'), method: f.method, opts: { short: opts('short_template_id'), ded: opts('deduction_template_id') },
           radioChecked: radios, hidden, hasReader: !!f.querySelector('input[name=reader_type]') };
})()`);
if (formInfo.noForm) die(2, '创建规则页无表单（返回异常）');
if (formInfo.opts.short && !formInfo.opts.short.includes(String(tpl.short_template_id)))
  die(4, `短篇充值模版未命中: 要 ${tpl.short_template_id}(${tpl.short_name})，候选=${formInfo.opts.short.filter(v => v).join(',')}`);
if (formInfo.opts.ded && !formInfo.opts.ded.includes(String(tpl.deduction_template_id)))
  die(4, `回传扣量模版未命中: 要 ${tpl.deduction_template_id}(${tpl.deduct_name})，候选=${formInfo.opts.ded.filter(v => v).join(',')}`);
log(`模版 ok: 充值=${tpl.short_template_id}/${tpl.short_name} 回传=${tpl.deduction_template_id}/${tpl.deduct_name}`);

// ── 4. 同名预检 + 30min 防重窗（统一口径：最新一条 <30min 复用吐契约、≥30min 重建）────────────
const RULE_THS = null; // 表头在回查里现取
const queryRules = async () => {
  const r = await readTable('put/rule/list.do', { is_iaa: '', bookName: '', bookId: String(bookId), utm: '', remark: http ? REMARK : '' });
  if (r.__loginDead) die(3, '规则列表被弹回登录页 → 登录态失效，需作者人工登录');
  return r;
};
const pickLatest = (r, wantRemark, exclude = null) => {
  const { ths, rows } = r;
  const nTd = rows[0]?.length ?? ths.length;
  const c = {
    lid: cellIdx(ths, 'ID', nTd), bookId: cellIdx(ths, '书籍ID', nTd), utm: cellIdx(ths, 'utm', nTd),
    page: cellIdx(ths, '启动页面', nTd), param: cellIdx(ths, '启动参数', nTd), url: cellIdx(ths, '启动地址', nTd),
    at: cellIdx(ths, '创建时间', nTd), remark: cellIdx(ths, '备注信息', nTd), bookType: cellIdx(ths, '书籍类型', nTd)
  };
  if (Object.values(c).some(v => v < 0)) die(2, `规则列表表头不符: ${ths.join('/')}`);
  const hits = rows.filter(x => String(x[c.remark] || '').trim() === wantRemark && (!http || x[c.bookId] === String(bookId)) && !exclude?.has(x[c.lid]));   // 两侧 trim（UI 手填备注会带前导空格）
  if (!hits.length) return null;
  if (http && (hits.some(row => !/^\d+$/.test(row[c.lid])) || (exclude && hits.length !== 1))) die(6, '凤凰网匹配记录的推广 ID 无法唯一确认');
  hits.sort((a, b) => String(b[c.at]).localeCompare(String(a[c.at])));
  const top = hits[0];
  const t = Date.parse(String(top[c.at]).replace(/\.\d+$/, '').replace(' ', 'T'));
  return { row: top, c, atMs: t, lid: top[c.lid], utm: top[c.utm], page: top[c.page], param: top[c.param], url: top[c.url], bookType: top[c.bookType] };
};
const contractOf = hit => ({
  账号: ACC,
  ...(verifiedBookName ? { 书名: verifiedBookName } : {}),
  书籍ID: String(bookId),
  // 命名码 NB 前缀（项目口径 2026-10-24：关键词含 NB → 整串最前加 NB，如 `NB【T向子龙-…】`；
  //   cl-run4 NC_RE 已容忍 `(?:NB)?` 前缀）
  命名码: `${CHAIN === 'nb' ? 'NB' : ''}【T${HOLDER_NAME}-B${ncBookLocal(nameForLink)}-P${PLAT}-PF${PF}-E${E}-FG${hit.lid}】`,
  推广ID: String(hit.lid),
  推广链接: hit.url && hit.url.includes('?') ? hit.url : `${hit.page}?${hit.param}`,
  首个付费章: '',
  标号: String(MARK),
  男女频: gender
});
function ncBookLocal(name) {   // 命名码 B 段 = 逗号首/前段、最多 8 字（与 nc.mjs ncBook 同规则，仅命名码用）
  const s = String(name).split(/[，,]/)[0];
  return s.length > 8 ? s.slice(0, 8) : s;
}

const before = await queryRules();
const found = pickLatest(before, REMARK);
const previousIds = http ? new Set(before.rows.map(row => row[cellIdx(before.ths, 'ID', row.length)])) : null;
if (found && !FORCE) {
  const age = Date.now() - found.atMs;
  if ((http && !Number.isFinite(found.atMs)) || (Number.isFinite(found.atMs) && age < L1_DUP_WIN_MS && (http || age >= 0))) {
    log(`复用同名推广记录：lid=${found.lid} 创建于 ${found.atMs ? new Date(found.atMs).toISOString() : '时间不可解析，保守复用'}`);
    console.log(JSON.stringify(contractOf(found)));
    await flushExit(0);
  }
  log(`同名最新一条 ${age >= 0 ? Math.round(age / 3600000) + 'h' : '时间不可解析'} ≥30min → 放行重建`);
}
if (found) log(`同名行已存在（lid=${found.lid}）但 ${FORCE ? 'FH_FORCE=1' : '超窗'}`);

// ── 5. 创建（真写需 FH_SUBMIT=1；否则只打印 payload）─────────────────────────────────
const payload = {
  ...(formInfo.hidden || {}),           // id/is_iaa/data_version 取自表单实值
  is_iaa: '0',                          // ⛔ 根治：恒 0（UI 实证；空串=服务端静默不落行）
  incr: '',                             // utm 不填 → 服务端自动生成 5 位（占位符原文）
  book_id: String(bookId),
  book_type: formInfo.radioChecked?.book_type || '1',   // 1=短篇故事（缺省）
  ...(formInfo.hasReader ? { reader_type: formInfo.radioChecked?.reader_type || '' } : {}),
  short_template_id: String(tpl.short_template_id),
  coin_template_id: '', vip_template_id: '',           // 短篇不涉及长篇/会员模版
  deduction_template_id: String(tpl.deduction_template_id),
  remark: REMARK
};

if (!SUBMIT) {
  log('零写入档（缺省）：不 POST save.do；要真建链须作者明令 + FH_SUBMIT=1');
  console.log(JSON.stringify({ zeroWrite: true, action: formInfo.action, chain: CHAIN, bookId, remark: REMARK, payload }));
  await flushExit(0);
}

const saved = http ? await http.submit(formInfo,payload) : await ev(`(async () => {
  const b = new URLSearchParams(${JSON.stringify(payload)});
  const r = await fetch(${JSON.stringify(formInfo.action || 'put/rule/save.do')}, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b });
  const t = await r.text();
  return { status: r.status, len: t.length, login: t.includes('login_login'), body: t.slice(0, 6000) };
})()`);
if (saved.login) die(3, '创建被弹回登录页 → 登录态失效，需作者人工登录（禁重发防重复建链）');
// 正文存档（RCA 用；2026-11-12 作者令第③项补检测：服务端异常页=HTTP 200 + `?????? (500)` + Java 栈，
//   不含旧标记 `应用程序异常`/`异常 (\d+)` → 旧检测对此族全盲，exit 6 假回查未命中）
try { fs.writeFileSync(new URL(`./tmp/fh-save-resp-${Date.now()}.html`, import.meta.url), String(saved.body || '')); } catch {}
const errMark = saved.status >= 400 ? `status=${saved.status}`
  : (/\(5\d\d\)|java\.lang\.[A-Za-z]+Exception|应用程序异常|异常 \(\d+\)/.test(String(saved.body || '')) ? 'error-page(5xx族)' : '');
if (errMark) die(2, `创建接口异常【${errMark}】status=${saved.status} len=${saved.len} 正文头=${
  String(saved.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)
}（请求已派发，禁重发防重复建链；正文已存 runner/tmp/fh-save-resp-*.html）`);
log(`save.do status=${saved.status} len=${saved.len}（正文存档 runner/tmp/fh-save-resp-*.html）`);

// ── 6. 回查裁决（未命中 exit 6，禁重发）───────────────────────────────────────────────
let hit = null;
for (let i = 0; i < 6 && !hit; i++) {
  hit = pickLatest(await queryRules(), REMARK, previousIds);
  if (!hit) await new Promise(r => setTimeout(r, 1500));
}
if (!hit) die(6, `创建后回查未命中（bookId=${bookId} remark=${REMARK}）→ 禁重发防重复建链，停问作者`);
const out = contractOf(hit);
console.log(JSON.stringify(out));
await flushExit(0);
