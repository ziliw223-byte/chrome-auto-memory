// Real queue/page, isolated IndexedDB and inert HTTP. Never calls a platform.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(path.join(process.env.L4_TEST_DEPS || '/tmp/l4-cleanup-test', 'package.json'));
const { JSDOM } = require('jsdom'), { IDBFactory } = require('fake-indexeddb');
const source = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const queueCode = source('./panel/l4-queue.js'), html = source('./panel/l4.html');
const main = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('async function boot()'));
let checks=0, sequence=0, now=Date.now();
const check=(ok,label)=>{assert(ok,label);checks++;};
const clock=class extends Date { static now(){return now;} };
const row=id=>({deliveryId:'fixture-'+id,acc:'A',book:id,plat:'yy',chain:'std',page:'pages/fixture',params:'fixture=1',nc:'fixture-'+id});
function queue(db){const box=vm.createContext({indexedDB:db,structuredClone,Date:clock,crypto:{randomUUID:()=>'fixture-'+ ++sequence}});vm.runInContext(queueCode,box);return box.L4Queue;}
const db=new IDBFactory(),q=queue(db),other=queue(db),failed=row('before-save');
await q.enqueue([failed]);const original=await q.claim(failed);
await q.complete(failed,original,{status:'fail',saveState:'not-sent',recovery:{id:'server-proof',action:'create-retry'}});
check(!(await q.claim(failed)),'ordinary create cannot consume failure');
await q.removeHistory([original]);check((await q.rows())[0].recovery.id==='server-proof','history cleanup keeps independent proof');
const claims=await Promise.all([q.claimRecovery(failed),other.claimRecovery(failed)]),winner=claims.find(Boolean);
check(claims.filter(Boolean).length===1,'two windows have one recovery winner');
check(winner.action==='create-retry'&&winner.clientRunId===original,'recovery preserves original run identity');
check((await q.discard(failed)).busy.length===1,'cleanup retains active recovery');
await q.completeRecovery(failed,winner.id,{status:'fail',saveState:'verified',recovery:{id:'server-proof',action:'submit-resume'}});
const resumed=await other.claimRecovery(failed);check(resumed.action==='submit-resume','saved failure resumes submission');
await other.completeRecovery(failed,resumed.id,{status:'ok',recovery:{id:'server-proof',action:'none'}});
check(!(await q.claimRecovery(failed))&&!(await q.claim(failed)),'done delivery cannot execute again');
const legacy=row('legacy');await q.enqueue([legacy]);const lid=await q.claim(legacy);await q.complete(legacy,lid,{status:'fail',exitCode:2});
const lc=await q.claimRecovery({...legacy,saveState:'not-sent',recovery:{action:'create-retry'}});
check(lc.action==='reconcile'&&!lc.recoveryId,'legacy and caller claims cannot authorize creation');
now+=12*60e3;const stale=await other.claimRecovery(legacy);check(stale.action==='reconcile','expired lease only reconciles');
await other.completeRecovery(legacy,stale.id,{status:'fail',recovery:{id:'legacy-proof',action:'reconcile'}});
const active=row('interrupted');await q.enqueue([active]);const aid=await q.claim(active),ar=await other.claimRecovery(active);
check(ar.action==='reconcile'&&ar.clientRunId===aid,'refresh of running task only reconciles');
await q.complete(active,aid,{status:'ok'});await other.completeRecovery(active,ar.id,{status:'fail',error:'recovery-running'});
check((await q.rows()).find(r=>r.key===q.keyOf(active)).state==='done','late reconciliation cannot downgrade success');
async function page({reply,networkFailure=false}={}){
 const dom=new JSDOM(html,{url:'http://fixture.invalid/',runScripts:'outside-only'}),w=dom.window;
 w.indexedDB=new IDBFactory();w.confirm=()=>true;w.setInterval=()=>1;w.clearInterval=()=>{};
 w.fetch=async()=>({json:async()=>({ok:true,accs:['A'],combo:false,maxConc:1})});
 w.eval(queueCode);w.eval(main.replace(/\nboot\(\)\.then\(pollL4Progress\);\s*setInterval\(pollL4Progress, 2000\);\s*$/,'\nglobalThis.fixtureRead=expression=>eval(expression);'));
 const r=row('ui-failed');await w.L4Queue.enqueue([r]);const id=await w.L4Queue.claim(r);
 const receipt={acc:'A',book:r.book,platform:r.plat,chain:r.chain,status:'fail',saveState:'not-sent',recovery:{id:'server-ui',action:'create-retry'}};
 await w.L4Queue.complete(r,id,receipt);
 w.fixtureRead('qrows='+JSON.stringify([{...r,_queueState:'blocked',_receipt:receipt,_recovery:receipt.recovery}])+";L4_ACCS=['A'];renderQueue();refresh();");
 const requests=[];w.fetch=async(url,opt)=>{if(url==='/api/l4/recover'){requests.push(JSON.parse(opt.body));if(networkFailure)throw Error('fixture-network');return {json:async()=>reply};}if(url==='/api/l4')throw Error('recovery must not call create endpoint');return {json:async()=>({ok:true,accs:['A'],combo:false,maxConc:1})};};
 return {dom,w,requests,$:s=>w.document.querySelector(s)};
}
const wait=async fn=>{for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,5));}throw Error('UI fixture timeout');};
async function orangeSeedControls() {
 const {window:w}=new JSDOM(html,{url:'http://fixture.invalid',runScripts:'outside-only'});
 const d=w.document, $=s=>d.querySelector(s);
 d.documentElement.setAttribute('data-l4-aweme-choice','');
 w.indexedDB=new IDBFactory();w.setInterval=()=>1;
 let response={sets:[]};
 w.fetch=async url=>url==='/api/l4/orange-seeds'
   ? {ok:!response.note,json:async()=>response} : {ok:true,json:async()=>({ok:true,accs:['A']})};
 w.eval(queueCode);w.eval(main.replace(/\nboot\(\)\.then\(pollL4Progress\);\s*setInterval\(pollL4Progress, 2000\);\s*$/,''));
 const button=$('#refreshOrangeSeeds'),status=$('#orangeSeedStatus'),group=button.closest('[role="group"]');
 const refresh=async()=>{button.click();await wait(()=>!button.disabled)};
 await wait(()=>!button.disabled);
 check(group.getAttribute('aria-label')==='微链路首投 CID' && w.getComputedStyle(group).display!=='none' && status.textContent.includes('暂无微链路投放账户'),'empty list keeps visible control');
 const set={acc:'A',id:'bid-1',instance:'fixture',seed:null};
 response={sets:[set]};await refresh();
 check(!$('#orangeSeeds select') && status.textContent.includes('L1'),'unset preference directs user to L1');
 set.seed={cid:'cid-2',advertiser:'123'};await refresh();
 check(!$('#orangeSeeds select') && $('#orangeSeeds').textContent.includes('cid-2 · 123') && !status.textContent,'L4 displays the L1 setting read-only');
 set.seed={cid:'cid-3',advertiser:'456'};await refresh();
 check($('#orangeSeeds').textContent.includes('cid-3 · 456'),'updated L1 choice appears on refresh');
 response={note:'工作台授权待验证'};await refresh();
 check(status.textContent===response.note && !$('#orangeSeeds select') && !button.disabled,'failure shows reason and allows refresh');
 w.close();
}
await orangeSeedControls();
{
 const html=source('./panel/jz1.html'), {window:w}=new JSDOM(html,{url:'http://fixture.invalid',runScripts:'outside-only'});
 const main=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('function renderOrangeSeedSetting('));
 const $=s=>w.document.querySelector(s), tier={acc:'A',id:'bid-1',instanceId:'test',revision:'1',route:'wechat',cids:[]};
 let request;
 Object.assign(w,{$,CUSTOMER_PANEL:true,currentDeliveryTier:()=>tier,availableCids:t=>t.cids,renderAccSetList(){},applyTierGate(){},
   afFetch:async(url,{body})=>{request=JSON.parse(body);Object.assign(tier,{orangeSeedCid:'cid-3',revision:'2',cids:[{id:'cid-3',pool:[{id:request.value}]}]});
     return {json:async()=>({ok:true,sets:[tier],nbSets:[]})};}});
 w.eval(main.slice(main.indexOf('function renderOrangeSeedSetting('),main.indexOf('function renderCidControls(')));
 w.renderOrangeSeedSetting(tier);check(!$('#orangeSeedSettings').hidden,'L1 shows orange field for WeChat');
 $('#orangeSeedInput').value='123456789';$('#saveOrangeSeed').click();await wait(()=>!$('#saveOrangeSeed').disabled);
 check(request.op==='save-orange-seed' && request.entry.revision==='1' && request.value==='123456789','L1 saves the entered advertiser in the current BID');
 check($('#orangeSeedInput').value==='cid-3' && $('#orangeSeedMessage').textContent.includes('123456789'),'L1 displays assigned single-account CID after save');
 w.renderOrangeSeedSetting({...tier,route:'douyin'});check($('#orangeSeedSettings').hidden,'Douyin field stays hidden');
 tier.cids.push({id:'cid-4',pool:[{id:'2'}]}, {id:'cid-5',pool:[{id:'3'}],selectedAwemeIds:['1','2','3','4','5','6']});
 Object.assign(w,{esc:String,clearCidAwemes(){},updateCidEditorButtons(){},cidAwemeMinimum:6});
 $('#cidDialog').showModal=()=>{};
 const start = main.indexOf("$('#btnCidSettings').addEventListener(");
 w.eval(main.slice(start,main.indexOf("$('#cidDeleteChoices').addEventListener(",start)));
 $('#btnCidSettings').click();
 const cidRows = [...$('#cidDeleteChoices').children].map(row=>row.textContent);
 check(!cidRows[0].includes('个抖音号') && cidRows[1].includes('已保存 0 个抖音号（至少需要 6 个）') &&
   cidRows[2].includes('已保存 6 个抖音号'),'CID settings display saved counts for targets only');
 w.close();
}
{
 const {w,dom}=await page({});
 const records=[
  {...row('z-first'),book:'甲书',plat:'yy',ingest:{productId:'11'},accSetContext:{cid:'cid-1'}},
  {...row('m-other'),book:'乙书'},
  {...row('a-second'),book:'甲书',plat:'fh',accSetContext:{cid:'cid-2'}},
 ];
 await w.L4Queue.enqueue(records);
 const late={...row('x-late'),book:'甲书',chain:'nb',accSetContext:{cid:'cid-3'}};
 await w.L4Queue.enqueue([late]);
 for(let i=0;i<2;i++) {
  await w.fixtureRead('boot()');
  const visible=Array.from(w.fixtureRead('qrows'),r=>r.deliveryId).filter(id=>id!=='fixture-ui-failed');
  assert.deepEqual(visible,[records[0].deliveryId,records[2].deliveryId,late.deliveryId,records[1].deliveryId]);
  const names=Array.from(w.document.querySelectorAll('#qrows .q-book-name'),cell=>cell.firstChild.textContent.trim());
  assert.deepEqual(names.filter(name=>name!=='ui-failed'),['甲书','甲书','甲书','乙书']);checks++;
 }
 w.fixtureRead("cidNamesByAccount.set('A',{fixture:{'cid-1':'微大投放组'}});qrows.find(r=>r.deliveryId==='fixture-z-first').accSetContext.instanceId='fixture';renderQueue()");
 check(w.document.querySelector('#qrows').textContent.includes('微大投放组（cid-1）'),'existing queued CID resolves the latest name for its BID instance');
 const legacy=records.map(r=>({row:r,state:'pending',at:1}));
 const grouped=w.fixtureRead('waitingRowsByBook')(legacy,['A']);
 assert.deepEqual(Array.from(grouped,r=>r.row.deliveryId),[records[0].deliveryId,records[2].deliveryId,records[1].deliveryId]);
 await new Promise(setImmediate); // boot also refreshes status in the background.
 dom.window.close();
}
let p=await page({reply:{ok:false,saveState:'verified',strategyId:'123',recovery:{id:'server-ui',action:'submit-resume'},note:'submit pending'}});
check(p.$('.q-recover').textContent==='重试保存','UI exposes server action');p.$('.q-recover').click();await new Promise(setImmediate);
check(!p.requests.length&&p.$('#msg').textContent.includes('勾选'),'recovery requires confirmation');
p.$('#confirm').checked=true;p.$('.q-recover').click();await wait(()=>p.requests.length===1&&p.$('.q-recover')?.textContent==='继续提交');
check(p.requests[0].recoveryId==='server-ui'&&p.requests[0].action==='create-retry','UI sends recovery ID/action');
check(!('row'in p.requests[0])&&!('strategyId'in p.requests[0]),'UI cannot replace saved contract');
check(p.$('#strows').textContent.includes('策略已存 · 后续未完成'),'warehouse separates save and submit failure');
p.$('#go').disabled=false;p.$('#go').click();await new Promise(setImmediate);check(p.$('#msg').textContent.includes('没有待创建行'),'generate skips blocked rows');p.dom.window.close();
p=await page({networkFailure:true});p.$('#confirm').checked=true;p.$('.q-recover').click();await wait(()=>p.requests.length===1&&p.$('.q-recover')?.textContent==='核对结果');
check((await p.w.L4Queue.rows())[0].recovery.action==='reconcile','lost response changes recovery to reconciliation');p.dom.window.close();
p=await page({reply:{ok:true,saveState:'verified',strategyId:'123',submitState:{status:'verified',taskId:'456'},recovery:{id:'server-ui',action:'none'},note:'恢复完成'}});
p.$('#confirm').checked=true;p.$('.q-recover').click();await wait(()=>p.w.fixtureRead('qrows.length')===0);check((await p.w.L4Queue.rows())[0].state==='done','success settles persistent delivery');p.dom.window.close();
console.log('panel-l4-recovery: '+checks+'/'+checks+' passed; actual queue/page, inert HTTP and storage');
