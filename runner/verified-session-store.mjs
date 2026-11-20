// Machine-local verification receipts, never passwords or browser cookies.
// Restored records must still pass the caller's source-version, process and native identity gates.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { JZ_SHARED_PORT, JZ_SHARED_PROFILE, jzSessionKey } from './jz-session.mjs';

const fields = ['servedAccount', 'plat', 'slot', 'port', 'profile', 'chromePid', 'identity', 'authProof', 'authFingerprint', 'verifiedHost', 'ownerDraft', 'shared', 'sessionVersion', 'createdAt', 'mode', 'form', 'savedReferences'];
function receipt(key, value) {
  const profile = String(value?.profile || '');
  const sharedJz = value?.plat === '九州' && value.mode === 'human' && value.form === 'headed' &&
    value.shared === true && value.port === JZ_SHARED_PORT && profile === JZ_SHARED_PROFILE &&
    key === jzSessionKey(value.servedAccount);
  const testProfile = /^credtest-[\p{L}\p{N}_-]+$/u.test(profile) &&
    profile.startsWith(`credtest-${value?.plat}-${key.slice(0, 12)}-`);
  const workerProfile = value?.mode === 'automatic' && /^accworker-[\p{L}\p{N}_-]+$/u.test(profile);

  if (!/^[a-f0-9]{64}$/.test(key) || !value || !['A', 'B', 'C'].includes(value.servedAccount)
    || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535
    || !Number.isInteger(value.chromePid) || value.chromePid < 1
    || !Number.isFinite(value.createdAt) || value.createdAt <= 0
    || typeof value.plat !== 'string' || !/^[\p{L}]+$/u.test(value.plat)
    || !(sharedJz || testProfile || workerProfile)
    || !value.authProof || !value.sessionVersion) throw new Error('verified-session-receipt-invalid');
  return Object.fromEntries(fields.filter(field => value[field] !== undefined).map(field => [field, value[field]]));
}

export function readSessionReceipts(file) {
  let document;
  try { document = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw new Error('verified-session-store-unreadable'); }
  if (document.version !== 1 || !Array.isArray(document.records)) throw new Error('verified-session-store-invalid');
  const seen = new Set();
  return document.records.map(([key, value]) => {
    if (seen.has(key)) throw new Error('verified-session-store-duplicate');
    seen.add(key); return [key, receipt(key, value)];
  });
}

export function openSessionStore(file, { legacyFile } = {}) {
  // One panel owns this repository; all mutations are synchronous and write the latest collection.
  const currentBytes = () => { try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
  let previousBytes = currentBytes();
  let records = readSessionReceipts(file), migrated = false;
  if (previousBytes === null && legacyFile) {
    // This generic legacy filename was also used by older customer releases with a different schema.
    // Import only our validated receipt format; leave every other legacy file untouched.
    try { records = readSessionReceipts(legacyFile); migrated = records.length > 0; } catch {}
  }
  const rows = new Map(records);
  const flush = () => {
    if (currentBytes() !== previousBytes) throw new Error('verified-session-store-changed');
    const records = [...rows].map(([key, value]) => [key, receipt(key, value)]);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.write-' + randomUUID();
    try {
      const fd = fs.openSync(temp, 'wx', 0o600);
      const bytes = JSON.stringify({ version: 1, records });
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      fs.renameSync(temp, file); previousBytes = bytes;
    } finally { fs.rmSync(temp, { force: true }); }
  };
  const originalSet = rows.set.bind(rows), originalDelete = rows.delete.bind(rows);
  rows.set = (key, value) => {
    receipt(key, value);
    const previous = rows.get(key), existed = rows.has(key);
    originalSet(key, value);
    try { flush(); } catch (error) { if (existed) originalSet(key, previous); else originalDelete(key); throw error; }
    return rows;
  };
  rows.delete = key => {
    const previous = rows.get(key);
    if (!originalDelete(key)) return false;
    try { flush(); } catch (error) { originalSet(key, previous); throw error; }
    return true;
  };
  rows.flush = flush;
  if (migrated) flush();
  return rows;
}
