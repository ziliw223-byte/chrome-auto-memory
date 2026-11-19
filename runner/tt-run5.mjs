#!/usr/bin/env node
// 第五阶段·ttclip 视频剪辑自动化（2026-10-11 教学固化；口径见 memories/视频剪辑平台.md）
// 用法: node runner/tt-run5.mjs "<txt文件路径或文件夹>" <解压条数> <滚屏条数>
// 流程: 连 9231 → 确保登录 → 逐个txt: 进上传文本页 → 选任务类型 BOTH → 填参数 → 上传 → 保存
//       → 生成视频列表 → 搜索 → 等待生成成功 → 下载到 TT_DL_DIR（缺省 ~/Desktop/成功文件夹/）
// label口径: 2026-10-23 作者令「优化视频质量」——音乐/背景图参数由 tt-labels.mjs parseLabels(文件名) 逐本解析（含虐爽/明示氛围），未识别段缺省=旧默认；解压切片=通用 仍固定
// 命名: txt 文件前缀=素材名前缀=子龙-YYYYMMDD-（2026-10-21 作者令两改：原「汪自立-」→「子龙+」→ 因平台把 + 转成 _ 定稿「子龙-」）
// 退出码: 0 成功；2 页面/提交异常；3 登录失败；4 字段未识别；5 文件不存在；6 生成失败/超时
// 2026-10-28 作者批「优化两个缺陷」三改：① 提交判定=错误信号优先（错误toast/错误正则命中即失败，成功须 tip=已全部上传；旧逻辑含「已」即成功 →「同名文件已存在」被误判）② 每本提交前后 clip_video_list 行数核对（无增量=假提交，重试3×5s 后判失败；GBK拒收/同名去重两实证）③ 同名预检拦截（平台按文件名去重；未设 TT_RESUB_SUFFIX 即判失败呈报，设值后自动在文件名末加 -<值> 重提，默认关闭）
// 注意: 本阶段完全独立于 1-4 阶段，不串链
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLabels } from './tt-labels.mjs';   // 2026-10-23 作者批：label 从文件名逐本解析（与 tt-api5 共用同一函数）
import { parseFolder } from './tt-fold.mjs';     // 2026-11-10 项7 文件夹即画像（P1）：目录名 → label，词表真源仍=tt-labels
import { platNorm } from './tt-norm.mjs';        // 2026-11-09 主代理根治：平台侧任务名规范化唯一真源（查询/比对同口径）
import { logx } from './logx.mjs';              // 2026-10-29 作者拍板#5：结构化 JSONL 埋点
import { detectDesktop } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面按机解析

const INPUT = process.argv[2];
const DECO_COUNT = process.argv[3] || '1';
const SCRO_COUNT = process.argv[4] || '1';
const RESUB_SUFFIX = (process.env.TT_RESUB_SUFFIX || '').trim(); // 2026-10-28 作者批：默认关闭；设值(如「补」)后同名重提自动在文件名末加 -<值> 绕过平台同名去重

if (!INPUT) { console.error('用法: node runner/tt-run5.mjs "<txt文件路径或文件夹>" <解压条数> <滚屏条数>'); process.exit(1); }

// 收集 txt 文件列表
let txtFiles = [];
if (fs.existsSync(INPUT) && fs.statSync(INPUT).isDirectory()) {
  txtFiles = fs.readdirSync(INPUT)
    .filter(f => /\.txt$/i.test(f))
    .map(f => path.join(INPUT, f))
    .sort();
  if (!txtFiles.length) { console.error(`文件夹内无 .txt 文件: ${INPUT}`); process.exit(5); }
  console.error(`批量模式: ${txtFiles.length} 个 txt 文件`);
} else if (fs.existsSync(INPUT)) {
  txtFiles = [INPUT];
} else {
  console.error(`路径不存在: ${INPUT}`);
  process.exit(5);
}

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
// ── TT_ONLY 本批书单白名单（2026-11-10 定稿②A 补齐：此前只在 tt-api5 下载路实现，提交路是死 env）──
//   半份待提子集 JSON 数组；清单外 txt 不枚举不碰；全被滤掉=无需处理 → exit 0（幂等续跑友好）
if (process.env.TT_ONLY) {
  let only = null;
  try { const a = JSON.parse(process.env.TT_ONLY); if (Array.isArray(a)) only = new Set(a.map(x => path.basename(String(x)))); } catch { only = null; }
  if (only) {
    const before = txtFiles.length;
    txtFiles = txtFiles.filter(f => only.has(path.basename(f)));
    if (before !== txtFiles.length) console.error(`TT_ONLY 白名单过滤: ${txtFiles.length}/${before}（清单外 ${before - txtFiles.length} 个不碰）`);
    if (!txtFiles.length) { console.error('TT_ONLY 白名单内无可处理文件（幂等跳过）'); process.exit(0); }
  } else console.error('TT_ONLY 解析失败 → 按整目录处理（不滤）');
}
for (const f of txtFiles) encodingGate(f);

const CFG = JSON.parse(fs.readFileSync(new URL('./config-tt.json', import.meta.url)));
const PORT = process.env.TT_PORT || String(CFG.port || 9231);
const _d = new Date();
// 2026-10-30 主代理根治「跨日 0 行」：TODAY 缺省仍=当天；跨日续跑旧批时设 TT_PREFIX_DATE=YYYYMMDD 对齐平台侧任务名
const _pd = (process.env.TT_PREFIX_DATE || '').trim().replace(/-/g, '');
const _d2 = _pd ? new Date(+_pd.slice(0, 4), +_pd.slice(4, 6) - 1, +_pd.slice(6, 8)) : _d;
const TODAY = `${_d2.getFullYear()}${String(_d2.getMonth() + 1).padStart(2, '0')}${String(_d2.getDate()).padStart(2, '0')}`; // 前缀日期 YYYYMMDD（本地时区；TT_PREFIX_DATE 可覆盖）
const PREFIX = process.env.TT_PREFIX || `子龙-${TODAY}-`;          // txt 文件前缀：子龙-YYYYMMDD-（2026-10-21 二次修正：原「子龙+」会被平台转成「子龙_」，改用「-」）；2026-11-06 作者拍板「前缀真可改」：TT_PREFIX 可覆盖，缺省零变化
const MATERIAL_PREFIX = process.env.TT_MATERIAL_PREFIX || process.env.TT_PREFIX || `子龙-${TODAY}-`; // 素材（生成视频）名前缀：同上，TT_MATERIAL_PREFIX>TT_PREFIX>缺省
const _WIN_DESKTOP = detectDesktop(); // 2026-10-21：WSL 侧跑手，下载目录直指 Windows 桌面（作者在 Windows 查收）；2026-11-11 按机解析（原写死机器1 桌面）
// 2026-10-28 作者批「目录收敛」：DL_DIR 接受 TT_DL_DIR（与 tt-api5 同口径）；缺省=桌面/待上传素材 不变
const DL_DIR = process.env.TT_DL_DIR ? path.resolve(process.env.TT_DL_DIR) : (fs.existsSync(_WIN_DESKTOP) ? path.join(_WIN_DESKTOP, '待上传素材') : path.join(os.homedir(), 'Desktop', '待上传素材'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── CDP ──
let ws, id = 0; const pend = new Map();
async function connect(port) {
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(x => x.type === 'page');
  let t;
  // 2026-10-30 作者批「优化压缩」：TT_NEW_TAB=1 开独立标签提交（双进程并发提交 _A/_B 各半份互不抢页面；缺省旧行为）
  if (process.env.TT_NEW_TAB === '1') {
    const created = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(CFG.startUrl)}`, { method: 'PUT' })).json();
    t = created;
    console.error(`已开独立标签: ${t.id || t.webSocketDebuggerUrl}`);
  } else {
    t = pages.find(p => (p.url || '').includes('ttclip')) || pages[pages.length - 1];
  }
  if (!t) { console.error(`端口 ${port} 无页面`); process.exit(2); }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
// 2026-10-31 根治：send 无超时 → CDP 响应丢失时 Promise 永挂（10.31 A半 exit13「unsettled top-level await at screenshot」实证）。加 30s 超时兜底（同 cl_getids 口径）。
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, 30000); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
const q = async js => JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${js}); } catch (e) { return JSON.stringify({err:String(e)}); } })()`)));
// ── 落库核对辅助（2026-10-28 作者批）：页面上下文只读 GET clip_video_list，取该 base 的行数组（normName 与 tt-api5 同口径）──
// 2026-11-09 主代理根治：normName 并入 platNorm（平台入库会把 空格/(/=/+/【 转 _、丢 )】——旧实现只剥子龙NN+【X】
// 且【X】多一个尾下划线 → 对「 (1)」「(1)」「=」「【改】」名查询 0 行 → row_check 假阴性「平台未落库」误杀 11 次）
const normName = platNorm;
async function fetchTaskRows(base0) {
  const base = normName(base0);
  // 0 行兜底查询：去实际 TT_PREFIX 取书名尾段再查（2026-11-10 泛化：原 `^子龙-\d{8}-` 写死子龙，
  // 雨洁- 等自定义前缀 strip 不掉 → tail===base → 兜底永不触发 → 平台前缀模糊口径不稳时 0→0 误杀实踩）
  const pfx = normName(PREFIX);
  const tail = base.startsWith(pfx) ? base.slice(pfx.length) : base.replace(/^[^-]+-\d{8}-/, '');
  const q = async name => {
    const url = `/v1/clip/clip_video_list?page=1&limit=50&task_name=${encodeURIComponent(name)}&task_type=&status=&start_time=&end_time=&requestType=pc`;
    const raw = await ev(`(async () => {
    try {
      const h = { "V": "1.0.2", "Accept": "application/json, text/plain, */*" };
      let t = "";
      try { t = localStorage.getItem("admin-pro-token") || ""; } catch (e) { return "ERR:localStorage-denied: " + e.message; }
      if (t) h["Authorization"] = t;
      const r = await fetch(${JSON.stringify(url)}, { headers: h, credentials: "include" });
      return await r.text();
    } catch (e) { return "ERR:" + e.message; }
  })()`);
    if (typeof raw !== 'string' || raw.startsWith('ERR:')) throw new Error('列表查询失败: ' + String(raw).slice(0, 200));
    let j; try { j = JSON.parse(raw); } catch { throw new Error('列表查询非JSON: ' + String(raw).slice(0, 200)); }
    if (j.code !== 200) throw new Error(`列表查询 code=${j.code} ${j.msg || ''}`);
    return j.data?.list || [];
  };
  let list = await q(base);
  if (!list.length && tail && tail !== base) list = await q(tail);   // 兜底查询（行过滤仍按全名精确比对，不会串书）
  // 2026-11-10：+endsWith 兜「平台在整名前再插账号序号段」形态（须含完整 base=同前缀同书，不串书）
  return list.filter(x => { const n = normName(x.task_name); return n === base || n.startsWith(base + '-') || n.endsWith('-' + base); });
}
// 2026-11-09 根治：查询传输异常退避重试 3 次（网络瞬断不得把整次提交判失败）；仍失败才抛给调用方如实报
// 2026-11-11 根治「localStorage 瞬时错杀批」（wyh/xdn 实锤 submit_fail: Access is denied）：
//   页面处于受限文档/加载中时读 localStorage 必炸 → 退避重试不够 → 命中该类错误先重导航回任务页自愈再试
async function fetchTaskRowsRetry(base0, tries = 3) {
  let lastErr = null;
  for (let a = 1; a <= tries; a++) {
    try { return await fetchTaskRows(base0); }
    catch (e) {
      lastErr = e;
      console.error(`  [列表] 第${a}/${tries} 次查询失败: ${e.message} → 退避重试`);
      if (/localStorage|Access is denied/i.test(e.message || '')) {
        try { console.error('  [自愈] 页面受限（localStorage 被拒）→ 重导航任务页后重试'); await nav('http://ttclip.onefun.cc/#/createdVideo/clipVideoList'); } catch {}
      }
      await sleep(1200 * a);
    }
  }
  throw lastErr;
}
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(150); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(120); } };
// ②B（2026-11-10 定稿提速）：轮询就绪助手——典型远快于固定等待，超时上限=原等待值（行为不劣化）
const waitFor = async (fn, capMs, step = 250) => { const t0 = Date.now(); while (Date.now() - t0 < capMs) { if (await fn()) return true; await sleep(step); } return false; };
const nav = async url => { await send('Page.enable'); await send('Page.navigate', { url }); await sleep(4000); };
async function screenshot(label) {
  try {
    const shot = await send('Page.captureScreenshot', { format: 'png', quality: 90 });
    const buf = Buffer.from(shot?.result?.data || '', 'base64');
    if (!buf.length) { console.error(`  📸 截图跳过(${label}): 无图像数据`); return; }
    const dir = path.join(process.cwd(), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, `tt5_${Date.now()}_${label}.png`);
    fs.writeFileSync(fp, buf);
    console.error(`  📸 截图: ${fp}`);
  } catch (e) { console.error(`  📸 截图失败(${label}): ${e.message}`); } // 截图=保底抽查，失败不阻断主流程
}

// ── 登录 ──
async function ensureLogin() {
  await nav(CFG.startUrl);
  await sleep(2000);
  const onLogin = String(await ev('location.href.includes("/login")')) === 'true';
  if (!onLogin) return;
  console.error('登录态失效，自动登录');
  const filled = await ev(`(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const u = document.querySelector('input[placeholder="请输入用户名"]'), p = document.querySelector('input[placeholder="请输入密码"]');
    if (!u || !p) return 0;
    set(u, ${JSON.stringify(CFG.accounts.user)}); set(p, ${JSON.stringify(CFG.accounts.pass)});
    return 1;
  })()`);
  if (!filled) { console.error('登录框未找到'); process.exit(2); }
  const btn = await q(`(() => { const b = document.querySelector('button.login-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
  if (!btn) { console.error('登录按钮未找到'); process.exit(2); }
  await clickAt(btn.x, btn.y);
  for (let i = 0; i < 15; i++) { await sleep(1000); if (String(await ev('location.href.includes("/login")')) !== 'true') break; }
  if (String(await ev('location.href.includes("/login")')) === 'true') { console.error('登录失败，停下问用户'); process.exit(3); }
  console.error('登录成功');
}

// ── 导航到指定子菜单页 ──
async function gotoMenu(menuText, urlFragment) {
  const cur = String(await ev('location.href'));
  if (cur.includes(urlFragment)) return;
  const clicked1 = await ev(`(() => {
    const spans = [...document.querySelectorAll('span, div, li')].filter(el => {
      const t = (el.innerText||'').trim();
      return t === '视频' && el.getBoundingClientRect().width > 0;
    });
    if (!spans.length) return 0;
    spans[spans.length-1].click();
    return 1;
  })()`);
  if (!clicked1) { console.error('「视频」菜单未找到'); process.exit(2); }
  // ②B：固定 1500ms → 轮询子菜单出现（cap 1500）
  let clicked2 = 0;
  for (let t = 0; t < 6 && !clicked2; t++) {
    clicked2 = await ev(`(() => {
      const items = [...document.querySelectorAll('.el-menu-item')].filter(el => {
        const t = (el.innerText||'').trim();
        return t === ${JSON.stringify(menuText)} && el.getBoundingClientRect().width > 0;
      });
      if (!items.length) return 0;
      items[0].click();
      return 1;
    })()`);
    if (!clicked2) await sleep(250);
  }
  if (!clicked2) { console.error(`「${menuText}」菜单未找到`); process.exit(2); }
  // ②B：固定 3000ms → 轮询 URL 落点（cap 3000）
  let now = '';
  for (let t = 0; t < 10 && !now.includes(urlFragment); t++) { now = String(await ev('location.href')); if (!now.includes(urlFragment)) await sleep(300); }
  if (!now.includes(urlFragment)) { console.error(`${menuText}页未打开，当前: ${now}`); process.exit(2); }
}

// ── 进上传文本页 ──
async function gotoUpload() {
  await gotoMenu('上传文本', 'createdTxt');
  const mounted = await q(`(() => ({ hasTaskOpts: !!document.querySelector('.task-opts') }))()`);
  if (!mounted.hasTaskOpts) {
    console.error('组件未挂载，刷新重试');
    await ev('location.reload()');
    await sleep(5000);
    const m2 = await q(`(() => ({ hasTaskOpts: !!document.querySelector('.task-opts') }))()`);
    if (!m2.hasTaskOpts) { console.error('刷新后组件仍未挂载'); process.exit(2); }
  }
  console.error('已进入上传文本页');
}

// ── 参数组挂载等待（2026-11-16 RCA 根因2：页面参数组未挂载的时序竞态 → ERR: no group）──
// 轮询 .opt-group.has-title 中是否存在标题=groupTitle 的组，500ms 一轮，cap 5s；
// 未就绪才走原 `ERR: no group` exit 4 —— 保持「不就绪禁带病提交」语义（不重试填值、不跳过、不提交）
async function waitGroupMounted(groupTitle, capMs = 5000) {
  await waitFor(async () => String(await ev(`(() => {
    const groups = [...document.querySelectorAll('.opt-group.has-title')];
    return groups.some(x => (x.querySelector('.group-hd')?.innerText || '').trim() === ${JSON.stringify(String(groupTitle).trim())});
  })()`)) === 'true', capMs, 500);
}

// ── 选任务类型 BOTH ──
async function selectTaskType() {
  const ok = await ev(`(() => {
    const radios = [...document.querySelectorAll('.el-radio-button')];
    const both = radios.find(r => (r.innerText||'').includes('解压+滚屏'));
    if (!both) return 0;
    both.click();
    return 1;
  })()`);
  if (!ok) { console.error('任务类型「解压+滚屏」未找到'); process.exit(4); }
  // ②B：固定 1500ms → 轮询参数组挂载（cap 1500）
  // 2026-11-16 RCA 同族加固：等待条件由「出现任意 .opt-group.has-title」收紧为「同时出现『解压』与『滚屏』两个组」，cap 1500→5000
  await waitFor(async () => String(await ev(`(() => {
    const titles = [...document.querySelectorAll('.opt-group.has-title')].map(x => (x.querySelector('.group-hd')?.innerText || '').trim());
    return titles.includes('解压') && titles.includes('滚屏');
  })()`)) === 'true', 5000, 500);
  console.error('任务类型 = 解压+滚屏');
}

// ── 2026-11-10 作者令「使用公共素材需要勾选」：进页即确保勾选 ──
// bundle 真源（chunk-28b79ddc）：uploadText 恒带 `use_public = usePublic ? 'ALL' : 'GROUP'`，勾选态在 .task-opts 字段内。
// 幂等：默认已勾=零动作；未勾→点 .el-checkbox__input 后复核；8 次仍不勾=DOM 漂移 → exit 4 停问（禁猜禁带病提交）。
async function ensurePublicMat() {
  let st = 'PENDING';
  for (let t = 0; t < 8 && st !== 'CHECKED'; t++) {
    if (t) await sleep(500);
    st = await ev(`(() => {
      const f = [...document.querySelectorAll('.task-opts .field')].find(x => (x.querySelector('.lb')?.innerText || '').trim() === '使用公共素材');
      if (!f) return 'NO_FIELD';
      const cb = f.querySelector('.el-checkbox');
      if (!cb) return 'NO_CB';
      if (cb.classList.contains('is-checked')) return 'CHECKED';
      const target = f.querySelector('.el-checkbox__input') || f.querySelector('input');
      if (target) target.click();
      return 'CLICKED';
    })()`);
  }
  if (st !== 'CHECKED') { console.error(`使用公共素材勾选确认失败（${st}）——作者令必须勾选，停问禁猜`); process.exit(4); }
  console.error('  使用公共素材 = 勾选 ✓（use_public=ALL）');
}

// ── 级联下拉选择（Vue handleOptionSelect 直接设值，不依赖下拉 DOM）──
async function cascadePick(fieldLabel, groupTitle, levelIdx, optText) {
  await waitGroupMounted(groupTitle);   // 2026-11-16 RCA 根因2：先等参数组挂载，未就绪才走下方 ERR: no group exit 4
  // 等 select 出现（级联逐级展开）
  const needLevel = levelIdx;
  for (let t = 0; t < 15; t++) {
    const has = await ev(`(() => {
      const groups = [...document.querySelectorAll('.opt-group.has-title')];
      const g = groups.find(x => x.querySelector('.group-hd')?.innerText === ${JSON.stringify(groupTitle)});
      if (!g) return 0;
      const f = [...g.querySelectorAll('.field.asset-field')].find(x => x.querySelector('.lb')?.innerText === ${JSON.stringify(fieldLabel)});
      return f ? f.querySelectorAll('.el-select').length : 0;
    })()`);
    if (has > needLevel) break;
    await sleep(500);
  }
  // 调 Vue handleOptionSelect 设值
  const result = await ev(`(() => {
    try {
      const groups = [...document.querySelectorAll('.opt-group.has-title')];
      const g = groups.find(x => x.querySelector('.group-hd')?.innerText === ${JSON.stringify(groupTitle)});
      if (!g) return 'ERR: no group';
      const f = [...g.querySelectorAll('.field.asset-field')].find(x => x.querySelector('.lb')?.innerText === ${JSON.stringify(fieldLabel)});
      if (!f) return 'ERR: no field';
      const sels = [...f.querySelectorAll('.el-select')];
      const sel = sels[${levelIdx}];
      if (!sel) return 'ERR: no sel level ' + ${levelIdx} + ' have ' + sels.length;
      const vue = sel.__vue__;
      if (!vue) return 'ERR: no vue';
      if (!vue.options || !vue.options.length) return 'ERR: no options loaded';
      const target = vue.options.find(o => o.value === ${JSON.stringify(optText)});
      if (!target) return 'ERR: option「' + ${JSON.stringify(optText)} + '」不在候选 ' + vue.options.map(o=>o.value).join(',');
      vue.handleOptionSelect(target, true);
      return 'OK';
    } catch (e) {
      return 'ERR: ' + e.message;
    }
  })()`);
  if (result !== 'OK') { console.error(`级联 ${groupTitle}>${fieldLabel} L${levelIdx}: ${result}`); process.exit(4); }
  // ②B：固定 1200ms → 轮询输入框回显（Vue 设值近同步，通常 1 轮即中；cap 1200）
  let verify = 'EMPTY';
  for (let t = 0; t < 5 && verify !== optText; t++) {
    if (t) await sleep(250);
    verify = await ev(`(() => {
      const groups = [...document.querySelectorAll('.opt-group.has-title')];
      const g = groups.find(x => x.querySelector('.group-hd')?.innerText === ${JSON.stringify(groupTitle)});
      const f = [...g.querySelectorAll('.field.asset-field')].find(x => x.querySelector('.lb')?.innerText === ${JSON.stringify(fieldLabel)});
      const sel = [...f.querySelectorAll('.el-select')][${levelIdx}];
      return sel?.querySelector('input.el-input__inner')?.value || 'EMPTY';
    })()`);
  }
  if (verify !== optText) { console.error(`级联 ${groupTitle}>${fieldLabel} L${levelIdx} 验证失败: 期望「${optText}」实际「${verify}」`); process.exit(4); }
  console.error(`  ${groupTitle}>${fieldLabel} L${levelIdx+1} = ${optText}`);
}

// ── 设置数字输入 ──
async function setNumber(groupTitle, fieldLabel, value) {
  await waitGroupMounted(groupTitle);   // 2026-11-16 RCA 根因2：先等参数组挂载，未就绪才走下方 ERR: no group exit 4
  const ok = await ev(`(() => {
    const groups = [...document.querySelectorAll('.opt-group.has-title')];
    const g = groups.find(x => x.querySelector('.group-hd')?.innerText === ${JSON.stringify(groupTitle)});
    if (!g) return 'ERR: no group';
    const fields = [...g.querySelectorAll('.field')];
    const f = fields.find(x => x.querySelector('.lb')?.innerText === ${JSON.stringify(fieldLabel)});
    if (!f) return 'ERR: no field';
    const input = f.querySelector('.el-input-number input');
    if (!input) return 'ERR: no number input';
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(input, ${JSON.stringify(String(value))});
    input.dispatchEvent(new Event('input', {bubbles:true}));
    input.dispatchEvent(new Event('change', {bubbles:true}));
    return 'OK';
  })()`);
  if (ok !== 'OK') { console.error(`${groupTitle}>${fieldLabel}: ${ok}`); process.exit(4); }
  console.error(`  ${groupTitle}>${fieldLabel} = ${value}`);
}

// ── 上传 txt 文件（读内容→浏览器构造 File→直调 addFiles）──
// platformName 可选（2026-10-28）：TT_RESUB_SUFFIX 加缀重提时指定平台侧文件名；缺省=原文件名加前缀
async function uploadFile(txtPath, platformName) {
  const origName = platformName || path.basename(txtPath);
  const prefixedName = origName.startsWith(PREFIX) ? origName : PREFIX + origName;
  const fileBuf = fs.readFileSync(txtPath);
  const b64 = fileBuf.toString('base64');
  console.error(`  txt: ${prefixedName}${platformName ? '（加缀重提名）' : (origName.startsWith(PREFIX) ? '（已有前缀）' : '（加前缀）')} ${fileBuf.length}B`);

  // 先清空旧上传列表
  await ev(`(() => {
    const btn = document.querySelector('.save-row button');
    let vue = btn?.__vue__;
    while (vue && !vue.clearFiles) vue = vue.$parent;
    if (vue?.clearFiles) vue.clearFiles();
    return 1;
  })()`);
  await sleep(500);

  // 在浏览器内构造 File 并调用 Vue addFiles
  const addResult = await ev(`(() => {
    try {
      const b64 = ${JSON.stringify(b64)};
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'text/plain' });
      const file = new File([blob], ${JSON.stringify(prefixedName)}, { type: 'text/plain' });

      // 找 CreatedTxt 组件
      const btn = document.querySelector('.save-row button');
      let vue = btn?.__vue__;
      while (vue && !vue.addFiles) vue = vue.$parent;
      if (!vue) return 'ERR: no addFiles';
      vue.addFiles([file]);
      return 'OK';
    } catch (e) {
      return 'ERR: ' + e.message;
    }
  })()`);
  if (addResult !== 'OK') { console.error('文件注入失败:', addResult); process.exit(2); }
  await sleep(2000);   // ②B 保留固定值：实测(2026-11-10 冒烟)「按钮启用即走」会抢跑文件上传窗口 → save 停在「上传中…」；此 2s 是文件上传窗口，勿改轮询

  const state = await q(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => (b.innerText||'').includes('保存'));
    const tip = document.querySelector('.save-tip');
    return { saveDisabled: btn?.className?.includes('is-disabled'), tip: tip?.innerText?.trim() || '' };
  })()`);
  console.error(`  文件注入: ${state.saveDisabled ? '保存仍禁用' : '保存已启用'} tip="${state.tip}"`);
  if (state.saveDisabled) { console.error('文件注入后保存按钮仍禁用'); process.exit(2); }
}

// ── 生成视频列表：搜索前缀文件名 → 等处理完成 → 全选下载 ──
async function downloadFromList(searchName) {
  await gotoMenu('生成视频列表', 'clipVideoList');
  console.error('已进入生成视频列表页');
  await sleep(2000);

  // 输入搜索关键词（真实键入触发 Vue 双向绑定）
  const searchOK = await ev(`(() => {
    const input = [...document.querySelectorAll('input')].find(el => el.placeholder === '视频名称 / txt 文件名' && el.getBoundingClientRect().width > 0);
    if (!input) return 'ERR: no search input';
    input.focus();
    return 'OK';
  })()`);
  if (searchOK !== 'OK') { console.error('搜索框未找到'); process.exit(2); }
  await sleep(300);
  await send('Input.insertText', { text: searchName });
  await sleep(500);

  // 点查询
  const queried = await ev(`(() => {
    const btn = [...document.querySelectorAll('button, .el-button')].find(b => (b.innerText||'').trim() === '查询');
    if (!btn) return 0;
    btn.click();
    return 1;
  })()`);
  if (!queried) { console.error('查询按钮未找到'); process.exit(2); }
  await sleep(3000);
  console.error(`已搜索: ${searchName}`);

  // 等待处理完成（轮询状态，无「处理中」即完成）
  const MAX_POLL = 60;
  let allDone = false;
  for (let i = 0; i < MAX_POLL; i++) {
    const status = await q(`(() => {
      const texts = [...document.querySelectorAll('*')].filter(el => el.children.length === 0).map(el => (el.innerText||'').trim());
      const processing = texts.filter(t => t === '处理中').length;
      const ready = texts.filter(t => t === '字幕就绪').length;
      const failed = texts.filter(t => t === '失败').length;
      return { processing, ready, failed, total: processing + ready + failed };
    })()`);
    console.error(`  轮询 ${i+1}: 处理中=${status.processing} 就绪=${status.ready} 失败=${status.failed}`);
    if (status.processing === 0 && status.total > 0) {
      allDone = true;
      if (status.failed > 0) console.error(`  ⚠ 有 ${status.failed} 个失败`);
      break;
    }
    await sleep(5000);
  }
  if (!allDone) { console.error('等待超时，仍有处理中项'); process.exit(2); }
  console.error('全部处理完成');

  // 全选本页（点头部 checkbox input 本体）
  const selected = await ev(`(() => {
    // 方式1：全选本页 label 旁的 checkbox input
    const labels = [...document.querySelectorAll('.el-checkbox__label')];
    const allLabel = labels.find(l => (l.innerText||'').trim() === '全选本页');
    if (allLabel) {
      const chk = allLabel.closest('.el-checkbox')?.querySelector('input[type=checkbox]');
      if (chk) { chk.click(); return 'OK'; }
    }
    // 方式2：表格 header 区第一个 checkbox
    const header = document.querySelector('.el-checkbox');
    if (header) {
      const chk = header.querySelector('input[type=checkbox]');
      if (chk) { chk.click(); return 'OK'; }
    }
    return 'ERR: no checkbox';
  })()`);
  if (selected !== 'OK') { console.error('全选失败:', selected); process.exit(2); }
  await sleep(1500);

  // 验证全选后批量下载按钮可用
  const dlReady = await q(`(() => {
    const btn = [...document.querySelectorAll('button, .el-button')].find(b => (b.innerText||'').trim() === '批量下载');
    return { found: !!btn, disabled: btn?.className?.includes('is-disabled') };
  })()`);
  if (!dlReady.found) { console.error('批量下载按钮未找到'); process.exit(2); }
  if (dlReady.disabled) { console.error('批量下载按钮仍禁用（可能未选中任何项）'); process.exit(2); }

  // 设置下载目录
  fs.mkdirSync(DL_DIR, { recursive: true });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL_DIR });
  console.error(`下载目录: ${DL_DIR}`);

  // 点批量下载
  const dlClicked = await ev(`(() => {
    const btn = [...document.querySelectorAll('button, .el-button')].find(b => (b.innerText||'').trim() === '批量下载');
    if (!btn) return 0;
    btn.click();
    return 1;
  })()`);
  if (!dlClicked) { console.error('批量下载点击失败'); process.exit(2); }
  console.error('批量下载已点击，等待下载完成…');

  // 等待下载完成（轮询目录文件稳定）
  let lastCount = -1;
  for (let i = 0; i < 30; i++) {
    await sleep(3000);
    const files = fs.readdirSync(DL_DIR).filter(f => !f.endsWith('.crdownload') && !f.endsWith('.tmp'));
    if (files.length > 0 && files.length === lastCount) {
      console.error(`下载完成: ${files.length} 个文件`);
      for (const f of files) console.error(`  ${f}`);
      await screenshot('下载完成');
      return files;
    }
    lastCount = files.length;
    console.error(`  下载中… 当前 ${files.length} 个文件`);
  }
  console.error('下载等待超时');
  process.exit(2);
}

// ══════════ 主流程（批量循环）══════════
await connect(PORT);
await ensureLogin();

// 2026-10-23 作者令「每次进去9231都先刷新一次」：刷新页面根治状态残留/版本过旧致「视频」菜单未找到
try {
  await send('Page.enable');
  await send('Page.reload');
  // ②B：固定 6000ms 移除——下方菜单轮询即就绪判据（cap 40×500=20s ≈ 原 6s+15s）
  for (let t = 0; t < 40; t++) {
    try {
      const hasMenu = await ev(`(() => [...document.querySelectorAll('span,div,li')].some(el => (el.innerText||'').trim()==='视频' && el.getBoundingClientRect().width>0))()`);
      if (hasMenu) { console.error('已刷新页面，「视频」菜单就绪'); break; }
    } catch (e) { /* 导航中上下文暂失效，忽略重试 */ }
    await sleep(500);
  }
} catch (e) { console.error('刷新页面异常(继续): ' + (e.message || e)); }

const results = [];
for (let idx = 0; idx < txtFiles.length; idx++) {
  const TXT = txtFiles[idx];
  const origBase = path.basename(TXT);
  const prefixedBase = origBase.startsWith(PREFIX) ? origBase : PREFIX + origBase;
  let targetName = (origBase.startsWith(MATERIAL_PREFIX) ? origBase : MATERIAL_PREFIX + origBase).replace(/\.txt$/i, ''); // 素材名前缀=子龙-YYYYMMDD-（加缀重提时在 try 内改写）
  console.error(`\n══ [${idx + 1}/${txtFiles.length}] ${origBase} → ${prefixedBase} 解压=${DECO_COUNT} 滚屏=${SCRO_COUNT} ══`);

  try {
    // ── 同名预检 + 落库基线（2026-10-28 作者批）──
    let platformBase = origBase;                                  // 平台侧文件名（不含前缀；加缀重提时改写）
    const baseNameOf = nb => { const s = String(nb).replace(/\.txt$/i, ''); return s.startsWith(PREFIX) ? s : PREFIX + s; }; // 平台任务名基准（2026-11-11 根治：文件名常已带 PREFIX，再拼=双重前缀 → 平台入库去重+插序号后查不到 →「无 SUCC 行」假阴性；前缀已带则不再拼）
    let preRows = await fetchTaskRowsRetry(baseNameOf(platformBase));
    if (preRows.length > 0) {
      if (!RESUB_SUFFIX) {
        // 2026-11-09 主代理根治（run82 实踩）：同前缀（同日期=本批）任务已在平台 → 幂等跳过、按已提交入账。
        // 旧逻辑 throw「同名任务已存在」→ 两类误杀：① 在途书提交成功但进程被 40min 超时/停止掐掉、submit_result 未落盘，
        // 续跑重提必撞（妈妈高考实踩）② 该书判失败 + tt-run5 exit 2 → 整批 failed。前缀含日期，跨批不受影响；
        // 确要重提仍走 TT_RESUB_SUFFIX 加缀（下方原路保留）。
        console.error(`  ⏭ 同名任务已存在（${preRows.length} 行，前缀=${PREFIX}）→ 幂等跳过，不重复提交`);
        logx('submit_result', { txt: origBase, ok: true, tip: `同名任务已存在（${preRows.length} 行）→ 幂等跳过` });
        results.push({ file: origBase, status: '已提交' });
        continue;
      }
      platformBase = origBase.replace(/\.txt$/i, `-${RESUB_SUFFIX}.txt`);
      preRows = await fetchTaskRowsRetry(baseNameOf(platformBase));
      console.error(`  ⚠️ 同名任务已存在 → 按 TT_RESUB_SUFFIX 加缀重提: ${baseNameOf(platformBase)}（加缀后 ${preRows.length} 行）`);
      if (preRows.length > 0) throw new Error(`加缀后任务名仍已存在（${preRows.length} 行）：${baseNameOf(platformBase)}`);
    }
    const preCount = preRows.length;
    targetName = normName(baseNameOf(platformBase));   // 2026-11-09 根治：搜索名过 platNorm=平台实际存储名（「 (1)」「=」「【改】」入库已被改写，原样搜 0 行）；PREFIX===MATERIAL_PREFIX 时值不变

    await gotoUpload();
    await selectTaskType();
    await ensurePublicMat();   // 2026-11-10 作者令「使用公共素材需要勾选」：提交前确保 use_public=ALL

    console.error('── 填写解压参数 ──');
    // 2026-11-10 项7 文件夹即画像（P1）：优先级 文件夹画像 > 文件名 label 段 > 缺省；TT_FOLD_NAME=画像目录名（编排层注入）
    const FOLD = process.env.TT_FOLD_NAME ? parseFolder(process.env.TT_FOLD_NAME) : null;
    if (process.env.TT_FOLD_NAME && !FOLD) console.error(`  [画像] 目录名未命中词表 → 回落文件名 label（画像命名式: 女频-现代-虐爽）`);
    const LB = FOLD ? FOLD.labels : parseLabels(origBase);              // 未设画像/未命中 → 2026-10-23 老路逐本按文件名（缺省=旧默认）
    const decoMusic = LB.deco_music_label.split(',');
    const scroMusic = LB.scro_music_label.split(',');
    const backImage = LB.back_image_label.split(',');
    console.error(`  label: 音乐=${LB.deco_music_label} 切片=${LB.back_video_label} 背景图=${LB.back_image_label}（源: ${FOLD ? '画像文件夹 ' + FOLD.name : origBase}）`);
    await setNumber('解压', '解压条数', DECO_COUNT);
    for (let li = 0; li < decoMusic.length; li++) await cascadePick('音乐', '解压', li, decoMusic[li]);   // 3段(虐/虐爽)即无L3
    await cascadePick('解压切片', '解压', 0, LB.back_video_label);

    console.error('── 填写滚屏参数 ──');
    await setNumber('滚屏', '滚屏条数', SCRO_COUNT);
    for (let li = 0; li < scroMusic.length; li++) await cascadePick('音乐', '滚屏', li, scroMusic[li]);
    for (let li = 0; li < backImage.length; li++) await cascadePick('滚屏背景图', '滚屏', li, backImage[li]);

    console.error('── 上传文件 ──');
    await uploadFile(TXT, platformBase !== origBase ? platformBase : undefined);

    console.error('── 提交 ──');
    const saveResult = await ev(`(async () => {
      try {
        const btn = document.querySelector('.save-row button');
        if (!btn) return JSON.stringify({err: 'no save button'});
        if (btn.className.includes('is-disabled')) return JSON.stringify({err: 'save disabled'});
        let vue = btn.__vue__;
        if (!vue) return JSON.stringify({err: 'no vue instance'});
        vue = vue.$parent;
        if (!vue || !vue.saveUpload) return JSON.stringify({err: 'no saveUpload method'});
        await vue.saveUpload();
        // ②B：固定 3000ms → 轮询成功 tip / 消息出现（cap 8000——2026-11-10 冒烟实测冷启保存 >3s，原 3s 必误报「上传中…」；判定红线不变）
        let tip = '';
        for (let i = 0; i < 80; i++) {
          await new Promise(r => setTimeout(r, 100));
          tip = document.querySelector('.save-tip')?.innerText?.trim() || '';
          const m0 = [...document.querySelectorAll('.el-message, .el-notification')].map(m => (m.innerText||'').replace(/\\s+/g,' ').trim()).filter(Boolean);
          if ((tip || '').includes('已全部上传') || m0.length) break;
        }
        const msgs = [...document.querySelectorAll('.el-message, .el-notification')].map(m => (m.innerText||'').replace(/\\s+/g,' ').trim()).filter(Boolean);
        // 2026-10-28 改1：错误级元素单独采集（el-message--error/el-notification--error），与文本正则双保险
        const errs = [...document.querySelectorAll('.el-message--error, .el-notification--error, .el-message--warning')].map(m => (m.innerText||'').replace(/\\s+/g,' ').trim()).filter(Boolean);
        return JSON.stringify({tip, msgs, errs});
      } catch (e) {
        return JSON.stringify({err: String(e)});
      }
    })()`);
    const sr = JSON.parse(saveResult);
    console.error('提交结果:', JSON.stringify(sr));
    if (sr.err) throw new Error('提交失败: ' + sr.err);
    // ── 提交判定（2026-10-28 作者批改1）：错误信号优先——旧逻辑含「已」即成功，「同名文件已存在」等报错 toast 被误判 ──
    const ERR_RE = /失败|错误|不是合法|已存在|重复|不支持|超出|拒|请/;
    const errSignals = [...(sr.errs || []), ...(sr.msgs || [])].filter(m => ERR_RE.test(m));
    let dupTakeover = false;   // 2026-11-11 根治「同名已存在杀批」（wyh 实锤 6 本 submit_fail）：同名拒收+按名查到行=已提交 → 幂等接管续跑
    if (errSignals.length) {
      const dupHit = errSignals.some(m => /已存在|重复/.test(m));
      if (dupHit) {
        const dupRows = await fetchTaskRowsRetry(baseNameOf(platformBase));
        if (dupRows.length > 0) {
          console.error(`  ⚠️ 平台报「同名已存在」但按名查到 ${dupRows.length} 行 → 视为已提交，幂等接管继续（不重复提交）`);
          logx('submit_dup_takeover', { txt: origBase, rows: dupRows.length });
          dupTakeover = true;
        } else {
          await screenshot('提交失败');
          throw new Error('平台报错: 同名文件被占用且查无任务行（需人工改名/清理）: ' + errSignals.join('; '));
        }
      } else {
        await screenshot('提交失败');
        throw new Error('平台报错: ' + errSignals.join('; '));
      }
    }
    if (!dupTakeover) {
    if (!(sr.tip || '').includes('已全部上传')) {
      await screenshot('提交失败');
      throw new Error('提交状态不明（tip=' + JSON.stringify(sr.tip || '') + '）');
    }
    if (sr.msgs?.length) console.error('提示:', sr.msgs.join('; '));
    await screenshot('提交成功');
    logx('submit_result', { txt: origBase, ok: true, tip: sr.tip || '' });

    // ── 落库核对（2026-10-28 作者批改2）：提交后列表行数须有增量，无增量=假提交；3×5s 防异步落库延迟 ──
    let postCount = (await fetchTaskRowsRetry(baseNameOf(platformBase))).length;
    for (let r = 0; r < 7 && postCount <= preCount; r++) {   // ②B：5s×3 固定 → 1.5s×7 轮询（cap 同为 ~15s，典型第2轮即中）
      await sleep(1500);
      postCount = (await fetchTaskRowsRetry(baseNameOf(platformBase))).length;
    }
    console.error(`  落库核对: ${preCount} → ${postCount} 行`);
    logx('row_check', { txt: origBase, pre: preCount, post: postCount, ok: postCount > preCount });
    if (postCount <= preCount) throw new Error(`平台未落库（疑似同名去重/编码拒收）：${baseNameOf(platformBase)} 行数 ${preCount}→${postCount}`);
    }   // ← if (!dupTakeover) 收口（接管路径跳过 tip 判定与落库核对：行早已在库，无增量属预期）

    if (process.env.TT_SUBMIT_ONLY === '1') {
      results.push({file: origBase, status: '已提交'});
      console.error(`✅ [${idx + 1}] ${origBase} 已提交（跳过下载）`);
      continue;
    }

    // ── 生成视频列表 → 等成功 → 下载 ──
    console.error('── 生成视频列表 ──');
    await send('Page.navigate', { url: 'http://ttclip.onefun.cc/#/createdVideo/clipVideoList' });
    await sleep(4000);
    for (let t = 0; t < 10; t++) {
      if (await q(`!!document.querySelectorAll('.vl-card').length`)) break;
      await sleep(1500);
    }

    // 2026-10-28 作者批「目录收敛」：下载目录接受 TT_DL_DIR（与 tt-api5 同口径）；缺省=桌面/成功文件夹 不变
    const downloadDir = process.env.TT_DL_DIR ? path.resolve(process.env.TT_DL_DIR) : (fs.existsSync(_WIN_DESKTOP) ? path.join(_WIN_DESKTOP, '成功文件夹') : path.join(os.homedir(), 'Desktop', '成功文件夹'));
    console.error(`  等待生成: ${targetName}`);

    let videoFound = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      await ev(`(() => {
        const input = [...document.querySelectorAll('input')].find(i => i.placeholder === '视频名称 / txt 文件名');
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(input, ${JSON.stringify(targetName)});
          input.dispatchEvent(new Event('input', {bubbles: true}));
        }
        return 1;
      })()`);
      await sleep(500);
      await ev(`(() => {
        const btn = [...document.querySelectorAll('button')].find(b => (b.innerText||'').trim() === '查询' && b.getBoundingClientRect().width > 0);
        if (btn) btn.click();
        return 1;
      })()`);
      await sleep(3000);

      const found = await ev(`(() => {
        const norm = ${platNorm.toString()};   // 2026-11-10：页内联 norm 改为注入 tt-norm 唯一真源（原副本写死子龙\d+，自定义前缀失配=找不到素材卡）
        const target = norm(${JSON.stringify(targetName)});   // 2026-11-09 根治：两侧同过 platNorm（text_name 原名/task_name 序号段 都能匹配）
        const cards = [...document.querySelectorAll('.vl-card')];
        for (const c of cards) {
          const name = c.querySelector('.meta p')?.innerText?.trim() || '';
          if (norm(name).startsWith(target)) {
            const badge = c.querySelector('.badge')?.innerText?.trim() || '';
            return JSON.stringify({name, badge});
          }
        }
        return null;
      })()`);

      if (found) {
        videoFound = JSON.parse(found);
        console.error(`  [${attempt + 1}] ${videoFound.name} 状态=${videoFound.badge}`);
        if (videoFound.badge === '成功') { console.error('  ✅ 生成成功'); break; }
        if (videoFound.badge === '失败') throw new Error('生成失败');
      } else {
        console.error(`  [${attempt + 1}] 未找到…`);
      }
      await sleep(120000);
    }
    if (!videoFound || videoFound.badge !== '成功') throw new Error('生成超时');

    // 下载
    console.error('── 下载 ──');
    const videoUrl = await ev(`(() => {
      const norm = ${platNorm.toString()};   // 2026-11-10：同上注入唯一真源（原【】→_ 单点容错漏 空格/=/序号 段）
      const target = norm(${JSON.stringify(targetName)});
      const cards = [...document.querySelectorAll('.vl-card')];
      for (const c of cards) {
        const name = c.querySelector('.meta p')?.innerText?.trim() || '';
        if (norm(name).startsWith(target)) {
          const btn = [...c.querySelectorAll('button')].find(b => b.innerText.trim() === '下载');
          let vue = btn?.__vue__;
          while (vue && vue.$options?.name !== 'ClipVideoList') vue = vue.$parent;
          const item = vue?.list?.find(x => norm(x.text_name||x.task_name||'').startsWith(target));
          return item?.output_video_url || 'ERR: no url';
        }
      }
      return 'ERR: not found';
    })()`);
    if (videoUrl.startsWith('ERR')) throw new Error('获取视频URL失败: ' + videoUrl);

    await send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true
    });
    const navResult = await send('Page.navigate', { url: videoUrl });
    if (!navResult.result?.isDownload) throw new Error('下载未触发');

    console.error('  等待下载完成…');
    const dlKey = origBase.replace(/\.txt$/i, ''); // 平台下载文件名会在前缀后插序号（子龙02-…），按原书名片段匹配
    let dlFile = null;
    for (let t = 0; t < 120; t++) {
      await sleep(5000);
      const files = fs.readdirSync(downloadDir).filter(f => f.includes(dlKey) && f.endsWith('.mp4'));
      const downloading = fs.readdirSync(downloadDir).some(f => f.endsWith('.crdownload'));
      if (files.length > 0 && !downloading) {
        dlFile = files[0];
        const size = fs.statSync(path.join(downloadDir, files[0])).size;
        console.error(`  ✅ 下载完成: ${files[0]} (${(size/1024/1024).toFixed(1)}MB)`);
        break;
      }
    }
    if (!dlFile) throw new Error(`下载超时：${downloadDir} 未见含「${dlKey}」的 mp4`);

    await screenshot('下载完成');
    results.push({file: origBase, status: '成功'});
    console.error(`✅ [${idx + 1}] ${origBase} 完成`);

  } catch (e) {
    results.push({file: origBase, status: '失败', error: String(e.message || e)});
    console.error(`❌ [${idx + 1}] ${origBase} 失败: ${e.message || e}`);
    logx('submit_fail', { txt: origBase, error: String(e.message || e) });
  }
}

// ── 汇总 ──
console.error(`\n══ 批量完成 ══`);
// 2026-10-26 作者令「1」：TT_SUBMIT_ONLY=1 分支 status='已提交' 也计入成功（原汇总只认 '成功' → 提交全成却 exit 2）
const isOK = s => s === '成功' || s === '已提交';
for (const r of results) {
  console.error(`  ${isOK(r.status) ? '✅' : '❌'} ${r.file}${r.error ? ' → ' + r.error : ''}`);
}
const okCount = results.filter(r => isOK(r.status)).length;
console.error(`  成功 ${okCount}/${results.length}`);
process.exit(okCount === results.length ? 0 : 2);
