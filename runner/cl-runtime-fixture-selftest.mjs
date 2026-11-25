// Inert transport exercises actual production chainCore/submitChainApi; no platform or production ledger.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildRuntimeFixture, assertPreviewLaunch, projectNamingRules } from './cl-runtime-fixture.mjs';
import { submitState, submitFailure, parseSubmitState } from './l4-submit-state.mjs';
import { safeParse, applyBookVars, envelope, buildDedupe, buildSubmitBody, repairProductIdPrecision, buildMaterialEntry } from './cl-submit-api.mjs';
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
const source = read('./cl-submit-api.mjs');
const cut = (s,a,b) => { const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return s.slice(i,j); };
let checks=0;
let fixtureJournalFact=null,fixtureSubmitCalls=0;
const fixtureJournal=()=>({read:()=>fixtureJournalFact,begin:()=>{if(fixtureJournalFact)throw Object.assign(Error('submit-journal-existing'),{exit:6,submitAttempted:true,taskId:fixtureJournalFact.taskId});fixtureJournalFact={status:'unknown'};return ()=>{};},write:fact=>{fixtureJournalFact=structuredClone(fact);}});

const check=(name,fn)=>{fn();checks++;};
function config(n) { return { advertiserId: String(700+n), selectedMicroApp:{instance_id:String(900+n),name:'fixture-app-'+n}, selectAccountList:[{advertiser_id:String(100+n),media_account_id:String(200+n),advertiser_nick:'fixture-account-'+n}], selectedProducts:[{product_id:String(300+n),name:'fixture-product-'+n}],selectedAwemes:[{aweme_id:String(400+n),aweme_name:'fixture-aweme-'+n}],microLink:{autoPath:'pages/fixture-'+n,autoParams:'episode=6&ad_id=a%2Bb&tag=x&tag=y'},targetingConfig:{selectedPackages:[{id:String(n),name:'fixture-audience-'+n,detail:{source:n}}]},titleConfig:{titlePackage:{id:String(n),name:'fixture-title-'+n}},namingRule:{projectName:'fixture-name-'+n},namingRuleConfig:{allocationMethod:'SAME',list:[{projectName:'fixture-name-'+n}]},creativeConfig:{aggregationDimensions:{account:true,aweme:true}} }; }
const a=config(1),b=config(2),fa=buildRuntimeFixture(a),fb=buildRuntimeFixture(b);
check('two sets preserve disjoint account/app maps',()=>{assert.deepEqual(fa.thin.account_ids,['201']);assert.deepEqual(fb.thin.account_ids,['202']);assert(!JSON.stringify(fa).includes('fixture-app-2'));assert(!JSON.stringify(fb).includes('fixture-account-1'));});
check('fat uses same config audience/title truth',()=>{assert.deepEqual(fa.fat.audience_config.selected_packages,a.targetingConfig.selectedPackages);assert.deepEqual(fa.fat.title_config.titlePackage,a.titleConfig.titlePackage);});
check('result is deep copied',()=>{a.selectedMicroApp.name='changed';a.targetingConfig.selectedPackages[0].detail.source=999;assert.equal(fa.thin.selected_micro_app.name,'fixture-app-1');assert.equal(fa.fat.audience_config.selected_packages[0].detail.source,1);});
for(const [name,mutate] of [['accounts',c=>delete c.selectAccountList],['media-id',c=>delete c.selectAccountList[0].media_account_id],['app',c=>delete c.selectedMicroApp.instance_id],['product',c=>c.selectedProducts=[]],['aweme',c=>c.selectedAwemes=[]],['launch',c=>delete c.microLink.autoParams],['audience',c=>delete c.targetingConfig.selectedPackages],['title',c=>delete c.titleConfig.titlePackage],['name',c=>{delete c.namingRuleConfig;delete c.namingRule;}]]) {const c=config(3);mutate(c);check(name+' rejects before save',()=>assert.throws(()=>buildRuntimeFixture(c),/submit-config-invalid/));}
check('legacy empty naming list uses actual final namingRule',()=>{const c=config(3);c.namingRuleConfig.list=[];assert.equal(buildRuntimeFixture(c).thin.naming_rule.account_data['103'].project_name,'fixture-name-3');});
const pre=(params='tag=y&ad_id=a%2Bb&tag=x&episode=6',path='pages/fixture-1')=>({preview_area:{projectsByAccount:[{projects:[{microStartPath:path,microStartParams:params}]}]}});
check('encoded duplicate query keys accepted only when all values match',()=>{assertPreviewLaunch(pre(),'pages/fixture-1',config(1).microLink.autoParams);});
for(const [name,p] of [['lost-duplicate',pre('episode=6&ad_id=a%2Bb&tag=x')],['wrong-encoding',pre('episode=6&ad_id=a+b&tag=x&tag=y')],['wrong-path',pre(undefined,'pages/other')],['missing-projects',{}]])check(name+' rejected',()=>assert.throws(()=>assertPreviewLaunch(p,'pages/fixture-1',config(1).microLink.autoParams),/preview-launch-mismatch/));
async function run({cfg=config(1),dry=true,legacy=false,corrupt='',preFail=false,uniqueFail=false,uniqueConflict=false,duplicatePreview=false,go=false,submitMode='',taskMode='ok',keepJournal=false}={}) {
 if(!keepJournal)fixtureJournalFact=null;
 const calls=[],sent=[],stored=[],snap=structuredClone(cfg);let diskReads=0,closed=0;
 const box={console:{log(){},error(){}},process:{env:{CL_SUBMIT_GO:go?'1':'0'}},setTimeout:fn=>{fn();return 1;},path:{join:(...x)=>x.join('/')},TMP:'/fixture',TPL_FILE:'/fixture/default',
  fs:{existsSync:()=>true,readFileSync:()=>{diskReads++;return JSON.stringify(buildRuntimeFixture(config(1),{strategyId:'123'}));},
   writeFileSync:file=>assert.equal(file,'/fixture/submit-clock')},
  SUBMIT_CLOCK:'/fixture/submit-clock',waitForSubmitSlot:async()=>({}),releaseLease:()=>{},
  buildRuntimeFixture,assertPreviewLaunch,applyBookVars,envelope,buildDedupe,buildSubmitBody,repairProductIdPrecision,buildMaterialEntry,
  submitJournal:fixtureJournal,safeParse,
  EP:{preview:'preview',checkUnique:'unique',submit:'submit',taskList:'tasks'},ledgerCheck:()=>{stored.push('check');return null;},ledgerAppend:()=>stored.push('write'),
  connectSubmitTransport:async()=>({ws:{close(){closed++;}},ev:()=>{}}),
  inPagePost:async(ev,route,body)=>{calls.push(route);if(route==='submit'){fixtureSubmitCalls++;if(!go)throw Error('forbidden-submit');if(submitMode==='network')throw Error('fixture-secret');if(submitMode==='invalid-json')return 'fixture-secret';return JSON.stringify({code:submitMode==='bad-code'?1:0,data:{task_id:123456}});}if(route.endsWith('/Material/Manage/detail')){calls.pop();return JSON.stringify({code:0,data:{material_id:123,material_name:'fixture-material'}});}
   if(route==='preview'){const payload=JSON.parse(zlib.gunzipSync(Buffer.from(JSON.parse(body).data,'base64')).toString());sent.push(payload);if(preFail)return JSON.stringify({code:1});const rows=payload.account_ids.map((id,i)=>({id:String(i),accountId:id,projectName:payload.naming_rule.account_data[Object.keys(payload.naming_rule.account_data)[0]].project_name,materials:[{material_id:123}],doc:{},productId:payload.selectedProducts[0].product_id,douyinId:payload.awemes[0].aweme_id,microStartPath:corrupt==='path'?'pages/wrong':payload.micro_link_config.auto_path,microStartParams:corrupt==='params'?'wrong=1':payload.micro_link_config.auto_params}));if(duplicatePreview)rows.push({...rows[0],id:'fixture-duplicate'});return JSON.stringify({code:0,data:{total_projects:rows.length,account_count:rows.length,preview_area:{projectsByAccount:[{projects:rows}]}}});}
   if(route==='unique'&&uniqueFail==='timeout')throw Error('checkUnique timeout');
   if(route==='unique')return JSON.stringify({code:uniqueFail?1:0,data:{has_conflict:uniqueConflict,conflicts:uniqueConflict?[{advertiser_id:101,preview_project_id:'fixture-preview',project_name:'fixture-conflict-name',unique_key:'fixture-private',conflict_project_ids:duplicatePreview?[]:['7709499256360615946'],self_collision:duplicatePreview}]:[]}});
   if(route==='tasks'){if(taskMode==='network')throw Error('fixture-secret');return JSON.stringify({code:0,data:{list:taskMode==='missing'?[]:[{id:123456,task_name:'fixture-name-1',status:1,task_status:taskMode==='status-unknown'?'processing':'finish',success_count:taskMode==='status-unknown'?0:taskMode==='partial'?49:50,fail_count:taskMode==='partial'?1:0,project_total:50,status_name:taskMode==='status-unknown'?'未知':'完全成功'}]}});}
   if(route.endsWith('/OcTask/detail'))return JSON.stringify({code:0,data:{project_name:'fixture-name-1',product_id:taskMode==='mismatch'?'999':snap.selectedProducts[0].product_id,aweme_id:snap.selectedAwemes[0].aweme_id}});
   throw Error('unexpected-route');}
 };
 vm.createContext(box);vm.runInContext(cut(source,'export async function requestPreview(', '// ──').replace('export ','')+cut(source,'async function verifySubmittedTask(', '/** 程序化入口').replaceAll('export async function','async function')+cut(source,'export async function submitChainApi(', 'async function runChain(').replace('export ','')+';globalThis.run=submitChainApi;',box);
 let result,error;try{result=await box.run({port:1234,bookName:'fixture-book',namingCode:'fixture-name-1',matIds:['123'],dry,products:snap.selectedProducts,autoPath:snap.microLink.autoPath,autoParams:snap.microLink.autoParams,awemes:snap.selectedAwemes,config:legacy?undefined:snap,strategyId:'123',tpl:'missing-platform'});}catch(e){error=e;}
 return {result,error,calls,sent,stored,diskReads,closed};
}
for(const n of [1,2]){const r=await run({cfg:config(n)});check('actual dry chain set '+n,()=>{assert.ifError(r.error);assert.equal(r.result.dry,true);assert.deepEqual(r.calls,['preview','unique']);assert.deepEqual(r.stored,[]);assert.equal(r.diskReads,0);assert.deepEqual(r.sent[0].account_ids,[String(200+n)]);assert.equal(r.sent[0].selected_micro_app.name,'fixture-app-'+n);assert.equal(r.closed,1);});}
const legacy=await run({legacy:true});check('legacy fixture CLI path remains available',()=>{assert.ifError(legacy.error);assert.equal(legacy.diskReads,1);assert.equal(legacy.result.dry,true);});
for(const corrupt of ['path','params']){const r=await run({corrupt});check('actual dry preview '+corrupt+' mismatch refuses unique/submit',()=>{assert.match(r.error.message,/preview-launch-mismatch/);assert.deepEqual(r.calls,['preview']);assert.deepEqual(r.stored,[]);});}
for(const flag of ['preFail','uniqueFail','uniqueTimeout']){const r=await run(flag==='uniqueTimeout'?{uniqueFail:'timeout'}:{[flag]:true});check('actual '+flag+' fails with zero writes',()=>{assert(r.error);assert.equal(submitFailure(r.error).projectConflicts,undefined);assert(!r.calls.includes('submit'));assert.deepEqual(r.stored,[]);});}
for(const duplicatePreview of [false,true]){
 const r=await run({dry:false,go:true,uniqueConflict:true,duplicatePreview});
 check('unique conflict distinguishes preview duplicates '+duplicatePreview,()=>{
  assert.match(r.error.message,duplicatePreview?/2 项，本批内存在/:/1 项，本批内未见/);
  assert.match(r.error.message,/账户 101，项目「fixture-conflict-name」/);
  assert.match(r.error.message,duplicatePreview?/创量标记为本批冲突/:/已有冲突项目ID 7709499256360615946/);
  assert(!r.error.message.includes('fixture-private'));
  const fact = submitFailure(r.error);
  assert.equal(fact.reason,'unique-rejected');
  const parsed = parseSubmitState({stdout:'[submit-state] '+JSON.stringify(fact),exitCode:6},{requested:true});
  assert.deepEqual(parsed.projectConflicts,duplicatePreview?undefined:[{
    advertiserId:'101',uniqueKey:'fixture-private',projectIds:['7709499256360615946'],
  }]);
  assert.deepEqual(r.calls,['preview','unique']);
  assert.deepEqual(r.stored,[]);
 });
}
check('adjacent numeric project IDs retain their exact digits',()=>{
  assert.deepEqual(safeParse('{"ids":[7709499256360615946,7709499256360615947]}').ids,
    ['7709499256360615946','7709499256360615947']);
});
const gated=await run({dry:false});check('true path retains explicit go gate',()=>{assert.match(gated.error.message,/CL_SUBMIT_GO/);assert.deepEqual(gated.calls,['preview','unique']);assert.deepEqual(gated.stored,[]);});
for(const submitMode of ['network','invalid-json','bad-code']){const r=await run({dry:false,go:true,submitMode});check('actual submit response '+submitMode+' remains unknown',()=>{assert.equal(r.error.submitAttempted,true);assert.equal(r.error.exit,6);assert.equal(r.closed,1);assert(!r.calls.includes('tasks'));assert.equal(submitFailure(r.error).status,'unknown');});}
for(const taskMode of ['missing','mismatch','network']){const r=await run({dry:false,go:true,taskMode});check('actual verification '+taskMode+' retains task ID',()=>{assert.equal(r.error.submitAttempted,true);assert.equal(r.error.taskId,123456);assert.equal(r.closed,1);assert.equal(submitFailure(r.error).status,'unknown');});}
const realShape=await run({dry:false,go:true});check('actual inert submission chain reaches verified result',()=>{assert.ifError(realShape.error);assert.equal(realShape.result.taskId,123456);assert.deepEqual(realShape.stored,['check','write']);});
const acceptedLost=await run({dry:false,go:true,submitMode:'network'}),callsAfterLost=fixtureSubmitCalls;
const blockedReplay=await run({dry:false,go:true,keepJournal:true});check('accepted response lost never resends same strategy',()=>{assert(acceptedLost.error.submitAttempted);assert(blockedReplay.error.submitAttempted);assert.equal(fixtureSubmitCalls,callsAfterLost);});
const partial=await run({dry:false,go:true,taskMode:'partial'});check('finish 49 success and one fail never verifies',()=>assert.equal(partial.error.exit,7));
const statusUnknown=await run({dry:false,go:true,taskMode:'status-unknown'});check('numeric task status alone never proves complete success',()=>{assert.equal(statusUnknown.error.exit,7);assert.equal(statusUnknown.error.taskId,123456);});
const bad=config(1);delete bad.titleConfig.titlePackage;const invalid=await run({cfg:bad});check('actual chain invalid config refuses network',()=>{assert.match(invalid.error.message,/submit-config-invalid/);assert.deepEqual(invalid.calls,[]);});
const runner=read('./cl-run4.mjs');const preSave=cut(runner,'    const hasSubmitMats =',"    const payload = { strategyId: ''");
const nameBlock=cut(runner,'    for (const rule of namingRules)','    // 2026-11-17 五变量');
for (const shape of ['scalar','list','both']) check('orange seed project name: '+shape,()=>{
  const cfg=config(1), name='【本书命名码】<日期><时分秒><当日标号>';
  if (shape==='list') delete cfg.namingRule;
  if (shape==='scalar') delete cfg.namingRuleConfig;
  else cfg.namingRuleConfig.list[0].wildcardsId=[42];
  cfg.nativeAnchor={microGamePathSource:'manual',microGamePathMode:'by_product',microGamePathProductMap:{'101|0':'pages/book?id=42'}};
  vm.runInNewContext(nameBlock,{cfg,namingRules:projectNamingRules(cfg),NAME_CODE:name,console:{error(){}}});
  assert.equal(buildRuntimeFixture(cfg,{wholePromotionLink:true}).thin.naming_rule.account_data['101'].project_name,name);
  if (shape!=='list') assert.equal(cfg.namingRule.projectName,name);
  if (shape!=='scalar') assert.deepEqual(cfg.namingRuleConfig.list[0].wildcardsId,[42]);
  assert.equal(Object.hasOwn(cfg,'namingRule'),shape!=='list');
});
for (const cfg of [{},{namingRuleConfig:{list:[]}},{namingRuleConfig:{list:[null]}}]) {
  check('missing or malformed template naming',()=>assert.throws(()=>projectNamingRules(cfg),/template-project-naming-invalid/));
}
for(const valid of [true,false]){const cfg=config(1);if(!valid)delete cfg.titleConfig.titlePackage;const bookVars={};let stopped=false;try{vm.runInNewContext(preSave,{process:{env:{CL_SUBMIT:'1',CL_MAT_IDS:'123'}},cfg,orangeStage:'',B_SET:null,BOOK:'fixture',BOOK_FULL:'fixture',submitBookVars:bookVars,buildRuntimeFixture,stop:()=>{stopped=true;throw Error('stopped');}});}catch(e){if(e.message!=='stopped')throw e;}check('actual pre-save validation '+valid,()=>{assert.equal(stopped,!valid);if(valid){assert(bookVars.config);assert.notEqual(bookVars.config,cfg);}else assert.equal(bookVars.config,undefined);});}
// Exercise the actual post-save wrapper without a platform or strategy write.
let submitArgs, exitCode, closedAfterFailure=0;
const wrap=cut(runner,'const runSubmitChain = async (','const stop =').replace("const { submitChainApi } = await import('./cl-submit-api.mjs');",'const submitChainApi = fixtureSubmit;');
const wrapper={B_SET:null,submitState,submitFailure,process:{env:{CL_SUBMIT:'1',CL_MAT_IDS:'123',CL_SUBMIT_GO:'1'},stdout:{write:(s,fn)=>fn()},exit:code=>{exitCode=code;}},console:{log(){},error(){}},PORT:1,BOOK:'fixture',BOOK_FULL:'fixture',NAME_CODE:'fixture-nc',VARIANT:'常规',PLATFORM:'宜阅',acc:()=> 'A',ws:{close(){closedAfterFailure++;}},fixtureCfg:config(1),fixtureSubmit:async args=>{submitArgs=args;throw Error('fixture-submit-failed');}};
vm.createContext(wrapper);await vm.runInContext(wrap+';runSubmitChain({strategyId:57149,config:fixtureCfg,products:fixtureCfg.selectedProducts,autoPath:fixtureCfg.microLink.autoPath,autoParams:fixtureCfg.microLink.autoParams,awemes:fixtureCfg.selectedAwemes});',wrapper);
check('actual saved submit failure keeps terminal exit six',()=>{assert.equal(exitCode,6);assert.equal(closedAfterFailure,1);assert.equal(submitArgs.strategyId,57149);assert.equal(submitArgs.config.selectAccountList[0].advertiser_id,'101');});
const uiLine=runner.split('\n').find(line=>line.includes('submit-config-invalid:ui-final-config-unavailable'));
let uiStopped=false;try{vm.runInNewContext(uiLine,{process:{env:{CL_SUBMIT:'1',CL_MAT_IDS:'123'}},stop:()=>{uiStopped=true;throw Error('fixture-ui-stop');}});}catch(e){if(e.message!=='fixture-ui-stop')throw e;}
check('UI auto-submit refuses before save',()=>assert(uiStopped));
console.log('cl-runtime-fixture: '+checks+'/'+checks+' passed; real chain functions, inert platform and ledger');
