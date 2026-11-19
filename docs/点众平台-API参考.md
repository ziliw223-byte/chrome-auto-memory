# 点众（分销后台）参考

这份 reference 只放 **点众平台专属细节**（接口、参数、字段、口径、坑）。主流程、派批规则、安全门禁以 `AGENTS.md` / `CLAUDE.md` 为准；实现真源 = 跑手 `runner/dz-run1.mjs`。

## 目录
- 平台标识
- 账号 / 槽位层级
- 访问通道与鉴权
- 查询与操作接口（总表）
- 搜书：渠道书目列表（channelindex）
- 内容库兜底（book/index）
- 章表 = 首个付费章（book/info）
- 建链（referral/referral/add）
- 推广列表回查（referral.referral/index）
- 回传 / 充值模板选择器
- 参数分档表（账号 × 槽位）
- 命名码
- 跑手命令与 env 开关
- stdout 契约
- 退出码
- 网关位
- 与其他平台的主要差异
- 常用示例
- 使用提醒

---

## 平台标识

- 后台地址：`https://admin.wqxsw.com`（FastAdmin 多 tab + iframe 壳；站点 title 显示「阳光短剧」，页脚「北京点众快看科技有限公司」）
- 命名码 `P` 段字面量：**点众**
- 平台性质：**分销/推广后台**（书库 → 推广链接），非媒体投放后台；建链产物 = 推广 ID（FG）+ 推广链接
- 鉴权特征：**无签名、无 CSRF token**（抓包 `token有=false`，POST 体 `row[token]` 恒空值）——与七猫（SHA-256 签名）根本不同，纯 HTTP 直调可行
- 写操作纪律：**POST 建链只发一次，绝不重试**（重试 = 重复建链）；成败一律由回查裁决

---

## 账号 / 槽位层级

两根正交轴：**账号 ACCOUNT（A/B/C）× 槽位（A/B，= 中短库/超短库）**。

| 账号档 | 槽位 | 后台号段 | 端口 | profile | admin_id | 小程序 |
|---|---|---|---|---|---|---|
| 二类 A（主体 汪自立） | A（中短） | 1646 | 9228 | `.dz-profile-a` | `104324` | 亭亭悦读 |
| 二类 A | B（超短） | 1566 | 9229 | `.dz-profile-b` | `104320` | 亭亭悦读 |
| 二类 B（主体 向子龙） | A（中短） | 1347 | 9268 | `.b-dz-profile-a` | `96306` | 翰墨书城 |
| 二类 B | B（超短） | 1355 | 9269 | `.b-dz-profile-b` | `96366` | 翰墨书城 |
| 一类 B（TIER=1，新账号） | A（中短） | 2588 | 9290 | `.t1b-dz-profile-a` | `115183` | 灵月书馆 |
| 一类 B | B（超短） | 2576 | 9291 | `.t1b-dz-profile-b` | `115266` | 灵月书馆 |
| C（主体 王伟） | A（中短） | 2584 | 9308 | `.c-dz-profile-a` | 见 `config-dz-c.json` | 灵月书馆 |
| C | B（超短） | 2572 | 9309 | `.c-dz-profile-b` | 见 `config-dz-c.json` | 灵月书馆 |

- 端口规则：B = A+40、C = A+80（真源 `runner/account.mjs` `OFFSET` / `PLATFORM_PORTS`）；一类 B 点众**不走 +40**，直接占 9290/9291 新端口新 profile（与原 B 档账号不同号，禁共用登录态）
- 两槽是**两个独立书库**（中短/超短），书不一定两边都有——「均无此书」先分清是真没有还是查错库
- 登录凭据只在 `runner/config-dz*.json`（chmod 600；`config-dz.json` / `-b` / `-c` / `-t1b`），**禁读内容、禁打印、禁写入文档**
- 归属权威源 = 建链页隐藏位 **`row[admin_id]`**（登录会话直吐、不可伪造）；侧栏昵称会改名、号段会重名，只作辅助

---

## 访问通道与鉴权

跑手是 **CDP 挂浏览器 + cookie 缓存纯 HTTP** 双通道，纯 HTTP 优先（免浏览器），失败自动回落页内。

| 通道 | 载体 | 说明 |
|---|---|---|
| node 直跑（主路） | `fetch` + 缓存 Cookie | Cookie 缓存 `runner/tmp/dz-auth-<port>.json`（按端口分文件，混用会串账号）；**验证续期制**：24h 兜底 TTL，每次 200 探针通过即续期，非 200 才回落浏览器 |
| 页内通道（回落） | CDP `Runtime.evaluate` 内 `fetch(..., credentials:'include')` | 页内 fetch 自带 `AbortSignal.timeout(45s)`（`DZ_PAGE_FETCH_TIMEOUT`）；网络级失败 reconnect 重试 1 次，两轮均败 = **显式 exit 2 停问**（禁静默降级） |
| CDP 兜底（登录/切槽/UI 保底路） | ws `Page.navigate` / `Input.dispatchMouseEvent` | 单调用超时 `DZ_WS_TIMEOUT` 缺省 90s；共用页导航有 `dz-nav-<port>.lock` 互斥锁 |

请求头口径：

- **业务 GET**（列表/章表/回查）：`X-Requested-With: XMLHttpRequest` + `Accept: application/json` + Cookie
- **建链页 GET**（取 `row[admin_id]`）：**必须裸头**（不带 X-Requested-With，否则后端返回无表单变体页，正则提取不到 admin_id）
- **建链 POST**：`Content-Type: application/x-www-form-urlencoded; charset=UTF-8` + `X-Requested-With: XMLHttpRequest` + Cookie
- 读路径网络级瞬时异常（fetch failed/ETIMEDOUT/ECONNRESET…）自愈重试 ≤2 次（3s/6s 退避）；**写路径 POST 不重试**

三道归属硬闸（任一不符 = **exit 2 绝不 POST**）：

1. 执行前 `preflightNode` / `verifyOwner`：在线 admin_id ↔ `config.accounts[slot].adminId`
2. 写入前 `submitPureApi`：GET 建链页 HTML 正则 `name="row\[admin_id\]"` ↔ config
3. UI 保底路：表单隐藏位 `row[admin_id]`（就在 `new FormData(f)` 序列化里，零额外导航）

---

## 查询与操作接口（总表）

| 功能 | 接口 | 方法 | 说明 |
|---|---|---|---|
| 登录页 | `/admin/index/login` | GET+POST | 表单 `username`/`password`/隐藏 `__token__`(CSRF 勿动)/`keeplogin`；按钮「登 录」（中间有空格，匹配去空白）；登录失败 exit 3 人工 |
| 渠道书目列表（**搜书主路**） | `/admin/bookshort/book/channelindex` | GET | 分页 + `filter`/`op`；= 渠道书目**子集**，非全量内容库 |
| 内容库全量列表（**兜底**） | `/admin/bookshort/book/index` | GET | 同参数结构；集合 ≠ channelindex（实测 13712 vs 9656） |
| 章表（短篇） | `/admin/bookshort/book/info` | GET | `bookId` + 分页；`isPay=1` 首行 = 首个付费章 |
| 章表（长篇，诊断） | `/admin/booklong/book/info` | GET | 章表空时的排障探针 |
| 建链页（表单） | `/admin/referral/referral/add?book_id=<id>&chapter_id=1` | GET | 36 字段表单 + `row[admin_id]` 隐藏位 |
| **建链（写）** | `/admin/referral/referral/add?book_id=<id>&chapter_id=1` | POST | urlencoded body；成功回 JSON `code:1` + `data.id`（=新链主键） |
| 推广列表（**回查**） | `/admin/referral.referral/index` | GET | 注意路径是**点号** `referral.referral`；FG = 行 `id` |
| 推广小说列表（UI 壳） | `/admin/bookshort/book/channelindex` | GET | iframe 壳页，`contentDocument` 穿透 |
| 推广链接列表（UI 壳） | `/admin/referral/referral/bookshort_index` | GET | A 25 列含「新短链」/ B 27 列多「启动页面/启动参数」 |
| 回传规则选择器 | `/admin/toutiao/huichuan/rule/selectconfig?media_source=dy` | GET | 「卡50」= 规则名「50%」`id 448588` |
| 充值模板选择器 | `/admin/referral/recharge/selectconfig` | GET | A-wzl / B-wzl / 抖小 / 小额 等，写入 `row[referral_goods_batch_id]` |

列表类接口通用参数（query string）：

```json
{
  "sort": "id",
  "order": "desc",
  "offset": 0,
  "limit": 3000,
  "filter": "{\"bookName\":\"书名\"}",
  "op": "{\"bookName\":\"=\"}"
}
```

- `filter` / `op` 均为 **JSON 字符串**（URL-encoded）
- 响应信封：`{ "total": N, "rows": [ ... ] }`；建链 POST 为 `{ "code": 1, "data": { "id": ... } }`
- **后端硬约束**（`DZ_SEARCH_PROBE=1` 全部实测钉死，2026-10-20）：
  - `op` 形式无关（`'='` / `'like %...%'` / `'like 短语'` / 无 op 四组 total 恒等）
  - `sort`/`order` **被忽略**（四路首行相同）——换排序换窗口位置不可行
  - `offset ≥ 3000` 恒返回 0 行（单向窗上限 3000）；`limit > 3000` 恒返回 0 行（单页上限 3000）
  - `filter` 是**分词 OR 匹配**（非精确 LIKE）→ 词越少命中行越多，**缩词才能把 total 压进 3000 窗口**
  - `id` 类 filter **必须数字型**（`{"id":"630863099"}` 字符串型返回 total=0）

---

## 搜书：渠道书目列表（channelindex）

请求骨架：

```
GET /admin/bookshort/book/channelindex?sort=id&order=desc&offset=0&limit=3000
    &filter={"bookName":"<短语>"}&op={"bookName":"="}
```

行字段 → 内部映射：

| 行字段 | 含义 |
|---|---|
| `bookId` | 书籍 ID（建链 `row[book_id]`） |
| `bookName` | 书名 |
| `bookLongType` | 分类（短篇/超短/中短/合集/长篇）——内容库兜底按它**落槽** |
| `sexTxt` | 男女频 |
| `totalWordSize` | 字数 |
| `totalChapterNum` | 章节数 |

**取书标准恒为「全名精确匹配」**——候选只缩圈，不放宽验收；模糊行只报不取。

检索算法（2026-10-20「筛极致」+ 2026-10-26 滑窗补丁）：

1. **滑窗多路缩词（Pass A）**：书名内**所有连续 2 字片段**（跳过含标点片段）+ 全名 + 前 4 字 + 前 2 字 合为候选短语；每短语取 `total`，凡 `total ≤ 3000` 的「小圈」按 total 升序**整圈翻页扫全**找精确名——稀有片段（如「打分」「捡漏」）就是能进窗口的小圈
2. **回退三级窗口档（Pass B）**：全名 → 前 4 字 → 前 2 字，各级只扫前 3000 行（best effort）
3. 两段皆无精确名 → 转**内容库兜底**（见下节），仍无 → 该槽记「检索窗口未命中」转下一槽

> 教训留档：末级前缀 total 仍可能 >3000（「萌宝」2 字级 6491 实证）→ 书在库里也假阴性，故必须滑窗多路；**「检索窗口未命中」不是「全库无此书」的结论**。

---

## 内容库兜底（book/index）

`channelindex` 是**渠道书目列表子集**（书在内容库、章表有章，渠道列表三级缩词扫全却无行）——未命中后自动扫：

```
GET /admin/bookshort/book/index?sort=id&order=desc&offset=0&limit=3000
    &filter={"bookName":"<短语>"}&op={"bookName":"="}
```

- 同套滑窗缩词；命中取 `bookId` 后由**章表接口**取口径直接建链（bookId 直建已实证 POST 可过）
- **落槽约束**：内容库是账号级、渠道列表按槽分 → 兜底命中必须 `bookLongType` 与当前槽类型一致（1646/1347=中短、1566/1355=超短），防误建到错误槽
- 逃生：`DZ_CONTENT=0` 回「只查渠道列表」旧行为

---

## 章表 = 首个付费章（book/info）

```
GET /admin/bookshort/book/info?bookId=<id>&sort=id&order=asc&offset=0&limit=500&filter={}&op={"chapterName":"="}
```

- `rows[].isPay === 1` 的首行 → `chapterId` = **首个付费章**
- 总章数 = 响应 `total`（行数兜底；满 500 行且无 total 会打截断警告）
- 一次取 `limit=500` 全量，省掉 UI 路最多 20 页 × 2.5s 翻页
- 章表空时诊断链：`booklong/book/info`（长篇假设）+ `channelindex` 按 bookId 反查 + 链接行全列打印

**口径算法（标号规则，作者 2026-10-07 定）**：

```
差值 = 章节数 − 首个付费章
差值 ≥ 4 → 标号 1（A 账号模板 A-wzl）
差值 < 4 → 标号 2（A 账号模板 B-wzl）
```

---

## 建链（referral/referral/add）

### 请求

```
POST https://admin.wqxsw.com/admin/referral/referral/add?book_id=<bookId>&chapter_id=1
Content-Type: application/x-www-form-urlencoded; charset=UTF-8
X-Requested-With: XMLHttpRequest
```

body = **36 字段模板**（来源 = `DZ_DUMP_POST=1` 实测浏览器 `new FormData` 同源序列化，与纯 API 构造逐字节 diff=true；抓包契约 47 字段中 11 个为未勾选 radio 等非成功控件，同源序列化本就排除）：

| 分组 | 字段（= 值） |
|---|---|
| **随书变化（仅 3 个）** | `row[book_id]`=<bookId>；`row[name]`=<渠道名称>；`row[referral_goods_batch_id]`=<标号 1/2 对应充值模板 ID> |
| 账号级固定 | `row[admin_id]`（归属闸）；`row[chapter_id]=1`；`row[chapter_name]=1`；`row[create_num]=1`；`row[media_source]=dy`；`row[callbacktype]=1`；`row[callback_config_id]`=<回传规则 ID>；`row[recharge-template-type]=1`；`extend[consume_type]=1`（按章收费） |
| **收费配置（2026-11-04 作者令·启用；随 E 段，不随书）** | `extend[charge_switch]=1`（启用，原缺省 0 关闭作废）；`extend[chapter_charge_start]=0`（=走小说中心-书籍收费配置逻辑）；`extend[chapter_kandian]`=`extend[words_price]`=**看点值，1元=100看点**：抖超超小(NB，2026-11-05 E 段改名原抖汐)=100／抖大(A 常规)=400／抖小(B 常规)=200；作者表未列的 E 段（C=微小、D=空）→ 跑手 **exit 4 停问禁猜** |
| 空值 extend ×19 | `extend[guide_chapter]`、`extend[xt_benefit]`、`extend[jx_benefit]`、vivo/oppo/youku/huawei/wifi/360/jzqs/sph/sp 各广告位 extend |
| 其他 | `row[token]`（**空值**，无 CSRF） |

### 成败判定

- 业务成功 = 响应 JSON `code:1`，`data.id`（或 `referral_id`/`link_id`/`spread_id`）= **新链主键**，直接交给回查做主键直取
- **POST 只发一次绝不重试**；成败最终由**回查裁决**（查不到 → exit 2 停问，禁换路救）
- 逃生：`DZ_WRITE_UI=1` 回旧 `submitApi`（DOM 填表 + 浏览器序列化）

### 建链前查重（幂等）

同渠道名链已存在 → **复用不重建**（stdout 出 `复用:true`，不跑 L2/L4；补 L2/L4 需走 `runner/tmp/backfill-*.mjs`）。

---

## 推广列表回查（referral.referral/index）

```
GET /admin/referral.referral/index?push=&sort=id&order=desc&offset=0&limit=1
    &filter={"id":<数字>}&op={"id":"="}          ← ① 主键直取（POST 回包 data.id 传入）
GET /admin/referral.referral/index?push=&sort=id&order=desc&offset=<pg*200>&limit=200
    &filter={"name":"<渠道名称>"}&op={"name":"LIKE %...%"}   ← ② 名称翻页兜底
```

- 主键直取带**重试窗**（缺省 `20×4s=80s`，`DZ_FG_ID_RETRY`/`DZ_FG_ID_WAIT`）——列表接口有**分钟级索引延迟**，POST 成功后 30s 内双路全空属正常
- 名称兜底：`limit=200`（`DZ_FG_LIMIT`）× 5 页（`DZ_FG_MAXPAGES`）× 5 轮，未命中自动翻页
- **字段映射（与 UI 列值逐字核对）**：

| 行字段 | 契约键 | 说明 |
|---|---|---|
| `id` | 推广 ID（FG） | 行主键 = 命名码 FG 段 |
| `spreadLink` | 推广链接 | 首个 `?` 前后拆 = 启动页面 / 启动参数（**仅 B 档拆值并硬校验**，A 档列表无此两列 → 空串） |
| `huichuan_name` | 回传规则 | 如「50%(卡50)」「ROI」 |
| `recharge_name` | 充值模板 | 如「A-wzl」「抖小」「小额」 |
| `name` | 渠道名称（派单渠道） | `微大-汪自立-<书名>` 等 |
| `utime` | 创建 | 创建时间 |

---

## 回传 / 充值模板选择器

| 用途 | 接口 | 写入位 |
|---|---|---|
| 回传规则 | `/admin/toutiao/huichuan/rule/selectconfig?media_source=dy` | `row[callback_config_id]` |
| 充值/支付模板 | `/admin/referral/recharge/selectconfig` | `row[referral_goods_batch_id]` |

⚠️ 回传表里「卡50%（首次保护）」与「卡50%」同名近似（如 447659/447660）——**凡按名匹配必须精确相等**，`includes` 会 2 命中；跑手一律直接用下表 ID（不按名过滤）天然免疫。

---

## 参数分档表（账号 × 槽位）

真源：**`runner/l1-params.json` 点众节点（三参数真源，A/B std 已接线优先取它）**；下表 = `dz-run1.mjs` `CB_OF`/`TPL_OF`（缺文件兜底档）+ `tmp/dz-acct-params-audit.mjs` 只读审计实测回填。

| 账号档 | 槽位 | 回传规则 ID | 充值模板 ID（标号1 / 标号2） | 模板展示名 | 渠道名前缀 |
|---|---|---|---|---|---|
| 二类 A（汪自立） | A/B 两槽共用 | `448588`（50%/卡50） | `18580833` / `18580834` | A-wzl / B-wzl | `微大-汪自立-` |
| 二类 B 槽A（1347） | A | `448197`（ROI） | `18580321` / `18580321` | 抖小 | `抖小-向子龙-` |
| 二类 B 槽B（1355） | B | `448183`（ROI） | `18580305` / `18580305` | 抖小 | `抖小-向子龙-` |
| 一类 B 槽A（9290·中短） | A | `448183`（ROI） | `18580305` / `18580305` | 抖小-xzl | `微小-向子龙-` |
| 一类 B 槽B（9291·超短） | B | `448197`（ROI） | `18584029` / `18584029` | 抖小-xzl | `微小-向子龙-` |
| C 槽A（9308） | A | `447418`（卡50） | `18578979` / `18578979` | 小额 | `微小-王伟-` |
| C 槽B（9309） | B | `447291`（卡50） | `18578890` / `18578890` | 小额 | `微小-王伟-` |

- **2026-11-02 晚 B 侧常规换号（作者令「B侧常规点众的账号 回传 充值配置 按照A的方法改成点众（中短账号）」）**：9290 中短=`yfcmcd1355`(admin `96366`)、9291 超短=`yfcm1347`(admin `96306`)（与 A 侧同两号，A/B 分机各自登录；原 `yfcm2588`/`yfcmcd2576` admin 115183/115266 彻底作废）；小程序=翰墨书城；回传 ROI `448183`(槽A)/`448197`(槽B)、充值=抖小-xzl 标1=标2：槽A `18580305`、槽B `18584029`（`config-dz-t1b.json` 的账号/`adminId`/`nick` 已同改；机器1 9290/9291 登录换号 exit 0、零写入审计 `AUDIT_ONLY=T1B` 1102 rc=0 覆盖2/2、四 ID 全命中）
- **NB 链（`L1_CHAIN=nb`）**：充值换 `zl-超超小`（真源 `account.mjs` `L1_NB_TPL.点众`：A 两槽=`18583086`；一类 B 9290=`18583064` / 9291=`18583065`。**⚠️ 2026-11-02 两侧常规换号后，这些 NB id 属旧号模板=跨号引用，待作者给值前 A/B NB 点众不派批**）；**回传与常规一致不动**；E 段/渠道名前缀变 `超超小-` → 同书两条链天然不同名不互吞。未回填 → **exit 4 停问，禁回落常规充值**
- 一类档防呆：`T1B_PARAMS` 任一 ID 未回填 → exit 4 停问，**绝不静默回落**（id 全局有效，回落会静默引用别人的资源）
- B 档曾有整档硬编码共用 1355 的事故：id 全局有效所以不报错、会**静默引用另一账号的规则/模板**——分档按【账号档×槽位×标号】取值是铁律

---

## 命名码

```
【T<主体>-B<书名段>-P点众-PF中短-E<E段>-FG<推广ID>】
```

- B 段（书名）：含逗号（全角`，`/半角`,`，`、`不算）取首段、无逗号取前段，统一最多 8 字（真源 `nc.mjs` `ncBook`）
- PF 段：**硬编码「中短」**（与书类无关，作者定稿）
- E 段：A=`微大`、B=`抖小`、一类 B/C=`微小`、NB 链=`超超小`
- T 段主体：A=`汪自立`、B=`向子龙`、C=`王伟`
- 关键词含 `NB` → 整串最前加 `NB` 前缀（`NB【T向子龙-…】`）
- **仅截命名码**（2026-11-05 起创量策略名改用书名全称）；L2 商品名、verify 回查、交接文件名仍用**完整书名**

---

## 跑手命令与 env 开关

用法：`node runner/dz-run1.mjs "书名" [A|B]`（第 2 参数 = 限定槽位；**自动双搜时不要传**）。

V3 命令表缺省档（每本随书下发）：

```json
{"runner":"dz-run1.mjs","args":["{book}"],"env":{"DZ_STAGES":"1-2","DZ_SKIP_OCEAN":"1","DZ_SKIP_CL":"1","DZ_API":"1"}}
```

| env | 缺省 | 说明 |
|---|---|---|
| `DZ_API=1` | 关（V3 恒带） | P1+P2 纯 API 主路：搜书/章表/回查页面内或直跑 fetch、建链纯 HTTP 无点击。**手工直跑一律带 `DZ_API=1` 对齐 V3** |
| `DZ_WRITE_UI=1` | 关 | 写段回旧 `submitApi`（DOM 填表）逃生 |
| `DZ_STAGES=1-4` | `1-4` | 阶段范围；`1-2`/`1` = 只跑一阶段 |
| `DZ_SKIP_OCEAN=1` / `DZ_SKIP_CL=1` | 关 | 跳二阶段（ocean 入库）/ 四阶段（创量存策略） |
| `DZ_NO_SUBMIT=1` | 关 | 冒烟：不 POST，stdout 出 `冒烟/未提交` |
| `DZ_FG_ONLY=1` | 关 | 只回查 FG（零写入验证/补查），双槽各查各的 |
| `DZ_BOOK_ID=<id>` | 无 | 人工直建：跳过列表取书，章表取口径直接建链 |
| `DZ_CONTENT=0` | 关（兜底开） | 关内容库兜底段 |
| `DZ_SLOT_PROBE=1` | 关 | 槽位探针（零写入，恒走 CDP 原路） |
| `DZ_DUMP_POST=1` | 关 | 截获 POST body 后 exit 0（字段对账金标准） |
| `DZ_SEARCH_PROBE=1` | 关 | 搜书只读探针（op/offset/limit/缩词/内容库五组边界实测） |
| `DZ_SEARCH_LIMIT` / `DZ_SEARCH_MAXPAGES` | 3000 / 6 | 搜书单页行数（上限 3000）/ 每级最多页（实际有效 1 页） |
| `DZ_FG_LIMIT` / `DZ_FG_MAXPAGES` | 200 / 5 | 回查单页行数 / 翻页数 |
| `DZ_FG_ID_RETRY` / `DZ_FG_ID_WAIT` | 20 / 4000 | 回查主键直取重试窗（防列表索引延迟假阴性） |
| `DZ_PORT=<端口>` | 无 | 池模式覆盖账号端口 |
| `DZ_WS_TIMEOUT` / `DZ_PAGE_FETCH_TIMEOUT` | 90000 / 45000 | CDP 单调用超时 / 页内 fetch 超时（ms） |
| `L1_CHAIN=nb` | 无 | NB 链：充值换 `zl-超超小`、E 段=超超小 |

下游段（不设跳过时自动连跑）：二阶段 `ocean-add.mjs`（`OCEAN_PLATFORM=点众`，起始付费章=点众首个付费章）→ 四阶段 `cl-run4`（双槽各存一条策略，`CL_NAME_SUFFIX=-槽A/-槽B` 命名正名）。**三阶段已于 2026-10-19 删除**（模板替代）。

交接产物：`runner/tmp/dz-handoff-<书名>.json`（书名/推广ID/推广链接/启动页面/启动参数/命名码/首个付费章/标号/渠道名称/回传规则/充值模板/创建）。

---

## stdout 契约

**单行中文键 pretty JSON**（网关按行解析）；**日志一律 stderr，禁混入 stdout**，否则全批 `l1:output-parse-fail`。

| 键 | 来源 |
|---|---|
| `书名` / `账号`（A/B/C）/ `槽位`（号段） | 入参与 config |
| `书籍id` / `男女频` / `章节数` | 书库行（bookId / sexTxt / totalChapterNum） |
| `首个付费章` / `差值` / `标号` | 章表 isPay + 口径算法 |
| `渠道名称` | `微大-汪自立-<书名>` 等 |
| `回传规则` / `充值模板` | 展示名（如 50%(卡50) / A-wzl） |
| `推广ID`（FG）/ `推广链接` / `启动页面` / `启动参数` | 推广列表行 |
| `命名码` / `创建` | 拼装 / `utime` |
| `复用:true`（可选） | 建链前查重命中复用档 |

---

## 退出码

| 码 | 含义 | 处置 |
|---|---|---|
| 0 | 成功（含复用/冒烟/`DZ_FG_ONLY` 命中） | 继续下游 |
| 1 | 用法错（缺书名） | 修命令 |
| 2 | 异常停问：端口 DOWN、归属不符、登录失效、建链页 GET 失败、回查不到、网络两轮均败、章表空 | **禁重试、禁换路救**，原文呈报作者 |
| 4 | 参数未就绪：一类 B ID 未回填、NB 充值未回填、UI 路回读不符 | 停问作者（禁回落） |
| 5 | 检索窗口未命中（两槽皆无） | 非「全库无此书」结论；先看是否限定了槽位、是否查错库 |

> 排障三要点：① **exit 5 ≠ 书不存在**——9228/9229（及其他双槽）是两个独立书库，用第 3 参数限槽时另一槽没查；② **书名含弯引号 `“”` 不是 bug**（已实测精确命中）；③ **端口 DOWN ≠ 异常**（按需口由 preflight ensure 拉起），但跑手直接跑会 exit 2，先 `node runner/ensure-port.mjs <port>`。

---

## 网关位

| 项 | 值 |
|---|---|
| 锁组 | `dz`（A，`GW_DZ_SLOTS` 缺省 **3**）/ `dz-B` / `dz-C` / `dz-D` 克隆同 maxSlot |
| 超时 | `GW_DZ_TIMEOUT` 缺省 **600s** |
| 平台路由 | `platformGroup.dz='dz'`；`getPlatformKey` 认 `dz-` 前缀 |
| L4 平台映射 | `L4_PLATFORM_MAP 点众→dz` |
| 端口链（preflight 逐口探活） | L1 点众口（A=[9228,9229] / B=[9268,9269] / 一类B=[9290,9291] / C=[9308,9309]）+ ocean(9286/9287) + cl(9225/9265)〔9224/9264 二类巨量口 2026-11-02 清二类除名，代码 `PLATFORM_PORTS.ocean` 仍残留 9224 未动码〕 |
| 并行说明 | 2026-10-24「开锁」后 maxSlot 1→3：缓存命中 = 登录+归属双闸纯 HTTP 零导航，同端口并行安全；回落 CDP 两闸的罕见路径互踩 = 读错即 exit 2 fail-stop，**不误写** |

---

## 与其他平台的主要差异

1. **纯 HTTP 可直调、无签名无 CSRF**（对比七猫 SHA-256 签名攻坚）——body 36 字段全靠 dump 实测对账，非逆向猜出
2. 后台是 **FastAdmin 多 tab + iframe 壳**：UI 路一律 `iframe.contentDocument` 穿透取 DOM；API 路免此
3. **写操作只有一条**：建链 POST；无启停、无删除（后台连删链入口都没有——列表操作列只有复制/编辑/订单详情）
4. 列表接口**排序被忽略 + 单向窗 3000 + 分词 OR 匹配** → 检索必须缩词滑窗；其他平台多为后端精确匹配
5. 列表有**分钟级索引延迟** → 回查必须主键直取 + 重试窗（其他平台建后立查即中）
6. A/B 档**推广列表列数不同**（A 有新短链无启动两列；B 反之）→ 回查一律按表头名找列/按行字段映射，禁写死列序
7. 归属校验走平台特有隐藏位 `row[admin_id]`（三道闸），是全项目唯一有「链建到别人账号」防范的平台

---

## 常用示例

### 单本全链（自动双搜 A→B）
```bash
node runner/dz-run1.mjs "书名"          # 手工直跑带 DZ_API=1 对齐 V3
DZ_API=1 node runner/dz-run1.mjs "书名"
```

### 限定槽位 / 账号 / 档位
```bash
DZ_API=1 node runner/dz-run1.mjs "书名" B            # 只查槽 B
ACCOUNT=B node runner/dz-run1.mjs "书名"             # 账号 B（向子龙）
ACCOUNT=B TIER=1 node runner/dz-run1.mjs "书名"      # 一类 B（9290/9291 灵月书馆）
```

### 零写入 / 只回查
```bash
DZ_API=1 DZ_NO_SUBMIT=1 node runner/dz-run1.mjs "书名"   # 冒烟不提交
DZ_API=1 DZ_FG_ONLY=1    node runner/dz-run1.mjs "书名"   # 只按渠道名回查 FG
DZ_API=1 DZ_SEARCH_PROBE=1 node runner/dz-run1.mjs "书名" # 搜书边界探针
```

### 人工 bookId 直建（渠道列表扫不到但确认在库）
```bash
DZ_API=1 DZ_BOOK_ID=11010499375 node runner/dz-run1.mjs "书名"
```

### NB 链（充值换 zl-超超小，网关自动注入）
```bash
L1_CHAIN=nb DZ_API=1 DZ_STAGES=1-2 DZ_SKIP_OCEAN=1 DZ_SKIP_CL=1 node runner/dz-run1.mjs "书名"
```

### 只跑一阶段 + 建链纯 API 逃生
```bash
DZ_API=1 DZ_STAGES=1 DZ_WRITE_UI=1 node runner/dz-run1.mjs "书名"   # 写段回 UI 旧路
```

---

## 使用提醒

- **凭据红线**：`runner/config-dz*.json` 禁读内容、禁打印、禁写入任何文档；adminId/模板 ID 属非敏感参数可留档
- **写纪律**：建链前必查重（复用不重建）；POST 只发一次；成败由回查裁决；任何非 0 退出禁重跑禁换路救，原文呈报作者
- **归属铁律**：三道 `row[admin_id]` 闸全过才 POST；config 缺 adminId = 直接 exit 2
- **失败文案口径**：说「检索窗口未命中」，不说「全库无此书」（双槽都查过 ≠ 全库查过）
- 多本同名/候选多行：报满相似度排序前 10 行交作者裁决，禁猜 ID
- 素材段 / 生成预览 / 提交 = **人工段**，跑手与 agent 永不执行
