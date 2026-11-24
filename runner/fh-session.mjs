// Phoenix account sessions: read native account/app permissions; never borrow another account's scope.
export const FH_SCOPE_KEYS = ['session_distributor_id', 'session_platform_id', 'session_package_value'];
export function fhScopeError(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return '凤凰网需先选择当前登录账号的小程序作用域';
  return FH_SCOPE_KEYS.every(k => typeof scope[k] === 'string' && scope[k].trim() && scope[k].length <= 128 && !/[\x00-\x1f\x7f]/.test(scope[k])) ? null : '凤凰网小程序作用域不完整，请刷新小程序后重新选择';
}
export function fhScopeKey(scope) { return JSON.stringify(FH_SCOPE_KEYS.map(k => String(scope?.[k] || ''))); }
export function fhPickApp(apps, name, scope = null) {
  if (scope && fhScopeError(scope)) throw new Error(fhScopeError(scope));
  const found = apps.filter(a => a.名 === name && (!scope || fhScopeKey(a.scope) === fhScopeKey(scope)));
  if (found.length !== 1) throw new Error('凤凰网所选小程序未在当前账号中唯一命中，请刷新并选择对应分销主体的小程序');
  return found[0];
}
// Native endpoints and fields were read from the authenticated main page's own setDis/setPlatformPackage functions.
export async function fhReadSession(ev, { idAnchor = '', scope = null, authOnly = false, appType = '' } = {}) {
  if (scope && fhScopeError(scope)) throw new Error(fhScopeError(scope));
  const result = await ev(`(${fhNativeSession.toString()})(${JSON.stringify({ idAnchor, scope, authOnly, appType })}, ${browserPage.toString()})`);
  if (!result || result.error) { const e = new Error(result?.detail || '凤凰网会话读取失败'); e.code = result?.error || 'session-read-failed'; throw e; }
  return result;
}
function browserPage(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const options = select => select?.options ? [...select.options].map(o => ({value:o.value, textContent:o.textContent})) : null;
  return { login:!!doc.querySelector('#loginForm'), distributors:options(doc.querySelector('#distributor_id') || doc.querySelector('#CPID')), platforms:options(doc.querySelector('#platform_id')) };
}
export async function fhNativeSession({ idAnchor, scope, authOnly, appType = '抖音' }, parsePage, runtime = globalThis) {
  const {location, document, fetch} = runtime;
  try {
    if (location.hostname !== 'cp.yc.ifeng.com') return {error:'wrong-origin',detail:'凤凰网登录页面域名不符'};
    const response = await fetch('/cp/main/index', {credentials:'include'});
    const html = await response.text();
    const page = parsePage(html);
    if (!response.ok || html.includes('login_login') || page.login) return {error:'login-required',detail:'凤凰网会话已失效，请测试登录并完成人工验证码'};
    // head.js POSTs this read-only endpoint. Its USERNAME equals the legacy cookie;
    // NAME is display text and USER_ID is a different key, so neither can replace the anchor.
    const native = await fetch('/cp/head/getUname.do?tm='+Date.now(),{method:'POST',credentials:'include',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:''});
    const nativeText = await native.text();
    const nativePage = parsePage(nativeText);
    if (!native.ok || nativeText.includes('login_login') || nativePage.login || new URL(native.url).pathname !== '/cp/head/getUname.do' || new URL(native.url).origin !== location.origin) return {error:'login-required',detail:'凤凰网原生身份接口未认证，请重新测试登录'};
    let data;try {data=JSON.parse(nativeText);} catch {return {error:'whoami-unavailable',detail:'凤凰网原生身份接口未返回有效身份结构'};}
    const valid = value => typeof value==='string' && !!value.trim() && value===value.trim() && value.length<=128 && !/[\x00-\x1f\x7f]/.test(value) && !['null','undefined'].includes(value);
    if (!/application\/json/i.test(native.headers.get('content-type')||'') || !data || typeof data!=='object' || Array.isArray(data) || !Array.isArray(data.list) || data.list.length!==1 || !data.list[0] || typeof data.list[0]!=='object' || Array.isArray(data.list[0]) || !valid(data.list[0].USERNAME)) return {error:'whoami-unavailable',detail:'凤凰网当前原生身份不可用，禁止使用显示名、用户ID或旧账号作用域代替'};
    const whoami = data.list[0].USERNAME;
    const identities = document.cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith('session_user_name=')).map(x=>{try{return decodeURIComponent(x.slice('session_user_name='.length));}catch{return '';}});
    if (identities.some(value=>!valid(value)||value!==whoami)) return {error:'identity-conflict',detail:'凤凰网当前原生身份与身份cookie冲突，请清理该测试会话后重新登录'};
    if (idAnchor && whoami !== idAnchor) return {error:'account-mismatch',detail:'凤凰网当前原生身份与测试登录或账户池记录不符，请重新测试登录'};
    if (authOnly) return {whoami,identitySource:'getUname.USERNAME',miniapp:[]};
    const selector = page.distributors;
    // Ordinary subaccounts have no distributor selector. Native ready(plat_type=1)
    // calls setPlatformPackage directly with the existing session scope cookie and DOM platform.
    // Never derive that scope from USERNAME/USER_ID or borrow a master account's options.
    let subaccountPlatforms = null;
    let distributors;
    if (!selector) {
      const cookies = name => document.cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'=')).map(x=>{try{return decodeURIComponent(x.slice(name.length+1));}catch{return '';}});
      const roles = cookies('plat_type'), nativeScopes = cookies('session_distributor_id');
      const platforms = page.platforms;
      if (!idAnchor) return {error:'account-anchor-required',detail:'凤凰网子账号需先核验测试登录身份，再刷新小程序'};
      if (!roles.length || roles.some(r=>r!=='1') || !nativeScopes.length || nativeScopes.some(value=>!valid(value)||value!==nativeScopes[0]) || !platforms) return {error:'scope-unavailable',detail:'凤凰网子账号未返回可核验的原生会话作用域'};
      subaccountPlatforms = platforms.filter(o=>valid(String(o.value))).map(o=>({id:String(o.value),cn_name:o.textContent.trim()}));
      if (!subaccountPlatforms.length) return {error:'scope-unavailable',detail:'凤凰网子账号未返回原生平台候选'};
      distributors = [{id:nativeScopes[0],name:'当前登录子账号'}];
    } else {
      distributors = selector.filter(o=>o.value).map(o=>({id:String(o.value),name:o.textContent.trim()}));
    }
    // Native setCPDis/setCPPlatformPackage use session_user_name for blank “全部”.
    // getUname.USERNAME was verified equal to that cookie; USER_ID must never be used here.
    if (selector && !distributors.length && selector.some(o=>!o.value)) distributors=[{id:whoami,name:whoami}];
    distributors = [...new Map(distributors.map(d=>[d.id,d])).values()];
    if (scope) {
      distributors=distributors.filter(d=>d.id===scope.session_distributor_id);
      if (!distributors.length) return {error:'scope-not-owned',detail:'所选分销主体不属于当前凤凰网账号'};
    }
    const read = async (url, params) => {
      const r = await fetch(url,{method:'POST',credentials:'include',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params).toString()});
      const text=await r.text();
      if (!r.ok || text.includes('login_login')) throw new Error('凤凰网只读候选接口返回未登录或异常');
      const data=JSON.parse(text);if(!Array.isArray(data))throw new Error('凤凰网只读候选接口未返回列表');return data;
    };
    const miniapp=[], platformGroups=new Set();let cursor=0;
    const worker=async()=>{
      while(cursor<distributors.length){
        const distributor=distributors[cursor++];
        const platforms=subaccountPlatforms || await read('/cp/beiwo/rechargeData/platformList.do',{distributor_id:distributor.id});
        for (const {cn_name} of platforms) if (cn_name) platformGroups.add(String(cn_name).trim());
        for(const platform of platforms.filter(p=>String(p.cn_name || '').includes(appType || '抖音'))){
          if (scope && String(platform.id)!==scope.session_platform_id) continue;
          const packages=await read('/cp/beiwo/rechargeData/packageList.do',{platformId:String(platform.id),distributor_id:distributor.id});
          for(const app of packages){
            if (!app.package_value || !app.package_name) continue;
            const nativeScope={session_distributor_id:distributor.id,session_platform_id:String(platform.id),session_package_value:String(app.package_value)};
            miniapp.push({名:String(app.package_name),id:JSON.stringify(Object.values(nativeScope)),scope:nativeScope,distributor:distributor.name});
          }
        }
      }
    };
    await Promise.all(Array.from({length:Math.min(4,distributors.length)},worker));
    miniapp.sort((a,b)=>a.名.localeCompare(b.名)||a.id.localeCompare(b.id));
    return {whoami,identitySource:'getUname.USERNAME',miniapp,platformGroups:[...platformGroups.values()]};
  } catch(e) {return {error:'session-read-failed',detail:String(e.message||e).slice(0,250)};}
}
