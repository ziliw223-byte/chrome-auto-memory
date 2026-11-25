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
import { l4ContractFields } from './panel/l1-l4-contract.mjs';
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1].replace(/^import .*l1-l4-contract.*;$/m, '')).filter(s => s.trim());
scripts.forEach(source => new vm.Script(source));
const plats = ['点众', '七猫', '掌阅', '知乎', '番茄', '边锋', '九州', '凤凰网', '宜阅'];
const blank = () => ({ callback: { name: '', id: '' }, recharge: { name: '', id: '' } });
const platforms = Object.fromEntries(plats.map(p => [p, { A: p === '点众' ? { slots: { A: { std: blank() }, B: { std: blank() } } } : { std: blank(), nb: blank() } }]));
const baseSets = [{ id: 'bid-1', chain: 'std', acc: 'A', builtin: true, revision: 'fixture-original' }];
let checks = 0;
const checked = (label, action) => { action(); checks++; console.log('ok ' + label); };
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const windows = [];
async function page(saved = [], strictHandoff = false, bookView = false, initialSets = baseSets, customer = false, stalledRestore = '') {
  const errors = [], requests = [], consoleSink = new VirtualConsole();
  consoleSink.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(html, { url: 'http://fixture.invalid:19223/jz1.html' + (bookView ? '' : '?view=accounts'), runScripts: 'outside-only', virtualConsole: consoleSink });
  const w = dom.window; windows.push(w);
  if (customer) w.document.documentElement.setAttribute('data-customer-panel','');
  w.indexedDB = new IDBFactory(); w.CSS = { escape: value => value }; w.structuredClone = structuredClone;
  w.HTMLElement.prototype.scrollIntoView = () => {}; w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function(){ this.open = true; };
  w.HTMLDialogElement.prototype.close = function(){ this.open = false; this.dispatchEvent(new w.Event('close')); };
  w.setInterval = () => 0;
  if (stalledRestore) {
    const timeout = w.setTimeout.bind(w);
    w.setTimeout = (action, delay) => timeout(action, [6000,30000].includes(delay) ? 40 : delay);
  }
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  saved.forEach(([key, value]) => w.localStorage.setItem(key, value));
  let saveOK = false; const issued = new Map();
  w.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null; requests.push({ url, body });
    let value = { ok: false, error: 'fixture-unused-endpoint' };
    if (url === '/api/accsets' && !body) value = { ok: true, acc: 'A', plats, sets: initialSets, nbSets: [], credDraft: {} };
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
    if (body?.op === 'delete') value = { ok:true, sets:initialSets.filter(row => row.id !== body.id), nbSets:[] };
    if (body?.op === 'save-credentials') value = { ok: true, sets: [...baseSets, { ...body.entry, plats:{}, l1Only:true, revision:'fixture-credential-save' }], nbSets: [] };
    if (String(url).startsWith('/api/l1/auth/restore?')) {
      assert.equal(options.method,'POST');
      assert.equal(options.headers['X-Workbench-Session'],'check');
      if (new URL(url,'http://fixture.invalid').searchParams.get('platform') === stalledRestore) {
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('aborted')), {once:true}));
      }
      value = {auth_status:'VALID',can_run:true};
    }
    if (String(url).startsWith('/api/l1/auth/status')) value = { auth_status:'EXPIRED', can_run:false };
    if (body?.op === 'save-cid') {
      const prior = initialSets.find(set => set.id === body.entry.id);
      const cid = {id:'cid-1',name:body.entry.cidName,pool:body.entry.pool,clAccount:prior.loginSystems.cl.account,oceanAccount:prior.loginSystems.ocean.account};
      initialSets = initialSets.map(set => set === prior ? {...prior,cids:[cid],revision:'fixture-cid-save'} : set);
      value = {ok:true, sets:initialSets, nbSets:[]};
    }
    if (body?.op === 'rename-cid') {
      initialSets=initialSets.map(set=>set.id===body.id ? {...set,revision:'renamed',cids:set.cids.map(g=>g.id===body.cid?{...g,name:body.name}:g)} : set);
      value={ok:true,sets:initialSets,nbSets:[]};
    }
    if (body?.op === 'save-platform' && saveOK) {
      const prior = initialSets.find(set => set.id === body.entry.id);
      value = { ok:true, sets: [...baseSets, { ...prior, edan:body.entry.edan, plats:body.entry.plats, revision:'fixture-platform-saved' }], nbSets:[] };
    }
    if (body?.op === 'save') value = saveOK ? { ok: true, sets: [...baseSets, { ...body.entry, revision: 'fixture-saved-v1' }], nbSets: [], cleanup: { complete: true } } : { ok: false, error: 'fixture-save-rejected' };
    return { ok: true, status: 200, json: async () => structuredClone(value) };
  };
  w.l4ContractFields = l4ContractFields;
  w.eval(read('./panel/l4-queue.js')); w.eval(memory); w.eval(read('./panel/l1-auth-ui.js')); w.eval(scripts[0] + ';window.fixture = { get memory(){return AF_MEMORY}, get draft(){return AF_DRAFT}, get loginState(){return AF_LOGIN_STATE}, login(p){AF_LOGIN_STATE[p]=true;} };');
  await tick();
  assert.equal(errors.length, 0, errors.map(e => e.message).join('\n'));
  const input = (selector, value) => { const el = w.document.querySelector(selector); assert(el, selector); el.value = value; el.dispatchEvent(new w.Event('input', { bubbles: true })); return el; };
  const change = (selector, value) => { const el = w.document.querySelector(selector); assert(el, selector); el.value = value; el.dispatchEvent(new w.Event('change', { bubbles: true })); return el; };
  return { w, input, change, requests, approve: () => { saveOK = true; }, expireSessions: () => issued.clear(), snapshot: () => Array.from({ length: w.localStorage.length }, (_, i) => { const key = w.localStorage.key(i); return [key, w.localStorage.getItem(key)]; }) };
}
try {
  const accountPage = await page();
  await accountPage.w.openSetForm(null);
  checked('Douzhong credential labels preserve the historical slot mapping', () => {
    for (const [slot, label] of [['A', '中短'], ['B', '超短']]) {
      const row = accountPage.w.document.querySelector(`[data-saved-platform="点众"][data-slot="${slot}"]`);
      assert.equal(row.querySelector('.k').textContent, '点众 ' + label);
    }
  });
  assert(!accountPage.w.document.getElementById('afId').disabled);
  accountPage.change('#afRoute','douyin');
  accountPage.input('#afId', 'bid-25');
  accountPage.input('#afSfx', '-custom25');
  accountPage.input('#afLoginName', '七猫主账号');
  accountPage.input('#afOperator', '测试投手');
  assert.equal(accountPage.w.document.querySelector('#afFixedBid, #afDailyBudget'), null);
  accountPage.input('[data-saved-platform="七猫"] [data-field=account]', 'saved-qm');
  accountPage.input('[data-saved-platform="七猫"] [data-field=password]', 'saved-password');
  for (const [name,user] of [['巨量','saved-ocean'],['创量','saved-cl']]) {
    accountPage.input(`[data-saved-platform="${name}"] [data-field=account]`, user);
    accountPage.input(`[data-saved-platform="${name}"] [data-field=password]`, 'saved-system-password');
  }
  await accountPage.w.savePlatformCredentials();
  const saved = accountPage.requests.find(r => r.body?.op === 'save-credentials').body.entry;
  checked('saving a named tier sends credentials only', () => {
    assert.equal(saved.id, 'bid-25');
    assert.equal(saved.chanSfx, '-custom25');
    assert.equal(saved.loginName, '七猫主账号');
    assert.deepEqual(JSON.parse(JSON.stringify(saved.deliveryPreset)), { operatorName:'测试投手' });
    assert.equal(saved.plats, undefined);
    assert.equal(saved.loginSystems.ocean.account, 'saved-ocean');
    assert.equal(saved.loginSystems.cl.account, 'saved-cl');
    assert.deepEqual(accountPage.requests.filter(r => r.body).map(r => r.body.op), ['save-credentials']);
  });
  const tier = { ...saved, plats:{}, l1Only:true, revision:'fixture-credential-save' };
  const reopened = await page([],false,true,[...baseSets,tier],true);
  reopened.change('#chainSel','std:'+tier.id);
  await reopened.w.authRefreshAll();
  checked('customer session checks start with both systems and gate book platform login on CID',()=>{
    const d = reopened.w.document;
    for (const name of ['巨量','创量']) assert.equal(d.querySelector('#l1DeliverySystems [data-loginmsg="'+name+'"]').textContent,'已登录');
    assert.equal(d.getElementById('platBar').dataset.tierOn,'0');
    assert(d.getElementById('cidControls').compareDocumentPosition(d.getElementById('platBar')) & reopened.w.Node.DOCUMENT_POSITION_FOLLOWING);
    assert(!reopened.requests.some(r=>r.body?.op==='testlogin' || String(r.url).includes('platform=qm')));
  });
  reopened.w.document.getElementById('btnCidSettings').click();
  reopened.input('#cidAccounts','123456\n234567');
  reopened.input('#cidNewName','首投组');
  reopened.w.document.getElementById('cidSave').click();
  await tick();
  await reopened.w.authRefreshAll();
  checked('selecting the CID and polling still do not restore any book platform',()=>{
    const d = reopened.w.document;
    assert.equal(d.querySelector('.plat-cell[data-p=qm] .auth-lamp button').textContent,'登录');
    assert(!reopened.requests.some(r=>String(r.url).includes('platform=qm')));
  });
  reopened.w.document.querySelector('input[name=plat][value=qm]').click();
  await tick();
  checked('verified CID selected from subsequent delivery settings unlocks platform parameters',()=>{
    const d = reopened.w.document;
    const request = reopened.requests.find(r => r.body?.op === 'save-cid');
    assert.equal(request.body.entry.id,tier.id);
    assert.deepEqual(request.body.entry.pool,[{id:'123456'},{id:'234567'}]);
    assert.equal(d.querySelector('#cidChoices input:checked').value,'cid-1');
    assert.equal(d.getElementById('platBar').dataset.tierOn,'1');
    assert.equal(d.querySelector('.plat-cell[data-p=qm] .auth-lamp button').textContent,'平台参数');
  });
  reopened.w.document.getElementById('btnCidSettings').click();
  reopened.input('.cid-edit-name','微大一组');
  reopened.w.document.querySelector('[data-rename-cid]').click();
  await tick();
  checked('renaming the chosen CID preserves selection and shows its new name',()=>{
    assert.equal(reopened.requests.find(r=>r.body?.op==='save-cid').body.entry.cidName,'首投组');
    const choice=reopened.w.document.querySelector('#cidChoices input:checked');
    assert.equal(choice.value,'cid-1');assert.match(choice.parentElement.textContent,/微大一组/);
  });
  reopened.w.document.getElementById('cidDialog').close();
  reopened.w.showTierDialog('delivery','策略模板与商品库校验');
  checked('customer template dialog hides the legacy advertiser input and its help',()=>{
    const doc = reopened.w.document;
    for (const id of ['afPool','afPoolHelp','afNbModeBar']) {
      assert.equal(reopened.w.getComputedStyle(doc.getElementById(id)).display,'none');
    }
  });
  reopened.w.document.getElementById('l1PlatformSetup').close();
  const slowTier = {...tier,cids:[{id:'cid-1',pool:[{id:'123456'}],
    clAccount:tier.loginSystems.cl.account,oceanAccount:tier.loginSystems.ocean.account}]};
  const slow = await page([],false,true,[...baseSets,slowTier],true,'qm');
  slow.change('#chainSel','std:'+tier.id);
  const selection = slow.w.document.querySelector('#cidChoices input');
  selection.checked = true;
  selection.dispatchEvent(new slow.w.Event('change',{bubbles:true}));
  slow.w.document.querySelector('input[name=plat][value=qm]').click();
  checked('customer can click login even when a background session check is still pending',()=>{
    const button = slow.w.document.querySelector('.plat-cell[data-p=qm] .auth-lamp button');
    assert.equal(button.textContent,'登录');
    assert(!button.disabled);
  });
  await new Promise(resolve => setTimeout(resolve,80));
  checked('a stalled background check times out and keeps login available',()=>{
    const lamp = slow.w.document.querySelector('.plat-cell[data-p=qm] .auth-lamp');
    assert.match(lamp.textContent,/检查超时，可登录/);
    assert(!lamp.querySelector('button').disabled);
  });
  const book = await page([], true, true, [...baseSets,tier]);
  checked('delivery fields are visible before selection and hidden for the built-in tier', () => {
    assert(!book.w.document.getElementById('l1Delivery').hidden);
    assert(book.w.document.getElementById('l1LibIn').disabled);
    book.change('#chainSel', 'std:bid-1');
    assert(!book.w.document.getElementById('l1CopyBuiltin'));
    assert(book.w.document.getElementById('l1DeliveryInputs').hidden);
    assert(book.w.document.getElementById('btnDeliverySettings').hidden);
    assert.match(book.w.document.getElementById('l1DeliveryStatus').textContent,/沿用本机原配置/);
    assert(book.w.document.getElementById('l1LibId').disabled);
  });
  book.change('#chainSel', 'std:bid-25');
  checked('selected operator is shown and remembered for navigation', () => {
    assert.equal(book.w.sessionStorage.getItem('delivery.active-tier.v1'), 'std:bid-25');
    assert.match(book.w.document.querySelector('#state').textContent, /测试投手/);
  });
  const deletePage = await page([], false, false, [...baseSets,tier]);
  const deleteStatus = deletePage.w.document.getElementById('accSetStatus');
  assert(!deletePage.w.document.querySelector('[data-copy="bid-1"]'));
  deletePage.w.sessionStorage.setItem('l1.book-workspace.v1',JSON.stringify({rows:[{book:'fixture-book',accSet:tier.id}]}));
  await deletePage.w.delSet(tier.id);
  checked('tier deletion reports a queued L1 reference beside the table', () => {
    assert.match(deleteStatus.textContent,/仍被书单出参/);
    assert(!deletePage.requests.some(r => r.body?.op === 'delete'));
  });
  deletePage.w.sessionStorage.removeItem('l1.book-workspace.v1');
  const l4Row = {book:'fixture-book',acc:'A',accSet:tier.id,chain:'std',plat:'qm',nc:'fixture',page:'pages/fixture'};
  await deletePage.w.L4Queue.enqueue([l4Row]);
  await deletePage.w.delSet(tier.id);
  checked('tier deletion reports a queued L4 reference without deleting', () => {
    assert.match(deleteStatus.textContent,/仍被策略编排/);
    assert(!deletePage.requests.some(r => r.body?.op === 'delete'));
  });
  await deletePage.w.L4Queue.discard(l4Row);
  deletePage.w.confirm = () => false;
  await deletePage.w.delSet(tier.id);
  assert.match(deleteStatus.textContent,/取消/);
  deletePage.w.confirm = () => true;
  await deletePage.w.delSet(tier.id);
  checked('cancel preserves the tier and confirmed unreferenced deletion updates the table', () => {
    assert.equal(deletePage.requests.filter(r => r.body?.op === 'delete').length,1);
    assert.match(deleteStatus.textContent,/已删除/);
    assert(!deletePage.w.document.querySelector(`[data-del="${tier.id}"]`));
  });
  const option = book.change('#chainSel', 'std:' + tier.id).selectedOptions[0];
  checked('the existing tier dropdown shows the saved name', () => assert.match(option.textContent, /七猫主账号/));
  assert(book.w.document.getElementById('btnDeliverySettings').disabled);
  assert.match(book.w.document.getElementById('l1DeliveryStatus').textContent, /请先登录/);
  checked('legacy L1 flag leaves delivery systems and ingestion controls available', () => {
    assert(!book.w.document.getElementById('l1Delivery').hidden);
    assert.equal(book.w.document.querySelector('#l1Only, #afL1Only'),null);
    assert(!book.w.document.getElementById('l1LibId').disabled);
    book.change('#l1LibIn', '0');
    assert(!book.w.document.getElementById('l1DeliverySystems').hidden);
    assert(!book.w.document.querySelector('[data-systest=ocean]').hidden);
  });
  book.w.document.querySelector('[data-systest=ocean]').click();
  await tick();
  checked('standard tier without ingest can log in to Ocean with its saved credentials', () => {
    const login = book.requests.find(r => r.body?.op === 'testlogin' && r.body.plat === '巨量');
    assert.equal(login.body.account, 'saved-ocean');
    assert.equal(login.body.bid, tier.id);
    assert.match(book.w.document.querySelector('[data-loginmsg="巨量"]').textContent, /登录成功/);
  });
  book.w.document.querySelector('[data-systest=cl]').click();
  await tick();
  checked('delivery login consumes the selected tier credentials', () => {
    const login = book.requests.find(r => r.body?.op === 'testlogin' && r.body.plat === '创量');
    assert.equal(login.body.account, 'saved-cl');
    assert.equal(login.body.bid, tier.id);
  });
  await book.w.authRefreshAll();
  const authButton = book.w.document.querySelector('.plat-cell[data-p=qm] .auth-lamp button');
  assert(authButton);
  authButton.click();
  await tick();
  await tick();
  checked('Qimao logs in with the saved tier and loads candidates before opening parameters', () => {
    assert(book.w.document.getElementById('l1PlatformSetup').open);
    const login = book.requests.find(r => r.body?.op === 'testlogin' && r.body.plat === '七猫');
    const probe = book.requests.find(r => r.body?.op === 'probe');
    assert.equal(login.body.account, 'saved-qm');
    assert.equal(login.body.password, 'saved-password');
    assert.equal(probe.body.loginPassword, 'saved-password');
    assert.equal(book.w.document.querySelector('#l1PlatformSetupTitle').textContent, '七猫 · 平台参数');
  });
  {
    const fetch = book.w.fetch;
    let release, requests=0;
    book.w.fetch = async (url,options) => {
      if (JSON.parse(options?.body || '{}').kind !== 'miniapp') return fetch(url,options);
      requests++;
      await new Promise(resolve=>{release=resolve;});
      return fetch(url,options);
    };
    const refresh=()=>book.w.afProbeMp('七猫',book.w.document.querySelector('[data-mpprobe="七猫"]'));
    const first=refresh(), duplicate=refresh();
    book.input('input[data-fee="七猫"][data-k=price]', '0.75');
    release();
    await Promise.all([first,duplicate]);
    checked('Qimao coalesces refreshes and preserves unrelated edits during a request',()=>{
      assert.equal(requests,1);
      assert.match(book.w.document.querySelector('[data-mpprobemsg="七猫"]').textContent,/1 个候选/);
      assert.equal(book.w.document.querySelector('input[data-fee="七猫"]').value,'0.75');
    });
    let reject;
    book.w.fetch=()=>new Promise((_,fail)=>{reject=fail;});
    const stale=refresh();
    const nameInput=book.w.document.querySelector('input[data-cred="七猫"][data-k="account"]');
    nameInput.dispatchEvent(new book.w.Event('input',{bubbles:true}));
    book.w.fetch=fetch;
    await refresh();
    reject(Error('old response'));
    await stale;
    checked('obsolete Qimao failure cannot overwrite a newer candidate list',()=>{
      assert.match(book.w.document.querySelector('[data-mpprobemsg="七猫"]').textContent,/1 个候选/);
    });
  }
  book.input('input[data-fee="七猫"][data-k=price]', '0.5');
  book.change('select[data-mp="七猫"]', 'fixture-app');
  await book.w.afProbe('七猫');
  book.change('select[data-path="七猫.callback"]', 'fixture-cb');
  book.change('select[data-path="七猫.recharge"]', 'fixture-rc');
  book.approve();
  await book.w.saveSet();
  checked('platform parameters save on the original tier and close the dialog', () => {
    const result = book.requests.find(r => r.body?.op === 'save-platform').body.entry;
    assert.equal(result.id, tier.id);
    assert.equal(result.plats.七猫.price, '0.5');
    assert.equal(result.plats.七猫.callback.id, 'fixture-cb');
    assert.equal(result.plats.七猫.recharge.id, 'fixture-rc');
    assert(!book.w.document.getElementById('l1PlatformSetup').open);
  });
  const deliveryButton = book.w.document.getElementById('btnDeliverySettings');
  const deliveryDialog = book.w.document.getElementById('l1PlatformSetup');
  assert(!deliveryButton.disabled);
  assert(book.w.document.getElementById('platBar').compareDocumentPosition(deliveryButton)
    & book.w.Node.DOCUMENT_POSITION_FOLLOWING);
  book.input('#l1LibId', '123456789');
  book.w.document.getElementById('btnDeliverySettings').click();
  await tick();
  checked('advertiser IDs are entered and saved via subsequent delivery settings', () => {
    assert.equal(book.w.document.getElementById('l1PlatformSetupTitle').textContent, '后续投放设置');
    assert(book.w.document.getElementById('l1PlatformSetup').contains(book.w.document.getElementById('afPool')));
  });
  book.input('#afPool', 'fixture pool,1234567890');
  for (const dismiss of [
    () => book.w.document.getElementById('l1PlatformSetupClose').click(),
    () => deliveryDialog.dispatchEvent(new book.w.Event('cancel', { cancelable: true })),
    () => {
      for (const type of ['pointerdown', 'click']) {
        deliveryDialog.dispatchEvent(new book.w.MouseEvent(type, { clientX: -1, clientY: -1 }));
      }
    },
  ]) {
    dismiss();
    assert(!deliveryDialog.open);
    assert(!book.requests.some(r => r.body?.op === 'save'));
    deliveryButton.click();
    await tick();
    assert(deliveryDialog.open);
    assert.equal(book.w.document.getElementById('afPool').value, 'fixture pool,1234567890');
  }
  checked('delivery dialog closes via button, Escape or backdrop and keeps its draft', () => {
    assert(deliveryDialog.open);
  });
  await book.w.saveSet();
  const delivery = book.requests.find(r => r.body?.op === 'save').body.entry;
  assert.equal(delivery.libId, '123456789');
  assert.equal(delivery.pool[0].id, '1234567890');
  const followPage = await page([], false, true, [...baseSets, { ...tier, plats: { 七猫: { miniapp: 'fixture-app' } } }]);
  const follow = { book:'夹具书', platform:'qm', names:['夹具素材'] };
  const inbox = { account:'A', rows:[{ book:follow.book, plat:'qm', chain:'std', accSet:tier.id, l8Follow:follow }] };
  for (let round = 0; round < 2; round++) {
    followPage.w.sessionStorage.setItem('l1.l8-follow-inbox.v1', JSON.stringify(inbox));
    followPage.w.importL8FollowRows('A');
  }
  checked('L8 handoff selects the tier, deduplicates and retains material names without starting L1', () => {
    assert.equal(followPage.w.document.getElementById('chainSel').value, 'std:' + tier.id);
    const workspace = [...Array(followPage.w.sessionStorage.length).keys()]
      .map(index => JSON.parse(followPage.w.sessionStorage.getItem(followPage.w.sessionStorage.key(index))))
      .find(record => record.rows?.some(row => row.l8Follow));
    assert.equal(workspace.rows.length, 1);
    assert.deepEqual(workspace.rows[0].l8Follow, follow);
    assert(!followPage.requests.some(request => request.url === '/api/jz1'));
  });
  const first = await page(); const { w, input, change } = first;
  await w.openSetForm(null);
  for (const name of ['点众', '七猫']) w.document.querySelector(`[data-enable-platform="${name}"]`).click();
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
    handoff.w.document.querySelector(`[data-enable-platform="${platform}"]`).click();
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
