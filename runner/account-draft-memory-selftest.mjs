// Execution-machine only. DOM fixture values are synthetic; fetch never reaches a platform.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const deps = process.env.ACCOUNT_MEMORY_DEPS || '/tmp/account-memory-deps/node_modules';
const { JSDOM, VirtualConsole } = await import(pathToFileURL(deps + '/jsdom/lib/api.js'));
const { IDBFactory } = await import(pathToFileURL(deps + '/fake-indexeddb/build/esm/index.js'));
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const html = read('./panel/jz1.html'), memory = read('./panel/account-draft-memory.js');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(s => s.trim());
scripts.forEach(source => new vm.Script(source));
const plats = ['点众', '七猫', '掌阅', '知乎', '番茄', '边锋', '九州', '凤凰网', '宜阅'];
const blank = () => ({ callback: { name: '', id: '' }, recharge: { name: '', id: '' } });
const platforms = Object.fromEntries(plats.map(p => [p, { A: p === '点众' ? { slots: { A: { std: blank() }, B: { std: blank() } } } : { std: blank(), nb: blank() } }]));
const baseSets = [{ id: 'bid-1', chain: 'std', acc: 'A', builtin: true, revision: 'fixture-original' }];
let checks = 0;
const checked = (label, action) => { action(); checks++; console.log('ok ' + label); };
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const windows = [];
async function page(saved = [], strictHandoff = false, accountView = false, newTier = false) {
  const errors = [], requests = [], consoleSink = new VirtualConsole();
  consoleSink.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(html, { url: 'http://fixture.invalid:19223/jz1.html' + (accountView ? '?view=accounts' : newTier ? '?newTier=1' : ''), runScripts: 'outside-only', virtualConsole: consoleSink });
  const w = dom.window; windows.push(w);
  w.indexedDB = new IDBFactory(); w.CSS = { escape: value => value }; w.structuredClone = structuredClone;
  w.HTMLElement.prototype.scrollIntoView = () => {}; w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function(){this.open = true;};
  w.HTMLDialogElement.prototype.close = function(){this.open = false;};
  w.setInterval = () => 0;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  saved.forEach(([key, value]) => w.localStorage.setItem(key, value));
  let saveOK = false; const issued = new Map();
  w.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null; requests.push({ url, body });
    let value = { ok: false, error: 'fixture-unused-endpoint' };
    if (url === '/api/accsets' && !body) value = { ok: true, acc: 'A', plats, sets: baseSets, nbSets: [], credDraft: {}, loginAccountKeys: ['七猫'], loginProfiles: [{id:'fixture-profile',name:'fixture profile',revision:'1',credentials:{七猫:{account:'profile-user',password:'profile-password'}}}] };
    if (url === '/api/l1params') value = { ok: true, params: { platforms }, effective: { edan: { A: { default: 'fixture' } } } };
    if (String(url).startsWith('/api/l4/state')) value = { ok: true, role: 'customer', accs: ['A'], fqMode: 'fq-api3', maxConc: 2 };
    if (body?.op === 'probe') value = body.kind === 'miniapp' ? { ok: true, miniapp: [{ 名: 'fixture-app', id: 'fixture-app-id' }] } : { ok: true, callback: [{ name: 'fixture-callback', id: 'fixture-cb' }], recharge: [{ name: 'fixture-recharge', id: 'fixture-rc' }] };
    if (body?.op === 'testlogin') {
      issued.set(body.plat, { user: body.account, password: body.password });
      value = { ok: true, test: { ok: true, retained: true, port: 35001, accts: [{ 账号: body.account, 小程序: 'fixture-app', 昵称: 'fixture-account' }] } };
    }
    if (strictHandoff && body?.op === 'probe') {
      const auth = issued.get(body.plat);
      if (!auth || body.loginAccount !== auth.user || body.loginPassword !== auth.password) value = { ok: false, error: 'login-test-required', note: 'fixture missing verified receipt' };
    }
    if (body?.op === 'save-login-profile') value = { ok:true, loginProfiles:[{ ...body.profile, id:'new-profile', revision:'1' }] };
    if (body?.op === 'save') value = saveOK ? { ok: true, sets: [...baseSets, { ...body.entry, revision: 'fixture-saved-v1' }], nbSets: [], cleanup: { complete: true } } : { ok: false, error: 'fixture-save-rejected' };
    return { ok: true, status: 200, json: async () => structuredClone(value) };
  };
  w.eval(read('./panel/l4-queue.js')); w.eval(memory); w.eval(scripts[0] + ';window.fixture = { get memory(){return AF_MEMORY}, get draft(){return AF_DRAFT}, get loginState(){return AF_LOGIN_STATE}, login(p){AF_LOGIN_STATE[p]=true;} };');
  if (accountView) w.eval(scripts.at(-1));
  await tick();
  assert.equal(errors.length, 0, errors.map(e => e.message).join('\n'));
  const input = (selector, value) => { const el = w.document.querySelector(selector); assert(el, selector); el.value = value; el.dispatchEvent(new w.Event('input', { bubbles: true })); return el; };
  const change = (selector, value) => { const el = w.document.querySelector(selector); assert(el, selector); el.value = value; el.dispatchEvent(new w.Event('change', { bubbles: true })); return el; };
  return { w, input, change, requests, approve: () => { saveOK = true; }, expireSessions: () => issued.clear(), snapshot: () => Array.from({ length: w.localStorage.length }, (_, i) => { const key = w.localStorage.key(i); return [key, w.localStorage.getItem(key)]; }) };
}
try {
  const accounts = await page([], false, true);
  assert(!accounts.w.document.querySelector('[data-login-profile-form]'));
  accounts.w.document.querySelector('[data-login-profile=""]').click();
  const loginForm = accounts.w.document.querySelector('[data-login-profile-form]');
  loginForm.elements.profileName.value = 'new named profile';
  loginForm.querySelector('[data-field=account]').value = 'fixture-login';
  loginForm.querySelector('[data-field=password]').value = 'fixture-password';
  loginForm.dispatchEvent(new accounts.w.Event('submit', { bubbles:true, cancelable:true }));
  await tick();
  checked('named credentials are saved without logging in and editor closes', () => {
    assert(accounts.w.document.getElementById('accMgr').hidden);
    assert(!accounts.w.document.querySelector('[data-login-profile-form]'));
    assert(accounts.w.document.querySelector('[data-login-profile="new-profile"]'));
    assert.deepEqual(accounts.requests.filter(r => r.body).map(r => r.body.op), ['save-login-profile']);
  });
  const init = await page();
  await init.w.openSetForm(null);
  init.w.document.getElementById('loginProfileSelect').value = 'fixture-profile';
  for (const platform of ['七猫','知乎']) init.w.document.querySelector(`[data-enable-platform="${platform}"]`).click();
  await init.w.openPlatformInit('七猫');
  checked('selected profile fills only the requested platform in its own dialog', () => {
    assert(init.w.document.getElementById('platformInit').open);
    assert.equal(init.w.fixture.draft.plats['七猫'].account, 'profile-user');
    assert(init.w.document.querySelector('[data-platform-editor="知乎"]').hidden);
    assert(!init.requests.some(r => r.body?.op === 'testlogin'));
  });
  const first = await page(); const { w, input, change } = first;
  await w.openSetForm(null);
  for (const platform of ['点众','七猫']) {
    const enabled = w.document.querySelector(`[data-enable-platform="${platform}"]`);
    if (enabled && !enabled.checked) enabled.click();
  }
  const firstId = w.fixture.memory.id, setId = w.fixture.draft.id;
  input('#afEdan', 'fixture-panel'); input('#afLib', 'fixture-library'); input('#afSfx', '-fixture');
  input('input[data-syscred="cl"][data-k="account"]', 'fixture-cl');
  input('input[data-syscred="cl"][data-k="password"]', ' fixture secret " <> ');
  input('input[data-slotcred="A"][data-k="account"]', 'fixture-slot-a');
  input('input[data-slotcred="B"][data-k="password"]', 'fixture-slot-b-secret');
  input('#afPool', 'only-id-typing,');
  checked('unfinished pool syntax is retained without throwing or submitting', () => {
    assert.equal(w.fixture.memory.poolText, 'only-id-typing,'); assert.equal(w.document.querySelector('#afPoolCnt').textContent, '格式待完善');
    assert(!first.requests.some(r => r.body?.op === 'save'));
  });
  input('input[data-cred="七猫"][data-k="account"]', 'fixture-qm');
  input('input[data-cred="七猫"][data-k="password"]', 'fixture-qm-secret');
  w.fixture.login('七猫');
  await w.afProbeMp('七猫'); change('select[data-mp="七猫"]', 'fixture-app');
  await w.afProbe('七猫');
  change('select[data-path="七猫.callback"]', 'fixture-cb'); change('select[data-path="七猫.recharge"]', 'fixture-rc');
  checked('controller probe results and exact selected IDs enter the draft', () => {
    assert.equal(w.fixture.memory.entry.plats['七猫'].callback.id, 'fixture-cb');
    assert(w.fixture.memory.candidates['七猫'].recharge.length > 0);
  });
  w.afMemoryClose();
  checked('close stores a resumable draft and clears the live editor', () => { assert.equal(w.fixture.draft, null); assert(w.document.querySelector('[data-draft-resume]')); });
  const reload = await page(first.snapshot());
  checked('fresh page automatically restores the form, raw text, credentials, slots and selections', () => {
    assert.equal(reload.w.document.querySelector('#afLib').value, 'fixture-library');
    assert.equal(reload.w.document.querySelector('#afPool').value, 'only-id-typing,');
    assert.equal(reload.w.document.querySelector('input[data-syscred="cl"][data-k="password"]').value, ' fixture secret " <> ');
    assert.equal(reload.w.document.querySelector('input[data-slotcred="A"][data-k="account"]').value, 'fixture-slot-a');
    assert.equal(reload.w.document.querySelector('select[data-path="七猫.callback"]').value, 'fixture-cb');
    assert.equal(reload.w.fixture.draft.id, setId);
  });
  checked('restoring data never restores a prior login verdict', () => { assert.equal(reload.w.afLoginReady('七猫'), false); assert(reload.w.document.querySelector('button[data-probe="七猫"]').disabled); });
  await reload.w.openSetForm(null);
  checked('a second new configuration does not overwrite the first or reuse its ID', () => { assert.notEqual(reload.w.fixture.draft.id, setId); assert.equal(reload.w.afMemoryRows().length, 2); });
  const secondId = reload.w.fixture.memory.id;
  await reload.w.openSetForm(null, 'nb'); reload.input('#afPool', 'fixture-advertiser');
  checked('std and NB keep independent drafts', () => { assert.equal(reload.w.afMemoryRows().length, 3); assert.equal(reload.w.fixture.draft.chain, 'nb'); });
  await reload.w.openSetForm(null, null, false, firstId);
  checked('continuing one draft preserves other incomplete configurations', () => { assert.equal(reload.w.document.querySelector('#afPool').value, 'only-id-typing,'); assert(reload.w.afMemoryRows().some(r => r.id === secondId)); });
  reload.input('#afPool', 'fixture-advertiser');
  await reload.w.saveSet();
  checked('rejected formal save retains the draft and its raw input', () => { assert.match(reload.w.document.querySelector('#afMsg').textContent, /fixture-save-rejected/); assert(reload.w.afMemoryRows().some(r => r.id === firstId)); });
  reload.approve(); await reload.w.saveSet();
  checked('successful formal save removes only its own draft and passes saved fields to the consumer', () => {
    assert(!reload.w.afMemoryRows().some(r => r.id === firstId)); assert.equal(reload.w.afMemoryRows().length, 2);
    const saved = reload.requests.filter(r => r.body?.op === 'save').at(-1).body.entry;
    assert.equal(saved.libId, 'fixture-library'); assert.equal(saved.plats['七猫'].callback.id, 'fixture-cb'); assert.equal(saved.pool[0].name, 'fixture-advertiser');
    assert.equal(reload.w.fixture.draft, null);
  });
  await reload.w.openSetForm(setId);
  reload.input('#afLib', 'fixture-edited-library');
  reload.w.afMemoryClose(); await reload.w.openSetForm(setId);
  checked('editing a saved configuration resumes its unfinished edits with its original revision', () => { assert.equal(reload.w.document.querySelector('#afLib').value, 'fixture-edited-library'); assert.equal(reload.w.fixture.draft.revision, 'fixture-saved-v1'); });
  // Memory store against one shared origin, as used by two tabs.
  const store = reload.w.AccountDraftMemory.create(reload.w.localStorage, 'B');
  const a = store.write({ entry: { acc: 'B', id: 'bid-2', chain: 'std', libId: 'one' } }).record;
  const b = store.write({ ...a, entry: { ...a.entry, libId: 'two' } }).record;
  const fork = store.write({ ...a, entry: { ...a.entry, libId: 'three' } });
  checked('concurrent tab edits preserve both versions and stale deletion cannot remove newer content', () => {
    assert(fork.forked); assert.equal(store.read(a.id).entry.libId, 'two'); assert.equal(fork.record.entry.libId, 'three');
    assert.throws(() => store.remove(a.id, a.revision), /另一窗口/); assert.equal(store.read(a.id).revision, b.revision);
    assert(!reload.w.afMemoryRows().some(r => r.acc === 'B'));
  });
  // The real radio handler must save the outgoing chain before building the next one.
  await reload.w.openSetForm(null, 'std'); reload.input('#afLib', 'fixture-radio-std');
  const radio = reload.w.document.querySelector('input[name=afChain][value=nb]');
  radio.checked = true; radio.dispatchEvent(new reload.w.Event('input', { bubbles: true })); radio.dispatchEvent(new reload.w.Event('change', { bubbles: true }));
  await tick();
  checked('switching chains preserves the old chain and resumes the correct NB draft', () => {
    assert.equal(reload.w.fixture.draft.chain, 'nb');
    assert(reload.w.afMemoryRows().some(r => r.entry.chain === 'std' && r.entry.libId === 'fixture-radio-std'));
  });
  await reload.w.openSetForm(setId, null, true);
  const copiedId = reload.w.fixture.draft.id;
  reload.input('#afPool', 'fixture-copied-pool'); reload.w.afMemoryClose();
  const copied = reload.w.afMemoryRows().find(r => r.entry.id === copiedId);
  await reload.w.openSetForm(null, null, false, copied.id);
  checked('copied configuration has independent resumable values and a fresh advertiser pool', () => {
    assert.notEqual(copiedId, setId); assert.equal(reload.w.document.querySelector('#afPool').value, 'fixture-copied-pool');
    assert.equal(reload.w.fixture.draft.libId, 'fixture-library');
  });
  const beforeDrop = reload.w.afMemoryRows().length;
  reload.w.document.querySelector('[data-draft-drop="' + copied.id + '"]').click(); await tick();
  checked('discard removes only the selected draft and does not resurrect it on pagehide', () => {
    assert.equal(reload.w.afMemoryRows().length, beforeDrop - 1);
    reload.w.dispatchEvent(new reload.w.Event('pagehide'));
    assert(!reload.w.afMemoryRows().some(r => r.id === copied.id));
  });
  const handoff = await page([], true); await handoff.w.openSetForm(null);
  for (const platform of ['七猫', '掌阅', '知乎', '番茄', '边锋', '凤凰网', '宜阅']) {
    const enabled = handoff.w.document.querySelector(`[data-enable-platform="${platform}"]`);
    if (enabled && !enabled.checked) enabled.click();
    handoff.input('input[data-cred="' + platform + '"][data-k="account"]', 'fixture-' + platform);
    handoff.input('input[data-cred="' + platform + '"][data-k="password"]', ' fixture-"password" ');
    await handoff.w.afLoginTest(handoff.w.document.querySelector('[data-login-test="' + platform + '"]'));
    checked(platform + ' real UI login immediately hands the same credentials to candidate lookup', () => {
      assert(handoff.w.fixture.loginState[platform]);
      assert.match(handoff.w.document.querySelector('[data-mpprobemsg="' + platform + '"]').textContent, /✓/);
    });
  }
  handoff.expireSessions(); await handoff.w.afProbeMp('七猫');
  checked('missing backend session unlocks explicit retesting and preserves all entered values', () => {
    assert.equal(handoff.w.fixture.loginState['七猫'], undefined);
    assert.equal(handoff.w.document.querySelector('[data-login-test="七猫"]').disabled, false);
    assert.equal(handoff.w.document.querySelector('input[data-cred="七猫"][data-k="password"]').value, ' fixture-"password" ');
    assert(handoff.w.fixture.memory.entry.plats['七猫'].password);
  });
  const raw = 'invalid-json'; reload.w.localStorage.setItem('jz1-account-draft:v1:B:broken', raw);
  checked('corrupt stored records are reported and left untouched', () => { assert.throws(() => store.list()); assert.equal(reload.w.localStorage.getItem('jz1-account-draft:v1:B:broken'), raw); });
  const failing = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  checked('storage failure is surfaced instead of claiming the draft was saved', () => assert.throws(() => reload.w.AccountDraftMemory.create(failing, 'A').write({ entry: { acc: 'A', chain: 'std' } }), /quota/));
  console.log(`account-draft-memory: ${checks}/${checks} scenarios passed; real page/controller, synthetic HTTP only; zero business writes`);
} finally { windows.forEach(w => w.close()); }
