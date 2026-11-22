// The launcher owns the unique stop file for this instance. Only the local UI can request exit.
export function desktopExitHandler(port, busy, signal) {
  let stopping = false;
  let requests = 0;
  return (req, res, url) => {
    const reply = (code, data) => {
      res.writeHead(code, {'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    if (stopping) { reply(503, {error:'工作台正在退出'}); return true; }
    if (url.pathname !== '/api/desktop-exit') {
      if (req.method === 'POST' && !url.pathname.startsWith('/api/license/')) {
        requests++;
        res.once('close', () => { requests--; });
      }
      return false;
    }
    const host = req.headers.host;
    if (req.method !== 'POST' || !['127.0.0.1:'+port,'localhost:'+port].includes(host) ||
        req.headers.origin !== 'http://'+host || req.headers['content-type'] !== 'application/json' ||
        req.headers['x-workbench-action'] !== 'exit') {
      reply(403,{error:'请从本机工作台退出'}); return true;
    }
    (async () => {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 128) { reply(413,{error:'请求过长'}); return; }
      }
      const {confirmed, pageBusy} = JSON.parse(body);
      if (typeof confirmed !== 'boolean' || typeof pageBusy !== 'boolean') {
        reply(400,{error:'退出请求无效'}); return;
      }
      if (!stopping) {
        const active = Boolean(requests || busy() || pageBusy);
        if (active && !confirmed) { reply(409,{busy:true}); return; }
        signal(active);
        stopping = true;
      }
      reply(200,{ok:true});
    })().catch(() => { if (!res.headersSent) reply(500,{error:'退出请求失败，请重试'}); });
    return true;
  };
}
