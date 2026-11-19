import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import { retainedProof } from './retained-session.mjs';
import {readDzBindings,browserBindings} from './dz-authswitch.mjs';
import {probeSessionVersion,sessionReusable,sessionResultReady,checkVerifiedSession} from './probe-session-guard.mjs';
let n=0;const check=(v,m)=>{assert.ok(v,m);n++};
const base='https://admin.wqxsw.com';
for(const [label,response,reason]of [
 ['HTTP200 follows login',{status:200,url:base+'/admin/index/login?url=hidden',body:'<html><form><input type="password"></form></html>'},'login-required'],
 ['HTTP200 cached Location login',{status:200,body:'<script>location.href="/admin/index/login?url=hidden";</script>'},'login-required'],
 ['HTTP200 HTML',{status:200,body:'<html>fixture page</html>'},'non-json'],
 ['HTTP200 business error',{status:200,body:'{"code":0,"msg":"fixture-denied"}'},'business-error'],
 ['HTTP403',{status:403,body:'fixture'},'permission-denied'],
 ['HTTP200 wrong shape',{status:200,body:'{"data":[]}'},'invalid-shape'],
 ['HTTP200 malformed row',{status:200,body:'{"rows":[{"username":"fixture"}]}'},'invalid-shape'],
 ['HTTP401',{status:401,body:'fixture'},'login-required'],
 ]){
  const context={URL,location:{origin:base,href:base+'/admin/'},fetch:async()=>({ok:response.status===200,status:response.status,url:response.url||base+'/admin/auth/authswitch/index',text:async()=>response.body})};
  const r=await vm.runInNewContext('('+browserBindings.toString()+')()',context);
  check(!r.ok&&r.reason===reason,label);check(!JSON.stringify(r).includes('hidden')&&!JSON.stringify(r).includes('password'),label+' safe evidence');
  await assert.rejects(()=>readDzBindings(async()=>r),e=>e.code===reason&&!e.message.includes('hidden'));n++;
 }
const response={status:200,url:base+'/admin/auth/authswitch/index',ok:true,text:async()=>JSON.stringify({rows:[{username:'fixture-login',nickname:'fixture-app-branch',password:'must-not-leak',token:'must-not-leak'}]})};
const ev=async expression=>vm.runInNewContext(expression,{URL,location:{origin:base,href:base+'/admin/'},fetch:async()=>response});
const rows=await readDzBindings(ev);check(rows.length===1&&rows[0].账号==='fixture-login'&&rows[0].小程序==='fixture','valid response mapped');check(!JSON.stringify(rows).includes('must-not-leak'),'secrets excluded');
const version=probeSessionVersion(fileURLToPath(new URL('..',import.meta.url)));
const record={plat:'点众',port:36301,createdAt:Date.now()-1000,sessionVersion:version,loginAccount:'fixture-login'};
for(const r of [{...record,sessionVersion:undefined},{...record,sessionVersion:'old-version'},{...record,createdAt:0},{...record,createdAt:Date.now()+100000},{}])check(!sessionReusable(r,version),'old or invalid record rejected');
check(sessionReusable(record,version),'current signed record accepted');check(!sessionResultReady({ok:true,retained:true,port:36301},version),'unsigned reply rejected');check(sessionResultReady({ok:true,retained:true,port:36301,sessionVersion:version},version),'signed reply accepted');
let calls=0,closed=0,mode='ok';
const retainedStorage={origin:base,local:{token:'fixture-only'},session:{}}, retainedCookies=[{name:'fixture',value:'fixture-cookie',domain:'admin.wqxsw.com',path:'/'}];
record.authProof=await retainedProof({send:async()=>({cookies:retainedCookies}),ev:async()=>retainedStorage});
record.authFingerprint=JSON.stringify(['fixture-login']);record.identity='101';
class Socket{
 constructor(){queueMicrotask(()=>this.onopen?.())}
 send(msg){
  const q=JSON.parse(msg);let result;
  if(q.method==='Network.getAllCookies')result={cookies:retainedCookies};
  else{
   const expression=q.params?.expression||'';
   const value=expression.includes('Object.entries(localStorage)')?retainedStorage:expression.includes('const ownerOf=')?{adminId:mode==='owner-wrong'?'202':'101'}:mode==='ok'||mode==='owner-wrong'?{ok:true,accounts:rows}:mode==='wrong'?{ok:true,accounts:[{账号:'other'}]}:{ok:false,status:200,reason:'login-required'};
   result={result:{value}};
  }
  queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:q.id,result})}));
 }
 close(){closed++}
}
const fetcher=async()=>{calls++;return{ok:true,json:async()=>[{type:'page',url:base+'/admin/',webSocketDebuggerUrl:'ws://fixture'}]}};
let r=await checkVerifiedSession({...record,sessionVersion:'old'},version,{fetcher,Socket,ms:20});check(!r.ok&&r.reason==='session-stale'&&calls===0,'old session stops before Chrome');
r=await checkVerifiedSession(record,version,{fetcher,Socket,ms:20});check(r.ok&&closed===1,'reuse requires authenticated binding list');
mode='login';r=await checkVerifiedSession(record,version,{fetcher,Socket,ms:20});check(!r.ok&&r.reason==='login-required'&&closed===2,'HTTP200 login page blocks reuse');
mode='wrong';r=await checkVerifiedSession(record,version,{fetcher,Socket,ms:20});check(!r.ok&&r.reason==='account-mismatch','wrong account blocked');
mode='owner-wrong';r=await checkVerifiedSession(record,version,{fetcher,Socket,ms:20});check(!r.ok&&r.reason==='account-mismatch','matching binding list cannot hide a different live admin owner');
const dz=fs.readFileSync(new URL('./dz-run1.mjs',import.meta.url),'utf8');check(dz.includes('accts = await readDzBindings(ev)'),'real binding probe shares parser');
const retained=fs.readFileSync(new URL('./retained-session.mjs',import.meta.url),'utf8');check(retained.includes('readDzBindings(ctx.ev)'),'retention shares parser');
const cred=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const bind=cred.slice(cred.indexOf('async function dzBindOut()'),cred.indexOf('async function testDianzhong('));
const bindVm=bind.replace("const { spawnSync } = await import('node:child_process');",'const spawnSync = fixtureSpawn;');
for(const [result,reason]of [
 [{status:3,stderr:'fixture-password-must-not-leak'},'dz-bindout-spawn-fail'],
 [{status:0,stdout:'HTML'},'dz-bindout-no-json'],
 [{status:0,stdout:'{"账号":[]}'},'dz-bindout-empty-list'],
 [{status:0,stdout:'{"账号":[{"账号":"other"}]}'},'dz-bindout-account-miss'],
]){
 const context=vm.createContext({fixtureSpawn:()=>result,fileURLToPath:()=>'/fixture/runner.mjs',URL,process:{execPath:'node',env:{}},PORT:36301,CREDS:{user:'fixture-login'}});
 const fn=vm.runInContext(bindVm.replace('new URL(\'./dz-run1.mjs\', import.meta.url)','new URL(\'file:///fixture/runner.mjs\')')+';dzBindOut',context);
 await assert.rejects(fn,e=>e.message.startsWith(reason)&&!e.message.includes('must-not-leak'));n++;
}
const panel=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
check(panel.includes('const auth = await verifiedLoginTestSession(session);')&&panel.includes('const auth = await verifiedLoginTestSession(old);'),'both panel reuse entries validate current auth');
check(panel.includes('sessionResultReady(parsed, getCurrentSessionVersion())'),'unsigned login success cannot enter session map');
console.log('PASS '+n+' assertions: HTTP200 login redirect, stale records, reuse auth gate, no secret output; mocks only');
