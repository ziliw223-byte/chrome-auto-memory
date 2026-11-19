import fs from 'node:fs';
import { diagnosticReason, diagnosticStage } from './accset-diagnostics.mjs';
import { sessionResultReady } from './probe-session-guard.mjs';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { createAccountSessionManager } from './account-session-manager.mjs';
import { captureBrowserState, restoreBrowserState, connectSessionPage, readBrowserSnapshot, writeBrowserSnapshot } from './browser-session-state.mjs';
import { findOwnedSessionProcess } from './login-session-process.mjs';
import { acquireLease, releaseLease } from './operation-lease.mjs';
export function createSessionRuntime({root,chrome,records,version,verify,spawn}) {
  const registry=path.join(root,'runner/tmp/account-session-workers-v1.json');
  let workers=[];try{workers=JSON.parse(fs.readFileSync(registry,'utf8')).workers;if(!Array.isArray(workers))throw Error('invalid-workers')}catch(e){if(e.code!=='ENOENT')throw Error('session-worker-registry-invalid')}
  const workerRecords=new Map(workers.map(w=>{if(!/^accworker-[\p{L}\p{N}_-]+$/u.test(w.profile)||!Number.isInteger(w.port)||w.port<1024||w.port>65535||!Number.isInteger(w.chromePid))throw Error('session-worker-record-invalid');return[w.profile,w]}));
  let previous;try{previous=fs.readFileSync(registry,'utf8')}catch(e){if(e.code!=='ENOENT')throw e;previous=null}
  const set=workerRecords.set.bind(workerRecords);workerRecords.set=(key,value)=>{let current;try{current=fs.readFileSync(registry,'utf8')}catch(e){if(e.code!=='ENOENT')throw e;current=null}if(current!==previous)throw Error('session-worker-registry-changed');set(key,value);const bytes=JSON.stringify({version:1,workers:[...workerRecords.values()].map(({profile,port,chromePid,platform,account})=>({profile,port,chromePid,platform,account}))});fs.mkdirSync(path.dirname(registry),{recursive:true,mode:0o700});const temp=registry+'.write-'+randomUUID();try{fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});fs.renameSync(temp,registry);previous=bytes}finally{fs.rmSync(temp,{force:true})}return workerRecords};
  const processId=w=>findOwnedSessionProcess({profilePath:chrome.profilePath(w.profile),port:w.port});
  const owns=async w=>Number.isInteger(w.chromePid)&&await processId(w)===w.chromePid;
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const alive=port=>chrome.probePort(port,1200);
  const launch=async ({profile,platform,account,port})=>{
    if(!port){const server=net.createServer();await new Promise((res,rej)=>{server.on('error',rej);server.listen(0,'127.0.0.1',res)});port=server.address().port;await new Promise(res=>server.close(res))}
    await chrome.ensureProfileDir(profile);
    await chrome.launchChrome(port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+chrome.profilePath(profile),'--headless=new','--window-size=1400,900','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--disable-gpu','--renderer-process-limit=2','about:blank']);
    for(let n=0;n<60;n++){if(await alive(port)){const w={profile,platform,account,port};w.chromePid=await processId(w);if(w.chromePid)return w}await wait(500)}
    throw Error('session-worker-launch-failed');
  };
  const capture=async w=>{const hosts={创量:'cl.mobgi.com',点众:'admin.wqxsw.com',七猫:'new-media-fx.qimao.com',掌阅:'gaia.zhangyue.com'};const ctx=await connectSessionPage(w.port,{host:hosts[w.platform]||''});try{return await captureBrowserState(ctx)}finally{ctx.close()}};
  const restore=async(w,s)=>{const ctx=await connectSessionPage(w.port);try{await restoreBrowserState(ctx,s)}finally{ctx.close()}};
  const authenticate=async(w,platform,credentials,slot,onAuthentication)=>{
    const result=await spawn(path.join(root,'runner/cred-login-test.mjs'),[platform,...(slot?['--slot',slot]:[])],{ACCOUNT:w.account,LOGIN_TEST_USER:credentials.account,LOGIN_TEST_PASS:credentials.password,LOGIN_TEST_KEEP:'1',LOGIN_TEST_MANAGED:'1',LOGIN_TEST_PROFILE:w.profile,LOGIN_TEST_PORT:String(w.port)},450000);
    let parsed;for(const line of String(result.stdout||'').trim().split('\n').reverse()){try{parsed=JSON.parse(line);break}catch{}}
    const child={exitCode:Number.isInteger(result.exitCode)?result.exitCode:null,signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV','SIGINT'].includes(result.signal)?result.signal:'',timeout:result.timeout===true||result.timedOut===true||result.forced===true||result.killed===true};
    const publish=(ok,error,stage=diagnosticStage(parsed||{},'auth'))=>{const safe={ok,...child,stage,reason:ok?'ok':error,retained:ok&&parsed?.retained===true};try{onAuthentication?.(safe)}catch{}return ok?{...safe}:{...safe,error};};
    if(child.timeout)return publish(false,'login-test-budget-exhausted');
    if(result.exitCode!==0||result.signal||!parsed?.ok){const reason=diagnosticReason(parsed?.ok?{error:'test-exit-failed'}:parsed||{error:'test-spawn-fail'});return publish(false,reason==='unclassified-failure'?'automatic-login-failed':reason);}
    // A child signs its own source version; never promote an older receipt to the parent's current version.
    const currentVersion=version();
    if(parsed.sessionVersion!==currentVersion)return publish(false,'session-stale','publish');
    const hosts={创量:'cl.mobgi.com',点众:'admin.wqxsw.com',七猫:'new-media-fx.qimao.com',掌阅:'gaia.zhangyue.com'};
    const host=typeof parsed.verifiedHost==='string'?parsed.verifiedHost:'';
    let validHost=false;try{const url=new URL('https://'+host);validHost=!!host&&url.hostname===host&&!url.port&&!url.username&&!url.password&&url.pathname==='/'&&(!hosts[platform]||host===hosts[platform]);}catch{}
    const nativeIdentity=['点众','七猫','掌阅','宜阅'].includes(platform);
    const fingerprintRequired=['点众','七猫','掌阅'].includes(platform);
    if(!sessionResultReady(parsed,currentVersion)||parsed.port!==w.port||!/^[a-f0-9]{64}$/.test(parsed.authProof||'')||!validHost||(nativeIdentity&&(typeof parsed.whoami!=='string'||!parsed.whoami))||(fingerprintRequired&&(typeof parsed.authFingerprint!=='string'||!parsed.authFingerprint)))return publish(false,'session-publish-failed','publish');
    return{...publish(true,'','retain'),parsed,receipt:{identity:String(parsed.whoami||''),authProof:String(parsed.authProof||''),authFingerprint:String(parsed.authFingerprint||''),verifiedHost:String(parsed.verifiedHost||''),form:'headless'}};
  };
  const manager=createAccountSessionManager({records,version,acquire:key=>acquireLease(key,{purpose:'account-session'}),release:releaseLease,alive,owns,launch,stop:w=>chrome.killPort(w.port),capture,restore,read:key=>readBrowserSnapshot(root,key),write:(key,value)=>writeBrowserSnapshot(root,key,value),verify,authenticate,workerRecords});
  for(const worker of workerRecords.values())manager.arm(worker);
  return {...manager,authenticate,capture,workerRecords};
}
