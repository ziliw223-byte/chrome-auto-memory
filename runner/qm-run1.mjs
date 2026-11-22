// 七猫第一阶段·单本全流程（2026-10-09 教学固化；口径见 memories/七猫平台.md）
// 用法: node runner/qm-run1.mjs "书名"
// 流程: qm-env(登录+抖音小程序+豌豆阅读) → 切「全部书库」tab → 书库内容搜书名(真实键入) → 行内「修改定价」价格改 A=4/B=2→确定
//   → 行内「推广」→ 章节明细: 滑底读总章节 + 章节价格首个>0=首付费章 → 差值≥4→标号1 / 否则标号2（标号仍算，充值模板 2026-11-02 起不随标号切）
//   → 第一章行「生成推广链接」弹窗 → 回传=ROI + 充值模板=按标号（A:1抖大A-wzl/2抖大B-wzl；B:中短小额X） → 确定 → 列表回查 → handoff
// 口径（作者令 2026-10-09；定价分档 2026-10-18；**2026-11-02 作者令七猫全换账号**）: 每本书必先修改定价→A=4元/章、B=2元/章；标号判定=总章节−首付费章（点众同源）；链接名称=抖小-汪自立-书名（系统补_序号；2026-11-02 渠道名前缀改版）
//   （链接名称随账号分档：A=抖小-汪自立 / B=抖小-向子龙，见 chanName）
// ⛔ 2026-11-02 作者令「不管七猫以前AB账号是什么 现在全部换账号」→ **A/B 同用 Qimao07**、小程序=豌豆阅读、
//    回传=ROI(14738)（A/B 同值）；充值 A=按标号两档 抖大A-wzl(31011)/抖大B-wzl(31012)〔1102 晚作者订正〕、B=中短小额X(7727→真源抖小-xzl 31014)；原 A=子御读书/卡50%/A-wzl·B-wzl、B=江月故事会/中短小额 作废；C 仍风沐小说不动
// 开关: QM_NO_SUBMIT=1 只填不生成 / QM_TPL=xxx 强制充值模板(跳过判定) / QM_POSTBACK=ROI / QM_PRICE=强制定价(默认 A4/B2)
//   QM_API=1（缺省；2026-10-19 作者令「修」并入 tmp/qm-stage1-api.mjs 原型 P1+P2）：登录判定/搜书/章节/选项集/改价/回查
//     六段走页面内签名 API 直调（路B鉴权=捕页面自身 Authorization + 页内 SHA256 签名，secret 全程不出页面、值不回显不落盘）；
//     QM_API=0 回 UI 旧路（下方原流程零改动保底）。搜书=全名精确命中（无精确 exit 5、模糊候选不取；多本同名→取添加时间最新一本，2026-11-14 作者令）；改价/回查带接口回读硬校验。
//   QM_API_SUBMIT=1（缺省开，2026-10-19 作者令「改」；A/B 双档真发实证）：建链提交走纯 API POST /api/promotion/create
//     （重名 400「已存在」自动 _1~_9 补号，与 DOM 路系统补 _N 口径对齐）；QM_API_SUBMIT=0 回 DOM 弹窗路；与 QM_NO_SUBMIT 同跑时冒烟优先（零写入）。
//   ── 2026-10-22 提速四刀（作者裁决「先12，也可以测第三刀」「两个都测试」「刀4可以」；实测真值见 memories/七猫平台.md）──
//   QM_NAV_WAIT 缺省开=导航改条件等待（href 变化 + readyState complete，200ms 轮询 cap 5s；到顶即按旧行为继续）；=0 回「导航固定睡 5s」旧路。
//   QM_API_FIND_NAV 缺省关=API 回查免导航（当前页签名校验直调 promotion/list，只要 __qm_env 活着；构建失败 no-index-js 自动回退旧导航路）；=1 回「回查前先导航到推广页」旧路。
//   QM_XCHECK 缺省 0=跳过页面书库行交叉校验（2026-10-22 作者令「转」：省 ~15s，且整段消灭「切全部书库」点击——七猫 CDP renderer 卡死唯一病灶，历史批 16/35 失败全在它）；=1 逃生回旧路（findBookRow 拿 row.bookId 与 API 搜书 book_id 对账；仅 API 主路+API 建链可跳，DOM 路/UI 路自动忽略此门）。
//   QM_ENV_TTL 缺省 600000=10 分钟内复用 tmp/qm-env*.json 不重跑 qm-env 子进程（同账号同小程序才复用）；=0 每本重跑（旧行为）。
//   契约不变：stdout 单行 JSON 键集与 UI 路逐键一致；stdout 只此一 JSON、进度日志全 stderr；网关/l1-pool/qm-pool/path-fetch 零改动。
// 退出码: 0 成功；2 页面/提交异常（停下问）；3 登录失败；4 字段/回查不符；5 书库无此书
import fs from 'node:fs';
import { readQmIdentity } from './qm-identity.mjs';
import { readQmBuildRuntime } from './qm-build-runtime.mjs';
import { readRunContext } from './acc-set-context.mjs';
import crypto from 'node:crypto'; // 2026-10-23 node 直跑通道：SHA256 签名复算
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawnSync } from 'node:child_process';
import { probeRenderer, probeRendererEx, hardRestartPort } from './cdp-heal.mjs'; // 2026-10-29 renderer 卡死自愈（batch-20261029-1525-c RCA 根治；见主流程注释）
import { ncBook } from './nc.mjs';
import { holder, edan, chanName, cfgName, portOf, isB, isC, isT1, acc, qmEnvFile, miniappOf, l1NbTplOf, assertDNotRunning, chanSfx } from './account.mjs'; // A/B 双账号 2026-10-16；qmEnvFile=分账号环境文件 2026-10-19；2026-10-20 三账号 C；isT1/miniappOf=档位轴 2026-10-21；D 守卫 2026-10-23；chanSfx=2026-11-13 C·cid-2 尾标
import { l1Callback, l1Recharge, l1Deploy, l1Chain } from './l1-params.mjs'; // l1Chain=账户档定价
import { l1ShouldReuse } from './l1dup.mjs'; // 2026-11-02 作者令·L1 12h 统一防重窗
import { acquirePageLock, releasePageLock } from './page-lock.mjs'; // 2026-11-09 多路并行·回落锁（页内通道互斥）
assertDNotRunning('qm-run1'); // D 未回填 → exit 4（禁用 A 的 POSTBACK/tplUsed/PRICE 跑 D）
// 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名可空但必须给 QM_BOOK_ID → API 搜书段按ID反查书名
let BOOK = process.argv[2] || '';
// 2026-10-21 只读枚举档（作者授权）：QM_LIST_TPL=1 时书名可省——本档只拉「充值配置/回传规则」候选表，不搜书不建链
if (!BOOK && process.env.QM_LIST_TPL !== '1' && process.env.QM_WHOAMI !== '1' && !String(process.env.QM_BOOK_ID || '').trim()) { console.error('用法: node runner/qm-run1.mjs "书名"（或 QM_LIST_TPL=1 只读枚举充值/回传候选表；或 QM_WHOAMI=1 身份单读档〔2026-11-16 账号优先探针〕；或书名传空 + QM_BOOK_ID=<book_id> 按ID反查书名）'); process.exit(1); }
const CFG = JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-qimao.json'), import.meta.url))); // ACCOUNT=B → config-qimao-b.json
const PORT = process.env.QM_PORT || String(CFG.port || 9230);
const QM_CONTEXT = readRunContext();
if (QM_CONTEXT && QM_CONTEXT.platform !== '七猫') throw new Error('qm-context-platform-mismatch');
const QM_SELECTED_ANCHOR = String(QM_CONTEXT?.entry?.plats?.七猫?.idAnchor || '').trim();
const QM_EXPECTED_ANCHOR = String(process.env.QM_ID_ANCHOR || QM_SELECTED_ANCHOR).trim();
const QM_VERIFIED = !!process.env.L1_PROBE_SESSION || !!QM_CONTEXT;
if (QM_CONTEXT && (!process.env.L1_PROBE_SESSION || !QM_SELECTED_ANCHOR || (QM_EXPECTED_ANCHOR !== QM_SELECTED_ANCHOR))) throw new Error('qm-verified-identity-anchor-required');

const NO_SUBMIT = process.env.QM_NO_SUBMIT === '1';
const TPL_FORCE = process.env.QM_TPL || '';   // 空=按 l1-params.json 分档（A=标号1抖大A-wzl/标号2抖大B-wzl〔1102 晚订正〕；B 中短小额X→真源抖小-xzl；C 恒小额）
// ── A/B/C 三账号分档（2026-10-17 A/B；2026-10-20 增 C=王伟·机器2）──────────
//   ⛔ 2026-11-02 作者令七猫全换账号 → A/B 合流：回传「ROI」；充值 B 恒「中短小额X」（不随标号切），**A 同日晚订正=按标号两档 抖大A-wzl/抖大B-wzl**
//   A/B 侧 ID（作者给定，禁猜）：回传规则 14738；充值 A=31011(标号1)/31012(标号2)、B=7727（=推广链接 micro_pannel_id）
//   C = 回传「卡50%」+ 充值模板恒「小额」（不随标号切）—— 2026-10-20 作者给定，本次不动
//   C 侧 ID（作者 2026-10-20 给定，禁猜；同日「换一下」更新：回传 20509→16303、充值 22298→16292，小程序 子御读书→风沐小说）：回传规则 16303（卡50）、充值配置 16292（小额）
// ⛔ 2026-11-10 根治（作者令「123都做」）：原硬编码 'std' → NB 链也取 std 回传 = 错档实锤
//   （徐丹妮机 71 条 NB 链回传全落 卡50 24637、应为 8213；QM_LIST_TPL/QM_NO_SUBMIT 双零写入探针实证）。
//   改按链取（同 fq-create1/gaia-run1/sw-api/zh-api 口径）；std 链取值逐字节不变=零行为差。
const _qmChain = process.env.L1_CHAIN === 'nb' ? 'nb' : 'std'; // NB_CHAIN 定义在 L63，此处内联（同 fq-create1:91 先例）
const POSTBACK = process.env.QM_POSTBACK || (l1Callback('七猫', acc(), _qmChain) || {}).name || (isC() ? '卡50' : 'ROI'); // 2026-11-02 l1-params.json 优先；2026-11-02 作者令七猫全换 Qimao07→回传恒 ROI（A/B/C 同值；原 A=卡50%、B一类=卡50% 作废）
const B_POSTBACK_ID = '14738';       // 二类 B（豌豆阅读档，作者 2026-10-17 给定）
const B_PANEL_ID = '7727';
// 2026-11-09 客户机容错（文海燕机首跑实锤）：单账号客户档案（account.json 只有 A 节点）下，模块顶层预读
//   B 参数会 strictMiss 抛死整跑（连 A 本都起不来）——B 常量仅 isB() 路径与输出格式化用，缺档容错回落；
//   作者机无 account.json 零变化（l1Callback 本就不抛）。
const _safeL1 = f => { try { return f(); } catch { return null; } };
const B1_POSTBACK_ID = (_safeL1(() => l1Callback('七猫', 'B', _qmChain)) || {}).id || '14738';      // 2026-11-02 作者令七猫全换 Qimao07：回传 ROI 规则id 14738（原 22007 作废）；2026-11-10 按链取
const B1_PANEL_ID = (_safeL1(() => l1Recharge('七猫', 'B', 'std', 1)) || {}).id || '31014';         // 2026-11-02 二轮：B std 充值=抖小-xzl 31014（原 7727 作废）
// A 侧闸（2026-11-02 作者令七猫全换 → A/B 同用 Qimao07、回传同 ROI；A 侧此前无闸，同表管理补齐——读 A 自己的真源，不与 B 混用）
// ⛔ 同日晚·作者订正 A std 充值改按标号两档：标号1=抖大A-wzl(31011)、标号2=抖大B-wzl(31012)（推翻早间「A/B 同值 7727」；映射作者逐条确认）→ 闸按 MARK 取期望 ID
// ⛔ 2026-11-10 根治（同上）：A 侧回传 ID 漂移闸同样硬编码 'std' → 只改 POSTBACK 不改这里，
//   NB 链会拿 std 期望(24637) 比 NB 实选(8213) → 必然 exit 4 误拦。两处同源改，闸才仍有效。
const A_POSTBACK_ID = (l1Callback('七猫', 'A', _qmChain) || {}).id || '14738';
const A_PANEL_ID = (m = 1) => (l1Recharge('七猫', 'A', 'std', m) || {}).id || (String(m) === '2' ? '31012' : '31011');
const C_POSTBACK_ID = '24636';   // 2026-11-08 C 新表：卡50（旧 16303 作废）；2026-11-11 王伟表换卡50 新规则 24636（原 24803 改名全回传=NB 链用，QM_LIST_TPL 实测）
const C_PANEL_ID = '31053';      // 2026-11-08 C 新表：抖大39.9（旧 小额 16292 作废）；2026-11-11 表零变化（平台实名仍抖大39.9，表内「抖大39.99」=档位标签）
// 2026-10-21 二元 isB() → 账号×档位双维落值（点众已完成；七猫按《一类账号配置.txt》L14-20 实测）
const NB_CHAIN = process.env.L1_CHAIN === 'nb';
// ── 2026-10-24 两链拆分：NB 链（网关注入 L1_CHAIN=nb）充值换 NB 模板·2026-11-03=抖汐-xzl 31027（真源 account.L1_NB_TPL）──
//   回传=与常规一致不在此处动；未回填 → exit 4 停问作者，**禁回落常规充值**（作者令）
const NB_PANEL_ID = NB_CHAIN ? l1NbTplOf('七猫', acc()) : null;
if (NB_CHAIN && !NB_PANEL_ID) { console.error('STOP: 七猫 NB 链充值模板未回填（account.L1_NB_TPL.七猫）→ 停问作者，禁回落常规充值'); process.exit(4); }
// ⛔ 2026-11-10 根治（作者裁决「ID 也钉选」）：NB 回传按 **ID 直选**，免疫同名/改名
//   （平台 label 会改名：档案旧 name=ROI、平台实名=超超小全回传测书 → 按名必 miss exit 4）。
//   id 空 → 回落按名（POSTBACK 已按链取，行为同旧）；std 链零变化。
const NB_POSTBACK_ID = NB_CHAIN ? ((l1Callback('七猫', acc(), 'nb') || {}).id || '') : '';
// ⚠️ NB 链不走 tplUsed（按名匹配）——A/B 同名「zl-超超小」不同 ID，改按 **ID 直选** 防串档
const tplUsed = m => TPL_FORCE || ((l1Recharge('七猫', acc(), NB_CHAIN ? 'nb' : 'std', m) || {}).name) || (NB_CHAIN ? '抖汐-xzl' : (isC() ? '抖大39.9' : (!isB() ? (String(m) === '2' ? '抖大B-wzl' : '抖大A-wzl') : '中短小额X'))); // 2026-11-02 作者令七猫全换 Qimao07：B 常规恒「中短小额X」（真源现为抖小-xzl 31014，回落仅兜底）；**同日晚作者订正 A 常规按标号两档=抖大A-wzl(31011)/抖大B-wzl(31012)**；C=2026-11-08 新表抖大39.9（原小额作废）
// 定价三档（2026-10-18 作者令「B账号以后改成2」；2026-10-20 C=小额档同 B）：B/C=2 元/章、A=4 元/章
const _qmPriceNode = l1Chain('七猫', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {};
const PRICE = process.env.QM_PRICE || _qmPriceNode.price || l1Deploy('qm.price.' + acc()) || (isB() || isC() ? '2' : '4'); // 账户档 > env > deploy > 原缺省
const API_MODE = true;           // 2026-10-19「修」：缺省 API 主路，QM_API=0 回 UI 旧路保底
const API_SUBMIT = true;
if (QM_CONTEXT && (!API_MODE || !API_SUBMIT)) throw new Error('qm-selected-set-requires-api-route'); // 2026-10-19 作者令「改」：建链纯 API POST 缺省开（A/B 双档真发实证）；QM_API_SUBMIT=0 回 DOM 弹窗路
const QM_WS_TIMEOUT = +(process.env.QM_WS_TIMEOUT || 90000); // CDP send 超时闸（exit 13 挂死防护）
let NAME = BOOK ? chanName(BOOK) : ''; // A=抖小-汪自立-书名 / B=抖小-向子龙-书名（2026-11-02 渠道名前缀改版；见 chanName）；2026-11-09 纯ID行档书名反查后补落
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 2026-11-05 提速：条件等待缺省开（QM_COND_WAIT=0 → 下方固定 sleep 全回原样）
const COND_WAIT = process.env.QM_COND_WAIT !== '0';
// 2026-11-05 提速：waitReady(谓词, cap, interval, label)——谓词为真立即继续；cap 内未就绪则按原时长兜底继续（等价旧行为）并打一行提示
const waitReady = async (pred, cap, interval, label) => {
  const t0 = Date.now();
  while (Date.now() - t0 < cap) {
    let ok = false;
    try { ok = !!(await pred()); } catch (e) { ok = false; }
    if (ok) return true;
    const left = cap - (Date.now() - t0);
    if (left <= 0) break;
    await sleep(Math.min(interval, left));
  }
  console.error(`[提速] ${label}：${cap}ms 内未就绪 → 按原时长兜底继续`);
  return false;
};
let MARK = null, DIFF = null, TOTAL = null, FIRST_PAID = null, TPL_USED = null;  // 标号判定结果（章节明细页算出）

// ── CDP ──
let ws, id = 0; const pend = new Map();
async function connectTo(t) {
  if (ws) try { ws.close(); } catch (e) {}
  pend.clear();
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  // 有头窗口失焦=点击被吞（qm-env 同款坑），交互前置顶
  await send('Page.enable');
  await send('Page.bringToFront');
  await new Promise(r => setTimeout(r, 800));
}
const listPages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
async function connect(port) {
  let pages = await listPages();
  // 残留 tab 清理（2026-10-13）：历史 chapter-detail/推广 tab 累积致定位错乱；本清理在 ensureEnv 之前完成，
  // 保证 qm-env 启动时只剩它要保留的页，互不误杀
  const qt = pages.filter(p => (p.url || '').includes('qimao'));
  if (qt.length > 1) {
    const keep = qt.find(p => p.url.includes('summary-data')) || qt[0];
    for (const p of qt) {
      if (p.id === keep.id) continue;
      try { await fetch(`http://127.0.0.1:${port}/json/close/${p.id}`); } catch {}
    }
    console.error(`清理残留 tab：${qt.length} → 1`);
    pages = await listPages();
  }
  const t = pages.find(p => (p.url || '').includes('summary-data')) || pages.find(p => (p.url || '').includes('qimao')) || pages[pages.length - 1];
  if (!t) { console.error(`端口 ${port} 无页面`); process.exit(2); }
  await connectTo(t);
}
let wsRetry = 0; // 2026-10-20 修2：9270 连跑第 2 任务起 ws 坏死 → Page.enable/Runtime.evaluate 90s 超时 exit 2 全灭（当日 B 侧 4 次 L1 失败根因）→ 超时先重连重发一次
const send = (m, p = {}) => new Promise((res, rej) => {   // 2026-10-19 加超时闸：ws 断连/无响应时 pend 永不 settle 曾致顶层 await 挂死 exit 13（dz 同款坑）→ 90s 即死 exit 2 带调用名
  const i = ++id;
  const to = setTimeout(async () => {
    pend.delete(i);
    if (!QM_VERIFIED && wsRetry < +(process.env.QM_WS_RETRY ?? 1)) {      // 自愈预算缺省 1 次（QM_WS_RETRY=0 关闭）
      wsRetry++;
      console.error(`[CDP] send 超时: ${m}（${QM_WS_TIMEOUT}ms）→ ws 疑似断连，重连重发（第${wsRetry}次）`);
      try { await connect(PORT); } catch (e) { console.error('[CDP] 重连失败:', String(e && e.message || e).slice(0, 120)); process.exit(2); }
      try { res(await send(m, p)); } catch { process.exit(2); }
      return;
    }
    // 2026-10-29 出闸前顺手诊断（只读探针 4s）：renderer 仍卡死时把「实例级卡死」写进 errMsg，防下次再误判成普通 ws 抖动
    const _dead = !(await probeRenderer(PORT, { ms: 4000, match: 'qimao' }));
    console.error(`[CDP] send 超时: ${m}（${QM_WS_TIMEOUT}ms）→ ws 疑似断连，exit 2${_dead ? `；诊断：${PORT} renderer 仍卡死（本跑手中途不重启，防半程写入状态丢失）` : ''}`); process.exit(2);
  }, QM_WS_TIMEOUT);
  pend.set(i, r => { clearTimeout(to); res(r); });
  ws.send(JSON.stringify({ id: i, method: m, params: p }));
});
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (!r || !r.result) { console.error('[CDP] Runtime.evaluate 空响应（ws 半开/重连竞态）→ 视同断连 exit 2（2026-10-29：原为未捕获 TypeError exit 1 不可诊断）'); process.exit(2); } if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200)); return r.result?.result?.value; };
const q = async js => JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${js}); } catch (e) { return JSON.stringify({err:String(e)}); } })()`)));
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(180); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(130); } };
// 刀1（2026-10-22 提速）：导航固定睡 5s → 条件等待（href 已变化 + readyState complete）。cap 仍 5s，到顶=旧行为不更差；
//   QM_NAV_WAIT=0 回旧路。上下文切换期 Runtime.evaluate 会抛（Execution context destroyed）→ q() 外层 try/catch 吃掉进下一轮。
const NAV_WAIT = process.env.QM_NAV_WAIT !== '0';
const nav = async url => {
  await send('Page.enable');
  const before = NAV_WAIT ? String(await ev('location.href')) : '';
  await send('Page.navigate', { url });
  if (!NAV_WAIT) { await sleep(5000); return; }
  if (before && before === String(url)) { console.error('[nav] 同页重载（目标=当前 URL）→ 直接交后续等待段（如鉴权捕获轮询）'); return; } // 2026-10-22 补：qm-env 后页已停在 summary-data，此处导航=重载，5s 白等无意义
  let sawBusy = false; // 同 URL 重载（如 qm-env 后页已停在 summary-data）：href 不变 → 靠 readyState 翻转 busy→complete 判完成（2026-10-22 实测漏网：否则每次白等满 5s）
  for (let i = 0; i < 25; i++) {
    await sleep(200);
    let r = null;
    try { r = await q(`({href: location.href, rs: document.readyState})`); } catch (e) { r = null; } // 换页中 evaluate 抛错=正常，重试
    if (r && !r.err) {
      if (r.href !== before && r.rs === 'complete') return;
      if (r.href === before) { if (r.rs !== 'complete') sawBusy = true; else if (sawBusy) return; }
    }
  }
  console.error(`[nav] 条件等待到顶（仍旧行为继续）: ${String(url).slice(0, 100)}`);
};
const esc = async () => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500); };
const BASE = 'https://new-media-fx.qimao.com';

// ══ API 主路（2026-10-19 作者令「修」：并入 runner/tmp/qm-stage1-api.mjs 原型，接口全部 P0 抓包实证非猜）════════
// 鉴权（路B）：主动裸 fetch=401 → 故①CDP 捕页面自己发的 user-info 请求头拿 Authorization（只回显头名，值不回显不落盘）；
//   ②页面内从主 JS 构建常量提 VITE_SIGN_AST 做 SHA256 签名（secret 全程不出页面，只回显长度）。
let capturedAuth = '';
const QM_SCOPE_KEYS = ['projectId', 'appId', 'accountId'];
const qmScopeMatches = (actual, expected) => QM_SCOPE_KEYS.every(key =>
  Boolean(expected?.[key]) && String(actual?.[key] ?? '') === String(expected[key]));
// CDP returnByValue can serialize the Vue proxy as {}, so copy its fields in the page.
const QM_SCOPE_EXPRESSION = `(() => {
  const scope = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia?.state.value.user?.userSelectorValue;
  return scope ? { projectId: scope.projectId, appId: scope.appId, accountId: scope.accountId } : null;
})()`;

// A matching URL does not prove the application's selectors have been applied.
async function waitForQmScope(env) {
  const deadline = Date.now() + 15000;
  let scope;
  while (Date.now() < deadline) {
    scope = await ev(QM_SCOPE_EXPRESSION);
    if (qmScopeMatches(scope, env)) return true;
    await sleep(250);
  }
  const mismatches = QM_SCOPE_KEYS.filter(key => String(scope?.[key] ?? '') !== String(env?.[key] ?? ''));
  console.error('[API] 七猫页面范围未就绪：' + (scope ? mismatches.join(', ') : '选择器状态缺失'));
  return false;
}

async function apiInit(env) {
  // 2026-11-09 多路并行·回落锁：apiInit=导航级动作（nav 抓鉴权/qm-env 补跑），只准一个进程占用该口页面
  if (!(await acquirePageLock(`qm-${PORT}`))) { console.error('[API] apiInit 互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2); }
  try {
  ws.onmessage = e => {   // 捕获版（含 pend 分发）：Network 域只认 user-info 的 Authorization，其余丢弃
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (!capturedAuth && m.method === 'Network.requestWillBeSent') {
      const hs = (m.params.request && m.params.request.headers) || {};
      for (const k of Object.keys(hs)) if (k.toLowerCase() === 'authorization') { capturedAuth = String(hs[k]); break; }
    }
  };
  // ── 鉴权捕获（2026-10-26 根治）：触发方式可选 nav/reload，轮询窗 7s→10s ──────────────────
  //   nav   = 首轮：导航到 summary-data 让页面自发 user-info 请求（原行为）。
  //   reload= 补跑 qm-env 后：页面此时已停在 summary-data，同 URL nav 不会重发请求（原 7s 窗必空），
  //           必须硬重载（ignoreCache）才能重发带 Authorization 的请求 → 否则补跑也白补。
  const captureAuthOnce = async (how) => {
    await send('Network.enable');
    if (how === 'reload') await send('Page.reload', { ignoreCache: true });
    else await nav(`${BASE}/backend/data-statistic/summary-data?${new URLSearchParams(QM_SCOPE_KEYS.map(key => [key, env[key]]))}`);
    for (let i = 0; i < 20 && !capturedAuth; i++) await sleep(500);
    await send('Network.disable');   // 捕获即关：Network 事件持续灌流曾压垮 ws（exit 13 悬空 await 元凶），Authorization 已在手无需再听
    console.error(`[API] 鉴权头捕获(${how}): ${capturedAuth ? 'Authorization ok（值不回显）' : '未捕获'}`);
  };
  const currentUrl = new URL(String(await ev('location.href')));
  const alreadyScoped = currentUrl.origin === BASE &&
    qmScopeMatches(Object.fromEntries(currentUrl.searchParams), env);
  await captureAuthOnce(alreadyScoped ? 'reload' : 'nav');
  // ── 根治位（2026-10-26 作者令「找到原因-根治问题」）：首轮未捕获 → 补跑 qm-env → 硬重载重试一次 ──
  //   病灶（batch-20261026-2210-A 实锤 + 零写入复现 3/3→0/3）：QM_ENV_TTL 复用在**池短命实例**下必然失效——
  //   池每本书新进程、Chrome 停在 START_URL(=backend/login)，跳过 qm-env 后页面从未被带进已登录业务页，
  //   于是 7s 窗内根本无 user-info 请求可捕 → 恒 exit 2「未捕获 Authorization」。
  //   （历史批未炸是 9230 单口常驻、页面长期停在业务页；且 tmp/qm-env.json 是账号级单文件，
  //     port 字段只记最后一本，池三实例互相当作"已就绪"——故 TTL 复用对池**结构性不安全**。）
  //   补跑 qm-env = 登录判定/自动填登 + 选平台选小程序，把页面真正带进业务页；再硬重载重发请求。
  if (!capturedAuth) {
    if (QM_VERIFIED) { console.error('verified-qm-auth-unavailable：禁止qm-env自动填登或切生产profile'); process.exit(3); }
    console.error('[API] 首轮未捕获 → 补跑 qm-env（登录+选平台选小程序，把页面带进业务页）后重试一次');
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./qm-env.mjs', import.meta.url))], {
      stdio: 'inherit', env: { ...process.env, QM_ENV_TTL: '0' }, timeout: 180000,
    });
    if (r.status !== 0) { console.error('[API] qm-env 补跑退出码', r.status, '→ 停下问（登录态真死需人工重登）'); process.exit(r.status || 2); }
    await captureAuthOnce('reload');
  }
  if (!capturedAuth) { console.error('[API] 补跑 qm-env 后仍未捕获 Authorization → 停下问（登录态或页面异常）'); process.exit(2); }
  let scopeReady = await waitForQmScope(env);
  const probeApp = String(process.env.QM_APP || '').trim();
  if (!scopeReady && QM_VERIFIED && process.env.QM_LIST_TPL === '1' && probeApp) {
    console.error('[API] 在当前已验证会话重新选择平台和目标小程序');
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./qm-env.mjs', import.meta.url))], {
      stdio: 'inherit', timeout: 180000,
      env: { ...process.env, QM_APP: probeApp, QM_RESET: '1', QM_LIST_APP: '0' },
    });
    if (r.status !== 0) throw new Error('qm-probe-scope-recovery-failed');
    const selected = JSON.parse(fs.readFileSync(new URL('./tmp/' + qmEnvFile(), import.meta.url), 'utf8'));
    if (selected.miniProgram !== probeApp || Number(selected.port) !== Number(PORT) ||
        !QM_SCOPE_KEYS.every(key => selected[key])) throw new Error('qm-probe-scope-recovery-invalid');
    env = selected;
    ENVX = selected;
    // Reloading here can discard the live selectors that qm-env just applied.
    scopeReady = await waitForQmScope(env);
  }
  if (!scopeReady) {
    console.error('[API] 七猫页面未选中当前任务的小程序范围，未继续执行');
    process.exit(2);
  }
  const envReal = await readQmBuildRuntime(ev);
  if (envReal.err) { console.error('[API] 构建常量提取失败:', envReal.err, '→ 停下问'); process.exit(2); }
  console.error('[API] 当前应用的请求材料已就绪');
  const me = await apiInPage('/api/account/user-info?env=&t=' + Date.now());
  if (me.code !== 200 || !me.data || !me.data.account_id) {
    console.error('登录态失效（user-info 无 account_id）→ exit 3');
    console.error('  当前页 URL:', String(await ev('location.href')).slice(0, 130));
    console.error('  user-info 响应:', JSON.stringify(me).slice(0, 300));
    process.exit(3);
  }
  if (QM_EXPECTED_ANCHOR && String(me.data.account_id) !== QM_EXPECTED_ANCHOR) throw new Error('qm-account-mismatch');
  if (String(env.accountId) !== String(me.data.account_id)) { console.error(`env.accountId(${env.accountId}) ≠ 会话 account_id(${me.data.account_id}) → 串账号，停下问`); try { fs.unlinkSync(qmAuthFile()); console.error('[qm-node] 已作废本端口直跑材料缓存（防旧会话 auth 锁闸，下轮必用新捕获 auth）'); } catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[qm-node] 材料缓存作废失败: ' + String(e && e.message || e)); } process.exit(2); }
  console.error(`[API] 登录态 OK：${me.data.account_name}(${me.data.account_id}) 账号=${acc()}`);
  // 2026-10-23 作者令「开工」改造：apiInit 成功后回写 node 直跑材料（auth+构建常量+pinia 会话态；值禁打印）
  // 依据：qm-token-probe 实证 node 侧可复算 SHA256 签名纯 fetch 200（header-only，cookie 无关，TTL≥60min）
  try {
    const mats = JSON.parse(String(await ev(`(() => {
      const E = window.__qm_env || {};
      let st = {};
      try { const el = document.querySelector('#app') || document.body; st = el.__vue_app__.config.globalProperties.$pinia.state.value.user || {}; } catch (e) {}
      const u = st.userSelectorValue || {};
      return JSON.stringify({ secret: (E.project || '') + (E.secret || ''), prefix: (E.apiUrl || '') + (E.prefix || ''), projectId: u.projectId, appId: u.appId, accountId: u.accountId, uid: st.userId || '' });
    })()`)));
    if (mats.secret && mats.secret.length > 20 && qmScopeMatches(mats, env)) {
      liveMaterials = { ...mats, auth: capturedAuth };
      fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true });
      fs.writeFileSync(qmAuthFile(), JSON.stringify(Object.assign({ auth: capturedAuth }, mats, { capturedAt: Date.now() })), { mode: 0o600 });
      console.error('[qm-node] 直跑材料已缓存（供 node 直跑）');
    } else console.error('[qm-node] 材料不全（secret 空），不缓存');
  } catch (e) { console.error('[qm-node] 材料回写失败: ' + String(e && e.message || e)); }
  } finally { releasePageLock(`qm-${PORT}`); }
}
// 导航清上下文会丢 window.__qm_env → 调 API 前确保存活（不存活重提；原型 findMine 口径）
// 2026-10-22 刀2：返回状态串（alive=已活着 / ok=刚构建 / no-index-js=当前页取不到 bundle→调用方决定回退），旧调用方不接返回值零影响
// ══ 2026-10-23 作者令「开工」改造：node 直跑通道（材料缓存优先，签名 node 侧复算，纯 HTTP 免浏览器）══
//   材料=auth+secret(构建常量)+prefix+pinia 会话态（apiInit 成功后回写 qm-auth-<port>.json 0600）
//   签名=SHA256(u2&Authorization="…"&datapart&secret)，node crypto 复算（探针 qm-token-probe 实证 200）
//   缓存缺失/非200 → 回落页内签名通道（原 apiInPage/apiPost 零改动）= 零回归
const qmAuthFile = () => new URL(`./tmp/qm-auth-${process.env.L1_PROBE_SESSION ? 'probe-' + process.env.L1_PROBE_SESSION : PORT}.json`, import.meta.url); // 按端口分（四槽各独立会话）
function qmLoadMats() {
  try {
    const m = JSON.parse(fs.readFileSync(qmAuthFile(), 'utf8'));
    const age = Date.now() - m.capturedAt;
    if (m && m.auth && m.secret && age < 55 * 60000 && qmScopeMatches(m, ENVX)) return m;
    console.error('[qm-node] 材料过期、不全或范围不符 ageMin=' + (age / 60000).toFixed(1) + ' → 走页内通道并刷新');
  } catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[qm-node] 材料读取失败: ' + String(e && e.message || e)); }
  return null;
}
let liveMaterials = null;
async function qmNodeCall(full, method, D) {
  const M = liveMaterials;
  if (!M) throw new Error('七猫当前账号或小程序缺少已校验的请求材料');
  let u2 = full; if (M.prefix && u2.startsWith(M.prefix)) u2 = u2.slice(M.prefix.length);
  const authPart = 'Authorization=' + JSON.stringify(M.auth);
  const dataPart = method === 'POST' && D ? Object.keys(D).sort().filter(k => D[k] !== undefined).map(k => k + '=' + JSON.stringify(D[k])).join('&') : '';
  const raw = u2 + '&' + authPart + '&' + dataPart + '&' + M.secret;
  const sig = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  const hs = { Authorization: M.auth, signature: sig, 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json',
    project: (M.projectId === '0' || !M.projectId) ? '' : String(M.projectId),
    'app-id': (M.appId === '0' || !M.appId) ? '' : String(M.appId),
    'target-id': (M.accountId === '0' || !M.accountId) ? '' : String(M.accountId) };
  if (M.uid) hs['Current-Account-Id'] = String(M.uid);
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(full, { method, headers: Object.assign(hs, method === 'POST' ? { 'Content-Type': 'application/json' } : {}), body: method === 'POST' ? JSON.stringify(D) : undefined, signal: ctl.signal });
    clearTimeout(to);
    if (r.status !== 200) throw new Error('七猫 HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}
const qmPageEnvEnsure = async () => {
  if (String(await ev('!!window.__qm_env')) === 'true') return 'alive';
  const result = await readQmBuildRuntime(ev);
  if (result.err === 'no-index-js' || result.err === 'page-context-loading') return 'no-index-js';
  if (result.err) throw new Error('qm-build-' + result.err);
  return 'ok';
};
const apiInPage = async pathq => { if (await qmPageEnvEnsure() === 'no-index-js') throw new Error('qm-build-not-ready'); return JSON.parse(String(await ev(`(async () => {
  const E = window.__qm_env || {};
  const el = document.querySelector('#app') || document.body;
  const st = el.__vue_app__.config.globalProperties.$pinia.state.value;
  const u = (st.user && st.user.userSelectorValue) || {};
  const uid = (st.user && st.user.userId) || '';
  const expected = ${JSON.stringify(ENVX)};
  if (expected && !['projectId', 'appId', 'accountId'].every(key => String(u[key] ?? '') === String(expected[key]))) throw new Error('qm-page-scope-mismatch');
  const auth = ${JSON.stringify(capturedAuth)};
  const secret = (E.project || '') + (E.secret || '');
  const prefix = (E.apiUrl || '') + (E.prefix || '');
  let full = ${JSON.stringify(pathq)};
  if (!/^http/.test(full)) full = location.origin + full;
  let u2 = full; if (prefix && u2.startsWith(prefix)) u2 = u2.slice(prefix.length);
  const authPart = 'Authorization=' + JSON.stringify(auth);
  const raw = u2 + '&' + authPart + '&' + '' + '&' + secret;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const sig = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const hs = { Authorization: auth, signature: sig, 'X-Requested-With': 'XMLHttpRequest',
    project: u.projectId === '0' ? '' : (u.projectId || ''), 'app-id': u.appId === '0' ? '' : (u.appId || ''), 'target-id': u.accountId === '0' ? '' : (u.accountId || '') };
  if (uid) hs['Current-Account-Id'] = String(uid);
  const r = await fetch(full, { credentials: 'include', headers: hs });
  return await r.text();
})()`))); };
// ── 2026-11-09 多路并行：鉴权懒初始化 + 页内通道互斥锁 ─────────────────────────
//   材料缓存新鲜时全程纯 HTTP 零页面（fetch 位并行安全）；缺鉴权/回落页内通道才碰页面，且持锁独占该口。
let ENVX = null; // main 流程 ensureEnv() 后落定（懒 apiInit 用）
const apiGet = (path, extra = '') => {
  const query = path + (path.includes('?') ? '&' : '?') + 'env=&t=' + Date.now() + extra;
  return qmNodeCall('https://new-media-fx.qimao.com' + query, 'GET', null);
};
const apiPost = async (path, data) => {
  if (!qmScopeMatches(liveMaterials, ENVX)) throw new Error('qm-request-scope-mismatch');
  const me = await apiGet('/api/account/user-info');
  const identity = String(me?.data?.account_id || '');
  if (me.code !== 200 || identity !== String(ENVX.accountId) ||
      (QM_EXPECTED_ANCHOR && identity !== QM_EXPECTED_ANCHOR)) throw new Error('qm-account-mismatch');
  return qmNodeCall('https://new-media-fx.qimao.com' + path + '?env=&t=' + Date.now(), 'POST', data);
};

let API_BOOK = null;
async function apiSearchBook() {
  const t0 = Date.now();
  // 2026-11-09 ID 直选（QM_BOOK_ID，对齐 DZ_BOOK_ID/FQ_BOOK_ID 先例；2026-11-08 零写入探针 qm-idsearch-probe 实测：
  //   book/list 的 book_id= 是精确过滤〔book_name+book_id 两条件 AND、book_ids 复数键无效〕）——
  //   给 ID → 按 book_id 直查命中即取（书名对照只 warn 不阻断，作者 ID 优先）；直查未中 → warn 回落按名搜旧口径（零猜测）。
  const QM_BID = String(process.env.QM_BOOK_ID || '').trim();
  if (QM_BID) {
    const sr = await apiGet('/api/content/book/list?book_list_menu_id=3&page=1&page_size=5', `&book_id=${encodeURIComponent(QM_BID)}`);
    if (sr.code !== 200) { console.error('[ID直选] 搜书接口业务失败:', JSON.stringify(sr).slice(0, 200)); process.exit(2); }
    const rows = (sr.data && sr.data.list) || [];
    const hit = rows.find(r => String(r.book_id) === QM_BID);
    if (hit) {
      // 2026-11-09 纯ID行档：书名空 → 按ID反查书名（NAME/命名码/契约全用反查名，禁拿ID当书名）
      if (!BOOK) {
        BOOK = String(hit.book_name || '').trim();
        if (!BOOK) { console.error(`[ID反查] QM_BOOK_ID=${QM_BID} 命中但行缺 book_name，反查不到书名 → exit 5 停问`); process.exit(5); }
        NAME = chanName(BOOK);
        console.error(`[ID反查] QM_BOOK_ID=${QM_BID} → 《${BOOK}》（渠道名=${NAME}）`);
      } else if (hit.book_name !== BOOK) console.error(`[ID直选] ⚠ 书名对照：QM_BOOK_ID=${QM_BID} 对应《${hit.book_name}》≠ 请求名《${BOOK}》→ 以 ID 为准`);
      API_BOOK = hit;
      console.error(`[API] ID直选命中: ${API_BOOK.book_id} 《${API_BOOK.book_name}》 ${API_BOOK.book_pay_text || ''} 首付费章字段=${API_BOOK.book_first_pay_chapter}（${Date.now() - t0}ms）`);
      return API_BOOK;
    }
    if (!BOOK) { console.error(`[ID直选] QM_BOOK_ID=${QM_BID} 精确未命中（返回 ${rows.length} 行）且纯ID行无书名可回落按名搜 → exit 5 停问`); process.exit(5); }
    console.error(`[ID直选] QM_BOOK_ID=${QM_BID} 精确未命中（返回 ${rows.length} 行）→ 回落按名搜旧口径`);
  }
  const sr = await apiGet('/api/content/book/list?book_list_menu_id=3&page=1&page_size=50', `&book_name=${encodeURIComponent(BOOK)}`);
  if (sr.code !== 200) { console.error('搜书接口业务失败:', JSON.stringify(sr).slice(0, 200)); process.exit(2); }
  const rows = (sr.data && sr.data.list) || [];
  const totalBooks = (sr.data && sr.data.pagination && sr.data.pagination.count) || 0;
  const exact = rows.filter(r => r.book_name === BOOK);
  if (!exact.length) {
    const cand = rows.map(r => r.book_name || '').filter(n => n.includes(BOOK.slice(0, 3)) || BOOK.includes(n.slice(0, 3))).slice(0, 10);
    console.error(`书库无精确「${BOOK}」（返回 ${rows.length} 行 / 总量 ${totalBooks}）；模糊候选不取: ${cand.join(' / ') || '(无)'}`);
    process.exit(5);
  }
  if (exact.length > 1) {
    // 2026-11-14 作者令：同名多本 → 取 create_time（添加时间）最新一本；仅第一页内比（作者确认不跨页）；
    //   时间缺失/不可解析行排末尾不取，全缺失→回落返回序第一本+warn（保守不阻断）；并列→返回序靠前者（稳定不抖动）。
    const tsOf = r => String(r.create_time || '').trim().slice(0, 19);   // 格式 YYYY-MM-DD HH:mm:ss 定长（抓包 qm-capture-9270.json 实证）
    const rank = exact.map((r, i) => ({ r, i, t: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(tsOf(r)) ? tsOf(r) : null }));
    rank.sort((a, b) => (b.t ? 1 : 0) - (a.t ? 1 : 0)            // 有时间的排前
      || (a.t && b.t && a.t !== b.t ? (a.t < b.t ? 1 : -1) : 0)   // 新的在前
      || a.i - b.i);                                              // 并列/无时间 → 返回序
    console.error(`精确命中 ${exact.length} 行 → 按添加时间取最新；候选(book_id@create_time): ${exact.map(r => `${r.book_id}@${r.create_time || '?'}`).join(' / ')}`);
    if (!rank[0].t) console.error(`⚠ 精确命中行全缺 create_time → 回落返回序第一本（保守）`);
    API_BOOK = rank[0].r;
  } else {
    API_BOOK = exact[0];
  }
  console.error(`[API] 搜书精确命中: ${API_BOOK.book_id} 《${API_BOOK.book_name}》 ${API_BOOK.book_pay_text || ''} 首付费章字段=${API_BOOK.book_first_pay_chapter}（${Date.now() - t0}ms）`);
  return API_BOOK;
}
// API 章节+选项集：总章/首付费章/标号/充值模板 + 选项唯一命中校验（防「卡50%」A=23907/B=8829 同名不同 ID 误选）
let PB_OPT = null, TPL_OPT = null;
async function apiChaptersOpts(bookId) {
  const t0 = Date.now();
  let firstPaid = 0, total = 0, pagesRead = 0;
  // 2026-11-05 提速：章节分页受限并行（并发 ≤4）——第 1 页单独探（常态 1 页内命中首付费章，零多拉）；需续页时按 ≤4 页一波拉取、
  //   波内按页序消费：错误只对串行会读到的页生效、命中/到底即停不入账后续页、pagesRead/total 累计与串行逐字等价，命中后不再拉下一波
  const chapPage = pg => apiGet(`/api/content/chapter/list?book_id=${bookId}&page=${pg}&page_size=50`);
  const eat = (pg, cr) => {
    if (cr.code !== 200) { console.error('章节接口业务失败:', JSON.stringify(cr).slice(0, 200)); process.exit(2); }
    pagesRead++;
    total = (cr.data && cr.data.pagination && cr.data.pagination.count) || total;
    const hit = ((cr.data && cr.data.list) || []).find(x => parseFloat(x.chapter_price) > 0);
    if (hit) { firstPaid = hit.chapter_num; return 'hit'; }
    if (pg * 50 >= total) return 'done';
    return 'more';
  };
  let fin = eat(1, await chapPage(1));
  for (let base = 2; fin === 'more' && base <= 40; base += 4) {
    const pgs = []; for (let pg = base; pg <= Math.min(40, base + 3); pg++) pgs.push(pg);
    const crs = await Promise.all(pgs.map(chapPage));
    for (let i = 0; i < pgs.length; i++) {
      fin = eat(pgs[i], crs[i]);
      if (fin !== 'more') break;   // 命中/到底即停：本波剩余页=串行不会读到 → 不入账不判错
    }
  }
  if (!firstPaid || !total) { console.error(`章节读取失败 total=${total} firstPaid=${firstPaid}（全书免费 → 特殊口径先停下问，不猜）`); process.exit(2); }
  TOTAL = total; FIRST_PAID = firstPaid; DIFF = total - firstPaid; MARK = DIFF >= 4 ? 1 : 2;
  TPL_USED = tplUsed(MARK);
  console.error(`[API] 章节判定: 总章节=${TOTAL} 首付费=${FIRST_PAID} 差值=${DIFF} → 标号${MARK} → 充值模板=${TPL_USED}（读${pagesRead}页 ${Date.now() - t0}ms）`);
  const tplSel = await apiGet('/api/charge-configure/panel-group/select-data');
  const pbSel = await apiGet('/api/postback/rule/select-data', '&media_id=1&tencent_adq_postback_mode=0');
  const optData = x => (x && x.data && x.data.data) || (x && x.data) || [];
  const pickOpt = (arr, label, what) => {
    const hits = (arr || []).filter(o => o.label === label);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) { console.error(`选项「${label}」在本账号有 ${hits.length} 个同名（ID: ${hits.map(h => h.value).join('/')}）→ 不猜，停下问`); process.exit(4); }
    console.error(`本账号「${what}」无选项「${label}」；现有: ${(arr || []).map(o => `${o.label}(${o.value})`).join(' / ') || '(空)'} → 停下问`);
    process.exit(4);
  };
  // NB 链按 ID 直选（同名多行免疫）；常规链维持原「按名唯一命中」
  const pickById = (arr, id, what) => {
    const hits = (arr || []).filter(o => String(o.value) === String(id));
    if (hits.length === 1) return hits[0];
    console.error(`候选表无 ${what} ID=${id}（命中 ${hits.length}）→ 停下问`);
    process.exit(4);
  };
  TPL_OPT = NB_CHAIN ? pickById(optData(tplSel), NB_PANEL_ID, '充值模板(zl-超超小)')
                     : pickOpt(optData(tplSel), TPL_USED, '充值模板');
  // ⛔ 2026-11-10 根治：NB 链回传按 ID 直选（同上方 TPL_OPT 的 pickById 口径）；std 维持按名
  PB_OPT = (NB_CHAIN && NB_POSTBACK_ID)
    ? pickById(optData(pbSel), NB_POSTBACK_ID, '回传规则(NB)')
    : pickOpt(optData(pbSel), POSTBACK, '回传规则');
  console.error(`[API] 选型实证: 回传=${PB_OPT.label}(${PB_OPT.value}) 充值模板=${TPL_OPT.label}(${TPL_OPT.value})`);
  if (isB() && !isT1() && !process.env.QM_POSTBACK && !NB_CHAIN && String(PB_OPT.value) !== B_POSTBACK_ID) { console.error(`B 档回传 ID 漂移：作者给定 ${B_POSTBACK_ID} 实际 ${PB_OPT.value} → 停下问`); process.exit(4); }
  if (!NB_CHAIN && isB() && !isT1() && !TPL_FORCE && String(TPL_OPT.value) !== B_PANEL_ID) { console.error(`B 档充值配置 ID 漂移：作者给定 ${B_PANEL_ID} 实际 ${TPL_OPT.value} → 停下问`); process.exit(4); }
  if (isB() && isT1() && !process.env.QM_POSTBACK && String(PB_OPT.value) !== B1_POSTBACK_ID) { console.error(`一类B回传 ID 漂移（Qimao07·2026-11-02 换号）：作者给定 ${B1_POSTBACK_ID} 实际 ${PB_OPT.value} → 停下问`); process.exit(4); }
  if (!NB_CHAIN && isB() && isT1() && !TPL_FORCE && String(TPL_OPT.value) !== B1_PANEL_ID) { console.error(`一类B充值配置 ID 漂移（Qimao07·2026-11-02 换号）：作者给定 ${B1_PANEL_ID} 实际 ${TPL_OPT.value} → 停下问`); process.exit(4); }
  if (!isB() && !isC() && !process.env.QM_POSTBACK && String(PB_OPT.value) !== A_POSTBACK_ID) { console.error(`A 档回传 ID 漂移（Qimao07·2026-11-02 换号）：作者给定 ${A_POSTBACK_ID} 实际 ${PB_OPT.value} → 停下问`); process.exit(4); }
  if (!NB_CHAIN && !isB() && !isC() && !TPL_FORCE && String(TPL_OPT.value) !== A_PANEL_ID(MARK)) { console.error(`A 档充值配置 ID 漂移（Qimao07·2026-11-02 换号·标号${MARK}两档）：作者给定 ${A_PANEL_ID(MARK)} 实际 ${TPL_OPT.value} → 停下问`); process.exit(4); }
  if (isC() && !process.env.QM_POSTBACK && !NB_CHAIN && String(PB_OPT.value) !== C_POSTBACK_ID) { console.error(`C 档回传 ID 漂移：作者给定 ${C_POSTBACK_ID} 实际 ${PB_OPT.value} → 停下问`); process.exit(4); }
  if (!NB_CHAIN && isC() && !TPL_FORCE && String(TPL_OPT.value) !== C_PANEL_ID) { console.error(`C 档充值配置 ID 漂移：作者给定 ${C_PANEL_ID} 实际 ${TPL_OPT.value} → 停下问`); process.exit(4); }
}
// API 改价：硬编码 A=4/B=2 每跑必写 + 回读验证（字段名=改价弹窗 schema 实证；改价不动 paid_type/首付章两字段）
async function apiModifyPrice(bk) {
  const payload = {
    book_id: bk.book_id,
    book_paid_type: bk.book_paid_type !== undefined && bk.book_paid_type !== null ? bk.book_paid_type : undefined,
    new_media_first_paid_chapter_num: bk.book_first_pay_chapter !== undefined && bk.book_first_pay_chapter !== null ? +bk.book_first_pay_chapter : undefined,
    new_media_price_type: 1,
    new_media_price: +PRICE
  };
  const t0 = Date.now();
  const rr = await apiPost('/api/content/book/update-price', payload);
  if (rr.code !== 200) { console.error(`改价接口业务失败: ${JSON.stringify(rr).slice(0, 300)}（停下问）`); process.exit(4); }
  // 2026-11-13 定价段加固（雷霆机低内存概率性「渲染不足」根治，作者令双路加固+cap15s+不加dry真跑）：
  //   原实现=POST 后单次快照回读，列表落库/渲染慢即误炸 exit 4 → 改**条件轮询断言**（cap 15s、500ms 一查，
  //   谓词=行命中且 book_pay_text 含新价，与原断言逐字同判据只放宽「等」不放宽「判」）；cap 耗尽才停问且**分型报错**。
  //   POST 恒发一次绝不重试（防重复写）；QM_COND_WAIT=0 回原单次快照口径（逃生位）。
  if (COND_WAIT) {
    let last = null, lastErr = '';
    const tr0 = Date.now();
    while (Date.now() - tr0 < 15000) {
      try {
        const vr = await apiGet('/api/content/book/list?book_list_menu_id=3&page=1&page_size=50', `&book_name=${encodeURIComponent(BOOK)}`);
        const vb = ((vr.data && vr.data.list) || []).find(r => r.book_id === bk.book_id);
        last = { found: !!vb, pay: vb ? String(vb.book_pay_text || '') : '', code: vr.code };
        if (last.found && last.pay.includes(`${PRICE}元/章`)) break;
      } catch (e) { lastErr = String(e && e.message || e).slice(0, 120); }
      await sleep(500);
    }
    const pass = last && last.found && last.pay.includes(`${PRICE}元/章`);
    if (!pass) {
      const why = !last ? `回读接口异常(${lastErr || '无响应'})` : !last.found ? `接口 200 但列表无本书行(code=${last.code})` : `行在但价未变(实际「${last.pay}」，期望含 ${PRICE}元/章)`;
      console.error(`[PRICE-DUMP] 改价回读 15s 轮询耗尽：${why}｜book_id=${bk.book_id}｜POST=200（停下问，禁改参重试）`);
      process.exit(4);
    }
    console.error(`✅ 修改定价(API) → ${PRICE} 元/章｜${String(bk.book_pay_text || '?')} → ${last.pay}（${Date.now() - t0}ms，轮询 ${Date.now() - tr0}ms）`);
  } else {
    const vr = await apiGet('/api/content/book/list?book_list_menu_id=3&page=1&page_size=50', `&book_name=${encodeURIComponent(BOOK)}`);
    const vb = ((vr.data && vr.data.list) || []).find(r => r.book_id === bk.book_id);
    const newPay = vb ? String(vb.book_pay_text || '') : '(未取到行)';
    if (!newPay.includes(`${PRICE}元/章`)) { console.error(`改价回读不符：期望硬编码 ${PRICE}元/章 实际「${newPay}」（停下问）`); process.exit(4); }
    console.error(`✅ 修改定价(API) → ${PRICE} 元/章｜${String(bk.book_pay_text || '?')} → ${newPay}（${Date.now() - t0}ms）`);
    await sleep(1000);
  }
}
// API 建链（QM_API_SUBMIT=1）：payload=P2 实测截获结构（A/B 两档逐字段一致，B 档 UI 无企微字段但 payload 仍带 =2）；提交后由回查段验真
// 2026-10-19 真发实证（作者令「A」）：纯 API POST 重名**不走** DOM 路「系统补 _N」而是 400「推广链接名称已存在」→ API 路自行补号对齐（_1~_9）
async function apiCreate(bookId) {
  const t0 = Date.now();
  for (let n = 0; n <= 9; n++) {
    const name = n === 0 ? NAME : `${NAME}_${n}`;
    const payload = {
      media_id: 1, tencent_adq_postback_mode: 0,
      postback_rule_id: PB_OPT.value,
      wecom_lead_gen_switch_status: 2,
      book_id: bookId, book_name: BOOK, chapter_num: 1, batch_num: 1,
      promotion_name: name, panel_group_id: TPL_OPT.value, env: ''
    };
    if (NO_SUBMIT) {   // 2026-10-20 作者令「改」：冒烟零写入（与原 DOM 档 L655 契约同形——推广链接ID:'' + 冒烟/未提交，exit 0，不 POST、不进回查段）
      console.error('【冒烟】QM_NO_SUBMIT=1 零写入：纯 API 路不 POST（payload 已构造未提交）');
      console.error('payload: ' + JSON.stringify(payload));
      console.log(JSON.stringify({ 书名: BOOK, 书籍ID: bookId, 价格: PRICE, 总章节: TOTAL, 首个付费章: FIRST_PAID, 差值: DIFF, 标号: MARK, 推广链接ID: '', 命名码: `【T${holder()}-B${ncBook(BOOK)}-P七猫-PF中短-E${edan()}-FG】`, 建链payload: payload, 冒烟: true, 未提交: true }));
      // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
      await new Promise(resolve => process.stdout.write('', resolve));
      process.exit(0);
    }
    const cr = await apiPost('/api/promotion/create', payload);
    if (cr.code === 200) {
      console.error(`✅ 建链(纯API POST) 成功：「${name}」（${n ? `重名自动补 _${n}` : '首次命中'}，${Date.now() - t0}ms）｜响应: ${JSON.stringify(cr.data !== undefined ? cr.data : cr).slice(0, 220)}`);
      // 2026-11-05 提速：建链后固定 1.5s → 条件等待（谓词=promotion/list 已见本链名，同回查接口同字段 promotion_name 精确匹配；API 路自补 _N 且平台按名 400 判重→落库名=提交名）；QM_COND_WAIT=0 回原样
      if (COND_WAIT) await waitReady(async () => {
        const lr = await apiGet(`/api/promotion/list?page=1&page_size=50`, `&start_time=${FIND_START}&end_time=${FIND_END}`);
        return !!(((lr.data && lr.data.list) || []).find(r => (r.promotion_name || '') === name));
      }, 1500, 300, '建链落库(promotion/list)');
      else await sleep(1500);
      return;
    }
    const msg = JSON.stringify(cr);
    if (cr.code === 400 && /已存在/.test(msg) && n < 9) { console.error(`  重名「${name}」被平台拒（400 已存在）→ 补号 _${n + 1} 重试`); continue; }
    console.error(`建链接口业务失败: ${msg.slice(0, 300)}（停下问）`); process.exit(4);
  }
  console.error(`补号至 _9 仍重名，停下问`); process.exit(4);
}
// API 回查：promotion/list 前缀匹配渠道名（实际名带系统 _序号 后缀）→ 返回与 DOM 回查同形的行数组（下游硬校验/取 ID 零改动）；接口异常自动回退 DOM 回查
// 2026-10-29（batch-20261029-1525-c qm-02 400 实锤 + 零写入探针 runner/tmp/qm-promo-list-probe.mjs 定参）：
//   平台新校验 GetPromotionListRequest.StartTime/EndTime 必填——缺参=400「value length must be at least 1 runes」、unix 秒=400 解析错、
//   YYYY-MM-DD 日期串=200。故回查恒带近 90 天窗（新链恒当天，窗足够宽）；格式化用本地时区防 UTC 跨日错位。
const _fqDate = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const FIND_START = _fqDate(new Date(Date.now() - 90 * 86400000));
const FIND_END = _fqDate(new Date());
// 2026-11-05 提速（作者令「七猫 promoteUrl 并进跑手、砍掉 qm-link 第二段」）：API 回查行自带 promotion_url，
//   提取口径与 qm-link.mjs 弹窗提取**逐字一致**（正则 `pages/\S+`）→ 契约直接带「推广链接」，panel 不再补跑 qm-link。
//   DOM 回查路（promotion/list 异常降级）拿不到该字段 → 本变量留空、契约不带此键 → panel 照旧补跑 qm-link（零回归）。
let PROMOTE_URL = '';
async function apiFindLink(env, bookId) {
  const pm = await qmPromoMine(env);
  if (pm.err) throw new Error('七猫推广列表回查失败');
  if (!pm.rows.length) return null;
  const m = pm.rows[0];
  PROMOTE_URL = String(m.promotion_url || '');   // 2026-11-05 提速：回查命中即取平台真值 URL，供契约直出
  console.error(`[API] 回查命中: ${m.promotion_id}｜${m.promotion_name}｜回传=${m.postback_rule_name}｜充值=${m.panel_name}(${m.panel_group_id})｜同名${pm.rows.length}条`);
  return [String(m.promotion_id), m.promotion_name, String(m.postback_rule_name || ''), String(m.panel_name || ''), String(m.promotion_url || '')];
}
// ── promotion/list 取同名行（回查 + 12h 预检共用；2026-11-02 从 apiFindLink 抽出）──
//   签名通道就绪（刀2 缺省免导航）+ 近 90 天窗分页 + 前缀匹配渠道名（实际名带系统 _N 补号后缀）
//   返回 { err, rows }：err=true=接口异常（调用方自行降级）；rows 按 create_time 倒序（最新在前）
async function qmPromoMine(env) {
  let mine = [];
  for (let pg = 1; pg <= 3 && mine.length === 0; pg++) {
    const lr = await apiGet(`/api/promotion/list?page=${pg}&page_size=50`, `&start_time=${FIND_START}&end_time=${FIND_END}`);
    if (lr.code !== 200) { console.error(`推广列表接口异常: ${JSON.stringify(lr).slice(0, 200)}`); return { err: true, rows: [] }; }
    const rows = (lr.data && lr.data.list) || [];
    const cnt = (lr.data && lr.data.pagination && lr.data.pagination.count) || 0;
    mine = rows.filter(r => (r.promotion_name || '').startsWith(NAME));
    if (!mine.length && pg * 50 >= cnt) break;
  }
  mine.sort((a, b) => String(b.create_time || '').localeCompare(String(a.create_time || '')));
  return { err: false, rows: mine };
}
// ── 12h 预检（2026-11-02 作者令·L1 12h 统一防重窗，真源 runner/l1dup.mjs）──────
//   同名最新一条 <12h → 复用（跳过建链，交回查段吐契约）；≥12h → 放行重建；
//   接口异常 → null（放行建链，回查段兜底裁决——预检是防呆，不比回查更硬）。
// ── 环境：走 qm-env 跑手本体 ──
// 刀4（2026-10-22 提速，作者裁决「可以」）：qm-env 子进程 TTL 复用——同账号、同小程序、env 文件在 QM_ENV_TTL 内（缺省 10min）
//   直接复用 tmp/qm-env*.json，不再每本重跑 qm-env（登录判定/双选择器识别那一大段）。=0 每本重跑=旧行为。
//   安全区间：登录态真死时下一段 apiInit 的 user-info 会正常报 exit 3，不因跳过 qm-env 而假绿；小程序名不符（换档/换号）→ 立即重跑 qm-env。
const ENV_TTL = +(process.env.QM_ENV_TTL ?? 600000);
async function ensureEnv() {
  const f = new URL('./tmp/' + qmEnvFile(), import.meta.url); // 2026-10-19 分账号文件：防 A 池×B 逐任务并行互覆
  const wantApp = process.env.QM_APP || miniappOf('七猫') || CFG.miniProgram || '豌豆阅读'; // 2026-11-02 作者令七猫全换 Qimao07/豌豆阅读（原 子御读书 作废）
  if (ENV_TTL > 0 && fs.existsSync(f)) {
    try {
      const old = JSON.parse(fs.readFileSync(f, 'utf8'));
      const age = Date.now() - Date.parse(old.updatedAt);
      if (old.projectId && old.appId && old.accountId && String(old.miniProgram) === String(wantApp) && age >= 0 && age < ENV_TTL) {
        console.error(`[env] TTL 内复用 tmp/${qmEnvFile()}（${Math.round(age / 1000)}s < ${Math.round(ENV_TTL / 1000)}s，小程序=${old.miniProgram}）→ 跳过 qm-env`);
        return old;
      }
      const reason = !(old.projectId && old.appId && old.accountId) ? '缺 projectId/appId/accountId'
        : String(old.miniProgram) !== String(wantApp) ? `小程序=${old.miniProgram}≠期望${wantApp}`
        : `TTL 超龄 ${Math.round(age / 1000)}s ≥ ${Math.round(ENV_TTL / 1000)}s`;
      console.error(`[env] TTL 复用不满足（${reason}）→ 重跑 qm-env`);
    } catch (e) { console.error('[env] 旧 env 文件读取失败，重跑 qm-env:', String(e && e.message || e).slice(0, 100)); }
  }
  // 2026-11-09 多路并行：qm-env 子进程=导航级动作 → 持锁独占 + 排队后双检（并发进程直接复用前一个刚产出的 env）
  if (!(await acquirePageLock(`qm-${PORT}`))) { console.error('[env] qm-env 互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2); }
  try {
    if (ENV_TTL > 0 && fs.existsSync(f)) {
      try {
        const old = JSON.parse(fs.readFileSync(f, 'utf8'));
        const age = Date.now() - Date.parse(old.updatedAt);
        if (old.projectId && old.appId && old.accountId && String(old.miniProgram) === String(wantApp) && age >= 0 && age < ENV_TTL) {
          console.error(`[env] 排队后双检命中 TTL 复用（${Math.round(age / 1000)}s）→ 跳过 qm-env`);
          return old;
        }
      } catch {}
    }
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./qm-env.mjs', import.meta.url))], { stdio: 'inherit', env: process.env, timeout: 180000 });
    if (r.status !== 0) { console.error('qm-env 退出码', r.status, '停下问用户'); process.exit(r.status || 2); }
    const env = JSON.parse(fs.readFileSync(f));
    if (!env.appId) { console.error('qm-env 无 appId'); process.exit(2); }
    return env;
  } finally { releasePageLock(`qm-${PORT}`); }
}

async function createLink(env, bookId) {
  await apiChaptersOpts(bookId);
  const existing = await qmPromoMine(env);
  if (existing.err) throw new Error('七猫建链前推广列表查询失败');
  const latest = existing.rows[0];
  if (latest && l1ShouldReuse(latest.create_time)) {
    console.error('[12h窗] 复用已核验的推广链接 ' + latest.promotion_id);
    return;
  }
  await apiCreate(bookId);
}

// ── 主流程 ──
// ── 2026-10-29 renderer 卡死自愈（batch-20261029-1525-c RCA 根治；实锤=常驻口 /json/version 活、页面 CDP 无响应，C 七猫 9310 一次卡死 17 本连灭）──
//   开跑前探针 ×2 → 仍死即本机杀实例 + ensure-port 重拉（登录态在持久 profile 不丢；此刻尚无任何写入=安全重启点）。
//   远端哑代理模式（CHROME_AGENT 已设）不自动重启（hardRestartPort 返回 ok:false）→ 保持 exit 2 呈报旧行为。
let rendererHealth = await probeRendererEx(PORT, { match: 'qimao' });
if (!rendererHealth.ok) rendererHealth = await probeRendererEx(PORT, { match: 'qimao' });
if (!rendererHealth.ok && rendererHealth.reason === 'no-target') {
  console.error(`[heal] ${PORT} no-target：无可探测页面，保留测试登录会话，不重启 → exit 2`);
  process.exit(2);
}
if (!rendererHealth.ok) {
  if (QM_VERIFIED) { console.error('verified-qm-session-unavailable：禁止重启或回落生产会话'); process.exit(2); }
  console.error(`[heal] ${PORT} renderer 卡死（/json/version 活、页面 CDP 无响应）→ 重启实例`);
  const hr = await hardRestartPort(PORT);
  if (!hr.ok) { console.error(`[heal] 实例自愈失败: ${hr.msg} → exit 2`); process.exit(2); }
  console.error(`[heal] 实例已自愈: ${hr.msg}`);
}
console.error('[stage] login');
await connect(PORT);
if (QM_VERIFIED) await readQmIdentity({ ws, send, ev }, { expectedId: QM_EXPECTED_ANCHOR });
const env = await ensureEnv();
ENVX = env;
// 2026-11-09 多路并行·鉴权懒初始化：材料缓存新鲜 → 免 apiInit（其必导航页面抓鉴权=并行互踩点），
//   登录判定由首个查询事实承担（qmNodeCall 非 200 → 回落页内通道时 ensureAuth 补跑 apiInit，零回归）。
if (API_MODE) {
  liveMaterials = QM_VERIFIED ? null : qmLoadMats();
  if (!liveMaterials) await apiInit(env);
  if (!liveMaterials) throw new Error('七猫登录材料与当前小程序范围不符');
}

// 2026-10-21 只读枚举档（作者授权「给跑手加只读枚举档」）：QM_LIST_TPL=1 → 把「充值配置 / 回传规则」候选表
//   原样打出后 exit 0。不搜书不改价不建链零写入；走本跑手自带的页内签名通道（外部探针裸 fetch 会 401）。
//   用法：ACCOUNT=B QM_LIST_TPL=1 node runner/qm-run1.mjs
if (API_MODE && process.env.QM_LIST_TPL === '1') {
  const _od = x => (x && x.data && x.data.data) || (x && x.data) || [];
  const _nrm = a => (Array.isArray(a) ? a : []).map(o => ({ 名: o.label, ID: o.value }));
  const _tpl = await apiGet('/api/charge-configure/panel-group/select-data');
  const _pb = await apiGet('/api/postback/rule/select-data', '&media_id=1&tencent_adq_postback_mode=0');
  const _who = process.env.ACCOUNT || 'A';
  // 2026-10-21 档位落值自检：双维默认（isB×isT1）解析结果直接打出——枚举档零写入即验到分支
  console.error(`[档位解析] 账号=${_who} TIER=${process.env.TIER || '(缺省一类)'} → 回传「${POSTBACK}」 充值(标号1)「${tplUsed(1)}」 (标号2)「${tplUsed(2)}」 价格 ${PRICE} 小程序 ${miniappOf('七猫') || '-'}`);
  console.error(`\n=== [枚举档] 充值配置（账号=${_who}）===`);
  console.log(JSON.stringify(_nrm(_od(_tpl)), null, 1));
  console.error(`\n=== [枚举档] 回传规则（账号=${_who}）===`);
  console.log(JSON.stringify(_nrm(_od(_pb)), null, 1));
  // 2026-11-16 作者令「回传和充值必须在指定的账号中探针」：身份段（fresh user-info，零写入；失败 exit 3 呈报禁猜）
  const _me = await apiGet('/api/account/user-info');
  if (_me.code !== 200 || !_me.data || !_me.data.account_id) { console.error('[WHOAMI] user-info 无 account_id（登录态失效或响应异常）原文: ' + JSON.stringify(_me).slice(0, 200)); process.exit(3); }
  console.log(JSON.stringify({ 登录身份: { 账号: String(_me.data.account_id), 名: String(_me.data.account_name || '') } }));
  // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
  process.stdout.write('', () => process.exit(0));
}
// 2026-11-16 账号优先探针：QM_WHOAMI=1 身份单读档（零写入）——七猫小程序候选探针（qm-env 纯 UI 无 API 通道）前置核验用
if (API_MODE && process.env.QM_WHOAMI === '1') {
  const me = await apiGet('/api/account/user-info');
  if (me.code !== 200 || !me.data || !me.data.account_id) { console.error('[WHOAMI] user-info 无 account_id（登录态失效或响应异常）原文: ' + JSON.stringify(me).slice(0, 200)); process.exit(3); }
  console.log(JSON.stringify({ 登录身份: { 账号: String(me.data.account_id), 名: String(me.data.account_name || '') } }));
  process.stdout.write('', () => process.exit(0));
}
console.error('[stage] search');
const apiBook = await apiSearchBook();
const bookId = apiBook.book_id;
console.error('[stage] prep');
if (!NO_SUBMIT) await apiModifyPrice(apiBook);
console.error('[stage] create');
await createLink(env, bookId);
console.error('[stage] verify');
const hit = await apiFindLink(env, bookId);
if (!hit) { console.error('推广列表回查不到新链，停下问用户'); process.exit(2); }
// ── 服务端回读硬校验（2026-10-17 A/B 分档）：列表行是平台库里的真值，比弹窗回读更硬 ──
// （弹窗回读只证明「我方点对了」，列表回查证明「平台真存成了」；2026-11-02 起 A=ROI+标号两档抖大A/B-wzl、B=ROI+中短小额X（真源抖小-xzl），C 恒卡50%+小额）
const rowText = hit.join(' | ');
if (!rowText.includes(POSTBACK)) { console.error(`列表回查行回传规则不符：期望「${POSTBACK}」但行内未含 → ${rowText.slice(0, 220)}`); process.exit(4); }
if (!rowText.includes(TPL_USED)) { console.error(`列表回查行充值模板不符：期望「${TPL_USED}」但行内未含 → ${rowText.slice(0, 220)}`); process.exit(4); }
console.error(`  列表回查硬校验通过：回传=「${POSTBACK}」充值模板=「${TPL_USED}」`);
const linkId = hit.find(c => /^\d{15,}$/.test(c));
const linkName = hit.find(c => c.startsWith(NAME)) || hit.find(c => c.includes(BOOK.slice(0, 4)));
if (!linkId) { console.error('行内未取到推广链接ID:', hit.join(' | ').slice(0, 200)); process.exit(2); }
// 2026-11-05 提速：promotion_url → 契约「推广链接」（提取口径=qm-link.mjs 的 pages/\S+ 逐字同）；取不到=不带该键，panel 照旧补跑 qm-link
const _pu = (String(PROMOTE_URL).match(/pages\/\S+/) || [''])[0];
if (!_pu) throw new Error('七猫推广列表缺推广路径，请核对已有链接');
const out = { 书名: BOOK, 书籍ID: bookId, 价格: PRICE, 总章节: TOTAL, 首个付费章: FIRST_PAID, 差值: DIFF, 标号: MARK, 推广链接ID: linkId, 推广链接名称: linkName, 回传规则: POSTBACK, 充值模板: TPL_USED, ...((isB() || isC()) ? { 回传规则ID: isB() ? (isT1() ? B1_POSTBACK_ID : B_POSTBACK_ID) : C_POSTBACK_ID, 充值配置ID: isB() ? (isT1() ? B1_PANEL_ID : B_PANEL_ID) : C_PANEL_ID } : {}), 命名码: `【T${holder()}-B${ncBook(BOOK)}-P七猫-PF中短-E${edan()}-FG${linkId}】`, ...(_pu ? { 推广链接: _pu } : {}), 行: hit };
if (_pu) console.error(`[提速] 推广链接直取自 promotion_url（免 qm-link 二次进程+浏览器导航）：${_pu}`);
else console.error('[提速] 未取到 promotion_url（DOM 回查降级路或字段缺失）→ 契约不带「推广链接」，panel 照旧补跑 qm-link');
fs.writeFileSync(new URL(`./tmp/qm-handoff-${BOOK}${process.env.L1_CHAIN === 'nb' ? '-nb' : ''}${chanSfx()}.json`, import.meta.url), JSON.stringify(out, null, 1)); // 2026-11-03 链分键：nb=-nb 后缀；2026-11-13 cid-2 分键：-c2（与 qm-link 读端同键）
console.log(JSON.stringify(out, null, 1));
console.error('✅ 一阶段完成 → handoff 产物已写');
// 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
process.stdout.write('', () => process.exit(0));
