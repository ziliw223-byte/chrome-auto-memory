// One read-only scope resolver for L4 allocation, state and reset. Dependencies are explicit;
// this module never reads the registry, creates a pool file or changes process.env.
import { checkedWechatAwemeIds, eligibleAwemes, MIN_WECHAT_AWEMES } from './aweme-axis.mjs';
import path from 'node:path';
import { poolStorageKey } from './acc-set-context.mjs';

function reject(code, note) {
  const error = new Error(`${code}: ${note}`);
  error.code = code;
  throw error;
}

export function deliveryAwemeSelection(entry) {
  if (entry?.route !== 'wechat' || !entry.cid || entry.cid === entry.orangeSeedCid) return null;
  const count = Array.isArray(entry.selectedAwemeIds) ? new Set(entry.selectedAwemeIds).size : 0;
  try {
    return checkedWechatAwemeIds(entry.selectedAwemeIds, entry.awemeBindings, entry.pool.map(row => row.id));
  } catch {
    const reason = count === 0 ? '尚未保存抖音号' : count < MIN_WECHAT_AWEMES
      ? `仅保存 ${count} 个抖音号` : `已保存 ${count} 个抖音号，所选号码未通过共同授权校验`;
    reject('wechat-aweme-selection-required', `后续投放 CID ${entry.cid}：${reason}。请到「后续投放设置」加载并保存至少 ${MIN_WECHAT_AWEMES} 个共同授权的抖音号。`);
  }
}

export function resolveL4LedgerScope(input = {}, dependencies = {}) {
  const acc = String(input.acc || '').trim().toUpperCase();
  const chain = String(input.chain || '').trim().toLowerCase();
  const set = String(input.set || '').trim();
  const { root, servedAccounts, lookup, comboFiles } = dependencies;
  if (!['A', 'B', 'C'].includes(acc)) reject('bad-account', '账号只认 A/B/C');
  if (!Array.isArray(servedAccounts) || !servedAccounts.includes(acc)) reject('account-not-served', `本机不服务账号 ${acc}`);
  if (!['std', 'nb'].includes(chain)) reject('bad-chain', '须明确指定 std 或 nb，禁止按默认链操作账本');
  if (typeof root !== 'string' || !path.isAbsolute(root)) reject('ledger-root-invalid', '必须提供项目绝对路径');
  if (typeof comboFiles !== 'function') reject('ledger-resolver-missing', '缺少组合账解析器');
  if (set && !/^(?:bid|nbid)-\d+$/.test(set)) reject('bad-set', '账户档 ID 无效');
  let entry = null;
  if (set) {
    if (typeof lookup !== 'function') reject('set-lookup-missing', '缺少只读账户档查询器');
    entry = lookup(set, acc, chain);
    if (!entry || entry.id !== set || entry.acc !== acc || entry.chain !== chain) {
      reject('acc-set-stale', '指定档不存在、已停用或不属于当前账号/链，禁止回落默认账');
    }
  }
  const base = comboFiles(acc, chain);
  if (!base || typeof base !== 'object' || !String(base.ledger || '').trim()) reject('ledger-config-missing', '组合账未配置');
  if (base.account && base.account !== acc) reject('ledger-account-mismatch', '组合账账号与当前账号不符');
  const combo = { ...base, noProductTable: base.noProductTable === true };
  const custom = !!entry && !entry.builtin;
  if (custom) {
    if (!/^\d{6,24}$/.test(String(entry.libId || '').trim())) reject('acc-set-lib-missing', '自建档缺有效商品库，禁止回落默认账');
    if (entry.libIn !== undefined && typeof entry.libIn !== 'boolean') reject('acc-set-lib-mode-invalid', '账户档入库模式须为布尔值');
    const accountKey = acc.toLowerCase();
    const storage = poolStorageKey(entry);
    combo.ledger = path.join(root, 'runner', `cl-combo-accset-${accountKey}-${storage}${entry.cidIdentity ? '-' + entry.cidIdentity : ''}.json`);
    combo.noProductTable = entry.libIn !== false;
    if (entry.awemeBindings || dependencies.requireBindings) {
      const ids = input.advertiserIds || entry.pool.map(row => row.id);
      combo.boundAxis = eligibleAwemes(entry.awemeBindings, ids);
      const selected = deliveryAwemeSelection(entry);
      if (selected) combo.boundAxis = combo.boundAxis.filter(row => selected.has(row.id));
      combo.axis = combo.boundAxis.map(row => row.name);
      combo.exclude = [];
    }
    combo.libFile = combo.noProductTable ? '' : path.join(root, 'runner', 'assets', `accset-lib-${accountKey}-${storage}.tsv`);
  }
  const applicable = !entry?.cid && chain === 'nb' && (custom || combo.noProductTable);
  const mode = applicable ? (custom ? String(entry.nbMode || 'rotate') : 'rotate') : null;
  if (applicable && !['rotate', 'reuse'].includes(mode)) reject('acc-set-pool-mode-invalid', 'NB 账户池模式只认 rotate 或 reuse');
  // `entry` is private server-side data. Serialize only selected public status fields in APIs.
  return {
    acc, chain, set, ...(entry?.cid && {cid:entry.cid}), entry, combo,
    accountPool: {
      applicable, acc, set: custom ? set : '', mode,
      reason: applicable ? '' : chain === 'std' ? 'std-whole-pool-no-rotation' : 'default-route-no-account-rotation',
    },
  };
}
