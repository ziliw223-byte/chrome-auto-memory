// runner/l6-status.mjs —— L6 图文素材上传面板 · 状态真值库（2026-11-07 立项，镜像 l5-status 范式）
// 真值源只有两个，零新造埋点：
//   ① runner/tmp/l6-state.json —— l6-orch.mjs 写的编排状态（参数/单元/两步起止/错误原文）
//   ② runner/tmp/l6-events.jsonl —— 编排事件流（每行 {ts,run_id,unit,step,event,...}，面板日志尾巴用）
// 纪律: 删除仅当该单元上传+建组全绿（l6-orch 内部调用）；凭据禁碰；日志只读。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { detectDesktop } from './l5-status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STATE_PATH = path.join(HERE, 'tmp', 'l6-state.json');
export const EVENTS_PATH = path.join(HERE, 'tmp', 'l6-events.jsonl');
export const LOCK_PATH = path.join(HERE, 'tmp', 'l6-orch.lock');
export const SHELF_PATH = path.join(HERE, 'tmp', 'l6-shelf.json');
export const REQ_DIR = path.join(HERE, 'tmp');
// 桌面（2026-11-11 机器D 接入根治）：复用 l5-status.detectDesktop 按机探测（L5_DESKTOP 可覆盖；原写死机器1 lenovo 桌面，D 机/机器C 必报「目录不存在」）
export const DESKTOP = detectDesktop();
// 2026-11-12 作者令：DEFAULT_SRC（Desktop/图文素材 缺省源目录）彻底删除 —— L6 无任何缺省路径

// ── 状态文件（原子写） ──
export function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { return null; }
}
export function writeState(obj) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    const tmp = STATE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, STATE_PATH);
    return true;
  } catch { return false; }
}

// ── 结果仓库台账（按单元名去重；清运行表不清仓库） ──
export function readShelf() {
  try { const o = JSON.parse(fs.readFileSync(SHELF_PATH, 'utf8')); return Array.isArray(o) ? o : []; } catch { return []; }
}
export function writeShelf(arr) {
  try {
    fs.mkdirSync(path.dirname(SHELF_PATH), { recursive: true });
    const tmp = SHELF_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Array.isArray(arr) ? arr : [], null, 2));
    fs.renameSync(tmp, SHELF_PATH);
    return true;
  } catch { return false; }
}
export function mergeShelf(shelf, live) {
  const m = new Map();
  for (const r of shelf || []) if (r && r.name) m.set(r.name, r);
  for (const r of live || []) if (r && r.name) m.set(r.name, r);
  return [...m.values()];
}

// ── 单实例锁（mkdir 原子抢锁；死 pid 陈锁接管） ──
export function lockInfo() {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(LOCK_PATH, 'owner.json'), 'utf8'));
    let alive = false;
    if (o?.pid) {
      try { process.kill(o.pid, 0); alive = true; }
      catch (e) { alive = e?.code === 'EPERM'; }
    }
    return { pid: o?.pid || 0, alive, ts: o?.ts || 0 };
  } catch { return { pid: 0, alive: false, ts: 0 }; }
}
export function acquireLock(selfPid = process.pid) {
  try { fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true }); } catch {}
  for (let i = 0; i < 3; i++) {
    try {
      fs.mkdirSync(LOCK_PATH);
      fs.writeFileSync(path.join(LOCK_PATH, 'owner.json'), JSON.stringify({ pid: selfPid, ts: Date.now() }));
      return { ok: true };
    } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, err: String(e.message || e) };
      const inf = lockInfo();
      if (inf.pid === selfPid) return { ok: true };
      if (inf.alive) return { ok: false, busy: inf };
      try { fs.rmSync(LOCK_PATH, { recursive: true, force: true }); } catch {}
    }
  }
  return { ok: false, err: '锁争用' };
}
export function releaseLock(selfPid = process.pid) {
  try { const inf = lockInfo(); if (!inf.pid || inf.pid === selfPid) fs.rmSync(LOCK_PATH, { recursive: true, force: true }); } catch {}
}

// ── 事件尾巴（日志面板用） ──
export function readEvents(n = 300) {
  let raw = ''; try { raw = fs.readFileSync(EVENTS_PATH, 'utf8'); } catch { return []; }
  const lines = raw.split('\n').filter(Boolean).slice(-Math.max(1, Math.min(2000, n)));
  const out = [];
  for (const l of lines) { try { out.push(JSON.parse(l)); } catch { out.push({ ts: null, event: 'raw', data: l }); } }
  return out;
}

const PHASE_LABEL = {
  init: '待命', pre: '准备段', upload: '上传中', group: '建组中',
  cleanup: '清理本地源', done: '完成', failed: '失败',
};
const PHASE_RAIL = { init: '准备', pre: '准备', upload: '上传', group: '建组', cleanup: '清理', done: '完成', failed: '失败' };

const ms = (a, b, now) => (a ? Math.max(0, Date.parse(b || new Date(now).toISOString()) - Date.parse(a)) : null);

// ── 主推导：state → 面板状态包 ──
// 2026-11-12 雷霆战机 L6 根治：第三参 childAlive（缺省 false，旧调用零扰动）+ 中断态显式识别
//   （镜像 l5-status.mjs 242 行签名 / 299-302 孤儿三件套 / 389 rail / 408-412 中断渲染）。
export function deriveStatus(state, now = Date.now(), childAlive = false) {
  // ── 中断态（孤儿）：非终态 + 单实例锁已死 + 面板无在跑子进程 + 启动宽限 20s 已过 ──
  //    面板被强杀/重启后编排进程消失，state 仍停在「进行中」= 僵尸（重启后「上传中」跳秒的根因）。
  const TERMINAL = ['done', 'failed'];
  const startedMs = state?.started_at ? Date.parse(state.started_at) : NaN;
  const fresh = Number.isFinite(startedMs) && (now - startedMs) < 20000;   // 刚启动：锁可能尚未落盘，宽限防误判
  const interrupted = !!state && !TERMINAL.includes(state.phase) && !lockInfo().alive && !childAlive && !fresh;
  const units = state?.units || [];
  const summary = { '待运行': 0, '上传中': 0, '建组中': 0, '成功': 0, '失败': 0, '已移除': 0 };
  const rows = []; const results = [];
  let upDone = 0, grpDone = 0;

  for (const u of units) {
    let stage = '待运行';
    if (u.stage === 'done') stage = '成功';
    else if (u.stage === 'failed') stage = '失败';
    else if (u.stage === 'removed') stage = '已移除';        // 2026-11-11 运行中被移除的单元（不再执行）
    else if (u.stage === 'uploading') stage = '上传中';
    else if (u.stage === 'uploaded' || u.stage === 'grouping') stage = '建组中';

    let up_ms = u.upload?.start ? ms(u.upload.start, u.upload.end, now) : null;
    let grp_ms = u.group?.start ? ms(u.group.start, u.group.end, now) : null;
    let running = null;
    if (stage === '上传中') running = { seg: 'up', ms: ms(u.upload?.start, null, now) };
    if (stage === '建组中') running = { seg: 'grp', ms: ms((u.group?.start || u.upload?.end), null, now) };
    // 行级中断渲染（2026-11-12）：进行中的行不再出 ▶ 跳秒、耗时不再增长（冻结为 —）
    if (interrupted && (stage === '上传中' || stage === '建组中')) {
      running = null;
      if (stage === '上传中') up_ms = null; else grp_ms = null;
    }

    if (u.stage === 'done') { upDone++; grpDone++; results.push({ name: u.name, unit: u.key, imgs: u.expect || 0, group_id: u.group?.id || null, at: u.group?.end || u.upload?.end || null }); }
    else {
      if (u.upload?.end && u.upload.code === 0) upDone++;
      if (u.group?.end && u.group.code === 0) grpDone++;
    }
    summary[stage] = (summary[stage] || 0) + 1;
    rows.push({
      key: u.key, name: u.name, kw: u.kw, path: u.path, expect: u.expect || 0,
      stage, err: u.err || null, fail_stage: u.fail_stage || null,
      up_ms, grp_ms, running,
      up_done: u.upload?.done ?? null, up_total: u.upload?.total ?? u.expect ?? null,
      up_sub: u.upload?.sub || null, grp_sub: u.group?.sub || null,
      upload: u.upload ? { start: u.upload.start, end: u.upload.end || null, code: u.upload.code ?? null } : null,
      group: u.group ? { start: u.group.start, end: u.group.end || null, code: u.group.code ?? null, id: u.group.id || null } : null,
    });
  }

  const phaseFailed = state?.phase === 'failed';
  // 2026-11-11：成功或已移除都算「过了」（运行中移除的单元不阻断完成判定）
  const allOk = units.length > 0 && units.every(u => u.stage === 'done' || u.stage === 'removed');
  let rail;
  if (allOk) rail = '完成';
  else if (phaseFailed) rail = '失败';
  else if (interrupted) rail = '已中断';
  else rail = PHASE_RAIL[state?.phase] || '准备';
  // 阶段细分：以「当前在跑的单元」为准（横杆一眼看出 上传中/建组中）
  if (!phaseFailed && !allOk && !interrupted) {
    const act = rows.find(r => r.stage === '上传中') || rows.find(r => r.stage === '建组中');
    if (act) rail = act.stage === '上传中' ? '上传' : '建组';
    else if (state?.phase === 'group') rail = '建组';
    else if (state?.phase === 'upload') rail = '上传';
  }

  const total = units.filter(u => u.stage !== 'removed').length;   // 进度分母不含已移除（2026-11-11）
  const pct = total ? Math.round(((upDone * 0.5 + grpDone * 0.5) / total) * 100) : 0;
  const curIndex = rows.findIndex(r => r.stage !== '成功' && r.stage !== '已移除');

  return {
    ok: true, run_id: state?.run_id || null, phase: state?.phase || 'init',
    phase_label: interrupted ? '已中断' : (PHASE_LABEL[state?.phase] || state?.phase || '待命'),
    rail, running: !!state && !TERMINAL.includes(state.phase) && !interrupted,
    interrupted,                                                          // 2026-11-12 中断态显式标记（非中断路径=false，既有字段值不变）
    failed: phaseFailed,
    error: state?.error || (interrupted ? {
      stage: '中断', code: null, at: state?.started_at || null,
      tail: `编排进程已消失（面板重启/被强杀）—— 批次中断于「${PHASE_LABEL[state?.phase] || state?.phase}」`,
    } : null),
    started_at: state?.started_at || null, ended_at: state?.ended_at || null,
    params: state?.params || null,
    dry: !!state?.params?.dry,
    total, pct, cur_index: curIndex >= 0 ? curIndex + 1 : total,
    summary, stage_progress: { 上传: [upDone, total], 建组: [grpDone, total] },
    seg_ms: {
      上传: units.reduce((a, u) => a + (u.upload?.start && u.upload?.end ? Date.parse(u.upload.end) - Date.parse(u.upload.start) : 0), 0) || null,
      建组: units.reduce((a, u) => a + (u.group?.start && u.group?.end ? Date.parse(u.group.end) - Date.parse(u.group.start) : 0), 0) || null,
    },
    books: rows, results,
    deleted: state?.deleted || {},
  };
}

// ── 清运行表（备份状态 + 清事件；结果仓库不动） ──
export function clearRun() {
  const out = { ok: true, backed: null };
  try {
    if (fs.existsSync(STATE_PATH)) {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const bak = STATE_PATH.replace(/\.json$/, `-${ts}.json`);
      fs.renameSync(STATE_PATH, bak);
      out.backed = path.basename(bak);
    }
  } catch (e) { out.ok = false; out.err = String(e.message || e); }
  try { fs.writeFileSync(EVENTS_PATH, ''); } catch {}
  return out;
}
