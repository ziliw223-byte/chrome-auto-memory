// User-initiated tab selection in a workbench-owned, account-specific Chrome process.
// Callers verify the profile and process first. Only inspect tab metadata.
export function platformPage(pages, origin, targetId = '') {
  const matches = pages.filter(page => {
    if (page.type !== 'page' || (targetId && page.id !== targetId)) return false;
    try { return new URL(page.url).origin === origin; } catch { return false; }
  });
  return matches.length === 1 ? matches[0] : null;
}

// An explicit click may activate a tab. Passive callers only inspect metadata.
export function boundLoginTab(tabs, origins, targetId = '') {
  const candidates = tabs.filter(tab => {
    if (tab.type !== 'page' || !tab.id) return false;
    try { return origins.includes(new URL(tab.url).origin); } catch { return false; }
  });
  const bound = candidates.find(tab => tab.id === targetId);
  if (bound) return bound;
  // A different tab at the same origin is not proof of a redirect or renewal.
  if (targetId || candidates.length > 1) throw Error('login-tab-selection-required');
  return candidates[0];
}

export async function selectLoginTab(port, home, alternateOrigins = [], request = fetch, targetId = '') {
  const entry = new URL(home);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || entry.protocol !== 'https:') {
    throw Error('invalid-login-tab');
  }
  const call = async (route, method = 'GET') => {
    const r = await request('http://127.0.0.1:' + port + route, {
      method, redirect:'error', signal:AbortSignal.timeout(3000)
    });
    if (!r.ok) throw Error('login-tab-unavailable');
    return r;
  };
  const pages = await (await call('/json/list')).json();
  const tab = boundLoginTab(pages, [entry.origin, ...alternateOrigins], targetId);
  if (tab) {
    await call('/json/activate/' + encodeURIComponent(tab.id));
    return tab.id;
  }
  const created = await (await call('/json/new?' + encodeURIComponent(home), 'PUT')).json();
  if (!created.id || created.type !== 'page') throw Error('login-tab-open-failed');
  return created.id;
}

export async function showLoginTab(port, home, alternateOrigins = [], request = fetch) {
  try { await selectLoginTab(port, home, alternateOrigins, request); return true; }
  catch { return false; }
}
