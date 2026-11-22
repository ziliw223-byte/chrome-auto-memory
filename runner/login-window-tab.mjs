// User-initiated tab selection in a workbench-owned, account-specific Chrome process.
// Callers verify the profile and process first. Only inspect tab metadata.
export function platformPage(pages, origin, targetId = '') {
  const matches = pages.filter(page => {
    if (page.type !== 'page' || (targetId && page.id !== targetId)) return false;
    try { return new URL(page.url).origin === origin; } catch { return false; }
  });
  return matches.length === 1 ? matches[0] : null;
}

export async function showLoginTab(port, home, alternateOrigins = [], request = fetch) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !home) return false;
  const base = 'http://127.0.0.1:' + port;
  const call = (route, method = 'GET') => request(base + route, {
    method, redirect: 'error', signal: AbortSignal.timeout(2000)
  });
  try {
    const entry = new URL(home);
    if (entry.protocol !== 'https:') return false;
    const origins = new Set([entry.origin, ...alternateOrigins]);
    const response = await call('/json/list');
    if (!response.ok) return false;
    const tabs = await response.json();
    const tab = tabs.find(item => {
      if (item.type !== 'page' || !item.url || !item.id) return false;
      try { return origins.has(new URL(item.url).origin); } catch { return false; }
    });
    if (tab) return (await call('/json/activate/' + encodeURIComponent(tab.id))).ok;
    return (await call('/json/new?' + encodeURIComponent(home), 'PUT')).ok;
  } catch {
    // A tab disappearing during activation should not invalidate the existing account.
    return false;
  }
}
