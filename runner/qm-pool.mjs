// 七猫·单平台并行池（2026-10-14 立项「七猫开三档」：路线B克隆实例池，复制自 yy-pool 模式[yy 又复制自 zy-pool]）
// 用法: node runner/qm-pool.mjs "书名A" "书名B" ...
//   或: node runner/qm-pool.mjs --file <json数组文件>
// 流程: 克隆 .qimao-profile → 起 N 个 Chrome(9244-9246，独立实例) → 并行 qm-run1.mjs(QM_PORT 池端口) → 完成 → kill Chrome + 收尾自检「池已全清」(2026-10-14 P1 防孤儿空转)
// ENV: QM_POOL_SIZE=N     并行实例数(缺省 min(3,书数)=定档3口径，2026-10-13 运存裁决；5 档禁用)；不复用 9230 常驻
//      QM_HEADLESS=0      有头调试(默认无头；交互前置顶由 qm-run1 自带 bringToFront 兜底)
//      QM_POOL_TIMEOUT    池总硬超时 ms(缺省 600000)
//      QM_SUBMIT=1        真提交(改价+生成链接)；缺省一律 QM_NO_SUBMIT=1 零写入冒烟(连定价都不碰)
// 端口: 9244-9246(避让 zy-pool 9236-9240 / yy-pool 9241-9243 / l1-pool 9255-9259 / 创量池 9225、9232-9235)
// 已知点: 2026-10-19 修：qm-env 环境文件已按账号分文件（A=tmp/qm-env.json / B=tmp/qm-env-b.json，真源 account.mjs qmEnvFile()），
//         A 池×B 逐任务(9270)并行不再抢写同名文件（batch-20261019-0334 曾互覆致 B 误判登录失效/池 no-result）；
// 退出码: 0 全成功；1 有失败；2 参数/环境异常
// 结果: 末行结构化 JSON: [{book,port,code,elapsedMs,contract,err}]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawn } from 'node:child_process';

// ── 参数解析 ──
const args = process.argv.slice(2);
let books = [];
if (args[0] === '--file' && args[1]) {
  books = JSON.parse(fs.readFileSync(args[1], 'utf8'));
} else {
  books = args;
}
if (!Array.isArray(books) || !books.length || books.some(b => typeof b !== 'string' || !b.trim())) {
  console.error('用法: node runner/qm-pool.mjs "书名A" "书名B" ...');
  process.exit(2);
}

const POOL_SIZE = Math.min(+(process.env.QM_POOL_SIZE || 3), books.length); // 定档 3（2026-10-13 作者裁决，同机运存）
const HEADLESS = process.env.QM_HEADLESS !== '0';
const POOL_TIMEOUT = +(process.env.QM_POOL_TIMEOUT || 10 * 60 * 1000);
const chromeCtl = await import('./chrome-ctl.mjs'); // 2026-10-23 方案A：Chrome 生命周期本地/远端分流（CHROME_AGENT 未设=本地零变化）
const SRC_PROFILE = '.qimao-profile';               // 9230 常驻 profile（登录态来源；池不克隆其端口）
const PORTS = [9244, 9245, 9246].slice(0, POOL_SIZE);
const PROFILES = ['.qimao-pool1', '.qimao-pool2', '.qimao-pool3'].slice(0, POOL_SIZE);
const START_URL = 'https://new-media-fx.qimao.com/backend/login'; // 登录态失效时 qm-env 自动填登（表单账号/密码，无扫码）
const SUBMIT = process.env.QM_SUBMIT === '1';       // 缺省零写入冒烟

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Profile 克隆（一次性；已存在则复用保持登录态温热；远端模式=经哑代理在代跑机上克隆）──
function ensureProfile(profileDir) {
  return chromeCtl.cloneProfile(SRC_PROFILE, profileDir, 'plain');
}

// ── Chrome 生命周期（只 kill 本池启动的，绝不碰 9230 ──
const chromePids = [];

function startChrome(port, profileDir) {
  return (async () => {
    await chromeCtl.ensureProfileDir(profileDir);
    const flags = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${chromeCtl.profilePath(profileDir)}`, // 远端模式=CHROME_AGENT_ROOT 下路径
      '--no-first-run', '--no-default-browser-check',
      '--window-size=1440,900',
    ];
    if (HEADLESS) flags.push('--headless=new');
    flags.push(START_URL);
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
const REUSE_PORTS = new Set(); // 本池端口 9244-9246 全部独占，不复用任何常驻
async function killAndVerify() {
  const snap = [...chromePids];                 // 快照：killAllChrome 会清空登记表
  await killAllChrome();                        // 原 SIGTERM 逻辑不动（远端=agent /kill 全套）
  const alivePids = () => snap.filter(({ pid, port }) => chromeCtl.pidAlive(pid, port)); // 远端口恒空，收尾由端口 probe 裁决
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

// ── 等待端口就绪 ──
async function waitReady(port, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return true;
    } catch {}
    await sleep(500);
  }
  return false;
}

// ── 契约解析（qm-run1 成功契约是 console.log(JSON.stringify(out, null, 1)) 多行打印，stderr 另走 ✅ 行）──
function parseContract(stdout) {
  const lines = stdout.trim().split('\n').filter(Boolean);
  if (!lines.length) return {};
  // 从最后一个以 { 开头的行起，到 stdout 末尾整体解析
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{')) {
      try { return JSON.parse(lines.slice(i).join('\n')); } catch {}
    }
  }
  try { return JSON.parse(lines[lines.length - 1]); } catch {}
  return {};
}

// ── 跑单本 qm-run1.mjs（QM_PORT 池端口覆盖 + 缺省 QM_NO_SUBMIT 零写入）──
function runBook(port, book) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const env = { ...process.env, QM_PORT: String(port) };
    if (SUBMIT) delete env.QM_NO_SUBMIT;
    else env.QM_NO_SUBMIT = '1';
    const argv = [fileURLToPath(new URL('./qm-run1.mjs', import.meta.url)), book];
    const child = spawn('node', argv, {
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', code => {
      // qm-run1 契约：成功=命名码/推广链接ID；冒烟含 未提交:true
      const contract = parseContract(stdout);
      resolve({
        book, port, code, elapsedMs: Date.now() - t0,
        contract,
        tail: stdout.trim().slice(-200),
        // 真实报错在 stderr 末尾（console.error 退出前打印），取尾不取头（2026-10-14 batch-1417：取头 200 字丢了真实原因）
        err: code !== 0 ? (stderr.trim().slice(-400) || stdout.trim().slice(-300)) : ''
      });
    });
  });
}

// ── 主流程 ──
(async () => {
  console.log(`[pool] ${books.length} 本 → ${POOL_SIZE} 实例并行（${HEADLESS ? '无头' : '有头'}模式，${SUBMIT ? 'QM_SUBMIT 真提交' : 'QM_NO_SUBMIT 零写入冒烟'}）`);
  console.log(`[pool] 端口: ${PORTS.join('/')}；START: ${START_URL}`);

  // 1. 确保 profile 就位
  for (const p of PROFILES) {
    const how = await ensureProfile(p);
    console.log(`  [profile] ${p}: ${how}`);
  }

  // 2. 启动 Chrome（错峰 1s，防同机并发冷启动挤压 + 3 实例同刻登录）
  console.log('[pool] 启动 Chrome...');
  for (let i = 0; i < POOL_SIZE; i++) {
    await startChrome(PORTS[i], PROFILES[i]);
    if (i < POOL_SIZE - 1) await sleep(1000);
  }

  // 3. 等待就绪（登录态随 profile 克隆带入；qm-run1 每次跑 qm-env 自动填登兜底）
  console.log('[pool] 等待就绪...');
  const activePorts = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const ok = await waitReady(PORTS[i]);
    if (ok) { console.log(`  [ready] ${PORTS[i]}`); activePorts.push(PORTS[i]); }
    else { console.error(`[pool] 端口 ${PORTS[i]} 未就绪`); }
  }
  if (activePorts.length < POOL_SIZE) {
    console.error(`[pool] 就绪 ${activePorts.length}/${POOL_SIZE}，退出`);
    await killAndVerify(); process.exit(2);
  }

  // 4. 分配并执行（每实例一本起步；书多于实例则队列续跑）
  console.log('[pool] 开始执行...');
  const t0 = Date.now();
  const results = [];
  const queue = [...books];
  const workers = activePorts.map(port => (async () => {
    while (queue.length) {
      const book = queue.shift();
      if (!book) break;
      const r = await runBook(port, book);
      results.push(r);
      const status = r.code === 0 ? '✓' : '✗';
      const tag = r.code === 0 ? (r.contract?.未提交 ? '零写入OK' : (r.contract?.命名码 || 'exit0')) : 'exit' + r.code;
      console.log(`  [${status}] port=${port} ${r.elapsedMs}ms ${tag} ${book}`);
    }
  })());
  await Promise.all(workers);
  const totalMs = Date.now() - t0;

  // 5. 汇总
  const ok = results.filter(r => r.code === 0).length;
  const fail = results.length - ok;
  console.log(`\n[pool] 完成: ${ok} 成功 / ${fail} 失败 / ${results.length} 总计（${(totalMs / 1000).toFixed(1)}s）`);
  if (fail) {
    for (const r of results.filter(r => r.code !== 0)) {
      console.log(`  ✗ ${r.book} port${r.port} exit${r.code} ${(r.err || r.tail).slice(-120)}`);
    }
  }

  // 6. 无条件 kill + 收尾自检
  console.log('[pool] 关闭 Chrome...');
  await killAndVerify();

  // 结构化结果末行 JSON
  console.log(JSON.stringify(results.map(r => ({ book: r.book, port: r.port, code: r.code, elapsedMs: r.elapsedMs, contract: r.contract, err: r.err || '' }))));
  process.exit(fail ? 1 : 0);
})().catch(async e => {
  console.error('[pool] 异常:', e.message);
  await killAndVerify();
  process.exit(2);
});

// 兜底：进程退出时确保 kill（防挂起）；SIGINT/SIGTERM/超时一律走收尾自检
// 兜底：进程退出时确保 kill（2026-10-23：killAllChrome 已 async 化，exit 钩子只同步兜本地；远端口跳过——exit 上下文发不出 HTTP，收尾责任在 killAndVerify）
process.on('exit', () => {
  for (const { pid, port } of chromePids) {
    if (chromeCtl.isRemotePort(port)) continue;
    try { process.kill(-pid, 'SIGTERM'); } catch {} try { process.kill(pid, 'SIGTERM'); } catch {}
  }
});
process.on('SIGINT', async () => { await killAndVerify(); process.exit(130); });
process.on('SIGTERM', async () => { await killAndVerify(); process.exit(143); });
// 硬超时：QM_POOL_TIMEOUT ms 后强制退出
setTimeout(async () => { console.error(`[pool] ${(POOL_TIMEOUT / 1000).toFixed(0)}s 超时强制退出`); await killAndVerify(); process.exit(3); }, POOL_TIMEOUT).unref();
