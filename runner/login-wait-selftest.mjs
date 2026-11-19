// Execute only on an execution machine, with synthetic page reads and a fake clock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient } from './login-wait.mjs';
let checks=0;const check=fn=>{fn();checks++};
function clock(){let time=0;return {now:()=>time,sleep:async ms=>{time+=ms},elapsed:()=>time};}
for(const text of ['Inspected target navigated or closed','Execution context was destroyed','Cannot find context with specified id'])check(()=>assert(isNavigationTransient(Error(text))));
check(()=>assert(!isNavigationTransient(Error('fixture-password-invalid'))));
{
 const c=clock();let reads=0;const value=await waitLoginRead(async()=>{reads++;if(reads<4)throw Error('Inspected target navigated or closed');return 'ready';},{...c,timeoutMs:60000,pollMs:1000});
 check(()=>assert.equal(value,'ready'));check(()=>assert.equal(reads,4));
}
{
 const c=clock();const value=await waitLoginRead(async()=>c.elapsed()>=45000?'form':false,{...c,timeoutMs:60000,pollMs:1000});
 check(()=>assert.equal(value,'form'));check(()=>assert.equal(c.elapsed(),45000));
}
{
 const c=clock();await assert.rejects(()=>waitLoginRead(async()=>{throw Error('Inspected target navigated or closed');},{...c,timeoutMs:60000,pollMs:1000}),e=>e.code==='login-page-unavailable');checks++;
 check(()=>assert.equal(c.elapsed(),60000));
}
{
 const c=clock();await assert.rejects(()=>waitLoginRead(async()=>{throw Error('literal-password-never-output');},{...c,timeoutMs:60000}),e=>e.code==='login-read-failed'&&!e.message.includes('literal-password'));checks++;
 check(()=>assert.equal(c.elapsed(),0));
 const d=clock();await assert.rejects(()=>waitLoginRead(async()=>false,{...d,timeoutMs:90000,deadline:1500,pollMs:1000}),e=>e.code==='login-test-budget-exhausted');checks++;check(()=>assert.equal(d.elapsed(),1500));
}
const source=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const part=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert(a>=0&&b>a);return source.slice(a,b)};
const common=part('const nav =','// 登录按钮');
{
 const c=clock();let navigations=0,reads=0;
 const ctx={send:async()=>{navigations++;throw Error('Inspected target navigated or closed')},ev:async expr=>{reads++;if(reads<4)throw Error('Execution context was destroyed');return {ready:'complete',url:'https://fixture.invalid/login'}}};
 const context={LOGIN_WAIT,LOGIN_DEADLINE:420000,isNavigationTransient,waitLoginPage:(x,o)=>waitLoginPage(x,{...o,...c}),waitLoginRead:(fn,o)=>waitLoginRead(fn,{...o,...c}),sleep:c.sleep};
 vm.runInNewContext(common+';globalThis.nav=nav;globalThis.onLogin=onLogin;',context);await context.nav(ctx,'https://fixture.invalid/login');
 check(()=>assert.equal(navigations,1));check(()=>assert.equal(reads,4));
 await assert.rejects(()=>context.onLogin({ev:async()=>{throw Error('closed permanently')}}),e=>e.code==='login-read-failed');checks++;
}
const fq=part('async function testFanqie(ctx)','async function testHeal(ctx)');
{
 const c=clock();let openClicks=0,submits=0,formReads=0,entryReads=0,authReads=0;
 const ctx={send:async()=>{},clickAt:async()=>{openClicks++},ev:async expr=>{
  if(expr.includes('password')&&expr.includes('some(')){formReads++;if(c.elapsed()<3000)throw Error('Inspected target navigated or closed');return c.elapsed()>=45000;}
  if(expr.includes('登录 / 注册')){entryReads++;return c.elapsed()>=30000?{x:20,y:20}:null;}
  throw Error('unexpected fixture read');
 }};
 const context={LOGIN_WAIT,LOGIN_DEADLINE:420000,MODE:'dry',AUTO_LOGIN:false,CREDS:{user:'fixture',pass:'fixture-secret'},process:{env:{}},sleep:c.sleep,nav:async()=>{},href:async()=> 'https://www.changdupingtai.com/page/home',waitLoginRead:(fn,o)=>waitLoginRead(fn,{...o,...c}),console:{error(){}},loginAuthFingerprint:async()=>{authReads++;return 'fixture-native';},readAuthFingerprint:async()=>{authReads++;return 'fixture-native';}};
 vm.runInNewContext(fq+';globalThis.run=testFanqie;',context);const result=await context.run(ctx);
 check(()=>assert(result.ok));check(()=>assert.equal(openClicks,1));check(()=>assert.equal(authReads,0));check(()=>assert.equal(c.elapsed(),45000));check(()=>assert(entryReads>1&&formReads>1));
}
// The production automatic branch is submitted once outside all waitLoginRead callbacks.
if(fq.includes('const pos = await ctx.ev')){
 const c=clock();let submits=0,typed=0,authReads=0;
 const ctx={send:async(m)=>{if(m==='Input.insertText')typed++},clickAt:async(x)=>{if(x===99)submits++},ev:async expr=>{
  if(expr.includes('some('))return true;
  if(expr.includes('mx:'))return {mx:1,my:1,px:2,py:2};
  if(expr.includes('return { u:'))return {u:7,p:14};
  if(expr.includes('我已阅读并同意'))return null;
  if(expr.includes("t === '登录'"))return {x:99,y:99};
  throw Error('unexpected read');
 }};
 const context={LOGIN_WAIT,LOGIN_DEADLINE:420000,MODE:'form',AUTO_LOGIN:false,CREDS:{user:'fixture',pass:'fixture-secret'},process:{env:{}},sleep:c.sleep,nav:async()=>{},href:async()=> 'https://www.changdupingtai.com/page/home',waitLoginRead:(fn,o)=>waitLoginRead(fn,{...o,...c}),console:{error(){}},loginAuthFingerprint:async()=>{authReads++;if(authReads<3)throw Error('Inspected target navigated or closed');return 'fixture-native'}};
 vm.runInNewContext(fq+';globalThis.run=testFanqie;',context);const result=await context.run(ctx);check(()=>assert(result.ok));check(()=>assert.equal(submits,1));check(()=>assert.equal(typed,2));check(()=>assert.equal(authReads,3));
}
console.log('login-wait: '+checks+'/'+checks+' passed; real navigation/Fanqie controllers, synthetic clock and page reads, zero network');
