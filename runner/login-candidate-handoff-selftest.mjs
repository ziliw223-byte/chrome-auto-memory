// Production request callback and candidate consumer; synthetic leases, no platform requests.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { diagnosticReason } from './accset-diagnostics.mjs';
const source = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const section = (from, to, offset = 0) => { const a = source.indexOf(from, offset), b = source.indexOf(to, a + from.length); assert(a >= 0 && b > a, from); return source.slice(a, b); };
const post = source.indexOf("if (req.method === 'POST' && url.pathname === '/api/accsets') {");
const callback = section('      let body; try { body = JSON.parse(raw); }', '\n    });\n    return;\n  }\n  // L1 候选探针', post);
const candidateSource = section('async function accSetProbeLogin(', 'async function accSetProbePlat(');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
let checks = 0; const check = (value, label) => { assert(value, label); checks++; };
for (const reused of [false, true]) for (const failRelease of [false, true]) {
  const platform = '掌阅', key = 'a'.repeat(64), entered = deferred(), unlock = deferred(), candidateEntered = deferred(), finishCandidate = deferred();
  let workerHeld = false, portHeld = false, successCount = 0, cleanupA = 0, cleanupB = 0, cleanupWorker = 0, mainReply, candidateReply, candidateTask;
  const busy = new Set(), sessions = new Map(), scopes = new AsyncLocalStorage(), messages = [];
  const base = { servedAccount: 'A', plat: platform, slot: '', port: 35000, profile: 'fixture-profile', chromePid: 1234, identity: 'fixture-identity', mode: 'automatic', sessionVersion: 'fixture-version', createdAt: Date.now() };
  if (reused) sessions.set(key, { ...base });
  sessions.flush = () => {};
  const worker = { port: base.port, profile: base.profile, chromePid: base.chromePid };
  const workerFor = async (_p, _a, _s, scope) => {
    if (workerHeld || portHeld) throw Error('session-worker-busy');
    workerHeld = portHeld = true;
    scope.releases.push(async () => { cleanupA++; }, async () => { cleanupWorker++; entered.resolve(); await unlock.promise; workerHeld = portHeld = false; if (failRelease) throw Error('fixture-secret-must-not-escape'); }, async () => { cleanupB++; });
    return worker;
  };
  const load = async (_key, _creds, scope) => {
    if (scope.kind === 'accset-testlogin') return sessions.get(key);
    if (workerHeld || portHeld) throw Error('session-worker-busy');
    workerHeld = portHeld = true;
    scope.releases.push(async () => { workerHeld = portHeld = false; });
    return sessions.get(key);
  };
  const context = vm.createContext({
    path, JSON, Map, Set, Number, String, Date, process: { env: { L1_PROBE_ALLOW: '1' } },
    L4_ACC: () => ['A'], accSetsSupported: () => true, accSetPlatforms: () => [platform], AF_LOGIN_PLATS: new Set([platform]),
    beginAccsetDiagnostic: () => ({ requestId: 'fixture-request', stage() {}, finish() {} }), diagnosticStage: () => 'publish', diagnosticReason,
    ACC_PROBE_BUSY: busy, fhL1Busy: false, LOGIN_TEST_SESSIONS: sessions, LOGIN_TEST_ACTIVE: new Set(), LOGIN_TEST_USES: new Map(),
    ACCOUNT_WORK: scopes, PROJECT_ROOT: '/fixture', MIME: { '.json': 'application/json' }, automaticSession: () => true,
    loginTestKey: () => key, loginTestAlive: async () => true, sessionReusable: () => true, getCurrentSessionVersion: () => 'fixture-version',
    ownsLoginTestProcess: async () => true, verifiedLoginTestSession: async () => ({ ok: true }), holdWorkPort() {}, retireLegacyAutomatic() {},
    writeBrowserSnapshot() {}, refreshSessionReferences() {}, mutationLeases: [], L4_PORTS: { A: [] }, releaseLease() {}, l4ArmIdle() {},
    console: { log() {}, error: message => messages.push(message) },
    ACCOUNT_SESSIONS: { workerFor, load, authenticate: async () => ({ ok: true, parsed: { ok: true, retained: true, port: base.port }, receipt: { identity: base.identity, authProof: 'fixture-proof', authFingerprint: 'fixture-identity' } }), capture: async () => ({ version: 1 }) },
  });
  vm.runInContext(candidateSource + ';globalThis.consume = accSetProbeLogin;', context);
  context.accSetProbeMiniapp = async () => {
    const result = await context.consume(platform, 'A', { account: 'fixture-user', password: 'fixture-secret' }, null);
    check(result.ok, 'actual candidate consumer acquires released worker and port');
    candidateEntered.resolve(); await finishCandidate.promise; return result;
  };
  context.send = (res, _status, text) => {
    const reply = JSON.parse(text);
    if (res.kind === 'login') {
      mainReply = reply;
      if (reply.ok) {
        successCount++;
        check(!workerHeld && !portHeld, 'success is sent only after worker and port release');
        check(!busy.has(platform), 'platform gate opens before successful response');
        candidateTask = run('candidate');
      }
    } else { candidateReply = reply; check(!busy.has(platform) && !workerHeld && !portHeld, 'candidate response is ready for immediate next refresh'); }
    return true;
  };
  const run = kind => {
    const body = kind === 'login' ? { op: 'testlogin', acc: 'A', plat: platform, account: 'fixture-user', password: 'fixture-secret', ownerDraft: 'fixture-owner' } : { op: 'probe', kind: 'miniapp', acc: 'A', plat: platform, loginAccount: 'fixture-user', loginPassword: 'fixture-secret', ownerDraft: 'fixture-owner' };
    const request = Object.create(context); request.raw = JSON.stringify(body); request.res = { kind };
    return vm.runInContext('(async()=>{' + callback + '})()', vm.createContext(request));
  };
  const main = run('login');
  await entered.promise;
  check(mainReply === undefined && successCount === 0, 'paused release cannot publish successful login');
  check(busy.has(platform) && workerHeld && portHeld, 'all gates remain held during asynchronous release');
  unlock.resolve();
  await main;
  check(cleanupA === 1 && cleanupB === 1 && cleanupWorker === 1, 'all releases execute exactly once including failure');
  if (failRelease) {
    check(successCount === 0 && mainReply.ok === false, 'release failure never publishes success');
    check(JSON.stringify(mainReply).includes('session-release-failed'), 'release failure uses fixed safe code');
    check(!JSON.stringify(mainReply).includes('fixture-secret-must-not-escape') && !messages.join('').includes('fixture-secret-must-not-escape'), 'release error does not disclose raw exception');
    check(!busy.has(platform) && !workerHeld && !portHeld, 'failure releases all gates');
  } else {
    await candidateEntered.promise;
    check(busy.has(platform), 'old finally does not delete the next request platform gate');
    check(workerHeld && portHeld, 'next candidate retains its own worker and port');
    finishCandidate.resolve(); await candidateTask;
    check(candidateReply.ok && successCount === 1, 'immediate next candidate finishes once');
    check(!busy.has(platform) && !workerHeld && !portHeld, 'candidate releases its own gates');
  }
}
console.log('login-candidate-handoff: ' + checks + '/' + checks + ' passed; production login/probe callbacks and candidate consumer, synthetic leases only');
