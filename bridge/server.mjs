// bridge/server.mjs —— 企业微信回调接入：URL 验证 / 验签解密 / msgid 幂等 / 关键词路由 / 执行器接线
// 纪律：bridge 不复刻、不解释、不发明任何跑手流程；查进度永远以网关(9100)为真源；凭据禁读禁打印。
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createWecom } from "./wecom.mjs";
import { createRunner } from "./run-agent.mjs";
import {
  say, fill, pick,
  LIST_EMPTY, LIST_HEAD, STATUS_DOWN, STATUS_IDLE, STATUS_BATCH,
  STOP_NOTHING, STOP_RUNNING, STOP_IDLE_QUEUED,
  DONE_OK, DONE_TIMEOUT, DONE_FAIL,
  ACK_NEW, ACK_QUEUE, ACK_CONTINUE,
} from "./tone.mjs";

const PROJECT_ROOT = path.join(import.meta.dirname, "..");
const CFG_PATH = path.join(import.meta.dirname, "config.json");
const SESSIONS_PATH = path.join(import.meta.dirname, "sessions.json");
const PORT = Number(process.env.BRIDGE_PORT || 9300);
const MOCK = process.env.BRIDGE_MOCK === "1";

// ───────────────────────── 企微加解密（标准算法） ─────────────────────────
// key = Base64Decode(encodingAESKey + "=")，32B；iv = key[0:16]；块长按 32B 手工 PKCS7
function aesKey(encodingAESKey) {
  return Buffer.from(encodingAESKey + "=", "base64"); // 43B encodingAESKey + "=" → 32B key
}

function pkcs7Pad(buf, block = 32) {
  const amount = block - (buf.length % block);
  return Buffer.concat([buf, Buffer.alloc(amount, amount)]);
}
function pkcs7Unpad(buf, block = 32) {
  const pad = buf.at(-1);
  if (pad < 1 || pad > block || pad > buf.length) throw new Error("bad pkcs7 padding");
  return buf.subarray(0, buf.length - pad);
}

export function encryptWeCom(plaintext, encodingAESKey, receiveId) {
  const key = aesKey(encodingAESKey);
  const iv = key.subarray(0, 16);
  // 协议：密文明文 = random(16B) + len(4B) + content + receiveId
  const content = Buffer.concat([Buffer.from(plaintext, "utf8"), Buffer.from(receiveId || "", "utf8")]);
  const raw = Buffer.concat([crypto.randomBytes(16), (() => { const l = Buffer.alloc(4); l.writeUInt32BE(Buffer.byteLength(plaintext, "utf8")); return l; })(), content]);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(pkcs7Pad(raw)), cipher.final()]);
  return enc.toString("base64");
}

export function decryptWeCom(cipherB64, encodingAESKey, receiveId) {
  const key = aesKey(encodingAESKey);
  const iv = key.subarray(0, 16);
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  decipher.setAutoPadding(false);
  const raw = pkcs7Unpad(Buffer.concat([decipher.update(Buffer.from(cipherB64, "base64")), decipher.final()]));
  const len = raw.readUInt32BE(16);
  const content = raw.subarray(20, 20 + len).toString("utf8");
  // 尾部 16B 为 receiveId（corpId/agent），校验可防跨应用串扰
  const tail = raw.subarray(20 + len).toString("utf8");
  if (receiveId && tail && tail !== receiveId) throw new Error("receiveId mismatch");
  return content;
}

export function verifyWeComSignature(token, timestamp, nonce, encrypt, signature) {
  const hash = crypto.createHash("sha1").update([token, timestamp, nonce, encrypt].sort().join("")).digest("hex");
  return hash === signature;
}

// ───────────────────────── XML 解析（仅企微回调所需最小集） ─────────────────────────
function xmlToObj(xml) {
  const obj = {};
  for (const m of xml.matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) obj[m[1]] = m[2];
  return obj;
}

// 整句寒暄的秒回文案（2026-10-19 作者令：第一句话不要开工仪式感，要「总裁哥哥我在」）
// 2026-10-23 作者定调「加幽默可爱撒娇」时明确此条**仍一字不改**（作者钦定文案）。
export const GREETING_REPLY = "总裁哥哥我在。";

// ───────────────────────── 路由判定（纯函数，供 T3 单测逐行断言） ─────────────────────────
const STOP_WORDS = new Set(["停", "停止", "停手", "stop", "STOP", "打断", "别跑了"]);
const GREETING_WORDS = new Set(["你好", "您好", "在吗", "在么", "在不在", "hello", "hi", "嗨", "哈喽", "Hello", "Hi", "HELLO"]);
const NEW_WORDS = /V3|v3|书单|新批次|新会话|新对话/;
const QUERY_WORDS = /查进度|进度|状态|跑到哪|怎么样了/;
// 2026-10-23 作者令「群里机器人的上下文如何清理」：扩清上下文词表（原只有 新话题|重置|换个话题）
const RESET_WORDS = /新话题|重置|换个话题|清理上下文|清空上下文|清上下文|清理记忆|清空记忆|忘记之前|重新开始|重新聊|清会话|清理会话|清一下上下文/;
const LIST_WORDS = /列会话|会话列表|列出会话|会话清单|有哪些会话/;

/** @returns {"STOP"|"GREETING"|"NEW_SESSION"|"QUERY_STATUS"|"LIST_SESSIONS"|"RESET"|"CONTINUE"} */
export function decideRoute(rawText) {
  const t = String(rawText || "").trim();
  if (STOP_WORDS.has(t)) return "STOP"; // 「停」优先级最高，且要求整句精确匹配防误杀
  if (GREETING_WORDS.has(t)) return "GREETING"; // 整句精确匹配的寒暄：桥接层秒回，不经 agent（省 20s 启动+开工仪式）
  if (RESET_WORDS.test(t)) return "RESET";
  if (NEW_WORDS.test(t)) return "NEW_SESSION";
  if (QUERY_WORDS.test(t)) return "QUERY_STATUS";
  if (LIST_WORDS.test(t)) return "LIST_SESSIONS"; // 放 QUERY 之后：含「状态」的模糊问仍归查进度
  return "CONTINUE";
}

/** 清上下文类消息去掉路由词后还剩什么（决定要不要再烧一次 agent） */
export function residueAfterReset(rawText) {
  return String(rawText || "")
    .replace(/清理上下文|清空上下文|清上下文|清理记忆|清空记忆|忘记之前|重新开始|重新聊|清会话|清理会话|清一下上下文|新话题|重置|换个话题/g, "")
    .trim();
}

// ───────────────────────── 会话存储（原子写，feishu 通道共用） ─────────────────────────
export function readSessions() {
  try {
    return JSON.parse(fs.readFileSync(SESSIONS_PATH, "utf8"));
  } catch {
    return { sessions: [] };
  }
}
export function writeSessions(mut) {
  const s = readSessions();
  mut(s);
  const tmp = `${SESSIONS_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  fs.renameSync(tmp, SESSIONS_PATH);
  return s;
}
export function activeSession() {
  const rows = readSessions().sessions.filter((x) => !x.closed);
  return rows.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0] || null;
}

/**
 * 未关闭会话清单（LIST_SESSIONS 回复体，feishu 通道共用）。
 * 在跑/排队态取自 runner 内存真值（sessions.json 的 running 字段仅结束时复位，不可作真值）。
 * 2026-10-23 文案人性化（bridge/tone.mjs），硬信息（batchId/排队数/建会时间）一个不少。
 */
export function formatSessionList(runner) {
  const rows = readSessions().sessions.filter((x) => !x.closed)
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  if (!rows.length) return say(LIST_EMPTY);
  const lines = rows.map((r, i) => {
    const live = runner.isRunning(r.sessionId) ? "🟢在跑" : "⚪️空闲";
    const qn = runner.queueLen ? runner.queueLen(r.sessionId) : 0;
    const q = qn ? `，排队${qn}条` : "";
    const bid = r.batchId ? `，batchId=${r.batchId}` : "";
    return `  ${i + 1}. ${live}「${r.title || r.sessionId}」 建于 ${String(r.createdAt || "-").slice(0, 16).replace("T", " ")}${bid}${q}`;
  });
  return `${LIST_HEAD}（${rows.length} 个）\n${lines.join("\n")}`;
}

// ───────────────────────── msgid 幂等（LRU） ─────────────────────────
const seenMsg = new Map();
const SEEN_CAP = 2000;
function dedupe(key) {
  if (!key) return false;
  if (seenMsg.has(key)) return true;
  seenMsg.set(key, Date.now());
  if (seenMsg.size > SEEN_CAP) seenMsg.delete(seenMsg.keys().next().value);
  return false;
}

// ───────────────────────── 查进度：真值只来自网关 ─────────────────────────
// 2026-10-23 修两处：
//  ① 网关默认值原为 http://127.0.0.1:9100 —— 那是 CLAUDE.md 红线 7 明令禁止探活/调用的
//     Mac 本地端口（2026-10-20 已停用，若被占用会无鉴权直接放行派批）。改为远程 WSL 网关
//     + Bearer 鉴权（漏带 header 即 401，正是鉴权在替你挡错环境）。
//  ② 任务台账原为读本地 runner/tmp/gw-tasks-<batchId>.json —— 2026-10-19 WSL 迁移后该文件
//     只在 WSL 侧，Mac 本地必读空。改为从网关 HTTP 取（真值永远以网关为准，不猜值）。
const GW_DEFAULT = "http://laptop-3ogtp57b-1:9100";
const GW_HEADER_FILE = process.env.BRIDGE_GW_HEADER || "/Users/wangzili/.config/opencode/gw-header.txt";

/** 读 Bearer 鉴权头（只在内存里用，禁打印/禁回显/禁写文档） */
function gwHeaders() {
  try {
    // gw-header.txt 形如 `Authorization: Bearer xxx`；兼容只要 token 的裸值写法
    const raw = fs.readFileSync(GW_HEADER_FILE, "utf8").trim();
    if (/^authorization\s*:/i.test(raw)) {
      const i = raw.indexOf(":");
      return { [raw.slice(0, i).trim()]: raw.slice(i + 1).trim() };
    }
    return { Authorization: `Bearer ${raw}` };
  } catch {
    return {}; // 缺文件 → 不带鉴权，网关会回 401（比猜一个错环境安全）
  }
}

export async function queryStatus(gateway = process.env.BRIDGE_GATEWAY || GW_DEFAULT) {
  const headers = gwHeaders();
  let health;
  try {
    const res = await fetch(`${gateway}/health`, { headers });
    health = await res.json();
  } catch {
    return say(STATUS_DOWN);
  }
  const b = health?.batch;
  if (!b || b.settled) return say(STATUS_IDLE, { dry: health?.dry });
  // 台账改走 HTTP（本地文件在迁移后的 Mac 上已不存在）
  let file = "";
  try {
    const res = await fetch(`${gateway}/task/batch-summary?batchId=${encodeURIComponent(b.batchId)}`, { headers });
    const j = await res.json();
    const tasks = j?.tasks || j?.summary?.tasks || [];
    if (Array.isArray(tasks) && tasks.length) {
      const counts = {};
      for (const t of tasks) counts[t.state] = (counts[t.state] || 0) + 1;
      file = `\n任务状态：${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" / ")}`;
    } else {
      file = "\n（任务台账取不到，不猜值——真值以网关为准）";
    }
  } catch {
    file = "\n（任务台账取不到，不猜值——真值以网关为准）";
  }
  return fill(STATUS_BATCH, { bid: b.batchId, n: b.total, created: b.createdAt, settled: b.settled, file });
}

// ───────────────────────── 主流程 ─────────────────────────
function loadConfig() {
  // 只读存在性，不打印任何字段（凭据纪律）
  if (!fs.existsSync(CFG_PATH)) throw new Error("bridge/config.json 缺失：请从 config.example.json 复制并填入（禁打印内容）");
  return JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
}

export function createApp(opts = {}) {
  const cfg = opts.config || loadConfig();
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const wecom = opts.wecom || createWecom(cfg, { outboxDir: path.join(import.meta.dirname, "outbox") });
  const runner = opts.runner || createRunner({ sessionsPath: SESSIONS_PATH, projectRoot: PROJECT_ROOT, log });
  const owner = opts.ownerUserId || process.env.BRIDGE_OWNER;
  const gateway = opts.gateway || process.env.BRIDGE_GATEWAY || GW_DEFAULT;
  if (!owner) throw new Error("缺少 BRIDGE_OWNER（你的企微 userId），未配置禁止启动");

  async function reply(userId, text, name) {
    try {
      await wecom.deliver(userId, { summary: text.slice(0, 200), fullText: text, name: name || "reply" });
    } catch (e) {
      log("reply failed:", e?.message);
    }
  }

  async function handleText(userId, text) {
    const route = decideRoute(text);
    log(`route=${route} user=${userId} text=${text.slice(0, 60)}`);
    const act = activeSession();

    if (route === "QUERY_STATUS") {
      return reply(userId, await queryStatus(gateway), "status");
    }
    if (route === "GREETING") {
      return reply(userId, GREETING_REPLY, "greeting");
    }
    if (route === "LIST_SESSIONS") {
      return reply(userId, formatSessionList(runner), "sessions");
    }
    if (route === "STOP") {
      if (!act) return reply(userId, say(STOP_NOTHING), "stop");
      const r = runner.stopNow(act.sessionId);
      writeSessions((s) => {
        const row = s.sessions.find((x) => x.sessionId === act.sessionId);
        if (row) row.updatedAt = new Date().toISOString();
      });
      return reply(userId, r.wasRunning
        ? say(STOP_RUNNING, { t: act.title || act.sessionId, n: r.clearedQueued })
        : say(STOP_IDLE_QUEUED, { t: act.title || act.sessionId, n: r.clearedQueued }), "stop");
    }

    // NEW_SESSION / RESET / CONTINUE
    let sid = act?.sessionId;
    let title = act?.title;
    if (route === "NEW_SESSION" || route === "RESET" || !sid) {
      sid = randomUUID();
      title = text.split("\n")[0].slice(0, 40);
      writeSessions((s) => s.sessions.push({
        sessionId: sid, title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        batchId: null, running: false, closed: route === "RESET" && act ? false : false,
      }));
      if (route === "RESET" && act) writeSessions((s) => { const r = s.sessions.find((x) => x.sessionId === act.sessionId); if (r) r.closed = true; });
    }

    // 异步回执：先提交拿排队结果再回执（跑批期间追问=明示排队，不静默入队——2026-10-19 作者令）
    const q = runner.submit(sid, text, title, (result) => {
      const batchPart = result.batchId ? `，batchId=${result.batchId}` : "";
      const head = result.timedOut
        ? say(DONE_TIMEOUT, { t: title, log: result.logFile })
        : result.exitCode === 0
          ? say(DONE_OK, { t: title })
          : say(DONE_FAIL, { t: title, code: result.exitCode, batch: batchPart, log: result.logFile });
      const body = `${head}\n${result.text}`;
      reply(userId, body, "result");
    });
    const isNew = route === "NEW_SESSION" || !act;
    const ack = q?.queued
      ? say(ACK_QUEUE, { t: title || sid, n: q.len })
      : isNew
        ? say(ACK_NEW, { t: title || sid })
        : say(ACK_CONTINUE, { t: title || sid });
    await reply(userId, ack, "ack");
  }

  const receiveId = cfg.corpId; // 企微回调尾部校验用 corpId

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (req.method === "GET" && url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, mock: MOCK, sessions: readSessions().sessions.length }));
    }

    // 企微回调 URL 验证：GET ?msg_signature&timestamp&nonce&echostr → 解密 echostr 原样回显
    if (req.method === "GET" && url.pathname === "/callback") {
      const { msg_signature: sig, timestamp: ts, nonce, echostr } = Object.fromEntries(url.searchParams);
      if (!verifyWeComSignature(cfg.token, ts, nonce, echostr, sig)) {
        res.writeHead(403); return res.end("signature mismatch");
      }
      try {
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(decryptWeCom(echostr, cfg.encodingAESKey, receiveId));
      } catch (e) {
        res.writeHead(400); return res.end(`decrypt failed: ${e.message}`);
      }
    }

    if (req.method === "POST" && url.pathname === "/callback") {
      let body = "";
      for await (const c of req) body += c;
      const q = Object.fromEntries(url.searchParams);
      let plain;
      try {
        if (!verifyWeComSignature(cfg.token, q.timestamp, q.nonce, body, q.msg_signature)) {
          res.writeHead(403); return res.end("signature mismatch");
        }
        plain = decryptWeCom(body, cfg.encodingAESKey, receiveId);
      } catch (e) {
        log("callback decrypt error:", e?.message);
        res.writeHead(400); return res.end("bad payload");
      }
      const msg = xmlToObj(plain);
      if (dedupe(msg.MsgId || `${msg.FromUserName}/${msg.CreateTime}`)) return res.end("success"); // 幂等：重推直接吞掉
      res.end("success"); // 先应答再异步处理（企微 5s 超时）
      if (msg.MsgType === "text") handleText(msg.FromUserName, msg.Content).catch((e) => log("handle error:", e?.message));
      return;
    }

    // 仅 BRIDGE_MOCK=1 存在的注入路由（T5/T6 正式测试通道；非 mock 模式该路由不存在）
    if (MOCK && req.method === "POST" && url.pathname === "/mock/callback") {
      let body = "";
      for await (const c of req) body += c;
      let payload;
      try { payload = JSON.parse(body); } catch { res.writeHead(400); return res.end("bad json"); }
      res.end(JSON.stringify({ ok: true }));
      handleText(payload.from || owner, payload.text || "").catch((e) => log("mock handle error:", e?.message));
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });

  return { server, handleText, reply };
}

if (import.meta.main) {
  const app = createApp();
  app.server.listen(PORT, "127.0.0.1", () => {
    console.log(`wecom-bridge listening on 127.0.0.1:${PORT} (mock=${MOCK})`);
  });
}
