// Read-only system authentication diagnostics. Never logs account, cookies or response values.
import {fileURLToPath} from 'node:url';
import path from 'node:path';
export async function withSystemPage(port, action, {fetcher=fetch,Socket=globalThis.WebSocket,ms=8000,navigate=false}={}) {
 if(!Number.isInteger(+port)||+port<1024||+port>65535)throw Error('session-port-invalid');
 const version=await(await fetcher('http://127.0.0.1:'+port+'/json/version',{signal:AbortSignal.timeout(ms)})).json();
 const pages=await(await fetcher('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(ms)})).json();
 const candidates=pages.filter(p=>{try{const u=new URL(p.url);return p.type==='page'&&u.origin==='https://business.oceanengine.com'&&!/login|signin/.test(u.pathname)}catch{return false}});
 if(!candidates.length&&!navigate){const e=Error('login-required');e.pages=pages.filter(p=>p.type==='page').map(p=>{try{const u=new URL(p.url);return{host:u.hostname,path:u.pathname}}catch{return{host:'invalid',path:''}}});throw e;}
 const page=candidates.find(p=>new URL(p.url).pathname.startsWith('/ebp'))||candidates[0]||(navigate&&pages.find(p=>p.type==='page'&&p.url==='chrome://newtab/'));if(!page)throw Error('login-required');
 const socket=new Socket(page.webSocketDebuggerUrl);let id=0;const pending=new Map();
 const timeout=work=>new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('session-command-timeout')),ms);Promise.resolve().then(work).then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)});});
 try{
  await timeout(()=>new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=()=>reject(Error('session-socket-failed'));}));
  socket.onmessage=e=>{let m;try{m=JSON.parse(String(e.data))}catch{return}const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error||m.result?.exceptionDetails?p.reject(Error('session-command-failed')):p.resolve(m.result);};
  const send=(method,params={})=>timeout(()=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}));}));
  const ev=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result?.value;
  if(navigate&&!candidates.length){await send('Page.navigate',{url:'https://business.oceanengine.com/ebp/home'});await new Promise(r=>setTimeout(r,5000));}
  return await action({send,ev,ws:socket},{version,pages,page,candidates});
 }finally{socket.close();pending.clear();}
}
// A protected GET and stable authentication cookies bind the exact successful submitted login.
export async function readOceanSession(ctx,{expectedProof=''}={}){
 const state=await ctx.ev('({url:location.href,ready:document.readyState,loginForm:[...document.querySelectorAll("input[type=password]")].some(e=>e.getClientRects().length>0)})');
 let url;try{url=new URL(state?.url)}catch{throw Error('login-required')}
 if(url.origin!=='https://business.oceanengine.com'||url.port||url.username||url.password||!/^(?:\/ebp(?:\/|$)|\/site\/index(?:\/|$)|\/version-select(?:\/|$))/.test(url.pathname)||!['interactive','complete'].includes(state.ready)||state.loginForm)throw Error('login-required');
 const result=await ctx.ev('(async()=>{const r=await fetch("/api/ebp/ebp_info/get_global_info",{method:"GET",credentials:"include"});let body;try{body=await r.json()}catch{body=null}return {status:r.status,body};})()');
 if(result?.status!==200||!result.body||result.body.code!==0||!result.body.data||typeof result.body.data!=='object'||Array.isArray(result.body.data)||result.body.extra?.redirect_url){console.error('[ocean-session] '+JSON.stringify({status:result?.status,code:typeof result?.body?.code==='number'?result.body.code:null,hasData:!!result?.body?.data,redirect:!!result?.body?.extra?.redirect_url}));throw Error('login-required');}
 const cookies=await ctx.send('Network.getCookies',{urls:['https://business.oceanengine.com/']});
 const authNames=new Set(['sessionid','sessionid_ss','sid_tt','sid_guard','uid_tt','uid_tt_ss']);
 const bound=(cookies?.cookies||[]).filter(c=>authNames.has(c.name)&&c.value&&/^(?:\.)?(?:business\.)?oceanengine\.com$/.test(c.domain)&&(!c.expires||c.expires<0||c.expires>Date.now()/1000)).map(({name,value,domain,path})=>({name,value,domain,path})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 if(!bound.some(c=>['sessionid','sessionid_ss','sid_tt'].includes(c.name))){console.error('[ocean-session] '+JSON.stringify({hasAuthCookie:false,cookieCount:(cookies?.cookies||[]).length}));throw Error('session-auth-proof-missing');}
 const {createHash}=await import('node:crypto');const proof=createHash('sha256').update(JSON.stringify(bound)).digest('hex');
 if(expectedProof&&proof!==expectedProof)throw Error('account-mismatch');
 return{proof,verifiedHost:url.hostname,land:url.href};
}
function shape(value,depth=0){if(value===null)return'null';if(Array.isArray(value))return {type:'array',length:value.length,item:depth<4?shape(value[0],depth+1):'...'};if(typeof value==='object')return depth<5?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,shape(v,depth+1)])):'object';return typeof value;}
export async function diagnoseOceanSession(port,{navigate=false}={}){
 const {retainedProof}=await import('./retained-session.mjs');
 const {checkVerifiedSession,probeSessionVersion}=await import('./probe-session-guard.mjs');
 return withSystemPage(port,async(ctx,meta)=>{
  const state=await ctx.ev('({path:location.pathname,ready:document.readyState,hasLoginForm:[...document.querySelectorAll("input[type=password]")].some(e=>e.getClientRects().length>0)})');
  const cookieMeta=await ctx.send('Network.getAllCookies');const cookieNames=(cookieMeta.cookies||[]).filter(c=>c.domain.endsWith('oceanengine.com')).map(c=>({name:c.name,session:!c.expires||c.expires<0}));
  const first=await retainedProof(ctx);await new Promise(r=>setTimeout(r,1500));const second=await retainedProof(ctx);
  const response=await ctx.ev('(async()=>{const r=await fetch("/api/ebp/ebp_info/get_global_info",{method:"GET",credentials:"include"});let body;try{body=await r.json()}catch{body=null}return {status:r.status,body};})()');
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),version=probeSessionVersion(root);
  const guard=await checkVerifiedSession({plat:'巨量',port:+port,loginAccount:'diagnostic-not-identity',sessionVersion:version,createdAt:Date.now(),authProof:second},version);
  return {state,cookieNames,pageCount:meta.candidates.length,pagePaths:meta.candidates.map(p=>new URL(p.url).pathname),proofStable:first===second,guard,globalStatus:response.status,globalShape:shape(response.body),noValuesPrinted:true};
 },{navigate});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)&&process.argv[2]==='--diagnose'){
 try{console.log(JSON.stringify(await diagnoseOceanSession(Number(process.argv[3]),{navigate:process.argv.includes('--navigate')})));}catch(e){console.log(JSON.stringify({ok:false,error:e.message,...(e.pages?{pages:e.pages}:{})}));process.exitCode=1;}
}
