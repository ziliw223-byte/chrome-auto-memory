// runner/tmp/cfg2thin.mjs —— cfg→thin 映射器（2026-11-18 终极根治：UI 序列化变换逆向；A/B 两对真值 0 差异判据）
// 空容器形状（[] vs {}）平台不校验（A[]/B{} 双双验收实证）——校验器按空形等价处理。
import fs from 'node:fs';

const snake = s => String(s).replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const pickSnake = (o, keys) => { const out = {}; for (const k of keys) if (o && o[k] !== undefined) out[snake(k)] = o[k]; return out; };
const perAccount = (list, sel, mapFn) => {
  const out = {};
  for (const r of sel) {
    const src = (list || []).find(x => x.advertiserId === r.advertiser_id) || (list || [])[0] || {};
    out[String(r.advertiser_id)] = mapFn(src);
  }
  return out;
};

// 组合键展开（2026-11-18 双对实证）：account 维度 true→逐户一组、false→1 组（户字段空）；
// aweme 维度 true→组内带号、false→空串；project_name=商品名_抖音号名（与 fat 镜像同公式）；materials=运行时五变量。
function buildGroups(cfg, materials) {
  const dims = (cfg.creativeConfig || {}).aggregationDimensions || {};
  const sm = cfg.selectedMicroApp || {};
  const prod0 = (cfg.selectedProducts || [])[0] || {};
  const aw0 = (cfg.selectedAwemes || [])[0] || {};
  const sel = cfg.selectAccountList || [];
  const rows = dims.account ? sel : [{}];
  return rows.map((r, i) => ({
    group_index: i, project_id: 'idx-' + i,
    project_name: `${prod0.name || ''}_${aw0.aweme_name || ''}`,
    advertiser_id: dims.account ? String(r.advertiser_id) : '',
    account_id: dims.account ? String(r.advertiser_id) : '',
    app_id: sm.instance_id, app_name: sm.name,
    product_id: prod0.product_id, product_name: prod0.name,
    aweme_id: dims.aweme ? aw0.aweme_id : '', aweme_name: dims.aweme ? aw0.aweme_name : '',
    package_name: '', starTaskIds: [], materialTab: 'video', starTaskInfos: [],
    materials, star_task_id_list: [],
  }));
}

export function buildThin(cfg, opts = {}) {
  const materials = opts.materials || [];
  const t = {};
  const sel = cfg.selectAccountList || [];
  // ── 账户五件套 ← selectAccountList ──
  t.account_ids = sel.map(r => r.media_account_id);
  t.advertiser_ids = {}; t.account_remarks = {}; t.account_remarks_oceanengine = {}; t.account_maps = {};
  for (const r of sel) {
    t.advertiser_ids[String(r.media_account_id)] = r.advertiser_id;
    t.account_remarks[String(r.media_account_id)] = r.remark || '';
    t.account_remarks_oceanengine[String(r.media_account_id)] = r.advertiser_note || '';
    t.account_maps[String(r.advertiser_id)] = { advertiser_id: r.advertiser_id, media_account_id: r.media_account_id, advertiser_nick: r.advertiser_nick };
  }
  // ── 命名/商品信息（SAME 分配=单条广播；带 advertiserId=按户钉选）──
  const nrc = cfg.namingRuleConfig || {};
  t.naming_rule = {
    config: { allocation_method: nrc.allocationMethod },
    account_data: perAccount(nrc.list || [], sel, r => ({
      project_name: r.projectName, dynamic_start_no: r.dynamicStartNo,
      is_random_suffix: r.isRandomSuffix, is_automatic_truncation: r.isAutomaticTruncation, wildcards_id: r.wildcardsId,
    })),
  };
  const pic = cfg.productInfoConfig || {};
  t.product_info = {
    config: { allocation_method: pic.allocationMethod },
    account_data: perAccount(pic.list || [], sel, r => ({
      title: r.title, image_list: r.imageList, image_ids: [], // 2026-11-18 双对实证：image_ids 恒空数组
      selling_points: r.selling_points, call_to_action_buttons: r.call_to_action_buttons, source: r.customAwemeName,
    })),
  };
  // ── 素材/标题/定向 ──
  const cc = cfg.creativeConfig || {};
  t.material_config = {
    materialSources: cc.materialSources, aggregationDimensions: cc.aggregationDimensions,
    guideVideoMode: cc.guideVideoMode, video_hp_visibility: cc.videoHpVisibility,
    aigc_dynamic_creative_switch: 'OFF', original_video_title: cc.originalVideoTitle,
    upload_target: cc.uploadTarget, ebp_advertiser_id: cc.ebpAdvertiserId || cfg.advertiserId,
    groups: buildGroups(cfg, materials), unmatched: cc.unmatched,
  };
  const tc = cfg.titleConfig || {};
  t.title_config = {
    config: tc.config, accountTitlePackage: [], dynamicTitleRuleConfig: [],
    title_package: tc.titlePackage, account_title_package: [],
  };
  const tg = cfg.targetingConfig || {};
  t.audience_config = {
    mode: tg.mode, allocation_method: tg.allocationMethod, audience_package_ids: tg.audiencePackageIds,
    account_audience_map: tg.accountAudienceMap, selected_packages: (tg.selectedPackages || []).map(p => ({ id: p.id, name: p.name })),
  };
  t.audience_package_name = (tg.selectedPackages || [])[0] ? tg.selectedPackages[0].name : '';
  // ── 小程序/原生锚点/落地页 ──
  const sma = cfg.selectedMicroApp || {};
  t.selected_micro_app = { ...sma, micro_app_instance_id: sma.instance_id, app_name: sma.name };
  const na = cfg.nativeAnchor || {};
  t.native_anchor_config = pickSnake(na, ['type', 'matchMode', 'selectedAnchors', 'selectedAnchorMap', 'accountNativeAnchorList', 'selectedTemplate', 'selectedTemplateMap', 'microGamePathSource', 'microGamePaths']);
  const lp = cfg.landingPage || {};
  t.landing_page_config = {
    source: lp.source, config_mode: lp.configMode, selected_pages: lp.selectedPages, account_page_map: lp.accountPageMap,
    selected_template: lp.selectedTemplate,
    account_manual_link_list: (lp.accountManualLinkList || []).filter(r => r.url), // wire 丢空行（双对实证）
    account_manual_link_map: {}, manual_links: (lp.manualLinks || []).filter(r => r.value),
  };
  t.landing_page_name = ((lp.selectedPages || [])[0] || {}).name || '';
  // ── 商品/抖音 ──
  t.selectedProducts = (cfg.selectedProducts || []).map(p => ({ ...p, source_advertiser_id: cfg.advertiserId }));
  t.awemes = (cfg.selectedAwemes || []).map(a => ({ aweme_id: a.aweme_id, aweme_name: a.aweme_name }));
  // ── micro_link_config ──
  const ml = cfg.microLink || {};
  t.micro_link_config = pickSnake(ml, ['method', 'source', 'workbench', 'matchMode', 'selectedLinks', 'selectedLinkMap', 'accountMiniProgramUrl', 'manualUrl', 'manualUrlList', 'manualUrlMap', 'autoMatchMode', 'autoPath', 'autoParams']);
  // ── 监控/其它设置 ──
  const mn = cfg.monitor || {};
  t.monitor_config = pickSnake(mn, ['source', 'originSource', 'dataTrackMethod', 'configMode', 'selectedMonitors', 'accountMonitorLinkList', 'projectMonitorMap', 'excludeAccountsSelect', 'filter_used', 'same_allocation_data_range']);
  t.other_settings = { commentManage: (cfg.otherSettings || {}).commentManage };
  t.track_url_setting = { source: 'off', origin_source: '', data_track_method: mn.dataTrackMethod, config_mode: ml.autoMatchMode, selected_monitors: mn.selectedMonitors, account_monitor_link_list: mn.accountMonitorLinkList, project_monitor_map: {}, filter_used: mn.filter_used, same_allocation_data_range: mn.same_allocation_data_range };
  // 常量段（双对实证；同模板族内恒定）
  t.marketing_scene_name = '短视频+图文';
  t.is_comment_disable = 'OFF';
  t.schedule_type = 'SCHEDULE_FROM_NOW';
  t.start_time = ''; t.end_time = ''; t.schedule_time = '';
  t.selectedProductsByAccount = {};
  t.track_types = 'MINI_PROGRAME_API';
  t.selectedApp = null;
  t.selected_micro_app_map = {};
  t.micro_app_instance_id = sma.instance_id;
  t.micro_app_name = sma.name;
  // ── 标量段 ──
  t.gen_rule = cfg.projectGenRule;
  t.product_config_mode = cfg.appConfigMode;
  t.workbench_source = cfg.workbenchSource;
  t.advertiser_id = cfg.advertiserId;
  t.advertiser_nick = cfg.advertiserNick;
  t.old_advertiser_id = cfg.oldAdvertiserId;
  t.platform_id = cfg.platformId;
  t.aweme_config_mode = cfg.awemeConfigMode;
  t.identity_type = 'douyin';
  t.ad_type = cfg.adType;
  t.marketing_purpose = cfg.marketingPurpose;
  t.marketing_scene = cfg.marketingScene;
  t.delivery_medium = cfg.deliveryMedium;
  t.micro_product_type = cfg.microProductType;
  t.micro_workbench_source = cfg.microWorkbenchSource;
  t.micro_select_mode = cfg.microSelectMode;
  t.micro_promotion_type = cfg.deliveryMedium;
  t.product_source = cfg.productSource;
  t.sub_goal = ''; // 双对实证：wire 恒空（cfg.subGoal='download' 被丢弃）
  t.sub_goal_name = '';
  t.budget = cfg.dailyBudget;
  t.budget_mode = 'BUDGET_MODE_DAY';
  const bc = cfg.bidConfig || {};
  t.bid_type = bc.strategy;
  t.bid_mode = bc.bidMode;
  t.roi_mode = bc.roiMode;
  t.bid_amount = bc.fixedValue;
  t.bid_strategy_name = '稳定成本';
  t.bid_config = bc;
  if (bc.roiFixedValue !== undefined) t.roi_goal = bc.roiFixedValue; // B 有 ROI 目标才带（A 无此键，双对实证）
  t.deep_bid_type = cfg.deep_bid_type;
  t.external_action = cfg.external_action;
  t.deep_external_action = cfg.deep_external_action;
  t.deep_optimize_goal_name = ({ AD_CONVERT_TYPE_PURCHASE_ROI: '付费ROI' })[cfg.deep_external_action] ?? '';
  t.optimize_goal_name = '付费';
  t.convert_target_name = '付费';
  t.marketing_goal = 'VIDEO_AND_IMAGE';
  t.landing_type = 'MICRO_GAME';
  t.pricing = 'PRICING_OCPM';
  t.comment_manage = (cfg.otherSettings || {}).commentManage;
  return t;
}

const isMain = process.argv[1] && /cfg2thin\.mjs$/.test(process.argv[1]);
if (isMain) {
  const [cfgF, outF] = process.argv.slice(2);
  const thin = buildThin(JSON.parse(fs.readFileSync(cfgF, 'utf8')));
  fs.writeFileSync(outF, JSON.stringify(thin));
  console.log('[cfg2thin] 落盘', outF, '键数', Object.keys(thin).length);
}
