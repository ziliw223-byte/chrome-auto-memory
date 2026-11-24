import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createSessionRuntime } from './account-session-runtime.mjs';
import {createAccountSessionManager} from './account-session-manager.mjs';
import {automaticSession,sessionWorkerProfile,sessionReferences} from './account-session-policy.mjs';
import {writeBrowserSnapshot,readBrowserSnapshot,restoreBrowserState,captureBrowserState} from './browser-session-state.mjs';
import {openSessionStore} from './verified-session-store.mjs';
import {cleanupOwnedSessions} from './owned-session-cleanup.mjs';
let checks=0;const check=(value,message)=>{assert(value,message);checks++};
for(const p of ['点众','七猫','掌阅','宜阅','创量'])check(automaticSession(p),p+' automatic');
for(const p of ['番茄','九州','边锋','凤凰网','巨量','知乎'])check(!automaticSession(p),p+' human');
check(sessionWorkerProfile('A','七猫')===sessionWorkerProfile('A','七猫'),'stable profile');
check(sessionWorkerProfile('A','点众','A')!==sessionWorkerProfile('A','点众','B'),'dual slots independent');
check(sessionWorkerProfile('A','创量','','9225')!==sessionWorkerProfile('A','创量','','9236'),'bounded L4 lanes');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'account-session-policy-'));
const snapshotDirectory=path.join(root,'runner','tmp',process.platform==='win32'?'account-session-win-v1':'account-session-v1');
const keyA='a'.repeat(64),keyB='b'.repeat(64),humanKey='c'.repeat(64);
const records=openSessionStore(path.join(root,'receipts.json'));
const base={servedAccount:'A',plat:'七猫',slot:'',port:31000,profile:'credtest-七猫-'+keyA.slice(0,12)+'-fixture',chromePid:123,identity:'native-A',authProof:'proof-A',authFingerprint:'native-A',sessionVersion:'v1',createdAt:Date.now(),mode:'automatic'};
records.set(keyA,base);records.set(keyB,{...base,profile:'credtest-七猫-'+keyB.slice(0,12)+'-fixture',identity:'native-B',authProof:'proof-B',authFingerprint:'native-B'});
let starts=0,auths=0,restores=0,stops=0,current='',rejectAuth=false;const locks=new Set(),workerRecords=new Map();
const dependencies={records,version:()=> 'v2',acquire:key=>{if(locks.has(key))return null;locks.add(key);return{key}},release:lease=>locks.delete(lease.key),alive:async()=>true,owns:async()=>true,
 launch:async({profile,platform,account})=>({profile,platform,account,port:32000+ ++starts,chromePid:444}),stop:async()=>{stops++},capture:async()=>({version:1,url:'https://fixture.invalid/home',origin:'https://fixture.invalid',local:{principal:current},session:{},cookies:[{name:'sid',value:current,domain:'fixture.invalid',path:'/'}]}),
 restore:async(w,s)=>{restores++;current=s.local.principal},read:key=>readBrowserSnapshot(root,key),write:(key,value)=>writeBrowserSnapshot(root,key,value),verify:async record=>({ok:current===record.identity}),
 authenticate:async(w,p,cred)=>{auths++;if(rejectAuth)return{ok:false,error:'fixture-auth-failed'};current=cred.account;return {ok:true,receipt:{identity:current,authProof:'proof-'+current,authFingerprint:current}}},workerRecords,idleMs:0};
const manager=createAccountSessionManager(dependencies);const scope=()=>({ports:new Map(),releases:[]});const finish=async s=>{for(const r of s.releases.reverse())await r()};
try{
 const occupiedPort = 31001, replacementPort = 31002;
 const occupiedWorker = { profile:sessionWorkerProfile('A','七猫','','main'), platform:'七猫', account:'A', port:occupiedPort, chromePid:321 };
 const relocatedWorkers = new Map([[occupiedWorker.profile, occupiedWorker]]);
 const relocated = createAccountSessionManager({ ...dependencies, records:new Map(), workerRecords:relocatedWorkers, relocateOccupiedPort:true,
   owns:async worker => worker.port === replacementPort,
   launch:async options => {
     assert.equal(options.port, undefined);
     return { ...options, port:replacementPort, chromePid:654 };
   },
   registerWorker:async (worker, previous) => {
     assert.equal(previous, occupiedWorker);
     assert(!locks.has('port:'+occupiedPort));
     assert(locks.has('port:'+replacementPort));
     relocatedWorkers.set(worker.profile,worker);
   },
   stop:async () => assert.fail('Do not close the original listener')
 });
 const collisionScope = { ...scope(), kind:'accset-testlogin' };
 const replacement = await relocated.workerFor('七猫','A','',collisionScope);
 check(replacement.port===replacementPort,'test login moves to a free port');
 replacement.loadedKey=keyA;
 await finish(collisionScope);
 check(locks.size===0 && relocatedWorkers.get(occupiedWorker.profile)===replacement,'replacement is retained and both leases are released');
 if (process.platform === 'win32') {
   const server=net.createServer(socket => socket.end('foreign listener'));
   await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
   const port=server.address().port;
   const fixtureRoot=path.join(root,'port-conflict');
   let launchedPort;
   const runtime=createSessionRuntime({
     root:fixtureRoot, records:new Map(),
     chrome:{
       profilePath:profile => path.join(fixtureRoot,profile),
       probePort:async candidate => candidate===launchedPort,
       ensureProfileDir:async () => {},
       launchChrome:async candidate => { launchedPort=candidate; },
       killPort:async () => assert.fail('The other listener should not be closed')
     },
     spawnProcess:() => {
       const child=new EventEmitter();
       child.stdout=new PassThrough();
       queueMicrotask(() => {
         child.stdout.end(JSON.stringify([{pid:654,name:'chrome.exe',
           commandLine:`chrome.exe --remote-debugging-port=${launchedPort} --user-data-dir="${path.join(fixtureRoot,occupiedWorker.profile)}"`}]));
         child.emit('close',0,null);
       });
       return child;
     }
   });
   try {
     await runtime.registerWorker({ ...occupiedWorker, port });
     const first=scope(), chosen=await runtime.workerFor('七猫','A','',first);
     check(chosen.port!==port && chosen.chromePid===654,'an occupied non-CDP port is bypassed');
     await finish(first);
     const savedWorker=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'runner/tmp/account-session-workers-v1.json'),'utf8')).workers[0];
     check(savedWorker.port===chosen.port && savedWorker.chromePid===654,'new port and PID are persisted together');
     check(server.listening,'existing service still owns the original port');
   } finally { await new Promise(resolve => server.close(resolve)); }
 }
 let s=scope();let selected=await manager.load(keyA,{account:'native-A',password:'fixture-secret'},s);check(starts===1&&auths===1&&selected.profile.startsWith('accworker-'),'first authentication creates one shared worker');
 await assert.rejects(()=>manager.load(keyB,{account:'native-B',password:'fixture-secret'},scope()),/busy/);checks++;
 await assert.rejects(()=>manager.load(keyB,{account:'native-B',password:'fixture-secret'},s),/identity-in-use/);checks++;
 await finish(s);check(locks.size===0,'scope releases all leases');
 s=scope();selected=await manager.load(keyB,{account:'native-B',password:'fixture-secret'},s);check(starts===1&&auths===2,'second identity reuses same process');await finish(s);
 s=scope();await manager.load(keyA,{account:'native-A',password:'fixture-secret'},s);check(current==='native-A'&&auths===2&&restores===1,'first identity restores its own state');await finish(s);
 const restarted=createAccountSessionManager({...dependencies,records:openSessionStore(path.join(root,'receipts.json'))});s=scope();await restarted.load(keyB,{account:'native-B',password:'fixture-secret'},s);check(starts===1&&auths===2&&current==='native-B','panel restart restores same worker and private snapshot');await finish(s);
 fs.rmSync(path.join(snapshotDirectory,keyA+'.json'));rejectAuth=true;s=scope();await assert.rejects(()=>manager.load(keyA,{account:'native-A',password:'fixture-secret'},s),/fixture-auth-failed/);checks++;await finish(s);check(locks.size===0,'failed authentication releases lease');rejectAuth=false;
 const snapshot=readBrowserSnapshot(root,keyB);
 if(process.platform==='win32')check(fs.existsSync(path.join(snapshotDirectory,keyB+'.json')),'snapshot restored from Windows private directory');
 else check((fs.statSync(path.join(snapshotDirectory,keyB+'.json')).mode&0o077)===0,'snapshot mode 0600');
 const saved=fs.readFileSync(path.join(root,'receipts.json'),'utf8');check(!saved.includes('fixture-secret')&&!saved.includes('cookies'),'receipt excludes password and cookies');
 const tokenOnly=await captureBrowserState({ev:async expression=>expression.startsWith('({url:')?{url:'https://gaia.zhangyue.com/home',origin:'https://gaia.zhangyue.com',local:{token:'fixture-token'},session:{}}:expression.includes('path:location.pathname')?{origin:'https://gaia.zhangyue.com',path:'/home'}:expression.includes('token:localStorage.getItem')?{origin:'https://gaia.zhangyue.com',token:'fixture-token'}:'fixture-gaia-agent',send:async()=>({cookies:[]})});check(tokenOnly.cookies.length===0&&tokenOnly.gaiaAuth?.identity==='fixture-gaia-agent','Gaia token-only snapshot requires native identity proof');
 const calls=[];const ctx={page:{id:'one'},pages:[{id:'one',type:'page',url:'https://old.invalid/'},{id:'two',type:'page',url:'https://old.invalid/tab'}],send:async(method,params)=>{calls.push({method,params});return method==='Page.addScriptToEvaluateOnNewDocument'?{identifier:'fixture'}:{}},ev:async expr=>expr==='location.origin'?'https://old.invalid':true};
 await restoreBrowserState(ctx,snapshot);check(calls.findIndex(c=>c.method==='Network.clearBrowserCookies')<calls.findIndex(c=>c.method==='Network.setCookies'),'old cookies cleared before restore');check(calls.some(c=>c.method==='Target.closeTarget'&&c.params.targetId==='two'),'old background tab closed');check(calls.some(c=>c.method==='Storage.clearDataForOrigin'),'old storage cleared');check(calls.at(-1).method==='Page.removeScriptToEvaluateOnNewDocument','restore script removed');
 const human={...base,plat:'番茄',mode:'human',profile:'credtest-番茄-'+humanKey.slice(0,12)+'-fixture',ownerDraft:'draft',savedReferences:['bid-2']};const hmap=new Map([[humanKey,human]]);
 let closed=0;const result=await cleanupOwnedSessions({owner:'draft',candidates:[...hmap],sessions:hmap,active:new Set(),busyPlatforms:new Set(),inUse:new Map(),close:async()=>{closed++},alive:async()=>false,remove:async()=>true});check(closed===0&&result.skipped===1,'saved manual window survives save cleanup');
 const keys=sessionReferences([{acc:'A',id:'bid-2',plats:{番茄:{account:'u',password:'p'},九州:{sessionKey:humanKey}},sysCred:{cl:{account:'c',password:'p'}}}],(p,s,u)=>p+u);check(keys.has('番茄u')&&keys.has('创量c')&&keys.has(humanKey),'references include L1, L4 and Jiuzhou');
 const panel=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');const a=panel.indexOf('async function selectedSession('),b=panel.indexOf('const l4PortLeases =',a);
 const stub={reserveL1Port:async(scope,take)=>take(),retireLegacyAutomatic:()=>{},LOGIN_TEST_SESSIONS:new Map([[keyA,{...base,mode:'automatic'}]]),resolveLoginTestKey:async()=>keyA,ACCOUNT_WORK:{getStore:()=>s},automaticSession,ACCOUNT_SESSIONS:{load:async()=>({...base,mode:'automatic',port:39999})},LOGIN_TEST_USES:new Map(),holdWorkPort:()=>{},ownsLoginTestProcess:async()=>true,verifiedLoginTestSession:async()=>({ok:true}),probeSpawn:async()=>({exitCode:0}),path,PROJECT_ROOT:root};
 s=scope();const consumed=await vm.runInNewContext(panel.slice(a,b)+';selectedSession("七猫","A",{account:"native-A",password:"fixture-secret"})',stub);check(consumed.ok&&consumed.port===39999,'actual production consumer uses selected shared session');
 // Exercise the L1 Panel consumer and the actual L8 handoff copy without live credentials.
 const {followContract}=await import('./panel/l1-l4-contract.mjs');
 const {followResultCopy}=await import('./panel/l8-material-title.mjs');
 for (const [stage,detail,override] of [
   ['snapshot-read','snapshot-file-missing',{read(){throw Object.assign(Error('private fixture path'),{code:'ENOENT'})}}],
   ['snapshot-read','snapshot-owner-mismatch',{read:()=>({...snapshot,platform:'other'})}],
   ['snapshot-restore','snapshot-restore-failed',{restore(){throw Error('private fixture contents')}}],
   ['identity-check','qm-identity-body-read-failed',{verify:async()=>({ok:false,reason:'session-check-failed',detail:'qm-identity-body-read-failed'})}],
 ]) {
   const localScope={...scope(),kind:'l1'};
   const localManager=createAccountSessionManager({...dependencies,...override,
     read:override.read || (()=>({...snapshot,key:keyA})), workerRecords:new Map(),
     authenticate:()=>assert.fail('L1 must only restore')});
   const localStub={...stub,ACCOUNT_WORK:{getStore:()=>localScope},ACCOUNT_SESSIONS:localManager,
     console:{error:message=>{assert(message.includes('stage='+stage));assert(message.includes('detail='+detail));}}};
   try {
     const refusal=await vm.runInNewContext(panel.slice(a,b)+';selectedSession("七猫","A",{account:"native-A",password:"fixture-secret"})',localStub);
     const {reason}=followContract(refusal,{book:'fixture',platform:'qm'});
     check(refusal.error==='login-test-required' && reason.includes(detail) && !reason.includes('private'),stage+' safe L8 detail');
     check(followResultCopy({stage:'l1',status:'failed',reason},'fixture')==='七猫会话核验失败',stage+' L8 summary');
   } finally {await finish(localScope)}
 }
 const start=panel.indexOf('async function l4RunGatedOnce('),end=panel.indexOf('// Recovery permissions',start)>=0?panel.indexOf('// Recovery permissions',start):panel.indexOf('// ── 总控端口 API',start);let gotVirtual=false,ran=0;
 const gated={l4Run:async(v,o)=>o.preflightOnly?{ok:true}:(ran++,{ok:true}),bSetOf:()=>({id:'bid-fixture',builtin:false}),l4TakePort:async(a,virtual)=>{gotVirtual=virtual;return 9225},l4Busy:new Set([9225]),l4PortLeases:new Map(),releaseLease:()=>{},l4ArmIdle:()=>{throw Error('custom session must not arm old port')},console:{log(){}}};
 const gatedResult=await vm.runInNewContext(panel.slice(start,end)+';l4RunGatedOnce({}, {acc:"A",accSet:"bid-fixture"})',gated);check(gatedResult.ok&&gotVirtual&&ran===1,'custom L4 uses logical lane without old production Chrome');
 console.log('account-session-policy: '+checks+'/'+checks+' passed; synthetic identities, production consumer, no platform requests');
}finally{fs.rmSync(root,{recursive:true,force:true})}
