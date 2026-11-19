#!/usr/bin/env node
// 第五阶段·ttclip 链路 API 化跑手（2026-10-22 作者令「链路api化」；API 主路 + UI 兜底）
// 用法: node25 runner/tt-api5.mjs "<txt文件路径或文件夹>" <解压条数> <滚屏条数>
//   TT_API=0      → UI 兜底：转 spawn runner/tt-run5.mjs 同参（旧 UI 路保留）
//   TT_API_DRY=1  → 零写入校验：只 GET（登录态/列表），构造载荷打印契约键，不 POST 不下载
//   TT_DOWNLOAD_ONLY=1 → 只下载已生成 SUCC 行（GET 列表+GET 直链），绝不 POST 提交
// 契约（抓包 tt-net-write.json + 静态解码 chunk-1a83028c，2026-10-22 零猜定稿）：
//   POST /v1/clip/input_text_upload  multipart:
//     file=<txt>（文件名即任务名：子龙-YYYYMMDD-<原名>.txt）
//     task_type=BOTH | deco_num=N | scro_num=N | use_public=ALL（2026-11-10 作者令「使用公共素材需要勾选」：ALL=勾/GROUP=不勾）
//     deco_music_label/scro_music_label/back_image_label = parseLabels(文件名) 逐本取值（2026-10-23 作者令「优化视频质量」）；
//     back_video_label="通用" 固定；未识别段缺省=旧默认（音乐 女频,现代,爽,轻松活泼 / 背景图 女频,现代,虐）
//   GET /v1/clip/clip_video_list?task_name=<名>&…  轮询行 status=SUCC（BOTH 产两行：…-解压 / …-滚屏，平台自插序号 子龙NN-）
//   下载=行 download_url 直链 GET（aliyoss.onefun.cc，公开读无鉴权头）
//   鉴权头: Authorization=<localStorage admin-pro-token> + V:1.0.2
// 固定口径: 任务类型=BOTH；素材 label=tt-labels.mjs parseLabels(文件名) 逐本解析（2026-10-23 作者令「优化视频质量」；改动须明令）
// 命名: txt 前缀=子龙-YYYYMMDD-（同 tt-run5 2026-10-21 定稿）
// 退出码: 0 成功；2 接口/提交异常；3 登录失效；5 文件不存在；6 生成失败/超时
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLabels } from './tt-labels.mjs';   // 2026-10-23 作者批：label 从文件名逐本解析（与 tt-run5 共用同一函数）
import { parseFolder } from './tt-fold.mjs';     // 2026-11-10 项7 文件夹即画像（P1）：目录名 → label，词表真源仍=tt-labels
import { platNorm } from './tt-norm.mjs';        // 2026-11-09 主代理根治：平台侧任务名规范化唯一真源（查询/比对同口径）
import { isTransport, loginDecision, retryTransport } from './tt5-net.mjs';   // 2026-11-09 主代理根治：传输层 vs 登录态判定真源
import { ensureTtclipLogin } from './ttclip-autologin.mjs';   // 2026-11-13 作者令：ttclip 无滑块 → 登录自愈

const INPUT = process.argv[2];
const DECO_COUNT = String(process.argv[3] || '1');
const SCRO_COUNT = String(process.argv[4] || '1');
const PORT = process.env.TT_PORT || '9231';
const DL_DIR = process.env.TT_DL_DIR || '/mnt/d/L5素材'; // 2026-11-09 作者令「L5 素材迁 D 盘」（原 /mnt/c/…/成功文件夹）；TT_DL_DIR 可覆盖（2026-10-23 作者批：2并发各用独立下载目录防混）
// 2026-11-02 主代理根治（第五阶段问题三步流程）：下载目录缺失时 dlOne 写 .part 即 ENOENT 全批失败；
// tt-api5 原先无 mkdir（tt-run5.mjs:411 有）→ 此处对齐，跑手自建目录。
// 二段根治（A 半份实证）：drvfs(/mnt/c) 新建目录存在 ~10-13s 可写性延迟，mkdir 后立即写 .part 同样 ENOENT
// → 加可写探针+短重试（最多 30×500ms=15s），探针通过才放行，杜绝首轮 ENOENT。
try {
  fs.mkdirSync(DL_DIR, { recursive: true });
  const probe = path.join(DL_DIR, '.write-probe');
  for (let i = 0; i < 30; i++) {
    try { fs.writeFileSync(probe, 'ok'); fs.rmSync(probe, { force: true }); break; }
    catch (e) { if (i === 29) console.error(`[mkdir] 下载目录可写探针失败(放弃): ${e}`); else await new Promise(r => setTimeout(r, 500)); }
  }
} catch (e) { console.error(`[mkdir] 下载目录创建失败: ${e}`); }
const DRY = process.env.TT_API_DRY === '1';
const DLONLY = process.env.TT_DOWNLOAD_ONLY === '1';
// 2026-10-30 作者批「优化压缩」：增量下载模式——轮询中途跑本模式时，未生成完的书（无 SUCC 行）记 pending 不算失败，
// 缺省关闭=旧行为（no_succ 记失败）。tt5-runner 增量流水线（边生成边下载）开启。
const DL_PARTIAL_OK = process.env.TT_DL_PARTIAL_OK === '1';
// 2026-11-09 主代理根治：TT_ONLY=本批书单白名单（半份 books 的 JSON 数组）。清单外 txt（运行中被人塞入/残留）
// 只告警跳过，不提交不轮询不计入核账——run82 收尾核账曾被清单外《梨花新雪两相负-X卓01-1011【改】》no-succ 逼停整批 exit 2。
// 缺省不传=不过滤（零行为变化）。
const ONLY = (() => {
  if (!process.env.TT_ONLY) return new Set();
  try { return new Set(JSON.parse(process.env.TT_ONLY).map(String)); }
  catch (e) { console.error(`[TT_ONLY] 解析失败（按不过滤处理）: ${e.message}`); return new Set(); }
})();

if (!INPUT && !process.env.TT_TASKNAMES) { console.error('用法: node25 runner/tt-api5.mjs "<txt文件路径或文件夹>" <解压条数> <滚屏条数>'); process.exit(2); }

// ── 2026-11-11 L5 平台免费内容（设计 §3.2）：TT_TASKNAMES=JSON 任务名清单（如 ["子龙-花落长安-261111-女频"]）──
//   free 模式无 txt 文件（file 由 tt-free1 用平台正文自动生成并提交）→ 轮询/下载按任务名走，不读盘不过编码闸。
//   任务名即完整 stem（含主体名前缀）→ base 直取、不拼 TT_PREFIX（防双重前缀）。
//   仅支持 DRY（轮询）/ DOWNLOAD_ONLY（下载）两档——提交唯一入口=tt-free1；两档都不传 → exit 2。
//   不设 TT_TASKNAMES = 逐字节旧路径（txt 收集/编码闸/PREFIX 拼接全不变）。
const TASKNAMES = (() => {
  if (!process.env.TT_TASKNAMES) return null;
  try {
    const a = JSON.parse(process.env.TT_TASKNAMES);
    if (!Array.isArray(a) || !a.length) throw new Error('非空数组 required');
    return a.map(s => /\.txt$/i.test(String(s)) ? String(s) : String(s) + '.txt');
  } catch (e) { console.error(`TT_TASKNAMES 解析失败: ${e.message}`); process.exit(2); }
})();
if (TASKNAMES && !DRY && !DLONLY) { console.error('TT_TASKNAMES 仅支持 TT_API_DRY / TT_DOWNLOAD_ONLY（提交走 tt-free1）'); process.exit(2); }

// ── UI 兜底 ──
if (process.env.TT_API === '0') {
  console.error('[tt-api5] TT_API=0 → UI 兜底转 tt-run5');
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./tt-run5.mjs', import.meta.url)), INPUT, DECO_COUNT, SCRO_COUNT], { stdio: 'inherit' });
  process.exit(r.status ?? 2);
}

// ── 收集 txt（TT_TASKNAMES 档=虚拟任务名清单，不读盘不查存在）──
let txtFiles = [];
if (TASKNAMES) {
  txtFiles = TASKNAMES;
} else if (fs.existsSync(INPUT) && fs.statSync(INPUT).isDirectory()) {
  txtFiles = fs.readdirSync(INPUT).filter(f => /\.txt$/i.test(f)).map(f => path.join(INPUT, f));
} else if (fs.existsSync(INPUT)) {
  txtFiles = [INPUT];
} else { console.error(`文件不存在: ${INPUT}`); process.exit(5); }
if (!txtFiles.length) { console.error(`目录内无 txt: ${INPUT}`); process.exit(5); }

// ── 编码闸门（2026-10-29 作者令）：平台仅收 UTF-8；生成前只读扫描；GBK/GB18030 先备份(.gbk.bak)再原地转码；无法识别 exit 6 ──
function encodingGate(txtPath) {
  const buf = fs.readFileSync(txtPath); // 只读扫描
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return; } catch { /* 非 UTF-8 → 转码 */ }
  let decoded = null;
  try { decoded = new TextDecoder('gb18030', { fatal: true }).decode(buf); } catch { /* 解码失败 */ }
  if (!decoded || decoded.includes('�')) { console.error(`[编码] 无法识别（非 UTF-8/GBK/GB18030）: ${txtPath}`); process.exit(6); }
  const bak = txtPath + '.gbk.bak';
  fs.copyFileSync(txtPath, bak);
  fs.writeFileSync(txtPath, Buffer.from(decoded, 'utf8'));
  try { new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(txtPath)); }
  catch { console.error(`[编码] 转码自校验失败: ${txtPath}（备份在 ${bak}）`); process.exit(6); }
  console.error(`  [编码] ${path.basename(txtPath)} GBK→UTF-8 已转码（备份 .gbk.bak）`);
}
for (const f of txtFiles) { if (!TASKNAMES) encodingGate(f); }   // TASKNAMES 档无实体文件（free 模式 file 已由 tt-free1 提交）

const d = new Date();
// 2026-10-30 主代理根治「跨日 0 行」：PREFIX 缺省仍=当天；跨日续跑/接管旧批时设 TT_PREFIX_DATE=YYYYMMDD（如 20261029）对齐平台侧任务名
const _pd = (process.env.TT_PREFIX_DATE || '').trim().replace(/-/g, '');
const _d2 = _pd ? new Date(+_pd.slice(0, 4), +_pd.slice(4, 6) - 1, +_pd.slice(6, 8)) : d;
const PREFIX = process.env.TT_PREFIX || `子龙-${_d2.getFullYear()}${String(_d2.getMonth() + 1).padStart(2, '0')}${String(_d2.getDate()).padStart(2, '0')}-`; // 2026-11-06 作者拍板「前缀真可改」：TT_PREFIX 可覆盖（须与 tt-run5 提交侧同值），缺省零变化
// label 改逐本解析：循环内 const LABELS = parseLabels(orig)（2026-10-23 作者令「优化视频质量」，旧全局固定值作废）

console.error(`[tt-api5] ${DRY ? 'DRY 零写入' : 'API 主路'}；${TASKNAMES ? '任务名' : 'txt'} ${txtFiles.length} 个；前缀 ${TASKNAMES ? '（任务名自带，不拼）' : PREFIX}`);
for (const f of txtFiles) console.error(`  ${path.basename(f)}`);

// ── CDP 通道（页面同源 fetch）──
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
const tab = pages.find(p => (p.url || '').includes('ttclip.onefun.cc')) || pages[0];
if (!tab) { console.error(`${PORT} 无 ttclip 页面`); process.exit(2); }
if ((tab.url || '').includes('/login')) { console.error('ttclip 登录失效（#/login）'); process.exit(3); }
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, 60000); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ttFetch = (url, optsJson) => ev(`(async () => {
  try {
    const headers = { 'V': '1.0.2', 'Accept': 'application/json, text/plain, */*' };
    let tok = '';
    try { tok = localStorage.getItem('admin-pro-token') || ''; } catch (e) { return JSON.stringify({ err: 'localStorage-denied: ' + String(e) }); }
    if (tok) headers['Authorization'] = tok;
    const opts = ${optsJson || '{}'};
    opts.headers = Object.assign(headers, opts.headers || {});
    opts.credentials = 'include';
    const r = await fetch(${JSON.stringify(url)}, opts);
    const t = await r.text();
    return JSON.stringify({ http: r.status, body: (() => { try { return JSON.parse(t); } catch (e) { return t.slice(0, 500); } })() });
  } catch (e) { return JSON.stringify({ err: String(e) }); }
})()`);

// ── 登录态 ──
// 2026-11-09 主代理根治（run5 实踩「登录失效 code=TypeError: Failed to fetch」整批误报人工登录）：
// 判定真源=tt5-net.mjs——传输层错误（Failed to fetch/CDP超时/非JSON）退避重试 5 次；仍不通 → exit 2（瞬断≠登录失效）；
// 拿到明确业务 code≠200 才 exit 3（登录失效）。
const j = await retryTransport(async () => JSON.parse(await ttFetch('/v1/user/userInfo?requestType=pc') || '{}'), {
  onRetry: (a, last) => console.error(`  登录探活第${a}/5 次传输失败: ${last?.err || 'CDP超时/空响应'} → 退避重试`),
});
const dec = loginDecision(j);
if (dec.action === 'net') { console.error(`会话探活网络失败（5 次重试仍不通: ${dec.why}）→ exit 2（瞬断≠登录失效，网络恢复后续跑即可）`); process.exit(2); }
if (dec.action === 'login') {
  const al = await ensureTtclipLogin(PORT, (...a) => console.error(...a));
  if (al.ok) {
    const j2 = await retryTransport(async () => JSON.parse(await ttFetch('/v1/user/userInfo?requestType=pc') || '{}'), {});
    const d2 = loginDecision(j2);
    if (d2.action !== 'ok') { console.error(`登录失效 code=${d2.code}（自愈后复探仍失败）`); process.exit(3); }
    console.error(`登录自愈成功（${d2.user}）`);
  } else { console.error(`登录失效 code=${dec.code} 且自愈失败: ${al.why}`); process.exit(3); }
}
console.error(`登录态: ${dec.user}`);

// ── 轮询助手：按任务名取行（2026-11-09 根治：normName=platNorm 平台名规范化；传输错误重试后仍失败必须抛错，禁静默 0 行）──
// 旧行为两坑（run5 网络瞬断实踩）：① 传输错误被吞成 list=[] → rows:0 假 pending/no-succ（同批 dry 13 分钟前还 rows=6）
// ② code≠200 也静默当 0 行。规范化的必要性见 tt-norm.mjs 头注（「 (1)」「=」「【改】」名 0 行假阴性 11 次实踩）。
const normName = platNorm;
const fetchRows = async base0 => {
  const base = normName(base0);   // 查询串与返回行名两侧同口径过 platNorm
  // 0 行兜底查询：去实际 TT_PREFIX 取书名尾段（2026-11-10 泛化：原写死 ^子龙-\d{8}-，自定义前缀 strip 不掉=兜底失效）
  const pfx = normName(PREFIX);
  const tail = base.startsWith(pfx) ? base.slice(pfx.length) : base.replace(/^[^-]+-\d{8}-/, '');
  const q = async name => {
    const j = JSON.parse(await ttFetch(`/v1/clip/clip_video_list?page=1&limit=50&task_name=${encodeURIComponent(name)}&task_type=&status=&start_time=&end_time=&requestType=pc`) || '{}');
    if (isTransport(j)) throw new Error(`列表查询传输异常: ${j.err || 'CDP超时/空响应'}`);   // 2026-11-09 根治：禁静默 0 行
    if (j.body.code !== 200) throw new Error(`列表查询 code=${j.body.code} ${j.body.msg || j.body.message || ''}`);
    return j.body.data?.list || [];
  };
  let list = null; let lastErr = null;
  for (let a = 1; a <= 3; a++) {
    try {
      list = await q(base);
      if (!list.length && tail && tail !== base) list = await q(tail);
      lastErr = null; break;
    } catch (e) { lastErr = e; console.error(`  [列表] 第${a}/3 次查询失败: ${e.message} → 退避重试`); await sleep(1200 * a); }
  }
  if (lastErr) throw lastErr;
  // 2026-11-10：+endsWith 兜「平台在整名前再插账号序号段」形态（须含完整 base=同前缀同书，不串书）
  return list.filter(x => { const n = normName(x.task_name); return n === base || n.startsWith(base + '-') || n.endsWith('-' + base); });
};

// ── 下载健壮化（2026-10-23 作者批准）：单条 try/catch + 重试退避 + 断点续传 + 单条超时；网络抖动不崩整批 ──
// 2026-10-29 作者拍板#3：原子下载+ffprobe 校验实现在 dl-atomic.mjs（可直测）；ffprobe 缺失 → ffprobe_missing 事件降级
import { dlOne } from './dl-atomic.mjs';
import { logx } from './logx.mjs';
const DL_RETRIES = +(process.env.TT_DL_RETRIES || 5);

const results = [];
for (const f of txtFiles) {
  const orig = path.basename(f);                      // 点众-….txt
  // 2026-11-11 根治（海燕机「平台无 SUCC 行」假阴性实锤）：文件名常已自带 PREFIX（客户命名 文海燕-书名.txt），
  //   再拼 PREFIX → 双重前缀 文海燕-文海燕-书名，而平台入库时自动去重+插运行序号存成 文海燕10-书名-解压，
  //   两侧 platNorm 后仍不相等 → 查询 0 行 → 误判生成失败（实际平台全是 SUCC）。前缀已带则不再拼（上传/查询同口径）。
  const stripped = orig.replace(/\.txt$/i, '');       // 去后缀
  // TT_TASKNAMES 档（free 模式）：任务名即完整 stem（主体名-书名-日期-分类），禁再拼 PREFIX（双重前缀→查询 0 行）
  const base = TASKNAMES ? stripped : (stripped.startsWith(PREFIX) ? stripped : `${PREFIX}${stripped}`);
  // 2026-11-09 主代理根治：批清单白名单——清单外 txt（运行中被人塞入/残留）只告警跳过，
  // 不提交不轮询不计入核账（run82 final-dl 曾被清单外文件 no-succ 逼停整批 exit 2）。TT_ONLY 未传=不过滤。
  if (ONLY.size && !ONLY.has(orig)) {
    console.error(`\n── ${orig} ──\n  ⚠️ 清单外 txt 跳过（不在本批 books 清单，需另行处理）`);
    logx('orphan_txt', { txt: orig });
    results.push({ txt: orig, ok: true, stage: 'orphan' });
    continue;
  }
  // 2026-11-10 项7 文件夹即画像（P1）：优先级 文件夹画像 > 文件名 label 段 > 缺省；TT_FOLD_NAME=画像目录名（编排层注入）
  const FOLD = process.env.TT_FOLD_NAME ? parseFolder(process.env.TT_FOLD_NAME) : null;
  if (process.env.TT_FOLD_NAME && !FOLD) console.error(`  [画像] 目录名未命中词表 → 回落文件名 label（画像命名式: 女频-现代-虐爽）`);
  // TASKNAMES 档不解析 label（free 模式的 label 已随 tt-free1 提交落库；任务名非画像命名式，解析无意义）
  const LABELS = TASKNAMES ? {} : (FOLD ? FOLD.labels : parseLabels(orig));               // 未设画像/未命中 → 2026-10-23 老路逐本按文件名（缺省=旧默认）
  console.error(`\n── ${orig} ──`);
  if (!TASKNAMES) console.error(`  label: ${LABELS.deco_music_label} | ${LABELS.back_video_label} | ${LABELS.back_image_label}${FOLD ? `（源: 画像文件夹 ${FOLD.name}）` : ''}`);

  // 载荷构造（FormData 在页面侧组装，文件字节 base64 传入）——TASKNAMES 档无实体文件（free 的 file 已由 tt-free1 提交），只轮询/下载
  const b64 = TASKNAMES ? '' : fs.readFileSync(f).toString('base64');
  const uploadName = TASKNAMES ? orig : (orig.startsWith(PREFIX) ? orig : `${PREFIX}${orig}`);   // 2026-11-11 同上：前缀已带则不再拼（防双重前缀）
  // 2026-11-10 作者令「使用公共素材需要勾选」：bundle 真源 uploadText 必带 `use_public`（勾=ALL / 不勾=GROUP）——
  //   原 9 键契约缺它 → 平台收到缺省=没用公共素材。缺省恒 ALL（作者令口径）；TT_USE_PUBLIC 可逃生覆盖。
  const USE_PUBLIC = process.env.TT_USE_PUBLIC || 'ALL';
  const payloadKeys = ['file', 'task_type', 'deco_num', 'scro_num', 'use_public', ...Object.keys(LABELS)];
  if (DRY) {
    console.error(`  [DRY] 载荷契约键: ${payloadKeys.join(' / ')}`);
    console.error(`  [DRY] 上传文件名: ${uploadName}；task_type=BOTH deco_num=${DECO_COUNT} scro_num=${SCRO_COUNT} use_public=${USE_PUBLIC}（ALL=公共素材勾选）`);
    for (const [k, v] of Object.entries(LABELS)) console.error(`  [DRY] ${k}=${v}`);
    let rows;
    try { rows = await fetchRows(base); }
    catch (e) {
      // 2026-11-09 根治：查询传输异常不再崩进程/不再产出假 0 行 → 记 net_err，本轮跳过（下轮重试）
      console.error(`  [DRY] 列表查询异常（网络瞬断，本轮跳过该书）: ${e.message}`);
      logx('net_err', { txt: orig, phase: 'dry', err: String(e.message || e) });
      results.push({ txt: orig, dry: true, ok: true, stage: 'net' });
      continue;
    }
    console.error(`  [DRY] 列表回查（旧任务）命中 ${rows.length} 行: ${rows.map(r => `${normName(r.task_name)}[${r.status}]`).join(' | ') || '无'}`);
    logx('dry_poll', { txt: orig, rows: rows.length, succ: rows.filter(r => r.status === 'SUCC').length, ing: rows.filter(r => r.status === 'ING').length });
    results.push({ txt: orig, dry: true, ok: true });
    continue;
  }

  // ── TT_DOWNLOAD_ONLY=1：只下载已生成 SUCC 行，绝不 POST 提交 ──
  // 2026-11-09 根治：整段包 try/catch——网络瞬断不再崩进程、也不再伪装成 no_succ 假 0 行；
  // 旧「 (N)→__N 单点容错」已由 platNorm 统一覆盖（见 tt-norm.mjs），此处删除防双口径。
  if (DLONLY) {
    try {
      const rows = await fetchRows(base);   // GET 列表（platNorm 规范化查询；传输异常抛错 → catch 记 net_err）
      const succ = rows.filter(r => r.status === 'SUCC' && (r.download_url || r.output_video_url));
      if (!succ.length) {
        console.error(`  [DL] 无 SUCC 行（命中 ${rows.length} 行: ${rows.map(r => `${normName(r.task_name)}[${r.status}]`).join(' | ') || '无'}）`);
        logx('no_succ', { txt: orig, rows: rows.length, pending: DL_PARTIAL_OK });
        // 增量模式：未生成完=正常 pending（后续轮次再下），不算失败
        results.push({ txt: orig, ok: DL_PARTIAL_OK, stage: DL_PARTIAL_OK ? 'pending' : 'no-succ' });
        continue;
      }
      let dlOk = 0; const dlFail = [];
      for (const r of succ) {
        const url = r.download_url || r.output_video_url;   // GET 直链
        const name = decodeURIComponent(String(url).split('?')[0].split('/').pop());
        const dest = path.join(DL_DIR, name);
        const dr = await dlOne(url, dest);                   // 健壮下载：重试+续传+单条超时+原子落盘，不崩整批
        if (dr.st === 'ok') { console.error(`  [DL] ✅ ${name}`); dlOk++; logx('dl_ok', { txt: orig, file: name }); }
        else if (dr.st === 'skip') { console.error(`  [DL] ⏭ 已下跳过 ${name}`); dlOk++; logx('dl_skip', { txt: orig, file: name }); }
        else { console.error(`  [DL] ❌ ${name} 失败（已重试${DL_RETRIES}次）: ${dr.err || ''}`); dlFail.push(name); logx('dl_fail', { txt: orig, file: name, retries: DL_RETRIES, err: dr.err || '' }); }
      }
      const ok = dlOk === succ.length && dlOk > 0;
      if (dlFail.length) console.error(`  [DL] 失败清单(${dlFail.length}): ${dlFail.join(' | ')}`);
      results.push({ txt: orig, ok, stage: ok ? 'done' : 'download', dlOk, dlFail: dlFail.length });
    } catch (e) {
      // 2026-11-09 根治（run5 实踩：同批 dry 13 分钟前 rows=6，网络瞬断后 DLONLY 全部 rows=0 假 pending、
      // dl_fail×5 空错因、末了「Failed to fetch」被报成登录失效）→ 网络问题按网络问题记账：
      //   增量轮（PARTIAL_OK）= 本轮跳过、下轮重试；收尾核账（不带 PARTIAL_OK）= ok:false → exit 2 如实报缺
      console.error(`  [DL] 查询/下载异常（网络瞬断）: ${e.message || e}`);
      logx('net_err', { txt: orig, phase: 'dl', err: String(e.message || e) });
      results.push({ txt: orig, ok: DL_PARTIAL_OK, stage: 'net' });
    }
    continue;   // 跳过下面的提交/轮询/下载
  }

  // 提交（唯一写点）
  const upExpr = `(async () => {
    try {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('file', new File([bytes], ${JSON.stringify(uploadName)}, { type: 'text/plain' }));
      fd.append('task_type', 'BOTH');
      fd.append('deco_num', ${JSON.stringify(Number(DECO_COUNT) || 0)});
      fd.append('scro_num', ${JSON.stringify(Number(SCRO_COUNT) || 0)});
      fd.append('use_public', ${JSON.stringify(USE_PUBLIC)});   // 2026-11-10 作者令：公共素材必须勾（ALL=勾/GROUP=不勾，bundle uploadText 真源）
      const labels = ${JSON.stringify(LABELS)};
      for (const k in labels) fd.append(k, labels[k]);
      const headers = { 'V': '1.0.2', 'Accept': 'application/json, text/plain, */*' };
      const tok = localStorage.getItem('admin-pro-token') || '';
      if (tok) headers['Authorization'] = tok;
      const r = await fetch('/v1/clip/input_text_upload', { method: 'POST', headers, credentials: 'include', body: fd });
      const t = await r.text();
      return JSON.stringify({ http: r.status, body: (() => { try { return JSON.parse(t); } catch (e) { return t.slice(0, 500); } })() });
    } catch (e) { return JSON.stringify({ err: String(e) }); }
  })()`;
  const upRaw = await ev(upExpr);
  let up = {}; try { up = JSON.parse(upRaw || '{}'); } catch {}
  const ub = up.body || {};
  console.error(`  提交 → http=${up.http} code=${ub.code} total=${ub.data?.total} success=${ub.data?.success_count} fail=${ub.data?.fail_count}`);
  if (ub.code !== 200 || (ub.data && ub.data.fail_count > 0)) { console.error('提交失败'); results.push({ txt: orig, ok: false, stage: 'submit' }); continue; }

  // 轮询等两行 SUCC（最多 30 分钟）
  let rows = [];
  let okRows = false;
  for (let i = 0; i < 180; i++) {
    await sleep(10000);
    try { rows = await fetchRows(base); }
    catch (e) { console.error(`  [轮询] 列表查询异常（网络瞬断，本轮继续等）: ${e.message}`); continue; }   // 2026-11-09 根治：瞬断不崩轮询
    const deco = rows.find(r => r.task_type === 'DECO');
    const scro = rows.find(r => r.task_type === 'SCRO');
    console.error(`  [${i + 1}] DECO=${deco ? deco.status : '-'} SCRO=${scro ? scro.status : '-'}`);
    if (deco && scro && deco.status === 'SUCC' && scro.status === 'SUCC') { okRows = true; break; }
    if ((deco && deco.status === 'FAIL') || (scro && scro.status === 'FAIL')) { console.error('生成失败'); break; }
  }
  if (!okRows) { results.push({ txt: orig, ok: false, stage: 'generate' }); continue; }

  // 下载两行（直链 GET，全部落袋——UI 路只落解压件的漏项在此修齐）
  // 2026-10-29 拍板#3：统一走 dlOne（原子 .part+rename、ffprobe 校验、重试退避），弃旧直写
  let dlOk = 0;
  for (const r of rows.filter(r => r.status === 'SUCC' && (r.download_url || r.output_video_url))) {
    const url = r.download_url || r.output_video_url;
    const name = decodeURIComponent(String(url).split('?')[0].split('/').pop());
    const dest = path.join(DL_DIR, name);
    const dr = await dlOne(url, dest);
    if (dr.st === 'ok' || dr.st === 'skip') { console.error(`  ✅ ${name}`); dlOk++; logx(dr.st === 'skip' ? 'dl_skip' : 'dl_ok', { txt: orig, file: name }); }
    else { console.error(`  下载失败 ${name}（已重试${DL_RETRIES}次）: ${dr.err || ''}`); logx('dl_fail', { txt: orig, file: name, retries: DL_RETRIES, err: dr.err || '' }); }
  }
  const ok = dlOk === 2;
  results.push({ txt: orig, ok, stage: ok ? 'done' : 'download', dlOk });
}

// 原子下载收尾清扫（2026-10-29 拍板#3）：残留 .part 全删（历史崩溃中间态不可信，且防混入 mp4 计数）
if (DL_DIR) { try { for (const f of fs.readdirSync(DL_DIR)) if (f.endsWith('.part')) { fs.unlinkSync(path.join(DL_DIR, f)); console.error(`  [清扫] 残留 .part: ${f}`); } } catch {} }

console.error('\n══ 汇总 ══');
for (const r of results) console.error(`  ${r.ok ? '✅' : '❌'} ${r.txt}${r.stage && r.stage !== 'done' ? ` [${r.stage}]` : ''}`);
const allOk = results.length === txtFiles.length && results.every(r => r.ok);
console.log(JSON.stringify({ runner: 'tt-api5', dry: DRY, ok: allOk, results }));
process.exit(allOk ? 0 : (results.some(r => r.stage === 'generate') ? 6 : 2));
