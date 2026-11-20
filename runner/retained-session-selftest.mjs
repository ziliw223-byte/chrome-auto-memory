// 零业务写入回归：加载生产模块/跑手函数本体；只 mock CDP/网络边界。执行机运行。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient } from './login-wait.mjs';
import {captureRetainedSession,restoreRetainedSession,authFingerprint,sessionUrl,bounded} from './retained-session.mjs';
import {sessionResultReady} from './probe-session-guard.mjs';
import {automaticSession} from './account-session-policy.mjs';
let checks=0;const check=(v,m)=>{assert.ok(v,m);checks++};
const timing={waitMs:15,pollMs:0,commandMs:10};
const urls={点众:'https://admin.wqxsw.com/admin/',掌阅:'https://gaia.zhangyue.com/promotion-config/promotion-link-list',知乎:'https://ecom.zhihu.com/vip-apps/out-distribution/home',番茄:'https://www.changdupingtai.com/page/home?show=true'};
const kinds={点众:'fixture-login',掌阅:'fixture-agent',知乎:'fixture-member',番茄:'fixture-app'};
// 执行真实只读鉴权表达式，接口/结构异常不可当成已登录；返回值不含凭据。
for(const platform of Object.keys(urls)){
 const calls=[];let variant='ok';
 const ev=async expression=>vm.runInNewContext(expression,{URL,location:{origin:'https://admin.wqxsw.com',href:'https://admin.wqxsw.com/admin/'},localStorage:{getItem:()=> 'fixture-token'},fetch:async(path,opt)=>{calls.push({path,opt});const body=variant==='malformed'?{}:platform==='点众'?{rows:[{username:variant==='other'?'wrong-login':'fixture-login',nickname:'fixture-app'}]}:platform==='掌阅'?{body:{agent_id:variant==='other'?'':kinds[platform]}}:platform==='知乎'?{data:variant==='other'?{}:{member_id:kinds[platform]}}:variant==='other'?{code:4001,message:'User not login'}:{available_packages:{a:[{app_id:kinds[platform]}]}};return{ok:variant!=='http',status:variant==='http'?401:200,url:'https://admin.wqxsw.com/admin/auth/authswitch/index',text:async()=>JSON.stringify(body),json:async()=>body};}});
 check(!!await authFingerprint({ev},platform,'fixture-login',20),platform+' auth success');
 check(calls.every(x=>!x.opt.method||x.opt.method==='GET'),platform+' auth read-only');
 for(const v of ['other','malformed','http']){variant=v;await assert.rejects(()=>authFingerprint({ev},platform,'fixture-login',20));checks++;}
}
// 同一会话 cookie/storage 仅在原域恢复；拒绝登录页、外域、卡死、换号、页面未就绪。
for(const [platform,url]of Object.entries(urls)){
 const calls=[];let phase='capture',scenario='ok',removed=0;
 const ctx={send:async(method,params)=>{calls.push({method,params});if(method==='Network.getCookies')return{cookies:[{name:'fixture-cookie',value:'fixture-private',domain:new URL(url).hostname,path:'/',secure:true,httpOnly:true,expires:-1}]};if(method==='Page.addScriptToEvaluateOnNewDocument')return{identifier:'fixture-script'};if(method==='Page.removeScriptToEvaluateOnNewDocument')removed++;if(method==='Page.navigate'&&scenario==='navigate')throw Error('fixture navigation');return{};},ev:async expression=>{
   if(expression.startsWith('({url:'))return{url:scenario==='redirect'?'https://wrong.invalid/home':scenario==='login'?new URL('/login',url).href:scenario==='blank'?'about:blank':url,ready:scenario==='loading'?'loading':'complete',loginForm:scenario==='form'};
   if(expression.startsWith('({local:'))return{local:{token:'fixture-token'},session:{auth:'fixture-session'}};
   if(expression==='1')return scenario==='renderer'?new Promise(()=>{}):1;
   if(platform==='点众')return scenario==='auth'?{ok:false,status:200,reason:'login-required'}:{ok:true,accounts:[{账号:scenario==='changed'?'other-login':'fixture-login'}]};
   return scenario==='changed'?'other-fingerprint':scenario==='auth'? '':kinds[platform];
 }};
 const snap=await captureRetainedSession(ctx,{platform,url,expectedAccount:'fixture-login',...timing});
 check(snap.origin===new URL(url).origin&&snap.cookies.length===1&&snap.fingerprint===(platform==='点众'?JSON.stringify(['fixture-login']):kinds[platform]),platform+' captured own session');
 await restoreRetainedSession(ctx,snap,timing);check(removed===1,platform+' restore cleans injected script');
 const restore=calls.find(x=>x.method==='Page.addScriptToEvaluateOnNewDocument');const store={},ses={};vm.runInNewContext(restore.params.source,{location:{origin:'https://wrong.invalid'},localStorage:{setItem:(k,v)=>store[k]=v},sessionStorage:{setItem:(k,v)=>ses[k]=v}});check(Object.keys(store).length===0,platform+' no cross-origin injection');
 vm.runInNewContext(restore.params.source,{location:{origin:snap.origin},localStorage:{setItem:(k,v)=>store[k]=v},sessionStorage:{setItem:(k,v)=>ses[k]=v}});check(store.token==='fixture-token'&&ses.auth==='fixture-session',platform+' same-origin storage restored');
 for(const value of ['about:blank','chrome://newtab','https://wrong.invalid/home',new URL('/login',url).href,'http://'+new URL(url).hostname+'/home']){assert.throws(()=>sessionUrl(platform,value));checks++;}
 for(const value of ['redirect','login','blank','loading','form','navigate','renderer','changed','auth']){scenario=value;const n=removed;await assert.rejects(()=>restoreRetainedSession(ctx,snap,timing));checks++;check(removed===n+1,platform+' '+value+' cleanup');}
 check(calls.every(x=>['Network.getCookies','Network.setCookies','Page.navigate','Page.addScriptToEvaluateOnNewDocument','Page.removeScriptToEvaluateOnNewDocument'].includes(x.method)),platform+' no business submit calls');
}
await assert.rejects(()=>bounded(()=>new Promise(()=>{}),5,'fixture'));checks++;
// 跑手保留分支本体：9个平台保留失败一律ok=false/no port/清理；新4平台必须走统一复核。
const cred=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const panel=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
const verifyStart=panel.indexOf('async function verifiedLoginTestSession(');
const verifyEnd=panel.indexOf('const ACCOUNT_SESSIONS',verifyStart);
for(const reason of ['ok','identity-mismatch','session-expired','timeout']){
 const verify=vm.runInNewContext(panel.slice(verifyStart,verifyEnd)+';verifiedLoginTestSession',{
  getCurrentSessionVersion:()=> 'fixture',sessionReusable:()=>true,PROJECT_ROOT:'/fixture',
  path:{join:(...parts)=>parts.join('/')},probeSpawn:async (script,args,env)=>{
   assert(script.endsWith('/cl-keepalive.mjs'));
   assert.equal(args.join(' '),'--check');
   assert.equal(env.CL_PORT,'64446');assert.equal(env.MOBGI_CHECK_ACCOUNT,'fixture-account');
   assert.equal(env.MOBGI_PASS,undefined);
   return {exitCode:reason==='ok'?0:3,timeout:reason==='timeout',stdout:JSON.stringify({
    runner:'cl-keepalive',ok:reason==='ok',fresh:reason==='ok',error:reason,
   })};
  },
 });
 const result=await verify({plat:'创量',port:64446,servedAccount:'A',loginAccount:'fixture-account',authProof:'fixture-issuance-proof'});
 check(result.ok===(reason==='ok')&&(result.ok||result.reason===(reason==='timeout'?'session-check-failed':reason)),'创量 readonly identity '+reason);
}
const captureStart=cred.indexOf('    let retainedSession = null;');
const captureEnd=cred.indexOf('    // Preserve only this verified Phoenix',captureStart);
const swUrl='https://nds.sweetystory.com/works';
const swLogin=new URL('/login',swUrl).href;
let swPolls=0, swCookies=0, swIdentity='fixture-account';
const swContext={
 swAuthorization:'fixture-token',
 send:async(method,params)=>{
  if(method==='Page.navigate') assert.equal(params.url,swUrl);
  if(method==='Network.getCookies'){swCookies++;return{cookies:[]};}
  return {};
 },
 ev:async expression=>{
  if(expression.startsWith('({url:')){
   const redirecting=swPolls++===0;
   return{url:redirecting?swLogin:swUrl,ready:'complete',loginForm:redirecting};
  }
  if(expression.startsWith('({local:'))return{local:{},session:{}};
  return swIdentity;
 }
};
const captureSw=()=>vm.runInNewContext('(async()=>{'+cred.slice(captureStart,captureEnd)+'return retainedSession;})()',{
 PLAT:'边锋',KEEP:true,MODE:'form',CREDS:{url:swUrl,user:'fixture-account'},r:{ok:true,land:swLogin},ctx:swContext,
 captureRetainedSession:(ctx, options)=>captureRetainedSession(ctx,{...options,waitMs:250,pollMs:1})
});
const swSnapshot=await captureSw();
check(swPolls===2&&swSnapshot.url===swUrl&&swSnapshot.fingerprint==='fixture-account'&&swCookies===1,'边锋 waits for business page despite stale login URL');
swIdentity='other-account';
await assert.rejects(captureSw,/边锋验证会话身份不一致/);checks++;
check(swCookies===1,'边锋 identity mismatch blocks cookie capture');
// 跑手启动参数及 testHeal 本体：五平台有头，其余无头；无头平台验证码不得升级有头。
const policyStart=cred.indexOf('const HEADED_PLATFORMS ='),policyEnd=cred.indexOf('const CACHE_WARMUP_MS =');
const launchStart=cred.indexOf('  if (START_HEADED && !process.env.DISPLAY)'),launchEnd=cred.indexOf('  if (!REUSE) await chromeCtl.launchChrome',launchStart);
assert.ok(policyStart>0&&launchStart>0&&launchEnd>launchStart);
for(const platform of ['点众','七猫','番茄','宜阅','掌阅','知乎','创量','巨量','凤凰网','边锋','九州']){
 const process={env:{}};const context=vm.createContext({PLAT:platform,SYS:['创量','巨量'],PORT:36019,PROF:'/fixture/profile',automaticSession,process});
 const args=vm.runInContext(cred.slice(policyStart,policyEnd)+cred.slice(launchStart,launchEnd)+'args',context);
 check(args.includes('--headless=new')===!['知乎','番茄','九州','边锋','凤凰网','巨量'].includes(platform),platform+' initial launch form');
 check((process.env.DISPLAY===':0')===['知乎','番茄','九州','边锋','凤凰网','巨量'].includes(platform),platform+' display for headed platform and system login');
}
const healStart=cred.indexOf('async function testHeal(ctx)'),healEnd=cred.indexOf('async function testSysRunner(',healStart);
for(const platform of ['掌阅']){
 const calls=[];const context=vm.createContext({LOGIN_WAIT,LOGIN_DEADLINE:Date.now()+LOGIN_WAIT.totalMs,waitLoginRead,waitLoginPage,isNavigationTransient,AUTO_LOGIN:true,CACHE_WARMUP_MS:5000,PLAT:platform,MODE:'form',PORT:36019,HEAL:{掌阅:'gaia',知乎:'zhihu'},CREDS:{user:'fixture-user',pass:'fixture-password'},loginHeal:async opts=>{calls.push(opts);return{ok:false,detail:'captcha 人工过验证'};}});
 const result=await vm.runInContext(cred.slice(healStart,healEnd).replaceAll('import.meta.url',JSON.stringify(new URL('./cred-login-test.mjs',import.meta.url).href))+'testHeal({})',context);
 check(!result.ok&&result.detail.includes('未打开有头窗口'),platform+' captcha returns failure without headed assistance');
 check(calls.length===1&&calls[0].successDelayMs===0,platform+' uses existing auto login and success buffer');
}
// Real CDP selector must skip the scratch blank tab, login page and foreign pages.
const cdpStart=cred.indexOf('async function cdp('),cdpEnd=cred.indexOf('const nav =',cdpStart);
for(const scenario of ['ok','missing']){
 const sockets=[];
 class CdpFixtureSocket { constructor(url){sockets.push(url);queueMicrotask(()=>this.onopen?.());} }
 const pages=[{type:'page',id:'blank',url:'about:blank',webSocketDebuggerUrl:'ws://blank'},
  {type:'page',id:'login',url:'https://cl.mobgi.com/login',webSocketDebuggerUrl:'ws://login'},
  {type:'page',id:'wrong',url:'https://wrong.invalid/home',webSocketDebuggerUrl:'ws://wrong'},
  ...(scenario==='ok'?[{type:'page',id:'business',url:'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch',webSocketDebuggerUrl:'ws://business'}]:[])];
 const selector=vm.createContext({URL,AbortSignal,fetch:async()=>({json:async()=>pages}),WebSocket:CdpFixtureSocket});
 vm.runInContext(cred.slice(cdpStart,cdpEnd)+';globalThis.run=cdp;',selector);
 if(scenario==='ok'){await selector.run(36019,undefined,'cl.mobgi.com');check(sockets.join(',')==='ws://business','CL selects the business tab instead of blank/login/foreign pages');}
 else{await assert.rejects(()=>selector.run(36019,undefined,'cl.mobgi.com'));checks++;check(sockets.length===0,'CL missing business page never connects to a fallback tab');}
}
// Real system wrapper: strict receipt and current credentials, with --check only on the retention verification call.
const sysStart=cred.indexOf('async function testSysRunner('),sysEnd=cred.indexOf('// ── 主流程',sysStart);
for(const checkOnly of [false,true])for(const validReceipt of [false,true]){
 let invoked;const receipt=validReceipt?{runner:'cl-keepalive',ok:true,fresh:true,stage:'done'}:{ok:true};
 const sys=vm.createContext({LOGIN_WAIT,LOGIN_DEADLINE:Date.now()+LOGIN_WAIT.totalMs,t0:Date.now(),PLAT:'创量',MODE:'form',PORT:36019,CREDS:{user:'fixture-current-user',pass:'fixture-current-secret'},fileURLToPath:u=>u.pathname,URL,process:{env:{ACCOUNT:'A'},execPath:'/fixture/node'},console:{error(){}},spawnSync:(exec,args,options)=>{invoked={exec,args,options};return{status:0,stdout:JSON.stringify(receipt),stderr:''};}});
 const fn=cred.slice(sysStart,sysEnd).replace(/  const \{ spawnSync \} = await import\('node:child_process'\);/, '').replaceAll('import.meta.url',JSON.stringify(new URL('./cred-login-test.mjs',import.meta.url).href));
 vm.runInContext(fn+';globalThis.run=testSysRunner;',sys);const result=await sys.run(checkOnly);
 check(result.ok===validReceipt,'CL requires the explicit keepalive authentication receipt');
 check(invoked.args.includes('--check')===checkOnly,'CL passes the read-only flag only for retention verification');
 check(invoked.options.env.MOBGI_USER==='fixture-current-user'&&invoked.options.env.MOBGI_PASS==='fixture-current-secret','CL verifies the current supplied credentials in memory');
}
// 初登与保留复核共用请求截止；预算耗尽不得再启动子进程或签发成功。
for(const scenario of [{elapsed:LOGIN_WAIT.totalMs-10000,timeout:10000,spawn:true,after:LOGIN_WAIT.totalMs-9999,ok:true},{elapsed:LOGIN_WAIT.totalMs,spawn:false,after:LOGIN_WAIT.totalMs,ok:false},{elapsed:LOGIN_WAIT.totalMs-10000,timeout:10000,spawn:true,after:LOGIN_WAIT.totalMs+1,ok:false}]){
 let invoked,clock=scenario.elapsed;
 const sys=vm.createContext({LOGIN_WAIT,LOGIN_DEADLINE:LOGIN_WAIT.totalMs,t0:0,Date:{now:()=>clock},PLAT:'创量',MODE:'form',PORT:36019,CREDS:{user:'fixture-current-user',pass:'fixture-current-secret'},fileURLToPath:u=>u.pathname,URL,process:{env:{ACCOUNT:'A'},execPath:'/fixture/node'},console:{error(){}},spawnSync:(exec,args,options)=>{invoked={options};clock=scenario.after;return{status:0,stdout:JSON.stringify({runner:'cl-keepalive',ok:true,fresh:true,stage:'done'}),stderr:''};}});
 const fn=cred.slice(sysStart,sysEnd).replace(/  const \{ spawnSync \} = await import\('node:child_process'\);/, '').replaceAll('import.meta.url',JSON.stringify(new URL('./cred-login-test.mjs',import.meta.url).href));
 vm.runInContext(fn+';globalThis.run=testSysRunner;',sys);const result=await sys.run(true);
 check(!!invoked===scenario.spawn,'CL exhausted request does not spawn another login check');
 if(invoked)check(invoked.options.timeout===scenario.timeout,'CL retention timeout is capped by the shared request deadline');
 check(result.ok===scenario.ok,'CL deadline cannot issue a successful session after expiration');
 if(!scenario.ok)check(result.error==='login-test-budget-exhausted','CL deadline has a distinct failure reason');
}
// 五平台成功后才缓冲5秒；失败、dry、已由loginHeal缓冲过均不额外等待。
const warmStart=cred.indexOf('    if (r.ok && !AUTO_LOGIN && !r.cacheWarmed'),warmEnd=cred.indexOf('    // 2026-11-17 作者令「其他平台也改」',warmStart);
assert.ok(warmStart>0&&warmEnd>warmStart);
for(const scenario of [{ok:true,auto:false,mode:'form',warmed:false,expected:5000},{ok:false,auto:false,mode:'form',expected:0},{ok:true,auto:true,mode:'form',expected:0},{ok:true,auto:false,mode:'dry',expected:0},{ok:true,auto:false,mode:'form',warmed:true,expected:0}]){
 let slept=0;await vm.runInNewContext('(async()=>{'+cred.slice(warmStart,warmEnd)+'})()',{r:{ok:scenario.ok,cacheWarmed:scenario.warmed},AUTO_LOGIN:scenario.auto,MODE:scenario.mode,CACHE_WARMUP_MS:5000,PLAT:'fixture',console:{error(){}},sleep:async ms=>{slept+=ms}});check(slept===scenario.expected,'headed cache warmup '+JSON.stringify(scenario));
}
const start=cred.indexOf('    let retained = false'),end=cred.indexOf('    process.exit(r.ok ? 0 : 1);',start);assert.ok(start>0&&end>start);const body=cred.slice(start,end);
for(const platform of ['点众','掌阅','知乎','番茄','边锋','七猫','宜阅','凤凰网','创量','巨量'])for(const scenario of ['ok','failed','page-enable-failed','proof-failed',...(platform==='创量'?['auth-failed','wrong-host']:[]),...(platform==='巨量'?['auth-failed']:[]),...(['创量','巨量'].includes(platform)?[]:['identity-failed'])]){
 let out,clean=0,restore=0,pageEnabled=false,verifyClosed=0,nativeReads=0,proofReads=0,kills=0,launches=0,authChecks=0;
 const processScopedSession=['创量','巨量'].includes(platform)||!automaticSession(platform);
 const isUnified=['点众','掌阅','知乎','番茄','边锋'].includes(platform);
 const expectedHost=['创量','巨量'].includes(platform)?(platform==='巨量'?'business.oceanengine.com':'cl.mobgi.com'):'';
 const businessUrl=processScopedSession?(scenario==='wrong-host'?'https://wrong.invalid/':platform==='巨量'?'https://business.oceanengine.com/site/account':'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch'):'https://new-media-fx.qimao.com/backend/summary-data';
 const verify={ws:{close(){verifyClosed++}},send:async method=>{if(method==='Page.enable'){if(scenario==='page-enable-failed')throw Error('fixture-page-enable-failed');pageEnabled=true}return{}},ev:async e=>e==='location.href'?businessUrl:e==='document.readyState'?'complete':e==='1'?1:false};
 const assertIdentity=()=>{nativeReads++;check(pageEnabled,platform+' enables Page before identity read');if(scenario==='identity-failed')throw Error('fixture-identity-mismatch');};
 const context=vm.createContext({AUTO_LOGIN:automaticSession(platform),START_HEADED:!automaticSession(platform),MANAGED_WORKER:false,SESSION_VERSION:'fixture-version',SYS:['创量','巨量'],URL,Promise,MODE:'form',PLAT:platform,KEEP:true,PORT:36019,args:[],r:{ok:true,land:'https://new-media-fx.qimao.com/backend/summary-data',yyOrigin:'https://fixture.invalid',yyIdentity:'fixture',whoami:'fixture'},CREDS:{url:'https://new-media-fx.qimao.com/backend/login'},retainedSession:isUnified?{platform,fingerprint:'fixture-native-fingerprint'}:null,
 restoreRetainedSession:async()=>{check(pageEnabled,platform+' enables Page before restoring storage');restore++;if(scenario==='identity-failed')throw Error('fixture-identity-mismatch');},
 readAuthFingerprint:async()=>{assertIdentity();return 'fixture-native-fingerprint'},
 retainedProof:async()=>{proofReads++;check(pageEnabled,platform+' proof only after Page enabled');if(scenario==='proof-failed')throw Error('fixture-auth-proof-failed');return 'a'.repeat(64);},
 readQmIdentity:async(ctx,opts)=>{assertIdentity();check(opts.expectedId==='fixture',platform+' exact native account anchor');return{accountId:'fixture'};},
 readDzOwner:async(ev,opts)=>{assertIdentity();check(opts.expectedId==='fixture',platform+' exact native admin anchor');return{adminId:'fixture'};},
 chromeCtl:{killPort:async()=>{kills++;return{status:'closed'}},launchChrome:async()=>{launches++}},waitDown:async()=>true,waitReady:async()=>scenario!=='failed',cdp:async(port,tabId,host)=>{check(host===expectedHost,platform+' requests the correct verification tab');if(processScopedSession&&scenario==='failed')throw Error('fixture-business-page-missing');return verify;},testSysRunner:async checkOnly=>{authChecks++;check(checkOnly===true&&pageEnabled,platform+' verifies current credentials read-only after Page.enable');return{ok:scenario!=='auth-failed',detail:'fixture check result'};},nav:async()=>{},sleep:async()=>{},onLogin:async()=>false,href:async()=>'',cleanup:async()=>{clean++},out:r=>{out=r},phoenixCookies:[],yiyueCookies:[],
 readOceanSession:async()=>{authChecks++;check(pageEnabled,'巨量核验发生在Page.enable之后');if(scenario==='auth-failed')throw Error('fixture-ocean-auth-failed');return{proof:'fixture-ocean-proof'};},
 yyReadSession:async(ev,opts)=>{assertIdentity();check(opts.expectedIdentity==='fixture','宜阅核实同一身份锚');},fhReadSession:async(ev,opts)=>{assertIdentity();check(opts.idAnchor==='fixture','凤凰核实同一身份锚');}});
 await vm.runInContext('(async()=>{'+body+'})()',context);
 check(verifyClosed===(scenario==='failed'?0:1),platform+' closes verification socket '+scenario);
 if(scenario==='page-enable-failed')check(restore===0&&out.sessionVersion===undefined&&proofReads===0,platform+' Page enable failure rejects before restore/proof');
 check(!!out.ok===(scenario==='ok')&&!!out.retained===(scenario==='ok'),platform+' runner '+scenario);
 check(scenario==='ok'?out.port===36019:out.port===undefined&&clean===1,platform+' runner port/cleanup '+scenario);
 if(processScopedSession){
  check(kills===0&&launches===0,platform+' preserves the authenticated Chrome process');
  if(['创量','巨量'].includes(platform))check(authChecks===(['failed','page-enable-failed'].includes(scenario)?0:1),platform+' requires a live read-only authentication check');
  if(['auth-failed','wrong-host'].includes(scenario))check(proofReads===0,platform+' rejects invalid authentication or host before proof signing');
  if(scenario==='ok'){
   check(out.form===(automaticSession(platform)?'headless':'headed'),platform+' reports the retained browser form accurately');
   check(sessionResultReady(out,'fixture-version'),platform+' produces the panel session contract');
   check(typeof out.authProof==='string'&&out.authProof.length>0,platform+' issues a required authentication proof');
   if(platform==='巨量')check(out.authFingerprint==='fixture-ocean-proof'&&out.verifiedHost===expectedHost,'巨量保留同进程并签发原生身份凭证');
   for(const malformed of [{...out,port:undefined},{...out,sessionVersion:'old'}])check(!sessionResultReady(malformed,'fixture-version'),platform+' rejects an incomplete panel session contract');
  }
 } else check(kills===1&&launches===1,platform+' preserves the existing headed-to-headless lifecycle');
 if(scenario==='ok'){
  check(proofReads===1&&out.authProof==='a'.repeat(64)&&out.sessionVersion==='fixture-version',platform+' signs retained contract with source and authentication proof');
  if(isUnified&&!processScopedSession)check(restore===1,platform+' unified restoration gate called');
  if(['点众','七猫','宜阅','凤凰网'].includes(platform))check(nativeReads===1,platform+' real retention branch calls native identity boundary');
 }
}
console.log('PASS '+checks+' assertions: four-platform retained sessions + ten-platform identity/proof failure contracts; VM/mocks only');
