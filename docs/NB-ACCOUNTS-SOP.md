# NB 监测账号增减 · 主代理速查卡

> **2026-11-03 作者裁决「配合单真源改造」后的现行流程。**
> 触发词：**加账号 / 减账号 / 换账号 / 多加一个 / 监测账号 / NB-XX / advid / 白名单 / 暂停记忆 / 恢复投放 / 不再二次暂停**
> 纪律：**零寒暄、零方案复述、不问「要不要确认」**；缺料**一次性问全**，然后照表打勾执行。
> 单一真源 = `runner/nb-accounts.json`（**A 侧·电脑D**）／ `runner/nb-accounts-b.json`（**B 侧·机器1**，2026-11-05 起，两文件双端同步、各机按 env 选文件=账号集隔离）；跑手 `cl-nb-api-watch.mjs` 与管理端 `admin.mjs` 都读它，网页文案动态渲染。
> **加账号缺省走一条命令：`node runner/nb-acc-add.mjs "<昵称>" <advid> [--side a|b]`（见 §1）**，本卡其余章节是它的逐步拆解与兜底。

---

## 0. 开工先要两样（缺任一 → 一次问全，**禁猜禁自行推号**）

| 要素 | 格式 | 反例 |
|---|---|---|
| 账户昵称 | 与创量后台**逐字一致**，例 `六月传媒科技-旧版抖汐NB-40` | 自己缩写、加空格、凭记忆补字 |
| 巨量 aadvid | **16~19 位数字**（现有账户均为 16 位），例 `1880479615505418` | 拿 `media_account_id`（10 位）冒充 |

缺一个就一次问完：「请给 **账户昵称** 和 **巨量 aadvid**（19 位），以及是加还是减」。

---

## 1. 加账号 = **一条命令**（缺省路径；手动兜底见 §1b）

**在 Mac 真源仓库根执行**（脚本只做「读写配置 + ssh/scp 编排」，跑手仍在执行机跑，不违反「Mac 禁本地执行跑手」）：

```bash
node runner/nb-acc-add.mjs "<账户昵称>" <aadvid>            # A 侧（电脑D · nb-accounts.json）
node runner/nb-acc-add.mjs "<账户昵称>" <aadvid> --side b   # B 侧（机器1 · nb-accounts-b.json）
```

七步全自动，**任一步 FAIL 即停、禁换路硬救**：
① 参数校验（昵称非空无单引号／aadvid 16~19 位）→
② 幂等·冲突闸（同 nick+advid=零动作退出；同 nick 或同 advid 但值不同=**禁覆盖停问**）→
③ 执行机零写入预检 `nb-acc-check.mjs --add`（走跑手本体，API 解析 + 巨量腿双验）→
④ 写 Mac 真源（外科插行保留「一行一记录」格式，**原子改写 + 回读硬校验，抛异常即一字节不落盘**）→
⑤ scp 推两台执行机（显式目标路径，绝不平铺）→
⑥ 双端 `sync-manifest` md5 按路径比对（**本次新增不一致必须 0**；改前既有漂移单列不背锅）→
⑦ 等跑手热加载日志 ≤120s → 打印 §5 的 3 行回执。

| 开关 | 用途 |
|---|---|
| `--list` | 只看当前账户清单（零动作） |
| `--selftest` | 写入逻辑零风险自检（只碰副本、不联网、不动执行机）——改脚本后先跑它 |
| `--sync-only` | 只做双端 md5 核对（零写入，**同步铁律收尾**用；不一致即 exit 1 并列出文件） |
| `--side a\|b` | a=A侧电脑D（缺省）／b=B侧机器1 |
| `--no-precheck` / `--no-sync` | 仅应急跳步；跳过同步核对即**未完成同步铁律，禁据此收工** |

**exit 码**：`0` 成功 ／ `1` 流程 FAIL ／ `2` 用法错 ／ `10` 已存在（幂等零动作）／ `11` 冲突（禁覆盖，停问作者）

## 1b. 手动兜底（脚本不可用时）

编辑 `runner/nb-accounts.json`，往 `accounts` 数组追加（**nick 与 advid 同一条记录，天然配对，无顺序错位风险**）：

```json
{ "nick": "六月传媒科技-旧版抖汐NB-50", "advid": "1880479XXXXXXXXXX", "enabled": true }
```

- `enabled:false` = 软下线（随时开回，不用删行）
- `threshold` / `prefix` 也在这个文件（env 仍最高优先）
- ⚠️ 顶上若有 `_note` 注释键，保持不动即可

## 1c. 网页自助加号（客户通道，2026-11-09 作者令「让用户自己输账号就能监测」）

客户打开 nbwatch 网页 → 左栏「添加监测账号」卡片 → 填 **巨量账户昵称 + aadvid** → 「添加并开始监测」即生效：

- **写入**=`POST /api/nb/acc-add`（admin.mjs）→ 写本机真源（admin 启动 env `CL_NB_ACCOUNTS` 指哪份写哪份；A=`nb-accounts.json`／B=`nb-accounts-b.json`）→ 跑手**热加载**下一轮自动开测，免重启
- **纪律同 §1**：幂等（同 nick+advid 重复加=零动作成功）；冲突（同 nick 或同 advid 值不同）=409 禁覆盖；真源缺失/损坏=停问禁自建；aadvid=16~19 位数字；昵称须与巨量后台逐字一致
- **列表管理**：`/api/nb/acc-set`（停用/启用，`enabled:false`=软下线）＋ `/api/nb/acc-del`（删除；前端有确认弹窗，后端须 nick+advid **整对精确命中**防误删）
- **轻量口令**：admin 启动 env `NB_ADD_KEY=<口令>` → 写操作须带同值 key（网页输一次存 localStorage）；**未设=不校验**（内网可信档）。要防客户误碰就给启动命令加这个 env
- **客户账号档（2026-11-09 跑手改造）**：创量账户报表未命中的账号**不再静默跳过**——配置带 advid 且 `CL_NB_OC≠0` 就降级**巨量单源**照常监测/超阈值暂停（台账 round_error 留痕「客户账号档」）；admin `/api/nb/live` 对这类账号从跑手巨量快照补行（副标题显示「API + 巨量快照」）；`CL_NB_ONLY_OC=1` 整机档（机器1 B 侧）本就全巨量、零变化
- ⚠️ **网页直加=机器侧改动**：收尾仍受同步铁律约束（先回流 Mac 真源再推其余端，或下一次 `nb-acc-add.mjs`/`--sync-only` 顺带对齐）；客户不用管，作者侧定期对齐即可
- **C 侧档（机器C，2026-11-09 作者令「给C侧加上」）**：真源 `runner/nb-accounts-c.json`（**空 `accounts` = 空档待加号，合法**——跑手带 `CL_NB_ALLOW_EMPTY=1` 空转待加，热加载自动开测）；跑手 `CL_NB_ONLY_OC=1` 巨量单源 + 巨量腿 `CL_NB_OC_PORT=9368`（鹏市新 NB 口 `.c-ocean-nb-profile`，ensure-port 自愈）；admin 端口 **19225**；加号同样走 nbwatch 网页（`nb-acc-add.mjs` 暂无 `--side c`，手动兜底=按一行一记录格式改 `nb-accounts-c.json`）；自启落 `boot-services-c.sh` NB 段
- ⚠️ **admin.mjs 改码必须重启 admin**（FAQ 同款）；跑手 `cl-nb-api-watch.mjs` 改码后须重启进程（热加载只管配置、不管代码）

## 2. 自检（**只在执行机跑；Mac 禁执行跑手**）

> 一条命令已自动跑这一步（它的 ③ = 预检、⑥ = 双端核对、⑦ = 热加载确认）；下面的命令用于**独立复核**或脚本不可用时。

```bash
# 机器D（A 账号侧）
ssh -i ~/.ssh/wsl_runner_ed25519 zilong@100.100.254.125 'cd ~/chrome-auto-memory && ~/.local/node25/bin/node runner/nb-acc-check.mjs --oc'
# 机器1（B 账号侧，须指向 b 文件）
ssh -i ~/.ssh/wsl_runner_ed25519 lenovo@100.124.192.63 'cd ~/chrome-auto-memory && CL_NB_ACCOUNTS=runner/nb-accounts-b.json ~/.local/node25/bin/node runner/nb-acc-check.mjs --oc'
```

- **PASS 判据**：每个账户两行 `✅ API 解析 PASS` + `✅ 巨量腿 PASS`，末行 `✅ 全部 PASS`，exit 0
- 只验 API 不验巨量腿 → 去掉 `--oc`（快 10 倍；但**新增账户建议带 `--oc`**，新号 renderer 问题只在这里暴露）
- **预检候选**（还没写进配置就先试）：`node runner/nb-acc-check.mjs --add "<昵称>" <advid>`

## 3. 双端同步（铁律：改动未同步 = 任务未完成，禁收工）

```bash
# ⚠️⚠️ **scp 多源到目录不保留路径结构**——`scp runner/a.mjs runner/b.mjs host:repo/` 会把文件**平铺到仓库根**，
#    不进 runner/（2026-11-03 实锤：6 个文件错落根目录、runner/ 仍是旧码、check 报 MODULE_NOT_FOUND）。
#    正确做法 = **按目标目录分条推**：
scp runner/nb-accounts.json runner/nb-acc-check.mjs runner/cl-nb-api-watch.mjs runner/admin.mjs runner/sync-manifest.sh <host>:~/chrome-auto-memory/runner/
scp runner/admin/nbwatch.html                                        <host>:~/chrome-auto-memory/runner/admin/
scp docs/NB-ACCOUNTS-SOP.md                                          <host>:~/chrome-auto-memory/docs/
scp CLAUDE.md                                                        <host>:~/chrome-auto-memory/
# 若已平铺：先在远端 `cd repo && rm -f <那几个错位文件名>`（根目录不该有的），再按上面分条重推

# 双端各自 node --check + json 校验
node --check runner/cl-nb-api-watch.mjs && node --check runner/admin.mjs && node --check runner/nb-acc-check.mjs
python3 -m json.tool runner/nb-accounts.json > /dev/null

# 双端各跑 sync-manifest → **按路径排序后 diff** → **不一致必须为 0**
bash runner/sync-manifest.sh | awk '{print $2, $1}' | LC_ALL=C sort > /tmp/m.txt
# ⚠️⚠️ 必须**交换成「路径 md5」+ `LC_ALL=C`**：清单是「md5 路径」整行排序，而 macOS 与 Linux 的
#    sort 语言环境（locale）不同 → **同样的内容也会排出不同顺序**，直接 diff（甚至 `sort -k2`）会
#    **假报一堆不一致**（2026-11-06 实测踩到：md5 全同、纯顺序差，`sort -k2` 仍假报 20+ 行）。
#    `runner/nb-acc-add.mjs` 第 ⑥ 步不受影响（它按路径解析成 Map 再比，与顺序无关）。
# 条数以实测为准（2026-11-06：受管 167 条），别背历史数字
```
- 汇报一行：`双端核对：受管 167 条，不一致 0 条`
- **既有漂移**（改前就存在、非本次改动的差异，如凭据 `runner/config-jz.json`）单列报作者裁决，**禁单向覆盖硬抹平**
- `docs/` 与本 SOP 2026-11-03 起已纳入受管清单，改它们同样要 md5 归零
- 一条命令 `nb-acc-add.mjs` 的 ⑥ 已自动完成本节（并区分「本次新增不一致」与「改前既有漂移」）

## 4. 生效方式 = **热加载，免重启**（2026-11-03 起）

跑手每轮比对 `nb-accounts.json` 的 mtime，文件一变即重建账户与巨量腿 → **60s 内生效，不用 kill 跑手**。

确认生效（30s 后看一行日志即可；**跑手日志有两个可能路径，取在写的那个**）：
```bash
ssh … 'cd ~/chrome-auto-memory && for f in logs/cl-nb-api-watch.log ~/nb-api-watch.log; do [ -f "$f" ] && grep "配置] ★ 账户配置热加载生效" "$f" | tail -1; done'
```
> ⚠️ **2026-11-06 实测两个坑（都踩过）**：
> 1. **日志路径不唯一**：现行常驻进程写 `logs/cl-nb-api-watch.log`，而 `boot-services-d.sh` 开机自启写 `~/nb-api-watch.log` —— 重启前先 `pgrep -af` 看当前进程重定向指向哪个；`runner/nb-acc-add.mjs` 第 ⑦ 步已改成**自动取 mtime 最新的那个**。
> 2. **判活必须带 `-f`**：`pgrep -c "[c]l-nb-api-watch"` 不带 `-f` 只匹配进程名（comm=`node`）→ **恒 0 = 假阴性**；一律用 `pgrep -af "[c]l-nb-api-watch"`。
> 3. **拉起那条 ssh 可能挂到本地超时（90s）**——后台进程让 sshd 不退出，**进程其实已经起来了**，别当失败重发；用 `pgrep -af` + 日志尾复核即可。

**仅在下列情况才需要重启跑手**（热加载覆盖不到）：改了跑手/admin **代码**本身、跑手进程挂了、配置文件被改坏需冷启动。

重启照此两步（**顺序不能换**）：
```bash
# ① kill 必须括号防自匹配（否则 pkill 会杀掉执行命令的 bash 自身 → ssh 255）
ssh -i ~/.ssh/wsl_runner_ed25519 zilong@100.100.254.125 'pkill -f "[c]l-nb-api-watch"; sleep 3; pgrep -af "[c]l-nb-api-watch" || echo KILLED_OK'
# ② 拉起必须带 DISPLAY（9249 曾是有头口；现无头留着也无害，但 boot-services.sh 已固化）；
#    日志路径用**现行进程在用的** logs/cl-nb-api-watch.log（与 nb-acc-add ⑦ 同源；换路径前先看坑 1）
ssh -i ~/.ssh/wsl_runner_ed25519 zilong@100.100.254.125 'cd /home/zilong/chrome-auto-memory && setsid env DISPLAY=:0 /home/zilong/.local/node25/bin/node runner/cl-nb-api-watch.mjs >> logs/cl-nb-api-watch.log 2>&1 < /dev/null & sleep 5'
# ③ 判活（必须 -f，且单独一条 ssh——同一行别再写裸文件名）：pgrep -af "[c]l-nb-api-watch"
```

## 5. 终态回执（固定 3 行，禁长文）

> 一条命令的第 ⑦ 步会**自动打印这 3 行**（第 3 行取热加载之后的最新轮台账），照抄即可，禁扩写。

```
已加/减：<账户昵称>（advid <16位>）→ nb-accounts.json 现 N 个启用账户
自检：API 解析 PASS · 巨量腿 PASS · 双端核对 受管 N 条 不一致 0 条 · 热加载已生效
跑手：轮#N 账户 N 个 · NB 项目 X · 超阈值 Y（API a/巨量 b）· 仍在投 Z
```

---

## 6. 减账号（2 步）

1. `runner/nb-accounts.json` 里删该行（或 `enabled:false`）
2. 双端同步 → 等热加载日志 → 出终态回执

⚠️ **红线：已暂停的项目不会自动恢复投放**（`DISABLE` 只停不启）。作者若要恢复，**单独明令**再跑恢复动作，禁自作主张。
   （2026-11-03 起：作者**手动**恢复投放后，跑手凭 §9 暂停记忆**不会追停**——原「怕恢复了又被停」的顾虑已消除。）

---

## 7. 故障分支（按现象对号入座，禁换路硬救）

| 现象 | 根因 | 处置 |
|---|---|---|
| 跑手 `exit 4`「全部 N 个账户命中≠1」 | 昵称与创量后台不逐字一致 | 核对昵称（**禁猜**），改配置重跑自检 |
| 日志 `[账户] ⚠ 「X」命中 0 条 → 本账户已跳过` | 单个昵称写错 | **只跳过该账户，其余照常**（2026-11-03 起的降级设计，不再全机停摆）→ 校正后热加载 |
| 自检 `巨量腿 FAIL` + `oc-ping 超时` | 新账户页面 renderer 起不来 | 查 `dmesg \| grep "fatal signal 4"` 是否伴随开标签时刻（相隔 5-8s 即实锤）→ 已知解法=`ensure-port.mjs` 对 9249 放宽 `--max-old-space-size=512`；新号若同症，先按此加豁免再复测 |
| `巨量口 9249 拉起失败` | 跑手进程缺 `DISPLAY`（有头口）／拉起与自愈抢 profile | 按 §4 两步重启（带 DISPLAY）；**别手动 ensure-port 和跑手抢同一个 profile** |
| `开新标签失败`（空错）+ 口反复起死 | 有代码关掉了最后一张标签页 = 窗口直接退出 | 检查「清 START 占位页」必须**仅在还有其它页时**才关（跑手已带 `bizPages.length` 保护，若复发回查此处） |
| `pkill` 后 ssh 报 255 | pkill 正则匹配到执行命令的 bash 自身 | 命令行里**只准**出现 `[c]l-nb-api-watch`／`runner/[a]dmin.mjs` 括号形态，**同一行别再写裸文件名**（如 `pgrep -f "runner/admin.mjs"`），必须拆成两条 ssh |
| 自检 `巨量腿 FAIL` + `巨量签名响应异常(code=0 rows=0)`（**2026-11-06 已修判据**：现判 `空数据态` PASS） | 旧 PASS 判据只认「单元 ≥1 行」，把 code=0 rows=0（签名请求**成功**、该广告主 0 推广单元）与 renderer 起不来/签名超时混判并套误导文案 | **H1 裁决（2026-11-06 实证）**：0 推广单元=合法状态（证据：页面显示候选账户名与「暂无项目」空态、签名 URL 带本 `aadvid=`、同登录正对照账户 22 单元）→ 自检输出 `空数据态` PASS。**放行前提**：先用零写入探针核验页面无「无权限/无权访问/无权查看」文案——`CL_NB_ACCOUNTS=/tmp/<候选>.json node runner/tmp/oc-nb-unit-probe.mjs <昵称关键词>`（`runner/tmp` 属禁同步清单，仅 Mac 真源+D 机）。真故障（掉登录/签名超时/renderer）仍 FAIL 走本表上各行 |
| scp 报 `MODULE_NOT_FOUND`（远端缺文件），但远端仓库根多出一堆同名文件 | scp **多源不保留目录结构**，全部平铺到目标目录 | 见 §3：按目标目录**分条** scp；已平铺先 `rm -f` 错位文件再重推（根目录只该有 CLAUDE/AGENTS） |
| 日志 `导航/就绪超时` + `evaluate 无响应`（2026-11-06 RCA B3 档A） | dmesg `fatal signal 4`（9249 chrome 进程周期 SIGILL，11-06 共 16 次）→ 崩溃后 10-110s 内 evaluate 无响应 | 跑手自愈已验证有效（关卡死标签重开，11-06 共 9 次）；**连发 >180s 时 ONLY_OC 无 API 兜底 → 快照清空出现 `NB 项目 0 个` 盲窗**（06:46:36Z 实证，~1 分钟后自愈恢复）→ 等自愈即可，禁换路硬救 |
| 网页仍显示旧账户 | 网页缓存未刷／跑手未产生新 `start` 事件／admin 未重启 | 刷新 nbwatch 页；`curl :19224/api/nb/status` 看 `accounts` 与 `cfg_src=file`——**改了 admin.mjs 必须重启 admin** |

---

## 8. 本轮改造存档（2026-11-03，作者裁决三点：配合单真源 / docs 纳入 sync-manifest / 减号不恢复投放）

- **单真源**：`runner/nb-accounts.json`；跑手 `readCfg()`（env 覆盖 > 文件 > 内置缺省）+ `reloadIfConfigChanged()` 热加载；`admin.mjs` `nbAccountDetails()` 同源；`nbwatch.html` 账户文案全动态
- **配对安全**：nick 与 advid 同记录（旧「两个列表按位置配对」写反=串户的隐患已消除）
- **解析降级**：单账户命中≠1 → 只跳该账户 + 台账留痕；全军覆没才 exit 4
- **自检工具**：`runner/nb-acc-check.mjs`（零写入，全走跑手本体 `--once` + `CL_NB_DRY=1`）
- **受管范围**：`sync-manifest.sh` 的 `find` 已加 `docs`；D 机 2 个落后的 docs 已按「Mac 真源」单向补齐

---

## 9. 暂停记忆（2026-11-03 作者令「本身是有暂停日志的！暂停过的项目不再二次暂停！便于作者对已暂停过的项目恢复投放」）

- **规则**：项目拿到过 `pause_ok` 回执（跑手真发成功）→ 永久入记忆 → 此后**永不再发任何 DISABLE**（首停重发、sweep 兜底、DRY 报文全豁免；verify 核验统计剔除，不再报「未暂停」假警）。作者在巨量/创量后台**手动恢复投放后不会被追停**＝天然白名单，**零配置、零划入动作**（取代原显式白名单方案）。
- **真源**＝台账 `logs/cl-oc-nb-watch.jsonl`：本跑手 `pause_ok` 带 `acc`（键＝`acc|project_id`，防跨账户串豁免）；旧档 `cl-oc-nb-watch` 无 `acc` 的 `pause_ok`/`pause_repair` 按裸 id 并入（oceanengine project_id 平台全局唯一）。`pause_dry`/`pause_fail` **不入**（没真停过）。启动 `memLoad()` 重建（日志一行 `[记忆] 自台账重建 …`），跨轮、跨重启、跨天永不过期。
- **解除（让监测重新接管某项目）**：作者明令 → 过滤台账该 `acc|id` 的 `pause_ok` 行（备份＋原子改写＋回读自检）→ 重启跑手（§4 两步）→ 记忆重建少了它，恢复监测照停。**禁自行解除、不设时间过期**。
- **边界**：① 记忆只认跑手自己的暂停回执——作者**手动**暂停的项目不在跑手日志里，恢复投放后若再超阈值会被**首停一次**（随后入记忆，之后永久豁免）；要「连一次都不停」得另立显式白名单（当时未采纳，需要时再议）。② 跑手只停不启（§6 红线不变）。③ `logs/` 属禁同步清单 → **各机记忆各自从本机台账重建**，不互推。
- **验证口径**：轮日志 `超阈值>8 元 X 个（新管辖 a/记忆豁免 m）` + `［记忆］豁免 m 个不追停（其中在投 k 个=已恢复投放）`；台账 `watch`/`verify`/`start` 事件新增 `mem`/`mem_live`/`mem_names` 纯追加字段（网页忽略，向后兼容）。
