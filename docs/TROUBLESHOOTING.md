# 排障决策树（TROUBLESHOOTING）

> 建立 2026-10-28。本文件是**分诊台**：只给「症状 → 一步判据 → 指针」，坑的细节一律以指针真源为准，**本文件不复述**（防双份漂移）。
> 读者 = 执行 agent。改动纪律见文末「维护规则」。
> 相关文档：`docs/ARCHITECTURE.md`（结构摘要）、`docs/GLOSSARY.md`（术语表）、`AGENTS.md` / `CLAUDE.md`（口径真源）。

---

## 0. 排障前置铁律（先读，违反 = 事故）

1. **跑手任何非 0 退出**：禁重跑同一命令、禁改参重试、禁换路「救一下」→ 原文贴「退出码 + 最后一段输出 + 既有产物」给作者等指令（`AGENTS.md` 红线 1）。**1b（2026-10-29；2026-11-01 改版=两段式循环）**：非「平台确证无书」→ 主代理须再走 **`docs/RCA-REMEDIATE.md` 根治闭环**（规划子代理出任务书→执行子代理按书执行→主代理按证据验收，最多 3 轮、每轮全新窗口）；确证无书只呈报、禁派 RCA。
2. 取证只用**零写入**档（`*_NO_SUBMIT` / `*_DRY` / `SW_TEST` / `JZ_NO_SUBMIT` / `FQ_DRY` 等），**禁止为复现故障真写**。
3. **Mac 禁本地执行**（`AGENTS.md` 红线 7）：不跑跑手、不拉 Chrome、不打 `127.0.0.1:9100`；排障命令走 SSH 到执行机，或带 header 打远程网关。
4. 凭据 `runner/config*.json` 禁读内容、禁打印（红线 5）。
5. 直跑 L4 池必须带 `CL_POOL_TIMEOUT=1800000`（缺省 5 分钟必超时 exit 3）。
6. 网关 `/health` 显示有在途批、且要改 `gateway.mjs` → 先停手问作者（红线 8）。

---

## 快速分诊表（看到什么 → 跳哪节）

| 你看到 | 跳 |
|---|---|
| 网关 401 / 400 `xxx` / `/health` 不通 / 批卡住不动 / 报表脚本 exit 2、3 | §1 |
| 报表 `exit 3`「书名集合不一致：提交外多出…／提交内缺失…」 | §1「books 跨窗口互覆」 |
| 端口 DOWN / `ECONNREFUSED` / preflight `failed` / 池撞端口 | §2 |
| 跑手 CDP `Page.enable`/`Runtime.evaluate` 90s 超时连环、重连重发仍死（端口 `/json/version` 却应答正常） | §2 |
| 跑手 `exit 1`~`9` | §3 |
| 全批 `l1:output-parse-fail` / `l4:…output-parse-fail` | §4 |
| `l4:exitN` / `stage4:null` / 池僵死零输出 | §5 |
| 缺 X 文件 / `ENOENT` / 三端 md5 不一致 | §6 |
| `exit 3` / 页面弹回登录页 | §7 |

---

## §1 网关层

- **401 = curl 漏带 header，不是网关 DOWN**：B/C 批带 `-H @/Users/wangzili/.config/opencode/gw-header.txt`、A 批带 `-H @/Users/wangzili/.config/opencode/gw-header-d.txt`（**全路径固定在 `~/.config/opencode/`，不在 runner/tmp/**；禁 `cat` 拼接、一律 curl `-H @` 引用），打错或漏带即 401（正是鉴权在挡错环境）→ 指针 `CLAUDE.md` §0「网关 9100 探活」。
- **400 = 网关白名单校验，码名即原因，属入参失误**（停问，禁硬救）：
  - `account-not-served` = A 行打进 B 机（或反之），拆批失误 → `AGENTS.md`「A/B 分机剥离」
  - `missing-tag` / `bad-tag` = 策略关键词缺 / 写错（含旧词 `泛测`/`精测`/`新书`/`老书`）→ `AGENTS.md`「输入模板」
  - `bad-tier` / `tier-not-for-c` = 档位字段 2026-10-24 已下线，写了档位值（`2`/`t2`）才报 → 同上
  - `preflight-books-mismatch`（400）/ `books-sha-mismatch`（409）= **书单意图锚拦下「books 被改写」**（2026-11-03 新增）：同 batchId 的 canonical sha 与锚点 `runner/tmp/gw-booksanchor-<id>.json` 不等 → 换新 batchId（`batch-YYYYMMDD-HHMMSS-<4hex>[-a|-b]`，R1 格式）重跑 preflight，**禁复用旧 id 硬提交** → `AGENTS.md` V3 第 1~3 步
- **⛔ 报表 `exit 3`「书名集合不一致：提交外多出…／提交内缺失…」→ 先查 books 跨窗口互覆（2026-11-03 RCA，案例 batch-20261103-0322-a/-b）**：两并行窗口**同分钟**生成同 `batch-YYYYMMDD-HHMM` batchId → `/tmp/v3-batch/books-<id>.json`、`runner/tmp/br-<id>.json`、`.wait.lock` **同名互覆/互抢**，于是 submit/wait/audit 全绿（假绿）、只有批末 report 露馅。三步定位：
  1. **时序固化**：两执行机 `grep -n -E "submit-batch|幂等|L1 开始" ~/gw.log` 看「同分钟双提交 + 幂等命中」——案例：D机 `:1186/:1187` preflight 各一次 → `:1188 19:23:11.811Z 新建批次 0322-a` → `:1190 L1 开始 妈妈这一生，谢谢惠顾` → `:1192 19:23:13.604Z 幂等命中`；机器1 `:4691/:4692` preflight → `:4693 19:23:12.289Z 新建批次 0322-b` → `:4695 L1 开始` → `:4697 19:23:14.078Z 幂等命中`；Mac `stat -f '%m %N' /tmp/v3-batch/books-batch-20261103-0322-{a,b}.json` → 两文件**同一秒 `1793647381`** 落盘＝互覆实锤。
  2. **books sha 三方比对**：回执 `booksSha256` vs `/tmp/v3-batch/books-<id>.json` 当前 sha vs `--preflightSha` → `batch-runner --phase audit` 证④ 自动判，任一不等 = `consistency-drift` 硬 fail exit 1（本例回执 `f18abff6…`/`7a16509c…` vs 现文件实测 `3b72c9ec…`/`163f9c02…` 已不等）。
  3. **网关锚点**：`runner/tmp/gw-booksanchor-<batchId>.json`（preflight 落锚、submit 比对）+ R1 新 batchId 格式 + `--preflightSha` 意图锚，三层根治撞名互覆 → `AGENTS.md` V3 第 1~3 步。
- **`/health` 不通**：带 header 复探一次 → 仍 DOWN 按 `CLAUDE.md` §0 的 SSH 命令拉起（**禁 Mac 本地 `node runner/gateway.mjs`**）；SSH 也不通先 `tailscale status` 看机器是否在线。**拉起前先过在途批硬闸（2026-10-31 新增）**：若你刚遇到批中途 `Empty reply`/全灭，先 `ls -lt runner/tmp/stage4-pool-*.json gw-tasks-<batchId>.json` 留现场再拉起；**严禁在批跑动中 kill/重启网关**（`shutdown()` 连坐在途 L4 池 → 全批 `l4:exitnull`，见 §5 末条）。
- **批卡住不动**：`GET /health` 读 `batch` 字段看在途批 → 走「一键复活续跑」恢复，禁子代理手搓高频轮询 → `AGENTS.md`「一键复活续跑」。
- **报表 `report.mjs` exit 2 / 3**：exit 2 = batchId 与任务文件不符、exit 3 = `--expect` 书名集合不一致 → **撞批/错批，禁自动重发** → `AGENTS.md` V3 第 5 步。

## §2 端口层

**第一步永远是分「常驻口还是按需口」**（清单真源 = `AGENTS.md`「端口口径」/ `account.mjs` `START`）：

- **常驻 11 口**（9223/9225/9228/9229/9230/9232/9233/9234/9272/9274，机器1 另加 9250；**9224 二类巨量口 2026-11-02 清二类除名，代码 `RESIDENT_A` 仍残留未动码**）DOWN = **异常**：网关 60s 巡检会自动拉起，**持续** DOWN 才报作者。
- **按需 15 口**（9231/9236-9239/9263-9265/9268-9270/9276-9279）平时 DOWN = **正常**，preflight 自动拉起、批末真关，**不查不报**。
- **preflight `failed` 非空** = `ensure-port` 真失败（30s 超时 / 无 `START` 规格 / profile 源缺失）→ 停下，原文贴 `failed` 里的 error 等作者，禁带病派批 → `AGENTS.md` V3 第 2 步。
- **`ECONNREFUSED` /「端口 X 不可达」`exit 2`** = Chrome 未起或按需口已关（2026-10-16 起端口全按需，DOWN ≠ 异常）→ 处置：`node runner/ensure-port.mjs <port>` → 指针 `memories/点众平台.md`「端口 DOWN 优雅报错」。
- **C 段口全 DOWN（9303-9330）**：⛔ 2026-11-08 转正令后=本地模式（机器C 自己拉 Chrome，无隧道无哑代理）——直接机器C 上 `~/.local/node25/bin/node runner/ensure-port.mjs <口>` 重拉，或查 `~/l1ports-boot.log`；**旧两层查（机器1 `~/tunnel-m2.log` 隧道 + 机器2 `~/chrome-br/agent.log` 哑代理）自 2026-11-08 起退役仅留史实**。
- **L4 池端口撞位**（特征：池启动 ~21s 即 exit 2、全批 `l4:exit2:output-parse-fail`、冒烟 1 本却绿）：旧端口表撞 9232 知乎 / 9233 / 9234 番茄所致；现行表 = `9225+9236-9239`（B 段 9276-9279），9235、9241-9246 禁用 → 指针 `memories/番茄平台.md`「L4 池端口撞位」、`AGENTS.md` 网关条。
- **端口 /json/version 应答但页面 CDP 无响应（`Page.enable`/`Runtime.evaluate` 90s 超时连环、重连重发仍死）= renderer 卡死**（浏览器进程活、页面死，60s 巡检探不到 → 常驻口连环复用同一病实例；2026-10-29 七猫 C 9310 一次卡死连灭 17 本实锤，free 正常非 OOM）：七猫跑手（qm-run1/qm-env）已内置自愈——开跑前探针×2 → 本机杀实例 + ensure-port 重拉（登录态在持久 profile 不丢；远端哑代理模式 CHROME_AGENT 不自动重启仍 exit 2）→ 指针 `memories/七猫平台.md`「renderer 卡死自愈（2026-10-29）」；其它平台撞同症按该节手法或呈报作者，禁在真写动作中途重启实例。

## §3 L1 跑手失败（exit 码分诊）

下表 = 跨平台**共性语义**；个别平台有自己的码表，细则真源 = `AGENTS.md` 平台命令表备注列（点众/知乎补充在各自 memories）。

| exit | 含义 | 第一步 |
|---|---|---|
| 1 | 未分类异常（多为未捕获 / 文件缺失）；宜阅 `dup-link-today` 去重闸**已废除（2026-11-02：12h 内自动接管复用，不再出此码）** | 先走 **§6 查文件存在性**，别急着怀疑平台（`CLAUDE.md`「排障铁律」）；历史码如再现 → `memories/宜阅平台.md`「账本文件兜底」段尾 |
| 2 | 连接 / 结构异常（端口 DOWN、抽屉异常、归属闸、用法错）；**番茄（fq-create1）找行失败 2026-11-03 起先过两判据**：① **覆盖缺口**——日志「共 N 条」与走查页数对照，`N/10 > 已走查页` = 页上限没盖住结果集（旧硬编码 2 轮×12 页只扫 120 行 vs 平台「共 300 条」30 页，1116-b 实锤；现 `findMax=ceil(共N条/10)` 按 total 推导、缺省 `FQ_MAX_PAGE=30`，日志打 `找行页上限 findMax=…`，走查日志 `复用pg=X/Y` 的 Y=findMax）；② **结果集漂移**——`复搜生效校验 …目标行不在场 → 结果集漂移/换窄查询` 后**不得**当「生效」直进走查（旧判据「行集变化即生效」把行集变≠目标在场放过；现三态 `在场生效/结果集漂移→换窄查询重搜/未变→换窄查询重搜`，漂移或 3 次未变都换 `SEARCH_QUERIES` 更长切片重搜 ≤2 次，仍不在场才进全量走查）。新日志含义：`结果集漂移` = 第 1 页行集/总数变了但目标行不在场（换窄查询重搜中）、`候选[1/N] 找行未命中 → 换下一本` = 该副本走查未中已切下一候选（M7，全部候选耗尽才 die(2)）、`前 {findMax} 页` = 终败文案页上限随 total 推导；**2026-11-05 起新增**：跳页失败诊断带 `waited=<ms>`（active 页码瞬时读不到已先条件等待 3000ms 重读，仍 0 才失败）与 `原地重试第 N 页（不重搜）`（第 1 道重试不再 doSearch 复位换结果集，原地仍失败才回落复位重搜）；**`waited≈122500ms`（≈60s+2.5s+60s）= CDP `Runtime.evaluate` 两次超时、非分页渲染慢**，且 `waitReady` cap 约束不了谓词内部单次 122s 阻塞 → 见 `memories/番茄平台.md`「2026-11-05 RCA」；**2026-11-05 第 2 轮新增 exit2 判别「时间预算耗尽」**：stderr 末行 `时间预算耗尽 FQ_BUDGET_S=540s 已用=…s 已扫页=[…] 中断=… 发生于<检查点> → 停问作者` = 跑手 deadline 总预算到顶被 `checkBudget` 主动截停（缺省 540s<网关 l1Timeout 600s），**不是**端口/抽屉/归属闸异常、**更不是**无书（禁按 exit5 口径解读）→ 处置：按「发生于」（轮循环顶部/每页扫描前/`jumpWithRetry` 入口/`doSearch` 入口/找行段每页前）+ 页级 `耗时=…s 累计=…s` 打点定位卡点段贴作者裁决；禁改参重跑、禁自行调大 `FQ_BUDGET_S`（超 600s 网关必杀）→ `memories/番茄平台.md`「2026-11-05 RCA 第 2 轮」 | → §2（端口先排除）；番茄两判据细节 → `memories/番茄平台.md`「2026-11-03 RCA 第 2 轮」 |
| 3 | 未登录 / 鉴权失效 | → §7 |
| 4 | 模板未命中 / 字段缺失 / 串档硬闸；**知乎创建接口 400400「充值模版绑定失败」（2026-11-01 起）**=平台侧模板级内部状态异常（黑盒；绑定/封禁/书/app 可见面全绿，同秒上架他书同窗口可建链） | 看 stderr 打印的候选，**禁猜值**，停问作者；知乎 400400=作者后台核对/重建该模板（ID 变化同步改 `account.mjs L1_NB_TPL.知乎`），禁重跑 → `memories/知乎平台.md`「400400 充值模版绑定失败专项」 |
| 5 | 内容库无此书 | 先分辨三假象：点众 9228/9229 是**两个独立书库**（查错槽 ≠ 无书）、失败行书名**乱码 = 入参损坏**（边锋）、中文弯引号**不是 bug** → `AGENTS.md` 点众行「exit 5 排障要点」、`memories/点众平台.md`「弯引号书名不是 bug」、`memories/边锋平台.md`「排障提示」；**番茄（fq-create1，2026-11-03 起）**先分辨两假象：日志只打 1/2/3/5/10 页=**盲区非漏页**（M1 已改每页必打，旧日志无法证明走查页集合）、**跳页失败 `at?`**=分页 active 页码读不到（M2 已带 cur/expected/hasPager 诊断+复位重试；2026-11-05 起再带 `waited=<ms>`=已先条件等待 3000ms 重读仍 0，且第 1 道改「原地重试（不重搜）」）；**番茄 2026-11-05 起新诊断**：exit5 文案前先打 `近似候选（…公共前缀降序 top5，仅供提示，匹配口径不放宽）：` + 逐条 `书名(JSON) id=… <n>章` —— **入参短名 ≠ 库内全名行名是常见真因**（`r.name === BOOK` 严格相等口径不放宽），近似候选里若有目标书 → **用其完整书名重跑**（禁前缀/包含匹配、禁自动改匹配）→ `memories/番茄平台.md`「2026-11-05 RCA」；**2026-11-05 第 2 轮 exit5 新诊断串**：① `第N轮 id集: count=<n> md5=<md5> 新增=a 删除=b（vs 第M轮）`=跨轮行集摘要（P1 实测三轮 md5 各不相同 → 「同集早停」不成立，**禁据此减页数**，页数基数不减）；② `第N轮 合计=Z.Zs 累计=…s（完整扫满|未扫满）` + 页级 `第N轮 第pg页 耗时=X.Xs 累计=Y.Ys`=单轮耗时大头定位（P1 实测轮2 419.6s 卡在第10页跳页重试）；③ `[CDP超时] to=10000ms`+`waited=≤22521ms`=CDP 快失败已生效（再无 ~122xxx）；`近似候选 top5` 照旧=换全名重跑提示（口径不放宽） |
| 6 | 创建后回查未命中；知乎创建 400400「请等待微信审核通过」（审核中暂态，约 3-4h） | 平台列表索引延迟**分钟级**常见（点众回查已扩窗 20×4s=80s）→ `CLAUDE.md`「2026-10-24 点众三修」③；成败未明**禁猜禁重跑**，按红线 1 呈报；微信审核态=审核过后补跑该本（同名预检幂等安全） |
| 7 | （番茄）原 12h 防重阻断——**2026-11-02 起废除**：12h 内自动回放复用、超窗放行重建，不再产生番茄 exit 7。⚠️ L4 `cl-run4` 的 exit 7=策略已保存仅回查未过（另义，仍**永不重试**） | 番茄见 `AGENTS.md` 番茄行 + 命令表头「L1 12h 统一防重窗」；L4 的 7 → `memories/创量平台.md`「exit 7 专用码」 |
| 8 | ~~付费节点越界（番茄）~~ —— **2026-11-10 作者令 CSV 退出 L1 后不再产生**（多章跳过自定义收费、跑手不读 `runner/assets/番茄-付费节点.csv`） | 无操作；若再现 exit 8 = 跑到了旧代码，先核对双端 md5 是否一致 |
| 9 | （漫剧 manju 项目）保存结果未明（5xx/非JSON/响应丢失）→ 批末回读裁决+至多一次补救 | 批内自愈，仍缺本才报 → docs/任务明细-漫剧上库.md |
| 10 | **点众平台拒绝建链（2026-11-03 起，`dz-run1.mjs` 专码）**：建链 POST 回包是 JSON 但 `data` 空且 `msg` 非空 → stderr `STOP: 点众平台拒绝：<msg>（code=…, wait=…）` | 看 `STOP` 行的平台原文，**禁重试 POST、禁换路救**，按红线 1 呈报作者 → 下方「点众专项」 |

**2026-11-02 新增 `exit 9`**（漫剧 manju 项目专码）：`manju-add.mjs` 保存 POST 撞 5xx/非JSON/响应丢失时不再归为 exit 7「确证未建」，改 exit 9「结果未明」→ `manju-batch.mjs` 批末回读裁决（命中=归一 exit 0），未命中等满 180s 最小窗后至多补救一次（重 spawn，靠同名预检当回读闸）；**禁直接重跑该本**。

**点众专项（2026-11-03 batch-20261103-120031-f43d-b RCA 新增）**：
- **`l1:exit2`（本批形态）/ 改码后 `l1:exit10` + 建链回包 head 含 `msg` → 看 stderr 的 `STOP: 点众平台拒绝：<msg>（code=…, wait=…）` 行拿平台原文**，别再按旧文案「响应非 JSON，取不到新链 id」往下猜——旧分支把「`data` 空」误写成「非 JSON」，平台原话被整个吞掉，于是只剩「回查未命中 exit2」这条假线索。
- **`msg` =「书籍线上状态异常」＝ 平台侧书线上状态问题**（非书不在库、非登录失效、非 36 字段参数错）：特征=搜书命中、POST status=200 `len=55`、回包 `{"code":0,"msg":"书籍线上状态异常","data":"","url":"","wait":3}` → 取不到新链 id → 推广列表回查必空。**人工步=作者点众后台查该书线上状态**（正常→可裁决补跑；异常→联系平台或换书）；跑手侧**禁给建链 POST 加任何重试、禁自行补跑**。
- 码值：点众 `exit 10`=平台拒绝建链（见上表行；6 在点众不表示此义，别串档）。
- **2026-11-11 五本 exit10 取证（零写入）**：≥12h 同名重建可能被平台拒（同边锋「该账户已关联本书链接」边界）；msg 原文看 panel 日志的 `[l1] fail … tail=` 行（2026-11-11 起失败本 stderr 尾段落 `panel.log`）；**禁删链自作主张**；注意零写入回查只回「有无链」——平台拒绝原文只在建链 POST 返回，回查拿不到原文时**禁猜兜底**（当次 5/5 本新名回查均无链、旧 `微大-` 前缀全库 0 行，详见 `memories/点众平台.md` 2026-11-11 节）。

通用顺序：exit 码 → 上表「第一步」→ 对应族判据 → 指针原文；仍不明 = 红线 1 原文呈报。

## §4 output-parse-fail 专项

判别顺序（按历史命中率从高到低）：

1. **先 diff Mac 与执行机的文件存在性**（最常见根因；3/3 实证全是文件没到位，没有一个是业务问题）——缺 `runner/tmp/*.mjs` 辅助脚本 → 池 `spawnSync` `status=null` → `[login] FAIL` → `[pool] 无可用实例` exit 2（0.6 秒即死）→ 全批 parse fail → 指针 `CLAUDE.md`「排障铁律」及其上方 2026-10-24 案例条目（264 个脚本 tar 同步案）。
2. **stdout 混入日志**：网关只认 **stdout 单行中文契约 JSON**，进度日志必须全在 stderr——跑手改动把 log 打进 stdout = 全批 `l1:output-parse-fail` → 指针 `AGENTS.md` 平台命令表（知乎 / 番茄行「日志禁混 stdout」）、`docs/ARCHITECTURE.md` §4.5。
3. **书名乱码**：失败行书名含 `U+FFFD` = TCP 分块劈开汉字（网关 `readBody` / `runChild` 同病灶，已修但同征兆可复现）→ 用 `SW_TEST=1` 干净书名复核实锤后再谈补发 → 指针 `memories/边锋平台.md`「根因（网关级，2026-10-20 修复）」「排障提示」。
4. **L4 池端口撞位** → §2 末条。
5. **单本 `exit 0` 但网关 `outLen=0`（errTail 停在中途某行，非全批）** = 跑手「stdout 写完契约后立即 `process.exit(0)`」竞态：stdout 是管道（异步写），退出截断未刷出的缓冲，网关 `parseL1Output` 拿不到契约即判 parse-fail——**不是网络问题、不是平台问题、禁当它重跑**（10-28 zh、10-30 九州 t13/t16 + 1447 批 jz-08 三例实锤；九州幂等复用分支秒级连发时高发）。修法=`process.stdout.write('', () => process.exit(0))` 排空回调后再退（zh-api / jz-api 出口已修）；其它跑手复发同签名照此修，先例注释见 `jz-api.mjs` emit 出口。

## §5 L4 池排障

- **`l4:exitN` 的 N 是池退出码，不是单本跑手退出码**（池里只要有 1 本失败就退 1）→ 单本真实退出码看 stderr 里的 `STOP:` → 指针 `memories/跑书工作台.md`「坑（2026-10-15 首批实测）」。
- **网关只存子进程 `outLen/errLen`，不存正文**（19 本批只见 `621/66` 两个数）→ 拿全量日志两条路：直跑池子（**必须** `CL_POOL_TIMEOUT=1800000`）或看单本落盘 `runner/tmp/cl-run4-<FG>-<port>-<池启动戳>.log`（逐字节落盘、重试追加写、尾行 `child exit code`、末行 JSON 带 `log` 字段）→ 指针 `memories/番茄平台.md`「网关不落子进程正文」、`memories/创量平台.md`「单本日志落盘」。
- **`stage4:null` + 子代理报 verify ok ≠ L4 跑完**：三对账 = `gw.log` 的「L4 开始/子进程启动/回收/完成」链 + `batch-summary` 的 stage4 字段 + 创量侧策略数 → 指针 `memories/双账号AB.md`「排障口径」。
- **池日志停在某个 `[login] <port>: OK` 之后再无输出** = CDP 握手无超时挂起（已加 3s 竞速超时，超时进下一轮）→ 指针 `CLAUDE.md`「灰度修的 bug」条。
- **禁 resume 自动补跑 L4**（已建变体会被续出 v2/v3 重复策略；**2026-10-31 起已根治**：同名 `cl-run4` exit 9 拒绝新建、续号废除（**2026-11-01 加 12h 防重窗**：同名最新一条 <12h 仍 exit 9、≥12h 放行新建同名））；回填真值走 `runner/tmp/backfill-*.mjs` **须作者明令**，禁复位 stage4+verify 重调 → 指针 `AGENTS.md` V3 第 4 步、策略关键词口径。
- **`exit124 单本硬超时` / `cdp-dead cdp-send-timeout` 连环出现（≥2 本同窗）→ 先读池错误里 2026-10-31 起附带的机器状态快照**（`loadavg / MemAvailable / swapUsed`）：快照异常=整机内存/负载抖动（实证=batch-20261031-1107-b 机器1 8GB——dmesg「Under memory pressure」373/374 条全落批窗 11:06-11:47、loadavg 15min=14.4、池 login 段 470s vs D 机 153s、saveStrategy/CDP 连环超时同窗）→ 处置=等恢复或降并发，**容量问题呈作者裁决，禁调参硬救**；快照正常才查跑手/CDP 层 → 指针 `memories/创量平台.md`。
- **2026-11-07 起 L4 `cdp-send-timeout` 已根治（作者令「先质量后速度」），按新签名分流**：① 跑手开跑前有**就绪闸**（探目标页→宽限→杀实例重拉→20s 轮询），过不了=直接 **exit 5** 不再空耗超时；② 错误行前必带 **`[diag] step=… saved=… saveSent=… channel=alive|dead load1=… MemAvailable=…MB SwapUsed=…MB`**——`channel=dead`=渲染进程/整机不响应、`alive`=该条 ws 半开或页内卡住，`step`=卡在哪一段；③ **exit 5＝保存前 CDP 基础设施失败（未发出保存请求 → 可安全重跑）**：面板组合退回池并**自愈重跑一次**、池按既有 cdp-dead 轮换口重试；**exit 1 且 `saveSent=true`＝保存结果未知 → 禁自动重跑**（须平台手查是否已建同名）。细节与验证证据 → `memories/创量平台.md`「2026-11-07 根治」节。
- **⛔ 网关被外部 SIGTERM 连坐在途 L4 池（2026-10-31 batch-20261031-1530-b 实锤签名）**：特征四连——① 组内**全部**任务同刻（同毫秒级）`l4:exitnull:output-parse-fail`＋`stage4.done`；② `/health` `startedAt` 晚于灭时刻 2~3s；③ batch-summary curl 同刻收 `Empty reply from server`；④ `~/gw.log` 被 `>` 截断只剩重启后内容。机制=`shutdown()` 遍历 `children` 对在途 L4 池（`key=l4pool/*`）`killProcessTree` → 池 exit code=null → `runStage4` 于 300ms 退出窗内落 exitnull。**排除 OOM**（`dmesg` grep oom/killed process/under memory pressure 全 0 条 + `free`/PSI 充裕时也要先做此排除）；根因查「谁 kill」——多会话并行开工重启、人工重启均可能，机器侧 auth.log 通常无记录不可指认 → 防再犯=CLAUDE.md §0「在途批硬闸」；本批禁自动补跑，待作者明令。

- **`l4:exit1:常规:exit2:[商品] 第N轮未见「<书名前8字>」，继续等同步…`（AB 常规批连环多本同签名，batch-20261103-120031-f43d-b 10/10 实锤）= 漫剧库无该书商品行（铺库覆盖缺口），不是池/CDP/超时问题**：AB 常规 L4 商品库=漫剧库（A=`1966373005821734`／B=`2218498600257330`），库没铺该书 → 创量按名取不到商品行 → 逐轮「未见」直到失败。三步判据：① 读 `runner/tmp/stage4-input-<batchId>-<acc>-t<N>.json` 核 `libId`/`libName`/`bookName`（B 常规应 `2218498600257330` 抖小-向子龙-漫剧库、`bookName` 应为全名）；② 零写入翻库列行 `DISPLAY=:0 node runner/ensure-port.mjs 9287` → `node runner/tmp/ocean-manju-probe12.mjs 9287 1867790684473355 2218498600257330`；③ 逐本预检 `DISPLAY=:0 node runner/manju-preflight.mjs --acc B "<书名>" …`（exit 1=缺行）。**根治铁则**（新书必先入 117 清单/先铺漫剧库，否则 L4 必停问）与实证 → `docs/任务明细-漫剧上库.md`「2026-11-03 铺库覆盖缺口防呆」节；缺行=等作者给「短剧名+专辑ID」并明令后才铺，**禁自行铺库、禁补跑、禁 resume**。

## §6 文件 / 双端同步层

1. **diff 文件存在性**（Mac 真源 vs 执行机）——凡报「缺 X 文件 / exit 1 / output-parse-fail」先做这步 → `CLAUDE.md`「排障铁律」。已知案例：缺 `tmp/mobgi-login.mjs` → 池 0.6s exit 2；缺 `logs/宜阅书籍标注记录.md` → **建链已成功、崩在追加账本** exit 1（跑手已加 `existsSync` 兜底）→ `memories/宜阅平台.md`「账本文件兜底」。
2. **改过文件后的收尾排障**（md5 比对 / `node --check` / report 冒烟 / docs 对齐 / 按需同步 D·C）：唯一真源=skill `three-device-sync` 的「一次改动收尾 checklist」（`~/.opencode/skills/three-device-sync/SKILL.md`），按编号步骤 1..10 执行；**默认只核双端（Mac 真源 + 机器1）**，电脑D/机器C 仅业务涉及时经作者明令选择性同步并单独核对；受管清单=`runner/` `memories/` `bridge/` + 根 `AGENTS.md` `CLAUDE.md` `RULES.md` + 两启动脚本，**`docs/` 不在清单内但改动仍须 scp 对齐并单独 md5 补验**。此处不复述命令。

## §7 登录态层（exit 3 / 弹回登录页）

先确认跑手是否已走自动重登（鉴权缓存判龄 → 401 自动回落页内重取并回写缓存，**属自愈非故障**）；仍 exit 3 = 真掉登录 → **停问作者人工重登，禁换路救、禁回落**。

**2026-11-08 起新增第 3 段「自动填登」公共模块 `runner/login-heal.mjs`**（作者令「所有平台无论有头无头都自动加上登陆态自愈」）：跑手判登录失效后在**独立临时 tab**（不动跑手原页）通用启发式定位账密框 → native setter 填登（值不显）→ 点登录（CDP 真实鼠标事件）→ 轮询探针 → 成功归位关 tab；**失败/滑块/验证码 → 禁硬闯 exit 3**（不绕过登录校验）。接线=**知乎 `zh-api`、掌阅 `gaia-run1`**（启动自检+`apiLoginResolve` 双闸）；点众/七猫/创量/巨量/宜阅 原有自动填登不动。有头无头同路（全程 CDP，与 `ENSURE_FORM` 无关）。实测（2026-11-08）：**掌阅真掉登 5 天自愈闭环 exit 0**；**知乎填登至易盾滑块边界**（滑块须人工，属物理边界同边锋/九州）。

| 平台 | 处置 |
|---|---|
| 知乎 | `login-heal` 自动填登至 **www.zhihu.com/signin**（自动切「密码登录」填账密提交）；**易盾滑块 `NECaptchaValidate` 挡路即停问**（禁硬闯）→ 作者有头过滑块（`ENSURE_FORM=headed` 重拉 9232/9272）后 cookies 固化 |
| 掌阅 | `login-heal` 全自动填登（实测闭环）；仍失败才 exit 3 |
| 边锋 | **免登已真死（2026-11-03 实测）**：清 nds 域存储+cookies 后导航根域与 `/works` 均仍停 `code-login` → **须作者人工登录**（`ENSURE_FORM=headed` 开有头 9233，跑手禁自动填登、禁自动填号）。批前已由网关 preflight 内嵌登录探针拦截（`failed` 带 `sw-login-dead→先跑 SW_LOGIN_PROBE=1`，停派不带病派批）；判定用只读档 `SW_LOGIN_PROBE=1`（`sw-api.mjs`） |
| 九州 | 作者微信扫码 → **重新扫码后必须跑 `tmp/jz-cfg-refresh.mjs`** 刷新 config（`undid/open_id` 过期即 401） |
| 七猫 / 宜阅 | 扫码重登（宜阅 `yy-api` 有 401 自动重登路，重登仍失败才 exit 3） |
| 创量 | 进程级会话 cookie，`mobgi-login` 无头自动重登已验；**深链弹 `/login` ≠ 登录态失效**（未执行工作台步骤 2 属预期）→ `memories/创量平台.md` |
| 其余 / 通用纪律 | `AGENTS.md` 开工节（平台真掉登录 → exit 3 停问呈报）+ 各平台命令表备注 |

---

## 维护规则（本文件自声明，2026-10-28）

1. 新坑**细则**一律记 `memories/*.md`「坑与经验」段（既有惯例）；**本文件永不复述坑细节**，只保证指针有效。
2. 新坑属**已有症状族** → 本文件**不用改**（族 → 文件级指针天然覆盖）。
3. 新坑开辟**新症状族**、或**推翻某族第一步判据** → 记 memories 的**同一次改动里**，本文件对应族加一行 + 快速分诊表补一行，并注明日期；与三端 md5 同步并行、互不替代。
4. 指针格式恒为 `文件 + 章节/关键词`，禁改成本文件内复述。
