// Actual production QR/API/controller consumers with synthetic browser/network only.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash,randomUUID} from 'node:crypto';
import {verifyJzTicket,JZ_BUSINESS_SCHEMA} from './jz-ticket.mjs';import {makeRunContext} from './acc-set-context.mjs';import {whoamiGate} from './acc-sets.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');assert(/^\/(?:private\/)?tmp\/account-pool-jz-/.test(root),'isolated source root required');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jz-business-fixture-'));const token='fixture-private-business-token';const data={id:123,app_id:79,wechat_app_id:'fixture-wx',name:'抖音-夹具书城'};
const preload=path.join(dir,'preload.mjs');let checks=0,serial=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++};
const preSource=[
"import fs from 'node:fs';",
"const cfg=JSON.parse(process.env.JZ_BUSINESS_FIXTURE),audit={native:0,navigation:0,list:0,generate:0,template:0,cdp:0};let tabs=cfg.initial||'business',reads=0,local=0;",
"const save=()=>fs.writeFileSync(cfg.audit,JSON.stringify(audit));const timer=globalThis.setTimeout;globalThis.setTimeout=(f,ms,...args)=>timer(f,ms>=10000?1000:0,...args);",
"if(cfg.atomicFail){const original=fs.renameSync;fs.renameSync=(a,b)=>{if(String(b)===process.env.JZ_SESSION_FILE)throw Error('fixture-atomic');return original(a,b)}}",
"globalThis.fetch=async(input,options={})=>{const u=new URL(input);if(u.hostname==='127.0.0.1'){local++;if(cfg.afterPoll&&local>2)tabs='business';save();return{json:async()=>tabs==='empty'||(cfg.closesAfterPoll&&local>1)?[]:[{type:'page',url:tabs==='business'?'https://vuebookshopadmin.hudonggz.cn/':tabs==='wrong'?'https://vuebookshopadmin.hudonggz.cn.evil.invalid/':'https://open.duanju.com/admind/login.html?open_id=fixture-consumed&undid=fixture-consumed',webSocketDebuggerUrl:'ws://fixture-page'}]}};",
"if(u.origin!=='https://open.duanju.com')throw Error('unexpected-network');",
"if(u.pathname.includes('/agent.platform/list')){audit.list++;save();throw Error('one-use-list-forbidden')};if(u.pathname.includes('/generate/token')){audit.generate++;save();throw Error('generate-forbidden')};",
"if(u.pathname==='/v1/user/detail'){audit.native++;save();if(cfg.networkFail)throw Error('fixture-network');return{status:cfg.status||200,url:u.href,json:async()=>({code:'ok',data:cfg.identity||"+JSON.stringify(data)+"})}};",
"if(u.pathname==='/admin/put/link/template/index'){audit.template++;save();if(options.headers['X-JiuZhou-Authorization']!=="+JSON.stringify(token)+")throw Error('wrong-token');return{status:200,json:async()=>({code:'ok',data:[{id:7,template_name:'fixture-template',put_channel:'fixture'}]})}};throw Error('unexpected-platform-path');};",
"globalThis.WebSocket=class{constructor(){queueMicrotask(()=>this.onopen?.())}send(raw){const c=JSON.parse(raw);if(c.method==='Page.navigate'){audit.navigation++;tabs='callback';save();return}if(c.method!=='Runtime.evaluate')throw Error('unexpected-cdp');audit.cdp++;reads++;save();const value={origin:'https://vuebookshopadmin.hudonggz.cn',token:cfg.noToken?'':cfg.tokenSwitch&&reads>1?'different-token':"+JSON.stringify(token)+"};queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:c.id,result:{result:{value}}})}))}close(){}};"
];fs.writeFileSync(preload,preSource.join('\n'));
function run(file,options={}){const audit=path.join(dir,'audit-'+(++serial)+'.json');const target=options.target||path.join(root,'runner/tmp/account-session-v1','fixture-'+serial+'.jz.json');const child=spawnSync(process.execPath,['--import',preload,path.join(root,'runner',file),...(file==='jz-login-qr.mjs'?['12345','--renew','--timeout','10']:[])],{cwd:root,env:{...process.env,ACCOUNT:'A',JZ_SESSION_FILE:target,JZ_APP_NAME:'夹具书城',...options.env,JZ_BUSINESS_FIXTURE:JSON.stringify({...options,audit})},encoding:'utf8',timeout:15000});eq(child.signal,null);for(const s of [token,'fixture-consumed'])eq((child.stdout+child.stderr).includes(s),false);let evidence;try{evidence=JSON.parse(fs.readFileSync(audit,'utf8'))}catch{throw Error('fixture child failed before audit: '+child.stderr)}eq(evidence.list,0);eq(evidence.generate,0);return{child,evidence,target};}
try{
const ready=run('jz-login-qr.mjs');eq(ready.child.status,0);eq(ready.evidence.navigation,0);const ticket=JSON.parse(fs.readFileSync(ready.target,'utf8'));eq(ticket.kind,JZ_BUSINESS_SCHEMA);eq(ticket.version,2);eq(fs.statSync(ready.target).mode&0o777,0o600);
const waited=run('jz-login-qr.mjs',{initial:'callback',afterPoll:true});eq(waited.child.status,0);eq(waited.evidence.navigation,0);
const delayed=run('jz-login-qr.mjs',{initial:'empty',afterPoll:true});eq(delayed.child.status,0);
for (const options of [{initial:'empty'}, {initial:'callback',closesAfterPoll:true}]) {
  const result=run('jz-login-qr.mjs',options);
  eq(result.child.status,4);eq(JSON.parse(result.child.stdout).error,'no-tab');eq(fs.existsSync(result.target),false);
}
for(const options of [{status:401},{networkFail:true},{tokenSwitch:true},{identity:{...data,wechat_app_id:''}},{env:{JZ_EXPECTED_BUSINESS_PROOF:'wrong'}},{atomicFail:true}]){const target=path.join(root,'runner/tmp/account-session-v1','old-'+serial+'.jz.json');fs.writeFileSync(target,'preserve-old');const r=run('jz-login-qr.mjs',{...options,target});eq(r.child.status,options.atomicFail?4:3);eq(fs.readFileSync(target,'utf8'),'preserve-old');eq(r.evidence.navigation,0);}
for(const options of [{noToken:true},{initial:'callback'},{initial:'wrong'}]){const r=run('jz-login-qr.mjs',options);eq(r.child.status,3);eq(fs.existsSync(r.target),false);}
const app=run('jz-api.mjs',{target:ready.target,env:{JZ_LIST_APP:'1'}});eq(app.child.status,0);eq(JSON.parse(app.child.stdout).小程序,[{名:'夹具书城'}]);eq(app.evidence.template,0);
const tpl=run('jz-api.mjs',{target:ready.target,env:{JZ_LIST_TPL:'1'}});eq(tpl.child.status,0);eq(JSON.parse(tpl.child.stdout).wechat_app_id,'fixture-wx');eq(tpl.evidence.template,1);
const wrong=run('jz-api.mjs',{target:ready.target,env:{JZ_LIST_TPL:'1',JZ_APP_NAME:'别的书城'}});eq(wrong.child.status,4);eq(wrong.evidence.template,0);
const produced=whoamiGate('九州','','fixture-wx',null);eq(produced.anchor,'fixture-wx');eq(whoamiGate('九州','','other','fixture-wx').ok,false);eq(whoamiGate('九州','','',null).ok,false);
const entry={id:'bid-9',acc:'A',chain:'std',plats:{九州:{miniapp:'夹具书城',idAnchor:produced.anchor,sessionKey:'a'.repeat(64),callback:{id:7,name:'fixture-template'},recharge:{id:7,name:'fixture-template'}}}};
const ctx=makeRunContext(entry,{acc:'A',id:'bid-9',chain:'std',platform:'九州'});const contextual=run('jz-api.mjs',{target:ready.target,env:{JZ_LIST_TPL:'1',L1_ACC_SET:'bid-9',L1_ACC_SET_CONTEXT:ctx.encoded}});assert.equal(contextual.child.status,0,contextual.child.stderr);checks++;eq(contextual.evidence.template,1);
const badEntry=structuredClone(entry);badEntry.plats.九州.idAnchor='wrong-app';const badCtx=makeRunContext(badEntry,{acc:'A',id:'bid-9',chain:'std',platform:'九州'});for(const flag of ['JZ_LIST_TPL','JZ_LIST_APP']){const bad=run('jz-api.mjs',{target:ready.target,env:{[flag]:'1',L1_ACC_SET:'bid-9',L1_ACC_SET_CONTEXT:badCtx.encoded}});eq(bad.child.status,4);eq(bad.evidence.template,0);}
const source=fs.readFileSync(path.join(root,'runner/jz-session.mjs'),'utf8');const panel=fs.readFileSync(path.join(root,'runner/panel/panel.mjs'),'utf8');const key='a'.repeat(64);const records=new Map([[key,{servedAccount:'A',plat:'九州',port:12345,profile:'credtest-fixture',chromePid:77,mode:'human',ownerDraft:'owner',createdAt:Date.now(),sessionVersion:'fixture',authProof:key,authFingerprint:'old-callback-proof',key}]]);let owned=true,identity=data,launches=0;
const chrome={probePort:async()=>true,profilePath:p=>path.join(dir,p),launchChrome:async()=>{launches++}};const native=(t,o)=>verifyJzTicket(t,{...o,fetcher:async()=>({status:200,url:'https://open.duanju.com/v1/user/detail',json:async()=>({code:'ok',data:identity})})});
const factory=new Function('fs','path','net','createHash','randomUUID','findOwnedSessionProcess','verifyJzTicket',source.replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'')+'\nreturn {testJzSession,jzSessionReady,verifyJzSessionTicket};');const controller=factory(fs,path,{},createHash,randomUUID,async()=>owned?77:99,native);
const accepted=await controller.testJzSession({root,account:'A',key,owner:'owner',records,chrome,version:'fixture-new',spawn:async(_f,args,env)=>{const r=run('jz-login-qr.mjs',{target:env.JZ_SESSION_FILE,env:{JZ_EXPECTED_BUSINESS_PROOF:env.JZ_EXPECTED_BUSINESS_PROOF}});return{exitCode:r.child.status,stdout:r.child.stdout}}});eq(accepted.ok,true);eq(launches,0);eq(records.get(key).authFingerprint.startsWith(JZ_BUSINESS_SCHEMA+':'),true);const restored=JSON.parse(JSON.stringify(records.get(key)));eq((await controller.verifyJzSessionTicket(restored,root)).proof,ticket.proof);
const selected=panel.slice(panel.indexOf('async function selectedJzTicket('),panel.indexOf('async function accSetProbeLogin('));const select=new Function('ACCOUNT_WORK','LOGIN_TEST_SESSIONS','holdWorkPort','jzSessionReady','PROJECT_ROOT','chromeCtl','jzSessionFile',selected+';return selectedJzTicket;')({getStore:()=>({})},records,()=>{},controller.jzSessionReady,root,chrome,(r,k)=>path.join(r,'runner/tmp/account-session-v1',k+'.jz.json'));eq((await select('A',key)).record,records.get(key));identity={...data,id:'different'};await assert.rejects(select('A',key),{message:'jz-ticket-invalid'});checks++;identity=data;owned=false;await assert.rejects(select('A',key),{message:'jz-ticket-invalid'});checks++;
// Shared Panel login and L1 ignore the tier-specific keys, including after a restart.
const {sharedJzSession,verifySharedJz}=await import('./jz-shared-session.mjs');
const shared=sharedJzSession(root,'A');
eq(shared.port,9250);
const legacy=records.get(key);
legacy.savedReferences=['bid-2'];
const helpers=panel.slice(panel.indexOf('async function sharedJzTicket('),panel.indexOf('async function selectedJzTicket('));
const ports=[];
const sharedPanel=new Function('PROJECT_ROOT','LOGIN_TEST_SESSIONS','ACCOUNT_WORK','CUSTOMER_PANEL','sharedJzSession','verifySharedJz','holdWorkPort',
  helpers+';return {loginSharedJz,tierJzTicket,sharedJzStatus};')(root,records,{getStore:()=>({})},false,sharedJzSession,
  (r,a,recs,session)=>verifySharedJz(r,a,recs,session,native,async()=>{throw Error('session-page-missing')}),port=>ports.push(port));
identity=data;
eq((await sharedPanel.loginSharedJz('A',{})).sessionKey,shared.key);
eq((await sharedPanel.tierJzTicket('A',key)).file,shared.file);
records.clear();
eq((await sharedPanel.tierJzTicket('A','different-old-tier-key')).file,shared.file);
eq((await sharedPanel.sharedJzStatus('A',data.wechat_app_id)).alive,true);
eq((await sharedPanel.sharedJzStatus('A','another-miniapp')).alive,false);
eq(ports.every(port=>port===9250),true);
const expired={...ticket,token:'fixture-expired'};
fs.writeFileSync(shared.file,JSON.stringify(expired));
const verifyRenewed=(t,o)=>t.token===expired.token?Promise.reject(Error('jz-ticket-invalid')):native(t,o);
const current=async record=>{eq(record.port,9250);return ticket};
identity={...data,id:'another-principal'};
await assert.rejects(verifySharedJz(root,'A',records,shared,verifyRenewed,current),{message:'jz-ticket-invalid'});
eq(JSON.parse(fs.readFileSync(shared.file)),expired);
identity=data;
eq((await verifySharedJz(root,'A',records,shared,verifyRenewed,current)).proof,ticket.proof);
eq(JSON.parse(fs.readFileSync(shared.file)).token,ticket.token);
eq((await sharedPanel.tierJzTicket('A','bid-4')).file,shared.file);
fs.writeFileSync(shared.file,JSON.stringify(expired));
records.set(key,legacy);
eq((await verifySharedJz(root,'A',records,shared,verifyRenewed,async()=>{throw Error('session-page-missing')})).proof,ticket.proof);
eq(JSON.parse(fs.readFileSync(shared.file)).token,ticket.token);


// Run the real aggregate with NODE_OPTIONS inherited by its actual jz-api child.
const aggregate=path.join(dir,'aggregate.mjs');fs.writeFileSync(aggregate,'import {probeMiniapp,probe} from '+JSON.stringify(new URL('./params-probe.mjs',import.meta.url).href)+';const result=process.env.JZ_AGG_TPL==="1"?await probe("九州",{JZ_APP_NAME:"夹具书城"}):await probeMiniapp("九州");console.log(JSON.stringify(result));');
for(const templates of [false,true]){const audit=path.join(dir,'aggregate-'+templates+'.json');const child=spawnSync(process.execPath,[aggregate],{cwd:root,env:{...process.env,ACCOUNT:'A',JZ_SESSION_FILE:ready.target,JZ_AGG_TPL:templates?'1':'0',NODE_OPTIONS:'--import '+preload,JZ_BUSINESS_FIXTURE:JSON.stringify({audit})},encoding:'utf8',timeout:15000});eq(child.status,0);const out=JSON.parse(child.stdout);eq(out.whoami,'fixture-wx');eq(templates?out.recharge.length:out.cands.length,1);eq((child.stdout+child.stderr).includes(token),false);}
console.log('jz-business-session: '+checks+'/'+checks+' passed; actual QR/API/controller/context consumers, synthetic network, zero list/generate/platform requests');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
