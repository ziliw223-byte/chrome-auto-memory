import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runSetProbe} from './acc-set-probe-core.mjs';
import {claim,claimCycle} from './cl-acc-rotate.mjs';
import {eligibleAwemes} from './aweme-axis.mjs';
import {resolveL4LedgerScope} from './l4-ledger-scope.mjs';
import {alloc,stats,release,resetAxis} from './combo.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'aweme-axis-'));
const ids = ['1881542346581323','1881542346581324'];
const x = '9223372036854775801', y = '00Mixed_Id-123';
const byAccount = [[x,y,y],[y]];
const probe = await runSetProbe('awemes', ids, async (_,route,args) => {
  assert.equal(route,'/Toutiao/Tools/getIesAccountSearch');
  assert.equal(args.advertiser_ids.length,1);
  const advertiser_id = args.advertiser_ids[0];
  return {code:0,data:byAccount[ids.indexOf(advertiser_id)].map(aweme_id => ({aweme_id,aweme_name:'同名',advertiser_id}))};
});
const bindings = probe.bindings, pool = ids.map(id=>({id,name:id}));
await assert.rejects(runSetProbe('awemes',ids,async()=>({data:[]})), /未查到/);
const probeRow = row => runSetProbe('awemes',[ids[0]],async()=>({data:[{aweme_id:123,aweme_name:'测试'},row]}));
for (const [row, reason] of [
  [{aweme_id:' ',aweme_name:'号'},'缺少抖音号 ID'],
  [{aweme_id:Number.MAX_SAFE_INTEGER+1,aweme_name:'号'},'抖音号 ID 格式无效'],
  [{aweme_id:'abc',aweme_name:' '},'抖音号昵称为空'],
  [{aweme_id:'abc',aweme_name:'号',advertiser_id:ids[1]},'抖音号所属广告账户不匹配'],
]) await assert.rejects(probeRow(row), {message:`广告账户 ${ids[0]} 第 2 条${reason}`});
const padded = await probeRow({aweme_id:'00123',aweme_name:'测试'});
assert.deepEqual(padded.bindings[ids[0]].map(row=>row.id),['123','00123']);
const entry = {acc:'A',chain:'std',id:'bid-2',pool,libIn:false,libId:'123456',awemeBindings:bindings};
const dependencies = {root,servedAccounts:['A'],lookup:()=>entry,requireBindings:true,comboFiles:()=>({account:'A',ledger:path.join(root,'unused.json'),axis:['全局号']})};
const scope = advertiserIds => resolveL4LedgerScope({acc:'A',chain:'std',set:entry.id,advertiserIds}, dependencies).combo;
try {
  const all=scope(), subset=scope([ids[0]]);
  assert.deepEqual(all.boundAxis.map(r=>r.id),[y]);
  assert.deepEqual(subset.boundAxis.map(r=>r.id),[y,x]);
  fs.mkdirSync(path.dirname(all.libFile),{recursive:true});
  fs.writeFileSync(all.libFile,Array.from({length:118},(_,i)=>[i+1,'商品'+i,1000+i].join('\t')).join('\n'));
  assert.equal(stats(all).容量,118); assert.equal(stats(all).剩余,117);
  assert.equal(stats(subset).容量,236); assert.equal(stats(subset).剩余,235);
  const first=alloc('首次','std',all);
  assert.equal(first.awemeId,y); assert.equal(first.p,2); assert.equal(first.d,1);
  bindings[ids[0]].reverse(); bindings[ids[1]][0].name='新名称';
  assert.equal(stats(scope()).剩余,116);
  const second=alloc('第二次','std',scope());
  assert.equal(second.p,3); assert.equal(second.awemeId,y);
  assert.equal(release(second.key,{ledger:all.ledger,saveState:'not-sent'}).ok,true);
  assert.equal(stats(all).剩余,116);
  resetAxis(all.ledger); assert.equal(stats(all).剩余,117);
  assert.equal(eligibleAwemes(bindings,[ids[1]])[0].id,y);
  process.env.CL_ACC_POOL = path.join(root,'accounts.json');
  process.env.CL_ACC_LEDGER = path.join(root,'accounts-ledger.json');
  fs.writeFileSync(process.env.CL_ACC_POOL, JSON.stringify(pool));
  assert.throws(() => claim('NB','A',null,ids[1]), /轮换位置已变化/);
  assert.equal(claim('NB','A',null,ids[0]).id,ids[0]);
  assert.equal(claim('NB2','A',null,ids[1]).id,ids[1]);
  assert.throws(() => claimCycle('NB','A',null,ids[1]), /轮换位置已变化/);
  assert.equal(claimCycle('NB','A',null,ids[0]).id,ids[0]);
  assert.equal(claimCycle('NB','A',null,ids[1]).id,ids[1]);
  delete entry.awemeBindings;
  assert.equal(stats(scope()).容量,0);
  assert.throws(()=>alloc('缺少配置','std',scope()),/重新保存档/);
  console.log('PASS 保存探测、整池交集、账户子集、同名不同 ID、单号容量、重存、退回、重置和旧档');
} finally {fs.rmSync(root,{recursive:true,force:true});}
