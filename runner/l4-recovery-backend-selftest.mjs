// Isolated persistence/controller/runner tests. Never calls a platform or a real ledger.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {projectNamingRules} from './cl-runtime-fixture.mjs';
import {openRecoveryStore,recoveryAction,strategyFingerprint} from './l4-recovery-store.mjs';
import {submitJournal} from './l4-submit-journal.mjs';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'l4-recovery-test-'));
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
let checks=0;const check=(name,fn)=>{fn();checks++;};
try{
 for(const [fact,action] of [[{},'reconcile'],[{saveState:'not-sent'},'create-retry'],[{saveState:'unknown'},'reconcile'],[{saveState:'verified',strategyId:'123',autoSubmit:true,submitState:{status:'failed'}},'submit-resume'],[{saveState:'verified',strategyId:'123',autoSubmit:true,submitState:{status:'unknown'}},'reconcile'],[{ok:true},'none']])check(action,()=>assert.equal(recoveryAction(fact),action));
 const store=openRecoveryStore(path.join(tmp,'recovery'));
 let row=store.create({row:{book:'fixture',page:'pages/fixture',params:'x=1'},opt:{acc:'A'},clientRunId:'client-fixture'});
 if(process.platform!=='win32') check('POSIX file permissions',()=>assert.equal(fs.statSync(path.join(tmp,'recovery',row.id+'.json')).mode&0o777,0o600));
 check('client recovery',()=>assert.equal(store.findClient('client-fixture').id,row.id));
 const release=store.claim(row.id);check('single claimant',()=>assert.throws(()=>store.claim(row.id),/busy/));release();
 store.start(row);let concurrent=store.read(row.id);concurrent.prepared={fingerprint:'fixture'};store.write(concurrent);store.settle(row,{saveState:'not-sent',ok:false});check('settle preserves newer prepared proof',()=>assert.equal(store.read(row.id).prepared.fingerprint,'fixture'));
 fs.writeFileSync(path.join(tmp,'recovery',row.id+'.json.lock'),'999999999');const releaseOrphan=store.claim(row.id);check('dead lock recovers without rewriting result',()=>assert.equal(store.read(row.id).result.saveState,'not-sent'));releaseOrphan();
 const cfg={selectAccountList:[{advertiser_id:'123'}],selectedProducts:[{product_id:'222'}],selectedAwemes:[{aweme_id:'333'}],namingRule:{projectName:'fixture'},microLink:{autoPath:'pages/fixture',autoParams:'x=1'}};
 check('strategy fingerprint catches identity changes',()=>assert.notEqual(strategyFingerprint(cfg),strategyFingerprint({...cfg,selectAccountList:[{advertiser_id:'999'}]})));
 const journal=submitJournal('A','123',path.join(tmp,'journal'));const finish=journal.begin();check('unknown before submit',()=>assert.equal(journal.read().status,'unknown'));check('journal prevents parallel send',()=>assert.throws(()=>journal.begin(),/busy/));journal.write({status:'unknown',taskId:'456',previewVerified:true});finish();check('unknown cannot be retried',()=>assert.throws(()=>journal.begin(),/existing/));check('exact task preserved',()=>assert.equal(journal.read().taskId,'456'));
 const panel=read('./panel/panel.mjs'),start=panel.indexOf('const L4_RECOVERY=openRecoveryStore();'),end=panel.indexOf('// ── 总控端口 API',start);assert(start>=0&&end>start);
 const gatedStart=panel.indexOf('async function l4RunGatedOnce(');
 const gatedEnd=panel.indexOf('// Recovery permissions',gatedStart);
 assert(gatedStart>=0&&gatedEnd>gatedStart);
 const conflict={ok:false,ledger:'conflict',exitCode:6,saveState:'not-sent',saveStage:'direct-submit',submitState:{reason:'unique-rejected'}};
 const accepted={ok:true,taskId:'123'};
 const exhausted={ok:false,error:'combo-exit4',note:'冲突占用项目 ID：456、789'};
 for(const [results,action] of [
  [[conflict,conflict,accepted],''], [[conflict,exhausted],''],
  [[conflict,{...conflict,timeout:true}],''], [[{...conflict,exitCode:null}],''],
  [[{...conflict,ledger:'released'}],''], [[{...conflict,saveState:'unknown'}],''],
  [[{...conflict,submitState:{reason:'submit-response-unknown'}}],''], [[conflict],'reconcile'],
 ]){
  let attempts=0, leasesReleased=0;
  const fixture={
   l4Run:async(v,opt)=>opt.preflightOnly?{ok:true}:results[attempts++],
   l4TakePort:async()=>1234,l4Busy:new Set([1234]),l4PortLeases:new Map(),
   releaseLease:()=>leasesReleased++,l4ArmIdle:()=>{},
  };
  const run=vm.runInNewContext(panel.slice(gatedStart,gatedEnd)+';l4RunGatedOnce;',fixture);
  const result=await run({book:'fixture'},{acc:'A',autoSubmit:true,recoveryAction:action});
  check('candidate scan returns the terminal result',()=>assert.equal(result,results.at(-1)));
  check('candidate scan stops without an extra dispatch',()=>assert.equal(attempts,results.length));
  check('candidate scan releases the port once',()=>assert.equal(leasesReleased,1));
 }
 let createCalls=0;const local=openRecoveryStore(path.join(tmp,'controller'));const box={openRecoveryStore:()=>local,recoveryAction,console,Set,L4_ACC:()=>['A'],l4Validate:v=>({ok:true,v}),l4RunGated:async(v,opt)=>{createCalls++;return {ok:false,saveState:'not-sent',autoSubmit:false,exitCode:2};}};
 const autoStart=panel.indexOf('const l8Appends =',start),autoEnd=panel.indexOf('function recoveryOptions(',autoStart);
 assert(autoStart>start&&autoEnd>autoStart&&autoEnd<end);
 vm.createContext(box);vm.runInContext(panel.slice(start,autoStart)+panel.slice(autoEnd,end)+';globalThis.first=durableL4Run;globalThis.recover=recoverL4;',box);
 const first=await box.first({book:'fixture'},{acc:'A',confirmReal:true,autoSubmit:false},{clientRunId:'client-1'});check('first save failure retryable',()=>assert.equal(first.recovery.action,'create-retry'));
 await box.first({book:'evil'},{acc:'A'},{clientRunId:'client-1'});check('client id never replays',()=>assert.equal(createCalls,1));
 const denied=await box.recover({recoveryId:first.recovery.id,action:'submit-resume',confirmReal:true,saveState:'not-sent'});check('client cannot forge action',()=>assert.equal(denied.error,'recovery-action-changed'));
 const retry=await box.recover({recoveryId:first.recovery.id,action:'create-retry',confirmReal:true});check('verified safe retry uses controller',()=>assert.equal(createCalls,2));check('retry retains recovery id',()=>assert.equal(retry.recovery.id,first.recovery.id));
 const materialRow={book:'fixture',platform:'yy',matIds:[42],matNames:['source-name'],l8Follow:{book:'fixture',platform:'yy'}};
 const opt={acc:'A',accSet:'bid-2',accSetContext:{executionDigest:'scope'},autoSubmit:true};
 const round={account:'A',tasks:[{book:'fixture',platform:'yy',kinds:{'source-name':'carousel'},targets:[
   {tier:'bid-2',runId:'fixture-run',contextDigest:'scope',checkedNames:['source-name']}
 ]}]};
 box.L8_AUTO={view:()=>round};
 const dispatched=[];
 box.l4RunGated=async v=>{dispatched.push(v.matKind);return {ok:false,saveState:'not-sent'};};
 for(const matKind of ['carousel','ordinary']){
   const first=await box.first({...materialRow,matKind},opt);
   const reopened=openRecoveryStore(path.join(tmp,'controller')).read(first.recovery.id);
   assert.equal(reopened.input.row.matKind,matKind);
   await box.recover({recoveryId:reopened.id,action:'create-retry',confirmReal:true});
   check('first run and retry use '+matKind,()=>assert.deepEqual(dispatched.splice(0),[matKind,matKind]));
 }
 const legacy=local.create({row:materialRow,opt,clientRunId:'l8-l4-fixture-run'});
 const retryLegacy=()=>box.recover({recoveryId:legacy.id,action:'create-retry',confirmReal:true});
 await retryLegacy();
 check('exact historical dispatch restores carousel',()=>assert.deepEqual(dispatched.splice(0),['carousel']));
 round.tasks[0].targets[0].runId='different-run';
 const unresolved=await retryLegacy();
 check('unrelated dispatch cannot supply missing kind',()=>{assert.equal(unresolved.error,'recovery-material-kind-unknown');assert.equal(dispatched.length,0);});
 const groups = {ids:[4711],names:['fixture-group']};
 const groupFields = {matGroupIds:groups.ids,matGroupNames:groups.names};
 const fresh = local.create({row:{book:'fixture',...groupFields},opt:{acc:'A'}});
 check('new recovery retains selected groups',()=>assert.deepEqual(local.read(fresh.id).input.row.matGroupIds,groups.ids));
 const old = local.create({row:{book:'fixture'},opt:{acc:'A',autoSubmit:true}});
 local.settle(old,{ok:false,saveState:'not-sent',error:'submit-materials-required'});
 let delivered;
 box.l4RunGated=async v=>{delivered=v;return {ok:true};};
 await box.recover({action:'create-retry',recoveryId:old.id,confirmReal:true,retryGroups:groups});
 check('confirmed retry restores original selection before runner dispatch',()=>{
   assert.deepEqual(Array.from(delivered.matGroupIds),groups.ids);
   assert.deepEqual(local.read(old.id).input.row.matGroupNames,groups.names);
 });
 const missing=await box.recover({clientRunId:'legacy-unknown',action:'reconcile',confirmReal:true});check('legacy cannot create',()=>assert.equal(missing.error,'recovery-record-missing'));
 const submit=read('./cl-submit-api.mjs');check('journal begins before network submit',()=>assert(submit.indexOf('releaseJournal = journal.begin()')<submit.indexOf('submitAttempted = true;')));
 check('known verified task still rechecks network',()=>assert(!submit.includes("if(fact.status==='verified') return")));
 const runner=read('./cl-run4.mjs'),branch=runner.slice(runner.indexOf('if (process.env.CL_RECOVERY_ACTION) {'),runner.indexOf('// 1. 策略清单：找平台模板'));
 check('saved recovery cannot save or rotate',()=>assert(!/strategySave[(']|combo[.]alloc[(]|accClaim[(]/.test(branch)));
 check('recovery exits before creation',()=>assert(branch.includes('await new Promise(()=>{})')));
 // Execute the actual saved recovery branch; process exit deliberately throws like a hard boundary.
 const cl=read('./cl-run4.mjs'),from=cl.indexOf('    if (process.env.CL_RECOVERY_ACTION) {'),to=cl.indexOf('    // 1. 策略清单：找平台模板',from);
 const branchCode=cl.slice(from,to).replace("const api=await import('./cl-submit-api.mjs');","const api=fixtureApi;");
 for(const action of ['submit-resume','reconcile']){
   const cfg={selectedProducts:[{product_id:'222'}],selectedAwemes:[{aweme_id:'333'}],namingRule:{projectName:'fixture-name'},microLink:{autoPath:'pages/fixture',autoParams:'x=1'}};
   if(action==='submit-resume'){cfg.namingRuleConfig={list:[cfg.namingRule]};delete cfg.namingRule;}
   const rec={prepared:{fingerprint:strategyFingerprint(cfg),strategyName:'fixture-strategy',namingCode:'fixture-name'},result:{saveState:'verified',strategyId:'123'},input:{row:{page:'pages/fixture',params:'x=1'},opt:{autoSubmit:true}},createdAt:Date.now()};
   let submitCalls=0,reconcileCalls=0,saves=0,exit;
   const context={process:{env:{CL_RECOVERY_ACTION:action,CL_RECOVERY_ID:'fixture',L1_CHAIN:'std'},stdout:{write:(s,fn)=>fn()},exit:code=>{exit=code;throw Error('fixture-exit');}},openRecoveryStore:()=>({read:()=>rec,write(){}}),projectNamingRules,strategyFingerprint,PORT:9225,BOOK:'fixture',BOOK_FULL:'fixture',acc:()=> 'A',ws:{close(){}},console:{log(){}},stop:()=>{throw Error('unexpected-stop');},reportSaveState:()=>{saves++;},submitState:(status,rest)=>({status,...rest}),runSubmitChain:async()=>{submitCalls++;},fixtureApi:{readRecoveryStrategy:async()=>({strategyId:'123',strategyName:'fixture-strategy',configAreaData:cfg}),reconcileSubmitApi:async()=>{reconcileCalls++;return {ok:false,taskId:'',unknown:true};}}};
   vm.createContext(context);try{await vm.runInContext('(async()=>{'+branchCode+'})()',context);}catch(error){assert.equal(error.message,'fixture-exit');}
   check('actual '+action+' only uses saved strategy',()=>{assert.equal(saves,1);assert.equal(submitCalls,action==='submit-resume'?1:0);assert.equal(reconcileCalls,action==='reconcile'?1:0);assert.equal(exit,action==='reconcile'?6:0);});
 }
 // Actual task verifier sees the requested historical task on page two and enforces real counts.
 const apiSource=read('./cl-submit-api.mjs'),va=apiSource.indexOf('async function verifySubmittedTask('),vb=apiSource.indexOf('async function chainCore(',va),verifier=apiSource.slice(va,vb);
 for(const [status,success,failed,shouldPass] of [['finish',50,0,true],['finish',49,1,false],['processing',0,0,false],['finish',50,null,false]]){
   const pages=[];let ledgerWrites=0;
   const task={id:456,task_name:'fixture-name',task_status:status,success_count:success,fail_count:failed,project_total:50};
   const context={console:{log(){},error(){}},setTimeout:fn=>fn(),EP:{taskList:'tasks'},ledgerAppend:()=>ledgerWrites++,inPagePost:async(ev,url,body)=>{if(url==='tasks'){const page=JSON.parse(body).page;pages.push(page);return JSON.stringify({code:0,data:{list:page===1?Array.from({length:100},(_,i)=>({id:1000+i})):[task],page_info:{total_count:101}}});}return JSON.stringify({code:0,data:{project_name:'fixture-name',product_id:'222',aweme_id:'333'}});}};
   vm.createContext(context);vm.runInContext(verifier+';globalThis.verify=verifySubmittedTask;',context);
   let error;try{await context.verify({ev(){},taskId:456,namingCode:'fixture-name',products:[{product_id:'222'}],awemes:[{aweme_id:'333'}],bookName:'fixture',key:'fixture',sid:123,acct:'A',readOnly:true});}catch(e){error=e;}
   check('actual task '+status+' '+success+'/'+failed,()=>{assert.equal(!error,shouldPass);assert.deepEqual(pages,[1,2]);assert.equal(ledgerWrites,0);});
 }
 console.log('l4-recovery-backend: '+checks+'/'+checks+' passed; isolated storage/controller, no platform writes');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
