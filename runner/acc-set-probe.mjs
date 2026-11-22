// Read-only account/template/product probes; every boundary has a deadline, failures never return partial success.
import fs from 'node:fs';
import { runSetProbe } from './acc-set-probe-core.mjs';
const [kind, file, portArg] = process.argv.slice(2);
if (!['accounts', 'tpls', 'products', 'awemes'].includes(kind) || !file) { console.error('usage: acc-set-probe accounts|tpls|products|awemes <json> [port]'); process.exit(2); }
const port = Number(portArg || process.env.CL_API_PORT || 9265);
let ws, seq = 0; const pending = new Map();
const failPending = error => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); };
const watchdog = setTimeout(() => { console.error('probe-total-timeout'); process.exit(1); }, 220000);
try {
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(8000) })).json();
  const page = tabs.find(t => t.type === 'page' && /^https:\/\/cl\.mobgi\.com(?:\/|$)/.test(t.url || ''));
  if (!page) throw new Error('probe-business-page-missing');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('probe-ws-open-timeout')), 8000);
    ws.onopen = () => { clearTimeout(timer); resolve(); };
    ws.onerror = ws.onclose = () => { clearTimeout(timer); reject(new Error('probe-ws-open-failed')); };
  });
  ws.onclose = ws.onerror = () => failPending(new Error('probe-ws-closed'));
  ws.onmessage = event => { let m; try { m = JSON.parse(String(event.data)); } catch { return; } const p = pending.get(m.id); if (!p) return; clearTimeout(p.timer); pending.delete(m.id); m.error ? p.reject(new Error('probe-cdp-error')) : p.resolve(m); };
  const call = async (method, route, params) => {
    const expression = `(async()=>{
      const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),${kind === 'awemes' ? 90000 : 15000});
      try {
        const ls=JSON.parse(localStorage.getItem('login_user')||'{}'), tok=localStorage.getItem('qf_token')||'';
        const headers={'client-user':String(ls.user_id||''),'ff-request-id':String(Date.now()),'Content-Type':'application/json'};
        if(tok)headers['Qf-Access-Token']=tok;
        const r=await fetch('https://cli1.mobgi.com'+${JSON.stringify(route)},{method:${JSON.stringify(method)},headers,credentials:'include',signal:ctl.signal,body:JSON.stringify(${JSON.stringify(params)})});
        return {status:r.status,text:await r.text()};
      }catch(e){return {error:e.name==='AbortError'?'probe-fetch-timeout':'probe-fetch-failed'};}finally{clearTimeout(timer);}
    })()`;
    const id = ++seq;
    const result = await new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(new Error('probe-cdp-timeout')); }, kind === 'awemes' ? 95000 : 20000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
    if (result.result?.exceptionDetails) throw new Error('probe-page-exception');
    const value = result.result?.result?.value;
    if (!value || value.error) throw new Error(value?.error || 'probe-page-empty');
    if (!(value.status >= 200 && value.status < 300)) throw new Error('probe-http-error:' + value.status);
    return JSON.parse(String(value.text).replace(/"(product_id|advertiser_id|aweme_id)"\s*:\s*(\d{15,})/g, '"$1":"$2"'));
  };
  const result = await runSetProbe(kind, input, call);
  console.log(JSON.stringify({ ...result, port }));
} catch (error) {
  console.error(String(error.message || error)); process.exitCode = 1;
} finally {
  clearTimeout(watchdog); failPending(new Error('probe-finished')); try { ws?.close(); } catch {}
}
