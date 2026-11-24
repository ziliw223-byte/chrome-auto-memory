import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {planAutoFollow,openAutoFollow} from './l8-auto-follow.mjs';
import {planMediaTargets,mediaHistory,selectedPool,readPoolHistory,rememberPool,assertMediaEcho,checkMediaSend,reconcileMediaHistory} from './l8-media-pool.mjs';
import {mediaSubmitJournal} from './l4-submit-journal.mjs';
import {recoveryAction} from './l4-recovery-store.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'media-follow-'));
try{
  const book='测试甲书',name='top-测试甲书-261120',platform='fh';
  const ids=Array.from({length:50},(_,i)=>String(100000+i));
  const newIds=Array.from({length:50},(_,i)=>String(200000+i));
  const partial=[...ids.slice(10),...newIds.slice(0,10)];
  const hit={素材名称:name,素材id:'991',剧集:'测试甲书-凤凰网-抖小',消耗:12};
  const record={id:'previous',createdAt:100,updatedAt:100,status:'settled',
    input:{opt:{acc:'A',accSet:'bid-3',autoSubmit:true},row:{platform,book,chain:'std',matNames:[name]}},
    prepared:{advertiserIds:ids},result:{submitState:{status:'accepted',taskId:'42'}}};
  const history={};
  const entry=pool=>({id:'bid-3',acc:'A',chain:'std',pool:pool.map(id=>({id})),plats:{凤凰网:{}}});
  rememberPool(history,entry(ids),10);
  rememberPool(history,entry([...ids].reverse()),20);
  assert.equal(Object.values(history)[0].length,1);
  rememberPool(history,entry(partial),200);assert.equal(Object.values(history)[0].length,2);
  const historyFile=path.join(root,'history.json');fs.writeFileSync(historyFile,JSON.stringify(history));
  const facts=(records=[record])=>mediaHistory({account:'A',records,history:readPoolHistory(historyFile)});
  function plan(pool,tier='bid-3',lookup=facts(),hits=[hit],extra={}) {
    const params={account:'A',dadui:'3',tiers:[tier],hits,intervalSeconds:10,eligible:()=>({contextDigest:'fixture'})};
    return {...params,pools:{[tier]:pool},...planMediaTargets({basePlan:planAutoFollow,params,pools:{[tier]:pool},facts:lookup,checks:[],...extra})};
  }
  assert.deepEqual(plan(ids).tasks,[]);
  assert.deepEqual(plan([...ids].reverse(),'bid-4').tasks,[]);
  assert.deepEqual(plan(newIds).tasks[0].targets[0].advertiserIds,newIds);
  const p=plan(partial),target=p.tasks[0].targets[0];
  assert.deepEqual(target.advertiserIds,newIds.slice(0,10));
  assert.deepEqual(selectedPool(entry(partial).pool,target.advertiserIds).map(r=>r.id),newIds.slice(0,10));
  assert.throws(()=>selectedPool(entry(ids).pool,target.advertiserIds));
  assertMediaEcho(target.advertiserIds,target.advertiserIds,target.advertiserIds,target.advertiserIds);
  assert.throws(()=>assertMediaEcho(target.advertiserIds,target.advertiserIds,partial,partial));
  const mixed=plan(partial,'bid-4',facts(),[{...hit,素材名称:name+'-新',素材id:'992'}]);
  assert.equal(mixed.tasks[0].targets.find(t=>t.mediaMode==='append').advertiserIds.length,40);
  assert.equal(mixed.tasks[0].targets.find(t=>t.mediaMode==='launch').advertiserIds.length,10);
  checkMediaSend(facts()(platform,book),target.advertiserIds,200);
  assert.throws(()=>checkMediaSend(facts()(platform,book),partial,200));
  const sent={...record,id:'new',prepared:{advertiserIds:target.advertiserIds}};
  assert.deepEqual(plan(partial,'bid-4',facts([record,sent])).tasks,[]);
  const unknown={...record,createdAt:0,prepared:null};
  assert.deepEqual(plan(partial,'bid-4',facts([unknown])).heldBooks,[book]);
  const oldKnown={...record,prepared:null};
  assert.deepEqual(plan(partial,'bid-4',facts([oldKnown])).tasks[0].targets[0].advertiserIds,newIds.slice(0,10));
  const waiting={...record,result:{submitState:{status:'unknown'}}};
  assert.throws(()=>checkMediaSend(facts([waiting])(platform,book),[ids[0]],1e10));
  const beforeSubmit={...record,result:{saveState:'not-sent',saveStage:'init',timeout:false,ledger:'released',
    submitState:{status:'unknown',reason:'receipt-missing',taskId:''}}};
  assert.doesNotThrow(()=>checkMediaSend(facts([beforeSubmit])(platform,book),ids,1e10));
  assert.equal(recoveryAction({...beforeSubmit.result,autoSubmit:true}),'create-retry');
  for (const change of [{saveStage:'direct-submit'},{timeout:true},{ledger:'quarantined'},{taskId:'42'}]) {
    const uncertain={...beforeSubmit,result:{...beforeSubmit.result,...change}};
    assert.throws(()=>checkMediaSend(facts([uncertain])(platform,book),ids,1e10));
    assert.equal(recoveryAction({...uncertain.result,autoSubmit:true}),'reconcile');
  }
  const file=path.join(root,'queue.json'),executed=[];
  const options={configured:()=>true,execute:async(_a,_b,t)=>{executed.push(t.advertiserIds);return {status:'accepted'};}};
  openAutoFollow(file,options).start(p);
  const queue=openAutoFollow(file,options);await queue.tick();assert.deepEqual(executed,[newIds.slice(0,10)]);
  process.env.L4_SUBMIT_JOURNAL_DIR=path.join(root,'journal');
  const journal=mediaSubmitJournal('A',book,'std',platform,target.advertiserIds);
  const recoverable={...waiting,id:'repair',prepared:{direct:true,advertiserIds:target.advertiserIds}};
  const recoveryStore={claim:()=>()=>{},read:()=>structuredClone(recoverable),write:row=>Object.assign(recoverable,row)};
  const pending=[{requestId:recoverable.id,ids:target.advertiserIds,accepted:false}];
  let reads=0;
  const recent=async()=>{reads++;return new Set(['42']);};
  assert.deepEqual(await reconcileMediaHistory(pending,ids,recoveryStore,recent),[]);
  assert.equal(reads,0);
  journal.write({status:'unknown',taskId:'42',requestId:'different',previewVerified:true});
  assert.deepEqual(await reconcileMediaHistory(pending,partial,recoveryStore,recent),[]);
  assert.equal(reads,0);
  journal.write({status:'unknown',taskId:'42',requestId:recoverable.id,previewVerified:true});
  assert.deepEqual(await reconcileMediaHistory(pending,partial,recoveryStore,async()=>new Set()),[]);
  assert.equal(journal.read().status,'unknown');
  assert.equal((await reconcileMediaHistory(pending,partial,recoveryStore,recent)).length,1);
  assert.equal(reads,1);
  assert.equal(recoverable.result.submitState.status,'accepted');
  assert.equal(journal.read().status,'accepted');
  recoverable.result = waiting.result;
  recoverable.status = 'running';
  assert.deepEqual(await reconcileMediaHistory(pending,partial,recoveryStore,recent),[]);
  recoverable.status = 'settled';
  assert.equal((await reconcileMediaHistory(pending,partial,recoveryStore,recent)).length,1);
  assert.equal(reads,1);
  const recoveryJournalDir=process.env.L4_SUBMIT_JOURNAL_DIR;
  process.env.L4_SUBMIT_JOURNAL_DIR=path.join(recoveryJournalDir,'original-tests');
  const originalJournal=mediaSubmitJournal('A',book,'std',platform,target.advertiserIds);
  const release=originalJournal.begin('fixture');assert.throws(()=>originalJournal.begin('concurrent'));
  originalJournal.write({status:'accepted',taskId:'42',requestId:'fixture'});release();
  assert.equal(mediaSubmitJournal('A',book,'std',platform,[...target.advertiserIds].reverse()).read().taskId,'42');
  console.log('媒体账户轮换验收通过：整换、部分换、换回、换档、乱序、追加、未决、并发及队列恢复。零平台写入。');
}finally{fs.rmSync(root,{recursive:true,force:true});}
