# agent-console 暂停/继续 + 全过程抽屉 · 实施计划

- 日期：2026-11-18
- 设计真源：`docs/superpowers/specs/2026-11-18-agent-console-pause-trace-design.md`（评审 Approved；冲突以设计为准）
- 基线：只动 `agent-console/` 下 4 个文件（`engine.mjs` / `server.mjs` / `index.html` / `README.md`）；不入 `sync-manifest`、不碰 `panel.mjs`、不进 `boot-services`、不推 D/C
- 契约冻结（实现不得擅改）：退出码 `4=paused`；`POST /api/task/pause`、`POST /api/task/continue`、`GET /api/steps` 三个新端点的 200/409 形状；文件名 `data/control-<taskId>.json` / `data/ctx-<taskId>.json` / `data/steps-<taskId>-<phase>.jsonl` / `data/engine-state.json`

## 任务依赖图

```
T1 engine.mjs ──→ T2 server.mjs ──→ T3 index.html ──→ T4 验收/README/同步
（T1、T2 后端线；T3 前端线依赖 T2 端点形状，可与 T2 后半并行）
```

## T1 · `agent-console/engine.mjs`

1. **steps append（最底层，先做）**：`runPhase` 解析循环里，每读到一行原始 JSON，`fs.appendFileSync` 到 `data/steps-<taskId>-<phase>.jsonl`，每行 `{ts:ISO, attempt:N, ...原行}`；**聚合逻辑、token 口径、`tokens_detail` 逐字节不变**；append 包 try-catch，失败 `console.error('[steps] warn …')` 不中断。
2. **ctx 落盘**：每阶段完成（含并行组各成员）即写 `data/ctx-<taskId>.json`（原子写：临时文件 + rename）：`{task_id, model, task, completed:{<phase>:{output,tokens,tasks,attempt}}, next:<下一阶段key|null>, updatedAt}`。
3. **旗标检查点 + exit 4**：`main()` 每个 group 开跑前读 `data/control-<taskId>.json`，命中 → 发 `paused` 事件（`agent:commander`、`status:'paused'`、output 三句：已暂停于阶段边界 / ctx 已落盘 / 可继续）→ 写 ctx → `process.exit(4)`；并行组以整组完成为边界。
4. **`--resume <taskId>`**：读 ctx → `completed` 里已有产出的阶段不再执行（只回灌 `ctx` 供 prompt 引用）→ 从 `ctx.next` 起跑；`next` 已空 → 直接 exit 0；ctx 缺失/损坏 → `console.error` + **exit 2**（用法错，交给 server 转 409，禁自动从头跑）。
5. **信号处理器**：`SIGINT`/`SIGTERM` → 尽力发 `failed` 事件（「外部终止」三段）→ 退 1；发不出也要退（不悬挂）。
6. **数据目录**：与 server 同源 = `AC_DATA` env 优先、缺省 `path.join(ROOT,'data')`。
7. **验收**：`node --check engine.mjs`；`--resume` 用假 ctx 做只读冒烟（跑 1 个阶段）。

## T2 · `agent-console/server.mjs`（依赖 T1 退出码语义）

1. **状态机**：`engineState` 增 `state: 'idle'|'running'|'pauseRequested'|'paused'|'failed'`（替换/收编现 `running` 布尔，`/api/health` 透出 `state`，旧字段 `running` 保留为派生值免破坏前端）。
2. **`data/engine-state.json` 四处写点**（submit / pause / continue / engine exit，原子写）：`{taskId,pid,state,resumeCount,updatedAt}`；**启动恢复**按设计 §4.5：pid 正整数才 `kill(pid,0)` → 存活=还原 stored state；已死且 stored `failed` → `failed` 禁续；已死其它 → `ctx.next` 非空 → `paused` 可续，否则 `idle`；无文件 → `idle`；判定后回写。
3. **`POST /api/task/pause`**：非 running → 409 `engine-not-running`；否则写 `data/control-<taskId>.json`、`state='pauseRequested'`、写 engine-state → 200。
4. **`POST /api/task/continue`**：`state` 非 `paused`（含恢复判定）→ 409 `not-paused`；`ctx-<taskId>.json` 缺/坏 → 409 `ctx-missing`；合法 → 删旗标 → spawn `engine.mjs --resume <taskId>`（日志同款 `engine-<taskId>.log`，`resumeCount+1`）→ `state='running'`。
5. **`GET /api/steps?task=&phase=`**：读文件逐行 JSON → `{task,phase,lines}`；无文件 → 404 `no-steps-file`。
6. **exit 分流**：`4 → state='paused'`（同时删旗标已由 engine 侧读毕，文件保留作痕迹或删掉以设计为准=**保留**）、`0 → idle`、其它 → `failed`；三处都写 engine-state.json。
7. **互斥收口**：`state ∈ {running,pauseRequested,paused}` 一律拒 mock（409 `engine-running`）与拒 submit。
8. **验收**：`node --check server.mjs`；curl 三端点的 200/409 分支。

## T3 · `agent-console/index.html`（依赖 T2 端点形状）

1. **顶部按钮**：`⏸ 暂停任务` / `⏸ 暂停中…`（disabled）/ `⏵ 继续`，按 `/api/health` 的 `engine.state` 切换；mock 跑中隐藏（R4）；提交中/运行中可见。
2. **日志按钮改名**：`⏸ 暂停` → `⏸ 暂停滚动日志`，恢复态 `▶ 恢复滚动`；`#pause-note` 文案同步，与任务按钮零混淆。
3. **状态灯**：`lampOf()` 增 `paused`（琥珀 + 「已暂停」）、`pauseRequested`（「暂停中…」）——全局态来自 health，叠到该任务在跑的 pane 与顶部按钮，不造事件；未知状态原样显示英文枚举兜底。
4. **抽屉**：右侧 `position:fixed` 560px、`SUITE-DESIGN` 同款；入口 = pane「全过程 →」+ 顶部 `全过程` 下拉；头部（角色名+灯+任务下拉[来自已回放 events 的 distinct task_id，倒序]+关闭）；左列阶段时间线（阶段名/状态/起止/token 汇总，SSE 实时重绘）；右列详情（output + thinking `<details>` 折叠 + 「加载步骤流」→ `GET /api/steps` 逐条渲染，空态文案「演示流无步骤数据」/「该阶段未执行」）；遮罩点击 + `Esc` 关闭；切换不重拉 events。
5. **验收**：页面加载冒烟、5 角色各开一次、切任务、加载步骤流、mock 空态、按钮态矩阵。

## T4 · 验收 / README / 同步（依赖 T1-T3）

1. **功能验收（真跑）**：`node server.mjs` 起服务 → 提交短任务 → 跑中点暂停 → 核：当前阶段跑完才停、`paused` 事件、`ctx` 落盘、engine `exit 4`、`engine-state.json` 状态正确 → 点继续 → 从下一阶段续、跑完 exit 0、日志无重复阶段。
2. **边界验收**：设计 §8.3 / §8.4 全项（含重启恢复两场景、409 各分支、pane 灯、mock 跑中无暂停按钮）。
3. **回归**：mock 16s/18 步照旧；SSE `Last-Event-ID` 回放照旧；精简模式照旧。
4. **README**：端点表补 3 行 + 暂停/继续/抽屉/退出码 4 说明 + 数据文件表（control/ctx/steps/engine-state）。
5. **同步**：`agent-console/` **不入 sync-manifest**（README 文首令）→ 改完 scp 副本到机器1，**不推 D/C**；回报一行「mac 真源 + 机器1 副本已同步，md5 一致」。
6. **关键词**：`docs/KEYWORDS.md` 已有 `作战台/agent-console` 条目，若新增口语关键词（如「暂停任务」「全过程」）追加入口。
