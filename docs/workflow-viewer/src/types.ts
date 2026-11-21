export type Category = 'trigger' | 'logic' | 'branch' | 'storage' | 'external' | 'error';
export type Port = { id: string; name: string; example: string; type: string };
export type WorkflowNodeData = {
  id: string;
  title: string;
  category: Category;
  sourceFile: string;
  platform?: string;
  description: string;
  inputs: Port[];
  outputs: Port[];
  detail: string;
  rules: string[];
  snippet: string;
};
export type WorkflowEdge = {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  label?: string;
};
export type WorkflowView = { id: string; title: string; subtitle: string; nodes: WorkflowNodeData[]; edges: WorkflowEdge[] };
