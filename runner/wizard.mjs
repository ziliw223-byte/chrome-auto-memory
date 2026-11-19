#!/usr/bin/env node
// runner/wizard.mjs — 整机服务包·客户配置向导（双击包根 setup.bat 进入；2026-11-09）
// 顺序引导：①机器档案 ②业务参数（探针/问答）③凭据与商品表放置指引 ④齐套体检+启动。
// 只做引导与派生调用（spawn 既有 setup-machine/setup-params，不复制逻辑）；
// 凭据红线：只查存在/打印放置指引，绝不读内容、不代填。--dry：子调用全带 --dry 零写入（自测用）。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DRY = process.argv.includes('--dry');

// 提问器：TTY 走 readline（spawn 子进程前必须关掉让出 stdin）；管道预读全量行队列（readline 会丢行）
let rl = null;
let queue = [];
if (!process.stdin.isTTY) {
  const buf = await new Promise(res => { let s = ''; process.stdin.on('data', d => s += d); process.stdin.on('end', () => res(s)); });
  queue = buf.split(/\r?\n/);
}
const ask = async (q) => {
  if (!process.stdin.isTTY) return (queue.shift() ?? '').trim();
  rl ??= readline.createInterface({ input: process.stdin, output: process.stdout });
  return (await rl.question(q)).trim();
};
const runScript = (file, args) => new Promise((res) => {
  if (rl) { rl.close(); rl = null; } // 让子进程独占 stdin（TTY 交互问答才不丢键）
  const ch = spawn(process.execPath, [path.join(HERE, file), ...args], { cwd: ROOT, stdio: 'inherit' });
  ch.on('close', (code) => res(code ?? 0));
  ch.on('error', () => res(-1));
});

console.log('══════════════════════════════════════════');
console.log('  整机服务包 · 配置向导');
console.log('══════════════════════════════════════════');
console.log('任何时刻 Ctrl+C 可退出，已填内容自动保存、重跑本向导续填。');
console.log('提示：要注册开机自启（管理员功能），请右键 setup.bat →「以管理员身份运行」。\n');

// ── ① 机器档案 ──
console.log('【1/4 机器档案】');
const MF = path.join(ROOT, 'machine.json');
let needMachine = !fs.existsSync(MF);
if (!needMachine) {
  try {
    const m = JSON.parse(fs.readFileSync(MF, 'utf8'));
    console.log(`已有档案：accounts=${(m.accounts || []).join(',')} pages=${(m.pages || ['jz1']).join(',')} bind=${m.panelBind || '127.0.0.1'}`);
  } catch { console.log('已有 machine.json（读取失败，可重设）'); }
  needMachine = (await ask('回车=沿用，输入 r 重设：')).toLowerCase() === 'r';
  if (!needMachine) console.log('✅ 沿用现有档案\n');
}
if (needMachine) {
  const customer = await ask('客户名（本机服务的客户，只做标识可后改，回车跳过）：');
  const accs = (await ask('服务账号（A/B/C，多选连写如 AB）[A]：')).toUpperCase() || 'A';
  const pages = await ask('工作页面（jz1/l4/都）[jz1,l4]：') || 'jz1,l4';
  const bind = await ask('面板绑定 1=仅本机 2=局域网可访问 [1]：') === '2' ? '0.0.0.0' : '127.0.0.1';
  const code = await runScript('setup-machine.mjs', [
    '--accounts', accs.split('').join(','),
    '--pages', pages === '都' ? 'jz1,l4' : pages,
    '--bind', bind,
    ...(customer ? ['--customer', customer] : []),
    ...(DRY ? ['--dry'] : []),
  ]);
  console.log(code === 0 ? '✅ 机器档案完成\n' : '⚠️ 机器档案未完成（上方有报错），可重跑向导\n');
}

// ── ② 业务参数 ──
console.log('【2/4 业务参数】（平台后台的模板/资产名与 ID，向导逐项带你填）');
console.log('  1=探针选型（推荐：平台后台已登录时，自动列候选你来挑）');
console.log('  2=逐项问答（每项提示去哪拿+示例）');
console.log('  3=跳过（回头再填）');
const way = await ask('选择 [1]：') || '1';
if (way === '1') {
  for (;;) {
    const plat = await ask('平台名（点众/七猫/知乎/番茄/边锋/九州；回车结束）：');
    if (!plat) break;
    await runScript('setup-params.mjs', ['--probe', plat, ...(DRY ? ['--dry'] : [])]);
    console.log('');
  }
} else if (way === '2') {
  await runScript('setup-params.mjs', ['--fill', ...(DRY ? ['--dry'] : [])]);
}

// ── ③ 凭据与商品表放置指引（红线：只指引，不代填）──
console.log('【3/4 凭据与商品表】请手工放置以下文件（向导绝不代填密码）：');
console.log('  · 凭据：各平台登录凭据 config-*.json → 放进 runner\\（清单见 runner\\configs.example\\README.md）');
console.log('  · 商品表：runner\\assets\\manju-lib-<账号>.tsv（按你服务的账号 A/B/C 各放一份）');
await ask('放好后回车继续：');

// ── ④ 体检 + 启动 ──
console.log('【4/4 齐套体检】');
const code = await runScript('setup-params.mjs', ['--check']);
console.log('');
const start = await ask('现在启动服务？(Y/n) [Y]：');
if ((start || 'Y').toLowerCase() !== 'n') {
  if (process.platform === 'win32') {
    await new Promise((res) => {
      const ch = spawn('schtasks', ['/run', '/tn', 'JZBoot'], { stdio: 'inherit' });
      ch.on('close', res); ch.on('error', res);
    });
  }
  console.log('✅ 服务已启动');
}
console.log('\n工作台地址：http://127.0.0.1:19223/jz1.html（L1） / http://127.0.0.1:19223/l4.html（L4）');
console.log('开机自启已注册（若以管理员运行过向导）——以后开机自动运行，本向导随时可重跑。');
if (rl) rl.close();
