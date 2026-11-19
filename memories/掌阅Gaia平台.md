# 任务名称：掌阅 Gaia 平台自动化（新第一阶段·换源）

> **⛔ 2026-11-10 作者表「汪自立-平台配置」（A 账号侧 L1 换表·只改常规、NB 全不动）**：掌阅 A **std 回传** 卡50%W `3121` → **ROI `3903`**、**std 充值** 抖大A-wzl `0e2c223e`／抖大B-wzl `2b66a2b1` → **抖小-xzl `45bc074e`（标1=标2）**；小程序 墨影故事会、appType 抖音小程序、账号 yifen6279 不变。**A NB 不动**=NB 回传仍 卡50%W `3121`（与 std 自此分叉，`l1Callback(掌阅,A,nb)` 不随 std）、NB 充值仍 抖汐-xzl `5ba6135b`。真源 `l1-params.json` 掌阅 A 节点，selftest 136/136 绿。〔11-09 新表 A=卡50%W(3121)/抖大A·B-wzl 两档 的 A 部分被本表取代〕

> 创建日期：2026-10-03。原因：新第一阶段换源到掌阅 Gaia（原宜阅第一阶段 `runner/run.mjs` 与其记忆 `memories/宜阅平台.md` **保留不动**，第二/第三阶段不变）。本文件当前只记录**已实地走过的预先流程**；书籍管理之后的全部步骤待「拿一本书过完第一阶段」后逐步追加（遵 `CLAUDE.md` 教学调试约定：每验证成功一步即写入）。

## 任务描述

- **目标**：在掌阅 Gaia 平台「分销 → 付费阅读推广配置 → 书籍管理」上完成新第一阶段的建书/建链动作，产出可供第二阶段（巨量 ocean-add）与第三阶段（账户备注）消费的书籍数据
- **触发方式**：手动指令（用户说「跑书」/「过第一阶段」）
- **创建日期**：2026-10-03
- **最后验证日期**：2026-10-30（契约自带推广链接根治：invert_config 直取 path + link/list 分页扫全；零写入 LOOKUP 实测 2/2 绿）。前次 2026-10-19（P1+P2 全API终态：双闸缺省开+回查时间闸；四档矩阵 6 用例全绿；双档真发 FG=`1007355779`（标号1《灰烬里的勋章》）/`1007355786`（标号2《满室灰尘，藏二十年偏心谎言》）落库；此前 2026-10-12 修复计划回归《室友被家暴，我反手锁门看热闹》全链过、契约 JSON 出口对齐 V3.2）

## 前置条件

- **起始 URL**：`http://gaia.zhangyue.com`（自动升 https；未登录跳 `/login/sso?redirect=/dashboard/workplace-v2`）
- **实例**：端口 **9223**，profile `.runner-profile`
  - 日常 headless=new；有头**仅教学/登录救援**（同 profile 不可并行：先 kill 进程 → 清 `.runner-profile/SingletonLock` → 同端口重启，禁叉窗口）
- **登录要求**：需登录。凭据在 `runner/config-gaia.json`（chmod 600，**不入记忆、不入日志**）；小程序口径 `miniProgram=夏叶书楼`
- **登录态失效表现**：被重定向到 `/login/sso`
- **其他**：页面右下有 `不再显示`（`.btn__block-survey`）问卷小链，非遮挡层，可忽略

## 步骤列表

### 步骤 1：登录

- **页面识别特征**：URL 含 `/login/sso`；title「Gaia平台」；body 含「掌阅Gaia平台 登录」
- **目标元素**：
  - 主方案（placeholder）：`input[placeholder="请输入账号名"]` / `input[placeholder="请输入账号密码"]`（type=text / password）；按钮文本「登录」（另有「SSO一键登录」，勿点）
- **等待条件**：无需等待，填完直接点
- **动作**：原生 setter 填值（`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call`）+ `input`/`change` 事件 → 按钮 `.click()`
- **成功判据**：URL 跳 `/dashboard/workplace-v2`；title「首页报表」；顶栏含「Gaia 首页 投放工具 分销」

### 步骤 2：进分销（付费阅读推广配置）

- **页面识别特征**：顶栏 `.arco-menu-horizontal` 内有 `.arco-menu-item`
- **目标元素**：`.arco-menu-item` 中 innerText=`分销`（`.menu-box` 为其内层 p；实测点击中心 @452,30）
- **等待条件**：无需等待
- **动作**：真实鼠标 `Input.dispatchMouseEvent`（mouseMoved → mousePressed → mouseReleased）
- **成功判据**：URL 落到 `/promotion-config/*`（首次为 `/promotion-config/recharge`）；左侧出现 `.arco-menu-vertical` 竖侧栏

### 步骤 3：进书籍管理

- **页面识别特征**：竖侧栏 `.arco-menu-vertical`；分组头「付费阅读推广配置」下有子项
- **目标元素**：`.arco-menu-item` 中 innerText=`书籍管理`（实测中心 @110,216）
- **等待条件**：无需等待
- **动作**：真实鼠标点击（合成事件未验证，一律真点）
- **成功判据**：URL = `/promotion-config/reseller-book-list`；title「书籍管理」；出现筛选区（placeholder「一分」「付费 / 云华书局微信小程序」「请选择」×4、「请输入」）+ 表格 22 列 + 行内「生成推广链接」

### 步骤 4：书籍管理页页面识别特征（2026-10-03 首识）

- **URL**：`https://gaia.zhangyue.com/promotion-config/reseller-book-list`；title「书籍管理」
- **侧栏全貌**（竖菜单，父项折叠态）：付费阅读推广配置（**默认展开**，子项：充值配置 / 回传模板 / 书籍管理 / 推广链接列表）、付费推广数据、财务结算、用户管理
- **筛选控件**：分销商（placeholder「一分」）、应用（placeholder「付费 / 云华书局微信小程序」）、书籍名称、书籍类型、作者、男女频、连载状态（多个「请选择」+「请输入」）
- **表头 22 列**：书籍ID / 书籍名称 / 书籍分类 / 审核状态 / 应用名称 / 书籍类型 / 作者 / 预览链接 / 男女频 / 字数 / 连载状态 / **章节数** / **默认付费章节** / 兜底书籍定价 / 默认书籍定价 / 默认首充收银台 / 默认复充收银台 / 创建时间 / 书籍状态 / 授权状态 / 方案号是否正确 / 操作
- **行内操作**：生成推广链接 / 兜底书籍定价 / 封面 预览 / 复制（预览链接）
- **其他**：表格首列 checkbox 多选；实测首屏 11 行（1 表头 + 10 数据）
- **样例行**：`13707966 《曾笑明月不照她》 短篇/女频/现代言情 审核通过 云华书局微信小程序 短篇 木杏余 女频 2.5万字 完结 21章 9章 -- 0.9元/千字 云华兜底收银台 2026-10-03 09:19:21 上架 已授权 正确`
- **已定口径（2026-10-05 实测）**：「应用」下拉共 17 个并列小程序（含云华书局/夏叶书楼/秋梦书楼等），**不是同一小程序的两个别名**。第一阶段使用 **夏叶书楼**（`xiayeshulou_mini_wx`）；若筛选栏曾残留「云华书局微信小程序」，页面会显示云华书局的旧书，须先改回夏叶再查。

## 坑与经验

- **侧栏分组头点击 = 折叠，不是展开**（Arco `arco-menu-inline-header`）：「付费阅读推广配置」默认已展开（`.arco-menu-icon-suffix.is-open`），进书籍管理**直接点子项**，别去点分组头（2026-10-03）
- **有头化 9223 的正确姿势**：kill 旧进程 → `rm -f .runner-profile/SingletonLock` → 同端口同 profile 重启（去掉 `--headless=new`）；kill 无效时用 `kill -9`。原标签页会丢，cookie/登录态保留（2026-10-03）
- 顶栏/侧栏都是 Arco Design（`.arco-menu-item` / `.arco-menu-inline-header`），非 Element-Plus，与宜阅/巨量控件体系不同
- 菜单项是 div 无 href，靠 JS 路由，**无法从 DOM 预知落地 URL**，只能点后读 `location.href`
- 用户要求屏幕可见时才切有头；教学结束后可切回 headless=new（置顶规则第 9 条）
- **API 路两坑（2026-10-19 P0 抓包实证，已固化进跑手）**：① `getBookInfoList` 参数集必须页面同款含 **`psize=10`**（漏它后端 page_size=0 恒空表——分页位不是可选项）；② 回查 **FG=`channel_id`**（10 位推广链接ID，对照 DOM 表列=1007355779），link/list 行的主键 `id` 是另一个 7 位字段，误用会产出错命名码
- **契约自带推广链接（2026-10-30 作者令「逆 gfetch token 把路径参数接口打通·根治：掌阅以后每本自动有 path」）**：回查命中后用同一套 Bearer 通道（缓存 token 纯 HTTP 直跑 / 401 回落页内）调 **`GET /gaia/v1/open_api/price/book/link/invert_config?id=<行主键 id>`** 取 `start_page`+`start_params` 拼 `推广链接`（拼法与 path-fetch 掌阅段同款：`start_page` 尾 `?` 与 `start_params` 头 `?` 归一）→ 契约从此恒带 `pages/…` 真值，网关 L4 **不再走 path-fetch**（`L4_PLATFORM_MAP 掌阅` 保留仅作取数失败时的保底；取到空只 warn 留空不阻断建链，同宜阅 2026-10-22 口径）。**坑③：`link/list` 的服务端 `book_id` 过滤不生效**（零写入探针 `runner/tmp/gaia-linklist-probe.mjs` 实证：带过滤与不带过滤 total 同为 **798**），而原回查只取 page1 50 行 → 账号链接数过 50 后建后回查**必假阴性 exit 2**（《灰烬里的勋章》FG=1007355779 已在库却落 page2）→ 已改**分页扫全**（`size=50`、total 封顶、页数上限 40）。**入参是行主键 `id`（7 位）不是 `channel_id`（10 位 FG）**，两者混用=invert_config 查空。零写入实测 2/2 绿（《灰烬里的勋章》同书 4 条取最新 / 《满室灰尘…》），两路 token 通道均验通


## 失败处理

- 登录后仍停在 `/login/sso`：核对 `runner/config-gaia.json` → 仍失败截图问用户（可能人机验证），**禁反复重试**
- 9223 端口活着但 `/json` 返回空页面数组：`curl -X PUT "http://127.0.0.1:9223/json/new?url=http://example.com"` 开一页即可，不必重启 Chrome
- 页面结构变化：停止执行，向用户报告差异，等确认后再更新本文件

## 待补（第一阶段进行中）

- 书籍管理 → 筛选/搜索目标书 → 生成推广链接（弹窗字段与口径）→ 回传模板 → 充值配置关联
- **不设标注记录（作者裁决 2026-10-06）**：不需要标注记录（书籍重复属正常业务，不做同书去重/查重、不跳过）；`logs/宜阅书籍标注记录.md` 不为新阶段追加、也不另起账本。标号口径不变（差值 = 章节数 − 默认付费章节，≥4→标号1 / <4→标号2）；数据源 2026-10-19 起全API 流取 `getBookInfoList` 行字段 `chapter_count`−`default_pay_section`（UI 保底路仍读表两列），收银台由跑手按标号自动定（标号1→中短大额W#`6d5871d8`／标号2→超短大额W#`4884c57f`）、价 4 元、PAYCH 缺省=默认付费章
- ~~跑手入口尚未设计~~ **已固化（2026-10-12）**：唯一真本 `runner/gaia-run1.mjs`（`runner/tmp/gaia-run1.mjs.bak-20261005` 为 10-05 旧版归档勿用）。用法 `node runner/gaia-run1.mjs 9223 gaia.zhangyue.com 夏叶书楼 "书名"`；PAYCH/收银台/价 4 元/回传卡50%W 按标号自动；`GAIA_TEST=1` 零写入试跑到未提交，`GAIA_SUBMIT=1` 自动提交后回查新链。**P1+P2 全API终态（2026-10-19 作者令「一起做」，双闸均缺省开=命令表零改动天然生效）**：`GAIA_API=1` 读段（登录 `open_api/user`→exit 3／联想 `getBookNameList`→`getBookInfoList` 行／章节判定行字段）+回查（`link/list` 页内直查、同书多条取 `created_at` 最新、不导航不切应用）、`GAIA_API_SUBMIT=1` 跳抽屉纯 API POST `link/create`（16 字段契约）；任一 `=0` 逃生回 UI 旧路；**FG=`channel_id`**（行主键 `id` 不是 FG）；**回查时间闸**=建后回查命中行创建时间必须晚于本次启动（防同名旧链静默错数→exit 4，`GAIA_LOOKUP=1` 查历史自动跳过）；对账体系=`GAIA_DUMP_POST=1` 截获 UI 真实提交金标准（`tmp/gaia-dump-post.json`）+`GAIA_API_DRY=1` 零写入键集/常量硬闸；字段真源=P0 抓包 `tmp/gaia-net-*.json`（零猜）
- **V3 批量口径（2026-10-12 入无人批）**：l1 规格 `{"runner":"gaia-run1.mjs","args":["9223","gaia.zhangyue.com","夏叶书楼","{book}"],"env":{"GAIA_SUBMIT":"1"}}`；末行契约 JSON（命名码/推广ID=FG/首个付费章/标号）；命名码=【T汪自立-B\<书名\>-P掌阅-PF中短-E微大-FG\<推广链接ID\>】
- Phase2 列位已改表头映射（推广链接ID/推广链接名称/书籍ID…创建时间 18 列，缺列回退固定位）——2026-10-19 起此为 UI 保底路（`GAIA_API=0`）专用；缺省回查走 API `link/list` 直查（不导航不切应用，命中行按 `created_at` 自排序）
- 图集目录命名已统一（作者裁决 2026-10-06）：唯一真名 `~/Desktop/宜阅图集`（历史文档/日志中「验证图集」为旧称，不再使用）；掌阅批次图集=`~/Desktop/掌阅图集`，跑手经 `ATLAS_DIR` 指定（原三阶段 remark-map-gen 同——该工具 2026-10-19 已删）
- ~~待裁决：第二阶段 `ocean-add.mjs` 数据源~~ **已改（2026-10-06 作者令「改」）**：`ocean-add.mjs <书名> <起始付费章> <标号>` 命令行直传（第 2/3 位，`--confirm` 等标志位不占位），跳过账本查表；不传参仍兼容读旧账本（宜阅书目行为不变）

## 2026-11-02 L1 12h 统一防重窗（作者令「统一口径」）

- 规则（真源 `runner/l1dup.mjs`，细则= `AGENTS.md` 命令表头条目）：建链前预检同链名**最新一条**——**<12h 复用吐契约（零写入）／≥12h 重新建链（旧链保留）／时间不可解析保守复用**；NB/常规按链接名（E 段）分键互不相通。
- 本平台落点：`gaia-run1.mjs` **原无预检（每次必 create，回查时间闸还要求「命中行晚于启动」=旧链必炸 exit 4）→ 新增 `apiPreCheckLink(bookId)`**（与 `apiFindLinkHttp` 同分页扫全口径，但查无/异常返回 null 不 exit）：窗内命中 → 置 `REUSED_WIN=true` **跳过 `apiSubmitFlow` 且跳过建后回查 `assertFresh` 时间闸**（与 `GAIA_LOOKUP` 同款豁免），直接回查吐契约；超窗放行重建（`apiFindLinkHttp` 本就 created_at 倒序取最新，新旧并存取新）。时间字段=`row.created_at`。
- **UI 保底路（`GAIA_API=0`）未改**（缺省 API 路已覆盖）；`GAIA_LOOKUP=1` 逃生位不变。
- 验证：`node --check` 绿；三端同步见本批收尾。

## 授权标注

- 不可逆操作（生成推广链接/提交/保存定价等写操作）：☑ **「生成推广链接」提交已授权自动执行（授权日期：2026-10-12，掌阅平台修复计划；仅此写操作，其余仍需确认）**

## 2026-11-03 NB 账号配置换号（作者表「AB两侧NB」）
> **2026-11-09 作者表「B账号配置」（NB 作者确认一起改）**：掌阅 B std+nb 回传 卡50%W `3121` → **ROI `3903`**（同日早前「AB 公用 3121」的 B 侧被本条取代；**2026-11-10 A 表后 A std 亦改 ROI 3903、A NB 仍 3121**——本条原话「A 侧 std+nb 仍 3121」已被 11-10 A 表部分取代）；充值 45bc074e／小程序 墨影故事会／账号 yifen6279 不动。真源 `l1-params.json` 掌阅 B 节点，selftest 130/130 绿。

NB 充值/回传 AB 同值、账号仍公用 yifen6279：充值=抖汐-xzl `5ba6135b`（原 3d3b3731 作废）、回传=ROI `3903` 单列（**A std=卡50% 3857 ≠ NB 3903 → gaia-run1 STRAT 改按链取**，原恒 std 会错落）、NB 小程序=墨影故事会（A 原随 std=夏叶书楼，AB 同=墨影）。真源 `l1-params.json` 掌阅 nb 节点 + `L1_NB_TPL`。⚠️ 9223 登录态 2026-11-03 失效（open_api/user 无 agent_id exit 3）→ 探针未核验，待作者重登后补验（值作者已给全，不阻塞落码）。**2026-11-08 已闭环**：`login-heal.mjs` 自动填登自愈成功（真掉登 5 天实测，凭据=config-gaia.json 自动填→登录→token 回写），同跑 `GAIA_API_DRY=1` 零写入全链 exit 0 补验过；掌阅登录态自愈=全自动（滑块等人工验证出现才 exit 3）。
