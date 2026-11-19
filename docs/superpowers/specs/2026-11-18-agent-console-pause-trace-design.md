# agent-console 暂停/继续 + 子代理全过程抽屉 · 设计

> 2026-11-18 作者拍板（三问三答）：暂停 = **A 阶段边界停**（不杀正在跑的 LLM 调用，可继续）；全过程 = **C 时间线 + 步骤级原始流**；详情形态 = **B 右侧抽屉**。
> 系统边界遵循 `agent-console/README.md` 文首令：**不入 `sync-manifest`、不改 `panel.mjs`、不进 `boot-services`，仅 mac 与机器1 各自部署**。

## 1. 背景与目标

现状（`agent-console/`）：

- `server.mjs` 常驻 19240，`POST /api/task/submit` spawn `engine.mjs`，**同一时刻只允许 1 条线**（409 `engine-running`）。
- `engine.mjs` 7 阶段流水线（指挥/策划/(审计∥提问)/指挥/执行/指挥），每阶段 spawn 一次 `opencode run --agent ac-phase`，**工具硬禁**，一次性进程。
- 阶段间只靠 prompt 传前序产出（`engine.mjs:107-111`），**ctx 只在内存、不落盘**；opencode 原始 part 流在 `runPhase` 解析后即丢（`engine.mjs:151-168`）。
- 看板 5 个子代理 pane 只显示**最新一条**状态（`index.html:411-414`），看不到某个子代理从头到尾做了什么。
- 只有日志「暂停滚动」（`#pause-note`），**没有任务级暂停**。

目标两条：

1. **暂停/继续**：跑批中途能停在阶段边界、零浪费，且断电/重启后仍能继续。
2. **全过程**：看板点开任一子代理，看它负责的全部阶段时间线，每阶段可展开到 opencode 原始步骤流（逐段思考、逐段产出、每步 token）。

## 2. 需求（已拍板）

| # | 需求 | 决策 |
|---|---|---|
| R1 | 暂停语义 | **阶段边界停**：置旗标 → 当前阶段跑完即停，**不杀**正在跑的 `opencode run`；「继续」从**下一阶段**无缝续跑 |
| R2 | 全过程粒度 | **时间线 + 步骤级**：既看该角色全部阶段的状态/思考/产出/token，也能看每阶段原始 part 流 |
| R3 | 详情形态 | **右侧抽屉**（560px，不挡看板，SSE 持续刷新），5 角色可直接切换 |
| R4 | 暂停仅对真实引擎生效 | mock 演示（16s）不提供暂停按钮 |
| R5 | 历史任务可查 | 抽屉顶部任务下拉，可切换 `events.jsonl` 里的历史 `task_id` |
| R6 | 命名区分 | 顶部按钮叫 `⏸ 暂停任务` / `⏵ 继续`；日志区原 `⏸ 暂停` 改名 `⏸ 暂停滚动日志`（详见 6.1） |

**非目标（YAGNI）**：不做多任务并行（仍是同一时刻 1 条线）、不做阶段级单点重跑、不做计费面板、不做子代理反向干预/审批、不改事件协议既有字段。

## 3. 架构

```
浏览器 index.html
  ├─ 顶部 ⏸暂停任务 / ⏵继续 ──POST /api/task/pause|continue──▶ server.mjs
  ├─ 全过程抽屉 ──GET /api/steps?task=&phase=──────────────▶ server.mjs
  └─ SSE /api/events/stream ◀────────────────────────────── server.mjs
                                    │ spawn(+--resume)
                                    ▼
                              engine.mjs ──读旗标── data/control-<taskId>.json
                                    │  每阶段完成 → 写 data/ctx-<taskId>.json
                                    │  每阶段解析 → append data/steps-<taskId>-<phase>.jsonl
                                    └──POST /api/events──▶ server.mjs（既有）
```

IPC 选**旗标文件**而非 HTTP 回调：engine 是独立子进程、零依赖仓库、双向只需「请求暂停」一个方向；文件读写天然跨进程、跨重启。状态与 pid 的持久化点另见 **§4.5 `data/engine-state.json`**。

## 4. 暂停 / 继续

### 4.1 状态机

```
running ──POST pause──▶ pauseRequested（按钮转「暂停中…」，仍可跑）
        ──阶段边界命中旗标──▶ paused（发 paused 事件，engine exit 4）
paused ──POST continue──▶ 删旗标 → spawn --resume → running
任意态 ──阶段失败──▶ failed（failed 事件优先，暂停请求作废）
```

- `engineState` 增字段：`state: 'idle'|'running'|'pauseRequested'|'paused'|'failed'`、`pauseRequestedAt`、`resumeCount`；`/api/health` 原样透出（`index.html` 轮询点不变）。

### 4.2 接口契约

| 方法 | 路径 | 请求 | 200 | 409 / 错误 |
|---|---|---|---|---|
| POST | `/api/task/pause` | 无 body | `{ok,taskId,state:'pauseRequested'}` | `engine-not-running`（非 running 态） |
| POST | `/api/task/continue` | 无 body | `{ok,taskId,state:'running'}` | `engine-running`（已在跑）／`not-paused`（未暂停）／`ctx-missing`（ctx 文件缺失） |
| GET | `/api/steps?task=<id>&phase=<key>` | — | `{task,phase,attempt?,lines:[{ts,type,…}]}` | 404 `no-steps-file`（mock 或该阶段未跑） |

- 暂停时 server 写 `data/control-<taskId>.json`：`{"pause":true,"at":<ms>}`。
- 继续时 server **先删旗标**再 spawn，参数：`engine.mjs --resume <taskId>`（`--phases` 由 resume 内部推导，不再手填）。
- **重复点击口径**：`pause` 在 `pauseRequested`/`paused`/非 running 态一律 409 `engine-not-running`（幂等拒绝，不报错不重复写旗标）；`continue` 在 `idle`（无任何可续 ctx）→ 409 `not-paused`。

### 4.3 engine 侧

1. **边界检查点**：`main()` 每个 group（阶段或并行组）开跑前读旗标；命中 → 发 `paused` 事件（`agent:commander, phase:<下一将跑阶段>, status:'paused'`，output 含「已暂停于阶段边界，ctx 已落盘，可继续」）→ 写 ctx → **exit 4**。
   - 并行组（审计∥提问）以**整组完成**为边界，组内不中断。
2. **ctx 落盘**：每个阶段完成（含并行组各成员）立即写 `data/ctx-<taskId>.json`：`{task_id, model, task, completed:{<phase>:{output,tokens,tasks,attempt}}, next:<phase key>, updatedAt}`。**每阶段完成即写**，不等到暂停——这样崩溃/断电也能续。
3. **`--resume <taskId>`**：读 ctx → `ctx.completed` 里已有产出的阶段**不再执行**（只回灌进 `ctx` 供 prompt 引用）→ 从 `ctx.next` 起跑；`next` 已空 = 全阶段完成 → 直接 exit 0。
4. **退出码新增**：`4 = paused（正常暂停，非失败）`；`server` 的 `exit` 处理按 code 分流：`4 → state=paused`、`0 → idle`、`其它 → failed`。现有 0/1/2/3 语义不变。
5. **信号**：engine 装 `SIGINT/SIGTERM` 处理器 → 尽力发 `failed` 事件（「外部终止」三段）再退 1，避免服务重启时留下无收尾的悬空事件。

### 4.4 时序边界（明确不做的事）

- 暂停请求**只在阶段边界生效**：不 SIGKILL 正在跑的 `opencode run`（那会白烧已产生的 token）。
- 暂停期间点「真实执行」提交新任务 → 409 `engine-running`（paused 态也算占用同一条线，需先 continue 或等其失败）。

### 4.5 引擎状态落盘（断电 / 重启恢复）

`engineState` 是内存态，server 重启即丢；ctx 落盘只解决**数据**不丢，不解决**触发入口**。补最小持久化：

- **`data/engine-state.json`**（server 独占写，原子写=先写临时文件再 rename）：`{taskId, pid, state, resumeCount, updatedAt}`。写点：submit / pause / continue / engine exit 四处。
- **server 启动加载**：
  1. 读 `engine-state.json` → pid 存活判定：`pid` 为正整数才 `process.kill(pid, 0)`，否则视为已死（字段缺失/非正数一律走 3）；
  2. **pid 存活** → 恢复 `taskId` + **恢复 stored `state`**（`running`/`pauseRequested` 都还原，不硬编码），engine 仍在向本控制台 POST 事件，SSE 自动接上，`pause`/`continue` 照常可用；
  3. **pid 已死** → 按 stored `state` 分流：`failed` → 恢复 `failed`（**禁**续跑，只能重新提交）；其它 → 读 `data/ctx-<taskId>.json`，存在且 `next` 非空 → `state='paused'`（**可继续**），否则 `state='idle'`；
  4. 无 `engine-state.json` → `idle`。
- **continue 放行条件**由「仅 `paused` 态」明确为：`paused`（含上述恢复判定）→ 放行；其余态 409 `not-paused`；ctx 缺失仍 409 `ctx-missing`，**禁**自动从头跑。
- 恢复判定完成即回写 `engine-state.json` 为判定结果，防陈旧 pid 二次误判。

## 5. 步骤级落盘

- `runPhase` 解析循环（`engine.mjs:145-160`）在现有聚合之外，把每行原始 JSON **原样 append** 到 `data/steps-<taskId>-<phase>.jsonl`，每行加 `ts`（ISO）与 `attempt`（格式重试第几次，从 1 起）。
- 聚合逻辑、token 口径（input 含 cache read/write、output 含 reasoning）、`tokens_detail`、事件协议**逐字节不变**。
- 写盘失败（ENOSPC/EACCES）→ `console.error` 打 warn 后继续，**不中断任务**（步骤流是审计性数据，非关键路径）。
- 文件按 `task×phase` 分文件，天然隔离历史任务；不写压缩、不设轮转（单任务单阶段量级为几十~几百行）。

## 6. 全过程抽屉（index.html）

### 6.1 入口

- 5 个子代理 pane 头部右侧加「全过程 →」按钮（`data-agent`）。
- 顶部操作条加 `全过程` 下拉（5 角色 + 当前任务）。
- 日志区原按钮现文案是 `⏸ 暂停`（`index.html:356`）+ 提示 `已暂停滚动（…）`（`:357`）→ **改名「⏸ 暂停滚动日志」**，与新任务按钮 `⏸ 暂停任务` / `⏵ 继续` 彻底区分（两个「继续」也分别叫 `⏵ 继续`〔任务〕与 `▶ 恢复滚动`〔日志〕，禁混用）。
- **mock 跑中隐藏/禁用任务暂停按钮**（R4：演示 16s 跑完，暂停无意义）；真实引擎 `paused` 态下该按钮变 `⏵ 继续`。

### 6.2 抽屉结构

- `position:fixed; right:0; top:0; height:100vh; width:560px`，纸本编辑室 `SUITE-DESIGN` 同款视觉；遮罩可点空白关闭，`Esc` 关闭。
- **头部**：角色名 + 状态灯 + **任务切换下拉**（从已回放 `state.events` 取 distinct `task_id`，按时间倒序，默认当前任务）+ 关闭。
- **左列（约 200px）**：该角色的**阶段时间线** —— 每项：阶段中文名、状态（running/completed/failed/paused，**未知状态一律原样显示英文枚举作兜底**，mock 还有 `waiting`/`blocked`）、起止时间、token 汇总（in/out）。SSE 每来一条该角色事件即重绘当前项。
- **右列**：选中阶段详情
  - 产出 `output`；
  - `thinking`（`<details>` 折叠，默认收起）；
  - **步骤流**：按钮「加载步骤流」→ `GET /api/steps` → 逐条渲染 `type / thinking / text / tokens`；无文件 → 提示「演示流无步骤数据」或「该阶段未执行」。
- 抽屉内切换阶段/任务不重新拉 events（前端已持有全量回放数据）。
- **看板 pane 状态灯**：`lampOf()`（`index.html:400-407`）现有映射不识别 `paused` → **新增 `paused` 灯态**（琥珀灯 + 文案「已暂停」），否则会落到「离线」误导。`paused`/`pauseRequested` **来自 `/api/health` 的 `engineState`（全局态，不在事件流里）**：`paused` 叠到「该任务在跑的那几个 pane」灯上，`pauseRequested` → 文案「暂停中…」，同一份全局态**同时驱动顶部按钮**；pane 不为它造事件。

### 6.3 数据获取

- 时间线数据：**前端过滤既有 `state.events`**（页面本就全量回放），零新读端点。
- 唯一新读端点：`GET /api/steps`（见 4.2）。

## 7. 错误处理

| 场景 | 处理 |
|---|---|
| 暂停请求期间阶段失败 | failed 事件优先，`state=failed`，暂停作废（旗标删除） |
| continue 时 ctx 文件缺失/损坏 | 409 `ctx-missing`，提示重新提交，**禁**自动从头跑（防重复烧 token） |
| 旗标文件残留（上次异常退出） | continue 时 server 先删；submit 新任务时也先删（按新 taskId 命名天然隔离） |
| steps 写失败 | warn 不中断（5.3） |
| `GET /api/steps` 无文件 | 404 `no-steps-file`，前端转空态文案 |
| server 重启后 engine 仍活着 | 按 **§4.5 引擎状态落盘**处理：`data/engine-state.json` 里的 pid 存活判定（`process.kill(pid,0)`）→ 恢复 `state='running'`/`taskId`，SSE 由 engine 继续 POST 自动接上 |
| paused / pauseRequested 态点「▶ 开始演示」 | 409 `engine-running`（互斥判定改为「`state` ∈ running/pauseRequested/paused 即占用」，否则暂停引擎会与 mock 并存） |
| mock 与真实引擎互斥 | 既有 409 逻辑按上一行口径收口；mock 不写 ctx/steps/control/engine-state 文件 |

## 8. 验收

1. `node --check` 三文件（`engine.mjs` / `server.mjs`；`index.html` 走页面加载冒烟）。
2. 真跑一遍：提交 → 跑中点暂停 → **当前阶段跑完才停**、`paused` 事件、`data/ctx-<taskId>.json` 存在、`engine exit 4` → 点继续 → 从下一阶段续、跑完 exit 0，日志无重复阶段。
3. 边界：暂停后立刻失败的阶段 → failed 优先；continue 在 running 态 → 409；ctx 缺失 → 409 `ctx-missing`；`pause` 在 `pauseRequested`/`paused` 态重复点 → 409 `engine-not-running`（幂等）；paused 态点「▶ 开始演示」→ 409。
4. **断电/重启恢复**：paused 态杀掉 server 再启动 → `/api/health` 显示 `state=paused` 且 `taskId` 正确，点继续能从下一阶段续；running 态重启 server（engine 存活）→ 恢复 `running`、SSE 事件继续流入。
5. 抽屉：5 角色各开一次、切历史任务、加载步骤流、mock 空态文案、`Esc`/遮罩关闭；**pane 灯在 paused 态显「已暂停」而非「离线」**。
6. mock 跑中：任务暂停按钮隐藏/禁用；日志「⏸ 暂停滚动日志」改名生效且与任务按钮不混淆。
7. 回归：mock 演示流照旧 16s/18 步；SSE 断线 `Last-Event-ID` 回放照旧；`精简模式` 照旧。
8. 收尾：更新 `agent-console/README.md` 端点表 + 暂停/继续/抽屉说明；**不入 sync-manifest**，按 README 令把 `agent-console/` 副本同步到机器1（scp），**不推 D/C**。

## 9. 改动清单

| 文件 | 改动 |
|---|---|
| `agent-console/engine.mjs` | 旗标检查点、ctx 落盘、`--resume`、steps append、exit 4、信号处理器；数据目录与 server 同源（共用 `AC_DATA`，缺省 `ROOT/data`） |
| `agent-console/server.mjs` | `engineState.state` 状态机、`POST /api/task/pause|continue`、`GET /api/steps`、exit 4 分流、`data/engine-state.json` 四处写点 + 启动恢复（§4.5）、互斥判定扩到 paused 态 |
| `agent-console/index.html` | 顶部暂停/继续按钮、右侧抽屉（时间线+详情+步骤流）、pane 入口、`lampOf` 增 paused 灯态、日志按钮改名 |
| `agent-console/README.md` | 端点表 + 新能力说明 |

## 10. 开放问题

无（三问已拍板；若实现中出现 ctx 体积或步骤流渲染性能问题，回本文追加节而不是改口径）。
