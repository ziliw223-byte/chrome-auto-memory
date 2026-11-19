// runner/tt-free-lib.mjs —— L5 平台免费内容 · 纯函数库（词表 + 正文处理 + 文件名规则）
// 2026-11-11 作者批「L5 多加一块操作面板·平台免费内容·走 API」；设计=docs/superpowers/specs/2026-11-11-L5平台免费内容面板-design.md
// 真源=ttclip bundle chunk-28b79ddc 静态解码（零猜）：
//   词表   = 模块 "83ce"（./views/createdVideo/utils/assetTree）ASSETS/export
//   正文   = 模块 9594（FreeCreatedTxt）loadBookText → _(e) 归一 + k()/w() 截断
//   文件名 = 模块 9594 makeFileName：[userName, book_name, yymmdd, bookCategory].filter(Boolean).join("-") + ".txt"
// 纪律：本文件纯函数、零 IO、零平台调用；改动须与 bundle 解码对照并更新本头注。

// ── 平台枚举（bundle 模块 9594 硬编码 d=[…]；id 是 platform_book_list/platform_book_Chapter_content 的 platform 参数）──
export const FREE_PLATFORMS = [
  { id: 'qimao', name: '七猫' },
  { id: 'dianzhong', name: '点众' },
  { id: 'jiuzhou', name: '九州' },
  { id: 'fanqie', name: '番茄' },
];

// ── ASSETS 树（bundle "83ce"：music=c() 生成 / backImage=r([频道,时代,情绪]) / backVideo=r([[男频,女频,通用]])) ──
const CHANNELS = ['男频', '女频'];
const ERAS = ['现代', '年代', '古代'];
const MUSIC_EMOTIONS = ['虐', '爽', '虐爽'];          // 音乐情绪 3 档
const STYLES = { 爽: ['悬疑紧张', '轻松活泼'] };       // 仅「爽」有第 4 级氛围
const IMAGE_EMOTIONS = ['虐', '爽'];                  // 背景图情绪 2 档（无虐爽——tt-labels 同口径）

// 音乐完整路径（叶子=选满才 append 的 label）：3级(虐/虐爽) + 4级(爽→氛围) → 6×4 = 24 条
export const FREE_MUSIC_PRESETS = (() => {
  const out = [];
  for (const ch of CHANNELS) for (const era of ERAS) for (const em of MUSIC_EMOTIONS) {
    if (STYLES[em]) for (const st of STYLES[em]) out.push([ch, era, em, st]);
    else out.push([ch, era, em]);
  }
  return out;
})();

// 滚屏背景图完整路径：2级情绪 → 6×2 = 12 条
export const FREE_IMAGE_PRESETS = (() => {
  const out = [];
  for (const ch of CHANNELS) for (const era of ERAS) for (const em of IMAGE_EMOTIONS) out.push([ch, era, em]);
  return out;
})();

// 解压切片（bundle backVideo 树=[男频,女频,通用]；作者令恒「通用」）
export const FREE_BACK_VIDEO = '通用';

// 预设路径校验（面板/跑手共用；path=数组段 或 逗号串）
export const isMusicPreset = p => FREE_MUSIC_PRESETS.some(a => a.join(',') === normPath(p));
export const isImagePreset = p => FREE_IMAGE_PRESETS.some(a => a.join(',') === normPath(p));
function normPath(p) { return Array.isArray(p) ? p.filter(Boolean).join(',') : String(p || '').split(',').map(s => s.trim()).filter(Boolean).join(','); }
export const musicPath = normPath;
export const imagePath = normPath;

// ── 文件名规则（bundle 9594 makeFileName；yymmdd=2位年+月+日，category=book_label 等 [,，]→-）──
// 例：userName=子龙 book=花落长安 day=2026-11-11 label=女频 → 「子龙-花落长安-261111-女频.txt」
// 2026-11-14 作者令根治 exit2（书名含 Win32 非法字符 → 落盘 ENOENT 定格，3 本实锤带半角双引号）：
//   与 bundle 唯一偏离（bundle 只在浏览器下载、不落 Win 盘）——出盘前把非法字符换 -、清尾部点。
//   已扫全台账：含非法字符的书无一曾成功提交（全为 exit2、未进到建任务），改名不产生重复任务。
const WIN_BAD = /[<>:"/|?*]/g;   // Win32 非法字符：双引号及 < > : / | ? *
const fsSafe = s => String(s || '').trim().split('\\').join('-').replace(WIN_BAD, '-').replace(/[.]+$/, '');
export function makeFileName(userName, bookName, date, bookLabel) {
  const d = date || new Date();
  const p2 = n => String(n).padStart(2, '0');
  const yymmdd = `${String(d.getFullYear()).slice(2)}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  const category = fsSafe(String(bookLabel || '').replace(/[,，]/g, '-'));     // bundle bookCategory()
  return [fsSafe(userName), fsSafe(bookName), yymmdd, category].filter(Boolean).join('-') + '.txt';
}

// ── 正文归一 + 截断（bundle 9594 逐字节移植；常量 p=5e3 m=6e3 f=7e3 g=断句符）──
const P = 5000, M = 6000, F = 7000, SENT = '。！？!?…；;';
const toChars = e => Array.from(e);                                   // T
// b：逐行 trim、滤空、段间空行 \n\n
const joinParas = e => String(e || '').replace(/\r\n?/g, '\n').split('\n').map(s => s.trim()).filter(Boolean).join('\n\n');
// _：响应归一成章数组
export function normChapters(e) {
  if (!e) return [];
  if (typeof e === 'string') return [e];
  if (Array.isArray(e)) return e;
  if (Array.isArray(e.list)) return e.list;
  if (Array.isArray(e.chapters)) return e.chapters;
  return [e.content || e.chapter_content || e.text || ''];
}
const chapText = e => (typeof e === 'string' ? e : ((e || {}).content || (e || {}).chapter_content || (e || {}).text || ''));
// y：截到句读
function trimSent(s) { const a = toChars(s); for (let i = a.length - 1; i >= 0; i--) if (SENT.includes(a[i])) return a.slice(0, i + 1).join(''); return s; }
// C：截到 t 字 + 句读边界
function cutSent(s, t) { const a = toChars(s); if (a.length <= t) return s; const head = a.slice(0, Math.max(0, t)); for (let i = head.length - 1; i > 0; i--) if (SENT.includes(head[i])) return head.slice(0, i + 1).join(''); return head.join(''); }

// k：非番茄——累计 >5000 停；总 ≤6000 全给；否则末章按剩余额度（≤7000）句读截断
function packChapters(chs) {
  const arr = chs.map(c => joinParas(chapText(c))).filter(Boolean);
  if (!arr.length) return { text: '', truncated: false };
  let acc = 0, idx = 0;
  for (let d = 0; d < arr.length; d++) { acc += toChars(arr[d]).length; idx = d; if (acc > P) break; }
  const used = arr.slice(0, idx + 1), last = arr[idx], rest = acc - toChars(last).length;
  if (acc <= M) return { text: used.join('\n\n'), truncated: idx < arr.length - 1 };
  if (rest > P && rest < F) return { text: used.slice(0, -1).join('\n\n'), truncated: true };
  const room = F - rest, cut = cutSent(last, room);
  return { text: used.slice(0, -1).concat(cut).filter(Boolean).join('\n\n'), truncated: true };
}

// w：番茄——按 word_count 的 40% 取字（≤7000），句读边界截断
function packFanqie(chs, wordCount) {
  const joined = chs.map(c => joinParas(chapText(c))).filter(Boolean).join('\n\n');
  if (!joined) return { text: '', truncated: false };
  const all = toChars(joined), total = Number(wordCount) || all.length;
  const want = Math.floor(0.4 * total);
  if (want <= F) { const n = Math.min(want, all.length); const t = n < all.length ? cutSent(joined, n) : trimSent(joined); return { text: t, truncated: toChars(t).length < all.length }; }
  const t = cutSent(joined, F); return { text: t, truncated: toChars(t).length < all.length };
}

/**
 * 平台正文 → 提交用 txt 文本（bundle loadBookText 语义）
 * @param {any} resp platform_book_Chapter_content 的 data
 * @param {string} platformId fanqie 走 40% 字数截断，其余走 k()
 * @param {number} [wordCount] 番茄用（curBook.word_count）
 * @returns {{text:string, truncated:boolean}}
 */
export function buildBookText(resp, platformId, wordCount) {
  const chs = normChapters(resp);
  return platformId === 'fanqie' ? packFanqie(chs, wordCount) : packChapters(chs);
}
