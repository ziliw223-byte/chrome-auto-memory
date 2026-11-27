#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// 番茄（常读内容分销 changdupingtai.com）一阶段·**自建推广链接**跑手（真写）
// 作者令 2026-10-26「番茄一阶段改自建推广链接…开始执行」（P0 契约见 memories/番茄平台.md 2026-10-26 节）
// 路径：登录→选小程序渠道→推广中心→小说列表→搜书名→操作→自定义收费→查看详情→获取推广链接→链名+回传+充值→确定
//       （**单章、多章都走「自定义收费」写价**，见下 2026-11-10 二改 / 三改）
// 规则（作者 2026-10-26 定）：
//   · 搜书按平台返回序取**第一本精确同名**书 → 拿 book_id + 章节数
//   · 2026-11-10 作者令「单章优先，不走 CSV 命中的书」：同名候选**单章(1章·整本价)优先取第一本**，
//     判定=列表行章数=1（「直接复制」徽标不单独判）；FQ_BOOK_ID 钉选候选恒排最前不参与排序（作者显式指定最高优先）
//   · **2026-11-10 作者令（同日二改，作者问答拍板）「无单章直接查看详情-第一章生成推广链接」**：
//       ① 取候选**不再被付费节点表拦**——精确同名的多章书一律收为候选（不再「表里没有→跳过→全查不到 exit 5」）；
//       ② `runner/assets/番茄-付费节点.csv` **退出 L1**（本跑手不再读表、`FQ_PAYNODE_CSV` 失效；文件仅留档）
//   · **2026-11-10 作者令（同日三改，作者问答拍板）「千字价格 抖小-2 抖超超小-1 起始收费硬编码6」**
//     ——**推翻二改的「多章跳过自定义收费」，多章恢复真写价**：
//       ① 章数>1 照旧点行进抽屉、set_price 照发，再进第 5) 段建链；
//       ② 千字价格按 E 段分档（`KW_MULTI`）：**抖大=2 / 抖小=2 / 抖超超小(NB)=1**，硬编码不走 `l1Chain`/C 档 `KW_PRICE`；
//       ③ 起始收费章节 **硬编码 6**（`NODE_MULTI`）；**该书章数<6 → 降为表单下限第 2 章**（日志告警不停、不 exit 8）
//   · 章数=1 → 自定义收费「整本价格」：**A=19.9 / B=6.9**（阅读百分比保持现值不动）
//   · 章数>1 → 千字价格 `KW_MULTI` + 起始收费章节 `NODE_MULTI`；handoff `收费={模式:'章节',…}`
// 用法: node runner/fq-create1.mjs "书名"
// ENV:
//   FQ_PORT=9234/9274  FQ_APP_NAME=（缺省 恒 跃雾小说——2026-11-02 作者令 A/B 全换同号 yifen6149）
//   FQ_LINK_NAME=      链名覆盖（缺省 <E段>-<主体>-<书名>：A=抖小-汪自立-书名 / B=抖小-向子龙-书名〔2026-11-02 渠道名前缀改版〕）
//   FQ_CB_NAME=roi     回传规则名（2026-11-02 作者令：roi id 1877085924802648，std/nb 同值）
//   ⚠️ ACCOUNT=C：C 档五值真源=account.mjs FQ_C（2026-10-29 作者给定回填：应用=乔宜书屋/回传=50/充值=微小；整本价·千字价仍待作者）——
//     非空值自动注入 env（env 显式给定仍最高优先），任一仍空即 exit 4 停问（下方守卫不动，禁回落 A 档）
//   FQ_RC_NAME=        充值模板名（2026-11-02 晚作者令「A侧常规改成这个」：A std 按标号两档 抖大A-wzl 1642025 / 抖大B-wzl 1642026，
//                      番茄标号恒 2 → 实际命中 抖大B-wzl；B std 与 A/B NB 仍 抖小-xzl id 122307）
//   FQ_BOOK_ID=       作者指定书籍ID直选（2026-11-03 作者给定 7691226288278735934）：搜索首查询用该ID、候选行按ID精确命中
//                     （不再要求书名精确同名），命中即收即停（不凑副本）；ID 查不到自动回退书名轮换照旧走查
//   ~~FQ_PAYNODE_CSV=~~ **已失效**（2026-11-10 作者令：付费节点表退出 L1 取候选与定价 → 本跑手不再读表）
//   FQ_DRY=1           零写入档：set_price / promotion/create 两写接口被钩子拦截并回伪造成功（试点前自检用）
//   FQ_GENDER=女频 FQ_FIRST_PAID=1 FQ_MARK=2   固定口径（沿 fq-api）
//   FQ_COND_WAIT=0     条件等待逃生位：全部条件等待回退为原固定 sleep（缺省=2026-11-05 提速档）
// 退出码: 0 成功 / 2 连接·页面·写入异常 / 3 未登录 / 4 表单候选未命中（回传/充值模板等）停问 /
//         5 无精确同名候选 / 6 应用清单无目标应用 /
//         7 防重复：同书 30min 内已跑过 / ~~8 付费节点章节越界~~（2026-11-10 CSV 退出 L1 后不再产生）
// stdout: 单行中文契约 JSON（进度日志全 stderr，禁混）
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto'; // 2026-11-05 RCA 第2轮 S1d：跨轮 id 集合 md5 摘要（C 假设取证，只记不判）
import { fileURLToPath } from 'node:url';
import { ncBook } from './nc.mjs';
import { holder, edan, portOf, acc, isB, miniappOf, assertDNotRunning, FQ_C, chanName, linkNameEdan } from './account.mjs';
import { l1Callback, l1Recharge, l1Chain, l1Deploy } from './l1-params.mjs'; // 2026-11-02 三参数真源（小程序经 account.miniappOf 已覆盖）；l1Chain=2026-11-09 客户机按链定价；l1Deploy=2026-11-13 deploy 整本价/千字价
// 2026-11-13 C·常规 cid-2 双档（spec §3 #1b/#4/#5）：单源=account.chanSfx()（C + 非nb + L1_ACC_SET=cid-2）
//   ① _cInj CB/RC 改取 std2（防 env 遮蔽）② 链名尾标 -c2 ③ handoff 加 c2 分键
const CID2 = chanSfx() === '-c2';
import { customerMode } from './account-params.mjs'; // 2026-11-09 客户机按链定价（作者拍板「小改跑手按链取值」）：缺值停问禁回落作者值
import { L1_DUP_WIN_MS } from './l1dup.mjs'; // 2026-11-02 作者令·L1 30min 统一防重窗
import { readRunContext, handoffIdentity, handoffIdentityMatches } from './acc-set-context.mjs';
import { hardRestartPort, diagCdp } from './cdp-heal.mjs'; // 2026-11-09 搜书段 renderer 死亡自愈（qm-run1/cl-run4 先例接线；徐丹妮机实证搜书长翻页途中 renderer 反复被压死）
import { bSetLoginCred } from './acc-sets.mjs'; // 2026-11-15 P2 掉登自愈（作者裁定2/6）：档账号密码两值齐 → 自动重登覆盖；缺=不接管走原 exit 3 人工路
assertDNotRunning('fq-create1');

// 2026-11-03 作者给定书籍ID直选（上轮 exit5=索引未返回该行，作者指定 book_id）：搜书段按ID收候选、命中即停
// 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名可空但必须给 FQ_BOOK_ID → 详情接口按ID反查书名
const FQ_BID = String(process.env.FQ_BOOK_ID || '').trim();
let BOOK = process.argv[2] || '';
if (!BOOK && !FQ_BID && process.env.FQ_LOGIN_ONLY !== '1') { console.error('用法: node runner/fq-create1.mjs "书名"（或书名传空 + FQ_BOOK_ID=<book_id> 按ID反查书名；或 FQ_LOGIN_ONLY=1 登录只刷档〔零业务写入〕）'); process.exit(2); }

const PORT = +(process.env.FQ_PORT || portOf(9234));
const BASE = 'https://www.changdupingtai.com';
const OPEN_U = `${BASE}/sale/monitor/center`;
// ── 2026-11-05 RCA 第2轮 S1a：deadline 式总预算（根子①：跑手内部原无总上界 → S3 实测 2626s ≫ 网关 l1Timeout=600s）──
//   缺省 FQ_BUDGET_S=540s < 600s，留 60s 出契约；超预算走 die(2)（预算耗尽≠内容库无此书，禁谎报 exit5）。
const T0 = Date.now();
const BUDGET_MS = +(process.env.FQ_BUDGET_S || 540) * 1000;
// 走查证据链变量**提前到参数解析后初始化**（原 521 行声明）——checkBudget 在 doSearch/jumpWithRetry 入口即可能读它，
//   原位声明会被入口调用早于初始化撞 TDZ（ReferenceError）。声明前移=零 TDZ 风险，用法不变。
const walkedPgs = [];
let interrupt = null;
const checkBudget = async (what) => {
  if (Date.now() - T0 <= BUDGET_MS) return;
  const used = Math.round((Date.now() - T0) / 1000);
  await die(2, `时间预算耗尽 FQ_BUDGET_S=${BUDGET_MS / 1000}s 已用=${used}s 已扫页=[${walkedPgs.join(',')}] 中断=${interrupt ? `第${interrupt}页` : '否'} 发生于${what} → 停问作者`);
};
// 2026-11-13 L1 配置自服务（设计 §3.2①）：deploy 注入 env——先于下方 _cInj、仅 env 未显式给定：
//   效果 env(deploy 注入) > l1Chain > 内置：deploy 盖过 FQ_C 缺省（C 机页面改价才生效）、不盖调用方显式 env；
//   C 五值守卫因 env 已填 → deploy 有值=显式给定守卫自然通过，_need 停问只在 deploy 也缺时触发（=原行为）。
//   客户机 l1Deploy 恒 undefined → 不注入 = 原链逐字节零变化。
const _poolPriceNode = l1Chain('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {};
const _depT = l1Deploy('fq.totalPrice.' + acc());
const _depK = l1Deploy('fq.kwPrice.' + edan('番茄'));
if (_depT && !_poolPriceNode.totalPrice && !process.env.FQ_TOTAL_PRICE) process.env.FQ_TOTAL_PRICE = String(_depT);
if (_depK && !_poolPriceNode.kwPrice && !process.env.FQ_KW_PRICE) process.env.FQ_KW_PRICE = String(_depK);
if (_poolPriceNode.totalPrice && !process.env.FQ_TOTAL_PRICE) process.env.FQ_TOTAL_PRICE = String(_poolPriceNode.totalPrice);
if (_poolPriceNode.kwPrice && !process.env.FQ_KW_PRICE) process.env.FQ_KW_PRICE = String(_poolPriceNode.kwPrice);
// ── 2026-10-29 C 档五值回填（作者给定：投手 王伟；真源 account.mjs FQ_C，与 A/B 同一取值链）──
//    env 显式给定最高优先；FQ_C 非空值只在 env 缺位时注入 → 下方 C 守卫（原样未动）继续按 env 校验五值非空：
//    价格位现为空 → 守卫照旧 exit 4 停问（待作者给整本价/千字价后填 FQ_C.TOTAL_PRICE/KW_PRICE 即通）
//    充值模板只在常规链注入（NB 链充值=抖汐-xzl 1642529（1103NB换号）由下方 RC_NAME 链级取值接管；C 的 NB 充值未接线，L1_NB_TPL 无 C 键照旧停问）
if (acc() === 'C') {
  const _cInj = { FQ_APP_NAME: FQ_C.APP_NAME, FQ_CB_NAME: (process.env.L1_CHAIN === 'nb' ? ((l1Callback('番茄', 'C', 'nb') || {}).name || '') : CID2 ? ((l1Callback('番茄', 'C', 'std') || {}).name || '') : FQ_C.CB_NAME), FQ_RC_NAME: (process.env.L1_CHAIN === 'nb' ? ((l1Recharge('番茄', 'C', 'nb', '2') || {}).name || '') : CID2 ? ((l1Recharge('番茄', 'C', 'std', '2') || {}).name || '') : FQ_C.RC_NAME), FQ_TOTAL_PRICE: FQ_C.TOTAL_PRICE, FQ_KW_PRICE: FQ_C.KW_PRICE }; // 2026-11-09 C·NB 接线：NB 充值名取 l1-params nb 节点（抖超超小/1648638，作者 2026-11-09 给值）——原注空必触五值守卫 exit 4（design §9 番茄小改）；2026-11-11 FQ_CB_NAME 同款按链取（NB=全回传 1880847411236899 单列，原恒注 FQ_C.CB_NAME=卡50 会把 NB 错选常规规则）；**2026-11-13 cid-2**：CB/RC 改取 std2，cid-1 逐字节保持 FQ_C.*（spec §3 #1b 必改，否则 env 遮蔽 std2=错值建链不报错）
  for (const [k, v] of Object.entries(_cInj)) if (v && !process.env[k]) process.env[k] = String(v);
}
// 一类缺省档（2026-10-24 档位下线=缺省一类）→ **2026-11-02 作者令 A/B 全换**：恒 跃雾小说（原 A=渐吾 / B=椰辰读读 作废）
const APP_NAME = process.env.FQ_APP_NAME || miniappOf('番茄') || '跃雾小说'; // 2026-11-02 作者令番茄 A/B 全换 yifen6149/跃雾小说（原 A=渐吾、B=椰辰读读 作废）
const E段 = edan('番茄');                                   // A=微大 / B(一类)=微小
const OPERATOR = holder();                                  // A=汪自立 / B=向子龙
// 平台校验：推广链名称「只能输入汉字、字母、数字和中划线」（2026-10-26 实测：全角逗号直接被拒、请求不发）
const sanitizeName = s => String(s).replace(/[^\u4e00-\u9fa5a-zA-Z0-9-]/g, '');
// 2026-11-09 纯ID行档：链名/手牌键等书名派生值统一 bakeNames() 落值（书名反查后补调），此处先占位
let LINK_NAME_RAW = '', LINK_NAME = '';
const CB_NAME = process.env.FQ_CB_NAME || (l1Callback('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {}).name || 'roi'; // 2026-11-02 作者令：回传 roi id 1877085924802648（std/nb 同值；原 卡50% 作废）
// 2026-11-11 RCA（缺口②）：name 只做精确匹配时，平台侧规则改名（id 1880725513197572 全传→全回传）会静默失配 exit 4×23
//   → 同源取 id 供 findOpt 二级兜底（name 精确命中优先=现行为逐字不变；仅属性值与 id 精确相等才点选，禁假兜底）。零新参数。
const CB_ID = (l1Callback('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {}).id || '';
// 充值模板：**2026-11-02 晚 作者令「A侧常规改成这个」→ A std 按标号两档：标1=抖大A-wzl(1642025) / 标2=抖大B-wzl(1642026)**；
//   原「A/B 恒抖小-xzl 122307」对 A std 作废（B std 与 A/B NB 仍 122307）。取档跟**标号**走（与七猫 A `tplUsed(m)`/点众同口径，
//   作者 2026-11-02 裁决「按标号取」）——番茄标号固定=2 → 实际建链命中 抖大B-wzl(1642026)；FQ_MARK 可单本覆盖。
//   兜底仅在 l1-params.json 缺失/非法时生效，按账号+链+标号给同值（原恒 '抖小' 与平台实名 '抖小-xzl' 不等、精确匹配必 exit 4）。
const FQ_MARK_V = String(process.env.FQ_MARK || '2'); // 提前取：下方 MARK 同值复用（标号=番茄固定口径 2）
const RC_NAME = process.env.FQ_RC_NAME || (l1Recharge('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std', FQ_MARK_V) || {}).name
  || (process.env.L1_CHAIN === 'nb' || acc() === 'B' ? '抖小-xzl' : (FQ_MARK_V === '2' ? '抖大B-wzl' : '抖大A-wzl'));
// 2026-11-11 RCA（缺口②）同上：充值模板 id 兜底用（与 RC_NAME 同源；l1Recharge 缺节点时 id=''→兜底自动不启用，走原 exit 4）
const RC_ID = (l1Recharge('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std', FQ_MARK_V) || {}).id || '';
// 定价分档（作者令 2026-10-26：「A账号4元/章，整本价19.9」；B=6.9 / 2 元每章，见上一轮裁决）
//   章数=1 → 整本价格；章数>1 → 千字价格（作者令「千字价恒填」，不做章字数换算）
// 2026-11-09 客户机按链定价（作者拍板「小改跑手按链取值」）：l1 链节点可选 totalPrice/kwPrice（如 std=9.9/2、nb=2/1）
//   优先于账号档硬编码；作者机 l1 节点无此字段 → 原 isB() 硬编码路逐字节零变化。
//   客户模式两者皆缺 → exit 4 停问（禁静默回落作者值，FQ_C 守卫教训推广）。
const _priceNode = _poolPriceNode;
const _totalV = process.env.FQ_TOTAL_PRICE || _priceNode.totalPrice || '';
const _kwV = process.env.FQ_KW_PRICE || _priceNode.kwPrice || '';
if (customerMode() && process.env.FQ_LOGIN_ONLY !== '1' && (!_totalV || !_kwV)) { console.error(`缺参数停问：account.json l1.platforms.番茄.${acc()}.${process.env.L1_CHAIN === 'nb' ? 'nb' : 'std'} 缺 totalPrice/kwPrice（客户定价禁回落作者值）`); process.exit(4); }
const TOTAL_PRICE = _totalV || (isB() ? '6.9' : '19.9');
const KW_PRICE = _kwV || (isB() ? '2' : '4');
// ── 2026-11-10 作者令三改「千字价格 抖小-2 抖超超小-1 起始收费硬编码6」──
//   多章（章数>1）填表值改**硬编码**，不再用上面的 KW_PRICE（l1Chain/C 档 kwPrice 只留给 C 档五值守卫继续校验，填表不读它）：
//   · 千字价格按 E 段分档（edan('番茄')：A/C=抖大、B 一类=抖小、L1_CHAIN=nb=抖超超小）→ 抖大 2 / 抖小 2 / 抖超超小 1
//   · 起始收费章节恒 6；该书章数<6 → 超表单上限（2~章数）→ **降为下限第 2 章**并打告警，不停问不 exit 8（作者拍板）
const KW_MULTI = _priceNode.kwPrice || l1Deploy('fq.kwPrice.' + E段) || (E段 === '抖超超小' ? '1' : '2'); // 账户档 > deploy > 原按E段默认
const NODE_MULTI = Number(_priceNode.startChapter || 6);
const nodeFor = ch => (ch >= NODE_MULTI ? String(NODE_MULTI) : '2'); // 低于起始收费章 → 降为平台表单下限第 2 章
// ── 2026-10-29 C 档未回填守卫（batch-20261029-1525-c fq-01 实锤：ACCOUNT=C 时 isB()=false → 静默套用 A 档值——
//   整本价 19.9 已误写进平台、回传「卡50%」在 C 下拉不存在（C 候选=平台回传规则/不回传/卡33/卡66/卡40/卡50））──
// C 档五值（应用名/回传规则/充值模板/整本价/千字价）作者尚未给定 → 任一未显式覆盖即 exit 4 停问，禁猜禁回落 A 档（同 D 守卫口径）。
if (acc() === 'C' && process.env.FQ_LOGIN_ONLY !== '1') {
  const _need = [['FQ_APP_NAME', process.env.FQ_APP_NAME], ['FQ_CB_NAME', process.env.FQ_CB_NAME], ['FQ_RC_NAME', process.env.FQ_RC_NAME], ['FQ_TOTAL_PRICE', process.env.FQ_TOTAL_PRICE], ['FQ_KW_PRICE', process.env.FQ_KW_PRICE]].filter(([, v]) => !v).map(([k]) => k);
  if (_need.length) { console.error(`C 档番茄配置未回填（作者未给定，2026-10-29 守卫）：缺 ${_need.join('/')} → exit 4 停问；禁回落 A 档（曾致整本价 19.9 误写 + 回传候选未命中）`); process.exit(4); }
}
const DRY = process.env.FQ_DRY === '1';
const GENDER = process.env.FQ_GENDER || '女频';
const FIRST_PAID = String(process.env.FQ_FIRST_PAID || '1');
const MARK = FQ_MARK_V; // 与上方充值模板取档同源（2026-11-02 起充值按标号选档，二者必须一致）
const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——轮询谓词为真即立刻继续；到 cap 仍未为真按旧固定时长继续并打兜底日志。
//   逃生位 FQ_COND_WAIT=0 → 全部回退为原固定 sleep（缺省=条件等待）
const waitReady = async (fn, opt = {}) => {
  const cap = +(opt.cap || 1000), interval = +(opt.interval || 400), label = opt.label || '';
  if (process.env.FQ_COND_WAIT === '0') { await sleep(cap); return false; }
  const t0 = Date.now();
  for (;;) {
    let ok = false;
    try { ok = !!(await fn()); } catch { ok = false; }
    if (ok) return true;
    const rem = cap - (Date.now() - t0);
    if (rem <= interval) {
      if (rem > 0) await sleep(rem);
      console.error(`  [条件等待] ${label} 未就绪，按兜底 ${cap}ms 继续`);
      return false;
    }
    await sleep(interval);
  }
};

// 防重/产物按链分键（2026-10-26 修：std 与 nb 是**两条不同链接**——nb 链名前缀=抖超超小〔2026-11-05 E段改名，原抖汐/超超小作废〕、充值=抖汐-xzl〔1103 换号〕，
//   平台侧本就是两条链；原同键会让 nb 链被 std 刚写的 handoff 挡死 exit 7，实测 9 本 nb 全灭）
const CHAIN_NB = process.env.L1_CHAIN === 'nb';
const HANDOFF_IDENTITY = handoffIdentity(readRunContext());
// 2026-11-09 纯ID行档：书名派生值（链名/handoff 键）统一 bakeNames() 落值——纯ID行书名反查后由 preflight() 补调
let HF = '';
const bakeNames = () => {
  const nameEdan = linkNameEdan('番茄');
  if (sanitizeName(nameEdan) !== nameEdan) throw new Error('番茄广告名称的 E 段仅支持常用汉字、字母、数字和连字符');
  LINK_NAME_RAW = process.env.FQ_LINK_NAME || chanName(BOOK, '番茄'); // 2026-11-13 cid-2 尾标 -c2
  LINK_NAME = sanitizeName(LINK_NAME_RAW);
  const setKey = HANDOFF_IDENTITY ? `set-${HANDOFF_IDENTITY.setId}-${HANDOFF_IDENTITY.digest.slice(0, 16)}-` : '';
  HF = path.join(TMP, `fq-handoff-${acc()}-${CHAIN_NB ? 'nb-' : ''}${CID2 ? 'c2-' : ''}${setKey}${BOOK}.json`);
};

// ── 0) handoff 回放（复用既有链契约，零写入：不重跑浏览器、不建链、不改价）──────────
//    两个入口共用：① FQ_REUSE=1 显式复用档（2026-10-26 作者令「补L2，L4」，不看 30min 窗）
//                  ② 2026-11-02 作者令·L1 30min 统一防重窗：同链 handoff mtime <30min 自动回放
//    链分键：std=fq-handoff-<acc>-<书>.json ／ nb=fq-handoff-<acc>-nb-<书>.json（NB/常规互不相通）
const replayHandoff = async (why) => {
  const hf0 = HF;
  if (!fs.existsSync(hf0)) await die(5, `回放：handoff 不存在 ${hf0} → 该书本链没跑过一阶段，停问作者（禁猜禁建链）`);
  let h = null;
  try { h = JSON.parse(fs.readFileSync(hf0, 'utf8')); } catch (e) { await die(2, `回放：handoff 解析失败 ${hf0}`); }
  if (!handoffIdentityMatches(h.账户档身份 || null, HANDOFF_IDENTITY)) await die(2, '回放：handoff账户档来源不匹配，拒绝复用');
  if (String(h.书名) !== BOOK) await die(2, `回放：handoff 书名不符（${h.书名} ≠ ${BOOK}）→ 停问作者`);
  if (!h.推广ID || !String(h.推广链接 || '').startsWith('pages/')) await die(2, `回放：handoff 缺推广ID或链接非 pages/ → 停问作者`);
  const namingCode = h.命名码 || `【T${holder()}-B${ncBook(BOOK)}-P番茄-PF中短-E${edan('番茄')}-FG${h.推广ID}】`;
  console.error(`✅ 番茄一阶段【${why}】${BOOK}（零写入：链/价均用已有真值）FG=${h.推广ID} 链名=${h.链名 || '—'} 收费=${JSON.stringify(h.收费 || {})}`);
  console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: String(h.推广ID), 推广链接: String(h.推广链接), 首个付费章: String(h.首个付费章 || '1'), 标号: String(h.标号 || '2'), 男女频: String(h.男女频 || '女频') }));
  // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）。
  // 2026-11-02 二修（冒烟实锤）：原 `write('', () => exit(0))` 只是**排队**退出，回放返回后闸后续代码还会继续跑
  //   （实测打出「≥30min 放行重建」+ 付费节点表日志才被 exit 截停）→ 改 await 排空后**函数内确定性 exit**，绝不返回。
  await new Promise(res => process.stdout.write('', res));
  process.exit(0);
};
// ── 0.5) 预检段（审题日志 + FQ_REUSE 复用档 + 30min 统一防重窗）──────────────────────
//   书名已知 → 本处原位即跑（旧行为零变化）；纯ID行 → 书名反查后调用（见下方「ID 反查书名」段）
const preflight = async () => {
  bakeNames();
  if (HANDOFF_IDENTITY && !fs.existsSync(HF)) {
    const legacy = path.join(TMP, `fq-handoff-${acc()}-${CHAIN_NB ? 'nb-' : ''}${CID2 ? 'c2-' : ''}${BOOK}.json`);
    if (fs.existsSync(legacy) && Date.now() - fs.statSync(legacy).mtimeMs < L1_DUP_WIN_MS) await die(2, '旧格式handoff缺可验证来源，30min内禁止静默复用或重复建链');
  }
  console.error(`审题: 书=《${BOOK}》 端口=${PORT} 应用=${APP_NAME} 链=${process.env.L1_CHAIN === 'nb' ? 'NB(充值=抖汐-xzl)' : '常规'} 链名=${LINK_NAME} 回传=${CB_NAME} 充值=${RC_NAME} ${DRY ? '【零写入 DRY 档】' : '【真写档】'}`);
  if (LINK_NAME !== LINK_NAME_RAW) console.error(`  ⚠️ 链名已按平台规则清洗（去非法字符）: ${LINK_NAME_RAW} → ${LINK_NAME}`);
  if (process.env.FQ_REUSE === '1') await replayHandoff('复用档');
  // ── 30min 统一防重窗（2026-11-02 作者令，真源 runner/l1dup.mjs）────────────────
  //    原「<30min exit 7 阻断」废除 → <30min 自动回放契约复用；≥30min → 放行重建（旧链保留）。
  //    判据=handoff 文件 mtime（恒可解析，无保守分支；DRY 档不落 handoff 故不影响判据）。
  const hfPrev = HF;
  if (fs.existsSync(hfPrev)) {
    const ageMs = Date.now() - fs.statSync(hfPrev).mtimeMs;
    if (ageMs < L1_DUP_WIN_MS) {
      console.error(`  [30min窗] 《${BOOK}》上次 handoff 距今仅 ${(ageMs / 3600e3).toFixed(1)}h（<30min）→ 自动复用（回放契约；原 exit 7 阻断 2026-11-02 废除）`);
      await replayHandoff('30min窗内自动复用');   // 确定性 exit，不返回
    } else {
      console.error(`  [30min窗] 上次 handoff 距今 ${(ageMs / 3600e3).toFixed(1)}h ≥30min → 放行重建（旧链保留）`);
    }
  }
};
if (BOOK) await preflight();

// ── 0.5) 付费节点表：**2026-11-10 作者令已退出 L1**（多章定价改硬编码 `KW_MULTI`/`NODE_MULTI`，不再查节点/千字价）──
//    原 CSV 载入段（`runner/assets/番茄-付费节点.csv` → PAYNODE）整段移除，文件本身留档不动。

// ── 收尾 ──
let _sc = null, _tab = null, app = null; // 2026-11-09 app 提升模块级：bootTab() 可重入后契约/ID反查段仍引用
async function die(code, ...msgs) {
  for (const m of msgs) if (m) console.error(m);
  try { if (_sc) _sc.close(); } catch {}
  try { if (_tab) await fetch(`http://127.0.0.1:${PORT}/json/close/${_tab.id}`); } catch {}
  process.exit(code);
}
async function listPages() {
  try { return (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(x => x.type === 'page'); }
  catch { return null; }
}
async function openPage(url) {
  for (const method of ['PUT', 'GET']) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method }); if (r.ok) return await r.json(); } catch {}
  }
  return null;
}
async function connTo(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  const evts = [];
  let dead = false;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method) { evts.push(m); if (evts.length > 4000) evts.splice(0, 1000); }
  };
  ws.onclose = ws.onerror = () => { dead = true; for (const [, r] of pend) r({ error: 'ws断连' }); pend.clear(); };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws连不上')); });
  const c = {
    ws, evts,
    send: (m, p = {}) => new Promise(r => {
      if (dead) return r({ error: 'ws断连' });
      const i = ++id; pend.set(i, r);
      // 2026-11-05 RCA 第2轮 S1c：硬编码 60000ms → 可配（缺省 10000ms）——根子②单次最坏 122.5s（60+2.5+60）实盘 waited=122503ms 实证
      //   → 压到最坏 22.5s（10+2.5+10）。只改这一处常量；cdp-heal.mjs 本轮不接入（规划已论证取舍）。
      setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ error: "CDP超时" }); } }, +(process.env.FQ_EVAL_TO_MS || 10000));
      ws.send(JSON.stringify({ id: i, method: m, params: p }));
    }),
    close: () => { try { ws.close(); } catch {} },
  };
  c.evalJS = async (e, retry = true) => {
    const r = await c.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    // 2026-11-05 RCA 第2轮 S1c：CDP 超时打点（stderr；带 to= 与表达式前 40 字）——配合 FQ_EVAL_TO_MS 快失败取证
    if (r && r.error === 'CDP超时') console.error(`  [CDP超时] to=${+(process.env.FQ_EVAL_TO_MS || 10000)}ms 第${retry ? '1' : '2'}次 expr=${String(e).slice(0, 40)}`);
    if (r && r.error === 'CDP超时' && retry) { await sleep(2500); return c.evalJS(e, false); }
    if (!r || r.error) return { __err: String(r && r.error || 'evaluate失败') };
    if (r.result && r.result.exceptionDetails) return { __err: String(r.result.exceptionDetails.text || '').slice(0, 200) };
    return r.result?.result?.value;
  };
  // 事件驱动等待：Network.responseReceived 命中正则 → 取响应体（免轮询）
  // 页面可能同一次导航发两次同接口（挂载一次+参数应用一次）→ 取静默 1.2s 后的最后一条
  c.netWait = async (re, timeoutMs = 30000) => {
    const t0 = Date.now();
    let last = null, lastAt = 0;
    while (Date.now() - t0 < timeoutMs) {
      const hits = c.evts.filter(e => e.method === 'Network.responseReceived' && re.test(String(e.params?.response?.url || '')));
      if (hits.length) {
        const newest = hits[hits.length - 1];
        if (!last || newest.params.requestId !== last.params.requestId) { last = newest; lastAt = Date.now(); }
        if (last && Date.now() - lastAt > 1200) break;
      }
      await sleep(400);
    }
    if (!last) return null;
    const body = await c.send('Network.getResponseBody', { requestId: last.params.requestId });
    return { url: last.params.response.url, status: last.params.response.status, body: String(body?.result?.body || '') };
  };
  c.netDrain = re => { // 清掉旧命中，避免下次 netWait 拿到陈旧事件
    for (let i = c.evts.length - 1; i >= 0; i--) {
      const e = c.evts[i];
      if (e.method === 'Network.responseReceived' && re.test(String(e.params?.response?.url || ''))) c.evts.splice(i, 1);
    }
  };
  return c;
}
const realClick = async (x, y, cc = 1) => {
  await _sc.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await _sc.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: cc });
  await _sc.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: cc });
};
const typeInto = async (pt, val) => {
  await realClick(pt.x, pt.y, 3); await sleep(250);
  await _sc.send('Input.insertText', { text: String(val) }); await sleep(250);
  await _sc.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 9, key: 'Tab' });
  await _sc.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 9, key: 'Tab' });
  await sleep(250);
};
// 2026-10-27 二修：键盘全选+键入（配合前置 JS focus，零坐标依赖；Ctrl=modifiers 2）
const typeIntoFocused = async val => {
  await _sc.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
  await _sc.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
  await _sc.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
  await sleep(150);
  await _sc.send('Input.insertText', { text: String(val) }); await sleep(250);
  await _sc.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 9, key: 'Tab' });
  await _sc.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 9, key: 'Tab' });
  await sleep(250);
};

// 2026-11-08 价字段五件套（作者授权修）：JS 聚焦 + Ctrl/A 全选键入 + 原生 setter 受控值同步 + label 回读硬校验 ≤3 次
//   病灶实证（FQ_DRY）：旧 typeInto（无选中/无校验）键入落空 → 抽屉价留平台默认 19.90、set_price payload total_price=1990
//   （注入值 2 未吃进；链名字段 10-27 已二修、价字段当时漏修）→ 三个键入位（整本价格/千字价格/起始收费章节）统一走本函数
const normNum = v => String(v).trim().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const typeFieldByLabel = async (labelRe, val, fieldName) => {
  for (let a = 1; a <= 3; a++) {
    const focusRes = await _sc.evalJS(`(() => {
      const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const dr = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis).find(x => !x.className.includes('footer') && !x.className.includes('header'));
      if (!dr) return 'no-drawer';
      const fi = [...dr.querySelectorAll('[class*="form-item"]')].find(f => {
        const l = f.querySelector('label,[class*="form-item-label"]');
        return l && new RegExp(${JSON.stringify(labelRe)}).test((l.innerText||'').trim());
      });
      const inp = fi && fi.querySelector('input[type="text"],input:not([type])');
      if (!inp) return 'no-input';
      inp.focus();
      return document.activeElement === inp ? 'focused' : 'focus-failed';
    })()`);
    if (focusRes !== 'focused') { console.error(`  ${fieldName} 聚焦失败（${typeof focusRes === 'string' ? focusRes : JSON.stringify(focusRes)}）→ 重试`); continue; }
    await typeIntoFocused(String(val));
    // 受控值强制同步（原生 setter + input/change 冒泡，同链名二修口径）
    const syncRes = await _sc.evalJS(`(() => {
      const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const dr = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis).find(x => !x.className.includes('footer') && !x.className.includes('header'));
      const fi = dr && [...dr.querySelectorAll('[class*="form-item"]')].find(f => {
        const l = f.querySelector('label,[class*="form-item-label"]');
        return l && new RegExp(${JSON.stringify(labelRe)}).test((l.innerText||'').trim());
      });
      const inp = fi && fi.querySelector('input[type="text"],input:not([type])');
      if (!inp) return 'no-input';
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      if (set) set.call(inp, ${JSON.stringify(String(val))});
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return inp.value;
    })()`);
    console.error(`  ${fieldName} 键入核对(第${a}次): 受控同步后=${JSON.stringify(syncRes)}`);
    if (normNum(syncRes) === normNum(val)) return true;
  }
  return false;
};

console.error('[stage] start');
// ── 1) 小号标签自持（不依赖作者主标签——主标签卡死会拖垮跑手）──
// 2026-11-09 抽成 bootTab()（可重入）：搜书段 renderer 死亡自愈（cdp-heal 接线）时重建标签/注入/登录守卫/应用上下文——
//   自愈点在搜书轮循环跳页失败缝（零写入区，合 cdp-heal「只准开跑前/无半程写入处调用」边界纪律），真写段（set_price/create）不在自愈范围
const bootTab = async () => {
_tab = await openPage('about:blank');
if (!_tab) await die(2, '小号标签开不出来 → 停问作者');
_sc = await connTo(_tab);
await _sc.send('Page.enable');
await _sc.send('Network.enable');

await _sc.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    window.__FQCAP = window.__FQCAP || [];
    window.__FQBLOCK = ${DRY ? `['book/set_price', 'promotion/create', 'promotion/aweme_native/create']` : `[]`};
    const isBlocked = u => window.__FQBLOCK.some(b => String(u).indexOf(b) >= 0);
    const fakeOK = JSON.stringify({ code: 0, message: 'dry-blocked' });
    try {
      const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (m, u) { this.__fqU = u; this.__fqM = m; return XO.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function () {
        let rb = ''; try { rb = (arguments[0] instanceof FormData) ? '[FormData]' : String(arguments[0] || ''); } catch (e) {}
        if (isBlocked(this.__fqU)) {
          window.__FQCAP.push({ u: this.__fqU, m: this.__fqM, req: rb, blocked: true, st: 0, body: fakeOK });
          const self = this;
          setTimeout(() => {
            try {
              Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
              Object.defineProperty(self, 'status', { value: 200, configurable: true });
              Object.defineProperty(self, 'responseText', { value: fakeOK, configurable: true });
              Object.defineProperty(self, 'response', { value: fakeOK, configurable: true });
            } catch (e) {}
            try { if (typeof self.onreadystatechange === 'function') self.onreadystatechange(new Event('readystatechange')); } catch (e) {}
            self.dispatchEvent(new Event('readystatechange'));
            self.dispatchEvent(new ProgressEvent('load'));
            self.dispatchEvent(new ProgressEvent('loadend'));
          }, 50);
          return;
        }
        this.addEventListener('load', () => { try { window.__FQCAP.push({ u: this.__fqU, m: this.__fqM, req: rb, st: this.status, body: (this.responseText || '').slice(0, 300000) }); } catch (e) {} });
        return XS.apply(this, arguments);
      };
      const OF = window.fetch;
      window.fetch = async function () {
        const u = String(arguments[0]);
        let rb = ''; try { const a1 = arguments[1]; rb = a1 && a1.body ? (typeof a1.body === 'string' ? a1.body : '[非字符串]') : ''; } catch (e) {}
        if (isBlocked(u)) {
          window.__FQCAP.push({ u, m: (arguments[1] && arguments[1].method) || 'POST', req: rb, blocked: true, st: 0, body: fakeOK });
          return new Response(fakeOK, { status: 200, headers: { 'content-type': 'application/json' } });
        }
        const resp = await OF.apply(this, arguments);
        try { const cu = resp.clone(); const tx = await cu.text(); window.__FQCAP.push({ u, m: (arguments[1] && arguments[1].method) || 'GET', req: rb, st: resp.status, body: tx.slice(0, 300000) }); } catch (e) {}
        return resp;
      };
    } catch (e) {}
  })();`,
});
console.error('[stage] login');
await _sc.send('Page.navigate', { url: `${BASE}/sale/monitor/center` });
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=监测页已落定（pathname 非空非根 + readyState complete + 正文有内容，与下方登录守卫读 pathname 的判据同源）
await waitReady(async () => (await _sc.evalJS(`(() => { const p = location.pathname || ''; return (p && p !== '/' && document.readyState === 'complete' && document.body && (document.body.innerText || '').trim()) ? 'ok' : ''; })()`)) === 'ok', { cap: 4500, label: '监测页导航/登录守卫落定' });
// ── 2026-11-15 P2 掉登自愈（作者裁定2=要 P2、6=档值覆盖 config；番茄无 config 登录凭据 → 档凭据是唯一源）──
//   守卫弹回 /login → 档 account+password **两值齐**才自动重登一次；无档凭据/表单缺失/键入被洗/按钮不可点/仍停登录页
//   → return false（调用方维持原 exit 3 人工路 = 无档凭据时零行为变化）。值不回显不落日志（只记「用了档凭据」）。
//   表单形状与输入通道=runner/tmp/fq-login-fill.mjs（2026-10-16 实测：邮箱框 + type=password + 协议「我已阅读并同意」；
//   **React 重渲染会洗掉 JS setter → 必须真鼠标点击 + Input.insertText 可信输入**——本函数全走 realClick/typeInto）。
const fqHealLogin = async () => {
  const C = bSetLoginCred('番茄');
  if (!C) return false;
  console.error('[login-heal] 登录态失效 → 档凭据自动重登（L1_ACC_SET，值不回显）');
  // ── 2026-11-16 四轮零写入探修正（runner/tmp/fq-login-where{1..4} 实证）──
  //   真入口=/page/home 点「登录 / 注册」开弹窗（请输入邮箱+密码；登录按钮空表单 disabled）；
  //   /sale/login 被弹去 /page/home?show=true、/login 是空路由——旧「直接找邮箱框 + 等离开 /login」两假设全错（判活恒假）。
  const visPwd = async () => !!(await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; return [...document.querySelectorAll('input')].some(i => vis(i) && i.type === 'password'); })()`));
  if (!(await visPwd())) {
    const p = String(await _sc.evalJS(`location.pathname`) || '');
    if (!p.startsWith('/page/home')) { await _sc.send('Page.navigate', { url: `${BASE}/page/home?show=true` }); await sleep(4500); }
    const hit = await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const el = [...document.querySelectorAll('span,div,a,button')].filter(e => vis(e) && (e.textContent || '').trim() === '登录 / 注册').pop(); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    if (!hit || hit.__err || !hit.x) { console.error('[login-heal] 「登录 / 注册」入口未找到 → 不接管'); return false; }
    await realClick(hit.x, hit.y); await sleep(3000);
    if (!(await visPwd())) { console.error('[login-heal] 登录弹窗未出现 → 不接管'); return false; }
  }
  const pos = await _sc.evalJS(`(() => {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const mail = [...document.querySelectorAll('input')].find(i => vis(i) && (String(i.placeholder || '').includes('邮箱') || String(i.placeholder || '').includes('账号') || String(i.placeholder || '').includes('手机号')));
    const pw = [...document.querySelectorAll('input')].find(i => vis(i) && i.type === 'password');
    if (!mail || !pw) return null;
    const r1 = mail.getBoundingClientRect(), r2 = pw.getBoundingClientRect();
    return { mx: Math.round(r1.x + r1.width / 2), my: Math.round(r1.y + r1.height / 2), px: Math.round(r2.x + r2.width / 2), py: Math.round(r2.y + r2.height / 2) };
  })()`);
  if (!pos || pos.__err) { console.error('[login-heal] 邮箱/密码框未找到 → 不接管'); return false; }
  await typeInto({ x: pos.mx, y: pos.my }, C.account);   // 可信输入：三击选中+insertText（React setter 会被洗，fq-login-fill 同通道）
  await typeInto({ x: pos.px, y: pos.py }, C.password);
  const vals = await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const mail = [...document.querySelectorAll('input')].find(i => vis(i) && String(i.placeholder || '').includes('邮箱')); const pw = [...document.querySelectorAll('input')].find(i => vis(i) && i.type === 'password'); return { u: mail ? String(mail.value || '').length : -1, p: pw ? String(pw.value || '').length : -1 }; })()`);
  if (!vals || vals.__err || !(vals.u > 0) || !(vals.p > 0)) { console.error('[login-heal] 键入被页面洗掉（值回读为空）→ 不接管'); return false; }
  const agree = await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const t = [...document.querySelectorAll('span,div,label,p')].filter(e => vis(e) && (e.textContent || '').includes('我已阅读并同意')); if (!t.length) return null; const e = t[t.length - 1]; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2) }; })()`);
  if (agree && !agree.__err && agree.x) { await realClick(agree.x, agree.y); await sleep(500); }
  let btn = null; // 登录按钮：空表单 disabled → 填后轮询等可点（协议可能也是门）
  for (let a = 0; a < 8 && !btn; a++) {
    btn = await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const bs = [...document.querySelectorAll('button')].filter(b => { const t = String(b.textContent || '').trim(); return t === '登录' && vis(b); }); if (!bs.length) return null; const b = bs[bs.length - 1]; if (b.disabled) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    if (!btn) await sleep(1000);
  }
  if (!btn || btn.__err) { console.error('[login-heal] 登录按钮不可点（协议没勾上？）→ 不接管'); return false; }
  await realClick(btn.x, btn.y);
  for (let i = 0; i < 15; i++) { await sleep(1000); if (!(await visPwd())) { console.error('[login-heal] 自动重登成功（弹窗已关）'); return true; } } // 判活=密码框消失（弹窗关），不是离开 /login（该路由从不出现）
  const err = await _sc.evalJS(`(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; const t = [...document.querySelectorAll('span,div,p')].filter(e => vis(e) && /(错误|失败|不存在|频繁|风险|验证码)/.test((e.textContent || '').trim()) && (e.textContent || '').trim().length < 60); return t.length ? (t[t.length - 1].textContent || '').trim() : ''; })()`);
  console.error('[login-heal] 自动重登后弹窗仍开 → 不接管' + (err ? `（页面提示：${err}）` : ''));
  return false;
};
// 登录判据（双判）：①守卫是否弹回 /login ②应用清单 4001
{
  const q = await _sc.evalJS(`({ path: location.pathname })`);
  if (q && !q.__err && /\/login/i.test(q.path || '')) {
    for (let i = 0; i < 15; i++) {
      await sleep(700);
      const q2 = await _sc.evalJS(`({ path: location.pathname })`);
      if (!q2 || q2.__err || !/\/login/i.test(q2.path || '')) break;
    }
    const q3 = await _sc.evalJS(`({ path: location.pathname })`);
    // 2026-11-15 P2（作者裁定2）：档凭据齐 → fqHealLogin 自动重登一次；失败/无档凭据 → 原 exit 3 人工路零变化
    if (q3 && !q3.__err && /\/login/i.test(q3.path || '') && !(await fqHealLogin())) await die(3, `登录态失效（守卫弹回 ${q3.path}）→ 需人工登录（临时有头救援）后重跑`);
  }
}
// 2026-11-09 空清单一次重取（徐丹妮机实测：新标签/实例刚重拉时该接口瞬时空包「共 0 个」，非 4001=非登录问题）→ 重取仍空才认
// 2026-11-16 P2 修正（四轮零写入探实证：真弹回落点=/page/home?show=true、旧「/login 守卫」站点改版后**永不触发**）：
//   4001/User not login = 服务端权威未登录信号 → 档凭据齐先自动重登一次（fqHealLogin 弹窗流）→ 回环重取清单；
//   无档凭据 / 重登失败 / 重登后仍 4001 → **原 exit 3 人工路零变化**（fqHealed 防二次接管）。
let pkTxt = '', pkj = null; let fqHealed = false; const apps = [];
for (let att = 1; att <= 2; att++) {
  apps.length = 0;
  pkTxt = await _sc.evalJS(`(async () => { try { const r = await fetch('/novelsale/distributor/get_available_packages/v2/', { credentials: 'include' }); return await r.text(); } catch (e) { return 'ERR ' + e.message; } })()`);
  try {
    pkj = JSON.parse(String(pkTxt));
    for (const arr of Object.values(pkj.available_packages || {})) for (const a of arr || []) apps.push(a);
  } catch (e) { await die(2, `应用清单解析失败: ${String(pkTxt).slice(0, 160)}`); }
  if (pkj && (+pkj.code === 4001 || /User not login/i.test(String(pkj.message || '')))) {
    if (fqHealed || !(await fqHealLogin())) await die(3, `登录态失效：应用清单返回 ${pkj.code} ${pkj.message}`);
    fqHealed = true;
    console.error('  自动重登成功 → 重取应用清单');
    continue;
  }
  if (apps.length || att === 2) break;
  console.error(`  应用清单空包（第 ${att} 次）→ 1.5s 后重取`);
  await sleep(1500);
}
// 兜底：循环耗尽后仍 4001（如最后一轮重登后复取仍拒）→ 原 exit 3 人工路
if (pkj && (+pkj.code === 4001 || /User not login/i.test(String(pkj.message || '')))) await die(3, `登录态失效：应用清单返回 ${pkj.code} ${pkj.message}`);
const acands = apps.filter(a => a.app_name === APP_NAME &&
  (!process.env.FQ_APP_TYPE || String(a.app_type) === process.env.FQ_APP_TYPE));
if (!acands.length) await die(6, `应用清单里没有「${APP_NAME}」（共 ${apps.length} 个：${apps.map(a => a.app_name).join('/')}）`);
app = acands.find(a => +a.novel_genre_tag === 2) || acands[0]; // 2026-11-09 原 const → 模块级赋值（bootTab() 可重入）
console.error(`应用命中: ${app.app_name} app_type=${app.app_type} app_id=${app.app_id} distributor_id=${app.distributor_id} 长短篇tag=${app.novel_genre_tag}`);
const ctxSet = await _sc.evalJS(`(() => {
  const cur = JSON.parse(sessionStorage.AppInfo || '{}');
  const next = Object.assign({}, cur, { appType: ${+app.app_type}, appId: ${+app.app_id}, appName: ${JSON.stringify(app.app_name)}, distributorId: ${+app.distributor_id}, distributorName: ${JSON.stringify(app.distributor_name || app.app_name)}, channel: ${+app.channel || 0}, allocateStatus: 1 });
  sessionStorage.setItem('AppInfo', JSON.stringify(next));
  sessionStorage.setItem('AppInfo_Promotion', JSON.stringify(next));
  return sessionStorage.AppInfo;
})()`);
if (!ctxSet || ctxSet.__err) await die(2, `应用上下文写入失败: ${JSON.stringify(ctxSet)}`);
console.error(`  应用上下文已切: ${String(ctxSet).slice(0, 120)}…`);
};
await bootTab();

// ── 登录只刷档（2026-11-16 作者令①：jz1「一键刷新缓存」执行体之一；零业务写入）──────────
// FQ_LOGIN_ONLY=1 → bootTab 的登录守卫+4001 自愈链已跑完，吐契约即退：不搜书不改价不建链。
if (process.env.FQ_LOGIN_ONLY === '1') {
  const _d = `番茄登录态 OK（bootTab 登录守卫+应用清单校验过，口 ${PORT}）`;
  console.error('[login-only] ' + _d);
  process.stdout.write(JSON.stringify({ ok: true, detail: _d }) + '\n', () => process.exit(0));
  setTimeout(() => process.exit(0), 1000);
}

const capNew = async fromIdx => {
  const meta = (await _sc.evalJS(`(window.__FQCAP || []).map((c,i) => ({ i, u: String(c.u||''), m: c.m, st: c.st, blocked: !!c.blocked }))`)) || [];
  return (Array.isArray(meta) ? meta : []).filter(x => x.i >= fromIdx);
};
const bodyOf = async i => String(await _sc.evalJS(`(window.__FQCAP[${i}] && window.__FQCAP[${i}].body) || ''`) || '');

// ── 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：BOOK 空 → 按 FQ_BOOK_ID 详情接口反查书名 ──
//   详情页 detail?id=<id> 只读导航 → content/book/detail 签名回包取 book_name（与 §5 详情段取 genre 同源）；
//   签名回包缺名 → 裸 fetch 兜底（同 genre 兜底口径）；都取不到 → exit 5 停问（禁拿 ID 当书名编造）。
//   反查成功 → 补跑预检段（FQ_REUSE 复用档 / 30min 防重窗 / 链名·handoff 键落值，原先书名已知时在启动段跑的同一段）。
if (!BOOK) {
  // ⚠ 顺序（2026-11-09 实测教训）：netDrain 必须在 Page.navigate **之前**——导航后才 drain 会把详情页真正的
  //   content/book/detail 签名回包从缓冲清掉，netWait 只能抓到残留子请求的 4009（SERVER_CHECK_PARAM_INVALID）。
  _sc.netDrain(/content\/book\/detail/);
  await _sc.send('Page.navigate', { url: `${BASE}/sale/novel/list/detail?id=${FQ_BID}` });
  await waitReady(async () => (await _sc.evalJS(`(() => ((document.body && (document.body.innerText || '').length > 30) ? 'ok' : ''))()`)) === 'ok', { cap: 6000, label: '详情页渲染' });
  let nm = '';
  // ① 详情签名回包（连取 ≤5 条：content/book/detail 同前缀下有非 v1 子请求恒回 4009，只认 code=0 且带名字的；
  //   2026-11-09 实测——netWait 首条常是 4009 残留，正是 §5 详情段 genre 取数不稳的同款病灶）
  for (let i = 0; i < 5 && !nm; i++) {
    const dhit = await _sc.netWait(/content\/book\/detail/, i === 0 ? 15000 : 6000);
    if (!dhit) { console.error(`[ID反查] detail签名回包第${i + 1}条未截到`); break; }
    try {
      const dj = JSON.parse(dhit.body);
      const d = dj.data || {};
      const cand = String(d.book_name || d.name || d.bookName || d.book_title || d.title || '').trim();
      console.error(`[ID反查] detail回包#${i + 1} code=${dj.code} data键=${dj.data ? Object.keys(dj.data).join(',') : '(无)'} 候选名=${cand}`);
      if (+dj.code === 0 && cand) nm = cand;
    } catch { console.error(`[ID反查] detail回包#${i + 1} 解析失败: ${String(dhit.body).slice(0, 150)}`); }
  }
  // ② 裸 fetch 多参形态（r 前缀 root 形态 / 纯 id / 带 distributor_id；2026-11-09 实测单参 v1 回 1060003 RPC_FAIL）
  if (!nm) {
    const g = await _sc.evalJS(`(async () => {
      const qs = ['book_id=r${FQ_BID}', 'book_id=${FQ_BID}', 'book_id=${FQ_BID}&distributor_id=${(app && app.distributor_id) || ''}'];
      const out = []; let name = '';
      for (const q of qs) {
        try {
          const r = await fetch('/novelsale/distributor/content/book/detail/v1/?' + q, { credentials: 'include', signal: AbortSignal.timeout(15000) });
          const t = await r.text();
          out.push(q + ' → ' + t.slice(0, 160));
          const j = JSON.parse(t);
          const d = j.data || {};
          const c = String(d.book_name || d.name || d.bookName || d.book_title || d.title || '').trim();
          if (!name && +j.code === 0 && c) name = c;
        } catch (e) { out.push(q + ' → ERR ' + e.message); }
      }
      return JSON.stringify({ name, out });
    })()`);
    console.error(`[ID反查] 裸fetch多路=${g && !g.__err ? String(g).slice(0, 900) : String(g && g.__err || '')}`);
    try { const j = JSON.parse(g); nm = String(j.name || '').trim(); } catch {}
  }
  // ③ 详情页 DOM 兜底（**只认 book_name/bookName 类元素**——title 是站名「常读|内容分销平台」，2026-11-09 实测假命中教训）
  if (!nm) {
    const dom = await _sc.evalJS(`(() => {
      const els = [...document.querySelectorAll('[class*="book_name"],[class*="bookName"]')].map(e => (e.innerText || '').trim()).filter(s => s && s.length < 50);
      return JSON.stringify({ els: els.slice(0, 8) });
    })()`);
    console.error(`[ID反查] 详情页DOM=${dom}`);
    try { const j = JSON.parse(dom); if (Array.isArray(j.els) && j.els[0]) nm = String(j.els[0]).trim(); } catch {}
  }
  if (!nm) await die(5, `ID 反查书名失败：FQ_BOOK_ID=${FQ_BID} 详情三路（签名回包/详情页DOM/裸fetch多参）均未回书名 → 停问作者（纯ID行无书名可回落，禁猜）`);
  console.error(`[ID反查] FQ_BOOK_ID=${FQ_BID} → 《${nm}》`);
  BOOK = nm;
  await preflight();
}
console.error('[stage] search');
// ── 3) 搜书（页面自己发签名请求 → 截 content/book/list 响应）──
const capBefore = (await _sc.evalJS(`(window.__FQCAP || []).length`)) || 0;
// 以 DOM 为准扫行（书名/书籍ID/章节数都在行里；API 与 DOM 分页状态会打架，故弃 API 选书）
const scanDomRows = async () => {
  const v = await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const trs = [...document.querySelectorAll('table tbody tr')].filter(vis);
  return JSON.stringify(trs.map(t => {
    const nm = t.querySelector('.book_name_content');
    const idm = ((t.innerText || '').match(/书籍ID:(\\D*)(\\d{19})/) || [])[2] || '';
    const chm = ((t.innerText || '').match(/(\\d+)章/) || [])[1] || '';
    return { name: nm ? nm.innerText.trim() : '', id: idm, ch: +chm || 0 };
  }));
})()`);
  // 2026-10-31 RCA：evalJS 异常对象/自解析数组/竞态非串时原 String() 会得 "[object Object]" → JSON.parse 直炸 exit1（复跑实锤）
  return typeof v === 'string' ? (v || '[]') : JSON.stringify(Array.isArray(v) ? v : []);
};
let lastPg = 1; // 2026-10-31 提速：doSearch 后=1、gotoDomPage 成功后=n（快走省逐格校验）
// 2026-11-03 RCA（M1/M2）：active 页码读取提为公共函数（日志每页必打 + 失败诊断共用）
const activePgNo = async () => {
  const v = await _sc.evalJS(`(() => { const a = document.querySelector('li.arco-pagination-item-active'); return a ? (parseInt(a.innerText) || 0) : 0; })()`);
  return typeof v === 'number' ? v : 0;
};
const gotoDomPage = async n => {
  // 2026-10-31 RCA 根治（B批 t08-std opened=no-row + FQ_DRY 复现实锤）：原实现点 arco jumper 输入框键入页码——
  //   只读探针（机器1 9274）实证列表分页**没有 `input.arco-pagination-jumper-in`**（jumper li 内无该 input）→
  //   恒返回 'no-jumper'、**跳页从未生效**：候选收集/找行每轮实际只看第 1 页（同轮 12 个"页"日志内容逐页
  //   完全相同实证），精确行一旦在搜索结果里漂出第 1 页（同查询跨轮结果不稳）→ step4.1 恒 no-row。
  //   改走 next/prev 按钮：快走（按差值连点+末尾单次校验）→ 校验不过回退逐格走+逐格校验（类名=探针实证）。
  const cur = async () => await activePgNo();
  const step = async sel => await _sc.evalJS(`(() => { const b = document.querySelector('${sel}'); if (!b || b.classList.contains('arco-pagination-item-disabled')) return 'no'; b.click(); return 'ok'; })()`);
  if (n === lastPg) return 'jumped';
  const diff = n - lastPg;
  if (diff > 0) { for (let i = 0; i < diff; i++) { if (await step('li.arco-pagination-item-next') !== 'ok') break; await sleep(800); } }
  else { for (let i = 0; i < -diff; i++) { if (await step('li.arco-pagination-item-prev') !== 'ok') break; await sleep(800); } }
  let p = await cur();
  // 2026-11-05 RCA H2：active 页码项瞬时读不到（渲染态）→ 先条件等待重读（cap=3000ms），等待后仍 0 才判失败；
  //   同时慢路 while 放行 p=0 进入（原 `p &&` 使循环体零次进入、无等待即终局失败）
  let waited = 0;
  if (!p) {
    const tw = Date.now();
    await waitReady(async () => (await cur()) > 0, { cap: 3000, interval: 300, label: '分页 active 页码项' });
    waited = Date.now() - tw;
    p = await cur();
  }
  if (p === n) { lastPg = n; return 'jumped'; }
  const t0 = Date.now(); // 慢路：逐格走+逐格校验
  while (p !== n && Date.now() - t0 < 20000) {
    if (!p) break; // 等待后仍读不到 active → 不盲点按钮，走失败返回（诊断带 waited=）
    if (await step(p < n ? 'li.arco-pagination-item-next' : 'li.arco-pagination-item-prev') !== 'ok') break;
    await sleep(1200); const q2 = await cur(); if (!q2 || q2 === p) break; p = q2;
  }
  if (p === n) { lastPg = n; return 'jumped'; }
  // 2026-11-03 RCA M2：失败返回值带诊断（cur/expected/hasPager）；cur()=0 且页面根本没有分页=单页列表 → 视为已到位
  const hasPager = await _sc.evalJS(`(() => { const a = document.querySelector('li.arco-pagination-item-active'); const p2 = document.querySelector('[class*="pagination"]'); return !!(a || p2); })()`);
  if (!p && !hasPager) { lastPg = 1; return 'jumped'; }
  return `at${p || '?'}(cur=${p || '?'},expected=${n},hasPager=${hasPager ? 1 : 0},waited=${waited}ms)`;
};
console.error(`  导航小说列表 →（真实输入书名 + 点搜索）`);
await _sc.send('Page.navigate', { url: `${BASE}/sale/novel/list?permission_statuses=3%2C4&search_type=2&page_index=1&page_size=10` });
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=列表页搜索框（placeholder 含「书籍名称」）可见，与 doSearch 定位判据同源
await waitReady(async () => (await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; const ins = [...document.querySelectorAll('input')].filter(vis).find(x => (x.placeholder || '').includes('书籍名称')); return ins ? 'ok' : ''; })()`)) === 'ok', { cap: 6000, label: '小说列表页搜索框就绪' });
// 2026-11-05 提速：搜索结果渲染稳定判据——①mark 之后截获 content/book/list 回包（页面签名请求，见上方搜书段注释与 memories/番茄平台.md 接口表）
//   ②DOM 行集/「共N条」总数连续两次读取一致（渲染落定）；两者齐备即视为搜索完成（判据不依赖「结果有无变化」，不污染复搜 drift/fail 三态）
const mkSearchSettled = mk => {
  let prev = null;
  return async () => {
    const fired = await _sc.evalJS(`(() => (window.__FQCAP||[]).some((x,i) => i >= ${+mk || 0} && /content\\/book\\/list/.test(String(x.u||''))))()`);
    if (fired !== true) { prev = null; return false; }
    const sig = await _sc.evalJS(`(() => { const p = [...document.querySelectorAll('[class*="pagination"]')].map(x => (x.innerText||'').trim().replace(/\\s+/g,' ')).join(' '); const m = p.match(/共\\s*(\\d+)\\s*条/); const rows = [...document.querySelectorAll('table tbody tr')].filter(t => t.getBoundingClientRect().width > 0 && t.getBoundingClientRect().height > 0).map(t => ((t.innerText||'').match(/书籍ID:(\\D*)(\\d{19})/) || [])[2] || '').join(','); return (m ? m[1] : '') + '|' + rows; })()`);
    if (typeof sig !== 'string' || sig !== prev) { prev = (typeof sig === 'string' ? sig : null); return false; }
    return true;
  };
};
let lastSearchMark = 0;
// 2026-11-05 RCA M4：读搜索框当前值（分辨「查询被拼接污染」vs「平台结果不稳」，并在污染时自校正）
const readSearchVal = async () => String(await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; const ins = [...document.querySelectorAll('input')].filter(vis).find(x => (x.placeholder || '').includes('书籍名称')); return ins ? ins.value : 'NO-INPUT'; })()`) || '');
const doSearch = async (sq = BOOK) => {
  await checkBudget('doSearch 入口'); // 2026-11-05 RCA 第2轮 S1a 调用点④
  const pt = await _sc.evalJS(`(() => {
    const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const ins = [...document.querySelectorAll('input')].filter(vis).find(x => (x.placeholder || '').includes('书籍名称'));
    if (!ins) return null;
    ins.scrollIntoView({ block: 'center' });
    const r2 = ins.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) });
  })()`);
  if (!pt || pt.__err || !JSON.parse(pt)) return 'no-input';
  const PP = JSON.parse(pt);
  await realClick(PP.x, PP.y, 3);
  await sleep(250);
  await _sc.send('Input.insertText', { text: sq });
  // 2026-11-05 RCA M4：键入路径=「三击全选→insertText 替换」；若三击未全选，旧查询会被拼进新查询 → 复搜看似同查询、
  //   实为污染查询，「结果集漂移」假阴性难辨。故回读比对，不符即 Ctrl+A 重填后再点搜索（日志留痕）。
  const vNow = await readSearchVal();
  console.error(`    搜索框回读「${vNow}」${vNow === sq ? '＝期望' : `⚠≠期望「${sq}」→ Ctrl+A 重填`}`);
  if (vNow !== sq) {
    await realClick(PP.x, PP.y, 3); await sleep(150);
    await _sc.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
    await _sc.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
    await _sc.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 2, windowsVirtualKeyCode: 65, key: 'a' });
    await sleep(100);
    await _sc.send('Input.insertText', { text: sq });
    await sleep(150);
    console.error(`    重填后搜索框「${await readSearchVal()}」`);
  }
  await sleep(300);
  lastSearchMark = (await _sc.evalJS(`(window.__FQCAP || []).length`)) || 0;
  await _sc.evalJS(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '搜索'); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()`);
  // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）
  await waitReady(mkSearchSettled(lastSearchMark), { cap: 4500, label: '搜索结果渲染' });
  lastPg = 1; // 搜索后回到结果第 1 页（2026-10-31 跳页快走缓存复位）
  return 'searched';
};
// 2026-11-03 RCA M2：跳页失败显式化+重试——doSearch 复位到第 1 页后重试该页 1 次，再失败才认失败（诊断带 cur/expected/hasPager）
const jumpWithRetry = async (pg, sq) => {
  await checkBudget(`jumpWithRetry 入口(第${pg}页)`); // 2026-11-05 RCA 第2轮 S1a 调用点③
  let jg = await gotoDomPage(pg);
  if (jg === 'jumped') return 'jumped';
  // 2026-11-05 RCA H2：第 1 次失败 → 分页就绪后**原地再跳一次（不重搜）**，避免 doSearch 复位换掉结果集放大漂移
  console.error(`  跳页失败 ${jg} → 原地重试第 ${pg} 页（不重搜）`);
  await waitReady(async () => (await _sc.evalJS(`(() => { const a = document.querySelector('li.arco-pagination-item-active'); const p2 = document.querySelector('[class*="pagination"]'); return (a || !p2) ? 'ok' : ''; })()`)) === 'ok', { cap: 2000, label: '原地重试前分页控件就绪' });
  jg = await gotoDomPage(pg);
  if (jg === 'jumped') { console.error(`  原地重试后第 ${pg} 页已到位（active=${await activePgNo()}）`); return 'jumped'; }
  // 第二道：原地仍失败 → 才回落 doSearch 复位重试（保留旧路兜底）
  console.error(`  原地重试仍失败 ${jg} → doSearch 复位后重试第 ${pg} 页`);
  await doSearch(sq);
  // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=分页控件就绪（active 页码项在场或本就无分页=单页，与 gotoDomPage 的 hasPager 判据同源）
  await waitReady(async () => (await _sc.evalJS(`(() => { const a = document.querySelector('li.arco-pagination-item-active'); const p2 = document.querySelector('[class*="pagination"]'); return (a || !p2) ? 'ok' : ''; })()`)) === 'ok', { cap: 2000, label: '跳页前分页控件就绪' });
  jg = await gotoDomPage(pg);
  if (jg === 'jumped') { console.error(`  重试后第 ${pg} 页已到位（复用 active=${await activePgNo()}）`); return 'jumped'; }
  console.error(`  重试后仍跳页失败 ${jg}`);
  return jg;
};
// 2026-10-28 根治：同名多版本下部分副本 create 恒 5000（batch-20261028-0654 两本实证）——
//   搜索收齐全部可用精确同名候选，create 5000 换下一副本；item_id 依赖详情页签名请求（裸 fetch 恒空）→ 空则重导航重试
let allCands = [];
let domScan = [];
// 2026-11-05 RCA H1：跨页/跨轮累计扫到的行（只读缓存，按 id 去重）——exit5 时按「与 BOOK 公共前缀长度降序」给近似候选提示
const nearCands = new Map();
const addNear = rows => { if (Array.isArray(rows)) for (const r of rows) if (r && r.id != null) nearCands.set(String(r.id), r); };
// 2026-10-31 RCA：搜索结果不稳根治——全名查询「共 300 条」疑截断/乱序，精确行时而在第 1 页、时而跌出结果集前部（页上限按「共N条」推导，缺省 30）
//   （同日三跑实证：首跑第 1 页命中、复跑 3 轮×12 页全 0）。补「特征切片」查询轮换：全名 → 更长逗号段
//   （命中更少 → 精确行稳落前页）；候选记命中查询 q，step4.1 复搜同 q 保证行在场。
const SEARCH_QUERIES = (() => {
  const qs = [];
  if (FQ_BID) qs.push(FQ_BID); // 2026-11-03：指定ID作首查询（平台若支持按书籍ID搜即精确 1 行；不支持则 total=0 自动落到书名轮换）
  if (!qs.includes(BOOK)) qs.push(BOOK);
  // 2026-11-05 RCA H3：切分标点与找行段 FIND_ALTS 对齐（原只按逗号切 → 无标点短名轮换单值失效，日志「查询轮换=X」单值实锤）；
  //   片段 ≥4 字、长度降序、去重
  for (const s of BOOK.split(/[，,？?!！。、；;：:]/).map(x => x.trim()).filter(x => x.length >= 4).sort((a, b) => b.length - a.length)) if (!qs.includes(s)) qs.push(s);
  // 保证轮换 ≥2 值：切完仍只有 1 个查询 → 追加前缀段查询 BOOK.slice(0,6)（≥4 字且不重复）
  if (qs.length < 2) { const pre = BOOK.slice(0, 6); if (pre.length >= 4 && !qs.includes(pre)) qs.push(pre); }
  // 查询总数上限 2（2026-11-05 RCA 验收 7：S3 实测 2626s > 600s → 上限 3→2 再测；FQ_BID 仍为首查询、既有顺序保持）
  return qs.slice(0, 2);
})();
// 2026-11-03 RCA M1/M3：走查证据链——walkedPgs=实际扫过的页（每页必记）、interrupt=跳页中断页（null=走完）
// （2026-11-05 第2轮 RCA S1a：两变量声明已前移至参数解析后预算块，防 checkBudget 入口调用撞 TDZ——此处不再声明）
// ── 2026-11-05 RCA 第2轮 S1d：跨轮 id 集合摘要状态（C 假设取证：疑各查询返回同一批 300 行 → 第2/3 轮全扫冗余）——只记不判，同集早停本轮不加 ──
let prevFullSet = null;  // 上一个「完整扫满轮」的行 id 集合（Set）
let prevFullRound = 0;   // 上一个完整扫满轮的轮号
let roundIds = new Set();// 本轮累计行 id（每页并入）
let healsUsed = 0; // 2026-11-09 renderer 死亡自愈计数（全 run 限 2 次，防硬重启风暴）
for (let round = 1; round <= +(process.env.FQ_ROUNDS || (SEARCH_QUERIES.length + 1)); round++) {
  await checkBudget(`轮循环顶部(第${round}轮)`); // 2026-11-05 RCA 第2轮 S1a 调用点①
  const roundT0 = Date.now(); // 2026-11-05 RCA 第2轮 S1b 轮级计时
  roundIds = new Set();
  let roundComplete = true; // 本轮是否完整扫满（中断/候选早停=false；空页=到底 视为扫全）
  const sq = SEARCH_QUERIES[(round - 1) % SEARCH_QUERIES.length];
  console.error(`  搜索「${sq}」（第 ${round} 轮，查询轮换=${SEARCH_QUERIES.join(' / ')}）→ ${await doSearch(sq)}`);
  const totalTxt = await _sc.evalJS(`(() => { const p = [...document.querySelectorAll('[class*="pagination"]')].map(x => (x.innerText||'').trim().replace(/\\s+/g,' ')).join(' '); const m = p.match(/共\\s*(\\d+)\\s*条/); return m ? m[1] : ''; })()`);
  const totalN = +totalTxt || 0;
  const maxPg = Math.min(+(process.env.FQ_MAX_PAGE || 30), Math.max(1, Math.ceil(totalN / 10)));
  // 2026-10-31 时间预算（网关 l1Timeout=600s）：已有候选只扫前 3 页（同名副本排名相邻，10-28 多副本设计保留）
  //   ；查询轮换后的重试轮只扫 6 页；首轮/无候选轮才全扫——真无书最坏 (查询数×全扫 + 1×6页) < 600s 保 exit5 可达
  const capPg = allCands.length >= 1 ? Math.min(3, maxPg) : (round > SEARCH_QUERIES.length ? Math.min(6, maxPg) : maxPg);
  console.error(`  共 ${totalN || '?'} 条 → 扫 ${capPg} 页${capPg < maxPg ? `（候选早停，全量 ${maxPg}）` : ''}`);
  const seen = new Set(allCands.map(c => c.bid));
  for (let pg = 1; pg <= capPg; pg++) {
    await checkBudget(`第${round}轮第${pg}页扫描前`); // 2026-11-05 RCA 第2轮 S1a 调用点②
    const pgT0 = Date.now(); // 2026-11-05 RCA 第2轮 S1b 页级计时起点（含跳页）
    if (pg > 1) {
      let jg = await jumpWithRetry(pg, sq);
      // 2026-11-09 搜书段 renderer 死亡自愈（cdp-heal 接线；徐丹妮机实证：搜书长翻页途中 renderer 反复被压死，
      //   CDP超时风暴→跳页恒败→轮中断，机器内存/GPU 压力下复现于第 23/9 页）：跳页失败且 diagCdp 判 channel=dead →
      //   硬重启实例 + bootTab() 重建 + 重导航列表页 + doSearch 复搜 → 重跳本页。本段=零写入区，合 cdp-heal 边界纪律；
      //   预算耗尽/其它失败不自愈（checkBudget 照旧 die(2) 停问），全 run 限 2 次，仍失败照旧中断本轮。
      if (jg !== 'jumped' && healsUsed < 2) {
        const dg = await diagCdp(PORT, { target: _tab, ms: 8000 }).catch(e => 'diag-err:' + String(e).slice(0, 40));
        if (/dead/.test(String(dg))) {
          healsUsed++;
          console.error(`  renderer 死亡自愈(${healsUsed}/2) diag=${dg} → 硬重启 ${PORT} + 重建小号标签 + 复搜 → 重跳第 ${pg} 页`);
          const hr = await hardRestartPort(PORT);
          if (hr && hr.ok) {
            try {
              await bootTab();
              await _sc.send('Page.navigate', { url: `${BASE}/sale/novel/list?permission_statuses=3%2C4&search_type=2&page_index=1&page_size=10` });
              await waitReady(async () => (await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; const ins = [...document.querySelectorAll('input')].filter(vis).find(x => (x.placeholder || '').includes('书籍名称')); return ins ? 'ok' : ''; })()`)) === 'ok', { cap: 6000, label: '自愈后列表页搜索框就绪' });
              await doSearch(sq);
              jg = await jumpWithRetry(pg, sq);
            } catch (e) { jg = 'heal-err:' + String(e).slice(0, 80); }
          } else { console.error(`  硬重启失败 ${JSON.stringify(hr)} → 维持原失败`); }
        }
      }
      if (jg !== 'jumped') { interrupt = pg; roundComplete = false; console.error(`  已走查页=[${walkedPgs.join(',')}] 中断于第${pg}页 原因=${jg}`); break; }
    }
    try { domScan = JSON.parse(await scanDomRows()); if (!Array.isArray(domScan)) domScan = []; } catch { domScan = []; } // 2026-10-31 竞态兜底（原直炸 exit1 实锤）
    addNear(domScan); // 2026-11-05 RCA H1：累计近似候选（只读缓存，供 exit5 提示）
    for (const r of domScan) if (r && r.id != null) roundIds.add(String(r.id)); // 2026-11-05 RCA 第2轮 S1d：每页行 id 并入本轮集合
    const exact = domScan.filter(r => (FQ_BID ? String(r.id) === FQ_BID : r.name === BOOK)); // 2026-11-03：给定 FQ_BOOK_ID 按ID精确命中
    if (!walkedPgs.includes(pg)) walkedPgs.push(pg);
    const idBrief = domScan.length ? `行id首2末2=${domScan.slice(0, 2).map(r => r.id).join(',')}${domScan.length > 2 ? ' … ' + domScan.slice(-2).map(r => r.id).join(',') : ''}` : '行id首2末2=—';
    if (pg === 1) console.error(`  第 ${round} 轮 第 1 页原始书名: ${JSON.stringify(domScan.map(r => r.name))}`);
    // 2026-11-03 RCA M1：原 `pg===1||pg<=3||pg%5===0` 只打 1/2/3/5/10 页=日志盲区（漏页假象）→ 每页无条件打印（stderr）
    console.error(`  第 ${round} 轮 第 ${pg}/${maxPg} 页：active=${await activePgNo()} 行 ${domScan.length}，${FQ_BID ? 'ID命中' : '精确同名'} ${exact.length}，${idBrief}`);
    // 2026-11-05 RCA 第2轮 S1b：页级耗时打点（stderr；累计=自 T0 起总墙钟）
    console.error(`  第 ${round} 轮 第 ${pg} 页 耗时=${((Date.now() - pgT0) / 1000).toFixed(1)}s 累计=${((Date.now() - T0) / 1000).toFixed(1)}s`);
    for (const r of exact) {
      if (seen.has(r.id)) continue;
      // 2026-11-10 作者令二改：精确同名**一律收候选**（单章/多章都收，不再查付费节点表、不再「表里没有→跳过」）
      allCands.push({ bid: r.id, chapters: r.ch, row: r, pg, q: sq });
      seen.add(r.id);
    }
    if (!domScan.length) break; // 空页=到底（结果集已扫全 → roundComplete 保持 true）
    if (allCands.length >= 1 && pg >= 3) { roundComplete = false; break; } // 2026-10-31 候选早停：已有候选且扫满前 3 页（同名副本排名相邻）→ 本轮未扫满
  }
  // 2026-11-05 RCA 第2轮 S1b：轮级耗时打点（stderr）
  console.error(`  第 ${round} 轮 合计=${((Date.now() - roundT0) / 1000).toFixed(1)}s 累计=${((Date.now() - T0) / 1000).toFixed(1)}s（${roundComplete ? '完整扫满' : '未扫满'}）`);
  // 2026-11-05 RCA 第2轮 S1d：本轮 id 集摘要 + 与上一完整扫满轮差集（只记不判；同集早停本轮不加）
  {
    const ids = [...roundIds].sort();
    const md5 = createHash('md5').update(ids.join(',')).digest('hex');
    let diff = '';
    if (prevFullSet) {
      const cur = new Set(ids);
      const addN = ids.filter(x => !prevFullSet.has(x)).length;
      const delN = [...prevFullSet].filter(x => !cur.has(x)).length;
      diff = ` 新增=${addN} 删除=${delN}（vs 第${prevFullRound}轮）`;
    }
    console.error(`  第 ${round} 轮 id集: count=${ids.length} md5=${md5}${diff}`);
    if (roundComplete) { prevFullSet = new Set(ids); prevFullRound = round; }
  }
  if (FQ_BID && allCands.some(c => c.bid === FQ_BID)) { console.error(`  已按 FQ_BOOK_ID=${FQ_BID} 命中指定书籍 → 收候选 ${allCands.length} 本，不再凑副本`); break; }
  // 已收齐至少 1 本 1章整本 或 1 本带节点多章即可开跑；多收几本轮换用
  if (allCands.length >= Math.min(3, +(process.env.FQ_CAND_MIN || 2))) break;
  if (allCands.length >= 1 && round >= SEARCH_QUERIES.length) { console.error(`  查询轮换已走完且有候选 ${allCands.length} 本 → 提前进找行`); break; }
  console.error(`  第 ${round} 轮候选 ${allCands.length} 本 → 再搜一轮多收副本`);
  await sleep(1500);
}
if (!allCands.length) {
  domScan.slice(0, 8).forEach(r => console.error(`  非同名/不可用候选: ${r.name} (id=${r.id} ${r.ch}章)`));
  // 2026-11-05 RCA H1：0 精确同名时给「近似候选」提示（口径不放宽，禁前缀/包含匹配；只提示作者换完整书名重跑）
  {
    const pfx = s => { let i = 0; const a = String(s || ''), b = String(BOOK || ''); while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i; };
    const top5 = [...nearCands.values()].sort((x, y) => pfx(y.name) - pfx(x.name) || String(y.name || '').length - String(x.name || '').length).slice(0, 5);
    if (top5.length) {
      console.error(`  近似候选（与《${BOOK}》公共前缀降序 top${top5.length}，仅供提示，匹配口径不放宽）：`);
      top5.forEach(r => console.error(`    ${JSON.stringify(r.name)} id=${r.id} ${r.ch}章`));
      console.error(`  若目标书为其中之一 → 请用其完整书名重跑（口径不放宽，禁自动改匹配）`);
    } else {
      console.error(`  近似候选：本轮未扫到任何行（无缓存可提示）`);
    }
  }
  // 2026-11-03 RCA M3：exit5 文案可分辨——日志盲区（只打 1/2/3/5/10 页）已由 M1 消除，此处补走查证据（仍是单行中文，无新增 stdout 键）
  await die(5, FQ_BID
    ? `搜索未见作者指定的书籍 ID=${FQ_BID}（书《${BOOK}》，给定 FQ_BOOK_ID 直选档）→ 停问作者（已走查页=[${walkedPgs.join(',')}] 中断=${interrupt ? `第${interrupt}页` : '否'}）`
    : `内容库无精确同名《${BOOK}》 → 停问作者（已走查页=[${walkedPgs.join(',')}] 中断=${interrupt ? `第${interrupt}页` : '否'}）`);
}
// ── 2026-11-10 作者令「单章优先」+ 同日二改「无单章直接查看详情-第一章生成推广链接」+ 三改「多章恢复写价」：候选排序——
//    单章(1章·整本价)在前、多章(千字 KW_MULTI·起始 NODE_MULTI)在后，组内保持平台返回序（取第一本=现口径）；
//    判定=章数=1（「直接复制」徽标不单独判）；FQ_BOOK_ID 钉选候选恒排最前（显式指定最高优先）。
//    ⚠️ 收集/早停/走查段一字未动（深翻页预算与候选早停口径不变，只改选取顺序）。
{
  const pinned = FQ_BID ? allCands.filter(c => String(c.bid) === String(FQ_BID)) : [];
  const rest = allCands.filter(c => !pinned.includes(c));
  const singles = rest.filter(c => c.chapters === 1);
  const multis = rest.filter(c => c.chapters !== 1);
  if (singles.length && multis.length) console.error(`  单章优先排序：单章 ${singles.length} 本在前（整本价）、多章 ${multis.length} 本在后（千字 ${KW_MULTI}·起始第 ${NODE_MULTI} 章）`);
  allCands = [...pinned, ...singles, ...multis];
}
console.error(`  同名候选 ${allCands.length} 本（单章优先序）: ${allCands.map(c => c.bid + `(${c.chapters}章${c.chapters === 1 ? '·单章★' : `·多章(千字${KW_MULTI})`}${c.bid === FQ_BID ? '·ID钉选' : ''})`).join(' / ')}`);
let candIdx = -1;
let picked = null;
// 2026-10-28：循环外提关键产物变量（break 后回查/契约段要读）
let item_id = null, pricePayload = null, crj = null, createPayload = '';
// 2026-10-28：create 5000=该 book_id 副本服务端拒建 → 换下一同名副本整段重试（set_price/详情/建链全重来）
RETRY_CAND: for (;;) {
candIdx++;
if (candIdx >= allCands.length) await die(2, `全部 ${allCands.length} 个同名副本均建链失败（最后一本 book_id=${allCands[allCands.length - 1]?.bid}）→ 停问作者`);
picked = allCands[candIdx];
picked.genre = undefined;
item_id = null; pricePayload = null; crj = null; createPayload = '';
console.error(`  选定候选[${candIdx + 1}/${allCands.length}]: book_id=${picked.bid} ${picked.chapters}章 → ${picked.chapters === 1 ? `整本模式（整本价 ${TOTAL_PRICE}）` : `多章模式（千字 ${KW_MULTI}·起始第 ${nodeFor(picked.chapters)} 章）`}`);
if (candIdx > 0) {
  // 回列表重搜，确保 DOM 里能找到下一本的行
  await _sc.send('Page.navigate', { url: `${BASE}/sale/novel/list?permission_statuses=3%2C4&search_type=2&page_index=1&page_size=10` });
  // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=搜索框可见（与 doSearch 定位判据同源）
  await waitReady(async () => (await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; const ins = [...document.querySelectorAll('input')].filter(vis).find(x => (x.placeholder || '').includes('书籍名称')); return ins ? 'ok' : ''; })()`)) === 'ok', { cap: 5000, label: '重搜前列表页搜索框就绪' });
  await doSearch();
}
console.error('[stage] prep');
// 2026-11-10 三改：**单章、多章都走「自定义收费」写价**（二改的「多章整段跳过」已被三改推翻，见文件头）
const chapters = picked.chapters;
// 4.1 打开该行「自定义收费」抽屉
// 2026-10-31 RCA 根治（B批 t08-std《脆皮真千金，边喊疼边抽人》opened=no-row；FQ_DRY 复现 + 9274 只读探针实锤）：
//   ①原跳页选择器 `input.arco-pagination-jumper-in` 在列表分页里**不存在** → gotoDomPage 恒 no-jumper、
//     **跳页从未生效**（同轮 12 个"页"日志内容逐页相同实证），候选收集/找行每轮实际只看第 1 页；
//   ②同查询跨轮搜索结果不稳（round6 第 1 页已无该精确行），精确行漂出第 1 页 → 只扫当前页必 no-row。
//   修：每轮先 doSearch() 复位到结果第 1 页 → 用改好的 gotoDomPage（next/prev 按钮走查）逐页找该 book_id 行
//   再点，≤findMax 页 ×2 轮（M5 起页上限按「共N条」推导、缺省 30）；终败诊断带 当前页/走查页数（搜索结果不稳时重搜自愈，仍不中才停问）。
let opened = 'no-row';
const ROW_JS = `(() => {
    const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const trs = [...document.querySelectorAll('table tbody tr')].filter(vis);
    const tr = trs.find(t => ((t.innerText || '').match(/书籍ID:(\\D*)(\\d{19})/) || [])[2] === ${JSON.stringify(picked.bid)});
    if (!tr) return 'no-row';
    const el = [...tr.querySelectorAll('span.text-button')].find(x => (x.innerText || '').trim() === '自定义收费');
    if (!el) return 'no-btn';
    el.click(); return 'clicked';
  })()`;
let walkPages = 0;
// 2026-11-03 RCA M4：命中后找行复用搜书阶段已定位页（原实现弃用 picked.pg、复搜后从第 1 页重走=两侧假阴性来源之一）
//   ① 先 gotoDomPage(picked.pg) → ROW_JS 按 book_id 匹配；② 不中再 doSearch(picked.q)+复搜生效校验（≤2 重试）→ findMax 页滑窗走查（M5：按「共N条」推导、缺省 30，原硬编码 12 页）；
//   ③ 每轮命中/未中打「复用pg=…」日志（stderr）。
const readTotalTxt = async () => String(await _sc.evalJS(`(() => { const p = [...document.querySelectorAll('[class*="pagination"]')].map(x => (x.innerText||'').trim().replace(/\\s+/g,' ')).join(' '); const m = p.match(/共\\s*(\\d+)\\s*条/); return m ? m[1] : ''; })()`) || '');
const readP1Ids = async () => { try { const rows = JSON.parse(await scanDomRows()); return Array.isArray(rows) ? rows.map(r => r.id).join(',') : ''; } catch { return ''; } };
const rescanChecked = async (q) => { // 2026-11-03 RCA M6 三态：'has'=目标行在第1页／'drift'=行集或总数变了但目标行不在场／'fail'=3 次都未变且不在场
  // 2026-11-05 RCA M2：基线先归位第 1 页——搜书循环收尾常停在第 3 页，原地读 p0（实为第3页行集）再与复搜后第 1 页比对
  //   = 拿第3页 vs 第1页 → 恒判「变化」→ 第 1 次即误判 drift 提前返回，白丢后续复搜机会（实盘日志「第1页行集变化」有此水分）
  if (await activePgNo() !== 1) { const jb = await gotoDomPage(1); console.error(`  复搜基线归第1页 跳页=${jb} active=${await activePgNo()}`); }
  let t0 = await readTotalTxt(), p0 = await readP1Ids();
  for (let k = 1; k <= 3; k++) {
    const r = await doSearch(q || picked.q || BOOK);
    // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=本次搜索回包已截获且 DOM 渲染落定
    await waitReady(mkSearchSettled(lastSearchMark), { cap: 2000, label: '复搜结果渲染落定' });
    const t1 = await readTotalTxt(), p1 = await readP1Ids();
    const has = p1.split(',').includes(String(picked.bid));
    const changed = (!!t0 && !!t1 && t1 !== t0) || (!!p1 && p1 !== p0);
    const st = has ? '在场生效' : changed ? '结果集漂移 → 换窄查询重搜' : '未变 → 换窄查询重搜';
    console.error(`  复搜生效校验 第${k}次（${r}）: 共${t0 || '?'}→共${t1 || '?'} 第1页行集${p0 === p1 ? '未变' : '变化'} 目标行${has ? '在场' : '不在场'} → ${st}`);
    if (has) return 'has';
    if (changed) return 'drift';
    t0 = t1 || t0; p0 = p1 || p0;
  }
  return 'fail';
};
// ① 直跳搜书阶段已定位页
// 2026-11-05 RCA 根治（作者实盘：「复用pg=1 → no-row」→ 全量走查 30 页恒 no-row → 疑 exit2）：
//   原 `if (picked.pg > 1)` 在 picked.pg===1 时**不跳页**——而搜书循环收齐候选后 DOM 停在最后扫的页
//   （本例第 1 轮扫满前 3 页、active=3），ROW_JS 在第 3 页按 book_id 匹配恒 no-row（纯假阴性）；
//   随后复搜又撞平台「同查询结果不稳」（共300 条内目标行漂出第 1 页）→ 走查 30 页救不回 → die(2)。
//   改：按 active 实际页无条件校准——不在 picked.pg（含 pg=1）就跳回去；命中即在搜书阶段原始结果集上直点，不依赖复搜。
console.error(`  复用pg=${picked.pg}（搜书阶段命中页，查询=${picked.q || BOOK}）→ 直跳按 book_id 匹配`);
const act0 = await activePgNo();
if (act0 > 0 && lastPg !== act0) lastPg = act0; // 校准内部页游标（跳页半途失败会让 lastPg 与实际页分叉）
if (act0 !== picked.pg) {
  const j0 = await gotoDomPage(picked.pg);
  console.error(`  复用pg=${picked.pg} 跳页结果=${j0}（原 active=${act0} → 现 active=${await activePgNo()}）`);
} else {
  console.error(`  复用pg=${picked.pg} 已在该页（active=${act0}）→ 免跳`);
}
opened = await _sc.evalJS(ROW_JS);
console.error(`  复用pg=${picked.pg} → ${opened}`);
if (opened === 'clicked') walkPages = picked.pg;
const walkedFind = [];
// 2026-11-03 RCA M5：页上限去硬编码 12——按「共N条」推导（缺省 FQ_MAX_PAGE=30，取不到 total 兜底 30），2 轮轮数不变
const findMax = Math.min(+(process.env.FQ_MAX_PAGE || 30), Math.max(1, Math.ceil((await readTotalTxt()) / 10) || 30));
console.error(`  找行页上限 findMax=${findMax}（共${await readTotalTxt() || '?'}条推导，FQ_MAX_PAGE=${process.env.FQ_MAX_PAGE || '缺省'}）`);
for (let a = 0; a < 2 && opened !== 'clicked'; a++) { // 2026-10-31 时间预算：2 轮×最多 findMax 页（切片查询行通常第 1 页即中）
  // 2026-11-03 RCA M6：复搜三态——'drift'/'fail'（目标行不在场）不再当「生效」直进走查 → 先换窄查询重搜 ≤2 次
  let rs;
  if (a === 0) {
    // 2026-11-05 RCA M5：先试 book_id 直搜一次——平台若按 ID 命中，结果集=该行 1 条，天然免疫「同查询结果不稳」；
    //   不支持（total=0/行不在场）→ rs≠'has'，自动回落下方书名复搜，零副作用。
    rs = await rescanChecked(String(picked.bid));
    if (rs === 'has') { picked.q = String(picked.bid); console.error(`  book_id 直搜命中目标行 → 走查查询改用该 ID`); }
    else console.error(`  book_id 直搜未命中（rs=${rs}，疑平台不支持按 ID 搜）→ 回落书名复搜`);
  }
  if (rs !== 'has') rs = await rescanChecked();
  if (rs !== 'has') {
    const cur = picked.q || BOOK;
    // 2026-11-05 RCA M3：找行备选查询扩到「标点切片」——书名无逗号时 SEARCH_QUERIES 只有全名（实盘日志「换窄查询无可换切片」）
    //   → 直接进全量走查，撞平台结果不稳即死；切片仍是该书名子串（目标行必在命中集内）→ 多给复搜一次换结果集的机会。
    //   仅在找行段使用、不进搜书轮换 → 搜书轮数与 exit5 时间预算不变。
    const FIND_ALTS = [...new Set([...SEARCH_QUERIES, ...BOOK.split(/[，,？?!！。、；;：:]/).map(x => x.trim()).filter(x => x.length >= 4)])];
    const alts = FIND_ALTS.filter(x => x !== cur).sort((b2, c2) => c2.length - b2.length); // 优先更长切片（更具体→结果更少）
    for (let i = 0; i < Math.min(2, alts.length) && rs !== 'has'; i++) {
      const alt = alts[i];
      const why = rs === 'drift' ? `结果集漂移（共${await readTotalTxt() || '?'}条、目标行不在场）` : `复搜 3 次未变且目标行不在场`;
      console.error(`  ${why} → 换窄查询重搜「${alt}」（第 ${i + 1}/${Math.min(2, alts.length)} 次）`);
      rs = await rescanChecked(alt);
      if (rs === 'has') { picked.q = alt; console.error(`  窄查询「${alt}」命中目标行 → 后续走查改用该查询`); break; }
    }
    if (rs !== 'has') console.error(`  换窄查询${alts.length ? '重搜' : '无可换切片'}后目标行仍不在场 → 进入全量走查（前 ${findMax} 页）`);
  }
  for (let pg = 1; pg <= findMax && opened !== 'clicked'; pg++) {
    await checkBudget(`找行段第${pg}页前`); // 2026-11-05 RCA 第2轮 S1a 调用点⑤
    const fpgT0 = Date.now(); // 2026-11-05 RCA 第2轮 S1b 找行段页级计时
    if (pg > 1) {
      const j = await jumpWithRetry(pg, picked.q || BOOK);
      if (j !== 'jumped') { console.error(`  已走查页=[${walkedFind.join(',')}] 中断于第${pg}页 原因=${j}`); break; }
    }
    walkPages = pg;
    if (!walkedFind.includes(pg)) walkedFind.push(pg);
    opened = await _sc.evalJS(ROW_JS);
    console.error(`  复用pg=${pg} → ${opened}`); // ③ 每页命中/未中留痕
    console.error(`  找行 第 ${pg}/${findMax} 页 耗时=${((Date.now() - fpgT0) / 1000).toFixed(1)}s 累计=${((Date.now() - T0) / 1000).toFixed(1)}s`); // S1b
    if (opened === 'clicked') break;
  }
  if (opened !== 'clicked') await sleep(3000);
}
if (opened !== 'clicked') {
  // 2026-11-03 RCA M7：找行失败不再直接 die——还有候选就换下一本（回列表重搜已具备），全部耗尽才停问
  if (candIdx + 1 < allCands.length) {
    console.error(`  候选[${candIdx + 1}/${allCands.length}] 找行未命中 → 换下一本（已走查页=[${walkedFind.join(',')}] 中断=否）`);
    continue RETRY_CAND;
  }
  const dbg = await scanDomRows();
  const pgNow = await activePgNo();
  console.error(`  当前页=${pgNow} 逐页走查到第${walkPages}页 调试 DOM: ${typeof dbg === 'string' ? dbg : JSON.stringify(dbg)}（opened=${typeof opened === 'string' ? opened : JSON.stringify(opened)}）`);
  await die(2, `点「自定义收费」失败（${typeof opened === 'string' ? opened : JSON.stringify(opened)}，book_id=${picked.bid}，当前页=${pgNow}，已走查页=[${walkedFind.join(',')}] 中断=否，2 轮逐页走查未命中该行，${allCands.length} 个候选已耗尽）→ 停问作者（疑搜索结果不稳/该行不在前 ${findMax} 页）`);
}
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=重复收费确认文本在场 或 抽屉目标字段（整本价格／千字价格+起始收费章节）已渲染（与下方 again/pos 判据同源）
await waitReady(async () => (await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  if (/已经设置过收费|已设置过收费/.test(document.body.innerText || '')) return 'ok';
  const dr = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis).find(x => !x.className.includes('footer') && !x.className.includes('header'));
  if (!dr) return '';
  const labs = [...dr.querySelectorAll('[class*="form-item"]')].map(fi => { const l = fi.querySelector('label,[class*="form-item-label"]'); return l ? (l.innerText || '').trim() : ''; });
  return (labs.includes('整本价格') || (labs.includes('千字价格') && labs.includes('起始收费章节'))) ? 'ok' : '';
})()`)) === 'ok', { cap: 6000, label: '自定义收费抽屉/重复收费确认弹窗就绪' });
// ⚠️ 已设过收费的书会先弹「本书已经设置过收费，是否继续?」→ 点「确定」才进抽屉
//   （2026-10-26 实测：该确认层不是 arco-modal（layersAll=0），只能按正文文本+「确定」按钮找）
const again = await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const txt = document.body.innerText || '';
  if (!/已经设置过收费|已设置过收费/.test(txt)) return 'none';
  const btns = [...document.querySelectorAll('button')].filter(vis).filter(x => (x.innerText || '').trim() === '确定');
  if (!btns.length) return 'no-ok';
  const inCtx = btns.find(x => { let p = x.parentElement; for (let i = 0; i < 8 && p; i++, p = p.parentElement) { if (/已经设置过收费|已设置过收费/.test(p.innerText || '')) return true; } return false; });
  const target = inCtx || btns[btns.length - 1];
  target.click(); return 'confirmed:' + ((target.closest('[class*="modal"],[class*="dialog"],[class*="confirm"],[class*="wrapper"]') || {}).className || '').toString().slice(0, 40);
})()`);
console.error(`  重复收费确认弹窗 → ${again}`);
if (String(again).startsWith('confirmed')) await sleep(5000);
// 抽屉字段（chapters 由块外提升声明；单章=整本价格 / 多章=千字价格 KW_MULTI + 起始收费章节 NODE_MULTI，2026-11-10 三改）
const bid = picked.bid;
  // 4.2 真键入 + 两段确认（真鼠标点确认会穿透关掉二次弹窗 → JS 点确认、真点弹窗确定）
  const pos = await _sc.evalJS(`(() => {
    const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const dr = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis).find(x => !x.className.includes('footer') && !x.className.includes('header'));
    if (!dr) return null;
    const fiByLabel = lab => [...dr.querySelectorAll('[class*="form-item"]')].find(fi => {
      const l = fi.querySelector('label,[class*="form-item-label"]');
      return l && (l.innerText || '').trim() === lab;
    });
    const rect = fi => { const inp = fi && fi.querySelector('input[type="text"],input:not([type])'); if (!inp) return null; const r2 = inp.getBoundingClientRect(); return { x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) }; };
    return JSON.stringify(${chapters === 1 ? `{ total: rect(fiByLabel('整本价格')) }` : `{ kw: rect(fiByLabel('千字价格')), node: rect(fiByLabel('起始收费章节')) }`});
  })()`);
  if (!pos || pos.__err || !JSON.parse(pos)) {
    const dbg = await _sc.evalJS(`(() => {
      const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const drs = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis);
      const dr = drs.find(x => !x.className.includes('footer') && !x.className.includes('header'));
      if (!dr) return JSON.stringify({ drawers: drs.length, pageText: (document.body.innerText||'').replace(/\\s+/g,' ').slice(0, 200) });
      const labels = [...dr.querySelectorAll('[class*="form-item"]')].map(fi => {
        const l = fi.querySelector('label,[class*="form-item-label"]');
        return (l ? (l.innerText||'').trim().replace(/\\s+/g,' ') : '?') + '(' + fi.querySelectorAll('input').length + '入)';
      });
      return JSON.stringify({ text: (dr.innerText||'').trim().replace(/\\s+/g,' ').slice(0, 300), labels, inputs: dr.querySelectorAll('input').length });
    })()`);
    await die(2, `自定义收费抽屉字段读不到（book_id=${bid}）→ 停问作者\n  抽屉诊断: ${typeof dbg === 'string' ? dbg : JSON.stringify(dbg)}\n  字段定位结果: ${JSON.stringify(pos)}`);
  }
  const P = JSON.parse(pos);
  if (chapters === 1) {
    if (!P.total) await die(2, `抽屉无「整本价格」字段（book_id=${bid}，${chapters}章）→ 停问作者`);
    if (!await typeFieldByLabel('整本价格', TOTAL_PRICE, '整本价格')) await die(2, `整本价格键入落空（应为 ${TOTAL_PRICE}）→ 停问作者（禁按平台默认值提交）`);
  } else {
    // 2026-11-10 作者令三改：千字价格 KW_MULTI（抖大2/抖小2/抖超超小1）、起始收费章节恒 NODE_MULTI=6；
    //   章数<6 → 超表单上限（2~章数）→ 降为下限第 2 章（作者拍板：告警不停、不 exit 8）
    const nodeVal = nodeFor(chapters);
    if (chapters < NODE_MULTI) console.error(`  ⚠️ 起始收费章节硬编码 ${NODE_MULTI} > 该书章数 ${chapters}（表单允许 2~${chapters}）→ 按作者拍板降为第 2 章`);
    if (!P.kw || !P.node) await die(2, `抽屉无「千字价格/起始收费章节」字段（book_id=${bid}，${chapters}章）→ 停问作者`);
    if (!await typeFieldByLabel('千字价格', KW_MULTI, '千字价格')) await die(2, `千字价格键入落空（应为 ${KW_MULTI}，E段=${E段}）→ 停问作者（禁按平台默认值提交）`);
    if (!await typeFieldByLabel('起始收费章节', nodeVal, '起始收费章节')) await die(2, `起始收费章节键入落空（应为 ${nodeVal}）→ 停问作者`);
    console.error(`  多章定价：千字价格=${KW_MULTI}（E段=${E段}）起始收费章节=${nodeVal}（硬编码 ${NODE_MULTI}，该书 ${chapters} 章）`);
  }
  const readback = await _sc.evalJS(`(() => {
    const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const dr = [...document.querySelectorAll('[class*="arco-drawer"]')].filter(vis).find(x => !x.className.includes('footer') && !x.className.includes('header'));
    return dr ? JSON.stringify([...dr.querySelectorAll('input')].map(x => x.value)) : '[]';
  })()`);
  console.error(`  抽屉回读: ${readback}`);
  const markBefore = (await _sc.evalJS(`(window.__FQCAP||[]).length`)) || 0;
  const okJs = await _sc.evalJS(`(() => {
    const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
    const b = [...document.querySelectorAll('button')].filter(vis).find(x => (x.innerText || '').trim() === '确认');
    if (!b) return 'no-btn';
    b.click(); return 'js-clicked';
  })()`);
  if (okJs !== 'js-clicked') await die(2, `抽屉「确认」按钮点不到 → 停问作者`);
  let MP = null;
  for (let i = 0; i < 10 && !MP; i++) {
    await sleep(500);
    const mpos = await _sc.evalJS(`(() => {
      const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const all = [...document.querySelectorAll('[class*="modal"],[role="dialog"]')];
      const m = all.find(x => /确认保存|确定进行提交/.test(x.innerText || ''));
      if (!m) return null;
      const b = [...m.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '确定');
      if (!b) return null;
      const r2 = b.getBoundingClientRect();
      return JSON.stringify({ x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2), cls: String(m.className).slice(0, 50), mvis: vis(m), bvis: vis(b), btxt: (b.innerText||'').trim() });
    })()`);
    if (mpos && !mpos.__err) MP = JSON.parse(mpos);
  }
  if (MP) console.error(`  二次确认弹窗: ${JSON.stringify(MP)}`);
  if (!MP) await die(2, `收费二次确认弹窗未出现（book_id=${bid}）→ 停问作者`);
  _sc.netDrain(/book\/set_price/);
  await realClick(MP.x, MP.y);
  // 4.3 等写接口回包裁决（DRY=看钩子 blocked 条目；真写=钩子真实回包）
  // 2026-10-27 实修（batch-20261027-1418 三本「set_price 未发出」根因）：realClick 点弹窗「确定」偶发落空
  //   （弹窗入场动画/坐标漂移/遮罩穿透）→ 请求根本没发出。修=4s 未见 set_price 就 JS 补点弹窗「确定」一次再等。
  let spj = null, pricePayload2 = '';
  for (let i = 0; i < 60 && !spj; i++) {
    if (i === 8) {
      const jsOk = await _sc.evalJS(`(() => {
        const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        const all = [...document.querySelectorAll('[class*="modal"],[role="dialog"]')];
        const m = all.find(x => /确认保存|确定进行提交/.test(x.innerText || ''));
        if (!m) return 'no-modal';
        const b = [...m.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '确定' && vis(x));
        if (!b) return 'no-btn';
        b.click(); return 'js-clicked';
      })()`);
      console.error(`  set_price 4s 未见回包 → JS 补点弹窗确定: ${jsOk}`);
    }
    await sleep(500);
    const b = await _sc.evalJS(`(() => { const c = (window.__FQCAP || []).filter(x => /book\\/set_price/.test(String(x.u || ''))); if (!c.length) return ''; return JSON.stringify({ body: c[c.length-1].body, req: c[c.length-1].req || '' }); })()`);
    if (b && !b.__err && b) { try { const o = JSON.parse(b); spj = JSON.parse(o.body); pricePayload2 = o.req; } catch {} }
  }
  if (!spj) {
    const spHit = await _sc.netWait(/book\/set_price/, 1500); // 真写档 Network 兜底（页内钩子万一漏捕）
    if (spHit) { try { spj = JSON.parse(spHit.body); } catch {} }
    pricePayload2 = String(await _sc.evalJS(`(() => { const c = (window.__FQCAP || []).filter(x => /book\\/set_price/.test(String(x.u || ''))); return c.length ? (c[c.length - 1].req || '') : ''; })()`) || '');
  }
  if (!spj) {
    // 诊断（2026-10-27 set_price 未发出现场排障）：弹层/按钮/网络捕获快照（仅 stderr）
    console.error(`  set_price 未发出现场: ${await _sc.evalJS(`(() => {
      const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      const layers = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].map(x => ({ cls: String(x.className).slice(0,50), vis: vis(x), txt: (x.innerText||'').trim().replace(/\\s+/g,' ').slice(0,120) }));
      const btns = [...document.querySelectorAll('button')].filter(vis).map(x => (x.innerText||'').trim() + (x.disabled ? '[禁用]' : '')).slice(0, 12);
      const caps = (window.__FQCAP||[]).slice(-10).map(c => String(c.u||'').slice(-70) + ':' + (c.blocked?'BLK':'st'+c.st));
      return JSON.stringify({ layers, btns, caps }).slice(0, 2500);
    })()`)}`);
    await die(2, `set_price 未发出/未回包（book_id=${bid}）→ 停问作者（禁重跑）`);
  }
  console.error(`  set_price 回包: ${JSON.stringify(spj).slice(0, 200)}`);
  if (+spj.code !== 0) await die(2, `自定义收费写入失败: ${JSON.stringify(spj).slice(0, 220)} → 停问作者`);
  pricePayload = pricePayload2;
  console.error(`  ✅ 自定义收费已${DRY ? '（DRY 拦截，未真写）' : '写入'}: ${pricePayload}`);
// 关抽屉（若还开着）
await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const b = [...document.querySelectorAll('button')].filter(vis).find(x => (x.innerText || '').trim() === '取消');
  if (b) b.click();
  return 'ok';
})()`);
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=收费抽屉已关（可见 arco-drawer 归零，与上方抽屉判据同源）
await waitReady(async () => (await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; return [...document.querySelectorAll('[class*="arco-drawer"]')].some(vis) ? '' : 'ok'; })()`)) === 'ok', { cap: 1500, label: '收费抽屉关闭' });

// ── 5) 详情页 → 章节 item_id → 获取推广链接表单 ──
// 2026-10-28：chapter/info 裸 fetch 对 multi_version 恒空；只有详情页签名自动请求有数据
//   → 空则硬重载/带 cache-bust 重导航 ≤3 次，禁依赖裸 fetch 当主路
const detailU = `${BASE}/sale/novel/list/detail?id=${picked.bid}`;
for (let navT = 0; navT < 3 && !item_id; navT++) {
  const nu = navT === 0 ? detailU : `${detailU}&_r=${Date.now()}`;
  console.error(`  导航详情页: ${nu}`);
  _sc.netDrain(/content\/chapter\/info/);
  _sc.netDrain(/content\/book\/detail/);
  if (navT > 0) {
    await _sc.send('Page.navigate', { url: 'about:blank' });
    await sleep(400);
  }
  await _sc.send('Page.navigate', { url: nu });
  const hit = await _sc.netWait(/content\/chapter\/info/, navT === 0 ? 25000 : 20000);
  if (hit) { try { const j = JSON.parse(hit.body); const first = (j.data || [])[0]; if (first && first.item_id) item_id = String(first.item_id); } catch {} }
  if (!item_id) console.error(`  chapter/info 第 ${navT + 1} 次未取到 item_id → 重导航`);
}
{
  // genre（set_price payload 需要）取自详情接口；主路仍等签名请求，裸 fetch 仅兜底
  // 2026-10-30 RCA 根治（batch-20261030-1422-a t07 exit2「genre 未取到」实锤：set_price 已写入成功后，
  //   详情签名请求/裸 fetch **单轮未中即停问**——网络瞬时劣化或签名请求迟到即误停）→ 兜底改**重试 ≤3 次、
  //   2s 退避**（裸 fetch 自带 15s AbortSignal；第 2/3 轮先等迟到的详情签名请求再裸 fetch）；3 轮仍无才停问。
  for (let gi = 0; gi < 3 && picked.genre === undefined; gi++) {
    if (gi > 0) await sleep(2000);
    const dhit = await _sc.netWait(/content\/book\/detail/, gi === 0 ? 15000 : 8000);
    if (dhit) { try { const j = JSON.parse(dhit.body); if (j.data && j.data.genre !== undefined) picked.genre = +j.data.genre; } catch {} }
    if (picked.genre === undefined) {
      const g = await _sc.evalJS(`(async () => { try { const r = await fetch('/novelsale/distributor/content/book/detail/v1/?book_id=${picked.bid}', { credentials: 'include', signal: AbortSignal.timeout(15000) }); const j = JSON.parse(await r.text()); return String(j?.data?.genre ?? ''); } catch (e) { return ''; } })()`);
      if (g && !g.__err && g !== '') picked.genre = +g;
      else console.error(`  genre 兜底第 ${gi + 1}/3 轮未取到（${g && g.__err ? 'evalJS:' + g.__err : '响应空'}）`);
    }
  }
}
if (!item_id) await die(2, `章节 item_id 未取到（book_id=${picked.bid}，重导航3次仍空）→ 停问作者`);
if (picked.genre === undefined) await die(2, `genre 未取到（book_id=${picked.bid}）→ 停问作者`);
console.error(`  item_id（第一章）= ${item_id}  genre=${picked.genre}`);

const formBefore = (await _sc.evalJS(`(window.__FQCAP||[]).length`)) || 0;
const gotBtn = await _sc.evalJS(`(() => {
  const el = [...document.querySelectorAll('span')].find(x => (x.innerText || '').trim() === '获取推广链接' && x.children.length === 0 && x.getBoundingClientRect().width > 0);
  if (!el) return 'no-el';
  el.click(); return 'js-clicked';
})()`);
if (gotBtn !== 'js-clicked') await die(2, `详情页「获取推广链接」找不到 → 停问作者`);
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=表单容器内「回传规则」项及 .arco-select 已渲染（与下方 findOpt 判据同源）
// 2026-11-08 修（FQ_DRY 实证「回传规则『卡50』未命中（no-sel）；候选: 空」＝JS 点了按钮但表单 8s 未渲染就被放行进 findOpt，
//   被误报成模板未命中）：未就绪 → **补点「获取推广链接」+ 延长条件等待** ≤2 次；仍不渲染=显式停问（禁带病进候选核对）
const formPred = async () => (await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(vis);
  const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
  if (!cont) return '';
  const fi = [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
    const l = f.querySelector('label,[class*="form-item-label"]');
    return l && /回传规则/.test((l.innerText||'').trim());
  });
  return (fi && fi.querySelector('.arco-select')) ? 'ok' : '';
})()`)) === 'ok';
let formReady = await waitReady(formPred, { cap: 8000, label: '获取推广链接表单（回传规则项）就绪' });
for (let ft = 1; ft <= 2 && !formReady; ft++) {
  const re = await _sc.evalJS(`(() => {
    const el = [...document.querySelectorAll('span')].find(x => (x.innerText || '').trim() === '获取推广链接' && x.children.length === 0 && x.getBoundingClientRect().width > 0);
    if (!el) return 'no-el';
    el.click(); return 'js-clicked';
  })()`);
  console.error(`  获取推广链接表单未就绪 → 补点第 ${ft} 次（${re}）`);
  await sleep(1200);
  formReady = await waitReady(formPred, { cap: 12000, label: `获取推广链接表单（补点${ft}）` });
}
if (!formReady) {
  // 2026-11-08 RCA 现场取证（stderr，前缀 [FORM-DUMP]，禁混 stdout）：die(2) 前 dump 表单/容器/toast/按钮现场
  let d = {};
  try {
    const dump = String(await _sc.evalJS(`(() => {
      try {
        const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
        const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(vis);
        const boxes = all.map((el, i) => ({ i, cls: String(el.className || '').slice(0, 200), text: String(el.innerText || '').replace(/\\s+/g, ' ').slice(0, 600) }));
        let longestIdx = -1, maxLen = -1;
        all.forEach((el, i) => { const n = (el.innerText || '').length; if (n > maxLen) { maxLen = n; longestIdx = i; } });
        const lc = longestIdx >= 0 ? all[longestIdx] : null;
        let hasRetRule = false, hasSelect = false;
        if (lc) {
          const fi = [...lc.querySelectorAll('[class*="form-item"]')].find(f => {
            const l = f.querySelector('label,[class*="form-item-label"]');
            return l && /回传规则/.test((l.innerText || '').trim());
          });
          hasRetRule = !!fi;
          hasSelect = !!(fi && fi.querySelector('.arco-select'));
        }
        const toasts = [...document.querySelectorAll('[class*="toast"],[class*="notification"],[class*="message"],[class*="arco-alert"]')]
          .filter(vis).map(t => String(t.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 300)).filter(Boolean);
        let btn = [...document.querySelectorAll('span.e2e-create-promotion-btn')].find(vis)
          || [...document.querySelectorAll('span')].find(x => (x.innerText || '').trim() === '获取推广链接' && x.children.length === 0 && vis(x))
          || document.querySelector('span.e2e-create-promotion-btn');
        const be = btn ? (btn.closest('button,[disabled]') || btn) : null;
        const disabled = be ? (be.hasAttribute('disabled') ? String(be.getAttribute('disabled') ?? 'true') : 'false') : 'no-btn';
        return JSON.stringify({
          href: String(location.href), boxes, longestIdx, hasRetRule, hasSelect,
          toast: toasts.length ? toasts.join(' | ') : 'none',
          btnHtml: btn ? String(btn.outerHTML || '').slice(0, 300) : 'no-btn',
          btnDisabled: disabled,
        });
      } catch (e) { return JSON.stringify({ err: String(e) }); }
    })()`)) || '{}';
    try { d = JSON.parse(dump); } catch {}
    console.error(`[FORM-DUMP] href=${d.href ?? d.err ?? dump.slice(0, 200)}`);
    const boxes = Array.isArray(d.boxes) ? d.boxes : [];
    if (!boxes.length) console.error('[FORM-DUMP] box=none');
    for (const b of boxes) console.error(`[FORM-DUMP] box[${b.i}] cls=${b.cls} :: ${b.text}`);
    console.error(`[FORM-DUMP] longestIdx=${d.longestIdx ?? -1} hasRetRule=${!!d.hasRetRule} hasSelect=${!!d.hasSelect}`);
    console.error(`[FORM-DUMP] toast=${d.toast ?? 'none'}`);
    console.error(`[FORM-DUMP] btn.disabled=${d.btnDisabled ?? 'n/a'} btn.outerHTML=${String(d.btnHtml ?? 'n/a')}`);
  } catch (e) {
    console.error(`[FORM-DUMP] dump失败: ${String(e && e.message || e)}`);
  }
  // 2026-11-08 RCA 分支C裁决：表单 drawer 已渲染但全容器均无「回传规则」form-item（非 formPred 抢裁），带平台 toast 原文停问、禁救
  await die(2, `获取推广链接表单（回传规则项）补点 2 次仍未渲染 → 停问作者（非模板未命中，禁按 exit 4 误报；现场：表单 drawer 已渲染但无「回传规则」项；toast=${d.toast ?? 'none'}；btn.disabled=${d.btnDisabled ?? 'n/a'}）`);
}

// 5.1 模板候选核对（回传规则 / 充值模版）
// 2026-11-11 RCA 缺口②：两级 pick——① name 精确命中优先（现行为逐字不变）；② name miss 时按 wantId(=CB_ID/RC_ID)
//   匹配 option 的 value/data-*/title 属性，**仅当属性值与 id 精确相等**才点选；属性里没有该 id → 不做假兜底，走原 exit 4。
const findOpt = async (labelRe, want, wantId) => {
  const opened = await _sc.evalJS(`(() => {
    const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
    const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
    if (!cont) return 'no-cont';
    const fi = [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
      const l = f.querySelector('label,[class*="form-item-label"]');
      return l && ${labelRe}.test((l.innerText||'').trim());
    });
    const s = fi && fi.querySelector('.arco-select');
    if (!s) return 'no-sel';
    (s.querySelector('[class*="select-view"]') || s).click();
    return 'opened';
  })()`);
  if (String(opened).startsWith('no-')) return { err: opened };
  // 读弹层候选（opts/pick 同一 select-popup 判据）；2026-11-11 起同批读出 value/data-*/title 属性（只读，供 id 兜底比对，不点选不 POST）
  const readList = async () => {
    const opts = (await _sc.evalJS(`(() => {
      const pops = [...document.querySelectorAll('[class*="select-popup"],[class*="arco-select-popup"]')];
      const p = pops[pops.length - 1];
      if (!p) return '[]';
      return JSON.stringify([...p.querySelectorAll('[class*="option"],li')].map(o => {
        const text = (o.innerText||'').trim().replace(/\\s+/g,' ');
        const attrs = {};
        for (const a of (o.attributes||[])) if (a.name === 'value' || a.name === 'title' || a.name.startsWith('data-')) attrs[a.name] = a.value;
        return { text, attrs };
      }).filter(x => x.text));
    })()`) || '[]');
    let arr = []; try { arr = JSON.parse(opts); } catch { return []; }
    return Array.isArray(arr) ? arr : [];
  };
  const texts = l => (Array.isArray(l) ? l : []).map(x => (x && x.text) || '');
  // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）
  // ⚠️ 2026-11-05 同日修（14:14 exit4「roi 未命中」实锤）：原谓词「弹层 ≥1 个选项即放行」在选项**分波渲染**时过早放行——
  //   首波只出平台级 2 项（平台回传规则/不回传），账号级 roi/抖小 异步后到 → 读到半截候选 → 目标项假缺失 exit 4
  //   （同码 13:53 赢竞态成功、14:14 输竞态失败；FQ_DRY 同书复验 EXIT=0）。改谓词=**候选含目标项 want**：
  //   命中即提前继续（比原固定 2500ms 更快）；真缺失（如 C 档）等满 cap=原 2500ms 兜底，仍走原 exit 4 报候选。
  //   FQ_COND_WAIT=0 逃生位不变（回退原固定 sleep(cap) 后直接读）。
  const wantN = String(want).trim().replace(/\s+/g, ' ');
  await waitReady(async () => {
    const l = texts(await readList()); // 2026-11-11 readList 改带 attrs 对象 → 谓词取 text（判定口径逐字不变）
    return l.includes(wantN) ? 'ok' : '';
  }, { cap: 2500, label: `下拉选项含「${want}」` });
  let list = await readList();
  const pick = await _sc.evalJS(`(() => {
    const pops = [...document.querySelectorAll('[class*="select-popup"],[class*="arco-select-popup"]')];
    const p = pops[pops.length - 1];
    if (!p) return 'no-pop';
    const o = [...p.querySelectorAll('[class*="option"],li')].find(x => (x.innerText||'').trim().replace(/\\s+/g,' ') === ${JSON.stringify(want)});
    if (!o) return 'no-opt';
    o.click();
    return 'picked';
  })()`);
  if (pick !== 'picked') {
    // 失败路径重读一次：保证 exit 4 报出的候选是渲染落定后的全量（防半截列表误导排障）
    await sleep(600); list = await readList();
    // 2026-11-11 RCA 缺口①/②取证：失败即逐条落 opt+attrs 进 stderr（只读，不点选、不 POST）
    for (const x of list) console.error(`[CB-DUMP] opt=${x.text} attrs=${JSON.stringify(x.attrs || {})}`);
    // ② name miss → id 精确兜底：仅 option 属性(value/data-*/title)与 id 完全相等才点选；属性里没有该 id → 不做假兜底
    const _id = String(wantId || '').trim();
    if (_id) {
      const pickId = await _sc.evalJS(`(() => {
        const pops = [...document.querySelectorAll('[class*="select-popup"],[class*="arco-select-popup"]')];
        const p = pops[pops.length - 1];
        if (!p) return 'no-pop';
        const _wantId = ${JSON.stringify(_id)};
        for (const o of [...p.querySelectorAll('[class*="option"],li')]) {
          let hit = false;
          for (const a of (o.attributes||[])) if ((a.name === 'value' || a.name === 'title' || a.name.startsWith('data-')) && a.value === _wantId) hit = true;
          if (hit) { o.click(); return 'picked::' + (o.innerText||'').trim().replace(/\\s+/g,' '); }
        }
        return 'no-id';
      })()`);
      if (String(pickId).startsWith('picked::')) {
        console.error(`name-miss → id 兜底命中 ${String(pickId).slice('picked::'.length)}`);
        await sleep(1000);
        return { list: texts(list) };
      }
    }
    await _sc.evalJS(`document.body.click()`); await sleep(500); return { err: 'no-opt', list: texts(list) };
  }
  await sleep(1000);
  return { list: texts(list) };
};
const cbRes = await findOpt('/回传规则/', CB_NAME, CB_ID);
if (cbRes.err) await die(4, `回传规则「${CB_NAME}」未命中（${cbRes.err}）；档案 name=${CB_NAME} id=${CB_ID}`, `平台候选=${(cbRes.list || []).join(' / ')}`, '⚠ 平台侧规则疑似改名/删除（候选与档案不一致）→ 需作者后台核对规则ID，禁改 account.json 硬救');
console.error(`  回传规则=${CB_NAME} ✔ 候选: ${(cbRes.list || []).join('/')}`);
const rcRes = await findOpt('/充值模/', RC_NAME, RC_ID);
if (rcRes.err) await die(4, `充值模板「${RC_NAME}」未命中（${rcRes.err}）；档案 name=${RC_NAME} id=${RC_ID}`, `平台候选=${(rcRes.list || []).join(' / ')}`, '⚠ 平台侧规则疑似改名/删除（候选与档案不一致）→ 需作者后台核对规则ID，禁改 account.json 硬救');
console.error(`  充值模板=${RC_NAME} ✔ 候选: ${(rcRes.list || []).join('/')}`);

// 5.2 填链名（避开「批量创建」数量框，按 label 定位）
// ⚠️ 2026-10-27 实修（batch-20261027-1418 六本「链名回读不符」根因，FQ_DRY=1 现场取证实锤）：
//   链名输入框默认值=当日日期（如 "2026-10-27"），typeInto 真点击/键入偶发落空（抽屉入场动画/
//   scrollIntoView 后 rect 漂移）→ 框里留着默认日期，旧回读 ["1","2026-10-27"]＝[批量创建, 未覆盖的链名框]。
//   修=滚动后等 500ms 重取坐标 + 键入后按 label 直读校验 + 不符重键 ≤3 次；回读扫全部可见容器 input+textarea。
const findNamePt = async () => {
  await _sc.evalJS(`(() => {
    const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
    const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
    const fi = cont && [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
      const l = f.querySelector('label,[class*="form-item-label"]');
      return l && /推广链名称|链接名称|名称/.test((l.innerText||'').trim());
    });
    const inp = fi && fi.querySelector('input');
    if (inp) inp.scrollIntoView({ block: 'center' });
    return 'ok';
  })()`);
  await sleep(500); // 等滚动/抽屉入场动画停稳再取坐标（rect 漂移=点击落空根因）
  return _sc.evalJS(`(() => {
    const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
    const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
    if (!cont) return null;
    const fi = [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
      const l = f.querySelector('label,[class*="form-item-label"]');
      return l && /推广链名称|链接名称|名称/.test((l.innerText||'').trim());
    });
    const inp = fi && fi.querySelector('input');
    if (!inp) return null;
    const r2 = inp.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) });
  })()`);
};
const NAME_VAL_JS = `(() => {
  const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
  const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
  const fi = cont && [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
    const l = f.querySelector('label,[class*="form-item-label"]');
    return l && /推广链名称|链接名称|名称/.test((l.innerText||'').trim());
  });
  const inp = fi && fi.querySelector('input');
  return inp ? inp.value : null;
})()`;
// 诊断（2026-10-27）：表单容器/输入清单快照（仅 stderr，不影响契约）
console.error(`  表单诊断: ${await _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')];
  const cands = all.map((a,i) => ({ i, cls: String(a.className).slice(0,60), vis: vis(a), len: (a.innerText||'').length }));
  const cont = all.slice().sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
  const ins = cont ? [...cont.querySelectorAll('input,textarea')].map(x => ({ tag: x.tagName, v: x.value, cls: String(x.className).slice(0,40), ph: String(x.placeholder||''), vis: vis(x) })) : [];
  return JSON.stringify({ cands, ins }).slice(0, 1800);
})()`)}`);
let namePt = await findNamePt();
if (!namePt || namePt.__err) await die(2, `链名输入框定位失败 → 停问作者`);
let typedVal = null;
for (let a = 1; a <= 3; a++) {
  // 清残留 select 弹层：**仅当弹层真开着**才按 Esc——盲按 Esc／body.click 会把「新建推广链」抽屉一起关掉（2026-10-27 DRY 实证）
  const popOpen = await _sc.evalJS(`(() => [...document.querySelectorAll('[class*="select-popup"],[class*="arco-select-popup"]')].some(x => x.getBoundingClientRect().width > 0))()`);
  if (popOpen === true) {
    await _sc.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 27, key: 'Escape' });
    await _sc.send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 27, key: 'Escape' });
    await sleep(300);
  }
  namePt = await findNamePt();
  if (!namePt || namePt.__err) break;
  // JS 聚焦链名框 + 键盘全选/键入（不依赖坐标点击＝根治「点击落空/落进 select 搜索框」一类）
  const focusRes = await _sc.evalJS(`(() => {
    const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
    const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
    const fi = cont && [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
      const l = f.querySelector('label,[class*="form-item-label"]');
      return l && /推广链名称|链接名称|名称/.test((l.innerText||'').trim());
    });
    const inp = fi && fi.querySelector('input');
    if (!inp) return 'no-input';
    inp.focus();
    return document.activeElement === inp ? 'focused' : 'focus-failed';
  })()`);
  if (focusRes !== 'focused') { console.error(`  链名框聚焦失败（${focusRes}）→ 重试`); continue; }
  await typeIntoFocused(LINK_NAME);
  typedVal = await _sc.evalJS(NAME_VAL_JS);
  if (String(typedVal) === LINK_NAME) break;
  console.error(`  链名键入未落（第 ${a} 次，读回=${JSON.stringify(typedVal)}，该框默认值=当日日期）→ 清弹层重键`);
}
console.error(`  链名键入核对: ${JSON.stringify(typedVal)}`);
// 二修（2026-10-27）：受控值强制同步——DOM 值≠表单状态时提交会取默认日期（=当日日期），
//   原生 value setter + input/change 冒泡把 React 受控值钉成 LINK_NAME
const syncVal = await _sc.evalJS(`(() => {
  const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
  const cont = all.sort((a, b) => (b.innerText||'').length - (a.innerText||'').length)[0];
  const fi = cont && [...cont.querySelectorAll('[class*="form-item"]')].find(f => {
    const l = f.querySelector('label,[class*="form-item-label"]');
    return l && /推广链名称|链接名称|名称/.test((l.innerText||'').trim());
  });
  const inp = fi && fi.querySelector('input');
  if (!inp) return 'no-input';
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  if (set) set.call(inp, ${JSON.stringify(LINK_NAME)});
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return inp.value;
})()`);
console.error(`  链名受控值同步: ${JSON.stringify(syncVal)}`);
// 诊断（仅 stderr）：焦点/文本残留点快照
console.error(`  键入终态诊断: ${await _sc.evalJS(`(() => {
  const act = document.activeElement;
  const holders = [...document.querySelectorAll('input,textarea')].filter(x => (x.value||'').indexOf(${JSON.stringify(LINK_NAME)}) >= 0).map(x => ({ cls: String(x.className).slice(0,40), ph: String(x.placeholder||'') }));
  return JSON.stringify({ active: act ? act.tagName + ':' + String(act.className).slice(0,30) : null, holders }).slice(0, 800);
})()`)}`);
// 硬闸（二修）：链名框现值必须=LINK_NAME，不符即停问——禁用「全容器扫文本」放行
//   （键入落进 select 搜索框等残留文本=假过，实证 batch-20261027-1504 三本提交了默认日期「2026-10-27」）
const nameFinal = await _sc.evalJS(NAME_VAL_JS);
console.error(`  链名回读: ${JSON.stringify(nameFinal)}`);
if (String(nameFinal) !== LINK_NAME) await die(2, `链名回读不符（应为 ${LINK_NAME}，实际 ${JSON.stringify(nameFinal)}）→ 停问作者`);

// 5.3 点「确定」→ 截建链回包（无二次弹窗，实测直接 POST）
// 二修（2026-10-27）：确定限定在含「推广链名称」的表单容器内点击（防误点别层确定）＋3s 未发请求补点一次
_sc.netDrain(/promotion\/create/);
const clickCreateOk = () => _sc.evalJS(`(() => {
  const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  const conts = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(vis).filter(x => /推广链名称/.test(x.innerText || ''));
  const found = [];
  for (const c of conts) for (const b of c.querySelectorAll('button')) if (vis(b) && (b.innerText || '').trim() === '确定') found.push(b);
  const uniq = [...new Set(found)];
  const b = uniq[0] || [...document.querySelectorAll('button')].filter(vis).find(x => (x.innerText || '').trim() === '确定');
  if (!b) return 'no-btn';
  b.click(); return 'js-clicked';
})()`);
console.error('[stage] create');
let ok2 = await clickCreateOk();
if (ok2 !== 'js-clicked') await die(2, `建链表单「确定」按钮点不到 → 停问作者`);
{
  // 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=建链 POST 已截获（与下方 fired 判据同源）
  await waitReady(async () => (await _sc.evalJS(`(() => (window.__FQCAP||[]).some(x => /promotion\\/create/.test(String(x.u||''))) ? 'ok' : '')()`)) === 'ok', { cap: 3000, label: '建链 POST 发出' });
  const fired = await _sc.evalJS(`(() => (window.__FQCAP||[]).some(x => /promotion\\/create/.test(String(x.u||''))) ? 'fired' : 'none')()`);
  if (fired !== 'fired') {
    console.error(`  建链确定 3s 未发请求 → 补点一次（误点别层/校验拦下）`);
    ok2 = await clickCreateOk();
    console.error(`  补点结果: ${ok2}`);
  }
}
// 调试：点确定后的弹层/提示/按钮态
// 2026-11-05 提速：固定 sleep→条件等待（cap=原时长，兜底等价旧行为）——谓词=建链请求已带非空回包体（回包体字段与下方 crj 截获同源）
await waitReady(async () => (await _sc.evalJS(`(() => (window.__FQCAP||[]).some(x => /promotion\\/create/.test(String(x.u||'')) && x.body) ? 'ok' : '')()`)) === 'ok', { cap: 2500, label: '建链回包落定' });
console.error(`  确定后现场: ${await _sc.evalJS(`(() => {
  const all = [...document.querySelectorAll('[class*="modal"],[class*="drawer"],[role="dialog"]')].filter(x => x.getBoundingClientRect().width > 0);
  const btns = [...document.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0).map(x => (x.innerText||'').trim() + (x.disabled ? '[禁用]' : '')).filter(Boolean).slice(0, 12);
  const toasts = [...document.querySelectorAll('[class*="message"],[class*="toast"],[class*="notification"]')].map(x => (x.innerText||'').trim().replace(/\\s+/g,' ')).filter(Boolean).slice(0, 5);
  return JSON.stringify({ layers: all.map(x => (x.innerText||'').trim().replace(/\\s+/g,' ').slice(0, 120)), btns, toasts });
})()`)}`);
// crj/createPayload 已在循环外声明（break 后回查段要读）
if (DRY) {
  for (let i = 0; i < 40 && !crj; i++) {
    await sleep(500);
    const b = await _sc.evalJS(`(() => { const c = (window.__FQCAP || []).filter(x => x.blocked && /promotion\\/create/.test(String(x.u || ''))); if (!c.length) return ''; return JSON.stringify({ body: c[c.length-1].body, req: c[c.length-1].req || '' }); })()`);
    if (b && !b.__err && b) { try { const o = JSON.parse(b); crj = JSON.parse(o.body); createPayload = o.req; } catch {} }
  }
} else {
  const hit = await _sc.netWait(/promotion\/create/, 40000);
  if (hit) { try { crj = JSON.parse(hit.body); } catch {} }
  createPayload = String(await _sc.evalJS(`(() => { const c = (window.__FQCAP || []).filter(x => /promotion\\/create/.test(String(x.u || ''))); return c.length ? (c[c.length - 1].req || '') : ''; })()`) || '');
}
if (!crj) await die(2, `建链请求未发出/未回包 → 停问作者（禁盲目重跑）`);
console.error(`  建链回包: ${JSON.stringify(crj).slice(0, 260)}`);
if (+crj.code === 5000 && candIdx + 1 < allCands.length) {
  console.error(`  ⚠️ create 5000（book_id=${picked.bid}）→ 换下一副本重试`);
  // 关可能还开着的抽屉
  await _sc.evalJS(`(() => { const vis = el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0; for (const b of [...document.querySelectorAll('button')].filter(vis)) { const t = (b.innerText||'').trim(); if (t === '取消' || t === '关闭') { let p = b.parentElement; let hit = false; for (let i = 0; i < 6 && p; i++, p = p.parentElement) { if (/新建推广链|推广链名称/.test(p.innerText||'')) { hit = true; break; } } if (hit) { b.click(); return 'closed'; } } } return 'none'; })()`);
  await sleep(1200);
  continue RETRY_CAND;
}
if (+crj.code !== 0) await die(2, `建链失败: ${JSON.stringify(crj).slice(0, 240)} → 停问作者`);
console.error(`  建链 payload: ${createPayload}`);
break RETRY_CAND;
} // end RETRY_CAND

console.error('[stage] verify');
// ── 6) 回查裁决：推广链明细按链名取 promotion_id / promotion_url ──
let fg = String(crj?.data?.promotion_id || '');
let promoUrl = String(crj?.data?.promotion_url || '');
if (DRY) {
  console.error(`  【DRY 档】跳过回查（链未真建）；建链 payload: ${createPayload}`);
} else {
  await _sc.send('Page.navigate', { url: `${BASE}/sale/data/promote?book_name=${encodeURIComponent(BOOK)}&begin_date=&end_date=&scene=0&page_index=0&page_size=20` });
  let ov = null;
  for (let a = 0; a < 4 && !ov; a++) {
    const hit = await _sc.netWait(/promotion_overview/, 25000);
    if (hit) {
      try {
        const j = JSON.parse(hit.body);
        const mine = (j.data || []).filter(r => String(r.promotion_name || '') === LINK_NAME);
        if (mine.length) ov = mine[mine.length - 1];
      } catch {}
    }
    if (!ov) {
      // 索引延迟 → 点「搜索」再逼一轮
      _sc.netDrain(/promotion_overview/);
      await _sc.evalJS(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '搜索'); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()`);
      await sleep(2000);
    }
  }
  if (!ov) {
    // 建链回包里若有 promotion_id，作为兜底真值（回查仍未命中时用它并告警）
    const fgc = String(crj?.data?.promotion_id || crj?.data?.id || '');
    const urlc = String(crj?.data?.promotion_url || '');
    if (fgc && urlc.startsWith('pages/')) {
      console.error(`  ⚠️ 回查未命中，采用建链回包真值 promotion_id=${fgc}（请人工在后台核对该链存在）`);
      fg = fgc; promoUrl = urlc;
    } else {
      await die(2, `建后回查未命中链名「${LINK_NAME}」→ 停问作者（禁重跑，防重复建链）`);
    }
  } else {
    fg = String(ov.promotion_id || '');
    promoUrl = String(ov.promotion_url || '');
    console.error(`  回查命中: promotion_id=${fg} url=${String(promoUrl).slice(0, 60)}…`);
  }
}

// ── 7) 固定口径校验 + 产物 ──
if (!DRY && !promoUrl.startsWith('pages/')) await die(2, `推广链接不是 pages/ 开头（实得 ${String(promoUrl).slice(0, 80)}）→ 停问作者`);
if (!DRY && !/^1879/.test(fg)) console.error(`⚠️ 推广ID 非 1879 段（${fg}）——照实上报，不停`);
const namingCode = `【T${OPERATOR}-B${ncBook(BOOK)}-P番茄-PF中短-E${E段}-FG${fg || 'DRY'}】`;
const handoff = {
  ...(HANDOFF_IDENTITY ? { 账户档身份: HANDOFF_IDENTITY } : {}),
  书名: BOOK, 库书名: picked.row.book_name, 命名码: namingCode,
  推广ID: fg, 推广链接: promoUrl,
  首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER,
  书籍id: picked.bid, item_id, 章节数: picked.chapters, genre: picked.genre,
  收费: picked.chapters === 1 ? { 模式: '整本', 整本价: TOTAL_PRICE, 阅读百分比: '保持现值' } : { 模式: '章节', 起始收费章节: nodeFor(picked.chapters), 千字价格: KW_MULTI, 说明: '2026-11-10 三改：千字按E段(抖大2/抖小2/抖超超小1)、起始收费硬编码6(章数<6降第2章)' },
  回传规则: CB_NAME, 充值模板: RC_NAME, 媒体渠道: '巨量引擎',
  链名: LINK_NAME, 应用: { appType: app.app_type, appId: app.app_id, distributorId: app.distributor_id },
  DRY, set_price_payload: pricePayload, create_payload: createPayload,
  采集于: new Date().toISOString(),
};
const hf = HF;
if (DRY) {
  console.error(`  【DRY 档】不落 handoff（防污染 30min 防重判据）；内容: ${JSON.stringify(handoff).slice(0, 400)}…`);
} else {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(hf, JSON.stringify(handoff, null, 2));
  console.error(`  handoff → ${hf}`);
}
console.error(`✅ 番茄一阶段建链${DRY ? '（DRY 未真写）' : '完成'}（FG=${fg || 'DRY'} 链=${LINK_NAME} 收费=${picked.chapters === 1 ? '整本' + TOTAL_PRICE : `第${nodeFor(picked.chapters)}章起·千字${KW_MULTI}`}）`);
console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: fg, 推广链接: promoUrl, 首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER }));
await die(0);
