import assert from 'node:assert/strict';
import { l4Diagnostic } from './l4-diagnostics.mjs';
let checks = 0;
const receipt = { saveState: 'not-sent', strategyId: '', stage: 'init' };
for (const [stderr, expected] of [['submit-template-missing:提交模板 fixture 缺失', 'submit-template-missing'], ['submit-config-invalid:title-source-missing', 'submit-config-invalid'], ['平台缺已配置小程序: 凤凰网', 'missing-miniapp'], ['命名码格式不符', 'invalid-naming-code'], ['缺路径参数值', 'launch-missing'], ['dupGate window', 'unclassified'], ['ECONNREFUSED 重跑由dupGate兜底', 'connection-failed'], ['account-mismatch', 'identity-rejected'], ['模板策略未找到', 'template-rejected'], ['ECONNREFUSED', 'connection-failed'], ['unknown payload password=fixture-secret token=fixture-token cookie=fixture-cookie', 'unclassified']]) {
  const d = l4Diagnostic({ stderr, exitCode: 2 }, receipt);
  assert.equal(d.reason, expected); assert(!JSON.stringify(d).includes(stderr)); for(const secret of ['fixture-secret','fixture-token','fixture-cookie']) assert(!JSON.stringify(d).includes(secret)); checks++;
}
assert.equal(l4Diagnostic({exitCode:9,stderr:'STOP: 同名策略已存在'},receipt).reason,'duplicate-blocked');checks++;
const success = l4Diagnostic({ exitCode: 0 }, { saveState: 'verified', strategyId: '123', stage: 'api-verified' });
assert.equal(success.reason, 'ok'); assert.equal(success.strategyId, '123'); checks++;
const submit = l4Diagnostic({ exitCode: 6, stderr: 'cl-submit submit-failed password=fixture-secret' }, { saveState: 'verified', strategyId: '123', stage: 'api-verified' });
assert.equal(submit.reason, 'submit-failed'); assert.equal(submit.saveState, 'verified'); assert(!JSON.stringify(submit).includes('fixture-secret')); checks++;
const timeout = l4Diagnostic({ exitCode: null, timeout: true, signal: 'SIGKILL' }, { saveState: 'unknown', stage: 'api-save-request' });
assert.equal(timeout.reason, 'operation-timeout'); assert.equal(timeout.signal, 'SIGKILL'); assert.equal(timeout.saveState, 'unknown'); checks++;
const hostile = l4Diagnostic({ signal: 'fixture-secret', stderr: 'fixture-secret' }, { saveState: 'fixture-secret', strategyId: 'fixture-secret', stage: 'fixture-secret' });
assert(!JSON.stringify(hostile).includes('fixture-secret')); checks++;
assert.notEqual(success.requestId, submit.requestId); checks++;
console.log('l4-diagnostics: ' + checks + '/' + checks + ' passed; closed vocabulary, no platform calls');
