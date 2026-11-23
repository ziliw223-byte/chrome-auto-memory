import assert from 'node:assert/strict';
import { appendFollowMaterials } from './l8-ad-assets.mjs';
import { mediaIds,selectedPool,covers } from './l8-media-pool.mjs';
import { materialNameMatches } from './cl-carousel.mjs';
import { followContract, l4ContractFields } from './panel/l1-l4-contract.mjs';
import { ncBook } from './nc.mjs';
import { randomUUID } from 'node:crypto';
import { receiptBook, findFollowProjects, appendJournal, appendPayload } from './l8-project-material.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { NO_APPEND_PROJECT, openAutoFollow, planAutoFollow as buildPlan } from './l8-auto-follow.mjs';
import { followMaterialBook, materialBookTitle, followQueueBookTitle, followBookStatus, followTargetResult, followTargetStatus, followResultCopy, followResultSummary } from './panel/l8-material-title.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'l8-auto-follow-'));
const planAutoFollow = options => buildPlan({materialChecks:[], ...options});
try {
  const hits = [
    { 剧集:'投放书-九州-抖小',素材名称:'top-测试甲书-261120',消耗:12 },
    { 剧集:'投放书-九州-抖小',素材名称:'top-测试甲书-261120',消耗:11 },
    { 剧集:'投放书-凤凰网-抖小',素材名称:'top-测试乙书-261120',消耗:8 },
    { 剧集:'投放书-掌阅-抖小',素材名称:'top-排除测试-261120',消耗:6 },
  ];
  const plan = planAutoFollow({hits,account:'A',tiers:['bid-1','bid-2'],
    eligible:()=>({contextDigest:'fixture'}),accepted:new Map()});
  {
    const name = '新-12-retop-爱琴海最美的日落+雇主爱上我是大忌-261117';
    const series = '雇主爱上我是大忌-凤凰网-微小';
    const makePlan = 剧集 => planAutoFollow({hits:[{素材名称:name,剧集,消耗:12}],account:'A',
      tiers:['bid-2','bid-3'],eligible:()=>({contextDigest:'fixture'}),accepted:new Map()});
    const [task] = JSON.parse(JSON.stringify(makePlan(series))).tasks;
    assert.equal(task.book,'雇主爱上我是大忌');
    assert.deepEqual(task.targets.map(t=>t.names),[[name],[name]]);
    assert.equal(followMaterialBook(name,task.seriesByName[name],task.platformName),task.book);
    assert.equal(followMaterialBook(name,undefined,task.platformName),'');
    assert.equal(followMaterialBook(name,series,'七猫'),'');
    const conflict = makePlan('无关剧名-凤凰网-微小');
    assert.deepEqual(conflict.tasks,[]);
    assert.equal(conflict.identityConflicts.length,1);
    assert.equal(followMaterialBook(name,'爱琴海最美的日落-凤凰网-微小','凤凰网'),'爱琴海最美的日落');
  }
  const initialPlan=structuredClone(plan);
  {
    const file=path.join(root,'idle-until-new-data.json');
    const oneBook=index=>({...initialPlan,tasks:[initialPlan.tasks[index]]});
    let time=1000, update={at:1,plan:oneBook(0)};
    const calls=[];
    const opts={now:()=>time,configured:()=>true,readUpdate:()=>update,
      execute:async (_account,task)=>{calls.push(task.book);return {status:'accepted',at:time}}};
    let queue=openAutoFollow(file,opts);
    queue.start({...oneBook(0),snapshotAt:1});
    for(let i=0;i<3;i++){time+=120001;await queue.tick()}
    assert.equal(queue.view().refresh.status,'idle');
    queue=openAutoFollow(file,opts);
    time+=86400000;
    await queue.tick();
    assert.equal(queue.view().status,'running');
    assert.equal(calls.length,2);
    queue.control('pause');
    update={at:time,plan:oneBook(1)};
    time+=120001;
    await queue.tick();
    assert.equal(calls.length,2);
    queue.control('continue');
    await queue.tick();
    assert.equal(calls[2],initialPlan.tasks[1].book);
    time+=120001;
    await queue.tick();
    await queue.tick();
    assert.equal(queue.view().refresh.status,'idle');
    assert.equal(queue.control('stop').status,'stopped');
  }

  {
    const file=path.join(root,'retry.json');
    let nextSnapshot=null;
    const executed=[];
    const opts={configured:()=>true,now:()=>100000,readUpdate:()=>nextSnapshot,
      execute:async (_account,_task,target)=>{executed.push(target);return {status:'accepted'};}};
    const queue=openAutoFollow(file,opts);
    const round=queue.start(plan);
    const [failed,accepted]=round.tasks[0].targets;
    Object.assign(failed,{status:'failed',runId:randomUUID(),stage:'l1',sessionError:'old'});
    Object.assign(accepted,{status:'accepted',runId:randomUUID()});
    round.tasks=round.tasks.slice(0,1);
    round.status='finished';
    fs.writeFileSync(file,JSON.stringify(round));
    const conflictFile=path.join(root,'carousel-choice.json');
    const conflictRound=structuredClone(round);
    const conflict=conflictRound.tasks[0].targets[0],name=conflict.names[0];
    Object.assign(conflict,{stage:'materials',reason:'图文全名匹配多个 ID，请按 ID 选择',recordIds:{[name]:'external-id'}});
    fs.writeFileSync(conflictFile,JSON.stringify(conflictRound));
    const choiceQueue=openAutoFollow(conflictFile,opts);
    choiceQueue.retry(round.id,conflict.runId);
    const replay=openAutoFollow(conflictFile,opts).view().tasks[0].targets;
    assert.equal(replay[0].selectedIds,undefined);
    assert.equal(replay[0].recordIds[name],'external-id');
    assert.deepEqual(replay[1],accepted);
    const restored=openAutoFollow(file,opts);
    assert.throws(()=>restored.retry('stale',failed.runId));
    assert.throws(()=>restored.retry(round.id,accepted.runId));
    assert.equal(restored.retry(round.id,failed.runId).status,'running');
    assert.throws(()=>restored.retry(round.id,failed.runId));
    nextSnapshot={at:1,plan:{tasks:[]}};
    const resumed=openAutoFollow(file,opts);
    await resumed.tick();
    assert.equal(executed.length,1);
    assert.equal(executed[0].tier,failed.tier);
    assert.deepEqual(executed[0].names,failed.names);
    assert.notEqual(executed[0].runId,failed.runId);
    assert.equal(executed[0].sessionError,undefined);
    assert.deepEqual(resumed.view().tasks[0].targets[1],accepted);
    for (const status of ['paused','stopped']) {
      fs.writeFileSync(file,JSON.stringify({...round,status}));
      const paused=openAutoFollow(file,opts);
      assert.equal(paused.retry(round.id,failed.runId).status,'paused');
      await paused.tick();
      assert.equal(executed.length,1);
    }
  }
  assert.equal(plan.tasks.length,2);
  const mixedHits=[...hits,{剧集:'投放书-知乎-抖小',素材名称:'top-测试知乎书-261120',消耗:10}];
  const configurationPlan=planAutoFollow({hits:mixedHits,account:'A',tiers:['bid-1','bid-2'],
    eligible:(tier,platform)=>tier==='bid-2' && platform==='知乎' ? {reason:'知乎缺配置'} : {contextDigest:'fixture'},
    accepted:new Map()});
  assert.deepEqual(configurationPlan.excludedPlatforms,[{platform:'知乎',tiers:['bid-2']}]);
  assert(!configurationPlan.tasks.some(task=>task.platform==='zh'));
  const exactMiss={account:'A',chain:'std',tier:'bid-1',platform:'jz',book:'测试甲书',name:'top-测试甲书-261120'};
  const materialPlan=planAutoFollow({hits,account:'A',tiers:['bid-1'],eligible:()=>({}),accepted:new Map(),
    materialChecks:[{...exactMiss,platform:'九州'}]});
  assert.deepEqual(materialPlan.tasks.map(task=>task.platform),['fh']);
  assert(planAutoFollow({hits,account:'A',tiers:['bid-2'],eligible:()=>({}),accepted:new Map(),
    materialChecks:[exactMiss]}).tasks.some(task=>task.platform==='jz'));
  const retopNames = ['新-retop-测试甲书-261120', '新-654-retop-测试甲书-261120', '654-retop-测试甲书-261120'];
  for (const name of retopNames) assert.equal(materialBookTitle(name),'测试甲书');
  assert.equal(followQueueBookTitle('新-retop-测试甲书'),'测试甲书');
  assert.equal(followQueueBookTitle('新-654-retop-测试甲书'),'测试甲书');
  assert.equal(followQueueBookTitle('测试甲书-2026'),'测试甲书-2026');
  const retopPlan=planAutoFollow({hits:retopNames.map(素材名称=>({剧集:'投放书-九州-抖小',素材名称,消耗:12})),
    account:'A',tiers:['bid-1'],eligible:()=>({}),accepted:new Map()});
  assert.deepEqual(retopPlan.tasks.map(task=>task.book),['测试甲书']);
  assert.deepEqual(retopPlan.tasks[0].targets[0].names,retopNames);
  const creatorNames = ['谭善雪02-风声吹响了月亮-X喆01-0523-滚屏', '文海燕02-风声吹响了月亮-261112-滚屏'];
  const creatorPlan = planAutoFollow({hits:creatorNames.map(素材名称=>({剧集:'投放书-点众-抖小',素材名称,消耗:12})),
    account:'A',tiers:['bid-2','bid-3'],eligible:()=>({contextDigest:'fixture'}),accepted:new Map()});
  assert.deepEqual(creatorPlan.tasks.map(task=>task.book),['风声吹响了月亮']);
  for (const target of creatorPlan.tasks[0].targets) assert.deepEqual(target.names,creatorNames);
  assert.equal(followQueueBookTitle('谭善雪02-风声吹响了月亮',[{names:[creatorNames[0]]}]),'风声吹响了月亮');
  for (const [marker, book] of [['01-A姜','那年夏至梧桐雨'], ['A薇(奕)05','第一千把钥匙，他送给了女徒弟']]) {
    const staleBook = marker+'-'+book;
    const name = staleBook+'-X杉01-261102-图文';
    const parsed = planAutoFollow({hits:[{剧集:'投放书-点众-抖小',素材名称:name,消耗:12}],
      account:'A', tiers:['bid-2','bid-3'], eligible:()=>({}), accepted:new Map()});
    assert.deepEqual(parsed.tasks.map(task=>task.book),[book]);
    for (const target of parsed.tasks[0].targets) assert.deepEqual(target.names,[name]);
    assert.equal(followQueueBookTitle(staleBook,parsed.tasks[0].targets),book);
    assert.equal(materialBookTitle('top-'+staleBook+'-261102'),staleBook);
  }
  {
    const name = '02 00A婧-01-幼宁-X莎01-260812-解压AIGC';
    const staleBook = '02 00A婧-01-幼宁';
    const plan = planAutoFollow({hits:[{剧集:'幼宁-知乎-抖超小',素材名称:name,消耗:12}],
      account:'A',tiers:['bid-4'],eligible:()=>({}),accepted:new Map()});
    assert.deepEqual(plan.tasks.map(task=>task.book),['幼宁']);
    assert.deepEqual(plan.tasks[0].targets[0].names,[name]);
    assert.equal(followQueueBookTitle(staleBook,plan.tasks[0].targets),'幼宁');
    assert.equal(followQueueBookTitle(staleBook,[]),staleBook);
    assert.equal(materialBookTitle('top-'+staleBook+'-260812'),staleBook);
  }
  for (const [name,oldTitle,title] of [
    ['retop-宁愿她永远背对自己【改】-AIGC-261117','宁愿她永远背对自己【改】-AIGC','宁愿她永远背对自己'],
    ['retop-实名举报的代价-AIGC-261117-衍生','实名举报的代价-AIGC','实名举报的代价'],
    ['新-673-沪上太子爷偏爱东北小辣椒-261118','新-673-沪上太子爷偏爱东北小辣椒','沪上太子爷偏爱东北小辣椒'],
    ['A星-03-海风吹散最后一张合照-01-261120-解压AIGC-新','海风吹散最后一张合照-01','海风吹散最后一张合照'],
  ]) {
    assert.equal(materialBookTitle(name),title);
    assert.equal(followQueueBookTitle(oldTitle,[{names:[name]}]),title);
  }
  assert.equal(materialBookTitle('retop-我的-AIGC-生活-261117'),'我的-AIGC-生活');
  assert.equal(materialBookTitle('retop-《案卷-01》-261117'),'案卷-01');
  const newTitle = '我的头顶只会说是或不是';
  const staleTitleWithPrefix = '新-' + newTitle;
  const newMaterial = staleTitleWithPrefix + '-261118';
  assert.equal(materialBookTitle(newMaterial), newTitle);
  assert.equal(followQueueBookTitle(staleTitleWithPrefix, [{names:[newMaterial]}]), newTitle);
  assert.equal(followQueueBookTitle(staleTitleWithPrefix), staleTitleWithPrefix);
  assert.equal(materialBookTitle('top-' + newMaterial), staleTitleWithPrefix);
  const realTitle = '档案02-张三的故事';
  assert.equal(materialBookTitle('top-'+realTitle+'-261120'),realTitle);
  assert.equal(followQueueBookTitle(realTitle,[{names:['top-'+realTitle+'-261120']}]),realTitle);
  const aliasBook = '骨还父，肉还母';
  const aliasOldBook = 'A薇(奕)-' + aliasBook;
  const aliasName = aliasOldBook + '-X卓01-261117-图文-新';
  const aliasPlan = planAutoFollow({hits:[{剧集:'投放书-凤凰网-抖小',素材名称:aliasName,消耗:12}],
    account:'A',tiers:['bid-2','bid-3'],eligible:()=>({}),accepted:new Map()});
  assert.deepEqual(aliasPlan.tasks.map(task=>task.book),[aliasBook]);
  assert.deepEqual(aliasPlan.tasks[0].targets.map(target=>target.names),[[aliasName],[aliasName]]);
  assert.equal(followQueueBookTitle(aliasOldBook,aliasPlan.tasks[0].targets),aliasBook);
  assert.equal(followResultCopy({stage:'l1',reason:'平台无书',names:[aliasName]},aliasOldBook),'旧版书名解析有误');
  assert.equal(followQueueBookTitle(aliasOldBook,[]),aliasOldBook);
  assert.equal(materialBookTitle('top-'+aliasOldBook+'-261117'),aliasOldBook);
  const repotBook = '远山风雨终有情';
  const repotName = '161-repot-远山风雨终有情-261119';
  const staleRepotBook = '161-repot-远山风雨终有情';
  assert.equal(materialBookTitle('新-161-repot-远山风雨终有情-261119'),repotBook);
  assert.equal(materialBookTitle('top-测试-repot-书名-261120'),'测试-repot-书名');
  assert.equal(followQueueBookTitle(staleRepotBook),repotBook);
  const noBook = {status:'skipped',stage:'l1',reason:'平台无书'};
  assert.equal(followResultCopy(noBook,staleRepotBook),'旧版书名解析有误');
  assert.equal(followResultSummary([noBook,noBook],staleRepotBook),'旧版书名解析有误（2 档）');
  assert.equal(followResultCopy(noBook,repotBook),'已跳过');
  assert.equal(followQueueBookTitle('测试-repot-书名'),'测试-repot-书名');
  const repotPlan = planAutoFollow({hits:[{剧集:'远山风雨终-凤凰网-抖小',素材名称:repotName,消耗:12}],
    account:'A',tiers:['bid-2','bid-3'],eligible:()=>({contextDigest:'fixture'}),accepted:new Map()});
  assert.deepEqual(repotPlan.tasks.map(task=>task.book),[repotBook]);
  for (const target of repotPlan.tasks[0].targets) assert.deepEqual(target.names,[repotName]);
  assert.equal(plan.tasks[0].targets[0].names.length,1);
  const oldName = hits[0].素材名称;
  const known = new Map([[JSON.stringify(['A','bid-1','jz','测试甲书']),new Set([oldName])]]);
  const dedupPlan = {hits,account:'A',tiers:['bid-1'],eligible:()=>({}),accepted:known};
  assert.deepEqual(planAutoFollow(dedupPlan).tasks.map(task=>task.platform),['fh']);
  const newName = 'top-测试甲书-261122';
  const identifiedHits = [
    {...hits[0],素材id:'100'},
    {...hits[0],素材id:'100',素材名称:'top-测试甲书-261121',消耗:15},
    {...hits[0],素材id:'101',素材名称:newName,消耗:13},
    {...hits[0],素材id:'101',素材名称:'top-测试甲书-261122-副本',消耗:12},
  ];
  assert.deepEqual(planAutoFollow({...dedupPlan,hits:identifiedHits}).tasks[0].targets[0].names,[newName]);
  assert.deepEqual(planAutoFollow({...dedupPlan,tiers:['bid-1','bid-2']})
    .tasks[0].targets.map(target=>target.status),['skipped','queued']);

  const contract = {书名:' 《测试 Ａ》 ',账号:'A',槽位:'1234',槽位键:'B',命名码:'fixture',启动页面:'pages/fixture',启动参数:''};
  const query = {book:'测试 A',platform:'dz',account:'A',contextDigest:'digest'};
  const response = contracts => ({results:[{ok:true,contract:contracts,accSetContext:{executionDigest:'digest'}}]});
  assert.equal(followContract(response(contract),query).fields.slot,'B');
  assert.equal(l4ContractFields({...contract,槽位键:undefined},'dz').slot,'');
  assert.equal(l4ContractFields(contract,'jz').slot,'');
  assert.match(followContract(response([contract,{...contract,槽位键:'A'}]),query).reason,/无法唯一/);
  assert.match(followContract(response(contract),{...query,book:'测试'}).reason,/书籍身份待核对/);
  const titled = name => ({ ...contract, 书名:name });
  for (const name of ['《我的努力都没有白费_20261114》','我的努力都没有白费20261114','我的努力都没有白费－２０２６１１１４']) {
    assert.equal(followContract(response(titled(name)),{...query,book:'我的努力都没有白费'}).fields.slot,'B');
  }
  assert.match(followContract(response(titled('我的努力都没有白费_20261114番外')),{...query,book:'我的努力都没有白费'}).reason,/书籍身份待核对/);
  assert.match(followContract(response(titled('别的书_20261114')),{...query,book:'我的努力都没有白费'}).reason,/书籍身份待核对/);
  assert.match(followContract(response({...titled('我的努力都没有白费_20261114'),书籍id:'456'}),
    {...query,book:'我的努力都没有白费',bookId:'123'}).reason,/书籍身份待核对/);

  assert.match(followContract(response({...contract,启动页面:''}),query).reason,/缺启动/);
  assert.match(followContract(response(contract),{...query,contextDigest:'other'}).reason,/配置与预检不一致/);
  assert.equal(followContract(response({...contract,书籍id:'123'}),{...query,book:'不同书名',bookId:'123'}).fields.slot,'B');
  let now=1000;
  const calls=[];
  const filename=path.join(root,'queue.json');
  const options={
    now:()=>now,
    configured:()=>true,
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
  const legacyDuplicateFile=path.join(root,'legacy-duplicate.json');
  const duplicateTarget={tier:'bid-1',status:'skipped',reason:'本档已有提交或待核对记录',names:[]};
  fs.writeFileSync(legacyDuplicateFile,JSON.stringify({ ...initialPlan,status:'finished',tasks:[
    {...initialPlan.tasks[0],targets:[duplicateTarget]},
    {...initialPlan.tasks[1],targets:[{...duplicateTarget,runId:'fixture-run',reason:'平台无书'}]},
  ] }));
  assert.deepEqual(openAutoFollow(legacyDuplicateFile,options).view().tasks.map(task=>task.platform),['fh']);
  const migrated=openAutoFollow(legacyDuplicateFile,options);
  const migratedPlan=planAutoFollow({hits,account:'A',tiers:['bid-3'],eligible:()=>({}),accepted:new Map(),
    missingBookKeys:migrated.view().missingBookKeys});
  assert.deepEqual(migratedPlan.tasks.map(t=>t.platform),['jz']);
  migrated.start(initialPlan);
  assert.deepEqual(migrated.view().tasks.map(t=>t.platform),['jz']);
  assert.deepEqual(openAutoFollow(legacyDuplicateFile,options).view().missingBookKeys,[JSON.stringify(['A','fh',initialPlan.tasks[1].book])]);
  const preflightFile=path.join(root,'preflight.json');
  fs.writeFileSync(preflightFile,JSON.stringify({ ...initialPlan,status:'running',nextAt:0 }));
  let dispatches=0;
  const preflightOptions={...options,configured:(_account,tier,platform)=>tier!=='bid-2' || platform!=='九州',
    execute:async()=>{ dispatches++; return {status:'failed',reason:'fixture'}; }};
  const legacyState=JSON.parse(fs.readFileSync(preflightFile,'utf8'));
  delete legacyState.tiers;
  delete legacyState.intervalSeconds;
  fs.writeFileSync(preflightFile,JSON.stringify(legacyState));
  const preflight=openAutoFollow(preflightFile,preflightOptions);
  assert.equal(preflight.view().intervalSeconds,120);
  await preflight.tick();
  assert.equal(dispatches,0);
  assert.deepEqual(preflight.view().tasks[0].targets.map(target=>target.status),['skipped','skipped']);
  assert.equal(preflight.view().tasks[1].targets[0].status,'queued');

  let noBookCalls=0;
  const emptyQueue=openAutoFollow(path.join(root,'empty-book.json'),{...options,execute:async(_account,_task,_target,stage)=>{
    noBookCalls++; stage('l1'); return {status:'failed',reason:'内容库无此书'};
  }});
  emptyQueue.start(initialPlan);
  await emptyQueue.tick();
  assert.equal(noBookCalls,1);
  assert.deepEqual(emptyQueue.view().tasks[0].targets.map(t=>t.reason),['平台无书','平台无书']);
  const otherPlatform={...hits[0],剧集:'投放书-凤凰网-抖小'};
  for (const forRefresh of [true,false]) {
    const filtered=planAutoFollow({hits:[hits[0],otherPlatform],account:'A',tiers:['bid-3'],eligible:()=>({}),
      accepted:new Map(),missingBookKeys:emptyQueue.view().missingBookKeys,forRefresh});
    assert.deepEqual(filtered.tasks.map(t=>t.platform),['fh']);
  }
  const projectFile=path.join(root,'project-miss.json');
  const projectQueue=openAutoFollow(projectFile,{...options,execute:async(_account,_task,target,stage)=>{
    stage('projects',[target.names[0]]);
    return {status:'failed',reason:NO_APPEND_PROJECT};
  }});
  projectQueue.start(initialPlan);
  await projectQueue.tick();
  const projectState=projectQueue.view();
  assert.throws(()=>projectQueue.retry(projectState.id,projectState.tasks[0].targets[0].runId),/未找到同书可追加/);
  delete projectState.blockedMaterialKeys;
  projectState.status='finished';
  fs.writeFileSync(projectFile,JSON.stringify(projectState));
  const projectReload=openAutoFollow(projectFile,options);
  for (const forRefresh of [false,true]) {
    const params={account:'A',tiers:['bid-1'],accepted:new Map(),eligible:()=>({}),forRefresh,
      blockedMaterialKeys:projectReload.view().blockedMaterialKeys};
    assert.equal(planAutoFollow({...params,hits:[hits[0]]}).tasks.length,0);
    assert.equal(planAutoFollow({...params,tiers:['bid-2'],hits:[hits[0]]}).tasks.length,1);
    assert.deepEqual(planAutoFollow({...params,hits:[hits[0],{...hits[0],素材名称:newName}]}).tasks[0].targets[0].names,[newName]);
  }
  assert.throws(()=>projectReload.start(initialPlan),/没有可执行/);
  const nextPlan=planAutoFollow({account:'A',tiers:['bid-1'],eligible:()=>({}),accepted:new Map(),
    hits:[{...hits[0],素材名称:newName,素材id:'901'}]});
  projectReload.start(nextPlan);
  assert.deepEqual(openAutoFollow(projectFile,options).view().blockedMaterialKeys,projectReload.view().blockedMaterialKeys);
  const seen=openAutoFollow(projectFile,options).view().admittedRecordKeys;
  for (const forRefresh of [true,false]) {
    const check=hits=>planAutoFollow({account:'A',tiers:['bid-3'],eligible:()=>({}),accepted:new Map(),admittedRecordKeys:seen,hits,forRefresh});
    assert.equal(check([{...hits[0],素材id:'901',素材名称:newName+'-改名',消耗:1}]).tasks.length,0);
    assert.equal(check([{...hits[0],素材id:'902',素材名称:newName}]).tasks.length,1);
    assert.equal(check([{...hits[0],素材名称:newName}]).tasks.length,0);
    assert.equal(check([hits[0]]).tasks.length,0);
  }
  const rotatedInputs={account:'A',tiers:['bid-3'],poolSince:{'bid-3':1000},eligible:()=>({}),accepted:new Map(),
    hits:[hits[0]],admittedRecordKeys:seen,blockedMaterialKeys:projectReload.view().blockedMaterialKeys};
  const rotatedPlan=planAutoFollow(rotatedInputs);
  assert.equal(rotatedPlan.tasks.length,1);
  const rotatedQueue=openAutoFollow(path.join(root,'rotated.json'),options);
  rotatedQueue.start(rotatedPlan);
  assert.equal(planAutoFollow({...rotatedInputs,admittedRecordKeys:rotatedQueue.view().admittedRecordKeys}).tasks.length,0);
  const missesFile=path.join(root,'misses.json');
  const materialFile=path.join(root,'l8-material-checks.json');
  fs.writeFileSync(materialFile,JSON.stringify([exactMiss]));
  const misses=openAutoFollow(missesFile,{...options,execute:async(_account,_task,target,stage)=>{
    dispatches++;
    if (target.tier==='bid-2') {stage('l1'); return {status:'failed',reason:'内容库无此书'};}
    return {status:'failed',reason:'创意云未找到本书的跟投素材'};
  }});
  misses.start(initialPlan);
  await misses.tick();
  assert.equal(dispatches,0);
  assert.equal(misses.view().tasks[0].targets[0].status,'skipped');
  await misses.tick();
  assert.equal(misses.view().tasks[0].targets[1].reason,'平台无书');
  await misses.tick();
  const beforeTest=now;
  now=misses.view().nextAt;
  await misses.tick();
  assert.equal(misses.view().tasks[1].targets[0].status,'failed');
  now=beforeTest;
  fs.rmSync(materialFile);
  queue.start(plan);
  assert.throws(()=>queue.start(plan),/已有/);
  await queue.tick();
  assert.deepEqual(queue.view().tasks[0].targets.map(target=>target.status),['failed','queued']);
  now=queue.view().nextAt;
  await queue.tick();
  assert.deepEqual(queue.view().tasks[0].targets.map(target=>target.status),['failed','accepted']);
  // 计划书 3 状态词契约：总表＝排队中/生成参数中/提交中/已跟投/部分成功/跳过/失败/待核对；单档结果行例句原词
  assert.equal(followBookStatus(queue.view().tasks[0]),'部分成功');
  assert.equal(followTargetResult({tier:'bid-1',status:'accepted',taskId:'3662727'}),'bid-1 · 创量已受理 · 任务 3662727');
  assert.equal(followTargetResult({tier:'bid-2',status:'failed',stage:'materials',reason:'创意云未找到本书的跟投素材'}),
    'bid-2 · 素材核验失败 · 创意云未找到本书的跟投素材');
  assert.equal(followTargetStatus({status:'running',stage:'l1'}),'生成参数中');
  assert.equal(followTargetStatus({status:'running',stage:'submit'}),'提交中');
  const book = targets => followBookStatus({targets});
  assert.equal(book([{status:'accepted'},{status:'accepted'}]),'已跟投');
  assert.equal(book([{status:'accepted'},{status:'queued'}]),'排队中');
  assert.equal(book([{status:'skipped'},{status:'failed',stage:'materials'}]),'跳过');   // 两档都无可用素材 → 跳过这本
  assert.equal(book([{status:'failed',stage:'materials'},{status:'failed',stage:'materials'}]),'跳过');
  assert.equal(book([{status:'queued'},{status:'skipped'}]),'排队中');
  assert.equal(book([{status:'review'}]),'待核对');
  assert.equal(book([{status:'failed',stage:'l1'}]),'失败');
  assert.equal(book([{status:'running',stage:'submit'}]),'提交中');
  const nextAt=queue.view().nextAt;
  assert.equal(nextAt,127000);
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
  assert.equal(calls.length,3);
  now=resumed.view().nextAt-1;
  await resumed.tick();
  assert.equal(calls.length,3);
  now++;
  await resumed.tick();
  assert.equal(calls.length,4);
  await resumed.tick();
  assert.equal(resumed.view().status,'finished');

  // 结束按钮在第一档派发过程中点击，重载后还须按原间隔完成同书第二档。
  const stopFile = path.join(root,'finish-selected-bids.json');
  const dispatchedTiers = [];
  let releaseFirst, reviewResult;
  const stopOptions = {...options, reconcile:()=>reviewResult, execute:async(_acc,task,target)=>{
    dispatchedTiers.push([task.book,target.tier]);
    if (dispatchedTiers.length === 1) {
      await new Promise(resolve=>{releaseFirst=resolve;});
      return {status:'accepted',at:now};
    }
    return {status:'review',at:now};
  }};
  const stopping = openAutoFollow(stopFile,stopOptions);
  stopping.start(plan);
  const firstBid = stopping.tick();
  assert.equal(stopping.control('stop').status,'stopping');
  releaseFirst();
  await firstBid;
  const reloadedStop = openAutoFollow(stopFile,{...stopOptions,
    readUpdate:()=>assert.fail('收尾期间不能切换素材'),collect:()=>assert.fail('收尾期间不能采集')});
  const deadline = reloadedStop.view().nextAt;
  now=deadline-1;
  await reloadedStop.tick();
  assert.equal(dispatchedTiers.length,1);
  now=deadline;
  await reloadedStop.tick();
  assert.deepEqual(dispatchedTiers,plan.tasks[0].targets.map(t=>[plan.tasks[0].book,t.tier]));
  assert.equal(reloadedStop.view().status,'stopped');
  assert.equal(reloadedStop.view().tasks[0].targets[1].status,'review');
  const legacyStop={...reloadedStop.view(),status:'stopping'};
  fs.writeFileSync(stopFile,JSON.stringify(legacyStop));
  const restoredStop=openAutoFollow(stopFile,stopOptions);
  await restoredStop.tick();
  assert.equal(restoredStop.view().status,'stopped');
  reviewResult={status:'accepted',at:now};
  now+=30000;
  await restoredStop.tick();
  assert.equal(restoredStop.view().tasks[0].targets[1].status,'accepted');
  assert.equal(dispatchedTiers.length,2);
  assert(restoredStop.view().tasks[1].targets.every(t=>t.status==='skipped'));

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
  assert.throws(()=>recovered.start(plan),/没有可执行/);
  recovered.start(nextPlan);
  assert.equal(recovered.view().reviewHolds.length,1);
  // Exercise the production Panel handoff and the existing L4 candidate loop with inert endpoints.
  const panel = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
  const section = (start, end, source = panel) => {
    const first = source.indexOf(start), last = source.indexOf(end, first);
    assert(first >= 0 && last > first);
    return source.slice(first, last);
  };
  const intervalOptions = {hits,account:'A',tiers:['bid-1','bid-2'],eligible:()=>({contextDigest:'fixture'}),accepted:new Map()};
  const customFile = path.join(root,'custom-interval.json');
  let customNow = 1_000_000, submissions = 0;
  const customOptions = {...options, now:()=>customNow, execute:async () => {
    submissions++;
    return submissions === 1 ? {status:'failed',at:customNow} : {status:'accepted',at:customNow};
  }};
  const intervalQueue = openAutoFollow(customFile,customOptions);
  const bQueue = openAutoFollow(path.join(root,'b-queue.json'),customOptions);
  const intervalFixture = {
    l8Accounts:['A','B'], l8Queues:{get:account=>account==='B' ? bQueue : intervalFixture.L8_AUTO},
    receiptBook, l8Appends:{rows:()=>[]}, L8_AUTO:intervalQueue, l8AutoEnabled:()=>true, DEFAULT_FOLLOW_INTERVAL_SECONDS:120,
    path, PROJECT_ROOT:root, fs:{existsSync:()=>false}, readL8Snapshot:()=>({ok:true,hits}), candidates:{fresh:()=>({ok:true,hits})},
    l8FollowContext:intervalOptions.eligible, planAutoFollow,
    send:(res,status,data)=>{res.reply={status,data:JSON.parse(data)};}, MIME:{'.json':'application/json'},
  };
  vm.createContext(intervalFixture);
  const handler=section("  if (url.pathname === '/api/l8/auto-follow') {","  if (req.method === 'POST' && url.pathname === '/api/l8/run')");
  const planSection=section('const poolCutoversFile =', 'async function l8FollowPost(');
  vm.runInContext(planSection+section('function l8FollowResult(', 'async function executeL8Follow(')+
    'globalThis.handle=(req,res,url)=>{'+handler+'}',intervalFixture);
  // Exercise the legacy plan fixtures separately from the media-account integration suite.
  intervalFixture.planForSelectedPool=intervalFixture.l8FollowPlan;
  const intervalRequest = (body,account) => {
    const url = new URL('http://fixture/api/l8/auto-follow');
    if (account) url.searchParams.set('acc',account);
    const res = {};
    if (!body) {
      intervalFixture.handle({method:'GET'},res,url);
    } else {
      const listeners = {};
      intervalFixture.handle({method:'POST',headers:{'content-type':'application/json'},on:(event,fn)=>{listeners[event]=fn;}},res,url);
      listeners.data(JSON.stringify({tiers:intervalOptions.tiers,...body}));
      listeners.end();
    }
    return res.reply;
  };
  assert.equal(intervalRequest().data.intervalSeconds,120);
  const bPreview=intervalRequest({action:'preview',intervalSeconds:45},'B').data.plan;
  assert.equal(bPreview.account,'B');
  assert.equal(intervalRequest({action:'start',intervalSeconds:45,token:bPreview.token,confirmReal:true},'B').data.state.account,'B');
  assert.equal(intervalQueue.view(),null);
  assert.equal(intervalRequest(null,'C').status,403);
  for (const intervalSeconds of [null,0,-1,1.5,'45',86401]) {
    assert.match(intervalRequest({action:'preview',intervalSeconds}).data.error,/1 到 86400 秒/);
  }
  for (const intervalSeconds of [1,86400]) {
    assert.equal(intervalRequest({action:'preview',intervalSeconds}).data.plan.intervalSeconds,intervalSeconds);
  }
  const preview=intervalRequest({action:'preview',intervalSeconds:45}).data.plan;
  assert.equal(preview.intervalSeconds,45);
  assert.equal(intervalRequest().data.intervalSeconds,120);
  const start={action:'start',token:preview.token,confirmReal:true};
  assert.equal(intervalRequest({...start,intervalSeconds:46}).status,400);
  assert.equal(intervalQueue.view(),null);
  assert.equal(intervalRequest({...start,intervalSeconds:45}).data.state.intervalSeconds,45);
  await intervalQueue.tick();
  assert.equal(intervalQueue.view().nextAt,customNow+5000);
  customNow+=5000;
  await intervalQueue.tick();
  assert.equal(intervalQueue.view().nextAt,customNow+45000);
  assert.equal(intervalRequest({action:'pause'}).data.state.intervalSeconds,45);
  const customReloaded=openAutoFollow(customFile,customOptions);
  assert.equal(customReloaded.view().intervalSeconds,45);
  customReloaded.control('continue');
  customNow+=44999;
  await customReloaded.tick();
  assert.equal(submissions,2);
  customNow++;
  await customReloaded.tick();
  assert.equal(submissions,3);
  customReloaded.control('stop');
  intervalFixture.L8_AUTO=openAutoFollow(customFile,customOptions);
  assert.equal(intervalRequest().data.intervalSeconds,45);
  const receipt = {status:'settled',clientRunId:'l8-l4-earlier',input:{opt:{acc:'A',accSet:'bid-1'},row:{
    book:'测试甲书_20261114',platform:'jz',l8Follow:{book:'测试甲书',platform:'jz'},matNames:[' '+oldName+' '],
  }},result:{submitState:{status:'accepted',taskId:'1'}}};
  intervalFixture.fs={existsSync:()=>true,readdirSync:()=>['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.json']};
  intervalFixture.L4_RECOVERY={read:()=>receipt};
  intervalFixture.L8_AUTO={view:()=>null};
  const filteredPreview=intervalRequest({action:'preview',intervalSeconds:45}).data.plan;
  assert.deepEqual(filteredPreview.tasks.map(task=>task.platform),['fh','jz']);
  const rankedHits = [...hits,...['丙','丁'].map((suffix,i)=>({...hits[0],素材名称:'top-测试'+suffix+'书-261120',消耗:7-i}))];
  const rankedSnapshot = {ok:true,hits:rankedHits};
  assert.deepEqual(intervalFixture.l8FollowPlan(intervalOptions.tiers,rankedSnapshot,45).tasks.map(t=>t.book),
    ['测试乙书','测试丙书','测试丁书']);
  assert.deepEqual(intervalFixture.l8FollowPlan(intervalOptions.tiers,rankedSnapshot,45,{excludeRoundAttempts:true}).tasks.map(t=>t.book),
    ['测试乙书','测试丙书','测试丁书','测试甲书']);
  const oldAndNew={ok:true,hits:[hits[0],{...hits[0],素材名称:newName}]};
  const newOnly=intervalFixture.l8FollowPlan(intervalOptions.tiers,oldAndNew,45);
  assert.deepEqual(newOnly.tasks[0].targets.map(target=>target.names),[[oldName,newName],[oldName,newName]]);
  intervalFixture.L8_AUTO={view:()=>({account:'A',tasks:[{book:'测试甲书',platform:'jz',targets:[
    {tier:'bid-1',status:'accepted',runId:'earlier',names:[oldName]},
    {tier:'bid-2',status:'queued',names:[oldName]},
  ]}]})};
  const sameRound=intervalFixture.l8FollowPlan(intervalOptions.tiers,{ok:true,hits},45,{excludeRoundAttempts:true});
  assert.deepEqual(sameRound.tasks.find(task=>task.platform==='jz').targets.map(target=>target.names),[[],[oldName]]);
  intervalFixture.fs={existsSync:()=>false};

  const seenNames=Array.from({length:20},(_,i)=>`top-测试甲书-261121-${i}`);
  const availableNames=[...seenNames,'top-测试甲书-261121-20'];
  intervalFixture.L8_AUTO={view:()=>({account:'A',tasks:[{book:'测试甲书',platform:'jz',targets:[
    {tier:'bid-1',status:'failed',names:seenNames},
  ]}]})};
  const replayPlan=intervalFixture.l8FollowPlan(['bid-1'],{ok:true,hits:availableNames.map((素材名称,i)=>({
    素材名称,剧集:'投放书-九州-抖小',消耗:40-i,
  }))},45,{excludeRoundAttempts:true});
  assert.deepEqual(replayPlan.tasks[0].targets[0].names,[availableNames.at(-1)]);

  const holdPlan=planAutoFollow({...intervalOptions,tiers:['bid-1'],hits:[hits[0]],intervalSeconds:45});
  let settled=false;
  const holdQueue=openAutoFollow(path.join(root,'review-interval.json'),{
    ...customOptions,readUpdate:()=>null,
    execute:async()=>({status:'review',at:customNow}),
    reconcile:()=>settled ? {status:'accepted',at:customNow} : null,
  });
  holdQueue.start(holdPlan);
  await holdQueue.tick();
  assert.equal(holdQueue.view().nextAt,customNow+45000);
  await holdQueue.tick();
  holdQueue.control('stop');
  holdQueue.start(planAutoFollow({...intervalOptions,intervalSeconds:10}));
  customNow+=45000;
  settled=true;
  await holdQueue.tick();
  assert.equal(holdQueue.view().nextAt,customNow+45000);
  assert.equal(holdQueue.view().reviewHolds.length,0);

  const context = { executionDigest:'fixture', digest:'l1-fixture', libIn:false };
  const entry = { plats:{ 七猫:{ idAnchor:'fixture' } }, libIn:false, sysCred:{ cl:{ account:'fixture', password:'fixture' } }, clTpl:{ 七猫:'fixture' } };
  entry.templateBindings=Object.fromEntries(['七猫','宜阅','凤凰网'].map(p=>[p,{route:'zy',strategyId:'1'}]));
  entry.pool=[{id:'1'}];
  const conflict = { ledger:'conflict', exitCode:6, saveState:'not-sent', saveStage:'direct-submit', submitState:{ reason:'unique-rejected' } };
  const accepted = { submitState:{ status:'accepted', taskId:'123' } };
  const exhausted = { error:'combo-exit4', note:'冲突占用项目 ID：456、789' };
  const uncertain = { timeout:true, submitState:{ status:'unknown' } };
  const routes = [];
  let attempts = 0, outcomes = [], returnedContext = context;
  const followBook = '那场未预设的爱';
  const contractBook = followBook + '_20261121';
  const makeNamingCode = (title, platformName) => `【T测试-B${ncBook(title)}-P${platformName}-PF测试-E抖小-FG42】`;
  let returnedContract;
  const fixture = {
    checkFollowMaterial:(_api,scope,book,name,matKind)=>fixture.l8FollowPost('/api/l4/mat-check',{...scope,l8FollowBook:book,name,matKind}),
    materialNameMatches,
    path,PROJECT_ROOT:root,fs:{existsSync:()=>false},
    withAccountWork:async(_a,_k,fn)=>fn(),assertExecutionContext:()=>{},selectedSession:async()=>({ok:true,port:1}),
    l8ProjectApi:async()=>({query:async()=>({list:[],total_count:0})}),findFollowProjects:async()=>[], l8Appends:{rows:()=>[]},
    receiptBook, ncBook, L1_PLATS:{qm:{name:'七猫'},yy:{name:'宜阅'},fh:{name:'凤凰网'}},
    followContract, followMaterialBook, bSetOf:()=>entry, accSetConfiguredPlatforms:()=>['七猫','宜阅','凤凰网'], makeRunContext:()=>({ public:context }),
    l4Run:async(_row,opt)=>opt.preflightOnly?{ok:true}:outcomes[attempts++],
    l4TakePort:async()=>1234, l4Busy:new Set(), l4PortLeases:new Map(), releaseLease:()=>{}, l4ArmIdle:()=>{},
    l8FollowPost:async (route, body) => {
      routes.push(route);
      if (route === '/api/l4/mat-check') return { ok:true, found:true, entry:{ material_id:42, material_name:body.name } };
      if (route === '/api/jz1') return { results:[{ ok:true, accSetContext:returnedContext,
        contract:returnedContract || { 书名:'夹具书', 命名码:makeNamingCode('夹具书','七猫'), 启动页面:'pages/fixture', 启动参数:'book=42' } }] };
      assert.equal(route, '/api/l4');
      assert.equal(body.autoSubmit, true);
      assert.equal(body.clientRunId, 'l8-l4-fixture');
      const validation = fixture.validateL4(body.row);
      if (!validation.ok) return validation;
      if (body.row.platform === 'yy') {
        assert.equal(validation.v.book,contractBook);
        assert.equal(validation.v.l8Follow.book,followBook);
      }
      return fixture.runL4(validation.v, body);
    },
  };
  vm.createContext(fixture);
  vm.runInContext([
    section('const L4_NC_RE =', 'let l4Chain ='),
    section('const l4PlatName =', 'async function l4Run('),
    section('async function l4RunGatedOnce(', '// Recovery permissions'),
    section('function l8FollowContext(', 'function l8FollowPlan('),
    section('function l8FollowResult(', 'const candidateFile ='),
    'globalThis.validateL4 = l4Validate; globalThis.runL4 = l4RunGatedOnce; globalThis.runFollow = executeL8Follow; globalThis.checkTier = l8FollowContext; globalThis.readUpdate = readL8FollowUpdate;',
  ].join('\n'), fixture);
  const executeFollow = fixture.runFollow;
  const legacyResult = await executeFollow('A',{book:'夹具书'},{names:['top-夹具书-261120']},()=>{});
  assert.equal(legacyResult.status,'skipped');
  assert.match(legacyResult.reason,/C 大队/);
  assert.equal(routes.length,0);
  fixture.runFollow = (account,task,target,stage) => executeFollow(account,task,{...target,dadui:'3'},stage);
  const runFollow = () => fixture.runFollow('A', {book:'夹具书',platform:'qm',platformName:'七猫'},
    {tier:'bid-2',contextDigest:'fixture',names:['新-retop-夹具书-261120'],runId:'fixture'}, ()=>{});
  const staleTitle = await fixture.runFollow('A', {book:'新-retop-夹具书',platform:'qm',platformName:'七猫'},
    {tier:'bid-2',contextDigest:'fixture',names:['新-retop-夹具书-261120'],runId:'fixture'}, ()=>{});
  assert.equal(staleTitle.status,'skipped');
  assert.match(staleTitle.reason,/重新预览/);
  assert.equal(routes.length,0);
  for (const libIn of [true, undefined]) {
    entry.libIn=libIn;
    assert.match(fixture.checkTier('A','bid-2','七猫').reason,/需要入库/);
    assert.equal((await runFollow()).status,'failed');
    assert.equal(routes.length,0);
  }
  entry.libIn=false;
  {
    const originalClient=fixture.l8ProjectApi, originalCheck=fixture.checkFollowMaterial;
    let opened=0, checked=0, listed=0;
    const api={query:async()=>({list:[],total_count:0})};
    fixture.l8ProjectApi=async()=>{opened++;return api;};
    fixture.checkFollowMaterial=async(client,_scope,_book,name)=>{
      assert.equal(client,api);
      return {ok:true,found:true,entry:{material_name:name,material_id:++checked}};
    };
    const originalFind=fixture.findFollowProjects;
    fixture.findFollowProjects=async query=>{assert.equal(query,api.query);listed++;return [];};
    try {
      returnedContext={...context,libIn:true};
      await fixture.runFollow('A',{book:'夹具书',platform:'qm',platformName:'七猫'},
        {tier:'bid-2',contextDigest:'fixture',names:Array.from({length:20},(_,i)=>'top-夹具书-261120-'+i),runId:'fixture'},()=>{});
      assert.deepEqual([opened,checked,listed],[1,20,1]);
      assert.deepEqual(routes.splice(0),['/api/jz1']);
    } finally {
      fixture.l8ProjectApi=originalClient;fixture.checkFollowMaterial=originalCheck;fixture.findFollowProjects=originalFind;
    }
  }
  returnedContext={...context,libIn:true};
  assert.equal((await runFollow()).status,'failed');
  assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1']);
  returnedContext=context;
  for (const [results,status] of [[[conflict,accepted],'accepted'],[[conflict,exhausted],'failed'],[[conflict,uncertain],'review']]) {
    attempts=0;outcomes=results;
    const result=await runFollow();
    assert.equal(result.status,status);
    assert.equal(attempts,results.length);
    assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1','/api/l4']);
    if (status==='failed') assert.match(result.reason,/456、789/);
  }
  {
    const name='top-夹具书-261120';
    const originalCheck=fixture.checkFollowMaterial, originalPost=fixture.l8FollowPost;
    const ids=['42','43'];
    const entries=ids.map(id=>({material_type:'carousel',material_id:Number(id),material_name:name}));
    fixture.checkFollowMaterial=async (_api,_scope,_book,_name,_kind,follow)=>{
      assert.equal(follow,true);
      return {ok:true,found:true,entry:entries[0],entries};
    };
    let sent=false;
    fixture.l8FollowPost=async (route,body)=>{
      if (route!=='/api/l4') return originalPost(route,body);
      assert.deepEqual(Array.from(body.row.matIds),[42,43]);
      assert.deepEqual(Array.from(body.row.matNames),[name,name]);
      sent=true;
      return accepted;
    };
    try {
      await fixture.runFollow('A',{book:'夹具书',platform:'qm',platformName:'七猫',kinds:{[name]:'carousel'}},
        {tier:'bid-2',contextDigest:'fixture',names:[name],recordIds:{[name]:'7705266450977669147'},runId:'fixture'},()=>{});
      assert(sent);
      routes.splice(0);
    } finally { fixture.checkFollowMaterial=originalCheck;fixture.l8FollowPost=originalPost; }
  }
  {
    const before={post:fixture.l8FollowPost,find:fixture.findFollowProjects,pool:entry.pool};
    Object.assign(fixture,{mediaIds,selectedPool,covers,liveMediaFacts:()=>()=>[]});
    entry.pool=[{id:'101'},{id:'102'}];
    let reached=false;
    fixture.findFollowProjects=async (_query,options)=>{
      assert.deepEqual(Array.from(options.advertisers),['102']);return [];
    };
    fixture.l8FollowPost=async (route,body)=>{
      if(route!=='/api/l4')return before.post(route,body);
      const checked=fixture.validateL4(body.row);
      assert.deepEqual(Array.from(checked.v.l8Follow.advertiserIds),['102']);
      reached=true;return accepted;
    };
    try {
      const r=await fixture.runFollow('A',{book:'夹具书',platform:'qm',platformName:'七猫'},
        {tier:'bid-2',contextDigest:'fixture',names:['新-retop-夹具书-261120'],runId:'fixture',
          mediaMode:'launch',advertiserIds:['102']},()=>{});
      assert.equal(r.status,'accepted');assert(reached);
    } finally {fixture.l8FollowPost=before.post;fixture.findFollowProjects=before.find;entry.pool=before.pool;routes.splice(0);}
  }
  // Exercise the existing-project branch through the Panel executor with inert page controls.
  const legacy={book:'夹具，书名有截',nc:makeNamingCode('夹具，书名有截断','七猫'),matNames:['top-夹具，书名有截断-261121']};
  assert.equal(receiptBook(legacy),'夹具，书名有截断');
  assert.equal(receiptBook({...legacy,nc:makeNamingCode('另一书','七猫')}),legacy.book);
  assert.equal(receiptBook({...legacy,matNames:[...legacy.matNames,'top-另一本-261121']}),legacy.book);
  const oldPost=fixture.l8FollowPost, oldFind=fixture.findFollowProjects;
  const testJournal=appendJournal(path.join(root,'project-appends'));
  const baseRow={project_name:makeNamingCode('夹具书','七猫'),advertiser_id:'1',status_first:'PROJECT_STATUS_ENABLE',delivery_medium:'BYTE_APP'};
  const projectList=[
    {...baseRow,project_id:'7710000000000000001',product_id:'81'},
    {...baseRow,project_id:'7710000000000000002',product_id:'82'},
    {...baseRow,project_id:'7710000000000000003',product_id:'82',status_first:'PROJECT_STATUS_DISABLE'},
    {...baseRow,project_id:'7710000000000000004',product_id:'82',advertiser_id:'2'},
    {...baseRow,project_id:'7710000000000000005',product_id:'82',project_name:makeNamingCode('夹具书外传','七猫')},
  ];
  let refuse=false;
  let clicks=0, loseReply=false;
  Object.assign(fixture,{findFollowProjects,appendFollowMaterials,
    selectedSession:async platform=>{assert.equal(platform,'创量');return {ok:true,port:1};},l8Appends:testJournal,
    l8ProjectApi:async()=>({
      strategy:async()=>({configAreaData:{advertiserId:'91'}}),
      query:async()=>({list:projectList,total_count:projectList.length}),
      removeDisabled:async rows=>{
        assert.deepEqual(Array.from(rows,row=>row.project_id),[projectList[2].project_id]);
        projectList[2].status_first='PROJECT_STATUS_DELETE';
      },
      submit:async body=>{
        clicks++;
        assert.equal(body.ebp_advertiser_id,'91');
        assert.deepEqual(body.groups.map(g=>g.project_ids),[[projectList[0].project_id],[projectList[1].project_id]]);
        assert(body.groups.every(g=>g.carousel_materials[0].material_id==='42'));
        if (loseReply) throw Error('模拟受理后断线');
        if (refuse) throw Object.assign(Error('创量未受理重复素材'),{rejected:true});
        return {task_id:'123'};
      },
    }),
    l8FollowPost:async(route,body)=>{
      assert.equal(route,'/api/l4/mat-check');
      assert.equal(body.matKind,'carousel');
      return {ok:true,found:true,entry:{material_type:'carousel',material_id:42,material_name:body.name,poster_url:'fixture'}};
    },
  });
  const asset='新-retop-夹具书-261120';
  const appendRun=()=>fixture.runFollow('A',{book:'夹具书',platform:'qm',platformName:'七猫',kinds:{[asset]:'carousel'}},
    {tier:'bid-2',names:[asset],runId:randomUUID(),contextDigest:'fixture'},()=>{});
  loseReply=true;
  assert.equal((await appendRun()).status,'review');
  assert.equal(testJournal.rows()[0].status,'review');
  assert.equal((await appendRun()).status,'skipped');
  assert.equal(clicks,1);
  loseReply=false;
  fixture.l8Appends=appendJournal(path.join(root,'other-appends'));
  assert.equal((await appendRun()).status,'accepted');
  assert.equal(clicks,2);
  refuse=true;
  const duplicate=await appendRun();
  assert.equal(duplicate.status,'failed');
  assert.equal(duplicate.reason,'创量未受理重复素材');
  assert.equal(clicks,3);
  projectList[0].status_first='PROJECT_STATUS_DELETE';
  projectList[1].status_first='PROJECT_STATUS_DELETE';
  projectList[2].status_first='PROJECT_STATUS_DISABLE';
  assert.match((await appendRun()).reason,/已删除 1 个未启用项目，本档无启用项目/);
  assert.equal(clicks,3);
  const video=appendPayload(projectList.slice(0,2),[{material_type:'video',material_id:'42',material_name:'v',
    file_uri:'fixture',file_md5:'fixture'}],'91');
  assert(video.groups.every(g=>g.video_materials[0].material_id==='42' && !g.carousel_materials.length));
  await assert.rejects(()=>findFollowProjects(async()=>({list:[],total_count:1}),{
    book:'夹具书',platformName:'七猫',advertisers:['1'],day:'2026-11-21'}),/分页数量/);
  fixture.l8FollowPost=oldPost;
  fixture.findFollowProjects=oldFind;
  entry.plats.宜阅 = entry.plats.七猫;
  entry.clTpl.宜阅 = entry.clTpl.七猫;
  const runYiyue = () => fixture.runFollow('A', {book:followBook,platform:'yy',platformName:'宜阅'},
    {tier:'bid-2',contextDigest:'fixture',names:[`top-${followBook}-261120`],runId:'fixture'}, ()=>{});
  returnedContract = {书名:contractBook,命名码:makeNamingCode(contractBook,'宜阅'),启动页面:'pages/fixture',启动参数:'book=42'};
  assert.equal(ncBook(contractBook),followBook+'_');
  attempts=0;outcomes=[accepted];
  assert.equal((await runYiyue()).status,'accepted');
  assert.equal(attempts,1);
  assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1','/api/l4']);
  returnedContract = {...returnedContract,命名码:makeNamingCode(followBook,'宜阅')};
  assert.match((await runYiyue()).reason,/防贴错命名码/);
  assert.equal(attempts,1);
  assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1','/api/l4']);
  returnedContract = {...returnedContract,书名:'别的书_20261121'};
  assert.match((await runYiyue()).reason,/书籍身份待核对/);
  assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1']);

  entry.plats.凤凰网 = entry.plats.七猫;
  entry.clTpl.凤凰网 = entry.clTpl.七猫;
  const repotQueueOptions = {configured:()=>true,execute:fixture.runFollow,reconcile:()=>null,now:()=>1000};
  const repotCalls = [];
  const followPost = fixture.l8FollowPost;
  fixture.l8FollowPost = async (route, body) => {
    if (route === '/api/l4/mat-check') repotCalls.push([route,body.name,body.l8FollowBook]);
    if (route === '/api/jz1') {
      repotCalls.push([route,body.books[0]]);
      return {results:[{ok:false,exitCode:5}]};
    }
    return followPost(route,body);
  };
  const staleRepotFile = path.join(root,'stale-repot.json');
  openAutoFollow(staleRepotFile,repotQueueOptions).start({...repotPlan,
    tasks:[{...repotPlan.tasks[0],book:staleRepotBook}]});
  const staleRepotQueue = openAutoFollow(staleRepotFile,repotQueueOptions);
  await staleRepotQueue.tick();
  assert.match(staleRepotQueue.view().tasks[0].targets[0].reason,/重新预览/);
  assert.equal(staleRepotQueue.view().tasks[0].book,staleRepotBook);
  assert.deepEqual(repotCalls,[]);
  const repotQueue = openAutoFollow(path.join(root,'repot.json'),repotQueueOptions);
  repotQueue.start(repotPlan);
  await repotQueue.tick();
  assert.deepEqual(repotCalls,[['/api/l4/mat-check',repotName,repotBook],['/api/jz1',repotBook]]);
  assert.deepEqual(routes.splice(0),['/api/l4/mat-check']);
  fixture.l8FollowPost = followPost;
  const phoenix = fs.readFileSync(new URL('./fh-api.mjs', import.meta.url), 'utf8');
  const phoenixBook = '凤凰网完整书名回执测试';
  const phoenixFixture = {
    ACC:'A', HOLDER_NAME:'测试', BOOK:phoenixBook, verifiedBookName:phoenixBook, bookId:'1234567890123456789',
    CHAIN:'std', PLAT:'凤凰网', PF:'测试', E:'抖小', MARK:1, gender:'',
    hit:{lid:42, page:'pages/fixture', param:'bookId=1234567890123456789', atMs:Date.parse('2026-11-21T04:00:00Z')},
  };
  vm.runInNewContext([
    section('const contractOf =', 'const found = pickLatest', phoenix),
    section('function injectSplit(', '// 2026-11-09 多路并行'),
    'globalThis.receipt = (action) => injectSplit(JSON.parse(JSON.stringify(contractOf(hit, action))));',
  ].join('\n'), phoenixFixture);
  returnedContract = phoenixFixture.receipt();
  assert.equal(returnedContract.账号,'A');
  assert.equal(returnedContract.书名,phoenixBook);
  assert.equal(returnedContract.书籍ID,phoenixFixture.bookId);
  assert.equal(returnedContract.命名码,makeNamingCode(phoenixBook,'凤凰网'));
  assert.equal(returnedContract.启动参数,phoenixFixture.hit.param);
  for (const tier of ['bid-2','bid-3']) {
    attempts=0;outcomes=[accepted];
    const result = await fixture.runFollow('A', {book:phoenixBook,platform:'fh',platformName:'凤凰网'},
      {tier,contextDigest:'fixture',names:[`top-${phoenixBook}-261120`],runId:'fixture'}, ()=>{});
    assert.equal(result.status,'accepted');
    assert.equal(attempts,1);
    assert.deepEqual(routes.splice(0),['/api/l4/mat-check','/api/jz1','/api/l4']);
  }
  for (const [tier, status] of [['bid-2','reused'],['bid-3','created'],['bid-3','unknown']]) {
    const filename = path.join(root,`phoenix-${status}.json`);
    returnedContract = phoenixFixture.receipt(status);
    const expected = status === 'unknown' ? {status} : {status,id:'42',createdAt:'2026-11-21T04:00:00.000Z'};
    const originalPost = fixture.l8FollowPost;
    fixture.l8FollowPost = async (route, body) => {
      if (route === '/api/jz1' && status === 'unknown') return {results:[{ok:false,exitCode:6,linkCreateAttempted:true}]};
      if (route === '/api/l4') {
        assert.deepEqual(JSON.parse(fs.readFileSync(filename)).tasks[0].targets[0].linkReceipt,expected);
        return {ok:false,note:'模拟 L4 失败'};
      }
      return originalPost(route, body);
    };
    const queueOptions = {configured:()=>true,execute:fixture.runFollow,reconcile:()=>null,now:()=>1000};
    const queue = openAutoFollow(filename,queueOptions);
    queue.start(planAutoFollow({
      hits:[{剧集:'投放书-凤凰网-抖小',素材名称:`top-${phoenixBook}-261120`,消耗:8}],
      account:'A',tiers:[tier],eligible:()=>({contextDigest:'fixture'}),accepted:new Map(),
    }));
    await queue.tick();
    const savedTarget = openAutoFollow(filename,queueOptions).view().tasks[0].targets[0];
    assert.deepEqual(savedTarget.linkReceipt,expected);
    assert.equal(savedTarget.status,'failed');
    assert.equal(savedTarget.stage,status === 'unknown' ? 'l1' : 'submit');
    fixture.l8FollowPost = originalPost;
  }
  routes.length = 0;
  const l8Html = fs.readFileSync(new URL('./panel/l8.html',import.meta.url),'utf8');
  const render = vm.runInNewContext(
    section('const beijingTime =', 'function renderAutoReport(', l8Html)+'\nrenderLinkReceipt',
    {esc:String},
  );
  assert.match(render('fh',{linkReceipt:{status:'reused',id:'42',createdAt:'2026-11-21T04:00:00Z'}}),/推广链接 · 复用 · 推广 ID 42.*12:00:00/);
  assert.match(render('fh',{stage:'l1',status:'failed'}),/推广链接 · 待核对/);
  phoenixFixture.verifiedBookName = '';
  assert.equal(phoenixFixture.receipt().书名,undefined);
  assert.equal(phoenixFixture.receipt().书籍ID,phoenixFixture.bookId);
  let snapshot = {ok:true,ts:new Date(now).toISOString()};
  let freshPlan;
  let leaseHeld = false, portBusy = false, collections = 0;
  let finishCollection;
  const publish = plan => {
    freshPlan = plan;
    snapshot = {ok:true,ts:new Date(++now).toISOString(),hits:[]};
  };
  Object.assign(fixture, {
    Date: {now:()=>now,parse:Date.parse},
    L8_MANUAL_PORT: 9240,
    l8Manual: {phase:'idle',running:false},
    l8StateFile: 'fixture-snapshot',
    fs:{readFileSync:()=>JSON.stringify(snapshot)},
    acquireLease: () => {
      if (portBusy) return null;
      assert.equal(leaseHeld,false);
      leaseHeld=true;
      return {port:9240};
    },
    releaseLease: () => { leaseHeld=false; },
    runL8Manual: async (_lease, {automatic}) => {
      assert(leaseHeld);
      assert.equal(automatic,true);
      collections++;
      await new Promise(resolve=>{ finishCollection=resolve; });
    },
    planForSelectedPool: (_tiers,data) => {
      assert.equal(data.ok,true);
      assert.equal(data.ts,snapshot.ok ? snapshot.ts : snapshot.lastSuccessAt);
      return freshPlan;
    },
    readL8Snapshot: () => snapshot,
  });
  const refreshHits = [
    ...hits,
    {剧集:'投放书-凤凰网-抖小',素材名称:'retop-测试乙书-261121',消耗:26},
    {剧集:'投放书-九州-抖小',素材名称:'top-测试新书-261121',消耗:20},
  ];
  const freshStatus = rows => planAutoFollow({
    hits:rows,account:'A',tiers:initialPlan.tiers,eligible:()=>({contextDigest:'fixture'}),accepted:new Map(),
  });
  {
    const file=path.join(root,'three-book-batch.json');
    const makeBatch=books=>freshStatus(books.map((book,i)=>({
      剧集:'投放书-九州-抖小',素材名称:'top-'+book+'-261121',消耗:30-i,
    })));
    const original=['原池甲书','原池乙书','原池丙书'];
    const latest=['新池甲书','新池乙书','新池丙书'];
    const calls=[];
    let time=1000, update=null, reviewed=false;
    const opts={configured:()=>true,now:()=>time,readUpdate:()=>update,
      reconcile:()=>reviewed ? {status:'failed'} : null,
      execute:async (_account,task,target)=>{
        calls.push([task.book,target.tier]);
        const status=['accepted','failed','review','skipped','failed','accepted'][calls.length-1] || 'accepted';
        return {status,at:time};
      }};
    let batch=openAutoFollow(file,opts);
    batch.start(makeBatch(original));
    for (let i=0;i<6;i++) {
      if (i===2) {
        update={at:2,plan:makeBatch(['中途快照'])};
        batch.control('pause');
        batch=openAutoFollow(file,opts);
        batch.control('continue');
      }
      if (i===4) update={at:3,plan:makeBatch(latest)};
      time+=120001;
      await batch.tick();
      assert.equal(batch.view().snapshotAt,0);
    }
    assert.deepEqual(calls,original.flatMap(book=>initialPlan.tiers.map(tier=>[book,tier])));
    time+=120001;
    await batch.tick();
    assert.equal(batch.view().tasks.find(task=>task.book===original[1]).targets[0].status,'review');
    assert.equal(batch.view().snapshotAt,3);
    assert.deepEqual(batch.view().tasks.filter(t=>t.targets.some(v=>v.status==='queued')).map(t=>t.book),latest);
    assert.deepEqual(calls[6],[latest[0],initialPlan.tiers[0]]);
    reviewed=true;
    time+=120001;
    await batch.tick();
    assert.equal(batch.view().tasks.find(task=>task.book===original[1]).targets[0].status,'failed');
  }
  const refreshFile=path.join(root,'refresh.json');
  const dispatched=[];
  let finishDispatch;
  const background = {
    ...options,
    execute:async (_account,task,target,stage)=>{
      dispatched.push([task.book,target.tier,...target.names]);
      stage('submit');
      if (task.book==='测试乙书' && target.tier==='bid-1') {
        await new Promise(resolve=>{ finishDispatch=resolve; });
      }
      return {status:'accepted',at:now};
    },
    readUpdate:fixture.readUpdate,
    collect:()=>{
      const lease=fixture.acquireLease();
      if (!lease) return null;
      return fixture.runL8Manual(lease,{automatic:true}).then(()=>{
        if (fixture.l8Manual.phase!=='done') throw Error(fixture.l8Manual.note);
      }).finally(()=>fixture.releaseLease());
    },
  };
  const backgroundPool=openAutoFollow(refreshFile,background);
  backgroundPool.start({...initialPlan,snapshotAt:Date.parse(snapshot.ts)});
  await backgroundPool.tick();
  now=backgroundPool.view().nextAt;
  await backgroundPool.tick(); // 同书两档用旧清单提交；随后后台补采。
  portBusy=true;
  await backgroundPool.tick();
  assert.equal(backgroundPool.view().refresh.status,'waiting');
  assert.equal(collections,0);
  now=backgroundPool.view().nextAt;
  const inFlight=backgroundPool.tick(); // 采集端口仍忙，也会继续派发旧清单。
  assert.equal(dispatched.length,3);
  assert.equal(backgroundPool.inFlight(),true);
  finishDispatch();
  await inFlight;
  portBusy=false;
  await backgroundPool.tick(); // 有剩余间隔，后台采集启动。
  assert.equal(backgroundPool.view().refresh.status,'running');
  assert(leaseHeld);
  now=backgroundPool.view().nextAt;
  await backgroundPool.tick(); // 采集仍未完成，旧清单下一档照常派发。
  assert.equal(dispatched.length,4);
  assert.deepEqual(dispatched[3].slice(0,2),['测试乙书','bid-2']);
  assert.equal(collections,1);
  const unchangedDeadline=backgroundPool.view().nextAt;
  await backgroundPool.tick(); // 旧清单消耗完，继续等已经在途的采集。
  assert.equal(backgroundPool.view().status,'running');
  publish(freshStatus(refreshHits));
  fixture.l8Manual={phase:'done',running:false};
  finishCollection();
  await new Promise(setImmediate);
  assert.equal(leaseHeld,false);
  await backgroundPool.tick(); // 等待间隔时立即更新，保留原倒计时。
  assert.equal(backgroundPool.view().nextAt,unchangedDeadline);
  assert.equal(backgroundPool.view().refresh.status,'done');
  const updated=backgroundPool.view();
  const beta=updated.tasks.find(task=>task.book==='测试乙书');
  assert.deepEqual(beta.targets.filter(target=>target.status==='queued').map(target=>target.names),
    [['retop-测试乙书-261121'],['retop-测试乙书-261121']]);
  assert(updated.tasks.find(task=>task.book==='测试新书').targets.some(target=>target.status==='queued'));
  assert.equal(dispatched.length,4);

  const resumedPool=openAutoFollow(refreshFile,background);
  now=unchangedDeadline-1;
  await resumedPool.tick();
  assert.equal(dispatched.length,4);
  now++;
  const nextDispatch=resumedPool.tick();
  assert.equal(dispatched.length,5);
  assert.deepEqual(dispatched[4],['测试乙书','bid-1','retop-测试乙书-261121']);
  publish(freshStatus([refreshHits[5]])); // 手工采集或轮询的成功快照到达时，当前任务保持不变。
  const latestSuccessAt=snapshot.ts;
  snapshot={...snapshot,ok:false,ts:new Date(++now).toISOString(),lastSuccessAt:latestSuccessAt};
  const priorSnapshot=resumedPool.view().snapshotAt;
  await resumedPool.tick();
  assert.equal(resumedPool.view().snapshotAt,priorSnapshot);
  assert.deepEqual(resumedPool.view().tasks[0].targets.find(target=>target.status==='running').names,
    ['retop-测试乙书-261121']);
  finishDispatch();
  await nextDispatch;
  assert.equal(resumedPool.view().nextAt,now+120000);
  await resumedPool.tick();
  assert.equal(resumedPool.view().snapshotAt,priorSnapshot);
  assert.deepEqual(resumedPool.view().tasks[0].targets.filter(t=>t.status==='queued').map(t=>t.names),
    [['retop-测试乙书-261121']]);
  assert.equal(dispatched.length,5);
  now=resumedPool.view().nextAt;
  const betweenTiers=openAutoFollow(refreshFile,background);
  await betweenTiers.tick();
  assert.deepEqual(dispatched[5],['测试乙书','bid-2','retop-测试乙书-261121']);
  await betweenTiers.tick();
  assert.equal(betweenTiers.view().snapshotAt,priorSnapshot);
  now=betweenTiers.view().nextAt;
  await betweenTiers.tick();
  assert.deepEqual(dispatched[6].slice(0,2),['测试新书','bid-1']);
  now=betweenTiers.view().nextAt;
  await betweenTiers.tick();
  assert.deepEqual(dispatched[7].slice(0,2),['测试新书','bid-2']);
  fixture.l8Manual={phase:'failed',running:false,note:'沿用上次成功快照'};
  finishCollection();
  await new Promise(setImmediate);
  await betweenTiers.tick();
  assert.equal(betweenTiers.view().snapshotAt,Date.parse(latestSuccessAt));

  // 采集失败只报状态，队列照常派发。新一轮成功信号仍可接管。
  const failurePool=openAutoFollow(path.join(root,'background-failure.json'),{
    ...background,
    execute:async (_acc,task,target)=>{dispatched.push([task.book,target.tier]);return {status:'accepted',at:now};},
  });
  failurePool.start({...initialPlan,snapshotAt:Date.parse(snapshot.ts)});
  await failurePool.tick();
  now=failurePool.view().nextAt;
  await failurePool.tick();
  await failurePool.tick();
  fixture.l8Manual={phase:'failed',running:false,note:'合成采集失败'};
  snapshot={ok:false,ts:new Date(++now).toISOString()};
  finishCollection();
  await new Promise(setImmediate);
  assert.equal(failurePool.view().status,'running');
  assert.match(failurePool.view().refresh.note,/合成采集失败/);
  now=failurePool.view().nextAt;
  await failurePool.tick();
  assert.deepEqual(dispatched.at(-1),['测试乙书','bid-1']);
  assert.equal(leaseHeld,false);

  console.log('L8 自动跟投模拟通过（原间隔派发、后台采集、切换队列、在途保护、失败继续、重启恢复）');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
