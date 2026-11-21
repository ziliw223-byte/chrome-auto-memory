import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Category, Port, WorkflowNodeData } from './types';

export const NODE_WIDTH = 424;
export const PORT_HEIGHT = 30;
export const CHROME_HEIGHT = 112;
export const nodeHeight = (node: WorkflowNodeData) =>
  CHROME_HEIGHT + PORT_HEIGHT * Math.max(1, node.inputs.length, node.outputs.length);

export const categories: Record<Category, { label: string; icon: string }> = {
  trigger: { label: '入口', icon: '↳' },
  logic: { label: '处理', icon: '◆' },
  branch: { label: '判定', icon: '◇' },
  storage: { label: '存储', icon: '▤' },
  external: { label: '外部', icon: '↗' },
  error: { label: '异常', icon: '!' },
};

export type FlowNode = Node<WorkflowNodeData, 'workflow'>;

function Ports({ ports, output }: { ports: Port[]; output?: boolean }) {
  return <div className={output ? 'ports outputs' : 'ports inputs'}>
    {ports.map(port => <div className="port" key={port.id} title={port.name + ' · ' + port.type}>
      <Handle type={output ? 'source' : 'target'} position={output ? Position.Right : Position.Left}
        id={port.id} isConnectable={false} className={'socket ' + (port.type === 'string' ? 'string' : '')} />
      <span className="port-name">{port.name}</span><code>{port.type}</code>
    </div>)}
  </div>;
}

export function WorkflowNode({ data, selected }: NodeProps<FlowNode>) {
  const category = categories[data.category];
  return <article className={'workflow-node ' + data.category + (selected ? ' selected' : '')}
    style={{ width: NODE_WIDTH, height: nodeHeight(data) }}>
    <header><span aria-hidden="true">{category.icon}</span><strong>{data.title}</strong><small>{category.label}</small></header>
    <p>{data.description}</p>
    <div className="port-grid"><Ports ports={data.inputs} /><Ports ports={data.outputs} output /></div>
    <footer title={data.sourceFile}>{data.sourceFile}</footer>
  </article>;
}
