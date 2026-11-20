import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { QM_BUILD_EXPRESSION, readQmBuildRuntime } from './qm-build-runtime.mjs';
let checks = 0;
const check = (label, fn) => { fn(); checks++; console.log('ok ' + label); };
const bundle = 'VITE_GLOB_APP_PROJECT:"fixture-project",VITE_SIGN_AST:"fixture-private-material",VITE_GLOB_API_URL:"/api",VITE_GLOB_API_URL_PREFIX:"/api"';
function fixture({ declared = ['https://new-media-fx.qimao.com/assets/index.fixture1.js'], observed = [], status = 200, source = bundle, origin = 'https://new-media-fx.qimao.com', pathname = '/backend/data-statistic/summary-data' } = {}) {
  const calls = [], window = {}, document = { querySelectorAll: () => declared.map(src => ({ src })) };
  const ctx = { URL, location: { origin, pathname, href: origin + pathname }, window, document, performance: { getEntriesByType: () => observed.map(name => ({ name })) },
    fetch: async (url, options) => { calls.push({ url, options }); return { ok: status === 200, status, text: async () => source }; } };
  return { calls, window, ev: expression => vm.runInNewContext(expression, ctx) };
}
const early = fixture(); const first = await readQmBuildRuntime(early.ev);
check('entry declared in DOM works before Resource Timing records the first script', () => { assert.equal(first.secretLen, 'fixture-private-material'.length); assert.equal(early.calls.length, 1); assert.equal(early.calls[0].options.method, 'GET'); assert.equal(early.window.__qm_env.secret, 'fixture-private-material'); assert(!JSON.stringify(first).includes('fixture-private-material')); });
const timed = fixture({ declared: [], observed: ['https://new-media-fx.qimao.com/assets/index.fixture2.js?v=1'] });
check('completed resource entry remains a supported fallback', () => assert.equal(timed.calls.length, 0));
assert((await readQmBuildRuntime(timed.ev)).secretLen > 0); checks++;
let clock = 0, attempts = 0;
const delayed = await readQmBuildRuntime(async expression => ++attempts < 3 ? JSON.stringify({ err: 'no-index-js' }) : early.ev(expression), { now: () => clock, pause: async ms => { clock += ms; }, pollMs: 10, timeoutMs: 100 });
check('an unmounted first page is awaited within the same read-only request', () => { assert.equal(attempts, 3); assert.equal(delayed.secretLen, first.secretLen); });
clock = 0; attempts = 0;
const contextRace = await readQmBuildRuntime(async expression => { if (++attempts === 1) throw new Error('Execution context was destroyed'); return early.ev(expression); }, { now: () => clock, pause: async ms => { clock += ms; }, pollMs: 10, timeoutMs: 100 });
check('navigation context replacement is awaited without a login or write', () => { assert.equal(attempts, 2); assert(contextRace.secretLen > 0); });
clock = 0; attempts = 0;
const timeout = await readQmBuildRuntime(async () => { attempts++; return '{"err":"no-index-js"}'; }, { now: () => clock, pause: async ms => { clock += ms; }, pollMs: 10, timeoutMs: 25 });
check('missing entry has a bounded failure instead of an infinite retry', () => { assert.equal(timeout.err, 'no-index-js'); assert.equal(attempts, 3); });
for (const [label, input, code] of [
  ['wrong origin', { origin: 'https://fixture.invalid' }, 'build-page-not-authenticated'],
  ['login page', { pathname: '/backend/login' }, 'build-page-not-authenticated'],
  ['foreign entry', { declared: ['https://fixture.invalid/index.fixture.js'] }, 'no-index-js'],
  ['HTTP failure', { status: 403 }, 'build-script-http-403'],
  ['incomplete constants', { source: 'fixture-no-signing-constants' }, 'build-constants-incomplete'],
]) {
  const ctx = fixture(input); clock = 0;
  const result = await readQmBuildRuntime(ctx.ev, { now: () => clock, pause: async ms => { clock += ms; }, pollMs: 10, timeoutMs: 25 });
  check(label + ' remains a failure', () => { assert.equal(result.err, code); assert.equal(ctx.window.__qm_env, undefined); });
}
await assert.rejects(() => readQmBuildRuntime(async () => { throw new Error('account-mismatch'); }), /account-mismatch/); checks++;
const stalled = await readQmBuildRuntime(() => new Promise(() => {}), { timeoutMs: 10 });
check('a stalled page evaluation also has a bounded failure', () => assert.equal(stalled.err, 'build-read-timeout'));
const runner = fs.readFileSync(new URL('./qm-run1.mjs', import.meta.url), 'utf8');
check('scope check copies page fields that CDP cannot serialize from the reactive object', () => {
  const expected = { projectId: 'fixture-project', appId: 'fixture-app', accountId: 'fixture-account' };
  const user = { userSelectorValue: Object.defineProperties({}, Object.fromEntries(
    Object.entries(expected).map(([key, value]) => [key, { get: () => value }])
  )) };
  const app = { __vue_app__: { config: { globalProperties: { $pinia: { state: { value: { user } } } } } } };
  const start = runner.indexOf('const QM_SCOPE_KEYS');
  const end = runner.indexOf('async function apiInit', start);
  const { read, matches } = vm.runInNewContext(runner.slice(start, end) +
    ';({ read: () => eval(QM_SCOPE_EXPRESSION), matches: qmScopeMatches })', { document: { querySelector: () => app } });
  assert.equal(JSON.stringify(user.userSelectorValue), '{}');
  assert(matches(JSON.parse(JSON.stringify(read())), expected));
  assert(!matches(read(), { ...expected, appId: 'other-app' }));
  user.userSelectorValue = undefined;
  assert.equal(read(), null);
});
check('initial capture and page material restoration use the same production reader', () => { assert.equal((runner.match(/await readQmBuildRuntime\(ev\)/g) || []).length, 2); assert(!runner.includes("const u = performance.getEntriesByType('resource')")); });
for (const outcome of ['delayed', 'wrong-scope', 'wrong-account']) {
  const expected = { projectId: 'fixture-project', appId: 'fixture-app', accountId: 'fixture-account' };
  const scopeStart = runner.indexOf('const QM_SCOPE_KEYS');
  const scopeEnd = runner.indexOf('async function apiInit', scopeStart);
  const postStart = runner.indexOf('const apiPost =');
  const postEnd = runner.indexOf('// API 搜书', postStart);
  let now = 0, reads = 0, submits = 0, locked = false;
  const context = {
    QM_VERIFIED: true, QM_EXPECTED_ANCHOR: expected.accountId, ENVX: expected, capturedAuth: '',
    ws: {}, send() {}, console: { error() {} }, Date: { now: () => now },
    sleep: async ms => { now += ms; },
    pageLockRun: async fn => { locked = true; try { return await fn(); } finally { locked = false; } },
    readQmIdentity: async (_, options) => {
      assert(locked);
      assert.equal(options.expectedId, expected.accountId);
      if (outcome === 'wrong-account') throw new Error('qm-account-mismatch');
    },
    qmPageEnvEnsure: async () => 'ok',
    qmNodeCall: () => assert.fail('verified submission must use the locked browser'),
    ev: async expression => {
      assert(locked);
      if (expression.includes('?.userSelectorValue')) {
        reads++;
        return outcome === 'delayed' && reads > 2 ? expected : { ...expected, appId: 'other-app' };
      }
      assert(expression.includes('qm-page-scope-mismatch'));
      submits++;
      return '{"code":200}';
    },
  };
  const submit = vm.runInNewContext(runner.slice(scopeStart, scopeEnd) + runner.slice(postStart, postEnd) + '\napiPost', context);
  if (outcome === 'delayed') assert.equal((await submit('/fixture', {})).code, 200);
  else await assert.rejects(() => submit('/fixture', {}), outcome === 'wrong-account' ? /qm-account-mismatch/ : /qm-page-scope-not-ready-before-submit/);
  check('verified submit ' + outcome, () => {
    assert.equal(submits, outcome === 'delayed' ? 1 : 0);
    assert.equal(locked, false);
    if (outcome === 'delayed') assert.equal(reads, 3);
    if (outcome === 'wrong-scope') assert.equal(now, 15000);
  });
}
console.log(`qm-build-runtime: ${checks}/${checks} passed; production page checks and mocked browser calls, zero platform requests`);
