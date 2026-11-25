// runner/cl-submit-api.mjs —— L4「存策略后自动提交广告」全 API 提交链（P2；UI 退役，作者令 2026-11-17）
// 契约真源: docs/superpowers/specs/2026-11-17-L4自动提交广告-design.md §8
//
// 链路（全 API，无 UI 点击）：
//   ① 组 preview payload（薄模板 71 键 + naming_rule/素材 定点替换）
//   ② POST /Toutiao/OcBatch/preview（只读）→ 响应带回 commit_ad_data + preview_area.projectsByAccount[].projects[]
//   ③ POST /Toutiao/OcBatch/checkUniqueConflictByDedupe（只读，dedupe_projects 由 ② 响应派生）
//   ④ POST /Toutiao/OcBatch/submit（真写）= 胖模板 71 键 + checked_projects + commit_ad_data + commit_rule + task_name → task_id
//   ⑤ POST /Toutiao/OcTask/list 回查 task_id 完全成功（裁决 11①：回查未过 exit 7 禁重试）
//
// 模板双形态（2026-11-17 逐键 diff 实证）：preview 请求 71 键=「薄」（selected_packages 只 {id,name}、
// groups 无 videoMaterials 等、title_config 无 titlePackage）；submit 71 键=「胖」（+客户端库记录展开）。
// 二者均为模板静态段 → 落 fixture（--extract-tpl 从金标准 dump 提取），生产按 fixture 组装。
//
// 传输配方（2026-11-17 hdrtest2 破案，⚠️ 必守）：
//   body = 明文 JSON.stringify({ data: base64(gzip(JSON.stringify(payload))) })，⛔ 禁二次压缩传输体；
//   headers 必带 `Content-Encoding: gzip`（假头真解——服务端按此头切换 data 解码路，漏带=「请选择投放账户」）。
//
// 精度红线：preview 响应 product_id 为 19 位整数（超出 double），裸 JSON.parse 必丢精度
// （…32588→…32600 实锤）→ 一律 safeParse（≥17 位数字字面量先加引号再解析）。
//
// 用法:
//   node runner/cl-submit-api.mjs --verify-golden [dumpFile]
//       零网络验收：dump 内金标准重放构造器，逐键深比对（a~d 四查全绿=P2 构造器验收通过）。
//   node runner/cl-submit-api.mjs --extract-tpl [dumpFile] [outFile]
//       从 dump 提取双模板 fixture（thin/fat + 元数据），供生产组装。
//   node runner/cl-submit-api.mjs --dry <port> <bookName> <matJsonFile|-> [strategyId]
//       网络档（只读）：组 payload → preview → checkUnique，不发 submit。matJson=materials[] 条目
//       （39 字段形状；缺省/`-`=fixture 自带素材）。
//   node runner/cl-submit-api.mjs --go <port> <bookName> <matJsonFile|-> [strategyId]
//       真发档（P4，作者明令才跑）：dry 全步 + submit + 回查 + 12h 防重台账。需 env CL_SUBMIT_GO=1 双闸。
//
// 退出码: 0 成功／2 用法错／3 登录或连接异常／4 payload 构造或对账不符／5 预检冲突或 preview 失败或 12h 防重命中／
//         6 submit 响应异常（响应未知禁盲重发）／7 回查未见或未完全成功（禁重试防重复提交）
//
// ⛔ 红线: submit=真写，任何回放/试探禁止；失败只重试 API ≤2 次（限网络级瞬时错误），响应未知先回查定性；
//    回查未过 exit 7 禁重试防重复提交。
import fs from 'node:fs';
import { scheduleError } from './l4-submit-state.mjs';
import { runnerClHttp } from './cl-http.mjs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireLease, releaseLease } from './operation-lease.mjs';
import { assertOrangePreview } from './cl-orange-landing.mjs';
import { buildRuntimeFixture, assertPreviewLaunch, assertWechatPreviewLaunch } from './cl-runtime-fixture.mjs';
import { assertMediaEcho, covers, mediaHistory, readPoolHistory, readMediaRecords, checkMediaSend, reconcileMediaHistory } from './l8-media-pool.mjs';
import { accSetsRead } from './acc-sets.mjs';
import { deliveryCidEntry, matchesExecutionDigest } from './acc-set-context.mjs';
import { openRecoveryStore } from './l4-recovery-store.mjs';
import { mediaSubmitJournal, directPoolSince, directSubmitJournal, submitJournal } from './l4-submit-journal.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(HERE, 'tmp');
const SUBMIT_INTERVAL_MS = 10_000;
const SUBMIT_CLOCK = path.join(TMP, 'l4-last-submit');

async function waitForSubmitSlot() {
  let lease = acquireLease('l4:submit');
  while (!lease) {
    await delay(250);
    lease = acquireLease('l4:submit');
  }
  try {
    const lastSubmit = fs.statSync(SUBMIT_CLOCK, { throwIfNoEntry: false })?.mtimeMs;
    const waitMs = lastSubmit == null ? 0 : lastSubmit + SUBMIT_INTERVAL_MS - Date.now();
    if (waitMs > 0) {
      console.log('[submit] 等待本机提交间隔');
      await delay(Math.ceil(waitMs));
    }
    return lease;
  } catch (error) {
    releaseLease(lease);
    throw error;
  }
}
const TPL_FILE = path.join(TMP, 'cl-submit-tpl-常规九州.json');
const EP = {
  preview: 'https://cli1.mobgi.com/Toutiao/OcBatch/preview',
  checkUnique: 'https://cli1.mobgi.com/Toutiao/OcBatch/checkUniqueConflictByDedupe',
  submit: 'https://cli1.mobgi.com/Toutiao/OcBatch/submit',
  taskList: 'https://cli1.mobgi.com/Toutiao/OcTask/list',
};
const DEDUPE_DOC_KEYS = ['ad_type', 'aweme_id', 'bid_type', 'deep_bid_type', 'delivery_medium', 'external_action', 'instance_id', 'landing_type', 'marketing_goal', 'micro_app_instance_id', 'native_type', 'product_id', 'product_setting', 'related_product'];

// ───────────────────────── 精度安全解析 ─────────────────────────

/** ≥17 位整数字面量先加引号再解析（19 位 product_id 等超 double 值保真；16 位 advertiser_id 仍走数字） */
export function safeParse(text) {
  const q = text.replace(/"(?:[^"\\]|\\.)*"|([:[,]\s*)(-?\d{17,})(?=\s*[,\]}])/g,
    (token, prefix, integer) => integer ? prefix + JSON.stringify(integer) : token);
  return JSON.parse(q);
}

// ───────────────────────── 纯函数构造器（零 IO；--verify-golden 验收对象） ─────────────────────────

/** product_id 数值→字符串（submit 与 preview 响应的差异位之一；safeParse 后通常已是串，兜底） */
export function productIdStr(o) {
  if (Array.isArray(o)) return o.map(productIdStr);
  if (o && typeof o === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(o)) out[k] = k === 'product_id' && typeof v === 'number' ? String(v) : productIdStr(v);
    return out;
  }
  return o;
}

/** 商品 id 精度修复（2026-11-18 task 3485333「商品不存在」实锤根治）：
 *  preview 响应偶发**裸数字**回 product_id/appOrProductId → JSON.parse 即截断（…524294→…524400）——
 *  随体提交后平台拿截断值绑商品 = 「商品不存在」项目全失败 + 页面显示对不上。
 *  ⚠ productIdStr 只救类型不救数值（String(截断数) 仍是错尾数）→ 本函数做数值级回填：
 *  权威真值=products[0].product_id（字符串）；凡值 v（数字或纯数字串）≠真值 且 Number(v)===Number(真值)
 *  （同一双精度=截断变体）→ 回填真值字符串。他产品 id 双精度不同绝不触碰；无真值=零动作。 */
export function repairProductIdPrecision(obj, exactId) {
  const exact = String(exactId || '');
  if (!exact || !/^\d{15,22}$/.test(exact)) return obj;
  const target = Number(exact);
  const walk = o => {
    if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) o[i] = walk(o[i]); return o; }
    if (o && typeof o === 'object') { for (const k of Object.keys(o)) o[k] = walk(o[k]); return o; }
    if ((typeof o === 'number' || (typeof o === 'string' && /^\d{15,22}$/.test(o))) && String(o) !== exact && Number(o) === target) return exact;
    return o;
  };
  return walk(obj);
}

/** preview 响应行 → checked_projects 条目（账户映射规整 + null→"" 归一 + product_id 规整） */
export function buildCheckedProjects(tpl, preResp) {
  const advOf = tpl.advertiser_ids || {};  // media_account_id(str) -> advertiser_id(num)
  const amap = tpl.account_maps || {};     // advertiser_id(str) -> { advertiser_nick, ... }
  const rows = flatRows(preResp);
  return rows.map(r => {
    const advertiserId = advOf[String(r.accountId)];
    const nick = (amap[String(advertiserId)] || {}).advertiser_nick || '';
    return {
      id: r.id,
      checked: true,
      projectIndex: r.projectIndex,
      sourceProjectIndex: r.sourceProjectIndex,
      projectName: r.projectName,
      bid: r.bid,
      deepBid: r.deepBid,
      roi: r.roi ?? '',
      accountId: advertiserId,
      accountName: nick,
      douyinId: r.douyinId,
      douyinName: r.douyinName,
      appOrProductId: r.appOrProductId,
      appOrProductName: r.appOrProductName,
      microStartPath: r.microStartPath,
      microStartParams: r.microStartParams,
      packageName: r.packageName ?? '',
      materialCount: r.materialCount,
      materials: r.materials,
      titleCount: r.titleCount,
      titlePackageName: r.titlePackageName,
      titles: r.titles,
      doc: productIdStr(r.doc),
      meta: productIdStr(r.meta),
      errorMessage: '',
      projectId: '',
      status: '',
      supplementImage: '',
      supplementMessage: '',
    };
  });
}

function flatRows(preResp) {
  const rows = [];
  for (const a of ((preResp.preview_area || {}).projectsByAccount) || []) for (const p of (a.projects || [])) rows.push(p);
  return rows;
}

/** preview 响应行 → checkUnique body（dedupe_projects：advertiser_id/preview_project_id/project_name/doc 子集） */
export function buildDedupe(tpl, preResp) {
  const advOf = tpl.advertiser_ids || {};
  return {
    dedupe_projects: flatRows(preResp).map(r => {
      const doc = {};
      for (const k of DEDUPE_DOC_KEYS) doc[k] = r.doc[k];
      return {
        advertiser_id: advOf[String(r.accountId)],
        preview_project_id: r.id,
        project_name: r.projectName,
        doc: productIdStr(doc),
      };
    }),
  };
}

/** 组 submit body = 胖模板 71 键原样 + checked_projects + commit_ad_data + commit_rule + task_name */
export function buildSubmitBody(fatTpl, preResp, { strategyId, taskName, direct = false, scheduledAt }) {
  return {
    ...fatTpl,
    checked_projects: buildCheckedProjects(fatTpl, preResp),
    commit_ad_data: productIdStr(preResp.commit_ad_data),
    commit_rule: {
      rule_type: scheduledAt ? 2 : 1,
      ...(scheduledAt ? {start_commit_ad_time:{start_date:scheduledAt.slice(0,10), start_time:scheduledAt.slice(11)}} : {}),
      from_create_type: direct ? 'MANUAL' : 'STRATEGY',
      from_create_id: direct ? 0 : strategyId,
    },
    task_name: taskName,
  };
}

/** 素材按类型分桶（videoMaterials=materials 镜像、image/carousel 各归各；2026-11-17 金标准实证全 video） */
function materialsByType(materials) {
  return {
    video: (materials || []).filter(m => (m.material_type || 'video') === 'video'),
    image: (materials || []).filter(m => m.material_type === 'image'),
    carousel: (materials || []).filter(m => m.material_type === 'carousel'),
  };
}

/** 组 preview payload：薄模板 + 定点替换（naming_rule 项目名=命名码；materials=用户所选素材，双写 materials/videoMaterials） */
export function buildPreviewPayload(thinTpl, { namingCode, materials } = {}) {
  const out = JSON.parse(JSON.stringify(thinTpl));
  if (namingCode) {
    const ad = (out.naming_rule || {}).account_data || {};
    for (const k of Object.keys(ad)) ad[k].project_name = namingCode;
  }
  if (materials) {
    const byType = materialsByType(materials);
    for (const g of (out.material_config || {}).groups || []) {
      g.materials = JSON.parse(JSON.stringify(materials));
      g.videoMaterials = JSON.parse(JSON.stringify(byType.video));
      g.imageMaterials = JSON.parse(JSON.stringify(byType.image));
      g.carouselMaterials = JSON.parse(JSON.stringify(byType.carousel));
    }
  }
  return out;
}

/** ── 四变量随书替换（2026-11-17 P4 事故根治；金标准=页面真身 thin(56737 态) 逐键 diff 实证）──
 *  每次提交必随书替换 4 处（缺一=错发，禁用 fixture 固化值）：
 *   ① naming_rule.account_data[*].project_name ← 命名码
 *   ② material_config（materials/videoMaterials/imageMaterials/carouselMaterials 双写）← 素材
 *   ③ selectedProducts ← 书的商品行（fixture 固化=取证样本商品，直接用=错商品）
 *   ④ micro_link_config.auto_path/auto_params ← 启动两参（fixture 固化值='1'/'1' 取证测试值——P4 空链接事故根因）
 *  传 null/undefined=该项不替换（CLI 取证档兼容）；生产真发由 chainCore 硬闸要求 ③④ 必给。 */
export function applyBookVars(payload, { namingCode, materials, products, autoPath, autoParams, awemes, expandGroups } = {}) {
  const out = JSON.parse(JSON.stringify(payload));
  if (namingCode) {
    const ad = (out.naming_rule || {}).account_data || {};
    for (const k of Object.keys(ad)) ad[k].project_name = namingCode;
  }
  if (materials) {
    const byType = materialsByType(materials);
    for (const g of (out.material_config || {}).groups || []) {
      g.materials = JSON.parse(JSON.stringify(materials));
      // 三桶镜像仅胖模板（submit）有——页面真身 preview 的 groups 不带（2026-11-17 真身 diff 实证）；expandGroups=false=薄档不写
      if (expandGroups !== false) {
        g.videoMaterials = JSON.parse(JSON.stringify(byType.video));
        g.imageMaterials = JSON.parse(JSON.stringify(byType.image));
        g.carouselMaterials = JSON.parse(JSON.stringify(byType.carousel));
      } else {
        delete g.videoMaterials; delete g.imageMaterials; delete g.carouselMaterials;
      }
    }
  }
  // ⑤ awemes 抖音号随书（2026-11-17 B 解禁实证：B 组合账逐本分号，fixture 固化号=错号；A 单号零变化）
  //   归一两键 {aweme_id,aweme_name}=页面真身形状（cl-run4 的 cfg.selectedAwemes 带 advertiser_id 第三键，透传会破真身对齐）
  if (Array.isArray(awemes) && awemes.length) out.awemes = awemes.map(a => ({ aweme_id: a.aweme_id, aweme_name: a.aweme_name }));
  if (Array.isArray(products) && products.length) {
    out.selectedProducts = JSON.parse(JSON.stringify(products));
    // groups 商品镜像三字段（2026-11-17 页面真身 diff 实证：product_id/product_name/project_name=商品名_抖音号名）
    const p0 = products[0] || {};
    const pName = String(p0.name || p0.product_name || '');
    const awName = String((((Array.isArray(awemes) && awemes[0]) || (out.awemes || [])[0]) || {}).aweme_name || '');
    for (const g of (out.material_config || {}).groups || []) {
      g.product_id = String(p0.product_id || g.product_id || '');
      g.product_name = pName;
      if (awName) g.project_name = `${pName}_${awName}`;
    }
  }
  if (autoPath != null && autoParams != null) {
    out.micro_link_config = out.micro_link_config || {};
    out.micro_link_config.auto_path = String(autoPath);
    out.micro_link_config.auto_params = String(autoParams);
  }
  return out;
}

/** 传输封装：明文 {"data": base64(gzip(JSON))}（⛔ 禁二次压缩） */
export function envelope(payloadObj) {
  return JSON.stringify({ data: zlib.gzipSync(JSON.stringify(payloadObj)).toString('base64') });
}

// ───────────────────────── 素材条目构造（P2.5 选素材：Material/Manage/detail 行 → 33 字段 materials 条目） ─────────────────────────

import { carouselLookup } from './cl-carousel.mjs';

const tosUrl = u => !u ? '' : (/^https?:\/\//.test(u) ? u : 'https://tos.mobgi.com/' + String(u).replace(/^\//, ''));

/** detail 行 → materials[] 条目（映射=金标准 diff 实证；cover 三键同源=detail.thumbnail_uri） */
export function buildMaterialEntry(row) {
  return {
    material_type: row.material_type || 'video',
    material_id: row.material_id,
    video_id: '',
    toutiao_material_id: row.toutiao_material_id || '',
    toutiao_material_str_id: '',
    media_material_id: row.media_material_id || '',
    item_id: '',
    aweme_item_id: '',
    file_md5: row.file_md5 || '',
    signature: row.file_md5 || '',
    source_advertiser_id: '',
    source_company: '',
    material_name: row.material_name || '',
    file_name: row.material_name || '',
    poster_url: tosUrl(row.thumbnail_uri),
    thumbnail_uri: tosUrl(row.thumbnail_uri),
    image_url: tosUrl(row.thumbnail_uri),
    file_uri: tosUrl(row.file_uri),
    width: row.width,
    height: row.height,
    file_direction: row.file_direction,
    video_cover_id: '',
    video_cover_url: '',
    guide_video_id: '',
    guide_video_url: '',
    guide_poster_url: '',
    guide_material_name: '',
    material_title: '',
    title_material_name: '',
    custom_material_name: '',
    remark: row.remark || '',
    is_extremely_similar: 0,
    is_hidden_watermark: 0,
  };
}

// ───────────────────────── 图文组（Carousel）条目构造 + 复核 + 回显检查（P3，2026-11-20） ─────────────────────────
// 契约真源：P0-B（runner/tmp/p0b-carousel-list-fields.json：按 id 查不支持 → file_name 查询+返回行 id 等值匹配+重试+-10002 硬闸）
//          P0-C（runner/tmp/p0c-carousel-material-entry.json：carousel 条目 14 键白名单）——禁手拼禁类推。

/** Carousel/list 行 → materials[] carousel 条目（P0-C 14 键白名单原样；空串字段保留；carousel_source 字面量 'LOCAL'）。
 *  image_url/poster_url = 本组 images[0].file_uri（P0-B 补全契约）；构造前断言非空且以 http 开头——
 *  断言不过返 null（调用方跳过该行并计数告警，不静默透传）。 */
export function buildCarouselEntry(row) {
  const img0 = (Array.isArray(row.images) ? row.images[0] : null) || {};
  const uri = String(img0.file_uri || '');
  if (!uri || !/^https?:\/\//.test(uri)) return null;
  return {
    material_type: 'carousel',
    material_id: Number(row.id),
    carousel_id: Number(row.id),
    item_id: '',
    aweme_item_id: '',
    aweme_id: '',
    aweme_name: '',
    carousel_source: 'LOCAL',
    file_md5: '',
    signature: '',
    material_name: String(row.file_name || ''),
    file_name: String(row.file_name || ''),
    image_url: uri,
    poster_url: uri,
  };
}

/** 组行复核（P0-B 口径）：file_name 查询 + 分页扫全 + 索引延迟重试 + -10002 硬闸（会话失效禁判不存在）+ 返回行 id 等值匹配。
 *  postJson(url, body) 可注入（单测桩）；返回 {status:'ok'|'group-not-found'|'group-deleted', row?, attempts?}。
 *  0 行→group-not-found；命中但 is_delete→group-deleted；有效行→ok。 */
export async function recheckCarouselGroup(postJson, { groupId, groupName, retry = 3, gap = 2000 } = {}) {
  const gid = Number(groupId), gname = String(groupName || '');
  if (!Number.isInteger(gid) || gid <= 0) return { status: 'group-not-found', note: 'bad-group-id' };
  for (let attempt = 1; attempt <= Math.max(1, retry); attempt++) {
    const rows = [];
    for (let page = 1; page <= 20; page++) {
      const j = await postJson('https://cli1.mobgi.com/Toutiao/Carousel/list', { page, page_size: 100, file_name: gname });
      if (!j || j.__err) throw Object.assign(new Error('组复核查询失败：' + JSON.stringify(j).slice(0, 150)), { exit: 4 });
      if (j.code === -10002) throw Object.assign(new Error('组复核会话失效（code -10002）→ 禁判组不存在，先续登'), { exit: 3 });
      if (j.code !== undefined && j.code !== 0 && j.code !== 200) throw Object.assign(new Error('组复核接口异常 code=' + j.code), { exit: 4 });
      const d = j.data || {};
      const list = d.list || [];
      rows.push(...list);
      const total = (d.page_info && d.page_info.total_count) ?? rows.length;
      if (!list.length || rows.length >= total) break;
    }
    const hit = rows.find(r => Number(r.id) === gid);
    if (hit) return { status: Number(hit.is_delete) ? 'group-deleted' : 'ok', row: hit, attempts: attempt };
    if (attempt < Math.max(1, retry) && gap) await new Promise(r => setTimeout(r, gap));
  }
  return { status: 'group-not-found', attempts: retry };
}

/** preview 回显检查（组）：组 id 缺失/与勾选不一致 → 须禁 submit；另核 组名/图片数/素材类型=carousel 回显。
 *  回显形态（2026-11-20 dry 实证，非猜）：服务端在 `carousel_material_list` 数组回显组条目
 *  （{material_name, carousel_id, _carousel_source, _local_carousel_id}）；组 material_id 另见于含
 *  material_id/file_name/cover_url 的列表。图片数**无回显字段**（imageCountEcho 恒 false，明示不硬凑）。
 *  返回 { missing, extra, consistent, namesEchoed, carouselCount, carouselTyped, imageCountEcho }。 */
export function inspectGroupEcho(preResp, groupIds, groupNames) {
  const preJson = JSON.stringify(preResp);
  const carousels = [];
  (function walk(o) {
    if (Array.isArray(o)) { for (const v of o) walk(v); return; }
    if (!o || typeof o !== 'object') return;
    if (o.carousel_id != null || o._local_carousel_id != null || o.material_type === 'carousel') carousels.push(o);
    for (const v of Object.values(o)) walk(v);
  })(preResp);
  const selected = (groupIds || []).map(String);
  const echoedIds = [...new Set(carousels.map(c => String(c.carousel_id ?? c._local_carousel_id ?? c.material_id ?? '')).filter(Boolean))];
  const missing = selected.filter(id => !preJson.includes(id));
  const extra = echoedIds.filter(id => !selected.includes(id));
  // 结构化集非空 → 严格集合比对（缺/多均不一致）；结构化集空 → 回落逐 id 串含（仅验缺失，无法验多发→记 unverifiable）
  const consistent = echoedIds.length ? (!missing.length && !extra.length) : (!missing.length ? 'unverifiable-structure' : false);
  return {
    missing, extra, consistent,
    namesEchoed: (groupNames || []).every(n => !n || preJson.includes(n)),
    carouselCount: carousels.length,
    carouselTyped: preJson.includes('carousel_material_list') || carousels.some(c => c.material_type === 'carousel'),
    imageCountEcho: carousels.some(c => Array.isArray(c.images) || c.image_count != null || c.images_count != null),
  };
}

// ───────────────────────── 金标准验收（--verify-golden，零网络） ─────────────────────────

function parseEnvelopeBody(b) {
  const j = JSON.parse(b);
  return safeParse(zlib.gunzipSync(Buffer.from(j.data, 'base64')).toString('utf8'));
}

const typeOf = o => Array.isArray(o) ? 'array' : o === null ? 'null' : typeof o;

/** 语义深比对；返回差异清单（≤limit 条） */
function deepDiff(a, b, pathStr = '', out = [], limit = 30) {
  if (out.length >= limit) return out;
  if (typeOf(a) !== typeOf(b)) { out.push(`${pathStr}: 类型 ${typeOf(a)}≠${typeOf(b)}（${JSON.stringify(a)?.slice(0, 40)} vs ${JSON.stringify(b)?.slice(0, 40)}）`); return out; }
  if (typeOf(a) === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) out.push(`${pathStr}.${k}: 仅右有`);
      else if (!(k in b)) out.push(`${pathStr}.${k}: 仅左有`);
      else deepDiff(a[k], b[k], `${pathStr}.${k}`, out, limit);
      if (out.length >= limit) return out;
    }
  } else if (typeOf(a) === 'array') {
    if (a.length !== b.length) { out.push(`${pathStr}: 长度 ${a.length}≠${b.length}`); return out; }
    for (let i = 0; i < a.length; i++) { deepDiff(a[i], b[i], `${pathStr}[${i}]`, out, limit); if (out.length >= limit) return out; }
  } else if (a !== b) out.push(`${pathStr}: ${JSON.stringify(a)?.slice(0, 60)} ≠ ${JSON.stringify(b)?.slice(0, 60)}`);
  return out;
}

/** 从 dump 抽四件金标准 */
export function extractGolden(dumpFile) {
  const d = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
  const cap = d.captured || [];
  const pvBody = cap.find(c => /OcBatch\/preview/.test(c.url || '') && (c.body || '').length > 100);
  const pvResp = cap.find(c => /OcBatch\/preview/.test(c.url || '') && c.respBody && /commit_ad_data/.test(c.respBody));
  const cuBody = cap.find(c => /checkUniqueConflict/.test(c.url || '') && (c.body || '').length > 100);
  const sbBody = cap.find(c => /OcBatch\/submit/.test(c.url || '') && (c.body || '').length > 100);
  if (!pvBody || !pvResp || !cuBody || !sbBody) {
    throw Object.assign(new Error('dump 缺金标准件：' + JSON.stringify({ pvBody: !!pvBody, pvResp: !!pvResp, cuBody: !!cuBody, sbBody: !!sbBody })), { exit: 4 });
  }
  return {
    thinTpl: parseEnvelopeBody(pvBody.body),
    preResp: safeParse(pvResp.respBody).data,
    goldCu: parseEnvelopeBody(cuBody.body),
    goldSub: parseEnvelopeBody(sbBody.body),
  };
}

function verifyGolden(dumpFile) {
  const { thinTpl, preResp, goldCu, goldSub } = extractGolden(dumpFile);
  // 2026-11-18 精度修复对齐（作者实锤「…524400 对不上」后裁决：真值优先，金标准≠业务正确）：
  //   双侧归一到真值再比——验证的是构造器等价性，精度修复是刻意行为差（repairProductIdPrecision）不计不符。
  const goldPid = (thinTpl.selectedProducts || [])[0] && thinTpl.selectedProducts[0].product_id;
  repairProductIdPrecision(preResp, goldPid); repairProductIdPrecision(goldSub, goldPid); repairProductIdPrecision(goldCu, goldPid);
  const strategyId = goldSub.commit_rule?.from_create_id;
  const taskName = goldSub.task_name;
  const fatTpl = {}; for (const k of Object.keys(thinTpl)) fatTpl[k] = goldSub[k];
  console.log(`[verify] 薄模板 ${Object.keys(thinTpl).length} 键｜preview 响应 ${((preResp.preview_area || {}).projectsByAccount || []).length} 账户｜strategyId=${strategyId} taskName=${JSON.stringify(taskName)}`);

  let fail = 0;
  const check = (name, got, want) => {
    const diffs = deepDiff(got, want, name);
    if (diffs.length) { fail++; console.log(`❌ ${name} 不符（前 ${diffs.length} 处）：`); for (const x of diffs) console.log('   ' + x); }
    else console.log(`✅ ${name} 逐键一致`);
  };

  // a. checked_projects（账户映射 + null 归一 + product_id 规整）
  check('a. checked_projects', buildCheckedProjects(thinTpl, preResp), goldSub.checked_projects);
  // b. commit_ad_data（preview 响应 → product_id 规整 = submit 真身）
  check('b. commit_ad_data', productIdStr(preResp.commit_ad_data), goldSub.commit_ad_data);
  // c. checkUnique body 重放
  check('c. checkUnique.body', buildDedupe(thinTpl, preResp), goldCu);
  // d. submit body 全量组装（胖模板 + 派生三段）
  check('d. submit.body 全量', buildSubmitBody(fatTpl, preResp, { strategyId, taskName }), goldSub);

  console.log(fail ? `\n❌ 构造器验收未过（${fail} 项不符）` : '\n✅ P2 构造器验收全绿：输出与金标准逐键一致');
  return fail ? 4 : 0;
}

function extractTpl(dumpFile, outFile) {
  const { thinTpl, preResp, goldSub } = extractGolden(dumpFile);
  const fatTpl = {}; for (const k of Object.keys(thinTpl)) fatTpl[k] = goldSub[k];
  const fixture = {
    extractedAt: new Date().toISOString(),
    source: path.basename(dumpFile),
    meta: {
      strategyId: goldSub.commit_rule?.from_create_id,
      taskName: goldSub.task_name,
      namingSample: (thinTpl.naming_rule?.account_data && Object.values(thinTpl.naming_rule.account_data)[0]?.project_name) || null,
      materialSample: thinTpl.material_config?.groups?.[0]?.materials?.[0]?.material_name || null,
      accounts: Object.keys(thinTpl.advertiser_ids || {}).length,
    },
    thin: thinTpl,
    fat: fatTpl,
  };
  fs.writeFileSync(outFile, JSON.stringify(fixture));
  console.log(`[tpl] fixture 落盘 ${outFile}（thin ${Object.keys(thinTpl).length} 键 / fat ${Object.keys(fatTpl).length} 键 / ${fixture.meta.accounts} 账户）`);
}

// ───────────────────────── CDP 页内 fetch 传输（会话复用） ─────────────────────────

async function connectSubmitTransport(port) {
  const http=await runnerClHttp();
  if (http) return {http};
  return connectPage(port);
}
async function connectPage(PORT) {
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  // 2026-11-18：优先 toutiao-oc/batch（机器常挂多 mobgi 标签/死渲染进程，「取第一个」会全 __timeout__）
  const t = pages.find(p => /toutiao-oc\/batch/.test(p.url || '')) || pages.find(p => /cl\.mobgi\.com/.test(p.url || '')) || pages[pages.length - 1];
  if (!t) throw Object.assign(new Error('无 mobgi 页面'), { exit: 3 });
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (e, ms = 30000) => {
    const r = await Promise.race([
      send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }),
      new Promise(r2 => setTimeout(() => r2({ timeout: true }), ms)),
    ]);
    if (r && r.timeout) throw Object.assign(new Error('ev 超时'), { exit: 3 });
    return r.result?.result?.value;
  };
  return { ws, send, ev };
}

/** 页内 fetch：envelope 家族带 Content-Encoding: gzip 假头（§8 配方）；plain 端点（OcTask/list）用普通头 */
function inPagePost(ev, url, bodyStr, { envelopeFamily, ms }) {
  if (ev.rawPost) return ev.rawPost(url,bodyStr,{envelopeFamily,ms});
  return ev(`(async()=>{
    try{
      const t0=Date.now();
      const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
      const rid=Date.now().toString(16)+Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b=>b.toString(16).padStart(2,"0")).join("");
      const h={"client-user":String(ls.user_id||""),"main-user-id":String(ls.main_user_id||""),"ff-request-id":rid,"Content-Type":"application/json","Accept":"application/json, text/plain, */*"};
      ${envelopeFamily ? 'h["Content-Encoding"]="gzip";' : ''}
      const tok=localStorage.getItem("qf_token"); if(tok) h["Qf-Access-Token"]=tok;
      const r=await fetch(${JSON.stringify(url)},{method:"POST",headers:h,credentials:"include",body:${JSON.stringify(bodyStr)}});
      const t=await r.text();
      return JSON.stringify({__ms:Date.now()-t0,__len:t.length,__raw:t});
    }catch(e){ return JSON.stringify({__err:String(e).slice(0,200)}); }
  })()`, ms || 120000).then(s => {
    const j = JSON.parse(s || '{}');
    if (j.__ms !== undefined) console.log(`[api] ${url.split('mobgi.com')[1]} ${j.__ms}ms len=${j.__len}`);
    return j.__raw !== undefined ? j.__raw : s;
  });
}

/** 仅重试头条创意词包服务的明确临时错误；所有尝试共用同一份预览载荷。 */
export async function requestPreview(ev, body) {
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    const raw = await inPagePost(ev, EP.preview, body, { envelopeFamily: true });
    const response = JSON.parse(raw,(key,value,context)=>
      ['landing_page_id','site_id','id'].includes(key) && Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value);
    if (response?.code === 0 && !response.__err) return response;
    const message = String(response?.message || response?.__err || '');
    const temporary = !response?.__err && response?.code === -1
      && message.includes('获取创意词包头条接口异常')
      && /服务内部错误[^()（）]*[(（]50000[)）]/.test(message);
    if (!temporary || attempt === maxAttempts) {
      const requestId = response?.request_id ? '，request_id=' + response.request_id : '';
      const detail = (message || raw).slice(0, 300);
      throw Object.assign(new Error(`preview 失败（第${attempt}次，code=${response?.code ?? '未知'}${requestId}）：${detail}`), { exit: 5 });
    }
    const waitMs = attempt * 1000;
    console.error(`[api] 头条创意词包预览返回 50000，${waitMs}ms 后进行第 ${attempt + 1} 次预览`);
    await delay(waitMs);
  }
}

// ───────────────────────── 12h 防重台账（同书同链同账号 12h 内不自动重发） ─────────────────────────
// 2026-11-17 B/C 解禁后按 acct 隔离（AB 对发同书同链互不误撞 12h 窗）；旧行无 acct 字段按 'A' 兼容。

const LEDGER = path.join(TMP, 'cl-submit-ledger.json');
function ledgerCheck(bookName, chainKey, acct, since = 0, applies = () => true) {
  try {
    const rows = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
    return rows.find(r => !(r.t < since) && r.bookName === bookName && (r.chainKey || '') === (chainKey || '') && (r.acct || 'A') === (acct || 'A') && Date.now() - (r.t || 0) < 12 * 3600e3 && r.taskId && applies(r)) || null;
  } catch { return null; }
}
function ledgerAppend(rec) {
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch {}
  rows.push({ t: Date.now(), ...rec });
  fs.writeFileSync(LEDGER, JSON.stringify(rows, null, 2));
}

// ───────────────────────── 网络档核心（--dry 只读 ／ --go 真发） ─────────────────────────
// 2026-11-17 UI 退役令收口：chainCore=唯一网络链（CLI runChain 与 cl-run4 的 submitChainApi 共用）；
// 本层错误一律 throw {exit}（程序化调用方 cl-run4 统一映射退出码），CLI 层再转 process.exit。


async function verifySubmittedTask({ ev, taskId, namingCode, products, awemes, bookName, key, sid, acct, readOnly=false }) {
  const fail = (msg, exit) => Object.assign(new Error(msg), { exit });
    // ⑤ 回查完全成功（裁决 11①；未见=exit 7 禁重试防重复提交）
    let seen = null;
    for (let round=0;round<6&&!seen;round++) {
      for(let page=1;page<=500;page++) {
        const raw=await inPagePost(ev,EP.taskList,JSON.stringify({page,page_size:100}),{envelopeFamily:false});
        const j=JSON.parse(raw),list=(j.data&&(j.data.list||j.data.rows))||[];
        if(j.code!==0||!Array.isArray(list))throw Object.assign(fail('任务清单取数失败，保持提交未知',7),{taskId});
        seen=list.find(x=>String(x.id??x.task_id??'')===String(taskId))||null;
        if(seen||list.length<100||Number(j.data?.total??j.data?.total_count??j.data?.page_info?.total_count)>0&&page*100>=Number(j.data?.total??j.data?.total_count??j.data?.page_info?.total_count))break;
        if(page===500)throw Object.assign(fail('任务清单超上限，未证明任务不存在',7),{taskId});
      }
      if(!seen)await new Promise(r=>setTimeout(r,5000));
    }
    if (!seen) throw Object.assign(fail(`submit 已发出但回查未见任务（task_id=${taskId}）→ 停问人工核对，禁重试防重复提交`, 7), { taskId });
    const seenName = String(seen.task_name ?? seen.name ?? '');
    console.log('[api] 回查命中 ' + JSON.stringify({ id: seen.id ?? seen.task_id, name: seenName.slice(0, 60), status: seen.status }));

    // ⑤.5 参数级回查（P4 事故根治，作者令「所有要填的参数都要回查」）——三层闭环：
    //   ①payload 与页面真身逐键（构建时）②preview 响应回显（②.5，素材/商品/链接/命名码服务端确认）③本段 OcTask/detail 落库核对。
    //   detail=POST /Toutiao/OcTask/detail {id}（2026-11-17 探明）：含 project_name/preview_project_id(账户_抖音号_商品id)，
    //   可核 命名码+商品id；素材/链接平台不回（已由 ②.5 服务端回显覆盖）。
    {
      const checks = {};
      const ncHead = String(namingCode || '').slice(0, 24);
      checks['命名码(list)'] = !!(ncHead && seenName.includes(ncHead));
      const pid = String((products && products[0] && products[0].product_id) || '');
      let det = null;
      try {
        const dRaw = await inPagePost(ev, 'https://cli1.mobgi.com/Toutiao/OcTask/detail', JSON.stringify({ id: Number(taskId) }), { envelopeFamily: false, ms: 30000 });
        det = JSON.parse(dRaw);
      } catch (e) { console.error('[verify] detail 拉取失败（回查降级）：' + String(e).slice(0, 80)); }
      const detJson = det ? JSON.stringify(det) : '';
      if (det && det.code === 0) {
        // Numeric platform states have no established meaning here: require explicit success evidence.
        const projectTotal=Number(seen.project_total),successCount=Number(seen.success_count),failCount=Number(seen.fail_count);
        checks['任务完全成功']=seen.task_status==='finish'&&['project_total','success_count','fail_count'].every(k=>seen[k]!==null&&seen[k]!==undefined&&String(seen[k]).trim()!=='')&&Number.isFinite(projectTotal)&&projectTotal>0&&successCount===projectTotal&&failCount===0;
        checks['命名码(detail)'] = !!(ncHead && detJson.includes(ncHead));
        checks['商品id(detail)'] = !!(pid && detJson.includes(pid));
        checks['抖音号(detail)'] = (awemes || []).map(a => String(a.aweme_id || '')).filter(Boolean).every(id => detJson.includes(id));
      } else {
        checks['detail 可用'] = false;
      }
      checks['素材/链接'] = 'preview回显已核'; // ②.5 已服务端确认，detail 不回这些字段
      for (const [k, v] of Object.entries(checks)) console.log(`[verify] 参数核对 ${k}=${v === true ? '✅' : v === false ? '❌' : v}`);
      const hardBad = Object.values(checks).some(v => v === false);
      if (hardBad) {
        if(!readOnly)ledgerAppend({ bookName, chainKey: key, taskId, strategyId: sid, acct, ok: true, verified: 'params-mismatch', checks });
        throw Object.assign(fail(`submit 已建任务 task_id=${taskId} 但参数级回查对不上（见 [verify] 行）→ 呈报人工核对，禁重试防重复提交`, 7), { taskId });
      }
      if(!readOnly)ledgerAppend({ bookName, chainKey: key, taskId, strategyId: sid, acct, ok: true, verified: true, checks });
    }

  return { ok:true, taskId };
}

async function chainCore({ scheduledAt, port, bookName, namingCode, materials, matIds, groupIds, groupNames, strategyId, go, chainKey, taskName, tplKey, products, autoPath, autoParams, awemes, config, wholePromotionLink, acct = 'A', direct = false, requestId = '', platform = '', bid = '' }) {
  const fail = (msg, exit) => Object.assign(new Error(msg), { exit });
  // 模板 fixture 路由（2026-11-17 P4）：CL_SUBMIT_TPL env 最高 > cl-submit-tpl-<tplKey>.json（如 常规番茄）> CLI 缺省（dry 取证档）。
  //   tplKey 由调用方按「链+平台+账号」拼（B/C 带 -B/-C 后缀——投放账户/抖音号随账号不同，共用 A fixture=错账户）。
  // ⛔ 缺 fixture 一律报错禁发——禁回落默认（九州）fixture 真发（错商品/落地页=大事故）；新平台先 --extract-tpl 取证落 fixture。
  if (direct && (!config || !chainKey || (go && !requestId))) throw fail('submit-config-invalid:direct-context-missing', 4);
  let fx;
  if (config != null || wholePromotionLink) fx = buildRuntimeFixture(config, { strategyId, bookName, wholePromotionLink });
  else {
    const fxPath = process.env.CL_SUBMIT_TPL || (tplKey ? path.join(TMP, `cl-submit-tpl-${tplKey}.json`) : TPL_FILE);
    if (!fs.existsSync(fxPath)) throw fail('submit-template-missing:提交模板 fixture 缺失，当前档未取证；禁止借用其他档', 4);
    fx = JSON.parse(fs.readFileSync(fxPath, 'utf8'));
  }
  const thinTpl = fx.thin, fatTpl = fx.fat;
  // from_create_id=业务策略 ID（cl-run4 存的策略，含本书启动两参/商品——P4 空链接事故根因：曾错用模板 ID 47243）；
  //   fixture meta.strategyId 仅供 dry/取证档兜底，真发必须显式传业务策略 ID。
  const sid = Number(strategyId) || Number(fx.meta && fx.meta.strategyId);
  if (!direct && (!Number.isFinite(sid) || sid <= 0)) throw fail('缺 from_create_id（strategyId 入参与 fixture meta.strategyId 均无）', 2);
  // 真发四闸（P4 事故根治）：业务策略 ID + 商品 + 启动两参 + 素材，缺任一禁发（fixture 固化值=取证样本，直接用=错发）
  if (go) {
    if (!direct && !Number(strategyId)) throw fail(`真发必须显式传业务策略 ID（from_create_id）——fixture meta 兜底(${sid})仅供 dry 取证；错策略=空链接/错商品任务`, 2);
    if (!Array.isArray(products) || !products.length || !products[0].product_id) throw fail('真发缺 selectedProducts（书的商品行）——禁用 fixture 固化商品（取证样本）', 4);
    if (!Array.isArray(awemes) || !awemes.length || !awemes[0].aweme_id) throw fail('真发缺 awemes（书的抖音号行）——禁用 fixture 固化号（取证样本；B 逐本分号必错）', 4);
    if (!wholePromotionLink && (autoPath == null || autoParams == null || !String(autoPath))) throw fail(`真发缺启动两参（autoPath/autoParams）——P4 空链接事故根因，禁发（autoPath=${autoPath} autoParams=${autoParams ? '有' : '空'}）`, 4);
  }

  const record = direct && go && requestId ? openRecoveryStore().read(requestId) : null;
  const zeroDedup = process.env.CL_L4_ZERO_DEDUP === '1';
  const source = chainKey === 'std' || record?.input.opt.accSetContext?.cid ? record : null;
  const expectedIds = source?.prepared?.advertiserIds;
  if (source?.input.opt.accSetContext?.cid && (!Array.isArray(expectedIds) || !expectedIds.length)) {
    throw fail('CID 缺核验后的投放账户清单',4);
  }
  const mediaBook = source?.input.row.l8Follow?.book || bookName;
  const journal = expectedIds ? mediaSubmitJournal(acct,mediaBook,chainKey,platform,expectedIds,source.input.opt.replayRound) : direct ? directSubmitJournal(acct, bookName, chainKey, platform, bid) : submitJournal(acct, sid);
  const transport = await connectSubmitTransport(port);
  const ev = transport.ev || transport.http;
  let submitAttempted = false, submittedTaskId = '', releaseJournal = null;
  try {
    // 素材条目：matIds（选素材人工闸产物）→ Material/Manage/detail 行 → 33 字段条目（detail 无行=存在性核验不过，禁入）
    let mats = materials || null;
    if (!mats && Array.isArray(matIds) && matIds.length) {
      mats = [];
      for (const [index, mid] of matIds.entries()) {
        if (process.env.CL_MAT_KIND === 'carousel') {
          const name = JSON.parse(process.env.CL_MAT_NAMES || '[]')[index];
          const result = await carouselLookup(async body => JSON.parse(await inPagePost(ev,
            'https://cli1.mobgi.com/Toutiao/Carousel/list', JSON.stringify(body), { envelopeFamily: false, ms: 30000 })),
            name, { id: mid });
          if (!result.found) throw fail(`图文素材 ${mid} 名称与 ID 核验失败`, 4);
          mats.push(result.entry);
          continue;
        }
        const raw = await inPagePost(ev, 'https://cli1.mobgi.com/Material/Manage/detail', JSON.stringify({ material_id: Number(mid) }), { envelopeFamily: false, ms: 30000 });
        const j = JSON.parse(raw);
        const row = j && j.data && (j.data.material_id ? j.data : ((j.data.list || [])[0] || null));
        if (!row) throw fail(`素材 ${mid} detail 无行（存在性核验不过）→ 禁提交`, 4);
        mats.push(buildMaterialEntry(row));
      }
      console.log(`[api] 素材条目 ${mats.length} 条已构造（detail→33 字段）`);
    }
    // 2026-11-20 P3：图文组（Carousel）条目——组行复核（P0-B 口径）→ 14 键白名单构造（P0-C）→ 与视频素材合并进 materials
    if (Array.isArray(groupIds) && groupIds.length) {
      mats = mats || [];
      const postJson = async (url, body) => safeParse(await inPagePost(ev, url, JSON.stringify(body), { envelopeFamily: false, ms: 30000 }));
      let skipped = 0;
      for (let gi = 0; gi < groupIds.length; gi++) {
        const gid = Number(groupIds[gi]), gname = String((groupNames || [])[gi] || '');
        const rc = await recheckCarouselGroup(postJson, { groupId: gid, groupName: gname });
        if (rc.status === 'group-not-found') throw fail(`图文组 ${gid}「${gname}」复核 0 行（group-not-found）→ 禁提交`, 4);
        if (rc.status === 'group-deleted') throw fail(`图文组 ${gid}「${gname}」已删（group-deleted）→ 禁提交`, 4);
        const entry = buildCarouselEntry(rc.row);
        if (!entry) {
          skipped++;
          console.error(`[api][warn] 图文组 ${gid}「${gname}」images[0].file_uri 缺失/非 http → 跳过不透传（计数告警）`);
          continue;
        }
        mats.push(entry);
      }
      if (skipped) console.error(`[api][warn] 图文组条目跳过 ${skipped} 条（images[0].file_uri 断言不过）`);
      console.log(`[api] 图文组条目 ${mats.filter(m => m.material_type === 'carousel').length} 条已构造并合并（14 键白名单）`);
    }

    const bookVars = { namingCode, materials: mats, products, autoPath: wholePromotionLink ? null : autoPath, autoParams: wholePromotionLink ? null : autoParams, awemes }; // 五变量（P4 根治＋B 解禁补 awemes）
    const payload = applyBookVars(thinTpl, { ...bookVars, expandGroups: false }); // 薄档：groups 不带三桶（真身对齐）
    if (wholePromotionLink) {
      console.log(`[微链路预览] 整链 ${Object.keys(payload.native_anchor_config.micro_game_path_product_map).length} 行，按商品展示 ${Object.keys(payload.micro_link_config.auto_product_map).length} 行`);
    }
    // ② preview（只读）
    console.log('[api] POST preview …');
    const pv = await requestPreview(ev, envelope(payload));
    const preResp = pv.data || {};
    console.log(`[api] preview ok：${preResp.total_projects} 项目 / ${preResp.account_count} 账户`);
    // 2026-11-18 精度修复（task 3485333「商品不存在」实锤）：preResp 里的截断商品 id 回填真值——
    //   checked_projects/commit_ad_data 全从 preResp 派生，根上修一处全链干净（派生段另有 productIdStr 保类型）。
    repairProductIdPrecision(preResp, products && products[0] && products[0].product_id);

    // ②.5 preview 响应参数回显核对（P4 事故根治·作者令「所有要填的参数都回查」；服务端回显=参数已进项目的权威确认，
    //     事前拦截优于事后回查：回显缺失=参数没进项目 → 禁 submit，一分钱不白花）
    if (go || config != null) {
      const preJson = JSON.stringify(preResp);
      const echo = {
        '命名码': preJson.includes(String(namingCode || '').slice(0, 24)),
        '素材id': (matIds || []).map(String).every(id => preJson.includes(id)),
        '商品id': !!(products && products[0] && preJson.includes(String(products[0].product_id))),
        '抖音号': (awemes || []).map(a => String(a.aweme_id || '')).filter(Boolean).every(id => preJson.includes(id)),
      };
      // 2026-11-20 P3：图文组回显闸——组 id 缺失禁 submit；与勾选不一致（多发/漏发）也禁；并核 组名/图片数/素材类型=carousel 回显
      //   回显形态 dry 实证：carousel_material_list 数组（{material_name,carousel_id,_carousel_source,_local_carousel_id}）；
      //   图片数服务端无回显字段 → imageCountEcho 明示「不存在」，不作闸。
      if (Array.isArray(groupIds) && groupIds.length) {
        const ge = inspectGroupEcho(preResp, groupIds, groupNames);
        echo['组id'] = !ge.missing.length;
        echo['组id一致'] = ge.consistent !== false;
        echo['组名'] = ge.namesEchoed;
        echo['素材类型carousel'] = ge.carouselTyped;
        console.log(`[verify] 图文组回显 missing=${JSON.stringify(ge.missing)} extra=${JSON.stringify(ge.extra)} carouselCount=${ge.carouselCount} carouselTyped=${ge.carouselTyped} 图片数回显=${ge.imageCountEcho ? '存在' : '不存在（服务端无此字段，明示）'}`);
        if (ge.missing.length) throw fail(`preview 回显缺组 id [${ge.missing.join(',')}]——服务端未收到该图文组，禁 submit`, 4);
        if (ge.consistent === false) throw fail(`preview 回显组 id 与勾选不一致（多发 ${JSON.stringify(ge.extra)}）——禁 submit`, 4);
      }
      for (const [k, ok] of Object.entries(echo)) console.log(`[verify] preview 回显核对 ${k}=${ok ? '✅' : '❌'}`);
      const miss = Object.entries(echo).filter(([, ok]) => !ok).map(([k]) => k);
      if (miss.length) throw fail(`preview 响应回显缺失[${miss.join(',')}]——服务端未收到该参数，禁 submit（P4 空链接根治闸）`, 4);
    }

    if (wholePromotionLink) assertWechatPreviewLaunch(preResp, fx.promotionLink);
    else if (go || (autoPath != null && autoParams != null)) assertPreviewLaunch(preResp, autoPath, autoParams);
    const orange = record?.orangeTarget || record?.input.opt.orangeSeedPlan;
    if (orange) assertOrangePreview(preResp, orange.stage, orange.advertisers, orange.page, thinTpl.advertiser_ids);
    const fixedAwemeId = record?.input.opt.fixedAwemeId;
    if (fixedAwemeId && flatRows(preResp).some(row => String(row.douyinId ?? '') !== fixedAwemeId)) {
      throw fail('创量预览存在未使用所选抖音号的项目，禁止提交', 4);
    }

    // ③ checkUnique（只读）
    const dedupe = expectedIds || !zeroDedup ? buildDedupe(thinTpl, preResp) : null;
    if(expectedIds){
      assertMediaEcho(orange?.advertisers || source.input.row.l8Follow?.advertiserIds || expectedIds,expectedIds,
        dedupe.dedupe_projects.map(p=>p.advertiser_id),Object.values(fatTpl.advertiser_ids));
    }
    if (!zeroDedup) {
      console.log('[api] POST checkUnique …');
      const cuRaw = await inPagePost(ev, EP.checkUnique, envelope(dedupe), { envelopeFamily: true });
      const cu = safeParse(cuRaw);
      if (cu.__err || cu.code !== 0) throw fail('checkUnique 失败：' + cuRaw.slice(0, 300), 5);
      const conflict = (cu.data || {}).has_conflict;
      console.log(`[api] checkUnique ok：has_conflict=${conflict}`);
      if (conflict === true || conflict === 1) {
        const seen = new Set();
        const duplicated = dedupe.dedupe_projects.some(row => {
          const key = JSON.stringify([row.advertiser_id, row.project_name]);
          if (seen.has(key)) return true;
          seen.add(key);
          return false;
        });
        const rows = Array.isArray(cu.data.conflicts) ? cu.data.conflicts : [];
        const examples = rows.slice(0, 3).map(row => ({
          account: String(row?.advertiser_id ?? '').slice(0, 32),
          project: String(row?.project_name ?? '').slice(0, 160),
          previewId: String(row?.preview_project_id ?? '').slice(0, 96),
          projectIds: (Array.isArray(row?.conflict_project_ids) ? row.conflict_project_ids : [])
            .map(String).filter(id => /^\d{1,32}$/.test(id)).slice(0, 3),
          selfCollision: row?.self_collision === true,
        }));
        const detail = examples.map(row => `账户 ${row.account || '未返回'}，项目「${row.project || '未返回'}」，预览ID ${row.previewId || '未返回'}`
          + (row.projectIds.length ? `，已有冲突项目ID ${row.projectIds.join('/')}` : '')
          + (row.selfCollision ? '，创量标记为本批冲突' : '')).join('；');
        const error = fail(`项目名冲突：本次预览 ${dedupe.dedupe_projects.length} 项，${duplicated ? '本批内存在同账户同名项目' : '本批内未见同账户同名项目'}。创量返回 ${rows.length} 条冲突${detail ? '。' + detail : ''}。未发送广告提交请求`, 5);
        const advertisers = new Set(dedupe.dedupe_projects.map(row => String(row.advertiser_id)));
        error.projectConflicts = rows.filter(row => advertisers.has(String(row?.advertiser_id))).map(row => ({
          advertiserId: row?.advertiser_id,
          uniqueKey: row?.unique_key,
          projectIds: row?.conflict_project_ids,
        }));
        throw error;
      }
      if (conflict !== false && conflict !== 0) throw fail('checkUnique 缺有效查重结果', 5);
    }

    if (!go) { console.log('[api] DRY 收口（未发 submit，天然零写入）'); return { ok: true, dry: true }; }

    // ── 真写段（P4；CL_SUBMIT_GO=1 双闸，CLI 与程序化同闸） ──
    if (process.env.CL_SUBMIT_GO !== '1') throw fail('真发需 env CL_SUBMIT_GO=1 双闸', 2);
    const key = chainKey || `${bookName}|${strategyId}`;
    const hit = zeroDedup || expectedIds ? null : ledgerCheck(bookName, key, acct, direct ? directPoolSince(acct,chainKey,bid) : 0);
    if (hit) {
      throw fail(`⛔ 12h 内同书同链已有提交（task_id=${hit.taskId} @ ${new Date(hit.t).toISOString()}）→ 不自动重发，停问用户「是否再次提交」`, 5);
    }
    // 2026-11-17 真发正确性坑（P4 发现）：submit body 与 preview 同款四变量替换——
    //   fixture 里的值=取证样本（旧命名码/取证素材/'1'启动参数/取证商品），直接展开=错发。applyBookVars 复用同一替换规则。
    const fatPayload = applyBookVars(fatTpl, { ...bookVars, expandGroups: true }); // 胖档：三桶镜像（submit 展开段）
    let body = buildSubmitBody(fatPayload, preResp, { strategyId: sid, taskName: taskName || fx.meta?.taskName || '<项目名称>', direct, scheduledAt });
    body = repairProductIdPrecision(body, products && products[0] && products[0].product_id); // 兜底：提交体全量再修一遍（防 fixture/派生残余截断变体）
    const submitEnvelope = envelope(body);
    let sbRaw, sb;
    const submitLease = await waitForSubmitSlot();
    try {
      fs.writeFileSync(SUBMIT_CLOCK, '', { mode: 0o600 });
      if(expectedIds){
        const opt=source.input.opt;
        const savedSets=accSetsRead().sets;
        const parent=savedSets.find(entry=>entry.acc===acct && entry.id===bid && entry.chain===chainKey);
        const live=deliveryCidEntry(parent,opt.accSetContext?.cid);
        if(!live || !matchesExecutionDigest(live,opt.accSetContext?.platform,opt.accSetContext?.executionDigest) ||
          !expectedIds.every(id=>live.pool.some(row=>String(row.id)===id)))throw fail('账户档配置已变化，请重新预览',4);
        const records=readMediaRecords();
        const buildFacts=()=>mediaHistory({account:acct,records,history:readPoolHistory(),ignoreId:requestId,chain:chainKey,
          resolveAdvertisers(record) {
            const options=record.input.opt, context=options.accSetContext;
            if (!context?.cid) return;
            const parent=savedSets.find(entry=>entry.acc===acct && entry.id===options.accSet && entry.chain===chainKey);
            const group=deliveryCidEntry(parent,context.cid);
            if (group && matchesExecutionDigest(group,context.platform,context.executionDigest)) return group.pool.map(row=>row.id);
          },
        });
        let facts=buildFacts();
        const titles=new Set([bookName,mediaBook]);
        const repaired=await reconcileMediaHistory([...titles].flatMap(title=>facts(platform,title)),expectedIds,openRecoveryStore(),async()=>{
          const raw=await inPagePost(ev,EP.taskList,JSON.stringify({page:1,page_size:100}),{envelopeFamily:false,ms:5000});
          const parsed=JSON.parse(raw,(_key,value,context)=>
            Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value);
          const rows=parsed?.data?.list || parsed?.data?.rows;
          return parsed?.code===0 && Array.isArray(rows) ? new Set(rows.map(row=>String(row?.id ?? row?.task_id ?? ''))) : new Set();
        });
        if (repaired.length) {
          for (const verified of repaired) {
            const index=records.findIndex(row=>row.id===verified.id);
            if (index>=0) records[index]=verified;
            console.log('[自动核对] 创量已受理，任务 ' + verified.result.taskId + '，历史请求 ' + verified.id);
          }
          facts=buildFacts();
        }
        const legacy=directSubmitJournal(acct,bookName,chainKey,platform,bid).read();
        if(legacy && (!zeroDedup || legacy.status !== 'accepted') && !records.some(r=>r.id===legacy.requestId))throw fail('历史提交缺少媒体账户归属，请核对',6);
        const oldLedgerHit=!zeroDedup && ledgerCheck(bookName,key,acct,0,row=>{
          const receipt=records.find(r=>String(r.result?.submitState?.taskId || r.result?.taskId || '')===String(row.taskId));
          if(!receipt)return true;
          if(receipt.input.row.platform!==platform || receipt.input.row.chain!==chainKey)return false;
          const fact=facts(platform,bookName).find(f=>f.requestId===receipt.id);
          if(opt.replayRound && fact?.accepted && fact.replayRound!==opt.replayRound)return false;
          return !fact || expectedIds.some(id=>covers(fact,id));
        });
        if(oldLedgerHit)throw fail('submit-duplicate-blocked：历史提交命中当前媒体账户或归属待核对',5);
        for(const title of titles) {
          const history = facts(platform,title);
          checkMediaSend(zeroDedup ? history.filter(fact => !fact.accepted || fact.unknown) : history,expectedIds,Date.now(),opt.replayRound);
        }
      }
      if (scheduledAt !== undefined) {
        const note = scheduleError(scheduledAt);
        if (note) throw Object.assign(fail(note, 4), {code:'schedule-invalid'});
      }
      releaseJournal = direct ? journal.begin(requestId, { allowNewRequest: zeroDedup }) : journal.begin(); // Durable unknown BEFORE the network write.
      console.log('[api] POST submit（真写）…');
      submitAttempted = true;
      try { sbRaw = await inPagePost(ev, EP.submit, submitEnvelope, { envelopeFamily: true }); sb = JSON.parse(sbRaw); }
      catch (error) { throw Object.assign(new Error('submit 响应未知，禁止盲重发'), { exit: 6 }); }
    } finally {
      releaseLease(submitLease);
    }
    const taskId = sb.data?.task_id || (direct ? sb.data?.async_task_id || sb.data?.id : '');
    if (sb.__err || sb.code !== 0 || !/^[1-9][0-9]{0,31}$/.test(String(taskId || ''))) {
      throw fail('submit 响应异常（响应未知禁盲重发，先回查定性）：' + sbRaw.slice(0, 300), 6);
    }
    submittedTaskId = taskId;
    if (direct) {
      journal.write({status:'accepted',taskId:String(taskId),previewVerified:true,requestId});
      console.log('[api] submit accepted：task_id=' + taskId);
      return { ok: true, accepted: true, taskId };
    }
    journal.write({status:'unknown',taskId:String(taskId),previewVerified:true});
    console.log('[api] submit ok：task_id=' + taskId);

    await verifySubmittedTask({ ev, taskId, namingCode, products, awemes, bookName, key, sid, acct });
    journal.write({status:'verified',taskId:String(taskId),previewVerified:true});
    return { ok: true, taskId };
  } catch (error) {
    if (submitAttempted) { error.submitAttempted = true; if (submittedTaskId) error.taskId = submittedTaskId; }
    throw error;
  } finally { if(releaseJournal) releaseJournal(); transport.ws?.close(); }
}

export async function reconcileSubmitApi({port,acct,strategyId,namingCode,products,awemes,bookName,chainKey}) {
  const journal=submitJournal(acct,strategyId),fact=journal.read();
  if(!fact?.taskId) return {ok:false,unknown:true,taskId:'',note:'提交请求结果未知且无任务ID，未重发'};
  if(!fact.previewVerified) return {ok:false,unknown:true,taskId:String(fact.taskId),note:'缺原始预览校验事实，仅保留待核对'};
  const transport=await connectSubmitTransport(port);
  const ev=transport.ev || transport.http;
  try { await verifySubmittedTask({ev,taskId:fact.taskId,namingCode,products,awemes,bookName,key:chainKey||'',sid:Number(strategyId),acct,readOnly:true}); journal.write({...fact,status:'verified'});return {ok:true,taskId:String(fact.taskId)}; } finally {transport.ws?.close();}
}

export async function readRecoveryStrategy(port,strategyId,expected=null) {
  const transport=await connectSubmitTransport(port);
  const ev=transport.ev || transport.http;
  const detail=async id=>{const raw=await inPagePost(ev,'https://cli1.mobgi.com/Toutiao/OcBatch/strategyDetail',JSON.stringify({id:Number(id)}),{envelopeFamily:false,ms:30000});const j=safeParse(raw);if(j.code!==0||!j.data?.configAreaData)throw Object.assign(Error('恢复策略详情未命中'),{exit:4});return {...j.data,strategyId:String(id)};};
  try {
    if(strategyId)return await detail(strategyId);
    if(!expected?.strategyName||!expected.createdAt)throw Object.assign(Error('缺原始策略查询证据'),{exit:4});
    const found=[];
    for(let page=1;page<=500;page++){
      const raw=await inPagePost(ev,'https://cli1.mobgi.com/Toutiao/OcBatch/strategyList',JSON.stringify({page,page_size:100}),{envelopeFamily:false,ms:30000});const j=safeParse(raw);
      if(j.code!==0||!Array.isArray(j.data?.list))throw Object.assign(Error('策略清单未完整读取'),{exit:4});
      const rows=j.data.list;
      for(const row of rows){if(row.strategyName!==expected.strategyName)continue;const t=typeof row.create_time==='number'?(row.create_time>1e12?row.create_time:row.create_time*1000):Date.parse(String(row.create_time||'').replace(' ','T'));if(!Number.isFinite(t)||t<expected.createdAt-5000||t>expected.createdAt+15*60e3)continue;found.push(row);}
      if(rows.length<100||Number(j.data.total_count)>0&&page*100>=Number(j.data.total_count))break;
      if(page===500)throw Object.assign(Error('策略清单超上限，结果未知'),{exit:4});
    }
    if(found.length!==1)throw Object.assign(Error('精确策略候选非唯一或未见，保持结果未知，未重新保存'),{exit:4});
    return await detail(found[0].strategyId);
  } finally {transport.ws?.close();}
}

/** 程序化入口（cl-run4 runSubmitChain 消费；UI 退役后生产终点=本函数）：
 *  { port, bookName, namingCode, matIds, chainKey, strategyId, dry }
 *  matIds=选素材人工闸产物（必给；detail 取条目）；dry=true 只跑 preview+checkUnique 零写入；
 *  真发另需 env CL_SUBMIT_GO=1 双闸。错误 throw {exit}（2 用法／3 连接／4 构造或素材缺失／5 预检或防重／6 submit 异常／7 回查未见）。 */
/** 程序化入口（cl-run4 runSubmitChain 消费；UI 退役后生产终点=本函数）：
 *  { port, bookName, namingCode, matIds, groupIds, groupNames, chainKey, strategyId, dry, tpl, products, autoPath, autoParams }
 *  strategyId=业务策略 ID（from_create_id，真发必传）；products=书的商品行 selectedProducts；
 *  autoPath/autoParams=启动两参（P4 空链接事故根治）；matIds=选素材人工闸产物；groupIds=图文组闸产物（P3，与 matIds 至少其一）。 */
export async function submitChainApi({ scheduledAt, port, bookName, namingCode, matIds, groupIds, groupNames, chainKey, strategyId, dry, tpl, products, autoPath, autoParams, awemes, config, wholePromotionLink, acct, direct = false, requestId = '', platform = '', bid = '' }) {
  if (!port || !bookName) throw Object.assign(new Error('submitChainApi 缺 port/bookName'), { exit: 2 });
  const hasMats = Array.isArray(matIds) && matIds.length, hasGroups = Array.isArray(groupIds) && groupIds.length;
  if (!hasMats && !hasGroups) throw Object.assign(new Error('缺素材：须经「选素材」人工闸给 matIds 或 groupIds（空素材禁提交，防模板原素材误上）'), { exit: 4 });
  return chainCore({ scheduledAt, port, bookName, namingCode, matIds: hasMats ? matIds : [], groupIds: hasGroups ? groupIds : [], groupNames: groupNames || [], strategyId: strategyId || 0, go: !dry, chainKey: chainKey || '', tplKey: tpl || '', products, autoPath, autoParams, awemes, config, wholePromotionLink, acct: acct || 'A', direct, requestId, platform, bid });
}

// CLI 网络档包装（退出码=文档契约；逻辑全在 chainCore）
// 2026-11-17 P4 根治后 CLI 真发四变量通道：CL_SUBMIT_NC=命名码／CL_SUBMIT_PRODUCTS=商品行 JSON／CL_LINK=启动两参（'?‘拆）。
async function runChain({ port, bookName, matFile, strategyId, go }) {
  const materials = matFile ? JSON.parse(fs.readFileSync(matFile, 'utf8')) : null;
  const namingCode = process.env.CL_SUBMIT_NC || `【T汪自立-B${bookName.replace(/[，,]/g, '').slice(0, 8)}-P九州-PF中短-E抖大】`; // 占位仅供 dry；真发由 go 闸要求 CL_SUBMIT_NC
  if (go && !process.env.CL_SUBMIT_NC) { console.error('真发缺 env CL_SUBMIT_NC（本书命名码）——禁用占位命名码真发'); process.exit(2); }
  let products = null;
  try { products = process.env.CL_SUBMIT_PRODUCTS ? JSON.parse(process.env.CL_SUBMIT_PRODUCTS) : null; } catch { console.error('CL_SUBMIT_PRODUCTS 非法 JSON'); process.exit(2); }
  let awemes = null;
  try { awemes = process.env.CL_SUBMIT_AWEMES ? JSON.parse(process.env.CL_SUBMIT_AWEMES) : null; } catch { console.error('CL_SUBMIT_AWEMES 非法 JSON'); process.exit(2); }
  const link = process.env.CL_LINK || '';
  const q = link.indexOf('?');
  const autoPath = link ? (q >= 0 ? link.slice(0, q) : link) : null;
  const autoParams = link ? (q >= 0 ? link.slice(q + 1) : '') : null;
  try {
    return await chainCore({ port, bookName, namingCode, materials, strategyId, go, chainKey: `${bookName}|${strategyId}`, products, autoPath, autoParams, awemes, acct: process.env.CL_SUBMIT_ACC || 'A' });
  } catch (e) {
    console.error(String((e && e.message) || e));
    process.exit((e && e.exit) || 2);
  }
}

// ───────────────────────── CLI ─────────────────────────

async function verifyMat(port, dumpFile) {
  const { goldSub } = extractGolden(dumpFile);
  const goldEntry = goldSub.material_config.groups[0].materials[0];
  const mid = goldEntry.material_id;
  const transport = await connectSubmitTransport(port);
  const ev = transport.ev || transport.http;
  try {
    const raw = await inPagePost(ev, 'https://cli1.mobgi.com/Material/Manage/detail', JSON.stringify({ material_id: mid }), { envelopeFamily: false, ms: 30000 });
    const j = JSON.parse(raw);
    const row = (j.data && (j.data.material_id ? j.data : ((j.data.list || [])[0] || null)));
    if (!row) { console.error('detail 无行: ' + raw.slice(0, 200)); process.exit(4); }
    const got = buildMaterialEntry(row);
    const diffs = deepDiff(got, goldEntry, 'mat');
    if (diffs.length) {
      console.log(`❌ 材料条目不符（material_id=${mid}，前 ${diffs.length} 处）：`);
      for (const x of diffs) console.log('   ' + x);
      console.log('[detail 行键] ' + Object.keys(row).join(','));
      process.exit(4);
    }
    console.log(`✅ 材料条目逐键一致（material_id=${mid}，detail 行 → 33 字段映射验收通过）`);
    return 0;
  } finally { transport.ws?.close(); }
}

const argv = process.argv.slice(2);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) try {
  if (argv[0] === '--verify-golden') {
    process.exit(verifyGolden(argv[1] || path.join(TMP, 'cl-submit-dump-救活未婚夫后_我退婚了.json')));
  } else if (argv[0] === '--verify-mat') {
    if (!argv[1]) { console.error('用法: --verify-mat <port> [dump]'); process.exit(2); }
    process.exit(await verifyMat(+argv[1], argv[2] || path.join(TMP, 'cl-submit-dump-救活未婚夫后_我退婚了.json')));
  } else if (argv[0] === '--extract-tpl') {
    extractTpl(argv[1] || path.join(TMP, 'cl-submit-dump-救活未婚夫后_我退婚了.json'), argv[2] || TPL_FILE);
  } else if (argv[0] === '--dry' || argv[0] === '--go') {
    const [, portArg, bookName, matFile, sidArg] = argv;
    if (!portArg || !bookName) { console.error('用法: --dry|--go <port> <bookName> <matJsonFile|-> [strategyId]'); process.exit(2); }
    await runChain({ port: +portArg, bookName, matFile: matFile && matFile !== '-' ? matFile : null, strategyId: +sidArg || (JSON.parse(fs.readFileSync(TPL_FILE, 'utf8')).meta?.strategyId) || 47255, go: argv[0] === '--go' });
  } else {
    console.error('用法: --verify-golden [dump] | --extract-tpl [dump] [out] | --dry <port> <book> <matJson|-> [strategyId] | --go …（需 CL_SUBMIT_GO=1）');
    process.exit(2);
  }
} catch (e) {
  console.error(String((e && e.message) || e));
  process.exit(e.exit || 2);
}
