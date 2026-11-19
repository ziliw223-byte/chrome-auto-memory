// Build each submission from the exact final strategy config; never borrow platform/account fixtures.
import { buildThin } from './cfg2thin.mjs';
const copy = value => JSON.parse(JSON.stringify(value));
const invalid = code => { throw Object.assign(new Error('submit-config-invalid:' + code), { exit: 4 }); };
const present = value => value !== undefined && value !== null && String(value).trim() !== '';
export function buildRuntimeFixture(config, { strategyId = '', bookName = '' } = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) invalid('config-missing');
  const cfg = copy(config), accounts = cfg.selectAccountList;
  if (!Array.isArray(accounts) || !accounts.length || accounts.some(a => !present(a?.advertiser_id) || !present(a?.media_account_id))) invalid('account-map-missing');
  if (new Set(accounts.map(a => String(a.advertiser_id))).size !== accounts.length || new Set(accounts.map(a => String(a.media_account_id))).size !== accounts.length) invalid('account-map-duplicate');
  if (!present(cfg.selectedMicroApp?.instance_id) || !present(cfg.selectedMicroApp?.name)) invalid('miniapp-missing');
  if (!Array.isArray(cfg.selectedProducts) || !cfg.selectedProducts.length || cfg.selectedProducts.some(p => !present(p?.product_id))) invalid('products-missing');
  if (!Array.isArray(cfg.selectedAwemes) || !cfg.selectedAwemes.length || cfg.selectedAwemes.some(a => !present(a?.aweme_id))) invalid('awemes-missing');
  if (!present(cfg.microLink?.autoPath) || cfg.microLink.autoParams == null) invalid('launch-missing');
  if (!Array.isArray(cfg.targetingConfig?.selectedPackages)) invalid('audience-source-missing');
  if (cfg.titleConfig?.titlePackage === undefined) invalid('title-source-missing');
  if (!Array.isArray(cfg.namingRuleConfig?.list) || !cfg.namingRuleConfig.list.length) {
    if (!present(cfg.namingRule?.projectName)) invalid('naming-missing');
    cfg.namingRuleConfig = { ...cfg.namingRuleConfig, list: [{ ...cfg.namingRule, projectName: cfg.namingRule.projectName }] };
  }
  const thin = copy(buildThin(cfg)), fat = copy(thin);
  fat.audience_config.selected_packages = copy(cfg.targetingConfig.selectedPackages);
  fat.title_config.titlePackage = copy(cfg.titleConfig.titlePackage);
  return { source: 'final-strategy-config-v1', meta: { strategyId: String(strategyId), book: String(bookName) }, thin, fat };
}
const queryEntries = value => JSON.stringify([...new URLSearchParams(String(value)).entries()].sort((a,b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])));
export function assertPreviewLaunch(preview, autoPath, autoParams) {
  if (!present(autoPath) || autoParams == null) invalid('launch-missing');
  const groups = preview?.preview_area?.projectsByAccount;
  const rows = Array.isArray(groups) ? groups.flatMap(a => Array.isArray(a.projects) ? a.projects : []) : [];
  if (!rows.length || rows.some(r => String(r.microStartPath ?? '') !== String(autoPath) || r.microStartParams == null || queryEntries(r.microStartParams) !== queryEntries(autoParams)))
    throw Object.assign(new Error('preview-launch-mismatch:启动页面或完整启动参数回显不一致，禁止提交'), { exit: 4 });
  return true;
}
