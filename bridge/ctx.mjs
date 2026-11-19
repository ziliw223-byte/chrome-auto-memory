// bridge/ctx.mjs —— 上下文清理三件套（2026-10-23 作者令「群里机器人的上下文如何清理」）
//
// 背景：bridge 每条消息都 spawn 一个 opencode agent，会话在 opencode 侧永久累积
//       （实测本机已堆 194 个 session）。旧代码只把 sessions.json 的行标 closed，
//       opencode 库里的 session 从没人删 → 磁盘/上下文无限膨胀，聊久了还会撞
//       BRIDGE_AGENT_TIMEOUT(60min) 超时。
//
// 三件套：
//   ① maybeCompact —— 自动瘦身：context 消息条数超阈值就投一次 compact
//      （POST /api/session/{id}/compact 是往收件箱投一条 compaction 指令，立即返回，
//        真正压缩等 agent 消费 → 所以绝不会阻塞跑书）
//   ② pruneOld —— 删旧保留最近 N 个（DELETE /api/session/{id}，204=成功，404 视为已删）
//   ③ sweepStale —— 陈旧行修正：sessions.json 里未关闭但 opencode 侧已 404 的会话标 closed
//                   （否则 activeSession 会续一个注定失败的会话）
//
// 全部 fail-safe：任何失败只记日志并返回 status，**绝不抛异常、绝不阻断主流程**（红线）。
// 全部走 `opencode api` CLI 而非直连 HTTP：service 端口会变（实测 127.0.0.1:49374），
// CLI 自己做服务发现，少一处硬编码。
import { spawn as nodeSpawn } from "node:child_process";

const DEFAULT_API = "opencode";

/** 跑一次 `opencode api ...`，返回 {ok, code, out, err}。永不抛。 */
function apiCall(args, { spawnFn = nodeSpawn, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let child;
    try {
      child = spawnFn(DEFAULT_API, ["api", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return done({ ok: false, code: -1, out: "", err: String(e?.message || e) });
    }
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* 已退出 */ }
      done({ ok: false, code: -1, out, err: `timeout ${timeoutMs}ms` });
    }, timeoutMs);
    child.stdout?.on("data", (c) => (out += c));
    child.stderr?.on("data", (c) => (err += c));
    child.on("error", (e) => { clearTimeout(timer); done({ ok: false, code: -1, out, err: String(e?.message || e) }); });
    child.on("exit", (code) => {
      clearTimeout(timer);
      // 404（SessionNotFound）算「已不存在」，对删除而言是成功，对读取而言是失败
      const notFound = /SessionNotFoundError|Session not found|404/.test(err) || /SessionNotFoundError/.test(out);
      done({ ok: code === 0, code: code ?? -1, out, err, notFound });
    });
  });
}

function parseJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// ───────────────────────── ① 自动瘦身 ─────────────────────────

/**
 * 取会话上下文的消息条数（GET /api/session/{id}/context → data 数组长度）。
 * 取不到返回 null（调用方据此跳过，不猜值）。
 */
export async function contextLength(sessionId, opts = {}) {
  if (!String(sessionId || "").startsWith("ses_")) return null; // 本地占位键无上下文可言
  const r = await apiCall(["get", `/api/session/${sessionId}/context`], opts);
  if (r.notFound) return null;
  if (!r.ok) return null;
  const j = parseJson(r.out);
  const arr = j?.data;
  return Array.isArray(arr) ? arr.length : null;
}

/**
 * 超阈值就投一次 compact。返回 {compacted, len, reason}。
 * 判据=context 消息条数（不是累计 token：实测 tokens 是全会话累计值，不代表当前上下文大小）。
 */
export async function maybeCompact(sessionId, { threshold = 40, log = () => {}, ...rest } = {}) {
  const len = await contextLength(sessionId, rest);
  if (len === null) return { compacted: false, len: null, reason: "no-context" };
  if (len < threshold) return { compacted: false, len, reason: "under-threshold" };
  const r = await apiCall(["post", `/api/session/${sessionId}/compact`], rest);
  // compact 是投递 inbox 指令，200 即投递成功（真正压缩等 agent 消费）
  log(`ctx compact 投递 sid=${sessionId} len=${len} ok=${r.ok} ${r.err?.slice(0, 120) || ""}`);
  return { compacted: r.ok, len, reason: r.ok ? "compacted" : `failed:${r.code}` };
}

// ───────────────────────── 会话列表（带 cursor 翻页） ─────────────────────────

/**
 * 翻页拉全量 session（实测单页 50、共 194 个，必须翻页才看得到旧的）。
 * 返回 [{id, updated, title}]，updated=time.updated（毫秒），缺失记 0。
 *
 * ⚠️ 翻页必须把 query 拼进 path：`opencode api get --param cursor=xxx` 实测会被 API
 *    忽略（返回首页，两页 100% 重叠），只有 `/api/session?cursor=<b64>` 才翻得动。
 */
export async function listAllSessions({ maxPages = 20, log = () => {}, ...rest } = {}) {
  const all = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const p = cursor ? `/api/session?cursor=${encodeURIComponent(cursor)}` : "/api/session";
    const r = await apiCall(["get", p], { ...rest, timeoutMs: 30_000 });
    if (!r.ok) { log(`ctx list 第${page + 1}页失败: ${r.err?.slice(0, 120) || r.code}`); break; }
    const j = parseJson(r.out);
    const arr = j?.data;
    if (!Array.isArray(arr) || !arr.length) break;
    for (const s of arr) {
      all.push({
        id: s?.id,
        updated: Number(s?.time?.updated || s?.time?.created || 0),
        title: s?.title || "",
      });
    }
    cursor = j?.cursor?.next || null;
    if (!cursor) break;
  }
  // 去重（翻页边界可能重叠）
  const seen = new Set();
  return all.filter((s) => s.id && !seen.has(s.id) && seen.add(s.id));
}

// ───────────────────────── ② 删旧保留最近 N 个 ─────────────────────────

/**
 * 删掉 opencode 侧的旧 session，保留：
 *   · 最近 keep 个（按 time.updated 降序）
 *   · protectedIds 里的全部（sessions.json 未关闭会话 → 否则续会话必断）
 * 返回 {deleted, kept, skipped, errors}。删失败只记数不抛。
 */
export async function pruneOld({ keep = 5, protectedIds = [], log = () => {}, ...rest } = {}) {
  const protect = new Set((protectedIds || []).filter((x) => String(x).startsWith("ses_")));
  const list = await listAllSessions({ log, ...rest });
  if (!list.length) return { deleted: 0, kept: 0, skipped: 0, errors: [], reason: "empty" };
  list.sort((a, b) => b.updated - a.updated); // 最近的在前
  const recentKeep = new Set(list.slice(0, keep).map((s) => s.id));

  const toDelete = list.filter((s) => !recentKeep.has(s.id) && !protect.has(s.id));
  const skipped = list.length - toDelete.length;

  let deleted = 0;
  let errors = 0;
  for (const s of toDelete) {
    const r = await apiCall(["delete", `/api/session/${s.id}`], rest);
    // 204=删除成功；404=本就不存在（幂等，也算清掉了）
    if (r.ok || r.notFound) deleted++;
    else { errors++; log(`ctx 删旧失败 ${s.id}: code=${r.code} ${r.err?.slice(0, 100) || ""}`); }
  }
  log(`ctx 删旧：候选 ${list.length}，保护 ${list.length - toDelete.length}（最近${keep} + 未关闭${protect.size}），实删 ${deleted}，失败 ${errors}`);
  return { deleted, kept: skipped, skipped, errors, total: list.length };
}

// ───────────────────────── ③ 陈旧行修正 ─────────────────────────

/**
 * sessions.json 里未关闭、且 opencode 侧已 404 的行 → 标 closed。
 * 为什么必要：本机实测 sessions.json 里 2 条未关闭会话的 ses_ ID 在 opencode 侧
 * 已不存在（续会话会直接失败），activeSession 却仍返回它。
 * 返回 {closed: [sessionId]}。
 */
export async function sweepStale({ rows = [], log = () => {}, ...rest } = {}) {
  const closed = [];
  for (const row of rows) {
    const sid = String(row?.sessionId || "");
    if (!sid.startsWith("ses_") || row.closed) continue;
    const r = await apiCall(["get", `/api/session/${sid}`], rest);
    if (r.notFound) { closed.push(sid); log(`ctx 陈旧行标 closed: ${sid}（opencode 侧已无此会话）`); }
  }
  return { closed };
}

/** 从 sessions.json 取「未关闭且是真 ses_ ID」的行（删旧保护名单用） */
export function liveSessionIds(store) {
  return (store?.sessions || [])
    .filter((r) => !r.closed && String(r?.sessionId || "").startsWith("ses_"))
    .map((r) => r.sessionId);
}

export default { contextLength, maybeCompact, listAllSessions, pruneOld, sweepStale, liveSessionIds };
