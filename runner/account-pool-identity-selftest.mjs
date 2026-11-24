// Real identity/scope and panel functions, isolated transport/process boundaries only.
import assert from 'node:assert/strict';
import { systemLoginConfigured } from './acc-sets.mjs';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { checkVerifiedSession } from './probe-session-guard.mjs';
import { retainedProof } from './retained-session.mjs';
import { assertOceanScope, assertOceanDetailScope, isOceanLibraryDetail, selectedOceanLibraryOrg, prepareOceanLibrary } from './ocean-scope-guard.mjs';
let checks = 0;
const check = (label, fn) => { fn(); checks++; };
const source = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const section = (text, start, end) => { const a = text.indexOf(start), b = text.indexOf(end, a + start.length); assert(a >= 0 && b > a, start + ' boundary'); return text.slice(a,b); };

const storage = { origin: 'https://ecom.zhihu.com', local: { token: 'fixture-only' }, session: {} };
const cookies = [{ name:'session', value:'fixture-cookie', domain:'ecom.zhihu.com', path:'/' }];
const proof = await retainedProof({ send: async () => ({cookies}), ev: async () => storage });
let changed = false, transportCalls = 0, nativeIdentity = 'member-one';
class SocketFixture {
  constructor() { queueMicrotask(() => this.onopen?.()); }
  send(raw) {
    const request = JSON.parse(raw);
    const result = request.method === 'Network.getAllCookies'
      ? { cookies: changed ? [{ ...cookies[0], value:'wrong-account' }] : cookies }
      : { result: { value: request.params.expression.includes('Object.entries(localStorage)') ? storage : nativeIdentity } };
    queueMicrotask(() => this.onmessage?.({ data:JSON.stringify({ id:request.id,result }) }));
  }
  close() {}
}
const fetcher = async url => { transportCalls++; return { ok:true, json:async () => [{ type:'page',url:'https://ecom.zhihu.com/fixture',webSocketDebuggerUrl:'ws://fixture' }] }; };
const record = { plat:'知乎',loginAccount:'fixture-user',port:45001,createdAt:Date.now(),sessionVersion:'fixture-version',authProof:proof,authFingerprint:'member-one' };
check('same verified identity is reusable', () => assert.equal(typeof proof,'string'));
const valid = await checkVerifiedSession(record,'fixture-version',{fetcher,Socket:SocketFixture});
check('real guard accepts matching authenticated state and fingerprint', () => assert.equal(valid.ok,true));
changed = true;
storage.session.analytics = 'benign-page-visit';
const benignStorage = await checkVerifiedSession(record,'fixture-version',{fetcher,Socket:SocketFixture});
check('benign storage/cookie changes preserve a freshly verified same identity', () => assert.equal(benignStorage.ok,true));
nativeIdentity = 'member-two';
const different = await checkVerifiedSession(record,'fixture-version',{fetcher,Socket:SocketFixture});
check('old account HTTP 200 with changed auth state is rejected', () => assert.deepEqual(different,{ok:false,reason:'account-mismatch'}));
const beforeStale = transportCalls;
const stale = await checkVerifiedSession({...record,sessionVersion:'old'},'fixture-version',{fetcher,Socket:SocketFixture});
check('stale source version refuses before transport', () => { assert.equal(stale.reason,'session-stale'); assert.equal(transportCalls,beforeStale); });
const noProof = await checkVerifiedSession({...record,authProof:''},'fixture-version',{fetcher,Socket:SocketFixture});
check('missing issuance proof never means logged in', () => assert.equal(noProof.reason,'session-auth-proof-missing'));
const qmOrigin = 'https://new-media-fx.qimao.com', qmStorage = { origin: qmOrigin, local: { token: 'fixture-qm' }, session: {} }, qmCookies = [{ name: 'qm', value: 'fixture-only', domain: 'new-media-fx.qimao.com', path: '/' }];
const qmProof = await retainedProof({ send: async () => ({ cookies: qmCookies }), ev: async () => qmStorage });
let qmActualId = '101';
class QmSocketFixture {
  constructor() { this.listeners = new Set(); queueMicrotask(() => this.onopen?.()); }
  addEventListener(type, fn) { this.listeners.add(fn); }
  removeEventListener(type, fn) { this.listeners.delete(fn); }
  emit(message) { const event = { data: JSON.stringify(message) }; this.onmessage?.(event); this.listeners.forEach(fn => fn(event)); }
  send(raw) {
    const request = JSON.parse(raw);
    const result = request.method === 'Network.getAllCookies' ? { cookies: qmCookies }
      : request.method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main', loaderId: 'old' } } }
      : request.method === 'Network.getResponseBody' ? { body: JSON.stringify({ code: 200, data: { account_id: qmActualId } }) }
      : request.method === 'Runtime.evaluate' ? { result: { value: request.params.expression.includes('Object.entries(localStorage)') ? qmStorage : qmOrigin + '/backend/data-statistic/summary-data' } } : {};
    queueMicrotask(() => {
      this.emit({ id: request.id, result });
      if (request.method !== 'Page.reload') return;
      const page = { frameId: 'main', loaderId: 'new' };
      const url = qmOrigin + '/api/account/user-info';
      this.emit({ method: 'Network.requestWillBeSent', params: { ...page, type: 'Document' } });
      this.emit({ method: 'Network.requestWillBeSent', params: { ...page, type: 'XHR', requestId: 'native', request: { url, method: 'GET' } } });
      this.emit({ method: 'Network.responseReceived', params: { requestId: 'native', response: { url, status: 200, mimeType: 'application/json' } } });
      this.emit({ method: 'Network.loadingFinished', params: { requestId: 'native' } });
    });
  }
  close() {}
}
const qmRecord = { ...record, plat: '七猫', identity: '101', authProof: qmProof };
const qmFetcher = async () => ({ ok: true, json: async () => [{ type: 'page', url: qmOrigin + '/backend/data-statistic/summary-data', webSocketDebuggerUrl: 'ws://fixture-qm' }] });
const qmReady = await checkVerifiedSession(qmRecord, 'fixture-version', { fetcher: qmFetcher, Socket: QmSocketFixture });
check('QM supported native identity source passes actual guard', () => assert.equal(qmReady.ok, true));
qmActualId = '202';
const qmWrong = await checkVerifiedSession(qmRecord, 'fixture-version', { fetcher: qmFetcher, Socket: QmSocketFixture });
check('QM native HTTP200 old identity refuses actual guard', () => assert.equal(qmWrong.reason, 'account-mismatch'));

const clStorage = { origin:'https://cl.mobgi.com', local:{ user:'fixture-cl-user' }, session:{} };
const clCookies = [{ name:'chuangliang_session',value:'fixture-only-cookie',domain:'cl.mobgi.com',path:'/' }];
const clProof = await retainedProof({send:async()=>({cookies:clCookies}),ev:async()=>clStorage});
class ClSocketFixture {
  constructor() { queueMicrotask(() => this.onopen?.()); }
  send(raw) {
    const request=JSON.parse(raw);
    const result=request.method==='Network.getAllCookies'?{cookies:clCookies}:{result:{value:request.params.expression.includes('Object.entries(localStorage)')?clStorage:1}};
    queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,result})}));
  }
  close() {}
}
const clRecord={...record,plat:'创量',port:45002,authProof:clProof,verifiedHost:'cl.mobgi.com'};
const clFetcher=async url=>url.endsWith('/json/list')
  ? {ok:true,json:async()=>[{type:'page',url:'https://cl.mobgi.com/home',webSocketDebuggerUrl:'ws://fixture-cl'}]}
  : {ok:true,json:async()=>[]};
const clReady=await checkVerifiedSession(clRecord,'fixture-version',{fetcher:clFetcher,Socket:ClSocketFixture});
check('CL same-process session passes the actual retained-session consumer',()=>assert.equal(clReady.ok,true));
const clMissingProof=await checkVerifiedSession({...clRecord,authProof:''},'fixture-version',{fetcher:clFetcher,Socket:ClSocketFixture});
check('CL session without issuance proof is rejected',()=>assert.equal(clMissingProof.reason,'session-auth-proof-missing'));
const clPortDown=await checkVerifiedSession(clRecord,'fixture-version',{fetcher:async()=>({ok:false}),Socket:ClSocketFixture});
check('CL session after process loss is rejected before CDP',()=>assert.equal(clPortDown.reason,'session-port-down'));


const manualScope = {ebpid:'123456',libId:'654321'};
const detail = 'https://business.oceanengine.com/ebp/asset/dpa/platform/library/654321/detail?ebpid=123456';
check('manual detail matches exact library and organization with or without UUID', () => {
  assert(isOceanLibraryDetail(detail,manualScope.ebpid,manualScope.libId));
  assert(isOceanLibraryDetail(detail+'&uuid=fixture',manualScope.ebpid,manualScope.libId));
  assert(!isOceanLibraryDetail(detail+'&ebpid=999999',manualScope.ebpid,manualScope.libId));
  assert(!isOceanLibraryDetail(detail.replace('/detail','/product/new'),manualScope.ebpid,manualScope.libId));
});
check('manual library resolves a unique organization from the exact library tabs', () => {
  const page = url => ({type:'page',url});
  assert.equal(selectedOceanLibraryOrg([page(detail),page(detail+'&uuid=fixture'),page(detail.replace('/654321/','/999999/'))],manualScope.libId), '123456');
  assert.throws(()=>selectedOceanLibraryOrg([page(detail),page(detail.replace('123456','999999'))],manualScope.libId),/多个组织/);
  assert.throws(()=>selectedOceanLibraryOrg([page(detail.replace('/654321/','/999999/'))],manualScope.libId),/打开商品库/);
});
let opened = detail;
const manual = {ev:async expr => expr === 'location.href' ? opened : ['123456'], send:async () => assert.fail('Do not navigate away from the manually opened page')};
await assertOceanDetailScope(manual,manualScope); checks++;
opened=detail.replace('/654321/','/999999/');
await assert.rejects(() => assertOceanDetailScope(manual,manualScope), /商品库详情页未就绪/); checks++;
async function autoLibraryFixture(roots, visibleOrganizations, expectedOrg) {
  const opened = [], pages = [{type:'page',url:'https://business.oceanengine.com/ebp/home'}];
  let current = pages[0].url;
  const ctx = {
    pages,
    send:async (method,{url}) => {
      assert.equal(method,'Page.navigate');
      opened.push(url);
      current=url;
    },
    ev:async expression => {
      if (expression.includes('get_root_ebp')) return roots;
      if (expression === 'location.href') return current;
      const org=new URL(current).searchParams.get('ebpid');
      return {url:current,rows:visibleOrganizations.includes(org) ? ['商品库 ID：654321'] : []};
    },
  };
  const org=await prepareOceanLibrary(ctx,manualScope.libId,{expectedOrg,sleep:async()=>{}});
  return {org,opened};
}
const one=await autoLibraryFixture(['123456'],[]);
check('single accessible organization opens detail without going through the list',()=>assert.deepEqual(one,{org:'123456',opened:[detail]}));
const many=await autoLibraryFixture(['999999','123456'],['123456']);
check('multiple organizations use exact library visibility and then open its detail',()=>assert.equal(many.opened.at(-1),detail));
await assert.rejects(()=>autoLibraryFixture(['999999','123456'],['999999','123456']),/多个巨量组织/); checks++;
const verify=await autoLibraryFixture(['999999','123456'],[],'123456');
check('verify reopens the detail under the organization found during ingest',()=>assert.deepEqual(verify,{org:'123456',opened:[detail]}));
await assert.rejects(()=>autoLibraryFixture(['999999'],[],'123456'),/无权访问/); checks++;
// Older deployment panels have a different save API; this mode verifies only the shared live-session boundary.
if (process.argv.includes('--session-only')) {
  console.log('account-pool-session: '+checks+'/'+checks+' passed; actual session guard, fixtures only');
  process.exit(0);
}

let navs = 0, mockRoots = ['123456'], mockPage = { ebpid:'123456',rows:['Fixture Library ID：654321'] };
const ocean = { send:async () => { navs++; return {}; },ev:async expression => expression.includes('get_root_ebp') ? mockRoots : mockPage };
const scope = await assertOceanScope(ocean,{ebpid:'123456',libId:'654321',sleep:async()=>{},rounds:1});
check('exact organization and library pass through real shared scope gate', () => assert.equal(scope.libId,'654321'));
mockRoots = ['999999']; const beforeNav = navs;
await assert.rejects(() => assertOceanScope(ocean,{ebpid:'123456',libId:'654321',sleep:async()=>{},rounds:1}), /organization-not-owned/); checks++;
check('wrong organization never even navigates library', () => assert.equal(navs,beforeNav));
mockRoots = ['123456']; mockPage = {ebpid:'999999',rows:['ID：654321']};
await assert.rejects(() => assertOceanScope(ocean,{ebpid:'123456',libId:'654321',sleep:async()=>{},rounds:1}), /organization-mismatch/); checks++;
mockPage = {ebpid:'123456',rows:['ID：6543210']};
await assert.rejects(() => assertOceanScope(ocean,{ebpid:'123456',libId:'654321',sleep:async()=>{},rounds:1}), /not-owned-or-not-visible/); checks++;

const panel = source('./panel/panel.mjs');
// Real save validation has no production-login dependency in this executable slice.
let selectedCalls = [], approved = true;
const prelogin = vm.createContext({ selectedSession:async (platform,account,credentials) => { selectedCalls.push({platform,account,credentials}); return approved ? {ok:true,port:45010,lease:{key:'fixture'}} : {ok:false,error:'login-test-required'}; } });
vm.runInContext(section(panel,'async function accSetPreLogin(','// ── 档分商品表') + ';globalThis.run=accSetPreLogin;',prelogin);
const draft = { acc:'A',libIn:true,sysCred:{cl:{account:'fixture-cl',password:'fixture-secret'},ocean:{account:'fixture-ocean',password:'fixture-secret'}} };
const pre = await prelogin.run(draft,new Map());
check('save only verifies the two explicit scratch sessions', () => { assert.equal(pre.ok,true); assert.equal(selectedCalls.map(x=>x.platform).join(','),'创量,巨量'); });
approved = false; const refused = await prelogin.run(draft,new Map());
check('missing test session returns without production login or ensure', () => assert.equal(refused.error,'login-test-required'));

// Execute real ingestion code with deliberately wrong legacy production port.
let dispatched = [], sessionOK = true;
const set = {id:'bid-2',acc:'A',chain:'std',libId:'654321',libIn:true,sysCred:draft.sysCred,plats:{知乎:{}}};
const ingestion = vm.createContext({ systemLoginConfigured, process:{env:{L1_PROBE_ALLOW:'1'}},String,JSON,Date,path,PROJECT_ROOT:'/fixture', L4_ACC:()=>['A'], L1_PLATS:{zh:{name:'知乎'}}, L4_CFG:{A:{port:9225,nbPort:9286,libId:'wrong-production-library',ebpid:'123456',nbEbpId:'123456'}}, bSetOf:()=>set, assertExecutionContext:()=>({}), selectedSession:async()=>sessionOK?{ok:true,port:45020,record:{plat:'巨量',authProof:'fixture-proof'}}:{ok:false,error:'account-mismatch'}, holdWorkPort:()=>({}), fs:{existsSync:()=>true}, pickContract:JSON.parse, l1Spawn:async(file,args,env)=>{dispatched.push({file,args,env});return{exitCode:0,stdout:JSON.stringify({书名:'fixture-book',商品行ID:'777777',商品行名:'fixture-book',复用:true}),stderr:''};} });
vm.runInContext(section(panel,'async function nbIngestOnce(','// 串行泵')+';globalThis.run=nbIngestOnce;',ingestion);
const request = {book:'fixture-book',acc:'A',platform:'zh',chain:'std',accSet:'bid-2',accSetContext:{},startCh:'1',mark:'1',confirmReal:true};
const ingested = await ingestion.run(request);
check('real ingest dispatch uses verified set port, credentials and exact library', () => { assert.equal(ingested.ok,true); assert.equal(dispatched.length,1); assert.equal(dispatched[0].env.OCEAN_PORT,'45020'); assert.equal(dispatched[0].env.OCEAN_USER,'fixture-ocean'); assert.equal(dispatched[0].env.OCEAN_LIB,'654321'); assert.equal(dispatched[0].env.OCEAN_REQUIRE_LIB_ID,'1'); });
sessionOK = false; const countBefore = dispatched.length;
const mismatch = await ingestion.run(request);
check('wrong session blocks before ensure, upload or product spawn', () => { assert.equal(mismatch.error,'account-mismatch'); assert.equal(dispatched.length,countBefore); });

// Exercise the real short-gate/work/finally protocol with a bounded in-memory lease boundary.
const held = new Map(); let tick = 0;
const work = vm.createContext({ AsyncLocalStorage, randomUUID:()=>String(++tick), ownsLease:lease=>held.get(lease.key)===lease,
  acquireLease:(key)=>{if(held.has(key))return null;const lease={key};held.set(key,lease);return lease;}, releaseLease:lease=>{if(lease&&held.get(lease.key)===lease)held.delete(lease.key);} });
vm.runInContext(section(panel,'const ACCOUNT_WORK =','async function selectedSession(')+';globalThis.api={withAccountWork,holdWorkPort};',work);
let releaseFirst, started;
const startedPromise = new Promise(resolve => {started=resolve;});
const active = work.api.withAccountWork('A','fixture',async()=>{work.api.holdWorkPort(45000);started();await new Promise(resolve=>{releaseFirst=resolve;});});
await startedPromise;
check('work registers account marker before asynchronous body', () => { assert([...held.keys()].some(k=>k.startsWith('work:A:'))); assert(held.has('port:45000')); assert(!held.has('accset:A')); });
await assert.rejects(()=>work.api.withAccountWork('A','conflict',async()=>{work.api.holdWorkPort(45000);}),/port-busy/); checks++;
releaseFirst(); await active;
check('success and conflicting operation release only owned resources', () => assert.equal(held.size,0));
await assert.rejects(()=>work.api.withAccountWork('A','failure',async()=>{work.api.holdWorkPort(45000);throw new Error('fixture-error');}),/fixture-error/); checks++;
check('throw path releases account work and port leases', () => assert.equal(held.size,0));
check('saved and unknown states cannot use the old exit-code refund path', () => { assert(panel.includes('const receipt = parseSaveState(out)')); assert(panel.includes("else if (receipt.canRelease && (!autoSubmit || receipt.stage !== 'direct-submit' || submitState.status === 'failed'))")); assert(!section(panel,'async function l4RunGatedOnce(','// ── 总控端口 API').includes('if (r && r.exitCode === 5')); });
let portRequests = 0;
const early = vm.createContext({ l4Run: async (row, options) => { assert.equal(options.preflightOnly, true); return { ok: false, error: 'acc-set-context-changed' }; }, l4TakePort: async () => { portRequests++; throw new Error('must not probe or heal'); } });
vm.runInContext(section(panel, 'async function l4RunGatedOnce(', '// Recovery permissions') + ';globalThis.run=l4RunGatedOnce;', early);
const earlyResult = await early.run({}, { acc: 'A' });
check('stale L4 rows refuse before port selection, healing or browser spawn', () => { assert.equal(earlyResult.error, 'acc-set-context-changed'); assert.equal(portRequests, 0); });
console.log(`account-pool-identity: ${checks}/${checks} passed; fixtures only, zero login or platform/business writes`);
