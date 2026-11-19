#!/usr/bin/env node
// Mac 六客户机实时看板 + free 分支调度后端 + text 画像入队分支（看板区只读 + 调度区写，作者 2026-11-12 令改红线；text 分支 2026-11-14 作者令）
// 同步口径（作者 2026-11-12 裁决）：本文件与 cust-watch.html、l5-dispatch.mjs **进四端同步集**
//   （sync-manifest 通用规则本就包含；原头注释「不进同步集/仅此设备」与清单不符属历史漂移，以清单为准）；
//   「仅此设备」收敛为：仅 Mac 启动本服务，其它三机同步到文件但不启动。
// 红线（2026-11-12 作者授权改写，取代原「零 POST」）：
//   ① 看板区只读轮询不变：6 个 GET → /api/snapshot，零改动；
//   ② 调度区仅 5 条端点：GET status/presets、POST preview/start/stop；
//   ②+ text 画像入队分支（2026-11-14 作者令「六客户机看板加上 text 分支功能，能直接控制单个机器的一键画像入队，仅此功能即可」）：
//      GET /api/text/folds、POST /api/text/enqueue 两条，只代理所选单机 panel 的现成 API（foldlist/books/enqueue/enqueue-all，
//      三层查重与 dry 预演全在机器侧），六台客户机零改动零重启；非 dry 入队必带 confirm:true（入队即自动开跑=panel 拍板④预期）；
//      除这两条外 text 分支不加任何端点（「仅此功能」）。
//      start 必带 confirm:true（与 L5 面板同闸），stop 只置标志不杀在途本；
//   ③ 凭据不读不打印、失败禁自动重跑（补跑须显式 re 模式+确认）、熔断参数禁放宽。
// 启动：node runner/panel/cust-watch.mjs   →  http://127.0.0.1:19230/
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MACHINES as DISPATCH_MACHINES, FIXED, TERMINAL, TMP,
  previewSplit, runMachine, aggregateStatus, batchResult, batchResultText, loadShares, addToShares, readLedger, writeProgress, sharesPath, classifyBookRows,
} from '../l5-dispatch.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.CW_PORT || 19230);
const BIND = process.env.CW_BIND || '127.0.0.1';
const POLL_MS = Number(process.env.CW_POLL_MS || 5000);
// 2026-11-14 作者「根治网络问题」B 档：缺省 8s→30s。根因=xdn/wyh 与看板间 Tailscale 打洞失败走海外 DERP 中继，
//   实测吞吐 ~1KB/s：freeq 24.9KB≈10s、l5queue 10KB≈10s、l5log 3.7KB≈5s —— 8s 档把 10s 级探针整批 abort 掉。
const FETCH_TIMEOUT_MS = Number(process.env.CW_FETCH_TIMEOUT_MS || 30000);
const L5_LITE_TIMEOUT_MS = Number(process.env.CW_L5_LITE_TIMEOUT_MS || 30000);      // l5status 瘦身流（state/status/lock ≈3.5KB）
const L5_SHELF_TIMEOUT_MS = Number(process.env.CW_L5_SHELF_TIMEOUT_MS || 180000);   // l5status 全量（shelf 台账 121KB，中继最慢 ~160s）
const L5_SHELF_INTERVAL_MS = Number(process.env.CW_L5_SHELF_INTERVAL_MS || 60000);  // 全量轮两次尝试最小间隔（别拿大包轰炸中继）
// 2026-11-16 止血（作者令「现在就改」；根治=直连或国内 DERP，本条只是止血）：
//   根因=Tailscale 打洞全败（对称 NAT/CGNAT）→ 6 台全量走海外 DERP（物理 230~264ms + 20~25% 丢包、吞吐 133~693 B/s），
//   而 6 机 × 6 探针 = 36 请求/5s 全挤这一条 ~500B/s 链路 → 互相排队 → 整轮 30s 超时 → online 假灭（实测 6 秒内全灭又闪 2 台）。
//   ① ONLINE_WINDOW：online 改按「最近 60s 内有过一次成功」判定（snapshot 处算），不再要求本轮实时全通 → 灯不再狂闪；
//   ② STAGGER 探针错峰：每 tick 只放行 6/STAGGER 台，单机周期=POLL_MS×STAGGER → 链路占用降为 1/STAGGER（36→12 请求/5s）。
//   环境位逃生：CW_ONLINE_WINDOW_MS=0 退回「本轮全通才亮」旧口径；CW_STAGGER=1 退回旧的全机同发。
const ONLINE_WINDOW_MS = Number(process.env.CW_ONLINE_WINDOW_MS || 60000);
const STAGGER = Math.max(1, Number(process.env.CW_STAGGER || 3));

// 六台机（customer-machines skill 名册三台 + 机器C 独立执行机 + scj-1 + scj-2；panel 端口除 scj-1/scj-2=19226 外均为 19223）
// 2026-11-12 作者令「加上C机成为四客户机实时看板」→ 追加机器C（desktop-30evfln，role=executor、单账号 C）。
// 2026-11-12 作者令「四客户机实时看板加入scj-1」→ 追加 scj-1（Tailscale 100.108.212.38，Windows，role=executor、单账号 A；panel 端口 19226，6 接口实测全 200）。
// 2026-11-14 作者令「加进去」→ 追加 scj-2（scj-1 整机复刻，Tailscale 100.94.164.13，同 role/账号/端口 19226，建成即 5 接口 200）。
// 2026-11-14 方案B（作者令「C 先上，B 随后」的 B 段）：xdn/wyh 主地址=**局域网 IP**，
//   经 scj-2(192.168.110.2) 的 Tailscale 子网路由进 192.168.110.0/24（`route -n get`→utun7；实测 214KB 状态包 0.33s、
//   而海外 DERP 中继 ~1KB/s 40s 传不完——根因=这两台打洞失败掉中继）。
//   `alt`=各机**自身 Tailscale 地址**做失联回落（独立路径：scj-2 关机/路由被撤回时接管，慢但能连），恢复自动切回。
//   方案C 的 scj-2 ssh 隧道（127.0.0.1:19253/19254）与子网路由同依赖 scj-2、冗余，已拆（要重建见 KEYWORDS）。
const MACHINES = [
  { id: 'xdn', name: '徐丹妮', addr: 'http://192.168.110.53:19223', alt: 'http://100.82.229.7:19223' },
  { id: 'xyj', name: '谢雨洁', addr: 'http://100.96.121.38:19223' },
  // 2026-11-13 看板误报离线根因：域名 desktop-qrjhkol 已随 Tailscale 节点改名失效（NXDOMAIN），探活一律走 IP 100.89.107.119
  { id: 'wyh', name: '文海燕', addr: 'http://192.168.110.31:19223', alt: 'http://100.89.107.119:19223' },
  { id: 'c', name: '机器C', addr: 'http://desktop-30evfln:19223' },
  { id: 'scj1', name: 'scj-1', addr: 'http://scj-1:19226' },
  { id: 'scj2', name: 'scj-2', addr: 'http://scj-2:19226' },
].map((m) => ({ ...m, online: false, lastOkAt: 0, inflight: false, lastErr: '', data: {} }));

// 地址选择（2026-11-14 方案C）：主地址（scj-2 隧道→局域网）优先、整轮失联回落 alt（原 Tailscale 中继）；
// m.viaAlt 由 poll 环的主→备探测维护，其余取数点（text入队/解闸/snapshot）一律用本函数拿「最后已知可用」地址。
function addrOf(m) { return (m.viaAlt && m.alt) ? m.alt : m.addr; }

// 只读探测面（全部现成 GET；L4 不传 acc=按各机缺省取：三客户机=A，机器C=C）
// 2026-11-14 根治：l5status 移出本表——全量 90~160KB 在中继链路上必超时，改由 pollL5Lite（瘦身流）+ pollL5Shelf（全量慢轮）分环取。
const PROBES = [
  ['jz1', '/api/jz1/progress'],
  ['l4state', '/api/l4/state'],
  ['l4prog', '/api/l4/progress'],
  ['l5queue', '/api/l5/queue'],
  ['l5log', '/api/l5/log?tail=30'],
  ['freeq', '/api/l5/free/queue'],   // 2026-11-13 作者「要加」：free 队列五值徽标（两段式提速效果可见；只读 GET）
];

async function probe(baseUrl, path, timeoutMs = FETCH_TIMEOUT_MS) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(baseUrl + path, { signal: ac.signal });
    if (!res.ok) return { ok: false, err: `http ${res.status}` };
    return { ok: true, body: await res.json() };
  } catch (e) {
    return { ok: false, err: String(e && e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

async function pollMachine(m) {
  if (m.inflight) return;
  m.inflight = true;
  try {
    let results = await Promise.all(PROBES.map(([key, path]) => probe(m.addr, path)));
    // 2026-11-14 方案C：主地址（隧道）整轮全挂 → 自动回落 alt（Tailscale 中继）；主地址恢复 → 切回
    let viaAlt = false;
    if (!results.some((r) => r.ok) && m.alt) {
      const altResults = await Promise.all(PROBES.map(([key, path]) => probe(m.alt, path)));
      if (altResults.some((r) => r.ok)) { results = altResults; viaAlt = true; }
    }
    if (!!m.viaAlt !== viaAlt) dlog(`PROBE ${m.name} ${viaAlt ? '主地址不通 → 回落 Tailscale（中继，慢但能连）' : '主地址恢复 → 切回隧道'}`);
    m.viaAlt = viaAlt;
    let anyOk = false;
    const errs = [];
    results.forEach((r, i) => {
      const key = PROBES[i][0];
      if (r.ok) {
        anyOk = true;
        m.data[key] = r.body;
      } else {
        errs.push(`${key}:${r.err}`);
      }
    });
    m.online = anyOk;
    if (anyOk) m.lastOkAt = Date.now();
    m.lastErr = [...errs, m.errLite || '', m.errShelf || ''].filter(Boolean).join(' | ');   // 瘦身/全量环的错并进来一起显示
  } finally {
    m.inflight = false;
  }
}

// ── 2026-11-14 作者「根治网络问题」B 档：l5status 分环取数 ──
// 背景：xdn/wyh 与看板之间 Tailscale 打洞失败 → 走海外 DERP 中继（nue/lax），实测吞吐 ~1KB/s（15KB 静态页 6~17s）；
//   /api/l5/status 全量 90~160KB，其中 shelf 台账一项就 121KB（占 75%+）→ 40s+ 才回得来 → 原 8s 探针恒 abort → L5 进度条无数据。
// 分环（三环各自 inflight，互不阻塞 5s 主轮）：
//   ① pollMachine   = 轻探针（jz1/l4*/l5queue/l5log/freeq，最大 25KB）
//   ② pollL5Lite   = l5status 瘦身流：panel 回包键序固定 {ok,state,status,lock,shelf,…}，进度条只要的
//                     state/status/lock ≈3.5KB 排最前 → 流式读到根层 "lock" 对象闭合即截断（中继下 3~4s 到手），回环刷新
//   ③ pollL5Shelf  = l5status 全量慢轮（≥60s 一次，180s 超时）：把 shelf/deleted/dirRoot/prefix 补齐进同一对象
// 键序若被 panel 改动 → cutAfterLock 找不到锚点，退化为整包解析（慢速但不白屏）。
function cutAfterLock(buf) {
  let idx = -1;
  for (let p = buf.indexOf('"lock":'); p >= 0; p = buf.indexOf('"lock":', p + 1)) {
    let q = p - 1;
    while (q >= 0 && /\s/.test(buf[q])) q--;
    if (q >= 0 && (buf[q] === '{' || buf[q] === ',')) { idx = p; break; }   // 只认根层真键，防字符串里的同名子串
  }
  if (idx < 0) return null;
  const start = buf.indexOf('{', idx);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < buf.length; k++) {
    const ch = buf[k];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return buf.slice(0, k + 1) + '}'; }   // 根 {…,"lock":{…}} 补右括号即可 parse
  }
  return null;
}

async function fetchL5Lite(addr, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(addr + '/api/l5/status', { signal: ac.signal });
    if (!res.ok) return { ok: false, err: `http ${res.status}` };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const cut = cutAfterLock(buf);
      if (cut) {
        try { await reader.cancel(); } catch {}
        return { ok: true, body: JSON.parse(cut) };
      }
      if (buf.length > 400000) break;   // 兜底上限：锚点异常时别无限攒（正常 ~4KB 内必命中）
    }
    try { return { ok: true, body: JSON.parse(buf) }; } catch (e) { return { ok: false, err: `lite:${String((e && e.message) || e)}` }; }
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

async function pollL5Lite(m) {
  if (m.l5liteInflight) return;
  m.l5liteInflight = true;
  try {
    let r = await fetchL5Lite(m.addr, L5_LITE_TIMEOUT_MS);
    if (!r.ok && m.alt) { const r2 = await fetchL5Lite(m.alt, L5_LITE_TIMEOUT_MS); if (r2.ok) r = r2; }   // 方案C：隧道断→回落 Tailscale
    if (r.ok) {
      const prev = m.data.l5status || {};
      // 只覆盖进度三键，shelf/deleted/dirRoot/prefix 由全量环补、此处原样保留（避免瘦身帧把结果仓库闪没）
      m.data.l5status = { ...r.body, shelf: prev.shelf, deleted: prev.deleted, dirRoot: prev.dirRoot, prefix: prev.prefix };
      m.errLite = '';
    } else {
      m.errLite = `l5status:${r.err}`;
    }
  } finally {
    m.l5liteInflight = false;
  }
}

async function pollL5Shelf(m) {
  if (m.shelfInflight) return;
  if (Date.now() - (m.shelfAt || 0) < L5_SHELF_INTERVAL_MS) return;
  m.shelfInflight = true;
  try {
    let r = await probe(m.addr, '/api/l5/status', L5_SHELF_TIMEOUT_MS);
    if (!r.ok && m.alt) { const r2 = await probe(m.alt, '/api/l5/status', L5_SHELF_TIMEOUT_MS); if (r2.ok) r = r2; }   // 方案C：隧道断→回落
    m.shelfAt = Date.now();   // 成败都计时：失败也等下一轮间隔，别连环撞超时
    if (r.ok) {
      m.data.l5status = r.body;
      m.errShelf = '';
    } else {
      m.errShelf = `l5shelf:${r.err}`;
    }
  } finally {
    m.shelfInflight = false;
  }
}

let pollTick = 0;
function pollAll() {
  const t = pollTick++;
  for (let i = 0; i < MACHINES.length; i++) {
    if (t % STAGGER !== i % STAGGER) continue;   // 2026-11-16 错峰：每 tick 只放行 6/STAGGER 台，单机周期=POLL_MS×STAGGER
    const m = MACHINES[i];
    pollMachine(m).catch(() => {});
    pollL5Lite(m).catch(() => {});
    pollL5Shelf(m).catch(() => {});
  }
}

// ── 2026-11-14 作者令②「纳入自动解除」兜底：批尾无人解闸的缺口 ──
// 调度循环只在跑批时自动 resume；批一退出就没人解 → 闸停着既误导看板、又挡下批。
// 这里低频兜底：空闲 + 该机 free 队列**彻底没活**（queued/running/submitted 全 0）→ resume，纯状态清理零副作用；
// 只要有任何待消费条目就**不解**（resume 会触发 l5KickAny 真跑活，未获作者明令不自动放行），留红字给作者裁决。每机冷却 10 分钟。
const gateRescueAt = {};
function idleGateRescue() {
  if (dispatch.running) return;
  for (const m of MACHINES) {
    const fq = m.data && m.data.freeq;
    if (!fq || !fq.ok || !fq.gate || !fq.gate.paused) continue;
    const c = fq.counts || {};
    if ((c.queued || 0) > 0 || (c.running || 0) > 0 || (c.submitted || 0) > 0) continue;
    const last = gateRescueAt[m.id] || 0;
    if (Date.now() - last < 10 * 60 * 1000) continue;
    gateRescueAt[m.id] = Date.now();
    const why = String(fq.gate.note || '无说明').replace(/\s+/g, ' ').slice(0, 120);
    fetch(`${addrOf(m)}/api/l5/free/queue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'resume' }) })
      .then(r => dlog(`GATE-IDLE ${m.name} 空闲自动解闸（${why}）→ http ${r.status}`))
      .catch(e => dlog(`GATE-IDLE ${m.name} 解闸失败 ${String((e && e.message) || e)}`));
  }
}
setInterval(idleGateRescue, 30000);

// ── 2026-11-14 方案B：调度引擎取址健康翻转 ──
// l5-dispatch.MACHINES 的 xdn/wyh `url` 已切局域网 IP（走 scj-2 的 Tailscale 子网路由）；该引擎 10 处 fetch 直接用
// m.url、无内建回落 → 这里 30s 恒探主址（局域网通=毫秒级、断=秒级 ECONNREFUSED）：主址挂→探 `urlAlt`（各机自身
// Tailscale，独立路径）并翻转，主址恢复→翻回。改的是同一份 MACHINES 对象（ES 模块单例），调度循环下一轮即生效。
// 只探带 urlAlt 的机（现=xdn/wyh），其余机零扰动。
async function dispatchAddrWatch() {
  for (const m of DISPATCH_MACHINES) {
    if (!m.urlAlt) continue;
    if (!m.urlPrim) m.urlPrim = m.url;
    const r = await probe(m.urlPrim, '/api/l5/queue', 8000);
    if (r.ok) {
      if (m.url !== m.urlPrim) { m.url = m.urlPrim; dlog(`DISPATCH-ADDR ${m.alias} 主址（局域网）恢复 → 切回 ${m.urlPrim}`); }
    } else if (m.url === m.urlPrim) {
      const r2 = await probe(m.urlAlt, '/api/l5/queue', 8000);
      if (r2.ok) { m.url = m.urlAlt; dlog(`DISPATCH-ADDR ${m.alias} 主址不通 → 回落 Tailscale ${m.urlAlt}`); }
    }
  }
}
setInterval(() => dispatchAddrWatch().catch(() => {}), 30000);

pollAll();
setInterval(pollAll, POLL_MS);

function snapshot() {
  return {
    ok: true,
    builtAt: Date.now(),
    pollMs: POLL_MS,
    machines: MACHINES.map((m) => ({
      id: m.id,
      name: m.name,
      addr: addrOf(m),
      // 2026-11-16 窗口制在线判定：60s 内有过一次成功即亮（中继链路下本轮常整轮超时，按轮判=假灭狂闪）；
      //   CW_ONLINE_WINDOW_MS=0 退回旧口径 m.online（本轮任一探针成功才亮）。
      online: ONLINE_WINDOW_MS > 0
        ? (m.lastOkAt > 0 && (Date.now() - m.lastOkAt) <= ONLINE_WINDOW_MS)
        : m.online,
      lastOkAt: m.lastOkAt,
      lastErr: m.lastErr,
      data: m.data,
    })),
  };
}

const HTML_PATH = join(__dir, 'cust-watch.html');

// ═══════════════ 调度区（2026-11-12 作者授权新增；spec §3/§4） ═══════════════
const LAST_BATCH_FILE = join(TMP, 'dispatch-last.json');
const dispatch = {
  batchId: null,        // 当前/最近批（启动时从 dispatch-last.json 恢复 → 防面板重启绕台账新建）
  running: false,
  stop: { flag: false, paused: new Set() },   // flag=全局停派；paused=定向暂停机集（作者 2026-11-12 令）
  phase: null,
  logs: [],             // 环形日志（供 status 下发；上限 500 条）
  results: null,        // 终态 stats（跑完存）
  loops: {},            // alias → {done:Promise}（单机循环注册表；防同机双跑、供加书竞态复查判活）
  params: null,         // 本批运行参数（面板可改；null=FIXED 缺省 2/2 等；随批持久化）
  machineState: {},     // alias → {observing, todo, dropped}（引擎实时上报：正在排队/未排入）
};
try {
  const j = JSON.parse(readFileSync(LAST_BATCH_FILE, 'utf8'));
  if (j.batchId) dispatch.batchId = j.batchId;
  if (Array.isArray(j.paused)) j.paused.forEach(a => dispatch.stop.paused.add(a));   // 暂停态跨重启恢复
  if (j.params && typeof j.params === 'object') dispatch.params = j.params;          // 参数跨重启恢复
} catch { /* 首次无文件 */ }

function persistLastBatch() {
  try { writeFileSync(LAST_BATCH_FILE, JSON.stringify({ batchId: dispatch.batchId, phase: dispatch.phase, paused: [...dispatch.stop.paused], params: dispatch.params, at: new Date().toISOString() })); } catch {}
}

// ── 重跑登记（2026-11-16 作者令：未找到书「重跑」按钮常驻 + 批尾自动起批；spec=docs/superpowers/specs/2026-11-16-看板重跑未找到常驻-design.md）──
//   pendingRerun = { books[], kind, platform, srcBatch, at }；落 cw-pending-rerun.json 跨重启保留；覆盖式（后点覆盖前点）。
//   kind（2026-11-16 作者令「未找到有重跑按钮，失败的也应该有」）：'nofound'=重跑未找到 / 'fail'=重跑失败；
//   缺省（旧登记文件无该键）一律按 'nofound' 归一，防批尾自动起与按钮三态判错档。
//   消费语义（防批尾重复起批）：起批成功（空闲立即起 / ALL-DONE 钩子起）= 清登记删文件；仅「排队等批尾」保留。
const RERUN_FILE = join(TMP, 'cw-pending-rerun.json');
let pendingRerun = null;
try { const j = JSON.parse(readFileSync(RERUN_FILE, 'utf8')); if (j && Array.isArray(j.books) && j.books.length) pendingRerun = j; } catch { /* 无登记=首次 */ }
function saveRerun() { try { if (pendingRerun) writeFileSync(RERUN_FILE, JSON.stringify(pendingRerun)); else unlinkSync(RERUN_FILE); } catch {} }
function clearRerun() { pendingRerun = null; try { unlinkSync(RERUN_FILE); } catch {} }
function rerunKind() { return pendingRerun && pendingRerun.kind === 'fail' ? 'fail' : 'nofound'; }
function rerunSummary() { return pendingRerun ? { books: pendingRerun.books.length, kind: rerunKind(), platform: pendingRerun.platform, srcBatch: pendingRerun.srcBatch, at: pendingRerun.at } : null; }
function dlog(...a) {
  const line = `${new Date().toISOString()} ${a.join(' ')}`;
  dispatch.logs.push(line);
  if (dispatch.logs.length > 500) dispatch.logs.splice(0, dispatch.logs.length - 500);
  console.log(`[dispatch] ${line}`);
}
function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    // 2026-11-16 根治（作者令「乱码的根治一下」）：原实现 `raw += c`（c=Buffer）会**按 TCP 分块各自 UTF-8 解码**，
    //   多字节汉字恰被分块边界劈开 → 前后两块各出 U+FFFD，书名带「���」进份额/台账/日表 = 同书两行、搜库搜不到。
    //   实证 4 例：抛夫弃子后���他却跪求复合 / 他坐���董事长… / 婚礼接错…登场��� / 我只买25万车…定��92万顶配。
    //   同款病 gateway.mjs:222 早已修过（跑手契约），看板这条入口漏了 → 改为攒 Buffer、end 时一次性解码。
    //   顺带：超限改按累计字节判（原来按字符串长度判，多字节下会偏松）。
    const chunks = [];
    let n = 0;
    req.on('data', c => { n += c.length; if (n > 1e6) { req.destroy(); return; } chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(JSON.parse(raw || '{}')); } catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

// 单机循环管理（定向暂停/恢复/加书的地基）：spawn 起单机循环、注册表防双跑、全部退出时 running=false
function spawnLoop(m, shares, phase, params) {
  if (dispatch.loops[m.alias]) return false;                 // 单机闸：循环在跑不重起
  let mark;
  const done = new Promise(r => { mark = r; });
  dispatch.loops[m.alias] = { done };
  dispatch.running = true;
  (async () => {
    try {
      const r = await runMachine(dispatch.batchId, m, shares, phase, dlog, {
        stop: dispatch.stop, params: params || dispatch.params || null,
        onState: st => { dispatch.machineState[m.alias] = st; },
      });
      if (r && r.parked) dlog(`PARKED ${m.alias} ${r.parked}（剩余待裁决）`);
    } catch (e) {
      dlog(`FATAL ${m.alias} ${String(e && e.stack || e).slice(0, 400)}`);
    } finally {
      delete dispatch.loops[m.alias];
      mark();
      if (!Object.keys(dispatch.loops).length) {
        dispatch.running = false;
        dlog('ALL-DONE 无在跑循环（有剩余本=待续接/定向恢复）');
        saveHistorySnapshot();   // 结果历史：每次循环全退=记该批四组文本快照（作者 2026-11-13 令「滚动文本历史」）
        maybeStartPendingRerun();   // 重跑登记（2026-11-16 作者令）：批尾自动起重跑批（成功清登记，失败保留等下个批尾）
      }
    }
  })();
  return true;
}
function machineByAlias(a) { return DISPATCH_MACHINES.find(m => m.alias === a); }

// ── 批尾自动起重跑批（2026-11-16 作者令，spec §5）：ALL-DONE 后有登记 → newBatch 起批 ──
//   成功=消费登记（清文件防下个批尾重复起批）；失败=保留登记 + 日志（等下个批尾再试，不循环重试）。
//   旧批剩余本边界（作者已知悉）：照样起重跑批，仅记日志让位，旧批台账/历史照旧可查。
function maybeStartPendingRerun() {
  const pr = pendingRerun;
  if (!pr) return;
  const r = doStart({ confirm: true, newBatch: true, books: pr.books, order: Array.isArray(pr.order) && pr.order.length ? pr.order : pr.books, platform: pr.platform || 'qimao', phase: 'full' });
  if (r.ok) {
    clearRerun();
    dlog(`RERUN-AUTO 自动起重跑批 ${r.batchId}（${pr.kind === 'fail' ? '失败' : '未找到'} ${pr.books.length} 本，启动 ${r.spawned} 机；源批 ${pr.srcBatch || '—'}）`);
  } else {
    dlog(`RERUN-AUTO 自动起批未成（${r.error}）→ 登记保留，下个批尾再试`);
  }
}

// ── 结果历史（滚动文本）：upsert 到 dispatch-results.json，最近 30 批，跨重启不丢 ──
const RESULTS_FILE = join(TMP, 'dispatch-results.json');
function saveHistorySnapshot() {
  if (!dispatch.batchId) return;
  try {
    const text = batchResultText(dispatch.batchId);
    let all = {};
    try { all = JSON.parse(readFileSync(RESULTS_FILE, 'utf8')); } catch { /* 首次 */ }
    all[dispatch.batchId] = { at: new Date().toISOString(), text };
    const keys = Object.keys(all).sort((a, b) => String(all[a].at || '').localeCompare(String(all[b].at || '')));
    while (keys.length > 30) delete all[keys.shift()];
    writeFileSync(RESULTS_FILE, JSON.stringify(all, null, 1));
    dlog(`HISTORY 已记录 ${dispatch.batchId} 结果快照`);
    // 作者 2026-11-13 令：每批出表 → 批-<时间>.csv（全量）+ 成功-<时间>.csv（只成功，比对重跑用）
    const rr = batchBookRows(dispatch.batchId).rows;
    const names = writeBatchCsvs(dispatch.batchId, rr);
    if (names.length) dlog(`BATCH-CSV 已落 ${names.join('、')}`);
    if (backfillAddCsvs(rr)) dlog('ADD-CSV 回填：终态结果已写回加书表');
  } catch (e) { dlog(`HISTORY 写入失败 ${String(e.message || e)}`); }
}

// ═══════════════ 结果表格（2026-11-13 作者令：结果历史改表格 + 每本添加时间 + 成功/失败/未找到标签）═══════════════
// 数据源：份额文件（派了哪些书）+ 台账 jsonl（跑出什么结果）+ dispatch-books-at.json（什么时候加的书）。
//   添加时间真源 = 本侧文件（启动新批/定向加书时盖章）；旧批缺章 → 回落份额文件 mtime（≈建批时刻）；
//   台账有而份额没有的书（份额被改/历史残留）→ 用其首条台账 ts 兜底，防漏统计。
// 本模块只读台账与份额，不改 l5-dispatch 语义、不碰熔断/终态红线。
const BOOKS_AT_FILE = join(TMP, 'dispatch-books-at.json');
const PLAT_CN = { qimao: '七猫', dianzhong: '点众', jiuzhou: '九州', fanqie: '番茄' };
const platCn = p => String(p || '').split('/').map(x => PLAT_CN[x] || x).join('/');
const fmtDurS = s => { s = Math.round(Number(s) || 0); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm' + (s % 60) + 's'; };

function loadBooksAt() {
  try { const j = JSON.parse(readFileSync(BOOKS_AT_FILE, 'utf8')); return j && typeof j === 'object' ? j : {}; }
  catch { return {}; }
}
function saveBooksAt(all) {
  try {
    const keys = Object.keys(all).sort((a, b) => String(all[b]?.created || '').localeCompare(String(all[a]?.created || '')));
    while (keys.length > 40) delete all[keys.shift()];            // 只留最近 40 批
    writeFileSync(BOOKS_AT_FILE, JSON.stringify(all, null, 1));
  } catch (e) { dlog(`BOOKS-AT 写入失败 ${String(e.message || e)}`); }
}
// 盖添加时间章（幂等：已有章不覆盖，防续接/重复调用把时间冲晚；export=供自检直调）
export function stampBooksAt(batchId, alias, books, created) {
  if (!batchId || !Array.isArray(books) || !books.length) return;
  try {
    const all = loadBooksAt();
    const e = all[batchId] || (all[batchId] = { created: created || new Date().toISOString(), books: {} });
    const m = e.books[alias] || (e.books[alias] = {});
    const now = new Date().toISOString();
    let n = 0;
    for (const b of books) { const k = String(b); if (k && !m[k]) { m[k] = now; n++; } }
    if (n) saveBooksAt(all);
  } catch (e) { dlog(`BOOKS-AT 盖章失败 ${String(e.message || e)}`); }
}

// 在跑集合：看板探测到的各机 panel free 队列里「排队/运行中」条目（best-effort；done/failed 不算进行中，取不到=不标）
function runningBooks() {
  const set = new Set();
  const aliasById = {};
  for (const m of DISPATCH_MACHINES) aliasById[m.id] = m.alias;
  for (const m of MACHINES) {
    const alias = aliasById[m.id] || m.id;
    const items = (m.data && m.data.l5queue && m.data.l5queue.items) || [];
    for (const it of items) {
      if (!it || !it.book) continue;
      if (it.status === 'done' || it.status === 'failed') continue;
      set.add(`${alias}|${String(it.book).replace(/\.txt$/i, '')}`);
    }
  }
  return set;
}

// 单书定格口径 = 引擎 `classifyBookRows` 单一真源（2026-11-13 修「未找到虚高」：
//   exit5 有两行——`fb:true` 中间行=试了当前平台正换下一个、不带 fb 的终局行=四平台全试完。
//   旧判定只看 exit===5，把「试了 1~3 个平台就被中断」的书也算未找到 → 表格虚高）：
//   ok=成功；hard=失败；dup-skip=跳过；终局 exit5=未找到；只有 fb 中间行=**未跑完**（续接可补，不算未找到）；
//   无任何台账行=待跑；未跑完且正躺在队列里=进行中。
function bookStatus(rowsB, running) {
  if (!rowsB || !rowsB.length) return { status: 'pending', row: null, tried: [] };
  const c = classifyBookRows(rowsB);
  if (c.status === 'none') return { status: 'pending', row: null, tried: [] };
  if (c.status === 'partial' && running) return { status: 'running', row: c.row, tried: c.tried };
  return { status: c.status, row: c.row, tried: c.tried || [] };
}
function rowNote(status, r, tried) {
  if (status === 'nofound') return '四平台均无此书';
  if (status === 'pending') return '';
  if (status === 'running') return '进行中';
  if (status === 'partial') {
    const t = (tried || []).map(x => PLAT_CN[x] || x);
    return t.length ? `只试了 ${t.length} 平台（${t.join('/')}）· 未跑完，续接可补` : '未跑完，续接可补';
  }
  if (!r) return '';
  if (status === 'dup') return '5h 内已生成，未重复跑';
  if (status === 'ok') return r.dur_s ? '耗时 ' + fmtDurS(r.dur_s) : '';
  const p = [];
  if (r.exit != null) p.push('exit ' + r.exit);
  else if (r.reason) p.push(String(r.reason));
  // 失败原因优先取跑手日志尾（tail[].data=真实报错文本），其次 detail（如 enqueue 400）
  const tail = Array.isArray(r.tail) ? r.tail.map(x => (x && x.data) || '').join(' ').replace(/\s+/g, ' ').trim() : '';
  for (const s of [r.detail, tail]) {
    const t = String(s || '').trim();
    if (t && !p.some(x => x.includes(t.slice(0, 40)))) p.push(t.slice(0, 140));
  }
  if (r.dur_s) p.push(fmtDurS(r.dur_s));
  return p.join(' · ');
}

// ── 顺序真源（2026-11-14 作者令「分段汇总按我给的顺序记账 + 分配机制优化」）──
//   `<batchId>-order.json` = 作者给书的原始顺序（去重后）。写入点：hStart 新批（前端透传 order > books 直推 >
//   shares 轮转逆推兜底）；hAdd 定向加书追加尾部（同书不重复记）。读取点：batchBookRows 给每行盖 pos（0-based
//   顺序位）→ 前端按「每段本数」分段出表。无文件（历史老批）= 惰性轮转逆推并落盘、恒标 approx（界面打 ≈）。
const orderPath = batchId => join(TMP, `${batchId}-order.json`);
function saveOrder(batchId, books, src, approx) {
  try { writeFileSync(orderPath(batchId), JSON.stringify({ books, src: src || 'start', approx: !!approx, at: new Date().toISOString() })); return true; }
  catch (e) { dlog(`ORDER 写失败 ${batchId}: ${String(e.message || e)}`); return false; }
}
// 轮转逆推（纯）：份额按启用机序轮转还原作者顺序——machine j 的第 t 本 = 全局第 t*n+j 本（splitStaged/previewSplit 口径）
function reconOrder(shares) {
  const act = DISPATCH_MACHINES.filter(m => !m.off);
  const qs = act.map(m => ((shares[m.alias] || []).map(t => t && t.book).filter(Boolean)));
  const books = [];
  const len = Math.max(0, ...qs.map(q => q.length));
  for (let t = 0; t < len; t++) for (let j = 0; j < act.length; j++) if (qs[j][t]) books.push(qs[j][t]);
  return books;
}
function loadOrder(batchId, shares) {
  try { const j = JSON.parse(readFileSync(orderPath(batchId), 'utf8')); if (j && Array.isArray(j.books) && j.books.length) return j; } catch { /* 无文件 → 重建 */ }
  if (!shares) return null;
  const books = reconOrder(shares);
  if (!books.length) return null;
  saveOrder(batchId, books, 'recon-rr', true);        // 惰性重建恒 approx（老批可能走整段切流程，无法分辨）
  return { books, src: 'recon-rr', approx: true };
}
function appendOrder(batchId, books) {
  try {
    let sh = null; try { sh = loadShares(batchId); } catch { /* 份额不在不追加 */ }
    const ord = loadOrder(batchId, sh);
    if (!ord) return;
    const have = new Set(ord.books);
    const add = (books || []).map(b => String(b || '').trim()).filter(b => b && !have.has(b));
    if (add.length) saveOrder(batchId, [...ord.books, ...add], ord.src, ord.approx);
  } catch (e) { dlog(`ORDER 追加失败 ${String(e.message || e)}`); }
}

// 单批逐本结果行（表格唯一数据源）：每行 = {book, machine, machineLabel, platform, addedAt, finishedAt, status, note}
function batchBookRows(batchId) {
  const atAll = loadBooksAt();
  const atMap = (atAll[batchId] && atAll[batchId].books) || {};
  let shares = null, createdIso = '';
  try { shares = loadShares(batchId); } catch { shares = null; }             // 无份额文件=只按台账出
  try { if (existsSync(sharesPath(batchId))) createdIso = new Date(statSync(sharesPath(batchId)).mtimeMs).toISOString(); } catch {}
  const runSet = runningBooks();
  const rows = [];
  const byMachine = {};                                   // 六机恒全（off 机也出0 行，统计条不缺列）
  for (const m of DISPATCH_MACHINES) byMachine[m.alias] = { label: m.label, total: 0, ok: 0, fail: 0, nofound: 0, running: 0, dup: 0, pending: 0, partial: 0 };
  for (const m of DISPATCH_MACHINES) {
    const list = (shares && Array.isArray(shares[m.alias])) ? shares[m.alias] : [];
    const byBook = new Map();
    for (const r of readLedger(batchId, m.alias)) {
      if (TERMINAL.has(r.outcome) || r.outcome === 'dup-skip') {
        if (!byBook.has(r.book)) byBook.set(r.book, []);
        byBook.get(r.book).push(r);
      }
    }
    const seen = new Set();
    const push = (book, preferPlat, rowsB, stamped) => {
      const st = bookStatus(rowsB, runSet.has(`${m.alias}|${String(book).replace(/\.txt$/i, '')}`));
      const r = st.row;
      let platform = preferPlat;
      if (st.status === 'nofound') platform = [...new Set(rowsB.map(x => x.platform))].join('/');
      else if (r && r.platform) platform = r.platform;
      // 添加时间优先级：显式盖章（新加的批/加书，精确）→ 该书首条台账 ts（旧批近似=首条终态落账时刻）→ 份额文件 mtime（兜底）
      //   旧批无章 → addedExact:false，前端打「≈」防误读成精确添加时刻
      const addedAt = stamped || (rowsB.length ? rowsB[0].ts : '') || createdIso || '';
      rows.push({
        book: String(book), machine: m.alias, machineLabel: m.label,
        platform: platCn(platform),
        prefer: String(preferPlat || 'qimao').split('/')[0],   // 原始平台码（一键重跑回填首选平台用）
        addedAt,
        addedExact: !!stamped,
        finishedAt: r && r.ts ? r.ts : '',
        status: st.status,
        note: rowNote(st.status, r, st.tried),
      });
    };
    for (const t of list) { if (!t || !t.book) continue; seen.add(t.book); push(t.book, t.platform, byBook.get(t.book) || [], (atMap[m.alias] || {})[t.book] || ''); }
    for (const [book, rowsB] of byBook) if (!seen.has(book)) push(book, rowsB[0] && rowsB[0].platform, rowsB, (atMap[m.alias] || {})[book] || '');
  }
  // 同书去重（2026-11-13 作者令：同一本书第二次放进来 → 剃掉前面那份记录，只留最新）
  //   判据 = 添加时间为主、完成时间为辅（ISO 串可直接比大小）；新记录哪怕还没跑完也保留（它才是「最新的那份」）
  //   2026-11-14 RCA 补：素材存在方恒胜——ok/dup（素材已生成）不被后跑的 未找到/未跑完/待跑/失败 盖掉
  //   （根治「素材在 A 机已建成、B 机后跑四平台未找到赢了去重 → 表里显示未找到」的假阴性展示）
  const POS = new Set(['ok', 'dup']);
  const uniq = new Map();
  for (const r of rows) {
    const prev = uniq.get(r.book);
    if (!prev) { uniq.set(r.book, r); continue; }
    const rp = POS.has(r.status), pp = POS.has(prev.status);
    if (rp !== pp) { if (rp) uniq.set(r.book, r); continue; }   // 一边有素材一边没有 → 有素材方胜（与加序无关）
    const kn = `${r.addedAt || ''}|${r.finishedAt || ''}`;
    const kp = `${prev.addedAt || ''}|${prev.finishedAt || ''}`;
    if (kn >= kp) uniq.set(r.book, r);
  }
  const deduped = [...uniq.values()];

  // 顺序位（2026-11-14 分段汇总表）：pos=作者给书顺序的 0-based 位置；order 缺失（空批）→ pos=null 前端隐藏分段表。
  //   不在 order 文件里的行（理论不该有；如别的入口直接落台账）→ 追加虚拟尾部，不回写文件。
  const ord = loadOrder(batchId, shares);
  if (ord) {
    const posMap = new Map();
    ord.books.forEach((b, i) => { if (!posMap.has(b)) posMap.set(b, i); });   // 同书多条=首现位（order 构造上已去重）
    let tailN = ord.books.length;
    for (const r of deduped) r.pos = posMap.has(r.book) ? posMap.get(r.book) : tailN++;
  } else for (const r of deduped) r.pos = null;
  const orderMeta = ord ? { src: ord.src || '', approx: !!ord.approx } : null;

  const counts = { total: deduped.length, ok: 0, fail: 0, nofound: 0, running: 0, dup: 0, pending: 0, partial: 0 };
  for (const r of deduped) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    const b = byMachine[r.machine];
    b.total++; b[r.status] = (b[r.status] || 0) + 1;
  }
  // 行序（2026-11-16 作者令「总表 OK，批次表格/结果表格也要调成这个顺序」）：**盖章秒倒序 → pos（作者书单顺序）
  //   升序 → addedAt 倒序**。同批一次盖章=同秒 → 整表就是书单顺序；跑中定向加的书盖章秒更晚 → 自成一块浮最上
  //   （保住「新加的书在最上」）；老批无顺序文件 pos=null → 退化为纯添加时间倒序（原行为不变）。
  //   批/成功/未找到 CSV 与按天结果表都吃这个顺序（同源同序），与前端 rsSortRows 同规则。
  const secOf = r => String(r.addedAt || '').slice(0, 19);
  deduped.sort((a, b) => {
    const sa = secOf(a), sb = secOf(b);
    if (sa !== sb) return sb < sa ? -1 : 1;                        // 盖章秒倒序（后加的在上）
    const pa = a.pos == null ? 1e9 : a.pos, pb = b.pos == null ? 1e9 : b.pos;
    if (pa !== pb) return pa - pb;                                 // 作者书单顺序
    return String(b.addedAt || '').localeCompare(String(a.addedAt || ''));
  });
  return { rows: deduped, counts, byMachine, orderMeta };
}

// ═══════════════ CSV 落盘（2026-11-13 作者令：①按天一份、隔天新开 ②每批跑完成功落时间命名 CSV；
//   ③2026-11-14 作者令「六客户机调度 free 分支应该有一个机制：每次給固定的机器加书时也应该有 csv 表格」→ 定向加书每次落一份 <机器名>-加书-<时间>.csv；
//   ④同日作者令「加书表格不能只是加书那一刻，最后结果得回填」→ `backfillAddCsvs()` 把终态结果写回加书表）═══════════════
// 目录 runner/tmp/csv/（tmp 不入四端同步集 = Mac 本机产物）；页面「CSV 文件」下拉可直接下载，不依赖登 Mac。
const CSV_DIR = join(TMP, 'csv');
const STATUS_CN = { ok: '成功', fail: '失败', nofound: '未找到', running: '进行中', pending: '待跑', dup: '跳过', partial: '未跑完' };
const CSV_BOM = '\ufeff';

function ensureCsvDir() { try { mkdirSync(CSV_DIR, { recursive: true }); } catch { /* 已存在 */ } }
function bjDayOf(iso) {   // ISO → 北京日期 YYYY-MM-DD（隔天判定；不可解析 → ''）
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10) : '';
}
function fmtBJ(iso) {     // ISO → 北京 YYYY-MM-DD HH:mm
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') : '';
}
function csvCell(v) { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function csvText(rows) {
  const head = ['添加时间', '完成时间', '书名', '机器', '平台', '结果', '说明'];
  const body = (rows || []).map(r => [fmtBJ(r.addedAt), fmtBJ(r.finishedAt), r.book, r.machineLabel,
                                      r.platform, STATUS_CN[r.status] || r.status, r.note || '']);
  return csvText2d([head, ...body]);
}
function csvText2d(rows2d) { return CSV_BOM + (rows2d || []).map(a => a.map(csvCell).join(',')).join('\r\n') + '\r\n'; }
function parseCsvText(text) {   // 服务端 CSV 解析（加书表回填用；BOM + CRLF + 引号字段）
  const s = String(text || '').replace(/^\ufeff/, '');
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); out.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out;
}

// 按天表 canonical 书单顺序（2026-11-16 作者令「结果-2026-11-16.csv 还是乱的」）：
//   按天表会混多批（同书 upsert 留最新行、各批 pos 各算各的）→ 按「时间块」排会把重跑批整块顶到最前=乱。
//   正解=扫 runner/tmp/*-order.json，取**命中本表书最多**的那份顺序文件做 canonical（今天=bc03 的 398 本），
//   全表按它的书单顺序排；不在该单里的书（别批/乱码名）垫尾按 addedAt 倒序；一份都没命中→退回原「添加时间倒序」。
//   只读不写、且只在表内容真变化时才走到（upsertDaily 的 n>0 闸之后）。
function pickCanonicalOrder(bookSet) {
  let files = [];
  try { files = readdirSync(TMP).filter(f => f.endsWith('-order.json')); } catch { return null; }
  let best = null, bestN = 0;
  for (const f of files) {
    let ord = null;
    try { const j = JSON.parse(readFileSync(join(TMP, f), 'utf8')); if (j && Array.isArray(j.books)) ord = j.books; } catch { continue; }
    if (!ord || !ord.length) continue;
    let n = 0;
    for (const b of ord) if (bookSet.has(b)) n++;
    if (n > bestN) { bestN = n; best = ord; }
  }
  return bestN > 0 ? best : null;
}

// 按天归档：行按「完成日 || 添加日（北京）」入当天文件；同书 upsert 只留最新那份（与表格去重同口径）
function upsertDaily(rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  ensureCsvDir();
  const byDay = {};
  for (const r of rows) { const d = bjDayOf(r.finishedAt || r.addedAt); if (d) (byDay[d] || (byDay[d] = [])).push(r); }
  for (const [day, list] of Object.entries(byDay)) {
    const jp = join(CSV_DIR, `结果-${day}.json`);
    let cur = {};
    try { const j = JSON.parse(readFileSync(jp, 'utf8')); if (j && typeof j === 'object') cur = j; } catch { /* 当天首写 */ }
    let n = 0;
    for (const r of list) {
      const kn = `${r.addedAt || ''}|${r.finishedAt || ''}`;
      const prev = cur[r.book];
      const kp = prev ? `${prev.addedAt || ''}|${prev.finishedAt || ''}` : '';
      if (!prev || kn >= kp) { cur[r.book] = r; n++; }        // 新记录覆盖旧记录（同书只留最新）
    }
    if (!n) continue;
    // 行序（2026-11-16 二改）：canonical 书单顺序——见 pickCanonicalOrder 头注释
    const canon = pickCanonicalOrder(new Set(Object.keys(cur)));
    let ordered;
    if (canon) {
      const idx = new Map(canon.map((b, i) => [b, i]));
      ordered = Object.values(cur).sort((a, b) => {
        const ia = idx.get(a.book), ib = idx.get(b.book);
        if (ia != null && ib != null) return ia - ib;             // 同一份书单内=作者顺序
        if (ia != null) return -1;                                // 单内的在前、单外的垫尾
        if (ib != null) return 1;
        return String(b.addedAt || '').localeCompare(String(a.addedAt || ''));
      });
    } else {
      ordered = Object.values(cur).sort((a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')));   // 原行为
    }
    try { writeFileSync(jp, JSON.stringify(cur)); writeFileSync(join(CSV_DIR, `结果-${day}.csv`), csvText(ordered)); } catch (e) { dlog(`日CSV写失败 ${day} ${String(e.message || e)}`); }
  }
  pruneDaily();
}
function pruneDaily() {   // 按天文件只留最近 30 天（30×2=60 行）；成功 CSV 不删（留档比对）
  try {
    const daily = readdirSync(CSV_DIR).filter(f => /^结果-\d{4}-\d{2}-\d{2}\.(csv|json)$/.test(f)).sort();
    while (daily.length > 60) { try { unlinkSync(join(CSV_DIR, daily.shift())); } catch { /* 忽略 */ } }
  } catch { /* 目录未建 */ }
}

// 每批三份表（2026-11-13 作者令「每一批也需要生成一个表」；2026-11-14 追加未找到表）：
//   批-<时间>.csv     = 该批全量（成功/失败/未找到/未跑完/待跑 都在，和页面表格同源同序）
//   成功-<时间>.csv   = 只成功（比对「重跑的未找到哪些平台更新了」）
//   未找到-<时间>.csv = 只未找到（拿去重跑/盯平台更新用）
// 文件名取 batchId 自带的日期时段 → 幂等，同批恒一份、内容变了原地刷新。
function writeBatchCsvs(batchId, rows) {
  if (!batchId || !Array.isArray(rows) || !rows.length) return [];
  ensureCsvDir();
  const stamp = String(batchId).replace(/^freebatch-/, '');
  const out = [];
  const plans = [
    ['批', rows],
    ['成功', rows.filter(r => r.status === 'ok')],
    ['未找到', rows.filter(r => r.status === 'nofound')],
  ];
  for (const [prefix, list] of plans) {
    if (!list.length) continue;
    const name = `${prefix}-${stamp}.csv`;
    const p = join(CSV_DIR, name);
    const txt = csvText(list);
    try { if (readFileSync(p, 'utf8') === txt) { out.push(name); continue; } } catch { /* 首写 */ }
    try { writeFileSync(p, txt); out.push(name); } catch (e) { dlog(`${prefix}CSV写失败 ${String(e.message || e)}`); }
  }
  pruneBatchCsvs();
  return out;
}
function pruneBatchCsvs() {   // 批表/成功表/未找到表/加书表只留最近 100 份（按 mtime），防长期累积
  try {
    const fs2 = readdirSync(CSV_DIR).filter(f => /^(批|成功|未找到)-.*\.csv$/.test(f) || /-加书-\d{8}-\d{6}\.csv$/.test(f))
      .map(f => { let at = 0; try { at = statSync(join(CSV_DIR, f)).mtimeMs; } catch {} return { f, at }; })
      .sort((a, b) => b.at - a.at);
    while (fs2.length > 100) { try { unlinkSync(join(CSV_DIR, fs2.pop().f)); } catch { /* 忽略 */ } }
  } catch { /* 目录未建 */ }
}

// 定向加书表（2026-11-14 作者令「每次給固定的机器加书时也应该有 csv 表格」；同日二令命名改 <机器名>-加书-<时间>）：
//   <机器名>-加书-<YYYYMMDD-HHMMSS>.csv = 该次加书的新本（与批表同 7 列同序；结果=待跑、说明=批号；机器名=label 如 徐丹妮/scj-1）
//   每次加书各落一份独立事件表、不并进批-表；文件名=机器名+北京秒（同机同秒才可能撞=实务唯一）。
//   export=供自检直调（同 stampBooksAt 口径）。
export function writeAddCsv(batchId, m, added, platform) {
  if (!batchId || !m || !Array.isArray(added) || !added.length) return '';
  ensureCsvDir();
  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString();                 // 北京时间（UTC+8）
  const stamp = `${bj.slice(0, 10).replace(/-/g, '')}-${bj.slice(11, 19).replace(/:/g, '')}`;   // YYYYMMDD-HHMMSS
  const name = `${m.label || m.alias}-加书-${stamp}.csv`;
  const rows = added.map(b => ({ book: String(b), machine: m.alias, machineLabel: m.label, platform: platCn(platform),
    addedAt: new Date().toISOString(), finishedAt: '', status: 'pending', note: `定向加书 · ${batchId}` }));
  try { writeFileSync(join(CSV_DIR, name), csvText(rows)); } catch (e) { dlog(`加书CSV写失败 ${String(e.message || e)}`); return ''; }
  return name;
}

// ── 加书表回填（2026-11-14 作者令「加书表格不能只是显示加书那一刻，最后结果得回填到加书表格中」）──
// 扫全部 <机器名>-加书-*.csv：逐行按 书名+机器 匹实时行（同书跨机被总表去重时兜底只按书名）→ 更新
//   完成时间 / 结果 / 说明（说明=原「定向加书 · 批号」+ 实时说明，替换式幂等不叠串）；内容变了才写回。
// 触发点与按天表同批（hBooks / 跑中 status 轮询 / 批末快照 / 加书当时）→ 终态后必然回填；export=供自检直调。
export function backfillAddCsvs(liveRows) {
  if (!Array.isArray(liveRows) || !liveRows.length) return 0;
  let files = [];
  try { files = readdirSync(CSV_DIR).filter(f => /-加书-\d{8}-\d{6}\.csv$/.test(f)); } catch { return 0; }
  const byKey = new Map(), byBook = new Map();
  for (const r of liveRows) {
    if (!r || !r.book) continue;
    byKey.set(`${r.book}|${r.machineLabel || ''}`, r);
    if (!byBook.has(r.book)) byBook.set(r.book, r);
  }
  let changed = 0;
  for (const f of files) {
    const p = join(CSV_DIR, f);
    let grid;
    try { grid = parseCsvText(readFileSync(p, 'utf8')); } catch { continue; }
    if (grid.length < 2) continue;
    const head = grid[0];
    const iBook = head.indexOf('书名'), iMac = head.indexOf('机器'), iFin = head.indexOf('完成时间'),
          iRes = head.indexOf('结果'), iNote = head.indexOf('说明');
    if (iBook < 0 || iRes < 0) continue;
    let hit = false;
    for (let i = 1; i < grid.length; i++) {
      const r = grid[i];
      const live = byKey.get(`${r[iBook]}|${r[iMac]}`) || byBook.get(r[iBook]);
      if (!live) continue;
      const res = STATUS_CN[live.status] || live.status;
      if (res && r[iRes] !== res) { r[iRes] = res; hit = true; }
      if (iFin >= 0 && live.finishedAt) { const fin = fmtBJ(live.finishedAt); if (fin && r[iFin] !== fin) { r[iFin] = fin; hit = true; } }
      if (iNote >= 0 && live.note) {
        const base = r[iNote] || '';
        const prov = (base.match(/^(定向加书 · \S+)/) || [base])[0];
        const want = prov ? `${prov} · ${live.note}` : String(live.note);
        if (r[iNote] !== want) { r[iNote] = want; hit = true; }
      }
    }
    if (!hit) continue;
    try { writeFileSync(p, csvText2d(grid)); changed++; } catch (e) { dlog(`加书表回填写失败 ${f} ${String(e.message || e)}`); }
  }
  return changed;
}

// GET /api/dispatch/csvlist → CSV 文件清单（供页面下拉下载）
function hCsvList(res) {
  ensureCsvDir();
  let files = [];
  try {
    files = readdirSync(CSV_DIR).filter(f => f.endsWith('.csv')).map(f => {
      let rows = 0;
      try { rows = Math.max(0, readFileSync(join(CSV_DIR, f), 'utf8').split(/\r?\n/).filter(Boolean).length - 1); } catch {}
      let at = 0; try { at = statSync(join(CSV_DIR, f)).mtimeMs; } catch {}
      return { name: f, at, rows, kind: /-加书-\d{8}-\d{6}\.csv$/.test(f) ? 'add' : f.startsWith('成功-') ? 'success' : f.startsWith('未找到-') ? 'nofound' : f.startsWith('批-') ? 'batch' : 'daily' };
    }).sort((a, b) => b.at - a.at);
  } catch { /* 空目录 */ }
  sendJson(res, 200, { ok: true, dir: CSV_DIR, today: bjDayOf(new Date().toISOString()), files });
}
// GET /api/dispatch/csv?name= → 下载单个 CSV（白名单：仅 CSV_DIR 下 *.csv，防路径穿越）
function hCsvGet(res, name) {
  const base = String(name || '');
  if (!/^[^/\\]+\.csv$/.test(base)) return sendJson(res, 400, { ok: false, error: 'bad csv name' });
  const p = join(CSV_DIR, base);
  if (!existsSync(p)) return sendJson(res, 404, { ok: false, error: 'csv not-found' });
  // ⚠️ HTTP 头只能 ASCII：中文文件名直写 content-disposition 会 ERR_INVALID_CHAR 打崩进程（2026-11-13 实锤）
  //    → ASCII 占位 filename + RFC5987 filename*（浏览器按 UTF-8 解出原名）
  const ascii = base.replace(/[^\x20-\x7E]/g, '_');
  res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(base)}`,
    'cache-control': 'no-store' });
  res.end(readFileSync(p));
}

// GET /api/dispatch/books?batchId= → 单批逐本表格行（缺省=当前批；history/表格共用）
function hBooks(res, batchId) {
  const id = batchId || dispatch.batchId;
  if (!id) return sendJson(res, 200, { ok: true, batchId: null, current: false, running: dispatch.running, rows: [], counts: { total: 0 }, byMachine: {} });
  try {
    const { rows, counts, byMachine, orderMeta } = batchBookRows(id);
    upsertDaily(rows);                                                    // 按天 CSV：同书 upsert 只留最新（作者令①）
    writeBatchCsvs(id, rows);                                             // 每批两份表（批全量 + 成功），内容变了原地刷新
    backfillAddCsvs(rows);                                                // 加书表回填（作者 2026-11-14 令「最后结果得回填」）
    sendJson(res, 200, { ok: true, batchId: id, current: id === dispatch.batchId, running: dispatch.running, rows, counts, byMachine, orderMeta });
  } catch (e) { sendJson(res, 500, { ok: false, error: String(e.message || e) }); }
}

// ═══════════════ 备书区（2026-11-13 作者令「有一个备书选平台的过程，最后一起分发」）═══════════════
// 备书清单持久化到 dispatch-stage.json：可反复加书（同书再次录入=覆盖平台）、改平台、删；最后「一起分发」
//   = 按启用机轮转均分（每本书带自己的平台）→ 走既有 /api/dispatch/start {confirm,newBatch,shares} 起跑。
// 分发本身不写本文件（清空由前端在 start 成功后调 /stage/clear），失败则清单原样保留可重来。
const STAGE_FILE = join(TMP, 'dispatch-stage.json');
const STAGE_PLAT = ['qimao', 'dianzhong', 'jiuzhou', 'fanqie'];
function loadStage() {
  try { const j = JSON.parse(readFileSync(STAGE_FILE, 'utf8')); return j && Array.isArray(j.books) ? j : { books: [] }; }
  catch { return { books: [] }; }
}
function saveStage(s) {
  try { writeFileSync(STAGE_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), books: s.books }, null, 1)); }
  catch (e) { dlog(`STAGE 写失败 ${String(e.message || e)}`); }
}
const stageStat = (books) => { const by = {}; for (const b of books || []) by[b.platform] = (by[b.platform] || 0) + 1; return by; };
const normPlat = (p) => (STAGE_PLAT.includes(p) ? p : 'qimao');

// 备书 → 均分（纯函数）：启用机轮转，每本书带自己的平台；同书兜底去重
//   2026-11-14：order=去重后的作者原始顺序（分段汇总表真源），随 split 回传 → start 落盘
function splitStaged(books) {
  const act = DISPATCH_MACHINES.filter(m => !m.off);
  const shares = {};
  for (const m of DISPATCH_MACHINES) if (m.off) shares[m.alias] = [];
  const seen = new Set();
  const order = [];
  let i = 0;
  for (const b of books || []) {
    const book = String((b && b.book) || '').trim();
    if (!book || seen.has(book)) continue;
    seen.add(book);
    order.push(book);
    const m = act[i % act.length]; i++;
    (shares[m.alias] || (shares[m.alias] = [])).push({ platform: normPlat(b.platform), book });
  }
  return { shares, order, machines: act };
}

// GET /api/dispatch/stage → 备书清单 + 按平台统计
function hStageGet(res) {
  const s = loadStage();
  sendJson(res, 200, { ok: true, books: s.books, updatedAt: s.updatedAt || '', total: s.books.length, byPlat: stageStat(s.books) });
}
// POST /api/dispatch/stage/add {books[], platform} → 追加；同书已存在=覆盖平台（同书只留最新，作者口径）
async function hStageAdd(req, res) {
  const p = await readBody(req);
  if (!p || !Array.isArray(p.books) || !p.books.length) return sendJson(res, 400, { ok: false, error: '缺 books 数组' });
  if (p.books.length > 500) return sendJson(res, 400, { ok: false, error: '单次上限 500 本' });
  const platform = normPlat(p.platform);
  const s = loadStage();
  const idx = new Map(s.books.map((b, i) => [b.book, i]));
  const now = new Date().toISOString();
  let added = 0, updated = 0;
  for (const raw of p.books) {
    const book = String(raw || '').trim();
    if (!book) continue;
    const i = idx.get(book);
    if (i != null) {
      if (s.books[i].platform !== platform) { s.books[i].platform = platform; s.books[i].at = now; updated++; }
    } else { s.books.push({ book, platform, at: now }); idx.set(book, s.books.length - 1); added++; }
  }
  saveStage(s);
  dlog(`STAGE +${added} 改${updated} 平台=${platform} → 共 ${s.books.length} 本`);
  sendJson(res, 200, { ok: true, added, updated, total: s.books.length, byPlat: stageStat(s.books) });
}
// POST /api/dispatch/stage/del {books[]} → 删除
async function hStageDel(req, res) {
  const p = await readBody(req);
  const del = new Set((p && Array.isArray(p.books) ? p.books : []).map(x => String(x).trim()).filter(Boolean));
  if (!del.size) return sendJson(res, 400, { ok: false, error: '缺 books 数组' });
  const s = loadStage();
  const before = s.books.length;
  s.books = s.books.filter(b => !del.has(b.book));
  saveStage(s);
  sendJson(res, 200, { ok: true, removed: before - s.books.length, total: s.books.length, byPlat: stageStat(s.books) });
}
// POST /api/dispatch/stage/clear {confirm:true} → 清空（分发成功后由前端调）
async function hStageClear(req, res) {
  const p = await readBody(req);
  if (!p || p.confirm !== true) return sendJson(res, 400, { ok: false, error: '需 confirm:true' });
  const s = loadStage();
  const n = s.books.length;
  saveStage({ books: [] });
  dlog(`STAGE 清空（原 ${n} 本）`);
  sendJson(res, 200, { ok: true, cleared: n });
}
// POST /api/dispatch/stage/split → 均分试算（纯读不落盘；前端预览 → confirm 后拿 shares 去 start）
async function hStageSplit(req, res) {
  const p = await readBody(req);
  const staged = loadStage().books;
  const books = (p && Array.isArray(p.books) && p.books.length) ? p.books : staged;
  if (!books.length) return sendJson(res, 400, { ok: false, error: '备书清单为空' });
  const { shares, order, machines } = splitStaged(books);
  const rows = machines.map(m => ({ alias: m.alias, label: m.label, name: m.name,
    n: (shares[m.alias] || []).length, books: (shares[m.alias] || []).map(t => t.book) }));
  sendJson(res, 200, { ok: true, total: rows.reduce((s2, r) => s2 + r.n, 0), rows, shares, order, byPlat: stageStat(books) });
}

// GET /api/dispatch/status → 台账聚合 + 运行态
function hStatus(res) {
  const out = {
    ok: true, batchId: dispatch.batchId, running: dispatch.running,
    phase: dispatch.phase, stopFlag: dispatch.stop.flag,
    paused: [...dispatch.stop.paused], loops: Object.keys(dispatch.loops),   // 定向暂停/循环注册表（前端版本探测位）
    params: dispatch.params,   // 本批参数（null=FIXED 缺省）
    pendingRerun: rerunSummary(),   // 重跑登记（2026-11-16）：null=无登记；{books,platform,srcBatch,at}
    machineState: dispatch.machineState,   // 正在排队(observing)/未排入(todo) 实时态
    fixed: { date: FIXED.date, music: FIXED.music, image: FIXED.image, deco: FIXED.deco, scro: FIXED.scro, special: FIXED.special, group: FIXED.group, stages: FIXED.stages },
    machines: DISPATCH_MACHINES.map(m => ({ alias: m.alias, id: m.id, label: m.label, name: m.name, off: !!m.off })),
    logs: dispatch.logs.slice(-100),
    results: dispatch.results,
  };
  // 按天 CSV 在跑时持续刷新（作者令①：不依赖前端是否开着结果表格）；加书表同拍回填
  if (dispatch.batchId && dispatch.running) {
    try { const rr = batchBookRows(dispatch.batchId).rows; upsertDaily(rr); backfillAddCsvs(rr); }
    catch (e) { dlog(`日CSV刷新失败 ${String(e.message || e)}`); }
  }
  if (dispatch.batchId) {
    try { out.agg = aggregateStatus(dispatch.batchId).perMachine; } catch (e) { out.aggErr = String(e.message || e); }
    try {
      out.result = batchResult(dispatch.batchId);
      out.result.text = batchResultText(dispatch.batchId);   // 四组文本（引擎单一真源，前端直接显示）
    } catch (e) { out.resultErr = String(e.message || e); }   // 批次结果（作者 2026-11-12 令）
  }
  sendJson(res, 200, out);
}

// POST /api/dispatch/preview {books[], platform} → 均分试算（纯函数不落盘）
async function hPreview(req, res) {
  const p = await readBody(req);
  if (!p || !Array.isArray(p.books) || !p.books.length) return sendJson(res, 400, { ok: false, error: '缺 books 数组' });
  if (p.books.length > 500) return sendJson(res, 400, { ok: false, error: '书单超 500 本上限' });
  const platform = String(p.platform || 'qimao');
  const { shares, order, total, dupRemoved, machines: actRows } = previewSplit(p.books, platform);
  const rows = actRows.map(mm => ({ ...mm, n: (shares[mm.alias] || []).length, books: shares[mm.alias] || [] }));   // 均分行只含启用机（机器C 退出）
  const ov = p.params && typeof p.params === 'object' ? p.params : {};   // UI 参数覆盖（缺省=FIXED 拍板值）
  sendJson(res, 200, { ok: true, platform, total, dupRemoved, rows, shares, order,
    fixed: { date: ov.date ?? FIXED.date, music: ov.music ?? FIXED.music, image: ov.image ?? FIXED.image,
             deco: ov.deco ?? FIXED.deco, scro: ov.scro ?? FIXED.scro,
             special: FIXED.special, group: FIXED.group,
             stages: ov.stages ?? FIXED.stages } });
}

// 起批核心（2026-11-16 抽取，spec §4）：hStart 薄壳与重跑登记自动起批共用，返回 {ok,status,batchId,phase,spawned?,error?}
//   抽取边界：bad json／confirm／续接份额一致性校验留在 hStart；防双跑闸+newBatch 建批+spawn 循环进 doStart。
//   对外行为不变：hStart 按 status 透传，成功回包字段与旧版逐字一致。
function doStart(p) {
  if (Object.keys(dispatch.loops).length) return { ok: false, status: 409, error: '已有机器循环在跑（防双跑）——先等完成或定向恢复', batchId: dispatch.batchId, looping: Object.keys(dispatch.loops) };
  const phase = p.phase === 're' ? 're' : 'full';
  // batchId 生命周期（spec §3）：newBatch=强制新建并落份额文件；否则续接当前批（份额以磁盘为准，
  // 防「粘了新书单却静默跑旧份额」——body 份额与磁盘不一致=400，须勾新批）。新建立即持久化防面板重启绕台账。
  let shares = null;
  let resumed = false;
  if (!p.newBatch && dispatch.batchId) {
    try {
      const diskShares = loadShares(dispatch.batchId);
      const bodyStr = JSON.stringify(p.shares || null);
      if (p.shares && bodyStr !== JSON.stringify(diskShares)) {
        return { ok: false, status: 400, error: `书单与当前批 ${dispatch.batchId} 份额不一致——续接请清空书单，或勾选「新批」` };
      }
      shares = diskShares; resumed = true;
    } catch { dispatch.batchId = null; }   // 旧份额文件不在=才新建
  } else if (p.newBatch) {
    dispatch.batchId = null;
  }
  if (!shares) {
    shares = p.shares;
    if (!shares) {
      if (!Array.isArray(p.books) || !p.books.length) return { ok: false, status: 400, error: '缺 shares 或 books' };
      shares = previewSplit(p.books, String(p.platform || 'qimao')).shares;
    }
    // 六机键校验（缺键=份额不全，起跑前拦）
    for (const m of DISPATCH_MACHINES) if (!Array.isArray(shares[m.alias])) return { ok: false, status: 400, error: `shares 缺 ${m.alias}` };
    const d = new Date(); const p2 = n => String(n).padStart(2, '0');
    const hex = Math.random().toString(16).slice(2, 6);
    dispatch.batchId = `freebatch-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}-${hex}`;
    try { writeFileSync(join(TMP, `${dispatch.batchId}-shares.json`), JSON.stringify(shares, null, 2)); } catch (e) { return { ok: false, status: 500, error: '份额文件写入失败: ' + e.message }; }
    // 顺序真源（2026-11-14 分段汇总表）：新批落 <batchId>-order.json —— 前端透传 order（精确）> books 直推（精确）
    // > shares 轮转逆推兜底（previewSplit/splitStaged 现均轮转，逆推即精确；兜底路保守标 approx 界面打 ≈）
    {
      let ord = null, oSrc = 'recon-rr', oApprox = true;
      if (Array.isArray(p.order) && p.order.length) { ord = [...new Set(p.order.map(b => String(b || '').trim()).filter(Boolean))]; oSrc = 'start-order'; oApprox = false; }
      else if (Array.isArray(p.books) && p.books.length) { ord = [...new Set(p.books.map(b => String(b || '').trim()).filter(Boolean))]; oSrc = 'start-books'; oApprox = false; }
      else ord = reconOrder(shares);
      if (ord.length) saveOrder(dispatch.batchId, ord, oSrc, oApprox);
    }
    // 结果表格：给本批每本盖「添加时间」章（2026-11-13 作者令；幂等，只补缺章）
    const createdIso = new Date().toISOString();
    for (const [al, list] of Object.entries(shares)) stampBooksAt(dispatch.batchId, al, (list || []).map(t => t && t.book), createdIso);
  }
  // 全量 start = 跑所有机 → 清定向暂停与全局停；循环经 spawnLoop 注册（面板重启=循环丢，台账断点兜底）
  const hadPaused = dispatch.stop.paused.size;
  dispatch.phase = phase; dispatch.stop = { flag: false, paused: new Set() }; dispatch.results = null; dispatch.logs = [];
  persistLastBatch();
  if (p.params && typeof p.params === 'object') dispatch.params = p.params;   // 带参数=更新本批参数（不带=沿用/缺省）
  const act = DISPATCH_MACHINES.filter(m => !m.off);
  const offM = DISPATCH_MACHINES.filter(m => m.off);
  dlog(`${resumed ? 'RESUME' : 'START'} batch=${dispatch.batchId} phase=${phase} shares=${act.map(m => `${m.alias}:${(shares[m.alias] || []).length}`).join(',')}${offM.length ? ` | off:${offM.map(m => m.alias + '(不分书)').join(',')}` : ''}${hadPaused ? `（清定向暂停 ${hadPaused} 机）` : ''}`);
  const spawned = (process.env.CW_DRY === '1')   // 自检冒烟档（cw-rerun-selftest）：只落批件不 spawn 循环，同 GW_DRY 口径
    ? 0
    : act.map(m => spawnLoop(m, shares, phase)).filter(Boolean).length;   // off 机不 spawn（旧批它的剩余本也不跑）
  return { ok: true, status: 200, batchId: dispatch.batchId, phase, spawned, ...(process.env.CW_DRY === '1' ? { dry: true } : {}) };
}

// POST /api/dispatch/start {confirm:true, shares|books+platform, phase, re?} → 起执行循环
async function hStart(req, res) {
  const p = await readBody(req);
  if (!p) return sendJson(res, 400, { ok: false, error: 'bad json' });
  if (p.confirm !== true) return sendJson(res, 400, { ok: false, error: '需 confirm:true（已过二次确认）' });
  const r = doStart(p);
  // 成功回包字段与旧版逐字一致（ok/batchId/phase/spawned）；失败带 error/其余原样
  if (r.ok) return sendJson(res, 200, { ok: true, batchId: r.batchId, phase: r.phase, spawned: r.spawned });
  return sendJson(res, r.status || 500, r);
}

// POST /api/dispatch/rerun {confirm:true, books[], kind?, platform, srcBatch} → 重跑登记（2026-11-16 作者令，spec §4）
//   覆盖式登记；空闲（无循环在跑）=立即起批（started:true=消费登记）；在跑=queued:true 等批尾自动起。
//   kind='nofound'|'fail'（2026-11-16 作者令「失败的也应该有重跑按钮」，缺省 nofound；白名单外一律 400 不猜）。
async function hRerun(req, res) {
  const p = await readBody(req);
  if (!p) return sendJson(res, 400, { ok: false, error: 'bad json' });
  if (p.confirm !== true) return sendJson(res, 400, { ok: false, error: '需 confirm:true（已过二次确认）' });
  const kind = p.kind == null || p.kind === '' || p.kind === 'nofound' ? 'nofound' : p.kind === 'fail' ? 'fail' : null;
  if (!kind) return sendJson(res, 400, { ok: false, error: 'kind 只认 nofound|fail（重跑未找到 / 重跑失败）' });
  const books = [...new Set((Array.isArray(p.books) ? p.books : []).map(s => String(s || '').trim()).filter(Boolean))];
  if (!books.length) return sendJson(res, 400, { ok: false, error: `缺 books（${kind === 'fail' ? '失败' : '未找到'}书单为空）` });
  if (books.length > 500) return sendJson(res, 400, { ok: false, error: '书单超 500 本上限（同 preview 口径）' });
  const had = pendingRerun ? pendingRerun.books.length : 0;
  const hadKind = had ? (rerunKind() === 'fail' ? '失败' : '未找到') : '';
  // order（2026-11-16 作者令「总表重跑未找到书籍时，总表的顺序不能打乱」）：前端按原批 pos 传作者书单顺序，
  //   登记跨「批尾自动起批」也要带着 → 两条起批路都透传给 doStart 的 p.order 分支（缺省回落 books 序，行为不变）。
  const order = [...new Set((Array.isArray(p.order) && p.order.length ? p.order : books).map(s => String(s || '').trim()).filter(Boolean))];
  pendingRerun = { books, kind, order, platform: String(p.platform || 'qimao'), srcBatch: String(p.srcBatch || dispatch.batchId || ''), at: new Date().toISOString() };
  saveRerun();
  dlog(`RERUN-REG 登记重跑${kind === 'fail' ? '失败' : '未找到'} ${books.length} 本${had ? `（覆盖上次登记 ${hadKind} ${had} 本）` : ''}（源批 ${pendingRerun.srcBatch || '—'}）`);
  if (!dispatch.running && !Object.keys(dispatch.loops).length && process.env.CW_FORCE_QUEUED !== '1') {   // 尾条件=自检档模拟在跑（cw-rerun-selftest）
    const r = doStart({ confirm: true, newBatch: true, books, order, platform: pendingRerun.platform, phase: 'full' });
    if (r.ok) { clearRerun(); return sendJson(res, 200, { ok: true, started: true, batchId: r.batchId, spawned: r.spawned, books: books.length }); }
    // 立即起批未成：登记保留（下个批尾再试），如实回错
    return sendJson(res, r.status || 500, { ok: false, error: '登记已保存但立即起批未成：' + r.error, queued: true });
  }
  sendJson(res, 200, { ok: true, started: false, queued: true, books: books.length, pendingRerun: rerunSummary() });
}

// POST /api/dispatch/rerun/cancel → 清重跑登记（幂等）
async function hRerunCancel(req, res) {
  const had = pendingRerun ? pendingRerun.books.length : 0;
  clearRerun();
  dlog(`RERUN-CANCEL ${had ? `已取消重跑登记（${had} 本）` : '无登记（幂等）'}`);
  sendJson(res, 200, { ok: true, cancelled: !!had, pendingRerun: null });
}

// POST /api/dispatch/stop → 只置标志（在途本跑完即止派新本）
async function hStop(req, res) {
  if (!dispatch.running) return sendJson(res, 400, { ok: false, error: '当前无在跑批次' });
  dispatch.stop.flag = true;
  dlog('STOP 置停止标志（在途本跑完即止，不杀机器侧）');
  sendJson(res, 200, { ok: true, batchId: dispatch.batchId });
}

// POST /api/dispatch/pause {machine} → 定向暂停（该机在途本跑完即停派，其它机不受影响）
async function hPause(req, res) {
  const p = await readBody(req);
  const m = p && machineByAlias(p.machine);
  if (!m) return sendJson(res, 400, { ok: false, error: '缺 machine（六机 alias 之一）' });
  if (m.off) return sendJson(res, 400, { ok: false, error: `${m.label} 已退出 free 分支（作者 2026-11-12 令）` });
  if (!dispatch.batchId) return sendJson(res, 400, { ok: false, error: '无活动批' });
  if (dispatch.stop.flag) return sendJson(res, 400, { ok: false, error: '批已全局停止——先「续接」恢复后再定向暂停' });
  if (dispatch.stop.paused.has(m.alias)) return sendJson(res, 200, { ok: true, machine: m.alias, already: true });
  dispatch.stop.paused.add(m.alias);
  persistLastBatch();
  dlog(`PAUSE ${m.alias} 定向暂停（${dispatch.loops[m.alias] ? '在途本跑完即停派' : '循环未在跑，恢复前不派'}）`);
  sendJson(res, 200, { ok: true, machine: m.alias, looping: !!dispatch.loops[m.alias] });
}

// POST /api/dispatch/resume {machine} → 解除定向暂停 + 重启该机循环（台账断点续接）
async function hResume(req, res) {
  const p = await readBody(req);
  const m = p && machineByAlias(p.machine);
  if (!m) return sendJson(res, 400, { ok: false, error: '缺 machine' });
  if (m.off) return sendJson(res, 400, { ok: false, error: `${m.label} 已退出 free 分支，不可恢复派书` });
  if (!dispatch.batchId) return sendJson(res, 400, { ok: false, error: '无活动批' });
  let shares;
  try { shares = loadShares(dispatch.batchId); } catch { return sendJson(res, 400, { ok: false, error: '份额文件缺失，无法续接' }); }
  dispatch.stop.paused.delete(m.alias);
  persistLastBatch();
  let spawned = false;
  if (!dispatch.loops[m.alias]) spawned = spawnLoop(m, shares, dispatch.phase || 'full');
  dlog(`RESUME ${m.alias} ${spawned ? '恢复并重启循环（带剩余本）' : '恢复（循环本就在跑）'}`);
  sendJson(res, 200, { ok: true, machine: m.alias, spawned });
}

// POST /api/dispatch/add {confirm:true, machine, books[], platform} → 定向加书（份额落盘即生效；作者 2026-11-13 令「加书不等空闲」）
//   2026-11-14 作者令：每次加书必落一份 csv（<机器名>-加书-<时间>.csv + 按天结果表即时入账，回包带 csv 文件名）；
//   跑出终态后 backfillAddCsvs 自动把结果回填进该表（完成时间/结果/说明）。
//   A：批空闲/本机无循环 → 直接 spawnLoop 起跑该机（原「下次启动带上」作废）；
//   B：本机循环在跑 → 只落盘，由循环热注入（l5-dispatch hotInject，≤10s 投进该机队列，零暂停零 drop）；
//   暂停中 → 落盘等恢复（恢复时读盘带上）；全局停派中 → 400 先「续接」清标志（防加了不动的误判）。
async function hAdd(req, res) {
  const p = await readBody(req);
  const m = p && machineByAlias(p.machine);
  if (!m) return sendJson(res, 400, { ok: false, error: '缺 machine' });
  if (m.off) return sendJson(res, 400, { ok: false, error: `${m.label} 已退出 free 分支，不可加书` });
  if (!p || p.confirm !== true) return sendJson(res, 400, { ok: false, error: '需 confirm:true' });
  if (!dispatch.batchId) return sendJson(res, 400, { ok: false, error: '无活动批（先启动一批）' });
  if (!Array.isArray(p.books) || !p.books.length) return sendJson(res, 400, { ok: false, error: '缺 books 数组' });
  if (p.books.length > 200) return sendJson(res, 400, { ok: false, error: '单次加书上限 200 本' });
  if (dispatch.stop.flag) return sendJson(res, 400, { ok: false, error: '批已全局停止（停派标志在，加了不会跑）——先点「▶ 续接剩余本」清标志再加书' });
  const platform = String(p.platform || 'qimao');
  const r = addToShares(dispatch.batchId, m.alias, p.books, platform);
  if (r.added.length) stampBooksAt(dispatch.batchId, m.alias, r.added);   // 结果表格：定向加书实时盖「添加时间」章
  if (r.added.length) appendOrder(dispatch.batchId, r.added);             // 顺序真源：加书追加 order 尾部（同书不重复记，分段表不重复计）
  let alreadyDone = 0;
  if (r.added.length) {
    try {
      const term = new Set(readLedger(dispatch.batchId, m.alias).filter(x => TERMINAL.has(x.outcome)).map(x => `${x.platform}|${x.book}`));
      alreadyDone = r.added.filter(b => term.has(`${platform}|${b}`)).length;   // 加了台账已终态的本 → 循环会跳过
    } catch {}
  }
  let mode = 'idle';
  if (!r.added.length) mode = 'no-op';
  else if (dispatch.stop.paused.has(m.alias)) {
    // 暂停中：循环 halted 不消费份额 mtime → 先落盘，恢复时读盘带上（hResume）或同一循环热注入
    mode = 'paused-wait';
    dlog(`ADD ${m.alias} +${r.added.length} 本（重复跳过 ${r.skipped.length}）→ 该机暂停中，恢复时带上`);
  } else if (dispatch.loops[m.alias]) {
    // 本机循环在跑：只落盘，循环下个观察轮(≤10s)热注入并投队列——不再暂停等在途本、不再 drop 已排队条目
    mode = 'hot';
    dlog(`ADD ${m.alias} +${r.added.length} 本（重复跳过 ${r.skipped.length}）→ 热注入在跑循环，≤10s 投进该机队列`);
    // 竞态兜底：加书瞬间循环可能恰好自然退出（末轮已判 pending=false，热注入没赶上）→ 3s 后复查补起
    setTimeout(() => {
      try {
        if (!dispatch.batchId || dispatch.stop.flag || dispatch.stop.paused.has(m.alias) || dispatch.loops[m.alias]) return;
        spawnLoop(m, loadShares(dispatch.batchId), dispatch.phase || 'full');
        dlog(`ADD ${m.alias} 循环已退出未赶上热注入 → 已补起带新书`);
      } catch (e) { dlog(`ADD ${m.alias} 竞态复查失败 ${String(e.message || e)}（份额已落盘，可手动续接）`); }
    }, 3000);
  } else {
    // 批空闲 / 其它机在跑但本机无循环 → 直接起跑该机（原「下次启动带上」idle 分支作废，作者 2026-11-13 令）
    mode = 'started';
    const spawned = spawnLoop(m, loadShares(dispatch.batchId), dispatch.phase || 'full');
    dlog(`ADD ${m.alias} +${r.added.length} 本（重复跳过 ${r.skipped.length}）→ ${spawned ? '立即起跑该机' : '循环刚被占用，份额已落盘由在跑循环热注入'}`);
  }
  // 作者 2026-11-14 令「每次給固定的机器加书时也应该有 csv 表格」：①独立加书表每本事件落一份 ②按天结果表即时入账（不等轮询/开表格）
  let addCsv = '';
  if (r.added.length) {
    addCsv = writeAddCsv(dispatch.batchId, m, r.added, platform);
    if (addCsv) dlog(`ADD-CSV 已落 ${addCsv}（${r.added.length} 本）`);
    try {
      const now = new Date().toISOString();
      const atMap = ((loadBooksAt()[dispatch.batchId] || {}).books || {})[m.alias] || {};   // 添加时间取盖章真值（stampBooksAt 刚落）
      upsertDaily(r.added.map(b => ({ book: String(b), machine: m.alias, machineLabel: m.label, platform: platCn(platform),
        addedAt: atMap[b] || now, finishedAt: '', status: 'pending', note: '定向加书' })));
      backfillAddCsvs(batchBookRows(dispatch.batchId).rows);   // 加书表回填（已终态的本立刻写回结果）
    } catch (e) { dlog(`加书按天CSV入账失败 ${String(e.message || e)}`); }
  }
  sendJson(res, 200, { ok: true, machine: m.alias, added: r.added, skipped: r.skipped, alreadyDone, mode, total: r.total, csv: addCsv });
}

// GET /api/dispatch/history → 结果历史（最近 20 批，按时间降序；附逐本统计 counts 供表格/下拉显示）
function hHistory(res) {
  let all = {};
  try { all = JSON.parse(readFileSync(RESULTS_FILE, 'utf8')); } catch { /* 无记录 */ }
  const batches = Object.entries(all)
    .map(([batchId, v]) => {
      let counts = null;
      try { counts = batchBookRows(batchId).counts; } catch { /* 单批读失败不拖垮列表 */ }
      return { batchId, at: v.at, text: v.text, counts };
    })
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    .slice(0, 20);
  sendJson(res, 200, { ok: true, batches });
}

// GET /api/dispatch/presets → 服务端代取词表（panel CORS 只放行同端口源，前端直连必被拦；缓存 10min）
let presetsCache = { at: 0, data: null };
async function hPresets(res) {
  if (presetsCache.data && Date.now() - presetsCache.at < 10 * 60 * 1000) return sendJson(res, 200, presetsCache.data);
  for (const m of DISPATCH_MACHINES) {
    try {
      const r = await fetch(`${m.url}/api/l5/free/presets`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (r.ok) { const j = await r.json(); if (j && j.ok) { presetsCache = { at: Date.now(), data: j }; return sendJson(res, 200, j); } }
    } catch { /* 换下一机 */ }
  }
  sendJson(res, 503, { ok: false, error: '六机 presets 均不可达' });
}

// ═══════════════ text 画像入队分支（2026-11-14 作者令「六客户机看板加上 text 分支功能，能直接控制单个机器的一键画像入队，仅此功能即可」）═══════════════
// 六台客户机 panel.mjs 现成 API：GET foldlist（画像子目录+label）/ GET books（分支内 txt 清单）/
//   POST enqueue-all（一键全画像入队，自带 dry 零写入预演与三层查重）/ POST enqueue（单分支入队，同一套查重）。
// 本端只做「按机定位 + 代理」，机器侧零改动零重启；CORS 同 hPresets：panel 只放行同端口源 → 前端直连必被拦，一律服务端代取。
function tmById(id) { return MACHINES.find(m => m.id === id); }
const TM_IDS = () => MACHINES.map(x => x.id).join('/');

// GET /api/text/folds?machine=<id> → 该机画像子目录清单 + 每分支 txt 数 + 该机前缀（prefix 硬闸真源，status 下发的 custPrefix）
async function hTextFolds(url, res) {
  const m = tmById(url.searchParams.get('machine'));
  if (!m) return sendJson(res, 400, { ok: false, error: `machine 须为 ${TM_IDS()}` });
  try {
    const [rF, rS] = await Promise.all([
      fetch(`${addrOf(m)}/api/l5/foldlist`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
      fetch(`${addrOf(m)}/api/l5/status`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
    ]);
    if (!rF.ok) return sendJson(res, 502, { ok: false, error: `${m.name} foldlist http ${rF.status}` });
    const jf = await rF.json();
    if (!jf || jf.ok !== true) return sendJson(res, 502, { ok: false, error: `${m.name} foldlist: ${String((jf && jf.error) || 'bad')}` });
    let prefix = '';
    try { if (rS.ok) { const js = await rS.json(); prefix = String((js && js.prefix) || ''); } } catch { /* 取不到=表单留空，最终由该机 l5PmErrors 裁决 */ }
    const items = Array.isArray(jf.items) ? jf.items : [];
    const counts = await Promise.all(items.map(async (it) => {   // 每分支 txt 计数（并取；单分支失败记 -1 不整单失败）
      try {
        const r = await fetch(`${addrOf(m)}/api/l5/books?dir=${encodeURIComponent(it.full)}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!r.ok) return -1;
        const jb = await r.json();
        return Array.isArray(jb.books) ? jb.books.length : -1;
      } catch { return -1; }
    }));
    sendJson(res, 200, {
      ok: true, machine: m.id, name: m.name, prefix, root: String(jf.dir || ''),
      items: items.map((it, i) => ({ name: it.name, full: it.full, labels: it.labels || {}, count: counts[i] })),
    });
  } catch (e) {
    sendJson(res, 502, { ok: false, error: `${m.name} 不可达: ${String((e && e.message) || e)}` });
  }
}

// POST /api/text/enqueue {confirm, machine, mode:'all'|'folds', folds:[full…], params:{date,deco,scro,port,prefix,special,group,stages}, dry?}
//   all  → 转发该机 /api/l5/enqueue-all（dry:true=零写入预演，出全分支 查重报表；不带 folds 或全勾选时走本档）
//   folds → 逐勾选分支：GET books 取清单 → 转发该机 /api/l5/enqueue（同一套三层查重）；dry=只扫清单不写（panel 单分支端点无 dry 位）
async function hTextEnqueue(req, res) {
  const p = await readBody(req);
  if (!p) return sendJson(res, 400, { ok: false, error: 'bad json' });
  const m = tmById(String(p.machine || ''));
  if (!m) return sendJson(res, 400, { ok: false, error: `machine 须为 ${TM_IDS()}` });
  const dry = p.dry === true;
  if (!dry && p.confirm !== true) return sendJson(res, 400, { ok: false, error: '需 confirm:true（已过二次确认）' });
  const mode = p.mode === 'folds' ? 'folds' : 'all';
  const params = (p.params && typeof p.params === 'object') ? p.params : {};
  const folds = [...new Set((Array.isArray(p.folds) ? p.folds : []).map(String).filter(Boolean))];
  if (mode === 'folds' && !folds.length) return sendJson(res, 400, { ok: false, error: '未勾选画像分支' });
  const fwd = async (path, body) => {   // 转发到所选单机；非 2xx / ok:false 一律带该机原文错误上抛（不换路不重试）
    const r = await fetch(addrOf(m) + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120000),
    });
    let j = null; try { j = await r.json(); } catch { /* 非 JSON 回包 */ }
    if (!r.ok || !j || j.ok !== true) {
      const err = new Error(String((j && j.error) || `http ${r.status}`));
      err.status = (!r.ok && r.status) || 502;
      throw err;
    }
    return j;
  };
  try {
    if (mode === 'all') {
      const j = await fwd('/api/l5/enqueue-all', dry ? { params, dry: true } : { params });
      return sendJson(res, 200, { ok: true, machine: m.id, mode: 'all', dry, root: String(j.root || ''), groups: j.groups || [], summary: j.summary || null });
    }
    const groups = [], results = [];
    let summary = null;
    for (const fold of folds) {
      try {
        const jb = await fwd(`/api/l5/books?dir=${encodeURIComponent(fold)}`);
        const names = (jb.books || []).map(b => (b && b.name) || String(b)).filter(Boolean);
        const g = { fold, dir: fold, total: names.length };
        if (dry) { groups.push({ ...g, scan: true }); continue; }
        if (!names.length) { groups.push({ ...g, queued: 0, note: '无 txt' }); continue; }
        const je = await fwd('/api/l5/enqueue', { books: names, fold, params });
        const tally = { queued: 0, dup: 0, done: 0, running: 0, 'no-file': 0 };
        for (const rr of (je.results || [])) { const k = rr && rr.result; if (k) tally[k] = (tally[k] || 0) + 1; }
        results.push(...(je.results || []));
        summary = je.summary || summary;
        groups.push({ ...g, ...tally });
      } catch (e) {
        const err = new Error(`分支「${String(fold).split(/[\\/]/).filter(Boolean).slice(-1)[0] || fold}」: ${String((e && e.message) || e)}`);
        err.status = (e && e.status) || 502;
        throw err;
      }
    }
    return sendJson(res, 200, { ok: true, machine: m.id, mode: 'folds', dry, groups, results: dry ? undefined : results, summary });
  } catch (e) {
    sendJson(res, (e && e.status) || 502, { ok: false, error: `${m.name}: ${String((e && e.message) || e)}` });
  }
}

const server = http.createServer((req, res) => {
 try {   // 全局兜底：任何处理段抛错只回 500，绝不把看板进程打崩（2026-11-13 ERR_INVALID_CHAR 打崩实锤）
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  // 调度区端点（POST 仅此三条 + GET 两条；其余 POST 一律 405 → 看板区保持只读语义）
  if (path === '/api/dispatch/status' && req.method === 'GET') return hStatus(res);
  if (path === '/api/dispatch/presets' && req.method === 'GET') return hPresets(res);
  if (path === '/api/dispatch/history' && req.method === 'GET') return hHistory(res);
  if (path === '/api/dispatch/books' && req.method === 'GET') return hBooks(res, url.searchParams.get('batchId'));
  if (path === '/api/dispatch/csvlist' && req.method === 'GET') return hCsvList(res);
  if (path === '/api/dispatch/csv' && req.method === 'GET') return hCsvGet(res, url.searchParams.get('name'));
  if (path === '/api/dispatch/stage' && req.method === 'GET') return hStageGet(res);
  if (path === '/api/dispatch/stage/add' && req.method === 'POST') return void hStageAdd(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/stage/del' && req.method === 'POST') return void hStageDel(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/stage/clear' && req.method === 'POST') return void hStageClear(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/stage/split' && req.method === 'POST') return void hStageSplit(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/preview' && req.method === 'POST') return void hPreview(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/start' && req.method === 'POST') return void hStart(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/rerun' && req.method === 'POST') return void hRerun(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));   // 2026-11-16 重跑登记（常驻按钮）
  if (path === '/api/dispatch/rerun/cancel' && req.method === 'POST') return void hRerunCancel(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/stop' && req.method === 'POST') return void hStop(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/pause' && req.method === 'POST') return void hPause(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/resume' && req.method === 'POST') return void hResume(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/dispatch/add' && req.method === 'POST') return void hAdd(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  // text 画像入队分支（2026-11-14 作者令；GET 一条 + POST 一条，其余 /api/text/ 一律 405）
  if (path === '/api/text/folds' && req.method === 'GET') return void hTextFolds(url, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path === '/api/text/enqueue' && req.method === 'POST') return void hTextEnqueue(req, res).catch(e => sendJson(res, 500, { ok: false, error: String(e.message || e) }));
  if (path.startsWith('/api/text/')) {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('method-not-allowed');
    return;
  }
  if (path.startsWith('/api/dispatch/')) {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('method-not-allowed');
    return;
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('method-not-allowed');
    return;
  }
  if (path === '/api/snapshot') {
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify(snapshot()));
    return;
  }
  if (path === '/' || path === '/cust-watch.html') {
    try {
      const html = readFileSync(HTML_PATH);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('cust-watch.html not found: ' + String(e && e.message || e));
    }
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not-found');
 } catch (e) {
   console.error('[cust-watch] handler error:', (e && e.stack) || e);
   try { res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) })); } catch { /* 头已发/连接已断 */ }
 }
});

server.listen(PORT, BIND, () => {
  console.log(`[cust-watch] 只读看板已启动 http://${BIND}:${PORT}/  轮询 ${POLL_MS}ms × ${MACHINES.length} 机`);
});
