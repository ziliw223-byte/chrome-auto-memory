// 零业务写入回归：直接加载跑手函数本体，只替换网络/子进程边界；测试值均为内存 fixture。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { automaticSession } from './account-session-policy.mjs';
import { sessionReusable } from './probe-session-guard.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, 'runner', name), 'utf8');
const panel = read('panel/panel.mjs');
const block = (src, first, last) => { const a=src.indexOf(first),b=src.indexOf(last,a+first.length);assert(a>=0&&b>a,first+' fixture boundary');return src.slice(a,b); };
let checks = 0;
const check = (v, msg) => { assert.ok(v, msg); checks++; };
const calls = [], sessions = new Map(), dead = new Set(), authChecks = [];
const version = 'fixture-session-version';
const context = vm.createContext({
  process: { env: { L1_PROBE_ALLOW: '1' } }, createHash,
  CUSTOMER_PANEL: true, automaticSession, bSetsList: () => [],
  ownsLoginTestProcess: async record => !dead.has(record.port), holdWorkPort() {},
  ACCOUNT_WORK: {getStore: () => ({})}, ACCOUNT_SESSIONS: {load: async key => sessions.get(key)}, retireLegacyAutomatic() {},
  LOGIN_TEST_SESSIONS: sessions, loginTestAlive: async p => !dead.has(p), sessionReusable,
  getCurrentSessionVersion: () => version,
  verifiedLoginTestSession: async record => { authChecks.push(record); return record.authenticated === false ? {ok:false,reason:'account-mismatch'} : {ok:true}; },
  l1Ports: async () => { throw new Error('password-platform probe touched production port'); },
  ensurePortsUp: async () => { throw new Error('password-platform probe launched production Chrome'); },
  paramsProbe: async (plat, env) => { calls.push({ plat, env }); return { recharge: [], callback: [], whoami: 'fixture-identity' }; },
  paramsProbeMiniapp: async (plat, env) => { calls.push({ plat, env }); return { cands: [{ 名: 'fixture-new-app' }], whoami: 'fixture-identity' }; },
  paramsProbeAcct: async (plat, env) => { calls.push({ plat, env }); return []; },
});
const keyFn = block(panel, 'const loginTestKey =', 'const loginTestAlive =');
const keys = block(panel, 'const ACC_SET_PKEY =', 'function probeSpawn(');
const gate = block(read('acc-sets.mjs'), 'export function whoamiGate(', '/** 池校验').replace('export ', '');
const functions = block(panel, 'const AF_LOGIN_PLATS =', '/** 2026-11-16 作者令「在保存档前');
vm.runInContext(keyFn + keys + gate + functions + ';globalThis.api = { accSetProbePlat, accSetProbeMiniapp, accSetProbeAcct, loginTestKey };', context);
const api = context.api;
const opts = { loginAccount: 'fixture-identity', loginPassword: 'fixture-only-password' };
const add = (plat, slot, user, pass, port, account='B') => { const record={port,plat,slot,servedAccount:account,loginAccount:user,identity:'fixture-identity',sessionVersion:version,createdAt:Date.now(),authProof:'a'.repeat(64),authFingerprint:'fixture-identity',authenticated:true};sessions.set(api.loginTestKey(plat,slot,user,pass,account),record);return record; };
for (const [i, plat] of ['七猫', '掌阅', '知乎', '番茄', '宜阅', '边锋'].entries()) {
  check((await api.accSetProbeMiniapp(plat, 'B', opts)).error === 'login-test-required', plat + ': no test session must reject');
  const record = add(plat, '', opts.loginAccount, opts.loginPassword, 41000 + i);
  check((await api.accSetProbeMiniapp(plat, 'B', opts)).ok, plat + ': app discovery');
  check(calls.at(-1).env[{ 七猫: 'QM_PORT', 掌阅: 'GAIA_PORT', 知乎: 'ZH_PORT', 番茄: 'FQ_PORT', 宜阅: 'YY_PORT', 边锋: 'SW_PORT' }[plat]] === String(41000 + i), plat + ': use verified scratch port');
  const firstSession = calls.at(-1).env.L1_PROBE_SESSION;
  check(authChecks.at(-1) === record, plat + ': authenticates exact retained session before probe');
  check((await api.accSetProbeMiniapp(plat, 'A', opts)).error === 'login-test-required', plat + ': account namespace cannot reuse B record');
  const before = calls.length; record.authenticated=false;
  check((await api.accSetProbeMiniapp(plat,'B',opts)).error === 'account-mismatch' && calls.length === before, plat + ': wrong authenticated identity causes zero probe spawn');
  record.authenticated=true;record.sessionVersion='fixture-old-source';
  check((await api.accSetProbeMiniapp(plat,'B',opts)).error === 'session-stale' && calls.length === before, plat + ': old source version rejected before probe');
  record.sessionVersion=version;
  check((await api.accSetProbePlat(plat, 'fixture-new-app', 'B', opts)).ok, plat + ': templates');
  check(calls.at(-1).env.L1_PROBE_SESSION === firstSession, plat + ': same account cache namespace');
  check(plat === '边锋' || calls.at(-1).env[{ 宜阅: 'YY_APP', 七猫: 'QM_APP', 掌阅: 'GAIA_APP', 知乎: 'ZH_APP', 番茄: 'FQ_APP_NAME' }[plat]] === 'fixture-new-app', plat + ': selected app is forwarded');
  check((await api.accSetProbePlat(plat, 'fixture-new-app', 'B', { ...opts, loginPassword: 'fixture-changed' })).error === 'login-test-required', plat + ': changed password cannot reuse session');
  check(['番茄','边锋'].includes(plat) || (await api.accSetProbePlat(plat, 'fixture-new-app', 'B', { ...opts, idAnchor: 'fixture-other-identity' })).error === 'account-mismatch', plat + ': identity policy retained');
  dead.add(41000 + i);
  check((await api.accSetProbeMiniapp(plat, 'B', opts)).error === 'login-test-required', plat + ': closed session rejected');
}
add('七猫', '', opts.loginAccount, opts.loginPassword, 41200);
context.paramsProbeMiniapp = async (plat, env) => {
  calls.push({ plat, env });
  return { cands:[{名:'fixture-wechat'}], whoami:'fixture-identity', appPlatform:env.QM_PLATFORM };
};
const wx = await api.accSetProbeMiniapp('七猫','B',{...opts,route:'wechat'});
check(wx.ok && wx.appPlatform==='微信小程序' && wx.miniapp[0].名==='fixture-wechat','七猫微链路 uses the WeChat platform and verifies the echoed group');
const dy = await api.accSetProbeMiniapp('七猫','B',{...opts,route:'douyin'});
check(dy.ok && dy.appPlatform==='抖音小程序','七猫抖链路 keeps the Douyin group');
context.paramsProbeMiniapp = async () => ({ cands:[{名:'fixture-douyin'}], whoami:'fixture-identity', appPlatform:'抖音小程序' });
const wrong = await api.accSetProbeMiniapp('七猫','B',{...opts,route:'wechat'});
check(!wrong.ok && wrong.error==='qm-app-platform-mismatch' && !wrong.miniapp,'七猫 rejects mismatched platform candidates');
context.paramsProbeMiniapp = async (plat, env) => { calls.push({ plat, env }); return { cands:[{名:'fixture-new-app'}], whoami:'fixture-identity' }; };
add('掌阅', '', opts.loginAccount, opts.loginPassword, 41201);
const baseMiniProbe = context.paramsProbeMiniapp;
context.paramsProbeMiniapp = async () => ({ whoami:'fixture-identity', cands:[
  {名:'样例微信小程序',组:'付费',类型:'微信小程序'},
  {名:'样例抖音小程序',组:'付费',类型:'抖音小程序'},
  {名:'未标识应用',组:'付费',类型:''},
] });
for (const [route,type] of [['wechat','微信小程序'],['douyin','抖音小程序']]) {
  const result = await api.accSetProbeMiniapp('掌阅','B',{...opts,route});
  check(result.ok && result.appPlatform===type && result.miniapp.length===1 &&
    result.miniapp[0].类型===type,'掌阅从付费分组按原生应用类型筛出 '+type);
}
context.paramsProbeMiniapp = baseMiniProbe;
const dz = { loginAccounts: { A: 'fixture-slot-A', B: 'fixture-slot-B' }, loginPasswords: { A: 'fixture-pass-A', B: 'fixture-pass-B' } };
for (const [i, slot] of ['A', 'B'].entries()) add('点众', slot, dz.loginAccounts[slot], dz.loginPasswords[slot], 41100 + i);
let r = await api.accSetProbePlat('点众', '', 'B', dz);
check(r.ok && calls.at(-2).env.DZ_PORT === '41100' && calls.at(-1).env.DZ_PORT === '41101', '点众两槽各用自己的测试会话');
check((await api.accSetProbeAcct('点众', 'B', { ...dz, slot:'A' })).ok && calls.at(-1).env.DZ_PORT === '41100', '点众绑定列表使用已验证槽A');
// 凤凰已支持人工登录scratch实时探针；静态候选和未验证会话仍不可放行。
for (const kind of ['accSetProbeMiniapp', 'accSetProbePlat']) {
  const before=calls.length;
  const result=kind==='accSetProbePlat'?await api[kind]('凤凰网','fixture-new-app','B',opts):await api[kind]('凤凰网','B',opts);
  check(result.error==='login-test-required'&&calls.length===before,'凤凰缺验证会话时不以静态配置冒充候选');
}
const phoenix=add('凤凰网','',opts.loginAccount,opts.loginPassword,41200);
let phoenixResult=await api.accSetProbeMiniapp('凤凰网','B',opts);
check(phoenixResult.ok&&calls.at(-1).env.FH_PORT==='41200','凤凰人工登录后从该scratch取实时小程序');
check(calls.at(-1).env.FH_ID_ANCHOR==='fixture-identity','凤凰探针绑定已验证原生身份锚');
phoenixResult=await api.accSetProbePlat('凤凰网','fixture-new-app','B',opts);
check(phoenixResult.ok&&calls.at(-1).env.FH_PORT==='41200'&&calls.at(-1).env.FH_APP==='fixture-new-app','凤凰模板探针沿同一身份和小程序');
const standardProbe = context.paramsProbeMiniapp;
context.paramsProbeMiniapp = async (plat, env) => {
  calls.push({plat,env});
  return {cands:env.FH_APP_TYPE === '微信' ? [{名:'fixture-wechat'}] : [],
    platformGroups:['微信小程序','抖音'], whoami:'fixture-identity'};
};
const phoenixWx = await api.accSetProbeMiniapp('凤凰网','B',{...opts,route:'wechat'});
check(phoenixWx.ok && phoenixWx.appPlatform === '微信' && calls.at(-1).env.FH_APP_TYPE === '微信' && phoenixWx.miniapp[0].名 === 'fixture-wechat','凤凰微链路候选按微信分组刷新');
context.paramsProbeMiniapp = async () => ({cands:[], platformGroups:['抖音'], whoami:'fixture-identity'});
const noPhoenixWx = await api.accSetProbeMiniapp('凤凰网','B',{...opts,route:'wechat'});
check(!noPhoenixWx.ok && noPhoenixWx.error === 'fh-wechat-apps-empty' && noPhoenixWx.note.includes('抖音'),'凤凰缺微信候选时明确显示已返回分组');
context.paramsProbeMiniapp = standardProbe;
phoenix.authenticated=false;const beforePhoenix=calls.length;
check((await api.accSetProbeMiniapp('凤凰网','B',opts)).error==='account-mismatch'&&calls.length===beforePhoenix,'凤凰身份改变零候选spawn');
// 加载真实适配器和解析器，但用假的 runSpec 记录 argv/env；不运行 Chrome。
const pp = read('params-probe.mjs');
const ppContext = vm.createContext({ console });
vm.runInContext(block(pp, 'const ADAPTERS =', 'function runSpec(') + block(pp, 'export async function probeMiniapp(', '/** 账号绑定枚举').replace('export ', '') + `
const seen = []; async function runSpec(ad, env) { seen.push({ ad, env }); return ad.parse(JSON.stringify({ 小程序: [{ 名: '全部' }, { 名: 'fixture-only-new-app' }], 登录身份: { 账号: 'fixture-identity' } })); }
globalThis.result = { MINIAPP_ADAPTERS, ADAPTERS, seen, probeMiniapp };`, ppContext);
const parsers = ppContext.result;
check(parsers.MINIAPP_ADAPTERS.凤凰.env.FH_SCOPE_DISCOVER === '1', '凤凰候选只发现作用域，不进入模板探针');
const qm = await parsers.probeMiniapp('七猫', { L1_PROBE_SESSION: 'fixture-session' });
check(parsers.seen.length === 1 && parsers.seen[0].ad.file === 'qm-env.mjs' && !parsers.seen[0].env.QM_APP, '七猫枚举无需选择首个候选');
check(qm.whoami === 'fixture-identity' && qm.cands.length === 1 && qm.cands[0].名 === 'fixture-only-new-app', '七猫身份与候选由同一跑手返回');
check(parsers.MINIAPP_ADAPTERS.掌阅.env.GAIA_LIST_APP === '1', '掌阅小程序使用独立枚举档');
check(parsers.MINIAPP_ADAPTERS.知乎.env.ZH_LIST_APP === '1', '知乎小程序使用独立枚举档');
check(parsers.MINIAPP_ADAPTERS.番茄.env.FQ_LIST_APP === '1', '番茄小程序使用独立枚举档');
assert.throws(() => parsers.MINIAPP_ADAPTERS.九州.parse(JSON.stringify({ 小程序: [{ 名: 'fixture-stale' }], 缓存: true })), /旧缓存/); checks++;
// 直接执行掌阅登录解析函数：新账号只有新应用，旧默认应用不存在；仅列应用必须成功。
const gaia = read('gaia-run1.mjs');
const gaContext = vm.createContext({ ticket:null, API_CTX: null, process: { env: { GAIA_LIST_APP: '1' } }, listApps:true, listTemplates:false, APP: 'fixture-old-default',
  ensureSession: async () => ({ body: { agent_id: 'fixture-agent', id: 'fixture-user' } }),
  ev: async () => '', gfetch: async () => ({ body: { items: [{ name: 'fixture-group', children: [{ name: 'fixture-only-new-app', uniq_id: 'fixture-app' }] }] } }),
});
vm.runInContext(block(gaia, 'async function apiLoginResolve(', 'async function apiGetBookRow(') + ';globalThis.resolve = apiLoginResolve;', gaContext);
r = await gaContext.resolve();
check(r.apps[0].name === 'fixture-only-new-app' && r.agentId === 'fixture-agent', '掌阅没有旧默认应用仍可枚举');
// 直接求值各跑手实际缓存名表达式，确认测试会话与生产缓存不重合。
for (const [file, marker] of [['gaia-run1.mjs', 'const GAIA_AUTH_FILE ='], ['zh-api.mjs', 'const ZH_AUTH_FILE ='], ['sw-api.mjs', 'const AUTH_FILE ='], ['qm-run1.mjs', 'const qmAuthFile ='], ['account.mjs', 'export const qmEnvFile =']]) {
  const src = read(file); const line = src.split('\n').find(l => l.startsWith(marker));
  const expr = line.slice(line.indexOf('=') + 1, line.indexOf(';')).trim().replace('import.meta.url', 'base');
  const evaluate = env => { const c = vm.createContext({ process: { env }, URL, base: 'file:///fixture/runner/x.mjs', PORT: 41100, acc: () => 'B', isB: () => true }); const v = vm.runInContext('(' + expr + ')', c); return String(typeof v === 'function' ? v() : v); };
  check(evaluate({}) !== evaluate({ L1_PROBE_SESSION: 'aaaaaaaaaaaaaaaa' }), file + ': production cache isolated');
  check(evaluate({ L1_PROBE_SESSION: 'aaaaaaaaaaaaaaaa' }) !== evaluate({ L1_PROBE_SESSION: 'bbbbbbbbbbbbbbbb' }), file + ': different account sessions isolated');
}
// Execute both candidate branches with no saved business parameters and no browser.
const forbidden = () => { throw Error('读取了未保存的建链参数'); };
const sw = read('sw-api.mjs');
for (const env of [{SW_LIST_TPL:'1',SW_LIST_APP:'1'}, {SW_LIST_TPL:'1'}, {GAIA_LIST_APP:'1'}, {GAIA_LIST_TPL:'1', GAIA_APP:'用户所选应用'}]) {
  const output = [];
  const done = Error('fixture exit');
  const runtime = {
    process: {env, argv: [], stdout: {write: (_, cb) => cb()}, exit: code => {assert.equal(code, 0); throw done;}},
    console: {log: value => output.push(JSON.parse(value)), error() {}},
    l1Callback: forbidden, l1Recharge: forbidden, l1Miniapp: forbidden, l1Chain: forbidden,
    l1NbTplOf: forbidden, chanName: forbidden, TOKEN:'fixture', acc:()=> 'A',
    api: async (_, route) => {
      if (env.SW_LIST_APP) assert.ok(route.endsWith('/miniprogram'));
      return {status:200,json:{items:[]}};
    },
    validateToken: async () => ({ok:true,r:{json:{email:'fixture'}}}),
    apiLoginResolve: async () => ({agentId:'fixture', APPU:'app', apps:[]}), API_CTX:{apps:[]},
    gfetch: async (url, options) => {
      const body = JSON.parse(options.body);
      if (url.includes('recharge')) assert.equal(body.app_id, 'app');
      const count = body.page === 1 ? body.page_size : 1;
      const list = Array.from({length:count}, (_, i) => ({id:(body.page-1)*body.page_size+i+1, name:'候选'+i}));
      return {code:0,body:{list}};
    }
  };
  let source;
  if (env.SW_LIST_TPL) {
    // Cover the entire initialization before network I/O and continue at the list branch.
    source = block(sw, 'const LIST_TPL =', 'const sleep =') + block(sw, 'if (LIST_TPL) {', '// ── 2. 小程序按名命中');
  } else {
    source = block(gaia, 'const [PORT_ARG', 'const gaiaKey =') +
      block(gaia, "if (process.env.GAIA_LIST_APP === '1') {", "console.error('[stage] start');");
  }
  await assert.rejects(vm.runInNewContext('(async()=>{' + source + '})()', runtime), error => error === done);
  if (env.GAIA_LIST_TPL) check(output[0].length===51 && output[1].length===11 && output[2].length===11, '掌阅回传及两类收银台完整翻页');
  check(output.length > 0, Object.keys(env)[0] + ' 空档仍返回候选并退出');
}
const html = read('panel/jz1.html');
const select = vm.runInNewContext(block(html, 'function afSel(', 'function afYyRuleFields(') + ';afSel', {esc:String});
const candidates = [{id:'1', 名:'候选一'}, {id:'2', 名:'候选二'}];
check(select('callback','callback',null,candidates).includes('value="" data-name="" selected'), '首次刷新保留空选择');
check(select('callback','callback',{id:'2',name:'原选择'},candidates).includes('value="2" data-name="原选择" selected'), '刷新保留已有选择');
const fixtureTicket = {file:'fixture-only'};
vm.runInContext('selectedJzTicket = async () => fixtureTicket;', Object.assign(context,{fixtureTicket}));
check((await api.accSetProbeMiniapp('九州','B',{sessionKey:'fixture'})).ok, '九州空档小程序');
check((await api.accSetProbePlat('九州','fixture-new-app','B',{sessionKey:'fixture'})).ok, '九州空档模板');
console.log(`acc-probe-selftest: ${checks}/${checks} passed（网络、登录、业务写入均为零）`);
