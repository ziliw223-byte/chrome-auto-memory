// 测试会话必须由当前验证代码签发；浏览器端口存活不等于已验证登录。
import fs from 'node:fs';
import {readOceanSession} from './system-session.mjs';
import { readQmIdentity, QM_IDENTITY_ORIGIN } from './qm-identity.mjs';
import { readDzOwner } from './dz-owner.mjs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readDzBindings} from './dz-authswitch.mjs';
import {authFingerprint, retainedProof} from './retained-session.mjs';
import {fhReadSession} from './fh-session.mjs';
import {yyReadSession} from './yy-pool-params.mjs';
export const SESSION_SCHEMA='verified-retained-v3';
const SOURCES=['runner/jz-login-qr.mjs','runner/jz-session.mjs','runner/jz-ticket.mjs','runner/login-wait.mjs','runner/account-session-policy.mjs','runner/browser-session-state.mjs','runner/system-session.mjs','runner/login-session-process.mjs','runner/cred-login-test.mjs','runner/retained-session.mjs','runner/dz-authswitch.mjs','runner/probe-session-guard.mjs','runner/fh-session.mjs','runner/yy-pool-params.mjs','runner/qm-identity.mjs','runner/dz-owner.mjs','runner/dz-login-api.mjs','runner/dz-slot-session.mjs'];
export function probeSessionVersion(root){
  const hash=createHash('sha256').update(SESSION_SCHEMA);
  for(const file of SOURCES)hash.update(file).update(fs.readFileSync(path.join(root,file)));
  return SESSION_SCHEMA+':'+hash.digest('hex');
}
export function sessionReusable(record,version){
  return !!record&&record.sessionVersion===version&&Number.isFinite(record.createdAt)&&record.createdAt>0&&record.createdAt<=Date.now()&&(record.mode==='human'||Date.now()-record.createdAt<=12*60*60*1000)&&Number.isInteger(record.port)&&record.port>0&&record.port<=65535;
}
export function sessionResultReady(result,version){
  return !!result&&result.ok===true&&result.retained===true&&result.sessionVersion===version&&Number.isInteger(result.port)&&result.port>0&&result.port<=65535;
}

// 仅验证当前会话；失败不重登、不换口、不关实例。点众每次复用前实读同一绑定接口。
export async function checkVerifiedSession(record,version,{fetcher=fetch,Socket=globalThis.WebSocket,ms=8000}={}){
  if(!sessionReusable(record,version))return{ok:false,reason:'session-stale'};
  let socket,timer,id=0,observedAuthorization='';const pending=new Map();
  const timed=work=>new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('session-check-timeout')),ms);let task;try{task=work()}catch(e){clearTimeout(timeout);reject(e);return}Promise.resolve(task).then(v=>{clearTimeout(timeout);resolve(v)},e=>{clearTimeout(timeout);reject(e)});});
  try{
    const r=await fetcher('http://127.0.0.1:'+record.port+'/json/version',{signal:AbortSignal.timeout(ms)});
    if(!r.ok)return{ok:false,reason:'session-port-down'};
    if(!record.authProof)return{ok:false,reason:'session-auth-proof-missing'};
    const list=await(await fetcher('http://127.0.0.1:'+record.port+'/json/list',{signal:AbortSignal.timeout(ms)})).json();
    const hosts={七猫:new URL(QM_IDENTITY_ORIGIN).hostname,点众:'admin.wqxsw.com',掌阅:'gaia.zhangyue.com',知乎:'ecom.zhihu.com',番茄:'www.changdupingtai.com',边锋:'nds.sweetystory.com',凤凰网:'cp.yc.ifeng.com',宜阅:record.verifiedHost,创量:'cl.mobgi.com',巨量:'business.oceanengine.com'};
    const host=hosts[record.plat];
    if(!host)return{ok:false,reason:'identity-verification-unsupported'};
    const page=list.find(p=>{try{return p.type==='page'&&new URL(p.url).hostname===host&&!/login|signin/i.test(new URL(p.url).pathname)}catch{return false}});
    if(!page||!record.loginAccount)return{ok:false,reason:'login-required'};
    socket=new Socket(page.webSocketDebuggerUrl);
    await timed(()=>new Promise((res,rej)=>{socket.onopen=res;socket.onerror=()=>rej(new Error('session-ws-failed'))}));
    socket.onmessage=event=>{let m;try{m=JSON.parse(String(event.data))}catch{return}if(m.method==='Network.requestWillBeSent'){const req=m.params?.request;try{if(new URL(req.url).origin==='https://nds.sweetystory.com')observedAuthorization=req.headers?.Authorization||req.headers?.authorization||observedAuthorization;}catch{}}const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error||m.result?.exceptionDetails?p.reject(new Error('session-evaluate-failed')):p.resolve(p.raw?m.result:m.result?.result?.value);};
    const command=(method,params={})=>timed(()=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject,raw:method!=='Runtime.evaluate'});socket.send(JSON.stringify({id:n,method,params}));}));
    const ev=expression=>command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    const ctx={ev,send:command,ws:socket};
    const stableIdentity=['点众','七猫','掌阅','知乎','边锋','凤凰网','宜阅','巨量'].includes(record.plat);
    // Issuance proof remains mandatory; mutable analytics/storage is not a principal identifier.
    // FQ and system sessions without a reliable native whoami retain conservative state binding.
    if(!stableIdentity&&await retainedProof(ctx)!==record.authProof)return{ok:false,reason:'account-mismatch'};
    if(record.plat==='巨量'){if(!record.authFingerprint)return{ok:false,reason:'session-auth-proof-missing'};await readOceanSession(ctx,{expectedProof:record.authFingerprint});}
    if(record.plat==='七猫'){
      if(!record.identity)return{ok:false,reason:'identity-anchor-required'};
      await readQmIdentity(ctx,{expectedId:record.identity,timeoutMs:ms});
    }
    if(['掌阅','知乎','番茄'].includes(record.plat)){
      const actual=await authFingerprint(ctx,record.plat,record.loginAccount,ms);
      if(!record.authFingerprint||actual!==record.authFingerprint)return{ok:false,reason:'account-mismatch'};
    }
    if(record.plat==='点众'){
      if(!record.identity)return{ok:false,reason:'identity-anchor-required'};
      if (record.mode !== 'human' || record.authFingerprint !== 'dz-manual-owner-v1') {
        const bindings=await readDzBindings(ev);
        if(!bindings.some(row=>row.账号===record.loginAccount))return{ok:false,reason:'account-mismatch'};
      }
      await readDzOwner(ev,{expectedId:record.identity});
    }
    if(record.plat==='边锋'){
      await command('Network.enable');
      await command('Page.reload',{ignoreCache:false});
      const end=Date.now()+ms;
      while(!observedAuthorization&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,100));
      if(!observedAuthorization)return{ok:false,reason:'whoami-unavailable'};
      ctx.swAuthorization=observedAuthorization;
      if(await authFingerprint(ctx,'边锋',record.loginAccount,ms)!==record.authFingerprint)return{ok:false,reason:'account-mismatch'};
    }
    if(record.plat==='凤凰网'){
      if(!record.identity)return{ok:false,reason:'identity-anchor-required'};
      const actual=await fhReadSession(ev,{idAnchor:record.identity,authOnly:true});
      if(actual.whoami!==record.identity)return{ok:false,reason:'account-mismatch'};
    }
    if(record.plat==='宜阅'){
      if(!record.identity)return{ok:false,reason:'identity-anchor-required'};
      await yyReadSession(ev,{baseUrl:'https://'+record.verifiedHost,expectedIdentity:record.identity,fetcher,timeoutMs:ms});
    }
    return{ok:true};
  } catch (error) {
    const message = String(error.message || '');
    const reason = error.code === 'login-required' ? 'login-required'
      : /mismatch|账号|身份不一致/.test(message) ? 'account-mismatch' : 'session-check-failed';
    // Keep the public refusal category. Only native reader codes may travel with it.
    const detail = record.plat === '七猫' && /^(?:qm-(?:identity-[a-z-]+|account-mismatch)|session-(?:check-timeout|ws-failed|evaluate-failed))$/.test(message)
      ? message : undefined;
    return { ok: false, reason, ...(detail && { detail }) };
  }
  finally{try{socket?.close()}catch{}pending.clear();}
}
