# PACKAGE-DESIGN · jz1+L4 整机服务包（2026-01-08 设计稿，作者已批方向与方案）

> 目标：把网页版 jz1（L1 出参）+ L4（出策略）+ panel.mjs 打包成**可分发的整机服务包**，其他电脑拿到后配置自己的信息即成为独立执行机。
> 基线不变：RULES.md（网关已停用，jz1/L4/panel.mjs 为唯一基线）；Mac 禁执行跑手红线不变。

## 1. 打包格式（三选一，选定 A）

| 方案 | 结论 |
|---|---|
| **A. 源码包 + 配置向导（选定）** | 分发包 = `runner/sync-manifest.sh` 受管清单 **减去私有件**（见 §2），`tar`/git 分发。跑手需本机有头 Chrome、CDP、桌面窗，源码包是最小可行形态。 |
| B. Docker | 弃：有头窗/DISPLAY/profile 挂载成本高，收益不抵复杂度。 |
| C. pkg 单二进制 | 弃：node_modules、Chrome 路径、profile 均在包外，包不住。 |

## 2. 目录结构（包内零私有信息）

```
包（分发物 = sync-manifest 受管清单减私有件，见下 ⛔）：
  runner/  runner/panel/  docs/  RULES.md  CLAUDE.md  AGENTS.md …
  runner/machine.example.json       ← 机器档案骨架
  runner/setup-machine.mjs          ← 配置向导（新增，唯一新件）
  runner/configs.example/*.example  ← 凭据骨架

本机私有（不入分发包）：
  runner/machine.json               ← ①机器档案（向导生成）
  runner/config*.json               ← ②平台/创量凭据（人工放）
  runner/tmp/、台账、Chrome profile  ← ③数据（组合账、cl-stage4 等）
```

**⛔ 包 ≠ 四端同步集（2026-01-08 评审实证修正）**：`sync-manifest.sh` 受管清单**含** `config*.json`（35 条实测）——四端同步是有意带凭据的（自有四机间 scp，RULES.md 铁律 5），但**对外分发包必须剔除凭据**（凭据红线：禁打包外传）。
- **分发包清单 = 受管清单 −（`config*.json`、`bridge/config.json`、`machine.json`、tmp/台账/profile/日志）**，`.example` 骨架保留。打 tar 的脚本按此排除，禁直接拿 manifest 全量打包。
- **`machine.json` 需新增进 `sync-manifest.sh` 排除项**（各机档案内容互异，入清单则 md5 比对「不一致必须为 0」铁律每轮必炸、同步推覆互踩档案）——这是对「不动 manifest 脚本」惯例的**显式授权例外**，改动仅加一行 `! -name 'machine.json'`。
- 三层信息分离：**包=纯代码**、**machine.json=本机差异**、**凭据/数据=人工与运行产物**。分发包物理上不可能混入别机信息。

## 3. machine.json（每台电脑「自己的信息」唯一入口）

```json
{
  "accounts": ["C"],
  "panelBind": "0.0.0.0",
  "pages": ["jz1", "l4"],
  "assets": {
    "C": { "port": 9305, "ports": [9305, 9316, 9317, 9318, 9319], "libId": "…", "ebpid": "…" }
  }
}
```

- `accounts`：本机服务的账号集（A/B/C），驱动 `L4_ACCS`、分机锁。多选合法（env `L4_ACCS` 本就支持逗号多值）但向导须提示**多选=主动放弃分机隔离**（方案甲一机一账号）。
- `pages`：**只决定向导生成的启动件开哪些工作窗**（机器C 无 nbwatch 则不含），**不拦截** `/api/page` 对未列页面的 open（不引入新护栏）。
- `assets`：键名**对齐 panel.mjs `L4_CFG[acc]` 实况**——`port`=兜底单口（`panel.mjs:671` `L4_PORTS[acc] || [L4_CFG[acc].port]` 的兜底支）、`ports`=L4 并行 5 口池（缺省=现 `L4_PORTS` 默认值，`ports` 键等价现有 `L4_PORTS` env 覆盖）、`libId`/`ebpid` 从 `L4_CFG` 硬编码迁入。`loadMachine()` 输出**直接喂现有 `L4_CFG`/`L4_PORTS` 结构，池/兜底逻辑零改动**。

**接线收敛（改动面只有一处）**：panel.mjs 现有 `HOST_L4_ACCS` hostname 特判 / `L4_CFG` 常量 / 散落 env 统一走 `loadMachine()`：

优先级 = **env 显式覆盖 > machine.json > hostname 兜底（现状行为）**，现有三机零扰动。

**页面数据源不新增端点（YAGNI 修正）**：jz1/l4 账号单选现读 `/api/l4/state` 回执的 `accs` 字段（jz1.html:1344 / l4.html:1182）——**保留此路、页面零改动**，`accs` 上游改由 `loadMachine()` 供数即可；不新增 `/api/machine`。

## 4. 配置向导 `node runner/setup-machine.mjs`

1. 交互问 2~3 题：账号（A/B/C 多选）、开哪些工作窗、绑定地址 → 写 `machine.json`（schema 校验）。
2. **凭据齐套校验**：按本机账号×平台清单查 `config*.json` **是否存在**（只验存在、不读内容，凭据红线），缺 → 列清单停问，不猜不代填。
3. `ensure-port` 冒烟拉一口，验证 Chrome/profile 可用（拉不起来 = 不带病跑，报原文）。
4. 按档案生成本机启动件（boot-services 桩，取代四端各手维护的一份）。**桩的输入=machine.json 的 `accounts`/`pages`/`panelBind`**；**内容照 `boot-services-c.sh` 现结构**：等网络就绪 → panel（`L1_PROBE_ALLOW=1 PANEL_BIND=<档案值> L4_ACCS=<accounts>`）→ `pages` 所列工作窗逐个有头拉起；**不含常驻口巡检**（端口层仍归 ensure-port 按需拉起）。
5. 起 panel.mjs 19223，输出就绪语。

`--dry`：只生成档案与启动件，不拉口不起服务。

**新机部署收敛为四步**：解压源码包 → 跑向导 → 人工放凭据 → 再跑向导验齐套。`new-machine` skill 手工 SOP 更新为指向向导。

## 5. 与现行铁律衔接

- **四端同步（RULES.md 铁律 5）**：同步集与分发包是**两回事**（见 §2 修正）——同步集照旧含 `config*.json`（自有四机）；`machine.json` **新增进 `sync-manifest.sh` 排除项**（授权例外，一行改动），否则各机档案互异 → md5 不一致铁律每轮必炸。
- **分机锁（L4_ACCS）**：语义不变，来源从「人记 + hostname 特判」变为档案显式值（env 覆盖保留最高优先）。
- **凭据红线（RULES.md §3.1）**：向导只验存在不读内容；包内只有 `.example` 骨架。
- **跑手 exit 纪律（§3.2/3.3）**：向导各步失败原文停问，禁重跑禁改参。

## 6. 护栏（错误处理）

| 情形 | 行为 |
|---|---|
| machine.json 缺失/损坏 | 回退现状 env/hostname 行为 + warn（零扰动） |
| 凭据不齐 | 向导停问列缺失清单 |
| libId/ebpid 缺 | L4 现有缺值停问语义不变 |
| ensure-port 冒烟失败 | 停问报原文，不带病起服务 |
| accounts 含未知值 | 向导 schema 校验拒绝 |

## 7. 测试

1. `node --check` 全部改动件。
2. 向导 `--dry` 在机器C 现状跑，生成档案与当前 env/`L4_CFG`/`L4_PORTS` 常量**逐字段等价回归**。
3. machine.json 删除后 panel.mjs 回退行为回归（hostname 兜底仍出 C）。
4. `/api/l4/state` 的 `accs` 与档案 `accounts` 一致（页面零改动下服务集正确）。
5. 分发包 tar 解包后**不含任何 `config*.json`/`bridge/config.json`/`machine.json`**（凭据红线验收项）。

## 8. 非目标（YAGNI）

- 不做批量书单流程（RULES.md §1：等作者明令）。
- 不做跨机统一凭据分发/加密（凭据人工放，红线不动）。
- 不改 jz1/L4 页面功能语义（只改 `/api/l4/state` `accs` 上游供数，页面与接口契约不变）。
- 不动网关链路文件（gateway.mjs/batch-runner.mjs/report.mjs 禁依赖）。
