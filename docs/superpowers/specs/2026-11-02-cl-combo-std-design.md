# 设计：A 侧常规 L4 「商品×抖音号」排列组合写策略（智擎 cl-run4）

- 日期：2026-11-02
- 状态：**作者已确认**（方案 A：池内分配 + 台账）
- 适用面：**A 账号 · 一类档 · 关键词「常规」 · 智擎路 `cl-run4`**
- 关联变更（同日已落码，不在本设计内）：L2 大改——AB 常规不再入库、批末不回查、L4 商品库改漫剧库（`account.mjs:191-198`、`gateway.mjs:1562`）

## 1. 背景与现状

| 项 | 现状（2026-11-02 实测/落码） |
|---|---|
| A 侧智擎模板 | 实盘**只剩 1 条** `抖小-常规-董-50`（strategyId 42370，2026-11-02 11:08 建）；老三件套 38776/38777/38778 已被作者删除（`strategyDetail` 回「策略组不存在」）→ `account.CL_TPL[1].A` 三个值全部失效 |
| 商品库 | A 侧常规已改 `抖小-汪自立-漫剧库` `1966373005821734`（`LIB_MANJU_A`，已落码透传 `CL_LIB_ID`）；库内 119 行 = 作者 117 本清单 + 测试本《替竹马生孩子》+ 样本行 |
| 商品取法 | `cl-run4` 按**书名**精确命中本书自己的行，无行则报「先跑第二阶段入库」 |
| 抖音号 | `DOUYIN_BY_MODE` 常规/nobid **恒只取抖1 爱逗阅文**（2026-10-24 口径） |
| 小程序 | `cl-run4` 按 `MINIAPP_MAP[平台]` 取，与 L1 无关联 |
| L1→L4 | 契约只带 `命名码/推广ID/推广链接/首个付费章/标号`，**不含小程序** |

## 2. 需求（作者 2026-11-02 口径）

1. **商品只是挂名**：广告身份靠**第一阶段（L1）链接参数**识别，不再依赖商品与本书同本（商品与本书不同本是**设计意图**，不是缺陷）。
2. **排列组合**：每来一本书写一条常规策略，消费一个 (商品, 抖音号) 组合；**组合用过即废、绝不复用**。
   - 轴序：**抖音号为快轴**——(商品1,抖1)…(商品1,抖9) → (商品2,抖1)…
   - 模板 `抖小-常规-董-50` 自身已占 **(商品1,抖1)** → **跑手从 (商品1,抖2) 起**
   - 商品轴顺序 = **作者 117 本清单行序**（`runner/tmp/manju-batch-list-20261102.tsv`），**清单外的行（测试本/样本行）不参与轮转**
   - 抖音号轴 = **老 9 号池固定顺序**（M=9）：爱逗阅文 / 初始故事栈 / 京梦推文 / 一初故事馆 / 指梦短篇 / 巨蛋阅读 / 明月动漫 / 一百分漫剧 / 霓虹动漫
3. **L1 链接直传**：小程序链接配置的「启动路径 + 页面参数」两个参数 = L1 链接按**首个 `?`** 拆两段。
4. **L1 小程序正在更换**：L4 只传 3 个参数——**选择小程序、启动路径、页面参数**（小程序值由 L1 契约带过来）。
5. **L4 写入面收敛**：商品（挂名，按组合）+ 抖音号（按组合）+ 上述 3 参数；**其余模板字段一律不动**。

## 3. 范围 / 非范围

**范围内**：A × 一类 × 常规 × 智擎路的组合分配、商品/抖音号/小程序取值与写入、L1 契约加小程序字段、配套真源表。

**非范围（YAGNI，明确不做）**：
- 组合可视化面板、自动补号、组合复用/循环
- B / C 档的排列组合
- NB 链（A/B 走标准版 `cl-std-nb`，NB 第四阶段仍用旧版库 `LIB_NB_*`，零改动）
- 策略命名、12h 同名防重窗、`exit 9` 语义
- L1/L2 链路其余部分（L2 不入库已落码）

**改动必须圈死**：`ACCOUNT==='A' && VARIANT==='常规' && TIER===1`，其余分支逐字节零扰动。

## 4. 数据真源（3 处）

| 真源 | 值 | 说明 |
|---|---|---|
| `account.CL_TPL[1].A.常规` | `抖小-常规-董-50` | 旧三件套值清空；未命中 → `cl-run4` 既有 exit 4 停问（禁猜） |
| `runner/assets/manju-lib-a.tsv`（新） | `序号\t书名\tproduct_id` × 117 行 | **按清单行序**；需先跑一次**只读探针**把库行 `product_id` 拉回按书名 join（现有清单 TSV 只有 专辑ID+书名）。表为只读真源，跑手禁写 |
| `account.mjs` 9 号池顺序（新常量） | `DOUYIN9 = ['爱逗阅文','初始故事栈','京梦推文','一初故事馆','指梦短篇','巨蛋阅读','明月动漫','一百分漫剧','霓虹动漫']` | 顺序照 `runner/tmp/cl-douyin-backfill.mjs` `DOUYIN9`（既有同序先例） |

## 5. 组合模块 `runner/combo.mjs`（新）

**唯一写者 = `cl-stage4-pool`（单进程串行分配）**，`cl-run4` 只读 env。

### 5.1 台账
- 路径：`runner/cl-combo-manju-a.json`，**落在执行机**（A 侧跑在电脑 D）
- **列入三端同步的「禁同步清单」**（与 `cl-strategy-ledger.json`、`cl-stage4*.json` 同列）——收尾 checklist 不得把它当受管文件互推，避免双端各写一份串账
- 写法：照抄 `cl-run4` 台账范式 —— `*.tmp-<pid>` 写入 + `rename` 原子替换 + 锁文件
- schema：
```json
{
  "version": 1,
  "seed": { "p": 1, "d": 2 },
  "next": { "p": 3, "d": 5 },
  "books": {
    "《书名》": { "p": 2, "d": 7, "state": "pending|used", "batchId": "…", "at": "ISO" }
  }
}
```

### 5.2 接口
- `assign(book, batchId)` → `{p, d, product_id, douyin}`
  - 该书已有记录 → **原样返回**（同书幂等，不推进 `next`）
  - 否则取 `next` → 落 `pending` → **推进 `next`**（抖音号快轴；d 越界则 d=1、p+1）
  - `p > 117` → **显式停问**（exit 4 语义，不循环不复用）
- `markUsed(book)` → state 改 `used`（**只有池在子进程 exit 0 或 exit 7 后调用**）
- **dry 语义**：`CL_NO_SAVE=1` 零写入预演时，`assign()` **只算不落盘**（不推进 `next`、不写 `books`），输出期望组合供日志核对——「预演不写台账」这条约束收进接口定义，不靠调用方自觉
- 纯函数部分（轴序推进 / 幂等 / 用尽判定）单独导出便于自检

### 5.3 消耗语义（作者确认）
| 情形 | 处置 |
|---|---|
| exit 0（回查命中） | `used` |
| **exit 7**（已保存、仅回查未过，禁重试） | **`used`**（策略已落库） |
| exit 9 同名 / exit 4 模板未命中 / 网络错 / 其它非 0 | **`pending` 保留给该书**，下一本拿新组合；该书重跑拿回原组合 |
| **exit 124**（单本硬超时强杀，池口径「策略可能已保存、视同 exit 7 禁重试」） | **`pending`**（显式裁决）：自动重试照旧豁免禁跑；日后人工补跑因 `assign()` 同书幂等仍拿回**原组合**——即使那次实已落库，复用方也是同一本书，**不产生跨书撞组合** |
| 抖音号风险（`queryAwemeRisk` 命中） | 停问，**不标 used**——记录留 `pending` 归该书、`next` 不回退（与「池中途死」同口径） |
| 小程序名资产查不到/不唯一 | exit 2 停问，**不标 used**——同上，记录留 `pending` 归该书、`next` 不回退 |
| 池中途死（orphan） | `pending` 留在台账；补跑该书拿回原组合，`next` 不回退 |
| 组合用尽 | exit 4 显式停问 |

容量：117 × 9 = **1053**；模板已占 1 → 跑手可用 **1052**。

## 6. 数据流与字段契约（L1 → L4 三参数）

```
L1 跑手 stdout 新增「小程序」键（A 侧有效 7 个：dz-run1 / qm-run1 / gaia-run1 / zh-api / fq-create1 / sw-api / jz-api）
  ⚠ 番茄必须改 `fq-create1.mjs`——`fq-api.mjs` 是旧采集档，网关 `isLegacyFqCollect` 对其全跳、契约到不了 L4（spec 评审实证）
  ⚠ yy-api（宜阅）2026-11-02 作者令已放弃，不列入（如后续恢复再补）
  → gateway.parseL1Output 收 t.miniapp（缺失不阻断，记 warn，L4 侧走既有表回落）
  → stage4-input 逐本带 miniapp（与既有 namingCode/promoteUrl/tag/bookName/variants/libId/libName 并列）
  → cl-stage4-pool：
        combo.assign(book) → env { CL_PRODUCT_ID, CL_DOUYIN, CL_MINIAPP, CL_COMBO="p,d" }
        子进程 exit 0/7 → combo.markUsed(book)
  → cl-run4：
        商品  = CL_PRODUCT_ID 精确取行（既有分支，禁按名猜）
        抖音号= CL_DOUYIN 单号（既有分支）
        小程序= ebpWechatApp(名字)：权威表按名 → 未命中走自动判据（唯一才用）→ 否则 exit 2 停问
        启动路径/页面参数 = promoteUrl 按首个 ? 拆两段（既有 by_account 分支）
```

**L1「小程序」键名定为 `小程序`**（作者确认）。取值 = 该 L1 链接所属小程序名；跑手内部已有绑定关系的直接吐，**无绑定关系则停问禁猜**。网关侧「缺失不阻断、回落 `MINIAPP_MAP`」只是**过渡兜底**（换号期可能与 L1 实际小程序冲突），两层是分层兜底、不是二选一。

## 7. `cl-run4` 改动点（最小面）

1. 商品分支：`CL_PRODUCT_ID` 给定时跳过「按书名匹配 / 无书→报入库」；报错文案改为「组合表第 p 行未命中」。
2. 抖音号：单号时 `dySel.length === 1` 即过（`CL_DOUYIN` 已支持逗号列表）；**目标号不在返回内 → 停问**，不再要求 9 号全在。
3. 组合模式下**只写**：`platformId`/`selectedProducts`（商品）、`selectedAwemes`（抖音号）、`selectedMicroApp`（小程序）、`microLink.autoPath/autoParams`（两值）；**账户、出价、定向、落地页、标题、卖点、创意组等一律模板原样**。
4. 组合模式开关：env `CL_COMBO` 存在即生效（池传），未传 = 既有行为逐字节不变。
5. 不改 `cl-strategy-ledger` 落账与 `exit 9`/12h 防重窗。

## 8. 验证与收口

1. `node --check` 全部改动文件（Mac 真源 → scp 电脑D + 机器1 → 三端 md5 一致 → 两台 `node --check`）
2. `combo.mjs` 纯函数自检：轴序推进（1,9)→(2,1)、seed=(1,2)、同书幂等、用尽停问、pending 保留
3. **零写入预演** `CL_NO_SAVE=1`：日志四要素 = 期望组合（商品 id / 抖音号 / 小程序 / 启动路径+页面参数），且**预演不写台账**
4. 首本真跑 → `strategyDetail` 回读四要素核对 → 台账该书 `state=used`、`next` 已推进
5. 改了 `gateway.mjs`（parseL1Output + stage4-input）→ **重启网关前先过硬闸**：查该机 `/health` 的 `batch` 字段，`非 null 且 settled:false` = 在途批，**禁止 kill/重启**（用 `runner/gw-restart-guard.sh`）

## 9. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 台账在执行机 D，Mac/机器1 上补跑会读不到 | 补跑 A 侧常规必须在 D 机执行（现状即如此）；台账随仓 scp 可选，**默认不同步**（避免双写） |
| L1 小程序字段缺失（某跑手漏加） | `parseL1Output` 缺失记 warn 不阻断 → L4 回落既有 `MINIAPP_MAP`（**过渡兜底，可能与换号期冲突**）→ 收口前逐跑手核对 **7** 个 |
| 模板 `抖小-常规-董-50` 被作者改名/删除 | `pickTpl` 未命中 exit 4 停问（既有），不回落 |
| 商品清单表与库实际行不一致（库被改） | 取行按 `product_id` 精确匹配，未命中停问，禁按名猜 |

回滚：清 `CL_COMBO` env 即回到既有行为；`account.CL_TPL` 与 9 号池常量可原样保留（不影响 NB/标准版）。

## 10. 待办清单（实现时展开）

- [ ] **零写入探针**确认 `抖小-常规-董-50`(42370) 的 `nativeAnchor.microGamePathMode` = `by_account`（`cl-run4` 的两值写入走 by_account 分支；若实为 `by_product`，该分支会清空标量并改走 `autoProductMap`、method=auto 时对残留标量硬 stop → 必须先证，否则首跑即炸）
- [ ] 只读探针生成 `runner/assets/manju-lib-a.tsv`（117 行序 + product_id）
- [ ] `account.mjs`：`CL_TPL[1].A.常规` 改名 + 新增 `DOUYIN9`
- [ ] **回填新小程序 `instance_id`**：2026-11-02 作者已换七猫→**豌豆阅读**、番茄→**跃雾小说**，`MINIAPP_IID` 尚无此二名（`miniappIidOf` 返 '' → `ebpWechatApp` 走自动判据，不唯一即 exit 2 停问）→ 跑 `cl-miniapp-probe` 取值后三处同步（`MINIAPP_IID` / `CL_MINIAPP_NB` / `WXAPP_GH(_B)`）
- [ ] 新增 `runner/combo.mjs`（分配/推进/台账/自检）
- [ ] `cl-stage4-pool.mjs`：接 combo + env 透传 + exit 回写
- [ ] `cl-run4.mjs`：组合模式四要素写入与报错文案
- [ ] `gateway.mjs`：`parseL1Output` + `stage4-input` 加 `miniapp`（重启过硬闸）
- [ ] 7 个 L1 跑手 stdout 加 `小程序` 键（dz-run1/qm-run1/gaia-run1/zh-api/**fq-create1**/sw-api/jz-api）
- [ ] 验证 §8 全项 + 三端同步
