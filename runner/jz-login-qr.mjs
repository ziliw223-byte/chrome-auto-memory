#!/usr/bin/env node
// Verify the existing business window; never replay its one-use SSO callback.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyJzTicket, JZ_TICKET_ORIGIN, JZ_BUSINESS_HOST, JZ_BUSINESS_SCHEMA } from './jz-ticket.mjs';
import { connectSessionPage } from './browser-session-state.mjs';
const PORT = +(process.argv[2] || 9250);
const sharedLogin=process.argv.includes('--shared-login');
const OPEN_ONLY = process.argv.includes('--open-only');
const tIdx = process.argv.indexOf('--timeout');
const TIMEOUT_S = tIdx > 0 ? Math.max(10, +(process.argv[tIdx + 1] || 180)) : 180;
const LOGIN_URL = JZ_TICKET_ORIGIN + '/admind/login.html';
const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const t0 = Date.now();
const out = value => console.log(JSON.stringify({ms:Date.now()-t0,...value}));
const listTabs = async () => { try { const r=await fetch('http://127.0.0.1:'+PORT+'/json/list',{signal:AbortSignal.timeout(4000)});return (await r.json()).filter(t=>t.type==='page'); } catch{return null} };
const findLogin = tabs => tabs.find(t => { try { const url = new URL(t.url); return url.origin === JZ_TICKET_ORIGIN && url.pathname === '/admind/login.html'; } catch { return false; } });
const businessPage = tabs => tabs.find(t=>{try{const u=new URL(t.url);return u.protocol==='https:'&&u.hostname===JZ_BUSINESS_HOST&&!u.port}catch{return false}});
async function captureBusiness(tabs) {
  if(!businessPage(tabs))return null;
  const ctx=await connectSessionPage(PORT,{host:JZ_BUSINESS_HOST});
  try {
    const read=async()=>{const value=await ctx.ev('({origin:location.origin,token:localStorage.getItem("BOOKSHOP_DISTRIBUTION_TOKEN")||""})');if(value?.origin!=='https://'+JZ_BUSINESS_HOST)throw Error('jz-ticket-invalid');return value.token;};
    const token=await read();if(!token)return null;
    const ticket={version:2,kind:JZ_BUSINESS_SCHEMA,token,at:Date.now()};
    const verified=await verifyJzTicket(ticket,{expectedProof:process.env.JZ_EXPECTED_BUSINESS_PROOF||''});
    if(await read()!==token)throw Error('jz-ticket-invalid');
    return {...ticket,proof:verified.proof};
  } finally {ctx.close()}
}
function save(ticket) {
  let tmp;
  try {
    if(!process.env.JZ_SESSION_FILE)throw Error('session-target-required');
    const target=path.resolve(process.env.JZ_SESSION_FILE),allowed=path.join(RUNNER,'tmp','account-session-v1')+path.sep;
    if(!target.startsWith(allowed))throw Error('invalid-session-path');
    fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});tmp=target+'.write-'+process.pid;
    fs.writeFileSync(tmp,JSON.stringify(ticket),{flag:'wx',mode:0o600});fs.renameSync(tmp,target);
    out({ok:true,port:PORT,retained:true,form:'headed',ticketVersion:2,detail:'九州原业务窗口登录身份已验证并保存'});process.exit(0);
  } catch {if(tmp)try{fs.rmSync(tmp,{force:true})}catch{};out({ok:false,error:'session-write-failed'});process.exit(4)}
}
let tabs=await listTabs();
for (let attempt = 0; tabs?.length === 0 && attempt < 3; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 1000));
  tabs = await listTabs();
}
if(!tabs){out({ok:false,error:'port-down'});process.exit(4)}
// Capture before any navigation, including --renew. Valid business windows are never reset.
try { const ticket=await captureBusiness(tabs);if(ticket){if(!OPEN_ONLY){await new Promise(r=>setTimeout(r,5000));const final=await captureBusiness(await listTabs()||[]);if(!final||final.proof!==ticket.proof||final.token!==ticket.token)throw Error('jz-ticket-invalid');save(final)}out({ok:true,opened:true});process.exit(0)} }
catch {if(!sharedLogin){out({ok:false,error:'jz-ticket-invalid',needHuman:true,port:PORT,retained:true,form:'headed'});process.exit(3)}}
// Preserve an existing business page without token for manual recovery.
if(sharedLogin && !findLogin(tabs)) {
  try {
    const r=await fetch('http://127.0.0.1:'+PORT+'/json/new?'+encodeURIComponent(LOGIN_URL),{method:'PUT',signal:AbortSignal.timeout(5000)});
    if(!r.ok)throw Error('nav-fail');
  } catch {out({ok:false,error:'nav-fail'});process.exit(4)}
} else if(!businessPage(tabs) && !findLogin(tabs)) {
  const pg=tabs.find(t=>t.url&&!/^chrome/.test(t.url))||tabs.at(-1);
  if(!pg){out({ok:false,error:'no-tab'});process.exit(4)}
  let ws;
  try {ws=new WebSocket(pg.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('nav-timeout')),5000);ws.onopen=()=>{clearTimeout(timer);resolve()};ws.onerror=()=>{clearTimeout(timer);reject(Error('nav-fail'))}});ws.send(JSON.stringify({id:1,method:'Page.navigate',params:{url:LOGIN_URL}}));await new Promise(r=>setTimeout(r,2500));}
  catch {out({ok:false,error:'nav-fail'});process.exit(4)}finally{ws?.close()}
}
if(OPEN_ONLY){out({ok:true,opened:true,detail:'九州原窗口已保留，请在窗口完成登录'});process.exit(0)}
console.error('[jz-login-qr] 请在原九州窗口完成扫码及小程序选择，等待业务页认证确认');
let emptyPolls = 0;
for(let waited=0;waited<=TIMEOUT_S;waited+=3){
  await new Promise(r=>setTimeout(r,3000));tabs=await listTabs();if(!tabs){out({ok:false,error:'port-down'});process.exit(4)}
  emptyPolls = tabs.length ? 0 : emptyPolls + 1;
  if (emptyPolls >= 3) { out({ok:false,error:'no-tab',needHuman:true,port:PORT}); process.exit(4); }
  try {const ticket=await captureBusiness(tabs);if(ticket){await new Promise(r=>setTimeout(r,5000));const final=await captureBusiness(await listTabs()||[]);if(!final||final.proof!==ticket.proof||final.token!==ticket.token)throw Error('jz-ticket-invalid');save(final)}}
  catch {if(!sharedLogin){out({ok:false,error:'jz-ticket-invalid',needHuman:true,port:PORT,retained:true,form:'headed'});process.exit(3)}}
}
out({ok:false,error:'timeout',needHuman:true,port:PORT,retained:true,form:'headed',detail:'未等到原业务窗口有效认证，窗口已保留'});process.exit(3);
