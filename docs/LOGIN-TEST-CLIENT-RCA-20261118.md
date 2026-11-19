# 三客户机宜阅测试登录排障 · 2026-11-18

## config.json 缺件

三客户机 xdn/xyj/wyh 均缺 runner/config.json（只核存在性、未读取凭据）。客户分发包按设计排除 config*.json，但 cred-login-test.mjs 宜阅 form/dry 分支为取入口仍调用 configCreds 无条件读取 config.json，登录前直接 ENOENT。

Mac 真源 runner/cred-login-test.mjs 已将宜阅 form/dry 改用仓内既有公开入口 http://yft.onefun.net，不依赖该凭据文件；--from-config 保留读取，缺件时返回 config-missing。该增量已包含在客户机后续新版中，未补拷作者凭据。Mac/D 本次初始修复 md5=63acba14b4a405d4c2b73957e51fd197。

## 会话发布拒绝 · PID归属检测修复

作者随后确认新错误发生于徐丹妮/宜阅。三客户机同时被另一窗口升级登录恢复系统：客户 cred-login-test.mjs md5=9203901c8ac98a37dd7b2ab56c463d56、panel.mjs 初始 md5=5b5c19b17002506dc63ec692a42e1d32。该发布未进入 Mac 正式仓；禁止用正式仓旧 panel 覆盖客户新版。

安全证据：xdn 既有日志三次宜阅登录子进程 exit=0；发布拒绝的 reason 未记录。现存三个宜阅 scratch 会话只读核验：原生身份、浏览器实例、认证证明即时及延时1.6秒均通过。用实际 chromeCtl.profilePath、loginTestProcess、psScanRaw 核对进程，原扫描与显式UTF8扫描均3/3匹配，故编码故障未获实锤，不能当成本次根因。

在逐机防覆盖 check 通过后，只给客户新版 panel 的发布拒绝分支增加白名单错误码与 pidPresent/ownerValid/browserPresent/proofPresent/identityPresent 布尔日志；不输出账号、凭据、Cookie、存储或身份值。未改变验证闸、未重新登录、未清理已有测试会话。诊断版 panel md5=a8ba4e8a40ccc714437e1903b65dd043，三机均已部署，原件备份在 runner/tmp/panel-before-publish-diag-20261118.mjs。三机新面板进程晚于文件写入时间、各仅1进程、ping正常。xdn 生命周期188断言、xyj身份校验134断言通过，wyh语法检查通过。

作者再次测试后返回 session-owner-changed。xdn 2026-11-18T05:27:45.921Z 安全日志实证：exitCode=0、pidPresent=false、ownerValid=false，而 browserPresent/proofPresent/identityPresent 均为 true。直接故障是面板无法匹配刚保留的 Chrome 主进程，并非密码错误；旧历史现场不足以单独实锤为缓存或编码，禁止把假说冒称事实。

认证此前调用形态灯共用的 psScanRaw：复用1.5秒缓存/进行中扫描，超时可返回部分输出，且Windows未约定UTF-8；这些结果不能可靠证明认证进程归属。结构修复增加 runner/login-session-process.mjs：认证每次独立发起并等待完整扫描；Windows限定chrome.exe、显式UTF-8与流式解码；精确端口、绝对profile、唯一主进程，拒绝renderer/重复标志/多匹配/超时/非零/部分输出。Windows仅规范化分隔符和大小写，POSIX保持大小写。客户既有PID/browserId/原生身份闸不放宽。两版probe-session-guard的SOURCES均加入新模块。

Mac正式仓与客户恢复新版各在自己的最新基线上做同一增量，不互盖。新模块md5=895e4db2f4649275fa13526ca8e5b866；39项实际生产函数离线断言通过。xdn现存宜阅会话的新函数PID匹配与原生身份复核通过，全程未重新登录或清profile。正式仓panel新hash=7962b5e93f6688751cf9293230c266d8、guard=5b22eb7934e20ffba0506469c940d27b；客户panel新hash=ea06bd9e8ca7dcfa3fe9a36cf993eccb、guard=0e65402f0b39e5e8eff0000082cfcf9f。

D机四件源码已过防覆盖check后更新，语法/39断言通过，保留原环境安全重启，ping正常。客户三机四件差集已发布成功：每台39项断言exit 0，四件MD5逐项一致，ping正常、仅一个panel进程且启动晚于源码写入。备份为各机runner/tmp/owner-fix-backup-20261118/。认证检测仍要求唯一PID、同一profile/port/browserId及原生身份；未代用户重新输入账密登录。

## 证据与同步边界

本轮证据与客户诊断发布补丁在 /tmp/retained-identity-20261118/（只含源码及安全诊断，不含凭据）。客户新版基线源为 ~/.codex/workspaces/login-recovery-20261118-1794973541/customer-release/payload/。

机器1 100.124.192.63 Tailscale Online=false、SSH超时，覆盖预检未通过，未推送。Mac/D受管清单362项中既有 runner/config-jz.json 哈希不同，未读取或覆盖其内容。默认三端核对挂起，不能宣称三端一致。D机曾SSH两次超时，后恢复；本次四件修复已对齐并安全重启。新增RCA/关键词文档按防覆盖流程补推，终态核验记录见证据目录。机器C未涉及、未推。

## 本轮收尾

- 标识：三客户机宜阅测试登录；分类C；本会话3轮规划/执行/证据验收。
- 症状：初始ENOENT；后续session-owner-changed，实证初始PID未匹配。
- 根因事实与修复边界：认证曾依赖UI缓存/可部分返回的通用扫描；改为独立完整扫描。历史瞬时漏PID的编码/缓存单项原因未获实锤，不冒称已复现该瞬间。
- 验证：三客户机各39项生产函数回归exit 0，另188+134项现有集成回归通过；发布后从实际已部署模块对xdn现存宜阅会话只读核验，ownerMatches/enrollOk/verifyOk均true。四件补丁×三机12项哈希全等且guard已mark；三机启动时间晚于文件写入，ping正常。
- 默认同步：本次源码与文档Mac/D已一致并mark；两端清单各365项，既有runner/config-jz.json差异1项保留、未读取内容。机器1仍离线，默认三端核对挂起，不能报告三端不一致0。机器C未推。
- 业务处置：未运行建链、存策略、上传等业务；未代输账密重登、未清理浏览器profile。
- 待外部条件：机器1恢复在线后才能补默认同步；客户可在页面自行再次测试宜阅。部署、只读验证与技术失败记录均保存在上述证据目录。

## 后续完整闭环结案

后续小程序/回传充值再次报config缺件，暴露了本报告前半段只验登录的不足。完整修复、真实26应用矩阵、隔离保存与L1前写验收，以及最新三端并集结果以 [宜阅账户配置链闭环](YY-ACCOUNT-CHAIN-CLOSURE-20261118.md) 为准。当前机器1已恢复并完成公共源码并集核验，早先离线/冲突记录是当时状态，不再是未办事项；各机私有数据仍按政策保留。
