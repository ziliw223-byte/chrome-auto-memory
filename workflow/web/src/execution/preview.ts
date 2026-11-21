import type { Edge } from '@xyflow/react';
import { catalog } from '../catalog';
import type { Business } from '../canvas/BusinessNode';

export type Task = { id: string; title: string; state: '排队中' | '预演中' | '已检查' | '校验失败' | '已跳过'; detail?: string };

export async function previewGraph(nodes: Business[], edges: Edge[], concurrency: number, report: (tasks: Task[]) => void) {
  const tasks: Task[] = nodes.map(node => ({ id: node.id, title: catalog[node.data.kind].title, state: '排队中' }));
  const index = new Map(tasks.map(task => [task.id, task]));
  const inbound = new Map(nodes.map(node => [node.id, edges.filter(edge => edge.target === node.id)]));
  const publish = () => report(tasks.map(task => ({ ...task })));
  publish();
  while (tasks.some(task => task.state === '排队中')) {
    const queued = tasks.filter(task => task.state === '排队中');
    for (const task of queued) {
      if (inbound.get(task.id)?.some(edge => ['校验失败', '已跳过'].includes(index.get(edge.source)?.state ?? ''))) {
        task.state = '已跳过';
        task.detail = '上游校验失败';
      }
    }
    const ready = queued.filter(task => task.state === '排队中' && inbound.get(task.id)?.every(edge => index.get(edge.source)?.state === '已检查')).slice(0, concurrency);
    if (!ready.length) {
      for (const task of queued.filter(task => task.state === '排队中')) {
        task.state = '校验失败';
        task.detail = '存在循环或缺失的上游节点';
      }
      publish();
      break;
    }
    ready.forEach(task => { task.state = '预演中'; });
    publish();
    await new Promise(resolve => setTimeout(resolve, 280));
    for (const task of ready) {
      const node = nodes.find(item => item.id === task.id)!;
      const missing = catalog[node.data.kind].inputs.filter(port => !inbound.get(task.id)?.some(edge => edge.targetHandle === port.id));
      task.state = missing.length ? '校验失败' : '已检查';
      task.detail = missing.length ? '缺少连线：' + missing.map(port => port.label).join('、') : undefined;
    }
    publish();
  }
}
