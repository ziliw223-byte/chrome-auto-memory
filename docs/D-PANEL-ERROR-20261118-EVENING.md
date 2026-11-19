# D panel 晚间错误根治 · 2026-11-18

## 现场与证据边界

- 主代理读取 D 固定诊断日志：北京时间18:54:08、19:01:20七猫testlogin均exit1、credentials-rejected；19:05:34九州testlogin exit3、operation-timeout。九州18:48候选为jz-ticket-invalid。
- 掌阅19:02真实登录与候选成功，19:03真实保存成功；不为本次修复额外重登。历史原生响应body没有留存，不能由旧闭词汇反推具体是账号、密码还是被旧分类误判的验证要求。
- 本任务为规划→执行→主代理验收。执行阶段零平台请求，未读取runner/config*.json、未重新提交登录、未创建链接/商品/策略/广告。

## 已确认根因与修复

1. cred-login-test.mjs的七猫原生错误分类原以“密码/password/credential”等任意提及判凭据拒绝，且先于验证码。现验证码优先，只有明确错误/不匹配/不存在/invalid等凭据拒绝谓词才判credentials-rejected；密码服务异常与泛400保留login-rejected。成功仍须离开登录页并通过原生身份核验，准确URL监听、单次点击、监听清理保持。
2. DOM保底与原生响应共用局部闭词汇分类函数。优先读可见alert，其次正文只识别明确错误或验证要求；静态“验证码”表单标签不再直接判人工验证。没有原生消息/body落盘或回传。
3. jz1.html原通用note遮蔽具体error。新增afAccountFailureMessage固定中文映射，登录、系统登录、点众绑定、小程序与回传充值候选使用同一说明；准确区分凭据拒绝、验证码、原因未明、认证超时、版本变化与执行位忙。九州timeout/operation-timeout明确说明等待有效扫码确认超时并保留原窗；不改扫码与票据有效性流程。

## 执行验收

D全新source-only快照：/tmp/account-pool-panel-error-dx0_l2mk。只复制源码282件，无config、真实账户档、profile或台账。使用~/.local/node25/bin/node运行，各命令最终exit0：

| 回归 | 通过项 | 实际覆盖 |
|---|---:|---|
| qm-login-response-selftest.mjs | 224/224 | 生产七猫登录函数、合成原生事件、混合密码/验证码、服务异常、English拒绝、DOM标签、成功身份闸 |
| account-error-ui-selftest.mjs | 274/274 | 实际runtime→panel请求回调→前端五类handler，具体码优先泛note、输入保留、九州超时、全页脚本解析 |
| qm-login-wait-selftest.mjs | 13/13 | 慢表单与单次点击 |
| runtime-auth-contract-selftest.mjs | 67/67 | 生产runtime与manager身份/版本/发布契约 |
| login-candidate-handoff-selftest.mjs | 34/34 | 生产登录回包与首刷候选锁交接 |
| account-pool-e2e-selftest.mjs | 29/29 | 真隔离panel HTTP，run-disabled、无真实平台请求 |
| accset-diagnostics-selftest.mjs | 66/66 | 安全诊断闭词汇 |
| account-session-policy-selftest.mjs | 34/34 | 生产消费者与合成身份 |
| panel-run-cleanup-selftest.mjs | 40/40 | 生产控制器任务清理 |

合计781项，包含预期拒绝，不能折算真实认证或投放成功率。Mac仅node --check三份mjs，未执行跑手。首次新UI夹具的点众绑定场景缺点众节点导致请求数0，已仅补夹具，生产无降级。初稿English正则转义经主验收发现后已纠正，224项包含wrong password/invalid credentials/password is incorrect/user does not exist。

## 发布与会话版本

执行子代理未发布生产、未重启panel、未写机器1。发布/防覆盖/MD5由主代理验收补记。此轮目标5文件：cred-login-test.mjs、panel/jz1.html、qm-login-response-selftest.mjs、account-error-ui-selftest.mjs及本报告。

cred属于probeSessionVersion源清单，改动会变化版本。panel每次getCurrentSessionVersion动态现读，cred每次子进程现读，HTML每次请求动态serve，因此无需为本补丁强制重启。人工会话沿现有verifiedLoginTestSession在原窗做native身份复核，自动组按现有恢复/认证策略；不绕过版本/身份闸，不强制重登全部平台。

未验边界：本轮未重新提交真实七猫认证，当前平台拒绝须由用户在原账户行核对并显式测试；若新分类显示验证码则完成平台验证。九州真实有效扫码仍是外部认证前提。分类与展示修复不代表两平台已真实登录成功。

最终DOM邻接回归补充：明确“密码错误”旁边静态“验证码”标签不能反转为人工验证，包含同一行和换行两场景；只收窄正文验证要求语法，原生响应仍优先验证码。最终响应224、UI274、慢表单13、HTTP29重新运行均exit0。


## 七猫同组手动成功后的独立样本取证

作者明确同组凭据手动网页登录成功后，取消“继续核对密码即结案”的推断，进一步检查自动链路。以下安全取证由主代理授权执行，未读取runner/config*.json，未输出凭据、其hash、原生消息或原生body；保存档仅作为独立受控样本，绝不等同于作者本次尚未保存的页面输入。

- 公共原生代码确认：当前七猫login组件是Vue3/Ant Design，登录由原生onClick handler读取userName/password，组包account_name及window.btoa(password)。Ant原生input/change监听会emit update:value，源码没有isTrusted拦截。没有依据替换为自拼API或修改加密算法。
- 新scratch合成值执行现役testQimao函数及findLoginBtn：DOM两字段与合成输入相等，唯一原生登录按钮且elementFromPoint命中正确front表单。Fetch在网络发送前拦截唯一登录请求并abort，account_name与输入相等、password与原生btoa输入相等、原文密码未发送，全部true。该步无真实凭据、无平台登录请求，排除setter未更新Vue/点错按钮/组包不一致三项。
- 经主代理批准，D已保存bid-3作为独立样本一次headless认证：click1、原生请求1、原生响应1；DOM及请求account_name/password与样本输入相等，password确为原生base64。HTTP200、业务code400，原生文本仅内存匹配明确凭据拒绝=true，验证码/限流/账户禁用/服务异常均false；没有原生认证身份，页面无弱密码弹窗/首次改密/验证码。
- 再经主代理批准，同样本同生产函数仅切headed，一次click/请求/响应，结果完全相同。该对照排除本次headless形态为拒绝原因；两次scratch均清理，无持久会话、快照或候选可继续验证。不得把未过认证写成候选链路成功，也不继续重复保存样本认证。
- 当前关键证据缺口：作者手动成功的实际输入与保存样本是否同值尚无法从执行机证明；D现有可连接页面中未找到本次jz1账户输入或七猫手动窗口。下一步必须使用作者本次实际账户行输入，通过正式testlogin或能安全读取该原页的方式核对；不要求密码发聊天、不用旧保存档冒充、不把平台对独立保存样本的拒绝推断为作者输入错误。

本轮决定性取证没有发现值得改动生产输入/组包/形态的证据，因此未作猜测性代码变更。现有分类/展示修复保持，进一步真实登录/身份→快照→恢复→候选验证依赖本次实际输入对应的有效认证。


## 作者本次测试成功与首候选续验

作者再次测试后，D正式诊断2026-11-18北京时间19:28:18.675，七猫testlogin request0324cbbb-6634-4ea3-9c13-72cc0ace74e4真实ok。此前对旧保存独立样本的拒绝不再作为当前认证阻塞。19:28:44.849首probe request4649243a-6deb-4758-8b91-822189b235f3为unclassified-failure；19:29:03.369与19:29:24.431后续probe真实ok。

首probe按jz1登录成功立即afProbeMp流程推断是小程序枚举，但历史日志没有kind及原生error详情，因此不能当作具体phase实锤。后续成功不等同首刷缺陷已根治，不新增无证sleep或改写登录。

执行子代理取得现有七猫worker36989同身份只读证据，持session-worker与port两租约：loggedIn=true、complete、4个selector、原生readQmIdentity通过。现役完整paramsProbeMiniapp（qm-env UI枚举→qm-run1原生whoami）成功5候选、身份存在；单独现役qm-env仅小程序枚举exit0，6条含“全部”由聚合器剔除后为5条，无导航/selector错误。未传旧凭据、未登录。

随后仅在同租约内capture当前有效cookie/storage快照，释放当前worker，不改其身份；新scratch恢复同一快照→原生readQmIdentity精确比对→首次完整probeMiniapp。真实结果ok=true，5候选、identityMatches=true，完整probe21.909秒，零登录请求；新scratch已清理。当前已授权的认证→捕获→恢复→原生身份→候选链路真实通过，未创建链接/商品/策略/广告。

历史首probe失败此次未复现、细因仍未实锤，保持观察边界；没有依据修改qm-env/qm-run1或延时掩盖。第一条cold尝试在捕获前未完成，随后的明确分阶段取证成功；不将一次未分类取证错误归因真实业务。


## 主代理发布收尾

首批四份代码19:14:53经D防覆盖check、备份、逐件MD5与mark后发布；/jz1.html实际HTTP字节MD5与磁盘一致。其后九州会话与缓存修复一并完成，D最终PID228693、build7d948f0217008aca；原进程环境保留，未编辑凭据。用户本次七猫19:28:18正式登录成功，19:29:03/24候选成功；生产完整小程序消费者返回5项并核身份，原会话快照→新scratch恢复→原生身份→首次候选也真实成功、零登录请求。旧19:28:44首probe失败无kind和原始详情，当前及冷恢复均未复现，未把后续成功谎称其历史根因已修，亦未无证加wait。

验证层次：本轮七猫错误与UI隔离9套781断言通过；九州新版业务链核心502断言与保存机制73项、缓存专项83与HTTP29分别通过，含重复覆盖不能相加冒充独立业务场景。真实七猫当前认证/候选/快照恢复候选均成功；九州原窗认证/小程序/模板/缓存probe/refresh均成功。真实账户档最终保存、L1建链和广告提交未由agent执行。

同步范围沿此前作者只完成D的裁决：Mac真源与D本窗口代码及报告对齐，M1未发布本轮增量，C未操作。原始manifest中的各机私有acc-sets、组合账、config-jz差异保留，禁止为归零互推；不把本窗口一致写成三端全部一致。
