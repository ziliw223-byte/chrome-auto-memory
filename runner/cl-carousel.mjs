// 创意云「第三方 → 图文素材」与智擎「本地素材」共享 Carousel/list。
export function materialNameMatches(entry, name) {
  if (entry?.material_type !== 'carousel') return entry?.material_name === name;
  return typeof entry.material_name === 'string' && typeof name === 'string' &&
    entry.material_name.replace(/\p{Zs}/gu, ' ') === name.replace(/\p{Zs}/gu, ' ');
}

export async function carouselLookup(post, name, { search = false, id, follow } = {}) {
  if (!name?.trim()) throw new Error('图文素材名为空');
  // 平台按原字符过滤。用最长无空格片段召回，再逐字核对完整名称。
  const keyword = search ? name : name.split(/\p{Zs}+/u).reduce((a,b) => a.length >= b.length ? a : b);
  const seen = new Set();
  let matched;
  const choices = new Map();
  const selection = follow?.selectedId;
  const desiredIds = new Set(Array.isArray(selection) ? selection : [selection || follow?.recordId].filter(Boolean));
  const selectedRows = new Map();
  for (let page = 1; ; page++) {
    const response = await post({ file_name: keyword, page, page_size: 50 });
    if (response?.code == null) throw new Error('图文检索响应缺少业务码');
    if (response.code !== 0) {
      throw Object.assign(new Error('图文检索失败，code=' + response.code), { exit: response.code === -10002 ? 3 : 2 });
    }
    if (!Array.isArray(response.data?.list)) throw new Error('图文检索响应缺少素材列表');
    const { list, page_info } = response.data;
    const available = list.filter(row => !Number(row.is_delete) && !Number(row.is_invalid) &&
      row.images?.length && row.images.every(image => !Number(image.is_invalid) && image.file_uri));
    if (search) return { ok: true, total: page_info?.total_count ?? list.length, candidates: available.map(row => ({
      material_id: row.id, material_name: row.file_name, material_type: 'carousel', create_time: row.create_time,
    })) };
    for (const row of available) {
      if (id != null && String(row.id) !== String(id)) continue;
      if (!materialNameMatches({ material_type: 'carousel', material_name: row.file_name }, name)) continue;
      if (follow) {
        const key = String(row.id);
        if (!Number.isSafeInteger(Number(key)) || Number(key) <= 0) throw Error('图文候选 ID 无效');
        choices.set(key, {id:key, createdAt:String(row.create_time || '')});
        if (desiredIds.has(key)) selectedRows.set(key,row);
        matched ??= row;
        continue;
      }
      if (matched && String(matched.id) !== String(row.id)) throw new Error('图文全名匹配多个 ID，请按 ID 选择');
      matched = row;
    }
    const total = page_info?.total_count;
    if (total != null && (!Number.isSafeInteger(Number(total)) || Number(total) < 0 ||
        (list.length < 50 && (page - 1) * 50 + list.length < Number(total)))) {
      throw Error('图文列表分页不完整，核验未完成');
    }
    const complete = list.length < 50 || page * 50 >= Number(total ?? Infinity);
    if (follow && complete && choices.size &&
        (selection ? selectedRows.size !== desiredIds.size : choices.size > 1 && !selectedRows.size)) {
      return {ok:false, note:'请选择与采集记录对应的创量图文 ID', choice:{name,recordId:follow.recordId || '',candidates:[...choices.values()]}};
    }
    if (follow?.selectedId && complete && !matched) throw Error('所选图文已不可用，本档未投放');
    if (matched && (id != null || complete)) {
      const hits = selectedRows.size ? [...desiredIds].map(key=>selectedRows.get(key)) : [matched];
      const entries = hits.map(hit=>({
        material_type: 'carousel', material_id: hit.id, carousel_id: hit.id, carousel_source: 'LOCAL',
        material_name: hit.file_name, file_name: hit.file_name, image_url: hit.images[0].file_uri, poster_url: hit.images[0].file_uri,
        item_id: '', aweme_item_id: '', aweme_id: '', aweme_name: '', file_md5: '', signature: '',
      }));
      return {ok:true, found:true, entry:entries[0], ...(follow ? {entries} : {})};
    }
    if (complete) {
      return { ok: true, found: false, exactLookupComplete: true };
    }
    const signature = list.map(row => row.id).join(',');
    if (seen.has(signature)) throw new Error('图文列表分页重复，核验未完成');
    seen.add(signature);
  }
}
