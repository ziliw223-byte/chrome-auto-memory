#!/usr/bin/env node
// tt5-retry.mjs —— L5 素材上传 · 单本书重试（2026-11-06 作者拍板：失败原因上屏，用户抉择）
// 用法: node tt5-retry.mjs --req <请求JSON>
//   请求: {book} （date/dir/prefix/deco/scro/port 一律取 runner/tmp/l5-state.json，禁改参）
// 语义: 从该书当前断点推进到成功 —— 未提交→提交；已提交未下齐→下载；未传齐→上传（回查全中才算成功）
// 纪律: 任一跑手非0 → state.error{stage:retry-*,code,tail} 落盘 → 停（不自动重试）；单实例锁与编排互斥
// stdout: NDJSON {type:stage|log|error|done}
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readState, writeState, readEvents, deriveStatus, cleanupHalf, finalizeIfDone,
  acquireLock, releaseLock, SLOT_PREFIX,
} from './l5-status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NODE_CANDIDATES = [process.env.L5_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
const NODE = NODE_CANDIDATES.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;

const ai = process.argv.indexOf('--req');
if (ai < 0 || !process.argv[ai + 1]) { console.log(JSON.stringify({ type: 'error', data: { stage: 'usage', code: 2, tail: '用法: tt5-retry.mjs --req <请求JSON>' } })); process.exit(2); }
let REQ; try { REQ = JSON.parse(fs.readFileSync(process.argv[ai + 1], 'utf8')); } catch (e) { console.log(JSON.stringify({ type: 'error', data: { stage: 'usage', code: 2, tail: e.message } })); process.exit(2); }

// 2026-11-07 断流根治：同 tt5-orch —— 面板退出即关读端，异步 EPIPE 未监听会直接崩，必须监听 error
try { process.stdout.on('error', () => {}); } catch {}
const emit = (type, data) => { try { process.stdout.write(JSON.stringify({ type, data }) + '\n'); } catch {} };
const nowISO = () => new Date().toISOString();
const normBook = b => { let s = String(b || '').trim(); if (!/\.txt$/i.test(s)) s += '.txt'; const i = s.toLowerCase().lastIndexOf('.txt'); return s.slice(0, i).trim() + '.txt'; };
const BOOK = normBook(REQ.book);

const state = readState();
if (!state?.run_id || !state.halves) { emit('error', { stage: 'retry-state', code: 4, tail: '无可重试的批次状态（请先运行第五阶段）' }); process.exit(4); }
if (!state.books.includes(BOOK)) { emit('error', { stage: 'retry-arg', code: 4, tail: `《${BOOK}》不在本批书单中` }); process.exit(4); }
// 2026-11-10 项6：单书重试按批次所选阶段推进（只生成的批不下载不上传；阶段缺省全选=旧状态零变化）
const rawST = state.stages || {};
const ST = { gen: rawST.gen !== false, dl: rawST.dl !== false, up: rawST.up !== false };
if (ST.up) ST.dl = true;

const lk = acquireLock();
if (!lk.ok) { emit('error', { stage: 'lock', code: 7, tail: lk.busy ? `已有运行中的 L5 批次（pid=${lk.busy.pid}）` : `锁失败: ${lk.err}` }); process.exit(7); }

let currentChild = null; let stopping = false;
process.on('SIGTERM', () => {
  stopping = true;
  try { currentChild?.kill('SIGTERM'); } catch {}
  try { state.phase = 'failed'; state.error = { stage: 'retry-stopped', code: 143, tail: '面板停止（用户点击停止）', at: nowISO() }; writeState(state); } catch {}
  emit('error', { stage: 'retry-stopped', code: 143, tail: '面板停止（用户点击停止）' });
  releaseLock(); process.exit(143);
});

function run(script, args, env = {}, opts = {}) {
  return new Promise(resolve => {
    const child = spawn(NODE, [path.join(ROOT, 'runner', script), ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    currentChild = child;
    let out = ''; const tail = []; let bufOut = '', bufErr = '';
    const line = (l, isErr) => { if (!l) return; if (!isErr) out += l + '\n'; tail.push(l); if (tail.length > 80) tail.shift(); emit('log', { line: l, tag: opts.tag || script, err: isErr }); };
    child.stdout.on('data', b => { bufOut += b; const p = bufOut.split('\n'); bufOut = p.pop(); p.forEach(l => line(l, false)); });
    child.stderr.on('data', b => { bufErr += b; const p = bufErr.split('\n'); bufErr = p.pop(); p.forEach(l => line(l, true)); });
    let timedOut = false;
    const tm = opts.timeoutMs ? setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch {} }, opts.timeoutMs) : null;
    const done = fn => { if (tm) clearTimeout(tm); currentChild = null; fn(); };
    child.on('error', e => done(() => resolve({ code: -1, out, tail: [...tail, 'spawn 错误: ' + e.message].join('\n') })));
    child.on('close', code => done(() => timedOut
      ? resolve({ code: -9, out, tail: [...tail, `[超时 ${Math.round((opts.timeoutMs || 0) / 60000)}min 被终止]`].join('\n') })
      : resolve({ code: code ?? -1, out, tail: tail.join('\n') })));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 2026-11-11 根治「批末关口后单书重试连不上」（配合批末空闲关口 9225/9231）：重试自带准备段——
//   同 tt5-orch pre 口径跑 tt5-pre（探活拉起 9231/创量口 + 会话预检换票）。端口/会话级失败（exit 2/3）才停；
//   exit 4/5（取ID/目录判空）不阻断——重试用 state.cl_ids 既有值，不依赖日期目录取ID
{
  emit('log', { line: '[retry-pre] 端口/会话准备段（tt5-pre）…', tag: 'pre' });
  const pre = await run('tt5-pre.mjs', [state.date || '', state.dir || '', String(state.port || '9225')], ST.up ? {} : { L5_SKIP_CL: '1' }, { tag: 'pre', timeoutMs: 8 * 60000 });
  if (pre.code === 2 || pre.code === 3) fail('retry-pre', pre.code, `准备段失败（端口/会话未就绪）exit=${pre.code}\n${pre.tail}`);
  if (pre.code !== 0) emit('log', { line: `[retry-pre] tt5-pre exit=${pre.code}（取ID/目录类，不阻断续跑：沿用批次既有 cl_ids）`, tag: 'pre' });
}

function fail(stage, code, tail) {
  try { state.phase = 'failed'; state.error = { stage, code, tail: String(tail || '').slice(-1500), at: nowISO() }; state.ended_at = nowISO(); writeState(state); } catch {}
  emit('error', { stage, code, tail: String(tail || '').slice(-1500) });
  emit('done', { ok: false, run_id: state.run_id });
  releaseLock();
  process.exit(Number.isInteger(code) && code > 0 && code < 200 ? code : 1);
}

async function keepaliveGate() {
  const ck = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: 'ka:check', timeoutMs: 3 * 60000 });
  if (ck.code === 0) return;
  if (ck.code === 3) {
    await run('cl-keepalive.mjs', [], { CL_PORT: state.port }, { tag: 'ka:refresh', timeoutMs: 5 * 60000 });
    const ck2 = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: 'ka:recheck', timeoutMs: 3 * 60000 });
    if (ck2.code === 0) return;
    fail('retry-keepalive', 3, `会话换票后仍失效\n${ck2.tail}`);
  }
  fail('retry-keepalive', ck.code, ck.tail);
}

(async () => {
  const rid = state.run_id;
  const row0 = deriveStatus(state, readEvents(rid)).books.find(x => x.name === BOOK);
  if (!row0) { emit('error', { stage: 'retry-arg', code: 4, tail: `《${BOOK}》状态不可读` }); process.exit(4); }
  if (row0.stage === '成功') { emit('done', { ok: true, run_id: rid, note: '该书已成功，无需重试' }); releaseLock(); process.exit(0); }

  const halfKey = Object.keys(state.halves).find(h => (state.halves[h]?.books || []).includes(BOOK))   // 方案2：组动态（A/B/C 通吃）
    || Object.keys(state.halves).find(h => (state.halves[h]?.all || []).includes(BOOK));
  if (!halfKey) { emit('error', { stage: 'retry-arg', code: 4, tail: `《${BOOK}》不在任何半份中（状态损坏，请重新运行）` }); process.exit(4); }
  const half = state.halves[halfKey];
  const staged = path.join(half.txt_dir, BOOK);
  const src = state.source_map?.[BOOK];
  if (!fs.existsSync(staged)) {
    if (src && fs.existsSync(src)) { fs.mkdirSync(half.txt_dir, { recursive: true }); fs.copyFileSync(src, staged); }
    else fail('retry-stage', 2, `《${BOOK}》暂存副本与源 txt 皆不存在，无法重试`);
  }

  state.phase = 'retry'; state.mark = nowISO(); state.error = null; writeState(state);
  emit('stage', { phase: 'retry', label: `重试《${BOOK}》（${halfKey}半 · 断点: ${row0.stage}）` });
  const envBase = { TT_RUN_ID: rid, TT_WORKER_ID: 'l5-retry', TT_PREFIX: state.prefix, TT_NEW_TAB: '1' };
  const expected = Number(state.deco) + Number(state.scro);

  // ① 断点=未提交/生成失败 → 提交（同名在平台已有行 → 按 -补 加缀重提，TT_RESUB_SUFFIX 仅在有同名行时生效）
  if (ST.gen && (row0.stage === '待运行' || row0.stage === '生成中' || (row0.fail_stage === 'generate'))) {   // 项6：未选生成不提交
    emit('stage', { phase: 'retry', label: `提交生成《${BOOK}》` });
    const r = await run('tt-run5.mjs', [staged, String(state.deco), String(state.scro)],
      { ...envBase, TT_SUBMIT_ONLY: '1', TT_RESUB_SUFFIX: '补' }, { tag: 'retry:submit', timeoutMs: 15 * 60000 });
    if (r.code !== 0) fail('retry-generate', r.code, r.tail);
  }

  // ② 轮询该书生成至无 ING（已生成够数则跳过；≤40轮，前15轮30s 后60s）
  if (!(Number(row0.progress.succ) >= expected)) {
    for (let r = 1; r <= 40; r++) {
      if (stopping) return;
      const dry = await run('tt-api5.mjs', [staged, String(state.deco), String(state.scro)], { ...envBase, TT_API_DRY: '1' }, { tag: 'retry:dry', timeoutMs: 8 * 60000 });
      if (dry.code !== 0 && dry.code !== 2) fail('retry-poll', dry.code, dry.tail);
      if (dry.code === 2) {   // 2026-11-09 根治：探活/查询网络瞬断(exit 2)不杀整批 → 本轮跳过下轮重试（与 pipeline 同口径）
        emit('log', { line: '本轮 dry 探活/查询异常(exit=2·网络瞬断) → 下轮重试', tag: 'retry' });
        await sleep(r <= 15 ? 30000 : 60000);
        continue;
      }
      const ev = readEvents(rid);
      const polls = ev.filter(e => e.event === 'dry_poll' && e.txt === BOOK);
      const last = polls[polls.length - 1];
      const ing = last ? Number(last.ing) || 0 : 1;
      const succ = last ? Number(last.succ) || 0 : 0;
      emit('stage', { phase: 'retry', label: `轮询第${r}轮 · ING=${ing} SUCC=${succ}/${expected}` });
      if (last && ing === 0) break;
      if (r === 40) fail('retry-poll', 1, '轮询超 40 轮仍有 ING（生成未完成）');
      await sleep(r <= 15 ? 30000 : 60000);
    }
  }

  // ③ 下载核账（不带 PARTIAL_OK；单书；项6：未选下载跳过）
  if (ST.dl) {
  emit('stage', { phase: 'retry', label: `下载核账《${BOOK}》` });
  const dl = await run('tt-api5.mjs', [staged, String(state.deco), String(state.scro)],
    { ...envBase, TT_DOWNLOAD_ONLY: '1', TT_DL_DIR: half.dl_dir }, { tag: 'retry:dl', timeoutMs: 40 * 60000 });
  if (dl.code !== 0 && dl.code !== 2) fail('retry-download', dl.code, dl.tail);   // 项4：exit2=单件网络失败 → 交给回查判定
  }

  // ④ 上传（整半份目录，已传件秒传复用；回查全中才 exit 0；项6：未选上传跳过）
  if (ST.up) {
  emit('stage', { phase: 'retry', label: `上传《${BOOK}》（${halfKey}半目录）` });
  await keepaliveGate();
  const upArgs = [half.dl_dir, '--date', state.date];
  const upEnv = { CL_IDS: state.cl_ids, CL_PORT: state.port, CL_UPLOAD_SLOT: SLOT_PREFIX, TT_RUN_ID: rid, TT_WORKER_ID: 'l5-retry',
    ...(state.special ? { CL_SPECIAL_NAME: state.special } : {}), ...(state.group ? { CL_GROUP_NAME: state.group } : {}) };  // 2026-11-06 上传路径可改：state 复用
  let up = await run('cl-upload.mjs', upArgs, upEnv, { tag: 'retry:up', timeoutMs: 480 * 60000 });   // 2026-11-09 根治：150→480min——整半份目录数百件，150min 必超时掐死（同批 orch 超时教训）
  if (up.code === 3) {
    // 2026-11-09 根治：cl-upload 会话中途过期(-10002)快停 exit3 → 单点换票 → 重跑一次（秒传幂等续传）
    emit('log', { line: '上传报会话过期(exit3) → 换票后重跑一次', tag: 'retry:up' });
    await keepaliveGate();
    up = await run('cl-upload.mjs', upArgs, upEnv, { tag: 'retry:up-retry', timeoutMs: 480 * 60000 });
  }
  if (up.code !== 0) fail('retry-upload', up.code, up.tail);
  }

  // ⑤ 判定 + 收尾（全书成功才清；该半份全集成则先清该半份）
  const st = deriveStatus(state, readEvents(rid));
  const row = st.books.find(x => x.name === BOOK);
  if (!row || row.stage !== '成功') fail('retry-verify', 2, `上传后回查该书仍未成功（${row?.stage}）：${row?.err || ''}`);
  emit('log', { line: `[retry] 《${BOOK}》已成功（${st.summary['成功']}/${st.total}）`, tag: 'retry' });

  // 项6：非全链收尾——不删源不删盘（续跑扩阶段可继续），phase=done 绿态
  if (!ST.up) {
    state.phase = 'done'; state.error = null; state.ended_at = nowISO(); writeState(state);
    const stN = deriveStatus(state, readEvents(rid));
    emit('done', { ok: true, run_id: rid, book: BOOK, done: true, summary: stN.summary, stages: ST });
    releaseLock(); process.exit(0);
  }

  for (const h of Object.keys(state.halves || {})) {                                    // 方案2：组动态（A/B/C 通吃）
    const hh = state.halves[h];
    if (!hh || (state.deleted?.[h] && !(hh.books || []).length)) continue;
    const set = hh.all || hh.books;
    if (!set.length) continue;
    if (set.every(b => deriveStatus(state, readEvents(rid)).books.find(x => x.name === b)?.stage === '成功')) {
      const r = cleanupHalf(state, h); writeState(state);
      emit('log', { line: `[retry-cleanup] ${h}半 删 mp4=${r?.mp4} 半份txt=${r?.half_txt} 源txt=${r?.src_txt}`, tag: 'retry' });
    }
  }
  const done = finalizeIfDone(state, deriveStatus(state, readEvents(rid)));
  if (!done) { state.phase = 'failed'; state.error = { stage: 'retry-partial', code: 0, tail: `《${BOOK}》已恢复，但本批仍有未成功书（可继续重试或重新运行）`, at: nowISO() }; writeState(state); }
  const stEnd = deriveStatus(state, readEvents(rid));
  emit('done', { ok: true, run_id: rid, book: BOOK, done, summary: stEnd.summary });
  releaseLock();
  process.exit(0);
})().catch(e => fail('retry-orch', 1, (e && e.stack) || String(e)));
