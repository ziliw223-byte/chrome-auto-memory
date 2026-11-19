# chrome-auto-memory 项目架构与技术栈

> 生成日期：2026-10-27
> 本文档基于对仓库的只读勘察整理，不含任何真实凭据值。
> 真源提示：`CLAUDE.md` / `AGENTS.md` 是本项目的「操作手册即架构文档」，口径以两者为准，本文档为其结构化摘要。

---

## 一、项目定位（一句话）

**小说推文投放自动化的操作记忆库 + 执行仓库**：以零第三方依赖的 Node.js (ESM) + 原生 Chrome DevTools Protocol（CDP）驱动数十个 Chrome 实例，在点众 / 宜阅 / 掌阅 Gaia / 七猫 / 知乎 / 番茄 / 边锋 / 九州 8 个小说平台自动建推广链接（L1），经巨量引擎商品上库（L2）、创量平台存投放策略（L4），由自研 HTTP 网关（`gateway.mjs`，端口 9100）做批量调度，最终报表直写飞书多维表格。

整体形态是一个 **「AI 代理驱动的 RPA 工厂」**：AI 主代理负责解析书单与裁决，网关负责调度与校验，跑手负责平台执行，纪律（禁猜值 / exit 即停 / 禁自动重试）被硬编码进网关 400 校验、跑手 exit 码体系与手册文本三层。

---

## 二、技术栈总览

| 层面 | 选型 | 说明 |
|---|---|---|
| 语言 | 纯 JavaScript（ESM，`.mjs`） | 全仓无 Python；主业务无根 `package.json` |
| 运行时 | Node.js ≥ 22（执行机统一 Node 25.8.1，`~/.local/node25/bin/node`） | 依赖原生 `fetch` / `WebSocket` / `child_process`，池子 spawn 一律用 `process.execPath` 防 PATH 漂移 |
| 浏览器自动化 | **手搓 CDP**（原生 WebSocket 连 `http://127.0.0.1:<port>`，`Runtime.evaluate` 页内 fetch、`Network.enable` 抓鉴权头） | **不用 Puppeteer / Playwright** |
| 平台调用 | API 主路 + CDP/UI 兜底双路 | 各跑手均带 `*=0` / `*_DRY` 等零写入逃生位 |
| 网关 | `node:http` 零依赖 HTTP 服务（9100 端口） | Bearer 鉴权（`GW_TOKEN`），`GW_ACCOUNTS` 决定服务的账号端口段 |
| 消息桥接 | 企业微信回调（AES-256-CBC 验签解密）+ 飞书 SDK | `bridge/server.mjs`（9300），唯一 npm 依赖 `@larksuiteoapi/node-sdk` |
| 报表 | 飞书多维表格（`report.mjs` 直写，失败自动退 CSV 兜底） | FG 列强制文本防精度丢失 |
| 组网 | Tailscale MagicDNS + SSH + SSH 隧道 + 哑代理（`chrome-agent.mjs`，127.0.0.1:9300） | Mac 为代码真源，执行机在远程 Windows/WSL |
| 部署 | WSL `/etc/wsl.conf [boot]` → `boot-services-c.sh`；macOS launchd（bridge） | Mac 禁止本地执行业务脚本（红线） |
| 宣传片子项目（独立） | Remotion 4 + React 18 + TypeScript 5.6（`promo/remotion/`） | 与主业务完全独立 |
| 测试 | **无测试框架、无 CI** | 质量手段：跑手内嵌零写入档、冒烟脚本、纯函数内联断言自检、`node --check` |

> 核心结论：技术栈的关键词是 **「Node 22+/25 原生能力（fetch / WebSocket / child_process）+ Chrome DevTools Protocol，业务侧零 npm 依赖」**。

---

## 三、顶层目录结构

| 路径 | 用途 |
|---|---|
| `runner/` | **核心执行层**：网关、跑手、池、端口管理、报表脚本（37 个顶层 `.mjs`，约 1.55 万行） |
| `runner/tmp/` | 运行时工件区（约 1559 个文件）：任务台账 `gw-tasks-<batchId>.json`、handoff 契约、探针/补跑脚本、鉴权缓存（**同步禁传**） |
| `runner/admin/` | 跑书工作台**管理端**多面板 HTML（配 `admin.mjs`，端口 19224） |
| `runner/panel/` | 跑书工作台**操作端**（`panel.mjs`，端口 19223；九州旧人工交接时代产物，部分已退役） |
| `runner/assets/` | 静态素材（番茄付费节点 CSV、商品图片等） |
| `bridge/` | **企微/飞书桥接层**：企微回调服务器 + 飞书 SDK 调用（报告推群凭据从这读） |
| `memories/` | **平台记忆库**（16 个 md，约 2400 行）：逐平台/双账号 AB/策划模式经验文档，按需查阅 |
| `docs/` | 设计/计划文档（含本文档） |
| `logs/` | 跑手截图、网关日志、JSON 日志（**同步禁传**） |
| `snippets/` | 页面内 JS 片段（宜阅登录、生成推广链接等） |
| `promo/` | 项目宣传片（Remotion + React/TS，含成片 mp4、分镜、配音） |
| `.*-profile/`（约 50 个隐藏目录） | **Chrome 用户数据目录**：按平台/账号/池实例命名，登录态全持久化于此 |
| `AGENTS.md` / `CLAUDE.md` | 执行代理入口手册（V3 批量流程、服务菜单、硬纪律、平台命令表——事实上的运维架构文档） |
| `start-gw-c.sh` / `boot-services-c.sh` | 机器C（C 账号）启动脚本与 WSL 开机自启脚本的 Mac 侧真源（2026-11-08 起 boot-services-c.sh=C 机 panel+jz1+L1 口自启，网关行随 RULES.md 退役） |
| `runner/config*.json` | 各平台各账号凭据（chmod 600，**禁读禁打印**） |

---

## 四、核心模块与调用关系

### 4.1 网关（调度面）— `runner/gateway.mjs`（1978 行，全仓最大）

- 零依赖 `node:http` 服务，端口 **9100**，`GW_BIND` + `GW_TOKEN` Bearer 鉴权（漏带 header = 401）；`GW_ACCOUNTS=A[,B][,C][,D]` 决定本机服务哪些账号端口段，跨账号混批返回 400 `account-not-served`。
- 接口（头注释即 API 文档）：
  - `GET /health` — 探活 + 在途批
  - `POST /task/submit-batch` — 幂等提交批次
  - `GET /task/batch-wait` — 15s tick 长轮询
  - `GET /task/batch-summary` — 快照/收口（`stage4Wait`）
  - `POST /batch/verify` / `POST /batch/preflight`（端口预检 + ensurePort 自动拉起）/ `POST /ports/close`
- 执行方式：`runChild(spawn)` 子进程调跑手 —— `runL1`（spawn 平台跑手，命令规格白名单）→ `runL2`（spawn `ocean-add.mjs`）→ `doVerify`（spawn `ocean-verify.mjs`）→ `runStage4`（异步：`path-fetch.mjs` 补 promoteUrl → `cl-stage4-pool.mjs` 并行 `cl-run4.mjs`）。
- 持久化：`runner/tmp/gw-tasks-<batchId>.json`（报告与校验的真值源）。
- 端口生命周期：常驻 12 口 60s 巡检保活、按需口 preflight 拉起/批末真关、uptime>8h 无批空闲轮换。

#### 4.1.1 任务状态机（9 态；真源 `gateway.mjs` L293 / recover L1523）

```
pending ─→ wait-l1 ─→ running-l1 ─→ wait-l2 ─→ running-l2 ─→ await-verify ─→ success
              ↑            │            │           │              │        (phase=verified)
              │            │            │           │              │
              │            │            │           │              └─ verify-miss → failed ★
              │            │            │           │
              │            │            │           └─ 正常入库失败/超时 → failed ★
              │            │            │
              │            │            └─ nb 链：同批 std 兄弟已 await-verify/success
              │            │               → 跳过 running-l2 直达 await-verify
              │            │
              │            └─ 超时/exit/output-parse-fail → failed ★
              │              （网关重启 recover 亦打成 failed ★，禁自动重跑）
              │
              └─ wait-l1 / wait-l2 无超时，可无限排队（下轮 schedule 再试）

番茄 NB 整行 ──→ skipped ★（终态，永不派单）
★ = 终态：success | failed | skipped
```

| state | 含义 | 落盘 phase（典型） | 终态 |
|---|---|---|---|
| `pending` | 已提交未入调度 | — | 否 |
| `wait-l1` | 排队等 L1 锁组槽位 | `l1-queued` | 否 |
| `running-l1` | L1 跑手子进程在跑 | `l1` / `l1-pool` | 否 |
| `wait-l2` | L1 成功，等 L2 信号量 | `l2-queued` | 否 |
| `running-l2` | ocean-add 在跑 | `l2` | 否 |
| `await-verify` | L2 完成（或 nb 复用），批末统一回查 | `l2-done` / `verify-queued` / `l2-reused` | 否（`isSettled` 计入） |
| `success` | verify 通过 | **`verified`**（注：`verified` 是 phase 不是 state） | 是 |
| `failed` | 任一段失败/超时/重启中断 | `l1`/`l2`/`verify`/`recover`/… | 是 |
| `skipped` | 番茄 NB 整行跳过（2026-10-24） | — | 是 |

**nb 链特殊迁移**（`runL2` L1002–1098）：`chain=nb` 进入 `wait-l2` 时——同批有 `-std` 兄弟且已 `await-verify/success` → 直接推进 `await-verify`（不重复入库）；std `failed` → 同失败；等兄弟 180s 超时 → `failed`（`l2:std-sibling-timeout`）；无 std 入口（单组 `NB` 不拆链）→ 照常入库。

**重启恢复**（`recover` L1523）：仅 `running-l1|running-l2` → `failed`（`gateway-restart:… 禁自动重跑`）；`wait-l1|wait-l2` 磁盘态保留，schedule 下轮重派。

#### 4.1.2 并发约束叠加规则（真源 `canAcquireInGroup` L344–350）

三约束是 **AND**，不是「谁优先」：

```js
// 放行条件（伪代码 = 源码语义逐字对应）
canAcquireInGroup(gKey):
  return platformSlots[gKey].running < slotGroups[gKey].maxSlot        // ① 组内 maxSlot
      && globalRunning + (slotGroups[gKey].cost || 1) <= GLOBAL_MAX_PARALLEL; // ② 全局硬上限（含 cost 加权）
```

1. **锁组映射**（`acctKey`/`slotGroupOf` L153–165）：`platform×account → gKey`。宜阅+Gaia 共用 `zhangyue`（同 9223 互斥）；B/C/D 账号 = `<组名>-B/C/D` 独立组并行；未知 runner 掉 `default`→映射 `dz`。
2. **AND 语义**：maxSlot 与全局上限**同时满足**才 `acquire`；任一不满足 → 任务留在 `wait-l1`，下轮 `schedule()` 再试。**无优先级裁决、无抢占、无饿死保护**（单平台大批时靠 `GLOBAL_MAX_PARALLEL=8 > 各组 maxSlot` 防跨平台互饿）。
3. **cost 加权**：普通任务 cost=1；`yypool`/`qmpool` 可配 `GW_*_POOL_COST`（缺省 1=可混跑，`=3`=独占全局）。
4. **L2 独立信号量**：`l2Busy.size < GW_L2_SLOTS`（缺省 2，L547）——**不在**上面三约束内。
5. **池互斥**（L556–558）：`yypool` 与 `qmpool` 同刻只允许 1 池派发（防 6 实例撞运存红线）；`nb` 链不进池。

锁文件 `tmp/gw-locks/l1-<gKey>.lock` **仅诊断用**，真信号量=内存计数器 `platformSlots[].running` + `globalRunning`；`GW_L1_TTL=1200s` 只用于僵尸锁清扫（L329），不是排队超时。

#### 4.1.3 等待与超时（回答「wait-l1 超时后如何回退」）

| 阶段 | 有无超时 | 超时后果 |
|---|---|---|
| `wait-l1` / `wait-l2` | **无** | 可无限排队；调用方（batch-wait / stage4Wait）到点自行放弃轮询，任务态不变 |
| `running-l1` | 有（按平台 `platformTimeout`，300–600s） | 强杀进程树 → `failed`（`timeout:L1`） |
| `running-l2` | 有（`GW_L2_TIMEOUT=900`） | 同上 → `failed`（`timeout:L2`） |
| nb 等 std 兄弟 | 有（180s，90×2s） | `failed`（`l2:std-sibling-timeout`） |
| verify 假阴性退避 | 有（4 轮共 ~34min） | 仍 miss → `failed`（`verify-miss`） |

**结论：不存在「wait-l1 超时回退」——排队态永不自杀。** 僵尸风险由「running-* 超时熔断 + 重启 recover + 锁 TTL 清扫」三层兜住；排队饿死风险由「全局上限 > 单组 maxSlot + release 时唤醒全部组 waiters」缓解。

#### 4.1.4 典型并发时序（一图速览）

```
时刻 T0：点众A×2 + 知乎A×1 同刻 wait-l1；全局上限 8，dz.maxSlot=3，zh.maxSlot=4
  → 三本同时 canAcquire 通过 → running-l1 ×3（globalRunning=3）
时刻 T1：再来点众A×1
  → dz.running(2)<3 且 3+1<=8 → 放行（globalRunning=4）
时刻 T2：再来点众A×5
  → 此刻 dz.running(3) 已达 maxSlot=3 → 5 本全部 wait-l1（AND：maxSlot 不满足即不放行，不看全局 4+1<=8）
时刻 T3：某点众 running-l1 结束 releaseL1
  → dz.running=2 → 唤醒全部组 waiters → 按 waiting[] FIFO 补 1 本进 running-l1
```

L2 流水线与 L1 并行：`wait-l2` 任务抢 `l2Slots=2`，与 L1 槽位互不占用。

### 4.2 跑手（L1 层，一平台一个）

| 平台 | 文件 | 技术路线 |
|---|---|---|
| 点众 | `dz-run1.mjs`（1060 行） | API 主路（36 字段纯 HTTP POST 建链）+ CDP 兜底 |
| 七猫 | `qm-run1.mjs`（919 行） | 页面内签名 API 直调 + CDP；`qm-env.mjs`/`qm-link.mjs` 抓鉴权 |
| 掌阅 Gaia | `gaia-run1.mjs`（708 行） | open_api 全 API |
| 宜阅 | `run.mjs`（UI 旧路）/ `yy-api.mjs`（API 主路，401 自动重登） | CDP + fetch |
| 知乎 | `zh-api.mjs`（406 行） | 页内 fetch（Cookie 天然带上） |
| 番茄 | `fq-api3.mjs`（2026-11-10 切档·真纯 fetch 零口并行，jz1 番茄 3 路）/ `fq-create1.mjs`（DOM 档·逃生位 `FQ_RUNNER=fq-create1`）/ `fq-api.mjs`（旧零写入采集） | 纯 node fetch（本地签名+profile cookie） |
| 边锋 | `sw-api.mjs`（290 行） | CDP `Network.enable` 捕 token → 纯 node fetch（token 禁打印禁落盘） |
| 九州 | `jz-api.mjs`（247 行） | **纯 HTTP 无浏览器**：SSO 换 token → 身份核验 → 查书 → 建链 → 回查裁决 |
| 视频剪辑（独立） | `tt-run5.mjs`（ttclip，9231） | 五阶段剪辑 |

**公共底座**：

- `account.mjs`（429 行）：**账号/档位/端口/profile/模板单一真源**——A/B/C/D 端口偏移 0/40/80/120、TIER 档位（缺省一类）、E 段变体、`L1_NB_TPL`/`CL_TPL`/`MINIAPP` 模板表、`START` 启动规格。
- `nc.mjs`（141 行纯函数）：命名码截断 `ncBook`、策略关键词归一 `normClTag`、变体表 `CL_VARIANTS`/冻结 `CL_VARIANTS_OFF`、两链拆分 `splitChainBooks`。
- `ensure-port.mjs`：probe + 按规格拉起 Chrome + B profile 自动克隆。
- `chrome-ctl.mjs` / `chrome-agent.mjs`：Chrome 生命周期本地 / 远端哑代理分流。

### 4.3 L2 / L4 与池

- **L2 巨量入库**：`ocean-add.mjs`（390 行，端口 9286/9287）+ `ocean-login.mjs`（分库 `tmp/ocean-env-t1[-b].json`，ebpid + libId 双硬校验）+ `ocean-verify.mjs`（126 行按名回查）。
- **L4 创量存策略**：`cl-run4.mjs`（1072 行，页内 fetch VAR → 存为新策略）+ `cl-stage4-pool.mjs`（443 行，按「书 × 变体」分身并行，池端口 9225/9236-9239/9276-9279）+ `path-fetch.mjs`（356 行，promoteUrl 缺失补数，七猫 5 本/批分批）。
- **L1 聚合池**：`qm-pool.mjs`（9244-9246）/ `yy-pool.mjs`（9241-9243，现缺省关）/ `l1-pool.mjs`（9255-9259）/ `zy-pool.mjs`。
- **报表**：`report.mjs`（430 行，见 §5）。

### 4.4 管理端与桥接

- `admin.mjs`（691 行，19224）：聚合三侧网关健康 `/api/health/all`、反代网关 `/api/gw/:side/*`（Bearer 只在服务端内存持有）、白名单 spawn 跑手、`config*.json` 掩码写入（密码只写不读）。
- `bridge/server.mjs`（367 行，9300）：企微回调（AES-256-CBC 验签解密、msgid 幂等、关键词路由）→ `run-agent.mjs` 调执行链路；`feishu.mjs`/`push.mjs`/`tone.mjs`（话术）。**bridge 不复刻跑手流程，查进度永远以网关 9100 为真源。**

### 4.5 协议小结

| 关系 | 协议 |
|---|---|
| 主代理/子代理 ↔ 网关 | HTTP + Bearer（`curl -H @~/.config/opencode/gw-header[-d].txt`） |
| 网关 ↔ 跑手 | 子进程 spawn + **stdout 单行中文 JSON 契约**（日志禁混 stdout，否则 `output-parse-fail`；**排障**→ `docs/TROUBLESHOOTING.md` §4） |
| 跑手 ↔ 平台 | CDP WebSocket（`127.0.0.1:<port>`）+ 页内 fetch / node 侧纯 HTTP |
| 机器 ↔ 机器 | SSH + SSH 隧道 + 哑代理 HTTP（9300）；改码同步用 scp |

---

## 五、数据流（书单 → 回执）

```
作者发书单（《书名》· 平台X · 账号A|B · 策略标签 [ls:前缀]）
 → 主代理解析/去重/口语标签归一（nc.mjs 口径）
 → 按账号拆批（A→电脑D网关、B/C→机器1 WSL 网关，batchId=batch-YYYYMMDD-HHMM 查重）
 → POST /batch/preflight（按 account.mjs 算全链端口 L1+ocean+cl，逐口 probe，DOWN 自动 ensure-port 拉起）
 → 主代理亲跑 batch-runner.mjs `--phase submit`（仅 curl，秒级，网关锚点确认批存在；2026-10-31 起 submit/wait 均不再派薄壳子代理）：
    POST /task/submit-batch（l1 命令表规格逐本透传；网关 splitChainBooks 拆 std/nb 两链、tag/tier 白名单校验，错=400 停问）
 → 网关状态机：
    L1    = spawn 平台跑手（dz-run1/yy-api/gaia-run1/qm-run1/zh-api/fq-create1/sw-api/jz-api）
            → stdout 契约 JSON：{命名码, 推广ID(FG), 推广链接, 首个付费章, 标号, 男女频}
    L2    = spawn ocean-add.mjs（巨量商品行入库，SKIP_CHECK=1 保存即退）
    verify= spawn ocean-verify.mjs（批末按名统一回查）
    L4(异步)= path-fetch.mjs 补 promoteUrl → cl-stage4-pool.mjs 按变体分身 → cl-run4.mjs 创量存策略
 → 主代理后台进程跑 `--phase wait`（batch-wait 预算轮询 `--maxWait` 缺省 5400s + 幂等短路 + wait 锁 + waitlog；回执=进程真实输出）→ POST /batch/verify → GET /task/batch-summary?stage4Wait=600&autoClose=1 → 主代理 `--phase audit` 三证收口（`--out`↔网关 batchId/total/成败/verify）；排障 `--phase status` 全息只读快照
 → 主代理 SSH 到执行机跑 node runner/report.mjs <batchId> --expect "<全书名集合>" --push
    → 读同机 gw-tasks-<batchId>.json → 撞批/书名集合校验（exit 2/3 不产表）
    → 直写飞书多维表格「跑书账单」15 列
    → 自动推飞书工作群恒 1 条（统计行 + 表格 URL；写表失败自动退 csv 兜底）
 → 主代理聊天只贴精简表（书名/FG/strategyId/成败 + 表格 URL）；失败条目全文呈报待作者裁决，禁自动重跑
```

飞书账单 15 列：batchId / 书名 / 账号 / 档位 / 策略标签 / 平台 / 结果 / 命名码 / FG / 推广链接 / 推广参数 / strategyId / phase / errorMsg / 写入时间。

---

## 六、配置与记忆体系（仅描述结构，不含密钥值）

- **入口文档**：`CLAUDE.md`（§0 开工指引、§1 服务菜单、§2 硬纪律、§3 置顶规则）+ `AGENTS.md`（红线护栏、V3 批量模式全流程、平台命令表）；两者纳入三端 md5 同步清单。
- **排障入口**：`docs/TROUBLESHOOTING.md`（2026-10-28 建）——快速分诊表 + 七族决策树（网关 / 端口 / L1 exit 码 / output-parse-fail / L4 池 / 双端同步 / 登录态），只做「症状 → 判据 → 指针」，坑细则以 `memories/*.md` 为真源；维护规则见该文件文末。
- **平台记忆**：`memories/*.md`——点众/宜阅/掌阅Gaia/七猫/知乎/番茄/边锋/九州/巨量引擎/创量平台/双账号AB/账号C平台参数/跑书工作台/视频剪辑平台/策划模式 + `_template.md`（模板含：任务描述/前置条件/步骤列表/坑与经验/失败处理/授权标注）。
- **凭据存放**（chmod 600；纪律 = 禁读内容、禁打印、禁写入任何文档）：
  - `runner/config-<平台>[-b|-c|-d][-t1|-t1b].json`（逐平台逐账号）
  - `runner/config-report.json`（飞书 appToken/tableId/chatId）；`bridge/config.json`（飞书 appId/secret、企微 corpId/token/AESKey，有空值模板 `config.example.json`）
  - 网关鉴权头文件：`~/.config/opencode/gw-header.txt`（机器1）/ `gw-header-d.txt`（电脑D）；`GW_TOKEN` 以 env 形式由 `start-gw.sh` 注入、服务端内存持有
  - 运行时鉴权缓存/分库：`runner/tmp/ocean-env[-b/-c/-t1].json`、`tmp/qm-env*.json`、点众 cookie 缓存、边锋 token 缓存（判龄复用，401 自动回落页内重取并回写）
  - 浏览器 profile 目录本身即登录态载体（cookie 持久化于 `.*-profile/`，关实例不丢；创量进程级会话 cookie 例外）
- **Chrome 端口规划**（`account.mjs START` 真源）：常驻 11 口（9223 zhangyue / 9225 创量 / 9228-9229 点众 / 9230 七猫 / 9232 知乎 / 9233 边锋 / 9234 番茄 / 9250 九州B / 9272 / 9274；**9224 二类巨量口 2026-11-02 清二类除名，代码 `RESIDENT_A`/`START[9224]` 仍残留未动码**）；B 段 = A+40、C 段 = A+80（跑在机器2 哑代理后）、D 段 = A+120；一类档巨量 9286/9287；按需口与池口见 §4.3。

---

## 七、测试 / 部署 / 双端同步

### 测试
无测试框架、无 CI。质量手段五件套：
1. 跑手内嵌零写入档（`*_NO_SUBMIT` / `*_DRY` / `*_TEST` / `SW_TEST` / `JZ_NO_SUBMIT` / `FQ_DRY` 等）
2. 冒烟脚本（`cl-api-smoke.mjs` / `tt-api-smoke.mjs`）
3. 纯函数内联断言自检（`nc.mjs` 口径自检 34/34、回归 27/27）
4. `node --check` 语法检查
5. 补跑脚本 `--dry` 先行 + 幂等回验（`runner/tmp/backfill-*.mjs` 系列）

### 部署
- 执行机全在远程（Windows/WSL），Mac 只当代码真源，**禁止本地执行**（红线 7）。
- WSL 侧：`start-gw.sh`（export node25 PATH、`GW_PORT=9100`、`GW_BIND=0.0.0.0`、`GW_TOKEN`、`GW_ACCOUNTS`、`DISPLAY=:0` 后 `exec node runner/gateway.mjs`）+ `/etc/wsl.conf [boot] command → boot-services-c.sh`（tailscaled 幂等拉起 + 以普通用户身份 nohup 网关）。
- macOS 侧：bridge 有 launchd 描述文件 `bridge/com.wzl.chrome-auto-memory-bridge.plist`。
- 跨机远端 Chrome：`tunnel-m2.sh`（SSH 隧道）+ `chrome-agent.mjs` 哑代理（仅听 `127.0.0.1:9300`，可选 Bearer）。

### 双端同步（双端 md5 铁律；2026-11-16 起，原四端缩双端）
- **默认同步集 = 双端** = Mac 真源（仓根 `chrome-auto-memory`）/ 机器1 WSL `lenovo@100.124.192.63:~/chrome-auto-memory`；机器上改的必须先回流 Mac 再推（并集合并，禁单向覆盖）。**电脑D `zilong@100.100.254.125:~/chrome-auto-memory`、机器C `desktop-30evfln:~/chrome-auto-memory` = 按需端**：仅业务涉及时停下问作者、明令才选择性同步（推前过 `sync-overwrite-guard`、先 diff 判方向、推完单独核该机并单独报一行），未明令禁推 D/C、不做切前全量对齐。**禁同步**：`runner/tmp/`、`cl-strategy-ledger.json` / `cl-stage4.json`（各机台账互推 = 串账）、`logs/`、浏览器 profile、`node_modules/`、`._*`。
- `runner/sync-manifest.sh` 双端各跑比对 md5，不一致必须为 0；**`docs/` 不在受管清单**，改动仍须 scp 对齐并单独 md5 比对。
- 条件分支：改 `runner/*.mjs` → 双端 `node --check`；改 `gateway.mjs` → 重启步骤随 2026-11-05 网关停用令跳过；改 `report.mjs` → 执行机 `report.mjs <batchId> --no-write` 冒烟（Mac 禁本地执行）。
- **一次改动完整收尾 checklist（编号步骤 1..10 + 验收 + 回执句）唯一真源 = skill `three-device-sync`（`~/.opencode/skills/three-device-sync/SKILL.md`）**；本节只留架构摘要，不复述步骤。

---

## 八、代码规模概览

| 维度 | 数量 |
|---|---|
| `runner/` 顶层 `.mjs` | 37 个文件，约 15,511 行；最大 `gateway.mjs` 1978 行，其次 `cl-run4.mjs` 1072、`dz-run1.mjs` 1060、`qm-run1.mjs` 919、`fq-create1.mjs` 719、`gaia-run1.mjs` 708、`admin.mjs` 691；最小 `nc.mjs` 141（命名/变体规则真源） |
| `bridge/` | 8 个 `.mjs`，约 1,387 行（`server.mjs` 367 最大） |
| 全仓 `.mjs` | 493 个（含 `runner/tmp/` 大量探针/补跑/交接脚本） |
| `memories/` | 16 个 md，约 2,425 行 |
| `runner/tmp/` | 约 1,559 个运行时文件（数据非源码） |
| `logs/` | 180 个文件 |
| 全仓 `.md` / 数据 `.json` | 39 个 md / 约 6,174 个 json（多为台账/日志工件） |
| Chrome profile 目录 | 约 50 个隐藏目录（登录态数据，体积大头） |
| `promo/remotion` | 独立 TS/React 宣传片子项目（源码 ~10 个 tsx/ts） |

---

## 九、架构总览图（文字版）

```
┌─────────────────────────── AI 主代理（Mac，OpenCode）────────────────────────────┐
│  解析书单 → 拆批 → preflight → 派 batch-runner 子代理 → 轮询收口 → report → 呈报  │
└──────────────┬───────────────────────────────────────────────────────────────────┘
               │ HTTP + Bearer（gw-header.txt / gw-header-d.txt）
     ┌─────────┴──────────┐                    ┌──────────────────┐
     ▼                    ▼                    ▼                  ▼
 机器1 WSL 网关 9100   电脑D 网关 9100     机器2 哑代理 9300   bridge 9300（企微/飞书）
 (账号 B/C 端口段)      (账号 A 端口段)     (C 段远端 Chrome)   ↓ 关键词路由→run-agent
     │ spawn + stdout JSON 契约
     ├─ L1 平台跑手（dz/yy/gaia/qm/zh/fq/sw/jz × 各自 Chrome 端口 + profile）
     ├─ L2 ocean-add / ocean-verify（巨量 9286/9287）
     └─ L4 path-fetch → cl-stage4-pool → cl-run4（创量 9225/9236-9239/9276-9279）
               │
               ▼
  runner/tmp/gw-tasks-<batchId>.json → report.mjs → 飞书多维表格 + 工作群推送
```

---

## 十、写给维护者的注意事项

1. **第一真源是手册**：`AGENTS.md` + `CLAUDE.md` 合计数千行，含大量「作者令 + 日期」的口径迭代史（同日多次改版、旧口径标注「仅作史实」）。改架构前先读这两份。
2. **零依赖是设计而非疏忽**：不要随手给主业务加 npm 依赖；「技术栈」永远应强调 Node 原生能力 + CDP。
3. **纪律即架构**：exit 码体系（exit 2/3 = 停问不产表）、stdout 单行 JSON 契约、网关 400 白名单校验，都是防 AI 代理「假跑/猜值」的结构性设计，破坏它们等同于破坏架构。
4. **Mac 禁执行、双端同步铁律**：任何 `runner/*.mjs` 改动都必须过「Mac 真源 → 回流 → 双端 md5 一致 → 双端 `node --check`」闭环（电脑D/机器C 仅按需、经作者明令才同步）。
5. **敏感信息模式**：网关 Bearer token 由 `start-gw.sh` env 注入、`admin.mjs` 服务端内存持有并正则解析——文档与日志中只可描述此模式，永不复述值。
