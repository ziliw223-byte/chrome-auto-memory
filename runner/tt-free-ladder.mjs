// tt-free-ladder.mjs —— L5 free 搜书「变体前缀阶梯」纯函数模块（2026-11-14 作者令「根治人工有书跑手找不到」）
// 背景（零写入探针实锤）：platform_book_list 的 book_name=服务端前缀匹配——整名前缀查得到截断名，
//   但①书名变体（库里名与书单名差 1~3 字符：定/订、的插入、全半角）②书单乱码（源文件带 U+FFFD �）
//   整名查询永远 0 命中 → 现跑手 die(5) 假「无此书」。
// 兜底策略：整名失败后按由长到短的书名前缀逐档查；服务端返回行全以该前缀开头，
//   去重后恰好 1 个不同书名且 startsWith(前缀) 且编辑距离≤3 → 判变体命中取该行（同「同名多本取第一本」口径）；
//   多候选 / 距离超限 / 不以前缀开头 → 一律 null 不猜，照旧走 die(5) 诊断。
// 零 IO、零网络、零平台依赖：只喂字符串/行数组，自检 runner/tmp/tt-free-ladder-selftest.mjs。
const FFFD = '�';

// 前缀查询数组（由长到短、去重、去全名、去空串）：
//   含 � 且位置≥6（1-based；即 0-based 下标≥5，够长才截）→ 先加乱码截断前缀（查询串干净段才可能命中库里的干净名）；
//   再按长度档 12/10/8/6 依次加（book 长度 ≥14/12/10/8 才加，防短名瞎猜——短名 queries 为空=不兜底）。
export function ladderQueries(book) {
  const b = String(book ?? '').trim();
  if (!b) return [];
  const out = [];
  const add = (s) => {
    const t = String(s ?? '').trim();
    if (t && t !== b && !out.includes(t)) out.push(t);
  };
  const fffd = b.indexOf(FFFD);
  if (fffd >= 0 && fffd + 1 >= 6) add(b.slice(0, fffd));   // 1-based 位置≥6（0-based 下标≥5）
  if (b.length >= 14) add(b.slice(0, 12));
  if (b.length >= 12) add(b.slice(0, 10));
  if (b.length >= 10) add(b.slice(0, 8));
  if (b.length >= 8) add(b.slice(0, 6));
  return out;
}

// 标准编辑距离（行数滚动数组；入参先 .trim()，防首尾空白误判距离）
export function levenshtein(a, b) {
  const s = String(a ?? '').trim(), t = String(b ?? '').trim();
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length];
}

// 变体候选裁决（四条缺一不可，任何一条不过= null 不猜）：
//   1) rows 空 → null；2) 去重后 book_name（trim 后）恰好 1 个 → 否则 null（多候选不猜）；
//   3) 该名 startsWith(pfx)（pfx=本次查询用的前缀）→ 否则 null；4) 编辑距离≤3 → 返回该行对象，否则 null。
export function pickVariant(rows, book, pfx) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const b = String(book ?? '').trim();
  const p = String(pfx ?? '').trim();
  if (!b || !p) return null;
  let cand = null;
  const seen = new Set();
  for (const r of rows) {
    const n = r && r.book_name != null ? String(r.book_name).trim() : '';
    if (!n || seen.has(n)) continue;
    seen.add(n);
    if (cand === null) cand = n; else return null;   // 去重后 >1 个不同书名 → 多候选不猜
  }
  if (cand === null) return null;                    // 全是空名行
  if (!cand.startsWith(p)) return null;
  if (levenshtein(cand, b) > 3) return null;
  return rows.find(r => r && String(r.book_name ?? '').trim() === cand) || null;
}
