import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkflowExecutor } from './workflow-executor.mjs';
import { createWorkflowRoutes } from './http.mjs';
import { panelNodes } from './panel-nodes.mjs';

const tiers = [{ acc: 'A', chain: 'std', id: 'bid-2' }, { acc: 'A', chain: 'nb', id: 'nbid-1' }];
const template = JSON.parse(readFileSync(new URL('../web/src/presets/placement.json', import.meta.url)));
const node = id => ({ id, data: { kind: id } });
const connect = (source, target, handle) => ({ source, target, sourceHandle: handle, targetHandle: handle });
const inputs = { tiers, books: ['甲', '乙'], confirmReal: true, concurrency: 2 };

test('fan-out respects concurrency, preserves successes and injects each book and tier', async () => {
  const calls = [];
  let inFlight = 0;
  let peak = 0;
  let fail = true;
  const handlers = panelNodes({
    platforms: ['dz', 'qm'],
    async runL1(plat, acc, [book], confirm, chain, id) {
      calls.push([plat, book.name, id]);
      peak = Math.max(peak, ++inFlight);
      await delay(5);
      inFlight--;
      if (fail && plat === 'qm' && id === 'bid-2' && book.name === '甲') return { error: 'test-failure' };
      return { results: [{ ok: true, book: book.name, contract: { 命名码: plat + id + book.name }, accSetContext: { libIn: true } }] };
    },
    async ingest(body) {
      return { ok: true, product: { productId: body.accSet + body.book } };
    },
    async saveStrategy(body) {
      assert.equal(body.row.ingest.productId, body.accSet + body.row.book);
      return { ok: true, strategyId: body.row.ingest.productId };
    },
  });
  const api = createWorkflowExecutor({ handlers, verifyTier() {} });
  const graph = { ...template, ...inputs, nodes: [...template.nodes, node('dz')], edges: [...template.edges, connect('tier', 'dz', 'tier'), connect('books', 'dz', 'books')] };
  const { id } = api.start(graph);
  await api.settled(id);
  assert.equal(peak, 2);
  assert.equal(api.status(id).nodes.find(n => n.id === 'qm').succeeded, 3);
  assert.equal(api.status(id).nodes.find(n => n.id === 'l4').skipped, 1);
  fail = false;
  api.retry(id, { nodeId: 'qm' });
  await api.settled(id);
  assert.deepEqual(calls.slice(8), [['qm', '甲', 'bid-2']]);
  assert.equal(api.status(id).state, 'succeeded');
  assert.equal(api.status(id).nodes.find(n => n.id === 'l4').cached, 3);
  const edited = { ...graph, nodes: graph.nodes.map(n => n.id === 'qm' ? { ...n, data: { ...n.data, config: { edit: true } } } : n) };
  api.retry(id, edited);
  await api.settled(id);
  assert.equal(calls.length, 13);
  assert(calls.slice(9).every(([platform]) => platform === 'qm'));
});

test('manual queue is exclusive and releases the regular concurrency slot while waiting', async () => {
  let manualCalls = 0;
  let qmCalls = 0;
  const success = outputs => ({ ok: true, outputs });
  const handlers = {
    tier: ({ unit }) => success({ tier: unit.tier }),
    books: ({ unit }) => success({ books: unit.book }),
    'jz-session': ({ resumed }) => {
      manualCalls++;
      return resumed ? success({ sessionKey: 'verified' }) : { ok: false, needHuman: true, error: 'scan' };
    },
    jz: ({ inputs }) => {
      assert.equal(inputs.sessionKey, 'verified');
      return success({ links: {} });
    },
    qm: () => { qmCalls++; return success({ links: {} }); },
  };
  const api = createWorkflowExecutor({ handlers, verifyTier() {}, manualTimeoutMs: 500 });
  const { id } = api.start({ ...inputs, tiers: tiers.slice(0, 1), concurrency: 1,
    nodes: ['tier', 'books', 'jz-session', 'jz', 'qm'].map(node),
    edges: [connect('tier', 'jz-session', 'tier'), connect('jz-session', 'jz', 'sessionKey'),
      ...['jz', 'qm'].flatMap(to => ['tier', 'books'].map(from => connect(from, to, from)))],
  });
  await delay(10);
  assert.equal(manualCalls, 1);
  assert.equal(qmCalls, 2);
  assert.equal(api.status(id).waiting.length, 1);
  api.continue(id, api.status(id).waiting[0].token);
  await delay(10);
  assert.equal(manualCalls, 3);
  api.continue(id, api.status(id).waiting[0].token);
  await api.settled(id);
  assert.equal(api.status(id).state, 'succeeded');
});

test('HTTP SSE emits a terminal snapshot and an uncertain result is never replayed', async t => {
  let writes = 0;
  const handlers = {
    tier: ({ unit }) => ({ ok: true, outputs: { tier: unit.tier } }),
    books: ({ unit }) => ({ ok: true, outputs: { books: unit.book } }),
    qm: async () => { writes++; await delay(15); return { ok: false, uncertain: true, error: 'test-unknown' }; },
  };
  const route = createWorkflowRoutes({
    handlers, verifyTier() {}, authorize() {},
    sendJson(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)); },
  });
  const server = createServer((req, res) => void route(req, res, req.url));
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port + '/api/workflow/runs';
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const body = { ...inputs, tiers: tiers.slice(0, 1), books: ['甲'], nodes: ['tier', 'books', 'qm'].map(node),
    edges: [connect('tier', 'qm', 'tier'), connect('books', 'qm', 'books')] };
  assert.equal((await post(root, { ...body, edges: [] })).status, 400);
  const started = await post(root, body);
  assert.equal(started.status, 202);
  const { id } = await started.json();
  const url = root + '/' + id;
  let events = await (await fetch(url + '/events')).text();
  assert.match(events, /event: workflow/);
  assert.match(events, /"state":"failed"/);
  assert.equal((await post(url + '/retry', { nodeId: 'qm' })).status, 202);
  events = await (await fetch(url + '/events')).text();
  assert.match(events, /test-unknown/);
  assert.equal(writes, 1);
});

test('七猫直连按书分配任务，不读取档位', async () => {
  const seen = [];
  const executor = createWorkflowExecutor({
    verifyTier() { throw Error('unexpected tier lookup'); },
    handlers: {
      books: ({unit}) => ({ok:true, outputs:{books:unit.book}}),
      settings:()=>({ok:true,outputs:{settings:{edan:'面板'}}}),
      'qm-direct': ({inputs, config}) => {
        seen.push([inputs.books.name, config.edan]);
        return {ok:true, outputs:{links:{book:inputs.books.name}}};
      }
    }
  });
  const graph = {books:['书一','书二'],nodes:[
    {id:'settings',data:{kind:'settings'}},{id:'books',data:{kind:'books'}},{id:'qm',data:{kind:'qm-direct',config:{edan:'面板'}}}
  ],edges:[{source:'books',sourceHandle:'books',target:'qm',targetHandle:'books'},{source:'settings',sourceHandle:'settings',target:'qm',targetHandle:'settings'}]};
  const run = executor.start(graph);
  await new Promise((resolve,reject) => {
    executor.subscribe(run.id,state=>{
      if(state.state==='succeeded')resolve();
      if(state.state==='failed')reject(Error('direct run failed'));
    });
  });
  assert.deepEqual(seen.sort(),[['书一','面板'],['书二','面板']]);
});

test('九个小说平台共享书单和推广设置，逐平台重试保留其他分支结果', async () => {
  const platforms = ['dz','qm','jz','zh','fq','sw','ga','yy','fh'];
  const promotion = {chain:'std', edan:'抖小'};
  const calls = new Map();
  const handlers = {
    books: ({unit}) => ({ok:true, outputs:{books:unit.book}}),
    settings: () => ({ok:true, outputs:{settings:promotion}}),
  };
  for (const platform of platforms) {
    handlers[platform+'-direct'] = ({inputs,config}) => {
      assert.deepEqual(inputs.settings,promotion);
      assert.equal(inputs.books.name,'测试书');
      calls.set(platform,(calls.get(platform)||0)+1);
      if (platform==='fh' && !config.session) return {ok:false,error:'请重新登录'};
      return {ok:true,outputs:{links:{platform,book:inputs.books.name}}};
    };
  }
  const executor = createWorkflowExecutor({handlers,verifyTier(){throw Error('不应查询档位')}});
  const nodes = [node('books'),node('settings'),...platforms.map(p=>({id:p,data:{kind:p+'-direct',config:{}}}))];
  const edges = platforms.flatMap(p=>['books','settings'].map(input=>connect(input,p,input)));
  const run = executor.start({books:['测试书'],nodes,edges});
  await executor.settled(run.id);
  assert.equal(executor.status(run.id).state,'failed');
  nodes.at(-1).data.config={session:'已重新验证'};
  executor.retry(run.id,{nodeId:'fh',nodes});
  await executor.settled(run.id);
  assert.equal(executor.status(run.id).state,'succeeded');
  for(const p of platforms) assert.equal(calls.get(p),p==='fh'?2:1);
});
