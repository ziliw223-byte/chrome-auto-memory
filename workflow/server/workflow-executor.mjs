import { randomUUID } from 'node:crypto';
import pLimit from 'p-limit';

const idPattern = /^[\w-]{1,80}$/;
const port = (inputs, outputs) => ({ inputs, outputs });
export const nodePorts = {
  'ingest-flow':port(['links'],['products','errors']),
  'strategy-flow':port(['links'],['strategies','errors']),
  'follow-flow':port(['strategies'],['follow','errors']),
  settings: port([],['settings']),
  tier: port([], ['tier']),
  books: port([], ['books']),
  'qm-direct':port(['books'],['links','errors']),
  'jz-session': port(['tier'], ['sessionKey']),
  ocean: port(['tier', 'links'], ['products', 'errors']),
  chliang: port(['tier', 'links', 'products'], ['strategies', 'errors']),
  l4: port(['strategies'], []),
};
for (const platform of ['dz', 'qm', 'jz', 'zh', 'fq', 'sw', 'ga', 'yy', 'fh']) {
  nodePorts[platform+'-direct']=port(['settings','books'],['links','errors']);
  nodePorts[platform] = port(['tier', 'books'], ['links', 'errors']);
}
const invalid = message => Object.assign(new Error(message), { status: 400 });

function compile(body) {
  const { nodes, edges, tiers, books, concurrency = 3 } = body ?? {};
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 50 || !Array.isArray(edges) || edges.length > 150) throw invalid('bad-topology-size');
  const direct = nodes.some(n=>String(n?.data?.kind).endsWith('-direct'));
  if(direct && nodes.some(n=>!['settings','books','ingest-flow','strategy-flow','follow-flow','l4'].includes(n?.data?.kind) && !String(n?.data?.kind).endsWith('-direct')))throw invalid('unsupported-mixed-workflow');
  if ((!direct && (!Array.isArray(tiers) || !tiers.length || tiers.length > 10)) || !Array.isArray(books) || !books.length || books.length > 20) throw invalid('bad-batch-size');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw invalid('bad-concurrency');

  const index = new Map();
  for (const node of nodes) {
    const kind = node?.data?.kind;
    if (typeof node?.id !== 'string' || !idPattern.test(node.id) || index.has(node.id) || !Object.hasOwn(nodePorts, kind)) throw invalid('bad-node');
    const config = node.data.config ?? {};
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid('bad-node-config');
    index.set(node.id, { id: node.id, kind, config, incoming: new Map(), children: [] });
  }
  for (const edge of edges) {
    const source = index.get(edge?.source);
    const target = index.get(edge?.target);
    const handle = edge?.targetHandle;
    const optionalSession = (target?.kind === 'jz' && handle === 'sessionKey') || (target?.kind==='strategy-flow' && handle==='products');
    if (!source || !target || handle !== edge.sourceHandle || !nodePorts[source.kind].outputs.includes(handle) ||
       (!nodePorts[target.kind].inputs.includes(handle) && !optionalSession) || target.incoming.has(handle)) throw invalid('bad-edge');
    target.incoming.set(handle, source.id);
    source.children.push(target.id);
  }
  for (const node of index.values()) {
    if (nodePorts[node.kind].inputs.some(handle => !node.incoming.has(handle))) throw invalid('missing-input:' + node.id);
  }

  const degrees = new Map([...index.values()].map(node => [node.id, node.incoming.size]));
  const ordered = [...index.values()].filter(node => node.incoming.size === 0);
  for (const node of ordered) {
    for (const child of node.children) {
      const degree = degrees.get(child) - 1;
      degrees.set(child, degree);
      if (!degree) ordered.push(index.get(child));
    }
  }
  if (ordered.length !== nodes.length) throw invalid('cyclic-topology');

  const selected = direct ? [null] : tiers.map(tier => {
    if (!['A', 'B', 'C'].includes(tier?.acc) || !['std', 'nb'].includes(tier?.chain) ||
      typeof tier.id !== 'string' || !idPattern.test(tier.id)) throw invalid('bad-tier');
    return { acc: tier.acc, chain: tier.chain, id: tier.id };
  });
  const bookList = books.map(item => {
    const name = typeof item === 'string' ? item : item?.book ?? '';
    const id = typeof item === 'string' ? '' : item?.id ?? '';
    if (typeof name !== 'string' || typeof id !== 'string' || (id && !/^[A-Za-z0-9_-]{1,64}$/.test(id))) throw invalid('bad-book');
    const book = name.trim().replace(/^《|》$/g, '');
    if ((!book && !id) || book.length > 100 || /[\n\r\0]/.test(book)) throw invalid('bad-book');
    return { name: book, id };
  });
  const unique = values => [...new Map(values.map(value => [JSON.stringify(value), value])).values()];
  const units = unique(selected).flatMap(tier => unique(bookList).map(book => ({ tier, book })));
  if (units.length * ordered.length > 4000) throw invalid('too-many-node-executions');
  return { ordered, units, concurrency };
}

export function createWorkflowExecutor({ handlers, verifyTier, manualKinds = ['jz', 'jz-session'], laneFor = () => null, maxRuns = 12, manualTimeoutMs = 600_000 }) {
  const runs = new Map();
  const manual = pLimit(1);
  const platformLimit = pLimit(8);
  const lanes = new Map();
  const manualSet = new Set(manualKinds);
  const active = run => run.state === 'running' || run.state === 'waiting-human';

  function snapshot(run) {
    return { id: run.id, state: run.state, nodes: [...run.nodes.values()].map(node => ({ ...node, errors: [...node.errors] })), waiting: [...run.waiting.values()].map(({ token, nodeId, unit, reason }) => ({ token, nodeId, unit, reason })) };
  }
  function publish(run) {
    const state = snapshot(run);
    for (const listener of run.listeners) {
      try { listener(state); } catch { run.listeners.delete(listener); }
    }
  }
  function waitForHuman(run, node, unit, reason) {
    const token = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        resumeWaiting(run, token, 'manual-step-timeout');
        publish(run);
      }, manualTimeoutMs);
      run.waiting.set(token, { token, nodeId: node.id, unit, reason, resolve, timer });
      run.state = 'waiting-human';
      publish(run);
    });
  }
  function resumeWaiting(run, token, error) {
    const pending = run.waiting.get(token);
    if (!pending) throw Object.assign(new Error('manual-step-not-found'), { status: 409 });
    run.waiting.delete(token);
    run.state = run.waiting.size ? 'waiting-human' : 'running';
    clearTimeout(pending.timer);
    pending.resolve(error);
  }
  function continueRun(id, token, cancel = false) {
    const run = get(id);
    resumeWaiting(run, token, cancel ? 'manual-step-cancelled' : null);
    publish(run);
    return snapshot(run);
  }
  function get(id) {
    const run = runs.get(id);
    if (!run) throw Object.assign(new Error('workflow-run-not-found'), { status: 404 });
    return run;
  }

  function prepare(body) {
    const graph = compile(body);
    const checked = new Set();
    for (const { tier } of graph.units) {
      const key = JSON.stringify(tier);
      if (tier && !checked.has(key)) verifyTier(tier);
      checked.add(key);
    }
    for (const node of graph.ordered) {
      if (!Object.hasOwn(handlers, node.kind)) throw invalid('unsupported-node:' + node.kind);
    }
    return graph;
  }

  function launch(run, graph, selected = null) {
    run.state = 'running';
    run.visible = new Set();
    run.nodes = new Map(graph.ordered.map(node => [node.id, {
      id: node.id, kind: node.kind, state: 'queued', total: graph.units.length, succeeded: 0, failed: 0, skipped: 0, cached: 0, waiting: 0, errors: [],
    }]));
    const limit = pLimit(graph.concurrency);
    const call = action => limit(() => platformLimit(action));

    async function execute(node, unit, dependencies) {
      const info = run.nodes.get(node.id);
      const finish = (status, result) => {
        info[status]++;
        if (result.error && info.errors.length < 20) info.errors.push({ tier: unit.tier?.id || "", book: unit.book.name, error: result.error, ...(result.uncertain ? { uncertain: true } : {}) });
        if (info.succeeded + info.failed + info.skipped === info.total) {
          info.state = info.failed || info.skipped ? (info.succeeded ? 'partial' : 'failed') : 'succeeded';
        }
        publish(run);
        return result;
      };
      if (dependencies.some(result => !result.ok)) return finish('skipped', { ok: false, error: 'upstream-failed' });
      const key = JSON.stringify([node.id, unit]);
      const signature = JSON.stringify([node.kind, node.config, [...node.incoming], dependencies.map(result => result.stamp)]);
      const previous = run.cache.get(key);
      if (previous && previous.signature === signature) {
        info.cached++;
        run.visible.add(key);
        return finish('succeeded', previous.result);
      }
      if (run.uncertain.has(key)) return finish('failed', { ok: false, error: run.uncertain.get(key), uncertain: true });
      if (selected && !selected.has(node.id) && previous === undefined && run.failed.has(key)) {
        return finish('failed', { ok: false, error: run.failed.get(key) });
      }
      run.cache.delete(key);
      const inputs = Object.fromEntries([...node.incoming.keys()].map((handle, i) => [handle, dependencies[i].outputs[handle]]));
      const attemptId = randomUUID();
      const invoke = async (resumed = false) => {
        info.state = 'running';
        publish(run);
        return handlers[node.kind]({
          inputs, unit, config: node.config, id: attemptId, resumed,
          onScan() {
            info.state = 'waiting-human';
            publish(run);
          },
        });
      };
      let result;
      try {
        if (manualSet.has(node.kind)) {
          result = await manual(async () => {
            let reply = await call(invoke);
            if (reply.needHuman) {
              info.waiting++;
              info.state = 'waiting-human';
              const waitError = await waitForHuman(run, node, unit, reply.error);
              info.waiting--;
              reply = waitError ? { ok: false, error: waitError } : await call(() => invoke(true));
            }
            return reply.needHuman ? { ok: false, error: reply.error || 'session-unverified' } : reply;
          });
        } else {
          const lane = laneFor(node.kind, unit);
          if (lane && !lanes.has(lane)) lanes.set(lane, pLimit(1));
          result = lane ? await lanes.get(lane)(() => call(invoke)) : await call(invoke);
        }
      } catch {
        result = { ok: false, error: 'workflow-node-error', uncertain: !['tier', 'books', 'jz-session', 'l4'].includes(node.kind) };
      }
      if (!result?.ok) {
        const error = result?.error || 'node-failed';
        run.failed.set(key, error);
        if (result?.uncertain) run.uncertain.set(key, error);
        return finish('failed', { ok: false, error, uncertain: result?.uncertain });
      }
      run.failed.delete(key);
      const success = { ...result, stamp: randomUUID() };
      run.cache.set(key, { signature, result: success });
      run.visible.add(key);
      return finish('succeeded', success);
    }

    const pending = [];
    for (const unit of graph.units) {
      const byNode = new Map();
      for (const node of graph.ordered) {
        const promise = Promise.all([...node.incoming.values()].map(id => byNode.get(id))).then(values => execute(node, unit, values));
        byNode.set(node.id, promise);
        pending.push(promise);
      }
    }
    run.done = Promise.all(pending).then(() => {
      run.state = [...run.nodes.values()].every(info => info.state === 'succeeded') ? 'succeeded' : 'failed';
      publish(run);
    });
    return snapshot(run);
  }

  return {
    start(body) {
      const graph = prepare(body);
      if (runs.size >= maxRuns) {
        const old = [...runs.values()].find(run => !active(run) && !run.listeners.size);
        if (!old) throw Object.assign(new Error('workflow-capacity'), { status: 409 });
        runs.delete(old.id);
      }
      const run = { id: randomUUID(), cache: new Map(), failed: new Map(), uncertain: new Map(), waiting: new Map(), listeners: new Set(), graph };
      runs.set(run.id, run);
      return launch(run, graph);
    },
    retry(id, body) {
      const run = get(id);
      if (active(run)) throw Object.assign(new Error('workflow-in-progress'), { status: 409 });
      let graph=run.graph;
      if(body?.nodes && body.nodeId && run.graph.ordered.some(n=>n.kind.endsWith('-direct'))){
        // A branch retry may replace only its own inputs. Keep previously executed sibling writes intact.
        const current=body.nodes.find(n=>n.id===body.nodeId);
        const original=graph.ordered.find(n=>n.id===body.nodeId);
        if(!current || current.data?.kind!==original?.kind)throw invalid('retry-node-changed');
        const config=current.data.config??{};
        if(!config || typeof config!=='object' || Array.isArray(config))throw invalid('bad-node-config');
        if (JSON.stringify(original.config) !== JSON.stringify(config) && [...run.cache.keys()].some(key => JSON.parse(key)[0] === original.id)) {
          throw invalid('该节点已有成功记录，更换配置请新建任务');
        }
        graph={...graph,ordered:graph.ordered.map(n=>n.id===body.nodeId?{...n,config}:n)};
      }else if(body?.nodes)graph=prepare(body);
      let selected = null;
      if (body?.nodeId) {
        const index = new Map(graph.ordered.map(node => [node.id, node]));
        if (!index.has(body.nodeId)) throw invalid('bad-retry-node');
        selected = new Set([body.nodeId]);
        for (const node of graph.ordered) {
          if (selected.has(node.id)) node.children.forEach(id => selected.add(id));
        }
      }
      run.graph = graph;
      const ids = new Set(graph.ordered.map(node => node.id));
      const units = new Set(graph.units.map(unit => JSON.stringify(unit)));
      for (const key of run.cache.keys()) {
        const [nodeId, unit] = JSON.parse(key);
        if (!ids.has(nodeId) || !units.has(JSON.stringify(unit))) run.cache.delete(key);
      }
      return launch(run, graph, selected);
    },
    continue: continueRun,
    status: id => snapshot(get(id)),
    results(id) {
      const run = get(id);
      return [...run.visible].map(key => ({ key: JSON.parse(key), outputs: run.cache.get(key).result.outputs }));
    },
    subscribe(id, listener) {
      const run = get(id);
      run.listeners.add(listener);
      listener(snapshot(run));
      return () => run.listeners.delete(listener);
    },
    settled: id => get(id).done,
  };
}
