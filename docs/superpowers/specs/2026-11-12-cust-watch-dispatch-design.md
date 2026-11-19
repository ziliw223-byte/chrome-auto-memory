# cust-watch 看板 + free 分支调度一体 · 设计

> 日期：2026-11-12 ｜ 状态：待作者评审
> 前置：`runner/panel/cust-watch.mjs`（Mac 19230 五机只读看板）+ `runner/tmp/free-orch2.mjs`（freebatch-20261112-qm50 实证跑批编排器）
> 作者四轮拍板：①改红线看板+调度一体 ②粘贴书单+自动均分 ③参数可改+整批控制 ④抽共享引擎模块 ⑤上传路径明确到 王伟组-自动生成素材-当天日期

## 1. 目标

在五机实时看板（cust-watch）上直接完成 free 分支任务的**分配 → 提交 → 监控 → 断点续跑**全流程，不再需要手写/手跑 `free-orch2.mjs`。

**成功标准**：面板粘贴 50 本 → 均分预览 → confirm 启动 → 五机逐本提交（等锁/熔断/台账与 CLI 完全同语义）→ 面板实时显示每机 ok/fail/parked → 面板停/续/补跑，全程不碰终端。

## 2. 红线改写（前置授权）

| 原（2026-11-11） | 新（2026-11-12 作者令） |
|---|---|
| 只轮询 6 个 GET，绝不调任何 POST；本服务零写端点 | **看板区只读轮询不变**；新增调度区 4 条端点，`start` 必带 `confirm:true`（与 L5 面板同闸）；`stop` 只置标志不杀在途本 |

不变的红线：凭据不读不打印、失败禁自动重跑（补跑须显式模式+确认）、熔断参数不放宽、只碰 panel HTTP 接口不碰跑手文件本体。

## 3. 架构

```
Mac 19230 cust-watch.mjs（唯一入口，进程内常驻执行态）
├─ 看板区（现有，零改动）：6 GET 轮询五机 → /api/snapshot
├─ 调度区（新增 4 POST/GET 端点 + 1 条只读代理）：
│    GET  /api/dispatch/status     读台账聚合（每机 ok/fail/parked/当前本/熔断原因）
│    POST /api/dispatch/preview    均分试算（纯函数，不落盘）
│    POST /api/dispatch/start      {confirm:true,...} → 起执行循环
│    POST /api/dispatch/stop       置停止标志（在途本跑完即止）
│    GET  /api/dispatch/presets    服务端代取五机 /api/l5/free/presets（只读代理）
│         ⚠️ 必须服务端代取：panel CORS 闸只放行同端口源，cust-watch 前端
│            （origin 19230）直连各机 19223/19226 必被浏览器拦。
│            此端点只进前端缓存、不进 /api/snapshot → snapshot 零变化条款不受影响。

runner/l5-dispatch.mjs（新·共享引擎，放 runner/ 入四端同步集）
    从 free-orch2.mjs 抽出：waitLockFree / submitOnce / 三熔断 / 台账 jsonl /
    份额校验 / 五机 MACHINES 表 / 本地进度写（l5-free-progress-<alias>.json）
    ⚠️ scp 回写各机进度条的段落留在 CLI 薄壳（面板有自己的 status 端点，
       不需要 scp；引擎不 import child_process.scp → 面板侧零文件外发）
runner/tmp/free-orch2.mjs（改薄壳）→ import l5-dispatch（CLI 用法/日志/scp 进度回写不变）
runner/panel/cust-watch.mjs      → import l5-dispatch（面板驱动）
runner/panel/cust-watch.html     → 新增调度区 UI（书单粘贴/均分预览/confirm/启停补跑/status）
```

单一真源：熔断参数、台账格式、等锁语义只有一份实现；CLI 与面板行为必然一致。

### MACHINES 表规格（键位锁死，防台账失配=重复提交）

共享表**以 free-orch2 的 `alias` 为唯一键**（台账/份额文件名全按它），看板区的 `id` 仅作显示别名，两字段并存不混用：

| alias（键，台账/份额文件用） | 看板 id（显示用） | name（主体名，锁定） | url |
|---|---|---|---|
| `desktop-30evfln` | `c` | 王伟 | http://desktop-30evfln:19223 |
| `xdn` | `xdn` | 徐丹妮 | http://100.82.229.7:19223 |
| `xyj` | `xyj` | 谢雨洁 | http://100.96.121.38:19223 |
| `wyh` | `wyh` | 文海燕 | http://desktop-qrjhkol:19223 |
| `scj-1` | `scj1` | 王伟 | http://scj-1:19226 |

### batchId 生命周期（防绕台账重复跑）

- `start` 时若 `dispatchState` 无活动批 → **生成新 batchId**（`freebatch-YYYYMMDD-HHMM-<4hex>`）并**立即持久化** `runner/tmp/dispatch-last.json`
- 面板重启后读该文件恢复「当前批」→ 再点 start = **续接同 batchId**（台账终态跳过），绝不静默新建
- 用户显式点「新批」才换 batchId（旧批台账保留可查）
- CLI `FREE_BATCH` env 覆盖语义不变

## 4. 数据流

1. **分配**：粘贴书单（一行一本）+ 均分规则（缺省均分，余数按机器顺序取整）→ `POST preview` 返回五机份额预览（含每机主体名/平台/参数摘要，纯试算不落盘）
2. **启动**：`POST start {confirm:true, batchId, shares|books+rule, params}` → 写 `runner/tmp/<batchId>-shares.json`（沿用本批格式）→ 进程内起五机并行循环，逐本 `POST 各机 /api/l5/free`
3. **监控**：逐本终态追加 `<batchId>-<alias>.jsonl` → `GET status` 聚合（与 CLI 台账逐字节同格式，可互查）
4. **断点**：再点 start=同 batchId 台账终态本自动跳过（零写入续接）；**补跑模式**（只跳 ok）须二次确认，对应 CLI `re`
5. **停止**：置 flag → 当前本跑完停止派新本；在途本让平台跑完（硬杀留半成品状态，禁）

### 主体名与路径（按机锁定，面板不可改）

| 机 | 主体名 | 上传路径 |
|---|---|---|
| 机器C（王伟） | 王伟 | **王伟组 > 自动生成素材 > 当天日期**（五机该目录已实测存在；`cl_ids` 按 date 解析） |
| 丹妮 / 雨洁 / 海燕 | 徐丹妮 / 谢雨洁 / 文海燕（客户机硬约束） | 同上 |
| scj-1 | 王伟 | 同上 |

路径经 panel `handleL5Free` 的 `special/group` 字段 → tt5-orch `pathEnv()` → `CL_SPECIAL_NAME/CL_GROUP_NAME` → `cl-getids` 解析 id。2026-11-12 实证：`cl_ids=12400214961,12031343827`（王伟组）。

## 5. 参数表单（缺省=2026-11-12 拍板值）

| 字段 | 缺省 | 可改 | 校验 |
|---|---|---|---|
| 日期 | 当天 | ✓ | `11.6` / `2026-11-06` 格式 |
| 音乐组合 | 女频,现代,虐 | ✓ | 下拉取 `/api/l5/free/presets` 词表真源 |
| 背景图组合 | 女频,现代,虐 | ✓ | 同上 |
| 解压/滚屏 | 1 / 1（作者 2026-11-13 令「所有批缺省恒 1」，推翻 11-12 的 2/2） | ✓ | 0-10 整数 |
| 阶段 | gen+dl+up 全开 | ✓ | 至少一项；up 勾选强制 dl |
| 平台 | qimao | ✓（白名单 qimao/dianzhong/jiuzhou/fanqie） | 面板下拉 |
| port | 固定 9226 | ✗ | 不进表单（panel `clPort()` 缺省即 9226，与 CLI FIXED 等价） |
| 主体名 | 按机锁定 | ✗ | 预览区显示 |
| 上传路径 | 王伟组/自动生成素材/日期 | ✗（永久硬约束，作者 2026-11-12 令「以后都得上传到指定路径」） | 预检目录存在，缺失=停问禁新建；历史已传品精组的 24 本**不挪**（作者同日令） |

### 熔断/超时（沿用实证参数，禁放宽）

- 连续 400×5 / exit5 无书×10 / exit2 端口死×8 → **该机熔停**，status 显示原因，等作者裁决
- 网络失败重试 3（提交未达=无写入，非业务重跑）；等锁 180min；单本流 150min
- 失败本进台账 `fail`（含 exit/tail），**不自动重跑**；补跑=显式模式

## 6. 执行态与故障语义

- 执行循环在 cust-watch 进程内（与 tt5-orch 同型 async 循环）；**面板重启=循环丢失**，台账逐本落盘 → 重新 start 即断点续接（同 L5 孤儿批语义，不丢不重）
- `stop` 只置 flag；在途本依赖各机 panel 自身完成（Mac 侧不再收流也不断机器侧）
- 单实例闸：`dispatchState.running` → 重复 start 返 409；五机侧另有各机 panel 锁（waitLockFree 兜底）
- 执行期间看板轮询照常（互不阻塞）；调度区与看板区共享同一 MACHINES 表

## 7. 测试与验收

1. `node --check` ×3（l5-dispatch / cust-watch / free-orch2）+ HTML 手工冒烟
2. **CLI 回归**：free-orch2 对全终态批跑 `first` → 秒退 0 本，证明薄壳等价（日志格式逐字节不变）
3. 面板级：preview 均分纯函数（50 本→10×5 无重复、并集=全书单）；start 缺 confirm→400；status 与台账逐条对账；stop 后在途本完成不再派新本；**presets 代理返回词表且不进 snapshot**
4. **真机小批**：5 本（每机 1 本）从面板走完全链 → 绿了才放真批
5. 回归面：cust-watch 原 6 GET 看板零变化（snapshot 逐字段比对；presets 代理为新增独立端点，不改 snapshot 结构）

## 8. 交付物与范围外

- 代码：`runner/l5-dispatch.mjs`（新·共享引擎）、`runner/panel/cust-watch.mjs`（加调度区 4+1 端点）、**`runner/panel/cust-watch.html`（调度区全部 UI：书单粘贴/均分预览/参数表单/confirm 弹窗/启停补跑/状态表——主要工作量在此）**、`runner/tmp/free-orch2.mjs`（改薄壳）
- 本设计档 + 实施计划
- **范围外（YAGNI）**：逐本改派/单本跳过、txt 主流接入、非 Mac 部署、进度 scp 回写各机、上传路径自定义（v1 锁死王伟组）

## 9. 风险与已知边界

- 面板重启丢循环是**设计内行为**（断点续跑兜底）；需在 UI 明示「重启后点 start 续接」
- 五机 MACHINES 表在 l5-dispatch 单源，cust-watch 与 CLI 共用——改机器清单只改一处
- `runner/tmp/` 不入四端同步集：l5-dispatch 若放 `runner/` 则入同步（Mac 真源改动须走四端同步铁律）；free-orch2 留 tmp 不同步
- 与在途 free 批互斥：dispatch start 前读各机 lock，有活锁=拒绝启动（防双跑）
