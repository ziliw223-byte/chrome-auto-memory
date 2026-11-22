import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const panel = readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const source = panel.slice(panel.indexOf('const zhPortQueues ='), panel.indexOf('async function runL1Once('));
const work = new AsyncLocalStorage();
const locks = new Set(['port:1001']);
const progress = new Map();
const started = [];
const finished = {};
const box = {
  ACCOUNT_WORK:work, runProgress:progress, randomUUID, AbortController, AbortSignal, setTimeout,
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
    await work.getStore().zhPort(port);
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
