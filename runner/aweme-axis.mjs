// Identity is the platform ID. Nicknames are display labels and can collide or change.
export function eligibleAwemes(bindings, advertisers) {
  const lists = advertisers.map(id => bindings?.[id]);
  if (!lists.length || lists.some(list => !Array.isArray(list))) return [];
  const others = lists.slice(1).map(list => new Set(list.map(row => row.id)));
  return lists[0].filter(row => others.every(ids => ids.has(row.id)))
    .slice().sort((a,b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
}

export const MIN_WECHAT_AWEMES = 6;

export function checkedWechatAwemeIds(selection, bindings, advertisers) {
  const candidates = new Set(eligibleAwemes(bindings, advertisers).map(row => row.id));
  if (!Array.isArray(selection) || selection.length < MIN_WECHAT_AWEMES ||
      new Set(selection).size !== selection.length || selection.some(id => !candidates.has(id))) {
    throw Error('微链路 CID 须选择至少 ' + MIN_WECHAT_AWEMES + ' 个所有媒体账户共同授权的抖音号');
  }
  return new Set(selection);
}

export function boundSlots(products, axis, ledger, skipConflict = () => false) {
  const used = new Map();
  for (const key of Object.keys(ledger.books)) {
    const record = ledger.books[key];
    if ((record.axisEpoch || 0) !== (ledger.axisEpoch || 0)) continue;
    let id = record.awemeId;
    if (!id) {
      const hits = axis.filter(row => row.name === record.douyin);
      if (hits.length !== 1) throw Error('历史抖音号无法唯一对应，请核对原组合账');
      id = hits[0].id;
    }
    if (!used.has(record.productId)) used.set(record.productId, new Set());
    used.get(record.productId).add(id);
  }
  const template = ledger.templateSlot || {productId:products[0]?.productId, awemeId:axis[0]?.id};
  let next = null, remaining = 0;
  for (const [p, product] of products.entries()) {
    if (product.active === false) continue;
    for (const [d, row] of axis.entries()) {
      if (product.productId === template.productId && row.id === template.awemeId) continue;
      if (used.get(product.productId)?.has(row.id)) continue;
      const slot = {p:p+1,d:d+1,productId:product.productId,productName:product.name,douyin:row.name,awemeId:row.id};
      if (skipConflict(slot)) continue;
      next ||= slot;
      remaining++;
    }
  }
  return { next, remaining, template };
}
