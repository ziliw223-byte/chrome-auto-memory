#!/usr/bin/env node
// runner/s7-autoclean.mjs —— 建议素材自动清理（SCQL）通用跑手（2026-11-08 作者令，基线=jz1 网页版口径）
//
// 功能：按账户（名称或 aadvid，可批量）清理巨量端口项目里的「素材诊断」素材（广告审核建议行）＋
//       「重复投放」素材（2026-11-08 作者令「以后所有项目中出现重复投放的素材也要清理掉」）。
// 用法：node runner/s7-autoclean.mjs <task.json>
//   task.json = { port, dry, delUnplayed, delStuck, targets: ["名称"|"aadvid"|"名称=aadvid", ...] }
//   env：S7_DRY=0 强制真删｜S7_PORT 覆盖端口｜S7_ACC_API=1 启用广告主列表接口解析（需实测契约）
// stdout = NDJSON 事件流（面板 runner/panel/scql.html 消费，日志一律 stderr）：
//   {"ev":"stage","stage":"resolve|scan|clean|verify|summary","status":"start|done|fail"}
//   {"ev":"acc","phase":"resolve","input","aadvid","name","via","ok"}
//   {"ev":"proj","aadvid","pid","name","status","diag":N,"action","deleted","kept","code","note"}
//   {"ev":"verify","aadvid","pid","remain"}
//   {"ev":"acc-done",...} {"ev":"done","ok","totals"}
//
// 全链 API（契约 2026-11-08 抓包+回放实证，D机 9288）：
//   ① 项目全量 POST /ad/api/agw/promotion/std/projects/list（分页 limit=100，行含 promotion_id/oc_project_status_first_name）
//   ② projectInfo POST /superior/api/v2/std/project/detail
//   ③ 素材清单 POST /ad/api/std/promotion/materials/list（模板体=runner/assets/s7-listbody.json；
//      type 全扫 [3,2,1,4,15]＝视频/图片/…/图文；删除 id=cdp_material_id）
//   ④ 删除 POST /ad/api/agw/promotion/material/delete_all {ids,promotion_id,delete_materials_scene:11}
//   ⑤ 项目级删除 POST /ad/api/promotion/projects/delete {ProjectIds,ForceAsync:false}（2026-11-08 实证 192→191）
// 清理判据（两类，2026-11-08 探针 s7-dup-probe 实证）：
//   ① 素材诊断 material_reject_reason_type==1（kind='diag'）
//   ② 重复投放 material_label_text 含「高度重复」（完整文案「系统检测到该素材与在投素材高度重复且缺少内容增量，
//      暂不支持投放。…」；kind='dup'）——注意其 material_reject_reason_type==0，旧判据抓不到，
//      作者令起所有项目的重复投放素材一并清（2026-11-08，账号 1880712695169220 实测 11 条）
// 清理策略（2026-11-08 实证边界）：
//   批量删全量诊断 → 撞删空保护 1064720043（已开启自选素材，至少添加一个基础素材）则回退逐条删
//   → 仍撞边界（每项目至少剩 2 条基础素材）则：未投放项目整删（delUnplayed）／投放中项目整删（delStuck）
//   → 不整删则 keep-boundary 记录待裁决。1064720002（项目已删）视为已清。
// 纪律：Chrome 只由 ensure-port 拉起；页内 fetch 回放（同源带 CSRF）；失败即停不盲重试；
//       exit 0=全清 / 1=有待裁决或残留 / 2=端口·用法 / 4=账户解析失败。
// 性能（2026-11-08 提速改版，作者令「改」）：扫描/回读＝项目并发池（S7_CONCURRENCY 缺省 4，上限 8）
//   × 每项目 2 次页内往返（1 次 detail + 5 类型清单合并一次 Promise.all 并发批）；
//   删除段仍串行（写操作防风控，逐条删间隔 600ms 不变）。读段批传输失败整体重试 ≤3（只读安全）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { customerMode } from './account-params.mjs'; // 2026-11-14 作者令：客户机 scql 固定 9224（缺省档按机分流；panel 写入 task.port 时以 task 为准）

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
// 契约资产随 Git 分发（2026-11-21 白名单入库）；缺失=清晰报错 exit 2，替代裸 ENOENT 堆栈
let TPL;
try {
  TPL = JSON.parse(fs.readFileSync(path.join(HERE, 'assets', 's7-listbody.json'), 'utf8'));
} catch (e) {
  console.error('[s7ac] 缺少契约资产 runner/assets/s7-listbody.json（素材清单 POST 模板体，2026-11-08 抓包件）。' +
    '请核对部署是否包含该公共资产。原始错误：' + e.message);
  process.exit(2);
}
const TYPES = [3, 2, 1, 4, 15];
// 清理判据（真源）：① 素材诊断 rt==1 ② 重复投放 label_text 含「高度重复」（rt 为 0）
const isBadRow = x => x.material_reject_reason_type == 1 || /高度重复/.test(String(x.material_label_text || ''));
const badKind = x => x.material_reject_reason_type == 1 ? 'diag' : 'dup';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = v => { try { return JSON.stringify(v); } catch { return String(v); } };
const log = (...a) => console.error(`[${new Date().toTimeString().slice(0, 8)}]`, ...a);
const emit = o => console.log(J(o));

// ── 任务参数 ─────────────────────────────────────────────────────────────────
const taskFile = process.argv[2];
if (!taskFile || !fs.existsSync(taskFile)) { console.error('用法: node s7-autoclean.mjs <task.json>'); process.exit(2); }
let TASK;
try { TASK = JSON.parse(fs.readFileSync(taskFile, 'utf8')); } catch { console.error('task.json 不可解析'); process.exit(2); }
const TARGET_ID = typeof TASK.targetId === 'string' ? TASK.targetId : '';
const PORT = Number(TARGET_ID ? TASK.port : process.env.S7_PORT || TASK.port || (customerMode() ? 9224 : 9288));
const DRY = TASK.dry !== false && (Boolean(TARGET_ID) || process.env.S7_DRY !== '0');
const ACCOUNT_POOL = Array.isArray(TASK.accountPool) ? TASK.accountPool : [];
const AD_ORIGIN = 'https://ad.oceanengine.com';
const ID_PATTERN = /^\d{6,20}$/;
const DEL_UNPLAYED = TASK.delUnplayed !== false;   // 未投放项目整删（缺省开）
const DEL_STUCK = TASK.delStuck === true;          // 投放中撞边界也整删（缺省关，作者 A 案可开）
const TARGETS = Array.isArray(TASK.targets) ? TASK.targets.map(s => String(s || '').trim()).filter(Boolean) : [];
const CONC = Math.min(8, Math.max(1, Number(process.env.S7_CONCURRENCY || TASK.conc) || 4)); // 扫描/回读项目并发数（读段）：env > task.conc（总控 /api/s7conc 持久设置）> 缺省 4
const ACCMAP_PATH = path.join(HERE, 'tmp', '.s7-accmap.json');
const OUT_LEDGER = path.join(HERE, 'tmp', `s7-autoclean-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '')}.jsonl`);
if (!TARGETS.length) { console.error('targets 为空'); process.exit(2); }
if (TARGETS.length > 50) { console.error('targets 超 50'); process.exit(2); }

const ledger = rec => { try { fs.appendFileSync(OUT_LEDGER, J({ ts: new Date().toISOString(), ...rec }) + '\n'); } catch { /* 台账失败不阻断 */ } };

// ── CDP 连接 ─────────────────────────────────────────────────────────────────
async function connect() {
  let pages;
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) });
    pages = (await r.json()).filter(x => x.type === 'page');
  } catch { console.error(`[s7ac] ${PORT} DOWN → DISPLAY=:0 node runner/ensure-port.mjs ${PORT}`); process.exit(2); }
  const t = TARGET_ID ? pages.find(page => page.id === TARGET_ID && page.url === 'about:blank')
    : pages.find(x => /ad\.oceanengine\.com/.test(x.url || '')) || pages[0];
  if (!t) { console.error('[s7ac] 清理标签页不可用'); process.exit(2); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws 连接失败')); });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pend.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
    setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error(method + ' 超时')); } }, 30000);
  });
  const shot = expr => new Promise(res => {
    const i = ++id;
    pend.set(i, m => { try { res(m.result?.exceptionDetails ? undefined : m.result?.result?.value); } catch { res(undefined); } });
    ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
    setTimeout(() => { if (pend.has(i)) { pend.delete(i); res(undefined); } }, 20000);
  });
  await send('Page.enable').catch(() => {});
  return { ws, send, shot };
}

// ── 页内 API 回放（同源带 CSRF，重试 ×3）────────────────────────────────────
function makePost(shot, aadvid) {
  return async (p, bodyObj) => {
    const bodyStr = typeof bodyObj === 'string' ? bodyObj : J(bodyObj);
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await shot(`(async () => {
      try {
        if (location.origin !== ${JSON.stringify(AD_ORIGIN)}) return JSON.stringify({ code: -995, msg: 'account-page-unavailable' });
        const csrf = (document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/)||[])[1] || '';
        const resp = await fetch(${JSON.stringify(p + '?aadvid=' + aadvid)}, {
          method: 'POST', headers: {'Content-Type':'application/json;charset=UTF-8','X-CSRFToken': csrf},
          body: ${JSON.stringify(bodyStr)}, credentials: 'include'
        });
        return await resp.text();
      } catch (e) { return JSON.stringify({ code: -998, msg: String(e && (e.message||e)).slice(0,150) }); }
    })()`);
      if (!raw) { await sleep(2000); continue; }
      let j = null; try { j = JSON.parse(raw); } catch { await sleep(2000); continue; }
      return j;
    }
    return { code: -997, msg: 'replay 3x failed' };
  };
}

// ── 页内 API 并发批（一次 Runtime.evaluate 发 N 个请求，读段专用；传输失败整体重试 ≤3）────
function makeBatch(shot, aadvid) {
  return async reqs => {
    const items = reqs.map(r => ({ p: r.p, b: typeof r.b === 'string' ? r.b : J(r.b) }));
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await shot(`(async () => {
      try {
        if (location.origin !== ${JSON.stringify(AD_ORIGIN)}) return null;
        const csrf = (document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/)||[])[1] || '';
        const reqs = ${JSON.stringify(items)};
        const out = await Promise.all(reqs.map(async r => {
          try {
            const resp = await fetch(r.p + '?aadvid=' + ${JSON.stringify(String(aadvid))}, {
              method: 'POST', headers: {'Content-Type':'application/json;charset=UTF-8','X-CSRFToken': csrf},
              body: r.b, credentials: 'include'
            });
            return await resp.text();
          } catch (e) { return JSON.stringify({ code: -998, msg: String(e && (e.message||e)).slice(0,150) }); }
        }));
        return JSON.stringify(out);
      } catch (e) { return null; }
    })()`);
      if (!raw) { await sleep(2000); continue; }
      let arr = null; try { arr = JSON.parse(raw); } catch { await sleep(2000); continue; }
      if (!Array.isArray(arr) || arr.length !== items.length) { await sleep(2000); continue; }
      return arr.map(s => { try { return JSON.parse(s); } catch { return { code: -996, msg: 'bad json' }; } });
    }
    return items.map(() => ({ code: -997, msg: 'batch replay 3x failed' }));
  };
}

// ── 并发池（固定 worker 拉取任务；读段专用）──────────────────────────────────────────────
async function pool(items, n, fn) {
  const ret = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length || 1)) }, async () => {
    for (let i = idx++; i < items.length; i = idx++) ret[i] = await fn(items[i], i);
  }));
  return ret;
}

function readRows(result, operation) {
  if (result?.code !== 0 || !Array.isArray(result?.data?.rows)) {
    throw new Error(operation + '失败（code=' + (result?.code ?? '无有效响应') + '）');
  }
  return result.data.rows;
}

// 合并查询尚有下一页的素材类型。任一类型失败都不能据此判断素材清零。
async function fetchBad(batch, it, projInfo) {
  const diag = [];
  let types = TYPES;
  for (let offset = 0; offset < 800 && types.length; offset += 100) {
    const reqs = types.map(type => {
      const b = JSON.parse(JSON.stringify(TPL));
      b.parameter.startTime = Date.now() - 30 * 86400000;
      b.parameter.endTime = Date.now();
      b.parameter.limit = 100;
      b.parameter.offset = offset;
      b.filter.materialFilter.type = type;
      b.filter.projectInfo = projInfo;
      b.filter.stdProject = { ...b.filter.stdProject, projectIds: [it.projectId] };
      b.filter.promotion = { ...b.filter.promotion, promotionIds: [it.promotionId] };
      return { p: '/ad/api/std/promotion/materials/list', b };
    });
    const results = await batch(reqs);
    types = types.filter((type, i) => {
      const rows = readRows(results?.[i], '素材类型 ' + type + ' 查询');
      for (const x of rows) {
        if (isBadRow(x)) diag.push({ cdp: String(x.cdp_material_id), mid: String(x.material_id), type, st: String(x.material_status_name || ''), kind: badKind(x) });
      }
      return rows.length >= 100;
    });
  }
  if (types.length) throw new Error('素材列表超过扫描范围，无法确认完整结果');
  return diag;
}

async function projectDetail(post, it) {
  const result = await post('/superior/api/v2/std/project/detail', {
    ProjectId: it.projectId, PromotionId: it.promotionId, NeedMaster: true, NeedIsDel: true,
    MaterialOptions: { Limit: 800, LastIndex: 0, Need: { NeedMaster: true }, Filter: { AutoMaterialSources: [0] } },
  });
  if (result?.code !== 0 || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
    throw new Error('读取项目详情失败（code=' + (result?.code ?? '无有效响应') + '）');
  }
  return result.data;
}

// ── 账户解析：名称 / aadvid / 名称=aadvid ─────────────────────────────────────
function readAccMap() { try { return JSON.parse(fs.readFileSync(ACCMAP_PATH, 'utf8')); } catch { return {}; } }
function writeAccMap(m) { try { fs.mkdirSync(path.dirname(ACCMAP_PATH), { recursive: true }); fs.writeFileSync(ACCMAP_PATH, J(m)); } catch { /* 缓存失败不阻断 */ } }

async function resolveTarget(input, ctx) {
  const s = String(input).trim();
  let name = null, id = null;
  if (!TARGET_ID && (s === '@' || s === '当前')) {
    // 当前页账户（页头锚点「<名称> ID：<aadvid>」，只看前 1200 字防撞项目行）
    const t = (await ctx.shot(`((document.body&&document.body.innerText)||'').slice(0, 1200)`)) || '';
    const m = t.match(/ID[：:]\s*(\d{8,20})/);
    if (!m) return { ok: false, input: s, note: '当前页未见账户 ID' };
    const seg = t.slice(Math.max(0, m.index - 60), m.index).trim().split(/\n+/);
    const nm = seg.length ? seg[seg.length - 1].trim().slice(0, 40) : '';
    const map = readAccMap(); if (nm) map[nm] = m[1]; writeAccMap(map);
    return { ok: true, input: s, aadvid: m[1], name: nm, via: 'current' };
  }
  const pair = s.match(/^([^=|,，]{1,100})[=|,，]\s*(\d{6,20})$/);
  if (ID_PATTERN.test(s)) id = s;
  else if (pair) { name = pair[1].trim(); id = pair[2]; }
  else if (!/[=|,，]/.test(s)) name = s;
  else return { ok: false, input: s, note: '格式不认（名称 / ID / 名称=ID / 名称,ID）' };
  if (!id && name) {
    if (TARGET_ID) {
      const matches = ACCOUNT_POOL.filter(item => item?.name === name && ID_PATTERN.test(String(item.id)));
      if (matches.length !== 1) return { ok: false, input: s, note: '该名称在所选账户档的投放账户池中无法唯一匹配，请填写广告账户 ID。' };
      id = String(matches[0].id);
    } else {
      const saved = String(readAccMap()[name] || '');
      if (ID_PATTERN.test(saved)) id = saved;
    }
  }
  // 归位账户页 + 页头核对/取名（页头锚点：「<名称> ID：<aadvid>」）
  if (id) {
    await ctx.send('Page.navigate', { url: `${AD_ORIGIN}/ad/web/std/manage?aadvid=${id}` });
    let headerName = null;
    for (let k = 0; k < 12; k++) {
      await sleep(2500);
      headerName = await ctx.shot(`(() => {
        if (location.origin !== ${JSON.stringify(AD_ORIGIN)} ||
            new URL(location.href).searchParams.get('aadvid') !== ${JSON.stringify(id)}) return null;
        const t = ((document.body && document.body.innerText) || '').slice(0, 1200);
        const m = t.match(/ID[：:]\\s*${id}(?!\\d)/);
        if (!m) return null;
        const seg = t.slice(Math.max(0, m.index - 60), m.index);
        const nl = seg.trim().split(/\\n+/);
        return nl.length ? nl[nl.length - 1].trim() : null;
      })()`);
      if (headerName) break;
    }
    if (!headerName) return { ok: false, input: s, aadvid: id, note: '页面未见该账户 ID（登录不含此广告主?）' };
    if (name && (TARGET_ID ? headerName !== name : !headerName.includes(name) && !name.includes(headerName))) {
      return { ok: false, input: s, aadvid: id, name: headerName, note: `账户核对不符：页面「${headerName}」≠ 输入「${name}」` };
    }
    if (!TARGET_ID) { const map = readAccMap(); if (headerName && !map[headerName]) { map[headerName] = id; writeAccMap(map); } }
    return { ok: true, input: s, aadvid: id, name: headerName, via: name ? 'id+name' : 'id' };
  }
  // 纯名称 → 页头匹配当前页（只看前 1200 字防撞项目行）
  const t = (await ctx.shot(`((document.body&&document.body.innerText)||'').slice(0, 1200)`)) || '';
  const m = t.match(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]{0,40}?ID[：:](\\d{8,20})'));
  if (m) {
    const map = readAccMap(); map[name] = m[1]; writeAccMap(map);
    return { ok: true, input: s, aadvid: m[1], name, via: 'header' };
  }
  return { ok: false, input: s, note: `名称「${name}」未命中当前登录账户，且无缓存映射 → 改用 aadvid 或 名称=aadvid` };
}

// ── 主流程 ───────────────────────────────────────────────────────────────────
async function main() {
  log(`SCQL 建议素材清理·${DRY ? 'DRY 预演' : '★真删'}  port=${PORT}  delUnplayed=${DEL_UNPLAYED}  delStuck=${DEL_STUCK}  targets=${TARGETS.length}  conc=${CONC}`);
  emit({ ev: 'run', dry: DRY, port: PORT, delUnplayed: DEL_UNPLAYED, delStuck: DEL_STUCK, targets: TARGETS.length });
  const ctx = await connect();
  const totals = { accounts: 0, projects: 0, diag: 0, deleted: 0, projDeleted: 0, kept: 0, remain: 0, fails: 0 };
  let unresolved = 0;

  // 阶段① 解析账户
  emit({ ev: 'stage', stage: 'resolve', status: 'start' });
  const accs = [];
  for (const input of TARGETS) {
    const r = await resolveTarget(input, ctx);
    emit({ ev: 'acc', phase: 'resolve', ...r });
    ledger({ ev: 'resolve', ...r });
    if (!r.ok) unresolved++;
    else if (!accs.some(acc => acc.aadvid === r.aadvid)) accs.push(r);
  }
  emit({ ev: 'stage', stage: 'resolve', status: unresolved ? 'fail' : 'done', resolved: accs.length, unresolved });
  if (!accs.length || (TARGET_ID && !DRY && unresolved)) {
    emit({ ev: 'done', ok: false, totals, unresolved, note: accs.length ? '有账户未通过核对，本批未删除。' : '无可用账户。' });
    process.exit(4);
  }

  for (const acc of accs) {
    const post = makePost(ctx.shot, acc.aadvid);
    const batch = makeBatch(ctx.shot, acc.aadvid);
    const aSum = { projects: 0, diag: 0, deleted: 0, projDeleted: 0, kept: 0, remain: 0, fails: 0 };

    // 阶段② 扫描诊断
    emit({ ev: 'stage', stage: 'scan', status: 'start', aadvid: acc.aadvid, name: acc.name });
    const projs = [];
    try {
      for (let off = 0; ; off += 100) {
        const rows = await projectRows(post, off, ['project_id', 'promotion_id', 'project_name', 'landing_type']);
        for (const x of rows) projs.push({
          projectId: String(x.project_id), promotionId: String(x.promotion_id || ''),
          name: String(x.project_name || '').slice(0, 40), status: String(x.oc_project_status_first_name || ''),
        });
        if (rows.length < 100) break;
        if (off === 700) throw new Error('项目列表达到扫描上限，无法确认完整结果');
      }
    } catch (error) {
      const failure = { ev: 'acc', phase: 'projects-failed', aadvid: acc.aadvid, name: acc.name, note: error.message };
      emit(failure);
      ledger(failure);
      emit({ ev: 'stage', stage: 'scan', status: 'fail', aadvid: acc.aadvid, failures: 1 });
      totals.fails++;
      break;
    }
    aSum.projects = projs.length;
    emit({ ev: 'acc', phase: 'projects', aadvid: acc.aadvid, projects: projs.length });

    const touched = [];
    let scanned = 0;
    await pool(projs, CONC, async it => {
      let diag;
      try {
        diag = await fetchBad(batch, it, await projectDetail(post, it));
      } catch (error) {
        const failure = { ev: 'proj', aadvid: acc.aadvid, pid: it.projectId, name: it.name, action: 'scan-fail', note: error.message };
        emit(failure);
        ledger(failure);
        aSum.fails++;
        totals.fails++;
        return;
      }
      scanned++;
      if (scanned % 25 === 0) emit({ ev: 'progress', phase: 'scan', aadvid: acc.aadvid, at: scanned, total: projs.length });
      if (!diag.length) return;
      aSum.diag += diag.length;
      touched.push({ it, diag });
      emit({ ev: 'proj', aadvid: acc.aadvid, pid: it.projectId, name: it.name, status: it.status, diag: diag.length, action: 'scan' });
    });
    emit({ ev: 'stage', stage: 'scan', status: aSum.fails ? 'fail' : 'done', aadvid: acc.aadvid, projects: projs.length, diag: aSum.diag, failures: aSum.fails });
    if (aSum.fails) {
      emit({ ev: 'acc-done', aadvid: acc.aadvid, name: acc.name, ...aSum });
      break;
    }

    // 阶段③ 清理执行
    emit({ ev: 'stage', stage: 'clean', status: DRY ? 'dry' : 'start', aadvid: acc.aadvid, items: touched.length });
    for (const ent of touched) {
      const { it, diag } = ent;
      if (DRY) {
        emit({ ev: 'proj', aadvid: acc.aadvid, pid: it.projectId, name: it.name, status: it.status, diag: diag.length, action: 'dry-plan', note: `拟删 ${diag.length} 条${it.status === '未投放' ? '（未投放可整删）' : ''}` });
        continue;
      }
      const rec = await cleanProject(post, it, diag, { DEL_UNPLAYED, DEL_STUCK });
      ent.rec = rec;
      emit({ ev: 'proj', aadvid: acc.aadvid, pid: it.projectId, name: it.name, status: it.status, diag: diag.length, ...rec });
      ledger({ ev: 'clean', aadvid: acc.aadvid, pid: it.projectId, name: it.name, ...rec });
      aSum.deleted += rec.deleted || 0; aSum.projDeleted += rec.action === 'del-project' ? 1 : 0;
      aSum.kept += rec.kept || 0;
      if (rec.action === 'fail') { aSum.fails++; totals.fails++; break; }
    }

    // 阶段④ 回读验证（只验动过的项目；并发池+合并批）
    const attempted = touched.filter(ent => ent.rec);
    if (attempted.length) {
      emit({ ev: 'stage', stage: 'verify', status: 'start', aadvid: acc.aadvid, items: attempted.length });
      let verifyFailures = 0;
      await pool(attempted, CONC, async ent => {
        const it = ent.it;
        try {
          const gone = ent.rec.action === 'del-project' && await projectGone(post, it.projectId);
          if (ent.rec.action === 'del-project' && !gone) throw new Error('项目仍在列表中，未确认整删');
          const remain = gone ? 0 : await countDiag(post, batch, it);
          aSum.remain += remain;
          const result = { ev: 'verify', aadvid: acc.aadvid, pid: it.projectId, name: it.name, remain, gone };
          emit(result);
          ledger(result);
        } catch (error) {
          const failure = { ev: 'verify-failed', aadvid: acc.aadvid, pid: it.projectId, name: it.name, note: error.message };
          emit(failure);
          ledger(failure);
          verifyFailures++;
          aSum.fails++;
          totals.fails++;
        }
      });
      emit({ ev: 'stage', stage: 'verify', status: verifyFailures ? 'fail' : 'done', aadvid: acc.aadvid, remain: aSum.remain, failures: verifyFailures });
    }

    totals.accounts++; totals.projects += aSum.projects; totals.diag += aSum.diag;
    totals.deleted += aSum.deleted; totals.projDeleted += aSum.projDeleted;
    totals.kept += aSum.kept; totals.remain += aSum.remain;
    emit({ ev: 'acc-done', aadvid: acc.aadvid, name: acc.name, ...aSum });
    ledger({ ev: 'acc-done', aadvid: acc.aadvid, name: acc.name, ...aSum });
    if (aSum.fails) break;
  }

  // 阶段⑤ 汇总
  const ok = unresolved === 0 && totals.fails === 0 && (DRY || totals.remain === 0);
  emit({ ev: 'done', ok, dry: DRY, totals, ledger: path.relative(ROOT, OUT_LEDGER), unresolved });
  log(`收口 ok=${ok}`, J(totals));
  process.exit(ok ? 0 : 1);
}

// 单项目清理：批量删 → 逐条删 → 项目级删（按开关联动）
async function cleanProject(post, it, diag, opt) {
  const ids = diag.map(x => x.cdp);
  // 1) 批量删全量诊断
  let j = await post('/ad/api/agw/promotion/material/delete_all', { ids, promotion_id: it.promotionId, delete_materials_scene: 11 });
  if (j && (j.code === 0 || j.code === 1064720002)) {
    return { action: j.code === 1064720002 ? 'gone' : 'del-material', deleted: diag.length, kept: 0, code: j.code };
  }
  if (!j || (j.code !== 1064720043 && j.code !== 1064720002)) {
    return { action: 'fail', deleted: 0, kept: diag.length, code: j && j.code, note: String(j && (j.msg || j.errmsg || '')).slice(0, 60) };
  }
  // 2) 逐条删（1064720043 删空保护：单条可删到剩 2 条基础素材边界）
  let deleted = 0, blocked = false;
  for (const one of diag) {
    const d = await post('/ad/api/agw/promotion/material/delete_all', { ids: [one.cdp], promotion_id: it.promotionId, delete_materials_scene: 11 });
    if (d && (d.code === 0 || d.code === 1064720002)) { deleted++; await sleep(600); continue; }
    if (d && d.code === 1064720043) { blocked = true; break; }
    return { action: 'fail', deleted, kept: diag.length - deleted, code: d && d.code, note: String(d && (d.msg || d.errmsg || '')).slice(0, 60) };
  }
  const kept = diag.length - deleted;
  if (!blocked || kept === 0) return { action: 'del-material', deleted, kept: 0, code: 0 };
  // 3) 边界残留 → 项目级删除（未投放 delUnplayed／投放中 delStuck）
  const canProjDel = (it.status === '未投放' && opt.DEL_UNPLAYED) || (it.status !== '未投放' && opt.DEL_STUCK);
  if (canProjDel) {
    const p = await post('/ad/api/promotion/projects/delete', { ProjectIds: [it.projectId], ForceAsync: false });
    if (p && p.code === 0) return { action: 'del-project', deleted, kept: 0, code: 0, note: `边界 ${kept} 条随项目整删` };
    return { action: 'fail', deleted, kept, code: p && p.code, note: '项目整删失败 ' + String(p && (p.msg || p.errmsg || '')).slice(0, 40) };
  }
  return { action: 'keep-boundary', deleted, kept, code: 1064720043, note: '删空保护边界，保留待裁决' };
}

async function projectRows(post, offset, cascadeMetrics) {
  const result = await post('/ad/api/agw/promotion/std/projects/list', {
    parameter: {
      cascadeMetrics, startTime: Date.now() - 30 * 86400000, endTime: Date.now(),
      fields: [], limit: 100, offset, orderType: 1, orderField: 'create_time',
      oneCampaignMode: 1, needProjectBasicStats: false, needTransToLocal: true,
    },
    filter: { stdProject: { campaignType: [1], ocProjectStatusFirst: [-1] } },
  });
  return readRows(result, '读取项目列表');
}

async function projectGone(post, pid) {
  for (let offset = 0; offset < 800; offset += 100) {
    const rows = await projectRows(post, offset, ['project_id']);
    if (rows.some(x => String(x.project_id) === pid)) return false;
    if (rows.length < 100) return true;
  }
  throw new Error('项目列表达到回读上限，无法确认整删');
}

async function countDiag(post, batch, it) {
  return (await fetchBad(batch, it, await projectDetail(post, it))).length;
}

main().catch(e => { console.error('[s7ac] 异常:', e && (e.stack || e.message)); emit({ ev: 'done', ok: false, note: String(e && e.message).slice(0, 120) }); process.exit(1); });
