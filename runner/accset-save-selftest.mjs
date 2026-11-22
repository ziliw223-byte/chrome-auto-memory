// Isolated regression: real implementation, synthetic records, temporary directories, no network/Chrome.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { acquireLease, acquireLeases, releaseLease, leaseActive, leasePrefixActive } from './operation-lease.mjs';
import { commitFiles, recoverTransaction } from './file-transaction.mjs';
import { runSetProbe, scanPages, responseRows } from './acc-set-probe-core.mjs';
import { cleanupOwnedSessions } from './owned-session-cleanup.mjs';
import { sessionIdentity, keepaliveFailure } from './mobgi-session-policy.mjs';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'accset-save-test-'));
const leaseDir = path.join(temp, 'leases');
let checks = 0;
const check = (v, message) => { assert.ok(v, message); checks++; };
const throws = (fn, pattern) => { assert.throws(fn, pattern); checks++; };
const rejects = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
try {
  const first = acquireLease('port:fixture', { dir: leaseDir });
  check(first && leaseActive('port:fixture', { dir: leaseDir }), 'lease acquired');
  check(acquireLease('port:fixture', { dir: leaseDir }) === null, 'same process cannot accidentally share ownership');
  const leaseModule = new URL('./operation-lease.mjs', import.meta.url).href;
  const child = execFileSync(process.execPath, ['--input-type=module', '-e', `import {acquireLease} from ${JSON.stringify(leaseModule)};console.log(acquireLease('port:fixture',{dir:${JSON.stringify(leaseDir)}})===null)`], { encoding: 'utf8' });
  check(child.trim() === 'true', 'second process cannot take live lease');
  check(!releaseLease({ ...first, token: 'foreign-token' }), 'foreign token cannot release');
  check(acquireLeases(['free', 'port:fixture'], { dir: leaseDir }) === null, 'multi-lease contention fails');
  const rolledBack = acquireLease('free', { dir: leaseDir }); check(rolledBack, 'partial multi-acquire rolled back'); releaseLease(rolledBack);
  check(releaseLease(first) && !leaseActive('port:fixture', { dir: leaseDir }), 'owner releases lease');
  throws(() => acquireLeases(['a-before-error', 'z'.repeat(300)], { dir: leaseDir }), /ENAMETOOLONG/);
  check(!leaseActive('a-before-error', { dir: leaseDir }), 'filesystem exception releases earlier leases');
  const read = acquireLease('l1:B:fixture', { dir: leaseDir });
  check(leasePrefixActive('l1:B:', { dir: leaseDir }), 'maintenance sees active L1 readers'); releaseLease(read);
  const corrupt = path.join(leaseDir, encodeURIComponent('corrupt') + '.lock'); fs.mkdirSync(corrupt);
  check(acquireLease('corrupt', { dir: leaseDir }) === null, 'damaged lease fails closed');
  const dead = path.join(leaseDir, encodeURIComponent('dead') + '.lock'); fs.mkdirSync(dead); fs.writeFileSync(path.join(dead, 'owner.json'), JSON.stringify({ pid: 2147483647, token: 'dead' }));
  const recovered = acquireLease('dead', { dir: leaseDir }); check(recovered, 'dead process lease reclaimed'); releaseLease(recovered);
  const raceKey = 'dead-race', raceLock = path.join(leaseDir, encodeURIComponent(raceKey) + '.lock');
  fs.mkdirSync(raceLock); fs.writeFileSync(path.join(raceLock, 'owner.json'), JSON.stringify({ pid: 2147483647, token: 'dead' }));
  const gate = path.join(temp, 'race-go');
  const racers = Array.from({ length: 6 }, (_, i) => {
    const ready = path.join(temp, 'race-ready-' + i);
    const code = `import fs from 'node:fs';import {acquireLease,releaseLease} from ${JSON.stringify(leaseModule)};fs.writeFileSync(${JSON.stringify(ready)},'ready');while(!fs.existsSync(${JSON.stringify(gate)}))await new Promise(r=>setTimeout(r,5));const lease=acquireLease(${JSON.stringify(raceKey)},{dir:${JSON.stringify(leaseDir)}});console.log(!!lease);if(lease){await new Promise(r=>setTimeout(r,400));releaseLease(lease);}`;
    const proc = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    const done = new Promise((resolve, reject) => { let out = '', err = ''; proc.stdout.on('data', b => out += b); proc.stderr.on('data', b => err += b); proc.on('error', reject); proc.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(err))); });
    return { ready, proc, done };
  });
  const deadline = Date.now() + 10000;
  while (!racers.every(r => fs.existsSync(r.ready)) && Date.now() < deadline) await new Promise(r => setTimeout(r,10));
  check(racers.every(r => fs.existsSync(r.ready)), 'all lease reclaim racers ready');
  fs.writeFileSync(gate, 'go');
  const raceResults = await Promise.all(racers.map(r => r.done));
  check(raceResults.filter(r => r === 'true').length === 1, 'simultaneous stale reclamation never steals the new live lease');


  const a = path.join(temp, 'a'), b = path.join(temp, 'b'), journal = path.join(temp, 'txn', 'journal');
  fs.writeFileSync(a, 'old-a'); fs.writeFileSync(b, 'old-b');
  throws(() => commitFiles([{ target: a, bytes: 'new-a' }, { target: b, bytes: null }], { journal, fault: (stage, target) => { if (stage === 'commit' && target === b) throw new Error('injected'); } }), /injected/);
  check(fs.readFileSync(a, 'utf8') === 'old-a' && fs.readFileSync(b, 'utf8') === 'old-b', 'mid-commit failure restores every before image');
  check(!fs.existsSync(journal), 'successful rollback clears journal');
  commitFiles([{ target: a, bytes: 'new-a' }, { target: b, bytes: null }], { journal });
  check(fs.readFileSync(a, 'utf8') === 'new-a' && !fs.existsSync(b), 'successful commit updates and removes atomically under owner lease');
  const finalized = commitFiles([{ target: a, bytes: 'durably-committed' }], { journal, fault: stage => { if (stage === 'finalize') throw new Error('cleanup-only-failure'); } });
  check(finalized.committed && finalized.cleanupPending && fs.readFileSync(a, 'utf8') === 'durably-committed', 'post-commit cleanup error never reports the save as failed');
  recoverTransaction(journal);
  check(!fs.existsSync(journal) && fs.readFileSync(a, 'utf8') === 'durably-committed', 'next read finalizes committed journal without reverting data');
  const work = path.join(temp, 'crashed'); fs.mkdirSync(work); fs.writeFileSync(path.join(work, 'before'), 'pre-crash');
  fs.writeFileSync(journal, JSON.stringify({ state: 'prepared', work, files: [{ target: a, existed: true, before: path.join(work, 'before') }] }));
  check(recoverTransaction(journal) && fs.readFileSync(a, 'utf8') === 'pre-crash', 'interrupted commit rolls back before next use');
  fs.writeFileSync(journal, JSON.stringify({ state: 'prepared', work, files: [{ target: a, existed: true, before: path.join(work, 'missing') }] }));
  throws(() => recoverTransaction(journal), /before-image-missing/); check(fs.readFileSync(a, 'utf8') === 'pre-crash', 'missing recovery data blocks without guessing'); fs.rmSync(journal);

  const identity = sessionIdentity({ user: 'NEW@fixture', pass: 'fixture-only', staticUser: 'old@fixture', account: 'B', portAccount: 'B' });
  check(identity.expected === 'new@fixture' && identity.explicit, 'complete explicit credentials have one identity source');
  check(sessionIdentity({ user: 'partial@fixture', staticUser: 'old@fixture' }).expected === 'old@fixture', 'partial credentials do not mix');
  throws(() => sessionIdentity({ user: 'fixture', pass: 'fixture', account: 'A', portAccount: 'B' }), /port-account-conflict/);
  for (const error of ['session-stage-timeout', 'port-unavailable', 'identity-mismatch', 'credentials-rejected']) {
    const result = keepaliveFailure(error, 'probe'); check(result.error === error && !result.ok && result.retryable === false, 'distinct non-retry failure ' + error);
  }

  throws(() => responseRows({ code: 7, data: { list: [] } }), /business-error/);
  throws(() => responseRows({ code: 0, data: { other: [] } }), /shape-invalid/);
  const hundred = Array.from({ length: 100 }, (_, i) => ({ advertiser_id: String(100000 + i), advertiser_nick: i === 0 ? 'collision' : 'fixture-' + i }));
  const accountResult = await runSetProbe('accounts', [{ name: 'collision', id: '' }], async (method, route, params) => ({ code: 0, data: { list: params.page === 1 ? hundred : [{ advertiser_id: '900000', advertiser_nick: 'collision' }], total_count: 101 } }));
  check(accountResult.ambiguous.length === 1 && accountResult.resolved.length === 0, 'same name on later page cannot silently bind');
  const probeSource = fs.readFileSync(new URL('./acc-set-probe.mjs', import.meta.url), 'utf8');
  const callStart = probeSource.indexOf('  const call = async'), callEnd = probeSource.indexOf('  const result = await runSetProbe', callStart);
  const transportContext = vm.createContext({ kind:'products', pending: new Map(), seq: 0, ws: { send() {} }, setTimeout: callback => { queueMicrotask(callback); return 1; }, clearTimeout() {} });
  vm.runInContext(probeSource.slice(callStart, callEnd) + ';globalThis.call=call;', transportContext);
  await rejects(() => transportContext.call('POST', '/fixture', {}), /probe-cdp-timeout/);
  check(probeSource.includes("kind === 'awemes' ? 90000 : 15000") && probeSource.includes("'probe-fetch-timeout'"), 'actual runner also bounds page fetch and labels timeout');
  let calls = 0;
  await rejects(() => runSetProbe('products', { libId: '123456' }, async () => ++calls === 1 ? { code: 0, data: { list: hundred.map((_, i) => ({ product_id: String(i + 1), name: 'fixture' })), total_count: 101 } } : { code: 99, message: 'fixture failure' }), /business-error/);
  check(calls === 2, 'partial products are rejected after later API failure');
  await rejects(() => scanPages(async () => ({ code: 0, data: { list: hundred } }), '/fixture', {}, { maxPages: 2 }), /limit-incomplete/);
  await rejects(() => scanPages(async () => ({ code: 0, data: { list: [], total_count: 1 } }), '/fixture'), /incomplete/);
  let transmitted;
  const products = await runSetProbe('products', { libId: '123456789012345678901234' }, async (method, route, params) => { transmitted = params.product_platform_id; return { code: 0, data: { list: [{ product_id: '12345678901234567890', name: 'fixture' }], total_count: 1 } }; });
  check(transmitted === '123456789012345678901234' && products.rows[0].productId === '12345678901234567890', 'large library and product IDs stay exact');
  await rejects(() => runSetProbe('products', { libId: '123456' }, async () => ({ code: 0, data: { list: [{ product_id: '1', name: '' }] } })), /incomplete/);

  const sessions = new Map(), active = new Set(), busyPlatforms = new Set(), inUse = new Map(); const killed = [];
  for (const [key, extras] of [['mine', {}], ['other', { ownerDraft: 'other' }], ['shared', { shared: true }], ['active', {}], ['used', {}], ['replaced', {}]]) sessions.set(key, { ownerDraft: 'draft', plat: key, profile: 'credtest-' + key, port: key, ...extras });
  active.add('credtest-active'); inUse.set('used', 1);
  sessions.set('work-window', { ownerDraft: 'draft', plat: 'work', profile: '.panel-view-profile-l4', port: 19227 });
  sessions.set('foreign-chrome', { ownerDraft: 'draft', plat: 'foreign', profile: 'ordinary-browser', port: 45000 });
  const candidates = [...sessions]; sessions.set('replaced', { ...sessions.get('replaced') });
  const cleanup = await cleanupOwnedSessions({ owner: 'draft', candidates, sessions, active, busyPlatforms, inUse, close: async port => { check(busyPlatforms.has(port), 'closing reservation set before await'); killed.push(port); }, alive: async () => false, remove: () => true });
  check(cleanup.closed === 1 && cleanup.skipped === 7 && killed.join() === 'mine', 'cleanup only closes exclusive unchanged draft-owned idle record');
  sessions.set('still-alive', { ownerDraft: 'draft', plat: 'still-alive', profile: 'credtest-still', port: 'still' });
  const noExit = await cleanupOwnedSessions({ owner: 'draft', candidates: [['still-alive', sessions.get('still-alive')]], sessions, active, busyPlatforms, inUse, close: async () => {}, alive: async () => true, remove: () => { throw new Error('must not delete live profile'); } });
  check(noExit.failed === 1 && sessions.has('still-alive'), 'SIGTERM without actual exit keeps session record');

  const ownerChanged = await cleanupOwnedSessions({ owner: 'draft', candidates: [['still-alive', sessions.get('still-alive')]], sessions, active, busyPlatforms, inUse, verify: async () => false, close: async () => { throw new Error('must not close a changed process'); }, alive: async () => false, remove: () => true });
  check(ownerChanged.failed === 1 && sessions.has('still-alive'), 'changed process ownership prevents close');

  // Load the panel function itself with all process/browser boundaries mocked.
  const panel = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
  check(!panel.includes('cleanupOrphanLoginTestSessions'), 'startup never sweeps another panel test sessions');
  const start = panel.indexOf('async function accSetPreLogin('), end = panel.indexOf('// ── 档分商品表', start);
  check(start >= 0 && end > start && panel.indexOf('async function accSetPreLogin(', start + 1) < 0, 'actual prelogin source slice is unique and complete');
  const productionBoundaryCalls = { ensurePortsUp: 0, probeSpawn: 0, closeHeaded: 0 };
  const forbidProduction = key => async () => { productionBoundaryCalls[key]++; throw new Error('fixture-production-boundary-forbidden:' + key); };
  const preloginFixture = implementation => {
    const calls = [], leases = new Map(), scope = { fixture: 'session-scope' };
    leases._scope = scope;
    const ctx = vm.createContext({ Map,
      selectedSession: async (...args) => { calls.push(args); return implementation(...args); },
      ensurePortsUp: forbidProduction('ensurePortsUp'), probeSpawn: forbidProduction('probeSpawn'), closeHeaded: forbidProduction('closeHeaded') });
    vm.runInContext(panel.slice(start, end) + ';globalThis.prelogin=accSetPreLogin', ctx);
    return { run: entry => ctx.prelogin(entry, leases), calls, leases, scope };
  };
  const sessionEntry = { id:'bid-2', acc: 'B', libIn: true, sysCred: { cl: { account: 'fixture-cl', password: 'fixture-cl-only' }, ocean: { account: 'fixture-ocean', password: 'fixture-ocean-only' } } };
  const timeoutFixture = preloginFixture(async () => ({ ok: false, error: 'session-stage-timeout', exitCode: 3, note: 'fixture timeout' }));
  const failed = await timeoutFixture.run(sessionEntry);
  check(failed.error === 'session-stage-timeout' && failed.exitCode === 3 && failed.stage === '创量' && failed.note === 'fixture timeout' && !/账号或密码错误|请重新输入/.test(failed.note), 'actual panel timeout path retains stage and never blames credentials');
  check(timeoutFixture.calls.length === 1 && timeoutFixture.calls[0][0] === '创量' && timeoutFixture.leases.size === 0, 'creative session failure never selects ocean or adds a lease');
  const missingFixture = preloginFixture(async () => ({ ok: false, error: 'login-test-required', note: '先完成独立会话测试登录' }));
  const missingSession = await missingFixture.run(sessionEntry);
  check(missingSession.ok === false && missingSession.error === 'login-test-required' && missingSession.stage === '创量' && missingFixture.calls.length === 1 && missingFixture.leases.size === 0, 'missing tested session rejects before any production fallback');
  const clLease = { token: 'fixture-cl-lease' }, oceanLease = { token: 'fixture-ocean-lease' };
  const clSession = { ok: true, port: 45001, lease: clLease, session: 'fixture-cl-session' };
  const oceanSession = { ok: true, port: 45002, lease: oceanLease, session: 'fixture-ocean-session' };
  const successFixture = preloginFixture(async platform => platform === '创量' ? clSession : oceanSession);
  const selected = await successFixture.run(sessionEntry);
  check(selected.ok === true && selected.sessions.cl === clSession && selected.sessions.ocean === oceanSession && successFixture.calls.length === 2, 'successful prelogin returns distinct selected cl and ocean sessions');
  check(successFixture.leases.size === 2 && successFixture.leases.get(45001) === clLease && successFixture.leases.get(45002) === oceanLease, 'both scratch session leases remain attached to their own ports');
  check(successFixture.calls.every((args, i) => args.length === 6 && args[5] === sessionEntry.id && args[0] === (i === 0 ? '创量' : '巨量') && args[1] === sessionEntry.acc && args[2] === sessionEntry.sysCred[i === 0 ? 'cl' : 'ocean'] && args[3] === '' && args[4] === successFixture.scope), 'session selection carries exact account credentials slot and operation scope');
  const noIngestFixture = preloginFixture(async platform => { if (platform !== '创量') throw new Error('fixture-ocean-must-not-be-requested'); return clSession; });
  const noIngest = await noIngestFixture.run({ ...sessionEntry, libIn: false });
  check(noIngest.ok === true && noIngest.sessions.cl === clSession && !Object.hasOwn(noIngest.sessions, 'ocean') && noIngestFixture.calls.length === 1 && noIngestFixture.leases.size === 1, 'libIn false selects only cl and never requests an ocean session');
  const oceanFailureFixture = preloginFixture(async platform => platform === '创量' ? clSession : ({ ok: false, error: 'identity-mismatch', exitCode: 3, note: 'fixture ocean identity mismatch' }));
  const oceanFailed = await oceanFailureFixture.run(sessionEntry);
  check(oceanFailed.ok === false && oceanFailed.error === 'identity-mismatch' && oceanFailed.exitCode === 3 && oceanFailed.stage === '巨量' && oceanFailureFixture.calls.length === 2, 'ocean failure retains its own stage and never adopts a default identity');
  check(oceanFailureFixture.leases.size === 1 && oceanFailureFixture.leases.get(45001) === clLease && !oceanFailureFixture.leases.has(45002), 'ocean rejection preserves only the already-selected cl lease for caller cleanup');
  check(Object.values(productionBoundaryCalls).every(count => count === 0), 'every prelogin case makes zero production ensure login or close calls');
  check(panel.includes('saved: true, commitCleanupPending:') && !panel.includes("import('../port-purge.mjs')"), 'save result distinguishes committed data from bounded owned cleanup');
  const frontend = fs.readFileSync(new URL('./panel/jz1.html', import.meta.url), 'utf8');
  const ownerLine = frontend.split('\n').find(line => line.includes('AF_OWNER = remembered?.owner || globalThis.crypto'));
  check(String(vm.runInNewContext('let AF_OWNER; const remembered = null; ' + ownerLine + '; AF_OWNER', {})).startsWith('draft-'), 'account editor works on insecure HTTP without crypto.randomUUID');

  process.env.ACC_SETS_FILE = path.join(temp, 'registry.json');
  const sets = await import('./acc-sets.mjs');
  const { yyRuleCandidate } = await import('./yy-pool-params.mjs');
  const node = () => ({ account: 'fixture', password: 'fixture', miniapp: 'fixture', callback: { name: 'fixture', id: '000001' }, recharge: { name: 'fixture', id: '000002' } });
  const entry = { acc: 'B', id: 'bid-2', chain: 'std', name: sets.setName('std', 'fixture'), edan: 'fixture', chanSfx: '-fixture', libId: '123456', pool: [{ name: 'fixture', id: '123456' }],
    clTpl: Object.fromEntries(sets.ACC_SET_PLATS.map(p => [p, 'fixture'])),
    plats: Object.fromEntries(sets.accSetPlatforms('B').map(p => [p, p === '点众' ? { slots: { A: node(), B: node() } } : p === '宜阅' ? { ...node(), idAnchor: 'fixture', callback: (() => { const c = yyRuleCandidate({ reportX: '24', reportMax: '999', ratio: '1:1' }, 2); return { name: c.名, id: c.id }; })(), recharge: { name: 'fixture', id: '11|22' } } : p === '凤凰网' ? { ...node(), idAnchor: 'fixture', fhScope: { session_distributor_id: 'fixture', session_platform_id: 'fixture', session_package_value: 'fixture' } } : node()])) };
  const libFile = path.join(temp, 'products.tsv'), ledgerFile = path.join(temp, 'ledger.json');
  sets.accSetsSave(entry, { expectedRevision: 'new', products: [{ productId: '123456', name: 'fixture' }], libFile, ledgerFile });
  const version = sets.bSetOf('bid-2', 'B').revision;
  sets.accSetsSave({ ...entry, revision: version }, { expectedRevision: version });
  check(sets.bSetOf('bid-2', 'B').revision !== version, 'even unchanged save advances persistent revision');
  throws(() => sets.accSetsSave({ ...entry, revision: version }, { expectedRevision: version }), /revision-conflict/);
  throws(() => sets.assertAccSetRevision('bid-2', 'B', undefined), /revision-required/);
  throws(() => sets.accSetsSave(entry, { expectedRevision: 'new' }), /revision-conflict/);
  fs.writeFileSync(ledgerFile, 'old-ledger');
  const before = [process.env.ACC_SETS_FILE, libFile, ledgerFile].map(f => fs.readFileSync(f));
  const latest = sets.bSetOf('bid-2', 'B');
  throws(() => sets.accSetsSave({ ...latest, libId: '654321' }, { expectedRevision: latest.revision, products: [{ productId: '654321', name: 'new fixture' }], libFile, ledgerFile, fault: (stage, target) => { if (stage === 'commit' && target === process.env.ACC_SETS_FILE) throw new Error('injected-registry-failure'); } }), /injected-registry-failure/);
  check([process.env.ACC_SETS_FILE, libFile, ledgerFile].every((f, i) => fs.readFileSync(f).equals(before[i])), 'failed registry commit rolls back changed product table and reset ledger');
  sets.accSetsSave({ ...latest, libId: '654321' }, { expectedRevision: latest.revision, products: [{ productId: '654321', name: 'new fixture' }], libFile, ledgerFile });
  check(sets.bSetOf('bid-2', 'B').libId === '654321' && !fs.existsSync(ledgerFile) && fs.readFileSync(libFile, 'utf8').includes('new fixture'), 'successful library change commits registry/table and resets ledger');
  fs.writeFileSync(ledgerFile, 'same-library-ledger');
  const same = sets.bSetOf('bid-2', 'B'); sets.accSetsSave(same, { expectedRevision: same.revision, products: [{ productId: '654321', name: 'refreshed fixture' }], libFile, ledgerFile });
  check(fs.readFileSync(ledgerFile, 'utf8') === 'same-library-ledger', 'same-library refresh preserves ledger');
  const saveProducts = rows => { const current = sets.bSetOf('bid-2', 'B'); sets.accSetsSave(current, { expectedRevision: current.revision, products: rows, libFile, ledgerFile }); };
  const productRows = [{ productId: '654321', name: 'A' }, { productId: '654322', name: 'B' }, { productId: '654323', name: 'C' }];
  saveProducts(productRows);
  saveProducts([productRows[2], productRows[0], productRows[1], { productId: '654324', name: 'D' }]);
  check(fs.readFileSync(libFile, 'utf8').split('\n').filter(Boolean).map(line => line.split('\t')[2]).join(',') === '654321,654322,654323,654324', 'actual same-library save preserves product positions and appends new IDs');
  saveProducts([productRows[2], productRows[0], { productId: '654324', name: 'D' }]);
  check(fs.readFileSync(libFile, 'utf8').includes('2\tB\t654322\tinactive') && fs.readFileSync(ledgerFile, 'utf8') === 'same-library-ledger', 'actual deletion retains inactive position and unchanged ledger');
  const nbEntry = { ...entry, plats:Object.fromEntries(sets.accSetPlatforms('B','nb').map(p => [p,entry.plats[p]])), id: 'nbid-1', chain: 'nb', name: sets.setName('nb', entry.edan), chanSfx: '-nbfixture', nbMode: 'rotate' };
  sets.accSetsSave(nbEntry, { expectedRevision: 'new' });
  const toDelete = sets.bSetOf('bid-2', 'B');
  sets.accSetsSave(null, { acc: 'B', deleteId: 'bid-2', expectedRevision: toDelete.revision });
  const reserved = sets.accSetReservations('B');
  check(reserved.retiredIds.includes('bid-2') && reserved.retiredSuffixes.includes(entry.chanSfx), 'actual deletion records account-scoped ID and suffix tombstones');
  throws(() => sets.accSetsSave(entry, { expectedRevision: 'new' }), /retired-set-identity-reserved/);
  throws(() => sets.accSetsSave({ ...entry, id: 'bid-3' }, { expectedRevision: 'new' }), /retired-set-identity-reserved/);
  sets.accSetsSave({ ...entry, acc: 'A' }, { expectedRevision: 'new' });
  check(sets.bSetOf('bid-2', 'A').acc === 'A' && !sets.accSetReservations('A').retiredIds.includes('bid-2'), 'other account can use the same logical ID without inheriting tombstones');
  console.log(`accset-save-selftest: ${checks}/${checks} passed; zero network, Chrome, login or production writes`);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
