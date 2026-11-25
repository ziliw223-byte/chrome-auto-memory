// Actual runtime authentication with an injected child result; synthetic values, no Chrome or platform requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSessionRuntime } from './account-session-runtime.mjs';
import { createAccountSessionManager } from './account-session-manager.mjs';
let checks=0;const check=fn=>{fn();checks++};
const root=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-auth-contract-'));
const worker={account:'A',platform:'七猫',profile:'accworker-fixture',port:31991,chromePid:1};
const credentials={account:'fixture-user',password:'fixture-secret-never-returned'};
const hosts={点众:'admin.wqxsw.com',七猫:'new-media-fx.qimao.com',掌阅:'gaia.zhangyue.com',宜阅:'yft.onefun.net',创量:'cl.mobgi.com'};
const contract=(platform='七猫')=>({ok:true,retained:true,port:worker.port,sessionVersion:'fixture-v1',whoami:platform==='创量'?undefined:'fixture-native',authProof:'a'.repeat(64),authFingerprint:['宜阅','创量'].includes(platform)?'':'fixture-native',verifiedHost:hosts[platform]});
let lastExpectedId;
let currentVersion='fixture-v1',child={exitCode:0,stdout:JSON.stringify(contract())},duringSpawn=()=>{},calls=0;
const records=new Map();
const runtime=createSessionRuntime({root,chrome:{},records,version:()=>currentVersion,verify:async()=>({ok:true}),spawn:async(file,args,env,budget)=>{calls++;assert.equal(path.basename(file),'cred-login-test.mjs');assert.equal(env.LOGIN_TEST_PORT,String(worker.port));assert.equal(env.LOGIN_TEST_MANAGED,'1');assert.equal(budget,450000);lastExpectedId=env.LOGIN_TEST_EXPECTED_ID;duringSpawn();return child;}});
const run=async(parsed=contract(),extra={},platform='七猫')=>{currentVersion='fixture-v1';duringSpawn=()=>{};child={exitCode:0,stdout:JSON.stringify(parsed),...extra};return runtime.authenticate(worker,platform,credentials,'');};
try {
  for(const platform of Object.keys(hosts)){const result=await run(contract(platform),{},platform);check(()=>assert.equal(result.ok,true));check(()=>assert.equal(result.receipt.verifiedHost,hosts[platform]));check(()=>assert(!JSON.stringify(result).includes(credentials.password)));}
  const invalid=[{retained:false},{port:worker.port+1},{port:String(worker.port)},{authProof:''},{authProof:'not-a-hash'},{whoami:''},{whoami:13},{authFingerprint:''},{verifiedHost:''},{verifiedHost:'evil.invalid'},{verifiedHost:hosts.七猫+'.evil.invalid'},{verifiedHost:hosts.七猫+':443'},{verifiedHost:hosts.七猫+'/'},{verifiedHost:'user@'+hosts.七猫}];
  for(const patch of invalid){const result=await run({...contract(),...patch});check(()=>assert.equal(result.error,'session-publish-failed'));check(()=>assert.equal(result.ok,false));}
  for(const patch of [{sessionVersion:'old-version'},{sessionVersion:undefined}]){const result=await run({...contract(),...patch});check(()=>assert.equal(result.error,'session-stale'));}
  const failed=await run({ok:false,error:'credentials-rejected',detail:credentials.password},{exitCode:1});check(()=>assert.equal(failed.error,'credentials-rejected'));check(()=>assert(!JSON.stringify(failed).includes(credentials.password)));
  const observed=[];
  child={exitCode:1,signal:'SIGTERM',stdout:JSON.stringify({ok:false,error:'run-fail',detail:'login-form-timeout '+credentials.password}),stderr:credentials.password};
  const wrapped=await runtime.authenticate(worker,'七猫',credentials,'',safe=>observed.push(safe));
  check(()=>assert.equal(wrapped.error,'login-form-timeout'));check(()=>assert.equal(wrapped.stage,'auth'));check(()=>assert.equal(wrapped.signal,'SIGTERM'));check(()=>assert.equal(observed.length,1));check(()=>assert.equal(observed[0].reason,'login-form-timeout'));check(()=>assert(!JSON.stringify({wrapped,observed}).includes(credentials.password)));
  for(const extra of [{exitCode:1},{signal:'SIGKILL'},{signal:'SIGTERM'}]){const result=await run(contract(),extra);check(()=>assert.equal(result.error,'test-exit-failed'));check(()=>assert.equal(result.ok,false));}
  for(const extra of [{timeout:true},{timedOut:true},{forced:true}]){const result=await run(contract(),extra);check(()=>assert.equal(result.error,'login-test-budget-exhausted'));}
  const malformed=await run(contract(),{stdout:'not-json '+credentials.password,exitCode:1});check(()=>assert.equal(malformed.error,'test-spawn-fail'));check(()=>assert(!JSON.stringify(malformed).includes(credentials.password)));
  currentVersion='fixture-v1';child={exitCode:0,stdout:JSON.stringify(contract())};duringSpawn=()=>{currentVersion='fixture-v2'};
  const stale=await runtime.authenticate(worker,'七猫',credentials,'');check(()=>assert.equal(stale.error,'session-stale'));check(()=>assert.equal(stale.ok,false));
  // The production manager must not capture, snapshot, or publish a child whose source changed during authentication.
  const key='b'.repeat(64),record={servedAccount:'A',plat:'七猫',slot:'',identity:'fixture-native',sessionVersion:'fixture-v0',createdAt:Date.now()};records.set(key,record);
  let captures=0,writes=0,publishes=0;const set=records.set.bind(records);records.set=(...args)=>{publishes++;return set(...args)};
  const manager=createAccountSessionManager({records,version:()=>currentVersion,acquire:key=>({key}),release:()=>{},alive:async()=>true,owns:async()=>true,launch:async()=>worker,stop:async()=>{},capture:async()=>{captures++;return{}},restore:async()=>{},read:()=>{throw Error('fixture-no-snapshot')},write:()=>{writes++},verify:async()=>({ok:false}),authenticate:runtime.authenticate,workerRecords:new Map(),idleMs:0});
  currentVersion='fixture-v1';const scope={ports:new Map(),releases:[]};
  await assert.rejects(()=>manager.load(key,credentials,scope),/session-stale/);checks++;
  check(()=>assert.equal(lastExpectedId,record.identity));check(()=>assert.equal(captures,0));check(()=>assert.equal(writes,0));check(()=>assert.equal(publishes,0));check(()=>assert.equal(records.get(key),record));
  for(const release of scope.releases.reverse())await release();
  check(()=>assert.deepEqual(fs.readdirSync(root),[]));check(()=>assert(calls>20));
  console.log('runtime-auth-contract: '+checks+'/'+checks+' passed; actual runtime and production manager, synthetic child results, zero platform requests');
} finally {fs.rmSync(root,{recursive:true,force:true})}
