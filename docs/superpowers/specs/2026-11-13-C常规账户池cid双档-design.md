# C 侧常规账户池 cid-1 / cid-2 双档（面板路）设计

- 日期：2026-11-13 ｜ 状态：**作者已放行（四问四答 + 三拍板，见 §1.2）** ｜ 关联：`docs/C账号-NB通道-设计.md` §11（NB 双池，本设计**不改它**）、`docs/superpowers/specs/2026-11-13-L1配置自服务-design.md`（同日另一窗口，已落码 `l1Deploy`）
- 范围：**只做 C 账号 · 常规链 · 面板路（jz1 → l4）**。NB 链、A/B、客户机、V3 网关批：零变化（边界见 §9）。

## 1. 背景与目标

### 1.1 现状

- **L4**：C 常规策略的媒体账户 = 创量模板 `常规-{plat}` **预绑的 50 个账户**（`cl-run4.mjs` 「selectAccountList 保留模板原值，不再选号」），无法更换。
- **L1**：C 常规充值/回传 = `l1-params.json` 各平台 `C[.slots].std`（= 王伟表「原面板」，逐平台实值：七猫/点众/知乎 `抖大39.9`+`卡50`、掌阅 `微高39.9`、边锋 `微大39.9`、番茄 `大额39.9`、九州 `王伟-抖大39.9`（回传=充值同模板）；回传除九州外均 `卡50`）；E 段 `EDAN_DEFAULT.C='抖大'` → 命名码 E 段 / 渠道名前缀 `抖大-王伟-<书名>`。
- **NB 已有双池先例**（2026-11-13 同日落地）：`cl-acc-rotate.mjs` 规则 6 + `l4.html` 手选条 + `panel.mjs` env `CL_ACC_SET`——**NB 是「一账户一策略」轮换台账**，本设计是「常规一条策略 50 个账户」的**换套**，语义不同、不共台账。

### 1.2 目标与作者拍板（2026-11-13 四问四答 + 三拍板，逐条为准）

| # | 问题 | 作者裁决 |
|---|---|---|
| 1 | L4 挑选粒度 | **L1 选好 cid，L4 自动获取 cid 面板**（L4 不手选、不可改） |
| 2 | cid-2 账户取用 | **只用前五十个**（池表序前 50；可跨策略重复，不建台账） |
| 3 | cid-2 L1 新配置范围 | **充值 + 回传 + E 段也改**（→ `抖超超小`，派生值同步变） |
| 4 | 链路范围 | **先只做面板路**（V3 网关批本期不支持） |
| 5 | 组织/商品库对齐 | **先零写入探针**（探完把结论写回本设计；不一致回来问作者） |
| 6 | 链名撞 C·NB | **链名加尾标 `-c2`**（E 段三处仍=抖超超小） |
| 7 | 策略名 | **加标**：`常规2<平台><书名全称>` |

补充硬口径（作者原话）：**「在常规建链接的时候必须得选择其中一个，不设置缺省」**、**「模版不变」**（创量模板一个字不改，账户靠运行时注入）。

## 2. 数据层

### 2.1 `l1-params.json`：七平台 C 加 `std2` 节点（= 王伟表「增加面板」）

`std` 原样不动；`std2` = `std` 全字段拷贝后**只换 callback/recharge**（`appType` 等随拷）。充值按标号 `1`/`2` 同值。

| 平台 | 槽 | 充值（名/id） | 回传（名/id） |
|---|---|---|---|
| 七猫 | — | 抖超超小 `31488` | ROI `25002` |
| 点众 | A=中短 | 抖超超小 `18584814` | ROI `451086` |
| 点众 | B=超短 | 抖超超小 `18584817` | ROI `451787` |
| 掌阅 | — | 抖超超小 `7b5b401f` | ROI `3929` |
| 知乎 | — | 抖超超小 `28794` | ROI `2104600096058954675` |
| 番茄 | — | 抖超超小 `1648638` | ROI `1881526948074504` |
| 边锋 | — | 抖超超小 `1146` | ROI `737` |
| 九州 | — | 王伟-抖超超小-**ROI（id 由 P0 探针 3 按名命中后落）** | **充值同模板**（九州既有口径） |

- 小程序 / 登录账号 / 价格（七猫价、番茄整本价、九州金额、掌阅按标号、边锋 unlockWord 350、知乎起始付费章）**全不变**；txt 所列账号密码与现档一致，实施时逐平台核对一次，不一致**停问**。
- **缺 `std2` 节点 = 显式硬停，禁静默回落**：`l1Chain` 的 cid-2 分支发现 `std2` 缺失 → **直接 `throw new Error('缺参数停问：C·cid-2 缺 <平台>/<槽> std2 节点——禁回落 std')`**（模块加载期抛 = 跑手非 0 退出，按铁规 1 呈报）。
  - ⚠️ **不能指望「既有缺参停问路径」**：`l1-params.mjs` 的 `strictMiss` 只在 `customerMode()`（客户机）触发；机器C 非客户机 → 返 null 会被各跑手的 `|| 硬编码缺省`（qm `卡50`/`抖大39.9`、zh `28416` 等）**静默兜走 = 错值建链且不报错**——正是「不设置缺省」要防的洞（评审发现）。
- ⚠️ `runner/l1-params.json` 已于 2026-11-13 退出四端同步（AGENTS.md 第 8 条「各机各改不推送」）→ 本改动**必须显式推到机器C**（`desktop-30evfln`，C 的 L1 只在该机跑），并回 Mac 真源留档；其它机不推（无 C 账号，不读 `std2`）。

### 2.2 新账户池 `runner/assets/c-std-accounts-2.json`

- 源：作者微信表 `巨量账户【鹏市新-超超小ROI1881655919720452】复制详情-160409(1).xlsx`。
- 形状：`[{name,id},…]`（与 `c-nb-rotate-accounts*.json` 同构），**全量 288 行**（源 291 数据行 → 剔 3 行：`ROI-7`、`ROI-204` 为 `id=0`「未知错误类型」+ 1 行无 ROI 编号的「复制失败」源行；ROI-1..ROI-300 共缺 12 个编号）。
- **已实落盘（T0 完成 2026-11-13）**：`runner/assets/c-std-accounts-2.json`，md5 `d28edac5a2ae5a5f2b6dee3a972dfe81`，288 条 id 全唯一、表序=ROI 编号升序。
- 取用：**恒取表序前 50**（`slice(0,50)`），断言 前50 id 唯一且无失败行。
- 生成脚本落 `runner/tmp/c-std-pool-build.py`（一次性，`runner/tmp` 不同步；**python3 内置 zipfile 解析 xlsx、零依赖**——node 侧无 zip 解析，原写 `.mjs` 作废；生成配方写死在本节与脚本头注，可复现）。
- **不建台账**（作者裁决 2：可重复）→ 不接 `cl-acc-rotate`，不新增 claim/refund/reset。
- `cid-1` **无池文件**：= 不注入，模板预绑 50 逐字节原样。

## 3. 取值链与接线点（核心规则：env `L1_ACC_SET` 单点消费）

**取值优先级**：`L1_ACC_SET=cid-2` 且 `ACCOUNT=C` 且 `L1_CHAIN≠nb` → 走 cid-2 档；否则**逐字节现行为**。

| # | 接线点 | 文件 | 改法 |
|---|---|---|---|
| 1 | 三参数取值 | `runner/l1-params.mjs` `l1Chain()` | 判据**字面写全**：`chain==='std' && acc==='C' && process.env.L1_CHAIN!=='nb' && env L1_ACC_SET==='cid-2'` → 取节点 `std2`（`L1_CHAIN!=='nb'` 必须进字面条件：`l1CallbackRaw` 的 nb 缺节点回退会以 `chain='std'` 形参回进 `l1Chain`，CLI 同设两 env 时否则会误取 `std2`）。**硬停下沉到值级**：无 `std2` 节点、或节点在但 `callback`/`recharge` 任一缺失/空 → 直接 `throw`（见 §2.1；只停在「无节点」会被跑手 `||` 缺省兜走）。`l1Callback/l1Recharge/l1Miniapp/l1AppType` 全经 `l1Chain` → 点众/七猫/掌阅/知乎/边锋/九州 **6 平台跑手零改动**（番茄另见 #1b，链名另见 #4） |
| 1b | **番茄 `_cInj` 遮蔽（评审发现，必改）** | `fq-api2.mjs` / `fq-api3.mjs` / `fq-create1.mjs` | 三文件 `_cInj` 段对 `acc()==='C' && L1_CHAIN!=='nb'` 恒把 `FQ_C.CB_NAME`（卡50）/`FQ_C.RC_NAME`（大额39.9）**注进 env**，而 `CB_NAME/RC_NAME` 读 env 优先于 `l1Callback/l1Recharge` → cid-2 下 `std2` 会被**静默遮蔽**（五值守卫因 env 已填照样过、不报错，链名/E 段却已是 cid-2 = 静默错配）。改法：`_cInj` 的 `FQ_CB_NAME`/`FQ_RC_NAME` 两键在 **cid-2 档改取 `l1Callback('番茄','C','std')`/`l1Recharge('番茄','C','std',2)`**（经 #1 自动走 `std2`），`cid-1` 档逐字节保持 `FQ_C.*` 原值。`FQ_TOTAL_PRICE`/`FQ_KW_PRICE` 不动（价格不属本次范围；`FQ_KW_PRICE` 只进五值守卫不进提交体，实际提交千字价=`KW_MULTI` 由 E 段派生=1）。⚠️ **只加 cid-2 分支**：`fq-api2.mjs` 的 `_cInj` 现无 api3/create1 的 nb 三元（11-11 改动未同步过去）——**禁顺手补齐**，那会动 NB 行为、违 §9 |
| 2 | E 段 | `runner/account.mjs` `edan()` | 在 `isC()` 分支**之前**加：`if (isC() && process.env.L1_ACC_SET==='cid-2') return EDAN_C_CID2（='抖超超小'，常量+注释）`。`L1_CHAIN==='nb'` 分支仍最前（NB 零变化）；deploy 层 `edan.C.default` 不盖本分支（cid-2 是池档定值） |
| 3 | 链名尾标 | `runner/account.mjs` `chanName()` + 新导出 `chanSfx()` | `chanSfx()`：`C && cid-2 && L1_CHAIN≠nb` → `'-c2'`，否则 `''`；`chanName = \`${chanPrefix(plat)}-${book}${chanSfx()}\``。覆盖 dz/qm/zh/sw/jz/gaia 六平台 |
| 4 | 番茄链名（inline，不走 chanName） | `fq-api2.mjs` / `fq-api3.mjs` / `fq-create1.mjs` | `LINK_NAME_RAW` 缺省值尾拼 `chanSfx()`（三文件**仅 cid-2 分支写法对齐**，见 #1b 的禁补注） |
| 5 | handoff 分键（防同书跨池回放错契约） | `fq-api2/api3/create1`、`dz-run1`、`qm-run1`+`qm-link`、`zh-api` | cid-2 时 handoff 文件名加 `-c2` 段：后缀式（dz/qm/zh）= `<…>-nb-c2`/`<…>-c2`；番茄前缀式 = `fq-handoff-<acc>[-nb-]c2-<书>.json`。**动机**：番茄 12h 窗按 handoff mtime 回放，同书 12h 内先 cid-1 后 cid-2 会把 cid-1 契约错回放给 cid-2 |

**E 段派生值自动跟随（零额外改动）**：命名码 E 段、渠道名前缀、点众看点 `CHARGE_KANDIAN['抖超超小']='100'`、番茄多章千字价 `KW_MULTI='1'`。

## 4. L1 面板路（必选、无缺省）

1. **`jz1.html`**：链默认旁新增「**常规·账户池**」单选（仅 `acc()==='C'` 渲染）：
   - `cid-1（原配置 · E抖大 · 模板50）` / `cid-2（新配置 · E抖超超小 · ROI前50）`；
   - **不预选**（无缺省）；
   - **显隐（2026-11-14 作者令「选了 NB 就不再显示常规的 cid 选项」）**：显示 = `acc()==='C' 且（有待发的常规行 或 还没行且默认链=常规）`；切到 NB 即**隐藏并清空勾选**（藏起来的池不许残留成隐性缺省）。**行级链优先于默认链**（每行自选链）——存在显式常规行时即便默认链=NB 也照常显示，否则混排行的池会被误藏。钩子挂 `refresh()` + `refreshState()` + 行级 `change`（行增删/切链/切账号全覆盖）；账号单选是**程序动态重渲、不派发 change** → 显隐同步必须挂进 `renderAccRadios()`（2026-11-13「点 NB 才出现」根因，`docs/EXPERIENCE.md` 同日两条）；
   - 本次生成含 C·常规行而未选 → 点「生成参数」即拦，提示语同 NB 缺选拦法（一次说全，不挤牙膏）；
   - 链默认预览文案按所选 cid 切换（cid-2 → `抖超超小-王伟-<书名>-c2 · 充值=抖超超小 · 回传=ROI`）；
   - NB 行不受该选择影响（生成时不给 NB 行带 `L1_ACC_SET`）。
2. **`panel.mjs runL1`**：`acc==='C' && chain==='std'` 时——**注入前白名单校验**：无 `accSet` **或值 ∉ {`cid-1`,`cid-2`}** → 一律拒 `acc-set-required`（note 写明「C·常规必须先选账户池 cid-1/cid-2」，与 §7「非法值停问」闭合）；合法 → 注入 env `L1_ACC_SET`。NB 分支（`L1_CHAIN=nb`）零变化。
   - ⚠️ **env 注入必须覆盖两处 spawn（评审发现）**：`runL1` 除主跑手 spawn 外，**七猫还有后续 `qm-link.mjs` 补跑 spawn**（panel.mjs 约 L533-538，**独立的第二处 env spread**）——该处同样要带 `L1_ACC_SET`，否则 `qm-link` 按 cid-1 的 handoff 读 promoteUrl，把 cid-1 的推广链接塞进 cid-2 契约（§3.5 的分键保护在这一环失效）。
3. **出参四键契约零改动**（命名码/推广链接/启动页面/启动参数照旧；E 段与尾标自然体现在命名码与链名里）。
4. **送L4 载荷**：jz1 打包行时追加行级 `accSet`（`四键+平台+链+accSet`），随 `localStorage['l4-inbox']` 进 L4 页。

## 5. L4 面板路（自动匹配 + 注入前 50）

1. **`l4.html`**：读入货行级 `accSet` → 行上渲染**只读徽标** `cid-1`/`cid-2`（=「自动获取」，无手选控件）；生成请求 **每行带 `accSet`**。
   - ⚠️ **取值只认行级 `accSet`、禁用 NB 手选条的 `accSetSel`（评审定稿）**：`POST /api/l4` 是**一请求一行**、请求体共用一个 `accSet` 字段（现由 NB 批级 `accSetSel` 填充）。C·常规行必须把**该行 inbox 载荷里的 `accSet`** 填进请求体；若误用 `accSetSel`，一条没在 jz1 选过池的常规行会**静默继承 NB 条当前所选池** = 正是早拒要防的错池分配。NB 行照旧用 `accSetSel`，两来源互不串。
   - NB 手选条 `accSetBar` 语义不动（手动、一批一个、跑完清空）；常规无台账 → 「重置cid-1/2」按钮仍只属 NB。
   - **显隐（2026-11-14 作者令「L4 本身全是常规就不显示 cid 选项」）**：`accSetBar` 是 **NB 专用手选条**——常规的池由 L1 行级 `accSet` 自动带入、行上只读徽标 `池cid-N` 可见，**不需要手选** → 显示 = `acc()==='C' 且（有待发 NB 行 或 还没行且默认链=NB）`；全常规行 / 无行且默认常规 = 藏，**隐藏即清空 `accSetSel`**（不残留隐性缺省，与「每次生成必须手动选」纪律一致）。钩子挂 `renderQueue()` + 行级 `change`（行增删/改链全覆盖）。
2. **`panel.mjs l4Run`**：`acc==='C' && chain==='std'` 行——请求体 `accSet` 缺失或非法 → `acc-set-required` 早拒（不碰端口/组合账/台账）；合法 → env `CL_ACC_SET`（现仅 nb 注入，扩为 nb ∪ std）。
   - **`CL_EBPID` 注入（方案 A 收窄版，2026-11-13 拍板）**：`acc==='C' && chain==='std' && accSet==='cid-2'` → env **`CL_EBPID = machine.mjs C 资产 `std2EbpId`（`1869031332568073`）**，覆盖 `resolveAsset` 拷来的 `ebpid`；`cid-1` **不注入**（现值零变化）；`CL_LIB_ID`（博建 `1288498409686803`）**不动**；**无 L2 段**（C 常规不入库，见 §6 拍板 2）。
3. **`cl-run4.mjs` 新分支 `STD_ROTATE`**：判据 `acc()==='C' && VARIANT==='常规' && CL_ACC_SET==='cid-2' && CL_ACC_ROTATE!=='0'`：
   - **取行**：`Media/Account/getList`（与 NB 同数据源）分页拉全 → 按池前 50 id **按表序**取行；命中 ≠50 → 停问列缺失 id（禁猜、禁拼行、禁回落模板账户）；
   - **注入**：`cfg.selectAccountList = rows50`（随后 `accIds` 同步），位置沿 NB ROTATE 先例（商品确认后、抖音号/路径参数填入前）；
   - **回查硬校验**：保存后 `strategyDetail.configAreaData.selectAccountList` 的 id 集合与数量 == 池前 50 → 不符 `exit 4` 停问（沿 NB 「回查 ok」段扩展为集合比对，后端重排不算错）；
   - **UI 保底路拦死**（沿 NB：`轮换档不支持 UI 保底路` → exit 2）；
   - `cid-1` 或无 env → **不进分支**，模板 50 原样（=现行为；V3 批靠这条保持可用，见 §9）；
   - 日志沿 `[账户轮换]` 风格改打 `[常规换套] cid-2 前50 注入` + `[rotacc]` 行（**panel.mjs 现按单值解析 `[rotacc]` 行** → cid-2 档该行值为 `前50（50个）` 或面板侧按逗号截断显示，`l4.html`「媒体账户」列同步显示——两处显示层小改，已列入 §11.1）。
4. **策略名**：`cl-run4` 组 `BASE_NAME` 时，`STD_ROTATE` 档把变体名键写成 `常规2` → `clStrategyName` 产出 **`常规2<平台><书名全称>`**（`nc.mjs` 零改动：`variantKey` 原样透传 + `sanitizeName` 已覆盖）；`cid-1` 恒 `常规…`。
   - 收益：同书 cid-1/cid-2 并存不再撞 dupGate 12h 窗 `exit 9`；后台按「常规」前缀筛仍命中（`常规2…` 以「常规」开头）。

## 6. P0 零写入探针（实施第一步；探不过不进开发）

全部零写入（只读接口），在**机器C**上跑（Mac 禁执行）：

| # | 探什么 | 判据 / 分支 |
|---|---|---|
| 1 | **ROI 前50 组织归属 + 创量可见性**：`Media/Account/getList` 按 id 逐个/分页命中 | 50/50 命中且与现 C 常规模板 50 **同组织** → 按本设计原样实施；**不同组织（疑鹏市新）** → **停问作者**：商品库（博建 `1288498409686803`）可见性、`CL_EBPID` 是否随切、创量口 9305 权限三项重新拍板后才动码 |
| 2 | `getIesAccountSearch(advertiser_ids=前50)` | 目标抖音号（C 常规组合轴 18 号）是否齐 → 不齐=停问（策略存了也投不出去） |
| 3 | 九州 `JZ_LIST_TPL=1` 按名 `王伟-抖超超小-ROI` | 命中 id → 落 `std2.九州.recharge/callback`；未命中 → 停问作者给 id |
| 4 | 各平台 `std2` 充值/回传 id 复核 | 沿既有「按 id 命中 + 名称复核」纪律；名不符 → 停问 |

探针脚本落 `runner/tmp/`（不同步），结论**回写本设计 §6**（状态行标注「已探·结论=…」）。

> **✅ 已探 + 已拍板（2026-11-13 · 机器C · 9305/9368/9304 · 报告 `runner/tmp/c-std-acc-report.json`）→ 结论=组织标签不同族、但同 EBP 主体可用；方案 A（收窄版）拍板；全程零写入、未动业务码**
> - ① ROI 前50 创量可见 **50/50 PASS**；③ 抖音号 `getIesAccountSearch` **18/18 PASS**（`DOUYIN_C18` 全齐）；④ 九州模板 **`6983 王伟-抖超超小-ROI`（put_channel=douyin）命中**，NB `6842 王伟-抖超超小-全回传` 与已知档交叉验证吻合。
> - ② 组织标签不一致：ROI 前50 `company`=**武汉市江汉区鹏市新网络工作室**；现 C 常规策略 50=**武汉市江汉区博建网络工作室** → 经下方库归属查证后判**可用**。
> - 追加只读查证（`c-std-lib-probe.mjs`）：**博建短剧/漫剧库 `1288498409686803` 归属 = 武汉一阅奕趣 ebpid `1869031332568073`**（鹏市新名下 10 库之一，118 行/可投放 118，**与 NB 同主体、也与 ROI 账户同族**）；炫洋茂 `1879126774472089` 名下 7 库全小说库、无博建库；9304 以鹏市新 ebpid 查=**0 行**（单组织）；创量 9305 可读博建库 ✓。
> - **作者三答拍板（2026-11-13）**：
>   1. **cid-2 = 方案 A（收窄版）**：库**不变**（博建 `1288498409686803`）+ **`CL_EBPID` 切 `1869031332568073`**（库归属主体，L4 商品同步步 `createBatchSyncDpaProductTask` 用）+ 其余不动。
>   2. **事实订正（作者反问「常规为什么要入库？」）**：**面板路 C 常规不入库**——jz1 前置入库段仅 `acc=C && chain=nb`（`docs/C账号-NB通道-设计.md` §3.2「C 常规行路径零变化」），常规商品行=博建库**已有目录行**，L4 按名/ID 取行 + 抖音号组合，**无 L2 段** → 原 A 案「L2 入库口切 9368」**撤回作废**。
>   3. **余下六平台 std2 值** = 按王伟表直接落 + `--selftest` 断言；平台侧名/id 复核交 **T10 各平台 DRY 冒烟**（跑手本体既有「按 id 命中+名复核」闸）；九州 `6983` 已探到。
> - **cid-1 侧降级报备（本期零改动）**：既然无常规 L2 路径 → `machine.mjs` C `ebpid=1879126774472089`（与库归属不符）只在「网页版 L4 缺 ebpid 兜底」时被读到，不属本设计范围。
> - **接线落点（新增，随方案 A）**：`runner/machine.mjs` C 资产加 **`std2EbpId: '1869031332568073'`**（值真源，与 `nbEbpId` 同值不同语义）→ `panel l4Run` 在 **C·cid-2** 时注入 env **`CL_EBPID=<std2EbpId>`** 覆盖 `resolveAsset` 拷来的 `ebpid`；`CL_LIB_ID` 不动；`cl-run4` 零额外改动（本就用 env 的 `CL_EBPID`）。

## 7. 错误处理与停问口径

- 任一环缺值/非法：**停问，禁猜、禁回落**——`L1_ACC_SET` 非法值、`std2` 缺节点、池文件缺失/前50 不足50、取行命中≠50、回查集合不符、探针组织不一致。
- 铁规 1 不变：跑手非 0 退出 = 原文呈报等指令，禁重跑禁换路。
- 面板三处 `acc-set-required` 拦截均为**早拒**（不碰端口、不碰组合账、不落台账）。
- 前端错误码白名单**只在 `l4.html` 有**（`['…','acc-set-required'].includes(j.error)` 已在列 → 无需扩，实施时复核一次）；**`jz1.html` 无该白名单**（只有 `run-disabled`/`confirm-required` + 行错误列表）→ 以 jz1 本地缺选拦为主，服务端 `acc-set-required` 回执须在 jz1 **消息区/行错误里原文展示 note**（实施时把该码加进 jz1 可识别错误或直接回显 `note`），不得静默吞。

## 8. 测试与验收

1. `node --check` 全部改动 `.mjs`（四端；机器侧 `~/.local/node25/bin/node`）。
2. `node runner/l1-params.mjs --selftest` 扩断言：七平台 `std2` 充值/回传 id 逐个 == §2.1 表值；`L1_ACC_SET=cid-2` 取 `std2`、缺 env 取 `std`（现值逐字节一致=零变化证明）；点众双槽分列。
3. `chanSfx()`/策略名纯函数自检（沿 `runner/tmp/*-selftest.mjs` 范式）：`cid-2→'-c2'`、`cid-1/nb/A/B/客户机→''`；`clStrategyName('regular',…,'常规2')→常规2<平台><书名>`。
4. **L1 零写入冒烟**（只走跑手本体）：七平台各 1 本 `*_NO_SUBMIT`/DRY 档，核 payload 的 充值 id / 回传 id / 链名尾标 `-c2` / 命名码 E 段 `抖超超小` / 看点 100 / 番茄千字价 1；再跑 1 本 `cid-1` 核**逐字节等于现值**。
5. **L4 零写入预演**（`CL_NO_SAVE`）：cid-1 → `selectAccountList`=模板50 原样、策略名 `常规…`；cid-2 → 注入前50、策略名 `常规2…`、回查段集合比对通过。
6. **面板手测**：jz1 缺选拦截、选后载荷带 `accSet`、l4 徽标只读、l4 缺 `accSet` 拦、NB 手选条与常规互不干扰。
7. 同步与文档：见 §11。

## 9. 边界与零变化清单

- **`cl-run4` 缺 `CL_ACC_SET` 不 stop**：**V3 网关批已作废（`RULES.md` §1，2026-11-05 网关停用），本设计不为它保留任何行为、也不改任何网关文件**。缺 env 不 stop 的真实理由 = **单本 CLI 手跑/存量路径零扰动**（`RULES.md` §2 服务菜单的单本直跑不经面板，无处可选池）→ 缺省落 `cid-1` 等价的现行为（模板50+原配置）。
  - 「不设置缺省」（作者原话）由**面板路三处硬拦**兑现：jz1 生成参数 / `panel runL1` / `panel l4Run`。
  - **边界（明确告知作者）**：CLI 单本手跑（排障用）不带 env = 走 cid-1 现行为；若要求 CLI 也必选，另令再加闸。将来要给批量路加池 = 书单行加标签 → stage4-input → `CL_ACC_SET`，**本期不做不写半截**。
- **NB 零变化**：`cl-acc-rotate` 双池台账、`l4.html` 手选条、`CL_ACC_SET` nb 注入、NB 策略名/链名/E 段。
- **A/B/客户机零变化**：所有新分支首判 `acc()==='C'`；客户机 `customerMode` 不读本档。
- **创量模板零改动**（作者原话「模版不变」）；L4 商品/抖音号选择逻辑、组合账、防重窗时长（常规 12h）不动。
- 常规**不新增账户台账**；「重置cid-1/重置cid-2」按钮语义仍属 NB。
- 出参四键契约、`gateway.mjs`/`batch-runner.mjs`/`nc.mjs` 拆链与防重逻辑：**不动**（红线）。

## 10. 风险登记

| 风险 | 等级 | 缓解 |
|---|---|---|
| ROI 前50 与现 C 常规**不同组织** → 商品库/EBP/抖音号对不上 | **高** | P0 探针 1/2 先行；不一致即停问重新拍板，禁带病实施 |
| 同书 cid-1 与 cid-2 12h 内都跑 → handoff 错回放 | 中 | §3.5 handoff 加 `-c2` 分键 |
| 链名与 C·NB 同名互吞 | 已解 | 尾标 `-c2`（作者裁决 6） |
| 策略名撞 dupGate `exit 9` | 已解 | `常规2…` 加标（作者裁决 7） |
| 并行窗口覆盖（`l1-params.json`/`panel.mjs`/`jz1.html`/`l4.html` 今日均可能被他窗改） | 中 | 红线 9：改前重读、锚点断言唯一、改后复核；**基线 md5 见 §11.3** |
| `l1-params.json` 已退出四端同步 → 只改 Mac 不落机器C = C 机读不到 `std2` | 中 | §2.1 显式推机器C + 回读核对 |

## 11. 影响面、同步与回滚

### 11.1 改动文件清单

| 文件 | 改动 |
|---|---|
| `runner/l1-params.json` | 七平台 C 加 `std2`（点众两槽）——**推机器C + 回 Mac 留档，不走 sync-manifest** |
| `runner/l1-params.mjs` | `l1Chain` cid-2 分支 + `--selftest` 扩断言 |
| `runner/account.mjs` | `EDAN_C_CID2` 常量 + `edan()` cid-2 分支 + `chanSfx()` + `chanName()` 尾拼 |
| `runner/fq-api2.mjs` / `fq-api3.mjs` / `fq-create1.mjs` | ①`_cInj` 的 `FQ_CB_NAME`/`FQ_RC_NAME` cid-2 感知（§3 #1b，**必改否则静默错配**；**只加 cid-2 分支、禁补 nb 三元**）②链名尾拼 `chanSfx()` ③handoff `-c2` 分键（三文件仅 cid-2 分支写法对齐） |
| `runner/dz-run1.mjs` / `qm-run1.mjs` / `qm-link.mjs` / `zh-api.mjs` | handoff `-c2` 分键 |
| `runner/machine.mjs` | C 资产加 `std2EbpId: '1869031332568073'`（方案 A；与 `nbEbpId` 同值不同语义，注释写清「cid-2 常规用」）——**panel 组装 env 从此处取值** |
| `runner/panel/panel.mjs` | `runL1` 拦截+透传 `L1_ACC_SET`（**含 `qm-link` 补跑的第二处 env spread**）；`l4Run` 行级 `accSet` 校验+env + **C·cid-2 注入 `CL_EBPID=std2EbpId`**；`[rotacc]` 单值解析兼容 cid-2「前50」显示 |
| `runner/panel/jz1.html` | 账户池单选 UI + 缺选拦 + 载荷带 `accSet` + 前缀预览 |
| `runner/panel/l4.html` | 行级 `accSet` 只读徽标 + 请求体逐行带值（**禁用 `accSetSel` 填常规行**）+ 「媒体账户」列 cid-2 显示 |
| `runner/cl-run4.mjs` | `STD_ROTATE` 注入前50 + 回查集合比对 + UI 保底拦 + 策略名 `常规2` |
| `runner/assets/c-std-accounts-2.json` | 新池 288 行（**在同步清单内，四端推**） |
| `runner/tmp/c-std-pool-build.py`、`runner/tmp/c-std-acc-probe.mjs`、`runner/tmp/c-std-pool-selftest.mjs` | 一次性生成/探针/自检（`tmp` 不同步） |
| `docs/网页端-jz1-L4-架构与技术栈.md`、`docs/C账号-NB通道-设计.md`（补一行指针）、`docs/KEYWORDS.md`（录入口） | 文档对齐 |

### 11.2 验收口径

- `node --check` 全绿；`--selftest` 全绿；§8.4/8.5 冒烟两档（cid-2 新值生效 / cid-1 逐字节零变化）全绿；面板三处拦截手测过。
- 四端 `bash runner/sync-manifest.sh` → **不一致 0 条**（`l1-params.json` 已排除，不计；`runner/tmp/`、台账不推）；汇报句照 `three-device-sync` skill。
- 探针结论回写 §6；若触发 §6 分支 → 先回作者拍板。

### 11.3 改前基线 md5（红线 9 漂移检测用；改前须复核）

```
l1-params.json  198b31fde7d123f470e22159d7c10593
panel.mjs       9db25020e3088dc7aad324aa217a5203   ← 2026-11-13 评审时复核：已被并行窗口改动（原 fbd727cb…，实锤红线9，实施前须再复核）
jz1.html        96617a88579d2be0850e154be0c8f8a9
l4.html         d72bc4970279c63315857aad51cec67c
cl-run4.mjs     ad65d43cd635aa509b0b02d58f15b759
account.mjs     c60a53eb3b909e2c5b159ec56d48b7ed
l1-params.mjs   db1271313d8c6b84d86cb5290a514428
nc.mjs          4491f4d44ab92c9f1cd3770deaca636b
```

### 11.4 回滚

单向可回：删 `l1-params.json` 的 `std2` 节点 + 撤 §3 表中 5 处接线条件 + 删 `STD_ROTATE` 分支 + 删池文件 → 逐字节回到现行为（`cid-1` 路全程零变化即证明）。
