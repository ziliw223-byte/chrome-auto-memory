import dagre from '@dagrejs/dagre';
import type { Edge } from '@xyflow/react';
import { NODE_WIDTH, nodeHeight, type FlowNode } from './WorkflowNode';
import type { WorkflowView } from './types';

export function layout(view: WorkflowView) {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: 'LR', ranksep: 125, nodesep: 56, marginx: 28, marginy: 28 });
  for (const node of view.nodes) graph.setNode(node.id, { width: NODE_WIDTH, height: nodeHeight(node) });
  for (const edge of view.edges) graph.setEdge(edge.source, edge.target);
  dagre.layout(graph);
  const nodes: FlowNode[] = view.nodes.map(data => {
    const point = graph.node(data.id);
    return { id: data.id, type: 'workflow', data, position: { x: point.x - NODE_WIDTH / 2, y: point.y - nodeHeight(data) / 2 } };
  });
  const edges: Edge[] = view.edges.map((edge, index) => ({ ...edge, id: String(index), type: 'default' }));
  return { nodes, edges };
}

export type Selection = { node: string } | { edge: string };

export function trace(edges: Edge[], selection: Selection | null) {
  if (!selection) return null;
  const nodes = new Set<string>();
  const links = new Set<string>();
  const walk = (seed: string, direction: 'source' | 'target') => {
    const pending = [seed];
    const seen = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      nodes.add(id);
      for (const edge of edges) {
        if (edge[direction] !== id) continue;
        links.add(edge.id);
        pending.push(direction === 'source' ? edge.target : edge.source);
      }
    }
  };
  if ('node' in selection) {
    walk(selection.node, 'target');
    walk(selection.node, 'source');
  } else {
    const edge = edges.find(item => item.id === selection.edge);
    if (!edge) return null;
    links.add(edge.id);
    walk(edge.source, 'target');
    walk(edge.target, 'source');
  }
  return { nodes, links };
}
