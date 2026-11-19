// Actual frontend handlers and production runtime/panel callback with synthetic login failures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createSessionRuntime } from './account-session-runtime.mjs';
const html = fs.readFileSync(new URL('./panel/jz1.html', import.meta.url), 'utf8');
const panel = fs.readFileSync(new URL('./panel/panel.mjs', import.meta.url), 'utf8');
const section = (source, from, to, offset = 0) => { const a=source.indexOf(from,offset),b=source.indexOf(to,a+from.length);assert(a>=0&&b>a,from);return source.slice(a,b); };
const helper = section(html,'function afAccountFailureMessage(', 'async function afLoginTest(');
const login = section(html,'async function afLoginTest(', 'async function afSysTest(');
const system = section(html,'async function afSysTest(', 'function afCredRow(');
const probes = section(html,'async function afBindAcct(', 'async function saveSet(');
const post=panel.indexOf("if (req.method === 'POST' && url.pathname === '/api/accsets') {");
const callback=section(panel,'      let body; try { body = JSON.parse(raw); }','\n    });\n    return;\n  }\n  // L1 候选探针',post);
let checks=0;const check=fn=>{fn();checks++};
const secret='fixture-secret-never-visible';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'account-error-ui-'));
const runtime=createSessionRuntime({root,chrome:{},records:new Map(),version:()=> 'fixture-version',verify:async()=>({ok:true}),spawn:async()=>({exitCode:1,stdout:JSON.stringify({ok:false,error:currentCode,detail:secret})})});
let currentCode='';
async function routeFailure(code) {
  currentCode=code;let reply,releases=0;const busy=new Set();
  const context=vm.createContext({raw:JSON.stringify({acc:'A',op:'testlogin',plat:'七猫',account:'fixture-user',password:secret,ownerDraft:'fixture-owner'}),res:{},path,JSON,Map,Set,Number,String,Date,process:{env:{L1_PROBE_ALLOW:'1'}},
    L4_ACC:()=>['A'],accSetsSupported:()=>true,accSetPlatforms:()=>['七猫'],beginAccsetDiagnostic:()=>({requestId:'fixture-request',stage(){},finish(){}}),
    ACC_PROBE_BUSY:busy,fhL1Busy:false,LOGIN_TEST_SESSIONS:new Map(),ACCOUNT_WORK:new AsyncLocalStorage(),PROJECT_ROOT:root,MIME:{'.json':'application/json'},automaticSession:()=>true,loginTestKey:()=> 'a'.repeat(64),
    ACCOUNT_SESSIONS:{workerFor:async(_p,_a,_s,scope)=>{scope.releases.push(async()=>{releases++});return{account:'A',port:31991,profile:'accworker-fixture'}},authenticate:runtime.authenticate},
    releaseLease(){},l4ArmIdle(){},console:{error(){},log(){}},send:(_res,_status,text)=>{reply=JSON.parse(text);return true}});
  await vm.runInContext('(async()=>{'+callback+'})()',context);
  check(()=>assert.equal(reply.error,code));check(()=>assert.equal(reply.ok,false));check(()=>assert.equal(releases,1));check(()=>assert.equal(busy.size,0));check(()=>assert(!JSON.stringify(reply).includes(secret)));return reply;
}
async function frontend(reply,kind='login',platform='七猫') {
  const message={textContent:'',innerHTML:''},account={value:'fixture-user'},password={value:secret},draft={plats:{[platform]:{account:account.value,password:secret,slots:{A:{account:account.value,password:secret}}}},sysCred:{cl:{account:account.value,password:secret}}};
  let requests=0,invalidations=0;const row={querySelector:selector=>selector.includes('password')?password:account};
  const btn={dataset:{loginTest:platform,systest:'cl',slot:kind==='bind'?'A':''},closest:()=>row,disabled:false};
  if(kind==='bind')draft.plats.点众=draft.plats[platform];
  const context=vm.createContext({AF_DRAFT:draft,AF_OWNER:'fixture-owner',AF_HEADED_LOGIN:[],AF_LOGIN_STATE:{},AF_CAND:{},AF_MP_CAND:{},CSS:{escape:String},document:{querySelector:selector=>selector.startsWith('select')?null:message},
    afCollectIntoDraft(){},afLoginLocked:()=>false,afLoginKey:(p,s)=>p+':'+s,afInvalidateSession(){invalidations++},afFetch:async(_url,options)=>{requests++;const sent=JSON.parse(options.body);assert.equal(sent.op,kind==='probe'||kind==='mp'||kind==='bind'?'probe':'testlogin');return{json:async()=>reply}},renderPlatEditors(){},afDzSyncPrimary(){},esc:String});
  vm.runInContext(helper+login+system+probes+';globalThis.run={login:afLoginTest,sys:afSysTest,probe:afProbe,mp:afProbeMp,bind:afBindAcct};globalThis.explain=afAccountFailureMessage;',context);
  if(kind==='probe'||kind==='mp')await context.run[kind](platform,btn);else await context.run[kind](btn);
  check(()=>assert.equal(requests,1));check(()=>assert.equal(btn.disabled,false));check(()=>assert.equal(account.value,'fixture-user'));check(()=>assert.equal(password.value,secret));check(()=>assert(!message.textContent.includes(secret)));
  check(()=>assert.equal(draft.plats[platform].password,secret));return{message:message.textContent,explain:context.explain,invalidations};
}
try {
  const expected={'credentials-rejected':'平台明确拒绝当前账号或密码','human-verification-required':'平台要求验证码或人工验证','login-rejected':'原因尚不能确定','login-auth-timeout':'尚不能判断账号或密码错误','session-stale':'登录验证代码已更新'};
  for(const [code,needle] of Object.entries(expected)){const reply=await routeFailure(code);for(const kind of ['login','sys','probe','mp','bind']){const result=await frontend(reply,kind);check(()=>assert(result.message.includes(needle)));check(()=>assert(!result.message.includes('共享执行位将在空闲后回收')));}}
  for(const kind of ['login','probe','mp']){const result=await frontend({ok:false,error:'jz-ticket-invalid',note:'generic note '+secret},kind,'九州');check(()=>assert(result.message.includes('原九州有头窗口重新扫码')));}
  for(const code of ['timeout','operation-timeout']){const result=await frontend({ok:false,error:code,test:{detail:'扫码未通过，原窗口已保留'}},'login','九州');check(()=>assert(result.message.includes('未在等待时间内收到有效扫码确认')));check(()=>assert(result.message.includes('原九州窗口已保留')));}
  const nested=await frontend({ok:false,error:'acc-set-rejected',note:'generic '+secret,test:{error:'human-verification-required',detail:secret}});check(()=>assert(nested.message.includes('平台要求验证码')));
  check(()=>assert.equal(nested.explain({error:'unknown-fixed',note:'legacy note'}),'legacy note'));check(()=>assert.equal(nested.explain({test:{detail:'legacy detail'}}),'legacy detail'));check(()=>assert.equal(nested.explain(null,'fallback'),'fallback'));
  // Parse the complete inline scripts, not only extracted functions.
  for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)){if(match[1].trim()){new vm.Script(match[1]);checks++;}}
  console.log('account-error-ui: '+checks+'/'+checks+' passed; actual runtime → panel callback → frontend handlers, synthetic failures, zero platform requests');
} finally {fs.rmSync(root,{recursive:true,force:true});}
