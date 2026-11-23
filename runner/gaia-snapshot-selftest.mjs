// Production snapshot/auth helpers; synthetic browser transport and native auth only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { captureBrowserState, restoreBrowserState, writeBrowserSnapshot, readBrowserSnapshot } from './browser-session-state.mjs';
import { createAccountSessionManager } from './account-session-manager.mjs';
import { authFingerprint } from './retained-session.mjs';
let checks=0;const check=fn=>{fn();checks++};
const secret='fixture-bearer-never-printed';
function fixture({origin='https://gaia.zhangyue.com',url=origin+'/promotion-config/promotion-link-list',token=secret,identity='fixture-agent',http=200,cookies=[],tokenAfterRestore,identityAfterRestore}={}) {
  const makeStorage = initial => {const s={...initial};Object.defineProperties(s,{getItem:{value:k=>s[k]||null},setItem:{value:(k,v)=>{s[k]=String(v)}},clear:{value:()=>{for(const k of Object.keys(s))delete s[k]}}});return s};
  let nativeIdentity=identity,restoring=false;const calls=[];let source='';
  const localStorage=makeStorage(token?{token,zyToken:token}:{}),sessionStorage=makeStorage({});
  const location={origin,href:url,pathname:new URL(url).pathname};
  const context=vm.createContext({location,document:{readyState:'complete'},localStorage,sessionStorage,fetch:async (route,options)=>{assert.equal(route,'/gaia/v1/open_api/user');assert.equal(options.credentials,'include');const supplied=options.headers.Authorization;const current=localStorage.getItem('token')||localStorage.getItem('zyToken');return {ok:http===200&&!!current&&supplied==='Bearer '+current,json:async()=>({body:nativeIdentity?{agent_id:nativeIdentity}:{}})}}});
  const ctx={page:{id:'one'},pages:[{id:'one',type:'page',url}],close(){},ev:expression=>vm.runInContext(expression,context),send:async(method,params={})=>{calls.push({method});
    if(method==='Network.getAllCookies')return {cookies};
    if(method==='Page.addScriptToEvaluateOnNewDocument'){source=params.source;return {identifier:'fixture-script'}}
    if(method==='Storage.clearDataForOrigin'){localStorage.clear();sessionStorage.clear()}
    if(method==='Page.navigate'){location.href=params.url;const u=new URL(params.url);location.origin=u.origin;location.pathname=u.pathname;if(params.url!=='about:blank'){restoring=true;vm.runInContext(source,context);if(tokenAfterRestore!==undefined){localStorage.setItem('token',tokenAfterRestore);localStorage.setItem('zyToken',tokenAfterRestore)}if(identityAfterRestore!==undefined)nativeIdentity=identityAfterRestore}}
    return {};
  }};return {ctx,calls,localStorage,context,restoring:()=>restoring};
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gaia-snapshot-fixture-'));
try {
 const live=fixture(),snapshot=await captureBrowserState(live.ctx);
 check(()=>assert.equal(snapshot.cookies.length,0));
 check(()=>assert.equal(snapshot.gaiaAuth.schema,'gaia-native-bearer-v1'));
 check(()=>assert.equal(snapshot.gaiaAuth.identity,'fixture-agent'));
 check(()=>assert.match(snapshot.gaiaAuth.proof,/^[a-f0-9]{64}$/));
 const key='a'.repeat(64);writeBrowserSnapshot(root,key,{...snapshot,key,platform:'掌阅',servedAccount:'A'});const restored=readBrowserSnapshot(root,key);
 check(()=>assert.equal(restored.gaiaAuth.proof,snapshot.gaiaAuth.proof));
 if(process.platform==='win32')check(()=>assert(fs.existsSync(path.join(root,'runner/tmp/account-session-win-v1',key+'.json'))));
 else check(()=>assert.equal(fs.statSync(path.join(root,'runner/tmp/account-session-v1',key+'.json')).mode&0o777,0o600));
 const target=fixture({token:'old-worker-token'});await restoreBrowserState(target.ctx,restored);
 check(()=>assert.equal(target.localStorage.token,secret));
 check(()=>assert(target.restoring()));
 check(()=>assert(!target.calls.some(x=>x.method==='Network.setCookies')));
 check(()=>assert.equal(target.calls.at(-1).method,'Page.removeScriptToEvaluateOnNewDocument'));
 for(const options of [{token:''},{http:401},{identity:''}]){await assert.rejects(()=>captureBrowserState(fixture(options).ctx),/snapshot-gaia-auth-missing/);checks++}
 for(const options of [{origin:'https://wrong.invalid'},{origin:'https://gaia.zhangyue.com.evil.invalid'}]){await assert.rejects(()=>captureBrowserState(fixture(options).ctx),/snapshot-cookies-missing/);checks++}
 await assert.rejects(()=>captureBrowserState(fixture({url:'https://gaia.zhangyue.com/login'}).ctx),/snapshot-origin-invalid/);checks++;
 const malformed=[
  {...snapshot,gaiaAuth:undefined},
  {...snapshot,origin:'https://wrong.invalid'},
  {...snapshot,url:'https://gaia.zhangyue.com/login'},
  {...snapshot,local:[]},
  {...snapshot,session:{bad:5}},
  {...snapshot,local:{token:'different-token'}},
  {...snapshot,gaiaAuth:{...snapshot.gaiaAuth,identity:'other-agent'}},
  {...snapshot,cookies:null},
  {...snapshot,cookies:[null]},
 ];
 for(const value of malformed){const destination=fixture();await assert.rejects(()=>restoreBrowserState(destination.ctx,value),/snapshot-/);checks++;check(()=>assert.equal(destination.calls.length,0))}
 for(const options of [{identityAfterRestore:'other-agent'},{tokenAfterRestore:'rotated-token'},{http:401},{identityAfterRestore:''}]){const destination=fixture(options);await assert.rejects(()=>restoreBrowserState(destination.ctx,snapshot),/snapshot-gaia-(?:auth-missing|identity-changed)/);checks++;check(()=>assert.equal(destination.calls.at(-1).method,'Page.removeScriptToEvaluateOnNewDocument'))}
 await assert.rejects(()=>restoreBrowserState(fixture().ctx,{version:1,url:'https://fixture.invalid/home',origin:'https://fixture.invalid',local:{unrelated:'present'},session:{},cookies:[]}),/snapshot-cookies-missing/);checks++;
 const ordinary=fixture({origin:'https://fixture.invalid',cookies:[{name:'sid',value:'fixture',domain:'fixture.invalid',path:'/'}]});
 const normal=await captureBrowserState(ordinary.ctx);check(()=>assert.equal(normal.gaiaAuth,undefined));check(()=>assert.equal(normal.cookies.length,1));
 assert.throws(()=>readBrowserSnapshot(root,'b'.repeat(64)),{code:'ENOENT'});checks++;
 // Production manager consumes the saved exact-account snapshot, then verifies native identity.
 const workerContext=fixture({token:'prior-worker-token'}),records=new Map([[key,{servedAccount:'A',plat:'掌阅',slot:'',profile:'legacy-fixture',port:30101,chromePid:1,sessionVersion:'v1',createdAt:Date.now(),identity:'fixture-agent',authFingerprint:'fixture-agent'}]]);
 const scope={ports:new Map(),releases:[]},locks=new Set();let authenticated=0,verified=0;
 const manager=createAccountSessionManager({records,version:()=> 'v2',acquire:k=>{if(locks.has(k))return null;locks.add(k);return {key:k}},release:l=>locks.delete(l.key),alive:async()=>true,owns:async()=>true,launch:async x=>({...x,port:30202,chromePid:2}),stop:async()=>{},capture:async()=>captureBrowserState(workerContext.ctx),restore:async(_worker,saved)=>restoreBrowserState(workerContext.ctx,saved),read:k=>readBrowserSnapshot(root,k),write:(k,value)=>writeBrowserSnapshot(root,k,value),verify:async record=>{verified++;return {ok:await authFingerprint(workerContext.ctx,'掌阅')===record.identity}},authenticate:async()=>{authenticated++;throw Error('must-not-authenticate')},workerRecords:new Map(),idleMs:0});
 const loaded=await manager.load(key,{account:'fixture-login',password:'fixture-password'},scope);
 check(()=>assert.equal(loaded.identity,'fixture-agent'));check(()=>assert.equal(authenticated,0));check(()=>assert.equal(verified,1));
 check(()=>assert.equal(records.get(key).sessionVersion,'v2'));check(()=>assert.equal(readBrowserSnapshot(root,key).gaiaAuth.identity,'fixture-agent'));
 for(const release of scope.releases.reverse())await release();check(()=>assert.equal(locks.size,0));

 const runner=fs.readFileSync(new URL('./gaia-run1.mjs',import.meta.url),'utf8');
 const exact=runner.slice(runner.indexOf('async function apiExactLinkSnapshot('),runner.indexOf('async function apiPreCheckLink('));
 const link=(fg,name='fixture',book_id=1,created_at='2000-01-01T00:00:00+08:00')=>({id:fg,channel_id:fg,name,book_id,created_at});
 const old=link('1007377664'), fresh=link('1007377665'), other=link('1007377666','other');
 let pages=[], expectedScope={agentId:12,uid:23,APPU:'fixture-app'};
 const cx=vm.createContext({NAME:'fixture',apiLoginResolve:async()=>expectedScope,gfetch:async(_path,opt)=>{
   const data=JSON.parse(opt.body);
   assert.deepEqual([data.reseller_id,data.users,data.application_uniq_id,data.book_id],[[12],[23],['fixture-app'],[1]]);
   return pages[data.page-1];
 }});
 const {snapshot:linkSnapshot,selectNew}=vm.runInContext(exact+';({snapshot:apiExactLinkSnapshot,selectNew:gaiaNewLink});',cx);
 pages=[{code:0,body:{list:[old],total_count:1}}];
 const before=await linkSnapshot('1');
 pages=[{code:0,body:{list:[other,old],total_count:3}},{code:0,body:{list:[fresh],total_count:3}}];
 const after=await linkSnapshot('1');
 check(()=>assert.equal(selectNew(before,after).id,fresh.channel_id));
 check(()=>assert.throws(()=>selectNew(after,after),/新增同名链接 0 条/));
 check(()=>assert.throws(()=>selectNew(new Map(),after),/新增同名链接 2 条/));
 pages=[{code:0,body:{list:[old],total_count:2}},{code:0,body:{list:[old],total_count:2}}];
 await assert.rejects(()=>linkSnapshot('1'),/列表行异常或重复/);checks++;
 pages=[{code:0,body:{list:[old],total_count:3}},{code:0,body:{list:[],total_count:3}}];
 await assert.rejects(()=>linkSnapshot('1'),/列表返回不完整/);checks++;
 pages=[{code:99,body:{list:[],total_count:0}}];
 await assert.rejects(()=>linkSnapshot('1'),/列表返回不完整/);checks++;
 console.log('gaia-snapshot: '+checks+'/'+checks+' passed; production capture/disk/restore/native-auth helpers, synthetic transport, zero platform requests');
} finally {fs.rmSync(root,{recursive:true,force:true})}
