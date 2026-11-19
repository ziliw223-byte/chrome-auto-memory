// Stable across pool labels; distinct across machine account domains and registry IDs.
export function setStrategyVariant(entry) {
  if (!entry || entry.builtin) return '';
  if (!/^[ABC]$/.test(String(entry.acc)) || !/^(bid|nbid)-\d+$/.test(String(entry.id))) throw new Error('strategy-set-identity-invalid');
  if (!String(entry.name || '').trim()) throw new Error('strategy-set-name-missing');
  return `${entry.name}[${entry.acc}-${entry.id}]`;
}
