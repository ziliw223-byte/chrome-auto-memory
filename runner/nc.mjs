import crypto from 'node:crypto';

export function ncWithEdan(code, edan) {
  return code.replace(/^((?:NB)?【T.+?-B.+?-P.+?-PF.+?-E).+?(-FG[^】]*】)$/u,
    (_, start, end) => start + edan + end);
}

// 命名码 B 段截断规则（2026-10-15 作者令）
//   书名含逗号（全角 ，或半角 ,；、 不算）→ 取首段；无逗号 → 取前段
//   统一最多截 8 个字符；截出空串（书名以逗号开头）→ 退回原名前 8 字
//   幂等：对已截断名再调用结果不变。**仅用于命名码 B 段**（2026-11-05 作者令后策略名改用书名全称，不再经本函数），
//   L2 商品行名与 verify 回查书名仍用完整书名（作者裁决 2026-10-15）
export const ncBook = name => {
  const s = String(name == null ? '' : name).trim();
  if (!s) return s;
  const i = s.search(/[，,]/);
  const head = i >= 0 ? s.slice(0, i) : s;
  return head.slice(0, 8) || s.slice(0, 8);
};

// ══ 2026-10-24 作者令**二次改版**（推翻同日早间「泛测|精测|新书」）：关键词改用**变体组合** ═══
//   白名单：`常规`(1 条) / `NB`(1 条) / `常规+橙子`(橙子冻结后=1 条) / `NB+常规+橙子`(橙子冻结后=2 条)
//   分隔符 = `+`；**顺序归一**（作者令）→ 按 VARIANT_ORDER 重排，`橙子+常规` 与 `常规+橙子` 视为同一关键词
//   旧词 泛测/精测/新书/老书 一律作废 → 认不出抛错（禁猜、禁静默归一，同 gateway tier 白名单口径）
//   ★ 2026-10-24 作者令**三次改版（橙子冻结）**：「橙子先不用，等我指令再用，常规可单独出策略」→
//     ① 新增独立关键词 `常规`（此前单写常规=bad-tag「含子集」，现合法=1 条常规）；
//     ② 含橙子的旧词（常规+橙子 / NB+常规+橙子）**照常放行、但不建橙子策略**——等价写法：
//        `常规+橙子` ≡ `常规`(1 条)、`NB+常规+橙子` ≡ NB+常规(2 条，两链拆分照旧)；
//     ③ 解冻=作者明令后清空下方 CL_VARIANTS_OFF（CL_VARIANTS 原表原样保留，零恢复成本）。
export const CL_TAG_TOKENS = ['常规', 'NB', '常规+橙子', 'NB+常规+橙子'];
const VARIANT_ORDER = ['NB', '常规', '橙子']; // 归一顺序（与作者书写顺序一致：NB → 常规 → 橙子）
// ── 2026-10-26 作者令「策略名前加一个ls」：关键词前可挂**策略名前缀**，写法 `<前缀>:<关键词>` ──────
//   例 `ls:NB+常规+橙子` → 关键词仍按下方白名单校验（前缀不参与条数/两链拆分/变体表/命名码），
//   只把创量策略名最前加 `ls`（`ls常规七猫xxx` / `lsNBxxx`）。前缀不进命名码、不改模板/端口/档位/抖音号；
//   缺省无 `:` → 旧行为逐字节零扰动（存量策略零影响）。前缀白名单=1~8 位、字母开头的字母数字，只准一个；
//   前缀非法或前缀后关键词缺失 → 抛错（同 bad-tag 口径：禁猜禁静默归一，改书单行后重提）。
const NAME_PREFIX_RE = /^[A-Za-z][A-Za-z0-9]{0,7}$/;
export const splitClTag = t => {
  const s = String(t == null ? '' : t).trim();
  const i = s.indexOf(':');
  if (i < 0) return { prefix: '', kw: s };
  const prefix = s.slice(0, i).trim();
  const kw = s.slice(i + 1).trim();
  if (!NAME_PREFIX_RE.test(prefix)) throw new Error(`策略名前缀只认 1~8 位字母开头的字母数字（收到 "${prefix}"）；禁猜，改书单行标签后重提`);
  if (!kw) throw new Error('策略关键词缺失（前缀后须跟 常规 / NB / 常规+橙子 / NB+常规+橙子 之一）；禁猜，改书单行标签后重提');
  return { prefix, kw };
};
export const normClTag = t => {
  const { prefix, kw } = splitClTag(t);
  if (!kw) return '';
  const parts = kw.split('+').map(x => x.trim()).filter(Boolean);
  const norm = VARIANT_ORDER.filter(k => parts.includes(k));
  // 多一个词/少一个词/写错词 → parts.length 与 norm.length 不等 或 归一后不在白名单 → 抛
  if (parts.length !== norm.length || !CL_TAG_TOKENS.includes(norm.join('+'))) {
    throw new Error(`策略关键词只认 ${CL_TAG_TOKENS.join(' / ')}（收到 "${kw}"；分隔符 +，顺序可乱写会自动归一）；禁猜，改书单行标签后重提`);
  }
  const n = norm.join('+');
  return prefix ? `${prefix}:${n}` : n;
};
// ── 关键词 → 策略变体（一本书出 1~3 条策略，各用不同创量模板）────────────────────────
//   常规 = 1 条／NB = 1 条／常规+橙子 = 2 条／NB+常规+橙子 = 3 条（旧 泛测/精测/新书 条数对应）
//   ⚠️ 2026-10-24 橙子冻结（三次改版）：含橙子的组合在 CL_VARIANTS_OFF 过滤后实际出——
//     常规+橙子 = 1 条（仅常规）／NB+常规+橙子 = 2 条（NB+常规）；冻结解除见 CL_VARIANTS_OFF 注释。
//   k    = 变体标记，进策略名（橙子/常规）；NB 变体恒 `NB<平台><书名>`（2026-11-05 起平台名写全）
//   mode = regular（稳定成本/99999/28）| nobid（最大转化/100）
//   tplKey = account.CL_TPL 里的模板键（橙子|常规|NB → 创量模板全名）
//   ⚠️ 真源只在此处：网关必填闸 / 池分身 / cl-run4 选模板与命名全部回读本表
//   ⚠️ 数组顺序 = 归一顺序（NB → 常规 → 橙子），书写顺序不影响创建顺序
export const CL_VARIANTS = {
  '常规': [{ k: '常规', mode: 'regular', tplKey: '常规' }],
  '常规+橙子': [{ k: '常规', mode: 'regular', tplKey: '常规' }, { k: '橙子', mode: 'regular', tplKey: '橙子' }],
  'NB+常规+橙子': [{ k: 'NB', mode: 'nobid', tplKey: 'NB' }, { k: '常规', mode: 'regular', tplKey: '常规' }, { k: '橙子', mode: 'regular', tplKey: '橙子' }],
  'NB': [{ k: 'NB', mode: 'nobid', tplKey: 'NB' }]
};
// ★ 2026-10-24 作者令三次改版：**橙子变体冻结位**（「先不用，等我指令再用」）——
//   clVariants() 是唯一出口：池分身（gateway stage4 input / cl-stage4-pool）、策略命名、
//   命名码 NB 前缀判定（withNbPrefix）、两链拆分（splitChainBooks）全部经此过滤，冻结即全链生效。
//   解冻=作者明令后把本表清空为 []（原模板/CL_VARIANTS 橙子条目零改动，随时可恢复）。
export const CL_VARIANTS_OFF = ['橙子'];
// 取某标签的变体数组；tag 空 = 旧口径单条常规（单本手跑/存量兼容，零扰动）
// 2026-10-26：前缀 `ls:` 不影响变体表（只改策略名），故此处按 splitClTag 摘掉前缀再查表
export const clVariants = tag => {
  const t = normClTag(tag);
  const { kw } = splitClTag(t);
  const base = !kw ? [{ k: '常规', mode: 'regular', tplKey: '常规' }] : CL_VARIANTS[kw];
  return base.filter(v => !CL_VARIANTS_OFF.includes(v.k));
};
// 命名非法字符剔除（原 cl-run4 本地 sanitize，2026-10-23 上提到真源，策略名全链同口径）
export const sanitizeName = s => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, '');
// 策略名真源（2026-10-24 作者令，多变体口径；**2026-11-05 作者令「无论是常规还是NB策略名中的平台名称要写全」**）：
//   ★ 2026-11-05 现行口径：**常规与 NB 一律带全平台名 + 书名全称**——
//     NB 变体      → `NB<平台><书名全称>`（原 `NB<截断书名>` 作废）
//     常规/橙子    → `<橙子|常规><平台><书名全称>`（平台名原已带；书名由截断改全称）
//     无变体       → `常规<平台><书名全称>`（原 `常规<截断书名>` 作废）
//     平台名取入参 platform **原样写全**（禁缩写禁截断）；platform 为空才回落不带平台（防空串拼名）。
//   ★ 2026-11-05 作者令「NB和常规建的策略名都得是书名全称」→ **本函数不再做书名截断**：
//     第 3 参 book 直接按全称落名（调用方传 CL_BOOK_FULL 全名；无全名才回落调用方手上的名字）；
//     `ncBook` 8 字截断**只留给命名码 B 段**，策略名与命名码从此两套口径。
//   NB 变体不吃标签（前缀 `ls` 仍拼最前：`lsNB七猫xxx`）。
// 2026-10-24 作者令（二次改版）：**关键词不再进策略名**（原 `泛测橙子点众xxx` 作废）→
//   第 4 参 tag 保留仅为签名兼容，**已不参与命名**（关键词只决定出几条策略 + 命名码是否加 NB 前缀）。
//   作者动机：创量按 常规/橙子/NB 这 3 个前缀筛（前缀顺序不变，平台名只是补在前缀后）。
// 2026-10-26 作者令「策略名前加一个ls」：tag 里的**前缀**（`ls:常规+橙子` 的 `ls`）是唯一进策略名的部分 →
//   恒拼在最前：`ls常规七猫xxx` / `lsNB七猫xxx` / 无变体时 `ls常规七猫xxx`；无前缀 = 同口径只是没有前缀。
// 2026-10-31 作者令（第 6 参 suffix=**槽位后缀**，点众双槽专用）：
//   背景=cl-run4 曾用「同名自动续 v2/v3」给点众第二槽的策略当身份证（dz-run1 双槽各存一条、
//   策略名同为 `常规<平台><书名8字>`、且落进同一创量账号 → 第二槽 100% 撞名 100% 续 v2）。
//   作者裁定：**续号=掩盖重复建策略的逃跑路线，一律禁止**；改为**命名正名**——
//   双槽策略名尾部加 `-槽A`/`-槽B`（由 dz-run1 按槽透传 CL_NAME_SUFFIX）。
//   ① 只加在**尾部**，前缀（常规/NB/橙子/ls…）原样不变 → 作者按前缀筛后台的习惯零影响；
//   ② 不传 = 逐字节零扰动（V3 批量路不经双槽、单本手跑、存量策略全部零变化）；
//   ③ suffix 同样过 sanitizeName（剔非法字符），禁注入。
export const clStrategyName = (mode, platform, book, tag = '', variantKey = '', suffix = '') => {
  const { prefix } = splitClTag(tag);
  // 2026-11-05 作者令「NB和常规建的策略名都得是书名全称」→ 不再 ncBook 截断，全称原样落名
  const b = sanitizeName(String(book == null ? '' : book));
  const v = String(variantKey || '').trim();
  // 2026-10-15 改：平台名恒拼进 base（NB/常规/橙子/无变体四路同口径）
  const p = sanitizeName(String(platform == null ? '' : platform));
  // 2026-11-14 v2（作者裁决1：策略名前缀=档名，如 `常规-抖小点众<书名>` / `NB-抖超超小点众<书名>`）：
  //   显式变体键（档名）非空且≠'NB' → 恒用它拼名（含 mode=nobid——原「nobid 强制 NB 前缀」只兜变体键空/恰为'NB'的旧路，
  //   A/C/客户机 NB（变体键='NB'）与无变体常规逐字节零变化）。
  const base = (v && v !== 'NB') ? `${sanitizeName(v)}${p}${b}`
    : ((mode === 'nobid' || v === 'NB') ? `NB${p}${b}` : `${sanitizeName(v || '常规')}${p}${b}`);
  const sfx = sanitizeName(String(suffix || '').trim());
  const full = sfx ? `${base}${sfx}` : base;
  return prefix ? `${prefix}${full}` : full;
};
// ── 2026-10-24 作者令（第二条）：**含 NB 变体的行，命名码整串最前面加 `NB` 两个字符** ──────
//   例：`【T向子龙-B我的婚礼-P点众-PF中短-E微小-FG639980310】` → `NB【T向子龙-B我的婚礼-P点众-PF中短-E微小-FG639980310】`
//   作者原话「有NB的就需要加，常规就不用加」→ 判据真源=变体表：关键词含 NB（`NB`、`NB+常规+橙子`）→ 加；
//   `常规+橙子` 与无关键词（旧口径单条常规）→ 不加，存量零扰动。
//   幂等：已带 `NB【` 前缀不重复加（防 L1 三条赋值路径二次套）。
//   影响面=台账/回包/飞书表的命名码；创量项目名（cl-run4 NAME_CODE）另按**本变体 mode** 定，
//   regular 变体会剥掉上游该前缀 → 橙子/常规策略的项目名不会被误标 NB。
// ── 2026-10-24 两链拆分（作者令「内部拆两条链」「两个任务·报表两行」「A/B 都拆」）────────
//   关键词同时含 NB 与 常规/橙子（即 `NB+常规+橙子`）→ 拆成两个任务：
//     `<taskId>-std` tag=`常规+橙子`（常规链：充值=常规、E段=原样）
//     `<taskId>-nb`  tag=`NB`       （NB 链：充值=抖汐-xzl、E段=抖超超小〔2026-11-05 改名，原抖汐作废〕）
//   单组关键词（`NB` 或 `常规+橙子`）→ 不拆，一书一任务（同现状）。
//   橙子跟随常规的链接（作者令）→ 橙子只在 std 任务里，不单独建链。
//   ⚠️ 2026-10-24 橙子冻结（三次改版）：std 链 tag 仍落 `常规+橙子`（拆分逻辑零改动），
//     但经 clVariants() 的 CL_VARIANTS_OFF 过滤后 std 实际只出「常规」1 条（橙子不建）。
export function splitChainBooks(books) {
  const out = [];
  for (const b of books) {
    // ⚠️ 用 normClTag（本文件真源），不是网关里的 normTag——早前误用会被 try 吞成空变体表、拆分静默失效
    let tag = String(b.tag == null ? '' : b.tag);
    let vs = [];
    // 2026-10-26：拆出的 std/nb 两条任务要**原样带上策略名前缀**（`ls:…` → `ls:常规+橙子` / `ls:NB`）
    let prefix = '';
    try { tag = normClTag(tag); prefix = splitClTag(tag).prefix; vs = clVariants(tag); } catch { vs = []; prefix = ''; }
    const hasNb = vs.some(v => v.k === 'NB');
    const hasStd = vs.some(v => v.k !== 'NB');
    const P = prefix ? `${prefix}:` : '';
    if (hasNb && hasStd) {
      out.push({ ...b, taskId: `${b.taskId}-std`, tag: `${P}常规+橙子`, _chain: 'std' });
      out.push({ ...b, taskId: `${b.taskId}-nb`, tag: `${P}NB`, _chain: 'nb' });
    } else {
      out.push({ ...b, tag, _chain: hasNb ? 'nb' : 'std' });
    }
  }
  return out;
}

export const withNbPrefix = (nc, tag) => {
  const s = String(nc == null ? '' : nc);
  if (!s || s.startsWith('NB【')) return s;
  return clVariants(tag).some(v => v.k === 'NB') ? `NB${s}` : s;
};

// ══ 2026-11-03 RCA（batch-20261103-0322-a/-b 两窗口同分钟撞 batchId → books 互覆/互抢）══
// 【书单意图锚 canonical sha】三处同口径真源，禁各处再抄一份：
//   ① runner/batch-runner.mjs --preflightSha 提交前比对（不等=fatal 不发网络请求）
//   ② runner/gateway.mjs /batch/preflight 落锚点 runner/tmp/gw-booksanchor-<batchId>.json
//   ③ runner/gateway.mjs /task/submit-batch 锚点比对（有锚不等=409 books-sha-mismatch；无锚=shaAnchor:null 放行）
// canonical = sha256(JSON.stringify(按 taskId 升序的 {taskId,bookName,l1,account,tier,tag}))
//   （2026-11-03 扩展：原 batch-runner 本地副本 {taskId,bookName,account,tag} 补入 l1+tier）
//   ⚠️ 比对两侧必须是「同一份 JSON 解析出来的对象」——JSON.parse 保键序，故 client/gateway 各自
//      parse 后再 stringify 结果一致；禁在任一侧做字段增删/归一（account/tag 用原值，不做 normAcc/normTag）
export function booksSha256(books) {
  const rows = (Array.isArray(books) ? books : []).map((b) => ({
    taskId: b?.taskId ?? null,
    bookName: b?.bookName ?? null,
    l1: b?.l1 ?? null,
    account: b?.account ?? null,
    tier: b?.tier ?? null,
    tag: b?.tag ?? null,
  })).sort((x, y) => String(x.taskId).localeCompare(String(y.taskId)));
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

// 【--preflightSha 裁决（R2 过渡档，作者 2026-11-03 拍板）】
//   忘传 = fail-open（warn 放行）；传了且不等 = fatal books-overwritten-since-preflight；
//   PREFLIGHT_SHA_STRICT=1（strict）时忘传或不等一律 fatal。**切硬（fail-closed 缺省）等作者明令**。
export const PREFLIGHT_SHA_FATAL_MISMATCH = 'books-overwritten-since-preflight';
export const PREFLIGHT_SHA_FATAL_STRICT_MISSING = 'preflight-sha-missing-strict';
export const PREFLIGHT_SHA_WARN_MISSING = 'preflight-sha-missing(fail-open)';
export function preflightShaDecision({ given, actual, strict = false } = {}) {
  if (given == null || given === '') {
    return strict
      ? { action: 'fatal', reason: PREFLIGHT_SHA_FATAL_STRICT_MISSING }
      : { action: 'warn', reason: PREFLIGHT_SHA_WARN_MISSING };
  }
  if (String(given) !== String(actual)) {
    return { action: 'fatal', reason: PREFLIGHT_SHA_FATAL_MISMATCH };
  }
  return { action: 'pass', reason: null };
}
