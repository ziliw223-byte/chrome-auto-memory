import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountArchiveStatus, apCheck } from './account-params.mjs';
import { accSetsArchiveStatus } from './acc-sets.mjs';
import { loadMachine, PROJECT_ROOT } from './machine.mjs';

export function checkLocalAccountArchives({ requireMachine = false, machine = loadMachine(), inspectRegistry = true } = {}) {
  const account = accountArchiveStatus();
  const machineStatus = machine.error ? 'invalid' : machine.machine ? 'ok' : 'missing';
  const issues = [];
  if (machineStatus === 'invalid' || (machineStatus === 'missing' && (requireMachine || account !== 'missing'))) {
    issues.push({ file: 'machine.json', status: machineStatus });
  }
  if (account !== 'ok' && (account !== 'missing' || machine.machine?.customer)) {
    issues.push({ file: 'account.json', status: account });
  }
  const localL1 = path.join(PROJECT_ROOT, 'runner', 'l1-params.json');
  let legacy = false;
  if (account === 'missing' && machineStatus === 'ok' && !machine.machine.customer) {
    try {
      const { platforms } = JSON.parse(fs.readFileSync(localL1, 'utf8').replace(/^\uFEFF/, ''));
      legacy = machine.machine.accounts.every(acc => Object.values(platforms).some(platform => Object.hasOwn(platform ?? {}, acc)));
    } catch { /* The legacy archive could not be verified. */ }
  }
  if (requireMachine && account === 'missing' && !legacy && !issues.some(issue => issue.file === 'account.json')) {
    issues.push({ file: 'account.json', status: 'missing' });
  }
  const archives = { 'machine.json': machineStatus, 'account.json': account };
  if (inspectRegistry) {
    const registry = accSetsArchiveStatus();
    archives['acc-sets.json'] = registry;
    if (registry !== 'ok' && registry !== 'missing') issues.push({ file: 'acc-sets.json', status: registry });
  }
  return {
    ok: issues.length === 0,
    archives,
    legacy,
    issues,
    missingAccountFields: apCheck().missing,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = checkLocalAccountArchives({ requireMachine: true });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
