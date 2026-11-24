// 巨量引擎·添加小说 跑手（第二阶段实战入口，2026-09-28 教学闭环）
// 2026-10-06：默认走 API 直调（upload+save 接口，见下方注释块）；UI=1 走原 UI 方案（保持不变）；DRY=1 冒烟不保存；FALLBACK_UI=0 禁回落
// 用法：node ocean-add.mjs <书名> [起始付费章 标号] [--confirm]   （env 必带 OCEAN_PLATFORM=<平台>）
//   书名 = 第一阶段书名（不带 _日期 后缀）；起始付费章/标号 随命令行第 2/3 位直传（2026-10-06 作者裁决：Gaia 新第一阶段不设标注记录）；缺省仍自动读账本最后一行匹配
//   OCEAN_PLATFORM（2026-10-23 作者令「版权方改为用户书单上的平台名、作者改佚名」）：
//     版权方=书单平台名（白名单 8 平台，缺/非法 exit 1 停问禁猜）；作者=『佚名』写死；名称/简介仍=书名（OCEAN_NAME 只覆盖这两项）
//     网关批跑自动注入（key→中文名映射见 gateway.runL2）；单本手跑：OCEAN_PLATFORM=点众 node ocean-add.mjs …
//   默认全链闭环：填完+传图+自检后直接「保存并退出」并回查（作者裁决 2026-09-28：不再停保存前）
// 前置：有头 Chrome 在 9224（.ocean-profile，登录态长久复用）；被重定向登录页=登录态失效，停下找人过验证
import { platformPage } from './login-window-tab.mjs';
import fs from 'fs';
import { assertOceanScope, assertOceanDetailScope, isOceanLibraryDetail, oceanLibraryDetailUrl } from './ocean-scope-guard.mjs';
import { checkVerifiedSession, probeSessionVersion } from './probe-session-guard.mjs';
import { fileURLToPath as sessionFilePath } from 'node:url';
import { dirname as sessionDir, resolve as sessionResolve } from 'node:path';
const VERIFIED_SESSION = process.env.OCEAN_VERIFIED_SESSION ? JSON.parse(process.env.OCEAN_VERIFIED_SESSION) : null;
if (VERIFIED_SESSION) {
  const checked = await checkVerifiedSession(VERIFIED_SESSION, probeSessionVersion(sessionResolve(sessionDir(sessionFilePath(import.meta.url)), '..')));
  if (!checked.ok) { console.error('已验证巨量会话失效：' + checked.reason + '；未换口/补登/写入'); process.exit(4); }
}

import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { envBFile, oceanPort, isT1, libIdOf, acc, tier } from './account.mjs'; // A/B 双账号 2026-10-16（B 分库 tmp/ocean-env-b.json）；2026-10-21 一类档（端口/分库按档取 + libId 硬校验）；2026-11-10 libIdNb 移出（NB_OK 改显式给定即放行后本文件不再消费旧版库）
import { probeRenderer, hardRestartPort } from './cdp-heal.mjs'; // 2026-11-09 RCA 根治（C·NB 入库 send-timeout:Page.enable 实锤）：开跑前 renderer 僵死自愈（见下方自愈块）

// 2026-10-09 换账号：ebpid/商品库ID 不再硬编码 → 读 runner/tmp/ocean-env.json（ocean-login.mjs 识别产物）；OCEAN_EBPID/OCEAN_LIB 可覆盖
// 2026-10-16 双账号：ACCOUNT=B → 改读 ocean-env-b.json（分库）
// 2026-10-20 修（batch-20261020-0235 17 本 L2 全灭根因）：原 `os.homedir()+'Projects/chrome-auto-memory'` 是 **Mac 目录硬编码**，
//   WSL 侧项目在 ~/chrome-auto-memory（没有 Projects 这一层）→ fs.existsSync 恒 false → _oenv={} → 报「缺 ebpid/商品库ID」exit 1
//   （env 文件其实好好在 WSL 的 runner/tmp/ 里，是代码找错了地方）。改为按本文件位置相对定位，与其余跑手同口径、跨平台通用。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const _envP = path.join(ROOT, 'runner', 'tmp', envBFile());
const _oenv = fs.existsSync(_envP) ? JSON.parse(fs.readFileSync(_envP, 'utf8')) : {};
const OCEAN_LIB_ENV = process.env.OCEAN_LIB || '';
const LIB_ID = OCEAN_LIB_ENV || _oenv.libId;      // 微大-汪自立-智擎版（A侧NB经网关注 OCEAN_LIB=旧版库）
const EBPID = process.env.OCEAN_EBPID || _oenv.ebpid;     // 升级版组织（禁旧版 URL）
if (!LIB_ID || !EBPID) { console.error('缺 ebpid/商品库ID：先跑 node runner/ocean-login.mjs 识别（或 OCEAN_EBPID/OCEAN_LIB 直传）'); process.exit(1); }
// 2026-10-21 一类档：端口按 档位×账号（一类 A=9286 / 一类 B=9287 / 二类 9224·9264 / C=9304）——
//   原 portOf(9224) 只认账号轴，切到一类档会误指到**二类端口**（登着二类账号）→ 书静默进错组织，事后极难清理
const PORT = +(process.env.OCEAN_PORT || oceanPort());
// 2026-10-21 一类档硬校验：env 文件的 libId 必须等于作者给定值（防拿错/过期分库文件后静默写错库）
// 2026-10-29：A侧NB显式 OCEAN_LIB=旧版库时放行（与 WANT_LIB 智擎库不同是预期，禁静默串库=只认表内账号）；2026-10-30 晚 B 接线放开
// ✅ 2026-11-10 A·NB 接入库段（作者令「A侧走入库 智擎版-汪自立-抖小 5282794351658795」）：panel nbIngest 注入
//   OCEAN_LIB=cfg.nbLibId（machine L4_CFG 四件，probe13 实证）≠ libIdNb() 旧版库 871080646526730 →
//   旧 NB_OK（A/B + libIdNb 精确相等）拒之 exit 4「一类库 ID 校验不符」（D 机 A·NB 首跑实锤）。
//   改与 ocean-verify 2026-11-09 同款口径：**OCEAN_LIB 显式给定即放行**（注入源=panel cfg 硬值非猜值；
//   C/客户机 NB 同源）；未显式给定时 WANT_LIB 硬校验照旧（A std 串档仍拦 fail-closed）。原 A/B 旧版库特判成为本条子集。
const WANT_LIB = libIdOf();
const NB_OK = !!OCEAN_LIB_ENV;
if (WANT_LIB && !NB_OK && String(LIB_ID) !== String(WANT_LIB)) {
  console.error(`[ocean-add] 一类库 ID 校验不符：env 文件=${LIB_ID}，真源=${WANT_LIB}（分库文件=${envBFile()}，账号=${acc()} 档=${isT1() ? '一类' : '二类'}）——疑似 env 文件过期或串档，停手问作者`);
  process.exit(4);
}
console.log(`[ocean-add] 账号=${acc()} 档=${isT1() ? '一类' : '二类'} port=${PORT} 分库=${envBFile()} libId=${LIB_ID}${NB_OK ? '(显式指定库/NB)' : ''} ebpid=${EBPID}`);
// ── 2026-10-28 根治（batch-20261028-1529 t07 L2 失败根因）：同端口【整跑】互斥锁 ──
//   根因：网关 l2Slots=2 允许两个 L2 任务并发，而同一 ocean 端口只有**一个页面 tab**——
//   两跑手同刻驱动同一页（一个 API 段 page 内 fetch，一个 UI 段导航+传图）→ 互抢：
//     ① API 段相对路径 fetch 打在对方正在导航/渲染的页面上 → 「列表查询失败」；
//     ② UI 段传图后预览被对方导航冲掉 → 「图片归属异常:[]」（t07 imgs:0 实证；此前
//        2026-10-22 只给 ocean-login 补登加了 per-port 锁，整跑未锁，同型竞态仍在）。
//   修：整个 ocean-add 运行期持有 per-port 文件锁 → 同端口 L2 全串行（跨端口并发不受影响）。
//   锁进程被 SIGKILL（网关 l2Timeout 强杀不走 exit）→ 陈旧锁自清；等锁上限 800s。
// 2026-11-09 RCA 根治（C·NB 入库卡死风暴 batch 级实锤）：旧「mtime>300s 即清锁」会把**活着但慢**的持有者
//   当陈旧锁抢掉 → 多跑手同驱一个 tab 互抢互毁、谁都跑不完 → 全部拖到外层超时杀。改 **PID 存活判据**：
//   只有持有者进程已死才清锁；持有者活着就绝不抢。等锁超时 800s 由「放行硬跑」改 **exit 5 停问**（fail-closed，
//   绝不无锁并发）。锁内 PID 复用防护：/proc/<pid>/cmdline 不含 ocean-add 视同已死。
const LOCK = path.join(ROOT, 'runner', 'tmp', `ocean-add-${PORT}.lock`);
let _locked = false;
const _releaseLock = () => { if (_locked) { try { fs.unlinkSync(LOCK); } catch {} _locked = false; } };
process.on('exit', _releaseLock);
for (const sg of ['SIGTERM', 'SIGINT']) process.on(sg, () => { _releaseLock(); process.exit(143); });
const _lockPid = () => { try { return Number(fs.readFileSync(LOCK, 'utf8').trim()) || 0; } catch { return 0; } };
const _holderAlive = p => {
  if (!p || p === process.pid) return !!p;
  try { process.kill(p, 0); } catch { return false; } // ESRCH=已死
  try { const c = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'); if (c && !c.includes('ocean-add')) return false; } catch {} // PID 复用防护（无 /proc 平台跳过）
  return true;
};
{
  const _t0 = Date.now();
  for (;;) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); _locked = true; break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const _hp = _lockPid();
      if (!_holderAlive(_hp)) { try { fs.unlinkSync(LOCK); } catch {} console.error(`[lock] 清死锁（持有者 pid=${_hp} 已死）port=${PORT}`); continue; } // 持有者已死→清锁重试
      if (Date.now() - _t0 > 800000) {
        console.error(`[lock] 等同端口锁超时(800s, port=${PORT}, 持有者 pid=${_hp} 仍活着)——停问禁无锁并发，exit 5`);
        process.exit(5);
      }
      spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},2000)']); // 同步 sleep 2s
    }
  }
  if (_locked && Date.now() - _t0 > 2000) console.log(`同端口 L2 互斥锁已持有 (port=${PORT}, 等锁 ${((Date.now() - _t0) / 1000).toFixed(0)}s)`);
}
const IMG = path.join(ROOT, 'runner', 'assets', '商品图片.jpeg');
const LOG = path.join(ROOT, 'logs', '宜阅书籍标注记录.md');
const POS = process.argv.slice(2).filter(a => !a.startsWith('--')); // 2026-10-06：--confirm 等标志位不占位置参数
let BOOK = POS[0];
const ARG_START_CH = POS[1], ARG_BIAO = POS[2];
if (!BOOK || (ARG_START_CH && !ARG_BIAO) || (!ARG_START_CH && ARG_BIAO)) { console.error('用法: node ocean-add.mjs <书名> [起始付费章 标号] [--confirm]（env 必带 OCEAN_PLATFORM=点众|宜阅|掌阅|七猫|知乎|番茄|边锋|九州）'); process.exit(1); }

// 标号记录：| 日期 | 书名 | 书籍ID | 总章节 | 起始付费章 | 差值 | 标号 |
// 冒号全/半角归一匹配（2026-09-29 错嫁两夫案：平台半角、口述全角 → 旧 includes 落空）；并对齐记录里的平台书名为准
// 2026-10-01：OCEAN_START_CH+OCEAN_BIAO 同设时跳过查表（测试书/指令制用），缺省仍走记录
// 2026-10-06：命令行第 2/3 位直传起始付费章+标号时同样跳过查表（作者裁决：Gaia 新第一阶段不设标注记录，书籍重复正常不查重）
// 2026-10-04：两个账本都查（先掌阅 Gaia，后宜阅），男女频从掌阅账本自动带出
const LOG_GAIA = path.join(ROOT, 'logs', '掌阅Gaia标注记录.md');
// 掌阅列序：|日期|书名|书籍ID|男女频|分类|总章节|默认付费章|差值|标号|收银台|定价|推广链接ID|小说ID|
const LEDGERS = [
  { file: LOG_GAIA, name: 2, startCh: 7, biao: 9, gender: 4 },
  { file: LOG, name: 2, startCh: 5, biao: 7, gender: null }, // 宜阅：|日期|书名|书籍ID|总章节|起始付费章|差值|标号|
];
let START_CH, BIAO, LEDGER_GENDER = '';
if (process.env.OCEAN_START_CH && process.env.OCEAN_BIAO) {
  START_CH = process.env.OCEAN_START_CH; BIAO = process.env.OCEAN_BIAO;
} else if (ARG_START_CH && ARG_BIAO) {
  if (!/^\d+$/.test(ARG_START_CH) || !/^[12]$/.test(ARG_BIAO)) { console.error('入参非法：起始付费章须正整数、标号须 1 或 2'); process.exit(1); }
  START_CH = ARG_START_CH; BIAO = ARG_BIAO;
} else {
  const NB = BOOK.replace(/:/g, '：');
  let hit = null;
  for (const L of LEDGERS) {
    if (!fs.existsSync(L.file)) continue;
    const rows = fs.readFileSync(L.file, 'utf8').split('\n').filter(l => l.trim().startsWith('|') && !l.includes('---') && l.replace(/:/g, '：').includes(NB));
    if (!rows.length) continue;
    const cols = rows[rows.length - 1].split('|').map(s => s.trim());
    hit = { L, cols };
    break; // 掌阅优先，命中即用
  }
  if (!hit) { console.error('标号记录无此书（掌阅Gaia/宜阅两个账本都没查到）；Gaia 新第一阶段无账本，用直传：node ocean-add.mjs <书名> <起始付费章> <标号>:', BOOK); process.exit(1); }
  BOOK = hit.cols[hit.L.name].replace(/_\d{8}$/, '') || BOOK; // 巨量名称/回查一律用平台书名（去 _日期）
  START_CH = hit.cols[hit.L.startCh]; BIAO = hit.cols[hit.L.biao];
  if (hit.L.gender != null) LEDGER_GENDER = hit.cols[hit.L.gender];
}
const MIN_TIER = BIAO === '1' ? '10' : '30';
// 充值档位（2026-11-10 作者令「超超小」）：OCEAN_PRICE_TIER=超超小 → 单章1/最大10/最小1/推荐4（NB 通道专用）；
//   未传=常规口径不变（单章4/最大50/最小随标号10|30/推荐28）。注入方：panel nbIngest（C·NB+客户机NB）、gateway isANb。
const PRICE_NB = (process.env.OCEAN_PRICE_TIER || '').trim() === '超超小';
const P_CHAPTER = process.env.OCEAN_CHAPTER_PRICE || (PRICE_NB ? '1' : '4');
const P_MAX = process.env.OCEAN_MAX_PRICE || (PRICE_NB ? '10' : '50');
const P_MIN = process.env.OCEAN_MIN_PRICE || (PRICE_NB ? '1' : MIN_TIER);
const P_SUGGEST = process.env.OCEAN_SUGGEST_PRICE || (PRICE_NB ? '4' : '28');
// 男女频开关（2026-10-04 加）：OCEAN_GENDER=男 → 选「男频书」，默认女频（原行为不变）
const GENDER_IN = (process.env.OCEAN_GENDER || LEDGER_GENDER || '').trim();
const GENDER_TXT = GENDER_IN === '男' ? '男频书' : '女频书';
// OCEAN_NAME（作者裁决 2026-09-30 商品库审核）：商品库【名称/简介】两字段不写真书名时用它覆盖，回查也按它匹配
// 2026-10-23 作者令：版权方/作者 从此不再随书名——版权方=书单平台名、作者=『佚名』（见下 PLAT/AUTHOR）
const SHOP = process.env.OCEAN_NAME || BOOK;
// ── 版权方=平台名（书单口径，2026-10-23 作者令）──
//  取值链：OCEAN_PLATFORM（网关按平台 key 注入 / 单本手跑直传）；白名单=书单八平台。
//  缺失或不在名单 → exit 1 停问：版权方是硬口径，宁可停手绝不写书名兜底（防静默写错且不可改行——巨量改行工具只支持改名）。
const PLAT_IN = (process.env.OCEAN_PLATFORM || '').trim();
const PLATS = ['点众', '宜阅', '掌阅', '七猫', '知乎', '番茄', '边锋', '九州', '凤凰网'];
const AUTHOR = '佚名'; // 作者字段固定值（2026-10-23 作者裁决，选项「佚名」）
if (!PLATS.includes(PLAT_IN)) {
  console.error(`缺平台名或非法：OCEAN_PLATFORM=${JSON.stringify(PLAT_IN)}，须∈{${PLATS.join('/')}}（版权方=书单平台名，禁猜禁兜底）；用法：OCEAN_PLATFORM=点众 node ocean-add.mjs <书名> <起付章> <标号>`);
  process.exit(1);
}
const PLAT = PLAT_IN;
console.log(`书=${BOOK} 起始付费章=${START_CH} 标号=${BIAO} 最低档=${P_MIN} 档位=${PRICE_NB ? '超超小' : '常规'} 男女频=${GENDER_TXT} 版权方=${PLAT} 作者=${AUTHOR}${SHOP !== BOOK ? ' 商品库名=' + SHOP : ''}（闭环：含保存）`);

const PREPARED_LIBRARY = process.env.OCEAN_PREPARED_LIBRARY === '1';
const getPage = async (targetId = '') => {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  if (PREPARED_LIBRARY) return pages.find(tab => tab.type === 'page' && (!targetId || tab.id === targetId) && isOceanLibraryDetail(tab.url, EBPID, LIB_ID));
  return platformPage(pages, 'https://business.oceanengine.com', targetId);
};
let page = await getPage();
if (PREPARED_LIBRARY && (!page || !VERIFIED_SESSION)) {
  console.error(`巨量商品库详情页未就绪（组织 ${EBPID}，库 ${LIB_ID}）`);
  process.exit(4);
}
if (!page) { console.error('9224 无页面'); process.exit(1); }
// 2026-11-09 RCA 根治（C·NB 入库卡死实锤：9368 实例 17:38 起跑十几次后目标页 renderer 僵死 → connected 后
//   Page.enable 30s send-timeout exit 2；/json/version、/json/list 毫秒应答全绿，端口探活探不出这种死——cdp-heal 病灶同款）：
//   开跑前（零写入）对**本跑手真正要连的那个 target** 探 Runtime.evaluate '1'，僵 → hardRestartPort 硬重启实例
//   重取 target（登录态在持久 profile 不丢）。重探仍僵 / 远端哑代理（CHROME_AGENT 不自愈）→ 维持旧行为
//   connect→Page.enable 失败 exit 2 呈报，禁无限自愈（防带病反复重启掩盖真因）。
if (!(await probeRenderer(PORT, { target: page, ms: 8000 }))) {
  if (VERIFIED_SESSION) { console.error('验证会话renderer失效，禁止重启换会话'); process.exit(4); }
  console.error('[heal] 目标页 renderer 无响应（Runtime.evaluate 探针超时）→ 硬重启实例自愈');
  const hr = await hardRestartPort(PORT);
  console.error('[heal] ' + hr.msg);
  if (hr.ok) { page = await getPage(); if (!page) { console.error('9224 无页面'); process.exit(1); } }
}
// 2026-11-09 RCA 根治（同批 C·NB 卡死风暴）：connect/裸 send 原本无超时——页面被并发互抢或 ws 握手挂起时
//   永久挂死，只能靠外层超时杀。改：connect 20s / send 30s 超时即拒；ev 沿用 15s race（其 send 迟到拒绝须吞掉，
//   否则 unhandledRejection 误杀）；未捕获异常统一走 fatal（连接/命令超时=exit 2 连接异常，其余=exit 1）。
//   stage() = 进度标记（stderr 打 [stage] <key>，panel nbIngest 流式进度卡按 key 渲染，2026-11-09 入库可视化）。
const stage = k => console.error(`[stage] ${k}`);
const fatal = e => { const m = String((e && e.message) || e); console.error('运行异常:', m); try { ws && ws.close(); } catch {} process.exit(/^(connect|send)-/.test(m) ? 2 : 1); };
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
let ws, id = 0, pending = new Map(), chooser = null, waiters = [];
const connect = url => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('connect-timeout(20s)')), 20000);
  ws = new WebSocket(url); id = 0; pending = new Map(); chooser = null; waiters = [];
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Page.fileChooserOpened') { chooser = m.params; waiters.forEach(f => f()); } };
  ws.onerror = () => { clearTimeout(to); rej(new Error('connect-error(ws)')); };
  ws.onopen = () => { clearTimeout(to); res(); };
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  const to = setTimeout(() => { pending.delete(i); rej(new Error('send-timeout:' + method + '(30s)')); }, 30000);
  pending.set(i, m => { clearTimeout(to); res(m); });
  ws.send(JSON.stringify({ id: i, method, params }));
});
await connect(page.webSocketDebuggerUrl);
stage('connected');
await send('Page.enable');
const ev = async expr => { try { const p = send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); p.catch(() => {}); const r = await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('ev-timeout')), 15000))]); return r.result?.result?.value ?? ('EXC:' + (r.result?.exceptionDetails?.text || '')); } catch (e) { return 'EXC:' + e.message; } };
// 2026-10-28 诊断辅助：列表查询失败时带回当前页面位置（区分「同端口并发互抢导航」与「真掉登录/接口错」）
const locationHint = async () => { try { return String(await ev('location.href')).slice(0, 120); } catch { return '未知'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = async (msg) => { console.error('失败:', msg); try { console.error('状态:', await ev(`JSON.stringify({vals:[...document.querySelectorAll('input,textarea')].slice(0,13).map(e=>e.value),imgs:[...document.querySelectorAll('img')].filter(i=>/dpa-sign/.test(i.src)).length})`)); } catch {} ws.close(); process.exit(1); };
const SET = (idx, v) => ev(`(()=>{const el=[...document.querySelectorAll('input,textarea')][${idx}];if(!el)return 'EXC无控件';const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const d=Object.getOwnPropertyDescriptor(proto,'value');d.set.call(el,${JSON.stringify(v)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return el.value;})()`);
const RADIO = (gi, txt) => ev(`(()=>{const g=[...document.querySelectorAll('.ovui-radio-group')][${gi}];if(!g)return 'EXC无组';const vis=e=>e.getClientRects().length;const c=[...g.querySelectorAll('*')].filter(e=>vis(e)&&e.children.length===0&&e.innerText&&e.innerText.trim()===${JSON.stringify(txt)});if(!c.length)return 'EXC无选项';const el=c[0];['pointerdown','mousedown','pointerup','mouseup','click'].forEach(t=>el.dispatchEvent(new MouseEvent(t,{bubbles:true})));return 'ok';})()`);
const CASC = txt => ev(`(()=>{const vis=e=>e.getClientRects().length;const c=[...document.querySelectorAll('[class*=cascader] *')].filter(e=>vis(e)&&e.children.length===0&&e.innerText&&e.innerText.trim()===${JSON.stringify(txt)});if(!c.length)return 'EXC无选项';const el=c[0];['pointerdown','mousedown','pointerup','mouseup','click'].forEach(t=>el.dispatchEvent(new MouseEvent(t,{bubbles:true})));return 'ok';})()`);
const ATTR = `JSON.stringify([...document.querySelectorAll('img')].filter(i=>/dpa-sign/.test(i.src)).map(i=>{let p=i;for(let d=0;d<10&&p;d++){p=p.parentElement;if(p&&p.innerText&&p.innerText.length<400&&/商品图片|商品组图/.test(p.innerText))return p.innerText.trim().indexOf('商品组图')===0?'组图':'主图';}return '未知';}))`;
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };

// ── API 直调路径（2026-10-06 方案A，默认；抓包固化 runner/tmp/ocean-capture.json）
//   upload POST /nbs/api/bm/dpa/upload?aadvid=  FormData{file} → {code:0,data:cdnUrl}
//   save   POST /api/ebp/macro_asset/platform_dpa/product/save?ebpid=  {platformId,storeType:11,mode:1,dpaProducts,otherFields}
//   回查   POST /api/ebp/macro_asset/platform_dpa/product/list → data.dpaProducts 按名匹配
//   ⚠ productID:""=新增行（非按名 upsert，2026-10-06 实测事故）→ 先预检重名，命中即终止（作者重复纪律，不回落 UI）
//   UI=1 强制旧路（原方案保持不变）；API 技术性失败回落 UI（FALLBACK_UI=0 禁）；DRY=1 冒烟：走到载荷就绪即停不保存
const OTHER_FIELDS = ['profession.categoryType', 'category.firstCategory.name', 'category.firstCategory.id', 'category.subCategory.name', 'category.subCategory.id', 'category.ThirdCategory.name', 'category.ThirdCategory.id', 'name', 'description', 'profession.copyrightOwner', 'profession.charCount', 'profession.novelGender', 'profession.novelAuthor', 'profession.monetizationMode', 'profession.payStartChapter', 'profession.chapterPrice', 'profession.maxPriceLevel', 'profession.minPriceLevel', 'profession.suggestPriceLevel', 'image.url'];
const detailUrl = oceanLibraryDetailUrl(EBPID, LIB_ID);
const apiJson = async expr => { try { return JSON.parse(String(await ev(expr))); } catch { return null; } };
// 2026-10-28 根治（batch-20261028-1630-a jz2fq1a 假失败）：列表接口偶发 null（页面签名/CSRF/瞬时网络）
//   → 旧逻辑直接 throw 回落 UI；UI 保存成功但 SPA 回详情 >5s 又撞「保存后未回库详情」→ 整本假失败
//   （实锤：同批探针库内已有该书 onlineTime=保存窗口内）。列表查询加短重试，减少无谓 UI 回落。
const listQRetry = async (pg, size = 50, filter = '', tries = 3) => {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await apiJson(listQ(pg, size, filter));
    if (last && last.code === 0) return last;
    if (i < tries - 1) await sleep(800);
  }
  return last;
};
// 2026-10-23 修脏名行漏检（batch-20261023-1130 撞名案）：B 一类库曾现名字尾带 \t 的脏行（id 1792726514286861398 实证），
//   此处 `x.name===SHOP` 精确比对不命中 → 预检误报「无重复」放行建行 → 同前缀两行 → cl-run4 撞名停问。改 trim 比对。
const listQ = (pg, size = 50, filter = '') => `(async () => { const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||''; const r=await fetch('/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}',{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:JSON.stringify({platformId:'${LIB_ID}',pageSize:${size},page:${pg},reviewStatus:'0'${filter ? `,productName:${JSON.stringify(filter)}` : ''}})}); const txt=await r.text(); const j=JSON.parse(txt); const prods=(j.data&&j.data.dpaProducts)||[]; const ex=[]; const _re=/"productID"\\s*:\\s*"?(\\d{15,})"?/g; let _m; while((_m=_re.exec(txt))) ex.push(_m[1]); prods.forEach(p=>{ const s=String(p.productID==null?'':p.productID); if (ex.indexOf(s)>=0) { p.productID=s; return; } const hit=ex.find(e=>e.slice(0,12)===s.slice(0,12)); p.productID=hit||s; }); return JSON.stringify({code:j.code,total:(j.data&&j.data.totalCount)||0,hits:prods.filter(x=>String(x.name||'').trim()===${JSON.stringify(String(SHOP).trim())}).map(x=>({id:String(x.productID),cat:(x.category&&x.category.ThirdCategory&&x.category.ThirdCategory.name)||'',status:x.status,ct:(x.createTime??x.create_time??x.createdAt??x.created_at??x.onlineTime??null),ctk:(x.createTime?'createTime':x.create_time?'create_time':x.createdAt?'createdAt':x.created_at?'created_at':x.onlineTime?'onlineTime':'无'),tk:Object.keys(x).filter(k=>/time|date|creat|updat/i.test(k)).map(k=>k+'='+String(x[k]).slice(0,19)).join(';')}))}); })()`;
// 预检/回查共用：productName 过滤走服务端候选集（模糊匹配必含精确同名行），候选超翻页上限才全库兜底（旧逻辑）
const dupCheck = async label => {  const t0 = Date.now();
  let dup = [], pg = 1, done = false;
  for (;;) {
    const q = await listQRetry(pg, 50, SHOP);
    if (!q || q.code !== 0) throw new Error('列表查询失败:' + JSON.stringify(q).slice(0, 160) + `（page=${await locationHint()}）`);
    dup = dup.concat(q.hits || []);
    if (dup.length || pg * 50 >= q.total) { done = true; break; }
    if (++pg > 12) break;
  }
  if (!dup.length && !done) {
    for (let p = 1; p <= 12 && !dup.length; p++) {
      const q = await listQRetry(p);
      if (!q || q.code !== 0) throw new Error('列表查询失败:' + JSON.stringify(q).slice(0, 160) + `（page=${await locationHint()}）`);
      dup = dup.concat(q.hits || []);
      if (p * 50 >= q.total) break;
    }
  }
  console.log(`  ${label} ${Date.now() - t0}ms → ${dup.length ? '命中×' + dup.length : '无重复'}`);
  return dup;
};
// ── 登录态检测（2026-10-09 换账号优化）：被重定向登录页 → 调 ocean-login 补登；安全验证则其 exit 3 原码停下 ──
// 2026-10-22 根治（batch-20261022-1346 A/B 三本 L2 失败，实证三因叠加，非环境玄学）：
//   ① **空白页误判掉登录**：preflight ensure-port 刚拉起的实例页面是 about:blank（host 空）→ 旧判据
//      `!/oceanengine\.com$/` 恒真 → 白跑一次 ocean-login；而它裸跳 /ebp/home 无 ebpid 必被甩回 /version-select，
//      点击「进入」路在无头下不落地 → exit 4（t01 A/B 双侧实证）。正解=先导航本单目标详情页（cookie 有效即直接落地），
//      落地后仍见 /login 才是真掉登录。
//   ② **并发互抢同一页面**：l2Slots=2 时两个任务同时对同一端口 spawn ocean-login，同一 page 互抢 CDP 导航 →
//      必有一个被 120s timeout 杀掉（t02 `ocean-login 退出码 null` 实证）→ 加 per-port 文件锁串行化补登。
//   ③ **补登不带已识别的 EBPID**：ocean-login 只能走脆弱的 version-select 点击路 → 补登时下发 OCEAN_EBPID，
//      直接走其第 4 条直达路 /ebp/home?ebpid=<org>（值来自 env 文件，且与 account.EBPID_T1 双硬校验一致）。
if (!PREPARED_LIBRARY) {
  const onLoginPg = async () => /\/login/.test(String(await ev('location.href')));
  const onOcean = async () => /oceanengine\.com$/.test(String(await ev('location.host')));
  if (!(await onOcean()) && !(await onLoginPg())) {
    console.log('[login-check] 页面不在巨量域（新实例/空白页，非掉登录）→ 先导航目标详情页');
    await send('Page.navigate', { url: detailUrl }); await sleep(4000);
  }
  if (!(await onOcean()) || (await onLoginPg())) {
    if (VERIFIED_SESSION) { console.error('档巨量会话已掉登，禁止借config补登'); process.exit(3); }
    const LOCK = path.join(ROOT, 'runner', 'tmp', `ocean-login-${PORT}.lock`);
    const t0 = Date.now();
    let locked = false; // 只有真正拿到锁才允许 finally 里删（超时放行时锁是别人的，误删会破坏互斥）
    for (;;) { // per-port 串行：拿不到锁就等（陈旧锁 180s 自清，防上一进程崩了留死锁）
      try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); locked = true; break; }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let age = Infinity; try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch {}
        if (age > 180000) { try { fs.unlinkSync(LOCK); } catch {} continue; }
        if (Date.now() - t0 > 180000) { console.error(`等 ocean-login 锁超时(180s, port=${PORT})，放行继续（不删他人锁）`); break; }
        spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},2000)']); // 同步 sleep 2s（spawnSync 阻塞期 ws 消息由内核缓冲不丢）
      }
    }
    try {
      if ((await onOcean()) && !(await onLoginPg())) {
        console.log('[login-check] 等锁期间已被并发任务补登 → 跳过 ocean-login');
      } else {
        console.log('登录态失效 → 调 ocean-login.mjs 补登（带 OCEAN_EBPID 走直达路，per-port 串行）');
        const rl = spawnSync(process.execPath, [fileURLToPath(new URL('./ocean-login.mjs', import.meta.url))], {
          stdio: 'inherit', timeout: 180000,
          env: { ...process.env, ...(EBPID ? { OCEAN_EBPID: String(EBPID) } : {}) },
        });
        if (rl.status !== 0) { console.error('ocean-login 退出码', rl.status, '停下问用户'); ws.close(); process.exit(rl.status || 1); }
      }
    } finally { if (locked) { try { fs.unlinkSync(LOCK); } catch {} } }
  }
}
// 2026-11-09 C·NB 契约行（docs/C账号-NB通道-设计.md §4.3）：stdout 契约 = 单行中文 JSON（panel pickContract 扩键识别）
//   键：书名/商品行ID（大数保真字符串）/商品行名/复用。既有日志不动（本契约靠唯一 JSON 行识别）。
const emitIngest = (productId, reused) => console.log(JSON.stringify({ 书名: BOOK, 商品行ID: String(productId || ''), 商品行名: SHOP, 复用: !!reused }));
if (PREPARED_LIBRARY || process.env.UI !== '1') {
  let saved = false;
  try {
    stage('login');
    if (PREPARED_LIBRARY) {
      await assertOceanDetailScope({ ev }, { ebpid: EBPID, libId: LIB_ID });
      stage('lib-check');
    } else if (VERIFIED_SESSION || process.env.OCEAN_REQUIRE_LIB_ID === '1') {
      await assertOceanScope({ ev, send }, { ebpid: EBPID, libId: LIB_ID, sleep });
      await send('Page.navigate', { url: detailUrl }); await sleep(3000);
    }
    if (!/oceanengine\.com$/.test(String(await ev('location.host')))) { await send('Page.navigate', { url: detailUrl }); await sleep(3000); }
    // 2026-11-09 C·NB 库名硬校验（design §4）：OCEAN_LIB_NAME=期望库名 → 商品库列表页核对 LIB_ID 行含库名，
    //   缺行/不符 → exit 4 停问，绝不写错库（现行 WANT_LIB 闸对 C 不生效，此档补上）
    if (!PREPARED_LIBRARY && process.env.OCEAN_LIB_NAME) {
      stage('lib-check');
      const wantLib = String(process.env.OCEAN_LIB_NAME).trim();
      // 2026-11-10 作者令「改」——lib-check 验证戳复用（NB 定制系统库单一，逐本重走列表页纯开销）：
      //   同 port+libId+期望库名+ebpid 且戳龄 ≤ TTL（缺省 3600s，OCEAN_LIB_STAMP_TTL 覆盖，单位秒）→ 跳过整段导航；
      //   戳缺失/过期/任一键不符 → 照旧全量核（首本恒全量、掉登录/换库/换档案天然失效重验）。
      //   强制全量：OCEAN_LIB_CHECK_FORCE=1。闸不减——戳是「本会话已核过且值一致」的缓存，不是免检位。
      const STAMP_TTL_S = Number(process.env.OCEAN_LIB_STAMP_TTL ?? 3600);
      const STAMP = path.join(ROOT, 'runner', 'tmp', `nb-lib-ok-${PORT}-${LIB_ID}.json`);
      let stamp = null, stampAgeS = -1; // 戳不存在/损坏/时间不可解析 → 保持 null → 全量核（沿「拿不到→保守」口径）
      if (process.env.OCEAN_LIB_CHECK_FORCE !== '1') {
        try {
          const s = JSON.parse(fs.readFileSync(STAMP, 'utf8'));
          const age = Date.now() - (Number(s.at) || 0);
          if (String(s.libId) === String(LIB_ID) && String(s.wantLib) === wantLib
            && String(s.ebpid || '') === String(EBPID || '') && age >= 0 && age <= STAMP_TTL_S * 1000) {
            stamp = s; stampAgeS = Math.round(age / 1000);
          }
        } catch { /* 戳缺失/损坏 → 全量核 */ }
      }
      if (stamp) {
        console.error(`[lib-check] skip(验证戳 ${stampAgeS}s<${STAMP_TTL_S}s)：${LIB_ID} = ${wantLib}`);
      } else {
        await send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/list?ebpid=${EBPID}` });
        await sleep(5000);
        let rowHit = '', rowsAll = [];
        for (let i = 0; i < 12 && !rowHit; i++) {
          const rows = await apiJson(`JSON.stringify([...document.querySelectorAll('tbody tr')].map(r => (r.innerText || '').replace(/\\n/g, '|')).filter(t => t.length > 5))`);
          rowsAll = Array.isArray(rows) ? rows : [];
          rowHit = rowsAll.find(t => new RegExp(`ID[:：]\\s*${LIB_ID}\\b`).test(t)) || '';
          if (!rowHit) await sleep(2000);
        }
        if (!rowHit) { console.error(`[lib-check] 商品库 ID ${LIB_ID} 不在列表页（tbody ${rowsAll.length} 行）——停问禁写，exit 4`); ws.close(); process.exit(4); }
        if (!rowHit.includes(wantLib)) { console.error(`[lib-check] 库 ${LIB_ID} 名不符：期望「${wantLib}」，页面行「${String(rowHit).slice(0, 120)}」——停问禁写错库，exit 4`); ws.close(); process.exit(4); }
        console.error(`[lib-check] ok：${LIB_ID} = ${wantLib}`);
        try { fs.writeFileSync(STAMP, JSON.stringify({ libId: String(LIB_ID), wantLib, ebpid: String(EBPID || ''), at: Date.now() })); }
        catch (e) { console.error(`[lib-check] 验证戳写入失败（不阻断，下本仍全量核）：${e && e.message}`); }
        await send('Page.navigate', { url: detailUrl }); await sleep(4000);
      }
    }
    const tApi = Date.now();
    stage('dup-check');
    const dup = await dupCheck('预检');
    const preIds = dup.map(x => x.id);
    // 2026-10-16 作者令「商品重复也是 12 个小时窗口期」（与番茄 12h 建链同口径）：
    //   同名商品【窗口内创建/上架】→ 判重复 → 拦 exit 2（防同一本书 12h 内建两条商品）；
    //   同名商品【超 12h】→ 放行重新建商品（本案 t2《春风寄与流年》需重开商品）。
    //   ⚠ 判据字段：dpaProducts 行【没有 createTime/createdAt 等创建字段】，据实只有
    //      onlineTime（上架时间）+ offlineTime（未来下线时间，不可用）→ 取 onlineTime 作窗口基准，
    //      日志会打印实际用的字段名（ctk），不冒充「创建时间」。
    //   ⚠ onlineTime 也拿不到时 → 保守按【重复】拦，绝不放行，防误建重复行。
    const DUP_WIN_MS = 12 * 3600e3;
    // toMs 兼容三型：数字 epoch / 纯数字字符串 epoch（实测 onlineTime 就是 "1791872999" 这种，Date.parse 会 NaN→0）
    // / 日期串 "YYYY-MM-DD HH:mm:ss"。>1e12 视作毫秒，否则按秒补零。
    const toMs = v => {
      if (v === null || v === undefined || v === '') return 0;
      const s = String(v).trim();
      if (/^-?\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? n : n * 1000; }
      const p = Date.parse(s.replace(' ', 'T'));
      return isNaN(p) ? 0 : p;
    };
    const _now = Date.now();
    const fresh = dup.filter(x => { const t = toMs(x.ct); return !t || (_now - t) < DUP_WIN_MS; });
    const stale = dup.filter(x => fresh.indexOf(x) === -1);
    // 2026-11-09 C·NB 全窗复用档（design §4）：OCEAN_REUSE_ANY=1 → 精确同名行存在即复用，**不分 12h**
    //   （NB 商品行=书行 1:1，有行即可用，防超 12h 重跑建重复行）；≥2 行按 ct 取最新一行，
    //   时间字段全拿不到且 ≥2 行 → 保守拦 exit 4 停问列候选（沿「拿不到时间→保守拦」口径）。std 档零变化。
    if (process.env.OCEAN_REUSE_ANY === '1') {
      if (dup.length) {
        const timed = dup.filter(x => toMs(x.ct) > 0);
        if (dup.length >= 2 && !timed.length) {
          console.error(`[ingest] 同名「${SHOP}」${dup.length} 行且时间字段全拿不到，无法定最新——保守拦停问列候选: ` + dup.map(x => `${x.id}[${x.ctk}]`).join(' / '));
          ws.close(); process.exit(4);
        }
        const pick = timed.length ? timed.reduce((a, b) => (toMs(b.ct) > toMs(a.ct) ? b : a)) : dup[0];
        stage('reuse');
        console.error(`[ingest] NB 全窗复用：同名「${SHOP}」命中 ${dup.length} 行 → 取最新 ${pick.id}[${pick.ctk}]，不新建`);
        emitIngest(pick.id, true);
        console.log(`完成: ${BOOK}（NB 全窗复用，未新建行）`);
        ws.close(); process.exit(0);
      }
      if (process.env.DRY === '1') {
        emitIngest('', false);
        console.log('DRY 冒烟（NB 档）：库中无同名行——不传图不建行，载荷口径由 std DRY 档验（design §4.4 预期：商品行ID 空、复用=false）');
        ws.close(); process.exit(0);
      }
    } else if (fresh.length) {
      const d = fresh.map(x => { const t = toMs(x.ct); return `${x.id}[${x.ctk}]${t ? `(${((_now - t) / 3600e3).toFixed(1)}h前)` : '(拿不到时间→保守拦)'}`; }).join(',');
      if (process.env.ALLOW_DUP === '1') {
        console.error(`重复提醒（ALLOW_DUP=1 放行）：12h 内同名×${fresh.length}（${d}），继续建行，重复行由作者手删`);
      } else if (process.env.DUP_FAIL === '1') {
        console.error(`重复提醒：库中已有同名「${SHOP}」${fresh.length} 条在 12h 窗口内（${d}），按 12h 窗口重复纪律终止，不回落 UI`);
        ws.close(); process.exit(2);
      } else {
        // 2026-10-26 作者令「重复跳过」：12h 窗口内已有同名行 = 该书已入库 → 视为 L2 已完成，跳过建行 exit 0
        //   （批末 verify 按名回查会命中同一行，L4 照常推进；拿不到时间的保守拦档不变仍拦）。
        //   逃生位：DUP_FAIL=1 恢复旧 exit 2 严格档；ALLOW_DUP=1 仍放行强行建行。
        stage('reuse');
        console.error(`重复跳过：库中已有同名「${SHOP}」${fresh.length} 条在 12h 窗口内（${d}）→ 视为已入库，跳过建行（作者令 2026-10-26）`);
        console.log(`完成: ${BOOK}（重复跳过，未新建行）`);
        ws.close(); process.exit(0);
      }
    } else if (stale.length) {
      const d = stale.map(x => `${x.id}[${x.ctk}](${((_now - toMs(x.ct)) / 3600e3).toFixed(1)}h前)`).join(',');
      console.error(`重复窗口放行：同名「${SHOP}」${stale.length} 条均超 12h（${d}）→ 允许重新建商品（作者令 2026-10-16）`);
    }
    if (PREPARED_LIBRARY && !isOceanLibraryDetail(await ev('location.href'), EBPID, LIB_ID)) throw Error('巨量商品库页面已切换，已停止入库');
    stage('upload');
    const t1 = Date.now();
    const b64 = fs.readFileSync(IMG).toString('base64');
    const up = await apiJson(`(async () => { const bytes=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0)); const f=new FormData(); f.append('file',new File([bytes],'商品图片.jpeg',{type:'image/jpeg'})); const j=await (await fetch('/nbs/api/bm/dpa/upload?aadvid=',{method:'POST',body:f,credentials:'include'})).json(); return JSON.stringify(j); })()`);
    const imgUrl = up && up.code === 0 && typeof up.data === 'string' ? up.data : null;
    if (!imgUrl) throw new Error('上传失败:' + JSON.stringify(up).slice(0, 140));
    console.log(`  上传 ${Date.now() - t1}ms`);
    const nowS = Math.floor(Date.now() / 1000);
    const payload = { platformId: LIB_ID, storeType: 11, mode: 1, dpaProducts: [{ baseField: '', productID: '', category: { firstCategory: { name: '小说', id: '2004' }, subCategory: { name: '都市社会', id: '200404' }, ThirdCategory: { name: '都市生活', id: '20040409' } }, profession: { categoryType: '2', theme: '', copyrightOwner: PLAT, charCount: '1w-10w', novelLength: '', novelGender: GENDER_TXT, novelAuthor: AUTHOR, novelType: '', startPayChapter: '', minPayMoney: '', belongBookstore: '', chapter: '', novelStar: '', microAppLink: '', monetizationMode: '付费', onlineEarning: '', payStartChapter: String(START_CH), adStartChapter: '', chapterPrice: P_CHAPTER, vipType: '', maxPriceLevel: P_MAX, minPriceLevel: String(P_MIN), suggestPriceLevel: P_SUGGEST }, onlineTime: String(nowS), offlineTime: String(nowS + 94694400), name: SHOP, OuterID: '', description: SHOP, status: '1', label: '', image: { url: imgUrl }, images: '', videos: '', titles: '', promoteField: '', landingUrl: { targetUrl: '', targetUrlMobile: '', targetUrlAndroidApp: '', targetUrlIosApp: '', universalLink: '' } }], otherFields: OTHER_FIELDS };
    if (process.env.DRY === '1') { emitIngest('', false); console.log('DRY 冒烟：预检无重名 + 上传 ok（', imgUrl.slice(0, 60), '…）载荷就绪', JSON.stringify(payload).length, 'bytes，跳过保存，累计', Date.now() - tApi, 'ms'); ws.close(); process.stdout.write('', () => process.exit(0)); }
    if (PREPARED_LIBRARY && !isOceanLibraryDetail(await ev('location.href'), EBPID, LIB_ID)) throw Error('巨量商品库页面已切换，未提交商品');
    stage('save');
    const t2 = Date.now();
    const sv = await apiJson(`(async () => { const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||''; const r=await fetch('/api/ebp/macro_asset/platform_dpa/product/save?ebpid=${EBPID}',{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:${JSON.stringify(JSON.stringify(payload))}}); return JSON.stringify(await r.json()); })()`);
    if (!sv || sv.code !== 0) throw new Error('保存失败:' + JSON.stringify(sv).slice(0, 160));
    saved = true;
    console.log(`API保存 ok ${Date.now() - t2}ms`);
    if (!process.env.SKIP_CHECK && process.env.VERIFY !== 'none') {
      stage('verify');
      const t3 = Date.now();
      // 作者令 2026-10-08：保存完等 ~1min 再刷新页面确认入库（列表索引滞后曾致回查假失败）
      console.log('  保存完成，等 60s 再刷新回查…');
      await sleep(60000);
      if (!PREPARED_LIBRARY) await send('Page.navigate', { url: detailUrl });
      await sleep(5000);
      let hit = null;
      for (let i = 0; i < 3 && !hit; i++) {
        const q = await apiJson(listQ(1));
        if (q && q.hits && q.hits.length) hit = preIds.length ? (q.hits.find(x => x.id && !preIds.includes(x.id)) || null) : q.hits[0];
        if (!hit && i < 2) await sleep(10000);
      }
      if (!hit) throw new Error('回查未见新行');
      if (hit.cat !== '都市生活') throw new Error('回查品类异常:' + hit.cat);
      console.log(`API回查 ok: ${hit.id} ${hit.cat} ${Date.now() - t3}ms（总计 ${Date.now() - tApi}ms）`);
      emitIngest(hit.id, false);
    } else { console.log('保存已提交，回查延后（SKIP_CHECK）'); emitIngest('', false); }
    stage('done');
    console.log('完成:', BOOK);
    ws.close(); process.stdout.write('', () => process.exit(0)); // 2026-11-09 排空退（emitIngest 契约行被 exit(0) 截断实锤，同 zh/jz 10-30 口径）
  } catch (e) {
    console.error('API路径失败:', (e && e.message) || e);
    if (saved) { console.error('⚠ 行已保存，仅回查未过——不回落 UI（防重复建行），平台库手查确认'); ws.close(); process.exit(1); }
    if (process.env.DRY === '1') { console.error('DRY 模式：不回落 UI（防真保存），退出'); ws.close(); process.exit(0); }
    if (PREPARED_LIBRARY || process.env.FALLBACK_UI === '0') { ws.close(); process.exit(1); }
    console.error('回落 UI 路径（原方案不变）');
  }
}

const cycleRun = async (cycle) => {
// 进场：添加小说整页；关遮罩
await send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/library/${LIB_ID}/product/new?ebpid=${EBPID}&originPage=2&storeType=11` });
await sleep(4500);
if (!/product\/new/.test(await ev('location.href'))) await fail('未进添加小说页(可能登录态失效)');
for (let i = 0; i < 24; i++) { if (await ev(`!!document.querySelector('.ovui-cascader') && document.querySelectorAll('.ovui-radio-group').length >= 5`) === true) break; await sleep(500); }
await sleep(2500); // SPA 水合 settle，防级联点击触发渲染死循环
await ev(`(()=>{const c=[...document.querySelectorAll('*')].filter(e=>e.children.length===0&&/有奖调研|旧版即将下线|每日重点事项/.test(e.innerText||''));c.forEach(t=>{const x=t.parentElement&&t.parentElement.querySelector('[class*=close],[class*=icon-close]');if(x)x.click();});return c.length;})()`);
await sleep(500);
console.log('进场 ok');
// 重连 ws：导航前建立的旧 ws 收不到 Page.fileChooserOpened（2026-09-28 实测：同页新 ws 即正常）
ws.close();
const tgt2 = await getPage(page.id);
if (!tgt2) throw Error('原巨量商品页已关闭或离开业务域');
await connect(tgt2.webSocketDebuggerUrl);
await send('DOM.enable'); await send('Page.enable');

// 填表（映射口径 2026-09-28 作者版；idx4=版权方、idx5=作者 → 2026-10-23 改 版权方=平台名 / 作者=佚名）
for (const [i, v] of [[1, SHOP], [3, SHOP], [4, PLAT], [5, AUTHOR], [7, START_CH], [9, P_CHAPTER], [10, P_MAX], [11, P_MIN], [12, P_SUGGEST]]) {
  const r = await SET(i, v); if (String(r).startsWith('EXC') || r !== v) await fail(`idx${i} 填值失败:${r}`);
}
if (await RADIO(0, '1w-10w') !== 'ok') await fail('字数单选');
if (await RADIO(1, GENDER_TXT) !== 'ok') await fail(`${GENDER_TXT}单选`);
console.log('填表 ok');
await ev(`(()=>{const c=document.querySelector('.ovui-cascader');const el=c.querySelector('input')||c;['pointerdown','mousedown','pointerup','mouseup','click'].forEach(t=>el.dispatchEvent(new MouseEvent(t,{bubbles:true})));return 'ok';})()`);
await sleep(800);
for (const t of ['小说', '都市社会', '都市生活']) { if (await CASC(t) !== 'ok') await fail('级联:' + t); await sleep(700); }
if (!/都市生活/.test(String(await ev(`[...document.querySelectorAll('input,textarea')][0].value`)))) await fail('品类级联值不对');
console.log('级联 ok');

// 商品图片：真实鼠标点第一个上传框 → 拦截 chooser 塞图
// 临上传前再重连 ws：早建的 ws 有时收不到 Page.fileChooserOpened（2026-09-28 对照实测，新 ws 即正常）
ws.close();
const tgt3 = await getPage(page.id);
if (!tgt3) throw Error('原巨量商品页已关闭或离开业务域');
await connect(tgt3.webSocketDebuggerUrl);
await send('DOM.enable'); await send('Page.enable');
let r2 = null;
await send('Page.setInterceptFileChooserDialog', { enabled: true });
await send('Page.bringToFront'); // 定论2026-09-28：有头窗口失焦/被遮挡会静默阻塞文件选择器，置顶后一次过
for (let attempt = 0; attempt < 3 && !chooser; attempt++) { // 实测节奏：点击间隔 ~10s 才稳（timing 实验：t0 点不收、t+10s 点收）
  r2 = JSON.parse(await ev(`(()=>{const b=[...document.querySelectorAll('.upload-img-button')][0];if(!b)return 'null';b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2});})()`));
  if (!r2) await fail('无上传框');
  await sleep(attempt ? 3000 : 300);
  await clickAt(r2.x, r2.y);
  await Promise.race([new Promise(r => waiters.push(r)), sleep(8000)]);
  if (!chooser) console.log('上传重试', attempt + 1);
}
return !!chooser;
};
let uploaded = false;
for (let cycle = 0; cycle < 3 && !uploaded; cycle++) {
  if (cycle > 0) console.log('上传组件未挂载，整页重装重试 轮', cycle + 1);
  uploaded = await cycleRun(cycle);
}
if (!uploaded) await fail('未弹文件选择器');

console.log('chooser ok');
const fr = await send('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files: [IMG] });
if (fr.error) await fail('塞图:' + fr.error);
await sleep(3500);
await send('Page.setInterceptFileChooserDialog', { enabled: false }); // 解除拦截，防截图挂起
// 2026-10-28 根治：传图预览改轮询判定（原固定 3.5s 单查——预览渲染慢即误炸「图片归属异常:[]」；现最多再等 13.5s）
let attr = JSON.parse(await ev(ATTR));
for (let i = 0; i < 9 && !(attr.length === 1 && attr[0] === '主图'); i++) { await sleep(1500); attr = JSON.parse(await ev(ATTR)); }
if (attr.length !== 1 || attr[0] !== '主图') await fail('图片归属异常:' + JSON.stringify(attr));
console.log('传图 ok');

// 全量自检（作者口径 2026-09-28：跑手以断言自检为准，不拍截图）
const vals = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('input,textarea')].slice(0,13).map(e=>e.value))`));
const radios = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.ovui-radio-group')].slice(0,3).map(g=>{const on=[...g.querySelectorAll('[class*=checked],[class*=active]')].map(x=>x.innerText.trim()).filter(Boolean);return on.join('/');}))`));
const attr2 = JSON.parse(await ev(ATTR));
const expect = { 0: /都市生活/, 1: SHOP, 2: '', 3: SHOP, 4: PLAT, 5: AUTHOR, 6: '', 7: START_CH, 8: '', 9: P_CHAPTER, 10: P_MAX, 11: P_MIN, 12: P_SUGGEST };
for (const [k, v] of Object.entries(expect)) {
  const got = vals[+k];
  if (v instanceof RegExp ? !v.test(got) : got !== v) await fail(`自检idx${k}: 期望${v} 实际${got}`);
}
if (radios[0] !== '1w-10w' || radios[1] !== GENDER_TXT || radios[2] !== '付费') await fail('自检单选:' + radios.join(','));
if (attr2.length !== 1 || attr2[0] !== '主图') await fail('自检图片:' + JSON.stringify(attr2));
console.log('自检全过: 13 输入框 + 3 单选组 + 主图归属');


// 保存并退出 + 回查
const sv = await ev(`(()=>{const vis=e=>e.getClientRects().length;const c=[...document.querySelectorAll('button')].filter(e=>vis(e)&&e.innerText&&e.innerText.trim()==='保存并退出');if(!c.length)return 'EXC未找到';const el=c[c.length-1];['pointerdown','mousedown','pointerup','mouseup','click'].forEach(t=>el.dispatchEvent(new MouseEvent(t,{bubbles:true})));return 'ok';})()`);
if (sv !== 'ok') await fail('保存按钮');
// 2026-10-28 根治假失败：原固定等 5s 断言回详情——SPA 回跳慢即误炸，且此时商品往往已入库
//   （jz2fq1a 实锤：保存窗口 onlineTime 已落、5s 仍在 product/new）。改为：
//   ① 轮询回详情 ≤20s；② 仍未回则列表 API 按名回查，命中=已入库视为成功；两者皆空才 fail。
let onDetail = false;
for (let i = 0; i < 8 && !onDetail; i++) {
  if (i) await sleep(2500);
  onDetail = /library\/.*\/detail/.test(String(await ev('location.href')));
}
if (!onDetail) {
  const q = await listQRetry(1, 50, SHOP).catch(() => null);
  if (q && q.code === 0 && (q.hits || []).length) {
    console.log(`保存后未回详情页，但列表 API 已命中×${q.hits.length} → 视为已入库成功`);
    console.log('完成:', BOOK);
    ws.close(); process.stdout.write('', () => process.exit(0)); // 2026-11-09 排空退（emitIngest 契约行被 exit(0) 截断实锤，同 zh/jz 10-30 口径）
  }
  await fail('保存后未回库详情');
}
const ROWEXPR = `(()=>{const tr=[...document.querySelectorAll('tr')].filter(r=>r.innerText.includes(${JSON.stringify(SHOP)}));return tr.length?tr[0].innerText.replace(/\\n/g,'|'):'EXC无行';})()`;
// SKIP_CHECK=1（作者裁决 2026-09-29）：保存+回详情断言后即退出，入库回查延后由 ocean-verify.mjs 按批统一做，省每本 20-40s 入库等待
// 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md §4）：补吐契约行（原只 log 不 emitIngest → panel pickContract 判失败），
//   并沿排空退防契约行被 exit(0) 截断（同 :403 口径）
if (process.env.SKIP_CHECK) { console.log('保存已提交，回查延后（SKIP_CHECK）'); emitIngest('', false); ws.close(); process.stdout.write('', () => process.exit(0)); }
// 回查（2026-09-28 纠偏：保存后新行入库慢，实测最长 ~2min 才置顶；Enter 搜索不生效）→ 重载库详情读顶行（新行按小说ID降序置顶），6 轮重试间隔 15s；兜底=按名称填词+真点空文本图标搜索按钮
let row = 'EXC待重试';
for (let i = 0; i < 6 && String(row).startsWith('EXC'); i++) {
  await send('Page.navigate', { url: detailUrl });
  await sleep(5000);
  row = await ev(ROWEXPR);
  if (String(row).startsWith('EXC')) await sleep(15000);
}
if (String(row).startsWith('EXC')) {
  await ev(`(()=>{const inp=[...document.querySelectorAll('input')].find(i=>/名称/.test(i.placeholder||''));if(!inp)return 'EXC无搜索框';const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(inp,${JSON.stringify(SHOP)});inp.dispatchEvent(new Event('input',{bubbles:true}));return 'ok';})()`);
  await sleep(500);
  const rc = JSON.parse(await ev(`(()=>{const inp=[...document.querySelectorAll('input')].find(i=>/名称/.test(i.placeholder||''));if(!inp)return 'null';const ir=inp.getBoundingClientRect();const btn=[...document.querySelectorAll('button')].filter(b=>b.getClientRects().length&&!b.innerText.trim()).map(b=>{const r=b.getBoundingClientRect();return {d:Math.abs(r.y-ir.y),x:r.x+r.width/2,y:r.y+r.height/2};}).sort((a,b)=>a.d-b.d)[0];return btn?JSON.stringify(btn):'null';})()`));
  if (rc) { await clickAt(rc.x, rc.y); await sleep(2500); row = await ev(ROWEXPR); }
}
if (String(row).startsWith('EXC')) await fail('搜索后仍无目标行');
if (!/都市生活/.test(row) || !/正常/.test(row)) await fail('目标行分类/状态异常:' + row.slice(0, 120));
console.log('保存成功，目标行:', row.slice(0, 120));
console.log('完成:', BOOK);
ws.close(); process.stdout.write('', () => process.exit(0));
