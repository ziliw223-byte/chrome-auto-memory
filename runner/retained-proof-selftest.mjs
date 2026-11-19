// Pure production helpers with a synthetic native auth endpoint; no browser or network.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { retainedProof, diagnoseRetainedProof } from './retained-session.mjs';
let checks = 0;
const check = fn => { fn(); checks++; };
const secret = 'fixture-token-never-output';
function fixture({ token = secret, alternate = false, identity = 'fixture-agent', http = 200, origin = 'https://gaia.zhangyue.com', pathname = '/promotion-config/promotion-link-list', cookies = [], localExtra = {}, sessionExtra = {}, rotate = false } = {}) {
  let tokenReads = 0, requests = 0;
  const backing = { ...(token ? { [alternate ? 'zyToken' : 'token']: token } : {}), ...localExtra };
  const storage = values => Object.defineProperty({ ...values }, 'getItem', { enumerable: false, value: key => values[key] || null });
  const context = vm.createContext({ location: { origin, pathname }, localStorage: storage(backing), sessionStorage: storage(sessionExtra), fetch: async (url, options) => {
    requests++; assert.equal(url, '/gaia/v1/open_api/user'); assert.equal(options.credentials, 'include'); assert.equal(options.headers.Authorization, 'Bearer ' + token);
    return { ok: http === 200, json: async () => ({ body: identity ? { agent_id: identity } : {} }) };
  } });
  return { requests: () => requests, ctx: {
    send: async method => { assert.equal(method, 'Network.getAllCookies'); return { cookies }; },
    ev: async expression => {
      const result = await vm.runInContext(expression, context);
      if (expression.startsWith('({origin:location.origin,token:')) { tokenReads++; if (rotate && tokenReads === 2) return { ...result, token: secret + '-rotated' }; }
      return result;
    }
  } };
}
const base = fixture();
const proof = await retainedProof(base.ctx, { platform: '掌阅', expectedFingerprint: 'fixture-agent' });
check(() => assert.match(proof, /^[a-f0-9]{64}$/));
check(() => assert.equal(base.requests(), 1));
const analytic = fixture({ localExtra: { analytics: 'changed-statistics', randomPreference: 'changed' }, sessionExtra: { sessionCounter: '2' }, cookies: [{ name: 'analytics', value: 'different' }] });
const analyticProof = await retainedProof(analytic.ctx, { platform: '掌阅', expectedFingerprint: 'fixture-agent' });
check(() => assert.equal(analyticProof, proof));
const credentialProof = await retainedProof(fixture({ token: secret + '-different' }).ctx, { platform: '掌阅' });
check(() => assert.notEqual(credentialProof, proof));
const identityProof = await retainedProof(fixture({ identity: 'different-agent' }).ctx, { platform: '掌阅' });
check(() => assert.notEqual(identityProof, proof));
const alternateProof = await retainedProof(fixture({ alternate: true }).ctx, { platform: '掌阅' });
check(() => assert.equal(alternateProof, proof));
for (const [options, expected] of [[{ token: '' }, /retention-auth-proof-missing/], [{ http: 401 }, /retention-auth-proof-missing/], [{ identity: '' }, /retention-auth-proof-missing/], [{ identity: 'different-agent' }, /retention-identity-changed/], [{ origin: 'https://wrong.invalid' }, /retention-origin-mismatch/], [{ rotate: true }, /retention-token-changed/]]) {
  await assert.rejects(() => retainedProof(fixture(options).ctx, { platform: '掌阅', expectedFingerprint: 'fixture-agent' }), expected); checks++;
}
check(() => assert.equal(typeof proof, 'string'));
const autoGaia = await retainedProof(fixture().ctx);
check(() => assert.equal(autoGaia, proof));
await assert.rejects(() => retainedProof(fixture({ pathname: '/login' }).ctx), /retention-auth-proof-missing/); checks++;
await assert.rejects(() => retainedProof(fixture({ origin: 'https://ecom.zhihu.com' }).ctx), /session-auth-proof-missing/); checks++;
const summary = await diagnoseRetainedProof(fixture({ localExtra: { [secret]: secret, analytics: secret }, sessionExtra: { authSecret: secret } }).ctx);
check(() => assert.equal(summary.ok, true));
check(() => assert.equal(summary.cookieCount, 0));
check(() => assert.equal(summary.legacyCookiePrerequisiteMet, false));
check(() => assert.equal(summary.local.token, true));
check(() => assert.equal(summary.local.count, 3));
check(() => assert.equal(summary.local.authLikeCount, 2));
check(() => assert.equal(summary.local.analyticsLikeCount, 1));
check(() => assert(!JSON.stringify(summary).includes(secret)));
const badCookie = await diagnoseRetainedProof({ send: async () => { throw Error(secret); }, ev: async () => { throw Error('must not run'); } });
check(() => assert.equal(badCookie.error, 'retention-cookie-read-failed'));
check(() => assert(!JSON.stringify(badCookie).includes(secret)));
const badStorage = await diagnoseRetainedProof({ send: async () => ({ cookies: [] }), ev: async () => { throw Error(secret); } });
check(() => assert.equal(badStorage.error, 'retention-storage-read-failed'));
check(() => assert(!JSON.stringify(badStorage).includes(secret)));
const fqCookies = [
  { name: 'sessionid', value: 'fixture-session', domain: '.changdupingtai.com', path: '/' },
  { name: 'sessionid_ss', value: 'fixture-session-ss', domain: 'changdupingtai.com', path: '/' },
  { name: 'uid_tt', value: 'fixture-user', domain: '.changdupingtai.com', path: '/' },
  { name: 'uid_tt_ss', value: 'fixture-user', domain: '.changdupingtai.com', path: '/' },
];
function fqFixture({ cookies = fqCookies, origin = 'https://www.changdupingtai.com', pathname = '/page/home', packages = ['fixture-app'], http = 200, rotate = false, telemetry = 'initial' } = {}) {
  let reads = 0, requests = 0;
  const storage = values => Object.defineProperty({ ...values }, 'getItem', { enumerable: false, value: key => values[key] || null });
  const context = vm.createContext({ location: { origin, pathname }, localStorage: storage({ __tea: telemetry }), sessionStorage: storage({ AppInfo: telemetry }), fetch: async (url, options) => {
    requests++; assert.equal(url, '/novelsale/distributor/get_available_packages/v2/'); assert.equal(options.credentials, 'include');
    return { ok: http === 200, json: async () => ({ code: 0, available_packages: { miniapps: packages.map(app_id => ({ app_id })) } }) };
  } });
  return { requests: () => requests, ctx: {
    send: async (method, options) => { assert.equal(method, 'Network.getCookies'); assert.deepEqual(options.urls, ['https://www.changdupingtai.com/']); reads++;return { cookies: cookies.map((c,i) => ({ ...c, ...(rotate && reads === 2 && i === 0 ? { value: c.value + '-rotated' } : {}) })) }; },
    ev: expression => vm.runInContext(expression, context),
  } };
}
const fqBase = fqFixture(), fqProof = await retainedProof(fqBase.ctx);
check(() => assert.match(fqProof, /^[a-f0-9]{64}$/));
check(() => assert.equal(fqBase.requests(), 1));
const fqTelemetry = await retainedProof(fqFixture({ telemetry: 'changed', cookies: [...fqCookies].reverse().concat({ name: 's_v_web_id', value: 'new', domain: '.changdupingtai.com', path: '/' }) }).ctx);
check(() => assert.equal(fqTelemetry, fqProof));
for (const changed of [fqCookies.map(c => c.name === 'sessionid' ? { ...c, value: 'other-session' } : c),fqCookies.map(c => c.name.startsWith('uid_tt') ? { ...c, value: 'other-user' } : c)]) {
  const changedProof = await retainedProof(fqFixture({ cookies: changed }).ctx); check(() => assert.notEqual(changedProof, fqProof));
}
const changedScope = await retainedProof(fqFixture({ packages: ['other-app'] }).ctx);
check(() => assert.notEqual(changedScope, fqProof));
for (const [options, error] of [
  [{ cookies: [] }, /retention-auth-proof-missing/],
  [{ cookies: fqCookies.filter(c => !c.name.startsWith('sessionid')) }, /retention-auth-proof-missing/],
  [{ cookies: fqCookies.filter(c => !c.name.startsWith('uid_tt')) }, /retention-auth-proof-missing/],
  [{ cookies: fqCookies.map(c => ({ ...c, domain: 'changdupingtai.com.evil.invalid' })) }, /retention-auth-proof-missing/],
  [{ cookies: fqCookies.map(c => c.name === 'uid_tt_ss' ? { ...c, value: 'other-user' } : c) }, /retention-identity-changed/],
  [{ origin: 'https://www.changdupingtai.com.evil.invalid' }, /retention-origin-mismatch/],
  [{ pathname: '/sale/login' }, /retention-auth-proof-missing/],
  [{ http: 401 }, /retention-auth-proof-missing/],
  [{ rotate: true }, /retention-token-changed/],
]) { await assert.rejects(() => retainedProof(fqFixture(options).ctx, { platform: '番茄' }), error); checks++; }
await assert.rejects(() => retainedProof(fqFixture().ctx, { expectedFingerprint: '["wrong-app"]' }), /retention-identity-changed/); checks++;
console.log('retained-proof: ' + checks + '/' + checks + ' passed; production helper/native response fixtures only, zero browser/network');
