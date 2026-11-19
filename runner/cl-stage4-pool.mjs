// 创量第四阶段·5 实例并行池（2026-10-13 作者令：执行即生成、结束即关闭）
// 用法: node runner/cl-stage4-pool.mjs "<书籍JSON>"   或   node runner/cl-stage4-pool.mjs --file <json文件>
//   JSON 格式: [{"namingCode":"【T汪自立-B书名-P平台-...】","promoteUrl":"pages/..."}, ...]
//   兼容直接从网关任务文件读: node runner/cl-stage4-pool.mjs --batch batch-20261012-012
// 流程: 拉起 5 个 Chrome(9225/9232-9235) → 逐实例 mobgi-login → 5 本一组并行 cl-run4 → 全部完成 → kill Chrome + 收尾自检「池已全清」(复用常驻9225除外，2026-10-14 P1 防孤儿空转)
// ENV: CL_POOL_SIZE=5     并行实例数(2026-10-20 作者令「就五档常驻」缺省 5；原 2026-10-19 降档为 1。可传 CL_POOL_SIZE 覆盖)
//      CL_HEADLESS=1     无头模式(省内存，默认开)；CL_HEADLESS=0 有头调试
//      CL_POOL_TIMEOUT   池总硬超时 ms(缺省 300000；网关 L4 传 1800000)
//      CL_POOL_RETRY     失败本自动重试轮数(缺省 1；2026-10-17 作者令「加重试提容错」)
//      CL_BOOK_TIMEOUT   单本硬超时 ms(缺省 600000；超时强杀按 124 记账禁重试)
// 单本日志(2026-10-23 作者令「改」)：每本 cl-run4 输出同步落盘 `tmp/cl-run4-<FG>-<port>-<池启动戳>.log`
//   （fs.writeSync 即写即落，池被硬超时强杀也不丢日志；重试轮追加写同一文件；末行 JSON 带 log 字段）
// M1 打点落盘(2026-10-27 全链提速 M1)：每池落 `tmp/stage4-pool-<池启动戳>.json`
//   （分段累计耗时 phasesMs + 逐单元 elapsedMs/attempts/port/variant；running 即逐单元增量写，
//    强杀/异常/超时/无可用实例各路径均留账；喂 `tmp/l4-baseline.mjs` 出全链构成表。零行为变化）
// 退出码: 0 全成功；1 有失败；2 参数/环境异常
// 重试纪律(2026-10-17)：只重试「未保存策略」的失败(cl-run4 exit 1 等)；
//   exit 7=策略已保存仅回查未过 → 永不重试(重跑=重复建策略)；单本重试结果替换原结果进汇总
// 结果: 末行输出结构化 JSON(网关 parseStage4Output 回写用): [{namingCode,code,strategyId,elapsedMs,err}]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { spawn, spawnSync } from 'node:child_process';
import { clVariants } from './nc.mjs'; // 2026-10-24 一书多策略：关键词（泛测/精测/新书）→ 变体表真源
// 2026-11-03 作者令「舍弃复杂的步骤（排列组合剔除）」：combo.mjs 分配/回写三段已整体移除——
//   商品行与抖音号改用模板预绑值（cl-run4 零改写档，见该文件 ZERO_RW）；combo.mjs 及其台账 cl-combo-manju-*.json
//   文件保留仅作历史留档，不再被本池引用（台账仍列三端同步禁同步清单）。

// ── M1 打点（2026-10-27 全链提速 M1，作者批准方案「先打点再动刀」）──
//   目的：池逐单元 elapsedMs 原只进 stdout（网关只存 outLen 不存正文 → 数据白丢）。
//   现每池落盘一份 `tmp/stage4-pool-<POOL_STAMP>.json`（meta+分段耗时+逐单元结果），
//   与批级 gw-tasks（排队/L1/L2/verify）一起喂 `tmp/l4-baseline.mjs` 出全链构成表。
//   零行为变化：不动调度/重试/退出码，只旁路记账；写盘失败静默退化（不拖垮跑手）。
const POOL_T0 = Date.now();
const PHASES = {};
const markPhase = k => { PHASES[k] = Date.now() - POOL_T0; };

// ── 参数解析 ──
const args = process.argv.slice(2);
// M2 A案（2026-10-27 作者批「A」）：--preheat 预热模式——只做 Chrome 启动/复用+登录段，
//   不跑任何单元；供网关在 verify 补差等待窗内并行调起，把池启动成本藏进 60s 传播缓冲。
//   自带上限：CL_PREHEAT_MS（缺省 50000）登录段 deadline + 单口 mobgi-login 缩至 20s，
//   到点不再开新口的登录、当前口收尾即退 → 预热永不拖死 verify（失败=日志，真实池照旧自愈）。
const PREHEAT = args[0] === '--preheat';
const PREHEAT_N = +(args[1] || 0); // M2 二修（同日）：预热口数=真实池 POOL_SIZE 同式 min(6,N)——不传则全表；
//   不镜像会白烧未用档（实测 9306 未登录档一次 FAIL 吃 ~40s，而 4 本批真实池根本轮不到它）
const PREHEAT_DEADLINE = Date.now() + (+(process.env.CL_PREHEAT_MS || 50000));
let books = [];
if (PREHEAT) { books = []; }
else if (args[0] === '--file' && args[1]) {
  books = JSON.parse(fs.readFileSync(args[1], 'utf8'));
} else if (args[0] === '--batch' && args[1]) {
  // 从网关任务文件读
  const f = new URL(`./tmp/gw-tasks-${args[1]}.json`, import.meta.url);
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  const arr = Array.isArray(d) ? d : (d.books || d.tasks || []);
  books = arr.filter(b => b.state === 'success' && b.namingCode)
    .map(b => ({ namingCode: b.namingCode, promoteUrl: b.promoteUrl || '', bookName: b.bookName || '' }));
} else if (args[0]) {
  books = JSON.parse(args[0]);
}
if (!PREHEAT && (!Array.isArray(books) || !books.length)) {
  console.error('用法: node runner/cl-stage4-pool.mjs \'[{"namingCode":"...","promoteUrl":"...","tag":"常规+橙子|NB+常规+橙子|NB(书单行关键词→出几条策略)"}]\'');
  console.error('  或: node runner/cl-stage4-pool.mjs --file books.json');
  console.error('  或: node runner/cl-stage4-pool.mjs --batch <batchId>');
  process.exit(2);
}

// ── 2026-10-24 作者令：一书多策略（关键词→变体，真源 nc.mjs clVariants / CL_VARIANTS）────
//   常规+橙子=2 条／NB+常规+橙子=3 条／NB=1 条／无关键词=常规 1 条（旧口径零扰动）
//   把每本书展开成 N 个「执行单元」（书 × 变体）；同书多变体在同一 port 上**顺序**跑
//   （共享同一页面会话，省一次导航/登录；每个变体各自走完整 VAR→保存，互不覆盖）
//   ⚠️ 单元粒度的成败与重试：某变体失败只影响该变体，同书其它变体照跑
// 2026-10-24 作者令**同日撤销**「先把 A 侧的 NB 空出」→ **A 侧 NB 开跑**：A 行照常出 NB 变体，与 B 行对等
//   （A 侧 NB 小程序/模板已补齐：account.CL_MINIAPP_NB[1].A 8 平台 + CL_TPL[1][A].NB）。
//   逃生位 `CL_A_NB_OFF=1` 可临时恢复「A 侧滤掉 NB」：纯 `NB` → A 行 0 变体 → 该本 L4 记「A侧NB空出」不报错不建策略。
const A_NB_OFF = process.env.CL_A_NB_OFF === '1';
const ACC_L4 = (process.env.ACCOUNT || 'A').toUpperCase();
const units = [];
const nbSkipped = [];
for (const b of books) {
  let vs = (Array.isArray(b.variants) && b.variants.length) ? b.variants : clVariants(b.tag);
  if (A_NB_OFF && ACC_L4 === 'A') {
    const kept = vs.filter(v => v.k !== 'NB');
    if (kept.length !== vs.length) console.log(`[pool] A侧NB空出(CL_A_NB_OFF=1): ${b.namingCode.slice(0, 26)} 变体 ${vs.map(v => v.k).join('+')} → ${kept.map(v => v.k).join('+') || '(无)'}`);
    if (!kept.length) { nbSkipped.push(b); continue; }
    vs = kept;
  }
  for (const v of vs) units.push({ ...b, _v: v });
}

// ── 2026-11-03 作者令「排列组合剔除」──
//   原 2026-11-02「A/B 侧常规 L4 商品×抖音号 排列组合」（combo.mjs 分配 + CL_COMBO/CL_PRODUCT_ID/CL_DOUYIN 注入
//   + 终态 markUsed 回写三段）已整体退役：策略商品行与抖音号一律用**创量模板预绑值**（cl-run4 ZERO_RW 零改写），
//   L1 参数（命名码/推广链接/FG）直传模板存策略即可。台账 cl-combo-manju-a/b.json 保留留档，不再读写。
const TIER_L4 = String(process.env.TIER || '1');
console.log(`[pool] 排列组合已剔除（2026-11-03 作者令）：商品/抖音号=模板预绑零改写｜${ACC_L4}·t${TIER_L4}`);
console.log(`[pool] ${books.length} 本 → ${units.length} 个执行单元（${books.map(b => `${(b.namingCode || '').match(/-B(.+?)-/)?.[1] || '?'}×${(Array.isArray(b.variants) && b.variants.length ? b.variants : clVariants(b.tag)).map(v => v.k).join('+')}`).join('；') || '-'}）`);

// 实例数按需裁剪（2026-10-13）：N 本书最多 N 实例——5 实例齐并发登录会触发创量风控（登录被弹回 /pdconfig）
// POOL_SIZE 定义已下移至 ALL_PORTS 之后（M2 A案：--preheat 档 books=0，需按全表口数取，见下方）
const HEADLESS = process.env.CL_HEADLESS !== '0';  // 默认无头
const POOL_TIMEOUT = +(process.env.CL_POOL_TIMEOUT || 5 * 60 * 1000);
const chromeCtl = await import('./chrome-ctl.mjs'); // 2026-10-23 方案A：Chrome 生命周期本地/远端分流（CHROME_AGENT 未设=本地零变化）
const BASE_DIR = new URL('./', import.meta.url);
const START_URL = 'https://cl.mobgi.com/promotion/ad/toutiao/smart-assistant/batch';

// 端口/profile 映射：#1 复用已有 9225，#2-#5 新建 9236-9239
// 2026-10-15 作者令 A：旧表 [9232,9233,9234,9235] 撞位——9232=知乎、9233=qqdoc、9234=番茄实例，
// 19 本批 POOL_SIZE=5 踩满 → 登录段对错窗口跑 mobgi-login → exit2（batch-20261015-0125 L4 全挂）。
// 9236-9239 扫描全空且 runner 内无引用（9235 被 qm-pool/zy-pool 占名；9241-9246=yy/qm 池段禁用）。
// 2026-10-20 作者令「就五档常驻」：整表 5 口已登记进 account.mjs START（受管常驻口，网关 60s 巡检保活）。
//   池子职责随之收窄为：**复用**（探活已在线则不启动）+ 收尾不杀；ALL_PORTS 整表供 REUSE_PORTS 用。
const { OFFSET, PROFILE_PREFIX } = await import('./account.mjs'); // 2026-10-20 三账号：C=A+80（9305+9316-9319）
const ACC3 = process.env.ACCOUNT === 'B' ? 'B' : (process.env.ACCOUNT === 'C' ? 'C' : (process.env.ACCOUNT === 'D' ? 'D' : 'A')); // 2026-10-23 +D 第四账号（D 创量池=A表+120）
const ALL_PORTS = [9225, 9236, 9237, 9238, 9239, 9226, 9292, 9293, 9294, 9295, 9296, 9297].map(p => p + OFFSET[ACC3]); // 2026-10-16：B 创量池=A表+40；2026-10-20：C=A表+80；2026-10-23：D=A表+120；2026-10-27 作者令「再加个端口升级为v4」：+9226 第 6 位（.mobgi-profile6 六档冗余，防 9225 单点会话丢失全灭）；2026-11-02 作者令「AB两侧再加6个口」：+9292-9297 第 7-12 位（.mobgi-profile7~12 十二档；下标 6-11 → PROFILES_ALL 恰生成 profile7~12，与 account.mjs START 登记对齐；B=9332-9337 空 profile 首登见 PROFILE_SEED）
const POOL_DEFAULT = (ACC3 === 'A' || ACC3 === 'B') ? 12 : 6; // 2026-11-02「AB两侧再加6个口」：A/B 缺省 12；C/D 机内存未评估、维持 6（CL_POOL_SIZE 仍可覆盖）
const POOL_SIZE = Math.min(+(process.env.CL_POOL_SIZE || POOL_DEFAULT), PREHEAT ? (PREHEAT_N || ALL_PORTS.length) : books.length); // 2026-10-20 作者令「就五档常驻」：缺省 5（原 2026-10-19 降档 1）——五口常驻零登录开销；网关调池不传本变量，缺省即批跑档位（9 本实测 101.7s→18.8s）。2026-10-27 作者令「再加个端口升级为v4」→ 缺省 6（+9226 冗余口）。2026-11-02 作者令「AB两侧再加6个口」→ A/B 缺省 12。**M2 A案（2026-10-27 作者批「A」）**：--preheat 档按网关传入的候选数 N 镜像真实池口数（不传=全表兜底）
const PORTS = ALL_PORTS.slice(0, POOL_SIZE);
const PROFILES_ALL = ALL_PORTS.map((_, i) => `${PROFILE_PREFIX[ACC3]}mobgi-profile${i === 0 ? '' : i + 1}`); // A=.mobgi-profile~profile12 / B=.b- / C=.c-；按 ALL_PORTS 下标生成（9225=无后缀、9236=2…9226=6、9292=7…9297=12，与 account.mjs START 对齐）
const PROFILES = PROFILES_ALL.slice(0, POOL_SIZE);

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Chrome 生命周期 ──
const chromePids = [];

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
const REUSE_PORTS = new Set(ALL_PORTS); // 2026-10-20 五档常驻：整张端口表都是常驻口，收尾 killAndVerify 一律不杀（原只豁免 #1 的 9225/9265）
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
  if (!left.length && !up.length) console.log(`[pool] 池已全清: ${watchPorts.length ? watchPorts.join('/') : '(仅复用常驻端口，本池无自有实例)'}`);
  else console.error(`[pool] ⚠ 收尾残余未净: pid[${left.map(p => p.pid).join(',')}] 端口[${up.join(',')}] 需人工清`);
}

// ── 等待端口就绪 ──
async function waitReady(port, timeoutMs = 15000) {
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

// ── 登录单实例（force=1 → MOBGI_FORCE_LOGIN=1 强制重建会话，2026-10-17 治本探活不过时用） ──
function loginInstance(port, force = false) {
  // 2026-10-24 修：裸 'node' 依赖调用方 PATH——网关由 start-gw.sh 注入 node25 时正常，
  //   手工/backfill 脚本直跑时 PATH 里是系统 node（node<22 无全局 WebSocket）→ mobgi-login 段全线 FAIL
  //   （A/B 两侧 5 口同刻 FAIL 实证）。改 process.execPath = 与本池同版本二进制，零环境依赖。
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./mobgi-login.mjs', import.meta.url)), String(port)], {
    cwd: fileURLToPath(new URL('./', import.meta.url)),
    encoding: 'utf8', timeout: PREHEAT ? 20000 : 90000, // M2 A案：预热档单口登录缩时（整体 deadline 由登录段把关）
    env: force ? { ...process.env, MOBGI_FORCE_LOGIN: '1' } : process.env
  });
  const out = (r.stdout || '').trim();
  return {
    ok: r.status === 0, // 2026-11-12 RCA 残留③：只认退出码——「跳过填值」字样会掩盖 exit 6（账号冲突/身份不符），mobgi-login 现成功路径恒 exit 0（含跳过填值+身份匹配），旧 || 判据已无存在理由
    out: out.slice(0, 300),
    err: (r.stderr || '').trim().slice(0, 200)
  };
}

// ── 检查会话是否就绪（2026-10-17 作者令「治本」：API 探活，废 localStorage 假阴性）──
// 旧判据「login_user 存在=已登录」是假阴性根源：创量票据=服务端定时 TTL（约 12h 级，到点作废、
//   与浏览器重启无关），localStorage login_user 恒在=客户端假活 → 死实例混进 activePorts，
//   跑到一半 -10002（batch-20261017-1119 首轮 t1/t6/t10 三本同错的病根）。
// 新判据=页面内 fetch 轻量 strategyList(page_size=1) 业务码 code===0 才算就绪。
async function waitToken(port, timeoutMs = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3000) })).json();
      const tab = pages.find(t => t.type === 'page' && t.url.includes('mobgi.com'));
      if (tab) {
        const ws = new WebSocket(tab.webSocketDebuggerUrl);
        // 2026-10-20 五档常驻灰度修：`ws.onopen` 原本**无超时** → 内存贴边（29 个 Chrome 实例挤 12G）时
        //   CDP 握手挂起会让 waitToken 永不返回，池子僵死在登录段（B 侧五档实测卡 16 分钟零输出、
        //   不打 FAIL 也不打 OK）。加 3s 竞速超时：超时视为本轮未就绪，关闭 ws 进下一轮，外层 10s 总超时兜底。
        //   **2026-10-23 第二处漏网（作者令「修」，标签零写入验证实测）**：下方 `await send('Runtime.evaluate',
        //     {awaitPromise:true})` 同样**无超时**——页面内 fetch 不回（渲染进程忙/安全校验）→ CDP 响应永不回
        //     → send 的 promise 永不 settle → 外层 while 的计时走不到 → **登录段永挂**（实测池 15 分钟零输出、
        //     零子进程、CPU 00:00:00、State S/do_epoll_wait，日志停在 `[ready] 9225`；与 2026-10-22 runBook
        //     'close' 无超时那次同型病灶的第二处漏网）。现补 **5s 竞速**：超时=本轮未就绪，关 ws 进下一轮。
        const opened = await Promise.race([
          new Promise(res => { ws.onopen = res; }),
          new Promise(res => setTimeout(() => res('ws-timeout'), 3000)),
        ]);
        if (opened === 'ws-timeout') { try { ws.close(); } catch {} ; await sleep(300); continue; }
        let id = 0;
        const send = (m, p) => new Promise(r => { const i = ++id; ws.onmessage = e => { const d = JSON.parse(e.data); if (d.id === i) r(d); }; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
        const expr = `(async () => {
          const ls = JSON.parse(localStorage.getItem('login_user') || '{}');
          const headers = { 'client-user': String(ls.user_id || ''), 'ff-request-id': String(Date.now()), 'Content-Type': 'application/json' };
          const tok = localStorage.getItem('qf_token'); if (tok) headers['Qf-Access-Token'] = tok;
          try {
            const r = await fetch('https://cli1.mobgi.com/Toutiao/OcBatch/strategyList', { method: 'POST', headers, credentials: 'include', body: JSON.stringify({ page: 1, page_size: 1 }) });
            const j = await r.json();
            return JSON.stringify({ code: j && j.code });
          } catch (e) { return JSON.stringify({ err: String(e) }); }
        })()`;
        const r = await Promise.race([
          send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }),
          new Promise(res => setTimeout(() => res('send-timeout'), 5000)),
        ]);
        if (r === 'send-timeout') { try { ws.close(); } catch {} ; await sleep(300); continue; }
        ws.close();
        const v = r?.result?.result?.value;
        try { if (JSON.parse(v)?.code === 0) return 'ok'; } catch {}
      }
    } catch {}
    await sleep(1000);
  }
  return '';
}

// ── 跑单本 cl-run4 ──
// 2026-10-22 修僵死（batch-20261022-1554 单本批：池 18 分钟零输出、零子进程、epoll 永挂）：
//   病根=runBook 只等 child 'close' 且无超时——'close' 要求进程退出**且 stdio 全部关闭**，
//   实测 cl-run4 退出后 stdio pipe 读写端仍被池侧自持（/proc fd 见成对 pipe 未关）→ 'close' 永不来 →
//   promise 永不 settle → 池永挂（网关 30min 硬超时兜底前整批 L4 停摆）。
//   修两刀：① 'exit' 兜底——进程退出后给 5s 宽限等 stdio 排空，'close' 仍不来就强制 resolve（结果以已收 stdout 为准）；
//   ② 单本硬超时 CL_BOOK_TIMEOUT（缺省 600s）——超时 SIGKILL 强杀并记 code=124；
//   **超时本视同 exit 7 禁重试**（强杀时策略可能已保存，重试=重复建策略），重试轮同步排除 code 124。
const BOOK_TIMEOUT = +(process.env.CL_BOOK_TIMEOUT || 600 * 1000);
// 2026-10-31 RCA：单本强杀错误附**机器状态快照**（batch-20261031-1107-b 机器1 8GB 内存打满实锤——
//   当日 dmesg「Under memory pressure, flushing caches」374 条中 373 条落在批窗口 11:06-11:47、
//   loadavg 15min=14.4、池 login 段 470s vs D 机 153s、saveStrategy/CDP 连环超时同窗）；
//   带出 loadavg/MemAvailable/swap 后，下次 exit124/cdp-dead 一眼分辩「机器抖」vs「跑手 bug」。
const machineState = () => {
  try {
    const la = fs.readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
    const mi = fs.readFileSync('/proc/meminfo', 'utf8');
    const av = +(mi.match(/MemAvailable:\s+(\d+) kB/) || [])[1] || 0;
    const st = +(mi.match(/SwapTotal:\s+(\d+) kB/) || [])[1] || 0;
    const sf = +(mi.match(/SwapFree:\s+(\d+) kB/) || [])[1] || 0;
    return `loadavg=${la} MemAvailable=${Math.round(av / 1024)}MB swapUsed=${Math.round((st - sf) / 1024)}MB`;
  } catch { return 'loadavg=n/a'; }
};
// 2026-10-23 排障加固（作者令「改」）：子进程 cl-run4 的输出**逐字节同步落盘**。
//   病灶：原实现只在内存里攒 stdout/stderr（`stdout += d`），池被 CL_POOL_TIMEOUT 硬超时强杀时
//   （2026-10-23 标签零写入验证实测：我给 600000 而文档规定直跑须 1800000 → 池 600s 先死、
//    cl-run4 子进程变孤儿且 CPU 0 卡住）子进程日志随池一起丢，无从判断卡在哪一步。
//   现每本一个日志 `tmp/cl-run4-<FG>-<port>-<池启动戳>.log`，fs.writeSync 即写即落（池死也不丢）；
//   重试轮**追加写同一文件**；末行 JSON 带 log 字段供网关/人工直接定位。
const POOL_STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const LOG_DIR = new URL('./tmp/', import.meta.url);
const logPathOf = (namingCode, port, variant = '') => {
  const fg = String(namingCode || '').match(/FG([^】]+)/);
  const slug = (fg ? fg[1] : String(namingCode || '').slice(-12)).replace(/[^\w-]/g, '') || 'unknown';
  return fileURLToPath(new URL(`cl-run4-${slug}${variant ? '-' + variant : ''}-${port}-${POOL_STAMP}.log`, LOG_DIR));
};
// ── M1 落盘（同上）：results 提升到模块级，主流程/异常/超时/no-instance 各分支都能写 ──
const results = [];
const OUT_FILE = fileURLToPath(new URL(`stage4-pool-${POOL_STAMP}.json`, LOG_DIR));
function writeOut(status) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify({
      poolStamp: POOL_STAMP, status,
      startedAt: new Date(POOL_T0).toISOString(), writtenAt: new Date().toISOString(),
      account: ACC3, ports: PORTS, poolSize: POOL_SIZE, headless: HEADLESS,
      books: books.length, units: units.length, input: args.join(' '),
      phasesMs: PHASES, elapsedMs: Date.now() - POOL_T0,
      results: results.map(r => ({ namingCode: r.namingCode, variant: r.variant || '', code: r.code, strategyId: r.strategyId || '', tag: r.tag || '', skipped: r.skipped || '', log: r.log || '', port: r.port || '', elapsedMs: r.elapsedMs, attempts: r.attempts || 1, err: r.err || '' }))
    }));
  } catch {}
}
function runBook(port, unit, logPath) {
  const { namingCode, promoteUrl, tag, bookName, libId, libName, miniIid, _v: v } = unit;
  const VAR_NAME = v && v.k ? String(v.k) : '';
  // 2026-10-24 变体注入：CL_VARIANT=模板键（橙子|常规|NB，account.CL_TPL 查全名）+ CL_MODE 面板档
  //   + CL_MINIAPP=auto（小程序改写位：模板内小程序≠平台映射值时按升级版资产改写，见 cl-run4 1b 段）
  const VAR_ENV = VAR_NAME ? { CL_VARIANT: VAR_NAME, CL_MODE: String(v.mode || 'regular'), CL_MINIAPP: process.env.CL_MINIAPP || 'auto' } : {};
  // 2026-10-29：完整书名透传 CL_BOOK_FULL → cl-run4 商品匹配用全名（截断名前缀撞多行根治）
  const FULL_ENV = bookName ? { CL_BOOK_FULL: String(bookName) } : {};
  // A侧NB stage4-input 带 libId=旧版库 → 逐本透传（std 兄弟不带，仍走 env 文件智擎库）
  const LIB_ENV = libId ? { CL_LIB_ID: String(libId), ...(libName ? { CL_GOODS_LIB: String(libName) } : {}) } : {};
  // 2026-11-03 排列组合已剔除（作者令）：不再注入 CL_COMBO/CL_PRODUCT_ID/CL_DOUYIN——
  //   cl-run4 ZERO_RW 档直接用模板预绑的商品行与抖音号（零改写），L1 参数只传命名码/推广链接/标签。
  return new Promise(resolve => {
    const t0 = Date.now();
    // 2026-10-23 策略名标签逐本透传：网关 stage4-input 文件带 tag → 本进程 env CL_TAG → cl-run4 拼策略名
    // 2026-10-24 修：同 loginInstance——裸 'node' 会落到系统 node（无全局 WebSocket），改 process.execPath
    // 2026-10-30 作者令「接上」：A 侧 NB 改走**标准版（智能投手）cl-std-nb**；其余变体/账号仍走智擎 cl-run4（零扰动）。
    //   同日晚 B 侧接线（作者给定 CL_STD_NB.B 等全套值，机器1 9265 实测首本已通）→ 分派放开 A|B；
    //   C/D 未接线（clStdNbOf null → cl-std-nb 自会 stop 4）仍走智擎。
    //   小程序：网关 wxapp 阶段（L2 后逐本 ocean-wxapp）已建好 → cl-std-nb 按 remark 前缀自取，无需传 instance。
    //   2026-10-31 F3 修：创量快照 10-29 后停更 → remark 匹配必 miss → stage4-input 带 miniIid 时
    //     逐本注入 CL_MINIAPP_IID，cl-std-nb 走 EBP 逃生口（快照未命中按 EBP 真值构造放行）。
    //   env 只给 CL_PORT+CL_BOOK_FULL：**禁传 VAR_ENV 的 CL_MINIAPP=auto**（那是 cl-run4 小程序改写位，传给 cl-std-nb 会误当小程序名）；
    //   也不传 CL_TAG/CL_LIB_ID（cl-std-nb 自拼命名/自带旧版库 libIdNb）。
    const isStdNb = VAR_NAME === 'NB' && (ACC_L4 === 'A' || ACC_L4 === 'B');
    const runnerFile = isStdNb ? 'cl-std-nb.mjs' : 'cl-run4.mjs';
    const IID_ENV = isStdNb && miniIid ? { CL_MINIAPP_IID: String(miniIid) } : {};
    const CHILD_ENV = isStdNb
      ? { ...process.env, CL_PORT: String(port), ...FULL_ENV, ...IID_ENV }
      : { ...process.env, CL_PORT: String(port), ...(tag ? { CL_TAG: String(tag) } : {}), ...VAR_ENV, ...FULL_ENV, ...LIB_ENV };
    const child = spawn(process.execPath, [fileURLToPath(new URL(runnerFile, import.meta.url)), namingCode, promoteUrl], {
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env: CHILD_ENV,
      encoding: 'utf8'
    });
    let stdout = '', stderr = '', settled = false;
    // 日志句柄：开不了就退化为原行为（不因落盘失败拖垮跑手）
    let logFd = null;
    try { fs.mkdirSync(LOG_DIR, { recursive: true }); logFd = fs.openSync(logPath, 'a'); } catch {}
    const wlog = s => { if (logFd !== null) { try { fs.writeSync(logFd, s); } catch {} } };
    wlog(`[run] ${new Date().toISOString()} pid=${child.pid} port=${port} tag=${tag || '(无)'} 变体=${VAR_NAME || '(无)'}\n[namingCode] ${namingCode}\n[promoteUrl] ${String(promoteUrl || '').slice(0, 300)}\n`);
    const parseAndResolve = code => {
      if (settled) return; settled = true;
      clearTimeout(hardTimer); clearTimeout(closeGrace);
      wlog(`\n[pool] child exit code=${code} elapsed=${Date.now() - t0}ms\n`);
      try { if (logFd !== null) fs.closeSync(logFd); } catch {}
      // 从输出提取 strategyId
      const m = stdout.match(/策略id=(\d+)/);
      // 2026-10-27 修：err 原只取 stderr 前 200 字符——首行 [warn]/[vars] 就占满，cdp 标记
      //   （常在 stderr 中后段，如 t7 裸栈的 "Error: cdp-send-timeout"）被截掉 → 池 isCdpDead
      //   误判为普通失败、不回收实例、同口重试再死。改为**全量 stderr 判 cdp-dead**，
      //   命中即把标记前移到 err 头部（供池 3b.1 回收 + 网关台账可追），未命中维持前 200 不变。
      const CDP_RE = /cdp-send-timeout|cdp-dead|cdp-ws-connect-fail|cdp-send-throw/;
      const cdpHit = code !== 0 && CDP_RE.test(stderr);
      let err = code !== 0 ? stderr.trim().slice(0, 200) : '';
      if (cdpHit) {
        const at = stderr.search(CDP_RE);
        err = `[cdp-dead] …` + stderr.slice(at, at + 160).trim();
      }
      resolve({
        namingCode, port, tag: tag || '', variant: VAR_NAME, log: logPath, code, elapsedMs: Date.now() - t0,
        strategyId: m ? m[1] : '',
        tail: stdout.trim().slice(-200),
        err,
        cdpDead: cdpHit || undefined
      });
    };
    // ② 单本硬超时：强杀（含进程组，防 detached 孙进程）后按 124 记账
    const hardTimer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      try { child.kill('SIGKILL'); } catch {}
      stderr += `\n[pool] 单本硬超时 ${BOOK_TIMEOUT / 1000}s 强杀（策略可能已保存，禁重试；${machineState()}）`;
      wlog(`\n[pool] 单本硬超时 ${BOOK_TIMEOUT / 1000}s 强杀（策略可能已保存，禁重试；${machineState()}）\n`);
      parseAndResolve(124);
    }, BOOK_TIMEOUT);
    // ① 'exit' 兜底：进程已死但 stdio 未全关（'close' 不来）→ 5s 宽限后强制 resolve
    let closeGrace = null;
    child.stdout.on('data', d => { stdout += d; wlog(String(d)); });
    child.stderr.on('data', d => { stderr += d; wlog('[stderr] ' + String(d)); });
    child.on('exit', () => { closeGrace = setTimeout(() => parseAndResolve(0), 5000); });
    child.on('close', code => { if (closeGrace) clearTimeout(closeGrace); parseAndResolve(code); });
  });
}

// ── 主流程 ──
(async () => {
  console.log(PREHEAT
    ? `[pool] 预热模式（${HEADLESS ? '无头' : '有头'}）：全 ${PORTS.length} 口 Chrome+登录预热，不跑单元`
    : `[pool] ${books.length} 本 → ${POOL_SIZE} 实例并行（${HEADLESS ? '无头' : '有头'}模式）`);
  console.log(`[pool] 端口: ${PORTS.join('/')}`);
  console.log(`[pool] Profile: ${PROFILES.join('/')}`);

  // 1. 启动/复用 Chrome（2026-10-20 五档常驻改造：**已在线则复用、绝不再启动**——重复启动会因 profile
  //   被占而拉起第二个进程，既拿不到会话、又可能干扰常驻实例；只有 DOWN 才拉起）
  // 2026-10-27 同型加固：单口 startChrome 抛错不再炸整池（原 uncaught → 底部 catch → exit 2 全灭），
  //   降级跳过交登录段补位（补位自带现拉+强制重登，全灭才 exit 2）。
  console.log('[pool] 启动/复用 Chrome...');
  for (let i = 0; i < POOL_SIZE; i++) {
    if (await waitReady(PORTS[i], 2500)) { console.log(`  [reuse] ${PORTS[i]} 常驻在线，跳过启动`); continue; }
    try { await startChrome(PORTS[i], PROFILES[i]); }
    catch (e) { console.error(`[pool] 端口 ${PORTS[i]} 启动异常 → 降级跳过，交登录段补位 ${String(e && e.message || e).slice(0, 60)}`); }
  }
  markPhase('chromeUp'); writeOut('running');

  // 2. 等待就绪 + 登录
  // 2026-10-27 根治「单口抖动全池 exit2」（batch-20261027-1158 C 批 32 本 L4 全灭实锤：池 04:30 启动
  //   24s 即 exit 2、errLen=19=`[pool] 端口 XXXX 未就绪`、零单本日志=死在登录段前；C 池五口当时实际
  //   在线〔机器2 实例 10-26 起持续存活〕、CL_NO_SAVE 单本复现全绿 → 是隧道/机器2 瞬时抖动造成
  //   waitReady 15s 假阴性——一个口的瞬时抖动不该放大成整批 L4 全灭。改：未就绪口降级跳过、
  //   交下方登录段补位（补位自带 waitReady 8s + startChrome 现拉 + 登录探活，全灭才「无可用实例」exit 2）。
  console.log('[pool] 等待就绪...');
  for (let i = 0; i < POOL_SIZE; i++) {
    const ok = await waitReady(PORTS[i]);
    if (!ok) { console.error(`[pool] 端口 ${PORTS[i]} 未就绪 → 降级跳过，交登录段补位`); continue; }
    console.log(`  [ready] ${PORTS[i]}`);
  }
  markPhase('ready');
  const activePorts = [];
  // 2026-10-27 六档补位（作者令「再加个端口升级为v4」配套根治）：候选=池内 PORTS 先、ALL_PORTS 其余后；
  //   健康口不足 POOL_SIZE 时逐个补探补登（DOWN 的补位口现拉）。根治=单本批 POOL_SIZE=1 时唯一口
  //   9225 会话坏（chuangliang_session 进程级、重拉即丢，batch-20261027-0145 两死实锤）→ 原逻辑直接
  //   「无可用实例」exit2 全灭；现自动落到 9236-9239/9226 健康口跑，单点死不再单点全灭。
  const candPorts = [...PORTS, ...ALL_PORTS.filter(p => !PORTS.includes(p))];
  let needGap = false; // M2 A案：4s 防风控间隔只在「真的登录过」之后需要（探活命中=不登录不间隔）
  for (let i = 0; i < candPorts.length && activePorts.length < POOL_SIZE; i++) {
    const port = candPorts[i];
    if (needGap) await sleep(4000); // 登录间隔防风控（2026-10-13：并发连登被弹回 /pdconfig）
    if (PREHEAT && Date.now() > PREHEAT_DEADLINE) { console.log(`[pool] 预热截止(${+(process.env.CL_PREHEAT_MS || 50000) / 1000}s)，剩余口交真实池登录段`); break; }
    if (!(await waitReady(port, 8000))) { // 补位口可能 DOWN（池内口已在「启动/复用」段拉起）：现拉一次，仍 DOWN 跳过
      try { await startChrome(port, PROFILES_ALL[ALL_PORTS.indexOf(port)]); await waitReady(port); }
      catch (e) { console.log(`  [login] ${port}: 补位拉起失败跳过 ${String(e && e.message || e).slice(0, 50)}`); continue; }
    }
    // M2 A案·探活前置（2026-10-27）：会话健康（strategyList code===0，仍是 2026-10-17 治本判据）
    //   → 直接收编，免 mobgi-login spawn 与 4s 间隔。实测健康池 login 段 43s 几乎全是
    //   无条件登录 spawn + 逐口间隔（预演 4 单元：login 43.1s > exec 34.3s）；探活不过才走原登录链。
    let tok = await waitToken(port, 6000);
    if (tok) { console.log(`  [login] ${port}: 探活OK 免重登`); activePorts.push(port); needGap = false; continue; }
    // M2 真批修正（2026-10-27 batch-20261027-1631 实测：`L4 预热回收 timeout:true` 90s 硬闸被杀）：
    //   预热档对探活不过的口**直接放弃**——死登录态的完整重登链（mobgi-login 20s + waitToken 10s
    //   + 强制重登再来一轮，单口可达 60s+）超 50s deadline，而 deadline 检查只在下一口循环头 →
    //   单口即可撞满 runChild 90s 硬闸被 SIGTERM，白烧且无收益。重登是真实池职责（30 分钟预算
    //   + 自愈兜底），预热只做「健康口白捡 + Chrome 提前拉起」；探活不过 → 跳过该口继续下一口探活。
    if (PREHEAT) { console.log(`  [login] ${port}: 探活不过 → 预热放弃（重登交真实池）`); continue; }
    let r = loginInstance(port);
    needGap = true;
    tok = r.ok ? await waitToken(port) : '';
    // 2026-10-17 治本：waitToken=API 探活（code===0）。常规登录「跳过填值」假阴性（页面没在 /login
    //   但服务端票据已死）→ 探活不过则 MOBGI_FORCE_LOGIN=1 强制重建会话再探一次，仍败才剔除。
    if (!tok) {
      console.log(`  [login] ${port}: 探活不过 → MOBGI_FORCE_LOGIN=1 强制重登`);
      r = loginInstance(port, true);
      needGap = true;
      tok = r.ok ? await waitToken(port) : '';
    }
    if (r.ok && tok) {
      console.log(`  [login] ${port}: OK`);
      activePorts.push(port);
    } else {
      console.log(`  [login] ${port}: FAIL ${r.err.slice(0, 60)}`);
    }
  }
  markPhase('login');
  if (PREHEAT) { // M2 A案：预热到此为止——零可用口也 exit 0（真实池探活会自愈，预热失败绝不影响 verify）
    console.log(`[pool] 预热${activePorts.length ? '完成' : '无可用口（交真实池自愈）'}: ${activePorts.join('/') || '-'}（${activePorts.length}/${POOL_SIZE}，${((Date.now() - POOL_T0) / 1000).toFixed(1)}s）`);
    writeOut('preheated');
    chromePids.length = 0; // 释放登记：预热不杀实例（真实池探活复用；批末 /ports/close 收口）
    // 2026-10-30 根治：stdout=管道异步写，写完立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
    process.stdout.write('', () => process.exit(0));
  }
  if (!activePorts.length) { console.error('[pool] 无可用实例'); writeOut('no-instance'); await killAndVerify(); process.exit(2); }
  console.log(`[pool] 可用实例: ${activePorts.join('/')}（${activePorts.length}/${POOL_SIZE}）`);
  markPhase('login'); writeOut('running');

  // 3. 分配并执行
  console.log('[pool] 开始执行...');
  const t0 = Date.now();
  // (results 已提升到模块级，供 M1 打点各分支写盘)
  // A 侧纯 NB 任务（关键词=NB）→ 本批 0 变体：按「空出」记账（code 0=不报错，skipped 供网关/报表如实显示）
  for (const b of nbSkipped) results.push({ namingCode: b.namingCode, variant: '', code: 0, strategyId: '', tag: b.tag || '', skipped: 'A侧NB空出(2026-10-24作者令)', log: '', elapsedMs: 0, attempts: 1, err: '' });
  const queue = [...units];
  const workers = activePorts.map(port => (async () => {
    while (queue.length) {
      const unit = queue.shift();
      if (!unit) break;
      const r = await runBook(port, unit, logPathOf(unit.namingCode, port, (unit._v && unit._v.k) || ''));
      results.push(r);
      writeOut('running'); // M1：逐单元增量落盘（池被强杀也留已跑数据）
      const status = r.code === 0 ? '✓' : '✗';
      console.log(`  [${status}] port=${port} ${r.elapsedMs}ms ${r.strategyId ? '策略' + r.strategyId : 'exit' + r.code} ${r.variant ? '[' + r.variant + ']' : ''} ${r.tag ? '[' + r.tag + ']' : ''} ${unit.namingCode.slice(0, 30)}`);
      console.log(`       log=${r.log}`);
    }
  })());
  await Promise.all(workers);
  markPhase('exec'); writeOut('running');

  // 3b. 失败重试轮（2026-10-17 作者令「加重试提容错」：瞬时页面态抖动不再上报作者反复决策）
  //   只重试「未保存策略」的失败（code 非 0 且非 7 且非 124）；exit 7=已保存禁重试；
  //   2026-10-22：exit 124=单本硬超时强杀（策略可能已保存）同样禁重试；结果原位替换
  const RETRY_MAX = +(process.env.CL_POOL_RETRY ?? 1);
  const ukey = r => `${r.namingCode}\u0000${r.variant || ''}`;
  const unitOf = new Map(units.map(u => [`${u.namingCode}\u0000${(u._v && u._v.k) || ''}`, u]));
  const isCdpDead = r => r.cdpDead === true || /cdp-send-timeout|cdp-dead|cdp-ws-connect-fail|cdp-send-throw/.test(String(r.err || ''));
  for (let round = 1; ; round++) {
    // 2026-10-31：exit 9 加入豁免名单——cl-run4「同名策略已存在，拒绝新建」（作者令废除 v2/v3 续号）。
    //   重试只会再撞一次同样的同名，白烧一轮还可能诱导人工改名绕过 → 直接失败交作者裁决。
    const retryIdx = results.map((r, i) => (r.code !== 0 && r.code !== 7 && r.code !== 9 && r.code !== 124 ? i : -1)).filter(i => i >= 0);
    if (!retryIdx.length) break;
    const cdpDeadN = retryIdx.filter(i => isCdpDead(results[i])).length;
    // 2026-10-28 轮数闸（batch-20261028-0150-a 幼宁两轮耗尽案）：常规失败 ≤ RETRY_MAX；失败单元含
    //   cdp-dead 型时豁免 +1 轮——3b.1 实例回收 / 3b.2 换口重试只在「下一轮」生效，不给这轮则
    //   冻结口（本案 attempt2 撞 9225 renderer 冻结）永远轮不到自愈。
    if (round > RETRY_MAX && !(round === RETRY_MAX + 1 && cdpDeadN > 0)) break;
    console.log(`[pool] 重试轮${round}/${RETRY_MAX}${round > RETRY_MAX ? '（cdp-dead 豁免轮）' : ''}: ${retryIdx.length} 个执行单元未保存失败 → 3s 后换态重跑…`);
    for (const i of retryIdx) console.log(`  ↻ 首跑失败 exit${results[i].code} ${results[i].variant || '-'} ${results[i].namingCode.slice(0, 30)} ${results[i].err.slice(0, 80)}`);
    // 3b.1 cdp-dead 实例回收（2026-10-27 二层根治，作者令「找出根因-根治问题」）：
    //   cdp-dead 型失败（cl-run4 报 cdp-send-timeout/cdp-dead/cdp-ws-connect-fail/cdp-send-throw）=
    //   该端口 renderer 冻结或 ws 死（HTTP /json 仍活、CDP 无响应）——同口重试必然再死
    //   （batch-20261027-0145《众人哄笑》NB 两轮同口 9225 全灭实锤）→ 重试前先 killPort+重拉回收涉及端口；
    //   池对常驻口收尾本就 REUSE_PORTS 豁免不杀，重拉实例登记后由网关巡检同规格保活，零额外副作用。
    const deadPorts = [...new Set(retryIdx.filter(i => isCdpDead(results[i])).map(i => results[i].port))];
    for (const port of deadPorts) {
      console.log(`[pool] cdp-dead 实例回收: port=${port}（renderer 冻结 → killPort + 重拉）`);
      const j = chromePids.findIndex(x => x.port === port);
      const profileDir = j >= 0 ? chromePids[j].profileDir : PROFILES_ALL[ALL_PORTS.indexOf(port)] || PROFILES_ALL[0];
      if (j >= 0) chromePids.splice(j, 1);
      try { await chromeCtl.killPort(port); } catch (e) { console.log(`  [recycle] killPort ${port} 异常(续): ${String(e && e.message || e).slice(0, 60)}`); }
      try { await startChrome(port, profileDir); } catch (e) { console.log(`  [recycle] 重拉 ${port} 失败: ${String(e && e.message || e).slice(0, 80)}`); continue; }
      const ok = await waitReady(port, 30000);
      console.log(`[pool] 回收后 ${port}: ${ok ? '就绪，重试将在新实例上跑' : '仍未就绪（重试仍可能失败）'}`);
    }
    await sleep(3000);
    const rq = retryIdx.map(i => unitOf.get(ukey(results[i]))).filter(Boolean);
    // 3b.2 cdp-dead 单元换端口重试（2026-10-27 三层根治，batch-20261027-1453 t7《侯门雪深》实锤）：
    //   回收重拉的实例仍是「刚死过的口」，renderer 复活不保证（同批 9225 同窗口健康、9237 两连死）
    //   → cdp-dead 型失败单元重试时**优先派非死端口**（rq 前置换口决定，worker 只照单执行）；
    //   非 deadPort 的口一个都不可用时才回落原口（总比原地死强）。
    const deadSet = new Set(deadPorts);
    const altPorts = activePorts.filter(p => !deadSet.has(p));
    if (deadSet.size && altPorts.length) {
      for (const u of rq) {
        const src = retryIdx.map(i => results[i]).find(r => ukey(r) === `${u.namingCode}\u0000${(u._v && u._v.k) || ''}`);
        if (src && deadSet.has(src.port) && isCdpDead(src)) {
          const np = altPorts[Math.floor(Math.random() * altPorts.length)];
          console.log(`[pool] cdp-dead 换口重试: ${u.namingCode.slice(0, 30)} ${src.port} → ${np}`);
          u._retryPort = np;
        }
      }
    }
    const rworkers = activePorts.map(port => (async () => {
      while (rq.length) {
        // 换口单元只归指定端口认领；无指定的单元任一 worker 可领（换口单元被别的口提前领走=不执行，留给指定口）
        const qi = rq.findIndex(u => !u._retryPort || u._retryPort === port);
        if (qi < 0) break;
        const unit = rq.splice(qi, 1)[0];
        const rport = unit._retryPort || port;
        const r = await runBook(rport, unit, logPathOf(unit.namingCode, rport, (unit._v && unit._v.k) || ''));
        r.attempts = round + 1;
        const idx = results.findIndex(x => ukey(x) === ukey(r));
        if (idx >= 0) results[idx] = r; else results.push(r);
        writeOut('running'); // M1：重试轮同样增量落盘
        console.log(`  [重试${r.code === 0 ? '✓' : '✗'}] port=${port} ${r.elapsedMs}ms ${r.strategyId ? '策略' + r.strategyId : 'exit' + r.code} ${r.variant ? '[' + r.variant + ']' : ''} ${unit.namingCode.slice(0, 30)}`);
      }
    })());
    await Promise.all(rworkers);
  }
  markPhase('retry');
  const retried = results.filter(r => r.attempts > 1).length;
  const totalMs = Date.now() - t0;

  // 2026-11-03 排列组合终态回写段已随组合机制一并剔除（作者令），此处不再 markUsed。

  // 4. 汇总
  const ok = results.filter(r => r.code === 0).length;
  const fail = results.length - ok;
  console.log(`\n[pool] 完成: ${ok} 成功 / ${fail} 失败 / ${results.length} 总计（${(totalMs/1000).toFixed(1)}s）${retried ? `｜经重试轮${RETRY_MAX}次: ${retried} 本` : ''}`);
  if (fail) {
    for (const r of results.filter(r => r.code !== 0)) {
      console.log(`  ✗ ${r.namingCode.slice(0, 30)} exit${r.code} ${r.err.slice(0, 80)}`);
    }
  }

  // 5. 无条件 kill + 收尾自检
  console.log('[pool] 关闭 Chrome...');
  await killAndVerify();
  writeOut(fail ? 'done-with-fail' : 'done'); // M1：终态落盘（先于末行 stdout，强杀前数据已在盘）

  // 结构化结果末行 JSON（网关 parseStage4Output 读取；namingCode 反查任务）
  console.log(JSON.stringify(results.map(r => ({ namingCode: r.namingCode, variant: r.variant || '', code: r.code, strategyId: r.strategyId || '', tag: r.tag || '', skipped: r.skipped || '', log: r.log || '', elapsedMs: r.elapsedMs, attempts: r.attempts || 1, err: r.err || '' }))));
  process.exit(fail ? 1 : 0);
})().catch(async e => {
  console.error('[pool] 异常:', e.message);
  writeOut('exception'); // M1：异常路径同样留账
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
// 硬超时：CL_POOL_TIMEOUT ms 后强制退出（缺省 5 分钟；网关 L4 派发时按批大小传大值）
setTimeout(async () => { console.error(`[pool] ${(POOL_TIMEOUT/1000).toFixed(0)}s 超时强制退出`); writeOut('timeout'); await killAndVerify(); process.exit(3); }, POOL_TIMEOUT).unref();
