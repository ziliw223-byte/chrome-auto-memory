#!/usr/bin/env node
// runner/setup-machine.mjs — 整机服务包配置向导（PACKAGE-DESIGN T3a，2026-01-08）
// 新机部署四步：解压源码包 → 跑本向导 → 人工放凭据 → 再跑本向导 --check 验齐套。
// 用法：
//   node runner/setup-machine.mjs                 交互向导（生成 machine.json + boot 桩 + 体检 + 起 panel）
//   node runner/setup-machine.mjs --dry           只生成档案与 boot 桩，不拉口不起服务
//   node runner/setup-machine.mjs --check         全量体检（零写入；缺项退出码 1）
//   node runner/setup-machine.mjs --from <档案> --accounts C --pages jz1,l4 --bind 0.0.0.0 --dry
// 红线：凭据只验文件存在且非空，绝不读内容不回显（RULES.md §3.1）；失败原文停问禁重跑（§3.2）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { loadMachine, validateMachine, resolveAsset, resolveL4Ports, machineFile, SCHEMA_VERSION, ACCOUNTS, PAGES } from './machine.mjs';
// account.mjs 端口真源（MANAGED_*）动态导入：向导工具容缺（ACCT_STRICT=0），档案不齐也能跑 --check 找缺口
if (process.env.ACCT_STRICT == null) process.env.ACCT_STRICT = '0';
const { MANAGED_A, MANAGED_B, MANAGED_C } = await import('./account.mjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// ── 凭据需求清单（文件名级；命中任一候选=齐。与 runner/configs.example/README.md 同源）──
const CRED_CHECK = [
  { name: '点众', cand: { A: ['config-dz.json'], B: ['config-dz-b.json'], C: ['config-dz-c.json'] } },
  { name: '七猫', cand: { A: ['config-qimao.json'], B: ['config-qimao-b.json'], C: ['config-qimao-c.json'] } },
  { name: '知乎', cand: { A: ['config-zhihu.json'], B: ['config-zhihu-b.json'], C: ['config-zhihu-c.json'] } },
  { name: '番茄', cand: { A: ['config-fanqie.json'], B: ['config-fanqie-b.json'], C: ['config-fanqie-c.json'] } },
  { name: '边锋', cand: { A: ['config-sweety.json'], B: ['config-sweety.json'], C: ['config-sweety-c.json'] } },
  { name: '九州', cand: { A: ['config-jz.json'], B: ['config-jz.json'], C: ['config-jz.json'] } },
  { name: '创量L4', cand: { A: ['config-mobgi.json'], B: ['config-mobgi-b.json'], C: ['config-mobgi-c.json'] } },
  { name: '巨量L2', cand: { A: ['config-ocean-t1.json', 'config-ocean.json'], B: ['config-ocean-t1-b.json', 'config-ocean-b.json'], C: ['config-ocean-c.json'] } },
];

const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf('--' + k); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : false; };
const DRY = !!flag('dry'), CHECK = !!flag('check'), FROM = flag('from');

function credCheck(accounts) {
  const rows = [];
  for (const item of CRED_CHECK) {
    for (const acc of accounts) {
      const names = (item.cand[acc] || []).map(n => path.join(ROOT, 'runner', n));
      const hit = names.find(f => { try { return fs.existsSync(f) && fs.statSync(f).size > 0; } catch { return false; } });
      rows.push({ plat: item.name, acc, ok: !!hit, need: (item.cand[acc] || []).map(n => 'runner/' + n) });
    }
  }
  return rows;
}

// boot 桩：内容照 boot-services-c.sh 结构（等网络就绪→panel→工作窗→L1 口 ensure），值由档案生成
function bootStub(machine, ts) {
  const accs = machine.accounts.join(',');
  const bind = machine.panelBind || '127.0.0.1';
  const pages = machine.pages || ['jz1'];
  const l1ports = (machine.residentPorts && machine.residentPorts.length ? machine.residentPorts : [...new Set(machine.accounts.flatMap(a => ({ A: MANAGED_A, B: MANAGED_B, C: MANAGED_C })[a] || []))]).join(' '); // 2026-11-09 减常驻：machine.residentPorts 显式覆盖（客户机 23→7 口，其余按需自拉自关）；缺省=MANAGED_* 全量零变化
  const win = (page, port, profile, url) => `
# ${page} 工作窗（调试口 ${port}）
if ! pgrep -f "${profile}" >/dev/null; then
  nohup env DISPLAY=:0 "$CHROME" --remote-debugging-port=${port} --user-data-dir="$REPO/${profile}" \\
    --window-size=1440,940 --window-position=40,40 --no-first-run --no-default-browser-check --disable-extensions \\
    "$url" >> "/tmp/${page}-view.log" 2>&1 &
fi`;
  return `#!/bin/bash
# boot-services.sh — runner/setup-machine.mjs 生成于 ${ts}（机器档案快照；account.mjs 端口变更后重跑向导再生成）
# 结构照 boot-services-c.sh：等网络就绪 → panel(19223) → 工作窗 → L1 口 ensure。凭据红线不变。
LOG=/tmp/boot-services.log
REPO="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node 2>/dev/null || echo "$HOME/.local/node25/bin/node")"
CHROME="\${CHROME_BIN:-/usr/bin/google-chrome}"
echo "[\$(date +%T)] boot-services(生成件) 开始 accounts=${accs}" >> "$LOG"

# 1) tailscale（若装）：幂等确保在跑 + 等就绪（最多 60s）
if command -v tailscale >/dev/null 2>&1; then
  (systemctl start tailscaled >/dev/null 2>&1 || true)
  for i in \$(seq 1 60); do tailscale status >/dev/null 2>&1 && break; sleep 1; done
fi

# 2) panel（19223；双闸后端；L4_ACCS=${accs} 账号分机锁）
if ! pgrep -f "[p]anel.mjs\$" >/dev/null; then
  nohup env L1_PROBE_ALLOW=1 PANEL_BIND=${bind} L4_ACCS=${accs} "$NODE" "$REPO/runner/panel/panel.mjs" >> /tmp/panel.log 2>&1 &
  echo "[\$(date +%T)] panel(19223) 已拉起" >> "$LOG"
fi
${pages.includes('jz1') ? win('jz1', 19224, '.panel-view-profile', 'http://127.0.0.1:19223/jz1.html') : '# pages 不含 jz1，不拉工作窗'}
${pages.includes('l4') ? win('l4', 19227, '.panel-view-profile-l4', 'http://127.0.0.1:19223/l4.html') : '# pages 不含 l4，不拉工作窗'}
${pages.includes('nbwatch') ? `
# nbwatch 守护（窗口请由 ctrl.html /api/page 或人工开；nbwatch.html 按 admin 端口解析禁写死）
if ! pgrep -f "[n]bwatch-headed.mjs serve" >/dev/null; then
  nohup "$NODE" "$REPO/runner/nbwatch-headed.mjs" serve >> /tmp/nbwatch.log 2>&1 &
fi` : '# pages 不含 nbwatch'}

sleep 3
# 3) L1 平台端口 ensure（快照：account.mjs MANAGED_<账号>）
nohup env DISPLAY=:0 "$NODE" "$REPO/runner/ensure-port.mjs" ${l1ports} >> /tmp/l1ports-boot.log 2>&1 &
echo "[\$(date +%T)] L1 口 ensure 已派（${l1ports}）" >> "$LOG"
`;
}

// Windows 原生开机件（2026-01-08）：boot-services.bat + schtasks onlogon 注册（替代 bash 桩；客户机 LTSC 无 WSLg 走原生 Chrome）
function bootStubWin(machine, ts) {
  const accs = machine.accounts.join(',');
  const bind = machine.panelBind || '127.0.0.1';
  const pages = machine.pages || ['jz1'];
  const l1ports = (machine.residentPorts && machine.residentPorts.length ? machine.residentPorts : [...new Set(machine.accounts.flatMap(a => ({ A: MANAGED_A, B: MANAGED_B, C: MANAGED_C })[a] || []))]).join(' '); // 2026-11-09 减常驻：machine.residentPorts 显式覆盖（客户机 23→7 口，其余按需自拉自关）；缺省=MANAGED_* 全量零变化
  // ⛔ bat 必须纯 ASCII（2026-01-08 实测坑：UTF-8 中文注释被 GBK cmd 解析，双字节尾含 0x7C='|' 等
  //    会把命令行拆碎执行——'HROMEProgramFiles' 碎命令实锤）；注释一律英文。
  const win = (page, port, profile, url, pos) => `
REM ${page} window (debug port ${port})
start "" "%CHROME%" --remote-debugging-port=${port} --user-data-dir="%~dp0${profile}" --window-size=1440,940 --window-position=${pos} --no-first-run --no-default-browser-check --disable-extensions "${url}"`;
  return `@echo off
REM boot-services.bat - generated by runner/setup-machine.mjs at ${ts} (machine.json snapshot)
REM manual register (admin cmd, once): schtasks /create /tn "JZBoot" /tr "\\"%~dp0boot-services.bat\\"" /sc onlogon /f
setlocal
cd /d "%~dp0"
set L1_PROBE_ALLOW=1
set PANEL_BIND=${bind}
set L4_ACCS=${accs}
set PATH=%ProgramFiles%\\nodejs;%PATH%
set CHROME=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe
if not exist "%CHROME%" set CHROME=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe

REM 0) orphan chrome GC (our profiles only; BEFORE views/ports so restarts never accumulate)
node runner\\chrome-gc.mjs >> %~dp0chrome-gc.log 2>&1

REM 1) panel (19223; L4_ACCS=${accs} account lock)
REM NOTE: no nested quotes inside cmd /c string (broken paths otherwise); node via PATH
start "panel" /min cmd /c "node runner\\panel\\panel.mjs >> %~dp0panel.log 2>&1"
${pages.includes('jz1') ? win('jz1', 19224, '.panel-view-profile', 'http://127.0.0.1:19223/jz1.html', '40,40') : 'REM pages: no jz1'}
${pages.includes('l4') ? win('l4', 19227, '.panel-view-l4-profile', 'http://127.0.0.1:19223/l4.html', '440,120') : 'REM pages: no l4'}

REM 2) L1 platform ports ensure (snapshot of account.mjs MANAGED_<acc>)
start "l1ports" /min cmd /c "node runner\\ensure-port.mjs ${l1ports} >> %~dp0l1ports-boot.log 2>&1"

REM 3) keep-alive: Task Scheduler kills started children once this bat exits (2026-01-08
REM    measured on pc-20220120bdii) - never exit so the process tree stays alive
ping -n 4294967295 127.0.0.1 >nul
endlocal
`;
}

async function main() {
  const cur = loadMachine(ROOT);
  if (cur.error) console.error('⚠️ ' + cur.error);
  const base = cur.machine || (FROM && FROM !== true ? JSON.parse(fs.readFileSync(FROM, 'utf8')) : {});
  const interactive = process.stdin.isTTY && !CHECK && !flag('accounts');

  let accounts = String(flag('accounts') || (base.accounts || []).join(',') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  let pages = String(flag('pages') || (base.pages || []).join(',') || '').split(',').map(s => s.trim()).filter(Boolean);
  let bind = String(flag('bind') || base.panelBind || '');
  let customer = String(flag('customer') || base.customer || '');
  // 2026-11-10 作者令 1+2：--role 显式 > 档案既有 > 由 customer 推断（customer 给了=customer；未给留空，由 resolveRole 运行时推断——不猜执行机）
  let role = String(flag('role') || base.role || '');
  // 2026-11-09 减常驻：--resident "9223,9228,..." 显式指定 boot 常驻口（缺省沿用既有档案，再缺省=MANAGED_* 全量）
  let residentPorts = String(flag('resident') || (base.residentPorts || []).join(',') || '').split(',').map(s => +s.trim()).filter(n => Number.isInteger(n) && n > 0);

  if (interactive) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = async (q, d) => (await rl.question(`${q} [${d}]: `)).trim() || d;
    accounts = (await ask(`服务账号（逗号分隔，${ACCOUNTS.join('/')}；多选=主动放弃分机隔离）`, accounts.join(',') || 'A')).split(',').map(s => s.trim().toUpperCase());
    pages = (await ask(`工作窗（逗号分隔，${PAGES.join('/')}）`, pages.join(',') || 'jz1,l4')).split(',').map(s => s.trim());
    bind = await ask('panel 监听地址（0.0.0.0=Tailscale 网内可远程）', bind || '0.0.0.0');
    customer = await ask('客户名（本机服务的客户，只做标识可后改）', customer);
    if (accounts.length > 1) console.log('⚠️ 多账号=主动放弃分机隔离（方案甲一机一账号）');
    rl.close();
  }

  if (!role && customer) role = 'customer'; // 交互问到客户名 = 客户机（推断放在交互后，兜住交互填的 customer）

  const machine = {
    schemaVersion: SCHEMA_VERSION,
    customer: customer || undefined,
    role: role || undefined, // 2026-11-10 作者令 1+2；undefined=不写键，运行时 resolveRole 推断（存量档案零扰动）
    accounts: accounts.length ? accounts : ['A'],
    panelBind: bind || '0.0.0.0',
    pages: pages.length ? pages : ['jz1', 'l4'],
    residentPorts: residentPorts.length ? residentPorts : undefined, // 2026-11-09 减常驻（boot 常驻口覆盖；undefined=MANAGED_* 全量）
    assets: base.assets || {},
  };
  const v = validateMachine(machine);
  if (!v.ok) { console.error('⛔ 档案非法，停问：' + v.errors.join('; ')); process.exit(2); }

  // 体检（--check 与正常流程共用）
  const rows = credCheck(machine.accounts);
  const miss = rows.filter(r => !r.ok);

  if (CHECK) {
    console.log(`体检：accounts=${machine.accounts.join(',')} pages=${machine.pages.join(',')}`);
    for (const r of rows) console.log(`${r.ok ? '✅' : '⛔'} ${r.plat}·账号${r.acc}${r.ok ? '' : ' 缺 ' + r.need.join(' 或 ')}`);
    console.log(miss.length ? `⛔ 凭据缺 ${miss.length} 项（人工放入后重跑 --check）` : '✅ 凭据齐套');
    process.exit(miss.length ? 1 : 0);
  }

  // 1) 写 machine.json（已存在先备份）
  const mf = machineFile(ROOT);
  if (fs.existsSync(mf)) fs.copyFileSync(mf, mf + '.bak-' + Date.now());
  fs.writeFileSync(mf, JSON.stringify(machine, null, 2) + '\n');
  console.log('✅ machine.json 已写：' + (machine.customer ? '客户=' + machine.customer + ' ' : '') + 'role=' + (machine.role || '(推断)') + ' accounts=' + machine.accounts.join(',') + '（assets=' + (Object.keys(machine.assets).join(',') || '空=内置缺省') + '）');

  // 2) 凭据齐套（只验存在）
  for (const r of rows) if (!r.ok) console.log(`⚠️ 凭据缺 ${r.plat}·账号${r.acc}：${r.need.join(' 或 ')}（人工放入，红线禁代填）`);

  // 3) 开机件（win32=boot-services.bat + schtasks 注册；posix=boot-services.sh）
  const ts = new Date().toISOString().slice(0, 16);
  if (process.platform === 'win32') {
    const bs = path.join(ROOT, 'boot-services.bat');
    if (fs.existsSync(bs)) fs.copyFileSync(bs, bs + '.bak-' + Date.now());
    fs.writeFileSync(bs, bootStubWin(machine, ts), 'utf8');
    // 双轨自启（2026-01-08 实测）：① startup 文件夹（用户登录=资源管理器拉起，进程树常驻不被清理——客户机正路）
    // ② schtasks(JZBoot,onlogon)（服务器/无桌面场景；⚠️ 手动 /run 时 Task Scheduler 会在 bat 退出后清理
    //    start 出去的子进程（2026-01-08 pc-20220120bdii 实测 node 被杀），故只作双保险不作主路）
    let startupNote = '';
    try {
      const startup = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
      fs.copyFileSync(bs, path.join(startup, 'boot-services.bat'));
      startupNote = ' + startup 登录自启已落位';
    } catch (e) { startupNote = `（startup 落位失败:${e.message}，可手动复制 bat 到 shell:startup）`; }
    const reg = await new Promise(res => {
      const ch = spawn('schtasks', ['/create', '/tn', 'JZBoot', '/tr', `"${bs}"`, '/sc', 'onlogon', '/f'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let e = ''; ch.stderr.on('data', d => e += d);
      ch.on('close', c => res(c === 0 ? true : e.slice(-200)));
      ch.on('error', e2 => res(String(e2 && e2.message || e2)));
    });
    if (reg === true) console.log(`✅ boot-services.bat 已生成${startupNote} + schtasks(JZBoot) 双保险`);
    else console.log(`⚠️ boot-services.bat 已生成${startupNote}；schtasks 注册未成功（${reg}）→ 管理员 cmd 手动注册（见文件头注释）`);
    // ③ schtasks(JZGCPatrol, 每 30 分钟)：孤儿 chrome 巡检回收（chrome-gc 自带「跑手在跑跳过」闸 + panel-view/常驻口让行）
    //   2026-11-09 徐丹妮机实锤：一天累积 209 个 chrome.exe（空闲内存 338MB/16GB）→ 视图窗/renderer 全线窒息；
    //   boot GC 只清开机前的孤儿，运行期泄漏（crash-loop/冷口未关/反复 ensure）须定时巡检兜底。
    const regGc = await new Promise(res => {
      const ch = spawn('schtasks', ['/create', '/tn', 'JZGCPatrol', '/tr', `cmd /c node "${path.join(ROOT, 'runner', 'chrome-gc.mjs')}" >> "${path.join(ROOT, 'chrome-gc.log')}" 2>&1`, '/sc', 'minute', '/mo', '30', '/f'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let e = ''; ch.stderr.on('data', d => e += d);
      ch.on('close', c => res(c === 0 ? true : e.slice(-200)));
      ch.on('error', e2 => res(String(e2 && e2.message || e2)));
    });
    if (regGc === true) console.log('✅ schtasks(JZGCPatrol) 每 30 分钟巡检回收已注册');
    else console.log(`⚠️ JZGCPatrol 注册未成功（${regGc}）→ 管理员 cmd 手动注册`);
  } else {
    const bs = path.join(ROOT, 'boot-services.sh');
    if (fs.existsSync(bs)) fs.copyFileSync(bs, bs + '.bak-' + Date.now());
    fs.writeFileSync(bs, bootStub(machine, ts));
    fs.chmodSync(bs, 0o755);
    console.log('✅ boot-services.sh 已生成（boot-services-c.sh 同构，值=档案快照）');
  }

  if (DRY) { console.log('（--dry：不拉口不起服务）'); return; }

  // 4) ensure-port 冒烟（首账号口池首口；失败原文停问，不带病起服务）
  const acc0 = machine.accounts[0];
  const smokePort = resolveL4Ports(acc0, { machine })[0];
  console.log(`冒烟：ensure-port ${smokePort} …`);
  const ok = await new Promise(res => {
    const ch = spawn(process.execPath, [path.join(ROOT, 'runner', 'ensure-port.mjs'), String(smokePort)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; ch.stdout.on('data', d => out += d); ch.stderr.on('data', d => out += d);
    ch.on('exit', code => res(code === 0 ? true : { code, out: out.slice(-800) }));
    ch.on('error', e => res({ code: -1, out: String(e) }));
  });
  if (ok !== true) { console.error(`⛔ 冒烟失败 exit=${ok.code}（原文末段）：\n${ok.out}\n停问，不带病起服务`); process.exit(3); }
  console.log('✅ 冒烟通过');

  // 5) 起 panel
  const p = spawn(process.execPath, [path.join(ROOT, 'runner', 'panel', 'panel.mjs')], {
    detached: true, stdio: 'ignore',
    env: { ...process.env, L1_PROBE_ALLOW: '1', PANEL_BIND: machine.panelBind, L4_ACCS: machine.accounts.join(',') },
  });
  p.unref();
  console.log('✅ panel(19223) 已拉起：http://127.0.0.1:19223/jz1.html');
  console.log(miss.length ? `⚠️ ${miss.length} 项凭据未齐（见上），放齐后跑 --check` : '✅ 凭据齐套，就绪');
}

main().catch(e => { console.error('⛔ ' + (e && e.stack || e)); process.exit(1); });
