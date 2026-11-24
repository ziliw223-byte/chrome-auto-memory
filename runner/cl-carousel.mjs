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

const subjOf = s => String(s || '').replace(/[《》〈〉「」【】（）()，。！？、；：""''…—\-\s]/g, '');
const GROUP_RETRY = Math.max(1, Number(process.env.CL_GRP_RETRY || 3));
const GROUP_RETRY_GAP = Math.max(0, Number(process.env.CL_GRP_RETRY_GAP || 2000));
const groupList = async (term, post, attempts) => {
  // 2026-11-21 作者令「在本地素材这里去检索」：请求体对齐创量「批量选素材→素材类型图文→素材分配方式全部相同→本地素材」
  //   弹层实捕黄金体（同端点 /Toutiao/Carousel/list；media_account_id 实测非作用域=0/缺省/任意值同结果 → 传 0；
  //   report_media_type='toutiao_oc' + search_field/search_type/search_keyword 照 UI）。原最小体 {page,page_size,file_name} 退役。
  // 检索词变体容错：书名带《》等包裹符时接口模糊过滤恒 0 行（实测）→ 去书名号变体同搜、首变体命中即用。
  const variants = [...new Set([term, String(term).replace(/[《》〈〉「」【】]/g, '')])].filter(Boolean);
  const merged = new Map();   // id → row
  for (const vt of variants) {
    // 单词扫全（分页 ≤20 页 × 100）；空结果加重试（防索引延迟漏检——cl-unitprobe6 同款口径）
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const rows = [];
      let total = 0;
      for (let page = 1; page <= 20; page++) {
        const j = await post({
          file_name: '', media_account_id: 0, cate_ids: [], owner_user_id: '',
          page, page_size: 100, total_count: 0,
          search_field: 'file_name', search_type: 'like', search_keyword: vt,
          report_media_type: 'toutiao_oc',
        });
        if (!j || j.__err || ![0,200].includes(j.code) || !Array.isArray(j.data?.list)) {
          throw Object.assign(new Error('图文组检索失败（第' + page + '页），code=' + (j?.code ?? '未知')), {exit:j?.code === -10002 ? 3 : 2});
        }
        const d = j.data;
        const list = d.list;
        rows.push(...list);
        total = (d.page_info && d.page_info.total_count) ?? rows.length;
        if (!list.length || rows.length >= total) break;
      }
      if (rows.length) {
        for (const r of rows) { const id = Number(r.id) || 0; if (!merged.has(id)) merged.set(id, r); }
        break;
      }
      if (attempt < attempts) {
        console.error(`  ↻ 组检索「${vt}」第${attempt}轮 0 行 → ${GROUP_RETRY_GAP}ms 后重试（防索引延迟漏检）`);
        if (GROUP_RETRY_GAP) await new Promise(r => setTimeout(r, GROUP_RETRY_GAP));
      }
    }
    if (merged.size) break;   // 变体顺序优先：首变体命中即返回（去书名号变体仅兜底）
  }
  return [...merged.values()];
};


export async function searchLocalGroups(post, kwArg, book = '', groupRound = 0) {
  const mode = 'group';
  // ── 2026-11-20 P2：图文组检索（Carousel/list；只读；feature flag CL_MAT_GROUP_FILTER=0 停用） ──
  if (process.env.CL_MAT_GROUP_FILTER === '0') {
    return { ok: true, mode, disabled: true, kw: kwArg, total: 0, groups: [], note: '图文组检索已停用（CL_MAT_GROUP_FILTER=0）' };
  } else {
    const terms = [...new Set([kwArg, book].filter(Boolean))];
    const seen = new Map();   // id → row（多词去重）
    for (const term of terms) {
      for (const r of await groupList(term, post, groupRound ? 1 : GROUP_RETRY)) {
        const id = Number(r.id) || 0;
        if (!seen.has(id)) seen.set(id, r);
      }
    }
    const subj = subjOf(book || kwArg);
    const groups = [];
    let deleted = 0;
    for (const r of seen.values()) {
      const fname = String(r.file_name || '');
      if (Number(r.is_delete)) { deleted++; continue; }   // !is_delete 过滤（P0-B 口径）
      // 匹配来源三类（2026-11-20 作者验收口径）：组名=书名 / 组名含KW / 组名含SUBJ（书名主体，双侧去标点比对）
      let match = null;
      if ((book && fname === book) || fname === kwArg) match = '组名=书名';
      else if (fname.includes(kwArg)) match = '组名含KW';
      else if (subj && subjOf(fname).includes(subj)) match = '组名含SUBJ';
      if (!match) continue;   // 本地精确字符串判定：不匹配三类的模糊命中不收
      groups.push({
        group_id: Number(r.id) || null, file_name: fname,
        images: Array.isArray(r.images) ? r.images.length : 0,
        create_time: String(r.create_time || ''), match,
      });
    }
    const result = { ok: true, mode, kw: kwArg, book: book || null, total: groups.length, deletedFiltered: deleted, groups };
    // A deferred round tries both spellings immediately. Retry only raw empty pages,
    // never errors, disabled lookups or rows already rejected by the group filters.
    if (groupRound && !seen.size) {
      if (groupRound < GROUP_RETRY) result.retryAfterMs = GROUP_RETRY_GAP;
      else if (groupRound === GROUP_RETRY && GROUP_RETRY > 1 && terms.some(term => /[《》〈〉「」【】]/.test(term))) {
        result.finalCheckAfterMs = 2 * (GROUP_RETRY - 1) * GROUP_RETRY_GAP;
      }
    }
    return result;
  }
}
