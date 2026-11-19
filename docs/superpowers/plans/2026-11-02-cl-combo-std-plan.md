# A 侧常规 L4 排列组合 · 实现计划

- 日期：2026-11-02
- 依据设计：`docs/superpowers/specs/2026-11-02-cl-combo-std-design.md`（spec 评审 2 轮 Approved）
- 总原则：**每个任务先给验收命令，验收不过不进下一步**；全部测试走跑手文件本体（禁手搓 CDP 假跑）；**改动圈死 `ACCOUNT=A && VARIANT=常规 && TIER=1`**，B/C/NB/标准版逐字节零扰动。

## 执行状态（2026-11-02 当日实跑，验收证据在案）

| 任务 | 状态 | 证据 |
|---|---|---|
| **T0 修订** | ✅ **作者确认「按修订走」** | L4 小程序改 `l1Miniapp()` 直读 `l1-params.json`；**未改 7 跑手、未改 gateway、未重启网关** |
| T1a 模板 mode | ✅ | `strategyDetail 42370` → `"microGamePathMode":"by_account"` |
| T1b 商品表 | ✅ | `runner/assets/manju-lib-a.tsv` 117 行 / id 去重 117 / 空值 0；probe12 拉 lib1 全 119 行零重名 |
| T1c 新小程序 iid | ⛔ **阻塞（等作者换号）** | `豌豆阅读`/`跃雾小说`/`翰墨书城` 在一类 A 资产 **0 行**（接口通：关键字`书`返 100 行）→ 禁编造 iid |
| T2 account 改真源 | ✅ | `CL_TPL[1].A.常规`=`抖大-常规-董-50`、橙子/NB=空、`DOUYIN9` 9 号首尾正确 |
| T3 combo.mjs | ✅ | `--selftest` 19/19；`--show` → next=(1,2)、已分配 0、剩余 1052 |
| T4 池接线 | ✅ | `CL_NO_SAVE=1` 真实入口预演：`[combo] …(商品1,抖2) 初始故事栈…DRY不落盘` → exit0 → `→ used（exit 0）`；台账文件未生成；四要素日志齐 |
| T5 cl-run4 | ✅ | 知乎 `[小程序来源] l1-params.json 真源: 栀清短篇` → `改写 翰墨书城→栀清短篇 iid=1870762893163528`；点众同走真源 |
| T6 首本真跑 | ⏸ **作者裁决「等换号完再跑」** | 待 T1c 解除后执行 |
| T7 边界回归 | ✅（可执行项） | NB 链 0 条 combo 行／B 档 0 条 combo 行／`CL_NO_SAVE` 台账不写／同书幂等由 selftest 断言 |
| T8 收口 | ⏸ **三端同步冻结中（2026-11-02）** | 改动仅落 Mac 真源 + 为验收定向 scp D 机（作者明示允许）；md5 核对延至解冻 |

**当日踩到并已修的 3 个实现 bug**：① `combo.mjs` 被 import 时底部 CLI 块误执行 → `exit(2)` 杀池（加 `isMain` 闸）；② 池内引用后置声明的 `POOL_STAMP` → TDZ（改用 `GW_BATCH_ID`）；③ 组合键 NUL 转义层数不一致 → markUsed 永不命中（统一 `String.fromCharCode(0)`）。

**待办（解冻/换号后）**：T6 真跑四要素回读 → 台账 `used`+`next` 推进 → 三端 md5 归零 → 两台 `node --check`。

---

## T0 ⚠️ 需作者点头：spec §6 数据流修订（省掉网关重启）

**发现**：`runner/l1-params.json`（**2026-11-02 17:44 落盘**）就是「L1 三参数真源：小程序/回传/充值」，`meta.l1miniappNote` 明写「值仅供矩阵总览与 **L4 对照**」；7 个 L1 跑手（dz/qm/gaia/zh/fq-create1/sw/jz）**已全部 import** `runner/l1-params.mjs` 的 `l1Miniapp()`。

| | 原 spec §6 | 修订后（推荐） |
|---|---|---|
| 小程序来源 | 7 个 L1 跑手 stdout 加 `小程序` 键 → `parseL1Output` → `stage4-input` → 池 env | **`cl-run4` 直读 `l1Miniapp(PLATFORM, acc(), 'std')`**（与 L1 同一份真源文件） |
| 改动文件 | 7 跑手 + `gateway.mjs` | **0 个**（`cl-run4` 内 1 处取值顺序） |
| 网关 | **必须重启**（过在途批硬闸 `gw-restart-guard.sh`） | **不动网关、不重启** |
| 优先级 | L1 契约 > 表回落 | `CL_MINIAPP`(env) > `l1Miniapp` 真源 > `MINIAPP_MAP` 硬编码（与 `l1-params.json` 自己的 `readOrder` 一致） |

**采纳本修订 = 下方 T5 含「小程序直读」，T8 不需要网关重启；不采纳 = 照原 spec 加 T5b（7 跑手+网关）+ T8b（硬闸重启）。默认按修订走。**

---

## T1 只读探针取数（三件，全部零写入）

**1a. 证模板 42370 是 `by_account`**（spec §10 首条；否则两值分支会清标量走 `autoProductMap`、method=auto 硬 stop）
```bash
ssh -i ~/.ssh/wsl_runner_ed25519 zilong@100.100.254.125 \
 'cd ~/chrome-auto-memory && CL_API_PORT=9225 ~/.local/node25/bin/node runner/tmp/cl-api.mjs POST /Toutiao/OcBatch/strategyDetail "{\"id\":42370}"' \
 | grep -o '"microGamePathMode":"[a-z_]*"'
```
**验收**：输出 `"microGamePathMode":"by_account"`。若为 `by_product` → **停问作者**，不进 T4/T5（走原 spec 的 by_product 分支需另行设计）。

**1b. 漫剧库 lib1 全行 `product_id` → 生成真源表**
- 新建 `runner/tmp/ocean-manju-probe12.mjs`（派生自 probe11，**加分页循环**：`pageSize:100` 翻到末页；默认 `libId=1966373005821734` 抖小-汪自立-漫剧库）
```bash
ssh … 'cd ~/chrome-auto-memory && ~/.local/node25/bin/node runner/tmp/ocean-manju-probe12.mjs 9286 1867790684473355 1966373005821734' > runner/tmp/manju-lib1-rows.txt
```
- join 规则：**以 `runner/tmp/manju-batch-list-20261102.tsv`（117 行清单）为准按书名精确匹配** probe 行的 `name` → 取 `productID`；生成 `runner/assets/manju-lib-a.tsv`：
  `序号<TAB>书名<TAB>product_id`，**序号 = 清单行序（1..117）**
**验收**
```bash
wc -l runner/assets/manju-lib-a.tsv          # = 117
awk -F'\t' '{print $3}' runner/assets/manju-lib-a.tsv | sort -u | wc -l   # = 117（无重复 id；原稿误写 wc -c 已更正）
awk -F'\t' '$3=="" || $2==""' runner/assets/manju-lib-a.tsv | wc -l       # = 0（无空值）
```
清单书名在库中缺失（<117 命中）→ **停问作者**，禁按顺序错位补齐。

**1c. 新小程序 `instance_id` 回填**（spec §10；`account.mjs` 2026-11-02 ⛔ 注记：七猫→**豌豆阅读**、番茄→**跃雾小说** 表内无值）
```bash
# 零写入探针 cl-miniapp-probe 拉取两名字的 instance_id → 回填三处：
#   account.MINIAPP_IID / account.CL_MINIAPP_NB / account.WXAPP_GH(_B)
```
**验收**：`node -e "import('./runner/account.mjs').then(m=>console.log(m.MINIAPP_IID[1].A['豌豆阅读'], m.MINIAPP_IID[1].A['跃雾小说']))"` 两值非空且非 `undefined`。

> 注：`l1-params.json` 里 点众 A=`灵月书馆`、七猫 A=`豌豆阅读`、番茄 A=`跃雾小说` —— **以该文件为准**，T5 直读后自然生效；T1c 的回填只服务「真源取不到时的表兜底」与 NB 面。

---

## T2 `account.mjs`：模板改名 + 9 号池

**改动**
- `CL_TPL[1].A`：`常规` → **`抖小-常规-董-50`**；`橙子`/`NB` → `''`（三件套已删，留旧值=误导；`''` → `clTplOf` 返空 → 跑手既有 exit 4 停问）
- 新增导出 `DOUYIN9 = ['爱逗阅文','初始故事栈','京梦推文','一初故事馆','指梦短篇','巨蛋阅读','明月动漫','一百分漫剧','霓虹动漫']`（顺序照 `runner/tmp/cl-douyin-backfill.mjs:19` 既有同序）
- 注释写明作者令出处（2026-11-02）与「模板占 (1,1)、跑手从 (1,2) 起」

**验收**
```bash
node --check runner/account.mjs
node -e "import('./runner/account.mjs').then(m=>{const t=m.CL_TPL[1].A;console.log(t.常规, t.橙子==='', t.NB===''); console.log(m.DOUYIN9.length===9, m.DOUYIN9[0]==='爱逗阅文', m.DOUYIN9[8]==='霓虹动漫')})"
# 期望: 抖小-常规-董-50 true true / true true true
```

---

## T3 新建 `runner/combo.mjs`（分配/推进/台账/自检）

**实现**
- 导出纯函数 `advance(next, M)`（d 快轴；`d>M → d=1,p+1`）、`seedNext()`（固定 `{p:1,d:2}`）、`capacityCheck(p, N)`（`p>N → 用尽`）
- 导出 `assign(book, batchId)` / `markUsed(book)` / `load()` / `save()`：
  - 台账 `runner/cl-combo-manju-a.json`（**执行机 D**），schema 见 spec §5.1
  - **原子写**：`*.tmp-<pid>` + `rename` + 锁文件（照抄 `cl-run4.mjs:245-300` 的 `cl-strategy-ledger` 范式）
  - 同书已有记录 → 原样返回（幂等，不推进）
  - `CL_NO_SAVE=1` → **只算不落盘**（不推进 `next`、不写 `books`）
  - 商品取自 `runner/assets/manju-lib-a.tsv` 第 p 行（读表一次缓存）；抖音号取 `DOUYIN9[d-1]`
- 商品表/清单行数 **不硬编码 117**，以表行数为准（表=117 就是 117）
- CLI：`node runner/combo.mjs --selftest`（零写入零网络）、`--show`（打印 next + 已分配数 + 剩余容量）

**验收**
```bash
node --check runner/combo.mjs
node runner/combo.mjs --selftest     # 断言：seed=(1,2)；(1,9)→(2,1)；同书幂等；用尽停问；pending 不回退
node runner/combo.mjs --show         # 期望台账不存在时：next=(1,2)、已分配 0、剩余 1052
```

---

## T4 `cl-stage4-pool.mjs`：接组合（唯一写者）

**改动**
- **分配点**：`units` 构建处（`cl-stage4-pool.mjs:75-87`）——对 `ACC==='A' && TIER===1 && 变体为常规` 的单元按 **bookName** 调 `assign()`（一书一次，不按变体重复取号）
- **env 透传**：`runBook` 的 `CHILD_ENV`（`:320-345`）加 `CL_COMBO="<p>,<d>"`、`CL_PRODUCT_ID=<product_id>`、`CL_DOUYIN=<抖音号>`（与既有 `CL_LIB_ID/CL_BOOK_FULL/CL_VARIANT` 并列）
- **终态回写**：重试轮结束、`results` 定型后（`:572-582`）逐本 `markUsed`：
  - `code 0` / `code 7` → `used`
  - `code 124` / 其它非 0 / 未跑 → 保持 `pending`（**不回退 `next`**）
- **dry**：`CL_NO_SAVE=1` 时 `assign()` 只算不落盘（spec §5.2）
- 台账文件名写进三端同步 **禁同步清单**注释（与 `cl-strategy-ledger.json` 同列）
- **未传 `CL_COMBO` 或非 A/非常规 → 完全不碰 combo 模块**（零扰动）

**验收**
```bash
node --check runner/cl-stage4-pool.mjs
# 零写入预演（D 机，A 口 9225）：
CL_NO_SAVE=1 … 单本预演（走 cl-stage4-pool 真实入口）
# 断言：① 日志出现 [combo] 商品=<id>/<书名> 抖音号=<号> 组合=(p,d)
#        ② 预演后台账文件未生成/未变化（mtime 不变）
```

---

## T5 `cl-run4.mjs`：组合模式四要素 + 小程序直读

**改动**
1. **组合模式开关**：`const COMBO = process.env.CL_COMBO || ''`；存在才走新分支，缺省行为逐字节不变
2. **商品**：`COMBO` 存在 → 直接用 `CL_PRODUCT_ID`（既有直选分支 `:688-716`），跳过按名匹配；未命中报错文案改「组合表第 p 行未命中（product_id=…）」
3. **抖音号**：`CL_DOUYIN` 单号（既有 `:172` 分支），`dySel.length===1` 即过；**该号不在返回内 → 停问**（不再要求 9 号全在）
4. **小程序直读（T0 修订）**：`miniWant` 取值顺序改为
   `CL_MINIAPP`(显式) > `VARIANT==='NB'`(既有) > **`l1Miniapp(PLATFORM, acc(), 'std')`** > `MINIAPP_MAP[PLATFORM]`(硬编码兜底)
   （`l1-params.mjs` 文件缺失/冻结 → 返 null → 自动落回硬编码 = 零变化）
5. **写入面**：`COMBO` 存在时**只写** `platformId/selectedProducts`、`selectedAwemes`、`selectedMicroApp`、`microLink.autoPath/autoParams`；账户/出价/定向/落地页/标题/卖点一律模板原样
6. 日志四要素齐打：`商品 / 抖音号 / 小程序 / 启动路径+页面参数`

**验收**
```bash
node --check runner/cl-run4.mjs
CL_NO_SAVE=1 …（真实入口预演，单本）
# 断言日志四要素 = 期望组合；预演后 strategyList 条数不变、台账未推进
```

---

## T6 首本真跑 + 回读核对

**执行**（走跑手文件本体，非手搓）
1. 单本真跑 A 侧常规（D 机，`cl-stage4-pool` 真实入口）
2. 回读核对：
```bash
# strategyDetail 回读 → 断言四项：
# ① selectedProducts[0].product_id == manju-lib-a.tsv 第 p 行
# ② selectedAwemes[0].aweme_name   == DOUYIN9[d-1]
# ③ selectedMicroApp.name          == l1-params.json A侧该平台值
# ④ microLink.autoPath/autoParams  == L1 链接按首 ? 拆两段
```
3. 台账核对：该书 `state=used`、`next` 已推进一格、`books` 恰 1 条

**验收**：四项逐字节相等；台账 `next` 从 `(1,2)` → `(1,3)`。

---

## T7 边界回归（防串档）

| 场景 | 期望 |
|---|---|
| `ACCOUNT=B` 跑常规 | 不读 combo、不读 `DOUYIN9`、模板仍 `苍婕蓉` 三件套名（行为与改动前逐字节一致） |
| `VARIANT=NB`（A） | 走 `cl-std-nb`，**不碰 combo**（`CL_TPL` NB 改 `''` 不影响，因 NB 走 `CL_STD_NB`） |
| 无 `CL_VARIANT` 手跑 | 既有平台前缀路不变（`STRATEGY=''` → `pickTpl` 前缀兜底） |
| `CL_NO_SAVE=1` | 台账零写入（T4 已断言） |
| 同书重跑 | 拿回原组合（幂等），`next` 不动 |

**验收**：上述 5 行各跑一次只读/零写入档，逐条贴输出。

---

## T8 收口

1. `node --check` 全部改动文件（Mac 真源）
2. **三端同步**：scp 电脑D + 机器1 → 三端 md5 一致 → 两台 `node --check` 过
   - **禁同步清单**：`runner/cl-combo-manju-a.json`、`runner/cl-strategy-ledger.json`、`runner/tmp/stage4-*.json`（台账类各机各自持有）
3. 网关：**T0 修订采纳 → 无需重启**；不采纳 → `bash runner/gw-restart-guard.sh`（在途批硬闸）
4. 收尾复述：改了哪些文件、验收输出、台账状态、剩余容量

---

## 不改清单（显式）

`gateway.mjs`（T0 采纳时）、7 个 L1 跑手 stdout、`cl-std-nb.mjs`、NB/标准版全链、策略命名与 12h 防重窗、`ocean-add.mjs`（L2 已落码）、B/C 档任何表值。

## 风险

| 风险 | 缓解 |
|---|---|
| 1a 探出 `by_product` | **停问作者**，不硬套 by_account 分支（T1 首条即闸） |
| 清单书名在库中缺失/重名 | T1b 验收卡死（117 全命中+id 唯一），缺行停问禁错位补 |
| `l1-params.json` 被工作台面板改写 | 读序 `env > 文件 > 硬编码` 已是既有口径；改后需三端同步（该文件自身 meta 已注明） |
| 台账在 D 机、别机补跑读不到 | A 侧常规本就在 D 机执行；跨机补跑 = 停问，禁双写 |
| 点众 `l1miniapp=false`（L1 不消费该字段） | 值仍供 L4 对照（meta 明示）；若作者认为点众 L4 应另取，停问 |
