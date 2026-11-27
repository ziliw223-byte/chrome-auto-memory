#!/usr/bin/env node
// Pure fixtures: no filesystem writes, registry reads, process spawn, Chrome or network.
import assert from 'node:assert/strict';
import path from 'node:path';
import { deliveryAwemeSelection, resolveL4LedgerScope } from './l4-ledger-scope.mjs';

let checks = 0;
const check = (name, work) => { work(); checks++; };
const root = path.resolve('/fixture', 'project');
const registry = [
  { id: 'bid-1', acc: 'A', chain: 'std', builtin: true },
  { id: 'bid-2', acc: 'A', chain: 'std', libId: '123456', libIn: false },
  { id: 'bid-3', acc: 'A', chain: 'std', libId: '123456', libIn: true },
  { id: 'nbid-1', acc: 'A', chain: 'nb', libId: '123456', libIn: true, nbMode: 'rotate' },
  { id: 'nbid-2', acc: 'A', chain: 'nb', libId: '123456', libIn: false, nbMode: 'reuse' },
  { id: 'nbid-1', acc: 'B', chain: 'nb', libId: '654321', libIn: false },
  { id: 'bid-1', acc: 'B', chain: 'std', libId: '654321', libIn: false },
];
const calls = [];
const defaults = (acc, chain) => {
  calls.push(['combo', acc, chain]);
  const noProductTable = chain === 'nb' && ['A', 'C'].includes(acc);
  return { account: acc, ledger: path.join(root, 'runner', `default-${acc}-${chain}.json`),
    libFile: noProductTable ? '' : path.join(root, 'runner', 'assets', `default-${acc}.tsv`),
    axis: ['fixture-1', 'fixture-2'], noProductTable };
};
const dependencies = { root, servedAccounts: ['A', 'B'], comboFiles: defaults,
  lookup: (id, acc, chain) => { calls.push(['lookup', id, acc, chain]); return registry.find(e => e.id === id && e.acc === acc && e.chain === chain) || null; } };
const scope = (input, overrides = {}) => resolveL4LedgerScope(input, { ...dependencies, ...overrides });

check('WeChat target explains missing, insufficient and unauthorized selections; seed is exempt', () => {
  const awemes = Array.from({length:6}, (_, index) => ({id:String(index+1), name:'fixture'}));
  const ids = awemes.map(row => row.id);
  const target = { route:'wechat', cid:'cid-3', orangeSeedCid:'cid-7', pool:[{id:'1'},{id:'2'}],
    awemeBindings:{1:awemes, 2:awemes} };
  const verify = (selectedAwemeIds, message) => assert.throws(() => deliveryAwemeSelection({...target, selectedAwemeIds}),
    error => error.code === 'wechat-aweme-selection-required' && /CID cid-3/.test(error.message) && message.test(error.message));
  verify(undefined, /尚未保存/);
  verify(ids.slice(0, 5), /仅保存 5 个/);
  verify([...ids.slice(0, 5), '7'], /未通过共同授权校验/);
  assert.deepEqual(deliveryAwemeSelection({...target, selectedAwemeIds:ids}), new Set(ids));
  assert.equal(deliveryAwemeSelection({...target, cid:'cid-7'}), null);
});

check('default std preserves exact chain and never queries the registry', () => {
  calls.length = 0;
  const value = scope({ acc: 'A', chain: 'std' });
  assert.equal(value.entry, null); assert.equal(value.set, '');
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'default-A-std.json'));
  assert.deepEqual(calls, [['combo', 'A', 'std']]);
  assert.equal(value.accountPool.applicable, false);
});
check('default NB retains noProductTable and default rotation scope', () => {
  const value = scope({ acc: 'A', chain: 'nb' });
  assert.equal(value.combo.noProductTable, true); assert.equal(value.combo.libFile, '');
  assert.equal(value.accountPool.applicable, true); assert.equal(value.accountPool.set, '');
});
check('B default NB retains its existing product-table route', () => {
  const value = scope({ acc: 'B', chain: 'nb' });
  assert.equal(value.combo.noProductTable, false); assert.equal(value.accountPool.applicable, false);
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'default-B-nb.json'));
});
check('builtin std resolves its own default account and chain', () => {
  const value = scope({ acc: 'A', chain: 'std', set: 'bid-1' });
  assert.equal(value.entry.builtin, true); assert.equal(value.combo.ledger, path.join(root, 'runner', 'default-A-std.json'));
});
check('custom std without ingest uses its set product table and ledger', () => {
  const value = scope({ acc: 'A', chain: 'std', set: 'bid-2' });
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'cl-combo-accset-a-bid-2.json'));
  assert.equal(value.combo.libFile, path.join(root, 'runner', 'assets', 'accset-lib-a-bid-2.tsv'));
  assert.equal(value.combo.noProductTable, false); assert.equal(value.accountPool.applicable, false);
});
check('CIDs share the parent product table and each start with their own ledger', () => {
  const lookup = id => (set, acc, chain) => ({...registry.find(row => row.id===set && row.acc===acc && row.chain===chain),cid:id,cidIdentity:'group-'+id});
  const first = scope({acc:'A',chain:'nb',set:'nbid-2'}, {lookup:lookup('cid-1')});
  const second = scope({acc:'A',chain:'nb',set:'nbid-2'}, {lookup:lookup('cid-2')});
  assert.equal(first.cid,'cid-1');
  assert.equal(first.combo.libFile,second.combo.libFile);
  assert.notEqual(first.combo.ledger,second.combo.ledger);
  assert.equal(first.accountPool.applicable,false);
});
check('custom std with ingest is axis-only without loading products', () => {
  const value = scope({ acc: 'A', chain: 'std', set: 'bid-3' });
  assert.equal(value.combo.noProductTable, true); assert.equal(value.combo.libFile, '');
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'cl-combo-accset-a-bid-3.json'));
});
check('custom NB rotate uses its own combination ledger and rotation set', () => {
  const value = scope({ acc: 'A', chain: 'nb', set: 'nbid-1' });
  assert.equal(value.combo.noProductTable, true); assert.equal(value.combo.libFile, '');
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'cl-combo-accset-a-nbid-1.json'));
  assert.equal(value.accountPool.set, 'nbid-1'); assert.equal(value.accountPool.mode, 'rotate');
});
check('custom NB reuse without ingest uses its set table and cycle mode', () => {
  const value = scope({ acc: 'A', chain: 'nb', set: 'nbid-2' });
  assert.equal(value.combo.noProductTable, false); assert.equal(value.accountPool.mode, 'reuse');
  assert.equal(value.combo.libFile, path.join(root, 'runner', 'assets', 'accset-lib-a-nbid-2.tsv'));
});
check('same set ID on two accounts keeps combination paths distinct', () => {
  const a = scope({ acc: 'A', chain: 'nb', set: 'nbid-1' });
  const b = scope({ acc: 'B', chain: 'nb', set: 'nbid-1' });
  assert.notEqual(a.combo.ledger, b.combo.ledger); assert.equal(b.accountPool.acc, 'B');
  assert.equal(b.accountPool.applicable, true); assert.equal(b.accountPool.mode, 'rotate');
});
check('edited bid-1 is a custom set instead of builtin default', () => {
  const value = scope({ acc: 'B', chain: 'std', set: 'bid-1' });
  assert.equal(value.combo.ledger, path.join(root, 'runner', 'cl-combo-accset-b-bid-1.json'));
});
check('unknown or deleted explicit set never calls default combo resolver', () => {
  calls.length = 0; assert.throws(() => scope({ acc: 'A', chain: 'std', set: 'bid-99' }), { code: 'acc-set-stale' });
  assert(!calls.some(x => x[0] === 'combo'));
});
check('wrong chain never falls back to the selected account default', () => {
  calls.length = 0; assert.throws(() => scope({ acc: 'A', chain: 'nb', set: 'bid-2' }), { code: 'acc-set-stale' });
  assert(!calls.some(x => x[0] === 'combo'));
});
check('lookup returning another account is rejected', () => {
  assert.throws(() => scope({ acc: 'B', chain: 'std', set: 'bid-2' }, { lookup: () => registry[1] }), { code: 'acc-set-stale' });
});
check('lookup returning another ID is rejected', () => {
  assert.throws(() => scope({ acc: 'A', chain: 'std', set: 'bid-99' }, { lookup: () => registry[1] }), { code: 'acc-set-stale' });
});
check('cross-machine account is rejected before querying any dependency', () => {
  calls.length = 0; assert.throws(() => scope({ acc: 'C', chain: 'std' }), { code: 'account-not-served' });
  assert.equal(calls.length, 0);
});
check('invalid account and omitted servedAccounts fail closed', () => {
  assert.throws(() => scope({ acc: 'D', chain: 'std' }), { code: 'bad-account' });
  assert.throws(() => scope({ acc: 'A', chain: 'std' }, { servedAccounts: undefined }), { code: 'account-not-served' });
});
check('missing chain is rejected instead of resetting both chains', () => {
  assert.throws(() => scope({ acc: 'A' }), { code: 'bad-chain' });
});
check('set traversal is rejected before lookup', () => {
  calls.length = 0; assert.throws(() => scope({ acc: 'A', chain: 'std', set: '../bid-2' }), { code: 'bad-set' });
  assert.equal(calls.length, 0);
});
check('malformed library or libIn setting cannot use the default product table', () => {
  for (const override of [{ libId: '' }, { libIn: 'false' }]) {
    assert.throws(() => scope({ acc: 'A', chain: 'std', set: 'bid-2' }, { lookup: () => ({ ...registry[1], ...override }) }), /acc-set-lib-/);
  }
});
check('unconfigured or cross-account default ledger fails closed', () => {
  assert.throws(() => scope({ acc: 'A', chain: 'std' }, { comboFiles: () => ({}) }), { code: 'ledger-config-missing' });
  assert.throws(() => scope({ acc: 'A', chain: 'std' }, { comboFiles: () => ({ account: 'B', ledger: '/fixture/wrong.json' }) }), { code: 'ledger-account-mismatch' });
});
check('invalid NB mode is rejected', () => {
  assert.throws(() => scope({ acc: 'A', chain: 'nb', set: 'nbid-1' }, { lookup: () => ({ ...registry[3], nbMode: 'other' }) }), { code: 'acc-set-pool-mode-invalid' });
});
check('resolver never mutates registry entries or source combo configuration', () => {
  const entry = Object.freeze({ ...registry[1] });
  const base = Object.freeze({ account: 'A', ledger: '/fixture/default.json', libFile: '/fixture/default.tsv', axis: Object.freeze(['one']) });
  const value = scope({ acc: 'A', chain: 'std', set: 'bid-2' }, { lookup: () => entry, comboFiles: () => base });
  assert.equal(base.ledger, '/fixture/default.json'); assert.equal(value.entry, entry);
  assert.notEqual(value.combo, base); assert.equal(value.combo.axis, base.axis);
});
console.log(`l4-ledger-scope-selftest: ${checks}/${checks} passed; pure fixtures, zero network or writes`);
