// 点众绑定列表唯一只读解析器：HTTP200 HTML重定向不得冒充JSON/已登录。禁止回显响应体/凭据。
export async function readDzBindings(ev){
  const result=await ev(`(${browserBindings.toString()})()`);
  if(!result||result.ok!==true){const reason=['login-required','permission-denied','http-error','non-json','business-error','invalid-shape','network-error','wrong-origin'].includes(result?.reason)?result.reason:'invalid-shape';const e=new Error('点众绑定账号读取失败 ['+reason+']（HTTP '+(Number(result?.status)||0)+'）；未返回有效绑定列表，禁止继续');e.code=reason;e.status=Number(result?.status)||0;throw e;}
  return result.accounts;
}
export async function browserBindings(request = fetch, origin = location.origin){
  if(origin!=='https://admin.wqxsw.com')return{ok:false,reason:'wrong-origin',status:0};
  try{
    const r=await request('/admin/auth/authswitch/index?sort=id&order=desc&offset=0&limit=50&filter=%7B%7D&op=%7B%7D',{credentials:'include',headers:{'X-Requested-With':'XMLHttpRequest'},redirect:'follow'});
    const text=await r.text();let u;try{u=new URL(r.url||origin);}catch{}
    if(r.status===401||u&&/(?:login|signin)/i.test(u.pathname)||/(?:action=["']|location(?:\.href)?\s*[=:]\s*["']?)[^<>\s]*\/(?:admin\/index\/)?login/i.test(text)||/<input[^>]+type=["']password["']/i.test(text))return{ok:false,reason:'login-required',status:r.status};
    if(r.status===403)return{ok:false,reason:'permission-denied',status:r.status};
    if(!r.ok)return{ok:false,reason:'http-error',status:r.status};
    let j;try{j=JSON.parse(text);}catch{return{ok:false,reason:'non-json',status:r.status};}
    if(j&&typeof j==='object'&&('code'in j)&&!Array.isArray(j.rows))return{ok:false,reason:'business-error',status:r.status};
    if(!j||!Array.isArray(j.rows)||j.rows.some(x=>!x||typeof x.username!=='string'||!x.username.trim()||typeof x.nickname!=='string'))return{ok:false,reason:'invalid-shape',status:r.status};
    return{ok:true,status:r.status,accounts:j.rows.map(x=>({账号:x.username,昵称:x.nickname,小程序:(x.nickname.split('-')[0]||'').trim()}))};
  }catch(e){return{ok:false,reason:e?.message==='ticket-expired'?'login-required':'network-error',status:0};}
}
