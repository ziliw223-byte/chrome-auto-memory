#!/usr/bin/env node
// Exercise actual panel functions with injected ledger/process boundaries. No production state.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveL4LedgerScope } from './l4-ledger-scope.mjs';

let checks = 0;
const check = (name, work) => { work(); checks++; };
const source = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const block = (start, end) => {
  assert.equal(source.split(start).length, 2, 'unique actual function anchor: ' + start);
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert(b > a, 'actual function end anchor: ' + end);
  return source.slice(a, b);
};
const root = path.resolve('/fixture', 'project');
const registry = [
  { acc: 'A', id: 'bid-2', chain: 'std', libId: '123456', libIn: false, password: 'fixture-secret' },
  { acc: 'A', id: 'bid-3', chain: 'std', libId: '123456', libIn: true, password: 'fixture-secret' },
  { acc: 'B', id: 'nbid-1', chain: 'nb', libId: '654321', libIn: false, nbMode: 'rotate', pool: [{ id: '100001', name: 'fixture' }] },
  { acc: 'B', id: 'nbid-2', chain: 'nb', libId: '654321', libIn: true, nbMode: 'reuse', pool: [{ id: '100002', name: 'fixture' }] },
];
const operations = [], ledgers = new Map();
const combo = {
  comboFiles: (acc, chain) => ({ account: acc, ledger: path.join(root, 'runner', `default-${acc}-${chain}.json`), libFile: '/fixture/default.tsv', noProductTable: acc === 'A' && chain === 'nb', axis: ['fixture-1', 'fixture-2'] }),
  stats(options) { operations.push(['stats', options]); return { mode: options.noProductTable ? 'axis-only' : 'products', next: { p: options.ledger.includes('bid-3') ? 3 : 2, d: 1, secret: 'fixture-secret' }, 已分配: 3, 剩余: options.noProductTable ? null : 5, 台账: options.ledger, secret: 'fixture-secret' }; },
  resetAxis(ledger) { operations.push(['axis', ledger]); const before = ledgers.get(ledger) || { p: 9, d: 2 }; ledgers.set(ledger, { p: 1, d: 2 }); return { file: ledger, backup: ledger + '.bak', before, after: ledgers.get(ledger) }; },
};
const rotate = {
  status(acc, set, options) { operations.push(['pool-status', acc, set, options]); return { pool: options.poolRows?.length || 4, used: 1, remaining: 0, next: 7, allocated: 6, last: [{ password: 'fixture-secret' }], poolPath: '/fixture/private-pool', ledgerPath: '/fixture/private-ledger' }; },
  resetLedger(acc, set) { operations.push(['pool-reset', acc, set]); return { ledgerPath: '/fixture/private-ledger', backup: '/fixture/private-ledger.bak', clearedEntries: 6 }; },
};
const ctx = vm.createContext({ CUSTOMER_PANEL:false, resolveL4LedgerScope, PROJECT_ROOT: root, L4_ACC: () => ['A', 'B'],
  bSetOf: (id, acc, chain) => registry.find(e => e.id === id && e.acc === acc && e.chain === chain) || null,
  MACH: { machine: {} }, resolveRole: () => 'fixture', accLabels: () => ({ A: { name: 'fixture' } }),
  accSetsSupported: a => ['A', 'B', 'C'].includes(a), customerMode: () => false, l4PoolSize: () => 2, FQ_DOM: false });
vm.runInContext(block('// L4 ledger scope helpers:', '// End L4 ledger scope helpers.') + '\nglobalThis.api={state:l4LedgerState,reset:l4LedgerReset,failure:l4LedgerFailure};', ctx);
check('state resolves each selected set independently', () => {
  const first = ctx.api.state({ acc: 'A', chain: 'std', set: 'bid-2' }, combo, rotate);
  const second = ctx.api.state({ acc: 'A', chain: 'std', set: 'bid-3' }, combo, rotate);
  assert.equal(first.scope.set, 'bid-2'); assert.equal(second.scope.set, 'bid-3');
  assert.equal(first.next.p, 2); assert.equal(second.next.p, 3);
  assert.equal(second.mode, 'axis-only'); assert.equal(second.剩余, null);
});
check('state metadata stays available for initial default std request', () => {
  const result = ctx.api.state({}, combo, rotate);
  assert.equal(result.scope.acc, 'A'); assert.equal(result.scope.chain, 'std'); assert.equal(result.scope.set, '');
  assert.equal(result.maxConc, 2); assert.equal(result.fqMode, 'fetch3'); assert.equal(result.accs.length, 2);
});
check('state forwards NB account, set and current pool rows', () => {
  operations.length = 0;
  const result = ctx.api.state({ acc: 'B', chain: 'nb', set: 'nbid-1' }, combo, rotate);
  const call = operations.find(x => x[0] === 'pool-status');
  assert.equal(call[1], 'B'); assert.equal(call[2], 'nbid-1'); assert.equal(call[3].poolRows, registry[2].pool);
  assert.equal(result.accountPoolStatus.mode, 'rotate'); assert.equal(result.accountPoolStatus.remaining, 0);
  assert.equal(result.l4Routes.length, 1); assert.equal(result.l4Routes[0], 'zy');
});
check('reuse status reports cycling without a false exhausted limit', () => {
  const result = ctx.api.state({ acc: 'B', chain: 'nb', set: 'nbid-2' }, combo, rotate);
  assert.equal(result.accountPoolStatus.mode, 'reuse'); assert.equal(result.accountPoolStatus.remaining, null);
  assert.equal(result.accountPoolStatus.next, 7); assert.equal(result.accountPoolStatus.allocated, 6);
});
check('public state strips entry, passwords, private paths and account history', () => {
  const results = [ctx.api.state({ acc: 'A', chain: 'std', set: 'bid-2' }, combo, rotate), ctx.api.state({ acc: 'B', chain: 'nb', set: 'nbid-1' }, combo, rotate)];
  assert(!JSON.stringify(results).includes('fixture-secret')); assert(!JSON.stringify(results).includes('/fixture/'));
  assert(!Object.hasOwn(results[0], 'entry')); assert(!Object.hasOwn(results[1].accountPoolStatus, 'last'));
});
check('unknown or wrong-chain scope never reaches stats or reset', () => {
  operations.length = 0;
  assert.throws(() => ctx.api.state({ acc: 'A', chain: 'std', set: 'bid-99' }, combo, rotate), /acc-set-stale/);
  assert.throws(() => ctx.api.reset({ acc: 'B', chain: 'std', set: 'nbid-1', target: 'axis' }, combo, rotate), /acc-set-stale/);
  assert.equal(operations.length, 0);
});
check('cross-machine account is rejected before ledger use', () => {
  operations.length = 0;
  assert.throws(() => ctx.api.state({ acc: 'C', chain: 'std' }, combo, rotate), /account-not-served/);
  assert.equal(operations.length, 0);
});
check('axis reset touches only the one selected set ledger', () => {
  operations.length = 0;
  const firstLedger = path.join(root, 'runner', 'cl-combo-accset-a-bid-2.json');
  const otherLedger = path.join(root, 'runner', 'cl-combo-accset-a-bid-3.json');
  ledgers.set(firstLedger, { p: 5, d: 2 }); ledgers.set(otherLedger, { p: 8, d: 1 });
  const result = ctx.api.reset({ acc: 'A', chain: 'std', set: 'bid-2', target: 'axis' }, combo, rotate);
  assert.equal(operations.length, 1); assert.equal(operations[0][1], firstLedger);
  assert.equal(ledgers.get(firstLedger).p, 1); assert.equal(ledgers.get(otherLedger).p, 8);
  assert.equal(result.combo.length, 1); assert.equal(result.combo[0].backupCreated, true);
  assert(!JSON.stringify(result).includes('/fixture/'));
});
check('default axis reset uses the specified chain once instead of both chains', () => {
  operations.length = 0;
  ctx.api.reset({ acc: 'A', chain: 'nb', target: 'axis' }, combo, rotate);
  assert.deepEqual(operations, [['axis', path.join(root, 'runner', 'default-A-nb.json')]]);
});
check('B NB account reset forwards exact set without resetting the combo axis', () => {
  operations.length = 0;
  const result = ctx.api.reset({ acc: 'B', chain: 'nb', set: 'nbid-2', target: 'account' }, combo, rotate);
  assert.deepEqual(operations, [['pool-reset', 'B', 'nbid-2']]); assert.equal(result.accLedger.clearedEntries, 6);
  assert(!JSON.stringify(result).includes('/fixture/'));
});
check('std account reset rejects instead of clearing the default NB pool', () => {
  operations.length = 0;
  const result = ctx.api.reset({ acc: 'A', chain: 'std', set: 'bid-2', target: 'account' }, combo, rotate);
  assert.equal(result.ok, false); assert.equal(result.error, 'account-reset-not-applicable'); assert.equal(operations.length, 0);
});
check('ambiguous reset-all target is rejected with zero writes', () => {
  operations.length = 0;
  const result = ctx.api.reset({ acc: 'A', chain: 'std', target: 'all' }, combo, rotate);
  assert.equal(result.error, 'bad-reset-target'); assert.equal(operations.length, 0);
});
check('ledger errors disclose no private path or original content', () => {
  assert(!JSON.stringify(ctx.api.failure(new Error('/fixture/private content'))).includes('/fixture/'));
  assert.equal(ctx.api.failure(Object.assign(new Error('hidden'), { code: 'acc-set-stale' })).error, 'acc-set-stale');
});

// Actual account gate implementation, backed entirely by synthetic in-memory leases.
const leases = new Map(); let serial = 0;
const store = new AsyncLocalStorage();
const work = vm.createContext({ ACCOUNT_WORK: store, Map, randomUUID: () => String(++serial),
  acquireLease(key) { if (leases.has(key)) return null; const lease = { key }; leases.set(key, lease); return lease; },
  releaseLease(lease) { if (leases.get(lease?.key) !== lease) return false; leases.delete(lease.key); return true; },
  leasePrefixActive: prefix => [...leases.keys()].some(key => key.startsWith(prefix)) });
vm.runInContext(block('async function withAccountWork(', 'function holdWorkPort(') + '\nglobalThis.withAccountWork=withAccountWork;', work);
const foreign = { key: 'work:A:other' }; leases.set(foreign.key, foreign);
const busy = await work.withAccountWork('A', 'l4-reset', () => { throw new Error('must not reset'); }, { exclusive: true });
check('active account work blocks reset and retains the foreign lease', () => { assert.equal(busy.error, 'work-busy'); assert.equal(leases.get(foreign.key), foreign); assert(!leases.has('accset:A')); });
leases.delete(foreign.key);
const exclusive = await work.withAccountWork('A', 'l4-reset', async () => {
  assert(leases.has('accset:A'), 'exclusive reset holds start gate while awaiting');
  const concurrent = await store.run(null, () => work.withAccountWork('A', 'ingest', () => { throw new Error('must not spawn'); }));
  return concurrent;
}, { exclusive: true });
check('exclusive reset prevents concurrent start until finally releases its leases', () => { assert.equal(exclusive.error, 'accset-busy'); assert.equal(leases.size, 0); });
await assert.rejects(() => work.withAccountWork('A', 'l4-reset', async () => { throw new Error('injected-reset-failure'); }, { exclusive: true }), /injected-reset-failure/);
check('reset exceptions release owned work and account leases', () => assert.equal(leases.size, 0));

const validation = vm.createContext({ L1_PLATS: { dz: { name: '点众' }, zh: { name: '知乎' } }, l4PlatName: key => key === 'dz' ? '点众' : '知乎', ncBook: name => name.slice(0, 8),
  L4_NC_RE: /^(NB)?【T(.+?)-B(.+?)-P(.+?)-PF(.+?)-E(.+?)-FG(.+)】$/ });
vm.runInContext(block('function l4Validate(', 'async function l4Run(') + '\nglobalThis.validate=l4Validate;', validation);
const row = { book: '样例书', page: 'pages/read', params: '', platform: 'dz', chain: 'std', nc: '【Tfixture-B样例书-P点众-PF中短-E抖小-FG123456】' };
check('point-publication slot is validated and retained without guessing', () => {
  assert.equal(validation.validate(row).v.slot, '');
  assert.equal(validation.validate({ ...row, slot: 'A' }).v.slot, 'A');
  assert.equal(validation.validate({ ...row, slot: 'B' }).v.slot, 'B');
  assert.equal(validation.validate({ ...row, slot: 'C' }).error, 'bad-slot');
  assert.equal(validation.validate({ ...row, platform: 'zh', slot: 'A' }).error, 'bad-slot');
});
check('HTTP routes carry explicit chain/set, exclusive reset and immutable startup build', () => {
  assert(source.includes("chain: String(url.searchParams.get('chain') || 'std')"));
  assert(source.includes("return l4LedgerReset({ ...body, acc }, combo, rotate);"));
  assert(source.includes('}, { exclusive: true });'));
  assert(source.includes('const PANEL_BUILD_INFO = computePublicSourceBuild(PROJECT_ROOT)'));
  assert(source.includes('buildScope: PANEL_BUILD_INFO.buildScope'));
});
console.log(`panel-ledger-scope-selftest: ${checks}/${checks} passed; actual panel functions, zero network or production writes`);
