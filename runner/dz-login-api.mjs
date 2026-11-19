// Native form API in the isolated browser's cookie jar. Exactly one authentication POST.
export async function loginDzApi(ctx, credentials) {
  return ctx.ev(`(async()=>{
    if(location.origin!=='https://admin.wqxsw.com'||location.pathname!=='/admin/index/login')return {ok:false,error:'dz-login-origin'};
    const form=document.querySelector('#login-form'), token=form?.querySelector('input[name=__token__]');
    if(!form||String(form.method).toLowerCase()!=='post'||!token?.value)return {ok:false,error:'dz-login-form-invalid'};
    const action=new URL(form.getAttribute('action')||location.href,location.href);
    if(action.origin!==location.origin||action.pathname!=='/admin/index/login')return {ok:false,error:'dz-login-origin'};
    const body=new URLSearchParams(new FormData(form));
    body.set('username',${JSON.stringify(String(credentials.account||''))});
    body.set('password',${JSON.stringify(String(credentials.password||''))});
    let response;try{response=await fetch(action.href,{method:'POST',credentials:'same-origin',redirect:'error',headers:{'X-Requested-With':'XMLHttpRequest','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'},body:body.toString()});}catch{return {ok:false,error:'dz-login-request-failed'};}
    let result;try{result=await response.json();}catch{return {ok:false,error:'dz-login-response-invalid'};}
    const data=result?.data||{},message=String(result?.msg||result?.message||'');
    if(data.sms===1||data.change_password===1||/验证码|滑块|人机|短信|captcha/i.test(message))return {ok:false,error:'human-verification-required'};
    if(!response.ok||Number(result?.code)!==1)return {ok:false,error:/(?:账号|帐号|用户名|密码).{0,12}(?:错误|不正确|不存在|有误)/.test(message)?'credentials-rejected':'login-rejected'};
    let destination;try{destination=new URL(String(data.url||result.url||''),location.href);}catch{return {ok:false,error:'dz-login-response-invalid'};}
    if(destination.origin!==location.origin||/login|signin/i.test(destination.pathname))return {ok:false,error:'dz-login-response-invalid'};
    return {ok:true,url:destination.href};
  })()`);
}
