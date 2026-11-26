// 2026-11-16: machine-local A/B registry; fileURLToPath supports Windows. Private entries never travel with code.
// runner/acc-sets.mjs —— B 账号「投放账户档」注册表 v2（用户自主增档，2026-11-14 作者令；同日八条改版裁决）
// 蓝本 = C·cid-1/cid-2 双档；差异：① 数据落本文件真源 runner/acc-sets.json（l1-params.json 一字不动）
//   ② 档可由 jz1「档管理」面板自增 ③ 首试验账号 = 机器1 B（A/C 零变化；C 的 cid 走原硬编码路不经本模块）。
//
// ── v2 档模型（2026-11-14 作者八条裁决落地）────────────────────────────────────
//   chain ∈ std|nb（新建档分常规/NB 两型）；档名 name = 「链-面板」（如 常规-抖小 / NB-抖超超小，校验强制）；
//   E段 edan = 面板名（如 抖大；只六平台生效——掌阅/宜阅 keep；凤凰也消费当前档）；
//   plats = 当前链支持平台充值/回传（**供选择而非填写**：面板下拉来自 *_LIST_TPL 探针候选）——
//     每平台 callback{名,id} + recharge{名,id} **单值**（标号 1/2 合一，作者令「充值模板只需一个」）；
//     九州 = 回传充值同值（表单单字段，落 callback+recharge 同值；跑手读取零改动）；
//     **账号/密码（2026-11-15 作者七裁定：密码和账号存一起 / P2 掉登自动重登 / 档值覆盖 config）**：
//     每平台可选 `account`+`password` 叶值——password 非空必须随 account（混搭 config 账密=必败登录）；
//     两值齐 → L1 掉登自愈用档凭据覆盖 config*（bSetLoginCred），缺任一 → null 回落 config 现值零变化；
//     密码可经 panel GET 明文回传（作者裁定4，仅 Tailscale 网内）、diff 不打码（裁定7）；值仍禁打印禁入日志禁写 md。
//   clTpl = 每平台绑定的**创量策略模板名**（作者人工在创量建，命名 `常规点众抖小`=链+平台+面板；保存时探针验证已建）；
//   libId = 商品库 ID（作者令「LIB_ID=商品库，要入库必填」；L2 入库 + L4 CL_LIB_ID 同源）；
//   pool = 投放账户池（**≥1 即可，无 50 硬性**，作者令「有几个上几个」；std=整池注入 L4、nb 按档 nbMode：rotate=一策略一账户轮换〔缺省〕/ reuse=池内循环·单账户可建多策略〔2026-11-14 作者令两选项〕）；
//   chanSfx = 链名尾标（跨档 12h 同名窗分键 + handoff 分键，两链全表唯一）。
//   id：std 自建 bid-N（N≥2）、nb 自建 nbid-N（N≥1）；bid-1 原配置可编辑落档/删除，未修改时合成内置值；删除标记按账号持久化。
//   NB 无内置档：nb 行未选 = 不进档分支 = 现 NB 行为（原 spec 必选只对 B·常规）。
//
// 取值单点 = env `L1_ACC_SET`（panel 注入；CLI 手跑不带 = 现行为，同 C spec §9 边界）。
// 纪律：缺文件/缺档/缺节点/链不匹配 = **硬停 throw 禁回落**（沿 l1-params.mjs std2Node 口径）。
// ⛔ 机器1冻结件（skill m1-nosync）：本文件只回流 Mac 真源，不推电脑D/机器C。
import fs from 'node:fs';
import { loadMachine, resolveRole } from './machine.mjs';
import { readPoolHistory, rememberPool } from './l8-media-pool.mjs';
import { mergeProductTable } from './product-axis.mjs';
import { checkedWechatAwemeIds } from './aweme-axis.mjs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { acquireLease, releaseLease } from './operation-lease.mjs';
import { commitFiles, recoverTransaction } from './file-transaction.mjs';
import { normalizeDeliveryPreset, readRunContext, poolInstance, poolStorageKey } from './acc-set-context.mjs';
import { yyRuleFromId } from './yy-pool-params.mjs';
import { fhScopeError } from './fh-session.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';

// ── 读盘 + 缓存（mtime 变化自失效；写后调 accSetsReload 显式弃缓存）────────────────
//   ACC_SETS_FILE env=自检/排障用临时文件覆盖（零写入自检不碰真源 runner/acc-sets.json）
export const ACC_SET_FILE = process.env.ACC_SETS_FILE
  ? pathToFileURL(process.env.ACC_SETS_FILE)
  : new URL('./acc-sets.json', import.meta.url);
const ACC_SET_PATH = fileURLToPath(ACC_SET_FILE);
const REGISTRY_LEASE_DIR = path.join(path.dirname(ACC_SET_PATH), 'tmp', 'operation-leases');
const REGISTRY_JOURNAL = path.join(path.dirname(ACC_SET_PATH), 'tmp', 'accset-commit.journal');
function registryLock() { const lease = acquireLease('registry:' + ACC_SET_PATH, { dir: REGISTRY_LEASE_DIR }); if (!lease) throw new Error('registry-busy：另一窗口正在提交，请等待完成'); return lease; }
export function accSetRevision(entry) {
  if (!entry) return 'new';
  if (typeof entry.revision === 'string' && entry.revision) return entry.revision;
  const value = { ...entry }; delete value.revision; delete value.poolCount;
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function assertAccSetRevision(id, acc, expected) {
  if (typeof expected !== 'string' || !expected) throw new Error('revision-required：请刷新页面后重新编辑，旧客户端不能覆盖配置');
  const current = bSetOf(id, acc);
  if (accSetRevision(current) !== expected) throw new Error('revision-conflict：该档已被另一窗口修改，请刷新后合并修改');
  return current;
}
export const accSetsSupported = a => ['A', 'B', 'C'].includes(String(a)); // 2026-11-16 作者令「开这一档」：C 机接入投放账户档（std；C·NB 见 validateBSet 拦）
export const ACC_SET_PLATS = ['点众', '七猫', '掌阅', '知乎', '番茄', '边锋', '九州', '凤凰网', '宜阅']; // 宜阅只进常规档（NB 滤）
// 创量策略模板统一九平台；L1 参数支持范围仍按账号与链单独裁定。
export const accSetTemplatePlatforms = () => ACC_SET_PLATS.slice();
// 2026-11-19 作者令「机器C对齐客户机的A」：宜阅不再限定 A/B，C 账号常规档同为九平台（NB 链仍滤宜阅，A/B 行为零变化）。
export const accSetPlatforms = (acc, chain = 'std') => ACC_SET_PLATS.filter(p => (p !== '宜阅' || chain === 'std'));
export const B_BUILTIN = 'bid-1';   // 内置常规原配置档（必选无缺省里的「原配置」选项；NB 无内置）
const B_ID_RE = /^(bid|nbid)-\d+$/;
const B_SFX_RE = /^-[A-Za-z0-9]{1,10}$/;      // 链名尾标（如 -b2；进链名/备注/handoff 分键）
const LEAF_NAME_MAX = 80, LEAF_ID_MAX = 64;
const LIB_ID_RE = /^\d{6,24}$/;               // 商品库 ID（巨量 ocean libId / 创量 product_platform_id）
const CHAIN_LABEL = c => (c === 'nb' ? 'NB' : '常规');
/** 档名 = 「链-面板」（作者裁决1：常规-抖小；校验/表单预览同源） */
export const setName = (chain, edan) => `${CHAIN_LABEL(chain)}-${String(edan || '').trim()}`;

let _cache = null, _mtimeMs = -1, _registryEverExisted = false;
const emptyRegistry = () => ({ meta: { version: 2, scope: 'machine-local-std+nb' }, sets: [] });
export function assertRegistryShape(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.sets)) throw new Error('registry-shape-invalid');
  const version = value.meta?.version;
  if (version !== undefined && ![1, 2, '1', '2'].includes(version)) throw new Error('registry-version-unsupported');
  const seen = new Set();
  for (const row of value.sets) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !accSetsSupported(row.acc) || !B_ID_RE.test(String(row.id || '')) || !['std', 'nb'].includes(row.chain)) throw new Error('registry-entry-shape-invalid');
    poolStorageKey(row);
    const key = row.acc + ':' + row.id;
    if (seen.has(key)) throw new Error('registry-duplicate-account-id');
    seen.add(key);
  }
  if (value.retiredSets !== undefined) {
    if (!value.retiredSets || typeof value.retiredSets !== 'object' || Array.isArray(value.retiredSets)) throw new Error('registry-retired-shape-invalid');
    for (const [account, rows] of Object.entries(value.retiredSets)) {
      if (!accSetsSupported(account) || !Array.isArray(rows) || rows.some(row => !row || !B_ID_RE.test(String(row.id || '')) || !['std', 'nb'].includes(row.chain) || typeof row.chanSfx !== 'string' || typeof row.deletedAt !== 'string')) throw new Error('registry-retired-shape-invalid');
    }
  }
  return value;
}
function registryStat() {
  try {
    const stat = fs.statSync(ACC_SET_FILE);
    if (!stat.isFile()) throw new Error('registry-not-file');
    _registryEverExisted = true; return stat;
  } catch (error) {
    if (error.code === 'ENOENT' && !_registryEverExisted) return null;
    throw new Error('registry-stat-failed: ' + String(error.code || error.message));
  }
}
const registryStamp = stat => stat ? `${stat.mtimeMs}|${stat.ctimeMs}|${stat.size}|${stat.ino}` : -1;
function readRegistryFile(stat) {
  if (!stat) return emptyRegistry();
  try { return assertRegistryShape(JSON.parse(fs.readFileSync(ACC_SET_FILE, 'utf8').replace(/^\uFEFF/, ''))); }
  catch (error) { throw new Error('registry-read-failed: ' + String(error.code || error.message)); }
}
export function accSetsRead() {
  if (fs.existsSync(REGISTRY_JOURNAL)) { const lease = registryLock(); try { recoverTransaction(REGISTRY_JOURNAL); _cache = null; } finally { releaseLease(lease); } }
  const stat = registryStat(), stamp = registryStamp(stat);
  if (_cache && stat && stamp === _mtimeMs) return _cache;
  const data = readRegistryFile(stat);
  data.sets = data.sets.map(entry => entry.route === 'wechat' ? { ...entry, libIn: entry.wechatIngestEnabled === true } : entry);
  _cache = data; _mtimeMs = stamp;
  return data;
}
export function accSetsReload() { _cache = null; _mtimeMs = -1; return accSetsRead(); }
// Preflight must never replay a pending registry transaction.
export function accSetsArchiveStatus() {
  if (fs.existsSync(REGISTRY_JOURNAL)) return 'pending-transaction';
  try {
    const stat = fs.statSync(ACC_SET_FILE);
    if (!stat.isFile()) return 'invalid-shape';
    readRegistryFile(stat);
    return 'ok';
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'invalid';
  }
}
export function accSetReservations(account) {
  if (!accSetsSupported(account)) throw new Error('Unsupported account registry');
  const retired = (accSetsRead().retiredSets?.[account] || []).map(row => ({ ...row }));
  return { retiredSets: retired, retiredIds: retired.map(row => row.id), retiredSuffixes: retired.map(row => row.chanSfx).filter(Boolean) };
}

// ── 解析 ─────────────────────────────────────────────────────────────────────
/** 档对象（chain 可选=按链过滤；bid-1 → 合成内置档 {builtin:true}；未注册/他账号/链不符 → null） */
export function bSetOf(id, acc = 'B', chain = null) {
  const s = String(id || '').trim();
  if (!s) return null;
  const snapshot = readRunContext();
  if (snapshot) {
    const e = snapshot.entry;
    return e.id === s && e.acc === acc && (!chain || e.chain === chain) ? e : null;
  }
  const d = accSetsRead();
  const saved = (d.sets || []).find(x => x && x.id === s && x.acc === acc && (!chain || x.chain === chain));
  if (saved) return { ...saved, revision: accSetRevision(saved) };
  if (s === B_BUILTIN && accSetsSupported(acc) && !d.disabledBuiltins?.[acc] &&
      resolveRole(loadMachine()) !== 'customer') {
    if (chain && chain !== 'std') return null;
    const builtin = { id: B_BUILTIN, acc, chain: 'std', builtin: true, label: '原配置（模板预绑·逐字节现行为）' };
    return { ...builtin, revision: accSetRevision(builtin) };
  }
  return null;
}
/** 注册表：原配置未修改时合成；已编辑取存盘档；已删除不再合成。每账号独立。 */
export function bSetsList(acc = 'B', chain = 'std') {
  const d = accSetsRead();
  const rows = (d.sets || []).filter(x => x && x.acc === acc && x.chain === chain)
    .map(x => ({ ...x, revision: accSetRevision(x), poolCount: Array.isArray(x.pool) ? x.pool.length : 0 })); // pool/plats 保留（jz1「编辑」回填全量）
  const original = chain === 'std' ? bSetOf(B_BUILTIN, acc, 'std') : null;
  return original?.builtin ? [original, ...rows] : rows;
}
/** 当前 env 命中的自建档（acc=B + 注册过的非内置档 id）；否则 null。
 *  链不匹配（env 档链 ≠ 请求链 L1_CHAIN）= panel 误注入 → throw 硬停（panel 按行注入，不该发生）。
 *  ⛔ 2026-11-14 修（实锤：点众 B·NB 跑 15:18 两本 exit 1「nbid-1 是 nb 档但请求链=std」）：
 *    判链基准必须是**请求链 env `L1_CHAIN`**（panel 随行注入的链），**不是本次读取的形参 chain**——
 *    跑手内部存在合法的跨链底座读（dz-run1 std 底座 `l1Callback(…,'std',…)`、jz-api std 模板
 *    `l1Recharge(…,'std',…)` 在 NB 跑里恒执行），按形参判会把「NB 跑 + nbid 档」误判错链 throw。
 *    档激活时所有读取一律回档节点（档=本次运行整组配置；NB 跑里底座随后被 NB 覆盖段接管=零影响）；
 *    形参仅在无档时选节点。错注入（env 档链 ≠ L1_CHAIN）照旧 throw，守卫目的不变。 */
export function bSetActive(acc, chain) {
  if (!accSetsSupported(acc)) return null;
  if (String(acc) !== String(process.env.ACCOUNT || 'A')) return null; // 其它账号的只读底座不接管当前运行档
  const id = String(process.env.L1_ACC_SET || '').trim();
  if (!id) return null; // 未编辑的原配置仍由下方 builtin 判据保持现行为；已编辑 bid-1 按普通档消费

  const e = bSetOf(id, acc);
  if (!e) {
    if (acc === 'C' && /^cid-[12]$/.test(id)) return null; // 历史C双档由l1-params处理
    throw new Error(`所选档 ${id} 未注册或不属于本账号，禁止回落原配置`);
  }
  if (e.builtin) return null;
  const reqCh = /^(nb)$/i.test(String(process.env.L1_CHAIN || '')) ? 'nb' : 'std'; // 请求链（panel 注入真源；缺省 std）
  if (String(e.chain) !== reqCh) {
    throw new Error(`档链不匹配停问：env L1_ACC_SET=${id} 是 ${e.chain} 档，但请求链=${reqCh}（L1_CHAIN=${process.env.L1_CHAIN || '空'}）——panel 注入错链，禁回落`);
  }
  return e;
}
/** 档的平台参数节点（l1Chain 消费；点众按槽）。缺档/缺平台/缺槽/值不全 → throw 硬停禁回落 */
export function bSetPlatNode(e, plat, slot) {
  const label = `${plat}/${e.id}${slot ? '/' + slot : ''}`;
  const pn = e.plats && e.plats[plat];
  if (!pn || typeof pn !== 'object') throw new Error(`缺参数停问：B档 ${label} plats 节点缺失——禁回落 std（acc-sets.json 未落该平台）`);
  const node = pn.slots ? (slot && pn.slots[slot] ? pn.slots[slot] : null) : pn;
  if (!node || typeof node !== 'object') return null; // 点众缺槽 = 与 l1Chain 现行为同构返 null（调用方本就必传槽）
  const cb = node.callback;
  if (!cb || !cb.name || !cb.id) throw new Error(`缺参数停问：B档 ${label} callback 不全（需 name+id）——禁回落 std`);
  const r = node.recharge;
  if (!r || typeof r !== 'object') throw new Error(`缺参数停问：B档 ${label} recharge 缺失——禁回落 std`);
  const keyed = !!(r['1'] || r['2']);
  for (const k of (keyed ? ['1', '2'] : [''])) {
    const o = k ? r[k] : r;
    if (!o || !o.name || !o.id) throw new Error(`缺参数停问：B档 ${label} recharge${k ? '.' + k : ''} 不全（需 name+id）——禁回落 std`);
  }
  return node;
}

/** 档登录凭据（2026-11-15 P2 掉登自愈；作者七裁定「密码和账号存一起」「档值覆盖 config」「GET 明文回」）：
 *  env L1_ACC_SET 命中注册档 且 该平台 account+password **两值齐** → {account, password}；
 *  任一缺 / 无档 / bid-1 / 未注册 → null（调用方回落 config 现值 = 零变化）。
 *  2026-11-16 点众双槽令：`slot`（'A'中短/'B'超短）→ 先取 `plats.点众.slots.<slot>` 槽账密，
 *  缺 → 回落旧单值 `plats.点众.account/password` → null；其它平台无 slots 结构天然走旧单值零变化。
 *  只填一侧槽账密 → 另一侧回落时 stderr warn（不打凭据值）。
 *  值供填登直用：**禁打印、禁入日志、禁写 md**（面板表单/GET 明文回传属作者裁定的配置面，不属跑手日志）。 */
export function bSetLoginCred(plat, acc = process.env.ACCOUNT || 'B', slot = '') {
  // 2026-11-17 令⑪（真口接管登录）：探针/保存前登录段显式注入的账密覆盖位——L1_LOGIN_ACCOUNT+L1_LOGIN_PASSWORD 两值齐
  //   → 优先返回（等价「用所填账密接管重登」，值只进子进程 env、不入日志）；缺任一 → 走档/config 原路零变化。
  //   点众分槽：带 L1_LOGIN_SLOT 且与请求 slot 不符 → 不覆盖（该槽回落档/config，防两槽互串）。
  const ovU = String(process.env.L1_LOGIN_ACCOUNT || '').trim();
  const ovP = String(process.env.L1_LOGIN_PASSWORD || '');
  const ovSlot = String(process.env.L1_LOGIN_SLOT || '').trim();
  if (ovU && ovP && (!slot || !ovSlot || ovSlot === slot)) return { account: ovU, password: ovP };
  const id = String(process.env.L1_ACC_SET || '').trim();
  if (!id) return null;
  const e = bSetOf(id, acc);
  const pn = e && e.plats && e.plats[plat];
  if (!pn) return null;
  const pick = n => {
    const account = n && n.account !== undefined && n.account !== null ? String(n.account).trim() : '';
    const password = n && n.password !== undefined && n.password !== null ? String(n.password) : '';
    return (account && password) ? { account, password } : null;
  };
  const sn = slot && pn.slots && pn.slots[slot] ? pn.slots[slot] : null;
  const hit = pick(sn) || pick(pn);   // 槽账密 → 旧单值 → null（回落 config）
  if (sn && !pick(sn)) {
    const other = pick(pn.slots && pn.slots[slot === 'A' ? 'B' : 'A']);
    if (other) console.error(`[accsets] ⚠️ ${plat} 槽${slot} 未填账密 → 回落旧单值/config（仅另一槽填了账密，建议补齐防混用）`);
  }
  return hit;
}

/** 凭据草稿读取（2026-11-16 作者令①）：顶层 `credDraft {平台:{account,password}}`——新建档表单预填、免重复输入；
 *  草稿由 accSetsSave 保存档时自动并入（至少一值非空才更新该平台、双空不抹旧）；无稿=空对象。 */
export function credDraftRead(acc = 'B') {
  const d = accSetsRead();
  const own = d.credDraftByAccount && d.credDraftByAccount[acc];
  if (own && typeof own === 'object') return own;
  return acc === 'B' && d.credDraft && typeof d.credDraft === 'object' ? d.credDraft : {};
}

// ── 纯校验（自检直测；panel POST 走这里）──────────────────────────────────────
const leafOk = v => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= LEAF_NAME_MAX;
const leafIdOk = v => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= LEAF_ID_MAX;
function chainNodeErr(node, label, plat = '') {
  if (!node || typeof node !== 'object') return `${label} 缺节点`;
  const cb = node.callback;
  if (!cb || !leafOk(cb.name) || !leafIdOk(String(cb.id ?? ''))) return `${label}.callback 需 name+id`;
  const r = node.recharge;
  if (!r || typeof r !== 'object') return `${label}.recharge 缺失`;
  const keys = (r['1'] || r['2']) ? ['1', '2'] : [''];   // v2 单值（平铺）与旧标号键式双兼容
  for (const k of keys) {
    const o = k ? r[k] : r;
    if (!o || !leafOk(o.name) || !leafIdOk(String(o.id ?? ''))) return `${label}.recharge${k ? '.' + k : ''} 需 name+id`;
  }
  // 2026-11-14 v3（小程序先行令）：miniapp 可选字段（点众/九州 L1 不绑=不落）；落了必须是合法叶值（档内值单点驱动 l1Miniapp）
  if (node.miniapp !== undefined && node.miniapp !== null && String(node.miniapp) !== '' && !leafOk(String(node.miniapp))) {
    return `${label}.miniapp 需 1~${LEAF_NAME_MAX} 字`;
  }
  const feeFields = {
    '九州': { payEpisode: 'integer', payAmount: 'positive' },
    '七猫': { price: 'positive' },
    '掌阅': { price: 'positive' },
    '番茄': { totalPrice: 'positive', kwPrice: 'positive', startChapter: 'integer' },
    '宜阅': { amount: 'positive' },
  }[plat] || {};
  for (const [key, kind] of Object.entries(feeFields)) {
    if (node[key] === undefined || node[key] === null || node[key] === '') continue;
    const v = Number(node[key]);
    if (!Number.isFinite(v) || v <= 0 || (kind === 'integer' && !Number.isInteger(v))) return `${label}.${key} 需为${kind === 'integer' ? '正整数' : '正数'}`;
  }
  return credErr(node, label);
}
// 2026-11-15 作者七裁定（P2 掉登自愈凭据）：account/password 可选叶值；password 非空必须随 account（混搭 config 账密=必败登录）；
//   密码禁控制字符（charCode<32 或 127）、长度沿 LEAF_NAME_MAX；不填=登录不接管回落 config 现值（老档零变化）。
const credErr = (node, label) => {
  if (!node || typeof node !== 'object') return null;
  const accRaw = node.account === undefined || node.account === null ? '' : String(node.account);
  if (accRaw && !leafOk(accRaw)) return `${label}.account 需 1~${LEAF_NAME_MAX} 字`;
  const pw = node.password === undefined || node.password === null ? '' : String(node.password);
  if (!pw) return null;
  if (!leafOk(pw)) return `${label}.password 需 1~${LEAF_NAME_MAX} 字`;
  for (let i = 0; i < pw.length; i++) { const c = pw.charCodeAt(i); if (c < 32 || c === 127) return `${label}.password 禁控制字符`; }
  if (!accRaw.trim()) return `${label}.password 已填但 account 缺（密码必须随账号）`;
  return null;
};
/** 2026-11-16 作者令「先选账号再选小程序，账号优先级大于小程序」：身份锚字段形状校验（探针首验落档、其后比锚）
 *  平铺平台（七猫/知乎/掌阅/边锋…）= 字符串；点众=每槽一锚 {A,B}；缺省/空=未锚（下次探针首验）。 */
function idAnchorErr(p, n) {
  const anc = n.idAnchor;
  if (anc === undefined || anc === null || anc === '') return null;
  if (p === '点众') {
    if (typeof anc !== 'object' || Array.isArray(anc)) return 'plats.点众.idAnchor 须为 {A,B} 对象（每槽一锚）';
    for (const s of ['A', 'B']) {
      const v = anc[s] === undefined || anc[s] === null ? '' : String(anc[s]);
      if (v && !leafOk(v)) return `plats.点众.idAnchor.${s} 需 1~${LEAF_NAME_MAX} 字`;
    }
    return null;
  }
  if (typeof anc !== 'string' || !leafOk(anc)) return `plats.${p}.idAnchor 需 1~${LEAF_NAME_MAX} 字`;
  return null;
}
function requiredLoginCredErr(node, label) {
  const account = String(node && node.account || '').trim();
  const password = String(node && node.password || '');
  return account && password ? null : `${label} 必须先填写账号和密码，再获取小程序/回传充值配置`;
}
function requiredMiniappErr(node, label) {
  return String(node && node.miniapp || '').trim() ? null : `${label} 必须先获取并选择新账号小程序`;
}
/** plats 形状校验：当前链支持平台全齐 + 单充值值（点众分槽；appType 等随拷可选） */
export const accSetConfiguredPlatforms = (plats, acc, chain) =>
  accSetPlatforms(acc, chain).filter(platform => Object.hasOwn(plats || {}, platform));

export function validatePlats(plats, acc = 'B', chain = 'std', partial = false) {
  if (!plats || typeof plats !== 'object' || Array.isArray(plats)) return `plats 缺失（须含 ${accSetPlatforms(acc, chain).length} 平台）`;
  const keys = partial ? accSetConfiguredPlatforms(plats, acc, chain) : accSetPlatforms(acc, chain);
  if (partial && Object.keys(plats).some(platform => !keys.includes(platform))) return '账户档包含该链不支持的平台';
  if (!keys.length) return '请至少启用一个 L1 平台';
  for (const p of keys) {
    const n = plats[p];
    if (p === '凤凰网' && n) {
      const scopeError = fhScopeError(n.fhScope); if (scopeError) return scopeError;
      if (!n.idAnchor) return '凤凰网需先测试登录并刷新小程序以核验身份';
    }
    if (p === '宜阅' && n) {
      if (!String(n.idAnchor || '').trim()) return '宜阅必须先在所填账号中测试登录并获取候选，保存登录身份锚';
      try { yyRuleFromId(n.callback?.id); } catch (e) { return String(e.message); }
      if (!/^\d+\|\d+$/.test(String(n.recharge?.id || ''))) return '宜阅充值需当前小程序真实 biz_id|template_id，请重新获取候选';
    }
    if (!n || typeof n !== 'object') return `plats.${p} 缺失（${accSetPlatforms(acc, chain).length} 平台须全齐：${accSetPlatforms(acc, chain).join('/')}）`;
    const aErr = idAnchorErr(p, n);
    if (aErr) return aErr;
    if (p === '点众') {
      if (n.kandian !== undefined && n.kandian !== null && n.kandian !== '' && (!Number.isFinite(Number(n.kandian)) || Number(n.kandian) <= 0)) return 'plats.点众.kandian 需为正数';
      if (!n.slots || typeof n.slots !== 'object') return 'plats.点众 须带 slots.A/B（中短/超短双槽）';
      for (const s of ['A', 'B']) {
        const e = chainNodeErr(n.slots[s], `plats.点众.slots.${s}`);
        if (e) return e;
        const ce = requiredLoginCredErr(n.slots[s], `plats.点众.slots.${s}`);
        if (ce) return ce;
      }
      // 2026-11-14 点众令「账号和小程序捆绑，用户输入账号来绑定小程序」：account 与 miniapp 同生共死——
      //   都空=不绑（运行期回落配置现值=现行为）；都有=账号经探针带出的小程序；只其一=表单没走绑定流程 → 拒
      const dAcc = n.account === undefined || n.account === null ? '' : String(n.account).trim();
      const dMp = n.miniapp === undefined || n.miniapp === null ? '' : String(n.miniapp).trim();
      if (dAcc && !dMp) return 'plats.点众.account 已填但 miniapp 缺——请在表单点「绑定小程序」由账号探针带出（禁手填）';
      if (!dAcc && dMp) return 'plats.点众.miniapp 已填但 account 缺——点众小程序必须由账号绑定带出（先输入账号点绑定）';
      if (dAcc && !leafOk(dAcc)) return `plats.点众.account 需 1~${LEAF_NAME_MAX} 字`;
      if (dMp && !leafOk(dMp)) return `plats.点众.miniapp 需 1~${LEAF_NAME_MAX} 字`;
      const cErr = credErr(n, 'plats.点众'); // 2026-11-15 P2：点众密码随账号（account 已与 miniapp 捆绑，password 只需随 account）
      if (cErr) return cErr;
    } else {
      const e = chainNodeErr(n, `plats.${p}`, p);
      if (e) return e;
      if (p !== '九州') {
        const ce = requiredLoginCredErr(n, `plats.${p}`);
        if (ce) return ce;
        const me = requiredMiniappErr(n, `plats.${p}`);
        if (me) return me;
      }
    }
  }
  return null;
}
/** 2026-11-16 作者令「先选账号再选小程序，回传/充值必须在指定的账号中探针，不然将毫无意义」：探针账号核验纯函数。
 *  调用方（panel accSetProbePlat/accSetProbeMiniapp）先做 spawn 前拒（账号空不白跑），spawn 后带实读身份复核。
 *  分档：九州=无账号行（令②）跳核验（身份由跑手 user/detail 既有硬闸管）／凤凰=已验证账密会话的原生身份锚核验／
 *       番茄=**豁免**（2026-11-17 作者令「番茄人工登陆即可」：登录由人工保证，撤原 whoami-pending 拒探；账号仍须填）／
 *       边锋=同源直比（登录账号=email，大小写不敏感；2026-11-17 重登后 e2e 实证 ✓）／
 *       点众·七猫·知乎·掌阅=身份字段与登录账号不同源 → 身份锚（锚空=首验放行+回传锚随保存落档；有锚=比锚，变了=拒）。
 *  返回 {ok:true, anchor?} | {ok:false, error, note}；恒零写入、失败原文呈报禁猜放行。 */
export function whoamiGate(plat, loginAccount, whoami, idAnchor) {
  if (plat === '九州') {
    const actual=String(whoami||'').trim(), expected=idAnchor==null?'':String(typeof idAnchor==='object'?'':idAnchor).trim();
    if(!actual)return {ok:false,error:'whoami-unavailable',note:'九州当前业务小程序身份未取得，拒绝候选'};
    if(expected&&expected!==actual)return {ok:false,error:'account-mismatch',note:'九州当前业务小程序与档锚不符，拒绝候选'};
    return {ok:true,anchor:actual};
  }
  const acct = String(loginAccount || '').trim();
  if (!acct) return { ok: false, error: 'account-required', note: '先选账号才能刷新候选（账号优先级大于小程序，作者令 2026-11-16）' };
  if (plat === '番茄') return { ok: true }; // 2026-11-17 作者令「番茄人工登陆即可」：登录人工保证 → 身份核验豁免（账号仍须填；原 whoami-pending 拒探作废）
  const cur = String(whoami || '').trim();
  if (!cur) return { ok: false, error: 'whoami-unavailable', note: `当前登录身份读不到（${plat}）——无法核验在指定账号中，拒探（禁猜放行）` };
  if (plat === '边锋') {
    if (cur.toLowerCase() !== acct.toLowerCase()) return { ok: false, error: 'account-mismatch', note: `当前登录=${cur} ≠ 所填账号=${acct}——不在指定账号中，拒探（先登录/接管到该账号后重试）` };
    return { ok: true };
  }
  const anc = idAnchor === undefined || idAnchor === null ? '' : String(typeof idAnchor === 'object' ? '' : idAnchor).trim();
  if (anc && anc !== cur) return { ok: false, error: 'account-mismatch', note: `当前登录身份=${cur} ≠ 档锚定身份=${anc}——账号已变，拒探（核对登录账号后重探，保存档更新锚）` };
  return { ok: true, anchor: cur };
}
/** 池校验：[{name,id}] ≥1（作者令「不硬性要求50/有几个上几个」）、id 全局唯一且数字 6~20 位 */
function poolKey(pool) {
  if (!pool?.length) return '';
  return JSON.stringify(pool.map(row => String(row.id).trim()).sort());
}
export function validatePool(pool) {
  if (!Array.isArray(pool)) return 'pool 须为数组 [{name,id}]';
  if (!pool.length) return '池账户至少 1 个（std=整池注入 L4 / nb=一策略一账户轮换，禁空池）';
  const ids = new Set();
  for (let i = 0; i < pool.length; i++) {
    const r = pool[i];
    const lab = `pool[${i}]`;
    if (!r || typeof r !== 'object') return `${lab} 须为 {name,id}`;
    if (!leafOk(r.name)) return `${lab}.name 需 1~${LEAF_NAME_MAX} 字`;
    const id = String(r.id ?? '').trim();
    if (!/^\d{6,20}$/.test(id)) return `${lab}.id 须为 6~20 位数字（巨量 advertiser_id）：「${id.slice(0, 24)}」`;
    if (ids.has(id)) return `${lab}.id 重复：${id}`;
    ids.add(id);
  }
  return null;
}
/** 池草稿校验（2026-11-16 池三形态令，**解析前**形态闸）：允许 只ID／只名称／`名称,ID` 三形态——
 *  每行 {name,id} 至少一值非空；id 若有=6~20 位数字；name 若有=合法叶值；非空 id 唯一。
 *  完整两值由保存探针解析/正名后走 validatePool 严校验（accSetsSave 落盘前再拦一道，双保险）。 */
export function validatePoolDraft(pool) {
  if (!Array.isArray(pool)) return 'pool 须为数组 [{name,id}]';
  if (!pool.length) return '池账户至少 1 个（std=整池注入 L4 / nb=一策略一账户轮换，禁空池）';
  const ids = new Set();
  for (let i = 0; i < pool.length; i++) {
    const r = pool[i];
    const lab = `pool[${i}]`;
    if (!r || typeof r !== 'object') return `${lab} 须为 {name,id}`;
    const name = r.name === undefined || r.name === null ? '' : String(r.name).trim();
    const id = r.id === undefined || r.id === null ? '' : String(r.id).trim();
    if (!name && !id) return `${lab} 名称/广告ID 均空（三形态：只ID／只名称／名称,ID 至少给一值）`;
    if (name && !leafOk(name)) return `${lab}.name 需 1~${LEAF_NAME_MAX} 字`;
    if (id && !/^\d{6,20}$/.test(id)) return `${lab}.id 须为 6~20 位数字（巨量 advertiser_id）：「${id.slice(0, 24)}」`;
    if (id) {
      if (ids.has(id)) return `${lab}.id 重复：${id}`;
      ids.add(id);
    }
  }
  return null;
}
/** 创量策略模板绑定校验：九平台各一名，常规/NB同口径（保存时探针验证已建） */
export function validateClTpl(clTpl, acc = 'B', chain = 'std', plats = null, partial = false) {
  if (!clTpl || typeof clTpl !== 'object' || Array.isArray(clTpl)) return `clTpl 缺失（${accSetTemplatePlatforms().length} 平台各绑一个创量策略模板名）`;
  for (const p of partial ? accSetConfiguredPlatforms(plats, acc, chain) : accSetTemplatePlatforms()) {
    const v = clTpl[p];
    if (!leafOk(v)) return `clTpl.${p} 缺模板名（命名如 ${setName('std', '抖小').replace('-', '')}${p.replace('凤凰网', '凤凰')}…=链+平台+面板；保存时探针验证已建）`;
  }
  return null;
}
/** 系统凭据校验（2026-11-16 作者令「在保存档前输入巨量和创量账户密码，保存建链后可延用到L4建策略」）：
 *  可选字段 `sysCred {ocean:{account,password}=巨量, cl:{account,password}=创量}`——缺省/空=老档零变化；
 *  每键走 credErr（密码须随账号 / 1~80 字 / 禁控制字符）；未知键拒（防键名手滑）；全空键由 accSetsSave 归一删除。
 *  语义：两值齐 → 保存前用该凭据登录（巨量口 ocean-login / 创量口 cl-keepalive）再跑双探针；创量位随档注入 L4（MOBGI_USER/PASS）。 */
export function validateSysCred(sc) {
  if (sc === undefined || sc === null) return null;
  if (typeof sc !== 'object' || Array.isArray(sc)) return 'sysCred 须为对象 {ocean=巨量, cl=创量}';
  for (const k of Object.keys(sc)) if (k !== 'ocean' && k !== 'cl') return `sysCred.${k} 未知键（只认 ocean=巨量 / cl=创量）`;
  for (const k of ['ocean', 'cl']) {
    const n = sc[k];
    if (n === undefined || n === null) continue;
    if (typeof n !== 'object' || Array.isArray(n)) return `sysCred.${k} 须为 {account,password}`;
    const err = credErr(n, `sysCred.${k}`);
    if (err) return err;
  }
  return null;
}

function validateDeliveryRoute(entry) {
  if (entry.route !== undefined && !['wechat', 'douyin'].includes(entry.route)) return '请选择微链路或抖链路';
  if (entry.route === 'wechat' && entry.libIn !== true) return null;
  const prices = entry.ingestPrices;
  if (prices == null) return null;
  const fields = ['chapter', 'max', 'min', 'suggest'];
  if (fields.some(key => !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(String(prices[key] ?? '')) ||
      !Number.isFinite(Number(prices[key])) || Number(prices[key]) <= 0)) {
    return '入库充值参数须为大于 0 的金额，最多两位小数';
  }
  if (Number(prices.min) > Number(prices.suggest) || Number(prices.suggest) > Number(prices.max)) {
    return '入库充值须满足最小充值 ≤ 推荐充值 ≤ 最大充值';
  }
  return null;
}

/** 整档校验（create/update 共用）；existingIds=同账号其它档 id（防撞 bid-1 与重复） */
export function validateBSet(e, existingIds = [], { credentialsOnly = false } = {}) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return 'bad-root';
  const id = String(e.id || '').trim();
  if (!B_ID_RE.test(id)) return `id 须形如 bid-N（常规，N≥2）或 nbid-N（NB，N≥1）：「${id}」`;
  const chain = String(e.chain || '');
  if (chain !== 'std' && chain !== 'nb') return 'chain 只认 std|nb（新建档分常规/NB 两型）';
  const [pfx, num] = [id.slice(0, id.indexOf('-')), Number(id.slice(id.indexOf('-') + 1))];
  if (chain === 'std' && (pfx !== 'bid' || num < 1)) return '常规档 id 从 bid-1 起';
  if (chain === 'nb' && num < 1) return 'NB 档 id 从 nbid-1 起';
  if (chain === 'nb' && pfx !== 'nbid') return 'NB 自建档 id 须为 nbid-N';
  if (existingIds.includes(id)) return `id 已存在：${id}`;
  if (!accSetsSupported(e.acc)) return 'acc 只认本机服务的 A、B 或 C；禁止借用其它机器账号';
  const label = String(e.label || '').trim();
  if (label.length > 30) return 'label 需 30 字以内（2026-11-17 作者令⑥标签输入已删 → 可留空，老档存量值照收）';
  const edan = String(e.edan || '').trim();
  if (!edan || edan.length > 12) return 'edan（面板/E段）需 1~12 字（如 抖大；派生看点/千字按值查表，未知值跑手会停问）';
  const name = String(e.name || '').trim();
  if (name !== setName(chain, edan)) return `name 须=「链-面板」（作者裁决1）：应为 ${setName(chain, edan)}，实为「${name}」`;
  const sfx = String(e.chanSfx || '').trim();
  if (!B_SFX_RE.test(sfx)) return `chanSfx 须形如 -b2（防同书跨档 12h 撞名 + handoff 分键）：「${sfx}」`;
  const routeError = validateDeliveryRoute(e);
  if (routeError) return routeError;
  const lib = String(e.libId || '').trim();
  // 2026-11-17 作者令⑦「是否入库都必填商品库ID」（推翻 2026-11-14「libIn=false → libId 须留空」）：
  //   libIn 只决定 L2 分支（是=送L4前走巨量入库两段式；否=跳过入库、L4 商品×抖音号轮换），两档都必须给库 ID；
  //   保存前由 accSetSaveProbes 恒跑 products 探针核该库在创量存在（0 行/不存在 → 拒存提示）。
  if (!credentialsOnly && !LIB_ID_RE.test(lib)) return `libId（商品库ID）必填（入库=是/否都要）须为 6~24 位数字：「${lib.slice(0, 24)}」`;
  // 2026-11-14 作者令「NB链弄两个选项，一个轮换，一个复用（单账户可建多个策略）」：池用法随档 nbMode（仅 NB）
  //   rotate=现行为（一策略一账户、台账发放、用尽停问）／reuse=池内表序循环、用完绕回 #1、永不报池用尽。
  //   缺省（字段缺/空）=rotate → 老档逐字节零变化；std=整池注入无轮换语义，带此字段即拒。
  const nbm = e.nbMode === undefined || e.nbMode === null ? '' : String(e.nbMode).trim();
  if (nbm) {
    if (chain !== 'nb') return `nbMode（池用法）仅 NB 档可设（常规=整池注入无轮换）：「${nbm.slice(0, 24)}」`;
    if (nbm !== 'rotate' && nbm !== 'reuse') return `nbMode 只认 rotate|reuse（轮换/复用）：「${nbm.slice(0, 24)}」`;
  }
  return null;
}
/** 全表唯一性（档名可重复，档 ID/内容区分；链名尾标 chanSfx 跨 std|nb 全局唯一，避免 12h 链名冲突） */
export function validateUnique(e, all) {
  for (const x of all) {
    if (x.id === e.id) continue;
    if (String(x.chanSfx || '') === String(e.chanSfx || '')) return `chanSfx 撞档：${e.chanSfx} 已被 ${x.id} 用（链名/备注会撞 12h 同名窗）`;
  }
  return null;
}
export function platformLoginConfigured(entry, platform) {
  const planned = entry?.loginPlatforms?.[platform];
  const saved = entry?.plats?.[platform];
  if (!saved) return false;
  if (platform === '知乎' && entry.zhLoginScope && !saved.idAnchor) return false;
  if (!planned || platform === '九州') return true;
  const matches = (a, b) => a?.account === b?.account && a?.password === b?.password;
  return platform === '点众'
    ? ['A', 'B'].every(slot => matches(planned.slots?.[slot], saved.slots?.[slot]))
    : matches(planned, saved);
}
export function systemLoginConfigured(entry, kind) {
  const planned = entry?.loginSystems?.[kind], active = entry?.sysCred?.[kind];
  return !planned || (planned.account === active?.account && planned.password === active?.password);
}
function normalizeLoginPair(value) {
  const { account, password } = value || {};
  if (typeof account !== 'string' || !account.trim() || typeof password !== 'string' || !password || credErr(value, '平台账密')) {
    throw Error('平台账号和密码须填写完整');
  }
  return { account: account.trim(), password };
}
function normalizeLoginPlatforms(input, acc, chain) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('平台账密格式错误');
  const allowed = accSetPlatforms(acc, chain);
  return Object.fromEntries(Object.entries(input).map(([name, value]) => {
    if (!allowed.includes(name)) throw Error('当前档不支持该平台');
    if (name === '九州') return [name, {}];
    if (name === '点众') return [name, { slots: { A: normalizeLoginPair(value?.slots?.A), B: normalizeLoginPair(value?.slots?.B) } }];
    return [name, normalizeLoginPair(value)];
  }));
}
/** 写盘（写前重读磁盘最新→校验→增量合并→原子写） */
function cidDisplayName(value) {
  if (typeof value !== 'string' || value.trim().length > 32 || /[\u0000-\u001f\u007f]/u.test(value)) throw Error('CID 名称限 32 个字符，请使用单行文字');
  return value.trim();
}
export function accSetsSave(e, { deleteId, acc = e?.acc || 'B', expectedRevision, products, libFile, ledgerFile, fault, restoreInstanceId, credentialsOnly = false, platformOnly = '', cidOnly = false, setOrangeSeed = false, orangeSeedCid, renameCid, deleteCids, logoutZh = false, logoutJz = false, wechatIngestEnabled, customer = false } = {}) {
  const lease = registryLock();
  try {
  recoverTransaction(REGISTRY_JOURNAL);
  _cache = null;
  if (expectedRevision !== undefined) assertAccSetRevision(deleteId || e.id, acc, expectedRevision);
  const stat = registryStat();
  const d = readRegistryFile(stat); // Every write validates the latest complete disk document.
  const raw = stat ? JSON.stringify(d) : '';
  if (!accSetsSupported(acc)) throw new Error('Unsupported account registry');
  const all = d.sets.filter(x => x && x.acc === acc);          // 唯一性/防撞按全量（跨链）
  if (wechatIngestEnabled !== undefined) {
    const previous = all.find(row => row.id === e?.id);
    if (!customer || previous?.route !== 'wechat' || typeof wechatIngestEnabled !== 'boolean') throw Error('请选择微链路投放档');
    const saved = { ...previous, libIn: wechatIngestEnabled, wechatIngestEnabled, revision:randomUUID() };
    const routeError = validateDeliveryRoute(saved);
    if (routeError) throw Error(routeError);
    d.sets[d.sets.indexOf(previous)] = saved;
  } else if (logoutJz) {
    const previous = all.find(row => row.id === e?.id);
    if (!customer || !previous?.plats?.九州?.sessionKey) throw Error('当前投放账户未登录九州');
    const plats = { ...previous.plats };
    delete plats.九州;
    d.sets[d.sets.indexOf(previous)] = { ...previous, plats, loginPlatforms:{ ...previous.loginPlatforms, 九州:{} }, jzLoginScope:randomUUID(), revision:randomUUID() };
  } else if (logoutZh) {
    const previous = all.find(row => row.id === e?.id);
    const pair = previous?.loginPlatforms?.知乎 || previous?.plats?.知乎;
    if (!customer || !pair?.account || !pair.password) throw Error('当前投放账户未配置知乎');
    const plats = { ...previous.plats };
    delete plats.知乎;
    // Older accounts store credentials only in plats. Keep the pair for the next login.
    if (!previous.loginPlatforms?.知乎) plats.知乎 = { account:pair.account, password:pair.password };
    d.sets[d.sets.indexOf(previous)] = { ...previous, plats, zhLoginScope:randomUUID(), revision:randomUUID() };
  } else if (orangeSeedCid !== undefined) {
    const previous = all.find(row => row.id === e?.id);
    const group = previous?.cids?.find(row=>row.id===orangeSeedCid);
    if (!customer || previous?.route!=='wechat' || !group?.identity || group.pool?.length!==1 ||
        !group.clAccount || group.clAccount!==previous.loginSystems?.cl?.account ||
        !group.oceanAccount || group.oceanAccount!==previous.loginSystems?.ocean?.account) throw Error('请选择本档已核验的单账户 CID');
    d.sets[d.sets.indexOf(previous)] = {...previous,orangeSeedCid:group.id,revision:randomUUID()};
  } else if (renameCid !== undefined) {
    const previous = all.find(row=>row.id===e.id);
    const group = previous?.cids?.find(item=>item.id===renameCid);
    if (!customer || !group) throw Error('CID 列表已变化，请重新选择');
    group.name = cidDisplayName(e.cidName);
    previous.revision = randomUUID();
  } else if (deleteCids !== undefined) {
    const previous = all.find(row => row.id === e?.id);
    if (!customer || !previous || previous.builtin) throw Error('请选择当前投放账户');
    if (!Array.isArray(deleteCids) || !deleteCids.length) throw Error('请选择要删除的 CID');
    const groups = previous.cids || [];
    const selected = new Set(deleteCids);
    const remaining = groups.filter(group => !selected.has(group.id));
    if (groups.length - remaining.length !== selected.size) throw Error('CID 列表已变化，请刷新后重新选择');
    const lastCidNumber = Math.max(previous.lastCidNumber || 0, ...groups.map(group => Number(group.id.slice(4))));
    const saved = { ...previous, cids:remaining, lastCidNumber, revision:randomUUID() };
    if (selected.has(saved.orangeSeedCid)) delete saved.orangeSeedCid;
    d.sets[d.sets.indexOf(previous)] = saved;
  } else if (cidOnly) {
    const previous = all.find(row => row.id === e?.id);
    if (!previous || e.acc !== acc) throw Error('投放账户不存在');
    const error = validatePool(e.pool);
    if (error || e.pool.length > 50) throw Error(error || '每个 CID 最多 50 个投放账户');
    if (setOrangeSeed && (!customer || previous.route!=='wechat' || e.pool.length!==1)) throw Error('橙子首投仅支持微链路单账户 CID');
    const key = poolKey(e.pool);
    const groups = previous.cids || [];
    const existing = groups.find(group => poolKey(group.pool) === key);
    const id = existing?.id || 'cid-' + (Math.max(previous.lastCidNumber || 0, ...groups.map(group => Number(group.id.slice(4)))) + 1);
    const name = e.cidName === undefined ? existing?.name : cidDisplayName(e.cidName) || existing?.name;
    let awemeBindings = e.awemeBindings;
    let selectedAwemeIds;
    if (previous.route === 'wechat' && !setOrangeSeed) {
      const selected = checkedWechatAwemeIds(e.selectedAwemeIds, awemeBindings, e.pool.map(row => row.id));
      selectedAwemeIds = [...selected].sort();
      awemeBindings = Object.fromEntries(e.pool.map(row => [row.id, awemeBindings[row.id].filter(item => selected.has(item.id))]));
    }
    const group = { id, ...(name && {name}), identity: existing?.identity || randomUUID(), pool: e.pool, awemeBindings,
      ...(selectedAwemeIds && { selectedAwemeIds }),
      clAccount:previous.loginSystems?.cl?.account, oceanAccount:previous.loginSystems?.ocean?.account };
    if (!group.clAccount || !group.oceanAccount) throw Error('请先保存巨量与创量的登录账号');
    d.sets[d.sets.indexOf(previous)] = { ...previous, revision:randomUUID(),
      ...(setOrangeSeed && {orangeSeedCid:id}),
      cids:existing ? groups.map(item => item === existing ? group : item) : [...groups, group] };
  } else if (platformOnly) {
    const previous = all.find(row => row.id === e?.id);
    if (!previous || e.acc !== acc || e.chain !== previous.chain || !accSetPlatforms(acc, e.chain).includes(platformOnly)) {
      throw Error('未找到此档的可保存平台');
    }
    const node = e.plats?.[platformOnly];
    const error = validatePlats({ [platformOnly]: node }, acc, e.chain, true);
    if (error) throw Error(error);
    const saved = { ...previous, instanceId: poolInstance(previous), plats: { ...previous.plats, [platformOnly]: node }, revision: randomUUID() };
    if (!platformLoginConfigured(saved, platformOnly)) throw Error('平台账密已经变更，请重新登录并初始化');
    if (!previous.libId && e.edan !== undefined) {
      saved.edan = e.edan;
      saved.name = setName(saved.chain, saved.edan);
      const error = validateBSet(saved, [], { credentialsOnly:true });
      if (error) throw Error(error);
    }
    delete saved.l1Only;
    d.sets[d.sets.indexOf(previous)] = saved;
  } else if (credentialsOnly) {
    const previous = all.find(x => x.id === e?.id);
    if (!e || e.acc !== acc || e.id === B_BUILTIN && !previous && !customer) throw Error('请使用自建档保存平台账密');
    const shell = { id: e.id, acc, chain: e.chain, name: e.name, label: e.label, edan: e.edan,
      chanSfx: e.chanSfx, libIn: false, libId: '', plats: {}, clTpl: {}, pool: [] };
    if (previous && previous.chain !== e.chain) throw Error('编辑已保存的档不能更换链类型');
    if (!previous && !/^(?:bid|nbid)-[1-9]\d*$/.test(e.id)) throw Error('档 ID 须为 bid-N 或 nbid-N，数字不能带前导零');

    const others = all.filter(x => x.id !== e.id);
    const error = validateBSet(shell, others.map(x => x.id), { credentialsOnly:true }) || validateUnique(shell, all);
    if (error) throw Error(error);
    const loginPlatforms = normalizeLoginPlatforms(e.loginPlatforms, acc, e.chain);
    const providedSystems = e.loginSystems ?? {};
    if (!providedSystems || typeof providedSystems !== 'object' || Array.isArray(providedSystems) ||
        Object.keys(providedSystems).some(key => !['cl','ocean'].includes(key))) throw Error('巨量或创量账密格式错误');
    const loginSystems = Object.fromEntries(Object.entries(providedSystems).map(([key,value]) => [key,normalizeLoginPair(value)]));
    if (!Object.keys(loginPlatforms).length && !Object.keys(loginSystems).length) throw Error('请至少保存一个平台的登录配置');
    const loginName = typeof e.loginName === 'string' ? e.loginName.trim() : '';
    if (!loginName || loginName.length > 30) throw Error('档位显示名须为 1~30 字');
    if (all.some(row => row.id !== e.id && (row.loginName || row.name) === loginName)) throw Error('档位显示名已使用');
    const preset = e.deliveryPreset === undefined ? previous?.deliveryPreset : normalizeDeliveryPreset(e.deliveryPreset);
    const saved = { ...(previous || shell), instanceId: previous ? poolInstance(previous) : randomUUID(), loginScope: previous ? previous.loginScope || previous.id : randomUUID(), ...(preset && { deliveryPreset: preset }), chanSfx: shell.chanSfx, loginPlatforms, loginSystems, loginName, revision: randomUUID() };
    if (previous?.loginSystems?.cl?.account !== loginSystems.cl?.account ||
        previous?.loginSystems?.ocean?.account !== loginSystems.ocean?.account) delete saved.orangeSeedCid;
    const previousRoute = previous?.route || 'douyin';
    if (previous && e.route !== undefined && e.route !== previousRoute) {
      if (!customer) throw Error('已保存档的投放链路不可更换，请新建账户档');
      // Keep the earlier configuration in this account's archive, outside the active lookup path.
      saved.inactiveRouteSettings = { ...previous.inactiveRouteSettings, [previousRoute]: {
        plats: previous.plats, clTpl: previous.clTpl, templateBindings: previous.templateBindings,
        namingEdan: previous.namingEdan, libIn: previous.libIn, libId: previous.libId,
        ingestPrices: previous.ingestPrices,
      } };
      saved.plats = {};
      saved.clTpl = {};
      delete saved.templateBindings;
    }
    if (e.route !== undefined) {
      saved.route = e.route;
      saved.libIn = saved.route === 'wechat' ? previous?.route === 'wechat' && previous.wechatIngestEnabled === true : e.libIn === true;
      if (saved.route !== 'wechat') delete saved.wechatIngestEnabled;
    }
    if (e.ingestPrices === null) delete saved.ingestPrices;
    else if (e.ingestPrices !== undefined) saved.ingestPrices = e.ingestPrices;
    const routeError = validateDeliveryRoute(saved);
    if (routeError) throw Error(routeError);
    if (e.namingEdan !== undefined) {
      const value = typeof e.namingEdan === 'string' ? e.namingEdan.trim() : '';
      if (!value || value.length > 12 || /[【】\p{Cc}\p{Zl}\p{Zp}]|-FG/u.test(value)) {
        throw Error('命名码 E 段须为 1~12 字，不能含括号、换行或 -FG');
      }
      saved.namingEdan = value;
    }
    if (e.libId !== undefined) {
      const libraryId = String(e.libId).trim();
      if ((libraryId || saved.libId) && !LIB_ID_RE.test(libraryId)) throw Error('商品库 ID 须为 6~24 位数字');
      if (e.namingEdan === undefined) {
        saved.edan = shell.edan;
        saved.name = shell.name;
      }
      // The active library and its product table must switch together at delivery validation.
      if (libraryId === String(saved.libId || '')) delete saved.pendingLibId;
      else saved.pendingLibId = libraryId;
    }
    delete saved.l1Only;
    if (previous?.loginSystems?.cl?.account !== loginSystems.cl?.account) delete saved.awemeBindings;
    if (previous) d.sets[d.sets.indexOf(previous)] = saved;
    else d.sets.push(saved);
  } else if (deleteId) {
    const idx = d.sets.findIndex(x => x && x.id === deleteId && x.acc === acc);
    const original = deleteId === B_BUILTIN && !d.disabledBuiltins?.[acc];
    if (idx < 0 && !original) throw new Error(`档不存在：${deleteId}`);
    const deleted = idx >= 0 ? d.sets[idx] : { id: deleteId, chain: 'std', chanSfx: '' };
    const retired = {
      id: deleted.id, chain: deleted.chain, chanSfx: String(deleted.chanSfx || ''),
      instanceId: poolInstance(deleted), poolKey: poolKey(deleted.pool), libId: deleted.libId || '',
      loginName: deleted.loginName || deleted.name || '', deletedAt: new Date().toISOString(),
    };
    d.retiredSets = { ...d.retiredSets, [acc]: [...(d.retiredSets?.[acc] || []), retired] };
    if (idx >= 0) d.sets.splice(idx, 1);
    if (deleteId === B_BUILTIN) d.disabledBuiltins = { ...(d.disabledBuiltins || {}), [acc]: true };
  } else {
    const previous = all.find(x => x.id === e?.id);

    if (previous && previous.chain !== e.chain) throw new Error('编辑配置不可更换链类型');
    const others = all.filter(x => x.id !== e.id).map(x => x.id);
    e = { ...e };
    delete e.wechatIngestEnabled;
    if (e.route === 'wechat') {
      e.libIn = previous?.route === 'wechat' && previous.wechatIngestEnabled === true;
      e.wechatIngestEnabled = e.libIn;
    }
    const ve = validateBSet(e, others); if (ve) throw new Error(ve);
    const vu = validateUnique(e, all); if (vu) throw new Error(vu);
    const vp = validatePlats(e.plats, acc, e.chain, true); if (vp) throw new Error(vp);
    e = { ...e };
    delete e.deliveryPreset;
    delete e.lastCidNumber;
    if (previous?.lastCidNumber) e.lastCidNumber = previous.lastCidNumber;
    delete e.orangeSeedCid;
    if (previous?.orangeSeedCid) e.orangeSeedCid = previous.orangeSeedCid;
    delete e.cids;
    if (previous?.cids) e.cids = previous.cids;
    if (previous?.pendingLibId !== undefined && e.libId !== previous.pendingLibId) {
      throw Error('商品库 ID 已变更，请重新打开后续投放设置');
    }
    delete e.pendingLibId;
    delete e.inactiveRouteSettings;
    if (previous?.inactiveRouteSettings) e.inactiveRouteSettings = previous.inactiveRouteSettings;
    delete e.namingEdan;
    if (previous?.namingEdan !== undefined) e.namingEdan = previous.namingEdan;
    if (previous?.deliveryPreset) e = { ...e, deliveryPreset: previous.deliveryPreset };
    if (previous?.loginPlatforms) {
      e = { ...e, loginPlatforms: previous.loginPlatforms, loginSystems: previous.loginSystems, loginName: previous.loginName };
      if (Object.keys(e.plats).some(platform => !platformLoginConfigured(e, platform) &&
          JSON.stringify(e.plats[platform]) !== JSON.stringify(previous.plats?.[platform]))) {
        throw Error('平台账号已变更，请用投放账户保存的账密重新登录并初始化');
      }
    } else { delete e.loginPlatforms; delete e.loginSystems; delete e.loginName; }
    delete e.l1Only;
    if (!systemLoginConfigured(e, 'cl') || (e.libIn !== false && !systemLoginConfigured(e, 'ocean'))) {
      throw Error('请用档内已保存账密完成巨量或创量登录，并保存投放设置');
    }
    const routingError = validateClTpl(e.clTpl, acc, e.chain, e.plats, true) || validatePool(e.pool) || validateSysCred(e.sysCred);
    if (routingError) throw new Error(routingError);
    if (e.acc !== acc) throw new Error('Account registry scope mismatch');
    // 2026-11-16 作者令「保存档前输入巨量和创量账户密码」：sysCred 归一——账号 trim、全空键删、整空删字段（存盘只留真值）
    if (e.sysCred && typeof e.sysCred === 'object') {
      for (const k of Object.keys(e.sysCred)) {
        const n = e.sysCred[k];
        const a = n && n.account !== undefined && n.account !== null ? String(n.account).trim() : '';
        const w = n && n.password !== undefined && n.password !== null ? String(n.password) : '';
        if (!a && !w) delete e.sysCred[k]; else e.sysCred[k] = { account: a, password: w };
      }
      if (!Object.keys(e.sysCred).length) delete e.sysCred;
    }
    const idx = d.sets.findIndex(x => x && x.id === e.id && x.acc === acc);
    const saved = { ...e };
    saved.loginScope = previous?.loginScope || e.id;
    delete saved.jzLoginScope;
    if (previous?.jzLoginScope) saved.jzLoginScope = previous.jzLoginScope;
    delete saved.zhLoginScope;
    if (previous?.zhLoginScope) saved.zhLoginScope = previous.zhLoginScope;
    saved.instanceId = previous ? poolInstance(previous) : randomUUID();
    if (!previous?.pool?.length && !previous?.cids?.length) {
      const history = d.retiredSets?.[acc] || [];
      const key = poolKey(saved.pool);
      const candidates = history.filter(row => row.chain === saved.chain && row.poolKey === key &&
        row.instanceId && !all.some(active => poolInstance(active) === row.instanceId));
      const selected = restoreInstanceId ? candidates.find(row => row.instanceId === restoreInstanceId) :
        candidates.length === 1 ? candidates[0] : null;
      if (restoreInstanceId && !selected) throw Error('历史池已变更，请重新选择');
      if (candidates.length > 1 && !selected) {
        const error = new Error('有多个已删除的档使用相同账户池，请选择要恢复的档');
        error.poolChoices = candidates.map(({ instanceId, id, loginName, deletedAt }) => ({ instanceId, id, loginName, deletedAt }));
        throw error;
      }
      if (selected) {
        saved.instanceId = selected.instanceId;
        d.retiredSets[acc] = history.filter(row => row !== selected);
      }
    }
    saved.revision = randomUUID(); delete saved.poolCount;
    delete saved.builtin; // 客户端不得伪造内置标记绕开档执行链
    if (idx >= 0) d.sets[idx] = saved; else d.sets.push(saved);
    if (e.id === B_BUILTIN && d.disabledBuiltins) delete d.disabledBuiltins[acc];
    // 2026-11-16 作者令①「保存档后存各平台账号密码草稿，下次新建档不用重复输入、也可更换」：
    //   保存即把该档 plats 的 account/password 并入顶层 credDraft（同文件 0600 原子写）；
    //   该平台至少一值非空才更新草稿、双空不抹旧稿（没填凭据的档不动别人的草稿）。
    const ownDraft = d.credDraftByAccount && d.credDraftByAccount[acc];
    const draft = ownDraft && typeof ownDraft === 'object' ? { ...ownDraft } : acc === 'B' && d.credDraft && typeof d.credDraft === 'object' ? { ...d.credDraft } : {};
    for (const p of ACC_SET_PLATS) {
      const n = e.plats && e.plats[p]; if (!n || typeof n !== 'object') continue;
      const a = n.account === undefined || n.account === null ? '' : String(n.account).trim();
      const w = n.password === undefined || n.password === null ? '' : String(n.password);
      if (a || w) draft[p] = { account: a, password: w };
    }
    // 2026-11-16 作者令：巨量/创量系统凭据同入草稿（键=巨量/创量，与 8 平台键不撞；同「至少一值非空才更新、双空不抹旧」）
    for (const [dk, sk] of [['巨量', 'ocean'], ['创量', 'cl']]) {
      const n = e.sysCred && e.sysCred[sk]; if (!n) continue;
      const a = n.account === undefined || n.account === null ? '' : String(n.account).trim();
      const w = n.password === undefined || n.password === null ? '' : String(n.password);
      if (a || w) draft[dk] = { account: a, password: w };
    }
    d.credDraftByAccount = { ...(d.credDraftByAccount || {}), [acc]: draft };
    if (acc === 'B') d.credDraft = draft;
  }
  const changes = [];
  if (products !== undefined) {
    const saved = d.sets.find(row => row.acc === acc && row.id === e?.id);
    if (saved) {
      const key = acc.toLowerCase() + '-' + poolStorageKey(saved);
      libFile ??= path.join(path.dirname(ACC_SET_PATH), 'assets', 'accset-lib-' + key + '.tsv');
      ledgerFile ??= path.join(path.dirname(ACC_SET_PATH), 'cl-combo-accset-' + key + '.json');
    }
    if (!saved || !e || !['std', 'nb'].includes(e.chain) || !Array.isArray(products) || !products.length || !libFile || !ledgerFile) throw new Error('invalid-product-commit');
    const previous = raw ? JSON.parse(raw).sets.find(x => x?.acc === acc && x.id === e.id) : null;
    const history = raw ? JSON.parse(raw).retiredSets?.[acc] || [] : [];
    const restored = history.find(row => row.instanceId === saved.instanceId && row.poolKey);
    const priorLibrary = previous?.pool?.length ? previous.libId : restored?.libId;
    const changed = priorLibrary !== undefined && String(priorLibrary || '') !== String(e.libId || '');
    const priorText = !changed && fs.existsSync(libFile) ? fs.readFileSync(libFile, 'utf8') : '';
    const tableBytes = mergeProductTable(priorText, products);
    if (changed) {
      const suffix = '.bak-' + Date.now() + '-' + randomUUID();
      const cidLedgers = (saved.cids || []).map(group =>
        ledgerFile.replace(/\.json$/, '-' + group.identity + '.json'));
      for (const file of [libFile, ledgerFile, ...cidLedgers]) {
        if (fs.existsSync(file)) changes.push({ target: file + suffix, bytes: fs.readFileSync(file) });
      }
      for (const file of [ledgerFile, ...cidLedgers]) {
        if (fs.existsSync(file)) changes.push({ target: file, bytes: null });
      }
    }
    changes.push({ target: libFile, bytes: tableBytes });
  }
  const oldEntry = raw && JSON.parse(raw).sets.find(row=>row.acc===acc && row.id===(deleteId || e?.id));
  const nextEntry = d.sets.find(row=>row.acc===acc && row.id===(deleteId || e?.id));
  if ([oldEntry,nextEntry].some(row=>row?.chain==='std' && row.pool?.length)) {
    const historyFile=path.join(path.dirname(REGISTRY_JOURNAL),'l8-media-pools.json');
    const history=readPoolHistory(historyFile), before=JSON.stringify(history), at=Date.now();
    rememberPool(history,oldEntry,at-1);
    rememberPool(history,nextEntry,at);
    if(JSON.stringify(history)!==before)changes.push({target:historyFile,bytes:JSON.stringify(history)});
  }
  changes.push({ target: ACC_SET_PATH, bytes: JSON.stringify(d, null, 1) });
  const committed = commitFiles(changes, { journal: REGISTRY_JOURNAL, fault });
  _registryEverExisted = true; _cache = d; _mtimeMs = registryStamp(fs.statSync(ACC_SET_FILE));
  return { ...d, commitCleanupPending: committed.cleanupPending };
  } finally { releaseLease(lease); }
}

