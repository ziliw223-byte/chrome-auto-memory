# 术语表（GLOSSARY）

> 建立 2026-10-28。写给**新维护者**（新会话执行 agent / 人类协作者）的最小词表。
> 每条 = 一句话释义 + 指针真源；口径冲突时以 `CLAUDE.md` / `AGENTS.md` 为准，本文件禁复述长史实。
> 相关文档：`docs/ARCHITECTURE.md`（结构摘要）、`docs/TROUBLESHOOTING.md`（排障分诊）。

---

## A. 全链与调度

| 术语 | 一句话释义 | 指针 |
|---|---|---|
| **L1 / L2 / L4** | V3 四段执行编号（**无 L3**，三阶段已废）：L1=平台建推广链接，L2=巨量商品入库，L4=创量存投放策略；中间 `verify` 批末回查不算编号段 | `docs/ARCHITECTURE.md` 全链；`runner/gateway.mjs` |
| **nb 链 / std 链** | 书单标 `NB+常规+橙子` 时一书拆两任务：`<taskId>-std`（常规链）+ `<taskId>-nb`（NB 链）；nb 不重复入库、复用 std 的 L2 结果；nb 的 E 段恒 `超超小` | `AGENTS.md` V3 两链拆分；`runner/nc.mjs` `splitChainBooks` |
| **变体（variant）** | 策略关键词 → 一书出 1~N 条创量策略（常规 1 条／NB 1 条；橙子现冻结不出） | `runner/nc.mjs` `clVariants` |
| **橙子冻结** | 含「橙子」旧词照收不报错，但不建橙子策略；解冻=作者明令后清空 `CL_VARIANTS_OFF`（`CL_VARIANTS` 与模板条目原样保留） | `runner/nc.mjs` `CL_VARIANTS_OFF`；`AGENTS.md` 策略关键词口径 |
| **L4 池 / 池分身** | 按「书×变体」展开成 N 个执行单元分进程并行存策略（`cl-stage4-pool` → `cl-run4`）；部分成功=该本 failed，禁 resume 自动补跑 | `runner/cl-stage4-pool.mjs`；`docs/ARCHITECTURE.md` |
| **锁组** | 网关并行调度单位 `platform×account`（B 账号独立为 `<组名>-B`） | `runner/gateway.mjs` |

## B. 字段与命名

| 术语 | 一句话释义 | 指针 |
|---|---|---|
| **命名码** | 内部主键六段 `【T主体-B书8字-P平台-PF档-E支付档-FG推广ID】`；**仅截命名码**（2026-11-05 起创量策略名改用书名全称），L2/verify/交接仍用完整书名 | `runner/account.mjs`；`AGENTS.md` B 段口径 |
| **FG 列** | 平台推广链接 ID（各平台字段不同：知乎 `ad_link_id`、九州 `link_id` 等）；报表中**强制文本**列，因 FG 是 19 位长数字，double 列会丢精度 | `runner/report.mjs` FG 列 |
| **promoteUrl** | 任务/契约里的推广链接路径（通常 `pages/…` 小程序路径），L4 建策略所需 autoPath/autoParams 来源；为空则 L4 前先 `path-fetch` 补数 | `runner/gateway.mjs`；`runner/path-fetch.mjs` |
| **strategyId** | 创量侧策略主键；L4 `strategySave` 后按名回查落任务 `l4.strategyId`、台账与报表；一书多变体=全部 id 逗号拼接 | `runner/cl-run4.mjs`；`runner/report.mjs` |
| **E 段变体** | 命名码支付档之一（`E微大`/`E抖小`/`E超超小` 等），由账号×档位×链路 `edan()` 产出，兼作渠道名前缀与建链备注 | `runner/account.mjs` `edan()` |

## C. 账号与端口

| 术语 | 一句话释义 | 指针 |
|---|---|---|
| **档位 TIER** | 与 ACCOUNT(A/B/C/D) 正交的第二根轴：`TIER=1` 一类（缺省）；一类=巨量账号 `yifen7287`+组织 `EBPID_T1`+商品库 `LIB_ID_T1`+新创量模板主体，平台账号/profile 沿用；C 不分档。**档位字段 2026-10-24 已下线，书单不写档位** | `runner/account.mjs`；`AGENTS.md` tier 口径 |
| **常驻口 / 按需口** | 常驻 12 口由网关 60s 巡检保活（DOWN=异常）；按需 15 口由 preflight 拉起、批末 `/ports/close` 关闭（平时 DOWN=正常） | `runner/gateway.mjs`；`AGENTS.md` 端口口径 |
| **预检（preflight）** | 派批前 `POST /batch/preflight`：按平台+账号算全链端口 → 只读 probe → DOWN 自动 `ensurePort`；三分支=全就绪可派／autoStarted 照派但列出／failed 停问 | `AGENTS.md` V3 第 2 步；`runner/gateway.mjs` |
| **ensurePort** | `ensure-port.mjs` 导出：查 `START` 规格 → probe → 缺 profile 按段克隆 → spawn Chrome → 等就绪 ≤30s；**Chrome 只准由此拉起（禁手搓）** | `runner/ensure-port.mjs` |
| **哑代理** | 部署在代跑机上的 Chrome 生命周期转发器 `chrome-agent.mjs`（听 127.0.0.1:9300），零业务逻辑只做 spawn/kill/clone/mkdir；**2026-11-08 转正令起退役**（客户机ww 本地直管 Chrome，代码留档） | `runner/chrome-agent.mjs`；`runner/chrome-ctl.mjs` |
| **客户机ww（旧称机器C）** | 第四台客户机=王伟机（`desktop-30evfln`·100.107.49.19·Linux·`~/chrome-auto-memory`·panel 19223·`L4_ACCS=C`·`role=customer`）；2026-11-19 作者令入客户机名册，从此**只称客户机ww、无机器级专项判定**，不在同步集、面板=Mac 客户机最新版（无 C 账号限制） | `RULES.md` §5；skill `customer-machines` 名册 |

## D. 纪律与产物

| 术语 | 一句话释义 | 指针 |
|---|---|---|
| **停问** | 跑手任何非 0 退出 / 网关 400：即停、原文呈报作者、禁重试禁换路救 | `AGENTS.md` 红线 1 |
| **手搓** | 禁绕过 ensure-port 直接拉 Chrome、禁绕过跑手直接操作平台 | `runner/ensure-port.mjs` 头注释 |
| **零写入 / 探针** | `*_DRY` / `*_NO_SUBMIT` / `*_TEST` 等只读档位，不产生平台写入；取证只用零写入档 | `docs/TROUBLESHOOTING.md` §0 |
| **台账（ledger）** | `cl-strategy-ledger.json`，已建策略防重复；**禁跨机同步**（各机台账互推=串账） | `runner/cl-run4.mjs`；`AGENTS.md` 禁同步表 |
| **L1 12h 防重窗** | 所有 L1 平台建链前预检同链名**最新一条**：<12h 复用吐契约（零写入）、≥12h 重新建链（旧链保留）、时间不可解析保守复用；NB/常规按链名（E 段）分键互不相通；2026-11-02 作者令 | `AGENTS.md` 命令表头条目；`runner/l1dup.mjs` |
