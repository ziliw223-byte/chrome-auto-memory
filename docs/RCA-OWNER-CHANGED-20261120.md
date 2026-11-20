# RCA：点众「测试登录」`session-worker-owner-changed`（2026-11-20，分类 C）

## 症状
面板 `runner/panel/panel.mjs`（19223）· `jz1.html` 投放账户页，点众「测试登录」→ `✗ 登录测试未通过：session-worker-owner-changed`；2026-11-20 08:42–08:43 UTC `panel.log` 5 行 `[accsets] operation-failed requestId=…`（无原因）。

## 根因（A 段零写入取证复核通过）
2026-11-20 07:14:32Z 另一会话执行 `bash /tmp/chrome-restart/restart.sh`（**在会话管理器之外**）全杀全拉 Chrome：`/tmp/chrome-restart/restart.log` 实录 `killing: 31953 … 52991 53119` → `started port=44737 pid=59391`、`started port=44995 pid=59394`（`opencode.log:81122` 同刻 spawn；`ps -o lstart -p 59391` = `Fri Nov 20 15:14:40 2026` = 07:14:40Z）。于是 `runner/tmp/account-session-workers-v1.json` 点众两条 `chromePid`（53119/52991）永久 stale，而端口 44737/44995 已由 59391/59394 监听 → `owns()`（`runner/account-session-runtime.mjs`）只认记录 PID → `runner/account-session-manager.mjs:56` 抛 `session-worker-owner-changed` → `panel.mjs` catch 只回 `{error:'acc-set-rejected', note:<码>}` 且 `operation-failed` 不打原因 → `jz1.html` messages 表无映射原样回显。

安全闸复核（A5）：`runner/login-session-process.mjs:19-41` `matchOwnedSessionProcess` = `--user-data-dir` **规范化后全等** + `--remote-debugging-port` 全等 + **唯一命中**（非前缀匹配）→ 采纳安全。

## 改动
| 文件 | 改动 |
|---|---|
| `runner/account-session-runtime.mjs` | 端口与 profile 唯一命中后采纳新 PID。登记表在跨进程锁内重读并更新单条，持久化成功后更新内存并清空已加载身份标记。同条记录变更时复查归属，损坏或写入失败时保留原文件。 |
| `runner/account-session-manager.mjs` | 等待登记持久化。空闲和失败清理只检查原进程归属，避免通过接管操作把替换进程关闭。 |
| `runner/panel/panel.mjs` | 启动后核对共享浏览器归属，操作失败日志使用诊断错误码。 |
| `runner/accset-diagnostics.mjs`、`runner/panel/jz1.html` | 记录固定诊断码，页面区分归属不明、登记表忙碌、记录损坏和写入失败。 |
| `runner/account-session-owner-adopt-selftest.mjs` | 注入假进程清单，验证唯一匹配、双进程写入、同条过期写入、损坏文件和写入失败。 |


## 原 PR 验收记录（合并调整前）
- 重启 panel 后 `panel.log`：`[sess-reconcile] accworker-点众-92b7… port=44995 pid 52991→59394`、`[sess-reconcile] accworker-点众-465df… port=44737 pid 53119→59391`；registry 点众 `chromePid` = **59394 / 59391**（`ss -ltnp` 端口仍由 59391/59394 监听，孤儿 Chrome **保留复用**未回收）。
- `node --check` 5 件全 exit 0；自测 `accset-diagnostics` 86/86、`runtime-auth-contract` 73/73、`account-session-owner-adopt` 27/27。
- **遗留（非本任务引入，未修）**：`account-error-ui-selftest`、`managed-auth-diagnostics-selftest` 在纯 HEAD（`git archive HEAD`）即红，根因=两者抽取的 panel callback 在 vm 上下文缺 `CUSTOMER_PANEL` / `resolveLoginTestKey` → catch 兜底成 `acc-set-rejected`。越界报备，待另派。
- 终验（作者点一次「点众 测试登录」）**未执行**，留给作者。

## 合并验收

本机以临时目录和模拟进程核对登记写入，真实 Chrome 重启后的点众登录留待执行机验证。
