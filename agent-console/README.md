# agent-console · 多智能体作战台（新系统）

> 2026-11-18 作者令「只用在 mac 和 M1，就当新系统」——不入 `sync-manifest`、不改 `panel.mjs`、不进 `boot-services`，仅 mac 与机器1 各自部署。
> UI 风格 = panel「纸本编辑室」共享 `SUITE-DESIGN` 块（与 l7/jz1 同视觉体系）。

## 一期验收（已达成口径）
UI 四区联动 + SSE 实时 + JSONL 断线回放全通；mock 演示流（事件带 `source:mock`）。

## 二期验收（已达成口径）
**真实五阶段引擎**（`engine.mjs`）：真 LLM 流水线 指挥/任务分析 → 策划/计划 → （审计 ∥ 提问 并行）→ 指挥/修订 → 执行 → 指挥/总结；事件带 `source:engine` 实时入日志，**token_usage = opencode `step_finish` 真值**（input 含 cache read/write、output 含 reasoning，原始明细在 `tokens_detail`）；看板 7 卡随阶段真进度流转；mock 与真实引擎**互斥**（同刻只跑一条）。

## 起服务
```bash
node server.mjs                 # 缺省 127.0.0.1:19240
AC_BIND=0.0.0.0 node server.mjs # 需对外时（按需）
# 机器1（WSL）：~/.local/node25/bin/node server.mjs
```
页面：`http://127.0.0.1:19240/`

## 端点
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` | 静态页（每请求现读，刷新即生效） |
| GET | `/api/health` | `{up,seq,clients,mock,engine,events}`；`engine.state`（`idle/running/pauseRequested/paused/failed`，三期）+ `engine.running/exitCode/lastError` 供 UI 轮询（`running`=占用态派生值，含 paused） |
| GET | `/api/events[?since=N]` | JSON 回放；`?format=raw` → ndjson 下载 |
| GET | `/api/events/stream` | SSE：`id=seq`；`Last-Event-ID`/`?since` 断线回放；15s 心跳；≤100 连接 |
| POST | `/api/events` | 事件接入位（校验 `agent/phase/status`） |
| POST | `/api/mock/run` `{task?}` | mock 演示流（约 16s / 18 步）；引擎跑中 → 409 `mock-running` |
| POST | `/api/task/submit` `{task,model?}` | **二期**：spawn `engine.mjs` 真实执行；已在跑 → 409 `engine-running` |
| POST | `/api/task/pause` | **三期**：写暂停旗标（阶段边界生效，不杀正在跑的 LLM 调用）→ `state=pauseRequested`；非 running → 409 `engine-not-running` |
| POST | `/api/task/continue` | **三期**：删旗标 → spawn `engine.mjs --resume <taskId>` 从下一阶段续跑；`state` 非 paused → 409 `not-paused`（running/pauseRequested → 409 `engine-running`）；ctx 缺/坏 → 409 `ctx-missing` |
| GET | `/api/steps?task=&phase=` | **三期**：返回该阶段原始步骤流 `{task,phase,attempt?,lines}`（抽屉「加载步骤流」用）；无文件 → 404 `no-steps-file` |

## 真实引擎（engine.mjs）
```bash
node engine.mjs --task "任务描述" [--url http://127.0.0.1:19240] [--model mimo/mimo-v2.6-flash] \
                [--agent ac-phase] [--phases task_analysis,planning,…] [--phase-timeout 180000] \
                [--resume <taskId>]   # 三期：读 ctx 从下一阶段续跑（--task 可省）
```
- 每阶段 = 一次 `opencode run --format json --thinking --auto --agent ac-phase`（**工具硬禁**，见 `~/.config/opencode/agents/ac-phase.md`，两机各一份；不用 `--archived`——M1 的 opencode v2.2.5 不识别该 flag，v2.2.6 才有）
- 依赖 agent：`ac-phase`（纯文本产出一行 JSON）；二进制定位 `AC_OPENCODE` → `~/.opencode/bin/opencode` → homebrew → PATH（M1 的 `~/.opencode/bin` 不在 PATH 已兜底）
- 失败策略：exit≠0 / `type:error` / 阶段超时 / JSON 解析失败（**仅格式重试 1 次**）→ 发 failed 事件（**失败原因·影响范围·补救方案**三段）→ 整线停 → exit 1；控制台不可达 → exit 3
- **暂停/继续（三期）**：每个阶段（或并行组）开跑前读 `data/control-<taskId>.json`，命中 → 发 `paused` 事件 → 写 ctx → **exit 4**（正常暂停，非失败）；`--resume <taskId>` 读 `data/ctx-<taskId>.json` 回灌已完成阶段、从 `ctx.next` 起跑，ctx 缺失/损坏 → exit 2（禁自动从头跑）
- **落盘（三期）**：每阶段完成即写 `data/ctx-<taskId>.json`（断电/重启后仍可续）；`runPhase` 每行原始 JSON append 到 `data/steps-<taskId>-<phase>.jsonl`（带 `ts`+`attempt`，写失败仅 warn 不中断）
- `SIGINT/SIGTERM` → 尽力发 failed（外部终止三段）→ 退 1
- 退出码：0 全成 / 1 阶段失败 / 2 用法错 / 3 opencode 或控制台不可用 / **4 暂停于阶段边界（三期）**
- 引擎日志：`data/engine-<taskId>.log`

## 三期验收（已达成口径，2026-11-18）
**暂停/继续**（阶段边界停，零浪费）+ **全过程抽屉**（点子代理 pane 的「全过程 →」或顶部「全过程」下拉 → 右侧 560px 抽屉：该角色阶段时间线 / 产出 / 思考折叠 / 步骤级原始流，可切历史任务，遮罩与 `Esc` 关闭）。配套：`data/engine-state.json`（submit/pause/continue/exit 四处原子写 + server 启动恢复 → 断电重启后 running 态收养、paused 态可续、failed 禁续）；`/api/health` 增 `engine.state`；pane 灯增 `paused`（琥珀「已暂停」）/`pauseRequested`（「暂停中…」）全局态；顶部任务按钮 `⏸ 暂停任务 / ⏸ 暂停中… / ⏵ 继续`，**mock 跑中隐藏**；日志按钮改名 `⏸ 暂停滚动日志 / ▶ 恢复滚动` 零混淆；paused 态同样占用同一条线（拒 mock、拒 submit）。设计真源 `docs/superpowers/specs/2026-11-18-agent-console-pause-trace-design.md`。

## 数据
`data/events.jsonl`（append-only）：重启后 seq 续号，页面加载即全量回放。`data/engine-*.log` 按任务留档。
三期新增（均在 `data/`，按 taskId 隔离）：`control-<taskId>.json`（暂停旗标，exit 0/失败时清、exit 4 保留）／`ctx-<taskId>.json`（每阶段完成即写的续跑上下文）／`steps-<taskId>-<phase>.jsonl`（原始步骤流）／`engine-state.json`（server 独占，状态+pid 原子写，启动恢复用）。

## 事件协议
见方案 §一（`event_id/timestamp/task_id/agent/phase/status/thinking/output/tasks/dependencies/risks/open_questions/token_usage/next_actions`），服务端增补单调 `seq` 作 SSE id 与回放游标；二期事件增 `source:"engine"` + `tokens_detail`。
