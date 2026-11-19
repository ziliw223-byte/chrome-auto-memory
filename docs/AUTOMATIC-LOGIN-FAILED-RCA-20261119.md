# `automatic-login-failed`（L4「策略未保存 · exit 200」第二例）取证与观测补强 · 2026-11-19

> 与同日 `SESSION-WORKER-PORT-BUSY-RCA-20261119.md` 是**两个不同错误**，勿混：
> port-busy = `workerFor()` 抢端口租约秒抛（已根治）；本档 = `load()` → `authenticate()` 自动重登失败。

## 1. 症状

```
策略未保存 · exit 200
提交未完成 · 请核对
被拒：automatic-login-failed 自动会话未就绪，未执行任务或切换在途账号
```

显示链路同前档：`panel.mjs` `selectedSession` catch → `l4.html` L1283 `被拒：${j.error} ${j.note}`、
`exitCode:status`（HTTP 200 非跑手退出码）、`saveState='not-sent'` → 「策略未保存」「提交未完成」。

**零写入**：拒绝点在 `selectedSession`（L4 分配格位之前）→ 商品格/组合账/策略/提交全未碰，重跑安全。

## 2. 现场（电脑D `runner/tmp/l4-recovery/0adf7b98-*.json`）

| 项 | 值 |
|---|---|
| 时间 | 2026-11-19 **16:49:30 → 16:49:46（仅 16 秒）** |
| 书/平台 | 宜阅《转校第一天，我踹了联姻对象》 accSet=`bid-3` |
| pid | 109022（= 当时 panel） |
| result | `{ok:false, error:"automatic-login-failed", note:"自动会话未就绪…", saveState:"not-sent", autoSubmit:true}` |
| 频次 | **全日仅 1 次**；之后 22 条 recovery **全部 ok:true**（含同书 16:56:43 成功、`bid-3` 16:55 起连续成功）→ **已自愈、未复发** |

## 3. 与上次修复无关（证据）

D 机四件与 Mac 逐字节相等：`account-session-manager.mjs=a72576e8…`、`panel.mjs=72e7253d…`（改前）、
`account-session-runtime.mjs=66b7e0b3…`、`account-session-policy.mjs=32716852…` → port-busy 修复在位，这是**另一条路径**。

## 4. 错误链

`panel.mjs` L4 自定义档 → `selectedSession('创量',…)` → `manager.load()`：

1. panel **16:45:40 刚被另一窗口热补重启**（`.l4-pool-release-1795077908474/panel.mjs.before` mtime 16:39:33、`panel.mjs` mtime 16:45:39、新 pid 109022）→ 内存态 `loadedKey` 清空；
2. 重启后 `keepalive` 报 4 平台 `stale 回执不复活…请重新测试登录`（番茄/知乎/边锋/九州）；创量 worker Chrome 本身活着（16:35:36 起）；
3. 16:49:30 首次 load 创量会话 → 快照 `verify` 未过 → 走 `authenticate()` 跑 `cred-login-test.mjs`；
4. **16 秒内子进程返回非 ok**（450s 预算远未到 = 快速失败，非超时）→ `diagnosticReason` 归 `unclassified-failure` → `account-session-runtime.mjs:36` 映射 **`automatic-login-failed`** → `account-session-manager.mjs:114` 抛出 → `panel.mjs` catch 返回 `ok:false`。

**时机**：panel 重启（16:45:40）→ 首次创量会话加载（16:49:30）= 4 分钟后。

## 5. ⛔ 为什么日志查不到更多（两个观测缺口 → 本次补强）

1. **panel.log 在 16:49:30 整窗 0 行**：`selectedSession` 的 `catch` 只 `return {ok:false,…}`，不打任何日志
   （对比 testlogin 路径 `panel.mjs` 有 `diagnostic.child/finish`）。
2. **L4 路径不传 `onAuthentication`**（原只传 3 参）→ `accset-diagnostics` 的 `child()` 不被调用 →
   `accset-diagnostics-v1.jsonl` 最后写入停在 04:38，这次失败的 `exitCode`/`stage`/`signal` **没落盘**。

→ 故**最后一环（cred-login-test 那 16 秒为何失败：CDP 连接？登录被拒？快照 restore 后复核不过？）现有日志无法确定**，未臆测。

## 6. 方案 A 补强（2026-11-19 作者勾选，已落 `runner/panel/panel.mjs`）

| # | 位置 | 改动 |
|---|---|---|
| 1 | `selectedSession` 签名 | 末尾新增第 7 参 `onAuthentication = null`（**其余 8 处调用点均 ≤6 参 → 零扰动**） |
| 2 | `load()` 调用 | `lane` 提为局部变量并把 `onAuthentication` 透传进 `ACCOUNT_SESSIONS.load(…,{lane,onAuthentication})` |
| 3 | `selectedSession` catch | 新增 `console.error('[accsets] selectedSession 拒绝 plat/acc/lane/error/stage/exit/signal/timeout')` → 下次复现 panel.log 直接有真实 exitCode |
| 4 | L4 调用点 | 自建 `beginAccsetDiagnostic` + `observeAuthentication` 回调 + `finish()` → L4 路径的会话拒绝也写 `accset-diagnostics-v1.jsonl` |

- **不动 `accset-diagnostics.mjs` 的 `OPS` 封闭词表**（新 op `l4-session` 走既有 `unknown` 兜底），以免扩大改动面、撞别窗口存量红自测。
- 行为面：成功路径 `onAuthentication` 不触发 → **零额外写入**；返回值形状未变（`l4.html` 渲染不受影响）。

## 7. 验证

- `node --check` 三端过；三端 md5 **`d81476bf5a8a51266e398020d9c0b897`** 一致；`mark --peer m1,d` 记基线。
- 自测：`accset-diagnostics 86/86`、`l4-recovery-backend 32/32`、`panel-run-cleanup 40/40`、`keepalive 37`、`l4-diagnostics 17/17` **绿**。
- **4+2 个红全部 A/B 判为存量**（用改前备份 `bk-panel-20261119-obs.mjs`=72e7253d 跑，失败逐字相同）：
  `panel-l4-contract` / `verified-session-store` / `panel-ledger-scope` = 沙箱未注入 `CUSTOMER_PANEL`、`l4PoolSize`；
  `accset-save` = 夹具断言（"session selection carries exact account credentials…"）。
  → 属 panel 漂移/夹具要求，**不代其他窗口收尾**。
- panel 重载：机器1 `270949 → 273056`（env 22 项原样、http 200）；电脑D 等在途批空闲后重载（当时 3 个 `cl-run4` + 3 个 `cred-login-test 创量` 在跑 = 正是本改动覆盖路径，禁打断）。

## 8. 边界

- 本档只解释并补观测「起跑前被会话认证闸拒」这一类；`cred-login-test` 真实失败原因**待下次复现由新日志定夺**。
- 改动来自另一窗口的 l4-pool 工作并存（`.l4-pool-release` 备份 + 16:45:40 重启），非本窗口产物，未代其收尾。

## 9. 第二次复现（17:37 / 17:49 / 17:51）→ 方案 A 当场抓到根因 = `ws-closed`

方案 A 落地后**当场**抓到真实失败原因（此前完全不可见）：

```
[accsets] selectedSession 拒绝 plat=创量 acc=A lane=9236
          error=automatic-login-failed stage=auth exit=1 signal= timeout=false
```

`exit=1`、**非超时非信号** → `cred-login-test.mjs:614` `process.exit(r.ok?0:1)` 自判失败。

**根因链**（追到最底层）：

`selectedSession` → `manager.load()` → `authenticate()` → spawn `cred-login-test` **exit=1**
→ `testSysRunner()` spawnSync **`cl-keepalive.mjs`**（无 `--check`）→ `logged=false`
→ **`cl-keepalive` 自身 exit≠0，原因 = `error=ws-closed stage=probe`**

`logs/20261119.jsonl`（`cl-keepalive` 的 `logx` 落盘）：

```
09:36:36  ka_check fresh=True                              ← 还正常
09:36:42  5 个创量 worker 同秒重启（PPID=panel，旧 pid DEAD）
09:37:02  ka_check fresh=False error=ws-closed stage=probe ×5  ← 五连败
09:37:20  ka_refresh + fresh=True checkOnly=True              ← 已恢复
```

`ws-closed` = `cl-keepalive` 的 CDP WebSocket 在 `probe()` 阶段被关（`ws.onclose` 把 pending 全 reject）。
`probe()` 发的是页内 12s 超时 `fetch(cli1.mobgi.com/getMainUserInfo)`，ws 在此期间断了。
失败 detail 是中文（`创量 登录未过（跑手 exit=3）：…`）不含闭合词表 token → `unclassified-failure` → 映射该码。

**特征**：批量成簇（4~7 次同时）、**全天 20 次 `ws-closed`**、分布 08:38/08:49/09:16/09:17/**09:37**/09:49/09:51。

**已排除**：
- **非本次方案 A 改出**——最早 `ws-closed` 在 16:38 北京、17:16 北京，均早于 D 机 panel 重载（17:22:47）；
- 无 OOM（`dmesg` OOM 行数=0）；无 Chrome 崩溃（创量 profile `Crashpad/reports` 近 3h **0 个 dmp**）；
- **worker 进程没死**（17:36:42 后 pid 未变仍失败）→ **页面/tab 层 ws 断，非进程死亡**；
- 内存紧张是放大器：total 7829MB / available **947~1907MB** / chrome 进程 **205~215**。

**未定的最后一环**（现有日志分不开，不猜）：① 并发 `resetBrowserState`（`Target.closeTarget` 关页 + 导航 `about:blank`）关掉正被 probe 的 page；② renderer 在 12s fetch 中无响应被回收。

## 10. 方案 B1 观测补强（2026-11-19 作者勾选，纯观测零行为改动）

| 文件 | 改动 | 目的 |
|---|---|---|
| `runner/cl-keepalive.mjs` | ① 模块级 `curPageUrl/lastCdpAt/wsClosedAt`；② `send()` resolve 包一层记 `lastCdpAt`；③ `connect()` 记 `curPageUrl`；④ `ws.onclose` 记 `wsClosedAt`；⑤ `fail()` 的 `logx` 带诊断字段 | **`evalGapMs = wsClosedAt − lastCdpAt`** 是区分两嫌疑的同步判据：**gap 大 = renderer 早已无响应**；**gap 小 = 刚被外部关页**。另带 `port/pageUrl/wsReadyState/pageOrigin/pagePath/pageReady` |
| `runner/account-session-manager.mjs` | `arm()` 5 个分支全加 `console.error('[sess-arm] …')`（放弃①/租约被占/放弃②/关停+完成/跳过+异常） | `arm` 此前**完全无日志**（0 个 console）= D 机 5 worker 同秒重启查不到谁关的根源；走 **stderr** 不碰 stdout JSON 契约 |

- **`fail()` 未改 async**：它有 **10 个同步调用点 + 顶层 2 个**，改 async 会破坏控制流。
- `arm()` 的 `catch{}` 改为打日志**但仍不抛出** = 行为不变。
- `cl-keepalive.mjs` 每次 spawn 读新码（**无需重载**）；`account-session-manager.mjs` 被 panel 静态 import → **已重载两台 panel**（M1 `277375→288430` envc=40 原样、D `130857→155693` envc=18 原样，均 http 200）。

**验证**：
- `node --check` 三端过；三端 md5 `cl-keepalive=9858c35d…`、`account-session-manager=5f1b5b16…` 一致，基线已 mark（记 4 拒 0）。
- **零写入冒烟**（D 机 `CL_PORT=36661 … --check`）：`exit=3 port-unavailable` 属预期，**新字段已落盘** `{'error':'port-unavailable','stage':'connect','port':'36661','pageUrl':''}`，既有原字段照旧 → 无 TDZ/引用错误、行为不变。
- 自测：`runtime-auth-contract 73/73`、`retained-session 570`、`accset-diagnostics 86/86`、`keepalive-selftest` **绿**；另 4 红（`account-session-policy`/`verified-session-store`/`account-pool-identity`/`acc-probe`）经 **A/B（M1 仍是改前码）失败逐字相同 = 存量**，不代其他窗口收尾。

**待下一次复现取数**：`[sess-arm]` 行 + `ka_check` 的 `evalGapMs` 即可定夺第 9 节「未定的最后一环」。

## 11. B1 取证定夺（2026-11-19 19:40 复现）：根因 = **arm 空闲关停后批量重拉，新 Chrome 初始化期 CDP 200ms 被重置**

B1 打点**同时命中两条**，链条闭合：

**① `[sess-arm]` 揭示关停序列**（D 机 19:39:42–19:40:29，5 个创量 worker 被 arm 依次关光）：

```
11:39:42 空闲关停 port=37187 → 11:39:48 关停完成   ← 每个约 6 秒
11:39:53 空闲关停 port=37411 → 11:40:00 完成
11:40:03 空闲关停 port=36661 → 11:40:09 完成
11:40:14 空闲关停 port=38213 → 11:40:20 完成
11:40:23 空闲关停 port=36783 → 11:40:29 完成   ← idle=600000ms 到期
                    ↓ 29 秒后下一批 L4 集中到来
11:40:58 [accsets] 拒绝 lane=9238   ← 4 路同时
11:40:59 [accsets] 拒绝 lane=9236 / 9237 / 9239
11:40:59 [l4] 口=36661 启动（该路成功）→ 11:41:26 exit=0 ✅
```

**② `ka_check` 新字段给出定案判据**（`evalGapMs` 按 §10 设计）：

```
11:40:58 port=38213 gap=198 url=https://cl.mobgi.com/…/smart-assistant/batch ready=complete origin=https://cl.mobgi.com wsRS=1
11:40:59 port=37187 gap=202 …    11:40:59 port=37411 gap=198 …    11:40:59 port=36783 gap=200 …
```

| 判据 | 含义 | 实测 |
|---|---|---|
| gap **大**（秒级） | renderer 早已无响应（内存/渲染层） | ❌ 不符 |
| gap **小**（百 ms） | 刚被外部断掉 | ✅ **198~202ms** |

且 `pageUrl` 是**完整加载的业务页**（`ready=complete`、`origin=https://cl.mobgi.com`）、`wsRS=1`（OPEN→error）→ **页面正常、CDP 刚通 200ms 就被断**。

**根因链**：`arm` 空闲关停（§4 调大的 `idleMs=600000`）把 5 个创量 worker 全关 → 下批 L4 集中到来 → `workerFor` 见 `alive()=false` → **5 个 Chrome 同时 `launch()`** → 新 Chrome 初始化期 `cl-keepalive` 连上 probe → **CDP ~200ms 内被重置** → `ws-closed` → `cred-login-test` exit=1 → `automatic-login-failed` → 起跑前被拒。

**解释了全部既往疑点**：批量成簇 4~7 次同时（5 worker 同时重拉）／16~20 秒自愈（初始化完成即成功）／09:36:42 五 worker 同秒重启→09:37:02 五连败（同一机制，当时无日志）／与 L4 并发重叠时有时无（取决于 launch 时机，**非同口争抢**）／无 OOM 无 crash dmp（`gap=200ms` 排除 renderer 死）／36661 成功其余 4 败（先启动完成者胜）。

⚠️ 关联：`idleMs=600000` 是 §4 port-busy 根治时按作者批准调大的（原 120s）——**调大反而让关停更集中在下一批到来前**，此副作用由 B1 暴露。

**另证**：arm 首次触发（19:00:17）11 条全为「跳过关停（进程归属不符或已死）」→ registry 11 个 worker 中 **9 个 pid 已死未清理**（僵尸记录）；arm 跳过是正确防御，`workerFor` 靠 `alive()` 正常重建，非 bug。

## 12. 方案 E1 根治（2026-11-19 作者勾选）：`connectProbe()` ws 层瞬时断重连重试 1 次

`runner/cl-keepalive.mjs`（三端 `6e06bdb9…`）：

| 要点 | 实现 |
|---|---|
| 新增 `connectProbe(rearmMs)` | 包住 `connect()+probe()`；**只重试 `WS_TRANSIENT = {ws-closed, ws-open-failed, ws-open-timeout}`**；`port-unavailable`/`business-page-missing`/登录与身份失败等真问题**立即上抛**（禁拖时间） |
| 重试前清理 | `ws.close()`+`pending.clear()`+**重置 `pageState/wsClosedAt/lastCdpAt`**（防上一轮诊断值串进本轮 `evalGapMs`/`pageUrl`） |
| 重试前重新 `arm(rearmMs)` | **否则旧 watchdog timer 在重试窗口内触发会把整个进程 fail 掉、重试白做** |
| 两处调用点 | `arm(); let p = await connectProbe(75000)` 与 `arm(30000); p = await connectProbe(30000)`（各自传本段 watchdog 预算） |
| 间隔 | 2s（`console.error` 打 `[keepalive] ws 层瞬时断（…）→ 2s 后重连重试（第 N 次）`） |

⚠️ **必须 `return await probe()`**：写成 `return probe()` 则 rejection 跳过本函数 catch 直接漏到外层，**重试失效**。
⚠️ **`fail()` 仍不改 async**（10 同步调用点 + 顶层 2，见 §10）；重试在主流程做，不在 `fail` 做。

**验证（零写入）**：
1. **mock CDP server 实测核心路径**（连接#1 握手后 50ms 断开复刻 `ws-closed`，连接#2 正常应答）：
   ```
   [mock] 连接#1：握手完成 → 50ms 后断开（复刻初始化期 ws-closed）
   [keepalive] ws 层瞬时断（ws-closed）→ 2s 后重连重试（第 1 次）   ← ★重试触发
   [mock] 连接#2：正常应答                                          ← ★重连成功
   exit=3 耗时=2197ms（≈2s 间隔），最终 identity-mismatch stage=probe  ← probe 完整执行
   ```
   `identity-mismatch` 系 mock email 与真实 config 不符 = **真问题被正确上抛、未无限重试**。
2. 活口 `--check` → `exit=0 fresh=true`、重试日志 0（正常路径不破坏）。
3. 死口 `CL_PORT=59999` → **61ms 快速失败**、重试日志 0（**非 ws 错误不重试**，未被拖慢）。
4. `node --check` 三端过；自测 `retained-session`/`keepalive`/`accset-diagnostics`/`runtime-auth-contract` 全绿。
5. `cl-keepalive.mjs` 是**每次 spawn 读新码 → 无需重载 panel**（`account-session-manager.mjs` 已在 §10 重载过）。

**待观察**：下次真实复现若仍出现拒绝 → 看 `[keepalive] 重连重试` 是否出现且第二次成功；若两次都 `ws-closed` → 说明断持续 >2s，需再拉长间隔或改 §10 的 E4（`launch()` 后等 Chrome 完全就绪）。
