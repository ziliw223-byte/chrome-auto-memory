// 创量第四阶段·新建智擎项目跑手（策略修复优化版）—— 2026-10-12 作者计划定稿
//
// 流程（跑手全程，到保存策略为止；素材/预览/提交不参与）：
//   0. 导航创编页 /promotion/ad/toutiao-oc/batch
//   1. 「选择策略」→ 选平台模板「<平台>8910」→ 确定   【FIX 段一键填】
//   1b. 微信小程序×平台一致性校验：模板小程序必须==平台映射值，不符阻断禁跳过
//   1c. 投放面板按模式配置：常规=稳定成本/99999/固定出价28（断言）；nobid=最大转化/100（写入，出价禁编辑）
//   2. 账户号码：引擎号已预生成在模板内（selectAccountList 保留模板原值，不再选号）
//   3. 商品：投放内容抽屉 → 商品（组织账户/商品库）→精确名选本书（1:1，禁跨平台）
//   4. 抖音号：按映射表选号（常规=抖1~抖5 五号；nobid=抖1 单号）
//      —— 取消「多账户刷新」前置（引擎号已预关联抖音账号），取消「仅看未使用抖音号」勾选即可选
//   5. 投放内容抽屉「确认」
//   6. 路径参数：来源=手动填写（禁关联组件）→ 分配方式=按商品 →「快捷配置」一次填 N 行
//   7. 命名码：名称模版 = [NB+]命名码+<日期><时分秒><当日标号>
//   8. 基础信息抽屉「确认」
//   9. 「保存策略组」→ 卡片选「存为新策略」→ 策略名称=常规+平台+书名（**2026-11-05 作者令：常规与 NB 策略名平台名称一律写全**） / <标签>+平台+书名（CL_TAG 老书|泛测 时）/ NB+平台+书名（点众双槽再加 `-槽A`/`-槽B` 后缀）→ 保存（**同名 防重窗内 → exit 9 停问〔NB=30min／常规=12h，2026-11-05〕；超窗 → 放行新建同名，续号已废除**）
//  10. 落台账 cl-strategy-ledger.json。素材/预览/提交 = 人工段，跑手勿碰
//
// 用法：node runner/cl-run4.mjs "<命名码>" ["路径参数值"]
//   例：node runner/cl-run4.mjs "【T汪自立-B书名-P点众-PF中短-E微大-FG614822125】" "pages/novelPluginRead/..."
//   兼容旧签名（dz-run1 链内）：node runner/cl-run4.mjs "书名" "FG推广ID" ["路径参数值"]（**必须显式 CL_PLATFORM**——2026-10-16 防呆：旧缺省=点众曾致七猫书存错模板，现缺省即 exit 2；日常一律推荐命名码签名，P 段自动解析）
// ENV：
//   CL_MODE=regular|nobid    投放模式（缺省 regular；nobid=NB 前缀+最大转化/100）
//   CL_TAG=老书|泛测          2026-10-23 书单行标签：策略名改 <标签><平台><书名全称>（如 老书点众xxx）；
//                            不传=常规<平台><书名全称>。只改策略名，命名码/模板/端口/商品库/抖音号全不变；
//                            nobid 档忽略标签（恒 NB+平台+书名，2026-11-05 起平台名写全）。V3 批由网关逐本注入（书单行尾标签 → task.tag）
//   CL_PLATFORM=...          平台名（旧签名时指定；命名码解析时以命名码为准）
//   CL_PORT=9225             创量实例端口
//   CL_PRODUCT_ID=...        商品 ID（推荐给定；同名商品多 ID 时以此为准）
//   CL_STRATEGY=...          策略模板名覆盖（缺省=<平台>8910）
//   CL_LINK=...              路径参数值（未给且 CLI 无参则报错退出）
//   CL_SKIP_NAV=1            已在创编页
//   CL_NO_SAVE=1             做完 VAR 不保存策略组（预演）
//   CL_EBPID/CL_LIB_ID       组织/商品库覆盖（缺省读 tmp/ocean-env.json）
//
// 取数口径（2026-10-12 计划定稿）：
//   平台→模板名：宜阅8910/点众8910/七猫8910/掌阅8910（精确匹配；2026-10-14 作者明令全平台模板改名 <平台>8910，原 <平台>457 作废）；引擎号已预生成在各模板内
//   平台→小程序（A/B 分档 2026-10-16，真源 account.mjs MINIAPP）：A=指梦宜倾/亭亭悦读/豌豆阅读/夏叶书楼/栀清短篇/跃雾小说/悬镜看书；B=阅乡书文/翰墨书城/豌豆阅读/墨影故事会/茯神草阅读/跃雾小说/御览看书（模板小程序不符即阻断）
//   ⛔ 2026-11-02 作者令：七猫 A/B 全换 豌豆阅读、番茄 A/B 全换 跃雾小说（原 子御读书/渐吾/椰辰读读 作废）
//   抖音池（2026-10-22 作者令扩九=绑定 19 号中的前九；**2026-10-23 作者令「将原本的九个改成5个」→ 收缩为现九单前五**，
//     探针 cl-douyin-probe.mjs 零写入实测 A 9225/B 9265 名单一致、risk 全清）：
//     抖1=爱逗阅文(909344833)（2026-11-02 已改名爱逗漫剧吧，aweme_id 909344833 不变）｜抖2=初始故事栈(46078598500)｜抖3=京梦推文(1189346645)｜抖4=一初故事馆(xjjc888)｜抖5=指梦短篇(30957390598)
//     （原抖6~抖9＝巨蛋阅读(74750339396)/明月动漫(66808325918)/一百分漫剧(yibaifenMJ)/霓虹动漫(60349999821)，2026-10-23 起退出常规名单）
//   缺省单号（2026-10-24）：A=抖1 爱逗阅文（2026-11-02 已改名爱逗漫剧吧，aweme_id 909344833 不变）｜**B=抖4 一初故事馆（2026-10-28 作者令）**｜C=时间秋2（2026-10-26）。状态检测 queryAwemeRisk，异常/下线阻断+告警
//   ⚠️ 项目数=账户数×抖音号数：常规 3×5=15/策略（旧 3×9=27、3×4=12），素材人工段量随之减少
//   路径参数 = 逐书动态值（CLI/CL_LINK 传入）；四平台取数 SOP 见 cl-stage4.json
//   策略命名：常规=常规+平台+书名（**2026-10-23 作者令**：书单行标 `老书`/`泛测` → 改 <标签><平台>+书名，便于作者在创量按前缀筛选；规则真源 nc.mjs clStrategyName）；nobid=NB+平台+书名（不吃标签；**2026-11-05 作者令：常规与 NB 策略名平台名称一律写全**）；**点众双槽**：dz-run1 传 `CL_NAME_SUFFIX=-槽A/-槽B` 追加在名尾；**同名冲突 → 防重窗（2026-11-01 作者令：窗内 → exit 9 停问；超窗 → 放行直接新建同名不改名不续号；2026-11-05 作者令：NB 窗 12h→30min、常规仍 12h；2026-10-31 废除 v2/v3 续号：续号=掩盖重复建策略的逃跑路线）**
//   命名模板：常规=命名码+<日期><时分秒><当日标号>；nobid=NB+命名码+<日期><时分秒><当日标号>
//   面板：常规=稳定成本/日预算99999/固定出价28（B 档=10，2026-10-16 作者令「就按10跑」，四模板 4/4 一致）；nobid=最大转化/日预算100（2026-11-13 作者令由 300 改硬编码 100；出价输入禁用）
//
// 历史基线（2026-10-08 UI 全链首跑）：书=此后山长，不候归人 FG=605230103。旧模板「点众常规」已废弃。
//
// UI 坑（实现已消化，改动前先读）：
//   1. 抽屉切换/关闭丢未确认字段 → 每段抽屉填完立即「确认」
//   2. 残留层挡点击：.el-loading-mask / .el-dialog__wrapper.dialog-fade-leave / 卡在 enter 的全屏 wrapper
//      → cleanupOverlays()；命中被挡时把挡层 pointer-events:none
//   3. el-checkbox 合成 click 不粘 → 必须真实鼠标；但账户弹窗 checkbox 被空层压死 → 直改 Vue
//      AccountSelectDialog.selectAccountList.push(row)
//   4. 文本输入：先 focus + native setter 清空 + input 事件，再 Input.insertText（Cmd+A 选全无效）
//   5. 「更改」有两个按钮（策略/媒体账户）；「快捷配置」后弹「快捷配置（按商品）」独立弹窗
//   6. 弹窗「确定」后常残留，再关一次；摘要回读为准
//   7. 行文本取 textContent；zsh 双引号内 $ 会被 shell 展开，Vue 表达式走脚本文件

import { mediaIds, selectedPool } from './l8-media-pool.mjs';
import { spawnSync } from 'node:child_process';
import { createSaveState } from './l4-save-state.mjs';
import { openRecoveryStore, strategyFingerprint } from './l4-recovery-store.mjs';
import { configureOrange } from './cl-orange-landing.mjs';
import { buildRuntimeFixture } from './cl-runtime-fixture.mjs';
import { submitState, submitFailure } from './l4-submit-state.mjs';
import { resolveTemplate, assertTemplateStructure } from './template-binding.mjs';
import { setStrategyVariant } from './acc-set-strategy.mjs';
import { materializeSetPool } from './acc-set-pool.mjs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import fs from 'node:fs';
import { ncBook, normClTag, clStrategyName, clVariants } from './nc.mjs';
import { readRunContext } from './acc-set-context.mjs';
import { holder, edan, goodsLib, MINIAPP, acc, envBFile, portOf, tplPrefix, miniappMap, isT1, tier, clTplOf, miniappIidOf, clMiniappNbOf, assertDNotRunning, HOLDER, accountForPort, mobgiCfgName } from './account.mjs'; // A/B 双账号 2026-10-16；2026-10-21 一类档（模板名/商品库/小程序按档取）；D 守卫 2026-10-23；2026-10-24 三模板 clTplOf；2026-10-26 HOLDER=T段白名单真源；2026-11-12 RCA 身份闸取凭据名
import { apOr, customerMode } from './account-params.mjs'; // 2026-01-08 PACKAGE-DESIGN T7：account.json 客户档案覆盖层（出价/预算基线）；2026-11-10 加 customerMode=C·NB 轮换扩三客户机
import { l1Miniapp, l4MiniappMatches } from './l1-params.mjs'; // 2026-11-02 T0 修订：L4 小程序直读 L1 三参数真源 l1-params.json（与 L1 同一份数据；文件缺失/非A·B/frozen → null 落回硬编码零变化）
import { claim as accClaim, preview as accPreview, claimCycle as accClaimCycle, previewCycle as accPreviewCycle } from './cl-acc-rotate.mjs'; // 2026-11-10 作者令：C·NB 模板媒体账户轮换账本（一账户一策略、表序发放）；2026-11-14 +Cycle 复用循环（档 nbMode=reuse）
import { bSetOf } from './acc-sets.mjs'; // 2026-11-14 B·常规投放账户档：CL_ACC_SET=bid-N → 档池前50 注入 + 策略名 nameTag（bid-1/无 env=现行为）
import { runnerClHttp } from './cl-http.mjs';
import { probeRenderer, hardRestartPort, machineSnapshot, diagCdp } from './cdp-heal.mjs'; // 2026-11-07 根治 cdp-send-timeout：开跑前就绪闸 + 超时判因（只读探针/自愈，零平台分支）
const emitSaveState = createSaveState();
const reportSaveState = (state,id='',stage='') => {
  if(process.env.CL_RECOVERY_ID && !(process.env.CL_RECOVERY_ACTION && state==='not-sent')) {
    const store=openRecoveryStore(),record=store.read(process.env.CL_RECOVERY_ID);
    record.result={...record.result,saveState:state,strategyId:String(id||record.result?.strategyId||''),saveStage:stage,autoSubmit:record.input.opt.autoSubmit};store.write(record);
  }
  return emitSaveState(state,id,stage);
};
reportSaveState('not-sent', '', 'init');
assertDNotRunning('cl-run4'); // D 未回填 → exit 4（禁用 A 的商品库/模板主体/小程序跑 D）
// ---------- A. 输入解析（命名码优先，兼容旧签名） ----------
// 2026-10-26 T 段白名单改从 HOLDER 真源生成：旧硬编码 (?:汪自立|向子龙) 撞 C=T王伟（batch-20261026-1752 L4
//   l4:exit2:命名码格式不符；L1-L2 已绿 FG 644963905）；D 回填 HOLDER.D 后自动生效，禁散装硬编码
const runPreset = readRunContext()?.entry.deliveryPreset;
const allowedHolders = runPreset ? [runPreset.operatorName] : Object.values(HOLDER).filter(Boolean);
const NC_RE = new RegExp(`^(?:NB)?【T(?:${allowedHolders.map(name => String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})-B(.+)-P(.+)-PF(.+)-E(.+)-FG(.+)】$`); // 组序不变；2026-10-24 容忍前缀 NB
const arg1 = process.argv[2] || '';
const arg2 = process.argv[3] || '';
const arg3 = process.argv[4] || '';
let BOOK = '', PLATFORM = process.env.CL_PLATFORM || '', FG = '', NC_INPUT = '';
if (arg1.startsWith('【') || arg1.startsWith('NB【')) { // 2026-10-24 含NB变体的行命名码带 NB 前缀，同样走命名码签名
  const m = arg1.match(NC_RE);
  if (!m) { console.error('命名码格式不符: 【T汪自立-B书名-P平台-PF档位-E量级-FG推广ID】'); process.exit(2); }
  NC_INPUT = arg1; BOOK = m[1]; PLATFORM = m[2]; FG = m[5];
  var LINK = arg2 || process.env.CL_LINK || '';
} else {
  // 旧签名防呆（2026-10-16 作者令「跑手不应该会出错」）：平台禁隐式缺省（曾致七猫书误用点众模板存错策略 33725）。
  //   唯一旧签名调用方=dz-run1（点众链，已显式传 CL_PLATFORM=点众）；池子=命名码签名不受影响；其它一律显式或改命名码。
  if (!PLATFORM) { console.error('旧签名须显式平台：传 CL_PLATFORM=<平台>，或改用命名码签名（P 段自动解析，推荐）'); process.exit(2); }
  BOOK = arg1; FG = arg2;
  var LINK = arg3 || process.env.CL_LINK || '';
}
// 2026-10-19 作者定名：平台=边锋（原名掌心作废）→ 旧命名码 P段「掌心」归一化为「边锋」，
//   使 NC_BASE/MINIAPP_MAP/TPL_PREFIX 全链只认一个键（新码 P 段直接就是边锋）。
if (PLATFORM === '掌心') PLATFORM = '边锋';
// ── 2026-10-24 作者令：策略变体（CL_VARIANT=橙子|常规|NB）────────────────────────────
//   池按书单行关键词（常规+橙子 / NB+常规+橙子 / NB，真源 nc.mjs clVariants）逐变体 spawn 本跑手：
//   变体决定 ① 模板（account.CL_TPL）② 模式（NB=nobid：最大转化/100 + 策略名 NB<平台><书名>〔2026-11-05 起带平台〕）③ 策略名前缀
const VARIANT = String(process.env.CL_VARIANT || '').trim();
if (VARIANT && !['橙子', '常规', 'NB'].includes(VARIANT)) { console.error(`STOP: CL_VARIANT 只认 橙子|常规|NB（收到 "${VARIANT}"）`); process.exit(2); }
// ── 2026-11-03 作者令「L4 逻辑更改：拿到 L1 参数直传 L4 模板中生成策略即可；商品也用模板预绑」────────
//   ZERO_RW（零改写档）= A/B 账号的常规路径：① 不同步/不轮询选商品行——直接用模板预绑 selectedProducts；
//   ② 不查 getIesAccountSearch/不查风险——直接用模板预绑 selectedAwemes；③ 小程序不一致不再改写（停问）；
//   ④ 仍直传 L1 参数（命名码/推广链接→microLink、策略名、标签）。C/D 不在 L2 冻结范围 → 恒走旧全量选行选号路；
//   NB（VARIANT=NB）不走本档（A/B NB 由池分派 cl-std-nb；手跑 B NB 维持旧选行路 → 库无书即停问，NB 先不管·作者令）。
//   撤销本档=删本常量相关分支即可（各分支都有旧路 else 兜底，零结构性依赖）。
//   **2026-11-04 逃生位 `CL_ZERO_RW=0`**：L4 网页（panel /api/l4，A 侧「商品×抖音号」组合分配）需要走回
//     旧全量选行选号路（吃 CL_PRODUCT_ID/CL_DOUYIN/CL_LIB_ID=漫剧库）→ 传 0 即关零改写档；
//     不传 / 传其它值 = 逐字节旧行为（V3 池零扰动）。
const ZERO_RW = process.env.CL_ZERO_RW !== '0' && !process.env.CL_BOUND_AWEME_ID && (acc() === 'A' || acc() === 'B') && VARIANT !== 'NB';
// ── 2026-11-10 作者令「NB 的 L4 入库需要一个账号选择的过程；在拿到参数准备填入模版之前，模版中的账号也需要轮换」──
//   NB 账户轮换档（只轮 NB、常规不动）：每条 NB 策略在填参前把模板预绑媒体账户换成
//   轮换账本（runner/cl-acc-rotate.mjs；C 池 assets/c-nb-rotate-accounts.json 310 个「鹏市新-超超小-w-N」）
//   按表序发放的下一个账户——一个账户一个策略、全局唯一、用尽停问禁回落模板账户。
//   **2026-11-10 作者令「同样应用在三个客户机」**：ROTATE 判据扩 customerMode（account.json 存在）——
//   客户机走通用池 assets/nb-rotate-accounts.json（徐丹妮300/谢雨洁260/文海燕300 逐机分发）+ 台账 tmp/cl-acc-rotate.json。
//   **2026-11-10 作者令「A侧…账户也照样轮换」**：A·NB 并入 ROTATE——池 assets/a-nb-rotate-accounts.json
//   （300 个「鹏市新-超超小-zl-N」，源=作者微信表 汪自立.xlsx）+ 台账 tmp/cl-acc-rotate-a.json（cl-acc-rotate 按 ACCOUNT 分流）。
//   换号机制=API 主路替换 selectAccountList（弹窗同数据源 Media/Account/getList 按 advertiser_id 精确取行，
//   零写入探针 runner/tmp/cl-acc-rotate-probe.mjs 2026-11-10 实测：UI 弹窗「更改」换号至 w-1 摘要回读 ok、
//   轮换账户 getIesAccountSearch(refresh_cache:1) 绑定 18 号池全齐）；回查段硬校验策略 selectAccountList。
//   逃生位：CL_ACC_ROTATE=0 关轮换（回模板预绑账户）；CL_ACC_ID=<advertiser_id> 直点指定账户（不进账本）；
//   CL_ACC_SET=cid-1|cid-2 选池组（2026-11-13 双池，仅 C；缺省 cid-1，见 cl-acc-rotate 规则 6）；
//   CL_ACC_SET=bid-N/nbid-N 选 B·投放账户档（2026-11-14 作者令「用户自主增加投放账户」，acc-sets.mjs 注册表）。
// ── 2026-11-14 B·投放账户档 v2（作者令八条改版；沿 C STD_ROTATE / A·NB ROTATE 同机制）────
//   std：B + 常规 + CL_ACC_SET=注册自建档 bid-N → selectAccountList 换成档池**整池**（作者令「有几个上几个、不硬性要求50」）；
//   nb ：B + NB + CL_ACC_SET=nbid-N → 池用法随档 nbMode（2026-11-14 作者令两选项）：rotate=沿 NB 轮换（一策略一账户，
//        cl-acc-rotate claim、用尽停问）／reuse=claimCycle 表序循环（单账户可建多策略、永不池尽）；池文件由本文件物化；
//   bid-1 / 无 env / 未注册 id → 不进 = 现行为（std=模板预绑、nb 走旧版 cl-std-nb 不经本文件）。
//   ⚠️ 本块必须定义在 ROTATE 之前（ROTATE 判据引用 NB_ROT_B，const TDZ 会炸模块加载）。
const B_SET_PICK = (['A', 'B', 'C'].includes(acc()) && process.env.CL_ACC_ROTATE !== '0'
  && process.env.CL_ACC_SET) ? bSetOf(process.env.CL_ACC_SET, acc()) : null;
const B_SET_RAW = B_SET_PICK && !B_SET_PICK.builtin ? B_SET_PICK : null;
const B_SET = B_SET_RAW ? (
  (B_SET_RAW.chain === 'std' && VARIANT === '常规') ? B_SET_RAW
  : (B_SET_RAW.chain === 'nb' && VARIANT === 'NB') ? B_SET_RAW
  : (() => { throw new Error(`档链不匹配停问：CL_ACC_SET=${B_SET_RAW.id} 是 ${B_SET_RAW.chain} 档，但 CL_VARIANT=${VARIANT}——panel 注入错链，禁回落`); })()
) : null;
const requestedAdvertisers = process.env.CL_FOLLOW_ADVERTISERS ? mediaIds(JSON.parse(process.env.CL_FOLLOW_ADVERTISERS)) : null;
const orangeStage = process.env.CL_ORANGE_STAGE;
if(requestedAdvertisers && B_SET?.chain!=='std' && !(orangeStage && B_SET?.route==='wechat' && B_SET.cid)) throw Error('所选媒体账户只支持常规账户档');
const STD_ROTATE_B = !!(B_SET && (B_SET.chain === 'std' || B_SET.cid));
const NB_ROT_B = !!(B_SET && B_SET.chain === 'nb' && !B_SET.cid);
// 2026-11-14 作者令「NB链弄两个选项，一个轮换，一个复用（单账户可建多个策略）」：档 nbMode 随档定池用法——
//   reuse=claimCycle 表序循环（用完绕回、永不池尽）；缺省/rotate=accClaim 现行为（一策略一账户、用尽停问）。C/A/客户机无档恒 rotate 零变化。
const NB_REUSE = NB_ROT_B && String(B_SET.nbMode || 'rotate') === 'reuse';
if (NB_ROT_B && B_SET.nbMode && !['rotate', 'reuse'].includes(String(B_SET.nbMode))) throw new Error(`缺参数停问：B档 ${B_SET.id} nbMode 非法「${String(B_SET.nbMode).slice(0, 24)}」（只认 rotate|reuse）——停问作者禁猜`);
if (NB_ROT_B && !Array.isArray(B_SET.pool)) throw new Error(`缺参数停问：B档 ${B_SET.id} pool 缺失——停问作者补池，禁回落模板账户`);
if (NB_ROT_B && !process.env.CL_RECOVERY_ACTION) {
  const materialized = materializeSetPool(B_SET);
  process.env.CL_ACC_POOL = materialized.pool;
}

const ROTATE = !B_SET?.cid && ((acc() === 'C' || acc() === 'A' || customerMode() || NB_ROT_B) && VARIANT === 'NB' && process.env.CL_ACC_ROTATE !== '0' && process.env.CL_ACC_ID !== 'none'); // 2026-11-10 客户机接入（原仅 acc==='C'）；同日作者令「A侧账户也照样轮换」→ A·NB 并入（池 assets/a-nb-rotate-accounts.json）；2026-11-14 v2 追加 NB_ROT_B（B·NB 自建档=档池轮换，作者裁决「沿 NB 轮换：一策略一账户」）
// ── 2026-11-13 C·常规 cid-2 换套（STD_ROTATE，spec §5.3）────────────────────────────
//   作者裁决：「模版不变，常规50个账户可在 L4 换」+「只用前五十个」→ C + 常规 + CL_ACC_SET=cid-2 时，
//   把模板预绑 50 账户换成池 `assets/c-std-accounts-2.json` **表序前 50**（ROI-1..ROI-51，跳过复制失败无 id 的 ROI-7）。
//   与 NB 单账户轮换（ROTATE）语义不同：常规一条策略 50 账户、**可重复不建台账**（作者裁决，spec §2.2）。
//   cid-1 / 无 CL_ACC_SET / A / B / 客户机 / NB → **不进本分支 = 模板预绑 50 逐字节原样**（回归硬验收）。
//   逃生位：CL_ACC_ROTATE=0 关换套（回模板预绑账户）。取行同数据源=「选择媒体账户」弹窗 Media/Account/getList。
const STD_ROTATE_C = acc() === 'C' && VARIANT === '常规' && process.env.CL_ACC_SET === 'cid-2' && process.env.CL_ACC_ROTATE !== '0';
const STD2_POOL_URL = new URL('./assets/c-std-accounts-2.json', import.meta.url);
const STD2_N = 50;
const STD_ROTATE = STD_ROTATE_C || STD_ROTATE_B;   // 下游 if (STD_ROTATE) 六处（注入/回查/兜底/UI拦）两档共用
const STD_SET_ID = STD_ROTATE_C ? 'cid-2' : (STD_ROTATE_B ? String(B_SET.id) : ''); // 报错/日志统一标签
if (STD_ROTATE_B && !Array.isArray(B_SET.pool)) throw new Error(`缺参数停问：B档 ${STD_SET_ID} pool 缺失——停问作者补池，禁回落模板账户`);
if (STD_ROTATE_B && !B_SET.pool.length) throw new Error(`缺参数停问：B档 ${STD_SET_ID} pool 为空——停问作者补池，禁回落模板账户`);
let STD2 = null;   // 换套现场 {n, first, last, ids[], tplAcc}——回查硬校验段用（块外可见）
let ROT = null; // 轮换结果 {accId,accName,accIndex,tplAcc}——回查段硬校验用
const MODE = process.env.CL_MODE === 'nobid' ? 'nobid'
  : process.env.CL_MODE === 'regular' ? 'regular'
    : (VARIANT === 'NB' ? 'nobid' : 'regular');
const PORT = +(process.env.CL_PORT || portOf(9225)); // 2026-10-16：ACCOUNT=B → 9265
const ORG = process.env.CL_ORG || '厦门市湖里区咸芊纳百货店';
const GOODS_LIB = process.env.CL_GOODS_LIB || goodsLib(); // A=微大-汪自立-智擎版 / B 见 account.GOODS_LIB.B（阶段3回填，禁猜）
const PRODUCT_ID = process.env.CL_PRODUCT_ID || '';
const LOOKUP_COMBO_PRODUCT = process.env.CL_LOOKUP_COMBO_PRODUCT === '1';
// 2026-10-29 根治（作者令「找到根因-根治」；batch-20261029-1218-a t09《重生后》A侧静默错绑玲珑蛊实锤）：
//   命名码 B 段=逗号前 8 字截断（重生后，她放弃了…→重生后）。CL_BOOK_FULL=网关 stage4-input 透传的
//   **完整书名**，商品精确匹配优先用它。**无全名时禁前缀唯一静默取行**——截断名前缀若在商品库
//   唯一命中另一本书（A库只见玲珑蛊）会无声错绑并报 success；B库双行撞名虽会停问，但唯一命中更危险。
//   有全名时也只认全名精确/全名前缀，禁再回落截断名前缀猜行。
const BOOK_FULL = String(process.env.CL_BOOK_FULL || '').trim() || '';
// 2026-11-05 作者令「策略名书名全称」：命名码签名但缺全名 → 策略名会退回 B 段 8 字截断名，打 warn 便于追（旧签名 dz-run1 传的就是全名，不算缺）
if (NC_INPUT && !BOOK_FULL) console.error('[warn] 缺 CL_BOOK_FULL：策略名书名将用命名码 B 段截断名（作者 2026-11-05 令要求全称——查 stage4-input bookName / panel CL_BOOK_FULL 是否漏传）');
// ── 平台名 → 创量模板前缀（2026-10-19 边锋接入）──────────────────────────────
//  作者定名 2026-10-19「把掌心换成边锋，这个平台就叫边锋」：命名码 P 段=边锋=创量模板前缀本身
//    （A 侧 边锋535455(35103)→卓雅故事汇 ；B 侧 边锋737475(34954)→紫藤故事会-IAP），
//    故新命名码 PLATFORM='边锋' 直接命中模板，无须映射。
//  ⚠️ 仅留「掌心」旧别名：2026-10-19 当天早些时候的历史命名码/台账里 P 段还写作「掌心」，
//     兼容它们映射到同一模板前缀，避免老批次续跑 L4 报「平台不支持」。
//  ⚠️ 小程序校验 MINIAPP_MAP[PLATFORM] 同理：account.mjs MINIAPP 键现为「边锋」，
//     旧「掌心」命名码续跑时统一先归一化为边锋（见下方 normalize）。
const TPL_PREFIX_MAP = { 掌心: '边锋' };
const LEGACY_PREFIX = TPL_PREFIX_MAP[PLATFORM] || PLATFORM;
// ── 2026-10-21 一类档模板命名（作者令「ABl4创量模版全部改成 平台+主体账户名+number」）──────
//   一类 A 主体=初始网络（模板在原 A 创量号 9225）、一类 B 主体=苍婕蓉（模板在新创量号 yifen6488，9265）
//   N=账户序号（实测 点众-初始网络-1…边锋-初始网络-10／九州-苍婕蓉-1…知乎-苍婕蓉-8），**作者令「数字是账户，模板库就这一种形态，不必筛选」**
//   → 一类不猜 N，直接用**完整前缀** `^<平台>-<主体>-\d+$` 唯一命中；完整前缀比裸平台名严，
//     不会与 9265 上残留的旧二类 B 模板（点众575859/七猫545556…）撞车
//   二类（tplSubject 为空=主体名待作者重建后回填）→ 维持原口径 `^<平台>\d+$`，零扰动
const TIER_PREFIX = tplPrefix(PLATFORM);              // 一类='<平台>-<初始网络|苍婕蓉>-'；二类/未回填=''
const TPL_PREFIX = TIER_PREFIX || LEGACY_PREFIX;
// 2026-10-24：CL_VARIANT 给定时**直接用三模板真名**（account.CL_TPL），不再按平台前缀猜——
//   2026-11-02 晚作者令「切」：A/B 常规模板改**按平台命名**（`抖大|抖小-<平台>-常规-董|夏-50`），
//   clTplOf(VARIANT, PLATFORM) 按 {plat} 占位替换（NB/橙子名不变、与 PLATFORM 无关；C 常规 2026-11-08 起同 A/B 带 {plat}）
const STRATEGY = process.env.CL_STRATEGY || (VARIANT ? clTplOf(VARIANT, PLATFORM) : (TIER_PREFIX ? '' : `${LEGACY_PREFIX}8910`));
if (VARIANT && !process.env.CL_STRATEGY && !STRATEGY) { console.error(`STOP: 变体「${VARIANT}」模板未回填：account.CL_TPL[tier=${tier()}][账号=${acc()}] 为空 → 停问作者（禁猜模板名）`); process.exit(4); }
if (isT1() && !TIER_PREFIX && !STRATEGY) throw new Error(`一类档模板主体名未回填：account.TPL_SUBJECT[档=${tier()}][账号=${acc()}] 为空，停问作者（禁猜模板名）`);
// 2026-10-16 作者令「第四阶段只看平台模版不用考虑账号」；2026-10-19 作者令「寻找模板只需要
//   平台名+number 即可，不一定要硬编码后面数字」→ 模板匹配三段：
//   ① 精确名（如 CL_STRATEGY 显式指定、或 <前缀>8910 恰好存在）
//   ② **正则 `^<前缀>\d+$`**：只认「平台名+纯数字」（点众111213、边锋535455、知乎767778…），
//      比旧 startsWith 更严——旧逻辑会误命中「边锋常规」「宜阅测试」这类非数字尾巴；
//      多个命中取 strategyId 最大（最新建的为准），号段视为账号段忽略
//   ③ 均不中 → 抛错列出候选，停问作者（禁猜）
let TPL_NAME = STRATEGY;
let TPL_ROW_ID = ''; // API 主路已命中的模板 strategyId（传给 UI 路的小程序校验段，避免二次拉列表漏检）
let varPathSid = ''; // 2026-11-17：VAR（UI 回落）路新建策略 id → 块外 runSubmitChain 提交链消费
let submitBookVars = null; // 2026-11-17 P4 根治：随书五变量（商品/启动两参/抖音号）——⚠ 必须在 cfg 全部改写完成后取值（strategySave 前赋值点）
//   教训（全家福/生日大餐两单实锤）：曾在 885 行模板态取值=拿到模板残留（'1'/'1' 空链接/预绑号），
//   LINK 直传（1191-1244）与选号改写（1180）在其后才落 cfg → 空链接被 preview 回显闸拦下。
const TPL_RE = new RegExp(`^${TPL_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+$`);
// 2026-11-12 作者授权「pickTpl 归一」：实盘模板名存在**连字符漂移**（B 号实测 `常规点众` 47232 无连字符，
//   而 CL_STRATEGY/clTplOf 传 `常规-点众` 带连字符 → 精确与正则双 miss → pickTpl 返 null 必 exit 4「模板策略未找到」；
//   凤凰网新模板同风险）。归一=两侧剥 半角- / 全角－ / em— 后再比；命中后仍吐实盘原名（禁改实盘名）。
const normTpl = s => String(s || '').replace(/[-－—\s]/g, '');
const TPL_RE_N = new RegExp(`^${normTpl(TPL_PREFIX).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+$`);
const pickTpl = (rows, want) => resolveTemplate(rows, want, { bindingId: process.env.CL_TEMPLATE_ID || '', allowMissing: true });

const ENGINE = process.env.CL_ENGINE || '8910'; // 台账记录用引擎号（随新模板口径；实际引擎号预生成在模板内，不符时用 CL_ENGINE 覆盖）
const SKIP_NAV = process.env.CL_SKIP_NAV === '1';
const NO_SAVE = process.env.CL_NO_SAVE === '1';
// ---------- 配置表（2026-10-12 计划定稿） ----------
const MINIAPP_MAP = miniappMap(); // 2026-10-21 一类档：一类 B 走 MINIAPP_T1_B（灵月书馆/豌豆阅读/云华书局/忍冬短篇/跃雾小说…）；2026-11-02 起七猫/番茄 A/B 合流同小程序
// 2026-10-23 作者令：常规硬编码**五号**（原 2026-10-22 九号 →「将原本的九个改成5个」，名单=现九单前五；两侧创量号名单一致）
//   抖1 保留=爱逗阅文（2026-11-02 已改名爱逗漫剧吧，aweme_id 909344833 不变） → nobid 单号口径零变化；仍为**显式固定名单**（不按接口返回行序动态取——排序会变，名单校验才稳）
const DOUYIN_POOL = { 抖1: '爱逗漫剧吧', 抖2: '初始故事栈', 抖3: '京梦推文', 抖4: '一初故事馆', 抖5: '指梦短篇' }; // 抖1 原名「爱逗阅文」2026-11-02 平台侧改名「爱逗漫剧吧」（aweme_id 909344833 不变）
// 2026-10-24 作者令「抖音号就一个默认第一个」→ **常规/nobid 一律只选抖1 爱逗阅文**（2026-11-02 已改名爱逗漫剧吧，aweme_id 909344833 不变；推翻 2026-10-23 五号口径；
//   抖2~抖5 保留在池内仅为 CL_DOUYIN 覆盖用，不再进任何缺省档）。项目数=账户数×1（常规模板 50×1=50/策略）。
//   A 档缺省=抖1 爱逗阅文（2026-11-02 已改名爱逗漫剧吧，aweme_id 909344833 不变）；B 档 2026-10-28 作者令「B侧以后的策略机用一初故事馆」→ DOUYIN_BY_ACC.B 覆盖（含 regular+nobid）。
const DOUYIN_BY_MODE = { regular: [DOUYIN_POOL.抖1], nobid: [DOUYIN_POOL.抖1] };
// 2026-10-26 C 档抖音号（作者令「抖音=时间秋2」）：C 创量绑定 10 号（时间秋系/峰峦剧场/阳光动漫/广州小巨蛋/
//   武汉时间秋/初始湖北3，cl-douyin-probe 9305 实测风险全清）无 AB 同名号 → AB 档对 C 必「目标抖音号不足」→
//   分账号缺省表优先，CL_DOUYIN 显式覆盖仍最高
// 2026-10-28 作者令：B 侧常规/NB 一律一初故事馆（与苍婕蓉模板预绑一致；探针 cl-tpl-douyin-probe 9265 实证三模板首号=一初故事馆）
const DOUYIN_BY_ACC = { B: [DOUYIN_POOL.抖4], C: ['时间秋2'] }; // 2026-11-08：C 组合账上线后 CL_DOUYIN 恒由 combo 格位覆盖；「时间秋2」已不在新创量账户 18 号池（DOUYIN_C18），仅剩手动直跑缺省档=目标号不齐停问（安全档，手动缺省号待作者定）
const DOUYIN = (process.env.CL_DOUYIN || (DOUYIN_BY_ACC[acc()] || DOUYIN_BY_MODE[MODE]).join(',')).split(',').map(s => s.trim()).filter(Boolean);
// 命名过滤：剔特殊字符防创建失败（保留中文标点与全角括号）——2026-10-23 上提真源 nc.sanitizeName（策略名全链同口径）
// 命名码 B 段截断（2026-10-15 作者令，规则见 nc.mjs）：NC 路径 BOOK 已是截断名（幂等）；
// 旧签名（dz-run1 单跑）传完整书名 → 此处截短，策略名/存入的命名码随之用短名，
// 商品匹配仍按 BOOK 完整名走「精确→前缀唯一命中」（见 4. 商品段）
// 策略名标签（2026-10-23 作者令，规则真源 nc.mjs normClTag/clStrategyName）：书单行尾标 `老书`/`泛测`
//   → 网关注入 env CL_TAG（逐本，经 stage4-input 文件 → 池 → 本进程）；单本手跑同样可传 CL_TAG。
//   有标签 → 策略名=<标签><平台><书名全称>（老书点众xxx/泛测七猫xxx）；无标签 → `常规<平台><书名全称>`（2026-11-05 起平台写全+书名全称）。
//   只改策略名：不进命名码、不动模板/端口/商品库/抖音号；NB(nobid) 恒 `NB<平台><书名>` 不受标签影响（2026-11-05 起平台名写全）。
let TAG = '';
try { TAG = normClTag(process.env.CL_TAG); } catch (e) { console.error('STOP: ' + e.message); process.exit(2); }
if (!TAG && !VARIANT) console.error('[warn] 无策略关键词（CL_TAG 空）→ 旧口径 `常规<书名>` 单条；书单行须标 常规+橙子 / NB+常规+橙子 / NB（缺=网关 400 missing-tag）');
if (TAG && MODE === 'nobid') console.error(`[warn] CL_MODE=nobid 时策略标签「${TAG}」不参与命名（NB 档名恒=NB+平台+书名，2026-11-05 起平台名写全），台账仍记 tag=${TAG}`);
const NCB = ncBook(BOOK);
// 2026-10-31 作者令（第 6 参 suffix=槽位后缀，真源 nc.mjs clStrategyName）：点众双槽各存一条策略时
//   由 dz-run1 传 CL_NAME_SUFFIX=`-槽A`/`-槽B` 正名区分（**取代已废除的「同名自动续 v2/v3」**）；不传=逐字节零扰动。
const CL_SUFFIX = String(process.env.CL_NAME_SUFFIX || '').trim();
// 2026-11-14 v2（作者裁决1：**策略名前缀=档名**，如 `常规-抖小点众<书名>` / `NB-抖超超小点众<书名>`）：
//   B 自建档 → 变体键=档 name（clStrategyName 内 mode=nobid 亦优先显式变体键，见 nc.mjs）；C cid-2=常规2 照旧；无档=VARIANT 旧口径。
const NAME_VARIANT = STD_ROTATE_C ? '常规2' : (B_SET ? setStrategyVariant(B_SET) : VARIANT);
if (B_SET) console.log('[set-name] ' + JSON.stringify({ acc: B_SET.acc, setId: B_SET.id, nameVariant: NAME_VARIANT, legacyNameVariant: B_SET.name }));
const BASE_NAME = clStrategyName(MODE, PLATFORM, BOOK_FULL || BOOK, TAG, NAME_VARIANT, CL_SUFFIX); // 2026-11-04 变体+平台写全；**2026-11-05 作者令「书名全称」→ 优先 CL_BOOK_FULL 全名**（无全名才回落命名码 B 段截断名；关键词不进名）；2026-11-13 cid-2 策略名加标 `常规2<平台><书名>`（作者裁决7：同书 cid1/cid2 并存不再撞 dupGate exit 9；仍以「常规」开头=后台前缀筛零影响）
// 2026-10-24：上游（网关）可能已给「含NB变体的行」统一加了 `NB` 前缀 → 先剥掉，再按**本变体 mode** 决定，
//   保证 nobid 变体=NB【…】<ts>、regular 变体（橙子/常规）=【…】<ts>（作者令「常规就不用加」），且绝不出现 NBNB。
const NC_BASE = (NC_INPUT || `【T${holder()}-B${NCB}-P${PLATFORM}-PF中短-E${edan(PLATFORM)}-FG${FG}】`).replace(/^NB(?=【)/, ''); // 2026-11-02 `edan()`→`edan(PLATFORM)`：缺省分支也吃平台例外表（九州A=抖大；其它平台无该键零变化）
const NAME_CODE = (MODE === 'nobid' ? 'NB' : '') + NC_BASE + '<日期><时分秒><当日标号>';

if (!BOOK || !FG) { console.error('用法: node runner/cl-run4.mjs "【T汪自立-B书名-P平台-PF档位-E量级-FG推广ID】" ["路径参数值"]（兼容旧签名: 书名 FG [链接]）'); process.exit(2); }
if (!LINK) { console.error('缺路径参数值（CLI 或 CL_LINK）= 各平台推广链接逐书值'); process.exit(2); }
const CONFIGURED_MINIAPP = (process.env.CL_MINIAPP && process.env.CL_MINIAPP !== 'auto' ? process.env.CL_MINIAPP : '') || l1Miniapp(PLATFORM, acc(), VARIANT === 'NB' ? 'nb' : 'std') || MINIAPP_MAP[PLATFORM];
if (!CONFIGURED_MINIAPP) { console.error(`平台缺已配置小程序: ${PLATFORM}（请检查所选账户档，禁止猜默认值）`); process.exit(2); }
console.log(`[vars] 书=${BOOK} 平台=${PLATFORM} 档=${isT1() ? '一类' : '二类'} 账号=${acc()} 模式=${MODE} 变体=${VARIANT || '(无)'} FG=${FG} 商品ID=${PRODUCT_ID || '(按名)'} 抖音号=${DOUYIN.join('/')} 模板=${STRATEGY || TPL_PREFIX + '<N>'} 标签=${TAG || '(无)'} 策略名=${BASE_NAME} 项目名=${NAME_CODE} 商品库=${process.env.CL_LIB_NAME || GOODS_LIB}`); // 2026-11-09 作者「改成新给的」：C·NB 显示鹏市新-王伟-超超小（panel 传 CL_LIB_NAME）；其余零变化

// ---------- CDP 底座 ----------
// 2026-10-31 RCA 补两处连接层超时（batch-20261031-1107-b t01-std 零 stderr 顶到池 600s 强杀实锤）：
//   ① /json 探测原无 AbortSignal——Chrome 主进程被内存抖动饿死时 fetch 永挂；
//   ② ws 握手原只靠 onopen/onerror——既不开也不错（半死主进程）时永悬。两处超时即抛 → exit1 → 池换口重试。
// ⛔ 2026-11-07 作者令「根治 cdp-send-timeout:Runtime.evaluate 的出现」→ 加**开跑前就绪闸**（同 cl-std-nb）：
//   对**本跑手真正要连的那个 target** 发 Runtime.evaluate '1'（8s）：僵 → 杀实例重拉一次（cdp-heal，零写入，
//   登录态在持久 profile 不丢）→ 重取 /json 重探；仍僵 → 明确快败 exit 5（保存前基础设施失败，池/面板可安全
//   重跑），不再空耗满超时才吐一个无法归因的错。注意本闸位于 stop() 定义之前 → 只能 console.error+exit。
// 2026-11-07 作者令「先解决质量再解决速度」：120s → 240s（页内 fetch 上限 90s，CDP 层须留足余量，
//   只给一个超时必炸另一层——见 memories/创量平台.md 2026-10-27 两层超时配对）。
async function browserConnection() {
  const CDP_TIMEOUT = +(process.env.CL_CDP_TIMEOUT || 240000);
  let t = null;
  const _w = ms => new Promise(r => setTimeout(r, ms));   // 本闸位于 sleep 定义（L276）之前 → 就地定义等待
  const listPages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(Math.min(CDP_TIMEOUT, 30000)) })).json()).filter(x => x.type === 'page' && !/chrome:/.test(x.url));
  const pickT = async () => { try { const ts = await listPages(); return ts[ts.length - 1] || null; } catch { return 'unreachable'; } };
  const PROBE_MS = 6000;                       // 健康渲染进程回应 evaluate '1' 是毫秒级；6s 只有真僵才吃满
  let ok = false;
  t = await pickT();
  if (t === 'unreachable') { console.error(`[${PORT}] 口不可达（/json 探测失败）｜${machineSnapshot()}`); process.exit(5); }
  if (!t) { console.error(`[${PORT}] 无页面，先复活实例`); process.exit(2); }
  ok = !!(t && await probeRenderer(PORT, { ms: PROBE_MS, target: t }));
  if (!ok) {                                   // 宽限一发：冷启/首屏未落地不算僵（防误杀刚拉起的口）
    await _w(3000);
    t = await pickT();
    ok = !!(t && t !== 'unreachable' && await probeRenderer(PORT, { ms: PROBE_MS, target: t }));
  }
  if (!ok) {
    const h = await hardRestartPort(PORT);
    console.error(`[ready] 目标页 CDP 无响应（僵）→ 自愈重拉 ${PORT}：${h.ok ? h.msg : '未过——' + h.msg}`);
    if (!h.ok) { console.error(`[${PORT}] CDP 就绪闸未过（自愈被拒）：${h.msg}｜${machineSnapshot()}`); process.exit(5); }
    const dl = Date.now() + 20000;            // 重拉后给 Chrome+创量首屏落地留窗：1s 一探、最多 20s
    while (Date.now() < dl) {
      await _w(1000);
      t = await pickT();
      if (t && t !== 'unreachable' && await probeRenderer(PORT, { ms: PROBE_MS, target: t })) { ok = true; break; }
    }
  }
  if (!ok) { console.error(`[${PORT}] CDP 就绪闸未过（宽限+重拉后仍僵）｜${machineSnapshot()}`); process.exit(5); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  // 2026-10-27 根治（作者令「找出根因-根治问题」；batch-20261027-0112 t14《众人哄笑》NB 单元 exit124 实锤 +
  //   batch-20261026-2210-B t15-nb《消失十年》同形状）：病灶=send 无超时、无 ws close/error 兜底 →
  //   renderer 假活（Page.navigate/evaluate 不返回）或 ws 断连时 pend 永不 settle → 顶层 await 挂死，
  //   600s 后被池 CL_BOOK_TIMEOUT 强杀记 code=124（且 124 禁重试）→ 该本 L4 必死、只能人工补跑。
  //   同 dz-run1 2026-10-19「ws 断连/超时即死」形状（当时 exit 2，本跑手对齐口径）。
  //   修：① send 超时 reject（CL_CDP_TIMEOUT 可调，缺省 120s——2026-10-28 由 90s 上调：getIesAccountSearch
  //        页内超时放宽到 90s 后，send 必须 > 页内否则 CDP 层先杀）→ 明确报错 exit 1 → 池按 code=1 记账 → 自动重试 1 轮换端口实例大概率自愈；
  //       ② ws onclose/onerror 全量 reject pending + 后续 send 即死快败；③ ws 连接失败即死（原 onopen 永悬）。
  let wsDead = '';
  const rejectAll = why => { for (const [i, rj] of [...pend]) { pend.delete(i); try { rj(new Error('cdp-dead:' + why)); } catch {} } };
  await new Promise((r, rj) => {
    const to = setTimeout(() => rj(new Error('cdp-ws-connect-timeout')), Math.min(CDP_TIMEOUT, 20000)); // 2026-10-31 RCA：握手既不开也不错（半死主进程）→ 超时快败（原永悬）；CDP_TIMEOUT 已上移 /json 探测前
    ws.onopen = () => { clearTimeout(to); r(); };
    ws.onerror = () => { clearTimeout(to); rj(new Error('cdp-ws-connect-fail')); };
  });
  ws.onclose = () => { if (!wsDead) { wsDead = 'ws-close'; rejectAll(wsDead); } };
  ws.onerror = () => { if (!wsDead) { wsDead = 'ws-error'; rejectAll(wsDead); } };
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p = {}) => new Promise((r, rj) => {
    if (wsDead) return rj(new Error('cdp-dead:' + wsDead));
    const i = ++id;
    const to = setTimeout(() => { if (pend.has(i)) { pend.delete(i); rj(new Error(`cdp-send-timeout:${m}(${CDP_TIMEOUT / 1000}s)`)); } }, CDP_TIMEOUT);
    pend.set(i, res => { clearTimeout(to); r(res); });
    try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { clearTimeout(to); pend.delete(i); rj(new Error('cdp-send-throw:' + String(e && e.message || e))); }
  });
  const ev = async e => {
    const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return 'EXC:' + JSON.stringify(r.result.exceptionDetails).slice(0, 200);
    return r.result?.result?.value;
  };
  return {ws,send,ev};
}
const http=await runnerClHttp();
const {ws,send,ev}=http ? {} : await browserConnection();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return null; } };

// ── L4 自动提交广告（2026-11-17 作者令；CL_SUBMIT=1；全账号 A/B/C〔同日作者令「BC也放开权限」，原裁决 9 仅 A 取消〕；CL_SUBMIT_DRY=1 preview+checkUnique 零写入即停）──
// 设计真源 docs/superpowers/specs/2026-11-17-L4自动提交广告-design.md；链段=runner/cl-submit-api.mjs（全 API 直传，UI 退役）。
// 失败退出码恒 6（策略已保存 → 2/3/4/9 会被池当「保存前失败」重试/格子退回=重复建策略风险，7 会被当成功，5 会触发 panel/pool「保存前 CDP 自愈重跑」=重复建策略，均禁用）。
const runSubmitChain = async ({ strategyId, products, autoPath, autoParams, awemes, config, direct = false } = {}) => {
  const emit = fact => {
    if(process.env.CL_RECOVERY_ID){const store=openRecoveryStore(),record=store.read(process.env.CL_RECOVERY_ID);record.result={...record.result,submitState:fact,taskId:fact.taskId||'',autoSubmit:record.input.opt.autoSubmit};store.write(record);}
    console.log('[submit-state] ' + JSON.stringify(fact));
  };
  if (process.env.CL_SUBMIT !== '1') { emit(submitState('not-requested', { requested: false, reason: 'not-requested' })); return null; }
  emit(submitState('pending', { reason: 'awaiting-submit' }));
  const matIds = (process.env.CL_MAT_IDS || '').split(',').filter(Boolean);
  // 2026-11-20 P3：图文组闸产物（panel 注 CL_MAT_GROUP_IDS/CL_MAT_GROUP_NAMES=JSON 数组；禁 shell 拼接注入）
  let groupIds = [], groupNames = [];
  try { groupIds = JSON.parse(process.env.CL_MAT_GROUP_IDS || '[]'); } catch { groupIds = []; }
  try { groupNames = JSON.parse(process.env.CL_MAT_GROUP_NAMES || '[]'); } catch { groupNames = []; }
  if (!Array.isArray(groupIds)) groupIds = [];
  if (!Array.isArray(groupNames)) groupNames = [];
  if (!matIds.length && !groupIds.length) { emit(submitState('failed', { reason: 'materials-required' })); console.error('[submit] CL_SUBMIT=1 但 CL_MAT_IDS/CL_MAT_GROUP_IDS 均空'); ws?.close(); process.stdout.write('', () => process.exit(6)); return null; }
  if (process.env.CL_SUBMIT_DUMP === '1') console.error('[submit][warn] CL_SUBMIT_DUMP 已随 UI 链退役（金标准已封存）→ 忽略');
  try {
    const { submitChainApi } = await import('./cl-submit-api.mjs');
    const sub = await submitChainApi({
      port: PORT,
      bookName: BOOK_FULL || BOOK,
      namingCode: NAME_CODE,
      matIds,
      groupIds,
      groupNames,
      chainKey: process.env.L1_CHAIN || (direct ? (VARIANT === 'NB' ? 'nb' : 'std') : ''),
      direct,
      requestId: process.env.CL_RECOVERY_ID || '',
      platform: process.env.CL_SUBMIT_PLATFORM || '',
      bid: process.env.CL_SUBMIT_BID || '',
      scheduledAt: process.env.CL_SCHEDULED_AT || undefined,
      strategyId,   // 业务策略 ID=from_create_id（P4 根因回归：模板 ID=空链接事故，业务策略才含本书启动两参/商品）
      products: products || null,
      autoPath: autoPath != null ? autoPath : null,
      autoParams: autoParams != null ? autoParams : null,
      awemes: awemes || null,
      config: config || null,
      wholePromotionLink: B_SET?.route === 'wechat',
      dry: process.env.CL_SUBMIT_DRY === '1',
      acct: acc(),   // 2026-11-17 BC 解禁：台账按账号隔离（AB 对发同书互不撞 12h 窗）
      // 2026-11-17 fixture 路由：cl-submit-tpl-<常规|NB><平台>[-B|-C].json，缺=报错禁回落；
      //   B/C 带账号后缀（投放账户/抖音号随账号不同，共用 A fixture=错账户）——首跑前须对 B/C 会话取证落 fixture。
      tpl: (VARIANT === 'NB' ? 'NB' : '常规') + PLATFORM + (acc() === 'A' ? '' : '-' + acc()),
    });
    if (!sub?.dry && (sub?.ok !== true || !/^[1-9][0-9]{0,31}$/.test(String(sub?.taskId || '')))) throw Object.assign(new Error('submit receipt invalid'), { exit: 6 });
    const status = sub.dry ? 'dry' : sub.accepted ? 'accepted' : 'verified';
    emit(submitState(status, { taskId: sub.taskId, reason: sub.dry ? 'dry-verified' : status }));
    if (strategyId) console.error('[submit][note] 业务策略 ' + strategyId + ' =from_create_id；商品/启动两参随书直传');
    console.error(sub && sub.dry
      ? '[submit] DRY 收口（preview+checkUnique 过，未发 submit，零写入）'
      : '[submit] 已提交 task_id=' + sub.taskId + ' status=' + status);
    return sub;
  } catch (e) {
    emit(submitFailure(e));
    console.error('[submit] 提交链失败，保留提交事实：' + String((e && e.message) || e));
    ws?.close();
    // 失败退出码恒 6（2026-11-17 批级勾选接线时修正）：提交链在策略保存**之后**跑，任何失败都不能报 5——
    //   panel/pool 的 exit 5=「保存前 CDP 基础设施失败→自愈重跑」，此处重跑=重复建策略（同名防重窗只会拦成 exit 9 错态）；
    //   2/3/4/9 被池当保存前失败重试/退格、7 被当成功，此前已禁用，5 一并封死。原始 exit 在上一行日志里可追。
    process.stdout.write('', () => process.exit(6));
  }
};
const stop = (msg, code = 2) => { console.error('STOP:', msg); process.exit(code); };
// ── 2026-11-12 RCA 步骤5A：建策略前「创量会话身份」核验闸（B 账号 L4 策略错落 A 创量号根治）────────
//   期望身份 = acc() → mobgiCfgName() 对应凭据文件的 username（脚本内读 cfg 允许；**身份值禁打印**）；
//   实际身份 = 页面 localStorage login_user + POST getMainUserInfo（cl-keepalive probe 同款，零写入零点击）。
//   实测不符 / 不可判定 → **exit 4 停问**，禁 pickTpl、禁 strategySave、禁落台账；本闸不自动动会话。
//   调用位（两处，均早于 pickTpl 调用点与 strategySave、ledgerAppend）：
//     ① API 主路 mark('nav') 之后（页面已落 cl.mobgi.com）；② UI 回落路 step0 导航之后。
const clIdGate = async (where) => {
  if (http) return; // openClHttp already verified this immutable task session.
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
// ---------- 台账读写（2026-10-14 修：0253 批池三实例并发读改写竞态写坏台账，回查段 JSON.parse 误炸）----------
//  文件锁 + 原子改名(tmp+rename) + 损坏自愈（截首个完整文档续写/备份后空台账续写）；写失败不拖垮已保存的策略
const LEDGER_U = new URL('./cl-strategy-ledger.json', import.meta.url);
const LOCK_U = new URL('./cl-strategy-ledger.lock', import.meta.url);
const firstJsonDoc = s => {
  const i0 = String(s).indexOf('{'); if (i0 < 0) return null;
  let d = 0, q = false, esc = false;
  for (let i = i0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') q = false; continue; }
    if (c === '"') { q = true; continue; }
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) return s.slice(i0, i + 1); }
  }
  return null;
};
const readLedger = () => {
  if (!fs.existsSync(LEDGER_U)) return { strategies: [] };
  const s = fs.readFileSync(LEDGER_U, 'utf8');
  try { const j = JSON.parse(s); if (j && Array.isArray(j.strategies)) return j; throw new Error('结构非{strategies:[]}'); }
  catch (e) {
    let j = null; const doc = firstJsonDoc(s);
    try { j = doc ? JSON.parse(doc) : null; } catch {}
    if (j && Array.isArray(j.strategies)) {
      console.error(`[ledger] ⚠ 台账损坏(${String(e.message).slice(0, 60)})——已截取首个完整文档(${doc.length}B/${j.strategies.length}条)续写，丢弃尾部残渣 ${s.length - doc.length}B`);
      return j;
    }
    const bak = String(LEDGER_U.pathname).replace(/\.json$/, `.corrupt-${Date.now()}.json`);
    try { fs.copyFileSync(LEDGER_U, bak); } catch {}
    console.error(`[ledger] ⚠ 台账不可修复，已备份 ${bak}，从空台账续写`);
    return { strategies: [] };
  }
};
const ledgerAppend = async (entry) => {
  let lk = null; const t0 = Date.now();
  while (lk === null && Date.now() - t0 < 10000) {
    try { lk = fs.openSync(LOCK_U, 'wx'); } catch {
      try { if (Date.now() - fs.statSync(LOCK_U).mtimeMs > 30000) fs.rmSync(LOCK_U, { force: true }); } catch {}
      await sleep(100);
    }
  }
  if (lk === null) console.error('[ledger] ⚠ 取锁超时(10s，疑残留锁)，无锁续写');
  try {
    const led = readLedger();
    led.strategies.push(entry);
    const tmp = new URL(`./cl-strategy-ledger.tmp-${process.pid}.json`, import.meta.url);
    fs.writeFileSync(tmp, JSON.stringify(led, null, 2));
    fs.renameSync(tmp, LEDGER_U);
  } catch (e) {
    console.error('[ledger] ⚠ 台账写入失败（策略已在平台保存，不影响交付）: ' + String((e && e.message) || e).slice(0, 160));
  } finally {
    if (lk !== null) { try { fs.closeSync(lk); } catch {} try { fs.rmSync(LOCK_U, { force: true }); } catch {} }
  }
};
// ── 2026-10-31 作者令（遏制重复建策略）：**同名自动 v2/v3 续号整段废除** ─────────────────
//   作者裁定：续号把「重复建策略」这种该炸的事故洗成了正常成功（报表一片绿、后台一堆重复策略），
//   属于「躲避责任的逃跑路线」→ 一律禁止。同名 = 疑重复执行 → **exit 9 停问作者**。
//   绝不续号、绝不覆盖、**不设任何 `--allow-dup` 逃生位**（逃生位=新的逃跑路线）。
//   正名走命名侧（nc.mjs clStrategyName 第 6 参 suffix + CL_NAME_SUFFIX），不再走改名绕过。
//   exit 9 已在 cl-stage4-pool 重试白名单里豁免（重试只会再撞一次同名，白烧一轮）。
// ── 2026-11-01 作者令（同名拦截加 12h 防重窗，推翻「同名一律拦」的无限窗口径）─────────────
//   作者原话「12h以内没创建过就得重新创建链接」→ 同名策略**最新一条**创建时间 <12h → 仍 exit 9
//   拒绝（疑重复执行）；**≥12h → 放行直接新建**（同名新建，不改名/不加后缀/不续号）。
//   比对源=创量实盘 strategyList 行 `create_time`（"YYYY-MM-DD HH:mm:ss" 本地串，2026-10-19 探针实证）
//   或本机台账 `createdAt`（ISO），二者取**较新**者判窗；时间不可解析 → **保守拦 exit 9**
//   （沿 ocean-add 12h 商品窗「拿不到时间→保守拦」先例）。口径与 fq-create1 handoff 12h 防重一致。
// ── 2026-11-05 作者令「NB的L4阶段跑手查重时间从12h改成30min」──────────────────────────
//   NB（MODE=nobid，即 CL_VARIANT=NB / CL_MODE=nobid）的同名防重窗 **12h → 30min**：
//   同名最新一条创建 <30min → 仍 exit 9 拦；≥30min → 放行新建同名。常规（regular）恒 12h 不变。
//   判定沿用 MODE（本文件 109 行已定，先于本常量）；保守拦（时间不可解析）不变。
const DUP_WIN_MS = MODE === 'nobid' ? 30 * 60e3 : 12 * 3600e3;
const DUP_WIN_LABEL = MODE === 'nobid' ? '30min' : '12h'; // 文案随窗走，禁写死 12h
const dupTsMs = v => {
  if (v === null || v === undefined || v === '') return NaN;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? n : n * 1000; }
  const p = Date.parse(s.replace(' ', 'T'));
  return isNaN(p) ? NaN : p;
};
const dupStop = (name, hit, via, ageMs) => {
  let led = [];
  try { led = readLedger().strategies.filter(e => e && e.strategyName === name).slice(-3); } catch { led = []; }
  const win = isNaN(ageMs) ? `创建时间不可解析 → 保守拦（${DUP_WIN_LABEL} 窗判不了）` : `最新同名创建于 ${(ageMs / 3600e3).toFixed(1)}h 前（<${DUP_WIN_LABEL} 防重窗）`;
  console.error(`STOP: 同名策略已存在（${via}）→ ${win}，拒绝新建，停问作者`);
  console.error(`  策略名=${name}`);
  console.error(`  实盘撞名=${hit ? `strategyId=${hit.strategyId} 创建=${hit.create_time || hit.created_at || hit.createdAt || '?'}` : '(未定位)'}`);
  console.error(`  台账命中=${led.length ? led.map(e => `${e.strategyId}@${e.createdAt}${e.fgId ? ' FG' + e.fgId : ''}`).join(' / ') : '(无)'}`);
  console.error(`  判据=疑重复执行（同书同变体重跑 L4／resume 补跑／不同书截断撞名）且在 ${DUP_WIN_LABEL} 防重窗内。禁重跑、禁改名绕过；超 ${DUP_WIN_LABEL} 后重跑即自动放行。`);
  process.exit(9);
};
// 同名闸（2026-11-01）：实盘 rowsAll + 本机台账 双源查同名 → 防重窗判定（NB=30min／常规=12h，2026-11-05）——拦则 dupStop(exit 9)，放行 return 继续新建。
//   与旧逻辑逐字等价的命中范围：实盘=策略名精确同名（全库 rowsAll）；台账=同名+同书+同模式+同账号。
const dupGate = (name, liveRows) => {
  const hit = (liveRows || []).find(s => s && s.strategyName === name);
  let ledDup = null;
  try { ledDup = readLedger().strategies.filter(e => e && e.strategyName === name && String(e.book) === String(BOOK) && String(e.mode) === String(MODE) && String(e.account) === String(acc())).slice(-1)[0] || null; } catch { ledDup = null; }
  if (!hit && !ledDup) return;
  const ts = (liveRows || []).filter(s => s && s.strategyName === name)
    .map(s => dupTsMs(s.create_time || s.created_at || s.createdAt));
  if (ledDup) ts.push(dupTsMs(ledDup.createdAt));
  const known = ts.filter(n => !isNaN(n));
  const ageMs = known.length ? Date.now() - Math.max(...known) : NaN;
  if (isNaN(ageMs) || ageMs < DUP_WIN_MS) {
    dupStop(name, hit || { strategyId: ledDup.strategyId, create_time: ledDup.createdAt, fgId: ledDup.fgId },
      hit ? '创量实盘 strategyList 精确同名' : '台账 cl-strategy-ledger.json 同源记录', ageMs);
  }
  console.error(`[同名放行] 最新同名创建于 ${(ageMs / 3600e3).toFixed(1)}h 前（≥${DUP_WIN_LABEL} 防重窗）→ 放行新建同名策略（不改名/不加后缀/不续号；作者令 2026-11-01）`);
};
// 回查按名取行（2026-11-01）：≥12h 放行新建后同名会有 ≥2 行 → 取创建时间最新的一行落台账（防把旧策略 ID 记成新产物）。
const pickNewestByName = (rows, name) => {
  const same = (rows || []).filter(s => s && s.strategyName === name);
  if (!same.length) return null;
  return same.reduce((a, b) => {
    const ta = dupTsMs(a.create_time || a.created_at || a.createdAt);
    const tb = dupTsMs(b.create_time || b.created_at || b.createdAt);
    if (isNaN(tb)) return a;
    if (isNaN(ta)) return b;
    return tb > ta ? b : a;
  });
};
// ── 2026-11-05 RCA 步骤2（jz1 第四阶段 strategySave「Failed to fetch」根治）：保存后只读探活 ────────
//  语义：扫 strategyList 第 1~3 页（读接口，clFetch 自带网络级重试），用既有 pickNewestByName 取精确同名行，
//   仅当最新同名行 create_time >= sinceMs - 10s 才判「本次已落库」——**旧同名行必须被忽略**，
//   否则 ≥12h 放行新建场景会把老策略误当本次产物（错判已存 → 误 exit 7）。
//  返回：'yes'=本次已落库｜'no'=扫完无本次产物｜'unknown'=探活自身抛错或时间不可解析（保守拦，禁当阴性用）。
const probeSaved = async (name, sinceMs) => {
  try {
    for (let pg = 1; pg <= 3; pg++) {
      const d = await clFetch('/Toutiao/OcBatch/strategyList', { page: pg, page_size: 100 });
      const rows = (d && d.list) || [];
      const hit = pickNewestByName(rows, name);
      if (hit) {
        const ts = dupTsMs(hit.create_time || hit.created_at || hit.createdAt);
        if (isNaN(ts)) return 'unknown';            // 时间不可解析 → 保守拦（沿 ocean-add「拿不到时间→保守拦」先例）
        if (ts >= sinceMs - 10000) return 'yes';    // 本次窗口内（留 10s 时钟/秒级余量）→ 已落库
      }
      if (rows.length < 100) break;
    }
    return 'no';
  } catch (e) {
    console.error('[probeSaved] 探活自身失败 → unknown: ' + String((e && e.message) || e).slice(0, 160));
    return 'unknown';
  }
};
const bodyText = async () => String(await ev(`(document.body.innerText||'').split(String.fromCharCode(10)).map(s=>s.trim()).filter(Boolean).join(' | ')`));

const cleanupOverlays = () => ev(`(()=>{
  document.querySelectorAll('.el-loading-mask').forEach(m=>m.remove());
  document.querySelectorAll('.el-dialog__wrapper').forEach(w=>{
    const cs=getComputedStyle(w);
    if(cs.display==='none'){ w.style.pointerEvents='none'; return; }
    if(w.className.includes('leave')){ w.style.display='none'; w.style.pointerEvents='none'; }
  });
  return 1;
})()`);
const clickAt = async (x, y) => {
  await cleanupOverlays();
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(120);
  for (const tp of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 });
  await sleep(250);
};
const rectOf = async expr => J(await ev(`(()=>{const e=${expr}; if(!e) return null; const r=e.getBoundingClientRect(); if(!(r.width>0&&r.height>0)) return null; return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2});})()`));
const jsClick = async expr => { await cleanupOverlays(); return ev(`(()=>{const e=${expr}; if(!e) return 'not-found'; e.click(); return 'ok';})()`); };
// 真实鼠标点「表达式找元素」；返回是否点到（hit 校验遇遮挡则剥挡重试）
const realClickExpr = async expr => {
  for (let i = 0; i < 3; i++) {
    await cleanupOverlays();
    const r = await rectOf(expr);
    if (!r) return false;
    const hit = await ev(`(()=>{const h=document.elementFromPoint(${r.x},${r.y}); return h?(h.tagName+'.'+(h.className||'').toString().slice(0,30)):null;})()`);
    if (hit && /loading-mask|dialog__wrapper|v-modal/.test(hit)) {
      await ev(`(()=>{const h=document.elementFromPoint(${r.x},${r.y}); if(h&&h.className&&String(h.className).includes('dialog__wrapper')){h.style.display='none';h.style.pointerEvents='none';} document.querySelectorAll('.el-loading-mask').forEach(m=>m.remove()); return 1;})()`);
      continue;
    }
    await clickAt(r.x, r.y);
    return true;
  }
  return false;
};
const dlg = text => `[...document.querySelectorAll('.el-dialog__wrapper')].filter(w=>getComputedStyle(w).display!=='none'&&w.getBoundingClientRect().width>200&&(w.innerText||'').includes(${JSON.stringify(text)})).pop()`;

// ---------- API 主路（2026-10-09 作者令：第四阶段整段 API 化为主，UI 兜底） ----------
//  载荷=strategyDetail 同构（2026-10-09 抓包证实 strategySave body={strategyId:"",strategyName,strategyDescribe,configAreaData}）
//  手动路径参数字段（抓包定稿）：microGamePathSource='manual' / microGamePaths={} / microGamePathProductMap={"<adv>|0":LINK} / projectMap 按账户×抖音×商品重建
//  开关：CL_UI=1 强制 UI 旧路；CL_FALLBACK_UI=0 禁回落；CL_NO_SAVE=1 预演不保存；CL_NAME_SUFFIX=<槽位后缀>（点众双槽 -槽A/-槽B）；**同名策略 → 12h 防重窗（<12h exit 9 停问、≥12h 放行新建；2026-10-31 废除 v2/v3 续号）**
//  ebpid/库ID 来源：runner/tmp/ocean-env.json（ocean-login 识别）或 CL_EBPID/CL_LIB_ID 直传
const OENV_P = new URL('./tmp/' + envBFile(), import.meta.url); // B → ocean-env-b.json（分库）
const oenv = fs.existsSync(OENV_P) ? JSON.parse(fs.readFileSync(OENV_P, 'utf8')) : {};
const CL_EBPID = process.env.CL_EBPID || oenv.ebpid || '';
const CL_LIB_ID = process.env.CL_LIB_ID || oenv.libId || '';
let __clRaw = '';
// 会话自愈（2026-10-17 作者令「治本」）：创量票据=服务端定时 TTL（约 12h 级，到点作废，与浏览器重启无关）。
//   -10002 请先登录 → spawn mobgi-login 强制重登（同端口同 ACCOUNT）→ 重试一次（仅一次）。
//   重登不重新导航：fetch 从任意 cl.mobgi.com 页（含 /login 残留页）均可发，会话恢复即可用；
//   若页面已被服务端踢到 /login，后续 UI 段会以明确 stop 呈报（会话死亡本就该硬停，不假救）。
let __clRelogined = false;
const clRelogin = async () => {
  console.error('[cl-run4] 会话失效(-10002) → MOBGI_FORCE_LOGIN=1 重登 port=' + PORT);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./mobgi-login.mjs', import.meta.url)), String(PORT)], {
    cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8', timeout: 120000,
    env: { ...process.env, MOBGI_FORCE_LOGIN: '1' }
  });
  console.error('[cl-run4] 重登 exit=' + r.status + ' ' + (r.stdout || '').trim().slice(-160));
  if (r.status !== 0) return false;
  // mobgi-login 步骤3 落在 smart-assistant/batch 页——本跑手要 toutiao-oc/batch；重导并等落页，
  //   防 retry 的 fetch 撞导航中丢执行上下文（限 api 段首调用场景：UI 段未开始，重导无副作用）
  await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' });
  await sleep(6000);
  return true;
};
// 2026-10-24 创量限流识别（batch-20261024-1521 8/14 本 L4 灭因）：5 端口并发打创量 → 业务层回
//   `点击太频繁啦，30 秒后可再次操作`（code=-1）→ 旧逻辑当普通业务失败抛出 → 上层「回落 UI 路径」→
//   UI 保底路不支持小程序改写 → STOP「小程序与平台不匹配（模板内=忍冬短篇，点众应绑=灵月书馆）」exit 2。
//   判据=业务 message 命中限流话术；命中即在 clFetch 内按服务端 30s 窗口退避重发（读接口），不冒泡不回落 UI。
const isRateBody = (b) => typeof b === 'object' && b !== null
  && /点击太频繁|点击过于频繁|操作太频繁|请求太频繁|稍后再试|30\s*秒后/.test(String(b.message || b.msg || b.supplement_message || ''));
// 2026-10-27 创量上游瞬时 Server error（batch-20261027-2153-a t01《认回沈家》L4 灭因实锤）：
//   getIesAccountSearch(refresh_cache:1) → 创量后端回源巨量 open_api live_authorize/list 撞 **515**
//   → 包装成 code:-1 message:"Server error: …515…"；非限流话术 → 旧逻辑直接抛 → 回落 UI →
//   「不在创编页」exit 2（池重试轮已耗在首跑 cdp-dead 上）。判据=Server error/5xx 网关话术；
//   命中即短退避重发（读接口，3s→8s，CL_SRVERETRY 缺省 2），不冒泡不回落 UI。
//   写接口 strategySave（retry:0）rateTries=1 不进本层，维持「写接口禁重试」纪律。
const isSrvErrBody = (b) => typeof b === 'object' && b !== null
  && /Server error|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out|\b5\d\d\b/.test(String(b.message || b.msg || b.supplement_message || ''));
const clFetch = async (p, body, opt = {}) => {
  // 2026-10-23 修永挂（batch-20261023-1130《不识妻》池 600s 硬超时强杀案）：页面内 fetch 原无超时，
  //   服务端不响应（连接挂起/半开）→ fetch 永不 settle → Runtime.evaluate 永不返回 → 跑手僵死 → 池强杀。
  //   加 AbortSignal.timeout(CL_FETCH_TIMEOUT，缺省 30s)：超时抛 TimeoutError → 进下方网络级重试 ≤2 次；
  //   写接口（strategySave 传 {retry:0}）超时同样只试 1 次——请求可能已达服务端，重发=重复建策略，宁停不重。
  // 2026-10-28 根治（作者令「找出根因-根治」；月光莹莹A/花楼之上A 连续 l4:exit1 TimeoutError 实锤）：
  //   getIesAccountSearch(refresh_cache:1) 回源巨量 open_api 常 >30s → 页内 AbortSignal 30s 必超时 →
  //   网络级 3 连发仍全超时 → L4 灭。修=支持 opt.timeoutMs 单调用覆盖；慢读接口（getIesAccountSearch）
  //   传 90s，CDP send 缺省同步 90s→120s 保证 send 超时 > 页内超时（页内先炸进既有重试）。
  const FETCH_TIMEOUT = +(opt.timeoutMs || process.env.CL_FETCH_TIMEOUT || 30000);
  const expr = `(async () => {
    const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
    const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()), 'Content-Type': 'application/json' };
    const tok = localStorage.getItem('qf_token'); if (tok) headers['Qf-Access-Token'] = tok;
    try {
      const r = await fetch(${JSON.stringify('https://cli1.mobgi.com' + p)}, { method: 'POST', headers, credentials: 'include', body: ${JSON.stringify(JSON.stringify(body))}, signal: AbortSignal.timeout(${FETCH_TIMEOUT}) });
      const t = await r.text(); let j; try {
        const preciseIds = ${Boolean(process.env.CL_BOUND_AWEME_ID && ['/Toutiao/Tools/getIesAccountSearch','/Media/Account/getList'].includes(p))};
        j = JSON.parse(preciseIds ? t.replace(/"(advertiser_id|aweme_id)"\\s*:\\s*(\\d{15,})/g, '"$1":"$2"') : t);
      } catch { j = t.slice(0, 400); }
      return JSON.stringify({ http: r.status, body: j, raw: t.slice(0, 500000) });
    } catch (e) { return JSON.stringify({ err: String(e) }); }
  })()`;
  // 2026-10-17 作者令「加重试提容错」：网络级瞬时错误（TypeError: Failed to fetch 等 r.err，请求未达业务层）
  //   重试 ≤2 次、间隔 2s。业务错误（code!==0）不在此重试（-10002 走下方重登自愈）。
  //   写接口（strategySave）必须传 {retry:0} 禁重试——请求可能已达服务端，重发=重复建策略。
  const netTries = opt.retry === 0 ? 1 : 3;
  // 2026-10-24 限流退避（作者令「找出问题-解决问题-同步机器-重跑」）：读接口撞限流 → 按服务端 30s
  //   窗口退避重发（31s→36s→41s，CL_RATE_RETRY 调次数、缺省 3），整段「网络重试+10002 自愈+业务判」
  //   重走；网络级错误与非限流业务错误行为与原逻辑逐字一致（限流耗尽才落回原业务失败判据）。
  //   写接口 strategySave（{retry:0}）不进本层：维持「写接口禁重试」纪律，限流仍单发一次即抛（响亮失败、零重复策略）。
  const rateTries = opt.retry === 0 ? 1 : Math.max(1, +(process.env.CL_RATE_RETRY || 3));
  // 2026-10-27 上游 Server error 短退避（与限流分槽：限流 31s+、Server error 3s→8s；写接口 retry:0 不进）
  const srvTries = opt.retry === 0 ? 1 : Math.max(1, +(process.env.CL_SRVERETRY || 2));
  const maxLoop = Math.max(rateTries, srvTries);
  let r; let lastKind = ''; let kindN = 0; // lastKind: 'rate'|'srv'；kindN=该类已用退避次数
  for (let a = 0; a < maxLoop; a++) {
    if (a > 0) {
      const ms = lastKind === 'rate' ? (31000 + (kindN - 1) * 5000) : (3000 + (kindN - 1) * 5000);
      const tag = lastKind === 'rate' ? '限流退避' : 'Server error 退避';
      const cap = lastKind === 'rate' ? rateTries : srvTries;
      if (kindN >= cap) break; // 该类错误退避次数已尽
      console.error(`  [${tag}] ${p}，${Math.round(ms / 1000)}s 后重发 ${kindN + 1}/${cap}…`);
      await sleep(ms);
    }
    let rr;
    for (let i = 0; i < netTries; i++) {
      if (http) {
        try {
          const raw=await http.rawPost(p,JSON.stringify(body),{ms:FETCH_TIMEOUT});
          rr={body:J(raw),raw:raw.slice(0,500000)};
        } catch (error) {rr={err:error.message};}
      } else rr=J(await ev(expr));
      if (rr && !rr.err) break;
      if (i < netTries - 1) { console.error(`  [重试] ${p} 网络级失败(${String((rr && rr.err) || '').slice(0, 60)})，2s 后重发 ${i + 1}/2…`); await sleep(2000); }
    }
    // -10002 自愈：重登一次再试（禁循环；重登后 localStorage/cookie 已刷新，落页后重发即可）
    if (rr?.body && typeof rr.body === 'object' && +rr.body.code === -10002 && !http && !__clRelogined) {
      __clRelogined = true;
      if (!(await clRelogin())) throw new Error(`${p} 业务失败: ` + JSON.stringify(rr.body).slice(0, 240));
      rr = J(await ev(expr));
    }
    r = rr;
    if (!r) throw new Error(`${p} 请求失败: ` + JSON.stringify(r)); // 页面异常/EXC（非网络级，不打标，行为逐字不变）
    if (r.err) { const e2 = new Error(`${p} 请求失败: ` + JSON.stringify(r)); e2.net = true; e2.errText = String(r.err || ''); throw e2; } // 网络级已在上方重试 3 次，照原样抛（2026-11-05 RCA 步骤1 打标）
    if (r.body && typeof r.body === 'object' && r.body.code === 0) { lastKind = ''; kindN = 0; break; }   // 成功
    // 分类退避：限流走 rateTries、Server error 走 srvTries；非二者或该类耗尽 → 落回下方原判据
    const k = isRateBody(r.body) ? 'rate' : (isSrvErrBody(r.body) ? 'srv' : '');
    if (!k) break;
    if (k !== lastKind) { lastKind = k; kindN = 0; }
    kindN++;
    if (kindN >= (k === 'rate' ? rateTries : srvTries)) break; // 该类首试+退避已用尽
    // 继续下一轮（a++ 后在顶部按 lastKind 退避）
  }
  if (!r) throw new Error(`${p} 请求失败: ` + JSON.stringify(r)); // 页面异常/EXC（非网络级，不打标，行为逐字不变）
  if (r.err) { const e2 = new Error(`${p} 请求失败: ` + JSON.stringify(r)); e2.net = true; e2.errText = String(r.err || ''); throw e2; } // 2026-11-05 RCA 步骤1 出口处同口径打标
  if (!r.body || typeof r.body !== 'object' || r.body.code !== 0) throw new Error(`${p} 业务失败: ` + JSON.stringify(r.body).slice(0, 240));
  __clRaw = r.raw || '';
  return r.body.data;
};
// 从原始 JSON 文本精确提取大整数 ID（product_id 超 MAX_SAFE_INTEGER 时 JSON.parse 丢精度）
const extractExactIds = (raw, parsed) => {
  if (!raw || !parsed) return;
  const idRe = /"product_id"\s*:\s*(\d{15,})/g;
  // 2026-11-09 修（博建库 31 行探针实锤）：同前 12 位的近邻大数经 JSON.parse 会截成同一 float 串 →
  //   旧「exactMap 首中即取」把多行赋成同一个 id（31 行只剩 7 个唯一 id）→ CL_PRODUCT_ID/选行/写 cfg 全错。
  //   改「前缀队列按 raw 出现序消费」：JSON 键序/数组序与 raw 文本序一致 → 走查序==raw 序，逐行一一对应；
  //   前缀不同各走各队列、小 id（≤2^53 精确）不消费队列，旧库混排小 id 也不串位。
  const queues = new Map();
  let m; while ((m = idRe.exec(raw))) {
    const p = m[1].slice(0, 12);
    if (!queues.has(p)) queues.set(p, []);
    queues.get(p).push(m[1]);
  }
  const fix = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) { obj.forEach(fix); return; }
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (k === 'product_id' && typeof v === 'number' && Math.abs(v) > Number.MAX_SAFE_INTEGER) {
        const s = String(v);
        const q = queues.get(s.slice(0, 12));
        obj[k] = (q && q.length) ? q.shift() : s;
      } else if (typeof v === 'object') fix(v);
    }
  };
  fix(parsed);
};
// ── 升级版资产（EBP）微信小程序取数（2026-10-24 作者令「只能用升级版资产的小程序」）────────
//   接口 /Toutiao/ToutiaoEbpCuteWechatApplet/list，body={page,page_size,advertiser_ids:[组织号],keyword:名}
//   ⚠️ 实测 `name` 参数无效（传假名也回全量 19737），只有 `keyword` 生效 → 拉回后客户端精确匹配 name
//   「平台级实例」判据 = remark 为空 **且** path 不含书参数（bookId|book_id|id=|cnum=）——
//     书级实例 remark=书名、path 带 bookId，用错=策略整条指向他书；模板内亭亭悦读正是平台级（remark空/path空）
//   命中 ≠1 → exit 2 停问作者（禁猜、禁强写）：0 条=该平台小程序尚未进升级版资产，须作者先补建
const ebpWechatApp = async (wantName, wantIid = '') => {
  if (!CL_EBPID) stop('缺 CL_EBPID（EBP 组织号）——先跑 ocean-login，或 CL_EBPID 直传');
  const ORG = String(CL_EBPID);
  const rows = [];
  for (let pg = 1; pg <= 12; pg++) {
    const d = await clFetch('/Toutiao/ToutiaoEbpCuteWechatApplet/list', { page: pg, page_size: 100, advertiser_ids: [ORG], keyword: wantName });
    const list = (d && d.list) || [];
    rows.push(...list.filter(x => x && x.name === wantName));
    if (list.length < 100) break;
  }
  // ① 权威表优先（2026-10-24 作者给定 instance_id；常规/橙子→MINIAPP_IID、NB→CL_MINIAPP_NB，由调用方算好传入）
  //    ——仍做存在性核验：表里给的 instance 在升级版资产里查不到（资产被删/组织不符）→ 停问，绝不带病写入
  const iidWant = String(wantIid || '');
  if (iidWant) {
    const hit = rows.find(x => String(x.instance_id) === iidWant);
    if (hit) {
      console.log(`  [小程序取数] ${wantName} → 作者给定 instance_id=${iidWant}（资产id=${hit.id} ${hit.user_name}，已核验在库）`);
      return { id: hit.id, instance_id: iidWant, user_name: hit.user_name };
    }
    // 2026-10-24 作者令「并非小程序不能绑定别人的书，只要名字是对的就能用」：
    //   表给的 instance_id 未在本组织升级版资产命中 ≠ 不可用——**名字精确命中即可用**，
    //   回落按名取命中行的 instance_id（rows 已按 name===wantName 过滤），不再 exit 2 手动救场。
    if (rows.length) {
      const a = rows[0];
      console.warn(`  [小程序取数] ⚠️ 表给 instance_id=${iidWant} 未在升级版资产命中，但名字「${wantName}」精确命中 ${rows.length} 条 → 按名取 ${a.instance_id}（作者令 2026-10-24：名字对就能用，可绑别人的书）`);
      return { id: a.id, instance_id: String(a.instance_id), user_name: a.user_name };
    }
    console.error(`STOP: 小程序「${wantName}」在升级版资产内名字精确命中 0 条（组织 ${ORG}，表给 instance_id=${iidWant} 亦未命中）——名字必须命中才可用，停问作者`);
    process.exit(2);
  }
  // ② 兜底：权威表没有的名字（B/C 档未回填）→ 旧自动判据（remark 空 且 path 无书参）取唯一平台级实例
  const root = rows.filter(x => !String(x.remark_message || '').trim() && !/bookId|book_id|(^|&)id=|cnum=/i.test(String(x.path || '')));
  if (root.length !== 1) {
    console.error(`STOP: 「${wantName}」不在 account.MINIAPP_IID 权威表内，且自动判据取平台级实例=${root.length} 条（名字精确命中 ${rows.length} 条）——须唯一才可改写。`);
    if (root.length > 1) console.error('  候选: ' + root.slice(0, 6).map(x => `${x.instance_id}(${x.user_name})`).join(' / '));
    else if (rows.length) console.error('  现有行: ' + rows.slice(0, 4).map(x => `${x.instance_id}|${String(x.remark_message || '').slice(0, 12)}|${String(x.path || '').slice(0, 40)}`).join(' ;; '));
    console.error('  → 请把该平台小程序的平台级 instance_id 给我回填（常规/橙子→account.MINIAPP_IID；NB→account.CL_MINIAPP_NB）后重提');
    process.exit(2);
  }
  const a = root[0];
  console.log(`  [小程序取数] ${wantName} → 自动判据 instance_id=${a.instance_id}（权威表无此名，请回填）`);
  return { id: a.id, instance_id: String(a.instance_id), user_name: a.user_name };
};
if (B_SET?.route === 'wechat' && process.env.CL_UI === '1') {
  stop('微链路须通过创量 API 保存整条推广链接', 4);
}
if ((http || process.env.CL_SUBMIT === '1') && process.env.CL_UI === '1') stop('submit-config-invalid:自动提交需要 API 配置', 2);
if (process.env.CL_UI !== '1') {
  let saved = false;
  let saveRequested = false;
  // ── L0 分段打点（2026-11-06 作者令「提速计划第1段：先量后改」）：只加观测、零业务行为改动 ──
  //    mark(k)=从进入本块起的累计毫秒；出口统一吐一行 `[timing] {json}`（panel 抽取落盘 runner/tmp/l4-timing.jsonl）
  const T0 = Date.now();
  const TM = {};
  const mark = k => { TM[k] = Date.now() - T0; console.error(`[stage] ${k}`); };   // 2026-11-10 L4 进度条：实时吐段标记（stderr 纯观测；[timing] 照旧出口一次性 dump、零改动）
  const dumpTiming = extra => { try { console.log('[timing] ' + JSON.stringify(Object.assign({}, TM, extra || {}))); } catch (e) {} };
  try {
    mark('init');
    // 2026-11-03 ZERO_RW：零改写档不同步不选商品 → 不再依赖 CL_EBPID/CL_LIB_ID（L2 已冻结，ocean-env 可能不再刷新）；
    //   非零改写档（C/D、NB 手跑）维持原硬校验不变。
    if (!process.env.CL_RECOVERY_ACTION && !ZERO_RW && (!CL_EBPID || !CL_LIB_ID)) throw new Error('缺 ebpid/商品库ID：先跑 runner/ocean-login.mjs（或 CL_EBPID/CL_LIB_ID 直传）');
    if (!http && !process.env.CL_SKIP_NAV) {
      console.log('[api0] 导航创编页（会话就绪）');
      await send('Page.enable');
      await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' });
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
    }
    mark('nav');
    await clIdGate('api'); // 2026-11-12 RCA：建策略前身份核验（早于 pickTpl / strategySave / ledgerAppend）
    // Recovery branches before template scans, combination/advertiser claims, or strategySave.
    if (process.env.CL_RECOVERY_ACTION) {
      const recoveryStore=openRecoveryStore(), recovery=recoveryStore.read(process.env.CL_RECOVERY_ID);
      const expected=recovery.prepared;let sid=String(recovery.result?.strategyId||'');
      if (expected?.direct && process.env.CL_RECOVERY_ACTION === 'reconcile') {
        const { directSubmitJournal,mediaSubmitJournal } = await import('./l4-submit-journal.mjs');
        const chain = process.env.L1_CHAIN || (VARIANT === 'NB' ? 'nb' : 'std');
        const fact = expected.advertiserIds ? mediaSubmitJournal(acc(),recovery.input.row.l8Follow?.book || BOOK_FULL || BOOK,chain,recovery.input.row.platform,expected.advertiserIds,recovery.input.opt.replayRound).read()
          : directSubmitJournal(acc(), BOOK_FULL || BOOK, chain, recovery.input.row.platform, recovery.input.opt.accSet, recovery.createdAt).read();
        const accepted = fact?.requestId === recovery.id && fact.status === 'accepted' && /^[1-9][0-9]{0,31}$/.test(String(fact.taskId));
        console.log('[submit-state] ' + JSON.stringify(submitState(accepted ? 'accepted' : 'unknown', {
          taskId: accepted ? fact.taskId : '', reason: accepted ? 'accepted' : 'submit-response-unknown',
        })));
        ws?.close(); process.stdout.write('', () => process.exit(accepted ? 0 : 6));
        await new Promise(() => {});
      }
      if(!expected || !['submit-resume','reconcile'].includes(process.env.CL_RECOVERY_ACTION)) stop('恢复证据不足，仅保留待核对',4);
      const api=await import('./cl-submit-api.mjs');
      const detail=await api.readRecoveryStrategy(PORT,sid,{...expected,createdAt:recovery.createdAt,updatedAt:recovery.updatedAt});sid=String(detail.strategyId);const cfg=detail.configAreaData;
      if(detail.strategyName!==expected.strategyName || (!expected.legacy&&strategyFingerprint(cfg)!==expected.fingerprint) || String(cfg.namingRule?.projectName||'')!==expected.namingCode) stop('恢复策略配置已变化，未重新保存或提交',4);
      const materialOrgId = process.env.CL_MATERIAL_ORG_ID;
      if (process.env.CL_RECOVERY_ACTION === 'submit-resume' && materialOrgId &&
          (cfg.creativeConfig?.uploadTarget !== 'ebp' || String(cfg.creativeConfig?.ebpAdvertiserId || '') !== materialOrgId)) {
        stop('恢复策略的素材组织与原选择不符，未提交', 4);
      }
      if(expected.legacy){
        const row=recovery.input.row;
        if(String(cfg.microLink?.autoPath||'')!==row.page || String(cfg.microLink?.autoParams||'')!==row.params)stop('历史策略启动契约与原L1不符，仅待核对',4);
        expected.fingerprint=strategyFingerprint(cfg);recovery.prepared=expected;recoveryStore.write(recovery);
      }
      reportSaveState('verified',sid,'api-verified');
      const vars={strategyId:sid,products:cfg.selectedProducts||[],autoPath:cfg.microLink?.autoPath||'',autoParams:cfg.microLink?.autoParams||'',awemes:(cfg.selectedAwemes||[]).map(x=>({aweme_id:x.aweme_id,aweme_name:x.aweme_name})),config:cfg};
      if(process.env.CL_RECOVERY_ACTION==='reconcile' && recovery.input.opt.autoSubmit===false) {
        ws?.close();process.stdout.write('',()=>process.exit(0));await new Promise(()=>{});
      }
      if(process.env.CL_RECOVERY_ACTION==='reconcile') {
        const result=await api.reconcileSubmitApi({port:PORT,acct:acc(),strategyId:sid,namingCode:expected.namingCode,products:vars.products,awemes:vars.awemes,bookName:BOOK_FULL||BOOK,chainKey:process.env.L1_CHAIN||''});
        console.log('[submit-state] '+JSON.stringify(submitState(result.ok?'verified':'unknown',{requested:true,taskId:result.taskId||'',reason:result.ok?'verified':'verification-failed'})));
        ws?.close();process.stdout.write('',()=>process.exit(result.ok?0:6));
      } else {
        await runSubmitChain(vars);ws?.close();process.stdout.write('',()=>process.exit(0));
      }
      await new Promise(()=>{}); // Never fall through to creation while stdout exit drains.
    }

    // 1. 策略清单：找平台模板 + 同名冲突检测（同名 → dupGate 12h 防重窗：<12h dupStop exit 9、≥12h 放行新建）
    // 2026-10-19 作者令固化「<平台>+数字 模板自动寻找落位」：模板名=平台名+数字（B 七猫实名 七猫545556、缺省 七猫8910 不存在），
    //   且首页 100 条可能不含老模板（batch-20261019-1026 B 侧 L4 首跑实证：首页候选无任何七猫模板）→ 逐页扫全量、模板命中即记、
    //   rowsAll=全量清单（同名冲突检测也升级为全库，原来只看第 1 页）
    const t0 = Date.now();
    let pk = { row: null, name: '', mode: 'none' };
    const rowsAll = [];
    // 2026-11-12 RCA：原硬编码 10 页×100=1000（2026-10-19「首页100不含老模板→逐页扫全量」时随手设的上限）→ 策略总量 1005+ 后模板掉出窗底（NB-九州 第1001位实锤）。上限必须=ceil(total_count/100)，禁写死页数。
    const CAP_PG = 500;   // 绝对上限：total_count 异常膨胀时兜底，防无限翻页
    let maxPg = 100;      // 缺省回落档=「满页续翻 + 短页即停 + cap 100 页」：首页 total_count 缺失/非法时生效
    let knownTotal = null, listComplete = false;
    for (let pg = 1; pg <= maxPg; pg++) {
      const lp = await clFetch('/Toutiao/OcBatch/strategyList', { page: pg, page_size: 100 });
      const rowsP = lp.list || [];
      if (pg === 1) {    // 甲案（2026-11-12 RCA）：首页回包读 total_count → maxPg=ceil(total/100)
        const tc = Number(lp && (lp.total_count ?? (lp.page_info && lp.page_info.total_count)));
        if (Number.isInteger(tc) && tc >= 0) knownTotal = tc;
        if (Number.isFinite(tc) && tc > 0) maxPg = Math.min(CAP_PG, Math.ceil(tc / 100));
      }
      rowsAll.push(...rowsP);
      if (!rowsP.length) { listComplete = true; break; }
      // Resolve only after the complete scan: duplicate templates can live on later pages.
      if (rowsP.length < 100 || (knownTotal !== null && rowsAll.length >= knownTotal)) { listComplete = true; break; }
    }
    if (!listComplete || (knownTotal !== null && rowsAll.length < knownTotal)) throw new Error('template-list-incomplete：策略清单未完整读完，禁止在部分列表中选择模板');
    pk = pickTpl(rowsAll, STRATEGY);
    if (!pk.row) throw new Error(`模板策略未找到: ${STRATEGY || `前缀 ${TPL_PREFIX}<N>（${isT1() ? '一类档' : '二类档'}模板未就绪）`}（候选 ${rowsAll.map(s => s.strategyName).join('/')}）`);
    TPL_NAME = pk.name;
    TPL_ROW_ID = String(pk.row.strategyId || ''); // 传给下方 UI 路的小程序校验段（复用，免二次拉列表漏检）
    if (pk.mode !== 'exact') console.log(`  [模板] 平台名+数字命中: ${TPL_NAME}（${pk.mode}；号段=账号段，忽略）`);
    const tpl = pk.row;
    mark('list');
    const det = await clFetch('/Toutiao/OcBatch/strategyDetail', { id: tpl.strategyId });
    extractExactIds(__clRaw, det); // 2026-11-03：ZERO_RW 下 product_id 直取自模板 detail，大数经 raw 保真（原仅 getProductList 调用点修精度）
    const cfg = det.configAreaData;
    if (!cfg) throw new Error('detail 无 configAreaData');
    if (process.env.CL_MATERIAL_ORG_ID) {
      cfg.creativeConfig = { ...cfg.creativeConfig, uploadTarget:'ebp', ebpAdvertiserId:process.env.CL_MATERIAL_ORG_ID };
    }
    if (B_SET) assertTemplateStructure(det, TPL_NAME, { wholePromotionLink: B_SET.route === 'wechat' });
    mark('detail');
    // 1b. 小程序（2026-10-24 作者令改：传参+跑手改写，且**只能用升级版资产的小程序**）
    //   目标名/实例按**变体**分流：
    //     · NB 变体   → B 侧那套小程序（account.CL_MINIAPP_NB[档][账号][平台]，名字与常规不同）；
    //                    未回填（九州）→ exit 2 停问，禁猜禁回落常规那套
    //     · 其余变体  → A 侧常规小程序（account.MINIAPP_MAP[平台] + MINIAPP_IID 实例表）
    //     · CL_MINIAPP 显式给名 → 覆盖以上（逃生口；实例只能按常规表找，找不到走兜底判据）
    //   与模板内一致 = 零改写；不一致 → ebpWechatApp() 改写 selectedMicroApp（标量；Map/List 实测恒空 uniform）
    let miniWant = '', miniIid = '', cNbPrebind = false;
    if (process.env.CL_MINIAPP && process.env.CL_MINIAPP !== 'auto') {
      miniWant = process.env.CL_MINIAPP; miniIid = miniappIidOf(miniWant);
    } else if (VARIANT === 'NB') {
      // 2026-11-09 作者令「模版本身不就绑定好了小程序吗」→ **NB 模板预绑直用零改写**（A/B/C 统一）：
      //   不查 CL_MINIAPP_NB（不必手工回填 iid），小程序=模板 selectedMicroApp 零改写（同 C·NB 口径）
      cNbPrebind = true;
    } else {
      // 2026-11-02 T0 修订（作者确认）：**L4 小程序直读 L1 三参数真源** `runner/l1-params.json`（与 L1 跑手同一份数据，
      //   语义等价「L1 契约带过来」，省掉 stdout→网关→stage4-input 一层搬运与一次网关重启）。
      //   读序与 l1-params.json 自身 readOrder 一致：env(CL_MINIAPP) > NB 表 > **l1Miniapp 真源** > MINIAPP_MAP 硬编码兜底；
      //   文件缺失/账号非 A/B/平台 frozen(宜阅) → l1Miniapp 返 null → 自动落回硬编码 = 行为零变化。
      miniWant = l1Miniapp(PLATFORM, acc(), 'std') || MINIAPP_MAP[PLATFORM];
      miniIid = miniappIidOf(miniWant);
      if (l1Miniapp(PLATFORM, acc(), 'std')) console.log(`  [小程序来源] l1-params.json 真源: ${miniWant}（平台=${PLATFORM} 账号=${acc()}）`);
    }
    if (!miniWant && !cNbPrebind) stop(`平台无小程序映射: ${PLATFORM}（account.MINIAPP 表）`);
    const miniGot = cfg.selectedMicroApp && cfg.selectedMicroApp.name;
    if (cNbPrebind) {
      console.log(`  [小程序] NB·C 模板预绑直用零改写: ${miniGot || '(空)'}`);
    } else if (l4MiniappMatches(PLATFORM, acc(), miniWant, miniGot)) {
      console.log(`  [小程序] 模板绑定已认可，零改写: ${miniGot}（期望=${miniWant}）（instance_id=${(cfg.selectedMicroApp || {}).instance_id || '?'}）`);
    } else if (ZERO_RW) {
      // 2026-11-03 ZERO_RW：模板预绑小程序≠平台应绑值 → 零改写档禁改写（改写=复杂步骤，作者令舍弃），
      //   也不静默带错绑入策略 → 停问作者（修模板绑定或作者明令放行改写位后再跑）。
      console.error(`STOP: 零改写档小程序不匹配——平台=${PLATFORM} 应绑=${miniWant}，模板内=${miniGot || '(空)'}。作者令 AB L4 全用模板预绑值零改写（2026-11-03），禁改写 → 请先修模板绑定后重跑，停问作者。`);
      process.exit(2);
    } else if (!process.env.CL_MINIAPP) {
      console.error(`STOP: 小程序与平台不匹配——平台=${PLATFORM} 应绑小程序=${miniWant}，模板内=${miniGot || '(空)'}。未开 CL_MINIAPP 改写位，阻断策略创建。`);
      process.exit(2);
    } else {
      const app = await ebpWechatApp(miniWant, miniIid);
      cfg.selectedMicroApp = { ...(cfg.selectedMicroApp || {}), instance_id: app.instance_id, micro_app_instance_id: app.instance_id, name: miniWant, app_name: miniWant };
      console.log(`  [小程序改写] ${miniGot || '(空)'} → ${miniWant}（变体${VARIANT || '常规'}）｜升级版资产 instance_id=${app.instance_id} 资产id=${app.id} ${app.user_name}`);
      console.log(`  [小程序改写] ⚠️ app_id 保留模板原值「${(cfg.selectedMicroApp || {}).app_id || '(空)'}」——升级版资产表无 app_id 字段（巨量侧资产号），试点请在创量后台核对小程序显示`);
    }
    mark('mini');
    // 1c. 投放面板按模式配置（计划：常规断言模板预置值；nobid 跑手写面板）
    // 2026-10-26 C 档面板基线（作者令「面板 999999/10 照跑」）：C=日预算 999999/固定出价 10（模板 39093 实测同值）；
    //   A=99999/28、B=99999/10（2026-10-16 作者令「就按10跑」）不变
    // ✅ 2026-11-08 作者裁决「基线改 36」：C 创量口换新账户后常规模板 45285-45293 实测 fixedValue=36 → C 基线 10→36
    //   （预算 999999 不变；旧「面板 999999/10」口径对 C 作废，A/B 零变化）
    // ✅ 2026-11-09 作者裁决「定 999999，代码不动」：9305 实探 45285-45289=999999（七猫/边锋/知乎/掌阅/番茄）；
    //   45290-45293=9999999（点众/星空/九州/凤凰网）→ 跑那四张会被本断言拦（exit 2 停问），待作者后台统一后再说
    // ✅ 2026-11-10 作者裁决「九州出价是 10」+ A 换新创量号后 7 条常规模板实测 fixedValue=10（九州/掌阅曾缺字段，
    //   作者后台补齐后复测亦=10）→ A 基线 28→10（旧 28 属旧号 `抖大-常规-董-50` 时代，随换号作废）。
    if (runPreset) {
      cfg.bidConfig = MODE === 'nobid'
        ? { ...cfg.bidConfig, strategy: 'max_convert' }
        : { ...cfg.bidConfig, strategy: 'stable_cost', bidMode: 'fixed' };
    } else {
      const BID_FIXED = apOr('BID_FIXED', acc() === 'B' ? 10 : acc() === 'C' ? 36 : 10); // 2026-01-08 T7：account.json 可覆盖（缺键=停问）
      if (MODE === 'regular') {
        const b = cfg.bidConfig || {};
        // ✅ 2026-11-09 作者裁决「跑手不再管日预算，此值随意客户调动」：budget 移出断言（只展示不校验）；
        //   稳定成本/固定出价防呆保留（模板被改仍拦）——谢雨洁机两模板预算 9999999/9999999.99 实锤单值断言无法两全
        if (b.strategy !== 'stable_cost' || b.bidMode !== 'fixed' || b.fixedValue !== BID_FIXED) {
          console.error(`STOP: 常规面板值不符（应=稳定成本/固定出价${BID_FIXED}）: budget=${cfg.dailyBudget}(日预算客户自调不校验) ${JSON.stringify(b)}。模板被改过，阻断。`);
          process.exit(2);
        }
        console.log(`  [面板] 常规断言 ok: 稳定成本/固定出价${BID_FIXED}（budget=${cfg.dailyBudget} 客户自调不校验）`);
      } else {
        cfg.dailyBudget = 100; // 2026-11-13 作者令「现在硬编码100」（原 300，仍不跟随模板）
        cfg.bidConfig = { ...(cfg.bidConfig || {}), strategy: 'max_convert' };
        console.log('  [面板] nobid 写入: 最大转化/100（出价输入禁用，fixedValue 保留）');
      }
    }
    // 2. 账户：引擎号已预生成在模板内（selectAccountList 保留原值，不再选号）
    //    ── 2026-11-10 C·NB 轮换档（ROTATE）：本段把模板预绑账户换成账本表序下一个（见文件头 ROTATE 注释）──
    let sel = cfg.selectAccountList || [];
    if (!sel.length) throw new Error('模板 selectAccountList 为空（引擎号未预生成），停下问用户');
    let accIds = sel.map(a => a.advertiser_id);
    console.log('  账户(模板预置)', sel.map(a => a.advertiser_nick).join('/'));
    mark('panel');
    // 2026-10-31 作者令：原「命名冲突检测：同名自动追加 v2/v3（计划核心修改5）」**整段废除**——
    //   续号把重复建策略洗成正常成功（逃跑路线）→ 同名按 12h 防重窗判定（<12h dupStop exit 9、≥12h 放行新建）；
    //   点众双槽的区分改走命名正名 CL_NAME_SUFFIX（`-槽A`/`-槽B`），不再靠改名绕过。
    // 2026-11-01 作者令：同名闸改 12h 窗（dupGate，双源=实盘 rowsAll + 本机台账），<12h 才拦、≥12h 放行新建同名。
    let finalName = BASE_NAME;
    if (process.env.CL_L4_ZERO_DEDUP !== '1') dupGate(finalName, rowsAll);
    // 4. 商品 ── 2026-11-03 作者令 ZERO_RW（AB 常规零改写）：不同步、不轮询、不选行、不写 selectedProducts/platformId
    //   → 直接用模板预绑商品行（prod=cfg.selectedProducts[0]），L1 参数（LINK）仍由下方第 6 步直传；
    //   非零改写档（C/D、NB 手跑）维持原「同步→轮询→按名/ID 精确选行」全量路不变。
    let prod = null;
    let dySel = [];
    if (ZERO_RW) {
      prod = (cfg.selectedProducts || [])[0] || null;
      if (!prod || prod.product_id == null || String(prod.product_id) === '') {
        stop(`零改写档模板无预绑商品（strategyDetail configAreaData.selectedProducts 空）：模板=${TPL_NAME}。作者令「商品也用模板预绑」（2026-11-03）→ 请先在创量后台给该模板绑商品行，停问作者`);
      }
      console.log(`  [零改写] 商品=模板预绑 ${String(prod.product_id)} ${prod.product_name || prod.name || '(名见后台)'}（禁选行禁改写）`);
      // 5. 抖音号（零改写档）：直接用模板预绑 selectedAwemes——不调 getIesAccountSearch、不查风险、不写 cfg
      dySel = Array.isArray(cfg.selectedAwemes) ? cfg.selectedAwemes : [];
      if (!dySel.length) {
        stop(`零改写档模板无预绑抖音号（strategyDetail configAreaData.selectedAwemes 空）：模板=${TPL_NAME}。作者令 AB L4 全用模板预绑值（2026-11-03）→ 请先在创量后台给该模板绑抖音号，停问作者`);
      }
      console.log(`  [零改写] 抖音号=模板预绑 ${dySel.map(r => r.aweme_name || r.aweme_id).join('/')}（禁选号禁改写）`);
      mark('product'); mark('ies'); mark('risk');
    } else {
    if (LOOKUP_COMBO_PRODUCT) {
      if (!PRODUCT_ID) throw new Error('排列组合缺少已分配的商品 ID');
      console.log(`  [排列组合] 在商品库 ${CL_LIB_ID} 查找已分配商品 ${PRODUCT_ID}`);
    } else {
      await clFetch('/Toutiao/EbpDpa/createBatchSyncDpaProductTask', { product_platform_ids: [+CL_LIB_ID], advertiser_id: +CL_EBPID });
    }
    // ── 2026-11-11 RCA（商品快照停更被误报「作者圈定 ID 未命中」）：轮询窗统计 + 停更提前判 ──
    //   取舍：原 8轮×10s(80s) < 正常同步延迟 1~4min → 加宽 24轮×10s(240s) 救慢同步；
    //   但 EBP→创量快照停更（平台级调度停滞，10-29/11-10 同款）时 240s 全是空转 →
    //   连续 6 轮（60s）快照零增长（窗内无新行且行时间不前移）→ 提前判「疑似快照停更」快败，不烧满 240s。
    //   行级时间字段=2026-11-11 wyh 9226 @raw 档实测 create_time/update_time；接口 data 无 total 键 → 行数用累计扫描行数。
    const snapNameKey = BOOK_FULL || BOOK;
    const TS_KEYS = ['create_time', 'update_time'];
    const tsNum = v => { const n = Date.parse(String(v || '').replace(' ', 'T')); return Number.isFinite(n) ? n : null; };
    let totalFirst = 0, totalLast = 0;      // 首/末轮累计扫描行数
    let maxRowTs = null, maxRowTsRaw = '';  // 行级时间字段最大值（数值 / 原始串）
    let baseIds = null, baseTs = null;      // 首轮快照基线（新增/前移判据）
    const allIds = new Set();               // 窗内见过的全部 product_id
    let newRowsInWindow = 0;                // 窗内相对首轮新增行数
    let growStreak = 0;                     // 连续零增长轮数（>=6 提前判停更）
    const sameNameRows = [];                // 按名复核候选（**仅诊断分类，禁写入 cfg.selectedProducts**——「禁回落按名猜行」红线原样保留）
    // 报错三分（替换原 :884 PRODUCT_ID 分支；非 PRODUCT_ID 分支文案逐字保留）。
    //   诊断块：库/行数/窗内新增/最新行时间/同步任务提交——同步任务非 code=0 时 clFetch 即抛错到不了本函数 → 恒 ok。
    const missErr = () => {
      if (!PRODUCT_ID) return new Error(`商品库(${CL_LIB_ID})无此书「${BOOK_FULL || BOOK}」——先跑第二阶段入库（或书名不符${BOOK_FULL ? '' : '；缺 bookName 全名时不再前缀猜行'}）`);
      const diag = ` | 库=${CL_LIB_ID} 行数=${totalLast || '?'} 窗内新增=${newRowsInWindow} 最新行时间=${maxRowTsRaw || '无'} 同步任务提交=ok`;
      if (sameNameRows.length) {
        const cands = [...new Map(sameNameRows.map(x => [String(x.product_id), x])).values()];
        return new Error(`快照内同名行存在但 ID≠CL_PRODUCT_ID（列候选禁选行）: ` + cands.slice(0, 6).map(x => `${x.product_id} ${x.name}`).join(' / ') + diag);
      }
      const grew = newRowsInWindow > 0 || (maxRowTs != null && baseTs != null && maxRowTs > baseTs);
      if (grew) return new Error(`行未进快照（同步延迟/未含本行）——巨量侧在库则等同步后重跑，勿反复重试` + diag);
      return new Error(`创量快照未同步/停更（EBP→创量平台调度停滞，10-29/11-10 同款）——非 ID 未命中；禁空转轮询、禁立即重跑，见 docs/EXPERIENCE.md 同日条目` + diag);
    };
    // 2026-10-16 作者令「全做」：① 旧实现写死 page:1（循环里从不翻页）→ 库超 100 行时老行永远看不见
    //   （实测 t10=10-11 建的行、t1 更早的行 均落在第 1 页 100 条之外 → 报「无此书」，而 ocean-add 预检精确同名是命中的）
    // ② 去掉 advertiser_ids 过滤 = 作者令「不用考虑账号」，按平台（商品库）取数
    for (let pass = 0; pass < 24 && !prod; pass++) {   // 2026-10-16：8轮×10s；2026-11-11 RCA：加宽 24轮×10s(240s) 救慢同步（取舍见上方窗头注释）
      for (let page = 1; page <= 20 && !prod; page++) {
        const pr = await clFetch('/Toutiao/EbpDpa/getProductList', { product_platform_id: +CL_LIB_ID, page, page_size: 100 });
        extractExactIds(__clRaw, pr);   // 修复大数 product_id 精度丢失（JSON.parse 丢尾数）
        const prows = pr.list || [];
        if (!prows.length) break;       // 空页=已到末页，换下一轮
        // ── 快照统计（2026-11-11 RCA）：PRODUCT_ID 与按名两路都累计（A 类按名复核需全量行）──
        totalLast += prows.length;
        for (const x of prows) {
          const xid = String(x.product_id);
          if (!allIds.has(xid)) allIds.add(xid);
          for (const k of TS_KEYS) {
            const n = tsNum(x[k]);
            if (n != null && (maxRowTs == null || n > maxRowTs)) { maxRowTs = n; maxRowTsRaw = String(x[k]); }
          }
          if (snapNameKey && (x.name === snapNameKey || String(x.name || '').trim() === String(snapNameKey).trim())) sameNameRows.push(x);
        }
        // 2026-10-26 作者圈定行（CL_PRODUCT_ID）：同名多行撞名时按 ID 直选（batch-20261026-2204 C 库同名 3 行
        //   =2 串档脏行+1 本批新行，作者裁决「用 1793023509048964521」）——ID 命中即用、未命中继续翻页/轮询，
        //   最终未命中明确报错，**禁回落按名猜行**（product_id 大数须经 extractExactIds 保真后字符串比对）
        if (PRODUCT_ID) {
          prod = prows.find(x => String(x.product_id) === String(PRODUCT_ID)) || null;
          continue;
        }
        // 精确名优先（2026-10-09 坑：库内曾现同步任务拉入的尾空格同名行，trim 模糊命中会抢走二阶段行）
        // 2026-10-29 根治：优先 CL_BOOK_FULL 全名精确；**无全名禁前缀唯一静默取行**（A侧重生后错绑玲珑蛊）
        const nameKey = BOOK_FULL || BOOK;
        // 2026-11-09 同名多行守卫（design §5.3）：精确同名 ≥2 行=撞名 → 停问列候选（CL_PRODUCT_ID 直选可绕）——
        //   原 .find 静默取首页首行（2026-10-26 C 库同名 3 行实锤的错绑洞）；ZERO_RW 不经本段，A/B 常规零影响
        const exacts = prows.filter(x => x.name === nameKey || String(x.name || '').trim() === String(nameKey).trim());
        if (exacts.length > 1) throw new Error(`商品精确同名「${nameKey}」命中${exacts.length}行撞名，停问作者（可用 CL_PRODUCT_ID 直选）: ` + exacts.slice(0, 6).map(x => `${x.product_id} ${x.name}`).join(' / '));
        prod = exacts[0] || null;
        if (!prod) {
          const pre = prows.filter(x => String(x.name || '').startsWith(String(nameKey).trim()));
          if (!BOOK_FULL) {
            // 截断名前缀：多行=撞名停问；**唯一命中也禁静默取行**（无法证明对书，错书唯一前缀=无声错绑）
            if (pre.length === 1) throw new Error(`缺 CL_BOOK_FULL 全名，禁前缀静默取行；截断名「${nameKey}」唯一命中「${pre[0].name}」(id=${pre[0].product_id})——请在 stage4-input 带 bookName 后重跑 L4`);
            if (pre.length > 1) throw new Error(`商品前缀「${nameKey}」命中${pre.length}行撞名，停问作者: ` + pre.slice(0, 6).map(x => `${x.product_id} ${x.name}`).join(' / '));
          } else if (pre.length === 1) {
            prod = pre[0]; // 全名前缀唯一命中（尾空格/同步亚秒差），可接受
          } else if (pre.length > 1) {
            throw new Error(`商品全名前缀「${nameKey}」命中${pre.length}行撞名，停问作者: ` + pre.slice(0, 6).map(x => `${x.product_id} ${x.name}`).join(' / '));
          }
        }
      }
      if (LOOKUP_COMBO_PRODUCT) {
        if (!prod) throw new Error(`排列组合未找到已分配的商品 ID ${PRODUCT_ID}（商品库 ${CL_LIB_ID}，本轮读取 ${totalLast} 行）。请核对所选商品库及档内商品表。`);
        break;
      }
      // ── 轮末：统计落账 + 停更提前判（2026-11-11 RCA 取舍=加宽窗救慢同步、零增长早退救停更）──
      if (pass === 0) { baseIds = new Set(allIds); baseTs = maxRowTs; totalFirst = totalLast; }
      else {
        newRowsInWindow = allIds.size - baseIds.size;
        const grew = newRowsInWindow > 0 || (maxRowTs != null && baseTs != null && maxRowTs > baseTs);
        growStreak = grew ? 0 : growStreak + 1;
      }
      if (!prod) {
        console.error(`  [商品] 第${pass + 1}轮未见「${BOOK}」，行数=${totalLast} 窗内新增=${newRowsInWindow} 最新行时间=${maxRowTsRaw || '无'}，继续等同步…`);
        if (growStreak >= 6) throw missErr();   // 连续 6 轮（60s）快照零增长 → 提前判疑似快照停更快败，不烧满 240s
        await sleep(10000);
      }
    }
    if (!prod) throw missErr();
    cfg.platformId = +CL_LIB_ID;
    cfg.selectedProducts = [{ ...prod, product_id: String(prod.product_id), product_name: prod.name }];
    console.log('  商品', String(prod.product_id), prod.name);
    mark('product');
    // ── 2026-11-10 C·NB 账户轮换（ROTATE，见文件头）：商品行确认后、抖音号/路径参数填入前换号 ──
    //    取号位置=商品确认之后（防「商品库无此书」类失败白烧账本号；语义仍是「拿到参数准备填入模版之前」换号）。
    if (ROTATE) {
      const tplAcc = sel.map(a => a.advertiser_nick).join('/');
      let want;
      if (process.env.CL_ACC_ID) {
        want = { id: String(process.env.CL_ACC_ID), name: '', index: 0 };
        console.log(`  [账户轮换] CL_ACC_ID 指定 ${want.id}（不进账本）`);
      } else if (process.env.CL_NO_SAVE === '1') {
        want = NB_REUSE ? accPreviewCycle() : accPreview();
        if (!want) throw new Error('账户轮换池用尽（预演取号）——停问作者补池，禁回落模板账户');
        console.log(`  [账户${NB_REUSE ? '复用' : '轮换'}][预演不落账${NB_REUSE ? '·循环' : ''}] 表序#${want.index} ${want.name}(${want.id})`);
      } else {
        want = NB_REUSE ? accClaimCycle(BOOK_FULL || BOOK, undefined, undefined, process.env.CL_EXPECT_ADVERTISER) : accClaim(BOOK_FULL || BOOK, undefined, undefined, process.env.CL_EXPECT_ADVERTISER);
        if (!want) throw new Error('账户轮换池用尽——停问作者补池，禁回落模板账户');
        console.log(`  [账户${NB_REUSE ? '复用' : '轮换'}]${NB_REUSE ? '循环发放' : '账本发放'} 表序#${want.index} ${want.name}(${want.id}) ← 《${BOOK_FULL || BOOK}》`);
      }
      // 取行=「选择媒体账户」弹窗同数据源（2026-11-10 探针抓包定稿：Media/Account/getList + search_field=advertiser_id）
      const gl = await clFetch('/Media/Account/getList', {
        companys: [], advertiser_type: 1, advertiser_status: 1, grant_type: '2', media_project_id: '',
        media_type: 'toutiao', page: 1, page_size: 20, total_count: 0, order_field: 'company', order_type: 'asc',
        service_ids: [], search_field: 'advertiser_id', search_keyword: String(want.id), search_type: 'like',
        'Not-Reset-MediaAccount-Conn': true,
      });
      const glRows = Array.isArray(gl) ? gl : ((gl && (gl.list || gl.rows || gl.data)) || []);
      const hit = glRows.filter(x => String(x.advertiser_id) === String(want.id));
      if (hit.length !== 1) throw new Error(`账户行取数不符——ID=${want.id} 命中 ${hit.length} 行（须=1，禁猜禁拼行）`);
      const row = hit[0];
      // 2026-11-14 v2：B·档池（NB_ROT_B）的 name 是用户手填展示名，与创量昵称可不同 → 只告警不拦（id 精确命中=存在性已证）；C/A/客户机池名=平台昵称原样，照旧硬校验
      if (want.name && String(row.advertiser_nick) !== want.name) {
        if (NB_ROT_B) console.error(`  [账户轮换] ⚠️ 池名「${want.name}」≠创量昵称「${row.advertiser_nick}」（B 档池名仅展示，id=${want.id} 已精确命中放行）`);
        else throw new Error(`账户名不符——池表 ${want.name} vs 平台 ${row.advertiser_nick}，停问作者`);
      }
      cfg.selectAccountList = [row];
      sel = [row]; accIds = [row.advertiser_id];
      ROT = { accId: String(row.advertiser_id), accName: String(row.advertiser_nick), accIndex: want.index, tplAcc };
      console.log(`  [账户轮换] ${tplAcc} → ${ROT.accName}(${ROT.accId}) 表序#${want.index || '-'}（填参前换号完成）`);
      console.log(`[rotacc] ${ROT.accName}|${ROT.accId}`); // 2026-11-10 L4 页「媒体账户」列：panel 解析此行取精准账户名（名|ID，stdout 契约行）
      mark('accrotate');
    }
    // ── 2026-11-13 C·常规 cid-2 换套（STD_ROTATE，spec §5.3）：模板不变，预绑50 → 池表序前50 ──
    //    位置同 ROTATE（商品确认后、抖音号/路径参数填入前）；cid-1 不进本分支=模板 50 逐字节原样。
    if (STD_ROTATE) {
      const tplAcc = sel.map(a => a.advertiser_nick).join('/');
      const pool = STD_ROTATE_C ? JSON.parse(fs.readFileSync(STD2_POOL_URL, 'utf8')) : requestedAdvertisers ? selectedPool(B_SET.pool,requestedAdvertisers) : B_SET.pool; // C=assets 池文件（逐字节不动）；B=档内 pool（缺失已在入口 throw）
      // 2026-11-14 v2 作者令「有几个上几个、不硬性要求50」：B=档池**整池**注入（N=池长，≥1 保存期已校验）；C=cid-2 表序前50 逐字节原语义
      const want = STD_ROTATE_C ? (Array.isArray(pool) ? pool : []).slice(0, STD2_N) : (Array.isArray(pool) ? pool : []);
      const N = want.length;
      if (STD_ROTATE_C && N < STD2_N) throw new Error(`${STD_SET_ID} 账户池不足 ${STD2_N}（实 ${N}）——停问作者补池，禁回落模板账户`);
      if (!STD_ROTATE_C && N < 1) throw new Error(`${STD_SET_ID} 账户池为空——停问作者补池，禁回落模板账户`);
      const wantIds = want.map(x => String(x.id));
      if (new Set(wantIds).size !== wantIds.length) throw new Error(`${STD_SET_ID} 账户池前${N} 有重复 id——停问作者`);
      console.log(`  [常规换套] ${STD_SET_ID} 池表序前${N}: ${want[0].name}..${want[N - 1].name}（模板原账户 ${tplAcc} 不用）`);
      // 取行=「选择媒体账户」弹窗同数据源（Media/Account/getList）：分页拉全 → 缺的逐 id 精确搜兜底
      const glCall = (pg, kw) => clFetch('/Media/Account/getList', {
        companys: [], advertiser_type: 1, advertiser_status: 1, grant_type: '2', media_project_id: '',
        media_type: 'toutiao', page: pg, page_size: 100, total_count: 0, order_field: 'company', order_type: 'asc',
        service_ids: [], search_field: 'advertiser_id', search_keyword: String(kw || ''), search_type: 'like',
        'Not-Reset-MediaAccount-Conn': true,
      });
      const rowsOf2 = x => (Array.isArray(x) ? x : ((x && (x.list || x.rows || x.data)) || []));
      const amap = new Map();
      for (let pg = 1; pg <= 30 && !wantIds.every(id => amap.has(id)); pg++) {
        const rs = rowsOf2(await glCall(pg, ''));
        for (const x of rs) amap.set(String(x.advertiser_id), x);
        if (!rs.length || rs.length < 100) break;
      }
      for (const id of wantIds.filter(x => !amap.has(x))) {          // 兜底：逐 id 精确搜
        const hit = rowsOf2(await glCall(1, id)).filter(x => String(x.advertiser_id) === id);
        if (hit.length === 1) amap.set(id, hit[0]);
      }
      const missing = wantIds.filter(id => !amap.has(id));
      if (missing.length) throw new Error(`${STD_SET_ID} 前${N} 有 ${missing.length} 个账户在创量取不到行（${missing.slice(0, 5).join(',')}…）——停问作者，禁猜禁回落模板账户`);
      const rows50 = wantIds.map(id => amap.get(id));                 // 按池表序（保序注入）
      cfg.selectAccountList = rows50;
      sel = rows50; accIds = wantIds;
      STD2 = { n: N, first: want[0].name, last: want[N - 1].name, ids: wantIds, tplAcc };
      console.log(`  [常规换套] 注入完成：selectAccountList=${N} 个（${STD2.first}..${STD2.last}）（填参前换套完成）`);
      console.log(`[rotacc] 前${N}（${STD2.first}..${STD2.last}）`); // 单行契约（panel [rotacc] 单值解析兼容）
      mark('accrotate');
    }
    // 5. 抖音号：按映射表选号（常规=抖1~抖5；nobid=抖1）+ 状态/风险检测
    // 2026-10-28：refresh_cache:1 回源巨量常 >30s → 该读接口页内超时单独放宽 90s（见 clFetch opt.timeoutMs）
    // 2026-11-06 L2 提速（零写入探针 runner/tmp/ies-refresh-probe.mjs 实测：50 账户 refresh_cache:1=27384ms、:0=12858ms，
    //   两档 aweme_name 集合逐字节一致、5/5 目标号全命中）→ 先走缓存档(:0)，目标抖音号不齐才回源补刷(:1)：
    //   命中省 ~14.5s；不齐=照旧付全价回源，停问判据（目标号必须齐）逐字不变，正确性零放宽。
    const iesQ = (rc, advertisers = accIds) => clFetch('/Toutiao/Tools/getIesAccountSearch', { advertiser_ids: advertisers, refresh_cache: rc, search_field: 'aweme_name', search_keyword: '', search_type: 'like' }, { timeoutMs: 90000 });
    const rowsOf = x => (Array.isArray(x) ? x : ((x && x.list) || (x && x.data) || []));
    const boundId = process.env.CL_BOUND_AWEME_ID;
    if (boundId) {
      // Confirm this same ID on each intended advertiser, even if a bulk search returns a union.
      dySel = [];
      for (const id of accIds) {
        const rows = rowsOf(await iesQ(1, [String(id)]));
        const hit = rows.find(row => String(row.aweme_id) === boundId &&
          (row.advertiser_id == null || String(row.advertiser_id) === String(id)));
        if (!hit) throw Error('所分配的抖音号已不在广告账户 ' + id + ' 的授权清单，请重新保存投放设置');
        if (!dySel.length) dySel.push(hit);
      }
      if (!dySel?.length || !accIds.length) throw Error('广告账户没有已核验的抖音号');
    } else {
      const matchesTarget = row => DOUYIN.includes(row.aweme_name);
      let dyRows = rowsOf(await iesQ(0));
      if (dyRows.filter(matchesTarget).length !== DOUYIN.length) {
        console.log(`  [抖音号] 缓存档(refresh_cache:0)目标号不齐 → 回源补刷(refresh_cache:1)…`);
        dyRows = rowsOf(await iesQ(1));
      }
      if (!dyRows.length) throw new Error('getIesAccountSearch 空返回');
      dySel = dyRows.filter(matchesTarget); // 2026-11-03 改赋值外层 dySel（ZERO_RW 分档后内层 const 会遮蔽 → 旧路档第6步拿到空数组）
      if (dySel.length !== DOUYIN.length) throw new Error(`目标抖音号不足(${dySel.length}/${DOUYIN.length}，共${dyRows.length}条): ` + dyRows.slice(0, 6).map(r => r.aweme_name).join('/'));
    }
    cfg.selectedAwemes = dySel.map(r => ({ aweme_id: r.aweme_id, aweme_name: r.aweme_name, advertiser_id: r.advertiser_id }));
    console.log('  抖音号', dySel.map(r => r.aweme_name).join('/'));
    mark('ies');
    const risk = await clFetch('/Toutiao/OcBatch/queryAwemeRisk', { aweme_ids: dySel.map(r => r.aweme_id) });
    if ((risk.risk_awemes || []).length) {
      console.error('STOP: 抖音账号检测异常/风险，阻断策略创建并告警: ' + JSON.stringify(risk.risk_awemes).slice(0, 200));
      process.exit(2);
    }
    mark('risk');
    } // ── 非零改写档（C/D、NB 手跑）旧全量选行选号路到此为止（2026-11-03 ZERO_RW 分档）──
    // 6. 路径参数（手动；来源=手动填写，禁关联组件）
    cfg.nativeAnchor.microGamePathSource = 'manual';
    cfg.nativeAnchor.microGamePaths = {};
    // 分支跟随【模板实际 mode】，非按账号硬编码（2026-10-19 全量实探修正注释）：
    //   A 侧 14/14 模板=by_product；B 侧 4+4 分裂——10-15/16 建的四模板（知乎606162/七猫545556/
    //   点众575859/番茄505152）=by_account，10-17 后新建的（宜阅636465/知乎767778/边锋737475）=by_product。
    //   旧注「B 四模板=按账户」写于 10-16，当时成立、现已过期；边锋 B 属 by_product 一类，非异类。
    const byAcc = cfg.nativeAnchor.microGamePathMode === 'by_account';
    if (byAcc) {
      // B 档两值（2026-10-16 作者令「B要传两个值，B跟A没有任何关系」）：表单字段=microLink 启动路径+页面参数，
      //   按 LINK 首个 ? 拆两段覆盖模板继承的他书测试残留（曾致33729 params=书760617）；
      //   autoPathMap/autoParamsMap/autoProductMap 保持模板空值（表单/交付走标量回退，与作者手工口径一致）
      const q = LINK.indexOf('?');
      if (!cfg.microLink) cfg.microLink = {};
      cfg.microLink.autoPath = q >= 0 ? LINK.slice(0, q) : LINK;
      cfg.microLink.autoParams = q >= 0 ? LINK.slice(q + 1) : '';
      console.error(`  [两值] 启动路径=${cfg.microLink.autoPath}｜参数=${cfg.microLink.autoParams.slice(0, 110)}${cfg.microLink.autoParams.length > 110 ? '…' : ''}`);
      // 2026-10-19 作者令「加固」：by_account 交付=标量两值，四张 per-account map 必须保持模板空值。
      //   map 非空=模板他书残留会原样带进策略（跑手不写这些表）→ 非空即 stop，禁带病入库
      for (const mk of ['autoPathMap', 'autoParamsMap', 'autoProductMap', 'autoProjectMap']) {
        const mv = cfg.microLink[mk];
        const isEmptyVal = v => v === '' || v == null || (typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(x => x === '' || x == null));
        const has = mv && (Array.isArray(mv) ? mv.length : Object.values(mv).some(v => !isEmptyVal(v)));
        if (has) stop(`by_account 模板 map 残留: microLink.${mk}=${JSON.stringify(mv).slice(0, 120)}（先清模板再跑）`);
      }
      // 2026-11-03 作者裁决①「跑手 by_account 档也按名单重建组合键」：此前 by_account 不碰
      //   nativeAnchor.microGamePathProjectMap → 模板预绑号快照原样带进策略（B 抖小-夏系=玩兔悦文等
      //   按平台分绑号、A 42676/42370 仅 4 键账户维度缺 46），与上方 L735 按名单改写的 selectedAwemes
      //   两套号并存（号/键错位）。现与 by_product 分支同口径**全量重建**：账户×商品×名单号（值空串），
      //   模板残留键一并清除。microGamePathProductMap 无 aweme 维度、不在裁决范围，保持模板原值不动。
      const projA = {};
      for (const a of accIds) for (const dy of dySel) projA[`${a}|product_douyin|${String(prod.product_id)}|${dy.aweme_id}|0`] = '';
      cfg.nativeAnchor.microGamePathProjectMap = projA;
      console.error(`  [组合键][by_account 重建] ${accIds.length}账户×1商品×${dySel.length}号=${Object.keys(projA).length} 键（名单号=${dySel.map(r => r.aweme_name).join('/')}）`);
    } else {
      // A 档 by_product：productMap 整条（2026-10-09 抓包定稿，A 口径不动）
      const pmap = {}, proj = {};
      for (const a of accIds) {
        pmap[`${a}|0`] = LINK;
        for (const dy of dySel) proj[`${a}|product_douyin|${prod.product_id}|${dy.aweme_id}|0`] = '';
      }
      cfg.nativeAnchor.microGamePathProductMap = pmap;
      cfg.nativeAnchor.microGamePathProjectMap = proj;
      // 2026-10-19 作者令「我就要B按商品显示出来」→ 二次定稿「所有平台全部应用这个逻辑」：
      //   创量 UI「路径参数·按商品」表格读写的是 microLink.autoProductMap = {"<adv>|0":{path,params}}（按 ? 拆两段），
      //   不是 nativeAnchor.microGamePathProductMap（整条字符串=投放口径）→ 只写后者时 UI 表格永远空白
      //   （B 模板 34966 作者手填 {"path":"1","params":"1"} 三行即此表）。
      //   故 by_product 档一律两处都写：ProductMap(投放) + autoProductMap(UI 显示)，不分平台不分 method
      //   （exist 模板如 A 侧/宜阅636465 同样带值，多带的字段不进投放链路）；by_account 档仍走标量两值，不动。
      if (cfg.microLink) {
        const q2 = LINK.indexOf('?');
        const one = { path: q2 >= 0 ? LINK.slice(0, q2) : LINK, params: q2 >= 0 ? LINK.slice(q2 + 1) : '' };
        const apm = {};
        for (const a of accIds) apm[`${a}|0`] = { ...one };
        cfg.microLink.autoProductMap = apm;
        console.error(`  [按商品显示] microLink.autoProductMap ${Object.keys(apm).length}行(method=${cfg.microLink.method}) 路径=${one.path}｜参数=${one.params.slice(0, 90)}${one.params.length > 90 ? '…' : ''}`);
      }
      // 2026-11-09 作者令「掌阅的策略启动页面和启动参数没传入」→ 升级 2026-10-19「清标量」口径：
      //   by_product 档标量位**不再清空**——写入本链路正确两值（同 by_account 档「B 要传两个值」表单口径，
      //   UI 表单「路径参数」直接可见）；10-19 防残留动机保留=升级为「标量≠本链路值即 stop」等值硬校验
      //   （他书残留/模板垃圾值仍拦死），method=auto 的「标量回退读取」风险同步消除（回退读到的也是正确值）。
      //   autoProductMap（按商品表）/ProductMap（投放）照旧两处都写，零删减。
      if (cfg.microLink) {
        const q3 = LINK.indexOf('?');
        const wantPath = q3 >= 0 ? LINK.slice(0, q3) : LINK;
        const wantParams = q3 >= 0 ? LINK.slice(q3 + 1) : '';
        const curPath = String(cfg.microLink.autoPath || ''), curParams = String(cfg.microLink.autoParams || '');
        if ((curPath || curParams) && (curPath !== wantPath || curParams !== wantParams)) {
          // 2026-11-09 二修（徐丹妮机三本 exit2 实锤）：模板残留**覆盖不拦**——与 10-19「清残留」同理
          //   （残留=已知常态：模板测试垃圾/他书值），写入本链路正确值即天然免疫脏值展示，拦停反而误伤。
          console.error(`  [标量覆盖] 模板残留≠本链路值（旧 params=${curParams.slice(0, 60)}${curParams.length > 60 ? '…' : ''}）→ 覆盖为本链路正确值`);
        }
        cfg.microLink.autoPath = wantPath;
        cfg.microLink.autoParams = wantParams;
        console.error(`  [两值][by_product 标量] 启动路径=${wantPath}｜参数=${wantParams.slice(0, 110)}${wantParams.length > 110 ? '…' : ''}`);
      }
    }
    // 7. 命名码（[NB+]命名码+<日期><时分秒><当日标号>）
    cfg.namingRule.projectName = NAME_CODE;
    // 2026-11-12 RCA 根治（B 账号 L4 命名码=模板旧码）：模板 configAreaData 还带**按账户命名配置**
    //   namingRuleConfig.list[].projectName（allocationMethod=SAME），原样拷贝 → 每条新策略都带模板残留的
    //   他书旧码（实测 B 侧 27 条全中招，模板 42684《常规-知乎》=《贺穗》旧码）。此处同步成本策略命名码：
    //   只覆盖 projectName，结构字段（advertiserId/company/wildcardsId/customWildcardList/编号与截断开关）一律不动；
    //   键缺失或 list 非数组（凤凰网形态 =[]）→ 跳过不报错；值=同一常量 NAME_CODE（NB 变体自带 NB 前缀同口径）。
    if (cfg.namingRuleConfig && Array.isArray(cfg.namingRuleConfig.list)) {
      for (const it of cfg.namingRuleConfig.list) it.projectName = NAME_CODE;
      if (cfg.namingRuleConfig.list.some(x => (x.wildcardsId || []).length || (x.customWildcardList || []).length))
        console.error('[naming][warn] namingRuleConfig 存在通配符配置，projectName 已覆盖但通配符原样保留，请人工复核');
      console.error(`[naming][nrc] ${JSON.stringify(cfg.namingRuleConfig.list.map(x => x.projectName))}`);
    }
    // 2026-11-17 五变量取值点（P4 根治·时机修正）：此刻 cfg 已定稿（LINK 直传 1191-1244 / 选号 1180 / 命名 1275-1279 全部落完）——
    //   存进策略什么就提交什么（= S 策略 configAreaData 真身，与 CLI 补提交探针同源）。早于此取值=模板残留（'1'/'1'/预绑号）。
    submitBookVars = {
      products: (cfg.selectedProducts || []).slice(),
      autoPath: cfg.microLink ? cfg.microLink.autoPath : null,
      autoParams: cfg.microLink ? cfg.microLink.autoParams : null,
      awemes: (cfg.selectedAwemes || []).map(r => ({ aweme_id: r.aweme_id, aweme_name: r.aweme_name })).filter(r => r.aweme_id),
    };
    // Auto-submit consumes this run's final account/template config, never a per-platform disk fixture.
    const hasSubmitMats = (process.env.CL_MAT_IDS || '').split(',').filter(Boolean).length || (process.env.CL_MAT_GROUP_IDS || '').replace(/^\[|\]$/g, '').split(',').filter(Boolean).length;   // 2026-11-20 P3：图文组也算提交素材
    if (process.env.CL_SUBMIT === '1' && hasSubmitMats) {
      try {
        if (orangeStage) configureOrange(cfg, orangeStage, requestedAdvertisers, JSON.parse(process.env.CL_ORANGE_PAGE || 'null'));
        buildRuntimeFixture(cfg, { bookName: BOOK_FULL || BOOK, wholePromotionLink: B_SET?.route === 'wechat' });
        submitBookVars.config = JSON.parse(JSON.stringify(cfg));
      } catch (e) { stop(String(e.message || e), 2); }
    }
    if(process.env.CL_RECOVERY_ID) {
      const store=openRecoveryStore(),record=store.read(process.env.CL_RECOVERY_ID);
      record.prepared={...(STD_ROTATE_B ? {advertiserIds:mediaIds(cfg.selectAccountList.map(r=>r.advertiser_id))} : {}),fingerprint:strategyFingerprint(cfg),strategyName:finalName,namingCode:String(cfg.namingRule?.projectName||''),direct:process.env.CL_SUBMIT==='1'};
      store.write(record); // Persist proof before any save request; failure stops before saving.
    }
    const payload = { strategyId: '', strategyName: finalName, strategyDescribe: det.strategyDescribe || '', configAreaData: cfg };
    mark('payload');
    // 2026-10-31 硬断言（新建语义自证）：本跑手只准「存为新策略」（strategyId=''）；
    //   非空=就地更新语义，那是返工工具（backfill-*，须作者明令）的专属姿势，跑手本体绝不允许静默改策略。
    if (payload.strategyId !== '') stop(`payload.strategyId 非空（更新语义，值=${payload.strategyId}）——cl-run4 只准新建，禁静默改策略`, 2);
    if (process.env.CL_NO_SAVE === '1') { dumpTiming({ exit: 0, dry: 1 }); console.log(`[api][预演] 载荷就绪 ${JSON.stringify(payload).length} bytes（策略名=${finalName} 库=${CL_LIB_ID} 账户=${accIds.join('/')} 抖音=${dySel.map(r => r.aweme_name).join('/')}），跳过保存`); ws?.close();
      // 2026-10-30 根治：stdout=管道异步写，写完立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
      process.stdout.write('', () => process.exit(0)); }
    if (process.env.CL_NO_SAVE === '1') await new Promise(() => {});
    if (process.env.CL_SUBMIT === '1') {
      reportSaveState('not-sent', '', 'direct-submit');
      mark('payload');
      const submitted = await runSubmitChain({ ...submitBookVars, direct: true });
      if (submitted) {
        dumpTiming({ exit: 0, total: Date.now() - T0 });
        ws?.close();
        process.stdout.write('', () => process.exit(0));
      }
      await new Promise(() => {});
    }
    // 8. 保存（存为新策略；策略名=常规+平台+书名／<标签>+平台+<变体>+书名／NB+平台+书名〔2026-11-05 平台名写全〕／点众双槽再加 `-槽A`/`-槽B` 后缀）
    //    ⚠ 2026-10-31：原注释「同名 v2/v3」已废除——同名早在上方 dupGate(12h 窗) 判过，轮不到这里续号。
    // ── 2026-11-05 RCA 步骤3（jz1 第四阶段 strategySave「TypeError: Failed to fetch」根治）受控环 ────
    // 【防重复建策略论证（原样固化）】
    //   ① 任何重发前必先实盘探活阴性（probeSaved）+ 3s 落定窗；
    //   ② 只对「请求未达」的传输层错误（errText 命中 Failed to fetch|NetworkError|Load failed）重发，
    //      超时（TimeoutError）/状态未知永不重发（可能已达服务端，宁停不重）；
    //   ③ 残余风险=探活假阴性（服务端索引滞后超窗）→ 可能建成同名第二条 → 后果仅是平台多一条未提交投放的
    //      同名策略（无资金面），回查 pickNewestByName 取最新行落台账仍正确，后续重跑被 dupGate 12h 窗拦
    //      exit 9 → 作者手查可删；
    //   ④ CL_SAVE_NETRETRY=0 可随时退回「零运行内重发」纯分流档（只探活分流，不重发）。
    const MAX_SAVENET = (() => { const v = Number(process.env.CL_SAVE_NETRETRY ?? 2); return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 2; })(); // 缺省 2；0=零运行内重发；非法值回落 2（防 NaN 造成无限重发）
    let saveSent = 0;
    for (;;) {
      saveSent++;
      try {
        saveRequested = true;
        reportSaveState('unknown', '', 'api-save-request');
        await clFetch('/Toutiao/OcBatch/strategySave', payload, { retry: 0 }); // 写接口单发（2026-10-17：防重复建策略）
        saved = true;
        break;
      } catch (se) {
        if (!(se && se.net)) throw se; // 非网络级（限流/Server error/-10002/业务失败）→ 原样抛既有 catch（下方快败分支逐字不动）
        if (process.env.CL_L4_ZERO_DEDUP === '1') throw se;
        await sleep(3000); // 3s 落定窗：让在途请求先落定
        const st = await probeSaved(finalName, t0);
        if (st === 'yes') { saved = true; console.error(`[save-net] 第${saveSent}次网络级失败，实盘探活已见本次落库 → 零重发，续走原回查段（回查不过=既有 exit 7）`); break; }
        if (st === 'unknown') {
          console.error('[save-net] 实盘探活状态未知 → 不重发（结果未知一律作废，宁可浪费不可复用；runner/combo.mjs:20）→ 快败 exit 1');
          ws?.close(); process.exit(1);
        }
        // st === 'no'：3s 落定窗后实盘仍无本次产物 = 确定未落库
        const retryable = /Failed to fetch|NetworkError|Load failed/.test(String(se.errText || ''));
        if (!retryable) {
          console.error(`[save-net] 确定未落库但错误非「请求未达」传输层（errText=${String(se.errText || '').slice(0, 80)}，疑超时/请求已达服务端）→ 禁重发（宁停不重）→ 快败 exit 2`);
          ws?.close(); process.exit(2);
        }
        if (saveSent > MAX_SAVENET) {
          console.error(`[save-net] 网络级重发已用尽（${MAX_SAVENET} 次）仍确认未落库 → 快败 exit 2＝保存前确定性失败：面板格子退回+池重试；重跑由 dupGate 12h 窗兜底（其实已落库→exit 9 停问手查，真没落库→正常新建，双向安全）`);
          ws?.close(); process.exit(2);
        }
        const st2 = await probeSaved(finalName, t0); // 重发前必须再探活一次仍为 'no'（防两探间隙已落库）
        if (st2 === 'yes') { saved = true; console.error('[save-net] 重发前二次探活已见本次落库 → 零重发，续走原回查段'); break; }
        if (st2 !== 'no') {
          console.error(`[save-net] 重发前二次探活=${st2} → 不重发，按状态未知处理 → 快败 exit 1`);
          ws?.close(); process.exit(1);
        }
        console.error(`[save-net] 第${saveSent}次网络级失败（${String(se.errText || '').slice(0, 60)}）二次探活确认未落库 → 重发 ${saveSent}/${MAX_SAVENET}…`);
      }
    }
    reportSaveState('saved', '', 'api-save-accepted');
    console.log(`strategySave ok（${saveSent > 1 ? `网络级分流后第${saveSent}次尝试成功，` : ''}${Date.now() - t0}ms）`);
    mark('save');
    // 9. 回查（策略清单按 finalName）
    const existingStrategyIds = new Set(process.env.CL_L4_ZERO_DEDUP === '1'
      ? rowsAll.filter(row => row.strategyName === finalName).map(row => String(row.strategyId)) : []);
    for (let i = 0; i < 5; i++) {
      const l2 = await clFetch('/Toutiao/OcBatch/strategyList', { page: 1, page_size: 100 });
      // 2026-11-01：≥12h 放行新建后同名会有 ≥2 行 → 显式取创建时间最新一行落台账（防把旧策略 ID 记成新产物）
      const hit2 = pickNewestByName((l2.list || []).filter(row => !existingStrategyIds.has(String(row.strategyId))), finalName);
      if (hit2) {
        reportSaveState('saved', hit2.strategyId, 'api-account-verification');
        // 2026-11-10 轮换档回查硬校验：策略 selectAccountList 必须=轮换账户（防后端静默换/丢号；不符=exit 4 停问）
        if (ROTATE && ROT) {
          const det2 = await clFetch('/Toutiao/OcBatch/strategyDetail', { id: hit2.strategyId });
          const savedAcc = ((det2.configAreaData || {}).selectAccountList || []).map(a => String(a.advertiser_id)).join(',');
          if (savedAcc !== String(ROT.accId)) {
            console.error(`STOP: 策略 ${hit2.strategyId} 回查账户不符——应=${ROT.accId}(${ROT.accName})，实=${savedAcc || '(空)'}。策略已保存待人工核对，停问作者。`);
            process.exit(4);
          }
          console.log(`  [账户轮换] 回查 ok: selectAccountList=${savedAcc} 表序#${ROT.accIndex}`);
        }
        // 2026-11-13 cid-2 换套回查硬校验（spec §5.3）：保存后 selectAccountList 必须=池前50 的 id 集合
        //   数量+集合双比对（后端重排不算错）；不符=策略已存待人工核对 → exit 4 停问（沿 ROTATE 同口径）
        if (STD_ROTATE && STD2) {
          const det2b = await clFetch('/Toutiao/OcBatch/strategyDetail', { id: hit2.strategyId });
          const savedIds = ((det2b.configAreaData || {}).selectAccountList || []).map(a => String(a.advertiser_id)).sort();
          const wantIds2 = STD2.ids.slice().sort();
          const sameSet = savedIds.length === wantIds2.length && savedIds.every((id, i) => id === wantIds2[i]);
          if (!sameSet) {
            console.error(`STOP: 策略 ${hit2.strategyId} 回查账户不符——应=池前${STD2.n}（${wantIds2.length} 个，${STD2.first}..${STD2.last}），实=${savedIds.length} 个：${savedIds.slice(0, 6).join(',')}…。策略已保存待人工核对，停问作者。`);
            process.exit(4);
          }
          console.log(`  [常规换套] 回查 ok: selectAccountList=${savedIds.length} 个（${STD2.first}..${STD2.last}）`);
        }
        // 10. 落台账（文件锁+原子改名防池并发竞态，2026-10-14 修）
        await ledgerAppend({
          strategyId: String(hit2.strategyId), strategyName: finalName, platform: PLATFORM, book: BOOK,
          account: acc(), tier: tier(), // 2026-10-16 A/B 分账；2026-10-21 加档位（命名码不标档，台账可追）
          tag: TAG || undefined, // 2026-10-23 书单行标签（老书/泛测）：只影响策略名前缀，台账可追
          mode: MODE, douyin: dySel.map(r => r.aweme_name), engine: ENGINE, fgId: FG,
          rotateAcc: (ROTATE && ROT) ? `${ROT.accName}(${ROT.accId})` : undefined, // 2026-11-10 轮换账户记账
          namingCode: NAME_CODE, createdAt: new Date().toISOString()
        });
        console.log(`[api] 回查 ok: 策略id=${hit2.strategyId} ${finalName}（总计 ${Date.now() - t0}ms）`);
        reportSaveState('verified', hit2.strategyId, 'api-verified');
        mark('verify'); dumpTiming({ exit: 0, total: Date.now() - T0 });
        console.log(`[done] ${finalName} API 段全部完成并存为新策略，台账已落。素材/预览/提交=人工段（CL_SUBMIT=1 自动提交链路除外，2026-11-17 作者令）。`);
        await runSubmitChain({ strategyId: hit2.strategyId, ...(submitBookVars || {}) }); // L4 自动提交广告（CL_SUBMIT≠1 时零动作）
        ws?.close();
        // 2026-10-30 根治（pool 靠 stdout.match(/策略id=/) 解析本行）：stdout=管道异步写，立即 exit(0) 会截断 → 等排空再退
        process.stdout.write('', () => process.exit(0));
      }
      await sleep(3000);
    }
    throw new Error('回查未见新策略（可能索引滞后）');
  } catch (e) {
    console.error('API路径失败:', (e && e.message) || e);
    if(process.env.CL_RECOVERY_ACTION){console.error('恢复失败，保留原策略与占用，禁止回落建策略');ws?.close();process.exit(6);}
    dumpTiming({ exit: 'err', err: String((e && e.message) || e).slice(0, 160) });
    if (saved) { console.error('⚠ 策略已保存，仅回查未过——不回落 UI（防重复策略），平台手查确认'); ws?.close(); process.exit(7); } // 2026-10-17：exit 7=已保存禁重试标记（池/网关不重跑）
    if (saveRequested) { reportSaveState('unknown', '', 'api-save-failed'); console.error('保存请求已发出，结果未确认，禁止回落UI再次保存'); ws?.close(); process.exit(1); }
    if (process.env.CL_NO_SAVE === '1') { ws?.close(); process.exit(1); }
    if (http || process.env.CL_SUBMIT === '1' || process.env.CL_FALLBACK_UI === '0') { ws?.close(); process.exit(1); }
    // 2026-10-28 根治（batch-20261028-0150-a 幼宁 attempt1 实锤）：限流退避耗尽/上游 Server error 耗尽 →
    //   旧逻辑回落 UI → UI 保底路不支持小程序改写 → STOP「小程序与平台不匹配」exit 2 必死
    //   （模板内=卓雅故事汇、知乎应绑=栀清短篇）。改为快败 exit 1 → 池重试轮时限流窗已过，API 主路走通。
    const emsg = String((e && e.message) || '');
    if (isRateBody({ message: emsg }) || isSrvErrBody({ message: emsg })) {
      console.error('限流/上游错误退避耗尽 → 不回落 UI（回落必死于小程序不匹配），快败 exit 1 待池重试');
      ws?.close(); process.exit(1);
    }
    // 2026-10-29 根治（batch-20261029-1218-a 九块九/旧年樱/前夫婚礼 三本同形实锤）：
    //   -10002 会话失效 → clRelogin 失败（exit=null 超时 / exit=4 登录未跳）→ 旧逻辑回落 UI →
    //   UI 同样无会话「不在创编页」exit 2，池重试再撞同口。会话死=UI 必死，快败 exit 1
    //   让池换口重试（重登成功前禁回落）。
    if (/请先登录|code.-10002|-10002|会话失效/.test(emsg)) {
      console.error('会话失效且重登未成功 → 不回落 UI（无会话 UI 必死），快败 exit 1 待池换口重试');
      ws?.close(); process.exit(1);
    }
    // 2026-11-05 RCA 步骤4（jz1 第四阶段）：读接口网络级失败耗尽 → 不再回落 UI。
    //   论证：读失败（strategyList/detail 等）未发生任何写入 → 结果确定未保存 → 按 combo release 语义
    //   应 exit 2（面板格子退回+池重试）；回落 UI 保底路脆且不支持小程序改写（必死于「小程序与平台不匹配」）。
    //   saved=true 的回查段网络失败已被 catch 顶部 `if (saved) exit 7` 先接住，不会误入本分支。
    if (e && e.net && !saved) {
      console.error('读接口网络级失败耗尽 → 不回落 UI（UI 保底路脆且不支持小程序改写），快败 exit 2＝保存前确定性失败：格子退回+池重试+重跑 dupGate 兜底');
      ws?.close(); process.exit(2);
    }
    // ⛔ 2026-11-07 作者令「根治 cdp-send-timeout:Runtime.evaluate」：CDP 通道/页面类失败 → **不回落 UI**。
    //   论证：通道半开/页面僵时 UI 保底路同样要发 CDP 命令 → 必死（实证 backfill-20261027-1453-t7：
    //   首跑 API cdp-send-timeout → 回落 UI →「不在创编页」exit 2，白烧一轮还把病因盖掉）。
    //   先判因（**新开一条连接**探同一页 8s + 机器快照）：channel=dead=渲染进程/整机不响应；alive=本条 ws 半开/页内卡住。
    //   exit 5＝保存前基础设施失败（saved 已被上方 exit 7 先接住，此处恒为未保存）→ 池照旧按 cdp-dead 轮换口重试
    //   （err 文本仍带 cdp-send-timeout 原 token，池 isCdpDead 正则不破）、面板组合退回池并自愈重跑一次。
    if (/cdp-send-timeout|cdp-dead|cdp-ws-|cdp-send-throw/.test(emsg)) {
      const step = Object.keys(TM).pop() || 'init';
      const dg = await diagCdp(PORT, { ms: 8000, match: 'mobgi' });
      console.error(`[diag] step=${step} saved=${saved} ${dg}`);
      console.error('CDP 通道/页面异常 → 不回落 UI（通道死 UI 必死），快败 exit 5＝保存前基础设施失败：可安全重跑');
      ws?.close(); process.exit(5);
    }
    // ⛔ 2026-11-10 轮换档（C·NB 账户轮换）不回落 UI：UI 表单未换号，回落会把模板预绑账户存进策略=错绑。
    if (ROTATE || STD_ROTATE) {
      // 2026-11-11 RCA：命中商品段三分根因 token 先打根因行，不让「轮换档…待重跑」盖住真根因（原第二段误导文案出自本兜底）。
      //   exit 码保持 1 不变、不新增 exit 码（池重试判据在 cl-stage4-pool.mjs:534=范围外，取舍=只修文案不改语义）。
      if (/快照未同步|同名行存在但 ID|行未进快照/.test(emsg)) console.error('[商品段根因] ' + emsg);
      console.error(`${ROTATE ? '轮换档（C·NB 账户轮换）' : `换套档（${STD_SET_ID} 常规前50）`}不回落 UI（UI 表单未换号会存错账户）——快败 exit 1 待重跑`);
      ws?.close(); process.exit(1);
    }
    if (B_SET?.route === 'wechat') stop('微链路需要按商品写入完整推广链接，未回落 UI', 4);
    console.error('回落 UI 路径（原流程不变）');
  }
}

// ---------- 步骤 0：导航 ----------
if (!SKIP_NAV) {
  console.log('[step0] 导航创编页');
  try {
    await send('Page.enable');
    await send('Page.navigate', { url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' });
  } catch (e) {
    // 2026-10-27 修（batch-20261027-1453 t7《侯门雪深》L4 exit1 裸栈实锤）：UI 回落路 step0 的
    //   send 超时/断连 rejection 无人接 → uncaught 栈崩 exit 1，stderr 尾巴是 Node 堆栈而非
    //   cdp 标记 → 池 isCdpDead 判不出、不回收实例、同口重试再死。改为 catch 后 stop() 快败，
    //   消息带 cdp-send- 前缀，池按 cdp-dead 型回收实例再重试。
    stop(`step0 导航异常（${(e && e.message) || e}）——疑 renderer 冻结/ws 死，退出待池回收实例`, 2);
  }
  await sleep(6000);
}
await clIdGate('ui'); // 2026-11-12 RCA：UI 回落路同样先核验身份（早于 步骤1 选策略模板 / strategySave / 台账）
if (!(await bodyText()).includes('媒体账户')) stop('不在创编页');

// ---------- 步骤 1：选策略模板 ----------
console.log('[step1] 选择策略 →', TPL_NAME);
await jsClick(`[...document.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='选择策略'&&b.getBoundingClientRect().width>0)`);
await sleep(1500);
if (!(await bodyText()).includes('策略ID')) stop('策略弹窗未开');
// 坑 2026-10-08 首跑：radio/确定 真实点击均不触发（同账户确定）→ JS click 通道
// 坑 2026-10-15 t10：策略已 63 条、模板「番茄8910」排第 56 位不在首屏 → 原实现只扫当前页必 not-found（回落即必死）
//   修：逐页扫描（.el-pagination .btn-next 翻页，disabled/无按钮=末页），最多 12 页
let selRes = 'not-found';
for (let pg = 0; pg < 12 && selRes !== 'ok'; pg++) {
  selRes = await ev(`(()=>{const w=${dlg('策略ID')}; const r=[...w.querySelectorAll('.el-table__row')].find(r=>(r.textContent||'').includes(${JSON.stringify(TPL_NAME)})); if(!r) return 'not-found'; const inner=r.querySelector('.el-radio__inner'); const input=r.querySelector('input[type=radio]'); if(inner) inner.click(); if(input) input.click(); return 'ok';})()`);
  if (selRes === 'ok') break;
  const nxt = await ev(`(()=>{const w=${dlg('策略ID')}; const b=w.querySelector('.el-pagination .btn-next'); if(!b||b.disabled||b.classList.contains('disabled')) return 'no-next'; b.click(); return 'next';})()`);
  if (nxt !== 'next') break;
  await sleep(800);
}
if (selRes !== 'ok') stop(`策略行未命中: ${TPL_NAME}（已逐页扫≤12页）`);
await sleep(600);
const okB = await ev(`(()=>{const w=${dlg('策略ID')}; const bs=[...w.querySelectorAll('button')].filter(b=>(b.innerText||'').replace(/\\s/g,'')==='确定'&&b.getBoundingClientRect().width>0); if(!bs.length) return 'no-btn'; bs[bs.length-1].click(); return 'ok';})()`);
if (okB !== 'ok') stop('策略确定未点到: ' + okB);
await sleep(2500);
await ev(`(()=>{const w=${dlg('策略ID')}; if(w){w.style.display='none';w.style.pointerEvents='none';} return 1;})()`);
if (!(await bodyText()).includes(`已选「策略」：${TPL_NAME}`)) stop('策略未套上（缺已选「策略」回读）');
// 1b. 微信小程序×平台一致性校验（计划核心修改1：不符阻断，禁跳过）——经 API 读模板详情断言
{
  let miniGot = '';
  try {
    // 优先复用 API 主路已命中的模板 id（TPL_ROW_ID）——旧实现此处重拉列表但**只取第 1 页 100 条**，
    //   模板落第 2 页后会误报「模板未找到（无法校验小程序）」；无则回退旧路自拉。
    let tplId = TPL_ROW_ID;
    if (!tplId) {
      const dOut = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url)), 'POST', '/Toutiao/OcBatch/strategyList', '{"page":1,"page_size":100}'], { encoding: 'utf8', timeout: 60000 });
      const rows = (JSON.parse(dOut.stdout).body || {}).data?.list || [];
      const tplRow = pickTpl(rows, TPL_NAME).row;
      if (!tplRow) stop('模板未找到（无法校验小程序）: ' + TPL_NAME);
      tplId = String(tplRow.strategyId);
    }
    const d2 = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url)), 'POST', '/Toutiao/OcBatch/strategyDetail', JSON.stringify({ id: tplId })], { encoding: 'utf8', timeout: 60000 });
    miniGot = JSON.parse(d2.stdout).body?.data?.configAreaData?.selectedMicroApp?.name || '';
  } catch (e) { stop('小程序校验取数失败: ' + String(e)); }
  const miniWant = (process.env.CL_MINIAPP && process.env.CL_MINIAPP !== 'auto') ? process.env.CL_MINIAPP : (l1Miniapp(PLATFORM, acc(), 'std') || MINIAPP_MAP[PLATFORM]); // 2026-11-02 与 API 主路同序：l1-params 真源优先
  if (!l4MiniappMatches(PLATFORM, acc(), miniWant, miniGot)) {
    stop(`小程序与平台不匹配——平台=${PLATFORM} 应绑=${miniWant}，模板内=${miniGot || '(空)'}。UI 保底路不支持改写（改写只在 API 主路），阻断。`);
  }
  console.log(`  [校验] 小程序×平台 ok: ${PLATFORM}→${miniGot}`);
}
// 1c. 面板按模式（nobid 写面板在 step7 基础信息抽屉内完成）


// ---------- 步骤 2：账户（引擎号已预生成在模板内，不再选号——2026-10-12 计划 D 段） ----------
{
  // 2026-11-10 轮换档只在 API 主路换号（selectAccountList 载荷替换）；UI 保底路表单未换号 → 拦死防错绑
  if (ROTATE || STD_ROTATE) stop(`${ROTATE ? '轮换档（C·NB 账户轮换）' : `换套档（${STD_SET_ID} 常规前50）`}不支持 UI 保底路（表单未换号会存错账户）——关 CL_UI 或 CL_ACC_ROTATE=0 再跑`, 2);
  const body = await bodyText();
  const m = body.match(/已选\s*(\d+)\s*个/);
  if (!m || +m[1] < 1) stop('模板账户未落表单（引擎号未预生成？）: ' + body.slice(0, 150));
  console.log(`[step2] ok（模板预置账户 ${m[1]} 个，跳过选号）`);
}

// ---------- 步骤 3：开投放内容抽屉 ----------
console.log('[step3] 投放内容抽屉');
await jsClick(`[...document.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='选择投放内容'&&b.getBoundingClientRect().width>0)`);
await sleep(2000);
if (!(await bodyText()).includes('投放标的')) stop('投放内容抽屉未开');

// ---------- 步骤 4：VAR-2 商品 ----------
console.log('[step4] VAR-2 商品', PRODUCT_ID || BOOK);
// 2026-11-05 RCA 步骤5①：两次 jsClick 接住返回值，非 'ok' 即 stop 并带返回值。
//   ⚠「清空」表达式原为 `els[0];`（缺 return）→ IIFE 恒回 undefined → jsClick 恒回 'not-found' 静默空转，
//   接住返回值前必须先补 `return`，否则成功路径会必死于本 stop（这是让「非 ok 即 stop」成立的唯一改法）。
const clearR = await jsClick(`(()=>{const d=document.querySelector('.cl-drawer'); const els=[...d.querySelectorAll('*')].filter(x=>(x.textContent||'').trim()==='清空'&&x.children.length===0&&x.getBoundingClientRect().width>0); if(!els.length) return null; return els[0];})()`);
if (clearR !== 'ok') stop(`抽屉「清空」未点到（jsClick 返回=${clearR}）`);
await sleep(600);
const pickR = await jsClick(`[...document.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='选择营销产品'&&b.getBoundingClientRect().width>0)`);
if (pickR !== 'ok') stop(`「选择营销产品」未点到（jsClick 返回=${pickR}）`);
// 2026-11-05 RCA 步骤5②：原「固定 sleep(2000) + 单次判定」→ 改轮询：最多 5×2s（上限 2s→10s）查含「同步商品」，命中即继续
let pickerOk = false;
for (let i = 0; i < 5; i++) { await sleep(2000); if ((await bodyText()).includes('同步商品')) { pickerOk = true; break; } }
if (!pickerOk) {
  // 2026-11-05 RCA 步骤5③：仍失败 → stop 附页面 bodyText 尾部 300 字 + 两次点击返回值（exit code 仍 2）
  const bt = String(await bodyText());
  stop(`商品 picker 未开（5×2s 轮询未见「同步商品」）｜清空=${clearR} 选择营销产品=${pickR}｜页面尾部300字: ${bt.slice(-300)}`);
}
// 通道（2026-10-08 实测定稿）：组件 SelectProductStore（经 .el-input.__vue__.$parent 链取）
//   作者令：**先「同步商品」再搜索**（新书入库须同步才进列表）；键入不绑模型，搜索=searchForm.name+「搜索」按钮；
//   勾选=handleSelectionChange([row])（先清 pendingSelected 残留）；确定=handleProductConfirm()
const SPS = `(()=>{const w=${dlg('同步商品')}; const i=[...w.querySelectorAll('input')].find(i=>i.placeholder==='按商品名称搜索'); if(!i) return null; let c=i.closest('.el-input').__vue__.$parent; while(c && c.$options.name!=='SelectProductStore') c=c.$parent; return c;})()`;
// 4a. 同步商品（等 ~10s）
const syncR = await jsClick(`(()=>{const w=${dlg('同步商品')}; const b=[...w.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='同步商品'&&b.getBoundingClientRect().width>0); return b||null;})()`);
if (syncR !== 'ok') stop('同步商品按钮未点到');
console.log('  同步商品…（等 10s）');
await sleep(10000);
// 4b. 搜索（2026-10-29：优先 CL_BOOK_FULL 完整书名，截断名撞多行根治）
const q = PRODUCT_ID || (BOOK_FULL || BOOK);
const sRes = await ev(`(()=>{const c=${SPS}; if(!c) return 'no-comp'; c.searchForm.name=${JSON.stringify(q)}; c.searchForm.page=1; const w=${dlg('同步商品')}; const b=[...w.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='搜索'&&b.getBoundingClientRect().width>0); if(b) b.click(); else c.handleSearch(); return 'ok';})()`);
if (sRes !== 'ok') stop('商品搜索失败: ' + sRes);
await sleep(2500);
// 4c. 选行（组件通道，勾选框合成/真实点击均不可靠；2026-10-29 根治：优先全名精确；无全名禁前缀唯一静默取行）
const selProd = await ev(`(()=>{
  const c=${SPS};
  const NK=${JSON.stringify(BOOK_FULL || BOOK)};
  const HAS_FULL=${JSON.stringify(!!BOOK_FULL)};
  let row=(c.listData||[]).find(r=>${PRODUCT_ID ? `String(r.product_id||r.id)===${JSON.stringify(PRODUCT_ID)}` : `(r.name||'')===NK`});
  ${PRODUCT_ID ? '' : `if(!row){const pre=(c.listData||[]).filter(r=>String(r.name||'').startsWith(NK)); if(!HAS_FULL){ if(pre.length===1) return JSON.stringify({err:'no-fullname',reason:'unique-prefix-forbidden',name:pre[0].name,total:c.total}); if(pre.length>1) return JSON.stringify({err:'multi-row',names:pre.map(r=>r.name),total:c.total}); } else if(pre.length>1) return JSON.stringify({err:'multi-row',names:pre.map(r=>r.name),total:c.total}); else row=pre[0]||null;}`}
  if(!row) return JSON.stringify({err:'no-row',names:(c.listData||[]).slice(0,5).map(r=>r.name),total:c.total});
  c.pendingSelected.splice(0);
  c.handleSelectionChange([row]);
  return JSON.stringify({ok:true, id:String(row.product_id||row.id), sel:!!c.isProductSelected(row)});
})()`);
const sr = J(selProd);
if (!sr?.ok) stop(`商品未命中: ${q} ${selProd}${sr?.err === 'no-fullname' ? '（缺 CL_BOOK_FULL，禁前缀静默取行）' : ''}`);
if (!sr.sel) stop('商品未选上: ' + selProd);
console.log('  选商品 id=' + sr.id);
// 4d. 确定（组件 handleProductConfirm）
const okP = await ev(`(()=>{const c=${SPS}; if(!c) return 'no-comp'; c.handleProductConfirm(); return 'ok';})()`);
if (okP !== 'ok') stop('商品确定失败: ' + okP);
await sleep(1500);
const chkP = await ev(`(()=>{const c=${SPS}; return JSON.stringify({inner:(c.innerProducts||[]).map(r=>r.name||r.product_name)});})()`);
{
  const ip = J(chkP);
  const NK2 = BOOK_FULL || BOOK;
  const nm = String(ip?.inner?.[0] || '').trim();
  const hit = BOOK_FULL
    ? (nm === String(BOOK_FULL).trim() || nm.startsWith(String(BOOK_FULL).trim()))
    : (nm === String(BOOK).trim()); // 无全名：确认态只认精确名，禁截断前缀放行
  if (!ip || ip.inner.length !== 1 || !hit) stop('确认后商品态异常: ' + chkP);
}
await ev(`(()=>{const w=${dlg('同步商品')}; if(w){w.style.display='none';w.style.pointerEvents='none';} return 1;})()`);
console.log('[step4] ok');

// ---------- 步骤 5：抖音号（按映射表选号；取消「多账户刷新」——引擎号已预关联抖音账号） ----------
// 2026-10-12 计划 F 段；2026-10-15 作者令扩为抖1~抖4 四号；2026-10-22 扩为抖1~抖9 九号（硬编码前九）；**2026-10-23 作者令缩回抖1~抖5 五号（现九单前五）**；nobid=抖1。
//   流程=开 picker → 取消「仅看未使用抖音号」勾选 → 按映射名选号 → handleSubmit。
//   组件查询体服务端 bug 仍在（business_line+is_used_filter 返空）→ 首选组件列表直读，空则 cl-api 直取注回兜底。
console.log('[step5] 抖音号', DOUYIN.join('/'));
await jsClick(`(()=>{const d=document.querySelector('.cl-drawer'); const row=[...d.querySelectorAll('.form-row')].find(x=>(x.textContent||'').trim().startsWith('选择抖音号')); const b=[...row.querySelectorAll('button')].find(b=>(b.innerText||'').replace(/\\s/g,'')==='+选择'); return b||null;})()`);
await sleep(2000);
if (!(await bodyText()).includes('多账户刷新')) stop('抖音号 picker 未开');
// 取消「仅看未使用抖音号」勾选（默认勾着会挡列表）——计划：取消勾选即可选
await ev(`(()=>{const w=${dlg('多账户刷新')}; const cb=w.querySelector('label.only-unused-checkbox input'); if(cb&&cb.checked){ cb.focus(); return 'need-flip'; } return cb?'already-off':'no-cb';})()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
await sleep(1200);
const UDY = `(()=>{const w=${dlg('多账户刷新')}; let c=w.__vue__; while(c && c.$options.name!=='UniBatchDouYinNumberDialog') c=c.$parent; return c;})()`;
// 组件列表直读（预关联号直接可见）；空则 cl-api 兜底
let dyRows = [];
for (let i = 0; i < 5 && !dyRows.length; i++) {
  await sleep(1500);
  dyRows = J(await ev(`(()=>{const c=${UDY}; return JSON.stringify(c.douYinNumberList||c.currentPaeDouYinNumberList||[]);})()`)) || [];
}
if (!dyRows.length) {
  const acctInfo = J(await ev(`(()=>{const c=${UDY}; return JSON.stringify({ids:(c.accountDouYinList||[]).map(a=>a.advertiser_id)});})()`));
  if (!acctInfo || !acctInfo.ids.length) stop('抖音号弹窗无账户（组件列表空且 accountDouYinList 空）');
  const bodyQ = JSON.stringify({ advertiser_ids: acctInfo.ids, refresh_cache: 1, search_field: 'aweme_name', search_keyword: '', search_type: 'like' });
  const apiOut = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url)), 'POST', '/Toutiao/Tools/getIesAccountSearch', bodyQ], { encoding: 'utf8', timeout: 60000 });
  try { dyRows = (JSON.parse(apiOut.stdout).body || {}).data || []; } catch (e) { stop('getIesAccountSearch 解析失败: ' + String(apiOut.stdout).slice(0, 200)); }
}
if (!dyRows.length) stop('getIesAccountSearch 空返回');
const dySel = dyRows.filter(r => DOUYIN.includes(r.aweme_name));
if (dySel.length !== DOUYIN.length) stop(`目标抖音号不足（${dySel.length}/${DOUYIN.length}）: ` + dyRows.slice(0, 6).map(r => r.aweme_name).join('/'));
const dyTargets = dySel.map(r => r.aweme_name);
console.log('  列表', dyRows.length, '条 → 选:', dyTargets.join('/'));
const inj = await ev(`(()=>{
  const c=${UDY};
  const rows=${JSON.stringify(dyRows)}; const sel=${JSON.stringify(dySel)}; const ids=sel.map(r=>r.aweme_id);
  c.douYinNumberList=rows; c.currentPaeDouYinNumberList=rows; c.searchForm.total_count=rows.length;
  for(const a of (c.accountDouYinList||[])){ if(c.accountDouYinNumberConfig[a.advertiser_id]) Object.assign(c.accountDouYinNumberConfig[a.advertiser_id],{dou_yin_number_ids:ids, selectDouYinNumberInfoList:sel}); }
  c.dou_yin_number_ids=ids; c.selectDouYinNumberInfoList=sel;
  return JSON.stringify({ok:true, ids});
})()`);
if (!J(inj)?.ok) stop('抖音号注回失败: ' + inj);
const sub = await ev(`(()=>{const c=${UDY}; try{ c.handleSubmit(); return 'ok'; }catch(e){ return 'err:'+e.message; }})()`);
if (sub !== 'ok') stop('抖音号提交失败: ' + sub);
// handleSubmit 异步（冲突校验 checkIesAccountSearch）；成功则 visible→false；冲突则 errorProductList 非空
let dyState = null;
for (let i = 0; i < 8; i++) {
  await sleep(1500);
  dyState = J(await ev(`(()=>{const c=${UDY}; return JSON.stringify({visible:c.visible, err:(c.errorProductList||[]).length});})()`));
  if (dyState && (dyState.visible === false || dyState.err > 0)) break;
}
if (dyState && dyState.err > 0) stop('抖音号冲突（checkIesAccountSearch 报错列表非空），停下问用户');
if (dyState && dyState.visible !== false) stop('抖音号提交后弹窗未关: ' + JSON.stringify(dyState));
await ev(`(()=>{const w=${dlg('多账户刷新')}; if(w){w.style.display='none';w.style.pointerEvents='none';} return 1;})()`);
console.log('[step5] ok');

// ---------- 步骤 6：投放内容抽屉确认 ----------
console.log('[step6] 投放内容确认');
await cleanupOverlays();
{
  // 坑 2026-10-08：抽屉「确认」真实点击常静默失效 → JS click 优先，真实点击兜底
  const ok = await jsClick(`[...document.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='确认'&&b.getBoundingClientRect().width>0).pop()`);
  if (ok !== 'ok') {
    const btn = await rectOf(`[...document.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='确认'&&b.getBoundingClientRect().width>0).pop()`);
    if (!btn) stop('未找到抽屉确认');
    await clickAt(btn.x, btn.y);
  }
}
await sleep(2500);
{
  const body = await bodyText();
  for (const dy of dyTargets) if (!body.includes(dy)) stop('确认后缺抖音号: ' + dy);
  if (!body.includes('商品：1个')) stop('确认后商品异常');
}
console.log('[step6] ok');

// ---------- 步骤 7：基础信息抽屉（VAR-4 路径参数 + VAR-5 命名码） ----------
console.log('[step7] 基础信息抽屉');
await ev(`(()=>{const x=document.querySelector('.drawer-close'); if(x) x.click(); return 1;})()`);
await sleep(1500);
await jsClick(`[...document.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='设置基础信息'&&b.getBoundingClientRect().width>0)`);
await sleep(2000);
if (!(await bodyText()).includes('投放排期')) stop('基础信息抽屉未开');
// 7-0. 面板按模式（计划 C 段）：常规=模板预置断言；nobid=写面板 最大转化/100（出价输入禁用不动）
if (MODE === 'nobid') {
  const budgetR = await ev(`(()=>{const d=document.querySelector('.cl-drawer'); const rows=[...d.querySelectorAll('.form-row,.el-form-item')].filter(x=>(x.textContent||'').includes('日预算')); if(!rows.length) return 'no-row'; const i=[...rows[0].querySelectorAll('input')].find(i=>i.getBoundingClientRect().width>0); if(!i) return 'no-input'; const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,'100'); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); return i.value;})()`);
  if (budgetR !== '100') stop('nobid 日预算未写入 100: ' + budgetR);
  // 优化目标=最大转化（若模板非该值，点选 radio/下拉；模板已是则跳过）
  const opt = await ev(`(()=>{const d=document.querySelector('.cl-drawer'); const t=(d.innerText||''); return t.includes('最大转化')?'has':'no';})()`);
  if (opt !== 'has') stop('nobid 需面板含「最大转化」选项但未找到（模板/页面异常），停下问用户');
  console.log('[step7-0] nobid 面板: 日预算100 + 最大转化（出价输入禁用，不触碰）');
} else {
  console.log('[step7-0] 常规面板: 模板预置（稳定成本/99999/28）');
}
// 7a. 路径参数来源=手动填写（同一行有多个“手动填写”，按与“关联组件”同排 y 就近取）
await ev(`(()=>{
  const rs=[...document.querySelectorAll('.el-radio-button')].filter(r=>(r.innerText||'').trim()==='手动填写'||(r.innerText||'').trim()==='关联组件');
  const rel=rs.find(r=>(r.innerText||'').trim()==='关联组件');
  const ry=rel?rel.getBoundingClientRect().y:0;
  const man=rs.filter(r=>(r.innerText||'').trim()==='手动填写').sort((a,b)=>Math.abs(a.getBoundingClientRect().y-ry)-Math.abs(b.getBoundingClientRect().y-ry))[0];
  const inp=man.querySelector('input')||man; inp.click(); man.click();
  return 1;
})()`);
await sleep(1200);
// 7b. 分配方式=按商品
await ev(`(()=>{
  const rs=[...document.querySelectorAll('.el-radio-button')].filter(r=>(r.innerText||'').trim()==='按商品'&&r.getBoundingClientRect().width>0);
  const r=rs[rs.length-1]; if(!r) return 0; const inp=r.querySelector('input')||r; inp.click(); r.click(); return 1;
})()`);
await sleep(1200);
// 7c. 快捷配置 → 独立弹窗填路径参数 → 确定
await jsClick(`(()=>{const els=[...document.querySelectorAll('button')].filter(x=>(x.textContent||'').trim()==='快捷配置'&&x.getBoundingClientRect().width>0); return els[els.length-1]||null;})()`);
await sleep(1500);
if (!(await bodyText()).includes('快捷配置（按商品）')) stop('快捷配置弹窗未开');
{
  const r = await rectOf(`(()=>{const w=${dlg('快捷配置（按商品）')}; const i=[...w.querySelectorAll('input')].find(i=>i.placeholder==='请输入路径参数'); return i||null;})()`);
  if (!r) stop('快捷配置无输入框');
  await ev(`(()=>{const w=${dlg('快捷配置（按商品）')}; const i=[...w.querySelectorAll('input')].find(i=>i.placeholder==='请输入路径参数'); i.focus(); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true})); return 1;})()`);
  await clickAt(r.x, r.y);
  await send('Input.insertText', { text: LINK });
  await sleep(400);
}
const okQk = await jsClick(`(()=>{const w=${dlg('快捷配置（按商品）')}; const bs=[...w.querySelectorAll('button')].filter(b=>(b.innerText||'').replace(/\\s/g,'')==='确定'&&b.getBoundingClientRect().width>0); return bs[bs.length-1]||null;})()`);
if (okQk !== 'ok') stop('快捷配置确定未点到');
await sleep(1500);
await ev(`(()=>{const w=${dlg('快捷配置（按商品）')}; if(w){w.style.display='none';w.style.pointerEvents='none';} return 1;})()`);
{
  const vals = await ev(`(()=>{const d=document.querySelector('.cl-drawer'); return JSON.stringify([...d.querySelectorAll('input')].filter(i=>i.placeholder==='请输入路径参数').map(i=>i.value));})()`);
  const arr = J(vals) || [];
  if (!arr.length || arr.some(v => v !== LINK)) stop('路径参数未落行: ' + vals);
}
console.log('[step7a] 路径参数 ok');
// 7d. 名称模版=命名码（native setter 清空 + insertText；Cmd+A 无效）
{
  const r = await rectOf(`(()=>{const d=document.querySelector('.cl-drawer'); const i=[...d.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('名称模板')); return i||null;})()`);
  if (!r) stop('无名称模板输入框');
  await ev(`(()=>{
    const d=document.querySelector('.cl-drawer');
    const i=[...d.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('名称模板'));
    i.focus();
    const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    s.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true}));
    return 1;
  })()`);
  await clickAt(r.x, r.y);
  await send('Input.insertText', { text: NAME_CODE });
  await sleep(400);
  const v = await ev(`(()=>{const d=document.querySelector('.cl-drawer'); const i=[...d.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('名称模板')); return i.value;})()`);
  if (v !== NAME_CODE) stop('名称模版不符: ' + v);
}
console.log('[step7b] 命名码 ok');
// 7e. 基础信息抽屉确认（JS 通道优先，同 step6 坑）
await cleanupOverlays();
{
  const ok = await jsClick(`[...document.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='确认'&&b.getBoundingClientRect().width>0).pop()`);
  if (ok !== 'ok') {
    const btn = await rectOf(`[...document.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='确认'&&b.getBoundingClientRect().width>0).pop()`);
    if (!btn) stop('未找到抽屉确认');
    await clickAt(btn.x, btn.y);
  }
}
await sleep(2500);
{
  const body = await bodyText();
  if (!body.includes(NAME_CODE)) stop('确认后名称未落摘要');
}
console.log('[step7] ok');

// ---------- 步骤 8：保存策略组 → 存为新策略 → 常规+平台+书名/<标签>+平台+书名（CL_TAG）/NB+平台+书名（2026-11-05 平台名写全；点众双槽加 -槽A/-槽B；**同名 → 12h 防重窗**） ----------
if (NO_SAVE) {
  console.log('[step8] CL_NO_SAVE=1 跳过保存');
} else {
  // 2026-10-31 作者令：原「同名冲突检测（自动 v2/v3 续号，永不覆盖）」**整段废除**→
  //   同名按 12h 防重窗判定（dupGate：<12h exit 9、≥12h 放行新建；与 API 路同口径；正名靠 CL_NAME_SUFFIX）。
  let uiName = BASE_NAME;
  if (process.env.CL_L4_ZERO_DEDUP !== '1') {
    const lsOut = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url)), 'POST', '/Toutiao/OcBatch/strategyList', '{"page":1,"page_size":100}'], { encoding: 'utf8', timeout: 60000 });
    try {
      const rows = (JSON.parse(lsOut.stdout).body || {}).data?.list || [];
      dupGate(uiName, rows);
    } catch (e) { stop('策略清单查询失败（无法做同名检测）: ' + String(lsOut.stdout).slice(0, 150)); }
  }
  console.log('[step8] 保存策略组 →', uiName);
  await jsClick(`[...document.querySelectorAll('button')].find(b=>(b.innerText||'').trim()==='保存策略组'&&b.getBoundingClientRect().width>0)`);
  await sleep(1500);
  if (!(await bodyText()).includes('保存方式')) stop('保存策略弹窗未开');
  await jsClick(`(()=>{const w=${dlg('保存方式')}; const c=[...w.querySelectorAll('.template')].find(c=>(c.textContent||'').trim()==='存为新策略'); return c||null;})()`);
  await sleep(600);
  {
    const r = await rectOf(`(()=>{const w=${dlg('保存方式')}; return w.querySelector('input');})()`);
    await ev(`(()=>{const w=${dlg('保存方式')}; const i=w.querySelector('input'); i.focus(); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true})); return 1;})()`);
    await clickAt(r.x, r.y);
    await send('Input.insertText', { text: uiName });
    await sleep(400);
  }
  if (process.env.CL_SUBMIT === '1' && ((process.env.CL_MAT_IDS || '').split(',').filter(Boolean).length || (process.env.CL_MAT_GROUP_IDS || '').replace(/^\[|\]$/g, '').split(',').filter(Boolean).length)) stop('submit-config-invalid:ui-final-config-unavailable，自动提交必须使用已核验的 API 定稿配置，未保存策略', 2);
  reportSaveState('unknown', '', 'ui-save-request');
  const okSave = await jsClick(`(()=>{const w=${dlg('保存方式')}; const bs=[...w.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='保存'&&b.getBoundingClientRect().width>0); return bs[bs.length-1]||null;})()`);
  if (okSave !== 'ok') {
    // JS 通道不灵再真实点击兜底（教学现场 clickat2 曾点成过）
    await realClickExpr(`(()=>{const w=${dlg('保存方式')}; const bs=[...w.querySelectorAll('button')].filter(b=>(b.innerText||'').trim()==='保存'&&b.getBoundingClientRect().width>0); return bs[bs.length-1]||null;})()`);
  }
  await sleep(2500);
  const body = await bodyText();
  if (!body.includes(`已选「策略」：${uiName}`)) stop('保存后策略名未落: ' + body.slice(0, 200));
  reportSaveState('saved', '', 'ui-save-accepted');
  // 台账落盘（UI 路同样落；文件锁+原子改名 2026-10-14 修）
  {
    const lsOut = spawnSync(process.execPath, [fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url)), 'POST', '/Toutiao/OcBatch/strategyList', '{"page":1,"page_size":100}'], { encoding: 'utf8', timeout: 60000 });
    let sid = '';
    try { sid = String(pickNewestByName((JSON.parse(lsOut.stdout).body || {}).data?.list || [], uiName)?.strategyId || ''); } catch (e) {}
    reportSaveState(sid ? 'verified' : 'saved', sid, 'ui-result');
    varPathSid = sid;   // 2026-11-17 提交链用（块外 runSubmitChain 消费）
    await ledgerAppend({
      strategyId: sid, strategyName: uiName, platform: PLATFORM, book: BOOK,
      account: acc(), // 2026-10-16 A/B 分账
      tag: TAG || undefined, // 2026-10-23 书单行标签（老书/泛测）
      mode: MODE, douyin: dyTargets, engine: ENGINE, fgId: FG,
      namingCode: NAME_CODE, createdAt: new Date().toISOString()
    });
  }
  console.log('[step8] ok — 策略新建成功，台账已落');
}

{
  const _q = LINK.indexOf('?');
  await runSubmitChain({ strategyId: varPathSid, products: null, awemes: null, autoPath: _q >= 0 ? LINK.slice(0, _q) : LINK, autoParams: _q >= 0 ? LINK.slice(_q + 1) : '' }); // L4 自动提交广告（CL_SUBMIT≠1 时零动作；VAR 路无 cfg 商品/号→真发五闸会拦停，安全）
}
console.log(`[done] ${BASE_NAME} VAR 段全部完成并存为新策略。素材/预览/提交=人工段（CL_SUBMIT=1 自动提交链路除外，2026-11-17 作者令）。`);
// 2026-10-30 根治：stdout=管道异步写，写完立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
process.stdout.write('', () => process.exit(0));
