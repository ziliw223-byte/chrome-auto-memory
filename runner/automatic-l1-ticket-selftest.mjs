import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { verifyAutomaticTicket, dzRequest, gaiaRequest } from './automatic-l1-ticket.mjs';

const gaia = { platform: '掌阅', identity: '12', gaiaAuth: { identity: '12' }, local: { token: 'fixture' } };
const cookie = { domain: 'admin.wqxsw.com', path: '/admin', name: 'session', value: 'fixture-A' };
const dz = { platform: '点众', identity: '15', cookies: [
  cookie, { ...cookie, domain: 'example.test' }, { ...cookie, path: '/admin-other' }, { ...cookie, expires: 1 },
] };
globalThis.fetch = async (url, options) => {
  assert.equal(url.origin, 'https://gaia.zhangyue.com');
  assert.equal(options.headers.Authorization, 'Bearer fixture');
  return Response.json({ code: 0, body: { id: 50, agent_id: 12 } });
};
assert.equal(await verifyAutomaticTicket(gaia), '50');
await assert.rejects(verifyAutomaticTicket({ ...gaia, identity: '13' }), /ticket-owner-mismatch/);
await assert.rejects(gaiaRequest(gaia, 'https://example.test/gaia/v1/open_api/user'), /route-invalid/);
globalThis.fetch = async () => Response.json({ code: 11002 });
await assert.rejects(verifyAutomaticTicket(gaia), /ticket-expired/);

let slot = 'A';
globalThis.fetch = async (url, options) => {
  assert.equal(url.origin, 'https://admin.wqxsw.com');
  assert.equal(options.headers.Cookie, 'session=fixture-' + slot);
  assert.equal(options.redirect, 'manual');
  if (url.pathname.includes('authswitch')) return Response.json({ rows: [{ username: slot, nickname: 'fixture' }] });
  if (url.pathname.includes('bookshort')) return Response.json({ rows: [{ bookId: '1' }] });
  return new Response('<input name="row[admin_id]" value="15">');
};
assert.equal(await verifyAutomaticTicket(dz, 'A'), '15');
await assert.rejects(verifyAutomaticTicket(dz, 'B'), /ticket-owner-mismatch/);
await assert.rejects(verifyAutomaticTicket({ ...dz, identity: '16' }, 'A'), /dz-owner-mismatch/);
slot = 'B';
assert.equal(await verifyAutomaticTicket({ ...dz, cookies: [{ ...cookie, value: 'fixture-B' }] }, 'B'), '15');
await assert.rejects(dzRequest(dz, 'https://example.test/admin/auth'), /route-invalid/);
globalThis.fetch = async () => new Response(null, { status: 302, headers: { location: '/admin/index/login' } });
await assert.rejects(verifyAutomaticTicket(dz, 'A'), /ticket-expired/);
let posts = 0;
globalThis.fetch = async () => { posts++; throw Error('response lost'); };
await assert.rejects(dzRequest(dz, '/admin/referral/referral/add', { method: 'POST' }), /response lost/);
assert.equal(posts, 1);

// Exercise the panel's recovery decision without starting a Panel or opening a browser.
const panel = readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const start = panel.indexOf('async function selectedAutomaticTicket(');
const end = panel.indexOf('async function selectedZhTicket(', start);
assert.ok(start >= 0 && end > start);
const entry = { acc: 'A', id: 'bid-1' }, node = { account: 'fixture', password: 'fixture' };
const record = { plat: '点众', servedAccount: 'A', slot: 'B', port: 41001, identity: '15' };
const records = new Map([['keyB', record]]);
let fault, recoveries = 0;
const choose = vm.runInNewContext(panel.slice(start, end) + ';selectedAutomaticTicket', {
  resolveLoginTestKey: async () => 'keyB', LOGIN_TEST_SESSIONS: records, PROJECT_ROOT: 'fixture',
  matchesPlatformSessionAnchor: (anchor, r) => anchor === r.identity,
  loadAutomaticTicket: () => ({}),
  verifyAutomaticTicket: () => { if (fault) throw Error(fault); return '15'; },
  ACCOUNT_WORK: { getStore: () => ({}) },
  ACCOUNT_SESSIONS: { load: async (key, credentials, scope, { force }) => {
    assert.equal(key, 'keyB'); assert.equal(credentials, node); assert.ok(force);
    recoveries++; fault = null;
  } },
});
const selected = (restore, slot = 'B') => choose(entry, '点众', node, '15', slot, restore);
assert.equal((await selected(true)).identity, '15');
await assert.rejects(selected(true, 'A'), /login-test-required/);
fault = 'ticket-expired';
await assert.rejects(selected(false), /ticket-expired/);
assert.equal(recoveries, 0);
assert.equal((await selected(true)).port, 41001);
assert.equal(recoveries, 1);
fault = 'network-error';
await assert.rejects(selected(true), /network-error/);
assert.equal(recoveries, 1);
console.log('PASS automatic L1 tickets, slot ownership, scoped recovery and single submission');
