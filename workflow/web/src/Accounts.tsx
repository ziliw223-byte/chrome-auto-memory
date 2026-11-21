import { useEffect, useRef, useState } from 'react';

export const platforms = ['七猫','点众','九州','知乎','番茄','边锋','掌阅','宜阅','凤凰网','巨量','创量'];
type Account = {id:string; platform:string; label:string; hint:string};
async function api(path:string, body?:unknown) {
  const response = await fetch('/api/workflow/'+path, body === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || result.ok === false) throw Error(result.note || result.error || '操作失败');
  return result;
}
function useAccounts() {
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [notice,tell] = useState('');
  useEffect(()=>{
    let active=true;
    const refresh=()=>api('accounts').then(r=>{if(active)setAccounts(r.accounts)}).catch(e=>{if(active)tell(e.message)});
    void refresh();
    window.addEventListener('flow-accounts',refresh);
    return ()=>{active=false;window.removeEventListener('flow-accounts',refresh)};
  },[]);
  return {accounts,notice,tell};
}
export function AccountForm({platform,done}:{platform:string;done:(id:string)=>void}) {
  const [message,setMessage]=useState('');
  return <form onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    const fields=Object.fromEntries(new FormData(form));
    try {
      const result=await api('accounts',{...fields,platform});
      form.reset();window.dispatchEvent(new Event('flow-accounts'));done(result.account.id);
    } catch(err){setMessage(String(err))}
  }}>
    <input name="label" placeholder="备注名称" required/>
    <input name="username" placeholder="平台账号" required/>
    <input name="password" type="password" placeholder="密码" required/>
    <button>保存账号</button><output>{message}</output>
  </form>
}
export function AccountDrawer(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [adding,add]=useState(false),[platform,pick]=useState('七猫');
  const {accounts,notice}=useAccounts();
  return <><button onClick={()=>dialog.current?.showModal()}>平台账号</button>
    <dialog className="account-drawer" ref={dialog} onClose={()=>add(false)}>
      <header><strong>本机平台账号</strong> <button onClick={()=>dialog.current?.close()}>关闭</button></header>
      <ul>{accounts.map(a=><li key={a.id}>{a.platform} · {a.label} · {a.hint}</li>)}</ul><output>{notice}</output>
      {adding?<><select value={platform} onChange={e=>pick(e.target.value)}>{platforms.filter(p=>p!=='九州').map(p=><option key={p}>{p}</option>)}</select>
        <AccountForm platform={platform} done={()=>add(false)}/></>:<button onClick={()=>add(true)}>新增账号</button>}
    </dialog></>
}
export function PlatformLogin({platform}:{platform:string}) {
  const {accounts,notice,tell}=useAccounts();
  const [id,select]=useState(''),[slot,setSlot]=useState('A'),[save,setSave]=useState(false),[busy,lock]=useState(false);
  const owner=useRef(crypto.randomUUID());
  return <form onChange={()=>tell('')} onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget, fields=Object.fromEntries(new FormData(form));
    lock(true);tell(platform==='九州'?'等待扫码验证…':'正在验证…');
    try {
      let credentialId=id;
      if (!id && save && platform!=='九州') {
        const r=await api('accounts',{...fields,platform});credentialId=r.account.id;
        window.dispatchEvent(new Event('flow-accounts'));select(credentialId);
      }
      await api('login',{plat:platform,slot:platform==='点众'?slot:undefined,owner:owner.current,
        ...(credentialId?{credentialId}:{username:fields.username,password:fields.password})});
      tell('登录已验证');
      const pw=form.elements.namedItem('password') as HTMLInputElement|null;
      if(pw)pw.value='';
    } catch(err){tell(String(err))} finally{lock(false)}
  }}><fieldset disabled={busy}>
    {platform==='点众'&&<select value={slot} onChange={e=>setSlot(e.target.value)}><option value="A">中短</option><option value="B">超短</option></select>}
    {platform!=='九州'&&<><select aria-label={platform+'账号'} value={id} onChange={e=>select(e.target.value)}>
      <option value="">手动填写</option>{accounts.filter(a=>a.platform===platform).map(a=><option value={a.id} key={a.id}>{a.label} · {a.hint}</option>)}</select>
      {!id&&<><input name="username" required placeholder="账号"/><input name="password" required type="password" placeholder="密码"/>
        <label><input type="checkbox" checked={save} onChange={e=>setSave(e.target.checked)}/>保存供下次使用</label>
        {save&&<input name="label" required placeholder="备注名称"/>}</>}
    </>}
    <button>{platform==='九州'?'扫码并验证':'登录并验证'}</button></fieldset><output aria-live="polite">{notice}</output></form>
}
