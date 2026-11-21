import { Handle, Position, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { catalog, groups } from '../catalog';

import { useContext } from 'react';
import { PlatformRun,PromotionSettings } from '../PlatformRun';
import { novels } from '../catalog';
import {Delivery,FollowControls} from '../Delivery';
import { Live, label } from '../execution/live';
export type Business = Node<{ kind: string }, 'business'>;

export function BusinessNode({ id, data, selected }: NodeProps<Business>) {
  const live=useContext(Live)!;
  const {deleteElements}=useReactFlow();
  const status=live.snap?.nodes.find(n=>n.id===id);
  const wait=live.snap?.waiting.find(w=>w.nodeId===id);
  const spec = catalog[data.kind];
  const group = groups.find(item => item.id === spec.group)!;
  return (
    <article data-state={status?.state} className={selected ? 'node selected' : 'node'} style={{ '--node-color': group.color } as React.CSSProperties}>
      <header><span>{group.icon}</span>{spec.title}<small className="capsule">{label(status)}</small><button type="button" className="nodrag nopan" aria-label={'删除'+spec.title} title="删除节点及相连的线" disabled={live.busy} onClick={()=>void deleteElements({nodes:[{id}]})}>×</button></header>
      <div className="node-form nodrag nopan nowheel">
      {data.kind.endsWith('-direct') && <PlatformRun id={id} disabled={live.busy} platform={novels[data.kind.split('-')[0]]}/>}
      {['ingest-flow','strategy-flow'].includes(data.kind)&&<Delivery id={id} kind={data.kind} disabled={live.busy}/>}
      {data.kind==='follow-flow'&&<FollowControls scopes={live.rows.filter(r=>r.nodeId===id&&r.outputs.follow).map(r=>r.outputs.follow!)}/>}
      {data.kind==='settings' && <PromotionSettings id={id}/>}
      {data.kind==='books' && <textarea aria-label="待推书单" placeholder="每行一本书" value={live.books} disabled={live.busy} onChange={e=>live.write(e.target.value)} />}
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
