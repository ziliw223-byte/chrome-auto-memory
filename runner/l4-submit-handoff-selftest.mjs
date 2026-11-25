// Actual queue, wrapper and inline UI under isolated IndexedDB/DOM and inert network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildSubmitBody } from './cl-submit-api.mjs';
import { scheduleError, submitState, submitFailure, parseSubmitState } from './l4-submit-state.mjs';
const require = createRequire(path.join(process.env.L4_TEST_DEPS || '/tmp/l4-cleanup-test', 'package.json'));
const { JSDOM } = require('jsdom'), { IDBFactory } = require('fake-indexeddb');
const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const between = (s,a,b) => { const i=s.indexOf(a),j=s.indexOf(b,i+a.length); assert(i>=0&&j>i); return s.slice(i,j); };
let checks=0;
const check=(label,fn)=>{fn();checks++;};
const db=new IDBFactory(), row={deliveryId:'fixture-delivery',acc:'A',book:'fixture-book',plat:'yy',chain:'std',page:'pages/fixture',params:'fixture=1',nc:'fixture-nc'};
function queue(){const box=vm.createContext({indexedDB:db,crypto:{randomUUID:()=> 'fixture-run'},structuredClone});vm.runInContext(read('./panel/l4-queue.js'),box);return box.L4Queue;}
const q=queue();await q.enqueue([row]);const identity=q.keyOf(row);
await q.updateMaterials({...row,page:'evil-page',params:'evil'},[123],['fixture-material']);
let stored=(await queue().rows())[0];
check('material selection survives a new consumer and preserves immutable contract',()=>{assert.equal(stored.row.matIds[0],123);assert.equal(stored.row.matNames[0],'fixture-material');assert.equal(stored.row.page,row.page);assert.equal(stored.row.params,row.params);assert.equal(stored.key,identity);assert.equal(stored.state,'pending');});
await q.updateMaterials(row,[],[]);assert.equal((await queue().rows())[0].row.matIds.length,0);checks++;
await q.updateMaterials(row,[456],['fixture-material-two']);const id=await queue().claim(row);
check('claim sees persisted selection',()=>assert(id));assert.equal((await q.rows())[0].row.matIds[0],456);checks++;
await assert.rejects(q.updateMaterials(row,[789],['forbidden']));checks++;
await q.complete(row,id,{status:'ok'});await assert.rejects(q.updateMaterials(row,[],[]));checks++;
const blocked={...row,deliveryId:'fixture-blocked'};await q.enqueue([blocked]);const bid=await q.claim(blocked);await q.complete(blocked,bid,{status:'fail'});await assert.rejects(q.updateMaterials(blocked,[1],[]));checks++;
await assert.rejects(q.updateMaterials({...row,deliveryId:'absent'},[1],[]));checks++;
const runner=read('./cl-run4.mjs');
const wrapper=between(runner,'const runSubmitChain = async (','const stop =').replace("const { submitChainApi } = await import('./cl-submit-api.mjs');",'const submitChainApi = fixtureSubmit;');
async function runWrapper({requested=true,matIds='123',result,error}={}){
 const logs=[];let exitCode=0,calls=0;
 const box={submitState,submitFailure,B_SET:null,process:{env:{CL_SUBMIT:requested?'1':'0',CL_MAT_IDS:matIds},stdout:{write:(s,fn)=>fn()},exit:code=>{exitCode=code;}},console:{log:line=>logs.push(line),error(){}},PORT:1234,BOOK:'fixture-book',BOOK_FULL:'fixture-book',NAME_CODE:'fixture-nc',VARIANT:'常规',PLATFORM:'宜阅',acc:()=> 'A',ws:{close(){}},fixtureSubmit:async()=>{calls++;if(error)throw error;return result;}};
 vm.createContext(box);await vm.runInContext(wrapper+';runSubmitChain({strategyId:123});',box);
 return {fact:parseSubmitState({stdout:logs.join('\n'),exitCode},{requested}),logs,exitCode,calls};
}
for(const [label,args,expected] of [
 ['not requested',{requested:false},'not-requested'],['missing materials',{matIds:''},'failed'],['verified',{result:{ok:true,taskId:12345}},'verified'],['dry',{result:{ok:true,dry:true}},'dry'],
 ['preview rejection',{error:Object.assign(Error('preview rejected fixture-secret'),{exit:5})},'failed'],['unique rejection',{error:Object.assign(Error('项目名冲突 fixture-secret'),{exit:5})},'failed'],
 ['duplicate rejection',{error:Object.assign(Error('12h 内同书同链 fixture-secret'),{exit:5})},'failed'],['submit unknown',{error:Object.assign(Error('fixture-secret'),{exit:6,submitAttempted:true})},'unknown'],
 ['verification failed',{error:Object.assign(Error('fixture-secret'),{exit:7,taskId:12345,submitAttempted:true})},'unknown'],['post-submit connection error',{error:Object.assign(Error('fixture-secret'),{exit:3,taskId:12345,submitAttempted:true})},'unknown'],['invalid task ID',{result:{ok:true,taskId:'fixture-secret'}},'unknown']]){
 const r=await runWrapper(args);check(label,()=>{assert.equal(r.fact.status,expected);assert(!JSON.stringify(r.fact).includes('fixture-secret'));if(['failed','unknown'].includes(expected))assert.equal(r.exitCode,6);if(args.error?.taskId)assert.equal(r.fact.taskId,'12345');if(label==='missing materials')assert.equal(r.calls,0);});
}
check('missing state never verifies an automatic request',()=>assert.equal(parseSubmitState({exitCode:0},{requested:true}).status,'unknown'));
check('forged verified state with failing child remains unknown',()=>assert.equal(parseSubmitState({exitCode:6,stdout:'[submit-state] '+JSON.stringify({requested:true,status:'verified',taskId:123,reason:'verified'})},{requested:true}).status,'unknown'));
const html=read('./panel/l4.html'),main=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('async function boot()'));
async function ui({missing=false,scheduled=false}={}){
 const dom=new JSDOM(html,{url:'http://fixture.invalid/',runScripts:'outside-only'}),w=dom.window;w.indexedDB=new IDBFactory();w.confirm=()=>true;w.setInterval=()=>1;w.clearInterval=()=>{};
 w.fetch=async url=>({json:async()=>({ok:true,accs:['A'],combo:false,maxConc:1})});w.eval(read('./panel/l4-queue.js'));
 w.eval(main.replace(/\nboot\(\)\.then\(pollL4Progress\);\s*setInterval\(pollL4Progress, 2000\);\s*$/,'\nglobalThis.fixtureRun=expression=>eval(expression);'));
 w.fixtureRun("qrows="+JSON.stringify([{...row,matIds:missing?[]:[123]},{...row,deliveryId:'fixture-two',book:'fixture-two',matIds:[123]}])+";L4_ACCS=['A'];L4_CONC=1;");
 await w.L4Queue.enqueue(w.fixtureRun('qrows'));w.document.querySelector('#confirm').checked=true;w.document.querySelector('#autoSubmit').checked=true;
 const scheduledAt = new Date(Date.now()+32*3600000).toISOString().slice(0,16);
 if(scheduled){w.document.querySelector('#submitMode').value='scheduled';w.document.querySelector('#scheduleTime').value=scheduledAt;w.fixtureRun('refresh()');assert(w.document.querySelector('#go').textContent.includes('2 本'));}
 const requests=[];w.fetch=async(url,opt)=>{if(url==='/api/l4/pool')return {ok:true,json:async()=>({ok:true,size:1,capacity:1})};if(url===(scheduled?'/api/l4/schedule':'/api/l4')){const body=JSON.parse(opt.body);assert.equal(body.scheduledAt,scheduled?scheduledAt+':00':undefined);requests.push(body);w.document.querySelector('#autoSubmit').checked=false;return {status:200,json:async()=>({ok:true,strategyId:'123',saveState:'verified',submitState:{requested:true,status:'verified',taskId:'456',reason:'verified'},taskId:'456'})};}return {json:async()=>({ok:true,accs:['A'],combo:false,maxConc:1})};};
 w.document.querySelector('#go').disabled=false;
 w.document.querySelector('#go').click();for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,5));if(missing||w.fixtureRun('running')===false)break;}
 if(missing){check('UI refuses missing materials before claim',()=>{assert.equal(requests.length,0);assert(w.document.querySelector('#msg').textContent.includes('自动提交未开始'));});const rows=await w.L4Queue.rows();assert(rows.every(r=>r.state==='pending'));checks++;}
 else{check('batch fixes automatic intention across checkbox changes',()=>{assert.equal(requests.length,2);assert(requests.every(r=>r.autoSubmit===true));});const history=await w.L4Queue.history();check('verified submission survives history persistence',()=>{assert.equal(history.length,2);assert(history.every(r=>r.autoSubmit&&r.submitState.status==='verified'&&r.taskId==='456'));});}
 dom.window.close();
}
await ui({missing:true});await ui();await ui({scheduled:true});
{
 const dom=new JSDOM(html,{url:'http://fixture.invalid/',runScripts:'outside-only'});
 const w=dom.window;
 w.indexedDB=new IDBFactory();w.confirm=()=>true;w.setInterval=()=>1;w.clearInterval=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 const responses = (data) => ({ok:true,status:200,json:async()=>data});
 const posts=[];
 let release;
 w.fetch=async(url,opt)=>{
  if(url==='/api/l4/pool')return responses({ok:true,size:1,capacity:1});
  if(url==='/api/l4') {
   posts.push(JSON.parse(opt.body));
   return new Promise(resolve=>{release=()=>resolve(responses({ok:true,saveState:'verified',strategyId:'123'}));});
  }
  if(url==='/api/l4/mat-search')return responses({ok:true,candidates:[],groups:[]});
  return responses({ok:true,accs:['A'],combo:false,maxConc:1});
 };
 w.eval(read('./panel/l4-queue.js'));
 w.eval(main.slice(0,main.lastIndexOf('boot().then(pollL4Progress);'))+'\nglobalThis.fixtureRun=expression=>eval(expression);');
 if(w.document.readyState==='loading')await new Promise(resolve=>w.document.addEventListener('DOMContentLoaded',resolve,{once:true}));
 const multiple=['cid-1','cid-2','cid-1'].map((cid,i)=>({...row,deliveryId:'group-'+i,
  book:i===2?'other book':'same book', accSet:'bid-3', accSetContext:{instanceId:'bid-instance',cid}}));
 w.fixtureRun('qrows='+JSON.stringify(multiple)+";L4_ACCS=['A'];L4_CONC=1;renderQueue();");
 await w.L4Queue.enqueue(w.fixtureRun('qrows'));
 const until=async predicate=>{for(let i=0;i<100&&!predicate();i++)await new Promise(r=>setTimeout(r,5));assert(predicate());};
 w.fixtureRun("openMatDlg(0);MAT.sel.set(123,{name:'fixture material'});");
 w.document.querySelector('#matOkBtn').click();
 await until(()=>!w.document.querySelector('#matDlg').open);
 check('ordinary material save automatically updates sibling CIDs only',()=>{
  const rows=w.fixtureRun('qrows');
  assert.equal(rows[0].matIds[0],123);
  assert.equal(rows[1].matIds[0],123);
  assert(!rows[2].matIds?.length);
 });
 w.document.querySelector('#confirm').checked=true;
 w.document.querySelector('.q-dispatch').click();
 await until(()=>!!release);
 check('single dispatch sends only one CID and leaves other material buttons available',()=>{
  assert.equal(posts.length,1);assert.equal(posts[0].accSetContext.cid,'cid-1');
  assert(w.document.querySelector('.q-mat[data-i="1"]:not(:disabled)'));
 });
 release();
 await until(()=>!w.fixtureRun('running'));
 const capacityRows=multiple.map((r,i)=>({...r,book:'capacity '+i,deliveryId:'capacity-'+i,matIds:[123]}));
 await w.L4Queue.enqueue(capacityRows);
 w.fixtureRun('qrows.push(...'+JSON.stringify(capacityRows)+');renderQueue()');
 const activePosts=[], releases=[];
 const fallback=w.fetch;
 w.fetch=async(url,opt)=>{
  if(url==='/api/l4/pool')return responses({ok:true,size:2,capacity:2});
  if(!['/api/l4','/api/l4/schedule'].includes(url))return fallback(url,opt);
  activePosts.push({url,body:JSON.parse(opt.body)});
  return new Promise(resolve=>releases.push(()=>resolve(responses({ok:true,saveState:'verified',strategyId:'123'}))));
 };
 const dispatchBook=book=>w.fixtureRun(`dispatchRows(qrows.filter(row=>row.book===${JSON.stringify(book)}),{single:true})`);
 w.document.querySelector('#autoSubmit').checked=true;
 const firstDispatch=dispatchBook('capacity 0');
 await dispatchBook('capacity 1');
 await until(()=>activePosts.length===2);
 const time=new Date(Date.now()+32*3600000).toISOString().slice(0,16);
 w.document.querySelector('#submitMode').value='scheduled';
 w.document.querySelector('#scheduleTime').value=time;
 await dispatchBook('capacity 2');
 check('two active slots hold the third single dispatch in the queue',()=>{
  assert.equal(activePosts.length,2);
  assert(w.document.querySelector('#qrows').textContent.includes('排队中'));
 });
 w.document.querySelector('#submitMode').value='now';
 w.document.querySelector('#autoSubmit').checked=false;
 releases[0]();
 await until(()=>activePosts.length===3);
 check('the next free slot dispatches the queued row with its original appointment',()=>{
  assert.equal(activePosts[2].url,'/api/l4/schedule');
  assert.equal(activePosts[2].body.scheduledAt,time+':00');
  assert.equal(activePosts[2].body.autoSubmit,true);
 });
 releases[1]();releases[2]();
 await firstDispatch;
 // Exercise the live dispatch loop with interleaved books, a late single CID and out-of-order receipts.
 const wechat=(book,cid,scope=book)=>({...row,deliveryId:scope+'-'+cid,book,accSet:'bid-3',matIds:[123],
   promoteLink:'pages/read?book='+scope,accSetContext:{instanceId:'bid-instance',cid,route:'wechat'}});
 const books=[wechat('A','cid-1'),wechat('B','cid-1'),wechat('A','cid-2'),wechat('A','cid-3'),wechat('B','cid-2')];
 const late=wechat('A','cid-4'), differentLink=wechat('A','cid-5','new-link');
 const all=[...books,late,differentLink];
 await w.L4Queue.enqueue(all);
 w.fixtureRun('qrows.push(...'+JSON.stringify(all)+');renderQueue()');
 const events=[],pending=new Map();
 let firstRunId, firstState='orange-page';
 w.fetch=async(url,opt)=>{
  if(String(url).startsWith('/api/l4/progress?'))return responses({ok:true,rows:[],requests:[{clientRunId:firstRunId,state:firstState}]});
  if(url!=='/api/l4')return fallback(url,opt);
  const data=JSON.parse(opt.body), key=data.row.book+' '+data.accSetContext.cid;
  if (!events.length) firstRunId=data.clientRunId;
  events.push(key);
  return new Promise(resolve=>pending.set(key,(result={ok:true,taskId:'123',submitState:{status:'accepted',taskId:'123'}})=>resolve(responses(result))));
 };
 const fetchPool=w.fetch;
 w.fetch=(url,opt)=>url==='/api/l4/pool'?Promise.resolve(responses({ok:true,size:3,capacity:3})):fetchPool(url,opt);
 w.document.querySelector('#autoSubmit').checked=true;
 const sendIds=(records,single=false)=>w.fixtureRun('dispatchRows(qrows.filter(r=>'+JSON.stringify(records.map(r=>r.deliveryId))+'.includes(r.deliveryId)),{single:'+single+'})');
 const batch=sendIds([...books,differentLink]);
 await until(()=>pending.has('A cid-1'));
 await sendIds([late],true);
 await w.fixtureRun('pollL4Progress()');
 assert.deepEqual(events,['A cid-1']);
 firstState='orange-target-ready';
 await w.fixtureRun('pollL4Progress()');
 await until(()=>events.length===3);
 assert.deepEqual(events.slice(1).sort(),['A cid-2','A cid-3']);
 pending.get('A cid-2')();
 await until(()=>pending.has('A cid-4'));
 pending.get('A cid-4')();pending.get('A cid-1')();
 await until(()=>!w.fixtureRun("qrows.some(r=>r.book==='A' && r.accSetContext.cid==='cid-2')"));
 assert(!pending.has('B cid-1'));
 pending.get('A cid-3')();
 await until(()=>pending.has('B cid-1'));
 assert(!pending.has('A cid-5'));
 pending.get('B cid-1')({ok:false,error:'orange-page-pending',seedTaskId:'124',saveState:'not-sent'});
 await until(()=>pending.has('A cid-5'));
 pending.get('A cid-5')();
 await batch;
 check('all same-link CIDs settle before next book, pending page defers siblings and same title with another link is independent',()=>{
  assert.deepEqual(events.slice(4),['B cid-1','A cid-5']);
  assert(w.document.querySelector('#msg').textContent.includes('1 个目标 CID'));
 });
 const queuedBooks=await w.L4Queue.rows();
 assert.equal(queuedBooks.find(r=>r.row.deliveryId==='B-cid-2').state,'pending');
 assert.equal(queuedBooks.find(r=>r.row.deliveryId==='B-cid-1').receipt.seedTaskId,'124');
 const blank=[...multiple.slice(0,2)].map((r,i)=>({...r,book:'no assets',deliveryId:'empty-'+i}));
 await w.L4Queue.enqueue(blank);
 w.fixtureRun('qrows.push(...'+JSON.stringify(blank)+');renderQueue()');
 w.fixtureRun('openMatDlg(qrows.length-1)');
 w.document.querySelector('#matSearchBtn').click();
 await until(()=>!w.document.querySelector('#matDiscardBook').hidden);
 w.document.querySelector('#matDiscardBook').click();
 await until(()=>!w.document.querySelector('#matDlg').open);
 check('confirmed empty search removes every sibling CID and preserves other books',()=>{
  assert(!w.fixtureRun('qrows').some(r=>r.book==='no assets'));
  assert(w.fixtureRun('qrows').some(r=>r.book==='other book'));
 });
 dom.window.close();
}
const clock=Date.parse('2026-11-23T01:00:00+08:00');
assert.equal(scheduleError('2026-11-23T01:15:00',clock),'');
assert(scheduleError('2026-11-23T01:15:00',clock+1));
for(const invalid of ['2026-11-23T01:14:59','2026-11-31T09:30:00','2026-12-07T00:00:00','',null])assert(scheduleError(invalid,clock));
assert.equal(scheduleError('2026-12-06T23:59:59',clock),'');
const immediate=buildSubmitBody({}, {}, {direct:true}).commit_rule;
assert.deepEqual(immediate,{rule_type:1,from_create_type:'MANUAL',from_create_id:0});
const scheduledRule=buildSubmitBody({}, {}, {direct:true,scheduledAt:'2026-11-23T09:30:00'}).commit_rule;
assert.deepEqual(scheduledRule,{...immediate,rule_type:2,start_commit_ad_time:{start_date:'2026-11-23',start_time:'09:30:00'}});
assert.equal(submitFailure({code:'schedule-invalid'}).reason,'schedule-invalid');
console.log('l4-submit-handoff: '+checks+'/'+checks+' passed; inert queue/wrapper/UI, no real platform writes');
