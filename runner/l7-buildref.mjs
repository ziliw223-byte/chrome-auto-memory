// runner/l7-buildref.mjs —— 字体反爬参考字形表构建器（2026-11-11；一次性 Mac 侧工具）
// 用法: node l7-buildref.mjs <参考字体.ttf> <字符集.txt> <输出.json>
// 字符集.txt：每行一个字符（或整行连续字符均可，脚本按码位展开）。
// 输出: { size, chars, ink[], bits[] }——l7-fontdec.mjs decodeFont 直接可读。
import fs from 'node:fs';
import { parseTTF, glyphContours, rasterGlyph, buildRef, REF_SIZE } from './l7-fontdec.mjs';

const [fontPath, charsetPath, outPath] = process.argv.slice(2);
if (!fontPath || !charsetPath || !outPath) { console.error('用法: node l7-buildref.mjs <font.ttf> <chars.txt> <out.json>'); process.exit(2); }

const font = parseTTF(fs.readFileSync(fontPath));
if (!font) { console.error('字体解析失败（需 TrueType，CFF/OTF 不支持）'); process.exit(1); }
console.log(`字体: upem=${font.upem} glyphs=${font.numGlyphs} cmap=${font.cmap.size}`);

const chars = [...new Set([...fs.readFileSync(charsetPath, 'utf8').replace(/\s+/g, '')])];
console.log(`字符集: ${chars.length}`);

const packed = { size: REF_SIZE, chars: '', ink: [], bits: [] };
let miss = 0;
for (const ch of chars) {
  const gid = font.cmap.get(ch.codePointAt(0));
  if (!gid) { miss++; continue; }
  const r = rasterGlyph(glyphContours(font, gid), REF_SIZE, font.upem);
  if (!r.ink) { miss++; continue; }
  packed.chars += ch;
  packed.ink.push(r.ink);
  packed.bits.push(r.bits.toString('base64'));
}
fs.writeFileSync(outPath, JSON.stringify(packed));
console.log(`参考表: ${packed.chars.length} 字（缺 ${miss}） → ${outPath} (${(fs.statSync(outPath).size / 1e6).toFixed(2)}MB)`);
