// Exercise the shipped L4 dialog with local IndexedDB and controlled responses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {createMaterialBatchSession, openProjectApi} from './l8-project-api.mjs';

const require = createRequire(path.join(process.env.L4_TEST_DEPS || '/tmp/l4-cleanup-test', 'package.json'));
const {JSDOM} = require('jsdom');
const {IDBFactory} = require('fake-indexeddb');
const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const html = read('./panel/l4.html');
const dom = new JSDOM(html, {url:'http://fixture.invalid', runScripts:'outside-only'});
const w = dom.window;
const el = id => w.document.getElementById(id);
const response = data => ({ok:true, json:async () => data});
const row = book => ({acc:'A', accSet:'bid-1', accSetContext:{instanceId:'fixture', cid:'cid-1'},
  deliveryId:book, book, plat:'yy', chain:'std', nc:'fixture', page:'page', params:'id=1'});
const rows = [row('first'), row('second'), {...row('first'), deliveryId:'same scope'},
  {...row('first'), deliveryId:'different bid', accSet:'bid-2'},
  {...row('carousel'), matKind:'carousel'}, {...row('blocked'), _queueState:'blocked'}];
const groups = [];
let hasMaterial = true;
w.fetch = async (url, options) => {
  if (url !== '/api/l4/mat-search') return response({ok:true, accs:['A']});
  if (JSON.parse(options.body).source === 'group') {
    return new Promise(resolve => groups.push(data => resolve(response(data))));
  }
  return response({ok:true, candidates:hasMaterial ? [{material_id:811, material_name:'video'}] : []});
};
w.indexedDB = new IDBFactory();
w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
w.eval(read('./panel/l4-queue.js'));
const script = [...w.document.scripts].find(s => s.textContent.includes('async function boot()')).textContent;
const boot = script.lastIndexOf('boot().then(pollL4Progress);');
assert(boot > 0);
w.eval(script.slice(0, boot) + '\nwindow.openBook=openMatDlg; window.replaceBooks=rows=>{qrows=rows;renderQueue()}; qrows=' + JSON.stringify(rows) + ';');
if (w.document.readyState === 'loading') await new Promise(resolve => w.addEventListener('DOMContentLoaded', resolve, {once:true}));
await w.L4Queue.enqueue(rows);
async function until(predicate) {
  for (let i = 0; i < 200 && !predicate(); i++) await delay(5);
  assert(predicate());
}

w.openBook(0);
el('matSearchBtn').click();
await until(() => groups.length === 1);
assert.match(el('matMsg').textContent, /正在检索图文组/);
el('matCands').querySelector('.mat-pick').click();
el('matOkBtn').click();
await until(() => !el('matDlg').open);
const saved = (await w.L4Queue.rows()).find(r => r.row.deliveryId === 'first');
assert.equal(saved.row.matIds[0], 811);

w.openBook(1);
el('matSearchBtn').click();
await until(() => groups.length === 2);
groups[0]({ok:true, groups:[{group_id:99, file_name:'other book'}]});
await delay(0);
assert(!el('matCands').querySelector('.mat-gpick'));
assert(el('matSearchBtn').disabled);
el('matCands').querySelector('.mat-pick').click();
groups[1]({ok:true, groups:[{group_id:22, file_name:'current book'}]});
await until(() => !el('matSearchBtn').disabled);
assert(el('matCands').querySelector('.mat-pick').checked);
assert.equal(el('matCands').querySelector('.mat-gpick').dataset.gid, '22');

el('matCands').querySelector('.mat-pick').click();
hasMaterial = false;
for (const [index, result] of [[2, {ok:false, note:'fixture error'}], [3, {ok:true, groups:[]}]]) {
  el('matSearchBtn').click();
  await until(() => groups.length === index + 1);
  assert(el('matDiscardBook').hidden);
  groups[index](result);
  await until(() => !el('matSearchBtn').disabled);
  assert.equal(el('matDiscardBook').hidden, !result.ok);
}
el('matDlg').close();
const requests = [];
const pendingGroups = [];
w.fetch = async (url, options) => {
  assert.equal(url, '/api/l4/mat-search');
  const req = JSON.parse(options.body);
  assert.equal(req.allPages,true);
  requests.push(req);
  if (req.source === 'group') return new Promise(resolve => pendingGroups.push(() =>
    resolve(response({ok:true,groups:[{group_id:22,file_name:req.keyword}]}))));
  if (req.keyword === 'second') return response({ok:false,note:'fixture session expired'});
  const candidates = Array.from({length:105}, (_,i) => ({material_id:811+i, material_name:req.accSet+' '+req.keyword+' '+i}));
  return response({ok:true, candidates, matKind:req.matKind});
};
el('batchMatSearch').click();
await until(() => pendingGroups.length === 3);
assert.equal(requests.filter(r => !r.source).length,3);
w.openBook(0);
assert.equal(el('matCands').querySelectorAll('.mat-pick').length,105);
assert(el('matCands').querySelector('[data-mid="811"]').checked);
el('matDlg').close();
for (const release of pendingGroups.reverse()) release();
await until(() => !el('batchMatSearch').disabled);
assert.match(el('batchMatStatus').textContent,/4\/4.*1 项检索异常/);
for (const [index, text] of [[2,'bid-1 first 104'],[3,'bid-2 first 104'],[4,'bid-1 carousel 104']]) {
  w.openBook(index);
  assert(el('matCands').textContent.includes(text));
  assert.equal(el('matCands').querySelectorAll('.mat-gpick').length,index===4 ? 0 : 1);
  el('matDlg').close();
}
w.openBook(1);
assert(el('matMsg').textContent.includes('fixture session expired'));
assert(el('matDiscardBook').hidden);
assert(!requests.some(r=>r.keyword==='blocked'));
assert(!(await w.L4Queue.rows()).find(r=>r.row.book==='second').row.matIds?.length);
el('matDlg').close();

// Match the customer's 13-row batch. Delay the transport and count real calls.
const login = 'fixture';
const snapshot = {origin:'https://cl.mobgi.com',servedAccount:'A',identity:login,sessionVersion:1,authFingerprint:'fixture',
  local:{login_user:JSON.stringify({user_id:'2',email:login})},cookies:[]};
async function runBatch(books, groupLookup) {
  const log = [], ids = new Set();
  let auth = 0, active = 0, peak = 0;
  w.replaceBooks(books.map(row));
  const session = createMaterialBatchSession((snapshot,login)=>openProjectApi(snapshot,login,async (endpoint,options)=>{
    active++;
    peak = Math.max(peak,active);
    try {
      await delay(100);
      const route = new URL(endpoint).pathname, body = JSON.parse(options.body);
      let list = [];
      if (route === '/Toutiao/Carousel/list') {
        log.push(body.search_keyword);
        list = groupLookup(body);
      } else if (route === '/Material/Manage/lists') {
        list = [{material_id:811,material_name:body.search_keyword,material_type:'video'}];
      } else { assert.equal(route,'/User/AdminUser/getMainUserInfo'); auth++; }
      return new Response(JSON.stringify({code:0,data:{list,page_info:{total_count:list.length}}}));
    } finally { active--; }
  }));
  w.fetch = async (url,options) => {
    assert.equal(url,'/api/l4/mat-search');
    const req = JSON.parse(options.body);
    assert.match(req.materialBatchId,/^[a-f0-9-]{36}$/i);
    ids.add(req.materialBatchId);
    const api = await session(req.accSet,req.materialBatchId,{key:'fixture',snapshot,login});
    return response(await api.material(req.keyword,req.matKind,req.source || 'search',req.book,true));
  };
  el('batchMatSearch').click();
  for(let i=0;i<200 && el('batchMatSearch').disabled;i++) await delay(25);
  assert(!el('batchMatSearch').disabled);
  assert.match(el('batchMatStatus').textContent,new RegExp(books.length+'/'+books.length+' 项 · 用时'));
  assert.equal(ids.size,1);
  assert.equal(auth,1);
  assert.equal(peak,Math.min(3,books.length));
  console.log(el('batchMatStatus').textContent, 'auth',auth,'group queries',log.length,'peak',peak);
  return log;
}
const books = Array.from({length:13},(_,i)=>'Book '+i);
const empty = await runBatch(books,()=>[]);
assert.deepEqual(empty.sort(),[...books].sort());
const wrapped = '《Index》';
const early = await runBatch([wrapped],body=>body.search_keyword==='Index' ? [{id:23,file_name:wrapped}] : []);
assert.deepEqual(early,[wrapped,'Index']);
w.openBook(0);
assert.equal(el('matCands').querySelector('.mat-gpick').dataset.gid,'23');
el('matDlg').close();
dom.window.close();
console.log('L4 material search passed: early save, scoped batch lists, 105 candidates, carousel, late results and isolated errors');
