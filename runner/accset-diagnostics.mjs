// Account-pool diagnostics deliberately persist a closed vocabulary, never raw child output.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const PLATFORMS = new Set(['点众','七猫','掌阅','知乎','番茄','宜阅','边锋','凤凰网','九州','巨量','创量']);
const OPS = new Set(['save','save-credentials','save-platform','save-cid','delete','renew-lib','testlogin','probe']);
const STAGES = new Set(['request','spawn','auth','retain','publish','candidate','save','delivery-session','delivery-accounts','delivery-templates','delivery-products','delivery-awemes']);
const DETAIL_CODES = new Set(['jz-ticket-invalid','jz-login-failed','jz-login-test-required','login-rejected','credentials-rejected','human-verification-required','automatic-login-failed','session-worker-busy','session-worker-port-busy','session-worker-load-in-progress','session-release-failed','snapshot-origin-invalid','snapshot-auth-missing','snapshot-identity-changed','snapshot-cookies-missing','snapshot-gaia-auth-missing','snapshot-gaia-identity-changed','snapshot-invalid','login-entry-timeout','login-form-timeout','login-auth-timeout','login-read-failed','login-page-unavailable','login-stage-timeout','login-navigation-timeout','retention-auth-proof-missing','retention-identity-changed','retention-origin-mismatch','retention-token-changed','retention-cookie-read-failed','retention-storage-read-failed','retention-browser-unavailable','retention-close-failed','retention-snapshot-missing','session-state-proof-changed','session-identity-changed','session-auth-proof-missing']);
for (const code of ['dz-bindout-empty-list', 'dz-bindout-account-miss', 'dz-owner-unavailable', 'dz-owner-mismatch', 'dz-owner-origin', 'dz-owner-book-http', 'dz-owner-book-not-json', 'dz-owner-book-shape', 'dz-owner-no-book-evidence', 'dz-owner-add-http', 'dz-bindings-login-required', 'dz-bindings-permission-denied', 'dz-bindings-http-error', 'dz-bindings-non-json', 'dz-bindings-business-error', 'dz-bindings-invalid-shape', 'dz-bindings-network-error', 'dz-bindings-wrong-origin', 'operation-timeout', 'login-navigation-interrupted', 'session-retention-failed', 'retention-browser-unavailable']) DETAIL_CODES.add(code);
for (const code of ['dz-login-origin','dz-login-form-invalid','dz-login-request-failed','dz-login-response-invalid']) DETAIL_CODES.add(code);
for (const code of ['session-process-mismatch','session-version-changed','session-auth-verification-failed','connection-failed','login-form-unavailable','login-submit-unavailable','identity-verification-failed','unclassified-failure']) DETAIL_CODES.add(code);
// 2026-11-20 RCA：会话工人 owner/registry 两码入闭合词表（面板只回闭合码，禁裸栈/裸文本）
for (const code of ['session-worker-owner-changed','session-worker-owner-unverified','session-worker-launch-failed','session-worker-registry-changed','session-worker-registry-busy','session-worker-registry-invalid','session-worker-record-invalid','session-worker-registry-write-failed']) DETAIL_CODES.add(code);
for (const code of ['session-page-missing','session-browser-endpoint-missing','session-connect-timeout','session-connect-failed']) DETAIL_CODES.add(code);
const WRAPPER_CODES = new Set(['run-fail','env-fail','acc-set-rejected','probe-infra-failed']);
for (const code of ['probe-output-unparsable','probe-ambiguous-accounts','probe-missing-accounts','probe-missing-tpls','wechat-template-path-mode','template-miniapp-missing','no-common-aweme']) DETAIL_CODES.add(code);
for (const code of ['snapshot-file-unsafe','snapshot-permissions-timeout','snapshot-permissions-unavailable']) DETAIL_CODES.add(code);
const ERRORS = new Set(['bad-plat','missing-creds','account-not-served','probe-busy','l1-busy','bad-json','bad-op','bad-entry','bad-id','account-port-missing','ensure-port-failed','test-spawn-fail','test-exit-failed','session-stale','session-publish-failed','session-process-changed','session-owner-changed','session-auth-changed','login-test-required','account-mismatch','run-fail','env-fail','login-required','auth-required','config-missing','login-test-budget-exhausted','acc-set-rejected','probe-lib-empty','renew-lib-failed','lib-id-missing']);
const diagnosticText = result => [result.error, result.detail, result.note, result.test?.error, result.test?.detail].filter(x => typeof x === 'string').join(' ');
ERRORS.add('probe-infra-failed');
const explicitCode = result => {
  const exact = [result.error, result.test?.error].find(value => !WRAPPER_CODES.has(value) && (DETAIL_CODES.has(value) || ERRORS.has(value)));
  if (exact) return exact;
  // Only closed vocabulary tokens survive legacy detail strings; never return matched arbitrary text.
  const tokens = diagnosticText(result).match(/[A-Za-z0-9_-]+/g) || [];
  const known = tokens.find(token => DETAIL_CODES.has(token));
  if (known) return known;
  const binding = diagnosticText(result).match(/点众绑定账号读取失败 \[(login-required|permission-denied|http-error|non-json|business-error|invalid-shape|network-error|wrong-origin)\]/);
  return binding ? 'dz-bindings-' + binding[1] : undefined;
};
export function diagnosticStage(result = {}, fallback = 'auth') {
  const explicit = [result.stage, result.test?.stage].find(value => STAGES.has(value));
  if (explicit) return explicit;
  const code = explicitCode(result);
  if (code?.startsWith('retention-') || code === 'session-auth-proof-missing') return 'retain';
  if (['session-stale','session-process-changed','session-owner-changed','session-auth-changed','session-publish-failed','session-worker-owner-changed','session-worker-registry-changed','session-worker-registry-busy','session-worker-registry-invalid','session-worker-record-invalid','session-worker-registry-write-failed'].includes(code)) return 'publish';
  if (['session-state-proof-changed','session-identity-changed'].includes(code)) return STAGES.has(fallback) ? fallback : 'auth';
  const raw = diagnosticText(result);
  if (/retain|保留|无头测试会话|测试登录会话未能关闭/i.test(raw)) return 'retain';
  if (/session-stale|source-stale|sessionVersion|session-process|session-owner|session-auth|进程归属|认证复核|版本|源码已更新/i.test(raw)) return 'publish';
  return result.ok === true ? (fallback === 'publish' ? 'publish' : 'retain') : STAGES.has(fallback) ? fallback : 'auth';
}
export function diagnosticReason(result = {}) {
  if (result.ok === true) return 'ok';
  const explicit = explicitCode(result);
  if (explicit) return explicit;
  const raw = diagnosticText(result);
  if (/slider[/]captcha 挡路|自动登录需要人工验证|需要?人工验证|未在等待时间内完成人工验证/i.test(raw)) return 'human-verification-required';
  if (/session-owner|进程归属|session-process/i.test(raw)) return 'session-process-mismatch';
  if (/session-stale|source-stale|版本|源码已更新/.test(raw)) return 'session-version-changed';
  if (/Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id/i.test(raw)) return 'login-navigation-interrupted';
  if (/timeout|超时|等待.*上限|等待时间/i.test(raw)) return 'operation-timeout';
  if (/无头测试会话未就绪/.test(raw)) return 'retention-browser-unavailable';
  if (/测试登录(?:窗口|会话)未能(?:正常)?关闭/.test(raw)) return 'retention-close-failed';
  if (/已验证会话未捕获/.test(raw)) return 'retention-snapshot-missing';
  if (/account-mismatch|身份不符|identity.mismatch/i.test(raw)) return 'identity-verification-failed';
  if (/认证复核/.test(raw)) return 'session-auth-verification-failed';
  if (/retained|retain|保留复核|会话保留/i.test(raw)) return 'session-retention-failed';
  if (/ECONN|fetch failed|CDP|端口.*失败|开临时 tab 失败/i.test(raw)) return 'connection-failed';
  if (/no-password-input|表单未发现|没找到.*框/.test(raw)) return 'login-form-unavailable';
  if (/login-submit-unavailable/.test(raw)) return 'login-submit-unavailable';
  if (/account-mismatch|identity|身份|whoami/i.test(raw)) return 'identity-verification-failed';
  if (/invalid[_ -](?:password|credentials)|incorrect[_ -]password/i.test(raw)) return 'credentials-rejected';
  const code = [result.error, result.test?.error].find(x => ERRORS.has(x));
  return code || (result.ok === true ? 'ok' : 'unclassified-failure');
}
// Keep page evidence in a closed vocabulary even when a child returns malformed data.
export function safeQmFormPage(page) {
  if (!page || typeof page !== 'object') return undefined;
  const pick = (value, allowed) => allowed.includes(value) ? value : 'other';
  return {
    host: pick(page.host, ['new-media-fx.qimao.com','chrome-error','about','unavailable']),
    path: pick(page.path, ['/backend/login','/backend/summary-data','/backend/data-statistic/summary-data','/backend/…','/','unavailable']),
    title: pick(page.title, ['七猫','登录','验证','网页错误','空']),
    ready: pick(page.ready, ['loading','interactive','complete']),
    inputs: [...new Set((Array.isArray(page.inputs) ? page.inputs : []).slice(0,16).map(label =>
      pick(label,['账号','密码','用户名','帐号','手机号','手机号码','验证码','请输入账号','请输入密码','请输入手机号','请输入用户名','password','text','tel','email'])))],
    verificationPrompt: page.verificationPrompt === true,
    hasIframe: page.hasIframe === true
  };
}
export function beginAccsetDiagnostic(root, meta = {}, options = {}) {
  const requestId = randomUUID();
  let stage = 'request', finished = false;
  const base = { requestId, op: OPS.has(meta.op) ? meta.op : 'unknown', platform: PLATFORMS.has(meta.plat) ? meta.plat : '', slot: ['A','B'].includes(meta.slot) ? meta.slot : '', account: ['A','B','C'].includes(meta.account) ? meta.account : '' };
  const persist = (event, data = {}) => {
    const row = { ts: new Date().toISOString(), ...base, stage, event, ...data };
    try {
      if (options.write) options.write(row);
      else {
        const dir = path.join(root, 'runner', 'tmp'); fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'accset-diagnostics-v1.jsonl');
        const fd = fs.openSync(file, fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0), 0o600);
        try {
          if (process.platform !== 'win32') fs.fchmodSync(fd, 0o600);
          fs.writeSync(fd, JSON.stringify(row) + '\n');
        } finally { fs.closeSync(fd); }
      }
    } catch (error) {
      const code = /^[A-Z0-9_]+$/.test(error?.code || '') ? error.code : 'UNKNOWN';
      try { (options.warn || console.error)('[accsets] diagnostic-write-failed code=' + code + ' row=' + JSON.stringify(row)); } catch {}
    }
    return row;
  };
  return { requestId,
    stage(value) { if (STAGES.has(value)) stage = value; },
    child(child = {}, result = {}) {
      const exitCode = Number.isInteger(child.exitCode) ? child.exitCode : null;
      const signal = ['SIGTERM','SIGKILL','SIGABRT','SIGSEGV','SIGINT'].includes(child.signal) ? child.signal : '';
      const timeout = child.timeout === true || child.killed === true || child.forced === true || child.timedOut === true;
      const qmPage = base.platform === '七猫' && diagnosticReason(result) === 'login-form-timeout'
        ? safeQmFormPage(child.qmPage || result.qmPage) : undefined;
      return persist('child', { ...(qmPage && { qmPage }), ok: result.ok === true && exitCode === 0, exitCode, signal, timeout, reason: timeout && diagnosticReason(result) !== 'login-test-budget-exhausted' ? 'operation-timeout' : diagnosticReason(result), retained: result.retained === true });
    },
    finish(result = {}, status = 200) {
      if (finished) return; finished = true;
      if (base.op === 'testlogin' && stage !== 'spawn') stage = diagnosticStage(result, stage);
      return persist('result', { ok: result.ok === true && status < 400, status: Number.isInteger(status) ? status : 500, reason: diagnosticReason(result), ...(Number.isInteger(result.exitCode) ? { exitCode: result.exitCode } : {}) });
    }
  };
}
