// bridge/.test/feishu.test.mjs —— feishu 通道验收：owner 门禁 / 新建会话 / 查进度不 spawn / STOP / 非 owner 拒绝
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createFeishuApp } from "../feishu.mjs";
import { fill, ACK_NEW, ACK_QUEUE, LIST_HEAD, AUTH_REJECT, STATUS_DOWN } from "../tone.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "feishu-test-"));

// 独立 sessions.json（server.mjs 的 SESSIONS_PATH 是模块常量 → 用真实文件备份/恢复法同 routing-int）
const sessionsFile = path.join(import.meta.dirname, "..", "sessions.json");
const backup = fs.existsSync(sessionsFile) ? fs.readFileSync(sessionsFile, "utf8") : null;
fs.writeFileSync(sessionsFile, JSON.stringify({ sessions: [] }));

// stub config（无 owner → 首个发言人被采纳）
// feishuAuthOpenIds 显式置空：baseCfg 继承自真实 config.json，若其已有授权名单，
// 代码的「追加」语义会让下方 deepEqual 必挂。测试不得依赖真实凭据文件状态（2026-10-23 修）。
const cfgPath = path.join(import.meta.dirname, "..", "config.json");
const cfgBackup = fs.readFileSync(cfgPath, "utf8");
const baseCfg = { ...JSON.parse(cfgBackup), feishuAppId: "cli_test", feishuAppSecret: "test_secret", feishuOwnerOpenId: "", feishuAuthOpenIds: [] };
fs.writeFileSync(cfgPath, JSON.stringify(baseCfg, null, 2));

const sent = [];
const fakeClient = { im: { message: { create: async ({ data }) => sent.push(JSON.parse(data.content).text) } } };
const submits = [];
let stopCalls = 0;
let forceQueued = false;
const fakeRunner = {
  submit: (sid, input, title, onDone) => {
    submits.push({ sid, input, title });
    if (forceQueued) return { queued: true, len: 1 };
    setTimeout(() => onDone({ exitCode: 0, text: "完成", batchId: null, logFile: "/tmp/x.log", timedOut: false, sessionId: sid }), 5);
    return { queued: false };
  },
  stopNow: () => { stopCalls++; return { wasRunning: true, clearedQueued: 0 }; },
  isRunning: () => forceQueued,
  queueLen: () => (forceQueued ? 1 : 0),
};

// owner 门禁用的 config：注入空 owner，验证「首个发言人被采纳」路径
const app2 = createFeishuApp({ config: { ...baseCfg, feishuOwnerOpenId: "" }, client: fakeClient, runner: fakeRunner, gateway: "http://127.0.0.1:1", log: () => {} });

try {
  // 1) 首个发言人被采纳为 owner
  await app2.handleText("oc_1", "ou_author", "V3\n《飞书测试书》 · 阶段1-2 · 平台点众");
  await sleep(30);
  assert.equal(submits.length, 1, "owner 消息应派发");
  assert.ok(ACK_NEW.some((tpl) => fill(tpl, { t: "V3" }) === sent[0]), "应有回执（新会话 ack 之一）");
  const patched = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  assert.equal(patched.feishuOwnerOpenId, "ou_author", "首个发言人应回写 config");

  // 2) 非 owner 拒绝
  await app2.handleText("oc_1", "ou_hacker", "V3\n《恶意书》");
  assert.equal(submits.length, 1, "非 owner 不得派发");
  assert.equal(sent.at(-1), fill(AUTH_REJECT, { oid: "ou_hacker" }), "应拒绝并带其身份码");

  // 3) owner 查进度不 spawn（网关不可达 → 降级文案，不猜值）
  await app2.handleText("oc_1", "ou_author", "查进度");
  assert.equal(submits.length, 1, "QUERY_STATUS 不得 spawn");
  assert.ok(STATUS_DOWN.some((tpl) => sent.at(-1).includes(tpl)), "网关不可达应回降级文案");

  // 4) owner STOP 走 stopNow
  await app2.handleText("oc_1", "ou_author", "停");
  assert.equal(stopCalls, 1);

  // 5) 普通消息续会话（不新建）
  await app2.handleText("oc_1", "ou_author", "继续看命名码");
  await sleep(20);
  let store = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
  assert.equal(store.sessions.length, 1, "CONTINUE 不得新建会话");
  assert.equal(submits.at(-1).sid, submits[0].sid, "应续同一会话");

  // 6) 在跑时追问 → 回执明示「已排队」+ 位次
  forceQueued = true;
  await app2.handleText("oc_1", "ou_author", "再核一遍命名码");
  assert.ok(ACK_QUEUE.some((tpl) => fill(tpl, { t: submits.at(-1).title, n: 1 }) === sent.at(-1)), "排队回执应明示");

  // 7) LIST_SESSIONS → 清单含在跑态，不 spawn
  const before7 = submits.length;
  await app2.handleText("oc_1", "ou_author", "会话列表");
  assert.ok(sent.at(-1).includes(LIST_HEAD), "应有清单头");
  assert.ok(sent.at(-1).includes("🟢在跑"), "应标在跑态");
  assert.equal(submits.length, before7, "LIST_SESSIONS 不得 spawn");
  forceQueued = false;

  // 8) 整句寒暄 → 秒回固定文案，不 spawn
  await app2.handleText("oc_1", "ou_author", "你好");
  assert.equal(sent.at(-1), "总裁哥哥我在。", "寒暄应回固定秒回文案");
  assert.equal(submits.length, before7, "GREETING 不得 spawn");

  // 9) 授权机制：陌生人被拒 + 身份码上报 owner；owner 授权后放行；取消后再次被拒
  await app2.handleText("oc_1", "ou_stranger", "V3\n《陌生人的书》");
  assert.equal(sent.at(-1), fill(AUTH_REJECT, { oid: "ou_stranger" }), "陌生人应被拒且带其身份码");
  assert.ok(sent.some((s) => s.includes("⚠️") && s.includes("ou_stranger")), "应向 owner 上报陌生人身份码");
  assert.equal(submits.length, before7, "陌生人不得派发");

  // 非 owner 尝试授权 → 拒绝
  await app2.handleText("oc_1", "ou_stranger", "授权 ou_stranger");
  assert.ok(sent.at(-1).includes("仅限作者本人"), "非 owner 不得执行授权管理");

  // owner 授权 → 写回 config；陌生人再发 → 放行派发
  await app2.handleText("oc_1", "ou_author", "授权 ou_stranger");
  assert.ok(sent.at(-1).includes("已授权 ou_stranger"), "owner 授权应回执");
  const cfgAfterAuth = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  assert.deepEqual(cfgAfterAuth.feishuAuthOpenIds, ["ou_stranger"], "授权名单应写回 config");
  await app2.handleText("oc_1", "ou_stranger", "继续帮我看书");
  await sleep(20);
  assert.equal(submits.length, before7 + 1, "授权后陌生人应可派发");
  assert.equal(submits.at(-1).sid, submits[0].sid, "授权用户续同一会话");

  // 授权列表
  await app2.handleText("oc_1", "ou_author", "授权列表");
  assert.ok(sent.at(-1).includes("ou_stranger") && sent.at(-1).includes("授权名单"), "授权列表应含名单");

  // 取消授权 → 再发被拒
  await app2.handleText("oc_1", "ou_author", "取消授权 ou_stranger");
  assert.ok(sent.at(-1).includes("已收回"), "取消授权应回执");
  await app2.handleText("oc_1", "ou_stranger", "再发一条");
  assert.equal(sent.at(-1), fill(AUTH_REJECT, { oid: "ou_stranger" }), "取消后应再次被拒");

  console.log("feishu.test: PASS (9/9)");
} finally {
  if (backup != null) fs.writeFileSync(sessionsFile, backup); else fs.rmSync(sessionsFile, { force: true });
  fs.writeFileSync(cfgPath, cfgBackup);
}
