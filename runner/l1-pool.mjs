#!/usr/bin/env node
// 阶段1 并行池（2026-10-13）：总共 5 Chrome 实例按需分配，无头跑 L1 跑手
// 用法: node runner/l1-pool.mjs '[{"bookName":"书名","platform":"dz","account":"A"}]'
//       node runner/l1-pool.mjs --file books.json
//       node runner/l1-pool.mjs --batch batch-xxx
// 流程: 按平台分组→按需分配 5 workers→spawn Chrome(无头)→跑 L1 跑手→kill Chrome + 收尾自检「池已全清」(2026-10-14 P1 防孤儿空转)
// ENV: CL_HEADLESS=1   无头(默认)；=0 有头调试
//      CL_POOL_SIZE=5  实例数(默认 5)
// 端口: 9255-9259 + profile .l1-pool1~5（2026-10-14 迁离 9240-9244：与 zy-pool 第5槽9240、yy-pool 9241-9243 端口段重叠）
// 跑手: dz-run1.mjs(DZ_PORT) / run.mjs(YY_PORT) / qm-run1.mjs(QM_PORT) / gaia-run1.mjs(CLI arg)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawn } from 'node:child_process';
import * as chromeCtl from './chrome-ctl.mjs'; // 2026-10-23 方案A：Chrome 生命周期本地/远端分流（CHROME_AGENT 未设=本地零变化）

const POOL_SIZE = +(process.env.CL_POOL_SIZE || 5);
const HEADLESS = process.env.CL_HEADLESS !== '0';
const BASE_DIR = fileURLToPath(new URL('./', import.meta.url));
const PORTS = Array.from({ length: POOL_SIZE }, (_, i) => 9255 + i); // 2026-10-14 迁离 9240-9244（与 zy-pool 第5槽9240、yy-pool 9241-9243 重叠）
const PROFILES = Array.from({ length: POOL_SIZE }, (_, i) => `.l1-pool${i + 1}`);

// 平台定义: runner 路径 / env 前缀 / 登录方式
const PLATFORMS = {
  dz:   { runner: 'dz-run1.mjs',   envKey: 'DZ_PORT',  login: 'builtin', label: '点众' },
  yy:   { runner: 'run.mjs',       envKey: 'YY_PORT',  login: 'builtin', label: '宜阅' },
  qm:   { runner: 'qm-run1.mjs',   envKey: 'QM_PORT',  login: 'builtin', label: '七猫' },
  gaia: { runner: 'gaia-run1.mjs', envKey: null,       login: 'none',    label: 'Gaia' },
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const chromePids = [];

// ── Chrome 生命周期（2026-10-23 方案A：经 chrome-ctl 分流；本地行为不变，远端=哑代理拉起）──
function startChrome(port, profileDir) {
  return (async () => {
    await chromeCtl.ensureProfileDir(profileDir);
    const flags = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${chromeCtl.profilePath(profileDir)}`, // 远端模式=CHROME_AGENT_ROOT 下路径
      '--no-first-run', '--no-default-browser-check',
      '--window-size=1600,1000',
    ];
    if (HEADLESS) flags.push('--headless=new');
    // 通用起始页（各平台登录页由跑手自己导航）
    flags.push('about:blank');
    const pid = await chromeCtl.launchChrome(port, flags);
    chromePids.push({ pid, port, profileDir });
    return pid;
  })();
}

async function killAllChrome() {
  for (const { pid, port, profileDir } of chromePids) {
    await chromeCtl.killEntry({ pid, port }); // 远端=agent /kill；本地=进程组 SIGTERM
    console.log(`  [kill] pid=${pid} port=${port} ${profileDir}`);
  }
  chromePids.length = 0;
}

// ── 收尾自检（2026-10-14 P1 作者令：kill 后确认退净，漏杀即 SIGKILL 补刀，杜绝孤儿实例空转）──
const REUSE_PORTS = new Set(); // 本池端口全部独占；仅 cl-stage4-pool 复用常驻 9225
async function killAndVerify() {
  const snap = [...chromePids];                 // 快照：killAllChrome 会清空登记表
  await killAllChrome();                        // 原 SIGTERM 逻辑不动（远端=agent /kill 全套）
  const alivePids = () => snap.filter(({ pid, port }) => chromeCtl.pidAlive(pid, port)); // 远端口恒空（pid 在代跑机上），收尾由端口 probe 裁决
  const watchPorts = (snap.length ? [...new Set(snap.map(p => p.port))] : [...PORTS]).filter(p => !REUSE_PORTS.has(p));
  const portsUpNow = async () => {
    const up = [];
    for (const p of watchPorts) {
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 400);
        const r = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: ctl.signal });
        clearTimeout(t);
        if (r.ok) up.push(p);
      } catch {}
    }
    return up;
  };
  // 阶段1: 等 SIGTERM 生效 ≤3s（快照 pid 全死 + 独占端口全 down）
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) {
    if (!alivePids().length && !(await portsUpNow()).length) break;
    await sleep(400);
  }
  // 阶段2: 快照 pid 仍活 → SIGKILL 补刀 ≤2s（alivePids 只含本地口——远端口 pidAlive 恒 false 已滤掉；远端档 agent /kill 内已含补刀）
  for (const { pid, port, profileDir } of alivePids()) {
    try { process.kill(-pid, 'SIGKILL'); } catch {}
    try { process.kill(pid, 'SIGKILL'); } catch {}
    console.log(`  [sigkill] pid=${pid} port=${port} ${profileDir}`);
  }
  const t1 = Date.now();
  while (alivePids().length && Date.now() - t1 < 2000) await sleep(300);
  // 阶段3: 终判
  const up = await portsUpNow();
  const left = alivePids();
  if (!left.length && !up.length) console.log(`[pool] 池已全清: ${watchPorts.join('/')}`);
  else console.error(`[pool] ⚠ 收尾残余未净: pid[${left.map(p => p.pid).join(',')}] 端口[${up.join(',')}] 需人工清`);
}

async function waitReady(port, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json`);
      if (r.ok) return true;
    } catch {}
    await sleep(500);
  }
  return false;
}

// ── L1 跑手执行（异步，支持并行） ──
function runL1(port, platform, bookName, account) {
  const p = PLATFORMS[platform];
  const args = [];
  const env = { ...process.env, CL_HEADLESS: HEADLESS ? '1' : '0' };

  if (platform === 'dz') {
    args.push(bookName);
    if (account) args.push(account);
    env.DZ_PORT = String(port);
  } else if (platform === 'yy') {
    args.push(bookName, '--confirm');
    env.YY_PORT = String(port);
  } else if (platform === 'qm') {
    args.push(bookName);
    env.QM_PORT = String(port);
  } else if (platform === 'gaia') {
    args.push(String(port), 'gaia.zhangyue.com', '夏叶书楼', bookName);
  }

  const t0 = Date.now();
  return new Promise(resolve => {
    const child = spawn('node', [BASE_DIR + p.runner, ...args], {
      cwd: BASE_DIR, env, encoding: 'utf8'
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); }, 300000);  // 5min 超时
    child.on('close', code => {
      clearTimeout(timer);
      const elapsedMs = Date.now() - t0;
      const contract = parseL1Output(stdout);
      resolve({
        bookName, platform, account,
        code,
        elapsedMs,
        contract,
        stderr: stderr.trim().slice(0, 200),
        stdoutTail: stdout.slice(-300),
      });
    });
  });
}

// ── L1 输出契约解析（复用 gateway.parseL1Output 逻辑） ──
function parseL1Output(stdout) {
  let obj = null;
  const s = String(stdout || '');
  try { obj = JSON.parse(s.trim()); } catch {}
  if (!obj || typeof obj !== 'object') {
    for (const ln of s.split('\n').reverse()) {
      const t = ln.trim();
      if (!t.startsWith('{')) continue;
      try {
        const o = JSON.parse(t);
        if (o && typeof o === 'object' && (o['命名码'] || o['推广ID'] || o['推广链接ID'] || o['首个付费章'] != null || o['标号'] != null)) { obj = o; break; }
      } catch {}
    }
  }
  if (!obj) {
    const starts = [];
    for (let i = 0; i < s.length; i++) if (s[i] === '{') starts.push(i);
    for (let si = starts.length - 1; si >= 0 && !obj; si--) {
      const i = starts[si];
      let depth = 0, inStr = false, esc = false;
      for (let j = i; j < s.length; j++) {
        const c = s[j];
        if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') { inStr = true; continue; }
        if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) {
            try {
              const o = JSON.parse(s.slice(i, j + 1));
              if (o && typeof o === 'object' && (o['命名码'] || o['推广ID'] || o['推广链接ID'] || o['首个付费章'] != null || o['标号'] != null || o['未提交'] || o['书籍id'])) { obj = o; }
            } catch {}
            break;
          }
        }
      }
    }
  }
  if (!obj) {
    const m = s.match(/\{[\s\S]*\}/);
    if (m) { try { obj = JSON.parse(m[0]); } catch {} }
  }
  if (obj && (obj['推广ID'] || obj['推广链接ID'] || obj['命名码'] || obj['未提交'] || obj['书籍id'])) {
    return {
      namingCode: obj['命名码'] || '',
      fgId: obj['推广ID'] || obj['推广链接ID'] || '',
      promoteUrl: obj['推广链接'] || '',
      firstPaid: obj['首个付费章'] != null ? obj['首个付费章'] : obj['起始收费章节'],
      mark: obj['标号'],
      gender: obj['男女频'] || '',
    };
  }
  return null;
}

// ── 主流程 ──
(async () => {
  // 1. 解析输入
  let books = [];
  const argv = process.argv.slice(2);
  if (argv[0] === '--file') {
    books = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
  } else if (argv[0] === '--batch') {
    const batchFile = `${BASE_DIR}tmp/gw-tasks-${argv[1]}.json`;
    const gw = JSON.parse(fs.readFileSync(batchFile, 'utf8'));
    books = (gw.tasks || []).filter(t => t.state === 'success' && t.namingCode).map(t => ({
      bookName: t.bookName,
      platform: t.platform || 'dz',
      account: t.account || 'A',
    }));
  } else if (argv[0]) {
    books = JSON.parse(argv[0]);
  } else {
    console.error('用法: node runner/l1-pool.mjs \'[{"bookName":"书名","platform":"dz","account":"A"}]\'');
    console.error('      node runner/l1-pool.mjs --file books.json');
    console.error('      node runner/l1-pool.mjs --batch batch-xxx');
    process.exit(1);
  }

  if (!books.length) { console.error('[pool] 无书籍'); process.exit(1); }

  // 2. 按平台分组
  const byPlatform = {};
  for (const b of books) {
    const p = b.platform || 'dz';
    if (!byPlatform[p]) byPlatform[p] = [];
    byPlatform[p].push(b);
  }
  const platformCount = Object.keys(byPlatform).length;
  console.log(`[pool] ${books.length} 本 → ${platformCount} 平台，${POOL_SIZE} workers（${HEADLESS ? '无头' : '有头'}模式）`);
  for (const [p, arr] of Object.entries(byPlatform)) {
    console.log(`  ${PLATFORMS[p]?.label || p}×${arr.length}`);
  }

  // 3. 按需分配 workers
  // 策略: 每平台至少 1 worker，剩余按书数比例分配
  const alloc = {};
  const platforms = Object.keys(byPlatform);
  if (platforms.length >= POOL_SIZE) {
    // 平台数 >= workers: 每平台 1 worker，多余的书排队
    for (const p of platforms) alloc[p] = 1;
  } else {
    // 先每平台 1 worker，剩余按书数比例分
    for (const p of platforms) alloc[p] = 1;
    let remaining = POOL_SIZE - platforms.length;
    const totalBooks = books.length;
    while (remaining > 0) {
      // 找书数/worker 数比值最高的平台
      let best = null, bestRatio = -1;
      for (const p of platforms) {
        const ratio = byPlatform[p].length / alloc[p];
        if (ratio > bestRatio) { bestRatio = ratio; best = p; }
      }
      alloc[best]++;
      remaining--;
    }
  }
  console.log('[pool] 分配:', Object.entries(alloc).map(([p, n]) => `${PLATFORMS[p]?.label || p}×${n}`).join(' + '));

  // 4. 启动 Chrome
  console.log('[pool] 启动 Chrome...');
  let workerIdx = 0;
  const workerAssignments = [];  // {port, profile, platform}
  for (const [p, count] of Object.entries(alloc)) {
    // 实际 worker 数 = min(分配数, 书数)
    const actualCount = Math.min(count, byPlatform[p].length);
    for (let i = 0; i < actualCount && workerIdx < POOL_SIZE; i++) {
      workerAssignments.push({ port: PORTS[workerIdx], profile: PROFILES[workerIdx], platform: p });
      workerIdx++;
    }
  }

  for (const w of workerAssignments) {
    await startChrome(w.port, w.profile);
  }

  // 5. 等待就绪
  console.log('[pool] 等待就绪...');
  for (const w of workerAssignments) {
    const ok = await waitReady(w.port);
    if (!ok) { console.error(`[pool] 端口 ${w.port} 未就绪`); await killAndVerify(); process.exit(2); }
    console.log(`  [ready] ${w.port} (${PLATFORMS[w.platform]?.label})`);
  }

  // 6. 并行执行（同平台 workers 共享队列）
  console.log('[pool] 开始执行...');
  const t0 = Date.now();
  const results = [];
  const queues = {};  // platform → shared queue
  for (const [p, arr] of Object.entries(byPlatform)) {
    queues[p] = [...arr];
  }

  const workers = workerAssignments.map(w => (async () => {
    const queue = queues[w.platform];
    while (queue.length) {
      const book = queue.shift();
      if (!book) break;
      const r = await runL1(w.port, w.platform, book.bookName, book.account);
      results.push(r);
      const status = r.code === 0 ? '✓' : '✗';
      const fg = r.contract?.fgId ? 'FG' + r.contract.fgId : 'exit' + r.code;
      console.log(`  [${status}] ${PLATFORMS[w.platform]?.label}(${w.port}) ${r.elapsedMs}ms ${fg} ${book.bookName}`);
    }
  })());

  await Promise.all(workers);
  const totalMs = Date.now() - t0;

  // 7. 汇总
  const okCount = results.filter(r => r.code === 0).length;
  const failCount = results.length - okCount;
  console.log(`\n[pool] 完成: ${okCount} 成功 / ${failCount} 失败 / ${results.length} 总计（${(totalMs / 1000).toFixed(1)}s）`);
  if (failCount) {
    console.log('\n失败明细:');
    for (const r of results.filter(r => r.code !== 0)) {
      console.log(`  ✗ ${r.bookName} exit${r.code} ${r.stderr.slice(0, 80)}`);
    }
  }

  // 8. 输出契约汇总（供后续阶段使用）
  const contracts = results.filter(r => r.contract).map(r => ({
    bookName: r.bookName,
    platform: r.platform,
    namingCode: r.contract.namingCode,
    fgId: r.contract.fgId,
    promoteUrl: r.contract.promoteUrl,
  }));
  if (contracts.length) {
    console.log('\n契约输出:');
    for (const c of contracts) {
      console.log(`  ${c.bookName}: ${c.namingCode || '(无命名码)'} FG=${c.fgId || '-'}`);
    }
  }

  // 9. kill Chrome + 收尾自检
  console.log('\n[pool] 关闭 Chrome...');
  await killAndVerify();
  process.exit(failCount ? 1 : 0);
})().catch(async e => {
  console.error('[pool] 异常:', e.message);
  await killAndVerify();
  process.exit(2);
});

// 兜底：进程退出时确保 kill（2026-10-23：killAllChrome 已 async 化，exit 钩子只同步兜本地；远端口跳过——exit 上下文发不出 HTTP，收尾责任在 killAndVerify）
process.on('exit', () => {
  for (const { pid, port } of chromePids) {
    if (chromeCtl.isRemotePort(port)) continue;
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
});
process.on('SIGINT', async () => { await killAndVerify(); process.exit(130); });
process.on('SIGTERM', async () => { await killAndVerify(); process.exit(143); });
// 硬超时：10 分钟后强制退出
setTimeout(async () => { console.error('[pool] 10min 超时强制退出'); await killAndVerify(); process.exit(3); }, 10 * 60 * 1000).unref();
