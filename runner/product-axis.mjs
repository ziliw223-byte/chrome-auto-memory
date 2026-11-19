// Position p remains stable for the lifetime of a library's ledger.
export function parseProductTable(text) {
  const seen = new Set();
  return String(text || '').split('\n').filter(line => line.trim()).map((line, i) => {
    const [seq, name, productId, status = ''] = line.replace(/\r$/, '').split('\t').map(value => value.trim());
    if (Number(seq) !== i + 1 || !name || !productId || seen.has(productId) || !['', 'active', 'inactive'].includes(status)) throw new Error('product-axis-invalid');
    seen.add(productId); return { seq: i + 1, name, productId, active: status !== 'inactive' };
  });
}
export function mergeProductTable(previousText, products) {
  const incoming = new Map();
  for (const row of products || []) {
    const id = String(row?.productId || '').trim(), name = String(row?.name || '').replace(/[\t\r\n]+/g, ' ').trim();
    if (!id || !name || incoming.has(id)) throw new Error('invalid-product-row');
    incoming.set(id, { name, productId: id, active: true });
  }
  const ordered = parseProductTable(previousText).map(old => {
    const current = incoming.get(old.productId); incoming.delete(old.productId);
    return current || { ...old, active: false };
  });
  ordered.push(...incoming.values());
  return ordered.map((row, i) => `${i + 1}\t${row.name}\t${row.productId}${row.active ? '' : '\tinactive'}`).join('\n') + '\n';
}
