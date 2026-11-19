# 电脑D账户池日志排查与根治（2026-11-18）

## 范围与证据

按作者“机器D账户池日志全部查一遍、解决报错”执行。Mac只改代码，电脑D SSH执行取证与验证；未读取config内容，未创建链接/商品/策略/广告，未操作机器C。按根SKILL持续处理、RCA规划→执行→主代理验收及workflow-closure执行。

D全量扫描logs/、runner/tmp/下log/jsonl及家目录panel日志：1053文件、307760行、83668347字符，账户事件命中4文件。摘要在D本机 /tmp/d-account-pool-audit-20261118.json。扫描期间日志持续增长，数字是该次快照，不代表后续无新事件。历史：重复响应头5次；创量失败11后成功3、巨量失败4后成功4、知乎失败3后成功1、番茄成功2后失败2；掌阅失败11、无成功记录。点众/七猫/宜阅/边锋/凤凰/九州有成功记录；仅七猫观察到新版本durable-receipt-ready发布，不将旧“登录成功”行当作完整交接成功。

## 已证根因与修复

1. HTTP双响应：l5l6Route的 /api/l5/free/progress 返回send的undefined，外层判未命中继续404。改为明确return true；http-response-once保护已结束、断开或已开流响应，保留固定诊断，不中断NDJSON流。此缺陷属于共享面板，不冒称账户池专属。
2. 掌阅登录提交缺口：login-heal发现不到按钮时直接Enter，native setter没有聚焦保证。现在先确认可见可编辑密码框已聚焦，再Enter；不能聚焦返回login-submit-unavailable。属于确认的实现缺口，尚不能证明11次历史失败全由它导致。
3. 账户池丢诊断：原日志只有平台和exit，完整子进程失败详情仅发HTTP无法追溯。新增accset-diagnostics-v1.jsonl，0600、禁止符号链接，记录requestId/操作/平台槽/服务账号/阶段/退出/信号/超时/固定原因；HTTP同带requestId。采用字段白名单，不存原始stdout/stderr、账密、cookie/storage/env/完整回执。保留失败记retain、版本/PID/认证复核记publish；猜测文案不当作密码或验证码实锤。诊断文件写失败不改变业务结果。

## 验收与边界

D原跑手cred-login-test --dry：掌阅exit0，12.18秒，账号密码框发现但按钮未发现；番茄exit0，91.73秒，邮箱密码弹窗可见。不填不提交，仅证明入口/表单，不能证明真实认证、候选或保存成功。D账户注册表安全摘要仅bid-1内置档、credDraft空；持久会话仅七猫，无掌阅/番茄可用于独立复测。历史失败的具体原因无法从旧日志恢复，禁止猜密码/风控。

首次隔离准备因D缺unzip exit127，未执行测试、零业务写；改Python内置zipfile解压后继续。首轮D source-only隔离：诊断19/19、生产loginHeal控制器8/8、真实panel HTTP21/21，总48/48通过，零平台请求。最终D隔离验证：诊断30/30、loginHeal提交控制器8/8、真实panel HTTP21/21、会话保留549条断言、持久交接44场景、进程归属39条、平台身份36/36、页面16/16，合计743项全部通过（预期拒绝断言包含在内，不等同真实业务成功率）。首次扩展回归暴露旧夹具SYS与新增diagnostic未注入，已按当前生产语义修夹具后复验通过；未放松生产身份闸。两台实际部署面板均已安全重启并响应build=16e117699707d789、buildFiles=199（D pid140306，M1 pid62729）。各连续请求进度接口3次，按无任务404返回，无ERR_HTTP_HEADERS_SENT/uncaughtException；缺凭据请求明确拒绝并返回requestId，固定诊断落盘0600且与响应匹配，未触发真实登录。9个mjs三端语法均通过，本轮11文件三端MD5全等。

未验边界：掌阅/番茄当前真实账密认证→保留→发布→候选→保存/读回→L1执行前消费，需要用户在D保留了输入的账户页完成一次显式测试；不要求把密码发给agent。其它平台的历史成功也不替代本次完整真实链路。未授权真实业务写不做验证。

## 同步原则

本轮仅7个公共代码/测试文件与本报告/KEYWORDS增量同步Mac、M1、D；先sync-overwrite-guard，保留部署前副本并在无在途时重启。机器本地acc-sets.json、cl-combo-accset-*.json、config-jz.json存在既有差异，禁止为清单归零互相覆盖；原始清单差异和公共源码口径须分开报告，不改sync-manifest.sh。

## 最终核对与待完成项

- 原始sync-manifest：Mac389条、M1 389条、D388条，原始差异5路径。4条是各机私有账户/组合账/config-jz已有差异，保持不互推；1条为并行窗口在16:54新建的runner/account-session-policy.mjs（Mac独有、当前生产无引用），不擅自发布另一窗口未完成功能。禁把原始清单写成0差异。
- 仅按本轮已发布公共源码口径：351条公共已部署路径一致；另有1条并行窗口未发布模块。11个本轮改动文件三端一致，docs2文件分别补验一致。sync-manifest未改，机器1冻结清单未用于过滤。
- 根治代码已上线，但掌阅与番茄真实认证及后继候选/保存仍未完成现场验收。作者需在D原账户页保留输入的状态下各点一次测试登录；诊断可由agent直接取，不发密码。已通过异步问题请求该关键现场动作。不能把743个隔离断言写成两平台真实成功或“所有问题已解决”。
- 最后一次已发布新日志复验：双响应/进程异常0；真实缺凭据拒绝是本次安全验证预期，不计新故障。

## 复测续办（16:58起）

作者已完成掌阅/番茄复测。D requestId 34dd86f3-4f2e-407d-b1e9-400837099ab9：16:58:35掌阅exit1、未保留，原固定分类仍不足以定位细因；诊断把“保留认证复核”误判publish，已纠正优先级。requestId 8c309652-783c-4ca2-b713-f5438d6b435a：16:59:07番茄exit0保留、16:59:08持久发布成功；随后的86a7ad88-75a7-49d0-bce7-fbb9936fad9b候选请求身份失败。

通过D已部署生产checkVerifiedSession函数及retainedProof/authFingerprint，只输出比较布尔：番茄旧全状态proof与签发不相等，但原生应用作用域一致且仍有效。保留实例38453未重登、未关闭。通过生产params-probe直接只读实测：小程序23个；真实候选“跃雾小说”回传3条、充值5条。不能以直接聚合器结果冒充panel身份闸已通过。

根治：retainedProof按精确业务origin分档。掌阅使用Bearer token/zyToken+原生agent_id，不再把无关cookie存在当必要登录材料；此为源码确认缺口，本次掌阅历史具体原因仍未有原始详情实锤。番茄只纳入真实业务域sessionid/sessionid_ss与uid_tt/uid_tt_ss、原生应用作用域，并二读拒绝中途换号；分析cookie、tea/SLARDAR等storage不再把同一身份误判换号。缺认证cookie/UID、双UID冲突、401、错域、登录页、真实凭据或作用域改变仍拒绝。其它平台保留旧计算。旧回执不自动重签，源码版本闸继续生效。

第二轮D旧部署版本隔离快照：新proof44/44、诊断46/46、身份27/27、保留549条、持久交接44场景、HTTP21/21，总731项通过。现有真实番茄实例用新proof连续读取两次，相同且原生作用域有效，未创建链接/商品/策略/广告。

并行窗口正在改panel/cred-login/probe-guard及新的会话运行时。本轮只发布retained-session、retained-proof-selftest、accset-diagnostics及其selftest四文件，不夹带其它窗口未完成代码；此前未部署模块的全仓差异不得冒报归零。

## 前期等待与导航续办

作者17:18反馈“Inspected target navigated or closed，前期判定时间放长”。D对应9cc43893-19ab-47c6-8071-99f7aa3114e6：番茄17:18:04 exit1，属于导航中检查被中断，不能判密码错。旧代码Page.navigate后只sleep4.5s即查入口，login-heal初始3s/表单8s、保留就绪15s；任一次导航上下文销毁会立即失败并清理。

本轮按作者要求改为有界只读等待：前期页面90s、入口/表单60s、自动认证60s、人工认证240s、请求总预算420s，testlogin外层450s。成功立即继续，不固定等满；仅导航瞬态的只读检查可重试，不重发填值、点击或登录提交；读不到登录页为未知，不当作登录成功。D隔离导航等待26/26、loginHeal提交14/14、保留549条、持久交接44场景、HTTP21/21、诊断63/63、稳定proof44/44，总761项通过。真实D旧版跑手本体在隔离目录 --dry：番茄exit0，9514ms，邮箱密码弹窗可见，未填值未提交。新预算为上限不是固定sleep。Mac最新并行稿与D现役两套基线都只增量接等待逻辑，不夹带新runtime；各自版本与发布差异单列。

### 17:33 D上线验收

并行窗口在等待修复期间已把新会话机制发布两机，生产build从152e130199d3b537变a45d20ef0e7a9619。故以刚上线公共源码新建隔离副本，覆盖等待增量复验：等待22/22、loginHeal14/14、保留570条、持久交接44场景、会话策略33/33、真实HTTP21/21，共704项通过。前述旧版基线761项不替代这次兼容验收。

D防覆盖14文件全部通过，17:33:06上线pid156887，build09b0756cba383a88、buildFiles210，L1/L4/账户操作均0在途。实际部署目录等待22/22、loginHeal14/14；番茄--dry exit0 9489ms，页面表单可见、未填未提交；日志无新增进程异常。当前真实凭据认证仍须原页面操作，不将dry报成登录成功。

机器1未覆盖：sync-overwrite-guard识别cred-login-test/probe-session-guard/panel三文件双方变动，以及account-session-runtime无基线，按项目防覆盖要求保留。机器1现役值分别4c12a19b72742862c0ca831aaa5953ea/be9fdb7fe196e65c1ec70b454f5ba285/787ee97b043d3ae2ebaaa5bf2591fc10/runtime2a210d1a236f60e49615746a8876666b；D等待版a60d8e75308bee342ec9490c84b5244e/2557e39351410ac969cd84eaab99a8e5/b3f0f4c94881e7eba1b275fcd3bffae5/runtime353085d6d69972b0598bc1c55ff72869。差异证据在Mac /tmp/nav-m1-conflict-20261118.txt；已请求作者批准“保留现有新会话代码、仅合入等待补丁”。此项未裁决前不能说三端归零。

### 作者批准后的机器1与掌阅快照

作者明确批准保留机器1现有新会话代码、仅合等待补丁。复取时四个冲突文件已被并行同步至本轮等待版；逐件重比对相同，未重复覆盖。补齐M1仍旧的login-heal/retained-session/提交回归与关键词，安全重启后M1与D均build fec69fc5255935a0；等待22/22、提交14/14通过。14个本轮文件已对齐并mark基线，最终受管清单另补。

D17:35:51/58、17:36:02番茄testlogin真实ok；17:36:00/03/55及17:38:01 candidate真实ok。诊断曾把成功描述“身份已复核”误分identity-verification-failed（ok=true未错）；修为成功reason恒ok，不更改真实判定。

D17:38掌阅反复acc-set-rejected，主代理从真实共享工作位37963使用生产connectSessionPage/authFingerprint/diagnoseRetainedProof/captureBrowserState只读取证：cookieCount=0，local token/zyToken均存在，原生Gaia身份有效，但captureBrowserState固定拒snapshot-cookies-missing。已定位为新共享会话保存层同类cookie硬门槛，不是密码错，也不是登录时间不够；此处继续修复，不能只延时收工。

### Gaia快照最终验收

将空Cookie例外收窄为精确Gaia HTTPS业务域，URL与origin一致、非登录页、storage形状合法，原生agent身份+token派生证明通过才捕获，独立gaiaAuth元数据。恢复前校验快照形状与证明，坏快照零reset；空Cookie不发setCookies，恢复后重新核原生身份/证明，错误或换号拒绝且清理恢复脚本。其他平台保留Cookie非空门槛。

D隔离生产capture→0600 write/read→restore→native verify→manager.load直接消费者52/52通过；会话策略33、诊断65、持久交接44、HTTP21均通过。新test曾因同步readBrowserSnapshot误用assert.rejects两次失败，已修assert.throws并补manager消费者，生产逻辑未为测试降级。

运行版本与现场：D现已部署browser-session-state fe42206b6942c0497c6b4c4c3952674d、gaia-snapshot-selftest d5e0ebc988b2a69d39511aafc5bb5a5c、diagnostics b50c7db9c409134c573531a603d59be7，build cd4a825c526fd775。因多窗口发布，最终以逐件当前hash和实际自检验收，不再重复覆盖已一致文件。真实掌阅曾在同一工作位原生认证有效、快照可读零Cookie；随后空闲回收，候选probe遇已关口的ECONNREFUSED，未谎报候选成功。需以原页面下一次完整testlogin→候选终态验收，番茄已有真实完整登录/候选成功。

### 17:50掌阅现场成功与自动首刷交接

作者再次实测后，D17:50:58.437 request41deba14-bdaf-44a0-9ab1-7c3a1aa049d4掌阅testlogin ok=true/reason=ok；17:51:03.780与17:51:12.553 candidate ok=true。生产params-probe直接只读同工作位37963：15个小程序、nativeIdentityPresent=true，未重登未真实写业务。两平台真实登录与候选均已观察成功，保存新账户档与真实L1建链不在本次已授权验证范围。

掌阅成功32ms后首条自动probe仍出现一次unclassified-failure，5s后手动probe成功。只读RCA确认源码竞态：两条auto testlogin成功先send，finally又先删除平台忙锁，再await快照捕获和worker/port lease释放，客户端afProbeMp立刻发起时可能撞未释放租约。时间与源码一致，但不能冒称日志已给出确切worker-busy码。修为请求内drain函数恰一次取走释放队列，所有释放执行完才回成功；finally共用drain且最后放平台锁，异常固定码且不冒成功。等待生产路由夹具验收及发布。

当次三端公共清单364条全部一致，原始清单Mac401/M1402/D401；只剩4条各机私有账户/组合账/config-jz差异，保留不互推，不改sync-manifest。后续新增回归文件须再核计数。

### 17:55保存成功与七猫入口

继续读日志：D17:53两次保存因缺创量验证会话被明确拒绝；17:54:02创量测试成功；17:55:57保存bid-2真实成功，50/50投放账户与9/9模板探针通过。这是作者实际保存操作结果，agent未额外写真实账户档。

七猫17:54:18至17:55:35连续测试失败。主代理在执行机内存读取已保存bid-2七猫凭据，调用现役cred-login-test本体独立复核，账密不回显：exit1，明确detail为startUrl停https://new-media-fx.qimao.com/未落/backend/login。根因为新增免config模式默认URL误填根路径。仅将该常量改为生产已使用/backend/login，不修改凭据与认证判据；另同步auto登录成功后首刷交接修复（drain工作位→释放本请求平台闸→send，finally幂等避免删新请求锁）。生产首刷交接路由34/34、诊断66/66、HTTP21/21通过。七猫直进/backend/login首次dry发现inputs空（页ready但SPA表单未挂载），补为既有60s只读表单等待后，真实跑手--dry exit0 8352ms，账密框齐；未填写未提交。正在以已保存档凭据在执行机内存调用隔离修复版真登录作最终验收。

## 多子代理panel专项审计

作者明确要求多派子代理后，三条并行：两机日志全扫、panel异步/响应/退出、会话保存恢复直接消费者。两端共2915日志文件554244行；D99/M141诊断行为18:12基准。确认并修：

- 自动登录成功回包早于工作位/平台锁释放，首刷撞忙；请求级drain与释放标记保证exactly once、先清理再成功，旧finally不删新请求锁。
- /api/accsets合法JSON null/array/scalar原在try外TypeError并请求悬挂；现400 bad-json。
- /api/run完成后live.delete引用Promise内部child，ReferenceError残留busy；现外层持引用且只清对应current。
- runtime自动回执原被覆盖为新源码版本；现签发版本/端口/retained/proof/identity契约严格核验，版本变化无capture/write/publish。固定error与timeout/signal不会被压成无分类。
- 七猫免config入口根路径错误、表单挂载过早检查，现/backend/login+60s表单/认证等待；点众/宜阅同类短等待补60s；人工原窗复核210s父超时改450s。
- 凤凰L4现役两次exit2/50ms无保存请求；源码早期静态MINIAPP.A缺凤凰拦自建档，现优先所选档l1Miniapp/显式真实值后静态表，无新增猜测默认。仅隔离pre-CDP闸验证，不重跑两条策略。

本轮source-only D统一回归902项全过：runtime67、首刷34、任务清理40、HTTP29、七猫慢表单11、diagnostic66、凤凰支持闸7、session policy34、retained570、verified44；均含预期拒绝，不等同真实平台写成功。

七猫以真实已保存bid-2凭据在远程内存调用原跑手：旧入口错误已实证，修入口及表单后dry exit0；真认证等待60s仍未完成，未见明确密码错/验证码文本，固定login-auth-timeout，不能报已真实认证。没有继续无节制重登。点众两槽仍待发布后实际成功证据。宜阅/凤凰/知乎/番茄/边锋已有最新真实登录候选成功；账户档真实保存成功；凤凰L4修复未真存策略。

另probeSpawn超时kill后缺forced settle为代码容错缺口，无今日触发证据；涉及残留子进程租约风险，本轮不改、不冒称已发生故障。恢复快照10s上限为潜在慢页边界，亦未冒称日志实锤。

## 后续点众与九州最终根治

继续追查已部署后点众run-fail：真实已存bid-2双槽调用现役本体，固定login-form-timeout；免配置默认root URL改/admin/index/login后dry7.3s成功、真实认证可过，但dzBindOut另spawn完整dz-run1在source-only配置缺件exit1，暴露会话读取错误依赖完整建链跑手。改为直接调用同一ctx.ev的readDzBindings生产只读解析器（不建链、不读config、不借生产口），严格命中所测账号。D隔离修复版本A/B槽真实登录均exit0、retainedtrue、小程序绑定带出成功；只记录成功布尔与安全摘要，凭据远程内存使用。

九州已读到回调但平台AuthSSO拒ErrorUserAuth/链接失效。已排除key漏传、错tab、编码；不是调超时能解决。新增jz-ticket生产只读原生有效性校验：QR写票据前、session签发前、selectedTicket每次使用都核agent.platform/list业务成功及真实apps/users主体，旧票据原文不变。失效固定jz-ticket-invalid/needHuman，保留原窗口，不继续假签成功。59项source-only回归通过，含实际QR子进程/session/selected consumer；真实旧票据新helper验证确为invalid，未扫码未真业务。仍需作者在原九州窗口恢复有效扫码票据，是明确外部认证前提。

最后统一节点回归：九州59、点众绑定10、runtime67、交接34、清理40、HTTP29、七猫慢表单11、凤凰闸7、diag66、session策略34均通过（357项），外加上一轮retained570/verified44。九州测试首次放非jz前缀隔离目录触发安全断言，换为合规source-only目录后59/59通过，未放松测试安全要求。

七猫选择器/表单/按钮只读专项确认真实启用button.login-btn唯一且无遮挡、填写首组为登录表单；原诊断空按钮是假转义/空白匹配问题，已撤临时误导计数。与生产qm-env填值相同；没有证据支持换输入机制或声称密码错。真实认证仍60s超时，继续保留为待外部/原生认证确认，不无节制重试。

### 七猫原生拒绝最终定案

子代理在D隔离原跑手仅一次真实登录前监听平台原生Network响应，收到且只收到1次/api/account/login：HTTP200、业务code400，内存固定分类credentials-rejected。没有回显账号密码、原始body/message、token或cookie；69530ms后原跑手仅显示timeout，已定位错误提示遗漏。按钮实际提交，排除等待不足、选错按钮与遮挡；不得再声称密码错误尚无证。平台拒绝的是当前已保存凭据组合，不能判断账号还是密码哪项错；需要作者在原账户页核对、更正后显式测试，agent不猜不改凭据。将生产增加精确native响应分类，明确拒绝提前返回而非60秒假超时，成功仍需原生身份验证；不再重登。

## 作者最后裁决：只完成D

作者明确“机器1暂不动，只完成D”，覆盖本轮默认同步集要求的机器1部分；此后不写、不重启机器1。D当前panel5bfe643b0238a4b1b5723b0e9f68dec5带另一窗口L4诊断，Mac30f4700037d21ceecd509f6c050aa887经完整diff确认保留该诊断，差异仅九州selectedTicket async及3个await/native有效性验证。以D新部署版本为独立发布基线，先mark真实相等再应用九州增量check通过，不删除原工作基线。D既有凭据/票据/账不互推。

用户18:40~41“依旧报错”对应旧D：cred e256、panel5bfe，jz-ticket尚不存在，不能把该次当新修复失败。七猫最终原生响应错误分类111/111、慢表单13/13已在D隔离动态通过；此前fixture缺URL导致监听模拟失效，已仅修夹具，不改生产为过测。九州59/59及点众绑定10/10亦通过，发布后再核运行build。当前不能代作者猜改七猫凭据或伪造九州有效票据。

## D最终实际发布与明确阻塞

按作者“机器1暂不动，只完成D”执行，最终12文件仅推D；保留D原有L4诊断，生产pid214181，运行build4923f64a79d0efa1、225公共构建文件。本轮12文件逐件MD5与Mac一致；机器1未同步此次增量，不宣称三端归零。最终source-only联合回归256项通过：七猫原生111、慢表单13、点众绑定10、九州票据59、HTTP29、首刷34。

发布后由正式API复验（未创建链接、商品、策略或广告）：
- 九州既有票据候选请求eb4edf19-ea55-4fc7-b655-46dcb90ad3d5：ok=false、error=jz-ticket-invalid、needHuman=true、原窗口36973保留。票据必须重新获平台认可，agent不能凭空修成有效。
- 七猫已保存bid-2凭据通过正式testlogin请求dab7561a-635a-4ead-a050-d9d47da27389：ok=false、exit1、error=credentials-rejected。现在准确回报平台原生拒绝，不再误报超时；这是当前已保存凭据组合，无法判断作者是否仅在未保存草稿更正，不能要求凭据发聊天或擅改密码。

点众A/B修复版真实登录及绑定成功、掌阅/番茄/知乎/边锋/宜阅/凤凰真实登录候选已有成功证据，真实账户保存多次成功。七猫与九州仍是未解决的外部认证前提，不得把“代码已修并上线”写成两平台已认证或“所有报错已解决”。作者在原账户页需使用平台可登录的七猫凭据组合；九州需在原窗口生成平台认可的新扫码票据。收到有效输入后可沿现API重新验收，无需重复排查已修的软件缺陷。
