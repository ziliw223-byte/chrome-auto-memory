import { readBrowserSnapshot, assertSnapshot } from './browser-session-state.mjs';
import { browserBindings } from './dz-authswitch.mjs';
import { extractDzOwner, assertDzOwner } from './dz-owner.mjs';

const origins = {掌阅:'https://gaia.zhangyue.com', 点众:'https://admin.wqxsw.com'};

export function loadAutomaticTicket(root,key,platform,account,anchor) {
  const snapshot = readBrowserSnapshot(root,key);
  if (!anchor || snapshot.platform !== platform || snapshot.servedAccount !== account ||
      String(snapshot.identity) !== String(anchor) || snapshot.origin !== origins[platform]) throw Error('ticket-owner-mismatch');
  assertSnapshot(snapshot);
  return snapshot;
}

export function gaiaAppType(name, group) {
  for (const raw of [name, group]) {
    const types = ['微信小程序', '抖音小程序'].filter(type => String(raw || '').includes(type));
    if (types.length) return types.length === 1 ? types[0] : '';
  }
  return '';
}

export async function gaiaRequest(ticket,route,options = {}) {
  const url = new URL(route, origins.掌阅);
  if (url.origin !== origins.掌阅 || !url.pathname.startsWith('/gaia/v1/open_api/')) throw Error('gaia-ticket-route-invalid');
  const res = await fetch(url,{method:options.method || 'GET',body:options.body,redirect:'manual',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+(ticket.local.token || ticket.local.zyToken)},
    signal:AbortSignal.timeout(route.endsWith('/user') ? 4500 : 30000)});
  if (res.status === 401) throw Error('ticket-expired');
  if (!res.ok) throw Error('gaia-service-http-'+res.status);
  const json = await res.json();
  if (Number(json?.code) === 11002) throw Error('ticket-expired');
  if (json?.code !== 0 && json?.code !== '0') throw Error('gaia-service-code-'+Number(json?.code));
  return json;
}

export async function dzRequest(ticket,route,options = {}) {
  const url = new URL(route,origins.点众);
  if (url.origin !== origins.点众 || !url.pathname.startsWith('/admin/') ||
      (options.method && options.method !== 'GET' && !(options.method === 'POST' && url.pathname === '/admin/referral/referral/add'))) throw Error('dz-ticket-route-invalid');
  const cookie = ticket.cookies.filter(c => {
    const domain = c.domain, path = c.path;
    return (domain === url.hostname || (domain.startsWith('.') && (url.hostname.endsWith(domain) || url.hostname === domain.slice(1)))) &&
      (url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : path+'/')) &&
      (!(c.expires > 0) || c.expires > Date.now()/1000);
  }).sort((a,b)=>b.path.length-a.path.length).map(c=>c.name+'='+c.value).join('; ');
  if (!cookie) throw Error('ticket-expired');
  const res = await fetch(url,{...options,headers:{...options.headers,Cookie:cookie},redirect:'manual',signal:AbortSignal.timeout(15000)});
  const loginRedirect = [301, 302, 303, 307, 308].includes(res.status) && /\/login\b/i.test(res.headers.get('location') || '');
  if (res.status === 401 || loginRedirect) throw Error('ticket-expired');
  if (!res.ok) throw Error('dz-service-http-'+res.status);
  return res;
}

export async function dzRows(ticket,route) {
  const res = await dzRequest(ticket,route,{headers:{'X-Requested-With':'XMLHttpRequest'}});
  const json = await res.json();
  if (!Array.isArray(json?.rows)) throw Error('dz-ticket-list-invalid');
  return json;
}

export async function verifyAutomaticTicket(ticket,loginAccount) {
  if (ticket.platform === '掌阅') {
    const {body} = await gaiaRequest(ticket,'/gaia/v1/open_api/user');
    if (!body?.id || String(body.agent_id) !== String(ticket.identity) ||
        ticket.gaiaAuth.identity !== String(ticket.identity)) throw Error('ticket-owner-mismatch');
    return String(body.id);
  }
  const bindings = await browserBindings((p,o)=>dzRequest(ticket,p,o),origins.点众);
  if (!bindings.ok) throw Error(bindings.reason === 'login-required' ? 'ticket-expired' : 'dz-bindings-'+bindings.reason);
  if (!bindings.accounts.some(row=>row.账号 === loginAccount)) throw Error('ticket-owner-mismatch');
  for (const table of ['channelindex','index']) {
    const books = await dzRows(ticket,'/admin/bookshort/book/'+table+'?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D');
    const id = books.rows[0]?.bookId;
    if (!id) continue;
    const res = await dzRequest(ticket,'/admin/referral/referral/add?book_id='+encodeURIComponent(id)+'&chapter_id=1');
    return assertDzOwner(extractDzOwner(await res.text()),String(ticket.identity));
  }
  throw Error('dz-owner-no-book-evidence');
}
