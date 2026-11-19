#!/usr/bin/env node
// runner/cl-nb-api-watch.mjs —— 创量【标准版】NB 项目消耗监测 + 自动暂停（官方 API 主源 ＋ 巨量网页第二通道·双源）
//
// 2026-10-31 作者令：「NB监测目前是冻结的状态是因为我要更换内核了 / 通过官方 api 去调取创量侧标准版的数据 /
//   六月传媒科技-旧版超超小-88 这个账户下的项目 / 依然是大于1即停 / 集成到原网页中」
//   2026-10-31 作者令二改：「把阈值改成6，舍弃以前的1」→ 缺省阈值=6 元（>6 即停）
//   2026-11-02 作者令六改：「把NB监测阈值上调到八块」→ 缺省阈值=8 元（>8 即停，原 6 作废）
//   2026-10-31 作者令三改：「直接接上巨量，按照以前的方式去找到六月传媒科技-旧版超超小-88 ID：1880352800337419
//     的项目并监测接入网页」→ 巨量第二通道定稿（探针链 nb-oc-* 实证）：该广告主账户级有实时消耗，但
//     ad.oceanengine.com 新版/旧版「项目」列表都是 0 行——NB 项目在**旧版「单元」视图**里（NB 名在 project_name）；
//     列表接口 /ad/api/promotion/ads/list 只认页面 UI 点击产生的 _signature（直载/裸回放=0 行），
//     签名只绑 URL 不绑 body → 契约=点「单元」拿新鲜签名 URL + 自定 limit=50 分页回放全量单元 → 按 project 聚合。
//     口径=任一源（API∪巨量）>阈值即停；暂停仍走创量 API updateStatus；故障只降级不中断，网页可看
// → 旧档 cl-oc-nb-watch.mjs（CDP 9248 创量会话 + 9249 巨量第二通道，智擎 OcProjectPanel）随内核更换退役；
//   本跑手改走创量官方开放网关 aigw.mobgi.com，**只查标准版**（clProductVer=0），账户钉死「六月传媒科技-旧版超超小-88」。
//   （2026-10-31 三改：创量侧改 API 后，旧档的巨量第二通道按原契约并回本跑手——见下方 OC 段）
// 2026-11-02 作者令四改：「NB监测系统改账户为 六月传媒科技-旧版抖汐NB-10 。1880479582611786」
//   → 监测账户昵称与巨量第二通道 aadvid 同步换新（原「六月传媒科技-旧版超超小-88」/ 1880352800337419 作废）；
// 2026-11-03 作者令七改：「NB监测多加一个账号 六月传媒科技-旧版抖汐NB-40 id：1880479615505418」→ **双账户并存监测**：
//   ① 账户列表（逗号分隔）缺省 = 六月传媒科技-旧版抖汐NB-10,六月传媒科技-旧版抖汐NB-40（原单账户口径作废，单值 env 仍兼容）；
//   ② 巨量第二通道**两腿并行**：aadvid 列表与账户列表**按顺序一一对应**（第 i 个账户配第 i 个 aadvid），长度不符=exit 4 禁猜；
//   ③ 标签隔离硬闸：ocAttach 只认/只关 `aadvid=<自己>` 的标签，绝不碰另一腿的标签（防串户误关、防归位跳错账户）；
//   ④ 暂停按**账户分组**各发一次 updateStatus（project_id 跨账户隔离，合并发=串户风险）；台账 acc/media 改逗号拼接、
//      新增 accs/oc_legs 纯追加字段（网页向后兼容），hit_oc/oc_err=两腿合计/拼接；
//   ⑤ 每腿独立退避与限龄快照（一腿掉登录不拖垮另一腿）。
// 2026-11-06 作者令八改（「开」）：巨量腿 `巨量签名响应异常(code=0 rows=0)` **不再判故障**——
//   code=0 ∧ rows=0 = 该广告主 0 个推广单元（**空数据态 = 合法数据**，非 renderer/权限故障）→ 不抛错，
//   交 ocReplayUnits 拉空列表（其 `length<50` 即 break，天然支持 0 行），上层记 `单元 0 条 · 空数据态`，
//   腿保持健康。原把它与真故障同抛 → 腿进 3 次重试+退避 → 每轮 `巨量降级`、单轮 20s 被拖到 105s
//   （辉鑫鑫新号 11-06 实测）。真故障（code≠0／非 JSON／空体／超时／导航）与掉登录路径**一律不变**；
//   「9249 登录无权限(H2)」若发生仍会以别的形态暴露，由 `nb-acc-check` 预检把关（11-06 RCA 已裁 H1）。
// 2026-11-02 作者令五改：「NB监测想办法把巨量接进去」→ 实证巨量腿**已接**（D 机 pid 常驻、src=api+oc、mode=双源、
//   新 aadvid 生效），但当日降级率 41%（巨量成功 345 次 / `巨量签名响应异常 code=null rows=0` 238 次，
//   主源另有 94 次 `项目列表查询失败: undefined`）＝网页间歇跳「巨量降级·API 单源」＝作者观感「没接进去」。
//   → 稳定性四刀（网页 admin/nbwatch.html 零改动，台账只追加字段向后兼容）：
//     ① 取数整体重试：归位→点单元→回放 打包成一单元，失败重来，`CL_NB_OC_RETRY` 缺省 3（掉登录不重试，交外层退避）
//     ② 归位改条件等待：原固定 `sleep(9000)` → 轮询「URL 已在项目视图 ∧『单元』页签可点」即返（≤20s），
//        导航中 evaluate 必抛 → safeEv 容错；既提速又不再因慢渲染误判
//     ③ 失败轮保留**限龄快照**：原故障即清快照（整轮丢巨量数据）→ `CL_NB_OC_STALE` 缺省 180s 内沿用上次成功快照
//        （当日累计消耗，旧几分钟仍有效且有 oc_err 标注），超龄才清空回退纯 API 单源
//     ④ `clPost` 非 JSON／空壳 JSON（无 code 无 message）→ 自愈重试 ≤2 次，终态给可读报错（根治「…: undefined」）
//   另修 `ocClickSignedUrl` 监听泄漏：finally 恢复 `ws.onmessage` + 关 Network（原中途 throw 不恢复 → 重试链式嵌套旧 handler）
//
// 2026-11-03 作者令八改：「本身是有暂停日志的！暂停过的项目不再二次暂停！这样便于作者对已暂停过的项目恢复投放」
//   → **暂停记忆（永久）取代白名单**：项目拿到过 pause_ok 回执即入记忆（真源=本台账，启动时重建、跨轮跨重启跨天永不过期），
//     此后**永不再发任何 DISABLE**——作者在巨量/创量后台手动恢复投放后不会被追停 = 天然白名单，零配置零划入动作。
//     记忆键 = `acc|project_id`（project_id 跨账户隔离，带账户防串豁免），旧档 cl-oc-nb-watch 无 acc 字段的真暂停记录
//     （pause_ok/pause_repair）按裸 id 并入（oceanengine project_id 平台全局唯一；不并=恢复旧项目会被追停一次）；
//     只认真发成功记录：pause_dry/pause_fail 不入。豁免一处过滤四路生效：due（新命中+sweep 兜底都不发）、
//     verify 统计（不再把已接管项报成「未暂停」假警）、DRY 影子报文、轮日志留痕。
//     解除（让监测重新接管）= 作者发令 → 从台账过滤该 acc|id 的 pause_ok 行（备份+原子改写）→ 下轮重新纳入监测。
// 规则（2026-10-31 三改后=双源）：
//   范围 = 该账户下、项目名严格以 NB 开头的项目；当日累计消耗 > 阈值(缺省 8 元) → DISABLE（不看投放状态，幂等）
//   记忆 = pause_ok 过的项目永久豁免（2026-11-03 八改，见上方专条）——**停过一次=作者已接管，永不再二次暂停**
//   双源 = 创量官方 API（主源）∪ 巨量网页第二通道（9249·aadvid 1880479582611786）——任一源超阈值即停；
//          巨量通道故障/掉登录 → 自动降级 API 单源继续（不中断），oc_err 写台账、网页标「巨量降级」
//   台账 = 写同一个 logs/cl-oc-nb-watch.jsonl（schema 同旧档）→ 管理端 /api/nb/status 与 NB 页零改动可用
//
// 用法：
//   node runner/cl-nb-api-watch.mjs            常驻轮询（缺省 10s 一轮）
//   node runner/cl-nb-api-watch.mjs --once     只跑一轮（测试/巡检用）
// 环境变量：
//   CL_NB_THRESHOLD=8       消耗阈值（元，严格大于才停；2026-11-02 作者令上调 8，原 6 作废）
//   CL_NB_INTERVAL=10       轮询间隔（秒）
//   CL_NB_DRY=1             影子模式：只报不发（缺省真发——作者令「大于1即停」为常设授权）
//   CL_NB_ROLE=watch|verify 角色（沿用旧档双机分工）：watch=暂停机（缺省，唯一真发）／verify=核验机（只查不发，强制影子）
//   CL_NB_ACC_NAME          监测账户昵称，**逗号分隔可多账户**（缺省「六月传媒科技-旧版抖汐NB-10,六月传媒科技-旧版抖汐NB-40」；
//                           任一昵称命中数≠1 = exit 4 禁猜。2026-11-03 作者令加 NB-40）
//   CL_NB_PREFIX=NB         项目名严格前缀
//   CL_NB_OC=0              关闭巨量第二通道（缺省开启；通道故障自动降级 API 单源，不中断）
//   CL_NB_OC_EVERY=6        巨量腿轮询节奏：每 N 轮跑一次（其余轮复用快照；UI 点击签名契约单轮 ~15-20s）
//   CL_NB_OC_RETRY=3        取数重试次数（归位→点单元→回放 整体重试；2026-11-02 五改，掉登录不重试）
//   CL_NB_OC_STALE=180      故障轮沿用上次成功快照的最长年龄（秒；超龄才清空回退纯 API 单源；2026-11-02 五改）
//   CL_NB_OC_PORT=9249      巨量第二通道口（.nbwatch2-ocean-profile，account.mjs START 规格，ensure-port 自愈拉起）
//   CL_NB_OC_ADVID=1880479582611786,1880479615505418  巨量侧 NB 广告主，**逗号分隔与 CL_NB_ACC_NAME 顺序一一对应**
//                           （NB-10→1880479582611786、NB-40→1880479615505418，2026-11-03 作者给定；长度不符=exit 4 禁猜）
//   CL_NB_MAX_PAGES=10      单轮最大翻页数（按当日消耗降序，页尾 <= 0 即停）
//   CL_NB_SWEEP=60          兜底重发周期（轮；DISABLE 幂等。2026-11-03 八改后：入记忆项永不再发 → 本兜底只覆盖
//                           「暂停失败待重试」与「首停当轮」的项目；记忆外的已停项目不再周期重发）
//   CL_NB_LEDGER            台账路径（缺省 <repo>/logs/cl-oc-nb-watch.jsonl）
//   CL_NB_API_BASE          缺省 https://aigw.mobgi.com
//   CL_TOKEN_PATH           缺省 ~/.chuangliang_ad/token.json（cl-ad skill 的 API Key 落盘处）
// 凭据：创量 API Key（cl-ad skill `login save-key` 落 ~/.chuangliang_ad/token.json，含 product_ver）。
//       token 缺失/失效 → 写 round_error 台账并 exit 3（不猜、不换路、不自动重登）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                        // chrome-auto-memory/（本文件在 runner/ 下，退一层）
const LEDGER = process.env.CL_NB_LEDGER || path.join(ROOT, 'logs', 'cl-oc-nb-watch.jsonl');
const API_BASE = process.env.CL_NB_API_BASE || 'https://aigw.mobgi.com';
const TOKEN_PATH = process.env.CL_TOKEN_PATH || path.join(process.env.HOME || '', '.chuangliang_ad', 'token.json');

let THRESHOLD = Number(process.env.CL_NB_THRESHOLD || 8);  // 2026-11-02 作者令「把NB监测阈值上调到八块」（原 6 作废）；值可被账户配置文件覆盖（见 readCfg）
const INTERVAL = (Number(process.env.CL_NB_INTERVAL) || 10) * 1000;
// 角色（沿用旧档双机分工）：watch=暂停机（缺省，唯一真发）／verify=核验机（只查不发，强制影子）
const ROLE = process.env.CL_NB_ROLE === 'verify' ? 'verify' : 'watch';
const DRY = process.env.CL_NB_DRY === '1' || ROLE === 'verify';
let PREFIX = process.env.CL_NB_PREFIX ?? 'NB';   // 显式传空串=不过滤前缀（探测用；|| 会把 '' 吃掉回落 NB）
const MAX_PAGES = Number(process.env.CL_NB_MAX_PAGES || 10);
const SWEEP = Number(process.env.CL_NB_SWEEP || 60);
const ONCE = process.argv.includes('--once');

// ── 账户唯一真源 `runner/nb-accounts.json`（2026-11-03 作者裁决「配合单真源改造」）──────────
//   · 优先级：env 显式覆盖 > nb-accounts.json > 内置双账户缺省
//   · **nick 与 advid 同一条记录 = 显式配对**——旧「两个逗号列表按位置配对」写反即串户（拿 A 账户项目去停 B 账户），
//     本版从结构上杜绝；env 覆盖档仍按位置配对（向后兼容），长度不符照旧 exit 4 禁猜
//   · **热加载**：readCfg 比 mtime，文件变了返回新对象 → oneRound 据此重建账户/腿，**加减账号免重启**
//   · 细则唯一真源 = docs/NB-ACCOUNTS-SOP.md
const ACCOUNTS_FILE = process.env.CL_NB_ACCOUNTS || path.join(ROOT, 'runner', 'nb-accounts.json');
const ENV_OVER = !!(process.env.CL_NB_ACC_NAME || process.env.CL_NB_OC_ADVID);  // 显式 env=临时覆盖档，不读文件
const ALLOW_EMPTY = process.env.CL_NB_ALLOW_EMPTY === '1';   // 2026-11-09 C 侧自助加号空档：0 账户合法空转待加（热加载自动开测）
const FALLBACK_ACCOUNTS = [
  { nick: '六月传媒科技-旧版抖汐NB-10', advid: '1880479582611786', enabled: true },
  { nick: '六月传媒科技-旧版抖汐NB-40', advid: '1880479615505418', enabled: true },
];   // 文件缺失时的兜底（2026-11-02 换 NB-10 / 2026-11-03 加 NB-40）
let cfgCache = { mtime: null, cfg: null };
function readCfg() {
  if (ENV_OVER) {   // env 覆盖档：两列表按位置配对（旧用法兼容）
    const names = (process.env.CL_NB_ACC_NAME || '').split(',').map(s => s.trim()).filter(Boolean);
    const vids = (process.env.CL_NB_OC_ADVID || '').split(',').map(s => s.trim()).filter(Boolean);
    if (OC_ON && names.length !== vids.length) {
      stop(`env 覆盖档账户数与 aadvid 数不符（${names.length} vs ${vids.length}，按位置配对=禁猜）→ 两值写齐同序，或改用 ${ACCOUNTS_FILE}`, 4);
    }
    return {
      threshold: Number(process.env.CL_NB_THRESHOLD || 8), prefix: PREFIX,
      accounts: names.map((nick, i) => ({ nick, advid: vids[i] || '', enabled: true })), src: 'env',
    };
  }
  let mtime = 0;
  try { mtime = fs.statSync(ACCOUNTS_FILE).mtimeMs; } catch { mtime = 0; }   // 不存在 → 0 → 走内置缺省
  if (cfgCache.cfg && mtime === cfgCache.mtime) return cfgCache.cfg;         // 未变 → 复用（热加载判据）
  let cfg;
  if (mtime) {
    let j;
    try { j = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')); }
    catch (e) { stop(`账户配置读取失败（${ACCOUNTS_FILE}）：${e.message} → 修好 JSON 才能跑（禁带病跑）`, 4); }
    const list = Array.isArray(j && j.accounts) ? j.accounts : [];
    cfg = {
      threshold: Number(process.env.CL_NB_THRESHOLD || (j.threshold || 8)),
      prefix: process.env.CL_NB_PREFIX ?? (j.prefix || 'NB'),
      accounts: list.filter(a => a && a.nick).map(a => ({ nick: String(a.nick).trim(), advid: String(a.advid || '').trim(), enabled: a.enabled !== false })),
      src: 'file',
    };
    if (!cfg.accounts.length && !ALLOW_EMPTY) stop(`账户配置 0 个账户（${ACCOUNTS_FILE}）→ 至少留 1 个（自助加号空档用 CL_NB_ALLOW_EMPTY=1 空转待加）`, 4);
  } else {
    cfg = {
      threshold: Number(process.env.CL_NB_THRESHOLD || 8), prefix: PREFIX,
      accounts: FALLBACK_ACCOUNTS.map(a => Object.assign({}, a)), src: 'builtin',
    };
  }
  const enabled = cfg.accounts.filter(a => a.enabled);
  if (OC_ON) for (const a of enabled) if (!a.advid) {
    stop(`账户「${a.nick}」缺 advid（${ACCOUNTS_FILE}）→ 补 19 位巨量 aadvid，或 CL_NB_OC=0 只走 API 单源`, 4);
  }
  if (!enabled.length && !ALLOW_EMPTY) stop(`账户配置无启用账户（${ACCOUNTS_FILE}）→ enabled:true 至少留 1 个（自助加号空档用 CL_NB_ALLOW_EMPTY=1）`, 4);
  cfgCache = { mtime, cfg };
  return cfg;
}

const log = m => console.log(`[${new Date().toISOString()}] ${m}`);
const stop = (m, c = 2) => { console.error('STOP:', m); process.exit(c); };
const bj = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 北京日期（原 toISOString 为 UTC，0~8 点会错一天）

// ── 台账（schema 同 cl-oc-nb-watch.mjs，管理端 /api/nb/status 直接可读）────────────
function audit(rec) {
  try { fs.mkdirSync(path.dirname(LEDGER), { recursive: true }); fs.appendFileSync(LEDGER, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, rec)) + '\n'); }
  catch (e) { log(`[台账] 写入失败 ${e.message}`); }
}

// ── 暂停记忆（2026-11-03 作者令八改「暂停过的项目不再二次暂停，便于作者手动恢复投放」）──────────
//   真源 = 本台账的 pause_ok 事件（唯一带真回执 batch_id 的暂停记录）；启动重建一次，之后每次 pause_ok 即时累加。
//   记忆键 = `acc|project_id`——project_id 跨账户隔离（合并发即串户，见 pause 段注释），必须带账户防误豁免；
//            另设**裸 id 集合**收旧档 cl-oc-nb-watch 的 pause_ok/pause_repair（该档单账户时代无 acc 字段，
//            实证 12 条全无；oceanengine project_id 平台全局唯一 → 裸 id 匹配安全，且不并=作者恢复旧项目会被追停一次）。
//   永久不过期：跨轮、跨重启、跨天一律有效（记忆过期=作者恢复的项目次日又被停，违背作者令）。
//   边界：只认**真发成功**的记录——pause_dry/pause_fail 不入（没真停过）。
const memKeys = new Set();                                  // acc|id（本跑手记录，带账户）
const memBare = new Set();                                  // 裸 id（旧档无 acc 字段的真暂停记录）
const memKey = (acc, id) => `${acc}|${id}`;
const memHas = x => memKeys.has(memKey(x.accNick || '', String(x.id))) || memBare.has(String(x.id));
function memLoad() {
  let recs = 0;
  try {
    for (const l of fs.readFileSync(LEDGER, 'utf8').split('\n')) {
      if (!l.includes('"pause_ok"') && !l.includes('"pause_repair"')) continue;   // 快筛（台账可达数万行，多数是 watch 轮记录）
      let r; try { r = JSON.parse(l); } catch { continue; }
      if ((r.event !== 'pause_ok' && r.event !== 'pause_repair') || !Array.isArray(r.ids)) continue;
      for (const id of r.ids) {
        if (r.acc) memKeys.add(memKey(r.acc, String(id)));    // 本跑手（带账户）
        else memBare.add(String(id));                         // 旧档（裸 id）
        recs++;
      }
    }
    log(`[记忆] 自台账重建 ${memKeys.size} 个已停项目（带账户）+ ${memBare.size} 个旧档记录（裸 id），共 ${recs} 条真暂停（${LEDGER}）→ 永不再次暂停（解除=过滤台账对应行）`);
  } catch (e) {
    log(`[记忆] 台账读取失败/不存在（首跑=正常）→ 记忆从零开始: ${e.message}`);
  }
}

// ── 创量官方 API（Bearer token + clProductVer；契约同 cl-ad skill scripts/cl-common.mjs）────
function loadToken() {
  try {
    const t = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
    if (!t || !t.access_token) return null;
    if (t.product_ver === undefined || t.product_ver === null) return null;
    return t;
  } catch { return null; }
}
const rid = () => {
  const now = new Date();
  const ts = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((v, i) => (i === 0 ? String(v) : String(v).padStart(2, '0'))).join('');
  return ts + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
};
class ClAuthError extends Error {}
async function clPost(p, body, attempt = 0) {
  const token = loadToken();
  if (!token) throw new ClAuthError(`API Key 缺失/未设产品版本（${TOKEN_PATH}）→ 跑 cl-ad skill 的 login save-key 补`);
  if (String(token.product_ver) !== '0') throw new ClAuthError(`产品版本非标准版（product_ver=${token.product_ver}）→ 本跑手只监测标准版，禁自动切版`);
  let res;
  try {
    res = await fetch(API_BASE + p, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=utf-8',
        Authorization: `Bearer ${token.access_token}`,
        'ff-request-id': rid(),
        clProductVer: String(token.product_ver),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    if (attempt < 2) { await sleep(700); return clPost(p, body, attempt + 1); }   // 2026-11-02 五改：网络瞬断自愈
    throw new Error(`网络请求失败: ${e.message}`);
  }
  if (res.status === 401 || res.status === 403) throw new ClAuthError('API Key 已失效（401/403）→ 重新获取 API Key 后 `login save-key`');
  let data = null, raw = '';
  try { raw = await res.text(); data = JSON.parse(raw); } catch { data = null; }
  // 2026-11-02 五改：非 JSON／空壳 JSON（既无 code 也无 message）→ 自愈重试 ≤2；终态给可读报错
  //   （原 `data.message || data.code` 双 undefined → 调用方抛「项目列表查询失败: undefined」，当日 94 次无从排障）
  const notObj = data === null || typeof data !== 'object';
  if (notObj || (data.code === undefined && data.message === undefined)) {
    if (attempt < 2) { await sleep(700); return clPost(p, body, attempt + 1); }
    throw new Error(notObj
      ? `服务端返回异常(HTTP ${res.status})，非 JSON（${raw.slice(0, 60)}）`
      : `服务端返回空壳 JSON(HTTP ${res.status}，无 code/message)`);
  }
  return data;
}

// ── 账户解析：逐个昵称精确命中唯一账户 ─────────────────────────────────────────────
// 2026-11-03 作者裁决「配合单真源」→ 入参改为配置文件的账户列表；并把「命中≠1」从**全机 exit 4** 改为
//   **按账户降级**：某昵称写错只跳过该账户（台账 round_error 留痕、网页可见），其余账户照常监测——
//   否则加一个写错的号会让整个监测体系停摆（原有账户一起失守）。
//   保留 exit 4 的两种情形：① 账户报表**查询本身失败**（网络/token，非改配置能修）② **全部**账户都没命中（配置整体不可用）。
async function resolveAccounts(list) {
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const data = await clPost('/MainPanelReport/AccountReport/getReport', {
      data_type: 'list', media_type: 'toutiao_upgrade',
      conditions: { owner_user_id: [], cl_app_id: [], company: [], media_project_id: [], admin_project_id: '', auto_fix_reject_material_status: '' },
      sort_field: 'stat_cost', sort_direction: 'desc',
      base_infos: ['advertiser_id', 'advertiser_nick', 'company', 'user_name'],
      page, page_size: 200,
      start_date: bj(), end_date: bj(),
      kpis: [],
    });
    if (data.code !== 0 || !data.data) throw new Error(`账户报表查询失败: ${data.message || data.code}`);   // ① 查询失败 → 上抛（保留退出语义）
    const list2 = data.data.list || [];
    rows.push(...list2);
    const total = Number(data.data.page_info?.total_count ?? 0);
    if (rows.length >= total || !list2.length) break;
  }
  const out = [], skipped = [];
  for (const a of list) {
    const hits = rows.filter(r => String(r.advertiser_nick || '').trim() === a.nick);
    if (hits.length !== 1) {
      // 2026-11-09 客户自助档（作者令「NB watch 给客户用，自己输账号就能监测」）：创量报表未命中但配置带 advid
      //   且巨量腿开着 → **降级巨量单源照常监测**（客户账号常见：只在巨量组织下、不在创量账户报表里），
      //   静默跳过=漏监测=亏钱；无 advid 或 CL_NB_OC=0 才照旧跳过该账户
      if (OC_ON && a.advid) {
        out.push({ nick: a.nick, advid: a.advid, advertiserId: '', mediaAccountId: '', company: '', ocOnly: true });
        log(`[账户] ⚠ 「${a.nick}」创量报表命中 ${hits.length} 条 → 降级巨量单源监测（客户账号档）`);
        audit({ event: 'round_error', err: `[账户] 「${a.nick}」创量命中 ${hits.length} 条 → 降级巨量单源监测（客户账号档）` });
      } else {
        skipped.push({ nick: a.nick, n: hits.length });
      }
      continue;
    }
    out.push({
      advertiserId: String(hits[0].advertiser_id), mediaAccountId: String(hits[0].media_account_id),
      nick: hits[0].advertiser_nick, company: hits[0].company, advid: a.advid || '',
    });
  }
  if (!out.length) {
    stop(`配置的 ${list.length} 个账户**全部**命中≠1（禁猜）→ 核对 ${ACCOUNTS_FILE} 的昵称是否与创量后台逐字一致；候选: ` +
      JSON.stringify(rows.slice(0, 5).map(h => h.advertiser_nick)), 4);
  }
  for (const s of skipped) {
    const msg = `账户「${s.nick}」命中 ${s.n} 条 → 本账户已跳过，其余 ${out.length} 个照常（改 ${path.basename(ACCOUNTS_FILE)} 校正昵称）`;
    log(`[账户] ⚠ ${msg}`);
    audit({ event: 'round_error', err: '[账户] ' + msg });
  }
  return out;
}

// ONLY_OC 档（2026-11-05 作者令）：跳过创量账户报表解析（无 token 也能跑），nick/advid 直取配置——
//   巨量腿只需这两个字段；advertiserId/mediaAccountId 留空（仅台账展示用）。A 侧走原 resolveAccounts。
async function resolveAccs(list) {
  if (!list.length) return [];   // 2026-11-09 C 侧自助加号空档：0 账户合法（ALLOW_EMPTY），免查报表空转待加号
  if (ONLY_OC) return list.map(a => ({ nick: a.nick, advid: a.advid || '', advertiserId: '', mediaAccountId: '', company: '' }));
  return resolveAccounts(list);
}

// ── 项目列表（标准版 /Toutiao/Project/getList；按当日消耗降序翻页，页尾 <=0 即停）────
async function fetchNbProjects(acc) {
  const today = bj();
  const out = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await clPost('/Toutiao/Project/getList', {
      conditions: JSON.stringify({
        search_field: 'project_name', search_keyword: '',
        cl_project_id: [], cl_app_id: [], user_id: [],
        media_account_id: [acc.mediaAccountId],
        companys: [], landing_type: '', delivery_mode: '',
        status_first: '', external_action: [], deep_external_action: [],
        deep_bid_type: [], ad_type: '', star_delivery_type: '', star_task_id: '',
        app_type: '', search_type: 'like', combinatorial_id: '', status: '',
        status_second: '', material_id: [],
        cdt_start_date: today.slice(0, 4) + '-01-01 00:00:00', cdt_end_date: today + ' 23:59:59',
      }),
      start_date: today, end_date: today, page, page_size: 100,
      sort_field: 'stat_cost', sort_direction: 'desc', data_type: 'list',
      select_kpi_fields: ['stat_cost', 'budget', 'company', 'status', 'user_name', 'landing_type_text',
        'external_action_text', 'project_create_time', 'advertiser_nick', 'modify_time'],
    });
    if (data.code !== 0 || !data.data) throw new Error(`项目列表查询失败: ${data.message || data.code}`);
    const list = data.data.list || [];
    total = Number(data.data.page_info?.total_count ?? list.length);
    for (const x of list) {
      const name = String(x.project_name || '');
      if (!name.startsWith(PREFIX)) continue;                       // 严格前缀（仅含 NB 的账户名不算）
      if (String(x.advertiser_nick || '') && String(x.advertiser_nick) !== acc.nick) continue; // 串户硬闸
      out.push({
        id: String(x.project_id || ''), name,
        cost: Number(x.stat_cost || 0),
        live: x.status_first === 'PROJECT_STATUS_ENABLE',            // 在投判定=主状态列（同旧档口径）
        sft: String(x.status_first_text || x.status_text || ''),
        sct: String(x.status_second_text || ''),
        adv: String(x.advertiser_nick || ''), update: String(x.modify_time || ''),
      });
    }
    if (!list.length) break;
    if (Number((list[list.length - 1] || {}).stat_cost || 0) <= 0) break;   // 降序页尾 <=0 → 后面全 0
  }
  return { rows: out, total };
}

// ── 暂停（/Toutiao/Project/updateStatus；DISABLE 幂等，回 batch_id）──────────────
async function pause(ids) {
  const data = await clPost('/Toutiao/Project/updateStatus', { project_ids: ids, opt_status: 'DISABLE' });
  if (data.code !== 0) throw new Error(`暂停失败: ${data.message || data.code}`);
  return data.batch_id || data.data?.batch_id || null;
}

// ── 巨量第二通道（2026-10-31 作者令三改；契约沿用旧档 cl-oc-nb-watch.mjs OC 段原样）────────────
//   9249 口 → ad.oceanengine.com/ad/web/std/manage?aadvid=1880479582611786（六月传媒科技-旧版抖汐NB-10）
//   页内 fetch 回放 /ad/api/agw/promotion/std/projects/list（limit 只认 10/50/100；X-CSRFToken 从 cookie 取）
//   口径=与 API 结果取并集，任一源 > 阈值即停；暂停仍走创量 API updateStatus；故障只降级不中断
const OC_ON = process.env.CL_NB_OC !== '0';
// 2026-11-05 作者令「B侧账号不需要创量api只走巨量api」：ONLY_OC 档=跳过创量账户解析与 API 主源，
//   取数与暂停全走巨量腿（B 机无创量 token 也能跑）；A 侧不设本 env = 行为逐字节不变。
const ONLY_OC = ['1', 'true'].includes(String(process.env.CL_NB_ONLY_OC || '').toLowerCase());
if (ONLY_OC && process.env.CL_NB_OC === '0') stop('CL_NB_ONLY_OC=1 与 CL_NB_OC=0 冲突（巨量腿是唯一通道）→ 二选一', 2);
const OC_PORT = Number(process.env.CL_NB_OC_PORT || 9249);
// 2026-11-03 单真源改造：advid **不再单独存列表**，随账户记录走（cfg.accounts[i].advid，readCfg 内 nick↔advid 显式配对）；
//   缺 advid 的启用账户由 readCfg fail-fast exit 4；env 覆盖档的「同序校验」也收在 readCfg。
const OC_PROJECT_URL = advid => `https://ad.oceanengine.com/promotion/promote-manage/project?aadvid=${advid}`;
// 2026-10-31 深夜定稿：NB 项目在巨量旧版「单元」视图（项目列表 0 行是表象）；签名只绑 URL 不绑 body
const OC_EVERY = Number(process.env.CL_NB_OC_EVERY || 6);   // 巨量腿每 N 轮跑一次，其余轮复用快照
const OC_RETRY = Number(process.env.CL_NB_OC_RETRY || 3);   // 2026-11-02 五改：取数整体重试次数（掉登录不重试）
const OC_STALE_MS = (Number(process.env.CL_NB_OC_STALE) || 180) * 1000; // 2026-11-02 五改：故障轮沿用快照的最长年龄
const ENSURE_PORT = path.join(ROOT, 'runner', 'ensure-port.mjs');
const J = v => { try { return JSON.stringify(v); } catch { return String(v); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms, tag) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(`${tag} 超时 ${ms}ms`)), ms)),
]);

// 端口自愈：DOWN → ensure-port 拉起（纪律：Chrome 进程只准 ensure-port 拉，禁手搓）
async function ensureChromePort(port = OC_PORT) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) return true;
  } catch {}
  log(`[巨量口] ${port} DOWN → ensure-port 拉起`);
  audit({ event: 'ensure_port', port });
  try {
    execFileSync(process.execPath, [ENSURE_PORT, String(port)], { cwd: ROOT, stdio: 'pipe', timeout: 90000 });
    await sleep(2000);
    const r2 = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) });
    if (r2.ok) { log(`[巨量口] ${port} 拉起成功`); return true; }
    throw new Error('拉起后仍不可达');
  } catch (e) {
    log(`[巨量口] ${port} 拉起失败:`, String(e.stdout || e.message || e).slice(0, 300));
    audit({ event: 'ensure_port_failed', port, err: String(e.message).slice(0, 200) });
    return false;
  }
}

async function closePage(targetId, port = OC_PORT) {
  try {
    const vr = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) });
    const bws = new WebSocket((await vr.json()).webSocketDebuggerUrl);
    await withTimeout(new Promise((res, rej) => { bws.onopen = res; bws.onerror = rej; }), 5000, 'close-ws');
    bws.onmessage = () => {};
    bws.send(JSON.stringify({ id: 1, method: 'Target.closeTarget', params: { targetId } }));
    await sleep(400);
    bws.close();
  } catch (e) { log('关页失败(忽略):', e.message); }
}

// 开新标签即 activate = 防 Chrome 后台标签冻结（renderer 挂起 → CDP evaluate 永久无响应，而 /json 的
//   title 照常显示「投放管理」极具迷惑性；2026-11-03 NB-40 新标签实测 ping 12s×3 全超时即此症）
async function openPage(url, port = OC_PORT) {
  try {
    const vr = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) });
    const bws = new WebSocket((await vr.json()).webSocketDebuggerUrl);
    await withTimeout(new Promise((res, rej) => { bws.onopen = res; bws.onerror = () => rej(new Error('open-ws 连接失败')); }), 5000, 'open-ws');
    let targetId = null, got = false;
    bws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) { targetId = m.result?.targetId || null; got = true; } };
    bws.send(JSON.stringify({ id: 1, method: 'Target.createTarget', params: { url } }));
    for (let i = 0; i < 30 && !got; i++) await sleep(100);      // 等 createTarget 响应 ≤3s（拿准 targetId 才能激活）
    if (targetId) {                                            // 开新标签即激活：防后台冻结（见上注）
      bws.send(JSON.stringify({ id: 2, method: 'Target.activateTarget', params: { targetId } }));
      await sleep(3000);                                       // 2026-11-03：400ms→3s（给被丢弃的 renderer 留重建时间，再 ping 才不白等）
    }
    bws.close();
    return targetId;
  } catch (e) { log('开新标签失败:', e.message); return null; }
}

// 挂巨量会话并 ping；卡死标签（window.open 型/冻结）ping 超时 → 关闭走重建/开新标签自愈
async function ocConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  try {
    await withTimeout(new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('oc ws 连接失败')); }), 6000, 'oc-ws');
    let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    const send = (method, params = {}) => new Promise((r, j) => {
      const i = ++id; pend.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => { if (pend.has(i)) { pend.delete(i); j(new Error(`oc CDP ${method} 无响应`)); } }, 15000);
    });
    const ev = async expression => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error('oc 页面执行异常: ' + J(r.result.exceptionDetails).slice(0, 200));
      return r.result?.result?.value;
    };
    const url = String(await withTimeout(ev('location.href'), 12000, 'oc-ping') || ''); // ping：能读 location 才算活页（2026-11-03 七改 6s→12s：oceanengine 重页首载后 renderer 仍在跑 JS，6s 必超时→误判卡死关标签）
    return { ws, ev, send, url };
  } catch (e) { try { ws.close(); } catch {} throw e; }   // 2026-11-03 七改：ping/connect 失败也关 ws（原泄漏，重试会累积）
}

// 取可用巨量会话：逐个 ping 挑响应快的 ad.oceanengine 标签（卡死标签只清 ad 域，作者的 ebp 标签不碰）；
// 全挂 → 重开新标签自愈；2026-10-31 深夜实证：有头窗被反复探测后渲染进程会整体卡死（evaluate 无响应），
// 必须 ping 挑活 + 卡死清理，否则每轮白等 20s 超时
// 2026-11-03 七改：**按 aadvid 取标签（标签隔离硬闸）**——只认/只关 `aadvid=<自己>` 的标签，另一腿的标签一概不碰
//   （否则两腿互抢同一标签=归位跳错账户=串户；卡死清理也只清自己那条腿的）。
async function ocAttach(leg) {
  const advid = leg.advid;
  const mine = u => String(u || '').includes(`aadvid=${advid}`);
  const r = await fetch(`http://127.0.0.1:${OC_PORT}/json`, { signal: AbortSignal.timeout(5000) });
  const all = await r.json();
  // 2026-11-03 七改五次（ping 超时真凶）：ensure-port 启动参数带 `--renderer-process-limit=2`（内存优化令），
  //   而 9249 的 START url 又固定开一张「巨量引擎工作台」占位页 → 3 张业务页抢 2 个 renderer 配额，
  //   多余标签的 renderer 被 Chrome 丢弃（target 还在、/json 照常报 title=投放管理，evaluate 却永久超时，
  //   activate 也唤不回）。处置：**清掉 START 遗留的工作台占位页**（跑手不需要它；作者的 ebp/其它标签不碰）。
  // ⚠️ 同日修（**关页顺序 bug，本跑手自引入**）：清占位页若跑在「开新标签」之前，Chrome 刚起时**只有那 1 张 START 页**，
  //   被关掉 = 没有标签 → 有头窗口直接退出 → 实测「拉起成功 → 15~50s 后 DOWN」反复起死 + `开新标签失败`(空错)。
  //   改：**仅当还存在其它标签时才关**（保底「至少留 1 张页」）；首轮没业务页时放行，待开出自愈标签后下轮再清。
  const allPages = all.filter(x => x.type === 'page');
  const bizPages = allPages.filter(x => !String(x.url || '').includes('business.oceanengine.com/site/account-manage'));
  if (bizPages.length) {
    for (const t of allPages) {
      if (String(t.url || '').includes('business.oceanengine.com/site/account-manage')) {
        log(`[巨量] 清 START 工作台占位页（让出 renderer 配额；余 ${bizPages.length} 张页）: ${(t.url || '').slice(0, 60)}`);
        await closePage(t.id, OC_PORT);
      }
    }
  }
  const pages = all.filter(x => x.type === 'page' && (x.url || '').includes('ad.oceanengine.com') && mine(x.url));
  const hung = [];
  for (const p of pages) {
    try {
      const s = await ocConnect(p.webSocketDebuggerUrl);   // connect+ping（12s 上限）
      const u = String(await s.ev('location.href') || '');
      try { s.ws.close(); } catch {}
      if (u && !u.includes('/login')) return { tab: p, url: u }; // 响应快的活标签
      hung.push(p);                                          // 活着但没就绪（导航中）
    } catch { hung.push(p); }
  }
  // 2026-11-03 七改三次（同日二次修订）：ping 失败 → **销毁重建**（恢复最快；实证 NB-10 多次靠重建 19s 内取数成功）。
  //   中途试过「复用 3 周期不销毁」，结果标签 renderer 被反复探测僵死后要 3 个周期（≈4 分钟）才恢复，
  //   降级窗口被拉长 3 倍——判定重建更优。NB-40 重建后新标签同样 ping 不通（页面侧 renderer CPU 207% 狂转），
  //   属该广告主页面问题，与本策略无关，仍由腿级 100s 闸兜底降级不中断。
  for (const p of hung) { log(`[巨量] 卡死标签关闭(aadvid=${advid}): ${(p.url || '').slice(0, 70)}`); await closePage(p.id, OC_PORT); }
  log(`[巨量] aadvid=${advid} 无可用标签 → 开新标签自愈`);
  const tid = await openPage(OC_PROJECT_URL(advid), OC_PORT);
  await sleep(15000);                                     // 2026-11-03 七改 10s→15s：新标签首载给足渲染时间（配合 ping 12s）
  const r2 = await fetch(`http://127.0.0.1:${OC_PORT}/json`, { signal: AbortSignal.timeout(5000) });
  const all2 = await r2.json();
  // 按 targetId 精确取自己刚开的那张（掉登录时 URL 会丢 aadvid query，按 URL 过滤会漏 → 报不出「掉登录」）
  const np = (tid && all2.find(x => x.id === tid)) || all2.find(x => x.type === 'page' && mine(x.url));
  if (!np) throw new Error(`${OC_PORT} 无 aadvid=${advid} 页面（新标签自愈失败）`);
  // 2026-11-03 七改：新标签首载慢（oceanengine 重页）→ ping 失败等 5s 重试 ≤3 次（原单次 6s 必超时=整腿降级）
  let s2 = null, u = '';
  for (let t = 1; t <= 3; t++) {
    try { s2 = await ocConnect(np.webSocketDebuggerUrl); u = String(await s2.ev('location.href') || ''); break; }
    catch (e) {
      if (t >= 3) throw new Error(`新标签 ping 未就绪(aadvid=${advid}): ${e.message}`);
      log(`[巨量] 新标签 ping 第 ${t}/3 次未就绪（${e.message}）→ 5s 后重试`);
      await sleep(5000);
    }
  }
  try { s2.ws.close(); } catch {}
  if (u.includes('/login')) throw new Error('巨量口掉登录（需人工登一次，跑手不代登）');
  return { tab: np, url: u || OC_PROJECT_URL(advid) };
}

// 巨量侧取数（2026-10-31 深夜定稿契约，探针 nb-oc-* 链实证）：① 归位旧版 promote-manage 项目视图
//   → ② Network 旁听下点「单元」→ 收带 _signature 的 ads/list 响应（直载/裸回放=0 行，只有 UI 点击有数据）
//   → ③ 签名只绑 URL 不绑 body：同签名 URL 自定 limit=50 分页回放全量单元
//   → ④ 按 project_id 聚合 NB 项目（NB 名在 project_name 字段）
// 2026-11-03 七改：改按 **leg**（一条腿 = 一个 aadvid + 对应账户）取数；退避/快照状态全落 leg 上（一腿故障不拖垮另一腿）。
async function fetchOcList(leg) {
  if (!OC_ON) return [];
  if (Date.now() < leg.backoffUntil) throw leg.backoffErr || new Error(`巨量通道退避中(aadvid=${leg.advid})`);
  const up = await ensureChromePort(OC_PORT);
  if (!up) throw new Error(`巨量口 ${OC_PORT} 不可用（ensure-port 拉起失败）`);
  const a = await ocAttach(leg);                // 按腿取标签（只认本腿；慢标签复用、3 周期判死）
  const s = await ocConnect(a.tab.webSocketDebuggerUrl);
  try {
    // 2026-11-02 五改：归位→点单元→回放 打包成一单元整体重试（当日 41% 降级率的主治）
    // 2026-11-03 七改：加**腿级总时长闸 100s**——单腿再怎么卡也只占自己 100s，不拖垮并行的另一腿与整轮
    let lastErr = null;
    const legDeadline = Date.now() + 100000;
    for (let t = 1; t <= OC_RETRY; t++) {
      if (Date.now() > legDeadline) { log(`[巨量] aadvid=${leg.advid} 已到腿级时长闸 100s，本轮放弃（第 ${t} 次尝试前）`); break; }
      try {
        await ocGotoProjectView(s, leg.advid);            // 归位（条件等待就绪，且必须在本腿账户上）
        const signedUrl = await ocClickSignedUrl(s);     // UI 点击 → 新鲜签名
        const unitRows = await ocReplayUnits(s, signedUrl); // 签名复用回放全量单元
        // 按 project_id 聚合 NB 项目（NB 名在 project_name；在投=单元投放中 或 项目启用中）
        const agg = new Map();
        for (const x of unitRows) {
          if (!x.id || !x.name.startsWith(PREFIX)) continue;
          const a2 = agg.get(x.id) || { id: x.id, name: x.name, cost: 0, live: false, accNick: leg.accNick, sct: '' };
          a2.cost += x.cost;
          if (x.us === '投放中' || x.ps === '启用中') a2.live = true;
          if (!a2.sct) a2.sct = x.ps || x.us || '';   // 项目/单元状态文案（明细快照「状态」列用；纯追加字段）
          agg.set(x.id, a2);
        }
        const hits = [...agg.values()].filter(x => x.cost > THRESHOLD);
        hits.total = agg.size;   // 全量 NB 项目数（数组附加属性；A 侧调用方零感知，ONLY_OC 日志/audit 用）
        hits.all = [...agg.values()];   // 2026-11-05 作者批准：全量 NB 项目（含 0 消耗）→ 明细快照用；暂停判定仍只看 hits，零扰动
        log(`[巨量] aadvid=${leg.advid} 单元 ${unitRows.length} 条 · NB 项目 ${agg.size} 个 · 超阈值>${THRESHOLD} 元 ${hits.length} 个（${t > 1 ? `第${t}次·` : ''}账户 ${leg.accNick}）${unitRows.length === 0 ? ' · 空数据态(0 单元=健康)' : ''}`);
        return hits;
      } catch (e) {
        if (/掉登录/.test(String(e.message || e))) throw e;   // 掉登录不重试（外层退避 10 分钟防刷）
        lastErr = e;
        log(`[巨量] aadvid=${leg.advid} 取数第 ${t}/${OC_RETRY} 次失败: ${e.message}`);
        if (t < OC_RETRY) await sleep(2500);
      }
    }
    throw lastErr || new Error(`巨量取数失败(aadvid=${leg.advid})`);
  } finally {
    try { s.ws.close(); } catch {}
  }
}

// ── 巨量侧暂停（2026-11-05 作者令「B侧账号不需要创量api只走巨量api」→ ONLY_OC 档唯一暂停通道）────
//   UI 点击路：项目页行首开关 `data-e2e="promotion_project_on-off"`（点击后由页面自己发签名请求 → 零签名逆向）
//   · 定位=行文本含 `ID: <project_id>`（列表行自带）；幂等=开关 modelvalue 已 false（未投放）→ 跳过不点
//   · 点击 → 确认层两路找（行内 oc-popover 气泡 → 全局 modal/dialog 可见按钮「确定/确认/暂停」）→ 回读 modelvalue=false 验证
//   · CL_NB_OC_PAUSE_DRY=1 = 只定位+读状态打印计划不点（上线前测试档；CL_NB_DRY=1 时本函数根本不会被调）
//   · 失败=throw → pause_fail 台账留痕+下轮重试（幂等语义与 API 档一致；行不在当前页也走此路）
async function ocPause(leg, items) {
  if (!leg) throw new Error('ocPause: 账户无对应腿（配置缺 advid）→ 核对 nb-accounts*.json');
  const up = await ensureChromePort(OC_PORT);
  if (!up) throw new Error(`巨量口 ${OC_PORT} 不可用（ensure-port 拉起失败）`);
  const a = await ocAttach(leg);
  const s = await ocConnect(a.tab.webSocketDebuggerUrl);
  const PD = ['1', 'true'].includes(String(process.env.CL_NB_OC_PAUSE_DRY || '').toLowerCase());
  const FIND = id => `[...document.querySelectorAll('tbody tr')].find(r => (r.innerText || '').includes(${JSON.stringify('ID: ' + id)}))`;
  const READST = id => `(() => {
    const tr = ${FIND(id)};
    if (!tr) return JSON.stringify({ st: 'no-row' });
    const sw = tr.querySelector('[data-e2e="promotion_project_on-off"]');
    return sw ? JSON.stringify({ st: 'ok', on: sw.getAttribute('modelvalue') }) : JSON.stringify({ st: 'no-switch' });
  })()`;
  // 搜索框按 ID 精确定位（2026-11-05 探针实证 placeholder=「输入项目ID或名称后回车搜索」）；q='' = 清搜索恢复全列表
  const setSearch = q => `(() => { const i = document.querySelector('input[placeholder*="输入项目ID或名称"]'); if (!i) return 'no-box';
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(q)});
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    i.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', keyCode: 13, bubbles: true })); i.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, bubbles: true })); return 'ok'; })()`;
  try {
    await ocGotoProjectView(s, leg.advid);   // 暂停要项目视图（取数点过「单元」，这里条件等待跳回）
    // mockguide 引导态防御（2026-11-05 实证：新账户首访强制引导 mock 态=列表只渲染示例行 ID:0000000；
    //   strip 重导航会被页面 JS 加回无效 → 正解=点引导「跳过」（firefly shepherd，一次破除，点后真行渲染实测）
    const isMock = async () => {
      if (String(await s.ev('location.href') || '').includes('ismockguide')) return true;
      return (await s.ev(`/这里是一个项目标题/.test((document.body && document.body.innerText) || '')`)) === true;
    };
    if (await isMock()) {
      const sk = await s.ev(`(() => { const b = [...document.querySelectorAll('button')].find(e => (e.offsetWidth || e.offsetHeight) && /跳过/.test((e.innerText || '').trim())); if (b) { b.click(); return 'ok'; } return 'no'; })()`);
      if (sk === 'ok') { for (let i = 0; i < 10 && await isMock(); i++) await sleep(500); }
      if (await isMock()) {   // 跳过按钮不在/没生效 → strip 重导航兜底
        await s.ev(`(location.href = ${JSON.stringify(OC_PROJECT_URL(leg.advid))}, 'nav')`);
        await ocGotoProjectView(s, leg.advid);
      }
    }
    const done = [], skipped = [], planned = [];
    for (const it of items) {
      let searched = false;
      try {
      let st = JSON.parse(await s.ev(READST(it.id)) || '{}');
      if (st.st !== 'ok') {   // DOM 直找失败 → 搜索框按 ID 定位（分页/虚拟列表/引导态都收敛到单行）
        if (await s.ev(setSearch(String(it.id))) !== 'ok') throw new Error(`行未找到（ID ${it.id}）且搜索框不可用 → ${it.name.slice(0, 26)}`);
        searched = true;
        for (let i = 0; i < 10 && st.st !== 'ok'; i++) { await sleep(500); st = JSON.parse(await s.ev(READST(it.id)) || '{}'); }
        if (st.st !== 'ok') throw new Error(`行未找到（搜索 ID ${it.id} 后 st=${st.st}）→ ${it.name.slice(0, 26)}`);
      }
      if (st.st === 'no-switch') throw new Error(`行内启用开关未找到（ID ${it.id}）`);
      if (st.on !== 'true') { skipped.push(it.id); continue; }        // 已未投放 = 幂等跳过
      if (PD) { planned.push(`${it.id} ${it.name.slice(0, 20)}`); continue; }
      // 2026-11-06 RCA B1：内层 .ovui-switch 才有 click 监听（外层包装 div NONE，A2/A3 探针实证）；内层取不到退回外层
      const clickRes = await s.ev(`(() => { const box = ${FIND(it.id)}?.querySelector('[data-e2e="promotion_project_on-off"]'); const sw = box?.querySelector('.ovui-switch') || box; if (sw) sw.click(); return sw ? 'ok' : 'gone'; })()`);
      // 确认层：行内 popover → 全局 modal/dialog（只认可见按钮）；无确认直接生效也算过
      let confirm = 'none';
      for (let i = 0; i < 8; i++) {
        await sleep(500);
        const c = await s.ev(`(() => {
          const vis = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
          const btns = [
            ...document.querySelectorAll('[data-auto-id="oc-popover"] .ovui-popover button'),
            ...document.querySelectorAll('[class*=modal] button, [class*=dialog] button, [class*=drawer] button'),
          ].filter(vis);
          const b = btns.find(x => /确定|确认|暂停/.test((x.innerText || '').trim()));
          if (b) { b.click(); return 'clicked'; }
          const sw = ${FIND(it.id)}?.querySelector('[data-e2e="promotion_project_on-off"]');
          if (sw && sw.getAttribute('modelvalue') === 'false') return 'done';
          return 'wait';
        })()`);
        if (c === 'clicked') { confirm = 'clicked'; break; }
        if (c === 'done') { confirm = 'none'; break; }                 // 无弹窗直接生效
      }
      // 回读验证（最多 5s）
      let v = 'timeout';
      for (let i = 0; i < 10; i++) {
        v = await s.ev(`(() => { const sw = ${FIND(it.id)}?.querySelector('[data-e2e="promotion_project_on-off"]'); return sw ? sw.getAttribute('modelvalue') : 'gone'; })()`);
        if (v === 'false') break;
        await sleep(500);
      }
      if (v !== 'false') {
        const diag = await s.ev(`(() => { const box = ${FIND(it.id)}?.querySelector('[data-e2e="promotion_project_on-off"]'); const sw = box?.querySelector('.ovui-switch'); return ((box?.className || 'no-box') + ' || ' + (sw?.className || 'no-inner')).slice(0, 120); })()`).catch(() => 'diag-na');
        throw new Error(`暂停回读验证失败（modelvalue=${v}，confirm=${confirm}，click=${clickRes}，cls=${diag}，ID ${it.id}）`);
      }
      done.push(it.id);
      } finally { if (searched) await s.ev(setSearch('')).catch(() => {}); }   // 用过搜索 → 无论成败清搜索恢复全列表（防残留过滤态影响下轮）
    }
    log(`[巨量暂停] ${leg.accNick} · 真停 ${done.length}/${items.length} · 幂等跳过 ${skipped.length}`
      + (PD ? ` · DRY计划 ${planned.length}：${planned.join('；')}` : '')
      + (!PD && done.length ? '：' + items.filter(x => done.includes(x.id)).map(x => `${x.name.slice(0, 22)} ${x.cost.toFixed(2)}`).join('；') : ''));
    return { done, skipped, planned };   // 幂等跳过≠跑手停过 → 调用方只对 done 记 pause_ok/入记忆（巨量侧无 batch_id=null）
  } finally {
    try { s.ws.close(); } catch {}
  }
}

// 点「单元」→ 收带签名的列表响应 URL（Network 旁听挂会话 ws 上，随 ws 关闭自动失效）
// 2026-11-02 五改：① finally 恢复 ws.onmessage + 关 Network（原中途 throw 不恢复 → 重试会链式嵌套旧 handler，
//   同一响应被逐层重复处理）；② 失败原因细分（空体／非 JSON／0 行），原统一 `code=null rows=0` 无法定位
async function ocClickSignedUrl(s) {
  const got = [];
  const orig = s.ws.onmessage;
  s.ws.onmessage = async e => {
    const m = JSON.parse(e.data);
    if (orig) orig(e);
    if (m.method === 'Network.responseReceived') {
      const u = m.params?.response?.url || '';
      if (u.includes('/ad/api/promotion/ads/list') && u.includes('_signature')) {
        const rp = m.params?.response || {};
        const rec = { url: u, body: '', st: rp.status, loc: (rp.headers || {})['location'] || '', enc: rp.encodedDataLength };
        try { const r = await s.send('Network.getResponseBody', { requestId: m.params.requestId }); rec.body = String(r.result?.body || ''); } catch (e2) { rec.takeErr = String(e2.message || e2).slice(0, 80); }
        if (!rec.body) rec.pendingId = m.params.requestId;   // 2026-11-06 RCA B2：当场取空 → 挂起等 loadingFinished 重取一次
        got.push(rec);
      }
    } else if (m.method === 'Network.loadingFinished') {
      const rec = got.find(x => x.pendingId === m.params.requestId);
      if (rec) {
        delete rec.pendingId;
        try { const r = await s.send('Network.getResponseBody', { requestId: m.params.requestId }); rec.body = String(r.result?.body || ''); if (rec.body) rec.retried = true; } catch (e3) { rec.takeErr = String(e3.message || e3).slice(0, 80); }
      }
    } else if (m.method === 'Network.loadingFailed') {
      const rec = got.find(x => x.pendingId === m.params.requestId);
      if (rec) { delete rec.pendingId; rec.fail = `${m.params.errorText || '?'}${m.params.canceled ? '/canceled' : ''}`; }
    }
  };
  try {
    try { await s.send('Network.enable'); } catch { throw new Error('Network.enable 失败（页面渲染进程忙/卡）'); }
    const clicked = await s.ev(`(() => { const c = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.textContent || '').trim() === '单元'); if (!c.length) return 'NO'; c[0].click(); return 'OK'; })()`);
    if (clicked !== 'OK') throw new Error('「单元」页签未找到（页面态异常）');
    for (let i = 0; i < 18 && !(got.length && got.some(x => x.body)); i++) await sleep(1000);   // B2：至少 1 条有体才收（空体等 loadingFinished 重取）
    if (!got.length) throw new Error('巨量签名列表响应超时（16s）');
    const last = [...got].reverse().find(x => x.body) || got[got.length - 1];   // B2：优先取最后一条 body 非空的
    let j = null; try { j = JSON.parse(last.body); } catch {}
    const nrows = (j && j.data && j.data.ads) ? j.data.ads.length : 0;
    if (!j || j.code !== 0) {
      const why = !last.body ? '响应体为空' : (j === null ? '响应体非 JSON' : `code=${j.code} rows=${nrows}`);
      const meta = `status=${last.st} loc=${last.loc || '-'} enc=${last.enc} takeErr=${last.takeErr || '-'} fail=${last.fail || '-'} got=${got.length} bodyLens=[${got.map(x => x.body.length).join(',')}]`;
      console.error(`[RCA-A6] 签名响应异常诊断 ${meta}`);
      throw new Error(`巨量签名响应异常(${why}) ${meta}`);
    }
    // 2026-11-06 作者令八改「开」：code=0 ∧ rows=0 = 0 个推广单元（空数据态=合法数据）→ 放行，
    //   交 ocReplayUnits 拉空列表（0<50 即 break）→ 上层记 `单元 0 条`，腿不再进重试/退避/降级。
    //   其余失败形态与掉登录路径一律不变（原 `|| !nrows` 已移除，见文件头八改注）。
    return last.url;
  } finally {
    if (orig) s.ws.onmessage = orig;                 // 恢复 CDP 响应分发（防重试链式嵌套）
    try { await s.send('Network.disable'); } catch {} // 关旁听（ws 已断则忽略）
  }
}

// 同签名 URL 分页回放全量单元（limit=50；页 <50 行即拉完；最多 4 页=200 单元）
async function ocReplayUnits(s, signedUrl) {
  const out = [];
  for (let page = 1; page <= 4; page++) {
    const raw = await s.ev(`(async () => {
      try {
        const csrf = (document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/)||[])[1] || '';
        if (!csrf) return JSON.stringify({ code: -1001, message: 'csrftoken cookie 缺失', n: -1 });
        const today = new Date(Date.now() + 8*3600*1000).toISOString().slice(0,10);
        const body = {"project_ids":[],"project_status":[-1],"promotion_status":[-1],"page":${page},"limit":50,
          "st":today,"et":today,"metrics_range_filter":[],
          "fields":["stat_cost","attribution_convert_cnt","attribution_convert_cost","ctr","click_cnt","active","active_cost"],
          "cascade_fields":["disable_by_cpl2"],"campaign_type":[1],"sort_stat":"create_time","isSophonx":1,"sort_order":1};
        const resp = await fetch(${JSON.stringify(signedUrl)}, { method:'POST', headers:{'Content-Type':'application/json;charset=UTF-8','X-CSRFToken': csrf}, body: JSON.stringify(body), credentials:'include' });
        const txt = await resp.text();
        let j = null; try { j = JSON.parse(txt); } catch(e) {}
        if (!j || j.code !== 0) return JSON.stringify({ code: -999, message: 'HTTP ' + resp.status + ' ' + (j ? ('code=' + j.code + ' ' + String(j.message||'').slice(0,80)) : txt.slice(0,60)), n: -1 });
        const rows = (j.data && j.data.ads) || [];
        return JSON.stringify({ code: 0, n: rows.length, list: rows.map(x => ({
          id: String(x.project_id || ''), name: String(x.project_name || ''),
          cost: Number((x.metrics && x.metrics.stat_cost) || 0),
          us: String(x.promotion_status_first_name || ''), ps: String(x.project_status_first_name || '')
        })) });
      } catch (e) { return JSON.stringify({ code: -998, message: String(e && (e.message||e)).slice(0,150), n: -1 }); }
    })()`);
    if (typeof raw !== 'string' || !raw) throw new Error('巨量回放返回空（页面导航/重载中）');
    const r = JSON.parse(raw);
    if (r.code !== 0) throw new Error(`巨量回放失败: ${r.message}`);
    out.push(...(r.list || []));
    if ((r.list || []).length < 50) break;
  }
  return out;
}

// 归位到旧版 promote-manage「项目」视图（2026-11-02 五改：原固定 `sleep(9000)` → 条件等待）
//   必要性：该口常驻 `promote-manage/ad`（单元视图），该视图下再点「单元」不会发请求 → 必须先跳回项目视图；
//   判据=URL 已在项目视图 ∧「单元」页签可点（就绪即返 ≤20s，比固定 9s 快且不因慢渲染误判）
async function ocGotoProjectView(s, advid) {
  const target = OC_PROJECT_URL(advid);                                  // 2026-11-03 七改：按腿归位到自己的 aadvid
  const safeEv = async expr => { try { return await s.ev(expr); } catch { return null; } }; // 导航中 evaluate 必抛 → 容错返 null
  const ready = async () => {
    const u = String(await safeEv('location.href') || '');
    if (u.includes('/login')) throw new Error('巨量口掉登录（需人工登一次，跑手不代登）');
    if (!u.includes(`aadvid=${advid}`)) return false;   // 不在本腿账户上 → 必须跳回（防串户）
    if (!u.includes('promotion/promote-manage')) return false;
    if (u.includes('promote-manage/ad')) return false;    // 仍在单元视图
    return !!(await safeEv(`!![...document.querySelectorAll('*')].find(e => e.children.length === 0 && (e.textContent || '').trim() === '单元')`));
  };
  if (await ready()) return;                              // 已就绪 → 零导航
  await safeEv(`(location.href = ${JSON.stringify(target)}, true)`);
  // 2026-11-03 七改：改**绝对时长上限 30s**（原「40 次 × 每次 safeEv 最长 15s」在页面渲染卡死时会把整轮拖 ~10 分钟：
  //   新标签首载慢实测踩中，oneRound 被 Promise.allSettled 一起挂住 = 监测中断）
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {                         // ≤30s 条件等待（就绪即返）
    await sleep(500);
    if (await ready()) return;
  }
  const u = String(await safeEv('location.href') || '');
  if (u.includes('/login')) throw new Error('巨量口掉登录（需人工登一次，跑手不代登）');
  if (!u.includes(`aadvid=${advid}`) || !u.includes('promotion/promote-manage') || u.includes('promote-manage/ad')) {
    throw new Error(`巨量项目页导航/就绪超时(aadvid=${advid}): ` + u.slice(0, 80));
  }
  throw new Error(`巨量「单元」页签未就绪（30s 超时，aadvid=${advid}）`);
}

// ── 单轮（2026-10-31 三改：API ∪ 巨量 双源并集；2026-11-03 七改：多账户并集 + 巨量腿按 advid 分腿并行）──
// 腿（leg）状态对象：aadvid + 对应账户；退避/限龄快照/失败计数/审计游标**全独立** → 一腿掉登录不拖垮另一腿
let accs = [], legs = [], round = 0, lastSweep = 0;                   // 2026-11-03 八改：pausedToday（只写不读）废除 → 记忆统一走 memKeys（台账重建、永久）

// ── 明细快照（2026-11-05 作者批准「NB 实时明细改从巨量拉」；B 机 ONLY_OC 无创量 token）──────────
//   每轮巨量腿汇总后**原子写** logs/nb-oc-live.json（tmp+rename）；admin /api/nb/live 在无 token 档读本文件
//   出「实时明细」，网页渲染零改动。口径：只存 cost>0 行（与创量 API 的 `cost<=0 不进表` 一致）；
//   at=各腿快照最早值（诚实反映最旧一条腿，不冒充新鲜）；某腿限龄清空 → 该腿行随之消失（明细变空，不拿陈旧行充数）；
//   一条腿都没成功取过 → 不写文件（admin 报「快照不存在」比展示空表更诚实）。A 机（有 token）走 API 原路，本写入无害冗余。
const OC_SNAP = path.join(ROOT, 'logs', 'nb-oc-live.json');
function writeOcSnapshot() {
  try {
    const withAt = legs.filter(l => l.cache.at);
    if (!withAt.length) return;
    const rows = new Map();                                     // project_id 平台全局唯一，跨腿撞 id 取先到（防重复行）
    for (const l of legs) for (const x of (l.cache.rows.all || [])) {
      if (x.cost > 0 && !rows.has(String(x.id))) rows.set(String(x.id), {
        id: String(x.id), name: x.name, cost: Math.round(x.cost * 100) / 100,
        live: !!x.live, adv: x.accNick || l.accNick || '', sct: x.sct || '',
      });
    }
    const snap = {
      at: new Date(Math.min(...withAt.map(l => l.cache.at))).toISOString(),
      written: new Date().toISOString(),
      threshold: THRESHOLD, prefix: PREFIX,
      accs: legs.map(l => l.accNick).filter(Boolean),
      total: legs.reduce((s, l) => s + (Number(l.cache.rows.total) || 0), 0),
      // 分账户 NB 项目总数（网页账号看板「项目总数」用；只取本腿成功取过数的，缺腿=不写该键 → 网页显 —）
      accTotal: withAt.reduce((m, l) => {
        if (l.accNick) m[l.accNick] = Number(l.cache.rows.total) || (l.cache.rows.all ? l.cache.rows.all.length : 0);
        return m;
      }, {}),
      rows: [...rows.values()],
    };
    const tmp = OC_SNAP + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(snap));
    fs.renameSync(tmp, OC_SNAP);                                 // 原子替换：admin 半读不到半个 JSON
  } catch (e) { log(`[明细快照] 写失败 ${e.message}`); }
}

async function oneRound() {
  round++;
  await reloadIfConfigChanged();   // 2026-11-03 单真源：nb-accounts.json 变了 → 热加载账户/腿（加减账号免重启）
  // ① 创量 API 主源：逐账户查，行带 accNick（串户硬闸在 fetchNbProjects 内按 acc.nick 校验）；ONLY_OC 档跳过（无创量 token）
  //    2026-11-09 客户账号档（a.ocOnly）同样跳过——无 advertiserId，fetchNbProjects 必炸；其消耗由 ② 巨量腿兜底
  const apiRows = [];
  if (!ONLY_OC) for (const a of accs) {
    if (a.ocOnly) continue;
    for (const x of (await fetchNbProjects(a)).rows) apiRows.push(Object.assign({}, x, { accNick: a.nick }));
  }
  const apiMap = new Map(apiRows.map(x => [x.id, x]));
  const apiHit = apiRows.filter(x => x.cost > THRESHOLD);

  // ② 巨量第二通道：每腿每 OC_EVERY 轮真跑一次（**两腿并行**，总时长=max 而非 sum），其余轮复用本腿快照；
  //    任何故障只降级——该腿走限龄快照/清空，另一腿照跑，oc_err 台账+网页留痕
  let ocRows = [];
  const ocErrs = [];
  if (OC_ON) {
    const due = legs.filter(l => round === 1 || round - l.lastOcRound >= OC_EVERY);
    for (const l of due) l.lastOcRound = round;
    // 2026-11-03 七改二次：**改回串行**（原并行 Promise.allSettled 实测翻车）——两腿同时探测/操作同一 Chrome
    //   会互相拖慢 CDP evaluate → ping 6s 超时把「刚加载好的标签」误判成卡死 → 关掉重开反复横跳、全腿降级；
    //   串行=回到单账户时代已验证的节奏（一腿跑完再跑下一腿，标签各归各）。
    for (const leg of due) {
      try {
        leg.cache = { rows: await fetchOcList(leg), at: Date.now() };
        leg.lastErr = null;
        leg.failStreak = 0;
      } catch (e) {
        leg.lastErr = String(e.message || e).slice(0, 160);
        leg.failStreak++;
        // 2026-11-02 五改（按腿生效）：故障不立刻清快照——限龄内沿用上次成功快照（当日累计消耗，旧几分钟仍有效，
        //   且 oc_err 照旧留痕、网页降级标照旧显示）；超龄才清空回退纯 API 单源（防长期降级拿陈旧数据误判）
        const age = leg.cache.at ? Date.now() - leg.cache.at : Infinity;
        if (age > OC_STALE_MS) leg.cache = { rows: [], at: leg.cache.at };
        if (/掉登录/.test(leg.lastErr)) { leg.backoffUntil = Date.now() + 600000; leg.backoffErr = new Error(leg.lastErr + '（退避 10 分钟防刷）'); }
        if (leg.lastErr !== leg.lastErrAudited) { leg.lastErrAudited = leg.lastErr; audit({ event: 'round_error', round, err: `[巨量 aadvid=${leg.advid}] ` + leg.lastErr }); }
      }
    }
    for (const l of legs) {                       // 汇总：并集各行 + 拼接各腿错误
      ocRows.push(...l.cache.rows);
      if (l.lastErr) ocErrs.push(`aadvid=${l.advid}: ${l.lastErr}`);
    }
    writeOcSnapshot();                            // 2026-11-05：每轮腿汇总后落明细快照（admin /api/nb/live 无 token 档读它）
  }
  const ocMap = new Map(ocRows.map(x => [x.id, x]));
  const ocTotal = legs.reduce((s, l) => s + (Number(l.cache.rows.total) || l.cache.rows.length), 0);   // 全量 NB 项目数（腿快照 total；ONLY_OC 日志/audit 用）

  // 超阈值命中 = API ∪ 巨量（任一源 > 阈值即停；同 id 取两源消耗较大值、在投取并集；行带 accNick 供按账户分组暂停）
  const hitIds = new Set(apiHit.map(x => x.id));
  for (const x of ocRows) hitIds.add(x.id);
  const hit = [...hitIds].map(id => {
    const a = apiMap.get(id), o = ocMap.get(id);
    return {
      id,
      name: (a && a.name) || (o && o.name) || id,
      cost: Math.max(a ? a.cost : 0, o ? o.cost : 0),
      live: (a ? a.live : false) || (o ? !!o.live : false),
      src: a && o ? 'API+巨量' : (a ? 'API' : '巨量'),
      accNick: (a && a.accNick) || (o && o.accNick) || '',
    };
  });
  // 2026-11-03 八改·记忆分流：memHit=已停过、作者已接管（永不再发，只留痕）；actHit=仍受监测管辖（新命中/失败重试）
  const memHit = hit.filter(memHas);
  const actHit = hit.filter(x => !memHas(x));
  const live = actHit.filter(x => x.live).length;                     // 仍在投=告警（只算仍需处置的；记忆项已归作者）
  const memLive = memHit.filter(x => x.live).length;                  // 记忆项仍在投的（=作者已手动恢复投放，跑手不追停）
  // 台账：acc/media 改逗号拼接（向后兼容单字符串）；新增 accs / oc_legs 纯追加字段（网页零改动可用）
  const ocErr = ocErrs.length ? ocErrs.join('；') : null;
  const withAt = legs.filter(l => l.cache.at);
  const ocAgeS = OC_ON && withAt.length ? Math.max(...withAt.map(l => Math.round((Date.now() - l.cache.at) / 1000))) : null;  // 取最旧腿（保守判新鲜度）
  audit({
    event: 'watch', round, total: ONLY_OC ? ocTotal : apiRows.length, hit: hit.length, live,
    mem: memHit.length, mem_live: memLive, mem_names: memHit.slice(0, 20).map(x => x.name),   // 2026-11-03 八改：纯追加（网页忽略，向后兼容）
    hit_api: apiHit.length, hit_oc: ocRows.length, oc_err: ocErr,
    oc_age_s: ocAgeS,
    oc_fail_streak: OC_ON ? Math.max(0, ...legs.map(l => l.failStreak)) : 0,                 // 五改：连续失败轮数（网页忽略，纯追加）
    oc_legs: OC_ON ? legs.map(l => ({
      advid: l.advid, acc: l.accNick, hit: l.cache.rows.length, err: l.lastErr,
      age_s: l.cache.at ? Math.round((Date.now() - l.cache.at) / 1000) : null, fail_streak: l.failStreak,
    })) : [],
    role: ROLE, src: ONLY_OC ? 'oc' : (OC_ON ? 'api+oc' : 'api'),
    acc: accs.map(a => a.nick).join(','), accs: accs.map(a => a.nick), media: accs.map(a => a.mediaAccountId).join(','),
  });

  const failNames = [];
  const batchIds = [];
  let stopped = 0;
  if (hit.length) {
    const due = actHit.filter(x => x.live || round - lastSweep >= SWEEP);   // 2026-11-03 八改：记忆项已从 actHit 剔除 → 首停+失败重试；记忆内永不重发
    if (!DRY && due.length) {
      // 2026-11-03 七改：**按账户分组各发一次** updateStatus——project_id 跨账户隔离，合并发=串户风险；
      //   单账户时分组只有 1 组，行为与旧口径完全一致
      for (const a of accs) {
        const mine = due.filter(x => x.accNick === a.nick);
        if (!mine.length) continue;
        try {
          let batchId = null, realIds = mine.map(x => x.id), skippedIds = [];
          const ocMode = ONLY_OC || !!a.ocOnly;   // 2026-11-09 客户账号档：暂停同走巨量腿 UI（API pause 无 advertiserId 必炸）
          if (ocMode) {
            const r = await ocPause(legs.find(l => l.accNick === a.nick), mine);
            realIds = r.done; skippedIds = r.skipped;   // 幂等跳过≠跑手停过 → 不记 pause_ok/不入记忆（作者恢复投放后仍会被追停）
          } else {
            batchId = await pause(mine.map(x => x.id));
          }
          if (batchId) batchIds.push(batchId);
          stopped += realIds.length;
          for (const x of mine.filter(x => realIds.includes(x.id))) memKeys.add(memKey(a.nick, x.id));    // 2026-11-03 八改：真停成功即入永久记忆（原 pausedToday 只写不读，废除）
          if (realIds.length) audit({
            event: 'pause_ok', round, batch_id: batchId, acc: a.nick, ids: realIds,
            names: mine.filter(x => realIds.includes(x.id)).map(x => ({ name: x.name, cost: x.cost.toFixed(2), src: x.src })), via: ocMode ? 'oc-ui' : 'api',
          });
          log(ocMode
            ? `[暂停] ${a.nick} · 真停 ${realIds.length}/${mine.length} · 幂等跳过 ${skippedIds.length} → batch_id=${batchId}（${mine.filter(x => realIds.includes(x.id)).map(x => `${x.name.slice(0, 24)} ${x.cost.toFixed(2)}·${x.src}`).join('；')}）`
            : `[暂停] ${a.nick} · ${mine.length} 个 → batch_id=${batchId}（${mine.map(x => `${x.name.slice(0, 24)} ${x.cost.toFixed(2)}·${x.src}`).join('；')}）`);
        } catch (e) {
          failNames.push(...mine.map(x => ({ name: x.name, cost: x.cost.toFixed(2), acc: a.nick })));
          audit({ event: 'pause_fail', round, acc: a.nick, err: String(e.message || e).slice(0, 200), ids: mine.map(x => x.id) });
          log(`[暂停] ${a.nick} 失败: ${e.message}`);
        }
      }
      if (!failNames.length) lastSweep = round;   // 有失败不推进 → 下轮整组重试（DISABLE 幂等；与旧口径同语义）
    } else if (DRY && actHit.length) {
      audit({ event: 'pause_dry', round, ids: actHit.map(x => x.id), names: actHit.map(x => ({ name: x.name, cost: x.cost.toFixed(2), src: x.src, acc: x.accNick })) });
      log(`[DRY] 命中 ${actHit.length} 个未发：${actHit.map(x => `${x.name.slice(0, 24)} ${x.cost.toFixed(2)}·${x.src}·${x.accNick}`).join('；')}${memHit.length ? `（另 ${memHit.length} 个已入记忆豁免不计）` : ''}`);
    }
  }
  // verify 事件：管理端「核验」卡数据源（双源：ok=已暂停 / hit=超阈值 / fail=仍 ENABLE；巨量故障=API单源）
  // 2026-11-03 八改：统计口径=actHit（记忆项=作者已接管，既不算 ok 也不算 fail，否则恢复投放后核验卡永远亮「未暂停」假警）
  const stillLive = actHit.filter(x => x.live && !DRY).length;
  audit({ event: 'verify', round, mode: ONLY_OC ? '巨量单源' : (OC_ON ? (ocErr ? 'API单源' : '双源') : 'API单源'), hit: actHit.length, ok: actHit.length - stillLive, fail: stillLive, failNames, mem: memHit.length, mem_names: memHit.slice(0, 20).map(x => x.name), oc_err: ocErr, batch_id: batchIds.join(',') || null });
  if (memHit.length) log(`[记忆] 豁免 ${memHit.length} 个不追停（其中在投 ${memLive} 个=已恢复投放）：${memHit.slice(0, 8).map(x => `${x.name.slice(0, 24)} ${x.cost.toFixed(2)}`).join('；')}${memHit.length > 8 ? ' …' : ''}`);
  log(`[轮#${round}] 账户 ${accs.length} 个 · NB 项目 ${ONLY_OC ? ocTotal : apiRows.length} 个 · 超阈值>${THRESHOLD} 元 ${hit.length} 个（新管辖 ${actHit.length}/记忆豁免 ${memHit.length}；API ${apiHit.length}/巨量 ${ocRows.length}）· 仍在投 ${live} 个${DRY ? ' · DRY' : ''}${ocErr ? ' · 巨量降级: ' + ocErr : ''}`);
  return { hit: hit.length, live };
}

// ── 腿构建（启动与热加载共用）：保留仍存在账户的腿状态（快照/退避/失败计数），新账户新建、移除账户丢弃 ──
function buildLegs() {
  if (!OC_ON) return [];
  const prev = new Map(legs.map(l => [l.advid, l]));
  return accs.filter(a => a.advid).map(a => prev.get(a.advid) || ({
    advid: a.advid, accNick: a.nick,
    cache: { rows: [], at: 0 }, lastErr: null, lastErrAudited: null, failStreak: 0,
    backoffUntil: 0, backoffErr: null, lastOcRound: 0,
  }));
}

// ── 配置热加载（2026-11-03 单真源改造）：nb-accounts.json mtime 变了就重建账户/腿，**加减账号免重启** ──
//   · 解析（账户报表查询）失败 → 保留原账户继续跑（绝不因一次网络抖动丢监测），下轮重试
//   · 只有「文件真变了」才触发；readCfg 对未变文件返回同一对象（引用比较即可）
async function reloadIfConfigChanged() {
  const c = readCfg();
  if (c === cfg) return false;
  const before = accs.map(a => a.nick).join('、');
  THRESHOLD = c.threshold; PREFIX = c.prefix;
  let next;
  try { next = await resolveAccs(c.accounts.filter(a => a.enabled)); }
  catch (e) {
    log(`[配置] 热加载失败（保留原 ${accs.length} 个账户继续监测，下轮重试）: ${e.message}`);
    cfgCache = { mtime: null, cfg: null };   // 清缓存 → 下轮强制重读文件
    return false;
  }
  cfg = c; accs = next; legs = buildLegs();
  log(`[配置] ★ 账户配置热加载生效（${c.src}）：${before || '(空)'} → ${accs.map(a => a.nick).join('、')}｜阈值 ${THRESHOLD} 元`);
  audit({ event: 'config_reload', threshold: THRESHOLD, prefix: PREFIX, accs: accs.map(a => a.nick), oc_advid: accs.map(a => a.advid).filter(Boolean).join(','), src: c.src });
  return true;
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
let cfg = readCfg();
THRESHOLD = cfg.threshold; PREFIX = cfg.prefix;                 // 配置文件可覆盖阈值/前缀（env 仍最高优先）
try { accs = await resolveAccs(cfg.accounts.filter(a => a.enabled)); } catch (e) { stop(`账户解析失败：${e.message}`, e instanceof ClAuthError ? 3 : 2); }
for (const a of accs) log(ONLY_OC || a.ocOnly
  ? `[账户] ${a.nick} advid=${a.advid || '—'}（${ONLY_OC ? '巨量单源档·跳过创量解析' : '客户账号档·巨量单源'}；源 ${cfg.src}）`
  : `[账户] ${a.nick} advertiser=${a.advertiserId} media=${a.mediaAccountId} advid=${a.advid || '—'} 主体=${a.company || ''}（源 ${cfg.src}）`);
if (!accs.length) log(`[账户] 0 账户空转待加号 → 网页自助加号或改 ${path.basename(ACCOUNTS_FILE)} 后热加载自动开测（CL_NB_ALLOW_EMPTY=1）`);
legs = buildLegs();                                              // advid 随账户记录走（readCfg 内显式配对，无顺序错位风险）
memLoad();                                                       // 2026-11-03 八改：启动重建永久暂停记忆（台账 pause_ok → acc|id）
if (OC_ON) log(`[巨量] 第二通道口=${OC_PORT} · ${legs.length} 腿（${legs.map(l => `${l.accNick}→${l.advid}`).join('；')}） · UI 点击签名契约 · 每 ${OC_EVERY} 轮一轮（任一腿故障只降级该腿，不中断）`);
audit({
  event: 'start', threshold: THRESHOLD, prefix: PREFIX, interval_s: INTERVAL / 1000, dry: DRY, role: ROLE, port: ONLY_OC ? 'oc' : 'api',
  mem: memKeys.size,                                                                                    // 2026-11-03 八改：启动时记忆数（纯追加）
  src: ONLY_OC ? 'oc-only' : (OC_ON ? 'api-standard+oc' : 'api-standard'),
  acc: accs.map(a => a.nick).join(','), accs: accs.map(a => a.nick), media: accs.map(a => a.mediaAccountId).join(','),
  accounts: accs.map(a => ({ nick: a.nick, advid: a.advid || null, media: a.mediaAccountId })), cfg_src: cfg.src,      // 七改：账户明细（网页动态渲染用）
  oc: OC_ON, oc_port: OC_PORT, oc_advid: accs.map(a => a.advid).filter(Boolean).join(','),
});

for (;;) {
  try {
    await oneRound();
  } catch (e) {
    if (e instanceof ClAuthError) { audit({ event: 'round_error', round, err: String(e.message) }); stop(`凭据异常：${e.message}`, 3); }
    audit({ event: 'round_error', round, err: String(e.message || e).slice(0, 200) });
    log(`[异常] ${e.message}`);
  }
  if (ONCE) break;
  await new Promise(r => setTimeout(r, INTERVAL));
}
