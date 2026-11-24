import assert from 'node:assert/strict';
import { verifyFhTicket } from './fh-ticket.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const cookie = { name:'session', value:'fixture', domain:'cp.yc.ifeng.com', path:'/cp' };
const ticket = { platform:'凤凰网', origin:'https://cp.yc.ifeng.com', servedAccount:'A', identity:'user',
  cookies:[cookie, { ...cookie, domain:'other.test' }, { ...cookie, path:'/cp/store' }, { ...cookie, expires:1 }] };
const valid = async (url, options) => {
  assert.equal(url.href, 'https://cp.yc.ifeng.com/cp/head/getUname.do');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.Cookie, 'session=fixture');
  assert.equal(options.method, 'POST');
  assert.equal(options.body, '');
  return Response.json({ list:[{ USERNAME:'user' }] });
};
await verifyFhTicket(ticket, 'A', 'user', valid);
await assert.rejects(verifyFhTicket(ticket, 'B', 'user', valid), /mismatch/);
await assert.rejects(verifyFhTicket(ticket, 'A', 'other', valid), /mismatch/);
const check = response => verifyFhTicket(ticket, 'A', 'user', async () => response);
await assert.rejects(check(Response.json({ list:[{ USERNAME:'other' }] })), /mismatch/);
await assert.rejects(check(Response.json({ list:[{ NAME:'user' }] })), /unavailable/);
await assert.rejects(check(Response.json({ list:[{}, {}] })), /unavailable/);
await assert.rejects(check(new Response('down', {status:503})), /unavailable/);
await assert.rejects(check(new Response('<input id="loginForm">')), /expired/);
await assert.rejects(check(new Response(null, { status:302, headers:{location:'/cp/login'} })), /expired/);
await assert.rejects(verifyFhTicket({ ...ticket, cookies:[] }, 'A', 'user', valid), /expired/);
await assert.rejects(verifyFhTicket({ ...ticket, cookies:[{ ...cookie,name:'session_user_name',value:'other' }] }, 'A', 'user', valid), /mismatch/);

// Run the real status handler with a closed login window and with a missing legacy ticket.
const src = readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const begin = src.indexOf('async function l1SavedSessionStatus(');
const end = src.indexOf('\n  }', begin);
assert.ok(begin >= 0 && end > begin);
const record = { plat:'凤凰网', servedAccount:'A', mode:'human', identity:'user', port:4242 };
let failure, alive = false, ports = 0, captures = 0, reopens = 0;
const fhHelper = src.slice(src.indexOf('async function selectedFhTicket('), src.indexOf('async function selectedYyTicket('));
const status = vm.runInNewContext(fhHelper + src.slice(begin, end + 4) + ';l1SavedSessionStatus', {
  CUSTOMER_PANEL:true, PROJECT_ROOT:'fixture', LOGIN_TEST_SESSIONS:new Map([['key', record]]),
  platformLoginConfigured:()=>true, resolveLoginTestKey:async ()=>'key',
  matchesPlatformSessionAnchor:(anchor,r)=>r.identity === anchor,
  checkSavedFhTicket:async ()=>{ if (failure) throw failure; },
  holdWorkPort:()=>{ ports++; }, loginTestAlive:async ()=>alive,
  reopenSavedBrowser:async ()=>{ reopens++; alive=true; }, ownsLoginTestProcess:async ()=>alive,
  captureFhTicket:async ()=>{ captures++; },
});
const entry = { id:'bid-3', acc:'A', plats:{凤凰网:{idAnchor:'user'}} };
const selected = restore => status(entry, 'fh', '凤凰网', restore);
assert.equal((await selected(true)).auth_status, 'VALID');
assert.equal(ports, 0);
failure = Error('fh-check-unavailable');
assert.equal((await selected(true)).auth_status, 'CHECK_ERROR');
assert.equal(ports, 0);
failure = Error('fh-ticket-expired');
assert.equal((await selected(true)).auth_status, 'EXPIRED');
assert.equal(reopens, 0);
failure = Object.assign(Error('missing'), { code:'ENOENT' });
assert.equal((await selected(false)).auth_status, 'EXPIRED');
assert.equal((await selected(true)).auth_status, 'VALID');
assert.equal(captures, 1);
assert.equal(reopens, 1);
console.log('PASS Phoenix ticket ownership, HTTP identity check, cold status and legacy migration');
