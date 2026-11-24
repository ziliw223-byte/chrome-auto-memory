// 巨量入库批量回查（2026-09-29）：node ocean-verify.mjs 书名1 书名2 ...
// 重载库详情读全表匹配每本书名行（须含 都市生活+正常）；缺则重试 3 轮×10s；任一缺失 exit 1
// 2026-10-13 翻页全扫（作者令「要学会翻页」「翻页数字直接点」）：库详情表有分页（ovui：共 234 条/24 页），
//   原版只读第 1 页会把后面的书误判未入库 → 每轮从第 1 页起，点翻页器上的页码数字直跳逐页扫全表；
//   页码不在当前窗口时先点箭头前移窗口再点数字；激活页无进展即停；首屏等表头+数据行出数；首轮打印翻页态诊断
import { platformPage } from './login-window-tab.mjs';
import fs from 'fs';
import { assertOceanScope, assertOceanDetailScope, isOceanLibraryDetail, oceanLibraryDetailUrl } from './ocean-scope-guard.mjs';
import { checkVerifiedSession, probeSessionVersion } from './probe-session-guard.mjs';
import { fileURLToPath as sessionFilePath } from 'node:url';
import { dirname as sessionDir, resolve as sessionResolve } from 'node:path';
const VERIFIED_SESSION = process.env.OCEAN_VERIFIED_SESSION ? JSON.parse(process.env.OCEAN_VERIFIED_SESSION) : null;
if (VERIFIED_SESSION) {
  const checked = await checkVerifiedSession(VERIFIED_SESSION, probeSessionVersion(sessionResolve(sessionDir(sessionFilePath(import.meta.url)), '..')));
  if (!checked.ok) { console.error('已验证巨量会话失效：' + checked.reason + '；未换口/补登/写入'); process.exit(4); }
}

import { envBFile, oceanPort, isT1, libIdOf, libIdNb, acc, tier } from './account.mjs'; // A/B 双账号 2026-10-16；2026-10-21 一类档；libIdNb=A侧NB旧版库
import { probeRenderer, hardRestartPort } from './cdp-heal.mjs'; // 2026-11-09 RCA 根治（同 ocean-add：renderer 僵死 → Page.enable 挂死；批查开跑前自愈）
const BOOKS = process.argv.slice(2);
if (!BOOKS.length) { console.error('用法: node ocean-verify.mjs 书名...'); process.exit(1); }
// 2026-10-09 换账号：ebpid/库ID 读 ocean-env.json（ocean-login.mjs 识别产物），OCEAN_EBPID/OCEAN_LIB 可覆盖
const _envF = new URL('./tmp/' + envBFile(), import.meta.url); // B → ocean-env-b.json（分库）
const _oenv = fs.existsSync(_envF) ? JSON.parse(fs.readFileSync(_envF, 'utf8')) : {};
const OCEAN_LIB_ENV = process.env.OCEAN_LIB || '';
const LIB_ID = OCEAN_LIB_ENV || _oenv.libId, EBPID = process.env.OCEAN_EBPID || _oenv.ebpid, PORT = +(process.env.OCEAN_PORT || oceanPort()); // 2026-10-21 一类档：端口按 档位×账号（原 portOf(9224) 会把一类指到二类端口）
if (!LIB_ID || !EBPID) { console.error('缺 ebpid/商品库ID：先跑 node runner/ocean-login.mjs 识别'); process.exit(1); }
// 2026-10-21 一类档硬校验：同 ocean-add，防拿错/过期分库文件后回查到别的库（会误报「未入库」或误报成功）
// 2026-10-29：A侧NB显式 OCEAN_LIB=旧版库时放行（只读回查；与 WANT_LIB 智擎库不同是预期）
// 2026-10-31 F1b 修（batch-20261031-0205 RCA 实锤：B+NB 回查 LIB_NB_B 被本闸 exit 4 拒掉
//   → 网关 parseVerifyMissing 把全组判 miss）：B 侧同款放行（libIdNb() 已按账号分流 A/B）。
const WANT_LIB = libIdOf();
// 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md §4）：OCEAN_LIB env 显式给定即放行——
//   /api/nb-verify 批查沿 nbIngest 注入 C/客户机 NB 库（cfg.nbLibId/nbEbpId），非 libIdOf() 体系，
//   硬校验须放行防误判串档拒查；原 A/B NB 旧版库特判（libIdNb）成为本条子集。未显式给定时维持旧硬校验不变。
const NB_OK = !!OCEAN_LIB_ENV;
if (WANT_LIB && !NB_OK && String(LIB_ID) !== String(WANT_LIB)) {
  console.error(`[ocean-verify] 一类库 ID 校验不符：env 文件=${LIB_ID}，真源=${WANT_LIB}（分库文件=${envBFile()}，账号=${acc()} 档=${isT1() ? '一类' : '二类'}）——疑似串档，停手问作者`);
  process.exit(4);
}
console.log(`[ocean-verify] 账号=${acc()} 档=${isT1() ? '一类' : '二类'} port=${PORT} 分库=${envBFile()} libId=${LIB_ID}${NB_OK ? '(显式指定库/NB 批查)' : ''}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREPARED_LIBRARY = process.env.OCEAN_PREPARED_LIBRARY === '1';
const getPage = async (targetId = '') => {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  if (PREPARED_LIBRARY) return pages.find(tab => tab.type === 'page' && (!targetId || tab.id === targetId) && isOceanLibraryDetail(tab.url, EBPID, LIB_ID));
  return platformPage(pages, 'https://business.oceanengine.com', targetId);
};
let page = await getPage();
if (PREPARED_LIBRARY && (!page || !VERIFIED_SESSION)) {
  console.error(`回查时巨量商品库详情页未就绪（组织 ${EBPID}，库 ${LIB_ID}）`);
  process.exit(4);
}
if (!page) { console.error('9224 无页面'); process.exit(1); }
// 2026-11-09 RCA 根治（与 ocean-add 同批：9368 renderer 僵死实锤）：回查开跑前（只读零写入）对本跑手要连的
//   target 探 Runtime.evaluate '1'，僵 → hardRestartPort 重拉重取；不自愈（CHROME_AGENT）/重探仍僵 → 维持旧行为。
if (!(await probeRenderer(PORT, { target: page, ms: 8000 }))) {
  if (VERIFIED_SESSION) { console.error('验证会话renderer失效，禁止重启换会话'); process.exit(4); }
  console.error('[heal] 目标页 renderer 无响应 → 硬重启实例自愈');
  const hr = await hardRestartPort(PORT);
  console.error('[heal] ' + hr.msg);
  if (hr.ok) { page = await getPage(); if (!page) { console.error('9224 无页面'); process.exit(1); } }
}
let ws, id = 0; const pending = new Map();
await new Promise(res => { ws = new WebSocket(page.webSocketDebuggerUrl); ws.onopen = res; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
// 2026-10-31 P3 修：补 awaitPromise:true——async IIFE（API 主路页内 fetch）无它则 Promise 无法 byValue → raw=undefined 全 miss；
//   原 UI 路表达式均为同步（非 Promise 直接 resolve），零回归。
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
await send('Page.enable');
const miss = new Set(BOOKS);
// 2026-11-09 两段式改版（NB 全量入库→批末一起回查）：found=书名→{id,name} 命中账；candidates=同名多行待裁决候选
//   （宁缺勿猜：进候选的书不再走 UI 复核取行，最终进契约「缺失」由人裁决）
const found = new Map(), candidates = {};
const readRows = async () => (await ev(`[...document.querySelectorAll('tr')].map(r=>r.innerText.replace(/\\n/g,'|'))`)) || [];
// 翻页器状态：ovui（页码=li.ovui-page-turner__item 的数字文本，激活=--active）为主，antd 兜底
const pagerExpr = `(() => {
  const t = e => (e.innerText || '').trim();
  const turn = document.querySelector('.ovui-page-turner');
  if (turn) {
    const items = [...turn.querySelectorAll(':scope > li')];
    const nums = items.map(li => t(li)).filter(x => /^\\d+$/.test(x)).map(Number);
    const act = items.find(li => li.classList.contains('ovui-page-turner__item--active'));
    const nx = items.find(li => li.querySelector('.ovui-page-turner__next-icon'));
    return { kind: 'ovui', cur: act ? t(act) : '', nums, max: nums.length ? Math.max(...nums) : 0,
             total: (document.querySelector('.ovui-page-total')?.innerText || '').trim() || 'NO-TOTAL',
             nextDis: nx ? nx.classList.contains('ovui-page-turner__item--disabled') : true };
  }
  const ant = document.querySelector('.ant-pagination');
  if (ant) {
    const items = [...ant.querySelectorAll('.ant-pagination-item')];
    const nums = items.map(e => (e.getAttribute('title') || t(e))).filter(x => /^\\d+$/.test(x)).map(Number);
    const act = ant.querySelector('.ant-pagination-item-active');
    return { kind: 'ant', cur: act ? t(act) : '', nums, max: nums.length ? Math.max(...nums) : 0,
             total: 'ANT', nextDis: !!ant.querySelector('.ant-pagination-next.ant-pagination-disabled') };
  }
  return { kind: 'none', cur: '', nums: [], max: 0, total: 'NO-PAGINATION-DOM', nextDis: true };
})()`;
// 点页码数字直跳（返回 clicked/already/shifted[窗口前移]/notfound/none）
const clickPageExpr = n => `(() => {
  const t = e => (e.innerText || '').trim();
  const want = ${JSON.stringify(String(n))};
  const turn = document.querySelector('.ovui-page-turner');
  if (turn) {
    const li = [...turn.querySelectorAll(':scope > li')].find(x => x.classList.contains('ovui-page-turner__item') && t(x) === want);
    if (li) { if (li.classList.contains('ovui-page-turner__item--active')) return 'already'; li.click(); return 'clicked'; }
    const nx = [...turn.querySelectorAll(':scope > li')].find(x => x.querySelector('.ovui-page-turner__next-icon'));
    if (nx && !nx.classList.contains('ovui-page-turner__item--disabled')) { nx.click(); return 'shifted'; }
    return 'notfound';
  }
  const ant = document.querySelector('.ant-pagination');
  if (ant) {
    const it = [...ant.querySelectorAll('.ant-pagination-item')].find(x => (x.getAttribute('title') || t(x)) === want);
    if (it) { if (it.classList.contains('ant-pagination-item-active')) return 'already'; it.click(); return 'clicked'; }
    const nx = ant.querySelector('.ant-pagination-next');
    if (nx && !String(nx.className).includes('disabled')) { nx.click(); return 'shifted'; }
    return 'notfound';
  }
  return 'none';
})()`;
const matchRows = rows => {
  for (const b of [...miss]) {
    if (candidates[b]) continue; // 同名多行待裁决：禁走 UI 复核取行（宁缺勿猜）
    const hit = rows.find(t => t.includes(b));
    if (!hit) continue;
    if (/都市生活/.test(hit) && /正常/.test(hit)) {
      // 2026-11-09 两段式改版：行 ID 提取不到 → 留缺失（宁缺勿猜，禁空 ID 充数）
      const id = hit.match(/\d{15,}/)?.[0] || '';
      if (!id) { console.error('行命中但行 ID 提取不到（留缺失）:', b, '→', hit.replace(/\s+/g, ' ').slice(0, 140)); continue; }
      miss.delete(b); found.set(b, { id, name: b }); console.log('在库:', b, '|', id);
    }
    else console.error('行存在但过滤不符:', b, '→', hit.replace(/\s+/g, ' ').slice(0, 140));  // 分类≠都市生活 或 状态≠正常
  }
};
// ── P3（2026-10-31 作者令优化时间）：API 主路——逐本服务端候选集过滤（<1s/本，原 UI 翻页 4 页 ≈1-2min）──
//   接口复用 ocean-add dupCheck 同款 product/list（productName 服务端过滤，返回集必含精确同名行）；
//   命中判据 = 精确同名 +（cat 空或含都市生活）+（status 空或含正常）；任何不确定（命中但字段不符/接口异常）
//   留 miss 走下方 UI 复核。
//   页面导航一次（页内 fetch 需 business.oceanengine.com 域），全部本复用同页。
if (PREPARED_LIBRARY) await assertOceanDetailScope({ ev }, { ebpid: EBPID, libId: LIB_ID });
else if (VERIFIED_SESSION || process.env.OCEAN_REQUIRE_LIB_ID === '1') await assertOceanScope({ ev, send }, { ebpid: EBPID, libId: LIB_ID, sleep });
const apiListExpr = name => `(async () => { const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||''; const r=await fetch('/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}',{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:JSON.stringify({platformId:'${LIB_ID}',pageSize:50,page:1,reviewStatus:'0',productName:${JSON.stringify(name)}})}); const j=await r.json(); return JSON.stringify({code:j.code,total:(j.data&&j.data.totalCount)||0,hits:((j.data&&j.data.dpaProducts)||[]).filter(x=>String(x.name||'').trim()===${JSON.stringify(name)}).map(x=>({id:x.productID,ot:x.onlineTime==null?'':String(x.onlineTime),cat:(x.category&&x.category.ThirdCategory&&x.category.ThirdCategory.name)||'',status:String(x.status==null?'':x.status)}))}); })()`;
{
  if (!PREPARED_LIBRARY) {
    await send('Page.navigate', { url: oceanLibraryDetailUrl(EBPID, LIB_ID) });
    await sleep(3000);
  }
  for (const b of [...miss]) {
    try {
      const raw = await ev(apiListExpr(b));
      const j = raw ? JSON.parse(raw) : null;
      if (j && j.code === 0) {
        const hs = j.hits || [];
        const ok = hs.filter(x => (!x.cat || /都市生活/.test(x.cat)) && (!x.status || x.status === '1' || /正常/.test(x.status)));
        // status 接口返回枚举 "1"（=UI 文本「正常」，2026-10-31 9287 实测 raw={"status":"1"}）；空/1/含正常 → OK
        if (!ok.length) { if (hs.length) console.error('API 命中但过滤不符（留 UI 复核）:', b, JSON.stringify(hs)); continue; }
        if (ok.length === 1) { miss.delete(b); found.set(b, { id: String(ok[0].id || ''), name: b }); console.log('在库(API):', b, '|', ok[0].id); continue; }
        // 2026-11-09 两段式改版（同 NB 复用档口径）：精确同名 ≥2 合格行 → 按 onlineTime 取最新；
        //   任一行时间字段不可解析 → 待裁决列候选（宁缺勿猜，禁取禁猜），不走 UI 复核
        const timed = ok.filter(x => /^\d+$/.test(x.ot));
        if (timed.length === ok.length) {
          const top = timed.sort((p, q) => Number(q.ot) - Number(p.ot))[0];
          miss.delete(b); found.set(b, { id: String(top.id || ''), name: b });
          console.log('在库(API,同名', ok.length, '行取最新):', b, '|', top.id);
        } else {
          candidates[b] = ok.map(x => String(x.id || ''));
          miss.delete(b); // 不参与 UI 复核与翻页循环（宁缺勿猜）；契约「缺失」由 BOOKS−found 兜底仍会列出
          console.error('同名多行且时间字段不可解析（待裁决，列候选禁取禁猜）:', b, JSON.stringify(ok));
        }
      }
    } catch (e) { console.error('API 查询异常（留 UI 复核）:', b, String(e && e.message || e).slice(0, 80)); }
  }
  if (miss.size) console.error('API 段后仍缺', miss.size, '本 → 回落 UI 复核:', [...miss].join('、'));
}
let pagerLogged = false;
// 2026-10-20 修1（verify-miss 根因=批内行可见延迟 + 全库翻页扫描 600s 超时被强杀）：轮数/页数参数化——
//   OV_ROUNDS 控制刷新轮数，OV_PAGES 可进一步收紧单轮页数。
const OV_ROUNDS = +(process.env.OV_ROUNDS || 4);
// 商品库按时间倒序，每 10 本新入库商品对应一页。
const batchPages = Math.ceil(BOOKS.length / 10);
const OV_PAGES = Math.min(batchPages, Number(process.env.OV_PAGES || batchPages));
for (let round = 0; round < OV_ROUNDS && miss.size; round++) {
  if (!PREPARED_LIBRARY) await send('Page.navigate', { url: oceanLibraryDetailUrl(EBPID, LIB_ID) });
  else await send('Page.reload');
  // 首屏出数等待（表头+至少 1 数据行，最多 20s；原固定 6s 会读到空表）
  let boot = [];
  for (let w = 0; w < 20 && boot.length < 2; w++) { boot = await readRows(); if (boot.length < 2) await sleep(1000); }
  if (PREPARED_LIBRARY) await assertOceanDetailScope({ ev }, { ebpid: EBPID, libId: LIB_ID });
  let scanned = 0, stall = 0, lastAct = '';
  for (; scanned < OV_PAGES && miss.size; scanned++) {
    matchRows(await readRows());
    if (!miss.size || scanned + 1 >= OV_PAGES) break;
    const st = (await ev(pagerExpr)) || { kind: 'none', cur: '', nums: [], max: 0, total: 'EVAL-FAIL', nextDis: true };
    if (!pagerLogged) { console.error('翻页态:', JSON.stringify(st)); pagerLogged = true; }
    if (st.kind === 'none') break;                                   // 无翻页控件=单页全表
    const act = /^\d+$/.test(st.cur) ? Number(st.cur) : 1;
    if (act >= OV_PAGES) break;
    if (act === lastAct) stall++; else { stall = 0; lastAct = st.cur; }
    if (stall >= 4) { console.error('连续', stall, '次激活页无变化，停扫 @', st.cur, '页'); break; }
    if (st.max && act >= st.max && st.nextDis) break;                // 已在末页
    const r = await ev(clickPageExpr(act + 1));
    if (r === 'notfound' || r === 'none') { console.error('点不到页码', act + 1, JSON.stringify(st)); break; }
    if (r === 'shifted') { await sleep(1200); continue; }            // 只是窗口前移，数字下一轮就位
    // clicked → 等激活页码变成目标页（最多 ~8.4s）
    let moved = false;
    for (let w = 0; w < 12; w++) {
      await sleep(700);
      const s2 = (await ev(pagerExpr)) || {};
      if (/^\d+$/.test(s2.cur || '') && Number(s2.cur) === act + 1) { moved = true; break; }
    }
    if (!moved) { console.error('点页码', act + 1, '后激活页未变，停扫'); break; }
  }
  if (!miss.size) break;
  console.error(`第${round + 1}轮扫后仍缺 ${miss.size} 本:`, [...miss].join('、'));
  if (round < OV_ROUNDS - 1) await sleep(10000);
}
// 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md §3.2/§3.3）：批查契约=stdout 单行汇总 JSON
//   {"在库":[{书名,商品行ID,商品行名}…],"缺失":[书名…],"候选":{书名:[行ID…]}}（大数 raw 保真字符串）；
//   **有缺也 exit 0**——缺失书进「缺失」清单由调用方逐书裁决（成功的照送、失败集中呈报），仅连接/接口/库校验
//   异常才非 0（上方各 exit 原样）；原「任一缺失 exit 1」是网关 SKIP_CHECK 时代口径，废除防与「exit 非 0 禁重跑」红线打架。
const summary = {
  在库: BOOKS.filter(b => found.has(b)).map(b => ({ 书名: b, 商品行ID: String(found.get(b).id || ''), 商品行名: found.get(b).name || b })),
  缺失: BOOKS.filter(b => !found.has(b)),
};
if (Object.keys(candidates).length) summary.候选 = candidates;
console.log(JSON.stringify(summary));
if (miss.size) console.error('未入库（进契约「缺失」清单）:', [...miss].join('、'));
console.log('批查完成: 在库', summary.在库.length, '/', BOOKS.length);
ws.close(); process.exit(0);
