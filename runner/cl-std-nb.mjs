#!/usr/bin/env node
// cl-std-nb.mjs —— 巨量广告·标准版 NB 建策略跑手（智能投手 smart-assistant，2026-10-30 新建）
//
// 与智擎（cl-run4，OcBatch strategySave）完全两套面：本跑手走 API 主路直调，不点 UI 选择器。
// 流程（API-first，全 POST cli1.mobgi.com，页面内 fetch 同源带 cookie/csrf）：
//   0. 导航创量任意同域页（会话就绪）→ 缺省 /promotion/ad/toutiaoupgrade/media
//   1. getStrategyDetail(strategyId) → 取 configAreaData（模板：媒体账户/商品库/抖音号一初故事馆/广告名称uba 已预填）
//   2. getDpaProductList(advertiser_id, product_platform_id=LIB_NB_A) → 按 CL_BOOK_FULL 精确选书（1:1 禁跨库）
//   3. ToutiaoEbpCuteWechatApplet/list(name=平台小程序) → 命中「刚刚创建」那条（remark 含书名 或 path 含书参）
//   4. 改 configAreaData：selectProductInfoList[0]=书 / projectNameConfig.accountData[0].name=项目名
//                        / app_id+app_name=小程序（micro_promotion_type=WECHAT_APP；**DRY 核验字段**）
//      继承不动：抖音号(一初故事馆)/广告名称(uba…)/媒体账户/商品库/定向包/预算/UBMax
//   5. saveStrategy({strategyId:"", strategyName, strategyDescribe, configAreaData}) 单次绝不重试（防重复建策略）
//   6. getStrategyList 回查 → 落台账
//
// 用法：node cl-std-nb.mjs "<命名码>" ["链接"]   （命名码同 cl-run4：NB【T汪自立-B书名-P平台-PF中短-E抖超超小-FG推广ID】）
//   例：node cl-std-nb.mjs "NB【T汪自立-B我的婚姻失了色-P九州-PF中短-E抖超超小-FGlink_1793246347_RWHJ】" "pages/…"
// 退出码（2026-11-07 起；面板/池按此分流）：0 成／7 已保存仅回查未过（禁重试）／
//   **5 保存前 CDP 基础设施失败（未发出任何保存请求 → 可安全重跑，面板自愈重跑一次、组合退回池）**／
//   2 参数或就绪闸用法错／3 登录态失效（须人工重登）／4 未接线或字段缺失／1 其它业务失败（禁自动重跑）／
//   **9 同名防重窗内（2026-11-14 补，对齐智擎：NB 30min／常规 12h；禁重试，超窗重跑放行）**
// ENV：
//   CL_STD_STRATEGY_ID  覆盖模板 strategyId（缺省 account.CL_STD_NB[acc].strategyId）
//   CL_STD_ADVERTISER   覆盖 advertiser_id
//   CL_BOOK_FULL        完整书名（商品精确匹配；无则禁前缀猜行）
//   CL_MINIAPP / CL_MINIAPP_IID  显式指定小程序名/instance（逃生口；缺省按平台小程序+书匹配）
//   CL_PORT             创量端口（缺省 9225 A）
//   CL_DRY=1|--dry      装配完载荷停在 saveStrategy 前（零写入）
//   CL_STD_EBPID        组织号（缺省 tmp/ocean-env.json）
//   ── 2026-11-04 组合模式（L4 网页 panel /api/l4 专用；不传 CL_COMBO_MODE=旧行为零变化）──
//   CL_COMBO_MODE=1     开组合模式：模板按名解析 + 组合选商品 + 模板小程序只写 path + 按名换抖音号
//   CL_STD_STRATEGY_NAME 模板名（实盘 `NB<平台>`；精确命中，0/多条停问）——与 CL_STD_STRATEGY_ID 二选一
//   CL_LIB_ID           商品库覆盖（A=漫剧库 1966373005821734，与智擎链同库同轴）
//   CL_PRODUCT_ID / CL_PRODUCT_NAME  组合分配的商品（id 精确回写防大数精度丢失；name 精确命中）
//   CL_DOUYIN           组合分配的抖音号名（本账户查不到/有风险 → 停问）
//
// 契约（2026-10-30 零写入探针+bundle 实证，禁编造）：
//   getStrategyDetail POST {id} → {data:{strategyId,strategyName,configAreaData,…}}
//   getDpaProductList POST {keyword,advertiser_id,product_platform_id,page,page_size,total_count} → {list:[DPA商品行]}
//   saveStrategy POST {strategyId,strategyName,strategyDescribe,configAreaData}   ← 载荷形状=对称 getStrategyDetail 返回，DRY/真发核验
//   ToutiaoCuteWechatApplet/list POST（**非Ebp 旧版列表**，Ebp 版对旧版返回空；同 cl-run4 ebpWechatApp 结构）→ {list:[{name,instance_id,remark_message,path,…}]}

import fs from 'node:fs';
import { createSaveState } from './l4-save-state.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ncBook, clStrategyName } from './nc.mjs';
import { holder, libIdNb, clStdNbOf, acc, envBFile, oceanPort, wxappGhOf, miniappMap, accountForPort, mobgiCfgName, edan } from './account.mjs'; // 2026-11-12 RCA：身份闸取凭据名；2026-11-14 +edan（regular 非组合路 E 段随档）
import { bSetOf } from './acc-sets.mjs'; // 2026-11-14 旧版建常规：策略名前缀=档名（与 cl-run4 NAME_VARIANT 同口径）
import { ensurePort } from './ensure-port.mjs'; // 2026-10-31 RCA 根治：EBP 口 DOWN 自愈拉起（ensure-port 正道，禁手搓 Chrome；幂等，已起即刻返回）
import { probeRenderer, hardRestartPort, machineSnapshot, diagCdp } from './cdp-heal.mjs';
const reportSaveState = createSaveState();
reportSaveState('not-sent', '', 'legacy-init'); // 2026-11-07 根治 cdp-send-timeout：开跑前就绪闸 + 超时判因（只读探针/自愈，零平台分支）

// EBP 组织号（逃生路径回查巨量侧实例真值用；口径同 ocean-wxapp.mjs）
const _ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const _envP = path.join(_ROOT, 'runner', 'tmp', envBFile());
const _oenv = fs.existsSync(_envP) ? JSON.parse(fs.readFileSync(_envP, 'utf8')) : {};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
const stop = (m, c = 2) => { console.error('STOP:', m); process.exit(c); };

// ---------- A. 输入 ----------
const STD = clStdNbOf();
if (!STD) stop(`账号 ${acc()} 标准版 NB 未接线（account.CL_STD_NB 无键）→ 停问作者，禁猜禁回落智擎`, 4);
const arg1 = process.argv[2] || '', arg2 = process.argv[3] || '';
const NC_RE = /^(?:NB)?【T(.+?)-B(.+?)-P(.+?)-PF(.+?)-E(.+?)-FG(.+)】$/;
let BOOK = '', PLATFORM = '', FG = '';
if (arg1.startsWith('【') || arg1.startsWith('NB【')) {
  const m = arg1.match(NC_RE); if (!m) stop('命名码格式不符');
  BOOK = m[2]; PLATFORM = m[3]; FG = m[6];
} else { stop('须用命名码签名：NB【T主体-B书名-P平台-PF档-E量级-FG推广ID】'); }
if (PLATFORM === '掌心') PLATFORM = '边锋';
const LINK = arg2 || process.env.CL_LINK || '';
const BOOK_FULL = String(process.env.CL_BOOK_FULL || '').trim() || '';
if (!BOOK_FULL) console.error('[warn] 缺 CL_BOOK_FULL：NB 策略名书名将用命名码 B 段截断名（作者 2026-11-05 令要求全称）');
let STRATEGY_ID = process.env.CL_STD_STRATEGY_ID || STD.strategyId; // 组合模式下若给的是模板名 → try 段内按名解析回填
let ADVERTISER = process.env.CL_STD_ADVERTISER || STD.advertiserId; // 组合模式在加载模板后改取**模板自有的**媒体账户（见 1.5）
// ── 2026-11-04 L4 网页组合模式（panel /api/l4，A 侧「商品×抖音号」排列组合）────────────
//   CL_COMBO_MODE=1（不传 = 旧行为逐字节零变化）：
//     ① 模板按**名**解析：CL_STD_STRATEGY_NAME（实盘 `NB<平台>`，2026-11-04 探针）→ 精确命中取 id，
//        0 命中/撞名 → 抛错列候选停问（禁猜）；给了 CL_STD_STRATEGY_ID 则直接用（逃生口）。
//     ② 商品库 CL_LIB_ID 覆盖（A=漫剧库 1966373005821734，与智擎链同库同轴）；商品按组合给的
//        CL_PRODUCT_NAME 精确命中 + CL_PRODUCT_ID 精确回写（防 JSON 大数精度丢失），不按书名猜行。
//     ③ 小程序**沿用模板预绑**（作者 2026-11-04「不用建小程序，我的每个平台模版中的已经包含小程序」）：
//        不查旧版列表不改写实例，只把绑定行 path 写成启动链接（启动页面+启动参数）。
//     ④ 抖音号按组合给的 CL_DOUYIN 名改写 douYinNumber 行（本账户查不到/有风险 → 停问）。
const COMBO = process.env.CL_COMBO_MODE === '1';
const STRAT_NAME = String(process.env.CL_STD_STRATEGY_NAME || '').trim();
const LIB_ID = process.env.CL_LIB_ID || libIdNb();
if (!LIB_ID) stop('NB 商品库未回填（CL_LIB_ID / account.libIdNb() 皆空）', 4);
if (COMBO) {
  if (!process.env.CL_DOUYIN) stop('组合模式缺 CL_DOUYIN（组合分配的抖音号名）', 2);
  if (!process.env.CL_PRODUCT_ID || !process.env.CL_PRODUCT_NAME) stop('组合模式缺 CL_PRODUCT_ID / CL_PRODUCT_NAME（组合分配的商品）', 2);
  if (!process.env.CL_STD_STRATEGY_ID && !STRAT_NAME) stop('组合模式须给 CL_STD_STRATEGY_NAME（模板名，实盘 `NB<平台>`）或 CL_STD_STRATEGY_ID', 2);
}
const DRY = process.env.CL_DRY === '1' || process.argv.includes('--dry');
// 创量端口：A=9225（D 机 A 创量号）、B=9265（机器1 B 创量号 yifen6488 面）；C/D 未接线停问
const PORT = +(process.env.CL_PORT || (acc() === 'A' ? 9225 : acc() === 'B' ? 9265 : 0));
if (!PORT) stop('该账号标准版 NB 未接线（端口/模板未回填）', 4);

// 命名：项目名=NB【T{holder}-B{书8字}-P{平台}-PF中短-E量级-FG{ID}】<日期>-<时分秒>-<当日标号>（**带短横线**，与智擎不同）
//      策略名=NB{平台}{书8字}（同智擎 nobid 口径，clStrategyName；**2026-11-05 作者令平台名写全**）
//   ⚠ 2026-11-04 组合模式：项目名**直接用作者粘的整体命名码**（L1 出参原样，E 段已随 11-03 改版=抖汐 → **2026-11-05 改抖超超小**）
//      ——原硬编码 `E超超小` 是 11-03 改版前的旧值，组合模式不再沿用；非组合模式（V3 旧路）缺省段 2026-11-05 随 E 段改 `E抖超超小`。
//      现行 L1 的 NB 出参多数**不带 NB 前缀**（D 机 11-04 handoff 实证，靠 E 段=抖超超小 标 NB）→ 组合模式统一补前缀
//      （已带则原样，绝不 NB 双写），使项目名与模板既有形态 `NB【…】<日期>-…` 一致。
// 2026-11-14 作者令（旧版也建常规、L4 显式选路）：CL_STD_MODE=regular|nobid（缺省 nobid=现行为逐字节零变化）
const MODE = process.env.CL_STD_MODE === 'regular' ? 'regular' : 'nobid';
// 变体键（策略名前缀）=档名优先（B 自建档，与 cl-run4 NAME_VARIANT 同口径；bSetOf 按 MODE 对应链过滤，链不符=null 落缺省）
let NAME_VARIANT = MODE === 'regular' ? '常规' : 'NB';
try {
  const bsId = String(process.env.CL_ACC_SET || '').trim();
  if (bsId) { const bs = bSetOf(bsId, 'B', MODE === 'regular' ? 'std' : 'nb'); if (bs && !bs.builtin && bs.name) NAME_VARIANT = String(bs.name); }
} catch { /* 档读失败 → 缺省变体键（模板/池由 panel 门把关，不在此阻断） */ }
const NCB = ncBook(BOOK);
const NC_RAW = (COMBO && MODE === 'nobid' && !arg1.startsWith('NB【')) ? `NB${arg1}` : arg1; // 2026-11-14 regular 不补 NB 前缀
const PROJECT_NAME = COMBO
  ? `${NC_RAW}<日期>-<时分秒>-<当日标号>`
  : `${MODE === 'nobid' ? 'NB' : ''}【T${holder()}-B${NCB}-P${PLATFORM}-PF中短-E${MODE === 'nobid' ? '抖超超小' : edan(PLATFORM)}-FG${FG}】<日期>-<时分秒>-<当日标号>`;
const STRATEGY_NAME = clStrategyName(MODE, PLATFORM, BOOK_FULL || BOOK, '', NAME_VARIANT); // 2026-11-05 作者令：平台写全 + 书名全称（优先 CL_BOOK_FULL）
// 小程序名（2026-10-30 修：优先 wxapp 旧版资产表——cl-std-nb 匹配的实例就是 ocean-wxapp 建的旧版资产，
//   B 侧知乎=栀清短篇/边锋=卓雅故事会与升级版表（忍冬短篇/卓雅故事汇）不同名，直查升级版表会取错；
//   wxapp 表未覆盖（宜阅等）→ 回落 miniappMap()（已按 tier 分流 B 一类=MINIAPP_T1_B））
const MINI_NAME = process.env.CL_MINIAPP || wxappGhOf(PLATFORM)?.name || miniappMap()?.[PLATFORM] || '';
console.log(`[vars] 书=${BOOK_FULL || BOOK} 平台=${PLATFORM} FG=${FG} strategyId=${STRATEGY_ID} advertiser=${ADVERTISER} 库=${LIB_ID} 小程序=${MINI_NAME || '(按平台)'} 项目名=${PROJECT_NAME} 策略名=${STRATEGY_NAME} DRY=${DRY}`);

// ---------- B. CDP 底座 ----------
// 2026-10-31 同类隐患封口：创量口若呈「LISTEN 但不响应」僵尸态，此裸 fetch 无超时会永挂
//   （cl-run4 CDP 层永挂三层修同口径：本机口探测一律带 AbortSignal.timeout）
// ⛔ 2026-11-07 作者令「根治 cdp-send-timeout:Runtime.evaluate 的出现」→ 加**开跑前就绪闸**：
//   实锤（电脑D 2026-11-07 08:01/08:05 两例）：冷口 9236/9237 刚拉起即派活 → 目标页 renderer 未就绪
//   → 第一个 evaluate 挂满 CDP 超时报 cdp-send-timeout（同口同批另出 -10002 请先登录＝会话也未就绪）。
//   闸=对**跑手真正要连的那个 target** 发 Runtime.evaluate '1'（8s）：僵 → 杀实例重拉一次（cdp-heal，
//   零写入，登录态在持久 profile 不丢）→ 重取 /json 重探；仍僵 → 明确快败 exit 5（保存前基础设施失败，
//   面板/池见 5 可安全重跑），不再空耗 120s 出一个无法归因的模糊错。
let t = null;
const listPages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(8000) })).json()).filter(x => x.type === 'page' && !/chrome:/.test(x.url));
const pickT = async () => { try { const ts = await listPages(); return ts[ts.length - 1] || null; } catch { return 'unreachable'; } };
const PROBE_MS = 6000;                      // 健康渲染进程回应 evaluate '1' 是毫秒级；6s 只有真僵才吃满
let ok = false;
t = await pickT();
if (t === 'unreachable') stop(`[${PORT}] 口不可达（/json 探测失败）｜${machineSnapshot()}`, 5);
if (!t) stop(`[${PORT}] 无页面，先复活实例`);
ok = !!(t && await probeRenderer(PORT, { ms: PROBE_MS, target: t }));
if (!ok) {                                   // 宽限一发：冷启/首屏未落地不算僵（防误杀刚拉起的口）
  await sleep(3000);
  t = await pickT();
  ok = !!(t && t !== 'unreachable' && await probeRenderer(PORT, { ms: PROBE_MS, target: t }));
}
if (!ok) {
  const h = await hardRestartPort(PORT);
  console.error(`[ready] 目标页 CDP 无响应（僵）→ 自愈重拉 ${PORT}：${h.ok ? h.msg : '未过——' + h.msg}`);
  if (!h.ok) stop(`[${PORT}] CDP 就绪闸未过（自愈被拒）：${h.msg}｜${machineSnapshot()}`, 5);
  const dl = Date.now() + 20000;            // 重拉后给 Chrome+创量首屏落地留窗：1s 一探、最多 20s
  while (Date.now() < dl) {
    await sleep(1000);
    t = await pickT();
    if (t && t !== 'unreachable' && await probeRenderer(PORT, { ms: PROBE_MS, target: t })) { ok = true; break; }
  }
}
if (!ok) stop(`[${PORT}] CDP 就绪闸未过（宽限+重拉后仍僵）｜${machineSnapshot()}`, 5);
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
// 2026-11-07 作者令「先解决质量再解决速度」：120s → 240s。页内 fetch 上限 90s（getIesAccountSearch）
//   → CDP 层须留足余量，慢机/长 GC 不再被 CDP 层先杀（只给一个超时必炸另一层，见 memories/创量平台.md 2026-10-27）。
const CDP_TIMEOUT = +(process.env.CL_CDP_TIMEOUT || 240000);
let wsDead = '';
const rejectAll = why => { for (const [i, rj] of [...pend]) { pend.delete(i); try { rj(new Error('cdp-dead:' + why)); } catch {} } };
await new Promise((r, rj) => { ws.onopen = r; ws.onerror = () => rj(new Error('cdp-ws-connect-fail')); });
ws.onclose = () => { if (!wsDead) { wsDead = 'close'; rejectAll(wsDead); } };
ws.onerror = () => { if (!wsDead) { wsDead = 'error'; rejectAll(wsDead); } };
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise((r, rj) => {
  if (wsDead) return rj(new Error('cdp-dead:' + wsDead));
  const i = ++id; const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rj(new Error(`cdp-send-timeout:${m}`)); } }, CDP_TIMEOUT);
  pend.set(i, res => { clearTimeout(to); r(res); });
  try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { clearTimeout(to); pend.delete(i); rj(new Error('cdp-send-throw:' + e.message)); }
});
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) return 'EXC:' + JSON.stringify(r.result.exceptionDetails).slice(0, 200); return r.result?.result?.value; };

// ── 2026-11-12 RCA 步骤5A：建策略前「创量会话身份」核验闸（B 账号 L4 策略错落 A 创量号根治）────────
//   期望身份 = acc() → mobgiCfgName() 对应凭据文件的 username（脚本内读 cfg 允许；**身份值禁打印**）；
//   实际身份 = localStorage login_user + POST getMainUserInfo（cl-keepalive probe 同款，零写入零点击）。
//   不符 / 不可判定 → **exit 4 停问**，禁 getStrategyDetail/模板解析、禁 saveStrategy、禁落台账；本闸不自动动会话。
//   调用位 = mark('nav') 之后（页面已落 cl.mobgi.com），早于 1.0 模板按名解析与 saveStrategy/台账。
const clIdGate = async (where) => {
  const wantAcc = acc();
  if (accountForPort(PORT) && accountForPort(PORT) !== wantAcc) stop('[id闸] 端口账号归属冲突，未执行', 4);
  let wantCfg = '';
  try { wantCfg = mobgiCfgName(); } catch (e) { stop(`[id闸] ${where} 取凭据名失败: ${e && e.message}`, 4); }
  let want = '';
  try { want = process.env.MOBGI_USER && process.env.MOBGI_PASS ? String(process.env.MOBGI_USER).trim() : String(JSON.parse(fs.readFileSync(new URL('./' + wantCfg, import.meta.url), 'utf8')).username || ''); }
  catch (e) { stop(`[id闸] ${where} 凭据文件=${wantCfg} 读取失败（不回显内容）: ${(e && e.code) || (e && e.message)} → 停问`, 4); }
  if (!want) stop(`[id闸] ${where} 凭据文件=${wantCfg} 无 username 字段 → 无法核验，停问`, 4);
  const href = String(await ev('location.href') || '');
  if (!/cl\.mobgi\.com/.test(href)) stop(`[id闸] ${where} 当前页非 cl.mobgi.com（${href.slice(0, 60)}）→ 身份不可判定，停问`, 4);
  const out = await ev(`(async () => {
    try {
      const ls = JSON.parse(localStorage.getItem("login_user") || "{}");
      const headers = { "client-user": String(ls.user_id || ""), "ff-request-id": String(Date.now()), "Content-Type": "application/json" };
      const tok = localStorage.getItem("qf_token"); if (tok) headers["Qf-Access-Token"] = tok;
      const r = await fetch("https://cli1.mobgi.com/User/AdminUser/getMainUserInfo", { method: "POST", headers, credentials: "include", body: "{}" });
      const j = await r.json();
      const flat = {};
      const walk = (o, p) => { for (const k of Object.keys(o || {})) { const v = o[k]; const kp = p ? p + "." + k : k; if (v && typeof v === "object" && !Array.isArray(v)) walk(v, kp); else if (typeof v === "string" || typeof v === "number") flat[kp] = String(v); } };
      walk(j.data, "data");
      for (const k of Object.keys(ls)) if (typeof ls[k] === "string" || typeof ls[k] === "number") flat["ls." + k] = String(ls[k]);
      return JSON.stringify({ code: j.code, flat, err: null });
    } catch (e) { return JSON.stringify({ code: null, flat: {}, err: String(e) }); }
  })()`);
  let J2 = null; try { J2 = JSON.parse(out || 'null'); } catch { J2 = null; }
  const vals = J2 && J2.flat ? Object.values(J2.flat) : [];
  const matched = Number(J2?.code) === 0 && !!want && vals.length > 0 && vals.some(value => String(value).toLowerCase() === want.toLowerCase());
  if (!matched) {
    const why = !J2 ? '身份取数不可解析' : (J2.err ? `身份取数失败: ${J2.err}` : `身份不匹配（code=${J2.code}，身份值不打印）`);
    stop(`[id闸] ${where} 口 CL_PORT=${PORT} 会话账号≠期望账号(acc()=${wantAcc}，凭据文件=${wantCfg}）→ 禁建策略：${why}。处置=CL_PORT=${PORT} MOBGI_FORCE_LOGIN=1 node runner/mobgi-login.mjs ${PORT} 重建会话后复核`, 4);
  }
  console.error(`[id闸] ${where} 匹配 port=${PORT} 期望档=${wantAcc} 凭据文件=${wantCfg}`);
};

// EBP 侧实例回查（2026-10-30：EBP→创量快照同步为平台调度可停滞，快照未命中时从巨量侧取实例真值；
//   契约=wxapp 跑手实测 AppletList——POST /api/ebp/agwbff/common_auth/ad_hume_rpc_service/AppletList?ebpid=
//   body 同源化 {assetGeneration:1,category:2,searchKey,searchType:1,status:-1,…} → {data:{applets:[{instanceId,name,
//   username,path,remark,icon.url,head.url,data.tagInfo,introduction,…}]}}；零写入只读。自建 CDP 连接（巨量口≠创量口）
// EBP 口「半截自愈」补口（2026-10-31 RCA 二轮根治）：ensurePort 按 account.START[9286].url='about:blank' 冷启 →
//   口可达、/json 有页，但只有 about:blank、不在 business.oceanengine.com 域 → 原守卫直接 throw「无巨量页」。
//   本函数补齐后半截：口可达但无巨量域页时，导航末页（无页则新建 tab）到 business.oceanengine.com，轮询落地（≤30s）。
//   落地= url 进 oceanengine 域；重定向到登录页（login/passport/sso）→ 抛「登录态失效需人工」（不自动登录不扫码）；
//   30s 未落地 → 抛带当前 url 的明确错（可观测不静默）。about:blank 页的 ws 通道导航后仍有效（同 target 不重建）。
async function landOceanPage(eport) {
  const listPages = async () => (await (await fetch(`http://127.0.0.1:${eport}/json`, { signal: AbortSignal.timeout(8000) })).json()).filter(x => x.type === 'page' && !/chrome:/.test(x.url || ''));
  let t = (await listPages()).pop();
  if (!t) { // 无任何普通页 → 新建 tab（PUT /json/new 直接带落地 URL）
    try { await (await fetch(`http://127.0.0.1:${eport}/json/new?${encodeURIComponent('https://business.oceanengine.com/')}`, { method: 'PUT', signal: AbortSignal.timeout(8000) })).text(); } catch {}
    t = (await listPages()).pop();
  }
  if (!t) throw new Error(`[${eport}] 无可用页且新建 tab 失败（EBP 落地巨量域）`);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, rj) => { ws.onopen = r; ws.onerror = () => rj(new Error('ebp-land-ws-connect-fail')); });
  let id = 0; const pend = new Map(); let wsDead = '';
  const rejectAll = why => { for (const [i, rj] of [...pend]) { pend.delete(i); try { rj(new Error('ebp-land-dead:' + why)); } catch {} } };
  ws.onclose = () => { if (!wsDead) { wsDead = 'close'; rejectAll(wsDead); } };
  ws.onerror = () => { if (!wsDead) { wsDead = 'error'; rejectAll(wsDead); } };
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p = {}) => new Promise((r, rj) => {
    if (wsDead) return rj(new Error('ebp-land-dead:' + wsDead));
    const i = ++id; const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rj(new Error('ebp-land-timeout:' + m)); } }, 15000);
    pend.set(i, res => { clearTimeout(to); r(res); });
    try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (ex) { clearTimeout(to); pend.delete(i); rj(new Error('ebp-land-send-throw:' + ex.message)); }
  });
  try {
    await send('Page.enable').catch(() => {});
    await send('Page.navigate', { url: 'https://business.oceanengine.com/' });
    const t0 = Date.now(); let cur = '';
    while (Date.now() - t0 < 30000) {
      await sleep(1000);
      try { const r = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }); cur = String(r?.result?.result?.value || ''); } catch {}
      // 登录页判定先于巨量域判定：passport.oceanengine.com 同时含两关键词，须先判登录态失效
      if (/login|passport|sso/i.test(cur)) throw new Error(`[${eport}] 登录态失效：导航后落地 ${cur}（登录页）——需人工重登 ocean-login，禁自动登录`);
      if (/oceanengine\.com/.test(cur)) return;
    }
    throw new Error(`[${eport}] 导航巨量域 30s 未落地（当前 url=${cur || '?'}）——EBP 落地超时`);
  } finally { try { ws.close(); } catch {} }
}
async function ebpAppletByIid(iid) {
  const ebpid = process.env.CL_STD_EBPID || _oenv.ebpid;
  if (!ebpid) throw new Error('EBP 回查缺 ebpid（CL_STD_EBPID 或 tmp/ocean-env.json）——先跑 ocean-login');
  const eport = +(process.env.CL_EBP_PORT || oceanPort()); // A 一类=9286、B 一类=9287（oceanPort 按 档位×账号）
  // 2026-10-31 RCA 根治（batch-20261031-1408《那场没有我的旅行》实锤）：
  //   网关「批完即关端口（按需生命周期）」06:19:42 关闭 9286 → 06:20:55 本批 L4 走 replay-resume 异步触发
  //   （该路径无 preflight ensurePort；cl-stage4-pool preflight 也只 ensure 创量口）→ EBP 口 DOWN，
  //   fetch ECONNREFUSED → undici TypeError('fetch failed') → exit1，池按「未保存」重试同败（第二跑 7.7s 同款）。
  //   口径同 cl-run4 网络重试（≤2 次、间隔 2s）：本探测为零写入只读，可安全自愈；
  //   EBP 口 DOWN → ensurePort 拉起（正道，内置等就绪 ≤30s、幂等）后再重试。
  let pgs = null; let netErr = '';
  for (let a = 0; a < 3 && !pgs; a++) {
    try {
      pgs = (await (await fetch(`http://127.0.0.1:${eport}/json`, { signal: AbortSignal.timeout(8000) })).json()).filter(x => x.type === 'page' && /oceanengine\.com/.test(x.url || ''));
    } catch (e) {
      netErr = String((e && e.message) || e) + ((e && e.cause) ? '|cause=' + String((e.cause && e.cause.message) || e.cause) : '');
      console.error(`  [EBP口 ${eport} /json 不可达 a=${a}] ${netErr}`);
      if (a < 2) {
        try { const h = await ensurePort(eport); console.error(`  [EBP口自愈] ensurePort(${eport}) → ${h && h.status}`); }
        catch (he) { console.error(`  [EBP口自愈失败] ${String((he && he.message) || he).slice(0, 140)}`); }
        await sleep(2000);
      }
    }
  }
  if (!pgs) throw new Error(`EBP 口 ${eport} /json 自愈重试后仍不可达: ${netErr}`);
  // 2026-10-31 RCA 二轮根治：口可达但无巨量域页（ensurePort 冷启 url=about:blank）→ 导航落地补后半截自愈
  if (!pgs.length) {
    console.error(`  [EBP口 ${eport}] 可达但无巨量域页（冷启多为 about:blank）→ 导航落地 business.oceanengine.com`);
    await landOceanPage(eport); // 落巨量域或抛明确错（登录态失效/超时）
    pgs = (await (await fetch(`http://127.0.0.1:${eport}/json`, { signal: AbortSignal.timeout(8000) })).json()).filter(x => x.type === 'page' && /oceanengine\.com/.test(x.url || ''));
  }
  const et = pgs[pgs.length - 1]; if (!et) throw new Error(`[${eport}] 导航落地后仍无巨量页（EBP 回查）——请人工核 ${eport} 页面态`);
  const ews = new WebSocket(et.webSocketDebuggerUrl);
  await new Promise((r, rj) => { ews.onopen = r; ews.onerror = () => rj(new Error('ebp-ws-connect-fail')); });
  let eid = 0; const epend = new Map();
  const etimer = setTimeout(() => { try { ews.close(); } catch {} for (const [, rj2] of epend) try { rj2(new Error('ebp-cdp-timeout')); } catch {} }, 60000);
  ews.onmessage = e2 => { const m = JSON.parse(e2.data); if (m.id && epend.has(m.id)) { epend.get(m.id)(m); epend.delete(m.id); } };
  const esend = (m, p = {}) => new Promise((r, rj) => { const i = ++eid; epend.set(i, r); ews.send(JSON.stringify({ id: i, method: m, params: p })); });
  const eex = async ex => { const r = await esend('Runtime.evaluate', { expression: ex, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error('ebp-eval:' + String(r.result.exceptionDetails.exception?.description || '').slice(0, 200)); return r.result?.result?.value; };
  try {
    const body = { assetGeneration: 1, category: 2, hierarchy: 1, name: '', operationType: 1, orderType: 4, pageNo: 1, pageSize: 20, searchKey: MINI_NAME, searchType: 1, selectFields: ['brandInfo', 'appUniteLock', 'uniteAccountParam', 'transWaitUpdateFlag'], status: -1, uniteFlag: false, username: '' };
    const rr = String(await eex(`(async () => {
      const csrf = (document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/) || [])[1] || '';
      const r = await fetch('/api/ebp/agwbff/common_auth/ad_hume_rpc_service/AppletList?ebpid=${ebpid}', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrftoken': csrf, 'x-csrf-token': '', 'advertiserId': '0', 'userId': '0', 'X-TT-HUME-PLATFORM': 'bp' }, body: ${JSON.stringify(JSON.stringify(body))}, signal: AbortSignal.timeout(25000) });
      return await r.text();
    })()`));
    let j = null; try { j = JSON.parse(rr); } catch {}
    if (!j || j.code !== 0) throw new Error(`EBP AppletList 业务失败: ${rr.slice(0, 200)}`);
    const apps2 = (j.data && j.data.applets) || [];
    const hit = apps2.find(a => String(a.instanceId) === String(iid));
    if (!hit) throw new Error(`EBP 侧亦无实例 ${iid}（小程序「${MINI_NAME}」${apps2.length} 条均不匹配）——实例不存在，停问禁猜`);
    return hit;
  } finally { clearTimeout(etimer); try { ews.close(); } catch {} }
}

// 页面内 fetch（同源带 cookie；限流/Server error 退避，写接口禁重试）
const isRate = b => b && /点击太频繁|操作太频繁|请求太频繁|30\s*秒后/.test(String(b.message || b.msg || ''));
const isSrv = b => b && /Server error|Internal Server|Bad Gateway|Service Unavailable|\b5\d\d\b/.test(String(b.message || b.msg || ''));

// ── 会话自愈（2026-11-07 接线到本跑手；机制照抄 cl-run4.mjs `clRelogin`，作者 2026-10-17 令「治本」）──
//   实锤：电脑D 2026-11-07 08:02 冷口 9237 连续两本 L4 灭于 `-10002 请先登录`——创量票据是服务端 TTL
//   （约 12h 级，到点作废，与浏览器重启无关），本跑手原无自愈 → 只能 exit 1 白灭。
//   处置=MOBGI_FORCE_LOGIN=1 跑 mobgi-login.mjs（同端口同 ACCOUNT，无头自动重登已验）→ 导回本跑手
//   目标页 → sleep 6s 等落页 → 由 clPost 重发一次。-10002 是服务端鉴权拒绝、请求未落库 → 重发安全。
//   只重登一次（__clRelogined 全程闸，禁循环）；重登仍失败=真会话死 → 照旧抛出硬停，不假救。
const MOBGI_LOGIN = path.join(_ROOT, 'runner', 'mobgi-login.mjs');
let __clRelogined = false;
const clRelogin = async () => {
  if (__clRelogined) return false;
  __clRelogined = true;
  if (!fs.existsSync(MOBGI_LOGIN)) { console.error(`[cl-std-nb] 缺 ${MOBGI_LOGIN} → 无法自动重登`); return false; }
  console.error('[cl-std-nb] 会话失效(-10002) → MOBGI_FORCE_LOGIN=1 重登 port=' + PORT);
  const r = spawnSync(process.execPath, [MOBGI_LOGIN, String(PORT)], {
    cwd: path.dirname(fileURLToPath(import.meta.url)), encoding: 'utf8', timeout: 120000,
    env: { ...process.env, MOBGI_FORCE_LOGIN: '1' }
  });
  console.error('[cl-std-nb] 重登 exit=' + r.status + ' ' + String(r.stdout || '').trim().slice(-160));
  if (r.status !== 0) return false;
  try { await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiaoupgrade/media' }); } catch {}
  await sleep(6000);
  return true;
};

async function clPost(p, body, opt = {}) {
  const FETCH_TIMEOUT = +(opt.timeoutMs || 30000);
  const expr = `(async () => {
    const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
    const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()), 'Content-Type': 'application/json' };
    const tok = localStorage.getItem('qf_token'); if (tok) headers['Qf-Access-Token'] = tok;
    try { const r = await fetch(${JSON.stringify('https://cli1.mobgi.com' + p)}, { method: 'POST', headers, credentials: 'include', body: ${JSON.stringify(JSON.stringify(body))}, signal: AbortSignal.timeout(${FETCH_TIMEOUT}) });
      const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t.slice(0, 400); } return JSON.stringify({ http: r.status, body: j, raw: t.slice(0, 500000) });
    } catch (e) { return JSON.stringify({ err: String(e) }); } })()`;
  const netTries = opt.retry === 0 ? 1 : 3; const rateTries = opt.retry === 0 ? 1 : 3; const srvTries = opt.retry === 0 ? 1 : 2;
  let r; let lastKind = ''; let kindN = 0;
  for (let a = 0; a < Math.max(rateTries, srvTries); a++) {
    if (a > 0) { const ms = lastKind === 'rate' ? 31000 + (kindN - 1) * 5000 : 3000 + (kindN - 1) * 5000; const cap = lastKind === 'rate' ? rateTries : srvTries; if (kindN >= cap) break; console.error(`  [退避 ${lastKind}] ${p} ${Math.round(ms / 1000)}s…`); await sleep(ms); }
    let rr; for (let i = 0; i < netTries; i++) { rr = J(await ev(expr)); if (rr && !rr.err) break; if (i < netTries - 1) await sleep(2000); }
    r = rr; if (!r || r.err) throw new Error(`${p} 请求失败: ` + JSON.stringify(r));
    if (r.body && typeof r.body === 'object' && r.body.code === 0) { lastKind = ''; kindN = 0; break; }
    const k = isRate(r.body) ? 'rate' : (isSrv(r.body) ? 'srv' : ''); if (!k) break;
    if (k !== lastKind) { lastKind = k; kindN = 0; } kindN++;
    if (kindN >= (k === 'rate' ? rateTries : srvTries)) break;
  }
  if (!r || r.err) throw new Error(`${p} 请求失败: ` + JSON.stringify(r));
  // 2026-11-07：-10002 请先登录 → 重登一次再重发（仅一次；服务端鉴权拒绝=未落库，重发安全）
  if (r.body && typeof r.body === 'object' && +r.body.code === -10002 && !opt.__relogin) {
    if (!(await clRelogin())) throw new Error(`${p} 业务失败: ` + JSON.stringify(r.body).slice(0, 240));
    return clPost(p, body, { ...opt, __relogin: 1 });
  }
  if (!r.body || typeof r.body !== 'object' || r.body.code !== 0) throw new Error(`${p} 业务失败: ` + JSON.stringify(r.body).slice(0, 240));
  return r.body.data;
}

// ── L0 分段打点（2026-11-06 作者令提速计划第1段）：只加观测零行为改动；出口吐一行 [timing] {json} ──
const T0 = Date.now();
const TM = {};
const mark = k => { TM[k] = Date.now() - T0; };
const dumpTiming = extra => { try { console.log('[timing] ' + JSON.stringify(Object.assign({}, TM, extra || {}))); } catch (e) {} };
let saved = false;
// 2026-11-07：是否**已发出** saveStrategy 请求（在 clPost 调用前置位）。
//   用途=CDP 类失败的裁决：saveSent=false → 证明一次保存请求都没发过 → 未可能重复建策略 → exit 5 可安全重跑；
//   saveSent=true  → 结果未知 → 禁重跑（宁停不重；本跑手无 dupGate，只能靠人/按名回查裁决）。
let saveSent = false;
try {
  mark('init');
  // 0. 导航同域页（会话就绪）
  await send('Page.enable');
  await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiaoupgrade/media' });
  // 2026-11-06 L4 提速（作者令「3s 够稳就缩、不够就 6」）：固定 sleep(6000) → 轮询就绪即走
  //   判据=新文档上下文起来 + 落在创量域 + 会话头可用；300ms 一查、单查 1s 超时（导航中上下文重建不算失败）；
  //   上限仍 6000ms 兜底 → 未命中/异常一律等满 = 旧行为，零不稳定性。CL_NAV_CAP 可覆盖上限。
  const NAV_CAP = Number(process.env.CL_NAV_CAP || 6000);
  const tNav = Date.now(); let navReady = false;
  const NAV_EXPR = `JSON.stringify({r:document.readyState,h:String(location.href),t:!!(localStorage.getItem('qf_token')||localStorage.getItem('login_user'))})`;
  while (Date.now() - tNav < NAV_CAP) {
    try {
      const st = await Promise.race([ev(NAV_EXPR), new Promise(res => setTimeout(() => res('__nav_t/o__'), 1000))]);
      if (st === '__nav_t/o__') { await sleep(300); continue; }
      const j = JSON.parse(String(st));
      if (j && j.r === 'complete' && /cl\.mobgi\.com/.test(j.h) && j.t) { navReady = true; break; }
    } catch (e) { /* 导航中执行上下文重建 → 继续轮询 */ }
    await sleep(300);
  }
  console.log(`[api0] 就绪等待 ${Date.now() - tNav}ms（ready=${navReady}${navReady ? '' : '，走满上限=旧行为'}）`);

  const h = String(await ev('location.href'));
  if (/login|passport|sso/.test(h)) stop('登录态失效，先核对 runner/mobgi-login.mjs', 3);
  mark('nav');
  await clIdGate('nb'); // 2026-11-12 RCA：建策略前身份核验（早于 1.0 模板按名解析 / saveStrategy / 台账）

  // 1.0 组合模式：模板按名解析（2026-11-04 实盘 `NB<平台>` 逐平台；精确命中 0/多条 → 停问列候选）
  if (COMBO && !process.env.CL_STD_STRATEGY_ID && STRAT_NAME) {
    const l = await clPost('/Toutiao/StrategyConfig/getStrategyList', { page: 1, page_size: 100 });
    const rows = (l && l.list) || [];
    const hits = rows.filter(s => s && s.strategyName === STRAT_NAME);
    if (!hits.length) throw new Error(`模板未命中: 「${STRAT_NAME}」（旧版策略库 ${rows.length} 条）——停问列候选: ` + rows.slice(0, 20).map(s => s.strategyName).join(' / '));
    if (hits.length > 1) throw new Error(`模板名撞车: 「${STRAT_NAME}」命中 ${hits.length} 条，禁猜: ` + hits.map(h => h.strategyId).join(','));
    STRATEGY_ID = String(hits[0].strategyId);
    console.log(`  [模板] ${STRAT_NAME} → strategyId=${STRATEGY_ID}`);
  }
  mark('tpl');

  // 1.1 同名防重窗（2026-11-14 作者令「补」：旧版对齐智擎 dupGate——NB=30min／常规=12h；窗内 exit 9、超窗放行新建同名）
  //    双源口径与 cl-run4 一致：实盘 getStrategyList 取同名最新创建时间；时间不可解析 → 保守拦 exit 9（禁盲建）；
  //    exit 9 已在池重试白名单豁免（code ∉ {0,7,9,124} 才重试），本跑手单本非 0 即停不重试。
  {
    const WIN_MS = MODE === 'nobid' ? 30 * 60 * 1000 : 12 * 60 * 60 * 1000;
    const win = MODE === 'nobid' ? 'NB 30min' : '常规 12h';
    const l = await clPost('/Toutiao/StrategyConfig/getStrategyList', { page: 1, page_size: 100 });
    const rows = (l && l.list) || [];
    const dups = rows.filter(s => s && s.strategyName === STRATEGY_NAME);
    if (dups.length) {
      let newest = null;
      for (const d of dups) {
        const t = Date.parse(String(d.create_time || d.created_at || d.createdAt || '').replace(' ', 'T'));
        if (Number.isFinite(t) && (!newest || t > newest)) newest = t;
      }
      if (!Number.isFinite(newest)) {
        stop(`同名策略已存在但创建时间不可解析（保守拦，同智擎口径）：「${STRATEGY_NAME}」命中 ${dups.length} 条——平台手查后处置，禁盲建`, 9);
      }
      if (Date.now() - newest < WIN_MS) {
        stop(`同名策略在防重窗内（${win}）：「${STRATEGY_NAME}」最新创建 ${new Date(newest).toISOString()}——超窗后重跑放行新建同名（续号已废除）`, 9);
      }
      console.log(`  [防重] 同名「${STRATEGY_NAME}」最新创建 ${new Date(newest).toISOString()} 已超 ${win} 窗 → 放行新建同名`);
    }
  }

  // 1. 策略详情
  const det = await clPost('/Toutiao/StrategyConfig/getStrategyDetail', { id: STRATEGY_ID });
  const cfg = det && det.configAreaData;
  if (!cfg) throw new Error('getStrategyDetail 无 configAreaData');
  mark('detail');
  // 1.5 组合模式：媒体账户一律改取**模板自己的**（CL_STD_NB.A 的 advertiserId 是历史值）
  //   2026-11-04 实测：NB点众 模板=1880479615505418（六月传媒科技-旧版抖汐NB-40）≠ 缺省 1880352800337419
  //   → 用缺省账户查号/查商品，会把**别的账户的授权行**写进本策略（首跑 10002520693 实测 dyRow.advertiser_id 错位）
  if (COMBO && !process.env.CL_STD_ADVERTISER) {
    const g = cfg.createPromotionConfig && cfg.createPromotionConfig.douYinNumber
      && cfg.createPromotionConfig.douYinNumber.accountDouYinList && cfg.createPromotionConfig.douYinNumber.accountDouYinList[0];
    const adv = (g && g.advertiser_id)
      || (cfg.createProjectConfig && cfg.createProjectConfig.linkProduct && cfg.createProjectConfig.linkProduct.active_advertiser_id);
    if (adv && String(adv) !== String(ADVERTISER)) {
      console.log(`  [媒体账户〔组合〕] ${ADVERTISER} → 模板自 ${adv}（${(g && g.advertiser_nick) || '?'}）`);
      ADVERTISER = String(adv);
    }
  }
  console.log(`  [策略] ${det.strategyName} 加载 ok（模板抖音号=${(cfg.createPromotionConfig?.douYinNumber?.accountDouYinList?.[0]?.selectDouYinNumberInfoList?.[0]?.aweme_name) || '?'} 继承不动）`);

  // 2. 选书（getDpaProductList）：组合模式=按组合商品精确命中（不按书名、不轮询）；否则库=LIB_ID 按 CL_BOOK_FULL 精确，禁前缀猜行
  let prod = null;
  const maxPass = COMBO ? 1 : 8;    // 组合商品本就来自同一张漫剧表 → 缺行=直接报，不轮询等同步
  const maxPage = COMBO ? 5 : 20;
  for (let pass = 0; pass < maxPass && !prod; pass++) {
    for (let page = 1; page <= maxPage && !prod; page++) {
      const d = await clPost('/Toutiao/Ad/getDpaProductList', { keyword: '', advertiser_id: +ADVERTISER, product_platform_id: +LIB_ID, page, page_size: 50, total_count: 0 });
      const rows = (d && d.list) || []; if (!rows.length) break;
      if (COMBO) {
        const wantName = String(process.env.CL_PRODUCT_NAME || '');
        const hits = rows.filter(x => String(x.name || '').trim() === wantName);
        if (hits.length > 1) throw new Error(`组合商品名「${wantName}」在库(${LIB_ID})命中${hits.length} 行撞名，停问禁猜`);
        prod = hits[0] || null;
        // product_id 用组合给的精确值回写（接口大数经 JSON.parse 会掉尾数，模板里该字段是字符串）
        if (prod) prod = { ...prod, product_id: String(process.env.CL_PRODUCT_ID), product_name: wantName };
        continue;
      }
      const key = BOOK_FULL || BOOK;
      prod = rows.find(x => x.name === key) || rows.find(x => String(x.name || '').trim() === String(key).trim()) || null;
      if (!prod) { const pre = rows.filter(x => String(x.name || '').startsWith(String(key).trim())); if (pre.length === 1) prod = pre[0]; else if (pre.length > 1) throw new Error(`商品前缀「${key}」命中${pre.length}行撞名: ` + pre.slice(0, 5).map(x => x.name).join(' / ')); }
    }
    if (!prod) await sleep(10000);
  }
  if (!prod) throw new Error(COMBO
    ? `组合商品未命中：库(${LIB_ID}) 无「${process.env.CL_PRODUCT_NAME}」(id=${process.env.CL_PRODUCT_ID})——组合表与库不一致，停问`
    : `商品库(${LIB_ID})无此书「${BOOK_FULL || BOOK}」——先跑 L2 旧版入库`);
  console.log(`  [商品]${COMBO ? '〔组合〕' : ''} ${prod.product_id} ${prod.name}`);
  mark('product');

  // 2.5 抖音号（组合模式）：按 CL_DOUYIN 名在本媒体账户绑定号里命中 → 改写 douYinNumber 行
  //   2026-11-04 探针实测：旧版账户 1880479615505418（六月传媒科技-旧版抖汐NB-40）绑 19 个号，
  //   与智擎侧同名同 aweme_id（不同媒体账户授权）；返回行与模板 selectDouYinNumberInfoList[0] 同构，可直接覆盖。
  if (COMBO) {
    const want = String(process.env.CL_DOUYIN).trim();
    const ies = await clPost('/Toutiao/Tools/getIesAccountSearch', { advertiser_ids: [+ADVERTISER], refresh_cache: 1, search_field: 'aweme_name', search_keyword: '', search_type: 'like', business_line: 'standard' }, { timeoutMs: 90000 });
    const dyRows = Array.isArray(ies) ? ies : ((ies && (ies.list || ies.data)) || []);
    const hit = dyRows.find(r => String(r.aweme_name) === want);
    if (!hit) throw new Error(`本账户无抖音号「${want}」（共 ${dyRows.length} 个）——组合轴与实盘不符，停问列候选: ` + dyRows.slice(0, 25).map(r => r.aweme_name).join('/'));
    const risk = await clPost('/Toutiao/OcBatch/queryAwemeRisk', { aweme_ids: dyRows.map(r => r.aweme_id) });
    const risky = (risk && risk.risk_awemes) || [];
    if (risky.length) throw new Error('抖音账号检测异常/风险，阻断策略创建: ' + JSON.stringify(risky).slice(0, 200));
    const dy = cfg.createPromotionConfig && cfg.createPromotionConfig.douYinNumber;
    const selD = dy && dy.accountDouYinList && dy.accountDouYinList[0] && dy.accountDouYinList[0].selectDouYinNumberInfoList;
    if (!Array.isArray(selD) || !selD.length || !selD[0].aweme_name) throw new Error('configAreaData 无 douYinNumber 预绑号（模板未绑抖音号）——停问');
    const before = selD[0].aweme_name;
    selD[0] = { ...selD[0], ...hit };
    console.log(`  [抖音号〔组合〕] ${before} → ${want}（aweme_id=${hit.aweme_id}）`);
  }
  mark('ies'); mark('risk');

  // 3. 小程序（**非Ebp 旧版列表** ToutiaoCuteWechatApplet/list——Ebp/升级版列表对旧版返回空，2026-10-30 实测）
  //    命中「刚创建」那条：remark 书名段（超超小-汪自立-{书名} 截断）为 BOOK_FULL 前缀 → 唯一
  //    ⚠ 2026-11-04 组合模式（CL_COMBO_MODE=1）跳过整段：作者令「不用建小程序，我的每个平台模版中的已经包含小程序」
  let app = null;
  if (!COMBO) {
  const apps = [];
  for (let pg = 1; pg <= 6; pg++) {
    const d = await clPost('/Toutiao/ToutiaoCuteWechatApplet/list', { page: pg, page_size: 100, advertiser_ids: [ADVERTISER], keyword: MINI_NAME });
    const list = (d && d.list) || []; apps.push(...list.filter(x => x && x.name === MINI_NAME)); if (list.length < 100) break;
  }
  if (process.env.CL_MINIAPP_IID) {
    app = apps.find(x => String(x.instance_id) === process.env.CL_MINIAPP_IID) || null;
    // 2026-10-30 逃生口补全：EBP→创量快照同步为平台调度、可停滞（实证 10-29 22:50:35 后全 org 停更，
    //   今日新建实例均不进 list，但 EBP 侧同 ID 实锤存在=两侧同一份数据）。显式给 IID 时快照未命中
    //   → 用已验证真值（IID+小程序名）构造 app 条目放行；saveStrategy 服务端按 instanceId 直查主库，
    //   拒绝则跑手如实非 0 退出呈报。仅改此逃生分支，正常「按 remark 匹配」路径零扰动。
    if (!app) {
      if (!MINI_NAME) throw new Error(`CL_MINIAPP_IID=${process.env.CL_MINIAPP_IID} 未在旧版列表命中且小程序名为空，无法构造`);
      app = { instance_id: process.env.CL_MINIAPP_IID, name: MINI_NAME, remark_message: '', _fromEbpEscape: true };
      console.warn(`[ocean-wxapp][warn] 创量快照未含 IID=${process.env.CL_MINIAPP_IID}（平台同步停滞期），以 EBP 侧已验证真值构造放行 app_name=${MINI_NAME}`);
    }
  }
  else {
    const bookKey = BOOK_FULL || BOOK;
    const rbOf = rm => { const s = String(rm || ''); const i = s.lastIndexOf('-'); return i >= 0 ? s.slice(i + 1) : s; }; // 取 remark 末段=书名
    const cand = apps.filter(x => { const rb = rbOf(x.remark_message); return rb && bookKey.startsWith(rb); });
    if (cand.length === 1) app = cand[0];
    else if (cand.length > 1) throw new Error(`小程序「${MINI_NAME}」remark 前缀候选${cand.length}条撞书: ` + cand.slice(0, 4).map(x => `${x.instance_id}|${String(x.remark_message || '').slice(0, 20)}`).join(' / '));
    else throw new Error(`小程序「${MINI_NAME}」旧版列表无 remark 匹配「${BOOK_FULL || BOOK}」的实例——先跑 ocean-wxapp 建本旧版小程序`);
  }
  console.log(`  [小程序] ${app.name} instance_id=${app.instance_id} remark=${String(app.remark_message || '').slice(0, 24)}`);
  } else {
    console.log('  [小程序] 组合模式=沿用模板预绑（不查列表不改写实例；path 由下方第 4 步写成启动链接）');
  }

  // 4. 改 configAreaData
  const accProd = cfg.createProjectConfig?.linkProduct?.accountProductList?.[0];
  if (!accProd) throw new Error('configAreaData 无 linkProduct.accountProductList[0]');
  accProd.selectProductInfoList = [{ ...prod, product_id: String(prod.product_id), product_name: prod.name, product_platform_id: +LIB_ID }];
  cfg.createProjectConfig.projectNameConfig.accountData[0].name = PROJECT_NAME;
  if (COMBO) {
    // 组合模式：小程序/实例/app_id 一律模板原值（作者 2026-11-04「模板里已含小程序」）——
    //   只把绑定行 path 写成启动链接（启动页面+启动参数 = L1 promoteUrl），其余字段零改动。
    if (!LINK) throw new Error('组合模式缺启动链接（LINK/CL_LINK）= 启动页面+启动参数，停问');
    const bagC = cfg.createProjectConfig.byteAppAndGame;
    const rowsC = (bagC && bagC.accountAppAndGameList) || [];
    if (!rowsC.length) throw new Error('configAreaData 无 byteAppAndGame.accountAppAndGameList（模板未绑小程序账户行）——停问');
    for (const row of rowsC) {
      const selC = row.selectByteAppAndGameInfoList || (row.selectByteAppAndGameInfoList = []);
      const oldC = selC[0] || {};
      if (!oldC.instance_id) throw new Error(`模板绑定行无 instance_id（${row.advertiser_nick || '?'}）——模板未含小程序，停问作者`);
      selC[0] = { ...oldC, path: LINK };
    }
    console.log(`  [启动路径〔组合〕] 绑定行 path ← ${LINK.slice(0, 90)}${LINK.length > 90 ? '…' : ''}`);
  } else {
  // 小程序（DRY 核验字段名：micro_promotion_type=WECHAT_APP → app_id/app_name）
  cfg.createProjectConfig.app_id = String(app.instance_id);
  cfg.createProjectConfig.app_name = app.name;
  // 2026-10-30 根治（作者实锤「策略小程序选错」）：真正生效的绑定对象是
  //   createProjectConfig.byteAppAndGame.accountAppAndGameList[*].selectByteAppAndGameInfoList[0]——
  //   只覆盖显示层 app_id/app_name 会让实例字段（instance_id/path/remark…）残留模板旧值（本策略曾残留
  //   昨日亭亭悦读实例 1880393606166873）。改写字段集=创量 list 记录与绑定对象逐字段同构实测（零猜测）：
  //   快照路径取 list 记录；快照停滞走 ebpAppletByIid() 取 EBP 真值（字段名不同，分 mapper 映射）。
  let bindSrc = null, bindVia = '';
  if (app._fromEbpEscape) { bindSrc = await ebpAppletByIid(app.instance_id); bindVia = 'EBP回查'; }
  else { bindSrc = app; bindVia = '创量快照'; }
  const bindPatch = app._fromEbpEscape
    ? { instance_id: Number(bindSrc.instanceId), name: bindSrc.name, user_name: bindSrc.username || '', path: bindSrc.path || LINK, remark_message: bindSrc.remark || '', remark: bindSrc.remark || '', tag_info: (bindSrc.data && bindSrc.data.tagInfo) || '', introduction: bindSrc.introduction || '', icon_image_url: (bindSrc.icon && bindSrc.icon.url) || '', header_image_url: (bindSrc.head && bindSrc.head.url) || '', create_time: '', modify_time: '', audit_status: 'AUDIT_ACCEPTED', is_ebp_asset: true }
    : { instance_id: Number(bindSrc.instance_id), name: bindSrc.name, user_name: bindSrc.user_name || '', path: bindSrc.path || LINK, remark_message: bindSrc.remark_message || '', remark: bindSrc.remark_message || '', tag_info: bindSrc.tag_info || '', introduction: bindSrc.introduction || '', icon_image_url: bindSrc.icon_image_url || '', header_image_url: bindSrc.header_image_url || '', create_time: bindSrc.toutiao_create_time || '', modify_time: bindSrc.toutiao_mod_time || '', audit_status: 'AUDIT_ACCEPTED', is_ebp_asset: true };
  const bag = cfg.createProjectConfig.byteAppAndGame;
  const accRows = (bag && bag.accountAppAndGameList) || [];
  if (!accRows.length) throw new Error('configAreaData 无 byteAppAndGame.accountAppAndGameList（绑定账户行为空）');
  for (const row of accRows) {
    const sel = row.selectByteAppAndGameInfoList || (row.selectByteAppAndGameInfoList = []);
    const old = sel[0] || {};
    if (String(old.instance_id) === String(bindPatch.instance_id)) { console.log(`  [绑定] ${row.advertiser_nick} 与目标实例一致零改写: ${old.instance_id}`); continue; }
    console.log(`  [绑定改写] ${row.advertiser_nick}: ${old.instance_id}(${old.name || '?'}) → ${bindPatch.instance_id}(${bindPatch.name})`);
    sel[0] = { ...old, ...bindPatch };
  }
  console.log(`  [覆盖] 书+项目名+小程序 app_id=${cfg.createProjectConfig.app_id} app_name=${cfg.createProjectConfig.app_name}（绑定源=${bindVia}）`);
  } // ── 非组合模式（沿用模板小程序的旧路）到此为止 ──
  // 2026-10-30 作者口径（B 侧）：广告信息的「广告名称」= 基本信息的「项目名称」同值
  //   字段=createPromotionConfig.promotionNameConfig.accountData[0].name（与 projectNameConfig 同构；
  //   模板预填的是模板原书的命名码——不改写=策略广告名挂错书）。A 侧是否同改待作者令，本分支只动 B。
  if (acc() === 'B') {
    const pnc = cfg.createPromotionConfig && cfg.createPromotionConfig.promotionNameConfig && cfg.createPromotionConfig.promotionNameConfig.accountData && cfg.createPromotionConfig.promotionNameConfig.accountData[0];
    if (!pnc) throw new Error('configAreaData 无 createPromotionConfig.promotionNameConfig.accountData[0]（广告名称位）');
    if (pnc.name !== PROJECT_NAME) console.log(`  [广告名改写] ${String(pnc.name || '').slice(0, 34)}… → 与项目名同值`);
    pnc.name = PROJECT_NAME;
  }

  // 4.5 启用页面/启动参数（2026-11-05 作者令「NB模版的启用页面和启动参数没有传入模版」）
  //   字段落点=**广告信息 → 字节小程序链接 → 启用页面/启动参数**（作者给定指引）。
  //   零写入实探钉死映射（D 机 9225、模板 NB点众 10002520423）：表单标签 链接方式/链接来源/链接匹配方式/
  //   **启用页面/启动参数** 与 `configAreaData.createPromotionConfig.miniProgramUrl` 1:1 对齐——
  //   linkMethod=AUTO(自动生成链接)、linkSource=MANUAL(手动输入)、allocationMethod=SAME(所有账户同个链接)、
  //   start_path/params 两输入框实值 = 配置里的 "1"/"1"（模板测试残值，跑手此前从不写这里 → 策略建出来
  //   启用页面/启动参数 恒为他书/测试垃圾值 = 作者实锤「没有传入」）。
  //   取值=LINK（L1 出参的 启动页面+?+启动参数，panel 恒传 CL_LINK）按**首个 `?`** 拆两段，与智擎
  //   cl-run4 `microLink.autoPath/autoParams` 同口径；**无 LINK=无源 → 停问禁猜禁带病入库**。
  if (!LINK) throw new Error('缺 LINK/CL_LINK（启动页面+启动参数）——广告信息·字节小程序链接的启用页面/启动参数无源，停问作者（禁猜值禁带病存策略）');
  {
    const mp = cfg.createPromotionConfig && cfg.createPromotionConfig.miniProgramUrl;
    if (!mp) throw new Error('configAreaData 无 createPromotionConfig.miniProgramUrl（广告信息·字节小程序链接位）——模板结构异常，停问作者');
    const q = LINK.indexOf('?');
    mp.start_path = q >= 0 ? LINK.slice(0, q) : LINK;
    mp.params = q >= 0 ? LINK.slice(q + 1) : '';
    console.log(`  [启用页面/启动参数〔广告信息·字节小程序链接〕] ${mp.start_path}｜${mp.params.slice(0, 100)}${mp.params.length > 100 ? '…' : ''}`);
  }

  // 5. 载荷（对称 getStrategyDetail；strategyId=""=存为新策略；CL_STD_TARGET_SID=就地更新指定策略
  //   2026-10-30：错绑策略返工用——saveStrategy 带非空 strategyId=更新该条，禁重复建同名）
  const SAVE_SID = process.env.CL_STD_TARGET_SID || '';
  const payload = { strategyId: SAVE_SID, strategyName: STRATEGY_NAME, strategyDescribe: det.strategyDescribe || '', configAreaData: cfg };
  mark('payload');
  if (DRY) { dumpTiming({ exit: 0, dry: 1 }); console.log(`[DRY] 载荷就绪 ${JSON.stringify(payload).length}B 策略名=${STRATEGY_NAME}，停在 saveStrategy 前`); console.log('[DRY] payload 摘要:', JSON.stringify({ strategyId: payload.strategyId, strategyName: payload.strategyName, app_id: cfg.createProjectConfig.app_id, app_name: cfg.createProjectConfig.app_name, prod: accProd.selectProductInfoList[0].product_id, projName: cfg.createProjectConfig.projectNameConfig.accountData[0].name, start_path: (cfg.createPromotionConfig.miniProgramUrl || {}).start_path, params: String((cfg.createPromotionConfig.miniProgramUrl || {}).params || '').slice(0, 80) })); ws.close(); 
    // 2026-10-30 根治：stdout=管道异步写，写完立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
    process.stdout.write('', () => process.exit(0)); }

  // 6. 保存（单次绝不重试）
  try {
    reportSaveState('unknown', '', 'legacy-save-request');
    saveSent = true;   // 2026-11-07：发出即置位（CDP 类失败据此判「可能已落库」→ 禁自动重跑）
    await clPost('/Toutiao/StrategyConfig/saveStrategy', payload, { retry: 0 });
    saved = true;
    reportSaveState('saved', '', 'legacy-save-accepted');
    console.log('saveStrategy ok');
    mark('save');
  } catch (se) {
    // 2026-10-31 RCA 根治（B批 t04-nb/t06-nb 实锤：attempt1 saveStrategy 客户端 TimeoutError → 池按「未保存」重试
    //   → attempt2 同名再存「策略组名称重复」exit 1——而平台只读回查证实 attempt1 已落库：
    //   NB程暖=10002516712、NB春夜自有归途=10002516714）。超时/名称重复 ≠ 未保存：
    //   按名回查，命中且**项目名=本次 PROJECT_NAME**（含本 FG，防误收旧同名策略）→ 视为已保存续走回查；
    //   未命中 → 原样抛（真没存上，交池重试是安全的）。
    const em = String((se && se.message) || se);
    // 2026-11-07 追加 CDP 类：保存请求经页内 fetch 发出，若这条 Runtime.evaluate 超时/通道断 →
    //   「可能已落库」同样成立 → 一并进按名回查裁决（命中→视为已保存；未命中→原样抛，禁重发）。
    if (!/请求失败|TimeoutError|名称重复|cdp-send-timeout|cdp-dead|cdp-ws-/.test(em)) throw se;
    console.error(`  [save 异常→按名回查裁决] ${em.slice(0, 160)}`);
    let adopt = null;
    for (let i = 0; i < 4 && !adopt; i++) {
      try {
        const l0 = await clPost('/Toutiao/StrategyConfig/getStrategyList', { page: 1, page_size: 100 });
        for (const c of (l0.list || [])) {
          if (c.strategyName !== STRATEGY_NAME) continue;
          try {
            const d0 = await clPost('/Toutiao/StrategyConfig/getStrategyDetail', { id: c.strategyId });
            const pn = d0?.configAreaData?.createProjectConfig?.projectNameConfig?.accountData?.[0]?.name;
            if (pn === PROJECT_NAME) { adopt = c; break; }
          } catch {}
        }
      } catch {}
      if (!adopt) await sleep(3000);
    }
    if (!adopt) throw se;
    saved = true;
    reportSaveState('saved', adopt.strategyId, 'legacy-save-adopted');
    console.log(`  [裁决] 同名策略已存在且项目名匹配（本次刚建/同链补跑）→ 视为已保存，禁池重试撞名称重复 strategyId=${adopt.strategyId}`);
  }

  // 7. 回查
  let hit = null;
  for (let i = 0; i < 5; i++) {
    const l = await clPost('/Toutiao/StrategyConfig/getStrategyList', { page: 1, page_size: 100 });
    hit = (l.list || []).find(s => s.strategyName === STRATEGY_NAME) || (l.list || []).find(s => String(s.strategyName || '').startsWith(STRATEGY_NAME));
    if (hit) break; await sleep(3000);
  }
  if (!hit) throw new Error('回查未见新策略（可能索引滞后）');
  reportSaveState('saved', hit.strategyId, 'legacy-detail-verification');
  const savedDetail = await clPost('/Toutiao/StrategyConfig/getStrategyDetail', { id: hit.strategyId });
  if (savedDetail?.configAreaData?.createProjectConfig?.projectNameConfig?.accountData?.[0]?.name !== PROJECT_NAME) throw new Error('已保存策略的项目命名与本次运行不符，保留占用待核');
  reportSaveState('verified', hit.strategyId, 'legacy-verified');
  console.log(`[done] ${STRATEGY_NAME} 策略id=${hit.strategyId} 建成。素材/预览/提交=人工段。`);
  mark('verify'); dumpTiming({ exit: 0, total: Date.now() - T0 });
  ws.close(); 
  // 2026-10-30 根治：stdout=管道异步写，写完策略id 行立即 exit(0) 会截断 → 等排空再退（同 zh-api/jz-api 口径）
  process.stdout.write('', () => process.exit(0));
} catch (e) {
  // 2026-10-31 可观测性补口：undici 裸 `fetch failed` 的真因在 e.cause（ECONNREFUSED/TimeoutError…），
  //   只打 e.message 会让 L4 失败无法定位（本次 RCA 因此被迫跨机翻 gw.log/端口态取证）→ cause 一并呈报。
  const emsg = String((e && e.message) || e) + ((e && e.cause) ? ' | cause=' + String((e.cause && e.cause.message) || e.cause) : '');
  // 2026-11-07 作者令「根治 cdp-send-timeout:Runtime.evaluate」→ CDP 类失败一律先判因再定责：
  //   新开一条连接探同一页（8s）+ 机器快照 → channel=dead=渲染进程/整机不响应；alive=本条 ws 半开或页内卡住；
  //   step=卡在哪一段（TM 最后一个分段打点）。诊断进 stderr（面板「详情」直读）与 [timing]（l4-timing.jsonl 可追）。
  const isCdp = /cdp-send-timeout|cdp-dead|cdp-ws-|cdp-send-throw/.test(emsg);
  let diag = '';
  if (isCdp) {
    const step = Object.keys(TM).pop() || 'init';
    diag = await diagCdp(PORT, { ms: 8000, match: 'mobgi' });
    console.error(`[diag] step=${step} saved=${saved} saveSent=${saveSent} ${diag}`);
    dumpTiming({ exit: 'err', err: String(emsg).slice(0, 160), diag: `step=${step} ${diag}` });
  } else dumpTiming({ exit: 'err', err: String(emsg).slice(0, 160) });
  console.error('[error]', emsg);
  if (saved) { console.error('⚠ 策略已保存仅回查未过——禁重试，平台手查'); ws.close(); process.exit(7); }
  // 保存前的 CDP 基础设施失败（saveSent=false ⇒ 一次保存请求都没发过 ⇒ 不可能重复建策略）→ exit 5：
  //   面板/池据此判「可安全重跑」（面板自愈重跑一次、组合退回池；池按既有 cdp-dead 轮换口重试）。
  if (isCdp && !saveSent) {
    console.error('[error] 保存前 CDP 通道/页面异常（未发出任何保存请求）→ exit 5＝可安全重跑；禁按 exit 1 当业务失败处理');
    ws.close(); process.exit(5);
  }
  if (isCdp && saveSent) console.error('[error] 保存请求已发出且结果未知 → exit 1 禁自动重跑（本跑手无 dupGate，须平台手查是否已建同名策略）');
  ws.close(); process.exit(1);
}
