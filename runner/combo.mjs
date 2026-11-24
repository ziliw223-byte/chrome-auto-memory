#!/usr/bin/env node
// runner/combo.mjs —— A 侧 L4「商品 × 抖音号」排列组合分配器（2026-11-02 作者令；2026-11-04 改版见下）
//
// ── 2026-11-04 作者拍板（L4 网页 l4.html 接入；本版**取代** 2026-11-02 版语义）──
//   ① **分配即扣、成败都作废**：alloc 取新格即推进 next，不按书幂等（同书重跑=拿新格）；
//      commit('ok'|'fail') 只是把格子的结果记账，两种结果都永久占用（作者原话「用过的、保存失败的都不再用」）。
//   ② **全局唯一一本账（作者选 B）**：常规（智擎）与 NB（旧版）两条链共用同一本 cl-combo-manju-a.json
//      与同一个 next 游标——智擎用过的「商品+号」旧版也不再用；NB 不另开新账（原「NB 从 (1,1) 起」作废）。
//   ③ **商品轴剔除作者已用商品**：A=原 14 个（行 104~117 尾段）→ **2026-11-10 换新库起 0 剔**
//      （新库 5244691188549439 102 行全新 ID，旧名单作废；作者给新剔名单后追加 account.MANJU_EXCLUDED_A）
//   ④ **抖音号轴 = account.DOUYIN_A**：2026-11-03 定 19 号 → **2026-11-10 换创量新号改 18 号**
//      （哞哞动漫/无限剧场出轴、此刻精选漫剧入轴；前 12 位与旧轴一致）。**两链同轴**（A·std 与 A·NB 共用
//      同一账本同一条序列）。
//   ⑤ 唯一写者 = runner/panel/panel.mjs 的 `/api/l4`（单进程串行：alloc → spawn 跑手 → commit/release）。
//      cl-stage4-pool 已于 2026-11-03 退役组合分配，本文件不再被池引用。
//
// 语义补充：
//   · release(key) = **保存前的确定性失败**（模板未命中/面板不符/抖音风险/同名防重/参数错）→ 该格退回池
//     （删记录 + next 回退一格；仅当该格是最后一条才回退，否则保守标 released 占用）——避免白烧池子。
//     结果未知（超时被杀/网络/已发保存）一律 commit('fail') 作废，宁可浪费不可复用。
//   · 轴序：**抖音号快轴** (商品1,号1)…(商品1,号M) → (商品2,号1)…；模板占 (1,1) → 起点 seed=(1,2)。
//
// 红线：商品表缺行 / product_id 重复 / 组合用尽 → **显式抛错停问**，禁循环、禁复用、禁错位补齐。
//
// CLI（零业务写入）：
//   node runner/combo.mjs --selftest     纯函数+临时台账自检（不碰真台账）
//   node runner/combo.mjs --show [A|B]   打印 next / 已分配 / 剩余容量（缺省 A）
import fs from 'node:fs';
import { boundSlots } from './aweme-axis.mjs';
import { parseProductTable } from './product-axis.mjs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOUYIN_A, DOUYIN_B19, DOUYIN_C18, DOUYIN_EXCLUDED_C_NB, MANJU_EXCLUDED_A, MANJU_EXCLUDED_B } from './account.mjs';
import { customerMode } from './account-params.mjs'; // 2026-11-09 客户机 NB 接线（作者拍板「L2 是 NB 链路一部分必接」）：客户 NB 商品=入库书行走 noProductTable 档

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LEDGER_FILE = path.join(HERE, 'cl-combo-manju-a.json');
const LIB_FILE = path.join(HERE, 'assets', 'manju-lib-a.tsv');

// ── 账号化文件解析（2026-11-03 RCA：机器1 `--show` 报「商品表不存在 manju-lib-a.tsv」）──
//   A → cl-combo-manju-a.json + assets/manju-lib-a.tsv（缺省）＋ DOUYIN_A 18 号轴（2026-11-10 新号）＋ 剔除 MANJU_EXCLUDED_A（现 0 剔）
//   B → cl-combo-manju-b.json + assets/manju-lib-b.tsv ＋ **DOUYIN_B19 19 号轴**（2026-11-04 作者拍板：
//       旧版 NB 账户只绑 19 号、此刻精选漫剧不入轴）＋ 剔除 MANJU_EXCLUDED_B（作者 14 本，散剔 → 可用 104 行）
//       ⚠️ B 表与 A 表 product_id **零交集**（两库不同货），两份剔除名单互不通用。
export function comboFiles(acc, chain) {
  const a = String(acc == null ? '' : acc).trim().toUpperCase();
  const nb = String(chain == null ? '' : chain).trim().toLowerCase() === 'nb';
  if (a === 'B') return { account: 'B', ledger: path.join(HERE, 'cl-combo-manju-b.json'), libFile: path.join(HERE, 'assets', 'manju-lib-b.tsv'), axis: DOUYIN_B19 };
  // 2026-11-08 作者令「同 A/B 商品×号格位」：C 组合账——商品表=assets/manju-lib-c.tsv（博建短剧/漫剧
  //   1288498409686803，31 行快照，cl-prodprobe @dump 导出；⛔ 2026-11-09 作者令纠错：旧 646 行表=探错库
  //   （炫洋茂-小说-微小ww 历史小说存量）作废重导，台账同刻重置）、号轴=DOUYIN_C18（18 号）；剔除名单未给=0 剔。
  //   ✅ 2026-11-12 作者令「加了很多新商品、余量补上」→ 重导 **118 行**：平台返回序已变（老 31 行落到导出第 88~118
  //   位），故**保序拼表**＝老 31 行原位 seq 1..31 + 新 87 行追加 seq 32..118（直接覆盖=台账 525 条 p→商品全错位）；
  //   容量 558→2124、剩余 32→1598，台账 next/records 零改动（对账 525/525 一致）。备份 manju-lib-c.tsv.bak-20261112。
  //   台账 cl-combo-manju-c.json = 机器C 各机台账（sync-manifest 豁免清单同 -a/-b，禁互推）。
  // 2026-11-09 C·NB 通道（docs/C账号-NB通道-设计.md §5.5）：chain='nb' → **NB 号轴账本** cl-combo-nb-c.json，
  //   格位=书×DOUYIN_C18（18 号轮转）；商品=入库书行 1:1 固定（alloc 传入 productId/productName）**不占商品格**
  //   → 不读 manju-lib-c.tsv、无「组合用尽」上限（noProductTable 档）。B 的 nb 照旧共用 B 主账零变化；
  //   A 的 nb 2026-11-10 起同走 noProductTable 档（独立账本 cl-combo-nb-a.json，作者令「A侧走入库」）。
  if (a === 'C') {
    // 2026-11-11 作者令：C·NB 号轴剔除功能——exclude=DOUYIN_EXCLUDED_C_NB（作者给定 6 号，见 account.mjs），
    //   仅 NB 档带此键（alloc 跳格）；C 常规档不带 → 零变化。
    if (nb) return { account: 'C', ledger: path.join(HERE, 'cl-combo-nb-c.json'), libFile: '', axis: DOUYIN_C18, noProductTable: true, exclude: DOUYIN_EXCLUDED_C_NB };
    return { account: 'C', ledger: path.join(HERE, 'cl-combo-manju-c.json'), libFile: path.join(HERE, 'assets', 'manju-lib-c.tsv'), axis: DOUYIN_C18 };
  }
  // 2026-11-09 客户机 NB（作者拍板「L2 是 NB 链路一部分必接」，同 C·NB design §5.5 口径）：NB 商品=巨量
  //   入库书行 1:1（alloc 传入 productId/productName，不占商品格）→ noProductTable 档、独立 NB 号轴账本
  //   （机内台账，禁互推）；客户常规照走商品表格位（manju-lib-a.tsv）。
  // ✅ 2026-11-10 作者令「A侧走入库」：作者 A·NB 同走本档——商品=入库书行 1:1（CL_PRODUCT_ID=入库回执/按名在
  //   智擎版-汪自立-抖小库取行）、号轴=DOUYIN_A 18 号、独立账本 cl-combo-nb-a.json（与 std 主账 cl-combo-manju-a.json
  //   分开：A·std 商品格位账不变、A·nb 不再占商品格——原「A/B nb 共用主账」口径对 A 作废，B 不在本令范围照旧）。
  if (nb && (a === 'A' || customerMode())) return { account: a, ledger: path.join(HERE, `cl-combo-nb-${a.toLowerCase()}.json`), libFile: '', axis: DOUYIN_A, noProductTable: true };
  return { account: 'A', ledger: LEDGER_FILE, libFile: LIB_FILE, axis: DOUYIN_A };
}

export const SEED = { p: 1, d: 2 };        // 跑手起点（模板占 (1,1)）
export const TEMPLATE_COMBO = { p: 1, d: 1 }; // 模板自身占用，永不分配给书
const M = DOUYIN_A.length;                  // A 轴（两链共用）= 18（2026-11-10 新号）

export class ComboError extends Error {
  constructor(msg, code = 4) { super(msg); this.name = 'ComboError'; this.exitCode = code; }
}

// ── 商品表（只读，读一次缓存；缓存键含 mtime——快照重导后长驻进程须感知新表）──
//   2026-11-12：C 表 31→118 行重导后 panel `/api/l4/state` 仍回 31 行（模块级缓存只按文件路径键控，
//   长驻 panel 不重启就吃旧快照）→ 缓存键补 file mtimeMs，重导即生效、免重启。
let _products; let _productsFile; let _productsMtime;
const _mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
export function loadProducts(file = LIB_FILE, { reload = false } = {}) {
  if (!reload && _products && _productsFile === file && _productsMtime === _mtime(file)) return _products;
  if (!fs.existsSync(file)) throw new ComboError(`商品表不存在: ${file}`);
  let rows;
  try { rows = parseProductTable(fs.readFileSync(file, 'utf8')); } catch (error) { throw new ComboError(`商品表结构非法: ${file}（${error.message}）`); }
  if (!rows.length) throw new ComboError(`商品表为空: ${file}`);
  const bad = rows.filter(r => !r.name || !r.productId || !Number.isFinite(r.seq));
  if (bad.length) throw new ComboError(`商品表有空值行 ${bad.length} 行（首行 seq=${bad[0] && bad[0].seq}）——禁带病使用`);
  const ids = rows.map(r => r.productId);
  if (new Set(ids).size !== ids.length) throw new ComboError('商品表 product_id 有重复——禁带病使用');
  rows.forEach((r, i) => { if (r.seq !== i + 1) throw new ComboError(`商品表行序断裂：第 ${i + 1} 行 seq=${r.seq}（必须连续 1..N）`); });
  _products = rows; _productsFile = file; _productsMtime = _mtime(file);
  return rows;
}

// ── 可用商品轴（剔除作者已用商品；A=连续尾段、B=散剔，按表分流）──────────────
//   2026-11-04：剔后断言由「行序连续 1..N」改「**严格递增**」——A 剔尾段本就连续（原断言通过），
//   B 散剔（行 2/3/4/5/10/110~117）剔后 seq 断续是正常态；严格递增仍防错位/乱序（comboAt 按位取行，
//   只要保持原表相对顺序即不错绑），重复/倒序=排除表与商品表不一致 → 抛错禁带病使用。
let _avail; let _availKey;
export function availProducts(file = LIB_FILE, { reload = false } = {}) {
  const all = loadProducts(file, { reload });
  const excl = file === LIB_FILE ? new Set(MANJU_EXCLUDED_A)
    : (file.endsWith('manju-lib-b.tsv') ? new Set(MANJU_EXCLUDED_B) : new Set());
  const key = `${file}|${_mtime(file)}|${[...excl].join(',')}`;
  if (!reload && _avail && _availKey === key) return _avail;
  const rows = all.filter(r => !excl.has(r.productId));
  if (!rows.length) throw new ComboError(`可用商品为空（剔除 ${excl.size} 个已用后 0 行）: ${file}`);
  rows.forEach((r, i) => {
    if (i && !(r.seq > rows[i - 1].seq)) throw new ComboError(`剔除已用商品后行序乱序：位 ${i + 1} seq=${r.seq} ≤ 前位 ${rows[i - 1].seq}（排除表与商品表不一致）——禁带病使用`);
  });
  _avail = rows; _availKey = key;
  return rows;
}
export const excludedCount = (file = LIB_FILE) => (file === LIB_FILE ? MANJU_EXCLUDED_A.length : (file.endsWith('manju-lib-b.tsv') ? MANJU_EXCLUDED_B.length : 0));

// ── 纯函数 ───────────────────────────────────────────────────────────────
/** 抖音号快轴推进：d+1；越界 → d=1, p+1 */
export function advance(next, m = M) {
  let p = Number(next.p), d = Number(next.d) + 1;
  if (d > m) { d = 1; p += 1; }
  return { p, d };
}
/** {p,d} → 组合明细；越界（用尽/非法）→ null。axis=抖音号轴（缺省 A 18 号） */
export function comboAt(next, products = availProducts(), m = M, axis = DOUYIN_A) {
  const p = Number(next.p), d = Number(next.d);
  if (!Number.isInteger(p) || !Number.isInteger(d) || p < 1 || d < 1 || p > products.length || d > m) return null;
  const row = products[p - 1];
  if (row.active === false) return null;
  return { p, d, productId: row.productId, productName: row.name, douyin: axis[d - 1] };
}
export const capacity = (products = availProducts(), m = M) => products.filter(row => row.active !== false).length * m;
/** 剩余可分配 = 总组合 − 模板占用(1,1) − 已分配（含历史 pending/used 与新 ok/fail/run） */
export function remaining(led, products = availProducts(), m = M) {
  const inactive = products.filter(row => row.active === false);
  const inactiveUsed = Object.values(led.books || {}).filter(rec => inactive.some(row => row.productId === rec.productId)).length;
  const templateActive = products[0]?.active !== false ? 1 : 0;
  return Math.max(0, capacity(products, m) - templateActive - (Object.keys(led.books || {}).length - inactiveUsed));
}

// ── 台账读写（tmp + rename 原子替换 + 锁；照 cl-strategy-ledger 范式）────
function emptyLedger() { return { version: 1, seed: { ...SEED }, next: { ...SEED }, books: {} }; }
export function readLedger(file = LEDGER_FILE) {
  if (!fs.existsSync(file)) return emptyLedger();
  let led;
  try { led = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { throw new ComboError(`台账 JSON 损坏: ${file}（${String(e.message || e)}）——禁自动重建，先人工核`); }
  if (!led || typeof led !== 'object' || !led.next || !led.books) throw new ComboError(`台账结构非法: ${file}`);
  if (led.seed && (led.seed.p !== SEED.p || led.seed.d !== SEED.d)) {
    throw new ComboError(`台账 seed 与真源不符（台账 ${led.seed.p},${led.seed.d} ≠ ${SEED.p},${SEED.d}）——禁猜，先人工核`);
  }
  return led;
}
function withLock(file, fn) {
  const lock = file + '.lock';
  const start = Date.now();
  for (;;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { const age = Date.now() - fs.statSync(lock).mtimeMs; if (age > 10000) fs.unlinkSync(lock); } catch {}
      if (Date.now() - start > 15000) throw new ComboError(`台账锁超时: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // 50ms 退避
    }
  }
  try { return fn(); }
  finally { try { fs.unlinkSync(lock); } catch {} }
}
function replaceLedger(led, file) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(led, null, 1));
  fs.renameSync(tmp, file);
  return file;
}
export function writeLedger(led, file = LEDGER_FILE) {
  return withLock(file, () => replaceLedger(led, file));
}

// ── 2026-11-10 作者令 L4「重置轮轴+账户」按钮：组合轴回拨起点 ──────────────────────
//   语义（作者拍板）：全局重置回起点——books 历史全保留（只备份不删），只把 next 归位 seed；
//   锁内原子写（禁嵌套调 writeLedger：其自带同一把锁会自锁超时）；已在起点/台账缺失 → skipped 零改动。
export function resetAxis(file = LEDGER_FILE) {
  return withLock(file, () => {
    if (!fs.existsSync(file)) return { file, skipped: true, note: '台账不存在（本就起点，零改动）' };
    const led = readLedger(file);                       // 结构/seed 校验（只读）
    const before = { p: led.next.p, d: led.next.d };
    if (before.p === led.seed.p && before.d === led.seed.d) return { file, skipped: true, before, after: before, note: '已在起点，零改动' };
    const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(file, backup);
    if (led.templateSlot || Object.values(led.books).some(row => row.awemeId)) led.axisEpoch = (led.axisEpoch || 0) + 1;
    led.next = { p: led.seed.p, d: led.seed.d };
    replaceLedger(led, file);
    return { file, backup, before, after: { ...led.next }, books: Object.keys(led.books || {}).length };
  });
}

// ── 对外：分配 / 记账 / 退回（2026-11-04 新语义；取代旧 assign/markUsed）──
/**
 * 分配即扣：取 next → 落记录 state='run' → 推进 next → 返回格子明细。
 * **不按书幂等**（同书每次执行都拿新格）。dry=只算不落盘（预演档，不推进不写）。
 * @param {string} book  书名（记录字段，非主键）
 * @param {'std'|'nb'} chain  命中链（仅记账元数据；两链共用同一本账同一条序列）
 * @param {{dry?:boolean, ledger?:string, libFile?:string, axis?:string[], batchId?:string}} [opts]
 */
export function alloc(book, chain = 'std', opts = {}) {
  const key = String(book || '').trim();
  if (!key) throw new ComboError('alloc 缺书名（记录字段不可为空）', 2);
  const dry = opts.dry === true;
  const ledgerFile = opts.ledger || LEDGER_FILE;
  const axis = (Array.isArray(opts.axis) && opts.axis.length) ? opts.axis : DOUYIN_A;
  if (opts.boundAxis && !opts.boundAxis.length) throw new ComboError('当前档没有可分配的已绑定抖音号，请在后续投放设置重新保存档', 4);
  const m = axis.length;
  const led = readLedger(ledgerFile);

  // 2026-11-09 C·NB 号轴档（noProductTable）：商品=入库书行 1:1（opts.productId/productName 传入）不占商品格
  //   → 只轮转号轴、不读商品表、无「组合用尽」上限（书可无限追加，d 按 18 号循环）
  // 2026-11-11 作者令「C侧L4 NB号轴剔除」：exclude=剔除号名单，**跳格不减轴**——只在取格时跳过剔除名，
  //   d↔号名映射保持全轴不动（台账历史记录与 next 游标零迁移）；存量已分配格位不追溯。
  //   仅 noProductTable 档（C·NB / 客户机 NB）吃 exclude；A/B/常规调用方无此键 → 零变化。
  const noTbl = opts.noProductTable === true;
  const excl = new Set((Array.isArray(opts.exclude) ? opts.exclude : []).map(s => String(s || '').trim()).filter(Boolean));
  const conflictIds = new Set();
  const skipConflict = candidate => {
    if (opts.fixedAwemeId && candidate.awemeId !== opts.fixedAwemeId) return true;
    if (!opts.conflictScope) return false;
    const keys = led.conflictCandidates?.[conflictCandidateKey(opts, candidate)] || [];
    const ids = keys.flatMap(key => led.projectConflicts?.[key]?.projectIds || []);
    for (const id of ids) conflictIds.add(id);
    return ids.length > 0;
  };
  if (opts.fixedAwemeId && !opts.boundAxis?.some(row => row.id === opts.fixedAwemeId)) {
    throw new ComboError('所选抖音号未获本次投放账户授权，请重新加载抖音号', 4);
  }
  const exhausted = () => new ComboError(
    `组合池已无可分配候选；冲突占用项目 ID：${[...conflictIds].join('、')}`, 4);
  let slot;
  let cursor = led.next;   // 取格游标（剔除跳格时前进；不剔=led.next，行为逐字节同旧）
  if (noTbl) {
    if (opts.boundAxis && cursor.d > m) cursor = {p:cursor.p+1,d:1};
    for (let checked = 0; checked < m; checked++) {
      const { p, d } = cursor;
      const douyin = axis[d - 1];
      if (!douyin) throw new ComboError(`号轴越界：d=${d} 轴长 ${m}`, 4);
      const candidate = { p, d, douyin, productId: String(opts.productId || ''), productName: String(opts.productName || '') };
      if (opts.boundAxis) candidate.awemeId = opts.boundAxis[d-1].id;
      if (!excl.has(douyin) && !skipConflict(candidate)) { slot = candidate; break; }
      cursor = advance(cursor, m);
    }
    if (!slot && conflictIds.size) throw exhausted();
    if (!slot) throw new ComboError(`号轴全剔光：${m} 号全在剔除名单（${[...excl].join('、')}）——停问作者，禁瞎跑`, 4);
  } else {
    const products = availProducts(opts.libFile || LIB_FILE);
    if (opts.boundAxis) {
      const slots = boundSlots(products, opts.boundAxis, led, skipConflict);
      led.templateSlot ||= slots.template;
      slot = slots.next;
      if (slot) cursor = {p:slot.p,d:slot.d};
    } else for (;;) {
      while (cursor.p <= products.length && products[cursor.p - 1]?.active === false) cursor = { p: cursor.p + 1, d: 1 };
      slot = comboAt(cursor, products, m, axis);
      if (!slot || !skipConflict(slot)) break;
      cursor = advance(cursor, m);
    }
    if (!slot) {
      // A confirmed conflict consumes its original reservation, so the cursor can already be past it.
      if (opts.conflictScope) {
        for (const product of products) {
          if (product.active === false) continue;
          for (const douyin of axis) skipConflict({ productId: product.productId, douyin });
        }
      }
      if (conflictIds.size) throw exhausted();
      const left = opts.boundAxis ? 0 : remaining(led, products, m);
      throw new ComboError(`组合用尽：next=(${led.next.p},${led.next.d}) 超出可用商品 ${products.length} 行 × ${m} 号（剩余 ${left}）——停问作者，禁循环禁复用`, 4);
    }
  }
  let recKey = `${chain}#${key}#${Object.keys(led.books).length + 1}`;
  while (led.books[recKey]) recKey += '~';   // 防 release 后 key 复用撞记录
  const rec = {
    ...(slot.awemeId ? {awemeId:slot.awemeId,axisEpoch:led.axisEpoch || 0} : {}),
    p: slot.p, d: slot.d, chain, book: key, douyin: slot.douyin,
    productId: slot.productId, productName: slot.productName,
    state: 'run', batchId: String(opts.batchId || ''), at: new Date().toISOString(),
  };
  led.books[recKey] = rec;
  led.next = advance(cursor, m);
  if (!dry) writeLedger(led, ledgerFile);
  return { ...(slot.awemeId ? {awemeId:slot.awemeId} : {}), key: recKey, p: slot.p, d: slot.d, productId: slot.productId, productName: slot.productName, douyin: slot.douyin, chain, dry };
}

/**
 * 记账收口：'ok'=成功已存（作废）／'fail'=失败（**也作废**，作者原话）。
 * 已是终态 → 幂等返回 already。
 */
// Complete the same reserved combination after verified submission; never allocate or rewind.
export function recoverVerified(key, strategyId, opts = {}) {
  const ledgerFile=opts.ledger||LEDGER_FILE;
  const led=readLedger(ledgerFile),rec=led.books[key];
  const taskId = String(opts.taskId || '');
  const direct = /^[1-9][0-9]{0,31}$/.test(taskId) && (rec?.stage === 'direct-submit' || rec?.state === 'run') && !rec.strategyId && (!rec.taskId || rec.taskId === taskId);
  if (!direct && (!rec || String(rec.strategyId || '') !== String(strategyId) || !['saved','verified'].includes(rec.saveState))) throw new ComboError('恢复组合与原提交事实不匹配');
  rec.state = 'ok';
  if (direct) { rec.taskId = taskId; rec.stage = 'direct-submit'; }
  else rec.saveState = 'verified';
  rec.doneAt = new Date().toISOString();
  writeLedger(led, ledgerFile);
  return {ok:true,state:'ok'};
}

function conflictCandidateKey({ conflictScope, conflictProductId }, { productId, douyin }) {
  return JSON.stringify([conflictScope, conflictProductId || productId, douyin]);
}

export function recordProjectConflicts(key, projectConflicts, opts) {
  const file = opts.ledger || LEDGER_FILE;
  return withLock(file, () => {
    const led = readLedger(file);
    const rec = led.books[key];
    if (!rec) throw new ComboError('冲突回执缺原分配记录');
    const candidate = conflictCandidateKey(opts, rec);
    const occupied = led.projectConflicts ||= {};
    const candidates = led.conflictCandidates ||= {};
    const keys = new Set(candidates[candidate]);
    for (const { advertiserId, uniqueKey, projectIds } of projectConflicts) {
      const conflictKey = JSON.stringify([advertiserId, uniqueKey]);
      occupied[conflictKey] = { advertiserId, uniqueKey, projectIds: [
        ...new Set([...(occupied[conflictKey]?.projectIds || []), ...projectIds]),
      ] };
      keys.add(conflictKey);
    }
    candidates[candidate] = [...keys];
    rec.state = 'conflict';
    rec.saveState = 'not-sent';
    rec.doneAt = new Date().toISOString();
    replaceLedger(led, file);
  });
}

export function commit(key, state = 'ok', opts = {}) {
  const dry = opts.dry === true;
  const ledgerFile = opts.ledger || LEDGER_FILE;
  if (!fs.existsSync(ledgerFile)) return { ok: false, reason: 'ledger-missing' };
  const led = readLedger(ledgerFile);
  const rec = led.books[key];
  if (!rec) return { ok: false, reason: 'not-assigned' };
  if (['ok', 'fail', 'conflict'].includes(rec.state)) return { ok: true, already: true, state: rec.state, p: rec.p, d: rec.d };
  rec.state = state === 'fail' ? 'fail' : 'ok';
  if (['not-sent', 'unknown', 'saved', 'verified'].includes(opts.saveState)) rec.saveState = opts.saveState;
  if (opts.strategyId) rec.strategyId = String(opts.strategyId);
  if (opts.taskId) rec.taskId = String(opts.taskId);
  if (opts.stage) rec.stage = String(opts.stage);
  rec.doneAt = new Date().toISOString();
  if (!dry) writeLedger(led, ledgerFile);
  return { ok: true, dry, p: rec.p, d: rec.d, state: rec.state };
}

/**
 * 退回该格（只用于**保存前的确定性失败**：模板未命中/面板/风险/同名/参数）。
 * 删记录 + next 回退一格（仅当该格是最后一条——panel 串行执行下恒成立；否则保守标 released 仍占用）。
 */
export function release(key, opts = {}) {
  const dry = opts.dry === true;
  const ledgerFile = opts.ledger || LEDGER_FILE;
  if (!fs.existsSync(ledgerFile)) return { ok: false, reason: 'ledger-missing' };
  const led = readLedger(ledgerFile);
  const rec = led.books[key];
  if (!rec) return { ok: false, reason: 'not-assigned' };
  const unsent = opts.unsentDirectCombo;
  const quarantinedDirect = unsent && rec.state === 'fail' && rec.stage === 'direct-submit' && !rec.taskId && !rec.strategyId &&
    ['p', 'd', 'productId', 'douyin'].every(field => rec[field] === unsent[field]);
  if (rec.state !== 'run' && !quarantinedDirect) return { ok: false, reason: 'not-run', state: rec.state };
  if (opts.saveState !== 'not-sent' || (rec.saveState && rec.saveState !== 'not-sent')) return { ok: false, reason: 'save-not-proven-unsent', saveState: rec.saveState || opts.saveState || 'unknown' };
  const keys = Object.keys(led.books);
  const isLast = keys[keys.length - 1] === key;
  if (isLast) {
    delete led.books[key];
    led.next = { p: Number(rec.p), d: Number(rec.d) };   // 回退到该格（serial 下安全）
  } else {
    rec.state = 'released';   // 非末条（异常并发）→ 保守占用，不回退
    rec.doneAt = new Date().toISOString();
  }
  if (!dry) writeLedger(led, ledgerFile);
  return { ok: true, dry, p: Number(rec.p), d: Number(rec.d), rewound: isLast };
}

/** 只读统计（网页顶部余量条 / --show 同源） */
export function stats(opts = {}) {
  const ledgerFile = opts.ledger || LEDGER_FILE;
  const libFile = opts.libFile || LIB_FILE;
  if (opts.noProductTable === true) {
    const axis = opts.boundAxis ? opts.axis : Array.isArray(opts.axis) && opts.axis.length ? opts.axis : DOUYIN_A;
    const led = fs.existsSync(ledgerFile) ? readLedger(ledgerFile) : emptyLedger();
    const rows = Object.values(led.books || {}), count = state => rows.filter(row => row.state === state).length;
    return { mode: 'axis-only', 商品表行: null, 剔除已用: 0, 可用商品: null, 抖音号数: axis.length, 抖音号轴: axis, 容量: null, 模板占用: null, next: led.next, 已分配: rows.length, 运行中: count('run'), 成功: count('ok'), 失败作废: count('fail'), 历史pending: count('pending'), 历史used: count('used'), 已退回: count('released'), 剩余: null, 台账: ledgerFile };
  }
  const products = availProducts(libFile);
  const all = loadProducts(libFile);
  const axis = (Array.isArray(opts.axis) && opts.axis.length) ? opts.axis : DOUYIN_A;
  const m = opts.boundAxis ? opts.boundAxis.length : axis.length;
  const led = fs.existsSync(ledgerFile) ? readLedger(ledgerFile) : emptyLedger();
  const rows = Object.values(led.books || {});
  const bound = opts.boundAxis && boundSlots(products, opts.boundAxis, led);
  const by = s => rows.filter(r => r.state === s).length;
  return {
    商品表行: all.length, 剔除已用: all.length - products.filter(row => row.active !== false).length, 可用商品: products.filter(row => row.active !== false).length,
    抖音号数: m, 抖音号轴: opts.boundAxis ? opts.axis : axis, 容量: capacity(products, m), 模板占用: '(1,1)',
    next: bound?.next ? {p:bound.next.p,d:bound.next.d} : led.next, 已分配: rows.length,
    运行中: by('run'), 成功: by('ok'), 失败作废: by('fail'),
    历史pending: by('pending'), 历史used: by('used'), 已退回: by('released'),
    剩余: bound ? bound.remaining : remaining(led, products, m),
    台账: ledgerFile,
  };
}

// ── CLI ────────────────────────────────────────────────────────────────
function selftest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'combo-selftest-'));
  const ledger = path.join(dir, 'ledger.json');
  const lib = path.join(dir, 'lib.tsv');
  const ok = [];
  const eq = (label, got, want) => {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) { console.error(`  ❌ ${label}: got=${g} want=${w}`); process.exitCode = 1; }
    else ok.push(label);
  };
  // 合成 5 行商品表，其中第 4 行用「已用排除表」首条 id 造（2026-11-10 A 剔除名单清空 → 占位 id，真剔语义由 B 表断言覆盖）
  const exclId = MANJU_EXCLUDED_A[0] || 'excluded-placeholder-000';
  fs.writeFileSync(lib, [
    '1\t甲\t1001', '2\t乙\t1002', '3\t丙\t1003', `4\t丁\t${exclId}`, '5\t戊\t1005',
  ].join('\n') + '\n');
  // 真表断言只在本机有 A 商品表时跑（机器1 无 assets/manju-lib-a.tsv 也须自检全绿；A 页只在电脑D 跑）
  const hasReal = fs.existsSync(LIB_FILE);
  if (hasReal) {
    const REAL = availProducts(LIB_FILE, { reload: true });
    // ✅ 2026-11-10 A 换创量新号：真表重导为新库 5244691188549439 共 102 行、剔除名单 0 剔（旧 117/103 为旧库口径）
    eq('真表 102 行（新库）', loadProducts(LIB_FILE, { reload: true }).length, 102);
    eq('真表 0 剔 → 102 行', REAL.length, 102);
    eq('A 剔后行序连续（0 剔=原序）', REAL.every((r, i) => r.seq === i + 1), true);
    eq('真表不含已用商品（A 名单空）', REAL.some(r => r.productId === exclId), false);
  } else {
    ok.push('真表缺失跳过（本机无 manju-lib-a.tsv）');
  }
  // B 表断言（2026-11-04 B 侧接入：散剔 → 剔后 104 行、seq 断续但严格递增）
  const LIB_B = path.join(HERE, 'assets', 'manju-lib-b.tsv');
  if (fs.existsSync(LIB_B)) {
    const ALLB = loadProducts(LIB_B, { reload: true });
    const REALB = availProducts(LIB_B, { reload: true });
    eq('B 真表 117 行', ALLB.length, 117);
    eq('B 剔 14 名单（13 在表）→ 104 行', REALB.length, 104);
    eq('B 剔后严格递增（散剔断序是正常态）', REALB.every((r, i) => !i || r.seq > REALB[i - 1].seq), true);
    eq('B 表不含 A 剔除名单（两库零交集）', REALB.some(r => r.productId === MANJU_EXCLUDED_A[0]), false);
    eq('B 表不含 B 剔除名单', REALB.some(r => MANJU_EXCLUDED_B.includes(r.productId)), false);
    eq('B 排除名单 14 条', MANJU_EXCLUDED_B.length, 14);
    _avail = undefined; _availKey = undefined;   // 清 B 缓存，防串后续 A/合成表断言
  } else {
    ok.push('B 商品表缺失跳过（本机无 manju-lib-b.tsv）');
  }
  // ✅ 2026-11-10 A 轴 19→18（新创量号绑定实测：哞哞动漫/无限剧场出轴、此刻精选漫剧入轴 18 位）
  eq('A 轴 = 18 号（2026-11-10 新号）', DOUYIN_A.length, 18);
  eq('A 轴前 9 位 = 老九号同序', DOUYIN_A.slice(0, 9), ['爱逗漫剧吧', '初始故事栈', '京梦推文', '一初故事馆', '指梦短篇', '巨蛋阅读', '明月动漫', '一百分漫剧', '霓虹动漫']);
  eq('A 轴不含旧号已解绑的 哞哞动漫/无限剧场', [DOUYIN_A.includes('哞哞动漫'), DOUYIN_A.includes('无限剧场')], [false, false]);
  eq('A 轴含 此刻精选漫剧（新号已绑）', DOUYIN_A.includes('此刻精选漫剧'), true);
  eq('B 轴 = 19 号（此刻精选漫剧不入轴，2026-11-04 拍板）', DOUYIN_B19.length, 19);
  eq('B 轴不含此刻精选漫剧', DOUYIN_B19.includes('此刻精选漫剧'), false);

  const P = loadProducts(lib, { reload: true });
  _avail = undefined; _availKey = undefined;   // 清缓存，避免合成表/真表串
  eq('合成表行数=5', P.length, 5);
  eq('seed=(1,2)', SEED, { p: 1, d: 2 });
  eq('advance (1,19)→(2,1)', advance({ p: 1, d: 19 }, 19), { p: 2, d: 1 });
  eq('advance (1,9)→(2,1) 旧9轴口径', advance({ p: 1, d: 9 }, 9), { p: 2, d: 1 });
  eq('comboAt 越界→null', comboAt({ p: 6, d: 1 }, P, 5, DOUYIN_A), null);

  const o = { ledger, libFile: lib, axis: DOUYIN_A, dry: false };
  const a1 = alloc('书A', 'std', o);
  eq('首本拿 (1,2)', [a1.p, a1.d, a1.douyin, a1.productId], [1, 2, '初始故事栈', '1001']);
  eq('首本 state=run', readLedger(ledger).books[a1.key].state, 'run');
  const a2 = alloc('书A', 'std', o);          // 分配即扣：同书重跑=新格（不幂等）
  eq('同书重跑拿新格 (1,3)', [a2.p, a2.d], [1, 3]);
  const led1 = readLedger(ledger);
  eq('已推进 next=(1,4)', led1.next, { p: 1, d: 4 });
  commit(a1.key, 'ok', o);
  eq('a1 记 ok', readLedger(ledger).books[a1.key].state, 'ok');
  commit(a2.key, 'fail', o);
  eq('a2 失败也作废=fail', readLedger(ledger).books[a2.key].state, 'fail');
  eq('作废不回退 next', readLedger(ledger).next, { p: 1, d: 4 });

  // release：保存前确定性失败 → 删记录 + next 回退（须是末条）
  const a3 = alloc('书C', 'nb', o);
  eq('书C 拿 (1,4)', [a3.p, a3.d], [1, 4]);
  const r = release(a3.key, { ...o, saveState: 'not-sent' });
  eq('release 回退成功', [r.ok, r.rewound, readLedger(ledger).next], [true, true, { p: 1, d: 4 }]);
  eq('release 后记录已删', readLedger(ledger).books[a3.key], undefined);
  const a4 = alloc('书D', 'nb', o);
  eq('退回的格子被下一本复用 (1,4)', [a4.p, a4.d], [1, 4]);
  commit(a4.key, 'fail', o);

  // 用尽：把 next 推到越界
  writeLedger({ version: 1, seed: { ...SEED }, next: { p: 6, d: 1 }, books: {} }, ledger);
  let threw = '';
  try { alloc('书E', 'std', o); } catch (e) { threw = e.message; }
  eq('用尽→抛错且带停问字样', /组合用尽|停问/.test(threw), true);

  // dry：只算不落盘
  fs.unlinkSync(ledger);
  const a5 = alloc('书F', 'std', { ...o, dry: true });
  eq('dry 仍返回组合', [a5.p, a5.d], [1, 2]);
  eq('dry 不生成台账', fs.existsSync(ledger), false);

  // ── C·NB 号轴剔除（2026-11-11 作者令「我发给你的抖音号明确不在轮换」）──
  //   跳格不减轴：剔除名永不出新格、循环长度=轴长−剔除数、轴外名照录防空漏、全剔光停问。
  //   台账起点 next=SEED(1,2)，axis4=[甲,乙,丙,丁] 剔乙 → 实发轨迹 丙(1,3)→丁(1,4)→甲(2,1)→丙(2,3)
  const nbLed = path.join(dir, 'nb-ledger.json');
  const axis4 = ['甲号', '乙号', '丙号', '丁号'];
  const mkNb = (book, extra = {}) => alloc(book, 'nb', { noProductTable: true, axis: axis4, exclude: ['乙号'], ledger: nbLed, productId: 'p', productName: book, ...extra });
  const n1 = mkNb('书1');
  eq('剔除跳格：起点 (1,2) 命中乙号被跳过 → 丙号', n1.douyin, '丙号');
  const n2 = mkNb('书2');
  eq('剔除跳格：下一格丁号', n2.douyin, '丁号');
  const n3 = mkNb('书3');
  const n4 = mkNb('书4');
  eq('剔除循环 = 轴长−剔除数（4-1=3）：丙/丁/甲/丙', [n1.douyin, n2.douyin, n3.douyin, n4.douyin], ['丙号', '丁号', '甲号', '丙号']);
  eq('剔除只影响新格：台账照落号名', readLedger(nbLed).books[n2.key].douyin, '丁号');
  eq('跳格推进 next 游标（n4 后={2,4}）', readLedger(nbLed).next, { p: 2, d: 4 });
  const n5 = mkNb('书5', { exclude: ['轴外名'] });
  eq('轴外名照录防空漏（不拦分配，MANJU_EXCLUDED_B 先例）', [n5.p, n5.d, n5.douyin], [2, 4, '丁号']);
  let allThrew = '';
  try { mkNb('书6', { exclude: axis4 }); }
  catch (e) { allThrew = e.message; }
  eq('轴全被剔光 → 抛错停问', /全剔光/.test(allThrew), true);
  const nNoEx = alloc('书7', 'nb', { noProductTable: true, axis: axis4, ledger: nbLed, productId: 'p', productName: '书7' });
  eq('无 exclude 键 = 旧行为（不跳格）', [nNoEx.p, nNoEx.d, nNoEx.douyin], [3, 1, '甲号']);
  eq('C·NB comboFiles 带 exclude（仅 NB 档）', comboFiles('C', 'nb').exclude, DOUYIN_EXCLUDED_C_NB);
  eq('C 常规 comboFiles 不带 exclude', 'exclude' in comboFiles('C', 'std'), false);
  eq('A/B comboFiles 不带 exclude', ['exclude' in comboFiles('A'), 'exclude' in comboFiles('B')], [false, false]);
  // 2026-11-10 作者令「A侧走入库」：A·NB = noProductTable 独立号轴账（商品=入库书行 1:1，不占商品格）；A·std 主账不变
  eq('A·NB 组合账 = noProductTable 独立账本', [comboFiles('A', 'nb').noProductTable, String(comboFiles('A', 'nb').ledger).endsWith('cl-combo-nb-a.json')], [true, true]);
  eq('A·std 组合账 = 主账商品表格位（不变）', [comboFiles('A', 'std').noProductTable || false, String(comboFiles('A', 'std').ledger).endsWith('cl-combo-manju-a.json')], [false, true]);
  eq('真实轴：剔除名单 6 号（作者 2026-11-11 给定）', DOUYIN_EXCLUDED_C_NB.length, 6);
  eq('真实轴：剔除名单全在 18 号轴内', DOUYIN_EXCLUDED_C_NB.every(n => DOUYIN_C18.includes(n)), true);
  eq('真实轴：剔后有效轮转号 = 18−6 = 12', DOUYIN_C18.filter(n => !DOUYIN_EXCLUDED_C_NB.includes(n)).length, 12);

  const conflictLedger = path.join(dir, 'conflict-ledger.json');
  const conflictOpts = { ledger: conflictLedger, conflictScope: 'fixture-scope', noProductTable: true, productId: 'p', axis: ['甲号', '乙号'] };
  const reserve = (extra = {}) => alloc('冲突测试', 'nb', { ...conflictOpts, ...extra });
  const first = reserve();
  const key = JSON.stringify(['101', 'fixture-key']);
  recordProjectConflicts(first.key, [{ advertiserId: '101', uniqueKey: 'fixture-key', projectIds: ['10001'] }], conflictOpts);
  resetAxis(conflictLedger);
  const second = reserve();
  eq('重置后仍跳过明确冲突的格位', second.douyin, '甲号');
  eq('相同号用于其他商品仍可分配', reserve({ productId: 'other', dry: true }).douyin, '乙号');
  eq('相同号用于其他投放上下文仍可分配', reserve({ conflictScope: 'other', dry: true }).douyin, '乙号');
  recordProjectConflicts(second.key, [{ advertiserId: '102', uniqueKey: 'fixture-key', projectIds: ['10002'] }], conflictOpts);
  eq('同一查重键在不同广告账户下独立记录', readLedger(conflictLedger).projectConflicts[key].projectIds, ['10001']);
  const beforeFull = fs.readFileSync(conflictLedger, 'utf8');
  let exhausted = '';
  try { reserve(); } catch (error) { exhausted = error.message; }
  eq('冲突组合用尽提示全部占用项目', exhausted, '组合池已无可分配候选；冲突占用项目 ID：10001、10002');
  eq('用尽时不推进游标或写台账', fs.readFileSync(conflictLedger, 'utf8'), beforeFull);

  const tableOpts = { ...conflictOpts, ledger: path.join(dir, 'table-conflict.json'), libFile: lib, noProductTable: false };
  const tableLedger = emptyLedger();
  tableLedger.next = { p: 5, d: 2 };
  writeLedger(tableLedger, tableOpts.ledger);
  const last = alloc('末位测试', 'std', tableOpts);
  recordProjectConflicts(last.key, [{ advertiserId: '101', uniqueKey: 'last-key', projectIds: ['10003'] }], tableOpts);
  let tableExhausted = '';
  try { alloc('末位测试', 'std', tableOpts); } catch (error) { tableExhausted = error.message; }
  eq('商品表游标越过末位后仍提示已占用项目', tableExhausted, '组合池已无可分配候选；冲突占用项目 ID：10003');

  // 真表容量（只读；本机无 A 表则跳过）
  if (hasReal) {
    _avail = undefined; _availKey = undefined;
    const R = availProducts(LIB_FILE, { reload: true });
    eq('真表可用容量 = 102×18 = 1836', capacity(R), 1836);
    eq('扣模板占用可用 1835', capacity(R) - 1, 1835);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`[combo selftest] ${ok.length} 项断言通过${process.exitCode ? '（有失败）' : ''}`);
  process.exit(process.exitCode || 0);
}

function show(accArg) {
  const raw = String(accArg == null ? '' : accArg).trim().toUpperCase()
    || String(process.env.ACCOUNT == null ? '' : process.env.ACCOUNT).trim().toUpperCase() || 'A';
  if (raw !== 'A' && raw !== 'B') {
    console.error(`combo --show 只认 A|B（收到 ${JSON.stringify(String(accArg))}）；用法：node runner/combo.mjs --show [A|B]`);
    process.exit(2);
  }
  const { account, ledger, libFile, axis } = comboFiles(raw);
  const led = fs.existsSync(ledger) ? readLedger(ledger) : { books: {}, next: { ...SEED } };
  const rows = Object.entries(led.books || {});
  console.log(JSON.stringify({ 账号: account, ...stats({ ledger, libFile, axis }), 明细: rows.slice(0, 20).map(([k, v]) => `${k}→(${v.p},${v.d}) ${v.state}`) }, null, 1));
}

const cmd = process.argv[2] || '';
// ⚠️ 只有 combo.mjs 自身被当作入口时才跑 CLI（被 import 时 argv[2] 是调用方入参，误跑会把调用方杀掉）
const isMain = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && cmd === '--selftest') selftest();
else if (isMain && cmd === '--show') show(process.argv[3]);
else if (isMain && cmd) { console.error('用法: node runner/combo.mjs --selftest | --show [A|B]'); process.exit(2); }
