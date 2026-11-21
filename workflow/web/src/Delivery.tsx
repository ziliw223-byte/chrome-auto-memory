import {useRef,useState} from 'react';
import {useReactFlow} from '@xyflow/react';
import {PlatformLogin} from './Accounts';
export type FollowScope={scope:string;book:string;platform:string};
export function Delivery({id,kind,disabled}:{id:string;kind:string;disabled:boolean}){
  const {updateNodeData}=useReactFlow();
  const current=useRef<Record<string,string>>({});
  function set(key:string,value:string){current.current={...current.current,[key]:value};updateNodeData(id,{config:current.current})}
  const ocean=kind==='ingest-flow';
  return <fieldset disabled={disabled}><PlatformLogin platform={ocean?'巨量':'创量'} onSession={r=>set('session',r)}/>
    <input aria-label="商品库 ID" placeholder={ocean?'商品库 ID':'商品库 ID（接入库时可沿用）'} onChange={e=>set('libId',e.target.value)}/>
    {!ocean&&<><input aria-label="创量策略模板" placeholder="创量策略模板全名" onChange={e=>set('template',e.target.value)}/>
      <textarea aria-label="广告账户池" placeholder="广告账户 ID，每行一个" onChange={e=>set('pool',e.target.value)}/></>}
  </fieldset>
}
export function FollowControls({scopes}:{scopes:FollowScope[]}){
  const [selected,pick]=useState(''),[interval,delay]=useState(60);
  const [plan,preview]=useState<{token:string;tasks:{book:string;targets:{names:string[]}[]}[]}|null>(null);
  const [notice,tell]=useState(''),[busy,lock]=useState(false);
  const scope=scopes.find(s=>s.scope===selected)?.scope||scopes[0]?.scope;
  const receipt=useRef('');
  async function act(action:string){
    if(action==='start' && !confirm('确认启动本轮真实广告跟投？'))return;
    lock(true);
    try{
      const response=await fetch('/api/l8/auto-follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,scope,tiers:[scope],intervalSeconds:interval,token:plan?.token,confirmReal:action==='start'})});
      const r=await response.json();if(!r.ok)throw Error(r.error||r.note);
      if(action==='preview'){preview(r.plan);receipt.current=scope||'';tell('预览完成')}
      else {preview(null);tell(r.state?.status||'操作已完成')}
    }catch(e){tell(String(e));preview(null)}finally{lock(false)}
  }
  return <fieldset disabled={busy}><select aria-label="跟投范围" value={scope||''} onChange={e=>{pick(e.target.value);preview(null)}}><option value="" disabled>请先执行上游策略</option>{scopes.map(v=><option key={v.scope} value={v.scope}>{v.platform} · {v.book}</option>)}</select>
    <input type="number" aria-label="派发间隔（秒）" min={1} max={86400} value={interval} onChange={e=>{delay(Number(e.target.value));preview(null)}}/>
    <button disabled={!scope} onClick={()=>void act('preview')}>预览跟投</button>
    {plan&&<small>{plan.tasks.length} 项 · {plan.tasks.reduce((n,t)=>n+t.targets.reduce((m,v)=>m+v.names.length,0),0)} 个素材</small>}
    <button disabled={!plan?.tasks.length||receipt.current!==scope} onClick={()=>void act('start')}>确认启动跟投</button>
    {([['pause','暂停'],['continue','继续'],['stop','停止']] as const).map(([a,n])=><button key={a} disabled={!scope} onClick={()=>void act(a)}>{n}本机跟投</button>)}<output>{notice}</output></fieldset>
}
