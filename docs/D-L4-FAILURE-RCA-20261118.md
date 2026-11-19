# 机器 D L4 失败根治 · 2026-11-18

## 症状与根因

- 北京时间 17:59:36、18:02:09，《是他最好的报应》凤凰网 L4 两次 exit 2，51/50ms，口 36661；`runner/tmp/l4-timing.jsonl` 均记保存前组合退回。对应标准日志为 `runner/tmp/nav-wait-release-20261118.log`。原 stderr 当时只随 HTTP 返回，未持久化，不能补造历史原文。
- 根因是 `cl-run4.mjs` 的 pre-CDP 小程序校验曾只查静态平台表，A 静态表没有凤凰网，即使自建档已经配置真实小程序也被拦。另一任务已于 18:14 修成“显式小程序 → 所选档 l1Miniapp → 静态表”，18:16 部署；本任务保留该修复，不重复改写。修复版 MD5 为 `dd8cf84457bfc4bee1cc1cf9bdfed7c2`。
- 11月17日四本番茄 exit 6 发生在保存成功以后，不能当作未创建重跑。对应提交变量捕获时机已由先前任务修复；本任务不补投放。

## 本次补充根治

`runner/l4-diagnostics.mjs` 在内存识别子进程输出，仅返回固定词汇 reason、固定保存阶段、saveState、数字策略 ID、timeout/signal 与随机 requestId；`panel.mjs` 将其附入既有 `l4-timing.jsonl`，失败标准日志和 HTTP 回包携带同一关联 ID。不持久化原始输出、环境、私有快照、凭据或链接；未知错误保留 unclassified。诊断写失败不改变业务成功、组合退回或保守占用判定。

## 验收与边界

- D 真实只读消费者：已保存 bid-2 的凤凰、宜阅两档值经 `bSetOf → makeRunContext → assertExecutionContext → readRunContext → bSetActive → l1Miniapp`，2/2 配置、身份上下文、小程序、模板绑定字段一致；只在执行机内存处理，不输出凭据/编码快照。
- 真实在线模板：曾执行现役 `acc-set-probe.mjs tpls`，但只保留顶层 ok，没有保留 missing/bindings 计数；此探针即使 missing 非空也可能 ok。后继复核时 36661 已自然关闭。故不得据此称在线模板 2/2 验收通过，线上模板 ID 尚未独立核验。
- 隔离生产控制器：`panel-l4-contract-selftest.mjs` 抽取实际 `l4Validate` 与完整 `l4Run`，合成临时注册表，拦截网络/进程/台账；覆盖凤凰/宜阅的行校验、档快照、模板 ID、启动两参、真实小程序消费者与现役 pre-CDP 闸，以及未保存失败退回、成功确认、已保存后提交失败保守占用、未知保存结果、超时及日志写失败。缺小程序、错账号/链、陈旧 executionDigest 为预期拒绝。
- 诊断单测包含闭词汇、敏感夹具不落盘、重复闸精确条件和网络错误不被 dupGate 文案误归因。测试只在 D 的全新 `/tmp/d-l4-rca-isolated.*` 源码副本运行，未调用业务接口或修改生产账。
- D `/tmp/d-l4-rca-isolated.lk11YV` 最新执行 exit 0：`l4-diagnostics` 15/15、`panel-l4-contract` 70/70。前者为诊断单元检查，后者为隔离真实控制器的断言分组；均不能折算为真实平台建策略成功率。
- 未执行真实创建策略、真实广告提交；历史失败不改写成业务成功。

正式发布、三端 hash 与重启后接口复核由主代理执行，最终回执为准。


## 18:34 宜阅提交失败：运行态配置根治

新增现场：北京时间 18:34:11，《此生有家人相伴》宜阅 L4 exit 6，策略 57149 已保存且 saveState=verified，组合账为 quarantined。生产 `submitChainApi` 的纯前置 dry 取证确认：缺本机 `cl-submit-tpl-常规宜阅.json`，在首次网络请求前抛 exit 4，由 cl-run4 映射为 exit 6。`networkCalled=false`、提交台账未变；不把无提交台账单独当作未投放证据。

根治不再要求逐平台复制 fixture。新增 `cl-runtime-fixture.mjs`，从本次实际最终 cfg 深拷贝构造 thin/fat：账户映射、小程序、商品、号轴、命名、启动参数均来自同一 cfg，fat 的 audience/titlePackage 搬同源真值。`cl-run4` 在 strategySave 前先做纯结构预检，成功后将该份 cfg 交提交链；缺字段在 not-sent 阶段拒绝，UI 路无法证明最终 cfg 时也在保存前拒绝自动提交。`submitChainApi` 优先运行态 config，不查其他平台/其他账户档的磁盘 fixture；旧 CLI 取证路径仍可显式使用原 fixture。

去掉 preview 对 `book_id=` 的平台假设，逐项目核完整启动页面及 query 键值多重集。参数编码按 URLSearchParams 语义，顺序可不同、重复键数量和值必须相同；错路径、丢重复键、`+` 与 `%2B` 的语义差异均拒绝。运行态 dry 同样验证命名/素材/商品/抖音号回显及完整启动两参，再走 checkUnique，绝不进入 submit。真发双闸、12h 防重、提交后回查、保存事实及已保存后 exit 6 保守占用不变。诊断新增固定分类 submit-template-missing、submit-config-invalid。

- D 隔离目录 `/tmp/d-l4-submit-isolated.TDneeK`：实际 chainCore/submitChainApi/保存前预检/保存后 wrapper 的隔离回归 31/31、闭词汇诊断 17/17，exit 0；网络与台账均为夹具，不能换算真实投放成功率。覆盖两档隔离、深拷贝、缺结构预拒绝、旧 CLI、dry 无 submit、preview 错值、preview/checkUnique 失败、真发闸与 exit 6。
- D 真实已存 57149 的 cfg 只读转换通过：50 账户、50 命名行、1 组素材、thin 71 键，fat audience 与原 cfg 一致，启动参数存在。cfg 仅远端内存/受限 tmp 证据，不输出原文，不读取 config 凭据。
- 主代理在 D 持 bid-3 同身份会话租约，以真实 57149 cfg 和真实素材候选调用隔离新版 API dry：已越过原 missing fixture，preview 成功；命名/素材/商品/抖音号四项回显及完整启动页面/query 等值均过。checkUnique 业务响应成功但 has_conflict=true，系统按真实项目名冲突安全拒绝；submitted=false，cl-submit-ledger 字节未变。这是预期拒绝，不能写为 dry 全通过或真实投放成功，也不能绕过冲突补投。
- 正式发布与三端核对由主代理完成；本执行子代理没有重建 57149、修改生产组合账或提交广告。

## 正式发布与主代理验收

- 两轮均执行规划→执行→主代理复核。Mac只语法检查，M1/D在正式源码上分别运行控制器70/70、运行态提交31/31、诊断17/17，总118项通过；三端相关mjs语法检查通过。真实只读结果和断言数分开，不折算投放成功率。
- M1/D无在途窗口发布并重启，均build `5c3867cd474180aa`；D的ping、L4档状态bid-3、progress、页面均200且正常。生产保存/提交链消费新版静态依赖，未改真实账户档或组合账。
- 本窗口9个完整文件三端MD5一致，另panel诊断增量在三端一致：执行机panel为 `5bfe643b0238a4b1b5723b0e9f68dec5`，Mac保留另一窗口九州异步校验增量，因此整文件不冒称相等。发布件保留在Mac `/tmp/d-l4-rca-release-20261118`，预检和mark按该精确版本执行。
- 全量manifest复核当时Mac/M1/D为416/413/414条；剔除6个各机私有档/凭据/组合运行账后，另12个非本窗口差异（含上述共享panel的九州增量）保留未推。不能为凑全局归零覆盖并行窗口。其他差异为账户登录诊断、七猫登录、点众bindout、九州票据及其关联文档/测试。
- 本窗口三端核对：9个完整文件+1个panel增量，不一致0；docs2文件单独一致。机器C未同步。真实创建/投放未作为验证执行。策略57149仍已保存，checkUnique冲突已呈报，未重建或补投；无需凭据/扫码协助。
