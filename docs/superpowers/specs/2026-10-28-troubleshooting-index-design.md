# 设计：排障决策树索引（docs/TROUBLESHOOTING.md）

> 日期：2026-10-28　状态：已批准并执行
> 起因：文档（ARCHITECTURE.md 等）只描述正常路径，缺「跑手失败按什么顺序排查 / output-parse-fail 怎么定位 / 端口冲突如何处理」这类运维入口。

## 问题

排障知识已有 41 处、散在 9 个文件（CLAUDE.md 排障铁律埋在口径迭代史里、L4 端口撞位只记在番茄记忆、output-parse-fail 四种根因分散四处），但零统一入口。

## 决策（作者三项选择）

1. **落点**：新建 `docs/TROUBLESHOOTING.md`（不在 sync-manifest 内，同步面最小）；ARCHITECTURE.md 与 CLAUDE.md 各加一行入口（CLAUDE.md 是唯一硬同步面）。
2. **范围**：全链七族症状 —— §1 网关 / §2 端口 / §3 L1 exit 码 / §4 output-parse-fail / §5 L4 池 / §6 三端同步 / §7 登录态；exit 码不全量提炼（避免与 AGENTS.md 命令表双份维护）。
3. **维护**：文件尾部自声明维护规则——新坑细则记 memories（既有惯例），本文件永不复述细节；仅当新坑开辟新族或推翻某族判据时，同一次改动里补对应族一行。

## 写作原则（防漂移）

- 分诊台不是病历库：每条只写「症状 → 一步判据 → 指针」。
- 指针格式恒为 `文件 + 章节/关键词`，可 grep 直达。
- 头部集中排障前置铁律（非 0 禁重试、零写入取证、Mac 禁执行、CL_POOL_TIMEOUT=1800000）。

## 交付物

| 文件 | 改动 |
|---|---|
| `docs/TROUBLESHOOTING.md` | 新建（铁律 + 快速分诊表 + 七族 + 维护规则） |
| `docs/ARCHITECTURE.md` | §6 加排障入口一条；§4.5 output-parse-fail 补指针 |
| `CLAUDE.md` | §0 第 1 步加排障入口一行 |

## 验收

1. 指针全量 grep 抽查 0 断链（每个「文件+关键词」在目标文件命中）。
2. 三端同步：CLAUDE.md 进 sync-manifest 必须 md5 一致；docs/ 两文件 scp 对齐；汇报「受管 N 条，不一致 0 条」。
3. 不改任何 `.mjs`，不重启网关。
