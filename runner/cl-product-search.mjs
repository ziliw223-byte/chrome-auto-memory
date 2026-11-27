// A keyword only narrows the list. The original product ID decides the match.
export async function findProductByKeyword(book, productId, list) {
  const prefix = Array.from(book).slice(0, 3).join('');
  const keywords = new Set([book, prefix]);
  const pageSize = 100;

  for (const keyword of keywords) {
    for (let page = 1; page <= 20; page++) {
      const rows = await list({ keyword, page, page_size: pageSize });
      if (!Array.isArray(rows)) return { product: null, filtered: false };
      const product = rows.find(row => String(row.product_id) === String(productId));
      if (product) return { product, filtered: true };
      // Some deployments ignore additional query fields. Fall back to the original scan.
      if (rows.some(row => !String(row.name || '').includes(keyword))) {
        return { product: null, filtered: false };
      }
      if (rows.length < pageSize) break;
    }
  }
  return { product: null, filtered: true };
}
