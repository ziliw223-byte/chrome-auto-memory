#!/usr/bin/env node
// tt5-orch.mjs —— L5 素材上传 · 面板侧编排跑手（2026-11-06 作者拍板「乙案」：面板真·一键运行第五阶段）
// 用法: node tt5-orch.mjs --req <请求JSON路径>
//   请求: {date, dir, deco, scro, port, prefix, books[], suffix?}
// 流程（照抄主代理第五阶段，红线内置）:
//   pre(tt5-pre 探活/保活/取ID) → staging(暂存 text/_l5选) → split(tt5-split 均分)
//   → submit(tt-run5 双半并发/逐本) → pipeline(增量: dry轮询+下载+上传, ≤60轮)
//   → keepalive → final-dl(收尾核账) → final-up(cl-upload 回查全中) → cleanupHalf → finalizeIfDone
// 纪律: 任一跑手非0 → phase=failed + error{stage,code,tail原文} 落盘 → 停（禁自动重试；重试权=面板按钮）
//       仅「会话过期 exit 3」按 AGENTS 保活口径换票复核一次；下载中间轮 exit 2 容忍、上传中间轮 exit 2 容忍
// stdout: 仅 NDJSON 事件 {type:stage|log|error|done}（panel.mjs 原样转发给浏览器）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readState, writeState, readEvents, deriveStatus, cleanupHalf, finalizeIfDone, finalizePartial, PAUSE_FLAG,
  readShelf, writeShelf, upsertShelfFails, bookTitle,
  acquireLock, releaseLock, DL_ROOT, SLOT_PREFIX, STAGE_NAME, DESKTOP,
} from './l5-status.mjs';
import { parseFolder } from './tt-fold.mjs';    // 2026-11-10 项7 文件夹即画像（P1）：目录名画像判定（词表真源=tt-labels）
import { FREE_PLATFORMS, isMusicPreset, isImagePreset } from './tt-free-lib.mjs';   // 2026-11-11 L5 平台免费内容（纯函数词表真源）

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                                  // chrome-auto-memory
const NODE_CANDIDATES = [process.env.L5_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
const NODE = NODE_CANDIDATES.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;

// ── argv ──
const ai = process.argv.indexOf('--req');
if (ai < 0 || !process.argv[ai + 1]) { console.log(JSON.stringify({ type: 'error', data: { stage: 'usage', code: 2, tail: '用法: tt5-orch.mjs --req <请求JSON>' } })); process.exit(2); }
let REQ;
try { REQ = JSON.parse(fs.readFileSync(process.argv[ai + 1], 'utf8')); } catch (e) {
  console.log(JSON.stringify({ type: 'error', data: { stage: 'usage', code: 2, tail: '请求JSON读取失败: ' + e.message } })); process.exit(2);
}

// 2026-11-07 断流根治：面板重启/退出会关掉本进程 stdout 的读端 → 之后每次 write 触发**异步** EPIPE，
// 未监听 = 进程直接崩（实测 3 次写入即 UNCAUGHT EPIPE）。try/catch 只挡同步异常，必须监听 error 事件。
try { process.stdout.on('error', () => {}); } catch {}
const emit = (type, data) => { try { process.stdout.write(JSON.stringify({ type, data }) + '\n'); } catch {} };
const nowISO = () => new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const normBook = b => { let s = String(b || '').trim(); if (!/\.txt$/i.test(s)) s += '.txt'; const i = s.toLowerCase().lastIndexOf('.txt'); return s.slice(0, i).trim() + '.txt'; };
const normKey = f => { const i = String(f).toLowerCase().lastIndexOf('.txt'); return i > 0 ? String(f).slice(0, i).trim() + '.txt' : String(f); };
const countMp4 = d => { try { return fs.readdirSync(d).filter(f => /\.mp4$/i.test(f)).length; } catch { return 0; } };

// ── 校验（panel 已校验一道，这里兜底） ──
// 2026-11-11 L5 平台免费内容（设计 docs/superpowers/specs/2026-11-11-L5平台免费内容面板-design.md）：
//   mode=free → 单本、无 txt 目录/书单/前缀（任务名由 tt-free1 按 makeFileName 生成），其余阶段/日期/条数口径与 txt 批共用。
const FREE = REQ.mode === 'free';
const FREE_NAME = FREE ? String(REQ.name || '').trim().replace(/[-\s]+$/, '') : '';    // 主体名尾部 - 归一（两种填法同落 子龙-书名-…）
const FREE_BOOK = FREE ? String(REQ.book || '').trim() : '';
const FREE_BOOK_ID = FREE ? String(REQ.bookId || '').trim() : '';    // 2026-11-12 同名多本钉选（panel 透传 → tt-free1 TT_FREE_BOOK_ID；空=按名搜索缺省零扰动）
const FREE_PLATFORM = FREE ? String(REQ.platform || '').trim() : '';
const FREE_MUSIC = FREE ? String(REQ.music || '').trim() : '';
const FREE_IMAGE = FREE ? String(REQ.image || '').trim() : '';
const FREE_DL_DIR = path.join(DL_ROOT, 'l5-free');            // 下载目录（新批清旧，防上批 mp4 混入计数）
const FREE_TXT_DIR = path.join(DL_ROOT, 'l5-free-txt');       // 半份 txt 占位（free 无实体 txt；cleanupHalf 对缺失目录幂等）
// 2026-11-12 作者令「free 分支生成了视频，页面提供的 txt 必须保留到 成功文本」：
//   归档目标 = 桌面/text/成功文本/（与 txt 主流 moveSrcToOk 同一目录）；提交时即落盘，cleanup/finalize 只删 mp4 与 l5-free 目录，不碰它
const FREE_DUMP_DIR = path.join(DESKTOP, 'text', '成功文本');
const DATE = String(REQ.date || '').trim();
const DIR = FREE ? DL_ROOT : path.resolve(String(REQ.dir || ''));
// ── 2026-11-10 项7 文件夹即画像（P1）：dir 基名命中画像词表 → 全部跑手注入 TT_FOLD_NAME；未命中=不注入（平铺 text/ 零回归）──
// free 模式不注入画像（label 已由用户预设、随 tt-free1 提交落库；DL_ROOT 基名也不该被当画像解析）
const FOLD = FREE ? null : parseFolder(path.basename(DIR));
const foldEnv = FREE ? {} : (FOLD ? { TT_FOLD_NAME: FOLD.name } : {});
if (FOLD) console.error(`[画像] 目录画像命中: ${FOLD.name} → 音乐=${FOLD.labels.deco_music_label} 背景=${FOLD.labels.back_image_label}（条数仍按面板自由值）`);
const DECO = Number(REQ.deco), SCRO = Number(REQ.scro);
const PORT = String(REQ.port || '9226');
const PREFIX = FREE ? (FREE_NAME ? FREE_NAME + '-' : '') : String(REQ.prefix || '').trim();   // free 前缀=主体名-（仅轮询兜底/状态显示；任务名不拼它）
const SUFFIX = REQ.suffix === true;
const SPECIAL = String(REQ.special || '').trim();  // 2026-11-06 作者拍板「上传文件夹可改」：特殊层名，空=缺省（跑手硬编码值零变化）
const GROUP = String(REQ.group || '').trim();      // 组层名，同上
if (SPECIAL.length > 40 || GROUP.length > 40) { emit('error', { stage: 'usage', code: 2, tail: '上传路径层级名超过 40 字' }); process.exit(2); }
let BOOKS = [...new Set((Array.isArray(REQ.books) ? REQ.books : []).map(normBook).filter(Boolean))];   // let：free 续跑时在主流程采纳上批任务名（txt 零变化）
if (!/^\d{1,2}\.\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$/.test(DATE)) { emit('error', { stage: 'usage', code: 2, tail: `日期格式非法: ${DATE}` }); process.exit(2); }
if (!Number.isInteger(DECO) || DECO < 0 || DECO > 10 || !Number.isInteger(SCRO) || SCRO < 0 || SCRO > 10) { emit('error', { stage: 'usage', code: 2, tail: '解压/滚屏须为 0-10 整数' }); process.exit(2); }
// free 模式校验：书单/目录/前缀语义换为 平台免费内容四要素（书单由 tt-free1 按书名搜库得出，不走 txt）
if (FREE) {
  if (!FREE_NAME || FREE_NAME.length > 20) { emit('error', { stage: 'usage', code: 2, tail: `主体名非法（1-20 字，同平台名称上限）: "${FREE_NAME}"` }); process.exit(2); }
  if (!FREE_BOOK || FREE_BOOK.length > 60) { emit('error', { stage: 'usage', code: 2, tail: `书名非法（1-60 字）: "${FREE_BOOK}"` }); process.exit(2); }
  if (!FREE_PLATFORMS.some(p => p.id === FREE_PLATFORM)) { emit('error', { stage: 'usage', code: 4, tail: `平台未知: ${FREE_PLATFORM}（白名单: ${FREE_PLATFORMS.map(p => p.id).join('/')}）` }); process.exit(4); }
  if (!isMusicPreset(FREE_MUSIC)) { emit('error', { stage: 'usage', code: 4, tail: `音乐组合非预设叶子: ${FREE_MUSIC}` }); process.exit(4); }
  if (!isImagePreset(FREE_IMAGE)) { emit('error', { stage: 'usage', code: 4, tail: `滚屏背景图组合非预设叶子: ${FREE_IMAGE}` }); process.exit(4); }
  try { fs.mkdirSync(FREE_DL_DIR, { recursive: true }); } catch {}
} else {
  if (!PREFIX || !/^[\w一-龥-]{1,30}$/.test(PREFIX)) { emit('error', { stage: 'usage', code: 2, tail: `前缀非法: ${PREFIX}` }); process.exit(2); }
  if (!BOOKS.length) { emit('error', { stage: 'usage', code: 2, tail: '书单为空' }); process.exit(2); }
  try { if (!fs.statSync(DIR).isDirectory()) throw 0; } catch { emit('error', { stage: 'usage', code: 2, tail: `目录不存在: ${DIR}` }); process.exit(2); }
}
// ── 2026-11-10 项6 阶段分离：REQ.stages 缺省全选（零回归）；up⇒dl；至少一项（面板三勾选，后端兜底）──
const STAGES_RAW = (REQ.stages && typeof REQ.stages === 'object' && !Array.isArray(REQ.stages)) ? REQ.stages : {};
const STAGES = { gen: STAGES_RAW.gen !== false, dl: STAGES_RAW.dl !== false, up: STAGES_RAW.up !== false };
if (STAGES.up) STAGES.dl = true;
if (!STAGES.gen && !STAGES.dl && !STAGES.up) { emit('error', { stage: 'usage', code: 2, tail: '阶段选择为空（生成/下载/上传至少选一项）' }); process.exit(2); }
// 2026-11-10 定稿回退：3口并行取消（9247/9248 已关）→ 提交恒走基础口 9231；单口双标签两半并行=旧常态口径
// （SUBMIT_PORTS/portOfGroup 已删；TT_PORT 不再透传；动态组循环保留以兼容在跑批 A/B 回灌）

// ── 锁 ──
const lk = acquireLock();
if (!lk.ok) { emit('error', { stage: 'lock', code: 7, tail: lk.busy ? `已有运行中的 L5 批次（pid=${lk.busy.pid}），请先停止或等待其结束` : `锁失败: ${lk.err}` }); process.exit(7); }

let state = null; const children = new Set(); let stopping = false;
const killAll = sig => { for (const c of children) { try { c.kill(sig); } catch {} } };
process.on('SIGTERM', () => {
  stopping = true;
  killAll('SIGTERM');
  let paused = false;
  try {
    // 2026-11-10 项2 暂停键：面板先写 PAUSE_FLAG 再发 SIGTERM → 落 phase=paused（绿态、不置 error、可断点续跑）；
    // 普通「停止」= 红态原样（面板在发停止前会先清标记，两语义不会互串）
    paused = fs.existsSync(PAUSE_FLAG);
    if (paused) { try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {} }
    if (state && state.phase !== 'done') {
      if (paused) { state.phase = 'paused'; state.error = null; state.ended_at = nowISO(); writeState(state); }
      else { state.phase = 'failed'; state.error = { stage: 'stopped', code: 143, tail: '面板停止（用户点击停止）', at: nowISO() }; state.ended_at = nowISO(); writeState(state); }
    }
  } catch {}
  if (paused) {
    emit('log', { line: '⏸ 已暂停（当前子任务已中断；在途件由幂等补齐，点「继续」断点续跑）', tag: 'pause' });
    emit('done', { ok: true, paused: true, run_id: state?.run_id || null });
    releaseLock(); process.exit(0);
  }
  emit('error', { stage: 'stopped', code: 143, tail: '面板停止（用户点击停止）' });
  releaseLock(); process.exit(143);
});

// ── 子进程执行器（NDJSON 转发 + 尾部截取 + 超时看门狗） ──
function run(script, args, env = {}, opts = {}) {
  return new Promise(resolve => {
    const child = spawn(NODE, [path.join(ROOT, 'runner', script), ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let out = ''; const tail = []; let bufOut = '', bufErr = '';
    const line = (l, isErr) => {
      if (!l) return;
      if (!isErr) out += l + '\n';
      tail.push(l); if (tail.length > 80) tail.shift();
      emit('log', { line: l, tag: opts.tag || script, err: isErr });
    };
    child.stdout.on('data', b => { bufOut += b; const p = bufOut.split('\n'); bufOut = p.pop(); p.forEach(l => line(l, false)); });
    child.stderr.on('data', b => { bufErr += b; const p = bufErr.split('\n'); bufErr = p.pop(); p.forEach(l => line(l, true)); });
    let timedOut = false;
    const tm = opts.timeoutMs ? setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch {} }, opts.timeoutMs) : null;
    const done = fn => { if (tm) clearTimeout(tm); children.delete(child); fn(); };
    child.on('error', e => done(() => resolve({ code: -1, out, tail: [...tail, 'spawn 错误: ' + e.message].join('\n') })));
    child.on('close', code => done(() => {
      if (timedOut) resolve({ code: -9, out, tail: [...tail, `[超时 ${Math.round((opts.timeoutMs || 0) / 60000)}min 被终止]`].join('\n') });
      else resolve({ code: code ?? -1, out, tail: tail.join('\n') });
    }));
  });
}

function phase(p, label) {
  state.phase = p; state.mark = nowISO();
  writeState(state);
  emit('stage', { phase: p, label: label || p });
}
// 上传路径 env（空=不传=跑手缺省值，零变化）——pre(透传cl_getids) 与 cl-upload 共用
const pathEnv = () => ({
  ...(state?.special ? { CL_SPECIAL_NAME: state.special } : {}),
  ...(state?.group ? { CL_GROUP_NAME: state.group } : {}),
});
function fail(stage, code, tail) {
  killAll('SIGTERM');                                                  // 停掉在途兄弟子进程，防孤跑
  try {
    state.phase = 'failed';
    state.error = { stage, code, tail: String(tail || '').slice(-1500), at: nowISO() };
    state.ended_at = nowISO();
    writeState(state);
  } catch {}
  emit('error', { stage, code, tail: String(tail || '').slice(-1500) });
  emit('done', { ok: false, run_id: state?.run_id || null });
  releaseLock();
  process.exit(Number.isInteger(code) && code > 0 && code < 200 ? code : 1);
}

// 每半份最新 dry_poll 的 ING 合计（含未轮询到的书按在途计）
function halfIng(events, books) {
  let ing = 0, polled = 0;
  for (const b of books) {
    const ps = events.filter(e => e.event === 'dry_poll' && e.txt === b);
    if (ps.length) { polled++; ing += Number(ps[ps.length - 1].ing) || 0; }
  }
  return { ing, polled, total: books.length };
}
// 半份内按事件去重的已下载文件数（dl_ok/dl_skip）
function halfDlCount(events, book) {
  const set = new Set(events.filter(e => (e.event === 'dl_ok' || e.event === 'dl_skip') && e.txt === book).map(e => e.file));
  return set.size;
}

async function keepaliveGate(tag) {
  const ck = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: tag + ':check', timeoutMs: 3 * 60000 });
  if (ck.code === 0) return;
  if (ck.code === 3) {
    emit('log', { line: `[${tag}] 会话过期/端口无响应 → 按保活口径缺省模式换票一次`, tag });
    await run('cl-keepalive.mjs', [], { CL_PORT: state.port }, { tag: tag + ':refresh', timeoutMs: 5 * 60000 });
    let ck2 = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: tag + ':recheck', timeoutMs: 3 * 60000 });
    // 2026-11-11 根治「瞬时无响应误判登录失效杀批」（xdn 实锤 11:41《划掉我的名字》：换票把 Chrome 拉起成功，
    //   但复核探活跑在实例未就绪窗口 → fetch failed → 误判 exit3 硬根因 → 杀批+全停 4 本）：
    //   复核遇「端口无响应/fetch failed」退避 5×20s 等实例就绪再探；耗尽仍无响应 ≠ 登录失效 → fail code 2
    //   （非硬根因码，走连挂 3 本计数全停，不再一发杀全队）
    for (let i = 1; i <= 5 && ck2.code !== 0 && /无响应|fetch failed/i.test(ck2.tail || ''); i++) {
      emit('log', { line: `[${tag}] 复核时端口无响应（实例拉起中）→ 退避 ${i}/5（20s）再探`, tag });
      await sleep(20000);
      ck2 = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: tag + ':recheck-' + i, timeoutMs: 3 * 60000 });
    }
    if (ck2.code === 0) { emit('log', { line: `[${tag}] 换票复核通过`, tag }); return; }
    if (/无响应|fetch failed/i.test(ck2.tail || '')) fail('keepalive', 2, `端口 ${state.port} 持续无响应（Chrome 实例拉起失败，非登录问题；拉起实例后重试续跑）\n${ck2.tail}`);
    fail('keepalive', 3, `会话换票后仍失效（exit=${ck2.code}）\n${ck2.tail}`);
  }
  fail('keepalive', ck.code, ck.tail);
}

// ═══════════ 主流程 ═══════════
(async () => {
  const runId = `l5-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const prev = readState();
  // SAME 额外维（2026-11-11 free 模式）：free 批与 txt 批互不续跑；free 续跑要求 平台/书/主体名/音乐/背景图 全同
  //   （任一参数变=新任务语义 → 不续、不复用旧任务名，防「改了书还沿用旧任务」错绑）
  const freeMatch = FREE && prev && prev.mode === 'free' && prev.free
    && prev.free.name === FREE_NAME && prev.free.platform === FREE_PLATFORM && prev.free.book === FREE_BOOK
    && prev.free.music === FREE_MUSIC && prev.free.image === FREE_IMAGE;
  const SAME = prev && prev.run_id && prev.date === DATE && prev.dir === DIR && prev.prefix === PREFIX
    && Number(prev.deco) === DECO && Number(prev.scro) === SCRO
    && (FREE ? !!freeMatch : prev.mode !== 'free');
  const RESUMABLE_PHASES = ['failed', 'done', 'paused', 'pipeline', 'submit', 'keepalive', 'final-dl', 'final-up', 'cleanup', 'retry', 'split', 'staging', 'pre'];   // paused=2026-11-10 项2
  const resume = !!(SAME && RESUMABLE_PHASES.includes(prev.phase));
  const rid = resume ? prev.run_id : runId;
  // free 续跑：resume 成立才采纳上批任务名（state.books）——参数变了（freeMatch 假）=新批，禁沿用旧任务名防错绑；
  //   不采纳则 active=[] 会误走「全部已成功」早退，且轮询/下载失去任务名
  if (FREE && resume && prev.mode === 'free' && Array.isArray(prev.books) && prev.books.length) BOOKS = [...prev.books];
  // 项6：续跑阶段=并集只增不减（旧状态无 stages=全选；新请求只显式 true 才加）
  const prevST = !resume ? STAGES : (prev.stages ? prev.stages : { gen: true, dl: true, up: true });
  const STAGES_EFF = { gen: STAGES.gen || prevST.gen !== false, dl: STAGES.dl || prevST.dl !== false, up: STAGES.up || prevST.up !== false };
  if (STAGES_EFF.up) STAGES_EFF.dl = true;
  // 2026-11-10 定稿回退：新批分组回 A/B（单口双标签两半并行）；续跑沿用上批组（动态兼容保留）
  const GROUPS = (resume && prev?.halves) ? Object.keys(prev.halves).filter(h => prev.halves[h]) : ['A', 'B'];
  if (!GROUPS.length) GROUPS.push('A', 'B');

  state = {
    run_id: rid, mode: FREE ? 'free' : 'txt', date: DATE, dir: DIR, deco: DECO, scro: SCRO, port: PORT, prefix: PREFIX,
    special: SPECIAL, group: GROUP, stages: STAGES_EFF,
    free: FREE ? { name: FREE_NAME, platform: FREE_PLATFORM, book: FREE_BOOK, music: FREE_MUSIC, image: FREE_IMAGE } : null,
    books: BOOKS, source_map: {}, stage: FREE ? null : path.join(DIR, STAGE_NAME), halves: null, cl_ids: null,
    phase: 'init', mark: nowISO(), started_at: nowISO(), ended_at: null, error: null,
    submitted: false, marks: { t0: nowISO() }, deleted: resume ? (prev.deleted || {}) : {},
    attempt: (resume ? Number(prev.attempt) || 1 : 0) + 1,
  };
  // 派生活跃书单（跳过已成功）+ 源路径沿用上批（已成功书的源仍需兜底删）
  let active = BOOKS;
  if (resume && prev) {
    // 项6关键：成功判据必须按「扩阶段后」的 stages 重算——只生成跑完的书在扩到全链时不算成功（否则续跑被误判全部已成功）
    const st0 = deriveStatus({ ...prev, books: BOOKS, stages: STAGES_EFF }, readEvents(rid));
    active = BOOKS.filter(b => st0.books.find(x => x.name === b)?.stage !== '成功');
    state.source_map = { ...(prev.source_map || {}) };
    state.deleted = prev.deleted || {};
  }
  writeState(state);
  emit('stage', { phase: 'init', label: resume ? `续跑批次 ${rid}（第${state.attempt}次尝试）` : `新批次 ${rid}` });

  // 全部已成功 → 直接收尾（项6：非全链不删源不删盘，留待续跑扩阶段）
  // free 模式守卫：新批/提交前失败的续跑 → books 尚空（任务名由 tt-free1 产出）→ 不得走「全部已成功」早退
  const freeUntouched = FREE && !(resume && (prev.books || []).length);
  if (!active.length && !freeUntouched) {
    const st0b = deriveStatus(state, readEvents(rid));
    if (STAGES_EFF.up && st0b.total > 0 && st0b.summary['成功'] === st0b.total) finalizeIfDone(state, st0b);
    else { state.phase = 'done'; state.error = null; state.ended_at = nowISO(); writeState(state); }
    emit('done', { ok: true, run_id: rid, note: '全部已成功，无需运行' });
    releaseLock(); process.exit(0);
  }

  // ── ① 准备段 ──
  phase('pre', FREE ? '准备段（探活 / 保活 / 取创意云ID）' : '准备段（探活 / 保活 / 取创意云ID / txt体检）');
  const pre = await run('tt5-pre.mjs', [DATE, DIR, PORT], { ...pathEnv(), ...(STAGES.up ? {} : { L5_SKIP_CL: '1' }), ...(FREE ? { L5_SKIP_TXT: '1' } : {}) }, { tag: 'pre', timeoutMs: 8 * 60000 });   // 项6：未选上传 → 不碰创量（tt5-pre 跳过探活/保活/取ID）；free → 跳过 txt 体检
  let preJ = null; try { preJ = JSON.parse(String(pre.out).trim().split('\n').pop()); } catch {}
  if (pre.code !== 0 || !preJ?.ok) fail('pre', pre.code, `${pre.tail}\npre 返回: ${JSON.stringify(preJ || {}).slice(0, 300)}`);
  state.cl_ids = preJ.cl_ids; writeState(state);
  emit('log', { line: `[pre] cl_ids=${state.cl_ids} 书目=${preJ.books} 尾空格文件=${JSON.stringify(preJ.ws_names || [])}`, tag: 'pre' });

  // ── ② 暂存 + 均分 ──（free 模式跳过：无 txt，任务名与正文由 tt-free1 生成）
  if (FREE) {
    if (!resume) { try { fs.rmSync(FREE_DL_DIR, { recursive: true, force: true }); fs.mkdirSync(FREE_DL_DIR, { recursive: true }); } catch {} }   // 新批清上批 free mp4（防 countMp4 虚高误触发上传）
    emit('log', { line: '[free] 平台免费内容：无 txt 暂存/均分（任务名与正文由 tt-free1 生成）', tag: 'staging' });
  } else {
  phase('staging', resume ? '续跑暂存（仅未成功书，按原半份归位）' : '暂存书单（复制到 text/_l5选）');
  const stage = state.stage;
  const listing = fs.readdirSync(DIR).filter(f => /\.txt$/i.test(f));
  const byExact = new Map(listing.map(f => [f, path.join(DIR, f)]));
  const byKey = new Map(); for (const f of listing) { const k = normKey(f); if (!byKey.has(k)) byKey.set(k, path.join(DIR, f)); }
  const missing = [];
  for (const b of active) {
    const src = byExact.get(b) || byKey.get(b);
    if (!src) missing.push(b); else state.source_map[b] = src;
  }
  if (missing.length) fail('staging', 2, `源 txt 不存在（可能上批已删或书名不符）: ${missing.join('、')}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  let usedSplit = false;
  const prevAssign = {};
  if (resume && prev?.halves) for (const h of Object.keys(prev.halves)) for (const b of (prev.halves[h]?.books || [])) prevAssign[b] = h;
  const manual = resume && active.every(b => prevAssign[b]);
  if (manual) {
    for (const h of GROUPS) fs.mkdirSync(path.join(stage, `_${h}`), { recursive: true });
    for (const b of active) fs.copyFileSync(state.source_map[b], path.join(stage, `_${prevAssign[b]}`, b));
    emit('log', { line: `[staging] 按上批半份归位: ${GROUPS.map(h => `${h}=${active.filter(b => prevAssign[b] === h).length}`).join(' ')}`, tag: 'staging' });
  } else {
    for (const b of active) fs.copyFileSync(state.source_map[b], path.join(stage, b));
    usedSplit = true;
  }

  phase('split', usedSplit ? `均分（tt5-split ${GROUPS.length}组 → ${GROUPS.map(h => '_' + h).join('/')}）` : '半份就位');
  if (usedSplit) {
    const sp = await run('tt5-split.mjs', [stage, '--parts', String(GROUPS.length)], {}, { tag: 'split', timeoutMs: 2 * 60000 });
    if (sp.code !== 0) fail('split', sp.code, sp.tail);
  }
  const listHalf = h => { try { return fs.readdirSync(path.join(stage, `_${h}`)).filter(f => /\.txt$/i.test(f)); } catch { return []; } };
  const lists = Object.fromEntries(GROUPS.map(h => [h, listHalf(h)]));
  if (!GROUPS.some(h => lists[h].length)) fail('split', 2, '均分后各组皆空（内部不一致）');
  if (!resume) { for (const h of ['A', 'B', 'C']) { try { fs.rmSync(path.join(DL_ROOT, `l5-${h}`), { recursive: true, force: true }); } catch {} } }   // 三组新批清盘（含旧2组遗留 A/B）
  // all = 跨尝试该组全集（上批组 ∪ 本批组）——源删全集兜底用
  const prevAll = Object.fromEntries(GROUPS.map(h => [h, resume && prev?.halves?.[h] ? (prev.halves[h].all || prev.halves[h].books || []) : []]));
  state.halves = Object.fromEntries(GROUPS.map(h => [h, { txt_dir: path.join(stage, `_${h}`), dl_dir: path.join(DL_ROOT, `l5-${h}`), books: lists[h], all: [...new Set([...prevAll[h], ...lists[h]])] }]));
  writeState(state);
  emit('log', { line: `[split] ${GROUPS.map(h => `${h}=${lists[h].length}`).join(' ')}（活跃 ${active.length}/${BOOKS.length} · 单口9231双标签）`, tag: 'split' });
  }   // ← txt 模式 暂存+均分 段结束

  // ── ③ 提交生成（2026-11-10 项6：未选「生成」→ 跳过提交，直接进轮询/下载）──
  if (FREE) {
    // free：提交唯一入口=tt-free1（API 主路）；已知任务名（续跑）→ 不重提交，直接落 halves 进轮询/下载
    const knownTask = BOOKS[0] || null;   // 续跑时=上批任务名（含 .txt）
    const ev0f = readEvents(rid);
    const already = !!(knownTask && ev0f.some(e => e.event === 'submit_result' && e.txt === knownTask));
    if (!STAGES.gen && !knownTask) { fail('submit', 2, 'free 批未选「生成」且无已知任务名（无法轮询/下载）——首次 free 批必须勾选「生成」'); }
    let fname = knownTask;
    // phase 标签无条件落（只轮询档也进「生成」段语义，防状态停在准备段）
    phase('submit', (STAGES.gen && !already) ? '提交生成（tt-free1 · 平台免费内容）' : (already ? `任务已提交，直接轮询（${knownTask}）` : '回查已有任务（tt-free1 · 只轮询）'));
    state.marks.t_submit = state.marks.t_submit || nowISO(); writeState(state);
    const fenv = {
      TT_RUN_ID: rid, TT_WORKER_ID: 'l5-free',
      TT_FREE_NAME: FREE_NAME, TT_FREE_BOOK: FREE_BOOK, TT_FREE_PLATFORM: FREE_PLATFORM,
      TT_FREE_DECO: String(DECO), TT_FREE_SCRO: String(SCRO),
      TT_FREE_MUSIC: FREE_MUSIC, TT_FREE_IMAGE: FREE_IMAGE,
      TT_FREE_DUMP: FREE_DUMP_DIR,   // 作者令 2026-11-12：页面提供的 txt 一律保留进 桌面/text/成功文本/（提交即落盘）
      ...(FREE_BOOK_ID ? { TT_FREE_BOOK_ID: FREE_BOOK_ID } : {}),   // 同名多本钉选：有值才注入（tt-free1 跳过按名搜索），无值零扰动
      ...(knownTask ? { TT_FREE_TASK_NAME: String(knownTask).replace(/\.txt$/i, '') } : {}),   // 续跑沿用旧任务名（跨日防 yymmdd 变日新建）
    };
    if (STAGES.gen && !already) {
      const fr = await run('tt-free1.mjs', [], fenv, { tag: 'free-submit', timeoutMs: 6 * 60000 });
      if (fr.code !== 0) fail('submit', fr.code, fr.tail);
      let contract = null;
      for (const line of String(fr.out || '').split('\n').reverse()) { try { const j = JSON.parse(line); if (j && j.runner === 'tt-free1') { contract = j; break; } } catch {} }
      if (!contract?.file_name) fail('submit', 2, `tt-free1 输出缺 file_name 契约\n${fr.tail}`);
      fname = contract.file_name;
      emit('log', { line: `[free] 任务 ${contract.task_name} · ${contract.submitted} · ${contract.words} 字${contract.truncated ? '（正文超长已截取）' : ''}`, tag: 'submit' });
    } else if (!STAGES.gen && knownTask) {
      emit('log', { line: `[free] 未选「生成」→ 跳过提交，回查已有任务（${knownTask}）`, tag: 'submit' });
    }
    // 成功文本兜底补齐（续跑 already / 未选生成两路不跑 tt-free1）：成功文本缺原件 → tt-free1 DRY 零写入补抓
    //   DRY 不 POST、不建任务、不生成视频，只搜书+取正文+落盘；补不齐只告警不阻断视频链（红线：不换路硬救）
    if (fname) {
      const dumpFile = path.join(FREE_DUMP_DIR, fname);
      if (!fs.existsSync(dumpFile)) {
        emit('log', { line: `[free] 成功文本缺 txt 原件 → 零写入补齐: ${fname}`, tag: 'submit' });
        const br = await run('tt-free1.mjs', [], { ...fenv, TT_FREE_DRY: '1' }, { tag: 'free-dump', timeoutMs: 6 * 60000 });
        if (br.code !== 0) emit('log', { line: `[free] txt 补齐未成功（不阻断视频链，原件缺失待人工处理）code=${br.code} ${String(br.tail || '').slice(-300)}`, tag: 'submit' });
        else emit('log', { line: `[free] txt 已补齐 → ${dumpFile}`, tag: 'submit' });
      }
    }
    if (!fname) fail('submit', 2, 'free 批任务名未知（内部不一致）');
    state.books = [fname];
    state.halves = { F: { txt_dir: FREE_TXT_DIR, dl_dir: FREE_DL_DIR, books: [fname], all: [fname] } };
    state.submitted = true; writeState(state);
    // ── 两段式「提交即退」（2026-11-12 spec docs/superpowers/specs/2026-11-12-L5-free两段式提交提速-design.md §3.1）──
    // L5_SUBMIT_ONLY=1（仅 free 批量队列注入；不传=逐字节旧行为）：提交成功即退出、不进 pipeline 等渲染，
    //   把渲染等待让给云端并行/流水线；收尾段（下载/上传）由队列第二段 spawn 经 resume+already 接续。
    // 退出时状态：phase='submit'（∈RESUMABLE_PHASES）、books/halves/submitted 齐全（第二段 resume 依赖）。
    // 退出方式：stdout 对 pipe 为异步 → done 事件走 write 回调刷出后再 exit，防事件被截断（结算以 close 退出码为准）。
    if (process.env.L5_SUBMIT_ONLY === '1') {
      emit('log', { line: `[free] L5_SUBMIT_ONLY=1 → 提交即退（任务 ${fname} 已提交，渲染交云端；收尾段稍后接续）`, tag: 'submit' });
      const doneLine = JSON.stringify({ type: 'done', data: { ok: true, run_id: rid, submitOnly: true, task: fname } }) + '\n';
      process.stdout.write(doneLine, () => { releaseLock(); process.exit(0); });   // 与正常收尾同序：先放锁再退（锁不放 → 下一本 exit7）
      return;   // write 回调前不继续往下（防同步路径先走到 pipeline）
    }
  } else if (!STAGES.gen) {
    state.submitted = true; writeState(state);
    emit('log', { line: '[submit] 未选「生成」阶段 → 跳过提交（只轮询/下载平台已生成任务）', tag: 'submit' });
  } else {
  phase('submit', '提交生成（tt-run5 · TT_SUBMIT_ONLY）');
  state.marks.t_submit = nowISO(); writeState(state);
  const ev0 = readEvents(rid);
  const submittedSet = new Set(ev0.filter(e => e.event === 'submit_result').map(e => e.txt));
  const batchHalves = []; const pendMap = {};
  // 2026-11-10 定稿②A 批量化：混合待提半份不再逐本起进程（fileJobs 逐本路径已废）——每半份一个 tt-run5、TT_ONLY=待提子集。
  //   双保险：① TT_ONLY 白名单=进程内只碰待提书 ② tt-run5 同名幂等跳过（已提交书即便被扫到也 ⏭ 跳过）。混合续跑也走双标签并行。
  for (const h of Object.keys(state.halves)) {
    const hb = state.halves[h].books; if (!hb.length) continue;
    const pending = hb.filter(b => !submittedSet.has(b));
    if (!pending.length) continue;
    pendMap[h] = pending; batchHalves.push(h);
  }
  const subEnv = (h, pending) => ({ TT_NEW_TAB: '1', TT_SUBMIT_ONLY: '1', TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, TT_PREFIX: PREFIX, TT_ONLY: JSON.stringify(pending), ...foldEnv, ...(SUFFIX ? { TT_RESUB_SUFFIX: '补' } : {}) });   // TT_ONLY=待提子集（②A 批量化）；foldEnv=画像 label（2026-11-10 项7）
  // 2026-11-09 主代理根治：批量提交超时 40→180min——178 本批双半各 ~89 本 × ~30s ≈ 45min，40min 必超时
  // 掐死在途提交 → 在途书 POST 已成功但 submit_result 未落盘 → 续跑重提撞「同名任务已存在」误杀（妈妈高考实踩）
  if (batchHalves.length) {
    const partial = batchHalves.some(h => pendMap[h].length < (state.halves[h].books || []).length);
    emit('log', { line: `[submit] 双标签并发提交(单口9231): ${batchHalves.map(h => `${h}(${pendMap[h].length}本)`).join(' ')}${partial ? ' · 续跑批量化（TT_ONLY=待提子集）' : ''}`, tag: 'submit' });
    const rs = await Promise.all(batchHalves.map(h => run('tt-run5.mjs', [state.halves[h].txt_dir, String(DECO), String(SCRO)], subEnv(h, pendMap[h]), { tag: `submit-${h}`, timeoutMs: 180 * 60000 })));
    // 2026-11-10 项4：exit2=个别书提交失败（tt-run5 已逐本记 submit_fail）→ 记账继续；3/4/5/6/7 仍停（登录/用法/目录/锁）
    for (let i = 0; i < rs.length; i++) {
      if (rs[i].code === 2) { emit('log', { line: `[submit] ${batchHalves[i]}半有单书提交失败（exit2）→ 按项4记账继续`, tag: 'submit' }); continue; }
      if (rs[i].code !== 0) fail(`submit-${batchHalves[i]}`, rs[i].code, rs[i].tail);
    }
  } else {
    emit('log', { line: '[submit] 全部书已有 submit_result 记账 → 跳过提交（直接进轮询）', tag: 'submit' });
  }
  state.submitted = true; writeState(state);
  }   // ← 项6 提交段条件结束（未选生成时走上方分支）

  // ── ④ 增量流水线（轮询 + 增量下载 + 增量上传） ──
  phase('pipeline', '增量推进（边生成边下载边上传 · 前15轮30s 后60s · ≤60轮）');
  const activeHalves = Object.keys(state.halves).filter(h => state.halves[h].books.length);   // 方案2：组动态（A/B/C 通吃）
  const lastUp = Object.fromEntries(Object.keys(state.halves).map(h => [h, 0]));
  // 2026-11-09 作者批 A：pipeline 内的增量上传**先做会话预检**。原 keepaliveGate 排在 pipeline 之后，
  // 而会话会在几十分钟的下载期间过期 → checkMd5 -10002「请先登录」→ cl-upload exit 3（会话停）→ 整批失败（当日批1 实踩）。
  const KA_GAP = 5 * 60 * 1000;                 // 节流：距上次预检 ≥5min 才再查（--check 只读、秒级）
  let lastKaAt = 0;
  // 2026-11-11 作者令「追改」：上传后台化后，主循环 keepaliveGate 与后台上传 pipelineKa 可能同刻触发 →
  //   串行化一切 cl-keepalive 调用（防两个换票进程并行把票据转两次互踩）。
  let kaChain = Promise.resolve();
  const withKa = fn => { const p = kaChain.then(() => fn()); kaChain = p.then(() => {}, () => {}); return p; };
  const pipelineKa = (force = false) => withKa(async () => {
    // 2026-11-09 主代理根治：force=上传子进程报会话过期(exit 3)时的强制换票——绕过 5min 节流、直接换票再复核
    // （票据 TTL ~1h，2.5h 长上传段必撞；run82 保活修复后仍 890 次 up_fail 实证：预检挡不住「段中途到期」）
    if (force) {
      emit('log', { line: '[up] 强制换票（上传子进程报会话过期 exit3）→ cl-keepalive 缺省模式单点执行', tag: 'up' });
      const rf0 = await run('cl-keepalive.mjs', [], { CL_PORT: state.port }, { tag: 'up:ka-force', timeoutMs: 5 * 60000 });
      const ck0 = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: 'up:ka-force-recheck', timeoutMs: 3 * 60000 });
      lastKaAt = Date.now();
      emit('log', { line: `[up] 强制换票 exit=${rf0.code} · 复核 exit=${ck0.code}${ck0.code === 0 ? '（已续期）' : '（仍未过，交重跑的上传子进程自报）'}`, tag: 'up' });
      return;
    }
    if (Date.now() - lastKaAt < KA_GAP) return;
    lastKaAt = Date.now();
    const ck = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: 'up:ka', timeoutMs: 3 * 60000 });
    if (ck.code === 0) { emit('log', { line: '[up] 会话预检通过', tag: 'up' }); return; }
    emit('log', { line: `[up] 会话异常(exit=${ck.code}) → 换票`, tag: 'up' });
    const rf = await run('cl-keepalive.mjs', [], { CL_PORT: state.port }, { tag: 'up:ka-refresh', timeoutMs: 5 * 60000 });
    const ck2 = await run('cl-keepalive.mjs', ['--check'], { CL_PORT: state.port }, { tag: 'up:ka-recheck', timeoutMs: 3 * 60000 });
    emit('log', { line: `[up] 换票 exit=${rf.code} · 复核 exit=${ck2.code}${ck2.code === 0 ? '（已续期）' : '（仍未过，交上传子进程自报）'}`, tag: 'up' });
    // 复核不过**不在此 fail**：不新增失败面，保持原失败语义（由 cl-upload 自报）
  });
  let rounds = 0;
  // ── 2026-11-11 作者令「追改」：上传与轮询解耦 + A/B 交错 ──
  // 旧口径：循环内 await cl-upload（单次最长 480min）→ A 半上传的数小时里 B 半完全不轮询不下载（生成在云端照跑，
  //   但成果压在平台没人取），尾部被拖爆。
  // 新口径：轮询循环只做 dry+dl；上传丢**后台队列**，轮询永远不等上传；进收尾前 drain 队列。
  //   失败语义不变（0=更新基准 / 2=下轮秒传重试 / 3=强制换票重跑一次 / 其它=fail 停问）。
  // ── 2026-11-12 作者令「C侧上传提速：A/B 并行」（本窗口最小改；上行双并发探针实测≈2× 有余量）──
  //   半份间由串行改**并行**：同一时刻 A、B 各最多一个 cl-upload（同半份仍互斥防双开）；总并发由
  //   cl-slot CL_SLOT_MAX=2 兜底（2026-10-30 作者拍板「跨进程 2 槽内存安全」档）；「不双换票」不变
  //   （pipelineKa 走 withKa promise 链互斥）。两半份目录不同（l5-A/l5-B）互不碰。
  // 并发安全：dlOne=.part+rename 原子落盘、cl-upload 只认 *.mp4 启动时快照 → 后台上传与下轮下载同目录并存无碰撞。
  const upState = Object.fromEntries(activeHalves.map(h => [h, 'idle']));   // idle | queued | running（占位防同半份双开）
  const upQueue = [];
  const upRunning = new Set();                                              // 在跑半份集合（A/B 并行，2026-11-12）
  const upBusy = () => upRunning.size > 0 || upQueue.length > 0;
  const pumpUp = async () => {
    if (stopping) return;
    const idx = upQueue.findIndex(j => !upRunning.has(j.h));                // 同半份在跑则跳过（防双开），取第一个可跑半份
    if (idx < 0) return;
    const [job] = upQueue.splice(idx, 1);
    upRunning.add(job.h);                                                   // 同步占位（await 前完成，防并发重入双开）
    upState[job.h] = 'running';
    const { h, mp4AtStart } = job;
    try {
      const half = state.halves[h];
      const upArgs = [half.dl_dir, '--date', state.date];
      const upEnv = { CL_IDS: state.cl_ids, CL_PORT: state.port, CL_UPLOAD_SLOT: SLOT_PREFIX, TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, ...pathEnv() };
      await pipelineKa();                                                          // 上传前会话预检/自动换票（withKa 串行化）
      if (stopping) return;
      let up = await run('cl-upload.mjs', upArgs, upEnv, { tag: `up-${h}`, timeoutMs: 480 * 60000 });   // 2026-11-09 作者批：150→480min（批1 传 413 个耗时 2.5h 被掐；批2 全新 43.9G ≈4.6h 必超）
      if (up.code === 3 && !stopping) {
        // 2026-11-09 主代理根治：cl-upload 会话中途过期(-10002)快停 exit3 → 单点强制换票 → 重跑一次（秒传幂等续传，秒级代价）
        emit('log', { line: `[${h}] 上传报会话过期(exit3) → 强制换票后重跑一次`, tag: `up-${h}` });
        await pipelineKa(true);
        if (stopping) return;
        up = await run('cl-upload.mjs', upArgs, upEnv, { tag: `up-${h}-retry`, timeoutMs: 480 * 60000 });
      }
      if (stopping) return;
      if (up.code === 0) { lastUp[h] = mp4AtStart; emit('log', { line: `[${h}] 增量上传 OK（mp4=${mp4AtStart}）`, tag: `up-${h}` }); }
      else if (up.code === 2) emit('log', { line: `[${h}] 单件上传失败(exit2) → 不更新基准，下轮/收尾秒传重试`, tag: `up-${h}` });   // 2=单件失败（同旧口径，不 fail）
      else fail(`upload-${h}`, up.code, up.tail);                                 // 3=换票重跑后仍过期；4/5/其它=停
    } finally {
      upState[h] = 'idle'; upRunning.delete(h);
      if (!stopping && upQueue.length) kickPump();
    }
  };
  const kickPump = () => { pumpUp().catch(e => fail('upload-orch', 1, (e && e.stack) || String(e))); };
  const enqueueUp = (h, mp4AtStart) => { upState[h] = 'queued'; upQueue.push({ h, mp4AtStart }); kickPump(); };
  const drainUpQueue = async () => { while (upBusy() && !stopping) await sleep(5000); };
  for (let r = 1; r <= 60; r++) {
    if (stopping) return;
    rounds = r;
    let breakAll = r >= 2;
    for (const h of activeHalves) {
      const half = state.halves[h];
      const base = { TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, TT_PREFIX: PREFIX, ...foldEnv, ...(FREE ? { TT_TASKNAMES: JSON.stringify(half.books) } : {}) };   // free：按任务名轮询/下载（无实体 txt）
      const dry = await run('tt-api5.mjs', [half.txt_dir, String(DECO), String(SCRO)], { ...base, TT_API_DRY: '1', TT_ONLY: JSON.stringify(half.books) }, { tag: `dry-${h}`, timeoutMs: 8 * 60000 });
      if (dry.code !== 0 && dry.code !== 2) fail(`poll-${h}`, dry.code, dry.tail);
      if (dry.code === 2) {   // 2026-11-09 根治：探活/查询网络瞬断(exit 2)不杀整批 → 跳过本轮下载，下轮重试（与 dl 的 2 同口径）
        breakAll = false;
        emit('log', { line: `[${h}] 本轮 dry 探活/查询异常(exit=2·网络瞬断) → 跳过本轮下载，下轮重试`, tag: 'pipeline' });
        continue;
      }
      if (!STAGES.dl) {
        // 项6 只生成：本轮只看轮询（生成齐即收），不下不传
        const evG = readEvents(rid);
        const g = halfIng(evG, half.books);
        emit('stage', { phase: 'pipeline', label: `轮询第${r}轮 · ${h}半 ING=${g.ing} ·已生成 ${g.polled}/${g.total}（只生成）` });
        if (!(g.ing === 0 && g.polled === g.total)) breakAll = false;
        continue;
      }
      const dl = await run('tt-api5.mjs', [half.txt_dir, String(DECO), String(SCRO)], { ...base, TT_DOWNLOAD_ONLY: '1', TT_DL_PARTIAL_OK: '1', TT_DL_DIR: half.dl_dir, TT_ONLY: JSON.stringify(half.books) }, { tag: `dl-${h}`, timeoutMs: 40 * 60000 });
      if (dl.code !== 0 && dl.code !== 2) fail(`download-${h}`, dl.code, dl.tail);   // 2=单件失败留待下轮；3/5/6=停
      const mp4 = countMp4(half.dl_dir);
      if (STAGES.up && mp4 > lastUp[h] && upState[h] === 'idle') {
        // 追改：不再 await——入队即返回，本轮继续轮询/下载另一半；同半份在队时新 mp4 等它回 idle 下轮再触发
        emit('log', { line: `[${h}] 新增 mp4=${mp4}（基准 ${lastUp[h]}）→ 上传入后台队列，轮询不等待`, tag: 'pipeline' });
        enqueueUp(h, mp4);
      }
      const ev = readEvents(rid);
      const { ing, polled, total } = halfIng(ev, half.books);
      emit('stage', { phase: 'pipeline', label: `轮询第${r}轮 · ${h}半 ING=${ing} · mp4=${mp4}/${half.books.length * (DECO + SCRO)}${upState[h] !== 'idle' ? ' · 上传中' : ''}` });
      if (!(ing === 0 && polled === total)) breakAll = false;
    }
    if (breakAll) { emit('log', { line: `[pipeline] 第${r}轮全库无 ING → 进收尾`, tag: 'pipeline' }); break; }
    if (r === 60) fail('pipeline', 1, '轮询超 60 轮仍有 ING（生成未完成）');
    if (r % 10 === 0) {
      // 上传在跑时**推迟换票**（读检查也一并跳过）：中段换票会作废在跑上传的票据 → 交上传侧 exit3 自愈路兜底；
      // 队列空闲时照旧节流换票（与旧口径一致——旧码上传内联时循环本就进不来）。
      if (upBusy()) emit('log', { line: '[pipeline] 后台上传进行中 → 推迟会话换票（上传侧 exit3 自愈路兜底）', tag: 'pipeline' });
      else await withKa(() => keepaliveGate('pipeline'));
    }
    await sleep(r <= 15 ? 30000 : 60000);
  }
  if (stopping) return;
  if (upBusy()) { emit('log', { line: '[pipeline] 排干后台上传队列（等在途上传完成再进收尾）', tag: 'pipeline' }); await drainUpQueue(); }
  if (stopping) return;
  state.marks.t_gen = nowISO(); writeState(state);

  // ── ⑤⑥ 项6 阶段门控：未选下载 → 跳过保活/收尾下载/收尾上传/删源，直接进收尾 ──
  if (STAGES.dl) {
  // ── ⑤ 保活闸（仅上传需要创量会话）──
  if (STAGES.up) { phase('keepalive', '会话预检（上传段前）'); await withKa(() => keepaliveGate('pre-upload')); }

  // ── ⑥ 收尾下载核账 ──
  phase('final-dl', '收尾下载核账（不带 PARTIAL_OK）');
  const expectedPer = DECO + SCRO;
  for (const h of activeHalves) {
    const half = state.halves[h];
    const r = await run('tt-api5.mjs', [half.txt_dir, String(DECO), String(SCRO)], { TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, TT_PREFIX: PREFIX, ...foldEnv, ...(FREE ? { TT_TASKNAMES: JSON.stringify(half.books) } : {}), TT_DOWNLOAD_ONLY: '1', TT_DL_DIR: half.dl_dir, TT_ONLY: JSON.stringify(half.books) }, { tag: `final-dl-${h}`, timeoutMs: 40 * 60000 });
    // 2026-11-10 项4：exit2=个别书缺件/单件网络失败 → 记账继续；3/4/5/6 仍停（登录/用法/目录）
    if (r.code !== 0 && r.code !== 2) fail(`final-dl-${h}`, r.code, r.tail);
    const ev = readEvents(rid);
    const shortEv = half.books.filter(b => halfDlCount(ev, b) < expectedPer);
    const disk = countMp4(half.dl_dir);
    const need = half.books.length * expectedPer;
    if (r.code === 2 || disk < need || shortEv.length) {
      // 2026-11-11 根治「慢生成件误判缺件」（wyh 自卑人夫实锤）+ 二修「死行白等」：
      //   补轮=60s×5 增量续下（已下跳过零成本）；每轮比对平台 SUCC 增长——慢件会涨（继续等），
      //   生成失败死行不涨且 ing=0 → 提前 2 轮退出如实记账（不再白等 10 分钟）
      const succOf = (evx, b) => { const p = evx.filter(e => e.event === 'dry_poll' && e.txt === b).slice(-1)[0]; return p ? (p.succ || 0) : -1; };
      let rr = r, dd = disk, ss = shortEv;
      let lastSucc = new Map(half.books.map(b => [b, succOf(readEvents(rid), b)]));
      let flat = 0;
      for (let w = 1; w <= 5 && (rr.code !== 0 || dd < need || ss.length); w++) {
        emit('log', { line: `[final-dl] ${h}半 缺件补轮 ${w}/5（60s 增量续下；SUCC 不涨且无在生成 → 提前退出）`, tag: 'final-dl' });
        await sleep(60000);
        const r2 = await run('tt-api5.mjs', [half.txt_dir, String(DECO), String(SCRO)], { TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, TT_PREFIX: PREFIX, ...foldEnv, ...(FREE ? { TT_TASKNAMES: JSON.stringify(half.books) } : {}), TT_DOWNLOAD_ONLY: '1', TT_DL_DIR: half.dl_dir, TT_ONLY: JSON.stringify(half.books) }, { tag: `final-dl-${h}-w${w}`, timeoutMs: 40 * 60000 });
        if (r2.code !== 0 && r2.code !== 2) fail(`final-dl-${h}`, r2.code, r2.tail);
        const ev2 = readEvents(rid);
        rr = r2; dd = countMp4(half.dl_dir); ss = half.books.filter(b => halfDlCount(ev2, b) < expectedPer);
        let grew = false;
        for (const b of half.books) { const s2 = succOf(ev2, b); if (s2 > (lastSucc.get(b) ?? -1)) grew = true; lastSucc.set(b, s2); }
        flat = grew ? 0 : flat + 1;
        const anyIng = ev2.some(e => e.event === 'dry_poll' && e.ing > 0);
        if (flat >= 2 && !anyIng) { emit('log', { line: `[final-dl] ${h}半 SUCC 连续 ${flat} 轮无增长且无在生成 → 判定死行（平台生成失败），提前退出补轮`, tag: 'final-dl' }); break; }
      }
      if (rr.code === 0 && dd >= need && !ss.length) {
        emit('log', { line: `[final-dl] ${h}半 缺件补轮后核账通过 ${need}/${need}`, tag: 'final-dl' });
        continue;
      }
      const detail = [`子进程 exit=${rr.code}`, `磁盘 mp4 ${dd}/${need}`, ss.length ? `缺件: ${ss.map(b => `《${b}》${halfDlCount(readEvents(rid), b)}/${expectedPer}`).join('、')}` : ''].join('；');
      emit('log', { line: `[final-dl] ${h}半 个别书缺件（补轮后仍缺）→ 按项4记账继续（失败书留源可单书重试）: ${detail}`, tag: 'final-dl' });
      continue;
    }
    emit('log', { line: `[final-dl] ${h}半 核账通过 ${need}/${need}`, tag: 'final-dl' });
  }
  state.marks.t_dl = nowISO(); writeState(state);
  } else { emit('log', { line: '[阶段] 未选「下载」→ 跳过保活/收尾下载/收尾上传/删源', tag: 'pipeline' }); }

  // ── ⑦ 收尾上传（回查全中才算过；项6：仅选了上传才走）──
  if (STAGES.up) {
  phase('final-up', '收尾纯API上传（cl-upload · 回查全中）');
  for (const h of activeHalves) {
    const half = state.halves[h];
    const upArgs = [half.dl_dir, '--date', state.date];
    const upEnv = { CL_IDS: state.cl_ids, CL_PORT: state.port, CL_UPLOAD_SLOT: SLOT_PREFIX, TT_RUN_ID: rid, TT_WORKER_ID: `l5-${h}`, ...pathEnv() };
    let r = await run('cl-upload.mjs', upArgs, upEnv, { tag: `final-up-${h}`, timeoutMs: 480 * 60000 });   // 2026-11-09 作者批：同上 150→480min
    if (r.code === 3) {
      // 2026-11-09 主代理根治：同 pipeline——会话中途过期快停 → 单点强制换票 → 重跑一次（回查全中门槛不变）
      emit('log', { line: `[${h}] 收尾上传报会话过期(exit3) → 强制换票后重跑一次`, tag: `final-up-${h}` });
      await pipelineKa(true);
      r = await run('cl-upload.mjs', upArgs, upEnv, { tag: `final-up-${h}-retry`, timeoutMs: 480 * 60000 });
    }
    // 2026-11-10 项4：exit2=个别件上传失败/回查未全 → 记账继续（失败书 up_fail 事件推导为失败）；其余仍停
    if (r.code !== 0 && r.code !== 2) fail(`final-up-${h}`, r.code, r.tail);
    if (r.code === 2) emit('log', { line: `[final-up] ${h}半 个别件上传失败（exit2）→ 按项4记账继续`, tag: 'final-up' });
  }
  state.marks.t_up = nowISO(); writeState(state);

  // ── ⑧ 删源（仅回查全过） ──
  phase('cleanup', '删源（仅回查全过：mp4目录 + 半份txt + 同名源txt）');
  const stFinal = deriveStatus(state, readEvents(rid));
  const stageOf = b => stFinal.books.find(x => x.name === b)?.stage;
  // 两半皆按「该半份全集全部成功」为门槛（含上批已成、本批未动的半份；方案2 组动态 A/B/C 通吃）
  for (const h of Object.keys(state.halves || {})) {
    const half = state.halves[h];
    if (!half || !(half.all || []).length) continue;
    const set = half.all || half.books;
    const notOk = set.filter(b => stageOf(b) !== '成功');
    const isActive = activeHalves.includes(h);
    if (notOk.length) {
      // 2026-11-10 项4：不再 fail——失败书源保留（半份整体不删：mp4目录/半份txt/源txt 留待补跑后统一删），批次继续收尾汇报
      emit('log', { line: `[cleanup] ${h}半 ${notOk.length} 本未成功 → 整半份保留不删（${notOk.map(b => `《${b}》`).join('')}待补跑）`, tag: 'cleanup' });
      continue;                                                        // 有未成功书 → 整半份不碰
    }
    if (state.deleted?.[h] && !(half.books || []).length) continue;    // 上批已清且本批该半份无新书 → 跳过
    const r = cleanupHalf(state, h); writeState(state);
    emit('log', { line: `[cleanup] ${h}半 删 mp4=${r?.mp4} 半份txt=${r?.half_txt} 源txt=${r?.src_txt}`, tag: 'cleanup' });
  }
  }   // ← 项6 上传段（含删源）结束

  // 项6：非全链收尾——不删源不删盘（续跑扩阶段可继续）；失败书入册持久；phase=done 不置 error
  if (!STAGES.up) {
    // 2026-11-11 根治「失败书不入册」（雨洁机 partial_cleanup.failed:0 实锤）：deriveStatus 的失败判据
    //   terminalFail 只在 phase=done/failed 才生效 → 收尾时 phase 仍是 pipeline → 收集到 0 条 → 永不入册。
    //   修法：判定用「已完成」口径状态副本（先置 done 再判），state 落盘仍在下面原处。
    const stN = deriveStatus({ ...state, phase: 'done' }, readEvents(rid));
    const failedN = stN.report?.failed || [];
    if (failedN.length) writeShelf(upsertShelfFails(readShelf(), failedN));
    state.phase = 'done'; state.error = null; state.ended_at = nowISO(); writeState(state);
    emit('done', { ok: true, run_id: rid, summary: stN.summary, results: stN.results.length, failed: failedN, check: stN.check, stages: STAGES_EFF });
    const uN = stN.summary['生成未确认'] || 0;   // 方案1：只生成批的「生成未确认」计数（非失败，续跑轮询即确认）
    emit('log', { line: `[收尾] 阶段完成（${[STAGES_EFF.gen && '生成', STAGES_EFF.dl && '下载'].filter(Boolean).join('+')}）：源/暂存/下载目录全保留，可续跑扩阶段继续 · 成功 ${stN.summary['成功'] || 0}` + (uN ? ` · 生成未确认 ${uN}（点「继续」轮询确认）` : '') + ` · 失败 ${failedN.length}` + (failedN.length ? ` —— ${failedN.map(f => `《${f.title || f.name}》${f.err || ''}`).join('；')}` : ''), tag: 'done' });
    releaseLock();
    process.exit(0);
  }
  // 2026-11-10 项4：全成 → 原收尾；有失败 → 带失败收尾（phase=done、不置 error、失败书入册、成功书删源、失败书留源）
  // 2026-11-11 根治「失败书不入册」（同上口径）：判定用「已完成」口径副本，否则收尾收集 failed=0（partial_cleanup.failed:0 实锤）
  const stMid = deriveStatus({ ...state, phase: 'done' }, readEvents(rid));
  const allOkNow = stMid.total > 0 && stMid.summary['成功'] === stMid.total;
  const okDone = allOkNow ? finalizeIfDone(state, stMid) : finalizePartial(state, stMid);
  if (!okDone) fail('cleanup', 2, '收尾判定未达成（内部不一致，未收尾）');
  const stEnd = deriveStatus(state, readEvents(rid));
  const failedList = stEnd.report?.failed || [];
  emit('done', { ok: true, run_id: rid, summary: stEnd.summary, results: stEnd.results.length, failed: failedList, check: stEnd.check });
  // 进程结束汇报（项4）：成功/失败一行列全（结构化数据另走 done.failed + status.report）
  emit('log', { line: `[收尾] 进程结束汇报：成功 ${stEnd.summary['成功'] || 0} · 失败 ${failedList.length}` + (failedList.length ? ` —— ${failedList.map(f => `《${f.title || f.name}》${f.err || ''}`).join('；')}` : ''), tag: 'done' });
  releaseLock();
  process.exit(0);
})().catch(e => fail('orch', 1, (e && e.stack) || String(e)));
