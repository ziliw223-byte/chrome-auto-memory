// No scan: exact draft ownership, synchronous closing reservation, bounded close and verified exit.
const bounded = (work, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('cleanup-timeout')), ms);
  Promise.resolve(work).then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
});
export async function cleanupOwnedSessions({ owner, candidates, sessions, active, busyPlatforms, inUse, verify = async () => true, close, alive, remove, timeoutMs = 8000 }) {
  const result = { closed: 0, skipped: 0, failed: 0, complete: true };
  for (const [key, record] of candidates) {
    if (![record.profile].some(value => /^credtest-[\p{L}\p{N}_-]+$/u.test(value || '')) || [19223,19224,19225,19226,19227,19228,9251].includes(Number(record.port)) || !owner || record.ownerDraft !== owner || record.shared || record.savedReferences?.length || record.closing || sessions.get(key) !== record || active.has(record.profile) || busyPlatforms.has(record.plat) || (inUse.get(key) || 0) > 0) { result.skipped++; continue; }
    record.closing = true; busyPlatforms.add(record.plat);
    let settled = false;
    const work = (async () => {
      if (sessions.get(key) !== record || record.ownerDraft !== owner) throw new Error('cleanup-owner-changed');
      if (!(await verify(record))) throw new Error('cleanup-process-owner-changed');
      await close(record.port);
      if (await alive(record.port)) throw new Error('cleanup-still-alive');
      if (sessions.get(key) !== record) throw new Error('cleanup-record-changed');
      if (await remove(record.profile) === false) throw new Error('cleanup-profile-remove-failed');
      sessions.delete(key);
    })();
    const release = () => { settled = true; record.closing = false; busyPlatforms.delete(record.plat); };
    work.then(release, release);
    try { await bounded(work, timeoutMs); result.closed++; }
    catch { result.failed++; }
    // A timed-out close keeps its closing reservation until the underlying close actually settles.
    if (settled) record.closing = false;
  }
  result.complete = result.failed === 0; return result;
}
