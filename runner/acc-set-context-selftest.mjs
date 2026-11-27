#!/usr/bin/env node
// Isolated fixtures only: no browser, credentials file, business request or platform write.
import { l4ContractFields } from './panel/l1-l4-contract.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { poolInstance, deliveryCidEntry, normalizeDeliveryPreset, makeRunContext, readRunContext, cleanL1BusinessEnv, assertL4Context, assertExecutionContext, resolveZhAsset, pickSetOption, setDigest, linkDigest, executionDigest, handoffIdentity, handoffIdentityMatches } from './acc-set-context.mjs';
const root = path.dirname(fileURLToPath(import.meta.url));
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const slice = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i + a.length); assert(i >= 0 && j > i, a); return s.slice(i, j); };
let checks = 0;
const check = (name, fn) => { fn(); checks++; };
const entry = (id, acc = 'B', chain = 'std') => ({ id, acc, chain, edan: id, chanSfx: '-fixture', templateBindings: { 知乎: { strategyId: 'fixture-template-id', route: 'zy' } },
  plats: Object.fromEntries(['知乎', '番茄'].map(p => [p, { account: 'fixture-user', idAnchor: 'fixture', miniapp: 'app-' + id, callback: { name: 'cb-' + id, id: 'cbid-' + id }, recharge: { name: 'rc-' + id, id: 'rcid-' + id }, password: 'fixture-secret' }])) });
const meta = e => ({ id: e.id, acc: e.acc, chain: e.chain, platform: '知乎' });
const a = entry('bid-2'), b = { ...entry('bid-3'), deliveryPreset:{operatorName:'样例',fixedBid:10,dailyBudget:200} }, ca = makeRunContext(a, meta(a)), cb = makeRunContext(b, meta(b));
const envOf = (c, extra = {}) => ({ ACCOUNT: c.entry.acc, L1_ACC_SET: c.entry.id, L1_CHAIN: c.entry.chain, L1_ACC_SET_CONTEXT: c.encoded, ...extra });
for (const c of [ca, cb]) {
  const env = cleanL1BusinessEnv({ PATH: '/fixture/bin', DISPLAY: ':0', ZH_APP: 'old-app', ZH_CALLBACK: 'old-cb', ZH_TPL: 'old-rc', FQ_CB_NAME: 'old-cb', FQ_RC_NAME: 'old-rc', QM_POSTBACK: 'old-cb', ZH_NO_SUBMIT: '1' }, envOf(c));
  check(c.entry.id + ' cleans old rules and keeps safety', () => { assert(!env.ZH_APP && !env.ZH_CALLBACK && !env.ZH_TPL && !env.FQ_CB_NAME && !env.FQ_RC_NAME && !env.QM_POSTBACK); assert.equal(env.PATH, '/fixture/bin'); assert.equal(env.DISPLAY, ':0'); assert.equal(env.ZH_NO_SUBMIT, '1'); });
  check(c.entry.id + ' consumes whole selected set', () => assert.deepEqual(readRunContext(env).entry.plats.知乎, c.entry.plats.知乎));
}
check('private snapshot never in public payload', () => { assert(!JSON.stringify(ca.public).includes('fixture-secret')); assert(!Object.hasOwn(ca.public, 'encoded')); assert.deepEqual(Object.keys(ca.public).sort(), ['acc', 'chain', 'digest', 'executionDigest', 'id', 'instanceId', 'libId', 'libIn', 'miniapp', 'platform']); });
check('snapshot remains unchanged after registry edit', () => { a.plats.知乎.miniapp = 'changed-later'; assert.equal(readRunContext(envOf(ca)).entry.plats.知乎.miniapp, 'app-bid-2'); assert(Object.isFrozen(readRunContext(envOf(ca)).entry.plats.知乎)); });
check('missing app never uses original account', () => { const e = entry('bid-4'); delete e.plats.知乎.miniapp; assert.throws(() => makeRunContext(e, meta(e)), /小程序/); });
check('missing callback/recharge rejects', () => { for (const k of ['callback', 'recharge']) { const e = entry('bid-4'); delete e.plats.知乎[k]; assert.throws(() => makeRunContext(e, meta(e))); } });
check('empty split slots rejects', () => { const e = entry('bid-4'); e.plats.点众 = { slots: {} }; assert.throws(() => makeRunContext(e, { ...meta(e), platform: '点众' }), /槽/); });
check('missing selected entry rejects', () => assert.throws(() => makeRunContext(null, meta(a))));
check('account/chain cannot cross', () => { assert.throws(() => readRunContext(envOf(ca, { ACCOUNT: 'A' })), /不匹配/); assert.throws(() => readRunContext(envOf(ca, { L1_CHAIN: 'nb' })), /不匹配/); });
check('NB snapshot is separate', () => { const e = entry('nbid-1', 'A', 'nb'), c = makeRunContext(e, meta(e)); assert.equal(readRunContext(envOf(c)).entry.chain, 'nb'); assert.equal(readRunContext(envOf(c)).entry.acc, 'A'); });
check('handoff identity binds account, set digest, chain, platform and miniapp', () => { const identity = handoffIdentity(ca); assert.deepEqual(Object.keys(identity).sort(), ['acc', 'chain', 'digest', 'miniapp', 'platform', 'setId', 'version']); assert(handoffIdentityMatches(identity, handoffIdentity(ca))); for (const key of ['acc', 'setId', 'digest', 'chain', 'platform', 'miniapp']) assert(!handoffIdentityMatches({ ...identity, [key]: 'other' }, identity)); assert(!handoffIdentityMatches(null, identity)); assert(handoffIdentityMatches(null, null)); });
check('tampered snapshot rejects without leaking its input', () => { const encoded = Buffer.from(JSON.stringify({ entry: b, digest: ca.digest })).toString('base64'); assert.throws(() => readRunContext(envOf(ca, { L1_ACC_SET_CONTEXT: encoded })), /校验失败/); });
check('FQ internal defaults pinned to selected set', () => { const e = entry('bid-3', 'C'), c = makeRunContext(e, { ...meta(e), platform: '番茄' }); const env = cleanL1BusinessEnv({ FQ_APP_NAME: 'old', FQ_CB_NAME: 'old', FQ_RC_NAME: 'old' }, envOf(c)); assert.equal(env.FQ_APP_NAME, e.plats.番茄.miniapp); assert.equal(env.FQ_CB_NAME, e.plats.番茄.callback.name); assert.equal(env.FQ_RC_NAME, e.plats.番茄.recharge.name); });
check('FQ handoff uses digest-scoped keys and rejects legacy account-set replay', () => { for (const runner of ['fq-api3.mjs', 'fq-create1.mjs']) { const fq = read(runner); assert(fq.includes('set-${HANDOFF_IDENTITY.setId}-${HANDOFF_IDENTITY.digest.slice(0, 16)}-')); assert(fq.includes('handoffIdentityMatches(h.账户档身份 || null, HANDOFF_IDENTITY)')); assert(fq.includes('账户档身份: HANDOFF_IDENTITY')); } });
check('legacy environment preserved, stale set identity removed', () => { const e = cleanL1BusinessEnv({ ZH_APP: 'manual-app', L1_ACC_SET: 'bid-3', L1_ACC_SET_CONTEXT: ca.encoded, L1_CHAIN: 'nb' }, {}); assert.equal(e.ZH_APP, 'manual-app'); assert(!e.L1_ACC_SET && !e.L1_ACC_SET_CONTEXT && !e.L1_CHAIN); });
check('L4 accepts same version and rejects changes/missing version', () => { assert.equal(assertL4Context(b, cb.digest, meta(b)).digest, cb.digest); assert.throws(() => assertL4Context(b, '', meta(b)), /重新生成/); const e = structuredClone(b); e.plats.知乎.miniapp = 'changed'; assert.throws(() => assertL4Context(e, cb.digest, meta(e)), /重新生成/); });
check('ingest/verify execution context rejects stale, cross-account and cross-platform rows before spawn', () => { assert.equal(assertExecutionContext(b, cb.public, meta(b)).digest, cb.digest); assert.throws(() => assertExecutionContext(null, cb.public, meta(b)), /原档位已删除/); assert.throws(() => assertExecutionContext(b, null, meta(b)), /不匹配/); assert.throws(() => assertExecutionContext(b, cb.public, { ...meta(b), acc: 'A' }), /不匹配/); assert.throws(() => assertExecutionContext(b, cb.public, { ...meta(b), platform: '番茄' }), /不匹配/); const stale = structuredClone(b); stale.plats.知乎.miniapp = 'changed'; assert.throws(() => assertExecutionContext(stale, cb.public, meta(b)), /重新生成/); });
check('L2 handlers validate local account and row context before ensure-port or spawn', () => { const panel = read('panel/panel.mjs'), ingest = slice(panel, 'async function nbIngest(', 'async function nbVerify('), verify = slice(panel, 'async function nbVerify(', '// 账号名称（'), front = read('panel/jz1.html'); assert(ingest.indexOf('assertExecutionContext') < ingest.indexOf('ensure-port.mjs')); assert(verify.indexOf('assertExecutionContext') < verify.indexOf('ensure-port.mjs')); assert(ingest.includes('!L4_ACC().includes(acc)') && verify.includes('!L4_ACC().includes(acc)')); assert(front.includes("'/api/nb-ingest', { book: r.book, platform: r.plat, acc: rAcc, accSet: r.accSet || '', accSetContext: r.accSetContext || null")); const payload = front.split("postNDJSON('/api/nb-verify', {")[1]?.split('books:')[0]; assert(payload?.includes('accSetContext: rows[0]?.accSetContext || null')); });
check('editing revision, unchanged saves and other platforms do not invalidate current link', () => { const edited = structuredClone(b); edited.revision = 'new-edit-lock'; edited.label = 'new-label'; edited.plats.番茄.miniapp = 'other-platform'; assert.equal(linkDigest(edited, '知乎'), cb.public.digest); assert.equal(executionDigest(edited, '知乎'), cb.public.executionDigest); assertExecutionContext(edited, cb.public, meta(b)); const moved = { ...edited, libId: 'other-library' }; assert.equal(linkDigest(moved, '知乎'), cb.public.digest); assert.throws(() => assertExecutionContext(moved, cb.public, meta(b)), /商品库/); });
check('C account-set suffix uses the same registered identity while cid-2 stays legacy', () => { const ctx = vm.createContext({ acc: () => 'C', process: { env: { L1_CHAIN: 'std', L1_ACC_SET: 'bid-2' } }, bSetActive: () => ({ id: 'bid-2', chanSfx: '-fixturec' }) }); vm.runInContext(slice(read('account.mjs'), 'export const chanSfx =', 'export const linkNameEdan =').replace('export const', 'const') + ';globalThis.pick=chanSfx;', ctx); assert.equal(ctx.pick(), '-fixturec'); ctx.process.env.L1_ACC_SET = 'cid-2'; assert.equal(ctx.pick(), '-c2'); });
check('builtin retains original behavior', () => assert.equal(assertL4Context({ builtin: true }, '', {}), null));
check('legacy pricing fields have no effect on execution or operator binding', () => {
  const preset = {operatorName:'甲（测试）',fixedBid:12.5,dailyBudget:200};
  const e = {...b,deliveryPreset:preset};
  const changed = {...e,deliveryPreset:{operatorName:preset.operatorName}};
  assert.equal(makeRunContext(e,meta(e)).digest,makeRunContext(changed,meta(e)).digest);
  assert.equal(executionDigest(e,'知乎'),executionDigest(changed,'知乎'));
  assert.notEqual(linkDigest(e,'知乎'),linkDigest({...e,deliveryPreset:{operatorName:'乙'}},'知乎'));
  assert.deepEqual(normalizeDeliveryPreset({...preset,fixedBid:0,dailyBudget:''}),changed.deliveryPreset);
  assert.throws(()=>normalizeDeliveryPreset({operatorName:'甲-B丙'}));
});
const groups = [{ app_type_name: 'fixture-new-type', data: [{ app_id: 'new-app-id', app_type: 4 }] }, { app_type_name: 'fixture-old-type', data: [{ app_id: 'old-app-id', app_type: 6 }] }];
check('ZH derives asset type from actual selected app', () => assert.equal(resolveZhAsset(groups, 'new-app-id').type, 'fixture-new-type'));
check('ZH expected old type cannot silently select new app', () => assert.throws(() => resolveZhAsset(groups, 'new-app-id', 'fixture-old-type')));
check('ZH duplicate app scopes reject', () => assert.throws(() => resolveZhAsset([...groups, groups[0]], 'new-app-id')));
check('ZH same-name wrong-id never reused', () => { const rows = [{ name: 'same-name', id: 'old-id' }, { name: 'same-name', id: 'new-id' }]; assert.equal(pickSetOption(rows, { id: 'new-id', name: 'same-name' }, '回传').id, 'new-id'); assert.throws(() => pickSetOption(rows, { id: 'absent', name: 'same-name' }, '回传')); assert.throws(() => pickSetOption(rows, { id: 'new-id', name: 'other-name' }, '充值')); });
// Evaluate the runner's real top-level resolution with stale CLI overrides.
const zhSource = read('zh-api.mjs');
const zh = vm.createContext({ process: { env: { ZH_APP:'old-app', ZH_APP_TYPE:'old-type', ZH_CALLBACK:'old-cb', ZH_TPL:'old-rc', ZH_TPL_ID:'old-id' } },
  bSetActive: () => b, bSetPlatNode: () => b.plats.知乎, acc: () => 'B', isB: () => true, isC: () => false, isT1: () => true,
  l1Miniapp: () => b.plats.知乎.miniapp, l1AppType: () => null, l1Recharge: () => b.plats.知乎.recharge,
  l1Callback: () => b.plats.知乎.callback, l1NbTplOf: () => null, miniappOf: () => 'old-app', CFG: { miniProgram:'old-app' } });
vm.runInContext(slice(zhSource, 'const isB1 =', 'const LIST_OPT =') + ';globalThis.rules={WANT_APP,WANT_CALLBACK,WANT_TPL,TPL_ID_PIN,WANT_APP_TYPE};', zh);
check('actual ZH CLI selected set beats stale env for whole rule group', () => { assert.equal(zh.rules.WANT_APP, 'app-bid-3'); assert.equal(zh.rules.WANT_CALLBACK, 'cb-bid-3'); assert.equal(zh.rules.WANT_TPL, 'rc-bid-3'); assert.equal(zh.rules.TPL_ID_PIN, 'rcid-bid-3'); assert.equal(zh.rules.WANT_APP_TYPE, ''); });
// Real acc-sets + actual l1Miniapp function, backed only by a temporary fixture registry.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'set-context-test-'));
const savedEnv = { ...process.env };
try {
  process.env.ACC_SETS_FILE = path.join(tmp, 'registry.json');
  fs.writeFileSync(process.env.ACC_SETS_FILE, JSON.stringify({ sets: [b] }));
  const sets = await import('./acc-sets.mjs');
  Object.assign(process.env, envOf(cb));
  const account = await import('./account.mjs');
  check('L1 naming code uses the operator in the selected snapshot', () => {
    assert.equal(account.holder(),'样例');
    assert.match(account.nc({book:'测试',plat:'知乎',pf:'中短',fg:'fixture'}),/^【T样例-B测试-/);
  });
  const l1 = vm.createContext({ bSetActive: sets.bSetActive, l1Account: () => ({ miniapp: 'old-default-app' }) });
  vm.runInContext(slice(read('l1-params.mjs'), 'export function l1Miniapp(', 'export function l4MiniappMatches(').replace('export ', '') + ';globalThis.getApp = l1Miniapp;', l1);
  check('actual l1Miniapp uses snapshot set', () => assert.equal(l1.getApp('知乎', 'B', 'std'), 'app-bid-3'));
  check('other-account bottom-layer read does not consume current set', () => assert.equal(l1.getApp('知乎', 'A', 'std'), 'old-default-app'));
  fs.writeFileSync(process.env.ACC_SETS_FILE, JSON.stringify({ sets: [] })); sets.accSetsReload();
  check('actual registry read stays on run snapshot', () => assert.equal(sets.bSetOf('bid-3', 'B').plats.知乎.callback.id, 'cbid-bid-3'));
  delete process.env.L1_ACC_SET_CONTEXT; process.env.L1_ACC_SET = 'bid-999';
  check('actual unknown active set rejects', () => assert.throws(() => sets.bSetActive('B', 'std'), /禁止回落/));
  process.env.ACCOUNT = 'C'; process.env.L1_ACC_SET = 'cid-2';
  check('historical C cid selector preserved', () => assert.equal(sets.bSetActive('C', 'std'), null));
  const e = entry('bid-5'); delete e.plats.知乎.miniapp;
  const lmiss = vm.createContext({ bSetActive: () => e, l1Account: () => ({ miniapp: 'old-default-app' }) });
  vm.runInContext(slice(read('l1-params.mjs'), 'export function l1Miniapp(', 'export function l4MiniappMatches(').replace('export ', '') + ';globalThis.getApp = l1Miniapp;', lmiss);
  check('actual l1Miniapp missing selected value rejects', () => assert.throws(() => lmiss.getApp('知乎', 'B', 'std'), /禁止回落/));
} finally { for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k]; Object.assign(process.env, savedEnv); fs.rmSync(tmp, { recursive: true, force: true }); }
// Real panel runL1Once and l4Validate -> early L4 gate, with transport and side effects stubbed.
const zhStartup = slice(read('zh-api.mjs'), 'const ZH_CONTEXT', "const BASE = ").replace('import.meta.url', "'file:///fixture/zh-api.mjs'");
check('Zhihu BID and probes open only their verified browser port without legacy config', () => {
  const verified = {ZH_PORT:'45001',L1_PROBE_SESSION:'fixture'};
  const startup = (env, snapshot, readFileSync) => vm.runInNewContext(zhStartup+';PORT;',{
    process:{env}, readRunContext:()=>snapshot, fs:{readFileSync}, cfgName:x=>x, URL,
  });
  const context = {platform:'知乎',entry:{plats:{知乎:{idAnchor:'123456'}}}};
  const noRead = () => assert.fail('legacy config must not be read');
  assert.equal(startup(verified,context,noRead),'45001');
  assert.equal(startup(verified,null,noRead),'45001');
  assert.throws(() => startup({...verified,ZH_PORT:'0'},context,noRead), /zh-verified-port-required/);
  assert.throws(() => startup({...verified,ZH_ID_ANCHOR:'wrong'},context,noRead), /zh-verified-identity-anchor-required/);
  assert.throws(() => startup({},context,noRead), /zh-verified-identity-anchor-required/);
  assert.equal(startup({},null,()=>'{ "port": 9232 }'),'9232');
});
const panel = read('panel/panel.mjs'), sent = [];
const jzRecord = {servedAccount:'A',plat:'九州',port:45002};
const jzScope = vm.createContext({
  LOGIN_TEST_SESSIONS:new Map([['fixture',jzRecord]]), PROJECT_ROOT:'/fixture',
  jzSessionFile:()=>'/fixture/ticket',
  fetch:async()=>({status:200}),
  verifyJzSessionTicket:async (_record,_root,{fetcher})=>{
    const response = await fetcher('fixture');
    if (response.status !== 200) throw Error('jz-ticket-invalid');
    return {identity:{wechatAppId:'wx-fixture'}};
  },
});
vm.runInContext(slice(panel,'async function selectedJzTicket(', '// Cache status is derived')+';globalThis.select=selectedJzTicket;',jzScope);
const jzSelected = await jzScope.select('A','fixture','wx-fixture');
check('JZ saved ticket verifies through HTTP without any browser or port helper',()=>assert.equal(jzSelected.file,'/fixture/ticket'));
await assert.rejects(jzScope.select('B','fixture'),error=>error.message==='jz-login-test-required' && error.needHuman); checks++;
await assert.rejects(jzScope.select('A','fixture','wx-other'),error=>error.message==='jz-ticket-invalid' && error.needHuman); checks++;
jzScope.fetch=async()=>({status:401});
await assert.rejects(jzScope.select('A','fixture'),error=>error.message==='jz-ticket-invalid' && error.needHuman); checks++;
jzScope.fetch=async()=>({status:503});
await assert.rejects(jzScope.select('A','fixture'),error=>error.message==='jz-ticket-check-unavailable' && !error.needHuman); checks++;
jzScope.fetch=async()=>{throw Error('network down');};
await assert.rejects(jzScope.select('A','fixture'),error=>error.message==='jz-ticket-check-unavailable' && !error.needHuman); checks++;

// Exercise the actual batch verify handler with only login and runner I/O stubbed.
let verifyEntry = { ...entry("nbid-1", "B", "nb"), route: "douyin", libId: "501", sysCred: { ocean: {} } };
const verified = [];
const verifyScope = vm.createContext({
  process: { env: { L1_PROBE_ALLOW: "1" } }, path, PROJECT_ROOT: "/fixture",
  fs: { existsSync: () => true }, L4_CFG: { B: { nbEbpId: "601", nbPort: 45001 } },
  L1_PLATS: { zh: { name: "知乎" } }, L4_ACC: () => ["B"],
  bSetOf: () => verifyEntry, deliveryCidEntry, assertExecutionContext,
  systemLoginConfigured: () => true, selectedSession: async () => ({ ok: true, port: 45001 }),
  openOceanLibraryForSession: async (_port, lib, { expectedOrg }) => {
    assert.equal(lib, "501"); assert.equal(expectedOrg, "701"); return expectedOrg;
  },
  windowsCustomer: true, holdWorkPort() {},
  l1Spawn: async (_file, names, env) => {
    verified.push({ names, env });
    return { exitCode: 0, stdout: JSON.stringify({ 在库: [{ 书名: names[0], 商品行ID: "801" }] }) };
  },
});
vm.runInContext(slice(panel, "async function nbVerifyOnce(", "// 账号名称（") + ";globalThis.verify=nbVerifyOnce;", verifyScope);
const verifyBody = () => ({
  acc: "B", accSet: verifyEntry.id, chain: "nb",
  accSetContext: makeRunContext(verifyEntry, meta(verifyEntry)).public,
  books: [{ book: "样例书", rowName: "样例商品行", platform: "zh" }],
});
const douyin = await verifyScope.verify(verifyBody());
const douyinWithForeignOrg = await verifyScope.verify({ ...verifyBody(), ebpid: "701" });
check("Douyin NB resolves the configured organization with or without a request ebpid", () => {
  assert.equal(douyin.results[0].productId, "801");
  assert.equal(douyinWithForeignOrg.results[0].productId, "801");
  for (const { names, env } of verified) {
    assert.equal(names[0], "样例商品行");
    assert.equal(env.OCEAN_EBPID, "601");
    assert.equal(env.OCEAN_LIB, "501");
    assert.equal(env.OCEAN_PREPARED_LIBRARY, "0");
  }
});
verifyEntry = { ...verifyEntry, route: "wechat", libIn: true, wechatIngestEnabled: true };
const wechatWithoutOrg = await verifyScope.verify(verifyBody());
check("WeChat batch verify requires the organization from the ingest receipt", () => {
  assert.equal(wechatWithoutOrg.error, "ingest-organization-required");
  assert.equal(verified.length, 2);
});
const wechat = await verifyScope.verify({ ...verifyBody(), ebpid: "701" });
check("WeChat batch verify passes the receipt organization to the runner", () => {
  assert.equal(wechat.results[0].productId, "801");
  assert.equal(verified[2].env.OCEAN_EBPID, "701");
  assert.equal(verified[2].env.OCEAN_PREPARED_LIBRARY, "1");
});

const { ncWithEdan } = await import('./nc.mjs');
const fixtureCids = [{id:'cid-1', identity:'fixture-cid', pool:[{id:'123456'}]}];
let selected = { ...b, namingEdan: '自定义-01', cids:fixtureCids };
const ctx = vm.createContext({ CUSTOMER_PANEL:true, windowsCustomer:true, productFeatures:{submitAds:false},
  l1DeliveryCheck: () => ({ok:true}),
  accSetConfiguredPlatforms: plats => Object.keys(plats), platformLoginConfigured: () => true, systemLoginConfigured: () => true,
  matchesPlatformSessionAnchor: (anchor, record) => anchor === record.identity, ACCOUNT_WORK:{getStore:()=>null}, reserveL1Port:async (_, hold)=>hold(),
  selectedZhTicket: async () => 'fixture-zh-ticket', selectedAppTypeEnv: () => ({}),
  console, process: { env: { L1_PROBE_ALLOW: '1', DZ_WRITE_UI: '1' } }, fs: { existsSync: () => true }, path, PROJECT_ROOT: '/fixture',
  accSetsSupported: x => ['A','B','C'].includes(x), bSetOf: (id, acc, chain) => selected?.id === id && selected.acc === acc && (!chain || selected.chain === chain) ? selected : null,
  selectedSession: async () => ({ ok: true, port: 45001, session: 'fixture-session', record: { profile: 'credtest-fixture', identity: 'fixture' } }), holdWorkPort: () => ({}), poolInstance, makeRunContext, assertL4Context, assertExecutionContext, L1C: { plats: new Set() }, L1_PLATS: { zh: { name: '知乎', runner: 'zh-api.mjs', pkey: null, env: acc => ({ ACCOUNT: acc }), timeout: 100 } },
  l1Ports: async () => null, runProgress: new Map(), pickContract: JSON.parse, injectSplit: x => x, ncWithEdan, deliveryCidEntry,
  l1Spawn: async (file, argv, env) => { sent.push(cleanL1BusinessEnv({ ZH_APP: 'old', ZH_CALLBACK: 'old', ZH_TPL: 'old' }, env)); return { exitCode: 0, stdout: JSON.stringify({ 命名码: '【T样例-B样例书-P知乎-PF短-E抖小-FG123】', 推广链接: 'pages/read?a=1' }), stderr: '', timeout: false }; },
  customerMode: () => false, L4_ACC: () => ['B'], ncBook: s => s.slice(0, 8), l4PlatName: k => k === 'zh' ? '知乎' : k,
  L4_NC_RE: /^(NB)?【T(.+?)-B(.+?)-P(.+?)-PF(.+?)-E(.+?)-FG(.+)】$/,
});
vm.runInContext(slice(panel, 'async function runL1Once(', '// 2026-11-09 C·NB 入库段') + slice(panel, 'function l4Validate(', 'async function l4Run(') + slice(panel, 'async function l4Run(v, opt) {', "  const combo = await import('../combo.mjs');") + '\nreturn {ok:true,context:l4Context};\n}\nglobalThis.api = {runL1Once,l4Validate,l4Run};', ctx);
const rr = await ctx.api.runL1Once('zh', 'B', [{ name: '样例书', id: '' }], true, 'std', 'bid-3', poolInstance(selected), ['cid-1']);
check('panel emits public execution context for actual selected set', () => { assert.equal(rr.results[0].accSetContext.digest, linkDigest(selected, '知乎')); assert.equal(readRunContext(sent[0]).entry.plats.知乎.recharge.id, 'rcid-bid-3'); assert(!JSON.stringify(rr).includes('fixture-secret')); });
check('customer L1 output uses the chosen text only in the naming-code E segment', () => {
  assert.equal(rr.results[0].contract.命名码, '【T样例-B样例书-P知乎-PF短-E自定义-01-FG123】');
  assert.equal(readRunContext(sent[0]).entry.edan, b.edan);
  assert.equal(ncWithEdan('NB【T样例-B样例-P知乎-PF短-E抖小-FG123】', '自定义$1'), 'NB【T样例-B样例-P知乎-PF短-E自定义$1-FG123】');
});
const systems = { cl:{account:'fixture-cl'}, ocean:{account:'fixture-ocean'} };
selected = { ...b, loginSystems:systems, cids:[
  { id:'cid-1', identity:'group-one', pool:[{id:'123456',name:'One'}], clAccount:'fixture-cl', oceanAccount:'fixture-ocean' },
  { id:'cid-2', identity:'group-two', pool:[{id:'234567',name:'Two'}], clAccount:'fixture-cl', oceanAccount:'fixture-ocean' },
] };
const beforeMulti = sent.length;
const multi = await ctx.api.runL1Once('zh','B',[{name:'样例书',id:''}],true,'std','bid-3',poolInstance(selected),['cid-1','cid-2']);
check('two verified CIDs share one L1 spawn and receive different L4 contexts', () => {
  assert.equal(sent.length, beforeMulti + 1);
  assert.equal(multi.results.length, 1);
  const [first, second] = multi.results[0].cidContexts;
  assert.deepEqual([first.cid,second.cid], ['cid-1','cid-2']);
  assert.equal(first.digest, second.digest);
  assert.notEqual(first.executionDigest, second.executionDigest);
  assert.equal(assertExecutionContext(deliveryCidEntry(selected,first.cid),first,meta(selected),{requireIngest:false}).entry.pool[0].id,'123456');
  assert.throws(() => assertExecutionContext(deliveryCidEntry(selected,second.cid),first,meta(selected),{requireIngest:false}));
  assert.equal(deliveryCidEntry({...selected,loginSystems:{...systems,cl:{account:'changed'}}}, 'cid-1'),null);
});
const multiValidated = ctx.api.l4Validate({ book:'样例书', productId:'fixture-product',
  page:'pages/read', params:'a=1', platform:'zh', chain:'std', nc:multi.results[0].contract.命名码 });
assert(multiValidated.ok);
const multiL4 = await Promise.all(multi.results[0].cidContexts.map(accSetContext =>
  ctx.api.l4Run(multiValidated.v,{acc:'B',confirmReal:true,accSet:'bid-3',accSetContext})));
check('actual L4 entry resolves different eligible account pools for the same link', () => {
  assert.deepEqual(multiL4.map(row=>row.context.entry.pool[0].id),['123456','234567']);
});
const probeKinds = [];
const probeContext = vm.createContext({
  fs:{writeFileSync(){},unlinkSync(){}}, path, PROJECT_ROOT:'/fixture',
  process:{pid:1}, eligibleAwemes:()=>[{id:'fixture-aweme'}],
  accSetStrategyPlatforms:()=>['知乎'],
  probeSpawn:async (_file,[kind]) => {
    probeKinds.push(kind);
    const result = kind === 'products' ? {rows:[{id:'fixture-product'}]} : {bindings:[]};
    return {exitCode:0, stdout:JSON.stringify(result)};
  },
});
vm.runInContext(slice(panel,'async function accSetSaveProbes(', 'function l1Spawn(') + '\nglobalThis.probe=accSetSaveProbes;',probeContext);
const checkedCid = deliveryCidEntry(selected,'cid-1');
const templateDraft = {...b, libId:'123456', pool:[{id:'untrusted'}], clTpl:{知乎:'fixture-template'}};
const templates = await probeContext.probe(templateDraft,new Map(),{sessions:{cl:{ok:true,port:45001}}},false,checkedCid);
check('saving templates and library reuses the verified CID without probing accounts again', () => {
  assert(templates.ok);
  assert.deepEqual(probeKinds,['tpls','products']);
  assert.equal(templateDraft.pool[0].id,'123456');
});
const beforeInvalid = sent.length;
const invalid = await ctx.api.runL1Once('zh','B',[{name:'样例书',id:''}],true,'std','bid-3',poolInstance(selected),['cid-404']);
check('unknown CID stops before spawning L1', () => {
  assert.equal(invalid.error, 'cid-stale');
  assert.equal(sent.length, beforeInvalid);
});
selected = b;
const validated = ctx.api.l4Validate({ book: '样例书', productId: 'fixture-product', page: 'pages/read', params: 'a=1', platform: 'zh', chain: 'std', nc: '【T样例-B样例书-P知乎-PF短-E测试-FG123】' });
check('actual l4Validate produces Chinese platform scope', () => { assert(validated.ok); assert.equal(validated.v.platCN, '知乎'); });
const accepted = await ctx.api.l4Run(validated.v, { acc: 'B', confirmReal: true, accSet: 'bid-3', accSetDigest: cb.public.digest, accSetContext: cb.public });
check('actual L4 gate accepts matching L1 digest', () => assert.equal(accepted.context.public.miniapp, 'app-bid-3'));
selected = structuredClone(b); selected.plats.知乎.miniapp = 'changed-after-L1';
const rejected = await ctx.api.l4Run(validated.v, { acc: 'B', confirmReal: true, accSet: 'bid-3', accSetDigest: cb.public.digest, accSetContext: cb.public });
check('actual L4 gate rejects changed set before allocation', () => assert.equal(rejected.error, 'acc-set-context-changed'));
selected = {...entry('bid-4'),deliveryPreset:b.deliveryPreset,cids:fixtureCids}; selected.plats.七猫 = { ...selected.plats.知乎 };
ctx.L1_PLATS.qm = { name: '七猫', runner: 'qm-run1.mjs', pkey: null, env: acc => ({ ACCOUNT: acc }), timeout: 100 };
const qmBefore = sent.length;
await ctx.api.runL1Once('qm', 'B', [{ name: '七猫fixture', id: '' }], true, 'std', 'bid-4', poolInstance(selected), ['cid-1']);
check('actual QM dispatch uses verified scratch port, cache key and anchor', () => { assert.equal(sent.length, qmBefore + 1); assert.equal(sent.at(-1).QM_PORT, '45001'); assert.equal(sent.at(-1).L1_PROBE_SESSION, 'fixture-session'); assert.equal(sent.at(-1).QM_ID_ANCHOR, 'fixture'); });
ctx.selectedSession = async () => ({ ok: true, port: 45001, session: 'fixture-session', record: { profile: 'credtest-fixture', identity: 'other-identity' } });
const qmWrong = await ctx.api.runL1Once('qm', 'B', [{ name: '七猫fixture', id: '' }], true, 'std', 'bid-4', poolInstance(selected), ['cid-1']);
check('QM old identity HTTP 200 cannot dispatch new set', () => { assert.equal(qmWrong.error, 'account-mismatch'); assert.equal(sent.length, qmBefore + 1); });
selected.plats.点众 = { slots: { A: { ...selected.plats.知乎, idAnchor: '100001' }, B: { ...selected.plats.知乎, idAnchor: '100002' } } };
ctx.L1_PLATS.dz = { name: '点众', runner: 'dz-run1.mjs', pkey: null, env: acc => ({ ACCOUNT: acc }), timeout: 100 };
ctx.selectedSession = async (platform, account, node, slot) => ({ ok: true, port: slot === 'A' ? 45021 : 45022, session: 'fixture-slot-' + slot, record: { identity: slot === 'A' ? '100001' : '100002' } });
await ctx.api.runL1Once('dz', 'B', [{ name: '点众fixture', id: '' }], true, 'std', 'bid-4', poolInstance(selected), ['cid-1']);
check('actual DZ dispatch binds both independent slot sessions and admin IDs', () => { const env = sent.at(-1); assert.equal(env.DZ_PORT_A, '45021'); assert.equal(env.DZ_PORT_B, '45022'); assert.equal(env.DZ_ID_ANCHOR_A, '100001'); assert.equal(env.DZ_ID_ANCHOR_B, '100002'); assert.notEqual(env.DZ_VERIFIED_SESSION_A, env.DZ_VERIFIED_SESSION_B); });
const dzCount = sent.length;
ctx.selectedSession = async () => ({ ok: true, port: 45021, session: 'swapped-slot', record: { identity: '100001' } });
const dzWrong = await ctx.api.runL1Once('dz', 'B', [{ name: '点众fixture', id: '' }], true, 'std', 'bid-4', poolInstance(selected), ['cid-1']);
check('swapped DZ slot identity refuses before any business spawn', () => { assert.equal(dzWrong.error, 'account-mismatch'); assert.equal(sent.length, dzCount); });
// Actual row display and inbox conversion preserve the L1 context after the active UI selection changes.
const jz = read('panel/jz1.html'), l4 = read('panel/l4.html');
const ui = vm.createContext({ B_SETS: [], B_NB_SETS: [], l4ContractFields, esc: s => s, miniappName: () => 'old-default-app', localStorage: { getItem: () => JSON.stringify([{ book:'样例书', page:'pages/read', params:'a=1', nc:'fixture', plat:'zh', chain:'std', acc:'B', accSet:'bid-3', accSetContext:cb.public }]), removeItem: () => {} }, qrows: [], L4_ACCS:['B'] });
vm.runInContext(slice(jz, 'function miniappInner(', '/* ── 送 L4') + slice(jz, 'function l4Row(', 'function l4Btn(') + slice(l4, 'function pullInbox(){', '\n}\n') + '\n}\nglobalThis.api={miniappInner,l4Row,pullInbox};', ui);
const record = { book:'样例书', plat:'zh', chain:'std', acc:'B', accSet:'bid-3', accSetContext:cb.public };
check('actual warehouse shows row set app instead of original app', () => { assert(ui.api.miniappInner('zh','B','std',record).includes('app-bid-3')); assert(!ui.api.miniappInner('zh','B','std',record).includes('old-default-app')); });
check('actual L1 -> L4 row retains context', () => assert.equal(ui.api.l4Row(record, {}).accSetContext.digest, cb.public.digest));
ui.api.pullInbox();
check('actual L4 inbox retains context', () => assert.equal(ui.qrows[0].accSetContext.digest, cb.public.digest));
check('HTTP L4 request forwards only digest, not private snapshot', () => { assert(l4.includes("accSetDigest: String(r.accSetContext?.digest || '')")); assert(/accSetDigest:\s*String\(body\.accSetDigest\s*\|\|\s*''\)\.trim\(\)/.test(panel)); });
console.log(`acc-set-context: ${checks} checks passed (fixtures only, zero platform requests)`);
