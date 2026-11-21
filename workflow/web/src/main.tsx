import { useRef, useState, type DragEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  addEdge, Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider,
  getOutgoers, useEdgesState, useNodesState, useReactFlow, type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './style.css';
import { catalog, groups, novels } from './catalog';
import { BusinessNode, type Business } from './canvas/BusinessNode';
import { Archive, Live, label, useLive } from './execution/live';
import { AccountDrawer } from './Accounts';
import type { Edge } from '@xyflow/react';
function defaultWorkflow() {
  const nodes: Business[] = [];
  const edges: Edge[] = [];
  function place(kind: string, x: number, y: number) {
    nodes.push({id:kind, type:'business', position:{x,y}, data:{kind}});
  }
  function wire(source: string, target: string, port: string) {
    edges.push({id:[source,target,port].join(':'), source, target, sourceHandle:port, targetHandle:port});
  }
  place('books', 0, 0);
  place('settings', 0, 320);
  // Keep the complete delivery path in the first row. Other channels independently produce links.
  const channels = ['qm', ...Object.keys(novels).filter(key => key !== 'qm')];
  channels.forEach((key, i) => {
    const kind = key + '-direct';
    place(kind, 420 + (i % 3) * 400, (Math.floor(i / 3) + (i ? 1 : 0)) * 820);
    wire('books', kind, 'books');
    wire('settings', kind, 'settings');
  });
  place('ingest-flow', 840, 320);
  place('strategy-flow', 1260, 0);
  place('l4', 1680, 0);
  place('follow-flow', 1680, 300);
  wire('qm-direct','ingest-flow','links');
  wire('qm-direct','strategy-flow','links');
  wire('ingest-flow','strategy-flow','products');
  wire('strategy-flow','l4','strategies');
  wire('strategy-flow','follow-flow','strategies');
  return {nodes,edges};
}
const nodeTypes = { business: BusinessNode };

const fitPadding = { left: '8%', right: '25%', top: '12%', bottom: '10%' } as const;

function App() {
  const [initial] = useState(defaultWorkflow);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);

  const [open, setOpen] = useState(true);
  const [concurrency, setConcurrency] = useState(3);
  const live=useLive(), running=live.busy;
  const tasks=(live.snap?.nodes||[]).map(s=>({id:s.id,title:catalog[s.kind]?.title||s.kind,state:label(s),detail:s.errors[0]?.error}));
  const sequence = useRef(0);
  const { screenToFlowPosition, fitView, deleteElements } = useReactFlow();
  const canvas = useRef<HTMLElement>(null);
  const completed = tasks.filter(task => ['完成','异常'].includes(task.state)).length;

  function addNode(kind: string, position: { x: number; y: number }) {
    if (!Object.hasOwn(catalog, kind) || running) return;
    if(kind==='books' && nodes.some(n=>n.data.kind==='books')){live.msg('当前画布已有书单，可连到多个平台');return}
    setNodes(items => [...items, { id: 'node-' + ++sequence.current, type: 'business', position, data: { kind } }]);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    const kind = event.dataTransfer.getData('application/x-panel-flow-node');
    addNode(kind, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  }

  function addInView(kind: string) {
    const rect = canvas.current?.getBoundingClientRect();
    if (!rect) return;
    const offset = (sequence.current % 6) * 20;
    addNode(kind, screenToFlowPosition({ x: rect.left + rect.width * 0.4 + offset, y: rect.top + rect.height * 0.38 + offset }));
  }

  function valid(connection: Connection | typeof edges[number]) {
    const { source, target, sourceHandle, targetHandle } = connection;
    if (running || source === target || !sourceHandle || sourceHandle !== targetHandle) return false;
    if (edges.some(edge => edge.target === target && edge.targetHandle === targetHandle)) return false;
    const start = nodes.find(node => node.id === target);
    if (!start) return false;
    const pending = [start];
    const visited = new Set<string>();
    while (pending.length) {
      const node = pending.pop()!;
      if (node.id === source) return false;
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      pending.push(...getOutgoers(node, nodes, edges));
    }
    return true;
  }

  async function run() {
    const executable = nodes.filter(node => !node.data.kind.startsWith('login-'));
    if (!executable.length) { live.msg('请在平台登录节点上点击登录并验证'); return; }
    await live.start(executable,edges,concurrency);
  }

  return (
    <Live.Provider value={live}><div className="workspace">
      <header className="topbar">
        <div className="brand"><div className="brand-mark">⌘</div><div><strong>工作流画布</strong><small>一分传媒</small></div></div>
        <button className="back" disabled={running} onClick={()=>{
          if (!window.confirm('恢复默认节点、位置和连线？当前画布的结构调整将被替换。')) return;
          const graph=defaultWorkflow();
          setNodes(graph.nodes.map(node => ({...node, data:nodes.find(current=>current.id===node.id)?.data ?? node.data})));
          setEdges(graph.edges);
          live.reset();
          requestAnimationFrame(()=>void fitView({padding:0.12,minZoom:0.1}));
        }}>恢复默认流程</button>
        <button className="back" disabled={running || !(nodes.some(n=>n.selected)||edges.some(e=>e.selected))} onClick={()=>{
          void deleteElements({nodes:nodes.filter(n=>n.selected),edges:edges.filter(e=>e.selected)});
        }}>删除选中项</button>
        <AccountDrawer/>
        <a className="back" href="/jz1.html">返回书单出参 ↗</a>
      </header>
      <aside className="library">
        <h1>节点库</h1>
        <p>拖入画布，或双击添加节点</p>
        {groups.map(group => (
          <details key={group.id} open={group.id === 'sources' || group.id === 'novels'}>
            <summary><i style={{ color: group.color }}>{group.icon}</i><span>{group.title}<small>{group.detail}</small></span></summary>
            <div className="library-items">
              {Object.entries(catalog).filter(([, spec]) => spec.group === group.id).map(([kind, spec]) => (
                <button key={kind} disabled={running} draggable={!running} onDragStart={event => {
                  event.dataTransfer.setData('application/x-panel-flow-node', kind);
                  event.dataTransfer.effectAllowed = 'copy';
                }} onDoubleClick={() => addInView(kind)} onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); addInView(kind); }
                }}>
                  <span style={{ color: group.color }}>⠿</span>{spec.title}<span className="add" aria-hidden>＋</span>
                </button>
              ))}
            </div>
          </details>
        ))}
      </aside>
      <main className="canvas" ref={canvas} onDrop={drop} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}>
        <div className="canvas-label"><span className="dot" />当前工作流<small>{nodes.length} 个节点 · {edges.length} 条连线</small></div>
        <ReactFlow
          nodes={nodes} edges={edges.map(e=>({...e,animated:live.snap?.nodes.some(n=>n.id===e.target && n.state==='running') && live.snap.nodes.some(n=>n.id===e.source && n.succeeded>0)}))} nodeTypes={nodeTypes}
          onNodesChange={changes => {
            if (running) return;
            onNodesChange(changes);
          }}
          onEdgesChange={changes => {
            if (running) return;
            onEdgesChange(changes);
          }}
          isValidConnection={valid}
          onConnect={connection => { setEdges(items => addEdge(connection, items)); }}
          defaultEdgeOptions={{ style: { stroke: '#718597', strokeWidth: 1.7 } }}
          nodesDraggable={!running} nodesConnectable={!running} deleteKeyCode={running ? null : ['Backspace', 'Delete']}
          fitView fitViewOptions={{ padding: fitPadding, minZoom:0.1 }} minZoom={0.1} maxZoom={2.2} colorMode="dark"
        >
          <Background variant={BackgroundVariant.Dots} gap={23} size={1.2} color="#303b4a" />
          <Controls showInteractive={false} />
          <MiniMap position="bottom-right" nodeColor="#536c80" pannable zoomable />
        </ReactFlow>
      </main>
      <section className="console">
        <button className="console-heading" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span>执行控制台</span><span className="preview-tag">平台执行</span><span className="chevron">{open ? '−' : '+'}</span>
        </button>
        {open && <div className="console-body">
          <p>{live.message}</p>
          <label>批量并发数<input type="number" min={1} max={8} value={concurrency} disabled={running} onChange={event => setConcurrency(Math.max(1, Math.min(8, Math.trunc(Number(event.target.value)) || 1)))} /></label>
          <button className="run-button" disabled={running || !nodes.length} onClick={() => void run()}>▷　{running ? '正在执行…' : '一键执行当前工作流'}</button>
          <div className="queue-heading"><strong>任务队列</strong><span aria-live="polite">{completed} / {tasks.length}</span></div>
          <progress max={tasks.length || 1} value={completed} aria-label="任务队列进度" />
          <div className="task-list">
            {!tasks.length && <p>等待执行</p>}
            {tasks.map(task => <div className="task" key={task.id}><span title={task.detail}>{task.title}{task.detail && <small>{task.detail}</small>}</span><span data-state={task.state}>{task.state}</span></div>)}
          </div>
        </div>}
      </section><Archive items={live.rows}/>
    </div></Live.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<ReactFlowProvider><App /></ReactFlowProvider>);
