// Production selector/controller with synthetic late layout; zero Chrome/platform requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {waitLoginRead,LOGIN_WAIT} from './login-wait.mjs';
const source=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const start=source.indexOf('async function findLoginBtn(ctx)'),end=source.indexOf('// 宜阅复用',start);
assert(start>=0&&end>start);let checks=0;
for(const scenario of ['layout','overlay','fonts','missing']){
 let now=0,reads=0;
 const scope={LOGIN_WAIT,LOGIN_DEADLINE:420000,waitLoginRead:(fn,options)=>waitLoginRead(fn,{...options,timeoutMs:1200,now:()=>now,sleep:async ms=>{now+=ms}})};
 vm.runInNewContext(source.slice(start,end)+';globalThis.find=findLoginBtn;',scope);
 const ctx={ev:async expression=>{reads++;const rect=()=>({x:100,y:scenario==='layout'&&reads<3?380:280,width:120,height:40});const button={textContent:'登 录',disabled:false,getBoundingClientRect:rect,contains:e=>e===button};const body={readyState:'complete',fonts:{status:scenario==='fonts'&&reads<3?'loading':'loaded'},querySelectorAll:()=>scenario==='missing'?[]:[button],elementFromPoint:()=>scenario==='overlay'&&reads<3?{}:button};return vm.runInNewContext(expression,{document:body});}};
 if(scenario==='missing'){await assert.rejects(()=>scope.find(ctx),/login-submit-unavailable/);checks++;}
 else{const result=await scope.find(ctx);assert.equal(result.y,300);checks++;assert(reads>=3);checks++;if(scenario==='layout')assert(reads>=5);}
}
// Reused workers may predate the launch-size fix: resize after reset, before login reads.
{
 const a=source.indexOf('    if(REUSE&&!REVERIFY_MANUAL)'),b=source.indexOf('    const r = REVERIFY_MANUAL',a);assert(a>=0&&b>a);
 const calls=[],ctx={send:async(method,params)=>calls.push({method,params})};
 const scope={REUSE:true,REVERIFY_MANUAL:false,MANAGED_WORKER:true,PORT:31991,ctx,fetch:async()=>({json:async()=>[{type:'page',id:'fixture'}]}),resetBrowserState:async()=>calls.push({method:'reset'})};
 await vm.runInNewContext('(async()=>{'+source.slice(a,b)+'})()',scope);
 assert.equal(calls[0].method,'reset');checks++;assert.equal(calls[1].method,'Emulation.setDeviceMetricsOverride');checks++;assert.equal(calls[1].params.width,1400);checks++;assert.equal(calls[1].params.height,900);checks++;
}
const a=source.indexOf('async function testDianzhong(ctx)'),b=source.indexOf('async function testQimao(ctx)',a);
for(const origin of ['https://admin.wqxsw.com','https://beian.miit.gov.cn','https://admin.wqxsw.com.evil.invalid']){
 let clicks=0,bindings=0,apiCalls=0;const scope={loginDzApi:async()=>{apiCalls++;return {ok:true,url:'https://admin.wqxsw.com/admin/index/index'}},CREDS:{url:'https://admin.wqxsw.com/admin/index/login',user:'fixture',pass:'fixture-secret'},MODE:'form',LOGIN_WAIT,LOGIN_DEADLINE:420000,nav:async()=>{},findLoginBtn:async()=>({x:10,y:10}),href:async()=>origin+'/admin/index/index',dzBindOut:async()=>{bindings++;return{}},readDzOwner:async()=>({adminId:'fixture-owner'}),waitLoginRead:async(fn,options)=>{const value=await fn();if(options.accept&&!options.accept(value))throw Error(options.code);return value;}};
 const ctx={clickAt:async()=>{clicks++},ev:async expression=>expression.includes('origin:location.origin')?{origin,path:'/admin/index/index',ready:'complete',password:false}:1};
 vm.runInNewContext(source.slice(a,b)+';globalThis.run=testDianzhong;',scope);
 if(origin==='https://admin.wqxsw.com'){assert((await scope.run(ctx)).ok);checks++;assert.equal(bindings,1);checks++;}
 else{await assert.rejects(()=>scope.run(ctx),/login-auth-timeout/);checks++;assert.equal(bindings,0);checks++;}
 assert.equal(clicks,0);checks++;assert.equal(apiCalls,1);checks++;
}
console.log('login-button-stability: '+checks+'/'+checks+' passed; production button and point audience controller, no platform requests');
