// Explicitly owned test instances only. No global Chrome scan and no automatic stray deletion.
import fs from 'node:fs';
import { MANAGED_PORTS } from './account.mjs';
const protectedPorts = new Set([...MANAGED_PORTS.map(Number), 19223, 19224, 19225, 19226, 19227, 19228, 9251]);
export async function purgeStrays({ owned = [], owner = '', dry = false, active = new Set() } = {}) {
  const result = { killed: 0, denied: 0, skipped: 0, strays: [], dry };
  for (const item of owned) {
    if (!owner || item.owner !== owner || !Number.isInteger(item.pid) || !Number.isInteger(item.port) || protectedPorts.has(item.port) || !/^credtest-[\p{L}\p{N}_-]+$/u.test(item.profile || '') || active.has(item.profile)) { result.skipped++; continue; }
    let args;
    try { args = fs.readFileSync(`/proc/${item.pid}/cmdline`, 'utf8').split('\0'); } catch { result.skipped++; continue; }
    if (!args.some(a => a === '--remote-debugging-port=' + item.port) || !args.some(a => a.startsWith('--user-data-dir=') && a.split(/[\\/]/).pop() === item.profile) || args.some(a => a.startsWith('--type='))) { result.skipped++; continue; }
    result.strays.push({ pid: item.pid, port: item.port, profile: item.profile });
    if (dry) continue;
    try {
      process.kill(item.pid, 'SIGTERM');
      let alive = true;
      for (let n = 0; n < 20 && alive; n++) { await new Promise(r => setTimeout(r, 100)); try { process.kill(item.pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; } }
      if (alive) result.denied++; else result.killed++;
    } catch { result.denied++; }
  }
  return result;
}
if (process.argv[1] && /port-purge\.mjs$/.test(process.argv[1])) {
  // CLI deliberately has no implicit ownership source. Inventory and cleanup belong to the operation owner.
  console.log(JSON.stringify(await purgeStrays({ dry: process.argv.includes('--dry') })));
}
