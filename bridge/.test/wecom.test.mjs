// bridge/.test/wecom.test.mjs —— T2 验收：token 缓存 / 短文直发 / 长文摘要落盘 / 超限拒发
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createWecom, byteLen, MSG_MAX_BYTES, SUMMARY_THRESHOLD } from "../wecom.mjs";

const hits = { token: 0, send: 0 };
const sent = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/cgi-bin/gettoken")) {
    hits.token++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ errcode: 0, access_token: `tok-${hits.token}`, expires_in: 7200 }));
    return;
  }
  if (req.url.startsWith("/cgi-bin/message/send")) {
    hits.send++;
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      sent.push({ url: req.url, payload: JSON.parse(body) });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ errcode: 0, errmsg: "ok" }));
    });
    return;
  }
  res.statusCode = 404;
  res.end("{}");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const outboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "wecom-test-"));
const wecom = createWecom({ corpId: "c", agentId: "1000002", secret: "s" }, { baseUrl, outboxDir });

// 1) token 缓存：连取两次只打一次 gettoken
await wecom.getAccessToken();
await wecom.getAccessToken();
assert.equal(hits.token, 1, "token 应缓存，不得重复取");

// 2) 短文直发
await wecom.sendText("ZhangSan", "本批 3/3 全绿");
assert.equal(sent[0].payload.text.content, "本批 3/3 全绿");
assert.equal(sent[0].payload.touser, "ZhangSan");
assert.equal(sent[0].payload.msgtype, "text");
assert.ok(sent[0].url.includes(`access_token=tok-1`), "应带缓存的 token");

// 3) 长文走摘要档：正文落盘 + 消息含摘要与文件路径
const longText = "明细\n".repeat(500); // 远超 1500B
assert.ok(byteLen(longText) > SUMMARY_THRESHOLD);
await wecom.deliver("ZhangSan", { summary: "本批 12/19 成功，7 本待裁决", fullText: longText, name: "batch-20261019-1010" });
const last = sent.at(-1).payload.text.content;
assert.ok(last.includes("12/19"), "长文消息应含摘要");
assert.ok(last.includes(outboxDir), "长文消息应含落盘路径");
const files = fs.readdirSync(outboxDir).filter((f) => f.endsWith(".md"));
assert.equal(files.length, 1, "应落盘一个 md 全文");
assert.equal(fs.readFileSync(path.join(outboxDir, files[0]), "utf8"), longText, "落盘全文应逐字节一致");

// 4) 超限拒发：绝不截断发送
await assert.rejects(() => wecom.sendText("ZhangSan", "字".repeat(900)), /超过 2000B 上限/);
assert.equal(sent.length, 2, "超限消息不得产生任何发送请求");

server.close();
console.log("T2 wecom.test: PASS (4/4)");
