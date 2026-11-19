#!/usr/bin/env node
// 创量(cl.mobgi) 纯 API 只读冒烟（2026-10-22 立项：双平台抓包 → 零点击零写入纯API测试）
// 用法: node25 runner/cl-api-smoke.mjs [--special <id>] [--group <id>]
//   缺省 special=12400182026 / group=12030173707（精测C组（子龙+自立）>10.21 目录，抓包 cl-net-20261021 定稿）
// 契约: 抓包 runner/tmp/cl-net-20261021.json（2026-10-21）；通道=复用 tmp/cl-api.mjs（页面会话 fetch，自愈内置）
// 纪律: 只调只读接口（查询/用户态/选项），零 UI 点击、零写入；任何 code!==(0/-10002) 异常即停
// 退出码: 0 全过；2 接口异常或断言失败；3 登录失效（自愈后仍 -10002）
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const SPECIAL = arg('--special', '12400182026');
const GROUP = arg('--group', '12030173707');
const CL_API = fileURLToPath(new URL('./tmp/cl-api.mjs', import.meta.url));
const NODE = process.execPath;

const call = (method, path, payload) => {
  const r = spawnSync(NODE, [CL_API, method, path, JSON.stringify(payload || {})], { encoding: 'utf8', timeout: 120000 });
  try { return JSON.parse((r.stdout || '').trim()); } catch { return { err: 'cl-api 输出不可解析: ' + (r.stdout || '').slice(-120) }; }
};

console.error('── 创量 纯API只读冒烟（零点击零写入）──');
const results = [];
const check = (name, pass, note) => {
  results.push({ name, pass: !!pass, note });
  console.error(`  ${pass ? '✅' : '❌'} ${name}${note ? ' — ' + note : ''}`);
};

// 1. 登录态（业务码 code===0 才算活，禁用 login_user 假活判据）
const r1 = call('POST', '/User/AdminUser/getMainUserInfo');
const b1 = r1.body || {};
if (b1.code === -10002) { console.error('登录失效（自愈后仍 -10002），人工登录后再跑'); process.exit(3); }
check('登录态 getMainUserInfo', b1.code === 0, b1.code === 0 ? `user=${b1.data?.operator || '?'}` : `code=${b1.code}`);

// 2. 目录树可读：搜「品精组」
const r2 = call('GET', '/Material/Group/childList', { special_id: 0, page: 1, page_size: 50, not_with_group_child: 1, search: '品精组' });
const b2 = r2.body || {};
const treeHit = (b2.data || []).find(x => x.name === '品精组');
check('目录树含「品精组」', b2.code === 0 && !!treeHit, treeHit ? `special_id=${treeHit.special_id}` : `code=${b2.code} 命中=${(b2.data || []).length}`);

// 3. 素材列表可读（查询型 POST，只读语义）：目标目录
const listBody = {
  search_type: 'name', search_keyword: '', app_id: [], script_ids: [], requirement_ids: [], frame_ids: [],
  playlet_id: '', audit_status: '', keyword: '', special_id: String(SPECIAL), group_id: String(GROUP),
  sources: [], origin_type: '', material_type: '', is_deactivate: '', is_copy: '', file_direction: '',
  toutiao_reject: '', qianchuan_reject: '', jinniu_reject: '', gdt_reject: '', kuaishou_reject: '', ucx_reject: '', localads_reject: '',
  media_project_id: [], manage_status: '', system_label_ids: [], label_ids: [], person_label_ids: [],
  video_duration_range: [], qianchuan_universe: { reject_reg: '>=' }, day_time: 7, creative_users: '', make_users: '',
  shoot_user_id: [], performer_user_id: [], dub_user_id: [], screencap_user_id: [], producer_user_id: [], script_user_id: [],
  dataFilter: [], ad_rel: {}, page: 1, page_size: 10, total_count: 0, order_type: 'DESC', order_filed: 'create_time',
  sort_platform: 'all_media', req_page_source: 'common_material_list',
};
const r3 = call('POST', '/Material/Manage/lists', listBody);
const b3 = r3.body || {};
const pi = b3.data?.page_info;
check(`素材列表可读（special=${SPECIAL} group=${GROUP}）`, b3.code === 0 && Array.isArray(b3.data?.list), pi ? `total_count=${pi.total_count}` : `code=${b3.code}`);

// 4. 人员选项含「向子龙」（编导/剪辑口径）
const r4 = call('GET', '/Material/Manage/getMaterialCretiveUsersOptions', { is_lock: '' });
const b4 = r4.body || {};
const person = (b4.data || []).find(x => x.text === '向子龙');
check('人员选项含「向子龙」', b4.code === 0 && !!person, person ? `uid=${person.value}` : `code=${b4.code}`);

const ok = results.every(x => x.pass);
console.error(ok ? '✅ 创量纯API冒烟 4/4 全过（零点击零写入）' : `❌ 冒烟未过 ${results.filter(x => x.pass).length}/${results.length}`);
console.log(JSON.stringify({ platform: 'cl', ok, results }));
process.exit(ok ? 0 : 2);
