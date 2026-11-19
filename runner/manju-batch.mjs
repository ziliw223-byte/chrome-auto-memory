#!/usr/bin/env node
// manju-batch.mjs — 抖小-汪自立-漫剧库 批量添加（独立项目；明细真源 docs/任务明细-漫剧上库.md）
//
// 用法（D 机）: ~/.local/node25/bin/node runner/manju-batch.mjs <清单.tsv> [--dry]
//   清单=每行「专辑ID<TAB>短剧名」；--dry=逐本 DRY 冒烟零保存
// 流程：逐本 spawn manju-add.mjs（SKIP_CHECK=1 保存即走）→ 批末统一翻页回查 → 汇总落盘
// 纪律：逐本失败不中断（记账继续）；exit 3 未登录=立即停批；单本超时 120s 强杀记失败
// exit 9=保存结果未明(5xx/响应丢失) → 批末回读裁决，未命中等满 180s 最小窗后至多补救一次（补救=重 spawn manju-add，靠其③同名预检当回读闸）
// 结果字段：t9=exit9 时刻戳 / readback=回读命中 / rescue={exit,ms,err} 补救记录
// 结果 JSON：runner/tmp/manju-batch-result-<ts>.json（含逐本 exit/契约/回查 productID）
// stdout=汇总块（计数+失败明细+回查缺失），逐本进度走 stderr

const { spawn } = await import('node:child_process');
const fs = await import('node:fs');
const path = await import('node:path');

const LIST = String(process.argv[2] || '');
const DRY = process.argv.includes('--dry');
if (!LIST || !fs.existsSync(LIST)) { console.error('用法: manju-batch.mjs <清单.tsv> [--dry]'); process.exit(2); }
const ADD = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/%20/g, ' ')), 'manju-add.mjs');
const PORT = +(process.env.MANJU_PORT || 9286);
const EBPID = process.env.MANJU_EBPID || '1867790684473355';
const LIB = process.env.MANJU_LIB || '1966373005821734';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error(...a);
const RESCUE_MIN_WINDOW_MS = 180000; // exit9 批末回读未命中 → 补救前必须等满的最小窗（索引滞后兜底）

// ---- 解析清单 ----
const items = [];
const bad = [];
const seenId = new Set(), seenName = new Set();
fs.readFileSync(LIST, 'utf8').split('\n').forEach((line, i) => {
  const t = line.replace(/\r$/, '');
  if (!t.trim()) return;
  const [id, ...rest] = t.split('\t');
  const name = rest.join('\t').trim();
  const idx = items.length + bad.length + 1;
  if (!/^\d{10,25}$/.test(String(id || '').trim()) || !name) { bad.push({ line: i + 1, raw: t.slice(0, 80) }); return; }
  const iid = id.trim();
  if (seenId.has(iid) || seenName.has(name)) { bad.push({ line: i + 1, raw: t.slice(0, 80), why: '重复ID或书名' }); return; }
  seenId.add(iid); seenName.add(name);
  items.push({ idx: items.length + 1, id: iid, name });
});
log(`[batch] 清单解析：有效 ${items.length} 本，剔除 ${bad.length} 行`, bad.length ? JSON.stringify(bad) : '');
if (!items.length) { console.error('清单无有效行'); process.exit(2); }

// ---- 逐本 spawn manju-add ----
const results = [];
let aborted = false;
for (const it of items) {
  if (aborted) { results.push({ ...it, exit: null, result: '未执行(前本未登录停批)' }); continue; }
  const t0 = Date.now();
  const out = await new Promise(resolve => {
    const env = { ...process.env, SKIP_CHECK: DRY ? '0' : '1' };
    if (DRY) env.DRY = '1';
    const ch = spawn(process.execPath, [ADD, it.id, it.name], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let so = '', se = '';
    ch.stdout.on('data', d => { so += d; });
    ch.stderr.on('data', d => { se += d; });
    const timer = setTimeout(() => { ch.kill('SIGKILL'); }, 120000);
    ch.on('close', code => { clearTimeout(timer); resolve({ code, so, se }); });
    ch.on('error', e => { clearTimeout(timer); resolve({ code: -1, so, se: String(e) }); });
  });
  const ms = Date.now() - t0;
  let contract = null;
  const lastLine = out.so.trim().split('\n').filter(Boolean).pop() || '';
  try { const j = JSON.parse(lastLine); if (j && j.短剧名) contract = j; } catch {}
  const errTail = out.se.trim().split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300);
  let result;
  if (out.code === 0 && contract) result = contract.结果 || '成功';
  else if (out.code === 0) result = DRY ? 'DRY冒烟通过' : '成功(无契约行)';
  else if (out.code === 2) result = '重复跳过';
  else if (out.code === 3) { result = '未登录(停批)'; aborted = true; }
  else if (out.code === 4) result = '书名与专辑ID不符(未建)';
  else if (out.code === 5) result = '剧集查询失败(未建)';
  else if (out.code === 6) result = '传图失败(未建)';
  else if (out.code === 7) result = '保存被拒(未建)';
  else if (out.code === 9) result = '保存结果未明(待批末回读裁决)';
  else result = `异常exit=${out.code}`;
  results.push({ ...it, exit: out.code, result, ms, contract, err: out.code === 0 ? '' : errTail, t9: out.code === 9 ? Date.now() : null });
  log(`[batch] ${it.idx}/${items.length} exit=${out.code} ${ms}ms ${result} :: ${it.name}`);
}

// ---- 批末统一回查（翻页扫全库按名精确匹配）----
let verify = { rounds: 0, found: [], missing: [] };
if (!DRY) {
  let want = new Map(results.filter(r => r.exit === 0 || r.exit === 2 || r.exit === 9).map(r => [r.name, r]));
  if (want.size) {
    const nt = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(nt.webSocketDebuggerUrl);
    let id = 0; const pend = new Map(); let dead = null;
    const killAll = r => { dead = r; for (const [, p] of pend) p.reject(new Error(r)); pend.clear(); };
    ws.onclose = () => killAll('ws-closed');
    ws.onerror = () => killAll('ws-error');
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); p.resolve(m); } };
    const send = (m, p = {}) => new Promise((res, rej) => {
      if (dead) return rej(new Error(dead));
      const i = ++id; const to = setTimeout(() => { pend.delete(i); rej(new Error('send-timeout')); }, 30000);
      pend.set(i, { resolve: v => { clearTimeout(to); res(v); } });
      ws.send(JSON.stringify({ id: i, method: m, params: p }));
    });
    const evRaw = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      return r.result?.result?.value ?? null;
    };
    const ev = async expr => { for (let i = 0; i < 3; i++) { try { return await evRaw(expr); } catch (e) { if (dead) throw e; await sleep(3000); } } return null; };
    await send('Runtime.enable').catch(() => {});
    await send('Page.enable').catch(() => {});
    await send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/library/${LIB}/product/new?ebpid=${EBPID}&originPage=2&storeType=43` });
    // 落地轮询
    for (let i = 0; i < 40; i++) { const h = String(await ev('location.href') || ''); if (/product\/new/.test(h) && i >= 2) break; await sleep(500); }
    const jf = async (body) => String(await ev(`(async () => {
      const csrf=(document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('csrftoken='))||'').slice(10)||'';
      const r=await fetch('/api/ebp/macro_asset/platform_dpa/product/list?ebpid=${EBPID}',{method:'POST',headers:{'Content-Type':'application/json','x-csrftoken':csrf},credentials:'include',body:${JSON.stringify(JSON.stringify(body))}});
      const t=await r.text(); try{return JSON.stringify({status:r.status,j:JSON.parse(t)});}catch{return JSON.stringify({status:r.status,raw:String(t).slice(0,200)});}
    })()`));
    const sweep = async () => {
      const rows = [];
      for (let pg = 1; pg <= 30; pg++) {
        const raw = await jf({ platformId: LIB, pageSize: 100, page: pg, reviewStatus: '0' });
        let j = null; try { j = JSON.parse(raw); } catch {}
        const arr = (j && j.j && j.j.data && j.j.data.dpaProducts) || [];
        rows.push(...arr);
        const total = j && j.j && j.j.data && j.j.data.totalCount;
        if (!arr.length || rows.length >= (total || Infinity)) break;
      }
      const byName = new Map(rows.map(r => [String(r.name || '').trim(), r]));
      const found = [], missing = [];
      for (const [name, r] of want) {
        const row = byName.get(name.trim());
        if (row) found.push({ name, productID: String(row.productID), cat: [row.category?.firstCategory?.name, row.category?.subCategory?.name, row.category?.ThirdCategory?.name].join('/'), gender: String(row.profession?.playletGender ?? ''), playletId: row.profession?.playletId ?? '' });
        else missing.push(name);
      }
      const cnt = new Map();
      for (const r of rows) { const k = String(r.name || '').trim(); cnt.set(k, (cnt.get(k) || 0) + 1); }
      const dups = [...cnt.entries()].filter(([, c]) => c > 1).map(([name, count]) => ({ name, count }));
      return { found, missing, totalRows: rows.length, dups };
    };
    await sleep(45000); // 保存后索引滞后兜底
    for (let round = 1; round <= 4; round++) {
      verify.rounds = round;
      const s = await sweep();
      verify.found = s.found; verify.missing = s.missing; verify.totalRows = s.totalRows;
      log(`[batch] 回查第${round}轮：命中 ${s.found.length}/${want.size}，库总行 ${s.totalRows}`);
      if (!s.missing.length) break;
      if (round < 4) await sleep(20000);
    }

    // ---- 裁决（RCA 2026-11-02）：exit9 批末回读 → 命中归一 / 未命中至多补救一次 / 终末 sweep 定格 ----
    const had9 = results.some(r => r.t9 != null || r.readback || r.rescue);
    if (had9) {
      // ① 回读命中：exit9 的本已在库 → 视为已保存（err 保留），不补救
      for (const r of results) {
        if (r.exit !== 9) continue;
        const f = verify.found.find(x => String(x.name).trim() === String(r.name).trim());
        if (f) { r.exit = 0; r.readback = true; r.result = '已保存(回读命中·5xx后)'; log(`[batch] 5xx回读命中：${r.name}`); }
      }
      // ② 补救：仅仍未命中者；每本至多一次禁循环；aborted 跳过；子进程继承 MANJU_SIM_5XX 则恒不发 save
      if (!aborted) {
        for (const r of results) {
          if (aborted) break;
          if (r.exit !== 9) continue;
          const wait = Math.max(0, RESCUE_MIN_WINDOW_MS - (Date.now() - r.t9));
          if (wait > 0) { log(`[batch] 补救等待 t9+180s 最小窗（${Math.round(wait / 1000)}s）:: ${r.name}`); await sleep(wait); }
          const tR = Date.now();
          const rs = await new Promise(resolve => {
            const env = { ...process.env, SKIP_CHECK: '1' };
            const ch = spawn(process.execPath, [ADD, r.id, r.name], { env, stdio: ['ignore', 'pipe', 'pipe'] });
            let so = '', se = '';
            ch.stdout.on('data', d => { so += d; });
            ch.stderr.on('data', d => { se += d; });
            const timer = setTimeout(() => { ch.kill('SIGKILL'); }, 120000);
            ch.on('close', code => { clearTimeout(timer); resolve({ code, so, se }); });
            ch.on('error', e => { clearTimeout(timer); resolve({ code: -1, so, se: String(e) }); });
          });
          const rMs = Date.now() - tR;
          const rErr = rs.se.trim().split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300);
          r.rescue = { exit: rs.code, ms: rMs, err: rs.code === 0 ? '' : rErr };
          if (rs.code === 0) { r.exit = 0; r.result = '已保存(补救)'; }
          else if (rs.code === 2) { r.exit = 0; r.readback = true; r.result = '已保存(回读命中·补救预检)'; }
          else if (rs.code === 3) { r.exit = 3; r.result = '未登录(停批)'; aborted = true; }
          else if (rs.code === 9) { r.result = '保存结果未明(补救后仍未建)'; }
          else { r.result = `补救失败(exit=${rs.code})`; }
          log(`[batch] 补救 exit=${rs.code} ${rMs}ms ${r.result} :: ${r.name}`);
        }
      }
      // ③ 终末 sweep：重建 want（含仍未定的 exit9），最多 3 轮×20s 直至 missing 空，定格 verify.dups
      want = new Map(results.filter(r => r.exit === 0 || r.exit === 2 || r.exit === 9).map(r => [r.name, r]));
      for (let round = 1; round <= 3; round++) {
        verify.rounds = round;
        const s = await sweep();
        verify.found = s.found; verify.missing = s.missing; verify.totalRows = s.totalRows; verify.dups = s.dups;
        log(`[batch] 终末回查第${round}轮：命中 ${s.found.length}/${want.size}，库总行 ${s.totalRows}`);
        if (!s.missing.length) break;
        if (round < 3) await sleep(20000);
      }
    }
    try { ws.close(); } catch {}
    try { await fetch(`http://127.0.0.1:${PORT}/json/close/${nt.id}`); } catch {}
  }
}

// ---- 汇总落盘 + stdout ----
const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const summary = {
  list: LIST, dry: DRY, startedAt: new Date(Date.now() - results.reduce((s, r) => s + (r.ms || 0), 0)).toISOString(),
  counts: {
    total: items.length,
    已保存: results.filter(r => r.result.startsWith('已保存')).length,
    成功: results.filter(r => r.result === '成功' || r.result === '成功(无契约行)').length,
    重复跳过: results.filter(r => r.result === '重复跳过').length,
    失败: results.filter(r => r.exit !== 0 && r.exit !== 2).length,
    未执行: results.filter(r => r.exit === null).length,
    解析剔除: bad.length,
  },
  verify,
  results,
};
const outPath = path.join(path.dirname(LIST), `manju-batch-result-${ts}.json`);
fs.writeFileSync(outPath, JSON.stringify(summary, null, 1));
log(`[batch] 结果落盘 ${outPath}`);

const failed = results.filter(r => r.exit !== 0 && r.exit !== 2);
const lines = [];
lines.push('----- 漫剧批量汇总 -----');
let head = `清单 ${items.length} 本（剔除 ${bad.length}） | 已保存 ${summary.counts.已保存} | 重复跳过 ${summary.counts.重复跳过} | 失败 ${summary.counts.fails ?? failed.length} | 未执行 ${summary.counts.未执行}`;
const nReadback = results.filter(r => r.readback).length;
const nRescue = results.filter(r => r.rescue).length;
if (nReadback || nRescue) head += ` | 5xx回读命中 ${nReadback} | 补救 ${nRescue}`;
lines.push(head);
if (!DRY) lines.push(`批末回查：命中 ${verify.found?.length ?? 0} / 缺失 ${verify.missing?.length ?? 0}（库总行 ${verify.totalRows ?? '-'}）`);
if (failed.length) { lines.push('⚠ 失败明细：'); for (const f of failed) lines.push(`  ${f.idx}. ${f.id} ${f.name} → exit=${f.exit} ${f.result} ${f.err || ''}`); }
if (verify.missing?.length) { lines.push('⚠ 回查缺失：'); for (const m of verify.missing) lines.push(`  ${m}`); }
if (verify.dups?.length) { lines.push('⚠ 同名重复行（需人工核对/手删）：'); for (const d of verify.dups) lines.push(`  ${d.name} × ${d.count}`); }
if (bad.length) { lines.push('⚠ 清单剔除行：'); for (const b of bad) lines.push(`  行${b.line} ${b.why || ''} ${b.raw}`); }
lines.push(`结果文件：${outPath}`);
console.log(lines.join('\n'));
process.exit(failed.length || (verify.missing && verify.missing.length) ? 1 : 0);
