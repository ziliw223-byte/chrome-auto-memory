import assert from 'node:assert/strict';
import http from 'node:http';
import {desktopExitHandler} from './panel/desktop-exit.mjs';

// Exercise the real HTTP handler with a fake launcher. No Panel, Chrome or platform tasks.
async function scenario(initialBusy, action) {
  let busy = initialBusy, calls = [], handler, finishRequest;
  const server = http.createServer((req,res) => {
    const url = new URL(req.url, 'http://localhost');
    if (handler(req,res,url)) return;
    if (url.pathname === '/work') {finishRequest = () => res.end();return;}
    res.end();
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const port = server.address().port, origin = 'http://127.0.0.1:' + port;
  handler = desktopExitHandler(port, () => busy, active => calls.push(active));
  const post = (confirmed=false,pageBusy=false,headers={}) => fetch(origin+'/api/desktop-exit',{
    method:'POST',headers:{origin,'Content-Type':'application/json','X-Workbench-Action':'exit',...headers},
    body:JSON.stringify({confirmed,pageBusy})
  });
  try {
    assert.equal((await fetch(origin+'/api/desktop-exit')).status,403);
    assert.equal((await post(false,false,{origin:'https://outside.invalid'})).status,403);
    assert.equal((await post(false,false,{'X-Workbench-Action':''})).status,403);
    assert.deepEqual(calls,[]);
    if (action === 'cancel') {
      assert.equal((await post()).status,409);
      assert.deepEqual(calls,[]);
      busy = false;
    }
    if (action === 'confirm') {
      assert.equal((await post()).status,409);
      assert.deepEqual(calls,[]);
    }
    if (action === 'page') {
      assert.equal((await post(false,true)).status,409);
      assert.deepEqual(calls,[]);
    }
    if (action === 'inflight') {
      const work = fetch(origin+'/work',{method:'POST'});
      while (!finishRequest) await new Promise(resolve=>setTimeout(resolve,1));
      assert.equal((await post()).status,409);
      finishRequest();
      await work;
    }
    assert.equal((await post(action==='confirm')).status,200);
    assert.deepEqual(calls,[action==='confirm']);
    assert.equal((await fetch(origin+'/ordinary')).status,503);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
}
for (const action of ['idle','confirm','cancel','page','inflight']) {
  await scenario(['confirm','cancel'].includes(action),action);
}
console.log('desktop-exit: idle, busy, cancellation, in-flight work and local-origin checks passed');
