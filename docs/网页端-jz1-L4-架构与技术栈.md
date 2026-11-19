# 网页端 jz1 / L4 · 项目架构与技术栈

> 范围：`runner/panel/jz1.html`（一阶段出参 L1）+ `runner/panel/l4.html`（L4 出策略）+ 后端 `runner/panel/panel.mjs` 及其支撑模块。
> 现行唯一基线见 `RULES.md`（2026-11-05 作者令）；本文只描述网页端本身的架构与技术栈，不复述业务规则。
> 更新时间：2026-11-07。

---

## 1. 定位

| 页面 | 文件 | 功能 |
|---|---|---|
| **一阶段出参（jz1）** | `runner/panel/jz1.html` | 填书名 → 真建推广链接（六平台：九州/点众/七猫/知乎/番茄/边锋）→ 出「四键」契约（命名码 / 推广链接 / 启动页面 / 启动参数），可整仓送 L4 |
| **L4 出策略** | `runner/panel/l4.html` | 一阶段四键入参 → 「商品 × 抖音号」组合分配 → 跑 `cl-run4.mjs`（智擎常规）/`cl-std-nb.mjs`（旧版 NB）真存创量策略 |

两页均为**零依赖单文件 HTML**（AXON/兰宇科技视觉风格，2026-11-06 重构），由 `panel.mjs` 同源静态服务 + 提供 JSON API。

---

## 2. 总体架构

```
┌─ 浏览器（执行机桌面有头 Chrome 窗口）─────────────────────────────┐
│  jz1.html（19223/jz1.html，窗口口 19224）                          │
│  l4.html （19223/l4.html，窗口口 19227）                           │
│  ctrl.html（总控页，轮询 /api/pages 窗口灯）                        │
└──────────────┬──────────────────────────────────────────────────┘
               │ fetch JSON（同源 127.0.0.1:19223）
┌──────────────▼──────────────────────────────────────────────────┐
│  panel.mjs —— Node ≥22 原生 http，零 npm 依赖                     │
│  · 静态服务（MIME 表）+ JSON API                                   │
│  · 双闸：L1_PROBE_ALLOW=1（执行机才放行）+ confirmReal（写操作确认）│
│  · spawn 跑手子进程（参数数组，无 shell 拼接）                      │
│  · combo.mjs 组合分配（L4）｜nc.mjs 命名码校验                      │
└──────────────┬──────────────────────────────────────────────────┘
               │ spawn node runner/<跑手>.mjs（env 注 ACCOUNT/L1_CHAIN/CL_*）
┌──────────────▼──────────────────────────────────────────────────┐
│  跑手层：jz-api / dz-run1 / qm-run1(+qm-link) / zh-api /          │
│          fq-api3 / sw-api（L1）；cl-run4 / cl-std-nb（L4）        │
│  → CDP 连本地 Chrome（ensure-port 保活 92xx 口）或纯 API 直调平台    │
└───────────────────────────────────────────────────────────────────┘
```

- **数据流向**：jz1 建链出四键 → 「送 L4」写 `localStorage['l4-inbox']` → l4 页 `pullInbox()` 读完即删 → 组合分配 → 存策略回填策略名/策略 id 到仓库表。
- **分机口径**：账号 A=电脑D 机 panel、B=机器1 WSL panel（`L4_ACCS` 按机锁账号，跨机请求 400 `account-not-served`）；Mac 只当代码真源，禁执行跑手、禁拉 Chrome。

---

## 3. 目录结构

```
runner/panel/
├── panel.mjs          # 后端：零依赖本地服务（Node ≥22），端口 19223
├── jz1.html           # 一阶段出参页（单文件，~1520 行）
├── l4.html            # L4 出策略页（单文件，~1520 行）
├── ctrl.html          # 总控页（跨机调用，轮询窗口灯）
├── home.html          # 首页导航
├── l1params.html      # L1 参数表页（三参数+投放参数自服务口，2026-11-13 改版；jz1 顶栏「⚙ L1 配置」直达）
├── first~sixth.html   # 各阶段旧工作台页（历史保留）
├── platforms.js       # /api/run 白名单脚本表（旧工作台用）
├── assets/            # three.min.js（0.150.1 本地兜底）+ 图片
├── legacy/            # jz1/l4 视觉改版前快照（bak/cinnabar/axon，20261106）
└── web/               # ⛔ React 重写工程，2026-11-06 停用留档（见 §9）
```

支撑模块（`runner/`）：

| 模块 | 职责 |
|---|---|
| `combo.mjs` | L4「商品 × 抖音号」排列组合分配器：alloc（分配即扣）/ commit / release，账本 `cl-combo-manju-{a,b}.json`，商品表 `assets/manju-lib-*.tsv`，号轴 `DOUYIN_A`/`DOUYIN_B19`（19 号，快轴=抖音号） |
| `nc.mjs` | 命名码纯函数：`ncBook`（B 段 8 字截断）、`clStrategyName`（策略名回显） |
| `account.mjs` | 账号/端口/profile 真源（`portsFor`、`DOUYIN_*`、`MANJU_EXCLUDED_*`） |
| `ensure-port.mjs` | Chrome 端口探活/拉起/关闭（含 `closePort`、`ENSURE_FORM` 有头/无头） |
| `chrome-ctl.mjs` | Chrome 进程拉起（`launchChrome`、`profilePath`），窗口 API 唯一入口 |
| `cl-run4.mjs` / `cl-std-nb.mjs` | L4 跑手（智擎常规 / 旧版 NB），认 `CL_PORT`/`CL_PRODUCT_ID`/`CL_DOUYIN`/`CL_ZERO_RW` 等 env |

---

## 4. 后端 `panel.mjs`

**技术栈**：Node ≥ 22 原生 `node:http` / `child_process.spawn` / `fs`，**零 npm 依赖**；ESM（`.mjs`）。

**运行**：`node runner/panel/panel.mjs [端口=19223]`；缺省只绑 `127.0.0.1`，执行机常驻段 `PANEL_BIND=0.0.0.0` 开 Tailscale 网内访问。

**安全设计**：
- `/api/run` 仅接受 `platforms.js` 白名单脚本；spawn 参数数组执行（无 shell 拼接）；参数长度/控制字符校验。
- **写操作双闸**：① 进程须 `L1_PROBE_ALLOW=1`（Mac 禁执行跑手红线）→ 否则 `run-disabled`；② 请求须 `confirmReal=true` → 否则 `confirm-required`，绝不静默真写；dry 预演免 confirm。
- CORS 只回放同端口源与 `file://`（总控页跨机用），其余源不给头。
- **按机锁账号**：`L4_ACCS`（env 最高 > hostname 自动判：`LAPTOP-3OGTP57B`→B，缺省 A），请求 acc ∉ 清单 → 400 `account-not-served`。
- 非 0 退出只回原文（exit + stderr 尾），**不重试不换路**（铁规 1）。

**API 一览**：

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/jz1`（别名 `/api/l1out`） | POST | 一阶段出参。`{books[], platform:'jz|dz|qm|zh|fq|sw', acc:'A|B', chain:'std|nb', confirmReal}` → ensure-port 保活 → spawn 跑手（`ACCOUNT` 透传，nb 加 `L1_CHAIN=nb`）→ 契约解析 → `results[]`。书名校验：≤100 字、≤20 本。**一本失败即停后续本** |
| `/api/l4` | POST | L4 存策略。`{row:{book,page,params,platform,chain,nc}, acc, confirmReal, dry}` → `l4Validate` → combo.alloc → spawn 跑手 → commit/release。返回 `template/strategyName/strategyId/combo/ledger/timing` |
| `/api/l4/state?acc=` | GET | `combo.stats()` 只读余量（可用商品/号轴/容量/已分配/余量/next） |
| `/api/l1params` | GET | L1 参数表（小程序名等，jz1 仓库列用）；2026-11-13 起附 `machine`（本机名）/`accs`（本机服务集，矩阵按它渲染）/`effective`（投放参数当前生效值，仅作者机；客户机不附）；**客户机另附 `ap`**（account.json 7 组顶层键=主体名/E段，2026-11-13 客户配置自服务） |
| `/api/l1params` | POST | **按模式分流**：作者机写本机 `l1-params.json`（原子写；deploy 段域校验= `l1-params.mjs DEPLOY_SCHEMA` 同源；**各机各改·不跨机同步**）；**客户机（customerMode）写 `account.json`**（`l1ApWrite` 五步：校验〔platforms 结构+ap→deploy 形状复用同一校验+AP_KEYS 齐套+服务集必填〕→ 读盘合并只碰 `l1.platforms`+7 组键 → 自动备份 `account.json.bak-<ts>` → 原子写 0600+`apReload` → 留痕 `runner/tmp/ap-edit.log`；MINIAPP 注入补显剥离防陈旧拷贝）；机器标客户但未建档仍拒 |
| `/api/page` / `/api/pages` | POST / GET | 工作网页窗口开关与窗口灯（jz1/l4/nbwatch，按 profile 找 Chrome 主进程，禁走端口） |
| `/api/port/*` | — | 端口拉起（headed/headless/down），`portOpBusy`/`l4Busy` 互斥 |
| `/api/run` | POST | 旧工作台跑手派发（NDJSON 流式回执，白名单制） |
| `/api/ping` | GET | 探活 |

**关键内部逻辑**：
- `L1_PLATS` 平台规格表：jz→`jz-api.mjs`、dz→`dz-run1.mjs`、qm→`qm-run1.mjs`(+`qm-link.mjs` 补推广链接)、zh→`zh-api.mjs`、fq→`fq-api3.mjs`（2026-11-10 切档·真纯 fetch 零口并行，逃生位 `FQ_RUNNER=fq-create1` 回落 DOM 档＋`pkey:'fq'`）、sw→`sw-api.mjs`，各带 timeout 与 env 注入。
- `pickContract`：括号配对提取 stdout 顶层 JSON 段（兼容单行 JSON / pretty 单段 / 点众双槽多段 / 日志混排）。
- `injectSplit`：契约缺「启动页面/启动参数」时按推广链接首个 `?` 补拆。
- 端口探活提速（2026-11-05）：进程内 `GET /json/version` 2.5s 探活，全 UP 跳过 ensure-port 子进程。
- L4 组合记账语义：exit 0/7 → commit ok；exit 2/3/4/5/9（保存前确定性失败）→ release 退回格子；其余/超时 → commit fail 作废（宁可浪费不复用）。并发数单源=`panel.mjs L4_MAX`（缺省 2；**机器C 2026-11-09 作者令「C侧L4十口并行」起 `L4_MAX=5` 灰度**，由 `/api/l4/state` `maxConc` 下发 l4.html `CONC`，禁两处各写死）；口池 A 9225+9236-9239 / B 9265+9276-9279 / **C 10 口 9305+9316-9319+9306+9372-9375**（A+80；空闲 2 分钟自动关），单本超时 10 分钟。
- L0 分段打点：跑手 stdout `[timing]` 行 → `runner/tmp/l4-timing.jsonl`。

---

## 5. 前端技术栈（jz1.html / l4.html 共用）

**核心：纯原生 JS + 单文件 HTML，零框架、零构建、零 npm**。

| 层 | 技术 |
|---|---|
| 结构 | 单文件 HTML（内联 `<style>` + `<script>`），中文注释，各约 1520 行 |
| 样式 | 手写 CSS 变量体系（`/*ZAPLINE-CSS-START*/…END` 整段可替换主题块）：黑底 + 紫罗兰 `--violet:#9312ff` 主色系、绿/红/琥珀状态色；三套字体 Inter / Space Grotesk / SF Mono（系统栈，无 webfont 下载） |
| 视觉 | `.sky` 星空层（CSS radial-gradient 星点）+ 巨行星紫弧 `.rim` + 远程 mp4 `.rimvid`（mix-blend-mode: screen）；**three.js（本地 `assets/three.min.js` 0.150.1，CDN 兜底）自研 GPU 流体背景**：256 sim / 512 dye ping-pong 流体 + curl-noise 粒子 + matcap 精灵 + 鼠标交互，约 780 行，附只读诊断句柄 `window.__*`（验收探针用） |
| 交互 | 原生 DOM + `const $ = s => document.querySelector(s)`；`fetch` 直调 API（无统一封装）；**无轮询**（加载取一次 + 事件驱动；窗口灯轮询在 ctrl.html） |
| 状态 | 全局状态量：`running`、`qrows[]`（待发行）、`storeRecs[]`（仓库行）、`abort`、`cursor`（l4 并发游标）、`L4_ACCS`/`L1P`（异步校准）；无状态机库 |
| 品牌 | 兰宇科技闪电 logo + hero 文案；nav 链接互通（l4 有「← 一阶段」） |

**两页差异速览**：

| | jz1.html | l4.html |
|---|---|---|
| 执行模型 | 串行逐本 POST `/api/jz1` | `CONC=2` 并行 POST `/api/l4`（worker 抢共享 cursor） |
| 待发表格 | 书名/平台/链 | +启动页面/启动参数/命名码（可逐行贴四键） |
| 勾选项 | 仅「我确认真建链」 | +「零写入预演」`#dry`（免 confirm、不扣组合）/「我确认真存策略」 |
| 独有 | `isSystemic` 系统性失败跳同平台；`miniappName` 小程序列；`sendToL4` 打包收件箱 | `loadState` 组合余量条；`syncAccRadios` 账号置灰（按机服务集）；`pullInbox` 收件 |
| 仓库列 | 书名/平台·链/小程序/命名码/推广链接/启动页面/启动参数 | 书名/平台·链/模板/组合(商品×抖音号)/策略名/策略id/结果 |

**命名码防贴错校验**（服务端 `l4Validate`）：正则 `[NB]【T主体-B书名-P平台-PF档-E量级-FG推广ID】`；P 段必须=所选平台、B 段必须=`ncBook(书名)` 截断、FG 必填；常规链拒绝 `NB【` 前缀码。

**收件箱契约**：`localStorage['l4-inbox']`（键与结构两页固定）——jz1「送 L4/整仓送 L4」写入，l4 `pullInbox()` 读完即删、按 `书名|平台|链|命名码` 去重、只收本机 `L4_ACCS` 内账号。

---

## 6. 窗口与端口管理

`/api/page`（工作网页窗口）：在**执行机桌面**开有头 Chrome 窗口（不是 Mac 开标签），按 **profile 识别/关闭 Chrome 主进程**（禁走端口——D 机实测 19224 被其它 node 占用致端口假 UP）：

| 页面 | 窗口端口 | profile | URL |
|---|---|---|---|
| jz1 | 19224 | `.panel-view-profile` | `http://127.0.0.1:19223/jz1.html` |
| l4 | 19227 | `.panel-view-l4-profile` | `http://127.0.0.1:19223/l4.html` |
| nbwatch | — | `.nbwatch-headed`（无 CDP 口，带 60s 守护 `nbwatch-headed.mjs serve`） | 运行时按 admin 端口解析 |

Chrome 只经 `chrome-ctl.launchChrome` 拉起；headed 带 WSLg 软渲染参数 + `DISPLAY=:0`；⛔ Mac 禁拉 Chrome。

---

## 7. 安全与纪律（网页端不绕过任何闸）

1. 双闸 `L1_PROBE_ALLOW=1` + `confirmReal=true`，dry 预演零业务写入（`CL_NO_SAVE=1` / `CL_DRY=1`）。
2. 失败**禁重试**：非 0 只回原文（exit + stderrTail），UI 显示「失败行原文已呈报」；exit 7=已存仅回查未过 → 提示禁重试、平台手查。
3. 凭据只在 `runner/config*.json`（chmod 600），页面/API 不回显。
4. L4 组合「分配即扣、成败都作废」，保存前确定性失败才退回；商品/抖音号/模板三者**实盘精确命中，未命中停问禁猜**。
5. 跨机纪律：`account-not-served` 直接拒，禁换路硬救。

---

## 8. 技术栈清单（速查）

| 域 | 选型 |
|---|---|
| 前端 | 原生 HTML/CSS/JS（单文件），无框架无构建 |
| 3D/动效 | three.js 0.150.1（自研 GPU 流体 + 粒子），CSS 动效 |
| 后端 | Node ≥22 原生 http（零依赖），ESM |
| 进程 | `child_process.spawn`（参数数组）+ 超时 SIGTERM |
| 浏览器 | Chrome + CDP（`/json/version` 探活、端口 92xx/192xx） |
| 数据 | 本地 JSON/TSV（组合账本、商品表、L1 参数表）、JSONL 打点、localStorage 收件箱 |
| 传输 | 同源 fetch JSON / NDJSON 流式（/api/run） |
| 部署 | 执行机常驻 panel（`PANEL_BIND=0.0.0.0` + Tailscale），三端同步（skill `three-device-sync`，`dist/` 亦同步） |

---

## 9. 附：`web/` React 工程（⛔ 已停用留档，2026-11-06）

`runner/panel/web/` 是基于 jz1/l4 重写的 **React 19 + Vite 8 + Tailwind CSS 4 + Framer Motion + Lucide** 版本（BOOKRUN CONSOLE，hash 路由 `#/ /#/l1 /#/l4`，接口与旧页完全同契约、`l4-inbox` 双向互通）。作者拍板**停用留档、禁继续开发**；现行唯一基线 = 本页两份单文件 HTML + `panel.mjs`。详见 `web/PAUSED.md` / `web/README.md`。

**视觉演进**（`legacy/` 快照，均 20261106 归档）：`*.bak`（朴素素版表单）→ `*.cinnabar`（朱砂红主题稿）→ `*.axon`（英文品牌 + 星空稿）→ 现行（兰宇科技 + ZAPLINE 紫罗兰 + three.js 终版）。

## 10. 2026-11-13 C·常规账户池 cid 双档（jz1 → l4 行级 accSet）

> 真源＝ `docs/superpowers/specs/2026-11-13-C常规账户池cid双档-design.md`（评审 2 轮 Approved）+ `docs/superpowers/plans/2026-11-13-C常规账户池cid双档-plan.md`。仅 C 账号 · 常规链 · 面板路；NB/A/B/客户机/V3 零变化。

- **jz1**：链默认旁「常规·账户池」单选（仅 `acc()==='C'` 渲染、**不预选=无缺省**）；含常规行未选 → 「生成参数」整批拦（一次说全）；选中值随 `POST /api/jz1` 的 `accSet` 入参 + 随 `runRec.accSet` 存仓。
- **panel `runL1`**：`C·std` 注入前白名单（缺/非法 → `acc-set-required`，早于 ensure-port/spawn）→ env `L1_ACC_SET` 注入**两处** spawn（主跑手 + 七猫 `qm-link` 补跑，漏一处=契约被 cid-1 handoff 污染）。
- **跑手单点消费**：`l1-params.mjs l1Chain` 取 `std2` 节点（缺/字段不全 = `std2Node` **throw 硬停**，禁回落 std）；`account.mjs edan()` → `抖超超小`（看点100/番茄千字1 跟随）；`chanSfx()` → 链名尾标 `-c2`（防与 C·NB 同名被 12h 预检互吞）。
- **送L4**：`l4Row` 带行级 `accSet` → `localStorage['l4-inbox']` → `l4.html` 行上只读徽标 `池cid-N`；生成请求体**逐行取行级值**（禁用 NB 手选条 `accSetSel` 代填）。
- **panel `l4Run`**：`C·std` 行缺/非法 `accSet` → `acc-set-required` 早拒；合法 → env `CL_ACC_SET`；`cid-2` 另注入 `CL_EBPID = machine.mjs C资产 std2EbpId`（`1869031332568073`，库 `CL_LIB_ID` 不变、**无 L2 段**）。
- **`cl-run4` `STD_ROTATE`**：`C + 常规 + CL_ACC_SET=cid-2` → `Media/Account/getList` 取行，把模板预绑 50 换成 `assets/c-std-accounts-2.json` 表序前 50（ROI-1..ROI-51）；回查按**数量+id 集合**硬校验（不符 exit 4）；策略名 `常规2<平台><书名>`；`cid-1` 不进分支＝模板 50 逐字节原样。
- **显隐规则（2026-11-14 作者令两条）**：① jz1「常规·账户池」= `账号C 且（有待发常规行 或 无行且默认常规）`，切 NB 即藏并清空勾选（**行级链优先**，混排行不误藏）；② l4「NB 账户池」手选条 = `账号C 且（有待发NB行 或 无行且默认NB）`，全常规行即藏（常规的池=L1 行级 `accSet` 自动带入+只读徽标），**隐藏即清空 `accSetSel`**。钩子：jz1 挂 `refresh()/refreshState()/行级change/渲染函数`，l4 挂 `renderQueue()/行级change`；账号单选为程序动态重渲不派发 change → 必须在 `renderAccRadios()` 内同步（`docs/EXPERIENCE.md` 2026-11-13 两条）。真浏览器验收=`runner/tmp/cid-visibility-check.mjs`。

## 11. 2026-11-14 B·投放账户档 v2（用户自主增档 · jz1「档管理」面板 · 八条改版令）

> 作者令「在L1网页增加用户自主增加投放账户面板 / 参考 c 机 jz1 的 2 个账户 cid」→ v1 落地后同日**八条改版裁决**（v2 现行）：
> ① 回传/充值=**平台账号探针结果供选择而非填写**+单平台刷新；② 新建档分 **NB/常规** 两型，池可增删、**一池绑一档**，档名=「链-面板」（`常规-抖小`），**策略名前缀=档名**（`常规-抖小点众<书名>`）；③ **E段=面板名**（抖大…）；④ **ebpid 澄清=LIB_ID 商品库，入库必填**；⑤ 各平台充值模板**只需一个**、九州回传充值合一（表单单字段）；⑥ **池账户数不做硬性要求**（有几个上几个）；⑦ 每档绑定**创量策略模板**（作者人工建，命名 `常规点众抖小`=链+平台+面板）；⑧ **保存前双探针**（巨量池账户存在 + 创量 8 模板已建，不过不落盘）。
> **NB 池语义（作者裁决）=沿 NB 轮换：一策略一账户**（B·NB 自建档改走智擎 `cl-run4`，旧版 `cl-std-nb` 仅剩无档路）；**2026-11-14 晚作者令改两选项（随档 `nbMode`）：`rotate`=轮换（现行为）／`reuse`=复用（池内表序循环·单账户可建多策略，永不池尽；nbid-1 已落 reuse）**；std=档池**整池注入**（无 50 上限）。蓝本=§10 C cid 双档；**数据真源=`runner/acc-sets.json`（`l1-params.json` 一字不动）**；A/C/V3 零变化，C 的 cid-1/cid-2 原样。

- **注册表 `runner/acc-sets.mjs` + `acc-sets.json`（schema v2）**：档=`{id, acc:B, chain:std|nb, name:"链-面板"(校验强制), label, edan(面板), chanSfx, libId(商品库·必填 6~24位), plats(8平台: callback{名,id}+recharge{名,id} **单值平铺**·点众带 slots.A/B·九州回传充值同值), clTpl(8平台创量模板名), pool([{name,id}] **≥1**·id 数字唯一)}`。
  id 规则：std 自建 `bid-N`(N≥2)、nb 自建 `nbid-N`(N≥1)；`bid-1`=内置原配置（不落文件=逐字节现行为）；**NB 无内置**（未选=现 NB 行为，原「必选无缺省」只对 B·常规）。`name`/`chanSfx` 全表跨链唯一（链名同表共存 12h 窗）；`ACC_SETS_FILE`=自检临时覆盖位；缺档/缺节点/链不匹配=**throw 硬停禁回落**（沿 `std2Node` 口径）。`bSetOf(id, acc, chain)`/`bSetActive(acc, chain)` 链参必校（env 链错=throw）。
- **探针层（令①/⑧；零写入）**：
  - **单平台候选**：`POST /api/accsets {op:'probe', plat}` → `ensurePortsUp`(2.5s 探活→仅 DOWN 才 spawn ensure-port) → `params-probe.mjs probe(plat, extraEnv)` spawn 各平台 `*_LIST_TPL` 枚举档（B 账号 env+端口：点众双口 9290/9291 各探一次出 `slots:{A,B}`、七猫 QM_PORT、掌阅 GAIA_PORT+新适配器、知乎 ZH_PORT、番茄 FQ_PORT/portOf 自动、边锋共享 9233、九州纯 API、**凤凰新适配器**（`ALIAS 凤凰网→凤凰`，候选=std/nb 模板并集））；失败原文呈报禁重试。
  - **保存前双探针**（panel `accSetSaveProbes`，顺序=**①域校验先行→①.5 登录段〔2026-11-16 作者令，见下方专条〕→②探针→③落盘**）：`ensure-port` 拉创量 B 口（`L4_PORTS.B[0]=9265`，经 port-40→START[9225] 克隆路；**l6-ensure9251 只管 9225/9226/9251 不适用**）→ spawn `runner/acc-set-probe.mjs`（新；CDP 页内 fetch cli1.mobgi.com，**选中页非 cl.mobgi 先 Page.navigate 落定**〔chrome 页读 localStorage 撞 SecurityError 实锤〕、响应 `{code,data:{list}}` **unwrap 解包**〔`rs not iterable` 实锤〕）：
    - `accounts`：`Media/Account/getList` 分页拉全+逐 id 精确搜兜底 → `missing` 列表（缺任一 → `probe-missing-accounts` 拒存列 id）；
    - `tpls`：`strategyList` 逐页扫全量 `strategyName` → `missing`（缺 → `probe-missing-tpls` 拒存列模板名）。
- **jz1**：双链单选组——`#cidWrap`=std 组（C 原两枚硬编码零变化；B=`bid-1..bid-N`，**必选**）+ 新 `#cidWrapNb`=nb 组（`nbid-N`，**可选**，无自建档即藏）；`cidNeed()/cidNeedNb()` 按行级链分流（混排行不误藏），隐藏即清勾选；change 事件委托。**档管理表单 v2**：档类型单选（新建可切、编辑锁）→ id/档名自动派生（`afNextId`：std 从 bid-2、nb 从 nbid-1；档名=`链-面板` 禁手改）+ 面板 datalist + 标签/尾标/**商品库ID** + **8 创量模板输入**（自动名=`链+平台+面板`，面板名输入时跟随、手改不打掉）+ **8 平台回传/充值下拉（候选=探针；当前值恒首项）+ 每平台「刷新候选」按钮**（点众双槽一并探、九州单字段 hccb、凤凰探针点击实证 ✓回传2/充值2）+ 池 textarea（≥1）+ **池用法单选（仅 NB 档显示：`轮换（一策略一账户·用尽停问）`/`复用（池内循环·单账户可建多策略）`，随档落 `nbMode`，缺省 rotate；2026-11-14 作者令两选项）** + 保存（先双探针）。「生成参数」B·std 缺选整批拦；行级 `runRec.accSet` 按行链取 std/nb 组；前缀预览按档切换（nb 未选放行走现 NB 提示）。
- **panel**：`GET /api/accsets`（`sets`=std 含 bid-1、`nbSets`=nb）+ `POST op=save|delete|probe`；`runL1`：B·std 必选（bid-N 形、链须 std）/ B·nb 可选（带了须 nbid-N 链须 nb）→ `acc-set-required` 早拒，合法 `L1_ACC_SET` **两处 spawn** 透传（主跑手+qm-link）；`l4Run`：std 门 `bSetOf(...,'std')`、nb 门（带了须 nbid）早拒 → `CL_ACC_SET`；**`CL_STRATEGY=档clTpl[平台]`**（缺=acc-set-corrupt 拒）、**`CL_LIB_ID=档libId`**（令④，与 L2 入库同源；未带档不注入=现值）；B·nb 带档 → **改走 cl-run4 `CL_VARIANT=NB` 分支**（无档仍走旧版 cl-std-nb=现行为），`chainTag` 同步 NB·智擎。l4 请求体 `accSet`：`C·nb 才用 accSetSel`，B·nb 用**行级值**（防 C 手选条代填 B）。
- **跑手单点消费**（env `L1_ACC_SET`；CLI 不带=现行为）：`l1Chain` 两链档分支（点众按槽/缺槽返 null 同构）；`edan()`——std 档只六平台（`EDAN_B_T1_KEEP` 掌阅 keep、凤凰不经此函数）、**nb 档全平台跟档**（NB 现口径）；`chanSfx()` 两链通吃（C cid-2 原样）；`fh-api` 两链档分支（链不匹配 `die(4)`；E 段硬编码 `E_STD/E_NB` 不跟档，`REMARK` 尾拼尾标）。
- **`cl-run4`**：`B_SET` 解析链-变体匹配（错链=throw）→ std `STD_ROTATE_B`=**整池注入**（`N=pool.length`，≥1；C cid-2 表序前 50 逐字节原语义，回查集合硬校验共用）；nb `NB_ROT_B` 并入 `ROTATE` claim（**池物化** `tmp/acc-set-pool-<id>.json` 原子写 → `cl-acc-rotate resolvePaths('B')` 按档 id 分键 `cl-acc-ledger-<id>.json` 独立续轮；B 池名≠创量昵称只告警不拦〔手填展示名〕；**无档 throw 禁回落 C 池**）；**池用法随档（2026-11-14 作者令两选项）：`NB_REUSE = nbMode==='reuse'` → `claimCycle/previewCycle`（`ld.next` 游标表序循环、用完绕回 #1、永不池尽、台账照记带 `cycle` 标记；非法 nbMode 入口 throw 禁猜）；缺省/rotate=原 `claim` 逐字节零变化**；策略名变体键=**档 name**（`NAME_VARIANT`；`nc.mjs clStrategyName` 修 nobid 强制前缀——显式变体键非空且≠'NB' 恒优先，A/C/客户机 NB 旧路零变化）。
- **显隐**：std 组沿 §10 口径扩 B；nb 组=`acc()==B && 有待发NB行(或无行默认NB) && nbSets非空`；「档管理」入口= `(std组||nb组) && B`，`#accMgr` hidden 随入口同步（「打不开」修复保留）。
- **冻结（双清单）**：机器1改动入 `runner/tmp/m1-nosync.list`（本批新增：`params-probe.mjs`/`cl-acc-rotate.mjs`/`nc.mjs`/`acc-set-probe.mjs`）；`fh-api.mjs`+`acc-sets.mjs/json` 另入 `fh-nosync.list`——回流 Mac 真源、**不推电脑D/机器C**；`acc-sets.json` 各机各改不推送。
- **验证**：`runner/tmp/acc-sets-selftest.mjs` **v2 90/90 绿**（校验域/读写环拒写/env 链匹配硬停/l1Chain 两链集成/edan·chanSfx 含 C cid-2 回归/`clStrategyName` 档名+旧路六式/`cl-acc-rotate` B 分键+C 零变化+import 期 env=bid-2 不炸）；`node --check` 全绿；面板 API 冒烟（GET/save 域拒/probe 九州401呈报/凤凰✓/边锋登录失效呈报/拒存 `probe-missing-accounts` 零落盘/tpls 探针 17 扫 1 缺）；真浏览器 `runner/tmp/jz1-accmgr-smoke.mjs` **SMOKE-PASS 22/22**（含 NB 切换 id/档名/模板名换链、凤凰探针点击 ✓、零 JS 异常）；`runL1`/`l4Run` 早拦 6/6 实证（缺选/双向链不符）。
- ⚠️ **未做（待作者首真档）**：八平台 L1 DRY 冒烟（bid-2/nbid-2 新值生效、bid-1 逐字节零变化）、L4 `CL_NO_SAVE` 预演（NB 档池轮换首验）、真账户+真模板的保存双探针正路；**九州 SSO 401/边锋登录失效**待作者重登后探针复验。

- **2026-11-15 账号/密码（P2 掉登自愈）＋ 用户档进一阶段矩阵（作者七裁定）**：档 `plats[p]` 增可选 **`account`+`password`**（同节点存=裁定①；**两值齐**才接管登录——`acc-sets.mjs bSetLoginCred(plat)` 凭据源，缺任一回落 config 零变化；密码 GET 明文回=裁定④、不打码=⑦、禁打印禁日志禁写 md 照旧；`credErr` 规则=password 必须随 account、禁控制字符、长≤80，落在 `validatePlats`）；**jz1 档表单** 8 平台「账号/密码」行（点众复用 `data-acct` 账号框只补密码）；**`l1params.html`（一阶段矩阵）新增「用户档」只读总览区**（`GET /api/accsets`、bid-1 不出现、不编辑=裁定③；recharge 键式/平铺双兼容）；**P2 接线**=点众 `ensureLogin`／七猫 `qm-env`（档两值覆盖 config）＋掌阅·知乎 `loginHeal({user,pass})` 覆盖位＋番茄 `fqHealLogin`（真鼠标+insertText 可信输入，败回 exit3 人工路）；**不接**=边锋（IP免登+禁填登令）/九州（扫码）/凤凰（验证码+禁填登令）；`acc-sets-selftest` **134/134**。

- **2026-11-16 三令（凭据草稿 / 九州去账号密码 / 测试登录拉有头）**：① **草稿**——`accSetsSave` 保存档自动并入顶层 `credDraft {平台:{account,password}}`（至少一值非空才更该平台、**双空不抹旧稿**，0600 同文件）+ `credDraftRead()` 经 `GET /api/accsets` 与 save 回包 → jz1 **新建档按平台回填空槽**（编辑档=档值优先）；② **九州**=档表单撤账号密码行 + `validatePlats` 拒收 `plats.九州.account/password`（历史值禁带入）、矩阵总览恒 `—`；③ **测试登录**=每平台行按钮（可测五家：点众/七猫/掌阅/知乎/番茄；边锋=IP免登、凤凰=验证码+禁填登令、九州=令② → 行内注明不测）→ panel `op=testlogin`（+`fromConfig` 用 config 账密测）→ **`runner/cred-login-test.mjs`：scratch 有头 Chrome（全新 profile=必然未登录）真登一次，测完杀口删档、不碰真口真会话**；`--dry` 只验表单 / form 走 `LOGIN_TEST_USER/PASS`；知乎滑块挡路=**180s 人工协助窗**（`LT_ASSIST_SEC`，轮询现场 tab adapter probe 自动复核）。**连带根治**：番茄登录四轮探实证真入口=`/page/home` 点「登录/注册」开弹窗（`/login`=空路由）→ `fqHealLogin` 按弹窗流重写 + `fq-create1` 守卫改挂**权威信号 4001**（旧「弹回 /login」判据站点改版后永不触发）；`dz-run1 DZ_LIST_ACCT` 补导航（about:blank 上相对 fetch 必 HTTP0 → 误报掉登）。`acc-sets-selftest` **140/140**、真浏览器冒烟 **SMOKE-PASS**（credPw7/credAcc6/credNoJz/credTestBtns5/credCollect/draftPrefill 六新项全绿）。

- **2026-11-16 保存前登录段（作者令「在保存档前输入巨量和创量账户密码，保存建链后可延用到L4建策略」）**：档增可选 **`sysCred {ocean:{account,password}=巨量, cl:{account,password}=创量}`**——`validateSysCred`（走 `credErr` 同规则：密码须随账号/长≤80/禁控制字符；未知键拒；缺省=老档零变化），`accSetsSave` 归一（账号 trim、全空键删、整空字段删）并入顶层 `credDraft` 键 **`巨量`/`创量`**（同「至少一值非空才更、双空不抹旧」）；**jz1 档表单**新增「保存前登录」bar（巨量/创量各 账号+密码 =4 输入位 `data-syscred`；新建档从草稿预填、编辑=档值优先；收集两键全空=删字段）。**保存顺序改 ①域校验→①.5 登录段→②双探针→③落盘**（panel `accSetPreLogin`：**两值齐才登、没填=零动作**——创量=`ensurePortsUp(L4_PORTS.B[0]=9265)`+spawn `cl-keepalive`（`MOBGI_USER/MOBGI_PASS` 所给账密：探活+串行换票；所给账号≠端口锚定账号会被防串号闸拦=预期拒存）、巨量=`ensurePortsUp(portsFor('ocean','B','1')=9287，headed 由 ensure 自补 DISPLAY)`+spawn `ocean-login`（`ACCOUNT=B TIER=1` + 新覆盖位 `OCEAN_USER/OCEAN_PASS`）；任一步 exit≠0 → `prelogin-failed` 拒存原文呈报禁换路，回包与日志带 `prelogin` 段结果）。**填登覆盖位**：`tmp/mobgi-login.mjs` 见 `MOBGI_USER+MOBGI_PASS` **两值齐** → 按所给账密填登（此前该对 env 只作身份期望=填的仍是 config、所给密码形同虚设；缺任一=config 现值零变化，混搭=必败登录口径同 P2）；`ocean-login` 同构 `OCEAN_USER/OCEAN_PASS`。**L4「延用」接线**：panel `l4Run` 在 `base.CL_ACC_SET` 旁注 `MOBGI_USER/MOBGI_PASS`（档 `sysCred.cl` 两值齐）→ 池 `loginInstance` 与 `cl-run4 clRelogin` 均继承 env 即用；所给账号必=端口锚定账号（保存前 keepalive 已拦）→ id闸/串号闸口径零变化；**巨量位=保存前登录+随档存（L4 无消费点，L2 冻结期仅存档）**。`acc-sets-selftest` **150/150**（+sysCred 十例）、`node --check` 全绿、真浏览器冒烟 **SMOKE-PASS**（`sysCredInputs4/Prefill/Collect/Clear` 四新项绿、零 JS 异常）。
  - ✅ **两项验证已复测通过（2026-11-16 RCA 两轮后）**：① `tmp/mobgi-fill-smoke.mjs` **exit 0**（MOBGI_USER/PASS 填登覆盖位真跑，步骤0→3 完整链）；② `tmp/acc-set-prelogin-smoke.mjs` **exit 0 / PRELOGIN-SMOKE-PASS**（回包 `prelogin="创量9265✓ · 巨量9287✓"`、`probe-missing-tpls` 负例拒存、`nbid-999`=0 零落盘）——**保存链 ①域校验→①.5 登录段两腿→②双探针→拒存 全链实证**。首跑曾撞两处环境病（均已根治）：**9265 页面目标 CDP 求值挂死**（`1+1` 都不回、9226 对照 52ms 确诊；根治=cl-keepalive 四点有界超时 + hardRestartPort 重拉）与 **9287 商品库在第 2 页**（179 条/18 页按更新时间倒序、单页扫描恒 miss exit4；根治=ocean-login 只读翻页扫描 ≤72s，三道硬闸不放宽）→ 详见 `docs/EXPERIENCE.md` 同日条。

### 11.1 2026-11-14 v3 三条优化令（单选标签 / 九州401 / 小程序先行）

> 作者令：① 链默认=常规/NB，点开为自建档模板，**档名=「链-面板」**、去掉「池\<id\>·」前缀；② 九州探针 401 处理；③ **各平台先选小程序**（刷新探针供选择，优先级大于回传/充值）——**先选完小程序才能刷新回传/充值候选**。

- **① 标签**：链单选 `NB · 抖超超小` → **`NB`**；档单选标签=**档名**（`常规-抖小`/`NB-抖超超小`；id/详情留 title），内置 bid-1 → **`常规-原配置`**（作者裁决「留」）。显隐/必选逻辑不变。
- **② 九州 401**：`config-jz.json` undid/open_id 过期，**须作者在 9250（常驻有头，已拉起）微信扫码** → `node runner/tmp/jz-cfg-refresh.mjs 9250`（活页 URL 取新值，值禁打印）→ 复验九州探针。`--list/--state` 诊断档可用（只显参数长度不回显值）。
- **③ 小程序先行**：
  - **数据**：`plats[p].miniapp`（存名字，可选字段——点众/九州 L1 不绑不落；底稿=`B.miniapp`/`nb_miniapp`）；`chainNodeErr` 校验叶值 ≤80。
  - **运行期**：`l1Miniapp()` 加档分支（B+env+链匹配 → 档值单点驱动 fq/qm/zh/sw/gaia；档未落平台 → 回落配置现值；链不匹配 throw）。**链参修正**：`miniappOf`/`sw-api WANT_MP_NAME` 补链参（nbid 档 env 下缺链参=链不匹配 throw 的隐患根治）。
  - **表单**：每平台块=**小程序行（下拉+「刷新小程序」）→ 回传/充值行（下拉+「刷新回传/充值」）**；六平台（七猫/知乎/番茄/掌阅/边锋/凤凰）有下拉，**点众/九州置灰固定注记**；小程序空 → 回传/充值刷新 `disabled`（客户端门控）+ 服务端硬闸 `miniapp-required`（番茄/知乎/掌阅/七猫四平台候选按应用分域）；**换小程序 → 该平台旧回传/充值候选作废**（change 事件清 `AF_CAND[plat]` 重渲）。
  - **探针**：`POST /api/accsets {op:'probe', kind:'miniapp'|'tpl', miniapp}`；`params-probe.probeMiniapp()` 新增六平台 `MINIAPP_ADAPTERS`（边锋=SW 表 / 知乎=资产分组 / 凤凰=配置单值 / 番茄=`应用清单`〔fq LIST_TPL 补吐，登录检查已拉 available_packages〕 / 掌阅=`应用`〔gaia reseller_app/list 补吐 + 新 `GAIA_APP` env 覆盖位〕 / **七猫=`qm-env QM_LIST_APP=1` 新零写入档**：干净态重导航→选平台→开小程序下拉→虚拟滚动滚到底收全→stdout 单行 JSON→退出不选不写，候选滤「全部」占位）。tpl 探针带 `miniapp` 分域 env（`FQ_APP_NAME`/`ZH_APP`/`GAIA_APP`/`QM_APP`）。
  - **实测**：凤凰 ✓1 / 七猫 ✓6（含豌豆阅读）/ 番茄 ✓全量应用清单（含 id/type）/ 掌阅 ✓全量（uniq_id/分组）/ 知乎 ✓资产分组；四平台分域硬闸 `miniapp-required` ✓；点众 `不适用` ✓。
- **验证**：`acc-sets-selftest` **v3 100/100 绿**（l1Miniapp 档分支/链不匹配 throw/NB 档 miniapp/无档回落/链参修正回归/miniapp 叶值校验三态）；真浏览器 `jz1-accmgr-smoke` **v3 SMOKE-PASS 33 项**（NB 标签、`常规-原配置`、6 小程序下拉+6 刷新按钮+2 固定注记、底稿带出豌豆阅读、门控 off/on、NB 切换、凤凰小程序+回传充值双探针 ✓、零 JS 异常）。
- **实况**：注册表已有作者首真档 **`nbid-1`（NB-抖小，libId 真值，池1，clTpl 8/8）**——保存时双探针正路**已实证通过**（账户 1/1 + 模板 8/8）；该档无 miniapp 字段（v3 前建）→ 运行期回落配置现值，编辑保存时表单会底稿补出。

### 11.2 2026-11-14 v4 两新令（九州探针选小程序 / 点众账号绑定小程序）+ 并行窗口覆盖恢复

> 作者令：① **九州平台取消固定小程序，也改为探针进行选择**；② **点众是账号和小程序捆绑，改为用户输入账号来绑定小程序**。

- **① 九州改探针**：`jz-api.mjs` 新 `JZ_LIST_APP=1` 只读档（零写入）——POST `/v1/agent.platform/list`（契约取自 login.html **内联 JS 实读**：header `X-JiuZhou-Service: AuthSSO`、body `{open_id,undid}`、响应 `data.apps[].users[].name`＝书城名「抖音-都视故事会」）→ 剥「平台-」前缀去重 → stdout `{小程序:[{名}]}`（L4 cl-run4 按裸名匹配创量小程序）。
  - **⚠️ 票据边界（实测）**：该接口验**微信回跳票据**（open_id/undid+time，~1-2h 过期；失效=`ErrorUserAuth 链接失效`，带新鲜 time 也救不回）→ 三段式：成功=刷新缓存 `tmp/jz-apps-cache.json` 出参；失效=回落缓存出参（stderr 警示「需扫码刷新」）；无缓存=**exit 3 停问作者扫码**（禁猜候选）。**成功路待作者扫码后首验**（当日票据已过期）。
  - jz1 九州块由「固定注记」改**标准小程序下拉+刷新小程序按钮**；**门控重构 `AF_MP_GATED=[番茄,知乎,掌阅,七猫]`**（仅四分域平台未选小程序禁刷回传/充值，与服务端 `miniapp-required` 同口径；九州/边锋/凤凰/点众候选不分域→不门控，原 `AF_MP_FIXED` 退役）。
- **② 点众账号绑定**：`dz-run1.mjs` 新 `DZ_LIST_ACCT=1 DZ_PORT=<口>` 只读档——页内 GET `/admin/auth/authswitch/index`（绑定账号列表）→ stdout `{端口,账号:[{账号,昵称,小程序}]}`（**小程序=昵称首段**「翰墨书城-抖小-超短1355-一分传媒」→「翰墨书城」；**只吐三键，禁吐 password/salt/token**；9290/9291 双口实测同源 total=6 → 单口探即可；登录态失效→exit 3）。
  - jz1 点众块=**账号 input +「绑定小程序」按钮 + 带出显示**（无自由小程序下拉）；`afBindAcct()` → `POST {op:'probe',kind:'acct'}` → 命中账号→写 `plats.点众.account+miniapp`；**acc-sets 成对校验：account/miniapp 同生共死**（都空=不绑回落配置现值、只其一=拒）；`afBasePlats` 点众**不再从配置底稿带 miniapp**（防「有 miniapp 无 account」撞校验）。
  - panel probe op 加 `kind:'acct'` → `accSetProbeAcct`（仅点众接线，`acct-not-supported` 兜底）；`params-probe` 新 `ACCT_ADAPTERS.点众` + `probeAcct()`；`probeMiniapp` 点众拒语改「账号捆绑走 probeAcct」（九州已进 `MINIAPP_ADAPTERS` 不再拒）。
- **竞态护栏（两新档通用）**：`process.stdout.write('',()=>process.exit(0))` 后补顶层 `await new Promise(()=>{})`——防 exit 回调落定前顶层主流程继续往下跑（实测 DZ_LIST_ACCT 无护栏时日志漏跑到 `[stage] login`；stdout 仍干净但存在进入写段的理论窗口）。
- **验证**：`acc-sets-selftest` **v4 105/105 绿**（+5 点众成对校验：成对放行/只 account 拒/只 miniapp 拒/都空放行/超长拒）；真浏览器 `jz1-accmgr-smoke` **SMOKE-PASS**（`mpSelects7/mpBtns7`、`jzHasMpSel`、`dzAcctRow`、`dzNoMpSel`、**点众绑定 e2e `yfcmcd1355 → 翰墨书城` ✓**、四平台门控 off/on、凤凰双探针 ✓、零 JS 异常）；API 实测：点众 acct 6 账号 ✓、七猫 miniapp 回归 ✓、九州 miniapp 走停问路（exit 3 需扫码）✓。
- **⚠️ 并行窗口整存覆盖（当日第 5 次实锤）与恢复**：13:28/14:13 另一窗口持**旧底稿**整存 `panel.mjs`/`jz1.html` → 我的档管理后端（v1~v3 全部，含 `/api/accsets` 整段）从**两端磁盘同时消失**（仅 12:35 起的面板进程内存里活着；探针到 13:0x 前仍绿=进程内代码）。
  - **恢复法（零损，可复用）**：`~/.local/share/opencode/opencode.db → session_message.data`（JSON）按本会话 `session_id` 提取全部 edit 调用（`content[].state.input.{path,oldString,newString}`，共 64 处=panel 28+jz1 36）→ 对覆盖版基线**按时间顺序回放**（三态判定 APPLIED/ALREADY/CONFLICT）→ **64/64 APPLIED、0 冲突** → 回放版＝他们新版（scql `ensureExclusive`、进度配对加链+平台限定、重跑防重复 `cellKey`）∪ 我的档管理＝**完美并集**（jz1 与 Mac 版 diff 仅剩他们两处新修）→ `node --check` + 冒烟复验后落盘。
  - **教训**：① 会话 DB＝edit 级备份真源，整文件覆盖可精确恢复；② 覆盖后**先 diff 再救**（他们的新修必须保留=并集，禁单向覆盖）；③ 恢复期间面板进程别重启（内存里的旧好码是唯一活参考）。

### 11.3 2026-11-14 v5：L4 同步接上 L1（显式选路 / 档驱动参数 / 池只认 L1 行载荷 / 旧路径保留）

> 作者令（本轮六条）：① L4 建策略**必须带档**，档从 L1 来，档带来 L4 参数（**链 NB/常规 + 各平台创量模板名**）；② **只需智擎/旧版两条路**，链由 L1 传，**L4 建策略时选路、不再隐式分派**；③ **L4 账户池删干净、池只认 L1 行载荷**；④ **l4 页 B 手动行直接停用**；⑤ **旧建链建策略路径保留**，等新建档测试完成+作者明令才废除；⑥ **小程序、商品库从档取**——L1 新建档模版时用户决定是否**入库**，入库则附商品库ID。另：恢复=按 DB edit 回放、**不合并**（=不跨窗搬运，撞车处两边都留）、**四端全冻结**（不回流不同步）。

- **第 6 次覆盖恢复（16:18/16:24，与别窗「C 池清理」同刻）**：DB 提取本会话 **74 处 edit**（panel 31 + jz1 43，含 v4 后补 10 处）→ 顺序回放 onto 16:24 基线（panel 21 干净/10 撞、jz1 8 干净/35 撞——撞点全是别窗 C 清理区+级联）→ **改构造法**：我的终稿＝回放副本(14:5x)＋后补 10 edit；别窗 delta＝把我的 64 edit **反演回放**求其 13:28 基线再 diff → **15 处手合（两边都留）**：别窗 C 池闸/注入/accpools 展示移除、C 整批拦、C 前缀预览简化**保留**；我的 B 门/accSet 提取与透传（runL1+l4Run+reset 载荷）、`accSet()`/`renderCidBar`/l4Row.accSet、B 拦**保留**（accSet 形参/提取是 B 池链的载体，C 的使用已随其 UI 移除）。`node --check`＋selftest＋冒烟后落盘。
- **l4.html（选路/锁链/停手动行/池转发）**：
  - 链单选拆路：`常规· 智擎`→`常规`、`NB · 旧版`→`NB`；**新增页面级「路」单选 `智擎(缺省)/旧版`** → `route` 随 POST 顶层传；`CHAIN_NAMES` 简化、`ROUTE_NAMES`+`route()` 新增；状态行带路；文档级 change 监听选择器补 `input[name=route]`（首版漏了→切路不刷新状态行，`L4-ROUTE-PASS` 复验过）。
  - **行级链下拉退役**（`chainOpts` 删除，行链显示为标签锁定——链由 L1 行载荷给定，禁行级改链防撞档）。
  - **B 手动行停用**：`#btnStage` 对 B 置灰 + 点击早拒文案；行打 `manual:true` 标记 → POST `row.manual` → panel **`manual-row-disabled`** 服务端兜底（A/C 手动行不受影响）。
  - **池链重建**：inbox 收行补 `accSet`（jz1 `l4Row` 本就带）→ POST **顶层 `accSet`** → panel `body.accSet` 提取（与 `route` 同处）→ 门/注入。
- **panel `l4Run`（显式分派 + 档驱动）**：
  ```js
  const route = opt.route === 'legacy' ? 'legacy' : 'zy';        // 缺省智擎
  if (route === 'legacy' && !(acc === 'B' && !cust)) → route-not-supported  // 旧版仅 B（A 旧号已死/C/客户机未接）
  const script = route === 'legacy' ? 'cl-std-nb.mjs' : 'cl-run4.mjs';      // 替换原 `nb&&B→cl-std-nb` 隐式行
  ```
  - **env 分流（模板两路同源=档 `clTpl[平台]`，作者令「模板名从 L1 拉到 L4」如 `NB番茄抖小`）**：legacy → `CL_COMBO_MODE=1 + CL_STD_STRATEGY_NAME=<档clTpl|无档回落 NB-<平台>> + CL_STD_MODE=nobid|regular + CL_MINIAPP=档小程序`；智擎 → 现状（`CL_VARIANT`/`CL_STRATEGY`/`CL_ZERO_RW`）**逐字节不变**。
  - **门**：B·std 必选档（bid-1=原配置=旧路径载体）不变；**智擎路 B·NB 无档 → `acc-set-required`**（提示带档或切旧版）；legacy+档缺 `clTpl[平台]` → `acc-set-corrupt`；**NB·旧版·无档照跑**（旧路径 `NB-<平台>`）。
  - **小程序从档（L4 通路首通）**：`bset && !bset.builtin` → 注 **`L1_ACC_SET`+`L1_CHAIN`**（cl-run4 经 `l1Miniapp/edan` 档分支吃档小程序/E段；bid-1 跳过=零变化）——此前只注 `CL_ACC_SET`，**档小程序在 L4 从未生效**（本次补上）。
  - `chainTag` → **4 值** `常规·智擎/常规·旧版/NB·智擎/NB·旧版`（进度/台账同）。
  - **C 池清理按别窗作者令保持移除**（C 门/注入/std2EbpId/nameVariant cid-2/reset-axis set/`/api/l4/accpools`）；B 门与注入全保留。
- **cl-std-nb（旧版泛化 + 防重）**：
  - `CL_STD_MODE=regular|nobid`（**缺省 nobid=现行为逐字节零变化**）；`MODE` 驱动：NC_RAW 的 `NB` 前缀仅 nobid、非组合路 `PROJECT_NAME`（regular 无 NB 前缀、E 段=`edan(PLATFORM)` 随档）、**`STRATEGY_NAME=clStrategyName(MODE,…,NAME_VARIANT)`**，`NAME_VARIANT`=**档名**（`bSetOf(CL_ACC_SET,'B',链)` 非内置）→ 缺省 `常规/NB`（与 cl-run4 同口径）。
  - **同名防重窗（作者令「补」）**：`getStrategyList` 双查同名 → 最新创建 **NB=30min／常规=12h**，窗内 `exit 9`、超窗放行新建同名、**时间不可解析保守拦 exit 9**（与智擎 dupGate 逐字一致）；exit 9 已在池重试白名单（`code ∉ {0,7,9,124}`）。
  - `CL_MINIAPP` 本就是首位（逃生口=档小程序直通位）——panel legacy 注入即生效（预演实证 `小程序=翰墨书城`）。
- **入库开关（acc-sets + jz1 表单）**：档字段 **`libIn`**——`false`（不入库）→ `libId` 须留空（校验拒「须留空」）→ **L4 不注 `CL_LIB_ID` → 回落 `cfg.libId` 现值=旧路径**；缺省/true → 入库必填（**老档零变化**）。表单：`入库 是/否` radio（缺省是）+ 否则 `afLib` 置灰清空（`afLibInSync`），列表列 `—(不入库)`。
- **验证**：`acc-sets-selftest` **v4 111/111 绿**（+入库 4 断言）；`jz1-accmgr-smoke` **SMOKE-PASS**（+入库 radio/门控 4 断言）；`L4-ROUTE-PASS`（路单选/默认智擎/链标签/手动行禁用/状态行随切路）。
- **四组合预演（dry 零写入，真书=组合表 `晚婚童话`，端口 9265，共 42s）**：

  | 组合 | 结果 | 关键证据 |
  |---|---|---|
  | (a) 常规·智擎·bid-1 | ✅ exit 0（18.7s） | 模板 `常规-点众` 命中、策略名 `常规点众晚婚童话`、载荷 120KB 跳过保存 |
  | (b) 常规·旧版·bid-1 | ⛔ exit 1 **预期停问** | `模板未命中:常规-点众（旧版策略库 13 条）`＋候选全列——**旧版库无常规模板，待作者建** |
  | (c) NB·智擎·nbid-1 | ✅ exit 0（6.5s） | 模板=**档 clTpl `NB点众抖小`**、策略名 `NB-抖小点众晚婚童话`（**档名前缀**）、档池轮换预演 `夏煜锰-漫剧TVA-20` 不落账 |
  | (d) NB·旧版·nbid-1 | ⛔ exit 1 **预期停问** | `模板未命中: NB点众抖小（旧版库）`——档模板建在智擎库，**同名双库各建一条即可通** |
  | (d2) NB·旧版·**无档** | ✅ exit 0（9s） | **旧路径完整保留**：模板 `NB-点众`（旧版库默认）、策略名 `NB点众晚婚童话`、`小程序=翰墨书城`（档注入实证）、DRY 停 saveStrategy 前 |


### 11.4 2026-11-16 账号优先探针（先选账号 → 小程序 → 回传/充值；回传充值必须在指定账号中探针）

> 作者令（原话）：**「应该是先选账号再选小程序，账号的优先级一定大于小程序的，回传和充值必须在指定的账号中探针，不然将毫无意义」**。裁决两项：① 核验方式=**核验不符即拒探**（不自动接管登录）；② 账号形态=**沿用手填账号/密码行**（不加账号候选下拉）；③ 比对口径=**混合：同源直比+身份锚**；④ 番茄=~~先拒探待逆向~~ → **2026-11-17 作者令「番茄人工登陆即可」改豁免**（登录人工保证，撤 whoami-pending；账号仍须填）。

- **表单层（jz1.html）**：非点众平台块行序改 **`账号/密码(afCredRow) → 小程序(afMpRow) → 回传 → 充值`**（原小程序行先行作废；点众账号本就在首行、九州无账号行=令②豁免）。**门控链**：账号空 → 「刷新小程序」+「刷新回传/充值」全 `disabled`（title=先选账号；九州豁免）→ 账号在 → 四分域平台（`AF_MP_GATED`）小程序空仍禁（title=先选小程序，v3 口径保留）。**换账号（data-cred account / data-acct / 点众槽账号 change）→ 该平台 `AF_MP_CAND`+`AF_CAND`+`idAnchor` 一并作废**（点众只废对应槽锚）。探针请求体补 `loginAccount`+`idAnchor`；首验回包 `anchor` 存草稿、随「保存」落档。
- **服务端（panel.mjs）**：`probe` op 传 `loginAccount/idAnchor` → spawn 前拒（`account-required` 账号空〔九州豁免〕）→ spawn 后带实读身份走 **`acc-sets.mjs whoamiGate()` 纯函数**核验（不符=弃候选 `account-mismatch` 拒探，回包带「当前 vs 所填/锚」）：
  | 档 | 平台 | 口径 |
  |---|---|---|
  | 豁免 | 九州 | 无账号行（令②）；身份=跑手 `user/detail` 既有硬闸 |
  | 豁免 | 凤凰 | `FH_LIST_TPL` 纯配置读无登录态；只闸账号已填 |
  | 豁免 | 番茄 | **2026-11-17 作者令「番茄人工登陆即可」**：登录人工保证 → 身份核验豁免（账号仍须填；原 `whoami-pending` 拒探作废） |
  | 同源直比 | 边锋 | `profile.email` == 所填账号（大小写不敏感） |
  | 身份锚 | 点众/七猫/知乎/掌阅 | 身份字段与登录账号不同源 → 锚空=首验放行+回传锚；有锚=比锚，变了=拒（`account-mismatch`） |
  | 读不到 | 任一 | `whoami-unavailable` 拒探（禁猜放行） |
- **身份吐出接线（零写入，随既有 `*_LIST_TPL` 档同 spawn）**：边锋=`validateToken` profile.email 进 stdout `登录身份`；七猫=`QM_LIST_TPL` 第三段 `{登录身份:{账号:account_id,名}}`（fresh user-info，失败 exit 3）+ 新 **`QM_WHOAMI=1` 身份单读档**（供 `qm-env QM_LIST_APP` 小程序档——纯 UI 无 API 通道——经 `params-probe whoamiSpec` 双 spawn 补取）；知乎=`ZH_WHO`（登录段落定；**实测 user_info 只回 `member_id` → 身份键=member_id**，`ZH_WHO_DUMP=1` 脱敏 dump 档留用）；掌阅=`GAIA_LIST_TPL` 末段 `{登录身份:{agent_id,uid}}`（apiLoginResolve 所得）；点众=`DZ_LIST_TPL` 建链页隐藏位 `row[admin_id]`（dz-whoami-probe ③ 同款权威读法，每口一值，读不到=空→拒探）；九州=`JZ_LIST_TPL` 本就带（不进核验）。
- **契约变化**：`probeMiniapp()` 返回 **`{cands, whoami}`**（旧数组形兼容）；`probe()` 追加 `whoami`；成功回包追加 `anchor`（点众=`{A,B}` 槽锚，平铺平台=字符串）。`MINIAPP_ADAPTERS` 全部 parse 统一 `{cands, whoami}`。
- **验证（2026-11-16）**：`acc-sets-selftest` **v4 168/168 绿**（+whoamiGate 12 断言 +idAnchor 形状 6；顺手修 1 条过期断言 `acc 恒为 B`→`acc 只认`〔11-16「开这一档」后 C 合法〕）；真浏览器 `jz1-accmgr-smoke` **SMOKE-PASS**（+4 新查：`acctFirstRow` 行序／`acctGateOff` 账号空全禁／`acctChangeClears` 换账号清候选+锚／`acctGateFh` 凤凰同口径；另修 2 条过期断言 `idStd===bid-2`→动态号、登录测试按钮 5→7〔双槽+九州扫码令〕；panel 已重启载新码）；**API 实测矩阵**：番茄 `whoami-pending` ✓／账号空 `account-required` ✓／七猫 miniapp 双 spawn 锚=542190852975526684 + tpl 第三段带锚复探 ✓ / 知乎 锚 1458460993 首验+带锚复探+假锚 `account-mismatch` ✓／点众双槽 whoami 96366·96306+槽锚 ✓／掌阅锚 10581 ✓／凤凰豁免+账号门控（冒烟内）✓。
- **2026-11-17 三令回执（作者：①边锋已登录 ②番茄人工登陆即可 ③集合差先不管）**：① **边锋直比 e2e 补验 ✓**（重登后 tpl 探针 `whoami=yifen6298@onefun24.cn`==所填账号，候选 49/7/5）；② **番茄改豁免**——`whoamiGate` 番茄分支 `whoami-pending` 拒 → `{ok:true}`（登录人工保证），panel 两处 spawn 前拒撤除，selftest 断言改豁免（账号空 `account-required` 门控保留）；③ 非本窗口集合差 22 条按令不处理（挂账同 `docs/EXPERIENCE.md:639`）。
- **⚠️ 边锋探针 exit 3（2026-11-16 实测，非本次改动）**：启动鉴权段 token 401 双试后「需作者人工登录」——**边锋=IP 维度免登、换网络即失效且无人可代登** → 待作者在 9233（`ENSURE_FORM=headed`）人工重登后补验其直比路径；本次铁规不重跑不换路。

## 12. 2026-11-16 L1 登录缓存条（三令令①②③）+ L4 用户输入删除（令③⑥⑦）

> 作者令三件套：① 打开 jz1 即每日首开自动检查全部平台登录缓存 + 静默刷新，唯一按键「一键刷新缓存」，失败红字可重试（系统逐个拉端口判登录态）；② 备书成功后做平台缓存命中闸；③ L4 删掉用户输入参数（书单草稿、备书、平台、零写入预演）。

### 12.1 执行体 `runner/l1-login.mjs`（新建）
- **用法**：`node runner/l1-login.mjs <probe|refresh> <jz|dz|qm|zh|fq|sw|ga|fh> [--acc A|B|C]`（acc 缺省 env.ACCOUNT → B）。
- **契约**：stdout **末行单 JSON** `{ok,mode,pkey,acc,alive,needHuman,na?,ports?,detail,ms}`；日志一律 stderr；**exit 0=活/刷成/na、3=登录态死、2=用法或环境错**（子进程非 0 的 exit+stderr 尾如实进 `detail`，禁重试禁换路）。
- **纪律**：零业务写入（绝不碰建链/改价/入库/存策略）；**端口一个一个拉**（`ensure-port` 串行，禁并行拉起）；needHuman → 由 panel `portOp(port,'headed')` 拉有头（jz 例外=本跑手直跑 `jz-login-qr.mjs` 开扫码窗 `--timeout 45`，超时=已开窗待扫）。
- **平台分组与实现**：

| 组 | 平台 | probe | refresh |
|---|---|---|---|
| 自动组 | dz | `dz-run1 DZ_LIST_ACCT=1` 逐口（401/登录页=exit 3） | `dz-run1 DZ_LOGIN_ONLY=1` 逐槽 `ensureLogin`（新零写入档） |
| 自动组 | qm | `qm-env`（判活+掉登自动填登+回写 qm-env 材料缓存） | 同左（活=续期、死=静默重登） |
| 自动组 | zh/ga | `login-heal <port> <zhihu\|gaia> --dry`（零写入探针） | `login-heal` 全档（already-logged-in=触碰续期） |
| 自动组 | fq | `fq-api FQ_LIST_TPL=1`（只读枚举+守卫） | `fq-create1 FQ_LOGIN_ONLY=1`（bootTab 后吐契约即退；新零写入档） |
| 自动组 | sw | `sw-api SW_LOGIN_PROBE=1`（自愈链，sw-auth 回写） | 同左 |
| 人工组 | jz | `jz-api JZ_LIST_APP=1`（实时清单；回落缓存=票据过期） | 探活死 → `jz-login-qr` 扫码窗+回填 config-jz |
| 人工组 | fh | `fh-api FH_LOGIN_PROBE=1`（列表接口判 `__loginDead`；新零写入档，**禁自动填登**） | 同 probe，死=needHuman 拉有头 |

### 12.2 panel.mjs 三 API + 状态档 + 互斥
- `GET /api/l1/loginstate` → `{ok,date,states,active}`（只回当日键）；`POST /api/l1/logins`（probe）/ `POST /api/l1/loginrefresh`（refresh）→ **NDJSON 流式**逐平台 `{pkey,phase:start|终态|headed,...}`，末行 `{done:true}`。
- **单飞**：`L1C.active`（作业中再进=400 `loginjob-busy`）；**同平台互斥**：`L1C.plats` 占位 ↔ `runL1`（runL1 头部闸 `login-refresh-running`）、且刷新前 `l1cRunBusy(p)` 查 `runProgress` 有在跑同平台则 `skipped` 跳过。
- 状态档 `runner/tmp/l1-login-state.json`：键=`<本地日期>|<账号>|<平台>` → `{status: alive|dead|needHuman|na, detail, at}`（**本地日界**，`toISOString` 的 UTC 日界在北京 08:00 换日已弃用）。
- needHuman 且非 jz → 逐 ports `portOp(port,'headed')`（受 `live/current/l4Busy` 护栏，拒绝时 note 如实回前端）。

### 12.3 jz1.html 前端
- 平台 bar 下新条 `登录缓存`：逐平台 chip（活绿/死红/待人工黄/刷新中蓝/未检灰，title=detail）+ **`一键刷新缓存`**（全平台 refresh 串行）+ `#l1cMsg`（红=err/绿=ok）。
- **每日首开**（`/api/l4/state` 回执后 `l1cBoot()`）：当日 12h 内已检过=零动作；否则全平台 probe → **自动组全量静默续期（活也刷）** → 汇总红/绿字。
- **备书命中闸（软闸）**：`btnStage` 成功后 `l1cGate(本批平台)`——命中绿字放行；未命中红字放行 + `refresh` 自动处置 + 轮询复探 ≤2 轮，仍不过=红字「已拉有头请人工登录（本次备书仍放行）」。

### 12.4 L4 用户输入删除（令③⑥⑦）
- `l4.html`：书单草稿 textarea + 「备书」按钮 + 预览 chips + **平台默认**单选 + 行级平台下拉（改只读 tag）+ **零写入预演** checkbox 及监听**整体删除**；待发表格只收 jz1「送L4」行；`refresh()` 恒须勾确认。
- `panel.mjs` `/api/l4`：`dry` 参数删除、`l4Run` 内 `dry`/`CL_NO_SAVE`/`CL_DRY` 注入与 `ledgerState='dry'` 分支全删（**恒真分配恒真记账**）；`manual-row-disabled` **由 B 扩到全账号**（令⑦）。`cl-run4` 内 `CL_NO_SAVE`/`CL_DRY` **留死码不动跑手**。
- 保留：链默认单选（常规/NB）+ 路（智擎/旧版）+ 确认框（令⑤保留链路）。

### 12.5 验证
- `node --check` 五件全绿（l1-login/dz-run1/fq-create1/fh-api/panel.mjs）；两页 inline script `vm` 解析 3/3 块零错。
- 19223 重启（`L1_PROBE_ALLOW=1 PANEL_BIND=0.0.0.0 L4_ACCS=B`）冒烟：`loginstate` ✓、`logins` 非法平台 400 `no-plats` ✓、**`logins jz` NDJSON 真跑**（exit 3→`dead` 回填状态档，实况=九州票据 401 过期待扫码）✓、**`loginrefresh qm` 真跑**（exit 0→`alive`，口 9270，qm-env 材料缓存回写）✓。

## 13. 2026-11-17 L1（jz1）UI 优化 12 条（作者令①~⑫）

> 纯 UI 批 + 档逻辑批 + 登录/探针批三段落地；改动面 `jz1.html` / `panel.mjs` / `acc-sets.mjs` / `login-heal.mjs` / `cred-login-test.mjs`。

### 13.1 纯 UI（令①②③⑤⑥）
- **① 草稿留白**：`#books` placeholder 与「备书」旁 hint 删除（标签副文字一并删）。
- **② 登录缓存条冻结**：关键字 `const L1C_FROZEN = true`（jz1 脚本内，唯一开关）→ 隐藏 `.l1c-bar` + `l1cBoot`/`l1cGate` 首行早退；临时启用位 `?l1c=1`。**panel 三 API 与 `l1-login.mjs` 原样保留**，解冻改一个布尔即可。
- **③ 账号按钮删除**：账号栏整条删除，`acc()` 改取本机服务账号 `L4_ACCS[0]`（D=A/机器1=B/机器C=C）；`ACCS_KNOWN=false → null` → `#go` 禁用 + 生成参数早拒（禁猜账号）；`renderAccRadios` 退化为状态同步；suite 层 `#accWrap` 观察器改盯 `#state`（防 null 观察器抛错）。
- **⑤ 确认框删除恒真**：`#confirm` 及 CSS/监听/说明文案全删；`confirmReal: true` 恒发（L1 与 nb-ingest 同源）；`#go` 判据改 `running || !has || !ACCS_KNOWN`。**panel 侧 `confirm-required` 闸保留**（收到 true 即放行）。
- **⑥ 档id 灰死 + 标签删**：`afId.disabled = true` 恒禁（原仅编辑态锁=新建可改的真 bug）；`#afLabel` 输入删、collect/装载删；acc-sets `validateBSet` 的 `label` 改**可留空**（≤30 字），老档存量值照收。

### 13.2 链默认下拉（令④）
- 常规/NB 单选 + `cidWrap`/`cidWrapNb` 两条档单选条 → **一个 `<select id="chainSel>`**：optgroup「常规」=bid-1+bid-N、optgroup「NB」=nbid-N；某链无自建档给「现行为」项（set=''）。
- 选中即定「链 + 该链所选档」，另一链上次所选档由 `CHAIN_SEL` 记忆；`chain()/accSet()/accSetNb()` 改读该 select + 记忆位；`renderCidBar` 保留为 `renderChainSel` 的兼容别名（loadAccSets/saveSet/delSet 调用点零改动）。
- **B·常规「必选无缺省」保留**：B 的常规分组首项=占位「— 选档模板 —」（set=''），服务端 `acc-set-required` 门不动；A 自动落 bid-1（旧行为）、C 不随请求体发 accSet（旧行为）。行级「链」列不动。

### 13.3 档表单（令⑧⑨⑫）
- **⑧ 重排**：档头栏 → **巨量/创量账密+登录测试** → 回传充值说明 → 平台输入(点众…) → 账户池 → 池用法 → **创量策略模板** → 保存栏。⚠️ `data-systest` 的事件委托由 `#afPlats` 上提到 `#accSetForm`（否则移出后按钮失灵）；suite 层 `#accSetForm>.bar` 仍取第一条=档头栏，零影响。
- **⑨ 刷新按钮后移 + 点众小程序整删**：各平台「刷新回传/充值」从标题栏移到**小程序行之后**（`.af-probe-row`，8 平台统一含九州）。**点众（2026-11-17 作者令⑨ + 同日补令「点众小程序行删除、刷新小程序删除，点众账号就可以区分小程序，不用绑定」）**：账号→小程序行、只读小程序行、`afBindAcct`（绑定探针）、`data-acctprobe` 委托**全删** → 点众块=「槽A/槽B 账密行 → 刷新回传/充值 → 双槽回传/充值下拉」；`afCollectIntoDraft` 顶层 `account` 由槽账号推导（槽A 优先）供探针身份门控、**并 `delete miniapp`**（不绑定，存量值随保存清掉，运行期回落跑手/配置现值）；门控 `btn()` 点众改看槽账号；服务端探针带 `loginAccounts/loginPasswords` 分槽核验；acc-sets `validatePlats` 点众的 **account/miniapp 同生共死两闸删除**（account 叶值+credErr 照旧）。
- **⑫ 新建档回传/充值清空**：`afBasePlats` 不再带配置底稿的 callback/recharge（含点众双槽）→ 下拉落「无候选——点刷新候选」逼探针选择；小程序/appType 照旧带；**编辑档走档内值零变化**。

### 13.4 入库分支（令⑦，作者裁决「按档开关·全账号生效」）
- **校验**：`validateBSet` **libId 恒必填**（推翻 11-14「libIn=false → 须留空」）；UI `afLibInSync` 不再置灰清空，placeholder 改「必填（是/否入库都要）」。
- **保存前探针**：`accSetSaveProbes` ③ 由「仅 wantLib 才跑」改**恒跑 products 探针**（用已 prelogin 的创量账户/口）→ 0 行或库不存在 = `probe-lib-empty` 拒存「商品库ID …不存在或为空——请核对创量商品库ID」；std 链照写档分商品表，NB 只验不写。
- **L2 分支**：jz1 `sendToL4Inner` 判据改「行级档 `libIn===true` → 走巨量入库两段式；false → 跳过直送 L4（L4 商品×抖音号轮换）；无档/bid-1/注册表未载入 → 沿旧判据（A/C·NB 入、其余不入）零变化」；nb-ingest/nb-verify 请求体加 `accSet`，**批查分组键改 `账号|档`**（不同档=不同库）。
- **panel 侧**：`nbIngest`/`nbVerify` 账号闸由「仅 A/C」放宽为 **A/B/C**；目标库=档 `libId`（`OCEAN_LIB` 覆盖、不注 `OCEAN_LIB_NAME` 走「显式给定即放行」口径）；组织号 NB 档→`cfg.nbEbpId`、常规档→`cfg.ebpid`；端口 `cfg.nbPort` 缺省时按账号取（C=9368、B=9287、A=9286）；`OCEAN_PRICE_TIER=超超小` 仅 NB 链（常规档=跑手缺省常规定价）。
- **L4 商品口径（作者裁决）**：档 `libIn=是` 且行带入库回执 `productId` → `combo.alloc` 走 `noProductTable` 档=**商品=入库书行 1:1 直选、只轮抖音号**（不读商品表不占格）；`libIn=否` → **商品×抖音号双轴轮换**（读档库商品表）；无档/bid-1 现行为零变化；`ing1to1` 时跳过「档分表缺失」fail-loud（直选不读表）。

### 13.5 登录/探针一致性（令⑩⑪，根因 RCA）
- **根因**：探针 `accSetProbePlat` 只读真口现有会话候选，**所填账密全程未参与登录**；身份核验 `whoamiGate` 是「空锚首验放行 + 番茄/凤凰豁免」→ 账密输错照样出候选。
- **⑪ 探针前置登录段**（作者裁决「真口接管·掉登才重登+身份直比」）：新增 `accSetProbeLogin()`——五家密码平台（点众/七猫/知乎/番茄/掌阅）读候选前先跑平台既有登录例程，凭据=表单所填账密（注入位 `L1_LOGIN_ACCOUNT/L1_LOGIN_PASSWORD` → `bSetLoginCred` 单点覆盖 + `login-heal` CLI 覆盖；点众分槽 `DZ_SLOT_PROBE`+`DZ_USER/DZ_PASS` 兼验归属）；**例程不过 → `closeHeaded()` 关有头（headed→headless，关不掉→down）+ `login-failed`「账号或密码错误…有头窗已关闭，请重新输入账号密码」，不留窗手登**；九州/凤凰/边锋与未填密码 → 跳过（各自口径零变化）；`L1_PROBE_ALLOW!==1` 也跳过（Mac 禁跑手红线）。
- **⑩ 保存前登录段**：`accSetPreLogin` 记账本次有头拉起的口，任一步失败先 `closeHeaded()` 再回错误，错误尾统一附「账号或密码错误…请重新输入账号密码」。
- **⑩ 测试登录按钮**：`cred-login-test.mjs` launch-fail 分支补 `cleanup()`（原漏杀 scratch 有头窗）；前端失败文案统一「账号或密码错误（scratch 窗已关）——请重新输入账号密码」（平台行 + 巨量/创量两处）。
- **身份直比**：`whoamiGate` 不动（边锋同源直比 / 读不到身份=拒探 / 锚不符=拒探 / 番茄凤凰豁免）。**已知残余**：真口已登录且账号意图未变时不重登 → 「账号对、密码错」测不出（作者选档时已知，要真验密码须升「强制重登」档）。

### 13.6 验证
- `node --check`：panel.mjs / acc-sets.mjs / login-heal.mjs / cred-login-test.mjs + jz1 两段 inline script 全绿。
- `runner/acc-sets-selftest.mjs` **49/49**、`runner/tmp/acc-sets-selftest.mjs` **168/168**（两处旧口径断言随令⑥⑦更新：label 可空、libIn=否+libId 空=拒、C 共享 bid-1）。
- 19223/19226 重启冒烟：`/api/l4/state` accs=["B"] ✓、`jz1.html` 200 ✓、`/api/accsets` ✓；零写入负例 `probe` 无账号→`account-required` ✓、`testlogin` 无账密→`missing-creds` ✓、非法平台→`bad-plat` ✓。
- 未跑真写探针（登录段/入库/L4 直选均为真动作，须作者明令后在真批里验）。
