# 工作流执行后端

在仓库根目录安装依赖并执行模拟测试。

```sh
npm ci --prefix workflow/server
node --test workflow/server/workflow-executor.test.mjs
```

首次部署需要重启现有 Panel。执行环境沿用现有端口、账号和浏览器配置。以下是默认端口的启动示例。

```sh
L1_PROBE_ALLOW=1 node runner/panel/panel.mjs 19223
```

## HTTP

| Method | 路径 | 请求与响应 |
| --- | --- | --- |
| POST | `/api/workflow/runs` | JSON `{nodes, edges, tiers, books, concurrency, confirmReal: true}`。返回 202 与运行快照，含运行 `id` |
| GET | `/api/workflow/runs/:id` | 当前快照 |
| GET | `/api/workflow/runs/:id/events` | SSE 事件名 `workflow`。首次连接发当前快照，之后推送变化。运行终态时关闭流，重连可读最新快照 |
| GET | `/api/workflow/runs/:id/results` | 已完成节点的 `nodeId, tier, book, outputs`。九州会话引用供后端连线使用 |
| POST | `/api/workflow/runs/:id/retry` | JSON `{confirmReal:true,nodeId?}` 重试现有图，也可一并提交完整的新图和批量输入。指定 `nodeId` 会重试该分支，复用成功的上游及同行结果 |
| POST | `/api/workflow/runs/:id/continue` | JSON `{token,confirmReal:true}`，人工扫码后继续验证。传 `{token,cancel:true}` 跳过当前人工步骤 |

`nodes` 使用画布的 `id` 与 `data.kind`，可带 `data.config`。边使用 `source,sourceHandle,target,targetHandle`。位置、视口等不参与执行。投放档以 `{acc,chain,id}` 传入。书单支持书名字符串或 `{book,id}`；书籍 ID 仍受平台支持范围限制。请求内按投放档和书单去重，再按两者笛卡尔积执行。

快照中的 `nodes` 包含 `total,succeeded,failed,skipped,cached,waiting`。等待扫码的快照可包含 `waiting` 项和继续用的 token。九州复用所选投放档的独立会话窗口，缺少已保存身份锚或会话引用时，需先在原账户档完成登录并保存。人工等待过期后结束该步骤。普通并发数为 1–8，九州跨运行串行，已知复用浏览器的任务也按资源串行。

成功输出按本次运行、节点、档位和书目缓存。节点配置、连线或上游输出变化时重新执行受影响的节点。超时或保存事实待核对的任务在原运行中拒绝重放。运行快照和缓存暂存在 Panel 进程内，重启后清空。创量已有恢复记录由原 L4 持久化逻辑管理。

生产入口对接九个小说平台的 L1、巨量入库与回查、创量保存策略。L4 归档节点收集策略回执。预览画布仍使用前端预演，L8 自动跟投和广告自动提交未通过本执行器触发。
