import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const DEFAULT_DIR = fileURLToPath(new URL('./tmp/', import.meta.url));
export function setPoolPaths(entry, { dir = DEFAULT_DIR, allowLegacy = false } = {}) {
  if (!/^[ABC]$/.test(String(entry?.acc)) || !/^(?:(?:bid|nbid)-\d+|flow-[a-f0-9]{32})$/.test(String(entry?.id))) throw new Error('pool-set-identity-invalid');
  if (!Array.isArray(entry.pool) || !entry.pool.length) throw new Error('pool-set-empty');
  const ids = new Set();
  const pool = entry.pool.map(row => {
    const id = String(row?.id || '').trim(), name = String(row?.name || '').trim();
    if (!id || !name || ids.has(id)) throw new Error('pool-set-row-invalid');
    ids.add(id); return { id, name };
  });
  const bytes = JSON.stringify(pool), digest = createHash('sha256').update(bytes).digest('hex');
  const domain = `${entry.acc.toLowerCase()}-${/^flow-[a-f0-9]{32}$/.test(entry.axisId) ? entry.axisId : entry.id}`;
  const ledger = path.join(dir, `cl-acc-ledger-${domain}.json`);
  const oldLedger = path.join(dir, `cl-acc-ledger-${entry.id}.json`);
  if (!allowLegacy && fs.existsSync(oldLedger)) throw new Error('legacy-pool-ledger-migration-required: ' + path.basename(oldLedger));
  return { pool: path.join(dir, `acc-set-pool-${domain}-${digest}.json`), ledger, digest, bytes };
}
export function materializeSetPool(entry, options) {
  const resolved = setPoolPaths(entry, options);
  fs.mkdirSync(path.dirname(resolved.pool), { recursive: true, mode: 0o700 });
  try {
    const existing = fs.readFileSync(resolved.pool, 'utf8');
    if (existing !== resolved.bytes) throw new Error('immutable-pool-content-conflict');
    return resolved;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = resolved.pool + '.' + process.pid + '-' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, resolved.bytes, { mode: 0o600, flag: 'wx' });
    // Hard-link publishes exactly once. An identical concurrent publisher is harmless.
    try { fs.linkSync(temporary, resolved.pool); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (fs.readFileSync(resolved.pool, 'utf8') !== resolved.bytes) throw new Error('immutable-pool-content-conflict');
  } finally { fs.rmSync(temporary, { force: true }); }
  return resolved;
}
