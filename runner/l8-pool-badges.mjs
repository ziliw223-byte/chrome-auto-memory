import {followMaterialBook, followPlatform, followPlatforms} from './panel/l8-material-title.mjs';

export function poolBadges(rows, account, tiers, facts) {
  const books = new Map();
  for (const row of rows) {
    const platformName = followPlatform(row.剧集);
    const platform = followPlatforms[platformName];
    const book = followMaterialBook(row.素材名称, row.剧集, platformName);
    if (!platform || !book) continue;
    const key = JSON.stringify([platform, book]);
    if (!books.has(key)) books.set(key, {platform, book, materials: []});
    books.get(key).materials.push(row);
  }
  const result = [];
  for (const {platform, book, materials} of books.values()) {
    const history = facts(platform, book);
    if (!history.length) continue;
    for (const tier of tiers) {
      if (!/^bid-[1-9]\d*$/.test(tier.id)) continue;
      const pool = tier.pool || [];
      const members = [];
      for (const {id, name} of pool) {
        const prior = history.filter(f => !f.unknown && f.ids.includes(String(id)));
        const confirmed = prior.filter(f => f.accepted && !f.unverifiedSubset);
        if (!confirmed.length) continue;
        const pending = prior.some(f => !f.accepted || f.unverifiedSubset) ||
          history.some(f => f.unknown && !f.disjoint.includes(String(id)));
        const fresh = pending ? [] : materials.filter(row => {
          const material = String(row.素材名称 || '').trim();
          const record = String(row.素材id ?? '').trim().replace(/^(?:--?|—)$/u,'');
          return !confirmed.some(f => f.names.includes(material) || (record && f.recordIds?.includes(record)));
        }).map(row => row.素材名称);
        members.push({id:String(id), name, appended:confirmed.some(f => f.append), fresh:[...new Set(fresh)]});
      }
      if (members.length) result.push({account, tier:tier.id, platform, book, total:pool.length, members});
    }
  }
  return result;
}
