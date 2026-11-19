// Isolated DOM + IndexedDB fixtures. No platform calls, production profiles or real records.
// L4_TEST_DEPS points to a temporary npm prefix containing jsdom and fake-indexeddb.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(path.join(process.env.L4_TEST_DEPS, 'package.json'));
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const root = process.env.L4_CLEANUP_ROOT || new URL('..', import.meta.url).pathname;
const html = fs.readFileSync(path.join(root, 'runner/panel/l4.html'), 'utf8');
const queueCode = fs.readFileSync(path.join(root, 'runner/panel/l4-queue.js'), 'utf8');
const main = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('async function boot()'));
assert(main);
const indexedDB = new IDBFactory();
let checks = 0;
const check = (value, message) => { assert(value, message); checks++; };
const row = (id, acc = 'A') => ({ deliveryId: 'fixture-' + id, acc, book: id, plat: 'jz', chain: 'std', page: 'pages/fixture', nc: 'fixture-' + id, params: 'fixture=1' });
const pending = row('pending'), failed = row('failed'), active = row('running'), done = row('done'), other = row('other', 'B');
async function page() {
  const dom = new JSDOM(html, { url: 'http://l4-fixture.invalid/', runScripts: 'outside-only' });
  const w = dom.window;
  w.indexedDB = indexedDB;
  w.confirm = () => true;
  w.fetch = async url => {
    assert(String(url).startsWith('/api/l4/state?'), 'unexpected business request: ' + url);
    return { json: async () => ({ ok: true, accs: ['A'], combo: false, maxConc: 2 }) };
  };
  w.eval(queueCode);
  w.eval(main.replace(/\nboot\(\);\s*$/, '\nglobalThis.fixtureRead = expression => eval(expression); globalThis.fixtureBoot = boot();'));
  await w.fixtureBoot;
  return { dom, w, q: w.L4Queue, read: expression => w.fixtureRead(expression), $: s => w.document.querySelector(s) };
}
async function until(fn) {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 5)); }
  throw Error('fixture UI did not settle');
}
let p = await page();
await p.q.enqueue([pending, failed, active, done, other]);
for (const [r, status] of [[failed, 'fail'], [done, 'ok'], [other, 'ok']]) {
  const id = await p.q.claim(r);
  await p.q.complete(r, id, { runId: id, acc: r.acc, book: r.book, platform: r.plat, chain: r.chain, status, logTail: 'fixture-heavy-log'.repeat(200) });
}
const activeId = await p.q.claim(active);
p.dom.window.close(); p = await page();
check(p.read('qrows.length') === 3, 'reload restores pending, blocked and running: ' + p.$('#msg').textContent + ' / ' + JSON.stringify(p.read('qrows')));
check(p.read('storeRecs.length') === 2, 'warehouse is scoped to served accounts');
// Editing a row must not make its persisted identity impossible to delete.
const failedIndex = p.read("qrows.findIndex(r => r.book === 'failed')");
const input = p.$(`input[data-i="${failedIndex}"][data-f="nc"]`);
input.value = 'edited-fixture'; input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
p.$(`.q-del[data-i="${failedIndex}"]`).click();
await until(() => p.read('qrows.length') === 2);
check((await p.q.history()).length === 3, 'queue deletion preserves warehouse');
p.dom.window.close(); p = await page();
check(!p.read("qrows.some(r => r.book === 'failed')"), 'blocked row stays deleted after reload');
const doneRid = p.read("storeRecs.find(r => r.book === 'done').rid");
p.$(`[data-rid-del="${doneRid}"]`).click();
await until(() => p.read('storeRecs.length') === 1);
await p.q.enqueue([done]);
check(!(await p.q.claim(done)), 'warehouse deletion cannot rearm a completed delivery');
const doneStored = (await p.q.rows()).find(x => x.key === p.q.keyOf(done));
check(!doneStored.receipt && !doneStored.row.page, 'deleted result releases heavy stored payload');
// Confirmation and transaction failures leave visible records intact.
p.w.confirm = () => false; p.$('#btnClear').click();
await new Promise(setImmediate);
check(p.read('storeRecs.length') === 1, 'cancel keeps warehouse');
p.w.confirm = () => true;
const original = p.q.removeHistory;
p.q.removeHistory = async () => { throw Error('fixture-storage-failure'); };
p.$('#btnClear').click();
await until(() => p.$('#msg').textContent.includes('fixture-storage-failure'));
check(p.read('storeRecs.length') === 1, 'failed storage cleanup does not hide records');
p.q.removeHistory = original;
p.$('#btnClear').click();
await until(() => p.read('storeRecs.length') === 0);
check((await p.q.history()).length === 1, 'bulk warehouse cleanup preserves other account');
check(p.read('qrows.length') === 2, 'warehouse cleanup preserves queue');
p.$('#btnClearQueue').click();
await until(() => p.read('qrows.length') === 1);
check(p.read("qrows[0].book === 'running'"), 'bulk queue cleanup preserves running delivery');
await p.q.complete(active, activeId, { acc: 'A', book: active.book, status: 'ok' });
p.dom.window.close(); p = await page();
check(p.read('qrows.length') === 0, 'cleared queue stays empty after reload');
check(p.read("storeRecs.length === 1 && storeRecs[0].book === 'running'"), 'completion after cleanup still reaches warehouse');
check(!(await p.q.claim(pending)), 'cleared pending delivery stays deduplicated');
// Cleanup only affects a snapshot; newer receipts from another tab survive.
const ids = (await p.q.history()).map(x => x.runId);
const later = row('later'); await p.q.enqueue([later]);
const laterId = await p.q.claim(later); await p.q.complete(later, laterId, { acc: 'A', book: 'later', status: 'ok' });
await p.q.removeHistory(ids);
check((await p.q.history()).length === 1, 'concurrent newer history survives snapshot cleanup');
p.dom.window.close();
console.log(`panel-l4-cleanup: ${checks}/${checks} passed; production page handlers + isolated IndexedDB, zero platform calls`);
