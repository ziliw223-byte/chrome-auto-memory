#!/usr/bin/env node
// V3 批跑收口脚本（2026-10-29 假回执根治；同日二次加固=拆相+网关锚点）
// phase:
//   submit — 只提交并等网关确认批存在后落盘退出（秒级；主代理必跑，禁交子代理）
//   wait   — 只等待/verify/summary（须批已在网关存在；可 --books 做集合自检）
//   check  — 读既有 --out 并与网关实时包比对（收口强制；假回执在此暴露）
//   audit  — 三证核对一发收口：只读比对 --out 与网关 summary（batchId/total/成败/verify），不回写（2026-10-31 新增）
//   status — 排障全息只读快照：--out 存在性/mtime/lastCheck + 网关实时 summary，零写入（2026-10-31 新增）
//   full   — submit+wait+verify+summary（兼容旧行为；新流程禁在子代理里跑 full）
// 回执只认本脚本原子落盘的 --out。禁 LLM 转抄数字。
// 退出码：0=ok；1=fatal/自检失败；2=用法错。
// wait 防重跑（2026-10-31 根治「薄壳重跑 wait 致 26 分钟假拖延」）：
//   ① 幂等短路——--out 已 ok:true 且 allDone → 秒级 exit 0 原样回吐既有回执，不再轮询；
//   ② wait 锁 <out>.wait.lock——持锁进程存活时再进 wait 一律 fatal wait-already-running（禁双跑）；
//      持锁进程已死=崩溃残留 → 自动清锁重入（waitlog 留痕）。
// 超时唯一真源（2026-10-31 根治 mac 无 timeout/WSL timeout 1900 双环境错位）：
//   --maxWait <秒> 总预算（默认 5400=旧 3 轮×1800s 等价），脚本内自轮询天然有界，
//   外部一律不再包 timeout 命令（mac/WSL 同一条命令）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { booksSha256, preflightShaDecision, PREFLIGHT_SHA_WARN_MISSING, normClTag } from './nc.mjs'; // 2026-11-03 意图锚：canonical sha 与 --preflightSha 裁决真源上提到 nc.mjs（三端同口径）

const DEFAULT_GW = 'http://laptop-3ogtp57b-1:9100';
const DEFAULT_HDR = '/Users/wangzili/.config/opencode/gw-header.txt';
const WAIT_SECONDS = 1800; // 单轮 batch-wait 长轮询上限（与网关 maxWait 对齐）
const DEFAULT_MAX_WAIT = 5400; // wait 总预算缺省=旧 3 轮×1800s 等价；超时唯一真源，禁外部 timeout 包装
const PHASES = new Set(['full', 'submit', 'wait', 'check', 'audit', 'status']);

function usage(msg) {
  process.stderr.write(`batch-runner: ${msg}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const a = {
    batchId: null,
    books: null,
    out: null,
    gateway: DEFAULT_GW,
    gwHeader: DEFAULT_HDR,
    resume: false,
    phase: 'full',
    maxWait: DEFAULT_MAX_WAIT,
    force: false,
    preflightSha: null, // 2026-11-03 意图锚（R2 过渡档）：preflight 回执里的 booksSha256
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--resume') { a.resume = true; continue; }
    if (k === '--force') { a.force = true; continue; }
    if (k === '--phase') { a.phase = String(v || ''); i++; continue; }
    if (k === '--batchId') { a.batchId = v; i++; continue; }
    if (k === '--books') { a.books = v; i++; continue; }
    if (k === '--out') { a.out = v; i++; continue; }
    if (k === '--gateway') { a.gateway = v; i++; continue; }
    if (k === '--gwHeader') { a.gwHeader = v; i++; continue; }
    if (k === '--preflightSha') { // 2026-11-03 意图锚：submit|full 用；值=preflight 回执 booksSha256
      const s = String(v || '').trim();
      if (!/^[0-9a-f]{64}$/i.test(s)) usage(`--preflightSha must be a 64-hex sha256, got ${JSON.stringify(v)}`);
      a.preflightSha = s.toLowerCase();
      i++;
      continue;
    }
    if (k === '--maxWait') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 60) usage(`--maxWait must be seconds >= 60, got ${v}`);
      a.maxWait = Math.floor(n);
      i++;
      continue;
    }
    usage(`unknown arg ${k}`);
  }
  if (!PHASES.has(a.phase)) usage(`--phase must be full|submit|wait|check|audit|status, got ${a.phase}`);
  if (!a.batchId) usage('--batchId required');
  if (!a.out) usage('--out required');
  if (a.phase === 'check' || a.phase === 'audit' || a.phase === 'status') return a; // 只读相：不需 books
  if ((a.phase === 'submit' || a.phase === 'full') && !a.resume && !a.books) usage('--books required for this phase');
  if (a.gwHeader && !fs.existsSync(a.gwHeader)) usage(`gwHeader not found: ${a.gwHeader}`);
  a.gateway = a.gateway.replace(/\/+$/, '');
  return a;
}

function loadBooks(booksPath) {
  const raw = JSON.parse(fs.readFileSync(booksPath, 'utf8'));
  const books = Array.isArray(raw) ? raw : raw.books;
  if (!Array.isArray(books) || books.length === 0) throw new Error('books empty');
  return books;
}

// booksSha256 已上提 runner/nc.mjs（2026-11-03 意图锚；本文件删本地副本改 import——canonical 口径
//   {taskId,bookName,l1,account,tier,tag} 按 taskId 排序，与 gateway preflight/submit 锚点三处同源）

// curl 与旧 batch-runner 同参；header 走 -H @file，Node 不读内容。
function curlJson(args, maxTimeSec) {
  const full = ['-sS', '--max-time', String(maxTimeSec), ...args];
  const r = spawnSync('curl', full, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: (maxTimeSec + 30) * 1000,
  });
  if (r.error) return { ok: false, error: String(r.error), stdout: '', stderr: r.stderr || '' };
  const stdout = (r.stdout || '').trim();
  let json = null;
  try { json = JSON.parse(stdout); } catch { /* keep null */ }
  return {
    ok: r.status === 0 && json !== null,
    status: r.status,
    json,
    raw: stdout,
    stderr: (r.stderr || '').trim(),
  };
}

function writeOut(outPath, obj) {
  const dir = path.dirname(path.resolve(outPath));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${outPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, outPath);
}

function fatal(outPath, batchId, fatalCode, detail, extra) {
  const receipt = {
    ok: false,
    phase: extra?.phase || null,
    batchId,
    fatal: fatalCode,
    detail: detail === undefined ? null : detail,
    gatewayConfirmed: false,
    source: 'batch-runner.mjs',
    ts: new Date().toISOString(),
    ...(extra && extra.extraFields ? extra.extraFields : {}),
  };
  writeOut(outPath, receipt);
  process.stderr.write(JSON.stringify(receipt) + '\n');
  process.exit(1);
}

function bookNameSet(books) {
  return [...new Set(books.map((b) => String(b.bookName || '')))].sort();
}

function gatewayBookNames(summaryPkg) {
  const names = [];
  const states = summaryPkg?.taskStates || [];
  if (Array.isArray(states)) {
    for (const t of states) if (t?.bookName) names.push(String(t.bookName));
  }
  if (names.length === 0 && Array.isArray(summaryPkg?.errorRecords)) {
    for (const t of summaryPkg.errorRecords) if (t?.bookName) names.push(String(t.bookName));
  }
  if (names.length === 0 && Array.isArray(summaryPkg?.successEssentials)) {
    for (const t of summaryPkg.successEssentials) if (t?.bookName) names.push(String(t.bookName));
  }
  return [...new Set(names)].sort();
}

function selfCheck({ batchId, inputBooks, summaryPkg }) {
  const problems = [];
  const skips = [];
  const gotId = summaryPkg?.batchId || null;
  if (!gotId) problems.push('gateway-missing-batchId');
  else if (gotId !== batchId) problems.push(`batchId-mismatch:${gotId}`);
  if (summaryPkg?.error === 'batch-not-found') problems.push('batch-not-found');
  const summary = summaryPkg?.summary || {};
  const total = Number(summary.total ?? -1);
  if (!(total > 0)) problems.push('total-0');
  if (inputBooks) {
    const inN = bookNameSet(inputBooks).length;
    if (total >= 0 && total < inN) problems.push(`total-lt-input:${total}<${inN}`);
    const gwNames = gatewayBookNames(summaryPkg);
    if (gwNames.length > 0) {
      const inSet = new Set(bookNameSet(inputBooks));
      // 方向①：网关有、提交外多出（原逻辑；2026-11-03 变量名改准）
      const extra = gwNames.filter((n) => !inSet.has(n));
      if (extra.length) problems.push(`extra-books:${extra.join('|')}`);
      // 方向②：提交有、网关缺失（2026-11-03 RCA 补 missing 方向——原实现只比单向，互覆时可能只报一半）
      const outSet = new Set(gwNames);
      const missing = bookNameSet(inputBooks).filter((n) => !outSet.has(n));
      if (missing.length) problems.push(`missing-books:${missing.join('|')}`);
    } else {
      skips.push('skip:field-unavailable:bookName');
    }
    // ── 2026-11-03 逐本 account+tag 比对（RCA：假绿=集合外还串了账号/标签）──
    //   网关回包里 account 在 taskStates、tag 只在 errorRecords/successEssentials；
    //   某层拿不到该字段 → skips 记 skip:field-unavailable:<field>:<taskId>，**不算失败**
    const byTask = new Map(); const byBook = new Map(); const cntByBook = new Map();
    for (const t of (Array.isArray(summaryPkg?.taskStates) ? summaryPkg.taskStates : [])) {
      if (!t) continue;
      if (t.taskId != null) byTask.set(String(t.taskId), t);
      if (t.bookName != null) {
        const k = String(t.bookName);
        cntByBook.set(k, (cntByBook.get(k) || 0) + 1);
        if (!byBook.has(k)) byBook.set(k, t);
      }
    }
    const tagByTask = new Map(); const tagByBook = new Map();
    for (const r of (Array.isArray(summaryPkg?.errorRecords) ? summaryPkg.errorRecords : [])) {
      if (!r) continue;
      if (r.taskId != null && r.tag != null) tagByTask.set(String(r.taskId), r.tag);
      if (r.bookName != null && r.tag != null && !tagByBook.has(String(r.bookName))) tagByBook.set(String(r.bookName), r.tag);
    }
    for (const r of (Array.isArray(summaryPkg?.successEssentials) ? summaryPkg.successEssentials : [])) {
      if (!r || r.bookName == null || r.tag == null) continue;
      if (!tagByBook.has(String(r.bookName))) tagByBook.set(String(r.bookName), r.tag);
    }
    for (const b of inputBooks) {
      const tid = String(b?.taskId ?? '');
      const bn = String(b?.bookName ?? '');
      const cands = [];
      const t0 = tid ? byTask.get(tid) : undefined;
      if (t0) cands.push(t0);
      else if (bn && byBook.has(bn)) cands.push(byBook.get(bn));
      if (!cands.length && bn) {
        for (const [k, v] of byTask) if (k === tid || (tid && k.startsWith(`${tid}-`))) cands.push(v); // 两链拆分 t01-std/t01-nb
      }
      if (!cands.length) continue; // 集合方向已报 missing-books，此处不再重复
      // account：候选任务全部须等于期望（缺省 A）
      const expAcc = (b.account === 'B' || b.account === 'C' || b.account === 'D') ? b.account : 'A';
      for (const c of cands) {
        if (c.account == null) { skips.push(`skip:field-unavailable:account:${tid}`); continue; }
        const gotAcc = (c.account === 'B' || c.account === 'C' || c.account === 'D') ? c.account : 'A';
        if (gotAcc !== expAcc) problems.push(`account-mismatch:${tid}:${expAcc}!=${gotAcc}:${bn}`);
      }
      // tag：单任务才比（两链拆分 1 输入书→2 任务，标签天然不等 → 记 skip 不算失败）
      const rawTag = String(b.tag ?? '').trim();
      if (!rawTag) { skips.push(`skip:field-unavailable:tag:${tid}:input-empty`); continue; }
      let expTag = null;
      try { expTag = normClTag(rawTag); } catch { problems.push(`tag-unnormalizable:${tid}:${rawTag}`); }
      if (expTag == null) continue;
      const tags = [];
      const useBookTag = !!bn && (cntByBook.get(bn) || 0) === 1; // 同名多任务时禁按书名取 tag（防串比）
      for (const c of cands) {
        const t = c.taskId != null && tagByTask.has(String(c.taskId)) ? tagByTask.get(String(c.taskId))
          : (useBookTag && tagByBook.has(bn) ? tagByBook.get(bn) : undefined);
        tags.push(t);
      }
      if (tags.some(t => t == null)) { skips.push(`skip:field-unavailable:tag:${tid}`); continue; }
      if (tags.length > 1) { skips.push(`skip:split-chain-multi-task:tag:${tid}`); continue; }
      if (String(tags[0]) !== expTag) problems.push(`tag-mismatch:${tid}:${expTag}!=${String(tags[0])}:${bn}`);
    }
  }
  return { ok: problems.length === 0, problems, skips, total };
}

function buildReceipt({
  phase,
  batchId,
  ok,
  allDone,
  summaryPkg,
  check,
  inputBooks,
  verifyResult,
  stage4,
  portsClosed,
  msg,
  extraFields,
}) {
  const summary = summaryPkg?.summary || {};
  return {
    ok,
    phase,
    batchId,
    allDone: !!allDone,
    submitted: phase === 'submit' ? true : undefined,
    gatewayConfirmed: !!(summaryPkg && summaryPkg.error !== 'batch-not-found' && summaryPkg.batchId === batchId),
    gatewayBatchId: summaryPkg?.batchId || null,
    summary: {
      total: summary.total ?? null,
      success: summary.success ?? null,
      fail: summary.fail ?? null,
      pending: summary.pending ?? null,
      verifyPending: summary.verifyPending ?? null,
    },
    verifyResult: verifyResult ?? null,
    stage4: stage4 ?? null,
    portsClosed: portsClosed ?? null,
    selfCheck: check || null,
    booksSha256: inputBooks ? booksSha256(inputBooks) : (extraFields?.booksSha256 ?? null),
    source: 'batch-runner.mjs',
    ts: new Date().toISOString(),
    msg: msg || '',
    ...(extraFields || {}),
  };
}

function finish(outPath, receipt, code) {
  writeOut(outPath, receipt);
  process.stdout.write(JSON.stringify(receipt) + '\n');
  process.exit(code);
}

function confirmBatchOnGateway(a) {
  const hdr = ['-H', `@${a.gwHeader}`];
  const url = `${a.gateway}/task/batch-summary?batchId=${encodeURIComponent(a.batchId)}&stage4Wait=0&autoClose=0`;
  let r = curlJson([...hdr, url], 60);
  // 2026-10-30 根治：curl 传输层失败（exit 28 超时/连接拒）≠ 批不存在——先重试 1 次（3s）再交上层分类。
  //   实锤：A 批 wait 首跑 status:28 被误报 batch-not-found-before-wait，主代理被迫口头授权薄壳重跑。
  if (!r.json) {
    spawnSync('sleep', ['3'], { timeout: 10000 });
    r = curlJson([...hdr, url], 60);
  }
  return r;
}

// submit 内核：成功返回 receipt；失败写 fatal out 并 exit（phase 标签随调用方）
function submitCore(a, inputBooks, phaseLabel) {
  // ── 2026-11-03 意图锚（RCA batch-20261103-0322-a/-b 撞名互覆）：--preflightSha 比对 ──
  //   canonical sha 不等 → fatal books-overwritten-since-preflight，**不发任何网络请求**（禁带病 submit）
  //   R2 过渡档（作者 2026-11-03 拍板）：忘传=fail-open（stderr warn preflight-sha-missing(fail-open)）；
  //   PREFLIGHT_SHA_STRICT=1 时忘传/不等一律 fatal。**切硬（fail-closed 缺省）等作者明令**。
  if (inputBooks) {
    const shaNow = booksSha256(inputBooks);
    const strict = process.env.PREFLIGHT_SHA_STRICT === '1';
    const d = preflightShaDecision({ given: a.preflightSha, actual: shaNow, strict });
    if (d.action === 'fatal') {
      fatal(a.out, a.batchId, d.reason, {
        phase: phaseLabel, strict, preflightSha: a.preflightSha ?? null, booksSha256Now: shaNow,
        hint: d.reason === 'books-overwritten-since-preflight'
          ? 'books 文件自 preflight 之后被改写（跨窗口互覆/改单）→ 禁提交；重跑 preflight 拿新 sha 后再 submit'
          : 'PREFLIGHT_SHA_STRICT=1 下必须传 --preflightSha（值=/batch/preflight 回执 booksSha256）',
      }, { phase: phaseLabel, extraFields: { booksSha256: shaNow } });
    }
    if (d.action === 'warn') {
      process.stderr.write(`batch-runner: ${PREFLIGHT_SHA_WARN_MISSING} —— 未传 --preflightSha，过渡期放行（切硬=PREFLIGHT_SHA_STRICT=1，须作者明令）；booksSha256=${shaNow}\n`);
    }
  }
  const hdr = ['-H', `@${a.gwHeader}`];
  const body = JSON.stringify({ batchId: a.batchId, books: inputBooks });
  const r = curlJson([...hdr, '-X', 'POST', `${a.gateway}/task/submit-batch`, '-d', body], 120);
  if (!r.json) {
    fatal(a.out, a.batchId, 'submit-http-fail', { status: r.status, stderr: r.stderr, raw: (r.raw || '').slice(0, 500) }, { phase: phaseLabel });
  }
  if (r.json.error) {
    fatal(a.out, a.batchId, String(r.json.error), r.json, { phase: phaseLabel });
  }
  const ts = r.json.taskStates || r.json.batch?.taskStates || [];
  if (Array.isArray(ts)) {
    for (const t of ts) {
      const match = inputBooks.find((b) => b.bookName === t.bookName || b.taskId === t.taskId);
      if (match?.account && t.account && t.account !== match.account) {
        fatal(a.out, a.batchId, 'account-mismatch', { expected: match.account, got: t.account, bookName: t.bookName }, { phase: phaseLabel });
      }
    }
  }
  // 网关锚点：submit 回包过后必须能在 summary 看到该批（防“假 submit 回包/批未落盘”）
  // 2026-10-30 分类修：无 json=传输层失败（confirm 内已重试 1 次）→ gateway-unreachable，与真批缺失分离
  const conf = confirmBatchOnGateway(a);
  if (!conf.json) {
    fatal(a.out, a.batchId, 'gateway-unreachable', {
      confirmStatus: conf.status,
      confirm: conf.stderr || conf.raw,
      retried: true,
    }, { phase: phaseLabel });
  }
  if (conf.json.error === 'batch-not-found' || conf.json.batchId !== a.batchId) {
    fatal(a.out, a.batchId, 'submit-unconfirmed-on-gateway', {
      confirmStatus: conf.status,
      confirm: conf.json || conf.raw || conf.stderr,
    }, { phase: phaseLabel });
  }
  const check = selfCheck({ batchId: a.batchId, inputBooks, summaryPkg: conf.json });
  const ok = check.ok;
  return {
    receipt: buildReceipt({
      phase: phaseLabel,
      batchId: a.batchId,
      ok,
      allDone: conf.json.allDone === true,
      summaryPkg: conf.json,
      check,
      inputBooks,
      verifyResult: null,
      stage4: conf.json.stage4 || null,
      portsClosed: null,
      msg: ok ? 'submitted-and-confirmed' : `submit-self-check-fail:${check.problems.join(',')}`,
      extraFields: { next: 'run --phase wait --resume (or full on main agent only)' },
    }),
    ok,
  };
}

function doSubmit(a, inputBooks) {
  const { receipt, ok } = submitCore(a, inputBooks, 'submit');
  finish(a.out, receipt, ok ? 0 : 1);
}

// ---- wait 防重跑三件套（2026-10-31；根治「薄壳重跑 wait 致 26 分钟假拖延」）----
let WAIT_LOCK_PATH = null;

function waitlogPath(outPath) { return `${outPath}.waitlog`; }

// waitlog=排障一行一事件（时间戳/轮次/HTTP 态/allDone），追加写、失败不阻断主流程
function waitlog(a, event, extra) {
  try {
    fs.appendFileSync(waitlogPath(a.out), JSON.stringify({ ts: new Date().toISOString(), event, ...extra }) + '\n', 'utf8');
  } catch { /* waitlog 纯辅助 */ }
}

// 幂等短路：--out 已 ok:true 且 allDone:true（wait/full 收口产物）→ 秒级 exit 0 原样回吐，不再轮询
function tryIdempotentDone(a) {
  if (!fs.existsSync(a.out)) return null;
  let prior;
  try { prior = JSON.parse(fs.readFileSync(a.out, 'utf8')); } catch { return null; }
  if (prior?.batchId !== a.batchId) return null;
  if (prior.ok === true && prior.allDone === true && (prior.phase === 'wait' || prior.phase === 'full')) {
    return {
      ...prior,
      idempotentRerun: true,
      msg: (prior.msg ? prior.msg + ';' : '') + 'idempotent-exit0:out-already-ok-no-repoll',
      ts: new Date().toISOString(),
    };
  }
  return null;
}

// wait 锁：持锁进程存活 → fatal wait-already-running（禁双跑，--force 也不放行）；进程已死=崩溃残留 → 自动清锁重入
function acquireWaitLock(a) {
  const lockPath = `${a.out}.wait.lock`;
  const payload = JSON.stringify({ pid: process.pid, ts: new Date().toISOString(), batchId: a.batchId }) + '\n';
  const tryWrite = () => { fs.writeFileSync(lockPath, payload, { encoding: 'utf8', flag: 'wx' }); WAIT_LOCK_PATH = lockPath; };
  try {
    tryWrite();
    waitlog(a, 'lock-acquired', { pid: process.pid });
    return;
  } catch (e) {
    if (e.code !== 'EEXIST') fatal(a.out, a.batchId, 'wait-lock-fail', { detail: String(e) }, { phase: a.phase });
  }
  let holder = null;
  try { holder = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { /* keep null */ }
  let alive = false;
  if (Number.isFinite(holder?.pid)) {
    // ESRCH=进程真死；EPERM=进程存在只是无权限（如 pid 1）→ 一律按「活着」处理，禁误判成死锁强抢
    try { process.kill(holder.pid, 0); alive = true; } catch (e) { alive = e?.code !== 'ESRCH'; }
  }
  if (alive && holder?.pid !== process.pid) {
    waitlog(a, 'lock-held-alive-reject', { holderPid: holder.pid });
    fatal(a.out, a.batchId, 'wait-already-running', {
      holderPid: holder.pid, holderTs: holder?.ts || null,
      hint: '另一 wait 进程正持有本批；禁并行禁重跑，先查该进程状态再处置',
    }, { phase: a.phase });
  }
  waitlog(a, 'lock-stale-cleaned', { holderPid: holder?.pid ?? null, holderTs: holder?.ts || null });
  try { fs.rmSync(lockPath, { force: true }); } catch { /* ignore */ }
  tryWrite();
}

// 进程退出（含 fatal exit）即释放自己持有的锁；只删 pid 匹配的锁，防误删新持有人
process.on('exit', () => {
  if (!WAIT_LOCK_PATH) return;
  try {
    const cur = JSON.parse(fs.readFileSync(WAIT_LOCK_PATH, 'utf8'));
    if (cur?.pid === process.pid) fs.rmSync(WAIT_LOCK_PATH, { force: true });
  } catch { try { fs.rmSync(WAIT_LOCK_PATH, { force: true }); } catch { /* ignore */ } }
});

function doWaitAndFinalize(a, inputBooks) {
  // ① 幂等短路（--force 可显式跳过）：首轮已收口 → 秒级 exit 0，重跑零成本
  if (!a.force) {
    const done = tryIdempotentDone(a);
    if (done) {
      waitlog(a, 'idempotent-shortcircuit', { note: 'out already ok:true allDone:true; exit 0 without polling' });
      process.stdout.write(JSON.stringify(done) + '\n');
      process.exit(0);
    }
  }
  // ② wait 锁：防同一 out 双 wait 并行/连环重跑
  acquireWaitLock(a);
  waitlog(a, 'wait-start', { maxWait: a.maxWait, resume: !!a.resume, books: inputBooks ? inputBooks.length : null });

  const hdr = ['-H', `@${a.gwHeader}`];

  // wait 前置：批必须已在网关（防子代理跳过真 submit 直接“收口”）
  // 2026-10-30 分类修：传输层失败（无 json：超时/连接拒，confirm 内已重试 1 次）报 gateway-unreachable，
  //   与真 batch-not-found（404/业务错）分离——前者=网关不可达等网关恢复，后者=批真不存在。
  const pre = confirmBatchOnGateway(a);
  if (!pre.json) {
    fatal(a.out, a.batchId, 'gateway-unreachable', { status: pre.status, stderr: pre.stderr, retried: true }, { phase: a.phase === 'full' ? 'full' : 'wait' });
  }
  if (pre.json.error === 'batch-not-found') {
    fatal(a.out, a.batchId, 'batch-not-found-before-wait', pre.json, { phase: a.phase === 'full' ? 'full' : 'wait' });
  }

  // 轮询预算制（2026-10-31）：总时长受 --maxWait 硬顶（缺省 5400s=旧 3 轮×1800s 等价），单轮≤1800s 与网关 maxWait 对齐；
  //   超预算即停止轮询转收尾（allDone=false → 回执 ok:false 待裁决），脚本自身有界、外部一律禁再包 timeout 命令。
  let waitPkg = null;
  let allDone = false;
  const deadline = Date.now() + a.maxWait * 1000;
  let round = 0;
  while (Date.now() < deadline) {
    round++;
    const remainSec = Math.max(1, Math.round((deadline - Date.now()) / 1000));
    const pollSec = Math.min(WAIT_SECONDS, remainSec);
    const r = curlJson([...hdr, `${a.gateway}/task/batch-wait?batchId=${encodeURIComponent(a.batchId)}&wait=${pollSec}`], pollSec + 30);
    if (!r.json) {
      waitlog(a, 'poll-http-fail', { round, pollSec, status: r.status ?? null });
      if (!waitPkg) fatal(a.out, a.batchId, 'wait-http-fail', { round, status: r.status, stderr: r.stderr }, { phase: a.phase === 'full' ? 'full' : 'wait' });
      continue;
    }
    if (r.json.error === 'batch-not-found') fatal(a.out, a.batchId, 'batch-not-found', r.json, { phase: a.phase === 'full' ? 'full' : 'wait' });
    waitPkg = r.json;
    allDone = waitPkg.allDone === true;
    waitlog(a, 'poll-ok', { round, pollSec, allDone, done: waitPkg.done ?? null, total: waitPkg.total ?? null });
    if (allDone) break;
  }
  if (!allDone) waitlog(a, 'poll-budget-exhausted', { round, maxWait: a.maxWait, lastAllDone: allDone });

  let verifyPkg = null;
  if (allDone) {
    const r = curlJson([...hdr, '-X', 'POST', `${a.gateway}/batch/verify`, '-d', JSON.stringify({ batchId: a.batchId })], 1530);
    if (r.json && !r.json.error) verifyPkg = r.json;
  }

  const sumWait = allDone ? 630 : 90;
  const rSum = curlJson(
    [...hdr, `${a.gateway}/task/batch-summary?batchId=${encodeURIComponent(a.batchId)}&stage4Wait=${allDone ? 600 : 60}&autoClose=${allDone ? 1 : 0}`],
    sumWait,
  );
  const summaryPkg = rSum.json;
  if (!summaryPkg) {
    fatal(a.out, a.batchId, 'summary-http-fail', {
      status: rSum.status,
      stderr: rSum.stderr,
      lastWait: waitPkg,
      verify: verifyPkg,
    }, { phase: a.phase === 'full' ? 'full' : 'wait' });
  }
  if (summaryPkg.error === 'batch-not-found') {
    fatal(a.out, a.batchId, 'batch-not-found', summaryPkg, { phase: a.phase === 'full' ? 'full' : 'wait' });
  }

  const check = selfCheck({ batchId: a.batchId, inputBooks, summaryPkg });
  let verifyResult = summaryPkg.batchVerifyResult
    || verifyPkg?.batchVerifyResult
    || (waitPkg && !allDone ? 'pending' : null);

  // 2026-10-31 F2 修（batch-20261030-2256 RCA 实锤：verify POST curl 1530s < doVerify 最坏
  //   60s settle+4 轮退避 120/300/600/900s≈2000s → 超时 verifyPkg=null → verify 仍 pending
  //   却写 ok 回执 exit 0，薄壳据此假收口）：verify 未落锤 → 轮询 summary 直至 done 或有界超时。
  if (allDone && (verifyResult === 'pending' || verifyResult == null)) {
    waitlog(a, 'verify-poll-start', { note: 'allDone but verify pending; poll summary until settled' });
    // P6（2026-10-31 作者令）：轮询粒度 60s→30s、8→16 轮（同 480s 总预算；verify 落锤后最多 30s 内收口）
    for (let k = 1; k <= 16; k++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000); // doVerify 服务端继续跑，客户端同步等它落锤（本函数非 async）
      const rP = curlJson([...hdr, `${a.gateway}/task/batch-summary?batchId=${encodeURIComponent(a.batchId)}&stage4Wait=60`], 90);
      waitlog(a, 'verify-poll', { round: k, http: rP.json ? 'ok' : (rP.status ?? 'err'), settled: !!(rP.json && rP.json.batchVerifyResult) });
      if (rP.json && rP.json.error !== 'batch-not-found' && rP.json.batchVerifyResult) {
        Object.assign(summaryPkg, rP.json);
        verifyResult = summaryPkg.batchVerifyResult;
        if (verifyResult !== 'pending') break;
      }
    }
    // 极端兜底：16 轮后 verify 仍未落锤 → 禁写 ok 回执（2026-10-30 假收口根治的尾巴）
    if (verifyResult === 'pending' || verifyResult == null) {
      check.problems.push('verify-still-pending-after-polls');
      check.ok = false;
    }
  }

  const receipt = buildReceipt({
    phase: a.phase === 'full' ? 'full' : 'wait',
    batchId: a.batchId,
    ok: check.ok,
    allDone,
    summaryPkg,
    check,
    inputBooks,
    verifyResult,
    stage4: summaryPkg.stage4 || null,
    portsClosed: summaryPkg.portsClosed || null,
    msg: check.ok ? '' : `self-check-fail:${check.problems.join(',')}`,
    extraFields: inputBooks ? { booksSha256: booksSha256(inputBooks) } : undefined,
  });
  finish(a.out, receipt, check.ok ? 0 : 1);
}

function doCheck(a) {
  if (!fs.existsSync(a.out)) {
    // check 相不覆盖不存在的 out；直接失败退出供主代理发现
    process.stderr.write(JSON.stringify({ ok: false, phase: 'check', batchId: a.batchId, fatal: 'out-missing' }) + '\n');
    process.exit(1);
  }
  let prior;
  try {
    prior = JSON.parse(fs.readFileSync(a.out, 'utf8'));
  } catch (e) {
    process.stderr.write(JSON.stringify({ ok: false, phase: 'check', batchId: a.batchId, fatal: 'out-unparseable', detail: e.message }) + '\n');
    process.exit(1);
  }
  if (prior.batchId !== a.batchId) {
    process.stderr.write(JSON.stringify({ ok: false, phase: 'check', batchId: a.batchId, fatal: 'out-batchId-mismatch', outBatchId: prior.batchId }) + '\n');
    process.exit(1);
  }
  if (a.gwHeader && !fs.existsSync(a.gwHeader)) usage(`gwHeader not found: ${a.gwHeader}`);
  const conf = confirmBatchOnGateway({ ...a, gateway: a.gateway.replace(/\/+$/, '') });
  // 2026-10-30 分类修：传输层无 json → gateway-unreachable（网关不可达），与真批缺失分离（同 wait 相口径）
  if (!conf.json) {
    process.stderr.write(JSON.stringify({
      ok: false, phase: 'check', batchId: a.batchId, fatal: 'gateway-unreachable',
      confirmStatus: conf.status, confirm: conf.stderr || conf.raw,
      outPhase: prior.phase, outOk: prior.ok,
    }) + '\n');
    process.exit(1);
  }
  if (conf.json.error === 'batch-not-found' || conf.json.batchId !== a.batchId) {
    process.stderr.write(JSON.stringify({
      ok: false,
      phase: 'check',
      batchId: a.batchId,
      fatal: 'gateway-batch-missing',
      confirm: conf.json || conf.raw || conf.stderr,
      outPhase: prior.phase,
      outOk: prior.ok,
    }) + '\n');
    process.exit(1);
  }
  const gw = conf.json.summary || {};
  const outSum = prior.summary || {};
  // 数字漂移只警告不失败（批在跑时 success/fail 会动）；batchId 与 total 必须一致
  const drift = [];
  if (outSum.total != null && Number(gw.total) !== Number(outSum.total)) {
    drift.push(`total out=${outSum.total} gw=${gw.total}`);
  }
  if (prior.ok === true && prior.allDone === true) {
    if (conf.json.allDone !== true) drift.push('out-allDone-true-but-gateway-not-done');
    if (outSum.success != null && Number(gw.success) !== Number(outSum.success)) {
      drift.push(`success out=${outSum.success} gw=${gw.success}`);
    }
    if (outSum.fail != null && Number(gw.fail) !== Number(outSum.fail)) {
      drift.push(`fail out=${outSum.fail} gw=${gw.fail}`);
    }
  }
  const hardFail = drift.some((d) => d.startsWith('total ') || d.startsWith('out-allDone') || d.startsWith('success ') || d.startsWith('fail '));
  const receipt = {
    ok: !hardFail,
    phase: 'check',
    batchId: a.batchId,
    gatewayConfirmed: true,
    outPhase: prior.phase || null,
    outOk: prior.ok === true,
    outAllDone: prior.allDone === true,
    gatewayAllDone: conf.json.allDone === true,
    outSummary: outSum,
    gatewaySummary: gw,
    drift,
    source: 'batch-runner.mjs',
    ts: new Date().toISOString(),
    msg: hardFail ? `check-fail:${drift.join(';')}` : 'check-ok',
  };
  // check 相改写 out 为合并视图（保留可追溯）
  writeOut(a.out, {
    ...prior,
    lastCheck: receipt,
    ts: new Date().toISOString(),
  });
  process.stderr.write(JSON.stringify(receipt) + '\n');
  process.exit(hardFail ? 1 : 0);
}

// audit 相（2026-10-31 新增）：三证核对一发收口——只读比对 --out 与网关实时 summary，零写入。
//   覆盖原「主代理手工三步」：① --out 存在且 batchId 一致 ② 网关 batch 非 not-found 且 batchId 匹配
//   ③ out.summary 与网关 summary 数字一致（第三证原「ssh ls 任务文件」被②蕴含——网关与任务文件同机共存，
//   summary 能返回该批即证明任务文件已落盘）。exit 0=三证全过；1=任一不过（stderr 出 JSON 明细）。
function doAudit(a) {
  const result = { phase: 'audit', batchId: a.batchId, proof: {}, problems: [], source: 'batch-runner.mjs', ts: new Date().toISOString() };
  let priorOut = null; // 2026-11-03：供证④三方 booksSha256 比对复用
  // 证①：--out 存在且 batchId 一致
  if (!fs.existsSync(a.out)) {
    result.proof.outFile = { ok: false, reason: 'out-missing' };
    result.problems.push('out-missing');
  } else {
    let prior = null;
    try { prior = JSON.parse(fs.readFileSync(a.out, 'utf8')); } catch (e) {
      result.proof.outFile = { ok: false, reason: 'out-unparseable', detail: e.message };
      result.problems.push('out-unparseable');
    }
    if (prior) {
      priorOut = prior;
      const idMatch = prior.batchId === a.batchId;
      result.proof.outFile = {
        ok: idMatch, batchId: prior.batchId, phase: prior.phase, outOk: prior.ok === true,
        allDone: prior.allDone === true, verifyResult: prior.verifyResult ?? null,
        lastCheck: prior.lastCheck || null, ts: prior.ts || null,
      };
      if (!idMatch) result.problems.push(`out-batchId-mismatch:${prior.batchId}`);
    }
  }
  // 证②③：网关实时 summary + 数字比对
  if (a.gwHeader && !fs.existsSync(a.gwHeader)) usage(`gwHeader not found: ${a.gwHeader}`);
  const conf = confirmBatchOnGateway({ ...a, gateway: a.gateway.replace(/\/+$/, '') });
  if (!conf.json) {
    result.proof.gateway = { ok: false, reason: 'gateway-unreachable', status: conf.status, stderr: conf.stderr || conf.raw };
    result.problems.push('gateway-unreachable');
  } else if (conf.json.error === 'batch-not-found' || conf.json.batchId !== a.batchId) {
    result.proof.gateway = { ok: false, reason: 'gateway-batch-missing', got: conf.json.batchId || conf.json.error || null };
    result.problems.push('gateway-batch-missing');
  } else {
    const gwSum = conf.json.summary || {};
    result.proof.gateway = {
      ok: true, batchId: conf.json.batchId, allDone: conf.json.allDone === true,
      summary: { total: gwSum.total ?? null, success: gwSum.success ?? null, fail: gwSum.fail ?? null, pending: gwSum.pending ?? null, verifyPending: gwSum.verifyPending ?? null },
      verifyResult: conf.json.batchVerifyResult ?? null,
    };
    const prior = result.proof.outFile && result.proof.outFile.batchId === a.batchId
      ? JSON.parse(fs.readFileSync(a.out, 'utf8')) : null;
    const outSum = prior?.summary || {};
    const drift = [];
    if (outSum.total != null && Number(gwSum.total) !== Number(outSum.total)) drift.push(`total out=${outSum.total} gw=${gwSum.total}`);
    if (prior?.ok === true && prior?.allDone === true) {
      if (conf.json.allDone !== true) drift.push('out-allDone-true-but-gateway-not-done');
      if (outSum.success != null && Number(gwSum.success) !== Number(outSum.success)) drift.push(`success out=${outSum.success} gw=${gwSum.success}`);
      if (outSum.fail != null && Number(gwSum.fail) !== Number(outSum.fail)) drift.push(`fail out=${outSum.fail} gw=${gwSum.fail}`);
    }
    result.proof.consistency = { ok: drift.length === 0, drift };
    if (drift.length) result.problems.push(`consistency-drift:${drift.join(';')}`);
  }
  // 证④（2026-11-03 RCA：books 跨窗口互覆假绿）：三方 booksSha256 比对
  //   回执 booksSha256（submit/wait 落盘） vs --books 当前文件 canonical vs --preflightSha 入参
  //   任一不等 → consistency-drift 硬 fail（exit 1）；缺参只记录不判负（null 不参与比对）
  const shaProof = {
    receipt: (priorOut && priorOut.batchId === a.batchId && priorOut.booksSha256) ? priorOut.booksSha256 : null,
    booksFile: null,
    preflightSha: a.preflightSha || null,
    booksPath: a.books || null,
  };
  if (a.books) {
    try { shaProof.booksFile = booksSha256(loadBooks(a.books)); }
    catch (e) { shaProof.booksFileError = String(e && e.message || e); result.problems.push(`books-file-unreadable:${e && e.message}`); }
  }
  const shaVals = [['receipt', shaProof.receipt], ['booksFile', shaProof.booksFile], ['preflightSha', shaProof.preflightSha]]
    .filter(([, v]) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v));
  const shaUniq = [...new Set(shaVals.map(([, v]) => v))];
  const shaOk = shaUniq.length <= 1;
  result.proof.booksSha256 = { ...shaProof, compared: shaVals.length, values: shaVals.map(([k, v]) => `${k}=${v}`), ok: shaOk };
  if (!shaOk) result.problems.push(`consistency-drift:booksSha256三方不一致(${shaVals.map(([k, v]) => `${k}=${v}`).join(' vs ')})`);
  result.ok = result.problems.length === 0;
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exit(result.ok ? 0 : 1);
}

// status 相（2026-10-31 新增）：排障全息只读快照，一发命令替代「脚本挂了/壳瞒报/网关慢」三方猜——零写入、不碰 out。
function doStatus(a) {
  const snap = { phase: 'status', batchId: a.batchId, source: 'batch-runner.mjs', ts: new Date().toISOString() };
  // ① out 文件态（存在性/mtime/phase/ok/lastCheck）
  if (!fs.existsSync(a.out)) {
    snap.out = { exists: false };
  } else {
    const st = fs.statSync(a.out);
    let prior = null;
    try { prior = JSON.parse(fs.readFileSync(a.out, 'utf8')); } catch { /* keep null */ }
    snap.out = {
      exists: true, mtime: st.mtime.toISOString(), ageSec: Math.round((Date.now() - st.mtimeMs) / 1000),
      batchId: prior?.batchId ?? null, phase: prior?.phase ?? null, ok: prior?.ok ?? null,
      allDone: prior?.allDone ?? null, verifyResult: prior?.verifyResult ?? null,
      fatal: prior?.fatal ?? null, lastCheck: prior?.lastCheck || null, ts: prior?.ts || null,
    };
  }
  // ② wait 锁与 waitlog 尾部（诊断 wait 是否在跑/卡在哪一轮）
  const lockPath = `${a.out}.wait.lock`;
  if (fs.existsSync(lockPath)) {
    let holder = null;
    try { holder = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { /* keep null */ }
    let alive = null;
    if (Number.isFinite(holder?.pid)) {
      // EPERM=存在但无权限，按活处理（同 acquireWaitLock 口径）
      try { process.kill(holder.pid, 0); alive = true; } catch (e) { alive = e?.code !== 'ESRCH'; }
    }
    snap.waitLock = { exists: true, holder, holderAlive: alive };
  } else snap.waitLock = { exists: false };
  const wl = waitlogPath(a.out);
  if (fs.existsSync(wl)) {
    try {
      const lines = fs.readFileSync(wl, 'utf8').trim().split('\n').filter(Boolean);
      snap.waitlog = { path: wl, lines: lines.length, tail: lines.slice(-6) };
    } catch { snap.waitlog = { path: wl, lines: null, tail: [] }; }
  } else snap.waitlog = { path: wl, lines: 0, tail: [] };
  // ③ 网关实时 summary（不可达也不 fatal——status 本身是诊断，如实报态）
  if (a.gwHeader && !fs.existsSync(a.gwHeader)) usage(`gwHeader not found: ${a.gwHeader}`);
  const conf = confirmBatchOnGateway({ ...a, gateway: a.gateway.replace(/\/+$/, '') });
  if (!conf.json) {
    snap.gateway = { reachable: false, status: conf.status, stderr: conf.stderr || conf.raw };
  } else if (conf.json.error === 'batch-not-found') {
    snap.gateway = { reachable: true, batch: 'not-found' };
  } else {
    const s = conf.json.summary || {};
    snap.gateway = {
      reachable: true, batchId: conf.json.batchId, allDone: conf.json.allDone === true,
      summary: { total: s.total ?? null, success: s.success ?? null, fail: s.fail ?? null, pending: s.pending ?? null, verifyPending: s.verifyPending ?? null },
      verifyResult: conf.json.batchVerifyResult ?? null, stage4: conf.json.stage4 || null,
    };
  }
  process.stdout.write(JSON.stringify(snap) + '\n');
  process.exit(0);
}

function main() {
  const a = parseArgs(process.argv);

  if (a.phase === 'check') {
    doCheck(a);
    return;
  }
  if (a.phase === 'audit') {
    doAudit(a);
    return;
  }
  if (a.phase === 'status') {
    doStatus(a);
    return;
  }

  let inputBooks = null;
  if (a.books) {
    try { inputBooks = loadBooks(a.books); } catch (e) {
      usage(`books load fail: ${e.message}`);
    }
  }

  if (a.phase === 'submit') {
    if (a.resume) usage('--resume not valid with --phase submit');
    doSubmit(a, inputBooks);
    return;
  }

  if (a.phase === 'wait') {
    // wait 禁 submit；批必须已在网关
    doWaitAndFinalize(a, inputBooks);
    return;
  }

  // full：submit（除非 resume）+ wait（兼容旧行为；新流程主代理用 submit/wait 拆相）
  if (!a.resume) {
    if (!inputBooks) usage('full phase requires --books unless --resume');
    const { receipt, ok } = submitCore(a, inputBooks, 'full');
    if (!ok) finish(a.out, receipt, 1);
  }
  doWaitAndFinalize(a, inputBooks);
}

main();
