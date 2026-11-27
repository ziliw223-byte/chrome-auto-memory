#!/usr/bin/env node
// L1 三参数真源读取器（小程序 / 回传设置 / 充值配置 · 一类 A/B + C（2026-11-08 C 新表接入）· std+nb 同表）
// 2026-11-02 作者令「分离出 AB 账号的小程序/回传/充值 → 数据文件」落地；策划拍板：数据文件 + 工作台矩阵页。
//
// 取值口径（红线）：
//   - 读 runner/l1-params.json；**文件缺失/非法 → 全部返 null → 调用方回落硬编码缺省 = 行为零变化**
//   - 回填 A/B/C（2026-11-08 作者 C 新表接入，C 节点=新号新小程序三参数）；D/未知账号 → null，禁注入；status=frozen 平台（宜阅）→ null，不进执行
//   - env 覆盖位仍在各跑手最外层，优先级最高（本文件次之，硬编码缺省兜底）
//   - NB 链回传 2026-11-03 起单列 nb.callback（作者表「AB两侧NB账号配置」，AB 同值；未单列仍继承 std 兜底）
//
// 用法：
//   node runner/l1-params.mjs --selftest   纯函数自检（零写入零网络，断言真源取值）
//   node runner/l1-params.mjs --show       打印当前解析矩阵（人读）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process'; // 仅 --selftest 客户模式门子进程用（2026-11-13）
import { fileURLToPath } from 'node:url';
import { customerMode, apNode } from './account-params.mjs'; // 2026-01-08 T7：客户档案 'l1' 整棵替换 + 缺参数停问
import { bSetActive, bSetPlatNode } from './acc-sets.mjs'; // 2026-11-14 B·常规投放账户档（作者令「用户自主增加投放账户」）：单点消费 env L1_ACC_SET，缺档硬停禁回落

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const L1_PARAMS_FILE = path.join(HERE, 'l1-params.json');

let _cache; let _loaded = false;
function doc() {
  if (!_loaded) {
    _loaded = true;
    try { _cache = JSON.parse(fs.readFileSync(L1_PARAMS_FILE, 'utf8').replace(/^\uFEFF/, '')); }
    catch { _cache = null; } // 缺失/坏 JSON → null（=全回落硬编码，零变化）
  }
  return _cache;
}
/** 测试/热读用：丢弃缓存重新读盘 */
export function l1Reload() { _loaded = false; _cache = undefined; return doc(); }
/** 原始文档（面板/诊断用）：{ok, params|note} */
export function l1Doc() { const d = doc(); return d ? { ok: true, params: d } : { ok: false, note: 'l1-params.json 缺失或非法（跑手回落硬编码缺省）' }; }

const platNode = p => {
  const d = customerMode() ? (apNode('l1') || null) : doc(); // 2026-01-08 T7：客户模式=account.json 'l1' 节点整棵替换 l1-params.json
  const n = d && d.platforms && d.platforms[String(p || '')];
  return (n && typeof n === 'object' && n.status !== 'frozen') ? n : null; // 冻结平台不进执行
};
// 客户模式缺参数停问（callback/recharge 必填：禁回落跑手内硬编码=作者值；FQ_C 守卫教训推广）
// 2026-11-09 掌阅收集排障逃生：L1_STRICT=0 → 返 null 临时回落（同 account-params ACCT_STRICT 口径，
//   **仅供 枚举档/向导收集 参数期**——新平台参数缺失时枚举档自身也走本函数=鸡生蛋；禁长期）。
const strictMiss = (what, plat, acc, chain, slot) => {
  if (process.env.L1_STRICT === '0') {
    console.error(`[l1-params] ⚠️ 客户模式缺 ${plat}/${acc}/${chain}${slot ? '/' + slot : ''} 的 ${what}，L1_STRICT=0 逃生档临时回落（仅供枚举档收集，禁长期）`);
    return null;
  }
  throw new Error(`缺参数停问：account.json l1.platforms 缺 ${plat}/${acc}/${chain}${slot ? '/' + slot : ''} 的 ${what}（客户模式禁回落内置值；补齐后 setup-params --check）`);
};

/** 账号节点（仅 A/B）；点众 B 分槽（node.slots），其余平台账号级直取 */
export function l1Account(plat, acc) {
  const p = platNode(plat); if (!p) return null;
  const a = String(acc || ''); if (a !== 'A' && a !== 'B' && a !== 'C') return null;
  const n = p[a];
  return (n && typeof n === 'object') ? n : null;
}
/** C·常规 cid-2 档取 `std2` 节点（2026-11-13 作者裁决「建链接必须选其一、不设置缺省」；spec §3 #1）
 *  **值级硬停**：缺节点 / callback 缺 name或id / recharge 缺或标号不全 → 直接 throw。
 *  为什么不走 strictMiss：那只在 customerMode() 触发；机器C 非客户机 → 返 null 会被各跑手
 *  `|| 硬编码缺省`（qm 卡50/抖大39.9、zh 28416…）静默兜走 = 拿原面板值建 cid-2 链且不报错。
 *  纯函数（合成节点直测，不碰真文件）。 */
export function std2Node(node, label) {
  const s2 = node && node.std2;
  if (!s2 || typeof s2 !== 'object') throw new Error(`缺参数停问：C·cid-2 缺 ${label} std2 节点——禁回落 std（l1-params.json 未落 std2 或本机未同步）`);
  const cb = s2.callback;
  if (!cb || !cb.name || !cb.id) throw new Error(`缺参数停问：C·cid-2 ${label} std2.callback 不全（需 name+id）——禁回落 std`);
  const r = s2.recharge;
  if (!r || typeof r !== 'object') throw new Error(`缺参数停问：C·cid-2 ${label} std2.recharge 缺失——禁回落 std`);
  const keyed = !!(r['1'] || r['2']);
  for (const k of (keyed ? ['1', '2'] : [''])) {
    const o = k ? r[k] : r;
    if (!o || !o.name || !o.id) throw new Error(`缺参数停问：C·cid-2 ${label} std2.recharge${k ? '.' + k : ''} 不全（需 name+id）——禁回落 std`);
  }
  return s2;
}
/** cid-2 档判据（字面写全；`L1_CHAIN=nb` 必须进条件——l1CallbackRaw 的 nb 缺节点回退会以 chain='std' 形参回进来，
 *  否则 CLI 同设两 env 时 NB 回退会误取 std2）：C + std + 非nb + L1_ACC_SET=cid-2 */
const cid2On = (acc, chain) => String(acc) === 'C' && String(chain || 'std') === 'std'
  && process.env.L1_CHAIN !== 'nb' && process.env.L1_ACC_SET === 'cid-2';
/** 链节点 {callback?, recharge?}；slot=点众槽位（平台带 slots 时必传，否则返 null=安全回落）
 *  2026-11-13 cid-2：命中 cid2On → 取 `std2`（缺/不全 = std2Node throw 硬停，禁回落 std） */
export function l1Chain(plat, acc, chain, slot) {
  const ch = String(chain || 'std');
  if (ch === 'std' || ch === 'nb') { const be = bSetActive(acc, ch); if (be) return bSetPlatNode(be, plat, slot); }
  const a = l1Account(plat, acc); if (!a) return null;
  let node = a;
  if (a.slots) { if (!slot || !a.slots[slot]) return null; node = a.slots[slot]; }
  // 2026-11-14 B·投放账户档（作者令「用户自主增加投放账户」+ 八条改版；蓝本=C cid2On）：
  //   B + std|nb(形参) + L1_ACC_SET=注册过的自建档 bid-N/nbid-N → 取档 plats 节点（缺/不全 = bSetPlatNode throw 硬停禁回落；
  //   env 链与请求链不匹配 = panel 误注入 → bSetActive throw）。bid-1/未设/未注册 id → 不进分支 = 现行为逐字节零变化。

  const c = cid2On(acc, ch) ? std2Node(node, `${plat}/C${slot ? '/' + slot : ''}`) : node[ch];
  return (c && typeof c === 'object') ? c : null;
}
/** 小程序（账号级；nb 可有 nb_miniapp 覆盖——知乎 B NB=栀清短篇） */
export function l1Miniapp(plat, acc, chain) {
  const ch = String(chain || 'std') === 'nb' ? 'nb' : 'std';
  // 2026-11-14 v3（小程序先行令）：B+档 env+链匹配 → 档 plats[plat].miniapp（档内值单点驱动 fq/qm/zh/sw/gaia 取小程序）；
  //   档未落该平台字段（点众/九州等 L1 不绑小程序的平台）→ 回落账户现值=现行为；链不匹配=panel 误注入 → bSetActive throw。
  const be = bSetActive(acc, ch);
  if (be) {
    const mp = be.plats && be.plats[plat] && be.plats[plat].miniapp;
    if (mp) return String(mp);
    if (['七猫', '掌阅', '知乎', '番茄', '边锋', '凤凰网', '宜阅'].includes(plat)) {
      throw new Error(`所选档 ${be.id} 缺 ${plat} 小程序，禁止回落原配置`);
    }
  }
  const a = l1Account(plat, acc); if (!a) return null;
  if (ch === 'nb' && a.nb_miniapp) return String(a.nb_miniapp);
  return a.miniapp ? String(a.miniapp) : null;
}
/** L4 小程序名称前四个字符相同即匹配，也支持按平台、账号配置别名。 */
export function l4MiniappMatches(platform, account, expected, actual, chain = 'std') {
  if (!actual) return false;
  if (platform === '点众') {
    const templateName = String(actual).trim();
    const slots = bSetActive(account, chain)?.plats?.点众?.slots;
    const probedNames = [slots?.A?.miniapp, slots?.B?.miniapp].map(name => String(name || '').trim()).filter(Boolean);
    const candidates = probedNames.length ? probedNames : [String(expected || '').trim()];
    if (templateName && candidates.some(name => name.includes(templateName))) return true;
  }
  if (!expected) return false;
  if (actual === expected) return true;
  const expectedPrefix = [...expected].slice(0, 4);
  const actualPrefix = [...actual].slice(0, 4);
  if (expectedPrefix.length === 4 && actualPrefix.length === 4
    && expectedPrefix.join('') === actualPrefix.join('')) return true;
  const groups = l1Account(platform, account)?.l4MiniappAliases;
  return Array.isArray(groups) && groups.some(names =>
    Array.isArray(names) && names.includes(expected) && names.includes(actual));
}

/** 回传 {name,id}；nb 未单列 → 继承 std */
export function l1Callback(plat, acc, chain = 'std', slot) {
  const v = l1CallbackRaw(plat, acc, chain, slot);
  return (v == null && customerMode()) ? strictMiss('callback', plat, acc, chain, slot) : v;
}
function l1CallbackRaw(plat, acc, chain = 'std', slot) {
  const grab = src => (src && src.callback && src.callback.name)
    ? { name: String(src.callback.name), id: String(src.callback.id || '') } : null;
  const c = grab(l1Chain(plat, acc, chain, slot));
  if (c) return c;
  if (String(chain) === 'nb') return grab(l1Chain(plat, acc, 'std', slot)); // 继承常规
  return null;
}
/** 充值 {name,id}（按标号；recharge 恒为 {"1":..,"2":..} 标号键式，兼容整对象平铺） */
export function l1Recharge(plat, acc, chain = 'std', mark, slot) {
  const v = l1RechargeRaw(plat, acc, chain, mark, slot);
  return (v == null && customerMode()) ? strictMiss('recharge', plat, acc, chain, slot) : v;
}
function l1RechargeRaw(plat, acc, chain = 'std', mark, slot) {
  const c = l1Chain(plat, acc, chain, slot); if (!c) return null;
  const r = c.recharge; if (!r || typeof r !== 'object') return null;
  const one = (r['1'] || r['2']) ? (r[String(mark || 1)] || r['1']) : r; // 标号键式优先，平铺兜底
  if (!one || !one.name) return null;
  return { name: String(one.name), id: String(one.id || '') };
}
/** 资产类型 {appType}（链级，如「抖音小程序」/「微信小程序」）；未列 → null=调用方回落硬编码分档（零变化）。
 *  2026-11-02 知乎 A std 切抖音小程序「茯神草阅读」首用；std/nb 可异资产（A NB=微信小程序 栀清短篇）。 */
export function l1AppType(plat, acc, chain = 'std', slot) {
  const c = l1Chain(plat, acc, chain, slot);
  return (c && c.appType) ? String(c.appType) : null;
}

// ═══════════════════ 投放参数 deploy 段（2026-11-13 L1 配置自服务）═══════════════════
// 设计真源：docs/superpowers/specs/2026-11-13-L1配置自服务-design.md §2/§3
// 取值口径：env 显式 > 本文件 deploy 段 > 跑手内置缺省；**缺段/缺文件/坏段 → undefined → 调用方回落内置 = 行为零变化**
// 客户机铁则：customerMode()（runner/account.json 存在）→ 恒 undefined 不消费 deploy（客户真源=account.json，缺键停问纪律不动）
// 空值语义：deploy 段只存有效值（panel 拒空串落盘、页面留空=删键）→ 读取用 ??/|| 回落即安全

/** deploy 段 schema 元数据（panel l1ParamsValidate 与 --selftest 同源消费，防两处校验漂移） */
export const DEPLOY_SCHEMA = {
  top: ['holder', 'edan', 'jz', 'dz', 'qm', 'fq'],
  accs: ['A', 'B', 'C'],
  edanValues: ['抖大', '抖小', '抖超超小', '抖汐', '微大', '微小'],
  maxStr: 30,
};

/** deploy 内置缺省表 = 各跑手现内置值的镜像（面板 effective/placeholder 用；跑手回落仍用各自内置字面量，此处仅供显示与 selftest 锁值） */
export const DEPLOY_DEFAULTS = {
  holder: { A: '汪自立（短篇）', B: '向子龙', C: '王伟' },
  edan: {
    NB: '抖超超小',
    A: { default: '抖小', keep: { gaia: '微大', 掌阅: '微大', yiyue: '微大', 宜阅: '微大' } },
    B: { default: '抖小', keep: { gaia: '微小', 掌阅: '微小', yiyue: '微小', 宜阅: '微小' }, override: { yiyue: '微小', 宜阅: '微小', sweetystory: '微小', 边锋: '微小', jz: '微小', 九州: '微小' } },
    C: { default: '抖大', override: {} },
  },
  jz: { payEpisode: 5, payAmount: { A: 400, B: 200 } },
  dz: { kandian: { 抖超超小: '100', 抖汐: '100', 抖大: '400', 抖小: '200' } },
  qm: { price: { A: '4', B: '2', C: '2' } },
  fq: { totalPrice: { A: '19.9', B: '6.9', C: '2' }, kwPrice: { 抖大: '2', 抖小: '2', 抖超超小: '1' } },
};

/** 按 '.' 路径读 root.deploy 子树（纯函数，测试直用）：缺段/路径缺/类型错 → undefined */
export function deployPath(root, p) {
  try {
    if (!root || typeof root !== 'object') return undefined;
    const d = root.deploy;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return undefined;
    let cur = d;
    for (const k of String(p || '').split('.')) {
      if (!k || cur == null || typeof cur !== 'object') return undefined;
      cur = cur[k];
    }
    return (cur === undefined || cur === null) ? undefined : cur;
  } catch { return undefined; }
}
/** 客户模式门 + 取值（selftest 注入合成 root 验证两态；生产走 l1Deploy） */
export function l1DeployGate(root, p) {
  if (customerMode()) return undefined; // 客户机不消费 deploy（真源=account.json）
  return deployPath(root, p);
}
/** 投放参数取值：按路径读本机 l1-params.json 顶层 deploy 子树；任何异常 → undefined（回落内置） */
export const l1Deploy = p => l1DeployGate(doc(), p);

/** deploy 段校验：null=缺段合法；返回 null=合法，否则错误串（panel POST 与 --selftest 同源） */
export function l1DeployValidate(dep) {
  if (dep == null) return null;
  if (typeof dep !== 'object' || Array.isArray(dep)) return 'deploy: bad-root';
  const { top, accs, edanValues, maxStr } = DEPLOY_SCHEMA;
  const isNum = v => (typeof v === 'number' ? Number.isFinite(v) && v > 0
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0);
  const isInt = v => isNum(v) && Number.isInteger(Number(v));
  const isStr = v => typeof v === 'string' && v.trim() !== '' && v.length <= maxStr;
  const isEseg = v => typeof v === 'string' && edanValues.includes(v);
  const isMap = v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;
  const bad = m => 'deploy: ' + m;
  const chkAccNum = (m, o) => { if (!isMap(o)) return bad(m + ' empty-value'); for (const [k, v] of Object.entries(o)) { if (!accs.includes(k)) return bad(`${m} bad-key ${k}`); if (!isNum(v)) return bad(`${m}.${k} bad-number`); } return null; };
  const chkEsegNum = (m, o) => { if (!isMap(o)) return bad(m + ' empty-value'); for (const [k, v] of Object.entries(o)) { if (!edanValues.includes(k)) return bad(`${m} bad-eseg ${k}`); if (!isNum(v)) return bad(`${m}.${k} bad-number`); } return null; };
  const chkEsegStr = (m, o) => { if (!isMap(o)) return bad(m + ' empty-value'); for (const [k, v] of Object.entries(o)) { if (typeof k !== 'string' || !k.trim() || k.length > 60) return bad(`${m} bad-key`); if (!isEseg(v)) return bad(`${m}.${k} bad-eseg ${v}`); } return null; }; // 键=平台名/别名（松），值=E段（严）
  for (const k of Object.keys(dep)) if (!top.includes(k)) return bad('bad-key ' + k);
  // holder：账号 → 主体名
  if ('holder' in dep) {
    const h = dep.holder; if (!isMap(h)) return bad('holder empty-value');
    for (const [k, v] of Object.entries(h)) { if (!accs.includes(k)) return bad(`holder bad-key ${k}`); if (!isStr(v)) return bad(`holder.${k} bad-string`); }
  }
  // edan：NB + 各账号 {default, keep, override}
  if ('edan' in dep) {
    const e = dep.edan; if (!isMap(e)) return bad('edan empty-value');
    for (const [k, v] of Object.entries(e)) {
      if (k === 'NB') { if (!isEseg(v)) return bad(`edan.NB bad-eseg ${v}`); continue; }
      if (!accs.includes(k)) return bad('edan bad-key ' + k);
      if (!v || typeof v !== 'object' || Array.isArray(v)) return bad(`edan.${k} empty-value`);
      for (const kk of Object.keys(v)) if (!['default', 'keep', 'override'].includes(kk)) return bad(`edan.${k} bad-key ${kk}`);
      if ('default' in v && !isEseg(v.default)) return bad(`edan.${k}.default bad-eseg ${v.default}`);
      if ('keep' in v) { const r = chkEsegStr(`edan.${k}.keep`, v.keep); if (r) return r; }
      if ('override' in v) { const r = chkEsegStr(`edan.${k}.override`, v.override); if (r) return r; }
      if (!('default' in v) && !('keep' in v) && !('override' in v)) return bad(`edan.${k} empty-value`);
    }
  }
  // jz：卡点整数 + 金额按账号
  if ('jz' in dep) {
    const j = dep.jz; if (!isMap(j)) return bad('jz empty-value');
    for (const k of Object.keys(j)) if (!['payEpisode', 'payAmount'].includes(k)) return bad('jz bad-key ' + k);
    if ('payEpisode' in j && !isInt(j.payEpisode)) return bad('jz.payEpisode bad-number');
    if ('payAmount' in j) { const r = chkAccNum('jz.payAmount', j.payAmount); if (r) return r; }
    if (!('payEpisode' in j) && !('payAmount' in j)) return bad('jz empty-value');
  }
  // dz：看点值按 E段
  if ('dz' in dep) {
    const z = dep.dz; if (!isMap(z)) return bad('dz empty-value');
    for (const k of Object.keys(z)) if (k !== 'kandian') return bad('dz bad-key ' + k);
    if ('kandian' in z) { const r = chkEsegNum('dz.kandian', z.kandian); if (r) return r; } else return bad('dz empty-value');
  }
  // qm：定价按账号
  if ('qm' in dep) {
    const q = dep.qm; if (!isMap(q)) return bad('qm empty-value');
    for (const k of Object.keys(q)) if (k !== 'price') return bad('qm bad-key ' + k);
    if ('price' in q) { const r = chkAccNum('qm.price', q.price); if (r) return r; } else return bad('qm empty-value');
  }
  // fq：整本价按账号 + 千字价按 E段
  if ('fq' in dep) {
    const f = dep.fq; if (!isMap(f)) return bad('fq empty-value');
    for (const k of Object.keys(f)) if (!['totalPrice', 'kwPrice'].includes(k)) return bad('fq bad-key ' + k);
    if ('totalPrice' in f) { const r = chkAccNum('fq.totalPrice', f.totalPrice); if (r) return r; }
    if ('kwPrice' in f) { const r = chkEsegNum('fq.kwPrice', f.kwPrice); if (r) return r; }
    if (!('totalPrice' in f) && !('kwPrice' in f)) return bad('fq empty-value');
  }
  return null;
}

/** 当前生效值扁平表（面板 GET `effective` → 页面 placeholder 单一真源）：键='holder.A'/'edan.A.keep.掌阅' 形路径 → 跑手实际会用的值。
 *  语义与设计 §3.1 接线逐点一致：标量=deploy 优先缺省回落；keep/override 表=**整表替换**（deploy 表存在时未列键回落账号缺省）；
 *  客户机（customerMode）→ 按无 deploy 计算（面板客户模式不附本字段，此处仅为口径完整）。depArg 仅供 selftest 注入。 */
export function l1DeployEffective(depArg) {
  const dep = depArg !== undefined ? depArg : (customerMode() ? undefined : ((doc() || {}).deploy));
  const D = DEPLOY_DEFAULTS;
  const d = (dep && typeof dep === 'object' && !Array.isArray(dep)) ? dep : {};
  const g = (o, ...ks) => { let c = o; for (const k of ks) { if (c == null || typeof c !== 'object') return undefined; c = c[k]; } return c; };
  const s = (v, fb) => (typeof v === 'string' && v.trim()) ? v : ((typeof v === 'number' && Number.isFinite(v) && v > 0) ? v : fb);
  const n = (v, fb) => { const x = s(v, null); if (x == null) return fb; const y = Number(x); return Number.isFinite(y) && y > 0 ? y : fb; };
  const keys2 = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])];
  const out = {};
  for (const a of DEPLOY_SCHEMA.accs) out[`holder.${a}`] = s(g(d, 'holder', a), D.holder[a]);
  out['edan.NB'] = s(g(d, 'edan', 'NB'), D.edan.NB);
  for (const a of DEPLOY_SCHEMA.accs) {
    const def = s(g(d, 'edan', a, 'default'), D.edan[a].default);
    out[`edan.${a}.default`] = def;
    for (const kind of ['keep', 'override']) {
      const raw = g(d, 'edan', a, kind);
      const depTbl = (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length) ? raw : null;
      const base = (D.edan[a][kind] && typeof D.edan[a][kind] === 'object') ? D.edan[a][kind] : {};
      for (const k of keys2(base, depTbl)) out[`edan.${a}.${kind}.${k}`] = depTbl ? s(g(depTbl, k), def) : s(g(base, k), def);
    }
  }
  out['jz.payEpisode'] = n(g(d, 'jz', 'payEpisode'), D.jz.payEpisode);
  for (const a of DEPLOY_SCHEMA.accs) out[`jz.payAmount.${a}`] = n(g(d, 'jz', 'payAmount', a), D.jz.payAmount[a]);
  for (const k of keys2(D.dz.kandian, g(d, 'dz', 'kandian'))) out[`dz.kandian.${k}`] = s(g(d, 'dz', 'kandian', k), D.dz.kandian[k]);
  for (const a of DEPLOY_SCHEMA.accs) out[`qm.price.${a}`] = s(g(d, 'qm', 'price', a), D.qm.price[a]);
  for (const a of DEPLOY_SCHEMA.accs) out[`fq.totalPrice.${a}`] = s(g(d, 'fq', 'totalPrice', a), D.fq.totalPrice[a]);
  for (const k of keys2(D.fq.kwPrice, g(d, 'fq', 'kwPrice'))) out[`fq.kwPrice.${k}`] = s(g(d, 'fq', 'kwPrice', k), D.fq.kwPrice[k]);
  return out;
}

// ── CLI ──────────────────────────────────────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] || '';
  if (mode === '--selftest-gate') {
    // 内部子模式（--selftest 派生）：AP_FILE=假档案 → customerMode 应为 true → 合成 root 有 deploy 也必须 undefined
    const _syn = { deploy: { jz: { payEpisode: 9 } } };
    const _v = l1DeployGate(_syn, 'jz.payEpisode');
    const _closed = customerMode() && _v === undefined;
    console.log(_closed ? 'gate-closed' : `gate-open:customerMode=${customerMode()} v=${JSON.stringify(_v)}`);
    process.exit(_closed ? 0 : 1);
  }
  if (mode === '--selftest') {
    const T = [];
    const eq = (label, got, want) => T.push([label, JSON.stringify(got) === JSON.stringify(want), got, want]);
    const d = l1Doc();
    eq('文件可读', d.ok, true);
    const plats = Object.keys((d.params && d.params.platforms) || {});
    eq('平台数≥8', plats.length >= 8, true);
    // 2026-11-19 作者令「解冻并加节点」：机器C 已解冻(宜阅 status→active)+补 C 节点；其余机存档仍 frozen
    //   → 本行按各机实况放行（不写死），「冻结→null」语义改由下方合成冻结断言锁（测完还原，各机均绿）
    eq('宜阅 status ∈ {active,frozen}', ['active', 'frozen'].includes(d.params.platforms['宜阅'] && d.params.platforms['宜阅'].status), true);
    eq('C 账号→放行(2026-11-08 新表)', !!l1Account('七猫', 'C'), true);
    eq('D 账号→null', l1Account('七猫', 'D'), null);
    // ── 2026-11-08 C 新表锁值（作者「这是C账号现在的配置」）──
    eq('七猫C充值(新表31053)', l1Recharge('七猫', 'C', 'std', 1) && l1Recharge('七猫', 'C', 'std', 1).id, '31053');
    eq('七猫C回传(1111换表24636卡50)', l1Callback('七猫', 'C', 'std') && l1Callback('七猫', 'C', 'std').id, '24636');
    eq('七猫C NB回传(1111单列24803全回传)', l1Callback('七猫', 'C', 'nb') && l1Callback('七猫', 'C', 'nb').id, '24803');
    eq('七猫C NB回传名(全回传)', l1Callback('七猫', 'C', 'nb') && l1Callback('七猫', 'C', 'nb').name, '全回传');
    eq('七猫C nb充值(2026-11-09 作者给值31488)', l1Recharge('七猫', 'C', 'nb', 1) && l1Recharge('七猫', 'C', 'nb', 1).id, '31488'); // 原断言「七猫C无nb→null」已过期（C NB 值 2026-11-09 到）
    eq('点众C槽A充值(新表18584327)', l1Recharge('点众', 'C', 'std', 1, 'A') && l1Recharge('点众', 'C', 'std', 1, 'A').id, '18584327');
    eq('点众C槽B充值(新表18584283)', l1Recharge('点众', 'C', 'std', 1, 'B') && l1Recharge('点众', 'C', 'std', 1, 'B').id, '18584283');
    eq('点众C槽A NB充值(新表18584814)', l1Recharge('点众', 'C', 'nb', 1, 'A') && l1Recharge('点众', 'C', 'nb', 1, 'A').id, '18584814');
    eq('点众C槽B NB充值(新表18584817)', l1Recharge('点众', 'C', 'nb', 1, 'B') && l1Recharge('点众', 'C', 'nb', 1, 'B').id, '18584817');
    eq('点众C槽A回传(1111换表451003)', l1Callback('点众', 'C', 'std', 'A') && l1Callback('点众', 'C', 'std', 'A').id, '451003');
    eq('点众C槽B回传(1111换表451003)', l1Callback('点众', 'C', 'std', 'B') && l1Callback('点众', 'C', 'std', 'B').id, '451003');
    eq('点众C槽A NB回传(1111单列451378)', l1Callback('点众', 'C', 'nb', 'A') && l1Callback('点众', 'C', 'nb', 'A').id, '451378');
    eq('点众C槽B NB回传(1111单列451378)', l1Callback('点众', 'C', 'nb', 'B') && l1Callback('点众', 'C', 'nb', 'B').id, '451378');
    eq('知乎C充值(新表28416)', l1Recharge('知乎', 'C', 'std', 1) && l1Recharge('知乎', 'C', 'std', 1).id, '28416');
    eq('知乎C NB充值(新表28794)', l1Recharge('知乎', 'C', 'nb', 1) && l1Recharge('知乎', 'C', 'nb', 1).id, '28794');
    eq('知乎C NB回传(1111单列 全回传2097…)', l1Callback('知乎', 'C', 'nb') && l1Callback('知乎', 'C', 'nb').id, '2097393960142615026');
    eq('知乎C appType(抖音小程序)', l1AppType('知乎', 'C', 'std'), '抖音小程序');
    eq('番茄C回传(1111换表1880810003527764)', l1Callback('番茄', 'C', 'std') && l1Callback('番茄', 'C', 'std').id, '1880810003527764');
    eq('番茄C NB回传(1111单列1880847411236899)', l1Callback('番茄', 'C', 'nb') && l1Callback('番茄', 'C', 'nb').id, '1880847411236899');
    eq('番茄C充值(新表1643826)', l1Recharge('番茄', 'C', 'std', 2) && l1Recharge('番茄', 'C', 'std', 2).id, '1643826');
    eq('边锋C充值(终裁表值928微大39.9)', l1Recharge('边锋', 'C', 'std', 1) && l1Recharge('边锋', 'C', 'std', 1).id, '928');
    eq('边锋C NB充值(终裁表值1146超超小)', l1Recharge('边锋', 'C', 'nb', 1) && l1Recharge('边锋', 'C', 'nb', 1).id, '1146');
    eq('边锋C回传(1111换表680卡50)', l1Callback('边锋', 'C', 'std') && l1Callback('边锋', 'C', 'std').id, '680');
    eq('边锋C NB回传(1111单列145全回传)', l1Callback('边锋', 'C', 'nb') && l1Callback('边锋', 'C', 'nb').id, '145');
    eq('九州C模板名(1111改名 王伟-抖大39.9)', l1Recharge('九州', 'C', 'std', 1) && l1Recharge('九州', 'C', 'std', 1).name, '王伟-抖大39.9');
    eq('九州C NB模板名(1111改名 王伟-抖超超小-全回传)', l1Recharge('九州', 'C', 'nb', 1) && l1Recharge('九州', 'C', 'nb', 1).name, '王伟-抖超超小-全回传');
    // ── 2026-11-09 掌阅新表锁值（作者「jz1 加入平台掌阅」：抖音小程序 墨影故事会/回传卡50%W(3121) AB公用/充值分链）──
    eq('掌阅A小程序(墨影故事会)', l1Miniapp('掌阅', 'A', 'std'), '墨影故事会');
    eq('掌阅A NB小程序(墨影故事会)', l1Miniapp('掌阅', 'A', 'nb'), '墨影故事会');
    eq('掌阅B小程序(墨影故事会)', l1Miniapp('掌阅', 'B', 'std'), '墨影故事会');
    eq('掌阅appType(抖音小程序)', l1AppType('掌阅', 'A', 'std'), '抖音小程序');
    eq('掌阅A std回传(1110回传换表 卡50%W#3121)', l1Callback('掌阅', 'A', 'std') && l1Callback('掌阅', 'A', 'std').id, '3121');
    eq('掌阅B std回传(1109B表ROI#3903)', l1Callback('掌阅', 'B', 'std') && l1Callback('掌阅', 'B', 'std').name, 'ROI');
    eq('掌阅A NB回传(1110回传换表 ROI#3903)', l1Callback('掌阅', 'A', 'nb') && l1Callback('掌阅', 'A', 'nb').id, '3903');
    eq('掌阅B NB回传(1109B表改回ROI#3903)', l1Callback('掌阅', 'B', 'nb') && l1Callback('掌阅', 'B', 'nb').id, '3903');
    eq('掌阅A充值标1(1110A表 抖小-xzl 45bc074e)', l1Recharge('掌阅', 'A', 'std', 1) && l1Recharge('掌阅', 'A', 'std', 1).id, '45bc074e');
    eq('掌阅A充值标2(1110A表 抖小-xzl 45bc074e)', l1Recharge('掌阅', 'A', 'std', 2) && l1Recharge('掌阅', 'A', 'std', 2).id, '45bc074e');
    eq('掌阅B充值(抖小-xzl 45bc074e)', l1Recharge('掌阅', 'B', 'std', 1) && l1Recharge('掌阅', 'B', 'std', 1).id, '45bc074e');
    eq('掌阅A NB充值(抖汐-xzl 5ba6135b)', l1Recharge('掌阅', 'A', 'nb', 1) && l1Recharge('掌阅', 'A', 'nb', 1).id, '5ba6135b');
    eq('掌阅B NB充值(抖汐-xzl 5ba6135b)', l1Recharge('掌阅', 'B', 'nb', 2) && l1Recharge('掌阅', 'B', 'nb', 2).id, '5ba6135b');
    eq('掌阅C小程序(青檐小说)', l1Miniapp('掌阅', 'C', 'std'), '青檐小说');
    eq('掌阅C常规充值(微高39.9 9527591d)', l1Recharge('掌阅', 'C', 'std', 1) && l1Recharge('掌阅', 'C', 'std', 1).id, '9527591d');
    eq('掌阅C NB充值(抖超超小 7b5b401f)', l1Recharge('掌阅', 'C', 'nb', 1) && l1Recharge('掌阅', 'C', 'nb', 1).id, '7b5b401f');
    eq('掌阅C回传(卡50 3198)', l1Callback('掌阅', 'C', 'std') && l1Callback('掌阅', 'C', 'std').id, '3198');
    eq('掌阅C NB回传(1111换表 全回传3915)', l1Callback('掌阅', 'C', 'nb') && l1Callback('掌阅', 'C', 'nb').id, '3915');
    { const yy = d.params.platforms['宜阅']; const bak = yy && yy.status; if (yy) yy.status = 'frozen'; const got = l1Account('宜阅', 'A'); if (yy) yy.status = bak; eq('冻结平台→null（合成冻结节点，测完还原）', got, null); }
    eq('未知平台→null', l1Account('不存在', 'A'), null);
    // ── 2026-11-02 晚 作者令「B侧常规点众…按照A的方法改成点众（中短账号）」B 侧常规换号锁新值 ──
    eq('点众B槽A回传(1109B表改回ROI·1355)', l1Callback('点众', 'B', 'std', 'A') && l1Callback('点众', 'B', 'std', 'A').id, '448183');
    eq('点众B槽B回传(1109B表改回ROI·1347)', l1Callback('点众', 'B', 'std', 'B') && l1Callback('点众', 'B', 'std', 'B').id, '448197');
    eq('点众B槽A NB回传(1109随std改回ROI)', l1Callback('点众', 'B', 'nb', 'A') && l1Callback('点众', 'B', 'nb', 'A').id, '448183');
    eq('点众B槽B NB回传(1109随std改回ROI)', l1Callback('点众', 'B', 'nb', 'B') && l1Callback('点众', 'B', 'nb', 'B').id, '448197');
    eq('点众B槽A充值标1(1102B侧换号)', l1Recharge('点众', 'B', 'std', 1, 'A') && l1Recharge('点众', 'B', 'std', 1, 'A').id, '18580305');
    eq('点众B槽A充值标2(1102B侧换号)', l1Recharge('点众', 'B', 'std', 2, 'A') && l1Recharge('点众', 'B', 'std', 2, 'A').id, '18580305');
    eq('点众B槽B充值标1(1102B侧换号)', l1Recharge('点众', 'B', 'std', 1, 'B') && l1Recharge('点众', 'B', 'std', 1, 'B').id, '18584029');
    eq('点众B槽B充值标2(1102B侧换号)', l1Recharge('点众', 'B', 'std', 2, 'B') && l1Recharge('点众', 'B', 'std', 2, 'B').id, '18584029');
    eq('点众B充值槽A名(1102B侧换号)', l1Recharge('点众', 'B', 'std', 1, 'A') && l1Recharge('点众', 'B', 'std', 1, 'A').name, '抖小-xzl');
    eq('点众B小程序(1102B侧换号)', l1Miniapp('点众', 'B', 'std'), '翰墨书城');
    eq('点众A槽A充值标1(1110A表 抖小-xzl)', l1Recharge('点众', 'A', 'std', 1, 'A') && l1Recharge('点众', 'A', 'std', 1, 'A').id, '18580305');
    eq('点众A槽A充值标2(1110A表 抖小-xzl)', l1Recharge('点众', 'A', 'std', 2, 'A') && l1Recharge('点众', 'A', 'std', 2, 'A').id, '18580305');
    eq('点众A槽B充值标1(1110A表 抖小-xzl)', l1Recharge('点众', 'A', 'std', 1, 'B') && l1Recharge('点众', 'A', 'std', 1, 'B').id, '18584029');
    eq('点众A槽B充值标2(1110A表 抖小-xzl)', l1Recharge('点众', 'A', 'std', 2, 'B') && l1Recharge('点众', 'A', 'std', 2, 'B').id, '18584029');
    eq('点众A槽A充值名(1110A表)', l1Recharge('点众', 'A', 'std', 1, 'A') && l1Recharge('点众', 'A', 'std', 1, 'A').name, '抖小-xzl');
    eq('点众A槽A回传(1110回传换表 卡50#451251)', l1Callback('点众', 'A', 'std', 'A') && l1Callback('点众', 'A', 'std', 'A').id, '451251');
    eq('点众A槽B回传(1110回传换表 卡50#451252)', l1Callback('点众', 'A', 'std', 'B') && l1Callback('点众', 'A', 'std', 'B').id, '451252');
    eq('点众A小程序(1102A侧换号)', l1Miniapp('点众', 'A', 'std'), '翰墨书城');
    eq('点众B槽A NB充值(1103NB换号·跨号引用解除)', l1Recharge('点众', 'B', 'nb', 1, 'A') && l1Recharge('点众', 'B', 'nb', 1, 'A').id, '18584087');
    eq('点众B槽B NB充值(1103NB换号)', l1Recharge('点众', 'B', 'nb', 1, 'B') && l1Recharge('点众', 'B', 'nb', 1, 'B').id, '18584101');
    eq('点众A槽A NB充值(1103NB换号·AB同值)', l1Recharge('点众', 'A', 'nb', 1, 'A') && l1Recharge('点众', 'A', 'nb', 1, 'A').id, '18584087');
    eq('点众A槽A NB回传(1103单列)', l1Callback('点众', 'A', 'nb', 'A') && l1Callback('点众', 'A', 'nb', 'A').id, '448183');
    eq('七猫B回传(1109B表改回ROI)', l1Callback('七猫', 'B', 'std') && l1Callback('七猫', 'B', 'std').id, '14738');
    eq('七猫B NB回传(1109随std改回ROI)', l1Callback('七猫', 'B', 'nb') && l1Callback('七猫', 'B', 'nb').id, '14738');
    eq('七猫A回传(1110回传换表 卡50%#8829)', l1Callback('七猫', 'A', 'std') && l1Callback('七猫', 'A', 'std').id, '8829');
    eq('七猫A充值标1(1110A表 抖小-xzl)', l1Recharge('七猫', 'A', 'std', 1) && l1Recharge('七猫', 'A', 'std', 1).name, '抖小-xzl');
    eq('七猫A充值标1ID(1110A表)', l1Recharge('七猫', 'A', 'std', 1) && l1Recharge('七猫', 'A', 'std', 1).id, '31014');
    eq('七猫A充值标2(1110A表 抖小-xzl)', l1Recharge('七猫', 'A', 'std', 2) && l1Recharge('七猫', 'A', 'std', 2).name, '抖小-xzl');
    eq('七猫A充值标2ID(1110A表)', l1Recharge('七猫', 'A', 'std', 2) && l1Recharge('七猫', 'A', 'std', 2).id, '31014');
    eq('七猫B小程序', l1Miniapp('七猫', 'B', 'std'), '豌豆阅读');
    eq('七猫A NB充值(1103NB换号)', l1Recharge('七猫', 'A', 'nb', 1) && l1Recharge('七猫', 'A', 'nb', 1).id, '31027');
    eq('七猫B NB充值(1103NB换号·AB同值)', l1Recharge('七猫', 'B', 'nb', 1) && l1Recharge('七猫', 'B', 'nb', 1).id, '31027');
    eq('七猫A NB回传(1110回传换表 全回传#8823)', l1Callback('七猫', 'A', 'nb') && l1Callback('七猫', 'A', 'nb').id, '8823');
    // ── 2026-11-02 作者令「A侧常规改成这个」锁新值 ──
    eq('知乎A std小程序', l1Miniapp('知乎', 'A', 'std'), '茯神草阅读');
    eq('知乎A NB小程序(1103NB换号)', l1Miniapp('知乎', 'A', 'nb'), '茯神草阅读');
    eq('知乎A std资产类型', l1AppType('知乎', 'A', 'std'), '抖音小程序');
    eq('知乎A NB资产类型(1103NB换号)', l1AppType('知乎', 'A', 'nb'), '抖音小程序');
    eq('知乎A std回传(1110回传换表 卡50%#2051631004406878978)', l1Callback('知乎', 'A', 'std') && l1Callback('知乎', 'A', 'std').id, '2051631004406878978');
    eq('知乎A NB回传(1110回传换表 全回传#2055026018910574147)', l1Callback('知乎', 'A', 'nb') && l1Callback('知乎', 'A', 'nb').id, '2055026018910574147');
    eq('知乎A std充值标1名(1110A表)', l1Recharge('知乎', 'A', 'std', 1) && l1Recharge('知乎', 'A', 'std', 1).name, '抖小-xzl');
    eq('知乎A std充值标1ID(1110A表)', l1Recharge('知乎', 'A', 'std', 1) && l1Recharge('知乎', 'A', 'std', 1).id, '28344');
    eq('知乎A std充值标2名(1110A表)', l1Recharge('知乎', 'A', 'std', 2) && l1Recharge('知乎', 'A', 'std', 2).name, '抖小-xzl');
    eq('知乎A std充值标2ID(1110A表)', l1Recharge('知乎', 'A', 'std', 2) && l1Recharge('知乎', 'A', 'std', 2).id, '28344');
    eq('知乎A NB充值(1103NB换号)', l1Recharge('知乎', 'A', 'nb', 1) && l1Recharge('知乎', 'A', 'nb', 1).id, '28365');
    eq('知乎B std小程序', l1Miniapp('知乎', 'B', 'std'), '茯神草阅读');
    eq('知乎B NB小程序(1103NB换号)', l1Miniapp('知乎', 'B', 'nb'), '茯神草阅读');
    eq('知乎B NB充值(1103NB换号·AB同值)', l1Recharge('知乎', 'B', 'nb', 1) && l1Recharge('知乎', 'B', 'nb', 1).id, '28365');
    eq('九州B NB回传(1107作者补令 NB=抖汐-xzl 不动)', l1Callback('九州', 'B', 'nb') && l1Callback('九州', 'B', 'nb').id, '6633');
    eq('九州B NB充值(1107作者补令 NB=抖汐-xzl 不动)', l1Recharge('九州', 'B', 'nb', 1) && l1Recharge('九州', 'B', 'nb', 1).id, '6633');
    eq('九州B std回传(1109B表改回抖小-xzl)', l1Callback('九州', 'B', 'std') && l1Callback('九州', 'B', 'std').id, '6622');
    eq('九州B std充值(1109回传=充值同模板)', l1Recharge('九州', 'B', 'std', 1) && l1Recharge('九州', 'B', 'std', 1).id, '6622');
    eq('九州A std回传(1110回传换表 抖大卡50#6894)', l1Callback('九州', 'A', 'std') && l1Callback('九州', 'A', 'std').id, '6894');
    eq('九州A std充值标1(1110回传换表 抖大卡50#6894)', l1Recharge('九州', 'A', 'std', 1) && l1Recharge('九州', 'A', 'std', 1).id, '6894');
    eq('九州A std充值标2(1110回传换表 抖大卡50#6894)', l1Recharge('九州', 'A', 'std', 2) && l1Recharge('九州', 'A', 'std', 2).id, '6894');
    eq('九州A std充值名(1110回传换表)', l1Recharge('九州', 'A', 'std', 1) && l1Recharge('九州', 'A', 'std', 1).name, '抖大卡50');
    eq('九州A NB回传(1110回传换表 抖超超小全回传#6893)', l1Callback('九州', 'A', 'nb') && l1Callback('九州', 'A', 'nb').id, '6893');
    eq('边锋A NB回传(继承std·1102A三轮)', l1Callback('边锋', 'A', 'nb') && l1Callback('边锋', 'A', 'nb').name, 'ROI');
    eq('边锋A小程序(1102A三轮)', l1Miniapp('边锋', 'A', 'std'), '紫藤故事会');
    eq('边锋A std回传(1110回传换表 卡50%W#88)', l1Callback('边锋', 'A', 'std') && l1Callback('边锋', 'A', 'std').id, '88');
    eq('边锋A std充值标1(1110A表 抖小-xzl)', l1Recharge('边锋', 'A', 'std', 1) && l1Recharge('边锋', 'A', 'std', 1).id, '1247');
    eq('边锋A std充值标2(1110A表 抖小-xzl)', l1Recharge('边锋', 'A', 'std', 2) && l1Recharge('边锋', 'A', 'std', 2).id, '1247');
    eq('边锋B std充值', l1Recharge('边锋', 'B', 'std', 1) && l1Recharge('边锋', 'B', 'std', 1).id, '1247');
    eq('番茄A NB充值(1103NB换号)', l1Recharge('番茄', 'A', 'nb', 1) && l1Recharge('番茄', 'A', 'nb', 1).id, '1642529');
        eq('番茄A std回传(1110回传换表 卡50%#1880843819352128)', l1Callback('番茄', 'A', 'std') && l1Callback('番茄', 'A', 'std').id, '1880843819352128');
    eq('番茄A NB回传(1110回传换表不动 roi#1877085924802648)', l1Callback('番茄', 'A', 'nb') && l1Callback('番茄', 'A', 'nb').id, '1877085924802648');
eq('番茄A std充值标1(1110A表 抖小-xzl)', l1Recharge('番茄', 'A', 'std', 1) && l1Recharge('番茄', 'A', 'std', 1).id, '122307');
    eq('番茄A std充值标1名(1110A表)', l1Recharge('番茄', 'A', 'std', 1) && l1Recharge('番茄', 'A', 'std', 1).name, '抖小-xzl');
    eq('番茄A std充值标2(1110A表 抖小-xzl)', l1Recharge('番茄', 'A', 'std', 2) && l1Recharge('番茄', 'A', 'std', 2).id, '122307');
    eq('番茄A std充值标2名(1110A表)', l1Recharge('番茄', 'A', 'std', 2) && l1Recharge('番茄', 'A', 'std', 2).name, '抖小-xzl');
    eq('番茄B std回传(1109B表改回roi)', l1Callback('番茄', 'B', 'std') && l1Callback('番茄', 'B', 'std').id, '1877085924802648');
    eq('番茄B NB回传(1109随std改回roi)', l1Callback('番茄', 'B', 'nb') && l1Callback('番茄', 'B', 'nb').id, '1877085924802648');
    eq('番茄A小程序', l1Miniapp('番茄', 'A', 'std'), '跃雾小说');
    eq('掌阅A 充值标1名(1110A表 抖小-xzl)', l1Recharge('掌阅', 'A', 'std', 1) && l1Recharge('掌阅', 'A', 'std', 1).name, '抖小-xzl');
    // ── 2026-11-02 作者表（B侧二轮）锁新值 ──
    eq('七猫B std充值(1102二轮)', l1Recharge('七猫', 'B', 'std', 1) && l1Recharge('七猫', 'B', 'std', 1).id, '31014');
    eq('边锋B std回传(1109B表改回ROI)', l1Callback('边锋', 'B', 'std') && l1Callback('边锋', 'B', 'std').id, '585');
    eq('边锋B NB回传(1109随std改回ROI)', l1Callback('边锋', 'B', 'nb') && l1Callback('边锋', 'B', 'nb').id, '585');
    eq('边锋B小程序(1102二轮)', l1Miniapp('边锋', 'B', 'std'), '紫藤故事会');
    eq('番茄B充值名(1102二轮)', l1Recharge('番茄', 'B', 'std', 1) && l1Recharge('番茄', 'B', 'std', 1).name, '抖小-xzl');
    eq('知乎B std回传(1109B表改回ROI)', l1Callback('知乎', 'B', 'std') && l1Callback('知乎', 'B', 'std').id, '2088313903717602665');
    eq('知乎B NB回传(1109随std改回ROI)', l1Callback('知乎', 'B', 'nb') && l1Callback('知乎', 'B', 'nb').id, '2088313903717602665');
    eq('知乎B std充值(1102二轮)', l1Recharge('知乎', 'B', 'std', 1) && l1Recharge('知乎', 'B', 'std', 1).id, '28344');
    eq('掌阅B小程序(1102二轮)', l1Miniapp('掌阅', 'B', 'std'), '墨影故事会');
    eq('掌阅B std回传(1109B表ROI 3903)', l1Callback('掌阅', 'B', 'std') && l1Callback('掌阅', 'B', 'std').id, '3903');
    eq('九州B小程序(1102二轮)', l1Miniapp('九州', 'B', 'std'), '都视故事会');
    // ── 2026-11-03 作者表「AB两侧NB账号配置」锁新值（NB充值/回传 AB 同值；探针实测 7 平台）──
    eq('边锋A NB充值(1103NB换号)', l1Recharge('边锋', 'A', 'nb', 1) && l1Recharge('边锋', 'A', 'nb', 1).id, '1261');
    eq('边锋B NB充值(1103NB换号·AB同值)', l1Recharge('边锋', 'B', 'nb', 1) && l1Recharge('边锋', 'B', 'nb', 1).id, '1261');
    eq('边锋A NB回传(1103单列)', l1Callback('边锋', 'A', 'nb') && l1Callback('边锋', 'A', 'nb').id, '585');
    eq('掌阅A NB充值(1103NB换号)', l1Recharge('掌阅', 'A', 'nb', 1) && l1Recharge('掌阅', 'A', 'nb', 1).id, '5ba6135b');
    eq('掌阅B NB充值(1103NB换号·AB同值)', l1Recharge('掌阅', 'B', 'nb', 1) && l1Recharge('掌阅', 'B', 'nb', 1).id, '5ba6135b');
    eq('掌阅A NB回传(1110回传换表二轮 ROI#3903)', l1Callback('掌阅', 'A', 'nb') && l1Callback('掌阅', 'A', 'nb').id, '3903');
    eq('掌阅A NB小程序(1103·AB同=墨影)', l1Miniapp('掌阅', 'A', 'nb'), '墨影故事会');
    eq('九州A NB充值(1110回传换表 抖超超小全回传#6893)', l1Recharge('九州', 'A', 'nb', 1) && l1Recharge('九州', 'A', 'nb', 1).id, '6893');
    eq('九州A NB回传(1110=充值同模板 抖超超小全回传#6893)', l1Callback('九州', 'A', 'nb') && l1Callback('九州', 'A', 'nb').id, '6893');
    eq('番茄B NB充值(1103NB换号·AB同值)', l1Recharge('番茄', 'B', 'nb', 1) && l1Recharge('番茄', 'B', 'nb', 1).id, '1642529');
    // ── 2026-11-13 L1 配置自服务：deploy 取值层（合成 root，不依赖本机文件是否已有 deploy 段）──
    const SYN = { deploy: { jz: { payEpisode: 9 }, holder: { A: '测试主体' } } };
    eq('deploy 覆盖生效(合成root)', l1DeployGate(SYN, 'jz.payEpisode'), 9);
    eq('deploy 深路径(合成root)', l1DeployGate(SYN, 'holder.A'), '测试主体');
    eq('deploy 缺路径→undefined', l1DeployGate(SYN, 'jz.payAmount'), undefined);
    eq('deploy 缺段→undefined', l1DeployGate({ platforms: {} }, 'jz.payEpisode'), undefined);
    eq('deploy 坏root→undefined', l1DeployGate(null, 'jz.payEpisode'), undefined);
    eq('deploy 空路径→undefined', l1DeployGate(SYN, ''), undefined);
    // DEPLOY_DEFAULTS 锁值（=各跑手现内置镜像；改动须同步 account.mjs/dz/qm/fq 内置）
    eq('DEFAULTS holder.A', DEPLOY_DEFAULTS.holder.A, '汪自立（短篇）');
    eq('DEFAULTS edan.A.default', DEPLOY_DEFAULTS.edan.A.default, '抖小');
    eq('DEFAULTS edan.NB', DEPLOY_DEFAULTS.edan.NB, '抖超超小');
    eq('DEFAULTS jz.payEpisode', DEPLOY_DEFAULTS.jz.payEpisode, 5);
    eq('DEFAULTS jz.payAmount.A', DEPLOY_DEFAULTS.jz.payAmount.A, 400);
    eq('DEFAULTS dz.kandian.抖大', DEPLOY_DEFAULTS.dz.kandian['抖大'], '400');
    eq('DEFAULTS qm.price.A', DEPLOY_DEFAULTS.qm.price.A, '4');
    eq('DEFAULTS fq.totalPrice.A', DEPLOY_DEFAULTS.fq.totalPrice.A, '19.9');
    eq('DEFAULTS fq.kwPrice.抖超超小', DEPLOY_DEFAULTS.fq.kwPrice['抖超超小'], '1');
    // l1DeployValidate（panel POST 同源校验）
    eq('validate 缺段→null', l1DeployValidate(undefined), null);
    eq('validate 合法样例→null', l1DeployValidate({ holder: { A: '汪自立（短篇）' }, edan: { NB: '抖超超小', A: { default: '抖小', keep: { 掌阅: '微大' } } }, jz: { payEpisode: 5, payAmount: { A: 400 } }, dz: { kandian: { 抖大: '400' } }, qm: { price: { A: '4' } }, fq: { totalPrice: { A: '19.9' }, kwPrice: { 抖超超小: '1' } } }), null);
    eq('validate 空串拒', l1DeployValidate({ holder: { A: '' } }) !== null, true);
    eq('validate 空对象拒', l1DeployValidate({ jz: {} }) !== null, true);
    eq('validate 未知顶层键拒', l1DeployValidate({ nope: 1 }) !== null, true);
    eq('validate 非法E段拒', l1DeployValidate({ edan: { NB: '抖神' } }) !== null, true);
    eq('validate 负数拒', l1DeployValidate({ jz: { payEpisode: -1 } }) !== null, true);
    eq('validate 小数卡点拒', l1DeployValidate({ jz: { payEpisode: 1.5 } }) !== null, true);
    eq('validate 账号键外拒', l1DeployValidate({ qm: { price: { Z: '4' } } }) !== null, true);
    eq('validate 非对象拒', l1DeployValidate([1]) !== null, true);
    // l1DeployEffective（面板 placeholder 真源）：注入 {} 锁全默认（不断言真文件态——用户随时会写入 deploy 段）
    const _eff1 = l1DeployEffective({});
    eq('effective jz.payEpisode', _eff1['jz.payEpisode'], 5);
    eq('effective edan.A.keep.掌阅(内置)', _eff1['edan.A.keep.掌阅'], '微大');
    eq('effective holder.B', _eff1['holder.B'], '向子龙');
    eq('effective dz.kandian.抖大', _eff1['dz.kandian.抖大'], '400');
    eq('effective qm.price.C', _eff1['qm.price.C'], '2');
    const _eff2 = l1DeployEffective({ edan: { A: { keep: { 九州: '微大' } } }, jz: { payEpisode: 9 } });
    eq('effective deploy 覆盖 payEpisode', _eff2['jz.payEpisode'], 9);
    eq('effective keep 整表替换·新键', _eff2['edan.A.keep.九州'], '微大');
    eq('effective keep 整表替换·未列键回缺省(掌阅→抖小)', _eff2['edan.A.keep.掌阅'], '抖小');
    eq('effective 非法值回落默认', l1DeployEffective({ jz: { payEpisode: -3 } })['jz.payEpisode'], 5);
    // 客户模式门（真 customerMode：AP_FILE 是 account-params 模块级常量，须进程启动时给定 → 子进程带假档案验证）
    const _dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l1p-selftest-'));
    const _apFix = path.join(_dir, 'account.json');
    fs.writeFileSync(_apFix, JSON.stringify({ _selftest: true }));
    try {
      const _out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--selftest-gate'], { env: { ...process.env, AP_FILE: _apFix }, encoding: 'utf8' });
      eq('客户模式门(子进程 AP_FILE 假档案)→不消费 deploy', _out.trim(), 'gate-closed');
    } catch (e) { eq('客户模式门(子进程)', 'spawn-fail:' + String(e.message).slice(0, 80), 'gate-closed'); }
    finally { try { fs.rmSync(_dir, { recursive: true, force: true }); } catch { /* 临时目录残留无害 */ } }
    // ── 2026-11-13 C·常规 cid-2 双档（spec §2.1 值表 + §3 #1/#2；作者裁决「建链接必选、不设置缺省」）──
    const _sv = process.env.L1_ACC_SET, _sl = process.env.L1_CHAIN;
    try {
      delete process.env.L1_ACC_SET; delete process.env.L1_CHAIN;
      eq('cid-1(缺env) 七猫C充值=31053 逐字节原值', l1Recharge('七猫', 'C', 'std', 1) && l1Recharge('七猫', 'C', 'std', 1).id, '31053');
      eq('cid-1(缺env) 七猫C回传=24636 逐字节原值', l1Callback('七猫', 'C', 'std') && l1Callback('七猫', 'C', 'std').id, '24636');
      process.env.L1_ACC_SET = 'cid-2';
      const rows2 = [
        ['七猫', null, '25002', '31488'], ['点众', 'A', '451086', '18584814'], ['点众', 'B', '451787', '18584817'],
        ['掌阅', null, '3929', '7b5b401f'], ['知乎', null, '2104600096058954675', '28794'],
        ['番茄', null, '1881526948074504', '1648638'], ['边锋', null, '737', '1146'], ['九州', null, '6983', '6983'],
      ];
      for (const [plat, slot, cbId, rcId] of rows2) {
        const cb = l1Callback(plat, 'C', 'std', slot), rc = l1Recharge(plat, 'C', 'std', 1, slot), rc2 = l1Recharge(plat, 'C', 'std', 2, slot);
        eq(`cid-2 ${plat}${slot ? '/' + slot : ''} 回传id`, cb && cb.id, cbId);
        eq(`cid-2 ${plat}${slot ? '/' + slot : ''} 充值id`, rc && rc.id, rcId);
        eq(`cid-2 ${plat}${slot ? '/' + slot : ''} 充值标2同值`, rc2 && rc2.id, rcId);
        eq(`cid-2 ${plat}${slot ? '/' + slot : ''} 充值名`, rc && rc.name, plat === '九州' ? '王伟-抖超超小-ROI' : '抖超超小');
      }
      eq('cid-2 回传名=ROI', (l1Callback('七猫', 'C', 'std') || {}).name, 'ROI');
      eq('cid-2 知乎 appType 随拷保留', l1AppType('知乎', 'C', 'std'), '抖音小程序');
      eq('cid-2 掌阅 appType 随拷保留', l1AppType('掌阅', 'C', 'std'), '抖音小程序');
      // NB 与 cid-2 **真·同设**（两个 env 都在）→ nb 与 nb→std 回退都不得误取 std2
      //   （评审 Issue：l1CallbackRaw 的 nb 缺节点回退以 chain='std' 形参回进 l1Chain，只看形参会误取）
      process.env.L1_CHAIN = 'nb';
      eq('nb+cid2 同设·七猫NB充值仍31488', l1Recharge('七猫', 'C', 'nb', 1) && l1Recharge('七猫', 'C', 'nb', 1).id, '31488');
      eq('nb+cid2 同设·七猫NB回传仍24803', l1Callback('七猫', 'C', 'nb') && l1Callback('七猫', 'C', 'nb').id, '24803');
      eq('nb+cid2 同设·std(=nb回退落点)仍24636不误取std2', l1Callback('七猫', 'C', 'std') && l1Callback('七猫', 'C', 'std').id, '24636');
      eq('nb+cid2 同设·std充值仍31053不误取std2', l1Recharge('七猫', 'C', 'std', 1) && l1Recharge('七猫', 'C', 'std', 1).id, '31053');
      delete process.env.L1_CHAIN;
      // A/B 在 cid-2 env 下零变化
      eq('cid-2 env 下 A侧零变化(七猫A std=8829)', l1Callback('七猫', 'A', 'std') && l1Callback('七猫', 'A', 'std').id, '8829');
      eq('cid-2 env 下 B侧零变化(七猫B std=14738)', l1Callback('七猫', 'B', 'std') && l1Callback('七猫', 'B', 'std').id, '14738');
      // 值级硬停（合成节点，零碰真文件）
      const okNode = { std2: { callback: { name: 'ROI', id: '1' }, recharge: { '1': { name: 'x', id: '1' }, '2': { name: 'x', id: '1' } } } };
      const grabErr = fn => { try { fn(); return ''; } catch (e) { return String(e.message); } };
      eq('缺std2节点→throw(禁回落std)', /std2 节点/.test(grabErr(() => std2Node({}, '合成/无std2'))), true);
      eq('std2.callback缺id→throw', /callback 不全/.test(grabErr(() => std2Node({ std2: { callback: { name: 'ROI' }, recharge: okNode.std2.recharge } }, '合成/缺id'))), true);
      eq('std2.recharge标2缺失→throw', /recharge\.2 不全/.test(grabErr(() => std2Node({ std2: { callback: okNode.std2.callback, recharge: { '1': { name: 'x', id: '1' } } } }, '合成/缺标2'))), true);
      eq('std2 合法→返节点', std2Node(okNode, '合成') === okNode.std2, true);
      // 已选档只绑定当前运行账号；显式未知档禁止回落，异账号底座只读保持原值。
      const savedAccount = process.env.ACCOUNT;
      process.env.ACCOUNT = 'B';
      delete process.env.L1_ACC_SET;
      eq('B 无 L1_ACC_SET→走 std 现值(七猫B=14738)', l1Callback('七猫', 'B', 'std') && l1Callback('七猫', 'B', 'std').id, '14738');
      process.env.L1_ACC_SET = 'bid-1';
      eq('B bid-1 内置档→仍走 std 现值(七猫B=14738)', l1Callback('七猫', 'B', 'std') && l1Callback('七猫', 'B', 'std').id, '14738');
      process.env.L1_ACC_SET = 'bid-99';
      eq('B 未注册 id→throw禁止回落', /禁止回落/.test(grabErr(() => l1Callback('七猫', 'B', 'std'))), true);
      eq('B 档 env 下 A侧零变化(七猫A std=8829)', l1Callback('七猫', 'A', 'std') && l1Callback('七猫', 'A', 'std').id, '8829');
      if (savedAccount === undefined) delete process.env.ACCOUNT; else process.env.ACCOUNT = savedAccount;
      delete process.env.L1_ACC_SET;
    } finally {
      if (_sv === undefined) delete process.env.L1_ACC_SET; else process.env.L1_ACC_SET = _sv;
      if (_sl === undefined) delete process.env.L1_CHAIN; else process.env.L1_CHAIN = _sl;
    }
    let bad = 0;
    for (const [label, ok, got, want] of T) {
      if (!ok) bad++;
      console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`}`);
    }
    console.log(bad === 0 ? `selftest ${T.length}/${T.length} 绿` : `selftest FAIL ${bad}/${T.length}`);
    process.exit(bad === 0 ? 0 : 1);
  }
  if (mode === '--show') {
    const d = l1Doc();
    if (!d.ok) { console.log(d.note); process.exit(0); }
    for (const [plat, p] of Object.entries(d.params.platforms)) {
      console.log(`── ${plat} [${p.status || 'active'}]${p.l1miniapp === false ? '（L1不消费小程序）' : ''}`);
      for (const accKey of ['A', 'B']) {
        const a = p[accKey]; if (!a) continue;
        const rows = a.slots ? Object.entries(a.slots).map(([s, v]) => [`槽${s}`, v]) : [['', a]];
        for (const [slotLabel, node] of rows) {
          const cb = (node.std && node.std.callback) ? `${node.std.callback.name}(${node.std.callback.id || '按名'})` : '-';
          const rc1 = node.std && node.std.recharge && node.std.recharge['1'];
          const nb1 = node.nb && node.nb.recharge && node.nb.recharge['1'];
          console.log(`  ${accKey}${slotLabel} 小程序=${a.miniapp}${a.nb_miniapp ? `(NB:${a.nb_miniapp})` : ''} | std回传=${cb} | std充值(标1)=${rc1 ? `${rc1.name}(${rc1.id || '按名'})` : '-'} | nb充值(标1)=${nb1 ? `${nb1.name}(${nb1.id || '按名'})` : '-'}`);
        }
      }
    }
    process.exit(0);
  }
  console.log('用法: node runner/l1-params.mjs --selftest | --show');
  process.exit(2);
}
