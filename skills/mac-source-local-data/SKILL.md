---
name: mac-source-local-data
description: 在 chrome-auto-memory 项目维护 Mac 通用源码并向机器1、电脑D及客户机发布更新，同时隔离各机账户、配置、登录会话和台账。用于同步、回流、部署、打包及三端一致性核对。
metadata:
  author: wangzili
  effective: 2026-11-18
---

# Mac 通用源码，各机数据独立

2026-11-18 作者明令：Mac 留一个通用版本；推机器1或电脑D均取 Mac 通用版源码；各机数据不共享。本令取代旧同步手册中要求凭据、配置或业务数据跨机一致的条文，防覆盖、并行窗口和远程执行护栏继续生效。

## 唯一源码真源

- Mac 通用源码根目录：`/Users/wangzili/Desktop/Projects/chrome-auto-memory`，每次使用前确认真实路径，禁止沿用旧的 `~/Projects/chrome-auto-memory`。
- 机器1：`lenovo@100.124.192.63:/home/lenovo/chrome-auto-memory`；电脑D：`zilong@100.100.254.125:/home/zilong/chrome-auto-memory`。SSH key 为 `~/.ssh/wsl_runner_ed25519`。
- 正式发布方向为 **Mac → 各执行机及客户机**。执行机源码热修先取证、过防覆盖预检、合并回 Mac 通用源码，再从 Mac 发布；禁止机器1与D互推，禁止把执行机整仓当作新的分发真源。
- 机器差异通过本机配置及环境变量表达，不为A/B机器维护两份分叉公共源码；公共源码兼容已支持的账户与机器角色。
- 2026-11-19 作者明令：“客户机版本 / 客户机新版 / 推到客户机版本”指徐丹妮机（`xdn`）正在运行的新版面板，默认只发布到 `xdn`。明确要求“全部客户机 / 四台客户机”时，范围包括 `xdn`、谢雨洁（`xyj`）、文海燕（`wyh`）和王伟机 **ww**（`desktop-30evfln`，`wangwei@100.107.49.19:~/chrome-auto-memory`；2026-11-19 作者令入客户机名册，旧称废止）。点名时按点名范围。**2026-11-19 作者二令：客户机ww 与 xdn 同版——ww 面板一律取客户版（xdn 当前运行版）、随客户版一起更新，不给 ww 出特调版。**发布前逐机核对所跑版本，保留各机账户及私有数据。
- Mac 只维护代码，业务跑手和自动化 Chrome 在执行机或客户机本机运行。

## 公共文件与私有数据

**公共发布层**：经本次任务确认的源码、页面、公共静态资源、说明文档及技能；脱敏示例配置只提供结构。可发布的JSON仅为明确的构建清单或以`.example.json`、`.schema.json`结尾的公共模板/结构，仍须确认不含真实账户数据。

**本机数据层，默认禁止跨机复制、合并或覆盖**：

- `runner/config*.json`、`bridge/config.json`、`.env*`等凭据/环境配置；凭据内容不得读入上下文、输出或落档。
- `runner/machine.json`、`runner/account.json`、`runner/acc-sets.json`、`runner/l1-params.json`；账户密码、小程序选择、回传充值、商品库、账户池及模板绑定等真实业务参数。
- 所有组合账、策略账、游标、任务状态、账户池和商品表快照：包括`cl-combo-*.json`、`cl-strategy-ledger.json`、`cl-stage4.json`及`runner/assets/`中的真实业务数据。
- `runner/tmp/`、`logs/`、`outbox/`、浏览器profile、cookie/localStorage/sessionStorage、登录票据、session引用、锁、journal、防覆盖基线。
- `node_modules/`、备份、`._*`及未明确认定为公共的JSON/CSV/TSV/XLSX/数据库文件。缺少本机数据时，使用该机自己的设置流程或请作者补齐，禁止借用另一台数据。

公共模块可以保留兼容所需的历史默认代码，但新增机器/账号的真实值应写入该机配置；不能把“公共源码一致”说成“源码已彻底去除所有历史内置业务默认”。本任务不授权自动迁移、删除或清空历史数据。Mac 仓内已有的数据副本不属于通用发布层，也不因留在同一目录就允许分发。

## 取公共清单

使用同包`scripts/public_manifest.py`，它按路径分类后只读取公共文件计算MD5，不打开私有数据：

```bash
python3 skills/mac-source-local-data/scripts/public_manifest.py --root /Users/wangzili/Desktop/Projects/chrome-auto-memory
# 只列公共路径，供拟定本次 --files 清单：
python3 skills/mac-source-local-data/scripts/public_manifest.py --root /Users/wangzili/Desktop/Projects/chrome-auto-memory --paths-only
```

该工具不负责传输，不授权把清单全部覆盖对端。旧`runner/sync-manifest.sh`保持不改；其原始清单可能包含私有数据，不得直接用于整仓复制或`sync-guard --all`。新公共清单是同步分类口径；排除项差异不视为公共源码漂移，更不能为了MD5归零复制各机数据。

## 执行同步

1. 读`RULES.md`与本技能，列出本任务公共文件清单。检查本次目标面板及相关任务无在途；发布源码前必须确认空闲。作者明确要求统一同步时，该次点名范围属于本任务；平时不代其它窗口收尾。
2. 取三端公共清单，检查路径集合及MD5。远端独有源码先取只读副本看diff；需要回流的仅为公共源码，按`sync-overwrite-guard`的pull预检处理，先合回Mac。公共源码发生真实冲突时先完成可独立推进的部分，向作者呈报具体冲突；不静默挑边。
3. 每次写回前重读最新文件并断言锚点唯一。发布前检查清单全部属于公共层，并加载`sync-overwrite-guard`，在Mac执行`check --root <Mac根> --peer m1,d --files <本次路径> --dir push`。清单较长按小批分段，客户机发布加入目标 peer（ww 用 `c`）；任一文件预检不通过不得覆盖该文件；不伪造或提前mark基线。
4. 备份目标端本次被替换的公共文件到其本机`runner/tmp/`，仅从Mac公共清单逐件发布。禁止整仓scp、带私有数据的tar、覆盖式rsync或`--delete`；目标端各机数据始终原位保留。
5. 三端重新取公共清单并比对；本次发布文件必须三端MD5一致。改动`.mjs`则三端`node --check`，执行机用`~/.local/node25/bin/node`。成功后仅对公共文件`mark --files`。
6. 静态import的服务代码更新后，在无在途且保留原启动环境、机器角色、会话记录及窗口的条件下安全重载相关面板；比对运行构建与磁盘公共源码，检查直接相连的只读入口。不因发布启动真实建链、存策略或投放。纯文档/技能变更无需重启。

## 验收与回执

- 公共文件集合、MD5与本次文件依赖闭包完整；部署前后私有数据保持不被传输或覆盖。校验私有文件时只用必要的路径/哈希，不输出内容。
- 固定回执：`三端公共源码核对：受管 N 条，不一致 0 条；各机账户与运行数据保留，未共享。`
- 有非本任务公共漂移、执行机不可达或待裁冲突则据实列出，不宣称全量一致。另报`本次发布 K 条，待处理 M 条`。私有差异单独说明，不计入公共不一致。
- 本技能说明的是分发边界，不证明整目录是干净安装包；打包同样只取公共清单，并由客户自行配置本机档案。
