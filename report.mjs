#!/usr/bin/env node
// runner/report.mjs —— V3 报表落盘：飞书多维表格主路 + csv 逃生 + 工作群自动推送
// 2026-10-23 作者令「报表别在聊天里渲染，写多维表格，跑完自动推群」
//
// 用法：
//   node runner/report.mjs <batchId> [--expect "书A\n书B"] [--gateway <url> --header <file>]
//                          [--out feishu|csv|both] [--push] [--push-to <open_id>] [--no-write]
//
// 取数：缺省直读同机 runner/tmp/gw-tasks-<batchId>.json（执行机与网关同机，零 HTTP 零鉴权）
//       跨机逃生：--gateway <url> --header <headerFile>（走 GET /task/batch-summary?full=1）
//
// 退出码：0 报表已产出（含飞书写入失败退 csv 的情况——stdout 会明示报态）
//         2 回包/文件 batchId ≠ 入参（撞批/错批）
//         3 --expect 书名集合不一致 或 summary.total ≠ 提交书数
//         4 配置/凭据缺失
//         5 飞书写入失败 且 csv 兜底也失败
//
// 纪律：凭据只从 bridge/config.json 内存读取，禁打印禁落盘禁回显；
//       报表数据由本脚本直写，禁止任何「模型转抄」路径；
//       本脚本零写入投放平台（只读网关任务文件 + 写自家飞书表）。

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TMP = path.join(ROOT, "runner", "tmp");
const CFG_REPORT = path.join(ROOT, "runner", "config-report.json");
const CFG_BRIDGE = path.join(ROOT, "bridge", "config.json");

const FEISHU_HOST = "https://open.feishu.cn";
// Bitable 字段类型
const T_TEXT = 1, T_SELECT = 3, T_DATE = 5;
// 报表列定义（顺序即表内列序；FG 必须文本——数字列 double 会丢 19 位精度）
const COLUMNS = [
  { name: "batchId",     type: T_TEXT },
  { name: "书名",        type: T_TEXT },
  { name: "账号",        type: T_SELECT, options: ["A", "B", "C"] },
  { name: "档位",        type: T_SELECT, options: ["一类", "二类"] },
  { name: "平台",        type: T_SELECT, options: ["点众", "宜阅", "七猫", "掌阅Gaia", "知乎", "番茄", "边锋", "九州", "未知"] },
  { name: "结果",        type: T_SELECT, options: ["成功", "待裁决"] },
  { name: "命名码",      type: T_TEXT },
  { name: "FG",          type: T_TEXT },
  { name: "推广链接",    type: T_TEXT },
  { name: "推广参数",    type: T_TEXT },
  { name: "strategyId",  type: T_TEXT },
  { name: "phase",       type: T_TEXT },
  { name: "errorMsg",    type: T_TEXT },
  { name: "写入时间",    type: T_DATE },
];
// runner 文件名 → 平台中文名（口径与 gateway.mjs getPlatformKey 同源，报表侧只要中文）
const PLATFORM_CN = {
  dz: "点众", yiyue: "宜阅", qm: "七猫", gaia: "掌阅Gaia",
  zh: "知乎", fq: "番茄", sw: "边锋", jz: "九州", default: "未知",
};
const TERMINAL = ["success", "failed"];

// ───────────────────────── CLI ─────────────────────────
function parseArgs(argv) {
  const out = { batchId: "", expect: null, gateway: "", header: "", out: "feishu", push: false, pushTo: "", noWrite: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--expect") out.expect = argv[++i] || "";
    else if (a === "--gateway") out.gateway = argv[++i] || "";
    else if (a === "--header") out.header = argv[++i] || "";
    else if (a === "--out") out.out = argv[++i] || "feishu";
    else if (a === "--push") out.push = true;
    else if (a === "--push-to") out.pushTo = argv[++i] || "";
    else if (a === "--no-write") out.noWrite = true;
    else if (!out.batchId && !a.startsWith("--")) out.batchId = a;
  }
  return out;
}
const ARGS = parseArgs(process.argv.slice(2));
if (!ARGS.batchId) { console.error("用法：node runner/report.mjs <batchId> [--expect \"书A\\n书B\"] [--out feishu|csv|both] [--push]"); process.exit(4); }

// ───────────────────────── 取数 ─────────────────────────
function loadLocal(batchId) {
  const f = path.join(TMP, `gw-tasks-${batchId}.json`);
  if (!fs.existsSync(f)) return { error: `本地任务文件不存在：${f}` };
  try { return { batch: JSON.parse(fs.readFileSync(f, "utf8")) }; }
  catch (e) { return { error: `任务文件解析失败：${e.message}` }; }
}

async function loadRemote(batchId, gateway, headerFile) {
  if (!gateway) return { error: "--gateway 未提供" };
  const url = `${gateway.replace(/\/$/, "")}/task/batch-summary?batchId=${encodeURIComponent(batchId)}&full=1`;
  const headers = {};
  if (headerFile) {
    // headerFile = curl 的 -H @file 格式（一行一条），如 `-H @gw-header.txt`
    const raw = fs.readFileSync(headerFile, "utf8");
    const m = raw.match(/^(?:-H\s+)?['"]?([^'":]+):\s*(.+?)['"]?\s*$/m);
    if (m) headers[m[1].trim()] = m[2].trim();
    else { const i = raw.indexOf(":"); if (i > 0) headers[raw.slice(0, i).trim()] = raw.slice(i + 1).trim(); }
  }
  const res = await fetch(url, { headers });
  if (!res.ok) return { error: `网关返回 ${res.status} ${await res.text().then(t => t.slice(0, 200)).catch(() => "")}` };
  return { batch: await res.json() };
}

// ───────────────────────── 校验（渲染前强制；口径与 V3 第 5 步一致） ─────────────────────────
function normBook(s) { return String(s || "").replace(/[《》]/g, "").trim(); }

function validate(batch, batchId, expectRaw) {
  if (!batch || typeof batch !== "object") return { code: 2, msg: "回包不是对象" };
  if (batch.batchId !== batchId) return { code: 2, msg: `batchId 不符：入参=${batchId} 回包=${batch.batchId}` };
  const tasks = Array.isArray(batch.tasks) ? batch.tasks : [];
  const books = [...new Set(tasks.map(t => normBook(t.bookName)))].sort();
  if (expectRaw) {
    // 兼容 shell 传入的字面 \n（bash 双引号内不解释转义）
    const normalized = expectRaw.replace(/\\n/g, "\n");
    const sep = normalized.includes("\n") ? "\n" : "|";
    const expect = [...new Set(normalized.split(sep).map(normBook).filter(Boolean))].sort();
    const extra = books.filter(b => !expect.includes(b));
    const missing = expect.filter(b => !books.includes(b));
    if (extra.length || missing.length) {
      return { code: 3, msg: `书名集合不一致（撞批/错批），禁渲染报表\n  提交外多出：${extra.join("、") || "无"}\n  提交内缺失：${missing.join("、") || "无"}` };
    }
  }
  if (tasks.length === 0) return { code: 3, msg: "tasks 为空" };
  return { code: 0, books, tasks };
}

// ───────────────────────── 渲染 ─────────────────────────
function platformOf(spec) {
  const r = (spec && spec.runner) || "";
  if (r.startsWith("dz-")) return "点众";
  if (r === "run.mjs" || r === "yy-api.mjs") return "宜阅";
  if (r.startsWith("qm-")) return "七猫";
  if (r.startsWith("gaia-")) return "掌阅Gaia";
  if (r.startsWith("zh-")) return "知乎";
  if (r.startsWith("fq-")) return "番茄";
  if (r.startsWith("sw-")) return "边锋";
  if (r.startsWith("jz-")) return "九州";
  return "未知";
}
function tierOf(t) { const v = String(t.tier || "1"); return v === "2" ? "二类" : "一类"; }
// 推广参数口径（2026-10-22 作者令）：promoteUrl 按首个 ? 拆后段（不含问号）；为空或无 ? → —
function promoteParamsOf(u) {
  const s = String(u || "");
  const i = s.indexOf("?");
  return i >= 0 && i < s.length - 1 ? s.slice(i + 1) : "—";
}

// 单元格值清洗：换行/制表压成空格——否则 CSV 字段内换行会让行数虚增、肉眼误读
const clean = v => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();

function buildRows(batch, batchId) {
  const now = Date.now();
  const rows = (batch.tasks || []).map(t => {
    const ok = t.state === "success";
    return {
      "batchId": batchId,
      "书名": clean(normBook(t.bookName)),
      "账号": clean(t.account || "A"),
      "档位": tierOf(t),
      "平台": platformOf(t.l1spec),
      "结果": ok ? "成功" : "待裁决",
      "命名码": clean(t.namingCode || ""),
      "FG": clean(t.fgId || ""),
      "推广链接": clean(t.promoteUrl || ""),
      "推广参数": ok ? promoteParamsOf(t.promoteUrl) : "—",
      "strategyId": clean((t.l4 && t.l4.strategyId) || ""),
      "phase": clean(t.phase || ""),
      "errorMsg": clean(t.errorMsg || ""),
      "写入时间": now,
    };
  });
  return rows;
}

function summarize(batch, tasks) {
  const success = tasks.filter(t => t.state === "success");
  const errors = tasks.filter(t => t.state !== "success");
  const s4 = batch.stage4 || {};
  const pc = (batch.meta && batch.meta.portsClosed) || null;
  return {
    total: tasks.length, success: success.length, fail: errors.length,
    verify: (batch.verify && batch.verify.result) || "pending",
    stage4: `${s4.status || "null"}(ok:${s4.ok ?? "?"}/fail:${s4.fail ?? "?"}/total:${s4.total ?? "?"})`,
    portsClosed: pc ? `${(pc.closed || []).length}口已关` : "—",
    errors: errors.map(t => ({ book: clean(normBook(t.bookName)), platform: platformOf(t.l1spec), account: t.account || "A", phase: clean(t.phase || ""), msg: clean(t.errorMsg).slice(0, 80) })),
  };
}

// ───────────────────────── csv 逃生档（零依赖） ─────────────────────────
function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function writeCsv(batchId, rows) {
  const heads = COLUMNS.map(c => c.name);
  // UTF-8 BOM：Excel 打开中文不乱码
  // FG 写 ="637316631" 防 Excel 把 19 位 FG 当数字丢精度——含双引号故 CSV 层会再转义成 "=""…"""，
  // 解析回单元格即 ="637316631"（Excel 视作公式返回文本），这是预期行为不是 bug
  const lines = [heads.map(csvEscape).join(",")];
  for (const r of rows) {
    lines.push(heads.map(h => {
      let v = r[h];
      if (h === "FG" && v) v = `="${v}"`;
      return csvEscape(v);
    }).join(","));
  }
  const f = path.join(TMP, `report-${batchId}.csv`);
  fs.writeFileSync(f, "\uFEFF" + lines.join("\r\n") + "\r\n", "utf8");
  return f;
}

// ───────────────────────── 飞书 ─────────────────────────
function loadCfg() {
  if (!fs.existsSync(CFG_REPORT)) return { error: `配置缺失：${CFG_REPORT}` };
  let r;
  try { r = JSON.parse(fs.readFileSync(CFG_REPORT, "utf8")); } catch (e) { return { error: `配置解析失败：${e.message}` }; }
  if (!r.appToken || !r.tableId) return { error: "config-report.json 缺 appToken/tableId" };
  if (!fs.existsSync(CFG_BRIDGE)) return { error: `凭据文件缺失：${CFG_BRIDGE}` };
  let b;
  try { b = JSON.parse(fs.readFileSync(CFG_BRIDGE, "utf8")); } catch (e) { return { error: `凭据文件解析失败：${e.message}` }; }
  if (!b.feishuAppId || !b.feishuAppSecret) return { error: "bridge/config.json 缺 feishuAppId/feishuAppSecret" };
  return { appToken: r.appToken, tableId: r.tableId, chatId: r.feishuReportChatId || "", appId: b.feishuAppId, appSecret: b.feishuAppSecret };
}

let TOKEN = "", TOKEN_AT = 0;
async function token(cfg) {
  if (TOKEN && Date.now() - TOKEN_AT < 90 * 60 * 1000) return TOKEN; // tenant_access_token 有效期 2h，缓存 90min 保守复用
  const res = await fetch(`${FEISHU_HOST}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: cfg.appId, app_secret: cfg.appSecret }),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.tenant_access_token) throw new Error(`换 token 失败 code=${j.code} ${j.msg || ""}`);
  TOKEN = j.tenant_access_token; TOKEN_AT = Date.now();
  return TOKEN;
}
const api = async (cfg, method, p, body) => {
  const res = await fetch(`${FEISHU_HOST}/open-apis${p}`, {
    method, headers: { Authorization: `Bearer ${await token(cfg)}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (j.code !== 0) { const e = new Error(`${p} → code=${j.code} ${j.msg || ""}`); e.detail = j; throw e; }
  return j.data;
};

/** 自动建列：表里只有默认「文本」1 列时补建 14 列；已有目标列则跳过（幂等） */
async function ensureColumns(cfg) {
  const d = await api(cfg, "GET", `/bitable/v1/apps/${cfg.appToken}/tables/${cfg.tableId}/fields?page_size=100`);
  const existing = (d.items || []).map(f => f.field_name);
  const missing = COLUMNS.filter(c => !existing.includes(c.name));
  if (!missing.length) return { created: 0, existing };
  const built = [];
  for (const c of missing) {
    const body = { field_name: c.name, type: c.type };
    if (c.options) body.property = { options: c.options.map(name => ({ name })) };
    await api(cfg, "POST", `/bitable/v1/apps/${cfg.appToken}/tables/${cfg.tableId}/fields`, body);
    built.push(c.name);
  }
  return { created: built.length, existing, built };
}

/** 幂等：按 batchId 查已有记录，返回「书名|账号」键集合（对发同书两行须含账号） */
async function existingKeys(cfg, batchId) {
  const keys = new Set();
  let pageToken = "";
  for (let i = 0; i < 20; i++) {
    const q = `/bitable/v1/apps/${cfg.appToken}/tables/${cfg.tableId}/records/search?page_size=200${pageToken ? `&page_token=${pageToken}` : ""}`;
    const d = await api(cfg, "POST", q, { filter: { conjunction: "and", conditions: [{ field_name: "batchId", operator: "is", value: [batchId] }] } });
    for (const it of d.items || []) {
      const f = it.fields || {};
      const pick = v => Array.isArray(v) ? v.map(x => x.text ?? x).join("") : (v && typeof v === "object" ? (v.text ?? v.name ?? "") : (v ?? ""));
      keys.add(`${normBook(pick(f["书名"]))}|${pick(f["账号"]) || "A"}`);
    }
    if (!d.has_more) break;
    pageToken = d.page_token || "";
  }
  return keys;
}

const cellText = v => Array.isArray(v) ? v.map(x => x.text ?? x).join("") : v;
async function writeBitable(cfg, batchId, rows) {
  const cols = await ensureColumns(cfg);
  const done = await existingKeys(cfg, batchId);
  const fresh = rows.filter(r => !done.has(`${r["书名"]}|${r["账号"]}`));
  const dup = rows.length - fresh.length;
  let created = 0;
  for (let i = 0; i < fresh.length; i += 400) {
    const chunk = fresh.slice(i, i + 400);
    const d = await api(cfg, "POST", `/bitable/v1/apps/${cfg.appToken}/tables/${cfg.tableId}/records/batch_create`, {
      records: chunk.map(r => ({
        fields: Object.fromEntries(Object.entries(r).map(([k, v]) => {
          if (k === "写入时间") return [k, Number(v)];
          if (k === "FG") return [k, String(v)];           // 强制文本，防 double 丢精度
          if (["账号", "档位", "平台", "结果"].includes(k)) return [k, String(v)];
          return [k, cellText(v)];
        })),
      })),
    });
    created += (d.records || []).length;
  }
  return { created, skipped: dup, columnsCreated: cols.created };
}

/** 推送工作群/单发：写表成功后调用；失败绝不影响报表（由调用方捕获） */
async function pushMsg(cfg, text, receiveIdType, receiveId) {
  await api(cfg, "POST", `/im/v1/messages?receive_id_type=${receiveIdType}`, {
    receive_id: receiveId, msg_type: "text", content: JSON.stringify({ text }),
  });
}

// ───────────────────────── 主流程 ─────────────────────────
function usageExit(msg) { console.error(msg); process.exit(4); }

const loaded = ARGS.gateway
  ? await loadRemote(ARGS.batchId, ARGS.gateway, ARGS.header)
  : loadLocal(ARGS.batchId);
if (loaded.error) usageExit(loaded.error);

const v = validate(loaded.batch, ARGS.batchId, ARGS.expect);
if (v.code !== 0) { console.error(`❌ ${v.msg}`); process.exit(v.code); }

const rows = buildRows(loaded.batch, ARGS.batchId);
const sum = summarize(loaded.batch, v.tasks);

function loadCfgSync() {
  try { const r = JSON.parse(fs.readFileSync(CFG_REPORT, "utf8")); return { appToken: r.appToken || "", tableId: r.tableId || "" }; } catch { return { appToken: "", tableId: "" }; }
}
const tableUrl = (() => { const c = loadCfgSync(); return c.appToken ? `https://dcn7cgdyknwb.feishu.cn/base/${c.appToken}?table=${c.tableId}` : "(未配置表格)"; })();

const lines = [];
lines.push(`✅ 校验通过 batchId=${ARGS.batchId} 共 ${sum.total} 本（成功${sum.success}/失败${sum.fail}，核验${sum.verify}，stage4 ${sum.stage4}，${sum.portsClosed}）`);
let writeErr = "";
if (!ARGS.noWrite) {
  const cfg = loadCfg();
  if (cfg.error) { writeErr = cfg.error; }
  else {
    try {
      const r = await writeBitable(cfg, ARGS.batchId, rows);
      lines.push(`📊 飞书表已写入：新增 ${r.created} 行` + (r.skipped ? `，幂等跳过 ${r.skipped} 行` : "") + (r.columnsCreated ? `，自动建列 ${r.columnsCreated} 列` : ""));
    } catch (e) {
      writeErr = `飞书写入失败：${e.message}`;
    }
  }
}
if (ARGS.out === "csv" || ARGS.out === "both" || (!ARGS.noWrite && writeErr)) {
  try { const f = writeCsv(ARGS.batchId, rows); lines.push(`📄 csv 已落盘：${f}` + (writeErr ? "（飞书故障兜底）" : "")); }
  catch (e) { if (writeErr) { console.error(`❌ ${writeErr}\n❌ csv 兜底也失败：${e.message}`); process.exit(5); } }
}
if (writeErr) lines.push(`⚠️ ${writeErr}`);

lines.push(`📊 表格：${tableUrl}`);

if (sum.errors.length) {
  lines.push("⚠️ 待裁决：");
  for (const e of sum.errors) lines.push(`  · 《${e.book}》 ${e.platform} 账号${e.account} ${e.phase} —— ${e.msg}`);
} else {
  lines.push("🎉 无待裁决条目");
}

// ───────────────────────── 群推送（2026-10-23 作者令「不要给机器人限制太多，和主代理输出一致」） ─────────────────────────
// 全量明细：成功行含 书名/账号/档位/命名码/FG/推广链接/推广参数/strategyId，待裁决含完整 errorMsg。
// 格式取「每本一块」而非 markdown 表格：推广链接普遍 150~250 字符，表格列在手机上必然折行成一团。
// 超长自动分片（飞书 text 单条上限宽裕，这里按 3000 字符切，保证手机一屏可读）。
function renderFullReport(batchId, rows, sum) {
  const ok = rows.filter(r => r["结果"] === "成功");
  const bad = rows.filter(r => r["结果"] !== "成功");
  const L = [];
  L.push(`${sum.fail ? "⚠️" : "✅"} V3 跑书报表 ${batchId}`);
  L.push(`成功 ${sum.success} / 失败 ${sum.fail} / 总数 ${sum.total}｜核验 ${sum.verify}｜stage4 ${sum.stage4}｜${sum.portsClosed}`);
  L.push("");
  L.push(`【成功明细 ${ok.length} 本】`);
  ok.forEach((r, i) => {
    L.push(`── ${i + 1}. 《${r["书名"]}》 账号${r["账号"]}·${r["档位"]}·${r["平台"]}`);
    L.push(`命名码：${r["命名码"] || "—"}`);
    L.push(`FG：${r["FG"] || "—"}`);
    L.push(`推广链接：${r["推广链接"] || "—"}`);
    L.push(`推广参数：${r["推广参数"] || "—"}`);
    L.push(`strategyId：${r["strategyId"] || "—"}`);
  });
  if (bad.length) {
    L.push("");
    L.push(`【待裁决 ${bad.length} 本】`);
    bad.forEach((r, i) => {
      L.push(`── ${i + 1}. 《${r["书名"]}》 账号${r["账号"]}·${r["档位"]}·${r["平台"]}·${r["phase"] || "—"}`);
      L.push(`FG：${r["FG"] || "—"}　strategyId：${r["strategyId"] || "—"}`);
      L.push(`错误：${r["errorMsg"] || "—"}`);
    });
  }
  L.push("");
  L.push(`📊 明细表：${tableUrl}`);
  return L.join("\n");
}

function chunkText(s, max = 3000) {
  if (s.length <= max) return [s];
  const out = []; let buf = "";
  for (const line of s.split("\n")) {
    // 单行就超长（超长推广链接/错误信息）→ 硬切，避免死循环
    if (line.length > max) { if (buf) { out.push(buf); buf = ""; } for (let i = 0; i < line.length; i += max) out.push(line.slice(i, i + max)); continue; }
    if (buf.length + line.length + 1 > max) { out.push(buf); buf = line; } else { buf = buf ? buf + "\n" + line : line; }
  }
  if (buf) out.push(buf);
  return out;
}

let pushNote = "";
const cfg2 = loadCfg();
if (ARGS.push || ARGS.pushTo) {
  if (cfg2.error) pushNote = `⚠️ 推送跳过：${cfg2.error}`;
  else {
    const target = ARGS.pushTo ? { type: "open_id", id: ARGS.pushTo } : (cfg2.chatId ? { type: "chat_id", id: cfg2.chatId } : null);
    if (!target) pushNote = "⚠️ 推送跳过：config 无 feishuReportChatId 且未传 --push-to";
    else {
      const body = renderFullReport(ARGS.batchId, rows, sum);
      // REPORT_DUMP=1 = 只打印推送体不发送（开发/核对用，零副作用）
      if (process.env.REPORT_DUMP === "1") {
        console.log(`\n===== 推送体（${body.length} 字符，${chunkText(body).length} 条，未发送）=====\n${body}`);
        pushNote = "🧪 REPORT_DUMP=1：仅预览未发送";
      } else {
        const parts = chunkText(body);
        try {
          for (let i = 0; i < parts.length; i++) {
            const head = parts.length > 1 ? `[${i + 1}/${parts.length}]\n` : "";
            await pushMsg(cfg2, head + parts[i], target.type, target.id);
          }
          pushNote = `📨 已推送 ${parts.length} 条 → ${target.type === "chat_id" ? "工作群" : "本人(飞书)"}${target.type === "open_id" ? "（open_id 不回显）" : ""}`;
        } catch (e) { pushNote = `⚠️ 推送失败（不影响报表）：${e.message}`; }
      }
    }
  }
}
if (pushNote) lines.push(pushNote);

console.log(lines.join("\n"));
