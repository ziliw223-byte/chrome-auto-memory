# RCA：点众「测试登录」`session-worker-owner-changed`（2026-11-20，分类 C）

## 症状
面板 `runner/panel/panel.mjs`（19223）· `jz1.html` 投放账户页，点众「测试登录」→ `✗ 登录测试未通过：session-worker-owner-changed`；2026-11-20 08:42–08:43 UTC `panel.log` 5 行 `[accsets] operation-failed requestId=…`（无原因）。

## 根因（A 段零写入取证复核通过）
2026-11-20 07:14:32Z 另一会话执行 `bash /tmp/chrome-restart/restart.sh`（**在会话管理器之外**）全杀全拉 Chrome：`/tmp/chrome-restart/restart.log` 实录 `killing: 31953 … 52991 53119` → `started port=44737 pid=59391`、`started port=44995 pid=59394`（`opencode.log:81122` 同刻 spawn；`ps -o lstart -p 59391` = `Fri Nov 20 15:14:40 2026` = 07:14:40Z）。于是 `runner/tmp/account-session-workers-v1.json` 点众两条 `chromePid`（53119/52991）永久 stale，而端口 44737/44995 已由 59391/59394 监听 → `owns()`（`runner/account-session-runtime.mjs`）只认记录 PID → `runner/account-session-manager.mjs:56` 抛 `session-worker-owner-changed` → `panel.mjs` catch 只回 `{error:'acc-set-rejected', note:<码>}` 且 `operation-failed` 不打原因 → `jz1.html` messages 表无映射原样回显。

安全闸复核（A5）：`runner/login-session-process.mjs:19-41` `matchOwnedSessionProcess` = `--user-data-dir` **规范化后全等** + `--remote-debugging-port` 全等 + **唯一命中**（非前缀匹配）→ 采纳安全。

## 改动
| 文件 | 改动 |
|---|---|
| `runner/account-session-runtime.mjs` | ① `owns()`：非记录但**精确命中**的新 PID → 采纳（回写内存+落盘，打 `[sess-adopt]`）；扫不到/多命中/profile 不符 → 照旧 `false` 硬失败零放宽。② 新增导出 `reconcileWorkerOwners()`：端口活 && 命中 && ≠记录 → 回写并落盘、逐条打 `[sess-reconcile]`；端口死 → 不动不删。③ `set()` 改「写前重读 + 按 key upsert 合并写」，**删除 `session-worker-registry-changed` throw**（降级一行 `[sess-registry] 并发写已合并`），盘上本进程没有的 key 同步进内存 → 双写者互不丢条目。④ `createSessionRuntime` 增 `spawnProcess` 注入位（供自测，缺省行为不变）。 |
| `runner/panel/panel.mjs` | 启动横幅后调 `reconcileWorkerOwners()`；`operation-failed` 日志补 `reason=`（`e.message` 截 200 字符，本族错误=闭合码、无凭据）。 |
| `runner/accset-diagnostics.mjs` | `session-worker-owner-changed` / `session-worker-registry-changed` 入 `DETAIL_CODES` 与 stage 分类表（闭合词表，不回裸文本）。 |
| `runner/panel/jz1.html` | `afAccountFailureMessage` messages 表加两码中文文案；`note` 参与查表（面板兜底只回 `note=<闭合码>`，不查 note 就只能原样回显）。 |
| `runner/account-session-owner-adopt-selftest.mjs`（新增） | 27 断言：注入式假 `ps`（唯一命中采纳 / 多命中 null / profile 前缀不全等 null / ps 超时 null / spawn 失败 null）+ 临时 root 双写者 upsert（B 只改自己、A 不丢、不抛 registry-changed）。零真 Chrome、零真 registry。 |

## 验收（实测）
- 重启 panel 后 `panel.log`：`[sess-reconcile] accworker-点众-92b7… port=44995 pid 52991→59394`、`[sess-reconcile] accworker-点众-465df… port=44737 pid 53119→59391`；registry 点众 `chromePid` = **59394 / 59391**（`ss -ltnp` 端口仍由 59391/59394 监听，孤儿 Chrome **保留复用**未回收）。
- `node --check` 5 件全 exit 0；自测 `accset-diagnostics` 86/86、`runtime-auth-contract` 73/73、`account-session-owner-adopt` 27/27。
- **遗留（非本任务引入，未修）**：`account-error-ui-selftest`、`managed-auth-diagnostics-selftest` 在纯 HEAD（`git archive HEAD`）即红，根因=两者抽取的 panel callback 在 vm 上下文缺 `CUSTOMER_PANEL` / `resolveLoginTestKey` → catch 兜底成 `acc-set-rejected`。越界报备，待另派。
- 终验（作者点一次「点众 测试登录」）**未执行**，留给作者。

## 同步状态
机器1冻结件（已入 `runner/tmp/m1-nosync.list`）：**回流挂起**——Mac 真源 `100.114.152.8`（macbook-air）ping 100% 丢包、ssh 22 超时，`sync-overwrite-guard check --peer mac` exit 3；电脑D `zilong@100.100.254.125` ssh publickey 拒绝 → D 侧核对挂起。**不推客户机 ww**。
