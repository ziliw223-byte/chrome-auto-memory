export type Port = { id: string; label: string };
type NodeSpec = { title: string; group: string; inputs: Port[]; outputs: Port[] };

const books = { id: 'books', label: '待推书单' };
const settings={id:'settings',label:'推广设置'};
const links = { id: 'links', label: '专属推广链接' };
const products = { id: 'products', label: '商品行 ID' };
const strategies = { id: 'strategies', label: '策略 ID' };
const errors = { id: 'errors', label: '失败原因' };
const channel = (title: string): NodeSpec => ({
  title, group: 'novels', inputs: [books, settings], outputs: [links, errors],
});

export const groups = [
  {id:'sources',title:'输入源',detail:'书单与推广设置',color:'#7faeff',icon:'↳'},
  { id: 'novels', title: '小说平台出参', detail: '跨平台推广链接', color: '#69e2c6', icon: '◇' },
  { id: 'ads', title: '投放平台', detail: '商品入库与策略', color: '#ffbc77', icon: '▤' },
  { id: 'queues', title: '策略归档', detail: 'L4 与 L8 队列', color: '#c5aaff', icon: '▥' },
];

export const novels:Record<string,string>={dz:'点众',qm:'七猫',jz:'九州',zh:'知乎',fq:'番茄',sw:'边锋',ga:'掌阅',yy:'宜阅',fh:'凤凰网'};
export const catalog: Record<string, NodeSpec> = {
  settings:{title:'推广设置',group:'sources',inputs:[],outputs:[settings]},
  ...Object.fromEntries(Object.entries(novels).map(([key,name])=>[key+'-direct',channel(name+'出参')])),
  books: { title: '书单草稿', group: 'sources', inputs: [], outputs: [books] },
  'ingest-flow': { title: '巨量商品入库', group: 'ads', inputs: [links], outputs: [products, errors] },
  'strategy-flow': { title: '创量策略搭建', group: 'ads', inputs: [links, {...products,label:'商品行 ID（可选）'}], outputs: [strategies, errors] },
  l4: { title: 'L4 策略归档', group: 'queues', inputs: [strategies], outputs: [] },
  'follow-flow': { title: 'L8 起量跟投队列', group: 'queues', inputs: [strategies], outputs: [] },
};
