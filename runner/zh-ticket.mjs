import { connectSessionPage, readBrowserSnapshot, writeBrowserSnapshot } from './browser-session-state.mjs';

const origin = 'https://ecom.zhihu.com';
const routes = new Set(['user_info', 'agent/apps', 'works', 'ad-link/config-options', 'ad-links', 'ad-link'].map(p => '/api/km-agent/' + p));
const fail = code => { throw Error(code); };

export function loadZhTicket(root, key, account, anchor) {
  const s = readBrowserSnapshot(root,key);
  if (s.platform !== '知乎' || s.origin !== origin || s.servedAccount !== account || !anchor ||
      s.identity !== String(anchor) || !Array.isArray(s.cookies)) fail('zh-ticket-mismatch');
  return s;
}

export async function zhTicketRequest(ticket, route, options = {}, fetcher = fetch) {
  const url = new URL(route, origin);
  const method = options.method || 'GET';
  if (url.origin !== origin || !routes.has(url.pathname) || method !== (url.pathname.endsWith('/ad-link') ? 'POST' : 'GET')) fail('zh-ticket-route-invalid');
  const cookie = ticket.cookies.filter(c => {
    const domain = String(c.domain || ''), path = c.path || '/';
    return (url.hostname === domain || (domain.startsWith('.') && (url.hostname.endsWith(domain) || url.hostname === domain.slice(1)))) &&
      (url.pathname === path || url.pathname.startsWith(path.endsWith('/') ? path : path + '/')) &&
      (!(c.expires > 0) || c.expires > Date.now()/1000);
  }).sort((a,b) => b.path.length - a.path.length).map(c => c.name + '=' + c.value).join('; ');
  if (!cookie) fail('zh-ticket-expired');
  const response = await fetcher(url, {method, redirect:'manual', signal:AbortSignal.timeout(url.pathname.endsWith('/user_info') ? 4500 : 20000),
    headers:{Cookie:cookie, Accept:'application/json', ...(options.body && {'Content-Type':'application/json'})},
    ...(options.body && {body:JSON.stringify(options.body)})});
  if (response.status === 401 || response.status === 302) fail('zh-ticket-expired');
  if (response.status >= 500 || response.status === 429) fail('zh-request-unavailable');
  let json;
  try {
    json = JSON.parse(await response.text(), (k,v,ctx) =>
      typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v) ? ctx.source : v);
  } catch { fail('zh-response-invalid'); }
  if (Number(json?.code) === 40100) fail('zh-ticket-expired');
  if (method === 'GET' && (!response.ok || json?.error)) fail('zh-request-refused');
  if (url.pathname === '/api/km-agent/ad-links' && !Array.isArray(json?.data)) fail('zh-links-invalid');
  return {status:response.status,json};
}

export async function verifyZhTicket(ticket) {
  const {json} = await zhTicketRequest(ticket,'/api/km-agent/user_info');
  const d = json?.data;
  const identity = String(d?.member_name || d?.name || d?.staff_name || d?.member_id || '');
  if (!identity || identity !== ticket.identity) fail('zh-ticket-mismatch');
}

export async function captureZhTicket(root,key,record) {
  if (record.plat !== '知乎' || record.verifiedHost !== 'ecom.zhihu.com' || !record.authFingerprint) fail('zh-ticket-mismatch');
  const page = await connectSessionPage(record.port,{host:record.verifiedHost});
  try {
    const {cookies} = await page.send('Network.getCookies',{urls:[...routes].map(p => origin+p)});
    const ticket = {key,platform:'知乎',origin,servedAccount:record.servedAccount,identity:String(record.authFingerprint),cookies};
    await verifyZhTicket(ticket);
    writeBrowserSnapshot(root,key,ticket);
  } finally { page.close(); }
}
