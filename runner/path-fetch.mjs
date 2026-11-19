// 阶段4 前置取数跑手（2026-10-13 方案A）：按平台 SOP 取路径参数（pages/...），供 cl-run4 用
// 用法: node runner/path-fetch.mjs <yiyue|qm|gaia> --books '[{"taskId":"t1","bookName":"书名"}]'
// 输出: 末行 JSON {"results":[{"taskId","bookName","promoteUrl","ok","err"}]}
// 退出码: 0 全成功；1 有失败；2 环境/连接异常
// ENV: YY_PORT=9223  GAIA_PORT=9230? 不——gaia 在 9223；QM_PORT=9230（spawn qm-link）
// 取数路径（cl-stage4.json pathSop 实证定稿 2026-10-13）:
//   宜阅: link/list 行「复制链接」→ XHR /api/tenant/link/copy → data.miniprogram_path
//   七猫: spawn qm-link.mjs（推广链接弹窗 → pages/）
//   掌阅: promotion-link-list 行「推广参数」→「复制全部」剪贴板 → 正则 路径参数：(\S+)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawnSync } from 'node:child_process';
import { portOf, cfgName, miniappOf } from './account.mjs'; // A/B 双账号 2026-10-16（B: 9263/9270）；2026-10-17 选应用分档
import { ensurePort } from './ensure-port.mjs'; // 2026-10-16 修：端口按需后本跑手直连口无人拉起（batch-1952 L4 取数 4/4 exit2 根因）

const PLATFORM = process.argv[2] || '';
const bIdx = process.argv.indexOf('--books');
let books = [];
try { books = JSON.parse(process.argv[bIdx + 1] || '[]'); } catch {}
if (!['yiyue', 'qm', 'gaia'].includes(PLATFORM) || !Array.isArray(books) || !books.length) {
  console.error("用法: node runner/path-fetch.mjs <yiyue|qm|gaia> --books '[{\"taskId\":\"t1\",\"bookName\":\"书名\"}]'");
  process.exit(2);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORTS = { yiyue: process.env.YY_PORT || String(portOf(9223)), gaia: process.env.GAIA_PORT || String(portOf(9223)), qm: process.env.QM_PORT || String(portOf(9230)) };
// 端口按需（2026-10-16）：网关 stage4 只 ensure 创量池口，9223/9230 这些取数直连口没人拉 → 跑手自 ensure（DOWN 即按需拉起）
for (const p of [...new Set(Object.values(PORTS))]) await ensurePort(p);
const URL_MATCH = { yiyue: 'yft.onefun.net', gaia: 'gaia.zhangyue.com', qm: 'qimao.com' };
const NAV = { yiyue: 'https://yft.onefun.net/link/list', gaia: 'https://gaia.zhangyue.com/promotion-config/promotion-link-list' };

// ── CDP 底座 ──
async function connect(platform) {
  const pages = (await (await fetch(`http://127.0.0.1:${PORTS[platform]}/json`)).json()).filter(x => x.type === 'page');
  // 严格按平台域匹配，禁止跨平台 fallback（错连会把别的平台 tab 导航走）
  const cand = pages.filter(p => (p.url || '').includes(URL_MATCH[platform]));
  let t = (platform === 'yiyue'
    ? (cand.find(p => (p.url || '').includes('/link/list')) || cand[0])
    : (cand.find(p => (p.url || '').includes('promotion-link-list')) || cand[0]));
  // 端口按需制回归修复（2026-10-17 作者令「修」）：实例被 ensure 新拉起时无平台 tab（宜阅 yy-api 主路
  //   不碰浏览器页面）→ 找不到 tab 就自动开一页（同 9232 知乎「缺页自动开页」口径）。仅对有 NAV 的
  //   平台生效；qm 走 qm-link.mjs 不在此列，保持原报错。
  if (!t && NAV[platform]) {
    const nr = await fetch(`http://127.0.0.1:${PORTS[platform]}/json/new?${encodeURIComponent(NAV[platform])}`, { method: 'PUT' }).catch(() => null);
    const nt = nr && nr.ok ? await nr.json().catch(() => null) : null;
    if (nt && nt.webSocketDebuggerUrl) { t = nt; console.error(`[path-fetch] 无 ${platform} tab → 自动开页 ${NAV[platform]}`); }
  }
  if (!t) throw new Error(`无 ${platform} tab(${URL_MATCH[platform]})`);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
  const clickAt = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(120);
    for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(220); }
  };
  return { ws, send, ev, clickAt };
}

async function navAndWait(ctx, url, readyExpr) {
  await ctx.send('Page.enable', {}).catch(() => {});
  await ctx.send('Page.bringToFront', {}).catch(() => {});
  await ctx.send('Page.navigate', { url });
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (await ctx.ev(readyExpr)) {
      // 等 loading 遮罩消失（导航后立即点击会被 .el-loading-mask/.arco-loading 挡住）
      for (let j = 0; j < 10; j++) {
        const busy = await ctx.ev(`!!document.querySelector('.el-loading-mask,.arco-loading,.el-loading-spinner')`);
        if (!busy) break;
        await sleep(400);
      }
      await sleep(600);
      return true;
    }
  }
  return false;
}

// ── 宜阅：link/list 行「复制链接」→ XHR 响应 miniprogram_path ──
// 登录前置（2026-10-17 作者令「修」，对齐 qm 分支口径）：yft 会话=cookie 不跨重启，端口按需新拉起后
//   导航 /link/list 必被弹回 /login → 旧码 readyExpr 永不真，全书报「link/list 未就绪」（同 batch-1952 七猫病根）。
//   修法=弹回时按 yy-api 案A 口径自动重登：config 凭据原生 setter 填值+JS 点登录、只认落 /data；
//   重登仍失败 → 逐本返回「需人工救援」，不硬救（作者口径：登录救援才临时有头）。
async function yftEnsureLogin(ctx) {
  const onLogin = await ctx.ev(`location.pathname.startsWith('/login') || !!document.querySelector('input[placeholder="用户名"]')`);
  if (!onLogin) return 'already';
  const CFG = JSON.parse(fs.readFileSync(new URL('./' + cfgName('config.json'), import.meta.url)));
  const fill = await ctx.ev(`(async () => {
    const setVal = (el, v) => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    let u = null, p = null; const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      u = document.querySelector('input[placeholder="用户名"]'); p = document.querySelector('input[placeholder="密码"]');
      if (u && p) break; await new Promise(r => setTimeout(r, 200));
    }
    if (!u || !p) return 'no-inputs';
    setVal(u, ${JSON.stringify(CFG.username)}); setVal(p, ${JSON.stringify(CFG.password)});
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.replace(/\\s/g, '').includes('登录'));
    if (!btn) return 'no-button';
    btn.click(); return 'submitted';
  })()`);
  if (fill !== 'submitted') return fill;
  for (let i = 0; i < 45; i++) { // 只认 /data（登录中经中间路由，见 login 不算败也不算成）
    const p2 = await ctx.ev('location.pathname').catch(() => null);
    if (p2 === '/data') return 'relogin';
    await sleep(400);
  }
  return 'failed';
}
async function fetchYiyue(list) {
  const ctx = await connect('yiyue');
  // 页面加载即算就绪；tbody 可能要选应用后才出现
  let ok = await navAndWait(ctx, NAV.yiyue, `document.body && (document.body.innerText||'').includes('推广链接')`);
  if (!ok) {
    const st = await yftEnsureLogin(ctx); // 登录前置：弹回 /login 即自动重登（案A 口径）
    console.error(`[path-fetch] yft 登录态检测=${st}`);
    if (st === 'already') { ctx.ws.close(); return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: 'link/list 未就绪' })); }
    if (st !== 'relogin') { ctx.ws.close(); return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: 'yft 登录态失效需人工救援(' + st + ')' })); }
    ok = await navAndWait(ctx, NAV.yiyue, `document.body && (document.body.innerText||'').includes('推广链接')`);
  }
  if (!ok) { ctx.ws.close(); return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: '重登后 link/list 仍不可用' })); }
  // 选应用（2026-10-17 修：旧判据=「无行才选」有坑——9263 残留上次选中的 A 应用「指梦宜倾」有行 →
  //   跳过选应用 → 查的是错应用的表。改按「当前应用名≠目标」强制选，A/B 分档 miniappOf('宜阅')）
  const APP = miniappOf('宜阅');
  const curApp = await ctx.ev(`(document.querySelector('.el-select__wrapper')||{}).innerText||''`);
  if (!String(curApp).trim().startsWith(APP)) {
    const pt = await ctx.ev(`(() => { const combo=document.querySelector('.el-select__wrapper'); if(!combo) return null; const r=combo.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
    if (pt) {
      await ctx.clickAt(pt.x, pt.y);
      await sleep(900);
      const opt = await ctx.ev(`(() => { const o=[...document.querySelectorAll('li,[role="option"]')].find(el=>el.textContent.trim().startsWith('${APP}')); if(!o) return null; o.scrollIntoView({block:'center'}); const r=o.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}; })()`);
      if (opt) { await ctx.clickAt(opt.x, opt.y); await sleep(1500); }
      // 等列表加载 + 遮罩退去
      for (let i = 0; i < 20; i++) { await sleep(500); if (await ctx.ev(`!!document.querySelector('.el-table__body-wrapper tbody tr')`)) break; }
    }
  }
  // 应用错配硬校验（选不上/选错 → 整批阻断，绝不拿错应用的 path 交付）
  let finalApp = String(await ctx.ev(`(document.querySelector('.el-select__wrapper')||{}).innerText||''`)).trim();
  if (!finalApp.startsWith(APP)) {
    // fallback（2026-10-19，与 yy-api 案a 同口径）：UI 下拉点不中时改走 API 按名命中 app_id 回写 localStorage + 刷新页面
    const fix = await ctx.ev(`(async () => {
      try {
        const ls = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k) || ''; if (/token/i.test(k) && v.length > 20) ls.token = v; }
        if (!ls.token) { const u = localStorage.getItem('userInfo') || ''; const m = u.match(/"token"\\s*:\\s*"([^"]{20,})/); if (m) ls.token = m[1]; }
        if (!ls.token) return 'no-token';
        const cur = localStorage.getItem('app_id') || '';
        const res = await fetch('/api/tenant/biz/app/list', { headers: { 'applet-access-token': ls.token, 'app-id': cur } });
        const j = await res.json().catch(() => null);
        const apps = (j && j.data) || [];
        const app = apps.find(a => String(a.app_name || '').startsWith(${JSON.stringify(APP)}));
        if (!app) return 'no-app:' + apps.map(a => a.app_name).slice(0, 8).join('/');
        if (String(app.app_id) !== cur) { localStorage.setItem('app_id', String(app.app_id)); return 'rewritten:' + app.app_id; }
        return 'already';
      } catch (e) { return 'exc:' + (e && e.message); }
    })()`);
    console.error(`[path-fetch] 应用 fallback: ${fix}`);
    if (String(fix).startsWith('rewritten')) {
      await ctx.ev(`location.reload()`);
      for (let i = 0; i < 24; i++) { await sleep(500); if (await ctx.ev(`!!document.querySelector('.el-table__body-wrapper tbody tr')`)) break; }
      finalApp = String(await ctx.ev(`(document.querySelector('.el-select__wrapper')||{}).innerText||''`)).trim();
    }
  }
  if (!finalApp.startsWith(APP)) { ctx.ws.close(); return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: '应用错配: 当前=' + finalApp.slice(0, 20) + ' 需=' + APP })); }
  // patch XHR：捕获 /link/copy 响应（应用自身请求带完整鉴权，裸 fetch 无 token）
  await ctx.ev(`(() => {
    window.__copyResp = null;
    if (!window.__xhrPatched) {
      const OOpen = XMLHttpRequest.prototype.open, OSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(m,u,...r){ this.__u = String(u); return OOpen.call(this,m,u,...r); };
      XMLHttpRequest.prototype.send = function(...a){
        this.addEventListener('load', function(){ if (this.__u && this.__u.includes('/link/copy')) window.__copyResp = this.responseText; });
        return OSend.apply(this, a);
      };
      window.__xhrPatched = true;
    }
    return 1;
  })()`);
  const results = [];
  for (const b of list) {
    try {
      // ── 取 linkId：优先用 L1 契约传入的 FG（=link_id，最准）；缺失才搜索表格按书名定位行拿链接ID ──
      let linkId = String(b.linkId || '').trim();
      if (!linkId) {
        // 按书名搜索过滤（治 no-row：link/list 分页，老链被翻页翻走，旧码只扫当前页必 no-row）
        const sfill = await ctx.ev(`(() => { const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; const inp=[...document.querySelectorAll('input')].find(x=>x.placeholder==='书籍名称'); if(!inp) return 'no-search'; s.call(inp, ${JSON.stringify(b.bookName)}); inp.dispatchEvent(new Event('input',{bubbles:true})); return 'ok'; })()`);
        if (sfill !== 'ok') { results.push({ ...b, promoteUrl: '', ok: false, err: 'no-search-box' }); continue; }
        await sleep(300);
        await ctx.ev(`(() => { const btn=[...document.querySelectorAll('button')].find(x=>(x.innerText||'').trim()==='查询'); if(btn) btn.click(); return 1; })()`);
        await sleep(1800);
        let rowHit = null;
        for (let i = 0; i < 8 && !rowHit; i++) {
          rowHit = await ctx.ev(`(() => {
            const heads=[...document.querySelectorAll('.el-table__header-wrapper th')].map(t=>t.innerText.trim());
            const li=heads.indexOf('链接ID'); if(li<0) return {err:'no-col'};
            const rows=[...document.querySelectorAll('.el-table__body-wrapper tbody tr')];
            const row=rows.find(r=>r.innerText.includes(${JSON.stringify(b.bookName)}));
            if(!row) return {err:'no-row', n:rows.length};
            const td=row.querySelectorAll('td')[li];
            return {linkId: td?td.innerText.trim():''};
          })()`);
          if (rowHit && rowHit.err === 'no-row') { await sleep(500); continue; }
          break;
        }
        if (!rowHit || rowHit.err || !rowHit.linkId) { results.push({ ...b, promoteUrl: '', ok: false, err: (rowHit && rowHit.err) || 'linkId 空' }); continue; }
        linkId = String(rowHit.linkId);
      }
      // ── 直调 /tenant/link/copy?link_id=<linkId> 取 miniprogram_path（2026-10-19 根治锁错行）：
      //    实证该接口鉴权头=applet-access-token(localStorage 运行时读)+app-id，带齐即按 link_id 精确返回、
      //    彻底绕开脆弱的 UI 找行+点按钮（旧坐标/JS 点击会漂移点到隔壁行，实测锁 104548 却取回 104547/104526）。
      //    裸 fetch/裸 XHR 无头会回 1104/1100——必须带这两头。token 不落盘不回显。
      const got = await ctx.ev(`(async () => {
        let tok=localStorage.getItem('applet-access-token');
        if(!tok){const u=localStorage.getItem('userInfo')||'';const m=u.match(/"token"\\s*:\\s*"([^"]{20,})/);if(m)tok=m[1];}
        if(!tok) return {err:'no-token'};
        const appId=localStorage.getItem('app_id')||'';
        const r=await fetch('/api/tenant/link/copy?link_id=' + ${JSON.stringify(linkId)}, {headers:{'applet-access-token':tok,'app-id':appId}});
        const j=await r.json().catch(()=>null);
        if(!j) return {err:'bad-json'};
        const path=(j.data&&j.data.miniprogram_path)||'';
        // 保险：返回 path 里的 link_id 必须等于请求的 linkId，防串链
        const m=/link_id=(\\d+)/.exec(path);
        if(path && m && m[1]!==${JSON.stringify(linkId)}) return {err:'link_id-mismatch:'+m[1]};
        return {path, code:j.code};
      })()`);
      if (!got || got.err) { results.push({ ...b, promoteUrl: '', ok: false, err: (got && got.err) || 'copy 无响应', linkId }); continue; }
      const path = got.path || '';
      results.push({ ...b, promoteUrl: path, ok: !!path, err: path ? '' : ('miniprogram_path 空 code=' + got.code), linkId });
    } catch (e) { results.push({ ...b, promoteUrl: '', ok: false, err: String(e.message || e).slice(0, 120) }); }
  }
  ctx.ws.close();
  return results;
}

// ── 七猫：spawn qm-link.mjs（已固化跑手；需 tmp/qm-env.json，L1 刚跑过必在） ──
// ⚠️ 2026-10-26 根治（作者令「找到原因-根治问题」；batch-20261026-2210-B 42 本 L4 全灭实锤）：
//   病灶=原实现把**整批书一次性**塞给 qm-link 串行跑，而 spawnSync timeout 写死 180s ——
//   qm-link 逐本「搜索→点查看→读弹窗」实测 ~5.3s/本（含 FG 未命中回落书名搜 ~11s/本），
//   42 本必超 180s → 子进程被 SIGTERM 杀 → r.status=null 且 stdout 为空（qm-link 只在最后打一行 JSON）
//   → 每本书都拿到 `qm-link 无结果 exit=null`、全批连坐（A 批只 3 本 16s 内跑完故未暴露）。
//   三层修：①按 5 本/批分批 spawn ②超时按本数放大（45s+30s×本数，下限 120s）③逐批独立结算，
//   某批失败只挂该批本、绝不连坐其余批。结果合并后按 taskId/书名回填，接口与下游逐字节不变。
const QM_CHUNK = Math.max(1, +(process.env.QM_LINK_CHUNK || 5));
const QM_CHUNK_TIMEOUT = n => Math.max(120000, 45000 + 30000 * n); // 实测 5.3s/本、回落双搜 11s/本 → 30s/本 富余
async function fetchQm(list) {
  // 登录态前置（2026-10-16 作者令「改」，层②）：9230 单口会话可失效（停登录页）而 L1 池克隆是另一副会话，
  //   qm-link 不登录导航列表页必弹回登录 → exit 2。qm-env=内建自动登录（授权清单内），先登稳再取数。
  const env = spawnSync(process.execPath, [fileURLToPath(new URL('./qm-env.mjs', import.meta.url))], {
    cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8', timeout: 240000,
    env: { ...process.env, QM_PORT: PORTS.qm },
  });
  if (env.status !== 0) {
    const e2 = ((env.stderr || '') + (env.stdout || '')).trim().slice(-160);
    return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: 'qm-env exit=' + env.status + ' ' + e2 }));
  }
  // 2026-10-19 修（作者令「修之后补跑」）：显式传 {bookName,fg}（fg=网关 task.fgId 本账号真值）。
  //   旧路只传书名 → qm-link 回读 tmp/qm-handoff-<书名>.json 取 FG，而该文件名不分账号（A/B 对发同书互覆）
  //   → 拿对方账号的 FG 去本账号列表搜 → row-not-found（batch-20261019-2132 三条失败全部由此而来）。
  const results = [];
  const chunks = [];
  for (let i = 0; i < list.length; i += QM_CHUNK) chunks.push(list.slice(i, i + QM_CHUNK));
  console.error(`[qm-link] ${list.length} 本 → ${chunks.length} 批（${QM_CHUNK} 本/批，逐批独立结算防连坐）`);
  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./qm-link.mjs', import.meta.url)), '--pairs', JSON.stringify(chunk.map(b => ({ bookName: b.bookName, fg: b.linkId || '' })))], {
      cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8',
      timeout: QM_CHUNK_TIMEOUT(chunk.length),   // 端口显式透传：保证 qm-link 连的=本跑手 ensure 的口（A/B 分账防分叉）
      env: { ...process.env, QM_PORT: PORTS.qm },
    });
    const out = (r.stdout || '').trim();
    let parsed = null;
    try { parsed = JSON.parse(out); } catch {}
    const arr = parsed ? (Array.isArray(parsed) ? parsed : [parsed]) : [];
    const chunkErr = r.signal ? `qm-link 第${ci + 1}/${chunks.length} 批被杀(signal=${r.signal}，超时${Math.round(QM_CHUNK_TIMEOUT(chunk.length) / 1000)}s)` : `qm-link 第${ci + 1}/${chunks.length} 批 exit=${r.status}`;
    for (const b of chunk) {
      const hit = arr.find(x => x.bookName === b.bookName) || arr.find(x => (x.error === undefined) && b.bookName.startsWith(String(x.bookName || '').slice(0, 6)));
      const pu = hit && hit.promoteUrl || '';
      results.push({ ...b, promoteUrl: pu, ok: !!pu, err: pu ? '' : (hit && hit.error || `${chunkErr} 无结果 ${out.slice(-120)}`) });
    }
    console.error(`[qm-link] 第 ${ci + 1}/${chunks.length} 批（${chunk.length} 本）${r.signal ? '被杀 ' + r.signal : 'exit=' + r.status}，累计结果 ${results.length}`);
  }
  return results;
}

// ── 掌阅：API 直取（2026-10-13 数据层改造，废除 UI 点击）──
// 背景：旧实现靠 DOM 找行，导航后「应用」筛选回到账号默认（云华书局），夏叶书楼的行根本不在表里
//（p1/p2/p5 no-row），还撞上别人应用的同名书行（p3 假成功拿错渠道）。
// 新实现：页内 fetch（携带页面 localStorage token，token 不出页面上下文）：
//   1) POST /gaia/v1/open_api/price/book/link/list 按 application_uniq_id=夏叶书楼 过滤（应用隔离在服务端）
//   2) 按书名精确匹配，多行（历史重复建链）取 created_at 最新（与 gaia-run1 Phase2 倒序命中口径一致）
//   3) GET /gaia/v1/open_api/price/book/link/invert_config?id=<行id> 取 start_page+start_params 拼 promoteUrl
// ENV: GAIA_APP=xiayeshulou_mini_wx（默认夏叶书楼，可覆盖）
const GAIA_APP = process.env.GAIA_APP || 'xiayeshulou_mini_wx';
async function fetchGaia(list) {
  const ctx = await connect('gaia');
  // 需要任意一个 gaia.zhangyue.com 页面上下文（同源 fetch 带 localStorage token）；不在则导航一次
  let onGaia = String(await ctx.ev(`location.hostname === 'gaia.zhangyue.com' && !location.pathname.startsWith('/login')`)) === 'true';
  if (!onGaia) {
    const ok = await navAndWait(ctx, NAV.gaia, `location.hostname === 'gaia.zhangyue.com'`);
    onGaia = ok;
  }
  if (!onGaia) { ctx.ws.close(); return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: 'gaia 页面不可用（未登录/未就绪）' })); }
  const raw = String(await ctx.ev(`(async () => {
    const token = localStorage.getItem('token') || localStorage.getItem('zyToken');
    if (!token) return '{"err":"no-token"}';
    // 2026-11-07 Bearer 前缀审计加固：幂等归一（已带前缀不重复加），防 localStorage 若存带前缀值则双重
    const H = {'Content-Type':'application/json','Authorization':/^Bearer\\s/i.test(token)?token:'Bearer '+token};
    let uid = null, rid = null;
    try { const u = await fetch('/gaia/v1/open_api/user', {headers:H}).then(r=>r.json()); uid = u.body && u.body.id; rid = u.body && u.body.agent_id; } catch {}
    if (!uid || !rid) return '{"err":"user 接口取不到 uid/rid"}';
    const want = ${JSON.stringify(list.map(b => b.bookName))};
    const all = [];
    for (let page = 1; page <= 20; page++) {
      const r = await fetch('/gaia/v1/open_api/price/book/link/list', {method:'POST', headers:H, body: JSON.stringify({reseller_id:[+rid], application_uniq_id:[${JSON.stringify(GAIA_APP)}], users:[+uid], page, size:50, limit:50, book_id:[]})}).then(r=>r.json());
      if (r.code !== 0 || !r.body || !Array.isArray(r.body.list) || !r.body.list.length) { if (page===1) return JSON.stringify({err:'link/list code='+r.code+' msg='+r.msg}); break; }
      all.push(...r.body.list.map(x => ({id:x.id, channel_id:x.channel_id, book_id:x.book_id, book_name:String(x.book_name||'').replace(/[《》]/g,''), name:x.name, created_at:x.created_at})));
      const total = r.body.total_count || r.body.total || 0;
      if (all.length >= total) break;
    }
    // 每本书取 created_at 最新的一行
    const picked = {};
    for (const w of want) {
      const c = all.filter(r => r.book_name === w || r.name.includes(w)).sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
      picked[w] = c[0] || null;
    }
    const out = {};
    for (const w of want) {
      const row = picked[w];
      if (!row) { out[w] = {err:'no-row', n:all.length}; continue; }
      const cfg = await fetch('/gaia/v1/open_api/price/book/link/invert_config?id=' + row.id, {headers:H}).then(r=>r.json()).catch(e => ({code:-1, msg:String(e).slice(0,80)}));
      const body = cfg && cfg.body || {};
      // start_page 尾部可能自带 '?'（夏叶书楼如此，云华没有）——归一化后拼接，杜绝双问号
      const pu = body.start_page && body.start_params ? (String(body.start_page).replace(/\\?+$/,'') + '?' + String(body.start_params).replace(/^\\?+/,'')) : '';
      out[w] = pu ? {promoteUrl: pu, channel_id: row.channel_id, row_id: row.id, created_at: row.created_at} : {err:'invert_config 无路径 code='+(cfg&&cfg.code)+' msg='+String(cfg&&cfg.msg||'').slice(0,60), channel_id: row.channel_id};
    }
    return JSON.stringify(out);
  })()`));
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch {}
  if (!parsed || parsed.err) return list.map(b => ({ ...b, promoteUrl: '', ok: false, err: (parsed && parsed.err) || '页内取数解析失败:' + raw.slice(0, 80) }));
  ctx.ws.close();
  return list.map(b => {
    const hit = parsed[b.bookName];
    const pu = hit && hit.promoteUrl || '';
    return { ...b, promoteUrl: pu, ok: !!pu, err: pu ? '' : ((hit && hit.err) || '无结果') };
  });
}

// ── 主流程 ──
let results;
if (PLATFORM === 'yiyue') results = await fetchYiyue(books);
else if (PLATFORM === 'qm') results = await fetchQm(books);
else results = await fetchGaia(books);

console.log(JSON.stringify({ results }));
process.exit(results.every(r => r.ok) ? 0 : 1);
