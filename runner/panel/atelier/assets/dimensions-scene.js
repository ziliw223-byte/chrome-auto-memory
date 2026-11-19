const { seg, lerp, eo, eio, clamp01 } = kit;
const DW_NS = 'http://www.w3.org/2000/svg';
const DW_CAM = [
 {t:0,cx:1105,cy:215,z:3.2},{t:2.3,cx:1108,cy:218,z:3.05},
 {t:3.7,cx:1100,cy:430,z:1.4},{t:4.2,cx:950,cy:530,z:1.1},{t:5.3,cx:950,cy:530,z:1.05},
 {t:7.2,cx:950,cy:530,z:1.02},{t:7.8,cx:950,cy:530,z:1.01},
 {t:9.2,cx:950,cy:530,z:.998},{t:13,cx:950,cy:530,z:.988}];
kit.scene('drawing', {
  init(kit) {
    kit.css('.dw-svg .dt{font-size:11px;fill:var(--main);paint-order:stroke;stroke:var(--ground);stroke-width:4px;stroke-linejoin:round}' +
      '.dw-svg .dts{font-size:9.5px;fill:color-mix(in srgb,var(--second) 75%,var(--ground));letter-spacing:.06em;paint-order:stroke;stroke:var(--ground);stroke-width:3px}' +
      '.dw-svg .sl{font-size:9px;fill:color-mix(in srgb,var(--second) 75%,var(--ground));letter-spacing:.08em}' +
      '.dw-svg .nt{font-size:11.5px;fill:var(--main);letter-spacing:.06em}.dw-svg .nth{font-size:13px;font-weight:700;fill:var(--main);letter-spacing:.06em}' +
      '.dw-svg .vt{font-size:12px;fill:var(--main);letter-spacing:.1em}.dw-svg .nbt{font-size:9.5px;fill:var(--main)}' +
      '.dw-svg .th{font-size:10.5px;fill:var(--main);letter-spacing:.05em}.dw-svg .tc{font-size:10.5px;fill:var(--main);text-transform:none}');
    const root = kit.h('<div class="ground"><div class="dw-cam"></div></div>');
    kit.stage.append(root);
    const camEl = root.querySelector('.dw-cam');
    this.cam = camEl.style;
    const svg = document.createElementNS(DW_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 1900 1060'); svg.setAttribute('width', '1900'); svg.setAttribute('height', '1060'); svg.setAttribute('class', 'dw-svg');
    camEl.appendChild(svg);
    const REG = this.reg = []; let sv = svg, CUR = { a: 0, s: 0, d: .6, i: 0 }, noreg = 0;
    const at = (a, s, d) => { CUR = { a: a, s: s || 0, d: d || .6, i: 0 }; };
    const kind = (e, t) => { if (t === 'text') return 'f'; const c = ' ' + (e.getAttribute('class') || '') + ' ';
      if (/ (slot|ph|cl|env|hs) /.test(c) || (e.getAttribute('fill') || '').indexOf('url') === 0) return 'f'; return 'd'; };
    function mk(t, a, p) { const e = document.createElementNS(DW_NS, t); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); (p || sv).appendChild(e);
      if (!noreg && t !== 'g') { const s = CUR.a + CUR.i * CUR.s; CUR.i++; const k = kind(e, t); if (k === 'd') e.setAttribute('pathLength', '1'); e.style.opacity = 0; REG.push({ e: e, a: s, b: s + CUR.d, k: k, last: -1 }); }
      return e; }
    function tx(x, y, s, c, a, p) { const t = mk('text', Object.assign({ x: x, y: y, class: c || 'dt' }, a || {}), p); t.textContent = s; return t; }
    noreg = 1; const d = mk('defs', {}); const m = mk('marker', { id: 'dwar', viewBox: '0 0 10 10', refX: 10, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse' }, d);
    mk('path', { d: 'M0,1.7 L10,5 L0,8.3 z', class: 'arrow' }, m);
    const pt = mk('pattern', { id: 'dwhat', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, d); mk('line', { x1: 0, y1: 0, x2: 0, y2: 5, class: 'hl' }, pt); noreg = 0;
    const A = 'url(#dwar)', HAT = 'url(#dwhat)';
    function dimH(x1, x2, y, e1, e2, l, o) { o = o || {}; [[x1, e1], [x2, e2]].forEach(([x, e]) => { if (e == null) return; const s = Math.sign(y - e) || 1; mk('line', { x1: x, y1: e + s * 3, x2: x, y2: y + s * 5, class: 'ext' }); });
      if (x2 - x1 >= 28) mk('line', { x1: x1, y1: y, x2: x2, y2: y, class: 'dl', 'marker-start': A, 'marker-end': A }); else { mk('line', { x1: x1 - 13, y1: y, x2: x1, y2: y, class: 'dl', 'marker-end': A }); mk('line', { x1: x2 + 13, y1: y, x2: x2, y2: y, class: 'dl', 'marker-end': A }); }
      tx((x1 + x2) / 2 + (o.dx || 0), (o.below ? y + 13 : y - 4) + (o.dy || 0), l, o.c || 'dt', { 'text-anchor': 'middle' }); }
    function dimV(y1, y2, x, e1, e2, l, o) { o = o || {}; [[y1, e1], [y2, e2]].forEach(([y, e]) => { if (e == null) return; const s = Math.sign(x - e) || 1; mk('line', { x1: e + s * 3, y1: y, x2: x + s * 5, y2: y, class: 'ext' }); });
      if (y2 - y1 >= 28) mk('line', { x1: x, y1: y1, x2: x, y2: y2, class: 'dl', 'marker-start': A, 'marker-end': A }); else { mk('line', { x1: x, y1: y1 - 13, x2: x, y2: y1, class: 'dl', 'marker-end': A }); mk('line', { x1: x, y1: y2 + 13, x2: x, y2: y2, class: 'dl', 'marker-end': A }); }
      const c = (y1 + y2) / 2; if (o.side) { const r = o.side === 'r'; tx(r ? x + 6 : x - 6, c + 4, l, o.c || 'dt', { 'text-anchor': r ? 'start' : 'end' }); } else tx(x - 5, c, l, o.c || 'dt', { 'text-anchor': 'middle', transform: 'rotate(-90 ' + (x - 5) + ' ' + c + ')' }); }
    function callout(px, py, ex, ey, l, dir, c) { const s = dir || (ex >= px ? 1 : -1); mk('circle', { cx: px, cy: py, r: 1.8, class: 'dot' }); mk('polyline', { points: px + ',' + py + ' ' + ex + ',' + ey + ' ' + (ex + s * 10) + ',' + ey, class: 'lead' }); tx(ex + s * 14, ey + 4, l, c || 'dt', { 'text-anchor': s > 0 ? 'start' : 'end' }); }
    function rad(cx, cy, r, c, l, L) { const sx = c.indexOf('l') > -1 ? -1 : 1, sy = c.indexOf('t') > -1 ? -1 : 1; const ox = cx - sx * r, oy = cy - sy * r; callout(ox + sx * r * Math.SQRT1_2, oy + sy * r * Math.SQRT1_2, ox + sx * r * Math.SQRT1_2 + sx * L, oy + sy * r * Math.SQRT1_2 + sy * L, l, sx); }
    function nb(x, y, n) { mk('rect', { x: x - 6, y: y - 6, width: 12, height: 12, class: 'nb' }); tx(x, y + 3.5, String(n), 'nbt', { 'text-anchor': 'middle' }); }
    function rr(x, y, w, h, r, c, p) { return mk('rect', { x: x, y: y, width: w, height: h, rx: r, class: c }, p); }
    function slotLabel(x, y, w, h, l, al, p) { tx(al === 'l' ? x + 6 : x + w / 2, y + h / 2 + 3.2, l, 'sl', { 'text-anchor': al === 'l' ? 'start' : 'middle' }, p); }
    function title(x, y, t, s) { tx(x, y, t, 'vt', { 'text-anchor': 'middle' }); if (s) tx(x, y + 14, s, 'dts', { 'text-anchor': 'middle' }); }
    function xbox(x, y, w, h, p) { mk('rect', { x: x, y: y, width: w, height: h, class: 'thin' }, p); mk('path', { d: 'M' + x + ',' + y + ' l' + w + ',' + h + ' M' + (x + w) + ',' + y + ' l' + (-w) + ',' + h, class: 'thin' }, p); }
    function detailRef(cx, cy, r, lbl, lx, ly) { mk('circle', { cx: cx, cy: cy, r: r, class: 'ph' }); const a = Math.atan2(ly - cy, lx - cx); mk('line', { x1: cx + r * Math.cos(a), y1: cy + r * Math.sin(a), x2: lx, y2: ly, class: 'lead' }); tx(lx + (lx < cx ? -4 : 4), ly + 4, lbl, 'dts', { 'text-anchor': lx < cx ? 'end' : 'start' }); }
    function table(x, y, ttl, rows) { const ws = [40, 88, 96], rh = 17; tx(x, y - 8, ttl, 'vt'); [['Code', 'Variable', 'Value']].concat(rows).forEach((r, i) => { let c2 = x; r.forEach((c, j) => { mk('rect', { x: c2, y: y + i * rh, width: ws[j], height: rh, class: 'thin' }); tx(c2 + (j ? ws[j] / 2 : 6), y + i * rh + 12, c, i ? 'tc' : 'th', { 'text-anchor': j ? 'middle' : 'start' }); c2 += ws[j]; }); }); return y + (rows.length + 1) * rh + 36; }
    function notes(list) { tx(50, 58, 'Notes:', 'nth'); tx(112, 58, '(unless otherwise specified)', 'nt'); list.forEach(([n, t], i) => { const y = 88 + i * 24; nb(56, y - 4, n); tx(72, y, t, 'nt'); }); }

    // Geometry adapted to the authored workbench's task pane. Fixed values
    // come from atelier.css; width is a 1440px reference, height is HUG/NTS.
    const W=496,H=648,k=.86,PX=890,PY=150,X=v=>PX+v*k,Y=v=>PY+v*k;
    const r=(x,y,w,h,rx,c,l,al)=>{rr(X(x),Y(y),w*k,h*k,rx*k,c);if(l)slotLabel(X(x),Y(y),w*k,h*k,l,al)};
    at(-.7,0,2.5);rr(X(0),Y(0),W*k,H*k,12*k,'obj');
    at(.1,.12,.6);r(24,24,260,24,0,'slot','Title slot / flex','l');r(372,24,100,24,6,'hug','Help / hug');
    at(.6,.08,.7);r(24,70,180,16,0,'slot','Label slot','l');r(24,98,448,128,8,'well','Draft slot / fill');
    at(1.4,.07,.5);dimH(X(0),X(24),Y(-20),Y(0),Y(24),'S1');dimV(Y(98),Y(226),X(W+28),X(W-24),X(W-24),'H1',{side:'r'});
    at(2.4,.08,.6);r(24,242,88,36,6,'hug','Action');r(24,310,448,1,0,'thin');r(24,332,220,18,0,'slot','Configuration slot','l');
    at(2.8,.05,.6);[0,1,2].forEach(i=>r(24+i*104,370,96,32,5,'hug','Option'));r(24,426,448,72,6,'slot','Queue slot / fill');
    at(3.3,.06,.6);r(0,530,496,80,0,'well');r(24,554,242,24,4,'slot','Confirmation slot','l');r(356,550,116,40,6,'hug','Primary');
    at(3.65,.06,.5);dimH(X(0),X(W),Y(-50),Y(0),Y(0),'W / REF 496');dimV(Y(0),Y(H),X(-35),X(0),X(0),'HUG / NTS');
    dimH(X(24),X(472),Y(H+30),Y(H),Y(H),'FILL',{below:true,c:'dts'});rad(X(0),Y(0),12*k,'tl','R1',22);rad(X(472),Y(226),8*k,'br','R2',24);
    at(4,.08,.5);nb(X(48),Y(314),1);nb(X(450),Y(525),2);title(X(W/2),Y(H+74),'Task pane plan','Source: atelier.css / reference W=496 / content height schematic');
    // Lift the page, boundary, draft, configuration and execution layers.
    const sc=.68,TX=520,TY=690,ia=.94*sc,ib=.17*sc,ic=-.34*sc,id=.47*sc;
    const MG=this.morph=[];noreg=1;
    const mg=(z,a)=>{const g=mk('g',{});g.style.opacity=0;MG.push({g,z,a});return g};
    let g=mg(0,4.2);rr(-20,-20,W+40,H+40,0,'well',g);
    g=mg(62,4.35);rr(0,0,W,H,12,'obj',g);
    g=mg(124,4.5);rr(24,98,448,128,8,'well',g);slotLabel(24,98,448,128,'Draft / fill',null,g);
    g=mg(186,4.65);[0,1,2].forEach(i=>rr(24+i*104,370,96,32,5,'hug',g));rr(24,426,448,72,6,'slot',g);
    g=mg(248,4.8);rr(24,24,260,24,0,'slot',g);rr(372,24,100,24,6,'hug',g);rr(356,550,116,40,6,'hug',g);
    noreg=0;this.iso=[ia,ib,ic,id,TX,TY];this.flat=[k,0,0,k,PX,PY];
    at(6.1,.12,.6);['L0 / Page ground','L1 / Panel boundary','L2 / Draft surface','L3 / Configuration and queue','L4 / Title and execution'].forEach((label,i)=>{const y=780-i*64;mk('line',{x1:100,y1:y,x2:300,y2:y,class:'lead'});tx(100,y-9,label,'vt');});
    title(520,970,'Exploded view','Layer lift / z gaps not to scale');
    at(8.4,.025,.6);rr(20,20,1860,1020,16,'border');
    notes([[1,'TASK PANE: DRAFT, CONFIGURATION, QUEUE, CONFIRMATION.'],[2,'MOTION NEVER CHANGES THE EXECUTION CONTRACT.'],[3,'W IS FLUID. REF 496 AT A 1440 CSS PX VIEWPORT.'],[4,'HEIGHT HUGS CONTENT. THE DRAWING IS SCHEMATIC.'],[5,'TOKENS MATCH ATELIER.CSS; STROKES STAY MONOCHROME.']]);
    at(8.8,.04,.5);let yy=120;
    yy=table(1490,yy,'Spacing',[['S1','pane-pad','24'],['S2','column-gap','24'],['S3','control-gap','8'],['S4','draft-pad','16']]);
    yy=table(1490,yy,'Size',[['W','pane-w','fluid / REF496'],['H1','draft-min-h','128'],['H2','primary-min-h','40'],['B','border','1']]);
    yy=table(1490,yy,'Radius',[['R1','pane','12'],['R2','draft','8'],['R3','control','6']]);
    yy=table(1490,yy,'Responsive',[['T1','touch-main','44'],['V1','mobile-gutter','12'],['H','height','HUG / NTS']]);
    at(9.2,.08,.6);rr(950,865,384,64,8,'well');rr(974,885,136,24,4,'slot');rr(1214,877,96,40,6,'hug');slotLabel(1214,877,96,40,'Action');
    dimH(950,974,956,929,909,'S1',{below:true});dimV(877,917,1360,1310,1310,'H2',{side:'r'});title(1142,1000,'Execution detail','Confirmation precedes the action / content does not stretch');
  },
  render(t) {
    t = t / 0.85;
    let i = 0; while (i < DW_CAM.length - 2 && t > DW_CAM[i + 1].t) i++;
    const c0 = DW_CAM[i], c1 = DW_CAM[i + 1], p = eio(seg(t, c0.t, c1.t));
    const z = Math.exp(lerp(Math.log(c0.z), Math.log(c1.z), p)), cx = lerp(c0.cx, c1.cx, p), cy = lerp(c0.cy, c1.cy, p);
    this.cam.transform = 'translate(' + (960 - cx * z) + 'px,' + (540 - cy * z) + 'px) scale(' + z + ')';
    for (const it of this.reg) {
      let v = clamp01((t - it.a) / (it.b - it.a)); v = Math.round(v * 400) / 400;
      if (v === it.last) continue; it.last = v; const s = it.e.style;
      if (it.k === 'f') { s.opacity = eo(v); continue; }
      const e = eio(v); s.opacity = Math.min(1, v * 6);
      if (v >= 1) { s.strokeDasharray = ''; s.strokeDashoffset = ''; } else { s.strokeDasharray = '1 2'; s.strokeDashoffset = 1 - e; }
      s.fillOpacity = eo(seg(v, .55, 1));
    }
    const F = this.flat, I = this.iso;
    this.morph.forEach((m, j) => {
      const v = eio(seg(t, m.a, m.a + 1.5)), M = F.map((f, n) => lerp(f, I[n], v));
      M[5] -= m.z * v;
      m.g.style.opacity = eo(seg(t, m.a + 0.05, m.a + 0.5));
      const fo = eo(seg(t, m.a + 0.55, m.a + 1.25)); if (fo !== m.fo) { m.fo = fo; m.fills = m.fills || m.g.querySelectorAll('.obj,.well,.hug'); m.fills.forEach(e => { e.style.fillOpacity = fo; }); }
      m.g.setAttribute('transform', 'matrix(' + M.join(',') + ')');
      m.g.style.setProperty('--u', 1 / Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])));
    });
  },
});
