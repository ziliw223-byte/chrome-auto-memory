# configs.example · 凭据需求清单（文件名级骨架）

> ⛔ 凭据红线：`runner/config*.json` 内容禁读、禁打印、禁入任何分发包/文档。
> 本清单只列**文件名**，帮助你核对哪些凭据文件需要人工放入 `runner/`。
> 齐套性校验：`node runner/setup-machine.mjs --check`（只验存在，不读内容）。

## 按平台 × 账号（A=基础名 / B=`-b` 后缀 / C=`-c` 后缀；命中任一候选即算齐）

| 平台 | 候选文件名（按账号） |
|---|---|
| 点众 | `config-dz.json` / `config-dz-b.json` / `config-dz-c.json` |
| 七猫 | `config-qimao.json` / `config-qimao-b.json` / `config-qimao-c.json` |
| 知乎 | `config-zhihu.json` / `config-zhihu-b.json` / `config-zhihu-c.json` |
| 番茄 | `config-fanqie.json` / `config-fanqie-b.json` / `config-fanqie-c.json` |
| 边锋 | `config-sweety.json`（A/B 共用）/ `config-sweety-c.json` |
| 九州 | `config-jz.json`（平台级；A/B/C 共用） |
| 创量（L4） | `config-mobgi.json` / `config-mobgi-b.json` / `config-mobgi-c.json` |
| 巨量（L2） | `config-ocean.json` / `config-ocean-b.json` / `config-ocean-c.json` / `config-ocean-t1.json` / `config-ocean-t1-b.json` |

## 通用（按需）

`config.json` / `config-b.json` / `config-c.json` / `config-report.json` / `config-tt.json` / `config-central.json`、`bridge/config.json`

## 放置方式

凭据由人工放入（向导不代填、不下载）。放入后跑 `node runner/setup-machine.mjs --check` 复验齐套。
