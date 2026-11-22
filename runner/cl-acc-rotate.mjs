// runner/cl-acc-rotate.mjs —— C·NB 模板媒体账户轮换账本（2026-11-10 作者令「NB的L4入库需要账号选择的过程；
//   在拿到参数准备填入模版之前，模版中的账号也需要轮换」）
//
// 规则真源（作者 2026-11-10 五条口径）：
//   1. 账户池=assets/c-nb-rotate-accounts.json（C 侧 310 个「鹏市新-超超小-w-N」，xlsx 表序 w-1…w-350 缺号递补，
//      剔除「复制失败」行；**三客户机 2026-11-10 作者令「同样应用」已接入**——客户机（account.json 存在=customerMode）
//      走通用路径池 assets/nb-rotate-accounts.json + 台账 tmp/cl-acc-rotate.json，内容=该客户自己的池
//      （徐丹妮 300〔XN-1~351 缺号〕／谢雨洁 260〔谢雨洁+谢雨洁2 合表、剔 4 复制失败、去重〕／文海燕 300〔嬿-301~630 去重〕），
//      归档副本 assets/nb-rotate-pool-{xdn,xyj,wyh}.json 随仓四端同步、逐机分发为通用名；本 C 池只管机器C）。
//   2. NB 模版本身一个账户 → **一个账户一个策略**：每条 NB 策略在「拿到 L1 参数填入模版之前」换上账本下一个账户。
//   3. 只轮 NB（常规链账户不变）；按表序发放（w-1→w-2→…），全局唯一游标。
//   4. 已发放账户绝不重复发放；池用尽 → cl-run4 停问，禁回落模板原账户。
//   5. 发放记录落台账（谁领了哪本书）；失败退款只走显式 refund（禁自动复用，防一账户两策略）。
//   6. **双池组 cid-1/cid-2（2026-11-13 作者令「区分开300个账户（cid-1）轮换还是60个账户（cid-2）轮换」）**：
//      仅 C 账号生效——cid-1=现池 assets/c-nb-rotate-accounts.json（310 个 w-N）+ 台账 tmp/cl-acc-rotate-c.json
//      （逐字节零变化、记录继续轮）；cid-2=池 assets/c-nb-rotate-accounts-2.json（鹏市新-超超小-新1-1..新1-60，
//      2026-11-13 作者微信表复制详情 xlsx 落盘）+ 台账 tmp/cl-acc-rotate-c2.json（**独立游标、独立续轮**）。
//      set 只认 cid-1|cid-2、非法=停问禁猜；env CL_ACC_SET 最高优先、缺省 cid-1（未传 CL_ACC_SET 的旧路零扰动）；
//      A/客户机分支不看 set（零变化）。**每次生成 NB 必须由调用方显式给 set（不持久记忆，一批一个池）**。
//   7. **B 池用法两选项（2026-11-14 作者令「NB链弄两个选项，一个轮换，一个复用（单账户可建多个策略）」）**：
//      随档字段 `nbMode`（acc-sets.json，仅 NB 档）——rotate=规则 2~5 现行为；reuse=走本文件 claimCycle/previewCycle
//      （next 游标表序循环、用完绕回 #1、永不池尽、不查 used 集）。B 档消费点=cl-run4 NB_REUSE 分支；C/A/客户机零变化。
//
// CLI：node runner/cl-acc-rotate.mjs status | preview | claim <书名> | refund <advertiser_id> | reset [acc] [set]
//   claim 打印单行 JSON {"index","name","id","book"}；preview 只看不落账（CL_NO_SAVE 预演档用）。
// env：CL_ACC_POOL / CL_ACC_LEDGER 覆盖池/台账路径（客户机接入时按 machine assets 分流）。
//
// 并发安全：锁文件 O_EXCL 自旋（<ledger>.lock，10s 拿不到锁=抛错停问禁盲写），读-改-写全程持锁、tmp+rename 原子落盘。
import fs from 'node:fs';
import { bSetOf } from './acc-sets.mjs';
import { setPoolPaths } from './acc-set-pool.mjs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { customerMode } from './account-params.mjs'; // 2026-11-10 三客户机接入：客户模式=通用池/台账路径（无环：account-params 只读 account.json）
import { acc } from './account.mjs'; // 2026-11-10 A·NB 轮换接入：作者机按 ACCOUNT 分流 A/C 池（account.mjs 不 import 本文件，无环）

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 2026-11-10 客户机分流：customerMode（account.json 存在）→ 通用池/台账（内容逐机分发）；作者机=C 路径零变化。
//   env CL_ACC_POOL / CL_ACC_LEDGER 仍最高优先（CLI/排障覆盖用）。
// ✅ 2026-11-10 作者令「A侧…账户也照样轮换」→ 作者机再按**账号**分流：A=池 assets/a-nb-rotate-accounts.json
//   （300 个「鹏市新-超超小-zl-1..300」，源=作者微信表 汪自立.xlsx，2026-11-10 收）+ 台账 tmp/cl-acc-rotate-a.json；
//   C=原 c 池/c 台账逐字节零变化；客户机（customerMode 优先于账号判）恒走通用池零变化。
//   claim/preview 走 resolvePaths(acc())——cl-run4 子进程自带 ACCOUNT；resetLedger/status 接显式 acc 参数
//   （panel reset 按钮按请求账号传入，防 panel 进程无 ACCOUNT 误路由）。
const CUSTOMER = customerMode();
// 2026-11-13 作者令「cid-1/cid-2 双池」（见文件头规则 6）：setArg > env CL_ACC_SET > 'cid-1'；
//   只认 cid-1|cid-2，非法=停问禁猜。仅 C 分支消费 set，A/客户机分支零变化。
export const ACC_SETS = ['cid-1', 'cid-2'];
function normSet(setArg) {
  const raw = setArg == null ? process.env.CL_ACC_SET : setArg;   // setArg 显式 > env；两者皆空 → cid-1 缺省
  const v = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!v) return 'cid-1';
  if (!ACC_SETS.includes(v)) throw new Error(`非法账户池组「${v}」——只认 cid-1|cid-2（停问禁猜）`);
  return v;
}
export function resolvePaths(accArg, setArg, options = {}) {
  const envP = process.env.CL_ACC_POOL, envL = process.env.CL_ACC_LEDGER;
  const account = String(accArg || 'A').trim().toUpperCase();
  const selectedSet = String((setArg == null ? process.env.CL_ACC_SET : setArg) || '').trim();
  // Explicit local registry pools take priority over customer/default A pools.
  // 2026-11-16 作者令「C·NB 开！直接套用客户机」：档池分支白名单 A/B → A/B/C（C 建 nbid/bid 档同客户机 A 走档池物化+独立台账；不建档仍落下方 C cid 分支零变化）
  if (['A', 'B', 'C'].includes(account) && /^(bid|nbid)-\d+$/.test(selectedSet)) {
    if (envP && envL) return { pool: envP, ledger: envL };
    const entry = bSetOf(selectedSet, account);
    if (!entry || entry.builtin) throw new Error('pool-set-not-registered: ' + account + ':' + selectedSet);
    const resolved = setPoolPaths(entry, options);
    return { pool: envP || resolved.pool, ledger: envL || resolved.ledger };
  }
  if (CUSTOMER) {
    return { pool: envP || path.join(HERE, 'assets', 'nb-rotate-accounts.json'), ledger: envL || path.join(HERE, 'tmp', 'cl-acc-rotate.json') };
  }
  const a = String(accArg || 'A').trim().toUpperCase() || 'A';
  if (a === 'A') {
    return { pool: envP || path.join(HERE, 'assets', 'a-nb-rotate-accounts.json'), ledger: envL || path.join(HERE, 'tmp', 'cl-acc-rotate-a.json') };
  }
  // 2026-11-14 B·投放账户档 v2（作者裁决「NB 沿轮换：一策略一账户」）：B 档轮换池/台账按档 id 分键——
  //   池文件由 cl-run4 从 acc-sets.json 档池物化（tmp/acc-set-pool-<id>.json），台账独立续轮（cl-acc-ledger-<id>.json）；
  //   无档（bid-1/空）且无双 env = B 不该进轮换 → 显式停问，禁回落 C 池（normSet 会把 bid 误判非法，故 B 先于 C 分支）。
  if (a === 'B') {
    const raw = setArg == null ? process.env.CL_ACC_SET : setArg;
    const s = String(raw == null ? '' : raw).trim();
    if (/^(bid|nbid)-\d+$/.test(s) && s !== 'bid-1') {
      return { pool: envP || path.join(HERE, 'tmp', `acc-set-pool-${s}.json`), ledger: envL || path.join(HERE, 'tmp', `cl-acc-ledger-${s}.json`) };
    }
    if (envP && envL) return { pool: envP, ledger: envL };
    throw new Error(`B·NB 轮换须给账户档（CL_ACC_SET=nbid-N）或 CL_ACC_POOL+CL_ACC_LEDGER 双 env——停问禁回落 C 池（现值「${s || '(空)'}」）`);
  }
  const set = normSet(setArg);   // C 分支：cid-1=原池/原台账（零变化）、cid-2=新池/新台账（独立游标续轮）
  const poolFile = set === 'cid-2' ? 'c-nb-rotate-accounts-2.json' : 'c-nb-rotate-accounts.json';
  const ledgerFile = set === 'cid-2' ? 'cl-acc-rotate-c2.json' : 'cl-acc-rotate-c.json';
  return { pool: envP || path.join(HERE, 'assets', poolFile), ledger: envL || path.join(HERE, 'tmp', ledgerFile) };
}
// 兼容导出（按缺省账号解析；外部仅作路径展示/诊断，业务一律走 resolvePaths(acc)）
//   2026-11-14 修：env CL_ACC_SET=bid-*/nbid-* 时（B 档路 import 本文件）原直接 resolvePaths('C') 会撞
//   normSet「只认 cid-1|cid-2」在 **import 期** throw → cl-run4 起不来 → 兜底显式 cid-1（展示位，业务不受影响）。
const _safeC = fn => { try { return fn(); } catch { return fn('cid-1'); } };
export const POOL_PATH = _safeC(s => resolvePaths('C', s)).pool;
export const LEDGER_PATH = _safeC(s => resolvePaths('C', s)).ledger;

export function loadPool(p = null) {
  const P = p || resolvePaths(acc());
  if (!fs.existsSync(P.pool)) throw new Error(`账户池文件不存在: ${P.pool}（账号=${String(acc()).toUpperCase()} 分流结果——本机是否服务该账号？缺池=停问作者禁造数）`);
  return validatePoolRows(JSON.parse(fs.readFileSync(P.pool, 'utf8')));
}
function validatePoolRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('账户池为空或形状错');
  const seen = new Set();
  return rows.map((r, i) => {
    const id = String(r.id || '').trim();
    const name = String(r.name || '').trim();
    if (!id || !name) throw new Error(`账户池第${i + 1}行缺 name/id`);
    if (seen.has(id)) throw new Error(`账户池 ID 重复: ${id}`);
    seen.add(id);
    return { index: i + 1, name, id };
  });
}

function withLock(ledgerPath, fn) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const LOCK_PATH = ledgerPath + '.lock';
  const t0 = Date.now();
  let fd;
  for (;;) {
    try { fd = fs.openSync(LOCK_PATH, 'wx'); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() - t0 > 10000) throw new Error('账户轮换台账锁 10s 未获得（有并发在写）——停问禁盲写');
      // 陈旧锁（持有进程已死）：>60s 视为残留，摘锁重试
      try {
        const st = fs.statSync(LOCK_PATH);
        if (Date.now() - st.mtimeMs > 60000) { fs.unlinkSync(LOCK_PATH); continue; }
      } catch (e2) { if (e2.code !== 'ENOENT') throw e2; }
      require_sleep(200);
    }
  }
  try { return fn(); }
  finally { try { fs.closeSync(fd); } catch (e) {} try { fs.unlinkSync(LOCK_PATH); } catch (e) {} }
}
function require_sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function loadLedger(ledgerPath) {
  try {
    const ld = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    if (ld && Array.isArray(ld.entries)) return ld;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return { version: 1, next: 1, entries: [] };
}
function saveLedger(ld, ledgerPath) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  const tmp = ledgerPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(ld, null, 1));
  fs.renameSync(tmp, ledgerPath);
}

const byId = (ld, id) => ld.entries.filter(e => e.id === id && e.state !== 'refunded');

/** 只读预演：下一个将发放的账户（不落账）。池用尽 → null。accArg 缺省=acc()（cl-run4 子进程 ACCOUNT）；setArg=cid-1|cid-2（C 双池）。 */
export function preview(accArg, setArg) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    const pool = loadPool(P);
    const used = new Set();
    for (const e of loadLedger(P.ledger).entries) if (e.state !== 'refunded') used.add(e.id);
    return pool.find(a => !used.has(a.id)) || null;
  });
}

/** 发放一个账户（按表序、全局唯一）。book=领用书名（记账用）。池用尽 → null（调用方停问）。setArg=cid-1|cid-2（C 双池）。 */
export function claim(book, accArg, setArg, expectedId) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    const pool = loadPool(P);
    const ld = loadLedger(P.ledger);
    const used = new Set();
    for (const e of ld.entries) if (e.state !== 'refunded') used.add(e.id);
    const a = pool.find(x => !used.has(x.id));
    if (!a) return null;
    if (expectedId && expectedId !== a.id) throw Error('账户轮换位置已变化，请重新分配');
    ld.entries.push({ index: a.index, name: a.name, id: a.id, book: String(book || ''), state: 'claimed', at: new Date().toISOString() });
    saveLedger(ld, P.ledger);
    return { index: a.index, name: a.name, id: a.id };
  });
}

// ── 2026-11-14 作者令「NB链弄两个选项，一个轮换，一个复用（单账户可建多策略）」────────
//   复用档（档 nbMode='reuse'，cl-run4 NB_REUSE 分支消费）＝池内**表序循环**：按台账 next 游标取模发放、
//   用完绕回 #1，**永不返回 null**（池空仍由 loadPool 硬停）；照旧记 entries（谁领哪本书可审计、[rotacc] 回执不变），
//   但不查 used 集——同一账户可建多策略（作者裁决推翻「一账户一策略」唯一性约束，仅限显式 reuse 档）。
//   游标=ld.next（rotate 的 claim 从不写 next → 切档时从表序 #1 起循环，语义自洽）；锁内读-改-写同 claim。
/** 复用循环发放：下一个循环位账户（落账）。池空 → loadPool throw 停问。 */
export function claimCycle(book, accArg, setArg, expectedId) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    const pool = loadPool(P);
    const ld = loadLedger(P.ledger);
    const cur = Number(ld.next) || 1;
    const a = pool[(((cur - 1) % pool.length) + pool.length) % pool.length];
    if (expectedId && expectedId !== a.id) throw Error('账户轮换位置已变化，请重新分配');
    ld.next = cur + 1;
    ld.entries.push({ index: a.index, name: a.name, id: a.id, book: String(book || ''), state: 'claimed', at: new Date().toISOString(), cycle: true });
    saveLedger(ld, P.ledger);
    return { index: a.index, name: a.name, id: a.id };
  });
}
/** 复用循环预演：下一个循环位（不落账；CL_NO_SAVE 预演档用）。 */
export function previewCycle(accArg, setArg) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    const pool = loadPool(P);
    const ld = loadLedger(P.ledger);
    const cur = Number(ld.next) || 1;
    const a = pool[(((cur - 1) % pool.length) + pool.length) % pool.length];
    return { index: a.index, name: a.name, id: a.id };
  });
}

/** 显式退款（失败重跑救回账户用；禁自动复用纪律不变）。setArg=cid-1|cid-2（C 双池）。 */
export function refund(id, accArg, setArg) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    const ld = loadLedger(P.ledger);
    let hit = 0;
    for (const e of ld.entries) if (e.id === String(id) && e.state !== 'refunded') { e.state = 'refunded'; e.refundedAt = new Date().toISOString(); hit++; }
    if (hit) saveLedger(ld, P.ledger);
    return hit;
  });
}

/** 重置已发集（2026-11-10 作者令「依旧从第一个开始轮起」+ L4「重置轮轴+账户」按钮）：
 *  历史整本备份后清空 → 表序 #1 重新起发。锁内读-改-写，台账缺失 → skipped 零改动。
 *  accArg=账号（panel reset 按钮按请求账号显式传入；缺省 acc()，cl-run4 子进程 ACCOUNT 场景）；
 *  setArg=cid-1|cid-2（2026-11-13 双池：重置只清所选池台账；缺省 cid-1）。 */
export function resetLedger(accArg, setArg) {
  const P = resolvePaths(accArg || acc(), setArg);
  return withLock(P.ledger, () => {
    if (!fs.existsSync(P.ledger)) return { ledgerPath: P.ledger, skipped: true, note: '台账不存在（本就零发放，零改动）' };
    const ld = loadLedger(P.ledger);
    if (!ld.entries.length) return { ledgerPath: P.ledger, skipped: true, note: '已零发放，零改动' };
    const backup = `${P.ledger}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(P.ledger, backup);
    saveLedger({ version: 1, next: 1, entries: [] }, P.ledger);
    return { ledgerPath: P.ledger, backup, clearedEntries: ld.entries.length };
  });
}

/** 状态汇总（CLI status）。accArg 缺省=acc()；setArg=cid-1|cid-2（C 双池，面板 accpools 逐池查询用）。 */
export function status(accArg, setArg, { poolRows, ...options } = {}) {
  const P = resolvePaths(accArg || acc(), setArg, options);
  return withLock(P.ledger, () => {
    const pool = poolRows ? validatePoolRows(poolRows) : loadPool(P);
    const ld = loadLedger(P.ledger);
    const used = new Set();
    for (const e of ld.entries) if (e.state !== 'refunded') used.add(e.id);
    return {
      nextRotateId:pool.find(row => !used.has(row.id))?.id,
      nextCycleId:pool[((Number(ld.next) || 1)-1) % pool.length]?.id,
      poolPath: P.pool, ledgerPath: P.ledger, pool: pool.length,
      used: used.size, remaining: pool.length - used.size,
      last: ld.entries.slice(-5),
    };
  });
}

// ---------- CLI ----------
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  // 2026-11-10 起末位可选账号参 [A|C]（缺省=acc()=env ACCOUNT 或 A；机器C 人工 CLI 请显式传 C）
  // 2026-11-13 起再末位可选池组参 [cid-1|cid-2]（仅 C 生效；缺省 cid-1）
  //   2026-11-13 修：status/preview/reset 无 <书名>/<id> 位置参 → 逐命令解析（原统一解构把 acc 落进 arg 槽=status恒走缺省账号）
  const [cmd, ...rest] = process.argv.slice(2);
  let arg = '', argAcc, argSet;
  if (cmd === 'claim' || cmd === 'refund') { arg = rest[0]; argAcc = rest[1]; argSet = rest[2]; }
  else { argAcc = rest[0]; argSet = rest[1]; }   // status/preview/reset: [acc] [set]
  try {
    if (cmd === 'status') console.log(JSON.stringify(status(argAcc, argSet), null, 1));
    else if (cmd === 'preview') console.log(JSON.stringify(preview(argAcc, argSet)));
    else if (cmd === 'claim') console.log(JSON.stringify(claim(arg || '', argAcc, argSet)));
    else if (cmd === 'refund') console.log(JSON.stringify({ refunded: refund(arg, argAcc, argSet) }));
    else if (cmd === 'reset') console.log(JSON.stringify(resetLedger(argAcc, argSet), null, 1));
    else { console.error('用法: node runner/cl-acc-rotate.mjs status|preview|claim <书名>|refund <advertiser_id>|reset [A|C] [cid-1|cid-2]'); process.exit(2); }
  } catch (e) { console.error('STOP:', e.message); process.exit(1); }
}
