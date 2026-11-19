#!/usr/bin/env node
// runner/l5-dispatch.mjs —— L5 平台免费内容 · 六机调度共享引擎（单一真源）
// 来源：runner/tmp/free-orch2.mjs 抽取（2026-11-12 作者批准执行 T1）；CLI 薄壳与 cust-watch 面板共用本模块。
// 语义红线（禁改值）：熔断 400×5 / exit2×8 / exit3×8（exit5 已无限不熔停，作者 2026-11-13 令）、网络重试 3、等锁 180min、单本 150min、
//   台账逐本追加 <batchId>-<alias>.jsonl、终态本跳过（re 模式只跳 ok）、失败禁自动重跑。
// 上传路径硬约束（作者 2026-11-12 令）：special=王伟组 / group=自动生成素材 / date=当天。
// 本模块：不碰凭据、不 scp、不 process.exit、不直接 console（日志经 onLog 回调上抛）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TMP = path.join(HERE, 'tmp');   // 台账/份额/进度文件目录（runner/tmp，不入四端同步集）

// ── 六机表（键位锁死 spec §3：alias=台账/份额文件唯一键；id=看板显示别名，两字段并存不混用）──
export const MACHINES = [
  { alias: 'desktop-30evfln', id: 'c',     label: '机器C',  name: '王伟',   url: 'http://desktop-30evfln:19223', scp: 'desktop-30evfln:chrome-auto-memory/runner/tmp/l5-free-progress.json', off: true },   // off：机器C 退出 free 分支均分（作者 2026-11-12 令）——不分书、不 spawn、不可恢复/加书；台账展示照旧

  { alias: 'xdn',             id: 'xdn',   label: '徐丹妮', name: '徐丹妮', url: 'http://192.168.110.53:19223',    urlAlt: 'http://100.82.229.7:19223',    scp: 'xdn:C:/chrome-auto-memory/runner/tmp/l5-free-progress.json' },   // 2026-11-14 方案B：url=局域网 IP（走 scj-2 子网路由，根治海外 DERP 中继 ~1KB/s）；urlAlt=自身 Tailscale 失联回落，由 cust-watch `dispatchAddrWatch` 30s 健康翻转
  { alias: 'xyj',             id: 'xyj',   label: '谢雨洁', name: '谢雨洁', url: 'http://100.96.121.38:19223',   scp: 'xyj:C:/chrome-auto-memory/runner/tmp/l5-free-progress.json' },
  { alias: 'wyh',             id: 'wyh',   label: '文海燕', name: '文海燕', url: 'http://192.168.110.31:19223',  urlAlt: 'http://100.89.107.119:19223',  scp: 'wyh:C:/chrome-auto-memory/runner/tmp/l5-free-progress.json' },  // 2026-11-14 方案B：url=局域网 IP（scj-2 子网路由）+ urlAlt 自身 Tailscale 回落（域名 desktop-qrjhkol 已失效恒走 IP）
  { alias: 'scj-1',           id: 'scj1',  label: 'scj-1',  name: '王伟',   url: 'http://scj-1:19226',           scp: 'scj-1:C:/chrome-auto-memory/runner/tmp/l5-free-progress.json' },
  { alias: 'scj-2',           id: 'scj2',  label: 'scj-2',  name: '王伟',   url: 'http://scj-2:19226',           scp: 'scj-2:C:/chrome-auto-memory/runner/tmp/l5-free-progress.json' },  // 2026-11-14 作者令「加进去」：scj-1 整机复刻的素材机2（同 role=executor 单账号 A、panel 19226）
];

// ── 固定参数（作者 2026-11-12 三轮拍板；上传路径永久硬约束）──
export const FIXED = {
  confirm: true, mode: 'free', date: '11.12',
  music: '女频,现代,虐', image: '女频,现代,虐',
  deco: 1, scro: 1, port: '9226', special: '王伟组', group: '自动生成素材',   // 解压/滚屏缺省恒 1（作者 2026-11-13 令，推翻 11-12 的 2/2 拍板）
  stages: { gen: true, dl: true, up: true },
};

// ── 熔断/超时常量（freebatch-20261112 实证值，禁改）──
export const BOOK_TIMEOUT_MS = 150 * 60 * 1000;   // 单本流上限 150 分钟
export const LOCK_WAIT_MS = 180 * 60 * 1000;      // 等锁上限 180 分钟
export const FUSE_400 = 5;                        // 连续 400×5 = 系统性参数错 → 熔停该机 // 2026-11-14 RCA：仅真 HTTP400/panel 拒单进此计数，网络失败走 FUSE_NETFAIL
export const NET_RETRY = 3;                       // 网络级失败尝试上限 3 次（含首次；提交未达=无写入，panel 三层查重 dup 挡重复投递，重试安全）
export const ENQ_TIMEOUT_MS = Number(process.env.L5_ENQ_TIMEOUT_MS || 30000); // enqueue/panel 控制面 fetch 超时（env 仅供自检提速）
export const ENQ_RETRY_MS    = Number(process.env.L5_ENQ_RETRY_MS || 1500);    // 网络级重试间隔（env 仅供自检提速）
export const FUSE_NETFAIL    = 10; // 连续10窗「零 panel 响应」→熔停 netfail-x10；区别真400 http400-x5
export const TERMINAL = new Set(['ok', 'fail', 'timeout', 'stream-lost']);

// 启用机集（off=退出 free 分支；均分/启动只走启用机，看板与台账展示仍含 off 机历史结果）
export const activeMachines = () => MACHINES.filter(m => !m.off);

// ── 跨平台回退（作者 2026-11-12 令：书单平台=首选目标，exit5 无书自动换其余三平台找书）──
// 触发边界：仅 exit5（内容库无此书，搜书段零写入）换平台；其余失败（超时/400/exit2/exit3/断流）定格不换。
// 熔断口径同步收紧：consec5 只在「一本书四平台全 exit5」终局时 +1 → 连续 10 本四平台全无才熔停。
export const PLATFORM_ORDER = ['qimao', 'dianzhong', 'jiuzhou', 'fanqie'];   // = tt-free-lib FREE_PLATFORMS 四平台白名单
export function fallbackQueue(preferred) {
  const p = PLATFORM_ORDER.includes(preferred) ? preferred : 'qimao';
  return [p, ...PLATFORM_ORDER.filter(x => x !== p)];
}

/**
 * 观察选条（2026-11-14 根治「假未找到」）：同书多条目取 added_at 最新一条；
 * 已消费过的 failed(exit5) 条目跳过（同一条失败只触发一次回退，防机械连跳）。
 * @param items summarizeFree 的 items（新→旧；防御性再按 added_at 降序，不盲信接口顺序）
 * @param book  书名
 * @param consumed unit 已消费条目 id 的 Set（可为 undefined）
 * @returns 最新可观察条目；无可选条 → null（调用方走既有缺席自愈分支）
 */
export function pickObserveItem(items, book, consumed) {
  const cands = (items || []).filter(e => e && e.book === book);
  if (!cands.length) return null;
  cands.sort((a, b) => (Date.parse(b.added_at) || 0) - (Date.parse(a.added_at) || 0));   // ISO 字符串降序；解析失败按 0=最旧
  for (const e of cands) {
    const noBook = e.status === 'failed' && e.exit != null && +e.exit === 5;             // 与观察段 `+it.exit` 同口径（兼容字符串 "5"）
    if (noBook && consumed && consumed.has(e.id ?? e.added_at)) continue;
    return e;
  }
  return null;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const ledgerPath = (batchId, alias) => path.join(TMP, `${batchId}-${alias}.jsonl`);
export const sharesPath = batchId => path.join(TMP, `${batchId}-shares.json`);
export const progressPath = alias => path.join(TMP, `l5-free-progress-${alias}.json`);

export function readLedger(batchId, alias) {
  try { return fs.readFileSync(ledgerPath(batchId, alias), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); }
  catch { return []; }
}
export function appendLedger(batchId, alias, o) {
  fs.appendFileSync(ledgerPath(batchId, alias), JSON.stringify({ ts: new Date().toISOString(), machine: alias, ...o }) + '\n');
}

// 份额文件（<batchId>-shares.json：{alias:[{platform,book}]}）
export function loadShares(batchId) {
  const s = JSON.parse(fs.readFileSync(sharesPath(batchId), 'utf8'));
  // 2026-11-14 加机 scj-2：旧份额文件（5 键）缺新机键 → 补空数组（旧批未给该机分书=分 0 本），
  // 续接/定向恢复/加书/展示读到的 shares 恒含全机键，shareOf 不再 throw「份额缺 scj-2」。
  // 只补缺键不改已有值；新建批由 previewSplit 直出全键，不走本补齐。
  for (const m of MACHINES) if (!Array.isArray(s[m.alias])) s[m.alias] = [];
  return s;
}
export function shareOf(shares, alias) {
  const s = shares?.[alias];
  if (!Array.isArray(s)) throw new Error(`shares 缺 ${alias}`);
  return s.map(t => ({ platform: t.platform || 'qimao', book: t.book }));
}

// 均分试算（纯函数，不落盘）：**按作者给的顺序轮转**分配（第 k 本 → 第 k%n 台机），返回 {alias:[{platform,book}]} + order + 校验信息
//   2026-11-14 作者令「分配机制优化」：原「按机器顺序取整切段」会把前 100 本整段压给一台机（首段只能等它串行跑完）→
//   改轮转后任何分段都均匀铺开到全部启用机；与备书流程 splitStaged 同口径（两流程分配语义统一）。
//   order=去重后的作者原始顺序，供 hStart 落 <batchId>-order.json（分段汇总表记账真源）。
export function previewSplit(books, platform = 'qimao') {
  const clean = [...new Set(books.map(b => String(b || '').trim()).filter(Boolean))];
  const act = activeMachines();                      // 均分只在启用机间（作者 2026-11-12 令：机器C 退出）
  const shares = {};
  clean.forEach((book, i) => {
    const m = act[i % act.length];
    (shares[m.alias] || (shares[m.alias] = [])).push({ platform, book });
  });
  // 2026-11-16 全机键补齐（off 机保空键 + 启用机分到 0 本也保空键）：书数<启用机数时原实现缺键 →
  //   hStart/hRerun 六机键校验「shares 缺 xx」400 拦死小书单（重跑未找到 1~5 本必撞）；与 loadShares 补齐同口径。
  MACHINES.forEach(m => { if (!Array.isArray(shares[m.alias])) shares[m.alias] = []; });
  return { shares, order: clean, total: clean.length, dupRemoved: books.length - clean.length,
           machines: act.map(m => ({ alias: m.alias, label: m.label, name: m.name })) };   // rows 展示只含启用机
}

// 本地进度写（scp 回写各机进度条属 CLI 薄壳职责，面板走 /api/dispatch/status）
export function writeProgress(batchId, alias, current, runList) {
  try {
    const led = readLedger(batchId, alias);
    const latest = new Map();
    for (const r of led) if (TERMINAL.has(r.outcome)) latest.set(`${r.platform}|${r.book}`, r);
    const keys = new Set((runList || []).map(t => `${t.platform}|${t.book}`));
    let ok = 0, fail = 0;
    for (const [k, r] of latest) { if (!keys.has(k)) continue; if (r.outcome === 'ok') ok++; else fail++; }
    const total = (runList || []).length;
    const obj = { batch: batchId, machine: alias, total, done: ok + fail, ok, fail, remaining: Math.max(0, total - ok - fail), current: current || '', updatedAt: new Date().toISOString() };
    fs.writeFileSync(progressPath(alias), JSON.stringify(obj));
    return obj;
  } catch { return null; }
}

// 等锁空闲（各机 panel lock.alive=false）；remainingMs 耗尽 → {park}
export async function waitLockFree(m, remainingMs) {
  const t0 = Date.now();
  const budget = Math.max(0, remainingMs);
  for (;;) {
    let alive = false;
    try { const j = await (await fetch(`${m.url}/api/l5/status`, { signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) })).json(); alive = !!(j.lock && j.lock.alive); }
    catch { /* 探活失败交由提交段判网络 */ }
    if (!alive) return { ok: true };
    if (Date.now() - t0 > budget) return { park: 'lock-wait-timeout' };
    await sleep(60000);
  }
}

// 提交体构造（纯函数可单测）：FIXED 缺省 + params 覆盖（面板可改参数；CLI 不传=params 零扰动）
export function buildBody(m, task, params) {
  const p = params || {};
  const body = { ...FIXED,
    ...(p.date != null ? { date: p.date } : {}),
    ...(p.deco != null ? { deco: p.deco } : {}),
    ...(p.scro != null ? { scro: p.scro } : {}),
    ...(p.music != null ? { music: p.music } : {}),
    ...(p.image != null ? { image: p.image } : {}),
    ...(p.stages ? { stages: p.stages } : {}),
    name: m.name, platform: task.platform, book: task.book,
    ...(task.bookId ? { bookId: String(task.bookId) } : {}) };
  return body;
}

// 提交一本并收完整流；返回 {cls, exit?, tail?, detail?}
// cls: ok | fail | http400 | busy | timeout | stream-lost | net
export async function submitOnce(m, task, params) {
  const body = buildBody(m, task, params);
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), BOOK_TIMEOUT_MS);
  try {
    const r = await fetch(`${m.url}/api/l5/free`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
    if (r.status === 400) return { cls: 'http400', detail: (await r.text()).slice(0, 300) };
    if (r.status === 409) return { cls: 'busy' };
    if (!r.ok) return { cls: 'http400', detail: `HTTP${r.status} ${(await r.text()).slice(0, 300)}` };
    const dec = new TextDecoder();
    let buf = '', done = null;
    const tail = [];
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { ev = { type: 'raw', data: line }; }
        if (ev.type === 'done') done = ev.data;
        tail.push({ type: ev.type, data: String(typeof ev.data === 'object' ? JSON.stringify(ev.data) : ev.data).slice(0, 400) });
        if (tail.length > 25) tail.shift();
      }
    }
    if (done) return { cls: done.ok ? 'ok' : 'fail', exit: done.exit, tail };
    return { cls: 'stream-lost', tail };
  } catch (e) {
    if (e && e.name === 'AbortError') return { cls: 'timeout' };
    return { cls: 'net', detail: String((e && e.message) || e) };
  } finally { clearTimeout(tm); }
}
// ── 生成前全局查重（原作者 2026-11-13 令：窗内任何主体/机器生成过的书不再跑；只拦 outcome=ok）──
// 沿革：24h → 5h（同日作者令「五客户机看板的素材查重时间改为5个小时」）→ **关闭（同日作者令「五客户机实时看板不再查重」）**。
// 现行=不查重：GEN_DUP_WIN_MS=0 → loadGeneratedWin 恒回空索引 → dupIdx 恒空、查重跳恒 0、不再写 dup-skip 行。
// 恢复查重=把下一行改回小时数（如 5*3600*1000）。**台账终态跳过（doneBooks：失败/超时不自动重跑）与本查重无关，照旧生效。**
// 账本=四机全部 freebatch-*.jsonl（都落 Mac runner/tmp=天然全局）；行级 ts+文件 mtime 双筛查重窗；按书名精确匹配。
export const GEN_DUP_WIN_MS = 0;          // 素材查重窗（ms；0=关闭查重〔作者 2026-11-13 令「不再查重」〕；改窗只动这一行）
export function loadGeneratedWin(now = Date.now()) {
  const idx = new Map();                 // book → 最新 ok 行（含 machine/platform/ts/批号）
  if (!(GEN_DUP_WIN_MS > 0)) return idx; // 查重已关（0/负）→ 空索引，一行台账都不读
  const cut = now - GEN_DUP_WIN_MS;
  let files = [];
  try { files = fs.readdirSync(TMP).filter(f => /^freebatch-.+\.jsonl$/.test(f)); } catch { return idx; }
  for (const f of files) {
    const p = path.join(TMP, f);
    try {
      if (fs.statSync(p).mtimeMs < cut) continue;                      // 查重窗外没动过的台账不读（性能）
      // 文件名 <batchId>-<alias>.jsonl：按已知 alias 后缀剥离得批号
      let batchId = null;
      for (const m of MACHINES) if (f.endsWith(`-${m.alias}.jsonl`)) { batchId = f.slice(0, f.length - `-${m.alias}.jsonl`.length); break; }
      for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        if (!line) continue;
        let r; try { r = JSON.parse(line); } catch { continue; }
        if (r.outcome !== 'ok' || !r.book) continue;
        const ts = Date.parse(r.ts) || 0;
        if (ts < cut) continue;                                        // 行时间戳须在查重窗（5h）内
        const prev = idx.get(r.book);
        if (!prev || ts > (Date.parse(prev.ts) || 0)) idx.set(r.book, { ...r, batchId });
      }
    } catch { /* 单文件损坏跳过 */ }
  }
  return idx;
}

// ── 强制放行清单（作者明令补跑用）：runner/tmp/l5-dupforce.json = ["书名", …]，命中即绕过上面查重 ──
// 一次性人工件：补跑完成（目标书全部终态）后应删除，否则同名新书会被永久放行。文件在 runner/tmp=禁同步。
export function loadDupForce() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(TMP, 'l5-dupforce.json'), 'utf8'));
    return new Set(Array.isArray(j) ? j : (Array.isArray(j.books) ? j.books : []));
  } catch { return new Set(); }   // 无文件/坏文件=零放行（缺省零变化）
}


// ── 定向加书（作者 2026-11-12 令）：往当前批某机份额追加，批内去重即时落盘；不改台账、不换 batchId ──
export function addToShares(batchId, alias, newBooks, platform) {
  const shares = loadShares(batchId);
  const arr = shares[alias];
  if (!Array.isArray(arr)) throw new Error(`份额缺 ${alias}`);
  const have = new Set(arr.map(t => `${t.platform || 'qimao'}|${t.book}`));
  const added = [], skipped = [];
  for (const b of newBooks) {
    const book = String(b || '').trim();
    if (!book) continue;
    const key = `${platform}|${book}`;
    if (have.has(key)) { skipped.push(book); continue; }   // 批内重复（含不同平台同书?按 platform|book 精确）
    arr.push({ platform, book }); have.add(key); added.push(book);
  }
  if (added.length) fs.writeFileSync(sharesPath(batchId), JSON.stringify(shares, null, 2));
  return { added, skipped, total: arr.length };
}

// ── 单机执行循环（phase: first|full|re；opts.stop 为 {flag,paused} 每轮前查，true=停投新本）──
// 【投递模式 · 两段式提速兼容（作者 2026-11-13 令「把调度链路改成两段式」）】
//   本机循环不再「逐本提交+等全链」，改为：批量投递 panel free 队列（enqueue=登记即回）→ panel 两段式驱动
//   （gen 段提交即退、组内错峰并行；fin 段轮询下载上传）→ 我方轮询队列状态落台账。
//   回退链（exit5 换平台）、素材查重（**已关闭**，见上 GEN_DUP_WIN_MS=0）、熔断、stop/pause 语义全部保留在观察层；台账格式与旧口径逐字一致。
//   流控：在观察条目 ≤ OBS_WINDOW(10)（panel 状态端点 items 只回最近 50 条，留余量防窗口挤出）。
//   旧 submitOnce 路径保留未用（回退档：改回逐本直跑=恢复旧调用即可）。
//   ⛔ 2026-11-17 作者令「改」：30 → 10（根因=batch-20261117-0003 80 本失败里 74 本=单本 150min 观察超时）：
//     面板 free 队列一本一本串行跑（单本实测约 4.5min），同压 30 本 → 队尾光排队就撞 BOOK_TIMEOUT_MS=150min 被砍；
//     调小只减排队深度、**不降吞吐**（瓶颈本就是面板串行），且 items 窗口 50 覆盖更宽裕。
const OBS_WINDOW = 10;          // 同时在观察/在队上限（流控；确保 items 窗口 50 恒覆盖）
const OBS_TICK_MS = Number(process.env.L5_OBS_TICK_MS || 10000);   // 观察轮询间隔（env 仅供自检提速，缺省 10s）

// ── RETRY5 延迟整链重搜（2026-11-14 作者令「加机制！一定要根治，杜绝人工确定有书、跑手找不到书」）──
//   仅对 exit5 终局（四平台全无）生效：落 final5 前延迟整链重搜多轮，全部轮次仍无才定格；
//   其它失败（超时/400/exit2/exit3/断流）照旧定格不重跑——「失败禁自动重跑」红线仅此一种结局显式豁免。
//   背景：ttclip 镜像库实时抓取，跑批时书可能尚未入库 → 四平台真搜也全 exit5 = 假未找到
//   （实测 597 本里 30 本如此，20 分钟后同书已入库）→ 延迟重搜覆盖镜像库收录时差。
export const RETRY5_DELAY_MS = Number(process.env.L5_RETRY5_DELAY_MS || 10 * 60 * 1000);   // 每轮间隔 10 分钟（镜像库收录时差实测 ≤20min；env 仅供自检提速）
export const RETRY5_ROUNDS = Number(process.env.L5_RETRY5_ROUNDS || 3);                     // 四平台全无后最多重搜 3 轮（作者 2026-11-14「五轮太久3轮就够」；总覆盖 ~30 分钟；0=关闭本机制=旧版行为）

export async function runMachine(batchId, m, shares, phase, onLog, opts = {}) {
  const log = (...a) => { try { onLog(...a); } catch { /* 日志失败不阻断 */ } };
  const stop = opts.stop || { flag: false, paused: new Set() };
  // 进度写本地 + 可选回调（CLI=scp 回写各机进度条；面板=不传，走 status 端点）
  const prog = (current, list) => { writeProgress(batchId, m.alias, current, list); try { opts.onProgress?.(m); } catch {} };
  const led = readLedger(batchId, m.alias);
  // 断点口径：first/full 跳过全部终态（失败不自动重跑=红线）；re 只跳过 ok（补跑须作者明令）
  // 书级终态判定（2026-11-13 修跨平台 key 错位：回退链终局落 fanqie、份额 key=qimao → 按 key 匹配漏拦重跑）：
  //   该书有任何终局行（fb:true 中间行除外）即拦；re 口径=有 ok 才拦。查重段与 list 构造统一用它。
  const doneBooks = new Set(led.filter(x => (phase === 're' ? x.outcome === 'ok' : (TERMINAL.has(x.outcome) && !x.fb))).map(x => x.book));
  const share = shareOf(shares, m.alias);
  const base = phase === 'first' ? share.slice(0, 1) : share;
  // ── 生成前全局查重（**已关闭**：GEN_DUP_WIN_MS=0 → dupIdx 恒空、一本不拦；跨批跨机跨平台，只看书名无视主体前缀）──
  // doneSet=phase 感知（full=全终态 / re=只 ok）——查重段与 list 构造统一用它（2026-11-13 修 re 口径失效 bug）
  const dupIdx = loadGeneratedWin();
  const dupForce = loadDupForce();                 // 作者明令补跑清单（命中=绕过查重）
  const key = t => `${t.platform}|${t.book}`;
  const dupSkipped = [];
  for (const t of base) {
    if (doneBooks.has(t.book)) continue;
    const src = dupIdx.get(t.book);
    if (!src) continue;
    if (dupForce.has(t.book)) { log(`[${m.alias}] DUP-FORCE 放行《${t.book}》（补跑清单命中）`); continue; }
    dupSkipped.push({ t, src });
    if (!led.some(x => x.outcome === 'dup-skip' && x.book === t.book)) {   // 书级去重
      appendLedger(batchId, m.alias, { outcome: 'dup-skip', platform: t.platform, book: t.book,
        src: { machine: src.machine, batchId: src.batchId, platform: src.platform, ts: src.ts } });
    }
  }
  const list = base.filter(t => !doneBooks.has(t.book) && !(dupIdx.has(t.book) && !dupForce.has(t.book)));   // 书级判定（phase 感知 + 补跑清单）
  const stats = { machine: m.alias, total: list.length, ok: 0, fail: 0, timeout: 0, streamLost: 0, parked: null, stopped: false, mode: 'dispatch' };
  log(`[${m.alias}] 待跑 ${list.length} 本（台账终态跳过 ${base.length - list.length - dupSkipped.length}，查重跳 ${dupSkipped.length} · 投递模式）`);
  for (const d of dupSkipped.slice(0, 5)) log(`[${m.alias}] DUP 查重跳过《${d.t.book}》（查重窗内已由 ${d.src.machine} 批 ${d.src.batchId} 生成）`);
  if (dupSkipped.length > 5) log(`[${m.alias}] DUP …另 ${dupSkipped.length - 5} 本同因跳过`);

  try {
    const P = opts.params || {};
    const per = (P.deco != null ? P.deco : FIXED.deco) + (P.scro != null ? P.scro : FIXED.scro);
    const j = await (await fetch(`${m.url}/api/l5/estimate?books=${base.length}&per=${per}`, { signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) })).json();
    log(`[${m.alias}] est ${JSON.stringify(j).slice(0, 220)}`);
  } catch {}

  // ── 观察状态机 ──
  // u = { book, tried:[平台链], qi(当前平台下标), t0(投递起), state:'todo'|'observing'|'done', panelSkip? }
  const P = opts.params || {};
  const units = list.map(t => ({ book: t.book, bookId: t.bookId, tried: [], qi: -1, t0: 0, state: 'todo', round: 0 }));   // round=RETRY5 已重搜轮次（2026-11-14）
  const isHalted = () => stop.flag || (stop.paused && stop.paused.has(m.alias));
  let consec400 = 0, consec5 = 0, consec2 = 0, consec3 = 0, consecEnqFail = 0;   // 熔断计数（exit3 连败=2026-11-13 登录事故新增；consecEnqFail=2026-11-14 RCA netfail 连窗计数）
  let gateRescue = 0;   // panel gate 自动解除计数（限 100 次/机（作者 2026-11-13 令），防回退风暴误杀）

  // 投递一批（机内按序；作者 2026-11-14 令「分配机制优化」）：原实现按平台 Map 分组 → 平台主序打乱作者给的顺序
  //   （[fan,qm,fan] 投成 fan[C,A] qm[B] → 面板 FIFO 执行 C,A,B）。改为按 us（=份额顺序）逐本走、仅相邻同平台
  //   合并成一批 → 面板队列执行序=作者顺序。代价：平台交错时 POST 数变多（本机毫秒级调用，可忽略）。
  //   返回 map：book → 'queued'|'dup'|'skip'|'err400'|'netfail'
  async function dispatchGroup(us) {
    const runs = [];                 // 相邻同平台段 [{plat, books:[book]}]（保持 us 原序）
    for (const u of us) {
      const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
      const plat = fallbackQueue(p0)[u.qi + 1];
      if (!plat) continue;
      const last = runs[runs.length - 1];
      if (last && last.plat === plat) last.books.push(u.book);
      else runs.push({ plat, books: [u.book] });
    }
    const out = new Map();   // book → 'queued'|'dup'|'skip'|'err400'|'netfail'
    for (const run of runs) {
      const plat = run.plat;
      const body = {
        books: run.books,
        date: P.date ?? FIXED.date, name: m.name, platform: plat,
        music: P.music ?? FIXED.music, image: P.image ?? FIXED.image,
        deco: P.deco ?? FIXED.deco, scro: P.scro ?? FIXED.scro,
        special: FIXED.special, group: FIXED.group,
        stages: P.stages ?? FIXED.stages, port: String(FIXED.port),
      };
      // 2026-11-14 RCA：网络失败（含超时/非400 HTTP）与真400分流——netfail 不进 consec400、不落 fail 行、书留 todo 下窗重投
      let settled = false;
      for (let attempt = 1; attempt <= NET_RETRY && !settled; attempt++) {
        try {
          const r = await fetch(`${m.url}/api/l5/free/enqueue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) });
          if (r.status === 400) { const t = (await r.text()).slice(0, 200); for (const b of run.books) out.set(b, 'err400'); log(`[${m.alias}] ENQ 400 (${plat}): ${t}`); settled = true; }
          else if (!r.ok) { const t2 = (await r.text()).slice(0, 200); for (const b of run.books) out.set(b, 'netfail'); log(`[${m.alias}] ENQ HTTP${r.status}: ${t2}`); settled = true; }   // 2026-11-13 补：原静默分支不落文案=400 归因缺口；2026-11-14 RCA：非400 HTTP=收到响应不重试，归 netfail
          else {
            const j = await r.json();
            for (const rr of (j.results || [])) {
              out.set(rr.book, rr.result || 'queued');
              // 2026-11-13 补：panel 逐本校验拒单（results 内 err400 等）原被照单全收不落日志 → 透传 error 文案
              if (rr.result && !['queued', 'dup', 'skip'].includes(rr.result)) log(`[${m.alias}] ENQ 逐本拒单《${rr.book}》→ ${rr.result}${rr.error ? '：' + String(rr.error).slice(0, 160) : ''}`);
            }
            log(`[${m.alias}] ENQ 投递 ${run.books.length} 本 → ${plat}（${(j.results || []).filter(x => x.result === 'queued').length} 入队 · dup ${(j.results || []).filter(x => x.result === 'dup').length} · skip ${(j.results || []).filter(x => x.result === 'skip').length}）`);
            settled = true;
          }
        } catch (e) {
          log(`[${m.alias}] ENQ 网络失败 ${plat}（第${attempt}/${NET_RETRY}次）: ${String(e.message || e)}`);
          if (attempt < NET_RETRY) await sleep(ENQ_RETRY_MS);
        }
      }
      if (!settled) for (const b of run.books) out.set(b, 'netfail');
    }
    return out;
  }

  function haltDrain() {
    // 停投后：未开跑的 queued 条目从 panel 队列 drop（只删 queued，running/submitted 让它跑完）；
    // 被 drop 的本标记 'dropped'（放弃=不落台账=停派语义，续跑续接；否则观察层会死等已删条目）
    return (async () => {
      try {
        const q = await (await fetch(`${m.url}/api/l5/free/queue`, { signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) })).json();
        const qItems = (q.items || []).filter(e => e.status === 'queued');
        const ids = qItems.map(e => e.id);
        if (ids.length) {
          await fetch(`${m.url}/api/l5/free/queue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'drop', ids }), signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) });
          const droppedBooks = new Set(qItems.map(e => e.book));
          for (const u of units) if (droppedBooks.has(u.book) && u.state === 'observing') u.state = 'dropped';
          log(`[${m.alias}] HALT 已从 panel 队列移除未开跑 ${ids.length} 条（在途 running/submitted 跑完即止）`);
        }
      } catch (e) { log(`[${m.alias}] HALT drop 失败 ${String(e.message || e)}`); }
    })();
  }

  let halted = false;
  const pending = () => units.some(u => u.state === 'todo' || u.state === 'observing' || u.state === 'retry');   // dropped=已放弃不阻塞；retry=RETRY5 等待期（防重试等待中循环退出）

  // ── 热注入（作者 2026-11-13 令「定向加书不等空闲、不等在途本」改法B）──
  //   份额文件 mtime 变化 → 追加的新书直接 push 成 todo unit，走既有投递窗口入队；
  //   零暂停、零 drop（不再 haltDrain 踢掉已排队条目）、零循环重启。观察轮 OBS_TICK_MS(10s) 查一次 mtime，
  //   故加书到投出 ≤10s。停派(halted)中不注入——mtime 不消费，恢复投递后同一循环自动补注入；
  //   循环已退出的场合由 cust-watch hAdd 直接 spawnLoop 读盘兜底。过滤口径与启动时逐字一致
  //   （份额批内已知/台账终态/查重窗），且注入前按**最新台账**复筛一次（跑中台账在涨）。
  let sharesMtime = (() => { try { return fs.statSync(sharesPath(batchId)).mtimeMs; } catch { return 0; } })();
  function hotInject() {
    let mt = 0;
    try { mt = fs.statSync(sharesPath(batchId)).mtimeMs; } catch { return; }
    if (mt === sharesMtime) return;
    sharesMtime = mt;
    let all = [];
    try { all = shareOf(loadShares(batchId), m.alias); }
    catch (e) { log(`[${m.alias}] INJECT 份额读取失败 ${String(e.message || e)}（下轮再试）`); return; }
    const known = new Set(units.map(u => u.book));
    const fresh = all.filter(t => !known.has(t.book) && !doneBooks.has(t.book) && !(dupIdx.has(t.book) && !dupForce.has(t.book)));
    if (!fresh.length) return;
    const term = new Set(readLedger(batchId, m.alias)
      .filter(x => (phase === 're' ? x.outcome === 'ok' : (TERMINAL.has(x.outcome) && !x.fb))).map(x => x.book));
    const push = fresh.filter(t => !term.has(t.book));
    const skipN = fresh.length - push.length;
    if (!push.length) { log(`[${m.alias}] INJECT 新增 ${fresh.length} 本均已在台账终态，全跳过`); return; }
    for (const t of push) units.push({ book: t.book, bookId: t.bookId, tried: [], qi: -1, t0: 0, state: 'todo' });
    list.push(...push);
    stats.total = list.length;
    log(`[${m.alias}] INJECT 热注入 ${push.length} 本入队（定向加书${skipN ? `，台账已终态跳过 ${skipN}` : ''}）`);
  }

  while (pending()) {
    // 2026-11-13 根治「RESUME 不解闩」：halted 改可逆——isHalted() 变 false 即恢复投递
    //   （原单向闩：置位后永不清除，手动 RESUME 只删 paused 标志、循环仍 HALT 死锁=xyj 实锤）
    const hzNow = isHalted();
    if (!halted && hzNow) { halted = true; await haltDrain(); }
    else if (halted && !hzNow) { halted = false; log(`[${m.alias}] RESUME 解除停派，恢复投递`); }
    // 投递窗口（halted 后不投新、也不回退重投）
    if (!halted) {
      hotInject();   // 份额文件有新增（定向加书）→ 先并入 todo，再走下方投递窗口
      // RETRY5 到期重投（2026-11-14 作者令）：等待期不占观察窗/不投队列；到期后按新书同路重投首选平台
      for (const u of units) {
        if (u.state === 'retry' && Date.now() >= (u.retryAt || 0)) {
          u.state = 'todo'; u.qi = -1; u.retryAt = 0; u._consumed = new Set(); u.tried = [];
          log(`[${m.alias}] RETRY5 重投《${u.book}》第 ${u.round}/${RETRY5_ROUNDS} 轮`);
        }
      }
      const observing = units.filter(u => u.state === 'observing').length;
      const todo = units.filter(u => u.state === 'todo');
      const room = OBS_WINDOW - observing;
      if (room > 0 && todo.length) {
        const take = todo.slice(0, room);
        for (const u of take) { u.qi = -1; u.t0 = Date.now(); }   // qi=已投平台下标；-1=未投（投出后 ++）
        const res = await dispatchGroup(take);   // 首选平台组投
        let netfailN = 0, nonNetN = 0;   // 2026-11-14 RCA：本窗网络失败本数 / 收到 panel 响应本数（可达性证据）
        for (const u of take) {
          const rr = res.get(u.book);
          if (rr === 'netfail') { netfailN++; continue; }   // 留 todo 下窗重投：不落台账、不进 consec400
          if (rr) nonNetN++;                                // 任何收到 panel 响应的结果=可达
          if (rr === 'skip') {   // panel 当天同参已成功 → 素材在，直接落 ok
            appendLedger(batchId, m.alias, { outcome: 'ok', platform: fallbackQueue((list.find(t => t.book === u.book) || {}).platform || 'qimao')[0], book: u.book, dur_s: 0, note: 'panel-skip' });
            stats.ok++; u.state = 'done';
            log(`[${m.alias}] SKIP panel当天已成功《${u.book}》→ 直接落 ok`);
          } else if (rr === 'err400') {
            consec400++;
            appendLedger(batchId, m.alias, { outcome: 'fail', platform: fallbackQueue((list.find(t => t.book === u.book) || {}).platform || 'qimao')[0], book: u.book, reason: 'http400', detail: 'enqueue 400' });
            stats.fail++; u.state = 'done';
            log(`[${m.alias}] ENQ-400《${u.book}》`);
            if (consec400 >= FUSE_400) {
              const rem = units.filter(x => x.state !== 'done');
              appendLedger(batchId, m.alias, { outcome: 'parked', reason: `http400-x${FUSE_400}`, remaining: rem.map(x => x.book) });
              stats.parked = `http400-x${FUSE_400}`;
              log(`[${m.alias}] FUSE 连续 400×${FUSE_400} 熔停`);
              return stats;
            }
          } else { u.state = 'observing'; u.qi++; }   // queued / dup（已在队=交观察）；qi 指向已投平台
        }
        // 2026-11-14 RCA：netfail 窗计数——有 panel 响应即复位；全 netfail 连续 FUSE_NETFAIL 窗 → 熔停（非HTTP400）
        if (netfailN) {
          if (nonNetN) consecEnqFail = 0;
          else {
            consecEnqFail++;
            log(`[${m.alias}] ENQ 网络失败 ${netfailN} 本暂存重投（第 ${consecEnqFail}/${FUSE_NETFAIL} 窗，不落台账）`);
            if (consecEnqFail >= FUSE_NETFAIL) {
              const rem = units.filter(x => x.state !== 'done');
              appendLedger(batchId, m.alias, { outcome: 'parked', reason: `netfail-x${FUSE_NETFAIL}`, remaining: rem.map(x => x.book) });
              stats.parked = `netfail-x${FUSE_NETFAIL}`;
              log(`[${m.alias}] FUSE 连续投递网络失败×${FUSE_NETFAIL} 熔停（非HTTP400，剩余待重投）`);
              return stats;
            }
          }
        } else if (nonNetN) consecEnqFail = 0;
      }
      // 回退重投（观察中发现 exit5 → 下一平台）
      const needRe = units.filter(u => u.state === 'observing' && u._exit5);
      if (needRe.length && OBS_WINDOW - units.filter(u => u.state === 'observing').length + needRe.length <= OBS_WINDOW) {
        for (const u of needRe) {
          u._exit5 = false;
          const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
          const q = fallbackQueue(p0);
          if (u.qi >= q.length - 1) {   // 已试完全部平台 → 先过 RETRY5 延迟整链重搜闸（2026-11-14 作者令），轮次用尽才落终局 exit5（qi=已投下标）
            if ((u.round || 0) < RETRY5_ROUNDS) {
              // RETRY5：终局前不定格，记录最后一平台失败（fb=未定格中间行）→ 延迟后整链从首选平台重搜
              appendLedger(batchId, m.alias, { outcome: 'fail', platform: q[u.qi], book: u.book, exit: 5, fb: true, dur_s: Math.round((Date.now() - u.t0) / 1000) });
              u.round = (u.round || 0) + 1; u.state = 'retry'; u.retryAt = Date.now() + RETRY5_DELAY_MS;
              log(`[${m.alias}] RETRY5 第 ${u.round}/${RETRY5_ROUNDS} 轮《${u.book}》四平台均无 → ${Math.round(RETRY5_DELAY_MS / 60000)} 分钟后整链重搜（防镜像库收录时差/书名变体）`);
              continue;
            }
            appendLedger(batchId, m.alias, { outcome: 'fail', platform: q[u.qi], book: u.book, exit: 5, dur_s: Math.round((Date.now() - u.t0) / 1000), tried: q });
            stats.fail++; u.state = 'done'; consec5++;
            log(`[${m.alias}] 四平台均无此书（已重搜 ${u.round} 轮仍无）《${u.book}》`);
            // exit5 无限不熔停（作者 2026-11-13 令「阈值改无限」延伸至此层；连续无书只警告不停——
            //   书单有限跑完即止，真平台故障由 http400×5 / netfail×10 / exit2×8 / exit3×8 四层熔断兜底）
            if (consec5 % 10 === 0) log(`[${m.alias}] WARN 连续 ${consec5} 本书四平台全无（exit5 无限不熔停，继续跑完书单）`);
            continue;
          }
          // 落 fb 中间行（当前已试平台）+ 下一平台重投
          appendLedger(batchId, m.alias, { outcome: 'fail', platform: q[u.qi], book: u.book, exit: 5, fb: true, dur_s: Math.round((Date.now() - u.t0) / 1000) });
          const nextPlat = q[u.qi + 1];
          const body = { books: [u.book], date: P.date ?? FIXED.date, name: m.name, platform: nextPlat,
            music: P.music ?? FIXED.music, image: P.image ?? FIXED.image, deco: P.deco ?? FIXED.deco, scro: P.scro ?? FIXED.scro,
            special: FIXED.special, group: FIXED.group, stages: P.stages ?? FIXED.stages, port: String(FIXED.port) };
          try {
            // 2026-11-14 RCA：exit5 换平台重投 fetch 分流——真400落账（HTTP400 与逐本 err400 两支共用下方唯一写点）、
            //   网络失败/非400 HTTP 不落账（恢复 _exit5 下窗重投同平台）
            const r = await fetch(`${m.url}/api/l5/free/enqueue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) });
            const t400 = r.status === 400 ? (await r.text()).slice(0, 200) : '';   // 真400响应体（落账 detail 用）
            if (r.status !== 400 && !r.ok) {
              // 非400 HTTP=收到响应但异常 → 不落账，恢复回退标记下窗重投同平台（有界：BOOK_TIMEOUT_MS 150min 兜底落 timeout，不会死循环）
              u._exit5 = true;
              log(`[${m.alias}] ENQ HTTP${r.status} 暂存《${u.book}》（下窗重投，不落台账）`);
            } else {
              const j = r.status === 400 ? null : await r.json();
              const rr = j ? (j.results || [])[0] : null;
              if (rr?.result === 'skip') {
                appendLedger(batchId, m.alias, { outcome: 'ok', platform: nextPlat, book: u.book, dur_s: 0, note: 'panel-skip' });
                stats.ok++; u.state = 'done';
              } else if (r.status === 400 || rr?.result === 'err400') {
                appendLedger(batchId, m.alias, { outcome: 'fail', platform: nextPlat, book: u.book, reason: 'http400', detail: t400 || rr?.error || 'enqueue 400' });
                stats.fail++; u.state = 'done';
                if (r.status === 400) log(`[${m.alias}] ENQ400 换平台重投《${u.book}》: ${t400 || 'enqueue 400'}`);
              } else { log(`[${m.alias}] 未找到→换平台 ${q[u.qi]}→${nextPlat}《${u.book}》`); u.qi++; }
            }
          } catch (e) {
            // 网络失败（含超时）→ 不落账，恢复 _exit5 下窗重投；有界：条目缺失路径 BOOK_TIMEOUT_MS 150min 兜底落 timeout，不会死循环
            u._exit5 = true;
            log(`[${m.alias}] ENQ 网络失败暂存《${u.book}》（下窗重投，不落台账）: ${String(e.message || e)}`);
          }
        }
      }
    }

    // ── 观察轮询：panel 队列状态 → 终态落账 ──
    let q = null;
    try { q = await (await fetch(`${m.url}/api/l5/free/queue`, { signal: AbortSignal.timeout(15000) })).json(); }
    catch (e) { log(`[${m.alias}] OBS 队列查询失败 ${String(e.message || e)}（下轮重试）`); await sleep(OBS_TICK_MS); continue; }
    if (q.gate && q.gate.paused) {
      // panel 的 exit5 熔停与本引擎跨平台回退天然冲突（回退换平台是正常业务、单平台 exit5 是常态）→
      // 自动 resume 解除（resume 同时清零其熔停计数；限 3 次/机防真故障活锁，超限 parked 呈报）
      gateRescue++;
      // 限次 30（2026-11-13 实战修正：无书批回退风暴每本贡献多次 exit5，3 次只够撑 ~7 本书必误杀；
      //   100 次仍能拦真故障——真故障下 panel 每 resume 秒级再熔停，100 轮×10s 后仍复停才 parked）
      if (gateRescue <= 100) {
        try {
          await fetch(`${m.url}/api/l5/free/queue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'resume' }), signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) });
          // 2026-11-14 作者令①：带真实 note（不再写死「exit5 误伤」——exit5 已不计数，实熔因多为 exit7 硬码等）
          const why = String((q.gate && q.gate.note) || '无说明').replace(/\s+/g, ' ').slice(0, 140);
          log(`[${m.alias}] GATE panel 熔停→自动解除（第 ${gateRescue}/100 次；真实原因：${why}）`);
        } catch (e) { log(`[${m.alias}] GATE resume 失败 ${String(e.message || e)}`); }
        await sleep(OBS_TICK_MS);
        continue;
      }
      const rem = units.filter(x => x.state !== 'done');
      appendLedger(batchId, m.alias, { outcome: 'parked', reason: 'panel-gate-paused', remaining: rem.map(x => x.book) });
      stats.parked = 'panel-gate-paused';
      log(`[${m.alias}] PARK panel 熔停 100 次自动解除仍复停（疑真故障）→ 剩余 ${rem.length} 本待裁决`);
      return stats;
    }
    const items = q.items || [];   // 2026-11-14 根治假未找到：不再按书名 Map 聚合（后写覆盖→恒取最旧条），逐 unit 用 pickObserveItem 选最新条
    const now = Date.now();
    for (const u of units) {
      if (u.state !== 'observing') continue;
      const it = pickObserveItem(items, u.book, u._consumed);
      if (!it) {
        // 2026-11-13 根治幽灵在途：条目缺失（ENQ 未落条 / haltDrain 删条 / 挤出窗口）原实现
        //   `continue` 连超时都不判（超时在 done/failed 的 else-if 链上）→ 永远等不到终局、
        //   pending() 恒真、循环永不退出（xyj 2 本幽灵卡死整机实锤）。两级处置：
        //   ① 缺席 >30s → 原平台重投自愈（dup=条目在窗口外继续等 / queued=新条目 / skip=当天已成功落 ok）
        //   ② 缺席超单本 150min → 按 timeout 落账（防死等）
        if (now - u.t0 > BOOK_TIMEOUT_MS) {
          const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
          const plat = fallbackQueue(p0)[u.qi] || fallbackQueue(p0)[0];
          appendLedger(batchId, m.alias, { outcome: 'timeout', platform: plat, book: u.book, dur_s: Math.round((now - u.t0) / 1000), note: 'entry-absent' });
          stats.timeout++; consec400 = 0;
          u.state = 'done';
          log(`[${m.alias}] TIMEOUT（条目缺失）${u.book}`);
          continue;
        }
        if (!u._abs || now - u._abs > 30000) {
          u._abs = now;
          if (!u._absLog) { u._absLog = true; log(`[${m.alias}] WARN 条目缺失自愈重投《${u.book}》（幽灵在途防死等）`); }
          const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
          const plat = fallbackQueue(p0)[Math.max(u.qi, 0)];
          const body = { books: [u.book], date: P.date ?? FIXED.date, name: m.name, platform: plat,
            music: P.music ?? FIXED.music, image: P.image ?? FIXED.image, deco: P.deco ?? FIXED.deco, scro: P.scro ?? FIXED.scro,
            special: FIXED.special, group: FIXED.group, stages: P.stages ?? FIXED.stages, port: String(FIXED.port) };
          try {
            const r2 = await fetch(`${m.url}/api/l5/free/enqueue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ENQ_TIMEOUT_MS) });
            const j2 = r2.ok ? await r2.json() : { results: [] };
            const rr2 = (j2.results || [])[0];
            if (rr2?.result === 'skip') {
              appendLedger(batchId, m.alias, { outcome: 'ok', platform: plat, book: u.book, dur_s: 0, note: 'panel-skip' });
              stats.ok++; u.state = 'done';
              log(`[${m.alias}] SKIP panel当天已成功《${u.book}》→ 直接落 ok`);
            }
            // queued/dup/err → 继续观察（下轮条目应可见；30s 冷却防刷）
          } catch { /* 网络瞬断 → 下轮再试 */ }
        }
        continue;
      }
      if (it.status === 'done') {
        const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
        const plat = fallbackQueue(p0)[u.qi];
        appendLedger(batchId, m.alias, { outcome: 'ok', platform: plat, book: u.book, dur_s: Math.round((now - u.t0) / 1000), ...(u.qi > 0 ? { tried: fallbackQueue(p0).slice(0, u.qi + 1) } : {}) });
        stats.ok++; consec400 = 0; consec5 = 0; consec2 = 0; consec3 = 0; consecEnqFail = 0;
        u.state = 'done';
        log(`[${m.alias}] OK ${Math.round((now - u.t0) / 1000)}s ${u.book}${u.qi > 0 ? `（${fallbackQueue(p0).slice(0, u.qi + 1).join('→')}）` : ''}`);
      } else if (it.status === 'failed') {
        const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
        const q4 = fallbackQueue(p0);
        const cur = q4[u.qi];
        const code = it.exit == null ? null : +it.exit;
        if (code === 5) { u._exit5 = true; (u._consumed || (u._consumed = new Set())).add(it.id ?? it.added_at); }   // 下轮回退段处理（换平台/终局） // 消费该条：同一条失败只许触发一次回退（2026-11-14）
        else {
          const durS = Math.round((now - u.t0) / 1000);
          if (code === 2) {
            stats.fail++; consec2++; consec5 = 0; consec3 = 0; consec400 = 0;
            appendLedger(batchId, m.alias, { outcome: 'fail', platform: cur, book: u.book, exit: 2, dur_s: durS, tail: [{ type: 'log', data: String(it.err || '').slice(0, 400) }] });
            log(`[${m.alias}] FAIL exit=2 ${u.book}`);
            if (consec2 >= 8) {
              const rem = units.filter(x => x.state !== 'done');
              appendLedger(batchId, m.alias, { outcome: 'parked', reason: 'exit2-x8', remaining: rem.map(x => x.book) });
              stats.parked = 'exit2-x8'; log(`[${m.alias}] FUSE 连续 exit2×8 熔停`); return stats;
            }
          } else if (code === 3) {
            stats.fail++; consec3++; consec2 = 0; consec5 = 0; consec400 = 0;
            appendLedger(batchId, m.alias, { outcome: 'fail', platform: cur, book: u.book, exit: 3, dur_s: durS, tail: [{ type: 'log', data: String(it.err || '').slice(0, 400) }] });
            log(`[${m.alias}] FAIL exit=3（登录类）${u.book}`);
            if (consec3 >= 8) {   // 2026-11-13 登录事故新增熔断：连败 8 本登录类自动停派呈报
              const rem = units.filter(x => x.state !== 'done');
              appendLedger(batchId, m.alias, { outcome: 'parked', reason: 'exit3-x8', remaining: rem.map(x => x.book) });
              stats.parked = 'exit3-x8'; log(`[${m.alias}] FUSE 连续 exit3×8（登录失效）熔停→需人工重登（自愈跑手会先试）`); return stats;
            }
          } else {
            stats.fail++; consec2 = 0; consec3 = 0; consec5 = 0; consec400 = 0;
            appendLedger(batchId, m.alias, { outcome: 'fail', platform: cur, book: u.book, exit: code, dur_s: durS, tail: [{ type: 'log', data: String(it.err || '').slice(0, 400) }] });
            log(`[${m.alias}] FAIL exit=${code} ${u.book}`);
          }
          u.state = 'done';
        }
      } else if (now - u.t0 > BOOK_TIMEOUT_MS) {   // 观察超时（含排队）
        const p0 = (list.find(t => t.book === u.book) || {}).platform || 'qimao';
        const plat = fallbackQueue(p0)[u.qi];
        appendLedger(batchId, m.alias, { outcome: 'timeout', platform: plat, book: u.book, dur_s: Math.round((now - u.t0) / 1000) });
        stats.timeout++; consec400 = 0; consec5 = 0; consec2 = 0; consec3 = 0;
        u.state = 'done';
        log(`[${m.alias}] TIMEOUT ${u.book}`);
      }
    }
    // 全终态/全放弃退出
    if (!pending()) { if (halted) stats.stopped = true; break; }   // halted 后跑完在途也算停派达成
    if (halted) {
      const obs = units.filter(u => u.state === 'observing');
      if (!obs.length) { stats.stopped = true; log(`[${m.alias}] STOP 已停派，无在途（已投未跑的已移出 panel 队列）`); break; }
      log(`[${m.alias}] HALT 等待在途 ${obs.length} 本收尾…`);
    }
    try { opts.onState?.({ observing: units.filter(u => u.state === 'observing').length, todo: units.filter(u => u.state === 'todo').length, retry: units.filter(u => u.state === 'retry').length, dropped: units.filter(u => u.state === 'dropped').length }); } catch {}
    prog(units.find(u => u.state === 'observing')?.book || units.find(u => u.state === 'todo')?.book || '', list);
    await sleep(OBS_TICK_MS);
  }
  try { opts.onState?.({ observing: 0, todo: 0, retry: 0, dropped: 0 }); } catch {}
  log(`[${m.alias}] 本机队列完成 ok=${stats.ok} fail=${stats.fail} timeout=${stats.timeout} streamLost=${stats.streamLost}`);
  prog('', list);
  return stats;
}

// ── 单书定格判定（2026-11-13 修「未找到虚高」；表格/文本版/六机 agg 共用单一真源）──
// 台账里 exit5 有两种行：`fb:true`（中间行=试了当前平台、正换下一个）与不带 fb（终局行=四平台全试完，带 tried）。
// 旧判定把两者混为一谈 → 「只试了 1~3 个平台就被中断」的书被算成未找到（看板 173 表 28 本里 9 本不实的根因）。
// 返回 {status: ok|fail|nofound|dup|partial|none, row, tried}
export function classifyBookRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return { status: 'none', row: null, tried: [] };
  const okRow = rows.find(r => r.outcome === 'ok');
  if (okRow) return { status: 'ok', row: okRow, tried: [] };
  // 2026-11-14：fb 中间行一律不作 hard（与引擎 doneBooks `!x.fb` 口径对齐——fb=未定格的中间尝试，
  //   含「网络假400·未达panel」修正行；原只豁免 exit===5，会把 fb 且无 exit 的 fail 中间行误判成 hard=失败）
  const hard = rows.find(r => r.outcome !== 'dup-skip' && !(r.outcome === 'fail' && (r.exit === 5 || r.fb)));
  if (hard) return { status: 'fail', row: hard, tried: [] };
  const dupRow = rows.find(r => r.outcome === 'dup-skip');
  if (dupRow) return { status: 'dup', row: dupRow, tried: [] };
  const tried = [...new Set(rows.filter(r => r.exit === 5).map(r => r.platform))].filter(Boolean);
  const final5 = rows.find(r => r.outcome === 'fail' && r.exit === 5 && !r.fb);   // 终局=四平台均无此书
  if (final5) return { status: 'nofound', row: final5, tried: final5.tried || tried };
  return { status: 'partial', row: rows[rows.length - 1], tried };                 // 只有 fb 中间行 = 没定格（中断/换平台中）
}

// ── 批次结果分组（作者定稿四组 + 2026-11-13 新增「未跑完」组）──
// 按书归并（跨平台回退后同书多行：fb exit5 中间行+至多一个定格终态行）：任一平台 ok=已成功（标实际平台）；
// 真实执行定格失败=失败（标定格平台）；终局 exit5=未找到；只有 fb 中间行=未跑完（不算未找到）；parked 不进组、单独返回。
export function batchResult(batchId, machines = MACHINES) {
  const byBook = new Map();   // book → 终态行数组（append 顺序=尝试顺序，rows[0]=首选平台）
  const parked = [];
  const pendingParked = [];   // 先收集，遍历完后按「其后有无新终态」过滤
  for (const m of machines) {
    for (const r of readLedger(batchId, m.alias)) {
      if (TERMINAL.has(r.outcome) || r.outcome === 'dup-skip') {
        if (!byBook.has(r.book)) byBook.set(r.book, []);
        byBook.get(r.book).push(r);
      } else if (r.outcome === 'parked') {   // 只收「其后无新终态」的 parked（已恢复的不误报待裁决；2026-11-13 与 agg 同口径）
        pendingParked.push({ machine: m.alias, reason: r.reason, at: r.ts, remaining: (r.remaining || []).length });
      }
    }
  }
  // 过滤已恢复 parked：该机 parked.ts 之后存在任意终态行 → 丢弃（与 aggregateStatus 同口径）
  const lastTermTs = {};
  for (const m of machines) {
    const rows2 = readLedger(batchId, m.alias).filter(x => TERMINAL.has(x.outcome) || x.outcome === 'dup-skip');
    lastTermTs[m.alias] = rows2.length ? rows2[rows2.length - 1].ts : '';
  }
  for (const p of pendingParked) if (!lastTermTs[p.machine] || lastTermTs[p.machine] <= p.at) parked.push(p);
  const groups = { ok: {}, nofound: {}, failed: {}, dup: {}, partial: {} };
  for (const [book, rows] of byBook) {
    const c = classifyBookRows(rows);
    const put = (g, plat) => { (g[plat] || (g[plat] = [])).push(book); };
    if (c.status === 'ok') put(groups.ok, c.row.platform);
    else if (c.status === 'fail') put(groups.failed, c.row.platform);
    else if (c.status === 'dup') put(groups.dup, c.row.src?.platform || c.row.platform);
    else if (c.status === 'nofound') put(groups.nofound, [...new Set(rows.map(r => r.platform))].join('/'));
    else if (c.status === 'partial') put(groups.partial, [...new Set(rows.map(r => r.platform))].join('/'));   // 试了部分平台，中断/换平台中
  }
  for (const k of Object.keys(groups)) for (const p of Object.keys(groups[k])) groups[k][p].sort();
  return { groups, parked };
}

// ── 批次结果文本（作者定稿四组格式；当前块与结果历史共用=单一真源）──
const PLAT_CN = { qimao: '七猫', dianzhong: '点众', jiuzhou: '九州', fanqie: '番茄' };
export function batchResultText(batchId, machines = MACHINES) {
  const { groups, parked } = batchResult(batchId, machines);
  const cn = p => p.split('/').map(x => PLAT_CN[x] || x).join('/');
  const lines = [];
  const emit = (label, obj, tail) => {
    for (const [plat, books] of Object.entries(obj || {})) {
      if (!books || !books.length) continue;
      lines.push(`${label}：${books.join('，')}    ${tail(cn(plat))}`);
    }
  };
  emit('已成功书籍', groups.ok, p => `以上均为“${p}”`);
  emit('失败书籍', groups.failed, p => `以上均为“${p}”`);
  emit('未找到书籍', groups.nofound, p => `${p.includes('/') ? '以上均已试' : '以上均为'}“${p}”（无此书）`);
  emit('未跑完书籍', groups.partial, p => `以上均只试了部分平台（${p}），中断/换平台中，续接可补`);
  emit('已生成跳过', groups.dup, p => `以上均为“${p}”（5h内已生成，未重复跑）`);
  if (parked && parked.length) lines.push(`⚠️ 熔停待裁决：${parked.map(x => `${x.machine}(${x.reason}，余${x.remaining}本)`).join('、')}`);
  // 剩余未跑（份额-终态-dup>0 = 已停派未跑完）
  try {
    const shares = loadShares(batchId);
    let rem = 0;
    for (const m of machines) {
      if (m.off) continue;
      // 2026-11-13 修显示 bug：对账键原为 platform|book，回退后台账最终平台≠份额标签平台
      //   → 做完的书被算成「未跑」（终态文本虚报剩余 75 本实为 0 的根因）→ 改纯书名键
      const done = new Set(readLedger(batchId, m.alias)
        .filter(x => TERMINAL.has(x.outcome) || x.outcome === 'dup-skip')
        .map(x => x.book));
      for (const t of (shares[m.alias] || [])) if (!done.has(t.book)) rem++;
    }
    if (rem) lines.push(`⚠️ 剩余 ${rem} 本未跑（已停派，续接可继续）`);
  } catch { /* 无份额文件忽略 */ }
  return lines.join('\n') || '（无记录）';
}

// ── 台账聚合（/api/dispatch/status 数据源；同按书归并防回退后重复计数）──
export function aggregateStatus(batchId, machines = MACHINES) {
  const perMachine = {};
  let shares = null;
  try { shares = loadShares(batchId); } catch { /* 无份额文件 */ }
  for (const m of machines) {
    const led = readLedger(batchId, m.alias);
    const term = led.filter(x => TERMINAL.has(x.outcome) || x.outcome === 'dup-skip');
    // parked 只在「其后无新终态」时显示（2026-11-13 修：历史 parked 残留误导为仍熔停）
    let parked = null;
    { const idxs = led.map((x, i) => x.outcome === 'parked' ? i : -1).filter(i => i >= 0);
      if (idxs.length) { const last = idxs[idxs.length - 1];
        if (!led.slice(last + 1).some(x => TERMINAL.has(x.outcome) || x.outcome === 'dup-skip')) parked = led[last]; } }
    const byBook = new Map();
    for (const r of term) { if (!byBook.has(r.book)) byBook.set(r.book, []); byBook.get(r.book).push(r); }
    let ok = 0, fail = 0, timeout = 0, streamLost = 0, nofound = 0, dupSkip = 0, partial = 0;
    const okDurs = [];
    for (const rows of byBook.values()) {
      const c = classifyBookRows(rows);   // 与表格/文本版同一判定（fb 中间行≠未找到）
      if (c.status === 'ok') { ok++; okDurs.push(c.row.dur_s || 0); continue; }
      if (c.status === 'fail') {
        if (c.row.outcome === 'fail') fail++;
        else if (c.row.outcome === 'timeout') timeout++;
        else if (c.row.outcome === 'stream-lost') streamLost++;
        continue;
      }
      if (c.status === 'dup') { dupSkip++; continue; }
      if (c.status === 'nofound') { nofound++; continue; }
      if (c.status === 'partial') partial++;   // 只试了部分平台（中断/换平台中），不算未找到
    }
    perMachine[m.alias] = {
      totalQueued: shares && Array.isArray(shares[m.alias]) ? shares[m.alias].length : null,   // 总排队=该机总派书量（份额分母，含历次加书）
      ok, fail, timeout, streamLost, nofound, dupSkip, partial,
      parked: parked ? parked.reason : null,
      parkedRemaining: parked ? (parked.remaining || []).length : 0,
      okDurAvgS: okDurs.length ? Math.round(okDurs.reduce((s, v) => s + v, 0) / okDurs.length) : null,
      lastEvent: led.length ? led[led.length - 1] : null,
    };
  }
  return { batchId, at: new Date().toISOString(), perMachine };
}
