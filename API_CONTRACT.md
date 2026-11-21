# Panel HTTP 接口契约

本契约按当前源码静态核对，涵盖 [Panel 服务](runner/panel/panel.mjs) 的业务 HTTP 路由、现有前端的调用，以及[客户监看服务](runner/panel/cust-watch.mjs) 的独立接口。HTML、静态资源、浏览器内状态和跑手向外部平台发出的请求不属于本契约。

GET 的输入是查询参数，POST 的输入是 JSON 请求体。表中「—」表示无业务输入。字段名保留线上拼写。响应以实际分支为准，部分业务失败返回 HTTP 200，并带有 `ok: false`、`error` 及可选的 `note` 或 `detail`。部分接口在校验后切换到 NDJSON，逐行解析进度与终态。本文未调用实际业务接口。

## 选档、平台参数与登录

入口见 [书单出参](runner/panel/jz1.html)、[投放参数](runner/panel/l1params.html)。选择下拉框中的档位是前端操作。先通过 `GET /api/accsets` 取得档位，再把所选 ID 带入登录、L1、入库和 L4 请求。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 查询本机服务版本和忙碌数 | GET | `/api/ping` | — | `ok, port, build, buildScope, buildFiles, busy`，忙碌数按 L1、L4、账户档、L8 自动跟投分列 |
| 核查本机账户档案兼容性 | GET | `/api/account-compat` | — | 档案兼容报告，含 `issues`。有问题时部分业务接口会返回 409 |
| 读取投放参数矩阵 | GET | `/api/l1params` | — | `ok, exists, params, machine, accs`，按机器类型附 `effective` 或 `source, ap`，缺档可能附 `note` |
| 保存投放参数矩阵 | POST | `/api/l1params` | `params`（平台与账号配置树，作者机含 `meta`，可含 `deploy`），客户机可提交 `ap` | `ok, note, platforms` 等写入回执，失败含校验或写入原因 |
| 列出可用投放档 | GET | `/api/accsets` | `acc` 本机服务账号 | `ok, acc, plats, templatePlats, builtin, sets, nbSets, setNameHint, credDraft, reservedIds, reservedSuffixes` |
| 保存档位及凭据 | POST | `/api/accsets` | `op: "save-credentials"`，`entry` 含 `id, acc, chain, name, loginName, edan, chanSfx, revision, loginPlatforms, loginSystems` | `ok, sets, nbSets`，或版本冲突、忙碌、档位校验失败 |
| 保存单平台业务参数 | POST | `/api/accsets` | `op: "save-platform", plat, ownerDraft`，`entry` 带 `id, acc, chain, edan, revision, plats[plat]` | 更新后的 `sets, nbSets` 或校验错误 |
| 建立或修改完整投放档 | POST | `/api/accsets` | `op: "save", ownerDraft, entry`，档位标识、版本、收费与小程序、回传充值、商品库、策略模板、广告账户池等按档配置 | 更新后的档位清单及适用的写入、校验或会话清理事实 |
| 删除投放档 | POST | `/api/accsets` | `op: "delete", acc, id, revision` | 更新后的 `sets, nbSets` 或删除校验错误 |
| 刷新投放档商品库 | POST | `/api/accsets` | `op: "renew-lib", acc, id, revision` | 同步商品库后的档位清单或同步错误 |
| 用档位凭据登录或清理会话 | POST | `/api/accsets` | `op: "testlogin", plat, bid, ownerDraft`，按平台带 `account, password, slot, sessionKey`。清理时 `clearSession: true`。部分非客户配置支持 `fromConfig` | `ok`、按平台返回会话验证结果、身份或会话引用，失败含 `error, note` 等。点众 A 对应中短、B 对应超短 |
| 读取小程序、回传充值或点众账号候选 | POST | `/api/accsets` | `op: "probe", plat, kind`（`miniapp`、`tpl`、`acct`），按需带 `bid, ownerDraft, miniapp, sessionKey, slot, fhScope, idAnchor, loginAccount, loginPassword, loginAccounts, loginPasswords` | 按平台和探针种类返回候选列表或会话不可用、平台忙等错误 |
| 探测平台参数候选 | POST | `/api/l1probe` | `plat, acc` | 平台适配器的只读探测结果，含成功状态、候选或错误 |
| 获取批量登录检查快照 | GET | `/api/l1/loginstate` | — | `ok, date, states, active`，状态以账号和平台组合为键 |
| 检查多平台登录 | POST | `/api/l1/logins` | `acc, plats`，可选 `mode: "refresh"` | NDJSON，逐平台进度与登录结果，含终态汇总 |
| 刷新多平台登录 | POST | `/api/l1/loginrefresh` | `acc, plats` | NDJSON，逐平台刷新与校验结果，含终态汇总 |
| 检查单平台、单档会话 | GET | `/api/l1/auth/status` | `platform, account_id, tier`，其中 `tier` 是选填档位 ID | `auth_status, can_run`，按分支附会话状态、理由或详情 |
| 自动登录单平台 | POST | `/api/l1/auth/auto-login` | `platform, account_id, tier` | 成功 `ok, platform, account_id, token, auth_status, can_run, ttl_seconds, cred_source, attempts, detail`。失败可含 `retryable, needHuman, exit` |
| 打开人工登录窗口 | POST | `/api/l1/auth/manual-login` | `platform, account_id, tier` | `ok, login_session_id, platform, account_id, opened, expires_in, cred_source, note`。打开窗口与登录成功是两个阶段 |
| 查询人工登录流程 | GET | `/api/l1/auth/pending` | `platform, account_id, session_id`（上一步的 `login_session_id`） | `ok, platform, account_id` 及待登录记录。记录不存在返回 404 `pending-not-found` |
| 注销平台会话状态 | POST | `/api/l1/auth/logout` | `platform, account_id` | `ok, platform, account_id, auth_status: "LOGOUT", can_run: false` 或注销失败 |

涉及登录的请求和响应可能含凭据或会话引用，表中仅列字段名。

## L1 书单出参与巨量入库

入口见 [书单出参](runner/panel/jz1.html) 和 [L1 到 L4 交接契约](runner/panel/l1-l4-contract.mjs)。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 按平台出参，例如点众建链、七猫出参 | POST | `/api/jz1`（同义路径 `/api/l1out`） | `books`（最多 20 行，每行是书名或 `{book,id}`），单行可用顶层 `bookId`，以及 `platform, acc, chain, accSet, confirmReal` | `ok, results`。逐本记录书名、`ok, exitCode, ms, timeout, contract`，按结果附 `accSetContext, stderrTail` 等 |
| 查询书单出参进度 | GET | `/api/jz1/progress` | — | `ok, runs`，服务内正在跟踪的逐本进度 |
| 将书送入巨量商品库 | POST | `/api/nb-ingest` | `book, platform, acc, chain, accSet, accSetContext, startCh, mark, gender, confirmReal` | NDJSON，队列位置 `queued, position`、阶段或日志 `step, log`，终态 `done, ok, contract` 或 `error, note`。契约含「商品行ID」「商品行名」及适用的「复用」。商品行 ID 待批查时可能暂空 |
| 批量回查商品库并补齐商品 ID | POST | `/api/nb-verify` | `books: [{book,rowName,platform}], acc, chain, accSet, accSetContext` | NDJSON，终态 `done, ok, results, total, missing, exitCode` 或 `error, note`。逐本返回匹配状态、`productId` 和适用的候选 |
| 停止主面板正在执行的子任务 | POST | `/api/stop` | — | `ok` 表示停止信号已处理，前端仍需结合在途进度和最终结果判定 |
| 运行白名单旧版操作 | POST | `/api/run` | `jobs: [{script,argv,env}], confirmReal`（至多处理前 200 项） | NDJSON `{type,data}`，包括警告、日志、拒绝和退出信息 |

L1 `platform` 使用 `jz` 九州、`dz` 点众、`qm` 七猫、`zh` 知乎、`fq` 番茄、`sw` 边锋、`ga` 掌阅、`yy` 宜阅、`fh` 凤凰网。`chain` 为 `std`（常规）或 `nb`。书名单行也可用 `name` 或「书名」，书 ID 可用 `id`、`bookId` 或「书籍ID」。支持按 ID 查找的平台才可用纯 ID 行。

成功的 `contract` 按平台实际回执提供「书名」「命名码」「推广链接」「推广ID」或「推广链接ID」「启动页面」「启动参数」。适用平台还会返回书籍 ID、首个付费章、标号、男女频或点众槽位信息。L1 JSON 返回与进度轮询独立。L1 结果跨到 L4 待发列表时由页面组装行载荷。只有命中入库条件的行才先发入库请求并批查。

## L4 策略、广告提交及恢复

入口见 [策略编排](runner/panel/l4.html)。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 在创量保存策略并按条件提交广告 | POST | `/api/l4` | `row`、`acc, accSet, accSetDigest, accSetContext, route, confirmReal, autoSubmit, clientRunId` | `ok, saveState, strategyId, submitState, taskId, recovery`，按结果附 `exitCode, ledger, error, note` |
| 对账或恢复原策略任务 | POST | `/api/l4/recover` | `recoveryId` 或 `clientRunId`，`action, confirmReal`，导入旧事实的对账分支可带 `legacy` | 原任务的策略、保存和提交事实及最新 `recovery`，或恢复记录缺失、动作已变化、结果待核对等错误 |
| 查询策略执行进度 | GET | `/api/l4/progress` | `acc` | `ok, rows, requests`。`rows` 以 `clientRunId` 等关联书名、账号、链、平台、端口、阶段、百分比、最近日志和耗时 |
| 查询 L4 并发池 | GET | `/api/l4/pool` | — | 并发上限、容量及占用状态，含 `size, capacity` |
| 修改 L4 并发池大小 | POST | `/api/l4/pool` | `size` | 调整后的池状态，工作在途或参数无效时拒绝 |
| 查询投放资源和轮换余量 | GET | `/api/l4/state` | `acc, chain, set`（`set` 是档位） | 当前账户、链、档位的资源分配与轮换台账状态，或档位无效、台账不可读等错误 |
| 重置指定台账范围 | POST | `/api/l4/reset-axis` | `acc, chain, set, target`（`axis` 或 `account`），`confirm: true` | 重置台账回执。L4、入库、批查在途可返回 `work-busy` |
| 搜索创意云素材 | POST | `/api/l4/mat-search` | `keyword`，选档上下文 `acc, accSet, chain, platform, accSetContext` | 素材候选、查找状态或登录、端口、档位上下文等错误 |
| 核对指定素材 | POST | `/api/l4/mat-check` | `name` 精确名称或 `material_id`，同搜索的选档上下文，可选 `l8FollowBook` | 按模式返回素材 `entry`、`found`、`exactLookupComplete` 等。满足记录条件时附 `l8MaterialMissing` |

L4 `row` 携带 `book, page, params, nc, platform, chain, slot`（书名、启动页面、启动参数、命名码、平台、链、点众槽位），按来源附商品 ID/名称或入库事实、`matIds, matNames, l8Follow`。保存策略与提交广告分别以 `saveState` 和 `submitState` 表达。状态未知时需要按 `recovery` 中的证据对账。自动提交使用同一个 L4 请求的 `autoSubmit` 开关，受本机账号和部署能力限制。

## L5 视频素材

入口见 [视频素材](runner/panel/l5.html)。普通 TXT 队列与平台免费内容队列分别持久化和查询。下表的「TXT 参数」为 `date, deco, scro, port, prefix, special, group, stages`，分别对应日期、解压/滚屏数量、创量端口、命名前缀、上传目录与处理阶段。「免费内容参数」为 `date, name, platform, music, image, deco, scro, special, group, bookId, stages`，其中 `bookId` 用于钉选同名书。阶段键为 `gen, dl, up`（生成、下载、上传）。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 列出素材源目录中的 TXT | GET | `/api/l5/books` | `dir` | `ok, dir, books, ws_names`，附带文件名空白异常 |
| 列出画像分支 | GET | `/api/l5/foldlist` | `dir` | `ok, dir, items`，含各分支目录及解析信息 |
| 查询 TXT 队列 | GET | `/api/l5/queue` | — | `ok` 和队列条目、分组及状态统计 |
| 将指定 TXT 书单入队 | POST | `/api/l5/enqueue` | `books, fold, params`（TXT 参数） | `ok, results, summary`，逐本返回入队、重复或跳过判定 |
| 将所有画像分支入队或预演 | POST | `/api/l5/enqueue-all` | `root, params`（TXT 参数），`dry: true` 只扫描 | `ok, dry, root, groups, scanned, summary` |
| 控制 TXT 队列 | POST | `/api/l5/queue` | `action`（`resume`、`retryFailed`、`kick`、`drop`），删除时带 `ids`，只处理排队中的条目 | `ok, action, note, kicked, summary` |
| 在爆文库搜索书名 | GET | `/api/l5/search` | `q, limit` | `ok, q, hits, total, built_at`，索引构建中返回 503 和 `building` |
| 解析书单并转存 TXT | POST | `/api/l5/find` | `books, dry`，默认预演 | `ok, exit, dry, summary, log`。退出码 7 可表示部分未命中 |
| 读取创量上传目录 | GET | `/api/l5/folders` | `level`（`specials`、`groups`、`dates`），逐层带 `special, group`，可选 `refresh=1` | `ok, level, items, count`，旧缓存分支附 `stale, note` |
| 查询视频批次和结果仓库 | GET | `/api/l5/status` | — | `ok, state, status, lock, shelf, deleted, dirRoot, prefix` |
| 估算下载占用空间 | GET | `/api/l5/estimate` | `books, per, dir` | `ok, est`（空间估算） |
| 查询视频流水日志 | GET | `/api/l5/log` | `run, tail` | `ok, run_id, events` |
| 直接执行 TXT 素材批 | POST | `/api/l5/run` | TXT 参数及 `books, dir, suffix, confirm: true` | NDJSON，处理过程和退出信息，批次详情由状态接口读取 |
| 读取平台免费内容预设 | GET | `/api/l5/free/presets` | — | `ok, platforms, music, image` |
| 查询免费内容队列 | GET | `/api/l5/free/queue` | — | `ok` 和免费队列条目及统计 |
| 批量加入免费内容队列 | POST | `/api/l5/free/enqueue` | 免费内容参数及 `books, port`，需包含生成阶段 | `ok, results, summary`，含重复、历史已完成跳过等判定 |
| 控制免费内容队列 | POST | `/api/l5/free/queue` | `action`（`resume`、`retryFailed`、`kick`、`drop`），删除时带 `ids`，只处理排队中的条目 | `ok, action, note, kicked, summary` |
| 查询免费批实时进度 | GET | `/api/l5/free/progress` | — | 免费批当前进度快照，无在跑批时返回 404 |
| 提交单本免费内容制作 | POST | `/api/l5/free` | 免费内容参数及 `book, port, confirm: true` | NDJSON，平台提交、下载、上传等处理日志及退出信息 |
| 重试一本视频任务 | POST | `/api/l5/retry` | `book` | NDJSON，重试日志及退出信息 |
| 停止或暂停视频任务 | POST | `/api/l5/stop`、`/api/l5/pause` | — | `ok, note`，表示已发信号或没有在途任务 |
| 从现有视频批状态继续 | POST | `/api/l5/resume` | 可选 `stages` 扩展已保存批次的执行阶段 | NDJSON，续跑日志及退出信息。无批次、锁占用时返回错误 |
| 清理运行表或结果仓库 | POST | `/api/l5/clear` | `target`（`monitor` 或 `shelf`）、`confirm: true`，可选 `names` 按书名删除 | `ok, target`，按分支附删除数、剩余数、归档文件或备份信息 |

## L6 图文素材、L7 正文抓取、L8 起量跟投

入口见 [图文素材](runner/panel/l6.html)、[链接抓文本](runner/panel/l7.html)、[起量素材](runner/panel/l8.html)。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 查询图文上传目录 | GET | `/api/l6/folders` | `level, special, group, refresh`，按目录层级传入 | `ok, level, items, count` 或读取失败 |
| 查询图文建组分类 | GET | `/api/l6/cate` | — | 分类候选 `items` 或登录/读取错误 |
| 扫描本地图文源文件 | GET | `/api/l6/scan` | `dir, dateiso` | `ok, dir, units, count`。单元含 `key, path, jpgs, expect, seq_ok, audio, name, kw, date_seg, warns` 等 |
| 定位图文源目录 | POST | `/api/l6/locate` | `name, jpgs, root`，页面额外发送的 `sample` 未被处理器读取 | `ok, name, jpgs, root, hits, count`，命中项含 `path, jpgs` |
| 试查创量图文关键字 | GET | `/api/l6/kwcheck` | `kw` | `ok, kw, count` 或登录、端口及探针错误 |
| 查询图文流水进度及成品记录 | GET | `/api/l6/status` | — | `ok, status, shelf, lock, srcRoot` |
| 读取图文处理日志 | GET | `/api/l6/log` | `tail` | `ok, events` |
| 执行图文建组与上传 | POST | `/api/l6/run` | `dir, units, dateDir, dateISO, special, group, cateId, cateName, timeoutMin, delLocal, confirm: true` | NDJSON，前置校验、处理过程及退出信息。最终成品和状态由状态接口读取 |
| 停止图文处理 | POST | `/api/l6/stop` | — | `ok, note` |
| 清理图文运行表或结果仓库 | POST | `/api/l6/clear` | `target: "shelf"` 清仓库，默认清运行表 | `ok, note` 或运行表清理结果，任务在途可返回 409 |
| 图文运行中增删排队项（前端请求） | POST | `/api/l6/queue` | `{op:"add",unit}` 或 `{op:"del",key}` | 当前 Panel 路由未注册此路径，前端没有对应业务回执 |
| 查询正文 TXT 输出目录 | GET | `/api/l7/info` | — | `ok, dir` |
| 从指定链接抓取正文并保存为 TXT | POST | `/api/l7` | `items: [{url,book,render?}]`，处理前 50 项 | `ok, results, dir`。逐条 `url, book` 加 `file, lines, chars, via, dbg` 或 `error` |
| 查询起量轮询和跟投事实 | GET | `/api/l8` | — | `ok, state, poller, manual, portBusy, followed, materialChecks` |
| 手动采集一轮起量素材 | POST | `/api/l8/run` | — | `ok, started, manual`，客单价表缺失或浏览器端口占用时返回错误 |
| 查询自动跟投状态和可用档位 | GET | `/api/l8/auto-follow` | 可选 `tiers=1` | `ok, enabled, state, intervalSeconds`，按需返回 `tiers: [{id,name}]` 或 `tierError` |
| 预览、启动或控制自动跟投 | POST | `/api/l8/auto-follow` | `action`（`preview`、`start`、`pause`、`continue`、`stop`），按动作带 `tiers, intervalSeconds, token, confirmReal` | `ok, plan` 或 `ok, state`，另有部署受限、档位不符、确认失败等分支 |

## 设备总控与素材清理

入口见 [设备总控](runner/panel/ctrl.html) 和 [素材清理](runner/panel/scql.html)。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 查询可用于素材清理的档位会话 | GET | `/api/scql/sessions` | — | `ok, sets`，档位项含 `acc, chain, set, revision, label, port` 或 `error` |
| 预演或执行广告账户素材清理 | POST | `/api/scql` | `targets`（1–50 条账户输入）、`dry`（默认真）、`confirmReal`，以及 `acc, chain, set, revision, delUnplayed, delStuck, conc` | 校验失败返回 JSON。执行阶段返回 NDJSON，各账户处理日志、清理回执和错误 |
| 读取清理并发设置 | GET | `/api/s7conc` | — | `ok, conc` |
| 保存清理并发设置 | POST | `/api/s7conc` | `conc`（1–8 的整数） | `ok, conc` 或参数/写入错误 |
| 检查本机浏览器端口 | GET | `/api/ports` | `ports`（逗号分隔，最多 40 个） | `ok, list`，逐项 `port, up, form` 或 `error` |
| 开关本机浏览器端口 | POST | `/api/port` | `port, op`（`headed`、`headless`、`down`） | `ok` 和操作结果，失败可附 `error, note` |
| 打开或关闭工作网页窗口 | POST | `/api/page` | `page`（`jz1`、`l4`、`scql`、`nbwatch`）、`op`（`open` 或 `close`） | `ok` 和操作结果，失败可附 `error, note` |
| 查询工作网页窗口状态 | GET | `/api/pages` | — | `ok, list: [{page,port,open,guard?}]` |

## 客户监看服务

[客户监看页](runner/panel/cust-watch.html) 使用独立的 [cust-watch 服务](runner/panel/cust-watch.mjs)，以下相对路径以该服务为准。它提供批次分发与跨机状态汇总，同时转调各目标 Panel 的 L5 接口。

| 业务动作 | Method | 路径 | 输入 | 产物或状态 |
| --- | --- | --- | --- | --- |
| 读取多机监看快照 | GET | `/api/snapshot` | — | 已汇总的机器与运行快照。页面使用 GET，路径处理器未单独限制方法 |
| 查看分发运行状态 | GET | `/api/dispatch/status` | — | `ok, batchId, running, phase, stopFlag, paused, loops, params, pendingRerun, machineState, fixed, machines, logs, results`，有批次时可附 `agg, result` |
| 读取分发可用词表 | GET | `/api/dispatch/presets` | — | 转发可用 Panel 的 `ok, platforms, music, image`，无可达来源返回 503 |
| 查询历史分发批次 | GET | `/api/dispatch/history` | — | `ok, batches`，批次含 `batchId, at, text, counts` |
| 查看批次逐本结果 | GET | `/api/dispatch/books` | `batchId`，默认当前批 | `ok, batchId, current, running, rows, counts, byMachine`，适用时附 `orderMeta` |
| 查询可下载的分发报表 | GET | `/api/dispatch/csvlist` | — | `ok, dir, today, files`，文件信息含 `name, at, rows, kind` |
| 下载单个分发报表 | GET | `/api/dispatch/csv` | `name`，CSV 文件名 | CSV 附件，失败为 JSON 错误 |
| 查询分发前的备书清单 | GET | `/api/dispatch/stage` | — | `ok, books, updatedAt, total, byPlat` |
| 将书加入备书清单 | POST | `/api/dispatch/stage/add` | `books, platform` | `ok, added, updated, total, byPlat` |
| 从备书清单删除书 | POST | `/api/dispatch/stage/del` | `books` | `ok, removed, total, byPlat` |
| 清空备书清单 | POST | `/api/dispatch/stage/clear` | `confirm: true` | `ok, cleared` |
| 试算备书清单分配 | POST | `/api/dispatch/stage/split` | 可选 `books`，默认使用已保存的备书清单 | `ok, total, rows, shares, order, byPlat` |
| 预演指定书单分配 | POST | `/api/dispatch/preview` | `books, platform` | `ok, platform, total, dupRemoved, rows, shares, order` 等 |
| 开始分发批次 | POST | `/api/dispatch/start` | `confirm: true, phase`，`shares` 或 `books, platform`，可选 `re` | `ok, batchId, phase, spawned` |
| 登记未找到或失败书重跑 | POST | `/api/dispatch/rerun` | `confirm: true, books, kind, platform, srcBatch` | `ok, started, books`，另附已开批的 `batchId, spawned` 或待派发的 `queued, pendingRerun` |
| 取消待执行的重跑登记 | POST | `/api/dispatch/rerun/cancel` | — | `ok, cancelled, pendingRerun` |
| 停止给当前批派新书 | POST | `/api/dispatch/stop` | — | `ok, batchId`，在途书继续完成 |
| 暂停向指定机器派书 | POST | `/api/dispatch/pause` | `machine` | `ok, machine`，适用时附 `looping` 或 `already` |
| 恢复指定机器派书 | POST | `/api/dispatch/resume` | `machine` | `ok, machine, spawned` |
| 向指定机器追加待跑书 | POST | `/api/dispatch/add` | `confirm: true, machine, books, platform` | `ok, machine, added, skipped, alreadyDone, mode, total, csv` |
| 查询某机画像 TXT 目录 | GET | `/api/text/folds` | `machine` | `ok, machine, name, prefix, root, items`。各项含 `name, full, labels, count` |
| 将画像目录中的 TXT 交给目标机排队 | POST | `/api/text/enqueue` | `confirm, machine, mode`（`all` 或 `folds`）、`folds, params, dry`。参数同 L5 TXT 入队 | `ok, machine, mode, dry, groups, summary`，按分支附逐本 `results` 或全分支扫描回执 |

## 接线要点

- 账号、档位与链是三个独立维度。旧批量登录接口使用 `acc`，单平台认证使用 `account_id` 和 `tier`，策略和入库使用 `acc` 和 `accSet`，L4 台账查询使用 `set`。
- 投放链中，L1 出参、巨量商品入库、创量策略保存、创量广告提交分别对应不同事实。推广参数、商品行 ID、策略 ID、广告提交任务 ID 各有独立来源。
- 轮询接口提供快照。流式接口应消费到该动作自己的终态事件，再使用对应状态接口核对；连接断开或收到排队事件时，业务结果仍可能未知。

## 画布工作流调度

`/api/workflow/runs` 接收画布拓扑、投放档与书单。状态、SSE、产物、定向重试和人工继续的请求响应见[工作流执行契约](workflow/server/README.md#http)。
