import {carouselLookup, searchLocalGroups} from './cl-carousel.mjs';

export const materialSearchBody = (kw, day) => ({
  search_type: 'name', search_keyword: kw, app_id: [], script_ids: [], requirement_ids: [], frame_ids: [], playlet_id: '',
  audit_status: '', keyword: '', special_id: '', group_id: '', sources: [], origin_type: '', material_type: '',
  is_deactivate: '', is_copy: '', file_direction: '', toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '',
  gdt_reject: '', kuaishou_reject: '', ucx_reject: '', localads_reject: '', media_project_id: [], manage_status: '',
  system_label_ids: [], label_ids: [], person_label_ids: [], video_duration_range: [], qianchuan_universe: { reject_reg: '>=' },
  ...(day == null ? {} : { day_time: day }),
  creative_users: '', make_users: '', shoot_user_id: [], performer_user_id: [], dub_user_id: [],
  screencap_user_id: [], producer_user_id: [], script_user_id: [], dataFilter: [], ad_rel: {},
  page: 1, page_size: 100, total_count: 0, order_type: 'DESC', order_filed: 'create_time',
  sort_platform: 'all_media', req_page_source: 'common_material_list',
});

// 对齐创意云成片库的名称检索；精确核验及历史调用继续使用各自的查询参数。
function bookMaterialSearchBody(keyword) {
  const {total_count, req_page_source, ...body} = materialSearchBody(keyword, 90);
  return {...body, page_size:50, start_date:'', end_date:'', has_annotation:'', create_user_ids:[],
    person_label_range:'any', unpushed_media_type:'', pushed_media_type:'', data_tag_filters:[]};
}

// 批量检索用平台的原始行数判定末页，过滤单图、删除组和无效组在翻页后执行。
export async function searchBookMaterials(post, kind, mode, keyword, book) {
  async function pages(route, body, idField) {
    const rows = new Map();
    for (let page = 1; ; page++) {
      const data = await post(route, {...body, page});
      if (!Array.isArray(data?.list)) throw Error('创量未返回素材列表');
      const before = rows.size;
      for (const row of data.list) {
        if (row[idField] == null) throw Error('创量素材缺少 ID');
        rows.set(String(row[idField]), row);
      }
      const total = data.page_info?.total_count;
      if (total != null && (!Number.isSafeInteger(Number(total)) || Number(total) < 0)) throw Error('创量素材总数无效');
      if (total != null && rows.size >= Number(total)) break;
      if (total == null && data.list.length < body.page_size) break;
      if (!data.list.length) throw Error('创量素材分页不完整，请重新检索');
      if (rows.size === before) throw Error('创量素材分页重复，请重新检索');
    }
    return {list:[...rows.values()], page_info:{total_count:rows.size}};
  }
  const carousel = async body => ({code:0, data:await pages('/Toutiao/Carousel/list', body, 'id')});
  if (mode === 'group') return searchLocalGroups(carousel, keyword, book, 1);
  if (kind === 'carousel') return carouselLookup(carousel, keyword, {search:true});
  const {list} = await pages('/Material/Manage/lists', bookMaterialSearchBody(keyword), 'material_id');
  return {ok:true, candidates:list.map(({material_id, material_name, material_type, video_duration, create_time}) =>
    ({material_id, material_name, material_type, video_duration, create_time}))};
}
