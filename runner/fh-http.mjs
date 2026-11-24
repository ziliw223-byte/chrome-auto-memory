import { parse } from 'parse5';
import { fhCookiesFor } from './fh-ticket.mjs';
import { FH_SCOPE_KEYS, fhNativeSession, fhPickApp, fhScopeError } from './fh-session.mjs';

const origin = 'https://cp.yc.ifeng.com';
const main = new URL('/cp/main/index', origin);
const attr = (node, name) => node?.attrs?.find(a => a.name === name)?.value;
function* elements(node, tag) {
  for (const child of node.childNodes || []) {
    if (child.tagName && (!tag || child.tagName === tag)) yield child;
    yield* elements(child, tag);
  }
}
function words(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes || []).map(words).join('');
}
function optionRows(select) {
  return select ? [...elements(select, 'option')].map(o => ({
    value: attr(o, 'value') ?? words(o).trim(), textContent: words(o).trim(),
  })) : null;
}
function sessionPage(html) {
  const tags = [...elements(parse(html))];
  const byId = id => tags.find(n => attr(n, 'id') === id);
  return { login: !!byId('loginForm'), distributors: optionRows(byId('distributor_id') || byId('CPID')),
    platforms: optionRows(byId('platform_id')), base: attr(tags.find(n => n.tagName === 'base' && attr(n, 'href')), 'href') };
}
export function fhTable(html, header) {
  const tables = [...elements(parse(html), 'table')].map(table => {
    const ths = [...elements(table, 'th')].map(n => words(n).trim()).filter(Boolean);
    const rows = [...elements(table, 'tbody')].flatMap(b => [...elements(b, 'tr')].map(tr =>
      [...elements(tr, 'td')].map(td => words(td).trim().replace(/\s+/g, ' '))));
    return { ths, rows, htmlLen:html.length };
  }).filter(t => t.ths.includes(header));
  if (tables.length !== 1) throw Error('凤凰网列表表头未唯一命中，无法核验当前记录');
  return tables[0];
}
export function fhForm(html) {
  const forms = [...elements(parse(html), 'form')].filter(form =>
    [...elements(form, 'select')].some(s => attr(s, 'name') === 'short_template_id'));
  if (forms.length !== 1) throw Error('凤凰网创建规则表单未唯一命中');
  const form = forms[0], hidden = Object.create(null), radioChecked = Object.create(null);
  const options = name => optionRows([...elements(form, 'select')].find(s => attr(s, 'name') === name))?.map(o => o.value) || [];
  const inputs = [...elements(form, 'input')];
  for (const input of inputs) {
    const name = attr(input, 'name'), type = attr(input, 'type')?.toLowerCase();
    if (!name) continue;
    if (type === 'hidden') hidden[name] = attr(input, 'value') || '';
    if (type === 'radio' && (attr(input, 'checked') !== undefined || radioChecked[name] === undefined)) radioChecked[name] = attr(input, 'value') ?? 'on';
  }
  return { action:attr(form, 'action'), method:(attr(form, 'method') || 'get').toLowerCase(), hidden, radioChecked,
    hasReader:inputs.some(i => attr(i, 'name') === 'reader_type'), opts:{short:options('short_template_id'), ded:options('deduction_template_id')} };
}

export async function openFhHttp(ticket, account, node, { request = fetch, allowSubmit = false, appType } = {}) {
  if (fhScopeError(node.fhScope) || !node.idAnchor || !node.miniapp) throw Error('凤凰网所选档缺少身份或小程序作用域');
  const cookiesFor = url => fhCookiesFor(ticket, account, node.idAnchor, url);
  const joined = list => list.map(c => c.name + '=' + c.value).join('; ');
  let selected, base;
  async function send(url, opts) {
    if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith('/cp/')) throw Error('fh-route-invalid');
    let cookies = cookiesFor(url);
    if (selected) cookies = cookies.filter(c => !FH_SCOPE_KEYS.includes(c.name)).concat(FH_SCOPE_KEYS.map(name => ({ name, value:encodeURIComponent(selected[name]) })));
    const res = await request(url, { ...opts, headers:{...opts.headers, Cookie:joined(cookies)}, redirect:'manual', signal:AbortSignal.timeout(12000) });
    if (res.status === 401 || (res.status >= 300 && res.status < 400 && /login/i.test(res.headers.get('location') || ''))) throw Error('fh-ticket-expired');
    if (!res.ok) throw Error('fh-http-' + res.status);
    return res;
  }
  const allowed = new Map([['/cp/main/index','GET'], ['/cp/head/getUname.do','POST'], ['/cp/beiwo/rechargeData/platformList.do','POST'], ['/cp/beiwo/rechargeData/packageList.do','POST']]);
  const parseSessionPage = html => {
    const page = sessionPage(html);
    if (!base) {
      base = new URL(page.base || main.href, main);
      if (base.origin !== origin || base.username || base.password || !base.pathname.startsWith('/cp/')) throw Error('fh-base-invalid');
    }
    return page;
  };
  const session = await fhNativeSession({idAnchor:node.idAnchor,scope:node.fhScope,appType}, parseSessionPage, {
    location:main, document:{cookie:joined(cookiesFor(main).filter(c => !c.httpOnly))},
    fetch:async (route, opts) => {
      const url = new URL(route, origin);
      if (allowed.get(url.pathname) !== (opts.method || 'GET')) throw Error('fh-route-invalid');
      return send(url, opts);
    },
  });
  if (session.error) throw Error(session.detail || session.error);
  selected = fhPickApp(session.miniapp, node.miniapp, node.fhScope).scope;
  async function business(route, params) {
    const url = new URL(route, base);
    const res = await send(url, params ? {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(params)} : {method:'GET'});
    const text = await res.text();
    if (text.includes('login_login') || /id=["']loginForm["']/i.test(text)) throw Error('fh-ticket-expired');
    return text;
  }
  let dispatched = false;
  return {
    async table(route, params) {
      if (!['put/books/list.do','put/rule/list.do'].includes(route)) throw Error('fh-route-invalid');
      return fhTable(await business(route, params), route === 'put/books/list.do' ? '书籍名称' : '备注信息');
    },
    async form() { return fhForm(await business('put/rule/add.do?is_iaa=0')); },
    async submit(form, payload) {
      if (!allowSubmit || dispatched || form.method !== 'post' || !form.action ||
          new URL(form.action, base).href !== new URL('put/rule/save.do', base).href) throw Error('fh-submit-disallowed');
      dispatched = true;
      const text = await business('put/rule/save.do', payload);
      return {status:200, len:text.length, body:text.slice(0,6000)};
    },
  };
}
