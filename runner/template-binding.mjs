export const normalizeTemplateName = value => String(value || '').replace(/[-－—\s]/g, '');
export function resolveTemplate(rows, wanted, { bindingId = '', allowMissing = false } = {}) {
  const list = Array.isArray(rows) ? rows : [], name = String(wanted || '').trim();
  if (!name) throw new Error('template-name-required');
  const exact = list.filter(row => row && row.strategyName === name);
  const candidates = exact.length ? exact : list.filter(row => row && normalizeTemplateName(row.strategyName) === normalizeTemplateName(name));
  if (candidates.length > 1) throw new Error('template-ambiguous: ' + name);
  if (!candidates.length) {
    if (allowMissing) return { row: null, name: '', mode: 'none' };
    throw new Error('template-missing: ' + name);
  }
  const row = candidates[0], id = String(row.strategyId || '');
  if (!id) throw new Error('template-id-missing: ' + name);
  if (bindingId && id !== String(bindingId)) throw new Error('template-binding-changed: ' + name);
  return { row, name: String(row.strategyName), mode: exact.length ? 'exact' : 'normalized', strategyId: id, route: 'zy' };
}
export function supportsWholePromotionLink(anchor) {
  return anchor?.microGamePathSource === 'manual' && anchor.microGamePathMode === 'by_product';
}

export function assertTemplateStructure(detail, name = '', { wholePromotionLink = false } = {}) {
  const cfg = detail?.configAreaData;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('template-config-missing: ' + name);
  if (!Array.isArray(cfg.selectAccountList) || !cfg.selectAccountList.length || cfg.selectAccountList.some(row => !String(row?.advertiser_id || '').trim())) throw new Error('template-account-structure-invalid: ' + name);
  // Execution supplies the book product; the account and miniapp nodes must be structurally usable.
  if (!cfg.selectedMicroApp || !String(cfg.selectedMicroApp.instance_id || cfg.selectedMicroApp.micro_app_instance_id || '').trim() || !String(cfg.selectedMicroApp.name || cfg.selectedMicroApp.app_name || '').trim()) throw new Error('template-miniapp-missing: ' + name);
  if (wholePromotionLink && !supportsWholePromotionLink(cfg.nativeAnchor)) {
    throw new Error('微链路模板「' + name + '」须将路径参数设置为「手动填写」和「按商品」');
  }
  return cfg;
}
