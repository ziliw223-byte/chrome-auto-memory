// Actual production testQimao with synthetic native Network events; no Chrome or requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { LOGIN_WAIT } from './login-wait.mjs';
const source=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');
const a=source.indexOf('async function testQimao('),b=source.indexOf('async function testFanqie(ctx)',a);assert(a>=0&&b>a);
let checks=0;const check=fn=>{fn();checks++};
const secret='fixture-password-body-token-never-output';
async function scenario({status=200,code=400,message='账号或密码错误',url='https://new-media-fx.qimao.com/api/account/login',leave=false,headed=false,leaveAfter=0,emit=true,throwClick=false,throwIdentity=false,body,base64=false,domText='',alertText=''}={}) {
  let time=0,clicks=0,fills=0,identities=0,bodyReads=0;const listeners=new Set(),commands=[];
  const fire=(method,params)=>{for(const listener of listeners)listener({data:JSON.stringify({method,params})})};
  const ctx={ws:{addEventListener:(_event,fn)=>listeners.add(fn),removeEventListener:(_event,fn)=>listeners.delete(fn)},ev:async expression=>{if(expression.includes('const set =')){fills++;return 1}if(expression.includes('u:'))return {u:true,p:true};if(expression.includes('const classify ='))return vm.runInNewContext(expression,{document:{body:{innerText:domText},querySelectorAll:()=>alertText?[{innerText:alertText,getBoundingClientRect:()=>({width:100,height:30})}]:[]}});return 'login-auth-timeout'},send:async(method)=>{commands.push(method);if(method==='Network.getResponseBody'){bodyReads++;const text=body??JSON.stringify({code,message,token:secret});return {body:base64?Buffer.from(text).toString('base64'):text,base64Encoded:base64}}return {}},clickAt:async()=>{clicks++;if(throwClick)throw Error('fixture-click-error');if(emit){fire('Network.responseReceived',{requestId:'fixture-login',response:{url,status}});fire('Network.loadingFinished',{requestId:'fixture-login'})}}};
  const scope={CREDS:{url:'https://new-media-fx.qimao.com/backend/login',user:'fixture-user',pass:secret},MODE:'form',LOGIN_WAIT,LOGIN_DEADLINE:420000,Date:{now:()=>time},Buffer,URL,nav:async()=>{},waitLoginRead:async(read,opts)=>{const value=await read();assert(opts.accept(value));return value},sleep:async ms=>{time+=ms;await Promise.resolve()},findLoginBtn:async()=>({x:1,y:1}),onLogin:async()=>!(leave || (leaveAfter > 0 && time >= leaveAfter)),href:async()=> 'https://new-media-fx.qimao.com/backend/summary-data',readQmIdentity:async()=>{identities++;if(throwIdentity)throw Error('fixture-native-identity-rejected');return {accountId:'fixture-native-id'}}};
  vm.runInNewContext(source.slice(a,b)+';globalThis.run=testQimao;',scope);let result,error;try{result=await scope.run(ctx,'',headed)}catch(e){error=e}
  check(()=>assert.equal(clicks,1));check(()=>assert.equal(fills,1));check(()=>assert.equal(listeners.size,0));check(()=>assert(!JSON.stringify(result||{}).includes(secret)));
  return {result,error,time,identities,bodyReads,commands};
}
for(const message of ['账号或密码错误','密码错误','invalid credentials','账号不存在','wrong password','password is incorrect','user does not exist','account does not exist']){const r=await scenario({message});check(()=>assert.equal(r.result.error,'credentials-rejected'));check(()=>assert(r.time<60000));check(()=>assert.equal(r.identities,0));}
for(const message of ['请完成滑块验证码','captcha required','密码登录需要验证码','password authentication captcha required','密码错误，请完成验证码']){const r=await scenario({message});check(()=>assert.equal(r.result.error,'human-verification-required'));check(()=>assert(r.time<60000));}
for(const options of [{code:403,message:'账户已禁用'},{status:403,code:undefined,message:'forbidden'},{code:400,message:'request rejected'},{code:400,message:''}]){const r=await scenario(options);check(()=>assert.equal(r.result.error,'login-rejected'));}
for(const message of ['密码服务暂不可用','密码服务异常','password service unavailable','credential service temporarily unavailable']){const r=await scenario({message});check(()=>assert.equal(r.result.error,'login-rejected'));}
for(const [domText,alertText,expected] of [['账号 密码 验证码','','login-auth-timeout'],['密码登录需要验证码','','human-verification-required'],['密码服务异常','','login-auth-timeout'],['密码错误 验证码','','credentials-rejected'],['密码错误\n验证码','','credentials-rejected'],['账号 密码 验证码','密码错误','credentials-rejected'],['账号 密码 验证码','请完成验证码','human-verification-required'],['账号 密码 验证码','密码错误，请完成验证码','human-verification-required']]){const r=await scenario({emit:false,domText,alertText});check(()=>assert.equal(r.result.error,expected));}
const weakPassword=await scenario({message:'当前密码强度较弱！建议修改',headed:true,leaveAfter:90000});
check(()=>assert.equal(weakPassword.result.ok,true));
check(()=>assert.equal(weakPassword.identities,1));
check(()=>assert.equal(weakPassword.time,90000));
const headedDenied=await scenario({headed:true});
check(()=>assert.equal(headedDenied.result.error,'credentials-rejected'));
check(()=>assert(headedDenied.time<60000));
const success=await scenario({code:200,message:'success',leave:true});check(()=>assert.equal(success.result.ok,true));check(()=>assert.equal(success.result.whoami,'fixture-native-id'));check(()=>assert.equal(success.identities,1));
const successText=await scenario({code:200,message:'password authentication succeeded',leave:true});check(()=>assert.equal(successText.result.ok,true));
const noFalseSuccess=await scenario({code:200,message:'success'});check(()=>assert.equal(noFalseSuccess.result.error,'login-auth-timeout'));check(()=>assert.equal(noFalseSuccess.time,60000));check(()=>assert.equal(noFalseSuccess.identities,0));
for(const url of ['https://evil.invalid/api/account/login','https://new-media-fx.qimao.com.evil.invalid/api/account/login','https://new-media-fx.qimao.com/api/account/login-extra']){const r=await scenario({url});check(()=>assert.equal(r.result.error,'login-auth-timeout'));check(()=>assert.equal(r.bodyReads,0));}
const encoded=await scenario({base64:true});check(()=>assert.equal(encoded.result.error,'credentials-rejected'));
const malformed=await scenario({body:'not JSON '+secret});check(()=>assert.equal(malformed.result.error,'login-auth-timeout'));
const clickError=await scenario({throwClick:true});check(()=>assert.equal(clickError.error.message,'fixture-click-error'));
const identityError=await scenario({code:200,message:'ok',leave:true,throwIdentity:true});check(()=>assert.equal(identityError.error.message,'fixture-native-identity-rejected'));check(()=>assert.equal(identityError.result,undefined));
console.log('qm-login-response: '+checks+'/'+checks+' passed; production login function, native-event fixtures, single submit, no platform requests');
