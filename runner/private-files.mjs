// One classification for deployment comparisons, distribution and installer manifests.
import { fileURLToPath, pathToFileURL } from 'node:url';
import readline from 'node:readline';
export function privateFileReason(input) {
  const value = String(input || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (/(^|\/)\.\.?($|\/)/.test(value) || value.startsWith('/')) return 'unsafe-path';
  if (/(^|\/)node_modules\//.test(value)) return 'dependencies';
  if (/(^|\/)(tmp|logs|outbox)\//.test(value) || /\.log$/.test(value)) return 'runtime-output';
  if (/(^|\/)\._/.test(value) || /(^|\/)\.[^/]*profile[^/]*(\/|$)/i.test(value)) return 'browser-profile';
  if (/\.example(?:\.json)?$/.test(value) || /(^|\/)config[^/]*\.example\.json$/.test(value)) return '';
  if (/^runner\/config[^/]*\.json$/.test(value) || value === 'bridge/config.json') return 'credentials';
  if (/^runner\/(machine|account|acc-sets|l1-params)\.json$/.test(value)) return 'machine-local-config';
  if (/^runner\/(cl-combo[^/]*|cl-strategy-ledger|cl-stage4|cl-acc-(ledger|rotate)[^/]*)\.json(?:\.bak[^/]*)?$/.test(value)) return 'runtime-ledger';
  if (/^runner\/assets\/accset-lib-[^/]*\.tsv(?:\.bak[^/]*)?$/.test(value)) return 'generated-product-table';
  if (/^runner\/assets\/(?:[abc]-nb-rotate-accounts[^/]*|nb-rotate-(?:accounts|pool)[^/]*)\.json$/.test(value)) return 'private-account-pool';
  return '';
}
export const isPrivatePath = input => !!privateFileReason(input);
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const mode = process.argv[2];
  if (!['--filter', '--assert-public'].includes(mode)) throw new Error('private-files mode must be --filter or --assert-public');
  for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const reason = privateFileReason(line);
    if (mode === '--filter') { if (!reason) process.stdout.write(line + '\n'); }
    else if (reason) { process.stderr.write(`private-file:${reason}: ${line}\n`); process.exitCode = 1; }
  }
}
