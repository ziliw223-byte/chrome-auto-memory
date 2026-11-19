// Exercise the actual distribution script with synthetic private files only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { isPrivatePath } from './private-files.mjs';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'account-pool-dist-'));
let checks = 0;
try {
  for (const name of ['runner/panel/web', 'runner/assets', 'memories', 'bridge', 'docs']) fs.mkdirSync(path.join(root, name), { recursive: true });
  for (const file of ['pack-dist.sh', 'sync-manifest.sh', 'private-files.mjs']) fs.copyFileSync(new URL(file, import.meta.url), path.join(root, 'runner', file));
  for (const file of ['runner/config-fixture.json', 'runner/acc-sets.json', 'runner/cl-combo-accset-a-bid-2.json', 'runner/assets/accset-lib-a-bid-2.tsv']) fs.writeFileSync(path.join(root, file), 'fixture-only-private-sentinel');
  fs.writeFileSync(path.join(root, 'runner/machine.example.json'), '{}'); fs.writeFileSync(path.join(root, 'runner/panel/l4.html'), '<html>fixture public page</html>');
  const environment = { ...process.env, NODE_BIN: process.execPath, PATH: '/usr/bin:/bin' };
  assert(!environment.PATH.split(path.delimiter).includes(path.dirname(process.execPath)), 'fixture runtime directory must be absent from child PATH'); checks++;
  const invalidOutput = path.join(root, 'invalid-out');
  const invalid = spawnSync('/bin/bash', ['runner/pack-dist.sh', invalidOutput], { cwd: root, encoding: 'utf8', env: { ...environment, NODE_BIN: path.join(root, 'absent-node') } });
  assert.notEqual(invalid.status, 0); assert.match(invalid.stderr, /Node 运行时不可用/); checks++;
  assert(!fs.existsSync(invalidOutput), 'invalid explicit runtime cannot fall back or create a package'); checks++;
  const packaged = spawnSync('/bin/bash', ['runner/pack-dist.sh', path.join(root, 'out')], { cwd: root, encoding: 'utf8', env: environment });
  assert.equal(packaged.status, 0, packaged.stderr); checks++;
  const archive = fs.readdirSync(path.join(root, 'out')).find(name => name.endsWith('.tar.gz')); assert(archive); checks++;
  const listing = spawnSync('tar', ['-tzf', path.join(root, 'out', archive)], { encoding: 'utf8' }); assert.equal(listing.status, 0); checks++;
  const files = listing.stdout.split('\n').filter(line => line && !line.endsWith('/')).map(line => line.split('/').slice(1).join('/'));
  assert(files.includes('runner/machine.example.json')); assert(files.includes('runner/panel/l4.html')); checks++;
  assert(!files.some(isPrivatePath)); checks++;
  for (const file of ['runner/acc-sets.json', 'runner/cl-combo-accset-a-bid-2.json', 'runner/config-fixture.json']) assert(!files.includes(file)); checks++;
  console.log(`account-pool-dist: ${checks}/${checks} passed; actual pack/tar, synthetic data only, zero private files distributed`);
} finally { fs.rmSync(root, { recursive: true, force: true }); }
