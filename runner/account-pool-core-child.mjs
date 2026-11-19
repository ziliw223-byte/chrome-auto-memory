// Only the isolated account-pool regression launches this helper.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = path.resolve(process.argv[2] || '');
if (!dir.startsWith(path.join(os.tmpdir(), 'account-pool-core-')) || !fs.existsSync(path.join(dir, 'fixture-only'))) throw new Error('fixture-directory-required');
process.env.AP_FILE = path.join(dir, 'absent-account.json');
process.env.ACC_SETS_FILE = path.join(dir, 'registry.json');
const { materializeSetPool } = await import('./acc-set-pool.mjs');
const entry = JSON.parse(fs.readFileSync(path.join(dir, 'entry-fixture.json'), 'utf8'));
const files = materializeSetPool(entry, { dir });
process.env.CL_ACC_POOL = files.pool; process.env.CL_ACC_LEDGER = files.ledger;
const { claim } = await import('./cl-acc-rotate.mjs');
const got = claim('fixture-child-' + process.pid, entry.acc, entry.id);
if (!got) throw new Error('fixture-pool-exhausted');
console.log(JSON.stringify({ pool: files.pool, ledger: files.ledger, id: got.id }));
