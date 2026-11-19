#!/usr/bin/env node
/**
 * agent-console · 二期真实五阶段引擎（真实事件源）
 * 用法：node engine.mjs --task "任务描述" [--task-id id] [--url http://127.0.0.1:19240]
 *                        [--model mimo/mimo-v2.6-flash] [--agent ac-phase]
 *                        [--phases task_analysis,planning,...] [--phase-timeout 180000]
 *          node engine.mjs --resume <taskId>   （读 data/ctx-<taskId>.json 回灌已完成阶段、
 *                                                从 ctx.next 起跑；--phases 由 resume 内部推导）
 * 流水线：指挥/任务分析 → 策划/计划 → （审计 ∥ 提问 并行）→ 指挥/修订 → 执行 → 指挥/总结
 * 每阶段 = 一次 `opencode run --format json --thinking --agent ac-phase`（纯文本、工具硬禁），
 * 事件实时 POST 到控制台 /api/events（source:engine）；token_usage 取自 step_finish 真值。
 * 暂停/续跑（旗标文件 IPC）：server 写 data/control-<taskId>.json → 每个 group 开跑前读旗标，
 *          命中即发 paused 事件 + 写 ctx + exit 4（阶段边界停，不杀正在跑的 LLM 调用）；
 *          每阶段完成即写 data/ctx-<taskId>.json（崩溃/断电也能续），每阶段原始 part 流
 *          原样 append 到 data/steps-<taskId>-<phase>.jsonl（写失败只 warn 不中断）。
 * 失败策略：opencode exit≠0 / type:error / 阶段超时 / JSON 解析失败（重试 1 次）→ 发 failed 事件
 *          （含失败原因·影响范围·补救方案）→ 整线停 → exit 1；控制台不可达 → exit 3。
 * 退出码：0 全成 / 1 阶段失败 / 2 用法错 / 3 opencode 或控制台不可用 / 4 暂停于阶段边界（正常停，非失败）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
/* 数据目录与 server 同源：AC_DATA env 优先，缺省 ROOT/data（ctx/steps/control 都落这里） */
const DATA_DIR = process.env.AC_DATA || path.join(ROOT, 'data');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { console.error('[engine] warn 数据目录创建失败 ' + DATA_DIR + ': ' + (e.message || e)); }

/* ---------- 参数 ---------- */
const argv = process.argv.slice(2);
function opt(name, def) { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def; }
const RESUME = opt('resume', '').trim();
let TASK = opt('task', '').trim();
const TASK_ID = RESUME ? RESUME : opt('task-id', 'task_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
const BASE = (opt('url', process.env.AC_URL || 'http://127.0.0.1:19240')).replace(/\/$/, '');
let MODEL = opt('model', process.env.AC_MODEL || 'mimo/mimo-v2.6-flash');
const AGENT = opt('agent', process.env.AC_AGENT || 'ac-phase');
const PHASE_TIMEOUT = +(opt('phase-timeout', process.env.AC_PHASE_TIMEOUT || 180000));
const PHASE_FILTER = opt('phases', '') ? opt('phases', '').split(',').map(s => s.trim()).filter(Boolean) : null;

/* --resume：读已落盘 ctx 回灌已完成阶段（ctx 缺失/损坏 → exit 2，禁自动从头跑，交 server 转 409 ctx-missing） */
let resumeCompleted = null, resumeNext = null;
if (RESUME) {
  const cf = path.join(DATA_DIR, `ctx-${TASK_ID}.json`);
  let c = null;
  try { c = JSON.parse(fs.readFileSync(cf, 'utf8')); }
  catch (e) { console.error(`[engine] --resume 读取 ctx 失败 ${cf}: ${e.message || e}`); process.exit(2); }
  if (!c || typeof c !== 'object' || !c.completed || typeof c.completed !== 'object' || (c.next !== null && typeof c.next !== 'string')) {
    console.error('[engine] --resume ctx 损坏（缺 completed/next）: ' + cf); process.exit(2);
  }
  resumeCompleted = c.completed; resumeNext = c.next;
  TASK = String(c.task || '').trim();
  if (!TASK) { console.error('[engine] --resume ctx 缺 task 字段: ' + cf); process.exit(2); }
  if (c.model) MODEL = String(c.model);
}
if (!TASK) { console.error('用法: node engine.mjs --task "任务描述" [--resume taskId] [--url base] [--phases a,b]'); process.exit(2); }

/* ---------- 流水线任务（看板真源：引擎自己知道进度，禁编造） ---------- */
const TASKS = [
  { id: 't1', name: '拆解任务', assignee: 'commander', deps: [], status: 'pending' },
  { id: 't2', name: '生成计划', assignee: 'planner', deps: ['t1'], status: 'pending' },
  { id: 't3', name: '风险审计', assignee: 'auditor', deps: ['t2'], status: 'pending' },
  { id: 't4', name: '关键提问', assignee: 'questioner', deps: ['t2'], status: 'pending' },
  { id: 't5', name: '修订计划', assignee: 'commander', deps: ['t3', 't4'], status: 'pending' },
  { id: 't6', name: '执行落地', assignee: 'executor', deps: ['t5'], status: 'pending' },
  { id: 't7', name: '终态总结', assignee: 'commander', deps: ['t6'], status: 'pending' },
];
const snapTasks = () => TASKS.map(t => ({ ...t }));
function setTask(id, status, reason) { const t = TASKS.find(x => x.id === id); if (t) { t.status = status; if (reason) t.reason = reason; else delete t.reason; } }

const AGENT_CN = { commander: '指挥子代理', planner: '策划子代理', auditor: '审计子代理', questioner: '提问子代理', executor: '执行子代理' };
const PHASE_CN = { task_analysis: '任务分析', planning: '计划生成', audit: '审计', questioning: '提问', revising: '修订', executing: '执行', summarizing: '总结' };

/* 阶段定义（group:g1 = 并行对） */
const ALL_PHASES = [
  { key: 'task_analysis', agent: 'commander', task: 't1' },
  { key: 'planning', agent: 'planner', task: 't2' },
  { key: 'audit', agent: 'auditor', task: 't3', group: 'g1' },
  { key: 'questioning', agent: 'questioner', task: 't4', group: 'g1' },
  { key: 'revising', agent: 'commander', task: 't5' },
  { key: 'executing', agent: 'executor', task: 't6' },
  { key: 'summarizing', agent: 'commander', task: 't7' },
];
let PHASES = PHASE_FILTER
  ? ALL_PHASES.filter(p => { if (!PHASE_FILTER.includes(p.key)) return false; return true; })
  : ALL_PHASES;
if (PHASE_FILTER) {
  const bad = PHASE_FILTER.filter(k => !ALL_PHASES.some(p => p.key === k));
  if (bad.length) { console.error('未知阶段: ' + bad.join(',') + '（可选 ' + ALL_PHASES.map(p => p.key).join(',') + '）'); process.exit(2); }
  // 过滤后丢弃依赖未选中的孤立阶段前置不强制（上下文缺失由提示词兜底）
}
/* --resume 阶段推导（--phases 由 resume 内部推导，不再手填）：
   从 ctx.next 起跑 + 已有产出的阶段不再执行（只回灌供 prompt 引用）；next 已空 = 全阶段完成 → 直接 exit 0 */
if (RESUME) {
  if (!resumeNext) { console.log('[engine] ctx.next 为空 = 全阶段已完成，直接退出 task=' + TASK_ID); process.exit(0); }
  const si = ALL_PHASES.findIndex(p => p.key === resumeNext);
  if (si < 0) { console.error('[engine] --resume ctx.next 是未知阶段: ' + resumeNext); process.exit(2); }
  PHASES = ALL_PHASES.slice(si).filter(p => !(resumeCompleted[p.key] && resumeCompleted[p.key].output));
  if (!PHASES.length) { console.log('[engine] --resume 无待跑阶段（ctx 里全部已完成），直接退出 task=' + TASK_ID); process.exit(0); }
  console.log('[engine] resume task=' + TASK_ID + ' 从 ' + resumeNext + ' 起跑: ' + PHASES.map(p => p.key).join(','));
}

/* ---------- opencode 二进制定位（M1 的 ~/.opencode/bin 不在 PATH） ---------- */
function resolveOpenCode() {
  const cands = [process.env.AC_OPENCODE, path.join(os.homedir(), '.opencode/bin/opencode'), '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].filter(Boolean);
  for (const c of cands) { try { fs.accessSync(c, fs.constants.X_OK); return c; } catch { /* next */ } }
  for (const dir of String(process.env.PATH || '').split(':')) {
    if (!dir) continue; const p = path.join(dir, 'opencode');
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ }
  }
  return null;
}
const OC = resolveOpenCode();
if (!OC) { console.error('[engine] 找不到 opencode 二进制（试过 AC_OPENCODE / ~/.opencode/bin / homebrew / PATH）'); process.exit(3); }

/* ---------- 事件上报（失败重试 3 次，仍败=致命 exit 3） ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
let emitFatal = null;
async function emit(ev) {
  if (emitFatal) throw emitFatal;
  const body = JSON.stringify({ task_id: TASK_ID, source: 'engine', ...ev });
  let lastErr = '';
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${BASE}/api/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      if (r.ok) return;
      lastErr = `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (r.status >= 400 && r.status < 500 && r.status !== 429) break; // 契约错，重试无意义
    } catch (e) { lastErr = String(e.message || e); }
    await sleep(400 * (i + 1));
  }
  emitFatal = new Error('控制台事件上报失败（' + lastErr + '）→ 引擎中止');
  throw emitFatal;
}

/* ---------- 提示词 ---------- */
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…[截断]' : s; };
function buildPrompt(def, ctx) {
  const lines = [`你是多智能体协作系统的【${AGENT_CN[def.agent]}】，当前阶段=${PHASE_CN[def.key]}（${def.key}）。`];
  lines.push(`用户任务：${clip(TASK, 1500)}`);
  const prior = ALL_PHASES.filter(p => p.key !== def.key && ctx[p.key]);
  if (prior.length) {
    lines.push('已完成阶段的产出（供参考，禁复读）：');
    for (const p of prior) lines.push(`【${AGENT_CN[p.agent]}·${PHASE_CN[p.key]}】${clip(ctx[p.key].output, 1200)}`);
  }
  const duty = {
    task_analysis: '确认任务目标、约束与验收标准，把任务拆解为可执行子步骤，给出拆解结论与下一步。',
    planning: '产出详细执行计划：目标、步骤（含依赖）、所需资源、预期输出、验收标准；每步写明负责人/输入/输出/完成条件。信息不足处列缺失信息，禁盲目假设。',
    audit: '对计划做风险审计：完整性/可行性/风险点/边界条件/依赖冲突/资源约束；output 必须含风险等级（低/中/高）与「必须修改/建议优化/可接受」三分类；不可行须明确拒绝通过并说明原因。',
    questioning: '提出 2-4 个刁钻但具体的关键问题（边界情况/异常输入/资源不足/依赖失败/验收歧义），每题给默认假设与风险；未获回答的一律标「待确认」。',
    revising: '汇总审计与提问结果修订计划：采纳必须修改项；未澄清问题按默认假设继续并显式标注「待确认」；无须修订则明确说明。',
    executing: '按已审计修订的计划执行，直接产出交付物正文（分析/方案/文案等成品），并列出未完成项与补救方案。',
    summarizing: '按固定结构输出终态总结：①任务目标是否完成 ②执行结果 ③未解决问题 ④风险与假设 ⑤后续建议 ⑥可改进点。',
  }[def.key];
  lines.push(`职责：${duty}`);
  const contract = {
    task_analysis: '{"output":"拆解结论","next_actions":["…"]}',
    planning: '{"output":"计划正文","risks":["…"],"next_actions":["…"]}',
    audit: '{"output":"审计结论（含风险等级与三分类）","risks":["…"],"open_questions":["…"]}',
    questioning: '{"output":"问题清单（每题含待确认标注+默认假设+风险）","open_questions":["…"],"next_actions":["…"]}',
    revising: '{"output":"修订结论","risks":["…"],"open_questions":["…"],"next_actions":["…"]}',
    executing: '{"output":"交付物正文","risks":["…"],"next_actions":["…"]}',
    summarizing: '{"output":"终态总结六段","risks":["…"],"open_questions":["…"],"next_actions":["…"]}',
  }[def.key];
  lines.push(`只输出一行 JSON（无围栏无解释）：${contract}`);
  return lines.join('\n');
}

/* ---------- 步骤级原始流落盘（审计性数据：写失败只 warn，绝不中断任务） ---------- */
function appendSteps(phase, attempt, obj) {
  try {
    fs.appendFileSync(path.join(DATA_DIR, `steps-${TASK_ID}-${phase}.jsonl`),
      JSON.stringify({ ts: new Date().toISOString(), attempt, ...obj }) + '\n');
  } catch (e) { console.error('[steps] warn 写入失败（不影响任务）: ' + (e.message || e)); }
}

/* ---------- 单阶段执行 ---------- */
function runOpencode(prompt, phaseKey, attempt) {
  return new Promise(resolve => {
    const child = spawn(OC, ['run', '--format', 'json', '--thinking', '--auto', '--model', MODEL, '--agent', AGENT, prompt], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', thinking = '', text = '', errType = '', stderr = '';
    let killed = false, tokens = null;
    const timer = setTimeout(() => { killed = true; try { child.kill('SIGKILL'); } catch { /* already dead */ } }, PHASE_TIMEOUT);
    child.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let j; try { j = JSON.parse(line); } catch { continue; } // 非 JSON 行跳过（日志噪声）
        appendSteps(phaseKey, attempt, j); // 原始 part 流原样落盘（含 ts/attempt，聚合逻辑不受影响）
        if (j.type === 'reasoning') thinking += (j.part && j.part.text ? j.part.text : '') + '\n';
        else if (j.type === 'text') text += (j.part && j.part.text ? j.part.text : '');
        else if (j.type === 'step_finish' && j.part && j.part.tokens) {
          const t = j.part.tokens;
          tokens = tokens || { input: 0, output: 0, reasoning: 0, cache_read: 0, cache_write: 0 };
          tokens.input += t.input || 0; tokens.output += t.output || 0; tokens.reasoning += t.reasoning || 0;
          tokens.cache_read += (t.cache && t.cache.read) || 0; tokens.cache_write += (t.cache && t.cache.write) || 0;
        }
        else if (j.type === 'error') errType = (j.error && j.error.message) || JSON.stringify(j.error);
      }
    });
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-1500); });
    child.on('error', e => { clearTimeout(timer); resolve({ fail: 'spawn opencode 失败: ' + e.message }); });
    child.on('close', code => {
      clearTimeout(timer);
      if (killed) return resolve({ fail: `阶段超时 ${PHASE_TIMEOUT}ms，已强杀` });
      if (errType) return resolve({ fail: 'opencode 错误: ' + errType });
      if (code !== 0) return resolve({ fail: `opencode exit ${code}: ${clip(stderr || text, 300)}` });
      if (!text.trim()) return resolve({ fail: 'opencode 无文本输出' });
      resolve({ thinking, text, tokens });
    });
  });
}

function parseOut(raw) {
  let s = String(raw).trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let obj = null;
  try { obj = JSON.parse(s); } catch {
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) { try { obj = JSON.parse(s.slice(a, b + 1)); } catch { obj = null; } }
  }
  if (!obj || typeof obj.output !== 'string' || !obj.output.trim()) return null;
  for (const k of ['risks', 'open_questions', 'next_actions']) {
    if (obj[k] == null) obj[k] = [];
    else if (!Array.isArray(obj[k])) obj[k] = [String(obj[k])];
    else obj[k] = obj[k].map(x => String(x));
  }
  return obj;
}

class PhaseFail extends Error {}

/* ---------- ctx 落盘（每阶段完成即写，不等暂停 → 崩溃/断电也能续；原子写=临时文件+rename） ---------- */
function nextPendingKey(ctx) {
  for (const p of PHASES) if (!(ctx[p.key] && ctx[p.key].output)) return p.key;
  return null;
}
function writeCtx(ctx, next) {
  const completed = {};
  for (const k of Object.keys(ctx)) {
    const v = ctx[k] || {};
    completed[k] = { output: v.output || '', tokens: v.tokens || null, tasks: Array.isArray(v.tasks) ? v.tasks : snapTasks(), attempt: v.attempt || 1 };
  }
  const f = path.join(DATA_DIR, `ctx-${TASK_ID}.json`);
  try {
    const tmp = f + '.tmp' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ task_id: TASK_ID, model: MODEL, task: TASK, completed, next: next || null, updatedAt: Date.now() }));
    fs.renameSync(tmp, f);
  } catch (e) { console.error('[ctx] warn 落盘失败（任务继续，但将无法续跑）: ' + (e.message || e)); }
}

/* ---------- 暂停旗标（server 写 data/control-<taskId>.json；每个 group 开跑前读） ---------- */
function pauseFlagHit() {
  const f = path.join(DATA_DIR, `control-${TASK_ID}.json`);
  try {
    if (!fs.existsSync(f)) return false;
    let o = null; try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { o = null; }
    // 文件存在但内容坏 → 保守按命中（暂停零成本且可继续，防漏停）
    return !o || o.pause !== false;
  } catch { return true; }
}

/* ---------- 信号（SIGINT/SIGTERM）：尽力发 failed 事件（外部终止三段）再退 1，发不出也要退不悬挂 ---------- */
let CUR_PHASE = '';
let dying = false;
function bye(sig) {
  if (dying) return; dying = true;
  const phase = CUR_PHASE || 'summarizing';
  const timer = setTimeout(() => process.exit(1), 5000);
  emit({ agent: 'commander', agent_name: AGENT_CN.commander, phase, status: 'failed',
    thinking: '',
    output: `【失败原因】引擎被外部信号终止（${sig}），当前阶段「${PHASE_CN[phase] || phase}」未完成。\n【影响范围】本次任务中止；已完成阶段产出已落盘 data/ctx-${TASK_ID}.json，已发事件保留可回放。\n【补救方案】查看引擎日志定位原因；由控制台重新提交任务（已完成阶段不自动复跑）。`,
    tasks: snapTasks(), dependencies: [], risks: [`外部终止 ${sig}`], open_questions: [], next_actions: ['查看日志后重新提交'],
    token_usage: { input: 0, output: 0 } })
    .catch(e => console.error(String(e.message || e)))
    .finally(() => { clearTimeout(timer); process.exit(1); });
}
process.on('SIGINT', () => bye('SIGINT'));
process.on('SIGTERM', () => bye('SIGTERM'));

async function runPhase(def, ctx) {
  const cn = `${AGENT_CN[def.agent]}/${PHASE_CN[def.key]}`;
  console.log(`[phase] ${def.key} start`);
  CUR_PHASE = def.key;
  setTask(def.task, 'running');
  let attempt = 1; // 格式重试次数（从 1 起），随 steps 落盘供审计
  let lastThink = 0;
  await emit({ agent: def.agent, agent_name: AGENT_CN[def.agent], phase: def.key, status: 'running',
    thinking: `阶段开始：${cn}`, output: '', tasks: snapTasks(), dependencies: [], risks: [], open_questions: [], next_actions: [],
    token_usage: { input: 0, output: 0 } });

  const prompt = buildPrompt(def, ctx);
  let r = await runOpencode(prompt, def.key, attempt);
  let parsed = null;
  if (!r.fail) {
    parsed = parseOut(r.text);
    if (!parsed) { // JSON 解析失败 → 带强约束重试 1 次（仅格式重试，非平台重跑）
      console.log('[phase] 输出非 JSON，格式重试 1 次');
      await emit({ agent: def.agent, agent_name: AGENT_CN[def.agent], phase: def.key, status: 'running',
        thinking: '输出无法解析为 JSON，带强约束重试 1 次…', output: '', tasks: snapTasks(), dependencies: [], risks: [], open_questions: [], next_actions: [],
        token_usage: { input: 0, output: 0 } });
      attempt = 2;
      r = await runOpencode(prompt + '\n（重试：上次输出无法解析。只输出一行合法 JSON，首字符 { 末字符 }，禁止代码围栏与任何其它文字。）', def.key, attempt);
      if (!r.fail) parsed = parseOut(r.text);
      if (!r.fail && !parsed) r = { fail: '重试后仍无法解析为 JSON：' + clip(r.text, 300) };
    }
  }

  if (r.fail) {
    const reason = r.fail;
    setTask(def.task, 'blocked', reason);
    const failed = { agent: def.agent, agent_name: AGENT_CN[def.agent], phase: def.key, status: 'failed',
      thinking: '', output: `【失败原因】${reason}\n【影响范围】${cn} 阶段未完成，流水线在此中止，后续阶段未执行（已完成阶段产出保留可回放）。\n【补救方案】查看引擎日志定位原因；修复后重新提交任务（JSON 格式类失败已自动重试 1 次仍败）。`,
      tasks: snapTasks(), dependencies: [], risks: [reason], open_questions: [], next_actions: ['修复后重新提交'],
      token_usage: { input: 0, output: 0 } };
    await emit(failed).catch(e => { console.error(String(e.message || e)); });
    throw new PhaseFail(`${def.key}: ${reason}`);
  }

  setTask(def.task, 'completed');
  const tk = r.tokens || { input: 0, output: 0, reasoning: 0, cache_read: 0, cache_write: 0 };
  // ctx[phase] 带 tokens/tasks/attempt：prompt 只读 .output，落盘时收编进 completed
  ctx[def.key] = { ...parsed, tokens: tk, tasks: snapTasks(), attempt };
  console.log(`[phase] ${def.key} done  tokens in=${tk.input}+cache(${tk.cache_read}/${tk.cache_write}) out=${tk.output}+reason=${tk.reasoning}`);
  writeCtx(ctx, nextPendingKey(ctx)); // 每阶段完成即写（含并行组各成员）
  await emit({ agent: def.agent, agent_name: AGENT_CN[def.agent], phase: def.key, status: 'completed',
    thinking: clip(r.thinking, 6000), output: clip(parsed.output, 8000), tasks: snapTasks(), dependencies: [],
    risks: parsed.risks, open_questions: parsed.open_questions, next_actions: parsed.next_actions,
    // 口径：input 含 cache read/write（输入侧全量消耗），output 含 reasoning；原始明细在 tokens_detail 供审计
    token_usage: { input: tk.input + tk.cache_read + tk.cache_write, output: tk.output + tk.reasoning },
    tokens_detail: tk });
  void lastThink;
}

/* ---------- 主流程 ---------- */
async function main() {
  const ctx = {};
  // --resume：已完成阶段只回灌进 ctx 供 prompt 引用，不再执行（执行集合已在上面按 ctx.next 推导）
  if (resumeCompleted) {
    for (const k of Object.keys(resumeCompleted)) {
      const v = resumeCompleted[k];
      if (v && typeof v === 'object' && v.output) ctx[k] = v;
    }
  }
  const groups = [];
  for (const p of PHASES) {
    if (p.group) {
      const g = groups[groups.length - 1];
      if (g && g.group === p.group) g.items.push(p); else groups.push({ group: p.group, items: [p] });
    } else groups.push({ items: [p] });
  }
  for (const g of groups) {
    // 边界检查点：每个 group（阶段或并行组）开跑前读暂停旗标；并行组以整组完成为边界，组内不中断
    const boundary = g.items[0].key;
    if (pauseFlagHit()) {
      await emit({ agent: 'commander', agent_name: AGENT_CN.commander, phase: boundary, status: 'paused',
        thinking: '',
        output: `【暂停】已暂停于阶段边界（下一阶段：${PHASE_CN[boundary] || boundary}），正在跑的 LLM 调用已跑完，未中断。\n【ctx】ctx 已落盘（data/ctx-${TASK_ID}.json），已完成阶段产出保留。\n【继续】可继续：控制台点「⏵ 继续」将从下一阶段无缝续跑。`,
        tasks: snapTasks(), dependencies: [], risks: [], open_questions: [], next_actions: ['继续后从下一阶段续跑'],
        token_usage: { input: 0, output: 0 } });
      writeCtx(ctx, boundary);
      console.log('[engine] 暂停于阶段边界 next=' + boundary + ' task=' + TASK_ID);
      process.exit(4);
    }
    if (g.items.length === 1) {
      await runPhase(g.items[0], ctx);
    } else {
      console.log(`[phase] 并行组: ${g.items.map(x => x.key).join(' ∥ ')}`);
      const rs = await Promise.allSettled(g.items.map(p => runPhase(p, ctx)));
      const bad = rs.find(x => x.status === 'rejected');
      if (bad) throw bad.reason; // 任一并行阶段失败 → 整线停（审计不通过禁入执行）
    }
  }
  console.log('[engine] 全阶段完成 task=' + TASK_ID);
}

main().then(() => process.exit(0)).catch(e => {
  if (e instanceof PhaseFail) { console.error('[engine] 阶段失败: ' + e.message); process.exit(1); }
  if (emitFatal) { console.error('[engine] ' + emitFatal.message); process.exit(3); }
  // 未知异常：尽力补发 failed 事件（含原因/影响/补救），再退 1
  emit({ agent: 'commander', agent_name: AGENT_CN.commander, phase: 'summarizing', status: 'failed',
    thinking: '', output: `【失败原因】引擎内部异常：${clip(e.stack || e, 500)}\n【影响范围】本次任务中止，已发事件保留。\n【补救方案】查看引擎日志；修复后重新提交。`,
    tasks: snapTasks(), dependencies: [], risks: [String(e.message || e)], open_questions: [], next_actions: ['查看日志后重新提交'],
    token_usage: { input: 0, output: 0 } })
    .catch(() => {}).finally(() => process.exit(1));
});
