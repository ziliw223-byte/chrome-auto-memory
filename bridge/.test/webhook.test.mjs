// bridge/.test/webhook.test.mjs —— webhook 通道验收：短文直发 / 长文摘要+落盘 / 超限拒发 / errcode 非 0 报错
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createWebhook, byteLen, WEBHOOK_MAX_BYTES } from "../webhook.mjs";

const sent = [];
const fetchImpl = async (url, init) => {
  const body = JSON.parse(init.body);
  sent.push({ url, body });
  return { json: async () => ({ errcode: sent.length === 99 ? 93000 : 0, errmsg: "ok" }) };
};

const outboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "wh-test-"));
const wh = createWebhook("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test", { fetchImpl, outboxDir });

// 1) 短文直发
await wh.deliver({ summary: "x", fullText: "本批 3/3 全绿", name: "t" });
assert.equal(sent[0].body.msgtype, "text");
assert.equal(sent[0].body.text.content, "本批 3/3 全绿");

// 2) 长文：摘要+落盘
const longText = "明细行\n".repeat(400);
assert.ok(byteLen(longText) > 1500);
await wh.deliver({ summary: "12/19 成功", fullText: longText, name: "batch-20261019-1010" });
const m = sent[1].body.text.content;
assert.ok(m.includes("12/19") && m.includes(outboxDir));
const files = fs.readdirSync(outboxDir).filter((f) => f.endsWith(".md"));
assert.equal(files.length, 1);
assert.equal(fs.readFileSync(path.join(outboxDir, files[0]), "utf8"), longText);

// 3) 超限拒发
await assert.rejects(() => wh.sendText("字".repeat(1200)), /超过 webhook 2048B 上限/);
assert.equal(sent.length, 2, "超限不得产生请求");

// 4) errcode 非 0 抛错
const wh2 = createWebhook("https://example/hook", { fetchImpl: async () => ({ json: async () => ({ errcode: 93000, errmsg: "keyword required" }) }) });
await assert.rejects(() => wh2.sendText("hi"), /errcode=93000/);

console.log("webhook.test: PASS (4/4)");
