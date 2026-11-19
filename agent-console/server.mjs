#!/usr/bin/env node
/**
 * agent-console · 多智能体作战台服务（新系统）
 * 2026-11-18 作者令「只用在 mac 和 M1，就当新系统」——不入 sync-manifest、不改 panel.mjs、不进 boot-services。
 * 零依赖：静态页（每请求现读） + SSE 实时推送（id=seq 断线回放） + JSONL 持久化 + mock 演示事件流。
 * 二期暂停/续跑：POST /api/task/pause|continue（旗标文件 data/control-<taskId>.json，engine 阶段边界 exit 4=paused）、
 *          GET /api/steps?task=&phase=（步骤流）、data/engine-state.json 状态落盘 + 启动恢复（设计 §4.5）。
 * 用法：node server.mjs [port]     env：AC_PORT / AC_BIND（缺省 127.0.0.1） / AC_DATA（缺省 ./data）
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +(process.env.AC_PORT || process.argv[2] || 19240);
const BIND = process.env.AC_BIND || '127.0.0.1';
const DATA_DIR = process.env.AC_DATA || path.join(ROOT, 'data');
const EVENT_FILE = path.join(DATA_DIR, 'events.jsonl');
const INDEX_FILE = path.join(ROOT, 'index.html');
const MAX_CLIENTS = 100;            // SSE 连接上限（审计项：防连接泄漏打爆内存）
const HB_MS = 15000;                // 心跳（防代理/浏览器掐长连接）
const BUF_LIMIT = 4 * 1024 * 1024;  // 单连接写缓冲上限，超限即断（慢消费者保护）

fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------- 事件库：JSONL 持久化 + 单调 seq ---------- */
let seq = 0;
const clients = new Set(); // {res}

function readAll() {
  if (!fs.existsSync(EVENT_FILE)) return [];
  const out = [];
  for (const line of fs.readFileSync(EVENT_FILE, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* 跳过坏行 */ }
  }
  return out;
}
function eventsSince(n) {
  return readAll().filter(e => typeof e.seq === 'number' && (n == null || e.seq > n));
}
for (const e of readAll()) if (typeof e.seq === 'number' && e.seq > seq) seq = e.seq;

function appendEvent(raw) {
  const e = { ...raw };
  e.seq = ++seq;
  e.event_id = e.event_id || `evt_${String(e.seq).padStart(6, '0')}`;
  e.timestamp = e.timestamp || Date.now();
  fs.appendFileSync(EVENT_FILE, JSON.stringify(e) + '\n');
  const frame = `id: ${e.seq}\nevent: log\ndata: ${JSON.stringify(e)}\n\n`;
  for (const c of [...clients]) {
    try {
      if (c.res.writableLength > BUF_LIMIT) { c.res.destroy(); clients.delete(c); continue; }
      c.res.write(frame);
    } catch { clients.delete(c); }
  }
  return e;
}
setInterval(() => {
  for (const c of [...clients]) {
    try { c.res.write(`: hb ${Date.now()}\n\n`); } catch { clients.delete(c); }
  }
}, HB_MS).unref();

/* ---------- mock 演示流（一期唯一事件源；source:mock 可识别） ---------- */
const AGENT_CN = { commander: '指挥子代理', planner: '策划子代理', auditor: '审计子代理', questioner: '提问子代理', executor: '执行子代理' };
const BASE_TASKS = [
  { id: 't1', name: '拆解任务', status: 'pending', assignee: 'commander', deps: [] },
  { id: 't2', name: '生成计划', status: 'pending', assignee: 'planner', deps: ['t1'] },
  { id: 't3', name: '风险审计', status: 'pending', assignee: 'auditor', deps: ['t2'] },
  { id: 't4', name: '关键提问', status: 'pending', assignee: 'questioner', deps: ['t2'] },
  { id: 't5', name: '执行落地', status: 'pending', assignee: 'executor', deps: ['t3', 't4'] },
];
const snap = over => BASE_TASKS.map(t => ({ ...t, ...(over[t.id] || {}) }));

function buildScenario(taskText) {
  const taskId = 'task_' + Date.now().toString(36);
  const T = taskText || '示例任务：把本周投放数据汇总成三段结论';
  let cum = { input: 0, output: 0 };
  const step = (at, agent, phase, status, f = {}) => {
    cum = { input: cum.input + (f.ti || 0), output: cum.output + (f.to || 0) };
    return { at, ev: {
      task_id: taskId, agent, agent_name: AGENT_CN[agent], phase, status,
      thinking: f.th || '', output: f.out || '', tasks: f.tasks || [],
      dependencies: f.deps || [], risks: f.risks || [], open_questions: f.oq || [],
      token_usage: { input: f.ti || 0, output: f.to || 0 },
      next_actions: f.na || [], source: 'mock',
    } };
  };
  return [
    step(0, 'commander', 'task_analysis', 'running', { th: `收到任务「${T}」，识别目标、约束与验收标准…`, ti: 1400, to: 180 }),
    step(1200, 'commander', 'task_analysis', 'completed', {
      out: '已拆解为 5 个子任务：拆解 → 计划 → 审计 → 提问 → 执行（依赖见看板）。',
      tasks: snap({}), ti: 900, to: 320, na: ['派发策划子代理生成计划'],
    }),
    step(1600, 'planner', 'planning', 'running', { th: '读取指挥拆解结果，编排步骤依赖、所需资源与验收标准…', tasks: snap({ t2: { status: 'running' } }), ti: 2100, to: 240 }),
    step(3200, 'planner', 'planning', 'completed', {
      out: '计划已生成：5 步串并行编排，负责人／输入／输出／完成条件逐项落位；验收 = 四区联动 + 断线回放无缺口。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' } }),
      risks: ['演示环境无真实 LLM 调用（mock 事件源）'], ti: 1500, to: 660, na: ['交审计子代理风险审计'],
    }),
    step(3600, 'auditor', 'audit', 'running', { th: '检查计划完整性、可行性、风险点、边界条件与资源约束…', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'running' } }), ti: 1800, to: 220 }),
    step(5200, 'auditor', 'audit', 'completed', {
      out: '风险等级：中——事件源为 mock，不可作为计费依据；常驻服务需连接上限与心跳（均已实现）。其余可接受。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' } }),
      risks: ['中：mock 数据不可作为计费依据'], oq: ['token 计费真源未接'], ti: 1300, to: 540, na: ['交提问子代理构造关键问题'],
    }),
    step(5600, 'questioner', 'questioning', 'running', { th: '围绕边界情况、异常输入、依赖失败与验收歧义构造问题…', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'running' } }), ti: 1600, to: 260 }),
    step(7000, 'questioner', 'questioning', 'waiting', {
      out: '提出 3 个关键问题（待确认）：①事件源接入时点 ②跨机聚合与否 ③人工介入是否保留；均附默认假设与风险。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'blocked', reason: '3 个关键问题待作者确认' } }),
      oq: ['事件源接入时点？', '是否跨机聚合？', '人工介入按钮是否保留？'], na: ['等待作者澄清'], ti: 900, to: 480,
    }),
    step(7400, 'commander', 'revising', 'waiting', {
      out: '关键问题未澄清，暂停执行（不进执行阶段）；已标注默认假设与风险。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'blocked', reason: '3 个关键问题待作者确认' } }),
      na: ['等待作者答复'], ti: 500, to: 160,
    }),
    step(9000, 'commander', 'revising', 'completed', {
      out: '已获澄清：事件源 = mock、落点 = 新系统（仅 mac/M1）、一期 = UI+SSE+回放全通 → 恢复调度。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' } }),
      na: ['派发执行子代理'], ti: 700, to: 300,
    }),
    step(9400, 'planner', 'revising', 'completed', {
      out: '计划修订完成：一期砍掉人工介入按钮与计费面板（与审计红线冲突项后置二期）。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' } }),
      ti: 800, to: 360,
    }),
    step(9800, 'executor', 'executing', 'running', { th: '按已审计计划推进无依赖子任务，逐步回读验证…', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'running' } }), ti: 1200, to: 200 }),
    step(10800, 'executor', 'executing', 'running', { out: 'S1 静态四区完成 ✓ ／ S2 SSE 路由完成 ✓', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'running' } }), ti: 700, to: 240 }),
    step(12000, 'executor', 'executing', 'running', { out: 'S3 JSONL 持久化 + 回放完成 ✓ ／ S4 mock 发生器完成 ✓', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'running' } }), ti: 700, to: 260 }),
    step(13000, 'executor', 'executing', 'blocked', {
      out: '回放窗口校验暂停：等待断线重连缺口比对结果。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'blocked', reason: '等待断线回放窗口校验' } }),
      risks: ['回放缺口未确认前不验收'], ti: 400, to: 120,
    }),
    step(14000, 'executor', 'executing', 'running', { out: '回放校验通过：Last-Event-ID 重连无缺口 ✓', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'running' } }), ti: 600, to: 200 }),
    step(14600, 'executor', 'executing', 'completed', { out: '执行完成：全部子任务落地，无未完成项。', tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'completed' } }), ti: 600, to: 280 }),
    step(15200, 'commander', 'summarizing', 'running', { th: '汇总各子代理结果，对照验收标准逐条核对…', ti: 900, to: 180 }),
    step(16200, 'commander', 'summarizing', 'completed', {
      out: '一期完成：UI（panel 风格）+ SSE 实时 + JSONL 回放全通（mock）。',
      tasks: snap({ t1: { status: 'completed' }, t2: { status: 'completed' }, t3: { status: 'completed' }, t4: { status: 'completed' }, t5: { status: 'completed' } }),
      oq: ['token 计费真源未接'], na: ['二期：真实引擎 POST /api/events 接入'], ti: 800, to: 420,
    }),
  ];
}

let mockTimers = [];
let mockState = { running: false, taskId: null, fired: 0, total: 0 };

/* ---------- 二期：真实引擎（spawn engine.mjs；同一时刻只允许 1 条线） ---------- */
const ENGINE = path.join(ROOT, 'engine.mjs');
/* 状态机（设计 §4.1）：idle / running / pauseRequested / paused / failed。
   旧字段 running 保留为派生值 = state ∈ {running, pauseRequested, paused}（同一条线被占用），
   互斥判定（拒 mock / 拒 submit）与旧前端轮询共用这一个真值；state 供新按钮与灯态用。 */
const OCCUPIED = new Set(['running', 'pauseRequested', 'paused']);
const engineState = { running: false, state: 'idle', taskId: null, pid: null, startedAt: 0, exitCode: null, lastError: null, pauseRequestedAt: null, resumeCount: 0 };
function setState(state) {
  engineState.state = state;
  engineState.running = OCCUPIED.has(state); // 派生值，勿手改
}
/* data/engine-state.json：server 独占写，原子写=临时文件+rename；写点 submit / pause / continue / engine exit */
function writeEngineState() {
  const f = path.join(DATA_DIR, 'engine-state.json');
  try {
    const tmp = f + '.tmp' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ taskId: engineState.taskId, pid: engineState.pid, state: engineState.state, resumeCount: engineState.resumeCount || 0, updatedAt: Date.now() }));
    fs.renameSync(tmp, f);
  } catch (e) { console.error('[engine-state] warn 写入失败: ' + (e.message || e)); }
}
function pauseFlagPath(taskId) { return path.join(DATA_DIR, `control-${taskId}.json`); }
function dropPauseFlag(taskId) { try { fs.unlinkSync(pauseFlagPath(taskId)); } catch { /* 不存在=正常 */ } }
function readCtx(taskId) {
  if (!taskId) return null;
  try { const o = JSON.parse(fs.readFileSync(path.join(DATA_DIR, `ctx-${taskId}.json`), 'utf8')); return o && typeof o === 'object' ? o : null; } catch { return null; }
}
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;          // 字段缺失/非正数一律按已死
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); } // EPERM=进程存在只是无权限
}
/* 启动恢复（设计 §4.5 四步）：pid 存活 → 还原 stored state；已死 → failed 禁续 / ctx.next 非空→paused 可续
   否则 idle；判定后回写防陈旧 pid 二次误判；无文件 → idle */
function restoreEngineStateOnStart() {
  const f = path.join(DATA_DIR, 'engine-state.json');
  if (!fs.existsSync(f)) { setState('idle'); return; }            // 无 engine-state.json → idle（不回写）
  let stored = null;
  try { stored = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { stored = null; }
  if (!stored || typeof stored !== 'object') { setState('idle'); writeEngineState(); return; }
  engineState.taskId = typeof stored.taskId === 'string' && stored.taskId ? stored.taskId : null;
  engineState.resumeCount = Number.isInteger(stored.resumeCount) && stored.resumeCount > 0 ? stored.resumeCount : 0;
  engineState.pid = Number.isInteger(stored.pid) && stored.pid > 0 ? stored.pid : null;
  engineState.startedAt = Number.isFinite(stored.updatedAt) ? stored.updatedAt : Date.now();
  if (pidAlive(stored.pid)) {
    // pid 存活 → engine 仍在向本控制台 POST 事件，SSE 自动接上，pause/continue 照常可用；
    // 还原 stored state（running / pauseRequested 都还原，不硬编码），与设计矛盾的其它 stored 态按「活着=占用」归 running
    if (stored.state === 'pauseRequested') { engineState.pauseRequestedAt = Number.isFinite(stored.updatedAt) ? stored.updatedAt : Date.now(); setState('pauseRequested'); }
    else setState('running'); // stored=running 原样还原；paused/failed/idle 与「pid 活着」矛盾（外部改写/陈旧 pid），按活着=占用归 running
    console.log(`[agent-console] 恢复：引擎 pid=${stored.pid} 存活，state=${engineState.state} task=${engineState.taskId}`);
  } else {
    if (stored.state === 'failed') {
      setState('failed');                                        // failed → 禁续，只能重新提交
      engineState.lastError = `exit ?（重启前已失败，日志 data/engine-${engineState.taskId || 'unknown'}.log）`;
    } else {
      const c = readCtx(engineState.taskId);
      // ctx 存在且 next 非空 → paused（可继续）；否则 idle。ctx 缺失禁自动从头跑（continue 会 409 ctx-missing）
      setState(c && typeof c.next === 'string' && c.next ? 'paused' : 'idle');
      console.log(`[agent-console] 恢复：引擎 pid=${stored.pid || '-'} 已死，state=${engineState.state} task=${engineState.taskId || '-'}`);
      // 旗标不在此删：paused 态留着作痕迹，continue 时 server 先删（设计 §4.2/§7）
    }
  }
  writeEngineState();                                            // 判定后回写
}
/* 收养引擎退出看门狗（设计 §4.5「pause/continue 照常可用」的补洞：启动恢复的 pid 没有 child exit 事件可挂，
   若其在本 server 存活期内退出，按同一套已死规则补判定，否则 state 永远卡在 running） */
function watchAdoptedPid() {
  if (engineChild || (engineState.state !== 'running' && engineState.state !== 'pauseRequested')) return;
  if (!engineState.pid || pidAlive(engineState.pid)) return;
  const c = readCtx(engineState.taskId);
  const st = c && typeof c.next === 'string' && c.next ? 'paused' : 'idle';
  console.log(`[agent-console] 收养引擎 pid=${engineState.pid} 已退出（exit code 不可得），按 ctx 判定 state=${st}`);
  setState(st);
  writeEngineState();
}
let engineChild = null; // 本 server 存活期内自己 spawn 的句柄；null = pid 由启动恢复收养而来
setInterval(watchAdoptedPid, 5000).unref();

function spawnEngine(args, taskId) {
  const logFd = fs.openSync(path.join(DATA_DIR, `engine-${taskId}.log`), 'a');
  const child = spawn(process.execPath, args, { stdio: ['ignore', logFd, logFd] });
  fs.closeSync(logFd);
  engineState.taskId = taskId; engineState.pid = child.pid;
  engineState.startedAt = Date.now(); engineState.exitCode = null; engineState.lastError = null;
  engineState.pauseRequestedAt = null;
  setState('running');
  engineChild = child;
  child.on('exit', code => {
    engineState.exitCode = code;
    // 分流（设计 §4.4）：4=paused（正常暂停非失败，旗标保留作痕迹）/ 0=idle / 其它=failed（暂停请求作废，删旗标）
    const st = code === 4 ? 'paused' : code === 0 ? 'idle' : 'failed';
    if (code !== 4) dropPauseFlag(taskId);
    if (code !== 0 && code !== 4) engineState.lastError = `exit ${code}（日志 data/engine-${taskId}.log）`;
    else engineState.lastError = null;
    setState(st);
    engineChild = null;
    writeEngineState();   // 写点：engine exit
  });
  child.on('error', e => {
    engineState.lastError = String(e.message || e);
    engineChild = null;
    setState('failed');
    writeEngineState();
  });
  return child;
}
function startEngine(taskText, model) {
  if (engineState.running) return { error: 'engine-running', taskId: engineState.taskId }; // 派生 running 含 paused/pauseRequested
  const taskId = 'task_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  dropPauseFlag(taskId);   // 旗标残留（新 taskId 命名天然隔离，防御性先删）
  const args = [ENGINE, '--task', taskText, '--task-id', taskId, '--url', `http://127.0.0.1:${PORT}`];
  if (model) args.push('--model', model);
  engineState.resumeCount = 0;
  const child = spawnEngine(args, taskId);
  writeEngineState();      // 写点：submit
  return { ok: true, taskId, pid: child.pid };
}
function runMock(taskText) {
  for (const t of mockTimers) clearTimeout(t);
  const steps = buildScenario(taskText);
  mockState = { running: true, taskId: steps[0].ev.task_id, fired: 0, total: steps.length };
  for (const s of steps) {
    mockTimers.push(setTimeout(() => {
      appendEvent(s.ev);
      mockState.fired++;
      if (mockState.fired >= mockState.total) mockState.running = false;
    }, s.at));
  }
  return { taskId: mockState.taskId, steps: steps.length };
}

/* ---------- HTTP ---------- */
function sendJson(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(b);
}
function readBody(req, cap = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > cap) { reject(new Error('body-too-large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    try {
      const html = fs.readFileSync(INDEX_FILE); // 每请求现读：改页刷新即生效
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
    } catch (e) { sendJson(res, 500, { error: 'index-unreadable', detail: String(e.message) }); }
    return;
  }
  if (p === '/favicon.ico') { res.writeHead(204); res.end(); return; }

  if (req.method === 'GET' && p === '/api/health') {
    sendJson(res, 200, { up: true, seq, clients: clients.size, mock: mockState, engine: engineState, events: EVENT_FILE && fs.existsSync(EVENT_FILE) ? eventsSince(null).length : 0 });
    return;
  }
  if (req.method === 'GET' && p === '/api/events') {
    const sinceRaw = url.searchParams.get('since');
    const since = sinceRaw != null && sinceRaw !== '' ? +sinceRaw : null;
    if (sinceRaw != null && Number.isNaN(since)) { sendJson(res, 400, { error: 'bad-since' }); return; }
    const events = eventsSince(since);
    if (url.searchParams.get('format') === 'raw') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': 'attachment; filename="agent-events.jsonl"' });
      res.end(events.map(e => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''));
      return;
    }
    sendJson(res, 200, { seq, events });
    return;
  }
  if (req.method === 'GET' && p === '/api/events/stream') {
    if (clients.size >= MAX_CLIENTS) { sendJson(res, 429, { error: 'too-many-clients', max: MAX_CLIENTS }); return; }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    // 断线回放：优先 Last-Event-ID（EventSource 自动重带），首连回落 ?since=
    const lastId = req.headers['last-event-id'];
    const qSince = url.searchParams.get('since');
    let since = null;
    if (lastId !== undefined && lastId !== '') since = +lastId;
    else if (qSince !== null && qSince !== '') since = +qSince;
    if (since !== null && !Number.isNaN(since)) {
      for (const e of eventsSince(since)) res.write(`id: ${e.seq}\nevent: log\ndata: ${JSON.stringify(e)}\n\n`);
    }
    const client = { res };
    clients.add(client);
    req.on('close', () => clients.delete(client));
    return;
  }
  if (req.method === 'POST' && p === '/api/events') {
    let body;
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch (e) { sendJson(res, 400, { error: 'bad-json', detail: String(e.message) }); return; }
    const list = Array.isArray(body) ? body : Array.isArray(body.events) ? body.events : [body];
    const bad = list.find(e => !e || typeof e.agent !== 'string' || typeof e.phase !== 'string' || typeof e.status !== 'string');
    if (bad) { sendJson(res, 400, { error: 'bad-event', need: 'agent/phase/status 均为字符串' }); return; }
    const saved = list.map(e => appendEvent(e));
    sendJson(res, 200, { ok: true, seq, saved: saved.length });
    return;
  }
  if (req.method === 'POST' && p === '/api/mock/run') {
    let body = {};
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { /* 空体=默认任务 */ }
    if (engineState.running) { sendJson(res, 409, { error: 'engine-running', taskId: engineState.taskId }); return; }
    const r = runMock(typeof body.task === 'string' ? body.task.slice(0, 500) : '');
    sendJson(res, 200, { ok: true, ...r });
    return;
  }
  if (req.method === 'POST' && p === '/api/task/submit') {
    let body = {};
    try { body = JSON.parse((await readBody(req)) || '{}'); } catch { /* 空体 */ }
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    if (!task) { sendJson(res, 400, { error: 'missing-task' }); return; }
    if (mockState.running) { sendJson(res, 409, { error: 'mock-running', taskId: mockState.taskId }); return; }
    const r = startEngine(task.slice(0, 2000), typeof body.model === 'string' ? body.model.slice(0, 100) : '');
    sendJson(res, r.ok ? 200 : 409, r);
    return;
  }
  /* 暂停请求（R1：只在阶段边界生效，不杀正在跑的 LLM 调用）→ 写旗标 → state=pauseRequested */
  if (req.method === 'POST' && p === '/api/task/pause') {
    if (engineState.state !== 'running' || !engineState.taskId) { // 幂等拒绝：pauseRequested/paused/idle/failed/mock 一律 409
      sendJson(res, 409, { error: 'engine-not-running', taskId: engineState.taskId, state: engineState.state });
      return;
    }
    const taskId = engineState.taskId;
    try {
      const f = pauseFlagPath(taskId), tmp = f + '.tmp' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify({ pause: true, at: Date.now() }));
      fs.renameSync(tmp, f);
    } catch (e) { sendJson(res, 500, { error: 'control-write-failed', detail: String(e.message || e) }); return; }
    setState('pauseRequested');
    engineState.pauseRequestedAt = Date.now();
    writeEngineState();   // 写点：pause
    sendJson(res, 200, { ok: true, taskId, state: 'pauseRequested' });
    return;
  }
  /* 继续（§4.5：放行条件 = paused 含重启恢复判定）→ 删旗标 → spawn --resume → running */
  if (req.method === 'POST' && p === '/api/task/continue') {
    if (engineState.state === 'running' || engineState.state === 'pauseRequested') {
      sendJson(res, 409, { error: 'engine-running', taskId: engineState.taskId, state: engineState.state }); // 已在跑
      return;
    }
    const taskId = engineState.taskId;
    if (engineState.state !== 'paused' || !taskId) { sendJson(res, 409, { error: 'not-paused', taskId, state: engineState.state }); return; }
    const c = readCtx(taskId);
    if (!c || typeof c.next !== 'string' || !c.next || !c.completed) { // 缺失/损坏/无待跑阶段 → 禁自动从头跑
      sendJson(res, 409, { error: 'ctx-missing', taskId, state: engineState.state });
      return;
    }
    dropPauseFlag(taskId);   // 先删旗标再 spawn
    const args = [ENGINE, '--resume', taskId, '--url', `http://127.0.0.1:${PORT}`];
    engineState.resumeCount = (engineState.resumeCount || 0) + 1;
    spawnEngine(args, taskId);
    writeEngineState();      // 写点：continue
    sendJson(res, 200, { ok: true, taskId, state: 'running' });
    return;
  }
  /* 全过程抽屉读端点：步骤级原始流（data/steps-<task>-<phase>.jsonl） */
  if (req.method === 'GET' && p === '/api/steps') {
    const task = url.searchParams.get('task') || '';
    const phase = url.searchParams.get('phase') || '';
    const safeName = s => /^[A-Za-z0-9_-]+$/.test(s);
    if (!safeName(task) || !safeName(phase)) { sendJson(res, 404, { error: 'no-steps-file', task, phase }); return; }
    const f = path.join(DATA_DIR, `steps-${task}-${phase}.jsonl`);
    if (!fs.existsSync(f)) { sendJson(res, 404, { error: 'no-steps-file', task, phase }); return; }
    let raw = '';
    try { raw = fs.readFileSync(f, 'utf8'); } catch { sendJson(res, 404, { error: 'no-steps-file', task, phase }); return; }
    const lines = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { lines.push(JSON.parse(line)); } catch { /* 跳过坏行 */ }
    }
    const out = { task, phase, lines };
    const last = lines[lines.length - 1];
    if (last && last.attempt != null) out.attempt = last.attempt;
    sendJson(res, 200, out);
    return;
  }
  sendJson(res, 404, { error: 'not-found', path: p });
});

restoreEngineStateOnStart(); // 启动恢复（设计 §4.5）：pid 判活 → 还原 state / ctx 判定 → 回写 engine-state.json
server.listen(PORT, BIND, () => {
  console.log(`[agent-console] http://${BIND}:${PORT}/  data=${EVENT_FILE}`);
});
server.on('error', e => {
  console.error('[agent-console] listen error:', e.message);
  process.exit(1);
});
