# L5 free 批量 · 两段式「提交即退 + 逐本收尾」提速设计

- 日期：2026-11-12
- 作者拍板：方案 A（两段式，收进一个面板）；**默认生效**（所有 free 批量入队自动走新流程）
- 前置真源：`docs/superpowers/specs/2026-11-12-L5-free批量书单队列-design.md`（批量队列本体，本设计只改其驱动节奏，不推翻其查重/熔停/对账/停车语义；基础 spec 中「生命周期状态字段 queued/running/done/failed 照旧不动」一句**由本 spec 五值扩展取代**，实现按本 spec）
- **⚠️ 优先级声明（解决与基础 spec 的红线冲突）**：基础 spec §2/§8「跑手 `tt5-orch`/`tt-free1`/`tt-api5` 零改动」是**当批任务的范围约束**；本设计经作者 2026-11-12 同日拍板（方案 A + 默认生效），**授权且仅授权 `tt5-orch.mjs` 增加 `L5_SUBMIT_ONLY` 一个 env 分支**（不传=逐字节旧行为），`tt-free1`/`tt-api5`/`cl-upload` 仍零改动。两 spec 冲突处以本 spec 为准；其余红线（exit≠0 禁重跑、单本/free-orch 零扰动、人工段不碰、凭据禁读）两 spec 完全一致、继续生效。

## 1. 问题与动机

free 批量现为**单本全链串行**：A 书 提交→等云端渲染→下载→上传 全部完成后，B 书才开始提交。渲染等待（分钟级）是耗时大头且**本地纯空转**——B/C 书的渲染被人为推迟到 A 书收尾之后。

**省时钥匙 = 提交即退**：平台渲染在云端进行，只要把所有书尽早推上平台，渲染就与其它书的下载上传重叠。总耗时从 `Σ(提交+渲染+下载+上传)` 降为 `Σ提交(数十秒/本，含准备段) + max(渲染) + Σ(下载+上传)`。

**用户原案（复制三个窗口并行生成）被否**：面板服务端 `l5child` 单例、`tt5-orch` 全局锁（并发第二实例直接 exit 7）、单份 state 文件互覆、9231 单浏览器 CDP——并行实例跑不起来，且收益上限与两段式相同（都取决于平台允许几路并发）。两段式用小得多的改动拿到同样收益。

## 2. 核心机制（已核代码实证）

`tt5-orch.mjs` 现成支持度（**跑手改动因此极小**）：

1. **阶段分离**（2026-11-10 项6）：`stages:{gen,dl,up}` 已存在；`gen-only` 档提交后会**原地轮询等渲染完成才退**（本设计要跳过的正是这段等待）。
2. **续跑三件套**：`resume`（参数全同 + prev.phase ∈ RESUMABLE_PHASES，`submit` 在列）→ 恢复 `run_id` → `readEvents(rid)` 读到第一段的 `submit_result` → `already=true` → **跳过提交直接进轮询**。分段天然兼容，续跑逻辑零改动。
3. **`submit_result` 事件**由 `tt-free1` 提交成功后落盘（按 run_id），是第二段 `already` 判定的真源；`reused`（同名幂等复用）也记账。
4. `resume=true` 时不清 `FREE_DL_DIR`/不重跑 staging——第二段收尾不破坏第一段产物。

**结论**：唯一缺口 = 一个「提交成功后立即退出、不进 pipeline 轮询」的开关。

## 3. 设计

### 3.1 `tt5-orch`：`L5_SUBMIT_ONLY=1` 提前退出位（跑手唯一改动）

- **生效条件**：`FREE && L5_SUBMIT_ONLY==='1'`；txt 模式忽略（零扰动）。
- **落点**：free 提交段 `state.submitted = true; writeState(state);` 之后、进 pipeline 之前 → `emit('done', {ok:true, run_id})` + `process.exit(0)`。
- **退出时状态**：`state.phase='submit'`（∈ RESUMABLE_PHASES ✓）、`state.books=[任务名]`、`state.halves` 已建——第二段 resume 所需字段齐全。
- **txt 归档/成功文本兜底**：全部发生在落点之前，行为不变（提交即落 `桌面/text/成功文本/`）。
- **不传该 env = 逐字节旧行为**：单本 `/api/l5/free`、外部 `free-orch.mjs`、txt 批、UI 三勾选 全部零扰动。
- **退出码**：0=提交成功；非 0=提交失败（沿用现有 exit 语义，队列按退出码结算）。
- **退出方式**：`process.exit(0)` 前确保 `done` 事件与 state 已刷出（同步写/flush，防管道截断）；结算以 close 退出码为准（现语义）。

### 3.2 队列状态机扩展（`l5-free-queue.mjs`）

条目 `status` 由四值扩五值：

```
queued ──spawn(gen段)──> running(phase=gen) ──exit0──> submitted ──spawn(fin段)──> running(phase=fin) ──exit0──> done
   │                            │                                                                        │
   └────────────────────────────┴──────────────────── exit≠0 ──────────────────────────────────────────> failed
```

- 新增 `status:'submitted'`（已提交、待收尾）与 `entry.phase:'gen'|'fin'`（标记当前 running 属于哪段，供对账退队用）。
- **选路 selector 点名（评审 round2 建议采纳）**：`l5-free-queue.mjs` 的 `nextFreeGroup`（现只 `find(status==='queued')`）必须扩展——**或**新增 `nextFreeFin`（取最老 `submitted`），**或**改 `nextFreeGroup` 返回 `{ids, books, params, phase}` 双段语义；只改 panel 侧闸不改 selector = 闸放行但取书 null 仍静默不 spawn。自检断言覆盖「queued 空 + submitted 有 → 能取到收尾本」。
- 新增 `entry.snap`：gen 段成功结束时**存 state 快照 JSON**（含 run_id/books/halves/free 参数，约 1-2KB）——fin 段 spawn 前写回 state 文件路径，供 resume 恢复。
- `counts`/`summarizeFree` 增 `submitted` 计数。
- **查重**：L1 live 集合 = `queued|running|submitted`（已提交未收尾=仍在队，重复入队=dup）；L2 skip 仍只认 `done`；失败重入清旧行逻辑不变。
- **对账** `reconcileFreeQueue`：`running + phase=gen` → 退 `queued`（重提由 tt-free1 同名幂等 `reused` 兜底，安全）；`running + phase=fin` → 退 `submitted`（保留 snap，重新收尾）。
- **`drop` 仍只删 `queued`**（submitted 已在平台建任务，删队不删平台任务，需作者裁决才动）。
- **`retryFailed`**：失败行有 `snap` → 置 `submitted`（直接收尾，不重提）；无 snap → 置 `queued`；熔停清零不变。

### 3.3 驱动改造（panel `l5FreeKickNext` 及接续闸）

选路规则一句话：**有 `queued` 先提交，`queued` 空了再收尾**。

```
if (存在 queued)  → 取最老签名段最老 queued 本
                     spawn tt5-orch stages={gen:true,dl:false,up:false} + L5_SUBMIT_ONLY=1
                     exit0 → status=submitted + snap=当前 state 快照
else if (存在 submitted) → 取最老 submitted 本
                     写回 snap → spawn tt5-orch stages={gen:false,dl:true,up:true}（不带 SUBMIT_ONLY）
                     resume 接上 → already 跳过提交 → 轮询等渲染 → 下载 → 上传
else → 本段跑完，接续/关口逻辑照旧
```

- **同刻仍恒 1 本 spawn**（单锁纪律不变；两段共用同一把锁，天然互斥）。
- 同签名段内自然形成「先批量提交（数十秒/本，含 tt5-pre 准备段）→ 再逐本收尾」两阶段；跨签名段照旧 FIFO 排队不混批。
- `l5FreeAfterBatch`：按 `entry.phase` 分流——gen 段 exit0 记 `submitted`（**不入册、不计成功、不清熔停**，书还没跑完）；fin 段 exit0 记 `done`+入册+清熔停（现行为）；任一段 exit≠0 记 `failed`+熔停三分桶（现行为）。
- **停车写回**（T3 修复项）：gen 段停车退 `queued`、fin 段停车退 `submitted`，`phase/err` 状态语义照写，60s 对账轮不误接续不变。
- **段级 stages 覆盖快照（评审建议采纳）**：两段式恒走全链语义——gen 段硬编码 `{gen,¬dl,¬up}`、fin 段硬编码 `{¬gen,dl,up}`，**忽略入队快照里的 stages**。入队时若用户未勾「生成」→ `enqueueFree` 直接拒收（两段式第一段必须能提交，`生成` 是必要条件；单本路径不受影响仍可任意勾选）。回执文案指明「批量需勾选生成」。
- **进度**：`l5FreeWriteProgress` 增 `submitted` 计数；`remaining` 定义改为 `queued + submitted`（提交段期间进度条走字、不卡 0/N）；分母语义不变（当前签名段总数；**submitted/分母均只统计本签名段内的条目**，跨签名段 FIFO 不得互计）。
- **关口**：`l5PortsCloseIfIdle` 的 busy 判定把 `submitted` 计入「队列有活」（防提交完就把 9231/9225 关了、收尾段又要拉起）。
- **⛔ 接续闸必须含 `submitted`（评审 Issue 1 根治）**：所有「有活才 kick」的判定点——`l5TryKickAfterReconcile` 的 `fqHas`、启动对账后的 kick 放行、`handleL5FreeEnqueue` 的空闲 kick——判定集合一律 `status ∈ {queued, running, submitted}`。**否则**：全部书已到 submitted 时 kill panel → 重启对账 n=0（无 running 孤儿）→ `fqHas=false` 不调度 kick → **收尾段永不启动、队列死锁**，违反作者拍板②「重启自动接续」。实现时以 `grep -n "status === 'queued'" panel.mjs` 全量核对 free 侧判定点，漏一处=死锁一处。

### 3.4 UI（`l5.html`，小改）

- 徽标计数加「已提交 N」：`free队列：排队N · 已提交N · 在跑N · 失败N · 完成N`（**⛔ `⛔全停` 段与悬停 note 必须保留**，熔停可见性是基础 spec §5.4 语义）。
- **⛔ 按钮/空态判据必须含 `submitted`（评审 round2 Issue 根治）**：
  - 「继续跑队列」显隐由 `queued>0 && !running` 改为 **`queued>0 || submitted>0`（且 !running）**——fin 段运行时 queued 恒为 0，停车（fin 退 submitted）后若仍按 queued 判，停车态下**无任何可见按钮可恢复队列**（auto-kick 被停车态拦死）= 永久死 UI；
  - 徽标空态判据 `(queued||running||failed||done)` 补 **`submitted`**——全部书到 submitted、尚无 done 时不得显示「free队列 空」。
  - 「按钮语义全部不变」仅指动作语义（重试/解除全停/继续/移除的**行为**），**显隐条件以本条为准**。
- 书单框 hint 补两句：①「先全部提交生成（数十秒/本），再逐本下载上传」；②「批量两段式恒全链：勾选只对『生成』生效（必须勾），**下载/上传勾选被忽略**」（防「我勾了不下载怎么也下了」工单）。
- 进度条文案/宽度（现只用 `ok`）：提交段 `ok=0` 会卡 0% → **pct 与文案显式计入 submitted**（如 `成功 ok+submitted半权/total` 或文案 `提交 x/N · 成功 y/N`，实现二选一，验收按「提交段进度条走字」判）。

### 3.5 前置探针（实现前必做，真写）

**目的**：验证平台对「上一本还在渲染时提交下一本」的容忍度，决定收益档位。

- **做法**：真机提交书 A → 不等渲染完（A 仍 ING）→ 立刻提交书 B → 观察：①B 是否放行（exit 0 / reused / 拒收）；②A、B 是否并行渲染（两任务同时 ING）；③各任务渲染是否正常完成。
- **结论分档**：
  - **放行并行（预期）** → 方案 A 全量收益，按本 spec 全做。
  - **拒收/排队** → 提交段降级为「提交一本等其渲染完成再提下一本」（串行提交），收尾段仍与渲染重叠拿部分收益；降级档实现在 plan 阶段按探针结果补记，**不猜**。
  - **限流 400** → 熔停 `http400` 桶天然兜住（阈值 5），停给作者裁决。

## 4. 错误处理与边界

| 场景 | 行为 |
|---|---|
| gen 段提交失败（exit5 无书/exit2 端口…） | 记 failed + 熔停计数，继续下一本（现语义） |
| gen 段后 crash/panel 重启 | 对账：running(gen)→queued 重提（tt-free1 同名幂等 reused 兜底）；submitted 有 snap 不动，等收尾 |
| fin 段失败 | 记 failed + 熔停计数；有 snap，retryFailed 直接回 submitted |
| snap 写回后 resume 判定失败（参数漂移） | 不可能发生：snap 与条目 params 同源同签名；**跨午夜也安全**——`DATE` 取自 `REQ.date`（目标日期）而非当天日期（tt5-orch 现行为），gen 段隔天跑 fin 段仍 SAME（plan 阶段记此依据，禁「修」成取当天日期） |
| 同书同参在 submitted 时再入队 | dup（live 集合含 submitted） |
| 停止/暂停 | gen 段退 queued、fin 段退 submitted，不自动接续（T3 修复语义继承） |
| 平台同名任务已存在 | tt-free1 幂等 reused + submit_result 照记 → 第二段 already 跳提交，不重复建 |
| 进度文件 | 同一 `l5-free-progress.json`，增字段不改形状（旧读者兼容） |

**红线继承**：跑手 exit 非 0 禁重跑停问呈报；单本 `/api/l5/free` 与 `free-orch.mjs` 零扰动；素材/预览/提交=人工段不碰；凭据禁读禁回显。

## 5. 测试与验收

1. **自检扩展**（`l5-freeq-selftest.mjs`）：submitted 状态迁移/gen-fin 对账分流/snap 保留/查重含 submitted/retryFailed 分流/counts 形状/**queued 空+submitted 有能取到收尾本**——新增断言全绿，旧 38 断言不回归。
2. **`node --check`**：`tt5-orch.mjs`、`l5-free-queue.mjs`、`panel.mjs` 三文件。
3. **不传 env 回归**：`L5_SUBMIT_ONLY` 不设时 tt5-orch 行为逐字节不变（gen-only 档仍原地等渲染）。
4. **真机两段小批**（机器1，2-3 本含 1 假书）：
   - gen 段：每本「准备段+提交」数十秒退出、status→submitted、snap 落条目、平台侧任务已建；
   - fin 段：逐本 resume→already 跳提交→轮询→下载→上传→done+入册 `mode=free`；
   - **⛔ 死锁回归（评审 Issue 1）**：全部书跑到 submitted 后 kill panel → 重启 → **零手动**进收尾段（启动对账 n=0 也必须因 `fqHas` 含 submitted 而 kick）；
   - 中途 kill panel（gen 段 running 中）→ 重启 → 对账退队 → 零手动接续；
   - 停止→不自启→继续跑队列；**fin 段停车后「继续跑队列」按钮必须可见可点**（round2 Issue 回归）；全部 submitted 未 done 时徽标不得显示「空」；
   - 假书 exit5 → 失败继续、熔停桶计数正确、成功清零；
   - 入队未勾「生成」→ 400 拒收回执；
   - **提交段期间进度条/徽标走字不卡 0%、不误显「空」**（§3.4 回归）。
5. **收益对照**：同参数书单分别走旧串行（或估算）与两段式，记录总耗时差异，写入 plan 执行状态表。

## 6. 明确不做（YAGNI）

- 不做多实例并行（方案 B，锁/state/CDP 三重冲突）。
- 不做跨签名段混批流水线、不做提交段并发多 spawn。
- 不动 `tt-free1`/`tt-api5`/`cl-upload`（零改动）；`tt5-orch` 只加一个 env 分支。
- 不改熔停阈值（400×5 / exit5×10 / exit2×8）、不改三层查重、不改进度条形状（只加字段）。
- 不做 submitted 条目的面板删除（需作者裁决）。
