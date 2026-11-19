// bridge/.test/tone-preview.mjs —— 回执语气预览（2026-10-23 作者令验收用）
//
// 走 feishu.mjs 的 handleText 本体（真实路由/授权/会话/清理逻辑全在跑），
// 只把飞书 client 换成内存捕获器 → 零网络、零打扰，纯看文案。
// 用法：node .test/tone-preview.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createFeishuApp } from "../feishu.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 独立 sessions.json（备份/恢复真实文件，防污染）
const sessionsFile = path.join(import.meta.dirname, "..", "sessions.json");
const backup = fs.existsSync(sessionsFile) ? fs.readFileSync(sessionsFile, "utf8") : null;
fs.writeFileSync(sessionsFile, JSON.stringify({ sessions: [] }));

const cfgPath = path.join(import.meta.dirname, "..", "config.json");
const cfgBackup = fs.readFileSync(cfgPath, "utf8");
const baseCfg = { ...JSON.parse(cfgBackup), feishuAppId: "cli_test", feishuAppSecret: "test_secret", feishuOwnerOpenId: "ou_preview_owner", feishuAuthOpenIds: [] };
fs.writeFileSync(cfgPath, JSON.stringify(baseCfg, null, 2));

const sent = [];
const fakeClient = { im: { message: { create: async ({ data }) => sent.push(JSON.parse(data.content).text) } } };

let queued = false;
let failMode = false;
const fakeRunner = {
  submit: (sid, input, title, onDone) => {
    if (queued) return { queued: true, len: 2 };
    setTimeout(() => {
      if (failMode) onDone({ exitCode: 7, text: "l4:exit1:API路径失败: 商品前缀撞名，停问作者", batchId: "batch-20261023-1130", logFile: "/Users/wangzili/Library/Logs/agent-2026-10-23.log", timedOut: false, sessionId: sid });
      else onDone({ exitCode: 0, text: "✅ 校验通过 batchId=batch-20261023-1130 共 8 本", batchId: "batch-20261023-1130", logFile: "/Users/wangzili/Library/Logs/agent.log", timedOut: false, sessionId: sid });
    }, 10);
    return { queued: false };
  },
  stopNow: () => ({ wasRunning: true, clearedQueued: 2 }),
  isRunning: () => queued,
  queueLen: () => (queued ? 2 : 0),
};

const app = createFeishuApp({ config: baseCfg, client: fakeClient, runner: fakeRunner, gateway: "http://127.0.0.1:1", log: () => {} });

function show(label, text) {
  console.log(`\n【${label}】`);
  console.log("  " + String(text).replace(/\n/g, "\n  "));
}

try {
  // 1) 新会话开跑
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "V3\n《弟弟升学宴那天，我死在了休息室》 · 平台点众 · 账号B · 一类");
  await sleep(40);
  show("新会话 ack", sent[0]);
  show("跑完回执（成功）", sent[1]);

  // 2) 排队
  queued = true;
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "再核一遍命名码");
  show("排队 ack（第 2 位）", sent[0]);
  queued = false;

  // 3) 失败回执（硬信息：退出码 7 / batchId / 日志路径）
  failMode = true;
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "重跑一下那本撞名的");
  await sleep(40);
  show("跑完回执（失败）", sent[0] + "\n" + sent[1]);
  failMode = false;

  // 4) 停
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "停");
  show("停止回执", sent[0]);

  // 5) 查进度（网关不可达 → 降级文案）
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "查进度");
  show("查进度（网关不可达）", sent[0]);

  // 6) 会话列表
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "列会话");
  show("会话列表", sent[0]);

  // 7) 清上下文（纯路由 → 不烧 agent）
  sent.length = 0;
  const before = sent.length;
  await app.handleText("oc_1", "ou_preview_owner", "清理上下文");
  show("清上下文（纯路由，不 spawn agent）", sent[0]);

  // 8) 清上下文 + 带任务
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "重置 《新书测试》 平台点众");
  await sleep(40);
  show("清上下文 + 带任务（残余交给 agent）", sent[0]);

  // 9) 寒暄（作者明令一字不改）
  sent.length = 0;
  await app.handleText("oc_1", "ou_preview_owner", "你好");
  show("寒暄（作者明令，一字不改）", sent[0]);

  // 10) 未授权拒绝
  sent.length = 0;
  await app.handleText("oc_1", "ou_stranger_xxx", "帮我跑本书");
  show("未授权拒绝（身份码保留）", sent[0]);
  show("上报 owner", sent[1]);
} finally {
  if (backup != null) fs.writeFileSync(sessionsFile, backup); else fs.rmSync(sessionsFile, { force: true });
  fs.writeFileSync(cfgPath, cfgBackup);
  console.log("\n（sessions.json 与 config.json 已还原）");
}
