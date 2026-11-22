// HTTP integration against a real panel process, exclusively in a source-only /tmp snapshot.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeBrowserSnapshot } from './browser-session-state.mjs';
import { computePublicSourceBuild } from './public-source-build.mjs';
import { assertExecutionContext, makeRunContext } from './acc-set-context.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureDir = path.relative(fs.realpathSync.native(os.tmpdir()), fs.realpathSync.native(root));
assert(path.basename(fixtureDir) === fixtureDir && fixtureDir.startsWith('account-pool-'), 'source-only fixture directory required');
assert(!fs.readdirSync(path.join(root, 'runner')).some(name => /^config.*\.json$/.test(name) && !name.endsWith('.example.json') || /^(?:account|machine|acc-sets|l1-params)\.json$/.test(name)), 'real private files are forbidden in HTTP fixture');
const qmKey = createHash('sha256').update(['A', '七猫', '', 'fixture', 'fixture-password'].join('\0')).digest('hex');
const qmReceipt = { servedAccount: 'A', plat: '七猫', mode: 'automatic', port: 55439, profile: 'accworker-fixture',
  chromePid: process.pid, identity: '42', authProof: 'fixture-proof', sessionVersion: 'fixture-version', createdAt: Date.now() };
const receiptFile = path.join(root, 'runner/tmp/accset-session-receipts-v1.json');
fs.mkdirSync(path.dirname(receiptFile), { recursive: true });
fs.writeFileSync(receiptFile, JSON.stringify({ version: 1, records: [[qmKey, qmReceipt]] }), { mode: 0o600 });
writeBrowserSnapshot(root, qmKey, { key: qmKey, servedAccount: 'A', platform: '七猫', identity: '42' });
const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const child = spawn(process.execPath, [path.join(root, 'runner/panel/panel.mjs'), String(port)], { cwd: root,
  env: { ...process.env, L1_PROBE_ALLOW: '0', PANEL_BIND: '127.0.0.1', L4_ACCS: 'A' }, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '', exit = null, checks = 0;
child.stdout.on('data', bytes => { output = (output + bytes).slice(-6000); }); child.stderr.on('data', bytes => { output = (output + bytes).slice(-6000); });
child.on('exit', code => { exit = code; });
const origin = 'http://127.0.0.1:' + port;
const request = async (route, body) => { const response = await fetch(origin + route, { ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) }); return { response, text: await response.text() }; };
try {
  let ping;
  for (let n = 0; n < 80; n++) {
    if (exit !== null) throw new Error('isolated panel startup failed exit=' + exit + '\n' + output);
    try { ping = JSON.parse((await request('/api/ping')).text); if (ping.ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(ping?.ok, 'isolated panel readiness'); checks++;
  const expected = computePublicSourceBuild(root);
  assert.equal(ping.build, expected.build); assert.equal(ping.buildScope, expected.buildScope); checks++;
  for (const file of ['jz1.html', 'l4.html', 'l4-queue.js']) { const result = await request('/' + file); assert.equal(result.response.status, 200); assert(result.text.length > 100); checks++; }
  const sets = JSON.parse((await request('/api/accsets')).text);
  assert(sets.ok); assert.equal(sets.templatePlats.length, 9); assert(sets.templatePlats.includes('宜阅')); checks++;
  const cross = await request('/api/l4/state?acc=B&chain=nb'); assert.equal(cross.response.status, 400); assert.equal(JSON.parse(cross.text).error, 'account-not-served'); checks++;
  const reset = await request('/api/l4/reset-axis', { acc: 'A', chain: 'std', set: '', target: 'axis', confirm: true }); assert.equal(JSON.parse(reset.text).error, 'run-disabled'); checks++;
  const malformed = await request('/api/l4', { acc: 'A', row: {} }); assert.equal(malformed.response.status, 400); checks++;
  const disabled = await request('/api/l4', { acc: 'A', confirmReal: true, row: { book: 'fixture', page: 'pages/read', platform: 'zh', chain: 'std', nc: '【Tfixture-Bfixture-P知乎-PF中短-E抖小-FG123456】' } });
  assert.equal(JSON.parse(disabled.text).error, 'run-disabled'); checks++;
  const unknown = await request('/missing-account-pool-route'); assert.equal(unknown.response.status, 404); checks++;
  const options = await fetch(origin + '/api/accsets', { method: 'OPTIONS' }); assert.equal(options.status, 204); await options.text(); checks++;
  const progressFile = path.join(root, 'runner/tmp/l5-free-progress.json');
  fs.rmSync(progressFile, { recursive: true, force: true });
  const noProgress = await request('/api/l5/free/progress'); assert.equal(noProgress.response.status, 404); assert.equal(JSON.parse(noProgress.text).error, 'no-progress'); checks++;
  fs.writeFileSync(progressFile, JSON.stringify({ fixture: true, state: 'idle' }));
  const progress = await request('/api/l5/free/progress'); assert.equal(progress.response.status, 200); assert.equal(JSON.parse(progress.text).fixture, true); checks++;
  fs.rmSync(progressFile); fs.mkdirSync(progressFile);
  const progressError = await request('/api/l5/free/progress'); assert.equal(progressError.response.status, 500); checks++;
  fs.rmSync(progressFile, { recursive: true });
  const secret = 'fixture-secret-never-persist';
  const badLogin = await request('/api/accsets', { acc: 'A', op: 'testlogin', plat: 'not-a-platform', password: secret });
  const rejectedLogin = JSON.parse(badLogin.text); assert.equal(rejectedLogin.error, 'bad-plat'); assert.match(rejectedLogin.requestId, /^[a-f0-9-]{36}$/); checks++;
  const candidate = await request('/api/accsets', { acc: 'A', op: 'probe', plat: '掌阅', kind: 'miniapp', loginAccount: '', loginPassword: secret });
  assert.equal(JSON.parse(candidate.text).ok, false); assert(JSON.parse(candidate.text).requestId); checks++;
  const malformedAccount = await fetch(origin + '/api/accsets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }); assert.equal(malformedAccount.status, 400); await malformedAccount.text(); checks++;
  // Send literal JSON bodies; the helper's optional-body truthiness must not turn null/false into GET.
  for (const rawBody of ['null', '[]', '1', 'true', 'false', '"fixture"']) {
    const invalidBody = await fetch(origin + '/api/accsets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: rawBody, signal: AbortSignal.timeout(5000) });
    assert.equal(invalidBody.status, 400); assert.equal((await invalidBody.json()).error, 'bad-json'); checks++;
  }
  const validEmpty = await request('/api/accsets', {});
  assert.equal(validEmpty.response.status, 400); assert.equal(JSON.parse(validEmpty.text).error, 'bad-op'); checks++;
  const l1Entry = { acc: 'A', id: 'bid-2', chain: 'std', revision: 'new', edan: '抖小', name: '常规-抖小', chanSfx: '-b2', l1Only: true,
    plats: { 七猫: { account: 'fixture', password: 'fixture-password', miniapp: 'fixture-app', idAnchor: '42',
      callback: { name: 'fixture-callback', id: '1' }, recharge: { name: 'fixture-recharge', id: '2' } } } };
  const saveL1 = async entry => JSON.parse((await request('/api/accsets', { op: 'save', acc: 'A', entry })).text);
  const incomplete = await saveL1(l1Entry);
  assert.match(incomplete.note, /商品库ID/); checks++;
  const credentials = JSON.parse((await request('/api/accsets',{op:'save-credentials',entry:{
    ...l1Entry,loginName:'fixture',deliveryPreset:{operatorName:'fixture'},loginPlatforms:{七猫:{account:'fixture',password:'fixture-password'}}
  }})).text);
  assert.equal(credentials.ok,true);
  const prior = credentials.sets.find(row=>row.id===l1Entry.id);
  const savedL1 = JSON.parse((await request('/api/accsets',{op:'save-platform',plat:'七猫',entry:{...l1Entry,revision:prior.revision}})).text);
  assert.equal(savedL1.ok,true); checks++;
  const reloadedL1 = JSON.parse((await request('/api/accsets')).text).sets.find(entry => entry.id === l1Entry.id);
  assert.deepEqual(Object.keys(reloadedL1.plats), ['七猫']);
  assert.equal(reloadedL1.l1Only, undefined);
  assert.equal(reloadedL1.libIn, false);
  assert.deepEqual(reloadedL1.pool, []); checks++;
  const authStatus = async platform => JSON.parse((await request('/api/l1/auth/status?account_id=A&tier=std:bid-2&platform=' + platform)).text);
  assert.deepEqual(await authStatus('qm'), { auth_status: 'SAVED', can_run: true, ports: [] }); checks++;
  assert.equal((await authStatus('dz')).reason, 'platform-set-not-configured'); checks++;
  assert.equal((await authStatus('qm')).auth_status, 'SAVED', 'status does not start Chrome or assign a new port'); checks++;
  const l1Match = { id: l1Entry.id, acc: 'A', chain: 'std', platform: '七猫' };
  const l1Context = makeRunContext(reloadedL1, l1Match);
  assert.equal(l1Context.public.l1Only, undefined);
  assert.throws(() => makeRunContext(reloadedL1, { ...l1Match, platform: '点众' }), /缺 点众 配置/);
  assert.throws(() => assertExecutionContext(reloadedL1, l1Context.public, l1Match), /商品库ID/);
  assert.throws(() => assertExecutionContext(reloadedL1, l1Context.public, l1Match, { requireIngest: false }), /商品库ID/); checks++;
  const materials = { keyword: 'fixture', acc: 'A', chain: 'std', platform: 'qm', accSet: l1Entry.id, accSetContext: l1Context.public };
  const l1Material = JSON.parse((await request('/api/l4/mat-search', materials)).text);
  assert.equal(l1Material.error, 'acc-set-context-invalid');
  assert.match(l1Material.note, /商品库ID/); checks++;
  const staleMaterial = JSON.parse((await request('/api/l4/mat-search', { ...materials, accSet: 'bid-999' })).text);
  assert.equal(staleMaterial.error, 'acc-set-stale'); checks++;
  const diagnosticFile = path.join(root, 'runner/tmp/accset-diagnostics-v1.jsonl');
  const diagnosticText = fs.readFileSync(diagnosticFile, 'utf8'); assert(!diagnosticText.includes(secret));
  const diagnostics = diagnosticText.trim().split('\n').map(JSON.parse); assert(diagnostics.some(row => row.requestId === rejectedLogin.requestId && row.reason === 'bad-plat')); checks++;
  await new Promise(resolve => setTimeout(resolve, 100));
  assert(!/ERR_HTTP_HEADERS_SENT|uncaughtException|unhandledRejection/.test(output), output); checks++;
  const after = JSON.parse((await request('/api/ping')).text); assert.equal(after.build, ping.build); assert.equal(after.busy.l1, 0); assert.equal(after.busy.l4, 0); checks++;
  assert(!fs.existsSync(path.join(root, 'runner/cl-combo-manju-a.json')), 'rejected reset cannot create a ledger'); checks++;
  console.log(`account-pool-e2e: ${checks}/${checks} passed; real isolated panel HTTP and build, run-disabled, zero platform requests`);
} finally {
  if (exit === null) { child.kill('SIGTERM'); await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 3000))]); if (exit === null) child.kill('SIGKILL'); }
}
