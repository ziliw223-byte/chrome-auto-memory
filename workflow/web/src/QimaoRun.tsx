import {useRef,useState} from 'react';
import {useReactFlow} from '@xyflow/react';
import {PlatformLogin,api} from './Accounts';

type Choice={id:string;名:string};
export function QimaoRun({id,disabled}:{id:string;disabled:boolean}){
  const {updateNodeData}=useReactFlow();
  const [session,setSession]=useState(''),[apps,setApps]=useState<Choice[]>([]);
  const [callbacks,setCallbacks]=useState<Choice[]>([]),[recharges,setRecharges]=useState<Choice[]>([]);
  const [app,setApp]=useState(''),[message,tell]=useState(''),[busy,lock]=useState(false);
  const config=useRef<Record<string,string>>({chain:'std'});
  const version=useRef(0);
  function patch(values:Record<string,string>){config.current={...config.current,...values};updateNodeData(id,{config:config.current})}
  function identity(ref:string){
    version.current++;setSession(ref);setApps([]);setApp('');setCallbacks([]);setRecharges([]);tell('');
    patch({session:ref,app:'',callback:'',recharge:''});
  }
  async function refresh(kind:string){
    const current=version.current;lock(true);tell('');
    try {
      const r=await api('qm-options',{session,kind,app});
      if(version.current!==current)return;
      if(kind==='miniapp'){setApps(r.miniapp);setApp('');setCallbacks([]);setRecharges([]);patch({app:'',callback:'',recharge:''})}
      else {setCallbacks(r.callback);setRecharges(r.recharge);patch({callback:'',recharge:''})}
    } catch(e){if(current===version.current)tell(String(e))}finally{lock(false)}
  }
  return <fieldset disabled={disabled||busy} className="qm-fields"><PlatformLogin platform="七猫" onSession={identity}/>
    {session&&<><button onClick={()=>void refresh('miniapp')}>刷新小程序</button>
    <select aria-label="小程序" value={app} onChange={e=>{setApp(e.target.value);patch({app:e.target.value,callback:'',recharge:''});setCallbacks([]);setRecharges([])}}><option value="">选择小程序</option>{apps.map(a=><option key={a.名}>{a.名}</option>)}</select>
    <button disabled={!app} onClick={()=>void refresh('tpl')}>刷新回传和充值</button>
    {([['callback','回传',callbacks],['recharge','充值',recharges]] as const).map(([key,title,choices])=><select key={key} aria-label={title} value={config.current[key]||''} onChange={e=>patch({[key]:e.target.value})}><option value="">选择{title}</option>{choices.map(c=><option key={c.id} value={c.id}>{c.名}</option>)}</select>)}
    <input aria-label="单章定价" placeholder="单章定价（可选）" type="number" min="0" onChange={e=>patch({price:e.target.value})}/>
    <select aria-label="推广类型" onChange={e=>patch({chain:e.target.value})}><option value="std">常规</option><option value="nb">NB</option></select>
    <input aria-label="面板" placeholder="面板（E 段）" onChange={e=>patch({edan:e.target.value})}/>
    <input aria-label="链名尾标" placeholder="链名尾标（可选）" onChange={e=>patch({suffix:e.target.value})}/></>}
    <output>{message}</output></fieldset>
}
