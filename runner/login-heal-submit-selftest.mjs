// Execute the production loginHeal controller with a synthetic CDP endpoint, zero network/browser.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient } from './login-wait.mjs';
let source = fs.readFileSync(new URL('./login-heal.mjs', import.meta.url), 'utf8');
source = source.slice(0, source.indexOf('// ── CLI（跑手自测走本文件本体；'));
source = source.replace(/^import .*;$/gm, '').replace('export const ADAPTERS', 'const ADAPTERS').replace('export async function loginHeal', 'async function loginHeal');
source = source.replaceAll('import.meta.url', '"file:///synthetic/runner/login-heal.mjs"');
let checks = 0;
for (const canFocus of [true, false]) {
  let focused = false, submitted = false, enterCount = 0, closeCount = 0, fillCount = 0, discoveryCount = 0, readyReads = 0;
  const messages = [];
  class FakeSocket {
    constructor() { setTimeout(() => this.onopen?.(), 0); }
    send(raw) {
      const request = JSON.parse(raw); let value = null;
      if (request.method === 'Runtime.evaluate') {
        const expr = request.params.expression;
        if (expr.includes('ready:document.readyState')) { readyReads++; if(readyReads<3) { setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id:request.id,error:{message:'Inspected target navigated or closed'} }) }),0); return; } value = {ready:'complete',url:'https://gaia.zhangyue.com/'}; }
        else if (expr === '__fixtureProbe') value = submitted;
        else if (expr.includes('document.activeElement === pw')) { focused = canFocus; value = canFocus; }
        else if (expr.includes('const doFill =')) {const realFill=expr.includes('const doFill = true');if(realFill)fillCount++;else discoveryCount++;value=JSON.stringify({ok:1,filled:realFill,userField:'fixture-user',passField:'fixture-password'});}
        else if (expr.includes('const bad =')) value = 'null';
        else if (expr.includes('const sels =')) value = false;
      }
      if (request.method === 'Input.dispatchKeyEvent') { assert(focused, 'Enter must target a verified focused password field'); enterCount++; if (request.params.type === 'rawKeyDown') submitted = true; }
      setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: request.id, result: { result: { value } } }) }), 0);
    }
    close() {}
  }
  const context = vm.createContext({ LOGIN_WAIT, waitLoginRead, waitLoginPage, isNavigationTransient, URL, WebSocket: FakeSocket, fs: { readFileSync() { throw Error('no private configs'); } }, cfgName: value => value, fileURLToPath: value => value, path: {}, console: { error: (...args) => messages.push(args.join(' ')) }, setTimeout: (fn, ms) => setTimeout(fn, ms < 10000 ? 0 : ms), clearTimeout, fetch: async url => { if (url.includes('/json/close/')) closeCount++; return { ok: true, json: async () => ({ id: 'fixture-tab', webSocketDebuggerUrl: 'ws://fixture' }) }; } });
  vm.runInContext(source + '\nglobalThis.run = loginHeal;', context);
  const result = await context.run({ port: 1, platform: 'gaia', user: 'synthetic-user', pass: 'synthetic-password', probeExpr: '__fixtureProbe' });
  assert.equal(result.ok, canFocus); checks++;
  assert.equal(fillCount,1);checks++;assert(discoveryCount>=1);checks++;assert.equal(readyReads,3);checks++;
  assert.equal(enterCount, canFocus ? 2 : 0); checks++;
  if (canFocus) { assert.equal(closeCount, 1); checks++; }
  else { assert.match(result.detail, /login-submit-unavailable/); checks++; }
  assert(!messages.join('').includes('synthetic-password')); checks++;
}
console.log('login-heal-submit: ' + checks + '/' + checks + ' passed; production controller, synthetic CDP, zero platform requests');
