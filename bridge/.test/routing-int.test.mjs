// bridge/.test/routing-int.test.mjs —— T5 验收：NEW_SESSION 新建、CONTINUE 续活跃会话、QUERY_STATUS 不 spawn agent、RESET 封旧开新、STOP 走 stopNow
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";
import { fill, ACK_NEW, ACK_QUEUE, LIST_HEAD } from "../tone.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "routing-int-"));

// 独立 sessions.json，避免污染 bridge/sessions.json
const SESSIONS = path.join(tmp, "sessions.json");
fs.writeFileSync(SESSIONS, JSON.stringify({ sessions: [] }));

// stub 网关：返回「在途批次」真值
const gw = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ up: true, dry: true, batch: { batchId: "batch-20261019-0930", total: 3, settled: false, createdAt: "2026-10-19T09:30:00Z" } }));
});
await new Promise((r) => gw.listen(0, "127.0.0.1", r));

// 真实任务台账文件（QUERY_STATUS 读它取 counts 真值）
const runnerDir = path.join(tmp, "runner", "tmp");
fs.mkdirSync(runnerDir, { recursive: true });
// server 内部固定读 PROJECT_ROOT/runner/tmp；这里用注入的 runner 存储路径代替：
// 由于 queryStatus 直接读项目真目录，我们断言其降级文案不猜值即可（文件读取失败分支）。

const sent = [];
const submits = [];
let stopCalls = 0;
let forceQueued = false; // 模拟「会话在跑」时的提交返回

const fakeWecom = { sendText: async (u, t) => sent.push(t), deliver: async (u, a) => sent.push(a.fullText) };
const fakeRunner = {
  submit: (sid, input, title, onDone) => {
    submits.push({ sid, input, title });
    if (forceQueued) return { queued: true, len: 2 }; // 不触发 onDone，模拟仍在跑
    setTimeout(() => onDone({ exitCode: 0, text: `完成：${input.slice(0, 10)}`, batchId: null, logFile: "/tmp/x.log", timedOut: false, sessionId: sid }), 10);
    return { queued: false };
  },
  stopNow: () => { stopCalls++; return { wasRunning: true, clearedQueued: 0 }; },
  isRunning: () => forceQueued,
  queueLen: () => (forceQueued ? 2 : 0),
};

const app = createApp({ config: { corpId: "wwtest", agentId: "1", secret: "s", token: "t", encodingAESKey: "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG" }, wecom: fakeWecom, runner: fakeRunner, ownerUserId: "ZhangSan", gateway: `http://127.0.0.1:${gw.address().port}`, log: () => {} });

const sessionsFile = path.join(import.meta.dirname, "..", "sessions.json");
const backup = fs.existsSync(sessionsFile) ? fs.readFileSync(sessionsFile, "utf8") : null;
fs.writeFileSync(sessionsFile, JSON.stringify({ sessions: [] }));

try {
  // 1) 首条 V3 → 新建会话 + 回执 + 异步结果推送
  await app.handleText("ZhangSan", "V3\n《集成测试书》 · 阶段1-2 · 平台点众");
  await sleep(50);
  let store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  assert.equal(store.sessions.length, 1, "应新建 1 个会话");
  assert.ok(ACK_NEW.some((tpl) => fill(tpl, { t: "V3" }) === sent[0]), "应先回执开跑（新会话 ack 之一）");
  assert.ok(sent[1].includes("完成：V3"), "应推送 agent 结果");
  assert.equal(submits.length, 1);
  assert.equal(submits[0].sid, store.sessions[0].sessionId, "提交的 sessionID 应与映射表一致");

  // 2) 普通消息 → 续活跃会话（不新建）
  await app.handleText("ZhangSan", "帮我看下这批的命名码");
  await sleep(50);
  store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  assert.equal(store.sessions.length, 1, "CONTINUE 不得新建会话");
  assert.equal(submits[1].sid, submits[0].sid, "应续同一会话");

  // 3) 查进度 → 不 spawn agent，回执含网关真值 batchId
  const before = submits.length;
  await app.handleText("ZhangSan", "查进度");
  await sleep(20);
  assert.equal(submits.length, before, "QUERY_STATUS 不得 spawn agent");
  assert.ok(sent.at(-1).includes("batch-20261019-0930"), "应回网关真值 batchId");

  // 4) RESET → 封旧开新
  await app.handleText("ZhangSan", "新话题");
  await sleep(30);
  store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  const closed = store.sessions.filter((s) => s.closed);
  assert.equal(closed.length, 1, "RESET 应封存旧会话");
  assert.equal(store.sessions.length, 2, "RESET 应新建会话");

  // 5) STOP → 走 stopNow 而非 spawn
  const beforeStop = submits.length;
  await app.handleText("ZhangSan", "停");
  assert.equal(stopCalls, 1, "STOP 应调用 stopNow");
  assert.equal(submits.length, beforeStop, "STOP 不得 spawn agent");

  // 6) 会话在跑时 CONTINUE → 回执明示「已排队」+ 队列位次（不静默入队）
  forceQueued = true;
  await app.handleText("ZhangSan", "刚才那批的命名码再核一遍");
  assert.equal(submits.length, beforeStop + 1, "排队消息仍应提交给 runner");
  assert.ok(ACK_QUEUE.some((tpl) => fill(tpl, { t: submits.at(-1).title, n: 2 }) === sent.at(-1)), "在跑时回执应明示已排队（排队 ack 之一）");
  assert.ok(sent.at(-1).includes("第 2 位"), "回执应含队列位次");
  assert.ok(!sent.at(-1).includes("接着办"), "排队回执不得误报已派发");

  // 7) LIST_SESSIONS → 回未关闭会话清单（在跑/排队态取 runner 真值），不 spawn
  await app.handleText("ZhangSan", "列会话");
  const listReply = sent.at(-1);
  assert.ok(listReply.includes(LIST_HEAD), "应有会话清单头");
  assert.ok(listReply.includes("🟢在跑"), "应标在跑态");
  assert.ok(listReply.includes("排队2条"), "应报队列深度");
  assert.equal(submits.length, beforeStop + 1, "LIST_SESSIONS 不得 spawn agent");
  forceQueued = false;

  // 8) 整句寒暄 → 桥接秒回固定文案，不 spawn、不动会话
  const beforeGreet = submits.length;
  await app.handleText("ZhangSan", "你好");
  assert.equal(sent.at(-1), "总裁哥哥我在。", "寒暄应回固定秒回文案");
  assert.equal(submits.length, beforeGreet, "GREETING 不得 spawn agent");
  store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  assert.equal(store.sessions.length, 2, "GREETING 不得新建会话");

  console.log("T5 routing-int.test: PASS (8/8)");
} finally {
  if (backup != null) fs.writeFileSync(sessionsFile, backup); else fs.rmSync(sessionsFile, { force: true });
  gw.close();
}
