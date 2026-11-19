#!/usr/bin/env node
// 批量跑书网关（V3.1 冻结版）—— 2026-10-11
// 定位：调度面。L1 串行锁 + L2 信号量 + 任务持久化 + 超时熔断 + 子进程治理 + 批末核验幂等。
//   主代理只收最终回包；子代理薄壳无状态（submit-batch → batch-wait ×≤3 → batch/verify）。
// 接口（127.0.0.1:GW_PORT，默认 9100）：
//   GET  /health                      探活+诊断（L1锁/L2信号量/各状态计数/当前批次）
//   POST /task/submit-batch           {batchId, books:[{taskId,bookName,l1?}]} 幂等（同集合200回放/异集合409）
//     l1 = 平台命令规格（V3.2 主代理按平台下发，网关通用执行零平台分支）：
//          {runner:"run.mjs", args:["{book}","--confirm"], env:{KEY:"VAL"}}（缺省=dz-run1.mjs 点众旧档）
//          runner 白名单：runner/ 下 ^[A-Za-z0-9._-]+\.mjs$；args 仅字符串（{book}=书名模板）；env 键 ^[A-Z][A-Z0-9_]{0,40}$
//   GET  /task/batch-wait?batchId=&wait=600   长轮询（15s tick；全settled或wait到期返回）
//   GET  /task/batch-summary?batchId=[&summaryOnly=true|full=1]  快照（强制 batchId 过滤）
//   POST /batch/verify {batchId}      批末 ocean-verify（结果固化回放；假阴性60s只补回查）
//   POST /batch/preflight             [{taskId,bookName,l1?,account?},…] 或 {books:[…]}（两形状都收，2026-10-30 根治 bad-books）派批前端口预检（2026-10-17 作者令）
//     按平台+账号算全链端口（L1 + ocean(L2/verify) + cl(L4)）→ probe 纯只读探活 → DOWN 自动 ensurePort 拉起
//     回包 {checkedAt, allUp, ports[], autoStarted[], failed[]}；allUp=true 才可派批，failed 非空=停问作者
//     只做结构性核验（端口↔账号映射+在线），不做页面级登录态核验；不覆盖聚合池段（池自管自清）
//   POST /ledger/reserve-engines      501 占位（**2026-10-19 引擎号机制整体废弃：号段分配/账本已删，本端点永不再启用**；无调用方）
//   POST /ports/close                 批完即关端口（2026-10-19 作者令）：关全部按需受管口、常驻五口(IDLE_KEEP)豁免；
//                                     有未完结批/子进程在跑 → 409 busy 拒绝。调用方=batch-runner 收尾步（verify 后）
// 端口生命周期（2026-10-19；2026-10-22 起 9240 central 不再受管 → **2026-11-18 作者令重新受管=B 侧常驻（L8 起量素材轮询）**）：按需口=preflight 拉起、批完 /ports/close 关；常驻口(9232/9272/9274 等，见 RESIDENT_A/RESIDENT_B)=
//   启动拉齐 + 60s 巡检保活、永不关（无自动登录平台：知乎/sweety/番茄/central）；旧「空闲 ≥10min 定时关」已废
// 状态机：pending → wait-l1 → running-l1 → [wait-l2] → running-l2 → [running-wxapp] → await-verify → verified → success / failed
//   （wait-l2 = L2 信号量满时的排队态，与 wait-l1 对称；verified 以 success+phase='verified' 落盘；
//     running-wxapp = 2026-10-29 A+NB 旧版微信小程序资产新阶段，L2 入库成功后逐本串行）
//   （timeout 并入 failed，errorMsg=timeout:L1|timeout:L2）
// 固定字段（V3 §0.5 输出层硬编码，底层不可篡改）：engineNo=""、hasEngineExhaust=false
// 回包（B+ 节流）：summary + successEssentials(书名/命名码/FG/推广链接) + errorRecords(非成功条目) + 固定字段
// ENV：GW_PORT=9100 GW_L1_TTL=1200 GW_L1_TIMEOUT=600 GW_L2_TIMEOUT=900 GW_L2_SLOTS=2
//      GW_VERIFY_TIMEOUT=600 GW_BATCH_TIMEOUT=0(仅告警) GW_DRY=1(DZ_NO_SUBMIT+DRY 冒烟，verify 合成过)
// 退出码：0 正常；1 启动/配置异常
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensurePort, closePort, probe } from './ensure-port.mjs';   // 2026-10-19 端口生命周期：preflight 拉起 / batch-runner 收尾 /ports/close 关闭 / 常驻保活 probe
import { accEnv, portsFor, l2OceanPorts, MANAGED_PORTS, MANAGED_A, MANAGED_B, startSpecFor, PLATFORM_PORTS, MANAGED_C, MANAGED_D, HOLDER, D_READY } from './account.mjs'; // 2026-10-16 A/B 双账号路由；startSpecFor=preflight 取 profile；PLATFORM_PORTS=preflight 平台白名单；2026-10-20 三账号：MANAGED_C=机器2 C 段、HOLDER=C 启动闸；2026-10-22 A/B 分机：MANAGED_A/MANAGED_B=各机只管本账号口；2026-10-23 四账号：MANAGED_D+D_READY=D 段（客户机机器4，pkc 侧 A,D 混服）；2026-10-31 P4+P5：l2OceanPorts=L2 分片口表（一类 B 双口 9287/9288）
import { clVariants, normClTag, withNbPrefix, splitChainBooks, booksSha256 } from './nc.mjs'; // +booksSha256：2026-11-03 书单意图锚（与 batch-runner --preflightSha 同口径真源）
import { l1NbTplOf, LIB_NB_A, LIB_NB_B, GOODS_LIB_NB, LIB_MANJU_A, LIB_MANJU_B, GOODS_LIB_MANJU, wxappGhOf } from './account.mjs'; // 2026-10-24 两链拆分：NB 链 L1 充值真源（未接线=null→停问） // 2026-10-24 一书多策略：关键词（常规+橙子|NB+常规+橙子|NB）→ 变体表（L4 每本出 1~3 条策略） // 2026-10-29 wxappGhOf=A+NB 旧版微信小程序平台查表（新阶段；2026-10-30 晚 B 接线，wxappGhOf 第二参=任务账号） // 2026-10-16 A/B 双账号路由；startSpecFor=preflight 取 profile；PLATFORM_PORTS=preflight 平台白名单；2026-10-20 三账号：MANAGED_C=机器2 C 段、HOLDER=C 启动闸；2026-10-22 A/B 分机：MANAGED_A/MANAGED_B=各机只管本账号口；2026-10-23 四账号：MANAGED_D+D_READY=D 段（客户机机器4，pkc 侧 A,D 混服）

// ── 2026-10-20 三账号（作者令「新电脑执行第三个账号」）：本网关服务哪些账号 ──────────────
//   机器1（laptop-3ogtp57b-1）=缺省 GW_ACCOUNTS=A,B（管原 28 口）；机器2（desktop-30evfln）=GW_ACCOUNTS=C（只管 C 段 13 口）。
//   作者令「C 只单独发批」：账号不在本网关服务范围 → submit-batch/preflight 直接 400 拒绝，禁跨机混批。
// ── 2026-10-22 A/B 分机剥离（作者令「新增电脑D，B 全由 WSL 机执行、A 转移到 D 机」）────────
//   阶段一后拓扑：机器1 WSL=GW_ACCOUNTS=B（只管 B 段）、电脑D=GW_ACCOUNTS=A（只管基础段）、机器2=C。
//   改单账号后 managedPorts()/RESIDENT_PORTS/IDLE_KEEP/ROTATE_EXEMPT 全按本网关服务账号取，各机只探/拉/关本账号口。
const GW_ACCOUNTS = (() => {
  const l = (process.env.GW_ACCOUNTS || 'A,B').split(',').map(s => s.trim().toUpperCase()).filter(x => x === 'A' || x === 'B' || x === 'C' || x === 'D'); // 2026-10-23 +D 第四账号（客户机机器4）
  return l.length ? [...new Set(l)] : ['A', 'B'];
})();
const servesAB = () => GW_ACCOUNTS.some(a => a === 'A' || a === 'B');
const servesC = () => GW_ACCOUNTS.includes('C');
const servesD = () => GW_ACCOUNTS.includes('D'); // 2026-10-23 第四账号（并入机器1 pkc 网关，A,D 混服）
const normAcc = a => (a === 'B' || a === 'C' || a === 'D' ? a : 'A');   // 账号归一（缺省 A）
// 档位归一（2026-10-21 作者令「一类/二类」；**缺省=一类**）。接受 一类|二类|1|2|t1|t2
//   ⚠ 缺省一类的护栏不在这里：一类 env/模板未就绪时由 ocean-login/cl-run4 exit 4 停问，
//     **绝不静默回落二类**（回落=书进错组织，事后难清理）
const normTier = t => (/^(二类|2|t2|T2|tier2)$/i.test(String(t ?? '').trim()) ? '2' : '1');
// 2026-10-21 防呆：tier 字段若给了**认不出的标签**（如打成「三类」「二肋」），normTier 会按缺省归一到一类
//   → 书会被静默派进一类巨量组织（进错组织事后难清理）。故提交侧白名单校验，认不出一律 400 停问。
// 2026-10-24 作者令（口径二次改版）：**档位字段下线**——三套策略模板（橙子/常规/NB）均一类主体，
//   恒一类、书单不再写档位；写了 `二类|2|t2` 或认不出的值 → 400 `bad-tier` 停问（写 `一类|1|t1` 等价于缺省，放行）。
const TIER_TOKEN = /^(一类|1|t1|tier1)$/i;
// 2026-10-24 作者令（**二次改版，推翻同日早间 泛测|精测|新书**）：关键词改用变体组合，
//   白名单只认 `常规+橙子`(2 条) / `NB+常规+橙子`(3 条) / `NB`(1 条)，分隔符 `+`、**顺序自动归一**（真源 nc.mjs normClTag）：
//   不写 → 400 `missing-tag` 停问作者（作者令「如果我缺了你就提问我」，禁默认禁猜）；
//   写错（含旧词 泛测/精测/新书/老书）→ 400 `bad-tag`（同 tier 白名单口径，禁静默归一）。
const tagOk = t => { try { normClTag(t); return true; } catch { return false; } };
const normTag = t => { try { return normClTag(t); } catch { return ''; } };
// 档位标签（与 account 组合成锁键/分组键用）：一类=A 走 9286、B 走 9287；二类=9224/9264
const tierName = t => (String(t) === '2' ? '二类' : '一类');
// 受管端口全集（/ports/close 遍历用）：2026-10-22 A/B 分机剥离——A 机网关只管 MANAGED_A、B 机只管 MANAGED_B、C 机 MANAGED_C；
//   多账号共机（GW_ACCOUNTS 含 A,B 同机，历史/回滚场景）才回退旧并集 MANAGED_PORTS。分机后 A/B 各占一机，端口物理隔离互不探。
const managedPorts = () => {
  if (GW_ACCOUNTS.includes('A') && GW_ACCOUNTS.includes('B')) return [...new Set([...MANAGED_PORTS, ...(servesC() ? MANAGED_C : []), ...(servesD() ? MANAGED_D : [])])]; // 历史 A,B 共机=旧并集（⚠️ A,D 混服不得落此分支——MANAGED_PORTS 含 B 段口，pkc 无 B 实例会空探）
  const out = [];
  if (GW_ACCOUNTS.includes('A')) out.push(...MANAGED_A);
  if (GW_ACCOUNTS.includes('B')) out.push(...MANAGED_B);
  if (servesC()) out.push(...MANAGED_C);
  if (servesD()) out.push(...MANAGED_D);
  return [...new Set(out)];
};
// 机器2 启动闸（2026-10-20 三账号纪律「禁猜值」）：本网关服务 C 但 C 档主体名未回填 → 拒绝启动
if (servesC() && !HOLDER.C) { console.error('[gateway] C 档资料未回填（account.mjs HOLDER.C 主体名为空）→ 停问作者，拒绝启动（2026-10-20 三账号纪律）'); process.exit(1); }
// D 就绪闸（2026-10-23 第四账号同纪律「禁猜值」）：⚠️ 与 C 的硬启动闸**不同**——D 并入的是 A,D 混服网关（pkc），
//   硬退会连坐杀掉 A 存量服务 → 改为「启动警告 + submit/preflight 提交时 400 硬拒 D 任务」，A 零回归、D 禁产出。
//   判据真源=account.mjs D_READY（回填齐各项参数后同一次改码翻 true，避免多处分叉）。
if (servesD() && !D_READY) console.warn('[gateway] ⚠️ D 档资料未回填（account.mjs D_READY=false）——D 任务将被 400 拒绝，A/B/C 存量不受影响');

const RUNNER = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(RUNNER);
const TMP = process.env.GW_TMP || path.join(RUNNER, 'tmp'); // 2026-11-03 RCA 冒烟隔离：临时实例（临时端口+GW_DRY=1）用 GW_TMP 指到独立 tmp，防其 recover()/schedule()/sweepLock() 碰生产批次文件；不设=逐字节旧行为
const LOCKDIR = path.join(TMP, 'gw-locks');
const L1_LOCK = path.join(LOCKDIR, 'l1.lock');
const LOGDIR = path.join(ROOT, 'logs');

const CFG = {
  port: +(process.env.GW_PORT || 9100),
  l1Ttl: +(process.env.GW_L1_TTL || 1200),
  l1Timeout: +(process.env.GW_L1_TIMEOUT || 600),
  l2Timeout: +(process.env.GW_L2_TIMEOUT || 900),
  l2Slots: +(process.env.GW_L2_SLOTS || 4), // 2026-10-31 P4 作者令：2→4（配合 P5 一类 B 双口 9287/9288 分片≈每口 2 并行，与原同口 2 实证档持平；API 主路页内 fetch 无导航互踩面不变）
  verifyTimeout: +(process.env.GW_VERIFY_TIMEOUT || 600),
  l4Timeout: +(process.env.GW_L4_TIMEOUT || 1800),
  l4NoSave: process.env.GW_L4_NO_SAVE === '1',
  batchTimeout: +(process.env.GW_BATCH_TIMEOUT || 0),
  maxWait: +(process.env.GW_MAX_WAIT || 1800), // 2026-10-22 提速刀⑤：单轮长轮询上限 600→1800（GW_MAX_WAIT 可调）——batch-wait 单轮拉长省模型唤醒轮次
  tickMs: 15000,
  sweepDays: +(process.env.GW_SWEEP_DAYS || 30),
  dry: process.env.GW_DRY === '1',
  bind: process.env.GW_BIND || '127.0.0.1', // 2026-10-19 跨平台：缺省仍只听本机；Windows 迁移时设 Tailscale 网卡地址或 0.0.0.0
  token: process.env.GW_TOKEN || '',        // 非空=全接口要求 Authorization: Bearer <token>；绑非回环地址时必须设
};
const STARTED_AT = new Date().toISOString();

// ───────────────────────── 并发调度（V3.3 锁组：按 Chrome 实例分组 + 全局硬上限） ─────────────────────────
// 实测口径（2026-10-13）：每平台一个常驻 Chrome，同 Chrome 必须互斥；
//   宜阅(run.mjs) 与 掌阅(gaia-run1) 共用 9223 → 同锁组 zhangyue 互斥，绝不可并行。
//   七猫 maxSlot 曾误配 2 → 两任务抢 9230 同一浏览器致「下拉未渲染」，已改 1。
// 2026-10-23 作者令「放开」——六平台跑手接入 node 直跑通道（缓存 token/cookie 纯 HTTP 免浏览器）后分档上调：
//   jz=4（纯 API 恒无浏览器）／zh·zhangyue〔宜阅+Gaia〕·sw=2（node 主路；回落页内也只是 fetch 不动 DOM，
//   各跑手开自己的小标签）／dz·qm·fq 保持 1（每本仍有页面导航/DOM 段：dz verifyOwner 导航建链页读隐藏位、
//   qm apiInit 导航捕鉴权头+点菜单、fq 钩子截响应）。全局仍受 GLOBAL_MAX_PARALLEL 硬上限约束。
const slotGroups = {
  dz:       { maxSlot: +(process.env.GW_DZ_SLOTS || 3) },  // 点众 → 3（2026-10-24 作者令「开锁」：跑手 preflightNode 缓存命中=登录+归属双闸纯 HTTP、全程零共用页导航→并行互踩已消〔并行 2 本同端口实测 13s 全绿〕；回落 CDP 两闸（含 nav）的罕见路径若同刻互踩=读错即 exit 2 fail-stop 不误写）
  qm:       { maxSlot: +(process.env.GW_QM_SLOTS || 1) },  // 七猫 9230（保持 1：apiInit 每本导航 summary-data 捕鉴权头+菜单点击段）
  zhangyue: { maxSlot: +(process.env.GW_ZY_SLOTS || 4) },  // 宜阅+掌阅 共用 9223 → 4（2026-10-24 作者令「4」；yy 缓存命中=纯 HTTP 零浏览器；Gaia 各开小标签，gfetch 回落也只是页内 fetch）
  yypool:   { maxSlot: 1, cost: +(process.env.GW_YY_POOL_COST || 1) }, // 宜阅聚合池(2026-10-14)：固定端口 9241-9243 → 全局同时仅 1 池；cost 缺省1=可与他平台混跑（=3 恢复全局独占，8GB 运存挤兑时用）
  qmpool:   { maxSlot: 1, cost: +(process.env.GW_QM_POOL_COST || 1) }, // 七猫聚合池(2026-10-14 二期)：固定端口 9244-9246 → 全局同时仅 1 池；cost 缺省1=可与他平台混跑（=3 七猫独占档）
  zh:       { maxSlot: +(process.env.GW_ZH_SLOTS || 4) },  // 知乎 9232 → 4（2026-10-24 作者令「4」；node 主路缓存 cookie 纯 HTTP；回落页内 fetch 不动 DOM）
  fq:       { maxSlot: +(process.env.GW_FQ_SLOTS || 1) },  // 番茄 9234（未改造：msToken 绑会话/设备实锤，钩子截响应即最优解，保持单本串行）
  jz:       { maxSlot: +(process.env.GW_JZ_SLOTS || 4) },  // 九州 → 4（jz-api 纯 API 恒无浏览器，SSO+建链纯 HTTP，天然可并行）
  sw:       { maxSlot: +(process.env.GW_SW_SLOTS || 4) },  // 边锋 → 4（2026-10-24 作者令「4」；token 缓存纯 HTTP 主路；401 回落 CDP 抓头会导航 /works，同页并行导航偶发互踩但抓的是同一账号 token 影响可控；原名掌心，2026-10-19 定名边锋）
};
// 2026-10-16 A/B 双账号：B 独立锁组（克隆同名 A 组 maxSlot；A/B 同平台可并行，总并发仍受 GLOBAL_MAX_PARALLEL 约束）
// 2026-10-29 修（batch-20261029-1525-c RCA）：原只克隆 -B → C/D 账号组缺失，slotGroupOf 兜底把 qm-C/fq-C/zh-C/jz-C 全归进 dz 组（maxSlot 3）
//   → C 七猫 3 本并发挤同一 9310：qm-env 同口 nav/点击/清 tab 互踩（qm-01《铃兰落尽不相逢》选中风沐小说后 aside 被并行实例导航清空 → 菜单未解锁 exit 4）
//   + 并发 CDP 复用把 renderer 打挂（qm-06 起连环 [CDP] send 超时 exit 2 灭 16 本）；A/B 各有 qm/qm-B 组 maxSlot=1 故同流程恒好
//   → B/C/D 全克隆：qm-C=1 与 A/B 同序、fq-C=1、zhangyue-C=4（宜阅/掌阅 C 共口互斥）、jz/zh/sw-C=4
for (const k of ['dz', 'qm', 'zhangyue', 'zh', 'fq', 'jz', 'sw']) for (const a of ['B', 'C', 'D']) slotGroups[`${k}-${a}`] = { maxSlot: slotGroups[k].maxSlot };
const platformGroup = { dz: 'dz', qm: 'qm', yiyue: 'zhangyue', gaia: 'zhangyue', yypool: 'yypool', qmpool: 'qmpool', zh: 'zh', fq: 'fq', jz: 'jz', default: 'dz' };
const platformTimeout = {
  dz: +(process.env.GW_DZ_TIMEOUT || 600),
  qm: +(process.env.GW_QM_TIMEOUT || 550),
  yiyue: +(process.env.GW_YY_TIMEOUT || 500),
  gaia: +(process.env.GW_GAIA_TIMEOUT || 600),
  zh: +(process.env.GW_ZH_TIMEOUT || 600),
  fq: +(process.env.GW_FQ_TIMEOUT || 600),
  jz: +(process.env.GW_JZ_TIMEOUT || 300), // 九州 2026-10-22 换纯API跑手 jz-api.mjs（SSO+查书+模板+查重+建链+回查六段）→ 120s 不够，改 300s
  default: 600,
};
const GLOBAL_MAX_PARALLEL = +(process.env.GW_GLOBAL_MAX || 8); // 2026-10-24 作者令「4」→ 锁组各 4 后全局同步 4→8（单平台批无跨平台互饿；L1 4 路 + L2 2 槽流水叠加需 >4）；原 2026-10-16 N=4（原 3；A/B 双账号并跑的峰值上限）
const LEGACY_GLOBAL_SERIAL = process.env.GW_LEGACY_SERIAL === '1'; // true=旧全局串行模式
const YY_POOL = process.env.GW_YY_POOL === '1'; // 2026-10-15 作者令「切」：宜阅 l1 切 API 主路 yy-api.mjs → 池缺省关（GW_YY_POOL=1 恢复旧路 run.mjs+yy-pool 聚合池，逃生反向）
const QM_POOL = process.env.GW_QM_POOL !== '0'; // 2026-10-14 二期作者令「按你的执行」：缺省常开（qm 任务走 qm-pool 聚合池，定档3）；GW_QM_POOL=0 逃生口=原 9230 逐任务路
const QM_POOL_SIZE = +(process.env.QM_POOL_SIZE || 3); // 七猫池定档3（2026-10-13 运存裁决，同 yy/zy 池口径）
function slotGroupOf(pKey) {
  if (/-[BCD]$/.test(pKey)) return pKey;                   // 多账号：B/C/D 组独立计数（上方克隆）；2026-10-29 修：原只认 -B → C/D 落 platformGroup 兜底 'dz' = C 七猫 3 并发同口互踩根因（batch-20261029-1525-c）
  return platformGroup[pKey] || 'dz';
}
// 平台×账号锁键（2026-10-16）：B 任务 = <锁组>-B（组名后缀，yiyue/gaia 共用 zhangyue-B 同理）；
// 九州 2026-10-17 起开 A/B 双账号（作者令「九州A账号悬镜看书，B账号都视故事会，AB剥离度一定要做好」，
//   推翻 10-16「九州不分A/B恒B套」）→ 不再特判，与其它平台同口径：A=jz、B=jz-B 独立锁互不抢
function acctKey(t) {
  const base = getPlatformKey(t.l1spec);
  return lockKeyOf(base, t.account);
}
// 锁键归一（path-fetch/L4 复用）：B/C/D = <组名>-B / <组名>-C / <组名>-D（组名经 platformGroup 归一，保证与 L1 的账号锁组同键互斥）
function lockKeyOf(pKey, acc) { return (acc === 'B' || acc === 'C' || acc === 'D') ? (platformGroup[pKey] || 'dz') + '-' + acc : pKey; }

// 平台 key 提取：从 runner 文件名映射（无原生 platform 字段）
function getPlatformKey(spec) {
  const r = (spec && spec.runner) || '';
  if (r.startsWith('dz-'))    return 'dz';
  if (r === 'run.mjs')        return 'yiyue';
  if (r === 'yy-api.mjs')     return 'yiyue'; // 宜阅 API 主路 2026-10-15：与 run.mjs 同锁组（9223 与 Gaia 互斥）；不加则掉 default→错归 dz 组
  if (r.startsWith('qm-'))    return 'qm';
  if (r.startsWith('gaia-'))  return 'gaia';
  if (r.startsWith('zh-'))    return 'zh';   // 知乎 2026-10-14：不加则掉 default→错归 dz 组（与点众抢锁）
  if (r.startsWith('fq-'))    return 'fq';   // 番茄 2026-10-15：数据采集层（9234），不加则掉 default→错归 dz 组
  if (r.startsWith('jz-'))    return 'jz';   // 九州 2026-10-15：人工交接桩跑手（无浏览器），不加则掉 default→错归 dz 组（与点众抢锁）
  if (r.startsWith('sw-'))    return 'sw';   // 边锋 2026-10-19：纯 API 主路（9233），不加则掉 default→错归 dz 组
  return 'default';
}
// 书单平台名（中文标签原样，2026-10-23 作者令「L2 版权方改为书单上的平台名、作者改佚名」）：
//   平台 key → 书单平台名（掌阅 Gaia 一档作者裁决写「掌阅」；其余与书单标签逐字一致）。
//   runL2 按任务平台注入 OCEAN_PLATFORM → ocean-add 白名单校验后填 版权方。
const PLATFORM_CN = { dz: '点众', yiyue: '宜阅', gaia: '掌阅', qm: '七猫', zh: '知乎', fq: '番茄', sw: '边锋', jz: '九州' };

// ───────────────────────── 日志 ─────────────────────────
function log(level, msg, extra) {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}`;
  try {
    fs.mkdirSync(LOGDIR, { recursive: true });
    fs.appendFileSync(path.join(LOGDIR, `gw-${new Date().toISOString().slice(0, 10)}.log`), line + '\n');
  } catch {}
  (level === 'error' ? console.error : console.log)(line);
}

// ───────────────────────── 基础工具 ─────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Date.now();
const iso = () => new Date().toISOString();

function atomicWrite(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function send(res, code, obj) {
  if (res.writableEnded) return;
  const body = JSON.stringify(obj, null, 1);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    // 2026-10-20 加固：Buffer 收齐后**一次性** toString('utf8')。原先 `buf += d` 是逐块解码，
    // 多字节中文字符若恰被 TCP 分块边界劈开 → 前后两块各出 U+FFFD（实证：batch-20261020-1223
    // 的 t08b 书名「痛感相连后…」首字变「���」→ 跑手拿乱码搜库 → 误报 l1:exit5 内容库无此书）。
    const chunks = [];
    let len = 0;
    req.on('data', d => {
      const b = Buffer.isBuffer(d) ? d : Buffer.from(d);
      len += b.length;
      if (len > 1e6) { reject(new Error('body-too-large')); req.destroy(); return; }
      chunks.push(b);
    });
    req.on('end', () => {
      if (!len) return resolve({});
      let txt;
      try { txt = Buffer.concat(chunks).toString('utf8'); } catch { return reject(new Error('bad-json')); }
      try { resolve(JSON.parse(txt)); } catch { reject(new Error('bad-json')); }
    });
    req.on('error', reject);
  });
}

// ───────────────────────── 批次持久化（tmp+rename 原子写） ─────────────────────────
function batchFile(batchId) { return path.join(TMP, `gw-tasks-${batchId}.json`); }
// ── 2026-11-03 RCA（batch-20261103-0322-a/-b 两窗口同分钟撞 batchId → /tmp/v3-batch/books 互覆）──
//   书单意图锚：preflight 带 batchId 落锚 runner/tmp/gw-booksanchor-<batchId>.json（canonical sha 见 nc.mjs booksSha256）
//   submit 有锚不等=409 books-sha-mismatch；无锚=放行标 shaAnchor:null（作者裁决 R3）
function booksAnchorFile(batchId) { return path.join(TMP, `gw-booksanchor-${batchId}.json`); }
function readBooksAnchor(batchId) {
  const f = booksAnchorFile(batchId);
  if (!fs.existsSync(f)) return null;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function writeBooksAnchor(batchId, sha, n) {
  const f = booksAnchorFile(batchId);
  const tmp = `${f}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ batchId, booksSha256: sha, n, createdAt: iso() }, null, 1));
  fs.renameSync(tmp, f);
  return f;
}
function listBatchFiles() {
  try {
    return fs.readdirSync(TMP).filter(f => f.startsWith('gw-tasks-') && f.endsWith('.json') && !f.endsWith('.tmp'))
      .map(f => path.join(TMP, f));
  } catch { return []; }
}
function loadBatch(batchId) {
  return JSON.parse(fs.readFileSync(batchFile(batchId), 'utf8'));
}
function saveBatch(batch) {
  atomicWrite(batchFile(batch.batchId), JSON.stringify(batch, null, 1));
}

function validateL1Spec(l1) {
  if (l1 == null) return null;
  if (typeof l1 !== 'object' || Array.isArray(l1)) return 'bad-l1-spec';
  const runner = String(l1.runner || '');
  if (!/^[A-Za-z0-9._-]+\.mjs$/.test(runner)) return 'bad-l1-runner';
  const rp = path.join(RUNNER, runner);
  try { if (!fs.statSync(rp).isFile()) return 'l1-runner-not-found'; } catch { return 'l1-runner-not-found'; }
  if (l1.args != null) {
    if (!Array.isArray(l1.args) || l1.args.length > 12) return 'bad-l1-args';
    for (const a of l1.args) if (typeof a !== 'string' || a.length > 256) return 'bad-l1-args';
  }
  if (l1.env != null) {
    if (typeof l1.env !== 'object' || Array.isArray(l1.env)) return 'bad-l1-env';
    const keys = Object.keys(l1.env);
    if (keys.length > 12) return 'bad-l1-env';
    for (const k of keys) {
      if (!/^[A-Z][A-Z0-9_]{0,40}$/.test(k)) return 'bad-l1-env-key';
      const v = l1.env[k];
      if (typeof v !== 'string' || v.length > 256) return 'bad-l1-env-val';
    }
  }
  return null;
}

function newTask(entry) {
  return {
    taskId: entry.taskId,
    bookName: entry.bookName,
    l1spec: entry.l1 || null,      // V3.2 平台命令规格；null=点众旧档兼容
    // 2026-10-16 A/B 账号标签（缺省 A）。2026-10-17 九州开 A/B 双账号（作者令「九州A账号悬镜看书，
    //   B账号都视故事会，AB剥离度一定要做好」）→ 移除 jz 强制 B 特判，九州与其它平台同口径跟随书单行标签
    // 2026-10-20 三账号：C=第三账号（机器2 网关经 GW_ACCOUNTS 过滤，本机只收 A/B）
    account: normAcc(entry.account),
    // 2026-10-21 一类/二类档（缺省一类）：只做内部路由，**不进命名码**；进台账/回包可追
    tier: normTier(entry.tier),
    // 2026-10-23 策略名标签（老书/泛测，缺省空=策略名旧口径 常规<书名>）：只改创量策略名前缀，
    //   不进命名码、不改路由；提交侧白名单校验（bad-tag 400）后才到这里
    tag: normTag(entry.tag),
    // 2026-10-24 两链拆分（作者令「两个任务·报表两行·A/B 都拆」）：''=未拆的一书一链；
    //   'std'=常规链（充值=常规）｜'nb'=NB 链（充值=抖汐-xzl、E段=抖汐〔1103 前缀改版，原超超小作废〕）。nb 链不重复入库。
    chain: entry.chain || '',
    state: 'pending',            // pending|wait-l1|running-l1|wait-l2|running-l2|running-wxapp(2026-10-29 A+NB小程序新阶段)|await-verify|success|failed|skipped(2026-10-24 番茄NB整行跳过)
    phase: '',
    namingCode: '', fgId: '', promoteUrl: '', engineNo: '',
    errorMsg: '',
    l1: null,                    // {firstPaid, mark, gender, bookId, chapters}
    createdAt: iso(),
    startedAt: null,
    phaseStartedAt: now(),
    finishedAt: null,
    exitCode: null,
  };
}

// ───────────────────────── L1 平台信号量调度（内存信号量 + 平台锁文件 + TTL 僵尸清扫） ─────────────────────────
let shutting = false;
let l1Holder = null; // legacy 模式专用
const platformSlots = {};  // groupKey（按 Chrome 实例分组）→ { running, waiting: [{tryAcquire, reject}] }
let globalRunning = 0;
let l1Holders = [];  // [{platformKey, group, taskId, bookName, batchId, since}]

function initPlatformSlots() {
  for (const key of Object.keys(slotGroups)) {
    platformSlots[key] = { running: 0, waiting: [] };
  }
}
initPlatformSlots();

function readLockMeta(gKey) {
  const lockPath = gKey ? path.join(LOCKDIR, `l1-${gKey}.lock`) : L1_LOCK;
  try { return JSON.parse(fs.readFileSync(path.join(lockPath, 'meta.json'), 'utf8')); } catch { return null; }
}
function lockAlive(meta) {
  if (!meta || !meta.pid) return false;
  if (now() - meta.ts > CFG.l1Ttl * 1000) return false;
  try { process.kill(meta.pid, 0); return true; } catch { return false; }
}
function sweepLock() {
  for (const gKey of Object.keys(platformSlots)) {
    const lockPath = path.join(LOCKDIR, `l1-${gKey}.lock`);
    try {
      if (!fs.existsSync(lockPath)) continue;
      const meta = readLockMeta(gKey);
      if (!lockAlive(meta)) {
        fs.rmSync(lockPath, { recursive: true, force: true });
        if (platformSlots[gKey].running > 0) platformSlots[gKey].running = 0;
        log('info', 'L1 僵尸锁清扫', { group: gKey, meta });
      }
    } catch {}
  }
}

function canAcquireInGroup(gKey) {
  const p = platformSlots[gKey];
  const cfg = slotGroups[gKey];
  if (!p || !cfg) return false;
  const cost = cfg.cost || 1; // 加权（宜阅池 cost=3 独占；普通道 cost=1 与原语义等价）
  return p.running < cfg.maxSlot && globalRunning + cost <= GLOBAL_MAX_PARALLEL;
}
function canAcquire(pKey) { return canAcquireInGroup(slotGroupOf(pKey)); }

function acquireL1Async(pKey, task) {
  const gKey = slotGroupOf(pKey);
  return new Promise((resolve, reject) => {
    const tryAcquire = () => {
      if (shutting) { reject(new Error('shutting-down')); return; }
      if (canAcquireInGroup(gKey)) {
        platformSlots[gKey].running++;
        globalRunning += (slotGroups[gKey].cost || 1);
        // 写锁文件（诊断用）
        try {
          const lockPath = path.join(LOCKDIR, `l1-${gKey}.lock`);
          fs.mkdirSync(lockPath, { recursive: true });
          fs.writeFileSync(path.join(lockPath, 'meta.json'), JSON.stringify({ pid: process.pid, group: gKey, platform: pKey, taskId: task.taskId, bookName: task.bookName, ts: now() }));
        } catch {}
        l1Holders.push({ platformKey: pKey, group: gKey, taskId: task.taskId, bookName: task.bookName, batchId: task.batchId, since: now() });
        log('info', 'L1 槽位获取', { platform: pKey, group: gKey, taskId: task.taskId, running: platformSlots[gKey].running, globalRunning });
        resolve();
      } else {
        platformSlots[gKey].waiting.push({ tryAcquire, reject });
      }
    };
    tryAcquire();
  });
}

function releaseL1(pKey) {
  if (LEGACY_GLOBAL_SERIAL) {
    try { fs.rmSync(L1_LOCK, { recursive: true, force: true }); } catch {}
    if (l1Holder) log('info', 'L1 锁释放', { taskId: l1Holder.taskId, heldMs: now() - l1Holder.since });
    l1Holder = null;
    return;
  }
  if (!pKey) return;
  const gKey = slotGroupOf(pKey);
  const p = platformSlots[gKey];
  if (!p) return;
  p.running = Math.max(0, p.running - 1);
  globalRunning = Math.max(0, globalRunning - (slotGroups[gKey].cost || 1));
  const holder = l1Holders.find(h => h.platformKey === pKey);
  if (holder) log('info', 'L1 槽位释放', { platform: pKey, group: gKey, taskId: holder.taskId, heldMs: now() - holder.since });
  l1Holders = l1Holders.filter(h => h.platformKey !== pKey);
  // 清理锁文件
  try { fs.rmSync(path.join(LOCKDIR, `l1-${gKey}.lock`), { recursive: true, force: true }); } catch {}
  // 唤醒所有锁组等待者（全局约束可能阻塞其他组）
  for (const key of Object.keys(platformSlots)) {
    const sp = platformSlots[key];
    while (sp.waiting.length > 0 && canAcquireInGroup(key)) {
      const { tryAcquire } = sp.waiting.shift();
      tryAcquire();
    }
  }
}

// ───────────────────────── 子进程治理（exit/close/error 全回收 + 阶段超时强制 kill） ─────────────────────────
const children = new Map(); // key `${batchId}/${taskId}` → ChildProcess
const l2Busy = new Set();   // keys
// ── P2（2026-10-31 作者令优化时间）：wxapp 异步并发池 ──
//   原 await runWxapp 串行挂在 runL2 关键路径（最慢一本拖批末 verify 起跑）→ 改队列异步化：
//   并发 GW_WXAPP_CONC=3；任务 state 不动（保持 await-verify，结果只落 t.wxapp，verify 不依赖 wxapp）；
//   runStage4 入口 wxappDrain 等排空（L4 CL_MINIAPP_IID 依赖 wxapp 回捕）——
//   drain 超时上限 10min 兜底放行，iid 缺失本走 cl-std-nb remark 兜底=旧行为不更坏。
//   注：ocean-wxapp API 主路（缺省）=纯页内 fetch 无导航，同口多进程 evaluate 无状态互踩；UI 兜底路罕见。
const WXAPP_CONC = +(process.env.GW_WXAPP_CONC || 3);
const wxappPending = new Map();   // batchId -> Set<taskId>（待跑）
const wxappWaiters = [];          // { bid, resolve, tm }
let wxappRunning = 0;
function wxappKick() {
  while (wxappRunning < WXAPP_CONC) {
    let pick = null;
    for (const [bid, set] of wxappPending) { const it = set.values().next(); if (!it.done) { pick = [bid, it.value]; break; } }
    if (!pick) return;
    const [bid, tid] = pick;
    wxappPending.get(bid).delete(tid);
    wxappRunning++;
    void runWxapp(bid, tid).finally(() => {
      wxappRunning--;
      const s = wxappPending.get(bid);
      if (s && !s.size) wxappPending.delete(bid);
      for (let i = wxappWaiters.length - 1; i >= 0; i--) {
        if (!wxappPending.has(wxappWaiters[i].bid)) { const w = wxappWaiters.splice(i, 1)[0]; clearTimeout(w.tm); w.resolve(); }
      }
      wxappKick();
    });
  }
}
function queueWxapp(batchId, taskId) {
  if (!wxappPending.has(batchId)) wxappPending.set(batchId, new Set());
  wxappPending.get(batchId).add(taskId);
  wxappKick();
}
function wxappDrain(batchId, timeoutMs = 600000) {
  if (!wxappPending.has(batchId)) return Promise.resolve();
  log('info', 'L4 等待 wxapp 队列排空', { batchId, remaining: wxappPending.get(batchId).size });
  return new Promise(resolve => {
    const w = { bid: batchId, resolve: () => { clearTimeout(w.tm); resolve(); } };
    w.tm = setTimeout(() => {
      const i = wxappWaiters.indexOf(w);
      if (i >= 0) wxappWaiters.splice(i, 1);
      log('warn', 'wxapp drain 超时(10min)——续跑 L4，iid 缺失本走 remark 兜底', { batchId, remaining: (wxappPending.get(batchId) || new Set()).size });
      resolve();
    }, timeoutMs);
    wxappWaiters.push(w);
  });
}

function runChild(cmd, args, opts) {
  return new Promise(resolve => {
    const { env, timeout, key, label } = opts;
    let stdout = '', stderr = '', timedOut = false, settled = false;
    const outChunks = [], errChunks = []; // 2026-10-20 加固：见 done() 内注释（防逐块解码劈开中文）
    const child = spawn(cmd, args, { env: env || process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    if (key) children.set(key, child);
    log('info', `子进程启动 ${label}`, { pid: child.pid, args: args.slice(0, 3) });
    const done = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (key) children.delete(key);
      // 2026-10-20 加固：stdout/stderr 的 Buffer 收齐后**一次性**解码。原先 `stdout += d` 逐块
      // toString，跑手契约（单行中文 JSON）若在 TCP/管道分块边界劈开多字节字符会出 U+FFFD →
      // 契约 JSON 书名/命名码损坏、或 parse 失败报 l1:output-parse-fail。
      stdout = Buffer.concat(outChunks).toString('utf8');
      stderr = Buffer.concat(errChunks).toString('utf8');
      log('info', `子进程回收 ${label}`, { pid: child.pid, code, signal, timeout: timedOut, outLen: stdout.length, errLen: stderr.length });
      resolve({ code, signal, stdout, stderr, timeout: timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
      log('error', `子进程超时强杀 ${label}`, { pid: child.pid, timeoutMs: timeout });
    }, timeout);
    child.stdout.on('data', d => { outChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
    child.stderr.on('data', d => { errChunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)); });
    child.on('error', err => { errChunks.push(Buffer.from(`\n${String(err)}`)); done(-1, null); });
    child.on('close', (code, signal) => done(code, signal));
    child.on('exit', (code, signal) => done(code, signal));
  });
}

// 进程树 kill：递归杀掉全部后代 PID（防 Chrome 残留）
// 2026-10-19 跨平台：win32=taskkill /T /F 一把梭（原生递归杀进程树）；macOS 保留 pgrep BFS 旧路
function killProcessTree(pid) {
  try {
    if (process.platform === 'win32') {
      try { execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore', timeout: 5000 }); return; } catch {}
    }
    // 收集所有后代 PID（BFS）
    const descendants = [];
    const queue = [pid];
    while (queue.length > 0) {
      const cur = queue.shift();
      try {
        const out = execSync(`pgrep -P ${cur}`, { encoding: 'utf8', timeout: 1000 }).trim();
        if (out) {
          for (const line of out.split('\n')) {
            const childPid = parseInt(line.trim(), 10);
            if (Number.isFinite(childPid) && childPid > 0) {
              descendants.push(childPid);
              queue.push(childPid);
            }
          }
        }
      } catch {}
    }
    // 先杀后代（从最深层开始），再杀自身
    for (const p of descendants.reverse()) {
      try { process.kill(p, 'SIGKILL'); } catch {}
    }
    try { process.kill(pid, 'SIGKILL'); } catch {}
  } catch {
    try { process.kill(pid, 'SIGKILL'); } catch {}
  }
}

function tail(s, n = 400) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(-n) : t;
}

// ───────────────────────── 调度器 ─────────────────────────
function activeBatches() {
  return listBatchFiles().map(f => {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  }).filter(Boolean);
}

function isSettled(batch) {
  // 2026-10-24 加 skipped（番茄 NB 整行跳过，作者令）：已是终态且永不派单，不计入会让含番茄 NB 行的批次
  //   永远 allDone=false、batch-wait/报表一直等到超时。
  return batch.tasks.every(t => ['await-verify', 'success', 'failed', 'skipped'].includes(t.state));
}

function schedule() {
  try { scheduleInner(); } catch (e) { log('error', 'schedule 异常', { err: String(e && e.stack || e) }); }
}

function scheduleInner() {
  for (const batch of activeBatches()) {
    let changed = false;
    for (const t of batch.tasks) {
      if (t.state === 'pending') { t.state = 'wait-l1'; t.phase = 'l1-queued'; changed = true; }
    }
    if (changed) saveBatch(batch);
  }
  // L1：平台维度并行调度（LEGACY_GLOBAL_SERIAL=1 时退化为全局串行）
  if (LEGACY_GLOBAL_SERIAL) {
    if (!l1Holder) {
      outer: for (const batch of activeBatches()) {
        for (const t of batch.tasks) {
          if (t.state === 'wait-l1') {
            const task = { ...t, batchId: batch.batchId };
            l1Holder = { taskId: t.taskId, bookName: t.bookName, batchId: batch.batchId, since: now() };
            void runL1(batch.batchId, t.taskId, 'default');
            break outer;
          }
        }
      }
    }
  } else {
    // 并行模式：每个平台独立取任务，受 maxSlot + GLOBAL_MAX_PARALLEL 双重约束
    for (const batch of activeBatches()) {
      for (const t of batch.tasks) {
        if (t.state !== 'wait-l1' || t._acquiring) continue;
        const pKey = acctKey(t); // 2026-10-16：平台×账号锁键（B=<platform>-B 独立组）
        // 2026-10-24 死锁修复：池候选过滤本就排除 chain==='nb'（nb 走普通 runL1 带 L1_CHAIN=nb），
        // 但此处若无条件 skip，A 账号 nb 任务=「调度不派 + 池不收」两头不接 → 永远 wait-l1（batch-20261024-1706 A 批 4 本全卡实证）。
        // 故 skip 条件同步排除 nb，让 nb 回落普通 runL1。
        if (YY_POOL && !LEGACY_GLOBAL_SERIAL && pKey === 'yiyue' && t.chain !== 'nb') continue; // 宜阅改走聚合池（dispatchYyPool）
        if (QM_POOL && !LEGACY_GLOBAL_SERIAL && pKey === 'qm' && t.chain !== 'nb') continue;    // 七猫改走聚合池（dispatchQmPool，定档3）
        if (!canAcquire(pKey)) continue;
        const task = { ...t, batchId: batch.batchId };
        t._acquiring = true;
        acquireL1Async(pKey, task).then(() => {
          void runL1(batch.batchId, t.taskId, pKey);
        }).catch(() => { delete t._acquiring; });
        // 不 break：canAcquire 会限制并发数，本轮尽量多派
      }
    }
  }
  // L2：信号量
  for (const batch of activeBatches()) {
    for (const t of batch.tasks) {
      if (l2Busy.size >= CFG.l2Slots) break;
      const key = `${batch.batchId}/${t.taskId}`;
      if (t.state === 'wait-l2' && !l2Busy.has(key)) {
        l2Busy.add(key);
        void runL2(batch.batchId, t.taskId);
      }
    }
  }
  // L1·宜阅聚合池派发（GW_YY_POOL 缺省开，2026-10-14 作者批常开）
  // 池互斥（2026-10-14 二期作者令）：两池同跑=6 个 Chrome 实例，撞 5 档运存红线 → 同刻只允许 1 池派发
  if (YY_POOL && !LEGACY_GLOBAL_SERIAL && !qmPoolDispatching) dispatchYyPool();
  if (QM_POOL && !LEGACY_GLOBAL_SERIAL && !poolDispatching) dispatchQmPool();
}

// ───────────────────────── L1（V3.2 通用执行器：每本 l1 命令规格，缺省=dz-run1 点众旧档） ─────────────────────────
function parseL1Output(stdout, bookName) {
  let obj = null;
  const s = String(stdout || '');
  try { obj = JSON.parse(s.trim()); } catch {}
  if (!obj || typeof obj !== 'object') {
    // 逐行自尾部找契约 JSON（兼容「摘要行 + 契约 JSON」双行输出）
    for (const ln of s.split('\n').reverse()) {
      const t = ln.trim();
      if (!t.startsWith('{')) continue;
      try {
        const o = JSON.parse(t);
        if (o && typeof o === 'object' && (o['命名码'] || o['推广ID'] || o['推广链接ID'] || o['首个付费章'] != null || o['标号'] != null)) { obj = o; break; }
      } catch {}
    }
  }
  if (!obj) {
    // 多段 stdout 容错（2026-10-12）：自尾部找最后一个完整 JSON 对象（字符串感知括号配对）
    const starts = [];
    for (let i = 0; i < s.length; i++) if (s[i] === '{') starts.push(i);
    for (let si = starts.length - 1; si >= 0 && !obj; si--) {
      const i = starts[si];
      let depth = 0, inStr = false, esc = false;
      for (let j = i; j < s.length; j++) {
        const c = s[j];
        if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') { inStr = true; continue; }
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) {
            try {
              const o = JSON.parse(s.slice(i, j + 1));
              if (o && typeof o === 'object' && (o['命名码'] || o['推广ID'] || o['推广链接ID'] || o['首个付费章'] != null || o['标号'] != null || o['未提交'] || o['书籍id'])) { obj = o; }
            } catch {}
            break;
          }
        }
      }
    }
  }
  if (!obj) {
    const m = s.match(/\{[\s\S]*\}/);
    if (m) { try { obj = JSON.parse(m[0]); } catch {} }
  }
  if (obj && (obj['推广ID'] || obj['推广链接ID'] || obj['命名码'] || obj['未提交'] || obj['书籍id'])) {
    return {
      namingCode: obj['命名码'] || '',
      fgId: obj['推广ID'] || obj['推广链接ID'] || '',
      promoteUrl: obj['推广链接'] || '',
      firstPaid: obj['首个付费章'] != null ? obj['首个付费章'] : obj['起始收费章节'],
      mark: obj['标号'],
      gender: obj['男女频'] || '',
      dry: !!obj['未提交'],
    };
  }
  try {
    const h = JSON.parse(fs.readFileSync(path.join(TMP, `dz-handoff-${bookName}.json`), 'utf8'));
    return {
      namingCode: h['命名码'] || '', fgId: h['推广ID'] || h['推广链接ID'] || '', promoteUrl: h['推广链接'] || '',
      firstPaid: h['首个付费章'], mark: h['标号'], gender: '',
    };
  } catch {}
  return null;
}

async function runL1(batchId, taskId, platformKey) {
  const batch = loadBatch(batchId);
  const t = batch.tasks.find(x => x.taskId === taskId);
  if (!t) { releaseL1(platformKey); return; }
  t.state = 'running-l1'; t.phase = 'l1'; t.phaseStartedAt = now();
  delete t._acquiring;
  if (!t.startedAt) t.startedAt = iso();
  saveBatch(batch);
  log('info', 'L1 开始', { batchId, taskId, bookName: t.bookName, platform: platformKey });

  const spec = t.l1spec && t.l1spec.runner ? t.l1spec : {
    runner: 'dz-run1.mjs',
    args: ['{book}'],
    env: {
      DZ_STAGES: '1-2',
      DZ_SKIP_OCEAN: '1',
      DZ_SKIP_REMARK: '1',
      DZ_SKIP_CL: '1',
      DZ_API: '1',        // 2026-10-17 作者令「设」：P1 API 主路转缺省（实测一阶段 87.3s→18.7s，stdout 与 UI 路逐字节一致）；DZ_API=0 可回 UI 保底
      ...(CFG.dry ? { DZ_NO_SUBMIT: '1' } : {}),
    },
  };
  const args = (spec.args && spec.args.length ? spec.args : ['{book}']).map(a => String(a).split('{book}').join(t.bookName));
  const acc = t.account || 'A';
  const tr = normTier(t.tier); // 2026-10-21 档位：一类缺省；L1 跑手据此选小程序/充值/回传/E 段
  const baseKey = platformKey.replace(/-B$/, '');
  //   ⚠️ 2026-10-24 当天曾按「NB 链走 B 侧账号」注入过 DZ_L1_NB，**同日作者令换回原策略**（先把 A 侧 NB 空出来、
  //      常规照原一类）→ 已回滚：L1 一律原账号原口径，NB 的差异只落在创量(L4)侧多传微信小程序。
  // 2026-10-24 两链拆分：nb 链任务注入 L1_CHAIN=nb → 跑手据此 ①E段/渠道名=抖汐（1103 改版，原超超小作废）②充值换抖汐-xzl（1103 换号）
  const platCn = PLATFORM_CN[baseKey] || '';
  if (t.chain === 'nb' && l1NbTplOf(platCn, acc) == null) {
    const bF = loadBatch(batchId); const tF = bF.tasks.find(x => x.taskId === taskId);
    if (tF) { tF.state = 'failed'; tF.phase = 'l1'; tF.errorMsg = `l1:nb-tpl-not-wired(${platCn || baseKey})`; tF.finishedAt = iso(); saveBatch(bF); }
    log('error', 'NB 链充值模板未接线 → 停问（禁回落常规充值）', { batchId, taskId, platform: platCn || baseKey });
    releaseL1(platformKey); schedule(); return;
  }
  const env = { ...process.env, ...(spec.env || {}), ...accEnv(acc, tr), ...(t.chain === 'nb' ? { L1_CHAIN: 'nb' } : {}), ...(CFG.dry ? { DZ_NO_SUBMIT: '1', DRY: '1', ...(baseKey === 'yiyue' ? { YY_NO_SUBMIT: '1' } : {}) } : {}) };
  const timeoutMs = (LEGACY_GLOBAL_SERIAL ? CFG.l1Timeout : (platformTimeout[baseKey] ?? platformTimeout.default)) * 1000;
  let r;
  try {
    // 端口按需（2026-10-16 作者令）：派单前探活拉起本平台对应账号端口（jz 无浏览器=空表跳过）；
    // 拉不起 → 该本 failed 呈报（铁规：禁换路子硬救）
    try {
      // 2026-10-21 档位：必须把 tr 传给 portsFor——漏传 tier 会把**二类 B 点众批派到一类新号端口 9290/9291**（实测回归）
      for (const p of portsFor(baseKey, acc, tr)) await ensurePort(p);
    } catch (e) {
      const bE = loadBatch(batchId); const tE = bE.tasks.find(x => x.taskId === taskId);
      if (tE) { tE.state = 'failed'; tE.phase = 'l1'; tE.exitCode = null; tE.errorMsg = 'l1:ensure-port:' + String(e && e.message || e).slice(0, 160); tE.finishedAt = iso(); saveBatch(bE); }
      log('error', 'ensure-port 失败', { batchId, taskId, err: String(e && e.message || e) });
      return;
    }
    r = await runChild(process.execPath, [path.join(RUNNER, spec.runner), ...args], {
      env, timeout: timeoutMs, key: `${batchId}/${taskId}`, label: `L1/${spec.runner}`,
    });
  } finally {
    releaseL1(platformKey);
  }

  const b2 = loadBatch(batchId);
  const task = b2.tasks.find(x => x.taskId === taskId);
  if (!task) return;
  task.exitCode = r.timeout ? null : r.code;
  // 诊断落盘（2026-10-12 P7）：L1 stdout/stderr 尾部随任务保存，杜绝「无痕失败」
  if (r.stdout) task.outTail = tail(r.stdout, 1500);
  if (r.stderr) task.errTail = tail(r.stderr, 1500);

  if (r.timeout) {
    task.state = 'failed'; task.phase = 'l1'; task.errorMsg = 'timeout:L1';
    log('error', 'L1 超时熔断', { batchId, taskId });
  } else if (r.code === 0) {
    const j = parseL1Output(r.stdout, task.bookName);
    if (!j) {
      task.state = 'failed'; task.phase = 'l1'; task.errorMsg = 'l1:output-parse-fail';
    } else if (!j.dry && !j.fgId) {
      task.state = 'failed'; task.phase = 'l1'; task.errorMsg = 'l1:missing-FG';
    } else {
      task.namingCode = withNbPrefix(j.namingCode, task.tag); task.fgId = j.fgId; task.promoteUrl = j.promoteUrl; // 2026-10-24 含NB变体→命名码加 NB 前缀
      task.l1 = { firstPaid: j.firstPaid, mark: j.mark, gender: j.gender, dry: !!j.dry };
      // 2026-11-03 作者令「AB 常规和 NB L2 冻结，不再跑 L2，只有 L1 和 L4」：A/B 任务（含 nb 链）
      //   L1 完成直达 await-verify（phase=l2-skipped），不再进 wait-l2；C/D 照旧 wait-l2 → runL2 入库。
      if (['A', 'B'].includes(task.account || 'A')) {
        task.state = 'await-verify'; task.phase = 'l2-skipped'; task.phaseStartedAt = now();
        log('info', 'L1 完成 → L2 冻结跳过（AB 含 NB·作者令 2026-11-03）→ await-verify', { batchId, taskId, fgId: j.fgId });
      } else {
        task.state = 'wait-l2'; task.phase = 'l2-queued';
        log('info', 'L1 完成 → wait-l2', { batchId, taskId, fgId: j.fgId, mark: j.mark });
      }
    }
  } else {
    task.state = 'failed'; task.phase = 'l1';
    task.errorMsg = `l1:exit${r.code}` + (r.code === 5 ? ':book-not-found' : '') + (r.stderr ? ` | ${tail(r.stderr)}` : '');
    log('error', 'L1 失败', { batchId, taskId, code: r.code, err: tail(r.stderr, 200) });
  }
  if (task.state === 'failed') task.finishedAt = iso();
  saveBatch(b2);
  schedule();
}

// ───────────────────────── L1·宜阅聚合池（GW_YY_POOL 缺省开，2026-10-14 作者批常开） ─────────────────────────
// 聚合 ≤YY_POOL_SIZE 本 wait-l1 宜阅任务 → yy-pool --file（克隆实例 9241-9243 并行）→ 末行 JSON 按书名回写。
// 锁：yypool 组 maxSlot=1（固定端口防撞，跨批全局仅 1 池）+ cost 权重占全局信号量；关=原 9223 逐任务路（逃生口）。
// 超时：ceil(n/POOL)×GW_YY_TIMEOUT+90s；重启恢复沿用 running-l1→failed 禁自动重跑语义；
//   dry 强制 YY_NO_SUBMIT；真批注入 YY_SUBMIT=1（与 l1 --confirm 等价，命令表零改动）。
function parseYyPoolOutput(stdout) {
  const lines = String(stdout || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('['));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const a = JSON.parse(lines[i]); if (Array.isArray(a)) return a; } catch {}
  }
  return null;
}

// 池作业回写唯一入口：**存前重新 load 批真值，仅把本池 chunk 各任务的改动套上去**，禁止整批旧快照直存。
// 事故记录（2026-10-14 batch-20261014-1417）：池开跑时 loadBatch 整批快照、跑完 86s 后整份 saveBatch 回写，
// 把期间其它任务已完成的 L2 结果（await-verify）回置成 wait-l2 → ocean-add 重跑 → 撞巨量「同名商品」重复纪律
// exit2 → 十余本假失败（商品实际只建了 1 个，未重复创建）。runL1/runL2 天然安全（子进程结束才 load 再存）。
function commitPoolChunk(byBatch, chunk) {
  for (const [bid, snap] of byBatch) {
    const fresh = loadBatch(bid);
    const own = new Set(chunk.filter(c => c.batchId === bid).map(c => c.task.taskId));
    for (const t0 of snap.tasks) {
      if (!own.has(t0.taskId)) continue; // 只写本池拥有的任务，其余字段一律以批真值为准
      const cur = fresh.tasks.find(x => x.taskId === t0.taskId);
      if (cur) Object.assign(cur, t0);
    }
    saveBatch(fresh);
  }
}

let poolDispatching = false;
let poolJobSeq = 0;

function dispatchYyPool() {
  if (poolDispatching) return;
  const POOL_SIZE = +(process.env.YY_POOL_SIZE || 3);
  const batches = activeBatches().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const cands = [];
  for (const b of batches) for (const t of b.tasks) {
    // 2026-10-24 同七猫池：nb 链不进池（宜阅 NB 目前未接线，此处先挡掉同源风险，接线后自动正确走 runL1）
    // 2026-10-26 串档修复（batch-20261026-2141 实证：C 七猫任务被吸进 A 池建到 A 账号上）：
    //   过滤收紧 === 'A'（文档口径「聚合池只跑 A」）——B/C/D 一律不进池，走普通 runL1（env 带 accEnv 分账号）。
    //   旧 `!== 'B'` 会放行 C/D，而池实例=A 登录态克隆 → 建链建到 A 账号=跨账号串档。
    if (t.state === 'wait-l1' && !t._acquiring && t.account === 'A' && t.chain !== 'nb' && getPlatformKey(t.l1spec) === 'yiyue') cands.push({ batchId: b.batchId, task: t });
  }
  if (!cands.length) return;
  const chunk = []; const names = new Set();
  for (const c of cands) {
    if (chunk.length >= POOL_SIZE) break;
    if (names.has(c.task.bookName)) continue; // 块内同名去重（回写按书名；重名任务留待下块）
    chunk.push(c); names.add(c.task.bookName);
  }
  if (!chunk.length) return;
  poolDispatching = true;
  for (const c of chunk) c.task._acquiring = true;
  const jobId = `yypool-${++poolJobSeq}-${Date.now()}`;
  log('info', '宜阅池聚合派发', { jobId, n: chunk.length, books: chunk.map(c => c.task.bookName) });
  acquireL1Async('yypool', { taskId: jobId, bookName: `宜阅池×${chunk.length}`, batchId: chunk[0].batchId })
    .then(() => { void runPoolJob(jobId, chunk, POOL_SIZE); })
    .catch(e => {
      poolDispatching = false;
      log('error', '宜阅池取锁失败', { jobId, err: String(e && e.message || e) });
    });
}

async function runPoolJob(jobId, chunk, poolSize) {
  const books = chunk.map(c => c.task.bookName);
  const rounds = Math.ceil(books.length / poolSize);
  const timeoutMs = rounds * (platformTimeout.yiyue ?? platformTimeout.default) * 1000 + 90000;
  const inputFile = path.join(TMP, `yy-pool-input-${jobId}.json`);
  const byBatch = new Map();
  try {
    // 标 running-l1（按批分组一次 load/save）
    for (const c of chunk) {
      if (!byBatch.has(c.batchId)) byBatch.set(c.batchId, loadBatch(c.batchId));
      const b = byBatch.get(c.batchId);
      const t = b.tasks.find(x => x.taskId === c.task.taskId);
      if (!t) continue;
      t.state = 'running-l1'; t.phase = 'l1-pool'; t.phaseStartedAt = now();
      if (!t.startedAt) t.startedAt = iso();
      t.poolJob = jobId;
    }
    for (const b of byBatch.values()) saveBatch(b);

    fs.writeFileSync(inputFile, JSON.stringify(books));
    const env = { ...process.env, ACCOUNT: 'A', YY_POOL_SIZE: String(poolSize), YY_POOL_TIMEOUT: String(Math.max(60000, timeoutMs - 30000)) }; // 2026-10-26 防御闸：显式钉 ACCOUNT=A（池实例=A 登录态克隆，与 cands 过滤 ==='A' 互为双保险；原缺省靠 acc() 兜底='A'，一旦过滤漏网即串档）
    if (CFG.dry) { env.YY_NO_SUBMIT = '1'; delete env.YY_SUBMIT; }
    else { env.YY_SUBMIT = '1'; delete env.YY_NO_SUBMIT; }
    log('info', '宜阅池启动', { jobId, n: books.length, timeoutMs, dry: CFG.dry });
    const r = await runChild(process.execPath, [path.join(RUNNER, 'yy-pool.mjs'), '--file', inputFile], {
      env, timeout: timeoutMs, key: jobId, label: 'L1/yy-pool',
    });
    const rows = parseYyPoolOutput(r.stdout);
    const byBook = new Map((rows || []).map(x => [x.book, x]));

    // 逐本回写（池部分失败不影响已成功本；与 l1 契约语义一致）
    for (const c of chunk) {
      const b = byBatch.get(c.batchId);
      const t = b && b.tasks.find(x => x.taskId === c.task.taskId);
      if (!t) continue;
      const row = byBook.get(t.bookName);
      t.exitCode = r.timeout ? null : (row ? row.code : null);
      if (r.stdout) t.outTail = tail(r.stdout, 1500);
      if (r.stderr) t.errTail = tail(r.stderr, 1500);
      if (r.timeout) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'timeout:L1';
      } else if (!row) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = `l1:pool:exit${r.code}:no-result`;
      } else if (row.code !== 0) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = `l1:pool:exit${row.code}` + (row.err ? ` | ${tail(row.err, 300)}` : '');
      } else if (!row.contract || !Object.keys(row.contract).length) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:output-parse-fail';
      } else {
        const ct = row.contract;
        const fgId = ct['推广ID'] || ct['推广链接ID'] || '';
        const dry = !!ct['未提交'];
        if (!dry && !fgId) {
          t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:missing-FG';
        } else {
          t.namingCode = withNbPrefix(ct['命名码'] || '', t.tag); t.fgId = fgId; t.promoteUrl = ct['推广链接'] || ''; // 2026-10-24 含NB变体→命名码加 NB 前缀
          t.l1 = { firstPaid: ct['首个付费章'] != null ? ct['首个付费章'] : null, mark: ct['标号'], gender: '', dry };
          // 2026-11-03 L2 冻结（AB 含 NB）：池路同口径直达 await-verify；池只收 A 账号（C/D 走 runL1 单本路）
          if (['A', 'B'].includes(t.account || 'A')) {
            t.state = 'await-verify'; t.phase = 'l2-skipped'; t.phaseStartedAt = now();
            log('info', '宜阅池任务完成 → L2 冻结跳过（AB·2026-11-03）→ await-verify', { jobId, taskId: t.taskId, bookName: t.bookName, fgId });
          } else {
            t.state = 'wait-l2'; t.phase = 'l2-queued';
            log('info', '宜阅池任务完成 → wait-l2', { jobId, taskId: t.taskId, bookName: t.bookName, fgId, mark: t.l1.mark });
          }
        }
      }
      if (t.state === 'failed') { t.finishedAt = iso(); log('error', '宜阅池任务失败', { jobId, taskId: t.taskId, bookName: t.bookName, msg: t.errorMsg }); }
    }
    commitPoolChunk(byBatch, chunk); // 存前重新 load（防旧快照覆盖他人进度）
    log('info', '宜阅池作业结束', { jobId, exit: r.code, timeout: r.timeout, rows: rows ? rows.length : null });
  } catch (e) {
    log('error', '宜阅池作业异常', { jobId, err: String(e && e.stack || e) });
    try { // 异常兜底：块内 running 任务标 failed（禁自动重跑）
      for (const c of chunk) {
        if (!byBatch.has(c.batchId)) byBatch.set(c.batchId, loadBatch(c.batchId));
        const b = byBatch.get(c.batchId);
        const t = b.tasks.find(x => x.taskId === c.task.taskId);
        if (t && t.state === 'running-l1') { t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:pool:exception'; t.finishedAt = iso(); }
      }
      commitPoolChunk(byBatch, chunk);
    } catch {}
  } finally {
    releaseL1('yypool');
    poolDispatching = false;
    schedule();
  }
}

// ───────────────────────── L1·七猫聚合池（GW_QM_POOL 缺省开，2026-10-14 二期作者令） ─────────────────────────
// 聚合 ≤QM_POOL_SIZE(3) 本 wait-l1 七猫任务 → qm-pool --file（克隆实例 9244-9246 并行 qm-run1，定档3）→ 末行 JSON 按书名回写。
// 锁：qmpool 组 maxSlot=1（固定端口防撞，跨批全局仅 1 池）+ cost 权重占全局信号量；关(GW_QM_POOL=0)=原 9230 逐任务路。
// 超时：ceil(n/POOL)×GW_QM_TIMEOUT+90s；dry 强制 QM_NO_SUBMIT；真批注入 QM_SUBMIT=1（与单本跑手语义一致）。
// 池互斥：与宜阅池同刻只跑一个（dispatch 侧判断），防 6 实例撞 5 档运存红线。
function parseQmPoolOutput(stdout) {
  // qm-pool 末行=结构化 JSON 数组（与 yy-pool 同构），复用同一解析口径
  return parseYyPoolOutput(stdout);
}

let qmPoolDispatching = false;
let qmPoolJobSeq = 0;

function dispatchQmPool() {
  if (qmPoolDispatching || poolDispatching) return; // 池互斥：宜阅池在跑则本轮让路
  const POOL_SIZE = QM_POOL_SIZE;
  const batches = activeBatches().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const cands = [];
  for (const b of batches) for (const t of b.tasks) {
    // 2026-10-24 两链拆分：**nb 链不进池**——池按书名去重/回写，同书 std+nb 两条会互抢一条结果（同 FG=假拆链），
    //   且池的 env 无 L1_CHAIN（runQmPoolJob 只传 QM_POOL_*）→ nb 会拿常规充值建链。故 nb 走普通 runL1（带 L1_CHAIN=nb）。
    //   2026-10-26 串档修复（batch-20261026-2141）：过滤收紧 === 'A'（同 yy 池口径，聚合池只跑 A）；
    //   旧 `!== 'B'` 放行 C/D → 池实例（9244-9246=.qimao-profile A 登录态克隆）+ env 无 ACCOUNT → C 书建到 A 账号。
    if (t.state === 'wait-l1' && !t._acquiring && t.account === 'A' && t.chain !== 'nb' && getPlatformKey(t.l1spec) === 'qm') cands.push({ batchId: b.batchId, task: t });
  }
  if (!cands.length) return;
  const chunk = []; const names = new Set();
  for (const c of cands) {
    if (chunk.length >= POOL_SIZE) break;
    if (names.has(c.task.bookName)) continue; // 块内同名去重（回写按书名；重名任务留待下块）
    chunk.push(c); names.add(c.task.bookName);
  }
  if (!chunk.length) return;
  qmPoolDispatching = true;
  for (const c of chunk) c.task._acquiring = true;
  const jobId = `qmpool-${++qmPoolJobSeq}-${Date.now()}`;
  log('info', '七猫池聚合派发', { jobId, n: chunk.length, books: chunk.map(c => c.task.bookName) });
  acquireL1Async('qmpool', { taskId: jobId, bookName: `七猫池×${chunk.length}`, batchId: chunk[0].batchId })
    .then(() => { void runQmPoolJob(jobId, chunk, POOL_SIZE); })
    .catch(e => {
      qmPoolDispatching = false;
      for (const c of chunk) delete c.task._acquiring;
      log('error', '七猫池取锁失败', { jobId, err: String(e && e.message || e) });
    });
}

async function runQmPoolJob(jobId, chunk, poolSize) {
  const books = chunk.map(c => c.task.bookName);
  const rounds = Math.ceil(books.length / poolSize);
  const timeoutMs = rounds * (platformTimeout.qm ?? platformTimeout.default) * 1000 + 90000;
  const inputFile = path.join(TMP, `qm-pool-input-${jobId}.json`);
  const byBatch = new Map();
  try {
    // 标 running-l1（按批分组一次 load/save）
    for (const c of chunk) {
      if (!byBatch.has(c.batchId)) byBatch.set(c.batchId, loadBatch(c.batchId));
      const b = byBatch.get(c.batchId);
      const t = b.tasks.find(x => x.taskId === c.task.taskId);
      if (!t) continue;
      t.state = 'running-l1'; t.phase = 'l1-pool'; t.phaseStartedAt = now();
      if (!t.startedAt) t.startedAt = iso();
      t.poolJob = jobId;
    }
    for (const b of byBatch.values()) saveBatch(b);

    fs.writeFileSync(inputFile, JSON.stringify(books));
    const env = { ...process.env, ACCOUNT: 'A', QM_POOL_SIZE: String(poolSize), QM_POOL_TIMEOUT: String(Math.max(60000, timeoutMs - 30000)) }; // 2026-10-26 防御闸：同 yy 池，显式钉 ACCOUNT=A（batch-20261026-2141 C 七猫串档根因之一）
    if (CFG.dry) { env.QM_NO_SUBMIT = '1'; delete env.QM_SUBMIT; }
    else { env.QM_SUBMIT = '1'; delete env.QM_NO_SUBMIT; }
    log('info', '七猫池启动', { jobId, n: books.length, timeoutMs, dry: CFG.dry });
    const r = await runChild(process.execPath, [path.join(RUNNER, 'qm-pool.mjs'), '--file', inputFile], {
      env, timeout: timeoutMs, key: jobId, label: 'L1/qm-pool',
    });
    const rows = parseQmPoolOutput(r.stdout);
    const byBook = new Map((rows || []).map(x => [x.book, x]));

    // 逐本回写（池部分失败不影响已成功本；与 l1 契约语义一致）
    for (const c of chunk) {
      const b = byBatch.get(c.batchId);
      const t = b && b.tasks.find(x => x.taskId === c.task.taskId);
      if (!t) continue;
      const row = byBook.get(t.bookName);
      t.exitCode = r.timeout ? null : (row ? row.code : null);
      if (r.stdout) t.outTail = tail(r.stdout, 1500);
      if (r.stderr) t.errTail = tail(r.stderr, 1500);
      if (r.timeout) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'timeout:L1';
      } else if (!row) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = `l1:pool:exit${r.code}:no-result`;
      } else if (row.code !== 0) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = `l1:pool:exit${row.code}` + (row.err ? ` | ${tail(row.err, 300)}` : '');
      } else if (!row.contract || !Object.keys(row.contract).length) {
        t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:output-parse-fail';
      } else {
        const ct = row.contract;
        const fgId = ct['推广ID'] || ct['推广链接ID'] || '';
        const dry = !!ct['未提交'];
        if (!dry && !fgId) {
          t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:missing-FG';
        } else {
          t.namingCode = withNbPrefix(ct['命名码'] || '', t.tag); t.fgId = fgId; t.promoteUrl = ct['推广链接'] || ''; // 2026-10-24 含NB变体→命名码加 NB 前缀
          t.l1 = { firstPaid: ct['首个付费章'] != null ? ct['首个付费章'] : null, mark: ct['标号'], gender: '', dry };
          // 2026-11-03 L2 冻结（AB 含 NB）：池路同口径直达 await-verify（七猫池只收 A，见 cands 过滤）
          if (['A', 'B'].includes(t.account || 'A')) {
            t.state = 'await-verify'; t.phase = 'l2-skipped'; t.phaseStartedAt = now();
            log('info', '七猫池任务完成 → L2 冻结跳过（AB·2026-11-03）→ await-verify', { jobId, taskId: t.taskId, bookName: t.bookName, fgId });
          } else {
            t.state = 'wait-l2'; t.phase = 'l2-queued';
            log('info', '七猫池任务完成 → wait-l2', { jobId, taskId: t.taskId, bookName: t.bookName, fgId, mark: t.l1.mark });
          }
        }
      }
      if (t.state === 'failed') { t.finishedAt = iso(); log('error', '七猫池任务失败', { jobId, taskId: t.taskId, bookName: t.bookName, msg: t.errorMsg }); }
    }
    commitPoolChunk(byBatch, chunk); // 存前重新 load（防旧快照覆盖他人进度）
    log('info', '七猫池作业结束', { jobId, exit: r.code, timeout: r.timeout, rows: rows ? rows.length : null });
  } catch (e) {
    log('error', '七猫池作业异常', { jobId, err: String(e && e.stack || e) });
    try { // 异常兜底：块内 running 任务标 failed（禁自动重跑）
      for (const c of chunk) {
        if (!byBatch.has(c.batchId)) byBatch.set(c.batchId, loadBatch(c.batchId));
        const b = byBatch.get(c.batchId);
        const t = b && b.tasks.find(x => x.taskId === c.task.taskId);
        if (t && t.state === 'running-l1') { t.state = 'failed'; t.phase = 'l1'; t.errorMsg = 'l1:pool:exception'; t.finishedAt = iso(); }
      }
      commitPoolChunk(byBatch, chunk);
    } catch {}
  } finally {
    releaseL1('qmpool');
    qmPoolDispatching = false;
    schedule();
  }
}

// ───────────────────────── L2（ocean-add.mjs） ─────────────────────────
async function runL2(batchId, taskId) {
  const key = `${batchId}/${taskId}`;
  try {
    const batch = loadBatch(batchId);
    const t = batch.tasks.find(x => x.taskId === taskId);
    if (!t) return;
    // 2026-11-02 作者令「L2大改」：AB 常规不再小说入库；**2026-11-03 作者令扩为「AB 常规和 NB L2 冻结」**——
    //   guard 从 `chain!=='nb'` 放宽为「account∈{A,B} 即跳」（nb 链一并冻结，双保险：上游 L1 转段已直达 await-verify，
    //   此处兜住 resume/补跑/池回写等仍进 wait-l2 的路径）。漫剧库已预铺、旧版库不再入书。
    //   C/D 账号不在本令范围（不在 ['A','B'] 白名单 → 照旧入库+回查）。
    if (['A', 'B'].includes(t.account || 'A')) {
      const bS = loadBatch(batchId); const tS = bS.tasks.find(x => x.taskId === taskId);
      if (tS) { tS.state = 'await-verify'; tS.phase = 'l2-skipped'; tS.phaseStartedAt = now(); saveBatch(bS); }
      log('info', 'L2 跳过（AB 全链含 NB 冻结·作者令 2026-11-03）→ await-verify', { batchId, taskId });
      return;
    }
    // A侧NB旧版库（2026-10-29 作者令）：NB 与 std 不同库 → A+NB 不再等 std 兄弟跳过，照常自己入库；
    //   B侧NB仍与 std 同库，保留等 std 跳过。nbReuse（库中已有同名→复用）仍适用于旧版库重复纪律。
    // NB 链旧版库路由（2026-10-30 晚 B 接线放开，原「只认 A」写死致 B+NB L2 入错库）：按任务账号查表
    const isANb = t.chain === 'nb' && ['A', 'B'].includes(t.account || 'A');
    const nbSpec = (t.account || 'A') === 'B' ? { lib: LIB_NB_B, name: GOODS_LIB_NB.B, port: '9287' } : { lib: LIB_NB_A, name: GOODS_LIB_NB.A, port: '9286' };
    // 2026-10-31 P4+P5：L2 分片选口——一类 B=['9287','9288'] 按 taskId 数字轮转（奇偶均匀，每口≈全局 slots/2 并行）；
    //   其余账号/档位 l2OceanPorts=portsFor 单口 → l2Port=该口，行为零扰动。
    const _l2ps = l2OceanPorts(normAcc(t.account), normTier(t.tier));
    const l2Port = _l2ps[(Number(String(taskId).replace(/\D/g, '')) || 0) % _l2ps.length];
    if (t.chain === 'nb' && !isANb) {
      const sibId = String(taskId).replace(/-nb$/, '-std');
      // 2026-10-24 修复（batch-20261024-1520 / -1521 实证，28 本全灭 l2:std-sibling-timeout(180s)）：
      //   单组关键词 `NB` 不拆分 → chain='nb' 但 taskId 无 -nb 后缀 → sibId===taskId **自匹配到自己**，
      //   等自己进 await-verify/success 永不可达 → 90×2s=180s 超时全批死锁。
      //   判据：taskId 不以 -nb 结尾 = 无 std 兄弟 → 走下方「照常入库」既定兜底（原注释语义）。
      const sib = sibId !== taskId ? batch.tasks.find(x => x.taskId === sibId && x.bookName === t.bookName) : null;
      if (sib) {
        for (let i = 0; i < 90; i++) {
          const s = loadBatch(batchId).tasks.find(x => x.taskId === sibId);
          if (s && ['await-verify', 'success'].includes(s.state)) {
            const b2 = loadBatch(batchId); const tk = b2.tasks.find(x => x.taskId === taskId);
            tk.state = 'await-verify'; tk.phase = 'verify-queued'; tk.phaseStartedAt = now(); saveBatch(b2);
            log('info', 'L2 跳过（同书 std 链已入库）', { batchId, taskId, sibState: s.state });
            return;
          }
          if (s && s.state === 'failed') {
            const b2 = loadBatch(batchId); const tk = b2.tasks.find(x => x.taskId === taskId);
            tk.state = 'failed'; tk.phase = 'l2'; tk.errorMsg = 'l2:std-sibling-failed'; tk.finishedAt = iso(); saveBatch(b2);
            log('error', 'L2 兄弟(std)任务失败 → 本任务同失败', { batchId, taskId });
            return;
          }
          await new Promise(r => setTimeout(r, 2000));
        }
        const b2 = loadBatch(batchId); const tk = b2.tasks.find(x => x.taskId === taskId);
        tk.state = 'failed'; tk.phase = 'l2'; tk.errorMsg = 'l2:std-sibling-timeout(180s)'; tk.finishedAt = iso(); saveBatch(b2);
        log('error', 'L2 等 std 兄弟超时', { batchId, taskId });
        return;
      }
      // 没有 std 兄弟（异常：拆分只给 nb 时不该发生）→ 照常入库，不静默跳过
    }
    t.state = 'running-l2'; t.phase = 'l2'; t.phaseStartedAt = now();
    saveBatch(batch);
    const l1 = t.l1 || {};
    log('info', 'L2 开始', { batchId, taskId, firstPaid: l1.firstPaid, mark: l1.mark });

    if (l1.firstPaid == null || l1.mark == null) {
      const b2 = loadBatch(batchId);
      const task = b2.tasks.find(x => x.taskId === taskId);
      task.state = 'failed'; task.phase = 'l2'; task.errorMsg = 'l1:no-params(首个付费章/标号缺失)'; task.finishedAt = iso();
      saveBatch(b2);
      log('error', 'L2 入参缺失', { batchId, taskId });
      return;
    }
    const env = {
      ...process.env,
      // 男女频显式透传（2026-10-14 知乎批补 B2）：契约「男频」→男；「女频」→女。
      // 不透则回 ocean-add 的 OCEAN_GENDER||LEDGER_GENDER：缺省女频没错，但书名与掌阅/宜阅账本撞名会被带成男频
      ...(String(l1.gender || '').includes('男') ? { OCEAN_GENDER: '男' }
        : String(l1.gender || '').includes('女') ? { OCEAN_GENDER: '女' } : {}),
      // 版权方=书单平台名（2026-10-23 作者令）：按平台 key 注入中文名，ocean-add 白名单硬校验。
      // key=default（未知 runner）→ 不注入 → 跑手 exit 1 停问呈报，禁猜平台名兜底。
      ...(PLATFORM_CN[getPlatformKey(t.l1spec)] ? { OCEAN_PLATFORM: PLATFORM_CN[getPlatformKey(t.l1spec)] } : {}),
      // 2026-10-26 作者授权「删不掉，重复建链」：同名重复放行位按任务透传（缺省不传=重复纪律照旧拦）。
      //   ocean-add 现成逃生口 ALLOW_DUP=1（放行并注「重复行由作者手删」）；从 l1spec.env 取，
      //   仅透传该白名单键，不整包合并 l1.env（防 DZ_*/QM_* 等 L1 专用变量漏进 L2）
      ...(String((t.l1spec && t.l1spec.env && t.l1spec.env.ALLOW_DUP) || '') === '1' ? { ALLOW_DUP: '1' } : {}),
      // 任务级 dry（L1 冒烟未提交）与网关 dry 同权：L2 走 DRY 零写入（2026-10-13）
      ...(CFG.dry || l1.dry ? { DRY: '1' } : {}),
      // 2026-10-15 作者令「回查后移批末」：L2 保存即退（每本省 60s 干等+回查轮），
      // 入库回查改由批末 doVerify 统一补差等待后 ocean-verify 全批回查
      // （SKIP_CHECK=ocean-add 现成位，2026-09-29 裁决「回查延后按批统一做」；runL2 不解析 stdout 零契约风险）
      SKIP_CHECK: '1',
      // 2026-10-16 双账号：B 书入 B 巨量内容库（ACCOUNT/OCEAN_PORT 分档，ocean-add 自选 ocean-env-b.json）
      // 2026-10-21 一类档：TIER 恒注入 + OCEAN_PORT 按 档位×账号（一类 A=9286/B=9287），ocean-add 内另有 libId 硬校验
      ...accEnv(t.account || 'A', normTier(t.tier)),
      // A/B侧NB二阶段恒入各自旧版库（2026-10-29 作者令 A；2026-10-30 晚 B 接线）：显式 OCEAN_LIB 覆盖 env 文件里的智擎 libId
      // 2026-10-29 端口硬口径：A+NB 恒一类口 9286；B+NB 恒 9287（显式钉死防 tier 误落二类口）
      ...(isANb ? { OCEAN_LIB: nbSpec.lib, OCEAN_LIB_NAME: nbSpec.name, OCEAN_PRICE_TIER: '超超小' } : {}), // 2026-11-10 NB 充值档位（单章1/最大10/最小1/推荐4）
      // 2026-10-31 P4+P5：L2 端口统一按分片口注入（覆盖 accEnv/nbSpec 的端口值；NB 旧库口径只差 libId，端口同分片）
      OCEAN_PORT: String(l2Port),
    };
    // 端口按需：按分片口探活拉起（一类 B=9287/9288、A=9286、二类 9224/9264、C=9304；拉不起 → L2 failed 呈报）
    try { await ensurePort(Number(l2Port)); }
    catch (e) {
      const bE = loadBatch(batchId); const tE = bE.tasks.find(x => x.taskId === taskId);
      if (tE) { tE.state = 'failed'; tE.phase = 'l2'; tE.exitCode = null; tE.errorMsg = 'l2:ensure-port:' + String(e && e.message || e).slice(0, 160); tE.finishedAt = iso(); saveBatch(bE); }
      log('error', 'ensure-port 失败(ocean)', { batchId, taskId, err: String(e && e.message || e) });
      return;
    }
    const r = await runChild(process.execPath, [
      path.join(RUNNER, 'ocean-add.mjs'), t.bookName, String(l1.firstPaid), String(l1.mark),
    ], { env, timeout: CFG.l2Timeout * 1000, key, label: 'L2/ocean-add' });

    const b2 = loadBatch(batchId);
    const task = b2.tasks.find(x => x.taskId === taskId);
    if (!task) return;
    task.exitCode = r.timeout ? null : r.code;
    if (r.timeout) {
      task.state = 'failed'; task.phase = 'l2'; task.errorMsg = 'timeout:L2';
      log('error', 'L2 超时熔断', { batchId, taskId });
    } else if (r.code === 0) {
      // 2026-10-31 P1 修（作者令优化时间）：exit0 里 ocean-add「重复跳过」（12h 窗口内同名已入库）
      //   不算真建行 → 不写 l2DoneAt（复用本也写当前时间=全复用批白等 60s settle 的病根）。
      const l2Reuse = /重复跳过|库中已有同名/.test(String(r.stderr || ''));
      task.state = 'await-verify'; task.phase = l2Reuse ? 'l2-reused' : 'l2-done';
      if (!l2Reuse) task.l2DoneAt = iso(); // 仅真建行写补差计时（verify 成功后不覆盖 finishedAt）
      log('info', l2Reuse ? 'L2 跳过（12h 窗口内同名已入库，复用行）→ await-verify' : 'L2 完成 → await-verify', { batchId, taskId });
    } else {
      // 2026-10-26 nb 链兜底（作者令「补L2，L4」批实测）：**独立 NB 补批**（同批没有 -std 兄弟）时，
      //   L2 会被「库中已有同名商品行（12h 窗口内）」的去重纪律拦下——那正是 std 链刚入的同一行。
      //   两链口径本就是「nb 不重复入库」→ 此处视为**复用**：直接推进 verify，不判失败、不重复建行。
      const nbReuse = t.chain === 'nb' && /库中已有同名|重复/.test(String(r.stderr || ''));
      if (nbReuse) {
        task.state = 'await-verify'; task.phase = 'l2-reused'; // P1：复用不写 l2DoneAt（不计 settle）
        log('info', 'L2 跳过（nb 链复用 std 已入库的同名商品行）', { batchId, taskId });
      } else {
        task.state = 'failed'; task.phase = 'l2';
        task.errorMsg = `l2:exit${r.code}` + (r.stderr ? ` | ${tail(r.stderr)}` : '');
        log('error', 'L2 失败', { batchId, taskId, code: r.code, err: tail(r.stderr, 200) });
      }
    }
    if (task.state === 'failed') task.finishedAt = iso();
    saveBatch(b2);
    // ── 2026-10-29 新阶段：A+NB 每本 L2 入库成功后串行提「旧版微信小程序」资产 ──
    //   仅 chain=nb 且 acc=A|B（2026-10-30 晚 B 接线放开；wxappGhOf 已按账号分流 B 表）且平台在 WXAPP_GH[_B] 表；
    //   不在表 → 跳过记 warn 不阻塞；单本失败记 t.wxapp 状态（phase=wxapp）但不中断整批、不回滚 L2 成果。
    //   只挂 L2 exit 0 真入库路径：原「nbReuse 不提」已放开（2026-10-31 F3 修）——ocean-wxapp 已带
    //   EBP 查重复用（dup-hit→skip 不重复建资产，幂等安全），且补跑批走 nbReuse 时正需它回捕
    //   instanceId 供 L4 CL_MINIAPP_IID 逃生口用（防创量快照停更期 remark 匹配必 miss）。
    //   2026-10-31 P2 改：await runWxapp（串行阻塞）→ queueWxapp 异步入池（并发 GW_WXAPP_CONC=3），
    //   verify 不依赖 wxapp；runStage4 入口 wxappDrain 排空后才生成 stage4-input（iid 已就位）。
    if (task.state === 'await-verify' && !r.timeout && (r.code === 0 || task.phase === 'l2-reused') && t.chain === 'nb' && ['A', 'B'].includes((t.account || 'A'))) {
      queueWxapp(batchId, taskId);
    }
    if (CFG.batchTimeout) {
      const b3 = loadBatch(batchId);
      const elapsed = (now() - Date.parse(b3.createdAt)) / 1000;
      if (elapsed > CFG.batchTimeout) log('error', '整批超时告警（不终止后台任务）', { batchId, elapsedSec: Math.round(elapsed) });
    }
    schedule();
  } finally {
    l2Busy.delete(key);
    schedule();
  }
}

// ───────────────────────── 2026-10-29 新阶段：A+NB 旧版微信小程序资产（L2 入库成功后逐本） ─────────────────────────
// 路径：资产→小程序/小游戏→微信小程序→添加资产→添加旧版微信小程序（create-edit 表单，实录 wxapp-clicks.jsonl 复刻）。
// 表单：主体=武汉六月传媒科技有限公司经开区第二分公司、类型=小说、细分=都市社会-都市生活、
//       原始ID/名称=平台查表 WXAPP_GH、路径参数=promoteUrl 原样、备注=超超小-汪自立-<书名>。
// A+NB|B+NB 生效（2026-10-30 晚 B 接线放开）；端口按账号钉死（A=9286、B=9287 一类口）。
// 状态记 t.wxapp（ok/fail/skip）；单本失败不置任务 failed、不中断整批（L2 成果保留）。
async function runWxapp(batchId, taskId) {
  const key = `${batchId}/${taskId}#wxapp`;
  try {
    let batch = loadBatch(batchId);
    let t = batch.tasks.find(x => x.taskId === taskId);
    if (!t) return;
    const platCn = PLATFORM_CN[getPlatformKey(t.l1spec)];
    const accT = (t.account || 'A'); // 任务账号（网关进程 env 的 acc 是机器维度，不可用）
    const wx = wxappGhOf(platCn, accT);
    if (!wx) {
      t.wxapp = { status: 'skip', reason: `platform-not-in-table:${platCn || getPlatformKey(t.l1spec)}`, at: iso() };
      saveBatch(batch);
      log('warn', 'wxapp 跳过（平台不在 WXAPP_GH 表）', { batchId, taskId, platform: platCn || getPlatformKey(t.l1spec) });
      return;
    }
    // P2：不再改写 state/phase（保持 await-verify——异步化后若 verify 已判该本 failed，改回会复活死本）
    // 2026-10-31 RCA 根治（A批 t05-nb/t09-nb 七猫 NB「缺书名或 promoteUrl」→ 资产没建上 → L4 cl-std-nb
    //   旧版列表 remark 匹配 miss exit1「先跑 ocean-wxapp」实锤）：七猫 L1 契约本就无「推广链接」
    //   （qm-run1/qm-pool 只出推广链接ID），本阶段 promoteUrl 恒空 → ocean-wxapp 必缺参失败（t05/t09 wxapp fail
    //   exit2 逐字在案）。修：promoteUrl 为空且平台在 L4_PLATFORM_MAP → 先走 L4 同款 path-fetch **单本补取**
    //   （占平台锁组与 L1 互斥、按需拉端口），拿到再写输入——七猫 NB 下次自动建上资产（stdout 回捕
    //   instanceId → CL_MINIAPP_IID EBP 逃生口同链生效）。补取失败=照旧缺参失败记 t.wxapp（不更坏）。
    if (!t.promoteUrl) {
      const pName0 = String(t.namingCode || '').match(/-P(.+?)-PF/);
      const pKey0 = pName0 ? (L4_PLATFORM_MAP[pName0[1]] || '') : '';
      if (pKey0) {
        const gKey0 = lockKeyOf(pKey0, accT);
        let got0 = false;
        try { await acquireL1Async(gKey0, { taskId: `wxapp-path-${batchId}`, bookName: 'wxapp取数×1', batchId }); got0 = true; } catch {}
        if (got0) {
          try {
            for (const p of portsFor(pKey0, accT, String(t.tier || '1'))) await ensurePort(p);
            const r0 = await runChild(process.execPath, [path.join(RUNNER, 'path-fetch.mjs'), pKey0, '--books', JSON.stringify([{ taskId: t.taskId, bookName: t.bookName, linkId: t.fgId || '' }])], {
              env: { ...process.env, ...accEnv(accT, String(t.tier || '1')) }, timeout: 180 * 1000, label: `wxapp/path-fetch-${pKey0}`, key: `wxapppath/${batchId}/${t.taskId}`,
            });
            const ls0 = String(r0.stdout || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
            let out0 = null; for (let i = ls0.length - 1; i >= 0 && !out0; i--) { try { out0 = JSON.parse(ls0[i]); } catch {} }
            const hit0 = ((out0 && out0.results) || []).find(x => x.taskId === t.taskId);
            if (hit0 && hit0.promoteUrl) { t.promoteUrl = hit0.promoteUrl; saveBatch(batch); log('info', 'wxapp 前补取 promoteUrl 成功', { batchId, taskId, platform: pKey0, len: t.promoteUrl.length }); }
            else log('warn', 'wxapp 前补取 promoteUrl 未中（照旧缺参失败）', { batchId, taskId, platform: pKey0, err: (hit0 && hit0.err) || ('exit' + r0.code) });
          } catch (e) { log('warn', 'wxapp 前补取 promoteUrl 异常（照旧缺参失败）', { batchId, taskId, err: String(e && e.message || e).slice(0, 120) }); }
          finally { releaseL1(gKey0); }
        }
      }
    }
    const inputFile = path.join(TMP, `wxapp-input-${batchId}-${taskId}.json`);
    fs.writeFileSync(inputFile, JSON.stringify([{ bookName: t.bookName, promoteUrl: t.promoteUrl, platform: platCn }], null, 1));
    // 巨量口按账号×档位（A 一类=9286、B 一类=9287；NB 链现恒一类档，缺省 9286 兜底）
    const wxPort = accT === 'B' ? 9287 : 9286;
    try { await ensurePort(wxPort); }
    catch (e) {
      const bE = loadBatch(batchId); const tE = bE.tasks.find(x => x.taskId === taskId);
      if (tE) { tE.wxapp = { status: 'fail', reason: `ensure-port:${wxPort}:` + String(e && e.message || e).slice(0, 120), at: iso() }; saveBatch(bE); }
      log('error', `wxapp ensure-port ${wxPort} 失败（记状态不中断）`, { batchId, taskId, err: String(e && e.message || e) });
      return;
    }
    const r = await runChild(process.execPath, [path.join(RUNNER, 'ocean-wxapp.mjs'), '--file', inputFile], {
      // 2026-10-30 修：必须注入任务 ACCOUNT/TIER——漏注入时子进程 acc() 缺省='A' → B 侧备注/表查全落 A（备注「汪自立」实锤）
      env: { ...process.env, OCEAN_PORT: String(wxPort), ACCOUNT: accT, TIER: String(t.tier || '1'), ...(CFG.dry ? { DRY: '1' } : {}) },
      timeout: 300 * 1000, key, label: 'wxapp/ocean-wxapp',
    });
    const b2 = loadBatch(batchId);
    const task = b2.tasks.find(x => x.taskId === taskId);
    if (!task) return;
    // P2：不改写 task.state/phase（异步化：verify 可能已先行判该本 failed，改回=复活死本）；只落 t.wxapp
    // 2026-10-31 F3 修（batch-20261030-2256 RCA 实锤：创量快照 10-29 22:50 后停更，新建实例
    //   不进 list → cl-std-nb 按 remark 匹配必 miss）：从 stdout 解析 instanceId 落任务，
    //   L4 逐本透传 CL_MINIAPP_IID → cl-std-nb 走 EBP 逃生口（EBP 回查真值绑定放行）。
    const _wxout = String(r.stdout || '') + '\n' + String(r.stderr || '');
    const iidM = _wxout.match(/instanceId=(\d{6,})/) || _wxout.match(/已有实例\s+(\d{6,})/);
    const wxappRec = iidM ? { instanceId: iidM[1] } : {};
    if (r.timeout) task.wxapp = { status: 'fail', reason: 'timeout', at: iso() };
    else if (r.code === 0) task.wxapp = { status: 'ok', ...wxappRec, at: iso() };
    else task.wxapp = { status: 'fail', reason: `exit${r.code}` + (r.stderr ? ` | err:${tail(r.stderr, 160)}` : '') + (r.stdout ? ` | out:${tail(r.stdout, 240)}` : ''), at: iso() };
    saveBatch(b2);
    log(task.wxapp.status === 'ok' ? 'info' : 'error', `wxapp ${task.wxapp.status}`, { batchId, taskId, bookName: task.bookName, platform: platCn, detail: task.wxapp.reason || '' });
    try { fs.unlinkSync(inputFile); } catch {}
  } catch (e) {
    try {
      const bE = loadBatch(batchId); const tE = bE.tasks.find(x => x.taskId === taskId);
      if (tE) { tE.wxapp = { status: 'fail', reason: 'exception:' + String(e && e.message || e).slice(0, 120), at: iso() }; saveBatch(bE); }
    } catch {}
    log('error', 'wxapp 异常（记状态不中断）', { batchId, taskId, err: String(e && e.message || e).slice(0, 160) });
  } finally {
    schedule();
  }
}

// ───────────────────────── 阶段4（方案A 2026-10-13）：verify 后自动续跑创量存策略 ─────────────────────────
// 链路：verify 成功任务 → promoteUrl 空先 path-fetch（占锁组互斥）→ cl-stage4-pool 并行 cl-run4 →
//   ok 记 t.l4.strategyId；fail 转 failed/phase=stage4（L1-L2 成果保留，进 errorRecords 禁自动重跑）。
// 冒烟：GW_L4_NO_SAVE=1 → CL_NO_SAVE=1（cl-run4 做完 VAR 不保存策略）。幂等：batch.stage4.status==='done' 跳过。
// ⚠️ 边锋 故意不加（2026-10-19，同番茄/九州口径；原名掌心）：sw-api.mjs 契约恒带推广链接
//    （launchPage 以 pages/ 开头）→ 永不走 path-fetch；缺链接报「未知平台:边锋」即停问，不猜。
//    同理 番茄/九州 亦不在表内（见 CLAUDE.md 各平台备注）。
const L4_PLATFORM_MAP = { 点众: 'dz', 七猫: 'qm', 宜阅: 'yiyue', 掌阅: 'gaia', 知乎: 'zh' };

function parseStage4Output(stdout) {
  const lines = String(stdout || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('['));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const a = JSON.parse(lines[i]); if (Array.isArray(a)) return a; } catch {}
  }
  return null;
}

// 2026-10-22 作者令（方案二）：L4 统一经 kickStage4 异步触发 + 同批互斥。
//   病灶1：verify handler 同步 await runStage4 → 单次 HTTP 超过调用方（子代理 curl/bash）耐心被杀 →
//         子代理重调 verify 撞幂等回放拿到 stage4=null 旧照误判（0022 批实锤）。
//   病灶2：verify=done 后 runStage4 幂等短路 → L4 半途死（2026-10-22 WSL 重启杀掉 0022 的 L4）
//         永远补不回来 → 现「stage4 未 done 就续跑」，cands 已排除有 strategyId 的本（留新删旧加固），绝不重复建策略。
const stage4Running = new Set();
// 2026-10-30 stage4 僵尸自愈（batch-20261030-1422-a 实锤：机器重启后磁盘 stage4.status='running' 而池已死，
//   stage4Wait 恒 running等到超时、verify 幂等回放又不触发）——每批每进程至多自愈一次，防循环踢。
const stage4Healed = new Set();
function kickStage4(batchId, why) {
  if (stage4Running.has(batchId)) { log('info', 'L4 已在跑（互斥）', { batchId, why }); return; }
  stage4Running.add(batchId);
  log('info', 'L4 异步触发', { batchId, why });
  runStage4(batchId)
    .catch(e => log('error', 'L4 异步异常', { batchId, err: String(e && e.stack || e).slice(0, 400) }))
    .finally(() => { stage4Running.delete(batchId); try { schedule(); } catch {} });
}

async function runStage4(batchId) {
  let batch = loadBatch(batchId);
  if (batch.stage4 && batch.stage4.status === 'done') { log('info', 'L4 已固化跳过（幂等）', { batchId }); return; }
  // P2（2026-10-31）：等本批 wxapp 队列排空——stage4-input 生成依赖 t.wxapp.instanceId（CL_MINIAPP_IID），
  //   异步池化后 verify 可能先收口，L4 必须在此 drain；超时 10min 上限兜底放行（iid 缺失本走 remark 兜底=旧行为不更坏）
  await wxappDrain(batchId, 600000);
  // 落盘 running 态：中途崩溃/重启后磁盘可见，resume 批走「未 done 续跑」自然接管（入口幂等由上方 done 闸保证）
  batch.stage4 = { status: 'running', total: 0, ok: 0, fail: 0, at: iso() };
  saveBatch(batch);
  // 2026-10-17 作者令「留新删旧」后加固幂等：候选排除已有 sid 的本（防部分失败补跑时整批重复建策略——
  //   上一轮 t1/t6/t10 补跑把已成功的 7 本又建了第二条策略 34155-34164，教训固化在此）
  const cands = batch.tasks.filter(t => t.state === 'success' && t.fgId && t.namingCode && !(t.l4 && t.l4.strategyId));
  if (!cands.length) {
    batch.stage4 = { status: 'skip', total: 0, ok: 0, fail: 0, at: iso() };
    saveBatch(batch);
    log('info', 'L4 无可跑任务（无 FG/命名码）跳过', { batchId });
    return;
  }
  log('info', 'L4 开始', { batchId, n: cands.length, noSave: CFG.l4NoSave });

  // 1) path-fetch：promoteUrl 为空的按平台分组取数（占锁组，与 L1 互斥）
  const need = cands.filter(t => !t.promoteUrl);
  const byPlatform = {};
  for (const t of need) {
    const pName = (t.namingCode.match(/-P(.+?)-PF/) || [])[1] || '';
    const pKey = L4_PLATFORM_MAP[pName] || '';
    if (!pKey) { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = `l4:path-fetch:未知平台:${pName}`; t.finishedAt = iso(); continue; }
    // 2026-10-16 双账号：按 平台×账号 分组取数（B 走 B 端口/凭据，锁与 L1 的 B 组同键互斥）
    // 2026-10-21 一类档：**锁键仍只按 平台×账号**（一、二类共用同一平台登录号与端口，必须继续串行），
    //   但**执行键再按档细分**——一类 B 的小程序与二类 B 不同（path-fetch 用 miniappOf 选应用），混跑会查到错应用的表
    const gKey = lockKeyOf(pKey, t.account || 'A');
    const runKey = `${gKey}#t${normTier(t.tier)}`;
    (byPlatform[runKey] = byPlatform[runKey] || { pKey, gKey, acc: t.account || 'A', tier: normTier(t.tier), list: [] }).list.push(t);
  }
  for (const [runKey, { pKey, gKey, acc, tier: tr, list }] of Object.entries(byPlatform)) {
    let got = false;
    try { await acquireL1Async(gKey, { taskId: `l4-path-${batchId}`, bookName: `L4取数×${list.length}`, batchId }); got = true; }
    catch { for (const t of list) { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = 'l4:path-fetch:no-slot'; t.finishedAt = iso(); } }
    if (!got) continue;
    // 端口按需：取数前拉起对应平台账号端口
    try { for (const p of portsFor(pKey, acc, tr)) await ensurePort(p); } // 2026-10-21 档位：点众一类B=9290/9291、二类B=9268/9269（tr 来自上行 byPlatform 分组）
    catch (e) {
      for (const t of list) { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = 'l4:path-fetch:ensure-port:' + String(e && e.message || e).slice(0, 120); t.finishedAt = iso(); }
      releaseL1(gKey); continue;
    }
    try {
      // 2026-10-26 根治（同 path-fetch 分批修）：原 timeout 写死 300s，七猫 42 本分批后总时长必超 →
      //   上层掐死下层、同样全批连坐。改按本数放大（下限 300s、上限 1200s），与实测 5.3s/本对齐。
      const pfTimeoutMs = Math.min(1200, Math.max(300, 45 + list.length * 15)) * 1000;
      const r = await runChild(process.execPath, [path.join(RUNNER, 'path-fetch.mjs'), pKey, '--books', JSON.stringify(list.map(t => ({ taskId: t.taskId, bookName: t.bookName, linkId: t.fgId || '' })))], {
        env: { ...process.env, ...accEnv(acc, tr) }, timeout: pfTimeoutMs, label: `l4/path-fetch-${runKey}`,
        key: `l4path/${batchId}/${runKey}`, // 2026-10-22 方案二补：登记 children → ports/close 守卫可见，防异步 L4 在途时关掉其端口（0045 险些踩中）
      });
      let out = null;
      const lines = String(r.stdout || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
      for (let i = lines.length - 1; i >= 0 && !out; i--) { try { out = JSON.parse(lines[i]); } catch {} }
      const map = new Map(((out && out.results) || []).map(x => [x.taskId, x]));
      for (const t of list) {
        const hit = map.get(t.taskId);
        if (hit && hit.promoteUrl) { t.promoteUrl = hit.promoteUrl; log('info', 'L4 取数成功', { taskId: t.taskId, platform: pKey, len: hit.promoteUrl.length }); }
        else { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = `l4:path-fetch:${(hit && hit.err) || 'exit' + r.code}`.slice(0, 200); t.finishedAt = iso(); }
      }
    } catch (e) {
      for (const t of list) { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = 'l4:path-fetch:exception:' + String(e.message || e).slice(0, 80); t.finishedAt = iso(); }
    } finally { releaseL1(gKey); }
  }

  // 2) 池跑 cl-run4（只跑仍 success 且有 FG+命名码+promoteUrl 的；2026-10-16 按账号分组各跑一池）
  const runnable = batch.tasks.filter(t => t.state === 'success' && t.fgId && t.namingCode && t.promoteUrl && !(t.l4 && t.l4.strategyId));
  const l4failEarly = batch.tasks.filter(t => t.state === 'failed' && t.phase === 'stage4').length;
  if (!runnable.length) {
    batch.stage4 = { status: 'done', total: cands.length, ok: 0, fail: l4failEarly, at: iso() };
    saveBatch(batch);
    log('info', 'L4 无可跑（取数阶段全失败）', { batchId, fail: l4failEarly });
    return;
  }
  const accGroups = {};
  // 2026-10-21 一类档：分组键改 **账号×档位**（同批混一类/二类时，两档模板名/商品库/小程序不同，必须分池各跑各的）
  for (const t of runnable) { const k = `${t.account || 'A'}|${normTier(t.tier)}`; (accGroups[k] = accGroups[k] || []).push(t); }
  let ok = 0, fail = l4failEarly;
  let lastR = null; // 2026-10-16 修：r 作用域在循环内，循环外引用 1048 行必 ReferenceError → verify 收尾 500（2205 批死锁根因）
  for (const [grpKey, list] of Object.entries(accGroups)) {
    const [acc, tr] = grpKey.split('|');
    const inputFile = path.join(TMP, `stage4-input-${batchId}-${acc}-t${tr}.json`);
    // 2026-10-24：每本带 variants（关键词→变体数组，真源 nc.mjs clVariants），池按变体分身逐条建策略
    // 2026-10-29：每本带 bookName（完整书名）→ 池透传 CL_BOOK_FULL → cl-run4 商品匹配用全名，
    //   根治「重生后，她放弃了…」截断名前缀撞多行的 L4 灭因
    // 2026-10-29：A侧NB任务带 libId=旧版库 → 池透传 CL_LIB_ID（std 兄弟不带，仍走 env 文件智擎库）
    // 2026-11-02 作者令「L2大改」：AB **常规**第四阶段商品库改**漫剧库**（A=1966373005821734 抖小-汪自立-漫剧库／
    //   B=2218498600257330 抖小-向子龙-漫剧库，商品行由漫剧库批量预铺、L2 不入库故必须指这里）；
    //   **NB 第四阶段不变**（作者同日裁决「NB第四阶段也不变」→ 仍带旧版库 LIB_NB_*，cl-std-nb 走 libIdNb() 同口径）。
    fs.writeFileSync(inputFile, JSON.stringify(list.map(t => ({
      namingCode: t.namingCode, promoteUrl: t.promoteUrl, tag: t.tag || '', bookName: t.bookName || '',
      variants: clVariants(t.tag),
      // 链×账号 → 商品库透传：2026-11-03 作者令 L2 冻结 + L4 零改写后——
      //   A/B **常规**本不再带 libId/libName（ZERO_RW 不选行，模板预绑商品；漫剧库/智擎库均不读）
      //   A/B **nb** 本照旧带旧版库（NB 路不动·作者令「NB 先不管」；实际 A/B NB 走 cl-std-nb 自带 libIdNb，本字段仅兜底）
      //   C/D 不带（照旧走 env 文件，本就无此字段）
      ...(['A', 'B'].includes((t.account || 'A')) && t.chain === 'nb'
        ? ((t.account || 'A') === 'B'
          ? { libId: LIB_NB_B, libName: GOODS_LIB_NB.B }
          : { libId: LIB_NB_A, libName: GOODS_LIB_NB.A })
        : {}),
      // 2026-10-31 F3 修：wxapp 建成的 instanceId 逐本透传 → 池注入 CL_MINIAPP_IID →
      //   cl-std-nb 快照停滞期走 EBP 逃生口，不再依赖创量 list remark 匹配（停更=必 miss）
      ...(t.chain === 'nb' && t.wxapp && t.wxapp.instanceId ? { miniIid: String(t.wxapp.instanceId) } : {}),
    }))));
    // 创量端口按需（A=9225 / B=9265，池 #1 复用常驻口；一、二类共用同一创量端口，只差模板名）；拉起失败 → 该组 failed 呈报
    try { await ensurePort(portsFor('cl', normAcc(acc))[0]); }
    catch (e) {
      for (const t of list) { t.state = 'failed'; t.phase = 'stage4'; t.errorMsg = 'l4:ensure-port:' + String(e && e.message || e).slice(0, 120); t.finishedAt = iso(); fail++; }
      log('error', 'ensure-port 失败(创量)', { batchId, acc, tier: tr, err: String(e && e.message || e) });
      continue;
    }
    // TIER 透传给池与 cl-run4（模板前缀 <平台>-<初始网络|苍婕蓉>-、商品库、小程序、E 段全按档取）
    const env = { ...process.env, ACCOUNT: acc, TIER: tr, CL_POOL_TIMEOUT: String(CFG.l4Timeout * 1000), ...(CFG.l4NoSave ? { CL_NO_SAVE: '1' } : {}) };
    const r = await runChild(process.execPath, [path.join(RUNNER, 'cl-stage4-pool.mjs'), '--file', inputFile], {
      env, timeout: (CFG.l4Timeout + 120) * 1000, label: `l4/stage4-pool-${acc}-t${tr}`,
      key: `l4pool/${batchId}/${grpKey}`, // 2026-10-22 方案二补：登记 children → ports/close 守卫可见（0045 B 池 18:06:12 死、close 18:06:15 关掉 9265，差 3 秒踩中此 race）
    });
    lastR = r;
    const rows = parseStage4Output(r.stdout);
    // 2026-10-24 一书多策略：池每本吐 N 行（每变体一行，行带 variant）→ 按命名码归组，
    //   **全部变体 code===0 才算该本成功**；部分成功也把已建 strategyId 记进 l4（禁 resume 自动补跑，
    //   否则重跑会撞同名 → cl-run4 直接 exit 9 拒绝（2026-10-31 废除 v2/v3 续号后不再产生重复策略））→ 该本转 failed 进 errorRecords 呈报作者人工裁决。
    const byNC = new Map();
    for (const x of (rows || [])) { if (!byNC.has(x.namingCode)) byNC.set(x.namingCode, []); byNC.get(x.namingCode).push(x); }
    for (const t of list) {
      const rs = byNC.get(t.namingCode) || [];
      const okRows = rs.filter(x => x && x.code === 0);
      const ids = okRows.map(x => x.strategyId).filter(Boolean);
      if (rs.length && okRows.length === rs.length) {
        // 2026-10-24：A 侧纯 NB 任务被池记为「A侧NB空出」（code 0 无策略）→ 如实透传 skipped，禁伪造成失败
        const skipMsg = ((okRows.find(x => x.skipped) || {}).skipped) || '';
        t.l4 = { strategyId: ids[0] || '', strategyIds: ids, ...(skipMsg ? { skipped: skipMsg } : {}), at: iso() };
        ok++;
      } else {
        const bad = rs.filter(x => !x || x.code !== 0);
        const why = bad.map(x => `${(x && x.variant) || '?'}:exit${(x && x.code) ?? 'NA'}:${((x && x.err) || '').slice(0, 60)}`).join(' | ');
        t.l4 = ids.length ? { strategyId: ids[0], strategyIds: ids, partial: true, at: iso() } : t.l4;
        t.state = 'failed'; t.phase = 'stage4';
        t.errorMsg = `l4:${r.timeout ? 'timeout' : 'exit' + r.code}:${why || (rows ? 'no-result' : 'output-parse-fail')}${ids.length ? `（已建 ${ids.length} 条: ${ids.join(',')}，缺 ${rs.length - okRows.length} 条，禁自动补跑）` : ''}`.slice(0, 300);
        t.finishedAt = iso(); fail++;
      }
    }
    // 2026-10-22 方案二加固：每组池跑完立即落盘——防 WSL 重启/崩溃把整组 sid 抹掉 → resume 时
    //   cands 放行已建策略的本 → 重复建策略（0045 A 池 19 本 17:19-17:35 已建于创量、sid 随 01:36 重启丢失即此形状）
    saveBatch(batch);
  }
  batch.stage4 = { status: 'done', total: cands.length, ok, fail, at: iso(), noSave: CFG.l4NoSave || undefined };
  saveBatch(batch);
  log('info', 'L4 完成', { batchId, ok, fail, poolExit: lastR ? lastR.code : null, timeout: lastR ? lastR.timeout : undefined });
}

// ───────────────────────── 批末核验（ocean-verify.mjs，幂等固化；假阴性 60s 只补回查） ─────────────────────────
// 2026-10-13 修：书名可含全角逗号（如「骂我招摇撞骗？抱歉，你家五百年香火都是我续的」），原按 /、,，\s/ 盲切会把书名切碎，
// 导致 missingSet.has(bookName) 整名匹配失败 → 未入库书被误标 success。改为对目标书名做包含匹配（ocean-verify 用「、」拼接，
// 包含匹配不依赖任何分隔符）；无命中才退回按「、/空白」切（不再切全角逗号）。
function parseVerifyMissing(r, targets) {
  if (r.timeout) return targets.slice();
  if (r.code === 0) return [];
  const m = String(r.stderr || '').match(/未入库[:：]\s*(.+)$/m);
  if (m) {
    const line = m[1];
    const hits = (targets || []).filter(t => t && line.includes(t));
    if (hits.length) return hits;
    return line.split(/[、\s]+/).map(s => s.trim()).filter(Boolean);
  }
  return targets.slice();
}

async function doVerify(batchId) {
  let batch = loadBatch(batchId);
  const pending = batch.tasks.filter(t => t.state === 'await-verify');
  const targets = pending.map(t => t.bookName);

  if (CFG.dry) {
    // 冒烟：合成核验通过（真实 ocean-verify 在 2 本小批/正式批跑）
    for (const t of batch.tasks) {
      if (t.state === 'await-verify') { t.state = 'success'; t.phase = 'verified'; t.finishedAt = t.finishedAt || iso(); }
    }
    batch.verify = { status: 'done', result: 'ok', detail: [], at: iso(), runs: (batch.verify?.runs || 0) + 1, dry: true };
    saveBatch(batch);
    log('info', 'verify DRY 合成通过', { batchId, n: targets.length });
    // 2026-10-22 方案二：L4 改由 handler 层 kickStage4 异步触发（不再在此 await）
    schedule();
    return { result: 'ok', detail: [], at: batch.verify.at, replay: false, dry: true };
  }

  let missing = [];
  const missingByAcc = {}; // 2026-10-21 一类档：键=账号|档位（一类进的是另一套库，必须四态分组各自记账）
  if (pending.length) {
    // 2026-10-15 作者令「回查后移批末」：L2 走 SKIP_CHECK 不再逐本等 60s → 批末先按
    // 「距最后一本 L2 落库不足 60s 才补差」等一次（方案b，等效无条件 60s 但不白等），再全批一轮回查
    // 2026-10-31 P1 修：只按真建行的 l2DoneAt 计时（复用/12h跳过本不再写 l2DoneAt）→ 全复用批 settle=0 直接回查
    const lastDone = Math.max(...pending.map(t => Date.parse(t.l2DoneAt || '') || 0), 0);
    const settle = lastDone ? Math.max(0, 60000 - (Date.now() - lastDone)) : 0;
    // M2 A案（2026-10-27 作者批「A」）：等待窗与 L4 池预热并行——池 chromeUp/ready/login 段
    //   （M1 实测健康态 43s、冷启更长）整体藏进商品行传播缓冲，verify 一完成真实池探活即开跑。
    //   纪律：①预热失败/超时仅记日志，绝不影响 verify 结果（真实池登录段自愈兜底）；
    //   ②池 --preheat 自带上限（CL_PREHEAT_MS 缺省 50s + 单口登录 20s），runChild 再套 90s 硬闸；
    //   ③预热与真实池天然串行（Promise.all 等预热退出后 verify 才继续 → kickStage4 更在其后），
    //     不存在同口并发登录互踩。
    // 2026-10-31 P1 改：预热启动提出 settle 块（settle=0 免等待批也预热）——settle>0 仍与等待并行；
    //   settle=0 时预热与 ocean 回查并行（不同口：预热=创量 9265、回查=巨量 9287，零互踩），回查完收口。
    const phN = pending.filter(t => t.fgId && t.namingCode).length || pending.length; // 镜像真实池 cands 口数 min(6,N)
    const preheats = [...new Set(pending.map(t => normAcc(t.account || 'A')))].map(acc =>
      runChild(process.execPath, [path.join(RUNNER, 'cl-stage4-pool.mjs'), '--preheat', String(phN)], {
        env: { ...process.env, ACCOUNT: acc },
        timeout: 90000, label: `l4/preheat-${acc}`,
      }).then(r => { log('info', 'L4 预热回收', { batchId, acc, code: r.code ?? -1, timeout: r.timeout || undefined }); return r; })
        .catch(e => { log('info', 'L4 预热异常(续)', { batchId, acc, err: String(e && e.message || e).slice(0, 120) }); return null; })
    );
    if (settle > 0) {
      log('info', 'verify 批末统一等待', { batchId, ms: settle });
      await Promise.all([sleep(settle), ...preheats]);
    } else {
      log('info', 'verify 免等待（全部 L2 为复用/跳过，无新建行）→ 预热与回查并行', { batchId });
    }
    // 2026-10-16 A/B 双账号分库：按账号分组各自回查（同书 A/B 两行互不混判；B 组明细加 [B] 前缀区分）
    // 2026-10-21 一类档：分组改 **账号×档位** 四态——一类进的是另一套库，混判会把「已入库」误判成「未入库」（或反之）
    // 2026-11-03 作者令「AB 常规和 NB L2 冻结，不再跑 L2，只有 L1 和 L4」：A/B 全链（含 nb）不再入库
    //   → **A/B 回查组整体清空**（原 2026-11-02 只跳 std、仍回查 nb 的口径被本令取代）：不 ensurePort 9286/9287、
    //   不跑 ocean-verify、无 60s settle；A/B 本在末段 missingByAcc 无键 → 自然判 success（与 DRY 合成路径同形）。
    //   商品是否齐备交给第四阶段（AB 常规=模板预绑零改写；NB=先不管，作者令 2026-11-03）。
    //   ⚠️ 本环只遍历 A/B（历史如此，非本次改动）：C/D 本不在任何回查组 → 末段自然判 success，行为与改前逐字节一致。
    for (const acc of ['A', 'B']) for (const tr of ['1', '2']) {
      const base = pending.filter(t => (t.account || 'A') === acc && normTier(t.tier) === tr);
      if (!base.length) continue;
      const subGrps = ['A', 'B'].includes(acc)
        ? []
        : [{ list: base, nb: false }];
      for (const { list: grp, nb } of subGrps) {
      const tgts = grp.map(t => t.bookName);
      try { await ensurePort(nb ? (acc === 'B' ? 9287 : 9286) : portsFor('ocean', normAcc(acc), tr)[0]); } // 2026-10-29 A+NB 硬口径 NB 回查恒一类口；2026-10-30 晚 B 接线放开（B=9287）
      catch (e) {
        for (const t of grp) { t.state = 'failed'; t.phase = 'verify'; t.errorMsg = 'verify:ensure-port:' + String(e && e.message || e).slice(0, 120); t.finishedAt = iso(); }
        log('error', 'ensure-port 失败(ocean/verify)', { batchId, acc, tier: tr, err: String(e && e.message || e) });
        continue;
      }
      const env = { ...process.env, ...accEnv(acc, tr), ...(nb ? { OCEAN_LIB: acc === 'B' ? LIB_NB_B : LIB_NB_A, OCEAN_PORT: acc === 'B' ? '9287' : '9286' } : {}) };
      const r1 = await runChild(process.execPath, [path.join(RUNNER, 'ocean-verify.mjs'), ...tgts], {
        env, timeout: CFG.verifyTimeout * 1000, label: `verify/ocean-verify-${acc}-t${tr}${nb ? '-nb' : ''}`,
      });
      let miss = parseVerifyMissing(r1, tgts);
      if (miss.length) {
        // 2026-10-20 修1：假阴性退避多轮轻量补查（B 库行可见延迟 20-30 分钟级 + ocean-verify 全库扫描易撞 600s 超时强杀 → 本日 4 本 verify-miss 根因；
        // 原「60s×1 轮」窗口太短）。前 3 轮轻量探测（OV_ROUNDS=2/OV_PAGES=12，行可见时前几页秒级命中），末轮全量兜底；总退避 ~34 分钟
        for (let k = 0; k < 4 && miss.length; k++) {
          const waitMs = [120000, 300000, 600000, 900000][k];
          const last = k === 3;
          log('info', 'verify 假阴性 → 退避补回查', { batchId, acc, nb, missing: miss, waitMs, lite: !last });
          await sleep(waitMs);
          const rl = await runChild(process.execPath, [path.join(RUNNER, 'ocean-verify.mjs'), ...miss], {
            env: last ? env : { ...env, OV_ROUNDS: '2', OV_PAGES: '12' }, timeout: CFG.verifyTimeout * 1000, label: `verify/ocean-verify-recheck-${acc}-t${tr}${nb ? '-nb' : ''}`,
          });
          miss = parseVerifyMissing(rl, miss);
        }
      }
      const mKey = `${acc}|${tr}|${nb ? 'nb' : 'std'}`;
      missingByAcc[mKey] = missingByAcc[mKey] || new Set();
      for (const m of miss) missingByAcc[mKey].add(m);
      // 明细前缀：二类维持原样（A 无前缀 / B=[B]）；一类加档位标记，避免同书两类各一条时分不清；A-NB 加 [NB]
      const tag = normAcc(acc) === 'A' ? (nb ? '[一类NB]' : (tr === '1' ? '[一类]' : '')) : (tr === '1' ? `[${normAcc(acc)}一类]` : `[${normAcc(acc)}]`);
      missing.push(...miss.map(m => tag + m));
      }
    }
    // P1：免等待批（settle=0）预热未在上方 await → 回查完在此收口（预热 90s 硬闸 < 回查时长，天然无长等）
    if (!(settle > 0)) await Promise.all(preheats);
  }

  batch = loadBatch(batchId);
  for (const t of batch.tasks) {
    if (t.state !== 'await-verify') continue;
    const acc = t.account || 'A';
    // 回查键与分组一致：A侧按 std/nb 分库（NB=旧版库），B 恒 std
    // 2026-10-31 F1 修：回查键同步放行 B+nb（与上方 subGrps 拆分一致，否则 B NB 本永远查 std 键）
    const mk = `${acc}|${normTier(t.tier)}|${['A', 'B'].includes(acc) && t.chain === 'nb' ? 'nb' : 'std'}`;
    if ((missingByAcc[mk] || new Set()).has(t.bookName)) {
      t.state = 'failed'; t.phase = 'verify'; t.errorMsg = `verify-miss:${t.bookName}`; t.finishedAt = iso();
    } else {
      t.state = 'success'; t.phase = 'verified'; t.finishedAt = t.finishedAt || iso();
    }
  }
  batch.verify = {
    status: 'done',
    result: missing.length ? 'fail' : 'ok',
    detail: missing,
    at: iso(),
    runs: (batch.verify?.runs || 0) + 1,
  };
  saveBatch(batch);
  log('info', 'verify 完成', { batchId, result: batch.verify.result, missing });
  // 2026-10-22 方案二：L4 改由 handler 层 kickStage4 异步触发——响应不再被 L4（30min 级）拖过调用方超时
  schedule();
  return { result: batch.verify.result, detail: batch.verify.detail, at: batch.verify.at, replay: false };
}

// ───────────────────────── B+ 回包（节流定稿） ─────────────────────────
function buildPacket(batch) {
  const tasks = batch.tasks;
  const settled = isSettled(batch);
  const summary = {
    total: tasks.length,
    success: tasks.filter(t => t.state === 'success').length,
    fail: tasks.filter(t => t.state === 'failed').length,
    pending: tasks.filter(t => ['pending', 'wait-l1', 'running-l1', 'wait-l2', 'running-l2', 'running-wxapp'].includes(t.state)).length,
    verifyPending: tasks.filter(t => t.state === 'await-verify').length,
  };
  const successEssentials = tasks.filter(t => t.state === 'success').map(t => ({
    bookName: t.bookName, account: t.account || 'A', tier: normTier(t.tier), tag: t.tag || '', namingCode: t.namingCode, fgId: t.fgId, promoteUrl: t.promoteUrl,
    strategyId: (t.l4 && t.l4.strategyId) || '',
    strategyIds: ((t.l4 && t.l4.strategyIds) || []).join(','),
  }));
  const errorRecords = tasks.filter(t => t.state !== 'success').map(t => ({
    taskId: t.taskId, bookName: t.bookName, account: t.account || 'A', tier: normTier(t.tier), tag: t.tag || '', state: t.state, phase: t.phase, errorMsg: t.errorMsg,
    platform: getPlatformKey(t.l1spec),
  }));
  return {
    batchId: batch.batchId,
    allDone: settled,
    summary,
    successEssentials,
    errorRecords,
    hasEngineExhaust: false,
    batchVerifyResult: batch.verify?.status === 'done' ? batch.verify.result : 'pending',
    batchVerifyDetail: batch.verify?.detail || [],
    stage4: batch.stage4 || null,
    taskStates: tasks.map(t => ({ taskId: t.taskId, bookName: t.bookName, account: t.account || 'A', tier: normTier(t.tier), state: t.state, platform: getPlatformKey(t.l1spec) })),
    msg: `成功${summary.success}/${summary.total} 失败${summary.fail} 执行中${summary.pending} 待核验${summary.verifyPending}` + (batch.verify?.status === 'done' ? `（已完结，核验${batch.verify.result}）` : (settled ? '（已settled，可verify）' : '')),
  };
}

// ───────────────────────── 批末关端口共享实现（/ports/close 与 batch-summary?autoClose=1 共用；2026-10-22 提速刀②） ─────────────────────────
// 语义=2026-10-20「内存优化三层」现行口径：IDLE_KEEP（常驻口+9280）豁免、其余受管口真关。
// 防误关：存在未完结批（task 非终态；await-verify 视为在途——此刻关端口会让随后 verify 无端口可用）
//   或网关子进程在跑（children 含 l4path/l4pool 登记）→ 返回 busy（调用方决定 409 或重试）。
async function doPortsClose() {
  // 2026-10-26 修：终态表补 `skipped`（原只认 success/failed，导致「番茄无条件全跳」那类整批 skipped 的
  //   旧批**永久**把 /ports/close 堵成 busy——batch-20261026-1130/1131 实证，6 次批末收口全被拒）。
  //   ⚠️ `await-verify` 仍算未完结：verify 还要用 ocean 口，此时关口会把回查打断。
  // 2026-10-30 修（僵尸批豁免）：await-verify 的阻塞窗口本=batch-wait 长轮询期间（maxWait 1800s）；
  //   会话中断后 verify 永无触发方（POST /batch/verify 不会再被调用）→ 该批成僵尸、永久堵门。
  //   batch-20261029-2309-a/b（3/17 本 await-verify，verify.pending runs=0）实证：本会话 4 次批末
  //   收口全 busy「0口已关」。修=await-verify-only 且批文件 mtime 距今 > STALE_MS（2h，远大于
  //   正常 verify 等待窗 30min）→ 判僵尸放行关口，回报带 staleBatches 供呈报；**批状态不改**（那 20 本
  //   的 verify+L4 债务仍待作者裁决，一键复活可救）。非 await-verify 的卡态（wait-l1/running-l1 等）
  //   不豁免（真未完结，安全侧）。
  const TERMINAL = ['success', 'failed', 'skipped'];
  const STALE_MS = 2 * 3600 * 1000;
  const active = [], stale = [];
  for (const f of listBatchFiles()) {
    let b = null;
    try { b = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    const nonTerminal = (b.tasks || []).filter(t => !TERMINAL.includes(t.state));
    if (!nonTerminal.length) continue;
    let mtime = 0;
    try { mtime = fs.statSync(f).mtimeMs; } catch { /* stat 失败=保守不豁免 */ }
    if (nonTerminal.every(t => t.state === 'await-verify') && mtime && Date.now() - mtime > STALE_MS) {
      stale.push(b.batchId); continue;
    }
    active.push(b);
  }
  const childBusy = children.size > 0;
  if (active.length || childBusy) {
    return { error: 'busy', batches: active.map(b => b.batchId), children: children.size, staleBatches: stale, msg: '有未完结批或网关子进程在跑，拒绝关端口' };
  }
  const closed = [], alreadyDown = [], kept = [], failed = [];
  for (const port of managedPorts()) {
    if (IDLE_KEEP.has(port)) { kept.push(port); continue; }   // 常驻口豁免关闭
    try {
      const r = await closePort(port);
      if (r.status === 'closed') closed.push(port);
      else if (r.status === 'down') alreadyDown.push(port);
      else failed.push({ port, status: r.status });           // 'alive'=SIGKILL 补刀后仍活着，异常呈报
    } catch (e) { failed.push({ port, error: String(e && e.message || e).slice(0, 120) }); }
  }
  return { closed, alreadyDown, kept, failed, staleBatches: stale };
}

// ───────────────────────── /health ─────────────────────────
function health() {
  const batches = activeBatches().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const counts = { 'pending': 0, 'wait-l1': 0, 'running-l1': 0, 'wait-l2': 0, 'running-l2': 0, 'await-verify': 0, 'success': 0, 'failed': 0, 'skipped': 0 };
  for (const b of batches) for (const t of b.tasks) counts[t.state] = (counts[t.state] || 0) + 1;
  const active = batches.find(b => !isSettled(b)) || batches[batches.length - 1] || null;
  const lockMeta = readLockMeta();
  return {
    up: true,
    port: CFG.port,
    dry: CFG.dry,
    startedAt: STARTED_AT,
    config: {
      l1Ttl: CFG.l1Ttl, l1Timeout: CFG.l1Timeout, l2Timeout: CFG.l2Timeout,
      l2Slots: CFG.l2Slots, verifyTimeout: CFG.verifyTimeout, maxWait: CFG.maxWait,
      globalMaxParallel: GLOBAL_MAX_PARALLEL, legacySerial: LEGACY_GLOBAL_SERIAL,
      yyPool: YY_POOL, yyPoolCost: slotGroups.yypool.cost,
      qmPool: QM_POOL, qmPoolCost: slotGroups.qmpool.cost, qmPoolSize: QM_POOL_SIZE,
    },
    l1: {
      legacyLocked: LEGACY_GLOBAL_SERIAL ? (!!l1Holder || lockAlive(lockMeta)) : undefined,
      taskId: l1Holder?.taskId || lockMeta?.taskId || null,
      bookName: l1Holder?.bookName || lockMeta?.bookName || null,
      heldSec: l1Holder ? Math.round((now() - l1Holder.since) / 1000) : (lockMeta ? Math.round((now() - lockMeta.ts) / 1000) : 0),
      ttlSec: CFG.l1Ttl,
    },
    platforms: Object.fromEntries(
      Object.entries(platformSlots).map(([k, v]) => [k, {
        running: v.running,
        waiting: v.waiting.length,
        maxSlot: slotGroups[k]?.maxSlot,
        cost: slotGroups[k]?.cost || 1,
        members: Object.entries(platformGroup).filter(([p, g]) => g === k && p !== 'default').map(([p]) => p),
      }])
    ),
    globalRunning,
    yypool: { enabled: YY_POOL, dispatching: poolDispatching, maxSlot: slotGroups.yypool.maxSlot, cost: slotGroups.yypool.cost },
    qmpool: { enabled: QM_POOL, dispatching: qmPoolDispatching, maxSlot: slotGroups.qmpool.maxSlot, cost: slotGroups.qmpool.cost, poolSize: QM_POOL_SIZE, mutexVsYyPool: true },
    l1Holders: l1Holders.map(h => ({ platformKey: h.platformKey, group: h.group, taskId: h.taskId, bookName: h.bookName, heldSec: Math.round((now() - h.since) / 1000) })),
    l2: {
      slots: CFG.l2Slots,
      busy: l2Busy.size,
      holders: [...l2Busy].map(k => {
        const [batchId, taskId] = k.split('/');
        try {
          const t = loadBatch(batchId).tasks.find(x => x.taskId === taskId);
          return t ? { taskId, bookName: t.bookName, state: t.state } : { taskId };
        } catch { return { taskId }; }
      }),
    },
    counts,
    batch: active ? { batchId: active.batchId, total: active.tasks.length, settled: isSettled(active), createdAt: active.createdAt, verify: active.verify } : null,
  };
}

// ───────────────────────── 启动恢复 / 清扫 ─────────────────────────
function recover() {
  for (const f of listBatchFiles()) {
    let batch;
    try { batch = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    let changed = false;
    for (const t of batch.tasks) {
      if (t.state === 'running-l1' || t.state === 'running-l2') {
        const oldPhase = t.phase || t.state;
        t.state = 'failed'; t.phase = 'recover';
        t.errorMsg = `gateway-restart:${oldPhase} interrupted（禁自动重跑）`;
        t.finishedAt = iso();
        changed = true;
        log('error', '重启恢复：中断任务标记 failed', { batchId: batch.batchId, taskId: t.taskId, bookName: t.bookName });
      }
    }
    if (changed) saveBatch(batch);
  }
  sweepLock();
  // 清理过期批次文件
  const cutoff = now() - CFG.sweepDays * 86400e3;
  for (const f of listBatchFiles()) {
    try {
      if (fs.statSync(f).mtimeMs < cutoff) { fs.rmSync(f); log('info', '清扫过期批次文件', { f: path.basename(f) }); }
    } catch {}
  }
  for (const f of listBatchFiles()) {
    if (f.endsWith('.tmp')) { try { fs.rmSync(f); } catch {} }
  }
  log('info', '启动恢复完成', { batches: listBatchFiles().length });
}

// ───────────────────────── 优雅退出 ─────────────────────────
function shutdown(sig) {
  if (shutting) return;
  shutting = true;
  log('info', `收到 ${sig} → 优雅退出：杀子进程/落盘/释放锁/清理等待队列`);
  // 取消所有等待中的 Promise
  for (const key of Object.keys(platformSlots)) {
    const p = platformSlots[key];
    while (p.waiting.length > 0) {
      const { reject } = p.waiting.shift();
      try { reject(new Error(`gateway-shutdown:${sig}`)); } catch {}
    }
    p.running = 0;
  }
  globalRunning = 0;
  l1Holders = [];
  for (const [key, child] of children) {
    // 2026-10-31 作者令（RCA batch-20261031-1530-b：外部 kill+重启网关连坐在途 L4 池 → 6 任务同刻 exitnull 全灭）
    //   → 在途 L4 池豁免连坐、孤儿续跑把策略建完。⚠️ 池 stdout 在本进程退出后会 EPIPE，故同时落 marker
    //   （runner/tmp/l4pool-orphan-*.json）——事后按创量台账 cl-strategy-ledger.json 核对已建策略后再决定补跑，
    //   禁盲目补跑（cl-run4 同名 exit 9 为最后一道闸）。
    if (String(key).startsWith('l4pool/')) {
      try {
        const marker = path.join(TMP, `l4pool-orphan-${iso().replace(/[:.]/g, '')}-${String(key).replace(/[^\w.-]/g, '_')}.json`);
        fs.writeFileSync(marker, JSON.stringify({ key, pid: child.pid, sig, at: iso(), note: 'shutdown 豁免连坐：在途 L4 池孤儿续跑；已建策略以创量台账为准，补跑前必核台账' }, null, 1));
        log('warn', '在途 L4 池豁免连坐（孤儿续跑）', { key, pid: child.pid, marker: path.basename(marker) });
      } catch {}
      continue;
    }
    try { killProcessTree(child.pid); log('info', '退出杀进程树', { key, pid: child.pid }); } catch {}
  }
  for (const f of listBatchFiles()) {
    try {
      const batch = JSON.parse(fs.readFileSync(f, 'utf8'));
      let changed = false;
      for (const t of batch.tasks) {
        if (t.state === 'running-l1' || t.state === 'running-l2') {
          t.state = 'failed'; t.phase = 'shutdown'; t.errorMsg = `gateway-shutdown:${sig}`; t.finishedAt = iso(); changed = true;
        }
      }
      if (changed) saveBatch(batch);
    } catch {}
  }
  // 清理所有平台锁文件
  for (const pKey of Object.keys(platformSlots)) {
    try { fs.rmSync(path.join(LOCKDIR, `l1-${pKey}.lock`), { recursive: true, force: true }); } catch {}
  }
  try { fs.rmSync(L1_LOCK, { recursive: true, force: true }); } catch {}
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ───────────────────────── HTTP 路由 ─────────────────────────
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${CFG.port}`);
  const p = u.pathname;
  // 2026-10-19 跨平台：设 GW_TOKEN 后全接口要求 Bearer（/health 亦然，防裸奔到 Tailscale 网）
  if (CFG.token) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${CFG.token}`) return send(res, 401, { error: 'unauthorized' });
  }
  try {
    if (p === '/health' && req.method === 'GET') return send(res, 200, health());

    if (p === '/task/submit-batch' && req.method === 'POST') {
      const body = await readBody(req);
      const batchId = String(body.batchId || '');
      const books = body.books;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchId)) return send(res, 400, { error: 'bad-batchId', batchId });
      if (!Array.isArray(books) || !books.length || books.length > 200) return send(res, 400, { error: 'bad-books' });
      const seen = new Set();
      for (const b of books) {
        const tid = b && b.taskId != null ? String(b.taskId) : '';
        const nm = b && b.bookName != null ? String(b.bookName).trim() : '';
        if (!tid || tid.length > 64 || !nm) return send(res, 400, { error: 'bad-book-entry', entry: b });
        // 2026-10-21 档位标签白名单（**不写 = 缺省一类照旧放行**）：认不出的标签禁止静默归一成一类，
        //   否则打错字的行会被派进一类巨量组织（书进错组织事后难清理）
        const rawTier = b.tier == null ? '' : String(b.tier).trim();
        if (rawTier && !TIER_TOKEN.test(rawTier)) return send(res, 400, { error: 'bad-tier', tier: b.tier, taskId: tid, msg: '档位字段已下线（三套策略模板均一类主体，恒一类）：整行不写档位；写了 二类/2/t2 或认不出的值一律 400。禁猜，改书单后重提' });
        // C 不涉及档位（作者令「C 标一类 → 停问」）
        if (rawTier && (normAcc(b.account) === 'C' || normAcc(b.account) === 'D')) return send(res, 400, { error: normAcc(b.account) === 'C' ? 'tier-not-for-c' : 'tier-not-for-d', tier: b.tier, taskId: tid, msg: `${normAcc(b.account)} 账号不涉及一类/二类档位；删掉该行档位标签，或确认该行是否应标 账号A|账号B` });
        // 2026-10-23 策略名标签白名单（**不写 = 无标签**，策略名维持 `常规<书名>`）：认不出禁止静默丢弃
        const rawTag = b.tag == null ? '' : String(b.tag).trim();
        if (rawTag && !tagOk(rawTag)) return send(res, 400, { error: 'bad-tag', tag: b.tag, taskId: tid, msg: '策略关键词只认 常规(1条) / NB(1条) / 常规+橙子 / NB+常规+橙子（2026-10-24 三次改版：橙子变体已冻结不建策略——常规+橙子 等价 常规、NB+常规+橙子 等价 NB+常规2条；分隔符 +，顺序可乱写自动归一；泛测|精测|新书|老书 作废）。禁猜，改书单行标签后重提' });
        // 2026-10-24 作者令「如果我缺了你就提问我」：关键词必填（决定 L4 出几条策略），缺=停问不默认
        if (!rawTag) return send(res, 400, { error: 'missing-tag', taskId: tid, msg: '书单行必须标 常规(1条) / NB(1条) / 常规+橙子(橙子冻结=1条) / NB+常规+橙子(橙子冻结=2条) 之一；缺=停问作者，禁默认。补行尾标签后重提' });
        if (seen.has(tid)) return send(res, 400, { error: 'dup-taskId-in-batch', taskId: tid });
        if (!GW_ACCOUNTS.includes(normAcc(b.account))) return send(res, 400, { error: 'account-not-served', account: normAcc(b.account), served: GW_ACCOUNTS, taskId: tid, msg: `本网关只服务账号 ${GW_ACCOUNTS.join('/')}；账号不在本网关 → 按 AGENTS.md 拓扑表发对应机器网关（A=机器1 pkc / B,C=机器2 WSL）` });
        // D 档未回填硬拒（2026-10-23 四账号）：参数空串禁静默产出错命名码/错模板——提交时就 400，不落任务文件
        if (normAcc(b.account) === 'D' && !D_READY) return send(res, 400, { error: 'd-params-not-ready', taskId: tid, msg: 'D 档参数未回填（account.mjs D_READY=false，主体名/E段/小程序/商品库待作者资料）→ 禁派发，停问作者' });
        const l1err = validateL1Spec(b.l1);
        if (l1err) return send(res, 400, { error: l1err, taskId: tid });
        seen.add(tid);
      }
      // 2026-10-24 两链拆分：**校验用原书单**（bad-tag/bad-tier 仍照作者原文判），**落任务用拆分后集合**
      // 2026-10-24 番茄**无条件全跳**（作者令二次裁决，推翻同日早先「只跳 NB 链」）：fq-api 是
      //   「数据统计→推广链明细」零写入采集层、番茄侧无任何 POST → L1 根本不建链。故番茄平台
      //   **不管写什么关键词一律不拆分、整行一条 skipped 终态**：
      //     ①不派单（派单器只认 pending/wait-l1）②bookName 仍留在回包（report 的 --expect 集合比对不受影响）
      //     ③报表单列「已跳过」可追溯 → 番茄侧投放全部由作者手工处理。
      //   其余平台照常走 splitChainBooks 两链拆分；L1 的 l1:nb-tpl-not-wired 硬闸留作兜底。
      // ⚠️ 2026-10-26 作者令「改掉旧令」：番茄一阶段已换 **fq-create1.mjs（真写：自定义收费+建链）**，
      //   上述「无条件全跳」**只保留给旧采集档 fq-api.mjs**（它确实零写入）；l1 runner=fq-create1.mjs 的
      //   番茄行与其它平台同权：正常 splitChainBooks 两链拆分 + nb 充值闸（L1_NB_TPL 番茄已接线 zl-超超小）。
      const isLegacyFqCollect = b => getPlatformKey(b.l1) === 'fq' && /(^|\/)fq-api\.mjs$/.test(String(b?.l1?.runner || ''));
      const exp = [];
      for (const b of books) {
        if (isLegacyFqCollect(b)) { exp.push({ ...b, _skip: '番茄平台无条件全跳(作者令 2026-10-24·仅限旧采集档 fq-api.mjs)·待作者手工处理' }); continue; }
        exp.push(...splitChainBooks([b]));
      }
      // ── 2026-11-03 RCA：锚点比对（R3 裁决项3）——preflight 落过锚的 batchId，submit body canonical sha 必须相等 ──
      //   有锚不等 → 409 books-sha-mismatch（books 自预检后被改写/两窗口互覆）；无锚 → 放行标 shaAnchor:null
      //   下方既有 sig 幂等/409 分支原样保留，二者互不替代
      const shaS = booksSha256(books);
      const anchorS = readBooksAnchor(batchId);
      const shaAnchor = anchorS ? (anchorS.booksSha256 || null) : null;
      if (anchorS && shaAnchor !== shaS) {
        log('error', 'submit-batch 书单与锚点 sha 不一致', { batchId, anchor: shaAnchor, now: shaS });
        return send(res, 409, { error: 'books-sha-mismatch', batchId, booksSha256: shaS, anchorBooksSha256: shaAnchor,
          msg: '提交书单与 preflight 锚点 canonical sha 不一致（books 自预检后被改写）→ 禁提交：核对 books 文件或换新 batchId 重跑 preflight' });
      }
      const fp = batchFile(batchId);
      if (fs.existsSync(fp)) {
        const cur = loadBatch(batchId);
        // 2026-10-21 幂等签名含档位：同书不同档=不同任务（进不同巨量库/用不同创量模板），不得互相吞并
        // 2026-10-23 签名再含策略标签：同书不同标签=不同策略名（老书/泛测），同样不得互相吞并
        const sig = cur.tasks.map(t => `${t.taskId}\u0000${t.bookName}\u0000${t.account || 'A'}\u0000${normTier(t.tier)}\u0000${normTag(t.tag)}`).sort().join('\u0001');
        const sigNew = exp.map(b => `${String(b.taskId)}\u0000${String(b.bookName).trim()}\u0000${normAcc(b.account)}\u0000${normTier(b.tier)}\u0000${normTag(b.tag)}`).sort().join('\u0001');
        if (sig === sigNew) {
          log('info', 'submit-batch 幂等命中', { batchId });
          return send(res, 200, { idempotent: true, batch: buildPacket(cur), booksSha256: shaS, shaAnchor });
        }
        log('error', 'submit-batch 同 batchId 异集合冲突', { batchId });
        return send(res, 409, { error: 'batchId-exists-different-books', batchId, booksSha256: shaS, shaAnchor });
      }
      const batch = {
        batchId,
        createdAt: iso(),
        tasks: exp.map(b => {
          const t = newTask({ taskId: String(b.taskId), bookName: String(b.bookName).trim(), l1: b.l1 || null, account: b.account || null, tier: b.tier ?? null, tag: b.tag ?? null, chain: b._chain });
          if (b._skip) { t.state = 'skipped'; t.phase = ''; t.errorMsg = 'skipped:' + b._skip; t.finishedAt = iso(); }
          return t;
        }),
        verify: { status: 'pending', result: null, detail: [], at: null, runs: 0 },
        meta: { waitCalls: 0 },
      };
      saveBatch(batch);
      log('info', 'submit-batch 新建批次', { batchId, n: exp.length, split: exp.length !== books.length });
      schedule();
      return send(res, 200, { idempotent: false, batch: buildPacket(batch), booksSha256: shaS, shaAnchor });
    }

    if (p === '/task/batch-wait' && req.method === 'GET') {
      const batchId = u.searchParams.get('batchId') || '';
      if (!fs.existsSync(batchFile(batchId))) return send(res, 404, { error: 'batch-not-found', batchId });
      let wait = parseInt(u.searchParams.get('wait') || '60', 10);
      if (!Number.isFinite(wait) || wait < 1) wait = 60;
      if (wait > CFG.maxWait) wait = CFG.maxWait;
      const deadline = now() + wait * 1000;
      try {
        const b0 = loadBatch(batchId);
        b0.meta.waitCalls = (b0.meta.waitCalls || 0) + 1;
        saveBatch(b0);
      } catch {}
      log('info', 'batch-wait 进入', { batchId, waitSec: wait });
      let closed = false;
      req.on('close', () => { closed = true; });
      while (!closed && !res.writableEnded) {
        const batch = loadBatch(batchId);
        const done = isSettled(batch);
        if (done || now() >= deadline) {
          log('info', 'batch-wait 返回', { batchId, allDone: done, remainingMs: Math.max(0, deadline - now()) });
          return send(res, 200, buildPacket(batch));
        }
        await sleep(Math.min(CFG.tickMs, Math.max(500, deadline - now())));
      }
      return;
    }

    if (p === '/task/batch-summary' && req.method === 'GET') {
      const batchId = u.searchParams.get('batchId') || '';
      if (!batchId) return send(res, 400, { error: 'batchId-required' });
      if (!fs.existsSync(batchFile(batchId))) return send(res, 404, { error: 'batch-not-found', batchId });
      // 2026-10-22 方案二配套：verify 先回包、L4 拆后台跑 → 调用方（batch-runner 3-3b）用本参数**长轮询到 L4 收口**再取终包，
      //   否则 verify 回包里 strategyId 恒空、stage4.total=0（0059 批实锤：子代理拿旧照渲染，主代理被迫自己轮询补口）
      //   stage4Wait=<秒>：阻塞到 batch.stage4.status ∈ {done,skip} 或超时（上限 CFG.maxWait）；不传=原快照行为零回归
      let s4w = parseInt(u.searchParams.get('stage4Wait') || '', 10);
      if (Number.isFinite(s4w) && s4w > 0) {
        if (s4w > CFG.maxWait) s4w = CFG.maxWait;
        const deadline = now() + s4w * 1000;
        let closed = false; req.on('close', () => { closed = true; });
        log('info', 'batch-summary stage4Wait 进入', { batchId, waitSec: s4w });
        while (!closed && !res.writableEnded) {
          let b = loadBatch(batchId);
          const st = b.stage4 && b.stage4.status;
          // 2026-10-30 僵尸自愈：磁盘 running + 本进程无该批池（stage4Running 空）→ 先探跨进程孤儿池
          //   （pgrep stage4-input-<batchId>，括号防 sh 自匹配），无孤儿才幂等 kickStage4 续跑
          //   （runStage4 cands 排除已有 sid 的本，绝不重复建策略）；有孤儿只告警不踢（防双池重复建策略）。
          if (st === 'running' && !stage4Running.has(batchId) && !stage4Healed.has(batchId)) {
            stage4Healed.add(batchId);
            let orphan = false;
            try {
              const pat = 'stage4-input-' + batchId.replace(/^b/, '[b]');
              const out = execSync(`pgrep -f '${pat}' || true`, { encoding: 'utf8', timeout: 2000 });
              orphan = /\d/.test(out || '');
            } catch { /* pgrep 探测失败按无孤儿处理（自愈走 kickStage4，幂等安全） */ }
            if (orphan) {
              log('warn', 'stage4 僵尸探测：存在跨进程孤儿池，不自愈（防双池重复建策略）', { batchId });
            } else {
              log('warn', 'stage4 僵尸自愈：磁盘 running 但本进程无池 → kickStage4 续跑', { batchId });
              kickStage4(batchId, 'stall-heal');
            }
          }
          if (st === 'done' || st === 'skip' || now() >= deadline) {
            // 2026-10-22 提速刀②：autoClose=1 → L4 收口后网关顺手批末关端口（doPortsClose，与 /ports/close 同实现），
            //   子代理 3-3b+3-4 两步合并为本调用；busy 语义内置（等 30s 最多重试 1 次，仍 busy 记 error 不阻断回包）。
            //   仅 stage4 真收口（done/skip）才关；超时未收口不关（端口须留给 L4 续跑），也不落盘。
            let portsClosed;
            if (u.searchParams.get('autoClose') === '1' && (st === 'done' || st === 'skip')) {
              portsClosed = await doPortsClose();
              if (portsClosed.error === 'busy') { log('info', 'autoClose busy → 30s 后重试 1 次', { batchId }); await sleep(30000); portsClosed = await doPortsClose(); }
              b.meta = b.meta || {}; b.meta.portsClosed = portsClosed; saveBatch(b); // 落盘 → 后续 ?full=1 快照可见
              log('info', 'autoClose 关端口完成', { batchId, err: portsClosed.error || null, closed: (portsClosed.closed || []).length });
            }
            const pkt = buildPacket(b);
            log('info', 'batch-summary stage4Wait 返回', { batchId, stage4: st || null });
            const base = u.searchParams.get('full') === '1' ? { ...pkt, tasks: b.tasks, verify: b.verify, meta: b.meta } : pkt;
            return send(res, 200, portsClosed ? { ...base, portsClosed } : base);
          }
          await sleep(Math.min(CFG.tickMs, Math.max(500, deadline - now())));
        }
        return;
      }
      const batch = loadBatch(batchId);
      const summaryOnly = u.searchParams.get('summaryOnly') === 'true';
      const full = u.searchParams.get('full') === '1';
      const packet = buildPacket(batch);
      if (summaryOnly) return send(res, 200, { batchId, summary: packet.summary, verify: batch.verify, createdAt: batch.createdAt, msg: packet.msg });
      if (full) return send(res, 200, { ...packet, tasks: batch.tasks, verify: batch.verify, meta: batch.meta });
      return send(res, 200, packet);
    }

    if (p === '/batch/verify' && req.method === 'POST') {
      const body = await readBody(req);
      const batchId = String(body.batchId || '');
      if (!fs.existsSync(batchFile(batchId))) return send(res, 404, { error: 'batch-not-found', batchId });
      let batch = loadBatch(batchId);
      const pending = batch.tasks.filter(t => t.state === 'await-verify');
      if (batch.verify && batch.verify.status === 'done' && !pending.length) {
        // 2026-10-22 方案二：verify 已固化但 stage4 未 done（L4 曾半途死）→ 回放的同时**续跑 L4**
        //   （runStage4 幂等：cands 排除已有 strategyId 的本，绝不重复建策略；0022 补跑即走此路）
        const needL4 = !(batch.stage4 && (batch.stage4.status === 'done' || batch.stage4.status === 'skip'));
        log('info', 'verify 幂等回放（零动作）', { batchId, result: batch.verify.result, kickL4: needL4 });
        if (needL4) kickStage4(batchId, 'replay-resume');   // 同上：先踢再取包，回包 stage4 如实显示 running
        const pkt0 = buildPacket(loadBatch(batchId));
        send(res, 200, { batchId, ...batch.verify, replay: true, stage4Resume: needL4 || undefined, stage4Async: needL4 || undefined, packet: pkt0 });
        return;
      }
      log('info', 'verify 触发', { batchId, pending: pending.length });
      const r = await doVerify(batchId);
      // 2026-10-22 方案二：先回包（verify 结果+当时 stage4 态），L4 拆后台跑——调用方按 stage4 真值轮询收口
      //   修：kickStage4 提到 buildPacket 之前——runStage4 同步段即落 stage4.status='running'，
      //   回包就能如实显示「L4 在跑」，调用方不再把「stage4=null」误读成「没跑/失败」（0059 批误判根源）
      kickStage4(batchId, 'verify-done');
      const pkt = buildPacket(loadBatch(batchId));
      send(res, 200, { batchId, ...r, stage4Async: true, packet: pkt });
      return;
    }

    // ── 2026-11-03 RCA（裁决项1=a）：边锋 sw 批前登录探针（纯 HTTP，零 CDP 零写入）────────
    //   读 runner/tmp/sw-auth.json 缓存 token → GET /account/profile；200=登录态活，其余=死。
    //   只在 preflight 书单含 sw-api 时调用（见下方 failed 分支），不碰端口探测、不改退出语义。
    //   凭据纪律：token 只在内存持有，禁打印禁落盘（与跑手 sw-api.mjs 同口径）。
    async function swLoginProbe() {
      let token = null;
      try { token = JSON.parse(fs.readFileSync(path.join(TMP, 'sw-auth.json'), 'utf8')).token || null; } catch {}
      if (!token) return { ok: false, detail: '无 sw-auth.json 缓存（首跑或缓存被清）' };
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 15000);
      try {
        const r = await fetch('https://nds.sweetystory.com/api/distribution/v1/account/profile', {
          method: 'GET', signal: ctl.signal,
          headers: { Authorization: /^Bearer\s/i.test(token) ? token : `Bearer ${token}`, Accept: 'application/json' },
        });
        if (r.status === 200) return { ok: true, detail: 'profile 200' };
        return { ok: false, detail: `profile ${r.status}` };
      } catch (e) { return { ok: false, detail: `profile 请求异常 ${String(e && e.message || e).slice(0, 80)}` }; }
      finally { clearTimeout(to); }
    }

    // ── 派批前端口 preflight（2026-10-17 作者令）─────────────────────────────
    // 主代理派发 batch-runner 之前先调本接口：按 books 的平台+账号算出全链端口集合，
    //   逐个 probe（纯只读 /json/version），DOWN 则 ensurePort 自动拉起（B profile 缺失自动克隆 A）。
    // 语义（作者令 2026-10-17）：autoStarted 非空=只回报不阻断；failed 非空=主代理停下报作者。
    // 覆盖范围：per-book 的 L1 端口 + 全链必经 ocean(L2入库/verify回查) + cl(L4创量)。
    //   不覆盖聚合池段（9236-9246/9255-9259 池自管自清）；jz 无浏览器 → L1 段为空集。
    // 账号核验边界：只做「端口↔账号映射正确 + 端口在线」的结构性核验（真源 account.mjs），
    //   不做页面级登录态核验（需平台特定探针，目前仅点众有 DZ_SLOT_PROBE）。
    //   2026-11-03 RCA 补（作者裁决项1=a）：边锋 sw 例外——追加纯 HTTP 登录探针（见下 swLoginProbe 调用点）。
    if (p === '/batch/preflight' && req.method === 'POST') {
      const body = await readBody(req);
      // 2026-10-30 根治 bad-books：两种入参形状都收——裸数组（batch-runner --books 同款文件，
      //   loadBooks 本就双形状容错，主代理 `-d @books-A.json` 直发不再 400）或 {books:[…]} 包装体
      const books = Array.isArray(body) ? body : body.books;
      if (!Array.isArray(books) || !books.length || books.length > 200) return send(res, 400, { error: 'bad-books', msg: '请求体支持两种形状：裸数组 [{…},…] 或 {"books":[{…},…]}；空数组/超 200 本/非数组一律拒' });

      // ── 2026-11-03 RCA：落「书单意图锚」（R1/R2 裁决；根治跨窗口同分钟撞 batchId → books 互覆假绿）──
      //   三种 body 形状都收 batchId：裸数组（无 batchId=不落锚，向后兼容）/ {books} / {batchId, books}
      const batchIdP = (!Array.isArray(body) && body && body.batchId) ? String(body.batchId) : '';
      const shaP = booksSha256(books);
      if (batchIdP && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchIdP)) return send(res, 400, { error: 'bad-batchId', batchId: batchIdP });
      if (batchIdP) {
        const anchorP = readBooksAnchor(batchIdP);
        if (anchorP && anchorP.booksSha256 !== shaP) {
          log('error', 'preflight 书单与锚点不一致', { batchId: batchIdP, anchor: anchorP.booksSha256, now: shaP });
          return send(res, 400, { error: 'preflight-books-mismatch', batchId: batchIdP, booksSha256: shaP, anchorBooksSha256: anchorP.booksSha256,
            msg: '同 batchId 的书单与已落锚点 canonical sha 不一致（books 被改写/两窗口互覆）→ 禁派批：核对书单，或换新 batchId（R1 格式 batch-YYYYMMDD-HHMMSS-<4hex>[-a|-b]）后重跑 preflight' });
        }
        if (!anchorP) { writeBooksAnchor(batchIdP, shaP, books.length); log('info', 'preflight 书单锚点已落', { batchId: batchIdP, booksSha256: shaP, n: books.length }); }
        else log('info', 'preflight 书单锚点幂等命中', { batchId: batchIdP, booksSha256: shaP });
      }

      // 端口集合：{port} → {port, accounts:Set, platforms:Set, stages:Set}
      const need = new Map();
      const add = (port, acc, plat, stage) => {
        if (!port) return;
        let e = need.get(port);
        if (!e) { e = { port, accounts: new Set(), platforms: new Set(), stages: new Set() }; need.set(port, e); }
        e.accounts.add(acc); e.platforms.add(plat); e.stages.add(stage);
      };
      const unknown = [];
      const accs = new Set();                       // 账号集合须无条件登记（九州 L1 端口为空集，不能靠端口反推）
      const accTiers = new Set();                   // 2026-10-21 一类档：账号×档位组合（巨量口 一类 9286/9287、二类 9224/9264）
      for (const b of books) {
        const l1 = b && b.l1;
        const runner = String((l1 && l1.runner) || 'dz-run1.mjs');
        const acc = normAcc(b.account);   // newTask 同口径（2026-10-17 九州不再特判恒 B；2026-10-20 三账号）
        // 2026-10-21 档位标签白名单：preflight 若吃进认不出的档位，会按缺省一类探一类端口（探错口+拉错 profile）
        const rawTierP = b.tier == null ? '' : String(b.tier).trim();
        if (rawTierP && !TIER_TOKEN.test(rawTierP)) return send(res, 400, { error: 'bad-tier', tier: b.tier, taskId: String(b.taskId || ''), msg: '档位字段已下线（恒一类）：不写档位；写了 二类/2/t2 或认不出的值一律 400' });
        if (rawTierP && (acc === 'C' || acc === 'D')) return send(res, 400, { error: acc === 'C' ? 'tier-not-for-c' : 'tier-not-for-d', tier: b.tier, taskId: String(b.taskId || ''), msg: `${acc} 账号不涉及一类/二类档位` });
        // 2026-10-23 策略名标签白名单：preflight 先挡错字，避免派到 submit-batch 才 400
        const rawTagP = b.tag == null ? '' : String(b.tag).trim();
        if (rawTagP && !tagOk(rawTagP)) return send(res, 400, { error: 'bad-tag', tag: b.tag, taskId: String(b.taskId || ''), msg: '策略关键词只认 常规(1条) / NB(1条) / 常规+橙子 / NB+常规+橙子（2026-10-24 三次改版：橙子变体已冻结——常规+橙子 等价 常规、NB+常规+橙子 等价 NB+常规2条；分隔符 +，顺序自动归一；泛测|精测|新书|老书 作废）' });
        if (!rawTagP) return send(res, 400, { error: 'missing-tag', taskId: String(b.taskId || ''), msg: '书单行必须标 常规(1条) / NB(1条) / 常规+橙子(橙子冻结=1条) / NB+常规+橙子(橙子冻结=2条) 之一（preflight 先挡，避免派到 submit-batch 才 400）；缺=停问作者' });
        if (!GW_ACCOUNTS.includes(acc)) return send(res, 400, { error: 'account-not-served', account: acc, served: GW_ACCOUNTS, taskId: String(b.taskId || ''), msg: `本网关只服务账号 ${GW_ACCOUNTS.join('/')}；账号不在本网关 → 按 AGENTS.md 拓扑表发对应机器网关（A=机器1 pkc / B,C=机器2 WSL）` });
        // D 档未回填硬拒（2026-10-23 四账号）：preflight 也挡，避免探一堆登录态不存在的 D 口
        if (acc === 'D' && !D_READY) return send(res, 400, { error: 'd-params-not-ready', taskId: String(b.taskId || ''), msg: 'D 档参数未回填（account.mjs D_READY=false）→ 禁派发，停问作者' });
        accs.add(acc);
        // 2026-10-21 一类档：L1 平台端口一、二类共用（平台账号不变），但巨量口按 档位×账号 取 → 记 acc×tier 组合
        const tr1 = normTier(b.tier); // 2026-10-21 档位：L1 端口也按档（点众一类B=9290/9291、二类B=9268/9269）
        accTiers.add(`${acc}|${tr1}`);
        const plat = getPlatformKey(l1);
        // getPlatformKey 未知 runner 兜底返 'default'（永不 falsy）→ 须按 PLATFORM_PORTS 白名单校验
        if (!PLATFORM_PORTS[plat]) { unknown.push({ taskId: String(b.taskId || ''), runner, platform: plat }); continue; }
        for (const port of portsFor(plat, acc, tr1)) add(port, acc, plat, 'L1');
      }
      // 全链必经：L2 入库 + verify 回查（ocean）、L4 创量存策略（cl）——按批内出现过的 账号×档位 各保一份
      // 2026-11-03 作者令「AB 常规和 NB L2 冻结」：A/B 不再入库/回查 → ocean 口（9286/9287 等）对 A/B 不再探活拉起；
      //   C/D 照旧（不在白名单 → L2/verify 仍需）。cl 口（A=9225/B=9265）全账号保留（L4 必经）。
      if (!accTiers.size) accTiers.add('A|1');
      for (const key of accTiers) {
        const [acc, tr] = key.split('|');
        if (!['A', 'B'].includes(acc)) for (const port of l2OceanPorts(acc, tr)) add(port, acc, 'ocean', 'L2+verify'); // 2026-10-31 P4+P5：一类 B 双口 9287/9288 都进预检拉起
        for (const port of portsFor('cl', acc)) add(port, acc, 'cl', 'L4');
      }
      if (unknown.length) return send(res, 400, { error: 'unknown-platform', unknown });

      const rows = [];
      const autoStarted = [];
      const failed = [];
      for (const e of [...need.values()].sort((x, y) => x.port - y.port)) {
        const acc = e.accounts.has('B') ? 'B' : 'A';
        let spec = null;
        try { spec = startSpecFor(e.port); } catch {}
        const profile = spec ? spec.profile : '';
        if (await probe(e.port)) {
          rows.push({ port: e.port, platform: [...e.platforms].join('+'), account: [...e.accounts].sort().join('+'),
            profile, stages: [...e.stages], status: 'up' });
          continue;
        }
        try {
          const r = await ensurePort(e.port);          // DOWN → 按 START 规格拉起（含 B profile 克隆），等就绪 ≤30s
          rows.push({ port: e.port, platform: [...e.platforms].join('+'), account: [...e.accounts].sort().join('+'),
            profile, stages: [...e.stages], status: r.status });
          autoStarted.push({ port: e.port, profile, status: r.status, pid: r.pid || null });
        } catch (err) {
          const msg = String(err && err.message || err).slice(0, 200);
          rows.push({ port: e.port, platform: [...e.platforms].join('+'), account: [...e.accounts].sort().join('+'),
            profile, stages: [...e.stages], status: 'failed', error: msg });
          failed.push({ port: e.port, profile, error: msg });
        }
      }
    // ── 2026-11-03 RCA：边锋（sw）批前登录探针（作者裁决项1=(a)：内嵌 gateway preflight）────
    //   纯 HTTP 零 CDP 零写入：读 runner/tmp/sw-auth.json 缓存 token → GET /account/profile；
    //   401 / 无缓存 / 请求异常 → failed.push（复用既有 failed 停派分支，主代理见非空即停，禁带病派批）。
    //   只对书单含 sw-api 的批生效；不改端口探测语义、不动既有锚点逻辑。
    if (books.some(b => String((b && b.l1 && b.l1.runner) || '').includes('sw-api'))) {
      const sp = await swLoginProbe();
      if (sp.ok) log('info', 'preflight sw 登录探针通过', { port: 9233, detail: sp.detail });
      else failed.push({ port: 9233, profile: '', error: `sw-login-dead→先跑 SW_LOGIN_PROBE=1（${sp.detail}）` });
    }
    const allUp = failed.length === 0;
      log(allUp ? 'info' : 'error', 'preflight 完成',
        { n: books.length, ports: rows.length, autoStarted: autoStarted.length, failed: failed.length });
      return send(res, 200, { checkedAt: iso(), allUp, ports: rows, autoStarted, failed,
        batchId: batchIdP || null, booksSha256: shaP, shaAnchor: batchIdP || null,
        msg: allUp
          ? (autoStarted.length ? `预检通过（自动拉起 ${autoStarted.length} 口）` : '预检通过，端口全部就绪')
          : `预检失败：${failed.length} 口拉起异常，禁派批` });
    }

    if (p === '/ledger/reserve-engines') {
      return send(res, 501, { error: 'not-implemented', note: '2026-10-19 引擎号机制整体废弃（作者令）：号段分配/账本 engine-ledger.json 已删，本端点不会再启用' });
    }

    // ── 批完即关端口（2026-10-19 作者令，推翻 2026-10-16「空闲 ≥10min 关」）──────────────────
    // 2026-10-22 提速刀②后主调用方=batch-summary?stage4Wait=&autoClose=1（L4 收口自动关，子代理不再单独调本端点）；
    //   本端点保留为手动/兼容入口，语义零变化。防误关：存在未完结批或网关子进程在跑 → 409 拒绝。
    if (p === '/ports/close' && req.method === 'POST') {
      // 2026-10-22 提速刀②重构：关闭逻辑抽为 doPortsClose()（与 batch-summary?autoClose=1 共用），本端点语义零变化
      const r = await doPortsClose();
      if (r.error === 'busy') {
        log('info', 'ports/close 拒绝（在途批/子进程在跑）', { batches: r.batches, children: r.children });
        return send(res, 409, { error: 'busy', batches: r.batches, children: r.children, msg: r.msg });
      }
      log('info', '批完即关端口（按需生命周期）', { closed: r.closed, alreadyDown: (r.alreadyDown || []).length, kept: r.kept, failed: (r.failed || []).length });
      return send(res, 200, r);
    }

    return send(res, 404, { error: 'not-found', path: p });
  } catch (e) {
    log('error', 'handler 异常', { p, err: String(e && e.stack || e) });
    return send(res, 500, { error: String(e && e.message || e) });
  }
});

// ───────────────────────── 启动 ─────────────────────────
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(LOCKDIR, { recursive: true });
fs.mkdirSync(LOGDIR, { recursive: true });
recover();
server.listen(CFG.port, CFG.bind, () => {
  log('info', '网关就绪', { port: CFG.port, bind: CFG.bind, auth: CFG.token ? 'bearer' : 'none', dry: CFG.dry, pid: process.pid });
  schedule();
});
setInterval(() => { try { sweepLock(); schedule(); } catch {} }, 30000);

// ───────────────────────── 端口生命周期（2026-10-20 晚 作者令「内存优化三层 all execute」：常驻收缩 + 空闲轮换） ─────────────────
// 【现行 2026-10-20 晚】推翻同日早「27 口全部常驻+永不关」——实测 WSL 12Gi 用 10Gi、27 个无头 Chrome 空转吃 ~10GB。
//   ①ensure-port 加内存减负 flags（每实例 ~400MB→~250MB）；
//   ②常驻收缩到 12 口（登录态敏感/高频），其余受管口=按需：preflight ensurePort 拉起 + 批末 /ports/close 关闭
//     （cookie 在持久 profile 不丢；创量 chuangliang_session 是进程级会话 cookie 例外，mobgi-login 无头自动重登已验 exit 0）；
//   ③常驻口轮换：uptime > PM_ROTATE_HOURS(缺省 8h) 且无在途批/子进程 → closePort+ensurePort 重启，治 RSS 膨胀；
//     9223/9263 宜阅 yft=进程级会话 cookie、重启必死 → 轮换豁免。
//   常驻 12 口：9223 宜阅GaiaA / 9224 巨量A / 9225 创量A / 9228 9229 点众A×2 / 9230 七猫A / 9232 知乎A /
//     9233 边锋 / 9234 番茄A / 9272 知乎B / 9274 番茄B（9240 central 2026-10-22 作者令踢出→**2026-11-18 作者令重新列入=B 侧常驻，供 L8 起量素材轮询**；A 侧仍不常驻）。
//   2026-10-22 作者令「电脑1以后的九州端口持续常驻有头」→ B 机加 9250 九州（有头；START form=headed）。
//   按需 15 口（批末关）：9231 ttclip、9236-9239 创量池A、9263-9265/9268-9270 B 段、9276-9279 创量池B。
//   9280 central B 作者令不开（2026-10-20 定，不再每次确认）。
//   聚合池段（yy 9241-9243 / qm 9244-9246 / l1 9255-9259）不入名单：由各 pool 脚本克隆实例，
//   account.mjs START 无其启动规格 → ensurePort(池口) 会 throw，网关巡检无法代为保活，维持「池自管自清」。
// 【历史】2026-10-20 早「27 口全部常驻」、2026-10-19「批完即关+常驻保活二分」、2026-10-16「空闲≥10min 关」均已废。
// 2026-10-22 A/B 分机剥离：拆 RESIDENT_A / RESIDENT_B（各机只保活本账号常驻口）
const RESIDENT_A = [9223, 9224, 9225, 9228, 9229, 9230, 9232, 9233, 9250]; // A 机常驻：宜阅Gaia/巨量/创量/点众×2/七猫/知乎 + 九州9250（2026-10-22 作者令「电脑1以后的九州端口持续常驻有头」——九州登录态只活在进程内存（profile cookie 库 0 行），关实例即掉登，故 D 机同机器1口径常驻保活；START form=headed）+ 边锋9233（2026-10-28 作者令「AB双账号的边锋设置为有头常驻」→ A 机同 RESIDENT_B 补入 9233；START[9233] form=headed 10-27 已改；边锋 IP 免登已失效+会话短命≈20min，常驻有头=会话活在浏览器进程内+人工登录窗口常在；**2026-11-03 RCA：免登真死已实测**——清 nds 域存储+cookies 后导航根域与 /works 仍停 code-login〔E1/E2/E3 全败〕，须作者人工登录，批前由 preflight sw-login-dead 停派、巡检 9233 停 code-login 打 warn 去抖）（9234 番茄A 仍按需；9240 central 2026-10-22 作者令踢出——小说后台不需要登录）
const RESIDENT_B = [9272, 9274, 9250, 9233, 9240]; // +9240 central（2026-11-18 作者令「重新列入常驻」＝L8 起量素材轮询，机器1 WSL；推翻 2026-10-22 踢出令）                               // B 机常驻：知乎B/番茄B + 九州(9250，2026-10-22 作者令「电脑1以后的九州端口持续常驻有头」，START form=headed 有头拉起) + 边锋9233（2026-10-27 作者令保活：边锋服务端会话短命≈20min、批末 close 重拉实例无会话且 IP 免登已失效〔新实例停 code-login〕→ 每批 401/exit3 全灭〔batch-20261027-1720/1735 四本实锤〕；常驻有头=会话活在浏览器进程内+人工登录窗口常在，START form=headed；**2026-11-03 RCA 本机实测：免登真死**——出网 IP 183.178.235.157→117.152.81.237，清存储+cookies 后根域与 /works 仍停 code-login，E1/E2/E3 全败 exit 3，须作者人工登录；旧口径「空 profile 打开即进系统」作废）（其余 B 段按需 preflight ensure + 批末 close）
const RESIDENT_A_B = [9223, 9224, 9225, 9228, 9229, 9230, 9232, 9233, 9250, 9272, 9274, 9240]; // 多账号共机回退用（=RESIDENT_A∪RESIDENT_B；9240 central 2026-11-18 随 B 侧重新常驻（L8 起量素材，推翻 2026-10-22 踢出令）；9250 九州 A/B 共用常驻；9233 边锋 A/B 共用账号同端口，2026-10-28 起两侧均常驻有头）
const RESIDENT_C = [9303, 9304, 9305, 9308, 9309, 9310, 9312, 9313, 9314, 9316, 9317, 9318, 9319, 9330]; // 2026-10-20 三账号：C=机器2（desktop-30evfln，16GB）常驻 13 口——9 平台口+创量池五档（9305+9316-9319，五档常驻省每批登录费）；2026-10-23 作者令接 C 机九州 → **+9330**（九州 C，START form=headed 有头；九州登录态只活在进程内存关实例即掉登，故常驻保活，与 A 9250/B 9250 同口径；有头巡检依赖 start-gw.sh `export DISPLAY=:0`）
const RESIDENT_D = [9343, 9344, 9345, 9348, 9349, 9350, 9352, 9353, 9354, 9356, 9357, 9358, 9359, 9370]; // 2026-10-23 四账号：D=客户机机器4（Windows+WSL 台式机常开，作者定「台式机/常开」→ 整段常驻照 C 口径）14 口——9 平台口+创量池五档+九州9370（有头；DISPLAY=:0 同 C）
const RESIDENT_PORTS = new Set([].concat(
  GW_ACCOUNTS.includes('A') ? RESIDENT_A : [], GW_ACCOUNTS.includes('B') ? RESIDENT_B : [], servesC() ? RESIDENT_C : [], servesD() ? RESIDENT_D : [])); // 按本网关服务账号取（A 机 8 口 / B 机 2 口 / C 机 13 口 / D=客户机 14 口；多账号共机时取并集）
const IDLE_KEEP = new Set([...RESIDENT_PORTS, ...(GW_ACCOUNTS.includes('B') ? [9280] : [])]);   // 关闭豁免名单（9280=central B 不开，仅 B 机带；A 机不带）
const ROTATE_EXEMPT = new Set([].concat(GW_ACCOUNTS.includes('A') ? [9223] : [], GW_ACCOUNTS.includes('B') ? [9263] : [], servesC() ? [9303] : [], servesD() ? [9343] : []));    // 宜阅 yft 进程级会话 cookie（9223 A/9263 B/9303 C/9343 D 各机），重启即死 → 不轮换
const GC_AFTER_HOURS = +(process.env.PM_ROTATE_HOURS || 8); // 轮换阈值（小时）；PM_ROTATE_HOURS=0 关闭轮换
// 取端口监听进程已运行秒数（lsof+ps；取不到=0 → 视为新起不轮换）
function procAgeSec(port) {
  try {
    const pid = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN | head -1`, { encoding: 'utf8' }).trim();
    if (!pid || !/^\d+$/.test(pid)) return 0;
    const et = execSync(`ps -o etimes= -p ${pid}`, { encoding: 'utf8' }).trim();
    const s = parseInt(et, 10);
    return Number.isFinite(s) && s > 0 ? s : 0;
  } catch { return 0; }
}
let keepAliveBusy = false;                              // 巡检互斥：上一轮 ensurePort 未完则跳过本轮
let swPageLoginState = null;                            // 2026-11-03 RCA：9233 页面登录态去抖记忆（null=未知首查必报；true=停登录页；false=正常）
// 2026-11-03 RCA 裁决项（步骤7）：9233 巡检追加页面登录态告警（只读 /json/list，零 CDP 零写）
//   url 含 code-login → log warn「常驻口页面停登录页」；仅状态变化时打印（去抖），不改轮换不改 probe。
async function swPageLoginWatch() {
  try {
    const r = await fetch('http://127.0.0.1:9233/json/list', { signal: AbortSignal.timeout(3000) });
    const list = await r.json();
    const tab = (Array.isArray(list) ? list : []).find(x => x && x.type === 'page' && String(x.url || '').includes('sweetystory'));
    if (!tab) { if (swPageLoginState !== 'no-tab') { swPageLoginState = 'no-tab'; log('warn', '常驻口页面停登录页', { port: 9233, url: '（无 sweetystory tab）' }); } return; }
    const url = String(tab.url || '');
    const atLogin = /code-login/i.test(url);
    if (atLogin) { if (swPageLoginState !== true) { swPageLoginState = true; log('warn', '常驻口页面停登录页', { port: 9233, url }); } }
    else if (swPageLoginState !== false) { swPageLoginState = false; log('info', '常驻口页面登录态恢复', { port: 9233, url }); }
  } catch (e) { const m = String(e && e.message || e); if (swPageLoginState !== 'err') { swPageLoginState = 'err'; log('warn', '常驻口页面停登录页', { port: 9233, url: '检查失败: ' + m.slice(0, 80) }); } }
}
async function keepAlivePass(why) {
  if (keepAliveBusy) return;
  keepAliveBusy = true;
  try {
    const relaunched = [], rotated = [], failed = [];
    const TERMINAL = ['success', 'failed'];
    const busy = activeBatches().some(b => (b.tasks || []).some(t => !TERMINAL.includes(t.state))) || children.size > 0;
    for (const port of RESIDENT_PORTS) {
      try {
        if (!(await probe(port, 1500))) {               // DOWN → 按 START 规格拉起（≤30s/口）
          const r = await ensurePort(port);
          relaunched.push({ port, status: r.status });
          continue;
        }
        if (port === 9233) await swPageLoginWatch();    // 2026-11-03 RCA 步骤7：边锋常驻口页面登录态告警（去抖，仅状态变化打印）
        // 第③层轮换：uptime 超阈值且无在途批/子进程 → 重启（治 RSS 膨胀；yft 豁免；busy 时跳过本轮）
        if (GC_AFTER_HOURS > 0 && !ROTATE_EXEMPT.has(port) && !busy) {
          const age = procAgeSec(port);
          if (age > GC_AFTER_HOURS * 3600) {
            log('info', '常驻口轮换重启（uptime 超阈值）', { port, hours: +(age / 3600).toFixed(1) });
            await closePort(port);
            const r = await ensurePort(port);
            rotated.push({ port, status: r.status });
          }
        }
      } catch (e) { failed.push({ port, error: String(e && e.message || e).slice(0, 160) }); }
    }
    if (relaunched.length || rotated.length || failed.length) log(failed.length ? 'error' : 'info', '常驻口保活', { why, relaunched, rotated, failed });
  } catch (e) { log('error', '常驻口保活异常', { why, err: String(e && e.message || e) }); }
  finally { keepAliveBusy = false; }
}
// 2026-11-08 作者令「L1 口真 down 断根」：GW_KEEPALIVE=0 → 常驻口保活整体关闭（启动拉齐+60s 巡检+8h 轮换全停）；
//   缺省/=1=旧行为零扰动。配套：start-gw.sh 缺省 export GW_KEEPALIVE=0 + 两机 boot 自启网关段下线 = 三层断根。
if (process.env.GW_KEEPALIVE === '0') {
  log('info', '常驻口保活已关闭（GW_KEEPALIVE=0）：不拉齐不巡检不轮换，端口 down 后无人再拉', { ports: [...RESIDENT_PORTS] });
} else {
  keepAlivePass('启动拉齐');                               // 启动即拉齐常驻 12 口（异步执行，不阻塞 listen）
  setInterval(() => keepAlivePass('巡检'), 60000);         // 每 60s 巡检常驻口：probe+拉起+超时轮换
}
