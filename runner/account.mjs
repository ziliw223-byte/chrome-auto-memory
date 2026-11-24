// runner/account.mjs —— A/B/C 三账号单一真源（2026-10-16 A/B；2026-10-20 增 C=第三账号·机器2）
//
//  A = 现有账号（主体 汪自立，E段 微大，凭据 config-<平台>.json，端口=原表）
//  B = 新账号（主体 向子龙，E段 抖小，凭据 config-<平台>-b.json，端口=A+40）
//  C = 第三账号（主体/E段待作者资料回填，凭据 config-<平台>-c.json，端口=A+80，跑在机器2 desktop-30evfln 独立网关）
//  账号标签由网关注入 env ACCOUNT=A|B|C（缺省 A）；九州 2026-10-17 起也随书单行标 A/B
//  （作者令「九州A账号悬镜看书，B账号都视故事会，AB剥离度一定要做好」，10-16「九州单链固定走B套」作废）。
//
//  B 端口段 = 9260-9285（A+40；避让 9241-9246 yy/qm 池、9255-9259 l1-pool、9247 yy-headed）
//  C 端口段 = 9303-9319（A+80；ttclip/central 作者令不开；MANAGED_C 单列不并入机器1 MANAGED_PORTS）
//  B profile = .b-<A同名profile>（前缀 b-，避免与既有 .dz-profile-b（A 侧第二点众号）撞名）；C profile = .c-<同名>
//  B 分库凭据 = runner/tmp/ocean-env-b.json（键同 ocean-env.json：ebpid/identifiedAt/libId/libName/port）；C = ocean-env-c.json
//
//  纪律：本文件只放结构性常量（端口/映射/名称口径），禁放任何账号密码（凭据一律在 config*-b/-c.json）。

// 2026-10-20 三账号化（作者令「新电脑执行第三个账号」）：C=第三账号，跑在**机器2 desktop-30evfln**（独立网关只管 C）
//   C 端口=A+80（9303/9304/9305/9308/9309/9310/9312/9313/9314 + L4池 9316-9319，ttclip/central 作者令不开）
//   C profile=.c- 前缀；凭据 config-<平台>-c.json；分库 ocean-env-c.json / qm-env-c.json；锁组 <组>-C
//   ✅ 已回填（2026-10-20 作者给定命名码样例）：HOLDER.C=王伟、EDAN C=微小；⚠️ 仍待回填：小程序 MINIAPP.C / 商品库 GOODS_LIB.C / 各平台模板（阶段3 逐平台给）
// 2026-11-02 三参数真源（作者令「分离出 AB 账号的小程序/回传/充值」）：L1 三参数读 runner/l1-params.json
//   缺失/冻结/C·D → null 回落本文件原值 = 行为零变化；详见 l1-params.mjs 头注
import { l1Miniapp, l1Recharge, l1Deploy } from './l1-params.mjs'; // l1Deploy=2026-11-13 L1 配置自服务 deploy 投放参数段（客户机恒 undefined=零变化）
import { bSetActive } from './acc-sets.mjs'; // 2026-11-14 B·常规投放账户档：E段/链名尾标单点消费 env L1_ACC_SET（缺档硬停禁回落）
import { apOr, apNode } from './account-params.mjs'; // 2026-01-08 PACKAGE-DESIGN T7：account.json 客户档案覆盖层（无档案=零扰动）

export const acc = () => (process.env.ACCOUNT === 'B' || process.env.ACCOUNT === 'C' || process.env.ACCOUNT === 'D' ? process.env.ACCOUNT : 'A');
export const isB = () => acc() === 'B';
export const isC = () => acc() === 'C';
export const isD = () => acc() === 'D';

// ── 第二根轴：TIER 账户档（2026-10-21 作者令「一类/二类」）────────────────────────
//   一类 = 新巨量账号（yifen7287）+ 新组织新商品库 + 新创量模板《<平台>-<主体账户名>-N》
//          A 侧主体=初始网络（平台账号/小程序/充值回传全沿用二类 A，只换巨量库+创量模板）
//          B 侧主体=苍婕蓉（平台账号沿用二类 B 端口与凭据，但小程序/充值/回传/推广链接参数全换）
//   二类 = 原巨量账号与两库 + 原创量模板（⚠ 2026-10-21 实测二类创量模板已被作者全删，二类 L4 暂不可跑，
//          作者令「稍后重建模板」→ 路由保留，跑到 L4 由 cl-run4 按模板前缀未命中 exit 4 呈报）
//   书单行尾关键词 `一类`/`二类` → 网关注入 env TIER=1|2；**缺省=一类**（作者令）；
//   未就绪时缺省档不静默回落二类（回落=书进错组织，事后难清理）。C 账号不分档（C 标一类 → 停问）。
export const tier = () => (process.env.TIER === '2' ? '2' : '1');
export const isT1 = () => tier() === '1';
// 一类巨量端口（新账号新组织，需独立 profile/凭据；二类沿用原 9224/9264）
export const TIER_PORT = { 1: { A: 9286, B: 9287 }, 2: { A: 9224, B: 9264 } };
// 一类巨量凭据文件（与二类 config-ocean[-b].json 并存，互不覆盖）
export const oceanCfgName = () => {
  if (acc() === 'C') return 'config-ocean-c.json';
  if (acc() === 'D') return 'config-ocean-d.json';             // D=第四账号独立凭据（不分档，单套）
  if (!isT1()) return acc() === 'A' ? 'config-ocean.json' : 'config-ocean-b.json';
  return acc() === 'A' ? 'config-ocean-t1.json' : 'config-ocean-t1-b.json';
};
// 一类 B 创量号（yifen6488，只放苍婕蓉模板）；二类沿用原 config-mobgi[-b/-c].json（作者令不覆盖旧凭据）
export const mobgiCfgName = () => {
  if (acc() === 'C') return 'config-mobgi-c.json';
  if (acc() === 'D') return 'config-mobgi-d.json';             // D 创量号独立凭据
  if (acc() === 'B' && isT1()) return 'config-mobgi-t1b.json';
  return acc() === 'B' ? 'config-mobgi-b.json' : 'config-mobgi.json';
};
export const OFFSET = { A: 0, B: 40, C: 80, D: 120 };           // 偏移表（B=A+40 / C=A+80 / D=A+120，全局唯一跨机不撞；D=第四账号 2026-10-23 作者令新增）
export const B_OFFSET = OFFSET.B;                              // 兼容导出（ensure-port 等旧引用零改动）
export const PROFILE_PREFIX = { A: '', B: '.b-', C: '.c-', D: '.d-' };
export const HOLDER = apOr('HOLDER', { A: '汪自立（短篇）', B: '向子龙', C: '王伟', D: '', ...(l1Deploy('holder') || {}) }); // A=汪自立（短篇）（**2026-11-11 作者令「机器D的T主体名改为 汪自立（短篇）」**，同源全改〔命名码 T 段/渠道名前缀/建链备注/推广链名/番茄 OPERATOR〕，原 '汪自立' 作废；存量命名码 T汪自立 不追溯，NC_RE 白名单不再命中旧串）；D=第四账号（客户机机器4），主体名待作者/客户资料回填；空=servesD 网关启动闸拒绝起（同 C 口径禁猜）；**2026-11-13 deploy 段接入**：l1-params.json `deploy.holder.<acc>` 单键覆盖（缺段/客户机=原内置）
export const holder = () => bSetActive(acc(), process.env.L1_CHAIN)?.deliveryPreset?.operatorName ?? HOLDER[acc()];
// ── deploy 段接入（2026-11-13 L1 配置自服务；设计 §3.1）────────────────────────
//   作者机=页面可改（l1-params.json 顶层 deploy）；客户机 l1Deploy 恒 undefined → 走原内置，取值链逐字节不变。
//   表键=deploy 有该路径且为非空对象 → **整表替换**内置；缺路径/空表/非对象 → 内置（panel 已拒空值落盘，手改空表按保守回落）。
const _depTbl = v => (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) ? v : undefined;
const _depStr = v => (typeof v === 'string' && v.trim()) ? v : undefined;
const _depEdanDef = a => _depStr(l1Deploy(`edan.${a}.default`)); // 各账号 E 段缺省（deploy.edan.<acc>.default）
// E 段（支付档）例外表（2026-10-17 作者令「宜阅定口径用微小」「改微小」）：二类 B 缺省抖小，命中表内平台按表值
//   一类 B 的例外改由 EDAN_B_T1_KEEP 承担（见下）；九州 2026-10-21 接入真跑手 B=微小（实物样本「微小-向子龙-纸嫁迎风」实证）
const EDAN_B_OVERRIDE = apOr('EDAN_B_OVERRIDE', _depTbl(l1Deploy('edan.B.override')) ?? { yiyue: '微小', 宜阅: '微小', sweetystory: '微小', 边锋: '微小', jz: '微小', 九州: '微小' });
//   ★★ 2026-11-02 作者令（**常规链渠道名前缀改版**）：**改版名单六平台（点众/七猫/知乎/番茄/边锋/九州）的 std 链
//     A = `抖大-汪自立-书名`、B = `抖小-向子龙-书名`** —— 推翻 A 缺省 `微大`、一类 B 缺省 `微小`
//     （含同日早间「九州 A=抖大」单平台例外，现六平台统一）。三处同源生效：命名码 E 段 / 建链备注 / 渠道名前缀。
//   ✅ 2026-11-10 作者令（机器D）：**A std E 段 抖大 → `抖小`**（前缀随之 `抖小-汪自立-书名`；NB 仍 `抖超超小-汪自立-书名`）——
//     即作者口径「机器D 现在 E段为 抖小 和 抖超超小」；点众看点值随 E 段映射自动 400→200（dz-run1 CHARGE_KANDIAN 表已含抖小）。
//   **掌阅 / 宜阅 不在改版名单 → 保持旧值**（A=微大、一类 B=微小，见 EDAN_A_KEEP / EDAN_B_T1_KEEP；
//     调用点须传 plat：gaia-run1 传 '掌阅'、yy-api/run.mjs 传 'yiyue'，无参调用会吃缺省值）。
//     ⚠️ 2026-11-10 本令只说「抖小/抖超超小」二值、未提掌阅 → 掌阅 std 暂按 11-02 名单保持微大，**是否随改已报备作者待复**。
//   **NB 链 2026-11-03 作者令改版 `抖汐` → 2026-11-05 作者令再改 `抖超超小`**（`L1_CHAIN=nb` 恒 `抖超超小`，分支在最前；原 `超超小`/`抖汐` 作废）；C/D 分支不受影响。
const EDAN_A_KEEP = apOr('EDAN_A_KEEP', _depTbl(l1Deploy('edan.A.keep')) ?? { gaia: '微大', 掌阅: '微大', yiyue: '微大', 宜阅: '微大' });      // 未列入改版的平台保持 A=微大（deploy.edan.A.keep 整表替换）
const EDAN_B_T1_KEEP = apOr('EDAN_B_T1_KEEP', _depTbl(l1Deploy('edan.B.keep')) ?? { gaia: '微小', 掌阅: '微小', yiyue: '微小', 宜阅: '微小' });    // 未列入改版的平台保持一类 B=微小（deploy.edan.B.keep 整表替换）
const EDAN_C_OVERRIDE = apOr('EDAN_C_OVERRIDE', _depTbl(l1Deploy('edan.C.override')) ?? {});                          // C 例外表（2026-10-20 作者给定 C 恒微小，暂无例外；有例外再登记）
// 2026-11-13 C·常规 cid-2 双档（作者裁决3「充值+回传+E段也改」）：cid-2 档 E 段定值，不进 deploy schema（池档常量）
const EDAN_C_CID2 = '抖超超小'; // 2026-11-14 根治（作者令「补键+改码根治」）：纯 C 内部常量不走客户档案严格档——客户机无 C 账号，曾因 apOr 强制档案化 import 即炸（原 apOr('EDAN_C_CID2',…) 作废，值不变）
const EDAN_D_OVERRIDE = apOr('EDAN_D_OVERRIDE', {});                                    // D 例外表（2026-10-23 第四账号新增；待作者回填 E 段口径；D 不进 deploy schema 缺键回落=原样）
const EDAN_DEFAULT = apOr('EDAN_DEFAULT', { A: _depEdanDef('A') ?? '抖小', B: '抖小', C: _depEdanDef('C') ?? '抖大', D: '' }); // A/C 缺省接 deploy（deploy.edan.<acc>.default）；B 缺省在 edan() B 分支直取 deploy（EDAN_DEFAULT.B 不被读，保持字面量=零变化）；原注：A=抖小（2026-11-10 作者令「机器D 现在 E段为 抖小 和 抖超超小」）；C=抖大（2026-11-08 C 新表）；D 未回填=空串 → 显式异常停问（禁猜）
export const edan = (plat) => {
  // 2026-10-24 两链拆分（作者令「E段改超超小」）→ 2026-11-03 改 `抖汐` → **2026-11-05 作者令「NB的E后面的主体从抖汐改成抖超超小」：NB 链 E 段恒 `抖超超小`**——
  //   A=`抖超超小-汪自立-书名`、B=`抖超超小-向子龙-书名`（`超超小`/`抖汐` 作废）；命名码 E 段 / 渠道名前缀 / 建链备注三处同源生效
  //   → 同书两条链天然不同名，不会被 L1 同名预检吞并（预检键含 E 段，NB 键随改=抖超超小，旧抖汐链不再命中）。
  if (process.env.L1_CHAIN === 'nb') {
    // 2026-11-14 v2（八条改版）：B·NB 自建档 → E段=档 edan（=面板名，全平台含掌阅跟档——NB 现口径即全平台抖超超小）
    if (acc() === 'A' || isB()) { const be = bSetActive(acc(), 'nb'); if (be) { if (!be.edan) throw new Error(`缺参数停问：B档 ${be.id} edan 缺失——禁回落（acc-sets.json 缺键，停问作者）`); return be.edan; } }
    return apOr('EDAN_NB', _depStr(l1Deploy('edan.NB')) ?? '抖超超小');
  }
  // 2026-11-14 B·投放账户档 v2（作者令「用户自主增加投放账户」+ E段=面板名裁决）：
  // A/B 常规自建档：宜阅的建链备注和命名码 E 段均取所选档 edan。
  // 其余平台保留原有例外；内置档继续走下方默认逻辑。
  if (acc() === 'A' || isB()) {
    const be = bSetActive(acc(), 'std');
    if (be) {
      const keep = isB() ? EDAN_B_T1_KEEP : EDAN_A_KEEP;
      if (plat !== 'yiyue' && plat !== '宜阅' && keep[plat]) return keep[plat];
      if (!be.edan) throw new Error(`缺参数停问：B档 ${be.id} edan 缺失——禁回落（acc-sets.json 缺键，停问作者）`);
      return be.edan;
    }
  }
  // 2026-11-02 改版：一类 B 缺省 `抖小`（改版六平台），掌阅/宜阅走 EDAN_B_T1_KEEP 保持 `微小`；二类 B 维持原规则（缺省抖小 + 例外表）。
  //   2026-11-13：B 缺省直取 deploy.edan.B.default（客户机 l1Deploy=undefined → '抖小' 字面量=原行为逐字节不变，不经 EDAN_DEFAULT.B 防客户档案串值）
  if (isB()) return isT1() ? (EDAN_B_T1_KEEP[plat] || _depEdanDef('B') || '抖小') : (EDAN_B_OVERRIDE[plat] || _depEdanDef('B') || '抖小');
  // 2026-11-13 C·常规 cid-2 双档（spec §3 #2；作者裁决3）：C + std(非nb) + L1_ACC_SET=cid-2 → E段=抖超超小
  //   派生值同步变：命名码 E 段 / 渠道名前缀 / 点众看点 100 / 番茄多章千字价 1；判据与 l1-params.mjs cid2On 同四条
  if (isC() && process.env.L1_CHAIN !== 'nb' && process.env.L1_ACC_SET === 'cid-2') return EDAN_C_CID2;
  if (isC()) return EDAN_C_OVERRIDE[plat] || EDAN_DEFAULT.C;   // C 未回填=空串 → 命名码/渠道名显式异常停问
  if (isD()) return EDAN_D_OVERRIDE[plat] || EDAN_DEFAULT.D;   // D 未回填=空串 → 显式异常停问（2026-10-23 第四账号）
  return EDAN_A_KEEP[plat] || EDAN_DEFAULT.A;                  // 2026-11-10 改：缺省抖小（原 11-02 抖大作废）；掌阅/宜阅仍保持微大（待作者复认）
};
// ── 2026-10-24 两链拆分：**NB 链 L1 的充值/模板值**（=各平台 `zl-超超小`，逐条探针实测）────────
//   回传一律「与常规一致」不在此表（仅九州例外：回传也走同一模板）。
//   键=平台 → 账号(A/B) →〔点众再分槽位 A/B → 标号 1/2；其余平台单值〕。
//   **宜阅未接线**（作者令 2026-10-24「先跳过这两个」之一）→ 不在表内 → 取值 null → 网关/跑手停问，禁回落常规充值。
//   **边锋 2026-10-27 接线（作者给定「ABNB 均为这一套」）**：小程序=卓雅故事汇／回传=卡50%W／充值=`zl-超超小`。
//     ⚠️ 2026-11-02 二轮表只改 **std 侧**（B std=紫藤故事会·ROI·抖小-xzl）；**NB 充值仍 `zl-超超小` 未动**。
//       NB 的小程序/回传按「未单列即继承 std」将变 紫藤/ROI，而 L4 `CL_MINIAPP_NB.B.边锋` 仍=卓雅故事汇 → **NB侧 L1/L4 是否随 std 待作者裁决，未改**。
//     值存**模板名**（sw-api.mjs 按 templateName 命中）——边锋 A/B 共用同一登录账号 yifen6298 同一模板列表，
//     同名即同 ID 无串档风险（区别于七猫/知乎等 A/B 同名不同 ID 须钉 ID）。
//   番茄 2026-10-26 接线 → **2026-11-02 作者令「NB+常规侧均换」**：A/B 同号 yifen6149、抖小(122307) 同值；旧 1634214/1634023 作废。
// ── 2026-11-03 作者表「AB两侧NB账号配置」全平台换号（NB充值/回传 AB 同值；账号仍公用=与常规同号；
//    7 平台零写入探针实测核验：七猫31027/番茄1642529/九州6633/点众18584087·18584101/知乎28365 全命中；
//    边锋1261、掌阅5ba6135b 待 9233/9223 登录恢复后核验）——本表=l1-params.json 缺文件时的硬编码缺省档。
export const L1_NB_TPL = apOr('L1_NB_TPL', {
  点众: {
    // 1103 NB换号：跨号引用旧值(18583086/18583064/18583065)作废 → 按槽=中短1355(18584087)/超短1347(18584101)，
    //   A/B 同账号(yfcmcd1355/yfcm1347)同表 → AB 同值；B NB 停问闸解除
    A: { A: { 1: '18584087', 2: '18584087' }, B: { 1: '18584101', 2: '18584101' } },
    B: { A: { 1: '18584087', 2: '18584087' }, B: { 1: '18584101', 2: '18584101' } },
    // 2026-11-08 C 新表：槽A=中短 yfcm3251→18584814、槽B=超短 yfcmcd3236→18584817（抖超超小）
    C: { A: { 1: '18584814', 2: '18584814' }, B: { 1: '18584817', 2: '18584817' } },
  },
  七猫: { A: '31027', B: '31027', C: '31488' }, // 1103 NB换号：抖汐-xzl 31027（原 zl-超超小 30589/30573 作废；AB同值）；C=2026-11-09 作者给值 抖超超小 31488
  掌阅: { A: '5ba6135b', B: '5ba6135b', C: '7b5b401f' },   // 1103 NB换号：抖汐-xzl 5ba6135b（原 3d3b3731 作废；AB同值）；C=2026-11-09 作者给值 抖超超小 7b5b401f（NB 充值按链分档：std=微高39.9 9527591d；NB 回传=卡25 3196 单列，见 l1-params 掌阅 C）
  知乎: { A: '28365', B: '28365', C: '28794' }, // 1103 NB换号：抖汐-xzl 28365（原 栀清 28143/忍冬 28122 作废；AB同值）；C=2026-11-08 新表 抖超超小 28794
  九州: { A: '6633', B: '6633', C: '6842' },   // 1103 NB换号：抖汐-xzl 6633（回传=充值同模板；原 6481/6476 作废；探针实测）；C=2026-11-09 王伟-抖超超小 6842（作者给名+JZ_LIST_TPL 探针实测）
  番茄: { A: '1642529', B: '1642529', C: '1648638' }, // 1103 NB换号：抖汐-xzl 1642529（原抖小 122307 作废；AB同值）；C=2026-11-09 作者给值 抖超超小 1648638
  // 边锋 1103 NB换号：值=**id**（sw-api NB 分支已改按 id 钉选命中，原按名「zl-超超小」作废；AB同值）；C=2026-11-09 作者裁决「就用当前账号+表值」→ 1146 超超小（11-08 实测档 1325 随账号视角作废）
  边锋: { A: '1261', B: '1261', C: '1146' },
});
// 取值：plat=平台中文名；account=A|B；slot=点众槽位 A|B（其它平台忽略）
//   返 null = 该平台 NB 链未接线 → 调用方必须停问，禁静默回落常规充值
export const l1NbTplOf = (plat, account, slot) => {
  const per = L1_NB_TPL[String(plat || '')];
  if (!per) return null;
  const byAcc = per[String(account || acc())];
  if (byAcc == null) return null;
  let orig = byAcc;
  if (slot && typeof byAcc === 'object' && byAcc !== null && !Array.isArray(byAcc) && (byAcc.A !== undefined || byAcc.B !== undefined)) {
    orig = byAcc[String(slot)] ?? null;
  }
  if (orig == null) return null;
  // ── 2026-11-02 l1-params.json 覆盖（三参数真源；只换值不改形状，未接线/缺文件=原值零变化）──
  //   形状保护：点众=按标号 {1,2} 对象 → 逐标号换；其余=标量 → 整体换；外层槽位对象（gateway 仅判空）不动。
  if (typeof orig === 'object') {
    if (orig['1'] === undefined && orig['2'] === undefined) return orig; // 槽位外层 {A,B}：调用方只判空，原样返回
    const out = { ...orig }; let hit = false;
    for (const m of Object.keys(orig)) {
      const o = l1Recharge(plat, account || acc(), 'nb', m, slot);
      if (o && (o.id || o.name)) { out[m] = o.id || o.name; hit = true; }
    }
    return hit ? out : orig;
  }
  const o = l1Recharge(plat, account || acc(), 'nb', 1, slot);
  if (o && (o.id || o.name)) return o.id || o.name;
  return orig;
};
// 番茄 C 档五值（2026-11-08 作者 C 新表换号换值：账号 yifen7124(王伟3.0)、小程序=芦汐小说、充值 1643826 大额39.9；
//   2026-11-11 王伟表「王伟-书城账号配置汇总」：std 回传→**卡50 1880810003527764**、NB 回传单列 **全回传 1880847411236899**
//   （FQ_LIST_TPL 探针实测两规则全命中；原 std=1880847411236899 作废挪 NB）；
//   与 A/B 同结构——fq-create1/fq-api3 把非空值注入 env FQ_*，env 显式给定仍最高优先；
//   整本价/千字价作者未随新表给定 → 沿用 2026-10-29 定版 2/2，改价待作者明令）
//   ⚠️ 名↔ID 对账以 FQ_DRY 穿到建链步看 payload 为准（C 下拉实名若与作者表不一致，按 DRY 候选清单改此处）
export const FQ_C = apOr('FQ_C', {
  APP_NAME: '芦汐小说',                            // 小程序（=MINIAPP.C.番茄，2026-11-08 新表）
  CB_NAME: '卡50', CB_ID: '1880810003527764',       // 回传配置·常规链（2026-11-11 表；NB 链注入按链取 l1-params nb 节点「全回传」1880847411236899）
  RC_NAME: '大额39.9', RC_ID: '1643826',            // 支付/充值模板（平台实名 大额39.9；表内「抖大39.9」=档位标签；NB 链充值=l1-params nb 节点 抖超超小 1648638）
  TOTAL_PRICE: '2', KW_PRICE: '2',                // 整本价=2、千字价=2（2026-10-29 作者定版；新表未给价）
});
export const portOf = p => +p + OFFSET[acc()];                // portOf(9234) → B 9274 / C 9314
export const cfgName = base => (acc() === 'A' ? base : base.replace(/\.json$/, `-${acc().toLowerCase()}.json`)); // config.json→config-b.json/config-c.json
// 点众配置按 账号×档位 选文件（2026-10-21 TIER 轴）：一类 A 全沿用二类 A（config-dz.json 不变）；
//   一类 B 是**新账号**（中短 yfcm2588 / 超短 yfcmcd2576，与二类 B 的 1347/1355 不同号）→ 独立凭据文件
//   config-dz-t1b.json（新端口 9290/9291 新 profile，禁共用二类 B 的登录态）。二类 B/C 仍走 cfgName 原路。
export const dzCfgName = () => (isB() && isT1() ? 'config-dz-t1b.json' : cfgName('config-dz.json'));
// tmp 下分库文件（2026-10-21 加 TIER 档：一类 A/B 走新组织新库 → ocean-env-t1[-b].json；二类沿用原两文件；C 恒 ocean-env-c.json）
export const envBFile = () => {
  if (acc() === 'C') return 'ocean-env-c.json';
  if (acc() === 'D') return 'ocean-env-d.json';                // D 分库文件（同 C 模式独立）
  if (acc() === 'A') return isT1() ? 'ocean-env-t1.json' : 'ocean-env.json';
  return isT1() ? 'ocean-env-t1-b.json' : 'ocean-env-b.json';
};
export const oenvFile = envBFile;                              // 别名（新码用；旧引用零改动）
// 巨量端口按 档位×账号 取（一类新账号新组织必须独立端口/profile；二类沿用 9224/9264；D=9344=A+120 独立）
export const oceanPort = () => (acc() === 'C' ? 9304 : acc() === 'D' ? 9344 : TIER_PORT[tier()][acc()]);
// 一类档 profile 播种表（ensure-port 用）：9286=全新空 profile——新巨量账号首登，禁带二类 A 会话残留；
//   9287=从 9286 克隆——A/B 同账号同组织，9286 过完安全验证后克隆即免第二次验证。
//   注意不能走 A+40/A+80 反推（9286-40=9246、9286-80=9206 均不在 START，会 throw「无 A 源可克隆」）。
export const PROFILE_SEED = { 9240: 'empty', 9298: 'empty', 9226: 'empty', 9248: 'empty', 9249: 9286, 9286: 'empty', 9287: 9286, 9288: 9286, 9290: 'empty', 9291: 'empty', 9292: 'empty', 9293: 'empty', 9294: 'empty', 9295: 'empty', 9296: 'empty', 9297: 'empty', 9332: 'empty', 9333: 'empty', 9334: 'empty', 9335: 'empty', 9336: 'empty', 9337: 'empty', 9368: 'empty' }; // 2026-10-21：9290/9291=一类 B 点众新账号，恒建空 profile（不走 A+40 克隆——9250 是九州）；2026-10-27：9226=创量第 6 口恒空 profile 首登（b/c/d 反推 9266/9306/9346 均不在 START，不显式 'empty' 会 throw「无 A 源可克隆」）；同日 9248=NB 监测专用创量口恒空首登（防克隆 9225 坏态，mobgi-login 无头自动重登已验）；2026-10-28：9249=NB 监测第二通道巨量口，克隆 9286 一类A登录态（作者定；Mac 侧无 .t1-ocean-profile→预置 scp 拷入本 profile，缺失时克隆会 throw=可见异常非静默）；2026-10-31 P5：9288=L2 第二巨量口，克隆 9287（同账号同组织同登录态，免二次验证）；2026-11-08 第七阶段：9288 克隆源改 9286（9287 profile 登录态已失效落登录页，9286 登录态最新；同账号同组织，克隆即免登）；2026-11-02 作者令「AB两侧再加6个口」：A 池 9292-9297 恒空（同 9226）；B 池 9332-9337 **必须显式 'empty'**——B 段缺省走克隆同机 A profile，A 创量会话进 B 口=串账号（9266 历史注释「首用克隆 A」对创量口不适用，作废）；2026-11-09：9368=C·NB 鹏市新巨量口恒空首登（新主体独立登录态，禁克隆炫洋茂 9304）
// 一类巨量组织（2026-10-21 ocean-login 实测回填，非猜值）：识别产物须与之相符，不符 exit 4
//   ⚠ 该 ID 在旧记忆里曾被记为「2026-10-09 换账号时已弃用的旧组织」——2026-10-21 一类新账号 yifen7287 实测
//     落在它上面，且两类库 libId 硬校验（6862653590963977 / 6863231234639643）全过 → **以实测为准，旧记忆作废**。
//   另：该账号旧版首页还显示管理着 1865515090903232（多组织，非本档组织）→ 自动点组织卡有选错风险，靠 ebpid+libId 双硬校验兜住。
export const EBPID_T1 = '1867790684473355';
export const qmEnvFile = () => process.env.L1_PROBE_SESSION ? `qm-env-probe-${process.env.L1_PROBE_SESSION}.json` : (acc() === 'A' ? 'qm-env.json' : `qm-env-${acc().toLowerCase()}.json`);        // tmp 下七猫环境分账号（2026-10-19：A 池×B 逐任务并行曾抢写同名文件致 B 误判登录失效）

// 渠道名/派单渠道/推广名前缀：A=微大-汪自立  B=抖小-向子龙（B 侧待阶段3探查既有推广复核后定稿）
//   2026-10-17 作者令：宜阅 B 例外=微小 → chanPrefix('yiyue')=微小-向子龙；不传参=原行为零扰动
//   ⚠️ 2026-10-24 曾加过 `EDAN_NB='超超小'`（NB 链走 B 侧账号方案），**同日作者令换回原策略** → 常量已删，
//      阶段1 一律 edan() 原口径（A微大/B微小），NB 的差异只在创量(L4)侧多传微信小程序。
/** C·常规 cid-2 链名尾标（2026-11-13 作者裁决6「链名加尾标」）：cid-2 的 E 段=抖超超小 会让链名与 C·NB 同书
 *  完全相同 → L1 12h 同名预检会把 cid2 常规链误判成 NB 链复用（错绑回传/充值）→ 尾部加 `-c2` 区分。
 *  只在 C + cid-2 + 非 nb 返回 '-c2'；cid-1 / NB / A / B / 客户机恒 ''（逐字节零扰动）。E 段三处仍=抖超超小。
 *  2026-11-14 扩 B·投放账户档：B + 非nb + 注册自建档 → 返回档 chanSfx（如 -b2；进链名/备注/handoff 分键，
 *  覆盖 dz/qm/zh/fq 各跑手单源）。bid-1/未设/未注册 → ''（现行为零变化）。 */
export const chanSfx = () => {
  if (acc() === 'C' && process.env.L1_CHAIN !== 'nb' && process.env.L1_ACC_SET === 'cid-2') return '-c2';
  if (['A', 'B', 'C'].includes(acc())) {   // 已注册自建档两链同用尾标；C 的 cid-2 旧例外仍由上方处理。
    const ch = process.env.L1_CHAIN === 'nb' ? 'nb' : 'std';
    const be = bSetActive(acc(), ch);
    if (be) {
      if (!be.chanSfx) throw new Error(`缺参数停问：B档 ${be.id} chanSfx 缺失——禁回落（acc-sets.json 缺键，停问作者）`);
      return be.chanSfx;
    }
  }
  return '';
};
export const linkNameEdan = (plat) => bSetActive(acc(), process.env.L1_CHAIN)?.namingEdan || edan(plat);
export const chanPrefix = (plat) => `${linkNameEdan(plat)}-${holder()}`;
export const chanName = (book, plat) => `${chanPrefix(plat)}-${book}${chanSfx()}`;

// 商品库（创量 L4 选商品用）：A=微大-汪自立-智擎版；B=抖小-向子龙-智擎（2026-10-16 阶段3 ② 实名回填：
//   9264 库列表页探查实名，libId=2341084600551194 已落 tmp/ocean-env-b.json；CL_GOODS_LIB 仍可显式覆盖）
//   ⛔ 2026-11-09 作者令纠错：C 常规商品库=**博建短剧/漫剧**（ID 1288498409686803，作者早有明示、当时漏落档探错库）。
//   旧值 炫洋茂-小说-微小ww（6571660299814694，646 行历史小说存量库）作废；探针实证博建库=短剧/漫剧商品行 31 行（assets/manju-lib-c.tsv 已重导）。
export const GOODS_LIB = apOr('GOODS_LIB', { A: '微大-汪自立-智擎版', B: '抖小-向子龙-智擎', C: '博建短剧/漫剧', D: '' }); // 二类（原表，保留兼容）；D 商品库名待作者回填（空=cl-run4 未就绪显式停问）
// 一类商品库（2026-10-21 作者给定，禁猜）：新组织新账号 yifen7287 下两库，A/B 同组织靠库区分
export const GOODS_LIB_T1 = apOr('GOODS_LIB_T1', { A: '微大-汪自立-智擎版-一类', B: '微小-向子龙-智擎版-一类' });
export const goodsLibName = () => (acc() === 'C' ? GOODS_LIB.C : acc() === 'D' ? GOODS_LIB.D : (isT1() ? GOODS_LIB_T1[acc()] : GOODS_LIB[acc()]));
export const goodsLib = () => (acc() === 'A' ? goodsLibName() : (process.env.CL_GOODS_LIB || goodsLibName()));
// 一类库 ID（作者给定；ocean-login 识别产物与之交叉核对，不符 exit 4——防登错组织/选错库静默跑错）
// 2026-11-09 客户档可选覆盖（apOpt 缺键不抛回落作者锚点）：客户机的库锚点=自己的库，写死作者值会把
//   客户 NB 入库（ocean-add 一类库校验闸）永远拦成 exit 4——文海燕机首跑实锤；客户在 account.json 补
//   LIB_ID_T1:{A:'<自己的常规库ID>'} / LIB_NB_A:'<自己的NB库ID>' 即过闸，作者机无 account.json 零变化
const apOpt = (k, fb) => { const v = apNode(k); return (v === undefined || v === null || v === '') ? fb : v; };
export const LIB_ID_T1 = apOpt('LIB_ID_T1', { A: '6862653590963977', B: '6863231234639643' });
export const libIdOf = () => (acc() === 'D' ? '' : acc() !== 'C' && isT1() ? LIB_ID_T1[acc()] : ''); // D 不分档无一类库 ID（返 '' 防 undefined 静默）
// A 侧 NB 链二阶段恒入旧版库（2026-10-29 作者令给定 libId；与 std 的智擎库不同库 → A+NB 不再等 std 兄弟跳过入库）
export const LIB_NB_A = apOpt('LIB_NB_A', '871080646526730');
// B 侧 NB 旧版库（2026-10-30 作者给定「微小-向子龙-旧版-一类 ID:871080646510346」，禁猜）
export const LIB_NB_B = apOpt('LIB_NB_B', '871080646510346');
export const GOODS_LIB_NB = apOr('GOODS_LIB_NB', { A: '微大-汪自立-旧版', B: '微小-向子龙-旧版-一类' }); // 库名口径（作者给定）；C 不设 NB 旧库
export const libIdNb = () => (acc() === 'A' ? LIB_NB_A : acc() === 'B' ? LIB_NB_B : '');
export const goodsLibNb = () => (acc() === 'A' ? GOODS_LIB_NB.A : acc() === 'B' ? GOODS_LIB_NB.B : '');
// 2026-11-02 作者令「L2大改」：AB 侧**常规（std）不再小说入库、批末也不回查**（商品行已由漫剧库批量预铺），
//   常规**第四阶段（L4）商品库改用漫剧库**（runStage4 stage4-input 逐本带 libId → 池透传 CL_LIB_ID）；
//   **NB 全链不变**（L2 照旧入旧版库 LIB_NB_* + 建旧版微信小程序，L4 照旧走 cl-std-nb 的 libIdNb()）。
//   ⚠ 漫剧库=短剧漫剧库 storeType=43（建行走 manju-add.mjs），ocean-add（storeType=11 小说表单）禁写它——
//     本表只给 **L4 选库** 与 verify 之外的读路径用。
// ✅ 2026-11-10 A 侧换巨量/创量新号（作者令 yifen8432 巨量 + yifen7121 创量）→ A 漫剧库换**新库：
//   勤乐短剧-汪自立 5244691188549439**（storeType=43，新组织 ebpid=1869031332568073=武汉一阅科技经开区奕趣分公司；
//   117 本清单已铺 102 行，3 失败 12 未执行经作者裁决跳过）；旧库 1966373005821734（抖小-汪自立-漫剧库）随旧巨量号作废。
export const LIB_MANJU_A = apOr('LIB_MANJU_A', '5244691188549439'); // 勤乐短剧-汪自立（2026-11-10 新号给定，禁猜）
export const LIB_MANJU_B = apOr('LIB_MANJU_B', '2218498600257330'); // 抖小-向子龙-漫剧库（作者 2026-11-02 给定，禁猜；B 侧不换号零变化）
export const GOODS_LIB_MANJU = apOr('GOODS_LIB_MANJU', { A: '勤乐短剧-汪自立', B: '抖小-向子龙-漫剧库' });
// ── A 侧「已使用过」剔除名单（2026-11-10 换新号 → **作废清空为 0 剔**）──────────────
//   旧 14 个 ID（2026-11-04 作者给定，行 104~117 尾段）全部属**旧库 1966373005821734**——旧巨量号/旧库
//   随 2026-11-10 换号作废，新库 5244691188549439 的 102 行均为全新 product_id（179429…/179430… 段），
//   旧 ID 对新表天然无命中（留着=误导，清空同义零扰动）。
//   新库 102 行尚无任何策略跑过、作者亦未给新剔名单 → 0 剔（给定新剔名单后在此追加即可）。
//   （旧名单留档见 git 史 / 2026-11-04 版本；模板预绑行1《钱越花越多》=零改写档直接使用，不属「已发过」。）
export const MANJU_EXCLUDED_A = [];
// ── 2026-11-04 作者给定：B 侧**已使用过**的 14 个漫剧商品，不参与 B 侧「商品×抖音号」组合 ──
//   ⚠️ 与 A 表**零交集**（A/B 是两个漫剧库，product_id 完全不同）——A 的 14 个对 B 无效，本表独立。
//   ⚠️ B 是**散剔**（非 A 的连续尾段）：行 2/3/4/5/10/110~117 → 剔后 117-13=**104 行**、seq 断续
//      （combo.mjs 剔后断言已由「行序连续 1..N」改「严格递增」，防错位本意不变）。
//   第 14 本「替竹马生孩子，我离开你哭什么」**不在 manju-lib-b.tsv**（全表无此书名）——但它是智擎
//   `常规-点众` 模板的预绑商品（1793586899784986722，2026-11-04 探针 9265 实测）→ 照录进名单
//   （对现表是空操作，防表将来刷新含入后漏剔）；组合理论上永远不会发它（不在轴里）。
export const MANJU_EXCLUDED_B = [
  '1793587068085621716', // 2 明月高悬不再照她
  '1793587160309199437', // 3 晚婚童话
  '1793587160310111131', // 4 送你一颗小太阳
  '1793587265567853443', // 5 兴家之子
  '1793628540131816886', // 10 带崽闪婚后，她被豪门老公宠上天
  '1793586899784986722', // 替竹马生孩子，我离开你哭什么（不在表；= 智擎常规-点众 模板预绑商品）
  '1793592629182642919', // 110 我的家族人均老六
  '1793592633040148841', // 111 我，剑履上殿，夜宿龙床
  '1793592636869296323', // 112 打开空棺后我重获新生
  '1793592641130166242', // 113 拥有透视后，财源滚滚来
  '1793592645149746159', // 114 搬家第一天，邻居就惹我
  '1793592653671264455', // 115 撕开婚纱的她
  '1793592658478653329', // 116 新房烂尾，房子和老公我都不要了
  '1793592663863573539', // 117 方寸之外
];
// ── 2026-11-04 零写入探针 9225 实盘（作者令「先探针列实盘再定」；禁猜名）──────────────
//   智擎（常规）侧 7 条：常规点众42676/常规七猫42677/常规知乎42678/常规边锋42679/常规九州42680/常规番茄42681/常规43344
//   旧版（NB）侧 6 条逐平台：NB点众10002520423/NB七猫…425/NB知乎…427/NB九州…428/NB番茄…433/NB边锋…434
//     （＋旧全平台模板 NB-平台-六月传媒-10=10002515190，不再引用）
//   → 定位一律**精确名命中**，未命中=停问列候选；`常规`43344 用途未知、精确名匹配天然不受影响。
//   ✅ 2026-11-04 B 侧零写入探针 9265 实盘：**B 模板名带连字符**——智擎 `常规-点众`42683…`常规-边锋`42690
//      （＋`常规-掌阅`42689 不接）／旧版 `NB-点众`10002520472…`NB-边锋`10002520491（逐平台 6 条齐全）
//      → 按账号分流：A=无连字符（42676…42681）、B=带连字符；未命中一律停问列候选。
//   acc 缺省 'A'（零回归）；B 侧走 L4 网页 / V3 B 常规时必须传 'B'。
export const TPL_NAME_STD = (plat, acc = 'A') => (String(acc).toUpperCase() === 'B' ? `常规-${String(plat || '').trim()}` : `常规${String(plat || '').trim()}`); // 智擎（cl-run4 CL_STRATEGY 传名，pickTpl 精确命中）
export const TPL_NAME_NB = (plat, acc = 'A') => (String(acc).toUpperCase() === 'B' ? `NB-${String(plat || '').trim()}` : `NB${String(plat || '').trim()}`);    // 旧版（cl-std-nb CL_STD_STRATEGY_NAME 传名，按名解析 id）
// 创量模板主体段（2026-10-21 作者令：模板名=<平台>-<主体账户名>-N；N=账户序号，模板库内唯一形态，不必按 N 筛选）
//   一类 A 模板在原 A 创量号（9225，已实测 8 条）、一类 B 模板在新创量号 yifen6488（走 config-mobgi-t1b.json）
//   二类模板已被作者全删，主体名待重建后回填 → tplPrefix 为空串时 cl-run4 按「二类档模板未就绪」exit 4 呈报
export const TPL_SUBJECT = apOr('TPL_SUBJECT', { 1: { A: '初始网络', B: '苍婕蓉' }, 2: { A: '', B: '' } });
export const tplSubject = () => (acc() === 'C' ? '' : acc() === 'D' ? '' : ((TPL_SUBJECT[tier()] || {})[acc()] || '')); // D 不分档，模板主体待作者回填（空=cl-run4 前缀未命中显式停问）
export const tplPrefix = (plat) => (tplSubject() ? `${plat}-${tplSubject()}-` : '');

// ── 2026-10-24 作者令：A 创量（9225）模板只保留三个**跨平台通用**模板（不再按平台建模板）────
//   实测（2026-10-24 零写入探针 strategyList+strategyDetail）：三个模板均绑 亭亭悦读、商品库=一类 A
//   6862653590963977、分配方式 by_account、抖音号预置抖4（跑手一律覆盖为抖1）、出价真值 28/28/300。
//   ⚠️ 模板名里的「平台」是字面占位，勿当变量替换；未回填的 账号/档位 → clTplOf 返 '' → 跑手显式停问（禁猜）
export const CL_TPL = apOr('CL_TPL', {
  1: {
    // 2026-10-24 作者已在创量后台改名（旧名 `泛测-常规-…`/`精测-NB-…` 作废）；零写入探针 9225 实测：
    //   38776 常规-平台-初始网络-50（50 账户）／38777 橙子-平台-初始网络-50（1 账户）／38778 NB-平台-初始网络-50（1 账户）
    // ⛔ 2026-11-02 上述三件套**已被作者删除**（零写入探针：strategyList total_count=1；
    //    按 id 直查 38776/38777/38778 逐个回「策略组不存在」）→ A 侧常规改用实盘唯一模板：
    //    **`抖大-常规-董-50`**（strategyId 42370，2026-11-02 11:08:48 建，5 个董栗鹏-短剧TV 账户、by_account）。⚠️ 当日改名两次：12:15 探针见 `抖小-常规-董-50` → 18:25 实盘已=`抖大-常规-董-50`（同 id 同 create_time）——**以实盘为准**，再变即 pickTpl 未命中 exit 4 停问禁猜
    //    橙子/NB 置 ''（三件套已删，留旧值=误导）→ clTplOf 返空 → 跑手既有 exit 4 显式停问、禁猜；
    //    A 侧 NB 实际走标准版 cl-std-nb（真源 CL_STD_NB），不经本表，零影响；橙子已冻结（CL_VARIANTS_OFF）。
    // ✅ 2026-11-02 晚 作者令「切」：A/B 常规改用**按平台模板**（作者当日晚间在两侧创量号逐平台新建并绑好对应新小程序）：
    //    A=`抖大-<平台>-常规-董-50`（9225：42676 点众/42677 七猫/42678 知乎/42679 边锋/42680 九州/42681 番茄…）、
    //    B=`抖小-<平台>-常规-夏-50`（9265：42683 点众/42684 知乎/42685 九州/42687 七猫/42688 番茄/42689 掌阅/42690 边锋）。
    //    值写 `{plat}` 占位，clTplOf(k, plat) 按命名码平台段替换；缺模板=pickTpl 未命中 exit 4 停问（禁回落旧模板）。
    //    旧 `抖大-常规-董-50`(42370)／`常规-平台-苍婕蓉-50`(38783) 留库内不再引用；NB/橙子/C 表逐字节不动。
    // ✅ 2026-11-04 零写入探针 9225 实盘更正：上述按平台模板**已被作者改名**为 `常规<平台>`（同 strategyId
    //    42676 点众/42677 七猫/42678 知乎/42679 边锋/42680 九州/42681 番茄）→ 旧值 `抖大-{plat}-常规-董-50`
    //    已 pickTpl 不命中（V3 A 侧常规 L4 必 exit 4），改回实盘名；`{plat}` 占位与 clTplOf 口径不变。
    //    （旧值名与实盘同 id 同行，纯改名，非换模板；再变即 pickTpl 未命中 exit 4 停问禁猜）
    // ✅ 2026-11-10 A 侧创量换新号（yifen7121，9225 重登）：作者新号重建 14 条模板（实盘名=无主体段）——
    //    常规×7=47232点众/47235七猫/47240知乎/47239边锋/47255九州/47243番茄/47252掌阅、
    //    NB×7=47256点众/47257七猫/47259知乎/47258边锋/47254九州/47267番茄/47268掌阅；
    //    常规名 `常规{plat}` 与旧值同形零改动；**NB 由 ''（旧走 cl-std-nb 标准版）改接智擎 `NB{plat}`**——
    //    旧 CL_STD_NB.A（六月传媒-88 策略 10002515190）属旧创量号已不存在 → A·NB 改走 cl-run4（panel 分派同改），
    //    橙子仍冻结 ''。
    A: { 橙子: '', 常规: '常规{plat}', NB: 'NB{plat}' },
    // 2026-10-24 零写入探针 9265 实测：作者已建 B 侧三模板（38784/38783/38782），主体=苍婕蓉、商品库=一类 B
    //   6863231234639643；NB 模板账户=经开区第二-超超小NB-100、常规模板 50 账户（与 A 侧三模板结构同构）
    // ⚠️ 2026-10-24 08:18 复测更正（作者已把 B 侧模板名改成与 A 侧同构的「无 类型- 前缀」版）：
    //   9265 strategyList 实测现存= 橙子-平台-苍婕蓉-50 / 常规-平台-苍婕蓉-50 / NB-平台-苍婕蓉-50；
    //   旧值 常规/NB 带「类型-」前缀已不在库（batch-20261024-1521 二次 L4 8/14 灭因=「模板策略未找到: 类型-NB-…」）
    // ✅ 2026-11-02 晚 作者令「切」：B 常规同 A 改按平台模板 `抖小-<平台>-常规-夏-50`（见上方 A 注释；实测首本
    //   《圣诞夜…》策略 42719 用 42683 抖小-点众-常规-夏-50 零改写过）。NB 仍走标准版+38782 不动。
    // ✅ 2026-11-04 零写入探针 9265 实盘更正：42683 等按平台模板**已被作者改名**为 `常规-<平台>`（带连字符，
    //    同 strategyId：42683 点众/42684 知乎/42685 九州/42687 七猫/42688 番茄/42690 边锋）→ 旧值
    //    `抖小-{plat}-常规-夏-50` 已 pickTpl 不命中（V3 B 侧常规 L4 必 exit 4，同 A 侧那个 bug），改回实盘名。
    //    （纯改名非换模板；再变即 pickTpl 未命中 exit 4 停问禁猜）
    B: { 橙子: '橙子-平台-苍婕蓉-50', 常规: '常规-{plat}', NB: 'NB-平台-苍婕蓉-50' },
    // 2026-10-26 C 档回填（作者令「模板已经改成AB侧一致」；零写入探针 cl-tpl-probe.mjs 9305 实测）：
    //   39093 常规-平台-炫洋茂微小-50（by_account，strategyDetail 实证绑 菠萝短篇 instance_id=1870246393295899）／
    //   39645 NB-平台-炫洋茂超超小-50（by_account，绑 风沐小说）；橙子模板 C 侧未建（探针 0 命中，冻结期无碍）
    // ✅ 2026-11-08 C 创量口换新账户后重探（作者「探针去找对应」；cl-tpl-probe 9305 实测）：
    //   常规模板=`常规-<平台>` 逐平台 9 条（45285 七猫/45286 边锋/45287 知乎/45288 掌阅/45289 番茄/
    //   45290 点众/45291 星空/45292 九州/45293 凤凰网，by_account，绑新表小程序 书白小故事/紫藤故事会/
    //   夜澜歌故事会/青檐小说/芦汐小说/云锦书阁/星空说事/芙蓉故事会/碎片收容所）→ 值带 {plat} 占位（同 B 口径带连字符）。
    //   旧 39093/39645（旧账户炫洋茂系）已随换号消失作废。NB 模板=`NB-<平台>` 9 条（45276-45284，与常规模板
    //   逐平台对应）。
    // ✅ 2026-11-09 C·NB 通道接线（作者令「定制 NB 通道」，docs/C账号-NB通道-设计.md）：NB 模板实盘名
    //   `NB-<平台>`（45276-45284 绑新表小程序）→ 值带 {plat} 占位（同 常规 口径带连字符），clTplOf 按
    //   命名码 P 段替换、pickTpl 精确命中；未命中=pickTpl 停问 exit 4 禁猜。C·NB 走 cl-run4（CL_VARIANT=NB），
    //   **不经 cl-std-nb**；小程序=模板预绑直用零改写（cl-run4 C 档）。
    C: { 橙子: '', 常规: '常规-{plat}', NB: 'NB-{plat}' },
  }
});
export const clTplOf = (k, plat, account) => {
  // 2026-11-09 修显示层 bug（作者令「修」）：panel 进程无 ACCOUNT env（acc() 缺省 'A'）→ 多账号 panel 给 B/C
  //   请求取 A 档模板名显示（实证：/api/l4 template 显示「常规掌阅」而非 C 真值「常规-掌阅」）→ 第 3 参显式传
  //   请求账号；cl-run4 子进程自带 ACCOUNT、两参调用零变化（account 缺省仍 acc()）。
  const t = (((CL_TPL[tier()] || {})[account || acc()]) || {})[String(k || '')] || '';
  // 2026-11-02 晚 作者令「切」：A/B 常规模板名带 {plat} 占位（`抖大|抖小-<平台>-常规-董|夏-50`），
  //   调用方须传平台名（cl-run4 传命名码 -P 段归一化值）；未传/空 → 占位原样返回 → pickTpl 必不命中 exit 4 停问（禁猜）
  if (t && typeof t === 'object') return t[String(plat || '')] || ''; // 2026-11-09 方案A：客户机 per-platform 模板名（主体在前+平台小程序；向后兼容字符串 {plat} 零变化）
  return t.includes('{plat}') ? t.replace('{plat}', String(plat || '')) : t;
};

// ── 2026-11-02 作者令：A 侧常规 L4 排列组合 · **抖音号轴**（老 9 号池固定顺序，M=9）──
//   顺序与 runner/tmp/cl-douyin-backfill.mjs 的 DOUYIN9 逐字一致（既有同序先例，非新造）。
//   组合 (商品, 抖音号) 中抖音号为**快轴**：(1,1)…(1,9) → (2,1)…；
//   模板 `抖小-常规-董-50` 已占 (商品1,抖1) → 跑手从 **(商品1,抖2)** 起（分配真源 runner/combo.mjs）。
export const DOUYIN9 = apOr('DOUYIN9', ['爱逗漫剧吧', '初始故事栈', '京梦推文', '一初故事馆', '指梦短篇', '巨蛋阅读', '明月动漫', '一百分漫剧', '霓虹动漫']); // 抖1 原名「爱逗阅文」，2026-11-02 平台侧改名「爱逗漫剧吧」（aweme_id 909344833 不变，仅改名字符串，数组长度/顺序不动）
// 2026-11-03 作者裁决「B 侧号池全进组合轴」（先说 19 个、探针实测 20 个 → 裁决「20 个全进」）：
//   轴序裁决「追加：原九号保持 1~9 位、新号排 10 位起」→ 既有 B 台账 cl-combo-manju-b.json 的 d=1..9 映射零错位。
//   新 11 号=池返回序 10~20 位（探针 runner/tmp/创量测抖音号探索（个数和名称）.mjs 9265 实测，2026-11-03）。
//   DOUYIN_B 只供 combo.mjs B 侧（COMBO_OPTS / comboFiles('B')）。
export const DOUYIN_B = apOr('DOUYIN_B', [...DOUYIN9, '明天动漫', '玩兔悦文', '一欣推文', '哞哞动漫', '无限剧场', '时光漫坊', '麒麟说漫', '独一剧场', '萤火漫社', '莲雾剧场', '此刻精选漫剧']); // 20 号 = 原 9（1~9 位原序不动）+ 池序后 11（10~20 位）
// ✅ 2026-11-10 A 侧创量换新号（yifen7121，9225）→ 零写入探针 cl-douyin-probe 9225 实测新号绑定 **18 号**（全风险清）：
//   = 原 9 号（DOUYIN9 同序 1~9）+ 池序后 8（明天动漫/玩兔悦文/一欣推文/时光漫坊/麒麟说漫/独一剧场/萤火漫社/莲雾剧场，10~17）+ 此刻精选漫剧（18）。
//   相对旧 19 号轴：**哞哞动漫、无限剧场已不绑新号（出轴）、此刻精选漫剧入轴（18 位）**——旧轴若保留会在
//   该两号格位上撞「目标号不在新账户绑定」停问；d=1..12 映射与旧轴完全一致（前 9 + 明天/玩兔/一欣）。
//   DOUYIN_A 只供 combo.mjs A 侧（缺省轴）；⚠️ 改轴须同步 combo.mjs 自检（19→18）并在跑前重置 A 组合账 next 游标。
export const DOUYIN_A = apOr('DOUYIN_A', [...DOUYIN9, '明天动漫', '玩兔悦文', '一欣推文', '时光漫坊', '麒麟说漫', '独一剧场', '萤火漫社', '莲雾剧场', '此刻精选漫剧']); // 18 号 = 新号绑定实测（2026-11-10）
// ── 2026-11-04 作者拍板（L4 网页 B 侧接入问单）：**B 组合号轴取 19 号** ──────────────
//   实盘两链不一致：智擎 B 账户绑 **20 号**（含此刻精选漫剧，getIesAccountSearch 9265 实测）、
//   旧版 NB B 账户只绑 **19 号**（无此刻精选漫剧，账户名「旧版抖汐NB-19」）→ 组合账两链共用一个游标，
//   轴只能定一个 → 作者选 19 号（此刻精选漫剧不入轴，NB 链零撞号）。
//   DOUYIN_B（20）仍留作实盘探针对照，组合轴一律用本表。⚠️ 2026-11-10 起 A 轴改 18 号（新号）后
//   B19 与 DOUYIN_A **不再逐字同序**（两轴各随各的账号实测，勿再互相派生）。
export const DOUYIN_B19 = DOUYIN_B.filter(n => n !== '此刻精选漫剧'); // 19 号 = DOUYIN_B 去此刻精选漫剧（B 轴；A 轴见 DOUYIN_A 18 号）
// ── 2026-11-08 作者令「就用这18个排列组合」+「同 A/B 商品×号格位」：C 组合账号轴 ──────────────
//   来源=新创量账户（config-mobgi-c.json，yifen5501）引擎号 1881012761606346 绑定抖音号池（零写入探针
//   cl-douyin-probe.mjs 9305 CL_DY_ALL=1 实测，**接口返回序=轴序**，风险全清 18 号）；原缺省单号「时间秋2」
//   已不在池 → 作废（DOUYIN_BY_ACC.C 仅留作手动直跑档，CL_DOUYIN 组合覆盖恒最高）。
export const DOUYIN_C18 = apOr('DOUYIN_C18', ['一初故事馆', '初始故事栈', '京梦推文', '巨蛋阅读', '指梦短篇', '此刻精选漫剧', '爱逗漫剧吧', '一百分漫剧', '霓虹动漫', '明天动漫', '明月动漫', '时光漫坊', '麒麟说漫', '独一剧场', '萤火漫社', '莲雾剧场', '玩兔悦文', '一欣推文']);
// ── 2026-11-11 作者令「C侧L4阶段的NB轮换抖音号增加剔除功能（我发给你的抖音号明确不在轮换）」──
//   剔除名单（作者给定 6 号）：明天动漫/萤火漫社/指梦短篇/此刻精选漫剧/爱逗漫剧吧/一百分漫剧（全在 18 号轴内）。
//   **仅 C·NB 号轴轮换生效**：comboFiles('C','nb') 返回带 exclude → combo.alloc 取格时跳过；
//   C 常规格位 / A / B / 客户机 NB 全部不带此键 → 零变化。
//   语义=**跳格不减轴**：d↔号名映射保持 18 号全轴不动，alloc 时跳过剔除名——台账 cl-combo-nb-c.json
//   历史记录（存 d+号名）与 next 游标零迁移零错位；存量已分配格位不追溯，只影响往后新格。
//   名单里不在轴上的名字照录防空漏（MANJU_EXCLUDED_B 先例，不报错）；轴全被剔光 → alloc 抛错停问禁瞎跑。
export const DOUYIN_EXCLUDED_C_NB = ['明天动漫', '萤火漫社', '指梦短篇', '此刻精选漫剧', '爱逗漫剧吧', '一百分漫剧']; // 2026-11-14 根治（同上）：纯 C·NB 内部常量不入客户档案契约（原 apOr 包裹作废，值不变）

// ── 2026-10-24 作者给定：各平台小程序在「升级版资产」里的**平台级实例 instance_id**（权威值，禁猜禁改）──
//   2026-10-24 零写入探针逐条核验：8 条全部存在于一类 A 组织 1867790684473355（咸芊纳）、name 精确一致、audit=AUDIT_ACCEPTED。
//   ⚠️ 早前「remark 空 且 path 无书参」的自动判据**已作废**（掌阅/九州/番茄 remark 非空、边锋/知乎/宜阅 path 非空，
//      但它们都是平台级实例）→ 取值一律以本表为准；本表没有的名字才回落到自动判据（B/C 档回填前的兜底）
//   ⚠️ **本表只服务 常规/橙子 变体**（=A 侧常规小程序）；**NB 变体用下面的 CL_MINIAPP_NB**（2026-10-24 作者令）
export const MINIAPP_IID = apOr('MINIAPP_IID', {
  1: {
    // ⛔ 2026-11-02 作者令换号后待补：七猫 A/B 小程序→**豌豆阅读**、番茄 A/B→**跃雾小说**，
    //    新小程序的 instance_id 本表尚无（键=小程序名，miniappIidOf('豌豆阅读') 现返 '' → cl-run4 显式停问，非静默错值）。
    //    处置：作者给 iid 或跑零写入探针 cl-miniapp-probe 拉取后回填本表 + CL_MINIAPP_NB + WXAPP_GH(_B) 三处。
    // 2026-10-24：B 侧常规小程序=「之前的一类不变」（作者令）——真源=B 侧旧逐平台模板 37067~37081 的
    //   selectedMicroApp（零写入探针 9265 实测取值），与 NB 表同值（B 侧常规/NB 小程序一致，差在账户与面板）
    B: {
      // ⚠️ 键=**小程序名**（miniappIidOf(name) 按名取），不是平台名——2026-10-24 修正早前误写成平台键的 bug
      // ⚠️ 2026-11-02 二轮表：边锋 B 小程序改「紫藤故事会」（见 MINIAPP.B），其 instance_id **未回填**本表（禁编造）
      //    → miniappIidOf('紫藤故事会')='' 仅影响「模板绑值≠紫藤需改写」路径：ebpWechatApp 空 iid 走按名取，名字命中 0 条才停问；
      //      B 模板 边锋737475 本就绑紫藤=零改写路径，不触发。回填须零写入探针 cl-miniapp-probe 实测后补本处。
      灵月书馆: '1873212690302458',    // 点众（2026-11-02 B侧常规换号→翰墨书城，此行仅存历史/NB 对照）
      翰墨书城: '',    // 点众（2026-11-02 B侧常规换号：iid 待补=空 → miniappIidOf 返 '' 走 cl-run4 按名兜底/唯一才放行，同 A 侧状态；禁编造 iid）
      江月故事会: '1868937267284106',  // 七猫
      卓雅故事汇: '1872048273413259',  // 边锋（B 侧实例，与 A 侧 1878299433967626 不同；1102 起 B 小程序已改紫藤，此行仅存 NB/历史用）
      云华书局: '1876823019619331',    // 掌阅
      阅乡书文: '1868950177944587',    // 宜阅
      椰辰读读: '1873310416967688',    // 番茄
      忍冬短篇: '1875843073106393',    // 知乎
      御览看书: '1876747460201483',    // 九州
    },
    A: {
    翰墨书城: '',    // 点众（2026-11-02 作者表 A 侧换号：常规小程序→翰墨书城，iid 待补=空 → miniappIidOf 返 '' 走 cl-run4 按名兜底/唯一才放行；旧亭亭悦读 iid 1872767166383611 仍真源见 CL_MINIAPP_NB）
    子御读书: '1868137058287689',    // 七猫
    卓雅故事汇: '1872048273413259',  // 边锋（2026-10-26 作者令对齐创量模板实际绑定值，原 1878299433967626 作废）
    夏叶书楼: '1871882845545560',    // 掌阅（作者给定）
    栀清短篇: '1870762893163528',    // 知乎（作者给定）
    指梦宜倾: '1877213014158810',    // 宜阅（作者给定）
    渐吾: '1873309920946187',        // 番茄（作者给定）
    悬镜看书: '1868780618105865',    // 九州（作者给定）
  },
    // 2026-10-26 C 档回填（作者给定 9 对 name→iid，零写入探针 cl-miniapp-probe.mjs 组织 1879126774472089 逐条核验：
    //   8/9 精确命中且 instance_id 逐位一致〔卓雅故事汇/灵月书馆 同名多实例，命中的均为空 path 平台级实例=给定 ID〕；
    //   菠萝短篇 按名 0 命中，但经模板 39093 strategyDetail 绑定实证同 ID=1870246393295899（列表检索口径问题，ID 真）〕
    C: {
      风沐小说: '1870787497448523',    // 七猫
      卓雅故事汇: '1872048273413259',  // 边锋（同名 5 实例，取空 path 平台级）
      乔宜书屋: '1873312299475976',    // 番茄
      阁楼看书: '1872926027810948',    // 九州
      灵月书馆: '1873212690302458',    // 点众（同名多实例，取空 path 平台级）
      指梦宜倾: '1877213014158810',    // 宜阅
      晓看书局: '1876861280979018',    // 掌阅
      菠萝短篇: '1870246393295899',    // 知乎（探针按名 0 命中，模板绑定实证同 ID）
      瞬间故事会: '1873213563873641',  // 作者给定（资产备注「凤凰网-瞬间故事会」；平台映射未给，仅登记 name→iid）
    } },
});
export const miniappIidOf = name => (((MINIAPP_IID[tier()] || {})[acc()]) || {})[String(name || '')] || '';

// ── 2026-10-24 作者给定：**NB 变体**逐平台的小程序（=B 侧那套）────────────────────────────
//   ⚠️ **分侧取**（2026-10-24 作者补 A 侧 NB 表，推翻早前「A 侧共用 B 侧小程序」）：
//     A 侧 NB → 用 **A 侧那套小程序**（与 A 侧常规同名同实例，8 平台齐，含九州=悬镜看书）
//     B 侧 NB → 用 **B 侧那套小程序**（真源=B 侧旧逐平台模板绑值）
//   L4 侧 NB 账户由模板预置（A=经开区第二-超超小NB-88／B=…-100），跑手不选号。
//   iid 逐条核验在库（咸芊纳 1867790684473355）；**2026-10-24 作者令「并非小程序不能绑定别人的书，只要名字是对的就能用」**：
//   表给 iid 未在资产库命中时**不 exit 2**——cl-run4 回落按名取（名字精确命中即可用，取命中行 instance_id）；
//   仅名字命中 0 条才停问。缺平台 → clMiniappNbOf 返 null → 跑手 exit 2 停问，**禁猜禁回落**。
//   作者同表还给了 A 侧 NB 的 **L1 面板**：回传=与常规一致（九州=zl-超超小）／充值面板=zl-超超小（宜阅=zl-超超小-(2012)）；
//   A 侧 NB 链目前**空出不建**（2026-10-24 作者令）→ 仅记档 `memories/创量平台.md`，**未接线**。
export const CL_MINIAPP_NB = apOr('CL_MINIAPP_NB', {
  1: {
    // ⛔ 2026-11-02 作者令换号后待补：七猫 A/B NB 小程序→**豌豆阅读**、番茄 A/B NB→**跃雾小说**，
    //    iid 未知（本表现值仍为旧小程序 江月故事会/子御读书/椰辰读读/渐吾 的 iid）。
    //    NB 链跑 cl-run4 前必须回填，否则按旧 iid 会绑错小程序——与 MINIAPP_IID/WXAPP_GH 三处同步补。
    // 2026-10-24：B 侧 NB 小程序=同上那套（真源=B 侧旧逐平台模板绑值，逐条核验在库）
    // 2026-10-31 作者令两段：「B侧知乎小程序换成栀清短篇」+「B侧常规不换」→ **仅本 NB 表知乎改栀清短篇**，
    //   常规/L1 建链仍=忍冬短篇（MINIAPP_T1_B 等全不动；栀清下无「微小zm」模版，L1 本就切不动）；
    //   iid=零写入探针 cl-miniapp-probe 9265 实测（栀清短篇平台级实例 1870762893163528、资产 8085251、
    //   gh_48de69c16ee3 空 remark 行；与 WXAPP_GH_B/标准版 NB 已用的栀清短篇对齐）
    B: {
      点众: { name: '灵月书馆', iid: '1873212690302458' },
      七猫: { name: '江月故事会', iid: '1868937267284106' },
      边锋: { name: '卓雅故事汇', iid: '1872048273413259' },
      掌阅: { name: '云华书局', iid: '1876823019619331' },
      宜阅: { name: '阅乡书文', iid: '1868950177944587' },
      番茄: { name: '椰辰读读', iid: '1873310416967688' },
      知乎: { name: '忍冬短篇', iid: '1875843073106393' },
      九州: { name: '御览看书', iid: '1876747460201483' },
    },
    // 2026-10-24 作者令补全 A 侧 NB（九州补齐；原「共用 B 侧小程序」作废）
    A: {
      点众: { name: '亭亭悦读', iid: '1872767166383611' },   // 作者表：点众=亭亭悦读
      七猫: { name: '子御读书', iid: '1868137058287689' },   // 七猫=子御读书
      边锋: { name: '卓雅故事汇', iid: '1872048273413259' }, // 边锋=卓雅故事汇（2026-10-26 作者令对齐创量模板实际绑定值，原 1878299433967626 作废）
      掌阅: { name: '夏叶书楼', iid: '1871882845545560' },   // 掌阅=夏叶书楼
      宜阅: { name: '指梦宜倾', iid: '1877213014158810' },   // 宜阅=指梦宜倾
      番茄: { name: '渐吾', iid: '1873309920946187' },       // 番茄=渐吾
      知乎: { name: '栀清短篇', iid: '1870762893163528' },   // 知乎=栀清短篇
      九州: { name: '悬镜看书', iid: '1868780618105865' },   // 九州=悬镜看书（原缺口，2026-10-24 补）
    },
  },
});
export const clMiniappNbOf = plat => (((CL_MINIAPP_NB[tier()] || {})[acc()]) || {})[String(plat || '')] || null;

// ── 2026-10-29 作者给定：A+NB 每本自动添加「旧版微信小程序」资产 平台查表 ──────────────
//   平台（书单中文名）→ { 名称（小程序名）, gh（原始ID）}。不在表 → 跳过记 warn 不阻塞。
//   仅 A+NB 链使用（ocean-wxapp.mjs）；表值为作者权威给定，禁猜禁改。
//   ⛔ 2026-11-02 作者令换号后待补：七猫→**豌豆阅读**、番茄→**跃雾小说** 的 gh 未知（本表仍为旧值 子御读书/渐吾），
//      A+NB 链跑 ocean-wxapp 前须回填；B 侧 WXAPP_GH_B 同步补（七猫/番茄两行）。
export const WXAPP_GH = apOr('WXAPP_GH', {
  点众: { name: '亭亭悦读', gh: 'gh_880a70640946' },
  七猫: { name: '子御读书', gh: 'gh_b811dd554695' },
  边锋: { name: '卓雅故事会', gh: 'gh_52604690f947' },
  番茄: { name: '渐吾', gh: 'gh_a240a04c6013' },
  掌阅: { name: '夏叶书楼', gh: 'gh_adc45996519a' },
  九州: { name: '悬镜看书', gh: 'gh_741dc85ba348' },
  知乎: { name: '栀清短篇', gh: 'gh_48de69c16ee3' },
});
export const wxappGhOf = (plat, aOverride) => ((aOverride || acc()) === 'B' ? WXAPP_GH_B : WXAPP_GH)[String(plat || '').trim()] || null;
// 2026-10-30 作者给定 B 侧 wxapp 旧版资产表（B+NB 链每本自动添加旧版微信小程序用；值=作者权威给定禁猜禁改）
//   仅 7 平台（无宜阅，与 A 表同）；B 未覆盖平台 → wxappGhOf 返 null 照旧跳过记 warn 不阻塞
export const WXAPP_GH_B = {
  点众: { name: '灵月书馆', gh: 'gh_9b80f50d9343' },
  七猫: { name: '江月故事会', gh: 'gh_b36ca79207d1' },
  边锋: { name: '卓雅故事会', gh: 'gh_52604690f947' },
  番茄: { name: '椰辰读读', gh: 'gh_7a3c9589aad0' },
  掌阅: { name: '云华书局', gh: 'gh_fa905c22f44f' },
  九州: { name: '御览看书', gh: 'gh_9fd34e4523b1' },
  知乎: { name: '栀清短篇', gh: 'gh_48de69c16ee3' },
};

// ── 2026-10-30 巨量广告·标准版 NB（智能投手 smart-assistant）—— 独立跑手 cl-std-nb.mjs ──────
//   与智擎（cl-run4，OcBatch strategySave）完全两套面：入口 /promotion/ad/toutiaoupgrade/media
//   →「使用已有策略新建」选 strategyId → 落 /promotion/ad/toutiao/smart-assistant/batch?strategy_id=…
//   后端：Toutiao/StrategyConfig/{getStrategyDetail,saveStrategy}（读/写）+ Toutiao/Ad/getDpaProductList（选书）
//        + Toutiao/Tools/getIesAccountSearch(business_line:standard)（抖音号，已选一初故事馆预填）。
//   商品库 = 复用 LIB_NB_A（871080646526730 微大-汪自立-旧版，getDpaProductList 实测 product_platform_id 同值）。
//   值全经零写入探针实测（strategyId 经策略选择器 dump；advertiserId 经 smartAssistantCrossProduct 请求体）。
//   ⚠️ A（六月传媒-88，D 机 9225）/ B（六月传媒-2，机器1 9265）已接线；C/D 未建 → clStdNbOf 返 null 时跑手显式停问（禁猜禁回落智擎）。
// ⛔ 2026-11-10 A 侧创量换新号（yifen7121）→ **A 条目退役**：旧号标准版 NB 策略 10002515190 在新号不存在，
//   A·NB 改走智擎 cl-run4 + CL_TPL A.NB=`NB{plat}`（新号 47256-47268）；B 条目仍生效（B 不换号，cl-std-nb 照旧）。
export const CL_STD_NB = {
  A: { strategyId: '10002515190', advertiserId: '1880352800337419' },
  // 2026-10-30 作者给定 B 侧接线（模板 NB-平台-六月传媒-2；机器1 9265 零写入探针实测复核：
  //   strategyId=10002515220、绑定账户=1880352717043993 六月传媒科技-旧版超超小-2、组织 user_id=12400155204）
  B: { strategyId: '10002515220', advertiserId: '1880352717043993' },
};
export const clStdNbOf = () => (CL_STD_NB[acc()] || null);

// 小程序×平台映射（cl-run4 模板校验用）：A=现值；B=《小说后台.txt》B 清单
//   边锋 2026-10-19 接入（作者定名「这个平台就叫边锋」，原名「掌心」作废；平台 UI 自称掌心故事）：**AB 共用同一登录账号 yifen6298**，只差充值/链接名前缀
//     2026-11-02 作者表（B侧二轮，「B侧L1全部更换以这个为准」）：B 常规=紫藤故事会·ROI(585)·抖小-xzl(1247)——
//       推翻 2026-10-28「B常规=卓雅故事汇·卡50%W·小额W」；L1 真源=runner/l1-params.json（sw-api.mjs 优先读它）
//     ✅ L1/L4 自洽：B 侧创量模板「边锋737475」本就历史绑紫藤故事会-IAP → miniWant=紫藤=零改写，原「撞绑改绑卓雅」提示作废
//     ⚠️ 紫藤故事会的 instance_id 未回填 MINIAPP_IID（仅「模板绑的不是紫藤需改写」时才用到；空 iid → ebpWechatApp 按名取/停问，禁猜值）
export const MINIAPP = apOr('MINIAPP', {
  A: { 宜阅: '指梦宜倾', 点众: '翰墨书城', 七猫: '豌豆阅读', 掌阅: '夏叶书楼', 知乎: '栀清短篇', 番茄: '跃雾小说', 九州: '悬镜看书', 边锋: '卓雅故事汇' }, // 2026-11-02 作者令：七猫全换 Qimao07/豌豆阅读、番茄 A/B 全换 yifen6149/跃雾小说（原 子御读书/渐吾 作废）；同日作者表 A 侧点众换号 → 点众 亭亭悦读→翰墨书城（原 亭亭悦读 作废）
  B: { 宜阅: '阅乡书文', 点众: '翰墨书城', 七猫: '豌豆阅读', 掌阅: '墨影故事会', 知乎: '茯神草阅读', 番茄: '跃雾小说', 九州: '御览看书', 边锋: '紫藤故事会', 凤凰网: '碎片收容所' }, // 边锋 B 2026-11-02 二轮表改回「紫藤故事会」（10-28 卓雅故事汇作废）；九州 B 2026-10-21「御览看书」；凤凰网 2026-11-12 作者给定（分销系统 抖音包 tt52b7240acd8674c401=碎片收容所，与 C 档创量 45293 预绑一致）
  C: { 宜阅: '指梦宜倾', 点众: '云锦书阁', 七猫: '书白小故事', 掌阅: '晓看书局', 知乎: '夜澜歌故事会', 番茄: '芦汐小说', 九州: '芙蓉故事会', 边锋: '紫藤故事会' }, // C 小程序：2026-11-08 作者 C 新表全换（旧值 灵月书馆/风沐小说(wangwei04)/菠萝短篇/乔宜书屋/阁楼看书/卓雅故事汇 作废；宜阅已放弃/掌阅不在新表→沿用；掌阅现走 l1-params 青檐小说 优先于本表）；七猫=书白小故事(AppID ttd922af9f4615f54901，后台号 wangwei02)；新名 instance_id 未回填 MINIAPP_IID（L4 按名兜底/停问，禁编造）
  //   ⚠️ 九州 2026-11-11 机器C RCA 改创量侧名（原值 `一分抖音-芙蓉故事会` 作废，仅本键；**模板不动**）：创量模板 常规-九州(45292)/NB-九州 绑定名=芙蓉故事会，而原值带「一分抖音-」渠道前缀 → cl-run4 小程序名严格比对必拦 `STOP 小程序与平台不匹配…未开 CL_MINIAPP 改写位` exit 2（C 常规链九州 L4 从未通过：11-08 2 次 + 11-11 23 次全灭、同批其它六平台全绿）。
  //   同一性有硬证：模板 `app_id=tt4b2b3d96d429fd2f01` ＝ 九州 L1 门牌「一分抖音-芙蓉故事会」的 wechat_app_id（memories/账号C平台参数.md 9330 user_id=24713 实测）→ 同一个小程序、两系统显示名不同。
  //   处置口径沿用经验库两条先例（docs/EXPERIENCE.md 2026-11-09 文海燕机「抖音-都视故事会 vs 都视故事会」、谢雨洁机同类，作者裁决「就是同一个/小程序是对的不用阻拦」）＝对齐创量侧名、禁改模板绑定。
  //   九州 L1 不消费本键（`jz-api.mjs` 读 `config-jz.json users[].miniapp` + `miniapp_app_id` 做身份闸）→ 本改动仅影响 L4 小程序比对，L1 零扰动。
  D: { 宜阅: '', 点众: '', 七猫: '', 掌阅: '', 知乎: '', 番茄: '', 九州: '', 边锋: '' }, // D=第四账号（客户机机器4）2026-10-23 新增：小程序待作者/客户资料回填，全空=miniappOf 返 '' 显式停问（禁猜）
});
// 一类 B 小程序（2026-10-21 作者给《一类账号配置.txt》；**平台登录账号与端口沿用二类 B，只换小程序/充值/回传**）
//   宜阅=阅乡书文、九州=御览看书 与二类 B 同值（作者令「宜阅不变」「一类二类都用御览看书」）
//   其余五个为一类 B 新小程序：点众灵月书馆 / 掌阅云华书局 / 知乎忍冬短篇
//   2026-11-02 晚 B侧常规换号：点众 灵月书馆→**翰墨书城**（作者表「B侧常规点众…按照A的方法」，同 A 侧小程序；原灵月书馆作废）
//   2026-11-02 作者令：七猫全换 Qimao07/豌豆阅读、番茄 A/B 全换 yifen6149/跃雾小说（原 江月故事会/椰辰读读 作废）
//   2026-11-02 二轮表：边锋=紫藤故事会（原 10-21「就用卓雅故事汇」作废；l1-params 无 tier 轴，一类 B 的 L1 亦读紫藤 → L4 须同值）
export const MINIAPP_T1_B = apOr('MINIAPP_T1_B', { 宜阅: '阅乡书文', 点众: '翰墨书城', 七猫: '豌豆阅读', 掌阅: '云华书局', 知乎: '忍冬短篇', 番茄: '跃雾小说', 九州: '御览看书', 边锋: '紫藤故事会', 凤凰网: '碎片收容所' }); // 凤凰网 2026-11-12 接入（B 原配置默认值；自建池使用所选账号的实时小程序）
export const miniappMap = () => (acc() === 'C' ? MINIAPP.C : (isB() && isT1() ? MINIAPP_T1_B : MINIAPP[acc()]));
// 2026-11-02 三参数真源：l1-params.json 优先（仅 A/B 生效；C/D/冻结/缺文件 → null 回落原表）
export const miniappOf = plat => l1Miniapp(plat, acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || miniappMap()[plat] || ''; // 2026-11-14 v3：补链参（B·nbid 档 env 下缺链参=l1Miniapp 链不匹配 throw 的隐患根治）

// 命名码拼装（B 段=已截断书名 ncBook() 的产物）
export const nc = ({ book, plat, pf = '中短', fg }) =>
  `【T${holder()}-B${book}-P${plat}-PF${pf}-E${edan(plat)}-FG${fg}】`;

// ── 端口/profile/启动规格（ensure-port 与文档共用；B=A+40、profile 加 b- 前缀）────────
// form: 'headless' | 'headed'
export const START = {
  9223: { profile: '.runner-profile', form: 'headless', url: 'http://gaia.zhangyue.com' },          // 宜阅+掌阅 Gaia
  9224: { profile: '.ocean-profile', form: 'headless', url: 'about:blank' },                        // 巨量引擎（L2 入库/回查）
  9225: { profile: '.mobgi-profile', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻（L4 池复用）；2026-10-19 作者令 A/B 创量改无头（B 9265 form 跟随此行）
  // 2026-10-27 作者令「再加个端口升级为v4」：创量池第 6 位 9226（.mobgi-profile6，L4 六档冗余）——
  //   病根=9225 单点会话丢失（chuangliang_session 进程级，重拉即丢）→ 池「无可用实例」exit2 全灭（batch-20261027-0145 两死实锤）；
  //   9226=空 profile 首登（PROFILE_SEED 'empty'，禁克隆 9225 坏态）；B 段自动映射 9266=.b-mobgi-profile6（首用时克隆 A）。
  //   ⚠️ 端口号勿用 9235——已被 qm-pool/zy-pool 占名（见 cl-stage4-pool 注释 2026-10-15 教训）。
  9226: { profile: '.mobgi-profile6', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻6（L4 六档）
  // 2026-10-27 作者令「重开一个端口，别让两个跑手挤一个端口」：NB 消耗监测跑手专用创量口，与派书 L4 池（9225/9226、9236-9239）完全隔离——
  //   9248 不在受管 28 口、不在池段（9241-9246 yy/qm）、B/C/D 反推 9288/9328/9368 均不在 START 无碰撞；网关 preflight/巡检按平台算端口永远算不到它。
  //   profile=.nbwatch-profile 空首登（禁克隆 9225 坏态；首跑掉登录由跑手 relaunchLogin FORCE_LOGIN 自动重登）。
  9248: { profile: '.nbwatch-profile', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/project' }, // NB 监测专用（cl-oc-nb-watch，D 机同号自用）
  // 2026-10-28 作者令「双重保障监测」：NB 监测第二通道=巨量引擎端口（与创量口 9248 双源互备，任一源>3 即停）。
  //   走线（作者引导）：上方菜单栏-账户-竞价投放-搜「经开区第二-超超小NB-88」-跳转投放页——
  //   实测全部 NB 项目都在这一个广告主下（2026-10-28 18 个项目同 adv），搜一次即覆盖全量。
  //   9249 防撞批：不在 MANAGED_A/B/C/D 显式清单（网关 preflight/巡检按平台算端口永远算不到它）、
  //   不在池段（9241-9246）、B/C/D 反推 9289/9329/9369 均不在 START 无碰撞（同 9248 先例）。
  //   profile=.nbwatch2-ocean-profile：登录态=9286 一类A（2026-10-28 作者定，克隆源见 PROFILE_SEED 9249）；
  //   D 机由 ensure-port 按 PROFILE_SEED 自动克隆，Mac 机无 .t1-ocean-profile→作者选定从 D scp 拷入。
  // 9249 2026-10-31 作者令「把巨量开有头」（D 机桌面常驻可见窗口，作者亲自找 NB 项目页网址；
  //   跑手 OC 契约待作者给定网址后再切，期间 CL_NB_OC=0 停用通道、API 主源照常监测）
  //   → **2026-11-03 作者令「可以巨量端口无头了」→ form 改 headless**：项目页网址已定稿进跑手 OC_PROJECT_URL、
  //     双腿实测跑通不再需要人看；无头档 ensure-port 会加 `--blink-settings=imagesEnabled=false`（关图片渲染），
  //     而本口契约=点「单元」页签发签名请求（纯 DOM 点击，不依赖图片），改后须实测复验两腿取数。
  //   同日渲染根治（NB-40 腿曾 ping 永不通）：9249 单口放宽 `--max-old-space-size=512`（见 ensure-port.mjs）。
  9249: { profile: '.nbwatch2-ocean-profile', form: 'headless', url: 'https://business.oceanengine.com/site/account-manage/ad/bidding/superior/account' }, // NB 监测第二通道·巨量口（cl-nb-api-watch 双源；2026-11-03 有头→无头）
  9228: { profile: '.dz-profile-a', form: 'headless', url: 'about:blank' },                         // 点众中短
  9229: { profile: '.dz-profile-b', form: 'headless', url: 'about:blank' },                         // 点众超短
  9230: { profile: '.qimao-profile', form: 'headless', url: 'https://new-media-fx.qimao.com/backend/login' }, // 七猫；2026-10-19 作者令有头改无头（B 9270 跟随此行；旧注「失焦点击被吞」=有头窗口失焦时代问题，无头 CDP 合成事件不受影响）
  9231: { profile: '.ttclip-profile', form: 'headless', url: 'http://ttclip.onefun.cc/' },          // ttclip
  9232: { profile: '.zhihu-profile', form: 'headless', url: 'https://ecom.zhihu.com/vip-apps/out-distribution/home' }, // 知乎
  // 9233 qqdoc 已退场（2026-10-19 作者令「qqdoc不要了」——原 .qqdoc-profile 有头实例，START 行删除即不再受管）
  9233: { profile: '.sweety-profile', form: 'headed', url: 'https://nds.sweetystory.com' },              // sweety 边锋分销（nds，平台 UI 自称掌心故事；2026-10-19 作者定名边锋；账号 yifen6298 火锅组/一分，AB 公用）。**2026-10-27 作者令改有头**：边锋 IP 免登已失效（新实例停 code-login 须人工登）且服务端会话短命≈20min——headless 实例作者看不见登不了；有头=登录窗口常在（照 9250 九州先例）。机器1 侧已入 gateway RESIDENT_B 常驻保活（D 侧仍按需，preflight ensure 亦有头）。**2026-11-03 RCA 实测定论：免登真死**——出网 IP 已由 183.178.235.157 变 117.152.81.237，清 nds 域存储+cookies 后导航根域与 /works 均仍停 code-login（探针 E1/E2/E3 全败 exit 3）；旧口径「空 profile 打开即进系统」作废 → 须作者人工登录，判定走 `SW_LOGIN_PROBE=1` 只读档、批前由 gateway preflight `sw-login-dead` 停派
  9234: { profile: '.fanqie-profile', form: 'headless', url: 'https://www.changdupingtai.com/sale/monitor/center' }, // 番茄
  // ── 2026-11-11 凤凰网接入（cp.yc.ifeng.com 分销后台「FH Admin」；⛔ 同步冻结期：本行属 fh-l1-nosync-trial 冻结件，禁同步四端）──
  //   当前账户池账密经测试登录核验；有图形验证码，首登在独立有头窗口手输。
  //   端口 9298=A 段空闲口（全仓零引用；+40/+80/+120 = 9338/9378/9418 全空，不撞 B 池 9332-9337 / C L4 9372-9375 / D 9412-9417 推导）。
  //   9298 是本机原配置会话；自建账户池执行和探针使用各自已验证的独立会话。
  9298: { profile: '.fh-profile', form: 'headed', url: 'https://cp.yc.ifeng.com/cp/' }, // 凤凰网分销（首登有头；登录态/形态待试跑后定）
  // 2026-10-21 九州接入（作者令「ABl1 加新平台 open.duanju.com，升级真跑手，先人工登录」）：
  //   九州原为「唯一无浏览器跑手的人工交接平台」（jz-l1.mjs 读交接文件），现迁移到 open.duanju.com 后台。
  //   2026-10-21 作者令「AB九州为一个账号，拉一个实例即可」→ A/B 共用 9250（已入 SHARED_PORTS，跳过 B+40，无 9290），
  //   A/B 差异只在 小程序（A=悬镜看书/B=都视故事会）+创量模板（九州8910/九州666768）+链接名前缀，同边锋 sw 模式。
  //   登录态=cookies（.jz-profile 落盘），失效走登录救援（临时有头；SSH 会话须显式带 DISPLAY=:0，否则 WSLg 报 Missing X server 静默退）。
  //   2026-10-22 作者令「电脑1以后的九州端口持续常驻有头」→ form 改 **headed**（电脑1=机器1 WSL，网关进程自带 DISPLAY=:0，
  //   ensure-port 有头档自动带 --disable-gpu 走软渲染）；常驻由 gateway.mjs RESIDENT_B 登记 9250 保活（启动拉齐+60s 巡检+close 豁免）。
  9250: { profile: '.jz-profile', form: 'headed', url: 'https://open.duanju.com/admind/login.html' }, // 九州（2026-10-22 起常驻·有头）
  // 2026-10-20 作者令「就五档常驻」：L4 创量池 9236-9239 由「池自管自清」升为**受管常驻口**（无头）——
  //   B 段 9276-9279 由 startSpecFor 自动映射（A+40、profile 加 b- 前缀），故只需在此登记 A 侧四口。
  //   依据：chuangliang_session 是**进程级会话 cookie（关进程必死）**，常驻后 L4 段省掉每次跑批的登录成本
  //   （实测单侧 9 本串行 101.7s → 五档并行约 20s）；网关 60s 巡检随 MANAGED_PORTS 自动保活、永不关。
  // 2026-11-02 作者令「AB两侧再加6个口」：L4 创量池扩 6→12 档（A 侧内存实测可支配 ~3.5Gi、单口 400-600MB）。
  //   新口段 9292-9297（.mobgi-profile7~12）：A 段 9223-9250 已塞满（9241-9246 yy/qm/zy 池、9247 yy-headed、
  //   9248/9249 NB 监测、9250 九州、9255-9259 l1-pool），9260-9285=B 映射段，9286-9291=一类巨量/点众 → 取 9292+；
  //   B/C/D 反推 9332-9337 / 9372-9377 / 9412-9417 全空（两机 ss 实测）；startSpecFor 四段零歧义。
  //   PROFILE_SEED 恒 'empty'（同 9226 先例）——尤其 B 侧 9332-9337 也显式 'empty'：A 创量会话克隆进 B 口=串账号，禁克隆。
  9292: { profile: '.mobgi-profile7', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池7（L4 十二档）
  9293: { profile: '.mobgi-profile8', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池8（L4 十二档）
  9294: { profile: '.mobgi-profile9', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池9（L4 十二档）
  9295: { profile: '.mobgi-profile10', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池10（L4 十二档）
  9296: { profile: '.mobgi-profile11', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池11（L4 十二档）
  9297: { profile: '.mobgi-profile12', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量池12（L4 十二档）
  9236: { profile: '.mobgi-profile2', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻2（L4 五档）
  9237: { profile: '.mobgi-profile3', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻3（L4 五档）
  9238: { profile: '.mobgi-profile4', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻4（L4 五档）
  9239: { profile: '.mobgi-profile5', form: 'headless', url: 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch' }, // 创量常驻5（L4 五档）
  9240: { profile: '.central-profile', form: 'headless', url: 'https://central.server68.cn/admin' }, // 小说后台 central
  // ── 一类档巨量（2026-10-21 作者令：一类=新巨量账号 yifen7287 + 新组织新商品库）────────────
  //   必须独立端口/profile：9224/9264 登的是二类巨量账号，不可共用。首登在 9286 人工过一次安全验证，
  //   然后克隆 .t1-ocean-profile → .t1-b-ocean-profile 起 9287（A/B 同账号同组织，靠商品库区分，免第二次验证）。
  9286: { profile: '.t1-ocean-profile', form: 'headed', url: 'about:blank' },   // 一类 A 巨量（L2 入库/回查）。2026-10-22 作者令「把A侧巨量端口拉出有头来」→ form 改 headed（有头拉起，便于人工看盘/过安全验证）
  9287: { profile: '.t1-b-ocean-profile', form: 'headed', url: 'about:blank' }, // 一类 B 巨量（同账号，另一商品库）。2026-10-29 作者令「把D机的巨量端口开有头」→ form 改 headed（同 9286 先例）
  9288: { profile: '.t1-b-ocean-profile2', form: 'headed', url: 'about:blank' }, // 2026-10-31 P4+P5 作者令：L2 第二巨量口（profile 克隆自 9287=免二次验证；与 9287 同库同账号）
  // 2026-11-09 C·NB 通道（docs/C账号-NB通道-设计.md）：鹏市新主体巨量登录口（NB 小说库 3485980577367850
  //   「鹏市新-王伟-超超小」属鹏市新组织，炫洋茂 9304 单组织够不着）——凭据 config-ocean-cnb.json，
  //   登录+识别走 ocean-login（OCEAN_CFG/OCEAN_ENV_FILE 档），产物 tmp/ocean-env-cnb.json；恒空 profile 首登。
  9368: { profile: '.c-ocean-nb-profile', form: 'headed', url: 'about:blank' },
  // ── 一类档点众（2026-10-21 作者令「行」：点众一类 B 新开两个端口 + 独立 profile）────────────
  //   一类 B 点众是**新账号**（中短 yfcm2588 / 超短 yfcmcd2576），与二类 B（9268/9269 = 1347/1355）不同号，
  //   登录态不可共用 → 独立 profile。⚠️ 必须在此显式登记：9290-40=9250 是九州，不登记会被 startSpecFor
  //   误命中九州 profile（且 PROFILE_SEED 缺省走克隆路会把九州会话带进点众新号）。
  //   9290/9291 首登需作者手动（点众无自动登录能力）；PROFILE_SEED 双双='empty' 建空 profile。
  9290: { profile: '.t1b-dz-profile-a', form: 'headless', url: 'about:blank' }, // 一类 B 点众中短（新账号 yfcm2588）
  9291: { profile: '.t1b-dz-profile-b', form: 'headless', url: 'about:blank' }, // 一类 B 点众超短（新账号 yfcmcd2576）
};
// 由 A 端口取 B/C 端口与对应 profile（B 起始 profile=拷贝 A 后去锁；阶段3 登录后即为 B 登录态；C 同理 .c- 前缀）
export const bProfile = p => {
  const a = START[p]; if (!a) return '';
  return PROFILE_PREFIX.B + a.profile.replace(/^\./, '');
};
export const cProfile = p => {
  const a = START[p]; if (!a) return '';
  return PROFILE_PREFIX.C + a.profile.replace(/^\./, '');
};
export const dProfile = p => {
  const a = START[p]; if (!a) return '';
  return PROFILE_PREFIX.D + a.profile.replace(/^\./, '');
};
export const startSpecFor = port => {
  const P = +port;
  if (START[P]) return { port: P, profile: START[P].profile, form: START[P].form, url: START[P].url };
  // 2026-10-23 修（作者令「接，修映射并把 9330 拉起来」）：偏移判定 **C 先于 B**。
  //   原序 ['B','C'] 的实锤 bug：九州 C 口 9330（=9250+80）先撞 9330−40=9290 ∈ START[9290]（一类B点众）
  //   → 返回 profile `.b-t1b-dz-profile-a` + url `about:blank`，ensure 会拉出「点众 profile 白页」＝渲染假故障。
  //   改后 9330−80=9250 ∈ START → `.c-jz-profile` + 九州登录页 ✅。
  // 2026-10-23 第四账号 D（=A+120）：**D 必须最先判**——D 口 9370（=9250+120）若先判 C 会撞 9370−80=9290 ∈ START
  //   （一类B点众）→ 同型 bug；D 先判后 9370−120=9250 ✓。回归面核对：C 段口 P−120 均不在 START、
  //   B 段口 P−120 均不在 START、D 段口（9343/9344/9345/9348/9349/9350/9352/9353/9354/9356-9359/9370）
  //   P−80/P−40 均不在 START（D 与 C 9303-9330、B 9263-9331 段无交集）→ 全部落 D 分支零歧义。
  for (const a of ['D', 'C', 'B']) {                            // 三态：D=A+120 / C=A+80 / B=A+40（D、C 先判，防 9290 型碰撞）
    const aPort = P - OFFSET[a];
    if (START[aPort]) return { port: P, profile: PROFILE_PREFIX[a] + START[aPort].profile.replace(/^\./, ''), form: START[aPort].form, url: START[aPort].url };
  }
  return null;
};
// ── 2026-11-12 RCA（B 账号 L4 策略错落 A 创量号）：端口 → 账号 纯函数 ─────────────────
//   动机：任何不带 ACCOUNT 的 mobgi-login/保活调用原先按 acc() 缺省 'A' 取凭据 → A 号会话写进 B 口。
//   本函数只读、零副作用，供 tmp/mobgi-login.mjs 取凭据锚定 + cl-run4/cl-std-nb 身份闸比对期望档用。
//   ⛔ 语义边界：**不改 acc()/mobgiCfgName()/startSpecFor 任何现有行为**；本函数不设缺省账号，
//     判不出来一律返 null（由调用方报错停问），函数内禁止任何「回落 A」。
//   判定序（四级）：
//     ① 显式 override 表（每条附证据）——覆盖 ②③④ 都判不对的口；
//     ② START[P] 存在 → 'A'（START 是 A 侧规格表；但表内混有少量非 A 口，故先吃 ①）；
//     ③ 按 ['D','C','B'] 序（与 startSpecFor 同款防 9290 型碰撞）P−OFFSET[a] ∈ START → a；
//     ④ 落入 MANAGED_A/B/C/D **恰好一个** → 该账号（多命中=歧义，按落空处理）；
//     ⑤ 全落空 → null。
const PORT_ACCOUNT_OVERRIDE = new Map([
  // 9251 = L5/L6 图文专用创量口：l6-ensure9251.mjs CFG['9251'].profile = '.b-mobgi-profile-p6'（B 前缀），
  //   本文件 START/PLATFORM_PORTS/MANAGED_* 均无 9251 条目 → ②③④ 全落空，必须显式给 B。
  [9251, 'B'],
  // 9287/9288 = 一类 B 巨量：START[9287].profile='.t1-b-ocean-profile' / START[9288].profile='.t1-b-ocean-profile2'
  //   （profile 名带 b- 前缀）+ TIER_PORT[1].B=9287 + PROFILE_SEED 9287/9288 克隆 9286 但 profile 均为 b 系。
  //   若不覆盖，② START[P] 存在会误判 A（START 是 A 侧表却混登了 B 口）。
  [9287, 'B'],
  [9288, 'B'],
  // 9290/9291 = 一类 B 点众双槽：START[9290].profile='.t1b-dz-profile-a'、START[9291].profile='.t1b-dz-profile-b'
  //   （t1b 前缀）+ 注释「一类 B 点众中短/超短（新账号 yfcm2588/yfcmcd2576）」+ MANAGED_B 含 9290/9291。
  [9290, 'B'],
  [9291, 'B'],
  // 9368 = C·NB 鹏市新巨量口：START[9368].profile='.c-ocean-nb-profile'（c- 前缀）+ MANAGED_C 含 9368
  //   + PROFILE_SEED 9368 注释「C·NB 鹏市新巨量口」。不覆盖则 ② 误判 A；只走 ③ 又会先撞 D（9368−120=9248 ∈ START）。
  [9368, 'C'],
]);
export const accountForPort = port => {
  const P = +port;
  if (!Number.isFinite(P)) return null;
  if (PORT_ACCOUNT_OVERRIDE.has(P)) return PORT_ACCOUNT_OVERRIDE.get(P);      // ① 显式 override（带证据）
  if (START[P]) return 'A';                                                   // ② A 侧规格表
  for (const a of ['D', 'C', 'B']) {                                          // ③ 偏移反推（与 startSpecFor 同序）
    if (START[P - OFFSET[a]]) return a;
  }
  const SETS = { A: MANAGED_A, B: MANAGED_B, C: MANAGED_C, D: MANAGED_D };   // ④ 恰好一个（多命中=歧义按落空）
  const hit = ['A', 'B', 'C', 'D'].filter(a => SETS[a].includes(P));
  return hit.length === 1 ? hit[0] : null;                                    // ⑤ 落空 → null（禁缺省回落）
};
export const MANAGED_PORTS = Object.keys(START).map(Number)
  .concat([9263, 9264, 9265, 9268, 9269, 9270, 9272, 9274, 9276, 9277, 9278, 9279, 9280, 9250, 9286, 9287, 9288, 9290, 9291]); // 一类档点众 2026-10-21：9290=一类B中短新号、9291=一类B超短新号（按需口） // 一类档巨量 2026-10-21：9286=一类A、9287=一类B（新账号 yifen7287，按需口）；9288=2026-10-31 P4+P5 L2 第二口 // 九州 2026-10-21：A/B 共用一个登录账号→共用 9250（SHARED_PORTS，无 9290） // B 段：zhangyue/ocean/cl/dz×2/qm/zh/fq/central + 创量池B×4（2026-10-20 五档常驻）（ttclip-B 无 B 账号不建；qqdoc 2026-10-19 退场已从 START 删除→9233 不再受管；9280 central B 作者令不开）
// ── 2026-10-22 A/B 分机剥离（作者令「新增电脑D，B 全由 WSL 机执行、A 转移到 D 机」）────────────
//   阶段一先拆机不回收端口（B 仍 +40）：A 机网关 GW_ACCOUNTS=A 只管 MANAGED_A；B 机网关 GW_ACCOUNTS=B 只管 MANAGED_B。
//   sw(9233)/jz(9250) 是 SHARED_PORTS（A/B 同登录号、同机同端口）——分机后**两机各自有一个 9233/9250 实例**，故两表都含它们。
//   ttclip 9231（五阶段独立于账号）暂随 A 机（基础段）；9280 central B 作者令不开、仅入 B 表 IDLE_KEEP 豁免。
export const MANAGED_A = [9223, 9224, 9225, 9226, 9228, 9229, 9230, 9231, 9232, 9233, 9234, 9236, 9237, 9238, 9239, 9250, 9286, 9292, 9293, 9294, 9295, 9296, 9297]; // A 机：基础段全 + 创量池A(9236-9239) + 创量池A6(9226，2026-10-27 作者令六档) + 创量池A7-12(9292-9297，2026-11-02 作者令「AB两侧再加6个口」十二档) + 一类A巨量(9286) + ttclip(9231) + 共享 sw/jz（9240 central 2026-10-22 作者令踢出——小说后台不需要登录，START 规格/profile 保留不删、不再受管）
export const MANAGED_B = [9263, 9264, 9265, 9268, 9269, 9270, 9272, 9274, 9276, 9277, 9278, 9279, 9287, 9288, 9290, 9291, 9233, 9250, 9280, 9332, 9333, 9334, 9335, 9336, 9337]; // B 机：+40 段全 + 创量池B(9276-9279) + 创量池B7-12(9332-9337=9292-9297+40，2026-11-02 十二档) + 一类B巨量(9287/9288=P4P5 第二 L2 口) + 一类B点众(9290/9291) + 共享 sw/jz + 9280(不开仅豁免)
// C 段受管口（2026-10-20 三账号，机器2 desktop-30evfln 专用）：9 平台口 + L4 创量池五档=常驻 13 口
//   ⚠️ 不并入 MANAGED_PORTS——机器1 网关（A/B）不得探/拉 C 口；机器2 网关经 GW_ACCOUNTS=C 过滤后取本表
//   2026-10-23 作者令「接 C 机九州」→ 追加 **9330**（=9250+80，九州 C，`startSpecFor` 已改 C 先于 B 才映射正确）
export const MANAGED_C = [9303, 9304, 9305, 9306, 9308, 9309, 9310, 9312, 9313, 9314, 9316, 9317, 9318, 9319, 9330, 9368, 9372, 9373, 9374, 9375]; // 2026-11-09 作者令「C侧L4十口并行」：L4 池扩 10 口（+9306=9226+80、9372-9375=9292-9295+80），与 machine.mjs BUILTIN_L4_PORTS.C 对齐；9368=鹏市新 NB 巨量口（2026-11-09 C·NB）
// D 段受管口（2026-10-23 第四账号，客户机机器4 哑代理机专用）：= C 段整体 +40（A+120）
//   9343(宜阅/Gaia) 9344(巨量) 9345(创量) 9348/9349(点众双槽) 9350(七猫) 9352(知乎) 9353(边锋) 9354(番茄)
//   9356-9359(L4 创量池五档) 9370(九州·有头)；ttclip/central 作者令不开（同 C 口径）
//   ⚠️ 同 MANAGED_C：不并入 MANAGED_PORTS——只经 GW_ACCOUNTS 含 D 的网关（=机器1 pkc 侧 A,D 混服）取本表
export const MANAGED_D = [9343, 9344, 9345, 9348, 9349, 9350, 9352, 9353, 9354, 9356, 9357, 9358, 9359, 9370];
// 平台→需保证在位的端口（网关派单前 ensure；L4 走池自理、jz 无浏览器）
export const PLATFORM_PORTS = {
  dz: [9228, 9229], qm: [9230], yiyue: [9223], gaia: [9223], zhangyue: [9223],
  zh: [9232], fq: [9234], ocean: [9224], cl: [9225], tt: [9231], jz: [9250], // central 已于 2026-10-22 作者令从本表踢出（小说后台不需要登录→preflight 不再 ensure 9240）；九州 2026-10-21 接入真跑手（open.duanju.com），L1 端口 9250（B=9290）
  sw: [9233], // 边锋 sweetystory（2026-10-19 接入；作者定名边锋）
  fh: [9298], // 网凤凰分销 cp.yc.ifeng.com（2026-11-12 接入；独立号 717 → SHARED_PORTS，B 不做 +40 探 9338）
};
// AB 共用端口白名单（2026-10-19 边锋）：该平台 A/B 走**同一登录账号 yifen6298、同一端口**，
//   差异只在 小程序/充值模板/回传模板/链接名前缀（sw-api.mjs 按 ACCOUNT 切换），故不做 B+40。
//   portsFor 对此表内平台**跳过偏移**，否则 B 会探到不存在的 9273。
//   ⚠️ 2026-10-20 三账号：共用语义**仅限 B**（同机才谈得上共用端口）——C 跑在机器2 必须独立 9313（.c-sweety-profile），
//     若 C 也用 yifen6298（待作者定）：边锋=IP 维度免登，机器2 空 profile 打开即进，天然隔离不冲突。
export const SHARED_PORTS = new Set(['sw', 'jz', 'fh']); // 九州 2026-10-21 作者令「AB九州为一个账号，拉一个实例即可」：A/B 共用 9250 同一登录账号，只差 小程序（悬镜看书/都视故事会）+创量模板（九州8910/九州666768）；凤凰 2026-11-12：原配置缺省口 9298，自建池使用独立验证会话
export const portsFor = (pKey, account, tier) => {
  // 2026-10-21 一类档：**巨量端口按 档位×账号**（一类 A=9286 / 一类 B=9287 / 二类 9224·9264）——
  //   其余平台一、二类**共用端口**（作者令「平台账号本身就没变动」），只有巨量换了账号新组织。
  //   tier 缺省按一类（与 normTier/书单缺省一致）。
  if (pKey === 'ocean' && account !== 'C' && account !== 'D') return [TIER_PORT[String(tier) === '2' ? '2' : '1'][account]];
  if (pKey === 'ocean' && account === 'D') return [9344];       // D 不分档，巨量=A+120 独立端口/凭据（config-ocean-d.json）
  // 2026-10-21 一类档：点众一类 B 是**新账号**（yfcm2588/yfcmcd2576，与二类 B 的 1347/1355 不同号）→ 独立端口
  //   9290(中短)/9291(超短)。一类 A 沿用二类 A（9228/9229）、二类 B 仍 A+40（9268/9269）、C 仍 A+80，全部不变；
  //   tier 缺省按一类（与 ocean 行、normTier、书单缺省一致）。
  if (pKey === 'dz' && account === 'B' && String(tier) !== '2') return [9290, 9291];
  return (PLATFORM_PORTS[pKey] || [])
    .map(p => (account === 'A' || (account === 'B' && SHARED_PORTS.has(pKey)) ? p : p + OFFSET[account]));
};
// 网关给 B/C 任务注入的 env（A 只注入 TIER；2026-10-21 起档位恒注入，跑手按档选库/模板/小程序/E 段）
// ── P4+P5（2026-10-31 作者令优化时间）：L2 分片口表 ──
//   一类 B=['9287','9288']（9288=L2 第二巨量口，profile 克隆 9287 免二次验证，同库同账号）；
//   其余账号/档位=portsFor 单口（零扰动）。verify 恒用首口（同库回查，口任意）。
export const l2OceanPorts = (account, tier) => {
  if (String(tier) === '1' && account === 'B') return ['9287', '9288'];
  return portsFor('ocean', account, tier);
};
export const accEnv = (account, tier) => {
  const t = String(tier) === '2' ? '2' : '1';
  const a = account === 'B' || account === 'C' || account === 'D' ? account : 'A';
  const env = { TIER: t };
  if (a === 'B') return { ...env, ACCOUNT: 'B', FQ_PORT: '9274', OCEAN_PORT: String(TIER_PORT[t].B), CL_PORT: '9265', QM_PORT: '9270', YY_PORT: '9263', GAIA_PORT: '9263' };
  if (a === 'C') return { ...env, ACCOUNT: 'C', FQ_PORT: '9314', OCEAN_PORT: '9304', CL_PORT: '9305', QM_PORT: '9310', YY_PORT: '9303', GAIA_PORT: '9303' };
  if (a === 'D') return { ...env, ACCOUNT: 'D', FQ_PORT: '9354', OCEAN_PORT: '9344', CL_PORT: '9345', QM_PORT: '9350', YY_PORT: '9343', GAIA_PORT: '9343' }; // 2026-10-23 第四账号（=C 段+40；不分档恒一类 TIER）
  return env; // A：不注入端口，ocean-add/ocean-verify 按 oceanPort() 自算（一类 9286 / 二类 9224），防漏传 tier 时误路由
};

// ── D 账号就绪总闸（2026-10-23 第四账号；与 C 的 HOLDER 启动闸同纪律：禁猜值）──────────
//   D 的账号级参数（主体名/E 段/小程序/商品库/创量模板主体）全待作者/客户资料回填。
//   回填齐 → 把下面 flag 改 true（同一次改码里逐项填值）；未齐 → 任何 D 分支命中本闸显式停问，
//   杜绝「参数空串静默拼出错命名码/错模板」——比逐跑手分散判更稳的单一真源。
//   ⚠️ 回填时逐项核对：HOLDER.D / EDAN_DEFAULT.D / GOODS_LIB.D / MINIAPP.D 全表 / TPL_SUBJECT·tplSubject(D) / 各平台跑手 D 参数表。
export const D_READY = false;

// D 未就绪守卫（各平台跑手入口调用一次）：ACCOUNT=D 且 D_READY=false → exit 4 停问。
//   目的：堵「直接 ACCOUNT=D node xxx.mjs 绕过网关 400 闸」的口子——否则跑手会静默用 A 参数跑 D 账号（错主体/错模板/错小程序）。
//   D_READY=true 后本守卫自动放行，无需逐跑手删。
export const assertDNotRunning = (who) => {
  if (isD() && !D_READY) {
    console.error(`[${who || 'runner'}] D 档参数未回填（account.mjs D_READY=false，主体名/E段/小程序/商品库/创量模板待作者资料）→ 停问作者，禁用 A 参数代跑`);
    process.exit(4);
  }
};
