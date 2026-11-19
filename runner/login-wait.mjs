// Retry explicit reads only: never filling, clicking or submitting.
export const LOGIN_WAIT = Object.freeze({ totalMs: 420000, pageMs: 90000, formMs: 60000, authMs: 60000, humanMs: 240000, childMs: 450000 });
export const isNavigationTransient = error => /Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id|Cannot find execution context|Execution context is not available|uniqueContextId not found/i.test(String(error?.message || error || ''));
export function loginWaitError(code = 'login-page-unavailable') { const error = new Error(code); error.code = code; return error; }
export async function waitLoginRead(read, { timeoutMs = LOGIN_WAIT.formMs, deadline = Infinity, accept = Boolean, pollMs = 500, code = 'login-page-unavailable', now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const end = Math.min(deadline, now() + timeoutMs);
  while (now() < end) {
    let timer;
    try {
      const value = await Promise.race([Promise.resolve().then(read), new Promise((_, reject) => { timer = setTimeout(() => reject(loginWaitError(code)), Math.max(1, end - now())); })]);
      if (accept(value)) return value;
    } catch (error) {
      if (!isNavigationTransient(error)) { if (error?.code === code) throw error; throw loginWaitError('login-read-failed'); }
    } finally { clearTimeout(timer); }
    const remaining = end - now();
    if (remaining > 0) await sleep(Math.min(pollMs, remaining));
  }
  throw loginWaitError(now() >= deadline ? 'login-test-budget-exhausted' : code);
}
export function waitLoginPage(ctx, options = {}) {
  return waitLoginRead(() => ctx.ev('({ready:document.readyState,url:location.href})'), { timeoutMs: LOGIN_WAIT.pageMs, ...options, accept: state => !!state && ['interactive','complete'].includes(state.ready) && /^https?:/.test(String(state.url || '')) });
}
