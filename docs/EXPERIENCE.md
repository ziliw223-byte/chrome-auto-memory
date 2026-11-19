# 跨机共享经验库（cross-machine-learning）

> 模板与纪律见 skill `cross-machine-learning`（第②/④节）。只借打法不抄进度；凭据红线照旧；记录写给「下一台遇到同样问题的机器」看——先写判断特征。

## 2026-11-12 · L5 掉线后续跑连灭 pre=SESSION_REFRESH_FAIL（mobgi-login 按端口判 A 取凭据 ENOENT，被吞成「换票 exit=1」）+ 上传提速 A/B 半份并行 · 产出机机器C
- 判断特征：机器掉线回来 L5 `/resume` 连续灭在 pre 段 `SESSION_REFRESH_FAIL`，keepalive 日志「换票 exit=1」且 **stdout 空**、探活 `code=-10002` → 本条。**「换票 exit=1」是被吞掉的病灶**：cl-keepalive 只回显 mobgi-login 的 stdout，真实异常（ENOENT 栈）在 stderr 不打——看到 exit=1+空 stdout 先想「死在打凭据行之前」。
- 根因：掉线超时 → 9226 创量会话过期 → 设计好的自愈换票 `mobgi-login(9226)` → `accountForPort(9226)` 按 A 侧 `START[9226]` 判 **A**（纯函数无机器维度）→ 机器C 只有 `config-mobgi-c.json`、无 `config-mobgi.json` → `readFileSync` ENOENT 未捕获崩 exit 1。会话过期是果，按错账号取凭据才是病根。
- 处置：`runner/tmp/mobgi-login.mjs` 加锚定段——推导档凭据文件本机缺失时按本机服务集 `resolveAccounts()`（env L4_ACCS > machine.json > hostname 兜底 `DESKTOP_30EVFLN→C` > ['A']）**唯一定锚**：恰 1 候选且凭据存在 → 锚定（warn 一行）；0/多候选 → exit 6 停问禁猜；推导档凭据存在 = 零扰动（存量机行为逐字节不变）。Mac 改码 → node --check → scp；⚠️ `runner/tmp/` 不进 sync-manifest，**分发=显式 scp 各执行机**（已推 Mac/机器C/电脑D/机器1 四端 md5 `e13c73e00a2a19085ac0d0ad2bed6bd0`）。
- 同日附带（作者令「C侧上传提速」）：`tt5-orch.mjs` 上传队列 A/B 半份**并行**（2026-11-11「半份间串行」改并行：同半份仍互斥、换票仍 withKa promise 链互斥、`cl-slot CL_SLOT_MAX=2` 兜底总并发=10-30 作者拍板的内存安全档；两半份目录 l5-A/l5-B 天然不碰）。依据：上行探针单流 2.0MB/s → 双并发 4.3MB/s（≈2×，同时 L5 还在传 3.8 不塌）＝单流受连接数限制、上行有余量；实盘 A/B 双 cl-upload 同刻（.slot-1/.slot-2 各持其一）批尾 95min 跑完 98 本。⚠️ **加 Chrome 上传口无用**：L5=CL_IDS 纯 API 模式，文件字节 Node 直传 TOS 不经浏览器，口只挂小 API 标签页。tt5-orch 四端 md5 `ec27a39210287cd775cde3bdf3168746`。
- 适用范围：① 执行机 L5/换票失败排障——判断特征「换票 exit=1 空 stdout」→ 查推导档凭据文件在本机是否存在（`ls runner/config-mobgi*.json`）；⚠️ mobgi-login 显式 `ACCOUNT=` 与端口推导冲突会 exit 6，机器C 上的正路=不带 ACCOUNT、靠 L4_ACCS/hostname 锚定。② L5 上传慢优化：先量化（up_file 速率/秒传占比/上行双并发探针）再定案，瓶颈在「单进程逐件串行+半份排队」不在端口；改队列须 pause→改码→check→四端分发→resume（断点安全，秒传幂等）。
- 状态：已验证（机器C attempt 7 全绿：成功 98 / 失败 1〔《京城第一作精》下载 404 存量问题，待裁决〕；exit 0）

## 2026-11-12 · 客户机卸「会拦截的软件」：丹妮机电脑管家 GUI 卸载链（静默参数全灭 → 交互任务弹窗 → 截屏点按钮）+ 海燕机实为 360/云吞残留 · 产出机徐丹妮/文海燕机
- 判断特征：作者令「卸电脑管家之类会拦截的软件」→ **先盘点再动手**（注册表 Uninstall 三处 + 服务 + 驱动 + 防火墙 Block 规则 + Run 自启，一次列全）；两机结果可能与预期不符——**徐丹妮机有腾讯电脑管家，文海燕机根本没有**（skill 里「海燕 22 被电脑管家拦」是旧账，现 sshd 只监听 2222、22 无监听属配置态非拦截），海燕实际残留=360 系（画报进程/guard 服务/防火墙规则/三个目录）+ 云吞下载器。
- 丹妮机卸载链（腾讯电脑管家 13.3，自我保护开着）：① **静默参数全灭**——`/S` 恒 exit 104、`silence`/`-ud`/`skiprtpprotect` 等内部 token 弹 GUI 挂死不动（strings 里挖到的 `uninst -from=qqpcmgr -param=/S` 也不认）；`sc stop qmbsrv`=Access denied、杀进程 Access denied（**High 完整性管理员也挡**，自我保护驱动 qmbsec/TFsFlt 在跑）。② **正解=交互式计划任务弹 GUI**：`schtasks /ru administrator /it` 跑脚本 `Start-Process Uninst.exe` → 窗口落 console 会话（session 1，客户桌面可见）→ **同任务内 `SetForegroundWindow` 置顶 + `CopyFromScreen` 截屏** → 本地看图定位按钮坐标（「继续卸载」在 882,755）→ 再起一个交互任务 `SetCursorPos+mouse_event` 点击 → 向导走完。③ 卸载完成判据=**注册表 Uninstall 项/服务注册项/驱动注册项全 GONE + 62~146 文件进 PendingFileRename**；残留「内存僵尸 qmbsrv + qmbsec/TFsFlt 驱动 + 目录 8.6MB」**重启才清**（自我保护进程 Access denied 杀不掉属预期，别当失败）。
- 海燕机清理（360 系 + 云吞，全部无卸载项或进程自启型）：杀 360huabao 进程 → `sc delete 360bpsvc` → 删 Run 自启 → **删 24 条 360 防火墙 Block 规则**（`Remove-NetFirewallRule` **不支持 `-Force` 参数**，传了整段报错删不掉）→ 删 360safe(500MB)/360huabao(90MB)/360se6(500MB) 目录 → 云吞 599MB：杀进程+删 Run+**强删目录**（无卸载项）+ 补删 Uninstall 注册残留键（第一遍漏了，`UninstallString -like '*yuntun*'` 二遍才清零）。
- 操作坑（本批踩过的）：① ssh 内联 `powershell -Command` 嵌套双引号被远端 cmd 吞 → **长脚本一律 scp 上去 `-File` 执行**（EncodedCommand base64 超 8191 字符 cmd 行限同样会截断）；② 诊断脚本纯 ASCII + `[Console]::OutputEncoding=UTF8`（GBK 吞中文引号，库内旧条目同款）；③ `param()` 必须脚本第一行、括号数错=ParserError 整段不跑（任务退出码 1，先 `cmd /c ... > log 2>&1` 抓错再修）；④ 本地 `grep -E '[a-z\-]'` 字符范围坑、zsh 反引号/`$VAR` 不分词；⑤ 临时任务（Uninst*/wf* 等）与 `C:\Windows\Temp` 诊断文件**收尾全删**（含客户屏幕截图，隐私）。
- 适用范围：三客户机卸载任何带自我保护的安全软件（2345/电脑管家/360 同理，库内 11-09 2345 条互补：那条说「GUI 在 SSH 会话不可见」，本条补「交互任务弹窗 + 截屏定位 + 坐标点击」可无人值守走通）；⚠️ 丹妮机**待重启**才彻底清光（作者令「等」，等客户空闲）；⚠️ 海燕机 ssh 直连=端口 2222（config 已写死 Port 2222），22 不通是常态非故障。
- 状态：已验证（丹妮机重启收尾待作者择时）

## 2026-11-12 · 九州换回传模板的客户机取值链路（401 收值 → 枚举取 id → 四点落档）· 产出机谢雨洁机
- 判断特征：作者给「平台配置卡」（链接/抖音小程序/回传模板 NB+常规）要换客户机九州配置 → 落点=`account.json l1.platforms.九州.A.{std,nb}` 的 callback+recharge.1/.2 **四点同值**（九州回传=充值同模板一值两用）+ `L1_NB_TPL.九州.A`；链接=跑手 BASE（open.duanju.com 硬编码）、小程序=身份键（config-jz `users[].user_id/miniapp_app_id`）与 MINIAPP/l1 miniapp（**创量侧名不带渠道前缀**，见 11-09 文海燕条）——卡片一致即零动，只改有差异的链。
- 关卡1 SSO 401：探针回 `401 ErrorUserAuth 请重新登录` = config-jz undid/open_id 过期 → 人工 9250 有头窗扫码（登录页 `https://open.duanju.com/admind/login.html`）→ `node runner/tmp/jz-cfg-refresh.mjs 9250` 收值（值不回显）→ `--who` 看 sessFp/长度核刷新。⚠️ 参数顺序坑：PORT=argv[2]，只读档必须写 `<port> --list`，写成 `--list <port>` 会拼出 `NaN` 端口 URL。
- 关卡2 id 禁猜：jz-api 按 id 命中、**空 id 静默回落 config-jz 旧模板**（错绑比不改危险）→ 新模板 id 一律枚举实测：`node runner/tmp/jz-tpl-name.mjs <user_id> <关键词>`（零写入，回登录态+命中行）；带后缀名（如「抖超超小全回传why」）同表近似名多（why抖超超小 6845／抖超超小全回传 6893…），**精确名唯一命中才落档**。
- 处置/验证：谢雨洁机 NB 超超小-抖(6626)→**抖超超小全回传why(6937)**（callback+recharge.1/.2+L1_NB_TPL 四点落档；attrib ±R 口径见 11-11 EPERM 条），盘上原始字节（base64 分片回读）复核一致；常规 抖小卡50(6700) 卡片本就一致零动。
- 适用范围：三客户机九州换模板全链；⚠️ ssh 直读中文必乱码 → node 输出走 60 列分片 base64 本地解（长单行会花码）；改 account.json 后跑手即刻生效、面板显示层待重启刷新（11-11 EPERM 条口径）。
- 状态：已验证

## 2026-11-11 · 客户机 L5 页「刷新不恢复」根因=页面修复自带 JS 语法错整页脚本死 · 产出机徐丹妮机
- 判断特征：L5 页面刷新后书单/进度/按钮全无响应（形似「什么都没恢复」），但服务端批全程正常（`/api/l5/status` running=true、pid 活、逐本进度在涨）→ 先查页面脚本是否整体没执行（按钮点了无 toast、浏览器控制台 SyntaxError），别去查恢复逻辑。
- 根因：页面层修复 `effPrefix()` 多一个 `)` → 内联 `<script>` 整体 SyntaxError → `loadDraft`/`pollStatus`/事件绑定全部不跑；分发前只做了「curl grep 内容在」验证，无语法闸（四端 `node --check` 只覆盖 `.mjs`，`.html` 内联 JS 裸奔）。
- 处置：修括号；顺手两处加固——① 运行态无直播流（队列自动接续/刷新后）时日志框显式出「已接回运行中批 <run_id>」提示（原「运行日志待命·点运行开始」像死页）；② `syncInputBooks` 在画像选项未到齐/待恢复（`!FOLDS_LOADED||PENDING_FOLD`）时不剪草稿（防刷新竞态把书单剪空）；内联 JS 抽出 `node --check` 过后五端重发 md5 全等。
- 适用范围：一切改 `*.html` 内联 JS 的分发——**必须先抽脚本 `node --check` 再推**；「curl 看内容在」≠「页能跑」；客户机页面坏了 ≠ 服务端批坏了（先 `/api/l5/status` 分离两边再定病灶）。

## 2026-11-11 · L5 暂停键 win32 失效 + panel 重启孤儿批连环误杀（12 本假跑判死）· 产出机徐丹妮机（根治推三客户机）
- 判断特征：按「暂停/停止」后流水线照样继续跑下一本书、`l5-pause.flag` 残留；panel 重启后在途批消失/卡死，下次对账「假跑：无在跑进程 → 判失败，需作者补跑」把在跑/成功书整批判死；续跑（「继续」）批的队列行永不结算、成果不入册。
- 根因：① 暂停/停止=写 PAUSE_FLAG → SIGTERM → 编排信号处理器落 phase=paused/err=stopped——**Windows 上 SIGTERM=TerminateProcess 硬杀，处理器根本不执行**（exit=null）→ 语义落不下、标记残留、批末按「普通结束」自动接续（用户停车=变杀批+继续跑；丹妮机 14:24 按暂停 3 秒后自动接续开下一本书实锤）；② panel 重启后 l5child 句柄丢失，跑完无人结算 → 队列行滞留 running，启动对账一律判「假跑失败」（丹妮机 15:12 十二本连环判死=8 本在跑+4 本被暂停误杀）。
- 处置：真源 `runner/panel/panel.mjs` 五处根治（win32 语义面板兜底）：① 暂停/停止意图记 `l5Intent`，批末 `l5AfterBatch({intent})` 兜底补落 phase=paused/err=stopped（与 tt5-orch SIGTERM 处理器同形）；暂停批剩余 running 退排队（断点续跑）、停车一律不自动接续；② `l5KickNext` 暂停标记在=停车，「继续」/队列 resume/retryFailed/kick 显式清标记（防残留标记卡死队列）；③ `streamL5Spawn` 对 tt5-orch 主跑把本批 queued/failed 队列行就地置 running → 批末正常结算（修「续跑批永不结算」）；④ `l5ReconcileOrphans` 升级：先按 state 结果行认领（成功书 done+台账入册），剩余才假跑判死（暂停态退排队）；⑤ 60s 周期对账+空闲自愈接续（停车态仍拦）。tt5-orch 的 EPIPE 防崩（2026-11-07 已有）保证跨 panel 重启 run 不崩不卡。
- 验证：三客户机 panel.mjs md5 全等（c31dddbe4a94afff86b77665a89aeeb1）+ node --check 0 + 重启后进程 StartTime>mtime + home/l5status 200；丹妮机队列重启后自动接续开跑、无新增假跑误杀。
- 适用范围：L5 面板暂停/停止/重启/续跑全链（win32 客户机必修；WSL 执行机同文件兼容零回归）；⚠️ 判断特征「按了暂停还在跑」「panel 重启后一堆判失败」→ 本条；⚠️ 部署到机器时须清残留 `l5-pause.flag`（旧残留会让新代码按「暂停停车」卡死队列）。
- **后续修正（2026-11-11 晚，同日丹妮机重启风暴 12/8/4/11 条再误杀）**：处置④「剩余才假跑判死」仍误杀在跑书（孤儿批活着/锁读瞬态失败即整批判死，判死后「失败书禁重复入队」闸又挡重跑）→ 改为**假跑一律退排队断点续跑**（L5 全链幂等：提交同名跳过/上传秒传/下载跳过），`l5TryKickAfterReconcile` 自动接续；真失败书仍由 settleRunning 按 state 结果行落 failed 不变。详见下条。

## 2026-11-11 · L5「失败一本→都不跑了」三连：L4 空闲关口掐死共用创量口 9225 + panel 重启风暴假跑误杀 + 死进程槽位拖死上传 · 产出机徐丹妮机（根治推三客户机）
- 判断特征：L5 上传段 `checkMd5 失败: {"err":"tab-rebuild-failed…"}` / `materialUploadAndSave 失败` / `connect ECONNREFUSED 127.0.0.1:9225` / keepalive「端口 9225 无响应（Chrome 实例未拉起）」exit 2/3 整批停 → 本条；伴随面板日志 `[l4] 口=9225 空闲 120s 无书 → 已关闭` 与 `[slot] 槽位 2/2 全占用（本槽心跳数千秒前），等待…` 长期空等。
- 根因（三件事叠加）：① **9225 是 L4 跑书与 L5 cl-upload 共用的创量会话口**（客户机 L5 归一 9225），L4「跑完 2 分钟无书空闲关口」不感知 L5 在用 → 上传中途实例被关 → 页内 API 全灭、tab-rebuild 拉不起 → 单件/整本失败（丹妮机 12:40 实锤 ECONNREFUSED）；② panel 进程 15:06–17:11 被反复重启 12+ 次（JZPanel 记录 + 启动横幅实锤，**死因未定位**：无崩溃栈、系统事件日志无记录，疑外部 taskkill/重启操作），每次重启对账把在跑书整批「假跑判死」（12/8/4/11 条连环，书实际在孤儿批里照跑）→ 用户观感「失败一本→全都不跑了」；③ 被杀批的上传槽位 `.slot-N` 心跳停更仍占位，死进程占槽最长空等近 1h（60min TTL 才接管）→ 后续批上传段卡死。
- 处置（Mac 真源改 2 件 → 四端同步 → 三客户机差集补推 + 面板安全重启）：① `runner/panel/panel.mjs` 新增 `l5PortBusy(port)`：L5 批在途（state.port 命中且 phase 非 done/failed/paused）时 `l4ArmIdle` 跳过关口并重臂计时（批末 l5AfterBatch 自会关 L5 口）；② `l5ReconcileOrphans` 假跑分支改「退排队断点续跑」（见上条后续修正）；③ `runner/cl-slot.mjs` owner pid 已死（ESRCH）→ **立即接管**（不再等 60min TTL；EPERM=进程仍在照常按 TTL），接管审计加 `owner_dead`。
- 验证：四端 + 三客户机 md5 全等（panel.mjs `73688d7381dee733fb326b5e46283ae9`、cl-slot.mjs `fa0dc4bae14dd61cb9b7a6fa094e3a4c`）+ node --check 0；三客户机面板安全重启（只 taskkill panel PID 不带 /T，L5 编排子进程无损）后 home/l5status 200、队列自动接续流动、failed=0（xdn done 43 排队 53 在跑 4；xyj 59/20/2；wyh 32/0/1）。
- 适用范围：L4/L5 共用创量口的全部机器（客户机 9225 归一口、执行机 9226 同理）；⚠️ 判断特征「上传段 tab-rebuild/ECONNREFUSED + 面板日志空闲关口」→ 先想到本条，禁怪登录态；⚠️ panel 重启风暴死因未定位，若再现：核对 `schtasks /query /tn JZPanel /v` Last Run Time 频率 + 面板横幅密度，**安全重启禁用 taskkill /T**（树杀会连 L5 编排一起杀）。
- 状态：已验证

## 2026-11-11 · L5/L6 在执行机（电脑D/机器C）按客户机构架整套接入：机器1 写死路径一揽子换「按机解析」 · 产出机电脑D/机器C
- 判断特征：L5/L6 面板或跑手报「目录不存在: /mnt/c/Users/lenovo/Desktop/…」、tt5-pre「拉起配置缺失 port=…」、cl-upload/tt5 下载落错桌面 → 本条（L5 域在机器1 开发，路径/profile/日志写死机器1，任何别的 WSL 机照跑必挂）。
- 根因：L5 域 9 件非 win32 分支写死机器1——`/home/lenovo/chrome-auto-memory/.b-mobgi-profile6` 等 profile、`/mnt/c/Users/lenovo/Desktop`、ttclip profile 指向机器1 桌面 11111 副本；（NODE_CANDIDATES 的 nvm 路径虽也写死但有 `process.execPath` 兜底、无害不用动）。
- 处置：真源改「按机解析」并入 `l5-status.mjs` 两个真源函数——① 桌面 `detectDesktop()`（L5_DESKTOP env > win32 homedir > `/mnt/c/Users/*/Desktop` 探测：含 text/成功文件夹/图文素材 工作目录者优先、其次非空桌面、mtime 决胜 > 旧常量回落）；② profile `clProfileDir(port)`/`ttclipProfileDir()`（env > 机器1 旧档存在即沿用 > 仓库根 win32 同名=客户机构架）；调用点=tt5-pre/cl-upload/l6-ensure9251/tt-run5/cl-upload6/bw-index/bw-find/l5-keepalive。环境按 `docs/客户机-素材生成上传-账号填写模板.md` 整套：桌面四目录（text/图文素材/爆文/成功文件夹）+ `/mnt/d/L5素材` + 空 profile 首登（.ttclip-profile/.mobgi-profile6/.b-mobgi-profile-p6，禁拷别机会话）。四端同步后 tt5-pre 实跑验收、面板重启生效。
- 验证：机器1 解析结果逐字节=旧值（零变化）；电脑D tt5-pre 架构段全绿（9231/9226 拉起+创量换票+cl_ids 取到，exit 5=TXT_EMPTY 书单未放属预期停问非故障）、机器C exit 0 全绿（书单 11 本就位）；两机面板 `/api/l5/status` dirRoot 各指本机真实桌面（潘克成/王伟）。
- 适用范围：任何非机器1 机器接 L5/L6；⚠️ 9226 profile 命名两制并存勿互换——机器1 旧档=`.b-mobgi-profile6`（B 段历史名），电脑D/机器C/win32=`.mobgi-profile6`（account.mjs START 正名）；⚠️ 执行机 L5 创量会话口=9226 与 L4 第6口共口共会话，客户机已按 2026-11-11 令归一 9225；⚠️ win32 客户机分支零改动（本条只动非 win32 解析）。
- 状态：已验证

## 2026-11-11 · 单平台常规链 L4 连环 exit 2（小程序名带渠道前缀 vs 创量侧名）→ 对齐创量侧名 · 产出机机器C（同族第 3 例）
- 现象：jz1 出参送 L4，**九州·常规 8 本 ×3 轮共 23 次全 `exit=2`**（ms 6~43s、`跑手未吐[timing]`、面板格子反复退回池空转）；**同批其它六平台（点众/七猫/知乎/番茄/边锋/掌阅）常规链全绿**，九州 NB 链亦全绿（11-09 18 次 + 11-10 53 次 exit 0）。
- 判断特征（首句分流）：**只有单个平台的常规链 exit 2、同平台 NB 正常、失败落在 6~11s（mini/panel 段）** → 九成是 `cl-run4` 小程序名严格比对拦截：`STOP: 小程序与平台不匹配——平台=X 应绑=…，模板内=…。未开 CL_MINIAPP 改写位`。核对法=只读探针列模板 `selectedMicroApp.name/app_id`（`runner/tmp/cl-tpl-cfg-probe.mjs <port> <模板关键词>`、`--mini` 档列 EBP 资产），再对「应绑值真源」：`l1-params.json platforms.<平台>.<账号>.miniapp` **有键走真源、无键回落 `account.mjs MINIAPP.<账号>`**（九州 C 恰属后者，看错文件会白改一轮）。
- 根因：`l1-params.json 九州.C` 只有回传/充值、**无 `miniapp` 键** → 回落 `MINIAPP.C.九州='一分抖音-芙蓉故事会'`（2026-11-08 作者 C 新表抄平台门牌名，带「一分抖音-」渠道前缀）；创量模板 `常规-九州`(45292) 绑定名=`芙蓉故事会` → 严格比对必拦 → **C 常规链九州 L4 从未通过**（11-08 2 次 + 11-11 23 次全灭）；此前所有九州战绩全是 NB（NB 走「模板预绑直用零改写」、根本不比对，故病灶一直没暴露）。
- 同一性硬证（不是串档）：模板 `app_id=tt4b2b3d96d429fd2f01` ＝ `jz-api` 登录态 `wechat_app_id=tt4b2b3d96d429fd2f01`（门牌名「一分抖音-芙蓉故事会」）→ 同一个小程序、两系统显示名不同；探针 9305 列 `常规-*` 9 条模板，其余七平台绑定名与应绑值逐字一致，唯九州差一个渠道前缀。
- 处置：`runner/account.mjs MINIAPP.C.九州` 改创量侧名 `芙蓉故事会`（**模板不动、`l1-params.json` L1 注记不动、九州 L1 身份值不动**——九州 L1 走 `config-jz` `users[].miniapp`，不消费本键，L1 零扰动）；口径沿用本库 2026-11-09 两条先例（文海燕机「抖音-都视故事会 vs 都视故事会」、谢雨洁机同类，作者裁决「就是同一个/小程序是对的不用阻拦」）。四端 md5 归零。
- 验证（跑手本体、全程零写入）：① `ACCOUNT=C node runner/jz-api.mjs <书>` 12h 同名复用 **exit 0** 吐契约（零建链，顺带回打登录态 app_id）；② `CL_NO_SAVE=1 … node runner/cl-run4.mjs` **exit 0**，日志 `[小程序] 与模板一致，零改写: 芙蓉故事会（instance_id=7651863362980085811）` + `[面板] 常规断言 ok` + `[api][预演] 载荷就绪 104862 bytes`（未保存策略）。
- 适用范围：一切「应绑值带渠道前缀（抖音-/一分抖音-）vs 创量模板不带」的小程序闸；⚠️ 改前必须先证同一性（模板 app_id vs 登录态 app_id），**禁改模板绑定、禁开 CL_MINIAPP 硬改写**——EBP `ToutiaoEbpCuteWechatApplet/list` 两个组织都查无该抖音小程序（实测 0 条），改写位必死在 `名字精确命中 0 条` exit 2。
- 状态：已验证

## 2026-11-11 · 客户机改 account.json 报 EPERM（rename/copy/WriteAllBytes 全拒、查锁无果）= 档案带 R 只读属性 · 产出机谢雨洁机
- 现象：按作者新表改谢雨洁机 `runner/account.json` 回传配置——node `renameSync`（tmp→目标）、`copyFileSync`（→.bak）、PS `WriteAllBytes` 全部 EPERM/访问被拒；但**新建文件成功、读/拷出正常**；Restart Manager 查锁主=无、ACL=Authenticated Users Modify，锁与权限两路诊断全排除。
- 判断特征（首句分流）：**客户机 `runner/account.json`/`machine.json` 写入 EPERM 且「新建成功、覆盖失败」** → 第一发 `attrib` 查 **R 只读属性**（2026-11-11 三客户机实测：两档案均 ReadOnly——谢雨洁/徐丹妮/文海燕一致）；RM 查无锁、ACL 正常**都不能排除**本条（R 拒写不走锁路径，别从锁查起）。⚠️ 连锁坑：Windows `CopyFile` 把源 R 属性带给目标 → 备份 `.bak` 第二轮也 EPERM，越改越像「坏掉了」。
- 根因：三客户机两份客户档案带 R 只读（仓内 + 机器侧 bat grep `attrib`/readonly 零命中=非脚本所为 → 部署期手工统一上锁，意图应为「客户档案禁互碰」保护），但 `setup-params.mjs --fill` 等直写工具未适配 → 写入即 EPERM。
- 处置：`attrib -R` → 改（补丁先全量断言旧值、不符零写入；落盘用 setup-params 同款 `writeFileSync`，Windows rename 撞锁弃用）→ 验证 → **`attrib +R` 恢复原锁**（保持机器原状态；锁去留待作者裁决，若常改可让 setup-params 先自动解锁）。
- 验证：与备份逐键 diff=恰好计划改动（26 叶子键/15 处）零漂移 + `setup-params --check` 齐套 + 跑手读取路径 `l1-params.mjs` 端到端 ALL PASS + 面板 `/api/l1params` source=account.json 吐新值 + panel 重启 StartTime > 文件 mtime。
- 适用范围：三客户机一切 account.json/machine.json 写操作（setup-params --fill 同样会被挡）；四端自有机无 account.json 不涉及。顺带口径：客户机改 account.json 后须重启 panel（`account-params` 进程内缓存——跑手是新进程不受影响，仅面板显示层刷新）。
- 状态：已验证

## 2026-11-10 · 创量商品快照停更被误报「作者圈定 ID 未命中」——巨量在库≠创量 list 有行 · 产出机文海燕机
- 现象：A·NB 链 L4 批量灭——11-10 番茄 18 本（22:31–22:47）+ 点众 6 本（23:05–23:09）共 24 本 exit 1，报「商品库(3476293685479211)无 CL_PRODUCT_ID=… 行（作者圈定 ID未命中，禁回落按名猜行）」+ 第二段「轮换档…快败 exit 1 待重跑」；历史 11-09×3、11-10 09:45×1 同款，重跑几分钟即成功。
- 判断特征（首句分流）：L4 报「无 CL_PRODUCT_ID …作者圈定 ID未命中」且**同批多本连灭** → 先双侧零写入对照（ocean-verify 只读批查巨量侧在库？cl-prodprobe @dump 比创量侧行数/最新行时间是否停更？）；**巨量在库+创量快照无行/停更=本条（快照未同步），不是 ID 错、不是库选错**；创量快照有同名行但 id 不同=才是真 ID 问题。
- 根因：创量 `getProductList`=EBP→创量同步快照，平台级调度可组织级停更（10-29 同款 `memories/创量平台.md:368`；本次 13:47:49Z 后停更 ≥70min、209 行三 dump 零差异）；`createBatchSyncDpaProductTask` code=0≠同步会执行；原 8轮×10s=80s 窗 < 正常同步延迟 1~4min，且报错把「停更」与「ID 未命中」混成一句、ROTATE catch-all 第二段「待重跑」盖住真根因。
- 处置：双侧对照排障；`runner/cl-run4.mjs` 商品段改 240s 窗（24轮×10s）+ 连续 6 轮（60s）零增长提前判停更 + 按名复核仅诊断（**禁写入 cfg.selectedProducts**，「禁回落按名猜行」红线原样保留）+ 报错三分带诊断块（同名在ID不一致/行未进快照/快照停更）+ ROTATE catch-all 命中根因 token 先打 `[商品段根因]` 行；停更期禁空转轮询、禁立即重跑（等 dump 出现新行再跑）；分钟级慢同步重跑即成功（11-09/11-10 历史 4 次实证）。
- 验证：静态验收（Mac+三执行机 `node --check` + grep 命中 + diff 仅两段）+ 四端 md5 一致 + wyh 分发全等；**实跑验证待快照恢复后作者明令的首 L4 批**。
- 适用范围：一切非零改写档 L4 商品段（C/D/NB 手跑走商品段选行路；A/B 常规 ZERO_RW 不经此段零影响）；exit 1 池重试语义未改（cl-stage4-pool.mjs:534 判据不动）。
- 状态：取证已验证（快照停更实锤）／改码待实跑验证

## 2026-11-09 · 「素材生成上传」L5/L6 分发客户机三连（副本修复并源、win32 路径、JZPanel 恢复口径）· 产出机徐丹妮/谢雨洁/文海燕机
- 判断特征：客户机 panel 重启后 GET 通但 `/api/jz1` 回 `probe-disabled` = 任务 action 缺 `set L1_PROBE_ALLOW=1`（旧版向导生成的内联 cmd 无 env）；`ERR_MODULE_NOT_FOUND l6-ensure9251.mjs` = 推了引用它的 panel.mjs/l6-run.mjs 却漏推新件。
- 根因/要点：① 11111 桌面副本快照后又修一批（会话预检/文件名归一化/9251 自愈/已存在幂等/去时间锁），直推客户机前必须先并集合并回 Mac 真源——cl-upload.mjs 是真冲突（副本幂等 vs 主仓 stdout 防截断 `process.stdout.write('', () => exit)`，两边都得留）；② 副本 l6-run 调 `tmp/cl_getids.mjs` 与真源 `runner/cl-getids.mjs` 位置不符=潜在断链（分发包不含 tmp/），并源时改路径；③ win32 路径分支补在真源（DL_ROOT=桌面逻辑 D:\L5素材、DESKTOP=用户桌面、Chrome 走标准安装路径、进程探测走 PowerShell CIM 禁 wmic）。
- 处置：改码全过真源 → 四端同步（260 条不一致 0）→ 客户机全量差集补推（14 件，逐件 certutil md5 全等）→ panel 安全重启（taskkill 锁文件 PID → `schtasks /run /tn JZPanel`；禁裸 `/run JZBoot`）→ 谢雨洁机 JZPanel 任务 action 缺 env 先重建指向 panel-service.bat（wyh 直连进程模型）再拉起。
- 验证：三台 `/api/l5/status`、`/api/l6/status` 200 + POST not-json 秒回 400（POST 活性）+ POST {} 回 `no-books`（探针闸在）+ panel 进程 StartTime > panel.mjs mtime + node 孤儿 0。
- 适用范围：任何「桌面副本/真源 → 客户机」的子系统分发；⚠️ zsh `$VAR` 不分词 scp 整串当一文件名（显式列文件）再踩实锤；⚠️ 改后验收必看进程 StartTime > 文件 mtime。
- 状态：已验证（真跑通验收待客户账号到位）


## 2026-11-09 · 点众归属闸「书库取不到 bookId」≠ 无书——单发 fetch 把登录页HTML/空包吞成假无书结论 · 产出机谢雨洁机
- 现象：超短书 A 槽（中短）落槽约束正确拒收转 B 槽（超短），B 槽在归属校验闸 exit 2「书库取不到 bookId，归属校验无法进行」；作者确认后台有书（实测同刻 channelindex total=202487 有行、同名行在库）
- 判断特征：verifyOwner 报「书库取不到 bookId」→ **先零写入复查 channelindex 再定性**；复查有行=本条（闸的取数瞬态失败被误报无书），禁下「平台无书」结论
- 根因与处置：verifyOwner 取 bookId 单发 fetch 无重试、失败模式不分（登录页 HTML/空 rows/网络瞬断全落同一句「取不到 bookId」）→ `dz-run1.mjs` verifyOwner 根治：读路径重试 ≤2 ＋失败模式明示（`rows空(total=X)`/`响应非JSON(疑似登录态失效/瞬断)`/`fetch异常`）＋非 JSON 先 `ensureLogin` 自愈 ＋内容库 `bookshort/book/index` 兜底取 bookId（channelindex⊂内容库子集缺口同搜书口径）；归属判据仍=建链页隐藏位 `row[admin_id]` 不变
- 验证：修复后 `DZ_SLOT_PROBE=1` 跑手本体探针档双闸全过（A admin_id=116846／B admin_id=117063）
- 适用范围：点众一切双闸路径；⚠️ 顺带认知：跑手「模糊候选: a / b / …（滑窗+…）」行=**模糊候选列表不是书单**，被搜书名看「滑窗<全名>」条目
- 状态：已验证

## 2026-11-09 · 32G 内存仍全机卡死——真凶是 CPU 六核被分食（2345全家桶/双远控/WMI轮询/微信回潮）· 产出机谢雨洁机
- 现象：面板 HTTP 7s 才回包、SSH banner 超时、ping 34-91ms；RAM 31.9G 却「很卡」
- 判断特征：「卡」先分内存还是 CPU——RAM ≥7G 空闲还卡 → **查 CPU 采样**（`Get-Counter '\Processor(_Total)\% Processor Time'`）；100%=CPU 枯竭，与内存无关
- 根因与处置（实测累计 CPU：System 8387s／WmiPrvSE 5436s／dwm 5242s／2345RTProtect 3681s／ToDesk 2074s）：① **2345 全家桶 7 产品**（安全卫士/安全中心/软件管家/拼音输入法/浏览器/看图王/好压）实时防护＋输入法服务＋软件管家常驻 → 全卸（**卸载顺序=自保护的安全卫士/安全中心放最后**，先卸轻的；2345 自保护服务停不掉杀不掉，只能靠自家卸载器正面解）② **双远控并存**（ToDesk＋向日葵双份屏幕采集推流压 dwm）→ 杀 ToDesk 留向日葵 ③ **微信全家桶回潮**（暗吃 10.6G）→ 杀＋清 Run 自启 ④ chrome 孤儿累积 → `chrome-gc.mjs` 加「跑手在跑即跳过」防误杀闸后升**每小时定时巡检**（schtasks `ChromeGC` /ru SYSTEM）
- 验证：卸载后注册表 ALL_GONE／服务 NO_SERVICES／进程 NO_PROCS；RAM 空闲 21.4G；GC 一发 103→29（29=用户自己浏览的非仓库 Chrome，设计上不动）
- 适用范围：一切 Windows 执行机「内存够却卡」；⚠️ 两个操作坑：**卸载器 GUI 在 SSH 会话拉起会跑进不可见会话**（交互式 schtasks /IT 也不保证弹窗）→ 放桌面 bat 让用户双击最稳；**PowerShell 脚本含中文在 GBK 代码页会吞引号解析错**→ 诊断脚本一律纯 ASCII
- 状态：已验证

## 2026-11-09 · 客户机 L4 档案缺口三连（平台不支持/小程序名闸/预算断言无法两全）· 产出机谢雨洁机
- 现象：客户机 L4 连环 exit 2——`平台不支持: 掌阅`／`STOP: 小程序与平台不匹配（应绑=…，模板内=…）`／`STOP: 常规面板值不符（应=…/9999999.99…）: budget=9999999`
- 判断特征：客户机 L4 首跑某平台即 exit 2 且错误在模板/面板校验段 → 本条（客户档案没配齐，不是跑手 bug）
- 根因与处置（三缺口各自治）：① `account.json MINIAPP.A` 缺平台键 → `miniappMap()[平台]` undefined 报「平台不支持」——**补键即通**（值=客户该平台小程序名）；② 小程序应绑值=`account.json l1.platforms.<平台>.<账号>.miniapp`（⚠️ **不是 l1-params.json**——客户模式 `platNode()` 用 `apNode('l1')` 整棵替换 l1-params，查错文件会白改一轮），与创量模板预绑名**严格字符串比对**，「抖音-都视故事会 vs 都视故事会」类前缀差异即拦——作者裁决「就是同一个」后对齐档案名；③ 面板断言 `BUDGET_FIXED` 是**全局单值**，两模板预算不一致（9999999/9999999.99）必然拦一个——**2026-11-09 作者裁决「跑手不再管日预算，此值随意客户调动」→ cl-run4 断言已撤 budget 项**（稳定成本/固定出价防呆保留），今后不会再拦
- 验证：谢雨洁机 14/14 L4 全绿（策略 46199~46240）
- 适用范围：一切客户机 L4 接线首跑；⚠️ MINIAPP/l1.platforms 两处都可能存小程序名，改前先看报错里的「[小程序来源]」行定位真源

## 2026-11-09 · 客户机取数契约三则（编排脚本自摆乌龙实录）· 产出机谢雨洁机
- 现象：编排脚本批量报「ingest无productId」「无L1契约」，但面板实际成功建了行
- 根因与处置：① **nb-ingest 回包**商品行在 `contract['商品行ID']`/`contract['商品行名']`（不是 `out.productId`/`out.ingest.*`）；幂等语义=12h 同名预检命中回吐既有行，编排重调拿回执零副作用；② L1 回执契约键=`results[0].contract[0]` 的中文键「命名码/推广链接/首个付费章/标号/男女频」，推广链接按首个 `?` 拆 page/params；③ **创量策略回查**=`POST https://cli1.mobgi.com/Toutiao/OcBatch/strategyList {page,page_size}`＋strategyDetail `{id}`，**必须带三头** `client-user`/`ff-request-id`/`Qf-Access-Token`（clFetch 同款），相对路径打当前域会 405/回 SPA HTML 假通；行字段驼峰 `strategyId/strategyName`，绑定详情在 `configAreaData.selectedProducts/selectedAwemes/selectedMicroApp`
- 判断特征：编排报「缺数据」但面板/平台侧实际有产物 → 先核回包键名与文件名，别急着重跑
- 适用范围：一切面板 API 编排脚本；⚠️ 回包形状以实测为准，判据用「contract 键」别用顶层键
- 状态：已验证

## 2026-11-09 · 反复重启累积 230 个 chrome.exe＋微信全家桶吃穿 32GB → 全机窒息（TCP 可连不回包）· 产出机谢雨洁机
- 现象：面板/跑手全线异常：HTTP 连得上但不回包、CDP 90s 超时、ensure-port 卡死；`tasklist` 数出 230 个 chrome.exe，微信全家桶 ~4.3GB
- 判断特征：node 进程活着、端口在听、curl 不回包＋FreePhysicalMemory≈0 → 本条（内存饿死，不是代码 bug）
- 处置：① 清剿非项目内存大户（微信全家桶/孤儿 chrome）；② **根治=开机件顶部加 `runner/chrome-gc.mjs`**（只杀命令行含本仓库路径的 chrome.exe，绝不误杀用户浏览；wmic 查询失败=不动手退出 0）；③ 减常驻：`setup-machine.mjs --resident "9223,9228,…"` 显式指定 boot 常驻口（本例 23→7，其余按需自拉自关），`machine.residentPorts` 持久化防退化
- 验证：清剿后 22GB 空闲、Chrome 67 健康水位、JZBoot 重启 GC 生效不累积
- 适用范围：一切 Windows 执行机长期跑书；⚠️ 「TCP 连得上不回包」先查内存再查代码

## 2026-11-09 · tar 整包刷新排除 assets/ 误伤公有件 → L2 入库 6 条全灭（ENOENT 商品图）· 产出机谢雨洁机
- 现象：nb-ingest 全部 exit 1，stderr=`API路径失败: ENOENT … assets\商品图片.jpeg` → 回落 UI 也死
- 判断特征：整包刷新后跑手报 assets 下文件 ENOENT → 本条（排除清单把公有资产挡了）
- 根因：客户机整包刷新 tar 排 `runner/assets/`（护客户商品表/付费节点表）→ 把**公有件**也排除了
- 处置：公有件单独 scp 补齐：`商品图片.jpeg`（L2/L4 建行都要；作者机通用占位图，客户换图替换同名文件即可）、`bdms-1.0.1.20.js`（番茄签名 SDK）
- 适用范围：tar 整包刷新流程；⚠️ 排除 assets/ 时对照真源 assets 清单列出「客户自有 vs 公有」两列，公有件必补

## 2026-11-09 · 客户机旧包缺 panel 新依赖 → panel 起来即崩（ERR_MODULE_NOT_FOUND） · 产出机文海燕机
- 现象：panel 日志只有启动横幅或无新增；前台直跑 `node runner/panel/panel.mjs` 报 `Cannot find module '…\runner\l5-status.mjs'`（或 l6-status.mjs / bw-index.mjs）
- 根因：主项目 L5/L6 并线给 panel.mjs 新增依赖，客户机整包是旧快照、单推 panel.mjs 必缺传递依赖
- 处置：按受管清单**整包代码刷新**（tar 全量灌入，排除 凭据 config*.json / bridge/config.json / 机器档案 / 商品表 / 台账），不要头痛医头逐个补件
- 验证：前台 `node runner/panel/panel.mjs` 不再报缺件；`/api/l4/state` 吐 ok:true
- 适用范围：任何整包落后的客户机/执行机在 panel.mjs 更新后；⚠️ 推 panel.mjs 前先查它的 `from '../*.mjs'` 依赖集是否齐
- 状态：已验证
- 后续修正（2026-11-09 谢雨洁机）：轻量处置也可行——只补 panel.mjs 新引的三个自包含件（`l5-status.mjs`/`bw-index.mjs`/`l6-status.mjs`，均只依赖 node 内建，无传递依赖）比整包刷新快；先 grep 新 panel.mjs 的 `from '../` 看依赖集再定补几个。

## 2026-11-09 · Win11 24H2 移除 wmic → panel 形态灯恒 unknown（headed/headless 分不清） · 产出机文海燕机
- 现象：`POST /api/port {"op":"headed"}` 回「已拉起，但形态=unknown（预期 headed，请报作者核）」；`/api/ports` form:unknown；机器上 `wmic` 报「不是内部或外部命令」
- 根因：panel.mjs `psScan()` 用 `wmic process get ProcessId,CommandLine /format:csv`，Win11 24H2 已移除 wmic → spawn error → 扫描恒空
- 处置：panel.mjs `psScan` Windows 分支换 `powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | ForEach-Object { \"PID=$($_.ProcessId) $($_.CommandLine)\" }"`，PID 用 `/PID=(\d+)/` 正则提取（顺带修旧 wmic CSV `split(',').pop()` 解析错位）
- 验证：`/api/ports` 回 form=headed/headless 正确；总控一键拉有头回「已拉起·有头」
- 适用范围：panel.mjs 部署在 Win11 24H2+ 的任何机器；⚠️ macOS/Linux 分支（ps aux）零变化
- 状态：已验证（已入 Mac 真源并四端同步）

## 2026-11-09 · 计划任务树里 `start` 的子进程活不到起服务 → panel/端口常驻失效 · 产出机文海燕机
- 现象：schtask 拉起 boot 桩后 panel.log 无新增、19223 无监听；boot 桩里 `start "panel" /min cmd /c "node …"` 形如正常但进程已死
- 根因：计划任务回收 `start` 出去的孙进程（任务树回收；此前部署当天是登录态启动文件夹那路撑住的，重启后失灵）
- 处置：改**直连式任务**——action 直接=启动 bat（bat 内不 `start`、node 是任务本体进程），如 `panel-service.bat`（cd 项目目录 + set 环境 + `node runner\panel\panel.mjs >> panel.log 2>&1`）；`schtasks /create /tn JZPanel /tr C:\chrome-auto-memory\panel-service.bat /sc onstart /it /rl highest /f`
- 验证：`netstat -ano | findstr 19223 | findstr LISTENING` 命中；重启机器免登录自起
- 适用范围：Windows 计划任务常驻 node 服务的全部场景（JZPorts 同款模式）；⚠️ `/it`（InteractiveToken）才能让有头浏览器窗落在登录桌面，SYSTEM 会话窗不可见
- 状态：已验证

## 2026-11-09 · schtasks /create 的任务 action 被注册成内联 cmd → 环境变量全丢（PANEL_BIND/L1_PROBE_ALLOW） · 产出机文海燕机
- 现象：panel 活着但只绑 127.0.0.1（banner「仅本机」）外网 curl HTTP:000；`POST /api/jz1` 回 `run-disabled`
- 判断特征：**「run-disabled」但确信执行机已开闸** → 先查进程环境，不查代码
- 根因：JZPanel 任务 action 实为 `cmd /c node C:\chrome-auto-memory\runner\panel\panel.mjs >> …`（内联命令，非 panel-service.bat）→ bat 里的 `set PANEL_BIND/L1_PROBE_ALLOW/L4_ACCS` 全没带上
- 处置：`schtasks /end /tn JZPanel` → `schtasks /create /tn JZPanel /tr C:\chrome-auto-memory\panel-service.bat … /f` → **`schtasks /query /tn JZPanel /xml` 复核 `<Command>` 必须是 bat 路径**（不是 cmd 内联）→ `/run`
- 验证：banner 变「全网绑定」；`/api/jz1` 无 confirmReal 回 `confirm-required`（=闸已开）而非 run-disabled
- 适用范围：任何 schtasks 注册的启动件；⚠️ create 后必须 /xml 复核 action，别信 create 回执
- 状态：已验证
- 后续修正（2026-11-09 谢雨洁机）：**run-disabled 还有第二根因**——boot 桩由机器侧**旧版** setup-machine.mjs 重新生成时，模板里根本没有 `set L1_PROBE_ALLOW=1` 行（旧模板缺旗），bat 完好但旗丢失。判断特征补充：查完进程环境后**再 `findstr /c:"L1_PROBE_ALLOW" boot-services.bat`**，无命中 → 推真源 `setup-machine.mjs` 后 `node setup-machine.mjs --dry --accounts … --pages … --bind …` 重新生成开机件（machine.json 是底稿幂等不动）→ 重启任务即愈。验证同款：`/api/jz1` 无 confirmReal 回 `confirm-required`。

## 2026-11-09 · 跑手模块顶层预读 B 账号参数 → 客户单账号档案炸死整跑（七猫 qm-run1） · 产出机文海燕机
- 现象：客户机跑七猫任何链，进程秒退 exit 1，stderr=`缺 七猫/B/std 的 callback（客户模式禁回落内置值）` 带 l1-params.mjs strictMiss 栈
- 判断特征：**报错里的账号（B/C）与实际跑的账号（A）不一致** → 想到「模块顶层常量预读了别账号参数」，不是数据填错
- 根因：qm-run1 顶层 `B1_POSTBACK_ID/B1_PANEL_ID = l1Callback('七猫','B',…)` 立即求值；客户机 account.json 只有 A 节点（合法），strictMiss 抛死模块加载
- 处置：B 常量包 `_safeL1(f => { try { return f(); } catch { return null; } })` 容错回落（仅 isB() 路径用）；作者机无 account.json 零变化。已入 Mac 真源四端同步
- 验证：客户机七猫 std/nb 双链 exit 0 建链成功
- 适用范围：一切 l1-params/l1Callback/l1Recharge 的**跨账号预读**；⚠️ 新写跑手时别账号常量一律惰性/容错取
- 状态：已验证

## 2026-11-09 · qm-env 下拉切换假阳性（弱回读）+ 选项坐标飘出视口 → 菜单未解锁 exit 4 · 产出机文海燕机
- 现象：七猫 qm-env 报「菜单未解锁（menu=数据统计|汇总数据|书籍数据）」或「平台选择失败」；日志里候选坐标异常（如 @-9652,-9929）；**复测页面两个选择器仍停「全部」**
- 判断特征：菜单不解锁/平台选择失败 且 候选坐标是大负数 → 本条
- 根因：① `selText` 取整棵 `.ant-select` innerText（含全部选项文本）→ 目标词恒命中=假阳性，点空也放行；② 选项矩形可飘出视口，`Input.dispatchMouseEvent` 必打空；③ antd 下拉偶发不渲染
- 处置（qm-env.mjs，真源已改）：① 实选值只读 `.ant-select-selection-item`；② 点后强校验实选值变更，未变更回落 DOM `el.click()`（React 合成事件同效）；③ 坐标越界（<-20）跳过鼠标点直走 DOM 点；④ 下拉不渲染回落 `select.click()` 再等
- 验证：客户机七猫 std/nb 双链 exit 0；环境段「实选=抖音小程序/书白小故事」强校验日志可见
- 适用范围：一切 antd 下拉的 CDP 点选（qm-env/类似环境段）；⚠️ 「读回值包含目标词」类校验都要确认读的是**实选值**不是全选项文本
- 状态：已验证

## 2026-11-09 · 库锚点硬编码（LIB_ID_T1/LIB_NB_A）把客户 NB 入库永远拦成 exit 4 · 产出机文海燕机
- 现象：nb-ingest → ocean-add exit 4「一类库 ID 校验不符：env 文件=<客户NB库>，真源=<作者一类库>（分库文件=ocean-env-t1.json）——疑似 env 文件过期或串档」
- 判断特征：报错里「真源」值是**作者机的库 ID** → 本条（客户机真源没客户化）
- 根因：account.mjs `LIB_ID_T1/LIB_NB_A/LIB_NB_B` 是作者写死常量，ocean-add 一类库校验闸/NB_OK 判据用它对照 → 客户库永远不等
- 处置：三常量改 `apOpt`（apNode 可选覆盖，缺键不抛回落作者锚点=作者机零变化）；客户 account.json 补 `LIB_ID_T1:{A:'<自己的常规库ID>'}`、`LIB_NB_A:'<自己的NB库ID>'`。已入 Mac 真源四端同步
- 验证：（文海燕机识别回填后补跑 NB 入库验证）
- 适用范围：客户机 NB 入库/L2 全链；⚠️ 锚点值=客户自己的库 ID，禁抄作者值/别机值
- 状态：参考（代码已同步，实跑验证待巨量识别后补）

## 2026-11-09 · 客户机 account.json 号轴键空数组 → L4 组合分配无格可扣（容量 0） · 产出机文海燕机
- 现象：`/api/l4/state` 吐 `抖音号数:0、抖音号轴:[]、容量:0、剩余:-1`（商品表行数正常）；送 L4 必 combo-exit4
- 根因：部署生成器只回填了 `DOUYIN9`（18 号），`DOUYIN_A/DOUYIN_B/DOUYIN_C18` 留了空数组；`apOr()` 对「键存在」即按覆盖值生效（空数组不回落内置）→ combo 轴长 0
- 处置：node 一行修——`j.DOUYIN_A = j.DOUYIN_B = j.DOUYIN_C18 = j.DOUYIN9.slice()` 回写 account.json → **重启 panel**（account-params 在模块加载时缓存档案）
- 验证：`/api/l4/state` 抖音号数=18、容量=商品表行×18、剩余为正
- 适用范围：一切用 account.json 客户档案的客户机（setup-params 生成后必查号轴非空）；⚠️ account.json 是包外机器资产不入同步集，改完只在本机
- 状态：已验证

## 2026-11-09 · 番茄付费节点表取数（免费书籍id→起始收费章节）· 产出机谢雨洁机
- 现象：fq-create1 多章书全 exit 5「不在付费节点表」；`assets/番茄-付费节点.csv` 无客户书数据；平台详情裸 fetch `content/book/detail/v1` 回 `1060003 DISTRIBUTORAPI_CALL_RPC_FAIL_ERROR`（签名化，取数全灭）
- 判断特征：**番茄多章书跑不动 + 付费节点表缺行** → 别去猜节点，按下法从平台数据层直接取
- 根因/真相：付费节点不在详情接口 JSON 里，**在书列表行的展示文本「付费:第N章起」**（=该书免费章数+1，平台默认 19 免费→第 20 章起）；行上「拆章复制-N章-M字」tag 的 N **不是**节点（是拆章版参数预设，实测同一书 tag=17 而行文本=第20章起，两说并存时以行文本为准）
- 处置：钩列表页自发**签名回包** `content/book/list`（netWait/fq-create1 同款，逐页 URL `page_index` 翻页）拿全字段 JSON → `节点=免费章数+1`、`拆章字数=tag 的 M`、key=`book_id`（=免费书籍id）拼 CSV 四列（付费拆章id 列跑手不用、留空即可）；节点>章数的畸形行**排除**（fq 会「不在表→跳过」优雅降级，填了反而 exit 8）
- 验证：`FQ_DRY=1` 真书跑通——「付费节点表: …（N 条）」+ 选定候选节点=正确 + set_price 拦截载荷 `start_chapter` 正确、`thousand_words_price` 按链（std/nb 各验一发）
- 适用范围：番茄全部应用/客户机的付费节点表补全；⚠️ 行文本口径依赖列表 DOM 列渲染，改版需复核；ch=1 书走整本价不查表
- 状态：已验证

## 2026-11-09 · account.json 数值写成字符串 → cl-run4 `!==` 严格比较误杀全部常规链「面板值不符」 · 产出机文海燕机
- 现象：L4 std（常规）链全灭 exit 2 `STOP: 常规面板值不符（应=稳定成本/9999999/固定出价6）: budget=9999999 {"…","strategy":"stable_cost","bidMode":"fixed","fixedValue":6,…}`——**打印的期望值和实盘值肉眼一模一样**却报不符；nb 链全绿不受影响
- 判断特征：「面板值不符」但 stderr 里两边值看着相等 → 先查档案值**类型**（`typeof`），大概率字符串 vs 数字
- 根因：部署生成器把 `BID_FIXED=6/BUDGET_FIXED=9999999` 写成 `"6"/"9999999"`（字符串）；cl-run4 断言 `b.fixedValue !== BID_FIXED` 是严格比较 → `6 !== "6"` 恒真误杀
- 处置（两层）：① 客户 account.json 两键改数字（node 一行 `j.BID_FIXED=6; j.BUDGET_FIXED=9999999`）；② **真源根治** `account-params.mjs apOr` 数值归一——内置值是 number 而档案值是数值字符串 → `Number(v)` 归一后返回（只做这一种窄归一，字符串键零扰动），治整类问题。已入 Mac 真源四端同步
- 验证：改后 7 条 std 链 L4 全部过断言真存策略（46211/46214/46220/46224/46231/46233/46234）
- 适用范围：一切 apOr/apOpt 覆盖层取数值键的断言（BID_FIXED/BUDGET_FIXED/…）；⚠️ setup-params 生成后必查 `typeof` 是 number；跨 ssh cmd 写 JSON 极易把数字/中文写坏
- 状态：已验证

## 2026-11-09 · by_account 创量模板 autoPathMap 残留一行映射 → NB 链 exit 2 停问（值同标量也拦） · 产出机文海燕机
- 现象：L4 nb 链 exit 2 `STOP: by_account 模板 map 残留: microLink.autoPathMap={"<巨量账户id>":"pages/bookstore/index"}（先清模板再跑）`；点众 NB/番茄 NB 各中一发，其余 nb 链（by_product 模板）全绿
- 判断特征：只有 by_account 模式的模板中招 + map 里值恰好=当前书正确路径（碰巧无害）也照拦 → 本条
- 根因：模板建/存时带进「按账户启动路径映射」残留行（实测值=**别本书的链接参数**，如 NB-番茄 钉着 book_id=r77042276… 另一本书、NB-点众 钉着 referral_id=683066433 另一本书）；按账户映射**优先级高于跑手逐书写入的通用值**，带进策略=那两个账户投放跳别本书 → 跑手设计「禁带病入库」非空即停（2026-10-19 加固）。⚠️ 该数据**模板界面不可见**（界面只显示标量两值，客户机实测恒为占位 `"1"/"1"`=正常），客户自查会以为没问题——底层用 strategyDetail 探针（`runner/tmp/cl-tpl-hygiene-byname.mjs` 按名体检）才能看到
- 处置：清掉映射行（客户在创量后台自清成功；或走 cl-tpl-clean 点名授权清）→ 补跑即过。跑手不写这四张 map 表（by design）
- 验证：客户清后零写入复核两模板映射空 → 点众 nb 46343 / 番茄 nb 46344 补跑真存策略成功
- 适用范围：一切 by_account 模式的创量模板 L4；⚠️ map 残留值可能是别书参数（不是「值一样就无害」），必须清；改跑手跳过该闸=偏离作者「禁带病入库」设计需作者明令；探针跑完须 `ws.close()+process.exit(0)` 否则挂死假象（2026-11-09 实锤三连挂）
- 状态：已验证

## 2026-11-09 · rc-select 下拉要 mousedown 才开——el.click() 只发 click 不算「按下」 · 产出机文海燕机（补丁条，接「qm-env 下拉切换假阳性」条②）
- 现象：qm-env「3 次下拉未渲染（DOM 兜底仍无）」持续复现；重导航取干净态也没用；只读探针显示页面态正常、选择器就是点不开
- 判断特征：antd/rc-select 下拉对真实鼠标和 `el.click()` 都无响应 → 本条（不是坐标/遮罩/渲染问题）
- 根因：rc-select 组件在 **mousedown** 开启下拉，`el.click()` 只合成 click 事件根本不含「按下」→ 前条处置②的 DOM 兜底从未真正生效
- 处置（qm-env.mjs 真源已改）：开启与选中都改发**完整事件序列** `mousedown→mouseup→click`（`new MouseEvent(t,{bubbles:true,cancelable:true,view:window})` 逐个 dispatch）；已四端+客户机同步
- 验证：改后七猫 std/nb 双链 qm-env 一次过（FG=6453889156629550221/6453889379263210181）
- 适用范围：一切 antd Select/TreeSelect 等 rc 组件的 CDP/DOM 点选；⚠️ 前条处置②「回落 el.click()」按本条升级为事件序列
- 状态：已验证

## 2026-11-09 · rc-select DOM 兜底派发在根节点恒无效——必须派 `.ant-select-selector` 子节点或走键盘路 · 产出机机器C（补丁条，更正「rc-select 下拉要 mousedown 才开」条的处置②/二修）
- 现象：C 侧七猫 9310 qm-env「第1~3次下拉未渲染（DOM 兜底仍无）」→「平台选择失败『抖音小程序』」exit 4；**已带 mousedown 序列修复的新码仍复现**（四端 md5 一致排除代码落后）
- 判断特征：真鼠标点击偶发被吞后，DOM 兜底**永远**打不开下拉（不是偶发）→ 本条；探针四路实验一看便知（②false/③true/④true）
- 根因：事件序列派发在 `.ant-select` **根节点**，而 rc-select 的 onMouseDown 挂在子节点 `.ant-select-selector`——事件冒泡方向打不到，前条处置②与二修「mousedown→mouseup→click」**派错目标=从未生效**；真鼠标被吞（失焦/并发互踩）时即双路全灭三连败
- 处置（`qm-env.mjs` pick() 真源已改）：打开下拉**四路逐级兜底**——①真鼠标 clickAt → ②根节点事件序列（保留前置）→ ③`.ant-select-selector`（无则 input）事件序列 → ④键盘 focus+ArrowDown（未开补 Enter，下拉未开无选项=不改选值）；四路全灭才报「下拉未渲染（真鼠标/根DOM/子节点/键盘四路全灭）」
- 验证：机器C 探针四路实验 ②false/③true/④true、无遮罩、idx0=平台选择器 实证；修后 `ACCOUNT=C QM_PORT=9310 node runner/qm-env.mjs` 连跑 **3/3 exit 0**（书白小故事·抖音档 appId=ttd922af9f4615f54901，qm-env-c.json 刷新）
- 适用范围：一切 antd/rc-select 的 CDP/DOM 点选兜底；⚠️ 派发目标必须是 `.ant-select-selector`（或 select 内层 input），派根节点=结构性死路；键盘路是最终兜底。残留加固项：`path-fetch.mjs` spawn qm-env/qm-link 无 page-lock（锁覆盖面缺口，未实锤本例、待作者点头）
- 状态：已验证

## 2026-11-09 · account.json l1 覆盖层压过 l1-params 真源 + 小程序跨系统显示名不一致 → L4 小程序校验拦截 · 产出机文海燕机
- 现象：九州 std L4 exit 2 `STOP: 小程序与平台不匹配——平台=九州 应绑小程序=抖音-都视故事会，模板内=都视故事会`（用户确认「小程序是对的不用阻拦」）
- 判断特征：「应绑」值带渠道前缀（抖音-）而模板内没有（或反之）→ 多半同一资产两系统显示名不同，非真串档
- 根因：① 汇总表原文「抖音小程序 抖音-都视故事会」被抄进 account.json l1 覆盖层+MINIAPP（`"抖音-都视故事会"`），**覆盖层优先**压过 l1-params.json 里本来正确的 `"都视故事会"`；② 九州平台侧小程序名带「抖音-」前缀、创量注册名不带 → 名称精确匹配过不去
- 处置：覆盖层两处值改回创量侧名 `都视故事会`（对齐模板，零改写放行，模板不动）；拿不准哪边是真名 → 先看 l1-params 真源原值+模板实际绑定值，再问用户裁决，禁猜禁改模板绑定
- 验证：改后九州 std L4 过校验真存策略 46234
- 适用范围：客户机 L4 小程序校验；⚠️ 抄汇总表进覆盖层时注意「渠道前缀≠资产名」；覆盖层值会压真源，只写确证差异
- 状态：已验证

## 2026-11-09 · 客户机分发包缺件（跑手新模块/资源图未随包）→ 全量比对补推 · 产出机徐丹妮机
- 现象：L1 跑手 `ERR_MODULE_NOT_FOUND: runner/page-lock.mjs`（sw/zh/qm/dz 全炸）；入库 `API路径失败: ENOENT …assets/商品图片.jpeg`
- 根因：四端同步后新增的 runner 模块（page-lock 等 25 个）与 assets（商品图片.jpeg/番茄-付费节点.csv）没进客户机分发清单——逐文件 md5 比对只比「两边都有」的文件，新文件天然漏检
- 处置：`ls runner/*.mjs` 与机器 `dir /b *.mjs` 求差集全量补推；assets 同理；改码推客户机时把「新增 import 的模块/资源」一并入清单
- 验证：补推后 7 平台 L1 全过、ocean-add 进到上传段
- 适用范围：任何客户机/新机部署；⚠️ scp 多文件到 Windows 时 `$VAR` 在 zsh 不分词会整串当一个文件名（须显式列文件），且 `scp|tail` 管道会吞失败态（须判 scp 自身退出码）
- 状态：已验证

## 2026-11-09 · 跑手 stdout 契约被 exit(0) 截断（ocean-add 入库契约行丢失）· 产出机徐丹妮机
- 现象：NB 入库 logTail 显示「API回查 ok: <商品行ID>」后无 emitIngest 契约 JSON，panel 判 contract=null → 入库成功却报失败（exitCode=0）
- 根因：console.log 后立即 `process.exit(0)`——管道 stdout 未刷出的缓冲被截（2026-10-30 zh/jz 同款病，ocean-add 漏改）
- 处置：所有 emit 契约后的退出改 `process.stdout.write('', () => process.exit(0))`（ocean-add 三处出口全补）
- 验证：重跑 7 本 NB 入库契约全解析、L4 接续成功；已建商品行走 OCEAN_REUSE_ANY=1 全窗复用不重复建行
- 适用范围：任何「stdout 契约 + spawn 捕获」跑手；判断特征=回查 ok 但 contract null、logTail 尾部无 JSON 行
- 状态：已验证

## 2026-11-09 · by_product 策略「启动页面/启动参数没传入」（标量位空）· 产出机徐丹妮机
- 现象：作者看创量策略表单「路径参数」为空（按商品表/投放 ProductMap 其实已写满）
- 根因：cl-run4 by_product 档沿 2026-10-19「清标量」口径把 microLink.autoPath/autoParams 清空；而 by_account 档（作者 B 侧）写标量两值——作者按后者视角验收
- 处置：by_product 档**标量两值照写本链路值**（覆盖模板残留不拦停、仅打 `[标量覆盖]` 日志）；防脏值动机由「写正确值」天然满足。⚠️ 第一版「残留≠本链路即 stop」误伤模板残留常态 → 三本 exit2，后改覆盖
- 验证：修复后番茄/边锋/七猫/知乎 std L4 真存策略 46200/46205/46207/46208，策略标量位可见
- 适用范围：客户机与作者机 by_product 模板全适用；判断特征=L4 exit 2 且 logTail 尾部无 STOP 文案（stderr 有「模板标量残值」）
- 状态：已验证

## 2026-11-09 · 客户机参数/资产缺键停问清单（customerMode 禁回落）· 产出机徐丹妮机
- 现象：一批「缺参数停问」：`l1.platforms.番茄.A.std 缺 totalPrice/kwPrice`、`L1_NB_TPL.掌阅/九州 未回填`、`l1.platforms.九州.A 缺 payAmount`、`ocean-add 一类库 ID 校验不符（真源=作者缺省 6862653590963977）`、`知乎 config-options 内无 微信小程序/雾隐记故事会`
- 根因：客户模式严格档只认 account.json；新平台/新字段接入（掌阅 11-09 入 jz1）后向导没收集 → 各跑手缺键即停
- 处置：一次性补齐 account.json：`l1.platforms.<平台>.A.{std,nb}`（callback/recharge/payAmount/totalPrice/kwPrice/appType）+ `L1_NB_TPL.<平台>={A:id}` + `LIB_ID_T1={A:常规库ID}` + `LIB_NB_A=NB库ID`；值来源=作者给值/零写入枚举档（GAIA_LIST_TPL/JZ_LIST_TPL）实测核对
- 验证：补齐后 7 平台 14 链（std+NB）全过；九州 6700抖小卡50/6626超超小-抖 经枚举档逐一核对命中
- 适用范围：所有客户机；判断特征=报错含「缺参数停问/未回填/禁回落」；⚠️ 知乎 appType 缺=「config-options 内无 …」（应用跨资产类型消歧落空），客户抖音小程序一律补 `appType:"抖音小程序"`
- 状态：已验证

## 2026-11-09 · 客户机人工登录救援三件套（知乎滑块/边锋 IP 免登失效/九州扫码收值）· 产出机徐丹妮机
- 现象：知乎 401 自动填登不过（疑滑块）、边锋「IP 维度免登」对客户机网络失效停 code-login、九州 config-jz 缺 users.A
- 根因：客户机网络/账号与作者机不同——知乎/边锋需人工登录；九州需微信扫码后收 undid/open_id/user_id
- 处置：① 有头窗用 schtasks /it（ssh session 0 无窗口站，start/普通 ensure 看不见）+ ENSURE_FORM=headed；② 九州登录页=`https://open.duanju.com/admind/login.html`（根路径/login.html 均 404 JSON）→ 扫码后 `jz-cfg-refresh.mjs <port>`（收 undid/open_id）→ `--accounts` 看行 → `--set-user A <platform_app_id> <小程序名> <账号名>`（user_id=账号行 onclick 里的 platform_app_id，如都视故事会=21534）
- 验证：收值后 JZ_LIST_TPL 枚举档跑通（SSO ok）+ 真跑建链 link_1794213457_HJRT
- 适用范围：客户机登录救援；⚠️ 创量 chuangliang_session 为进程级 cookie，新起 Chrome 必先 `MOBGI_FORCE_LOGIN=1 node tmp/mobgi-login.mjs <port>`
- 状态：已验证

## 2026-11-09 · 番茄深翻页搜书被 panel 360s 硬杀 + 搜书途中 renderer 反复被压死 · 产出机徐丹妮机
- 现象：jz1 番茄行跑书超长无果（panel.log 实锤 `exit=null/ms=360013/timeout=1`）；跑手 stderr 大片 `[CDP超时]`+「跳页失败 expected=23」，diagCdp=channel=dead
- 根因：① panel 对 fq 的 l1Spawn 超时 360s < 跑手自有预算 FQ_BUDGET_S=540s——搜书翻页多（同名查询 fuzzy 共数百条、精确行跌出前页）+ CDP 超时风暴（每次失败跳页烧 22.5s）必超 360s 被 SIGTERM；② 客户机内存压力（886MB/16GB、117 个 chrome 进程、GPU 进程 exit_code=34）下搜书长翻页途中 renderer 死亡，fq-create1 未接 cdp-heal 自愈（240 行注释「本轮不接入」）→ 连环跳页失败
- 处置：① panel.mjs fq timeout 360000→600000（对齐 FQ_BUDGET_S=540 + 余量，同 gateway l1Timeout=600 口径）；② fq-create1 接 cdp-heal 自愈（qm-run1/cl-run4 先例）：setup 段抽成可重入 `bootTab()`，搜书轮循环跳页失败缝判 diagCdp=dead → hardRestartPort + bootTab 重建 + 重导航 + doSearch 复搜 + 重跳本页，全 run 限 2 次；应用清单接口空包一次重取（新标签冷启动瞬时空包实证）；真写段（set_price/create）不在自愈范围（合 cdp-heal 边界纪律）
- 验证：补跑《他让我别装清高后，我就换一个男友》走跑手本体真建链成功 FG=1881378105559095（12h 窗首建无重复）
- 适用范围：客户机番茄深搜书；判断特征=panel.log `timeout=[1]` 且 ms≈360013、stderr 大量 [CDP超时]；⚠️ 书名取证用 panel.log base64 提取（ssh 直读中文必乱码：`node -e "…matchAll(/req plat=fq[\s\S]*?books=(.+?)×\d+/g)…toString('base64')"` 本地解码）
- 状态：已验证

## 2026-11-09 · 真源 panel.mjs 直推客户机断启（import 缺件）→ 全量差集补推 · 产出机徐丹妮机
- 现象：panel 打完启动横幅即无声死亡（无栈落盘）；panel.log 尾部历史行有 `ERR_MODULE_NOT_FOUND runner\l5-status.mjs / bw-index.mjs`
- 根因：真源 panel.mjs 随今日 L5/L6 并入（AGENTS.md L5/L6 节）新增静态 import 与静态页依赖；客户机分发包没跟上（缺 l5.html/l6.html 等）——逐文件 md5 比对只比「两边都有」的文件、新文件天然漏检的同族病
- 处置：推 panel.mjs 到客户机必须连带其 import 依赖与静态资源全量差集补推（本地文件清单推到机器、Windows 侧 `for /f … if not exist` 求差，避开 mac 文本工具对 GBK 文件名的 Illegal byte sequence）；已补 l5.html/l6.html
- 验证：补后 panel 起服、GET /api/l5/status=200（新代码实证）、POST 正常
- 适用范围：任何真源→客户机的 panel/模块推送；⚠️ 差集比对别在 mac 侧 pipe 处理含 GBK 文件名的 dir 输出（tr/sed/sort 全会炸），比对放 Windows 侧做
- 状态：已验证

## 2026-11-09 · schtasks 拉起的 panel 实例「POST body 事件不触发」静默挂（GET 正常）· 产出机徐丹妮机
- 现象：panel 服务 GET 全通（/jz1.html、/api/ping、/api/l5/status 200）、POST 404 快回，但一切消费 body 的 POST（/api/jz1、/api/nb-ingest、/api/run）挂死零响应——连 `not-json` 应秒回 400 的也挂，panel.log 无 [l1] req；同款 panel.mjs 在机器C/机器1 秒回 400
- 根因：未完全确证（两实锤）；变量收敛到「schtasks /run 直拉 boot-services.bat 的实例」——同机 ssh 前台直跑、`start /min cmd /c … >> log` 采样 server、schtasks /it 交互任务拉起的实例均 POST 正常；磁盘（428GB 空闲）/node 版本（同 v22.11）/端口冲突均已排除
- 处置：客户机 panel 恢复一律用 **schtasks /create … /it + /run**（交互任务）或 ssh 前台；禁裸 `schtasks /run JZBoot` 拉 panel（已知会产出 POST 坏死实例+启动 flaky）；JZPanelFix（/it 任务）已留在徐丹妮机上作恢复通道，别删（删任务可能带走其 keep-alive 进程树）
- 验证：/it 拉起后 `POST /api/jz1 -d not-json` 秒回 400、/api/ping 200
- 适用范围：客户机 panel 运维；判断特征=GET 通 POST 挂且日志无 req 行；复发时先 ssh 前台拉 panel 保生产，再按本条恢复
- 状态：已验证（根因待补证）

## 2026-11-09 · chrome-gc 误杀客户视图工作窗（jz1/l4「卡死」后消失）→ 豁免 panel-view · 产出机徐丹妮机
- 现象：客户报 jz1/L4 网页卡死；现场 209 个 chrome.exe、空闲内存仅 338MB（GC 前）；跑完 chrome-gc 后 19224/19227 两个视图窗直接消失
- 根因：① 内存挤爆（孤儿 chrome 累积，与搜书 renderer 压死同病灶）→ 视图窗无响应；② chrome-gc 判定=「命令行含仓库路径即杀」，而视图窗 profile（`.panel-view-profile`/`.panel-view-l4-profile`）也在仓库目录内 → GC 把客户工作窗当孤儿清掉
- 处置：chrome-gc.mjs 加豁免 `if (/panel-view/i.test(cmd)) continue;`；窗口恢复=view-fix.bat 经 **schtasks /it 交互任务**重开（窗口必须出现在客户会话；bat 带 ping keep-alive 防任务结束回收子进程，同 boot-services 口径）
- 验证：GC 后内存 338MB→2.3GB；19224/19227 重开且 /json/list 确认各加载 jz1.html/l4.html
- 适用范围：所有客户机 chrome-gc；⚠️ 判定「our profiles only」不等于「our 自动化窗口」——凡仓库内 profile 的**有头工作窗**都要豁免；GC 前先确认客户窗口清单
- 状态：已验证

## 2026-11-09 · 客户机内存根治三件套（常驻 23→7 + 巡检 GC + 常驻让行）· 产出机徐丹妮机（推全客户机）
- 现象：一天累积 209 个 chrome.exe（约 31 个泄漏实例）、空闲内存 338MB/16GB → 视图窗卡死、renderer 压死、GPU 进程崩（exit_code=34）连环
- 根因：① boot 一次拉满 23 个常驻口（每实例 5~8 进程、150-250MB）基线就吃 3-4GB；② 运行期泄漏无回收（crash-loop/冷口未关/反复 ensure，boot GC 只清开机前的）；③ GC「our profiles」判定连客户工作窗一起杀（见上条）
- 处置（三件套，缺一不根治）：**常驻收缩 23→7**——`setup-machine.mjs --resident "9223 9228 9229 9230 9232 9233 9234"`（machine.json residentPorts + bat ensure 行 + JZPorts 任务三处同缩，其余按需自拉自关——panel 对一切端口本就「探活→DOWN 才 ensure」）；**巡检 GC**——schtasks JZGCPatrol 每 30 分钟跑 chrome-gc.mjs（setup-machine 已内置注册，新机天生带）；**GC 常驻让行**——chrome-gc 读 machine.json residentPorts 命中不杀（保温启动），panel-view 豁免、跑手在跑跳过闸照旧
- 验证：徐丹妮机内存 338MB→5.7GB；GC 实测 48 进程只清 5 个孤儿（常驻/视图窗全保住）；三客户机（徐/谢/文）全部落位
- 适用范围：所有客户机；⚠️ JZPorts 任务是独立于 setup-machine 注册的，缩常驻后**必须**同步改 JZPorts 的 ensure 清单（否则零点全量拉回）；ensure-port 参数用**空格**分隔（逗号=整串当一个参数静默失效）
- 状态：已验证

## 2026-11-09 · 番茄深翻页 CDP 超时风暴 + panel 旧 360s 闸硬杀 + chrome-gc 因 wmic 缺失空转 · 产出机文海燕机
- 现象：番茄单本两次 exit=null/ms≈360xxx/timeout=1 被 panel 硬杀；stderr 反复「CDP超时 to=10000ms」「原地重试仍失败 expected=29」；同刻其它番茄书 exit=0；全机 158 个 chrome.exe、空闲 2.9GB。
- 判断特征：① panel.log 超时值≈360000 与现行码 600s 不符 + 进程 StartTime < panel.mjs LastWriteTime（该机实测 mtime 19:30:23、旧进程 15:41 起）= 文件改了 panel 没重启，旧闸还在；② CDP 超时风暴且同刻他书正常 = renderer 被内存压死非代码 bug；③ where wmic MISSING（`C:\Windows\System32\wbem\wmic.exe` 探针 MISSING）/ chrome-gc 输出「wmic 查询失败，不动手」= 防线文件在但空转（24H2 移除 wmic 只修过 panel psScan，漏了 chrome-gc）。
- 根因：三层叠加——chrome 孤儿累积（chrome-gc 因无 wmic 空转）→ renderer 饿死 → 搜书深翻页恒败；panel 旧进程 360s 闸硬杀；ChromeGC 未注册。
- 处置：① chrome-gc.mjs 两处 wmic 加 PowerShell 回落（spawn 数组照 panel psScan；-Filter 按名预过滤防误杀跑手；两失败才维持不动手）真源改+同步+scp；② 跑 chrome-gc 清理；③ schtasks ChromeGC /sc hourly /ru SYSTEM（chrome-gc-task.bat）；④ panel 安全重启（/end→确认死→taskkill 残留 PID→/run，禁裸 JZBoot）；⑤ 补跑该本。
- 验证：chrome 计数 183→约 127（killed=95/23/23/23，常驻与用户窗豁免保留，仍有约 23 个按需口级反复被重拉——残留风险已记回执）；空闲内存 2.9GB→5.0~5.3GB；panel 新进程 StartTime 20:02:42 > panel.mjs mtime 19:30:23、POST 无 confirmReal 秒回 confirm-required；补跑 res 行 exit=[0] timeout=[0]（12h 窗内 0.3h 自动复用回放，FG=1881380975098008）；ChromeGC 手动 run 出新日志行 `[chrome-gc] … killed=23` 非「wmic 查询失败」。
- 适用范围：Win11 24H2+ 一切依赖 wmic 的进程枚举脚本；⚠️ 防线「文件在+任务注册」≠有效，验收必须看实跑输出；⚠️ 配置/代码改动后必验进程 StartTime > 文件 mtime。
- 状态：已验证（S2 chrome 总数未达 <60 期望值，见残留风险）

## 2026-11-10 · 七猫端口防杀加固：chrome-gc 无条件让行七猫口（跑通即保留页面）· 产出机三客户机（徐丹妮/谢雨洁/文海燕）
- 现象/诉求：作者令「七猫口只要跑通就保留进程与页面、不要被杀」。先误判为网关批末关口/七猫池杀——实查**客户机无网关、无七猫池**（9244-9246 三机全 DOWN=不存在；网关 2026-11-05 已停用），那两个杀手在客户机不存在；客户机上唯一自动杀 Chrome 的点=chrome-gc 巡检（boot 档 + JZGCPatrol 每 30 分钟 + ChromeGC 每小时）。
- 根因/风险：chrome-gc 对七猫口的让行**只依赖 machine.json residentPorts**——档案被重生成/缺该键时走「无档案=全清」，会连 9230 一起杀 = 已选好小程序的页面定格丢失、下次跑书重走环境段。
- 处置：`runner/chrome-gc.mjs` 非 FORCE 档**无条件 spare `[9230,9270,9310,9350]`**（七猫 A/B/C/D 四口，不依赖档案；`CHROME_GC_FORCE=1` 全清逃生位照旧覆盖，与常驻口同语义）；Mac 真源改 → 四端同步 → 分发三客户机（差集补推）。另核清三重保障现状：① residentPorts 三机均含 9230（已有让行）② panel `runL1` 只在 DOWN 时 ensure、不重启活口 ③ 客户机无批末关口逻辑。
- 验证：三机 `chrome-gc.mjs` md5=`bc84a4dfe80d281f6dfa2b83c66fab33` 与真源一致；三机各手跑一次 chrome-gc（xdn killed=24／xyj 23／wyh 23，跑手在跑跳过闸在位）→ **9230 全部仍 UP**（Chrome/157、156、157）；四端受管 266 条不一致 0。
- 附带项①（已修）：谢雨洁机 panel `/api/ports`、`/api/pages` 间歇挂死 >30s（`/home.html` 200 正常）——根因=`psScan` 的 PowerShell `Get-CimInstance` 全量枚举**无超时**，该机 WmiPrvSE 慢/挂时子进程永不退出 → promise 永不 settle → 该 API 永不响应，且形态灯 5s 轮询**逐口各扫一次**（一次 /api/ports=N 口=N 个 PowerShell 同刻起）不断叠加挂起实例。修=panel.mjs `psScan` 三刀：**单飞**（同刻并发共享同一次扫描）+ **8s 超时杀子进程**按已收部分输出解析（拿不到=空命中降级 unknown，禁挂死）+ **1.5s 原始输出缓存**（ports/pages 双轮询共用）；真源改 → 四端同步 → 分发三客户机 → 安全重启（核 `runs:[]`+无 L5/L6 锁 → 锁 PID taskkill → `schtasks /run /tn JZPanel`）→ 验收：三机 home/ports/pages 全 200、进程 StartTime > panel.mjs mtime、每机恰一实例持听 19223、雨洁 5 轮压测首轮 4.3s 其后 0.03s（缓存命中）。
- 附带项②（更正=假警报，非故障）：文海燕机 `ChromeGC` 每小时任务**指向根目录 `chrome-gc-task.bat`——文件在、内容对（设 node PATH 后跑 chrome-gc）、当日 04:00 正常跑过**。上轮「指向缺失文件」是拿雨洁机的 `runner\tmp\chrome-gc-task.cmd` 路径去查海燕（探法错误），无需修。
- 适用范围：三客户机一切七猫跑书；⚠️ 手动杀点保留=panel 页「down」/「本机全部关闭」按钮、人工切形态（异形态先关再重拉）、重启电脑——这三样仍会丢页面定格，属人工操作不在本加固范围。
- 状态：已验证

## 2026-11-10 · L5 落库核对 0→0 误杀（row_check 假阴性）：按名查 0 行 ≠ 没落库 · 产出机谢雨洁机（根治推三客户机）
- 现象：`tt-run5.mjs` 提交成功（tip=已全部上传、errs 空、📸提交成功截图在）却 exit 2 `平台未落库（疑似同名去重/编码拒收）：雨洁-20261110-谢雨洁-懒懒的我跑路后… 行数 0→0`（logx `row_check pre:0 post:0 ok:false`）。判断特征：同批早前《暗恋我的保镖》两次撞「同名文件已存在」toast，且**其同名预检也查 0 行**（查得到就会先抛「同名任务已存在」而根本不会去提交）——即该机按名查询对这批名字整体失明；平台真拒收时必弹错误 toast（ERR_RE 会抓住），tip 成功+errs 空则大概率是查不到。
- 根因：`clip_video_list` 按任务名查询的两侧口径**写死「子龙」**——谢雨洁机跑的是 10-28 旧版（无 11-09 platNorm 根治件），且即便新版也三处硬编码：① `tt-norm.mjs` platNorm 序号剥离只认 `^子龙\d+-` ② 0 行兜底查询只剥 `^子龙-\d{8}-`（自定义前缀 `雨洁-20261110-` strip 不掉 → tail===base → 兜底永不触发）③ `tt-run5.mjs` 两处页内联 norm 副本同写死。本批 `TT_PREFIX=雨洁-20261110-`（tt5-orch `REQ.prefix` 一等输入，客户机常态）→ 查询全盲 → 提交成功也查 0 行 → 按「无增量=假提交」判死（同族历史：run82 ×9、run5 ×2 共 11 次全此类）。
- 处置：Mac 真源 6 处根治——`runner/tt-norm.mjs` 序号剥离泛化 `^([^-]+?)\d+- → $1-`（子龙01-/雨洁01- 通用；`段-YYYYMMDD-` 形态段后紧跟连字符天然不命中=零回归）；`tt-run5.mjs`+`tt-api5.mjs` 兜底 tail 改剥**实际 TT_PREFIX**（不匹配再兜底剥 `<段>-YYYYMMDD-`）、行过滤加 `n.endsWith('-'+base)` 兜「整名前插账号序号段」形态（须含完整 base=同前缀同书，不串书）；`tt-run5.mjs` 两处页内联 norm 改 `${platNorm.toString()}` 注入唯一真源。分发=差集补推 4 件（tt-run5/tt-norm/tt-api5/tt5-net）到三客户机，逐件 `certutil md5` 对齐真源 + 各机 `node --check` 全 0。
- 验证：谢雨洁机**原参复跑跑手本体**（`tt5-pre.mjs` 拉 9231 → `TT_SUBMIT_ONLY=1`、原 half 目录、deco2/scro4、原 prefix）——旧码 0 行 → **新码命中 6 行**（2 解压+4 滚屏，与机器1成功批同构）→ `⏭ 同名任务已存在（6 行）→ 幂等跳过，不重复提交`、成功 1/1、exit 0，零写入；纯函数自检 14/14 绿（含注入安全：platNorm 源码无反引号/`${`，可安全插进 ev 模板）。
- 适用范围：L5 ttclip 一切 TT_PREFIX（自定义 `雨洁-…` 与默认 `子龙-YYYYMMDD-` 同治）；⚠️ 判断特征=`tip=已全部上传 + row_check 0→0` → 先当查询假阴性（平台「视频」列表肉眼核对任务行），禁信错误文案字面「同名去重/编码拒收」；⚠️ 平台存储名逐字改写形态未取证（修复按三种形态全兜，单例不拍新规则）；⚠️ 复跑前该口已随失败批关闭属正常，用 `tt5-pre.mjs` 正规拉起（`L5_SKIP_CL=1` 只拉 ttclip）。
- 状态：已验证

## 2026-11-10 · L5 续跑两连败：dl-atomic 新旧契约错位（下载成功报失败+错因空）+ 槽位父目录 ENOENT · 产出机谢雨洁机（根治推三客户机）
- 现象：同批续跑两崩——① `[DL] ❌ …失败（已重试5次）:` **错因为空**，但 `D:\L5素材\l5-A` 里 mp4 实际 40/45MB 完好（下载是成功的）；② 上传段 `Error: ENOENT … mkdir 'C:\Users\Administrator\Desktop\成功文件夹\.slot-1'` exit 1（`cl-slot.mjs:35`）。判断特征：**「报失败但文件明明在」= 版本契约错位，不是网络/平台问题**（旧 `dlOne` 返回裸 `'ok'/'fail'` 字符串，新 tt-api5 读 `dr.st`=undefined → 恒落 else 分支判失败、`dr.err`=undefined → 错因恒空）。
- 根因：**差集补推漏依赖件**——2026-11-10 上午只推了 tt-run5/tt-norm/tt-api5/tt5-net 四件到客户机，漏了 tt-api5 的依赖 `dl-atomic.mjs`（客户机仍 11-09 前旧版），新调用方+旧被调方=契约错位；槽位崩溃= `cl-slot.mjs` 抢锁非递归 `mkdirSync`，而 L5 编排把下载根指到 `D:\L5素材`，桌面「成功文件夹」从未被创建 → 父目录不存在必 ENOENT（该批是该机首个走到上传段的批）。
- 处置：① `cl-slot.mjs` 真源改：`slotAcquire()` 抢锁前只预建**父目录** `mkdirSync(path.dirname(SLOT), {recursive:true})`，锁本体 `<SLOT>-N` 仍原子 mkdir（「勿预创建槽位目录」铁律不受影响）；② 按作者令把客户机 L5 链陈旧 **7 件整链推齐真源**（l5-status/cl-upload/tt5-pre/tt5-split/tt5-orch/tt5-retry/cl-keepalive，含会话过期快停、暂停键、阶段分离等 11-10 根治）+ `dl-atomic.mjs`；依赖面核过=L5 链自包含（只依赖已对齐的 cl-slot/logx）；面板（panel.mjs/l5.html）按作者令不动、不重启。③ 端口 DOWN 类（9231/9226 批间被关）走 `tt5-pre.mjs` 正规拉起（不带 `L5_SKIP_CL` = 连会话预检+cl_ids 一起），exit 0；**DRY/预演按钮不带准备段，端口 DOWN 时会 ECONNREFUSED 崩裸栈**——判断特征，重启口后再点。
- 验证：三客户机 L5 域 **15/15 件 md5 与真源全等** + 各机 `node --check` 全 0；续跑（面板「继续」按钮 = `handleL5Resume` 按 state 原参重入，special/group/ prefix 全带、上传层级不跑偏）→ `phase=done attempt=2 error=null` 端到端绿。
- 适用范围：L5 全链任何「报失败但产物在/错因空」、以及槽位/目录类 ENOENT；⚠️ 推跑手**必须连同其 import 依赖一起核差集**（只推调用方不推被调方=本次事故根因）；⚠️ 面板侧 L5 链与 panel 服务分离，推代码件无需重启面板，推 `panel/panel.mjs` 才需重启。
- 状态：已验证

## 2026-11-10 · 客户机面板 19223 重启：必须走计划任务 \JZPanel，手工拉起两坑（会话回收杀进程 + 缺 PANEL_BIND 只绑本机）· 产出机谢雨洁机（推三客户机）
- 现象/诉求：`panel.mjs` 改动后按作者令重启面板，手工 `Start-Process node runner\panel\panel.mjs` 两连败——① ssh 会话一关进程就没（`panel.log` 尾出现 `^C`，再查 `NO_LISTENER`）② 本机 `127.0.0.1:19223` 通、Mac 直连 `100.96.x.x:19223` **000**，且启动行是 `跑书工作台 → http://127.0.0.1:19223（仅本机）`。判断特征：**「本机 200、外网 000」= 没走正规机制缺 `PANEL_BIND=0.0.0.0`**；「起来又没」= 会话 job 回收。
- 根因：正规机制=计划任务 **`\JZPanel` → `panel-service.bat`**（bat 内 `set L1_PROBE_ALLOW=1 / PANEL_BIND=0.0.0.0 / L4_ACCS=A / FQ_RUNNER=fq-create1` + PATH 后 `node runner\panel\panel.mjs >> panel.log`；任务 LogonMode=InteractiveToken）。绕过 bat=缺全部 env（最致命 `PANEL_BIND` 缺省只绑回环→外网不可达）；绕过任务=进程挂在当前 ssh 会话 console，**会话关闭=子进程被 Ctrl+C**（Windows OpenSSH 对会话内子进程回收）。
- 处置：① 查 `schtasks /query /fo csv` 找到面板任务名（xyj=`\JZPanel`，各机以实查为准）+ 读 `panel-service.bat`/`_restart-panel.bat` 取原样 env；② 确认 19223 无残留监听后 `schtasks /run /tn "\JZPanel"`；若首跑短命（随会话死），**再跑一次**（第二次落在持久交互会话即站住）；③ 验收三件套=Mac `curl http://<机>:19223/home.html`=200（验 0.0.0.0）+ `/api/l5/foldlist`=200 + **新开 ssh 复查监听 pid 仍在**（跨会话存活才算数）。
- 验证：pid 172112 跨两次独立 ssh + Mac 侧 home/foldlist 全 200；`panel.log` 首行=`http://0.0.0.0:19223（全网绑定）`。
- 适用范围：三客户机 `panel.mjs` 改动后的重启（静态页 `l5.html/l6.html` 随请求读盘=刷新浏览器即可，不用重启）；⚠️ 不适用：Mac/执行机的 panel（另按各自服务方式）；⚠️ 禁用 `Start-Process`/常驻 ssh 内起面板。
- 状态：已验证

## 2026-11-10 · 9231 平台探针两连坑：ssh 会话回收杀 Chrome + ChromeGC 每小时 :53 杀非豁免口 · 产出机谢雨洁机（根治推七端）
- 现象/诉求：作者令「去平台探针看组合数」，`tt-combo-probe.mjs` 连 9231 三连败——①独立 ssh 里 `tt5-pre` 拉起成功（exit0），下一条 ssh 立刻 `ECONNREFUSED` ②同会话长任务跑到一半 `Detected unsettled top-level await` exit13（ws 被断、无 onclose 处理则静默挂）③事后查 9231 恒 DOWN。判断特征：**「前一秒还在、换个命令就拒连」=会话回收杀子进程**；**「长任务中途 WS 断 + 恰在整点档」=巡检杀口**。
- 根因：① Windows OpenSSH 把 ssh 会话内 spawn 的 Chrome 收进会话 job → **会话一关子进程连坐**（`tt5-pre` 拉起的口跨会话必死，pre 与探针必须同会话跑）；② `\ChromeGC` 计划任务每小时 **:53**（`\JZGCPatrol` 每 30 分另有一档）杀非豁免口——9231 不在 `sparePorts`、且 xyj `machine.json.residentPorts`=**空**（无档案兜底）→ 首跑探针正好横跨 20:53 被整实例清掉（实证：同刻多个 profile 存储被写、探针 ws 断）。
- 处置：① 探针/pre 类操作**同一 ssh 会话一把跑**（ps1：pre→探针）；探针加固=逐字段 evaluate+增量落盘 `tt-combo-out.json`+`ws.onclose` 显式 reject（被杀只丢当前字段并报 `WS_CLOSED`，不再 exit13 挂死）② **根治（作者令「改」）：`runner/chrome-gc.mjs` 无条件豁免 9231**（`sparePorts.add(9231)`，与 11-10 七猫口同语义，`CHROME_GC_FORCE=1` 照旧覆盖）。
- 验证：`chrome-gc` 七端 md5 全等 `d4f60f8c`、三执行机+三客户机 `node --check` 全 0；豁免后探针同会话 4 字段全通（解压音乐 24 / 切片 3 / 滚屏音乐 24 / 背景 12 路径，exit0）——组合数 24×12×3=864、解压≡滚屏音乐树实证同源。
- 适用范围：三客户机及任何跑 chrome-gc 的机器上做 9231 只读探针与 L5 长批（防 :53 掉口崩下载段）；⚠️ ~~9226/9225 仍裸奔~~ → **同日作者拍板「可以」：`sparePorts.add(9225); sparePorts.add(9226);` 已一并豁免**（L5 上传口 + L4 主口，`residentPorts=空` 的机器同样受益；内存面=每机多保活 2 个创量实例，吃紧可 `CHROME_GC_FORCE`/回退该行）；⚠️ 探针纪律=零写入（只读 `vue.options`/本地级联设值/绝不点保存提交）。
- 状态：已验证

## 2026-11-11 · L5 创意云目录树「刷新不准确」+ 队列假跑 两根治 · 产出机徐丹妮（根治推三客户机 + 四端同步）
- 现象：① 丹妮机 L5 页点 ↻ 刷新创意云目录树后仍不是最新的（新建日期目录刷不出来）；② `/api/l5/queue` 卡 `running:1` 长达 25h+，而 `/api/l5/status` = `state:null` + `lock pid=0/alive:false` → **假跑**（面板显示在跑、实际零进程），该书还被 dup 挡着不能重新入队。
- 根因：目录树侧三处——`l5.html` 的 ↻ 链路只把 `refresh=1` 传到顶层+组层，`loadDates` 唯一调用方 `onGrChange` 两条路径都不传 → **日期层永远读 `cl-folders.json` 旧缓存**；panel 缓存无 TTL（只有 refresh=1 才重建）；服务端「刷新失败回旧数据」`ok:true+stale` 在组层/日期层被前端静默丢弃、toast 恒报「已强制重建」= 假成功；↻ 不带 `FOLD.pending` → 组/日期选中态被清空、重选又读旧缓存。假跑侧两处——`l5-queue.mjs settleRunning` 按 `x.name === e.book` **全等**匹配（行名带不带 `.txt`、首尾空格差一字即漏），漏配就 `continue` **永不结算**；且 panel 重启后无人再结算（丹妮实锤：11-10 19:59 标 running、21:10 批末已写 `gate book:generate count=1`＝批末确实跑过，条目却没结清）。
- 处置：① `panel/l5.html`+`panel/l6.html`：refresh 一路透传到日期层（↻/自动刷新/恢复选组全带）、↻ 带 `FOLD.pending` 保住选中态、stale 按层汇总进 hint 单槽显示 + toast 区分「三层真重建 / 部分层回旧数据」、日期层报错不再静默；② `panel/panel.mjs`：目录树缓存加分层时间戳 TTL `FOLDERS_TTL_MS`（缺省 10min；旧缓存无 `stamps` → 首读自动重建一次自愈），L5/L6 两个 folders handler 同改；③ `l5-queue.mjs`：匹配归一（剥 `.txt`+trim）+ 新 `failUnmatched` 批末兜底（rows 非空却无该书行 → 判失败）；`panel.mjs` 新增 `l5ReconcileOrphans()` 对账闸（`l5child` 空 且 `L5_SETTLING` 空 且 L5 锁不活 → running 一律判失败），启动 +5s 跑一次、`/api/l5/queue` 每次读也跑；判失败**不自动补跑**（红线），作者可重新入队。
- 验证：`runner/tmp/l5-queue-selftest.mjs` **7/7 绿**（精确匹配/归一匹配/无行判失败/旧口径不误判/空 rows 不动/他 dir 不动/done 不回退）；四端 `sync-manifest` **271 条不一致 0** + `panel.mjs`/`l5-queue.mjs` 四端 `node --check` 全 0；三客户机 4 件（panel.mjs/l5.html/l6.html/l5-queue.mjs）`certutil md5` 与真源全等，panel 重启后 `startedAt > panel.mjs mtime`（确证跑新码）、服务端下发 `l5.html` md5=`dd5619579182ce4fb3271bb51fcbf62f`、三层 `?refresh=1` 三机全通；**丹妮机假跑已清：running 0 / failed 1**（启动对账把卡 25h 的条目判失败）。
- 适用范围：三客户机 L5/L6 创意云目录树与 L5 队列；⚠️ 判断特征=`queue.running≥1 但 status.state=null 且 lock.alive=false` → 假跑，重启面板由对账闸自动清，**禁当在途批干等、禁手改 `runner/tmp/l5-queue.json`**；⚠️ 谢雨洁机当时 panel 整机掉线（无 node 进程、19223 无监听、`\JZPanel` Ready 未跑）→ 一条 `schtasks /run /tn JZPanel` 拉起即好（重启面板必走计划任务，禁手工 Start-Process）；⚠️ 组层出现 `11.11` 而日期层最多 `11.10` = 平台真实结构（11.11 建在特殊层下），不是缓存没刷出来。
- 状态：已验证

## L5 结果仓库丢书族·六坑一次根治（2026-11-11，产出机=谢雨洁机/文海燕机/徐丹妮机，同族连环）

- 判断特征：客户机 L5「结果仓库」成功/失败书莫名消失、或平台上素材明明全 SUCC 却判「生成失败」「未上传」、进度「下载 94/10」乱跳、队列排队行带完成时间。
- 根因（六坑，前四坑叠加让带客户前缀的书 100% 假阴性）：① **双前缀**：书名自带「谢雨洁-」再拼 TT_PREFIX → 平台入库自动去重存单前缀行 → 双前缀查询 0 行（修：`tt-run5`/`tt-api5` 前缀已带则不再拼）；② **up_file 归属失配**：上传文件名=「客户名NN-书名」（运行序号插入）vs 书名「客户名-书名」，norm 后隔一字不匹配 → 归属 0 件 → 10/10 已入库判「未上传」（修：`l5-status.mjs` `bookOf` 剥「汉字-2位数字-汉字」序号再比，两侧对称）；③ **失败书不入册时序**：`finalizePartial` 在 `phase='done'` 前收集失败书，而 `terminalFail` 只在 done/failed 态生效 → 永远收集 0 条（铁证 `partial_cleanup.failed:0`；修：`tt5-orch.mjs` 收尾判定用 `{...state, phase:'done'}` 口径）；④ **成功书不入册**：旧 panel 只有手动「清空」才并台账，队列自动接续 1.7s 覆盖 state → 实时成果消失（修：`panel.mjs` `l5AfterBatch` 批末自动 `mergeShelf`+`upsertShelfFails`，停止批也入册）；⑤ **dl 计数**：dl_ok/dl_skip 秒传复用反复记同一文件按事件数累计越滚越大（修：按文件去重 `uniqDl`）；⑥ **队列 done_at 残留**：retryFailed 退回条目不带清完成时间 → 排队行自相矛盾（修：`markStatus` 置 queued/running 清 done_at/err + retryFailed 同清）。
- 处置：全部改真源（`tt-run5.mjs`/`tt-api5.mjs`/`l5-status.mjs`/`tt5-orch.mjs`/`panel.mjs`/`l5-queue.mjs`/`l5.html`）→ 四端 sync-manifest 271 条不一致 0 → 分发三客户机；假阴性书**零重新生成**救回（平台素材在，新码幂等跳过提交→下载→上传→入册）；成果台账从 `logs/*.jsonl` up_file 事件完整重建（补录脚本 `runner/tmp/shelf-backfill.mjs`，幂等、只收 10 件齐书）。
- 验证：雨洁机实测——翻案「成功 0·失败 1」→「成功 1·失败 0」（继女婚礼）；3 本假阴性重跑全绿；台账 13 条全成功 0 失败，批末自动入册 11→13 实测生效；海燕机 3 本假阴性同翻案（风禾尽起/雪落南门/迟迟）。

## 2026-11-11 · L5 误杀族·五坑一次根治（瞬时故障被放大成杀批/杀队/跑双份）· 产出机徐丹妮机（根治推三客户机 + 四端同步）
- 判断特征：一天内两起连环——① 批次中断报「会话换票后仍失效（exit=3）」但事后 `cl-keepalive --check` 会话新鲜、Chrome 活着；② 全停闸报 `book:upload`/`book:download` 连挂全停；③ 上传报 `checkMd5 失败: `／`materialUploadAndSave 失败: ` **错误尾为空**；④ `tab-rebuild-failed: TypeError: fetch failed`；⑤ 同一本书在队列里出现两条 queued 会跑双份。**空错误尾=页内API空包（页签/浏览器挂死），fetch failed=CDP 端口级死，均非登录问题**。
- 根因（五坑，全属「瞬时故障无自愈→被放大」）：① **keepalive 复核无退避**：换票把 Chrome 拉起成功后立即复探，实例未就绪窗口 `fetch failed` → 误判 exit3 登录失效 → `fail(keepalive,3)` 硬根因码 → 杀批+全停（实锤 11:41《划掉我的名字》）；② **失败书可重复入队**：`enqueue` 查重只算 queued/running，failed 不算 → 客户看到失败手动再入队 + `retryFailed` 旧条翻回 = 两条 queued（实锤同书双条）；③ **页签挂死空包无自愈**：CDP evaluate 30s×3 超时返回 undefined → `apJson` 空包不重试不重建直接抛空错误 → 6 连败整本记失败（实锤 12:07《夫君的恩情比天大》）；④ **浏览器整机挂死无自愈**：CDP `/json/new` 本身 fetch failed → 页签重建也死 → `fail('upload-A',1)` 杀整批（实锤 12:50 一批 4 连挂）；⑤ **materialUploadAndSave 空包同款缺口**（落库调用走独立 evSafe 不经 apJson，空包抛空错误）。
- 处置：真源五件——`tt5-orch.mjs` keepaliveGate 复核退避 5×20s（「无响应/fetch failed」=实例拉起中）、耗尽仍无响应改 `fail(keepalive,2)` 非硬根因（走连挂计数不再一发杀队）；`l5-queue.mjs` failed 也算「在系统」拦重复入队（引导走重试）+ `drop` 排队行删除；`panel.mjs` drop action + 全停闸 key 修正（硬根因 key 恒取错误段，不再误导成 book:download）；`l5.html` 队列摘要点开浮层逐行「移除」；`cl-upload.mjs` 三级自愈——apJson 空包→重建标签、`rebuildTab` 先探 CDP 死则 `ensureBrowser` 按 tt5-pre 同款 profile 拉起 Chrome 等就绪、`saveRaw` 空包同款重建重试、开跑前 ensureBrowser（原裸直连会 exit 1）。
- 验证：三客户机+真源 md5 全等、`node --check` 全 0；丹妮机实弹——5 本问题书（划掉我的名字/夫君的恩情比天大/长风渡/长姐的菩萨心/老娘的钱保住了+河里漂来个君夫夫）全部断点续跑救回（已入库件秒传复用零重复生成费），终态 28/28 全成功 0 失败；`cl-upload`/`tt5-orch`/`l5-queue` 每轮跑批新读文件=分发即生效，panel 侧改动随队列排空安全窗重启生效（drop 动作受理探活通过）。
- 适用范围：三客户机 L5 全链；⚠️ 判断特征口诀：「错误尾为空」=空包（页签/浏览器挂死）、「fetch failed」=CDP 端口级死、「事后会话新鲜」=当初误判登录——三种都**不是**登录问题，禁去换票/重登白费；⚠️ **Chrome 进程积压的真身=自动化口页签只生不灭**（每次 cl-upload/tt-run 建页不关，xdn 实锤 9225 堆 27 页签=31 进程、9231 堆 21=24 进程；**客户个人 Chrome 进程另算，清理绝不能碰**）——已根治=`cl-upload.mjs` 开跑收旧页签 + `tt5-pre.mjs` 每批收尾（各保留最新 3 个、总数不低于 2、绝不关自己页签，同伴误关有空包自愈兜底），另附一次性人工清理法=`runner/tmp/xtabs.mjs`（只关自动化口多余页签）；⚠️ 批在跑禁止重启 panel（批末钩子会丢），跑手类 .mjs 分发即生效无需重启。
- 状态：已验证
- 适用范围：三客户机 L5 全链；⚠️ 旧「删源」时代部分成功书 txt 已被删不可找回（雨洁 7 本），2026-11-11 起成功书源 txt 改**归档 `text/成功文本/`**（`moveSrcToOk`，不删）；⚠️ 改 l5-status.mjs 后**必须先 scp 再跑依赖它的脚本**（import 磁盘旧版= `not a function`）。
- 状态：已验证

## 2026-11-11 · 客户机点众参数探针三层连环崩（路径/缺档/期望写死）· 产出机谢雨洁机
- 现象：xyj-A jz1 七平台探针（`/api/l1probe`）点众 exit 1 `ENOENT ...\Projects\chrome-auto-memory\runner\config-dz.json`；修路径后二炸 `config-dz-b.json` ENOENT；再修后 exit 2「回传/充值硬编码不在表内 ×6 + 渠道名前缀 0/3」。
- 根因（三层）：① `runner/tmp/dz-acct-params-audit.mjs` ROOT 候选只认 `~/`、`~/Projects/` 布局，客户机=盘根级 `C:\chrome-auto-memory` 全落空回落后者；② CFG_B 硬读 `config-dz-b.json`，客户机 `accounts=["A"]` 只有 config-dz.json → 崩；③ WANT 期望表写死作者机**已作废**旧硬编码（448588/18580833/18580834、前缀 微大-汪自立），客户机跑手参数真源=本机 `l1-params.json`（客户自己的 ID）→ 断言必然误报。
- 处置：`dz-acct-params-audit.mjs` 三改——ROOT 首选脚本自身定位（`<ROOT>/runner/tmp/` 上两级，任何布局通用）+ 候选补盘根级；三档凭据 readCfg 容错、targets 按存在性组装、全缺 exit 2 明确停问；WANT 同源化=期望改取 `l1-params.mjs l1Callback/l1Recharge` + `account.mjs chanPrefix`（与 dz-run1 覆盖后逐值同源），写死值降级兜底，断言口径改「ID 在表内」（名称双侧展示不作断言，原写死正则退役）。
- 验证：xyj 探针 exit 0 覆盖 2/2 异常项空（期望来源=l1-params：AA 回传 450930 卡50 ✓ / 充值 18583824 小额 ✓；AB 450929 / 18584071 抖小 ✓）；七机（四执行机+三客户机）md5 全等 `9ea2c253`、四端 node --check 全 0。
- 适用范围：客户机/单账号机跑点众参数探针（`/api/l1probe` 点众档）；判断特征=ENOENT 指 `Projects\chrome-auto-memory`（路径层）或 `config-dz-b.json`（缺档层）或「不在表内×N+前缀 0/N」（期望层）。⚠️ 渠道名前缀样本合规 0/3（期望 抖小-谢雨洁）为展示项非断言——存量链样本多为 NB 前缀（抖超超小-谢雨洁-…）与 std 前缀不同链，不判异常；⚠️ `runner/tmp/central-*.mjs` 仍有同款 homedir 硬拼 ROOT（作者机专用探针、客户机不跑），暂不动，遇到再修。
- 状态：已验证

## 2026-11-11 · 番茄 NB 回传规则平台侧改名 → 整链 exit 4（std 不受影响）· 产出机客户机文海燕
- 现象：番茄 **NB 链**（`chain=nb`）连续 23 次 `exit=4`，报 `回传规则「全传」未命中（no-opt）；候选: 平台回传规则 / 不回传—请注意自行回传 / 卡50 / 全回传`；同刻 **std 链正常 exit=0**（std 回传=卡50 在候选内）。
- 判断特征：**番茄只有 NB 灭、std 好 + 下拉候选里有「全回传」却没有档案里的「全传」** → 平台侧回传规则改名，不是渲染时序、不是参数没配（跑手 `findOpt` 已有分波渲染兜底：条件等待 cap 2500ms + 失败路径重读 600ms，`FQ_DRY=1` 零写入档复现同样 4 项 = 稳定状态）。
- 根因：客户机 `runner/account.json`（客户模式 `apNode('l1')` **整棵替换 `l1-params.json`**，真源=account.json，别去查 l1-params）`l1.platforms.番茄.A.nb.callback={name:"全传", id:"1880725513197572"}`，而平台把该 id 的规则**改名成「全回传」**（作者后台确认）。档案侧全程没变（备份链 `account.json.bak-*` 自 11-09 起恒为「全传」；11-11 11:56 那次改动只动知乎小程序名）；时间锚=最后一次成功建链 **11-10 22:27**（`fq-handoff-A-nb-*.json` mtime），此后全灭。
- 处置：作者明令后改 `account.json` `nb.callback.name`「全传」→「全回传」（**id `1880725513197572` 不动、std 不动**）。操作三细节：① 该档案是 **ReadOnly 属性**，scp 直推会被 `Permission denied` → 先 `Set-ItemProperty -Name Attributes -Value Archive` 清只读、推完恢复 `ReadOnly`；② 改前 `Copy-Item` 备份到 `runner/tmp/account.json.bak-20261111-5`；③ 精准替换（全文 `"全传"` 仅 1 处，`"全回传"` 另有 4 处，须按上下文 id 行锚定，防误伤），改后 diff 恰 1 行 + JSON 合法 + 顶层键数不变 + md5 两侧比对。
- 验证：改档 `13:51:40` 落盘 → **`13:53:57` NB 链真跑 exit=0**，《大婚当天女副将提议射凤冠讨彩…》handoff 记录 `回传规则=[全回传] 充值=[抖超超小]`（面板真实跑手，非 DRY）；备份 `tmp/account.json.bak-20261111-5` 可回退。
- 适用范围：三客户机番茄 NB（客户模式档案=真源）；⚠️ 排障别按作者机口径去读 `l1-params.json`——客户机 `platNode()` 走 `apNode('l1')` 整棵替换，读错文件会得出「配置是 roi/没问题」的假结论；⚠️ **平台侧改名/删规则是外部变更，档案里的 name 会静默失配**——`findOpt` 只按 name 文本匹配、档案里的 id 未用于兜底（防呆改码本轮因 9234 CDP 超时未落地，回退干净、五端 md5 一致），复发时按本条判断特征直接核对平台规则 ID。
- 状态：已验证（NB 链恢复 exit=0；防呆改码与那 23 本失败书补跑待作者明令）

## 2026-11-11 · 番茄 L1 反复超时的真根因（L5 抢资源 + 9234 常驻让行清不掉）+ 作者判定口径「翻完 30 页未命中=无书」· 产出机客户机文海燕
- 现象：同一本《男友的房只写他名字，却逼我出20万装修？做梦去吧！》L1 三连败 `exit=null 600s` / `exit=-1 553s` / `exit=null 600s`，stderr 全是 `[CDP超时] to=10000ms 第1次/第2次`，而排在它后面的书 35s 全绿、11-10 同一本书 48s 也成功过。
- 判断特征：**「只有深翻页的书卡死、旁边的书全好 + stderr 成片 CDP 超时」= 资源/环境问题，不是书也不是参数**；再看 stderr 有 `跳页失败 at15(cur=15,expected=30,…)` = 该书排在**第 30 页（300 条末页）**必须深翻到底。
- 根因（两层）：① **L5 素材流水线与 L1 并发抢资源**（`tt5-orch`/`tt-api5` 不在 `chrome-gc` 的 `runnerRe` 跑手闸名单里 → 不阻断 GC 却持续吃内存；实测同刻 chrome=117~123、空闲仅 3.0~3.6GB），慢 renderer 上跳页 evaluate 10s 恒超时；② **`chrome-gc` 杀不到 9234**——它在 `machine.json residentPorts` 常驻让行名单里 → 只清孤儿、旧 renderer 的卡死状态永远清不掉（实测 `killed=31` 后 chrome 117→115、内存反降，L5 立刻补回）。
- 处置（**两样都做才有效，缺一不可**）：① 等**全部跑手空窗**（`node` 只剩 panel；只等 `fq-create1` 不够，L5 也在抢）→ `chrome-gc` 此时闸放行 `killed=38`、chrome 123→107；② **按 `--remote-debugging-port=9234` 精准杀掉番茄口重建 renderer**（残留 0；L5 用 9231/9226 不受影响，panel 见 DOWN 会自动 `ensure-port` 重拉）→ 紧接着补跑：**86.9s 走完全部 30 页不再超时**（对照前三次 600s/553s）。
- ⚠️ **作者判定口径（2026-11-11 明令）**：番茄**翻完全部 30 页仍未命中目标 book_id = 平台无该书（A 类）**——停，不重跑、不派 RCA、不送 L4；跑手给的「疑似候选」不再作为停问理由。本例 `book_id=7706054982801312792` 昨日（11-10 22:12）尚能建链、今日 30 页走遍 `[1..30] 中断=否` 不在库 → 作者当场确认「该平台内没有这本书」，该书 L1/L4 一并作废。
- 附：**L4「`商品库(3476293685479211)无 CL_PRODUCT_ID=… 行（作者圈定 ID未命中）`」= 行未落定的瞬时态，重跑即成**——本机 310 条 l4t 实测 272 成功（88%），其中 **35 本属「先失败后成功」**（同书后来全 `exit=0`）；失败里 `exit=2` 早期 11 条（缺 ebpid/模板未找到/`跑手未吐[timing]`）对应书也已全部转绿。
- 适用范围：三客户机番茄（及一切深翻页平台）L1 超时排障；判断特征口诀=「旁边的书好、深翻页的书死 + 成片 CDP 超时」→ 先查并发抢资源 + 常驻口是否该关口重建，别去改跑手参数（`FQ_MAX_PAGE` 限页=找不到书，属改参硬救）。⚠️ `chrome-gc` 的 `runnerRe` 不含 `tt5-orch`/`tt-api5`（L5 不阻断 GC 却抢内存），空窗判断要连 L5 一起看。
- 状态：已验证（超时根因根治；该书按 A 类无书收口）

## 2026-11-11 · 新机 L6 部署链三坑（能力包404/中文名错码/起服口径）· 产出机desktop-qrjhkol-1（新机首装）
- 现象：① `Add-WindowsCapability OpenSSH.Server` 拉不动、GitHub 直链 `.../download/v10.4.0.0/...` 报「连接被意外关闭」+ 镜像 404；② pack-dist 的 tar 在 Windows 侧解压报 `Invalid empty pathname`（8 个中文名 docs/memories 落地失败），补 scp 后文件名仍与包内不一致；③ 面板若用 ssh 会话内 `Start-Process` 起，会话一关进程即死。
- 根因：① **真实 tag=`10.4.0.0p1-Preview`（`v10.4.0.0` 是 404 根因）**，且 `release-assets.githubusercontent.com` 被墙（api.github.com 通、资产域名不通）；② tar/scp 把 UTF-8 文件名按系统 ANSI(GBK) 落盘 → 名错码（**内容 md5 全对，纯名字损伤**）；③ Windows OpenSSH 会话回收杀子进程。
- 处置：① 国内镜像下修正 tag（`ghproxy.net/https://github.com/.../10.4.0.0p1-Preview/OpenSSH-Win64-v10.4.0.0.msi`，机器1 实测 6889472B md5 `80391e10`），或新机直下 npmmirror（Node 走 `cdn.npmmirror.com/binaries/node/v22.21.1/`）；② **md5 定位改正名**：PS 脚本内嵌 base64 正确名（纯 ASCII 脚本零编码依赖），按内容 md5 找到错名文件 Move-Item 改正——22 件全修，内容零损；③ 正轨=`panel-service.bat`（纯 ASCII！中文注释会被 GBK cmd 拆碎）+ `schtasks /create /tn JZPanel /sc onlogon /it` + `/run`，`PANEL_BIND=0.0.0.0` + 防火墙放行 19223，跨 ssh 会话 pid 存活验收。
- 验证：新机 238/238 文件齐、l6.html/status/queue/run 冒烟 200/400、`Get-Service sshd` Running、两次独立 ssh 复查 pid 不变。
- 适用范围：任何 Windows 新机首装 OpenSSH/Node + 中文名文件分发 + 面板起服；⚠️ 判断特征：tar 报 empty pathname 或 scp 后 comm 比对「有缺失又有多余」= 名字编码损伤非内容丢失（先 md5 对内容再动）；⚠️ `Add-WindowsCapability` NotPresent/超时一律走 MSI 兜底（PACKAGE-PLAN ⑤ 同族）。
- 状态：已验证

## 2026-11-11 · 创量登录两态卡点（cl_t 残留页 / pdconfig 半程态）· 产出机desktop-qrjhkol-1
- 现象：mobgi-login 填值+点登录后仍停 `/login`（exit 4），或已到 `/pdconfig` 但 keepalive 探活恒 `-10002`、`login_user` 读不到。
- 根因：① 残留 `login?cl_t=<固定时间戳>` 页状态让 SPA 表单提交不发请求（Network 抓包零请求零 toast 即此态）——**干净 `Page.navigate` 到 `/login`（去 cl_t）重填即通**；② `/pdconfig` 是半程态：`login_user` 要**进工作台（点「标准版」）才写入**，停在选版页时 API 身份头为空 → -10002（合并版 mobgi-login 注释已预言）。
- 处置：① 强制干净重导（`Page.navigate https://cl.mobgi.com/login` 等表单≤12s 重填）→ loginInfo 200 → 跳 `/pdconfig`；② 点「标准版」卡片进工作台 → `login_user` 落地 → keepalive `code=0`。排障抓法：CDP `Network.enable` 看有无登录请求（比读 toast 可靠，el-message ~3s 自动消失）。
- 验证：`cl-keepalive --check` 返回 `ok:true fresh:true`；`/api/l6/folders?level=specials` 200 吐目录树。
- 适用范围：创量 9251 首登/换票；判断特征=「点了没反应且 Network 零请求」→ cl_t 残留态走干净重导；「到了 pdconfig 但 API -10002」→ 点标准版进工作台。⚠️ 与 mobgi-login 合并版（副本 WANT 切号 + 主侧 FORCE_LOGIN 清 cookie）配套。
- 状态：已验证

## 2026-11-13 · L6 上传 exit 3「登录探活 code=ERR → 提示先跑 cl-keepalive 换票」实为 tab/renderer CDP 通道挂死 · 产出机雷霆战机
- 判断特征：L6 上传段报 `── 会话探活 ── ⚠ 登录探活 fetch 抖动 → 重试 1/2 … 2/2 → 登录探活 code=ERR → exit 3（主代理先跑 cl-keepalive 换票）`，且**日志间隔呈 120s + 3×~60s 精确整段**（120s=`Page.enable`+`Network.enable` 各挂满 send 超时 60000ms，3×60s=3 次探活 evaluate 各挂满）；**同刻前置 `cl-keepalive --check code=0` 不是反证**——keepalive 选「首个 cl.mobgi.com 页」、upload 按 `CL_TAB_URL_MATCH` 选精确页，两者可一活一死。
- 现象：`l6-20261112144452`（雷霆战机 9251）2 单元均 `upload exit 3`，up_ms 303377（5:03），批 code=3；截图网页红字即上文。
- 根因：**H1 实证**——匹配 tab 的 CDP 通道/renderer 挂起（进程活着、无崩溃 dump、空闲内存 17.9%）：只读探针 `runner/tmp/l6-cdp-probe.mjs` 5s evaluate `1+1` → 死 tab `TIMEOUT`、同实例健康 tab `1+1=2(25ms)` 且页内 fetch `code=0`（网络/会话全通）→ 排除网络与登录态；跑手把「通道死」误报成登录态问题并给出误导指引（换票救不了通道挂死，且 keepalive 同刻恰好绿）。
- 处置（`runner/cl-upload6.mjs`，改后 md5 `32ea77fdfe32d98426b9f2f1f1891610`）：① `ev()` 打 `cdpTimeout` 标、探活错误分型——`CDP_TIMEOUT` 不进重试循环直接 **exit 6**（新增专用码，不复用 3），`ERR` 照旧重试 2 次→exit 3；误导句「主代理先跑 cl-keepalive 换票」删除（grep=0），仅真 `code≠0` 且通道健康才提示换票；② `connect()` 握手加 5s 上限 + connect 后 5s `1+1` 体检 → 不通自愈：重选同模式 tab → `/json/new` 新建 `WANT_URL` → 仍不通才 `fail(6,…)`；`fail()` 加 `noShot`（通道已知挂死免截图，否则截图同走 CDP 再挂 60s）。逃生位：`L6_PIPELINE=0` 回旧串行（链路完整，缺省未动，降级=作者裁决）。
- 验证：`node --check` 机器1/电脑D/雷霆三端全绿；`grep` 误导句=0、`CDP_TIMEOUT`=3、自愈=17；四端 md5 cl-upload6 一致（机器1/电脑D 实测 `32ea77fd…`；雷霆/C 本轮 ssh 超时待补推，交接命令见 RCA 报表）；判型探针逐 tab 结果如上（只读，未真跑业务）。
- 适用范围：**一切「CDP 成片超时」型 L6/创量页内失败**——判断特征=日志间隔精确 60s 整段 + keepalive 却绿 → 先想通道挂死，禁先怪登录态、禁改跑手参数重试；✅ **已同构根治四件（第 2 轮，2026-11-13）**：`cl-group6.mjs` 补 `send()` 缺省 8s 超时（reject 打 `cdpTimeout`）+ WS 握手 5s 上限 + 连接后 5s `1+1` 体检 + 自愈1重选/自愈2`/json/new`新建，仍不通 `fail(8)` 分型呈报（改后 md5 `213e7abb23f688c5861e9fbe30dccd42`）；⚠️ 真跑验证待首跑观察 stderr「体检/自愈」行（真跑=业务写入，RCA 边界内禁做）；⚠️ 雷霆 9251 档位三机不一致（`account.mjs` 判 A / profile 实为 `.b-mobgi-profile-p6` B）需作者裁决后才能归位 `cl-keepalive` 防串号闸。
- 验证（第 2 轮，2026-11-13）：`cl-group6.mjs` 改后 `node --check` 绿（机器1/雷霆两端）；`grep -c "const fail"`=1、`1+1`/`cdpTimeout`/`握手` 命中、`cl-keepalive` 仅现于「禁跑」提示句 3 处；只读探针 `l6-cdp-probe.mjs 9251 'carousel-material'` → 死 tab `1+1=TIMEOUT(5010ms)` 判型 H1 复核（零写入）；md5 `213e7abb23f688c5861e9fbe30dccd42`（503→538 行）。
- 状态：已验证（判型探针实证 + 改码静态闸绿；真跑观察待首跑）

## 2026-11-13 · 点众归属闸误报「在线 admin_id=X ≠ 期望 Y」实为 node 通道 cookie 缓存串号（浏览器两号都登对）· 产出机文海燕机
- 现象：海燕机点众超短书《第一百期晚安，他把我的情书念给了别人听》A 槽（中短）类型闸正确拒收转 B 槽（超短），B 槽 preflightNode 报「账号归属校验失败（node 通道）：在线 admin_id=120330，config 期望 119610」exit 2；表面像「第二个账号登不上」。
- 判断特征：报错带**「（node 通道）」后缀** → 先零写入 `runner/tmp/dz-whoami-probe.mjs <port>` 读两口**浏览器真态**再定性；本例实证 9228=120330（3651 中短）/9229=119610（3636 超短）**均与 config 期望吻合、两号都登对**，且 `dz-auth-9228.json`/`dz-auth-9229.json` **同秒同尺寸（11-09 14:59、151B）= 同一份 120330 会话写进两口缓存** → 缓存串号实锤。
- 根因：①缓存写入把同一会话落进两个端口的 dz-auth 文件；②200 续期制让错号会话永远续命（错号请求也能 200）；③preflightNode 归属不符**直接 exit 2 不回落浏览器复核** → 把「缓存会话的归属」误报成「在线账号」（闸本身拦对了——放行会拿错号会话建链，但报错误导排障方向）。
- 处置（`runner/dz-run1.mjs`，改后 md5 `3c4496b55634beb2aa1718ed54eef8c0`）：①归属不符 → 作废该口缓存（`dzInvalidateAuth`）+ 回落 CDP 两闸复核**浏览器真态**，真态也错才 exit 2；报错措辞区分「缓存会话 admin_id」vs「浏览器在线 admin_id」；②缓存落 admin_id 指纹（`dzSaveAuth` 第二参），取用指纹对不上=错号缓存直接作废回落（`dzAuthMeta` 前置检查）；③止血=删客户机 `dz-auth-*.json`（wyh/xdn 已删；xyj 有 5 在途 run 顺延——其在途 run 均已过闸说明缓存本对，删了只会把写段挤去页内通道）。
- 验证：Mac+三执行机 `node --check` 绿；四端 md5 `dz-run1` 全等 `3c4496b5…`；三客户机（xdn/xyj/wyh）同 md5；wyh 冒烟 `DZ_SLOT_PROBE=1` 双闸全过（A 120330 / B 119610）。
- 适用范围：点众一切「node 通道归属不符」报错——**先 whoami 探针读浏览器真态：真态对=缓存串号（本条，删缓存即愈），真态错=真登错号（走「切换账号」或改 config.adminId）**；同款缓存串号风险四槽/单口双号机通用。
- 状态：已验证（改码+四端同步+三客户机分发+冒烟绿；该书补跑待作者明令）

## 2026-11-13 · 策略名与命名码对不上 = 模板 namingRuleConfig 残留他书旧码（11-12 丹妮机同款复发雨洁机）· 产出机谢雨洁机
- 判断特征：作者报「策略名和命名码对不上」→ 先跑零写入探针 `node runner/tmp/cl-strat-nc-probe.mjs <port> <策略名或strategyId>` dump 双码对照：`namingRule.projectName`（主命名码，**一般是对的、=本书记码**）vs `namingRuleConfig.list[].projectName`（按账户命名配置，allocationMethod=SAME，**残留=模板上一本书的旧码**）——两处不一致即本条。批量影响面用 `runner/tmp/cl-strat-nc-sweep.mjs <port> <起始日>`（2026-11-13 已补翻页：老策略不在首页 100 条内，单页扫必漏，51131~51133 实测漏扫）。
- 现象：雨洁机 6 条 NB 策略中招（作者报 3 本：51131 离婚前夜三缺一／51132 庆生宴生父／51133 欠了八十万；sweep 另扫出 3 条：51110 九州我退场在第五个寒冬〔残留=风停在18岁〕、51129 她笑着给我系平安符、51130 丈夫接回白月光）——策略名与主命名码都是本书记码，唯 `namingRuleConfig.list[0].projectName` 全是《死遁苗疆后》旧码 `NB-<日期>【T谢雨洁-B死遁苗疆后-P番茄-…FG1881171731944452】<当日标号>`（九州条残留《风停在18岁》），且 advertiserId 还是模板原账户。
- 根因：同 2026-11-12 丹妮机 RCA——模板 configAreaData 带**按账户命名配置** `namingRuleConfig`（allocationMethod=SAME），cl-run4 原样拷贝 → 每条新策略都带模板残留的他书旧码。真源 `runner/cl-run4.mjs` 已于 11-12 根治（L1138-1143：`list[].projectName` 同步覆盖为 NAME_CODE、结构字段不动、无 list 跳过）；**这 6 条全创建于 11-12 22:35~23:03（补丁分发前），11-13 起新建已干净**。
- 处置：① 影响面 sweep 全量翻页扫（雨洁机 2026-11-10 起 727 条 → 中招恰 6 条、全是 11-12 补丁前产物；丹妮机同窗 26 条 0 中招＝其存量已清）；② 探针 `cl-strat-nc-probe/sweep.mjs` 补翻页+**CDP 20s 超时与 3s 单次重试**（11-13 加固：L5 占口页面忙时 evaluate 不回，旧码无 timer → 顶层 await 挂死 exit 13，xyj/wyh 各踩）后差集分发三客户机；③ **存量 6 条已回修**（11-13 作者令「回修」）：返工工具 `runner/tmp/backfill-nrc-1113.mjs`（DRY 缺省→GO=1 真写；只覆盖 `namingRuleConfig.list[].projectName := namingRule.projectName`，结构字段/商品/号/策略名全不动；strategySave strategyId=更新语义单发禁重试、响应丢失回读定性零盲发、每条保存后回读核验、读接口瞬时 Failed to fetch 自愈 1 次；md5 `13b8de745fb813eddc5e34ca50dfd219` 分发三客户机）——51131/51132/51133/51129/51130/51110 全部 [OK]，复扫 727 条 0 中招。
- 验证：零写入——51603（11-13 06:52 补丁后建）nrc.list[0]=本书记码与主码一致；51131/51132/51133 probe dump 双码差异实锤；sweep 复扫中招集合稳定 6 条；三客户机 `node --check` 绿。
- 验证（11-13 回修后）：雨洁机 GO=1 真修 6/6 全 [OK]（4 真修+2 幂等跳过，逐条回读核验 nrc=主码、主码未漂移）→ 复扫 727 条 **0 中招**；文海燕机补扫 649 条 **0 中招**（取详情失败 0，CDP 超时加固生效）；丹妮机同窗 0 中招。零写入侧：51603（补丁后建）nrc=本书记码与主码一致。
- 适用范围：三客户机/执行机 L4 全平台（NB/常规同理，模板带 nrc 即可能中招）；⚠️ **扫前先看该机 L5 是否在跑**（`/api/l5/status`）——9225 被 L5 占用时 probe 的 Runtime.evaluate 挂起 `unsettled top-level await` exit 13（雨洁/文海燕 11-13 各踩一次；已根治=探针 CDP 20s 超时+单次重试，禁反复手工重试）；⚠️ 策略详情 `namingRule.projectName` 是对的，别按主码判「没问题」，必须看 nrc。
- 状态：已验证（根因/影响面/补丁生效/存量回修四证齐；回修工具+探针加固已分发三客户机 md5 全等）

## 2026-11-13 · 五客户机实时看板海燕离线 = 探活 URL 用死域名 desktop-qrjhkol（Tailscale 节点已改名 wenhaiyan）· 产出机文海燕机
- 判断特征：看板某机显示「离线」但该机 panel 实际 200 → 先看该机探活 URL 是域名还是 IP：`nslookup <域名>` NXDOMAIN 即本条（skill `customer-machines` 已于 11-13 记「探活一律用 IP，禁用 desktop-qrjhkol」，但看板/调度代码里的 URL 没跟着改）。
- 现象：Mac 五客户机看板（`runner/panel/cust-watch.mjs`，19230）文海燕离线，其余四机在线；直接 curl `http://100.89.107.119:19223/home.html` = 200，机器本身在线。
- 根因：`cust-watch.mjs` MACHINES 表 wyh 用 `http://desktop-qrjhkol:19223`——Tailscale 节点 11-13 改名 `wenhaiyan`，旧名 DNS NXDOMAIN → 7 个探针全 fetch 失败 → `online:false`。
- 处置：① `cust-watch.mjs` wyh 地址改 IP `100.89.107.119`（kill 旧进程由 guard 拉起新码，快照 5 机全 online=true）；② 同根因排查另两处活代码一并改 IP：`runner/l5-dispatch.mjs`（五机表 wyh url）、`runner/tmp/free-orch.mjs`（free 编排 wyh url）——后两者当前无常驻进程，下次运行即生效；③ `runner/panel/ctrl.html` 已是 IP 无需动；docs 里 desktop-qrjhkol 为历史设计文档不改。
- 验证：`node --check` 三文件绿；看板快照 xdn/xyj/wyh/c/scj1 五机 online=true；四端 md5 `cust-watch.mjs=cf36dc13…`、`l5-dispatch.mjs=fd9a934b…` 全等。
- 适用范围：任何跨机探活 URL（看板/调度/编排）出现 `desktop-qrjhkol` 域名一律改 IP 100.89.107.119（ssh 别名 wyh 不受影响，HostName 写死 IP）；机器C `desktop-30evfln`、`scj-1` 域名 11-13 实测仍可解析，暂不动。
- 状态：已验证（根因/修复/四端同步三证齐；⚠️ 推 l5-dispatch 到机器C 前未对差，C 旧版 md5 9a20f2e2 与 Mac 4e1c2a0f 不同已被覆盖、无备份不可恢复，判断为 C 滞后（m1/D 同文件=Mac 版）但拿不准，已呈报作者）

## 2026-11-13 文海燕机·边锋 NB 回传改「全回传」没生效（exit 4 回传模板未命中）
- 现象：文海燕机跑《他只是不想和我结婚》（NB 链，充值 1325）停 prep 段 `回传模板未命中: 要「roi」，候选=658:全回传 / 248:卡66 / 141:卡50 / 140:卡33`（exit 4，零写入）。
- 根因：作者改客户机回传时**只改对了 id（658=全回传）没改 name**——`account.json l1.platforms.边锋.A.nb.callback={"name":"roi","id":"658"}`，而 `sw-api.mjs` 回传命中是**纯按 templateName 字符串**（`items2.find(x=>x.templateName===WANT_CB_TPL)`），该号平台回传列表无 `roi` 名 → 永不命中。id 对了没用。
- 处置：ssh wyh 定点把 `"roi"`→`"全回传"`（先 `attrib -R`——该文件带 R 只读位，直写 EPERM；写完 `attrib +R` 还原；`account.json.bak-20261113-cbname` 备份在位）；回读 `nb cb=全回传/658`、std/充值未动。
- 验证：JSON 重解析 + 节点级回读通过；文件只读位已还原。
- 适用范围：**客户机（account.json 真源）改三参数，name 必须逐字=平台候选表实名（SW_LIST_TPL=1 可枚举），id 只是备案**；凡 `xx-api` 按名命中的模板（边锋回传/充值按名档）同此坑。panel 客户模式只读、写不进，只能改 account.json。
- 状态：已验证（改动仅海燕机本机 account.json，属各机自管档案不进四端同步；KEYWORDS.md 已录）

## 2026-11-13 机器C·jz1「生成参数」点了完全没反应（C·cid-2 改动引入的 TDZ ReferenceError）
- 现象：推完 C·常规 cid-2 改动后作者反馈 jz1「生成参数/建链接」**完全点不动**（按钮亮、点了界面零变化、无弹错）。
- 根因：本窗口新增的「C·常规未选账户池整批拦」块被插在 `const A = acc();` **之前**、块内却引用 `A` → 点击处理器一进块即抛 **TDZ ReferenceError**；处理器是 `async`，异常沉为 unhandled rejection → 界面无任何反应。**`node --check` 与内联 JS 抽查都查不出**（语法完全合法），只有真浏览器点击才暴露。
- 处置：块内 `A` 改为直调 `acc()`，块头留 ⚠️ 注释防复改；推三端 + 重启机器C panel（`jz1.html` md5 `c3df793a` 四端一致）。
- 验证：**执行机 headless Chrome + CDP 真浏览器点击流**（`runner/tmp/jz1-ui-check.mjs`，临时 profile 端口 9444，不碰项目端口/登录态）——`errs:[]` 零页面错误；不勾确认 `go` 禁用（**既有逻辑** `refresh(): disabled = running || !(确认框 && 有行)`，非本次引入）；勾确认后按钮亮；**不选池点生成 → 正确弹「未选账户池…」且零请求**；选 cid-2 再点 → 跑到底 `完成 · 成功 0/1 · 失败 1`，panel 日志 `exit=4 内容库无此书（0 命中）` = **零写入**（书名用必然不存在的串）。
- 适用范围：**给既有 async 事件处理器插前置拦截块时，块内一律函数直调（`acc()`），禁引用其后才 `const` 声明的局部变量**；面板页改完不能只跑语法闸——**必须真浏览器点一次**（本仓无单测覆盖点击流，探针/selftest 全绿 ≠ 点击可用）。
- 状态：已验证（三端同步完成、机器C panel 重启生效；plan T12 补做完成）

## 2026-11-13 机器C·jz1「常规·账户池」按钮要等点 NB 才出现（动态重渲不触发 change）
- 现象：C 机 jz1 打开后 cid-1/cid-2 池按钮不显示，**点一下 NB 才冒出来**（作者原话「为什么不点击NB按钮 cid按钮不会出现」）。
- 根因：池按钮显隐只写在 `refreshState()` 里；而账号单选是**动态重渲**——boot 先按 A/B 渲（`ACCS_KNOWN=false`、此时还没有 C 单选），异步 `accs` 到达后 `renderAccRadios()`（jz1 L1493/1494）重渲并把勾切到 C，**程序化重渲不派发 change 事件** → 文档级 change 委托（`input[name=acc|plat|chain]`，L2017）不执行 → `refreshState()` 不跑 → 状态行与池按钮显隐一直停在旧账号态；点 NB 恰好触发 change 才把它带出来。
- 处置：`renderAccRadios()` 末尾直接调 `refreshState()`（三处调用点全覆盖、幂等、无递归环）；推三端 + 重启机器C panel（`jz1.html` md5 `fb6333f9` 四端一致）。
- 验证：真浏览器（`runner/tmp/jz1-ui-check.mjs`，机器C headless Chrome）**全程不点任何按钮** → `stateBoot=默认九州 · 账号C · 常规链 · 池未选`、`cidWrapVisible_noClick=true`、`accRadioChecked=C`；既有流程（勾确认→不选拦截→选池跑到底、`errs:[]`）复测仍绿。
- 适用范围：**凡「显隐/文案依赖某值、而该值由程序异步改写」的 UI，同步钩子必须挂在改写点（渲染函数/状态回填处），不能只挂 change 事件监听**——事件委托只认用户交互，不认程序赋值。
- 状态：已验证（四端同步完成、机器C panel 重启生效）

## 2026-11-13 · L6 网页拖入后永停「定位…中…」进不去单元清单 = 面板进程崩溃期接口失联 + 前端失败路径不复位文案 · 产出机雷霆战机
- 现象：雷霆战机 L6 页拖入素材文件夹后 dz-sub 恒显 `已投 N 张 jpg · 定位「图文素材」中…`，单元清单永远出不来；`/api/l6/*` 全超时（curl `http=000` connect 都不通）。
- 判断特征：**「定位中」文案卡住 ≠ 服务端 locate 慢**——locate/scan 服务端实测 154~264ms；看到该假卡死先查两处：① 雷霆 `C:\chrome-auto-memory\panel.log` 尾部有无启动即崩 SyntaxError ② L6 页「需上传素材的文件夹」根目录是否为空（2026-11-12 删缺省路径后为空即直接 return，文案永不复位）。
- 根因（两层）：① **半截推送致面板崩溃 25 分钟**——`panel.mjs`（mtime 20:51:13）新增 `import { … l1DeployEffective }` 而同机 `l1-params.mjs` 21:20:51 才补齐该导出 → ESM 装载即 SyntaxError、watchdog 每 10min 重启连败 3 轮（21:01/21:11/21:21 DEAD），期间页面所有 fetch 失联；② **l6.html `handleDrop` 三条失败路径（根目录空/fetch 异常/0 命中）只弹 3s toast 不复位 dz-sub** → 任何失败都视觉上永远「定位中」。
- 处置（`runner/panel/l6.html`，改后 md5 `e5c65d4642c11f92b34140bb74b1bdf5`；作者令「不同步四端，只同步雷霆」→ 只推雷霆、不回流 Mac/不推 D/C，已入 `runner/tmp/m1-nosync.list`）：新增 `DZ_SUB_ORIG`（载入即存基准，禁惰性捕获）+ `dzFail()`（复位文案+错误常显红字于 `#locateHit`）+ `dzFailClear()`；三条失败路径全改走 `dzFail`；locate fetch 加 `AbortSignal.timeout(30000)`（TimeoutError 分型提示查 panel 进程/19223 端口）；成功/多命中路径同步改写 dz-sub 为「已定位/请点选」终态。
- 验证：抽 script 段 `node --check` 绿（机器1）；**真浏览器冒烟 `runner/tmp/l6-dropfix-check.mjs`（临时 profile 9446 零写入）机器1/雷霆双端 PASS 4/4**（基准捕获/失败复位+错误常显/清错隐藏/30s 超时闸在位，页面零 JS 错误）；雷霆 panel 实时 HTTP `/l6.html` md5=`e5c65d46…` 与机器1 一致；探针跨平台补 chrome.exe/Edge 路径探测+spawn ENOENT 报错（Windows 无 `google-chrome` 命令名实测 ENOENT）。
- 附：面板崩溃本身已自愈（l1-params.mjs 21:20:51 补齐 → watchdog 21:21:05 起死 → `/api/l6/status` 2ms、locate 264ms、scan 154ms、CPU 无增长）；**根治=成对文件必须成对推送**（panel.mjs 与其 import 的 l1-params.mjs 同批推），本条未改推送流程，靠本记录提醒。
- 适用范围：雷霆战机 L6 页（其它机 l6.html 同源同病，解冻后同改可根治）；⚠️ 判断特征=「定位中」卡住 + `panel.log` SyntaxError → 先修同步，别改跑手参数、别怪 locate 慢；⚠️ 面板死期的 fetch 失败与根目录空是**同款视觉**，按 `#locateHit` 是否显示红字错误区分新旧版本。

## 2026-11-14 · L6 输入层优化：去根目录输入框+时间字段，拖入即多根自动定位扫描 · 产出机机器1
- 现象/诉求（作者令）：L6 网页拖入素材文件夹后要手填根目录才能定位、「时间（目标日期）」与「根目录」两个 UI 没实际作用 → 去掉这两个 UI，拖入直接扫描入单元清单。
- 根因（旧设计为何要根目录）：浏览器 `webkitGetAsEntry` 拿不到绝对路径，旧 locate 只能在**用户填的单根**里递归找；时间字段在口径B（2026-11-09）后只是回落，目标日期实际唯一来源=目录树日期层。
- 处置：① `l6.html`：删 `srcInput`/`dateInput` 两个输入框，源目录改内部状态 `srcDir`（`setSrcDir()` 写入+`srcEcho` 回显+入草稿），拖入走新 `locateAndScan(name,jpgs,sample)`（sample=jpg 文件名抽样 8 个）→ 唯一命中自动 `scan()` 入表；`effDate()`/`run().dateDir` 唯一来源=目录树日期层；日期层占位改「— 选日期 —」（原「按时间字段」语义已死）；运行闸 `why` 改「缺源目录 → 拖入素材文件夹」。② `panel.mjs /api/l6/locate` 重写：不传 root → 多根自动搜（`runner/tmp/l6-lastsrc.txt` 上次成功源目录及其父层 → env `L6_LOCATE_ROOTS`（path.delimiter 分隔）→ `L6S.DESKTOP` → `L6_SRC_ROOT`）；**BFS 先浅后深 + sample 全中/张数吻合即停 + 1.5s 时间预算 + visited≤20000**；打分 sample+2/张数+1，强中优先、全不中同名兜底交点选；`l6Scan` 成功即回写 lastsrc。③ `l6Scan`/`l6Run` 补 `dir` 空值守卫（`L6_SRC_ROOT` 现为 undefined，`path.resolve(undefined)` 会抛）。
- ⚠️ 过程踩坑（本次实测，防复踩）：首版 locate 沿用 DFS 同步全遍历 → 在机器1 `/mnt/c`（WSL 9p，每 readdir≈5ms）全树 **22~45s 阻塞事件循环**、curl 12s 超时（雷霆机 Windows 原生同树仅 154ms 所以现场看不出）→ 改 BFS 先浅后深+命中即停+1.5s 预算后：真实目录命中 **41ms（visited=4）**、未命中 **1.5s 封顶**。判断特征=「locate 接口 curl 超时但 find 该目录很快」→ 先怀疑遍历策略（DFS 深潜）而非网络。
- 验证：`node --check` panel.mjs + 抽 l6.html script 段 + 探针全绿；真浏览器冒烟 `runner/tmp/l6-dropfix-check.mjs` **机器1/雷霆双端 PASS 7/7**（含 E2E：`locateAndScan` 真实目录 → 自动定位 → 扫描 → 单元表入行，机器1 10 单元/雷霆 13 单元，页面零 JS 错误）；API 实测 locate 命中 41ms/未命中 1.5s 封顶、scan 缺 dir 返 400 不抛；lastsrc 回写实证。
- 同步：按 m1-nosync（机器1冻结件）——`l6.html`/`panel.mjs`/`docs/L6` **回流 Mac + 推雷霆任务现场**（雷霆重启 JZPanel 后 md5 三端全等、冒烟 7/7），**未推电脑D/机器C**；探针在 `runner/tmp/`（禁同步目录）双端各一份。
- 适用范围：雷霆战机 L6 产线为主；其它机同源文件解冻后同改可根治；⚠️ `L6_LOCATE_ROOTS` 是素材不在桌面时的逃生口（0 命中报错文案已带此指引）；⚠️ 旧客户端仍可传 `root`（显式根=只搜它，兼容不破）。

## 2026-11-14 · jz1 新增 B·投放账户档（用户自主增档面板）＋ 发现 l1-params --selftest 在机器1 本就红 · 产出机机器1
- 现象/诉求（作者令）：「在L1网页增加用户自主增加投放账户面板 / 用户自行选择账户面板 / 参考 c 机 jz1 的 2 个账户 cid」。四问拍板：**两者都要**（自建档+池内单账户增删）、**先机器1 B 账号试验**、面板逐项手填、**必选无缺省**、L4 前50、E段只六平台、命名形如 `常规B2`、8 平台（含掌阅+凤凰）。
- 处置（真源=架构文档 `docs/网页端-jz1-L4-架构与技术栈.md` §11）：新增 `runner/acc-sets.mjs`+`acc-sets.json`（**单真源，l1-params.json 一字不动**）；`panel /api/accsets` 读写（写前重读+原子写）；jz1 池单选动态渲染+「档管理」面板（底稿=l1params B.std 同构克隆）；接线 `l1Chain`/`edan()`/`chanSfx()`/`fh-api`（凤凰单独接档+REMARK 尾标）/`cl-run4 STD_ROTATE` 泛化+策略名 nameTag；panel `runL1`/`l4Run` B·std `acc-set-required` 早拦。
- 验证：`runner/tmp/acc-sets-selftest.mjs` 60/60 绿；`node --check` 全绿；面板 API 冒烟（save/校验拒/删/终态归零）；`FH_LIST_TPL=1` 零写入吃档 exit 0（`参数真源=acc-sets.json(bid-99)`）；`runL1` 缺选拦早拒实证。
- ⚠️ **既有问题（非本次引入，呈报待令）**：`node runner/l1-params.mjs --selftest` 在**机器1 跑不到尾**——2026-11-13 C cid-2 自检块无条件断言七平台 `std2` 节点值，而 std2 按该设计 §2.1「只推机器C、其它机不推」未落机器1 → `std2Node` throw 崩在 `缺参数停问：C·cid-2 缺 七猫/C std2 节点`。判断特征=自检崩在 cid-2 块。**禁擅改 C 测试**；候选修法待令（该块遇 std2 缺失改断言「硬停」语义 / 按机跳过）。
- 适用范围：机器1 B 试验线；C cid/A/NB/V3 零变化；`fh-api.mjs` 为凤凰冻结件（fh-nosync-trial）未外推 D/C；L1 八平台 DRY 冒烟与 P0 探针待作者建首真档后补做。

## 2026-11-14 · L6 建组 12/12 exit 8『CDP评估超时』实为 kwTotal 翻页表达式 8s 必超（双槽争抢放大）· 产出机雷霆战机
- 现象：雷霆（`C:\chrome-auto-memory`，L6 端口 9251，面板 19223）批 `l6-20261113181623` 建组 12/12 单元全 `FAIL(8): CDP评估超时：通道挂死 vs 页面渲染慢… @ (async()=>{ try{ const ls=JSON.parse(localStorage.getItem("login_user")||"{}"); const h={"clien…`；时序=前一条 `18:20:20.603 步5.5 KW全库唯一性预检 log` → `18:20:28.617 FAIL` = 8.014s（恰 `ev` 默认 8000ms）。
- **判断特征（与 11-13 通道挂死型不同构，禁照搬换票/重建 tab）**：FAIL(8) 文案截断 `(async()=>{ try{ const ls=…const h={"clien` + 前一条步5.5 log 恰 ~8.0s → **kwTotal 型**（长异步业务表达式自身耗时超 8s，非通道问题；本案步0 体检绿、步1/1.5/预检 log 全过=通道活着）。旧文案二分「通道挂死 vs 页面渲染慢」漏了第三型，属分型误导。
- 根因：`runner/cl-group6.mjs` 步5.5 `kwTotal()` 页内 async 翻页 fetch（`Material/Manage/lists` page_size=100 翻页数行真值）套在 `ev()` 默认 8000ms 超时上；流水线双槽使上传与建组同抢 9251 同一 Chrome，页内接口被拖慢 → 每单元首个 kwTotal 必超 8s → 12/12 exit 8。
- 处置（改后 md5 `0f8ec4f17f5a16096f75ba8170f1ed5a`，机器1 538→551 行，`node --check` 绿）：**5 处 60000**（kwTotal/步9修复/步10补差/步12 rowsRaw/步13 verify 调用点 `ev(…, 60000)`）+ **4 处 40s 页内预算 -3 分型**（kwTotal/rowsRaw `code:-3`、步9/10 `err:"budget40s"` → `fail(3)` 标「页活接口慢；非通道挂死禁换票」）+ **fail(8) 体检证据化**（`__to` 时先 5s `1+1` 探针，消息打「步0体检绿→①长异步超时②渲染慢 / 红→通道挂死禁换票」）；`ev` 默认 `ms = 8000` 不动（通道挂死快速分型位）。
- 真跑验证状态：**留首跑**（本批 12 单元已编排标跳过，禁补跑；补跑等作者明令）；零写入探针 `l6-cdp-probe.mjs 9251 carousel-material` PASS（匹配 tab 1、1+1=2(5ms)、页内 fetch code=0）。
- 适用范围：雷霆 L6 产线为主，同源文件其它机解冻后同改可根治；⚠️ 判断特征三件套=「FAIL(8) 文案截断 `(async()=>{ try{ const ls=…`」「前一条 log 恰 ~8.0s」「步0 体检绿」→ 按 kwTotal 型处置，别跑 cl-keepalive 换票、别重建 tab。

## 2026-11-14 三台客户机分发七猫链路新码 → import 即炸（客户模式严格档缺 C 内部键）
- 现象：按作者令以机器1 现版为基线，把七猫链路依赖闭包 7 件（qm-run1/qm-link/account/acc-sets/l1-params/nc/account-params）差集补推 xdn/xyj/wyh 三机（21/21 md5 全等、语法闸全过）后，三机 `node runner/qm-run1.mjs` **加载期即抛** `缺参数停问：account.json 缺 EDAN_C_CID2（客户模式禁回落内置值）`——所有 import account.mjs 的跑手起不来。
- 根因：① 新版 account.mjs 顶层 `apOr('EDAN_C_CID2',…)`（11-13 C·cid-2）与 `apOr('DOUYIN_EXCLUDED_C_NB',…)`（11-11 C·NB）走客户模式严格档，而二者是**纯 C 账号功能键、客户机只跑 A 永不消费**，客户档案本就不该有 → 模块顶层求值=加载即炸；② 工具链不同步：`account-params --check` 的 AP_KEYS 未含 EDAN_C_CID2（查不出它）、`setup-params --fill` 不补这两键；③ 本窗口流程失误：**分发前只做 md5/超集/语法核验，没先单机跑客户模式冒烟就三机齐推**。
- 处置：① 补键（作者授权）：三机 account.json 补 `EDAN_C_CID2='抖超超小'`、`DOUYIN_EXCLUDED_C_NB=[6号数组]`（值=代码内置缺省），xdn 另补 `TPL_SUBJECT.1.A='徐丹妮'`（=HOLDER.A；xyj/wyh 本就有 1.A=本人名，同构推导非猜）；写前重读+先备份 `account.json.bak-20261114`+**临时清 ReadOnly 位写后还原**（三机该文件均带 R 位，直写 EPERM）。② 改码根治（作者授权）：account.mjs 两键去 apOr 改直接常量（值不变）+ account-params AP_KEYS 移除 DOUYIN_EXCLUDED_C_NB → Mac 改 → 推三客户机+机器1（**D/C 不推**：account.mjs 属 m1-nosync 冻结件，推之会夹带机器1 11-14 改动）→ account-params 非冻结件四端全等 `01c4b03c`。③ 三机 panel 安全重启（按 CommandLine 杀 panel.mjs PID→schtasks JZPanel→StartTime>mtime+l4/state OK）。
- 验证：三机 `account-params --check`/`setup-params --check` 全 ✅ 齐套、qm-run1 无 env usage 冒烟过、panel 新进程 import 新码跑通；四端 `node --check` 绿；sync-manifest 过滤 m1-nosync 冻结件后本窗口改动不一致 0。`ACCT_STRICT=0` 逃生档实测可用（官方「禁止长期」档，本次未使用）。
- 适用范围：**客户机分发改到 account.mjs/account-params.mjs，必须先单机跑客户模式冒烟（`account-params --check` + 无参 usage）再三机齐推**；客户档案缺键排查=`account-params --check` 与 `setup-params --check` 双跑（AP_KEYS 与运行时 apOr 键集不同步，两工具盲区互补）；改客户机 account.json 先清 R 位、写后还原；客户机无 git 无备份、dist 包只含部分旧版 → **分发前冒烟是唯一防线**。
- 状态：已验证（三机恢复、四端核对过、panel 重启生效；冻结件对客户机的分发经作者明令）

## 2026-11-14 · SCQL 清理跑到一半 9286 被整点 ChromeGC 杀死 → s7-autoclean 挂死无终态 · 产出机文海燕机
- 现象：海燕机 scql 建议素材清理真删档（`s7-autoclean` PID 44228，01:56 起）跑到 `resolve` 后永挂——台账只有 `resolve` 一行、无 `acc-done`，CPU 数值数十分钟一字不变、零 TCP 连接；9286 巨量口 down、panel 无任何 `op=down`/`[l4] 空闲` 关口日志。
- 判断特征：**跑手挂死 + 端口 down + panel 无关闭日志 = 先查计划任务侧杀手，别在 panel 里找**。三步定位法：① `portop` 日志只有拉起无关闭 → 排除手动/空闲关；② 端口 profile 目录**递归 mtime 最后写入时刻** = Chrome 实际死亡时刻（`.t1-ocean-profile` 停在 01:59:17）；③ `chrome-gc.log` 按「每轮 5 行、末行 mtime=最近整点」倒推轮次 → 死亡时刻恰落 `02:00` 那轮（killed=37，比 01:52 轮 26 多出一个有头实例的进程数）。
- 根因（两层）：① **9286 不在 chrome-gc 豁免名单**（豁免=machine.json residentPorts + 硬编码七猫口/9231/9225/9226，没有 9286）→ 整点巡检当孤儿 Chrome 清掉；② **防误杀闸 `runnerRe` 不认识 s7-autoclean 与 tt5-orch**（名单只有 dz-run1…cl-upload/cl-group）→ 清理跑手正在跑也照杀。9286 死 → CDP 断 → 跑手无超时兜底挂死。
- 处置（作者令根治，`runner/chrome-gc.mjs` 改后 md5 `892af264be998b21fcdbcf553082fa3e`）：① `runnerRe` 补 `s7-autoclean|tt5-orch`（L5 编排父进程，子进程不在名单时父进程也须挡整轮）；② `sparePorts` 补 `9286`（非常驻按需口，豁免只管「开着时别被巡检顺手杀」，不改按需拉起语义；`CHROME_GC_FORCE=1` 照旧覆盖）。
- 验证：四端 `node --check` 绿 + sync-manifest `chrome-gc.mjs` 四端 md5 全等；三客户机 xdn/xyj/wyh 分发后 certutil md5 全等 `892af264`；正则 6/6 逻辑测过；海燕机实跑双验——**有假进程（cmdline 含 s7-autoclean）→ 打印「检测到跑手进程在跑 → 本巡检整体跳过」exit 0**、无跑手 → 正常全清（该行为本就是设计语义）；GC 后健康核查常驻口全 up、L5 `running:0 failed:0` 未被打断、panel 无 error。
- 附：① 挂死的 s7 进程已随 04:11 panel 重启消失（未人工杀）；9286 至今 down=按需口常态，下次 scql 由页面现拉。② `scql.html` 缺省口=9288（L2 第二巨量口），9287/9288 属 L2 体系未入豁免——若日后在 9288 上跑 scql 会撞同款闸，届时按令再补。
- 适用范围：三客户机+四执行机的 chrome-gc 巡检；⚠️ 判断特征=「跑手台账停在前段 + 端口 down + panel 零关闭日志」→ 直查 `chrome-gc.log` 轮次与 profile mtime，别在 panel/跑手里空找；⚠️ 新增跑手跑在**非常驻端口**上时，必须同时补 `runnerRe`（防整轮杀）与 `sparePorts`（防下轮杀），缺一仍会出事。

## 2026-11-14 · B·投放账户档 v2 八条改版（探针下拉选参/两链档/档名=链-面板/clTpl/libId/池无下限/保存双探针）· 产出机机器1
- 作者八条改版裁决（当日晚）：①回传充值=平台探针候选下拉+单平台刷新 ②建档分 NB/常规、档名=「链-面板」、**策略名前缀=档名**（常规-抖小点众书）③E段=面板名 ④ebpid 澄清=**LIB_ID 商品库入库必填** ⑤充值模板单值、九州回传充值合一 ⑥池无下限（有几个上几个）⑦档绑创量策略模板（作者人工建，命名 `常规点众抖小`）⑧保存前双探针。NB 池语义追加裁决=**沿轮换一策略一账户**（B·NB 自建档改走智擎 cl-run4；旧版 cl-std-nb 仅剩无档路）。
- 处置（真源=架构文档 §11 v2）：`acc-sets.mjs/json` schema v2（chain 双档/name 校验/libId/clTpl/单值 recharge/pool≥1/bSetOf 链参）；panel `op=probe` 单平台探针（params-probe 补掌阅/凤凰适配器+`ALIAS 凤凰网→凤凰`；点众双口）+ 保存「域校验→双探针→落盘」（新 `runner/acc-set-probe.mjs`：巨量账户存在性+创量模板已建，零写入）；jz1 双链单选组+档管理表单 v2（探针下拉/8 创量模板输入/档名自动/NB 切换）；l4Run CL_STRATEGY=档 clTpl、CL_LIB_ID=档 libId、B·nb 带档转 cl-run4；cl-run4 std 整池注入（去 50 上限）+ nb ROT_B 档池 claim（cl-acc-rotate resolvePaths 加 B 分键；修 import 期 env=bid-2 撞 normSet 隐患）；nc clStrategyName 修 nobid 强制前缀（显式档名优先，旧路零变化）。
- 验证：`acc-sets-selftest` **v2 90/90 绿**；真浏览器 `jz1-accmgr-smoke` **22/22 PASS**（NB 切换/凤凰探针点击✓/零 JS 异常）；拒存冒烟 `probe-missing-accounts` 零落盘；tpls 探针 17 扫 1 缺；runL1/l4Run 早拦 6/6。
- 踩坑三连（已根治进码）：①探针抢在 9265 导航完成前跑→chrome 页 localStorage SecurityError（补 Page.navigate 落定）②业务响应 `{code,data:{list}}` 未解包→`rs not iterable`（补 unwrap）③探针成功 renderPlatEditors 重建 DOM→✓ 文案写进游离节点（afProbe 写文案前重查）；另 `l6-ensure9251.ensurePort` 只管 9225/9226/9251，9265 须走通用 ensure-port（port-40→START[9225] 克隆路）。
- ⚠️ 探针呈报（待作者）：九州 SSO 401（config-jz undid/open_id 过期，扫码+`tmp/jz-cfg-refresh.mjs`）、边锋 9233 停 code-login（免登真死口径，人工登录）；两者均为登录态问题非代码问题。
- 附：本窗口曾 `write` 误把 `docs/网页端-jz1-L4-架构与技术栈.md` 整文件覆盖成只剩 §11——立即从 Mac 真源 scp 回取（md5 b73e6370 全等、214 行 11 节）再定点替换 §11 恢复；教训=**多节长文禁 write 整写，必须定点 edit**（红线9 的变体）。

## 2026-11-14 · 档 v3 三条优化令（单选标签=档名 / 九州401 定根 / 小程序先行门控）· 产出机机器1
- 作者令三条：①链默认=常规/NB、点开为自建档、档名=「链-面板」去掉「池<id>·」前缀 ②九州探针 401 ③各平台先选小程序（探针供选择、优先级大于回传充值，先选完才能刷新回传/充值）。
- 处置：①链标签 `NB · 抖超超小`→`NB`；档单选标签=档名（内置=`常规-原配置`，作者裁决留）；②九州=SSO undid/open_id 过期定根，9250（常驻有头）已拉起等作者扫码→`tmp/jz-cfg-refresh.mjs`→复验（无自动路，禁猜）；③小程序先行全链——数据 `plats[p].miniapp`（可选叶值）、`l1Miniapp` 档分支单点驱动、**链参修正**（miniappOf/sw 补链参，防 nbid env 链不匹配 throw）、表单小程序行+刷新+门控（客户端 disabled + 服务端 `miniapp-required` 硬闸）、换小程序清旧回传充值候选、`probe kind=miniapp|tpl`（tpl 带 miniapp 分域 FQ_APP_NAME/ZH_APP/GAIA_APP/QM_APP）。
- 新探针面：番茄 fq LIST_TPL 补吐 `应用清单`（登录检查已拉 available_packages 零额外请求）、掌阅 gaia 补吐 `应用`（reseller_app/list 已拉）+ 新 `GAIA_APP` 覆盖位、**七猫 `qm-env QM_LIST_APP=1` 新零写入档**（干净态→选平台→开小程序下拉→虚拟滚动滚到底收全→stdout JSON→退出不选不写，滤「全部」占位）、凤凰=配置单值、边锋/知乎=既有表、点众/九州=L1 不绑置灰固定。实测：凤凰1/七猫6/番茄全量/掌阅全量/知乎全量 ✓；四平台硬闸 ✓；点众不适用 ✓。
- 验证：selftest **v3 100/100 绿**；真浏览器冒烟 **v3 SMOKE-PASS 33 项**（NB 标签/常规-原配置/6下拉+6按钮+2固定/门控off-on/NB切换/凤凰双探针✓/零JS异常）。注册表见作者首真档 nbid-1（NB-抖小·真libId·池1·clTpl8/8）——**保存双探针正路已实证通过**（账户1/1+模板8/8）；该档建于 v3 前无 miniapp 字段→运行期回落配置（编辑保存时底稿自动补出）。
- 踩坑：冒烟期望写死 `nbid-1` 被真档打脸（afNextId 给 nbid-2 是对的→期望改正则 `/^nbid-\d+$/`）；门控恢复用 set value 不可靠（清空后候选下拉只剩占位项）→ 直改草稿 renderPlatEditors 恢复（测的是门控本身）。

## 2026-11-14 · 档 v4 两新令（九州探针选小程序 / 点众账号绑定）+ 并行窗口覆盖零损恢复 · 产出机机器1
- 作者令两条：①九州取消固定小程序改探针选择 ②点众账号和小程序捆绑、用户输入账号来绑定小程序。
- 落地：①`jz-api JZ_LIST_APP=1` 纯 API 书城清单（契约自 login.html 内联 JS 实读：`POST /v1/agent.platform/list` AuthSSO+{open_id,undid}→`data.apps[].users[].name` 剥前缀）；**票据边界实测**=微信回跳票 ~1-2h 过期带新鲜 time 也救不回 → 成功写缓存/失效回落缓存/无缓存 exit3 停问扫码（成功路待作者扫码首验）；jz1 九州改标准下拉+刷新，门控重构 `AF_MP_GATED=[番茄,知乎,掌阅,七猫]`（原 AF_MP_FIXED 退役）。②`dz-run1 DZ_LIST_ACCT=1` 页内 GET `auth/authswitch/index` 绑定账号列表→`{账号,昵称,小程序=昵称首段}`（**禁吐 password/salt/token**；9290/9291 同源单口探）；jz1 点众=账号input+绑定按钮带出（无自由下拉）；acc-sets **account/miniapp 同生共死**校验；afBasePlats 点众不带配置 miniapp；panel probe 加 `kind:'acct'`。竞态护栏：两新档 stdout flush-exit 后补顶层 `await new Promise(()=>{})`（实测无护栏日志漏跑到 [stage] login）。
- 验证：selftest **v4 105/105 绿**（+5 成对校验）；冒烟 **SMOKE-PASS**（mpSelects7/jzHasMpSel/dzAcctRow/dzNoMpSel/**点众绑定 e2e yfcmcd1355→翰墨书城**/门控 off-on/零异常）；API 实测点众 acct 6 账号 ✓、七猫回归 ✓、九州停问路 ✓。
- **⚠️ 覆盖事故与恢复（本日第 5 次实锤，方法可复用）**：13:28/14:13 并行窗口持旧底稿整存 panel.mjs/jz1.html → 档管理后端 v1~v3 从两端磁盘同时消失（仅 12:35 面板进程内存活着）。**恢复**：opencode.db `session_message.data` 按 session_id 提本会话 64 处 edit（panel28+jz136）→ 覆盖版基线顺序回放 → 64/64 APPLIED 0 冲突 → 回放版=他们新版（scql ensureExclusive+进度配对链限定+重跑 cellKey）∪ 我的档管理=完美并集 → check+冒烟后落盘。教训：**会话 DB=edit 级备份真源**；覆盖后先 diff 再救（保留对方新修=并集禁单向覆盖）；恢复期间别重启面板（内存旧好码是唯一活参考）。
- 另：本窗口探查九州时导航 9250 丢回跳参 → 页面停登录页（二维码 iframe 在、可扫）；九州 L1/模板探针全走 config SSO **不受影响**，下次扫码即恢复且新票会让 JZ_LIST_APP 出候选写缓存。

## 2026-11-14 · L4 显式选路+档驱动（v5）与第6次覆盖的「反演合并」恢复法 · 产出机机器1
- 作者令六条：L4 必带档（档带链+各平台模板名）／只需智擎·旧版两路且 L4 建策略时选路（不再隐式分派）／L4 池删干净只认 L1 行载荷／l4 页 B 手动行停用／**旧建链建策略路径保留（等废除令）**／小程序·商品库从档取+档表单「入库」开关（否=libId 留空→L4 不注→回落现值）。同步令：**四端全冻结**（不回流不同步，恢复只用本机 DB）。
- **恢复法二（第6次覆盖，撞别窗 C 池清理区）**：顺序回放 74 处 edit → 45 撞（全是对方删除区+级联）→ 改「**我终稿+对方 delta**」构造：① 我终稿=14:5x 回放副本+后补10 edit；② 对方 delta=把我的64 edit **反演回放**（new→old 逆序）求出对方 13:28 基线 → diff 现文件＝对方纯改动；③ 15 处手合**两边都留**（对方 C 清理保留、我的 B 门/accSet 链保留——**accSet 形参/提取是 B 池链载体，对方按 C 删但 B 还要用**，只删 C 的使用点）。**反演回放 fail=0 是关键信号**（说明我的 edit 与副本严格互逆）。
- 三个新教训：① **`accSet` 必须在 POST 顶层**（panel 读 `body.accSet`；我测试载荷塞进 `row` 被门拦——门是对的，l4.html 真实前端发的就是顶层）；② **新增页面级单选必须补进文档级 change 监听选择器**（`input[name=route]` 漏了→切路状态行不刷新，`L4-ROUTE-PASS` 抓到）；③ L4 预演的真书取 **combo 商品表**（`assets/manju-lib-b.tsv`，选了 `晚婚童话`）——alloc 按书取格，凭空编书名会 combo-exit。
- 四组合 dry 预演（42s）：**(a) 常规·智擎·bid-1 ✅ / (c) NB·智擎·nbid-1 ✅（档 clTpl+档名前缀+档池轮换全生效）/ (d2) NB·旧版·无档 ✅（旧路径 NB-点众 完整保留）**；(b)(d) ⛔=预期「模板未命中·旧版库13条」——**旧版库只有 NB 模板，待作者建旧版常规模板、档模板同名双库各一条**。另实证：legacy 跑手 `小程序=翰墨书城`=panel 注 `CL_MINIAPP` 从档直通 ✓；补上 L4 一直缺的 `L1_ACC_SET/L1_CHAIN` 注入（此前档小程序/E段在 L4 从未生效）。

## 2026-11-15 · 凤凰 B档充值/回传「识别不出」根治 + NB 池用法两选项（轮换/复用，随档）· 产出机机器1
- **现象①（凤凰 L1 exit 4）**：`fh-api` 报「凤凰 B档 nbid-1 plats.凤凰网 模版缺（需充值+回传 名/id）」——档里明明有值（充值 `润-抖小 11287`／回传 `cdy全回传 7950`）。**根因=形状不匹配**：`nodeOf` 只读标号键式 `recharge['1']`（l1-params.json 形状），而 acc-sets v2 档 plats 是**单值平铺** `recharge:{name,id}`（作者八条改版令⑤「充值模板只需一个」）→ 平铺档 `recharge['1']`=undefined → `short_template_id=''` → 误报「模版缺」。**修**=`nodeOf` 双形状兼容（有标号键取标1=l1-params 旧路逐字节零变化；无键取自身=档平铺路）；作者裁定**就用档里现值**（11287/7950，数据不动）。零写入验证 `L1_ACC_SET=nbid-1 L1_CHAIN=nb FH_LIST_TPL=1 node runner/fh-api.mjs` → **exit 0**「[fh] B档生效：nbid-1(NB-抖小) 链=nb 充值=11287/润-抖小 回传=7950/cdy全回传 尾标=-n1」（改前同命令 exit 4 复现实锤）。
- **现象②（L4 exit 1 ×4）**：B·NB nbid-1 池只有 1 账户（夏煜锰-漫剧TVA-20），第 1 本点众领走后，后 4 本（九州/知乎/七猫/番茄，11:50）全报「账户轮换池用尽」exit 1。**作者裁决（两轮问答定稿）：不删轮换，NB 链两选项随档选**——`rotate`=轮换（一策略一账户·台账发放·用尽停问，现行为）／`reuse`=复用（**池内表序循环、用完绕回 #1、单账户可建多策略、永不池尽**）。**落地五处**：① `acc-sets.mjs` 档新字段 `nbMode`（validateBSet 只认 `rotate|reuse`、**仅 NB 档可设**、缺/空=rotate 老档零变化）；② `cl-acc-rotate.mjs` 新增 `claimCycle/previewCycle`（`ld.next` 游标取模循环、台账照记带 `cycle` 标记、**不查 used 集**；锁内读-改-写同 claim）；③ `cl-run4.mjs` `NB_REUSE = nbMode==='reuse'` 分支（预演/发放两路都切 Cycle；非法 nbMode 入口 throw 禁猜；C/A/客户机无档恒 rotate 零变化）；④ `jz1.html` 档管理表单新增「**池用法**」单选（仅 NB 档显示：轮换/复用）+ 收集/装载 + 提示行/档悬停/前缀预览三处文案随档；⑤ **`acc-sets.json` nbid-1 已落 `nbMode:"reuse"`**（直接兑现「单账户建多策略」，表单一键可切回轮换）。
- **验证**：`node --check` 4 文件全绿；`acc-sets-selftest` **v4 125/125 绿**（新增：nbMode 校验 6 + 落盘回读环、claimCycle 表序循环 #1/#2/#1+台账 cycle 标、rotate 老路池尽仍返 null 回归、fh 双形状子进程零写入 2）；panel `GET /api/accsets` 回读 `nbid-1 nbMode=reuse` ✓（静态页按请求读盘，jz1 改动免重启即生效）；jz1 内联脚本语法 2/2 ✓。**待首真批验证**：L4 reuse 首跑（panel 直发）。⚠️ panel 进程内 acc-sets.mjs 仍是旧副本 → **保存侧 nbMode 新校验待 panel 下次重启才生效**（运行期 cl-run4 已硬校验兜底，窗体只出合法值，不阻塞）。
- **同步**：全部改动件均已在 `m1-nosync.list`/`fh-nosync.list` 登记（本批不重复列）；**回流 Mac 暂挂**——Mac（macbook-air / 100.114.152.8）tailscale offline、ssh 超时不可达；且 2026-11-14 v5 令「**四端全冻结（不回流不同步）**」与 m1-nosync「回流 Mac 照旧」冲突，**待作者一句话**（回流 or 继续冻结）。
- **失败批处置**：4 本 L4 exit1 + 凤凰 L1 exit4 **均未补跑**（铁规1 禁重跑），等作者明令；nbid-1 已 reuse 后重跑不再撞池尽。

## 2026-11-15 · L1 档账号密码（P2 掉登自动重登）＋ 用户档同步进一阶段矩阵 · 产出机机器1
- **作者七裁定（方案定稿）**：①密码和账号存一起（档 `plats[p].account+password` 同节点=**凭据红线豁免令**；禁打印/禁入日志/禁写 md 照旧）②要 P2 掉登自动重登 ③矩阵总览**不编辑** ④密码允许经 GET 明文回（panel 无鉴权+`PANEL_BIND=0.0.0.0` 暴露面按裁定接受，仅 Tailscale 网内）⑤只做用户档（bid-1=上方 A/B 行同义词不出现）⑥点众档值**覆盖** `config-dz*` 登录凭据 ⑦diff/显示**不打码**明文确认。
- **P1 落地**：`acc-sets.mjs` 新 `credErr`（account/password 可选叶值；**password 非空必须随 account**〔混搭 config 账密=必败登录〕、禁控制字符、长度沿 80；接进 `chainNodeErr` + 点众分支）+ 导出 **`bSetLoginCred(plat)`**（env `L1_ACC_SET` 命中注册档且两值齐 → `{account,password}`；缺任一/无档/bid-1 → `null` 回落 config 零变化）；`jz1` 档管理 8 平台块加「账号/密码」行（**点众复用现有 `data-acct` 账号框只补密码**，`data-cred` 收集、密码原样不 trim）；`l1params.html` 新增「**用户档（acc-sets.json · 只读总览）**」区（`GET /api/accsets`，逐档逐平台 小程序/账号/密码/回传/充值 + 档头标 链/池用法/尾标/池数/入库/模板数；recharge 标号键式与档平铺双兼容；旧 panel 无接口=整块隐藏零破坏）。
- **P2 接线（两值齐才接管；无档凭据=零行为变化）**：点众 `dz-run1 ensureLogin`、七猫 `qm-env ensureLogin`（两值齐覆盖 config 账密）；掌阅 `gaia-run1`、知乎 `zh-api` → `loginHeal({user,pass})` **覆盖位**（login-heal 本体零改动）；番茄 `fq-create1` 新增 `fqHealLogin()`——守卫弹回 `/login` → 档凭据**真鼠标+Input.insertText 可信输入**重登一次（React setter 会被洗，沿 `tmp/fq-login-fill.mjs` 2026-10-16 实测通道）+ 协议勾选 + 按钮态复核 + 15s 等守卫离开，任一步败 → **回原 exit 3 人工路**；**不接三家**=边锋（IP 维度免登+既有「跑手禁自动填登」令）/九州（微信扫码，密码无用）/凤凰（登录带验证码+既有「禁自动填登」令）。番茄登录表单形状**免重复探**（`tmp/fq-login-fill.mjs` 已实证：邮箱框+type=password+协议）。
- **验证**：`node --check` 8 文件全绿；`acc-sets-selftest` **v4 134/134 绿**（+凭据 9 例：放行 2/拒 4/`bSetLoginCred` 3；⚠️ 首版 4 例打错函数红过——**凭据规则在 `validatePlats` 不在 `validateBSet`**〔panel 保存=两函数串联〕，教训随条记录）；两页内联脚本语法 2/2+1/1 ✓；panel 实 served 含新区块 ✓；真实档 `nbid-1` 无 password → `bSetLoginCred=null` 实证**当前零行为**。**掉登真场景实测待你填档密码后首跑**（P2 现为纯接线）。另：`node --check` **抓不到 import 被挤掉**（gaia 加 import 时误删 `l1ShouldReuse`、靠 grep 回验当天补回，ReferenceError 只在 765 行跑批时爆）——改 import 块必须 grep 回验引用。
- **同步**：机器1冻结件——`l1params.html`/`zh-api.mjs`/`fq-create1.mjs` **新入** `m1-nosync.list`（其余改动件已登记不重复列）；回流口径沿上轮待裁（Mac 离线 + v5「四端全冻结」与 m1-nosync 冲突）。panel 进程内 acc-sets.mjs 仍旧副本 → **保存侧凭据/nbMode 新校验待 panel 下次重启生效**（窗体只出合法值+运行期 cl-run4 硬校验兜底，不阻塞）。

## 2026-11-16 · 凭据草稿跨档复用 ＋ 九州去账号密码 ＋ 「测试登录」拉有头真登（作者三令）· 产出机机器1
- **作者三令**：①用户创建档保存后存各平台账号密码**草稿**，下次新建档免重输、也可更换 ②**九州平台不用账号密码** ③测试用户输入各平台账号后**是否真的登录，拉有头**。
- **① 草稿落地**：`acc-sets.mjs` 顶层新增 `credDraft {平台:{account,password}}`——`accSetsSave` 保存档时自动并入（该平台至少一值非空才更新、**双空不抹旧稿**；同文件 0600 原子写）+ 导出 `credDraftRead()`；panel `GET /api/accsets` 与 save 回包均带 `credDraft`；jz1 **新建档**时按平台回填空槽（编辑档=档值优先不动）。裁定①的「密码和账号存一起」凭据豁免继续适用。
- **② 九州**：jz1 档表单**移除**九州账号密码行 + `validatePlats` **拒收** `plats.九州.account/password`（历史值禁带入）+ 矩阵总览该格恒 `—`。
- **③ 测试登录（拉有头）**：新跑手 **`runner/cred-login-test.mjs`**——**scratch 有头 Chrome（全新 profile=必然未登录）真登一次，测完杀口删档，不碰任何真口/真 profile/真会话**；三档 `--dry`（只开窗验表单）/ `--from-config`（账密自 config，自测排障用，值禁打印）/ form（`LOGIN_TEST_USER/PASS`）；panel 新 `op=testlogin`（300s 超时、stdout 末条 JSON 回执、值只进子进程 env 不落日志）→ jz1 每平台行「测试登录」按钮（**可测五家**=点众/七猫/掌阅/知乎/番茄；九州=令②不渲染、边锋=IP免登无密码表单、凤凰=验证码+禁自动填登令 → 行内注明不测）。
- **番茄登录入口四轮探实证（`runner/tmp/fq-login-where{1..4}.mjs`，零写入）**：`/`→`/page/home`；`/sale/login`→被弹 `/page/home?show=true`；`/login`=**空路由**；真入口=home 点「**登录 / 注册**」开弹窗（`请输入邮箱`+`密码`，**登录按钮空表单 disabled**、填后才可点）。→ **连带根治两处**：① `fq-create1` 旧「弹回 /login」守卫**站点改版后永不触发**（死代码）→ 改挂**权威信号 4001**（`fqHealed` 防二次接管，成功回环重取清单、失败原 exit 3 零变化）；② 昨日 `fqHealLogin` 两假设全错（直接找框+等离开/login）→ **按弹窗流重写**（确保 home→点入口开窗→真鼠标 insertText→勾协议→等按钮可点→**判活=密码框消失**〔URL 恒 /page/home 不能用 /login 判〕→失败抓弹窗错误文案）。
- **`dz-run1 DZ_LIST_ACCT` 导航补丁**（重启后冒烟 HTTP 0 实锤）：该档原先**不导航**直接页内 fetch——口上只剩 `about:blank`（重启恢复态）时相对 fetch 落 null origin 必失败 → **误报「登录态失效」**；补先落 `admin.wqxsw.com` origin 再取（只读导航零写入；真掉登仍 401 → 原 exit 3 不掩盖）。
- **真测战果（scratch 有头实跑）**：**点众 ✓ 6.6s**（native-setter 填登）／**七猫 ✓ 6.6s**（同通道）／**掌阅 ✓ 6.2s**（login-heal logged-in）；**知乎=滑块挡路→人工协助窗**（login-heal 设计「留现场需人工过验证」→ 窗保留 `LT_ASSIST_SEC`（缺省180s）轮询现场 tab adapter probe，人工过完滑块自动判成功；⚠️ 检测正则须**双语**——login-heal detail 是英文 `slider/captcha`，中文「滑块」匹配不上首跑漏触发）；**番茄 --dry ✓**（弹窗开、框齐；真测待你表单里填账密——番茄无 config 账密）。
- **panel 01:38 重启激活**（顺带销掉上轮「保存侧新校验待重启」挂账）：`credDraft` GET/save 回包 ✓；testlogin 负例（九州 n-a / 缺凭据）✓；**`fromConfig:true` 掌阅走 panel 全链真登 ✓**（panel→spawn→scratch 有头→login-heal→JSON 回执）。
- **验证**：`acc-sets-selftest` **v4 140/140 绿**（+草稿 3/九州 3）；真浏览器冒烟 **SMOKE-PASS**（新增 `credPw7=7`〔九州行已撤〕/`credAcc6=6`/`credNoJz`/`credTestBtns5=5`/`credCollect`/**`draftPrefill`**〔注入假稿→新建档→读回预填〕六项全绿、faults=0）；`node --check` 全绿。
- **两条新教训**：① **`pgrep -f` 模式串自匹配把自己的 shell 杀了**（`kill -9 $(pgrep -f "node runner/panel...")` 连坐自己 →「Killed by SIGKILL」面板起一半断）——括号法 `[n]ode` 是 AGENTS 既有条款，本会话又踩一次；杀服务先 `pgrep -af "[n]ode ..."` 确认目标再 kill。② 子进程 detail 文案语言不统一（login-heal 英文 `slider/captcha`）→ **失败分类正则必须中英双语**。
- **同步**：`runner/cred-login-test.mjs` **新入** `m1-nosync.list`；其余改动件（acc-sets/panel/jz1/fq-create1/dz-run1/两 docs）均已登记不重复列；探针 `fq-login-where{1..4}.mjs` 在禁同步目录。回流口径仍挂（Mac 离线 + v5 全冻结 vs m1-nosync）。

## 2026-11-16 · 保存档前巨量/创量凭据位落地 ＋ 验证首跑撞 9265 页面目标 CDP 求值挂死 · 产出机机器1
- 实现（作者令「在保存档前输入巨量和创量账户密码，保存建链后可延用到L4建策略」，裁决=表单加两组凭据位并接入保存流程）：档 `sysCred{ocean,cl}` + `validateSysCred` + 草稿键 `巨量/创量`；jz1「保存前登录」4 输入位；保存顺序 ①域校验→**①.5 登录段**（创量 `cl-keepalive` 9265 / 巨量 `ocean-login` 9287，`OCEAN_USER/PASS` 与 mobgi `MOBGI_USER/PASS` 两值齐才覆盖填登）→②双探针→③落盘；L4 延用=panel `l4Run` 注 `MOBGI_USER/PASS`（池 loginInstance/clRelogin 继承）。自检 **150/150**、`node --check` 全绿、jz1 冒烟 **SMOKE-PASS**（sysCred 四新项绿）。
- 现象：验证① `runner/tmp/mobgi-fill-smoke.mjs`（FORCE 重登 9265）**exit=1**，子进程 mobgi-login `exit=null`（被脚本 240s 超时杀，stdout 停在「步骤2 结果 URL」）；随后 `cl-keepalive --check` **60s 零输出**；有界探活：页内 fetch 探针 8s/45s 不回、**`1+1` 纯同步求值 10s×3 全超时**；tab 已落 `smart-assistant/batch`、登录步骤1/2 打印成功（填值 em:21/pw:8）。
- 根因：**9265 页面目标渲染进程 CDP `Runtime.evaluate` 挂死**（浏览器进程 `/json` 正常）——非探针方法问题（**对照 9226 同法 52ms 返 `2`** 实证）、非凭据/非本次改码问题（登录已成功）；与七猫「renderer 卡死 `Runtime.evaluate` 90s 超时」同型（`--max-old-space-size=128` 重 SPA GC 雪崩嫌疑）。
- 处置（**待作者明令，本会话按铁规 1 未执行禁换路救**）：杀 9265 Chrome 实例（`pgrep -af "remote-debugging-port=9265"` 定位）→ `ensure-port 9265` 重拉 → `cl-keepalive` 换票复核 `code=0` → 复测 `tmp/mobgi-fill-smoke.mjs`、`tmp/acc-set-prelogin-smoke.mjs`。
- 验证：9226 对照 52ms ✓（方法有效）；9265 三连超时 ✗（挂死确诊）。
- 适用范围：机器1 9265（B 创量口）；判断特征=「`/json` 正常但任何 `Runtime.evaluate`（连 `1+1`）超时」→ 实例级卡死，拿另一口同法对照即可确诊。⚠️ 不适用：`/json` 本身不回（浏览器进程问题，另论）。
- 改码摘要（2026-11-16 RCA 第1轮根治）：`runner/cl-keepalive.mjs` 四点有界超时——①`/json` fetch 加 `AbortSignal.timeout(5000)`；②WS open 补 10s 超时+听 `onclose`（未 open 即 close → `ws-closed-before-open`），失败打印「WS 连接失败（目标已毁/renderer 死）」+logx+exit 3；③阶段1与换票后复核各包 45s 总看门狗（到点打印「总时限到：Runtime.evaluate 无响应（renderer 死或页内卡住）→ 不换票…恢复走 ensure-port」+结局行+exit 3，阶段1 探活完成即清、不误杀 240s 换票段）；④探活回 `{}`（code/err 双缺）判 renderer 死 → 快报 exit 3 不进换票；健康路径（新鲜出口、换票 spawnSync）逐字未动，`node --check` 绿，9226 回归 --check exit 0 证明未伤健康路径。
- 状态：已恢复+复测通过（hardRestartPort 重拉→B3 首探即 code=0 未触发换票→探针 ms=3 val=2→fill-smoke exit0）；**prelogin-smoke 的 9287 残留卡点 2026-11-16 RCA 第2轮已根治**——分支⑤「库在其它页」：`ocean-login.mjs` lib-scan 单页扫不中且分页>1 时追加只读翻页扫描（零写入探针 `tmp/ocean9287-probe.mjs` 实测：dpa 列表 179 条/18 页按最后更新时间倒序，期望库「微小-向子龙-智擎版-一类」6863231234639643 在**第 2 页**、第 1 页 10 行全无；总预算 48s→≤72s 显式+24s，全名精确命中+libId 交叉+ebpid 组织三闸未放宽），复测 `tmp/acc-set-prelogin-smoke.mjs` **exit 0 / PRELOGIN-SMOKE-PASS**（prelogin=创量9265✓ · 巨量9287✓，回包 error=`probe-missing-tpls`=模板自检负例属预期）。⚠️ 复测成功路径按设计回写 `runner/tmp/ocean-env-t1-b.json`（identifiedAt=2026-11-16T05:45:02Z，mtime 1794807902 ≠ 探针期基线 1792608654）＝登录识别结果落盘、非业务写入，`nbid-999=0`；回流 Mac 挂账（Mac 实测可达，但预检/记账失明+无基线，详见下条），未推 D/C。
- 同步（2026-11-16 RCA 第2轮收尾·机器1→Mac 回流挂账）：① Mac 实测可达（`ssh wangzili@100.114.152.8` 首试 ConnectTimeout 超时=瞬时，复试 `cd /Users/wangzili/chrome-auto-memory` 通）；② skill `sync-guard.mjs` `PEERS.mac.root`=`/Users/wangzili/Projects/chrome-auto-memory`（仅 `logs` 空壳，2026-11-15 建）≠ 真源 `/Users/wangzili/chrome-auto-memory` → 对 mac 的 check/mark 恒回「对端缺」=假绿/必拒记（**越界发现**：改 skill 脚本不属本任务书，禁动手，待作者修根路径后重分发+md5 核对）；③ 本机基线台账 `runner/tmp/sync-baseline.json` 不存在（基线空）→ 按 guard「任一端无基线=无法判定→停手呈报」，两件改动 `runner/ocean-login.mjs`（Mac 无此文件=新建、零覆盖风险）与 `docs/EXPERIENCE.md`（Mac `1a47dfc5…` vs 机器1 改前 `73a1514e…`；行级 diff：Mac 独有 0 行、机器1独有 43 行=超集，推不丢 Mac 内容但无基线不可自行推）**均未推**，待作者裁决一次后 `check`+推送+`mark --peer mac`；④ 双端核对实测：机器1 受管 281 条（`m1-nosync.list` 命中 53 条）、Mac 同一脚本（`sync-manifest.sh` 两端 md5 同 `9ee00fcc…`）仅出 51 条 → 共有 51 中 md5 不一致 23（冻结 20 + 非冻结 3=`memories/番茄平台.md`/`runner/account-params.mjs`/`runner/gateway.mjs`），机器1独有 230（冻结 9 + 非冻结 221），Mac 独有 0 → **「不一致 0 条」无法出具，双端核对挂账**（既有大范围分歧，非本任务产生）；⑤ 未推电脑D／机器C。

## 2026-11-16 · 九州电脑D 扫码后 config 未刷新（扫码≠收值，refresh 没跑）· 产出机电脑D
- 判断特征：作者报「九州扫上码了，但 config 凭据没换新的」→ 扫码只是浏览器登录态，`config-jz.json` 的 `undid/open_id` **不会自动更新**，必须另跑收值脚本；SSO 恒 401 即此。
- 处置：① D 机 9250 口在线（`ps` 看 `remote-debugging-port=9250` + `/json/version` 通）→ `ssh -i ~/.ssh/wsl_runner_ed25519 zilong@100.100.254.125 'cd ~/chrome-auto-memory && ~/.local/node25/bin/node runner/tmp/jz-cfg-refresh.mjs 9250'`（exit 0，只回显长度不回显值）→ ② `… jz-cfg-refresh.mjs 9250 --who` 看 `refreshed_at`/`sessFp`/长度核刷新 → ③ SSO 实证 `… jz-tpl-name.mjs 21534 抖小`（零写入）：回 `登录态:抖音-都视故事会` + 模板 193 条命中 = 新凭据生效。
- ⚠️ 假阴性坑：`jz-login-verify.mjs 9250` 报 `AT_LOGIN ❌ 仍停登录页`——它只判 URL 路径 `/login`，而扫码成功后页面**就停在 login.html 的账号选择列表**（body 已显「你好！阿伟…抖音-都视故事会」）→ **该 ❌ 不代表未登录**，以 `--who` + `jz-tpl-name` 实证为准，别让作者反复重扫。
- 适用范围：任何执行机九州重扫码后收值（D 机 9250 / 机器1 9250 / C 机 9330 同法）；⚠️ 参数顺序 `PORT=argv[2]`（只读档写 `<port> --list`，写反拼出 NaN）；⚠️ `jz-cfg-refresh` 只写 `config-jz.json`（A/B 共用），**9330（C 主体）扫码后跑它会把 C 值覆进 A/B**（memories/九州平台.md 既有坑）。
- 状态：已验证（refresh exit 0、--who refreshed_at=2026-11-16 08:07:13、jz-tpl-name exit 0 登录态命中）


## 2026-11-18 · 创量测试登录成功却报 session-auth-proof-missing · 产出机电脑D-A（同步三客户机）
- 判断特征：登录跑手 exit 0 后，又报「创量登录会话无头保留复核未通过 / session-auth-proof-missing」，不能据此前缀推断账密错误。
- 根因：通用保留流程登录后 kill Chrome 再无头重起；创量 chuangliang_session 属进程级会话，且 cl-keepalive 可能新建业务标签，默认首 page 是 about:blank。新进程/错误标签没有可签发的认证状态。
- 处置：cred-login-test 创量分支保留原进程，精确选 https://cl.mobgi.com 非 login/signin 业务标签；Page.enable 后用当前所填账密执行 cl-keepalive --check，要求 runner/ok/fresh/stage 明确成功，再签证明；客户新版另保留 browserId。其余平台原生命周期不变。初登与复核共享260s截止，留40s给签发/清理。jz1 仅合并系统登录提示两行，依据真实 form 提示窗口形态、技术失败不再一律写密码错。
- 验证：电脑D 528项保留流程断言、27项消费者断言通过；机器1 528项及共享会话11项通过（其旧保存API不适用新保存fixture，单列非业务故障）。客户机 xdn/xyj/wyh 各62项生产控制流/证明/browser实例隔离断言通过；三机登录跑手MD5=c2e1b4baeb9956c0ad0ebe72a1c617d4。电脑D现存创量scratch只读实证：业务API认证、签proof、消费者guard、同browser保持均true；未重新登录、未读打印凭据、无建链/存策略/投放写入。
- 分发：Mac/电脑D/机器1的正式登录跑手MD5=22692edb62fe6637d1613373978003e2；客户保留独立新版登录模块，不用正式仓旧版覆盖。客户页面按每端最新基线只加两行，经作者明确裁决并行冲突后发布。源码是每次spawn现读，静态HTML每次请求现读，本次不重启panel、不清已存会话。证据=/tmp/cl-session-fix-20261118/。
- 验证边界：实际用户重新输入账密的整条登录入口未代跑；各客户机只做隔离认证流/部署HTTP验证，不能写成各客户真实账号已登录。来源版本hash变化会要求旧会话重新测试。全量受管文件存在其它窗口/本机私有差异，只对本窗口增量负责，不覆盖异机账本/凭据。
- 状态：代码、三客户机分发与电脑D现存真实会话只读验证已通过；机器C随后恢复连接，基于其独立旧版只增量修创量分支，同进程保留/只读--check/认证证明/实例锚定，39项隔离断言通过；该机跑手MD5=ca8cf0916bc36c271a3b826e7515d471、页面MD5=257eef7370b7415851d2ed6b22d7b456，覆盖guard已mark、HTTP页面逐字哈希吻合。三客户页面MD5=b55f04d51f19e8cb9ecf289bd785ecc9。未宣称各端整仓同版；C保持独立旧版，不盲推新依赖。

## 2026-11-18 · L6 图文两症状：上传回查 60s 静默停顿（截图无帧）＋ 建组 exit 4 无全库唯一候选（素材命名中段改逐张）· 产出机机器1

### 症状1：upload step 恰 60.00s 静默停顿、📸 缺失
- 判断特征：`回查命中 30/30`→（60.004s 无输出、无 📸 行）→`✅ 第六阶段图文上传成功`；或 `上传目录: …`→（60.0s）→`── 创意人员 ──`；无任何报错、停顿后同进程 ev 正常、停顿只落在 `shot('01-dir')`/`shot('04-verify')` 两个非 UI 截图位、双 tab 钉槽后才出现且隔单元非确定性（批1 8 处/批2 4 处，与 events gap 逐条对上）。
- 根因：`cl-upload6.mjs shot()` 的 `Page.captureScreenshot` 走 `send` 缺省 `toMs=60000`，而**上传 tab 处于后台（visibility=hidden、carousel tab 占焦点）时浏览器不产帧** → 请求挂满 60s → `{__timeout:true}` → `s.result?.data` 缺 → **静默 return 零日志**（📸 缺失即此）。零写入分型探针 `runner/tmp/l6-shot-probe.mjs` 两轮实测：A 基线 2~3/5 超时（隔次交替、成功次 32~63ms）、B 双 tab 并发 0/6 超时（**并发不复现**）、C `fromSurface:false` 仍 1/5 超时、**D `Page.bringToFront` 0/5 超时**；尺寸 800×513 正常 → 排除 Emulation/intercept 必挂态与「均不复现」两型。
- 处置：`shot()` 三件套——① 截图走独立短超时（`send` 第 3 参，缺省 8000、`L6_SHOT_TO` 可调），把持锁时长 60s→≤8s（原 60s 期间本进程一直握 l6-cdpsem 会挡对槽 ev）；② 超时/无数据打 `⚠ 截图超时/无帧 跳过 <label>`，消灭静默（`fail()` 截图位经同一 `shot` 同步受益）；③ 分型=后台 tab 无帧 → 拍前 `Page.bringToFront(本 tab)`、拍完按拍前 `document.hasFocus()` 真值恢复原活动 tab（可逆；`cl-group6` 无截图位，切前台不干扰建组槽）。
- 验证：`runner/tmp/cl6-verify-shot.mjs` 抽真源+桩 → **13/13**（短超时参数=8000/`L6_SHOT_TO=3000`、告警行、不写 jpg 不抛、正常写 jpg+📸 行）；真跑观察留首跑（看 stderr `⚠ 截图超时/无帧 跳过` 行与单元耗时无 60s 段）。
- 适用范围：任何「截图位静默挂满固定秒数」的 CDP 跑手；同类先例 `memories/巨量引擎.md` L61（captureScreenshot 在 Emulation 拉高/intercept 开启时必挂 → 不拍截图）、`docs/EXPERIENCE.md` 2026-11-14 段（截图同走 CDP 会挂 60s → fail() 已有 noShot 位）。

### 症状2：建组 `FAIL(4): 无全库唯一无空格候选`（8/8、两轮一致）
- 判断特征：`01-261118-图文-新=632, A炽-…-01-261118-图文-新=1`（35 张单元 `须==35`）；KW 批内天然不唯一、NAME 只命中 01 号图（=1）；`grep` 计数批1 每单元 625→632 每单元 +1、批2 恒 632。
- 根因：**素材文件命名中段由「固定 01」改成「逐张序号」**——本地实证 `01-A炽-书名-01-261118-图文-新.jpg`…`30-…-30-261118-…`、scan warns `30 种文件名基准，取首张推导`；库内取证（`runner/tmp/l6-kwsample-probe.mjs`）：跑批当时在库 632 行 = **19 本他书整套 624 行（中段全=固定01，每本 25~35 行全含 KW；含 34 行本 → 624≡4 mod5 之谜解开）+ 本批 A炽 8 本各 1 行**，跑批后又入库 368 行（现 1000）；11-17 成功批书《病秧子…》30 行中段全=固定01 → 命名在 11-17→11-18 间变更实锤 → KW/NAME 两候选 632/1 均 ≠ EXPECT → fail(4)。
- 处置：**步5.5 候选集扩展（加法式），否「上游素材文件命名修正」**（改本地文件名不改库内 material_name 计数、破坏按名幂等预筛致重传/回查 exit 2〔2026-11-06 实锤〕、素材段=人工段红线、本仓无改名工具）：追加第三候选 `SUBJ = NAME.replace(/-\d+-\d{6}-图文(?:-新)?$/, '')`（书名主体），非空且 ≠NAME 才经 `mkCands` 追加到 cands 尾部（顺序 KW→NAME→SUBJ；NAME 无日期尾不产生重复候选）；原两候选、`==EXPECT` 闸、`KW=chosen` 下游同词机制全保留，存量批第三候选根本不被查询 → 零扰动；`cl-unitprobe6` strictCheck 同构同步（首个 complete 者当选，都不 complete 维持「宁漏判不误判 → 正常上传」）。
- 验证：`runner/tmp/cl6-verify-cands.mjs` 抽真源+桩 → **25/25**（旧命名直通且不发 SUBJ 计数 / 新命名 chosen=SUBJ / fail 文案三段计数 / 无日期尾不入列 / 探针在库 complete / 不在库 false / 撞车他书行 false）；`runner/tmp/l6-candcount-probe.mjs` 8 单元全量复验 → **8/8 SUBJ==expect（6×30 + 2×35：全家投票、她等来凤辇=35）**。
- 适用范围：所有以「KW 全库唯一==EXPECT」为闸、而素材命名中段可能逐张的 L6 批；双闸不变——同书两套在库 → 主体=70≠35 照旧 fail4 保护，主体混书行 → 步6/真行取数/步9.5 批次校验仍拦；`panel.mjs kwOf` 不改（波及 CL_KW 展示/l6-run.mjs L113 副本/探针首选词）。
- 状态：代码+单测+8 单元零写入计数复验通过；**真跑补跑待作者明令**（图 8/8 已在库、组 0/8 未建，重跑预期上传段全跳、只进建组）。

## 2026-11-18 · L6 图文第三症状：建组 exit 7 回查误报（save code=0 但按名未命中读到上一单元残留）· 产出机机器1

### 症状：`FAIL(7): 回查失败 → 按名未命中`（8 单元中 1 单元，批 `l6-20261118162253`）
- 判断特征：步5.5 三候选已过、真行取数 30/30 升序 OK、`✓ 保存成功 code=0`（request_id 回显正确）→ 10.7s 后步13 回查 `{"err":"按名未命中","total":1,"names":["<上一单元组名>"]}` → fail(7)；**读到的 listData 是上一单元搜索残留（total=1 但名字是别组）**；同批 7 个成功单元 save→回查间隔 7.0~11.6s 全过，失败单元 10.7s → 竞态/索引延迟型 flaky。
- 根因（三证齐升实锤）：旧步13=**单次零重试的页面 `handleSearch+getList` 读**，且读 `listData` 前不校验搜索是否落地/回显——零写入取证三证：① 分型闸探针 `runner/tmp/l6-grpexist-probe.mjs` 后端直查 **target.exists=true id=10002902626 imgs=30**（control id=10002902625 探针可信）→ **组真建了、步13 是误报**；② 页面语义 `runner/tmp/l6-vue-search-semantics.json` 实读组件源码 `handleSearch(e){Object.assign(searchForm,e);onSearch()}`→`handlePageChange(1){…page=1;getList()}`→**异步** `getCarouselList(this.searchForm).then(…listData=t…)`，无 debounce → **新查询未返回前 listData 仍=上一单元残留**（残留机制实证：清过滤后 queryEcho="" 而 listLen=1 仍是旧查询行）；③ 两路同构性=**页面=精确同构**（同名两路各回 total=1 精确同义行）→ 非模糊/非语义差，就是**读早了**。save code=0 是强证据，回查是「确认闸被竞态击穿」。
- 处置（主证架构改 `runner/cl-group6.mjs` 步13）：**后端直查 `POST /Toutiao/Carousel/list {file_name,page:1,page_size:50}` 为主证**（页内 fetch、精确等值+排除已删，与跑前探针①同构、绕开 Vue 状态竞态）+ **重试**（缺省 5 轮、间隔 2500ms、总预算≤20s，每轮记 `{attempt,total,names前8,query,exact}` 快照）→ 命中即在直查行抽 `imgs/seq/cate/bad` → **四验四行一字不动**过闸；预算尽未中 → `fail(7)` 文案证据化（attempts+每轮快照+**save request_id**〔save 段新增提取〕+页面对照快照〔仅失败时采一次、清过滤还原、不参与判分〕+直查末轮 total）；**否决「重试尽仍不中但 save code=0 → 降级放行」**（回查是确认闸，降级会把「索引从未落/save 假成功」洗成假成功；除非作者明令）。`cl-unitprobe6` 探针①组按名查同步加重试（缺省 3 次、间隔 2000ms、任一命中短路，全未中才判 exists=false）→ 防漏检致补跑重复建同名组。
- 验证：抽真源+桩单测 `runner/tmp/cl6-verify-recheck.mjs` → **26/26**（首查miss第2轮hit过闸／全程miss→fail(7)含attempts+request_id+页面对照+total／**回归：total=1兄弟组名不算命中**／直查四验全过／imgs=29·cate缺·bad>0 分别 fail(7) 防假成功／探针①第2轮命中不漏检·恒未中attempts=3）；改后零写入复验两探针 exit 0（直查仍 exists=true id=10002902626 imgs=30、探针短路行 `✓ 组已建…第1轮命中`、stderr 全程无 save）。
- 适用范围：所有「save 成功后按名回查」的确认闸；同类先例=后端直查接口 `Carousel/list` 本就是跑前探针①主证（两路同构已实证），回查换直查=统一主证。**分支B 未触发**：直查行实测含 `images/category_ids/audio`（keys 全集在 `l6-grpexist-result.json`），四验直接在直查行做。
- 状态：代码+单测+零写入复验通过；**本失败单元组已存在（10002902626），补跑安全性=探针①会短路、但补跑与否仍等作者明令**；真跑观察留首跑。
