// Machine-local verification receipts, never passwords or browser cookies.
// Restored records must still pass the caller's source-version, process and native identity gates.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const fields = ['servedAccount', 'plat', 'slot', 'port', 'profile', 'chromePid', 'identity', 'authProof', 'authFingerprint', 'verifiedHost', 'ownerDraft', 'shared', 'sessionVersion', 'createdAt', 'mode', 'form', 'savedReferences'];
function receipt(key, value) {
  if (!/^[a-f0-9]{64}$/.test(key) || !value || !['A', 'B', 'C'].includes(value.servedAccount)
    || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535
    || !Number.isInteger(value.chromePid) || value.chromePid < 1
    || !Number.isFinite(value.createdAt) || value.createdAt <= 0
    || typeof value.plat !== 'string' || !/^[\p{L}]+$/u.test(value.plat)
    || !(String(value.profile || '').startsWith(`credtest-${value.plat}-${key.slice(0, 12)}-`) || value.mode === 'automatic' && /^accworker-[\p{L}\p{N}_-]+$/u.test(value.profile))
    || !/^(?:credtest|accworker)-[\p{L}\p{N}_-]+$/u.test(value.profile)
    || !value.authProof || !value.sessionVersion) throw new Error('verified-session-receipt-invalid');
  return Object.fromEntries(fields.filter(field => value[field] !== undefined).map(field => [field, value[field]]));
}

function readBytes(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('verified-session-store-unreadable');
  }
}

function parseReceipts(bytes, rejected = new Map(), recoverInvalid = false) {
  if (bytes === null) return [];
  let document;
  try { document = JSON.parse(bytes); }
  catch { throw new Error('verified-session-store-unreadable'); }
  if (document?.version !== 1 || !Array.isArray(document.records)
    || (document.rejectedRecords !== undefined && !Array.isArray(document.rejectedRecords))) {
    throw new Error('verified-session-store-invalid');
  }
  const seen = new Set(), records = [];
  const checkEntry = entry => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') throw new Error('verified-session-store-invalid');
    const [key] = entry;
    if (seen.has(key)) throw new Error('verified-session-store-duplicate');
    seen.add(key);
  };
  for (const entry of document.records) {
    checkEntry(entry);
    const [key, value] = entry;
    try { records.push([key, receipt(key, value)]); }
    catch (error) {
      if (!recoverInvalid || error.message !== 'verified-session-receipt-invalid') throw error;
      rejected.set(key, value);
    }
  }
  for (const entry of document.rejectedRecords ?? []) {
    checkEntry(entry);
    rejected.set(...entry);
  }
  return records;
}

export function readSessionReceipts(file) {
  return parseReceipts(readBytes(file));
}

export function openSessionStore(file, { legacyFile, onRejected } = {}) {
  // Restore and compare writes against the same snapshot.
  let previousBytes = readBytes(file);
  const rejected = new Map();
  let records = parseReceipts(previousBytes, rejected, typeof onRejected === 'function'), migrated = false;
  if (rejected.size) onRejected?.(rejected.size);
  if (previousBytes === null && legacyFile) {
    // This generic legacy filename was also used by older customer releases with a different schema.
    // Import only our validated receipt format; leave every other legacy file untouched.
    try { records = readSessionReceipts(legacyFile); migrated = records.length > 0; } catch {}
  }
  const rows = new Map(records);
  const flush = () => {
    if (readBytes(file) !== previousBytes) throw new Error('verified-session-store-changed');
    const records = [...rows].map(([key, value]) => [key, receipt(key, value)]);
    // Keep rejected data outside the active collection read by Chrome GC.
    const rejectedRecords = [...rejected].filter(([key]) => !rows.has(key));
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.write-' + randomUUID();
    try {
      const fd = fs.openSync(temp, 'wx', 0o600);
      const document = { version: 1, records };
      if (rejectedRecords.length) document.rejectedRecords = rejectedRecords;
      const bytes = JSON.stringify(document);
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
    rejected.delete(key);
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
