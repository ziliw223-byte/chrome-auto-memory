// Read the authenticated page's declared entry script before waiting for Resource Timing.
// Resource Timing only records completed loads; the first signed XHR can precede that entry.
export const QM_BUILD_EXPRESSION = `(async () => {
  if (location.origin !== 'https://new-media-fx.qimao.com' || /login|signin/i.test(location.pathname)) return JSON.stringify({ err: 'build-page-not-authenticated' });
  const entry = value => { try { const u = new URL(value, location.href); return u.protocol === 'https:' && (u.hostname === 'qimao.com' || u.hostname.endsWith('.qimao.com')) && /(?:^|\\/)index[.-][a-z0-9_-]+\\.js$/i.test(u.pathname) ? u.href : ''; } catch { return ''; } };
  const declared = Array.from(document.querySelectorAll('script[src]')).map(script => entry(script.src)).find(Boolean);
  const observed = performance.getEntriesByType('resource').map(resource => entry(resource.name)).find(Boolean);
  const url = declared || observed;
  if (!url) return JSON.stringify({ err: 'no-index-js' });
  const response = await fetch(url, { method: 'GET', credentials: 'include' });
  if (!response.ok) return JSON.stringify({ err: 'build-script-http-' + response.status });
  const source = await response.text();
  const pick = key => { const match = source.match(new RegExp(key + ':"([^"]+)"')); return match ? match[1] : ''; };
  const material = { project: pick('VITE_GLOB_APP_PROJECT'), secret: pick('VITE_SIGN_AST'), apiUrl: pick('VITE_GLOB_API_URL'), prefix: pick('VITE_GLOB_API_URL_PREFIX') };
  if (!material.project || !material.secret) return JSON.stringify({ err: 'build-constants-incomplete' });
  window.__qm_env = material;
  return JSON.stringify({ project: material.project, apiUrl: material.apiUrl, prefix: material.prefix, secretLen: material.secret.length });
})()`;

export async function readQmBuildRuntime(ev, { timeoutMs = 10000, pollMs = 150, now = Date.now, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isFinite(pollMs) || pollMs <= 0) throw new Error('qm-build-timeout-invalid');
  const end = now() + timeoutMs;
  let last = 'no-index-js';
  while (now() < end) {
    try {
      const raw = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('qm-build-read-timeout')), Math.max(1, end - now()));
        Promise.resolve().then(() => ev(QM_BUILD_EXPRESSION)).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
      });
      const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!result || typeof result !== 'object') throw new Error('qm-build-response-invalid');
      if (result.err !== 'no-index-js') return result;
      last = result.err;
    } catch (error) {
      if (error.message === 'qm-build-read-timeout') return { err: 'build-read-timeout' };
      if (!/execution context was destroyed|cannot find context|inspected target navigated|context.*destroyed/i.test(String(error.message || error))) throw error;
      last = 'page-context-loading';
    }
    await pause(Math.min(pollMs, Math.max(1, end - now())));
  }
  return { err: last };
}
