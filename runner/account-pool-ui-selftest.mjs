// Execution-machine fixture only; fake-indexeddb is installed in a task-local /tmp directory.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const { IDBFactory } = await import(pathToFileURL(process.env.FAKE_INDEXEDDB_MODULE || '/tmp/account-pool-fixture-deps/node_modules/fake-indexeddb/build/esm/index.js'));
const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const part = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a + from.length); assert(a >= 0 && b > a, from); return source.slice(a, b); };
let checks = 0;
const check = (name, fn) => { fn(); checks++; };
const db = new IDBFactory();
const tabs = [0, 1].map(() => { const context = vm.createContext({ indexedDB: db, crypto: { randomUUID }, structuredClone, console }); vm.runInContext(read('./panel/l4-queue.js'), context); return context.L4Queue; });
const row = { acc: 'B', book: 'fixture', plat: 'zh', chain: 'std', accSet: 'bid-2', nc: 'fixture-1', page: 'pages/read', params: 'x=1', accSetContext: { digest: 'link-v1', executionDigest: 'exec-v1' } };
await Promise.all(tabs.map(tab => tab.enqueue([row, structuredClone(row)])));
check('transactional enqueue is durable and idempotent across two tabs', () => assert.equal(tabs[0].keyOf(row), tabs[1].keyOf(row)));
assert.equal((await tabs[0].rows()).length, 1);
checks++;
const claims = await Promise.all(tabs.map(tab => tab.claim(row)));
check('two consumers claim once', () => assert.equal(claims.filter(Boolean).length, 1));
await tabs[0].complete(row, claims.find(Boolean), { status: 'fail', saveState: 'saved', strategyId: 'fixture-sid', acc: 'B', accSet: 'bid-2' });
await tabs[1].enqueue([row]);
check('failed/saved row cannot be automatically replayed after reload', () => assert.equal((claims.filter(Boolean)).length, 1));
assert.equal(await tabs[1].claim(row), null); checks++;
const history = await tabs[1].history();
check('history preserves real run identity, saved fact and strategy ID', () => { assert.equal(history.length, 1); assert.equal(history[0].strategyId, 'fixture-sid'); assert.equal(history[0].saveState, 'saved'); assert.equal(history[0].runId, claims.find(Boolean)); });
const other = { ...row, accSet: 'bid-3' }; await tabs[0].enqueue([other]);
assert(await tabs[1].claim(other)); checks++;
const pending = { ...row, nc: 'fixture-pending' }; await tabs[0].enqueue([pending]); await tabs[1].discard(pending);
assert.equal(await tabs[0].claim(pending), null); checks++;

const jz = read('./panel/jz1.html'), l4 = read('./panel/l4.html');
for (const [name, html] of [['jz1', jz], ['l4', l4]]) {
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) if (match[2].trim()) new vm.Script(match[2], { filename: name + '.inline.js' });
  checks++;
}
const store = new Map([['l4-inbox', '{broken-json']]);
const ui = vm.createContext({ localStorage: { getItem: k => store.get(k) || null, removeItem: k => store.delete(k) }, qrows: [], L4_ACCS: ['B'], acc: () => 'B', plat: () => 'zh', chain: () => 'std' });
vm.runInContext(part(l4, 'function pullInbox(){', 'async function boot(){') + ';globalThis.pull=pullInbox;', ui);
ui.pull(); check('bad inbox JSON is never deleted', () => assert.equal(store.get('l4-inbox'), '{broken-json'));
store.set('l4-inbox', JSON.stringify([row, { ...row, acc: 'A' }]));
const pulled = ui.pull();
check('valid inbox remains until durable ACK and foreign-account rows remain visible', () => { assert.equal(pulled.added, 1); assert.equal(pulled.skippedAcc, 1); assert(store.has('l4-inbox')); });

let responseValue = { ok: true, marker: 'fixture' };
const editor = vm.createContext({ AF_DRAFT: { id: 'bid-2' }, AF_OWNER: 'draft-one', AF_EDIT_VERSION: 1, AF_REQUESTS: new Map(), fetch: async () => ({ ok: true, status: 200, json: async () => responseValue }) });
vm.runInContext(part(jz, 'async function afFetch(', "document.addEventListener('input'") + ';globalThis.request=afFetch;', editor);
const options = { body: JSON.stringify({ op: 'probe', plat: '知乎', kind: 'miniapp' }) };
const old = await editor.request('/api/accsets', options); editor.AF_OWNER = 'draft-two';
await assert.rejects(() => old.json(), /旧响应已丢弃/); checks++;
const changed = await editor.request('/api/accsets', options); editor.AF_EDIT_VERSION++;
await assert.rejects(() => changed.json(), /旧响应已丢弃/); checks++;
const first = await editor.request('/api/accsets', options), newest = await editor.request('/api/accsets', options);
await assert.rejects(() => first.json(), /旧响应已丢弃/); assert.equal((await newest.json()).marker, 'fixture'); checks++;

let delivered, calls = 0;
const ingest = vm.createContext({ B_SETS: [], B_NB_SETS: [], L4_ACCS: ['B'], $: () => ({ textContent: '' }), L1_FETCH_TIMEOUT: 100,
  ingCard: () => ({ queued() {}, step() {}, log() {}, done() {} }), ingState: new Map(), failLine() {},
  postNDJSON: async (url, body, event) => { calls++; event({ done: true, ok: true, contract: { 商品行ID: 'fixture-product-' + calls, 商品行名: body.book, 复用: true } }); },
  l4Finish: rows => { delivered = rows; }, console,
});
vm.runInContext(part(jz, 'async function sendToL4Inner(', 'function storeRowHTML(') + ';globalThis.send=sendToL4Inner;', ingest);
const same = { ...row, startCh: '1', mark: '2', accSetContext: { ...row.accSetContext, libIn: true } };
await ingest.send([same, { ...same, nc: 'fixture-slot-B' }, { ...same, accSet: 'bid-3' }]);
check('same-scope double slots share one ingest and every consumer receives product ID', () => { assert.equal(calls, 2); assert.equal(delivered.length, 3); assert.equal(delivered[0].ingest.productId, delivered[2].ingest.productId); });
console.log(`account-pool-ui: ${checks}/${checks} passed; actual queue and HTML functions; zero platform requests`);
