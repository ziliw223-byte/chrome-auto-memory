import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {manualReplayTasks,mediaHistory,confirmedReplayRound,checkMediaSend} from './l8-media-pool.mjs';
import {openAutoFollow} from './l8-auto-follow.mjs';
import {mediaSubmitJournal} from './l4-submit-journal.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'manual-replay-'));
try {
  const ids=['101','102'],account='A',tier='bid-4',platform='fh';
  const books=['历史甲书','历史乙书','历史丙书','历史丁书'];
  const records=books.map((book,i)=>({id:String(i),createdAt:i+1,updatedAt:1000,status:'settled',
    prepared:{advertiserIds:ids},result:{submitState:{status:'accepted',taskId:'1'}},
    input:{opt:{acc:account,accSet:tier,autoSubmit:true},row:{book,platform,chain:'std',matNames:['top-'+book+'-261120'],l8Follow:{book,platform}}}}));
  const history={};const facts=mediaHistory({records,history,account});
  const options={records,facts,pools:{[tier]:ids,'bid-5':['102']},eligible:()=>({contextDigest:'context'})};
  const tasks=manualReplayTasks(options);
  assert.equal(tasks.length,4);assert(tasks.every(t=>t.targets.length===1));
  const uncertain={...records[0],id:'unknown',prepared:{advertiserIds:['102']},result:{submitState:{status:'unknown'}}};
  const held=manualReplayTasks({...options,facts:mediaHistory({records:[...records,uncertain],history,account})});
  assert.deepEqual(held.find(t=>t.book===books[0]).targets[0].advertiserIds,['101']);
  const file=path.join(dir,'queue.json'), calls=[];let time=10000;
  const queueOptions={configured:()=>true,now:()=>time,needsSnapshot:()=>true,collect:()=>assert.fail('replay collected new books'),
    readUpdate:()=>assert.fail('replay added new books'),execute:async(acc,task,t,stage)=>{
      stage('submit');
      const row={chain:'std',platform,matNames:t.names,l8Follow:{book:task.book,advertiserIds:t.advertiserIds}};
      const opt={acc,accSet:tier,confirmReal:true,autoSubmit:true,accSetContext:{executionDigest:'context'}};
      const round=confirmedReplayRound(JSON.parse(fs.readFileSync(file)),'l8-l4-'+t.runId,row,opt);
      assert(round);assert(!confirmedReplayRound(JSON.parse(fs.readFileSync(file)),'unrelated',row,opt));
      const old=facts(platform,task.book);
      assert.throws(()=>checkMediaSend(old,ids,time));
      checkMediaSend(old,ids,time,round);
      assert.throws(()=>checkMediaSend([...old,{...old[0],replayRound:round}],ids,time,round));
      assert.throws(()=>checkMediaSend([...old,{...old[0],accepted:false}],ids,time,round));
      process.env.L4_SUBMIT_JOURNAL_DIR=path.join(dir,'journal');
      const journal=mediaSubmitJournal(acc,task.book,'std',platform,ids,round),release=journal.begin(t.runId);
      journal.write({status:'accepted',requestId:t.runId,taskId:'123'});release();
      assert.throws(()=>journal.begin('duplicate'));
      calls.push(task.book);return {status:'accepted',at:time};
    }};
  const plan={account,manualReplay:true,tasks,tiers:[tier],pools:options.pools,intervalSeconds:1};
  const queue=openAutoFollow(file,queueOptions);queue.start(plan);
  for(let i=0;i<6;i++){time+=2000;await openAutoFollow(file,queueOptions).tick();}
  assert.equal(new Set(calls).size,4);assert.equal(calls.length,4);
  assert.equal(openAutoFollow(file,queueOptions).view().status,'finished');
  console.log('手动复投通过：历史书单、账户重叠、未决拦截、最终提交授权、单轮去重、四本跨重启执行并收尾。无平台写入。');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
