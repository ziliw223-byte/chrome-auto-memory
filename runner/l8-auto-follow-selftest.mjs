import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAutoFollow, planAutoFollow } from './l8-auto-follow.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'l8-auto-follow-'));
try {
  const hits = [
    { 剧集:'投放书-九州-抖小',素材名称:'top-测试甲书-261120',消耗:12 },
    { 剧集:'投放书-九州-抖小',素材名称:'top-测试甲书-261120',消耗:11 },
    { 剧集:'投放书-凤凰网-抖小',素材名称:'top-测试乙书-261120',消耗:8 },
    { 剧集:'投放书-掌阅-抖小',素材名称:'top-排除测试-261120',消耗:6 },
  ];
  const plan = planAutoFollow({hits,account:'A',tiers:['bid-1','bid-2'],
    eligible:()=>({contextDigest:'fixture'}),accepted:new Map()});
  assert.equal(plan.tasks.length,2);
  assert.equal(plan.tasks[0].targets[0].names.length,1);
  assert.equal(planAutoFollow({hits,account:'A',tiers:['bid-1'],
    eligible:()=>({}),accepted:new Map([[JSON.stringify(['A','bid-1','jz','测试甲书']),new Set(['top-测试甲书-261120'])]])})
    .tasks[0].targets[0].status,'skipped');

  let now=1000;
  const calls=[];
  const filename=path.join(root,'queue.json');
  const options={
    now:()=>now,
    execute:async (_account,task,target,stage)=>{
      calls.push([task.book,target.tier,now]);
      if (task.book==='测试甲书' && target.tier==='bid-1') return {status:'failed',reason:'fixture'};
      stage('submit');
      now+=1000;
      return {status:'accepted',taskId:'123',at:now};
    },
    reconcile:()=>({status:'review',reason:'fixture unknown',at:now}),
  };
  const queue=openAutoFollow(filename,options);
  queue.start(plan);
  assert.throws(()=>queue.start(plan),/已有/);
  await queue.tick();
  assert.deepEqual(queue.view().tasks[0].targets.map(target=>target.status),['failed','accepted']);
  const nextAt=queue.view().nextAt;
  assert.equal(nextAt,122000);
  now=nextAt-1;
  await queue.tick();
  assert.equal(calls.length,2);
  queue.control('pause');
  now=nextAt;
  const resumed=openAutoFollow(filename,options);
  await resumed.tick();
  assert.equal(calls.length,2);
  resumed.control('continue');
  await resumed.tick();
  assert.equal(calls.length,4);
  await resumed.tick();
  assert.equal(resumed.view().status,'finished');

  const interrupted=resumed.view();
  interrupted.status='running';
  interrupted.tasks[1].targets[0].status='running';
  interrupted.tasks[1].targets[0].stage='submit';
  interrupted.tasks[1].targets[0].runId='fixture-run';
  fs.writeFileSync(filename,JSON.stringify(interrupted));
  const recovered=openAutoFollow(filename,options);
  await recovered.tick();
  assert.equal(recovered.view().tasks[1].targets[0].status,'review');
  assert.equal(calls.length,4);
  recovered.control('stop');
  recovered.start(plan);
  assert.equal(recovered.view().reviewHolds.length,1);
  console.log('L8 自动跟投模拟通过（选书、按档去重、部分失败、120 秒、暂停和重启防重）');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
