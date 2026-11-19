// runner/l5-free-queue.mjs —— L5 平台免费内容 · 批量书单队列（2026-11-12 spec）
//
// spec：docs/superpowers/specs/2026-11-12-L5-free批量书单队列-design.md
// 两段式提速：docs/superpowers/specs/2026-11-12-L5-free两段式提交提速-design.md（五值状态机+双段选路）
// 边界：**独立文件**，与 txt 队列 l5-queue.mjs 互不串账（形状对齐、纯函数风格一致）。
// 模型：入队三层查重（L1 队内 dup / L2 本队历��� done→skip / L3 平台同名幂等在 tt-free1）→
//       FIFO 按参数签名分组 → 两段式（有 queued 先提交即退、空了再逐本收尾）→ 退出码结算 → 熔停三分桶（5/10/8）。
// 状态机：queued → running(gen) → submitted → running(fin) → done/failed（submitted 带 snap=state 快照，供 fin 段 resume）
// 真源文件：runner/tmp/l5-free-queue.json（L5_FREE_QUEUE_PATH 仅供自检隔离，生产缺省不变）。
// 红线：单本失败只记账不自动补跑；重试唯一入口=面板「重试失败项」。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FREE_QUEUE_PATH = process.env.L5_FREE_QUEUE_PATH || path.join(HERE, 'tmp', 'l5-free-queue.json');
// 熔停线 = free-orch 实测口径（作者 2026-11-12 拍板沿用）：HTTP400×5 / exit5×10 / exit2×8
// 2026-11-14 作者令②（放宽熔断）：硬根因码 exit3/7/-1 由「立即全停」改为计数，同类连挂 3 本才熔停 → 纳入自动解除
export const GATE_THRESHOLDS = { http400: 5, exit2: 8, exit3: 3, exit7: 3, exitm1: 3 };   // exit5 已移除=无限不熔（作者 2026-11-13 令「阈值能不能改成无限」：跨平台回退的 exit5 属正常业务；真·全平台无书由调度引擎 exit5×10 熔断兜底）
export const BUCKET_KEYS = ['http400', 'exit5', 'exit2', ...Object.keys(GATE_THRESHOLDS)];   // 分桶键全集（去重由 Set 语义天然保证，重复键无害）

const empty = () => ({ entries: [], gate: { paused: false, note: '', buckets: Object.fromEntries(BUCKET_KEYS.map(k => [k, 0])) }, updated: null });

export function readFreeQueue() {
  try {
    const q = JSON.parse(fs.readFileSync(FREE_QUEUE_PATH, 'utf8'));
    if (!q || !Array.isArray(q.entries)) return empty();
    const g0 = empty().gate, gq = q.gate || {};
    return { ...empty(), ...q, gate: { ...g0, ...gq, buckets: { ...g0.buckets, ...(gq.buckets || {}) } } };
  } catch { return empty(); }
}

export function writeFreeQueue(q) {
  try {
    fs.mkdirSync(path.dirname(FREE_QUEUE_PATH), { recursive: true });
    q.updated = new Date().toISOString();
    const tmp = FREE_QUEUE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(q, null, 2));
    fs.renameSync(tmp, FREE_QUEUE_PATH);                 // 原子落盘
    return true;
  } catch { return false; }
}

/** 参数签名：键排序的规范 JSON（同签名 = 同批可合并成群；签名变了 = 新批） */
export const freeSig = params => JSON.stringify(Object.keys(params || {}).sort().map(k => [k, (params || {})[k]]));

export function counts(q) {
  const c = { queued: 0, running: 0, submitted: 0, done: 0, failed: 0 };
  for (const e of q.entries) if (c[e.status] !== undefined) c[e.status]++;
  return c;
}

/** 队列是否有活（queued|running|submitted）——panel 所有「有活才 kick/不关口」判定点统一走此函数，
 *  漏用 queued 单判 = 全部书到 submitted 后重启 panel 死锁（两段式 spec §3.3 ⛔ 根治项） */
export const freeHasWork = q => (q.entries || []).some(e => e.status === 'queued' || e.status === 'running' || e.status === 'submitted');

/**
 * 入队（三层查重）。回执三值全 spec 统一：queued / dup / skip（done 仅作条目状态字段存在）
 * @returns {{book:string, result:'queued'|'dup'|'skip', note?:string}}
 */
export function enqueueFree(q, { book, params }) {
  const b = String(book || '').trim();
  if (!b) return { book: b, result: 'dup', note: '空书名' };
  const s = freeSig(params);
  const live = q.entries.find(e => e.sig === s && e.book === b && (e.status === 'queued' || e.status === 'running' || e.status === 'submitted'));   // 两段式：submitted=已提交待收尾，仍在队（dup）
  if (live) return { book: b, result: 'dup', note: '已在队列（同参数同书）' };
  const ok = q.entries.find(e => e.sig === s && e.book === b && e.status === 'done');
  if (ok) return { book: b, result: 'skip', note: '本队列历史同参数已成功（默认跳过）' };
  // 失败书允许重入（free 失败主因=无书/环境，补跑口径与 free-orch re 同源）：先清同签名同书 failed 行防双行
  q.entries = q.entries.filter(e => !(e.sig === s && e.book === b && e.status === 'failed'));
  const id = `fq${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  q.entries.push({ id, book: b, sig: s, params, status: 'queued', added_at: new Date().toISOString() });
  return { book: b, result: 'queued' };
}

/** 下一群：最老 queued 的签名段（FIFO；同签名合并，跨签名排队不混批）——gen 段（提交）用 */
export function nextFreeGroup(q) {
  const first = q.entries.find(e => e.status === 'queued');
  if (!first) return null;
  const g = q.entries.filter(e => e.status === 'queued' && e.sig === first.sig);
  return { ids: g.map(e => e.id), books: g.map(e => e.book), params: first.params };
}

/** 下一收尾本：最老 submitted 条目（fin 段用；snap=gen 段 state 快照，spawn 前写回供 resume） */
export function nextFreeFin(q) {
  const e = q.entries.find(x => x.status === 'submitted');
  if (!e) return null;
  return { id: e.id, book: e.book, params: e.params, sig: e.sig, snap: e.snap || null };
}

/**
 * 双段选路（两段式 spec §3.3）：**有 queued 先提交，queued 空了再收尾**。
 * @returns {{phase:'gen', id, book, params, sig}|{phase:'fin', id, book, params, sig, snap}|null}
 * ⚠️ 只改 panel 侧闸不改此 selector = 闸放行但取书 null 仍静默不 spawn（spec §3.2 点名坑）
 */
export function nextFreeUnit(q) {
  const g = nextFreeGroup(q);
  if (g) return { phase: 'gen', id: g.ids[0], book: g.books[0], params: g.params, sig: freeSig(g.params) };
  const f = nextFreeFin(q);
  if (f) return { phase: 'fin', ...f };
  return null;
}

/** gen 段成功 → submitted + 存 state 快照（fin 段 resume 依赖）；清完成残渣与段标记 */
export function markSubmitted(q, id, snap) {
  const e = q.entries.find(x => x.id === id);
  if (!e) return false;
  e.status = 'submitted';
  e.snap = snap || null;
  delete e.done_at; delete e.err; delete e.exit; delete e.phase;
  return true;
}

/** 条目状态推进（queued/running/submitted/done/failed）；退回排队/开跑时清完成时间与错误残渣
 *  两段式：退 queued 清 snap（重提=作废旧快照）；submitted/running(fin) 保 snap（fin 段 resume 依赖） */
export function markFree(q, ids, status, extra = {}) {
  const set = new Set(ids);
  let n = 0;
  for (const e of q.entries) if (set.has(e.id)) {
    Object.assign(e, { status, ...extra });
    if (status === 'queued' || status === 'running' || status === 'submitted') {
      if (!('done_at' in extra)) delete e.done_at;
      if (!('err' in extra)) delete e.err;
      if (!('exit' in extra)) delete e.exit;
      if (status === 'queued' && !('snap' in extra)) delete e.snap;   // 重提作废旧快照
      if (status !== 'running' && !('phase' in extra)) delete e.phase;
    }
    n++;
  }
  return n;
}

/** 失败归因（spec §4 判据）：退出码优先，tail 正则兜底 400 类；非熔停类失败返回 null（只记账不计数） */
export function freeFailReason(code, tail) {
  if (+code === 5) return null;   // exit5 不再熔停计数（2026-11-13 作者令无限；只记账）
  if (+code === 2) return 'exit2';
  if (/HTTP\D{0,8}400\b/.test(String(tail || ''))) return 'http400';
  return null;
}

/** 熔停计数（按 reason 分桶并行；到阈值 → paused） */
export function freeGateOn(q, reason) {
  if (!(reason in GATE_THRESHOLDS)) return q.gate;
  const b = q.gate.buckets || (q.gate.buckets = Object.fromEntries(BUCKET_KEYS.map(k => [k, 0])));
  b[reason] = (b[reason] || 0) + 1;
  if (b[reason] >= GATE_THRESHOLDS[reason]) {
    q.gate.paused = true;
    q.gate.note = `连续 ${b[reason]} 本 ${reason}（阈值 ${GATE_THRESHOLDS[reason]}）→ 熔停等作者`;
  }
  return q.gate;
}
export function freeGateClear(q) { q.gate.buckets = Object.fromEntries(BUCKET_KEYS.map(k => [k, 0])); return q.gate; }   // 成功断链/手动重试清零（含 exit3/7/exitm1 新桶）
export function freeGateResume(q) { q.gate.paused = false; q.gate.note = ''; return freeGateClear(q); }     // 解除全停

/** 对账：running 但无主（无子进程、无外部锁）→ 按段分流退队（两段式 spec §3.2）：
 *  phase=gen → 退 queued（重提由 tt-free1 同名幂等 reused 兜底）；phase=fin → 退 submitted（保 snap 重新收尾）；
 *  旧条目无 phase 字段 → 按 gen 处理（=旧行为退 queued）。返回退队条数 */
export function reconcileFreeQueue(q, { childAlive = false, lockAlive = false } = {}) {
  if (childAlive || lockAlive) return 0;
  let n = 0;
  for (const e of q.entries) if (e.status === 'running') {
    if (e.phase === 'fin') { e.status = 'submitted'; delete e.phase; }
    else { e.status = 'queued'; delete e.phase; delete e.snap; }
    delete e.done_at; delete e.err; delete e.exit; n++;
  }
  return n;
}

/** 队列状态摘要（面板 GET /api/l5/free/queue 用）；items 带 phase（gen/fin 调试可见），snap 不外发（KB 级快照） */
export function summarizeFree(q) {
  return {
    counts: counts(q), gate: q.gate,
    items: q.entries.slice(-50).reverse().map(e => ({
      id: e.id, book: e.book, status: e.status, phase: e.phase || null, hasSnap: !!e.snap, added_at: e.added_at,
      done_at: e.done_at || null, err: e.err || null, exit: e.exit == null ? null : e.exit,
    })),
  };
}
