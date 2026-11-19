// Real Chrome, exclusively a loopback synthetic website in a source-only temporary tree.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import * as chrome from './chrome-ctl.mjs';
import {connectSessionPage,captureBrowserState,restoreBrowserState,resetBrowserState} from './browser-session-state.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
assert(root.startsWith('/tmp/account-pool-session-'),'isolated source-only root required');
let checks=0;const check=(v,m)=>{assert(v,m);checks++};
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>session fixture</title><p>local fixture only</p>')});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const profile='accworker-fixture-'+Date.now(),dir=chrome.profilePath(profile);let ctx,stage='launch';
try{
 await chrome.ensureProfileDir(profile);await chrome.launchChrome(port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+dir,'--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check',origin]);
 for(let n=0;n<60;n++){if(await chrome.probePort(port,400))break;await new Promise(r=>setTimeout(r,250))}
 stage='initial-navigation';ctx=await connectSessionPage(port);await ctx.send('Page.navigate',{url:origin});let initialReady=false;for(let n=0;n<60;n++){if(await ctx.ev('location.origin==='+JSON.stringify(origin)+'&&document.readyState==='+JSON.stringify('complete'))){initialReady=true;break}await new Promise(r=>setTimeout(r,100))}if(!initialReady){console.error(await ctx.ev('({url:location.href,ready:document.readyState})'));throw Error('fixture-page-not-ready')}
 stage='set-A';await ctx.ev('document.cookie="sid=fixture-A;path=/";localStorage.setItem("account","A");sessionStorage.setItem("nonce","A")');
 stage='capture-A';const a=await captureBrowserState(ctx);check(a.local.account==='A'&&a.session.nonce==='A','capture real browser storage');
 stage='reset-for-B';await resetBrowserState(ctx);await ctx.send('Page.navigate',{url:origin});await new Promise(r=>setTimeout(r,300));await ctx.ev('document.cookie="sid=fixture-B;path=/";localStorage.setItem("account","B");localStorage.setItem("onlyB","true");sessionStorage.setItem("nonce","B")');
 stage='capture-B';const b=await captureBrowserState(ctx);check(b.local.account==='B','second principal captured');
 ctx.close();ctx=await connectSessionPage(port);stage='restore-A';await restoreBrowserState(ctx,a);
 let actual=await ctx.ev('({cookie:document.cookie,account:localStorage.getItem("account"),onlyB:localStorage.getItem("onlyB"),nonce:sessionStorage.getItem("nonce")})');
 check(actual.cookie==='sid=fixture-A'&&actual.account==='A'&&actual.nonce==='A'&&actual.onlyB===null,'restore A completely removes B state');
 stage='restore-B';await restoreBrowserState(ctx,b);actual=await ctx.ev('({cookie:document.cookie,account:localStorage.getItem("account"),nonce:sessionStorage.getItem("nonce")})');
 check(actual.cookie==='sid=fixture-B'&&actual.account==='B'&&actual.nonce==='B','same port restores B independently');
 ctx.close();ctx=null;await chrome.killPort(port);check(!(await chrome.probePort(port,400)),'owned browser is closed');
 console.log('browser-session-state: '+checks+'/'+checks+' passed; real Chrome, localhost fixtures only, zero platform requests');
}catch(e){console.error('browser-fixture-stage='+stage);throw e}finally{try{ctx?.close()}catch{}await chrome.killPort(port);server.close();if(!(await chrome.probePort(port,400)))fs.rmSync(dir,{recursive:true,force:true})}
