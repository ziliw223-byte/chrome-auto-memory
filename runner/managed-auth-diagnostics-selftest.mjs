// Actual panel callback, runtime authentication and manager over loopback HTTP; synthetic child only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createSessionRuntime} from './account-session-runtime.mjs';
import {createAccountSessionManager} from './account-session-manager.mjs';
import {beginAccsetDiagnostic,diagnosticReason,diagnosticStage} from './accset-diagnostics.mjs';
const source=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
const post=source.indexOf("if (req.method === 'POST' && url.pathname === '/api/accsets') {");
const a=source.indexOf('      let body; try { body = JSON.parse(raw); }',post),b=source.indexOf('\n    });\n    return;\n  }\n  // L1 候选探针',a);assert(a>post&&b>a);
const callback=source.slice(a,b),secret='fixture-private-password-never-returned',key='a'.repeat(64);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-auth-diagnostics-'));
let checks=0;const check=fn=>{fn();checks++};
const contract={ok:true,retained:true,port:31991,sessionVersion:'fixture-v1',whoami:'fixture-native',authProof:'a'.repeat(64),authFingerprint:'fixture-native',verifiedHost:'new-media-fx.qimao.com'};
const cases=[
 {name:'wrapped-form',child:{exitCode:1,stdout:JSON.stringify({ok:false,error:'run-fail',detail:'login-form-timeout '+secret,qmPage:{host:'new-media-fx.qimao.com',path:'/backend/login',inputs:['手机号',secret],title:secret,unexpected:secret}})},reason:'login-form-timeout',stage:'auth'},
 {name:'wrapped-retain',child:{exitCode:1,stdout:JSON.stringify({ok:false,error:'run-fail',detail:'retention-auth-proof-missing '+secret})},reason:'retention-auth-proof-missing',stage:'retain'},
 {name:'wrong-origin',child:{exitCode:1,stdout:JSON.stringify({ok:false,error:'run-fail',detail:'点众绑定账号读取失败 [wrong-origin]（HTTP 0）；'+secret})},reason:'dz-bindings-wrong-origin',stage:'auth'},
 {name:'no-json',child:{exitCode:1,stdout:secret},reason:'test-spawn-fail',stage:'auth'},
 {name:'timeout',child:{exitCode:null,signal:'SIGKILL',timeout:true,stdout:secret},reason:'login-test-budget-exhausted',stage:'auth'},
 {name:'nonzero-success',child:{exitCode:1,stdout:JSON.stringify(contract)},reason:'test-exit-failed',stage:'retain'},
 {name:'stale',child:{exitCode:0,stdout:JSON.stringify({...contract,sessionVersion:'old'})},reason:'session-stale',stage:'publish'},
 {name:'incomplete',child:{exitCode:0,stdout:JSON.stringify({...contract,retained:false})},reason:'session-publish-failed',stage:'publish'}
];
try {for(const reused of [false,true])for(const test of cases){
 const rows=[],records=new Map(),worker={account:'A',platform:'七猫',profile:'accworker-fixture',port:31991,chromePid:1};
 const prior={servedAccount:'A',plat:'七猫',slot:'',identity:'fixture-native',sessionVersion:'old',createdAt:1};if(reused)records.set(key,prior);
 let captures=0,writes=0,publishes=0,stops=0,running=false;const originalSet=records.set.bind(records);records.set=(...args)=>{publishes++;return originalSet(...args)};
 const runtime=createSessionRuntime({root,chrome:{},records,version:()=> 'fixture-v1',verify:async()=>({ok:false}),spawn:async()=>({...test.child,stderr:secret})});
 const manager=createAccountSessionManager({records,version:()=> 'fixture-v1',acquire:key=>({key}),release(){},alive:async()=>running,owns:async()=>true,launch:async()=>{running=true;return worker},stop:async()=>{stops++;running=false},capture:async()=>{captures++;return{}},restore:async()=>{},read:()=>{throw Error('fixture-no-snapshot')},write:()=>{writes++},verify:async()=>({ok:false}),authenticate:runtime.authenticate,workerRecords:new Map(),idleMs:0});
 const context={CUSTOMER_PANEL:true,windowsCustomer:true,ACC_SET_PLATS:['七猫'],resolveLoginTestKey:async()=>key,path,JSON,Map,Set,Number,String,Date,process:{env:{L1_PROBE_ALLOW:'1'}},L4_ACC:()=>['A'],accSetsSupported:()=>true,accSetPlatforms:()=>['七猫'],AF_LOGIN_PLATS:new Set(['七猫']),beginAccsetDiagnostic:(_root,meta)=>beginAccsetDiagnostic(root,meta,{write:row=>rows.push(row)}),diagnosticReason,diagnosticStage,ACC_PROBE_BUSY:new Set(),fhL1Busy:false,LOGIN_TEST_SESSIONS:records,LOGIN_TEST_ACTIVE:new Set(),LOGIN_TEST_USES:new Map(),ACCOUNT_WORK:new AsyncLocalStorage(),PROJECT_ROOT:root,MIME:{'.json':'application/json'},automaticSession:()=>true,loginTestKey:()=>key,getCurrentSessionVersion:()=> 'fixture-v1',retireLegacyAutomatic(){},writeBrowserSnapshot(){writes++},refreshSessionReferences(){publishes++},L4_PORTS:{A:[]},releaseLease(){},l4ArmIdle(){},console:{log(){},error(){}},ACCOUNT_SESSIONS:{workerFor:manager.workerFor,load:manager.load,authenticate:runtime.authenticate,capture:async()=>{captures++;return{}}}};
 context.send=(res,status,text)=>{const result=JSON.parse(text);res.accsetDiagnostic?.finish(result,status);res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({...result,requestId:res.accsetDiagnostic.requestId}));};
 const server=http.createServer((req,res)=>{let raw='';req.on('data',part=>{raw+=part});req.on('end',()=>{const local=Object.assign(Object.create(context),{raw,res});vm.runInContext('(async()=>{'+callback+'})()',vm.createContext(local)).catch(error=>{res.destroy(error)})})});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/accsets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'testlogin',acc:'A',plat:'七猫',account:'fixture-user',password:secret,ownerDraft:'fixture-owner'})});const reply=await response.json();
 check(()=>assert.equal(reply.ok,false));check(()=>assert.equal(reply.error,test.reason,test.name));check(()=>assert.equal(reply.stage,test.stage));check(()=>assert.equal(rows.length,2));check(()=>assert(rows.every(row=>row.requestId===reply.requestId&&row.reason===test.reason&&row.stage===test.stage)));if(test.name==='wrapped-form')check(()=>assert.deepEqual(rows[0].qmPage.inputs,['手机号','other']));check(()=>assert.equal(rows[0].event,'child'));check(()=>assert.equal(rows[1].event,'result'));check(()=>assert(!JSON.stringify({reply,rows}).includes(secret)));check(()=>assert.equal(stops,1));check(()=>assert.equal(running,false));check(()=>assert.equal(captures,0));check(()=>assert.equal(writes,0));check(()=>assert.equal(publishes,0));check(()=>assert.equal(records.get(key),reused?prior:undefined));
 }finally{await new Promise(resolve=>server.close(resolve))}
}
console.log('managed-auth-diagnostics: '+checks+'/'+checks+' passed; production panel callback/runtime/manager over HTTP, synthetic children, zero platform requests');
}finally{fs.rmSync(root,{recursive:true,force:true})}
