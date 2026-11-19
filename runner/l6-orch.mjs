#!/usr/bin/env node
// runner/l6-orch.mjs —— 第六阶段·图文素材上传编排（L6 面板 /api/l6/run 拉起；2026-11-07 立项）
// 用法: node runner/l6-orch.mjs --req <请求JSON路径>
// 流程: 前置(端口探活→登录自愈) → 逐单元 [步骤1 上传 cl-upload6 → exit 0 → 步骤2 建组 cl-group6] → (可选)删本地源
// 输出: stdout 每行一个 JSON {type:'log'|'state'|'error'|'exit'|'done'}（面板 NDJSON 流）；
//       同时追加 runner/tmp/l6-events.jsonl（结构化事件，页面刷新后日志可回读）
// 状态: runner/tmp/l6-state.json（原子写，面板 /api/l6/status 真值源）
// 退出码: 0 全绿；2 前置/端口；3 登录；4 参数/日期目录；其余=子跑手原码透传（非0禁重跑，红线呈报）
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as S from './l6-status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NODE = (() => {
  const cands = [process.env.L6_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
  return cands.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;
})();

const sleep = ms => new Promise(r => setTimeout(r, ms));

const ai = process.argv.indexOf('--req');
if (ai < 0 || !process.argv[ai + 1]) { out('error', { stage: 'usage', code: 2, tail: '用法: l6-orch.mjs --req <请求JSON>' }); process.exit(2); }
let REQ = null;
try { REQ = JSON.parse(fs.readFileSync(process.argv[ai + 1], 'utf8')); } catch (e) { out('error', { stage: 'usage', code: 2, tail: '请求JSON不可读: ' + String(e.message || e) }); process.exit(2); }

const RUN_ID = REQ.run_id || `l6-${Date.now()}`;
const DRY = process.env.L6_DRY === '1' || REQ.dry === true;      // 干跑预演：零平台写入、零仓库写入
const FORCE = REQ.force === true;                                  // 强制重跑：探针「组已建」不再短路（2026-11-14 裁决①②）
const PORT = String(REQ.port || '9251');
const TIMEOUT_MS = Math.max(5, +(REQ.timeoutMin || 20)) * 60 * 1000;
const DEL_LOCAL = REQ.delLocal === true;
// ── B（单元级流水线，2026-11-12 提速令）：缺省开（unit N 建组时 unit N+1 同时起传）；L6_PIPELINE=0 → 旧串行 ──
const PIPE = process.env.L6_PIPELINE !== '0';
// 可测性（mock 冒烟用）：跑手文件路径 env 覆盖，缺省=原路径（零行为变化）
const UP_RUNNER = process.env.CL_UP_RUNNER || 'cl-upload6.mjs';
const GRP_RUNNER = process.env.CL_GRP_RUNNER || 'cl-group6.mjs';
const KA_RUNNER = process.env.CL_KA_RUNNER || 'cl-keepalive.mjs';
const PROBE_RUNNER = process.env.CL_PROBE_RUNNER || 'cl-unitprobe6.mjs';   // 2026-11-14 裁决①：单元跑前双探针（组已建/图全在库），替代人工勾选
// 流水线模式下给两跑手各钉一个 tab（双tab隔离，防互抢同 tab 导航打架）；非流水线不传 → 原选择逻辑零扰动
const tabEnv = which => (PIPE ? { CL_TAB_URL_MATCH: which === 'up' ? 'material/common/material/create' : 'carousel-material' } : {});
// 2026-11-10 作者批「L6 输入层加创量账号密码」：所给账号透传 keepalive/mobgi-login（禁入日志）
const CL_USER = String(REQ.clUser || '');
const CL_PASS = String(REQ.clPass || '');
const credEnv = () => (CL_USER ? { MOBGI_USER: CL_USER, MOBGI_PASS: CL_PASS } : {});
// 运行中增删单元队列（面板是唯一写方；编排只读、按 op.id 去重；按 run_id 隔离防跨批残留）
const QUEUE_PATH = path.join(S.REQ_DIR, `l6-queue-${RUN_ID}.json`);
const appliedOps = new Set();

function out(type, data) { try { process.stdout.write(JSON.stringify({ type, data }) + '\n'); } catch { /* 忽略 */ } }
function log(msg, extra = {}) {
  const line = String(msg);
  out('log', line);
  appendEvent({ event: 'log', data: line.slice(0, 400), ...extra });
}
function appendEvent(o) {
  try { fs.appendFileSync(S.EVENTS_PATH, JSON.stringify({ ts: new Date().toISOString(), run_id: RUN_ID, ...o }) + '\n'); } catch { /* 日志失败不影响主流程 */ }
}

// ── 状态 ──
const STATE = {
  run_id: RUN_ID, phase: 'pre', started_at: new Date().toISOString(), ended_at: null,
  params: {
    dir: REQ.dir, dateDir: REQ.dateDir, dateISO: REQ.dateISO, special: REQ.special, group: REQ.group,
    specialId: REQ.specialId, groupId: REQ.groupId, cateId: REQ.cateId, cateName: REQ.cateName,
    port: PORT, timeoutMin: REQ.timeoutMin, delLocal: DEL_LOCAL,
  },
  units: (REQ.units || []).map(u => ({
    key: u.key, name: u.name, kw: u.kw, path: u.path, expect: u.expect, audio: u.audio,
    stage: 'pending', upload: null, group: null, err: null, fail_stage: null,
  })),
  error: null, deleted: {},
};
const save = () => S.writeState(STATE);
const setPhase = ph => { STATE.phase = ph; save(); };

function finish(code, error) {
  const c = Number.isFinite(+code) && +code !== 0 ? +code : (error ? 2 : 0);   // null/undefined 码兜底，防误判 exit 0
  STATE.ended_at = new Date().toISOString();
  if (error) { STATE.phase = 'failed'; STATE.error = { ...error, code: error.code ?? c, at: new Date().toISOString() }; }
  else STATE.phase = 'done';
  save();
  appendEvent({ event: 'run_end', code: c, error: error || null });
  out('exit', c);
  out('done', { ok: c === 0, exit: c, run_id: RUN_ID });
  S.releaseLock();
  try { fs.rmSync(QUEUE_PATH, { force: true }); } catch { /* 队列残留不影响 */ }
  process.exit(c);
}

// ── 运行中增删单元（2026-11-10 作者批「当前在途批立即生效」）──
//    del=只跳过尚未开跑的单元（在跑的不中断）；add=服务端已校验，排队尾；面板写、编排读，按 op.id 去重幂等
function applyQueue() {
  let q; try { q = JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8')); } catch { return; }
  let changed = false;
  for (const op of (q.ops || [])) {
    if (!op || !op.id || appliedOps.has(op.id)) continue;
    appliedOps.add(op.id);
    if (op.op === 'del') {
      const u = STATE.units.find(x => x.key === op.key && x.stage === 'pending');
      if (u) { u.removed = true; u.stage = 'removed'; changed = true; log(`[队列] 已移除单元 ${u.key}（本批不再执行）`); appendEvent({ event: 'unit_removed', unit: u.key }); }
      else log(`[队列] 忽略移除 ${op.key}（不存在或已在执行/完成）`);
    } else if (op.op === 'add') {
      const a = op.unit || {};
      if (!a.path || !a.key || STATE.units.some(x => x.path === a.path || x.key === a.key)) { log(`[队列] 忽略加入 ${a.key || a.path}（清单已有）`); continue; }
      if (!fs.existsSync(a.path)) { log(`[队列] 忽略加入 ${a.key}（源目录已不存在）`); continue; }
      // 2026-11-14 裁决②：原「shelf 有 group_id 则拒加入」已删 —— 是否已建组由跑前平台探针裁决（shelf 只展示不拦）
      STATE.units.push({ key: a.key, name: a.name, kw: a.kw, path: a.path, expect: a.expect, audio: a.audio, stage: 'pending', upload: null, group: null, err: null, fail_stage: null });
      changed = true; log(`[队列] 新加入单元 ${a.key}（排队尾）`); appendEvent({ event: 'unit_added', unit: a.key, name: a.name });
    }
  }
  if (changed) save();
}

// ── 子进程执行（行流回调 + 硬超时） ──
const CH = new Set();   // 在跑子进程（流水线=upload/group 双槽并行；SIGTERM 全杀）
function runChild(relScript, args, env, onLine, timeoutMs) {
  return new Promise(resolve => {
    const abs = path.isAbsolute(relScript) ? relScript : path.join(ROOT, 'runner', relScript);
    let tail = '', child = null, to = null, done = false, timedOut = false;
    const finishOnce = code => { if (done) return; done = true; if (to) clearTimeout(to); resolve({ code: timedOut ? -1 : code, tail }); };
    try { child = spawn(NODE, [abs, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }); }
    catch (e) { return resolve({ code: -1, tail: String(e.message || e) }); }
    CH.add(child);
    const onBuf = buf => buf.toString('utf8').split('\n').forEach(l => {
      if (!l.trim()) return;
      tail = (tail + l + '\n').slice(-6000);
      try { onLine && onLine(l); } catch { /* 回调异常不影响 */ }
    });
    child.stdout.on('data', onBuf);
    child.stderr.on('data', onBuf);
    to = setTimeout(() => { timedOut = true; log(`[超时] 超过 ${Math.round(timeoutMs / 60000)}min → 杀子进程`); try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.on('error', e => { CH.delete(child); tail += '\nspawn error: ' + String(e.message || e); finishOnce(-1); });
    child.on('close', code => { CH.delete(child); finishOnce(code); });
  });
}

async function portAlive() {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); return r.ok; } catch { return false; }
}

// ── 前置：端口 → 登录（--check 只读；过期自动自愈；仅 2/5 转人工） ──
async function preflight() {
  setPhase('pre');
  log(`[前置] 探活端口 ${PORT} …`);
  if (!(await portAlive())) {
    // Ask2（2026-11-09 作者批）：面板/纯脚本已在起跑前 ensure 过，这里只作兜底（ensure 与起跑之间端口崩了）
    log('[前置] 端口 DOWN → 尝试自动拉起…');
    const { ensurePort } = await import('./l6-ensure9251.mjs');
    const ep = await ensurePort({ port: PORT, log: m => log(m) });
    if (!ep.ok) return finish(2, { stage: 'port', code: 2, tail: ep.tail || `端口 ${PORT} DOWN —— 自动拉起失败` });
    log(ep.launched ? '[前置] ✓ 已自动拉起并就绪' : '[前置] ✓ 端口已恢复');
  }
  log('[前置] 会话预检 cl-keepalive --check …');
  const ck = await runChild(KA_RUNNER, ['--check'], { CL_PORT: PORT, ...credEnv() }, l => log(l), 90000);
  if (ck.code === 0) { log('[前置] ✓ 会话新鲜' + (CL_USER ? '（登录账号==所给账号）' : '')); appendEvent({ event: 'ka', fresh: true }); return true; }
  if (ck.code === 3) {
    log(CL_USER ? '[前置] 会话过期/账号不符 → 按所给账号自愈（串行换票）…' : '[前置] 会话过期 → 自动自愈（串行换票）…');
    appendEvent({ event: 'ka', fresh: false, heal: true });
    const heal = await runChild(KA_RUNNER, [], { CL_PORT: PORT, ...credEnv() }, l => log(l), 180000);
    if (heal.code === 0) { log('[前置] ✓ 自愈成功'); return true; }
    return finish(heal.code === 5 ? 5 : 3, { stage: 'login', code: heal.code, tail: `登录自愈失败（exit ${heal.code}）—— 仅 exit 2/5 转人工手登\n${heal.tail.slice(-800)}` });
  }
  return finish(ck.code === 2 ? 2 : 3, { stage: 'login', code: ck.code, tail: `会话预检异常（exit ${ck.code}）\n${ck.tail.slice(-800)}` });
}

// ── 步骤1 上传 ──
async function doUpload(u) {
  u.stage = 'uploading';
  u.upload = { start: new Date().toISOString(), end: null, code: null, done: 0, total: u.expect, sub: '启动' };
  save();
  appendEvent({ event: 'unit_start', step: 'upload', unit: u.key, name: u.name });
  log(`\n════ 上传 ${u.key}（${u.expect} 张）→ ${STATE.params.special} › ${STATE.params.group} › ${STATE.params.dateDir} ════`);

  const r = await runChild(UP_RUNNER, [u.path, '--date', STATE.params.dateDir], {
    CL_PORT: PORT, CL_SPECIAL_ID: String(STATE.params.specialId), CL_GROUP_ID: String(STATE.params.groupId),
    // 2026-11-10 目标文件夹软编码：名字随 ID 一起传，cl-upload6 回读校验/日志用「你选的目录」而非硬编码
    CL_SPECIAL_NAME: String(STATE.params.special || ''), CL_GROUP_NAME: String(STATE.params.group || ''),
    ...tabEnv('up'),   // B：流水线模式钉 material/create tab（非流水线不传）
  }, line => {
    let m;
    if ((m = /待传 (\d+)\/(\d+)/.exec(line))) { u.upload.total = +m[2]; }
    if ((m = /\[(\d+)\/(\d+)\]\s*✓/.exec(line))) { u.upload.done = +m[1]; u.upload.sub = `直传 ${m[1]}/${m[2]}`; save(); }
    else if ((m = /──\s*(.+?)\s*──/.exec(line))) { u.upload.sub = m[1]; save(); }
    else if ((m = /回查命中 (\d+)\/(\d+)/.exec(line))) { u.upload.done = +m[1]; u.upload.total = +m[2]; u.upload.sub = `回查 ${m[1]}/${m[2]}`; save(); }
    log(`[上传·${u.key}] ${line}`, { step: 'upload', unit: u.key });
  }, TIMEOUT_MS);

  u.upload.end = new Date().toISOString();
  u.upload.code = r.code;
  u.upload.sub = r.code === 0 ? '完成' : `exit ${r.code}`;
  if (r.code !== 0) {
    u.stage = 'failed'; u.fail_stage = 'upload';
    u.err = (r.code === -1 ? '超时被杀' : `上传 exit ${r.code}`) + '：' + r.tail.split('\n').filter(Boolean).slice(-6).join(' ⏎ ').slice(-600);
    save();
    appendEvent({ event: 'unit_end', step: 'upload', unit: u.key, code: r.code });
    return false;
  }
  u.stage = 'uploaded';
  save();
  appendEvent({ event: 'unit_end', step: 'upload', unit: u.key, code: 0, ms: Date.parse(u.upload.end) - Date.parse(u.upload.start) });
  return true;
}

// ── 步骤2 建组 ──
async function doGroup(u) {
  u.stage = 'grouping';
  u.group = { start: new Date().toISOString(), end: null, code: null, id: null, sub: '启动' };
  save();
  appendEvent({ event: 'unit_start', step: 'group', unit: u.key });
  log(`\n──── 建组 ${u.key}（CL_NAME=${u.name}｜KW=${u.kw}｜${u.expect} 张）────`);

  const r = await runChild(GRP_RUNNER, [], {
    CL_PORT: PORT, CL_NAME: u.name, CL_KW: u.kw, CL_AUDIO: u.audio || '',
    CL_CATE: String(STATE.params.cateId), CL_CATE_NAME: String(STATE.params.cateName || '品精组'),
    CL_EXPECT: String(u.expect),
    ...tabEnv('grp'),   // B：流水线模式钉 carousel-material tab（非流水线不传）
  }, line => {
    let m;
    if ((m = /\[p1b\]\s*步\s*(\d+)[^\s]*\s*(.*)/.exec(line))) { u.group.sub = `步${m[1]} ${m[2]}`.slice(0, 40); save(); }
    else if (/^(\{.*"ok".*\})$/.test(line.trim())) { try { const o = JSON.parse(line.trim()); if (o.id) { u.group.id = o.id; u.group.sub = `完成 id=${o.id}`; save(); } } catch { /* 非JSON */ } }
    log(`[建组·${u.key}] ${line}`, { step: 'group', unit: u.key });
  }, TIMEOUT_MS);

  u.group.end = new Date().toISOString();
  u.group.code = r.code;
  if (r.code !== 0) {
    u.stage = 'failed'; u.fail_stage = 'group';
    u.err = (r.code === -1 ? '超时被杀' : `建组 exit ${r.code}`) + '：' + r.tail.split('\n').filter(Boolean).slice(-6).join(' ⏎ ').slice(-600);
    u.group.sub = `exit ${r.code}`;
    save();
    appendEvent({ event: 'unit_end', step: 'group', unit: u.key, code: r.code });
    return false;
  }
  if (!u.group.id) {   // stdout 末行 JSON 里取 id（解析不到不算失败，回查已由跑手断言）
    const m = /"id"\s*:\s*(\d+)/.exec(r.tail);
    if (m) u.group.id = +m[1];
  }
  u.group.sub = `完成${u.group.id ? ' id=' + u.group.id : ''}`;
  u.stage = 'done';
  save();
  appendEvent({ event: 'unit_end', step: 'group', unit: u.key, code: 0, id: u.group.id, ms: Date.parse(u.group.end) - Date.parse(u.group.start) });
  return true;
}

// ── 可选：删本地源（仅该单元两步全绿；精确路径，禁通配；删完自底向上清空目录直到扫描根） ──
function cleanupUnit(u) {
  const root = path.resolve(STATE.params.dir);
  const target = path.resolve(u.path);
  // F3（2026-11-07 作者批）：单元即源目录本身（拖单本书当源目录）→ 按安全策略不删，且如实标注，不再谎称「越界」
  if (target === root) {
    log(`[清理] 单元即源目录本身 → 按安全策略不删本地源: ${target}`);
    u.cleanup = 'skipped_root';
    if (u.group && typeof u.group.sub === 'string') u.group.sub = `${u.group.sub} · 未删源(单元=源目录)`;
    appendEvent({ event: 'deleted_skip', unit: u.key, path: target, reason: 'unit_equals_root' });
    save();
    return false;
  }
  if (!target.startsWith(root + path.sep)) { log(`[清理] 路径越界，跳过: ${target}`); return false; }
  try {
    fs.rmSync(target, { recursive: true, force: true });
    STATE.deleted[target] = new Date().toISOString();
    log(`[清理] ✓ 已删 ${path.relative(root, target)}`);
    let d = path.dirname(target);
    while (d.startsWith(root + path.sep)) {
      let ents = []; try { ents = fs.readdirSync(d); } catch { break; }
      if (ents.length) break;
      try { fs.rmdirSync(d); log(`[清理] ✓ 已删空目录 ${path.relative(root, d)}`); } catch { break; }
      d = path.dirname(d);
    }
    save();
    appendEvent({ event: 'deleted', unit: u.key, path: target });
    return true;
  } catch (e) {
    log(`[清理] ✗ 删除失败（保留）: ${String(e.message || e)}`);
    appendEvent({ event: 'deleted_fail', unit: u.key, path: target, err: String(e.message || e) });
    return false;
  }
}

// ── 2026-11-14 作者裁决①②③：单元跑前双探针（平台真值唯一裁决，替代人工勾选「跳过上传」）──
//    cl-unitprobe6 只读探两值：组已建 → 该单元直接标完成（写结果仓库，跳过上传+建组）；
//    图逐序号全在库 → 跳过上传直进建组；都不满足 → 正常走上传。探针 exit≠0 → 该单元 failed 跳过（沿 11-12 令，不终止整批）。
//    返回契约: {done:true}=组已建已标完成 / {upload:'skip'}=图全在库跳传 / {upload:'run'}=正常上传
//              / {fail:{code,tail}}=登录失效停本单元 / 探针其它异常→降级 {upload:'run'}（上传段自带幂等预筛，不误杀）
async function doProbe(u) {
  u.probe = { at: new Date().toISOString(), code: null, group: null, imgs: null };
  log(`\n──── 跑前探针：${u.key}（组名=${u.name}｜KW=${u.kw}｜${u.expect} 张）────`);
  const r = await runChild(PROBE_RUNNER, [], {
    CL_PORT: PORT, CL_NAME: u.name, CL_KW: u.kw || '', CL_EXPECT: String(u.expect),
    ...tabEnv('up'),   // 探针与上传同槽同 tab 口径（流水线钉 material/create；非流水线不传）
  }, l => log(`[探针·${u.key}] ${l}`, { step: 'probe', unit: u.key }), 240000);   // 240s：覆盖信号量等待（对方长表达式最长 60s×两探）+ 页内 50s 预算
  u.probe.code = r.code;
  if (r.code !== 0) {
    const tail = r.tail.split('\n').filter(Boolean).slice(-5).join(' ⏎ ').slice(-500);
    if (r.code === 3) {
      u.stage = 'failed'; u.fail_stage = 'probe';
      u.err = `跑前探针 exit 3（登录失效）：${tail}`;
      save();
      appendEvent({ event: 'unit_end', step: 'probe', unit: u.key, code: 3 });
      return { fail: { code: 3, tail: u.err } };
    }
    log(`[探针·${u.key}] ⚠ exit ${r.code} → 降级走正常上传（上传段自带幂等预筛）: ${tail}`);
    save();
    return { upload: 'run' };
  }
  // 解析 stdout 末行 JSON 契约
  const line = r.tail.split('\n').map(s => s.trim()).filter(s => s.startsWith('{"ok"')).pop();
  let o = null; try { o = JSON.parse(line); } catch { /* 走下方兜底 */ }
  if (!o || o.ok !== true) {
    log(`[探针·${u.key}] ⚠ 契约不可解析 → 降级走正常上传: ${String(line || r.tail).slice(0, 300)}`);
    save();
    return { upload: 'run' };
  }
  u.probe.group = o.group; u.probe.imgs = o.imgs;
  if (o.group && o.group.exists) {
    if (FORCE) { log(`[探针·${u.key}] 组已建 id=${o.group.id} 但勾了强制重跑 → 照常执行`); save(); return { upload: 'run' }; }
    // 裁决①「已建组就显示完成，继续下个单元」：标 done + 写结果仓库（平台真值 id）
    const t = new Date().toISOString();
    u.stage = 'done';
    u.upload = { start: t, end: t, code: 0, done: u.expect, total: u.expect, sub: '探针:组已建·跳过上传' };
    u.group = { start: t, end: t, code: 0, id: o.group.id || null, sub: `探针:平台已建组(${o.group.imgs ?? '?'}张)·跳过` };
    save();
    appendEvent({ event: 'unit_start', step: 'probe', unit: u.key, mode: 'group-exists' });
    appendEvent({ event: 'unit_end', step: 'probe', unit: u.key, code: 0, skip: 'done', group_id: o.group.id || null });
    log(`[探针·${u.key}] ✓ 平台已有同名组 id=${o.group.id}（${o.group.imgs ?? '?'} 张）→ 标完成，继续下一单元`);
    try {
      const shelf = S.readShelf();
      S.writeShelf(S.mergeShelf(shelf, [{
        name: u.name, unit: u.key, imgs: u.expect, group_id: o.group.id || null,
        cate: STATE.params.cateName, dateDir: STATE.params.dateDir, at: t, path: u.path, via: 'probe',
      }]));
    } catch (e) { log('[仓库] 探针写入失败（不影响批次）: ' + String(e.message || e)); }
    if (DEL_LOCAL) log(`[探针·${u.key}] ⚠ 探针标完成的单元不删本地源（未跑两步，不满足删除前提）`);
    return { done: true };
  }
  if (o.imgs && o.imgs.complete) {
    log(`[探针·${u.key}] ✓ 图逐序号全在库 ${o.imgs.found}/${o.imgs.expect} → 跳过上传，直进建组`);
    save();
    return { upload: 'skip' };
  }
  log(`[探针·${u.key}] ○ 组未建、图不全${o.imgs ? `（${o.imgs.found ?? 0}/${o.imgs.expect ?? u.expect}，缺=${(o.imgs.missing || []).join(',') || '无'}）` : ''} → 正常上传`);
  save();
  return { upload: 'run' };
}

// ── B（2026-11-12 提速令）：单元级流水线 —— upload 队列与 group 队列各一个并发槽 ──
//    unit N 建组时 unit N+1 同时起传；任一子进程 exit≠0 → 该单元标 failed 并跳过，
//    双槽继续吃余下单元（2026-11-12 作者令：人工问题不终止整批，批末统一汇总 finish）
async function runPipeline() {
  // 2026-11-12 作者令「人工问题报错不终止进程，标明错误跳过继续，批末在 L6 网页汇报」：
  //   单元级失败（0字节源图/字段未识别/回查未中等）→ 该单元标 stage=failed + 跳过，余下单元照常跑完；
  //   批末由 main() 按 stage=failed 汇总 finish（页面横幅+失败清单+失败 chip）。批级前置失败（端口/登录/锁/参数）仍即刻停。
  let failN = 0;                              // 本批已跳过的失败单元计数（仅日志）
  let upRunning = 0, grpRunning = 0;          // 双槽在跑计数；phase：有 upload=upload，否则有 group=group
  const syncPhase = () => {
    if (upRunning) setPhase('upload');
    else if (grpRunning) setPhase('group');
    // 双空闲瞬间保持现值（下一动作立即改写；不引入新 phase 值防面板误读；横杆以 deriveStatus 单元级判定为准）
  };
  const gq = [];                             // 建组队列（该单元上传完成即入队）
  let uploadExhausted = false;
  let wake = null;
  const wakeG = () => { if (wake) { const r = wake; wake = null; r(); } };
  let cursor = 0;
  let upSeq = 0;
  const nextUnit = () => {                   // 运行中增删：每轮 applyQueue 后向后扫（add=队尾可被拾起、del=pending 跳过）
    applyQueue();
    while (cursor < STATE.units.length) {
      const u = STATE.units[cursor++];
      if (!u) continue;
      if (u.removed || u.stage === 'removed') { log(`\n──── 已移除，跳过：${u.key} ────`); continue; }
      return u;
    }
    return null;
  };
  const runUp = async u => {
    upRunning++; syncPhase();
    let bad = null;
    try {
      // 2026-11-14 裁决①：每单元先探针（组已建→标完成 / 图全在库→跳传 / 否则正常传）
      const pb = await doProbe(u);
      if (pb && pb.fail) {
        bad = { fc: pb.fail.code, err: { stage: 'probe', unit: u.key, code: pb.fail.code, tail: pb.fail.tail } };
      } else if (pb && pb.done) {
        // 组已建 → doProbe 内已标 done + 写仓库，不入建组队列
      } else if (pb && pb.upload === 'skip') {
        // 图逐序号全在库 → 跳过上传，标 uploaded 直进建组
        const t = new Date().toISOString();
        u.stage = 'uploaded';
        u.upload = { start: t, end: t, code: 0, done: u.expect, total: u.expect, sub: '探针:图全在库·跳过上传' };
        save();
        appendEvent({ event: 'unit_start', step: 'upload', unit: u.key, mode: 'probe-skip' });
        appendEvent({ event: 'unit_end', step: 'upload', unit: u.key, code: 0, skipped: true });
      } else if (!(await doUpload(u))) {
        bad = { fc: u.upload?.code || 2, err: { stage: 'upload', unit: u.key, code: u.upload?.code, tail: u.err } };
      }
    } finally { upRunning--; syncPhase(); }
    if (bad) { failN++; log(`\n⚠ 单元失败（${bad.err.stage} exit ${bad.err.code ?? '—'}）→ 已标记跳过，继续下一单元: ${u.key}`); return { ok: false }; }
    if (u.stage === 'done') return { ok: true, skipGroup: true };   // 探针标完成 → 不进建组
    return { ok: true };
  };
  const runGrp = async u => {
    grpRunning++; syncPhase();
    let bad = null;
    try {
      if (!(await doGroup(u))) bad = { fc: u.group?.code || 2, err: { stage: 'group', unit: u.key, code: u.group?.code, tail: u.err } };
    } finally { grpRunning--; syncPhase(); }
    if (bad) { failN++; log(`\n⚠ 单元失败（${bad.err.stage} exit ${bad.err.code ?? '—'}）→ 已标记跳过，继续下一单元: ${u.key}`); return false; }
    // 入结果仓库（按名去重，当前批次优先）——与串行同口径
    try {
      const shelf = S.readShelf();
      const merged = S.mergeShelf(shelf, [{
        name: u.name, unit: u.key, imgs: u.expect, group_id: u.group.id || null,
        cate: STATE.params.cateName, dateDir: STATE.params.dateDir,
        at: u.group.end, path: u.path,
      }]);
      S.writeShelf(merged);
    } catch (e) { log('[仓库] 写入失败（不影响批次）: ' + String(e.message || e)); }
    if (DEL_LOCAL) { if (!upRunning && !grpRunning) setPhase('cleanup'); cleanupUnit(u); syncPhase(); }
    return true;
  };

  const groupLane = (async () => {
    for (;;) {
      if (!gq.length) {
        if (uploadExhausted) return;
        await new Promise(r => { wake = r; });
        continue;
      }
      await runGrp(gq.shift());
    }
  })();
  const uploadLane = (async () => {
    try {
      for (;;) {
        const u = nextUnit();
        if (!u) return;
        log(`\n══════ 单元（流水线）${++upSeq}/${STATE.units.length}：${u.key} ══════`);
        const res = await runUp(u);
        if (res && res.ok && !res.skipGroup) { gq.push(u); wakeG(); }   // 失败/探针标完成不入建组队列（11-12 不终止整批 + 11-14 探针裁决）
        else if (res && res.ok && res.skipGroup) log(`[流水线] ${u.key} 探针标完成 → 不进建组队列`);
      }
    } finally {
      uploadExhausted = true;                                 // 无论成败都放行 groupLane 收尾（防挂死）
      wakeG();
    }
  })();

  try {
    await Promise.all([uploadLane, groupLane]);
  } catch (e) {                                        // 意外异常：杀在跑子进程防孤儿，再交 main 兜底停批
    for (const c of CH) { try { c.kill('SIGKILL'); } catch {} }
    throw e;
  }
  if (failN) log(`\n[流水线] 本批跳过失败单元 ${failN} 个 → 交批末统一汇总`);
}

// ── 主流程 ──
async function main() {
  if (!Array.isArray(REQ.units) || !REQ.units.length) return finish(4, { stage: 'params', code: 4, tail: '单元清单为空' });
  if (!REQ.dir || !fs.existsSync(REQ.dir)) return finish(4, { stage: 'params', code: 4, tail: '源目录不存在: ' + REQ.dir });

  const lk = S.acquireLock();
  if (!lk.ok) return finish(2, { stage: 'lock', code: 2, tail: lk.busy ? `已有编排在跑（pid=${lk.busy.pid}）` : String(lk.err || '锁失败') });
  fs.writeFileSync(S.EVENTS_PATH, '');                       // 新一轮事件流（旧的随状态备份）
  save();
  appendEvent({ event: 'run_start', units: STATE.units.length, params: STATE.params });
  log(`[L6] 批次 ${RUN_ID} 启动 · ${STATE.units.length} 个单元 · 端口 ${PORT} · 超时 ${REQ.timeoutMin}min/步 · 删源=${DEL_LOCAL ? '开' : '关'}`);

  // ── 2026-11-14 裁决②：结果仓库（shelf）不再拦 —— 组是否已建由「平台探针」逐单元裁决（shelf 只做展示记录）──
  //    原批前 shelf 幂等护栏已删：台账可能被清空/过时，平台真值才是唯一裁决（doProbe 逐单元判组已建→标完成）。

  // ── 干跑（L6_DRY=1）：不 spawn 跑手、不碰平台、不写结果仓库，只验状态机/耗时/渲染（无需端口/登录） ──
  if (DRY) {
    STATE.params.dry = true; save();
    log('[DRY] 干跑模式：跳过真实上传/建组（零平台写入、零仓库写入）');
    for (const u of STATE.units) {
      applyQueue();
      if (u.removed || u.stage === 'removed') { log(`[DRY] 跳过已移除单元 ${u.key}`); continue; }
      setPhase('upload');
      u.stage = 'uploading'; u.upload = { start: new Date().toISOString(), done: 0, total: u.expect, sub: 'DRY 启动', code: null }; save();
      await sleep(260);
      u.upload.done = u.expect; u.upload.sub = `DRY 直传 ${u.expect}/${u.expect}`; save();
      await sleep(160);
      u.upload.end = new Date().toISOString(); u.upload.code = 0; u.stage = 'uploaded'; u.upload.sub = 'DRY 完成'; save();
      setPhase('group');
      u.stage = 'grouping'; u.group = { start: new Date().toISOString(), id: null, sub: 'DRY 步6' }; save();
      await sleep(260);
      u.group.end = new Date().toISOString(); u.group.code = 0; u.group.sub = 'DRY 完成'; u.stage = 'done'; save();
      log(`[DRY] 单元完成 ${u.key}（上传 ${u.upload.start.slice(11, 19)} → 建组 ${u.group.end.slice(11, 19)}）`);
    }
    log('\n✅ 干跑完成（未写平台、未写仓库）');
    return finish(0, null);
  }

  const okPre = await preflight();
  if (okPre !== true) return;                                  // finish 已在 preflight 内收口

  // 顺序执行：单元非 0 → 标 failed 跳过继续（2026-11-12 作者令：人工问题不终止整批，批末汇总汇报）
  // B（2026-11-12 流水线缺省）：L6_PIPELINE≠0 → runPipeline（upload/group 双槽并行）；=0 → 下方旧串行 for
  if (PIPE) { await runPipeline(); } else for (let i = 0; i < STATE.units.length; i++) {
    applyQueue();                                             // 运行中增删：删=跳过未开跑的、加=排队尾（2026-11-11 在途批立即生效）
    const u = STATE.units[i];
    if (u.removed || u.stage === 'removed') { log(`\n──── 已移除，跳过：${u.key} ────`); continue; }
    log(`\n══════ 单元 ${i + 1}/${STATE.units.length}：${u.key} ══════`);
    // 2026-11-14 裁决①：跑前探针（组已建→标完成续下一单元；图全在库→跳传；否则正常传）
    const pb = await doProbe(u);
    if (pb && pb.fail) { log(`\n⚠ 单元失败（probe exit ${pb.fail.code}）→ 已标记跳过，继续下一单元: ${u.key}`); continue; }
    if (pb && pb.done) continue;                              // 组已建 → doProbe 已标 done+写仓库
    if (pb && pb.upload === 'skip') {
      const t = new Date().toISOString();
      u.stage = 'uploaded';
      u.upload = { start: t, end: t, code: 0, done: u.expect, total: u.expect, sub: '探针:图全在库·跳过上传' };
      save();
      appendEvent({ event: 'unit_start', step: 'upload', unit: u.key, mode: 'probe-skip' });
      appendEvent({ event: 'unit_end', step: 'upload', unit: u.key, code: 0, skipped: true });
    } else {
      setPhase('upload');
      if (!(await doUpload(u))) {
        log(`\n⚠ 单元失败（upload exit ${u.upload?.code ?? '—'}）→ 已标记跳过，继续下一单元: ${u.key}`); continue;
      }
    }
    setPhase('group');
    if (!(await doGroup(u))) { log(`\n⚠ 单元失败（group exit ${u.group?.code ?? '—'}）→ 已标记跳过，继续下一单元: ${u.key}`); continue; }

    // 入结果仓库（按名去重，当前批次优先）
    try {
      const shelf = S.readShelf();
      const merged = S.mergeShelf(shelf, [{
        name: u.name, unit: u.key, imgs: u.expect, group_id: u.group.id || null,
        cate: STATE.params.cateName, dateDir: STATE.params.dateDir,
        at: u.group.end, path: u.path,
      }]);
      S.writeShelf(merged);
    } catch (e) { log('[仓库] 写入失败（不影响批次）: ' + String(e.message || e)); }

    if (DEL_LOCAL) { setPhase('cleanup'); cleanupUnit(u); }
  }

  const all = STATE.units.filter(u => u.stage === 'done').length;
  const removedN = STATE.units.filter(u => u.removed).length;
  const failedUnits = STATE.units.filter(u => u.stage === 'failed');   // 2026-11-12 作者令：批末汇报失败清单
  if (!all && removedN && removedN === STATE.units.length) { log('\n✅ 全部单元已被移除，批次结束'); return finish(0, null); }
  if (failedUnits.length) {
    const brief = failedUnits.map((u, i) => `  ${i + 1}. ${u.key}〔${u.fail_stage || '—'}〕${String(u.err || '未知错误').split('\n')[0].slice(0, 180)}`);
    const f0 = failedUnits[0];
    // 2026-11-14：fail_stage=probe → 透传探针退出码（原 upload 取码位对 probe 单元会落成兜底 2）
    const c0 = (f0.fail_stage === 'group' ? f0.group?.code : f0.fail_stage === 'probe' ? f0.probe?.code : f0.upload?.code);
    const code = Number.isFinite(+c0) && +c0 !== 0 ? +c0 : 2;
    const tail = `本批 ${STATE.units.length} 个单元：成功 ${all}、失败 ${failedUnits.length}${removedN ? `、已移除 ${removedN}` : ''}（失败单元已跳过，其余单元照常跑完）\n失败清单（需人工处理后单独重跑）：\n${brief.join('\n')}`;
    log(`\n⚠ 第六阶段结束：成功 ${all}/${STATE.units.length}，失败 ${failedUnits.length} 个单元（已跳过、继续跑完本批）：\n${brief.join('\n')}\n→ 失败单元需人工处理（补图/改数据/重登）后单独重跑，本批其余单元已完成`);
    return finish(code, { stage: 'batch', unit: failedUnits[0].key, code, tail });
  }
  log(`\n✅ 第六阶段完成 ${all}/${STATE.units.length} 个单元（上传回查全中 + 建组回查全绿${removedN ? `；另 ${removedN} 个已移除` : ''}）`);
  return finish(0, null);
}

// ── 停止（面板 ■ 停止 → SIGTERM） ──
process.on('SIGTERM', () => {
  for (const c of CH) { try { c.kill('SIGKILL'); } catch {} }   // 流水线双槽 → 在跑子进程全杀（原只杀单个 CUR）
  const curs = STATE.units.filter(u => u.stage === 'uploading' || u.stage === 'grouping');   // 流水线可能两单元同时在跑
  for (const cur of curs) { const was = cur.stage; cur.stage = 'failed'; cur.err = '用户停止（SIGTERM）'; cur.fail_stage = cur.fail_stage || (was === 'grouping' ? 'group' : 'upload'); }
  STATE.ended_at = new Date().toISOString();
  STATE.phase = 'failed';
  STATE.error = { stage: 'stop', code: 143, tail: '用户手动停止', at: new Date().toISOString() };
  try { S.writeState(STATE); } catch {}
  appendEvent({ event: 'run_end', code: 143, error: '用户停止' });
  out('exit', 143); out('done', { ok: false, exit: 143, run_id: RUN_ID });
  S.releaseLock();
  process.exit(143);
});

main().catch(e => finish(2, { stage: 'orch', code: 2, tail: String((e && e.stack) || e) }));
