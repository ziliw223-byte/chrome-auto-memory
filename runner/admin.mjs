#!/usr/bin/env node
// 跑书工作台 · 管理端（Admin）零依赖本地服务（Node ≥22）
// 用法：node runner/admin.mjs [端口=19224]
// 职责分层（红线：网页端只写 params.json 与 config*.json，代码文件一律不碰）：
//   - 静态：runner/admin/*.html（装帧工坊风格多面板）
//   - /api/health/all      聚合三侧网关健康（A=本机 127.0.0.1:9100 / B=laptop-3ogtp57b-1:9100 / C=desktop-30evfln:9100）
//   - /api/gw/:side/*      反代网关（side∈{a,b,c}；Bearer 只在本进程内存，永不下发前端、永不打日志）
//   - /api/lanes           批次↔泳道登记（网页派批时记 batchId→账号泳道，供 C 泳道「最近批」追踪；非代码非凭据状态文件）
//   - /api/ports           本机受管端口只读探活（/json/version，1s 超时）
//   - /api/probe/*         平台回传/充值只读探针（spawn *_LIST_TPL 枚举档）〔P3〕
//   - /api/run/*           白名单 spawn 单本跑手/五阶段，confirmReal 写闸〔P2/P6〕
//   - /api/params          runner/params.json 读写（唯一参数写口）〔P4〕
//   - /api/settings        掩码读写 config*.json（密码只写不读）〔P3〕
//   - /api/nb/status       智擎 NB 监测台账读取（本机台账 + 对端双机台账合并，只读）〔2026-10-27〕〔2026-10-28 双机合并〕
//   - /api/nb/live         经本机 9248 会话现场查智擎 NB 明细（只读 getList，不发写）〔2026-10-27〕
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..');   // admin.mjs 位于 runner/ 下，退一层即项目根
const ADMIN_DIR = path.join(HERE, 'admin');
const PORT = +(process.argv[2] || 19224);
const NB_PORT = +(process.env.CL_NB_PORT || 9248); // NB 现场查询专用口（2026-10-27 跑手迁 9248 与派书 9225 隔离，双机各自连本机 9248）

// ── 三侧网关地址与 token（服务端持有）────────────────────────────────────
// token 从本机 start-gw.sh 解析（A/B 两机同值 2026-10-26 实测 200）；只进内存不打印。
// C 侧（2026-10-26 作者令「你自己在C侧建立网关」）：C 机=机器2 desktop-30evfln，独立网关 GW_ACCOUNTS=C；
//   地址可用 GW_URL_C 覆盖，token 若与 A/B 不同值用 GW_TOKEN_C 覆盖。
function loadGwToken() {
  if (process.env.GW_TOKEN) return process.env.GW_TOKEN;
  try {
    const sh = fs.readFileSync(path.join(PROJECT_ROOT, 'start-gw.sh'), 'utf8');
    const m = sh.match(/^\s*(?:export\s+)?GW_TOKEN=(.+)$/m);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}
const GW_TOKEN = loadGwToken();
const GW_TOKEN_C = process.env.GW_TOKEN_C || GW_TOKEN;
const tokFor = side => (side === 'c' ? GW_TOKEN_C : GW_TOKEN);
const LANES = ['a', 'b', 'c'];   // 账号泳道：a=账号A、b=账号B、c=账号C（与网关物理侧一一对应）
const GW = {
  a: process.env.GW_URL_A || 'http://127.0.0.1:9100',
  b: process.env.GW_URL_B || 'http://laptop-3ogtp57b-1:9100',
  c: process.env.GW_URL_C || 'http://desktop-30evfln:9100',
};
// 过渡态判定：C 网关与 B 指同一端点（C 机网关未独立/未起来）→ 前端把 C 卡渲染成「同机」简版，避免重复计数
const bcShared = () => GW.c === GW.b;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendJson(res, code, obj) { send(res, code, JSON.stringify(obj), MIME['.json']); }
function readBody(req, limit = 8e6) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > limit) { req.destroy(); reject(new Error('body too large')); } });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

// ── /api/health/all：三侧网关健康聚合（并行、各自 4s 超时、失败不抛）────────
async function healthAll() {
  const one = async (side) => {
    const t0 = Date.now();
    try {
      const r = await fetch(`${GW[side]}/health`, {
        headers: { Authorization: `Bearer ${tokFor(side)}` },
        signal: AbortSignal.timeout(4000),
      });
      const data = await r.json().catch(() => null);
      return { side, url: GW[side], http: r.status, ms: Date.now() - t0, ...(data || {}) };
    } catch (e) {
      return { side, url: GW[side], up: false, error: String(e && e.message || e), ms: Date.now() - t0 };
    }
  };
  const [a, b] = await Promise.all([one('a'), one('b')]);
  // C 与 B 同端点（过渡态）→ 复用 B 回包不重复打；否则独立探 C 机网关
  const c = bcShared() ? { ...b, side: 'c', url: GW.c, shared: true } : await one('c');
  return { a, b, c, sharedBC: bcShared(), tokenPresent: !!GW_TOKEN, at: new Date().toISOString() };
}

// ── /api/gw/:side/<path>：网关反代（方法/查询串/body 透传，注入 Bearer）────────
async function proxyGw(req, res, side, rest) {
  if (!LANES.includes(side) || !GW[side]) return sendJson(res, 400, { error: 'bad-side', side, served: LANES });
  const url = `${GW[side]}${rest || '/'}`;
  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { body = await readBody(req); } catch { return sendJson(res, 413, { error: 'body-too-large' }); }
  }
  try {
    const headers = { Authorization: `Bearer ${tokFor(side)}` };
    const ct = req.headers['content-type'];
    if (ct) headers['Content-Type'] = ct;
    const r = await fetch(url, {
      method: req.method,
      headers,
      body: body == null ? undefined : body,
      signal: AbortSignal.timeout(31 * 60 * 1000), // 网关 maxWait=1800s(30min) 长轮询上限内（原 20min 会在 batch-wait 未返回前先断）
    });
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, {
      'Content-Type': r.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  } catch (e) {
    sendJson(res, 502, { error: 'gw-unreachable', side, detail: String(e && e.message || e) });
  }
}

// ── /api/ports：本机受管端口只读探活（仅 A 机本机口；B/C 机口不跨机直探）────────
const PORTS_A = {
  resident: [9223, 9224, 9225, 9228, 9229, 9230, 9232, 9233, 9234, 9272, 9274, 9250],
  ondemand: [9231, 9236, 9237, 9238, 9239, 9263, 9264, 9265, 9268, 9269, 9270, 9276, 9277, 9278, 9279, 9286, 9287, 9290, 9291],
};
async function probePort(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
    const t = await r.text().catch(() => '');
    const m = t.match(/"Browser":\s*"([^"]+)"/);
    return { port, up: true, browser: m ? m[1] : null };
  } catch { return { port, up: false }; }
}
async function probeAllPorts() {
  const all = [...PORTS_A.resident, ...PORTS_A.ondemand];
  const rs = await Promise.all(all.map(probePort));
  return {
    machine: 'A(本机)',
    resident: rs.filter(x => PORTS_A.resident.includes(x.port)),
    ondemand: rs.filter(x => PORTS_A.ondemand.includes(x.port)),
    note: 'B 机端口不跨机直探（Chrome 调试口只绑对端 127.0.0.1）；B 侧端口由其网关 preflight 保活。C 段常驻口 9303-9330 在 C 机（机器2）本机，同样不跨机直探，由 C 机网关保活',
  };
}

// ═══════════════════ P3：平台设置（掩码读写 config*.json）═══════════════════
// 红线5：密码只写不读——GET 永不返回密码/密钥类字段明文（有值→'●●●●'、无值→''）；
//        POST 带新值才覆盖，留空=不改。改动落盘 config*.json（chmod 600），不进日志不进上下文。
// 结构白名单：仅允许改既定字段（禁增删键），防把 config 改坏。
const CFG_SCHEMA = {
  'config.json':          { user: ['username'], pass: ['password'], edit: ['port', 'baseUrl', 'media', 'payType', 'payTypeValue', 'amount', 'book', 'remarkTemplate', 'reportX', 'reportBehavior', 'reportMax', 'ratio', 'stopBeforeConfirm'] },
  'config-b.json':        { user: ['username'], pass: ['password'], edit: ['port', 'baseUrl', 'media', 'payType', 'payTypeValue', 'amount', 'book', 'remarkTemplate', 'reportX', 'reportBehavior', 'reportMax', 'ratio', 'stopBeforeConfirm'] },
  'config-dz.json':       { userAccounts: 'accounts.*.user', passAccounts: 'accounts.*.pass', edit: ['startUrl', 'miniProgram', 'accounts.*.port', 'accounts.*.note', 'accounts.*.nick', 'accounts.*.adminId'] },
  'config-dz-b.json':     { userAccounts: 'accounts.*.user', passAccounts: 'accounts.*.pass', edit: ['startUrl', 'miniProgram', 'accounts.*.port', 'accounts.*.note', 'accounts.*.nick', 'accounts.*.adminId'] },
  'config-dz-t1b.json':   { userAccounts: 'accounts.*.user', passAccounts: 'accounts.*.pass', edit: ['startUrl', 'miniProgram', 'note', 'accounts.*.port', 'accounts.*.note', 'accounts.*.nick', 'accounts.*.adminId', 'accounts.*.tier', 'accounts.*.slotType'] },
  'config-qimao.json':    { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['platform', 'startUrl', 'miniProgram', 'group', 'port'] },
  'config-qimao-b.json':  { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['platform', 'startUrl', 'miniProgram', 'group', 'port'] },
  'config-qimao-c.json':  { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['startUrl', 'group', 'miniProgram', 'port'] },
  'config-zhihu.json':    { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['platform', 'startUrl', 'miniProgram', 'port', 'note'] },
  'config-zhihu-b.json':  { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['platform', 'startUrl', 'miniProgram', 'port', 'note'] },
  'config-gaia.json':     { user: ['username'], pass: ['password'], edit: ['platform', 'loginUrl', 'miniProgram', 'port'] },
  'config-fanqie.json':   { user: ['account'], pass: ['password'], edit: ['platform', 'loginUrl', 'weapp', 'remark'] },
  'config-fanqie-c.json': { user: ['account'], pass: ['password'], edit: ['platform', 'loginUrl', 'weapp', 'remark'] },
  'config-sweety.json':   { user: [], pass: [], edit: ['port', 'profile', 'note'] },
  'config-ocean.json':    { user: ['username'], pass: ['password'], edit: ['port', 'profileDir', 'baseUrl', 'startUrl', 'ccId', 'headed'] },
  'config-ocean-b.json':  { user: ['username'], pass: ['password'], edit: ['port', 'profileDir', 'baseUrl', 'startUrl', 'ccId', 'headed'] },
  'config-ocean-t1.json': { user: ['username'], pass: ['password'], edit: ['port', 'profileDir', 'baseUrl', 'startUrl', 'ccId', 'headed'] },
  'config-mobgi.json':    { user: ['username'], pass: ['password'], edit: ['baseUrl'] },
  'config-mobgi-b.json':  { user: ['username'], pass: ['password'], edit: ['baseUrl'] },
  'config-tt.json':       { user: ['accounts.user'], pass: ['accounts.pass'], edit: ['port', 'startUrl'] },
  // 九州：undid/open_id 是登录凭据（重扫码后须刷新）→ 只写不读
  'config-jz.json':       { user: [], pass: ['undid', 'open_id'], edit: ['users.A.name', 'users.A.miniapp', 'users.A.template_id', 'users.A.template_name', 'users.A.pay_amount', 'users.B.name', 'users.B.miniapp', 'users.B.template_id', 'users.B.template_name', 'users.B.pay_amount'] },
};
const cfgPath = f => path.join(PROJECT_ROOT, 'runner', f);
function digGet(o, dot) { return dot.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function digSet(o, dot, v) {
  const ks = dot.split('.'); let cur = o;
  for (let i = 0; i < ks.length - 1; i++) { if (cur[ks[i]] == null || typeof cur[ks[i]] !== 'object') return false; cur = cur[ks[i]]; }
  cur[ks[ks.length - 1]] = v; return true;
}
function settingsList() {
  const out = {};
  for (const [f, sch] of Object.entries(CFG_SCHEMA)) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(cfgPath(f), 'utf8')); } catch { out[f] = { error: 'unreadable' }; continue; }
    const view = { user: {}, pass: {}, edit: {} };
    for (const k of sch.user || []) view.user[k] = digGet(j, k) ? '●●●●' : '';
    for (const k of sch.pass || []) view.pass[k] = digGet(j, k) ? '●●●●' : '';
    for (const k of sch.edit || []) view.edit[k] = digGet(j, k);
    // accounts.* 型
    if (sch.userAccounts || sch.passAccounts) {
      view.userAccounts = {}; view.passAccounts = {};
      for (const [slot, a] of Object.entries(j.accounts || {})) {
        view.userAccounts[slot] = a.user ? '●●●●' : '';
        view.passAccounts[slot] = a.pass ? '●●●●' : '';
      }
    }
    out[f] = view;
  }
  return out;
}
function settingsPatch(body) {
  const f = String(body.file || '');
  const sch = CFG_SCHEMA[f];
  if (!sch) return { error: 'file-not-allowed', file: f };
  const fp = cfgPath(f);
  let j;
  try { j = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (e) { return { error: 'unreadable', detail: String(e.message) }; }
  const changed = [], skipped = [];
  for (const [kind, kv] of Object.entries(body.fields || {})) {
    for (const [k, vRaw] of Object.entries(kv)) {
      const v = vRaw == null ? '' : String(vRaw);
      const isPass = (sch.pass || []).includes(k) || (sch.user || []).includes(k);
      if (isPass) {
        if (!v) { skipped.push(k + '(留空不改)'); continue; }           // 只写不读：空=不改
        if (!digSet(j, k, v)) return { error: 'bad-path', path: k };
        changed.push(k);
        continue;
      }
      if (!(sch.edit || []).includes(k)) { skipped.push(k + '(非白名单)'); continue; }
      const cur = digGet(j, k);
      if (typeof cur === 'number') { if (v !== '' && !Number.isFinite(+v)) return { error: 'bad-number', path: k }; if (v !== '') digSet(j, k, +v); else continue; }
      else digSet(j, k, v);
      changed.push(k);
    }
  }
  // accounts.*.user / accounts.*.pass
  for (const [slot, v] of Object.entries(body.accounts || {})) {
    const a = (j.accounts || {})[slot];
    if (!a) { skipped.push('accounts.' + slot + '(不存在)'); continue; }
    if (v.user) { a.user = String(v.user); changed.push(`accounts.${slot}.user`); }
    if (v.pass) { a.pass = String(v.pass); changed.push(`accounts.${slot}.pass`); }
    for (const ek of ['port', 'note', 'nick', 'adminId', 'tier', 'slotType']) {
      if (v[ek] !== undefined && (sch.edit || []).includes(`accounts.*.${ek}`)) {
        const val = String(v[ek]);
        if (val === '') continue;
        a[ek] = ek === 'port' || ek === 'adminId' ? (/^\d+$/.test(val) ? (ek === 'port' ? +val : val) : a[ek]) : val;
        changed.push(`accounts.${slot}.${ek}`);
      }
    }
  }
  atomicWriteJson(fp, j);
  return { ok: true, file: f, changed, skipped };
}
function atomicWriteJson(fp, obj) {
  const tmp = fp + '.admin-tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, fp);
}

// ═══════════════════ P3：探针（spawn 只读枚举档 / 点众审计档）════════════════════
// 纪律：探针恒只读（*_LIST_TPL=1 / dz-acct-params-audit 零写入档）；一次点击=一次 spawn；
//      失败不重试不改参，原文呈 {ok:false, exitCode, stderr, stdout}；B 机端口跨机不可达（本机无 SSH）。
import { spawn } from 'node:child_process';
const PROBES = {
  '点众-A':   { cmd: 'tmp/dz-acct-params-audit.mjs', args: [], env: { AUDIT_ONLY: 'A' },  kind: ['callback', 'recharge'], note: '点众无 LIST_TPL，走零写入全账号参数审计（回传/充值硬编码在表内核验）' },
  '点众-B':   { cmd: 'tmp/dz-acct-params-audit.mjs', args: [], env: { AUDIT_ONLY: 'B' },  kind: ['callback', 'recharge'], note: 'B 侧槽位审计（会做切槽，切槽非写操作）' },
  '点众-一类B': { cmd: 'tmp/dz-acct-params-audit.mjs', args: [], env: { AUDIT_ONLY: 'T1B' }, kind: ['callback', 'recharge'], note: '一类 B 新账号（9290/9291）只摊表不比对' },
  '宜阅-A':   { cmd: 'yy-api.mjs',  args: [], env: { YY_LIST_TPL: '1' },  kind: ['recharge'], note: '充值模板候选表（全量，含非父模板）' },
  '七猫-A':   { cmd: 'qm-run1.mjs', args: [], env: { QM_LIST_TPL: '1' },  kind: ['recharge', 'callback'], note: '充值配置 + 回传规则候选表' },
  '知乎-A':   { cmd: 'zh-api.mjs',  args: [], env: { ZH_LIST_OPT: '1' },  kind: ['callback', 'recharge'], note: '回传规则 / 付费页模版 / 资产分组' },
  '番茄-A':   { cmd: 'fq-api.mjs',  args: [], env: { FQ_LIST_TPL: '1' },  kind: ['recharge', 'callback'], note: '充值模板 + 回传配置候选表' },
  '边锋-A':   { cmd: 'sw-api.mjs',  args: [], env: { SW_LIST_TPL: '1' },  kind: ['recharge', 'callback'], note: '充值模板 + 回传模板两张表' },
  '掌阅-A':   { cmd: 'gaia-run1.mjs', args: ['9223', 'gaia.zhangyue.com', '夏叶书楼'], env: { GAIA_LIST_TPL: '1' }, kind: ['callback', 'recharge'], note: '回传策略 + 收银台候选表' },
  '九州-A':   { cmd: 'jz-api.mjs',  args: ['(枚举档)'], env: { JZ_LIST_TPL: '1' },  kind: ['callback', 'recharge'], note: '本账号模板表（纯 API，无浏览器；占位书名不查书——LIST_TPL 档在查书前退出）' },
};
function runProbe(id) {
  const spec = PROBES[id];
  if (!spec) return Promise.resolve({ ok: false, error: 'probe-not-found', id, available: Object.keys(PROBES) });
  const abs = path.join(PROJECT_ROOT, 'runner', spec.cmd);
  if (!fs.existsSync(abs)) return Promise.resolve({ ok: false, error: 'probe-script-missing', cmd: spec.cmd });
  return new Promise(resolve => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [abs, ...spec.args], {
      cwd: path.join(PROJECT_ROOT, 'runner'),
      env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}`, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', killed = false;
    const cap = s => s.slice(-12000);
    child.stdout.on('data', b => { out += b; if (out.length > 2e5) { out = cap(out); } });
    child.stderr.on('data', b => { err += b; if (err.length > 2e5) { err = cap(err); } });
    const to = setTimeout(() => { killed = true; child.kill('SIGTERM'); }, 240000);
    child.on('close', code => {
      clearTimeout(to);
      resolve({ ok: code === 0, id, exitCode: code, timeout: killed, ms: Date.now() - t0, note: spec.note, stdout: cap(out), stderr: cap(err) });
    });
    child.on('error', e => { clearTimeout(to); resolve({ ok: false, id, error: String(e.message), ms: Date.now() - t0 }); });
  });
}

// ═══════════════════ P4：参数层（runner/params.json 唯一写口）════════════════════
const PARAMS_FILE = path.join(PROJECT_ROOT, 'runner', 'params.json');
function paramsRead() {
  try { return { ok: true, params: JSON.parse(fs.readFileSync(PARAMS_FILE, 'utf8')) }; }
  catch { return { ok: true, params: {}, note: 'params.json 不存在（跑手回落硬编码缺省，行为零变化）' }; }
}
function paramsWrite(body) {
  const p = body && body.params;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'bad-params' };
  // 值域护栏：只收标量/一层对象/数组；禁函数序列化、禁 __proto__
  const sanitize = (o, depth) => {
    if (depth > 4) throw new Error('depth>4');
    if (o === null || typeof o === 'number' || typeof o === 'boolean') return o;
    if (typeof o === 'string') { if (o.length > 2000) throw new Error('string too long'); return o; }
    if (Array.isArray(o)) { if (o.length > 200) throw new Error('array too long'); return o.map(x => sanitize(x, depth + 1)); }
    if (typeof o === 'object') {
      const r = {};
      for (const [k, v] of Object.entries(o)) {
        if (k === '__proto__' || k === 'constructor') throw new Error('bad key: ' + k);
        if (!/^[A-Za-z0-9一-龥_.\-+]{1,60}$/.test(k)) throw new Error('bad key: ' + k);
        r[k] = sanitize(v, depth + 1);
      }
      return r;
    }
    throw new Error('bad type: ' + typeof o);
  };
  let clean;
  try { clean = sanitize(p, 0); } catch (e) { return { error: 'sanitize-fail', detail: String(e.message) }; }
  const old = paramsRead().params;
  atomicWriteJson(PARAMS_FILE, clean);
  return { ok: true, note: '已写入 params.json（跑手下一次执行生效；网关参数需重启网关才生效）', keys: Object.keys(clean), prevKeys: Object.keys(old) };
}

// ═══════════════════ P5：台账检索 + 批次列表 ═══════════════════
function ledgerSearch(q) {
  const fp = path.join(PROJECT_ROOT, 'runner', 'cl-strategy-ledger.json');
  try {
    const j = JSON.parse(fs.readFileSync(fp, 'utf8'));
    const rows = (j.strategies || []).filter(r => {
      if (!q) return true;
      const hay = [r.strategyId, r.strategyName, r.platform, r.book, r.mode, r.fgId, r.namingCode, (r.douyin || []).join(',')].join(' ');
      return hay.toLowerCase().indexOf(String(q).toLowerCase()) >= 0;
    }).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { ok: true, total: (j.strategies || []).length, hits: rows.slice(0, 200) };
  } catch (e) { return { ok: false, error: String(e.message) }; }
}
function batchListLocal() {
  const dir = path.join(PROJECT_ROOT, 'runner', 'tmp');
  try {
    const rows = fs.readdirSync(dir).filter(f => /^gw-tasks-batch-.*\.json$/.test(f)).map(f => {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        const c = {};
        for (const t of (j.tasks || [])) c[t.state] = (c[t.state] || 0) + 1;
        return { file: f, batchId: j.batchId, createdAt: j.createdAt, n: (j.tasks || []).length, counts: c, stage4: j.stage4 ? j.stage4.status : null };
      } catch { return { file: f, error: 'unreadable' }; }
    }).sort((a, b) => String(b.batchId || '').localeCompare(String(a.batchId || '')));
    return { ok: true, rows: rows.slice(0, 60) };
  } catch (e) { return { ok: false, error: String(e.message) }; }
}
function batchDetailLocal(batchId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchId || '')) return { error: 'bad-batchId' };
  const fp = path.join(PROJECT_ROOT, 'runner', 'tmp', `gw-tasks-${batchId}.json`);
  if (!fs.existsSync(fp)) return { error: 'not-found-local', batchId, note: '本机(A机)无此批次——B/C 机批次请走 /api/gw/b/ 或 /api/gw/c/ 的 task/batch-summary' };
  try { return { ok: true, batch: JSON.parse(fs.readFileSync(fp, 'utf8')) }; }
  catch (e) { return { error: 'unreadable', detail: String(e.message) }; }
}

// ═══════════════════ P5：日志查看（只读）+ 端口操作（ensure/close）═══════════════════
function logTail(name, n) {
  const allowed = { gw: path.join(process.env.HOME || '', 'gw.log'), admin: path.join(process.env.HOME || '', 'admin.log') };
  const fp = allowed[name];
  if (!fp || !fs.existsSync(fp)) return { error: 'log-not-found', name };
  try {
    const st = fs.statSync(fp);
    const size = Math.min(st.size, 200000);
    const fd = fs.openSync(fp, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, st.size - size);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    return { ok: true, name, size: st.size, lines: lines.slice(Math.max(0, lines.length - (n || 120))) };
  } catch (e) { return { error: 'read-fail', detail: String(e.message) }; }
}
function runnerLogs() {
  const dir = path.join(PROJECT_ROOT, 'logs');
  try {
    const rows = fs.readdirSync(dir).filter(f => /^runner_.*\.json$/.test(f)).map(f => {
      const st = fs.statSync(path.join(dir, f));
      return { file: f, size: st.size, mtime: new Date(st.mtimeMs).toISOString() };
    }).sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, 60);
    return { ok: true, rows };
  } catch (e) { return { error: String(e.message) }; }
}
function runnerLogView(file) {
  if (!/^runner_[A-Za-z0-9._-]+\.json$/.test(file || '')) return { error: 'bad-file' };
  const fp = path.join(PROJECT_ROOT, 'logs', file);
  if (!fs.existsSync(fp)) return { error: 'not-found' };
  try {
    const st = fs.statSync(fp);
    if (st.size > 500000) {
      const fd = fs.openSync(fp, 'r'); const buf = Buffer.alloc(200000);
      fs.readSync(fd, buf, 0, 200000, st.size - 200000); fs.closeSync(fd);
      return { ok: true, truncated: true, size: st.size, text: buf.toString('utf8') };
    }
    return { ok: true, size: st.size, text: fs.readFileSync(fp, 'utf8') };
  } catch (e) { return { error: String(e.message) }; }
}
// 端口 ensure（拉起 Chrome 实例，只对本机受管口白名单）
async function portEnsure(port) {
  const all = [...PORTS_A.resident, ...PORTS_A.ondemand];
  const p = +port;
  if (!all.includes(p)) return { error: 'port-not-managed', port, note: '只允许本机受管端口' };
  const abs = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
  return new Promise(resolve => {
    const child = spawn(process.execPath, [abs, String(p)], {
      cwd: path.join(PROJECT_ROOT, 'runner'),
      env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', b => { err += b; if (err.length > 6000) err = err.slice(-6000); });
    const to = setTimeout(() => child.kill('SIGTERM'), 60000);
    child.on('close', code => { clearTimeout(to); resolve({ ok: code === 0, port: p, exitCode: code, stderr: err.slice(-2000) }); });
    child.on('error', e => { clearTimeout(to); resolve({ ok: false, error: String(e.message) }); });
  });
}

// ═══════════════════ P6：五阶段 ttclip 派发（白名单 + confirmReal 写闸）═══════════════════
// 五阶段=上传文本提交（真写）；缺省只回显命令（预演），confirmReal=true 才 spawn。
// 固定口径见 memories/视频剪辑平台.md（BOTH·女频→现代→爽→轻松活泼·通用·女频→现代→虐）。
const STAGE5_RUNNER = 'tt-run5.mjs';
function stage5Preview(body) {
  const txt = String(body.txtPath || '').trim();
  const unzip = String(body.unzip ?? '20');
  const scroll = String(body.scroll ?? '20');
  if (!txt) return { error: 'missing-txtPath' };
  if (!/^\d+$/.test(String(unzip)) || !/^\d+$/.test(String(scroll))) return { error: 'bad-params' };
  const cmd = `node runner/${STAGE5_RUNNER} ${JSON.stringify(txt)} ${unzip} ${scroll}`;
  return { ok: true, dry: true, cmd, note: '预演（未执行）：勾「写操作真执行」后 spawn；端口 9231 需已拉起' };
}
function stage5Run(body) {
  const pv = stage5Preview(body);
  if (pv.error) return Promise.resolve(pv);
  if (body.confirmReal !== true) return Promise.resolve(pv);
  const abs = path.join(PROJECT_ROOT, 'runner', STAGE5_RUNNER);
  if (!fs.existsSync(abs)) return Promise.resolve({ error: 'runner-missing' });
  const txt = String(body.txtPath || '').trim();
  return new Promise(resolve => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [abs, txt, String(body.unzip ?? '20'), String(body.scroll ?? '20')], {
      cwd: path.join(PROJECT_ROOT, 'runner'),
      env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}`, ACCOUNT: String(body.account || 'A') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', b => { out += b; if (out.length > 1e5) out = out.slice(-1e5); });
    child.stderr.on('data', b => { err += b; if (err.length > 1e5) err = err.slice(-1e5); });
    const to = setTimeout(() => child.kill('SIGTERM'), 600000);
    child.on('close', code => {
      clearTimeout(to);
      resolve({ ok: code === 0, exitCode: code, ms: Date.now() - t0, stdout: out.slice(-8000), stderr: err.slice(-4000) });
    });
    child.on('error', e => { clearTimeout(to); resolve({ ok: false, error: String(e.message) }); });
  });
}

// ═══════════════ P6.5：待裁决自动销账（2026-10-26 作者令「每次完成自动同步，不要人工点头」）═══════════════
// 判定逻辑（全自动，30s 轮询即同步）：最新批里的 failed 任务 →
//   ① 同书×同账号×同链 在**任何批次**已有 success（本机任务文件全量扫描）→ 自动销账「已被既有成功覆盖」
//   ② 策略台账有该书×账号的策略（L4 成功过）→ 同上
//   ③ 其余 → 待裁决，网页可「✓已处理」手工销账（写 admin-review-state.json，可撤销）
// 状态文件 runner/tmp/admin-review-state.json = 操作台账（非代码非凭据；网页唯一额外可写文件，落档见跑书工作台.md）
const REVIEW_STATE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'admin-review-state.json');
function reviewStateRead() { try { return JSON.parse(fs.readFileSync(REVIEW_STATE, 'utf8')); } catch { return {}; } }
function reviewStateWrite(s) { fs.mkdirSync(path.dirname(REVIEW_STATE), { recursive: true }); atomicWriteJson(REVIEW_STATE, s); }
const reviewKey = (side, batchId, taskId) => `${side}|${batchId}|${taskId}`;

// 泳道批次登记（2026-10-26 C 独立）：网关只暴露「最新批」，B/C 若共机则 C 批会被 B 批顶出视野 →
// 网页派批时把 batchId 记进所属泳道（a/b/c），C 泳道据此回看「C 最近批」。
// 状态文件=操作台账（非代码非凭据），与 admin-review-state.json 同类。
const LANE_INDEX = path.join(PROJECT_ROOT, 'runner', 'tmp', 'admin-lane-index.json');
function laneIndexRead() { try { return JSON.parse(fs.readFileSync(LANE_INDEX, 'utf8')); } catch { return {}; } }
function laneIndexAdd(lane, batchId) {
  const j = laneIndexRead();
  const arr = j[lane] = j[lane] || [];
  if (!arr.includes(batchId)) { arr.unshift(batchId); j[lane] = arr.slice(0, 20); }
  fs.mkdirSync(path.dirname(LANE_INDEX), { recursive: true });
  atomicWriteJson(LANE_INDEX, j);
  return j[lane];
}

async function reviewOverview() {
  const h = await healthAll();
  const state = reviewStateRead();
  // 成功索引①：本机全部批次文件（A 机文件在本机；B 机文件在机器1 本机不可见 → 走台账兜底）
  const successIdx = {};   // book|acc|chain → {batchId, at, strategyId}
  const dir = path.join(PROJECT_ROOT, 'runner', 'tmp');
  try {
    for (const f of fs.readdirSync(dir).filter(x => /^gw-tasks-.*\.json$/.test(x))) {
      let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      for (const t of (j.tasks || [])) {
        if (t.state !== 'success') continue;
        const k = [t.bookName, t.account || 'A', t.chain || ''].join('\u0000');
        const at = t.finishedAt || '';
        if (!successIdx[k] || at > successIdx[k].at) successIdx[k] = { batchId: j.batchId, at, strategyId: (t.l4 && t.l4.strategyId) || '' };
      }
    }
  } catch {}
  // 成功索引②：策略台账 book|acc → 最新策略
  const ledgerIdx = {};
  try {
    const lg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'runner', 'cl-strategy-ledger.json'), 'utf8'));
    for (const s of (lg.strategies || [])) {
      const k = [s.book || '', s.account || 'A'].join('\u0000');
      if (!ledgerIdx[k] || String(s.createdAt || '') > ledgerIdx[k].at) ledgerIdx[k] = { strategyId: s.strategyId, at: String(s.createdAt || '') };
    }
  } catch {}

  // 泳道归属：账号C → 泳道 c；其余按物理侧归（A 机→a、B 机→b）
  const laneOf = (side, account) => (String(account || 'A') === 'C' ? 'c' : (side === 'a' ? 'a' : 'b'));
  const fetchBatch = async (side, bid) => {
    try {
      const r = await fetch(`${GW[side]}/task/batch-summary?batchId=${encodeURIComponent(bid)}&full=1`, {
        headers: { Authorization: `Bearer ${tokFor(side)}` }, signal: AbortSignal.timeout(15000),
      });
      if (r.ok) { const p = await r.json(); if (p && Array.isArray(p.tasks)) return p; }
    } catch {}
    return null;
  };

  // ① 每个物理网关取「最新批」，按账号拆进各自泳道（B/C 共机时一次抓取、两条泳道各看各的）
  const laneTasks = {};   // lane → {batchId, side, tasks[]}
  const seenUrl = new Set();
  for (const side of LANES) {
    const g = h[side];
    if (!g || !g.up || seenUrl.has(g.url)) continue;
    seenUrl.add(g.url);
    const bid = g.batch && g.batch.batchId;
    if (!bid) continue;
    const pkt = await fetchBatch(side, bid);
    if (!pkt) continue;
    for (const t of pkt.tasks) {
      const lane = laneOf(side, t.account);
      if (!laneTasks[lane]) laneTasks[lane] = { batchId: bid, side, tasks: [] };
      laneTasks[lane].tasks.push(t);
    }
  }
  // ② C 泳道兜底：最新批不是 C 批时，回看网页登记过的最近一个 C 批（只取一个，与「最近批」语义一致）
  if (!laneTasks.c) {
    for (const bid of (laneIndexRead().c || []).filter(Boolean)) {
      if (Object.values(laneTasks).some(x => x.batchId === bid)) continue;
      const side = h.c && h.c.up ? 'c' : (h.b && h.b.up ? 'b' : null);
      if (!side) break;
      const pkt = await fetchBatch(side, bid);
      if (!pkt) continue;
      const cTasks = pkt.tasks.filter(t => String(t.account || 'A') === 'C');
      if (cTasks.length) laneTasks.c = { batchId: bid, side, tasks: cTasks };
      break;
    }
  }

  const items = [];
  const latest = {}; // 每条泳道最近批的账号/状态分布（首页网关卡底部「账号分布」数据源）
  for (const lane of LANES) {
    const L = laneTasks[lane];
    if (!L) continue;
    const accs = {}, states = {};
    for (const t of L.tasks) {
      const a = t.account || 'A';
      accs[a] = (accs[a] || 0) + 1;
      states[t.state] = (states[t.state] || 0) + 1;
    }
    latest[lane] = { batchId: L.batchId, total: L.tasks.length, accounts: accs, states };
    for (const t of L.tasks) {
      if (t.state !== 'failed') continue;
      const chain = t.chain || '';
      const succ = successIdx[[t.bookName, t.account || 'A', chain].join('\u0000')];
      const lg = ledgerIdx[[t.bookName, t.account || 'A'].join('\u0000')];
      let cover = null;
      if (succ) cover = { by: 'earlier-batch', ref: succ.batchId, at: succ.at, strategyId: succ.strategyId };
      else if (lg) cover = { by: 'ledger', ref: lg.strategyId, at: lg.at };
      const key = reviewKey(lane, L.batchId, t.taskId);
      items.push({
        side: lane, batchId: L.batchId, taskId: t.taskId, bookName: t.bookName, account: t.account || 'A', chain,
        phase: t.phase || '', errorMsg: String(t.errorMsg || ''), finishedAt: t.finishedAt || '',
        cover, dismissed: state[key] || null, key,
      });
    }
  }
  return {
    ok: true, at: new Date().toISOString(),
    sharedBC: bcShared(), gwUrls: GW,
    latest,
    pending: items.filter(x => !x.cover && !x.dismissed),
    autoCov: items.filter(x => x.cover && !x.dismissed),
    dismissed: items.filter(x => x.dismissed),
    rule: '自动销账=同书同账号同链已 success（扫本机全批次文件）或 台账有该书策略；兜底=网页「已处理」（可撤销）。泳道 a=账号A / b=账号B / c=账号C',
    limit: 'B、C 机批次文件在对端本机不可扫 → 该两泳道失败只走台账兜底判定；跨机更早成功可能不自动销账，需手工已处理；C 泳道「最近批」=网关最新批里的 C 任务，或网页登记过的最近一个 C 批',
  };
}

// ── /api/nb/status：智擎 NB 监测台账读取（本机只读 logs/cl-oc-nb-watch.jsonl）────────
//   数据源头=跑手 10s/轮写台账；本接口只解析呈现，不触发任何监测动作。
const NB_LOG = path.join(PROJECT_ROOT, 'logs', 'cl-oc-nb-watch.jsonl');

// ── 双机台账合并（2026-10-28 作者令「合并！」）────────────────────────────────
//   双机热备（Mac + 电脑D）各写各的台账 → 网页一次看全双机全部暂停记录。三个开关按机器配：
//   · CL_NB_PEER_SSH  = 'user@host:远端台账路径' → ssh 拉对端台账（Mac→D，用现有 wsl_runner key，10s 缓存异步刷新）
//   · CL_NB_PEER_FILE = '本机镜像路径'           → 读对端推来的镜像（D 侧读 Mac 每 30s 推的 peer-mac 文件）
//   · CL_NB_PEER_PUSH = 'user@host:远端镜像路径' → 每 30s 把本机台账推给对端（尽力而为，失败静默不打断）
//   对端不可达 = 降级只读本机（peer.err 带原因），绝不阻断 10s 轮询。
const NB_PEER_SSH = process.env.CL_NB_PEER_SSH || '';
const NB_PEER_FILE = process.env.CL_NB_PEER_FILE || '';
const NB_PEER_PUSH = process.env.CL_NB_PEER_PUSH || '';
const NB_SSH_KEY = path.join(os.homedir(), '.ssh', 'wsl_runner_ed25519');
//   · 2026-11-03 方案2（作者裁决）：ssh 只拉台账【尾部窗口】——原 `cat` 全量在对端台账涨到 11.6MB 后
//     撞 maxBuffer（stdout maxBuffer length exceeded）→ 拉取持续失败、网页卡死旧快照误报 alive:false。
//     tail 输出恒 ≤ 窗口值，maxBuffer=窗口+1MB 永不撞；窗口头截断的半行由 parseNbLedger 跳过。
//     缺省 16MB > 当前全量（11.6MB，约 3MB/天增速）→ KPI 不回退，台账超窗后自动滑动。
const NB_PEER_TAIL = Number(process.env.CL_NB_PEER_TAIL || 16 << 20);

function parseNbLedger(text) {
  const out = [];
  for (const l of String(text).split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { /* 半行跳过 */ }
  }
  return out.slice(-50000); // 放宽窗口（2026-10-28：4000 行会把老暂停记录挤出 → KPI 少算；跑手侧已配合台账压缩限长）
}

let peerCache = { at: 0, recs: [], err: null, busy: false };
function peerRecs() {
  if (!NB_PEER_SSH && !NB_PEER_FILE) return peerCache;              // 未配置 = 只读本机
  const now = Date.now();
  if (peerCache.busy || (peerCache.at && now - peerCache.at < 10000)) return peerCache; // 10s 缓存
  peerCache.busy = true;
  const done = (recs, err) => { peerCache = { at: Date.now(), recs: recs || [], err, busy: false }; };
  if (NB_PEER_FILE) {                                              // 本地镜像：同步读（微秒级）
    try { done(parseNbLedger(fs.readFileSync(NB_PEER_FILE, 'utf8')), null); }
    catch (e) { done([], '镜像缺失/不可读: ' + (e.code || e.message)); }
    return peerCache;
  }
  const i = NB_PEER_SSH.indexOf(':');                               // ssh 拉对端：异步 10s 上限（2026-11-03 窗口传输放宽），期间用旧数据
  execFile('ssh', ['-i', NB_SSH_KEY, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3',
    '-o', 'StrictHostKeyChecking=accept-new', NB_PEER_SSH.slice(0, i),
    `tail -c ${NB_PEER_TAIL} ${NB_PEER_SSH.slice(i + 1)}`], { timeout: 10000, maxBuffer: NB_PEER_TAIL + (1 << 20) }, (e, stdout) => {
    if (e) done(peerCache.recs, 'ssh 对端失败: ' + String(e.message).slice(0, 120));
    else done(parseNbLedger(stdout), null);
  });
  return peerCache;
}

if (NB_PEER_PUSH) {                                                 // 定时把本机台账推给对端（供对端页面合并）
  const i = NB_PEER_PUSH.indexOf(':');
  const pushTarget = NB_PEER_PUSH.slice(0, i), pushDest = NB_PEER_PUSH.slice(i + 1);
  const doPush = () => execFile('scp', ['-i', NB_SSH_KEY, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=3',
    '-q', NB_LOG, `${pushTarget}:${pushDest}`], { timeout: 8000 }, () => {});
  doPush();
  setInterval(doPush, 30000);
}

function nbStatus() {
  let lines = [];
  try { lines = fs.readFileSync(NB_LOG, 'utf8').split('\n').filter(Boolean).slice(-50000); } // 同 peer 窗口放宽（2026-10-28 KPI 少算修）
  catch { return { ok: false, error: '台账不存在（跑手未跑过？）', file: 'logs/cl-oc-nb-watch.jsonl' }; }
  const local = [];
  for (const l of lines) { try { const r = JSON.parse(l); r.src = '本机'; local.push(r); } catch { /* 半行跳过 */ } }
  const pr = peerRecs();
  const seen = new Set();
  const recs = [];
  for (const r of local.concat(pr.recs.map(r2 => Object.assign({}, r2, { src: '对端' })))) {
    const k = r.ts + '|' + r.event + '|' + (r.batch_id || '') + '|' + (r.ids || []).join(',');
    if (seen.has(k)) continue;                                      // 同记录去重（镜像回环等场景）
    seen.add(k);
    recs.push(r);
  }
  recs.sort((a, b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0));
  const watches = recs.filter(r => r.event === 'watch');
  const pauseRecs = recs.filter(r => r.event === 'pause_ok' || r.event === 'pause_dry' || r.event === 'pause_repair');
  const verifies = recs.filter(r => r.event === 'verify');   // Mac 核验档产物（2026-10-28 双机分工）
  const errors = recs.filter(r => ['round_error', 'pause_fail', 'ensure_port_failed', 'relaunch_login_failed'].includes(r.event));
  const starts = recs.filter(r => r.event === 'start');
  const lastStart = starts[starts.length - 1] || null;
  const lastWatch = watches[watches.length - 1] || null;
  const lastVerify = verifies[verifies.length - 1] || null;   // 最新核验结论（Mac 核验档）
  const lastTs = lastWatch ? Date.parse(lastWatch.ts) : (lastStart ? Date.parse(lastStart.ts) : 0);
  const now = Date.now();
  const pausedIds = new Set(); // 按项目 id 去重：双机各记一笔 + 跑手重启后重发，KPI=真实项目数
  for (const p of pauseRecs) if (p.event === 'pause_ok') for (const id of (p.ids || [])) pausedIds.add(String(id));
  const pausedTotal = pausedIds.size;
  return {
    ok: true,
    alive: !!lastTs && (now - lastTs) < 90000,          // 90s 内有 watch = 跑手活着（阈值 > 间隔30s 两轮）
    ageSec: lastTs ? Math.round((now - lastTs) / 1000) : null,
    threshold: lastStart && lastStart.threshold != null ? lastStart.threshold : 8,  // 2026-11-02 作者令阈值=8（原 6 作废）
    prefix: (lastStart && lastStart.prefix) || 'NB',
    // 2026-11-03 单真源：账户明细 [{nick, advid}]；2026-11-09 客户自助改版 → **以配置文件为准**（与跑手同一份，
    //   跑手热加载下一轮必生效）——原「优先 start 事件」会让网页加的号等跑手重启才出 tab；配置缺失时 nbAccountDetails
    //   自带缺省兜底，网页不空白。加减号零改网页。
    accounts: nbAccountDetails(),
    cfg_src: (lastStart && lastStart.cfg_src) || 'file',
    intervalS: (lastStart && lastStart.interval_s) || 30,
    dry: !!(lastStart && lastStart.dry),
    role: (lastStart && lastStart.role) || 'watch',   // 本台账属主角色：verify=核验机(Mac)／watch=暂停机(D)
    port: (lastStart && lastStart.port) || 9248,
    last: lastWatch,
    // Mac 核验档结论（2026-10-28 作者令「网页标出核验」）：最新一条 verify 事件 + 新鲜度
    verify: lastVerify ? {
      ts: lastVerify.ts, round: lastVerify.round, mode: lastVerify.mode || '双源',
      hit: lastVerify.hit || 0, ok: lastVerify.ok || 0, fail: lastVerify.fail || 0,
      failNames: lastVerify.failNames || [], ocErr: lastVerify.oc_err || null,
      freshSec: Math.round((now - (Date.parse(lastVerify.ts) || 0)) / 1000),
      online: (now - (Date.parse(lastVerify.ts) || 0)) < 180000,
    } : null,
    trend: watches.slice(-30).map(w => ({ ts: w.ts, round: w.round, total: w.total, hit: w.hit, live: w.live, src: w.src })),
    pauses: pauseRecs.slice(-100).reverse().map(p => ({
      ts: p.ts, event: p.event, round: p.round, batch_id: p.batch_id || null, names: p.names || [], src: p.src || '本机',
      via: p.via || null,   // pause_ok 的触发来源：mac-verify=Mac核验在线档／self=Mac离线自核
      acc: p.acc || null,   // 2026-11-03 七改：本次暂停所属账户（多账户并存；老记录无此字段=null）
    })),
    errors: errors.slice(-10).reverse(),
    peer: {
      mode: NB_PEER_SSH ? 'ssh' : (NB_PEER_FILE ? 'file' : 'off'),
      ok: !pr.err, err: pr.err || null, recs: pr.recs.length,
      at: pr.at ? new Date(pr.at).toISOString() : null,
    },
    stats: {
      rounds: watches.length,
      pausedTotal,
      lastRound: lastWatch ? lastWatch.round : null,
      since: starts.length ? starts[0].ts : null,
      lastStartTs: lastStart ? lastStart.ts : null,
    },
    file: 'logs/cl-oc-nb-watch.jsonl',
    at: new Date().toISOString(),
  };
}

// ── /api/nb/live：创量官方 API 现场查【标准版】NB 明细（只读 getList，零写入）〔2026-10-31〕──────
//   2026-10-31 作者令「换内核 → 走官方 api 调创量侧标准版数据，账户=六月传媒科技-旧版超超小-88」：
//   2026-11-02 作者令换账户 → 现监测「六月传媒科技-旧版抖汐NB-10」（巨量 aadvid 1880479582611786）：
//   2026-11-03 作者令「多加一个账号 六月传媒科技-旧版抖汐NB-40 id：1880479615505418」→ **双账户并存**（逗号分隔，与跑手同口径）：
//   原 CDP 9248 会话路（智擎 OcProjectPanel + 浏览器内 axios）随内核更换退役 → 改 aigw.mobgi.com 直调
//   （契约同 cl-ad skill / 跑手 runner/cl-nb-api-watch.mjs），零浏览器依赖：端口、登录态、内核更换
//   都不再影响本页。返回形状对前端零改动。
const NB_CL_API = process.env.CL_NB_API_BASE || 'https://aigw.mobgi.com';
const NB_TOKEN_PATH = process.env.CL_TOKEN_PATH || path.join(os.homedir(), '.chuangliang_ad', 'token.json');
// 2026-11-03 单真源改造：账户列表改读 **`runner/nb-accounts.json`（与跑手同一份）**——
//   旧做法是 admin.mjs 与跑手各存一份缺省值，漏改一处 = 「网页看A、跑手看B」；现两端同源，加减账号只改一个文件。
//   优先级同跑手：env CL_NB_ACC_NAME 覆盖 > 配置文件 > 内置双账户缺省（文件缺失/坏时同口径兜底）。
const NB_ACCOUNTS_FILE = process.env.CL_NB_ACCOUNTS || path.join(PROJECT_ROOT, 'runner', 'nb-accounts.json');
const NB_FALLBACK = [
  { nick: '六月传媒科技-旧版抖汐NB-10', advid: '1880479582611786' },
  { nick: '六月传媒科技-旧版抖汐NB-40', advid: '1880479615505418' },
];
function nbAccountDetails() {                 // → [{nick, advid}]：解析与网页动态渲染共用
  const envNames = (process.env.CL_NB_ACC_NAME || '').split(',').map(s => s.trim()).filter(Boolean);
  if (envNames.length) {
    const vids = (process.env.CL_NB_OC_ADVID || '').split(',').map(s => s.trim()).filter(Boolean);
    return envNames.map((nick, i) => ({ nick, advid: vids[i] || '' }));
  }
  try {
    const j = JSON.parse(fs.readFileSync(NB_ACCOUNTS_FILE, 'utf8'));
    if (Array.isArray(j && j.accounts)) {
      // 2026-11-09 C 侧自助加号：文件在且 accounts 是数组 → **如实回它**（哪怕空=空档待加号），
      //   不回落内置缺省（否则 C 页会显示 A/B 的六月账户=错账户）；仅文件缺失/坏才走内置兜底
      return j.accounts
        .filter(a => a && a.nick && a.enabled !== false)
        .map(a => ({ nick: String(a.nick).trim(), advid: String(a.advid || '').trim() }));
    }
  } catch { /* 缺失/坏 → 走内置缺省（同跑手口径，网页不因配置文件缺失而空白） */ }
  return NB_FALLBACK.map(a => Object.assign({}, a));
}
const nbAccountsCfg = () => nbAccountDetails().map(a => a.nick);
const NB_MAX_PAGES = +(process.env.CL_NB_LIVE_PAGES || 10);

function nbClToken() {
  try { const t = JSON.parse(fs.readFileSync(NB_TOKEN_PATH, 'utf8')); return t && t.access_token && t.product_ver != null ? t : null; } catch { return null; }
}
function nbClRid() {
  const now = new Date();
  const ts = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((v, i) => (i === 0 ? String(v) : String(v).padStart(2, '0'))).join('');
  return ts + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}
async function nbClPost(p, body) {
  const t = nbClToken();
  if (!t) throw new Error(`API Key 缺失（${NB_TOKEN_PATH}）→ 跑 cl-ad skill 的 login save-key 补`);
  if (String(t.product_ver) !== '0') throw new Error(`产品版本非标准版（product_ver=${t.product_ver}），本页只监测标准版`);
  let res;
  try {
    res = await fetch(NB_CL_API + p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=utf-8', Authorization: `Bearer ${t.access_token}`, 'ff-request-id': nbClRid(), clProductVer: String(t.product_ver) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
  } catch (e) { throw new Error(`网络请求失败: ${e.message}`); }
  if (res.status === 401 || res.status === 403) throw new Error('API Key 已失效（401/403）→ 重新获取后 login save-key');
  let data; try { data = await res.json(); } catch { throw new Error(`服务端返回异常(HTTP ${res.status})，非 JSON`); }
  return data;
}
const nbBjDate = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);  // 北京日期（UTC 0~8 点会错一天）

let nbAccCache = { at: 0, accs: null };
async function nbResolveAccs() {                    // 逐个昵称精确命中唯一账户；命中≠1 **不猜也不整页报错**（2026-11-09 客户自助档）
  const now = Date.now();
  if (nbAccCache.accs && now - nbAccCache.at < 600000) return nbAccCache.accs;
  const today = nbBjDate();
  const rows = [];
  for (let page = 1; page <= 10; page++) {
    const data = await nbClPost('/MainPanelReport/AccountReport/getReport', {
      data_type: 'list', media_type: 'toutiao_upgrade',
      conditions: { owner_user_id: [], cl_app_id: [], company: [], media_project_id: [], admin_project_id: '', auto_fix_reject_material_status: '' },
      sort_field: 'stat_cost', sort_direction: 'desc',
      base_infos: ['advertiser_id', 'advertiser_nick', 'company'], page, page_size: 200,
      start_date: today, end_date: today, kpis: [],
    });
    if (data.code !== 0 || !data.data) throw new Error(`账户报表查询失败: ${data.message || data.code}`);
    const list = data.data.list || []; rows.push(...list);
    if (rows.length >= Number(data.data.page_info?.total_count ?? 0) || !list.length) break;
  }
  const out = [], missing = [];
  for (const name of nbAccountsCfg()) {
    const hits = rows.filter(r => String(r.advertiser_nick || '').trim() === name);
    if (hits.length !== 1) { missing.push(name); continue; }   // 客户账号常见不在创量报表 → 归 missing，由巨量快照补行（禁猜照旧：不认领、不乱配）
    out.push({ nick: hits[0].advertiser_nick, media: String(hits[0].media_account_id), company: hits[0].company || '' });
  }
  nbAccCache = { at: now, accs: { accs: out, missing } };
  return nbAccCache.accs;
}

// ── 明细快照读取（2026-11-05 作者批准「NB 实时明细改从巨量拉」）──────────────────────
//   B 机 ONLY_OC 无创量 token → nbLive() 先探 token，缺失则读跑手每轮原子写的 logs/nb-oc-live.json，
//   按创量 API 同形状返回（前端过滤/渲染零改动）。A 机有 token → 走原 API 路，行为逐字节不变。
//   返回形状多一个 src:'oc-snapshot'（网页只用来把副标题改诚实，其余字段忽略）。
const NB_SNAP_PATH = process.env.CL_NB_SNAP || path.join(PROJECT_ROOT, 'logs', 'nb-oc-live.json');
function nbLiveFromSnapshot(threshold, prefix, note) {
  let snap;
  try { snap = JSON.parse(fs.readFileSync(NB_SNAP_PATH, 'utf8')); }
  catch (e) { return { ok: false, error: `巨量快照不存在或损坏（跑手未跑过？${NB_SNAP_PATH}）` + (note ? `｜降级原因：${note}` : '') }; }
  if (!Array.isArray(snap.rows)) return { ok: false, error: '巨量快照格式异常（缺 rows）' };
  const rows = snap.rows.map(x => ({
    id: String(x.id || ''), name: String(x.name || ''), cost: Number(x.cost) || 0,
    adv: String(x.adv || ''), live: !!x.live, sft: '', sct: String(x.sct || ''), update: '',
  }));
  const over = rows.filter(x => x.cost > threshold);
  const near = rows.filter(x => x.cost <= threshold);
  const ageSec = snap.at ? Math.round((Date.now() - Date.parse(snap.at)) / 1000) : null;
  return {
    ok: true, src: 'oc-snapshot', threshold, prefix,
    total: Number(snap.total) || 0, count: rows.length,
    overCount: over.length, nearCount: near.length,
    nearLive: near.filter(x => x.live).length,
    liveCount: rows.filter(x => x.live).length,
    overLive: over.filter(x => x.live).length,
    truncated: false,
    acc: (snap.accs || []).join(','), accs: snap.accs || [], media: '',
    accTotal: snap.accTotal || null,                 // 分账户 NB 项目总数（跑手快照带；老快照无 → null，网页显 —）
    rows: rows.slice(0, 500),
    at: snap.at || null, ageSec,                                     // at=数据真实取数时间（网页「查于」显示它；跑手挂了会如实变旧）
    written: snap.written || null,
    note: note || null,                                             // 2026-11-09：降级原因（纯追加字段，前端忽略）
  };
}

async function nbLive() {
  const st = nbStatus();
  const threshold = st.ok ? st.threshold : 8;   // 2026-11-02 作者令阈值=8
  const prefix = st.ok ? st.prefix : 'NB';
  if (!nbClToken()) return nbLiveFromSnapshot(threshold, prefix);   // 2026-11-05：无 token（B 机）→ 巨量快照档；有 token 走下方原路零改动
  let accs, missing = [];
  try { ({ accs, missing } = await nbResolveAccs()); }   // 2026-11-03 七改多账户；2026-11-09 客户档：创量未命中 → missing（快照补行）
  catch (e) { return nbLiveFromSnapshot(threshold, prefix, String(e.message || e)); }   // 2026-11-09：报表查询失败 → 降级巨量快照（原整页报错对客户不友好）
  const today = nbBjDate();
  const rows = [];
  let total = 0;
  const accTotal = {};                           // 分账户 NB 项目总数（含 0 消耗；网页账号看板「项目总数」用）
  try {
    for (const acc of accs) {                    // 逐账户查（行带 adv，明细表「账户」列直接可用；串户硬闸在内层）
      accTotal[acc.nick] = 0;
      for (let page = 1; page <= NB_MAX_PAGES; page++) {
        const data = await nbClPost('/Toutiao/Project/getList', {
          conditions: JSON.stringify({
            search_field: 'project_name', search_keyword: '',
            cl_project_id: [], cl_app_id: [], user_id: [], media_account_id: [acc.media],
            companys: [], landing_type: '', delivery_mode: '', status_first: '',
            external_action: [], deep_external_action: [], deep_bid_type: [], ad_type: '',
            star_delivery_type: '', star_task_id: '', app_type: '', search_type: 'like',
            combinatorial_id: '', status: '', status_second: '', material_id: [],
            cdt_start_date: today.slice(0, 4) + '-01-01 00:00:00', cdt_end_date: today + ' 23:59:59',
          }),
          start_date: today, end_date: today, page, page_size: 200,
          sort_field: 'stat_cost', sort_direction: 'desc', data_type: 'list',
          select_kpi_fields: ['stat_cost', 'budget', 'company', 'status', 'user_name', 'project_create_time', 'advertiser_nick'],
        });
        if (data.code !== 0 || !data.data) return { ok: false, error: (data.message || '查询失败') + ' code=' + data.code, code: data.code };
        const list = data.data.list || [];
        total += Number(data.data.page_info?.total_count ?? list.length);
        for (const x of list) {
          const name = String(x.project_name || '');
          if (!name.startsWith(prefix)) continue;
          if (String(x.advertiser_nick || '') && String(x.advertiser_nick) !== acc.nick) continue;   // 串户硬闸
          accTotal[acc.nick]++;                    // 命中前缀即计数（0 消耗也计）→ 该账户 NB 项目总数
          const cost = Number(x.stat_cost || 0);
          if (cost <= 0) continue;                          // 明细只列「有消耗」的（0 消耗不进表）
          rows.push({
            id: String(x.project_id || ''), name, cost, adv: String(x.advertiser_nick || ''),
            live: x.status_first === 'PROJECT_STATUS_ENABLE',   // 在投=后台主状态列「启用中」
            sft: String(x.status_first_text || x.status_text || ''), sct: String(x.status_second_text || ''),
            update: String(x.modify_time || ''),
          });
        }
        if (!list.length) break;
        if (Number((list[list.length - 1] || {}).stat_cost || 0) <= 0) break;   // 降序页尾 <=0 → 后面全 0
      }
    }
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
  // 2026-11-09 客户档：创量未命中的账户（missing）从巨量快照补行（跑手快照含全部腿、行带 adv 归属）→ 网页一表看全
  const ocOnlyAccs = missing.slice();
  if (missing.length) {
    const mset = new Set(missing);
    let snap = null;
    try { snap = JSON.parse(fs.readFileSync(NB_SNAP_PATH, 'utf8')); } catch { /* 快照缺失 → 该批账户本轮无行（不编造） */ }
    const saccTotal = (snap && snap.accTotal) || {};
    for (const x of ((snap && Array.isArray(snap.rows)) ? snap.rows : [])) {
      const adv = String(x.adv || '');
      if (!mset.has(adv)) continue;
      if (accTotal[adv] == null) accTotal[adv] = Number(saccTotal[adv]) || 0;
      const cost = Number(x.cost) || 0;
      if (cost <= 0) continue;
      rows.push({ id: String(x.id || ''), name: String(x.name || ''), cost, adv, live: !!x.live, sft: '', sct: String(x.sct || ''), update: '' });
    }
    for (const n of missing) if (accTotal[n] == null) accTotal[n] = Number(saccTotal[n]) || 0;
  }
  const over = rows.filter(x => x.cost > threshold);
  const near = rows.filter(x => x.cost <= threshold);
  return {
    ok: true, threshold, prefix, total, count: rows.length,
    overCount: over.length, nearCount: near.length,
    nearLive: near.filter(x => x.live).length,
    liveCount: rows.filter(x => x.live).length,
    overLive: over.filter(x => x.live).length,
    truncated: rows.length >= accs.length * NB_MAX_PAGES * 200,   // 七改：多账户上限=账户数×单账户页上限
    acc: accs.map(a => a.nick).concat(ocOnlyAccs).join(','), accs: accs.map(a => a.nick).concat(ocOnlyAccs), media: accs.map(a => a.media).join(','),
    ocOnly: ocOnlyAccs,                                             // 2026-11-09：巨量单源账户清单（前端副标题用；纯追加字段）
    accTotal,
    rows: rows.slice(0, 500),
    at: new Date().toISOString(),
  };
}

// ── /api/nb/acc-list|acc-add|acc-set|acc-del：客户自助加监测账号（2026-11-09 作者令「NB watch 给客户用，自己输账号就能监测」）──
//   写真源 runner/nb-accounts.json（与跑手同一份）→ 跑手热加载下一轮自动开测，免重启；nick+advid 同条记录=显式配对。
//   轻量口令：env NB_ADD_KEY 非空 → 写操作须带同值 key（网页 localStorage 记一次）；未设=不校验（内网可信档）。
//   纪律：幂等（同 nick+advid 重复加=零动作成功）；冲突（同 nick 或同 advid 值不同）=409 停下禁覆盖；真源缺失/损坏=停问禁自建。
const NB_ADD_KEY = process.env.NB_ADD_KEY || '';
function nbKeyOk(body) { return !NB_ADD_KEY || String((body && body.key) || '') === NB_ADD_KEY; }
function nbAccountsRaw() {
  try {
    const txt = fs.readFileSync(NB_ACCOUNTS_FILE, 'utf8');
    const j = JSON.parse(txt);
    if (!j || !Array.isArray(j.accounts)) return null;
    return { txt, j };
  } catch { return null; }
}
function nbAccountsSave(raw, accounts) {   // 只重写 accounts 数组块（一行一记录），其余键一字不动；原子落盘 + 回读硬校验
  const txt = raw.txt;
  const k = txt.indexOf('"accounts"');
  const i = k < 0 ? -1 : txt.indexOf('[', k);
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let p = i; p >= 0 && p < txt.length; p++) {
    const c = txt[p];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = p; break; } }
  }
  if (i < 0 || end < 0) throw new Error('"accounts" 数组未闭合');
  const inner = accounts.map(a => `    { "nick": ${JSON.stringify(a.nick)}, "advid": ${JSON.stringify(a.advid)}, "enabled": ${a.enabled !== false} }`).join(',\n');
  const out = txt.slice(0, i + 1) + (inner ? '\n' + inner + '\n  ' : '') + txt.slice(end);   // 空数组保持 `[]` 原样（字节级幂等）
  JSON.parse(out);                                     // 回读硬校验：坏 JSON 一个字节都不落盘
  const tmp = NB_ACCOUNTS_FILE + '.nbweb.tmp';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, NB_ACCOUNTS_FILE);
  return out;
}
function nbAccList() {
  const raw = nbAccountsRaw();
  const base = { ok: true, file: path.basename(NB_ACCOUNTS_FILE), keyRequired: !!NB_ADD_KEY };
  if (!raw) return Object.assign(base, { accounts: [], missing: true });
  return Object.assign(base, {
    missing: false,
    accounts: raw.j.accounts.filter(a => a && a.nick).map(a => ({ nick: String(a.nick).trim(), advid: String(a.advid || '').trim(), enabled: a.enabled !== false })),
  });
}
function nbAccNorm(body) {
  const nick = String((body && body.nick) || '').trim();
  const advid = String((body && body.advid) || '').trim();
  const hasCtrl = Array.from(nick).some(ch => ch.charCodeAt(0) < 32);
  if (!nick || nick.length > 60 || hasCtrl) return { error: 'bad-nick', detail: '账户昵称必填（≤60 字，不含控制字符）', status: 400 };
  if (!/^[0-9]{16,19}$/.test(advid)) return { error: 'bad-advid', detail: '巨量 aadvid 须为 16~19 位数字', status: 400 };
  return { nick, advid };
}
function nbAccAdd(body) {
  const v = nbAccNorm(body);
  if (v.error) return Object.assign({ ok: false }, v);
  const raw = nbAccountsRaw();
  if (!raw) return { ok: false, error: 'accounts-file-missing', status: 409, detail: `真源缺失/损坏（${NB_ACCOUNTS_FILE}）→ 停问作者，禁自建` };
  const list = raw.j.accounts.filter(a => a && a.nick);
  const byNick = list.find(a => String(a.nick).trim() === v.nick);
  const byAdvid = list.find(a => String(a.advid || '').trim() === v.advid);
  if (byNick && byNick === byAdvid) return { ok: true, noop: true, count: list.length, detail: '已存在（幂等零动作）；要停/启用请用列表开关' };
  if (byNick) return { ok: false, error: 'conflict-nick', status: 409, detail: `昵称已被占用（现绑 aadvid ${byNick.advid}）→ 禁覆盖` };
  if (byAdvid) return { ok: false, error: 'conflict-advid', status: 409, detail: `aadvid 已被占用（现绑昵称「${byAdvid.nick}」）→ 禁覆盖` };
  list.push({ nick: v.nick, advid: v.advid, enabled: true });
  try { nbAccountsSave(raw, list); } catch (e) { return { ok: false, error: 'write-failed', status: 500, detail: String(e.message || e) }; }
  return { ok: true, added: { nick: v.nick, advid: v.advid }, count: list.length };
}
function nbAccSet(body, del) {
  const v = nbAccNorm(body);
  if (v.error) return Object.assign({ ok: false }, v);
  const raw = nbAccountsRaw();
  if (!raw) return { ok: false, error: 'accounts-file-missing', status: 409, detail: '真源缺失/损坏 → 停问作者' };
  const list = raw.j.accounts.filter(a => a && a.nick);
  const hit = list.find(a => String(a.nick).trim() === v.nick && String(a.advid || '').trim() === v.advid);
  if (!hit) return { ok: false, error: 'not-found', status: 409, detail: '无此 nick+advid 记录（防误改：须整对精确命中）' };
  const next = del
    ? list.filter(a => a !== hit)
    : list.map(a => (a === hit ? Object.assign({}, a, { enabled: body.enabled !== false }) : a));
  try { nbAccountsSave(raw, next); } catch (e) { return { ok: false, error: 'write-failed', status: 500, detail: String(e.message || e) }; }
  return { ok: true, changed: { nick: v.nick, advid: v.advid, enabled: del ? null : body.enabled !== false }, count: next.length };
}

// ── 静态：runner/admin/ ────────────────────────────────────────────
function serveStatic(req, res, pathname) {
  let name = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  try { name = decodeURIComponent(name); } catch { /* 保留原值 */ }
  const abs = path.resolve(ADMIN_DIR, name || 'index.html');
  const within = abs === ADMIN_DIR || abs.startsWith(ADMIN_DIR + path.sep);
  if (within && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    return send(res, 200, fs.readFileSync(abs), MIME[path.extname(abs).toLowerCase()] || 'text/plain; charset=utf-8');
  }
  // 兼容：panel 老页并入工具台（/panel/first.html → runner/panel/first.html）
  if (name.startsWith('panel/')) {
    const pabs = path.resolve(HERE, name);
    if (pabs.startsWith(HERE + path.sep) && fs.existsSync(pabs) && fs.statSync(pabs).isFile()) {
      return send(res, 200, fs.readFileSync(pabs), MIME[path.extname(pabs).toLowerCase()] || 'text/plain; charset=utf-8');
    }
  }
  return send(res, 404, 'not found');
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = u.pathname;
  try {
    if (p === '/api/health/all' && req.method === 'GET') return sendJson(res, 200, await healthAll());
    if (p === '/api/ports' && req.method === 'GET') return sendJson(res, 200, await probeAllPorts());
    if (p.startsWith('/api/gw/')) {
      const rest = p.slice('/api/gw/'.length);
      const side = rest.split('/')[0];
      // 2026-10-26 修：原只传 pathname，`?batchId=…&full=1` 整段丢失 → 网关回 batchId-required，
      //   首页待裁决/跑书页轮询/L4 收口全打不通。查询串必须原样透传（u.search）。
      return await proxyGw(req, res, side, rest.slice(side.length) + u.search);
    }
    if (p === '/api/ping') return sendJson(res, 200, { ok: true, port: PORT, role: 'admin' });

    // P3 设置（掩码读写）
    if (p === '/api/settings' && req.method === 'GET') return sendJson(res, 200, settingsList());
    if (p === '/api/settings' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, settingsPatch(body));
    }
    // P3 探针（只读）
    if (p.startsWith('/api/probe/') && req.method === 'POST') {
      return sendJson(res, 200, await runProbe(decodeURIComponent(p.slice('/api/probe/'.length))));
    }
    if (p === '/api/probes' && req.method === 'GET') {
      return sendJson(res, 200, Object.entries(PROBES).map(([id, s]) => ({ id, kind: s.kind, note: s.note })));
    }
    // P4 参数层
    if (p === '/api/params' && req.method === 'GET') return sendJson(res, 200, paramsRead());
    if (p === '/api/params' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, paramsWrite(body));
    }
    // P5 台账/批次
    if (p === '/api/ledger-search' && req.method === 'GET') return sendJson(res, 200, ledgerSearch(u.searchParams.get('q') || ''));
    if (p === '/api/batches' && req.method === 'GET') return sendJson(res, 200, batchListLocal());
    if (p.startsWith('/api/batch/') && req.method === 'GET') return sendJson(res, 200, batchDetailLocal(decodeURIComponent(p.slice('/api/batch/'.length))));
    // P5 日志（只读）
    if (p.startsWith('/api/log/') && req.method === 'GET') return sendJson(res, 200, logTail(decodeURIComponent(p.slice('/api/log/'.length)), +(u.searchParams.get('n') || 120)));
    if (p === '/api/runner-logs' && req.method === 'GET') return sendJson(res, 200, runnerLogs());
    if (p.startsWith('/api/runner-log/') && req.method === 'GET') return sendJson(res, 200, runnerLogView(decodeURIComponent(p.slice('/api/runner-log/'.length))));
    // P5 端口 ensure（只对本机受管口）
    if (p === '/api/port/ensure' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, await portEnsure(body.port));
    }
    // NB 智擎监测（只读：台账解析 + 现场明细查询）
    if (p === '/api/nb/status' && req.method === 'GET') return sendJson(res, 200, nbStatus());
    if (p === '/api/nb/live' && req.method === 'GET') return sendJson(res, 200, await nbLive());
    if (p === '/api/nb/acc-list' && req.method === 'GET') return sendJson(res, 200, nbAccList());
    if ((p === '/api/nb/acc-add' || p === '/api/nb/acc-set' || p === '/api/nb/acc-del') && req.method === 'POST') {
      let body; try { body = JSON.parse(await readBody(req) || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad-json' }); }
      if (!nbKeyOk(body)) return sendJson(res, 401, { ok: false, error: 'key-required', detail: '口令不对（服务端设了 NB_ADD_KEY）' });
      const r = p === '/api/nb/acc-add' ? nbAccAdd(body) : nbAccSet(body, p === '/api/nb/acc-del');
      return sendJson(res, r.status || 200, r);
    }
    // P6.5 待裁决自动销账
    if (p === '/api/review' && req.method === 'GET') return sendJson(res, 200, await reviewOverview());
    if ((p === '/api/review/dismiss' || p === '/api/review/undismiss') && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const side = String(body.side || ''), batchId = String(body.batchId || ''), taskId = String(body.taskId || '');
      if (!/^[abc]$/.test(side) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchId) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(taskId)) {
        return sendJson(res, 400, { error: 'bad-args' });
      }
      const st = reviewStateRead();
      const key = reviewKey(side, batchId, taskId);
      if (p.endsWith('/dismiss')) st[key] = { at: new Date().toISOString(), note: String(body.note || '').slice(0, 200) };
      else delete st[key];
      reviewStateWrite(st);
      return sendJson(res, 200, { ok: true, key, n: Object.keys(st).length });
    }
    // P6.6 泳道批次登记（网页派批时记 batchId→泳道；供 C 泳道在共机/独立两种拓扑下都能看到「C 最近批」）
    if (p === '/api/lanes' && req.method === 'GET') return sendJson(res, 200, { ok: true, lanes: laneIndexRead(), urls: GW, sharedBC: bcShared() });
    if (p === '/api/lane/register' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const side = String(body.side || ''), batchId = String(body.batchId || '');
      if (!/^[abc]$/.test(side) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(batchId)) return sendJson(res, 400, { error: 'bad-args' });
      const list = laneIndexAdd(side, batchId);
      return sendJson(res, 200, { ok: true, lane: side, batchId, list: list.slice(0, 10) });
    }
    // P6 五阶段 ttclip（预演/真跑两步闸）
    if (p === '/api/stage5' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      return sendJson(res, 200, await stage5Run(body));
    }

    if (p.startsWith('/api/')) return sendJson(res, 404, { error: 'api-not-implemented-yet', path: p });
    if (req.method === 'GET') return serveStatic(req, res, p);
    return send(res, 404, 'not found');
  } catch (e) {
    sendJson(res, 500, { error: 'admin-error', detail: String(e && e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`跑书管理端 → http://127.0.0.1:${PORT}（仅本机；网关A=${GW.a} 网关B=${GW.b} 网关C=${GW.c}${bcShared() ? '（暂与B同端点）' : ''} token=${GW_TOKEN ? '已载入' : '缺失'}）`);
});
