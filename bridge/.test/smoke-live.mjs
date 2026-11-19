// bridge/.test/smoke-live.mjs —— T6 局部冒烟：mock 通道 + 真 opencode 子进程 + stub wecom
// 不碰网关(9100)、不碰跑手：只验证「消息进 → opencode run → 结果解析 → 回执/完成推送」真实链路。
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";

const sessionsFile = path.join(import.meta.dirname, "..", "sessions.json");
const backup = fs.existsSync(sessionsFile) ? fs.readFileSync(sessionsFile, "utf8") : null;
fs.writeFileSync(sessionsFile, JSON.stringify({ sessions: [] }));

const sent = [];
const fakeWecom = { sendText: async (u, t) => sent.push(t), deliver: async (u, a) => sent.push(a.fullText) };

const app = createApp({
  config: { corpId: "wwtest", agentId: "1", secret: "s", token: "t", encodingAESKey: "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG" },
  wecom: fakeWecom,
  ownerUserId: "ZhangSan",
  log: (...a) => console.log("[smoke]", ...a),
});

try {
  console.log("发送消息：只回复两个字「可用」");
  await app.handleText("ZhangSan", "只回复两个字：可用");
  // 等 agent 真实跑完（简单问答，预期 <120s）
  for (let i = 0; i < 240 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 500));

  console.log("--- 回执/推送序列 ---");
  sent.forEach((s, i) => console.log(`[${i}] ${s}`));
  assert.ok(sent[0]?.includes("已派发"), "应有异步回执");
  assert.equal(sent.length, 2, "应有且仅有 回执+完成 两条");
  assert.ok(!sent[1].includes('"type"'), "完成推送应为纯文本而非 JSON 流");

  const store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  assert.equal(store.sessions.length, 1);
  assert.ok(String(store.sessions[0].sessionId).startsWith("ses_"), "映射表应保存真实 ses_ ID");
  assert.equal(store.sessions[0].running, false, "结束后 running 应复位");
  console.log(`T6 smoke-live: PASS (sessionID=${store.sessions[0].sessionId})`);
} finally {
  if (backup != null) fs.writeFileSync(sessionsFile, backup); else fs.rmSync(sessionsFile, { force: true });
}
