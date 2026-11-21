import { createContext, useEffect, useRef, useState } from 'react';
type Tier = { id:string; acc:string; chain:string; name:string };
type Status = { id:string; kind:string; state:string; succeeded:number; failed:number; skipped:number; total:number; errors:{tier:string;error:string;uncertain?:boolean}[] };
type Snapshot = { id:string; state:string; nodes:Status[]; waiting:{nodeId:string;token:string;unit:{tier:Tier}}[] };
type Artifact = {nodeId:string;tier:Tier;outputs:{links?:{platform:string;book:string;contracts:Record<string,unknown>[]}}};
async function request(path:string, body?:unknown) {
  const response = await fetch(path, body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok || data.ok === false) throw Error(data.note || data.error || response.statusText);
  return data;
}
export function label(s?:Status) {
  if (!s) return '等待';
  if (s.state === 'running') return '运行中 (' + s.succeeded + '/' + s.total + ')';
  return ({queued:'等待',succeeded:'完成',partial:'异常',failed:'异常','waiting-human':'等待扫码'} as Record<string,string>)[s.state] || s.state;
}
export function useLive() {
  const [tiers,setTiers]=useState<Tier[]>([]), [picked,select]=useState<string[]>([]), [books,write]=useState('');
  const [snap,update]=useState<Snapshot>(), [rows,archive]=useState<Artifact[]>([]), [message,msg]=useState(''), [busy,lock]=useState(false);
  const stream=useRef<EventSource|null>(null), version=useRef(0);
  useEffect(()=>{
    const refresh = () => request('/api/accsets').then(data=>setTiers([...data.sets,...data.nbSets].map(t=>({id:t.id,acc:data.acc,chain:t.chain,name:t.name||t.id})))).catch(e=>msg(e.message));
    void refresh();
    window.addEventListener('focus', refresh);
    return ()=>{window.removeEventListener('focus', refresh);stream.current?.close()};
  },[]);
  function watch(initial:Snapshot) {
    stream.current?.close();
    const base='/api/workflow/runs/'+initial.id;
    update(initial);
    const source=new EventSource(base+'/events'); stream.current=source;
    let successCount=-1;
    source.addEventListener('workflow',event=>{
      const state:Snapshot=JSON.parse(event.data);
      update(state);
      const count=state.nodes.reduce((n,s)=>n+s.succeeded,0);
      if(count!==successCount){
        successCount=count;
        const seq=++version.current;
        request(base+'/results').then(data=>{if(seq===version.current)archive(data.results)}).catch(e=>msg(e.message));
      }
      if(['failed','succeeded'].includes(state.state)){source.close();lock(false)}
    });
    source.onerror=()=>msg('连接中断，正在重新连接任务状态');
    source.onopen=()=>msg('');
  }
  async function start(nodes:{data:{kind:string;config?:Record<string,string>}}[],edges:unknown[],concurrency:number) {
    const list=books.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const direct=nodes.filter(n=>n.data.kind==='qm-direct');
    if(direct.some(n=>['session','app','callback','recharge','edan'].some(k=>!n.data.config?.[k]?.trim()))){msg('请先登录七猫并选择平台参数、填写面板');return}
    if(!list.length){msg('请在书单节点填写书名');return}
    if(!direct.length && !picked.length){msg('请在输入节点选择档位并填写书单');return}
    if(!confirm('执行当前工作流？将按连线调用平台并写入真实业务数据。'))return;
    lock(true);
    try {const state=await request('/api/workflow/runs',{nodes,edges,concurrency,books:list,tiers:tiers.filter(t=>picked.includes(t.id)),confirmReal:true});archive([]);watch(state)}
    catch(e){msg(String(e));lock(false)}
  }
  async function retry(id:string){
    if(!snap)return;
    const wait=snap.waiting.find(w=>w.nodeId===id);
    try{
      lock(true);
      const state=await request('/api/workflow/runs/'+snap.id+(wait?'/continue':'/retry'),{confirmReal:true,nodeId:id,token:wait?.token});
      watch(state);
    }catch(e){msg(String(e));lock(snap.state==='waiting-human'||snap.state==='running')}
  }
  function login(platform:string,tierId:string){
    const tier=tiers.find(t=>t.id===tierId);
    if(!tier||!platform)return;
    const key=crypto.randomUUID();
    localStorage.setItem('flow-login-'+key,JSON.stringify({platform,tier,at:Date.now()}));
    window.open('/jz1.html#flow-login='+key,'_blank','noopener');
  }
  function reset(){version.current++;stream.current?.close();update(undefined);archive([]);msg('')}
  return {tiers,picked,select,books,write,snap,rows,message,msg,busy,start,retry,login,reset};
}
export const Live=createContext<ReturnType<typeof useLive>|null>(null);
export function Archive({items}:{items:Artifact[]}) {
  const headers=['档位','平台','书名','推广链接','启动页面','启动参数','命名码'];
  const rows=items.flatMap(item=>item.outputs.links?.contracts.map(c=>[item.tier?.id||'画布输入',item.outputs.links!.platform,item.outputs.links!.book,...headers.slice(3).map(k=>String(c[k]??''))])??[]);
  const [notice,setNotice]=useState('');
  function download(){
    const csv=[headers,...rows].map(row=>row.map(v=>'"'+(/^[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"').join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='工作流归档.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details className="archive"><summary>归档产出表格 · {rows.length} 条</summary><button disabled={!rows.length} onClick={download}>导出 CSV</button> {notice}<table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}><button title={'点击复制 '+v} onClick={()=>navigator.clipboard.writeText(v).then(()=>setNotice('已复制')).catch(()=>setNotice('复制失败'))}>{v||'—'}</button></td>)}</tr>)}</tbody></table></details>
}
