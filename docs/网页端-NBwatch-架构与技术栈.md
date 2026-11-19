# 网页端 NBwatch（NB 消耗监测）· 项目架构与技术栈

> 范围：`runner/admin/nbwatch.html`（NB 消耗监测页）+ 后端 `runner/admin.mjs` 的 NB 段 API + 数据生产侧跑手 `runner/cl-nb-api-watch.mjs` + 常驻有头窗口守护 `runner/nbwatch-headed.mjs` 及其在 `runner/panel/panel.mjs` 的窗口管理接线。
> 本文只描述 NBwatch 网页端本身的架构与技术栈，不复述业务规则；监测规则细则真源 = `runner/cl-nb-api-watch.mjs` 头注释、`docs/NB-ACCOUNTS-SOP.md`、`RULES.md`。
> 更新时间：2026-11-07。

---

## 1. 定位

**NBwatch = 创量【标准版】NB 项目消耗监测看板**：监测多个巨量广告主账户下、项目名严格以 `NB` 开头的项目当日累计消耗，**超过阈值（缺省 8 元）即自动暂停**（真发在跑手侧）；网页端**纯只读呈现**——看状态、看明细、看暂停历史，不做任何写操作。

| 组件 | 文件 | 功能 |
|---|---|---|
| **监测页（前端）** | `runner/admin/nbwatch.html` | 双栏看板：左=状态 KPI 栏目+轮次趋势，右=实时明细+暂停历史+最近异常；主看板+每账户独立看板（标签切换，hash 记忆） |
| **数据生产（跑手）** | `runner/cl-nb-api-watch.mjs` | 10s/轮常驻监测：创量官方 API 主源 ∪ 巨量网页第二通道（双源），超阈值自动 DISABLE，全程写台账 |
| **后端 API** | `runner/admin.mjs`（NB 段） | `/api/nb/status`（台账解析+双机合并+KPI 聚合）、`/api/nb/live`（现场明细查询），静态服务 nbwatch.html |
| **常驻窗口守护** | `runner/nbwatch-headed.mjs serve` | 60s 巡检常驻有头 Chrome 窗口（桌面常显 NB 监测页），挂了自动拉起 |
| **窗口管理接线** | `runner/panel/panel.mjs` | `/api/page`、`/api/pages`：总控页对 nbwatch 窗口的 open/close，连带管理守护生命周期 |

> **现状边界**：跑书管理端整体处于冻结态（2026-10-27 作者令「网页太费 token」，禁再开发/排障管理端网页），但 **NB 监测页是例外常驻**（2026-10-29 作者令「D机监测网页常驻有头」+ 2026-11-07 总控加双机 nbwatch 控制）。开发/改动仍须作者明令。

---

## 2. 总体架构

```
┌─ 数据生产（跑手，常驻）────────────────────────────────────────────┐
│ cl-nb-api-watch.mjs —— 10s/轮                                       │
│  · 主源：创量官方 API aigw.mobgi.com（Bearer token，只查标准版        │
│    clProductVer=0；/Toutiao/Project/getList 分页取 NB 项目消耗）      │
│  · 第二通道：巨量网页（CDP 9249·.nbwatch2-ocean-profile，            │
│    UI 点击拿 _signature → 回放 /ad/api/promotion/ads/list            │
│    取旧版「单元」视图按 project 聚合；每腿独立退避）                  │
│  · 任一源 >阈值(8 元) → 创量 updateStatus DISABLE（幂等）            │
│  · 暂停记忆（永久）：pause_ok 过的项目永不再二次暂停                   │
└──────┬──────────────────────────────┬──────────────────────────────┘
       │ 追加写                          │ 原子写（每轮）
       ▼                                ▼
 logs/cl-oc-nb-watch.jsonl        logs/nb-oc-live.json
 （事件台账：start/watch/          （巨量明细快照，B 机无 token 档
  pause_*/verify/round_error…）      /api/nb/live 的降级数据源）
       │
       │ 只读解析 + 双机合并（ssh 拉对端 / 读镜像 / 30s 推送）
       ▼
┌─ 后端 admin.mjs（Node ≥22 原生 http，零 npm 依赖）──────────────────┐
│  GET /api/nb/status → 台账 KPI 聚合（alive/阈值/账户/趋势/暂停/核验） │
│  GET /api/nb/live   → 现场明细（有 token=官方 API 直查；             │
│                        无 token=B 机读巨量快照同形状返回）            │
│  静态服务 runner/admin/（nbwatch.html + shell.js + base.css）        │
└──────┬──────────────────────────────────────────────────────────────┘
       │ 同源 fetch JSON（127.0.0.1:19224 / 19225）
       ▼
┌─ 浏览器（执行机桌面常驻有头 Chrome）────────────────────────────────┐
│  nbwatch.html（profile .nbwatch-headed，**无 CDP 调试口**）          │
│  轮询：status 10s / live 60s + 手动「现场查询」+ 顶栏 ⟳ 刷新         │
│  守护：nbwatch-headed.mjs serve（60s 巡检，窗口挂了自动拉起）         │
│  窗口管理：panel.mjs /api/page（总控页 ctrl.html ①区 nbwatch 行）    │
└─────────────────────────────────────────────────────────────────────┘
```

**数据流一句话**：跑手 10s/轮双源监测并把事件写进 JSONL 台账 → admin.mjs 只读解析台账（+对端合并）与现场明细 → nbwatch.html 轮询渲染 → 常驻有头窗口把它挂在执行机桌面上。

**分工口径（双机）**：
- **D 机（电脑D，A 账号侧）** = 暂停机（`CL_NB_ROLE=watch`，唯一真发 DISABLE）；admin 端口 **19224**。
- **机器1 WSL（B 侧）** = 同款监测页常驻；admin 端口 **19225**；无创量 token（ONLY_OC）→ `/api/nb/live` 走巨量快照档。
- **Mac** = 核验机档（`CL_NB_ROLE=verify`，只查不发、强制影子）产物 `verify` 事件，经双机台账合并进网页「核验（双源）」KPI。
- 台账双机合并三开关：`CL_NB_PEER_SSH`（ssh `tail -c` 拉对端尾部窗口，缺省 16MB）/ `CL_NB_PEER_FILE`（读对端推来的镜像）/ `CL_NB_PEER_PUSH`（每 30s scp 推本机台账给对端）；对端不可达=降级只读本机，绝不阻断。

---

## 3. 目录结构与文件清单

```
runner/
├── admin/
│   ├── nbwatch.html        # NB 监测页（单文件，473 行；内联 <style>+<script>）
│   ├── shell.js            # 管理端共用外壳：导航/APP.api(XHR)/toast/esc/手动刷新注册
│   ├── base.css            # 装帧工坊共用样式（纸质卡片 + 朱砂/金/翠变量体系）
│   └── index.html …        # 管理端其余页（首页/跑书/台账…，nbwatch 只是其中一页）
├── admin.mjs               # 管理端后端（1027 行）；NB 段=/api/nb/status + /api/nb/live
├── cl-nb-api-watch.mjs     # NB 监测跑手（1024 行）：双源监测 + 自动暂停 + 台账
├── nbwatch-headed.mjs      # 常驻有头窗口守护（87 行；幂等 ensure + serve 60s 巡检）
├── nb-accounts.json        # NB 监测账号唯一真源（nick+advid 显式配对；热加载）
└── panel/panel.mjs         # 总控后端；/api/page、/api/pages 管 nbwatch 窗口+守护

logs/
├── cl-oc-nb-watch.jsonl    # 监测事件台账（schema 沿旧档 cl-oc-nb-watch.mjs，向后兼容）
└── nb-oc-live.json         # 巨量明细快照（跑手每轮原子写，B 机无 token 档数据源）

配置/凭据：
├── runner/nb-accounts.json # 账户列表（唯一真源，加减账号只改这一个文件）
└── ~/.chuangliang_ad/token.json  # 创量 API Key（cl-ad skill `login save-key` 落盘；含 product_ver）
```

辅助：`.nbwatch-headed`（窗口独立 profile，绝不碰受管端口 profile）、`.nbwatch-profile`（9248 旧档口）、`.nbwatch2-ocean-profile`（9249 巨量腿口，`account.mjs` START 规格 + ensure-port 自愈拉起）。

---

## 4. 数据生产侧 `cl-nb-api-watch.mjs`

**技术栈**：Node 原生 ESM，零 npm 依赖；`fetch`（创量 API）+ CDP（`ws` 连本机 9249 Chrome，巨量腿）；JSONL 追加写台账。

**运行**：`node runner/cl-nb-api-watch.mjs`（常驻，缺省 10s/轮）/ `--once`（只跑一轮测试）。

**双源规则**：范围 = 各监测账户下项目名严格以 `NB` 前缀开头的项目；**任一源（创量 API ∪ 巨量）当日累计消耗 > 阈值即 DISABLE**（不看投放状态，幂等）。巨量腿故障/掉登录 → 自动降级 API 单源继续（不中断），`oc_err` 写台账、网页标「巨量降级」。

| 源 | 通道 | 取数方式 |
|---|---|---|
| 创量官方 API（主源） | `https://aigw.mobgi.com`，Bearer token + `clProductVer=0`（**只查标准版**） | `AccountReport/getReport` 解析账户（昵称精确命中唯一，≠1 停问禁猜）→ `Toutiao/Project/getList` 按当日消耗降序分页（页尾 ≤0 即停） |
| 巨量网页（第二通道） | CDP 9249（`.nbwatch2-ocean-profile`，无头） | NB 项目在旧版「单元」视图：UI 点「单元」拿新鲜 `_signature` URL（签名只绑 URL 不绑 body）→ 自定 limit=50 分页回放 `/ad/api/promotion/ads/list` 全量单元 → 按 project 聚合 |

**多账户（2026-11-03 起）**：账户列表逗号分隔可多账户；巨量腿**按账户一腿并行**，`aadvid` 与账户**显式配对**（`nb-accounts.json` 同条记录）；标签隔离硬闸（ocAttach 只认/只关自己 aadvid 的标签，防串户）；暂停按账户分组各发一次 updateStatus；每腿独立退避与限龄快照（`CL_NB_OC_STALE` 缺省 180s 内沿用上次成功快照）。**2026-11-06 八改**：巨量腿 code=0 ∧ rows=0 = 空数据态合法（不判故障不进退避）。

**暂停记忆（2026-11-03 作者令八改，取代白名单）**：项目拿到过 `pause_ok` 回执即入记忆（真源=台账，启动重建、跨轮跨重启跨天**永久不过期**），此后**永不再发任何 DISABLE** = 作者手动恢复投放后不会被追停。记忆键 `acc|project_id`（跨账户隔离）+ 裸 id 集合（收旧档单账户时代记录）。解除=作者发令过滤台账对应 `pause_ok` 行。只认真发成功记录（`pause_dry`/`pause_fail` 不入）。

**台账事件 schema**（`logs/cl-oc-nb-watch.jsonl`，每行一条 JSON，`ts` 为 UTC ISO）：

| event | 含义 | 关键字段 |
|---|---|---|
| `start` | 启动 | threshold / prefix / interval_s / dry / role / port / accounts[] / cfg_src |
| `config_reload` | 热加载账户配置 | threshold / accs / src |
| `watch` | 每轮监测 | round / total / hit / live / hit_oc / oc_legs[] / src |
| `pause_ok` | 真发暂停成功 | round / batch_id / acc / ids[] / names[{name,cost,src}] / via(mac-verify\|self) |
| `pause_fail` / `pause_dry` | 暂停失败 / 影子报文 | acc / err / ids |
| `pause_repair` | 核验未暂停返修重停 | ids / names |
| `verify` | 核验档结论（Mac 双源核验） | mode / hit / ok / fail / failNames[] / mem / oc_err |
| `round_error` / `ensure_port_failed` / `relaunch_login_failed` | 异常自愈事件 | err |

**凭据纪律**：token 缺失/失效 → 写 `round_error` 并 **exit 3**（不猜、不换路、不自动重登）；`product_ver≠0` 拒跑（禁自动切版）。账户配置缺 advid / 命中数≠1 / 数量不配对 → **exit 4 禁猜**。

**env 速查**：`CL_NB_THRESHOLD=8`（阈值）/ `CL_NB_INTERVAL=10`（秒）/ `CL_NB_DRY=1`（影子）/ `CL_NB_ROLE=watch|verify` / `CL_NB_PREFIX=NB` / `CL_NB_OC=0`（关巨量腿）/ `CL_NB_OC_EVERY=6`（巨量腿每 N 轮）/ `CL_NB_OC_RETRY=3` / `CL_NB_OC_STALE=180` / `CL_NB_OC_PORT=9249` / `CL_NB_MAX_PAGES=10` / `CL_NB_SWEEP=60`（兜底重发周期，只覆盖暂停失败待重试）/ `CL_NB_LEDGER` / `CL_NB_ACC_NAME`+`CL_NB_OC_ADVID`（env 覆盖档，按位置配对）。

---

## 5. 后端 `admin.mjs`（NB 段）

**技术栈**：Node ≥22 原生 `node:http` / `fs` / `child_process.execFile`（ssh/scp 合并对端），**零 npm 依赖**，ESM。**运行**：`node runner/admin.mjs [端口]`（D 机缺省 **19224**、机器1 **19225**），只绑 `127.0.0.1`。

**NB 相关端点（前端 NB 页只用这两个 + 静态）**：

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/nb/status` | GET | **台账读取（只读，便宜，10s/轮询）**：本机 `logs/cl-oc-nb-watch.jsonl` 尾 5 万行解析 + 对端合并去重 → KPI 聚合。返回 `alive`（90s 内有 watch=跑手活着）/ `ageSec` / `threshold` / `prefix` / `accounts[{nick,advid}]`（跑手 start 事件优先，回落 `nb-accounts.json`，网页动态渲染不写死）/ `last`（最新 watch）/ `verify`（Mac 核验结论+在线性）/ `trend`（近 30 轮）/ `pauses`（近 100 条暂停，带 acc/src/via）/ `errors`（近 10 条）/ `stats`（轮次、**pausedTotal=按项目 id 去重的真暂停项目数**）/ `peer`（合并状态） |
| `/api/nb/live` | GET | **现场明细查询（只读，60s/轮询 + 手动）**，两档：① 本机有创量 token → 官方 API 直查（`nbResolveAccs` 逐账户昵称精确命中 + `getList` 分页，行带 adv、串户硬闸、分账户 `accTotal`）；② 无 token（B 机）→ 读跑手每轮原子写的 `logs/nb-oc-live.json` **巨量快照档**，按 API 同形状返回（`src:'oc-snapshot'`，前端过滤/渲染零改动）。返回 `rows[{id,name,cost,adv,live,sft,sct,update}]`（只列有消耗的，≤500 行）+ `overCount/nearCount/nearLive/liveCount/overLive/accTotal/at` |

**双机台账合并**：`NB_PEER_SSH`（ssh `tail -c ≤16MB` 拉对端尾部窗口——原 cat 全量撞 maxBuffer 已修，窗口头半行由 parser 跳过）/ `NB_PEER_FILE`（读镜像）/ `NB_PEER_PUSH`（30s scp 推送）；10s 缓存异步刷新，期间用旧数据，失败静默不打断。同记录按 `ts|event|batch_id|ids` 去重（镜像回环防护）。

**静态服务**：`serveStatic` 只出 `runner/admin/` 目录内文件（路径穿越防护），兼容 `/panel/*` 并入老页。

---

## 6. 前端 `nbwatch.html`

**技术栈：纯原生 JS + 单文件 HTML，零框架、零构建、零 npm**（与 jz1/l4 页同系，但风格走管理端「装帧工坊」）。

| 层 | 技术 |
|---|---|
| 结构 | 单文件 HTML（内联 `<style>`+`<script>`，473 行），中文注释 |
| 外壳 | `shell.js`：导航（PAGES 10 页，nbwatch 高亮）+ `APP.api`（原生 XHR，31min 超时）+ `APP.toast` + `APP.esc` + **`APP.setRefresh` 手动刷新注册**（顶栏 ⟳ = 台账+明细一起刷）+ 顶栏三机网关健康灯（`/api/health/all`，20s 轮询） |
| 样式 | `base.css` 装帧工坊变量体系：纸色 `--paper` 底 + 朱砂 `--cinnabar` / 金 `--gold` / 翠 `--jade` 状态色；衬线标题（Songti 栈）+ SF Mono 正文；SVG turbulence 纸纹噪点；`prefers-reduced-motion` 降级 |
| 布局 | 左右分栏 `grid: 320px 1fr`：左=状态栏目（固定）+轮次趋势 spark；右=实时明细（表体内滚、表头吸顶）+暂停历史+最近异常 |
| 交互 | `const $ = id => document.getElementById(id)`；fetch 经 `APP.api`；**双轮询**：`/api/nb/status` 10s（台账便宜）+ `/api/nb/live` 60s（现场查询），另有进页自动一次、手动「现场查询」按钮、顶栏 ⟳ |
| 状态 | 全局 `_st`（status 回包）/ `_live`（live 回包）/ `_acc`（当前看板账户，null=主看板）；无状态机库 |

**看板标签（2026-11-06 作者令「独立出不同账号的看板」）**：主看板（全账户合计）+ **每账户一个标签**（账户清单从 `_st.accounts` 动态渲染，加减账号零改网页）；选中项写 `#acc=<nick>` hash（刷新不丢）；账号看板的 KPI 按该账户过滤推算（项目总数取 `accTotal[nick]`、累计暂停按 `acc` 过滤 pause_ok 去重 id、核验未停列该账户 failNames），轮次趋势是全账户合计 → 只留主看板。

**渲染要点**：
- **状态栏目**：监测服务（alive/轮次/时间）· 项目总数 · NB 超阈值（>8 元）+临界在投 · 当前在投（>0=红「告警·应为 0」）· 巨量通道（双腿在线/降级+分腿 hit）· 累计暂停 · 核验（双源，通过/核验 + 未暂停项列表）。
- **实时明细**：显示范围 = **超阈值全量（不论状态）+ 在投项目**（0<消耗≤阈值 且已停的不显示）；临界=金色行、超阈值且在投=红行；项目名 `shortName` 截到 `-P` 平台段前（title 挂全名）；从小到大排序；`truncated` 提示。
- **轮次趋势**：近 30 轮 HIT 柱状 spark（在投轮=warn 色），纯 CSS flex 柱。
- **暂停历史**：时间/机器（本机|对端 pill）/类型（已暂停|核验返修·重停|DRY）/账户/项目（触发消耗）/batch_id。
- **最近异常**：`round_error`/`pause_fail`/`ensure_port_failed`/`relaunch_login_failed` 近 10 条。
- 时间统一 `bj()` 北京时间显示（台账 ts 为 UTC ISO）。

---

## 7. 常驻窗口与守护

**`runner/nbwatch-headed.mjs`**（87 行，零依赖）：用**独立有头 Chrome**（profile `.nbwatch-headed`，`--window-size=1680,1000`，**无 CDP 调试口**）把 `http://127.0.0.1:<admin端口>/nbwatch.html` 常驻开在执行机桌面。
- 单次模式：幂等确保窗口在（按 `pgrep user-data-dir=<profile>` 认进程，不误伤别的 Chrome），3s 回验防秒退。
- `serve` 模式：60s 巡检守护，挂了才拉、不主动重启健康窗口；Linux 有头必须 `DISPLAY=:0`（WSLg），否则拒拉 exit 2；日志 `~/nbwatch-headed.log`。
- 边界：只负责「开窗口看页面」，不接 CDP、不碰受管端口 profile；admin.mjs 没起时窗口自然显示连不上，守护不反复杀 Chrome。

**`panel.mjs` 窗口管理接线**（总控页 `ctrl.html` ①区 nbwatch 行，两机同款，`POST /api/page` + `GET /api/pages`）：
- nbwatch **无调试口、纯按 profile 识别** Chrome 主进程（禁走端口——D 机 19224 IPv4 被 admin.mjs 占用致端口探活假 UP）。
- **连守护一起管**：`close` = **先停守护再关窗**（否则 60s 巡检把窗弹回=假失败；停不掉如实报红）；`open` = **先开窗确认再补守护**（防巡检与本次双拉同 profile 撞出多余标签页）。
- **nbwatch.html 地址两机不同禁写死**（M1 admin=19225 / D admin=19224）→ `nbwatchUrl()` 按 admin.mjs 进程端口+逐个探活 200 运行时解析，全挂回落 19224。
- `/api/pages` 回执带 `guard` 字段 → 灯文案「窗口开·守护在/·无守护」，5s 轮询。

---

## 8. 配置、凭据与数据文件

| 项 | 位置 | 说明 |
|---|---|---|
| 账户唯一真源 | `runner/nb-accounts.json` | `accounts:[{nick,advid,enabled}]` + `threshold`/`prefix`；**nick 与 advid 同条记录=显式配对**（杜绝顺序错位串户）；跑手与 admin.mjs **同读这一份**（加减账号只改一个文件）；跑手**热加载**（mtime 判变，免重启）。细则=`docs/NB-ACCOUNTS-SOP.md` |
| 创量 API Key | `~/.chuangliang_ad/token.json` | `access_token`+`product_ver`（必须=0 标准版）；cl-ad skill `login save-key` 落盘；**页面/API 不回显** |
| 事件台账 | `logs/cl-oc-nb-watch.jsonl` | 追加写；schema 向后兼容旧档 `cl-oc-nb-watch.mjs`（无 acc 字段的老记录靠裸 id 兼容） |
| 巨量明细快照 | `logs/nb-oc-live.json` | 跑手每轮原子写 `{at, rows[], accs[], accTotal}`；B 机无 token 档 `/api/nb/live` 数据源 |
| env 覆盖档 | `CL_NB_ACC_NAME`+`CL_NB_OC_ADVID` | 显式 env=临时覆盖（按位置配对，长度不符 exit 4）；优先级：env > 文件 > 内置双账户缺省 |

---

## 9. 技术栈清单（速查）

| 域 | 选型 |
|---|---|
| 前端 | 原生 HTML/CSS/JS 单文件（nbwatch.html + shell.js + base.css），无框架无构建 |
| 视觉 | 装帧工坊风：纸色底 + 朱砂/金/翠变量体系 + SVG 纸纹噪点 + 衬线/Mono 双字体（系统栈，无 webfont） |
| 图表 | 纯 CSS flex 柱状 spark（零图表库） |
| 后端 | Node ≥22 原生 `node:http`（零 npm 依赖），ESM |
| 数据生产 | Node ESM 跑手：`fetch`（创量官方 API）+ CDP/`ws`（巨量腿 9249）+ JSONL 追加写 |
| 浏览器 | Chrome + CDP；监测腿 9249（无头）；展示窗 `.nbwatch-headed`（有头、无 CDP 口） |
| 数据 | JSONL 事件台账 + JSON 原子快照 + JSON 配置单真源（热加载）；双机合并=ssh tail/scp 镜像 |
| 传输 | 同源 fetch JSON（前端↔admin）；admin↔创量 HTTPS Bearer |
| 部署 | 执行机常驻三件套：`cl-nb-api-watch.mjs`（监测）+ `admin.mjs`（API）+ `nbwatch-headed.mjs serve`（窗口守护）；三端同步（skill `three-device-sync`） |

---

## 10. 安全与纪律（网页端不绕过任何闸）

1. **NB 页全程只读**：`/api/nb/status`、`/api/nb/live` 均只读（getList/getReport/台账解析），**零写入**；真发暂停只在跑手侧且为常设授权（作者令「大于阈值即停」）。
2. **凭据不回显**：token 只在服务端内存/磁盘，页面与 API 响应均不含；token 缺失/失效 → 跑手 exit 3 停问，禁换路禁自动重登。
3. **禁猜红线**：账户昵称命中≠1、advid 缺失、账户数与 aadvid 数不配对 → exit 4 停问；网页账户清单动态渲染，禁写死。
4. **暂停记忆不可绕**：pause_ok 过的项目永不再二次暂停（作者手动恢复投放安全）；解除只走「过滤台账对应行」的作者明令路。
5. **失败不重试不换路**（铁规 1）：监测轮异常只写 `round_error` 台账 + 降级继续，绝不静默改道；巨量腿故障降级 API 单源并如实标注。
6. **跨机纪律**：对端不可达=降级只读本机、绝不阻断轮询；双机各写各的台账互推镜像（`logs/` 在禁同步清单，三端同步铁律不含台账——防串账）。
