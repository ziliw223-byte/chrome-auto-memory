# NB 入库两段式改版 · 全量入库 → 一起回查（设计与实施计划）

> 2026-11-09 作者令：「C侧和三个客户机的NB我想改成全量入库然后一起回查，制定计划吧」。
> 三项口径作者已裁决（同日问答）：①范围=C·NB＋整机包三台客户机（`nb-ingest` 通道现行范围）；②形态=**两段式批量**（先全量入库，再一次性批查回行ID）；③失败处置=**成功的照送、失败集中呈报**，不挡其余书。
> 优先级：`RULES.md` ＞ 本文。本文只覆盖 NB 通道（`/api/nb-ingest`），A/B 自有执行机的 NB（`cl-std-nb` 旧版库）**零改动**。

## 0. 现状与问题

- 现行 C·NB／客户机 NB = jz1「送L4」时**逐本** `POST /api/nb-ingest`（9368 单 tab 串行队列，panel `nbIngest`）→ `ocean-add.mjs` 每本各自「查重/复用或建行 → **逐本回查行ID**（新建档保存后等 60s 再 list 回查）」→ 回执逐本打包进 `l4-inbox`。
- 两段式其实早有先例（2026-09-29 作者裁决）：`ocean-add.mjs` 自带 `SKIP_CHECK=1` 档（保存+回详情断言即退出、回查延后），配套批量回查跑手 `ocean-verify.mjs`（API 段 `product/list` 服务端按名过滤、精确同名命中即出行 ID）——但 NB 通道没接这条链。
- 痛点：逐本回查每本多耗 60s+列表查询，串行批内累积显著；回查失败逐本散落、不成清单。

## 1. 范围与不变量

**范围**：`nb-ingest` 通道现行 gate = `acc=C` 或（`acc=A && customerMode()`），即 C·NB + 整机包三台客户机 NB。
**不变量（一条不动）**：9368 串行队列、单飞闸（同账号+书名在途不重复 spawn）、同书去重 `seenIng`、`confirmReal` 真写双闸、`OCEAN_REUSE_ANY=1` 全窗复用（复用档即时吐行ID）、`OCEAN_LIB_NAME` 库名硬校验、NB cfg 取 `machine.json assets`（客户机）/ `L4_CFG['C']`、L4 `CL_PRODUCT_ID` 直选、既有 r.ingest 已带行的行跳过两段直送。

## 2. 目标流程（两段式）

```
jz1「送L4/整仓送L4」（C·NB / 客户机 A·NB 行）
  │
  ├─ 第一段·全量入库（逐本，照旧串行队列/卡片）
  │    ocean-add.mjs 带 SKIP_CHECK=1
  │    ├─ 复用档（全窗同名行命中）→ 即时吐行ID（零变化）
  │    └─ 新建档 → 上传+保存+回详情断言即完，不再等 60s 逐本回查
  │         契约行 商品行ID=''（预期，非失败）→ 标记「待批查」
  │    本批全部书跑完（成败逐本记）才进第二段
  │
  ├─ 第二段·一起回查（整批一次）
  │    POST /api/nb-verify（书名清单=本批「行ID 未知」的书，去重）
  │    → spawn 批查跑手（ocean-verify.mjs NB 批查档）一次回查
  │    → 命中：吐 {书名, 商品行ID, 商品行名}，逐书回填 r.ingest
  │
  └─ 回填与送L4
       全部有行ID的行打包 l4-inbox 送 L4（CL_PRODUCT_ID 直选不变）
       入库失败 or 批查 miss → 集中呈报清单，不挡其余书
```

- **批查只查「行ID 未知」的书**（新建档）；复用档已有行ID 不重复查（不做对账式全查，YAGNI）。
- 批查匹配口径与 NB 复用档对齐：**精确同名；同名 ≥2 行 → 取最新（onlineTime 同款时间字段）；时间字段全拿不到且 ≥2 行 → 该书进失败清单「同名多行待裁决」列候选，禁取禁猜**。
- 命中判据沿 `ocean-verify` API 段现行：精确同名 +（cat 空或含都市生活）+（status 空或含正常）；不符留 UI 翻页复核兜底（原段保留）。

## 3. 契约

1. **入库段**：`ocean-add` stdout 契约行**逐键不变**（`{书名,商品行ID,商品行名,复用}`）；`SKIP_CHECK=1` 新建档 `商品行ID:''`+`复用:false`，jz1 侧展示为「已建行·待批查」。
2. **批查段（新增）**：`ocean-verify.mjs` NB 批查档末尾吐**单行中文 JSON 汇总**：`{"在库":[{书名,商品行ID,商品行名}…],"缺失":[书名…]}`（大数 raw 保真字符串，同 `emitIngest` 口径）。
3. **批查 exit 语义改版**：契约行正常产出即 **exit 0（含部分缺失）**——缺失书进 `缺失` 清单由 panel 逐书裁决；仅连接/接口/库校验异常才非 0（此时整段失败、NB 行全不送、原文呈报，铁规 1）。原「任一缺失 exit 1」是网关 SKIP_CHECK 时代口径，本次废除（避免与「exit 非 0 禁重跑」红线打架）。
4. panel `/api/nb-verify` 回执沿 `nbIngest` 回执形状扩展：NDJSON 流式（`step`/`log`/`done`），`done` 条带契约汇总。

## 4. 改动清单

| 文件 | 改动点 |
|---|---|
| `runner/ocean-add.mjs` | ① 核对 `SKIP_CHECK` 两分支契约完整性：API 路 `:382/:400` 已吐 `emitIngest('')` ✓；**UI 回落路 `:515` 只 log 未 `emitIngest` → 补吐 `emitIngest('',false)`**（否则回落档下 panel 判失败）。② 其余零改动（复用档/DRY/排空退不动） |
| `runner/ocean-verify.mjs` | ① 新增 NB 批查档（argv 多书名照旧）：按书逐个走 API 段 `product/list`（现行 `apiListExpr`），结果汇总吐 §3.2 契约行；② 同名 ≥2 取最新（onlineTime）、拿不到时间且 ≥2 → 进「缺失」并 stderr 列候选；③ exit 语义按 §3.3 改版；④ 库硬校验放宽：`OCEAN_LIB` env 显式给定即放行（C/客户机 NB 库非 `libIdOf()` 体系，防误判串档拒查——沿 nbIngest 注入 `OCEAN_EBPID/OCEAN_LIB`）；⑤ UI 翻页复核段保留为兜底，兜底命中的行 ID 从行文本 15+ 位数字提取（现行 `matchRows` 口径），提取不到 → 该书进缺失（宁缺勿猜） |
| `runner/panel/panel.mjs` | ① `nbIngest` env 加 `SKIP_CHECK:'1'`（NB 通道恒带）；② 新端点 `POST /api/nb-verify`：gate 复制 nbIngest（C/客户机、`L1_PROBE_ALLOW=1`；**只读回查无需 confirmReal**）；cfg/port 取值与 nbIngest 同源；spawn 批查跑手、NDJSON 流式回执；③ 书单去重（沿 `seenIng` 口径） |
| `runner/panel/jz1.html` | `sendToL4Inner` 两段化：第一段循环照旧（卡片步骤「回查落库」在 SKIP_CHECK 档显示为「回查延后」）；全部出结果后，把「待批查」书名清单一次 POST `/api/nb-verify`（批查进度卡：逐书打勾/缺失）；命中回填 `r.ingest={productId,productName,reused:false}`；随后照旧打包 `l4-inbox` 送 L4；`#msg` 汇总语带两段统计（入库 N 本·复用 M 本·批查命中 K 本·失败清单） |
| `docs/C账号-NB通道-设计.md` | 增补「两段式批查（2026-11-09 改版）」一节指向本文（避免双真源，细节以本文为准） |

**零改动**：`cl-run4.mjs`/`l4.html`（r.ingest 形状不变、`CL_PRODUCT_ID` 直选不变）；A/B 自有 NB（`cl-std-nb`）；`machine.json`/`account.json` 资产字段。

## 5. 失败处置

| 情形 | 处置 |
|---|---|
| 单本入库失败（exit 非 0/超时/已运行） | 进失败清单，其余照跑照送（现行口径不变） |
| 新建档批查 miss | 进失败清单「入库已提交、批查未见行（附候选/原因）」，**不自动重试**（批查跑手内置的 3 轮×10s 索引滞后重试保留，属跑手内建口径不算改参重试）；行留在库中，后续由作者裁决补查 |
| 同名多行拿不到时间 | 进失败清单「同名多行待裁决」+ 候选行 ID 全列 |
| 批查跑手整段非 0（连接/接口/库校验异常） | NB 行全不送 L4，原文（退出码+末段输出）呈报，禁重跑禁换路（铁规 1） |
| DRY 档 | 入库 dry 不建行 → 新建书批查 miss=预期非失败；复用档照常出行 ID |

## 6. 验收步骤（测试必走跑手文件本体）

1. `node --check`：ocean-add / ocean-verify / panel.mjs 全绿。
2. **DRY 零写入两段全走**：C·NB dz/zh 各一本（`confirmReal` 不勾走 dry）→ 第一段卡片、第二段批查卡、契约汇总正常；新建书 miss=预期。
3. **复用档实测**：拿 2026-11-09 已入库的书（如 dz《十二年梦语，一朝听明》）重送 → 全窗复用即时出行 ID、不进批查清单。
4. **首本真跑**：dz C·NB 一本新书真写（作者勾确认）→ 新建行 SKIP_CHECK 出口 → 批查拿行 ID → L4 建策略 → **人工抽查创量后台：商品行=入库书行**。
5. **客户机一台灰度**：一台客户机跑一本客户 NB，核对入到客户自己的 nbLib（`machine.json` assets），不串 C 库。

## 7. 待确认项

1. **三台客户机的更新通道**：逐文件 scp 推 runner 三件套，还是随整机包重发？（四端同步集只含 Mac/机器1/电脑D/机器C，客户机不在内）
2. 失败清单是否落 txt 文件（jz1 已有「失败清单 txt 框」可复用样式），还是仅 `#msg` 汇总？——默认复用失败清单 txt 框。

## 8. 收尾纪律

改完按 skill `three-device-sync` 四端同步（`runner/*.mjs` 各机 `node --check`）；`panel.mjs` 属服务进程，执行机重启 panel 服务后生效；客户机按 §7.1 通道分发后逐台 `node --check` 验证。
