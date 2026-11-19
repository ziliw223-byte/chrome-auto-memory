// bridge/wecom.mjs —— 企业微信 API 封装：access_token 缓存 / 发应用消息 / 长文分档落盘
// 纪律：config.json 内任何凭据字段禁读内容、禁打印、禁写入任何文档（与 runner/config*.json 同规）。
import fs from "node:fs";
import path from "node:path";

export const MSG_MAX_BYTES = 2000; // 企微应用消息正文硬上限（超过会被截断/拒发）
export const SUMMARY_THRESHOLD = 1500; // 超过此长度走「摘要 + 全文落盘」

export function byteLen(s) {
  return Buffer.byteLength(String(s), "utf8");
}

// 企微主动推送的 access_token 失效错误码（仅这几种允许重取重试一次）
const TOKEN_INVALID_CODES = new Set([40014, 42001, 40001]);

/**
 * @param {{corpId:string, agentId:string, secret:string}} config
 * @param {{baseUrl?:string, fetchImpl?:typeof fetch, outboxDir?:string, now?:()=>number}} [opts]
 */
export function createWecom(config, opts = {}) {
  const baseUrl = (opts.baseUrl || "https://qyapi.weixin.qq.com").replace(/\/$/, "");
  const doFetch = opts.fetchImpl || fetch;
  const outboxDir = opts.outboxDir || path.join(import.meta.dirname, "outbox");
  const now = opts.now || Date.now;

  let tokenCache = null; // {token, expiresAt}

  async function getAccessToken(force = false) {
    if (!force && tokenCache && now() < tokenCache.expiresAt - 300_000) return tokenCache.token;
    const url = `${baseUrl}/cgi-bin/gettoken?corpid=${encodeURIComponent(config.corpId)}&corpsecret=${encodeURIComponent(config.secret)}`;
    const res = await doFetch(url);
    const data = await res.json();
    if (data.errcode !== 0) throw new Error(`gettoken failed: errcode=${data.errcode}`);
    tokenCache = { token: data.access_token, expiresAt: now() + data.expires_in * 1000 };
    return tokenCache.token;
  }

  async function rawSend(payload, retried = false) {
    const token = await getAccessToken(retried);
    const res = await doFetch(`${baseUrl}/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.errcode !== 0) {
      if (!retried && TOKEN_INVALID_CODES.has(data.errcode)) return rawSend(payload, true); // token 失效：强刷重试一次
      throw new Error(`message/send failed: errcode=${data.errcode} errmsg=${data.errmsg}`);
    }
    return data;
  }

  /** 发送纯文本。超 2000 字节直接抛错——截断即失真，守红线「禁编造数据」。 */
  async function sendText(userId, text) {
    const content = String(text);
    if (byteLen(content) > MSG_MAX_BYTES) {
      throw new Error(`消息 ${byteLen(content)}B 超过 ${MSG_MAX_BYTES}B 上限，拒绝截断发送`);
    }
    return rawSend({
      touser: userId,
      agentid: Number(config.agentId),
      msgtype: "text",
      text: { content },
    });
  }

  /**
   * 分档投递：短文本直发；长文本发「摘要 + 全文落盘路径」，全文写 outbox。
   * @param {string} userId
   * @param {{summary:string, fullText:string, name:string}} arg
   */
  async function deliver(userId, { summary, fullText, name }) {
    const full = String(fullText);
    if (byteLen(full) <= SUMMARY_THRESHOLD) return sendText(userId, full);
    const ts = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    fs.mkdirSync(outboxDir, { recursive: true });
    const file = path.join(outboxDir, `${ts}-${String(name || "session").replace(/[^\w一-龥-]/g, "_")}.md`);
    fs.writeFileSync(file, full, "utf8");
    const head = String(summary || full.slice(0, 200));
    const tail = `\n\n[全文 ${byteLen(full)}B 已落盘]\n${file}`;
    let msg = head + tail;
    if (byteLen(msg) > MSG_MAX_BYTES) msg = head.slice(0, 800) + tail; // 摘要过长时只留头部，仍附全文路径
    return sendText(userId, msg);
  }

  return { getAccessToken, sendText, deliver };
}
