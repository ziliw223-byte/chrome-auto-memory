import { connectSessionPage, readBrowserSnapshot, writeBrowserSnapshot } from './browser-session-state.mjs';

const endpoint = new URL('https://cp.yc.ifeng.com/cp/head/getUname.do');

export function fhCookiesFor(ticket, account, anchor, url) {
  if (url.origin !== endpoint.origin || !anchor || ticket?.platform !== '凤凰网' || ticket.origin !== endpoint.origin ||
      ticket.servedAccount !== account || ticket.identity !== anchor || !Array.isArray(ticket.cookies)) {
    throw Error('fh-ticket-mismatch');
  }
  const cookies = ticket.cookies.filter(c => {
    const { domain, path } = c;
    return typeof domain === 'string' && typeof path === 'string' && path.startsWith('/') &&
      (domain === endpoint.hostname || (domain.startsWith('.') && (endpoint.hostname.endsWith(domain) || endpoint.hostname === domain.slice(1)))) &&
      (url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : path + '/')) &&
      (!(c.expires > 0) || c.expires > Date.now() / 1000);
  }).sort((a, b) => b.path.length - a.path.length);
  if (!cookies.length) throw Error('fh-ticket-expired');
  for (const c of cookies.filter(c => c.name === 'session_user_name')) {
    let name;
    try { name = decodeURIComponent(c.value); } catch {}
    if (name !== anchor) throw Error('fh-ticket-mismatch');
  }
  return cookies;
}

export async function verifyFhTicket(ticket, account, anchor, request = fetch) {
  const cookies = fhCookiesFor(ticket, account, anchor, endpoint);
  const response = await request(endpoint, {
    method: 'POST', body: '', redirect: 'manual', signal: AbortSignal.timeout(4500),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookies.map(c => c.name + '=' + c.value).join('; ') },
  });
  if (response.status === 401 || (response.status >= 300 && response.status < 400 && /login/i.test(response.headers.get('location') || ''))) throw Error('fh-ticket-expired');
  if (!response.ok) throw Error('fh-check-unavailable');
  const body = await response.text();
  if (!/application\/json/i.test(response.headers.get('content-type') || '')) {
    if (/login_login|id=["']loginForm["']/i.test(body)) throw Error('fh-ticket-expired');
    throw Error('fh-check-unavailable');
  }
  let data;
  try { data = JSON.parse(body); } catch { throw Error('fh-check-unavailable'); }
  if (!Array.isArray(data?.list) || data.list.length !== 1 || typeof data.list[0]?.USERNAME !== 'string' || !data.list[0].USERNAME.trim()) {
    throw Error('fh-check-unavailable');
  }
  if (data.list[0].USERNAME !== anchor) throw Error('fh-ticket-mismatch');
}

export async function checkSavedFhTicket(root, key, account, anchor) {
  await verifyFhTicket(readBrowserSnapshot(root, key), account, anchor);
}

export async function captureFhTicket(root, key, record) {
  if (record.plat !== '凤凰网' || record.verifiedHost !== endpoint.hostname || !record.identity) throw Error('fh-ticket-mismatch');
  const ctx = await connectSessionPage(record.port, { host: endpoint.hostname });
  try {
    const { cookies } = await ctx.send('Network.getCookies', { urls: [endpoint.href, ...['/cp/main/index', '/cp/beiwo/rechargeData/packageList.do', '/cp/put/books/list.do', '/cp/put/rule/add.do', '/cp/put/rule/list.do', '/cp/put/rule/save.do'].map(p => new URL(p,endpoint).href)] });
    const ticket = { key, platform: record.plat, origin: endpoint.origin, servedAccount: record.servedAccount, identity: record.identity, cookies };
    await verifyFhTicket(ticket, record.servedAccount, record.identity);
    writeBrowserSnapshot(root, key, ticket);
  } finally { ctx.close(); }
}
