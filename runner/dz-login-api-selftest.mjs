import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {loginDzApi} from './dz-login-api.mjs';
let checks=0;
for(const test of [
 {name:'ok',reply:{code:1,data:{url:'/admin/index/index'}},error:''},
 {name:'password',reply:{code:0,msg:'账号或密码错误'},error:'credentials-rejected'},
 {name:'captcha',reply:{code:0,msg:'请完成验证码'},error:'human-verification-required'},
 {name:'sms',reply:{code:1,data:{sms:1,url:'/admin/index/index'}},error:'human-verification-required'},
 {name:'password-change',reply:{code:1,data:{change_password:1,url:'/admin/index/index'}},error:'human-verification-required'},
 {name:'foreign',reply:{code:1,data:{url:'https://beian.miit.gov.cn'}},error:'dz-login-response-invalid'},
 {name:'bad-json',badJson:true,error:'dz-login-response-invalid'},
 {name:'network',network:true,error:'dz-login-request-failed'},
 {name:'no-token',token:'',error:'dz-login-form-invalid'},
 {name:'bad-action',action:'https://evil.invalid',error:'dz-login-origin'},
 {name:'wrong-origin',origin:'https://evil.invalid',error:'dz-login-origin'}
]){
 let posts=0;const secret='fixture-password-never-output',token=test.token??'fixture-token';
 const form={method:'post',getAttribute:()=>test.action||'',querySelector:()=>({value:token})};
 const scope={URL,URLSearchParams,location:{origin:test.origin||'https://admin.wqxsw.com',pathname:'/admin/index/login',href:'https://admin.wqxsw.com/admin/index/login'},document:{querySelector:()=>form},FormData:class{*[Symbol.iterator](){yield ['__token__',token];}},fetch:async(url,options)=>{posts++;assert.equal(url,'https://admin.wqxsw.com/admin/index/login');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');const body=new URLSearchParams(options.body);assert.equal(body.get('__token__'),token);assert.equal(body.get('password'),secret);assert.equal(body.get('username'),'fixture-user');if(test.network)throw Error(secret);return {ok:true,json:async()=>{if(test.badJson)throw Error(secret);return {...test.reply,private:secret}}};}};
 const result=await loginDzApi({ev:expression=>vm.runInNewContext(expression,scope)},{account:'fixture-user',password:secret});
 assert.equal(result.error||'',test.error,test.name);checks++;assert.equal(result.ok,!test.error);checks++;assert.equal(posts,['no-token','bad-action','wrong-origin'].includes(test.name)?0:1);checks++;assert(!JSON.stringify(result).includes(secret));checks++;
}
const runner = readFileSync(new URL('./cred-login-test.mjs', import.meta.url), 'utf8');
const adapter = runner.slice(runner.indexOf('async function testDianzhong('), runner.indexOf('async function testQimao('));
for (const manual of [true, false]) {
  let posts = 0;
  const waits = [];
  const nick = '中短测试号';
  const ctx = {ev: expression => expression.includes('querySelectorAll')
    ? vm.runInNewContext(expression, {document:{querySelectorAll:()=>[{textContent:nick}]}}) : true};
  const logins = [];
  const testDz = vm.runInNewContext(adapter + '\ntestDianzhong', {
    MODE:'form', MANUAL_DZ:manual, CREDS:{user:'fixture-user',pass:'fixture',url:'https://admin.wqxsw.com/admin/index/login'},
    LOGIN_WAIT:{formMs:60000,authMs:60000,humanMs:240000}, LOGIN_DEADLINE:Infinity, console:{error(){}},
    nav:async (_ctx,url)=>logins.push(url), href:async()=> 'https://admin.wqxsw.com/admin/index/index',
    waitLoginRead:async (read,options)=>{waits.push(options); if (!await read()) throw Error(options.code);},
    loginDzApi:async()=>{posts++;return {ok:true,url:'https://admin.wqxsw.com/admin/index/index'};},
    dzBindOut:async()=>({nick,miniapp:'fixture-app',accts:[{昵称:nick}]}), readDzOwner:async()=>({adminId:'115253'}),
  });
  const result = await testDz(ctx);
  assert.equal(result.whoami,'115253');
  assert.equal(result.miniapp,'fixture-app');
  assert.equal(posts,manual ? 0 : 1);
  assert.equal(logins.length,manual ? 1 : 2);
  assert.equal(waits[1].timeoutMs,manual ? 240000 : 60000);
  if (manual) {
    await assert.rejects(testDz({ev: expression => !expression.includes('querySelectorAll')}), /account-mismatch/);
    checks++;
  }
  checks+=5;
}
console.log('dz-login-api: '+checks+'/'+checks+' passed; native POST, manual login and identity fixtures');
