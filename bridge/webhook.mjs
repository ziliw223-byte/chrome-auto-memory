// bridge/webhook.mjs —— 企微群机器人 webhook 出站推送：无域名、无 IP 白名单要求
// 消息进企微群聊（内部群=企微 App 内可见；含微信联系人的外部群=微信端亦可见）。
// 局限：只出不进；text 上限 2048 字节，超限走「摘要 + 全文落盘」。
import fs from "node:fs";
import path from "node:path";

export const WEBHOOK_MAX_BYTES = 2048; // 群机器人 text 消息上限
export const SUMMARY_THRESHOLD = 1500;

export function byteLen(s) {
  return Buffer.byteLength(String(s), "utf8");
}

/**
 * @param {string} webhookUrl
 * @param {{fetchImpl?:typeof fetch, outboxDir?:string}} [opts]
 */
export function createWebhook(webhookUrl, opts = {}) {
  const doFetch = opts.fetchImpl || fetch;
  const outboxDir = opts.outboxDir || path.join(import.meta.dirname, "outbox");

  async function sendText(text) {
    const content = String(text);
    if (byteLen(content) > WEBHOOK_MAX_BYTES) {
      throw new Error(`消息 ${byteLen(content)}B 超过 webhook ${WEBHOOK_MAX_BYTES}B 上限，拒绝截断发送`);
    }
    const res = await doFetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ msgtype: "text", text: { content } }),
    });
    const data = await res.json();
    if (data.errcode !== 0) throw new Error(`webhook failed: errcode=${data.errcode} errmsg=${data.errmsg}`);
    return data;
  }

  /** 分档投递：短文本直发；长文本发「摘要 + 全文落盘路径」，全文写 outbox。 */
  async function deliver({ summary, fullText, name }) {
    const full = String(fullText);
    if (byteLen(full) <= SUMMARY_THRESHOLD) return sendText(full);
    const ts = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    fs.mkdirSync(outboxDir, { recursive: true });
    const file = path.join(outboxDir, `${ts}-${String(name || "session").replace(/[^\w一-龥-]/g, "_")}.md`);
    fs.writeFileSync(file, full, "utf8");
    const head = String(summary || full.slice(0, 200));
    const tail = `\n\n[全文 ${byteLen(full)}B 已落盘]\n${file}`;
    let msg = head + tail;
    if (byteLen(msg) > WEBHOOK_MAX_BYTES) msg = head.slice(0, 1000) + tail;
    return sendText(msg);
  }

  return { sendText, deliver };
}
