import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {mediaIds,selectedPool} from './l8-media-pool.mjs';
import {openRecoveryStore,recoveryAction,isProvenPreSubmitFailure} from './l4-recovery-store.mjs';
import {openClHttp} from './cl-http.mjs';
import {assertOrangePreview,configureOrange,listSeedSites,readSeedTask,seedSiteReader,startSeedSiteSync,matchNewSite,orangeCoordinator,orangeScope,pageGamePaths} from './cl-orange-landing.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'orange-seed-test-'));
try {
  const store=openRecoveryStore(dir), run=orangeCoordinator(store);
  const id=orangeScope(['fixture','book']), link='pages/book?id=1&link_id=2', site='7710000000000000001';
  const old=String(BigInt(site)-1n), other=String(BigInt(site)+1n);
  const page=id=>({id,landing_page_id:id,site_id:id});
  let sent=0, calls=0, waits=0;
  const api=await openClHttp({origin:'https://cl.mobgi.com',local:{login_user:JSON.stringify({email:'fixture',user_id:1})},cookies:[]},'fixture',async(raw,options)=>{
    if (options.method==='POST') {assert.equal(new URL(raw).pathname,'/User/AdminUser/getMainUserInfo');return Response.json({code:0,data:{}});}
    const url=new URL(raw);
    assert.equal(url.pathname,'/Toutiao/Site/getSiteListByMediaAccount');
    assert.deepEqual(url.searchParams.getAll('advertiser_ids[]'),['11']);
    calls++;
    const sites=calls<3?[old]:[old,site];
    return new Response('{"code":0,"data":{"list":['+sites.map(id=>'{"site_id":'+id+'}').join(',')+'],"total":'+sites.length+'}}');
  });
  const request={id,seedKey:'cid-1/identity/11',promotionLink:link,needsPage:true,
    list:()=>listSeedSites(api.get,'11'),submit:async()=>{sent++;return {submitState:{status:'accepted',taskId:'12'}};},
    read:async()=>new Set([link]),wait:async()=>{waits++;}};
  const mismatch = {
    template: '常规凤凰网微高',
    stderrTail: 'STOP: 小程序与平台不匹配——平台=凤凰网 应绑小程序=被窝故事会，模板内=夜喵故事会。未开 CL_MINIAPP 改写位，阻断策略创建。\n' +
      'unexpected diagnostic token=fixture-secret',
    note: '跑手未发出提交请求（exit 2）；组合已退回',
    saveState: 'not-sent',
  };
  await assert.rejects(run({
    ...request, id: orangeScope(['fixture', 'mismatch']), list: async () => [],
    submit: async () => mismatch,
  }), error => {
    assert.match(error.message, /常规凤凰网微高.*夜喵故事会.*被窝故事会/);
    assert.match(error.message, /未发出提交请求.*组合已退回/);
    assert.doesNotMatch(error.message, /fixture-secret/);
    return true;
  });

  const [first,second]=await Promise.all([run(request),run(request)]);
  assert.equal(first.page.id,site);assert.deepEqual(second,first);assert.equal(sent,1);assert.equal(waits,1);
  // Hold one target's read open. Another target must reach the same page independently.
  const hold=Promise.withResolvers(), entered=Promise.withResolvers();
  const slowTarget=run({...request,read:async()=>{entered.resolve();await hold.promise;return new Set([link]);}});
  await entered.promise;
  assert.equal((await run(request)).page.id,site);
  hold.resolve();await slowTarget;
  await orangeCoordinator(openRecoveryStore(dir))(request);assert.equal(sent,1);
  await assert.rejects(run({...request,seedKey:'other'}),/原首投/);
  await assert.rejects(run({...request,read:async()=>new Set(['different'])}),/链接已变化/);
  const ids=new Map([site,other].map(id=>[id,page(id)]));
  await assert.rejects(matchNewSite(ids,[],link,request.read),/多个新增/);
  assert.equal(await matchNewSite(ids,[site,other],link,request.read),undefined);
  const task = await readSeedTask(async (route, body) => {
    assert.equal(route, '/Toutiao/OcTask/copy');
    assert.equal(body.id, '12');
    return {commit_config:JSON.stringify({form_config:{external_action:'fixture-goal',
      landing_page_config:{selected_template:{template_name:'橙😀页模板'}}}})};
  }, '12');
  assert.deepEqual(task, {goal:'fixture-goal',keyword:'橙😀页'});
  const filtered = await listSeedSites(async (_route, params) => {
    assert.equal(params.search_keyword, '橙😀页');
    assert.equal(params.keyword, '橙😀页');
    assert.equal(params.refresh_task, params.page === 1 ? 1 : 0);
    return {total:101,list:params.page === 1
      ? Array.from({length:100}, (_, i) => page(String(i+100)))
      : [page(site)]};
  }, '11', {keyword:task.keyword,refresh:true});
  assert.equal(filtered.size, 101);
  assert.equal((await matchNewSite(filtered, [], link, async id=>new Set([id===site ? link : 'different']))).id, site);
  for (const hourlyHit of [true,false]) {
    const queries=[], details=[];
    let submitted=false;
    const result=await run({...request,id:orangeScope(['hourly',hourlyHit]),hourlySearch:true,
      now:()=>Date.parse('2026-11-26T16:00:15Z'),searchKeyword:async()=> '模板前',
      submit:async()=>{submitted=true;return {submitState:{status:'accepted',taskId:'12'}};},
      list:async ({keyword=''}={})=>{
        if (!submitted) return new Map([[old,page(old)]]);
        queries.push(keyword);
        if (keyword==='11_27_00:' || keyword==='模板前') return new Map([[other,page(other)]]);
        if (keyword==='11_26_23:' && hourlyHit) return new Map([[site,page(site)]]);
        if (!keyword) return new Map([[other,page(other)],[site,page(site)]]);
        return new Map();
      },
      read:async id=>{details.push(id);return new Set([id===site?link:'different']);},
    });
    assert.equal(result.page.id,site);
    assert.deepEqual(queries,hourlyHit?['11_27_00:','11_26_23:']:['11_27_00:','11_26_23:','模板前','']);
    assert.deepEqual(details,[other,site]);
  }
  const slow={...request,id:orangeScope(['delayed']),list:async()=>new Map(),rounds:1};
  await assert.rejects(run(slow),/已受理/);
  assert.equal(store.read(slow.id).taskId,'12');
  assert.equal((await run({...slow,list:async()=>ids,read:async id=>new Set([id===site?link:'other'])})).page.id,site);
  assert.equal(sent,2);
  // Check eight rounds, refresh and continuation with an empty or short first page.
  for (const publishOnLastAttempt of [true,false]) {
    const bookId=orangeScope(['eight attempts',publishOnLastAttempt]), attempts=[], refreshes=[], waits=[];
    const syncRounds=[];
    let submitted=0,polls=0;
    const lookup={...request,id:bookId,
      submit:async()=>{submitted++;return {submitState:{status:'accepted',taskId:'35'}};},
      onAttempt:(n,max)=>{assert.equal(max,8);attempts.push(n);},
      list:options=>listSeedSites(async(route,params)=>{
        assert.equal(params.page,1);
        if (!submitted) return {list:[],total:0};
        refreshes.push(params.refresh_task);
        return {list:publishOnLastAttempt && attempts.length===8?[{site_id:site}]:[],total:1};
      },'11',options),
      startSync:taskId=>startSeedSiteSync(async(route,body)=>{
        if (route==='/Toutiao/OcTask/copy') {
          assert.deepEqual(body,{id:'35'});
          const config={external_action:'AD_CONVERT_TYPE_PAY'};
          return {commit_config:publishOnLastAttempt ? JSON.stringify(config) : {form_config:config}};
        }
        syncRounds.push(attempts.at(-1));
        assert.equal(route,'/Toutiao/Tools/syncAssetsTaskCommonByManual');
        assert.deepEqual(body,{advertiser_ids:['11'],type:'orange_site_sync',params:{external_action:'AD_CONVERT_TYPE_PAY',search:''}});
        return {batch_id:'b-42'};
      },'11',taskId),
      syncStatus:async id=>{
        assert.equal(id,'b-42');polls++;
        return {processing:publishOnLastAttempt || polls===1 ? ['11'] : [],error:[]};
      },
      wait:async ms=>waits.push(ms)};
    if (publishOnLastAttempt) assert.equal((await run(lookup)).page.id,site);
    else {
      await assert.rejects(run(lookup),/查页 8\/8 次.*列表尚未查到/);
      assert.equal(store.read(bookId).taskId,'35');
      const resumed=await run({...lookup,onAttempt:n=>assert.equal(n,1),list:async()=>new Map([[site,page(site)]])});
      assert.equal(resumed.page.id,site);
    }
    assert.deepEqual(attempts,[1,2,3,4,5,6,7,8]);assert.deepEqual(refreshes,[0,1,1,1,1,1,1,1]);
    assert.deepEqual(waits,Array(7).fill(15000));
    assert.deepEqual(syncRounds,publishOnLastAttempt ? [1] : [1,4]);
    assert.equal(polls,publishOnLastAttempt ? 7 : 3);
    assert.equal(submitted,1);
  }
  for (const [count,total] of [[71,70],[101,101]]) {
    const oldSites=Array.from({length:count-1},(_,i)=>String(500+i));
    const calls=[];
    const sites=await listSeedSites(async(route,p)=>{
      calls.push([p.page,p.refresh_task]);
      const ids = count === 101 ? (p.page === 1 ? oldSites : [site]) : [site,...oldSites];
      return {list:ids.map(site_id=>({site_id})),total};
    },'11',{refresh:true});
    assert.deepEqual(calls,count === 101 ? [[1,1],[2,0]] : [[1,1]]);
    const found=await matchNewSite(sites,oldSites,link,async id=>{assert.equal(id,site);return new Set([link]);});
    assert.equal(found.id,site);
  }
  await assert.rejects(startSeedSiteSync(async route=>{
    assert.equal(route,'/Toutiao/OcTask/copy');return {commit_config:{}};
  },'11','35'),/未回显优化目标/);
  const delayedStore = openRecoveryStore(path.join(dir,'publish-delay'));
  let publishes=0, reads=0;
  const actualPage = {...page(site),site_url:'https://www.chengzijianzhan.com/tetris/page/'+other+'/'};
  const delayedRequest={...request,id:orangeScope(['publish-delay']),
    list:async()=>publishes?new Map([[site,actualPage]]):new Map(),
    submit:async()=>{publishes++;return {submitState:{status:'accepted',taskId:'21'}};},
    read:async id=>{assert.equal(id,other);if (++reads<3) throw Error('无法读取橙子页面的微信跳转配置');return new Set([link]);}};
  const delayed=orangeCoordinator(delayedStore);
  await assert.rejects(delayed({...delayedRequest,rounds:1}),/21 已受理.*暂未能核验/);
  assert.equal((await orangeCoordinator(delayedStore)(delayedRequest)).page.site_url,actualPage.site_url);
  reads=0;
  await delayed(delayedRequest);
  assert.equal(reads,3);assert.equal(publishes,1);
  await assert.rejects(matchNewSite(ids,[],link,async id=>{
    if (id===other) throw Error('暂不可读');
    return new Set([link]);
  }),/暂未能核验/);
  // The detail API uses the internal account ID and public site ID, not the advertiser or selector ID.
  const wrongLink='pages/book?id=1&link_id=3';
  let accountReads=0, publicReads=0;
  const postAccount=async(route,body)=>{
    accountReads++;
    assert.equal(route,'/Media/Account/getList');assert.equal(body.search_keyword,'11');
    return [{advertiser_id:'11',media_account_id:'700',advertiser_nick:'seed'}];
  };
  let detail;
  const reader=seedSiteReader(async(route,params)=>{
    assert.equal(route,'/Toutiao/Site/read');assert.deepEqual(params,{site_id:other,media_account_id:'700'});
    return detail;
  },postAccount,'11',async id=>{assert.equal(id,other);publicReads++;return new Set([link]);});
  const applet=game_path=>({name:'XrWechatApplet',game_path});
  const candidates=new Map([[site,actualPage]]);
  const lookup=()=>matchNewSite(candidates,[],link,reader);
  detail={id:other,bricks:[{name:'XrPicture',game_path:wrongLink},applet(link)]};
  assert.equal((await lookup()).id,site);
  for (const links of [[wrongLink],[wrongLink,link]]) {
    detail.bricks=links.map(applet);assert.equal(await lookup(),undefined);
  }
  detail.id=site;
  await assert.rejects(lookup(),/建站 ID/);
  assert.equal(publicReads,0);
  detail={id:other,bricks:[applet('')]};
  assert.equal((await lookup()).id,site);assert.equal(publicReads,1);assert.equal(accountReads,1);
  const offline=seedSiteReader(async()=>{throw Error('timeout');},postAccount,'11',async()=>new Set([wrongLink]));
  assert.equal(await matchNewSite(candidates,[],link,offline),undefined);
  const html='window.__data=JSON.parse('+JSON.stringify(JSON.stringify({book:{wechatAppletData:{gamePath:link}}}))+')';
  assert.deepEqual([...pageGamePaths(html)],[link]);
  assert.throws(()=>pageGamePaths('<title>'+link+'</title>'));
  const cfg={selectAccountList:[{advertiser_id:'10'}],landingPage:{source:'template',selectedTemplate:{id:1}}};
  configureOrange(cfg,'seed',['10']);assert.throws(()=>configureOrange(cfg,'seed',['10','11']));
  configureOrange(cfg,'target',['10'],page(site));
  assert.deepEqual(cfg.landingPage.selectedPages,[page(site)]);
  const doc={landing_page_config:{source:'orange',config_mode:'uniform',selected_pages:[page(site)]},
    native_anchor_config:{micro_game_paths:{100:link}}};
  const preview={preview_area:{projectsByAccount:[{projects:[{accountId:'100',doc}]}]},commit_ad_data:{payload:{projects:[structuredClone(doc)]}}};
  const check=(accounts=['10'])=>assertOrangePreview(preview,'target',accounts,page(site),{'100':'10'});
  check();
  assert.throws(()=>check(['11']),/账户/);
  delete doc.landing_page_config;
  doc.project_materials={web_url_material_list:[{web_url:'https://www.chengzijianzhan.com/tetris/page/'+site+'/'}]};
  check();
  preview.commit_ad_data.payload.projects[0].landing_page_config.selected_pages=[page(other)];
  assert.throws(()=>check(),/未回显/);
  const source=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
  const l1=fs.readFileSync(new URL('./panel/jz1.html',import.meta.url),'utf8');
  const chosen=vm.runInNewContext(l1.slice(l1.indexOf('const cidSelections ='),l1.indexOf('function renderOrangeSeedSetting'))+
    ';(tier,ids)=>{cidSelections.set(tier.id,new Set(ids));return chosenCids(tier).map(g=>g.id)}');
  const sample={id:'bid-1',route:'wechat',orangeSeedCid:'cid-1',cids:[{id:'cid-1'},{id:'cid-2'}]};
  assert.deepEqual([...chosen(sample,['cid-1','cid-2'])],['cid-2']);
  assert.equal(chosen(sample,['cid-1']).length,0);
  assert.deepEqual([...chosen({...sample,route:'douyin'},['cid-1','cid-2'])],['cid-1','cid-2']);
  const l4=fs.readFileSync(new URL('./panel/l4.html',import.meta.url),'utf8');
  const recoverControl=vm.runInNewContext(l4.slice(l4.indexOf('function awaitingOrangePage('),l4.indexOf('const expandedQueueDetails'))+
    ';recoveryControl',{running:false,esc:String,document:{documentElement:{hasAttribute:()=>false}}});
  for (const receipt of [
    {error:'orange-page-pending',seedTaskId:'21'},
    {error:'orange-seed-pending',note:'被拒：无法读取橙子页面的微信跳转配置',exitCode:200}
  ]) {
    const html=recoverControl({_queueState:'blocked',_receipt:receipt,_recovery:{action:'create-retry'}},0);
    assert.match(html,/继续查页并提交/);assert.match(html,/首投已受理/);
  }
  const parent={id:'bid-1',route:'wechat',instanceId:'instance',cids:[{id:'cid-1'},{id:'cid-2'}]};
  const groups={'cid-1':{cid:'cid-1',cidIdentity:'s',pool:[{id:'11'}]},'cid-2':{cid:'cid-2',cidIdentity:'t',pool:[{id:'11'},{id:'22'}]}};
  const records=openRecoveryStore(path.join(dir,'targets')), workflow=orangeCoordinator(openRecoveryStore(path.join(dir,'workflow')));
  parent.sysCred={cl:{account:'fixture'}};
  const dispatches=[];
  const fixtures={recoveryAction,isProvenPreSubmitFailure,orangeStore:openRecoveryStore(path.join(dir,'workflow')),orangeStopGeneration:0,bSetOf:()=>parent,deliveryCidEntry:(_,cid)=>groups[cid],mediaIds,selectedPool,
    orangeScope,poolInstance:p=>p.instanceId,clSnapshotFor:()=>({snapshot:{},login:'fixture'}),openClHttp:async()=>({post:async(_route,body)=>[{advertiser_id:body.search_keyword,media_account_id:'700',advertiser_nick:'seed'}],get:async(route,params)=>{
      assert.equal(route,'/Toutiao/Site/read');return {id:params.site_id,bricks:[applet(link)]};}}),
    seedSiteReader:(...args)=>seedSiteReader(...args,()=>assert.fail('unexpected public page fallback')),
    startSeedSiteSync:async()=>null,listSeedSites:async()=>sent===2?new Map():new Map([[site,page(site)]]),makeRunContext:entry=>({public:{cid:entry.cid,digest:'test'}}),
    l4Requests:new Map(),L4_RECOVERY:records,l4Run:async()=>({ok:true}),makeSubmitState:(status,props)=>({status,...props}),
    ensureOrangeSeed:input=>workflow({...input,wait:async()=>{}}),
    durableL4Run:async(v,opt)=>{sent++;dispatches.push(opt.orangeSeedPlan);return {ok:true,submitState:{status:'accepted',taskId:'15'}};},
    l4RunGated:async(v,opt)=>{dispatches.push(opt.orangePlan);return {ok:true};}};
  const runRow=vm.runInNewContext(source.slice(source.indexOf('function seedChoices('),source.indexOf('function recoveryOptions('))+';runWithOrange',fixtures);
  const opt={acc:'A',accSet:'bid-1',orangeWorkflow:true,orangeSeedChoice:'cid-1/s/11',autoSubmit:true,accSetContext:{cid:'cid-2'}};
  const book={book:'test',chain:'std',platform:'zh',platCN:'知乎',promoteLink:link};
  const runFor=async options=>runRow(book,options,records.create({row:book,opt:options}),false);
  const live={};
  fixtures.l4Requests.set('first',live);
  const targetRun=fixtures.l4RunGated;
  fixtures.l4RunGated=async(v,options)=>{
    assert.equal(live.state,'orange-target-ready');
    return targetRun(v,options);
  };
  assert.equal((await runFor({...opt,clientRunId:'first'})).orangePageReady,true);
  fixtures.l4RunGated=targetRun;
  assert.deepEqual(dispatches.map(x=>[x.stage,...x.advertisers]),[['seed','11'],['target','22']]);
  assert.equal(dispatches[1].page.id,site);
  const seedOnly=await runFor({...opt,accSetContext:{cid:'cid-1'}});
  assert.equal(seedOnly.taskId,'15');assert.equal(dispatches.length,2);
  groups['cid-3']={cid:'cid-3',cidIdentity:'new',pool:[{id:'33'}]};parent.cids.push({id:'cid-3'});
  const changed={...opt,orangeSeedChoice:'cid-3/new/33'};
  await runFor(changed);
  assert.deepEqual(dispatches.at(-1).advertisers,['22']);assert.equal(sent,3);
  book.book='another'; fixtures.listSeedSites=async()=>sent===3?new Map():new Map([[other,page(other)]]);
  await runFor(changed);
  assert.deepEqual([...dispatches.at(-2).advertisers],['33']);assert.equal(dispatches.at(-1).page.id,other);
  // An explicit new batch selects today's configured seed even when the row carries an old key.
  // The old page is present in the baseline. Concurrent targets share the replacement seed.
  book.book='test';
  parent.orangeSeedCid='cid-3';
  const originalSubmit=fixtures.durableL4Run;
  let replacementSubmits=0;
  fixtures.durableL4Run=async(_v,options)=>{
    assert.equal(options.accSetContext.cid,'cid-3');
    replacementSubmits++;
    return {ok:true,submitState:{status:'accepted',taskId:'25'}};
  };
  const previousPage=new Map([[site,page(site)]]);
  fixtures.listSeedSites=async()=>replacementSubmits ? new Map([...previousPage,[other,page(other)]]) : previousPage;
  const replacement={...opt,orangeSeedChoice:'stale',orangeFreshBatch:'12c55474-02ff-4d7c-9acf-ec3384c6c2d1'};
  const replaced=await Promise.all([runFor(replacement),runFor(replacement)]);
  assert.ok(replaced.every(result=>result.orangePageReady));
  assert.equal(replacementSubmits,1);
  assert.ok(dispatches.slice(-2).every(plan=>plan.seedTaskId==='25' && plan.page.id===other));
  await runFor(opt);
  assert.equal(dispatches.at(-1).page.id,site);
  assert.equal(replacementSubmits,1);
  fixtures.durableL4Run=originalSubmit;
  // A durable accepted seed and a temporarily unreadable page never dispatch target accounts.
  const before=dispatches.length;
  book.book='unpublished page';
  fixtures.listSeedSites=async()=>dispatches.length===before?new Map():new Map([[other,page(other)]]);
  fixtures.ensureOrangeSeed=input=>workflow({...input,read:async()=>{throw Error('未发布');},rounds:1});
  const pending=await runFor(changed);
  assert.equal(pending.seedTaskId,'15');assert.equal(pending.error,'orange-page-pending');
  assert.equal(pending.saveState,'not-sent');assert.equal(dispatches.length,before+1);
  fixtures.ensureOrangeSeed=input=>workflow({...input,read:request.read,rounds:1});
  await runFor(changed);
  assert.deepEqual(dispatches.slice(before).map(x=>x.stage),['seed','target']);
  // Re-adding a book after an unsent seed must use the new row's settings and keep the old receipt.
  const failed={ok:false,saveState:'not-sent',saveStage:'init',timeout:false,ledger:'released',
    exitCode:1,autoSubmit:true,submitState:{status:'unknown',reason:'receipt-missing'}};
  const attempts=[];
  let seedResult=failed;
  book.book='fresh queue row';
  fixtures.durableL4Run=async(v,options,{clientRunId})=>{
    const child=records.create({row:v,opt:options,clientRunId});
    attempts.push(child);
    records.settle(child,seedResult);
    return seedResult;
  };
  fixtures.listSeedSites=async()=>attempts.length>=2?new Map([[site,page(site)]]):new Map();
  const alreadyQueued=records.create({row:book,opt});
  assert.equal((await runFor(opt)).error,'orange-seed-pending');
  assert.equal((await runRow(book,opt,alreadyQueued,false)).error,'orange-seed-pending');
  assert.equal(attempts.length,1);
  const freshRow=()=>({...records.create({row:book,opt}),createdAt:attempts[0].updatedAt+1});
  const originalKey=attempts[0].clientRunId;
  assert.match(originalKey,/^orange-seed-/);
  // With inconclusive evidence even a newly added row must not start another seed.
  records.settle(attempts[0],{...failed,saveState:'unknown'});
  assert.equal((await runRow(book,opt,freshRow(),false)).error,'orange-seed-pending');
  assert.equal(attempts.length,1);
  records.settle(attempts[0],failed);
  book.matIds=['new-material'];
  seedResult={ok:true,submitState:{status:'accepted',taskId:'46'}};
  const freshResults=await Promise.all([freshRow(),freshRow()].map(row=>runRow(book,opt,row,false)));
  assert.ok(freshResults.every(result=>result.orangePageReady));
  assert.equal(attempts.length,2);
  assert.notEqual(attempts[1].clientRunId,originalKey);
  assert.deepEqual(attempts[1].input.row.matIds,['new-material']);
  assert.deepEqual(records.findClient(originalKey).result,failed);
  assert.equal(dispatches.at(-1).seedTaskId,'46');
  console.log('OK 首投受理即查页、单账户同步、八轮查页/恢复及第二页命中、并发和重启只首投一次、延迟/歧义、整链、逐项目落地页与媒体账户');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
