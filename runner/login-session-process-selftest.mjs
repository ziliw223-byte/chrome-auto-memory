// Synthetic process inventories only; never starts Chrome or reads credentials.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { findOwnedSessionProcess, matchOwnedSessionProcess } from './login-session-process.mjs';

let count = 0;
const check = (actual, expected, name) => { assert.equal(actual, expected, name); count++; };
const record = { profilePath: 'C:\\chrome-auto-memory\\credtest-宜阅-fixture', port: 36012 };
const row = (pid = 101, dir = record.profilePath, port = record.port, extra = '') => ({ pid, name: 'chrome.exe', commandLine: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --user-data-dir="' + dir + '" --remote-debugging-port=' + port + ' ' + extra });
check(matchOwnedSessionProcess([row()], record, 'win32'), 101, 'exact Windows principal');
check(matchOwnedSessionProcess([row(102, 'c:/CHROME-AUTO-MEMORY/credtest-宜阅-fixture')], record, 'win32'), 102, 'Windows separators and case are equivalent');
check(matchOwnedSessionProcess([row(101, record.profilePath + '-other')], record, 'win32'), null, 'profile prefix is insufficient');
check(matchOwnedSessionProcess([row(101, record.profilePath, 36013)], record, 'win32'), null, 'wrong port rejected');
check(matchOwnedSessionProcess([row(101, record.profilePath, 36012, '--type=renderer')], record, 'win32'), null, 'renderer rejected');
check(matchOwnedSessionProcess([row(), row(102)], record, 'win32'), null, 'duplicate matching principal rejected');
check(matchOwnedSessionProcess([row(101, record.profilePath, 36012, '--remote-debugging-port=36012')], record, 'win32'), null, 'duplicate port flags rejected');
check(matchOwnedSessionProcess([row(101, record.profilePath, 36012, '--user-data-dir=' + record.profilePath)], record, 'win32'), null, 'duplicate profile flags rejected');
check(matchOwnedSessionProcess([{ ...row(), name: 'not-chrome.exe' }], record, 'win32'), null, 'non-Chrome process rejected');
check(matchOwnedSessionProcess([{ ...row(), pid: 0 }], record, 'win32'), null, 'invalid PID rejected');
check(matchOwnedSessionProcess([], record, 'win32'), null, 'missing process rejected');
const spaced = { profilePath: 'C:\\fixture folder\\宜阅 session', port: 36012 };
check(matchOwnedSessionProcess([{ ...row(), commandLine: 'chrome.exe "--user-data-dir=' + spaced.profilePath + '" --remote-debugging-port=36012' }], spaced, 'win32'), 101, 'Windows quotes around entire argument');
check(matchOwnedSessionProcess([row(101, spaced.profilePath)], spaced, 'win32'), 101, 'Windows quotes around value');
const posix = { profilePath: '/home/fixture/宜阅 session', port: 36012 };
const linuxRow = { pid: 203, commandLine: '/opt/google/chrome/chrome --user-data-dir="' + posix.profilePath + '" --remote-debugging-port=36012' };
check(matchOwnedSessionProcess([linuxRow], posix, 'linux'), 203, 'POSIX exact path');
check(matchOwnedSessionProcess([{ ...linuxRow, commandLine: linuxRow.commandLine.replace('/home/fixture/', '/home/Fixture/') }], posix, 'linux'), null, 'POSIX path remains case sensitive');
const mac = { profilePath: '/Users/fixture/credtest-巨量', port: 60777 };
const macBinary = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const macFlags = ' --user-data-dir=' + mac.profilePath + ' --remote-debugging-port=' + mac.port;
const macRow = { pid: 204, commandLine: macBinary + macFlags };
check(matchOwnedSessionProcess([macRow], mac, 'darwin'), 204, 'macOS unquoted bundle executable');
check(matchOwnedSessionProcess([{ ...macRow, commandLine: '"' + macBinary + '"' + macFlags }], mac, 'darwin'), 204, 'macOS quoted bundle executable');
check(matchOwnedSessionProcess([{ ...macRow, commandLine: macBinary + ' Helper' + macFlags }], mac, 'darwin'), null, 'macOS helper executable rejected');
check(matchOwnedSessionProcess([macRow], { ...mac, port: 60778 }, 'darwin'), null, 'macOS wrong port rejected');
check(matchOwnedSessionProcess([macRow], { ...mac, profilePath: mac.profilePath + '-other' }, 'darwin'), null, 'macOS wrong profile rejected');

function fixture(payload, { code = 0, signal = null, hang = false, error = false, byteChunks = false } = {}) {
  const state = { calls: 0, killed: 0, command: null, args: null };
  state.spawnProcess = (command, args) => {
    state.calls++; state.command = command; state.args = args;
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => { state.killed++; };
    queueMicrotask(() => {
      if (error) { child.emit('error', new Error('synthetic spawn failure')); return; }
      const bytes = Buffer.from(payload);
      if (byteChunks) for (const byte of bytes) child.stdout.write(Buffer.from([byte]));
      else child.stdout.write(bytes);
      if (!hang) { child.stdout.end(); child.emit('close', code, signal); }
    });
    return child;
  };
  return state;
}
let f = fixture(JSON.stringify([row()]), { byteChunks: true });
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: f.spawnProcess }), 101, 'UTF8 Chinese path survives byte boundaries');
check(f.command, 'powershell.exe', 'Windows scanner command');
check(f.args.includes('-EncodedCommand'), true, 'PowerShell command uses encoded argument');
check(Buffer.from(f.args.at(-1), 'base64').toString('utf16le').includes('[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)'), true, 'scanner declares output encoding');
for (const [name, options] of [['nonzero', { code: 1 }], ['signal', { signal: 'SIGTERM', code: null }], ['timeout', { hang: true }], ['spawn-error', { error: true }]]) {
  f = fixture(JSON.stringify([row()]), options);
  check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: f.spawnProcess, timeoutMs: 10 }), null, name + ' cannot use partial positive output');
  if (options.hang || options.error) check(f.killed, 1, name + ' closes only scanner subprocess');
}
f = fixture('{"broken":');
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: f.spawnProcess }), null, 'malformed completed scan rejected');
f = fixture(JSON.stringify(row()));
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: f.spawnProcess }), 101, 'single JSON object inventory supported');
f = fixture(JSON.stringify([row(), row(202)]));
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: f.spawnProcess }), null, 'fresh multi-match rejected');
f = fixture('203 ' + linuxRow.commandLine + '\n');
check(await findOwnedSessionProcess(posix, { platform: 'linux', spawnProcess: f.spawnProcess }), 203, 'POSIX complete inventory parser');
check(f.command, 'ps', 'POSIX scanner command');

for (const [netstat, inventory, expected, mode] of [
  ['TCP 127.0.0.1:36012 0.0.0.0:0 LISTENING 101', [row()], 101, 'targeted'],
  ['TCP 127.0.0.1:36012 0.0.0.0:0 LISTENING 101', [row(102)], null, 'targeted'],
  ['TCP 127.0.0.1:36012 0.0.0.0:0 LISTENING 101', [row(101, record.profilePath + '-other')], null, 'targeted'],
  ['TCP 127.0.0.1:36012 127.0.0.1:51001 ESTABLISHED 101', [row()], 101, 'full-fallback'],
  ['TCP 127.0.0.1:36012 0.0.0.0:0 LISTENING 101\nTCP 0.0.0.0:36012 0.0.0.0:0 LISTENING 102', [row()], null, undefined],
]) {
  const diagnostic = {}, commands = [];
  const spawnProcess = (command, args) => {
    commands.push({command,args});
    return fixture(command === 'netstat.exe' ? netstat : JSON.stringify(inventory)).spawnProcess(command,args);
  };
  const found = await findOwnedSessionProcess(record, {platform:'win32',spawnProcess,diagnostic,preferListener:true});
  check(found, expected, 'listener-based ownership');
  check(diagnostic.scanMode, mode, 'scan mode: ' + mode);
  if (mode === 'targeted') {
    check(Buffer.from(commands[1].args.at(-1),'base64').toString('utf16le').includes('ProcessId = 101'), true, 'CIM query filters to the actual listener PID');
  }
  if (!mode) check(commands.length, 1, 'ambiguous listeners stop before scanning Chrome');
}

for (const [payload, options, reason] of [
  [JSON.stringify([row(101, record.profilePath, 36013)]), {}, 'profile-found-port-mismatch'],
  [JSON.stringify([row(101, record.profilePath + '-other')]), {}, 'port-found-profile-mismatch'],
  [JSON.stringify([row(), row(202)]), {}, 'multiple-matches'],
  [JSON.stringify([{pid:101,name:'chrome.exe',commandLine:null}]), {}, 'no-match-unreadable-processes'],
  [JSON.stringify({scanFailed:true,category:18,hresult:-1}), {}, 'windows-process-query-failed'],
  ['{"broken":', {}, 'scan-invalid-json'],
  ['[]', {hang:true}, 'scan-timeout'],
]) {
  const diagnostic = {};
  f = fixture(payload, options);
  check(await findOwnedSessionProcess(record, {platform:'win32',spawnProcess:f.spawnProcess,timeoutMs:15,diagnostic}), null, reason + ' rejects ownership');
  check(diagnostic.reason, reason, reason + ' reported');
  assert(!JSON.stringify(diagnostic).includes(record.profilePath));
}

// Two concurrent ownership requests must not share a UI cache or in-flight inventory.
const pending = [];
let calls = 0;
const freshSpawn = () => {
  calls++; const ownPid = 300 + calls;
  const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => {};
  pending.push(() => { child.stdout.end(JSON.stringify([row(ownPid)])); child.emit('close', 0, null); });
  return child;
};
const a = findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: freshSpawn });
const b = findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: freshSpawn });
check(calls, 2, 'fresh requests each spawn, including while an older scan is pending');
pending[0](); pending[1]();
check(await a, 301, 'first pending request receives only its own completed inventory');
check(await b, 302, 'second request completes independently');

let generation = 0;
const generationSpawn = (...args) => fixture(JSON.stringify([row(++generation === 1 ? 401 : 402)])).spawnProcess(...args);
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: generationSpawn }), 401, 'first fresh generation');
check(await findOwnedSessionProcess(record, { platform: 'win32', spawnProcess: generationSpawn }), 402, 'subsequent request cannot return old PID');
f = fixture('[]');
check(await findOwnedSessionProcess({ ...record, port: 0 }, { platform: 'win32', spawnProcess: f.spawnProcess }), null, 'invalid request refused');
check(f.calls, 0, 'invalid request does not launch scanner');
// Exercise the real signer body without loading any credential-dependent module.
const guardSource = fs.readFileSync(new URL('./probe-session-guard.mjs', import.meta.url), 'utf8');
const sourceDeclaration = guardSource.match(/const SOURCES=\[[^\n]+\];/)[0];
const signer = guardSource.slice(guardSource.indexOf('export function probeSessionVersion(root)'), guardSource.indexOf('export function sessionReusable')).replace('export function', 'function');
let ownershipSource = 'fixture-inventory-version-one';
const context = vm.createContext({ createHash, path, SESSION_SCHEMA: 'fixture', fs: { readFileSync: file => path.basename(file) === 'login-session-process.mjs' ? ownershipSource : 'fixture-other-source' } });
vm.runInContext(sourceDeclaration + '\n' + signer + '\nglobalThis.version=probeSessionVersion', context);
const firstVersion = context.version('/fixture');
check(context.version('/fixture'), firstVersion, 'unchanged ownership code keeps signing version');
ownershipSource = 'fixture-inventory-version-two';
check(context.version('/fixture') !== firstVersion, true, 'changing production ownership code invalidates signing version');
console.log('PASS ' + count + ' assertions; synthetic complete/fresh process scans only; no Chrome, credentials or network');
