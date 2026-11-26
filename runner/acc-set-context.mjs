// Each run consumes one selected account set. Never expose the private snapshot to the browser.
import { createHash } from 'node:crypto';
const APP_PLATFORMS = ['七猫', '掌阅', '知乎', '番茄', '边锋', '凤凰网', '宜阅'];
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
export const setDigest = entry => createHash('sha256').update(JSON.stringify(stable(entry))).digest('hex');
// Editing revision is an optimistic lock, not a link compatibility version.
// Older entries retain their historical ledger names and compatible task digests.
export function poolInstance(entry) {
  return entry.instanceId || 'legacy:' + entry.id;
}
export function poolStorageKey(entry) {
  const identity = poolInstance(entry);
  if (/^legacy:(?:bid|nbid)-[0-9]+$/.test(identity)) return identity.slice(7);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(identity)) throw Error('invalid-pool-instance');
  return identity;
}
export function deliveryCidEntry(entry, cid) {
  if (!cid) return entry;
  const group = entry?.cids?.find(item => item.id === cid);
  if (!group || group.clAccount !== entry.loginSystems?.cl?.account ||
      group.oceanAccount !== entry.loginSystems?.ocean?.account) return null;
  return { ...entry, cid: group.id, cidIdentity: group.identity, cidBindingsDigest:setDigest(group.awemeBindings || {}), pool: group.pool, awemeBindings: group.awemeBindings, selectedAwemeIds: group.selectedAwemeIds };
}
export function linkDigest(entry, platform) {
  return setDigest({ instanceId: poolInstance(entry) === 'legacy:' + entry.id ? undefined : poolInstance(entry), operatorName: entry.deliveryPreset?.operatorName, id: entry.id, acc: entry.acc, chain: entry.chain, edan: entry.edan, namingEdan: entry.namingEdan, chanSfx: entry.chanSfx, route: entry.route, platform, node: entry.plats?.[platform] });
}
function executionHash(entry, platform, deliveryPreset) {
  return setDigest({ deliveryPreset, link: linkDigest(entry, platform), libIn: entry.libIn !== false, libId: entry.libId, ingestPrices: entry.ingestPrices, cidIdentity: entry.cidIdentity, cidBindingsDigest:entry.cidBindingsDigest, template: entry.clTpl?.[platform], templateBinding: entry.templateBindings?.[platform], pool: entry.pool, nbMode: entry.nbMode, sysCred: entry.sysCred });
}
export function executionDigest(entry, platform) {
  const preset = entry.deliveryPreset;
  return executionHash(entry, platform, preset && { operatorName: preset.operatorName });
}
export function matchesExecutionDigest(entry, platform, digest) {
  return executionDigest(entry, platform) === digest ||
    (entry.deliveryPreset && executionHash(entry, platform, entry.deliveryPreset) === digest);
}
export function normalizeDeliveryPreset(preset) {
  const name = typeof preset?.operatorName === 'string' ? preset.operatorName.trim() : '';
  if (!name || name.length > 30 || !/^[\p{L}\p{N} ·._（）()-]+$/u.test(name) || name.includes('-B')) {
    throw Error('投手名称须为 1~30 字，请使用文字、数字、空格或常用姓名符号');
  }
  return { operatorName: name };
}

export function handoffIdentity(snapshot) {
  if (!snapshot) return null;
  const { entry } = snapshot;
  const platform = snapshot.public?.platform || snapshot.platform;
  const digest = linkDigest(entry, platform);
  const miniapp = String(entry?.plats?.[platform]?.miniapp || '').trim();
  if (!entry?.id || !entry?.acc || !entry?.chain || !platform || !miniapp || !digest) throw new Error('运行档 handoff 身份不完整，禁止复用');
  return { version: 1, acc: entry.acc, setId: entry.id, digest, chain: entry.chain, platform, miniapp };
}
export function handoffIdentityMatches(actual, expected) {
  if (!expected) return actual == null;
  return !!actual && Object.keys(expected).every(key => String(actual[key] ?? '') === String(expected[key] ?? ''));
}
const clone = value => JSON.parse(JSON.stringify(value));
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
export function makeRunContext(entry, { acc, id, chain, platform } = {}) {
  if (!entry || entry.id !== id || entry.acc !== acc || entry.chain !== chain) throw new Error('所选档与账号/链不匹配，禁止回落原配置');
  if (entry.builtin) return null;
  const copy = clone(entry), node = copy.plats?.[platform];
  if (!node || typeof node !== 'object') throw new Error(`所选档缺 ${platform} 配置，禁止回落原配置`);
  if (node.slots && (!node.slots.A || !node.slots.B)) throw new Error(`所选档 ${platform} 槽A/B配置不全`);
  for (const n of node.slots ? [node.slots.A, node.slots.B] : [node]) {
    if (!n?.callback?.name || !n.callback.id) throw new Error(`所选档 ${platform} 回传配置不全`);
    const r = n.recharge;
    for (const v of r && (r['1'] || r['2']) ? [r['1'], r['2']] : [r]) {
      if (!v?.name || !v.id) throw new Error(`所选档 ${platform} 充值配置不全`);
    }
  }
  if (APP_PLATFORMS.includes(platform) && !String(node.miniapp || '').trim()) throw new Error(`所选档缺 ${platform} 小程序，禁止回落原配置`);
  if (copy.deliveryPreset) copy.deliveryPreset = normalizeDeliveryPreset(copy.deliveryPreset);
  delete copy.cids;
  delete copy.awemeBindings; // L4 passes the allocated ID; keep the full roster out of child environments.
  const digest = setDigest(copy);
  return { entry: freeze(copy), digest, encoded: Buffer.from(JSON.stringify({ entry: copy, digest, platform })).toString('base64'),
    public: { id, acc, chain, platform, ...(copy.route && { route:copy.route }), ...(copy.cid && { cid:copy.cid, cidName:entry.cids?.find(group=>group.id===copy.cid)?.name || '' }), instanceId: poolInstance(copy), digest: linkDigest(copy, platform), executionDigest: executionDigest(copy, platform), libIn: copy.libIn !== false, libId: String(copy.libId || ''), miniapp: String(node.miniapp || '') } };
}
let lastEncoded = '', lastSnapshot = null;
export function readRunContext(env = process.env) {
  const encoded = String(env.L1_ACC_SET_CONTEXT || '');
  if (!encoded) return null;
  if (encoded !== lastEncoded) {
    let parsed;
    try { parsed = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')); } catch { throw new Error('运行档快照无效，禁止回落原配置'); }
    if (!parsed?.entry || !/^[a-f0-9]{64}$/.test(String(parsed.digest || '')) || setDigest(parsed.entry) !== parsed.digest) throw new Error('运行档快照校验失败');
    lastSnapshot = freeze(parsed); lastEncoded = encoded;
  }
  const e = lastSnapshot.entry;
  if (e.id !== String(env.L1_ACC_SET || '') || e.acc !== String(env.ACCOUNT || '') || e.chain !== (env.L1_CHAIN === 'nb' ? 'nb' : 'std')) throw new Error('运行档快照与本次账号/档/链不匹配');
  return lastSnapshot;
}
// Remove only stale business overrides; retain PATH, DISPLAY, ports and safety/test switches.
export function cleanL1BusinessEnv(inherited, overrides) {
  const env = { ...inherited };
  for (const k of ['L1_ACC_SET_CONTEXT', 'L1_ACC_SET', 'L1_CHAIN']) delete env[k];
  if (overrides.L1_ACC_SET_CONTEXT) {
    for (const k of ['ZH_APP','ZH_APP_TYPE','ZH_ROUTE_APP_TYPE','GAIA_APP_TYPE','FQ_APP_TYPE','YY_APP_TYPE','FH_APP_TYPE','ZH_CALLBACK','ZH_TPL','ZH_TPL_ID','ZH_MEDIA','QM_APP','QM_TPL','QM_PRICE','QM_POSTBACK','GAIA_APP','FQ_APP_NAME','FQ_LINK_NAME','FQ_CB_NAME','FQ_RC_NAME','FQ_TOTAL_PRICE','FQ_KW_PRICE','FQ_MARK','FQ_FIRST_PAID','JZ_PAY_EPISODE','JZ_PAY_AMOUNT','YY_APP','FH_APP']) delete env[k];
  }
  Object.assign(env, overrides);
  const snapshot = readRunContext(env);
  // Some runners inject old per-account defaults themselves. Pin these inputs from this run's set.
  if (snapshot?.platform === '番茄') {
    const n = snapshot.entry.plats.番茄, r = n.recharge['1'] || n.recharge;
    Object.assign(env, { FQ_APP_NAME: n.miniapp, FQ_CB_NAME: n.callback.name, FQ_RC_NAME: r.name });
    if (n.totalPrice) env.FQ_TOTAL_PRICE = String(n.totalPrice);
    if (n.kwPrice) env.FQ_KW_PRICE = String(n.kwPrice);
  }
  return env;
}
export function assertL4Context(entry, digest, meta) {
  if (!entry || entry.builtin) return null;
  const run = makeRunContext(entry, meta);
  if (!digest || ![run.digest, setDigest(entry), run.public.digest].includes(digest)) throw new Error('本行L1档配置已变更或缺少版本，请回L1重新生成参数后送L4');
  return run;
}
export function assertExecutionContext(entry, context, meta, { requireIngest = true } = {}) {
  if (!entry) {
    if (context) throw new Error('原档位已删除，请重新选择账户档');
    return null;
  }
  if (entry.builtin) {
    if (context) throw new Error('内置账户档不接受自建档上下文');
    return null;
  }
  if (!context || context.id !== meta.id || context.acc !== meta.acc || context.chain !== meta.chain || context.platform !== meta.platform || context.cid !== entry.cid) {
    throw new Error('执行上下文与本机账号/档/链/平台不匹配');
  }
  if ((context.instanceId || 'legacy:' + context.id) !== poolInstance(entry)) throw new Error('原档位已删除，请重新选择账户档');
  const run = assertL4Context(entry, context.digest, meta);
  if (!context.executionDigest || !matchesExecutionDigest(entry, meta.platform, context.executionDigest)) throw new Error('本行商品库/账户池/模板配置已变更，请在L1核对后重新送出，禁止先入库');
  if (entry.pendingLibId !== undefined) throw new Error('本档商品库 ID 已变更，请先保存后续投放设置');
  if (entry.libId === '' && !Object.keys(entry.clTpl || {}).length) throw new Error('请先在后续投放设置中保存商品库ID和策略模板');
  if (requireIngest && (entry.libIn === false || (entry.route === 'wechat' && (entry.libIn !== true || entry.wechatIngestEnabled !== true)))) throw new Error('本档未启用入库，拒绝启动入库或批查');
  return run;
}
export function resolveZhAsset(groups, appId, expectedType = '') {
  const hits = [];
  for (const group of groups || []) for (const app of group.data || []) if (String(app.app_id) === String(appId)) hits.push({ group, app });
  const eligible = expectedType ? hits.filter(h => h.group.app_type_name === expectedType) : hits;
  if (eligible.length !== 1) {
    const available = [...new Set(hits.map(h => h.group.app_type_name).filter(Boolean))].join('、') || '无';
    throw new Error(`知乎产品 ${appId} 在 config-options 中未唯一命中「${expectedType || '任一资产类型'}」（命中 ${eligible.length} 项，该产品可用类型：${available}）`);
  }
  return { app: eligible[0].app, type: eligible[0].group.app_type_name };
}
export function pickSetOption(rows, wanted, label) {
  const hits = (rows || []).filter(x => String(x.id) === String(wanted?.id));
  if (!wanted?.id || hits.length !== 1 || hits[0].name !== wanted.name) throw new Error(`当前档${label}未在所选小程序中按ID和名称命中，请核对该档配置`);
  return hits[0];
}
