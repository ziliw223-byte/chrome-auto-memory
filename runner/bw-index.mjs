// runner/bw-index.mjs —— 爆文库索引 + 相似度检索（2026-11-06 作者拍板「输入自动检索」）
//   数据源=爆文目录递归 walk（txt/docx，跳过 ~$ 临时件与 .doc 老格式）；纯只读零写入。
//   算法与 bw-find.mjs 同源（归一化+编辑距离相似度，2026-11-06 作者拍板「复制独立、不动既有跑手」）；
//   若两处算法将来需修订，须同步改 bw-find.mjs 与本文件（注释互指同源）。
// 用法: import { buildIndex, query, similarity } from './bw-index.mjs'
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { detectDesktop } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面按机解析

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 爆文库缺省在用户桌面（BW_DIR 可覆盖）；2026-11-11 非 win32 不再写死机器1 桌面
export const BW_DIR = process.env.BW_DIR || path.join(detectDesktop(), '爆文');
export const BW_INDEX_CACHE = process.env.BW_INDEX_CACHE || path.join(HERE, 'tmp', 'bw-index.json');

// ── 全量索引（实测 11704 文件 <1s）──
export function buildIndex(root = BW_DIR) {
  const files = [];
  let docSkip = 0;
  (function walk(d) {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (e.name.startsWith('~$')) continue;
      if (/\.docx$/i.test(e.name)) files.push({ name: e.name, base: e.name.replace(/\.docx$/i, ''), path: p, folder: path.basename(d), kind: 'docx' });
      else if (/\.txt$/i.test(e.name)) files.push({ name: e.name, base: e.name.replace(/\.txt$/i, ''), path: p, folder: path.basename(d), kind: 'txt' });
      else if (/\.doc$/i.test(e.name)) docSkip++;
    }
  })(root);
  return { files, docSkip, built_at: new Date().toISOString() };
}

// ── 磁盘缓存（启动先用缓存秒开，后台重建后原子替换） ──
export function loadCache() {
  try {
    const j = JSON.parse(fs.readFileSync(BW_INDEX_CACHE, 'utf8'));
    if (Array.isArray(j?.files) && j.files.length) return j;
  } catch { /* 无缓存/坏缓存 */ }
  return null;
}
export function saveCache(idx) {
  try {
    fs.mkdirSync(path.dirname(BW_INDEX_CACHE), { recursive: true });
    const tmp = BW_INDEX_CACHE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(idx));
    fs.renameSync(tmp, BW_INDEX_CACHE);
    return true;
  } catch { return false; }
}

// ── 相似度（同 bw-find.mjs：归一化 + 编辑距离/覆盖率） ──
export const normalize = s => String(s).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
function levenshtein(a, b) {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}
export function similarity(kw, name) {
  const a = normalize(kw), b = normalize(name);
  if (!a.length && !b.length) return 100.0;
  const max = Math.max(a.length, b.length), min = Math.min(a.length, b.length);
  if (Math.abs(a.length - b.length) <= Math.max(5, a.length * 0.5)) {
    return Math.round((1 - levenshtein(a, b) / max) * 1000) / 10;
  }
  return Math.round((min / max) * 1000) / 10;
}

// ── 检索：子串命中才算找到（同 bw-find 口径，2026-11-06 修正：不回退全库防噪声 top1），
//    多命中按（相似度↓, txt优先, 名长↑, 名↑）排序；0 命中返回 [] = 前端「无匹配」、回车无效 ──
export function query(idx, q, limit = 3) {
  const kw = String(q || '').trim();
  if (!kw || !idx?.files?.length) return [];
  const kwl = kw.toLowerCase();
  const hits = idx.files.filter(f => f.name.toLowerCase().includes(kwl));
  return hits
    .map(f => ({ name: f.name, base: f.base, path: f.path, folder: f.folder, kind: f.kind, score: similarity(kw, f.base) }))
    .sort((x, y) => y.score - x.score || (x.kind === 'txt' ? 0 : 1) - (y.kind === 'txt' ? 0 : 1) || x.base.length - y.base.length || x.name.localeCompare(y.name))
    .slice(0, Math.max(1, Math.min(10, limit)));
}
