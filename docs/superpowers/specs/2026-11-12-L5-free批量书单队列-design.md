# L5 · free 分支批量书单 + 逐本串行队列 设计

> 日期：2026-11-12 ｜ 状态：已确认（作者四点拍板见 §1.2）｜ 关联：`docs/superpowers/specs/2026-11-11-L5平台免费内容面板-design.md`（单本 free 支流，本设计为它的批量二期）

## 1. 背景与目标

### 1.1 现状

- 面板 `runner/panel/l5.html` 的「平台免费内容」页签只有**单行书名输入** `freeBook`，提交写死 `apiUrl='/api/l5/free'; nBooks=1`；能放书单的 `booksInput` 属「自定义内容」页签，切到 free 时整块隐藏（`pane-custom` hidden）。
- 后端 `POST /api/l5/free`（`panel.mjs handleL5Free`）单值 `book` → 单本 spawn `tt5-orch.mjs mode=free`；`l5-queue.mjs` 队列**没有任何 free 分支**（只服务 txt 批）。
- 批量目前只有一条路：外部编排器 `runner/tmp/free-orch.mjs`（书单落 `-books.json` → 逐本 POST 三台客户机 `/api/l5/free` → 靠 panel 单飞锁 409 + 等锁轮询排队 → jsonl 台账断点续跑）。要操作者会跑脚本，客户页面上做不到。

**成功标准**：用户在 free 页签粘一段书单（一行一本）→ 点「加入队列」→ 页面关掉/panel 重启后照样自动逐本跑完 → 进度条与结果仓库正常显示；现有单本 free 与 txt 批链路零回归；外部 `free-orch.mjs` 编排零改动可用。

### 1.2 作者拍板（2026-11-12 四问四答）

1. **整批一个平台**：平台取 free 页签下拉值，书单行内不标平台；要跑两个平台分两批入队。
2. **落盘队列 + 重启自动接续**：队列写盘，panel 重启后启动对账、queued 的书自动接续；页面只是看进度的窗口。
3. **熔停沿用 free-orch 实测线**：`HTTP400×5` / `exit5×10` / `exit2×8` → 停；（txt 队列的「同根因 3 本闸」不在 free 启用，但硬根因码 3/7/-1 立即全停沿用）。
4. **队内查重 + 已成功默认跳过**：L1 队内在队/在跑同书 → dup；L2 本队列历史 `done` 同参数同书 → 跳过并提示；L3 = 平台侧同名任务幂等预检（已有，不动）。

## 2. 架构

```
l5.html free 页签
  ├─ 单本 freeBook + 「提交」        → POST /api/l5/free          （原样不动，free-orch 外部编排依赖其流式回执）
  └─ 新增 书单 textarea + 「加入队列」→ POST /api/l5/free/enqueue   （新端点，只校验+入队，不跑）

panel.mjs 新驱动（与 txt 队列并列，共享同一把单飞锁 l5child）
  l5FreeKickNext() ─► streamL5Spawn(null,'tt5-orch.mjs',{mode:'free', …单本})
                            │ 一本 = 一次 spawn = 一个 free 批
                            ▼
              child close ─► 结算该本 done/failed ─► 熔停闸计数 ─► 再 kick 下一本
```

- **队列真源**：新文件 `runner/tmp/l5-free-queue.json`（原子写，同 `l5-queue.json` 形状；**不动** `l5-queue.json`，两队列互不串账）。
- **入队快照**（整批同参数，逐条条目内固化）：
  `{date, name, platform, music, image, deco, scro, special, group, stages, port, bookId?}`
- **单本粒度**：一本 = 一次 spawn。跑手 `tt5-orch/tt-free1/tt-api5` **零改动**（红线内：不为批量改跑手）。
- **模块划分**：
  - `runner/l5-free-queue.mjs`（新）：读写/入队查重/熔停闸/摘要——刻意**不**塞进 `l5-queue.mjs`，避免与 txt 队列双口径纠缠；两者共享的纯函数风格对齐（read/write/enqueue/gateOnFailure/gateResume 形状一致）。
  - `panel.mjs`：新端点 `POST /api/l5/free/enqueue`、`GET /api/l5/free/queue`（状态/徽标数据源；**`GET /api/l5/queue` 已被 txt 队列占用，禁复用**）、驱动 `l5FreeKickNext()`、批末结算接入、启动对账接入。**改动点必须含两处既有钩子**：① txt 批末 `l5AfterBatch` 末尾的 `l5KickNext()` 接续处（改为先 txt 后 free）；② txt 批末「成功即关端口」guard（补查 free 队列有 queued/running 则不关，见 §6）。
  - `l5.html`：free 页签加书单框、计数、队列徽标、按钮。

## 3. 排队与接续

- **FIFO**，`nextFreeGroup` = 取最老 `queued` 且参数签名相同的一段（同签名合并成群；跨签名排队但不混批）。
- **互斥**：free 与 txt 共享 `l5child` 单飞锁 → 天然同刻只有一个批在跑；外部 `free-orch.mjs` 继续靠 409 + 等锁轮询排队（它收 409 = busy，行为不变）。
- **优先级**：批末 kick 先试 txt 群、无则 free 群（free 不抢 txt 主链路）；free 批末同样先 txt 后 free。
- **运行中追加入队**：书单框 + 主体名在运行中保持可改（沿用现有 `disabled` 白名单口径），入队即生效，当前批结束后自动接续。
- **重启接续**：panel 启动 5s 的既有对账段里补 free 分支——free 条目 `running` 但 `l5child` 不活且外部锁不活 → 退 `queued`（断点续跑）；对账后若空闲且无 gate → kick。
- **停车**：`PAUSE_FLAG`、gate `paused`、停止/暂停意图对 free 队列同样生效；「解除全停」「重试失败项」「排队行单条删除（仅 queued）」三个按钮复用同一套语义。
- **进度**：驱动逐本回写 `runner/tmp/l5-free-progress.json`（`{batch?, machine?, total, done, ok, fail, remaining, current, updatedAt}`）→ 既有 `GET /api/l5/free/progress` → 既有 `freeProg` 进度条零改动。
  - ⚠️ 与外部 `free-orch.mjs` 的 scp 回写可能互相覆盖同一文件——**约定同一时刻只用一种批量入口**（页面批量跑时不开 free-orch，反之亦然），冲突只影响进度条显示、不影响队列本身。

## 4. 失败与熔停

- **单本失败**：记 `failed{exit, err, tail, fail_stage, done_at}` 继续下一本，**不自动重跑**（红线：禁 resume 自动补跑）。重试唯一入口 =「重试失败项」按钮 → `failed → queued`（清 `done_at/err`）。
- **熔停计数**（连续，成功即清零；计数器**按 reason 分桶**并行，不套 txt 队列的单 `count` 结构；形状上读写/gate 生命周期与 `gateOnFailure` 一致，落盘 `gate` 字段）：

  | 计数桶 | 判据（本设计队列路径无 HTTP 往返，故判据来自单本 spawn 的退出码/tail） | 阈值 | 触发动作 |
  |---|---|---|---|
  | `http400` | 单本 `tail`/`err` 文本命中 `HTTP` 后跟 `400`（`/HTTP\D{0,8}400\b/`，含平台接口 400、`stage=submit` 段接口类失败） | ×5 | `gate.paused=true`，note 记 `http400-x5`，剩余书留队 |
  | `exit5` | 退出码 = 5（内容库无此书） | ×10 | 同上，note `exit5-x10` |
  | `exit2` | 退出码 = 2（PORT_DOWN/传输异常） | ×8 | 同上，note `exit2-x8` |

  （入队段的参数非法 400 已被 §6 整单前置拦截，不进这里；若单本运行段始终不产生 400 类 tail，则该桶恒 0 = 不误触。）
- **硬根因码** `3/7/-1`（登录失效/锁冲突/spawn 崩）→ 沿用 `HARD_PAUSE_CODES` **立即全停**。
- **计数清零时机**：任一本成功、手动「重试失败项」「解除全停」、**新参数签名批首次入队**（签名定义同 §3 `nextFreeGroup`）——防止解除后立刻二次熔停。
- 全停后剩余书保留在 `queued`，作者看日志/台账后决定：解除全停续跑，或删行/重试。

## 5. UI（free 页签内增改）

1. `freeBook` 单行**保留** = 单本立即跑（零扰动，`/api/l5/free` 不变）。
2. 新增 `freeBooks` textarea「书单（一行一本，同平台）」+ `freeBookCount` 计数徽标；支持整段粘贴、去重、去空行（**不**补 `.txt`——free 无 txt 文件）。
3. 「加入队列」按钮：`freeBooks` 非空可用 → `POST /api/l5/free/enqueue`（body = 快照 + `books[]`）→ 回执逐本三值 **`queued` / `dup` / `skip`**（`skip` 备注原因=本队列历史同参数已成功；与 §7 自检词表同一套，全 spec 统一，**指回执值**禁再出现 `done`——队列条目的生命周期状态字段 `queued/running/done/failed` 照旧不动），非 queued 的行在 toast/回执区一行列明（**一次报全**，不挤牙膏）。
4. 队列徽标 `freeQueueInfo`：`排队 N · 在跑 · 失败 N · 全停`；配 `重试失败项` / `解除全停` / 排队行删除（复用 txt 队列按钮的显隐逻辑）。
5. 进度条 `freeProg` 零改动（§3）。
6. 运行中锁定范围：`freeBooks`、`freeName` 保持可改（追加入队），其余字段照旧锁。

## 6. 错误处理与校验

- **入队校验复用 `/api/l5/free` 同一套**（日期 `11.6`/`2026-11-06` 格式、主体名 1-20 字且**须以客户名开头**、平台 ∈ `qimao/dianzhong/jiuzhou/fanqie`、音乐/背景图 ∈ 预设叶子、deco/scro 0-10、书名 1-60 字、bookId 5-30 位数字）：**整单一次校验、一次报全**，任一非法整单 400 不入队（防半截队列）。
- 单本失败/熔停**只记录不自动补跑**；外部 `free-orch.mjs` 行为不变（它自己的 `re/split` 补跑语义照旧）。
- `tt5-orch free` 单本的退出码、`can_retry=false`、成功文本归档（`text/成功文本`）等口径全部继承，不新增分支。
- 两队列同时有活：`l5child` 保证串行；批末关端口（9231/9225/9226）的 guard 须**同时查两个队列**——`busyGuard` 已含 `l5child`，再补 `freeQueue 有 queued/running 就不关`（否则重演 2026-11-12 RCA F1「批末关口杀出连环 exit2」）。

## 7. 测试与验收

1. `node --check` 全部改动 `.mjs`（`panel.mjs`、`l5-free-queue.mjs`）。
2. **纯函数自检**（`runner/tmp/l5-freeq-selftest.mjs`，零写入）：入队三层查重回执三值（`queued`/`dup`/`skip`）、熔停三分桶计数与清零、参数签分组、对账退排队。
3. **面板冒烟（真机，非 Mac）**：入队 3 本假书单 → 看队列徽标与逐本开跑 → 第 1 本跑完自动接第 2 本 → 手动停止 → 重启 panel → 自动接续剩余本。
4. **回归**：① 单本 free 提交照旧（流式回执、`nBooks=1`）；② txt 批入队/接续/结算零变化；③ `free-orch.mjs first` 单本外部编排仍通（409 等锁语义不变）。
5. **四端同步**（skill `three-device-sync`）：改到的 `l5.html`、`panel.mjs`、新 `l5-free-queue.mjs` 收尾 md5 四端一致；`node --check` 过后才算完成。

> 红线：Mac 只改码不执行（禁本地跑跑手/面板）；真跑在客户机/机器1。

## 8. 风险与边界

- **不改跑手**是硬边界：批量 = N 次单本 spawn，代价是每本重复走 `tt5-pre` 准备段（约几十秒/本）；可接受（与 free-orch 现状一致），若未来要摊薄再单独立项。
- 两套批量入口并存（页面队列 / `free-orch.mjs` 脚本），**同时跑会互相 409 抢锁**——设计上安全（不会重复写平台），但进度条文件会互相覆盖；约定二选一。
- free 结果仓库按 `mode=free` 打角标（2026-11-12 已有），本设计不改结果仓库结构，仅队列文件为新真源。
- free 结果行 `name` 是**任务名**（`主体-书名-日期-分类`）不是纯书名 → 结算**不**复用 `settleRunning` 的按名匹配，改用「一本一 spawn 的退出码」直接判 done/failed（更准，且无匹配失败风险）。
- 平台侧同名任务幂等（L3）已由 `tt-free1` 承担，重复跑同书最多幂等复用、不会重复建任务。
