import {useRef,useState} from 'react';
import {useReactFlow} from '@xyflow/react';
import {PlatformLogin,api} from './Accounts';

type Choice={id:string;名:string;distributor?:string;app_type_name?:string};
type Options={callback:Choice[];recharge:Choice[]};
const fees:Record<string,[string,string][]>={
  七猫:[['price','单章定价']],掌阅:[['price','单章定价']],点众:[['kandian','看点']],
  九州:[['payEpisode','起始收费章节'],['payAmount','收费金额']],宜阅:[['amount','单章定价']],
  番茄:[['totalPrice','整本价格'],['kwPrice','千字价格'],['startChapter','起始收费章']]
};
export function PlatformRun({id,platform,disabled}:{id:string;platform:string;disabled:boolean}){
  const {updateNodeData}=useReactFlow();
  const current=useRef<Record<string,string>>({});
  const [config,setConfig]=useState(current.current);
  const [apps,setApps]=useState<Choice[]>([]),[choices,setChoices]=useState<Record<string,Options>>({});
  const [message,tell]=useState(''),[busy,lock]=useState(false);
  const generation=useRef(0),dual=platform==='点众';
  function patch(change:Record<string,string>){
    current.current={...current.current,...change};setConfig(current.current);updateNodeData(id,{config:current.current});
  }
  function clearSelections(){return {callback:'',recharge:'',callbackA:'',callbackB:'',rechargeA:'',rechargeB:''}}
  function identity(key:string,ref:string){
    generation.current++;setApps([]);setChoices({});tell('');
    patch({[key]:ref,asset:'',app:'',...clearSelections()});
  }
  async function refresh(){
    const epoch=generation.current;
    lock(true);tell('');
    try{
      const options=(kind:string,extra={})=>api('platform-options',{session:config.session,partner:config.partner,kind,...extra});
      if(dual){
        const first=await options('acct');
        await options('acct',{session:config.partner,partner:config.session});
        const r=await options('tpl');
        if(epoch!==generation.current)return;
        setChoices(r.slots);patch({app:first.miniapp[0].名,...clearSelections()});
      }else if(config.asset===undefined||config.asset===''){
        const r=await options('miniapp');
        if(epoch!==generation.current)return;
        setApps(r.miniapp||[]);if(!r.miniapp?.length)tell('本账号没有可选小程序');
      }else{
        const r=await options('tpl',{asset:config.asset,app:config.app});
        if(epoch!==generation.current)return;
        setChoices({'':r});patch(clearSelections());
      }
    }catch(e){if(epoch===generation.current)tell(String(e))}finally{lock(false)}
  }
  return <fieldset className="qm-fields" disabled={disabled||busy}>
    <PlatformLogin platform={platform} fixedSlot={dual?'A':undefined} onSession={r=>identity('session',r)}/>
    {dual&&<PlatformLogin platform={platform} fixedSlot="B" onSession={r=>identity('partner',r)}/>}
    {config.session&&(!dual||config.partner)&&<>
      {!!apps.length&&<select aria-label="小程序" value={config.asset??''} onChange={e=>{
        const asset=e.target.value;patch({asset,app:apps[Number(asset)]?.名||'',...clearSelections()});setChoices({});
      }}><option value="">选择小程序</option>{apps.map((v,i)=><option key={i} value={i}>{v.名}{(v.distributor||v.app_type_name)&&' · '+(v.distributor||v.app_type_name)}</option>)}</select>}
      <button onClick={()=>void refresh()}>{dual?'读取双槽小程序和候选':config.app?'刷新回传和充值':'读取小程序'}</button>
      {Object.entries(choices).map(([slot,row])=><div key={slot}>{slot&&<strong>{slot==='A'?'中短':'超短'}</strong>}
        {(['callback','recharge'] as const).filter(k=>!(platform==='宜阅'&&k==='callback')&&!(platform==='九州'&&k==='recharge')).map(k=><select key={k} aria-label={k==='callback'?'回传':'充值'} value={config[k+slot]||''} onChange={e=>patch({[k+slot]:e.target.value})}>
          <option value="">选择{k==='callback'?(platform==='九州'?'回传充值模板':'回传'):'充值'}</option>{(row[k]||[]).map(c=><option key={c.id} value={c.id}>{c.名}</option>)}</select>)}</div>)}
      {platform==='宜阅'&&<>
        <select aria-label="回传规则类型" onChange={e=>patch({ruleType:e.target.value})}><option value="">选择回传规则</option>{['注册后所有充值','注册后首次充值','注册当天所有充值','注册当天首次充值'].map((v,i)=><option key={v} value={i+1}>{v}</option>)}</select>
        {Object.entries({hour:'回传小时数',cap:'金额上限',ratio:'回传比例'}).map(([k,v])=><input key={k} aria-label={v} placeholder={v} onChange={e=>patch({[k]:e.target.value})}/>)}</>}
      {(fees[platform]||[]).map(([k,v])=><input key={k} type="number" min="0" aria-label={v} placeholder={v+'（可选）'} onChange={e=>patch({[k]:e.target.value})}/>)}
    </>}<output>{message}</output></fieldset>
}
export function PromotionSettings({id}:{id:string}){
  const {updateNodeData}=useReactFlow();const config=useRef({chain:'std',edan:'',suffix:''});
  function set(k:keyof typeof config.current,v:string){config.current={...config.current,[k]:v};updateNodeData(id,{config:config.current})}
  return <><select aria-label="推广类型" onChange={e=>set('chain',e.target.value)}><option value="std">常规</option><option value="nb">NB</option></select>
    <input placeholder="面板（E 段）" onChange={e=>set('edan',e.target.value)}/><input placeholder="链名尾标（可选）" onChange={e=>set('suffix',e.target.value)}/></>
}
