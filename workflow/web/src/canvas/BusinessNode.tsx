import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { catalog, groups } from '../catalog';

export type Business = Node<{ kind: string }, 'business'>;

export function BusinessNode({ data, selected }: NodeProps<Business>) {
  const spec = catalog[data.kind];
  const group = groups.find(item => item.id === spec.group)!;
  return (
    <article className={selected ? 'node selected' : 'node'} style={{ '--node-color': group.color } as React.CSSProperties}>
      <header><span>{group.icon}</span>{spec.title}</header>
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
