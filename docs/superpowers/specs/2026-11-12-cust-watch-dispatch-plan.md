# cust-watch 看板+调度一体 · 实施计划

> 设计真源：`docs/superpowers/specs/2026-11-12-cust-watch-dispatch-design.md`（评审 Approved + 6 建议已修入 + 作者批准执行）
> 2026-11-12 ｜ 执行纪律：每任务完成 = `node --check` 过 + 该任务验收行绿才进下一任务；改 `runner/*.mjs` 入四端同步集，收尾必走 skill `three-device-sync`（md5 不一致=0）
> ⚠️ 前置事实：`writing-plans` skill 本机不可用，本档为等价手写实施计划

## 任务依赖图

```
T1 引擎抽取 ──→ T2 CLI 薄壳回归 ──→ T4 面板后端 ──→ T5 面板前端 ──→ T6 真机小批验收
                     │                                    ↑
                     └──────── (T3 并行) 看板零变化基线 ───┘
T7 四端同步收尾（T1-T5 全绿后）
```

---

## T1 · 抽共享引擎 `runner/l5-dispatch.mjs`（新）

**做什么**：从 `runner/tmp/free-orch2.mjs` 抽出执行核心为可导入模块，**逐行搬运不改语义**。

搬运清单（源=free-orch2.mjs，行号按 2026-11-12 版）：
1. `MACHINES` 五机表 → 导出，**键位锁死 spec §3 表**（`alias` 为唯一键：`desktop-30evfln/xdn/xyj/wyh/scj-1`；`id` 字段=看板显示别名 `c/xdn/xyj/wyh/scj1` 并存）
2. `FIXED` 参数对象 → 导出（含 `special:'王伟组'`, `group:'自动生成素材'` 永久硬约束）
3. `waitLockFree` / `submitOnce` / `shareOf` / `readLedger` / `append` / `writeProgressLocal`（**只留本地写，scp 段剥出**）
4. `runMachine(m, opts)` → 参数化：`{phase, onLog, stopFlag}`；`onLog` 回调替代 console.log（CLI 传 console、面板传 SSE 推送）
5. 三熔断常量 `FUSE_400=5 / exit5×10 / exit2×8 / NET_RETRY=3 / LOCK_WAIT_MS / BOOK_TIMEOUT_MS` → 导出，**禁改值**
6. 份额文件读写 `<batchId>-shares.json`、台账 `<batchId>-<alias>.jsonl` 路径函数 → 导出（路径常量仍指 `runner/tmp/`）
7. **新增导出**：`previewSplit(books, nMachines)` 纯函数（均分+余数按机器顺序取整）、`aggregateStatus(batchId)`（台账聚合，供 /api/dispatch/status）

不搬：`execFileSync scp`（留 T2 薄壳）、`process.exit`/`SUMMARY` 打印（CLI 专属）。

**验收**：`node --check runner/l5-dispatch.mjs` 绿；引擎文件内 `grep -c "scp"` = 0；`grep -c "process.exit"` = 0。

## T2 · CLI 薄壳回归 `runner/tmp/free-orch2.mjs`

**做什么**：删掉已抽出的实现体，改 `import { ... } from '../l5-dispatch.mjs'`；保留 CLI 专属：argparse（`first|full|re`）、`FREE_BATCH`/`FREE_MACHINES` env、scp 进度回写（从引擎接 `onLog`/进度回调后自己 scp）、`SUMMARY` 打印、`process.exit`。

**验收**：
1. `node --check` 绿
2. **回归**：`FREE_BATCH=freebatch-20261112-jz17 FREE_MACHINES=xyj node free-orch2.mjs full`（该机台账全终态）→ 秒退、日志行 `待跑 0 本`、exit 0、**零新写入**（台账行数前后相等）
3. diff 语义：`git diff` 不适用（非 git 仓）→ 用对照法：旧版已备份为 `free-orch2.mjs.bak-<ts>`，抽查 3 个熔断分支逻辑逐字一致

## T3 · 看板零变化基线（与 T1/T2 并行）

**做什么**：改代码前先固化基线——curl 存 `GET /api/snapshot` 全量 JSON 到 `runner/tmp/snapshot-baseline.json`，记录五机字段树。

**验收**：基线文件存在且 `machines[0]` 含 `id/name/addr/online/lastOkAt/lastErr/data` 七键。

## T4 · 面板后端 `runner/panel/cust-watch.mjs`（+5 端点）

**做什么**：
1. `import` l5-dispatch；进程内 `dispatchState = {batchId, running, stopFlag, phase}` + 启动时读 `runner/tmp/dispatch-last.json` 恢复
2. `GET /api/dispatch/status` → `aggregateStatus()` + `{running, batchId, stopFlag}`
3. `POST /api/dispatch/preview` body `{books[], nMachines?}` → `previewSplit()`（不落盘）
4. `POST /api/dispatch/start` body `{confirm:true, books[], params, resume?}` → 缺 confirm 返 400；`running` 返 409；生成/续接 batchId 并**立即写** `dispatch-last.json`；`setImmediate` 起引擎循环（逐机 `runMachine`，`onLog` 写进内存环形缓冲供 status 取）
5. `POST /api/dispatch/stop` → `stopFlag=true`（不杀在途）
6. `GET /api/dispatch/presets` → 服务端代取五机 `/api/l5/free/presets`（首机成功即返、缓存 10min；**不进 snapshot**）
7. 保持原 6 GET 与 `/api/snapshot` **零改动**；`req.method !== GET` 白名单放行上述 3 个 POST
8. 红线注释改写（spec §2 表格原文）

**验收**：`node --check` 绿；`curl /api/snapshot` 与 T3 基线 **逐字段 diff=0**；缺 confirm→400、重复 start→409、presets 返回四平台词表；`grep "绝不要 POST"` 旧红线注释已被 §2 新文替换。

## T5 · 面板前端 `runner/panel/cust-watch.html`

**做什么**：页头加「调度」折叠区（默认收起，不干扰看板）：
1. 书单 textarea（一行一本）+ 平台下拉（qimao 缺省）+ 参数表单（日期/音乐/背景图/解压/滚屏/阶段——缺省=spec §5 值，音乐/背景图 options 来自 `/api/dispatch/presets`）
2. 「均分预览」按钮 → 表格显示五机份额（机名+主体名+本数+书名列表）
3. 「启动」→ **confirm 弹窗**（汇总：batchId/总本数/每机份额/参数/路径 王伟组>自动生成素材>日期）→ POST start
4. 运行态：轮询 `/api/dispatch/status`（运行中 5s/空闲 15s）→ 每机 ok/fail/parked 徽章 + 当前本 + 熔断原因；「停止」「续接」「补跑模式(re)」按钮
5. 主体名只读展示（按机锁定）

**验收**：浏览器手测——粘贴 50 本预览=10×5 无重复；confirm 取消=零请求；运行态徽章随 status 变化；原看板五机卡片渲染无回归（视觉 diff）。

## T6 · 真机小批验收（设计 §7.4）

**做什么**：面板起一批 5 本（每机 1 本、平台选已有书的、路径硬约束值）→ 走完全链 → 核对：各机台账 1 行 ok、`dispatch-last.json` 落盘、进度条/徽章正确、**上传路径=王伟组>自动生成素材>当天日期**（查机器侧 state.special/group/cl_ids）。

**验收**：5/5 ok + 路径三字段全对 + 中途点 stop 后在途本完成不再派新本 + 面板重启后点 start=续接同 batchId（不新建）。

## T7 · 四端同步收尾（依赖 T1-T5 全绿）

**做什么**：按 skill `three-device-sync`——改动人 `runner/l5-dispatch.mjs`、`runner/panel/cust-watch.mjs`、`runner/panel/cust-watch.html`；四端 `bash runner/sync-manifest.sh` md5 比对不一致=0；远端 `node --check`；`runner/tmp/free-orch2.mjs` **不同步**（tmp 排除）。

**验收**：四端核对一行回执「受管 N 条，不一致 0 条」+ 三文件远端 `node --check` 绿（HTML 除外）。

---

## 风险与回退

| 风险 | 处置 |
|---|---|
| T1 抽取改坏 CLI 已验证语义 | 先备份 `free-orch2.mjs.bak-<ts>`；T2 回归秒退+零写入是硬闸，不过=回退备份 |
| 面板重启丢执行循环 | 设计内行为（台账断点兜底）；T6 必测续接 |
| 在途批与开发冲突 | 当前两批已终态，开发窗口干净；引擎文件改动前 `grep` 确认无 free-orch2 进程在跑 |
| snapshot 回归 | T3 基线先行，T4/T5 每次改完 diff |
