// Actual platform identity readers, native-response fixtures and unchanged real runner slices.
// No browser, credentials file, platform request, login or business write.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { readQmIdentity, qmIdentityResponse, qmSelectorScope, QM_IDENTITY_ORIGIN, QM_IDENTITY_PATH } from './qm-identity.mjs';
import { readDzOwner } from './dz-owner.mjs';
import { resolveDzSlotSessions, dzSlotCacheKey } from './dz-slot-session.mjs';
import { assertJzMiniappIdentity } from './jz-identity.mjs';
let checks = 0;
const check = (name, run) => { run(); checks++; };
const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const response = { url: QM_IDENTITY_ORIGIN + QM_IDENTITY_PATH, status: 200, mimeType: 'application/json' };
const selectorPath = '/api/global/platform/top-select';
const userInfo = id => JSON.stringify({ code: 200, data: { account_id: id, account_name: 'fixture-account' } });
function qmFixture({ origin = QM_IDENTITY_ORIGIN, actualId = '101', body = userInfo(actualId), http = 200, mimeType = 'application/json', responseOrigin = QM_IDENTITY_ORIGIN, omit = false, bodyError = false, noisy = false, selector = null } = {}) {
  const listeners = new Set(), commands = [];
  const dispatch = message => listeners.forEach(listener => listener({ data: JSON.stringify(message) }));
  const ws = { addEventListener: (type, fn) => listeners.add(fn), removeEventListener: (type, fn) => listeners.delete(fn) };
  const ctx = { ws, ev: async () => origin + '/backend/data-statistic/summary-data', send: async (method, params) => {
    commands.push({ method, params });
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'old' } } };
    if (method === 'Page.reload') queueMicrotask(() => {
      const emit = (method, params) => dispatch({ method, params });
      const url = responseOrigin + QM_IDENTITY_PATH;
      const api = (requestId, loaderId, frameId, type, end, endpoint = url) => {
        emit('Network.requestWillBeSent', { requestId, loaderId, frameId, type, request: { url:endpoint, method: type === 'Preflight' ? 'OPTIONS' : 'GET' } });
        emit('Network.responseReceived', { requestId, response: { url:endpoint, status: http, mimeType } });
        emit('Network.' + end, { requestId });
      };
      emit('Network.requestWillBeSent', { type: 'Document', frameId: 'main', loaderId: 'new' });
      if (noisy) {
        api('old-abort', 'old', 'main', 'XHR', 'loadingFailed');
        api('old-success', 'old', 'main', 'XHR', 'loadingFinished');
        api('child', 'new', 'child', 'XHR', 'loadingFinished');
        api('options', 'new', 'main', 'Preflight', 'loadingFinished');
      }
      if (selector !== null) api('selector-fixture','new','main','XHR','loadingFinished',responseOrigin+selectorPath);
      if (!omit) api('native-fixture', 'new', 'main', 'XHR', 'loadingFinished');
    });
    if (method === 'Network.getResponseBody') {
      if (bodyError) throw Error('fixture sensitive CDP details');
      return { body: params.requestId === 'selector-fixture' ? selector : params.requestId === 'native-fixture' ? body : userInfo('101'), base64Encoded: false };
    }
    return {};
  } };
  return { ctx, commands, listeners };
}
const same = qmFixture({ noisy: true });
const matching = await readQmIdentity(same.ctx, { expectedId: '101', timeoutMs: 50 });
check('native signed response returns real account ID and removes event listener', () => { assert.equal(matching.accountId, '101'); assert.equal(same.listeners.size, 0); assert.deepEqual(same.commands.map(item => item.method), ['Network.enable', 'Page.getFrameTree', 'Page.reload', 'Network.getResponseBody']); assert.equal(same.commands.at(-1).params.requestId, 'native-fixture'); });
const projectList = [
  {label:'微信小程序',value:'reader_paid_wxminiapp',children:[{label:'全部',value:'0'},{label:'样例阅读',value:'wx-100',children:[{value:'202'},{value:'101'}]}]},
  {label:'抖音小程序',value:'reader_paid_dyminiapp',children:[{label:'样例阅读',value:'dy-200',children:[{value:'303',label:'Qimao07'}]}]},
];
const selector = JSON.stringify({code:200,data:{role:1,project_list:projectList}});
const wechatFixture=qmFixture({selector});
const wx=await readQmIdentity(wechatFixture.ctx,{expectedId:'101',appPlatform:'微信小程序',timeoutMs:50});
check('native selector resolves the verified account even when it is second',()=>assert.deepEqual(
  qmSelectorScope(wx.candidates,'样例阅读','101'),{projectId:'reader_paid_wxminiapp',appId:'wx-100',accountId:'101'}));
check('selector and account use a single fresh page load without clicks',()=>assert.deepEqual(wechatFixture.commands.map(c=>c.method),['Network.enable','Page.getFrameTree','Page.reload','Network.getResponseBody','Network.getResponseBody']));
const dy=await readQmIdentity(qmFixture({selector}).ctx,{expectedId:'101',appPlatform:'抖音小程序',timeoutMs:50});
check('same-name Douyin app uses its own account options',()=>{
  assert.deepEqual(dy.candidates,[{名:'样例阅读',id:'dy-200',projectId:'reader_paid_dyminiapp',accounts:[{id:'303',name:'Qimao07'}]}]);
  assert.equal(qmSelectorScope(dy.candidates,'样例阅读','101'),null);
});
check('selected target can differ from login identity but must belong to the chosen app and platform',()=>{
  const target = {projectId:'reader_paid_dyminiapp',appId:'dy-200',accountId:'303'};
  assert.deepEqual(qmSelectorScope(dy.candidates,'样例阅读','101',target),target);
  assert.equal(qmSelectorScope(wx.candidates,'样例阅读','101',target),null);
  assert.equal(qmSelectorScope(dy.candidates,'样例阅读','101',{...target,accountId:'101'}),null);
});
const optimizerSelector = JSON.stringify({code:200,data:{role:2,project_list:projectList,optimizer_option:[{value:'101'}]}});
const optimizer = await readQmIdentity(qmFixture({selector:optimizerSelector}).ctx,{expectedId:'101',appPlatform:'抖音小程序',timeoutMs:50});
check('optimizer role draws accounts from optimizer_option',()=>assert.deepEqual(
  qmSelectorScope(optimizer.candidates,'样例阅读','101'),{projectId:'reader_paid_dyminiapp',appId:'dy-200',accountId:'101'}));
await assert.rejects(()=>readQmIdentity(qmFixture({selector,actualId:'202'}).ctx,{expectedId:'101',appPlatform:'微信小程序',timeoutMs:50}),/account-mismatch/); checks++;
await assert.rejects(()=>readQmIdentity(qmFixture().ctx,{expectedId:'101',appPlatform:'微信小程序',timeoutMs:30}),/app-selector-response-timeout/); checks++;
const fullPacket = qmFixture();
const directSend = fullPacket.ctx.send;
fullPacket.ctx.send = async (method, params) => { const result = await directSend(method, params); return method === 'Network.getResponseBody' ? { id: 1, result: { body: Buffer.from(result.body).toString('base64'), base64Encoded: true } } : { result }; };
const decodedPacket = await readQmIdentity(fullPacket.ctx, { expectedId: '101', timeoutMs: 50 });
check('same native reader accepts full CDP envelopes and base64 bodies', () => assert.equal(decodedPacket.accountId, '101'));
for (const [label, input, pattern] of [
  ['old document matches but refreshed account differs', { actualId: '202', noisy: true }, /account-mismatch/],
  ['old document only cannot validate', { noisy: true, omit: true }, /response-timeout/],
  ['body read error stays actionable and sanitized', { bodyError: true }, /^Error: qm-identity-body-read-failed$/],
  ['wrong page origin', { origin: 'https://fixture.invalid' }, /page-origin/],
  ['wrong response origin', { responseOrigin: 'https://fixture.invalid' }, /response-origin/],
  ['no native response', { omit: true }, /response-timeout/],
  ['HTML after HTTP200', { body: '<html>fixture login</html>', mimeType: 'text/html' }, /http-or-type/],
  ['malformed JSON', { body: '{' }, /invalid-json/],
  ['business failure', { body: JSON.stringify({ code: 401, data: {} }) }, /business-invalid/],
  ['missing actual ID', { body: JSON.stringify({ code: 200, data: { account_name: 'fixture' } }) }, /business-invalid/],
]) {
  const fixture = qmFixture(input);
  await assert.rejects(() => readQmIdentity(fixture.ctx, { expectedId: '101', timeoutMs: 15 }), pattern); checks++;
  check(label + ' leaves no listener or platform write', () => { assert.equal(fixture.listeners.size, 0); assert(fixture.commands.every(item => ['Network.enable', 'Page.getFrameTree', 'Page.reload', 'Network.getResponseBody'].includes(item.method))); });
}
check('pure native decoder also rejects old identity and non200', () => { assert.throws(() => qmIdentityResponse(response, userInfo('202'), '101'), /mismatch/); assert.throws(() => qmIdentityResponse({ ...response, status: 403 }, userInfo('101'), '101'), /http-or-type/); });

check('native account ID decimal precision survives JSON decoding', () => assert.equal(qmIdentityResponse(response, '{"code":200,"data":{"account_id":1234567890123456789}}', '1234567890123456789').accountId, '1234567890123456789'));
const slotEnv = { DZ_PORT_A: '45001', DZ_PORT_B: '45002', DZ_VERIFIED_SESSION_A: 'fixture-slot-a', DZ_VERIFIED_SESSION_B: 'fixture-slot-b', DZ_ID_ANCHOR_A: '101', DZ_ID_ANCHOR_B: '202' };
const slots = resolveDzSlotSessions(slotEnv);
check('legacy port semantics stay untouched until explicit verified slots', () => { assert.equal(resolveDzSlotSessions({ DZ_PORT: '9228' }), null); assert.throws(() => resolveDzSlotSessions({ DZ_PORT_A: '45001' }), /incomplete/); assert.throws(() => resolveDzSlotSessions({ ...slotEnv, DZ_PORT_B: '45001' }), /independent/); assert.throws(() => resolveDzSlotSessions({ ...slotEnv, DZ_VERIFIED_SESSION_B: slotEnv.DZ_VERIFIED_SESSION_A }), /independent/); });
function dzFixture({ adminId = '101', book = '333', body = '', origin = 'https://admin.wqxsw.com', listStatus = 200 } = {}) {
  const requests = [];
  const ev = async expression => vm.runInNewContext(expression, { URL, location: { origin, pathname: '/admin/', href: origin + '/admin/' }, fetch: async (url, options = {}) => {
    requests.push({ url: String(url), options });
    const add = String(url).includes('/referral/add');
    return { status: add ? 200 : listStatus, url: origin + url, text: async () => add ? (body || '<form><input name="row[admin_id]" value="' + adminId + '"></form>') : JSON.stringify({ rows: book ? [{ bookId: book }] : [], total: book ? 1 : 0 }) };
  } });
  return { ev, requests };
}
for (const slot of ['A', 'B']) {
  const fixture = dzFixture({ adminId: slots[slot].idAnchor });
  const owner = await readDzOwner(fixture.ev, { expectedId: slots[slot].idAnchor });
  check('actual owner comes from hidden add-page admin_id in slot ' + slot, () => { assert.equal(owner.adminId, slots[slot].idAnchor); assert.equal(fixture.requests.length, 2); assert(fixture.requests.every(request => !request.options.method || request.options.method === 'GET')); });
  await assert.rejects(() => readDzOwner(fixture.ev, { expectedId: slots[slot === 'A' ? 'B' : 'A'].idAnchor }), /owner-mismatch/); checks++;
}
for (const [options, pattern] of [[{ book: '' }, /no-book-evidence/], [{ body: '<html>not owner</html>' }, /owner-unavailable/], [{ listStatus: 403 }, /book-http/], [{ origin: 'https://fixture.invalid' }, /owner-origin/]]) {
  await assert.rejects(() => readDzOwner(dzFixture(options).ev, { expectedId: '101' }), pattern); checks++;
}
const cacheBase = { account: 'A', setId: 'bid-2', slot: 'A', session: slots.A.session, port: slots.A.port };
check('cache identity isolates account, set, slot, session and port', () => { const key = dzSlotCacheKey(cacheBase); for (const change of [{ account: 'B' }, { setId: 'bid-3' }, { slot: 'B' }, { session: slots.B.session }, { port: slots.B.port }]) assert.notEqual(key, dzSlotCacheKey({ ...cacheBase, ...change })); assert.equal(key, dzSlotCacheKey(cacheBase)); });
check('JZ anchor is only actual wechat_app_id and is mandatory for selected set', () => { assert.equal(assertJzMiniappIdentity('wx-fixture', 'wx-fixture'), 'wx-fixture'); assert.throws(() => assertJzMiniappIdentity('', 'wx-fixture'), /unavailable/); assert.throws(() => assertJzMiniappIdentity('old-wx', 'wx-fixture'), /mismatch/); assert.throws(() => assertJzMiniappIdentity('wx-fixture', ''), /anchor-required/); });

const qm = read('./qm-run1.mjs'), qenv = read('./qm-env.mjs'), dz = read('./dz-run1.mjs'), jz = read('./jz-api.mjs'), cred = read('./cred-login-test.mjs'), guard = read('./probe-session-guard.mjs');
check('actual QM write boundary rechecks native ID before every POST', () => { const post = qm.slice(qm.indexOf('const apiPost ='), qm.indexOf('async function apiSearchBook(')); assert(post.indexOf('pageLockRun(') >= 0 && post.indexOf('readQmIdentity') > post.indexOf('pageLockRun(') && post.indexOf('readQmIdentity') < post.indexOf('waitForQmScope(')); assert(post.includes('expectedId: QM_EXPECTED_ANCHOR') && qm.includes('qm-account-mismatch')); assert(qenv.includes('if (QM_VERIFIED) return readQmIdentity')); });
check('actual verified QM session cannot relogin or restart production profile', () => { assert(qm.includes('if (!QM_VERIFIED && wsRetry')); assert(qm.includes('verified-qm-auth-unavailable')); assert(qm.includes('verified-qm-session-unavailable')); assert(qenv.includes('verified-qm-session-unavailable')); });
check('actual verified DZ branch owns both ports and never enters legacy login path', () => { const begin = dz.indexOf('  } else if (VERIFIED_SLOTS) {\n    await connect(_port);'), end = dz.indexOf('  } else {', begin); assert(begin > 0 && end > begin); const selected = dz.slice(begin, end); assert(selected.includes('readDzOwner')); assert(!/ensureLogin|ensureSlotAccount|hardRestartPort|reconnect/.test(selected)); assert(dz.includes("dz-verified-session-reconnect-forbidden")); assert(dz.includes('identityKey: dzAuthIdentity()')); });
check('scratch issue, retained reuse and business writes share real identity readers', () => { assert(cred.includes('await readQmIdentity(ctx)')); assert(cred.includes('await readQmIdentity(verify, { expectedId: r.whoami })')); assert(cred.includes('await readDzOwner(ctx.ev)')); assert(cred.includes('await readDzOwner(verify.ev, { expectedId: r.whoami })')); assert(guard.includes('await readQmIdentity(ctx')); assert(guard.includes('await readDzOwner(ev')); assert(guard.includes("'runner/qm-identity.mjs'")); assert(guard.includes("'runner/dz-owner.mjs'")); });
check('JZ compares actual native app identity before library/template access', () => { const proof = jz.indexOf('assertJzMiniappIdentity(realWxApp, selectedJzContext.entry.plats?.九州?.idAnchor)'); assert(proof > jz.indexOf("call('/v1/user/detail'")); assert(proof < jz.indexOf("if (JZ_LIST_ON) {")); });
console.log(`account-pool-platform-identity: ${checks}/${checks} passed; native responses and actual modules only, zero platform writes`);
