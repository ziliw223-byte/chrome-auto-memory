// Real session receipt persistence plus production testlogin/candidate/save consumers.
// Synthetic authentication and no platform requests, credentials or business writes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { openSessionStore, readSessionReceipts } from './verified-session-store.mjs';
import { readReceipts as readGcReceipts } from './gc-exempt.mjs';
import { beginAccsetDiagnostic, diagnosticStage } from './accset-diagnostics.mjs';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verified-sessions-'));
const file = path.join(dir, 'receipts.json');
const panel = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const section = (from, to) => { const a = panel.indexOf(from), b = panel.indexOf(to, a + from.length); assert(a >= 0 && b > a); return panel.slice(a, b); };
const { loginTestKey, resolveLoginTestKey } = vm.runInNewContext(
  section('const loginTestKey =', 'const loginTestAlive =') + '({ loginTestKey, resolveLoginTestKey })',
  { createHash, CUSTOMER_PANEL: false },
);
const route = section("} else if (op === 'testlogin') {", "} else if (op === 'probe') {");
const routeBody = route.slice(route.indexOf('{') + 1);
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log('ok ' + name); };
const version = 'fixture-signature';
const user = 'fixture-login', password = 'fixture-password';
const platforms = ['点众', '七猫', '掌阅', '知乎', '番茄', '边锋', '凤凰网', '宜阅', '巨量', '创量'];
try {
  let sessions = openSessionStore(file), reply, serial = 0;
  for (const platform of platforms) {
    const slots = platform === '点众' ? ['A', 'B'] : [''];
    for (const slot of slots) {
      const scope = { ports: new Map(), releases: [] };
      const diagnosticRows = [];
      const diagnostic = beginAccsetDiagnostic(dir, { account: 'A', op: 'testlogin', plat: platform, slot }, { write: row => diagnosticRows.push(row) });
      const context = {
        reserveL1Port: (_scope, reserve) => reserve(),
        net:{createServer:()=>({on(){},listen(a,b,done){done()},address:()=>({port:39000}),close(done){done()}})},requestWork:scope,
        CUSTOMER_PANEL: false, windowsCustomer:false, automaticSession:()=>false,refreshSessionReferences:()=>{},
        body: { op: 'testlogin', plat: platform, account: user, password, ownerDraft: 'fixture-draft', slot }, account: 'A', res: {}, MIME: { '.json': 'application/json' },
        diagnostic, diagnosticStage,
        send: (_res, status, body) => { reply = JSON.parse(body); diagnostic.finish(reply, status); }, accSetPlatforms: () => platforms,
        LOGIN_TEST_SESSIONS: sessions, LOGIN_TEST_ACTIVE: new Set(), LOGIN_TEST_USES: new Map(), resolveLoginTestKey,
        loginTestAlive: async () => true, getCurrentSessionVersion: () => version,
        sessionReusable: (record, current) => record.sessionVersion === current, sessionResultReady: result => result.retained === true && result.sessionVersion === version,
        loginTestProcess: async () => 3456, ownsLoginTestProcess: async () => true, verifiedLoginTestSession: async () => ({ ok: true }),
        closeLoginTestSessions: async () => {}, randomUUID,
        probeSpawn: async file => file.endsWith('cl-keepalive.mjs') ? { exitCode: 0 } : ({ exitCode: 0, stdout: JSON.stringify({ ok: true, retained: true, port: 35000 + ++serial, sessionVersion: version, authProof: 'fixture-proof', authFingerprint: 'fixture-native-proof', whoami: 'fixture-native-identity', verifiedHost: 'fixture.example' }) }),
        PROJECT_ROOT: '/fixture', path, console: { log() {} },
        process: { env: { L1_PROBE_ALLOW: '1' } }, AF_LOGIN_PLATS: new Set(platforms),
        ACCOUNT_WORK: { getStore: () => scope }, holdWorkPort: () => { scope.ports.set(35000 + serial, {}); }, probeLock: '',
      };
      await vm.runInNewContext('(async()=>{' + routeBody + '})()', context);
      check(platform + slot + ' testlogin publishes a durable verified receipt', () => { assert(reply.ok); assert.equal(readSessionReceipts(file).length, serial); });
      check(platform + slot + ' production diagnostic records publication without plaintext credentials', () => { assert(diagnosticRows.some(row => row.event === 'result' && row.stage === 'publish' && row.ok)); const text = JSON.stringify(diagnosticRows); assert(!text.includes(user)); assert(!text.includes(password)); });
      // A new process starts with only disk receipts, not the old Map or plaintext credential values.
      sessions = openSessionStore(file); context.LOGIN_TEST_SESSIONS = sessions;
      const key = loginTestKey(platform, slot, user, password, 'A');
      assert.equal(sessions.get(key).loginAccount, undefined);
      if (['巨量', '创量'].includes(platform)) {
        const consumed = await vm.runInNewContext(section('async function selectedSession(', 'const l4PortLeases =') + ';selectedSession(platform,account,credentials)',
          { ...context, platform, credentials: { account: user, password } });
        check(platform + ' save consumer recovers and verifies the selected session', () => assert(consumed.ok && consumed.port === 35000 + serial));
      } else {
        const credentials = platform === '点众' ? { slot, slots: { [slot]: { account: user, password } } } : { account: user, password };
        const code = section('async function accSetProbeLogin(', 'async function accSetProbePlat(');
        const consumed = await vm.runInNewContext(code + ';accSetProbeLogin(platform,account,credentials,null)', { ...context, platform, credentials });
        check(platform + slot + ' candidate consumer recovers the exact same session after restart', () => { assert(consumed.ok); assert.equal(consumed.ports[0], 35000 + serial); });
      }
    }
  }
  check('receipt file contains neither plaintext account nor password and has restrictive permissions', () => {
    const bytes = fs.readFileSync(file, 'utf8'); assert(!bytes.includes(password)); assert(!bytes.includes(user));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
  const platform = '番茄', key = loginTestKey(platform, '', user, password, 'A');
  const base = { automaticSession:()=>false,holdWorkPort:()=>{},ACCOUNT_WORK:{getStore:()=>({ports:new Map(),releases:[]})}, process: { env: { L1_PROBE_ALLOW: '1' } }, AF_LOGIN_PLATS: new Set(platforms), LOGIN_TEST_SESSIONS: sessions, resolveLoginTestKey,
    loginTestAlive: async () => true, sessionReusable: (record, current) => record.sessionVersion === current, getCurrentSessionVersion: () => version,
    ownsLoginTestProcess: async () => true, verifiedLoginTestSession: async () => ({ ok: true }), console: { log() {} }, platform, account: 'A', credentials: { account: user, password } };
  const consumer = section('async function accSetProbeLogin(', 'async function accSetProbePlat(') + ';accSetProbeLogin(platform,account,credentials,null)';
  for (const [label, change, expected] of [
    ['wrong password', { credentials: { account: user, password: 'different-fixture-password' } }, 'login-test-required'],
    ['wrong served account', { account: 'B' }, 'login-test-required'],
    ['manual source changed with live native authentication', { getCurrentSessionVersion: () => 'later-signature' }, undefined],
    ['process ownership changed', { ownsLoginTestProcess: async () => false }, 'session-process-changed'],
    ['native identity changed', { verifiedLoginTestSession: async () => ({ ok: false, reason: 'account-mismatch' }) }, 'account-mismatch'],
  ]) {
    const result = await vm.runInNewContext(consumer, { ...base, ...change });
    check(label + ' is rejected after restoration', () => assert.equal(result.error, expected));
  }
  const down = await vm.runInNewContext(consumer, { ...base, loginTestAlive: async () => false });
  check('closed manual browser receipt remains available for explicit recovery', () => { assert.equal(down.error, 'login-test-required'); assert(openSessionStore(file).has(key)); });
  const migratedFile = path.join(dir, 'versioned-receipts.json');
  const migrated = openSessionStore(migratedFile, { legacyFile: file });
  check('valid receipts migrate into their versioned namespace', () => assert.equal(migrated.size, sessions.size));
  const foreignFile = path.join(dir, 'foreign-legacy.json'); fs.writeFileSync(foreignFile, JSON.stringify({ schema: 'old-customer-format', sessions: [] }));
  const ignored = openSessionStore(path.join(dir, 'fresh-namespace.json'), { legacyFile: foreignFile });
  check('foreign legacy schema cannot stop startup or be overwritten', () => { assert.equal(ignored.size, 0); assert.equal(JSON.parse(fs.readFileSync(foreignFile, 'utf8')).schema, 'old-customer-format'); });
  const before = fs.readFileSync(file, 'utf8');
  check('malformed receipt cannot replace the store', () => { assert.throws(() => sessions.set('bad', {})); assert.equal(fs.readFileSync(file, 'utf8'), before); });
  const mixedFile = path.join(dir, 'mixed-receipts.json');
  const mixedDoc = JSON.parse(before);
  const first = mixedDoc.records[0], invalid = mixedDoc.records.at(-1);
  const [invalidKey, validReplacement] = invalid;
  invalid[1] = { ...validReplacement, profile: '.legacy-profile' };
  const mixedBytes = JSON.stringify(mixedDoc);
  fs.writeFileSync(mixedFile, mixedBytes);
  const rejectedCounts = [];
  const recover = () => openSessionStore(mixedFile, { onRejected: count => rejectedCounts.push(count) });
  const restored = recover();
  check('startup restores valid receipts and preserves rejected disk data', () => {
    assert.throws(() => readSessionReceipts(mixedFile), /verified-session-receipt-invalid/);
    assert.equal(restored.size, sessions.size - 1);
    assert.equal(restored.has(invalidKey), false);
    assert.deepEqual(rejectedCounts, [1]);
    assert.equal(fs.readFileSync(mixedFile, 'utf8'), mixedBytes);
  });
  const ignoredMixed = openSessionStore(path.join(dir, 'mixed-migration-target.json'), {
    legacyFile: mixedFile, onRejected: count => rejectedCounts.push(count),
  });
  check('legacy import stays strict when startup recovery is enabled', () => {
    assert.equal(ignoredMixed.size, 0);
    assert.deepEqual(rejectedCounts, [1]);
  });
  restored.set(first[0], { ...restored.get(first[0]), shared: true });
  const reopened = recover();
  check('unrelated writes retain rejected data and persist the valid update', () => {
    assert.equal(reopened.get(first[0]).shared, true);
    assert.equal(reopened.has(invalidKey), false);
    assert.deepEqual(rejectedCounts, [1, 1]);
    const stored = JSON.parse(fs.readFileSync(mixedFile, 'utf8'));
    assert.deepEqual(stored.rejectedRecords, [invalid]);
    assert.equal(readSessionReceipts(mixedFile).length, sessions.size - 1);
    assert.equal(readGcReceipts([mixedFile]).receipts.some(({ key }) => key === invalidKey), false);
  });
  reopened.set(invalidKey, validReplacement);
  check('validated same-key renewal replaces the rejected entry', () => {
    assert.equal(readSessionReceipts(mixedFile).length, sessions.size);
    assert.deepEqual(recover().get(invalidKey), validReplacement);
    assert.equal(JSON.parse(fs.readFileSync(mixedFile, 'utf8')).rejectedRecords, undefined);
    assert.deepEqual(rejectedCounts, [1, 1]);
  });
  mixedDoc.records.push(invalid);
  fs.writeFileSync(mixedFile, JSON.stringify(mixedDoc));
  check('startup recovery rejects duplicate keys even when the receipts are invalid', () => {
    assert.throws(recover, /verified-session-store-duplicate/);
  });
  fs.writeFileSync(mixedFile, JSON.stringify({ version: 1, records: [null] }));
  check('startup recovery rejects malformed entries', () => {
    assert.throws(recover, /verified-session-store-invalid/);
  });
  fs.writeFileSync(file, '{broken');
  check('damaged receipt file fails explicitly without clearing it', () => { assert.throws(() => openSessionStore(file), /unreadable/); assert.equal(fs.readFileSync(file, 'utf8'), '{broken'); });
  console.log(`verified-session-store: ${checks}/${checks} scenarios passed; real route, persistence and direct consumers; synthetic authentication only`);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
