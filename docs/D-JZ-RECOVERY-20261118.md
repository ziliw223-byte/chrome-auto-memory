# D 九州业务会话恢复根治 · 2026-11-18

## 根因与纠正

用户明确已扫码仍报错。主代理在同一D原窗口36973确认真实业务页存在，精确HTTPS域vuebookshopadmin.hudonggz.cn有BOOKSHOP_DISTRIBUTION_TOKEN，使用该token GET open.duanju.com/v1/user/detail，AuthSSO服务返回HTTP200、code=ok及真实id/app_id/wechat_app_id/name。

原verifyJzTicket把扫码callback的open_id/undid反复POST agent.platform/list；该list是一次性回调消费，浏览器已消费后Node补调401，不能用来证明业务掉登。QR、签发、selected消费者与jz-api多次重用list，导致用户已登录仍报票据无效。--renew重导航还会清掉既有回调/业务结果。

第一轮可重复list夹具125/59等共247项建立在错误平台假设上，不能作为根治验收，已由本轮替代。两个旧入口jz-qr-recovery-selftest与jz-session-api-selftest明确转入新版实际业务消费者测试，不再保留误导绿灯。

## 新版最小闭环

- jz-ticket：version2、kind=jz-business-token-v2；固定原生origin的GET user/detail、redirect=manual验证身份，绑定id/app_id/wechat_app_id/name组成proof。401、错域、缺字段、换主体/小程序/名称拒绝；callback-only旧票据零网络拒绝。
- QR：原同口通过生产connectSessionPage读取精确HTTPS业务域localStorage token，前后token稳定、等待5秒后二次原生身份确认，再限定runner/tmp/account-session-v1内0600原子保存。已有有效业务页0导航、0新Chrome、0list、0generate。无业务认证时只等待原窗完成；callback只是线索，不再当成功凭据。失败不覆盖旧票据，不打印token。
- session：旧callback proof只能在显式测试且进程/port/profile归属相同的原窗口升级；新版authFingerprint带schema前缀，固定持久字段可跨panel重启读回，已有v2继续expectedProof绑定，换主体拒绝。没有伪造旧proof为新proof。
- jz-api：JZ_SESSION_FILE必须新版verified业务token，直接同token读取当前真实小程序与模板，跳过list/generate，不回旧缓存、不借其他账号。候选仅当前业务小程序，不冒称完整授权列表；统一剥平台名前缀，JZ_APP_NAME裸名exact命中，运行档idAnchor核真实wechat_app_id而非用户id。
- params-probe保留原生whoami；whoamiGate九州生成/比较真实小程序anchor，所选档序列化后makeRunContext→jz-api继续核验。其他平台分支不变。

## 本轮验收

D source-only：/tmp/account-pool-jz-business-w9sr2hsh。仅源码，无config/生产账户档/profile/账；夹具拦fetch/WebSocket，真实平台请求0、list0、generate0。Mac仅语法检查。

| 回归 | 最终结果 | 证据 |
|---|---:|---|
| jz-ticket-selftest | 46/46 | 新版固定GET、身份四字段、错域401、proof变化、callback-only零请求拒绝 |
| jz-business-session-selftest | 153/153 | 实际QR子进程、token稳定与原子失败；实际jz-api小程序/模板；makeRunContext及wrong anchor拒绝；controller同窗升级/持久读回/selected消费者；真实probeMiniapp与probe聚合器子进程 |
| account-pool-e2e-selftest | 29/29 | 实际隔离panel HTTP，run-disabled |
| account-error-ui-selftest | 274/274 | 生产runtime→panel→UI安全错误链 |

共502项断言全部exit0，含预期拒绝，不能换算真实登录/业务写成功率。测试初次context漏L1_ACC_SET与多余局部parser提取缺allJsonValues，均只修夹具，不放松生产闸。旧两个入口导入同一153项测试，重复运行不得重复累加数量。

真实扫码恢复、候选、保存/读回与L1建链前消费现场验收由主代理发布后执行；未执行真实建链/策略/广告，不把隔离验证称为真实业务成功。

## 发布交接

本轮六生产：jz-ticket、jz-login-qr、jz-session、jz-api、params-probe、acc-sets；四测试：jz-ticket-selftest、jz-business-session-selftest、新语义兼容入口jz-qr-recovery-selftest/jz-session-api-selftest；本报告另补验。执行子代理未发布生产、未重启、未写机器1。主代理负责防覆盖check、精确文件MD5、D安全重启及原records恢复；不得同步私有新版token票据。

jz-session与ticket被panel静态import，必须安全重启才能全部生效；现有原窗口与records持久保留。已有SOURCES包含QR/session/ticket，无需改guard清单；源码版本变化继续原窗原生核验。旧callback私人票据为明确破坏式安全升级，不能宣称无条件兼容。


## 主代理正式发布与真实验收

2026-11-18北京时间19:31:12，六份生产模块与四份测试经sync-overwrite-guard check通过，仅发布D、逐件MD5核对并mark。未改机器1或机器C。确认L1/L4/账户操作及L5/L6均无在途后，保留原进程环境安全重启D panel，PID225350、启动build ca612d376062db2c、buildFiles228。未编辑panel.mjs或session guard。

主代理在正式API以原持久归属记录和同端口36973执行testlogin，不新建Chrome、不重扫、不导航业务页：request a1ceaa6e-7e9b-40c3-a8be-446a252cf1b0，ok=true、exit0。随后正式probe miniapp成功，1个当前真实业务小程序、anchor非空；选择该候选后正式probe tpl成功，回传201项、充值201项、anchor与首步一致。19:31:53完成；新版私有票据version2/kind=jz-business-token-v2、权限0600、token及proof存在，未输出原文。

这是真实原窗恢复→持久会话→小程序→模板候选4/4成功；隔离assertions数量不充真实业务成功数。未创建推广链接、商品、策略或广告。新扫码等待分支、账户档真实保存及L1真实建链未以现场写入验证；保存/读回与所选档context→L1输入消费已由隔离生产链验证。后续选择另一业务主体须在该身份自己的原窗口完成选择并重测，不能借当前主体token冒充完整微信授权清单。
