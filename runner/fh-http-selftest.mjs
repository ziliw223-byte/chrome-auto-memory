import assert from 'node:assert/strict';
import { openFhHttp, fhTable, fhForm } from './fh-http.mjs';

const origin = 'https://cp.yc.ifeng.com';
const ticket = { platform:'凤凰网', origin, servedAccount:'A', identity:'reader',
  cookies:[{domain:'cp.yc.ifeng.com',path:'/cp',name:'sid',value:'fixture',httpOnly:true}] };
const selected = { idAnchor:'reader', miniapp:'故事', fhScope:{session_distributor_id:'agent',session_platform_id:'dy',session_package_value:'book'} };
const html = '<base href="/cp/"><select id="distributor_id"><option value="agent">主体</option></select>';
const formHtml = '<form method="POST" action="put/rule/save.do"><select name="short_template_id"><option value="3">三</select><select name="deduction_template_id"><option value="7">七</select><input type="hidden" name="version" value="1&amp;2"><input checked type="radio" name="book_type" value="2"></form>';
const tableHtml = '<table><thead><tr><th>书籍ID<th>书籍名称<tbody><tr><td>10<td>字&amp;句</table>';
let saves = 0, result = 'ok', account = 'reader', menu = html;
const request = async (url, opts) => {
  assert.equal(url.origin, origin);
  assert.equal(opts.redirect, 'manual');
  const json = value => {
    const res = Response.json(value);
    Object.defineProperty(res, 'url', {value:url.href});
    return res;
  };
  switch (url.pathname) {
    case '/cp/main/index': return new Response(menu);
    case '/cp/head/getUname.do': return json({list:[{USERNAME:account}]});
    case '/cp/beiwo/rechargeData/platformList.do': return json([{id:'dy',cn_name:'抖音'}]);
    case '/cp/beiwo/rechargeData/packageList.do': return json([{package_value:'book',package_name:'故事'}]);
  }
  assert.ok(opts.headers.Cookie.includes('session_package_value=book'));
  if (url.pathname === '/cp/put/books/list.do') return new Response(tableHtml);
  if (url.pathname === '/cp/put/rule/add.do') return new Response(formHtml);
  if (url.pathname !== '/cp/put/rule/save.do') throw Error('unexpected URL');
  saves++;
  if (result === 'lost') throw Error('response lost');
  return new Response('success');
};
const open = (allowSubmit, n = selected, t = ticket) => openFhHttp(t,'A',n,{request,allowSubmit});
const direct = await open(false);
const form = await direct.form();
assert.deepEqual(form.opts,{short:['3'],ded:['7']});
assert.equal(form.hidden.version,'1&2');
assert.equal(form.radioChecked.book_type,'2');
assert.deepEqual((await direct.table('put/books/list.do', {bookName:'字&句'})).rows,[['10','字&句']]);
await assert.rejects(direct.submit(form, {}), /disallowed/);
await assert.rejects(direct.table('put/rule/save.do', {}), /route-invalid/);
assert.throws(()=>fhTable('<html></html>','ID'), /列表/);
assert.throws(()=>fhForm('<html></html>'), /表单/);
const write = await open(true);
await assert.rejects(write.submit({...form,action:'https://example.com/'},{}), /disallowed/);
assert.equal(saves,0);
assert.equal((await write.submit(form, {})).body,'success');
await assert.rejects(write.submit(form, {}), /disallowed/);
const uncertain = await open(true);
result = 'lost';
await assert.rejects(uncertain.submit(form,{}), /response lost/);
await assert.rejects(uncertain.submit(form,{}), /disallowed/);
assert.equal(saves,2);
account = 'other';
await assert.rejects(open(false), /身份|账号/);
account = 'reader';
await assert.rejects(open(false,{...selected,miniapp:'other'}), /小程序/);
menu = '<base href="/cp/"><select id="platform_id"><option value="dy">抖音</select>';
await assert.rejects(open(false), /作用域/);
const sub = {...ticket,cookies:[...ticket.cookies,...[['plat_type','1'],['session_distributor_id','agent']].map(([name,value])=>({name,value,domain:'cp.yc.ifeng.com',path:'/cp'}))]};
await open(false,selected,sub);
console.log('PASS Phoenix HTTP scope, subaccounts, inert HTML parsing, dry mode and one-shot submission');
