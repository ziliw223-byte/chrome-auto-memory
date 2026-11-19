#!/usr/bin/env node
// runner/chrome-gc.mjs —— 孤儿 Chrome 回收（2026-11-09 谢雨洁机实锤：反复重启累积 230 个 chrome.exe
//   吃穿 32GB → 面板 node 饿死（TCP 连得上不回包）、跑手全线超时、ensure-port 卡死——全机窒息）。
// 只清「命令行含本仓库路径」的 chrome.exe（自动化 profile 全在仓库目录下；用户自己的浏览不动）；
// 端口实例清掉后由 ensure-port / panel ensure 段按需重拉，登录态在持久 profile 不丢。
// 用法：boot 档在拉 panel/工作窗/端口之前同步跑一次（node runner/chrome-gc.mjs）。
// 安全闸：wmic 查询失败 = 不动手退出 0（绝不误杀）；非 win32 = 直接退出 0。
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReceipts, exemptPorts } from './gc-exempt.mjs'; // 2026-11-19 作者令「测试登录成功→加入有头常驻保活」：回执豁免纯函数（spec §3.1 A）

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // 仓库根（runner 的上一级）
if (process.platform !== 'win32') { console.log('[chrome-gc] 非 Windows 无事可做'); process.exit(0); }
const norm = ROOT.replace(/\//g, '\\').toLowerCase();
// 2026-11-09 wmic 回落（文海燕机 Win11 24H2 已移除 wmic.exe → 上面两处 wmic 查询必然 catch 空转）：
//   wmic 优先，失败才用 PowerShell（spawn 数组形式，照 panel.mjs psScan 已验证写法）；
//   必须带 -Filter "Name='…'" 按名预过滤——禁全量枚举再过滤，否则 node 行含仓库路径会被当 chrome 误杀跑手。
//   行格式 `cmdline,pid` 与下方 lastIndexOf(',') 解析兼容；PS 也失败 = 维持原「不动手」语义。
function psList(name) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='${name}'" | ForEach-Object { $_.CommandLine + ',' + $_.ProcessId }`],
    { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error('ps-list-failed:' + String(r.stderr || '').slice(0, 120));
  return r.stdout || '';
}
// 2026-11-09 巡检档防误杀（定时 GC 上线前置闸）：检测到跑手进程在跑（node + runner 脚本名）→ 本巡检整体跳过，
//   防止杀掉跑手正挂着的端口 Chrome 打断在途任务（boot 档无跑手在跑 = 天然全清语义零变化；CHROME_GC_FORCE=1 强清）。
if (process.env.CHROME_GC_FORCE !== '1') {
  let nodeProcs = '';
  try {
    nodeProcs = execSync('wmic process where "name=\'node.exe\'" get CommandLine /format:csv', { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch { try { nodeProcs = psList('node.exe'); } catch { nodeProcs = ''; } }
  // 2026-11-14 作者令根治（海燕机 9286 被 02:00 整点 GC 杀死、s7 清理挂死实锤）：补 s7-autoclean（建议素材清理，
  //   跑在巨量口 9286/9288 上，被杀=CDD 断连挂死）与 tt5-orch（L5 编排父进程，子进程 tt5-pre/tt-run5/tt-api5 不在名单时父进程也须挡整轮）。
  const runnerRe = /(dz-run1|qm-run1|gaia-run1|sw-api|zh-api|fq-create1|jz-api|cl-run4|cl-stage4|ocean-add|ocean-verify|batch-runner|yy-api|l1-pool|qm-pool|cl-upload|cl-group|s7-autoclean|tt5-orch)/;
  if (runnerRe.test(nodeProcs)) {
    console.log('[chrome-gc] 检测到跑手进程在跑 → 本巡检跳过（CHROME_GC_FORCE=1 可强清）');
    process.exit(0);
  }
}
let out = '';
try {
  out = execSync('wmic process where "name=\'chrome.exe\'" get ProcessId,CommandLine /format:csv', { encoding: 'utf8', maxBuffer: 1 << 26 });
} catch (e) {
  try {
    out = psList('chrome.exe'); // wmic 失败（24H2 无 wmic）→ PowerShell 兜底
  } catch (e2) {
    console.log('[chrome-gc] wmic/PS 查询失败，不动手：' + String((e2 && e2.message) || e2).slice(0, 160));
    process.exit(0);
  }
}
let killed = 0, seen = 0;
// 2026-11-09 巡检档·常驻口让行：读 machine.json residentPorts（客户机 boot 常驻集），命中端口的实例不杀——
//   保住温启动与登录新鲜度；panel 对一切端口本就按需 ensure（探活→DOWN 才拉），杀掉也不致失败，只是下次现拉。
//   无 machine.json / 无 residentPorts = 行为不变（全清）；CHROME_GC_FORCE=1 连常驻一起清。
const sparePorts = new Set();
let __exPorts, __exProfiles; // 回执豁免集合（CHROME_GC_FORCE=1 分支不赋值=undefined=零豁免，spec §3.1 A）
if (process.env.CHROME_GC_FORCE !== '1') {
  try {
    const mj = JSON.parse(fs.readFileSync(path.join(ROOT, 'runner', 'machine.json'), 'utf8'));
    for (const p of mj.residentPorts || []) if (Number.isInteger(+p)) sparePorts.add(+p);
  } catch { /* 无档案=不豁免 */ }
  // 2026-11-10 作者令「七猫口只要跑通就保留进程与页面、永不被杀」：七猫口无条件让行（9230 A/9270 B/9310 C/9350 D）——
  //   不依赖 machine.json residentPorts（防档案被重生成/缺该键时「无档案=全清」把七猫口一起杀=页面定格丢失）；
  //   CHROME_GC_FORCE=1 全清逃生位照旧覆盖本豁免（与常驻口同语义）。
  for (const p of [9230, 9270, 9310, 9350]) sparePorts.add(p);
  // 2026-11-10 作者令「改」：L5 ttclip 口 **9231 无条件让行**——实证 ChromeGC 每小时 :53 杀它（平台组合探针被杀半程
  //   exit13/WS_CLOSED、9231 随即 DOWN；L5 长批生成中掉口=下载段 ECONNREFUSED 崩）。同七猫口语义；
  //   CHROME_GC_FORCE=1 全清逃生位照旧覆盖本豁免。
  sparePorts.add(9231);
  // 2026-11-10 作者令「可以」：再豁免 **9226（L5 创量上传口）与 9225（L4 创量主口）**——同为长段在用口（xyj 实测
  //   residentPorts=空=全裸奔），撞 :53 巡检 → L5 上传段整段失败 / L4 长批中断；与 9231/七猫口同语义，
  //   CHROME_GC_FORCE=1 照旧覆盖。⚠️ 内存面：每机多保活 2 个创量实例（数百 MB），吃紧可用 FORCE/回退此行。
  sparePorts.add(9225); sparePorts.add(9226);
  // 2026-11-14 作者令根治：再豁免 **9286（一类 A 巨量口 = SCQL 建议素材清理专用口）**——海燕机实锤：9286 01:52 拉起供
  //   s7-autoclean 跑真删，02:00 整点 ChromeGC 不在豁免名单被杀 → CDP 断连、跑手挂死无终态。9286 非常驻（按需口），
  //   平时 DOWN=正常；豁免只影响「它开着时别被巡检顺手杀」，不改变按需拉起语义。⚠️ scql.html 缺省口=9288（L2 第二巨量口），
  //   9287/9288 属 L2 体系不入本豁免（L2 冻结后基本不开）；若作者在 9288 上跑 scql，同理会撞闸 → 届时再按令补。
  sparePorts.add(9286);
  // 2026-11-14 作者令「客户机scql固定对应这个端口，scql开启即9224拉起执行」：再豁免 **9224（三客户机 SCQL
  //   清理专用口，原二类巨量口改任）**——与 9286 同语义（两道闸之二；跑手侧闸=上方 runnerRe 已含 s7-autoclean）：
  //   开着时别被整点巡检顺手杀，不改按需拉起语义；CHROME_GC_FORCE=1 照旧覆盖。非客户机 9224=二类口基本常 DOWN，豁免惰性无感。
  sparePorts.add(9224);

  // ── 2026-11-19 作者令「测试登录成功→自动加入有头常驻保活」（spec §3.1 A）：回执豁免 ──
  //   读 panel 落盘的测试登录回执 → 纯函数算豁免 port/profile 双集合 → 下方逐进程比对；
  //   回执文件缺失=空集零 warning（行为回旧）；解析/结构失败=必打 warning 禁静默（一条坏收据不得静默废掉整个修复）；
  //   pid 死/复用的回执不豁免（防端口复用误豁免）；CHROME_GC_FORCE=1 在本分支外=照旧全清。
  const { receipts: rcpts, warnings: rcWarnings } = readReceipts([
    path.join(ROOT, 'runner', 'tmp', 'accset-session-receipts-v1.json'),
    path.join(ROOT, 'runner', 'tmp', 'verified-login-sessions.json'),
  ]);
  for (const w of rcWarnings) console.log(w);
  // 进程表（本文件后半段逐行解析的同一份 out；先归一成 {pid,cmd} 供纯函数消费）
  const procs = [];
  for (const line of out.split(/\r?\n/)) {
    const i = line.lastIndexOf(',');
    if (i < 0) continue;
    const cmd = line.slice(0, i), pid = line.slice(i + 1).trim();
    if (!/^\d+$/.test(pid)) continue;
    procs.push({ pid: +pid, cmd });
  }
  const { exemptPorts: exPorts, exemptProfiles: exProfiles, matched: exMatched } = exemptPorts(rcpts, procs);
  if (exMatched.length) {
    const uniq = [...new Set(exMatched.map(m => `${m.plat}@${m.port}`))];
    console.log(`[chrome-gc] 豁免测试会话口 ${uniq.length} 个: ${uniq.join(' ')}`);
  }
  __exPorts = exPorts; __exProfiles = exProfiles; // 下方循环消费
}
for (const line of out.split(/\r?\n/)) {
  const i = line.lastIndexOf(',');
  if (i < 0) continue;
  const cmd = line.slice(0, i), pid = line.slice(i + 1).trim();
  if (!/^\d+$/.test(pid)) continue;
  seen++;
  if (!cmd.toLowerCase().includes(norm)) continue; // 只清自家 profile 的
  if (/panel-view/i.test(cmd)) continue; // 2026-11-09 豁免客户视图工作窗（.panel-view-profile/.panel-view-l4-profile）——GC 曾误杀徐丹妮机 jz1/l4 两窗口致「网页卡死」后消失
  if (sparePorts.size && [...sparePorts].some(p => cmd.includes(`--remote-debugging-port=${p}`))) continue; // 常驻口让行
  if (__exPorts && __exPorts.size && [...__exPorts].some(p => cmd.includes(`--remote-debugging-port=${p}`))) continue; // 测试登录回执口让行（主进程）
  if (__exProfiles && __exProfiles.size && [...__exProfiles].some(p => cmd.includes(p))) continue; // 回执 profile 子进程（renderer/gpu 无 port 标志）让行
  try { process.kill(+pid); killed++; } catch { /* 已退/无权限：跳过 */ }
}
console.log(`[chrome-gc] repo=${norm} chrome=${seen} killed=${killed}`);
