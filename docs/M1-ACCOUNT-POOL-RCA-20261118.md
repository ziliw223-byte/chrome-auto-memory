# 机器1账户池日志根治 · 2026-11-18

## 证据与根因

扫描机器1历史log文件1405份、128759行；备份可能包含重复事件，不将计数当唯一请求数。当前结构化诊断快照92行：点众多次run-fail exit1、七猫run-fail两次、掌阅session-worker-port-busy一次后成功、边锋operation-timeout一次。其余平台存在后续成功交接，不将历史失败全部推定仍在发生。

已实证两项程序根因：

1. 新账户共享worker没有继承独立登录测试的窗口尺寸。其viewport=780×437；点众登录按钮中心383,400实际命中京ICP备案链接，页面跳往beian.miit.gov.cn，随后绑定读取wrong-origin。独立测试viewport=1400×813正常。不是密码错误，也不是建链API失败。
2. cred-login-test包装异常为run-fail，diagnosticReason优先采包装码，runtime再次丢失内层原因，managed分支未记录child，导致反复失败无法定位。

## 根治

作者追问“页面哪有点击不都是api吗”：确认建链/策略主体为API，但账户池旧测试登录确有浏览器坐标点击。点众测试登录现改为原生POST /admin/index/login：使用当前独立会话表单token及cookie，同源校验、一次POST、原生成功码、人工验证码/改密明确拒绝，再核原生owner和绑定列表。新模块dz-login-api纳入会话版本签名。不是纯Node无浏览器登录；浏览器仅保留该身份cookie及执行fetch。

共享worker统一1400×900；既有worker复用时重置后设置相同viewport。剩余使用点击的七猫测试登录增加布局稳定/字体加载及elementFromPoint命中核验；不能把它写成全平台登录已纯API。点众成功闸严格限定业务同源，任意离开login不再等于认证成功。

诊断改闭合原因码优先，点众bindings/owner/API错误单独分类；runtime和manager向panel传递固定stage/exit/signal/timeout，managed child/result关联同一requestId。不记录原始stdout/stderr、密码、token、cookie/storage或完整回执。

## 验收

- 机器1本机source-only隔离目录，远程内存使用该机已存bid-2账密，未复制或输出凭据；不动生产注册表/快照/共享worker。
- 点众原生API登录：A槽exit0约2.6s、B槽exit0约2.5s，均retained、owner及绑定6项通过；七猫exit0约5.2s，身份/保留通过。
- 后继真实只读候选：点众A回传2/充值4；B回传2/充值5；七猫小程序5、回传9/充值5，三组原生身份均与认证回执一致。
- 隔离回归：诊断86、runtime73、managed HTTP192、交接36、会话策略34、真实panel基础HTTP29、按钮与同源23、点众API44、等待22、七猫慢表单13、七猫原生响应224、点众绑定10，共786项全部通过。预期拒绝包含在内，断言数不等同业务成功率。
- 人工平台不自动填登；边锋历史超时不能声称已消除人工认证前提。掌阅端口忙有后续成功，未发现持续锁泄漏证据，未盲目重构。
- 未创建推广链接、商品、策略或广告；真实业务写入零次。保存/后继消费由隔离生产控制器夹具覆盖，不改真实账户数据。

发布与三端核对结果以本次最终回执为准；存在并行窗口未发布的公共源码，禁止为全量MD5归零而覆盖其代码或同步私有数据。

## 正式入口复验

机器1面板在无在途、无直属子进程且L5/L6锁均不活跃时，以原argv/env重启，浏览器窗口与本机数据原位保留。正式/api/accsets点众A/B testlogin均ok/retained，约3.7s/3.5s；七猫复用成功约5.5s；注册表SHA256不变。点众双槽回传/充值候选正式API均成功，A=2/4、B=2/5；七猫正式小程序5项。

另发现候选响应先于异步快照与租约清理返回，紧接下一槽请求会收到probe-busy；修复为响应前drainWorkReleases再releaseProbeLock，真实生产回调回归36项通过，覆盖候选响应时租约/平台闸已释放。该闸仍保留真正并发时的拒绝。
