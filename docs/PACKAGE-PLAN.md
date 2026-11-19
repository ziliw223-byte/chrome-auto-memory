# PACKAGE-PLAN · jz1+L4 整机服务包 实施计划（2026-01-08，依 `docs/PACKAGE-DESIGN.md`）

> **进度（2026-01-08 收尾）**：T1✅（machine.mjs+selftest 22/22）T2✅（panel.mjs 收敛+回归）T3a✅（setup-machine.mjs，--check/--dry 实测）T3b-a✅（setup-params.mjs gen/fill/check 全链实测含点众双槽）T4✅（sync-manifest 排除两档案）T5✅（pack-dist.sh 179 文件零凭据实测）T6✅（RULES.md 指针+new-machine 四步化+四端同步）T7✅（account-params.mjs 覆盖层+ap-selftest 7/7+l1-params 回归 112/112）。
> **Windows 原生路线实测（2026-01-08 晚，pc-20220120bdii=Win10 LTSC 1809）**：客户机 WSL2 路线死路（1809 不支持 WSL2/无 WSLg）→ 转原生。**Windows 适配已落**：① `panel.mjs` psScan/portForm 跨平台（win32=wmic CSV）② `setup-machine.mjs` win32 出 `boot-services.bat`+schtasks 双保险+keep-alive 防 Task Scheduler 清树。实测四坑全修：cmd /c 嵌套引号、「找不到路径」、`%TEMP%` 重定向、**UTF-8 中文注释被 GBK cmd 拆碎命令行（bat 必须纯 ASCII）**。已验证通：Node 22 装机/包部署/机器档案向导/参数向导/panel 19223 起活（0.0.0.0）。~~硬拦路=Chrome 157 LaunchCondition 拒绝 Win10 1809~~（结论已被 11-09 实测推翻：MSI 无 LaunchCondition 表，见下条）。Chrome 企业 MSI 现行 URL=`dl.google.com/dl/chrome/install/googlechromestandaloneenterprise64.msi`（旧 /chrome/enterprise/ 路径 404）。

> **客户机端口拉起（2026-11-09 三客户机实测补丁）**：全新机无 A 源 profile → `ensure-port` 原逻辑 throw「无 A 源可克隆」=客户机永远起不了口。补法=`ensure-port.mjs` 兜底分支加 `customerMode()` 判定（`account.json` 存在=客户机）→ **建空 profile**（同 C/D 口径「客户机全新登录态，禁带作者机残留会话」）；作者机（无 account.json）维持 throw 零变化。另坑：**schtasks `/tr` 工作目录=System32**，`node runner\xxx.mjs` 相对路径必 MODULE_NOT_FOUND，任务命令须写绝对路径（`node C:\chrome-auto-memory\runner\ensure-port.mjs …`）。三客户机 MANAGED_A 全 23 口（L1 平台口+L4 创量口 9225/9236-9239/9226/9292-9297）实测 up=23/23。

> **客户机创量口收敛（2026-11-11 作者令「三个客户机多余的创量口完全删掉，后续要增加等我指令」；甲案）**：三客户机创量口由 12 收敛为 **2 口=9225 主口+9236 池2**（panel.log 实证 L4 实际只用这两口、并发 2），**删 10 口**=9226/9237-9239/9292-9297（注销+关实例+删 `.mobgi-profile6/3/4/5/7~12` 目录）。落地机制（机器档驱动，执行机零行为变化）：① 各机 `machine.json assets.A.ports=[9225,9236]` → `resolveL4Ports` 白名单（L4 池即两口）；② `ensure-port.mjs` 白名单闸——customerMode 下 profile 含 mobgi 且不在白名单 → **拒绝拉起**（防残留配置再拉）；③ `panel.mjs clPort()`——客户机素材/上传会话口原默认 9226 归一到 9225（作者机/执行机恒 9226 零变化），`l6-ensure9251.mjs` 增 CFG['9225'] 专用条目；④ `ctrl.html` 三客户机 l4 灯表同步缩为两口。**L5 链路随口透传（同日补）**：`panel` 目录树调用显式传 `CL_PORT=clPort('9226')`（`cl-folders.mjs` 缺省写死 9226）、`tt5-pre` LAUNCH 表 profile 随口取（9225→`.mobgi-profile`，9226 档逐字节零变化）、l5.html 前端与队列存参仍发 9226 但四个消费点全经 `clPort()` 归一；`tt5-retry` 直读 `l5-state.json` → 客户机一次性把 state.port 归一 9225。**恢复口径=等作者指令**：加回机器档白名单+ctrl 灯表行+profile 重建（空首登）。⚠️ 9251（`.b-mobgi-profile-p6`，L6 图文专用）不在本令范围，未动。

> **三台客户机实测（2026-11-08 晚~09 凌晨，作者拍板「升级系统/许可自决/向日葵可点 GUI」）**：客户花名册（machine.json `customer` 字段，作者可改）：`win-20251204doc`=**徐丹妮**；`pc-20220120bdii`=**谢雨洁**（11-09 升级 LTSC 2021/19044 成功后命名）；`desktop-qrjhkol`=**文海燕**。① **Chrome 157 真因=OS 版本**（MSI 无 LaunchCondition 表；17763 三次 1603、19044 杀残留 msiexec 后 `EXIT=0` 登记 157.0.8103.39）→ 1809 机必升系统，目标=**LTSC 2021 (19044)**（LTSC→LTSC 原地保数据；22H2 已停更、Win11 全新装清掉向日葵失联，均否决）。② `win-20251204doc`=LTSC 2021+Chrome156 → **部署链全通收官**（Node22+包+两向导+panel 常驻+boot-services.bat/schtasks/startup 三重自启）。③ `desktop-qrjhkol`=**Win11 26100 (24H2)**（实测反转，非老系统，无需升级）；22 端口被**电脑管家网络防护**拦（信任区只管查杀、换 2222 也拦=按程序拦入站；有自保杀不掉）→ **解法=反向隧道**：机内 `tunnel.bat`（schtasks JZTunnel onstart，`-R 2222:localhost:2222` 主动拨出至 win-20251204doc），Mac 经 `-L 2223:127.0.0.1:2222` 双腿中转接管（ProxyJump 直连撞 hostkey 校验坑，双腿绕开）。④ Windows 取钥坑：PowerShell 喂 `ssh-keygen -N ""` 空串被吃=密钥带口令卡 passphrase，正解 `cmd /c "(echo.&echo.)|ssh-keygen ..."`；`cmd /c` 内 `\"\"` 转义拆碎=Too many arguments。⑤ OpenSSH 能力包在过期 LTSC 源拉不动（NotPresent）→ GitHub MSI `OpenSSH-Win64-v10.4.0.0.msi` 兜底（api.github.com 限流则用固定直链）。⑥ ISO=massgrave 目录选 **zh-cn**（ar-sa=阿拉伯语勿选），`cn_windows_10_enterprise_ltsc_2021_x64_dvd_033b7312.iso`（文件名后 8 位=SHA1 前缀，挂载前 Get-FileHash 核对）。
> **⛔ 待执行任务：机器C 补同步**（2026-01-08）：机器C（desktop-30evfln）当轮不可达（ping 全丢/ssh 超时），本批 16 文件未同步——**待其在线后补推 + md5 核对（须=0）+ 远端 `node --check`**；清单=机器M1/D 已推同一批（runner/machine.mjs、machine.example.json、account-params.mjs、account.example.json、setup-machine.mjs、setup-params.mjs、pack-dist.sh、configs.example/README.md、panel/panel.mjs、account.mjs、l1-params.mjs、cl-run4.mjs、sync-manifest.sh、docs/PACKAGE-DESIGN.md、docs/PACKAGE-PLAN.md、RULES.md）。机器C 的 panel 重启同样待办。

> 纪律：改动全部在 Mac 真源进行，完成后走四端同步（skill `three-device-sync`）；凭据红线不破；每任务验收=跑手/脚本本体证据，禁假跑。
> 建议实施顺序 T1→T6（T6 收尾）。T4/T5 独立可并行。

## T1 机器档案骨架 + schema（基础件，先行）

- 新建 `runner/machine.example.json`（§3 结构，含 C 池真实值示例）。
- 新建 `runner/machine.mjs`（纯函数模块）：`loadMachine()` 读 `runner/machine.json` + schema 校验（accounts∈{A,B,C}、pages 白名单、assets 键名对齐 `L4_CFG`）；导出优先级解析 `env > machine.json > hostname 兜底`；**缺档案/损坏 → 返回 null + warn，调用方回退现状行为**。
- 验收：`node --check`；纯函数自检脚本（`runner/tmp/machine-selftest.mjs`）覆盖：档案缺省回退、env 覆盖、schema 拒绝未知账号、ports 池映射。

## T2 panel.mjs 接线收敛（唯一改动面）

- `HOST_L4_ACCS`/`L4_CFG`/`L4_PORTS`/`L4_ACCS` env 散点 → 统一经 `loadMachine()` 供数（优先级与缺省值不变）；`/api/l4/state` 的 `accs` 字段**契约不变**（jz1/l4 零改动）。
- **不动** `L4_PORTS[acc] || [L4_CFG[acc].port]` 池/兜底逻辑本身。
- 验收：`node --check`；机器C 现状回归——删除 machine.json 时 hostname 兜底仍出 `C`、`L4_CFG.C`/`L4_PORTS.C` 逐字段等价（含 `9305/9316-9319`、libId、ebpid）；带档案时 `/api/l4/state` accs 与档案一致。

## T3 配置向导 `runner/setup-machine.mjs`

- 流程 = 设计 §4 五步：交互 2~3 题写档案（schema 校验）→ 凭据齐套校验（**按 accounts×平台清单只查 `config*.json` 存在性，不读内容**，缺则列清单停问）→ `ensure-port` 冒烟一口（失败报原文停）→ 生成 boot 桩（输入 accounts/pages/panelBind；内容照 `boot-services-c.sh` 结构：等网络就绪→panel→pages 工作窗；不含常驻口巡检）→ 起 panel 出就绪语。`--dry` 只生成不起服务。
- accounts 多选 → 打印「多选=主动放弃分机隔离」警告。
- 验收：`node --check`；机器C 跑 `--dry` 生成档案与 T2 回归基线逐字段一致；boot 桩与现 `boot-services-c.sh` 行为 diff 解释通过（允许 env 来源不同）。

## T4 sync-manifest 排除项（一行授权例外）

- `runner/sync-manifest.sh` find 排除追加 `! -name 'machine.json'`（**不误伤** `machine.example.json`）。
- 验收：`bash runner/sync-manifest.sh` 输出含 `machine.example.json`、不含 `machine.json`；四端跑 md5 比对在生成各机档案后不一致仍=0。

## T5 分发打包脚本 `runner/pack-dist.sh`

- 按设计 §2：受管清单 −（`config*.json`、`bridge/config.json`、`machine.json`、tmp/台账/profile/日志）生成 `dist/chrome-auto-memory-<date>.tar.gz`。
- 验收：解包后 `find` 断言**零凭据、零 machine.json**（§7.5 红线验收项）；`.example` 骨架在包内；tar 内文件数与受管清单差集=排除清单。

## T6 文档与同步收尾

- 更新 `new-machine` skill：手工 SOP 收敛为「解压→向导→放凭据→再跑向导验齐套」四步；`change`（代跑机）不受影响。
- `RULES.md` §2 补一行「整机服务包」指针（指向 PACKAGE-DESIGN/PLAN）。
- 四端同步铁律收尾：`sync-manifest` md5 不一致=0 + 改动件 `node --check` + 回执句。

## 风险与回退

| 风险 | 回退 |
|---|---|
| loadMachine 改动扰动三机现状 | env/hostname 兜底链保留；machine.json 缺失=行为与现状逐字节一致（T2 回归兜住） |
| 向导误生成不齐档案 | schema 硬校验 + `--dry` 先行；凭据只验存在不代填 |
| manifest 排除误伤 example | T4 验收断言 |

## 非目标（不变）

批量流程、跨机凭据分发、页面功能改动、网关链路文件——均不做（设计 §8）。
