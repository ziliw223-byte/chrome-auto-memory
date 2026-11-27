// Build each submission from the exact final strategy config; never borrow platform/account fixtures.
import { buildThin } from './cfg2thin.mjs';
const copy = value => JSON.parse(JSON.stringify(value));
const invalid = code => { throw Object.assign(new Error('submit-config-invalid:' + code), { exit: 4 }); };
const present = value => value !== undefined && value !== null && String(value).trim() !== '';
// Strategy details may carry the scalar rule, per-account rules, or both.
export function projectNamingRules(config) {
  const rules = config.namingRule == null ? [] : [config.namingRule];
  const list = config.namingRuleConfig?.list;
  if (Array.isArray(list)) rules.push(...list);
  if (!rules.length || rules.some(rule => !rule || typeof rule !== 'object' || Array.isArray(rule))) {
    throw new Error('template-project-naming-invalid');
  }
  return rules;
}
function splitPromotionLink(link) {
  const separator = link.indexOf('?');
  return separator === -1
    ? { path: link, params: '' }
    : { path: link.slice(0, separator), params: link.slice(separator + 1) };
}
export function buildRuntimeFixture(config, { strategyId = '', bookName = '', wholePromotionLink = false } = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) invalid('config-missing');
  const cfg = copy(config), accounts = cfg.selectAccountList;
  if (!Array.isArray(accounts) || !accounts.length || accounts.some(a => !present(a?.advertiser_id) || !present(a?.media_account_id))) invalid('account-map-missing');
  if (new Set(accounts.map(a => String(a.advertiser_id))).size !== accounts.length || new Set(accounts.map(a => String(a.media_account_id))).size !== accounts.length) invalid('account-map-duplicate');
  if (!present(cfg.selectedMicroApp?.instance_id) || !present(cfg.selectedMicroApp?.name)) invalid('miniapp-missing');
  if (!Array.isArray(cfg.selectedProducts) || !cfg.selectedProducts.length || cfg.selectedProducts.some(p => !present(p?.product_id))) invalid('products-missing');
  if (!Array.isArray(cfg.selectedAwemes) || !cfg.selectedAwemes.length || cfg.selectedAwemes.some(a => !present(a?.aweme_id))) invalid('awemes-missing');
  let promotionLink;
  if (wholePromotionLink) {
    const anchor = cfg.nativeAnchor;
    if (anchor?.microGamePathSource !== 'manual' || anchor.microGamePathMode !== 'by_product') invalid('wechat-launch-mode');
    const links = accounts.map(a => anchor.microGamePathProductMap?.[`${a.advertiser_id}|0`]);
    promotionLink = links[0];
    if (typeof promotionLink !== 'string' || !promotionLink.trim() || links.some(link => link !== promotionLink)) invalid('wechat-launch-map');
  } else if (!present(cfg.microLink?.autoPath) || cfg.microLink.autoParams == null) invalid('launch-missing');
  if (!Array.isArray(cfg.targetingConfig?.selectedPackages)) invalid('audience-source-missing');
  if (cfg.titleConfig?.titlePackage === undefined) invalid('title-source-missing');
  if (!Array.isArray(cfg.namingRuleConfig?.list) || !cfg.namingRuleConfig.list.length) {
    if (!present(cfg.namingRule?.projectName)) invalid('naming-missing');
    cfg.namingRuleConfig = { ...cfg.namingRuleConfig, list: [{ ...cfg.namingRule, projectName: cfg.namingRule.projectName }] };
  }
  const thin = copy(buildThin(cfg));
  if (wholePromotionLink) {
    const launch = splitPromotionLink(promotionLink);
    const keys = accounts.map(a => `${a.advertiser_id}|0`);
    Object.assign(thin.native_anchor_config, {
      micro_game_path_mode: 'by_product',
      micro_game_path_project_map: {},
      micro_game_path_product_map: Object.fromEntries(keys.map(key => [key, promotionLink])),
    });
    Object.assign(thin.micro_link_config, {
      auto_match_mode: 'by_product',
      auto_product_map: Object.fromEntries(keys.map(key => [key, launch])),
    });
    delete thin.micro_link_config.auto_path;
    delete thin.micro_link_config.auto_params;
  }
  const fat = copy(thin);
  fat.audience_config.selected_packages = copy(cfg.targetingConfig.selectedPackages);
  fat.title_config.titlePackage = copy(cfg.titleConfig.titlePackage);
  return { source: 'final-strategy-config-v1', meta: { strategyId: String(strategyId), book: String(bookName) }, thin, fat, promotionLink };
}
const queryEntries = value => JSON.stringify([...new URLSearchParams(String(value)).entries()].sort((a,b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])));
export function assertPreviewLaunch(preview, autoPath, autoParams) {
  if (!present(autoPath) || autoParams == null) invalid('launch-missing');
  const groups = preview?.preview_area?.projectsByAccount;
  const rows = Array.isArray(groups) ? groups.flatMap(a => Array.isArray(a.projects) ? a.projects : []) : [];
  const expectedParams = queryEntries(autoParams);
  const mismatch = rows.findIndex(row => {
    return String(row?.microStartPath ?? '') !== String(autoPath) || row?.microStartParams == null || queryEntries(row.microStartParams) !== expectedParams;
  });
  if (!rows.length || mismatch >= 0) {
    const row = rows[mismatch];
    const detail = rows.length
      ? `项目 ${mismatch + 1}/${rows.length}：路径${!present(row?.microStartPath) ? '缺失' : row.microStartPath === autoPath ? '一致' : '不同'}，参数${row?.microStartParams == null ? '缺失' : queryEntries(row.microStartParams) === expectedParams ? '一致' : '不同'}`
      : '没有项目回显';
    throw Object.assign(new Error('preview-launch-mismatch:' + detail + '，禁止提交'), { exit: 4 });
  }
  return true;
}

export function assertWechatPreviewLaunch(preview, promotionLink) {
  const fail = detail => {
    throw Object.assign(new Error('preview-launch-mismatch:微链路' + detail + '，禁止提交'), { exit: 4 });
  };
  const groups = preview?.preview_area?.projectsByAccount;
  const rows = Array.isArray(groups) ? groups.flatMap(group => group?.projects || []) : [];
  const committed = preview?.commit_ad_data?.payload?.projects;
  if (!present(promotionLink) || !rows.length) fail('缺完整推广链接或项目回显');
  if (!Array.isArray(committed) || committed.length !== rows.length) fail('预览与提交数据项目数不一致');

  const counts = new Map();
  for (const [index, row] of rows.entries()) {
    const accountId = String(row?.accountId ?? '');
    const links = Object.entries(row?.doc?.native_anchor_config?.micro_game_paths || {});
    if (!accountId || links.length !== 1 || links[0][0] !== accountId || links[0][1] !== promotionLink) {
      fail(`预览项目 ${index + 1}/${rows.length} 的账户或整链回显不一致`);
    }
    counts.set(accountId, (counts.get(accountId) || 0) + 1);
  }
  for (const [index, project] of committed.entries()) {
    const links = Object.entries(project?.native_anchor_config?.micro_game_paths || {});
    const [accountId, link] = links[0] || [];
    const count = counts.get(accountId);
    if (links.length !== 1 || !count || link !== promotionLink) {
      fail(`提交数据项目 ${index + 1}/${committed.length} 的账户或整链回显不一致`);
    }
    counts.set(accountId, count - 1);
  }
  return true;
}
