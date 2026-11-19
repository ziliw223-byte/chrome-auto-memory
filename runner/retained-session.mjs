import {readDzBindings} from './dz-authswitch.mjs';
import { createHash } from 'node:crypto';
import { isNavigationTransient } from './login-wait.mjs';
// A hash of authenticated browser state binds a retained scratch session without exposing cookies.
// It is intentionally conservative: any changed token requires a new explicit login test.
export async function retainedProof(ctx, options = {}) {
  const page = await bounded(() => ctx.ev(`({origin:location.origin,path:location.pathname})`), 8000, '验证会话来源');
  const platform = options.platform || ({ 'https://gaia.zhangyue.com': '掌阅', 'https://www.changdupingtai.com': '番茄' })[page?.origin] || '';
  if (['掌阅','番茄'].includes(platform) && /login|signin/i.test(String(page?.path || ''))) throw new Error('retention-auth-proof-missing');
  // Gaia's authenticated Bearer token and native agent identity are sufficient without cookies.
  if (platform === '掌阅') {
    if (page?.origin !== 'https://gaia.zhangyue.com') throw new Error('retention-origin-mismatch');
    const readMaterial = () => bounded(() => ctx.ev(`({origin:location.origin,token:localStorage.getItem('token')||localStorage.getItem('zyToken')||''})`), 8000, '掌阅验证会话凭据');
    const material = await readMaterial();
    if (material?.origin !== 'https://gaia.zhangyue.com') throw new Error('retention-origin-mismatch');
    if (typeof material.token !== 'string' || !material.token) throw new Error('retention-auth-proof-missing');
    let identity;
    try { identity = await authFingerprint(ctx, '掌阅', options.expectedAccount || '', options.commandMs || 10000); }
    catch { throw new Error('retention-auth-proof-missing'); }
    if (options.expectedFingerprint !== undefined && identity !== options.expectedFingerprint) throw new Error('retention-identity-changed');
    const current = await readMaterial();
    if (current?.origin !== material.origin || current?.token !== material.token) throw new Error('retention-token-changed');
    return createHash('sha256').update(JSON.stringify(['gaia-native-bearer-v1', material.origin, material.token, identity])).digest('hex');
  }
  if (platform === '番茄') {
    const origin = 'https://www.changdupingtai.com';
    if (page?.origin !== origin) throw new Error('retention-origin-mismatch');
    const readMaterial = async () => {
      const response = await bounded(() => ctx.send('Network.getCookies', { urls: [origin + '/'] }), 8000, '番茄验证会话凭据');
      if (!Array.isArray(response?.cookies)) throw new Error('retention-auth-proof-missing');
      const allowed = new Set(['sessionid','sessionid_ss','uid_tt','uid_tt_ss']);
      const cookies = response.cookies.filter(c => allowed.has(c.name) && ['changdupingtai.com','.changdupingtai.com'].includes(c.domain) && typeof c.value === 'string' && c.value && typeof c.path === 'string' && c.path.startsWith('/')).map(({name,value,domain,path}) => ({ name,value,domain,path }));
      const names = new Map();
      for (const c of cookies) { const values = names.get(c.name) || new Set(); values.add(c.value); names.set(c.name, values); }
      if ([...names.values()].some(values => values.size !== 1)) throw new Error('retention-identity-changed');
      const value = name => [...(names.get(name) || [])][0] || '';
      if (!(value('sessionid') || value('sessionid_ss')) || !(value('uid_tt') || value('uid_tt_ss'))) throw new Error('retention-auth-proof-missing');
      if (value('uid_tt') && value('uid_tt_ss') && value('uid_tt') !== value('uid_tt_ss')) throw new Error('retention-identity-changed');
      return cookies.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    };
    const material = await readMaterial();
    let identity;
    try { identity = await authFingerprint(ctx, '番茄', options.expectedAccount || '', options.commandMs || 10000); }
    catch { throw new Error('retention-auth-proof-missing'); }
    if (options.expectedFingerprint !== undefined && identity !== options.expectedFingerprint) throw new Error('retention-identity-changed');
    const current = await readMaterial();
    const currentPage = await bounded(() => ctx.ev(`({origin:location.origin,path:location.pathname})`), 8000, '番茄验证会话来源');
    if (currentPage?.origin !== origin || /login|signin/i.test(String(currentPage?.path || ''))) throw new Error('retention-origin-mismatch');
    if (JSON.stringify(current) !== JSON.stringify(material)) throw new Error('retention-token-changed');
    return createHash('sha256').update(JSON.stringify(['fanqie-native-session-v1',origin,material,identity])).digest('hex');
  }
  const cookies = await bounded(() => ctx.send('Network.getAllCookies'), 8000, '验证会话cookie指纹');
  const storage = await bounded(() => ctx.ev(`({origin:location.origin,local:Object.fromEntries(Object.entries(localStorage)),session:Object.fromEntries(Object.entries(sessionStorage))})`), 8000, '验证会话存储指纹');
  if (!Array.isArray(cookies?.cookies) || !cookies.cookies.length || !storage?.origin || storage.origin === 'null') throw new Error('session-auth-proof-missing');
  const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
  const values = cookies.cookies.map(({ name, value, domain, path }) => ({ name, value, domain, path })).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return createHash('sha256').update(JSON.stringify(stable({ cookies: values, storage }))).digest('hex');
}
// Inspect an existing production context; only closed structural fields leave this helper.
export async function diagnoseRetainedProof(ctx) {
  let cookies, storage;
  try { cookies = await bounded(() => ctx.send('Network.getAllCookies'), 8000, '验证会话cookie诊断'); }
  catch { return { ok: false, error: 'retention-cookie-read-failed' }; }
  try { storage = await bounded(() => ctx.ev(`(() => {const summary=s=>{const keys=Object.keys(s);return {count:keys.length,token:!!s.getItem('token'),zyToken:!!s.getItem('zyToken'),authLikeCount:keys.filter(k=>/token|auth|session|login/i.test(k)).length,analyticsLikeCount:keys.filter(k=>/analytics|stats|track|sensor|tea|umeng/i.test(k)).length};};return {origin:location.origin,local:summary(localStorage),session:summary(sessionStorage)};})()`), 8000, '验证会话存储诊断'); }
  catch { return { ok: false, error: 'retention-storage-read-failed' }; }
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const summary = value => ({ count: count(value?.count), token: value?.token === true, zyToken: value?.zyToken === true, authLikeCount: count(value?.authLikeCount), analyticsLikeCount: count(value?.analyticsLikeCount) });
  const local = summary(storage?.local), session = summary(storage?.session);
  const originKnown = ['https://gaia.zhangyue.com','https://www.changdupingtai.com','https://ecom.zhihu.com','https://admin.wqxsw.com','https://nds.sweetystory.com'].includes(storage?.origin);
  const cookieArray = Array.isArray(cookies?.cookies);
  return { ok: cookieArray && !!storage && originKnown, error: !cookieArray || !storage || !originKnown ? 'retention-auth-proof-missing' : '', cookieCount: cookieArray ? cookies.cookies.length : 0, originKnown, local, session, legacyCookiePrerequisiteMet: cookieArray && cookies.cookies.length > 0 };
}
// 账户探针切无头：仅在原验证会话内保存/恢复会话，凭据不落盘、不回显。
const HOSTS = { 点众: 'admin.wqxsw.com', 掌阅: 'gaia.zhangyue.com', 知乎: 'ecom.zhihu.com', 番茄: 'www.changdupingtai.com', 边锋: 'nds.sweetystory.com' };
const PAGE_STATE = `({url:location.href,ready:document.readyState,loginForm:Array.from(document.querySelectorAll('input[type=password]')).some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'})})`;
export async function bounded(work, ms, label) {
  let timer;
  try { return await Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+'超时')),ms)})]); }
  finally { clearTimeout(timer); }
}
export function sessionUrl(platform, value) {
  let u;try{u=new URL(String(value));}catch{throw new Error(platform+'业务页无效');}
  if(u.protocol!=='https:'||u.hostname!==HOSTS[platform]||u.port||u.username||u.password||/(?:login|signin)/i.test(u.pathname))throw new Error(platform+'业务页不在已验证域或仍为登录页');
  return u;
}
async function pageReady(ctx, platform, url, {waitMs=60000,pollMs=400,commandMs=5000}={}) {
  const end=Date.now()+waitMs;
  let navigation;
  try { navigation=await bounded(()=>ctx.send('Page.navigate',{url}),commandMs,platform+'业务页导航'); } catch(error) { if(!isNavigationTransient(error))throw error; }
  if(navigation?.errorText)throw new Error(platform+'业务页导航失败');
  let last=null;
  while(Date.now()<end){
    let state;
    try { state=await bounded(()=>ctx.ev(PAGE_STATE),Math.min(commandMs,Math.max(1,end-Date.now())),platform+'页面检查'); }
    catch(error) { if(!isNavigationTransient(error))throw error;await new Promise(r=>setTimeout(r,Math.min(pollMs,Math.max(1,end-Date.now()))));continue; }
    last=state;
    if(state&&state.ready!=='loading'&&!state.loginForm){
      try { sessionUrl(platform,state.url); return state; }catch{}
    }
    await new Promise(r=>setTimeout(r,pollMs));
  }
  // 2026-11-17 RCA G1：失败分支可观测（只打形状，不打值）
  try { let p=''; try{p=new URL(String(last&&last.url||'')).pathname;}catch{p='unparsable';}
    console.error('[pageReady-fail]',JSON.stringify({platform,ready:last&&last.ready,loginForm:last&&last.loginForm,path:p})); } catch {}
  throw new Error(platform+'业务页未就绪或登录态失效');
}
// 与各平台现役只读探针使用相同接口；仅返回身份/应用集合指纹，不返回 token/cookie。
export async function authFingerprint(ctx, platform, expectedAccount='', commandMs=10000) {
  if(platform==='边锋'){
    if(!ctx.swAuthorization)throw new Error('边锋验证会话缺已核验请求头');
    const email=await bounded(()=>ctx.ev(`(async()=>{const r=await fetch('/api/distribution/v1/account/profile',{credentials:'include',headers:{Authorization:${JSON.stringify(ctx.swAuthorization)}}});if(!r.ok)return '';const j=await r.json();return String(j.email||'');})()`),commandMs,'边锋身份复核');
    if(!email||email!==expectedAccount)throw new Error('边锋验证会话身份不一致');
    return email;
  }
  if(platform==='点众'){
    const rows=await bounded(()=>readDzBindings(ctx.ev),commandMs,'点众登录态复核');
    const names=rows.map(x=>x.账号).sort();
    if(!names.includes(expectedAccount))throw new Error('点众所测账号不在当前已认证绑定列表');
    return JSON.stringify(names);
  }
  const expr=`(async(platform,expected)=>{
    const get=async(path,headers={})=>{const r=await fetch(path,{credentials:'include',headers});if(!r.ok)throw Error('auth-http');return r.json()};
    if(platform==='掌阅'){const token=localStorage.getItem('token')||localStorage.getItem('zyToken')||'';if(!token)return '';const j=await get('/gaia/v1/open_api/user',{'Content-Type':'application/json',Authorization:'Bearer '+token});return j?.body?.agent_id?String(j.body.agent_id):'';}
    if(platform==='知乎'){const j=await get('/api/km-agent/user_info');if(j.code===40100||j.error)return '';const d=j.data||{};return String(d.member_name||d.name||d.staff_name||d.member_id||'');}
    if(platform==='番茄'){const j=await get('/novelsale/distributor/get_available_packages/v2/');if(Number(j.code)===4001||/User not login/i.test(String(j.message||''))||!j.available_packages||typeof j.available_packages!=='object')return '';const ids=[];for(const a of Object.values(j.available_packages)){if(!Array.isArray(a))return '';for(const x of a)ids.push(String(x.app_id||x.app_name||''));}return JSON.stringify(ids.sort());}
    return '';
  })(${JSON.stringify(platform)},${JSON.stringify(expectedAccount)})`;
  const key=await bounded(()=>ctx.ev(expr),commandMs,platform+'登录态复核');
  if(typeof key!=='string'||!key)throw new Error(platform+'登录态或身份复核未通过');
  return key;
}
export async function captureRetainedSession(ctx,{platform,url,expectedAccount='',...timing}) {
  const target=sessionUrl(platform,url);
  await pageReady(ctx,platform,target.href,timing);
  const fingerprint=await authFingerprint(ctx,platform,expectedAccount,timing.commandMs);
  const cookies=await bounded(()=>ctx.send('Network.getCookies',{urls:[target.href]}),timing.commandMs||10000,platform+'会话保存');
  const storage=await bounded(()=>ctx.ev(`({local:Object.fromEntries(Object.entries(localStorage)),session:Object.fromEntries(Object.entries(sessionStorage))})`),timing.commandMs||10000,platform+'存储保存');
  if(!Array.isArray(cookies?.cookies)||!storage||typeof storage.local!=='object'||typeof storage.session!=='object')throw new Error(platform+'验证会话保存失败');
  return {platform,url:target.href,origin:target.origin,expectedAccount,fingerprint,cookies:cookies.cookies,storage,...(platform==='边锋'?{swAuthorization:ctx.swAuthorization}:{})};
}
export async function restoreRetainedSession(ctx,snapshot,timing={}) {
  const {platform,url,origin,expectedAccount,fingerprint,cookies,storage}=snapshot;
  if(platform==='边锋')ctx.swAuthorization=snapshot.swAuthorization;
  if(sessionUrl(platform,url).origin!==origin)throw new Error(platform+'会话作用域不匹配');
  const clean=cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path,secure:c.secure,httpOnly:c.httpOnly,...(c.sameSite?{sameSite:c.sameSite}:{}),...(c.expires>0?{expires:c.expires}:{})}));
  if(clean.length)await bounded(()=>ctx.send('Network.setCookies',{cookies:clean}),timing.commandMs||10000,platform+'会话恢复');
  const source=`(()=>{if(location.origin!==${JSON.stringify(origin)})return;const s=${JSON.stringify(storage)};for(const [k,v]of Object.entries(s.local))localStorage.setItem(k,v);for(const[k,v]of Object.entries(s.session))sessionStorage.setItem(k,v);})()`;
  const script=await bounded(()=>ctx.send('Page.addScriptToEvaluateOnNewDocument',{source}),timing.commandMs||10000,platform+'存储恢复');
  if(!script?.identifier)throw new Error(platform+'存储恢复未注册');
  try {
    await pageReady(ctx,platform,url,timing);
    if(await bounded(()=>ctx.ev('1'),timing.commandMs||10000,platform+'页面响应')!==1)throw new Error(platform+'页面响应异常');
    if(await authFingerprint(ctx,platform,expectedAccount,timing.commandMs)!==fingerprint)throw new Error(platform+'切无头后身份或应用作用域发生变化');
  }finally{await bounded(()=>ctx.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:script.identifier}),timing.commandMs||10000,platform+'清理会话恢复脚本');}
}
