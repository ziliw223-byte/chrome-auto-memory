# WeCom Bridge 实现计划

- 日期：2026-10-19
- 依据设计：`docs/superpowers/specs/2026-10-19-wecom-bridge-design.md`
- 总原则：**每个任务先给验收命令，验收不过不进下一步**；全部测试走正式链路（mock 注入路由也是 `bridge/server.mjs` 自带的正式代码，不是手搓旁路）；现有跑手/网关/纪律文件零改动。

---

## T1 项目骨架与凭据占位

**改动**
- 新建 `bridge/`：`server.mjs`、`wecom.mjs`、`run-agent.mjs`、`sessions.json`（初始 `{"sessions":[]}`）、`outbox/.gitkeep`
- 新建 `bridge/config.example.json`（字段模板：`corpId` / `agentId` / `secret` / `token` / `encodingAESKey`，全部留空串）
- `bridge/config.json` 由作者手工从 example 复制填入真实值，**代码与文档禁读禁打印**（与 `runner/config*.json` 同纪律）

**验收**
```bash
node --check bridge/server.mjs && node --check bridge/wecom.mjs && node --check bridge/run-agent.mjs
ls bridge/config.example.json
```

---

## T2 wecom.mjs：token 缓存 + 发消息 + 长文分档

**实现**
- `getAccessToken()`：`GET https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=&corpsecret=`，缓存于内存（过期前 300s 刷新），失败重取一次
- `sendText(userId, text)`：`POST /cgi-bin/message/send`；`>1500` 字节走**摘要档**：调用方传入摘要文本 + 全文写 `bridge/outbox/<时间戳>-<会话>.md`，消息附文件路径
- 超过单条 2000 字节直接拒绝发送并报错（禁止截断后当完整报表发——守红线 2「禁编造数据」，截断即失真）

**验收**（不依赖真实企微，用本地 stub 服务器替换 baseUrl）
```bash
node bridge/.test/wecom.test.mjs   # 断言：缓存命中不重复取 token；短文直发；长文走摘要+落盘；超限报错
```

---

## T3 server.mjs：回调验证 + 解密 + 幂等 + 路由 + mock 注入

**实现**
- 企微加解密（标准算法）：`AES-256-CBC`，key=`Base64Decode(encodingAESKey+"=")`，iv=key[0:16]；密文结构 `random(16B) + msgLen(4B, network order) + content`，Base64 包裹
- 签名校验：`sha1(sort(token, timestamp, nonce, encrypt))`
- `GET /callback`：解密 `echostr` 原样回显（URL 验证）
- `POST /callback`：验签 → 解密 → 按 `MsgId`（事件类按 `FromUserName+CreateTime`）LRU 去重 → 按 §5 路由表分发（本任务只落「路由判定」函数，接 T4/T5 执行器）
- 路由判定（纯函数，可单测）：含 `V3`/书单/新批次→`NEW_SESSION`；查进度/状态→`QUERY_STATUS`；停/stop/打断→`STOP`；新话题/重置→`RESET`；其余→`CONTINUE`
- `BRIDGE_MOCK=1` 时额外挂 `/mock/callback`（投递已解密消息体；非 mock 模式该路由不存在）
- 监听 `127.0.0.1:9300`

**验收**
```bash
node bridge/.test/crypto.test.mjs   # 用企微官方样例向量验证加解密往返 + 签名
node bridge/.test/routing.test.mjs  # 路由判定表逐行断言（含「停」优先于 CONTINUE）
BRIDGE_MOCK=1 node bridge/server.mjs & curl -s -X POST 127.0.0.1:9300/mock/callback -d '{"text":"V3 《测试书》 · 阶段1-2 · 平台点众"}'   # 返回 NEW_SESSION
```

---

## T4 run-agent.mjs：起 opencode 会话 + 看门狗 + 结果提取

**实现**
- `runOnce({sessionID, input, title})`：`spawn("opencode", ["run","-s",sessionID,"--format","json","--auto","--title",title,"-"], {cwd: 项目根, stdio:["pipe","pipe","pipe"]})`，input 走 stdin（避免命令行注入与长度限制）
- 解析 stdout JSON 取最终 assistant 文本；stderr 全量落 `bridge/outbox/<时间戳>-agent.log`
- 看门狗：默认 60min（`BRIDGE_AGENT_TIMEOUT` 可调）超时 SIGTERM → 10s 后 SIGKILL
- `batchId` 回填：尽力从最终文本正则 `batch-\d{8}-\d{4}` 提取，写入 `sessions.json`；提取不到留空（查进度仍以网关为真源）
- **同会话串行队列**：`sessions.json` 每条带 `running` 标志，`running=true` 时普通消息入 FIFO 队列；`STOP` 例外立即处理
- `STOP` 执行序：先向该会话 `runOnce("停")`，**30s 宽限**后进程仍存活才 kill

**验收**
```bash
node bridge/.test/agent.test.mjs   # stub opencode：正常返回/超时被杀/STOP 宽限后 kill/并发消息排队 四个断言
```

---

## T5 server.mjs 接线执行器：会话映射 + 查进度直读网关

**实现**
- `sessions.json` 读写（原子写：临时文件 + rename）
- `NEW_SESSION`/`RESET`：生成新 sessionID（用 `opencode run -s` 「不存在则创建」语义，ID 由 bridge 生成 UUID 并落映射）
- `CONTINUE`：续映射中活跃会话；无活跃会话则自动新建
- `QUERY_STATUS`：不起 agent，`GET http://127.0.0.1:9100/health` 取 `batch` 字段；有在途批再读 `runner/tmp/gw-tasks-<batchId>.json` 摘要回作者；`settled=true`/无批 → 回「无在途批次」
- 回执：收到消息 3s 内先回「已派发 · 会话 <标题>」（`QUERY_STATUS`/`STOP` 直接返回结果，无回执）

**验收**
```bash
node bridge/.test/routing-int.test.mjs   # mock 网关(本地 stub 9100) + stub opencode，断言：V3 新开会话、查进度不 spawn agent、无活跃会话时自动新建
```

---

## T6 GW_DRY 冒烟（真 agent，零写入）

**步骤**
1. `GW_DRY=1` 起网关（已有设施，不改动）
2. `BRIDGE_MOCK=1` 起 bridge
3. mock 注入一条真实书单（V3 关键字 + 单本、`平台点众`）
4. **观察并记录**：agent 在非交互 `--auto` 模式下是否正常派发 `batch-runner` 子代理（设计 §10 第 2 步的前置风险点）

**验收**：mock 通道收到「已派发」回执 + 完成推送；`sessions.json` 出现新会话条目；agent 输出含 batchId 或明确的停问文本；全程 exit 0。

---

## T7 隧道 + 企微后台 + launchd 常驻

**改动**
- `cloudflared tunnel --url http://127.0.0.1:9300` 拿 HTTPS 域名（作者需 Cloudflare 账号）
- 企微后台：自建应用 → 接收消息 URL 填 `https://<域名>/callback`，配 token/AESKey（与 `bridge/config.json` 一致），保存触发 URL 验证（T3 的 GET 逻辑）
- `bridge/com.wecom-bridge.plist` + `com.wecom-bridge-tunnel.plist`：`KeepAlive=true`，`RunAtLoad=true`，装入 `~/Library/LaunchAgents/`

**验收**
```bash
launchctl list | grep wecom-bridge          # 两个常驻项在列
curl -s "https://<域名>/callback?msg_signature=…&timestamp=…&nonce=…&echostr=…"   # 回显明文（企微后台保存成功的等价验证）
kill -9 <bridge pid> ; sleep 5 ; launchctl list | grep wecom-bridge               # 自动重启
```

---

## T8 真机端到端 + 故障注入

| 场景 | 操作 | 期望 |
|---|---|---|
| 查询 | 微信发「查进度」 | 秒级回「无在途批次」或真实 batch 摘要（真值来自网关） |
| 全链 | 微信发 V3 单本 dry/真批 | 「已派发」回执 → 完成推送（真批时附报表摘要+outbox 路径） |
| 停机 | 跑批中发「停」 | 30s 内回执定位；agent 停手或进程被兜底 kill |
| 隧道故障 | kill cloudflared | 微信发消息无响应；launchd 5s 内重拉；本机跑手不受影响 |
| agent 崩溃 | run 中途 kill opencode | 推「agent 启动失败/中断」+ 日志路径 |
| 重推幂等 | 同一 msgid 重复 POST | 第二次被去重，不触发第二次派批 |

**验收**：六个场景全部符合期望；记录一份端到端观察日志到 `bridge/outbox/`。

---

## 风险与回滚

- **最大风险点（T6 提前暴露）**：`opencode run --auto` 非交互下子代理派发是否正常 —— 若异常，退路是 bridge 侧改用 OpenCode SDK 的 server 会话 API（设计不变，仅 T4 实现替换）
- **回滚**：`launchctl unload` 两个 plist 即完全卸载入口层；`bridge/` 整目录可删，项目其余部分从未被改动
- **凭据纪律**：`bridge/config.json` 不进任何文档/日志/测试断言；`config.example.json` 只留空串
