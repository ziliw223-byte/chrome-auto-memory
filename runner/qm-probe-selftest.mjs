import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const read=f=>fs.readFileSync('runner/'+f,'utf8');
let checks=0; const ok=(x,m)=>{assert.ok(x,m);checks++;};
const heal=read('cdp-heal.mjs').replace(/^import .*;.*$/gm,'').replaceAll('export const ','const ');
let mode='alive', pages=[], killed=0,started=0;const order=[];
class WS { constructor(){queueMicrotask(()=>this.onopen?.());} send(){if(mode==='hang')return;queueMicrotask(()=>this.onmessage?.({data:JSON.stringify(mode==='error'?{id:1,error:{message:'fixture'}}:{id:1,result:{result:{value:1}}})}));}close(){} }
const ctx=vm.createContext({fs,console,process:{env:{}},setTimeout,clearTimeout,AbortController,WebSocket:WS,fetch:async()=>({json:async()=>pages}),startSpecFor:p=>p===9230?{port:p}:null,closePort:async()=>{killed++;order.push('close')},probe:async()=>false,ensurePort:async()=>{started++;order.push('ensure');return{status:'started',profile:'fixture'}}});
vm.runInContext(heal+';globalThis.api={probeRendererEx,probeRenderer,hardRestartPort}',ctx);const api=ctx.api;
ok((await api.probeRendererEx(36019,{ms:20})).reason==='no-target','empty page list classified');
pages=[{type:'page',url:'chrome://newtab'}];ok((await api.probeRendererEx(36019,{ms:20})).reason==='no-target','newtab classified');
let r=await api.hardRestartPort(36019);ok(r.reason==='no-spec'&&killed===0&&started===0,'unknown port never killed');
await api.hardRestartPort(9230);ok(killed===1&&started===1&&order.join(',')==='close,ensure','known port original restart order');
pages=[{type:'page',url:'https://new-media-fx.qimao.com/backend/summary-data',webSocketDebuggerUrl:'ws://fixture'}];
ok(await api.probeRenderer(36019,{ms:20}),'boolean compatibility alive');
mode='error';ok((await api.probeRendererEx(36019,{ms:20})).reason==='unresponsive','CDP errors rejected');
mode='hang';ok((await api.probeRendererEx(36019,{ms:20})).reason==='unresponsive','unresponsive classified');
for(const file of ['qm-env.mjs','qm-run1.mjs']){
 const src=read(file);const a=src.indexOf('let rendererHealth =');const b=src.indexOf(file==='qm-env.mjs'?'await connect(PORT);':"console.error('[stage] login');",a);assert.ok(a>=0&&b>a);const code=src.slice(a,b);
 for(const reason of ['no-target','unresponsive']){let restarts=0;const logs=[];const c=vm.createContext({PORT:36019,QM_VERIFIED:false,probeRendererEx:async()=>({ok:false,reason}),hardRestartPort:async()=>{restarts++;return{ok:false,msg:'no-spec'}},console:{error:x=>logs.push(x)},process:{exit:n=>{throw{exit:n}}}});let exit;try{await vm.runInContext('(async()=>{'+code+'})()',c)}catch(e){exit=e.exit}ok(exit===2,file+' nonzero preserved');ok(restarts===(reason==='no-target'?0:1),file+' no-target skip restart');if(reason==='no-target')ok(!logs.join('').includes('renderer 卡死'),file+' no-target not called renderer dead');}
}
const cred=read('cred-login-test.mjs');const from=cred.indexOf('    let retained = false,');const to=cred.indexOf('    process.exit(r.ok ? 0 : 1);',from);assert.ok(from>=0&&to>from);const retain=cred.slice(from,to);
for(const scenario of ['ok','bad-url','wrong-domain','login','blank','redirect-other','form','loading','navigate','renderer','identity']){
 let cleaned=0,out;const land=scenario==='bad-url'?'about:blank':scenario==='wrong-domain'?'https://other.invalid/home':'https://new-media-fx.qimao.com/backend/summary-data';
 const actual=scenario==='login'?'https://new-media-fx.qimao.com/backend/login':scenario==='blank'?'about:blank':scenario==='redirect-other'?'https://other.invalid/home':land;
 const verify={ws:{close(){}},send:async m=>{if(scenario==='navigate'&&m==='Page.navigate')throw Error('fixture navigate')},ev:async e=>e==='location.href'?actual:e==='document.readyState'?(scenario==='loading'?'loading':'complete'):e==='1'?(scenario==='renderer'?new Promise(()=>{}):1):scenario==='form'};
 const c=vm.createContext({SYS:['创量','巨量'],AUTO_LOGIN:true,MANAGED_WORKER:false,START_HEADED:false,SESSION_VERSION:'fixture-version',MODE:'submit',retainedSession:null,retainedProof:async()=> 'fixture-proof',readQmIdentity:async (ctx,opts)=>{assert.equal(opts.expectedId,'fixture-native-id');if(scenario==='identity')throw Error('qm-account-mismatch');return {accountId:'fixture-native-id'}},URL,PLAT:'七猫',KEEP:true,r:{ok:true,land,whoami:'fixture-native-id'},CREDS:{url:'https://new-media-fx.qimao.com/backend/login'},PORT:36019,args:[],chromeCtl:{killPort:async()=>({status:'closed'}),launchChrome:async()=>{}},waitDown:async()=>true,waitReady:async()=>true,cdp:async()=>verify,sleep:async()=>{},onLogin:async()=>scenario==='login',href:async()=>actual,cleanup:async()=>{cleaned++},out:o=>{out=o},Promise});
 await vm.runInContext('(async()=>{'+retain+'})()',c);
 ok(!!out.retained===(scenario==='ok'),'retention '+scenario);ok(!!out.ok===(scenario==='ok'),'success contract '+scenario);ok(scenario==='ok'?out.port===36019:out.port===undefined&&cleaned===1,'port/cleanup '+scenario);
}
console.log('PASS '+checks+' assertions: runner body VM/mocks only; no Chrome, credentials, or platform writes');
