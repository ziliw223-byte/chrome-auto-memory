import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {LOGIN_WAIT,waitLoginRead} from './login-wait.mjs';
const s=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const a=s.indexOf('async function testQimao(ctx)'),b=s.indexOf('async function testFanqie(ctx)',a);assert(a>=0&&b>a);
let checks=0;
for(const mode of ['dry','form']){
 let time=0,clicks=0,fills=0,authReads=0;const sleep=async ms=>{time+=ms};const listeners=new Set();
 const ctx={ws:{addEventListener:(_event,fn)=>listeners.add(fn),removeEventListener:(_event,fn)=>listeners.delete(fn)},send:async()=>({}),ev:async expr=>{if(expr.includes('const set =')){fills++;return 1}if(expr.includes('u:')||expr.includes('u: !!'))return {u:time>=45000,p:time>=45000};return true},clickAt:async()=>{clicks++}};
 const scope={MODE:mode,CREDS:{url:'https://new-media-fx.qimao.com/backend/login',user:'fixture',pass:'fixture-secret'},LOGIN_WAIT,LOGIN_DEADLINE:420000,Date:{now:()=>time},nav:async()=>{},waitLoginRead:(read,opts)=>waitLoginRead(read,{...opts,now:()=>time,sleep,pollMs:1000}),sleep,findLoginBtn:async()=>({x:1,y:1}),onLogin:async()=>{authReads++;return false},href:async()=> 'https://new-media-fx.qimao.com/backend/summary-data',readQmIdentity:async()=>({accountId:'fixture-native'})};
 vm.runInNewContext(s.slice(a,b)+';globalThis.run=testQimao;',scope);const r=await scope.run(ctx);assert(r.ok);checks++;assert.equal(time,mode==='form'?46000:45000);checks++;assert.equal(clicks,mode==='form'?1:0);checks++;assert.equal(fills,mode==='form'?1:0);checks++;if(mode==='form'){assert.equal(authReads,1);checks++;assert.equal(r.whoami,'fixture-native');checks++;}assert.equal(listeners.size,0);checks++;
}
const start=s.indexOf('async function configCreds('),end=s.indexOf('let CREDS =',start);const c={MODE:'dry'};vm.runInNewContext(s.slice(start,end).replaceAll('import.meta.url',JSON.stringify('file:///fixture/cred-login-test.mjs'))+';globalThis.cfg=configCreds;',c);const value=await c.cfg('七猫');assert.equal(value.url,'https://new-media-fx.qimao.com/backend/login');checks++;
console.log('qm-login-wait: '+checks+'/'+checks+' passed; production login function, synthetic slow form, zero network');
