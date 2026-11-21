import { createWorkflowExecutor } from './workflow-executor.mjs';

async function bodyOf(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) throw Object.assign(new Error('body-too-large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw Object.assign(new Error('bad-json'), { status: 400 });
  }
}

export function createWorkflowRoutes({ authorize, sendJson, ...options }) {
  const executor = createWorkflowExecutor(options);
  return async (request, response, pathname) => {
    const json = (status, value) => sendJson(response, status, value);
    try {
      if (request.method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
        return json(415, { ok: false, error: 'json-content-type-required' });
      }
      if (request.method === 'POST' && pathname === '/api/workflow/runs') {
        const body = await bodyOf(request);
        authorize(body);
        return json(202, executor.start(body));
      }
      const match = pathname.match(/^\/api\/workflow\/runs\/([\da-f-]{36})(?:\/(events|results|retry|continue))?$/);
      if (!match) return json(404, { ok: false, error: 'workflow-route-not-found' });
      const [, id, action] = match;
      if (request.method === 'GET' && !action) return json(200, executor.status(id));
      if (request.method === 'GET' && action === 'results') return json(200, { results: executor.results(id).map(({ key, outputs }) => {
        const { sessionKey, ...publicOutputs } = outputs;
        return { nodeId: key[0], ...key[1], outputs: publicOutputs };
      }) });
      if (request.method === 'GET' && action === 'events') {
        executor.status(id);
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
        const unsubscribe = executor.subscribe(id, state => {
          if (response.destroyed || response.writableEnded) return;
          if (response.writableLength > 256 * 1024) {
            response.destroy();
            return;
          }
          response.write('event: workflow\ndata: ' + JSON.stringify(state) + '\n\n');
          if (state.state === 'succeeded' || state.state === 'failed') response.end();
        });
        const heartbeat = setInterval(() => {
          if (!response.writableEnded) response.write(': heartbeat\n\n');
        }, 15000);
        response.on('close', () => { clearInterval(heartbeat); unsubscribe(); });
        return;
      }
      if (request.method === 'POST' && (action === 'retry' || action === 'continue')) {
        const body = await bodyOf(request);
        authorize(body, action);
        return json(202, action === 'retry' ? executor.retry(id, body) : executor.continue(id, body.token, body.cancel === true));
      }
      return json(405, { ok: false, error: 'workflow-method-not-allowed' });
    } catch (error) {
      if (!response.headersSent && !response.destroyed) return json(error.status || 500, { ok: false, error: error.status ? error.message : 'workflow-internal-error' });
    }
  };
}
