// runner/l7-fontdec.mjs —— 字体反爬解码器（2026-11-11 立项；知乎盐选乱字根治）
// 原理：混淆字体把「调包字码位→真实字形轮廓」塞进子集字体（字形名被重命名成调包字，名字路已证无效）。
//   字形轮廓是基础字体（思源黑体）的真实拷贝 → 把每个字形光栅化成位图，与参考字形表逐字 IoU 比对，
//   最优命中即还原「调包字→原字」。纯离线、纯函数、零依赖（node 内置 Buffer 解析 TTF）。
// 真源：参考表 runner/assets/l7-fontref.json（由 l7-buildref.mjs 从 Noto Sans SC 生成，同源设计）。
// 校准：l7-zh.ttf 真字体 80 已知字形（名字即原字）回归验证 + 合成乱字置换测试（runner/tmp/）。

const SUP = 3;          // 光栅化超采样倍数
export const REF_SIZE = 48;   // 参考位图边长（1bpp 打包）

// ── TTF 解析 ──────────────────────────────────────────────
export function parseTTF(buf) {
  if (buf.length < 12 || buf.readUInt32BE(0) !== 0x00010000) return null;   // 只认 TrueType（CFF 拒）
  const n = buf.readUInt16BE(4);
  const tabs = {};
  for (let i = 0; i < n; i++) {
    const off = 12 + 16 * i;
    tabs[buf.toString('ascii', off, off + 4)] = { o: buf.readUInt32BE(off + 8), l: buf.readUInt32BE(off + 12) };
  }
  for (const t of ['head', 'maxp', 'loca', 'glyf', 'cmap']) if (!tabs[t]) return null;
  const upem = buf.readUInt16BE(tabs.head.o + 18);
  const locFmt = buf.readInt16BE(tabs.head.o + 50);
  const numGlyphs = buf.readUInt16BE(tabs.maxp.o + 4);
  const loca = [];
  for (let i = 0; i <= numGlyphs; i++) {
    loca.push(locFmt === 0 ? buf.readUInt16BE(tabs.loca.o + 2 * i) * 2 : buf.readUInt32BE(tabs.loca.o + 4 * i));
  }
  // cmap：优先 (3,10) fmt12 → (3,1) fmt4 → (0,*) 任意
  const co = tabs.cmap.o;
  const ntab = buf.readUInt16BE(co + 2);
  let best = null, bestScore = -1;
  for (let i = 0; i < ntab; i++) {
    const pid = buf.readUInt16BE(co + 4 + 8 * i), eid = buf.readUInt16BE(co + 6 + 8 * i);
    const off = buf.readUInt32BE(co + 8 + 8 * i);
    const fmt = buf.readUInt16BE(co + off);
    let score = -1;
    if (pid === 3 && eid === 10 && fmt === 12) score = 3;
    else if (pid === 3 && eid === 1 && fmt === 4) score = 2;
    else if (fmt === 4 || fmt === 12) score = 1;
    if (score > bestScore) { bestScore = score; best = { fmt, off: co + off }; }
  }
  if (!best) return null;
  const cmap = new Map();
  if (best.fmt === 4) {
    const sub = best.off;
    const segX2 = buf.readUInt16BE(sub + 6), seg = segX2 / 2;
    const ends = [], starts = [], deltas = [], ros = [];
    for (let i = 0; i < seg; i++) ends.push(buf.readUInt16BE(sub + 14 + 2 * i));
    for (let i = 0; i < seg; i++) starts.push(buf.readUInt16BE(sub + 16 + segX2 + 2 * i));
    for (let i = 0; i < seg; i++) deltas.push(buf.readInt16BE(sub + 16 + 2 * segX2 + 2 * i));
    const rob = sub + 16 + 3 * segX2;
    for (let i = 0; i < seg; i++) ros.push(buf.readUInt16BE(rob + 2 * i));
    for (let i = 0; i < seg; i++) {
      if (starts[i] === 0xFFFF) continue;
      for (let cp = starts[i]; cp <= ends[i] && cp < 0x10000; cp++) {
        let g;
        if (ros[i] === 0) g = (cp + deltas[i]) & 0xFFFF;
        else {
          const addr = rob + 2 * i + ros[i] + 2 * (cp - starts[i]);
          if (addr + 2 > buf.length) continue;
          g = buf.readUInt16BE(addr);
          if (g) g = (g + deltas[i]) & 0xFFFF;
        }
        if (g && g < numGlyphs) cmap.set(cp, g);
      }
    }
  } else {
    const sub = best.off;
    const ng = buf.readUInt32BE(sub + 12);
    for (let i = 0; i < ng; i++) {
      const s = buf.readUInt32BE(sub + 16 + 12 * i), e = buf.readUInt32BE(sub + 20 + 12 * i), g = buf.readUInt32BE(sub + 24 + 12 * i);
      for (let cp = s; cp <= e && cp < 0x110000; cp++) cmap.set(cp, g + (cp - s));
    }
  }
  return { buf, upem, numGlyphs, loca, glyfOff: tabs.glyf.o, cmap };
}

// ── 字形轮廓 → 扁平多边形（字体单位）────────────────────────
export function glyphContours(font, gid) {
  const { buf, loca, glyfOff } = font;
  const start = loca[gid], end = loca[gid + 1];
  if (start >= end) return [];
  const p = glyfOff + start;
  const nc = buf.readInt16BE(p);
  if (nc >= 0) return simpleGlyph(buf, p, nc);
  return compositeGlyph(font, p);
}
function simpleGlyph(buf, p, nc) {
  const endPts = [];
  for (let i = 0; i < nc; i++) endPts.push(buf.readUInt16BE(p + 10 + 2 * i));
  const nPts = nc ? endPts[nc - 1] + 1 : 0;
  let q = p + 10 + 2 * nc;
  const instrLen = buf.readUInt16BE(q); q += 2 + instrLen;
  const flags = [];
  while (flags.length < nPts) {
    const f = buf[q++];
    flags.push(f);
    if (f & 8) { let r = buf[q++]; while (r-- > 0) flags.push(f); }
  }
  const xs = [], ys = [];
  let x = 0, y = 0;
  for (let i = 0; i < nPts; i++) {
    const f = flags[i];
    if (f & 2) { const d = buf[q++]; x += (f & 16) ? d : -d; }
    else if (!(f & 16)) x += buf.readInt16BE(q), q += 2;
    xs.push(x);
  }
  for (let i = 0; i < nPts; i++) {
    const f = flags[i];
    if (f & 4) { const d = buf[q++]; y += (f & 32) ? d : -d; }
    else if (!(f & 32)) y += buf.readInt16BE(q), q += 2;
    ys.push(y);
  }
  const contours = [];
  let s = 0;
  for (let ci = 0; ci < nc; ci++) {
    const e = endPts[ci];
    const pts = [];
    for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) });
    contours.push(flattenQuad(pts));
    s = e + 1;
  }
  return contours;
}
function compositeGlyph(font, p) {
  const { buf } = font;
  const out = [];
  let q = p + 10;
  for (;;) {
    const flags = buf.readUInt16BE(q), gidx = buf.readUInt16BE(q + 2); q += 4;
    let dx = 0, dy = 0;
    if (flags & 1) { // ARG_1_AND_2_ARE_WORDS
      if (flags & 2) { dx = buf.readInt16BE(q); dy = buf.readInt16BE(q + 2); }
      q += 4;
    } else {
      if (flags & 2) { dx = buf.readInt8(q); dy = buf.readInt8(q + 1); }
      q += 2;
    }
    let a = 1, b = 0, c = 0, d = 1;
    if (flags & 8) { a = d = f2dot14(buf.readUInt16BE(q)); q += 2; }
    else if (flags & 0x40) { a = f2dot14(buf.readUInt16BE(q)); d = f2dot14(buf.readUInt16BE(q + 2)); q += 4; }
    else if (flags & 0x80) {
      a = f2dot14(buf.readUInt16BE(q)); b = f2dot14(buf.readUInt16BE(q + 2));
      c = f2dot14(buf.readUInt16BE(q + 4)); d = f2dot14(buf.readUInt16BE(q + 6)); q += 8;
    }
    for (const cont of glyphContours(font, gidx)) {
      out.push(cont.map(pt => ({ x: a * pt.x + c * pt.y + dx, y: b * pt.x + d * pt.y + dy })));
    }
    if (!(flags & 0x20)) break; // MORE_COMPONENTS
  }
  return out;
}
const f2dot14 = v => (v > 0x7FFF ? v - 0x10000 : v) / 16384;

// TrueType 二次贝塞尔 → 折线（含隐含中点）
function flattenQuad(pts) {
  const n = pts.length;
  if (!n) return [];
  const out = [];
  const get = i => pts[(i + n) % n];
  // 找起点：首个 on-curve 点；全 off 则取首两点中点
  let startIdx = pts.findIndex(pt => pt.on);
  let sx, sy;
  if (startIdx < 0) { const a = get(0), b = get(1); sx = (a.x + b.x) / 2; sy = (a.y + b.y) / 2; startIdx = 0; }
  else { sx = get(startIdx).x; sy = get(startIdx).y; }
  out.push({ x: sx, y: sy });
  let cx = sx, cy = sy;
  for (let k = 1; k <= n; k++) {
    const cur = get(startIdx + k);
    const next = get(startIdx + k + 1);
    if (cur.on) { out.push({ x: cur.x, y: cur.y }); cx = cur.x; cy = cur.y; continue; }
    // 二次贝塞尔 cx,cur,next(或隐含中点)
    let ex, ey;
    if (next.on) { ex = next.x; ey = next.y; }
    else { ex = (cur.x + next.x) / 2; ey = (cur.y + next.y) / 2; }
    for (let t = 1; t < 6; t++) {
      const u = t / 6, v = 1 - u;
      out.push({ x: v * v * cx + 2 * v * u * cur.x + u * u * ex, y: v * v * cy + 2 * v * u * cur.y + u * u * ey });
    }
    out.push({ x: ex, y: ey });
    cx = ex; cy = ey;
  }
  return out;
}

// ── 光栅化（em 字框对齐 + 非零填充，1bpp 位图）────────────────
// 对齐方式（2026-11-11 校准教训）：必须按 em 字框（基线+upem 固定窗口）而非 bbox——bbox 对齐会把
// 「大/太/犬/天」这类只差一小笔的字归一到同一位置，IoU 无法区分；em 对齐保留笔画在字框内的绝对位置。
export function rasterGlyph(contours, size, upem = 1000) {
  if (!contours.length) return { bits: Buffer.alloc((size * size + 7) >> 3), ink: 0 };
  const W = size * SUP, H = size * SUP;
  // 固定窗口：x ∈ [-0.06, 1.06] upem；y ∈ [-0.30, 1.10] upem（容纳多数汉字+标点，两字体同一窗口）
  const x0 = -0.06 * upem, x1 = 1.06 * upem, y0 = -0.30 * upem, y1 = 1.10 * upem;
  const sx = W / (x1 - x0), sy = H / (y1 - y0);
  const grid = new Uint8Array(W * H);
  for (const c of contours) {
    const poly = c.map(pt => ({ x: (pt.x - x0) * sx, y: (y1 - pt.y) * sy }));   // y 轴翻转
    fillNonZero(grid, W, H, poly);
  }
  // 降采样到 size×size（≥1 命中即 1）
  const bits = Buffer.alloc((size * size + 7) >> 3);
  let ink = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hit = 0;
      for (let dy = 0; dy < SUP && !hit; dy++) for (let dx = 0; dx < SUP; dx++) {
        if (grid[(y * SUP + dy) * W + x * SUP + dx]) { hit = 1; break; }
      }
      if (hit) {
        bits[(y * size + x) >> 3] |= 0x80 >> ((y * size + x) & 7);
        ink++;
      }
    }
  }
  return { bits, ink };
}
function fillNonZero(grid, W, H, poly) {
  for (let row = 0; row < H; row++) {
    const yc = row + 0.5;
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
        xs.push({ x: a.x + (yc - a.y) / (b.y - a.y) * (b.x - a.x), d: b.y > a.y ? 1 : -1 });
      }
    }
    if (!xs.length) continue;
    xs.sort((p, q) => p.x - q.x);
    let wind = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      wind += xs[i].d;
      if (wind !== 0) {
        const xa = Math.max(0, Math.ceil(xs[i].x - 0.5)), xb = Math.min(W - 1, Math.floor(xs[i + 1].x - 0.5));
        for (let xg = xa; xg <= xb; xg++) grid[row * W + xg] = 1;
      }
    }
  }
}

// ── 位图 IoU ─────────────────────────────────────────────
export function iou(a, b, size) {
  let inter = 0, uni = 0;
  const n = (size * size + 7) >> 3;
  for (let i = 0; i < n; i++) {
    const av = a[i], bv = b[i];
    if (av | bv) {
      let x = av & bv;
      // popcount
      x = x - ((x >> 1) & 0x55);
      x = (x & 0x33) + ((x >> 2) & 0x33);
      x = (x + (x >> 4)) & 0x0F;
      inter += x;
      let y = av | bv;
      y = y - ((y >> 1) & 0x55);
      y = (y & 0x33) + ((y >> 2) & 0x33);
      y = (y + (y >> 4)) & 0x0F;
      uni += y;
    }
  }
  return uni ? inter / uni : 0;
}

// ── 参考表构建 / 解码 ─────────────────────────────────────
export function buildRef(font, chars, size = REF_SIZE) {
  const out = {};
  for (const ch of chars) {
    const gid = font.cmap.get(ch.codePointAt(0));
    if (!gid) continue;
    const { bits, ink } = rasterGlyph(glyphContours(font, gid), size, font.upem);
    if (!ink) continue;
    out[ch] = bits.toString('base64');
  }
  return { size, map: out };
}

// 混淆字体 → Map(调包字 → 原字)。ref = buildRef 产物（或 l7-fontref.json 内容）。
// 接受 Buffer 或 parseTTF 产物（测试用合成 cmap）。
export function decodeFont(fontBuf, ref, opts = {}) {
  const font = (fontBuf && fontBuf.cmap) ? fontBuf : parseTTF(fontBuf);
  if (!font) return new Map();
  const size = ref.size;
  const refArr = [];
  if (typeof ref.chars === 'string') {                   // 打包格式 {chars, ink[], bits[]}
    for (let i = 0; i < ref.chars.length; i++) {
      refArr.push({ ch: String.fromCodePoint(ref.chars.codePointAt(i)), ink: ref.ink[i], bits: Buffer.from(ref.bits[i], 'base64') });
    }
  } else {
    for (const [ch, b64] of Object.entries(ref.map)) refArr.push({ ch, ink: -1, bits: Buffer.from(b64, 'base64') });
  }
  const minIoU = opts.minIoU ?? 0.80;
  const margin = opts.margin ?? 0.04;
  const inkTol = opts.inkTol ?? 0.35;
  const out = new Map();
  for (const [cp, gid] of font.cmap) {
    const ch = String.fromCodePoint(cp);
    const { bits, ink } = rasterGlyph(glyphContours(font, gid), size, font.upem);
    if (!ink) continue;
    let best = null, bestIou = 0, second = 0;
    for (const r of refArr) {
      if (r.ink >= 0 && Math.abs(r.ink - ink) / Math.max(r.ink, ink) > inkTol) continue;   // 墨量预筛
      const v = iou(bits, r.bits, size);
      if (v > bestIou) { second = bestIou; bestIou = v; best = r.ch; }
      else if (v > second) second = v;
    }
    if (best && bestIou >= minIoU && bestIou - second >= margin) out.set(ch, best);
  }
  return out;
}
