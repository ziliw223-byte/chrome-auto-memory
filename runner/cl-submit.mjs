// runner/cl-submit.mjs —— L4「存策略后自动提交广告」提交链段（2026-11-17 立项，P1）
// 设计真源 docs/superpowers/specs/2026-11-17-L4自动提交广告-design.md；实录=该文档 §6/§7。
// 挂载点：cl-run4 strategySave+回查成功后（CL_SUBMIT=1）；仅 A 账号（裁决 9）。
//
// ⛔ 最高安全档位三原则（2026-11-17 作者令，全链生效）：
//   ① 务必回查完全成功：submit code:0+task_id ≠ 成功——S8 回查任务列表确认任务真实存在且完整，
//      回查全过才算成功；回查未过=exit 7 停问人工（**禁重试**，防重复提交）。
//   ② API 直传不回落 UI：生产档 API 路失败禁回落 UI 兜底（UI 路仅留 P1 测试/对账）。
//   ③ 失败只重试 API：网络级失败重试 API ≤2 次；响应未知先回查定性（未见任务才可重发），禁盲重发。
//
// 流程 S1~S7（UI 路；API 直传=P2）：
//   S1 开「批量选素材」抽屉 → S2「批量选择素材」向导（视频+全部相同→下一步）
//   S3 素材选择器（逐素材名搜索→点卡勾选→「提交」回填）→ S4 组织账户补选→抽屉「确认」
//   S5 生成项目预览（共 N 条项目）→ S6「确认提交(N)」→ 提交确认抽屉核对
//   S7 DRY=抽屉核对即停（DUMP_POST 拦截 submit 伪成功截获金标准）／GO=立即提交→确认提交→task_id
//
// 零写入边界（P1）：DRY 档唯一写点「最终确认提交」由 CDP Fetch 拦截 + fulfillRequest 伪成功
//   （`{"code":0,"message":"成功","data":{"task_id":0}}`）——payload 照截、页面不挂（P0 实录 #10：
//   reject 拦法会卡死 SPA，禁用）。GO 档（P4 真发）不拦截，Network 响应拿 code:0+task_id。
//
// 用法 A（cl-run4 调用）：submitChain(ctx) —— ctx={send,ev,sleep,J,ws,bookName,matNames,matIds,dry,dump,acct}
// 用法 B（standalone 自测，跑手文件本体）：
//   node runner/cl-submit.mjs --standalone <port> <书名> <素材名1,素材名2> [--dry] [--dump]
// 退出码（throw {exit:n}，cl-run4 映射）：2 连接/抽屉异常 3 未登录 4 素材未选或绑定失败
//   5 预检不过（跳过M>0/状态非可提交） 6 submit 响应异常/响应未知 7 已提交但回查未过（⛔禁重试，停问人工）
//   8 12h 防重停问（裁决 7）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LEDGER = () => path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp', 'cl-submit-ledger.json');

const die = (exit, msg) => { try { if (globalThis.__clDumpOnExit) globalThis.__clDumpOnExit(); } catch {} const e = new Error('[cl-submit] ' + msg); e.exit = exit; throw e; };

// ── 台账：12h 防重（裁决 7）：同书 12h 内已有提交 → exit 8 停问「是否再次提交」 ──
export function submitLedgerCheck(bookName, chainKey = '') {
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(LEDGER(), 'utf8')); } catch { rows = []; }
  const now = Date.now();
  const hit = rows.find(r => r.bookName === bookName && (r.chainKey || '') === chainKey && r.ok && now - Date.parse(r.ts || 0) < 12 * 3600e3);
  return hit || null;
}
export function submitLedgerAppend(entry) {
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(LEDGER(), 'utf8')); } catch { rows = []; }
  rows.push({ ts: new Date().toISOString(), ...entry });
  fs.writeFileSync(LEDGER(), JSON.stringify(rows, null, 2));
}

export async function submitChain(ctx) {
  const { send, sleep, J, ws } = ctx;
  const evRaw = ctx.ev;
  // 全部评估统一 15s 超时（2026-11-17 exit 13「裸 ev 挂死+定时器排空」根治；超时返 '__timeout__' 由调用方判）
  const ev = async (e, ms = 15000) => Promise.race([evRaw(e), sleep(ms).then(() => '__timeout__')]);
  const L = ctx.log || console.error;
  const bookName = ctx.bookName || '';
  const matNames = (ctx.matNames || []).filter(Boolean);
  const dry = !!ctx.dry, dump = !!ctx.dump;

  // 中和/摘除页面残留的探针 monkeypatch（其拦白名单外 POST 会卡死 checkMaterialPermission→预览流，2026-11-17 实锤）
  await ev(`(()=>{ window.__capBlock = false; if (typeof window.__capOff === 'function') { try { window.__capOff(); } catch {} } return 'ok'; })()`);

  // ── 0. 12h 防重（裁决 7） ──
  const dup = submitLedgerCheck(bookName, ctx.chainKey || '');
  if (dup) die(8, `12h 内本书已有提交任务（${dup.taskId || '?'} @ ${dup.ts}）→ 停问作者「是否再次提交」`);

  // ── 0.5 页面就绪等待（创编页渲染/会话判定） ──
  for (let i = 0; i < 10; i++) {
    const rd = await ev(`(()=>{ const t = document.body ? (document.body.innerText || '') : ''; return JSON.stringify({ media: t.includes('媒体账户'), batch: t.includes('批量选素材'), login: /login/.test(location.pathname) }); })()`);
    const r = J(rd) || {};
    if (r.login) die(3, '页面落在登录页（会话失效）');
    if (r.media && r.batch) break;
    if (i === 9) die(2, '创编页未就绪（' + rd + '）');
    L('[S0] 页面未就绪，等待 ' + (i + 1) + ' ' + String(rd).slice(0, 80));
    await sleep(3000);
  }

  // ── 拦截器：DRY/DUMP=页内零网络拦截（fetch/XHR 记 body→回假响应，请求物理不出网=真零写入）；
  //    GO=不拦截（真发），Network 响应拿 task_id。⛔ 禁用 CDP Fetch.enable 暂停法（暂停请求会饿死页面主线程，
  //    且点击时序晚于 Fetch.disable 时可能漏拦真发——2026-11-17 风险实锤，页内拦截从构造上消灭该类）。
  let captured = [];
  let netResp = null;
  const regrabList = []; // 2026-11-18：{rec,rid} 清单——落盘前对未抓到的响应体补抓（3MB 大响应 grab 饿死教训）
  // 出口必落盘（async：合并页内 __subCap 后写，2026-11-17 多次「失败丢 body」教训）
  const writeDump = async () => {
    if (!dump) return;
    try {
      // 2026-11-18 落盘前补抓：respBody 仍空的截获行 ×3 试×2s（send 按序在途，页面卡死后会补上）
      for (const { rec, rid } of regrabList) {
        for (let k = 0; k < 3 && rec && !rec.respBody; k++) {
          try {
            const rb = await Promise.race([send('Network.getResponseBody', { requestId: rid }), new Promise(r2 => setTimeout(() => r2(null), 8000))]);
            const b = (rb && rb.result && rb.result.body) || null;
            if (b) rec.respBody = b;
          } catch {}
          if (!rec.respBody) await new Promise(r => setTimeout(r, 2000));
        }
      }
      const extra = J(await ev(`JSON.stringify(window.__subCap || [])`, 8000).catch(() => '')) || [];
      for (const e2 of extra) if (!captured.some(c => c.t === e2.t && c.url === e2.url)) captured.push(e2);
      const dumpPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp', `cl-submit-dump-${String(bookName).replace(/[^\w\u4e00-\u9fa5-]/g, '_')}.json`);
      fs.writeFileSync(dumpPath, JSON.stringify({ bookName, matNames, matIds: ctx.matIds || [], captured }, null, 2));
      L('[dump] 落盘 ' + dumpPath + '（captured=' + captured.length + '）');
    } catch (e) { L('[dump] 落盘失败 ' + String(e).slice(0, 80)); }
  };
  globalThis.__clDumpOnExit = writeDump;
  if (dump || dry) {
    // ① node 侧被动截获（Network.requestWillBeSent）：页面卡死也不丢 body（2026-11-17 读不回 __subCap 教训）
    {
      const pendingBody = new Map();
      const prev = ws.onmessage;
      ws.onmessage = e => {
        let m; try { m = JSON.parse(e.data); } catch { return prev && prev(e); }
        if (m.method === 'Network.requestWillBeSent') {
          const req = (m.params && m.params.request) || {};
          if ((req.method || '') === 'POST') { // 全 POST 序列留痕（定位 preview 前置调用）
            const u = String(req.url || '');
            if (!/OcBatch\/(preview|checkUniqueConflict|submit)/.test(u)) captured.push({ t: Date.now(), ch: 'seq', url: u, method: 'POST', body: (req.postData || '').slice(0, 200) });
          }
          if (/OcBatch\/(preview|checkUniqueConflict|submit)/.test(req.url || '')) {
            const rec = { t: Date.now(), ch: 'net', url: req.url, method: req.method, body: req.postData || null, headers: req.headers || null };
            captured.push(rec);
            if (!rec.body && m.params.requestId) send('Network.getRequestPostData', { requestId: m.params.requestId })
              .then(pd => { rec.body = (pd && pd.result && pd.result.postData) || null; }).catch(() => {});
          }
        }
        if (m.method === 'Network.responseReceived') {
          const u = String((m.params && m.params.response && m.params.response.url) || '');
          if (/OcBatch\/(preview|checkUniqueConflict|submit)/.test(u)) {
            const rec = captured.find(c => c.url === u && c.respBody === undefined) || captured.find(c => c.url === u && !c.respBody);
            if (rec) rec.respBody = null; // 占位=待取
            const rid = m.params.requestId;
            if (rec) rec.__rid = rid; // 2026-11-18：留 requestId 供落盘前补抓（大响应 grab 饿死实锤）
            if (rec) regrabList.push({ rec, rid });
            // 2026-11-18 grab 加固：3MB preview 响应一次 grab 常失败/饿死 → 最多 5 试×3s（loadingFinished 后）
            const grabOnce = () => send('Network.getResponseBody', { requestId: rid }).then(rb => {
              const b = (rb && rb.result && rb.result.body) || null;
              if (b) rec.respBody = b;
              return !!b;
            }).catch(() => false);
            const grab = async () => { for (let k = 0; k < 5; k++) { if (await grabOnce()) return; await new Promise(r => setTimeout(r, 3000)); } };
            if (m.params.response && m.params.response.loadingFinished) grab(); else pendingBody.set(rid, grab); // 大响应须等 loadingFinished
          }
        }
        if (m.method === 'Network.loadingFinished' && pendingBody.has(m.params.requestId)) {
          const g = pendingBody.get(m.params.requestId); pendingBody.delete(m.params.requestId); g();
        }
        return prev && prev(e);
      };
    }
    await send('Network.enable').catch(() => {});
    // ② 页内假响应（submit 物理零写入保障）+ 页内记录（备份）
    await ev(`(()=>{
      if (window.__subCapOn) return 'already';
      window.__subCapOn = true; window.__subCap = [];
      const FAKE = JSON.stringify({ code: 0, message: '成功', data: { task_id: 0 } });
      const RE = /OcBatch\\/submit/;
      const KEEP = /OcBatch\\/(preview|checkUniqueConflict)/; // 只读性质=纯记录正常放行（payload 结构取证主源，不必磨最终提交）
      const of = window.fetch;
      window.fetch = function(u, o){
        const url = String((u && u.url) || u);
        const m = ((o && o.method) || 'GET').toUpperCase();
        if (m !== 'GET' && RE.test(url)) {
          window.__subCap.push({ t: Date.now(), ch: 'fetch', url, method: m, body: (o && o.body && String(o.body)) || null });
          return Promise.resolve(new Response(FAKE, { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        if (m !== 'GET' && KEEP.test(url)) {
          const rec = { t: Date.now(), ch: 'fetch', url, method: m, body: (o && o.body && String(o.body)) || null, respBody: null };
          window.__subCap.push(rec);
          const pr = of.apply(this, arguments);
          pr.then(r => { try { r.clone().text().then(tx => { rec.respBody = tx.slice(0, 600); }).catch(() => {}); } catch {} }).catch(() => {});
          return pr;
        }
        return of.apply(this, arguments);
      };
      const OX = XMLHttpRequest.prototype.open, OS = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(m, u){ this.__m = m; this.__u = String(u); return OX.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function(b){
        const url = String(this.__u || '');
        if (((this.__m || 'GET').toUpperCase()) !== 'GET' && RE.test(url)) {
          window.__subCap.push({ t: Date.now(), ch: 'xhr', url, method: this.__m, body: b ? String(b) : null });
          try {
            Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(this, 'status', { value: 200, configurable: true });
            Object.defineProperty(this, 'responseText', { value: FAKE, configurable: true });
            Object.defineProperty(this, 'response', { value: FAKE, configurable: true });
            if (this.onreadystatechange) this.onreadystatechange();
            if (this.onload) this.onload();
            this.dispatchEvent(new Event('readystatechange'));
            this.dispatchEvent(new Event('load'));
            this.dispatchEvent(new Event('loadend'));
          } catch {}
          return;
        }
        if (((this.__m || 'GET').toUpperCase()) !== 'GET' && KEEP.test(url)) {
          const rec = { t: Date.now(), ch: 'xhr', url, method: this.__m, body: b ? String(b) : null, respBody: null };
          window.__subCap.push(rec);
          try { this.addEventListener('loadend', () => { try { rec.respBody = String(this.responseText || '').slice(0, 600); } catch {} }); } catch {}
        }
        return OS.apply(this, arguments);
      };
      window.__subCapOff = () => { try { window.fetch = of; XMLHttpRequest.prototype.open = OX; XMLHttpRequest.prototype.send = OS; window.__subCapOn = false; } catch {} return 'off'; };
      return 'on';
    })()`);
    L('[submit] 页内零网络拦截就绪（submit=记 body 回假响应，物理零写入）');
  } else {
    await send('Network.enable').catch(() => {});
  }

  // ── DOM helpers（P0 实录选择器；⚠️ 禁扫 'body *' 逐元素 innerText——大 DOM 上重排级慢、堵死 evaluate 队列（2026-11-17「楔死」真根因），一律定点类名查询） ──
  const fixed = (pred) => `([...document.querySelectorAll('.cl-drawer, .el-dialog__wrapper')].find(el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.position === 'fixed' && +s.zIndex >= 1000 && r.width > 300 && ${pred || 'true'}; }) || null)`; // pred=裸布尔谓词（禁再拼 .test）
  const drawerExpr = `([...document.querySelectorAll('.cl-drawer')].find(el => { const r = el.getBoundingClientRect(); return r.width > 300 && (el.innerText || '').includes('批量选择素材'); }) || null)`; // ⚠️ 抽屉正文只含「批量选择素材」（多一「择」），禁用「批量选素材」子串（恒假）
  const clickIn = (scopeExpr, textRe, label) => ev(`(()=>{ const w = ${scopeExpr}; if (!w) return 'no-scope';
    const b = [...w.querySelectorAll('button, .el-button')].filter(x => x.getBoundingClientRect().width > 0).find(x => ${textRe}.test((x.innerText || '').trim()));
    if (!b) return 'no-btn:' + ${JSON.stringify(label)};
    b.scrollIntoView({ block: 'center' }); b.click(); return 'clicked:' + (b.innerText || '').trim(); })()`);
  const scrollBottom = () => ev(`(()=>{ for (const sel of ['.drawer-content', '.creative-group-body']) { for (const c of document.querySelectorAll(sel)) c.scrollTop = c.scrollHeight; } return 'ok'; })()`);
  const drawerOpen = async () => (await ev(`(()=>{ const d = ${drawerExpr}; return d ? 'open' : 'closed'; })()`)) === 'open';
  const realClick = async (xy) => {
    // 2026-11-17 S7 取证挂死实锤：提交组包饿死主线程时 send() 永不返回 → 全部加 8s race 超时（消息仍按序在途，只不傻等响应）
    const sendT = (m, p = {}) => Promise.race([send(m, p), sleep(8000).then(() => ({ timeout: true }))]);
    await sendT('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xy[0], y: xy[1] }); await sleep(250);
    await sendT('Input.dispatchMouseEvent', { type: 'mousePressed', x: xy[0], y: xy[1], button: 'left', clickCount: 1 });
    await sendT('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xy[0], y: xy[1], button: 'left', clickCount: 1 });
  };
  // evT：评估超时兜底（页面无响应时快速失败/重试，禁让 ev 挂死整个预算；2026-11-17 多次 124 假死教训）
  const evT = async (expr, ms = 12000) => Promise.race([ev(expr).catch(e => '__err__' + String(e).slice(0, 80)), sleep(ms).then(() => '__timeout__')]);
  // scheduledClick：定时器异步触发按钮（ev 先返回，点击随后发生——提交族按钮在暂停请求下会饿死页面主线程，禁同步等它）
  const scheduledClick = (scopeExpr, textRe, label) => ev(`(()=>{ const w = ${scopeExpr}; if (!w) return 'no-scope:' + ${JSON.stringify(label)};
    const b = [...w.querySelectorAll('button, .el-button')].filter(x => x.getBoundingClientRect().width > 0).find(x => ${textRe}.test((x.innerText || '').trim()));
    if (!b) return 'no-btn:' + ${JSON.stringify(label)};
    setTimeout(() => { try { b.click(); } catch {} }, 50);
    return 'scheduled:' + (b.innerText || '').trim(); })()`);

  // ── S1 开「批量选素材」抽屉 ──
  L('[S1] 打开批量选素材抽屉');
  for (let i = 0; i < 3 && !(await drawerOpen()); i++) { // 静默失效常态（SOP 铁律10）→ 重试 ≤3
    const r = await clickIn('document', `/^批量选素材$/`, '批量选素材');
    L('[S1] try' + (i + 1) + ' ' + r); await sleep(3500);
  }
  if (!(await drawerOpen())) die(2, '批量选素材抽屉未打开（3 次点击无效）');

  // ── S2 「批量选择素材」向导：视频 + 全部相同 → 下一步 ──
  L('[S2] 向导：视频+全部相同→下一步');
  const wizExpr = `([...document.querySelectorAll('body *')].find(el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.position === 'fixed' && +s.zIndex >= 2000 && (el.innerText || '').includes('批量选择素材') && (el.innerText || '').includes('下一步'); }) || null)`;
  if (!(await ev(`(()=>{ return ${wizExpr} ? 'open' : 'no'; })()`) === 'open')) {
    const r = await clickIn(drawerExpr, `/^批量选择素材$/`, '抽屉内批量选择素材');
    L('[S2] ' + r); await sleep(2500);
    if (!(await ev(`(()=>{ return ${wizExpr} ? 'open' : 'no'; })()`))) die(2, '批量选择素材向导未打开');
  }
  await ev(`(()=>{ const w = ${wizExpr}; if (!w) return 'no-wiz';
    const pick = (label) => { const lab = [...w.querySelectorAll('label, .el-radio')].find(l => (l.innerText || '').trim().replace(/\\n/g, ' ').startsWith(label)); if (!lab) return label + ':no'; const inp = lab.querySelector('input'); const inn = lab.querySelector('.el-radio__inner'); if (inp && !inp.checked) { (inn || inp).click(); } return label + ':ok'; };
    return JSON.stringify({ video: pick('视频'), same: pick('全部相同') }); })()`);
  const nxt = await clickIn(wizExpr, `/^下一步$/`, '向导下一步');
  L('[S2] ' + JSON.stringify(nxt)); await sleep(3000);

  // ── S3 素材选择器：逐素材名搜索 → 点卡勾选 → 「提交」回填 ──
  L('[S3] 选择器勾选素材：' + matNames.join(' / '));
  const selExpr = fixed(`(el.innerText || '').includes('上传素材')`) || fixed('true');
  for (const name of matNames) {
    const fill = await ev(`(()=>{
      const w = ${selExpr}; if (!w) return 'no-selector';
      const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const inp = [...w.querySelectorAll('input')].filter(vis).find(i => /两个关键词|素材名称|搜索/.test(i.placeholder || ''));
      if (!inp) return 'no-search-input';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, ${JSON.stringify(name)});
      for (const t of ['input', 'change']) inp.dispatchEvent(new Event(t, { bubbles: true }));
      for (const k of ['keydown', 'keypress', 'keyup']) inp.dispatchEvent(new KeyboardEvent(k, { bubbles: true, key: 'Enter', keyCode: 13 }));
      return 'filled'; })()`);
    if (fill !== 'filled') die(4, `素材搜索框不可用（${fill}）`);
    await sleep(3500);
    const pick = await ev(`(()=>{
      const w = ${selExpr}; if (!w) return 'no-selector';
      const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const items = [...w.querySelectorAll('.material-item')].filter(vis);
      const exact = items.find(x => ((x.innerText || '').match(/[^\\n]*-?\\d{0,6}-?[^\\n]*/) || [''])[0].includes(${JSON.stringify(name)})) || items[0];
      if (!exact) return 'no-hit';
      if (((exact.innerText || '').includes('已选'))) return 'already';
      exact.click(); return 'picked:' + ((exact.innerText || '').trim().replace(/\\n/g, ' ').slice(0, 50)); })()`);
    L('[S3] ' + name + ' → ' + pick);
    if (pick === 'no-hit' || pick === 'no-selector') die(4, `素材未命中：${name}（${pick}）`);
    await sleep(1200);
  }
  const sub = await clickIn(selExpr, `/^提交$/`, '选择器提交');
  L('[S3] ' + JSON.stringify(sub)); await sleep(2500);
  const groupState = await ev(`(()=>{ const d = ${drawerExpr}; if (!d) return 'no-drawer'; const t = d.innerText || ''; return (t.match(/视频\\d+\\/\\d+/) || ['none'])[0]; })()`);
  L('[S3] 组内计数 ' + groupState);
  if (!/视频[1-9]/.test(String(groupState))) die(4, '素材未进组（组计数=' + groupState + '）');

  // ── S4 组织账户补选（P0 实录 #6）→ 抽屉「确认」（滚底+click+真鼠标兜底） ──
  L('[S4] 组织账户补选 + 抽屉确认');
  await ev(`(()=>{
    const d = ${drawerExpr}; if (!d) return 'no-drawer';
    const inp = [...d.querySelectorAll('input')].find(i => /请选择组织账户/.test(i.placeholder || ''));
    if (inp) { inp.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); inp.click(); }
    return 'opened'; })()`);
  await sleep(2000);
  await ev(`(()=>{ const first = [...document.querySelectorAll('.el-select-dropdown__item')].filter(el => el.getBoundingClientRect().height > 0)[0]; if (first && !first.innerText.includes('请选择')) { first.click(); return 'picked:' + first.innerText.trim(); } return 'none-or-skip'; })()`);
  await sleep(1500);
  await scrollBottom(); await sleep(800);
  let c = await clickIn(drawerExpr, `/^确\\s*认$/`, '抽屉确认');
  L('[S4] 确认 ' + JSON.stringify(c)); await sleep(2500);
  if (await drawerOpen()) { // click() 静默失效 → 真鼠标兜底（SOP 铁律10）
    const xy = J(await ev(`(()=>{ const d = ${drawerExpr}; const b = d && [...d.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0).find(x => /^确\\s*认$/.test((x.innerText || '').trim())); return b ? JSON.stringify((r => [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)])(b.getBoundingClientRect())) : 'null'; })()`));
    if (Array.isArray(xy)) { await realClick(xy); L('[S4] 真鼠标确认 @' + xy.join(',')); await sleep(2500); }
  }
  if (await drawerOpen()) die(4, '抽屉确认未生效（抽屉仍开）');
  await sleep(1500);
  L('[S4] 确认后 toast: ' + String(await ev(`(()=>{ const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; return JSON.stringify([...document.querySelectorAll('.el-message, .el-notification')].filter(vis).map(x => (x.innerText || '').trim().slice(0, 100))); })()`)));

  // ── S5 生成项目预览 ──
  await sleep(6000); // 抽屉关闭后置状态稳定（竞态防呆）
  L('[S5] 生成项目预览');
  L('[S5] pre: ' + String(await ev(`(()=>{ const b = [...document.querySelectorAll('button')].find(x => /^生成(项目|广告)预览$/.test((x.innerText || '').trim())); return JSON.stringify({ dis: b ? b.disabled : null, cls: b ? String(b.className).slice(-20) : null }); })()`)));
  await ev(`(()=>{ if (window.__pvRec) return 'on'; window.__pvRec = [];
    const of = window.fetch;
    window.fetch = function(u, o){ const r = { t: Date.now(), ch: 'fetch', m: (o && o.method || 'GET').toUpperCase(), url: String(u && u.url || u) }; window.__pvRec.push(r);
      return of.apply(this, arguments).then(x => { r.status = x.status; return x; }).catch(e => { r.err = String(e); throw e; }); };
    const OX = XMLHttpRequest.prototype.open, OS = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(m, u){ this.__m = m; this.__u = String(u); return OX.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function(b){ const r = { t: Date.now(), ch: 'xhr', m: (this.__m || 'GET').toUpperCase(), url: this.__u }; window.__pvRec.push(r);
      this.addEventListener('loadend', () => { r.status = this.status; }); return OS.apply(this, arguments); };
    return 'on'; })()`);
  const pb = await clickIn('document', `/^生成(项目|广告)预览$/`, '生成项目预览');
  L('[S5] ' + JSON.stringify(pb));
  let pvState = null;
  for (let i = 0; i < 24; i++) { // 条目渲染慢（50 账户预览，低内存机会卡 2min+）→ 条件轮询 ≤240s（2026-11-18 由 60s 加宽）
    await sleep(10000);
    const s = await ev(`(()=>{ const t = document.body.innerText || ''; return JSON.stringify({ header: (t.match(/项目预览[^\\n]{0,30}/) || [null])[0], counts: (t.match(/共\\s*\\d+\\s*条项目/g) || []), est: (t.match(/预估生成[^\\n]{0,20}/) || [null])[0], toasts: [...document.querySelectorAll('.el-message, .el-notification')].filter(el => el.getBoundingClientRect().height > 0).map(x => (x.innerText || '').trim().slice(0, 100)) }); })()`);
    pvState = J(s);
    if (i === 0) L('[S5] post-click toast: ' + JSON.stringify(pvState && pvState.toasts));
    if (pvState && (pvState.counts || []).length) break;
    L('[S5] 轮询 ' + (i + 1) + ' 条目未出 ' + String(s).slice(0, 140));
  }
  L('[S5] ' + JSON.stringify(pvState));
  await writeDump();   // 2026-11-17 多点落盘保底：S7 死页也留 thin+preResp（截获即存，禁只在收口落一次）
  if (!(pvState && (pvState.counts || []).length)) {
    const rec = await ev(`JSON.stringify({ rec: (window.__pvRec || []).slice(-12), perf: performance.getEntriesByType('resource').filter(e => /preview|OcBatch/.test(e.name)).map(e => e.name.split('mobgi.com').pop() + '|' + Math.round(e.duration) + 'ms').slice(-8) })`);
    die(2, '项目预览未出条目（est=' + (pvState && pvState.est) + '）net=' + rec);
  }

  // ── S6「确认提交(N)」→ 提交确认抽屉核对（按钮定时器异步触发+评估超时兜底） ──
  L('[S6] 确认提交 → 抽屉核对');
  const cb = await scheduledClick('document', `/^确认提交\\(\\d+\\)$/`, '确认提交(N)');
  L('[S6] ' + JSON.stringify(cb)); await sleep(4500);
  let chk = null;
  for (let i = 0; i < 5; i++) {
    const raw = await evT(`(()=>{
    const w = ${fixed(`(el.innerText || '').includes('提交确认')`)};
    if (!w) return JSON.stringify({ err: 'no-submit-drawer' });
    const t = w.innerText || '';
    return JSON.stringify({
      footer: (t.match(/实际提交[^\\n]{0,60}/) || [null])[0],
      skip: +(((t.match(/跳过\\s*(\\d+)\\s*个/) || [])[1]) || 0),
      notReady: (t.match(/不可提交|无法提交/g) || []).length,
      okRows: (t.match(/可提交/g) || []).length,
    }); })()`);
    chk = J(typeof raw === 'string' && raw.startsWith('__') ? '' : raw);
    if (chk && !chk.err) break;
    L('[S6] 核对重试 ' + (i + 1) + ' raw=' + String(raw).slice(0, 120));
    await sleep(4000);
  }
  L('[S6] 核对 ' + JSON.stringify(chk));
  await writeDump();   // 2026-11-17 多点落盘保底
  if (!chk || chk.err) die(2, '提交确认抽屉未打开');
  if (chk.skip > 0) die(5, `抽屉报跳过 ${chk.skip} 个（重复/超上限）→ 停下呈报作者，禁硬点（裁决 8）`);
  if (chk.notReady > 0) die(5, `存在非「可提交」行（${chk.notReady}）→ 停下呈报作者`);

  // ── S7 DRY：抽屉核对即停（DUMP_POST 拦截金标准）／GO：立即提交 → 确认提交 → task_id ──
  if (dry) {
    if (dump) { // 触碰最终确认：CDP 网络层拦截（Fetch.enable 仅 submit URL）记 body 后伪响应（物理零写入）
      L('[S7-DRY] DUMP_POST：触发最终确认（Fetch 只拦 submit + 真鼠标点击；零写入=网络层保证）');
      // ① 零写入闸：CDP Fetch 只拦 *OcBatch/submit*（页内 monkeypatch 可能漏 Worker 层请求，网络层才是硬闸）
      let fetchOn = false;
      {
        const prevF = ws.onmessage;
        ws.onmessage = e => {
          let m; try { m = JSON.parse(e.data); } catch { return prevF && prevF(e); }
          if (m.method === 'Fetch.requestPaused') {
            const r = m.params && m.params.request || {};
            captured.push({ t: Date.now(), ch: 'fetch-paused', url: r.url, method: r.method, body: r.postData || null, headers: r.headers || null });
            const FAKE = Buffer.from(JSON.stringify({ code: 0, message: '成功', data: { task_id: 0 } })).toString('base64');
            send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: FAKE }).catch(() => {});
            L('[S7-DRY] submit 已拦（伪响应，物理零写入）body=' + String(r.postData || '').length + 'B');
          }
          return prevF && prevF(e);
        };
      }
      await send('Fetch.enable', { patterns: [{ urlPattern: '*OcBatch/submit*', requestStage: 'Request' }] }).catch(() => {});
      fetchOn = true;
      // ② 只读定位（不点击——b.click() 同步进 app 组包会挂死 ev）+ ③ CDP 真鼠标 + ④ 轮询截获
      for (let i = 0; i < 3; i++) {
        const r1 = await evT(`(()=>{
          const w = ${fixed(`(el.innerText || '').includes('提交确认')`)};
          if (!w) return 'no-submit-drawer';
          const dc = w.querySelector('.drawer-content') || w;
          dc.scrollTop = dc.scrollHeight; // O(1) 滚底（⛔ 禁遍历子元素读 scrollHeight=逐元素强制布局，大抽屉几十秒）
          const btns = [...w.querySelectorAll('button')].filter(x => x.getBoundingClientRect().width > 0);
          const b = btns.find(x => /^确\\s*认提交$/.test((x.innerText || '').trim()));
          if (!b) return 'no-final-btn:[' + btns.map(x => (x.innerText || '').trim().slice(0, 8)).join('|') + ']';
          b.scrollIntoView({ block: 'center' });
          const rect = (r => [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)])(b.getBoundingClientRect());
          return JSON.stringify({ rect });
        })()`);
        L('[S7-DRY] locate' + (i + 1) + ' ' + String(r1).slice(0, 160));
        const rr = J(String(r1));
        if (rr && Array.isArray(rr.rect)) {
          await sleep(400);
          L('[S7-DRY] 真鼠标点击中 @' + rr.rect.join(','));
          await realClick(rr.rect); L('[S7-DRY] 真鼠标已发 @' + rr.rect.join(','));
          for (let k = 0; k < 10; k++) {
            await sleep(1500);
            await writeDump();   // 2026-11-17 多点落盘保底（轮询即存）
            if (captured.some(c => c.ch === 'fetch-paused')) break;
            if (k % 3 === 2) L('[S7-DRY] 等 submit 拦截 ' + (k + 1) + '/10');
          }
        }
        if (captured.some(c => c.ch === 'fetch-paused')) break;
        L('[S7-DRY] 截获空，重试 ' + (i + 1));
      }
      if (fetchOn) { await send('Fetch.disable').catch(() => {}); }
      await writeDump();
      L('[S7-DRY] 金标准 payload captured=' + captured.length + '（' + captured.map(c => (c.url || '').split('mobgi.com').pop().slice(-28) + ':' + ((c.body || '').length)).join(' | ') + '）');
      const hasSubmit = captured.some(c => /OcBatch\/submit/.test(c.url || ''));
      if (!hasSubmit) {
        if (!captured.length) {
          const toast = await ev(`(()=>{ const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; return JSON.stringify([...document.querySelectorAll('.el-message, .el-notification')].filter(vis).map(x => (x.innerText || '').trim().slice(0, 120))); })()`).catch(() => '');
          die(2, '零捕获（preview/预检/submit 全空）toast=' + String(toast).slice(0, 200) + ' → 呈报，禁猜');
        }
        L('[S7-DRY] ⚠ 未触发 submit，但 preview/预检 body 已捕获——取证目标（payload 结构）达成');
      }
    }
    await ev(`(()=>{ if (typeof window.__subCapOff === 'function') { try { window.__subCapOff(); } catch {} } return 'ok'; })()`).catch(() => {});
    return { ok: true, dry: true, captured: captured.length, bookName };
  }
  // GO 档（P4 真发）：立即提交核对 → 最终确认 → Network 响应取 task_id → S8 回查完全成功
  await ev(`(()=>{ const w = ${fixed(`(el.innerText || '').includes('提交确认')`)}; if (!w) return 'no-drawer';
    const lab = [...w.querySelectorAll('label, .el-radio')].find(l => (l.innerText || '').trim().startsWith('立即提交'));
    if (lab) { const inn = lab.querySelector('.el-radio__inner'); const inp = lab.querySelector('input'); if (inp && !inp.checked) (inn || inp).click(); }
    return 'now-mode'; })()`);
  await sleep(1200);
  const c2 = await clickIn(fixed(`(el.innerText || '').includes('提交确认')`), `/^确\\s*认提交$/`, '最终确认提交');
  L('[S7-GO] ' + JSON.stringify(c2)); await sleep(5000);
  let taskId = null;
  if (netResp) {
    const rb = await send('Network.getResponseBody', { requestId: netResp }).catch(() => null);
    const body = rb && J(rb.result && rb.result.body);
    taskId = body && body.data && body.data.task_id;
    L('[S7-GO] submit 响应 code=' + (body && body.code) + ' task_id=' + taskId);
    if (!body || body.code !== 0 || !taskId) die(6, 'submit 响应非 code:0+task_id：' + JSON.stringify(body).slice(0, 200));
  } else die(6, '未捕获 submit 响应（响应未知=禁盲重发；自动重发属 P2 API 路职责，先停问呈报）');

  // ── S8 回查完全成功（⛔ 裁决 11①：code:0+task_id 不算完，回查任务列表见真章才算成功） ──
  L('[S8] 回查任务列表核对 task_id=' + taskId);
  const tidStr = String(taskId);
  let seen = null;
  for (let i = 0; i < 3; i++) {
    seen = J(await ev(`(async()=>{
      try{
        const ls=JSON.parse(localStorage.getItem('login_user')||'{}');
        const h={'client-user':String(ls.user_id||''),'ff-request-id':String(Date.now()),'Content-Type':'application/json'};
        const tok=localStorage.getItem('qf_token'); if(tok) h['Qf-Access-Token']=tok;
        const r=await fetch('https://cli1.mobgi.com/Toutiao/OcTask/list',{method:'POST',headers:h,credentials:'include',body:JSON.stringify({page:1,page_size:20})});
        const j=await r.json();
        const list=(j.data&&(j.data.list||j.data.rows))||[];
        const tid=${JSON.stringify(tidStr)};
        const row=list.find(x=>String(x.id ?? x.task_id ?? '')===tid);
        return JSON.stringify({found:!!row, row: row ? { id: String(row.id ?? row.task_id), name: String(row.task_name ?? row.name ?? '').slice(0,60), status: row.status } : null, n: list.length });
      }catch(e){ return JSON.stringify({err:String(e).slice(0,120)}); }
    })()`));
    if (seen && seen.found) break;
    L('[S8] 回查 ' + (i + 1) + ' 未见 ' + JSON.stringify(seen).slice(0, 160));
    await sleep(5000);
  }
  if (!seen || !seen.found) die(7, `submit 已发出但回查未见任务（task_id=${tidStr}）→ 停问人工核对，禁重试防重复提交`);
  L('[S8] 回查命中 ' + JSON.stringify(seen.row));
  submitLedgerAppend({ bookName, chainKey: ctx.chainKey || '', taskId, ok: true, acct: ctx.acct || 'A', matNames, matIds: ctx.matIds || [], verified: true });
  await send('Fetch.disable').catch(() => {});
  return { ok: true, taskId, bookName };
}

// ── standalone 自测入口（跑手文件本体；CL_SUBMIT_DRY 缺省开） ──
if (process.argv[2] === '--standalone') {
  const [, , , portArg, book, mats] = process.argv;
  const PORT = +(portArg || 9225);
  const dry = !process.argv.includes('--go');
  const dump = process.argv.includes('--dump');
  const base = `http://127.0.0.1:${PORT}`;
  let pages = [];
  try { pages = (await (await fetch(`${base}/json`)).json()).filter(x => x.type === 'page'); }
  catch (e) { console.error(`[${PORT}] CDP 不可达: ${e}`); process.exit(1); }
  // 2026-11-17 B 取证实锤：机器常挂多个 mobgi 标签（smart-assistant/batch 等），「取第一个」会打到别的页/死渲染进程
  //   （S0 假就绪、点击落空、ev 全 __timeout__）→ 优先瞄准 toutiao-oc/batch 创编页。
  const t = pages.find(p => /toutiao-oc\/batch/.test(p.url || '')) || pages.find(p => /cl\.mobgi\.com/.test(p.url || '')) || pages[pages.length - 1];
  if (!t) { console.error('无 mobgi 页面'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => {
    const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r.result?.result?.value;
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const J2 = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
  try {
    const r = await submitChain({ send, ev, sleep, J: J2, ws, bookName: book, matNames: String(mats || '').split(',').filter(Boolean), dry, dump, acct: 'A', log: console.error });
    console.log(JSON.stringify(r));
    ws.close(); process.exit(0);
  } catch (e) {
    console.error(String((e && e.message) || e));
    try { if (globalThis.__clDumpOnExit) await globalThis.__clDumpOnExit(); } catch {}
    ws.close(); process.exit(e.exit || 2);
  }
}
