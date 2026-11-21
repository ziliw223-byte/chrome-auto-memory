// 创意云「第三方 → 图文素材」与智擎「本地素材」共享 Carousel/list。
export async function carouselLookup(post, name, { search = false, id } = {}) {
  if (!name?.trim()) throw new Error('图文素材名为空');
  const seen = new Set();
  for (let page = 1; ; page++) {
    const response = await post({ file_name: name, page, page_size: 50 });
    if (response?.code !== 0 || !Array.isArray(response.data?.list)) {
      throw Object.assign(new Error('图文检索失败，code=' + response?.code), { exit: response?.code === -10002 ? 3 : 2 });
    }
    const { list, page_info } = response.data;
    const available = list.filter(row => !Number(row.is_delete) && !Number(row.is_invalid) &&
      row.images?.length && row.images.every(image => !Number(image.is_invalid) && image.file_uri));
    if (search) return { ok: true, total: page_info?.total_count ?? list.length, candidates: available.map(row => ({
      material_id: row.id, material_name: row.file_name, material_type: 'carousel', create_time: row.create_time,
    })) };
    const hit = available.find(row => row.file_name === name && (id == null || String(row.id) === String(id)));
    if (hit) {
      const cover = hit.images[0].file_uri;
      return { ok: true, found: true, entry: {
        material_type: 'carousel', material_id: hit.id, carousel_id: hit.id, carousel_source: 'LOCAL',
        material_name: hit.file_name, file_name: hit.file_name, image_url: cover, poster_url: cover,
        item_id: '', aweme_item_id: '', aweme_id: '', aweme_name: '', file_md5: '', signature: '',
      } };
    }
    if (list.length < 50 || page * 50 >= Number(page_info?.total_count ?? Infinity)) {
      return { ok: true, found: false, exactLookupComplete: true };
    }
    const signature = list.map(row => row.id).join(',');
    if (seen.has(signature)) throw new Error('图文列表分页重复，核验未完成');
    seen.add(signature);
  }
}
