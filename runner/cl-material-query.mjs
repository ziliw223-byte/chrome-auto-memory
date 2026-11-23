export const isVideoMaterial = row => row?.material_type === 'video';

export function videoSearchPage(data) {
  const rows = data.list || [];
  const videos = rows.filter(isVideoMaterial);
  const total = videos.length === rows.length ? (data.page_info?.total_count ?? videos.length) : videos.length;
  return { videos, total };
}

export const materialSearchBody = (kw, day='7') => ({
  search_type: 'name', search_keyword: kw, app_id: [], script_ids: [], requirement_ids: [], frame_ids: [], playlet_id: '',
  audit_status: '', keyword: '', special_id: '', group_id: '', sources: [], origin_type: '', material_type: 'video',
  is_deactivate: '', is_copy: '', file_direction: '', toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '',
  gdt_reject: '', kuaishou_reject: '', ucx_reject: '', localads_reject: '', media_project_id: [], manage_status: '',
  system_label_ids: [], label_ids: [], person_label_ids: [], video_duration_range: [], qianchuan_universe: { reject_reg: '>=' },
  day_time: day, creative_users: '', make_users: '', shoot_user_id: [], performer_user_id: [], dub_user_id: [],
  screencap_user_id: [], producer_user_id: [], script_user_id: [], dataFilter: [], ad_rel: {},
  page: 1, page_size: 100, total_count: 0, order_type: 'DESC', order_filed: 'create_time',
  sort_platform: 'all_media', req_page_source: 'common_material_list',
});
