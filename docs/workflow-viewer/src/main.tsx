import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { categories, WorkflowNode, type FlowNode } from './WorkflowNode';
import { layout, trace, type Selection } from './graph';
import data from './workflow-data.json';
import type { WorkflowNodeData, WorkflowView } from './types';
import './style.css';

const views = data.views as WorkflowView[];
const nodeTypes = { workflow: WorkflowNode };

function Drawer({ node, close }: { node: WorkflowNodeData; close: () => void }) {
  return <aside className="drawer" aria-label="节点详情">
    <div className="drawer-head"><div><span>{categories[node.category].label}</span><h2>{node.title}</h2></div>
      <button type="button" aria-label="关闭节点详情" onClick={close}>×</button>
    </div>
    <code className="source">{node.sourceFile}</code>
    <p>{node.detail}</p>
    {node.rules.length > 0 && <section><h3>判定规则</h3><ul>{node.rules.map(rule => <li key={rule}>{rule}</li>)}</ul></section>}
    <section><h3>端口契约</h3>
      {(['inputs', 'outputs'] as const).map(direction => <div key={direction} className="contract">
        <h4>{direction === 'inputs' ? '输入' : '输出'}</h4>
        {node[direction].length === 0 ? <span>无已标注端口</span> : node[direction].map(port =>
          <div key={port.id}><strong>{port.name}</strong><span>{port.example}</span></div>)}
      </div>)}
    </section>
    <section><h3>源码依据</h3><pre><code>{node.snippet}</code></pre></section>
  </aside>;
}

function Canvas({ view }: { view: WorkflowView }) {
  const graph = useMemo(() => layout(view), [view]);
  const [selection, select] = useState<Selection | null>(null);
  const traced = useMemo(() => trace(graph.edges, selection), [graph.edges, selection]);
  const nodes: FlowNode[] = graph.nodes.map(node => ({
    ...node,
    selected: !!selection && 'node' in selection && selection.node === node.id,
    className: traced && !traced.nodes.has(node.id) ? 'muted-node' : '',
  }));
  const edges: Edge[] = graph.edges.map(edge => {
    const active = traced?.links.has(edge.id);
    return {
      ...edge,
      animated: active,
      interactionWidth: 22,
      zIndex: active ? 2 : 0,
      labelStyle: { fill: active ? '#e5f9ff' : '#bac4d8' },
      labelBgStyle: { fill: '#151722', fillOpacity: .95 },
      style: { stroke: active ? '#64d6ff' : '#666d90', strokeWidth: active ? 2.8 : 1.5, opacity: traced && !active ? .14 : .88 },
    };
  });
  const node = selection && 'node' in selection ? view.nodes.find(item => item.id === selection.node) : undefined;
  const edge = selection && 'edge' in selection ? graph.edges.find(item => item.id === selection.edge) : undefined;
  const source = edge && view.nodes.find(item => item.id === edge.source);
  const target = edge && view.nodes.find(item => item.id === edge.target);
  const output = source?.outputs.find(port => port.id === edge?.sourceHandle);
  const input = target?.inputs.find(port => port.id === edge?.targetHandle);
  return <main className="workspace" onKeyDown={event => { if (event.key === 'Escape') select(null); }}>
    <div className="canvas">
      <div className="view-caption">{view.subtitle}</div>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: .2, maxZoom: .86 }}
        nodesDraggable={false} nodesConnectable={false} minZoom={.07} maxZoom={2}
        colorMode="dark" onPaneClick={() => select(null)}
        onNodeClick={(_, item) => select({ node: item.id })}
        onEdgeClick={(_, item) => select({ edge: item.id })}
        onSelectionChange={({ nodes: highlighted }) => {
          if (highlighted.length === 1 && !selection) select({ node: highlighted[0].id });
        }}>
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.35} color="#262936" />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable maskColor="rgba(8,9,14,.67)" nodeStrokeWidth={2}
          nodeColor={item => traced && !traced.nodes.has(item.id) ? '#323647' : '#5a82ac'} />
      </ReactFlow>
      <div className="canvas-status" role="status">
        {edge && source && target ? <><strong>{source.title}</strong> <b>{output?.name}</b> → <strong>{target.title}</strong> <b>{input?.name}</b>{edge.label && <span> · {edge.label}</span>}</>
          : selection ? <span>链路追踪 · {traced?.nodes.size} 个节点</span>
            : <span>{view.nodes.length} 个节点 · {view.edges.length} 条端口连线</span>}
        {selection && <button type="button" onClick={() => select(null)}>清除高亮</button>}
      </div>
    </div>
    {node && <Drawer node={node} close={() => select(null)} />}
  </main>;
}

function App() {
  const [viewId, setView] = useState(views[0].id);
  const [platform, setPlatform] = useState('');
  const selected = views.find(item => item.id === viewId)!;
  const platforms = [...new Set(selected.nodes.flatMap(node => node.platform ? [node.platform] : []))];
  const view = useMemo(() => {
    if (selected.id !== 'l1' || !platform) return selected;
    const nodes = selected.nodes.filter(node => !node.platform || node.platform === platform);
    const ids = new Set(nodes.map(node => node.id));
    return { ...selected, nodes, edges: selected.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
  }, [selected, platform]);
  return <div className="app">
    <div className="app-head"><h1>Panel 工作流</h1><code>{data.revision}</code></div>
    <nav aria-label="工作流视图">
      {views.map(item => <button type="button" aria-pressed={item.id === viewId}
        key={item.id} onClick={() => { setView(item.id); setPlatform(''); }}>{item.title}</button>)}
      {selected.id === 'l1' && <label className="platform-filter">平台
        <select aria-label="筛选小说平台" value={platform} onChange={event => setPlatform(event.target.value)}>
          <option value="">全部</option>{platforms.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
    </nav>
    <ReactFlowProvider key={view.id + platform}><Canvas view={view} /></ReactFlowProvider>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
