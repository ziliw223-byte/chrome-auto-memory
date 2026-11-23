import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const panel = readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const source = panel.slice(panel.indexOf('const l1PortQueues ='), panel.indexOf('async function runL1Once('));
const work = new AsyncLocalStorage();
const locks = new Set(['port:1001']);
const progress = new Map();
const started = [];
const finished = {};
const box = {
  L1_PLATS:{zh:{name:"知乎"},jz:{name:"九州"}}, ACCOUNT_WORK:work, runProgress:progress, randomUUID, AbortController, AbortSignal, setTimeout,
  acquireLease(key) {
    if (locks.has(key)) return null;
    locks.add(key);
    return key;
  },
  releaseLease:key=>locks.delete(key),
  withAccountWork(account,kind,action) {
    const scope = {account,kind,ports:new Map(),releases:[]};
    return work.run(scope,async()=>{
      try { return await action(); } finally { for (const release of scope.releases.reverse()) release(); }
    });
  },
  async runL1Once(platform,account,books,confirm,chain,port) {
    await work.getStore().waitForRunPort(port);
    started.push(books[0].name);
    await new Promise(resolve=>{finished[books[0].name]=resolve;});
    return {ok:true};
  },
};
vm.runInNewContext(source,box);
const submit=(name,port,signal)=>box.runL1('zh','A',[{name}],true,'std',port,signal);
const aborted=new AbortController();
const first=submit('甲',1001), cancelled=submit('撤销',1001,aborted.signal), second=submit('乙',1001);
const independent=submit('丙',1002);
await new Promise(setImmediate);
assert.deepEqual(started,['丙']);
assert.deepEqual([...progress.values()].map(x=>x.book),['甲','撤销','乙']);
finished['丙']();
await independent;
aborted.abort();
assert.equal((await cancelled).error,'request-cancelled');
locks.delete('port:1001');
async function waitForBook(book) {
  const deadline=Date.now()+3000;
  while (!finished[book] && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
  assert(finished[book]);
}
await waitForBook('甲');
assert.deepEqual(started,['丙','甲']);
finished['甲']();
await first;
await waitForBook('乙');
finished['乙']();
await second;
assert.deepEqual(started,['丙','甲','乙']);
assert.equal(progress.size,0);
assert.equal(locks.size,0);
console.log('知乎同口排队、异口并行、外部占锁等待、取消及释放通过');

// Drive the actual L1 dispatcher, ticket selectors and per-book response through a simulated runner.
const between = (start, end) => {
  const a = panel.indexOf(start), b = panel.indexOf(end, a + start.length);
  assert(a >= 0 && b > a);
  return panel.slice(a,b);
};
const entries = new Map();
const sessions = new Map();
for (const [index, port] of [[1,1001],[2,1002]]) {
  const id = 'bid-' + index, key = 'fixture-' + id;
  entries.set(id, {builtin:false, plats:{九州:{sessionKey:key,idAnchor:'fixture-app'}}});
  sessions.set(key, {servedAccount:'A',plat:'九州',port});
}
const jzStarted = [];
const gates = new Map();
let ticketReady = true;
Object.assign(box, {
  CUSTOMER_PANEL:false, PROJECT_ROOT:'/fixture', L1C:{plats:new Set()}, process:{env:{L1_PROBE_ALLOW:'1'}},
  L1_PLATS:{jz:{name:'九州',runner:'fixture.mjs',pkey:null,env:()=>({})}},
  accSetsSupported:()=>true, bSetOf:id=>entries.get(id), accSetConfiguredPlatforms:()=>['九州'],
  platformLoginConfigured:()=>true, makeRunContext:entry=>({entry,public:{},encoded:'fixture'}),
  path:{join:(...parts)=>parts.join('/')}, fs:{existsSync:()=>true}, chromeCtl:{},
  LOGIN_TEST_SESSIONS:sessions, jzSessionKey:(_acc,id)=>'fixture-'+id,
  sharedJzSession:()=>({port:1001,file:'shared.fixture'}), verifySharedJz:async()=>({identity:'fixture-app'}),
  jzSessionReady:async()=>ticketReady,jzSessionFile:(_root,key)=>key,
  l1Miniapp:()=> 'fixture', l1Ports:async p=>{assert.equal(p,null);return null;},
  pickContract:stdout=>stdout ? {bookName:stdout} : null, injectSplit:x=>x,
  async l1Spawn(_script,[book],env) {
    jzStarted.push(book);
    assert(locks.has('port:'+(env.JZ_SESSION_FILE==='fixture-bid-2' ? 1002 : 1001)));
    await new Promise(resolve=>gates.set(book,resolve));
    return {exitCode:book==='模拟失败'?1:0,stdout:book==='模拟失败'?'':book,stderr:''};
  },
});
vm.runInNewContext(between('async function runL1Once(', '// 2026-11-09 C·NB 入库段')
  + between('async function sharedJzTicket(', '// Cache status is derived'), box);
const jz = (name,id='bid-1',signal,confirm=true)=>box.runL1('jz','A',[{name}],confirm,'std',id,signal);
const ready = async book=>{
  const deadline=Date.now()+3000;
  while (!gates.has(book) && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
  assert(gates.has(book),book);
};
const books=['模拟一','模拟失败','模拟三','模拟四','模拟五'];
const requests=books.map((name,i)=>jz(name,i===2?'':'bid-1'));
await ready(books[0]);
assert.deepEqual(jzStarted,[books[0]]);
assert.equal([...progress.values()].filter(p=>p.platform==='jz' && p.lastLog==='等待九州端口').length,4);
for (const [i,book] of books.entries()) {
  await ready(book);
  gates.get(book)();
  assert.equal((await requests[i]).results[0].ok,book!=='模拟失败');
}
assert.deepEqual(jzStarted,books);
box.CUSTOMER_PANEL=true;
locks.add('port:1001');
const cancelJz=new AbortController();
const waiting=jz('已断连','bid-1',cancelJz.signal);
const other=jz('独立会话','bid-2');
await ready('独立会话');
cancelJz.abort();
assert.equal((await waiting).error,'request-cancelled');
gates.get('独立会话')();
assert((await other).results[0].ok);
const stopped=jz('急停取消');
await new Promise(setImmediate);
vm.runInNewContext('for (const request of queuedPortRequests) request.abort()',box);
assert.equal((await stopped).error,'request-cancelled');
locks.delete('port:1001');
ticketReady=false;
assert.equal((await jz('无效会话')).error,'jz-ticket-invalid');
assert.equal((await jz('缺少确认','bid-1',undefined,false)).error,'confirm-required');
assert.deepEqual(jzStarted,[...books,'独立会话']);
assert.equal(progress.size,0);
assert.equal(locks.size,0);
assert.equal(vm.runInNewContext('l1PortQueues.size + queuedPortRequests.size',box),0);
console.log('九州实装调度模拟通过：同口五本各执行一次、默认档与所选档共口、失败释放、客户异口并发、断连和急停取消、身份与确认闸');
