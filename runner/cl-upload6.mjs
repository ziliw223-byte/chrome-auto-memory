#!/usr/bin/env node
// 第六阶段·图文上传跑手（2026-11-03 立项；作者令「跑六批」）
// 用法: node runner/cl-upload6.mjs [图文素材目录] [--date MM.DD] [--smoke]
//   缺省目录=/mnt/c/Users/lenovo/Desktop/图文素材/<唯一子目录>；缺省日期=当日
// 路径: 9226 上传页(带 special/group 预填) → 回读目录 → 创意人员 编导/剪辑=向子龙
//       → 注入 jpg → Vue handleUploadFiles → 轮询全部「完成」 → API 按名回查
// 纪律: 目录不存在/日期目录缺失 → exit 4 停问禁新建；单件失败清单；非0禁重跑
// 退出码: 0 成功；2 页面/上传/回查异常；3 登录失效；4 目录或字段未识别；5 本地文件缺失
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { detectDesktop } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面按机解析
import { acquire as semAcquire, release as semRelease } from './l6-cdpsem.mjs';   // 2026-11-14 方案A：CDP 段跨进程信号量（与建组槽/探针互斥）

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const SMOKE = args.includes('--smoke');
// 2026-11-06 第六阶段API化（作者裁决②「保留」）：缺省纯API直传（P0抓包契约 runner/tmp/cl6-capture.json 复刻）；
// UI=1 强制走旧UI注入路（回落开关，行为与 2026-11-05 版完全一致）
const UI = process.env.UI === '1';
const _dArg = args.indexOf('--date');
const _d = new Date();
const DATE = _dArg > -1 ? args[_dArg + 1] : `${_d.getMonth() + 1}.${_d.getDate()}`;   // 不补零：平台目录原名=11.5（补零成11.05会目录不匹配 exit4，2026-11-05 实测）
const SRC = (() => {
  const pos = args.findIndex(a => !a.startsWith('--') && a !== DATE && !/^\d+\.\d+$/.test(a));
  if (pos > -1) return args[pos];
  const base = path.join(detectDesktop(), '图文素材');   // 2026-11-11 按机解析（win32/WSL 同口径，原写死机器1 桌面）
  if (!fs.existsSync(base)) return '';
  const subs = fs.readdirSync(base).filter(f => fs.statSync(path.join(base, f)).isDirectory());
  return subs.length === 1 ? path.join(base, subs[0]) : '';
})();
// 2026-11-10 作者拍板「目标文件夹软编码」：组层/特殊层名改 env 覆盖（沿用老 cl-upload.mjs 同名 CL_GROUP_NAME，缺省=现值零变化）
const GROUP = process.env.CL_GROUP_NAME || '精测C组（子龙+自立）';
const SPECIAL_NAME = process.env.CL_SPECIAL_NAME || '品精组';
const PERSON = '向子龙';
const PORT = process.env.CL_PORT || '9226';
const SPECIAL_ID = process.env.CL_SPECIAL_ID || '12400182026';   // 品精组（cl_getids 真值，按日期取）
const GROUP_ID = process.env.CL_GROUP_ID || '';                    // 日期目录 id（cl_getids 真值，必填）

if (!SRC || !fs.existsSync(SRC)) { console.error('图文素材目录缺失/不存在: ' + (SRC || '(未指定且无法缺省)')); process.exit(5); }
if (!GROUP_ID) { console.error('缺 CL_GROUP_ID（日期目录 id，跑 cl_getids 取）'); process.exit(4); }
const all = fs.readdirSync(SRC).filter(f => /\.jpg$/i.test(f)).sort();
if (!all.length) {
  const subs = fs.readdirSync(SRC).filter(f => fs.statSync(path.join(SRC, f)).isDirectory());
  const subJpg = subs.filter(s => fs.readdirSync(path.join(SRC, s)).some(f => /\.jpg$/i.test(f)));
  console.error('目录内无 jpg: ' + SRC);
  if (subJpg.length) console.error('→ 检测到含 jpg 的子目录（跑手只吃平铺目录，须逐个指定）: ' + JSON.stringify(subJpg));
  process.exit(5);
}
const files = SMOKE ? all.slice(0, 2) : all;
console.error(`源目录: ${SRC}`);
console.error(`待传 ${files.length}/${all.length} 张 jpg${SMOKE ? '（冒烟）' : ''}`);
console.error(`目标: ${SPECIAL_NAME} > ${GROUP} > ${DATE} (special=${SPECIAL_ID} group=${GROUP_ID})`);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const safeParse = v => { try { return JSON.parse(v); } catch { return undefined; } };

// ── CDP ──
let ws, id = 0; const pend = new Map();
// B（流水线双tab隔离，2026-11-12）：CL_TAB_URL_MATCH 有值 → 只按该 URL 模式精确选 tab，匹配不到就
//   /json/new 新建目标页 tab（新版 Chrome 该接口要 PUT，GET 405 → 改 PUT）；为空 → 旧选择逻辑零扰动。
const TAB_MATCH = process.env.CL_TAB_URL_MATCH || '';
const WANT_URL = `https://cl.mobgi.com/material/common/material/create?special_id=${SPECIAL_ID}&group_id=${GROUP_ID}&type=2`;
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
let tab = TAB_MATCH
  ? pages.find(p => matchTabUrl(p.url))
  : (pages.find(p => (p.url || '').includes('material/common/material/create'))
    || pages.find(p => (p.url || '').includes('cl.mobgi.com')));
if (!tab && TAB_MATCH) {
  try { tab = await newTab(WANT_URL); console.error('  [tab] 无匹配标签 → 新建: ' + WANT_URL.slice(0, 110)); }
  catch (e) { console.error('  [tab] ' + String(e.message || e)); process.exit(2); }
}
if (!tab) { console.error('无 cl.mobgi.com 标签'); process.exit(2); }
async function connect(t) {
  if (ws) { try { ws.close(); } catch {} pend.clear(); }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  // 2026-11-12 RCA：握手加 5s 上限（原无限等 → 连接层挂死会静默卡死全跑手）；5s 内 open 属本机回环正常
  await new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('ws 握手 5s 超时')), 5000); ws.onopen = () => { clearTimeout(to); res(); }; ws.onerror = () => { clearTimeout(to); rej(new Error('ws error')); }; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
try { await connect(tab); } catch (e) { console.error('  [connect] 初连失败: ' + String(e.message || e) + ' → 交由下方体检/自愈处理'); }
const sendRaw = (m, p = {}, toMs = 60000) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); if (i) setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, toMs); });   // toMs 缺省 60000＝旧值零扰动
// 2026-11-14 方案A：所有 CDP 消息经跨进程信号量（同进程重入不互挡=上传并发池原行为不变；跨进程与建组槽/探针互斥）。
// 锁等待发生在 sendRaw 的 toMs 计时器启动之前 → 不计入超时（防等待被误判成通道挂死 exit 6）。
const send = async (m, p = {}, toMs = 60000) => { await semAcquire(); try { return await sendRaw(m, p, toMs); } finally { semRelease(); } };
const ev = async (js, toMs) => {
  const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }, toMs);
  if (r.__timeout) { const e = new Error('CDP timeout'); e.cdpTimeout = true; throw e; }   // 2026-11-12 RCA 分型：超时=CDP 通道挂死（区别于页内 ERR/EXC），打标供调用点分流
  if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
};
// ── 2026-11-18 症状1根治（RCA第1轮步骤8·shot 加固；分型=后台tab无帧 → D 修复）──
// ① 截图走独立短超时（缺省 8000ms，env L6_SHOT_TO 可调）：原 Page.captureScreenshot 走 send 缺省 60000ms，
//    后台 tab 无帧时挂满 60.00s（实锤 60.004s）且该次 send 全程持 l6-cdpsem 挡对槽 ev；
// ② 超时/无数据打告警行 `⚠ 截图超时/无帧 跳过 <label>`（消灭静默 return 零日志；fail() 截图位经下方 shot 同步受益）；
// ③ 分型探针 runner/tmp/l6-shot-probe.mjs 两轮实测（upload tab visibility=hidden/carousel 活动）：
//    A 基线 2~3/5 超时、C fromSurface:false 仍 1/5 超时、D bringToFront 0/5 超时 → 拍前把本 tab 置前台，
//    拍完按拍前 hasFocus 真值恢复原活动 tab（可逆；cl-group6 无截图位，切前台不干扰建组槽）。
const SHOT_TO = Math.max(1000, +(process.env.L6_SHOT_TO || 8000));
let focusId = 1000000;   // 独立短连专用 id 段（与主连接 id 分开，互不串号）
const wsCall = (w, method, params = {}, toMs = 5000) => new Promise(res => {
  const i = ++focusId;
  const to = setTimeout(() => { try { w.removeEventListener('message', onm); } catch {} res({ __timeout: true }); }, toMs);
  const onm = e => { let m = null; try { m = JSON.parse(e.data); } catch { return; } if (m.id === i) { clearTimeout(to); try { w.removeEventListener('message', onm); } catch {} res(m); } };
  try { w.addEventListener('message', onm); w.send(JSON.stringify({ id: i, method, params })); }
  catch { clearTimeout(to); res({ __err: true }); }
});
// 短连指定 target 执行 fn(ws)：独立 WS、用完即关，任何失败回 null（不阻断截图主流程）
async function withTabWs(targetId, fn) {
  try {
    const ps = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
    const t = ps.find(p => p.id === targetId);
    if (!t) return null;
    const w = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('ws 5s 超时')), 5000); w.onopen = () => { clearTimeout(to); res(); }; w.onerror = () => { clearTimeout(to); rej(new Error('ws error')); } });
    try { return await fn(w); } finally { try { w.close(); } catch {} }
  } catch { return null; }
}
// 找「拍前真正有焦点的其它页」（任意 domain）→ 供拍后恢复；找不到回 null（不恢复并打告警）
async function findActivePageId(selfId) {
  try {
    const ps = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json())
      .filter(x => x.type === 'page' && !(x.url || '').startsWith('devtools://') && x.id !== selfId);
    for (const p of ps) {
      const r = await withTabWs(p.id, w => wsCall(w, 'Runtime.evaluate', { expression: 'document.hasFocus()', returnByValue: true }, 4000));
      if (r?.result?.result?.value === true) return p.id;
    }
  } catch { /* 忽略：查不到就不恢复 */ }
  return null;
}
async function shot(label) {
  // 前置：读本 tab 焦点（通道不活 → wasFocus=null → 跳过焦点调度，直接走短超时截图）
  let wasFocus = null, prevActive = null;
  try {
    const r = await send('Runtime.evaluate', { expression: 'document.hasFocus()', returnByValue: true }, 4000);
    if (!r.__timeout && !r.result?.exceptionDetails) wasFocus = r.result?.result?.value === true;
  } catch { /* 忽略 */ }
  if (wasFocus === false) {
    prevActive = await findActivePageId(tab.id);
    try { const b = await send('Page.bringToFront', {}, 4000); if (!b.__timeout && !b.__err) console.error(`  ⏭ 截图前置前台: ${label}`); } catch { /* 忽略 */ }
  }
  let s = null;
  try { s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 65, captureBeyondViewport: false }, SHOT_TO); } catch { s = null; }
  if (wasFocus === false && prevActive) {
    const back = await withTabWs(prevActive, w => wsCall(w, 'Page.bringToFront', {}, 4000));
    if (!back || back.__timeout || back.__err) console.error(`  ⚠ 截图后未能恢复原活动tab（${label}）`);
  }
  if (!s || s.__timeout || !s.result?.data) { console.error(`  ⚠ 截图超时/无帧 跳过 ${label}`); return; }
  const dir = path.join(process.cwd(), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `cl6_${Date.now()}_${label}.jpg`);
  fs.writeFileSync(fp, Buffer.from(s.result.data, 'base64'));
  console.error(`  📸 ${fp}`);
}
const fail = async (code, msg, noShot) => { console.error(msg); if (!noShot) { try { await shot('fail-' + code); } catch {} } process.exit(code); };   // noShot=通道已知挂死时免截图（截图同走 CDP，会再挂 60s）

// ── 步骤0: 选中 tab 后 5s 短超时通道体检 + 自愈（2026-11-12 RCA：9251 renderer 挂死 → Page.enable/Network.enable 各挂满 60s、
//    登录探活 3×60s → 空耗 303s 后报 exit 3 还误导主代理去换票；同刻 cl-keepalive code=0 与 /json 可达=HTTP 层健康、只有通道死）──
//    体检判据 = 5s evaluate `1+1`；不通 → 自愈1 重选同模式 tab → 自愈2 /json/new 新建目标页 → 仍不通才分型 exit 6。
//    ⚠ renderer 重建（杀 9251 renderer / ensure-port 重拉）不在本跑手内：影响=该实例未保存页签丢失；须主代理按 RCA 步骤验收后另行走。
const health = async () => { try { return (await ev('1+1', 5000)) === 2; } catch { return false; } };
if (!(await health())) {
  console.error('  ⚠ tab 通道 5s 无响应 → 自愈1：重选同模式 tab');
  try {
    const ps = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
    const alt = TAB_MATCH
      ? ps.find(p => p.id !== tab.id && matchTabUrl(p.url))
      : ps.find(p => p.id !== tab.id && ((p.url || '').includes('material/common/material/create') || (p.url || '').includes('cl.mobgi.com')));
    if (alt) { await connect(alt); if (await health()) { tab = alt; console.error('  ✓ 自愈1 生效: ' + String(alt.url).slice(0, 110)); } else console.error('  ✗ 自愈1 重选后仍无响应'); }
    else console.error('  ✗ 自愈1 无可重选 tab');
  } catch (e) { console.error('  [自愈1] ' + String(e.message || e)); }
}
if (!(await health())) {
  console.error('  ⚠ 自愈1 无效 → 自愈2：/json/new 新建目标页');
  try { const nt = await newTab(WANT_URL); await connect(nt); if (await health()) { tab = nt; console.error('  ✓ 自愈2 生效: ' + WANT_URL.slice(0, 110)); } else console.error('  ✗ 自愈2 新建后仍无响应'); }
  catch (e) { console.error('  [自愈2] ' + String(e.message || e)); }
}
if (!(await health())) await fail(6, 'CDP 通道挂死（选中 tab 5s evaluate 无响应，重选+新建 tab 后仍无响应）→ exit 6：属 renderer 层，非登录态；禁跑 cl-keepalive 换票（换票救不了通道），renderer 重建须主代理按 RCA 步骤执行', true);

await send('Page.enable');
await send('Network.enable');

// 页面上下文 fetch 小工具（cookie + client-user 头；API直传段共用，2026-11-06 API化）
const apJson = async (m, p, bodyObj) => {
  let last, raw;
  for (let att = 1; att <= 3; att++) {          // 2026-11-08 根治：页内 fetch 瞬时抖动（TypeError: Failed to fetch）≤3 次退避重试
    raw = await ev(`(async()=>{
    try{
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
      const opt={method:${JSON.stringify(m)},headers:h,credentials:"include"};
      ${bodyObj !== undefined ? `opt.body=JSON.stringify(${JSON.stringify(bodyObj)});` : ''}
      const r=await fetch(${JSON.stringify('https://cli1.mobgi.com' + p)},opt);
      const t=await r.text();
      return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,500);}})()});
    }catch(e){return JSON.stringify({err:String(e)});}
  })()`).catch(e => JSON.stringify({ err: 'CDP ' + String(e).slice(0, 150) }));
    const j = safeParse(raw);
    if (j && !j.err) return j;
    last = new Error('apJson ' + m + ' ' + p + ': ' + String(raw).slice(0, 200));
    if (att < 3) { console.error(`  ⚠ apJson ${m} ${p} 瞬时失败 → 重试 ${att}/2: ${String(raw).slice(0, 120)}`); await sleep(1200 * att); }
  }
  throw last;
};

// ── 步骤1: 会话探活 ──
console.error('── 会话探活 ──');
const PROBE_JS = `(async()=>{try{const ls=JSON.parse(localStorage.getItem("login_user")||"{}");const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now())};const r=await fetch("https://cli1.mobgi.com/User/AdminUser/getMainUserInfo",{method:"POST",headers:h,credentials:"include",body:"{}"});const j=await r.json();return j.code;}catch(e){return "ERR";}})()`;
// 分型（2026-11-12 RCA）：`CDP_TIMEOUT`=通道挂死（evaluate 60s 无响应，非登录态）→ 不重试、exit 6；`ERR`=页内 fetch 层失败 → 照旧重试 2 次后 exit 3（通道健康时才提示换票）
const probeErr = e => (/CDP timeout|^ws |WebSocket/i.test(String(e?.message || e)) || e?.cdpTimeout) ? 'CDP_TIMEOUT' : 'ERR';
let probe = await ev(PROBE_JS).catch(probeErr);
for (let att = 1; probe === 'ERR' && att <= 2; att++) {   // 2026-11-08 根治：fetch 层抖动重试，防瞬断误报 exit 3（CDP 超时不进本循环）
  console.error(`  ⚠ 登录探活 fetch 抖动 → 重试 ${att}/2`); await sleep(1500);
  probe = await ev(PROBE_JS).catch(probeErr);
}
if (probe === 'CDP_TIMEOUT') { await fail(6, '登录探活 CDP 通道挂死（evaluate 60s 无响应=通道层，非登录态）→ exit 6：禁跑 cl-keepalive 换票（换票救不了通道），renderer 重建须主代理按 RCA 步骤执行', true); }
if (probe !== 0) { await fail(3, `登录探活 code=${probe} → exit 3（通道健康且会话非新鲜：跑 cl-keepalive 换票）`); }
console.error('  code=0 会话新鲜');

// ── 步骤2: 导航上传页（带目录预填） ──
console.error('── 导航上传页 ──');
const wantUrl = WANT_URL;
// A4：导航后固定 sleep(9000) → 每500ms轮询（href 命中目标 group_id，或上传页 file input 连续两拍就绪），上限仍 9s；
//   「连续两拍 +见过 loading」防旧文档假命中（导航未提交前旧页的 file input 不算就绪）
const pollReady = async (maxMs, hrefHit) => {
  const t0 = Date.now();
  let streak = 0, sawUnready = false;
  for (;;) {
    const st = await ev(`({h:location.href,u:document.readyState!=="complete",i:!!document.querySelector("input[type=file]")})`).catch(() => null) || {};
    const h = String(st.h || '');
    if (hrefHit && hrefHit(h)) return h;
    if (st.u) sawUnready = true;
    const ok = !st.u && st.i && h.includes('/material/common/material/create');
    streak = ok && sawUnready ? streak + 1 : 0;
    if (streak >= 2) return h;                       // 连续两拍（≈500ms）就绪 → 命中即 break
    if (Date.now() - t0 >= maxMs) return h;
    await sleep(500);
  }
};
let href = String(await ev('location.href').catch(() => ''));
if (!href.includes(`group_id=${GROUP_ID}`)) {
  await send('Page.navigate', { url: wantUrl });
  href = await pollReady(9000, h => h.includes(`group_id=${GROUP_ID}`));
}
if (href.includes('/login')) {
  console.error('  被弹 /login → 换票（spawn mobgi-login）');
  const { spawnSync } = await import('node:child_process');
  const rl = spawnSync(process.execPath, [path.join(ROOT, 'mobgi-login.mjs'), String(PORT)], {
    cwd: ROOT, encoding: 'utf8', timeout: 240000, env: { ...process.env, MOBGI_FORCE_LOGIN: '1' },
  });
  console.error(`  换票 exit=${rl.status}`);
  if (rl.status !== 0) await fail(3, '换票失败 → exit 3');
  const pages2 = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  tab = TAB_MATCH ? pages2.find(p => matchTabUrl(p.url)) : pages2.find(p => (p.url || '').includes('cl.mobgi.com'));
  if (!tab && TAB_MATCH) { try { tab = await newTab(wantUrl); } catch (e) { await fail(2, '换票后新建tab失败: ' + String(e.message || e)); } }
  if (!tab) await fail(2, '换票后无可用 cl 标签');
  try { await connect(tab); } catch (e) { await fail(6, '换票后 CDP 通道连接失败（' + String(e.message || e) + '）→ exit 6：通道层，禁再换票', true); }
  await send('Page.enable');
  await send('Page.navigate', { url: wantUrl });
  href = await pollReady(9000, h => h.includes(`group_id=${GROUP_ID}`));   // A4：同上轮询替代固定 sleep(9000)
}
// 等页面就绪（渲染自愈：30s 未渲染 → Page.reload 一次；内存挤兑渲染被杀 #app 空是已知上游，2026-11-07 根治）
let ready = false;
for (let i = 0; i < 20; i++) {
  ready = String(await ev(`!!document.querySelector("input[type=file]")`).catch(() => 'false')) === 'true';
  if (ready) break;
  await sleep(1500);
}
let reloaded = false;
if (!ready) {
  console.error('  ⚠ 30s 未渲染出 file input → 自愈 Page.reload 一次');
  await send('Page.reload', {}).catch(() => {});
  reloaded = true;
  await pollReady(8000, null);   // A4：刷新后固定 sleep(8000) → 轮询 file input 连续两拍就绪，上限仍 8s
  for (let i = 0; i < 20; i++) {
    ready = String(await ev(`!!document.querySelector("input[type=file]")`).catch(() => 'false')) === 'true';
    if (ready) break;
    await sleep(1500);
  }
}
if (!ready) await fail(2, `上传页未加载（无 file input）${reloaded ? '（已自愈刷新1次仍失败）' : ''}`);
console.error('  上传页就绪: ' + href.slice(0, 110));

// ── 步骤3: 回读上传目录 ──
console.error('── 回读上传目录 ──');
// 2026-11-10 软编码：校验「你选的目录」（special/group/date 三层都比对），不再用固定组名误杀非缺省目录（P0探针 cl6-p0-folder.mjs 实证 dirVal="中台实时榜素材 / 11月 / 11.02"）
let dirVal = '';
for (let i = 0; i < 20; i++) {
  dirVal = String(await ev(`(()=>{const i=[...document.querySelectorAll("input")].find(x=>(x.placeholder||"")==="请选择上传目录");return i?i.value:"";})()`).catch(() => ''));
  if (dirVal.includes(SPECIAL_NAME) && dirVal.includes(GROUP) && dirVal.includes(DATE)) break;
  await sleep(1500);
}
console.error('  上传目录: ' + dirVal);
if (!dirVal.includes(SPECIAL_NAME) || !dirVal.includes(GROUP) || !dirVal.includes(DATE)) await fail(4, `目录不匹配（期望含 ${SPECIAL_NAME} > ${GROUP} > ${DATE}，实读: ${dirVal || '(空)'}）→ exit 4`);
await shot('01-dir');

// ── 步骤4: 创意人员 编导/剪辑=向子龙（UI=1 点选；API模式字段随 materialUploadAndSave 直填） ──
if (UI) {
console.error('── 创意人员 ──');
const personsNow = async () => ev(`[...document.querySelectorAll(".creative-user-item__selector")].map(e=>(e.innerText||"").trim().replace(/\\s+/g," "))`);
const clickXY = async (x, y, wait = 2500) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(250);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await sleep(120);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(wait);
};
async function pickPerson(idx) {
  const p = await ev(`(()=>{const s=[...document.querySelectorAll(".creative-user-item__selector")];if(s.length<=${idx})return null;const b=s[${idx}].getBoundingClientRect();return JSON.stringify({x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)});})()`);
  if (!p) throw new Error('人员字段' + idx + '未找到');
  const { x, y } = JSON.parse(p);
  await clickXY(x, y, 3500);
  const si = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].find(d=>d.getBoundingClientRect().width>0&&/选择人员/.test(d.innerText||""));if(!d)return null;const i=[...d.querySelectorAll("input")].find(x=>(x.placeholder||"").includes("请输入关键词"));if(!i)return null;i.focus();const b=i.getBoundingClientRect();return JSON.stringify({x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)});})()`);
  if (!si) throw new Error('选择人员弹窗未打开');
  const s2 = JSON.parse(si);
  await clickXY(s2.x, s2.y, 700);
  await send('Input.insertText', { text: PERSON }); await sleep(900);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(2500);
  const res = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].find(d=>d.getBoundingClientRect().width>0&&/选择人员/.test(d.innerText||""));const its=[...d.querySelectorAll("*")].filter(e=>{const t=(e.innerText||"").trim();return t.includes(${JSON.stringify(PERSON)})&&e.children.length<=4&&e.getBoundingClientRect().width>20&&e.getBoundingClientRect().height<60;});if(!its.length)return null;const e=its[its.length-1];const b=e.getBoundingClientRect();return JSON.stringify({x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)});})()`);
  if (!res) throw new Error(PERSON + ' 未命中');
  const r2 = JSON.parse(res);
  await clickXY(r2.x, r2.y, 2000);
  const ok = await ev(`(()=>{const d=[...document.querySelectorAll(".el-dialog")].find(d=>d.getBoundingClientRect().width>0&&/选择人员/.test(d.innerText||""));const b=[...d.querySelectorAll("button,.el-button")].find(x=>{const t=(x.innerText||"").trim().replace(/\\s+/g,"");return (t==="确定"||t==="确认")&&x.getBoundingClientRect().width>0;});if(!b)return null;const r=b.getBoundingClientRect();return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});})()`);
  if (!ok) throw new Error('选择人员确定按钮未找到');
  const o = JSON.parse(ok);
  await clickXY(o.x, o.y, 3500);
}
try {
  let ps = await personsNow();
  console.error('  现状: ' + JSON.stringify(ps));
  if (ps.filter(x => x === PERSON).length < 2) {
    if (ps[0] !== PERSON) await pickPerson(0);
    ps = await personsNow();
    if (ps[1] !== PERSON) await pickPerson(1);
    ps = await personsNow();
  }
  if (ps.filter(x => x === PERSON).length < 2) throw new Error('人员回读不符: ' + JSON.stringify(ps));
  console.error('  ✓ 编导/剪辑=' + PERSON);
} catch (e) { await fail(4, '人员设置失败: ' + String(e).slice(0, 300) + ' → exit 4'); }
await shot('02-persons');
} else {
  console.error('── 创意人员 ──');
  console.error('  API模式：编导/剪辑=' + PERSON + ' 随 materialUploadAndSave 直填（跳过UI点选）');
}

// ── 步骤4.5: 幂等预筛（已入库的跳过；补跑零成本） ──
console.error('── 幂等预筛 ──');
const fetchListNames = async (kw = '', globalScope = false) => {
  let raw, j;
  for (let att = 1; att <= 3; att++) {          // 2026-11-08 根治：页内 fetch 瞬断 ≤3 次退避重试（只读接口，重跑安全）
  raw = await ev(`(async()=>{
    try{
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
      const base={search_type:"name",search_keyword:${JSON.stringify(kw)},app_id:[],script_ids:[],requirement_ids:[],frame_ids:[],playlet_id:"",audit_status:"",keyword:"",special_id:${globalScope ? '""' : JSON.stringify(SPECIAL_ID)},group_id:${globalScope ? '""' : JSON.stringify(GROUP_ID)},sources:[],origin_type:"",material_type:"",is_deactivate:"",is_copy:"",file_direction:"",toutiao_reject:"",qianchuan_reject:"",jinniu_reject:"",gdt_reject:"",kuaishou_reject:"",ucx_reject:"",localads_reject:"",media_project_id:[],manage_status:"",system_label_ids:[],label_ids:[],person_label_ids:[],video_duration_range:[],qianchuan_universe:{reject_reg:">="},day_time:7,creative_users:"",make_users:"",shoot_user_id:[],performer_user_id:[],dub_user_id:[],screencap_user_id:[],producer_user_id:[],script_user_id:[],dataFilter:[],ad_rel:{},page_size:500,total_count:0,order_type:"DESC",order_filed:"create_time",sort_platform:"all_media",req_page_source:"common_material_list"};
      const all=[];let page=1,totalPage=1,PS=500;   // A5: 页宽 100→500（1931行 20页→4页）
      for(;;){
        let j=null;
        try{
          const body={...base,page,page_size:PS};
          const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
          j=await r.json();
        }catch(e){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} throw e; }   // A5: 异常 → 回落 page_size=100 重试一次
        if(!j){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} return "ERR 空响应"; }
        if(j.code!==0){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} return "ERR code="+j.code; }   // A5: code≠0 → 回落 100 重试一次
        const d=(j.body&&j.body.data)||j.data||{};
        const list=d.list||[];const pi=d.page_info||{};const tp=pi.total_page||1;
        if(PS>100&&list.length<PS&&page<tp){PS=100;all.length=0;page=1;totalPage=1;continue;}   // 服务端没吃500（短页但还有下一页）→ 回落100保真
        all.push(...list);totalPage=tp;page++;
        if(page>totalPage||page>50)break;
      }
      return JSON.stringify({code:0,list:all});
    }catch(e){return "ERR "+String(e);}})()`).catch(e => 'ERR ' + e);
    j = safeParse(raw);
    if (j && j.code === 0) break;
    if (att < 3) { console.error(`  ⚠ 列表接口瞬时失败 → 重试 ${att}/2: ${String(raw).slice(0, 120)}`); await sleep(1200 * att); }
  }
  if (!j || j.code !== 0) throw new Error('列表接口异常: ' + String(raw).slice(0, 200));
  const rows = (j.list || j.body?.data?.list || j.data?.list || []);
  console.error(`  ${globalScope ? '全局' : '目录内'}预筛翻页取全: ${rows.length} 行`);
  return { names: new Set(rows.map(r => String(r.material_name || r.name || '').trim())), rows };
};
let existing = new Set();
try { existing = (await fetchListNames()).names; } catch (e) { console.error('  ⚠ 预筛跳过: ' + String(e).slice(0, 150)); }
let todo = files.filter(f => !existing.has(f.replace(/\.jpg$/i, '')) && !existing.has(f));
// 防重护栏2：页面上传列表里已出现过的（完成/待确认/上传中）一律不再注入（2026-11-05 重复注入5张教训）
try {
  const onPage = JSON.parse(await ev(`(()=>{
    const NAMES=${JSON.stringify(files.map(f => f.replace(/\.jpg$/i, '')))};
    const rows=[...document.querySelectorAll("tr,.el-table__row")].filter(r=>/智能识别/.test(r.innerText||"")&&r.querySelectorAll("td").length>=5);
    return JSON.stringify(NAMES.filter(n=>rows.some(r=>(r.innerText||"").includes(n))));})()`));
  if (onPage.length) {
    const before = todo.length;
    todo = todo.filter(f => !onPage.includes(f.replace(/\.jpg$/i, '')));
    console.error(`  页面列表已存在剔除 ${before - todo.length}（防重复注入）`);
  }
} catch (e) { console.error('  ⚠ 页面防重检查跳过: ' + String(e).slice(0, 120)); }

// ── D（2026-11-07 作者批「根治 -100 幂等盲区」；2026-11-10 作者令「首跑口径」）：全局幂等 ──
// 图已在库但**不在目标目录**（本例误传到 精测A组›1029）→ 盲传必被平台 code:-100 全拒。
// 2026-11-10 首跑口径（作者令「图在别的目录不用报错，在目标目录下继续上传建组」）：
//   这类图**不 fail** → 跳过（md5判重无法重传）+ ⚠告警报所在目录，继续把缺的传到目标目录、随后照常建组（exit 0 → 编排直进建组）。
// 图在**目标目录**（scoped 预筛因接口瞬断/时延漏查的）按已入库跳过 —— 位置正确即合规。
const elsewhereInLib = new Map();   // file → "special=X group=Y"（库内但在别的目录；首跑口径：跳过+告警不报错，回查层据此放行）
if (todo.length) {
  try {
    const gkw = String(todo[0]).replace(/^\d+-/, '').replace(/\.jpg$/i, '');
    const g = await fetchListNames(gkw, true);
    const rowsByName = new Map();
    for (const r of g.rows) { const n = String(r.material_name || r.name || '').trim(); if (!n) continue; if (!rowsByName.has(n)) rowsByName.set(n, []); rowsByName.get(n).push(r); }
    const keep = [];
    for (const f of todo) {
      const n = f.replace(/\.jpg$/i, '');
      const rs = rowsByName.get(n) || rowsByName.get(f) || [];
      if (!rs.length) { keep.push(f); continue; }                            // 不在库 → 待传
      // 同名可能跨目录多行：任一行在目标目录 = 合规（scoped 预筛接口瞬断/索引时延的漏查兜底）
      const inTarget = rs.some(r => String(r.special_id) === String(SPECIAL_ID) && String(r.group_id) === String(GROUP_ID));
      if (inTarget) {
        console.error(`  已在目标目录（scoped预筛漏查）跳过: ${f}`);
      } else {
        elsewhereInLib.set(f, `special=${rs[0].special_id} group=${rs[0].group_id}`);
      }
    }
    todo = keep;
    if (elsewhereInLib.size) {
      const locs = [...new Set(elsewhereInLib.values())];
      console.error(`  ⚠ ${elsewhereInLib.size} 张图已在库但不在目标目录（${locs.join('；')}）→ 首跑口径：跳过不重传（md5判重），继续上传其余到目标目录`);
    }
  } catch (e) { console.error('  ⚠ 全局预筛跳过: ' + String(e).slice(0, 150)); }
}
const skipped = files.length - todo.length;
console.error(`  已入库跳过 ${skipped}${elsewhereInLib.size ? `（含别处 ${elsewhereInLib.size}）` : ''}，待传 ${todo.length}`);
// 2026-11-12 RCA：单元开跑前整目录完整性预检（0字节/缺失 → 立即 fail(2)，不与 SOF 解析失败混文案）
const badSrc = todo.filter(f => { try { return fs.statSync(path.join(SRC, f)).size === 0; } catch { return true; } });
if (badSrc.length) await fail(2, `源文件完整性预检失败：0字节/缺失 ${badSrc.length}/${todo.length} 张 → ${badSrc.join(',')}（须补图后重跑，禁本机修复）`);
if (!todo.length) {
  console.error(`\n✅ 全部已在库（${files.length}/${files.length}），无需上传${elsewhereInLib.size ? `⚠ 其中 ${elsewhereInLib.size} 张在别的目录（${[...new Set(elsewhereInLib.values())].join('；')}）—— 首跑口径不报错，直接进建组` : '，均在目标目录'}`);
  process.exit(0);
}

if (UI) {
// ── 步骤5: 注入文件 + handleUploadFiles（2026-11-05 根治：抽成 injectFiles 函数，网络错误自愈重注复用同路径） ──
const injectFiles = async (abs) => {
  await ev(`(()=>{const ins=[...document.querySelectorAll("input[type=file]")];const f=ins.find(i=>!i.webkitdirectory)||ins[0];if(!f)return "no";f.setAttribute("id","__cl6");return "ok";})()`);
  const doc = await send('DOM.getDocument', { depth: -1 });
  const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#__cl6' });
  if (!q.result?.nodeId) await fail(2, 'file input 未解析');
  const setRes = await send('DOM.setFileInputFiles', { files: abs, nodeId: q.result.nodeId });
  if (setRes.__timeout || setRes.error) await fail(2, 'setFileInputFiles 失败: ' + JSON.stringify(setRes).slice(0, 200));
  const nInj = await ev(`(()=>{const f=document.getElementById("__cl6");return f?f.files.length:0;})()`);
  console.error(`  注入 ${nInj}/${abs.length}`);
  if (nInj !== abs.length) await fail(2, `注入数不符 ${nInj}≠${abs.length}`);
  const call = await ev(`(async()=>{
  let el=document.getElementById("__cl6"),vue=null,n=el;
  while(n){const k=Object.keys(n).find(k=>k.startsWith("__vue"));if(k){vue=n[k];break;}n=n.parentElement;}
  if(!vue)return "no-vue";
  if(typeof vue.handleUploadFiles!=="function")return "no-handleUploadFiles";
  try{const rr=vue.handleUploadFiles(Array.from(el.files));if(rr&&typeof rr.then==="function")await rr;return "ok";}
  catch(e){return "threw:"+String(e).slice(0,300);}
})()`);
  console.error('  handleUploadFiles: ' + call);
  if (call !== 'ok') await fail(2, '上传触发失败: ' + call);
  return call;
};
console.error('── 注入并上传 ──');
const abs = todo.map(f => path.join(SRC, f));
await injectFiles(abs);

// ── 步骤6: 轮询全部完成 ──
console.error('── 等待上传完成 ──');
const total = todo.length;   // 本次注入数（回查才用 files.length 全量）
const TODO_NAMES = JSON.stringify(todo.map(f => f.replace(/\.jpg$/i, '')));   // 只统计本批行（防他批行干扰）
let doneAll = false;
let last = '';
let zeroStreak = 0;
let retries = 0;   // 自愈重注次数（2026-11-05 根治：网络错误失败行被平台收进弹窗/移出行列表 → 行计数恒缺）
let stall = 0;     // 卡死连续 tick（ing=0 且 done<目标）
let lastDone = -1; // 2026-11-05 复盘根治：ing卡死盲区计时（done 冻结且行仍「上传中」→ 旧闸只覆盖 fail>0/ing=0）
let noProg = 0;    // done 冻结连续 tick 数
// 2026-11-05 复盘根治：状态失真统一真值——列表整表消失(渲染崩溃整页重载,前端态清零)/行状态滞后 → 一律先 API 真值判定
const apiMissing = async () => {
  const inLib = await fetchListNames();
  return todo.map(f => f.replace(/\.jpg$/i, '')).filter(n => !inLib.has(n) && !inLib.has(n + '.jpg'));
};
for (let i = 0; i < 180; i++) {   // 最多 15min
  await sleep(5000);
  // 2026-11-05 根治：检测并关闭「文件上传失败提示」弹窗（网络错误时平台把失败详情收进弹窗、失败行从列表移除）
  try {
    const dc = await ev(`(()=>{const w=[...document.querySelectorAll(".el-message-box__wrapper,.el-dialog")].filter(x=>x.getBoundingClientRect().width>0&&/文件上传失败提示|上传失败/.test(x.innerText||""));if(!w.length)return "none";const b=[...w[0].querySelectorAll("button,.el-button")].find(b=>/确\\s*定/.test((b.innerText||"").trim()));if(b){b.click();return "closed";}return "present";})()`);
    if (dc !== 'none') console.error('  ⚠ 检测到上传失败弹窗 → ' + dc);
  } catch {}
  // 计数只看行状态段（「智能识别」之后），禁全文匹配：书名可含「失败/完成」等词（2026-11-05 假失败教训）
  const st = await ev(`(()=>{
    const NAMES=${TODO_NAMES};
    const all=[...document.querySelectorAll("tr,.el-table__row")].filter(r=>/智能识别/.test(r.innerText||"")&&r.querySelectorAll("td").length>=5);
    const rows=all.filter(r=>NAMES.some(n=>(r.innerText||"").includes(n)));
    if(!rows.length)return {seg:"本批0行(总行"+all.length+")",done:0,fail:0,ing:0,rows:0};
    let done=0,fail=0,ing=0,dup=0;
    for(const r of rows){
      const tail=(r.innerText||"").replace(/\\s+/g," ").split("智能识别").pop()||"";
      if(/待确认/.test(tail))dup++;            // 重复件待确认：不阻塞、不计失败（真实件另有完成行）
      else if(/失败/.test(tail))fail++;
      else if(/完成/.test(tail))done++;
      else ing++;
    }
    return {seg:rows.length+"/"+NAMES.length+"行 done="+done+" fail="+fail+" ing="+ing+(dup?" dup="+dup:""),done,fail,ing,rows:rows.length};})()`).catch(() => null);
  if (!st) continue;
  const line = `done=${st.done} fail=${st.fail} ing=${st.ing}${st.rows === 0 ? ' ⚠本批0行' : ''}`;
  if (line !== last) { console.error(`  [${(i + 1) * 5}s] ${line}`); last = line; }
  // 2026-11-05 复盘根治：整表消失=页面被整页重载(渲染崩溃)前端列表态清零 → 旧版空转30s止损误报；现先 API 真值判定
  if (st.rows === 0) {
    zeroStreak++;
    if (zeroStreak >= 6) {
      console.error('  ⚠ 本批行/上传列表整表消失（疑似渲染崩溃整页重载）→ API 真值判定…');
      let missing;
      try { missing = await apiMissing(); } catch (e) { await fail(2, '整表消失且真值接口失败: ' + String(e).slice(0, 150)); }
      if (!missing.length) { console.error(`  ✓ 库内已全中 ${total}/${total}（列表被清但实际已传完）→ 转回查`); doneAll = true; break; }
      await fail(2, `上传列表被整页清空且库内缺 ${missing.length}/${total} 张: ${missing.slice(0, 12).join(',')}`);
    }
  } else zeroStreak = 0;
  // 2026-11-05 复盘根治：ing卡死盲区（行长期停「上传中」既不完成也不失败，旧闸永不触发 → 15min 空转超时）
  if (st.done !== lastDone) { lastDone = st.done; noProg = 0; }
  else if (st.ing > 0 && st.rows > 0 && st.done < total) { noProg++; if (noProg % 12 === 0) console.error(`  ⏳ done 冻结 ${noProg * 5}s（ing=${st.ing} 零进展）`); }
  else noProg = 0;
  const ingStuck = st.ing > 0 && st.rows > 0 && st.done < total && noProg >= 36;   // ≥3min 零进展
  if (st.fail > 0 || (st.ing === 0 && st.done < total && st.rows > 0) || ingStuck) {
    if (st.fail > 0) stall = 6; else stall++;
    if (stall >= 6) {
      stall = 0;
      // 2026-11-05 复盘根治：卡死行先 API 真值，禁盲目重注（行没完成但可能已在库，重注=库内同名重复）
      if (ingStuck) {
        console.error(`  ⚠ 行停「上传中」零进展 ${Math.round(noProg * 5 / 60 * 10) / 10}min → API 真值判定…`);
        let missing;
        try { missing = await apiMissing(); } catch (e) { await fail(2, '卡死判定真值接口失败: ' + String(e).slice(0, 150)); }
        if (!missing.length) { console.error(`  ✓ 库内已全中 ${total}/${total}（行状态滞后）→ 转回查`); doneAll = true; break; }
        await fail(2, `上传卡死(行停「上传中」零进展)且库内缺 ${missing.length}/${total} 张: ${missing.slice(0, 12).join(',')}`);
      }
      let missing = JSON.parse(await ev(`(()=>{
        const NAMES=${TODO_NAMES};
        const all=[...document.querySelectorAll("tr,.el-table__row")].filter(r=>/智能识别/.test(r.innerText||"")&&r.querySelectorAll("td").length>=5);
        const doneSet=new Set(NAMES.filter(n=>all.some(r=>(r.innerText||"").includes(n)&&/完成/.test((r.innerText||"").replace(/\\s+/g," ").split("智能识别").pop()||""))));
        return JSON.stringify(NAMES.filter(n=>!doneSet.has(n)));})()`).catch(() => 'null'));
      if (!missing || !missing.length) { if (st.fail > 0) await fail(2, '存在失败行: ' + JSON.stringify(st)); continue; }
      // 2026-11-05 复盘根治：重注前过 API 真值——行消失但实际已入库的剔除（防库内同名重复注入）
      try {
        const inLib = await fetchListNames();
        const really = missing.filter(n => !inLib.has(n) && !inLib.has(n + '.jpg'));
        if (really.length !== missing.length) console.error(`  ✓ API复核剔除已入库 ${missing.length - really.length} 张，实缺 ${really.length}`);
        missing = really;
      } catch (e) { console.error('  ⚠ 重注前真值复核跳过: ' + String(e).slice(0, 100)); }
      if (!missing.length) { console.error('  ✓ 缺失名单经 API 复核实为已入库 → 转回查'); doneAll = true; break; }
      if (++retries > 2) await fail(2, `自愈重试${retries - 1}次后仍缺${missing.length}张: ${missing.join(',')}`);
      console.error(`  ↻ 自愈重注 第${retries}次 缺${missing.length}张: ${missing.slice(0, 6).join(',')}${missing.length > 6 ? '…' : ''}`);
      await injectFiles(missing.map(n => path.join(SRC, n + '.jpg')));
      continue;
    }
  } else if (st.ing > 0 || st.done >= total) stall = 0;
  if (st.done >= total && st.ing === 0) { doneAll = true; break; }
}
if (!doneAll) {
  const st = await ev(`(()=>{const m=document.body.innerText.match(/上传列表[\\s\\S]{0,4000}/);return m?m[0].replace(/\\s+/g," ").slice(0,600):"无列表";})()`).catch(() => '?');
  await fail(2, `上传未全部完成（目标 ${total}）→ 末态: ${st}`);
}
console.error(`  ✓ ${total}/${total} 全部完成`);
await shot('03-uploaded');
} else {
// ── API直传段（2026-11-06 第六阶段API化；契约= P0抓包 runner/tmp/cl6-capture.json 逐字复刻：
//    getTosCredential → TOS init/put/complete(Node侧签名直传) → materialUploadAndSave(30字段) ──
console.error('── API 直传（无UI注入/轮询） ──');

// TOS4-HMAC-SHA256 签名（复刻 cl-upload.mjs 金签名：CanonicalURI=原始key未编码、query 原样）
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest();
const signTos = ({ method, host, key, query, ak, sk, token, region }) => {
  const d = new Date();
  const dt = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = dt.slice(0, 8);
  const scope = `${day}/${region}/tos/request`;
  const signedHeaders = 'host;x-tos-content-sha256;x-tos-date;x-tos-security-token';
  const canonHeaders = `host:${host}\nx-tos-content-sha256:UNSIGNED-PAYLOAD\nx-tos-date:${dt}\nx-tos-security-token:${token}\n`;
  const canonReq = `${method}\n/${key}\n${query}\n${canonHeaders}\n${signedHeaders}\nUNSIGNED-PAYLOAD`;
  const strToSign = `TOS4-HMAC-SHA256\n${dt}\n${scope}\n${crypto.createHash('sha256').update(canonReq).digest('hex')}`;
  const k = hmac(hmac(hmac(hmac(sk, day), region), 'tos'), 'request');
  const sig = crypto.createHmac('sha256', k).update(strToSign, 'utf8').digest('hex');
  return { authorization: `TOS4-HMAC-SHA256 Credential=${ak}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}`, dt };
};
const tosFetch = async (url, opts, label) => {
  for (let a = 1; a <= 3; a++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) });
      if (r.status >= 500 && a < 3) { console.error(`  [TOS] 重试${a}/3 ${label}: http=${r.status}`); await sleep(1000 * 2 ** (a - 1)); continue; }
      return r;
    } catch (e) {
      if (a < 3) { console.error(`  [TOS] 重试${a}/3 ${label}: ${String(e.message || e)}`); await sleep(1000 * 2 ** (a - 1)); }
      else throw new Error(`TOS ${label} 3次重试耗尽: ${String(e.message || e)}`);
    }
  }
};
// JPEG SOF 解析宽高（materialUploadAndSave 必填 width/height，抓包实证）
const jpegSize = buf => {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const mk = buf[i + 1];
    if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    if (mk === 0xD8 || mk === 0x01 || (mk >= 0xD0 && mk <= 0xD9)) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
};

// 人员 uid（API 取，不点弹窗）
let P_UID = '';
try {
  const optJ = await apJson('GET', '/Material/Manage/getMaterialCretiveUsersOptions?is_lock=');
  const hits = ((optJ.body && optJ.body.data) || []).filter(x => x.text === PERSON);
  if (hits.length !== 1) await fail(4, `人员「${PERSON}」命中 ${hits.length} 个（要求唯一）→ exit 4`);
  P_UID = hits[0].value;
  console.error(`  人员 ${PERSON} uid=${P_UID}（API取）`);
} catch (e) { await fail(4, '人员uid获取失败: ' + String(e).slice(0, 200) + ' → exit 4'); }

const BATCH_ID = crypto.randomUUID();
const failed = [];
const dupSuspect = [];                                   // D: 平台判重(-100 已存在) → 转全局复核，不直接算失败
let okCount = 0;

// ── A2: TOS 凭证进池前取 1 次、全池复用（401/403 → 刷新一次并重试该张） ──
let credP = null;
const getCred = () => {
  if (!credP) {
    credP = (async () => {
      const cj = await apJson('GET', '/Material/Manage/getTosCredential');
      const cd = cj.body && cj.body.data;
      if (cj.body?.code !== 0 || !cd?.credentials?.tmpSecretId) throw new Error('getTosCredential失败: ' + JSON.stringify(cj).slice(0, 150));
      const region = String(cd.region || 'cn-beijing');
      return {
        ak: cd.credentials.tmpSecretId, sk: cd.credentials.tmpSecretKey, token: cd.credentials.sessionToken,
        region, bucket: String(cd.bucket), filePath: String(cd.filePath),
        host: `${cd.bucket}.tos-${region}.volces.com`,
      };
    })().catch(e => { credP = null; throw e; });   // 失败不固化 → 下次调用重取（逐件兜底=旧行为）
  }
  return credP;
};
try { await getCred(); console.error('  TOS 凭证已取（全池复用，不再逐件取）'); }
catch (e) { console.error('  ⚠ TOS 凭证预取失败 → 逐件重取: ' + String(e.message || e).slice(0, 150)); }

// ── A3: ≤10MiB 单次简单 PUT（省 init/complete 两次往返）；任何非2xx/抛错 → 自动回落原三段保底；>10MiB 恒三段 ──
const SIMPLE_MAX = 10 * 1024 * 1024;
const authErr = st => { const e = new Error(`TOS http=${st}`); e.auth = true; return e; };   // 401/403 = 凭证过期语义
async function tosPutObject(cd, key, buf, forceMultipart) {
  const keyEnc = encodeURIComponent(key);
  if (!forceMultipart && buf.length <= SIMPLE_MAX) {
    try {
      const s = signTos({ method: 'PUT', host: cd.host, key, query: '', ak: cd.ak, sk: cd.sk, token: cd.token, region: cd.region });
      const r = await tosFetch(`https://${cd.host}/${keyEnc}`, { method: 'PUT', headers: { authorization: s.authorization, 'x-tos-date': s.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD', 'x-tos-security-token': cd.token, 'Content-Type': 'image/jpeg' }, body: buf }, 'put');
      if (r.status === 401 || r.status === 403) throw authErr(r.status);
      if (!r.ok) throw new Error(`TOS simple PUT失败 http=${r.status}`);
      if (!r.headers.get('etag')) console.error('  [TOS] simple PUT 无 etag（2xx，不阻断）');
      return;
    } catch (e) {
      if (e && e.auth) throw e;                     // 401/403 → 交上层刷新凭证重试该张（不回落三段）
      console.error(`  [TOS] 简单PUT未过 → 回落三段: ${String(e.message || e).slice(0, 150)}`);
    }
  }
  // 三段保底：init → 分片 PUT → complete（原路径逐字保留）
  const s1 = signTos({ method: 'POST', host: cd.host, key, query: 'uploads=', ak: cd.ak, sk: cd.sk, token: cd.token, region: cd.region });
  const initRes = await tosFetch(`https://${cd.host}/${keyEnc}?uploads=`, { method: 'POST', headers: { authorization: s1.authorization, 'x-tos-date': s1.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD', 'x-tos-security-token': cd.token, 'Content-Type': 'image/jpeg' } }, 'init');
  if (initRes.status === 401 || initRes.status === 403) throw authErr(initRes.status);
  const initJ = await initRes.json().catch(() => ({}));
  if (!initRes.ok || !initJ.UploadId) throw new Error(`TOS init失败 http=${initRes.status} ${JSON.stringify(initJ).slice(0, 120)}`);
  const PART = 10 * 1024 * 1024;
  const parts = [];
  for (let n = 1, off = 0; off < buf.length; n++, off += PART) {
    const body = buf.subarray(off, Math.min(off + PART, buf.length));
    const q2 = `partNumber=${n}&uploadId=${initJ.UploadId}`;
    const s2 = signTos({ method: 'PUT', host: cd.host, key, query: q2, ak: cd.ak, sk: cd.sk, token: cd.token, region: cd.region });
    const r2 = await tosFetch(`https://${cd.host}/${keyEnc}?${q2}`, { method: 'PUT', headers: { authorization: s2.authorization, 'x-tos-date': s2.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD', 'x-tos-security-token': cd.token, 'Content-Type': 'application/x-www-form-urlencoded' }, body }, `part${n}`);
    if (r2.status === 401 || r2.status === 403) throw authErr(r2.status);
    const etag = r2.headers.get('etag');
    if (!r2.ok || !etag) throw new Error(`TOS part${n}失败 http=${r2.status}`);
    parts.push({ ETag: etag, PartNumber: n });
  }
  const s3 = signTos({ method: 'POST', host: cd.host, key, query: `uploadId=${initJ.UploadId}`, ak: cd.ak, sk: cd.sk, token: cd.token, region: cd.region });
  const cRes = await tosFetch(`https://${cd.host}/${keyEnc}?uploadId=${initJ.UploadId}`, { method: 'POST', headers: { authorization: s3.authorization, 'x-tos-date': s3.dt, 'x-tos-content-sha256': 'UNSIGNED-PAYLOAD', 'x-tos-security-token': cd.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ Parts: parts }) }, 'complete');
  if (cRes.status === 401 || cRes.status === 403) throw authErr(cRes.status);
  const cJ = await cRes.json().catch(() => ({}));
  if (!cRes.ok || !cJ.Location) throw new Error(`TOS complete失败 http=${cRes.status} ${JSON.stringify(cJ).slice(0, 120)}`);
}

// ── A1: 并发池（默认 4；env L6_UP_CONC 可调，=1 完全等价旧串行）；A6: 读盘与网络在池内自然重叠，无需单独预取 ──
const UP_CONC = (() => { const v = parseInt(process.env.L6_UP_CONC ?? '', 10); return Number.isFinite(v) && v >= 1 ? Math.min(v, 16) : 4; })();
console.error(`  直传并发=${UP_CONC}（L6_UP_CONC 可调，=1 旧串行）`);
let doneN = 0;   // 原子完成计数：并发下完成顺序≠原始下标，进度行 n 用它（l6-orch 正则 /\[(\d+)\/(\d+)\]\s*✓/ 解析）
const TOTAL = todo.length;
async function uploadOne(f) {
  const abs = path.join(SRC, f);
  try {
    const buf = fs.readFileSync(abs);
    // 2026-11-12 RCA（雷霆战机 0 字节孤例）：空缓冲 SOF 解析恒 null → 文案会掩盖真因，先分空文件
    if (!buf.length) throw new Error(`0字节源文件，疑似生成/下载残缺: ${f}`);
    if (buf.length < 1024) console.error(`  ⚠ 极小文件 ${f} ${buf.length}B（照常尝试解析）`);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const dim = jpegSize(buf);
    if (!dim || !dim.width) throw new Error('JPEG宽高解析失败');
    // TOS 传输（A2 凭证全池复用；401/403 → 刷新凭证一次并重试该张；
    //   刷新后简单 PUT 仍 401/403 → 强制回落三段保底（A3「简单PUT绝不因此失败」，只有三段也 401/403 才算真失败））
    let cd, key, authed = false, mpart = false;
    for (;;) {
      cd = await getCred();
      key = `${String(cd.filePath).replace(/\/+$/, '')}/${md5}.jpg`;   // 图文=.jpg（视频版=.mp4，2026-11-06 抓包实证）
      try { await tosPutObject(cd, key, buf, mpart); break; }
      catch (e) {
        if (e && e.auth && !authed) {
          authed = true; credP = null;
          console.error(`  ⚠ TOS 401/403 → 刷新凭证后重试该张: ${f}`);
          continue;
        }
        if (e && e.auth && authed && !mpart) {
          mpart = true;
          console.error(`  ⚠ 简单PUT仍 401/403 → 强制三段路径: ${f}`);
          continue;
        }
        throw e;
      }
    }
    // 落库（30字段图文契约，抓包逐字复刻；人员=make/creative_user_data 直填）
    const fields = {
      file_type: '1', auto_rule_id: '', creative_user: String(P_UID), make_user: String(P_UID),
      remark: '', playletId: '', label_radio: '', storage_type: '1', upload_to_ark_account: 'false',
      requirement_id: '',
      'creative_user_data[0][type]': 'user', 'creative_user_data[0][id]': String(P_UID), 'creative_user_data[0][name]': PERSON,
      creative_user_type: 'user',
      'make_user_data[0][type]': 'user', 'make_user_data[0][id]': String(P_UID), 'make_user_data[0][name]': PERSON,
      make_user_type: 'user',
      material_type: 'image', upload_type: '1', derive: '0',
      cos_bucket: String(cd.bucket), cos_region: cd.region, cos_object_key: key,
      copy_material_id: '', file_md5: md5, file_name: f.replace(/\.jpg$/i, ''), file_size: String(buf.length),
      width: String(dim.width), height: String(dim.height),
      batch_id: BATCH_ID, special_id: String(SPECIAL_ID), group_id: String(GROUP_ID),
    };
    let svRaw = '', sv;
    for (let att = 1; att <= 3; att++) {        // 2026-11-08 根治：落库 fetch 瞬断重试（业务错误 code≠0 不重试，直抛判重/去重逻辑）
    svRaw = await ev(`(async()=>{
      try{
        const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
        const fd=new FormData();
        const F=${JSON.stringify(fields)};
        for(const k in F) fd.append(k,F[k]);
        const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now())};
        const r=await fetch("https://cli1.mobgi.com/Material/Manage/materialUploadAndSave",{method:"POST",headers:h,credentials:"include",body:fd});
        const t=await r.text();
        return JSON.stringify({http:r.status,body:(()=>{try{return JSON.parse(t);}catch(e){return t.slice(0,500);}})()});
      }catch(e){return JSON.stringify({err:String(e)});}
    })()`).catch(e => JSON.stringify({ err: 'CDP ' + String(e).slice(0, 150) }));
    sv = safeParse(svRaw);
    if (sv && !sv.err) break;                  // 业务响应（含 code≠0 判重）不重试
    if (att < 3) { console.error(`    ⚠ 落库 fetch 抖动 → 重试 ${att}/2: ${String(svRaw).slice(0, 120)}`); await sleep(1200 * att); }
    }
    if (!sv || sv.err || sv.body?.code !== 0) throw new Error('materialUploadAndSave失败: ' + String(svRaw).slice(0, 250));
    okCount++;
    const n = ++doneN;   // 原子完成计数（并发下≠原始下标；第1个完成的输出1）
    console.error(`  [${n}/${TOTAL}] ✓ ${f} ${dim.width}x${dim.height} material_id=${(sv.body.data && sv.body.data.material_id) || '?'}`);
  } catch (e) {
    const n = ++doneN;
    const msg = String(e.message || e);
    if (/已经存在素材库中|"code":-100|code":-?100/.test(msg)) {          // D: 判重=内容已在库，转全局复核
      dupSuspect.push(f);
      console.error(`  [${n}/${TOTAL}] ≈ ${f} → 平台判重「已存在」，转全局复核`);
    } else {
      failed.push(f);
      console.error(`  [${n}/${TOTAL}] ✗ ${f} → ${msg.slice(0, 250)}（记清单续跑）`);
    }
  }
}
// A6: 并发池已让读盘(fs.readFileSync)与网络(TOS/落库)重叠 → 不再单独做读文件预取
{
  let idx = 0;
  const lane = async () => { for (;;) { const i = idx++; if (i >= todo.length) return; await uploadOne(todo[i]); } };
  await Promise.all(Array.from({ length: Math.min(UP_CONC, todo.length) }, () => lane()));
}
// D: 判重件按名全局复核（2026-11-10 首跑口径）—— 在目标目录=通过；在别的目录=**不报错**，
//    记 elsewhereInLib 跳过+告警（md5判重无法重传，回查层据此放行）；全局无此名 = 真失败
if (dupSuspect.length) {
  try {
    const gkw = String(dupSuspect[0]).replace(/^\d+-/, '').replace(/\.jpg$/i, '');
    const g = await fetchListNames(gkw, true);
    const rowsByName = new Map();
    for (const r of g.rows) { const n = String(r.material_name || r.name || '').trim(); if (!n) continue; if (!rowsByName.has(n)) rowsByName.set(n, []); rowsByName.get(n).push(r); }
    for (const f of dupSuspect) {
      const n = f.replace(/\.jpg$/i, '');
      const rs = rowsByName.get(n) || rowsByName.get(f) || [];
      if (!rs.length) { failed.push(f); console.error(`  ✗ 全局无此名（真缺）${f}`); continue; }
      const inTarget = rs.some(r => String(r.special_id) === String(SPECIAL_ID) && String(r.group_id) === String(GROUP_ID));
      if (inTarget) { okCount++; console.error(`  ✓ 目标目录已在库复核通过 ${f}`); }
      else {
        okCount++; elsewhereInLib.set(f, `special=${rs[0].special_id} group=${rs[0].group_id}`);
        console.error(`  ⚠ ${f} 判重已在库但在别的目录 special=${rs[0].special_id} group=${rs[0].group_id} → 首跑口径跳过（不报错，回查层放行）`);
      }
    }
  } catch (e) {
    failed.push(...dupSuspect);
    console.error('  ⚠ 判重复核失败 → 按失败计: ' + String(e.message || e).slice(0, 150));
  }
}
if (failed.length) await fail(2, `API直传失败 ${failed.length}/${todo.length}: ${failed.join(',')}`);
console.error(`  ✓ API直传完成 ${okCount}/${todo.length}（TOS直传+落库，无UI轮询）`);
}

// ── 步骤7: API 按名回查 ──
console.error('── API 回查 ──');
let listRaw = '', lj;
for (let att = 1; att <= 3; att++) {          // 2026-11-08 根治：回查 fetch 瞬断重试（防全传成功却因抖动误报 exit 2）
listRaw = await ev(`(async()=>{
  try{
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const base={search_type:"name",search_keyword:"",app_id:[],script_ids:[],requirement_ids:[],frame_ids:[],playlet_id:"",audit_status:"",keyword:"",special_id:${JSON.stringify(SPECIAL_ID)},group_id:${JSON.stringify(GROUP_ID)},sources:[],origin_type:"",material_type:"",is_deactivate:"",is_copy:"",file_direction:"",toutiao_reject:"",qianchuan_reject:"",jinniu_reject:"",gdt_reject:"",kuaishou_reject:"",ucx_reject:"",localads_reject:"",media_project_id:[],manage_status:"",system_label_ids:[],label_ids:[],person_label_ids:[],video_duration_range:[],qianchuan_universe:{reject_reg:">="},day_time:7,creative_users:"",make_users:"",shoot_user_id:[],performer_user_id:[],dub_user_id:[],screencap_user_id:[],producer_user_id:[],script_user_id:[],dataFilter:[],ad_rel:{},page_size:500,total_count:0,order_type:"DESC",order_filed:"create_time",sort_platform:"all_media",req_page_source:"common_material_list"};
    const all=[];let page=1,totalPage=1,PS=500;   // A5: 页宽 100→500
    for(;;){
      let j=null;
      try{
        const body={...base,page,page_size:PS};
        const r=await fetch("https://cli1.mobgi.com/Material/Manage/lists",{method:"POST",headers:h,credentials:"include",body:JSON.stringify(body)});
        j=await r.json();
      }catch(e){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} throw e; }   // A5: 异常 → 回落 page_size=100 重试一次
      if(!j){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} return "ERR 空响应"; }
      if(j.code!==0){ if(PS>100){PS=100;all.length=0;page=1;totalPage=1;continue;} return JSON.stringify({code:j.code,raw:String(j.message||"").slice(0,120)}); }   // A5: code≠0 → 回落 100 重试一次
      const d=(j.body&&j.body.data)||j.data||{};
      const list=d.list||[];const pi=d.page_info||{};const tp=pi.total_page||1;
      if(PS>100&&list.length<PS&&page<tp){PS=100;all.length=0;page=1;totalPage=1;continue;}   // 服务端没吃500 → 回落100保真
      all.push(...list);totalPage=tp;page++;
      if(page>totalPage||page>50)break;
    }
    return JSON.stringify({code:0,list:all});
  }catch(e){return "ERR "+String(e);}})()`).catch(e => 'ERR ' + e);
lj = safeParse(listRaw);
if (lj) break;                                 // 解析出业务响应（含 code≠0）→ 不重试，直抛既有 fail
if (att < 3) { console.error(`  ⚠ 回查 fetch 抖动 → 重试 ${att}/2: ${String(listRaw).slice(0, 120)}`); await sleep(1200 * att); }
}
if (!lj || lj.code !== 0) await fail(2, '回查接口异常: ' + String(listRaw).slice(0, 250));
const rows = (lj.list || lj.body?.data?.list || lj.data?.list || []);
console.error(`  回查翻页取全: ${rows.length} 行`);
const names = new Set(rows.map(r => String(r.material_name || r.name || '').trim()));
const hit = files.filter(f => names.has(f.replace(/\.jpg$/i, '')) || names.has(f));
const miss = files.filter(f => !hit.includes(f));
const wantAll = files.length;
console.error(`  回查命中 ${hit.length}/${wantAll}${miss.length ? '，MISS: ' + JSON.stringify(miss.slice(0, 5)) : ''}`);
if (hit.length !== wantAll) {
  // 2026-11-10 首跑口径：分两类处理 ——
  //  ① 预筛/判重已知「在库但在别的目录」的（elsewhereInLib，本跑没传它们）→ 不报错，⚠告警放行（建组按名全局取数，照样能取到）
  //  ② 本跑应传的（不在 elsewhereInLib）→ 必须在目标目录，否则 fail（「真的传到」把关：新传件落错目录=真事故）
  const missElsewhere = miss.filter(f => elsewhereInLib.has(f));
  const missNew = miss.filter(f => !elsewhereInLib.has(f));
  if (missElsewhere.length) {
    const locs = [...new Set(missElsewhere.map(f => elsewhereInLib.get(f)))];
    console.error(`  ⚠ 首跑口径放行 ${missElsewhere.length} 张（在库但在别的目录: ${locs.join('；')}）→ 不报错，建组按名全局取数`);
  }
  if (missNew.length) {
    let where = '';
    try {
      const gkw = String(missNew[0]).replace(/^\d+-/, '').replace(/\.jpg$/i, '');
      const g = await fetchListNames(gkw, true);
      const still = missNew.filter(f => !g.names.has(f.replace(/\.jpg$/i, '')) && !g.names.has(f));
      const elsewhere = missNew.filter(f => !still.includes(f));
      if (elsewhere.length) {
        const r0 = g.rows.find(r => elsewhere.some(f => String(r.material_name || r.name || '').trim() === f.replace(/\.jpg$/i, ''))) || g.rows[0];
        where = `；其中 ${elsewhere.length} 张本跑新传却落在别的目录 special_id=${r0?.special_id} group_id=${r0?.group_id}（落库目录字段疑似未生效，报作者）`;
      }
      if (still.length) where += `；全局仍缺 ${still.length} 张: ${JSON.stringify(still.slice(0, 5))}`;
    } catch (e) { where = '（全局定位复核失败: ' + String(e.message || e).slice(0, 150) + '）'; }
    await fail(2, `目标目录回查不全 ${hit.length}/${wantAll}（目标 special=${SPECIAL_ID} group=${GROUP_ID}），本跑应传 MISS ${missNew.length} 张: ${JSON.stringify(missNew.slice(0, 5))}${where} → exit 2（禁重跑，报作者裁决）`);
  }
  if (missElsewhere.length && !missNew.length) console.error(`  ✓ 回查通过 ${wantAll}/${wantAll}（目标目录 ${hit.length} + 别处已知 ${missElsewhere.length} 首跑放行）`);
}
await shot('04-verify');

console.error(`\n✅ 第六阶段图文上传成功 ${wantAll}/${wantAll}（回查全中；本次新传 ${todo.length}、已入库跳过 ${skipped}）`);
process.exit(0);
