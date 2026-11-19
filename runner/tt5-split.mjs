#!/usr/bin/env node
// tt5-split.mjs —— 第五阶段·txt 均分 + 尾空格归一（2026-10-31 作者批「优化路径」D案）
// 用法: node runner/tt5-split.mjs <txt目录> [--dry] [--parts N]
//   ① 根层 *.txt 文件名首尾空白归一（原地 rename；目标已存在=冲突列出不动，禁覆盖）
//   ② 均分复制到 <txt目录>/_A（及 _B…第 N 组）；缺省 --parts 2（零回归）；2026-11-10 方案2 作者拍板 3 组 → --parts 3
//      各组已有 txt → 退出码 2（上批残留，主代理先处置）
// 契约: stdout 单行 JSON（parts 组计数 + 兼容 a/b）；日志全 stderr。纯数据目录操作，零平台写入
// 退出码: 0 成功/干跑；2 用法错或副本目录残留；6 无可分文件
import { readdirSync, existsSync, statSync, renameSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [DIR_ARG, ...REST] = process.argv.slice(2);
const DRY = REST.includes('--dry');
const pi = REST.indexOf('--parts');
const PARTS = pi >= 0 ? parseInt(REST[pi + 1], 10) : 2;            // 方案2：3 组贯穿（缺省 2 零回归）
if (!Number.isInteger(PARTS) || PARTS < 2 || PARTS > 9) { console.error(`--parts 须 2-9（实得 ${REST[pi + 1]}）`); process.exit(2); }
if (!DIR_ARG) { console.error('用法: node runner/tt5-split.mjs <txt目录> [--dry]'); process.exit(2); }
const DIR = resolve(DIR_ARG);
const log = (...a) => console.error('[tt5-split]', ...a);
if (!existsSync(DIR) || !statSync(DIR).isDirectory()) { log(`txt目录不存在: ${DIR}`); process.exit(2); }

// 副本残留检查（_A/_B/…第N组 内已有 txt 视为上批残留）
const GROUP_LETTERS = Array.from({ length: PARTS }, (_, i) => String.fromCharCode(65 + i));   // A/B/C…
const halves = GROUP_LETTERS.map(h => join(DIR, `_${h}`));
const residue = halves.filter(d => existsSync(d) && readdirSync(d).some(f => /\.txt$/i.test(f)));
if (residue.length) { log(`副本目录残留 txt: ${JSON.stringify(residue)}（上批未清，主代理先处置）`); process.exit(2); }

// ① 尾空格归一
const files = readdirSync(DIR).filter(f => /\.txt$/i.test(f));
const renamed = []; const conflicts = [];
for (const f of files) {
  const ext = f.match(/\.txt$/i)?.[0] || '.txt';
  const t = f.slice(0, -ext.length).trim() + ext; // 主名首尾空白归一（含「X .txt」扩展名前空格）
  if (t === f) continue;
  const to = join(DIR, t);
  if (existsSync(to)) { conflicts.push({ from: f, to: t, why: '目标已存在' }); continue; }
  if (!DRY) renameSync(join(DIR, f), to);
  renamed.push({ from: f, to: t });
}
if (renamed.length) log(`${DRY ? '[dry] 将归一' : '已归一'} ${renamed.length} 个文件名`);
if (conflicts.length) log(`冲突未动: ${JSON.stringify(conflicts)}`);

// ② 均分复制
const stemOf = f => { const ext = f.match(/\.txt$/i)?.[0] || '.txt'; return f.slice(0, -ext.length).trim() + ext; };
const after = (readdirSync(DIR).filter(f => /\.txt$/i.test(f)).map(stemOf)).sort((a, b) => a.localeCompare(b, 'zh'));
if (!after.length) { log('无可分文件'); console.log(JSON.stringify({ ok: false, reason: 'NO_TXT', renamed, conflicts })); process.exit(6); }
// 等分 PARTS 组（前 rem 组各多 1 本；n≥parts 时无空组；n<parts 时空组仅出现在末尾，books 白名单仍全集）
const base = Math.floor(after.length / PARTS), rem = after.length % PARTS;
const chunks = []; let off = 0;
for (let i = 0; i < PARTS; i++) { const len = base + (i < rem ? 1 : 0); chunks.push(after.slice(off, off + len)); off += len; }
if (!DRY) chunks.forEach((chunk, i) => { mkdirSync(halves[i], { recursive: true }); for (const f of chunk) copyFileSync(join(DIR, f), join(halves[i], f)); });
const cnt = Object.fromEntries(GROUP_LETTERS.map((h, i) => [h, chunks[i].length]));
log(`${DRY ? '[dry] 将均分' : '已均分'} ${PARTS} 组: ${GROUP_LETTERS.map(h => `${h}=${cnt[h]}`).join(' ')}（副本 ${DRY ? '不落盘' : halves.join(' / ')}）`);
const out = { ok: true, dry: DRY, renamed, conflicts, parts: cnt, books: after.length };
if (PARTS === 2) { out.a = cnt.A; out.b = cnt.B; }                 // 兼容旧契约（a/b 字段）
console.log(JSON.stringify(out));
process.exit(0);
