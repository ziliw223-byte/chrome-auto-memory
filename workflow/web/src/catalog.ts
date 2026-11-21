export type Port = { id: string; label: string };
type NodeSpec = { title: string; group: string; inputs: Port[]; outputs: Port[] };

const books = { id: 'books', label: '待推书单' };
const tier = { id: 'tier', label: '投放档位' };
const links = { id: 'links', label: '专属推广链接' };
const products = { id: 'products', label: '商品行 ID' };
const strategies = { id: 'strategies', label: '策略 ID' };
const errors = { id: 'errors', label: '失败原因' };
const channel = (title: string): NodeSpec => ({
  title, group: 'novels', inputs: [books, tier], outputs: [links, errors],
});

export const groups = [
  {id:'direct',title:'书单直连出参',detail:'使用节点内的平台账号',color:'#69e2c6',icon:'◇'},
  { id: 'sources', title: '输入源', detail: '档位与书单', color: '#7faeff', icon: '↳' },
  { id:'sessions',title:'平台登录',detail:'账号与扫码验证',color:'#69e2c6',icon:'◇' },
  { id: 'novels', title: '小说平台出参', detail: '跨平台推广链接', color: '#69e2c6', icon: '◇' },
  { id: 'ads', title: '投放平台', detail: '商品入库与策略', color: '#ffbc77', icon: '▤' },
  { id: 'queues', title: '策略归档', detail: 'L4 与 L8 队列', color: '#c5aaff', icon: '▥' },
];

import { platforms } from './Accounts';
export const catalog: Record<string, NodeSpec> = {
  ...Object.fromEntries(platforms.map(p=>['login-'+p,{title:p+'登录',group:'sessions',inputs:[],outputs:[]} ])),
  'qm-direct':{title:'七猫登录与出参',group:'direct',inputs:[books],outputs:[links,errors]},
  tier: { title: '投放档位', group: 'sources', inputs: [], outputs: [tier] },
  books: { title: '书单草稿', group: 'sources', inputs: [], outputs: [books] },
  dz: channel('点众出参'),
  qm: channel('七猫出参'),
  jz: channel('九州出参'),
  zh: channel('知乎出参'),
  fq: channel('番茄出参'),
  sw: channel('边锋出参'),
  ga: channel('掌阅出参'),
  yy: channel('宜阅出参'),
  fh: channel('凤凰网出参'),
  ocean: { title: '巨量商品入库', group: 'ads', inputs: [tier, links], outputs: [products, errors] },
  chliang: { title: '创量策略搭建', group: 'ads', inputs: [tier, links, products], outputs: [strategies, errors] },
  l4: { title: 'L4 策略归档', group: 'queues', inputs: [strategies], outputs: [] },
  l8: { title: 'L8 起量跟投队列', group: 'queues', inputs: [tier], outputs: [] },
};
