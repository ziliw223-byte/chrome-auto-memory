#!/usr/bin/env node
// 创量素材库上传跑手（2026-10-21 立项；作者令：把 Windows 成功文件夹的视频传到创量素材库指定目录）
// 用法: node25 runner/cl-upload.mjs [目录] [--date MM.DD]
//   缺省目录=/mnt/c/Users/lenovo/Desktop/成功文件夹；缺省日期=当日（MM.DD）
// 流程: 连 9266 → 素材库 → 目录树 全部专辑>品精组>精测C组（子龙+自立）><当日> → 上传素材页
//       → 上传目录回读校验（UI 只做目录定位）→ 解析 special/group id + 人员 uid（API）
//       → 逐件 API 上传: 本地 md5 → checkMd5（命中秒传复用）→ getTosCredential → TOS 分片直传(10MiB)
//         → materialUploadAndSave（28 字段契约）→ 全部完成后 API 按名回查素材ID
// B 版（2026-10-22 作者令「B」）：上传段脱离页面上传器（人工实测契约 runner/tmp/cl-manual-capture2.json 复刻），
//   楔死根治（页面上传器在无头/大文件下渲染死旋）；秒传红利保留
// 上传健壮化（2026-10-23 作者批「批」，根治每批死在上传段）：TOS 请求级重试退避+超时（同 tt-api5 dlOne 思路）
//   + 逐件隔离（单件失败记清单续跑，批末失败清单+回查照跑 → ok:false exit 2；不再整进程暴毙）
// 纪律: 目标目录不存在 → exit 4 停问（禁新建）；任何写入仅「上传素材」本身
// 退出码: 0 成功；2 页面异常/提交未确认/单件失败(见失败清单)；3 登录失效；4 目录或字段未识别；5 本地文件缺失
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { detectDesktop, clProfileDir } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面/profile 按机解析

const SRC = process.argv[2] || path.join(detectDesktop(), '成功文件夹');
const _dArg = process.argv.indexOf('--date');
const _d = new Date();
const DATE = _dArg > -1 ? process.argv[_dArg + 1] : `${_d.getMonth() + 1}.${String(_d.getDate()).padStart(2, '0')}`;
const GROUP = process.env.CL_GROUP_NAME || '精测C组（子龙+自立）'; // 2026-11-06 作者拍板「上传文件夹可改」：env 覆盖，缺省=现值零变化
const SPECIAL = process.env.CL_SPECIAL_NAME || '品精组';           // 同上（特殊层）
const PERSON = '向子龙';
const PORT = process.env.CL_PORT || '9225';
// 素材库页导航用带参完整 URL（2026-10-22 作者令「1」：裸地址 /material/common/material 会被客户端弹回 batch 页；
// 参数取自当日上传页回读真实值，非猜值。CL_NAV_URL 可覆盖）
const NAV_URL = process.env.CL_NAV_URL || 'https://cl.mobgi.com/material/common/material?type=2&special_id=12400182026&group_id=12030188622';
// CL_IDS="special_id,group_id" → 纯API上传模式（2026-10-23 作者批：2并发不抢UI）：
//   跳过 UI 导航（素材页/目录树/上传页/目录校验）+ 跳过换票，仅走页面侧小API + Node侧TOS 直传。
//   目的：2 并发各开自己的标签页做小API，TOS 走 Node 无 CDP，互不抢浏览器。
const CL_IDS = process.env.CL_IDS || '';
const CL_IDS_ARR = CL_IDS ? CL_IDS.split(',') : [];
const CL_IDS_SPECIAL = (CL_IDS_ARR[0] || '').trim();
const CL_IDS_GROUP = (CL_IDS_ARR[1] || '').trim();
// TOS 上传容错（2026-10-23 作者批）：h4批 [30/36] 分片 socket 断连致整批暴毙 → 请求级重试
const TOS_RETRIES = +(process.env.CL_TOS_RETRIES || 5);
const TOS_TIMEOUT = +(process.env.CL_TOS_TIMEOUT || 120000);

if (!fs.existsSync(SRC)) { console.error(`目录不存在: ${SRC}`); process.exit(5); }
const files = fs.readdirSync(SRC).filter(f => /\.mp4$/i.test(f));
if (!files.length) { console.error(`目录内无 mp4: ${SRC}`); process.exit(5); }
const absFiles = files.map(f => path.join(SRC, f));
console.error(`源目录: ${SRC}`);
console.error(`待传 ${files.length} 个 mp4:`);
for (const f of files) console.error(`  ${f}`);
console.error(`目标: ${SPECIAL} > ${GROUP} > ${DATE}`);

// ── CDP ──
let ws, id = 0; const pend = new Map();
let ownTabId = null;   // 2026-11-04 主代理根治：自有标签 id（仅自建标签才登记，重建时可安全关闭）
async function connectByUrlPart(part) {
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(10000) })).json()).filter(x => x.type === 'page');
  // 优先选已加载完成的素材库页（URL 精确到列表页），避免连上空白/加载中标签
  let t = pages.find(p => /\/material\/common\/material(#|\?|$)/.test(p.url || '') && (p.title || '').includes('素材'))
    || pages.find(p => (p.url || '').includes(part));
  if (!t) {
    t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(NAV_URL)}`, { method: 'PUT', signal: AbortSignal.timeout(10000) })).json();
    await new Promise(r => setTimeout(r, 6000));
    ownTabId = t.id;   // 自建标签才登记（复用他人标签时置 null，重建不误关）
  }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await wsOpen(ws);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  return t;
}

// CL_IDS 纯API模式：开自己独立标签页（2026-10-23 作者批：2并发隔离，避免2进程抢同一标签页的 CDP）
async function connectOwnTab() {
  const openOne = async () => {
    const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(NAV_URL)}`, { method: 'PUT', signal: AbortSignal.timeout(10000) })).json();
    await new Promise(r => setTimeout(r, 6000));   // 等新页加载：须同源 cl.mobgi.com 才共享 localStorage/cookie 会话
    const sock = new WebSocket(t.webSocketDebuggerUrl);
    await wsOpen(sock);   // 2026-11-13：原裸 onopen 永久挂起 → exit13 整批被杀（scj-1 实锤）
    sock.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    return { t, sock };
  };
  let lastErr;
  for (let i = 0; i < 2; i++) {   // renderer 刚起首连失败常见 → 重建页签重试 1 次（仍失败才抛明确错误）
    try { const r = await openOne(); ws = r.sock; ownTabId = r.t.id; return r.t; }
    catch (e) { lastErr = e; console.error(`  [cdp] ws 打开失败 ${i + 1}/2: ${e.message} → 重建页签重试`); }
  }
  throw lastErr;
}

// ── 浏览器级自愈（2026-11-11 根治「Chrome 整机挂死杀批」xdn 实锤 12:45-12:50：CDP 端口级 down →
//   页签重建也 fetch failed → 整批 failed 4 本）：CDP /json/version 无响应=浏览器挂/死 → 按 tt5-pre 同款
//   profile/目标拉起 Chrome 等就绪（https 站不受 https-upgrade 影响故省该 flag）；拉起配置 env 同名可覆盖。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const CHROME = process.env.CL_CHROME || (isWin
  ? (['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(p => fs.existsSync(p)) || '')
  : '');
const BROWSER_PROFILE = process.env.CL_CL_PROFILE || clProfileDir(PORT);
async function browserUp() { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch { return false; } }
async function ensureBrowser() {
  if (await browserUp()) return true;
  if (!CHROME || !fs.existsSync(BROWSER_PROFILE)) { console.error(`  [browser] CDP ${PORT} 无响应且拉起配置缺失（chrome=${CHROME || '无'} profile=${BROWSER_PROFILE}）`); return false; }
  console.error(`  [browser] CDP ${PORT} 无响应（Chrome 挂死/被杀）→ 拉起（同 tt5-pre 规格）`);
  spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${BROWSER_PROFILE}`, '--no-first-run', '--no-default-browser-check', NAV_URL], { detached: true, stdio: 'ignore', unref: true });
  for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 3000)); if (await browserUp()) { console.error('  [browser] Chrome 已就绪'); return true; } }
  console.error(`  [browser] 拉起后 ${PORT} 仍无响应（30s 就绪窗超时）`);
  return false;
}

// 2026-11-04 主代理根治（A半实证：标签中途落 chrome-error 页 → 页内 API 全线 SecurityError）：
// 标签失效时重建自有标签（同 NAV_URL 重开 → 重连 WS → Page.enable → 验 location.href），全批最多 2 次
async function rebuildTab() {
  if (tabRebuilds >= 2) throw new Error('标签重建次数用尽(2)仍失效');
  tabRebuilds++;
  if (!(await browserUp()) && !(await ensureBrowser())) throw new Error(`Chrome 拉起失败（CDP ${PORT} 无响应）`);   // 2026-11-11 浏览器级自愈
  try { if (ws) ws.close(); } catch {}
  if (ownTabId) { try { await fetch(`http://127.0.0.1:${PORT}/json/close/${ownTabId}`, { method: 'PUT' }); } catch {} ownTabId = null; }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(NAV_URL)}`, { method: 'PUT', signal: AbortSignal.timeout(10000) })).json();
  await new Promise(r => setTimeout(r, 6000));
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await wsOpen(ws);   // 2026-11-13：自愈路径同修（原裸 onopen 挂死=自愈自己杀批）
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  ownTabId = t.id;
  await send('Page.enable');
  const href = String((await evSafe('location.href', 3)) ?? '');
  if (!href || href.startsWith('chrome-error://') || !/cl\.mobgi\.com/.test(href)) throw new Error(`重建标签仍无效: ${href || 'undefined'}`);
  console.error(`  [tab] 标签已重建(${tabRebuilds}/2): ${href.slice(0, 90)}`);
  return t;
}
let tabRebuilds = 0;
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true, error: { message: 'CDP timeout: ' + m } }); } }, 30000); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
// 2026-10-22 作者令「修」：CDP 超时兜底——渲染进程冻结时 ev 返回 undefined，禁直接 JSON.parse
const evSafe = async (js, tries = 5) => {
  for (let i = 0; i < tries; i++) {
    const v = await ev(js);
    if (v !== undefined && v !== null) return v;
    await sleep(2000);
  }
  return undefined;
};
const safeParse = v => { try { return JSON.parse(v); } catch { return undefined; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function screenshot(label) {
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: false });
  if (!shot.result?.data) { console.error(`  ⚠ 截图失败(${label})`); return; }
  const dir = path.join(process.cwd(), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `clup_${Date.now()}_${label}.jpg`);
  fs.writeFileSync(fp, Buffer.from(shot.result.data, 'base64'));
  console.error(`  📸 ${fp}`);
}
const clickReal = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(200); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(150); } };

// ── CDP ws 打开闸（2026-11-13 scj-1 exit13 根治）──
// 原 `await new Promise(r => { ws.onopen = r })` 无超时无 error/close 处理：
//   renderer 半死/登录页拒连时 ws 永远不 open → 句柄释放后事件循环空 →
//   Node 打印 unsettled top-level await 直接 exit 13（cl-upload.mjs:154 实锤，整批 3 本被杀+熔停）。
// 改：15s 超时 + onerror/onclose 明确 reject（失败变成可诊断报错，编排记真实原因，可走后续换票/重试）。
const wsOpen = (socket, ms = 15000) => new Promise((res, rej) => {
  const to = setTimeout(() => { try { socket.close(); } catch {} rej(new Error(`CDP ws 打开超时 ${ms}ms（renderer 未就绪/半死）`)); }, ms);
  const fail = msg => { clearTimeout(to); try { socket.close(); } catch {} rej(new Error(msg)); };
  socket.onopen = () => { clearTimeout(to); res(); };
  socket.onerror = () => fail('CDP ws 连接错误（renderer 拒连/半死）');
  socket.onclose = () => fail('CDP ws 未打开即关闭（页签消失/Chrome 半死）');
});

// ── 前置步（2026-10-22 作者令「修」a+b）──
// a) 探活先行：会话新鲜（getMainUserInfo code===0）就跳过换票，避免误触自愈顶掉新会话（记忆既有口径）
// b) 换票 spawnSync 超时 120s→240s（03:20 实证换票偶发 >120s，120s 会把成功的换票误判失败）
//    背景：创量票据服务端 TTL 12h 级，中途过期会吞掉提交（01:50 实证「完成」点击撞 /login 弹回）
console.error('── 打开素材库 ──');
await ensureBrowser();   // 2026-11-11 浏览器级自愈：开跑前 CDP 挂死先拉起（原样直连会裸抛 fetch failed exit 1）
await (CL_IDS ? connectOwnTab() : connectByUrlPart('cl.mobgi.com'));
// 2026-11-11 根治「页签只生不灭」（xdn 实锤：9225 堆 27 页签 → 31 个 renderer 进程 → 浏览器挂死土壤）：
//   跑完的自有页签从不关。开跑即收尾：cl.mobgi 页签按创建序保留最新 3 个（自己+并发同伴），更旧的关掉；
//   绝不关自己页签、总数不低于 2（cl-keepalive --check 需要页存在）；同伴页万一被误关有空包自愈兜底。
try {
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) })).json()).filter(x => x.type === 'page' && /cl\.mobgi\.com/.test(x.url || ''));
  const excess = pages.filter(p => p.id !== ownTabId).slice(0, Math.max(0, pages.length - 3));
  for (const p of excess) { try { await fetch(`http://127.0.0.1:${PORT}/json/close/${p.id}`, { method: 'PUT', signal: AbortSignal.timeout(5000) }); } catch {} }
  if (excess.length) console.error(`  [tab-gc] 清理陈旧 cl.mobgi 页签 ${excess.length} 个（保留最新 ${pages.length - excess.length}）`);
} catch {}
await send('Page.enable');
// 2026-11-04 主代理根治（A半实证）：连上即验标签健康（chrome-error/非 cl.mobgi.com/读不到 href）→ 立即重建一次
{
  const href0 = String((await evSafe('location.href', 3)) ?? '');
  if (!href0 || href0.startsWith('chrome-error://') || !/cl\.mobgi\.com/.test(href0)) {
    console.error(`  [tab] 首连标签无效(${href0 || 'undefined'}) → 重建标签`);
    await rebuildTab();
  }
}
const probeRaw = await evSafe(`(async () => {
  try {
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const headers={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const r=await fetch("https://cli1.mobgi.com/User/AdminUser/getMainUserInfo",{method:"POST",headers,credentials:"include",body:"{}"});
    const j=await r.json();
    return JSON.stringify({code:j.code});
  } catch(e){ return JSON.stringify({err:String(e)}); }
})()`, 3);
const pb = safeParse(probeRaw);
if (pb && pb.code === 0) {
  console.error('会话探活 code=0 → 跳过换票');
} else if (CL_IDS) {
  console.error('CL_IDS 模式会话无效 → exit 3（主代理已探活登录，2并发禁同时换票）');
  process.exit(3);
} else {
  console.error('── 探活不过 → mobgi-login 强制换新票据（超时 240s）──');
  const rl = spawnSync(process.execPath, [fileURLToPath(new URL('./mobgi-login.mjs', import.meta.url)), String(PORT)], {
    cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8', timeout: 240000,
    env: { ...process.env, MOBGI_FORCE_LOGIN: '1' }
  });
  console.error(`换票 exit=${rl.status} ${(rl.stdout || '').trim().slice(-120)}`);
  if (rl.status !== 0) { console.error('换票失败，需人工登录'); process.exit(3); }
  // mobgi-login 导航页面 → 旧 WS 执行上下文失效，必须重建
  try { ws.close(); } catch {}
  pend.clear();
  await connectByUrlPart('cl.mobgi.com');
  await send('Page.enable');
}
// ── 分叉：CL_IDS 纯API模式(跳过UI导航) vs 常规UI导航 ── 2026-10-23 作者批：2并发不抢UI ──
let SPECIAL_ID = '', GROUP_ID = '';
if (CL_IDS) {
  SPECIAL_ID = CL_IDS_SPECIAL; GROUP_ID = CL_IDS_GROUP;
  console.error(`[CL_IDS 纯API模式] special=${SPECIAL_ID} group=${GROUP_ID}（跳过UI导航+换票，2并发各开独立标签）`);
  if (!SPECIAL_ID || !GROUP_ID) { console.error('CL_IDS 格式错，须为 special_id,group_id'); process.exit(4); }
} else {
// 导航带回验重试（2026-10-22 作者令「修+跑」：换票收尾导航会顶掉首次 navigate，只试一次会误判 page-not-ready）
let onMaterial = false;
for (let i = 0; i < 3; i++) {
  const href = String((await evSafe('location.href', 3)) ?? '');
  if (/\/material\/common\/material(#|\?|$)/.test(href)) { onMaterial = true; break; }
  console.error(`  不在素材库页(${href.slice(0, 70) || '读不到'})，导航重试 ${i + 1}/3`);
  await send('Page.navigate', { url: NAV_URL });
  await sleep(7000);
}
if (!onMaterial) { console.error('素材库页导航 3 次仍未留住'); await screenshot('nav-fail'); process.exit(2); }
// 登录自愈（2026-10-21 作者授权「创量自动登录，像网关一样」）：/login → spawn mobgi-login 强制重登一次
if (String(await ev('location.href')).includes('/login')) {
  console.error('→ 检测到 /login，自动重登（mobgi-login MOBGI_FORCE_LOGIN=1）');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./mobgi-login.mjs', import.meta.url)), String(PORT)], {
    cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8', timeout: 120000,
    env: { ...process.env, MOBGI_FORCE_LOGIN: '1' }
  });
  console.error(`重登 exit=${r.status} ${(r.stdout || '').trim().slice(-160)}`);
  if (r.status !== 0) { console.error('自动重登失败，需人工登录'); await screenshot('login-fail'); process.exit(3); }
  // mobgi-login 会导航页面 → 原 WS 执行上下文已失效，必须重建连接
  try { ws.close(); } catch {}
  pend.clear();
  await connectByUrlPart('cl.mobgi.com');
  await send('Page.enable');
  await send('Page.navigate', { url: NAV_URL });
  await sleep(6000);
}
// 等页面骨架加载（最多 25s）
let ready = false;
for (let i = 0; i < 25; i++) {
  if (String(await ev('location.href')).includes('/login')) { console.error('登录失效，人工登录后再跑'); process.exit(3); }
  ready = String(await ev(`!!document.querySelector(".common-material, .tree-wrapper")`)) === 'true';
  if (ready) break;
  await sleep(1000);
}
if (!ready) { console.error('素材库页未加载完成'); await screenshot('page-not-ready'); process.exit(2); }
await sleep(2000);

// 展开左侧「目录」栏：树已可见则跳过；否则找竖排「目录」条点击
const treeVisible = await ev(`(() => [...document.querySelectorAll(".node-name")].filter(e=>e.getBoundingClientRect().width>0).length)()`);
if (!treeVisible) {
  // 竖排文字 innerText 可能带换行，按去空白后拼接匹配
  const barPos = await ev(`(() => {
    const el=[...document.querySelectorAll("*")].filter(e=>{const t=(e.innerText||"").replace(/\\s+/g,""); return t==="目录"&&e.children.length===0&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().x<60;})[0];
    if(!el) return null;
    const r=el.getBoundingClientRect(); return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});
  })()`);
  if (!barPos) { console.error('左侧「目录」栏未找到（树也不可见）'); await screenshot('no-dir-bar'); process.exit(4); }
  const bp = safeParse(barPos);
  if (!bp) { console.error('「目录」栏坐标解析失败（CDP 无响应）'); await screenshot('cdp-lost'); process.exit(2); }
  await clickReal(bp.x, bp.y); await sleep(2500);
  const after = await ev(`(() => [...document.querySelectorAll(".node-name")].filter(e=>e.getBoundingClientRect().width>0).length)()`);
  if (!after) { console.error('点开目录条后仍无树节点'); await screenshot('tree-not-open'); process.exit(4); }
}

// 展开 品精组
async function expandNode(name, levelHint) {
  const st = await ev(`(() => {
    const ns=[...document.querySelectorAll(".node-name")].filter(e=>{const t=(e.textContent||"").trim(); const l=(e.closest("[class*=tree-level]")?.className||"").toString(); return t===${JSON.stringify(name)} && (${!levelHint} || l.includes("tree-level-"+${levelHint})) && e.getBoundingClientRect().width>0;});
    if(!ns.length) return "MISS";
    const node=ns[0].closest(".el-tree-node");
    const icon=node.querySelector(".el-tree-node__expand-icon");
    if(!icon) return "NOICON";
    if(!node.className.includes("expanded")){ icon.click(); return "EXPANDED"; }
    return "ALREADY";
  })()`);
  return st;
}
async function waitNode(name, level, tries = 10) {
  for (let i = 0; i < tries; i++) {
    const ok = await ev(`(() => [...document.querySelectorAll(".node-name")].some(e=>{const t=(e.textContent||"").trim(); const l=(e.closest("[class*=tree-level]")?.className||"").toString(); return t===${JSON.stringify(name)} && l.includes("tree-level-"+${level}) && e.getBoundingClientRect().width>0;}))()`);
    if (ok) return true;
    await sleep(800);
  }
  return false;
}
console.error('── 目录树导航 ──');
let st = await expandNode(SPECIAL, 1);
console.error(`${SPECIAL}: ${st}`);
if (st === 'MISS') { console.error(`「${SPECIAL}」未找到`); await screenshot('no-pinjing'); process.exit(4); }
if (!(await waitNode(GROUP, 2))) { console.error(`「${GROUP}」未找到（${SPECIAL}下）`); await screenshot('no-group'); process.exit(4); }
st = await expandNode(GROUP, 2);
console.error(`${GROUP}: ${st}`);
if (!(await waitNode(DATE, 3))) {
  // 当日文件夹不存在 → 停问（禁新建）
  const sibs = await ev(`(() => [...document.querySelectorAll(".node-name")].filter(e=>{const l=(e.closest("[class*=tree-level]")?.className||"").toString(); return l.includes("tree-level-3") && e.getBoundingClientRect().width>0;}).map(e=>(e.textContent||"").trim()).slice(0,20))()`);
  console.error(`「${DATE}」不存在于 ${GROUP} 下。现有子目录: ${JSON.stringify(sibs)}`);
  await screenshot('no-date-folder');
  process.exit(4);
}
// 点击当日目录
await ev(`(() => {
  const ns=[...document.querySelectorAll(".node-name")].filter(e=>{const t=(e.textContent||"").trim(); const l=(e.closest("[class*=tree-level]")?.className||"").toString(); return t===${JSON.stringify(DATE)} && l.includes("tree-level-3") && e.getBoundingClientRect().width>0;});
  ns[0].click();
  return 1;
})()`);
await sleep(3500);
console.error(`已点开 ${GROUP} > ${DATE}`);

// ── 步骤2: 点「上传素材」进入上传页 ──
console.error('── 进入上传页 ──');
const upPos = await ev(`(() => { const b=[...document.querySelectorAll("button, .el-button")].find(b=>(b.innerText||"").trim()==="上传素材"&&b.getBoundingClientRect().width>0); if(!b) return null; const r=b.getBoundingClientRect(); return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}); })()`);
if (!upPos) { console.error('「上传素材」按钮未找到'); await screenshot('no-upload-btn'); process.exit(4); }
const up = safeParse(upPos);
if (!up) { console.error('「上传素材」坐标解析失败（CDP 无响应）'); await screenshot('cdp-lost'); process.exit(2); }
// 清理历史遗留的 create 标签（防连到冻结标签），再点上传
const oldPages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page' && (x.url || '').includes('material/create'));
for (const op of oldPages) { try { await fetch(`http://127.0.0.1:${PORT}/json/close/${op.id}`); } catch {} }
await sleep(500);
const beforeIds = new Set((await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page').map(x => x.id));
await clickReal(up.x, up.y);
// 上传页是新标签页：轮询 /json 找 material/create 新页并切换
let createTab = null;
for (let i = 0; i < 25; i++) {
  await sleep(1000);
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  createTab = pages.find(p => (p.url || '').includes('material/create') && !beforeIds.has(p.id));
  if (createTab) break;
}
if (!createTab) { console.error('未出现上传页标签'); await screenshot('not-create-page'); process.exit(2); }
ws = new WebSocket(createTab.webSocketDebuggerUrl);
await wsOpen(ws);   // 2026-11-13：上传页切换同修（原裸 onopen 挂死=exit13 上传段整批被杀）
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
await send('Page.enable');
await sleep(4000);
const curUrl = String(await ev('location.href'));
if (!curUrl.includes('material/create')) { console.error(`未跳转上传页，当前: ${curUrl}`); await screenshot('not-create-page'); process.exit(2); }
await sleep(4000);
console.error(`上传页: ${curUrl}`);

// ── 步骤3: 回读上传目录（等渲染+等页面把过渡态复合键解析成路径，最多 30s） ──
// 2026-10-23 作者批准：页面先填过渡态复合键「2_特殊id_组id」再解析成路径，旧逻辑一非空就 break 会读到过渡态→误判不匹配；
// 改为等值含组名/日期（=路径已解析）再停
let dirVal = '';
for (let i = 0; i < 30; i++) {
  dirVal = String(await ev(`(() => { const i=[...document.querySelectorAll("input")].find(x=>x.placeholder==="请选择上传目录"); return i?i.value:""; })()`));
  if (dirVal.includes(GROUP) || dirVal.includes(DATE)) break;
  await sleep(1000);
}
console.error(`上传目录: ${dirVal}`);
if (!dirVal.includes(GROUP) || !dirVal.includes(DATE)) { console.error(`上传目录不匹配（期望含 ${GROUP} 与 ${DATE}）`); await screenshot('dir-mismatch'); process.exit(2); }
await screenshot('01-上传页目录确认');

// ── 步骤4: 上传参数解析（API）：目录 id + 创意人员 uid ──
// B 版（2026-10-22 作者令「B」）：上传段脱离页面上传器，纯 API 复刻抓包契约 runner/tmp/cl-manual-capture2.json
//   链路: 本地 md5 → checkMd5（命中=秒传复用）→ getTosCredential（STS）→ TOS 分片直传 → materialUploadAndSave
//   TOS 签名: TOS4-HMAC-SHA256，x-tos-content-sha256=UNSIGNED-PAYLOAD，
//             SignedHeaders=host;x-tos-content-sha256;x-tos-date;x-tos-security-token，scope=<日期>/<region>/tos/request
//   分片: 10MiB，init POST ?uploads=（JSON {Bucket,Key,UploadId}）→ PUT ?partNumber=N&uploadId= → POST ?uploadId=（JSON {Parts}）
console.error('── 上传参数解析（API）──');
const q = new URLSearchParams(String((await evSafe('location.search', 3)) ?? ''));
SPECIAL_ID = q.get('special_id') || '';
GROUP_ID = q.get('group_id') || '';
if (!SPECIAL_ID || !GROUP_ID) { console.error(`目录参数解析失败 special=${SPECIAL_ID} group=${GROUP_ID}`); await screenshot('no-ids'); process.exit(4); }
console.error(`目录参数 special=${SPECIAL_ID} group=${GROUP_ID}`);
}
// ── 分叉结束：CL_IDS 跳过导航；下面进入共用段（apJson 小API + Node TOS + 回查） ──

// 页面会话 fetch 小工具（cookie + client-user 头，同 cl-api 口径）
// 2026-11-04 主代理根治（A半实证）：标签中途失效时页内 API 报 SecurityError → 自动重建标签重试一次（重建失败回传 {err} 走既有失败路径）
const apJsonOnce = (m, p, bodyObj) => evSafe(`(async () => {
  try {
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const headers={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const opt={method:${JSON.stringify(m)},headers,credentials:"include"};
    ${bodyObj !== undefined ? `opt.body=JSON.stringify(${JSON.stringify(bodyObj)});` : ''}
    const r=await fetch(${JSON.stringify('https://cli1.mobgi.com' + p)},opt);
    const t=await r.text();
    return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,500);}})()});
  } catch(e){ return JSON.stringify({err:String(e)}); }
})()`, 3);
// 2026-11-05 主代理根治（11.5 批 A半实证）：瞬时网络错误(Failed to fetch/NetworkError 等)退避重试 3 次，对齐 tosFetch 口径；SecurityError 仍走既有重建标签路径
const apJson = async (m, p, bodyObj) => {
  let raw;
  for (let a = 1; a <= 3; a++) {
    raw = await apJsonOnce(m, p, bodyObj);
    const s = String(raw || '');
    // 2026-11-11 根治「checkMd5 失败: （空）」误杀（xdn 实锤 04:07-04:15 页内API挂死10分钟 → 6 连败整本记失败）：
    //   页签渲染进程挂死 → CDP evaluate 30s×3 超时 → raw=undefined（空包）；旧码不重试不重建直接抛空错误。
    //   空包=页签级故障（apJsonOnce 内部已重试3次）→ 重建标签自愈再试，仍空才回显式错误（调用方拿到非空 err 可判）
    if (!s) {
      console.error(`  [apJson] 页内API无响应（空包）${m} ${p} → 重建标签自愈`);
      try { await rebuildTab(); } catch (e) { return JSON.stringify({ err: 'tab-rebuild-failed: ' + String(e) }); }
      raw = await apJsonOnce(m, p, bodyObj);
      return raw || JSON.stringify({ err: '页内API无响应（空包，重建后仍超时）' });
    }
    if (s.startsWith('{"err":') && /SecurityError|Access is denied|chrome-error/.test(s)) {
      console.error(`  [tab] 页内API报标签失效(${s.slice(0, 140)}) → 重建标签`);
      try { await rebuildTab(); } catch (e) { return JSON.stringify({ err: 'tab-rebuild-failed: ' + String(e) }); }
      raw = await apJsonOnce(m, p, bodyObj);
      return raw;
    }
    if (!(s.startsWith('{"err":') && /Failed to fetch|NetworkError|ERR_NETWORK|Load failed/.test(s))) return raw;
    console.error(`  [apJson] 瞬时网络错误 重试${a}/3 ${m} ${p}: ${s.slice(0, 140)}`);
    if (a < 3) await sleep(1000 * (2 ** (a - 1)));
  }
  return raw;
};

// 人员 uid（编导/剪辑=向子龙，走 API 不再点弹窗）
const optRaw = await apJson('GET', '/Material/Manage/getMaterialCretiveUsersOptions?is_lock=');
const optJ = safeParse(optRaw);
const hits = (optJ?.body?.data || []).filter(x => x.text === PERSON);
if (optJ?.body?.code !== 0 || hits.length !== 1) { console.error(`人员「${PERSON}」命中 ${hits.length} 个（要求唯一）`); process.exit(4); }
const P_UID = hits[0].value;
console.error(`人员 ${PERSON} uid=${P_UID}`);

// ── TOS 直传段（node 侧，STS 签名） ──
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest();
const signTos = ({ method, host, key, keyEnc, query, ak, sk, token, region }) => {
  const d = new Date();
  const dt = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = dt.slice(0, 8);
  const scope = `${day}/${region}/tos/request`;
  const signedHeaders = 'host;x-tos-content-sha256;x-tos-date;x-tos-security-token';
  const canonHeaders = `host:${host}\nx-tos-content-sha256:UNSIGNED-PAYLOAD\nx-tos-date:${dt}\nx-tos-security-token:${token}\n`;
  // 2026-10-22 离线对账器命中金签名（runner/tmp/tos-sign-debug.mjs）：CanonicalURI=原始 key（未编码），query 原样（uploads=）
  const canonReq = `${method}\n/${key}\n${query}\n${canonHeaders}\n${signedHeaders}\nUNSIGNED-PAYLOAD`;
  const strToSign = `TOS4-HMAC-SHA256\n${dt}\n${scope}\n${crypto.createHash('sha256').update(canonReq).digest('hex')}`;
  const k = hmac(hmac(hmac(hmac(sk, day), region), 'tos'), 'request');
  const sig = crypto.createHmac('sha256', k).update(strToSign, 'utf8').digest('hex');
  return {
    authorization: `TOS4-HMAC-SHA256 Credential=${ak}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`,
    dt,
  };
};
const md5File = p => new Promise((res, rej) => {
  const h = crypto.createHash('md5'); const s = fs.createReadStream(p);
  s.on('data', d => h.update(d)); s.on('end', () => res(h.digest('hex'))); s.on('error', rej);
});
const PART = 10 * 1024 * 1024;

// TOS 请求级容错（2026-10-23 作者批）：网络断连/5xx → 退避重试 + 单请求超时
//   分片重试安全：同 uploadId 重 PUT 覆盖该片，无重复无污染；4xx 不重试（签名/参数错，重试无意义，交上层抛错）
const tosFetch = async (url, opts, label) => {
  for (let a = 1; a <= TOS_RETRIES; a++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(TOS_TIMEOUT) });
      if (r.status >= 500 && a < TOS_RETRIES) {
        console.error(`  [TOS] 重试${a}/${TOS_RETRIES} ${label}: http=${r.status}`);
        await new Promise(res => setTimeout(res, 1000 * (2 ** (a - 1))));
        continue;
      }
      return r;
    } catch (e) {
      const msg = (e && (e.message || e.code || String(e))) || '?';
      if (a < TOS_RETRIES) {
        console.error(`  [TOS] 重试${a}/${TOS_RETRIES} ${label}: ${msg}`);
        await new Promise(res => setTimeout(res, 1000 * (2 ** (a - 1))));
      } else {
        throw new Error(`TOS ${label} ${TOS_RETRIES}次重试耗尽: ${msg}`);
      }
    }
  }
};

const tosUpload = async (absPath, md5) => {
  const credRaw = await apJson('GET', '/Material/Manage/getTosCredential');
  const cj = safeParse(credRaw);
  const cd = cj?.body?.data;
  if (cj?.body?.code !== 0 || !cd?.credentials?.tmpSecretId) { throw new Error('getTosCredential 失败: ' + (credRaw || '').slice(0, 160)); }
  const ak = cd.credentials.tmpSecretId, sk = cd.credentials.tmpSecretKey, token = cd.credentials.sessionToken;
  const region = String(cd.region || 'cn-beijing');
  const host = `${cd.bucket}.tos-${region}.volces.com`;
  const key = `${String(cd.filePath).replace(/\/+$/, '')}/${md5}.mp4`; // 2026-10-22 修：filePath 自带尾斜杠会拼出双斜杠
  const keyEnc = encodeURIComponent(key);
  console.error(`  TOS host=${host} region=${region} parts=${Math.ceil(fs.statSync(absPath).size / PART)}`);

  // init
  const s1 = signTos({ method: 'POST', host, key, keyEnc, query: 'uploads=', ak, sk, token, region });
  const initRes = await tosFetch(`https://${host}/${keyEnc}?uploads=`, {
    method: 'POST',
    headers: {
      authorization: s1.authorization, 'x-tos-date': s1.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD',
      'x-tos-security-token': token, 'Content-Type': 'video/mp4',
    },
  }, 'init');
  const initJ = await initRes.json().catch(() => ({}));
  if (!initRes.ok || !initJ.UploadId) throw new Error(`TOS init 失败 http=${initRes.status} ${JSON.stringify(initJ).slice(0, 160)}`);
  const uploadId = initJ.UploadId;

  // 分片 PUT（10MiB，串行稳传）
  // 2026-10-30 作者批「优化压缩」：分片 buffer 循环外复用（原每分片 Buffer.alloc(10MiB)，94件×10片峰值叠加是 10.30 批 tt5-补 ENOMEM 元凶之一）；
  //   subarray 视图读切片，同进程严格串行（每片 await 完才读下一片），复用安全
  const size = fs.statSync(absPath).size;
  const fd = fs.openSync(absPath, 'r');
  const partBuf = Buffer.alloc(PART);
  const parts = [];
  try {
    for (let n = 1, off = 0; off < size; n++, off += PART) {
      const len = Math.min(PART, size - off);
      fs.readSync(fd, partBuf, 0, len, off);
      const body = partBuf.subarray(0, len);
      const q2 = `partNumber=${n}&uploadId=${uploadId}`;
      const s2 = signTos({ method: 'PUT', host, key, keyEnc, query: q2, ak, sk, token, region });
      const r2 = await tosFetch(`https://${host}/${keyEnc}?${q2}`, {
        method: 'PUT',
        headers: {
          authorization: s2.authorization, 'x-tos-date': s2.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD',
          'x-tos-security-token': token, 'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      }, `part${n}`);
      const etag = r2.headers.get('etag');
      if (!r2.ok || !etag) throw new Error(`TOS part${n} 失败 http=${r2.status}`);
      parts.push({ ETag: etag, PartNumber: n });
      console.error(`  part ${n}/${Math.ceil(size / PART)} ok`);
    }
  } finally { fs.closeSync(fd); }

  // complete
  const s3 = signTos({ method: 'POST', host, key, keyEnc, query: `uploadId=${uploadId}`, ak, sk, token, region });
  const cRes = await tosFetch(`https://${host}/${keyEnc}?uploadId=${uploadId}`, {
    method: 'POST',
    headers: {
      authorization: s3.authorization, 'x-tos-date': s3.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD',
      'x-tos-security-token': token, 'Content-Type': 'application/json',
    },
    body: JSON.stringify({ Parts: parts }),
  }, 'complete');
  const cJ = await cRes.json().catch(() => ({}));
  if (!cRes.ok || !cJ.Location) throw new Error(`TOS complete 失败 http=${cRes.status} ${JSON.stringify(cJ).slice(0, 160)}`);
  return { key, location: cJ.Location };
};

// ── 步骤5: 逐件上传（md5 → checkMd5 → TOS → materialUploadAndSave） ──
// ── 槽位锁（2026-10-29 作者拍板#1，替代 sleep 错峰；决策2：60min TTL 告警接管）──
//   逻辑在 cl-slot.mjs（可单测）；CL_UPLOAD_SLOT 不设=禁用（与旧版一致）。
import { slotAcquire, slotCheckOwnership, slotRelease } from './cl-slot.mjs';
import { logx } from './logx.mjs';   // 2026-10-29 作者拍板#5：结构化 JSONL 埋点（up_file/up_fail/check_hit）
const done = [];
const failed = [];   // 单件失败清单（2026-10-23 作者批：逐件隔离，不再整进程暴毙）
// 2026-11-03 主代理根治配套：CL_CHECK_ONLY=1 = 只读回查模式（跳过上传段，零写入；供「上传已成功但回查瞬时取数失败」补核）
const CHECK_ONLY = process.env.CL_CHECK_ONLY === '1';
if (CHECK_ONLY) console.error('\n── CL_CHECK_ONLY=1：跳过上传段，直接进入回查（零写入） ──');
if (!CHECK_ONLY) {
process.on('exit', slotRelease);   // 兜底释放（含 process.exit 路径；token 不匹配不删他锁）
slotAcquire();

const BATCH_ID = crypto.randomBytes(4).toString('hex');
console.error(`\n── 开始上传 ${files.length} 件（batch_id=${BATCH_ID}） ──`);
for (let i = 0; i < files.length; i++) {
  const f = files[i];
  const absPath = absFiles[i];
  const base = String(f).replace(/\.mp4$/i, '');
  try {
  slotCheckOwnership();   // 每件上传前：token 校验 + 心跳续期（2026-10-29 拍板#1/#2）
  const size = fs.statSync(absPath).size;
  console.error(`\n[${i + 1}/${files.length}] ${f} (${(size / 1048576).toFixed(1)}MB)`);

  const md5 = await md5File(absPath);
  console.error(`  md5=${md5}`);

  // 秒传查重
  const cmRaw = await apJson('GET', `/Material/Manage/checkMd5?file_md5=${md5}`);
  const cm = safeParse(cmRaw);
  if (cm?.body?.code !== 0) throw new Error(`checkMd5 失败: ${(cmRaw || '').slice(0, 160)}`);
  if (cm.body.data && cm.body.data.material_id) {
    console.error(`  秒传复用: material_id=${cm.body.data.material_id}（同内容已入库，不重复建记录）`);
    done.push({ f, id: cm.body.data.material_id, reused: true });
    logx('up_file', { file: f, material_id: cm.body.data.material_id, reused: true });
    continue;
  }

  // TOS 直传
  const { key } = await tosUpload(absPath, md5);
  console.error(`  TOS 上传完成 key=${key}`);

  // 落记录（28 字段契约，抓包逐字复刻）
  const fields = {
    file_type: '1', auto_rule_id: '', creative_user: String(P_UID), make_user: String(P_UID),
    remark: '', playletId: '', label_radio: '', storage_type: '1', upload_to_ark_account: 'false',
    requirement_id: '',
    'make_user_data[0][type]': 'user', 'make_user_data[0][id]': String(P_UID), 'make_user_data[0][name]': PERSON,
    make_user_type: 'user',
    'creative_user_data[0][type]': 'user', 'creative_user_data[0][id]': String(P_UID), 'creative_user_data[0][name]': PERSON,
    creative_user_project: '', creative_user_type: 'user',
    material_type: 'video', upload_type: '1', derive: '0',
    cos_bucket: 'chuangliang', cos_region: 'cn', cos_object_key: key,
    copy_material_id: '', file_md5: md5, file_name: base, file_size: String(size),
    batch_id: BATCH_ID, special_id: String(SPECIAL_ID), group_id: String(GROUP_ID),
  };
  const saveExpr = `(async () => {
    try {
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const fd=new FormData();
      const F=${JSON.stringify(fields)};
      for(const k in F) fd.append(k,F[k]);
      const headers={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now())};
      const r=await fetch("https://cli1.mobgi.com/Material/Manage/materialUploadAndSave",{method:"POST",headers,credentials:"include",body:fd});
      const t=await r.text();
      return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,500);}})()});
    } catch(e){ return JSON.stringify({err:String(e)}); }
  })()`;
  let saveRaw = await evSafe(saveExpr, 3);
  // 2026-11-11 根治「materialUploadAndSave 失败: （空）」（xdn 实锤长姐的菩萨心）：页签挂死 evaluate 超时→空包，
  //   旧码空包也抛空错误；同 apJson 口径：重建标签（含浏览器级自愈）重试一次，仍空才显式报
  if (!saveRaw) {
    console.error('  [save] materialUploadAndSave 空包（页内API无响应）→ 重建标签重试一次');
    try { await rebuildTab(); } catch (e) { throw new Error(`materialUploadAndSave 失败: 页内API无响应且标签重建失败: ${e.message || e}`); }
    saveRaw = await evSafe(saveExpr, 3);
    if (!saveRaw) throw new Error('materialUploadAndSave 失败: 页内API无响应（空包，重建后仍超时）');
  }
  const sv = safeParse(saveRaw);
  // 2026-11-09 作者批 A：幂等处理「素材已存在」。平台对同名/同 md5 二次落库回 code=-100
  // 「当前素材已经存在素材库中」——素材**本来就在库**（步骤6 按名回查会核），原逻辑却记入 failed 清单
  // → failed.length>0 → exit 2 → 整批判 fail（当日批3 实踩：回查 392/392 全命中仍被判失败）。
  const existed = sv?.body?.code === -100 || String(sv?.body?.message || '').includes('已经存在');
  if (sv?.err || (sv?.body?.code !== 0 && !existed)) throw new Error(`materialUploadAndSave 失败: ${(saveRaw || '').slice(0, 200)}`);
  if (existed) {
    console.error(`  ⏭ 素材已存在（幂等跳过，回查按名核账）: ${f}`);
    done.push({ f, id: 'existed', reused: true, existed: true });
    logx('up_file', { file: f, material_id: 'existed', reused: true, existed: true, size });
    continue;
  }
  const mid = sv.body.data?.material_id || sv.body.data?.file_md5 || '?';
  console.error(`  ✅ 落库 material_id=${mid}`);
  done.push({ f, id: mid, reused: false });
  logx('up_file', { file: f, material_id: mid, reused: false, size });
  } catch (e) {
    const msg = (e && (e.message || String(e))) || '?';
    // 2026-11-09 主代理根治（run82 实踩 1257 次 up_fail 空烧）：会话中途过期（code=-10002「请先登录」，创量票据
    // TTL 到期，长上传段 2.5h 必撞）→ 立即快停 exit 3（「会话停」语义，槽位由 process.on('exit') 释放），
    // 交编排层 tt5-orch 单点换票(cl-keepalive)后重跑——秒传 checkMd5 幂等续传，代价秒级。
    // 旧行为=逐件记 failed 继续跑 → 剩余全件同错空烧数百次 → exit 2 → final-up 整批判失败。
    const sessionDead = /-10002|请先登录/.test(msg);
    console.error(sessionDead ? `  ⛔ 会话中途过期: ${f} → ${msg}` : `  ❌ 单件失败（记清单继续）: ${f} → ${msg}`);
    failed.push({ f, err: msg });
    logx('up_fail', { file: f, err: msg, ...(sessionDead ? { session: true } : {}) });
    if (sessionDead) {
      console.error('  ⛔ 快停 exit 3（会话停）——交编排层单点换票后重跑，不逐件空烧');
      process.exit(3);
    }
  }
}
}   // ← CHECK_ONLY 分支结束（2026-11-03 根治配套）
if (failed.length) {
  console.error(`\n── 失败清单 ${failed.length}/${files.length} 件 ──`);
  for (const x of failed) console.error(`  ${x.f} → ${x.err}`);
}

// ── 步骤6: API 回查（按名核账） ──
console.error('\n── API 回查 ──');
const names = [];   // [material_name, material_id]（分页取全——修 2026-10-22 回查只查首页50致误报 MISS 的bug）
const PAGE_SIZE = 50;
for (let pg = 1; pg <= 40; pg++) {   // 上限40页=2000条兜底
  let listRaw, list, tries = 0;
  for (;;) {   // 2026-11-03 根治：瞬时取数失败(evSafe重试尽→undefined / 接口瞬时异常)不得当末页
  listRaw = await apJson('POST', '/Material/Manage/lists', {
    search_type: 'name', search_keyword: '', app_id: [], script_ids: [], requirement_ids: [], frame_ids: [],
    playlet_id: '', audit_status: '', keyword: '', special_id: String(SPECIAL_ID), group_id: String(GROUP_ID),
    sources: [], origin_type: '', material_type: '', is_deactivate: '', is_copy: '', file_direction: '',
    toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '', gdt_reject: '', kuaishou_reject: '', ucx_reject: '', localads_reject: '',
    media_project_id: [], manage_status: '', system_label_ids: [], label_ids: [], person_label_ids: [],
    video_duration_range: [], qianchuan_universe: { reject_reg: '>=' }, day_time: 7, creative_users: '', make_users: '',
    shoot_user_id: [], performer_user_id: [], dub_user_id: [], screencap_user_id: [], producer_user_id: [], script_user_id: [],
    dataFilter: [], ad_rel: {}, page: pg, page_size: PAGE_SIZE, total_count: 0, order_type: 'DESC', order_filed: 'create_time',
    sort_platform: 'all_media', req_page_source: 'common_material_list',
  });
    list = safeParse(listRaw)?.body?.data?.list;
    tries++;
    if (Array.isArray(list)) break;
    if (tries >= 4) break;
    console.error(`  回查第${pg}页 取数异常，重试${tries}：${String(listRaw || 'undefined').slice(0, 160)}`);
    await sleep(2000);
  }
  if (!Array.isArray(list)) { console.error(`❌ 回查第${pg}页 取数失败（${tries} 次应答均无效，禁止当末页）：${String(listRaw || 'undefined').slice(0, 300)}`); process.exit(2); }
  for (const x of list) names.push([x.material_name, x.material_id]);
  console.error(`  回查第${pg}页 取到${list.length}条`);
  if (list.length < PAGE_SIZE) break;   // 末页（仅在拿到有效应答时才可判末页——修 2026-11-03：list=[] 被当末页致整批误报 MISS）
}
console.error(`  回查累计取到 ${names.length} 条素材`);
let okCount = 0;
for (const f of files) {
  const base = String(f).replace(/\.mp4$/i, '');
  const hit = names.find(([n]) => n === base || String(n).includes(base));
  if (hit) okCount++; else console.error(`  MISS: ${base}`);
}
console.error(`回查命中 ${okCount}/${files.length}`);
logx('check_hit', { hit: okCount, total: files.length, failed: failed.length });
if (failed.length) {
  console.error(`❌ 单件失败 ${failed.length} 件（清单见上）→ ok:false`);
  console.log(JSON.stringify({ runner: 'cl-upload', ok: false, failed, hit: `${okCount}/${files.length}`, files: done }));
  // 2026-10-30 根治（主项目口径回贴）：stdout=管道异步写，写完 JSON 立即 exit 会截断未刷出的缓冲 → 等排空再退
  process.stdout.write('', () => process.exit(2));
}
if (okCount !== files.length) { console.error(`回查不全 ${okCount}/${files.length}`); process.exit(2); }

console.error(`\n✅ 全部完成 ${files.length} 件 → 品精组 > ${GROUP} > ${DATE}（秒传 ${done.filter(d => d.reused).length} 件）`);
console.log(JSON.stringify({ runner: 'cl-upload', ok: true, files: done }));
// 2026-10-30 根治（主项目口径回贴）：stdout=管道异步写，写完 JSON 立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
process.stdout.write('', () => process.exit(0));
