// Synthetic account workflow only. No credentials file, browser or business HTTP/write.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { yyRuleFromId, yyRuleCandidate, yyNativeRuleCandidate, yyPoolCandidates } from './yy-pool-params.mjs';
import { verifyYyTicket, yySnapshotAuth, yyRuntimeConfig, yyPoolRuntime, yyValidatePoolCandidates } from './yy-runtime-config.mjs';
let checks=0;const check=(name,fn)=>{fn();checks++;};
const sample = {platform:'宜阅',servedAccount:'A',identity:'fixture',url:'https://yft.onefun.net/data',origin:'https://yft.onefun.net',local:{token:'x'.repeat(32),app_id:'1'}};
const ticket = yySnapshotAuth(sample,'A','fixture');
assert.throws(()=>yySnapshotAuth(sample,'B','fixture'),/mismatch/);
const panel = fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
const selection = panel.slice(panel.indexOf('async function selectedYyTicket('),panel.indexOf('async function selectedJzTicket('));
for (const [status,body,expectedLogins] of [[200,{code:200,data:{id:'fixture'}},0],[200,{code:1104},1],[200,{code:200,data:{id:'other'}},1],[503,{},0]]) {
  let logins=0;
  const sandbox=vm.createContext({PROJECT_ROOT:'fixture',resolveLoginTestKey:async()=>'fixture-key',
    LOGIN_TEST_SESSIONS:new Map([['fixture-key',{plat:'宜阅',servedAccount:'A',identity:'fixture'}]]),
    readBrowserSnapshot:()=>sample,yySnapshotAuth,ACCOUNT_WORK:{getStore:()=>({})},
    verifyYyTicket:(a,id)=>verifyYyTicket(a,id,async()=>Response.json(logins?{code:200,data:{id:'fixture'}}:body,{status})),
    ACCOUNT_SESSIONS:{load:async(k,n,s,opt)=>{assert.equal(opt.force,true);logins++;}}});
  const select=vm.runInContext(selection+';selectedYyTicket',sandbox);
  const run=select({id:'bid-3',acc:'A'},{idAnchor:'fixture'},true);
  if(status===503)await assert.rejects(run,/yy-service-unavailable/);else assert.equal(await run,'fixture-key');
  assert.equal(logins,expectedLogins);checks++;
}
const native={hour:'24',type:2,rules:[{min:0,max:999900,proportion:'1:1'}]};
const candidate=yyNativeRuleCandidate(native,'fixture source');
check('native cap is preserved without author defaults',()=>assert.deepEqual(yyRuleFromId(candidate.id),native));
check('flat native report envelope',()=>assert.equal(yyNativeRuleCandidate({hour:'24',type:2,rule_condition:native.rules}).id,candidate.id));
check('serialized native link envelope',()=>assert.equal(yyNativeRuleCandidate(JSON.stringify(native)).id,candidate.id));
check('actual alternate ratio survives round trip',()=>assert.equal(yyRuleFromId(yyNativeRuleCandidate({...native,rules:[{min:0,max:999900,proportion:'1:0'}]}).id).rules[0].proportion,'1:0'));
for(const cents of [1,101,10003,999900])check('exact cents '+cents,()=>assert.equal(yyRuleFromId(yyNativeRuleCandidate({...native,rules:[{min:0,max:cents,proportion:'1:1'}]}).id).rules[0].max,cents));
for(const cap of ['',null,undefined,'0.001','1.001','1e2',-1])check('invalid/overprecision cap rejected '+String(cap),()=>assert.throws(()=>yyRuleFromId('link:'+JSON.stringify(['24',2,cap,'1:1']))));
for(const rule of [{hour:0,type:0,rules:[{min:0,max:1,proportion:'0:0'}]}, {...native,rules:[...native.rules,{min:999900,max:1000000,proportion:'1:0'}]}, {...native,rules:[{min:1,max:100,proportion:'1:1'}]}])check('unsupported native rule not flattened',()=>assert.equal(yyNativeRuleCandidate(rule),null));
let legacyReads=0;
check('probe ignores all legacy inputs',()=>{const c=yyRuntimeConfig({probe:true,legacyReader:()=>{legacyReads++;throw Error('must not read')}});assert.equal(c.stopBeforeConfirm,true);assert.equal(legacyReads,0);assert.equal(c.username,undefined);assert.equal(c.reportX,undefined)});
const node={account:'fixture-login',password:'fixture-only',miniapp:'fixture app',idAnchor:'77',amount:'4.56',callback:{name:candidate.名,id:candidate.id},recharge:{name:'父-fixture recharge',id:'101|303'}};
const config=yyRuntimeConfig({node,credentials:{account:node.account,password:node.password},legacyReader:()=>{legacyReads++;throw Error('must not read')}});
check('owned runtime is selected data with a mandatory confirmation gate',()=>{assert.equal(config.amount,'4.56');assert.equal(config.reportBehavior,2);assert.equal(config.reportMax,'9999');assert.equal(config.stopBeforeConfirm,true);assert.equal(config.media,'头条');assert.equal(config.payType,'按-章节付费');assert.equal(legacyReads,0)});
for(const patch of [{amount:undefined},{amount:''},{amount:0},{idAnchor:''},{miniapp:''},{callback:{name:'invalid',id:'bad'}},{recharge:{name:'wrong',id:'bad'}}])check('missing selected value rejects before execution '+Object.keys(patch)[0],()=>assert.throws(()=>yyPoolRuntime({...node,...patch},{account:node.account,password:node.password})));
check('stale credentials cannot override snapshot',()=>assert.throws(()=>yyPoolRuntime(node,{account:'other',password:'fixture-only'})));
check('real legacy branch keeps reader output',()=>{const c={baseUrl:'https://legacy.fixture',amount:'8'};assert.equal(yyRuntimeConfig({legacyReader:()=>c}),c)});
check('legacy explicit credential override retains old behavior',()=>{const c=yyRuntimeConfig({legacyReader:()=>({username:'old',password:'old-only'}),credentials:{account:'fixture-override',password:'fixture-only'}});assert.equal(c.username,'fixture-override');assert.equal(c.password,'fixture-only')});
check('missing legacy gives next action, never ENOENT',()=>assert.throws(()=>yyRuntimeConfig({legacyReader:()=>{const e=Error('no file');e.code='ENOENT';throw e}}),/完成账户档/));
const ok=data=>({ok:true,json:async()=>({code:200,data})});
async function fixture(mode='global',miniapp='fixture app'){
 const calls=[];const fetcher=async(url,opt={})=>{assert(!opt.method||opt.method==='GET');assert.equal(opt.body,undefined);calls.push({url,app:opt.headers['app-id']});
 if(url.endsWith('/biz/info'))return ok({id:'77'});
 if(url.endsWith('/app/list'))return ok([{app_name:'fixture app',app_id:'501'},{app_name:'other app',app_id:'502'}]);
 assert.equal(opt.headers['app-id'],'501','selected application header');
 if(url.endsWith('/template/list'))return ok([{owner:'parent',biz_id:101,template_id:303,template_name:'fixture recharge'},{owner:'child',biz_id:102,template_id:304,template_name:'fixture child recharge'}]);
 if(url.includes('/report/config'))return ok(mode==='global'?{app_id:'501',hour:'24',type:2,rule_condition:native.rules}:{app_id:'502',hour:'24',type:2,rule_condition:native.rules});
 if(url.includes('/link/list')){
  const page=Number(new URL(url).searchParams.get('page'));
  if(mode==='page2')return ok({count:51,list:page===1?Array.from({length:50},(_,i)=>({id:i+1,app_id:'501',rule_condition:''})):[{id:51,app_id:'501',rule_condition:JSON.stringify(native)}]});
  if(mode==='scan-cap')return ok({count:2000,list:Array.from({length:50},(_,i)=>({id:(page-1)*50+i+1,app_id:'501',rule_condition:''}))});
  return ok({count:mode==='history'?1:2,list:mode==='history'?[{id:1,app_id:'501',rule_condition:JSON.stringify(native)}]:[{id:1,app_id:'502',rule_condition:JSON.stringify(native)},{id:2,rule_condition:JSON.stringify(native)}]});
 }
 throw Error('unexpected synthetic GET');};
 const result=await yyPoolCandidates({baseUrl:'https://fixture.invalid',token:'fixture-only',appId:'stale',miniapp,fetcher});return{result,calls};
}
const mini=await fixture('global','');check('miniapp stage needs only identity and app list',()=>{assert.equal(mini.calls.length,2);assert.equal(mini.result.miniapp.length,2);assert.equal(mini.result.callback.length,0)});
const scoped=await fixture();check('full candidates use native app-scoped rule and real composite recharge key',()=>{assert.equal(scoped.calls.length,4);assert.equal(scoped.result.callback[0].id,candidate.id);assert.equal(scoped.result.recharge[0].id,'101|303');assert.equal(yyValidatePoolCandidates(scoped.result,node),true)});
check('all recharge configs are collected regardless of owner (2026-11-19 作者令)',()=>{assert.equal(scoped.result.recharge.length,2);assert.equal(scoped.result.recharge[0].名,'父-fixture recharge');assert.equal(scoped.result.recharge[1].名,'fixture child recharge');assert.equal(scoped.result.recharge[1].id,'102|304')});
const history=await fixture('history');check('same-app link history is a valid fallback source',()=>{assert.equal(history.result.callback[0].id,candidate.id);assert.equal(history.calls.length,5)});
const page2=await fixture('page2');check('fallback pagination finds valid rule after first page',()=>{assert.equal(page2.result.callback[0].id,candidate.id);assert.equal(page2.calls.filter(c=>c.url.includes('/link/list')).length,2)});
await assert.rejects(()=>fixture('scan-cap'),/尚未完成/);checks++;
await assert.rejects(()=>fixture('none'),/没有有效/);checks++;
await assert.rejects(()=>fixture('global','missing app'),/未在当前账号中唯一命中/);checks++;
for(const [name,c]of [['identity',{...scoped.result,whoami:'other'}],['recharge',{...scoped.result,recharge:[]}]])check('selected '+name+' mismatches reject',()=>assert.throws(()=>yyValidatePoolCandidates(c,node)));
check('custom rule with no callback candidates',()=>assert.equal(yyValidatePoolCandidates({...scoped.result,callback:[]},{...node,callback:{id:'link:[\"48\",4,\"12.34\",\"1:2\"]'}}),true));
// Execute the real aggregation transport with deliberately split UTF-8 candidate names/errors.
const aggregator=fs.readFileSync(new URL('./params-probe.mjs',import.meta.url),'utf8');
const transportStart=aggregator.indexOf('function runSpec('),transportEnd=aggregator.indexOf('export async function probe(',transportStart);
assert(transportStart>=0&&transportEnd>transportStart);
for (const bad of [false,true]) {
  const channel=vm.createContext({Promise,String,path,ROOT:'/synthetic',process:{execPath:'synthetic-node',env:{}},spawn:()=>{
    const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
    queueMicrotask(()=>{const payload=Buffer.from(bad?'探针中文错误':JSON.stringify({miniapp:[{名:'原生中文小程序',id:'501'}]}));const stream=bad?child.stderr:child.stdout;for(const byte of payload)stream.write(Buffer.from([byte]));stream.end();child.emit('close',bad?1:0)});return child;
  }});
  vm.runInContext(aggregator.slice(transportStart,transportEnd)+';globalThis.run=runSpec;',channel);
  const run=channel.run({file:'synthetic.mjs',args:[],env:{},parse:JSON.parse},{});
  if (bad) {await assert.rejects(run,/探针中文错误/);checks++;}
  else {const received=await run;check('real aggregator preserves UTF8 byte-split candidate names',()=>assert.equal(received.miniapp[0].名,'原生中文小程序'));}
}
// Real production registry save/read and immutable run context, in a disposable directory.
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'yy-chain-fixture-'));
process.env.ACC_SETS_FILE=path.join(temp,'registry.json');process.env.AP_FILE=path.join(temp,'absent-account.json');process.env.ACCOUNT='A';process.env.L1_CHAIN='std';
try{
 const sets=await import('./acc-sets.mjs');const ctx=await import('./acc-set-context.mjs');
 const other=()=>({account:'fixture-account',password:'fixture-only',miniapp:'fixture miniapp',callback:{name:'fixture callback',id:'1'},recharge:{name:'fixture recharge',id:'2'}});
 const e={acc:'A',id:'bid-71',chain:'std',name:sets.setName('std','fixture'),label:'isolated fixture',edan:'fixture',chanSfx:'-yyqa',libIn:true,libId:'000000000123',pool:[{name:'fixture pool',id:'000000000001'}],plats:Object.fromEntries(sets.accSetPlatforms('A').map(p=>[p,p==='宜阅'?node:p==='点众'?{slots:{A:other(),B:other()}}:p==='凤凰网'?{...other(),idAnchor:'fixture-account',fhScope:{session_distributor_id:'fixture-distributor',session_platform_id:'fixture-platform',session_package_value:'fixture-app'}}:other()])),clTpl:Object.fromEntries(sets.ACC_SET_PLATS.map(p=>[p,'fixture template']))};
 sets.accSetsSave(e);const saved=sets.bSetOf(e.id,'A','std');
 check('actual save and read preserve selected native rule',()=>assert.deepEqual(yyRuleFromId(saved.plats.宜阅.callback.id),native));
 const context=ctx.makeRunContext(saved,{acc:'A',id:e.id,chain:'std',platform:'宜阅'});const restored=ctx.readRunContext({L1_ACC_SET:e.id,ACCOUNT:'A',L1_CHAIN:'std',L1_ACC_SET_CONTEXT:context.encoded});
 check('actual immutable context carries same app/price/identity/recharge',()=>assert.deepEqual(restored.entry.plats.宜阅,node));
 const restoredConfig=yyPoolRuntime(restored.entry.plats.宜阅,{account:node.account,password:node.password});
 check('saved snapshot consumes exactly the chosen callback amount and fee',()=>{assert.equal(restoredConfig.amount,'4.56');assert.deepEqual(yyRuleFromId(restored.entry.plats.宜阅.callback.id),native)});
 check('other run cannot consume context',()=>assert.throws(()=>ctx.readRunContext({L1_ACC_SET:e.id,ACCOUNT:'B',L1_CHAIN:'std',L1_ACC_SET_CONTEXT:context.encoded})));
}finally{fs.rmSync(temp,{recursive:true,force:true})}
console.log('PASS '+checks+' assertions; native-rule/probe/runtime/save/context chain; synthetic GET and disposable registry only');
