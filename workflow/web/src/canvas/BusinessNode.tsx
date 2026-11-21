import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { catalog, groups } from '../catalog';

import { useContext } from 'react';
import { QimaoRun } from '../QimaoRun';
import { PlatformLogin } from '../Accounts';
import { Live, label } from '../execution/live';
export type Business = Node<{ kind: string }, 'business'>;

export function BusinessNode({ id, data, selected }: NodeProps<Business>) {
  const live=useContext(Live)!;
  const status=live.snap?.nodes.find(n=>n.id===id);
  const wait=live.snap?.waiting.find(w=>w.nodeId===id);
  const loginTiers=new Set(status?.errors.filter(e=>/session|login|identity|ticket|会话|登录/.test(e.error)).map(e=>e.tier));
  if(wait)loginTiers.add(wait.unit.tier.id);
  const spec = catalog[data.kind];
  const group = groups.find(item => item.id === spec.group)!;
  return (
    <article data-state={status?.state} className={selected ? 'node selected' : 'node'} style={{ '--node-color': group.color } as React.CSSProperties}>
      <header><span>{group.icon}</span>{spec.title}<small className="capsule">{label(status)}</small></header>
      <div className="node-form nodrag nopan nowheel">
      {data.kind==='qm-direct' && <QimaoRun id={id} disabled={live.busy}/>}
      {data.kind==='tier' && <select aria-label="投放档位" multiple value={live.picked} disabled={live.busy} onChange={e=>live.select(Array.from(e.target.selectedOptions,o=>o.value))}>{live.tiers.map(t=><option key={t.id} value={t.id}>{t.name} · {t.id}</option>)}</select>}
      {data.kind.startsWith('login-') && <PlatformLogin platform={data.kind.slice(6)}/>}
      {group.id==='novels' && !live.busy && !live.picked.length && <button disabled>先选择投放档位，再登录</button>}
      {group.id==='novels' && !live.busy && live.picked.filter(t=>!loginTiers.has(t)).map(t=><button key={t} onClick={()=>live.login(data.kind,t)}>{data.kind==='jz'?'扫码登录':'登录'+spec.title.replace('出参','')} · {t}</button>)}
      {data.kind==='books' && <textarea aria-label="待推书单" placeholder="每行一本书" value={live.books} disabled={live.busy} onChange={e=>live.write(e.target.value)} />}
      {data.kind!=='qm-direct' && [...loginTiers].map(t=><button className="login" key={t} onClick={()=>live.login(data.kind,t)}>重新登录/扫码 · {t}</button>)}
      {(wait || (!live.busy && status?.failed && status.errors.some(e=>!e.uncertain))) ? <button onClick={()=>void live.retry(id)}>仅重跑此节点及下游</button>:null}
      </div>
      <div className="ports">
        <div>{spec.inputs.map(port => (
          <div className="port" key={port.id}>
            <Handle type="target" position={Position.Left} id={port.id} />
            {port.label}
          </div>
        ))}</div>
        <div>{spec.outputs.map(port => (
          <div className="port output" key={port.id}>
            {port.label}
            <Handle type="source" position={Position.Right} id={port.id} />
          </div>
        ))}</div>
      </div>
    </article>
  );
}
