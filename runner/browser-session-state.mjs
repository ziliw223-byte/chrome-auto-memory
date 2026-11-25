// Machine-local authentication snapshots; never return snapshot contents to the UI.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { authFingerprint, retainedProof } from './retained-session.mjs';
import { windowsSnapshotPermissions } from './windows-snapshot-acl.mjs';
export async function connectSessionPage(port, { host = '', targetId = '', timeoutMs = 10000 } = {}) {
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list', {signal:AbortSignal.timeout(timeoutMs)})).json();
  const page = pages.find(p=>p.type==='page' && (!targetId || p.id===targetId) && (!host || (()=>{try{return new URL(p.url).hostname===host}catch{return false}})()));
  if(!page)throw new Error('session-page-missing');
  return { ...await connectDebuggerSocket(page.webSocketDebuggerUrl, timeoutMs), page, pages };
}

// Browser.close works through the browser endpoint even when Chrome has no page targets.
export async function connectSessionBrowser(port, timeoutMs = 10000) {
  const origin = '127.0.0.1:' + port;
  const reply = await fetch('http://' + origin + '/json/version', {redirect:'error', signal:AbortSignal.timeout(timeoutMs)});
  const address = reply.ok && (await reply.json()).webSocketDebuggerUrl;
  const endpoint = URL.canParse(address) && new URL(address);
  if (!endpoint || endpoint.protocol !== 'ws:' || endpoint.host !== origin || !endpoint.pathname.startsWith('/devtools/browser/'))
    throw Error('session-browser-endpoint-missing');
  return connectDebuggerSocket(endpoint.href, timeoutMs);
}

async function connectDebuggerSocket(address, timeoutMs) {
  const ws=new WebSocket(address), pending=new Map();let id=0;
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>{ws.close();reject(Error('session-connect-timeout'))},timeoutMs);ws.onopen=()=>{clearTimeout(t);resolve()};ws.onerror=()=>{clearTimeout(t);reject(Error('session-connect-failed'))}});
  ws.onmessage=e=>{let m;try{m=JSON.parse(String(e.data))}catch{return}const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error||m.result?.exceptionDetails?p.reject(Error('session-command-failed:'+p.method)):p.resolve(m.result)};
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>{pending.delete(n);reject(Error('session-command-timeout:'+method))},timeoutMs);pending.set(n,{resolve,reject,timer,method});ws.send(JSON.stringify({id:n,method,params}))});
  const ev=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result?.value;
  const disconnected=()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('session-closed'))}pending.clear()};
  ws.onclose=disconnected;
  return {ws,send,ev,close(){disconnected();ws.close()}};
}
const GAIA_ORIGIN = 'https://gaia.zhangyue.com';
const GAIA_AUTH_SCHEMA = 'gaia-native-bearer-v1';
const storageObject = value => !!value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value)?.constructor?.name === 'Object') && Object.values(value).every(v => typeof v === 'string');
function snapshotShape(state) {
  let url; try { url = new URL(state?.url); } catch { throw Error('snapshot-origin-invalid'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.origin !== state.origin || !storageObject(state.local) || !storageObject(state.session)) throw Error('snapshot-origin-invalid');
  const gaia = state.origin === GAIA_ORIGIN;
  if (gaia && (url.protocol !== 'https:' || url.port || /login|signin/i.test(url.pathname))) throw Error('snapshot-origin-invalid');
  return gaia;
}
function gaiaStateProof(state, identity) {
  const token = state.local.token || state.local.zyToken;
  if (typeof token !== 'string' || !token || typeof identity !== 'string' || !identity) throw Error('snapshot-gaia-auth-missing');
  return createHash('sha256').update(JSON.stringify([GAIA_AUTH_SCHEMA, GAIA_ORIGIN, token, identity])).digest('hex');
}
export function assertSnapshot(snapshot) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.cookies)) throw Error('snapshot-invalid');
  if (snapshot.cookies.some(c => !c || typeof c !== 'object' || typeof c.name !== 'string' || !c.name || typeof c.value !== 'string' || typeof c.domain !== 'string' || !c.domain || typeof c.path !== 'string' || !c.path.startsWith('/'))) throw Error('snapshot-invalid');
  const gaia = snapshotShape(snapshot);
  if (gaia) {
    const auth = snapshot.gaiaAuth;
    if (!auth || auth.schema !== GAIA_AUTH_SCHEMA || typeof auth.identity !== 'string' || !auth.identity || !/^[a-f0-9]{64}$/.test(auth.proof || '')) throw Error('snapshot-gaia-auth-missing');
    if (gaiaStateProof(snapshot, auth.identity) !== auth.proof) throw Error('snapshot-gaia-identity-changed');
  } else if (!snapshot.cookies.length) throw Error('snapshot-cookies-missing');
  return gaia;
}
export async function captureBrowserState(ctx) {
  const state=await ctx.ev('({url:location.href,origin:location.origin,local:Object.fromEntries(Object.entries(localStorage)),session:Object.fromEntries(Object.entries(sessionStorage))})');
  const gaia = snapshotShape(state);
  const cookies=(await ctx.send('Network.getAllCookies')).cookies;
  if(!Array.isArray(cookies))throw Error('snapshot-cookies-invalid');
  if (!gaia && !cookies.length) throw Error('snapshot-cookies-missing');
  let gaiaAuth;
  if (gaia) {
    let identity, proof;
    try { identity = await authFingerprint(ctx, '掌阅'); proof = await retainedProof(ctx, { platform: '掌阅', expectedFingerprint: identity }); }
    catch { throw Error('snapshot-gaia-auth-missing'); }
    if (gaiaStateProof(state, identity) !== proof) throw Error('snapshot-gaia-identity-changed');
    gaiaAuth = { schema: GAIA_AUTH_SCHEMA, identity, proof };
  }
  return {version:1,...state,cookies,...(gaiaAuth ? {gaiaAuth} : {})};
}
export async function resetBrowserState(ctx) {
  const origins=new Set();
  for(const page of ctx.pages||[]){try{const u=new URL(page.url);if(/^https?:$/.test(u.protocol))origins.add(u.origin)}catch{}if(page.type==='page'&&page.id!==ctx.page?.id)await ctx.send('Target.closeTarget',{targetId:page.id});}
  try{const origin=await ctx.ev('location.origin');if(/^https?:/.test(origin))origins.add(origin)}catch{}
  await ctx.send('Page.navigate',{url:'about:blank'});
  await ctx.send('Network.clearBrowserCookies');
  for(const origin of origins)await ctx.send('Storage.clearDataForOrigin',{origin,storageTypes:'all'});
}
export async function restoreBrowserState(ctx, snapshot) {
  const gaia = assertSnapshot(snapshot); // Validate before resetting a current authenticated worker.
  await resetBrowserState(ctx);
  await ctx.send('Page.enable');
  const cookies=snapshot.cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path,secure:c.secure,httpOnly:c.httpOnly,...(c.sameSite?{sameSite:c.sameSite}:{}),...(c.expires>0?{expires:c.expires}:{})}));
  if (cookies.length) await ctx.send('Network.setCookies',{cookies});
  const source='(()=>{if(location.origin!=='+JSON.stringify(snapshot.origin)+')return;localStorage.clear();sessionStorage.clear();const s='+JSON.stringify({local:snapshot.local,session:snapshot.session})+';for(const[k,v]of Object.entries(s.local))localStorage.setItem(k,v);for(const[k,v]of Object.entries(s.session))sessionStorage.setItem(k,v)})()';
  const script=await ctx.send('Page.addScriptToEvaluateOnNewDocument',{source});
  try {
    await ctx.send('Page.navigate',{url:snapshot.url});
    let ready=false;
    for(let n=0;n<50;n++){await new Promise(r=>setTimeout(r,200));try{ready=await ctx.ev('location.origin==='+JSON.stringify(snapshot.origin)+'&&document.readyState!=='+JSON.stringify('loading'));if(ready)break}catch{}}
    if(!ready)throw Error('snapshot-restore-timeout');
    if (gaia) {
      let identity, proof;
      try { identity = await authFingerprint(ctx, '掌阅'); proof = await retainedProof(ctx, { platform: '掌阅', expectedFingerprint: snapshot.gaiaAuth.identity }); }
      catch { throw Error('snapshot-gaia-auth-missing'); }
      if (identity !== snapshot.gaiaAuth.identity || proof !== snapshot.gaiaAuth.proof) throw Error('snapshot-gaia-identity-changed');
    }
  }
  finally{await ctx.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:script.identifier})}
}
export function writeBrowserSnapshot(root, key, snapshot) {
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('snapshot-key-invalid');
  const windows = process.platform === 'win32';
  const dir = path.join(root, 'runner', 'tmp', windows ? 'account-session-win-v1' : 'account-session-v1');
  const file = path.join(dir, key + '.json'), temp = file + '.write-' + randomUUID();
  if (windows) fs.mkdirSync(path.dirname(dir), { recursive: true });
  else {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
  }
  try {
    if (windows) windowsSnapshotPermissions({ operation: 'prepare', directory: dir, file, temp });
    fs.writeFileSync(temp, JSON.stringify(snapshot), { flag: windows ? 'r+' : 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
export function readBrowserSnapshot(root,key) {
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('snapshot-key-invalid');
  const legacy = path.join(root, 'runner', 'tmp', 'account-session-v1');
  let file = path.join(legacy, key + '.json');
  if (process.platform === 'win32') {
    const dir = path.join(root, 'runner', 'tmp', 'account-session-win-v1');
    const current = path.join(dir, key + '.json');
    if (windowsSnapshotPermissions({ operation: 'read', directory: dir, file: current })) file = current;
    else if (!windowsSnapshotPermissions({ operation: 'read', directory: legacy, file })) {
      throw Object.assign(Error('snapshot-file-missing'), { code: 'ENOENT' });
    }
  } else {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077)) throw Error('snapshot-file-unsafe');
  }
  const snapshot=JSON.parse(fs.readFileSync(file,'utf8'));if(snapshot?.key!==key)throw Error('snapshot-key-mismatch');return snapshot;
}
