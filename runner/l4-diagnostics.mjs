// Raw runner output is inspected in memory; only fixed vocabulary is returned.
import { randomUUID } from 'node:crypto';
const STATES = new Set(['not-sent', 'unknown', 'saved', 'verified']);
const STAGES = new Set(['init', 'api-save-request', 'api-save-accepted', 'api-account-verification', 'api-save-failed', 'api-verified', 'ui-save-request', 'ui-save-accepted', 'ui-result', 'legacy-unmarked', 'legacy-init', 'legacy-save-request', 'legacy-save-accepted', 'legacy-save-adopted', 'legacy-detail-verification', 'legacy-verified']);
const SIGNALS = new Set(['SIGTERM', 'SIGKILL', 'SIGABRT', 'SIGSEGV', 'SIGINT']);
const CUSTOMER_MESSAGES = [
  [/未核验到所选抖音号|已不在广告账户.*授权清单/, '抖音号授权核验未通过。请核对实际执行的广告账户已获得该抖音号的投放授权。'],
  [/抖音账号检测异常|抖音号.*风险/, '所选抖音号未通过风险检查。请在创量确认该号状态。'],
  [/目标抖音号不足|getIesAccountSearch 空返回|模板无预绑抖音号/, '找不到可用的抖音号。请核对模板绑定和广告账户的授权清单。'],
  [/平台缺已配置小程序|平台无小程序映射|所选档.*缺.*小程序/, '当前档缺少该平台的小程序配置。请核对 L1 平台配置与 L4 投放档。'],
  [/名字精确命中 0 条|须唯一才可改写/, '无法在创量资产中唯一定位小程序。请核对当前组织的小程序资产。'],
  [/模板策略未找到|策略行未命中|模板未找到|template-binding/, '找不到指定的策略模板。请核对 L4 模板绑定和创量模板名称。'],
  [/template-list-incomplete/, '创量模板列表未完整加载。请检查创量连接和登录状态。'],
  [/template-project-naming-invalid/, '模板缺少可用的项目命名规则。请在创量检查模板。'],
  [/商品查询范围内未找到原商品 ID|创量快照未同步\/停更|行未进快照/, '未查到本次指定的商品 ID。请在同一创量商品库检索书名并核对商品 ID，确认可查后再试。'],
  [/缺少已分配的商品 ID|未找到已分配的商品 ID|缺 ebpid|模板无预绑商品/, '商品配置缺失或未找到商品。请核对当前档的商品库、商品 ID 和模板商品。'],
  [/商品(?:精确同名|全名前缀|前缀).*撞名/, '商品库中存在多个匹配商品。请核对完整书名和商品 ID。'],
  [/账户轮换池用尽|账户池(?:为空|不足)|模板 selectAccountList 为空/, '可用投放账户不足。请核对当前档的轮换账户或模板预绑账户。'],
  [/账户行取数不符|账户名不符|账户池.*重复 id/, '投放账户配置有误。请核对当前档和广告账户 ID。'],
  [/同名策略已存在|同名策略在防重窗内/, '检测到同名策略。请先核对创量已有策略。'],
  [/身份不符|account-mismatch|会话账号≠期望账号|当前登录.*不匹配/, '创量登录身份与当前投放档不匹配。请核对登录账号。'],
  [/缺命名码|命名码格式不符|缺路径参数值|缺启动页面|启动页面须|启动参数含换行/, '命名码或启动参数不完整。请核对 L1 出参。'],
  [/submit-template-missing|提交模板 fixture 缺失|submit-config-invalid/, '自动提交配置不齐。请核对当前档的模板和提交配置。'],
  [/常规面板值不符/, '模板的成本或出价配置与当前档不符。请核对创量模板的投放设置。'],
  [/ECONNREFUSED|ECONNRESET|fetch failed|cdp-send-timeout|WebSocket|CDP.*(?:失败|timeout)/i, '连接创量失败。请检查工作台中的创量连接和登录状态。'],
];

export function l4CustomerMessage({ stderr = '', template = '', timeout = false } = {}) {
  const raw = String(stderr);
  const mismatch = raw.match(/^STOP: (?:零改写档小程序不匹配|小程序与平台不匹配)——平台=[^\r\n]+? 应绑(?:小程序)?=([^，\r\n]+)，模板内=(.+?)。/m);
  if (mismatch) {
    const label = value => /^[\p{L}\p{N} _（）()·【】.-]{1,60}$/u.test(value) ? value : '';
    const expected = label(mismatch[1]);
    const actual = label(mismatch[2]);
    const name = label(template);
    return expected && actual
      ? '模板' + (name ? '「' + name + '」' : '') + '的小程序绑定不匹配：当前为「' + actual + '」，应绑定「' + expected + '」。请在创量更正模板绑定。'
      : '模板的小程序绑定与该平台配置不匹配。请在创量核对模板绑定。';
  }
  const match = CUSTOMER_MESSAGES.find(([pattern]) => pattern.test(raw));
  if (match) return match[1];
  return timeout ? '执行超时。请按本行状态核对保存或提交结果。' : '';
}

export function l4Diagnostic(child = {}, receipt = {}) {
  const raw = String(child.stderr || '') + '\n' + String(child.stdout || '');
  const saveState = STATES.has(receipt.saveState) ? receipt.saveState : 'unknown';
  const timeout = child.timeout === true || child.timedOut === true || child.killed === true;
  let reason = 'unclassified';
  if (timeout) reason = 'operation-timeout';
  else if (child.exitCode === 0 && saveState === 'verified') reason = 'ok';
  else if (/submit-template-missing|提交模板 fixture 缺失/.test(raw)) reason = 'submit-template-missing';
  else if (/submit-config-invalid/.test(raw)) reason = 'submit-config-invalid';
  else if (/平台缺已配置小程序|平台无小程序映射|所选档[^\n]*缺[^\n]*小程序/.test(raw)) reason = 'missing-miniapp';
  else if (/命名码格式不符|缺命名码/.test(raw)) reason = 'invalid-naming-code';
  else if (/缺路径参数值|缺启动页面|启动页面须|启动参数含换行/.test(raw)) reason = 'launch-missing';
  else if (child.exitCode === 9 && /同名策略已存在|同名策略在防重窗内/.test(raw)) reason = 'duplicate-blocked';
  else if (/身份不符|account-mismatch|identity.mismatch|当前登录[^\n]*不匹配/.test(raw)) reason = 'identity-rejected';
  else if (raw.includes('template-project-naming-invalid')) reason = 'template-project-naming-invalid';
  else if (/模板策略未找到|template-binding|template-list-incomplete|模板[^\n]*(?:不匹配|缺|拒绝)/.test(raw)) reason = 'template-rejected';
  else if (/ECONNREFUSED|ECONNRESET|fetch failed|cdp-send-timeout|WebSocket|CDP.*(?:失败|timeout)/i.test(raw)) reason = 'connection-failed';
  else if (['saved', 'verified'].includes(saveState) && /自动提交|提交广告|submit-chain|cl-submit|submit-failed/i.test(raw)) reason = 'submit-failed';
  else if (saveState === 'unknown' && /strategySave|保存策略[^\n]*(?:失败|错误)|save-failed/.test(raw)) reason = 'save-failed';
  return { requestId: randomUUID(), reason, saveState,
    strategyId: /^\d{1,32}$/.test(String(receipt.strategyId || '')) ? String(receipt.strategyId) : '',
    stage: STAGES.has(receipt.stage) ? receipt.stage : 'unclassified',
    signal: SIGNALS.has(child.signal) ? child.signal : '', timeout };
}
