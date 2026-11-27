import { resolveTemplate, assertTemplateStructure, supportsWholePromotionLink } from './template-binding.mjs';
// The runner's actual read-only probe logic; transport is injected for isolated regression checks.
export function responseRows(reply) {
  if (!reply || typeof reply !== 'object') throw new Error('invalid-api-response');
  if ('code' in reply && Number(reply.code) !== 0) throw new Error('api-business-error:' + String(reply.code));
  const data = reply.data && typeof reply.data === 'object' ? reply.data : reply;
  const rows = Array.isArray(data) ? data : ['list', 'rows', 'items', 'data'].map(k => data[k]).find(Array.isArray);
  if (!rows) throw new Error('api-list-shape-invalid');
  const rawTotal = data.total_count ?? data.total ?? data.page_info?.total_count ?? reply.total_count;
  const total = rawTotal == null ? null : Number(rawTotal);
  if (total != null && (!Number.isSafeInteger(total) || total < 0)) throw new Error('api-total-invalid');
  return { rows, total };
}
export async function scanPages(call, route, params = {}, { maxPages = 500, stop } = {}) {
  const all = []; let expected = null;
  for (let page = 1; page <= maxPages; page++) {
    const result = responseRows(await call('POST', route, { ...params, page, page_size: 100 }));
    if (result.total != null) {
      if (expected != null && expected !== result.total) throw new Error('pagination-total-changed');
      expected = result.total;
    }
    all.push(...result.rows);
    if (expected != null && all.length > expected) throw new Error('pagination-total-mismatch');
    const end = result.rows.length < 100 || (expected != null && all.length === expected);
    if (end) {
      if (expected != null && all.length !== expected) throw new Error('pagination-incomplete');
      return all;
    }
    if (stop?.(all)) return all;
  }
  throw new Error('pagination-limit-incomplete');
}
const accountParams = { companys: [], advertiser_type: 1, advertiser_status: 1, grant_type: '2', media_project_id: '', media_type: 'toutiao', total_count: 0, order_field: 'company', order_type: 'asc', service_ids: [], search_field: 'advertiser_id', search_keyword: '', search_type: 'like', 'Not-Reset-MediaAccount-Conn': true };
// Use groups of 50, the batch size verified against Media/Account/getList.
export async function loadL4Accounts(ids, post) {
  if (!ids.length || ids.some(id => !/^[1-9]\d*$/.test(id)) || new Set(ids).size !== ids.length)
    throw Error('媒体账户 ID 无效或重复');
  const found = new Map();
  async function search(group) {
    const reply = await post('/Media/Account/getList', { ...accountParams, page: 1, page_size: 100, search_keyword: group.join(',') });
    for (const row of responseRows(reply).rows) {
      const id = String(row.advertiser_id);
      if (!group.includes(id)) continue; // The endpoint uses a "like" filter.
      if (found.has(id)) throw Error('创量返回重复媒体账户 ID：' + id);
      if (!row.media_account_id || !row.advertiser_nick) throw Error('创量媒体账户资料不完整：' + id);
      found.set(id, row);
    }
  }
  for (let i = 0; i < ids.length; i += 50) {
    const group = ids.slice(i, i + 50);
    await search(group);
    if (group.length > 1) {
      for (const id of group.filter(id => !found.has(id))) await search([id]);
    }
  }
  const missing = ids.filter(id => !found.has(id));
  if (missing.length) throw Error('创量未返回媒体账户 ID：' + missing.join(','));
  return ids.map(id => found.get(id));
}

// A multi-advertiser search merges identical aweme IDs, so scope every fresh authorization check to one owner.
export async function verifyL4Aweme(ids, boundId, post, progress = () => {}) {
  if (!ids.length || !boundId) throw Error('广告账户或抖音号缺失');
  let first;
  for (let i = 0; i < ids.length; i += 4) {
    const group = ids.slice(i, i + 4);
    const results = await Promise.allSettled(group.map(async id => {
      const reply = await post('/Toutiao/Tools/getIesAccountSearch', {
        advertiser_ids: [String(id)], refresh_cache: 1, search_field: 'aweme_name', search_keyword: '', search_type: 'like',
      }, { timeoutMs: 90000 });
      const hit = responseRows(reply).rows.find(row => String(row.aweme_id) === boundId &&
        (row.advertiser_id == null || String(row.advertiser_id) === String(id)) &&
        (row.auth_status == null || ['AUTHRIZED', 'AUTHORIZED'].includes(row.auth_status)));
      if (!hit) throw Error('广告账户 ' + id + ' 未核验到所选抖音号 ' + boundId + ' 的有效授权，请检查投放设置');
      return hit;
    }));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    first ??= results[0].value;
    progress(i + group.length, ids.length);
  }
  return first;
}
export async function runSetProbe(kind, input, call) {
  if (kind === 'accounts') {
    if (!Array.isArray(input) || !input.length) throw new Error('pool-empty');
    const wanted = input.map(r => ({ name: String(r?.name || '').trim(), id: String(r?.id || '').trim() }));
    if (wanted.some(r => !r.name && !r.id)) throw new Error('pool-row-empty');
    const idsOnly = wanted.every(r => r.id);
    const route = '/Media/Account/getList';
    const rows = idsOnly
      ? responseRows(await call('POST', route, { ...accountParams, page: 1, page_size: 100 })).rows
      : await scanPages(call, route, accountParams);
    const byId = new Map();
    const remember = row => {
      const id = String(row.advertiser_id || '');
      if (!id) throw new Error('account-id-missing');
      if (byId.has(id) && byId.get(id).advertiser_nick !== row.advertiser_nick) throw new Error('account-identity-conflict');
      byId.set(id, row);
    };
    for (const row of rows) remember(row);
    // ID-only CID input can verify missing IDs without scanning the rest of the account catalog.
    const missingIds = [...new Set(wanted.map(r => r.id).filter(id => id && !byId.has(id)))];
    for (let i = 0; i < missingIds.length; i += 5) {
      await Promise.all(missingIds.slice(i,i+5).map(async id => {
        const matches = await scanPages(call, route, { ...accountParams, search_keyword: id }, { maxPages: 5 });
        for (const row of matches) if (String(row.advertiser_id) === id) remember(row);
      }));
    }
    const missing = [], ambiguous = [], resolved = [], renamed = [];
    for (const row of wanted) {
      const hits = row.id ? [byId.get(row.id)].filter(Boolean) : [...byId.values()].filter(a => String(a.advertiser_nick || '').trim() === row.name);
      if (!hits.length) { missing.push(row.id || row.name); continue; }
      if (hits.length > 1) { ambiguous.push({ name: row.name, candidates: hits.map(a => ({ id: String(a.advertiser_id), name: String(a.advertiser_nick || '') })) }); continue; }
      const hit = { id: String(hits[0].advertiser_id), name: String(hits[0].advertiser_nick || '').trim() };
      if (!hit.name) throw new Error('account-name-missing');
      if (row.name && row.name !== hit.name) renamed.push({ from: row.name, to: hit.name, id: hit.id });
      resolved.push(hit);
    }
    return { ok: true, kind, total: wanted.length, found: resolved.length, missing, ambiguous, resolved, renamed };
  }
  if (kind === 'awemes') {
    const bindings = {};
    await Promise.all(input.map(async id => {
      if (!/^\d{6,24}$/.test(id)) throw Error('广告账户 ID 无效');
      const rows = await scanPages(call, '/Toutiao/Tools/getIesAccountSearch', {
        advertiser_ids:[id], refresh_cache:1, search_field:'aweme_name', search_keyword:'', search_type:'like'
      });
      const names = new Map();
      for (const [index, row] of rows.entries()) {
        const location = `广告账户 ${id} 第 ${index + 1} 条`;
        const rawId = row?.aweme_id;
        if (rawId == null || (typeof rawId === 'string' && !rawId.trim())) throw Error(location + '缺少抖音号 ID');
        if (typeof rawId !== 'string' && !(Number.isSafeInteger(rawId) && rawId >= 0)) throw Error(location + '抖音号 ID 格式无效');
        const key = String(rawId);
        const name = typeof row.aweme_name === 'string' ? row.aweme_name.trim() : '';
        if (!name) throw Error(location + '抖音号昵称为空');
        if (row.advertiser_id != null && String(row.advertiser_id) !== id) throw Error(location + '抖音号所属广告账户不匹配');
        names.set(key, name);
      }
      if (!names.size) throw Error('广告账户 ' + id + ' 未查到已绑定的抖音号');
      bindings[id] = [...names].map(([id,name]) => ({id,name}));
    }));
    return {ok:true,kind,bindings};
  }
  if (kind === 'products') {
    const libId = String(input?.libId || '').trim();
    if (!/^\d{6,24}$/.test(libId)) throw new Error('lib-id-invalid');
    const rows = await scanPages(call, '/Toutiao/EbpDpa/getProductList', { product_platform_id: libId });
    const seen = new Map();
    for (const row of rows) {
      const id = String(row.product_id ?? '').trim(), name = String(row.name ?? row.product_name ?? '').trim();
      if (!id || !name) throw new Error('product-row-incomplete');
      if (seen.has(id) && seen.get(id) !== name) throw new Error('product-id-conflict');
      seen.set(id, name);
    }
    return { ok: true, kind, libId, total: seen.size, rows: [...seen].map(([productId, name]) => ({ productId, name })) };
  }
  if (kind !== 'tpls' || !Array.isArray(input) || !input.length) throw new Error('template-names-empty');
  const rows = await scanPages(call, '/Toutiao/OcBatch/strategyList');
  if (rows.some(r => !String(r.strategyName || '').trim())) throw new Error('template-row-invalid');
  const bindings = [], missing = [];
  for (const wanted of input.map(String)) {
    const selected = resolveTemplate(rows, wanted, { allowMissing: true });
    if (!selected.row) { missing.push(wanted); continue; }
    const reply = await call('POST', '/Toutiao/OcBatch/strategyDetail', { id: selected.strategyId });
    if (reply && 'code' in reply && Number(reply.code) !== 0) throw new Error('template-detail-business-error');
    const detail = reply?.data && typeof reply.data === 'object' ? reply.data : reply;
    assertTemplateStructure(detail, wanted);
    bindings.push({ requestedName: wanted, name: selected.name, strategyId: selected.strategyId, route: 'zy', ...(supportsWholePromotionLink(detail.configAreaData.nativeAnchor) && { wholePromotionLink: true }) });
  }
  return { ok: true, kind, scanned: rows.length, total: rows.length, missing, bindings };
}
