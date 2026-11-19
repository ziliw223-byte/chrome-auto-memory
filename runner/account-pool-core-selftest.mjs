// Real modules + synthetic files only. Run on an execution machine, never on the source Mac.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createSaveState, parseSaveState } from './l4-save-state.mjs';
import { setStrategyVariant } from './acc-set-strategy.mjs';
import { resolveTemplate, assertTemplateStructure } from './template-binding.mjs';
import { setPoolPaths, materializeSetPool } from './acc-set-pool.mjs';
import { parseProductTable, mergeProductTable } from './product-axis.mjs';
import { isPrivatePath } from './private-files.mjs';
import { runSetProbe } from './acc-set-probe-core.mjs';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'account-pool-core-'));
fs.writeFileSync(path.join(dir, 'fixture-only'), 'true');
process.env.AP_FILE = path.join(dir, 'absent-account.json');
process.env.ACC_SETS_FILE = path.join(dir, 'registry.json');
let checks = 0;
const check = (name, fn) => { fn(); checks++; };
const child = () => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [new URL('./account-pool-core-child.mjs', import.meta.url).pathname, dir], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  let out = '', err = ''; p.stdout.on('data', b => out += b); p.stderr.on('data', b => err += b); p.once('error', reject);
  p.once('exit', code => code === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(`fixture-child exit=${code}: ${err.slice(-1000)}`)));
});
try {
  const lines = [], emit = createSaveState(line => lines.push(line));
  emit('not-sent'); check('not-sent alone permits release', () => assert.equal(parseSaveState(lines.join('\n')).canRelease, true));
  emit('unknown', '', 'request'); emit('saved', '123', 'verify');
  check('saved facts retain ID, never release, and cannot regress', () => { assert.deepEqual(parseSaveState(lines.join('\n')), { saveState: 'saved', strategyId: '123', stage: 'verify', canRelease: false }); assert.throws(() => emit('not-sent'), /regression/); assert.equal(parseSaveState('').canRelease, false); });
  emit('verified', '123'); check('verified retains occupation', () => assert.equal(parseSaveState(lines.join('\n')).canRelease, false));
  const actual = fs.readFileSync(new URL('./cl-run4.mjs', import.meta.url), 'utf8');
  const unknownStart = actual.indexOf("    if (saved) { console.error"), unknownEnd = actual.indexOf("    if (process.env.CL_NO_SAVE", unknownStart);
  assert(unknownStart >= 0 && unknownEnd > unknownStart);
  const unknownOutput = [], unknownState = createSaveState(line => unknownOutput.push(line)); unknownState('unknown');
  let closedUnknown = 0;
  const uncertain = vm.createContext({ saved: false, saveRequested: true, reportSaveState: unknownState, console: { error() {} }, ws: { close() { closedUnknown++; } }, process: { exit: code => { throw new Error('fixture-exit-' + code); } } });
  assert.throws(() => vm.runInContext(actual.slice(unknownStart, unknownEnd), uncertain), /fixture-exit-1/); checks++;
  check('unknown API save stops before UI fallback and preserves occupation', () => { assert.equal(closedUnknown, 1); assert.equal(parseSaveState(unknownOutput.join('\n')).saveState, 'unknown'); assert.equal(parseSaveState(unknownOutput.join('\n')).canRelease, false); });
  const start = actual.indexOf('      if (hit2) {'), end = actual.indexOf('        // 10. 落台账', start);
  assert(start >= 0 && end > start && actual.indexOf('      if (hit2) {', start + 1) < 0);
  for (const std of [false, true]) {
    const output = [], reportSaveState = createSaveState(line => output.push(line)); reportSaveState('not-sent');
    const context = vm.createContext({ hit2: { strategyId: '987654' }, reportSaveState, ROTATE: !std, ROT: { accId: 'wanted', accName: 'fixture' }, STD_ROTATE: std, STD2: { ids: ['wanted'], n: 1, first: 'fixture', last: 'fixture' }, console: { log() {}, error() {} }, process: { exit: code => { throw new Error('fixture-exit-' + code); } }, clFetch: async () => ({ configAreaData: { selectAccountList: [{ advertiser_id: 'wrong' }] } }) });
    await assert.rejects(vm.runInContext('(async()=>{' + actual.slice(start, end) + '}})()', context), /fixture-exit-4/); checks++;
    check('actual saved account mismatch preserves strategy ID ' + std, () => { const fact = parseSaveState(output.join('\n')); assert.equal(fact.saveState, 'saved'); assert.equal(fact.strategyId, '987654'); assert.equal(fact.canRelease, false); });
  }
  const legacy = fs.readFileSync(new URL('./cl-std-nb.mjs', import.meta.url), 'utf8');
  const legacySaveStart = legacy.indexOf('  // 6. 保存（单次绝不重试）'), legacySaveEnd = legacy.indexOf('  // 7. 回查', legacySaveStart);
  const legacyCheckStart = legacy.indexOf("  if (!hit) throw new Error('回查未见新策略（可能索引滞后）');"), legacyCheckEnd = legacy.indexOf('  console.log(`[done]', legacyCheckStart);
  assert(legacySaveStart >= 0 && legacySaveEnd > legacySaveStart && legacyCheckStart > legacySaveEnd && legacyCheckEnd > legacyCheckStart);
  for (const mismatch of [false, true]) {
    const output = [], reportSaveState = createSaveState(line => output.push(line)); reportSaveState('not-sent');
    const context = vm.createContext({ reportSaveState, payload: {}, PROJECT_NAME: 'fixture-project', mark() {}, console: { log() {}, error() {} }, clPost: async route => route.endsWith('saveStrategy') ? {} : { configAreaData: { createProjectConfig: { projectNameConfig: { accountData: [{ name: mismatch ? 'wrong' : 'fixture-project' }] } } } } });
    const promise = vm.runInContext('(async()=>{let saved=false,saveSent=false;' + legacy.slice(legacySaveStart, legacySaveEnd) + 'const hit={strategyId:"876543"};' + legacy.slice(legacyCheckStart, legacyCheckEnd) + '})()', context);
    if (mismatch) await assert.rejects(promise, /保留占用待核/); else await promise;
    check('actual legacy save receipts retain facts on verification ' + mismatch, () => { const result = parseSaveState(output.join('\n')); assert.equal(result.saveState, mismatch ? 'saved' : 'verified'); assert.equal(result.strategyId, '876543'); assert.equal(result.canRelease, false); });
  }
  const listStart = actual.indexOf('    const CAP_PG = 500;'), listEnd = actual.indexOf('    pk = pickTpl(rowsAll, STRATEGY);', listStart);
  assert(listStart >= 0 && listEnd > listStart);
  for (const [total, short, reject] of [[100, false, false], [50100, false, true], [300, true, true]]) {
    let page = 0;
    const context = vm.createContext({ rowsAll: [], clFetch: async () => ({ total_count: total, list: short && ++page > 1 ? [] : Array.from({ length: 100 }, (_, i) => ({ strategyId: String(i), strategyName: 'fixture' })) }) });
    const work = vm.runInContext('(async()=>{' + actual.slice(listStart, listEnd) + '})()', context);
    if (reject) await assert.rejects(work, /template-list-incomplete/); else await work;
    checks++;
  }
  const fixture = { acc: 'A', id: 'nbid-77', name: 'NB-fixture', chain: 'nb', pool: Array.from({ length: 12 }, (_, i) => ({ id: String(100000 + i), name: 'fixture-' + i })) };
  check('same-name pools and account domains generate distinct stable names', () => { const a = setStrategyVariant(fixture); assert.equal(a, setStrategyVariant(fixture)); assert.notEqual(a, setStrategyVariant({ ...fixture, id: 'nbid-78' })); assert.notEqual(a, setStrategyVariant({ ...fixture, acc: 'B' })); assert.equal(setStrategyVariant({ builtin: true }), ''); });
  const templateRows = [{ strategyName: '常规-点众', strategyId: '2' }, { strategyName: '常规点众', strategyId: '1' }];
  check('exact template beats an earlier normalized candidate independent of order', () => { assert.equal(resolveTemplate(templateRows, '常规点众').strategyId, '1'); assert.equal(resolveTemplate([...templateRows].reverse(), '常规点众').strategyId, '1'); assert.throws(() => resolveTemplate([...templateRows, templateRows[1]], '常规点众'), /ambiguous/); assert.throws(() => resolveTemplate(templateRows, '常规—点众'), /ambiguous/); assert.throws(() => resolveTemplate(templateRows, 'missing'), /missing/); assert.throws(() => resolveTemplate(templateRows, '常规点众', { bindingId: 'other' }), /binding-changed/); });
  const detail = { configAreaData: { selectAccountList: [{ advertiser_id: 'fixture' }], selectedProducts: [{ product_id: 'fixture' }], selectedMicroApp: { instance_id: 'fixture', name: 'fixture' } } };
  check('template detail must support accounts and miniapp', () => { assertTemplateStructure(detail); assert.throws(() => assertTemplateStructure({ configAreaData: { ...detail.configAreaData, selectedMicroApp: null } }), /miniapp/); });
  let detailCalls = 0;
  const probed = await runSetProbe('tpls', ['常规点众'], async (method, route) => { if (route.endsWith('strategyList')) return { code: 0, data: { list: templateRows, total_count: 2 } }; detailCalls++; return { code: 0, data: detail }; });
  check('actual save probe binds same unique template and validates detail', () => { assert.equal(detailCalls, 1); assert.equal(probed.bindings[0].strategyId, '1'); assert.equal(probed.bindings[0].route, 'zy'); });
  fs.writeFileSync(path.join(dir, 'entry-fixture.json'), JSON.stringify(fixture));
  fs.writeFileSync(process.env.ACC_SETS_FILE, JSON.stringify({ sets: [fixture] }));
  const pub = materializeSetPool(fixture, { dir }), other = setPoolPaths({ ...fixture, acc: 'B' }, { dir });
  check('pool publication idempotent and account domains separate', () => { assert.equal(pub.pool, materializeSetPool(fixture, { dir }).pool); assert.notEqual(pub.pool, other.pool); assert.notEqual(pub.ledger, other.ledger); assert.deepEqual(JSON.parse(fs.readFileSync(pub.pool, 'utf8')), fixture.pool); });
  const issued = [];
  for (const count of [2, 5]) {
    const results = await Promise.all(Array.from({ length: count }, child)); issued.push(...results);
    check(count + ' processes publish atomically and allocate distinct accounts', () => { assert.equal(new Set(issued.map(x => x.id)).size, issued.length); assert(results.every(row => row.pool === pub.pool && row.ledger === pub.ledger)); assert(!fs.readdirSync(dir).some(name => name.endsWith('.tmp'))); });
  }
  const old = path.join(dir, 'cl-acc-ledger-' + fixture.id + '.json'); fs.writeFileSync(old, 'fixture-old-bytes');
  check('ambiguous legacy ledger blocks new account-domain use without mutation', () => { assert.throws(() => materializeSetPool(fixture, { dir }), /migration-required/); assert.equal(fs.readFileSync(old, 'utf8'), 'fixture-old-bytes'); }); fs.rmSync(old);
  const oldTable = '1\tA\t100\n2\tB\t200\n3\tC\t300\n';
  const refreshed = mergeProductTable(oldTable, [{ productId: '300', name: 'C' }, { productId: '100', name: 'A' }, { productId: '200', name: 'B' }, { productId: '400', name: 'D' }]);
  check('reimport preserves old p and appends new products', () => assert.deepEqual(parseProductTable(refreshed).map(row => row.productId), ['100', '200', '300', '400']));
  const removed = mergeProductTable(refreshed, [{ productId: '300', name: 'C' }, { productId: '100', name: 'A' }, { productId: '400', name: 'D' }]);
  const { alloc, loadProducts, capacity, stats, commit, release, readLedger } = await import('./combo.mjs');
  const table = path.join(dir, 'table.tsv'), ledger = path.join(dir, 'combo-fixture.json');
  fs.writeFileSync(table, removed); fs.writeFileSync(ledger, JSON.stringify({ seed: { p: 1, d: 2 }, next: { p: 2, d: 1 }, books: {} }));
  check('actual allocator skips deleted p without moving C from p3', () => { const got = alloc('fixture', 'std', { libFile: table, ledger, axis: ['one', 'two'] }); assert.equal(got.p, 3); assert.equal(got.productId, '300'); assert.equal(capacity(loadProducts(table), 2), 6); });
  check('axis-only stats never require a product table', () => { const result = stats({ noProductTable: true, libFile: path.join(dir, 'does-not-exist.tsv'), ledger, axis: ['one', 'two'] }); assert.equal(result.mode, 'axis-only'); assert.equal(result.容量, null); assert.equal(result.剩余, null); assert.equal(result.已分配, 1); });
  const rotate = await import('./cl-acc-rotate.mjs');
  const aLedger = path.join(dir, 'a-reset-fixture.json'), bLedger = path.join(dir, 'b-reset-fixture.json');
  const fixtureBytes = JSON.stringify({ version: 1, next: 2, entries: [{ id: fixture.pool[0].id, state: 'claimed' }] });
  fs.writeFileSync(aLedger, fixtureBytes); fs.writeFileSync(bLedger, fixtureBytes);
  process.env.CL_ACC_POOL = path.join(dir, 'missing-pool.json'); process.env.CL_ACC_LEDGER = aLedger;
  const listingBefore = fs.readdirSync(dir).sort().join('|');
  const status = rotate.status('A', fixture.id, { poolRows: fixture.pool });
  check('NB status uses supplied snapshot without publishing pool or modifying ledger', () => { assert.equal(status.used, 1); assert.equal(status.pool, fixture.pool.length); assert.equal(fs.readFileSync(aLedger, 'utf8'), fixtureBytes); assert.equal(fs.readdirSync(dir).sort().join('|'), listingBefore); });
  const reset = rotate.resetLedger('A', fixture.id);
  check('account reset affects only explicitly resolved ledger', () => { assert.equal(reset.ledgerPath, aLedger); assert.equal(reset.clearedEntries, 1); assert.equal(JSON.parse(fs.readFileSync(aLedger)).entries.length, 0); assert.equal(fs.readFileSync(bLedger, 'utf8'), fixtureBytes); });
  delete process.env.CL_ACC_POOL; delete process.env.CL_ACC_LEDGER;
  const receiptLedger = path.join(dir, 'receipt-fixture.json');
  const savedCombo = alloc('saved fixture', 'nb', { noProductTable: true, ledger: receiptLedger, axis: ['one', 'two'], productId: 'fixture-product' });
  commit(savedCombo.key, 'fail', { ledger: receiptLedger, saveState: 'saved', strategyId: '4444', stage: 'account-verification' });
  check('combo ledger preserves saved ID and stage and never releases it', () => { const rec = readLedger(receiptLedger).books[savedCombo.key]; assert.equal(rec.saveState, 'saved'); assert.equal(rec.strategyId, '4444'); assert.equal(rec.stage, 'account-verification'); assert.equal(release(savedCombo.key, { ledger: receiptLedger, saveState: 'not-sent' }).ok, false); });
  const pendingCombo = alloc('not sent fixture', 'nb', { noProductTable: true, ledger: receiptLedger, axis: ['one', 'two'], productId: 'fixture-product' });
  check('release requires positive unsent proof', () => { assert.equal(release(pendingCombo.key, { ledger: receiptLedger }).ok, false); assert.equal(release(pendingCombo.key, { ledger: receiptLedger, saveState: 'not-sent' }).ok, true); });
  const registry = await import('./acc-sets.mjs');
  const validRegistryBytes = JSON.stringify({ sets: [fixture] });
  fs.writeFileSync(process.env.ACC_SETS_FILE, validRegistryBytes); registry.accSetsReload();
  for (const bad of ['', 'null', '[]', '{"sets":{}}', '{"sets":[{"acc":"D","id":"bid-1","chain":"std"}]}', JSON.stringify({ sets: [fixture, fixture] })]) {
    fs.writeFileSync(process.env.ACC_SETS_FILE, bad);
    check('registry malformed disk fails closed without overwrite ' + bad.length, () => { assert.throws(() => registry.accSetsReload(), /registry-/); assert.throws(() => registry.accSetsSave(fixture), /registry-/); assert.equal(fs.readFileSync(process.env.ACC_SETS_FILE, 'utf8'), bad); });
  }
  fs.writeFileSync(process.env.ACC_SETS_FILE, validRegistryBytes); registry.accSetsReload();
  const statSync = fs.statSync;
  try {
    fs.statSync = target => { if (String(target) === String(registry.ACC_SET_FILE)) { const error = new Error('fixture-denied'); error.code = 'EACCES'; throw error; } return statSync(target); };
    check('registry stat EACCES cannot become empty registry', () => assert.throws(() => registry.accSetsReload(), /EACCES/));
  } finally { fs.statSync = statSync; }
  fs.unlinkSync(process.env.ACC_SETS_FILE);
  check('deleted previously known registry cannot reinitialize', () => assert.throws(() => registry.accSetsReload(), /ENOENT/));
  fs.mkdirSync(process.env.ACC_SETS_FILE);
  check('registry directory cannot be treated as missing', () => assert.throws(() => registry.accSetsReload(), /registry-not-file/));
  fs.rmdirSync(process.env.ACC_SETS_FILE); fs.writeFileSync(process.env.ACC_SETS_FILE, validRegistryBytes);
  for (const filename of ['runner/acc-sets.json', 'runner/config-mobgi-a.json', 'runner/cl-combo-accset-a-bid-2.json', 'runner/assets/accset-lib-a-bid-2.tsv', 'runner/tmp/anything.json', 'logs/anything', '.b-mobgi-profile/Cookies', 'runner/assets/nb-rotate-pool-xdn.json']) check('private classification ' + filename, () => assert(isPrivatePath(filename)));
  for (const filename of ['runner/acc-sets.mjs', 'runner/config-mobgi.example.json', 'runner/account.example.json', 'runner/panel/jz1.html']) check('public classification ' + filename, () => assert(!isPrivatePath(filename)));
  const pack = fs.readFileSync(new URL('./pack-dist.sh', import.meta.url), 'utf8');
  check('distribution filters and asserts with one classifier', () => { assert(pack.includes('"$PACK_NODE" runner/private-files.mjs --filter')); assert.equal(pack.split('"$PACK_NODE" runner/private-files.mjs --assert-public').length - 1, 2); });
  console.log(`account-pool-core: ${checks}/${checks} passed; real modules, isolated files, zero platform requests`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
