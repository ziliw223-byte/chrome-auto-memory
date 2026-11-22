// Isolated production-controller fixtures; never spawn Chrome or call a platform.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { makeRunContext, readRunContext, assertExecutionContext } from './acc-set-context.mjs';
import { parseSaveState } from './l4-save-state.mjs';
import { l4Diagnostic } from './l4-diagnostics.mjs';
import { parseSubmitState } from './l4-submit-state.mjs';
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const between = (s, a, b) => { const i=s.indexOf(a),j=s.indexOf(b,i+a.length); assert(i>=0&&j>i,a); return s.slice(i,j); };
const panel=read('./panel/panel.mjs');
const code=between(panel,'function l4Validate(row) {','// 2026-11-06 作者令 L1：原「绝对串行」').replace("const combo = await import('../combo.mjs');",'const combo = fixtureCombo;');
const guard=between(read('./cl-run4.mjs'),'const CONFIGURED_MINIAPP =','console.log(`[vars]');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'l4-contract-fixture-'));
const savedEnv={...process.env};
let checks=0;
try {
  process.env.ACC_SETS_FILE=path.join(tmp,'registry.json');
  fs.writeFileSync(process.env.ACC_SETS_FILE,JSON.stringify({sets:[]}));
  const sets=await import('./acc-sets.mjs');
  const l1=vm.createContext({bSetActive:sets.bSetActive,l1Account:()=>({miniapp:'fixture-unselected-default'})});
  vm.runInContext(between(read('./l1-params.mjs'),'export function l1Miniapp(','export function l4MiniappMatches').replace('export ', '')+';globalThis.app=l1Miniapp;',l1);
  function fixture(platform) { return {id:'bid-2',acc:'A',chain:'std',name:'fixture',edan:'抖小',chanSfx:'-fixture',libIn:false,
    clTpl:{[platform]:'fixture-template'},templateBindings:{[platform]:{strategyId:'12345',name:'fixture-template',route:'zy'}},
    plats:{[platform]:{miniapp:'fixture-selected-app',account:'fixture-user',password:'fixture-secret',callback:{name:'fixture-callback',id:'123'},recharge:{name:'fixture-recharge',id:'456'}}}}; }
  async function run(platform,outcome,{brokenWrite=false,mutate=null,autoSubmit=false,matIds=[],missingDependency=false,recovering=false}={}) {
    let selected=fixture(platform);
    const context=makeRunContext(selected,{id:selected.id,acc:'A',chain:'std',platform});
    if(mutate) mutate(selected);
    const records=[],logs=[],ledger=[],sent=[];
    const receipt={saveState:outcome.state,strategyId:outcome.state==='verified'?'98765':'',stage:outcome.state==='verified'?'api-verified':'init'};
    const box={console:{log(...x){logs.push(x.join(' '));},error(...x){logs.push(x.join(' '));}},process:{env:{L1_PROBE_ALLOW:'1'}},path,PROJECT_ROOT:'/fixture',
      fs:{existsSync:file=>!(missingDependency&&String(file).endsWith('cl-submit-api.mjs')),appendFileSync:(file,line)=>{if(brokenWrite)throw Error('fixture-write-failed');records.push(JSON.parse(line));}},
      CUSTOMER_PANEL:false,systemLoginConfigured:()=>true,createHash,
      customerMode:()=>false,L4_ACC:()=>['A'],accSetsSupported:()=>true,
      L1_PLATS:{fh:{name:'凤凰网'},yy:{name:'宜阅'}},l4PlatName:k=>k==='fh'?'凤凰网':'宜阅',ncBook:s=>s.slice(0,8),
      L4_NC_RE:/^(NB)?【T(.+?)-B(.+?)-P(.+?)-PF(.+?)-E(.+?)-FG(.+)】$/,
      bSetOf:(id,acc,chain)=>selected.id===id&&selected.acc===acc&&selected.chain===chain?selected:null,assertExecutionContext,
      ACCOUNT_WORK:{getStore:()=>({})},clSnapshotFor:()=>({key:'fixture-key',snapshot:{sessionVersion:'fixture-version'}}),
      L4_CFG:{A:{port:9225,ebpid:'fixture-org',libId:'fixture-library'}},L4_TIMEOUT:1000,l4Prog:new Map(),
      fixtureCombo:{recoverVerified:(key,id)=>{assert.equal(key,'original-key');assert.equal(id,'98765');ledger.push('recover-original');},comboFiles:()=>({ledger:'/fixture/ledger',libFile:'/fixture/products'}),alloc:()=>{ledger.push('alloc');return {key:'fixture',p:1,d:2,productId:'fixture-product',productName:'fixture-product-name',douyin:'fixture-aweme'};},commit:(key,state)=>ledger.push(state),release:()=>{ledger.push('release');return {rewound:true};}},
      openRecoveryStore:()=>({read:()=>({input:{opt:{autoSubmit:true}},prepared:{fingerprint:'fixture'},resource:{ledger:'/fixture/ledger',combo:{key:'original-key',p:1,d:2,productId:'fixture-product',productName:'fixture-product-name',douyin:'fixture-aweme'}},result:{saveState:'verified',strategyId:'98765'}})}),
      parseSaveState,l4Diagnostic,parseSubmitState,setStrategyVariant:()=>'',clStrategyName:()=> 'fixture-strategy',L4_STAGE_SEQ:{init:1},
      l1Spawn:async(file,argv,env)=>{
        sent.push(env);
        assert.equal(path.basename(file),'cl-run4.mjs');assert.equal(argv[0],'【Tfixture-Bfixture-P'+platform+'-PF短-E抖小-FG123】');
        assert.equal(env.CL_HTTP_SESSION_KEY,'fixture-key');
        assert.equal(env.L1_ACC_SET,'bid-2');assert.equal(env.L1_CHAIN,'std');assert.equal(env.CL_TEMPLATE_ID,'12345');
        assert.equal(env.CL_LINK,'pages/fixture?fixture=1');assert.equal(env.CL_BOOK_FULL,'fixture');checks++;
        Object.assign(process.env,env);const snap=readRunContext();
        assert.equal(snap.entry.id,'bid-2');assert.equal(sets.bSetActive('A','std').plats[platform].miniapp,'fixture-selected-app');
        assert.equal(l1.app(platform,'A','std'),'fixture-selected-app');checks++;
        vm.runInNewContext(guard,{process:{env,exit:()=>{throw Error('unexpected-guard-stop');}},PLATFORM:platform,VARIANT:'常规',acc:()=> 'A',l1Miniapp:l1.app,MINIAPP_MAP:{},console:{error(){}}});checks++;
        return {exitCode:outcome.exit,stdout:'[save-state] '+JSON.stringify(receipt)+(outcome.submit?'\n[submit-state] '+JSON.stringify(outcome.submit):''),stderr:outcome.stderr||'',timeout:outcome.timeout===true,signal:outcome.signal||''};
      }};
    vm.createContext(box);vm.runInContext(code+';globalThis.run=l4Run;globalThis.validate=l4Validate;',box);
    const validated=box.validate({book:'fixture',platform:platform==='凤凰网'?'fh':'yy',chain:'std',page:'pages/fixture',params:'fixture=1',nc:'【Tfixture-Bfixture-P'+platform+'-PF短-E抖小-FG123】',matIds});
    assert(validated.ok);assert.equal(validated.v.platCN,platform);checks++;
    const result=await box.run(validated.v,
      {acc:'A',confirmReal:true,accSet:'bid-2',accSetContext:context.public,autoSubmit,...(recovering?{recoveryId:'fixture',recoveryAction:'submit-resume'}:{})});
    return {result,records,logs,ledger,sent};
  }
  for(const platform of ['凤凰网','宜阅']) {
    const resumed=await run(platform,{state:'verified',exit:0,submit:{status:'verified',requested:true,taskId:'123456',reason:'verified'}},{autoSubmit:true,matIds:[123],recovering:true});assert.equal(resumed.result.ok,true);assert.deepEqual(resumed.ledger,['recover-original']);assert.equal(resumed.sent[0].CL_RECOVERY_ACTION,'submit-resume');checks++;
    for(const options of [{autoSubmit:true},{autoSubmit:true,matIds:[123],missingDependency:true}]) {
      const rejected=await run(platform,{state:'verified',exit:0},options);
      assert.equal(rejected.sent.length,0);assert.equal(rejected.ledger.length,0);assert.match(rejected.result.error,/submit-materials-required|submit-dependency-missing/);checks++;assert(rejected.logs.some(x=>x.startsWith('[l4submit] requested=true')));checks++;
    }
    for(const state of [{status:'verified',requested:true,taskId:'123456',reason:'verified'},{status:'unknown',requested:true,taskId:'123456',reason:'verification-failed'}]) {
      const submitted=await run(platform,{state:'verified',exit:state.status==='verified'?0:6,submit:state},{autoSubmit:true,matIds:[123]});
      assert.equal(submitted.result.ok,state.status==='verified');assert.equal(submitted.sent[0].CL_SUBMIT,'1');assert.equal(submitted.sent[0].CL_SUBMIT_GO,'1');assert.equal(submitted.records[0].submitState.status,state.status);assert.equal(submitted.result.taskId,'123456');assert.equal(submitted.records[0].taskId,submitted.result.taskId);checks++;assert(submitted.logs.some(x=>x.includes('[l4submit] requestId=')&&x.includes('status='+state.status)&&x.includes('taskId=123456')));checks++;
    }
    const missingReceipt=await run(platform,{state:'verified',exit:0},{autoSubmit:true,matIds:[123]});
    assert.equal(missingReceipt.result.ok,false);assert.equal(missingReceipt.result.ledger,'quarantined');assert.equal(missingReceipt.result.submitState.reason,'receipt-missing');checks++;

    const ok=await run(platform,{state:'verified',exit:0});assert(ok.result.ok);assert.deepEqual(ok.ledger,['alloc','ok']);assert.equal(ok.records[0].reason,'ok');checks++;
    const fail=await run(platform,{state:'not-sent',exit:2,stderr:'平台缺已配置小程序 password=fixture-secret token=fixture-token cookie=fixture-cookie'});
    assert.equal(fail.result.ledger,'released');assert.deepEqual(fail.ledger,['alloc','release']);assert.equal(fail.records[0].reason,'missing-miniapp');
    assert.equal(fail.result.diagnosticId,fail.records[0].requestId);assert(fail.logs.some(x=>x.includes(fail.result.diagnosticId)));for(const secret of ['fixture-secret','fixture-token','fixture-cookie']) assert(!JSON.stringify(fail.records).includes(secret));checks++;
    const submit=await run(platform,{state:'verified',exit:6,stderr:'cl-submit submit-failed'});assert(!submit.result.ok);assert.equal(submit.result.saveState,'verified');assert.equal(submit.result.ledger,'quarantined');assert.deepEqual(submit.ledger,['alloc','fail']);assert.equal(submit.records[0].reason,'submit-failed');checks++;
    const unknown=await run(platform,{state:'unknown',exit:1,stderr:'strategySave failed'});assert(!unknown.result.ok);assert.equal(unknown.result.ledger,'quarantined');assert.deepEqual(unknown.ledger,['alloc','fail']);assert.equal(unknown.records[0].reason,'save-failed');checks++;
    const timeout=await run(platform,{state:'unknown',exit:null,timeout:true,signal:'SIGKILL'});assert(!timeout.result.ok);assert.equal(timeout.result.ledger,'quarantined');assert.deepEqual(timeout.ledger,['alloc','fail']);assert.equal(timeout.records[0].reason,'operation-timeout');assert.equal(timeout.records[0].signal,'SIGKILL');checks++;
    const write=await run(platform,{state:'verified',exit:0},{brokenWrite:true});assert(write.result.ok);assert.deepEqual(write.ledger,['alloc','ok']);assert.equal(write.records.length,0);checks++;
    const stale=await run(platform,{state:'verified',exit:0},{mutate:e=>{e.clTpl[platform]='fixture-changed';}});assert.equal(stale.result.error,'acc-set-context-changed');assert.equal(stale.sent.length,0);assert.equal(stale.ledger.length,0);checks++;
    const missing=fixture(platform);delete missing.plats[platform].miniapp;assert.throws(()=>makeRunContext(missing,{id:missing.id,acc:'A',chain:'std',platform}),/小程序/);checks++;
    const context=makeRunContext(fixture(platform),{id:'bid-2',acc:'A',chain:'std',platform});
    for(const bad of [{ACCOUNT:'B',L1_CHAIN:'std'},{ACCOUNT:'A',L1_CHAIN:'nb'}]) {assert.throws(()=>readRunContext({...bad,L1_ACC_SET:'bid-2',L1_ACC_SET_CONTEXT:context.encoded}),/不匹配/);checks++;}
  }
} finally {
  for(const key of Object.keys(process.env)) if(!(key in savedEnv)) delete process.env[key];Object.assign(process.env,savedEnv);fs.rmSync(tmp,{recursive:true,force:true});
}
console.log('panel-l4-contract: '+checks+'/'+checks+' passed; actual controller and miniapp consumers, inert platform and ledger');
