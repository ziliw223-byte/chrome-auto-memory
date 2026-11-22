#!/usr/bin/env node
// 巨量引擎·添加旧版微信小程序 跑手（2026-10-29 A+NB 新阶段，L2 入库成功后每本自动提 1 条）
// 表单路径（人工实录 runner/tmp/wxapp-clicks.jsonl 复刻）：
//   资产→小程序/小游戏→微信小程序→添加资产→添加旧版微信小程序 → create-edit?ebpid=<组织>&pageType=create&assetGeneration=1
//   第一步：主体（下拉选 武汉六月传媒科技有限公司经开区第二分公司）→ 类型=小说 → 细分=都市社会-都市生活（级联）→ 下一步
//   第二步：原始ID(div#username)=平台 gh_、名称(div#name)=平台小程序名、路径参数(div#path)=整条 promoteUrl 原样、
//          备注（若表单有）=超超小-汪自立-<书名>、两处「点击添加」上传（图标 div#icon + 文件卡）→ 提交
// 用法：node ocean-wxapp.mjs --file tasks.json [--dry]
//   tasks.json = [{ bookName, promoteUrl, platform }]（platform=书单中文平台名，查 account.mjs WXAPP_GH）
//   env：OCEAN_PORT（缺省 oceanPort()，A+NB 网关注 9286）、OCEAN_EBPID（缺省 tmp/ocean-env.json）
//        DRY=1|WXAPP_NO_SUBMIT=1|--dry = 填完不提交；WXAPP_UPLOAD=0 = 跳过上传（未证实必填，见风险注）
//        WXAPP_API=0 = 退回 UI 点选路（缺省=API 主路，2026-10-30 作者令「走 API」）
// 平台不在 WXAPP_GH 表 → 跳过记 warn 不阻塞；单本失败记状态不中断整批（exit 2 汇总）。
// 前置：有头 Chrome 在 9286（.t1-ocean-profile，一类组织）；被重定向登录页=登录态失效，停下找人过验证。
import { platformPage } from './login-window-tab.mjs';
import fs from 'fs';
import { fileURLToPath } from 'node:url';
import path from 'path';
import { spawnSync } from 'child_process';
import { envBFile, oceanPort, wxappGhOf, acc, tier, holder } from './account.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const _envP = path.join(ROOT, 'runner', 'tmp', envBFile());
const _oenv = fs.existsSync(_envP) ? JSON.parse(fs.readFileSync(_envP, 'utf8')) : {};
const EBPID = process.env.OCEAN_EBPID || _oenv.ebpid;
if (!EBPID) { console.error('[ocean-wxapp] 缺 ebpid：先跑 node runner/ocean-login.mjs 识别（或 OCEAN_EBPID 直传）'); process.exit(1); }
// A+NB 巨量触点硬口径（2026-10-29 作者令）：恒一类口 9286（有头 .t1-ocean-profile，组织 1867790684473355）。
// 网关对 A+NB 注 OCEAN_PORT=9286；单本手跑缺省 oceanPort()（一类 A=9286）。禁回落 9224（二类组织，无旧版库）。
const PORT = +(process.env.OCEAN_PORT || oceanPort());
if (acc() === 'A' && PORT === 9224) { console.error('[ocean-wxapp] A+NB 禁用二类口 9224（ebpid=1878456355148105 无旧版库）→ 用 OCEAN_PORT=9286'); process.exit(1); }

// 同端口整跑互斥（与 ocean-add 同型：同口只有一个页面 tab，防互抢）；陈旧锁 300s 自清，等锁上限 800s 放行
const LOCK = path.join(ROOT, 'runner', 'tmp', `ocean-wxapp-${PORT}.lock`);
let _locked = false;
const _releaseLock = () => { if (_locked) { try { fs.unlinkSync(LOCK); } catch {} _locked = false; } };
process.on('exit', _releaseLock);
for (const sg of ['SIGTERM', 'SIGINT']) process.on(sg, () => { _releaseLock(); process.exit(143); });
{
  const _t0 = Date.now();
  for (;;) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); _locked = true; break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = Infinity; try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch {}
      if (age > 300000) { try { fs.unlinkSync(LOCK); } catch {} continue; }
      if (Date.now() - _t0 > 800000) { console.error(`[ocean-wxapp] 等同端口锁超时(800s, port=${PORT})，放行继续（不删他人锁）`); break; }
      spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},2000)']);
    }
  }
}

const ARGV = process.argv.slice(2);
const DRY = process.env.DRY === '1' || process.env.WXAPP_NO_SUBMIT === '1' || ARGV.includes('--dry');
const UPLOAD = process.env.WXAPP_UPLOAD !== '0';
// 2026-10-30：icon 平台强校验精确 60×60（108×108 商品图被拒实测「小程序icon尺寸需要为60*60请重试」）
const IMG = path.join(ROOT, 'runner', 'assets', '商品图标60.jpeg');
const SUBJ = '武汉六月传媒科技有限公司经开区第二分公司'; // 主体（作者定，固定值）
const TYPE_TXT = '小说';
const CAT = ['都市社会', '都市生活'];                    // 细分级联（作者定）
const remarkOf = book => `超超小-${holder()}-${book}`; // 2026-10-30 作者口径：A=汪自立、B=向子龙（holder 按账号分流；原写死汪自立致 B 侧备注错）

// ── API 主路（2026-10-30 作者令「尝试走 API」；三接口契约=Fetch/Network 零写入实测 + bundle 实证，禁编造）──
//   ① 主体 POST list_ebp_company_infos → companyAuthInfos[0]（=UI 下拉第一个，作者令「选第一个」；GET 回 code:9 无权限）
//   ② 三图 POST /app_package/wechat/fileupload?cc_id=<ebpid> multipart 字段 file
//        icon 60×60 / head顶部头图 800×400 / material小程序图片 ≥3 张 800×400（UI 表单实为三块上传，非一块）
//   ③ 创建 POST …/AppletCreate?ebpid= —— ⚠️载荷=**顶层平铺**，data 内只放 auditCompanyId+tagInfo
//        （2026-10-30 Fetch 拦截零写入抓真实 UI 载荷对账实证：顶层 18 键 accountId/assetGeneration/category/
//         data/guideCopy/head/icon/introduction/label/material/name/operationType/path/remark/subject/
//         tagInfo/uniteFlag/username；旧版把 16 字段全塞 data 且缺 head/material → 服务端 500）
const API_MODE = process.env.WXAPP_API !== '0';
const API_CACHE = {};
// 分类 ID 链=抓包实测原值（小程序→小说→都市社会→都市生活；分类学 ID 与组织无关）
const TAGINFO = JSON.stringify({ category_id: 1030000000, category_name: '小程序', categories: [{ category_id: 1030200000, category_name: '小说', categories: [{ category_id: 1030204000, category_name: '都市社会', categories: [{ category_id: 1030204004, category_name: '都市生活' }] }] }] });

const fi = ARGV.indexOf('--file');
let TASKS = [];
if (fi >= 0 && ARGV[fi + 1]) {
  try { TASKS = JSON.parse(fs.readFileSync(ARGV[fi + 1], 'utf8')); } catch (e) { console.error('[ocean-wxapp] 任务 JSON 读取失败: ' + e.message); process.exit(1); }
  if (!Array.isArray(TASKS)) TASKS = [TASKS];
} else { console.error('用法: node ocean-wxapp.mjs --file tasks.json [--dry]；tasks.json=[{bookName,promoteUrl,platform}]'); process.exit(1); }

// 2026-10-30 根治：诊断落盘——网关只存子进程 outLen/errLen 不存正文 → 批内 wxapp 失败原因曾被整段丢弃（RCA 无据）；
//   全量输出同步落 tmp（文件名从 --file 的 wxapp-input-<batch>-<task> 派生），失败时直查 wxapp-run-<batch>-<task>.log
const _logTag = path.basename(ARGV[fi + 1] || '', '.json').replace(/^wxapp-(input-)?/, '') || String(Date.now());
const _logP = path.join(ROOT, 'runner', 'tmp', `wxapp-run-${_logTag}.log`);
const _oc = { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
for (const _m of ['log', 'warn', 'error']) console[_m] = (...a) => { try { fs.appendFileSync(_logP, `[${new Date().toISOString()}] ${a.map(x => String(x)).join(' ')}\n`); } catch {} _oc[_m](...a); };

console.log(`[ocean-wxapp] 账号=${acc()} 档=${tier() === '2' ? '二类' : '一类'} port=${PORT} ebpid=${EBPID} 本数=${TASKS.length}${DRY ? ' DRY(不提交)' : ''}${UPLOAD ? '' : ' 跳过上传'}`);

// ── CDP ──
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = platformPage(targets, 'https://business.oceanengine.com');
if (!page) { console.error(`[ocean-wxapp] ${PORT} 无页面`); process.exit(1); }
let ws, id = 0, pending = new Map();
const connect = url => new Promise((res, rej) => {
  ws = new WebSocket(url); id = 0; pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  ws.onopen = () => res(); ws.onerror = () => rej(new Error('ws 失败'));
});
const send = (method, params = {}) => new Promise((r, j) => {
  const i = ++id; pending.set(i, r);
  ws.send(JSON.stringify({ id: i, method, params }));
  setTimeout(() => { if (pending.has(i)) { pending.delete(i); j(new Error(method + ' 超时')); } }, 25000);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = async expr => {
  try {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return 'EXC:' + String(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text || '').slice(0, 200);
    return r.result?.result?.value;
  } catch (e) { return 'EXC:' + e.message; }
};
// 2026-10-30 根治（wxapp-probe 实测 exit 2「Cannot read properties of undefined (reading 'send')」）：
//   connect 此前只有定义、全文件零调用 → ws 恒 undefined → 首个 send 必炸，整跑手从未跑通过。
await connect(page.webSocketDebuggerUrl);
const clickAt = async (x, y) => {
  // 2026-10-30：bringToFront 超时曾整杀探针（wxapp-probe4 实测）→ 失败不阻断点击
  try { await send('Page.bringToFront'); } catch {}
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(150);
  for (const tp of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 });
  await sleep(500);
};
// 按表达式找元素中心点击（表达式须返回 Element 或 {x,y}）
const clickEl = async expr => {
  const pt = JSON.parse(String(await ev(`(() => { const e = ${expr}; if (!e) return 'null'; const r = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }); })()`)));
  if (!pt || pt === 'null') return false;
  await clickAt(pt.x, pt.y); return true;
};
// React 友好填值：native setter + input/change
const setVal = (sel, val) => ev(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return 'no-el';
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})()`);
// 行内标签 → 控件（label 文本含 key 的行里的 input/textarea）
const rowSel = key => `[...document.querySelectorAll('input,textarea')].filter(e => e.getClientRects().length > 0).find(e => { const p = e.closest('[class*="form-item"],[class*="formItem"],.auxo-form-item,[class*="row"],[class*="field"]') || e.parentElement; return p && (p.innerText || '').includes(${JSON.stringify(key)}); })`;
const setRowVal = (key, val) => ev(`(() => { const el = ${rowSel(key)}; if (!el) return 'no-row'; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);

// 按坐标上传（2026-10-30 B路）：点「点击添加」→拦 chooser→setFileInputFiles→resolveNode 对 chooser 节点本体
//   派 change（DOM 内无 input[type=file]，临时节点；对 document 派=落空→组件状态永不落定→提交永挂）→等落定
const uploadAt = async (x, y, imgPath, label) => {
  if (!UPLOAD) { console.log(`[ocean-wxapp] ${label} 上传跳过（WXAPP_UPLOAD=0）`); return 'skip'; }
  if (!fs.existsSync(imgPath)) { console.log(`[ocean-wxapp][warn] ${label} 缺素材 ${imgPath}，跳过上传`); return 'no-img'; }
  await send('DOM.enable');
  let chooser = null;
  const onMsg = e => { const m = JSON.parse(e.data); if (m.method === 'Page.fileChooserOpened') chooser = m.params; };
  ws.addEventListener('message', onMsg);
  await send('Page.enable');
  try { await send('Page.setInterceptFileChooserDialog', { enabled: true }); } catch {}
  await clickAt(x, y);
  for (let i = 0; i < 20 && !chooser; i++) await sleep(250);
  ws.removeEventListener('message', onMsg);
  try { await send('Page.setInterceptFileChooserDialog', { enabled: false }); } catch {}
  if (!chooser) { console.log(`[ocean-wxapp][warn] ${label} 未弹出文件选择器`); return 'no-chooser'; }
  await send('DOM.setFileInputFiles', { files: [imgPath], backendNodeId: chooser.backendNodeId });
  try {
    const rn = await send('DOM.resolveNode', { backendNodeId: chooser.backendNodeId });
    const oid = rn && rn.result && rn.result.object && rn.result.object.objectId;
    if (oid) await send('Runtime.callFunctionOn', { objectId: oid, functionDeclaration: `function() { this.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; }`, returnByValue: true });
  } catch {}
  for (let i = 0; i < 12; i++) {
    await sleep(1000);
    const st = String(await ev(`JSON.stringify((() => { const up = [...document.querySelectorAll('*')].some(e => /uploading|progress/i.test(String(e.className)) && e.getClientRects().length > 0); return { up }; })())`));
    if (!/"up":true/.test(st)) { console.log(`[ocean-wxapp] ${label} 落定`); return 'ok'; }
  }
  console.log(`[ocean-wxapp][warn] ${label} 上传未确认落定，继续`);
  return 'ok';
};

// 上传：优先 DOM.setFileInputFiles 打在组件内隐藏 input[type=file]；无 file input 则点「点击添加」拦 chooser
const uploadInto = async (containerExpr, label) => {
  if (!UPLOAD) { console.log(`[ocean-wxapp] ${label} 上传跳过（WXAPP_UPLOAD=0）`); return 'skip'; }
  if (!fs.existsSync(IMG)) { console.log(`[ocean-wxapp][warn] ${label} 缺素材 ${IMG}，跳过上传（待首跑验证是否必填）`); return 'no-img'; }
  await send('DOM.enable');
  const doc = await send('DOM.getDocument', { depth: -1 });
  const nid = JSON.parse(String(await ev(`(() => { const c = ${containerExpr}; const f = c && c.querySelector('input[type=file]'); if (!f) return 'null'; f.id = f.id || 'wxapp-file-' + Math.random().toString(36).slice(2); return JSON.stringify(f.id); })()`)));
  if (nid && nid !== 'null') {
    const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#' + nid });
    if (q.result?.nodeId) {
      await send('DOM.setFileInputFiles', { files: [IMG], nodeId: q.result.nodeId });
      await ev(`(() => { const f = document.getElementById(${JSON.stringify(nid)}); if (f) f.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
      await sleep(800);
      console.log(`[ocean-wxapp] ${label} 已注入文件 ${path.basename(IMG)}`);
      return 'ok';
    }
  }
  // 回落：点「点击添加」→ 文件选择器（2026-10-30 实测：必须先开 chooser 拦截，否则点出的是系统对话框、
  //   Page.fileChooserOpened 永不触发——同 ocean-add L366 口令）
  let chooser = null;
  const onMsg = e => { const m = JSON.parse(e.data); if (m.method === 'Page.fileChooserOpened') chooser = m.params; };
  ws.addEventListener('message', onMsg);
  await send('Page.enable');
  try { await send('Page.setInterceptFileChooserDialog', { enabled: true }); } catch {}
  await clickEl(`(() => { const c = ${containerExpr}; return c && [...c.querySelectorAll('*')].find(e => (e.innerText || '').replace(/\\s+/g, '').includes('点击添加') && e.getClientRects().length && e.children.length <= 3); })()`);
  for (let i = 0; i < 20 && !chooser; i++) await sleep(250);
  ws.removeEventListener('message', onMsg);
  try { await send('Page.setInterceptFileChooserDialog', { enabled: false }); } catch {}
  if (!chooser) { console.log(`[ocean-wxapp][warn] ${label} 未弹出文件选择器（可能非必填），继续`); return 'no-chooser'; }
  await send('DOM.setFileInputFiles', { files: [IMG], backendNodeId: chooser.backendNodeId });
  // 2026-10-30 根治②：chooser 场景 DOM 里无 input[type=file]（临时节点）→ 原「对 document 内 file input
  //   派 change」落空 → 上传组件状态永不落定 → 提交 handler 校验永挂（页面卡壳、零网络请求、submit-no-ack 实证）。
  //   正解=DOM.resolveNode 拿 chooser 节点本体对象 → callFunctionOn 对它派 change（冒泡）。
  try {
    const rn = await send('DOM.resolveNode', { backendNodeId: chooser.backendNodeId });
    const oid = rn && rn.result && rn.result.object && rn.result.object.objectId;
    if (oid) {
      await send('Runtime.callFunctionOn', { objectId: oid, functionDeclaration: `function() { this.dispatchEvent(new Event('change', { bubbles: true })); this.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; }`, returnByValue: true });
    } else {
      await ev(`(async () => { for (const nf of [...document.querySelectorAll('input[type=file]')]) { try { nf.dispatchEvent(new Event('change', { bubbles: true })); } catch {} } return 'ok'; })()`);
    }
  } catch (e) {
    await ev(`(async () => { for (const nf of [...document.querySelectorAll('input[type=file]')]) { try { nf.dispatchEvent(new Event('change', { bubbles: true })); } catch {} } return 'ok'; })()`);
  }
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    const st = String(await ev(`JSON.stringify((() => { const w = document.querySelector('.image-upload-wrapper') || document.querySelector('.oc-media-upload-wrapper'); if (!w) return { w: false }; const img = w.querySelector('img'); const up = [...w.querySelectorAll('*')].some(e => /uploading|progress|loading/i.test(String(e.className))); return { w: true, img: !!(img && (img.src || '').length > 20), uploading: up }; })())`));
    if (/"img":true/.test(st) && !/"uploading":true/.test(st)) { console.log(`[ocean-wxapp] ${label} 上传落定 ${st}`); break; }
    if (i === 14) console.log(`[ocean-wxapp][warn] ${label} 上传未确认落定（${st}），继续`);
  }
  await sleep(500);
  console.log(`[ocean-wxapp] ${label} chooser 已注入文件`);
  return 'ok';
};

// ── API 主路实现：单本创建旧版微信小程序（页内 fetch，凭据/CSRF 自动同源携带）──
async function apiCreate(book, url, wx) {
  // 0. 导航到同域页（fetch 需同源 + 查登录态）
  //   2026-11-02 RCA 根治（batch-20261101-2252-a/b 双机同错 page-not-ready(30s)，同码的 batch-20261031-1107/1530/1800 全绿）：
  //   实证链=导航前同 tab 查重 fetch code0（页面在 EBP 域、会话有效）→ create-edit 首载 30s 未就绪 →
  //   失败后 ~30s 同口 verify 导航回查成功（浏览器/会话/网络全健康）→ 平台侧该页瞬时挂起（双机同分钟同错）。
  //   代码级缺口=API 路原是「一轮 30s 不就绪即败、零现场」（UI 路 waitStep1 有强刷自愈、API 路没有）→ 补同款自愈：
  //   首轮未就绪 → warn 记现场（最后 href/readyState/EXC）→ 重发同一导航再等 30s；仍败才 fail 且 err 带现场快照。
  await send('Page.enable');
  const navUrl = `https://business.oceanengine.com/ebp/asset/mini-app-manager/wechat-applet/create-edit?ebpid=${EBPID}&pageType=create&assetGeneration=1`;
  const waitNavReady = async () => {
    let snap = { href: '', rs: '', exc: '' };
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      const h = String(await ev('location.href'));
      if (/login|passport|sso/.test(h)) return { st: 'login', snap };
      const onDomain = /business\.oceanengine\.com/.test(h);
      const rs = onDomain ? String(await ev('document.readyState')) : '';
      const bodyOk = onDomain ? await ev(`!!document.querySelector('body')`) === true : false;
      snap = { href: h.slice(0, 160), rs, exc: h.startsWith('EXC:') ? h.slice(0, 120) : '' };
      if (onDomain && rs === 'complete' && bodyOk) return { st: 'ok', snap };
    }
    return { st: 'timeout', snap };
  };
  await send('Page.navigate', { url: navUrl });
  let w = await waitNavReady();
  if (w.st === 'login') return { status: 'fail', err: 'login-required' };
  if (w.st !== 'ok') {
    console.log(`[ocean-wxapp][warn] ${book} create-edit 首轮 30s 未就绪（现场 href=${w.snap.href || '空'} rs=${w.snap.rs || '-'}${w.snap.exc ? ' exc=' + w.snap.exc : ''}）→ 重发导航再等 30s`);
    await send('Page.navigate', { url: navUrl });
    w = await waitNavReady();
    if (w.st === 'login') return { status: 'fail', err: 'login-required' };
    if (w.st !== 'ok') return { status: 'fail', err: `page-not-ready(30s+retry30s) lastHref=${w.snap.href || 'empty'} rs=${w.snap.rs || '-'}${w.snap.exc ? ' exc=' + w.snap.exc : ''}` };
  }

  // 2026-10-30 根治：csrftoken 原单次读=竞态（readyState=complete+body 后 cookie 仍可能未落盘；
  //   batch-20261030-1412 wxapp 3 秒早败实证、WSL 重启后同一流程 DRY 全绿=瞬时态）→ 轮询 ≤5×1s 再取
  let csrf = '';
  for (let i = 0; i < 5 && !csrf; i++) {
    if (i) await sleep(1000);
    csrf = String(await ev(`(document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/) || [])[1] || ''`));
  }
  if (!csrf) return { status: 'fail', err: 'no-csrftoken-cookie' };

  // 1. 主体：companyAuthInfos[0]（=UI 下拉第一个）
  //    2026-10-30 抓包修正：此接口是 POST+JSON 体+X-TT-HUME-PLATFORM:bp（GET 会回 code:9 无权限）
  if (!API_CACHE.company) {
    const r1 = await ev(`(async () => { try { const r = await fetch('/api/ebp/manage/qualification/list_ebp_company_infos?ebpid=${EBPID}', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-TT-HUME-PLATFORM': 'bp' },
      body: JSON.stringify({ ebpid: ${JSON.stringify(EBPID)}, filter: { relationTypes: [1, 2, 4] }, distinctByCompanyID: true, pagination: { page: 1, pageSize: 50 }, needAccountInfo: true }),
    }); return JSON.stringify(await r.json()); } catch (e) { return 'ERR:' + e.message; } })()`);
    let j = null; try { j = JSON.parse(r1); } catch {}
    const list = j && j.data && j.data.companyAuthInfos;
    if (!Array.isArray(list) || !list.length) return { status: 'fail', err: `subject-api:${String(r1).slice(0, 140)}` };
    API_CACHE.company = { companyId: String(list[0].companyId), companyName: list[0].companyName };
  }
  const comp = API_CACHE.company;

  // 2. 三图上传：icon(60×60) / head顶部头图(800×400) / material小程序图片×3(800×400)
  //    2026-10-30 Fetch 拦截零写入抓真实载荷对账根治：原 API 载荷把 16 字段全塞 data，而真实载荷是
  //    **顶层平铺**、data 里只放 auditCompanyId+tagInfo，且缺 head/material → 服务端 500（Internal Server Error）
  const IMG2 = path.join(ROOT, 'runner', 'assets', '测试图2to1.jpeg');
  const upFile = async (imgPath, label) => {
    const b64 = fs.readFileSync(imgPath).toString('base64');
    const rr = await ev(`(async () => { try {
      const bin = atob(${JSON.stringify(b64)}); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const fd = new FormData(); fd.append('file', new Blob([u8], { type: 'image/jpeg' }), ${JSON.stringify(label + '.jpeg')});
      const r = await fetch('/app_package/wechat/fileupload?cc_id=${EBPID}', { method: 'POST', body: fd, credentials: 'include', headers: { 'x-csrf-token': ${JSON.stringify(csrf)}, 'X-TT-HUME-PLATFORM': 'bp' } });
      return await r.text();
    } catch (e) { return 'ERR:' + e.message; } })()`);
    let j = null; try { j = JSON.parse(rr); } catch {}
    if (!j || j.code !== 0 || !j.url || !j.tos_key) return { err: `${label}-upload:${String(rr).slice(0, 160)}` };
    return { up: j };
  };
  const iconR = await upFile(IMG, 'icon');
  if (iconR.err) return { status: 'fail', err: iconR.err };
  const headR = await upFile(IMG2, 'head');
  if (headR.err) return { status: 'fail', err: headR.err };
  const mats = [];
  for (let i = 0; i < 3; i++) {
    const m = await upFile(IMG2, `material${i}`);
    if (m.err) return { status: 'fail', err: m.err };
    mats.push({ url: m.up.url, tosKey: m.up.tos_key, width: 800, height: 400, uri: '' });
  }

  // 3. AppletCreate 载荷（2026-10-30 Fetch 拦截抓真实 UI 载荷对账：顶层平铺 + data 仅 auditCompanyId/tagInfo）
  const payload = {
    accountId: EBPID, assetGeneration: 1, category: 2,
    data: { auditCompanyId: comp.companyId, tagInfo: TAGINFO },
    guideCopy: '',
    head: { width: 800, height: 400, url: headR.up.url, tosKey: headR.up.tos_key, uri: '' },
    icon: { width: 60, height: 60, url: iconR.up.url, tosKey: iconR.up.tos_key, uri: '' },
    introduction: '', label: [], material: mats,
    name: wx.name, operationType: 1, path: url,
    remark: remarkOf(book), subject: null, tagInfo: TAGINFO,
    uniteFlag: false, username: wx.gh,
  };
  console.log(`[ocean-wxapp] ${book} API 载荷就绪 主体=「${comp.companyName}」(${comp.companyId}) icon=${iconR.up.tos_key.slice(0, 16)}… head=${headR.up.tos_key.slice(0, 16)}… material×${mats.length}`);

  if (DRY) { console.log(`[ocean-wxapp] ${book} API DRY 停在创建前：`, JSON.stringify(payload).slice(0, 600)); return { status: 'dry' }; }

  // 4. 创建（单次，绝不重试防重复资产）；头=抓包原样（advertiserId/userId=0、x-csrf-token 空、x-csrftoken 实值）
  const r3 = await ev(`(async () => { try {
    const r = await fetch('/api/ebp/agwbff/common_auth/ad_hume_rpc_service/AppletCreate?ebpid=${EBPID}', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'x-csrftoken': ${JSON.stringify(csrf)}, 'x-csrf-token': '', 'advertiserId': '0', 'userId': '0' },
      body: ${JSON.stringify(JSON.stringify(payload))},
    });
    return await r.text();
  } catch (e) { return 'ERR:' + e.message; } })()`);
  let resp = null; try { resp = JSON.parse(r3); } catch {}
  const okCode = resp && (resp.code === 0 || resp.err_no === 0 || resp.errno === 0);
  if (okCode) {
    const instId = resp.data && (resp.data.instanceId || resp.data.instance_id || resp.data.appletId) || '';
    console.log(`[ocean-wxapp] ${book} API 创建成功（${wx.name}/${wx.gh}）${instId ? ' instanceId=' + instId : ''}`);
    return { status: 'ok', name: wx.name, gh: wx.gh, instanceId: String(instId) };
  }
  console.log(`[ocean-wxapp][error] ${book} API 创建未确认：${String(r3).slice(0, 300)}`);
  return { status: 'fail', err: `create-api:${String(r3).slice(0, 200)}` };
}

// ── 逐本处理 ──
const results = [];
for (const t of TASKS) {
  const book = String(t.bookName || '').trim();
  const url = String(t.promoteUrl || '');
  const wx = wxappGhOf(t.platform);
  if (!book || !url) { results.push({ book, status: 'fail', err: 'missing bookName/promoteUrl' }); console.log(`[ocean-wxapp][error] ${book || '(空书名)'} 缺书名或 promoteUrl`); continue; }
  if (!wx) { results.push({ book, status: 'skip', err: `platform-not-in-table:${t.platform}` }); console.log(`[ocean-wxapp][warn] ${book} 平台「${t.platform}」不在 WXAPP_GH 表 → 跳过不阻塞`); continue; }
  try {
    // 2026-10-30 查重闸（2239 批实锤：作者手建实例在、无查重又建一条重复资产）：EBP 侧已有本书实例
    //   （小程序名+gh 双配 + remark 末段=书名截断且 book 以其为前缀）→ 复用跳建记 skip，不重复建资产。
    //   searchKey=书名 可搜到 remark（EBP AppletList 实测）；查重失败（网络/解析）只 warn 不拦建。
    const dupBody = { assetGeneration: 1, category: 2, hierarchy: 1, name: '', operationType: 1, orderType: 4, pageNo: 1, pageSize: 20, searchKey: book, searchType: 1, selectFields: ['brandInfo', 'appUniteLock', 'uniteAccountParam', 'transWaitUpdateFlag'], status: -1, uniteFlag: false, username: '' };
    const dupR = String(await ev(`(async () => {
      const csrf = (document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/) || [])[1] || '';
      const r = await fetch('/api/ebp/agwbff/common_auth/ad_hume_rpc_service/AppletList?ebpid=${EBPID}', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf, 'x-csrf-token': '', 'advertiserId': '0', 'userId': '0', 'X-TT-HUME-PLATFORM': 'bp' }, body: ${JSON.stringify(JSON.stringify(dupBody))}, signal: AbortSignal.timeout(20000) });
      return await r.text();
    })()`));
    let dupJ = null; try { dupJ = JSON.parse(dupR); } catch {}
    if (dupJ && dupJ.code === 0) {
      const rbOf = rm => { const s = String(rm || ''); const i = s.lastIndexOf('-'); return i >= 0 ? s.slice(i + 1) : s; };
      const dupHit = ((dupJ.data && dupJ.data.applets) || []).find(a => a && a.name === wx.name && String(a.username || '') === wx.gh && (() => { const rb = rbOf(a.remark); return rb && book.startsWith(rb); })());
      if (dupHit) {
        results.push({ book, status: 'skip', reason: 'dup-instance', instanceId: String(dupHit.instanceId) });
        console.log(`[ocean-wxapp] ${book} 已有实例 ${dupHit.instanceId}（${wx.name}/${String(dupHit.remark || '').slice(0, 18)}…）→ 复用跳建`);
        continue;
      }
    } else {
      console.warn(`[ocean-wxapp][warn] ${book} 查重请求未成功（${dupR.slice(0, 80)}）→ 不拦建继续`);
    }
    // API 主路（2026-10-30）：整本走三接口，不再点 UI；WXAPP_API=0 回旧 UI 路
    if (API_MODE) {
      const r = await apiCreate(book, url, wx);
      results.push({ book, ...r });
      continue;
    }
    await send('Page.enable');
    const navUrl = `https://business.oceanengine.com/ebp/asset/mini-app-manager/wechat-applet/create-edit?ebpid=${EBPID}&pageType=create&assetGeneration=1`;
    await send('Page.navigate', { url: navUrl });
    // 2026-10-30：冷浏览器首载不定快（固定 3.5s 曾致表单未渲染快照为空）→ 轮询等「请选择主体」出现，上限 30s；
    //   SPA 卡「加载中...」实测不自愈（readyState=complete 但表单区空）→ 首轮未中强刷一次再等 30s，仍无才判失败
    const waitStep1 = async () => {
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        const h = String(await ev('location.href'));
        if (/login|passport|sso/.test(h)) return 'login';
        if (await ev(`!![...document.querySelectorAll('input')].find(e => e.getClientRects().length > 0 && /请选择主体/.test(e.placeholder || ''))`) === true) return 'ok';
      }
      return 'timeout';
    };
    let step1 = await waitStep1();
    if (step1 === 'timeout') {
      console.log(`[ocean-wxapp][warn] ${book} 首载 30s 未渲染（SPA 卡加载中）→ 强刷重试`);
      try { await send('Page.reload', { ignoreCache: true }); } catch {}
      step1 = await waitStep1();
    }
    const href = String(await ev('location.href'));
    if (step1 === 'login' || /login|passport|sso/.test(href)) { results.push({ book, status: 'fail', err: 'login-required' }); console.log(`[ocean-wxapp][error] ${book} 被重定向登录页 → 登录态失效，停手找人过验证`); continue; }
    if (step1 !== 'ok') { results.push({ book, status: 'fail', err: 'step1-not-rendered(30s+reload+30s)' }); console.log(`[ocean-wxapp][error] ${book} 强刷后仍未渲染第一步`); continue; }

    // 第一步：主体 → 类型 → 细分 → 下一步
    // 2026-10-30 sdiag 根因修复：rowSel 的 closest() 恒命中不含 label 文本的最近包裹层（|| parentElement
    //   因 closest 非空不回退）→ rowSel('主体') 恒 null → 主体从未点开、后续带病推进（dry 冒烟 fail 实证）。
    //   弃用 rowSel：改 placeholder/文本定位（probe8 实测绿路径）+ 每步回读验证，失败即停。
    // 2026-10-30 作者令「主体默认选第一个即可」→ 下拉首项（y>150 排除顶栏组织名误抓）；最多重开 3 次。
    const readFirstPt = () => ev(`JSON.stringify((() => {
      const os = [...document.querySelectorAll('li,[role="option"],[class*="option"],[class*="item"]')].filter(e => {
        const t = (e.innerText || '').replace(/\\s+/g, ''); const r = e.getBoundingClientRect();
        return r.y > 150 && e.getClientRects().length > 0 && t.length > 4 && t.length < 44 && e.children.length <= 3 && /(有限公司|百货店|工作室|商行|分公司|事务所|合作社)/.test(t);
      });
      if (!os.length) return 'null'; const r = os[0].getBoundingClientRect();
      // 2026-10-30 根治：内层曾再 JSON.stringify 一次 → JSON.parse 后 fp 仍是字符串、fp.x=undefined →
      //   选项永不被点、subject-not-selected(3x) 恒败（batch-20261030-1412 B路实证）；外层已 stringify，内层直接返对象
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), t: (os[0].innerText || '').replace(/\\s+/g, '').slice(0, 40) };
    })())`);
    const subjInputPt = () => ev(`JSON.stringify((() => { const e = [...document.querySelectorAll('input')].find(x => x.getClientRects().length > 0 && /请选择主体/.test(x.placeholder || '')); if (!e) return 'null'; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })())`);
    const readSubjVal = () => ev(`(() => { const e = [...document.querySelectorAll('input')].find(x => /请选择主体/.test(x.placeholder || '')); return e ? (e.value || '') : ''; })()`);
    // 2026-10-30 B路根治（batch-20261030-1412 subject-not-selected(3x) 实证）：①下拉选项懒加载——
    //   首开 ~1s 内容器还是「暂无数据」，原固定 sleep(1300) 读=边界竞态；②重试再点输入框会 toggle
    //   关闭已开下拉 → 后两试恒空。改：下拉已开不重点（防 toggle）+ 轮询等真选项或「暂无数据」早收敛（≤6s）
    const ddOpen = () => ev(`!![...document.querySelectorAll('.ovui-select__options')].find(e => e.getClientRects().length > 0 && !/hidden/.test(String(e.className)))`);
    let subjVal = '';
    for (let a = 0; a < 3 && !subjVal; a++) {
      let sp = null;
      try { sp = JSON.parse(String(await subjInputPt())); } catch { sp = null; }
      if (!sp || sp === 'null' || !sp.x) break;
      if (await ddOpen() !== true) { await clickAt(sp.x, sp.y); }
      let fp = null;
      for (let w = 0; w < 12 && !fp; w++) {
        await sleep(500);
        try { fp = JSON.parse(String(await readFirstPt())); } catch { fp = null; }
        if (fp && fp !== 'null' && fp.x) break;
        if (await ev(`[...document.querySelectorAll('.ovui-select__options')].some(e => e.getClientRects().length > 0 && !/hidden/.test(String(e.className)) && /暂无数据/.test(e.innerText || ''))`) === true) break;
      }
      if (fp && fp !== 'null' && fp.x) { await clickAt(fp.x, fp.y); await sleep(700); console.log(`[ocean-wxapp] ${book} 主体候选=「${fp.t}」`); }
      subjVal = String(await readSubjVal()).trim();
      if (!subjVal) await sleep(500);
    }
    if (!subjVal) { results.push({ book, status: 'fail', err: 'subject-not-selected(3x)' }); console.log(`[ocean-wxapp][error] ${book} 主体三试未选中`); continue; }
    console.log(`[ocean-wxapp] ${book} 主体=「${subjVal.slice(0, 40)}」`);

    // 类型=小说（文本定位；选中后「细分分类」输入框(placeholder 恰为 请选择)才出现 = 回读判据）
    await clickEl(`[...document.querySelectorAll('div,span,label,li')].find(e => e.getClientRects().length > 0 && (e.innerText || '').replace(/\\s+/g, '') === ${JSON.stringify(TYPE_TXT)} && e.children.length <= 2)`);
    await sleep(800);
    const typeOk = await ev(`[...document.querySelectorAll('input')].some(e => e.getClientRects().length > 0 && (e.placeholder || '') === '请选择')`);
    if (typeOk !== true) { results.push({ book, status: 'fail', err: 'type-not-selected(分类框未出现)' }); console.log(`[ocean-wxapp][error] ${book} 类型=小说 未生效`); continue; }

    // 细分分类级联：点「请选择」输入框（placeholder 恰等，天然排除主体）→ 都市社会 → 都市生活 → Esc
    await clickEl(`[...document.querySelectorAll('input')].find(e => e.getClientRects().length > 0 && (e.placeholder || '') === '请选择')`);
    await sleep(1100);
    for (const cat of CAT) {
      await clickEl(`[...document.querySelectorAll('.ovui-cascader-panel__item-label, li div, [role="option"], [class*="option"]')].filter(e => (e.innerText || '').trim() === ${JSON.stringify(cat)} && e.getClientRects().length > 0).pop()`);
      await sleep(900);
    }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(400);
    const catVal = String(await ev(`(() => { const e = [...document.querySelectorAll('input')].find(x => x.getClientRects().length > 0 && (x.placeholder || '') === '请选择'); return e ? (e.value || '') : ''; })()`)).trim();
    if (!catVal.includes(CAT[1])) { results.push({ book, status: 'fail', err: `cat-not-set(got:${catVal || '空'})` }); console.log(`[ocean-wxapp][error] ${book} 分类未落到「${CAT[1]}」（${catVal || '空'}）`); continue; }

    // 下一步 → 回读第二步（原始ID 框出现）；未进则带平台校验原文停
    if (!await clickEl(`[...document.querySelectorAll('button')].find(e => (e.innerText || '').replace(/\\s+/g, '') === '下一步' && e.getClientRects().length > 0)`)) {
      results.push({ book, status: 'fail', err: 'next-btn-not-found' }); continue;
    }
    let step2 = false;
    for (let i = 0; i < 12; i++) {
      await sleep(1000);
      if (await ev(`[...document.querySelectorAll('input')].some(e => e.getClientRects().length > 0 && /原始ID/.test(e.placeholder || ''))`) === true) { step2 = true; break; }
    }
    if (!step2) {
      const verr = String(await ev(`JSON.stringify((document.body.innerText || '').match(/(The field value is required|不能为空|请选择|请上传)[^\\n]{0,30}/g) || [])`));
      results.push({ book, status: 'fail', err: `step2-not-entered ${verr}` });
      console.log(`[ocean-wxapp][error] ${book} 未进第二步：${verr}`);
      continue;
    }

    // 第二步：原始ID / 名称 / 路径参数 / 备注
    // 2026-10-30：div#id 选择器加 placeholder 回落（实测 placeholder 路验绿；id 变动不再整本 fail）
    const fill2 = async (sel, ph, val) => {
      let r = await setVal(sel, val);
      if (r !== 'ok') r = await ev(`(() => { const el = [...document.querySelectorAll('input,textarea')].find(e => e.getClientRects().length > 0 && (e.placeholder || '').includes(${JSON.stringify(ph)})); if (!el) return 'no-el'; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
      return r;
    };
    const v1 = await fill2('div#username input', '原始ID', wx.gh);
    const v2 = await fill2('div#name input', '小程序名称', wx.name);
    const v3 = await fill2('div#path input', '路径参数', url);
    if (v1 !== 'ok' || v2 !== 'ok' || v3 !== 'ok') {
      results.push({ book, status: 'fail', err: `fill:${v1}/${v2}/${v3}` }); continue;
    }
    // 备注：2026-10-30 根治——rowSel('备注') 恒 no-row（closest 命中不含 label 的最近包裹层，主体同款病）
    //   → 直接 id/placeholder 定位 input#remark（dbg2 实测 placeholder=请输入资产备注信息）
    const vR = await fill2('div#remark input', '资产备注', remarkOf(book));
    if (vR !== 'ok') console.log(`[ocean-wxapp][warn] ${book} 未定位到备注字段（${vR}）→ 跳过备注，待首跑核实` );

    // 2026-10-30 B路首跑通实证：第二步实为三块上传——小程序icon(60×60)/顶部头图(2:1×1)/小程序图片(3-8张)，
    //   原「icon+file-card」两处选择器全打在第一块 → 后两块恒空 → 提交被校验静默拦且零网络请求（submit-no-ack）。
    //   逐块按行标题定位（索引法在 blk1 上传重渲染期取不到后续块）+ scrollIntoView 后重读坐标（块2/3 在视口外）。
    const IMG2 = path.join(ROOT, 'runner', 'assets', '测试图2to1.jpeg');
    const upPlan = [{ t: '小程序icon', img: IMG, n: 1 }, { t: '顶部头图', img: IMG2, n: 1 }, { t: '小程序图片', img: IMG2, n: 3 }];
    const rowPtByTitle = title => ev(`JSON.stringify((() => { const rw = [...document.querySelectorAll('.row-wrapper')].find(r => r.querySelector('.image-upload-wrapper') && ((r.querySelector('.oc-title') || {}).innerText || '').includes(${JSON.stringify(title)})); const e = rw && rw.querySelector('.oc-file-select-card-add'); if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const r2 = e.getBoundingClientRect(); return { x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) }; })())`);
    for (const pl of upPlan) {
      for (let k = 0; k < pl.n; k++) {
        let pt = null;
        try { pt = JSON.parse(String(await rowPtByTitle(pl.t))); } catch { pt = null; }
        if (!pt || pt === 'null' || !pt.x) { console.log(`[ocean-wxapp][warn] ${book} ${pl.t}#${k} 未定位到上传点→跳过`); break; }
        await sleep(600);
        try { pt = JSON.parse(String(await rowPtByTitle(pl.t))); } catch { pt = null; }
        if (!pt || pt === 'null' || !pt.x) { console.log(`[ocean-wxapp][warn] ${book} ${pl.t}#${k} 滚动后上传点消失→跳过`); break; }
        const ur = await uploadAt(pt.x, pt.y, pl.img, `${pl.t}#${k}`);
        if (ur !== 'ok') console.log(`[ocean-wxapp][warn] ${book} ${pl.t}#${k} 上传=${ur}`);
      }
    }

    if (DRY) { results.push({ book, status: 'dry' }); console.log(`[ocean-wxapp] ${book} DRY 停在提交前`); continue; }

    // 提交（2026-10-30 实测回执：跳列表页 + toast「创建微信小程序成功」；错误词须排除常驻字段提示，
    //   否则「请上传…」类 hint 会把成功误判成失败）
    await clickEl(`[...document.querySelectorAll('button')].find(e => (e.innerText || '').replace(/\\s+/g, '') === '提交' && e.getClientRects().length > 0)`);
    let ok = false, errTxt = '';
    for (let i = 0; i < 24; i++) {
      await sleep(1000);
      const href2 = String(await ev('location.href'));
      if (/list/.test(href2) && !/create-edit/.test(href2)) { ok = true; break; }
      const txt = String(await ev(`(document.body && document.body.innerText || '').slice(0, 4000)`));
      if (/提交成功|创建成功|添加成功|微信小程序成功/.test(txt)) { ok = true; break; }
      const m = txt.match(/(提交失败|创建失败|添加失败|不能为空|格式错误|尺寸需要为|已存在|频繁)[^\n]{0,40}/);
      if (m) { errTxt = m[0]; break; }
    }
    if (ok) { results.push({ book, status: 'ok', name: wx.name, gh: wx.gh }); console.log(`[ocean-wxapp] ${book} 提交成功（${wx.name}/${wx.gh}）`); }
    else { results.push({ book, status: 'fail', err: errTxt || 'submit-no-ack' }); console.log(`[ocean-wxapp][error] ${book} 提交未确认：${errTxt || '无成功回执'}`); }
  } catch (e) {
    results.push({ book, status: 'fail', err: String(e && e.message || e).slice(0, 160) });
    console.log(`[ocean-wxapp][error] ${book} 异常：${e && e.message || e}`);
  }
}

const okN = results.filter(r => r.status === 'ok').length;
const failN = results.filter(r => r.status === 'fail').length;
const skipN = results.filter(r => r.status === 'skip').length;
console.log('[ocean-wxapp] 汇总 ' + JSON.stringify({ total: results.length, ok: okN, fail: failN, skip: skipN, dry: DRY }));
console.log('[ocean-wxapp] 明细 ' + JSON.stringify(results));
process.exit(failN ? 2 : 0);
