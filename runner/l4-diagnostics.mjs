// Raw runner output is inspected in memory; only fixed vocabulary is returned.
import { randomUUID } from 'node:crypto';
const STATES = new Set(['not-sent', 'unknown', 'saved', 'verified']);
const STAGES = new Set(['init', 'api-save-request', 'api-save-accepted', 'api-account-verification', 'api-save-failed', 'api-verified', 'ui-save-request', 'ui-save-accepted', 'ui-result', 'legacy-unmarked', 'legacy-init', 'legacy-save-request', 'legacy-save-accepted', 'legacy-save-adopted', 'legacy-detail-verification', 'legacy-verified']);
const SIGNALS = new Set(['SIGTERM', 'SIGKILL', 'SIGABRT', 'SIGSEGV', 'SIGINT']);
export function l4Diagnostic(child = {}, receipt = {}) {
  const raw = String(child.stderr || '') + '\n' + String(child.stdout || '');
  const saveState = STATES.has(receipt.saveState) ? receipt.saveState : 'unknown';
  const timeout = child.timeout === true || child.timedOut === true || child.killed === true;
  let reason = 'unclassified';
  if (timeout) reason = 'operation-timeout';
  else if (child.exitCode === 0 && saveState === 'verified') reason = 'ok';
  else if (/submit-template-missing|提交模板 fixture 缺失/.test(raw)) reason = 'submit-template-missing';
  else if (/submit-config-invalid/.test(raw)) reason = 'submit-config-invalid';
  else if (/平台缺已配置小程序|平台无小程序映射|所选档[^\n]*缺[^\n]*小程序/.test(raw)) reason = 'missing-miniapp';
  else if (/命名码格式不符|缺命名码/.test(raw)) reason = 'invalid-naming-code';
  else if (/缺路径参数值|缺启动页面|启动页面须|启动参数含换行/.test(raw)) reason = 'launch-missing';
  else if (child.exitCode === 9 && /同名策略已存在|同名策略在防重窗内/.test(raw)) reason = 'duplicate-blocked';
  else if (/身份不符|account-mismatch|identity.mismatch|当前登录[^\n]*不匹配/.test(raw)) reason = 'identity-rejected';
  else if (raw.includes('template-project-naming-invalid')) reason = 'template-project-naming-invalid';
  else if (/模板策略未找到|template-binding|template-list-incomplete|模板[^\n]*(?:不匹配|缺|拒绝)/.test(raw)) reason = 'template-rejected';
  else if (/ECONNREFUSED|ECONNRESET|fetch failed|cdp-send-timeout|WebSocket|CDP.*(?:失败|timeout)/i.test(raw)) reason = 'connection-failed';
  else if (['saved', 'verified'].includes(saveState) && /自动提交|提交广告|submit-chain|cl-submit|submit-failed/i.test(raw)) reason = 'submit-failed';
  else if (saveState === 'unknown' && /strategySave|保存策略[^\n]*(?:失败|错误)|save-failed/.test(raw)) reason = 'save-failed';
  return { requestId: randomUUID(), reason, saveState,
    strategyId: /^\d{1,32}$/.test(String(receipt.strategyId || '')) ? String(receipt.strategyId) : '',
    stage: STAGES.has(receipt.stage) ? receipt.stage : 'unclassified',
    signal: SIGNALS.has(child.signal) ? child.signal : '', timeout };
}
