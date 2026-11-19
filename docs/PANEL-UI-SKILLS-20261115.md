# jz1 / L4 设计 skill 改稿记录

日期：2026-11-15。状态：本地改稿及只读预览完成，远端同步未完成，不能作为已上线交付。

## Skill 来源与实际应用

安装位置：`~/.codex/skills/`，下次对话可用；本次已直接读取其说明用于改稿。

| 用户名称 | 安装项目 | 来源 | 应用情况 |
|---|---|---|---|
| stagehow | 未安装 | 未找到可靠匹配 | 已向作者询问准确名称或链接，未擅自替换 |
| dimensinal drawing | dimensional-drawing | https://github.com/enesozturk/dimensional-drawing | 生成 `docs/panel-ui-dimensions.html`，依据 CSS 和浏览器测量记录布局规格 |
| taste skill | taste-skill | https://github.com/Leonxlnx/taste-skill | 信息层级、内容对齐、克制配色；其营销页全屏 hero 与本项目操作台冲突，不采用 |
| impeccable | impeccable | https://github.com/pbakaus/impeccable | Operate 模式、表单命名、空态、内部滚动、焦点与响应式；context 启动曾 exit126，按其说明直接读取项目上下文，未重跑 |
| emilkowalski | emil-design-eng | https://github.com/emilkowalski/skill | 150ms 按钮反馈、hover 媒体条件、减少动态效果偏好 |
| brand identify skill | brand-identity | https://github.com/fatihaydost/brand-identity-skill | 保留一分传媒名称与闪电标志，共享颜色令牌和字体角色；未另造品牌/宣称完整品牌套件完成 |
| howmark | hallmark（按可能拼写映射安装，仍待作者确认） | https://github.com/Nutlope/hallmark | 本地静态审计，修复颜色令牌、字距、描述信息及空表溢出；未宣称完整 Hallmark 验收通过 |

未确认的 skill 无法按原名单完整顺序执行。当前是可核对的阶段式改稿，阶段快照见下表。

## 文件与备份

| 路径 | 用途 |
|---|---|
| `runner/panel/jz1.html` | 一阶段页面：书单、配置、待发、执行确认、结果仓 |
| `runner/panel/l4.html` | L4 页面：四键待发、预演/确认、策略结果仓 |
| `runner/panel/assets/workbench.css` | 两页共享设计令牌、布局、表格与交互样式 |
| `runner/panel/backups/ui-skills-20261115-173128/jz1.html` | 本次开工原版，只读，MD5 `3ca14b8b0a4cff828e0604803524b34e` |
| `runner/panel/backups/ui-skills-20261115-173128/l4.html` | 本次开工原版，只读，MD5 `cfe3e6938d414dc842a543adfe15ed8e` |
| 同目录 `original-manifest.json` | 原版 MD5 / SHA256，回读校验通过 |
| 同目录 `01-layout/` | 首次布局改稿快照 |
| 同目录 `02-accessibility/` | 表单可访问名称与响应式细节快照 |
| 同目录 `03-brand/` | 最终共享令牌与审计修正快照 |
| `docs/panel-ui-dimensions.html` | 无品牌、单色尺寸说明图，实际内容高度标为 HUG / TBD |

回退时先按仓库防覆盖流程核对当时磁盘最新版，再取本备份回退两个 HTML；本次新增共享 CSS 可留存。禁止以备份直接覆盖其他窗口的后续修改。

## 改动与验证

业务脚本除生成控件的 `aria-label` 属性外，与原版逐字一致；接口、localStorage 键、账号分机、并发、防重、确认、暂停、急停、L1→L4 四键交接逻辑均未改。

移除装饰用 Three.js 背景脚本、视频与大段内联视觉 CSS。共享样式由 panel 已有 `.css` MIME 与逐请求静态读取服务提供，不需改后端或重启进程。

| Before | After | Why |
|---|---|---|
| 大标题、星空、持续背景效果 | 紧凑标题、流程指示、固定阶段导航 | 将可用空间留给备书与表格 |
| 两页重复视觉 CSS | 一个共享样式文件 | 两页的字形、控件与状态颜色一致 |
| 生成控件无明确可访问名称 | 每行每字段有中文 aria-label | 方便辅助技术识别书名、平台与四键 |
| 执行按钮位于待发前 | 执行确认位于待发表格之后 | 先核对后执行 |
| 过渡和背景持续动画 | 150ms 反馈，支持减少动态效果 | 重复操作不等待入场动画 |

已完成：

- 两页业务脚本提取后 `node --check` 通过；原版 ID 全保留（移除装饰 canvas `bg`），新 ID 无重复。
- CSS 使用项目已有 lightningcss 解析，错误 0，警告 0。
- 1440 / 1024 / 768 / 390 / 320 宽度实际预览：两页 viewport 与页面 scrollWidth 相等，宽表局部滚动；空表适配容器。
- UI 交互：备书、删行、未确认按钮禁用、确认启用；L4 零写入预演开关启用。未点击生成参数或生成策略，未调用真实跑手。
- 颜色对比度计算：正文 15.25、次级 9.90、提示/placeholder 7.28、主按钮 12.12、选中 9.68、错误 9.38、成功 9.30、警告 9.59。
- 原版备份回读哈希一致。尺寸图在浏览器检查，使用技能附带绘图工具生成。

Hallmark 静态审计仍有 **21 FAIL / 69 REFLEX / 0 WARN**，不是全绿：2 项原说明破折号、6 项原动态脚本内联颜色、13 项原文点分隔。REFLEX 主要是紧凑操作台的非 4px 间距与步骤编号。没有通过删业务说明、改逻辑或伪造 waiver 消除结果。未运行会在 Mac 启动自动化 Chrome 的 skill 渲染检查，以项目禁止本地 Chrome 规则为准；视觉验证使用 Codex 内嵌浏览器与隔离静态预览。

预览为 `/tmp/panel-ui-preview-20261115` 静态副本，端口 19341：`GET /api/*` 固定 503 `offline-preview`，所有 POST 固定 405。L4 截图中的 `offline-preview` 为明确的离线状态，未伪造账户/组合余量。此服务不是 panel 或跑手服务。

截图和响应式证据：`~/.codex/visualizations/2026/11/15/01a1de86-7fca-7182-8789-2a0c5169e21a/`。

## 同步阻塞（未上线）

防覆盖预检：

```text
exit 3
ssh: connect to host 100.124.192.63 port 22: Operation timed out
对端 m1 ssh/执行失败(exit 255)
→ 停手：对端不可达时禁绕过预检硬传
```

三台执行机的 panel 状态读取也超时。未向任何远端执行 scp、未重启服务、未绕过预检；未取得机器1冻结清单，未做四端 MD5 验收。

本地 `sync-manifest` 当次读取 291 条；这不是四端对齐证明。共享 CSS、备份目录、尺寸图等不被当前 manifest 深度/后缀覆盖，后续必须作为本窗口补充清单单独同步核验，禁止为此改 manifest。

此外，手册记载 Mac 真源为 `~/Projects/chrome-auto-memory`，但该路径本机当前只有 `logs/`；用户提供的完整仓库在 `~/Desktop/Projects/chrome-auto-memory`。本次仅在用户指定仓库修改。恢复同步前必须由作者明确真源位置，禁擅自迁移仓库或建立软链接。

后续范围：确认 stagehow 来源、确认 howmark 映射、确认 Mac 真源路径；恢复执行机可达后检查无面板在途作业，按 `sync-overwrite-guard` 检查本窗口清单，成功后同步并 mark，最后核验本窗口文件及补充文件的四端 MD5。
