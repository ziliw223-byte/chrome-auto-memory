import { useEffect, useRef, useState } from 'react';

export const platforms = ['七猫','点众','九州','知乎','番茄','边锋','掌阅','宜阅','凤凰网','巨量','创量'];
type Account = {id:string; platform:string; label:string; hint:string; revision:number};
export async function api(path:string, body?:unknown) {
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
    let active=true,sequence=0;
    const refresh=()=>{const requestId=++sequence;return api('accounts').then(r=>{if(active && requestId===sequence)setAccounts(r.accounts)}).catch(e=>{if(active && requestId===sequence)tell(e.message)})};
    void refresh();
    window.addEventListener('flow-accounts',refresh);
    return ()=>{active=false;window.removeEventListener('flow-accounts',refresh)};
  },[]);
  return {accounts,notice,tell};
}
type EditFields = {platform:string;label:string;username:string;password:string;id?:string;revision?:number};
type AccountChange = {id:string;kind:'created'|'renamed'|'credentials'|'deleted'};
function announce(change:AccountChange) {
  window.dispatchEvent(new CustomEvent('flow-accounts',{detail:change}));
}
const passwordPlatforms = platforms.filter(p=>p!=='九州');
export function AccountDrawer(){
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const {accounts,notice}=useAccounts();
  const [filter,setFilter]=useState('');
  const [edit,setEdit]=useState<EditFields|null>(null);
  const original=useRef<EditFields|null>(null);
  const [pending,setPending]=useState('');
  const [highlight,mark]=useState('');
  const [message,tell]=useState('');
  const [busy,lock]=useState(false);
  function begin(fields:EditFields) {
    original.current=fields;setEdit(fields);setPending('');tell('');
  }
  function mayLeave() {
    return !busy && (!edit || JSON.stringify(edit)===JSON.stringify(original.current) || window.confirm('放弃尚未保存的修改？'));
  }
  function close() {if(mayLeave())dialog.current?.close()}
  async function perform(action:()=>Promise<void>) {
    lock(true);tell('');
    try {await action()} catch(error){tell(error instanceof Error?error.message:'操作失败')} finally {lock(false)}
  }
  function field(name:keyof EditFields,value:string) {
    setEdit(current=>current&&({...current,[name]:value}));
  }
  const visible=accounts.filter(a=>!filter||a.platform===filter);
  return <><button className="back" ref={trigger} onClick={()=>dialog.current?.showModal()}>平台账号</button>
    <dialog aria-labelledby="accounts-title" className="account-drawer" ref={dialog}
      onCancel={e=>{e.preventDefault();close()}} onClose={()=>{setEdit(null);setPending('');tell('');trigger.current?.focus()}}
      onClick={e=>{
        if(e.target!==dialog.current)return;
        const r=e.currentTarget.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
      }}>
      <header><h2 id="accounts-title">平台账号 <small>{accounts.length}</small></h2><button aria-label="关闭" onClick={close}>×</button></header>
      {edit?<form onSubmit={e=>{
        e.preventDefault();
        void perform(async()=>{
          const result=await api('accounts',{...edit,op:edit.id?'update':undefined});
          announce({id:result.account.id,kind:!edit.id?'created':result.credentialsChanged?'credentials':'renamed'});
          setFilter(edit.platform);mark(result.account.id);setEdit(null);tell('账号已保存');
        });
      }}><h3>{edit.id?'编辑账号':'新增账号'}</h3><fieldset disabled={busy}>
        <label>平台<select value={edit.platform} disabled={!!edit.id} onChange={e=>field('platform',e.target.value)}>{passwordPlatforms.map(p=><option key={p}>{p}</option>)}</select></label>
        <label>备注名称<input autoFocus required maxLength={1024} value={edit.label} onChange={e=>field('label',e.target.value)}/></label>
        <label>登录账号<input required maxLength={1024} value={edit.username} onChange={e=>field('username',e.target.value)}/></label>
        <label>密码<input type="password" autoComplete="new-password" required={!edit.id} maxLength={1024} placeholder={edit.id?'留空保留原密码':''} value={edit.password} onChange={e=>field('password',e.target.value)}/></label>
        <div className="account-actions"><button type="button" onClick={()=>{if(mayLeave()){setEdit(null);tell('')}}}>取消</button><button className="primary">{busy?'正在保存…':'保存账号'}</button></div>
      </fieldset></form>:<>
        <div className="account-tools"><select aria-label="筛选平台" value={filter} disabled={busy} onChange={e=>{setFilter(e.target.value);setPending('')}}><option value="">全部平台</option>{passwordPlatforms.map(p=><option key={p}>{p}</option>)}</select>
          <button className="primary" disabled={busy} onClick={()=>begin({platform:filter||'七猫',label:'',username:'',password:''})}>＋ 新增账号</button></div>
        <ul>{visible.map(a=><li key={a.id} className={highlight===a.id?'just-saved':''}>
          <div className="account-row"><span className="platform-tag">{a.platform}</span><div><strong>{a.label}</strong><small>{a.hint}</small></div>
          <div className="account-actions"><button disabled={busy} onClick={()=>void perform(async()=>{
            const {account}=await api('accounts',{op:'details',id:a.id});
            begin({id:a.id,revision:account.revision,platform:a.platform,label:account.label,username:account.username,password:''});
          })}>编辑</button>
          <button className="remove" disabled={busy} onClick={()=>{setPending(a.id);tell('')}}>删除</button></div></div>
          {pending===a.id&&<div className="remove-confirm">删除{a.platform}账号「{a.label}」？之后将无法从登录节点选择它。
          <div className="account-actions"><button disabled={busy} onClick={()=>setPending('')}>取消</button>
          <button className="danger" disabled={busy} onClick={()=>void perform(async()=>{
            await api('accounts',{op:'delete',id:a.id,revision:a.revision});
            announce({kind:'deleted',id:a.id});setPending('');tell('账号已删除');
          })}>确认删除</button></div></div>}</li>)}</ul>
        {!visible.length&&<p>暂无{filter}账号</p>}
      </>}
      <output aria-live="polite">{message||notice}</output>
    </dialog></>
}
export function PlatformLogin({platform,onSession,fixedSlot}:{platform:string;fixedSlot?:'A'|'B';onSession?:(ref:string)=>void}) {
  const {accounts,notice,tell}=useAccounts();
  const [id,select]=useState(''),[slot,setSlot]=useState('A'),[save,setSave]=useState(false),[busy,lock]=useState(false);
  const owner=useRef(crypto.randomUUID());
  const notify=useRef(onSession);notify.current=onSession;
  const selected=useRef(''), generation=useRef(0);
  function choose(value:string) { selected.current=value;select(value) }
  useEffect(()=>{
    const changed=(event:Event)=>{
      const change=(event as CustomEvent<AccountChange>).detail;
      if(!change || change.id!==selected.current)return;
      if(change.kind==='deleted' || change.kind==='credentials'){
        generation.current++; notify.current?.('');
        if(change.kind==='deleted')choose('');
        tell(change.kind==='deleted'?'所选账号已删除，请重新选择':'凭据已更新，请重新验证');
      }
    };
    window.addEventListener('flow-accounts',changed);
    return ()=>window.removeEventListener('flow-accounts',changed);
  },[tell]);
  return <form onChange={()=>{tell('');notify.current?.('')}} onSubmit={async e=>{
    e.preventDefault();
    const form=e.currentTarget, fields=Object.fromEntries(new FormData(form));
    const attempt=++generation.current;
    lock(true);tell(platform==='九州'?'等待扫码验证…':'正在验证…');
    try {
      let credentialId=id;
      if (!id && save && platform!=='九州') {
        const r=await api('accounts',{...fields,platform});credentialId=r.account.id;
        announce({kind:'created',id:credentialId});choose(credentialId);
      }
      const result=await api('login',{plat:platform,slot:platform==='点众'?(fixedSlot||slot):undefined,owner:owner.current,
        ...(credentialId?{credentialId}:{username:fields.username,password:fields.password})});
      if(attempt!==generation.current)return;
      notify.current?.(result.flowSession||'');tell('登录已验证');
      const pw=form.elements.namedItem('password') as HTMLInputElement|null;
      if(pw)pw.value='';
    } catch(err){if(attempt===generation.current)tell(String(err))} finally{lock(false)}
  }}><fieldset disabled={busy}>
    {fixedSlot&&<strong>{fixedSlot==='A'?'中短账号':'超短账号'}</strong>}{platform==='点众'&&!fixedSlot&&<select value={slot} onChange={e=>setSlot(e.target.value)}><option value="A">中短</option><option value="B">超短</option></select>}
    {platform!=='九州'&&<><select aria-label={platform+'账号'} value={id} onChange={e=>choose(e.target.value)}>
      <option value="">手动填写</option>{accounts.filter(a=>a.platform===platform).map(a=><option value={a.id} key={a.id}>{a.label} · {a.hint}</option>)}</select>
      {!id&&<><input name="username" required placeholder="账号"/><input name="password" required type="password" placeholder="密码"/>
        <label><input type="checkbox" checked={save} onChange={e=>setSave(e.target.checked)}/>保存供下次使用</label>
        {save&&<input name="label" required placeholder="备注名称"/>}</>}
    </>}
    <button>{platform==='九州'?'扫码并验证':'登录并验证'}</button></fieldset><output aria-live="polite">{notice}</output></form>
}
