// Cross-process leases. A live process is never evicted by age; damaged owners fail closed.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const DEFAULT_DIR = fileURLToPath(new URL('./tmp/operation-leases/', import.meta.url));
const own = new Map();
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } }
function startOf(pid) { try { return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19]; } catch { return null; } }
function windowsStartOf(pid) {
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$p=Get-Process -Id ${pid} -ErrorAction Stop; ([DateTimeOffset]($p.StartTime)).ToUnixTimeMilliseconds()`],
    {encoding:'utf8',timeout:3000,windowsHide:true,stdio:['ignore','pipe','ignore']});
    const start = Number(output.trim());
    return Number.isSafeInteger(start) && start > 0 ? start : null;
  } catch { return null; }
}
function ownerActive(owner) {
  if (!alive(owner.pid)) return false;
  if (process.platform === 'win32') {
    // Older Windows releases have no /proc start stamp. A process born after the lease cannot own it.
    if (owner.pid === process.pid) return own.has(owner.token) || !(Number.isFinite(owner.at) && owner.at < processStartedAt);
    if (!Number.isFinite(owner.at) || owner.at <= 0) return true;
    const start = windowsStartOf(owner.pid);
    return start == null || start <= owner.at;
  }
  const start = startOf(owner.pid);
  return !owner.start || !start || owner.start === start;
}
const processStartedAt = Math.floor(Date.now() - process.uptime() * 1000);
const location = (key, dir) => path.join(dir, encodeURIComponent(String(key)) + '.lock');
function readOwner(lock) { try { const o = JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8')); return Number.isInteger(o.pid) && o.pid > 0 && typeof o.token === 'string' ? o : null; } catch { return null; } }
export function leaseActive(key, { dir = DEFAULT_DIR } = {}) {
  const lock = location(key, dir);
  if (!fs.existsSync(lock)) return false;
  const o = readOwner(lock);
  if (!o) return true;
  return ownerActive(o);
}
export function leasePrefixActive(prefix, { dir = DEFAULT_DIR } = {}) {
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).filter(name => name.endsWith('.lock')).some(name => { const key = decodeURIComponent(name.slice(0, -5)); return key.startsWith(prefix) && leaseActive(key, { dir }); });
}
export function acquireLease(key, { dir = DEFAULT_DIR, purpose = '', onBlocked } = {}) {
  const blocked = (reason, owner = null, error = null) => {
    try {
      onBlocked?.({
        key, reason, errorCode: error?.code || null,
        requesterPid: process.pid, ownerPid: owner?.pid ?? null,
        ownerIsRequester: owner ? owner.pid === process.pid : null,
        ownerAt: Number.isFinite(owner?.at) ? owner.at : null,
        ownerAlive: owner ? alive(owner.pid) : null,
      });
    } catch { /* Diagnostic failures must not affect lease acquisition. */ }
    return null;
  };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = location(key, dir);
  for (let attempt = 0; attempt < 2; attempt++) {
    try { fs.mkdirSync(lock, { mode: 0o700 }); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const reaper = lock + '.reaping';
      try { fs.mkdirSync(reaper, { mode: 0o700 }); } catch (error) { return blocked('reaper-create-failed', onBlocked ? readOwner(lock) : null, error); }
      try {
        // Re-read only after owning the reaper: another reaper cannot rename a live successor.
        const o = readOwner(lock);
        if (!o) return blocked('owner-missing-or-invalid');
        if (ownerActive(o)) return blocked('owner-active-or-unverified', o);
        try { fs.renameSync(lock, lock + '.dead-' + randomUUID()); } catch (error) { return blocked('stale-lock-rename-failed', o, error); }
      } finally { fs.rmSync(reaper, { recursive: true, force: true }); }
      continue;
    }
    const lease = { key: String(key), dir, lock, pid: process.pid, start: startOf(process.pid), token: randomUUID(), purpose, at: Date.now() };
    try { fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify(lease), { mode: 0o600, flag: 'wx' }); }
    catch (e) { fs.rmSync(lock, { recursive: true, force: true }); throw e; }
    own.set(lease.token, lease);
    return lease;
  }
  return blocked('acquire-attempts-exhausted', onBlocked ? readOwner(lock) : null);
}
export function ownsLease(lease) { return !!lease && readOwner(lease.lock)?.token === lease.token && lease.pid === process.pid; }
export function releaseLease(lease) {
  if (!ownsLease(lease)) return false;
  fs.rmSync(lease.lock, { recursive: true }); own.delete(lease.token); return true;
}
export function acquireLeases(keys, options = {}) {
  const leases = [];
  try {
    for (const key of [...new Set(keys.map(String))].sort()) {
      const lease = acquireLease(key, options);
      if (!lease) { leases.reverse().forEach(releaseLease); return null; }
      leases.push(lease);
    }
    return leases;
  } catch (error) { leases.reverse().forEach(releaseLease); throw error; }
}
process.on('exit', () => { for (const lease of own.values()) { try { releaseLease(lease); } catch {} } });
