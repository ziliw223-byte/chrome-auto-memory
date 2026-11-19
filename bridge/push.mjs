// bridge/push.mjs —— 出站推送 CLI（通道优先级：webhook 群机器人 > 自建应用 message/send）
// 用法：node bridge/push.mjs "要推送的文本"   （可选第二参数=应用通道收件人 userId）
// 纪律：不读不打印 config 内任何凭据字段。
import { createWecom } from "./wecom.mjs";
import { createWebhook } from "./webhook.mjs";
import fs from "node:fs";
import path from "node:path";

const CFG_PATH = path.join(import.meta.dirname, "config.json");

function loadConfig() {
  if (!fs.existsSync(CFG_PATH)) {
    console.error("bridge/config.json 缺失：请从 config.example.json 复制并填入");
    process.exit(2);
  }
  return JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
}

const text = process.argv[2];
if (!text) {
  console.error('用法：node bridge/push.mjs "消息文本" [应用通道收件人userId]');
  process.exit(2);
}

const cfg = loadConfig();
const outboxDir = path.join(import.meta.dirname, "outbox");
const payload = { summary: text.slice(0, 200), fullText: text, name: "push" };

try {
  if (cfg.webhookUrl) {
    await createWebhook(cfg.webhookUrl, { outboxDir }).deliver(payload);
    console.log("已推送 → 企微群机器人(webhook)");
  } else {
    const owner = process.argv[3] || process.env.BRIDGE_OWNER;
    if (!owner) {
      console.error("config 无 webhookUrl 时需收件人：设 BRIDGE_OWNER 或传第二参数");
      process.exit(2);
    }
    await createWecom(cfg, { outboxDir }).deliver(owner, payload);
    console.log(`已推送 → ${owner}（应用消息通道）`);
  }
} catch (e) {
  console.error(`推送失败：${e.message}`);
  process.exit(1);
}
