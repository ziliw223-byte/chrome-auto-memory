#!/usr/bin/env node
// 爆文找书跑手（2026-10-24 作者批「集成爆文检索·两步走」；2026-10-31 作者令「1」：爆文库已全 docx，增 docx→txt 转码）
// 用法: node runner/bw-find.mjs <书单文件> [--dry]
//   书单: 一行一本；空行/# 注释忽略；自动去引号与 .txt 尾（与爆文/findbook.ps1 输入口径一致）
//   --dry / BW_DRY=1 → 零写入：只检索出报表，不复制
// docx: 命中 .docx 源 → python3(zipfile+XML去标) 抽正文 → UTF-8 .txt 进 text/；.txt 源原样复制
// 算法: 复刻 findbook.ps1——归一化(保字母数字+小写) → 文件名子串命中才算找到 → 编辑距离/覆盖率相似度
//       → 按 (相似度↓, 名长↑, 名↑) 排序取 top1 → 复制进 text/
// 去重: 同名多作者码取排序第1只复制1份 | 批内同源去重 | text/ 已有同名 → 跳过记「已存在」（可重跑幂等）
// 未命中: 不复制，批末列 未命中清单+top5 建议（等作者补书）
// 退出码: 0 全命中；2 书单/参数错；3 爆文或text目录缺；7 有未命中（命中部分已复制，按红线停报）
// 纪律: 只读爆文源、只写 text/；不碰凭据/服务菜单；Windows 找书.bat/findbook.ps1 手动路原样保留
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { detectDesktop } from './l5-status.mjs'; // 2026-11-11 机器D/机器C 按客户机构架接入：桌面按机解析

// 爆文库/输出缺省在用户桌面，BW_DIR / BW_OUT 可覆盖（2026-11-11 非 win32 不再写死机器1 桌面）
const BW_DIR = process.env.BW_DIR || path.join(detectDesktop(), '爆文');
const OUT_DIR = process.env.BW_OUT || path.join(detectDesktop(), 'text');
const DRY = process.argv.includes('--dry') || process.env.BW_DRY === '1';
const LIST = process.argv[2];

if (!LIST) { console.error('用法: node runner/bw-find.mjs <书单文件> [--dry]'); process.exit(2); }
if (!fs.existsSync(BW_DIR) || !fs.statSync(BW_DIR).isDirectory()) { console.error(`爆文目录不存在: ${BW_DIR}`); process.exit(3); }
if (!fs.existsSync(OUT_DIR) || !fs.statSync(OUT_DIR).isDirectory()) { console.error(`输出目录不存在: ${OUT_DIR}`); process.exit(3); }
if (!fs.existsSync(LIST)) { console.error(`书单不存在: ${LIST}`); process.exit(2); }

// ── 书单解析 ──
const keywords = [];
for (const raw of fs.readFileSync(LIST, 'utf8').split(/\r?\n/)) {
  let k = raw.trim()
    .replace(/^["']+/, '')
    .replace(/["']+$/, '')
    .replace(/\.txt$/i, '');
  if (!k || k.startsWith('#')) continue;
  keywords.push(k);
}
if (!keywords.length) { console.error('书单为空（有效行 0 条）'); process.exit(2); }
console.error(`[bw-find] ${DRY ? 'DRY 零写入' : '实复制'}；书单 ${keywords.length} 本；爆文=${BW_DIR}；输出=${OUT_DIR}`);

// ── 索引爆文 txt/docx（递归，跳过 ~$ 临时件与输出目录；.doc 老格式无工具不索引）──
const allFiles = [];
let docSkip = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!p.startsWith(OUT_DIR)) walk(p); continue; }
    if (e.name.startsWith('~$')) continue;
    if (/\.docx$/i.test(e.name)) {
      allFiles.push({ name: e.name, base: e.name.replace(/\.docx$/i, ''), path: p, folder: path.basename(d), kind: 'docx' });
    } else if (/\.txt$/i.test(e.name)) {
      allFiles.push({ name: e.name, base: e.name.replace(/\.txt$/i, ''), path: p, folder: path.basename(d), kind: 'txt' });
    } else if (/\.doc$/i.test(e.name)) docSkip++;
  }
})(BW_DIR);
console.error(`[bw-find] 索引 txt/docx ${allFiles.length} 个（跳过 .doc ${docSkip} 个：老格式无解析工具）`);
if (!allFiles.length) { console.error('爆文目录内无有效 txt/docx'); process.exit(3); }

// ── 相似度（同 findbook.ps1：归一化 + 编辑距离/覆盖率）──
const normalize = s => String(s).replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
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
function similarity(kw, name) {
  const a = normalize(kw), b = normalize(name);
  if (!a.length && !b.length) return 100.0;
  const max = Math.max(a.length, b.length), min = Math.min(a.length, b.length);
  if (Math.abs(a.length - b.length) <= Math.max(5, a.length * 0.5)) {
    return Math.round((1 - levenshtein(a, b) / max) * 1000) / 10;
  }
  return Math.round((min / max) * 1000) / 10;
}
// 排序: 相似度↓ → txt 优先 → 名长↑ → 名↑（同 findbook；2026-10-31 补 kind 档）
const rank = (files, kw) => files
  .map(f => ({ ...f, score: similarity(kw, f.base) }))
  .sort((x, y) => y.score - x.score || (x.kind === 'txt' ? 0 : 1) - (y.kind === 'txt' ? 0 : 1) || x.base.length - y.base.length || x.name.localeCompare(y.name));

// ── docx→txt 抽正文（python3 stdlib：zip 解包 word/document.xml，段落/换行/制表还原，XML 标签剥除+实体反转义）──
import { execFileSync, spawnSync } from 'node:child_process';
const PY = process.env.BW_PYTHON || 'python3';
const PY_SRC = [
  'import sys,zipfile,re,html',
  'z=zipfile.ZipFile(sys.argv[1])',
  'x=z.read("word/document.xml").decode("utf-8","replace")',
  'x=re.sub(r"<w:tab[^>]*/>","\\t",x)',
  'x=re.sub(r"<w:br[^>]*/>","\\n",x)',
  'x=re.sub(r"</w:p>","\\n",x)',
  'x=re.sub(r"<[^>]+>","",x)',
  'sys.stdout.write(html.unescape(x))',
].join('\n');
function docxToTxt(src, dst) {
  if (process.platform === 'win32') {
    // win32（客户机分发适配 2026-11-10 实测坑「spawnSync python3 ENOENT」）：客户机无 python3 →
    // PowerShell(.NET ZipFile) 解包 + JS 剥标，与 PY_SRC 逐句同义（含单遍实体反转义，防 &amp;#NN; 二次解）
    const tmp = path.join(os.tmpdir(), `bw-docx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    const q = s => String(s).replace(/'/g, "''");
    const ex = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${q(src)}','${q(tmp)}')`], { encoding: 'utf8' });
    if (ex.status !== 0) throw new Error(`docx 解包失败: ${String(ex.stderr || ex.error || '').slice(0, 200)}`);
    let x = '';
    try { x = fs.readFileSync(path.join(tmp, 'word', 'document.xml'), 'utf8'); }
    finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ } }
    x = x.replace(/<w:tab[^>]*\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    const ent = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const text = x.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (m, c) => {
      if (ent[c] != null) return ent[c];
      return String.fromCodePoint(parseInt(c[1] === 'x' || c[1] === 'X' ? c.slice(2) : c.slice(1), c[1] === 'x' || c[1] === 'X' ? 16 : 10));
    }).replace(/\r\n/g, '\n');
    if (!text.trim()) throw new Error('docx 抽正文为空');
    fs.writeFileSync(dst, text, 'utf8');
    return;
  }
  const out = execFileSync(PY, ['-c', PY_SRC, src], { maxBuffer: 64 * 1024 * 1024 });
  const text = out.toString('utf8').replace(/\r\n/g, '\n');
  if (!text.trim()) throw new Error('docx 抽正文为空');
  fs.writeFileSync(dst, text, 'utf8');
}

// ── 主流程 ──
const copiedSrc = new Set();   // 批内同源去重
const results = [];
const unhit = [];
let copyCount = 0, dupCount = 0, existCount = 0;

for (const kw of keywords) {
  const hits = allFiles.filter(f => f.name.toLowerCase().includes(kw.toLowerCase()));
  if (!hits.length) {
    const tips = rank(allFiles, kw).slice(0, 5);
    unhit.push({ kw, tips });
    console.error(`  [未找到] ${kw}（是不是想找：${tips.map(t => `${t.base}(${t.score}%)`).join(' / ') || '无'}）`);
    results.push({ kw, status: 'unhit' });
    continue;
  }
  const ranked = rank(hits, kw);
  if (ranked.length > 1) {
    console.error(`  [提示] 「${kw}」命中 ${ranked.length} 个，前3: ${ranked.slice(0, 3).map(r => `${r.base}(${r.score}%)`).join(' | ')}`);
  }
  const top = ranked[0];
  if (copiedSrc.has(top.path)) {
    console.error(`  [批内去重] ${kw} → ${top.name}（同源已复制过，跳过）`);
    results.push({ kw, status: 'dup-source', file: top.name, score: top.score, folder: top.folder });
    dupCount++;
    continue;
  }
  const dstName = top.kind === 'docx' ? `${top.base}.txt` : top.name;
  const dst = path.join(OUT_DIR, dstName);
  if (fs.existsSync(dst)) {
    console.error(`  [已存在] ${kw} → ${dstName}（text/ 已有，跳过）`);
    results.push({ kw, status: 'exists', file: dstName, score: top.score, folder: top.folder });
    existCount++;
    copiedSrc.add(top.path);
    continue;
  }
  if (DRY) {
    console.error(`  [DRY] 将${top.kind === 'docx' ? '转码复制' : '复制'} ${dstName}（${top.score}%，来源[${top.folder}]）← ${kw}`);
    results.push({ kw, status: 'would-copy', file: dstName, score: top.score, folder: top.folder });
  } else if (top.kind === 'docx') {
    try {
      docxToTxt(top.path, dst);
      console.error(`  [完成·docx转txt] ${dstName}（${top.score}%，来源[${top.folder}]）← ${kw}`);
      results.push({ kw, status: 'copied-docx', file: dstName, score: top.score, folder: top.folder });
    } catch (e) {
      console.error(`  [转码失败] ${kw} → ${top.name}: ${e.message}`);
      results.push({ kw, status: 'convert-fail', file: top.name, score: top.score, folder: top.folder, error: String(e.message).slice(0, 200) });
      unhit.push({ kw, tips: [] });
      continue;
    }
  } else {
    fs.copyFileSync(top.path, dst);
    console.error(`  [完成] ${top.name}（${top.score}%，来源[${top.folder}]）← ${kw}`);
    results.push({ kw, status: 'copied', file: top.name, score: top.score, folder: top.folder });
  }
  copyCount++;
  copiedSrc.add(top.path);
}

// ── 报表 ──
const hitN = results.filter(r => r.status !== 'unhit').length;
console.error(`\n══ 找书报表 ${DRY ? '（DRY 零写入）' : ''} ══`);
console.error(`命中 ${hitN}/${keywords.length}（${DRY ? '将复制' : '已复制'} ${copyCount}，批内去重 ${dupCount}，已存在 ${existCount}）`);
if (unhit.length) {
  console.error(`── 未命中清单 ${unhit.length} 本（未复制，等作者补书）──`);
  for (const u of unhit) console.error(`  ✗ ${u.kw}`);
}
const summary = {
  runner: 'bw-find', dry: DRY, total: keywords.length, hit: hitN, unhit: unhit.length,
  copied: copyCount, dupSource: dupCount, exists: existCount,
  unhitList: unhit.map(u => u.kw), results,
};
console.log(JSON.stringify(summary));
if (unhit.length) { console.error('❌ 有未命中 → exit 7（红线：停报等作者补书）'); process.exit(7); }
process.exit(0);
