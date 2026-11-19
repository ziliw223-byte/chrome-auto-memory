// Exercise the actual panel controller with inert children; never execute a platform runner.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const panelFile = fileURLToPath(new URL('./panel/panel.mjs', import.meta.url));
const source = fs.readFileSync(panelFile, 'utf8');
const start = source.indexOf('function handleRun(');
const end = source.indexOf('// ═══════════════════ L1 三参数真源', start);
assert(start > 0 && end > start);
let checks = 0;
const check = fn => { fn(); checks++; };
async function run(mode, preserveOther = false) {
  const req = new EventEmitter(), events = [], children = [];
  let ended = 0, heads = 0, notify;
  const finished = new Promise(resolve => { notify = resolve; });
  const res = { writableEnded: false, destroyed: false, writeHead() { heads++; }, write(bytes) { events.push(JSON.parse(bytes)); return true; }, end() { ended++; this.writableEnded = true; notify(); } };
  const other = { fixture: true };
  const box = { path, PROJECT_ROOT: '/fixture', fs: { existsSync: () => true }, WHITELIST: new Set(['runner/fixture.mjs']), safeArgv: () => [], safeEnv: () => ({}), send() { throw Error('unexpected terminal response'); }, current: null, live: new Set(), process: { execPath: '/fixture/node', env: {} } };
  box.spawn = () => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); children.push(child);
    queueMicrotask(() => {
      if (preserveOther) box.current = other;
      if (mode === 'spawn-error') { child.emit('error', new Error('fixture-spawn-error')); child.emit('close', -2); }
      else if (mode === 'timeout-close') child.emit('close', null, 'SIGKILL');
      else child.emit('close', mode === 'nonzero' ? 2 : 0);
    });
    return child;
  };
  vm.createContext(box); vm.runInContext(source.slice(start, end), box);
  box.handleRun(req, res); req.emit('data', JSON.stringify({ jobs: [{ script: 'runner/fixture.mjs' }] })); req.emit('end');
  await finished; await new Promise(setImmediate);
  check(() => assert.equal(heads, 1)); check(() => assert.equal(ended, 1));
  check(() => assert.equal(children.length, 1)); check(() => assert.equal(box.live.size, 0));
  check(() => assert.equal(box.current, preserveOther ? other : null));
  check(() => assert.equal(events.filter(event => event.type === 'done').length, 1));
  check(() => assert(!events.some(event => String(event.data).includes('服务异常'))));
  if (mode === 'zero') check(() => assert.equal(events.filter(event => event.type === 'ok').length, 1));
  else check(() => assert(events.some(event => event.type === 'error' && String(event.data).includes('退出码 ' + (mode === 'nonzero' ? '2' : '-1')))));
}
for (const mode of ['zero', 'nonzero', 'spawn-error', 'timeout-close']) await run(mode);
await run('zero', true);
console.log('panel-run-cleanup: ' + checks + '/' + checks + ' passed; actual controller, inert children, zero platform requests');
