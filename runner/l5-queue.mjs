// runner/l5-queue.mjs — L5 追加队列 + 失败隔离闸（2026-11-10 作者拍板 P2 四点，本窗口新建）
//
// 作者拍板原文（2026-11-10）：
//   ① 追加入口只放开「书单+画像」，条数/日期/阶段仍锁
//   ② 台账命中「已成功」→ 默认跳过并提示（不弹窗问）
//   ③ 同一根因连挂 3 本 → 队列整体 paused（全停等作者）
//   ④ 下一批全自动开跑（无二次确认）；失败类仍受③闸约束
//
// 模型：运行中追加 → 查重入队（FIFO）→ 当前批收尾后自动接续下一群（同 dir+同参数快照合并成批）。
// 查重三层：L1 队列内同(画像,书)在队/在跑 → dup；L2 台账/队史已成功（同画像）→ done 跳过；
//           L3 平台提交段既有「同名任务已存在→幂等跳过」兜底（不在本模块）。
// 隔离三档与本模块的关系：单书失败=tt5-orch 项4 已在批内隔离（记账继续、带失败收尾）；
//           段级自愈=orch 内 keepalive 换票/端口自拉起；根因全停=本模块 gate（同键连挂≥3 或 硬根因码）。
// 真源文件：runner/tmp/l5-queue.json（与 l5-state.json 同目录；只由 panel 读写，跑手不碰）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const QUEUE_PATH = process.env.L5_QUEUE_PATH || path.join(HERE, 'tmp', 'l5-queue.json');   // env 仅供自检隔离（生产缺省不变）
export const GATE_LIMIT = 3;                       // 作者拍板③：连挂 3 本
// 硬根因码（命中即全停，不等计数）：3=登录/会话类（换票后仍失效）、7=锁冲突、-1=spawn 崩
export const HARD_PAUSE_CODES = new Set([3, 7, -1]);

const empty = () => ({ entries: [], gate: { key: '', count: 0, paused: false, note: '' }, updated: null });

export function readQueue() {
  try {
    const q = JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8'));
    if (!q || !Array.isArray(q.entries)) return empty();
    return { ...empty(), ...q, gate: { ...empty().gate, ...(q.gate || {}) } };
  } catch { return empty(); }
}
export function writeQueue(q) {
  try {
    fs.mkdirSync(path.dirname(QUEUE_PATH), { recursive: true });
    q.updated = new Date().toISOString();
    const tmp = QUEUE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(q, null, 2));
    fs.renameSync(tmp, QUEUE_PATH);                 // 原子落盘
    return true;
  } catch { return false; }
}

export function counts(q) {
  const c = { queued: 0, running: 0, done: 0, failed: 0 };
  for (const e of q.entries) if (c[e.status] !== undefined) c[e.status]++;
  return c;
}

/**
 * 入队（判重在本函数内：L1 队列、L2 由调用方给入 doneHint 前置判定结果）
 * @returns {{book:string, result:'queued'|'dup'|'done'|'running'|'no-file', note?:string}}
 */
export function enqueue(q, { book, dir, fold, params, blocked }) {
  if (blocked) return { book, result: blocked.result, note: blocked.note };
  const live = q.entries.some(e => e.dir === dir && e.book === book && (e.status === 'queued' || e.status === 'running'));
  if (live) return { book, result: 'dup', note: '已在队列（同画像同书）' };
  // 2026-11-11 根治「失败书可被重复入队」（xdn 实锤：批失败后客户手动再入队 → 同书两条 queued 会跑两遍；
  //   事故书失败记录在此 → 手动重入与 retryFailed 双路各造一条）：失败记录也算在系统 → 引导走「重试」断点续跑
  const dead = q.entries.some(e => e.dir === dir && e.book === book && e.status === 'failed');
  if (dead) return { book, result: 'dup', note: '该书已有失败记录 → 请用「重试」按钮断点续跑（禁重复入队）' };
  const id = `q${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  q.entries.push({ id, book, dir, fold, params, status: 'queued', added_at: new Date().toISOString() });
  return { book, result: 'queued' };
}

/** 下一群：FIFO 取最老 queued 的 (dir+参数快照) 群；同群=同 dir 同参数（画像/日期/条数/前缀/上传层级/阶段全同） */
export function nextGroup(q) {
  const first = q.entries.find(e => e.status === 'queued');
  if (!first) return null;
  const sig = e => JSON.stringify([e.dir, e.params]);
  const s0 = sig(first);
  const group = q.entries.filter(e => e.status === 'queued' && sig(e) === s0);
  return { ids: group.map(e => e.id), books: group.map(e => e.book), dir: first.dir, fold: first.fold, params: first.params };
}
export function markStatus(q, ids, status, extra = {}) {
  const set = new Set(ids);
  let n = 0;
  for (const e of q.entries) if (set.has(e.id) && e.status !== 'done') {
    Object.assign(e, { status, ...extra });
    // 2026-11-11 根治「排队行残留完成时间」（丹妮机实锤：retryFailed 退回后 queued 条目仍带 done_at，
    //   状态行自相矛盾=排队中却显示完成时间）：置回排队/重跑态 = 重新开始 → 清掉完成时间与错误残渣
    if (status === 'queued' || status === 'running') { if (!('done_at' in extra)) delete e.done_at; if (!('err' in extra)) delete e.err; }
    n++;
  }
  return n;
}

/**
 * 批末结算：把该 dir 下 running 的条目按 deriveStatus 行判 done/failed
 * @param {{failUnmatched?:boolean}} [opt] 2026-11-11 根治「假跑」：failUnmatched=true 且 rows 非空时，
 *   该 dir 下匹配不到结果行的 running 条目判失败（原逻辑 continue 跳过 → 条目永卡 running=假跑，面板显示在跑实际无进程）
 */
export function settleRunning(q, dir, rows, opt = {}) {
  let done = 0, failed = 0;
  const norm = s => String(s || '').trim().replace(/\.txt$/i, '');          // 行名/队列名带不带 .txt、首尾空格差异归一
  for (const e of q.entries) {
    if (e.status !== 'running' || e.dir !== dir) continue;
    const list = rows || [];
    const r = list.find(x => x && x.name === e.book) || list.find(x => x && norm(x.name) === norm(e.book));
    if (!r) {
      if (opt.failUnmatched && list.length) {                              // rows 拿到了却无该书行 → 本批没跑它/书名对不上，判失败等作者补跑（禁自动补跑）
        e.status = 'failed'; e.err = '批末未结算：结果行无该书（未执行或书名不匹配）→ 判失败，需作者补跑';
        e.fail_stage = 'unsettled'; e.done_at = new Date().toISOString(); failed++;
      }
      continue;
    }
    if (r.stage === '成功') { e.status = 'done'; e.done_at = new Date().toISOString(); delete e.err; done++; }
    else if (r.stage === '失败') { e.status = 'failed'; e.err = r.err || '失败'; e.fail_stage = r.fail_stage || null; failed++; }
  }
  return { done, failed };
}

/** 失败闸（作者拍板③）：同键连挂计数；命中硬根因码直接全停；全成时由调用方 gateReset */
export function gateOnFailure(q, key, n, hard = false) {
  const k = String(key || 'unknown');
  if (q.gate.key === k) q.gate.count += Math.max(1, n | 0);
  else { q.gate.key = k; q.gate.count = Math.max(1, n | 0); }
  if (hard || q.gate.count >= GATE_LIMIT) {
    q.gate.paused = true;
    q.gate.note = hard ? `根因类错误（${k}）→ 立即全停等作者` : `同一根因连挂 ${q.gate.count} 本（${k}）→ 全停等作者`;
  }
  return q.gate;
}
export function gateReset(q) { q.gate.key = ''; q.gate.count = 0; return q.gate; }        // 全成断链
export function gateResume(q) { q.gate.paused = false; q.gate.count = 0; q.gate.note = ''; q.gate.key = ''; return q.gate; }

/** 队列状态摘要（面板 /api/l5/queue 用） */
export function summarize(q) {
  return { counts: counts(q), gate: q.gate, items: q.entries.slice(-50).reverse().map(e => ({
    id: e.id, book: e.book, fold: e.fold, status: e.status, added_at: e.added_at, done_at: e.done_at || null, err: e.err || null,
  })) };
}
