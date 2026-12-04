import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {planAutoFollow,openAutoFollow} from './l8-auto-follow.mjs';
import {planMediaTargets,mediaHistory,selectedPool,readPoolHistory,rememberPool,assertMediaEcho,checkMediaSend} from './l8-media-pool.mjs';
import {reportDayStart} from './l8-report-day.mjs';
import {poolBadges} from './l8-pool-badges.mjs';
import {mediaSubmitJournal} from './l4-submit-journal.mjs';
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
  const stopped={...record,prepared:null,result:{
    timeout:false,exitCode:2,saveStage:'init',saveState:'not-sent',ledger:'released',
    submitState:{status:'unknown',reason:'receipt-missing'},
    stderrTail:'STOP: 常规面板值不符（应=稳定成本/固定出价10）: budget=9999999(日预算客户自调不校验) {"fixedValue":28}。模板被改过，阻断。',
  }};
  const beforeSubmit=facts([stopped]);
  assert.deepEqual(plan(ids,'bid-3',beforeSubmit).tasks[0].targets[0].advertiserIds,ids);
  checkMediaSend(beforeSubmit(platform,book),ids,200);
  for(const prior of [{...stopped,status:'running'},{...stopped,prepared:record.prepared},
    ...[{timeout:true},{exitCode:1},{saveStage:'direct-submit'},{saveState:'unknown'},{ledger:'quarantined'},
      {strategyId:'42'},{taskId:'42'},{stderrTail:'ECONNRESET'},
      {submitState:{status:'unknown',reason:'submit-response-unknown'}}].map(change=>({...stopped,result:{...stopped.result,...change}}))]){
    assert.throws(()=>checkMediaSend(facts([prior])(platform,book),ids,200),/待核对/);
  }
  const initLog='[save-state] {"saveState":"not-sent","strategyId":"","stage":"init"}\n[set-name] {}\n[vars] 书=测试';
  const tlsError="Client network socket disconnected before secure TLS connection was established\ncode: 'ECONNRESET'\nhost: 'cli1.mobgi.com'";
  const initFailure={...stopped,input:{...record.input,opt:{...record.input.opt,route:'zy'}},
    result:{...stopped.result,exitCode:1,logTail:initLog,stderrTail:tlsError}};
  const afterInitFailure=facts([initFailure]);
  assert.deepEqual(plan(ids,'bid-3',afterInitFailure).tasks[0].targets[0].advertiserIds,ids);
  checkMediaSend(afterInitFailure(platform,book),ids,200);
  for(const prior of [{...initFailure,input:record.input},{...initFailure,prepared:record.prepared},
    ...[{timeout:true},{saveStage:'direct-submit'},{stderrTail:'ECONNRESET'},{logTail:'[vars] 书=测试'},
      {logTail:initLog+'\n[api] POST submit（真写）…'},{submitState:{status:'unknown',reason:'submit-response-unknown'}}]
      .map(change=>({...initFailure,result:{...initFailure.result,...change}}))]){
    assert.throws(()=>checkMediaSend(facts([prior])(platform,book),ids,200),/待核对/);
  }
  const file=path.join(root,'queue.json'),executed=[];
  const options={configured:()=>true,execute:async(_a,_b,t)=>{executed.push(t.advertiserIds);return {status:'accepted'};}};
  openAutoFollow(file,options).start(p);
  const queue=openAutoFollow(file,options);await queue.tick();assert.deepEqual(executed,[newIds.slice(0,10)]);
  process.env.L4_SUBMIT_JOURNAL_DIR=path.join(root,'journal');
  const journal=mediaSubmitJournal('A',book,'std',platform,target.advertiserIds);
  const release=journal.begin('fixture');assert.throws(()=>journal.begin('concurrent'));
  journal.write({status:'accepted',taskId:'42',requestId:'fixture'});release();
  assert.equal(mediaSubmitJournal('A',book,'std',platform,[...target.advertiserIds].reverse()).read().taskId,'42');
  const midnight=Date.parse('2026-11-23T00:00:00+08:00'),before=midnight-1;
  const yesterday={...record,createdAt:before,updatedAt:before};
  const daily=(rows,now)=>mediaHistory({account:'A',records:rows,history,since:reportDayStart(now)});
  assert.equal(poolBadges([hit],'A',[entry(ids)],daily([yesterday],before))[0].members.length,50);
  assert.deepEqual(poolBadges([hit],'A',[entry(ids)],daily([yesterday],midnight)),[]);
  const nextPlan=plan(ids,'bid-3',daily([yesterday],midnight));
  assert.equal(nextPlan.tasks[0].targets[0].mediaMode,'launch');
  assert.deepEqual(plan(ids,'bid-3',daily([{...yesterday,updatedAt:midnight}],midnight)).tasks,[]);
  assert.deepEqual(plan(ids,'bid-3',daily([{...waiting,updatedAt:before}],midnight)).heldBooks,[book]);
  checkMediaSend(facts([yesterday])(platform,book),ids,midnight);
  assert.throws(()=>checkMediaSend(facts([{...record,updatedAt:midnight}])(platform,book),ids,midnight+23*3600e3));
  const originalNow=Date.now;
  try {
    Date.now=()=>before;
    const j=mediaSubmitJournal('A',book,'std',platform,ids);
    const unlock=j.begin('yesterday');j.write({status:'accepted',taskId:'1'});unlock();
    assert.throws(()=>j.begin('same-day'));
    Date.now=()=>midnight;
    j.begin('new-day')();
    Date.now=()=>midnight+86400e3;
    assert.throws(()=>j.begin('still-unknown'));
  } finally { Date.now=originalNow; }
  const calls=[];
  const midnightQueue=openAutoFollow(path.join(root,'overnight.json'),{now:()=>midnight,configured:()=>true,
    readUpdate:()=>({at:midnight,plan:nextPlan}),execute:async(_a,t)=>{calls.push(t.book);return {status:'accepted'};}});
  const stale={...nextPlan,tasks:structuredClone(nextPlan.tasks)};
  stale.tasks[0].book='昨日旧书';
  midnightQueue.start({...stale,snapshotAt:before});
  await midnightQueue.tick();
  assert.deepEqual(calls,[book]);
  console.log('媒体账户轮换验收通过：整换、部分换、换回、换档、乱序、追加、未决、并发及队列恢复。零平台写入。');
}finally{fs.rmSync(root,{recursive:true,force:true});}
