import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { beginAccsetDiagnostic, diagnosticReason, diagnosticStage } from './accset-diagnostics.mjs';
import { sendResponseOnce } from './http-response-once.mjs';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'account-pool-diagnostics-'));
let checks = 0; const check = fn => { fn(); checks++; };
try {
  const secret = 'literal-password-should-never-appear';
  const d = beginAccsetDiagnostic(root, { op: 'testlogin', plat: '掌阅', slot: 'A', account: 'A', password: secret, token: secret });
  d.stage('auth'); d.child({ exitCode: 1, signal: 'SIGTERM', timeout: true, stderr: secret }, { ok: false, detail: 'CDP timeout ' + secret, password: secret });
  d.finish({ ok: false, error: 'run-fail', note: secret, test: { detail: secret } });
  d.finish({ ok: true });
  const file = path.join(root, 'runner/tmp/accset-diagnostics-v1.jsonl'), raw = fs.readFileSync(file, 'utf8'), rows = raw.trim().split('\n').map(JSON.parse);
  check(() => assert(!raw.includes(secret))); check(() => assert.equal(rows.length, 2));
  check(() => assert.equal(rows[0].reason, 'operation-timeout')); check(() => assert.equal(rows[0].signal, 'SIGTERM'));
  check(() => assert.equal(rows[0].timeout, true));
  if (process.platform !== 'win32') check(() => assert.equal(fs.statSync(file).mode & 0o777, 0o600));
  const deliveryRows = [];
  const delivery = beginAccsetDiagnostic(root, {op:'save-cid',account:'A'}, {write:row=>deliveryRows.push(row)});
  delivery.stage('delivery-accounts');
  delivery.child({exitCode:1,timeout:true},{ok:false,note:secret});
  delivery.finish({ok:false,error:'operation-timeout'});
  check(() => assert(deliveryRows.every(row=>row.op==='save-cid' && row.stage==='delivery-accounts' && row.reason==='operation-timeout')));
  check(() => assert(!JSON.stringify(deliveryRows).includes(secret)));
  check(() => assert.equal(rows[1].requestId, d.requestId));
  check(() => assert.equal(diagnosticReason({ detail: '自动登录需要人工验证' }), 'human-verification-required'));
  check(() => assert.equal(diagnosticReason({ detail: '密码错/验证码/风控？' }), 'unclassified-failure'));
  check(() => assert.equal(diagnosticReason({ detail: '填登后 25s 探针仍未过（账密错/验证变体/网络）' }), 'unclassified-failure'));
  check(() => assert.equal(diagnosticReason({ detail: 'login-submit-unavailable：未提交登录' }), 'login-submit-unavailable'));
  check(() => assert.equal(diagnosticReason({ detail: 'raw unrelated ' + secret }), 'unclassified-failure'));
  const retentionFailure = { ok: false, detail: '登录成功；无头会话保留失败（无头测试会话未就绪），已尝试清理' };
  check(() => assert.equal(diagnosticStage(retentionFailure), 'retain'));
  check(() => assert.equal(diagnosticReason(retentionFailure), 'retention-browser-unavailable'));
  check(() => assert.equal(diagnosticStage({ ok: false, detail: '无头会话保留失败（CDP timeout）' }), 'retain'));
  check(() => assert.equal(diagnosticReason({ ok: false, detail: '无头会话保留失败（CDP timeout）' }), 'operation-timeout'));
  for (const error of ['session-stale', 'session-process-changed', 'session-owner-changed', 'session-auth-changed']) check(() => assert.equal(diagnosticStage({ ok: false, error }), 'publish'));
  check(() => assert.equal(diagnosticStage({ ok: false, detail: '登录未通过' }), 'auth'));
  check(() => assert.equal(diagnosticStage({ ok: true }, 'publish'), 'publish'));
  check(() => assert.equal(diagnosticStage({ ok: false, detail: '无头保留认证复核未通过' }), 'retain'));
  check(() => assert.equal(diagnosticStage({ ok: false, stage: 'candidate', error: 'session-identity-changed', detail: secret }), 'candidate'));
  check(() => assert.equal(diagnosticStage({ ok: false, stage: secret, test: { stage: 'retain' } }), 'retain'));
  for (const error of ['retention-auth-proof-missing','retention-identity-changed','session-state-proof-changed','session-identity-changed']) {
    check(() => assert.equal(diagnosticReason({ error, detail: '验证码 ' + secret }), error));
    check(() => assert.equal(diagnosticReason({ test: { error }, detail: secret }), error));
  }
  check(() => assert.equal(diagnosticStage({ error: 'retention-identity-changed' }), 'retain'));
  check(() => assert.equal(diagnosticStage({ error: 'session-state-proof-changed' }, 'candidate'), 'candidate'));
  const fixed = [], fixedDiagnostic = beginAccsetDiagnostic(root, { op: 'testlogin', plat: '掌阅' }, { write: row => fixed.push(row) });
  fixedDiagnostic.finish({ ok: false, stage: 'retain', error: 'retention-auth-proof-missing', detail: secret, token: secret });
  check(() => assert.equal(fixed[0].stage, 'retain'));
  check(() => assert.equal(fixed[0].reason, 'retention-auth-proof-missing'));
  check(() => assert(!JSON.stringify(fixed).includes(secret)));
  const legacyNested = { ok: false, test: { detail: '掌阅登录会话无头保留复核未通过；无头会话保留失败（retention-auth-proof-missing），已尝试清理' } };
  check(() => assert.equal(diagnosticReason(legacyNested), 'retention-auth-proof-missing'));
  check(() => assert.equal(diagnosticStage(legacyNested), 'retain'));
  for (const token of ['retention-identity-changed','session-state-proof-changed','session-identity-changed','session-auth-proof-missing']) {
    check(() => assert.equal(diagnosticReason({ test: { detail: '(' + token + ')' } }), token));
  }
  check(() => assert.equal(diagnosticStage({ detail: '保留认证复核（session-auth-proof-missing）' }), 'retain'));
  for (const text of ['xretention-auth-proof-missing','retention-auth-proof-missing-extra','retention-auth-proof-missing_secret']) {
    check(() => assert.notEqual(diagnosticReason({ detail: text }), 'retention-auth-proof-missing'));
  }
  const safeRows = [], safeLegacy = beginAccsetDiagnostic(root, { op: 'testlogin', plat: '掌阅' }, { write: row => safeRows.push(row) });
  safeLegacy.finish({ ...legacyNested, note: secret });
  check(() => assert.equal(safeRows[0].reason, 'retention-auth-proof-missing'));
  check(() => assert.equal(safeRows[0].stage, 'retain'));
  check(() => assert(!JSON.stringify(safeRows).includes(secret)));
  const recorded = [], retainedDiagnostic = beginAccsetDiagnostic(root, { op: 'testlogin', plat: '掌阅' }, { write: row => recorded.push(row) });
  retainedDiagnostic.stage(diagnosticStage(retentionFailure)); retainedDiagnostic.child({ exitCode: 1 }, retentionFailure); retainedDiagnostic.finish({ ok: false, test: retentionFailure });
  check(() => assert(recorded.every(row => row.stage === 'retain' && row.reason === 'retention-browser-unavailable')));
  const bad = beginAccsetDiagnostic(root, { op: secret, plat: secret, slot: secret, account: secret }, { write: () => { throw Error(secret); }, warn: () => {} });
  check(() => assert.doesNotThrow(() => bad.finish({ ok: true, detail: secret })));
  const warn = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/stream') { res.writeHead(200, { 'Content-Type': 'application/x-ndjson' }); res.write('{"first":true}\n'); sendResponseOnce(res, 500, {}, secret, x => warn.push(x)); res.end('{"last":true}\n'); return; }
    sendResponseOnce(res, 200, {}, 'one', x => warn.push(x)); sendResponseOnce(res, 404, {}, secret, x => warn.push(x));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    check(() => assert.equal(typeof server.address().port, 'number'));
    const one = await fetch(base), oneText = await one.text(); check(() => assert.equal(oneText, 'one'));
    const stream = await fetch(base + '/stream'), streamText = await stream.text();
    check(() => assert.deepEqual(streamText.trim().split('\n').map(JSON.parse), [{ first: true }, { last: true }]));
    check(() => assert.equal(warn.length, 2)); check(() => assert(!warn.join('').includes(secret)));
    const destroyed = { destroyed: true, writeHead() { throw Error('must not write'); }, end() { throw Error('must not end'); } };
    check(() => assert.equal(sendResponseOnce(destroyed, 200, {}, '', () => {}), false));
  } finally { await new Promise(resolve => server.close(resolve)); }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
for (const error of ['login-page-unavailable','login-stage-timeout','login-navigation-timeout','session-page-missing','session-browser-endpoint-missing','session-connect-timeout','session-connect-failed']) { assert.equal(diagnosticReason({error}), error); checks++; }
assert.equal(diagnosticReason({detail:'Inspected target navigated or closed'}), 'login-navigation-interrupted'); checks++;
assert.equal(diagnosticReason({ok:true,test:{detail:'原有头窗口登录身份已复核'}}),'ok'); checks++;
assert.equal(diagnosticReason({ok:false,error:'acc-set-rejected',note:'snapshot-cookies-missing'}),'snapshot-cookies-missing'); checks++;
assert.equal(diagnosticReason({ok:false,error:'session-worker-busy'}),'session-worker-busy');checks++;
for (const wrapper of ['run-fail','env-fail','acc-set-rejected']) {
  for (const code of ['login-form-timeout','credentials-rejected','retention-auth-proof-missing','dz-owner-unavailable']) { assert.equal(diagnosticReason({error:wrapper,detail:'('+code+') secret-never-persist'}),code); checks++; }
  assert.equal(diagnosticReason({error:wrapper,detail:'unknown secret-never-persist'}),wrapper); checks++;
}
assert.equal(diagnosticReason({error:'bad-plat',detail:'login-form-timeout'}),'bad-plat');checks++;
assert.equal(diagnosticReason({error:'run-fail',test:{error:'login-required'}}),'login-required');checks++;
assert.equal(diagnosticReason({error:'run-fail',detail:'点众绑定账号读取失败 [permission-denied]（HTTP 403）；secret'}),'dz-bindings-permission-denied');checks++;
assert.equal(diagnosticReason({error:'run-fail',detail:'点众绑定账号读取失败 [unknown-secret]'}),'run-fail');checks++;
assert.equal(diagnosticStage({error:'run-fail',detail:'retention-auth-proof-missing'}),'retain');checks++;
console.log('accset-diagnostics: ' + checks + '/' + checks + ' passed');
