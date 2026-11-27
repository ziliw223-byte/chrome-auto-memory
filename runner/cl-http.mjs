import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readBrowserSnapshot } from './browser-session-state.mjs';

const host='cli1.mobgi.com';
export async function openClHttp(snapshot,login,request=fetch) {
  const user=JSON.parse(snapshot.local.login_user || '{}');
  if (snapshot.origin!=='https://cl.mobgi.com' || !login || !user.user_id ||
      user.email?.trim().toLowerCase()!==login.trim().toLowerCase()) throw Error('创量快照账户不符，请重新测试登录');
  async function rawPost(route,body,{envelopeFamily=false,ms=30000,method='POST'}={}) {
    const endpoint=new URL(route,'https://'+host);
    if (endpoint.origin!=='https://'+host) throw Error('创量接口域名不符');
    route=endpoint.pathname;
    const cookie=snapshot.cookies.filter(c=>{
      const domain=c.domain.replace(/^\./,'');
      return (host===domain || (c.domain.startsWith('.') && host.endsWith('.'+domain))) &&
        (route===c.path || route.startsWith(c.path.endsWith('/')?c.path:c.path+'/')) &&
        (!(c.expires>0) || c.expires>Date.now()/1000);
    }).sort((a,b)=>b.path.length-a.path.length).map(c=>c.name+'='+c.value).join('; ');
    const now=new Date();
    const timestamp=[now.getFullYear(),now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()].map(v=>String(v).padStart(2,'0')).join('');
    const headers={'Content-Type':'application/json','client-user':String(user.user_id),'main-user-id':String(user.main_user_id || ''),
      'ff-request-id':timestamp+randomUUID().replaceAll('-','')+'ff',Origin:snapshot.origin,Referer:snapshot.origin+'/',Cookie:cookie};
    if (snapshot.local.qf_token) headers['Qf-Access-Token']=snapshot.local.qf_token;
    if (envelopeFamily) headers['Content-Encoding']='gzip';
    const response=await request(endpoint.href,{method,headers,body,redirect:'error',signal:AbortSignal.timeout(ms)});
    if (!response.ok) throw Object.assign(Error('创量接口 HTTP '+response.status), {clHttpStatus:response.status});
    return response.text();
  }
  function unwrap(raw) {
    const result=JSON.parse(raw,(_key,value,context)=>
      Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value);
    if (!Number.isInteger(result?.code)) throw Error('创量接口缺业务回执');
    if (result.code!==0) throw Object.assign(Error(String(result.message || result.msg || '创量未受理')+'（'+result.code+'）'),{rejected:true,clBusinessCode:result.code});
    return result.data;
  }
  async function post(route,body) { return unwrap(await rawPost(route,JSON.stringify(body))); }
  async function get(route,params) {
    const query = new URLSearchParams();
    for (const [key,value] of Object.entries(params)) {
      if (Array.isArray(value)) for (const item of value) query.append(key+'[]',item);
      else query.set(key,value);
    }
    return unwrap(await rawPost(route+'?'+query,undefined,{method:'GET'}));
  }
  await post('/User/AdminUser/getMainUserInfo',{});
  return {post,get,rawPost};
}

// A runner process handles a single bound L4 task, including its submit and recovery calls.
let runnerHttp;
export function runnerClHttp() {
  const key=process.env.CL_HTTP_SESSION_KEY;
  if (!key) return null;
  if (!runnerHttp) {
    const root=fileURLToPath(new URL('../',import.meta.url));
    const snapshot=readBrowserSnapshot(root,key);
    if (snapshot.platform!=='创量' || snapshot.servedAccount!==process.env.ACCOUNT ||
        snapshot.sessionVersion!==process.env.CL_HTTP_SESSION_VERSION) throw Error('本档创量会话已变化');
    runnerHttp=openClHttp(snapshot,process.env.MOBGI_USER);
  }
  return runnerHttp;
}
