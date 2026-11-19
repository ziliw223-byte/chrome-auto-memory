// bridge/feishu.mjs —— 飞书长连接通道：收指令（WebSocket 长连接，无域名/公网/IP白名单）+ 发结果
// 复用 server.mjs 的路由判定/会话存储/查进度 与 run-agent.mjs 的执行器，本文件只做通道适配。
// 安全：仅接受 feishuOwnerOpenId 的消息；未配置时自动采纳首个发言人并写回 config（个人租户场景）。
import fs from "node:fs";
import path from "node:path";
import * as Lark from "@larksuiteoapi/node-sdk";
import { decideRoute, residueAfterReset, readSessions, writeSessions, activeSession, queryStatus, formatSessionList, GREETING_REPLY } from "./server.mjs";
import { createRunner } from "./run-agent.mjs";
import {
  say, fill, pick,
  AUTH_OWNER_ONLY, AUTH_ALREADY_OWNER, AUTH_GRANTED, AUTH_REVOKED, AUTH_LIST_HEAD,
  AUTH_REPORT_STRANGER, AUTH_REJECT,
  STOP_NOTHING, STOP_RUNNING, STOP_IDLE_QUEUED,
  DONE_OK, DONE_TIMEOUT, DONE_FAIL,
  ACK_NEW, ACK_QUEUE, ACK_CONTINUE,
  RESET_PURE, RESET_WITH_TEXT, ERR_HANDLER,
  CTX_PRUNED, CTX_STALE_CLOSED,
} from "./tone.mjs";
import { maybeCompact, pruneOld, sweepStale, liveSessionIds } from "./ctx.mjs";

const CFG_PATH = path.join(import.meta.dirname, "config.json");
const OUTBOX = path.join(import.meta.dirname, "outbox");
const MAX_BYTES = 12_000; // 飞书 text 消息远宽于企微；超长仍走摘要+落盘（守红线：禁截断失真）
// ── 上下文清理参数（2026-10-23 作者令）─────────────────────────
// COMPACT_AT = context 消息条数超此值就投一次 compact（自动瘦身，保留记忆不删会话）
// KEEP_SESSIONS = 删旧时保留最近 N 个（作者明令「保留五个吧」）
const COMPACT_AT = Number(process.env.BRIDGE_COMPACT_AT || 40);
const KEEP_SESSIONS = Number(process.env.BRIDGE_KEEP_SESSIONS || 5);

function loadConfig() {
  if (!fs.existsSync(CFG_PATH)) throw new Error("bridge/config.json 缺失");
  return JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
}
function saveConfigPatch(patch) {
  const cfg = JSON.parse(fs.readFileSync(CFG_PATH, "utf8"));
  Object.assign(cfg, patch);
  fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2) + "\n");
}

function extractText(message) {
  if (message.message_type !== "text") return null;
  try {
    const content = JSON.parse(message.content || "{}");
    let text = String(content.text || "");
    // 去掉 @机器人 占位符（格式 @_u_xxxx）
    text = text.replace(/@_u_\d+/g, "").trim();
    return text;
  } catch {
    return null;
  }
}

/**
 * @param {{config?:any, client?:any, runner?:any, gateway?:string, log?:Function, wsFactory?:Function}} [opts]
 */
export function createFeishuApp(opts = {}) {
  const cfg = opts.config || loadConfig();
  if (!cfg.feishuAppId || !cfg.feishuAppSecret) throw new Error("config 缺 feishuAppId/feishuAppSecret");
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), "[feishu]", ...a));
  const client = opts.client || new Lark.Client({ appId: cfg.feishuAppId, appSecret: cfg.feishuAppSecret });
  const runner = opts.runner || createRunner({ sessionsPath: path.join(import.meta.dirname, "sessions.json"), projectRoot: path.join(import.meta.dirname, ".."), log });

  async function reply(chatId, text, receiveIdType = "chat_id") {
    let body = String(text);
    if (Buffer.byteLength(body, "utf8") > MAX_BYTES) {
      const ts = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
      fs.mkdirSync(OUTBOX, { recursive: true });
      const file = path.join(OUTBOX, `${ts}-feishu.md`);
      fs.writeFileSync(file, body, "utf8");
      body = `${body.slice(0, 2000)}\n\n[全文 ${Buffer.byteLength(body, "utf8")}B 已落盘]\n${file}`;
    }
    try {
      await client.im.message.create({ params: { receive_id_type: receiveIdType }, data: { receive_id: chatId, msg_type: "text", content: JSON.stringify({ text: body }) } });
    } catch (e) {
      log("reply failed:", e?.message);
    }
  }

  // ───────────────────────── 授权名单（owner=你 + feishuAuthOpenIds） ─────────────────────────
  function authList() {
    return Array.isArray(cfg.feishuAuthOpenIds) ? cfg.feishuAuthOpenIds : [];
  }
  function isAuthorized(openId) {
    return !!openId && (openId === cfg.feishuOwnerOpenId || authList().includes(openId));
  }
  const notifiedStrangers = new Set(); // 同一身份码只向 owner 上报一次，防刷屏

  /** 未授权处理：回对方身份码（对方自查无害）+ 首次上报 owner（可直接照抄授权命令） */
  async function rejectUnauthorized(chatId, senderOpenId) {
    log(`拒绝未授权消息: ${senderOpenId}`);
    if (!notifiedStrangers.has(senderOpenId) && cfg.feishuOwnerOpenId) {
      notifiedStrangers.add(senderOpenId);
      await reply(cfg.feishuOwnerOpenId, fill(AUTH_REPORT_STRANGER, { oid: senderOpenId }), "open_id");
    }
    return reply(chatId, fill(AUTH_REJECT, { oid: senderOpenId }));
  }

  /** RESET 时真删旧会话（2026-10-23 作者令：不只标 closed，opencode 侧也清掉） */
  async function cleanupOnReset(oldAct) {
    if (!oldAct?.sessionId) return;
    try {
      const r = await maybeCompact(oldAct.sessionId, { threshold: COMPACT_AT, log }); // 顺手看要不要瘦身
      log(`RESET 清理 old=${oldAct.sessionId} compact=${r.compacted} len=${r.len}`);
    } catch (e) { log(`RESET 清理失败（不影响主流程）: ${e?.message}`); }
  }

  /** 核心消息处理：与企微通道同一套路由/会话/执行语义 */
  async function handleText(chatId, senderOpenId, text) {
    // owner 门禁：未配置时采纳首个发言人（个人租户=作者本人），写回 config 并记录
    if (!cfg.feishuOwnerOpenId) {
      cfg.feishuOwnerOpenId = senderOpenId;
      saveConfigPatch({ feishuOwnerOpenId: senderOpenId });
      log(`已采纳首个发言人为 owner: ${senderOpenId}（如非本人，改 config.json 的 feishuOwnerOpenId 即可踢除）`);
    }

    // 授权管理命令（仅 owner 本人可操作；命令形态=「授权 ou_xxx」「取消授权 ou_xxx」）
    const authCmd = text.match(/^(授权|取消授权)\s+(ou_[A-Za-z0-9]+)$/);
    if (authCmd) {
      if (senderOpenId !== cfg.feishuOwnerOpenId) return reply(chatId, AUTH_OWNER_ONLY);
      const [, verb, target] = authCmd;
      let list = authList();
      if (verb === "授权") {
        if (target === cfg.feishuOwnerOpenId) return reply(chatId, AUTH_ALREADY_OWNER);
        if (!list.includes(target)) { list = [...list, target]; cfg.feishuAuthOpenIds = list; saveConfigPatch({ feishuAuthOpenIds: list }); }
        return reply(chatId, fill(AUTH_GRANTED, { oid: target, n: list.length }));
      }
      list = list.filter((x) => x !== target);
      cfg.feishuAuthOpenIds = list; saveConfigPatch({ feishuAuthOpenIds: list });
      return reply(chatId, fill(AUTH_REVOKED, { oid: target, n: list.length }));
    }
    if (text.trim() === "授权列表") {
      if (senderOpenId !== cfg.feishuOwnerOpenId) return reply(chatId, AUTH_OWNER_ONLY);
      return reply(chatId, fill(AUTH_LIST_HEAD, { n: authList().length }) + `\n${authList().map((x) => `· ${x}`).join("\n") || "（空）"}\n你本人：${cfg.feishuOwnerOpenId}`);
    }

    if (!isAuthorized(senderOpenId)) {
      return rejectUnauthorized(chatId, senderOpenId);
    }

    const route = decideRoute(text);
    log(`route=${route} text=${text.slice(0, 60)}`);
    const act = activeSession();

    if (route === "QUERY_STATUS") return reply(chatId, await queryStatus(opts.gateway));
    if (route === "GREETING") return reply(chatId, GREETING_REPLY);
    if (route === "LIST_SESSIONS") return reply(chatId, formatSessionList(runner));
    if (route === "STOP") {
      if (!act) return reply(chatId, say(STOP_NOTHING));
      const r = runner.stopNow(act.sessionId);
      writeSessions((s) => {
        const row = s.sessions.find((x) => x.sessionId === act.sessionId);
        if (row) row.updatedAt = new Date().toISOString();
      });
      return reply(chatId, r.wasRunning
        ? say(STOP_RUNNING, { t: act.title || act.sessionId, n: r.clearedQueued })
        : say(STOP_IDLE_QUEUED, { t: act.title || act.sessionId, n: r.clearedQueued }));
    }

    let sid = act?.sessionId;
    let title = act?.title;
    if (route === "NEW_SESSION" || route === "RESET" || !sid) {
      sid = `feishu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      title = text.split("\n")[0].slice(0, 40);
      if (route === "RESET" && act) writeSessions((s) => { const r = s.sessions.find((x) => x.sessionId === act.sessionId); if (r) r.closed = true; });
      writeSessions((s) => s.sessions.push({
        sessionId: sid, title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        batchId: null, running: false, closed: false,
      }));
    }

    // 清上下文（2026-10-23 作者令）：纯路由动作不烧 agent。原话去掉路由词后若无残余，
    // 桥接层直接回执；有残余（如「清理上下文，然后跑《书》」）才把残余交给 agent。
    if (route === "RESET") {
      const rest = residueAfterReset(text);
      if (!rest) {
        cleanupOnReset(act); // 顺手把旧会话从 opencode 侧删掉
        return reply(chatId, say(RESET_PURE));
      }
      text = rest;
      title = rest.split("\n")[0].slice(0, 40);
      const row = readSessions().sessions.find((x) => x.sessionId === sid);
      if (row) row.title = title;
    }

    // 先提交拿排队结果再回执（跑批期间追问=明示排队，不静默入队——2026-10-19 作者令）
    const q = runner.submit(sid, text, title, (result) => {
      const batchPart = result.batchId ? `，batchId=${result.batchId}` : "";
      const head = result.timedOut
        ? say(DONE_TIMEOUT, { t: title, log: result.logFile })
        : result.exitCode === 0
          ? say(DONE_OK, { t: title })
          : say(DONE_FAIL, { t: title, code: result.exitCode, batch: batchPart, log: result.logFile });
      reply(chatId, `${head}\n${result.text}`);
      // 跑完顺手看要不要瘦身上下文（不阻塞回复，失败只记日志）
      maybeCompact(result.sessionId, { threshold: COMPACT_AT, log }).catch(() => {});
    });
    const isNew = route === "NEW_SESSION" || route === "RESET" || !act;
    const ack = q?.queued
      ? say(ACK_QUEUE, { t: title || sid, n: q.len })
      : isNew
        ? (route === "RESET" ? fill(RESET_WITH_TEXT, { t: title || sid }) : say(ACK_NEW, { t: title || sid }))
        : say(ACK_CONTINUE, { t: title || sid });
    await reply(chatId, ack);
  }

  function start() {
    const wsFactory = opts.wsFactory || (() => new Lark.WSClient({ appId: cfg.feishuAppId, appSecret: cfg.feishuAppSecret, loggerLevel: Lark.LoggerLevel.debug }));
    const dispatcher = new Lark.EventDispatcher({}).register({
      "im.message.receive_v1": async (data) => {
        log("event received:", JSON.stringify({ sender: data?.sender?.sender_id?.open_id, chat: data?.message?.chat_id, type: data?.message?.message_type }).slice(0, 300));
        const chatId = data?.message?.chat_id;
        const sender = data?.sender?.sender_id?.open_id;
        const text = extractText(data?.message || {});
        if (!chatId || !sender || !text) {
          log("事件被过滤：", JSON.stringify({ hasChat: !!chatId, hasSender: !!sender, msgType: data?.message?.message_type, raw: String(data?.message?.content || "").slice(0, 200) }));
          return; // 非文本/解析失败：不猜不代填，留日志待查
        }
        try {
          await handleText(chatId, sender, text);
        } catch (e) {
          log("handle error:", e?.message);
          reply(chatId, say(ERR_HANDLER, { msg: e?.message }));
        }
      },
    });
    const ws = wsFactory();
    ws.start({ eventDispatcher: dispatcher });
    log("长连接已启动（无需域名/公网/IP白名单）");

    // 启动即做一次上下文清理（2026-10-23 作者令）。全 fail-safe：任何失败只记日志不阻断。
    // 顺序有讲究：先 sweepStale 把 opencode 侧已 404 的行标 closed，
    // 再 pruneOld 删旧——这样 protect 名单里不会混着已经不存在的会话。
    (async () => {
      try {
        const rows = readSessions().sessions.filter((x) => !x.closed);
        const stale = await sweepStale({ rows, log });
        if (stale.closed.length) {
          writeSessions((s) => { for (const r of s.sessions) if (stale.closed.includes(r.sessionId)) r.closed = true; });
          log(CTX_STALE_CLOSED.replace("{n}", stale.closed.length));
        }
        const protect = liveSessionIds(readSessions()); // 删旧保护：未关闭会话永不删
        const pr = await pruneOld({ keep: KEEP_SESSIONS, protectedIds: protect, log });
        if (pr.deleted > 0) log(CTX_PRUNED.replace("{n}", pr.deleted));
      } catch (e) { log(`启动清理失败（不影响服务）: ${e?.message}`); }
    })();

    return ws;
  }

  return { handleText, start, reply };
}

// ───────────────────────── opencode service 探活自愈 ─────────────────────────
// bridge 靠 spawn `opencode` 干活，service 必须活着。launchd 的 KeepAlive 只保 bridge
// 自己，保不住 service → 启动前探一次，不通就拉起，仍不通退避重试（别空转刷日志）。
async function ensureOpencodeService(log) {
  const { spawn } = await import("node:child_process");
  const probe = () => new Promise((res) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; res(v); } };
    try {
      const c = spawn("opencode", ["service", "status"], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      c.stdout?.on("data", (d) => (out += d));
      c.on("exit", (code) => fin(code === 0 && /http/.test(out)));
      c.on("error", () => fin(false));
      setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* 已退 */ } fin(false); }, 10_000);
    } catch { fin(false); }
  });
  if (await probe()) return true;
  log("opencode service 不通，尝试拉起…");
  try {
    const c = spawn("opencode", ["service"], { stdio: "ignore", detached: true });
    c.unref();
  } catch (e) { log(`拉起失败: ${e?.message}`); }
  for (const wait of [3_000, 5_000, 10_000]) {
    await new Promise((r) => setTimeout(r, wait));
    if (await probe()) { log("opencode service 已就绪"); return true; }
  }
  return false; // 仍不通：bridge 照常起（首条消息会报错，但服务不空转）
}

if (import.meta.main) {
  const log = (...a) => console.log(new Date().toISOString(), "[feishu]", ...a);
  const ok = await ensureOpencodeService(log);
  if (!ok) log("⚠️ opencode service 仍未就绪，agent 调用会失败；bridge 仍继续启动以便收消息");
  const app = createFeishuApp({ log });
  app.start();
}
