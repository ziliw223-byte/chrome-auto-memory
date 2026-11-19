# `session-worker-port-busy`（L4「策略未保存 · exit 200」）根因与根治 · 2026-11-19

## 1. 症状与显示链路

作者现场三行提示：

```
策略未保存 · exit 200
提交未完成 · 请核对
被拒：session-worker-port-busy 自动会话未就绪，未执行任务或切换在途账号
```

| 文案 | 出处 | 含义 |
|---|---|---|
| `被拒：… 自动会话未就绪，未执行任务或切换在途账号` | `runner/panel/panel.mjs` `selectedSession` catch → `runner/panel/l4.html` 「被拒」分支 | **起跑前被拒**，未 spawn 跑手 |
| `策略未保存 · exit 200` | `l4.html` 存档列：`exitCode` 记的是 **HTTP 状态码 200，不是跑手退出码**；`saveState='not-sent'` 由 `durableL4Run` 兜底填 | 策略一次都没发 |
| `提交未完成 · 请核对` | `l4.html`：`autoSubmit=true` 但 `submitState` 为空 | 自动提交自然也没发生 |

**零写入结论**：拒绝点在组合分配 / ensure-port / spawn `cl-run4` **之前** → 商品格、组合账、策略、广告提交全部未碰，**无重复风险，直接重跑即可**。

## 2. 根因

`runner/account-session-manager.mjs` `workerFor()`：

```js
let workerLease = acquire('session-worker:'+profile);   // 拿到了
...
portLease = acquire('port:'+worker.port);
if (!portLease) throw Error('session-worker-port-busy'); // ← 秒抛（2~3ms）
```

能抛出它 ⇒ **worker 租约空闲、端口租约被别人占**。占端口且不持 worker 租约的唯一持约者 = `arm()` 空闲关停计时器（原 `idleMs=120000`）：

```js
setTimeout(async()=>{ timers.delete(profile);
  const lease = acquire('port:'+worker.port);        // 只拿端口租约
  try { if (await owns(worker)) await stop(worker) } // killPort ≈ 6~9s 持约
  finally { release(lease) } }, 120000)
```

- 计时器回调**不持有 `session-worker:` 租约**，`cancel()` 只能取消尚未触发的回调，已在跑的拦不住；
- `stop` → `chrome-ctl.mjs killPort` = `SIGTERM → 睡5s → 探测 → (SIGKILL) → 睡1s → 探测` ≈ **6~9 秒持约**；
- 落进窗口的请求拿到 worker 租约后抢不到端口租约 → 立即抛。

命中率：9s / 120s ≈ **7.5%**（作者流程恰好「上一单结束 +2 分钟再发下一批」，几乎正中）。

## 3. 现场证据（电脑D，panel 日志 `runner/tmp/login-worker-release.4ayhl6/updated.log`）

| 北京时间 | 事件 | 与上一次会话释放的间隔 |
|---|---|---|
| 11-19 03:47:52 | L4 首跑《我的头顶只会说是或不是》凤凰 `exit=6`（真跑手失败，ledger=quarantined）→ 释放并 arm | — |
| **11-19 03:49:55** | 恢复重跑 → **`session-worker-port-busy`**（落 `runner/tmp/l4-recovery/9764b1a2-*.json`，`error` 字段即此码） | **+123s** |
| 11-19 04:10:46 | L1 宜阅成功 → 释放并 arm | — |
| **11-19 04:12:49 / 04:12:50** | L1 宜阅连续两次 `session-worker-port-busy`（`total_ms=2/3`） | **+123s** |
| 11-19 04:13:03 | 重试成功（1206ms，worker 重拉） | 窗口已过 |

两例都精确落在「释放 +123s = 计时器触发后 3s」的关停持约期内。机器1 侧仅 1 次 accset `probe` 同码（11-18 20:31Z，随后成功），无 L1/L4 实例；机器C、三台客户机 `l4-recovery` 无此码。

⚠️ 那条 `exit 6` 是**另一件事**（首次尝试真实失败，ledger 已 `quarantined`），与本报错是两次不同事件，恢复记录里两者被合并显示，勿混为一谈。

## 4. 根治（2026-11-19 作者令三点，已落 `runner/account-session-manager.mjs`）

1. **不秒抛**：`takePortLease(profile, port)` 抢不到端口租约 → 250ms 轮询等待 **≤20s**（每轮重新取约 = 二次自检，覆盖 killPort 6~9s 窗口），超时才回同一错误码；另在拿到 worker 租约后**先 `cancel(profile)` 撤尚未触发的关停计时**再等约。
2. **arm 二次自检**：关停回调先查 `pending`（有任务在等约）→ **放弃本轮关停**、只重排下一轮；拿到租约后再查一次。
3. **`idleMs` 2 分钟 → 10 分钟（600000）**：关停窗口命中率 7.5% → 1.5%，且即便撞上也只等几秒不再报错。env `SESSION_WORKER_IDLE_MS` 可覆盖（`300000`=5 分钟、`=0` 不自动关停）；显式传 `idleMs`（自测档 `:0`）仍最高优先。

推荐值理由：session worker 是 `--headless=new` + `renderer-process-limit=2`，多驻留 8 分钟的内存代价可控；若内存吃紧用 env 调 300000 即可，无需改码。

## 5. 验证

- `/tmp/fixcheck.mjs` 三场景，**两台执行机各跑一遍**（隔离副本、零平台请求）：

| 场景 | 旧码（改前备份） | 新码（已发布） |
|---|---|---|
| A 端口被外部持约 1.2s | **0ms 抛 `session-worker-port-busy`**（复现报错） | **1252ms 等窗口后成功** |
| B arm 触发时有任务在等约 | — | 放弃关停 `stops=0` |
| C 无竞争空闲关停 | — | 照常发生 `stops=1` |

- `runtime-auth-contract-selftest` **73/73 绿**（真实 runtime + 生产 manager）。
- 另 4 个自测红：用**改前备份**做新旧 A/B，失败**逐字相同** → 存量失败（`panel.mjs` 新增 `acc-set-rejected` 守卫、vm 沙箱缺 `resolveLoginTestKey`、e2e 要求 source-only 夹具目录），与本次无关，按窗口边界不代收尾。

## 6. 发布与重载

- 覆盖预检 `check --peer m1,d` exit 0 → 各机备份 `runner/tmp/bk-account-session-manager-20261119.mjs` → scp → `node --check` 三端过 → `mark` 记基线；`docs/KEYWORDS.md` 已录入本词。
- 重载用 `env -i + 原 cwd + 原 argv + 原 stdout 落点`，启动环境/机器角色/会话记录/窗口逐项保留：
  - 机器1：15:15:05 新 banner，重启后 42 req / 42 res 全对、0 error；**取证=旧 panel 在 07:11:00–07:15:05 空窗 0 req/0 res，kill 时真空闲**（首版在途判定漏了 `fh/yy` 子进程，事后以日志窗口补证）。
  - 电脑D：加强判定（panel 子进程 + 全部 runner 进程 + 近 60s 日志活动）两次 `BUSY-ABORT` 拦下在途批次，**15:22:49 空闲后重载**，`http=200`、0 error。
- 机器C、三台客户机未改未推。

## 7. 边界

- 本档只解释并根治「起跑前被端口租约闸秒拒」这一类；L4 各类 exit 码、`exit 6`、ledger `quarantined` 另有各自 RCA。
- 同批收尾时发现的**非本任务公共漂移**（共有文件 md5 不等 16 条 + M1 缺 6 + D 缺 7）已单独列方向呈报，不属本档范围。
