import assert from 'node:assert/strict';
import { followContract, l4ContractFields } from './panel/l1-l4-contract.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { openAutoFollow, planAutoFollow as buildPlan } from './l8-auto-follow.mjs';
import { materialBookTitle, followQueueBookTitle, followBookStatus, followTargetResult, followTargetStatus } from './panel/l8-material-title.mjs';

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
  const initialPlan=structuredClone(plan);
  assert.equal(plan.tasks.length,2);
  const mixedHits=[...hits,{剧集:'投放书-知乎-抖小',素材名称:'top-测试知乎书-261120',消耗:10}];
  const configurationPlan=planAutoFollow({hits:mixedHits,account:'A',tiers:['bid-1','bid-2'],
    eligible:(tier,platform)=>tier==='bid-2' && platform==='知乎' ? {reason:'知乎缺配置'} : {contextDigest:'fixture'},
    accepted:new Map()});
  assert.deepEqual(configurationPlan.excludedPlatforms,[{platform:'知乎',tiers:['bid-2']}]);
  assert(!configurationPlan.tasks.some(task=>task.platform==='zh'));
  const exactMiss={account:'A',chain:'std',tier:'bid-1',platform:'jz',book:'测试甲书',name:'top-测试甲书-261120'};
  const materialPlan=planAutoFollow({hits,account:'A',tiers:['bid-1'],eligible:()=>({}),accepted:new Map(),
    materialChecks:[exactMiss]});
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
  assert.equal(plan.tasks[0].targets[0].names.length,1);
  assert.equal(planAutoFollow({hits,account:'A',tiers:['bid-1'],
    eligible:()=>({}),accepted:new Map([[JSON.stringify(['A','bid-1','jz','测试甲书']),new Set(['top-测试甲书-261120'])]])})
    .tasks[0].targets[0].status,'skipped');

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
  recovered.start(plan);
  assert.equal(recovered.view().reviewHolds.length,1);
  // Exercise the production Panel handoff and the existing L4 candidate loop with inert endpoints.
  const panel = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
  const section = (start, end) => {
    const first = panel.indexOf(start), last = panel.indexOf(end, first);
    assert(first >= 0 && last > first);
    return panel.slice(first, last);
  };
  const intervalOptions = {hits,account:'A',tiers:['bid-1','bid-2'],eligible:()=>({contextDigest:'fixture'}),accepted:new Map()};
  const customFile = path.join(root,'custom-interval.json');
  let customNow = 1_000_000, submissions = 0;
  const customOptions = {...options, now:()=>customNow, execute:async () => {
    submissions++;
    return submissions === 1 ? {status:'failed',at:customNow} : {status:'accepted',at:customNow};
  }};
  const intervalQueue = openAutoFollow(customFile,customOptions);
  const intervalFixture = {
    L8_AUTO:intervalQueue, l8AutoEnabled:()=>true, DEFAULT_FOLLOW_INTERVAL_SECONDS:120,
    path, PROJECT_ROOT:root, fs:{existsSync:()=>false}, readL8Snapshot:()=>({ok:true,hits}),
    l8FollowContext:intervalOptions.eligible, planAutoFollow,
    send:(res,status,data)=>{res.reply={status,data:JSON.parse(data)};}, MIME:{'.json':'application/json'},
  };
  vm.createContext(intervalFixture);
  const handler=section("  if (url.pathname === '/api/l8/auto-follow') {","  if (req.method === 'POST' && url.pathname === '/api/l8/run')");
  const planSection=section('function l8FollowPlan(', 'async function l8FollowPost(');
  vm.runInContext(planSection+'globalThis.handle=(req,res,url)=>{'+handler+'}',intervalFixture);
  const intervalRequest = body => {
    const url = new URL('http://fixture/api/l8/auto-follow');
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

  const holdPlan=planAutoFollow({...intervalOptions,tiers:['bid-1'],hits:[hits[0]],intervalSeconds:45});
  let settled=false;
  const holdQueue=openAutoFollow(path.join(root,'review-interval.json'),{
    ...customOptions,
    execute:async()=>({status:'review',at:customNow}),
    reconcile:()=>settled ? {status:'accepted',at:customNow} : null,
  });
  holdQueue.start(holdPlan);
  await holdQueue.tick();
  assert.equal(holdQueue.view().nextAt,customNow+45000);
  await holdQueue.tick();
  holdQueue.start(planAutoFollow({...intervalOptions,intervalSeconds:10}));
  customNow+=45000;
  settled=true;
  await holdQueue.tick();
  assert.equal(holdQueue.view().nextAt,customNow+45000);
  assert.equal(holdQueue.view().reviewHolds.length,0);

  const context = { executionDigest:'fixture', digest:'l1-fixture', libIn:false };
  const entry = { plats:{ 七猫:{ idAnchor:'fixture' } }, libIn:false, sysCred:{ cl:{ account:'fixture', password:'fixture' } }, clTpl:{ 七猫:'fixture' } };
  const conflict = { ledger:'conflict', exitCode:6, saveState:'not-sent', saveStage:'direct-submit', submitState:{ reason:'unique-rejected' } };
  const accepted = { submitState:{ status:'accepted', taskId:'123' } };
  const exhausted = { error:'combo-exit4', note:'冲突占用项目 ID：456、789' };
  const uncertain = { timeout:true, submitState:{ status:'unknown' } };
  const routes = [];
  let attempts = 0, outcomes = [], returnedContext = context;
  const fixture = {
    followContract, materialBookTitle, bSetOf:()=>entry, accSetConfiguredPlatforms:()=>['七猫'], makeRunContext:()=>({ public:context }),
    l4Run:async(_row,opt)=>opt.preflightOnly?{ok:true}:outcomes[attempts++],
    l4TakePort:async()=>1234, l4Busy:new Set(), l4PortLeases:new Map(), releaseLease:()=>{}, l4ArmIdle:()=>{},
    l8FollowPost:async (route, body) => {
      routes.push(route);
      if (route === '/api/l4/mat-check') return { ok:true, found:true, entry:{ material_id:42, material_name:body.name } };
      if (route === '/api/jz1') return { results:[{ ok:true, accSetContext:returnedContext,
        contract:{ 书名:'夹具书', 命名码:'fixture', 启动页面:'pages/fixture', 启动参数:'book=42' } }] };
      assert.equal(route, '/api/l4');
      assert.equal(body.autoSubmit, true);
      assert.equal(body.clientRunId, 'l8-l4-fixture');
      return fixture.runL4(body.row, body);
    },
  };
  vm.createContext(fixture);
  vm.runInContext([
    section('async function l4RunGatedOnce(', '// Recovery permissions'),
    section('function l8FollowContext(', 'function l8FollowPlan('),
    section('function l8FollowResult(', 'const L8_AUTO ='),
    'globalThis.runL4 = l4RunGatedOnce; globalThis.runFollow = executeL8Follow; globalThis.checkTier = l8FollowContext; globalThis.refreshFollow = refreshL8FollowPlan;',
  ].join('\n'), fixture);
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
  const freshPlan=structuredClone(initialPlan);
  freshPlan.tasks[1].targets[0].names.push('新出现的素材');
  freshPlan.tasks[1].targets[1].names=['新出现的素材'];
  freshPlan.tasks.shift(); // 新清单里的第一本已经掉出筛选条件。
  let portBusy = false, snapshot = null, leaseHeld = false;
  let collections = 0;
  Object.assign(fixture, {
    Date: {now:()=>now, parse:Date.parse},
    L8_MANUAL_PORT: 9240,
    l8Manual: {phase:'idle', running:false},
    l8StateFile: 'fixture-snapshot',
    fs: {readFileSync:()=>JSON.stringify(snapshot)},
    acquireLease: () => {
      if (portBusy) return null;
      assert.equal(leaseHeld,false);
      leaseHeld = true;
      return {port:9240};
    },
    releaseLease: () => { leaseHeld = false; },
    runL8Manual: async () => {
      assert(leaseHeld);
      collections++;
      snapshot = {ok:true, ts:new Date(now).toISOString()};
      fixture.l8Manual = {phase:'done', running:false};
    },
    l8FollowPlan: (_tiers, data) => {
      assert(leaseHeld);
      assert.equal(data.ok,true);
      return freshPlan;
    },
  });
  let refreshCalls=0;
  const freshFile=path.join(root,'refresh.json');
  const refreshing={
    ...options,
    execute:async (_account,task,target,stage)=>{
      calls.push([task.book,target.tier,now]);
      stage('submit');
      return {status:'accepted',taskId:'123',at:now};
    },
    refresh:async (tiers, refreshState)=>{
      refreshCalls++;
      return fixture.refreshFollow(tiers, refreshState);
    },
  };
  const refreshed=openAutoFollow(freshFile,refreshing);
  refreshed.start(initialPlan);
  const before=calls.length;
  await refreshed.tick();
  assert.equal(calls.length,before+1);
  assert.deepEqual(refreshed.view().tasks[0].targets.map(target=>target.status),['accepted','queued']);
  assert.equal(refreshed.view().nextAt,now+120000);

  const sameBook=openAutoFollow(freshFile,refreshing);
  now=sameBook.view().nextAt-1;
  await sameBook.tick();
  assert.equal(calls.length,before+1);
  assert.equal(refreshCalls,0);
  now++;
  await sameBook.tick();
  assert.deepEqual(calls.at(-1).slice(0,2),['测试甲书','bid-2']);
  assert.deepEqual(sameBook.view().tasks[0].targets.map(target=>target.status),['accepted','accepted']);
  assert.equal(refreshCalls,0);

  portBusy = true;
  await sameBook.tick();
  assert.equal(refreshCalls,1);
  assert.equal(sameBook.view().status,'running');
  assert.equal(sameBook.view().refresh.status,'waiting');
  assert.equal(sameBook.view().tasks[1].targets[0].status,'queued');
  assert.equal(calls.length,before+2);

  const afterRestart=openAutoFollow(freshFile,refreshing);
  now++;
  await afterRestart.tick();
  assert.equal(afterRestart.view().refresh.since,now-1);
  assert.equal(collections,0);
  portBusy = false;
  snapshot = {ok:false, ts:new Date(now).toISOString(), alert:'采集失败'};
  await afterRestart.tick();
  assert.equal(afterRestart.view().status,'paused');
  assert.match(afterRestart.view().refresh.note,/采集失败/);
  assert.equal(collections,0);
  assert.equal(calls.length,before+2);

  now++;
  snapshot = {ok:true, ts:new Date(now).toISOString()};
  afterRestart.control('continue');
  await afterRestart.tick();
  assert.equal(refreshCalls,4);
  assert.equal(collections,0);
  assert.equal(afterRestart.view().refresh.status,'done');
  assert.deepEqual(afterRestart.view().tasks[1].targets[0].names,initialPlan.tasks[1].targets[0].names);
  assert.equal(afterRestart.view().tasks[1].targets[1].status,'skipped');
  now=afterRestart.view().nextAt-1;
  await afterRestart.tick();
  assert.equal(calls.length,before+2);
  now++;
  await afterRestart.tick();
  assert.equal(calls.length,before+3);
  assert.deepEqual(calls.at(-1).slice(0,2),['测试乙书','bid-1']);
  await afterRestart.tick();
  assert.equal(afterRestart.view().status,'finished');
  assert.equal(refreshCalls,4);

  let started = false;
  const planAfterOwnCapture = await fixture.refreshFollow(initialPlan.tiers, {
    after:++now,
    onCollect:()=>{ started = true; },
  });
  assert.equal(planAfterOwnCapture,freshPlan);
  assert.equal(started,true);
  assert.equal(collections,1);
  assert.equal(leaseHeld,false);

  const waitingFile = path.join(root,'waiting.json');
  const waitingQueue = openAutoFollow(waitingFile,refreshing);
  waitingQueue.start(initialPlan);
  await waitingQueue.tick();
  now = waitingQueue.view().nextAt;
  await waitingQueue.tick();
  fixture.l8Manual = {phase:'collecting', running:true};
  await waitingQueue.tick();
  assert.equal(waitingQueue.view().refresh.status,'waiting');
  fixture.l8Manual = {phase:'done', running:false};
  snapshot = {ok:true, ts:new Date(++now).toISOString()};
  await waitingQueue.tick();
  assert.equal(waitingQueue.view().status,'running');
  assert.equal(waitingQueue.view().refresh.status,'done');
  assert.equal(collections,1);
  assert.equal(waitingQueue.view().tasks[1].targets[0].status,'queued');
  console.log('L8 自动跟投模拟通过（同书多档、默认及自定义间隔、端口等待、复用采集、失败暂停、自动补采、重启恢复）');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
