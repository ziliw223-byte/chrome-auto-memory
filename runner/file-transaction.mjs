// Recoverable local multi-file commit. Journals and before-images may contain secrets: 0700/0600.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const write = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const fd = fs.openSync(file, 'wx', 0o600); try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };
export function recoverTransaction(journal, { fault = () => {} } = {}) {
  if (!fs.existsSync(journal)) return false;
  const record = JSON.parse(fs.readFileSync(journal, 'utf8'));
  if (!Array.isArray(record.files) || !['prepared', 'committed'].includes(record.state)) throw new Error('transaction-journal-invalid');
  if (record.state === 'prepared') {
    for (const f of record.files) {
      if (f.existed && !fs.existsSync(f.before)) throw new Error('transaction-before-image-missing');
    }
    for (const f of record.files) {
      fault('recover', f.target);
      if (f.existed) { const tmp = f.target + '.recover-' + randomUUID(); write(tmp, fs.readFileSync(f.before)); fs.renameSync(tmp, f.target); }
      else fs.rmSync(f.target, { force: true });
    }
  }
  try { fs.rmSync(record.work, { recursive: true, force: true }); fs.rmSync(journal); }
  catch (error) { if (record.state === 'committed') return { committed: true, cleanupPending: true }; throw error; }
  return true;
}
export function commitFiles(changes, { journal, fault = () => {} } = {}) {
  if (!journal) throw new Error('transaction-journal-required');
  recoverTransaction(journal);
  if (fs.existsSync(journal)) throw new Error('transaction-finalize-pending');
  const work = journal + '.work-' + randomUUID();
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  const record = { state: 'prepared', work, files: [] };
  let prepared = false, committed = false;
  try {
    for (const [i, change] of changes.entries()) {
      const existed = fs.existsSync(change.target), before = path.join(work, i + '.before'), after = path.join(work, i + '.after');
      if (existed) write(before, fs.readFileSync(change.target));
      if (change.bytes !== null) write(after, change.bytes);
      record.files.push({ target: path.resolve(change.target), existed, before, after, remove: change.bytes === null });
      fault('prepare', change.target);
    }
    write(journal, JSON.stringify(record)); prepared = true;
    for (const f of record.files) {
      fault('commit', f.target);
      if (f.remove) fs.rmSync(f.target, { force: true });
      else { fs.mkdirSync(path.dirname(f.target), { recursive: true }); fs.renameSync(f.after, f.target); }
    }
    record.state = 'committed';
    const done = journal + '.done-' + randomUUID(); write(done, JSON.stringify(record)); fs.renameSync(done, journal);
    committed = true; fault('finalize', journal);
    const recovery = recoverTransaction(journal);
    return { committed: true, cleanupPending: !!recovery?.cleanupPending };
  } catch (e) {
    if (committed) return { committed: true, cleanupPending: true };
    if (prepared) { try { recoverTransaction(journal); } catch (rollback) { throw new Error(`transaction-rollback-failed: ${rollback.message}`, { cause: e }); } }
    else fs.rmSync(work, { recursive: true, force: true });
    throw e;
  }
}
