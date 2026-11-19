#!/usr/bin/env node
// tt5-pre.mjs —— 第五阶段·准备段一键预检（2026-10-31 作者批「优化路径」A案）
// 用法: node runner/tt5-pre.mjs <目标日期> [txt目录=<桌面>/text] [创量端口=9226]
//   目标日期=创量目录原名（如 10.31；2026-10-31 双格式容错在 cl_getids 内置）
// 职责: ①探活 9231/创量端口，DOWN 自动拉起（本机 profile 表内嵌）②cl-keepalive 预检（exit3 自动缺省模式换票复核）
//       ③cl_getids 取当日日期目录ID ④txt 目录体检（空则列非空候选目录只报不猜；尾空格文件名列出）
// 契约: stdout 单行 JSON；进度日志全在 stderr。零平台写入（换票=作者已授权的会话保活动作）
// 退出码: 0 全绿可开跑；2 端口探活/拉起失败；3 创量会话换票后仍失效；4 取ID失败；5 txt目录空（列候选，停问作者）
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readdirSync, existsSync, statSync, mkdirSync, openSync } from 'node:fs';   // 2026-11-12 RCA F3：补 mkdirSync/openSync（chrome 日志真落盘）
import { join, dirname, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { detectDesktop, clProfileDir, ttclipProfileDir } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面/profile 按机解析

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');                            // chrome-auto-memory
const isWin = process.platform === 'win32';
const DESKTOP_DEF = detectDesktop();
const TTCLIP_PORT = process.env.CL_TTCLIP_PORT || '9231';
const [DATE_ARG, TXT_ARG = join(DESKTOP_DEF, 'text'), CL_PORT_ARG = '9226'] = process.argv.slice(2);
if (!DATE_ARG) { console.error('用法: node runner/tt5-pre.mjs <目标日期> [txt目录] [创量端口]'); process.exit(2); }
const CL_PORT = CL_PORT_ARG;
const TXT_DIR = resolve(TXT_ARG);
// win32（客户机分发适配 2026-11-09）：Chrome 走标准安装路径探测；WSL 侧维持 which 探测
const CHROME = process.env.CL_CHROME || (isWin
  ? (['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(p => existsSync(p)) || '')
  : ['google-chrome', 'chromium-browser', 'chromium', 'google-chrome-stable'].find(c => spawnSync('which', [c], { encoding: 'utf8' }).status === 0) || '');
// 本机 profile 表（2026-10-31 实测定稿：WSL 侧；env 可覆盖；win32 缺省落仓库目录）
// 2026-11-11 作者令删多余创量口：客户机 L5 口归一 9225 → profile 随口取 .mobgi-profile；
//   CL_PORT=9226（作者机/执行机缺省档）走原 profile6 分支，逐字节零变化。
const CL_PROFILE = process.env.CL_CL_PROFILE || clProfileDir(CL_PORT);
// 2026-11-11 根治（Chrome 157 起默认强制 http→https 升级）：ttclip.onefun.cc 是纯 http 站（443 不通），
// Chrome 把 http 请求在 NetworkDelegate 阶段改写成 https（实测日志：NotifyBeforeURLRequest: https://ttclip.onefun.cc/），
// 升级后连不上 → 被记 ERR_BLOCKED_BY_CLIENT → 页面落 chrome-error://chromewebdata/ → 读 localStorage 抛
// "Access is denied for this document" → 跑手报「列表查询失败: ERR:…」。版本相关：157 中招、156 不中招。
// 关闭升级 feature 实测有效（关后 #/login 正常、localStorage OK；--unsafely-treat-insecure-origin-as-secure 同效）。
const NO_HTTPS_UPGRADE = '--disable-features=HttpsOnlyMode,HttpsFirstModeV2,HttpsUpgrades,HttpsUpgradesMobile,HttpsFirstMode,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeForVariations,HttpsFirstBalancedMode';
const LAUNCH = {
  [TTCLIP_PORT]: { profile: process.env.CL_TTCLIP_PROFILE || ttclipProfileDir(), url: process.env.CL_TTCLIP_URL || 'http://ttclip.onefun.cc/', extra: ['--window-size=1600,1000', NO_HTTPS_UPGRADE] },
  [CL_PORT]: { profile: CL_PROFILE, url: process.env.CL_CL_URL || 'https://cl.mobgi.com/', extra: [NO_HTTPS_UPGRADE] },
};
const log = (...a) => console.error('[tt5-pre]', ...a);
const up = async port => { try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) }); return r.ok; } catch { return false; } };
const launch = port => {
  const cfg = LAUNCH[port];
  if (!CHROME || !cfg || !existsSync(cfg.profile)) { log(`拉起配置缺失 port=${port} chrome=${CHROME || '无'} profile=${cfg?.profile}`); return false; }
  const out = `${tmpdir()}/opencode/chrome${port}.log`;
  // 2026-11-12 RCA F3：原 stdio:'ignore'+假路径（打印的 out 从不写入）→ 拉起失败零留痕（R1 B4 三机实证文件不存在）。
  //   现 stderr 真落盘（追加）；fd 打不开则回退 'ignore'=旧行为零阻断。
  try { mkdirSync(dirname(out), { recursive: true }); } catch {}
  let errFd = null; try { errFd = openSync(out, 'a'); } catch {}
  const child = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${cfg.profile}`, '--no-first-run', '--no-default-browser-check', ...cfg.extra, cfg.url], { detached: true, stdio: ['ignore', 'ignore', errFd ?? 'ignore'], unref: true });
  child.on('error', e => log(`拉起失败 ${port}: ${e.message}`));   // F3b：spawn 失败原为未处理 error 事件直接崩 pre（与 exit2 语义不符）
  log(`已拉起 ${port} → ${out}`);
  return true;
};
const probe = async port => {
  if (await up(port)) return true;
  if (!LAUNCH[port]) return false;
  if (!launch(port)) return false;
  for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 3000)); if (await up(port)) return true; }
  return false;
};
const run = (file, args, env) => spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', timeout: 180000, env: { ...process.env, ...env } });

// ① 探活 + 拉起（2026-11-10 定稿回退：3口并行取消 → 只探基础口 9231；L5_TT_PORTS 仅作可选覆盖，缺省零变化）
const TT_PORTS = [...new Set(String(process.env.L5_TT_PORTS || TTCLIP_PORT).split(',').map(s => s.trim()).filter(Boolean))];
const ttDetail = [];
let ttOk = true;
for (const p of TT_PORTS) { const up0 = await probe(p); ttDetail.push(`${p}=${up0 ? 'UP' : 'DOWN'}`); if (!up0) ttOk = false; if (!ttOk) break; }
// 2026-11-10 项6 阶段分离：未选上传（L5_SKIP_CL=1）→ 跳过创量探活/保活/取ID——「只生成」只依赖 ttclip，不拉 9226、不碰会话
const SKIP_CL = process.env.L5_SKIP_CL === '1';
const clOk = SKIP_CL ? true : await probe(CL_PORT);
if (!ttOk || !clOk) { log(`探活失败 ttclip(${ttDetail.join(' ')}) cl(${SKIP_CL ? '跳过' : clOk})`); console.log(JSON.stringify({ ok: false, reason: 'PORT_DOWN', ttclip: ttDetail, cl: clOk })); process.exit(2); }

// 2026-11-11 根治「页签只生不灭」批间收尾（xdn 实锤 9231 堆 21 页签/9225 堆 27）：
//   每批开跑把各口陈旧页签收掉（按创建序保留最新 3 个=本批即将用+同伴，总数不低于 2）；只动自动化口，客户浏览器不碰。
const tabGc = async port => {
  try {
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) })).json()).filter(x => x.type === 'page');
    const excess = pages.slice(0, Math.max(0, pages.length - 3));
    for (const p of excess) { try { await fetch(`http://127.0.0.1:${port}/json/close/${p.id}`, { method: 'PUT', signal: AbortSignal.timeout(5000) }); } catch {} }
    if (excess.length) log(`页签收尾 ${port}: 清 ${excess.length} 保留 ${pages.length - excess.length}`);
  } catch { /* 收尾失败不阻断开跑 */ }
};
for (const p of [...TT_PORTS, ...(SKIP_CL ? [] : [CL_PORT])]) await tabGc(p);

let clIds = '';
if (SKIP_CL) {
  log('L5_SKIP_CL=1 → 跳过创量会话预检与日期目录取ID（本批未选上传）');
} else {
  // ② 会话预检（exit3 → 缺省模式换票一次 → 复核）
  const KA = join(HERE, 'cl-keepalive.mjs');
  let ka = run(KA, ['--check'], { CL_PORT });
  if (ka.status === 3) {
    log('会话过期 → 主代理单点缺省模式换票（幂等）');
    const refresh = run(KA, [], { CL_PORT });
    if (refresh.status !== 0) { log(`换票失败 exit=${refresh.status} ${(refresh.stderr || '').slice(-200)}`); console.log(JSON.stringify({ ok: false, reason: 'SESSION_REFRESH_FAIL' })); process.exit(3); }
    ka = run(KA, ['--check'], { CL_PORT });
  }
  if (ka.status !== 0) { log(`keepalive 预检失败 exit=${ka.status} ${(ka.stderr || '').slice(-200)}`); console.log(JSON.stringify({ ok: false, reason: 'SESSION_INVALID' })); process.exit(3); }

  // ③ 取日期目录 ID
  const IDS = join(HERE, 'cl-getids.mjs');   // 2026-11-09 改：tmp/cl_getids 已收编 runner/cl-getids.mjs（tmp/ 不入分发包，客户机断链）
  const gi = run(IDS, [DATE_ARG], { CL_PORT });
  if (gi.status !== 0) {
    log(`取ID失败 exit=${gi.status} ${(gi.stderr || '').trim().slice(-600)}`);
    console.log(JSON.stringify({ ok: false, reason: gi.status === 3 ? 'CL_LOGIN_EXPIRED' : 'GETIDS_FAIL', detail: (gi.stderr || '').trim().slice(-500) }));
    process.exit(gi.status === 3 ? 3 : 4);
  }
  clIds = (gi.stdout || '').trim().split('\n').pop();
}

// ④ txt 目录体检（只报不猜）——2026-11-11 L5 平台免费内容：L5_SKIP_TXT=1 跳过（free 模式无 txt 目录，file 由 tt-free1 生成提交）
const SKIP_TXT = process.env.L5_SKIP_TXT === '1';
let books = 0; const wsNames = []; const candidates = [];
if (SKIP_TXT) {
  log('L5_SKIP_TXT=1 → 跳过 txt 目录体检（平台免费内容模式）');
} else if (existsSync(TXT_DIR) && statSync(TXT_DIR).isDirectory()) {
  for (const f of readdirSync(TXT_DIR)) {
    if (!/\.txt$/i.test(f)) continue;
    books++;
    const stem = f.replace(/\.txt$/i, '');
    if (stem !== stem.trim() || f !== f.trim()) wsNames.push(f); // 主名首尾空白（含扩展名前空格）都算
  }
} else log(`txt目录不存在: ${TXT_DIR}`);
let ok = true; let reason = '';
if (!books && !SKIP_TXT) {
  ok = false; reason = 'TXT_EMPTY';
  const parent = dirname(TXT_DIR);
  if (existsSync(parent)) {
    for (const d of readdirSync(parent)) {
      if (candidates.length >= 6) break;
      const dp = join(parent, d);
      try {
        if (!statSync(dp).isDirectory() || d.startsWith('.')) continue;
        const n = readdirSync(dp).filter(f => /\.txt$/i.test(f)).length;
        if (n > 0) candidates.push({ dir: dp, txt: n });
      } catch {}
    }
  }
  log(`txt目录为空/无txt: ${TXT_DIR}；非空候选: ${JSON.stringify(candidates)}（停问作者，禁自选）`);
}
console.log(JSON.stringify({ ok, ttclip: TTCLIP_PORT, cl: CL_PORT, cl_ids: clIds, date: DATE_ARG, txt_dir: TXT_DIR, books, ws_names: wsNames, ...(reason ? { reason, candidates } : {}) }));
process.exit(ok ? 0 : 5);
