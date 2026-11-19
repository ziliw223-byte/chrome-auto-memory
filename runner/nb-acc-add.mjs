#!/usr/bin/env node
// runner/nb-acc-add.mjs —— NB 监测「加账号」一条命令（2026-11-06 作者令「做成流程化的，以后还要多次加账户，下次更快」）
//
// 用法（在 Mac 真源仓库根执行；**跑手只在执行机跑**，本脚本只做「读写配置 + ssh/scp 编排」，绝不本地跑跑手）：
//   node runner/nb-acc-add.mjs "<账户昵称>" <aadvid>              # A 侧（电脑D · runner/nb-accounts.json）
//   node runner/nb-acc-add.mjs "<账户昵称>" <aadvid> --side b     # B 侧（机器1 · runner/nb-accounts-b.json）
//   node runner/nb-acc-add.mjs --list [--side a|b]                # 只看当前账户清单（零动作）
//   node runner/nb-acc-add.mjs --selftest [--side a|b]            # 写入逻辑零风险自检（只碰副本，不联网）
//   node runner/nb-acc-add.mjs --sync-only [--side a|b]           # 只做三端 md5 核对（零写入，同步铁律收尾）
//
// 七步流水（与 docs/NB-ACCOUNTS-SOP.md 同源；任一步 FAIL 即停，禁换路硬救）：
//   ① 参数校验（昵称非空无单引号；aadvid 16~19 位数字）
//   ② 幂等/冲突闸：同 nick+advid → 零动作退出(10)；同 nick 或同 advid 但值不同 → exit 11 停问禁覆盖
//   ③ 执行机零写入预检：nb-acc-check.mjs --add（走跑手本体，API 解析 + 巨量腿双验）
//   ④ 写 Mac 真源配置（外科插行，保留「一行一记录」格式；原子改写 + 回读硬校验）
//   ⑤ scp 推两台执行机（显式目标路径，绝不平铺）
//   ⑥ 三端 sync-manifest md5 按路径比对：**本次新增不一致必须 0**；改前既有漂移单列不背锅
//   ⑦ 等跑手热加载日志 ≤120s → 打印 3 行终态回执
//
// exit：0=成功 ／ 1=流程 FAIL ／ 2=用法错 ／ 10=已存在（幂等） ／ 11=冲突（禁覆盖）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SSH_KEY = path.join(process.env.HOME || '', '.ssh', 'wsl_runner_ed25519');

// 侧别 → 配置文件 / 执行机 / 远端 node（真源：docs/NB-ACCOUNTS-SOP.md §0）
const SIDES = {
  a: { cfg: 'runner/nb-accounts.json',   host: 'zilong@100.100.254.125', rnode: '/home/zilong/.local/node25/bin/node', label: 'A侧·电脑D' },
  b: { cfg: 'runner/nb-accounts-b.json', host: 'lenovo@100.124.192.63',  rnode: '/home/lenovo/.local/node25/bin/node', label: 'B侧·机器1' },
};
const ALL_MACHINES = [SIDES.a, SIDES.b];
const LIVE_LOG = 'logs/cl-nb-api-watch.log';   // 跑手现行日志（boot-services/启动命令均重定向到此）

const HELP = `用法:
  node runner/nb-acc-add.mjs "<账户昵称>" <aadvid> [--side a|b]   加账号（默认 A 侧）
  node runner/nb-acc-add.mjs --list [--side a|b]                  只看清单（零动作）
  node runner/nb-acc-add.mjs --selftest [--side a|b]              写入逻辑零风险自检（只碰副本，不联网）
  node runner/nb-acc-add.mjs --sync-only [--side a|b]             只做三端 md5 核对（零写入，同步铁律收尾用）
选项:
  --side a|b     a=A侧电脑D nb-accounts.json（缺省）／ b=B侧机器1 nb-accounts-b.json
  --no-precheck  跳过执行机预检（仅应急；新增账户不建议）
  --no-sync      跳过三端 md5 核对（仅应急）
  -h, --help     本帮助`;

// ── 写配置（外科插行，保留「一行一记录」格式；原子改写 + 回读硬校验）──────────
// 抛异常 = 一个字节都不落盘（先 JSON.parse(out) 再 rename），真源永不半残。
function addRecord(cfgAbs, nick, advid) {
  const txt = fs.readFileSync(cfgAbs, 'utf8');
  const j0 = JSON.parse(txt);
  if (!j0 || !Array.isArray(j0.accounts)) throw new Error('"accounts" 不是数组，拒改');
  const k = txt.indexOf('"accounts"');
  if (k < 0) throw new Error('配置缺 "accounts" 键');
  const i = txt.indexOf('[', k);
  if (i < 0) throw new Error('"accounts" 不是数组');
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let p = i; p < txt.length; p++) {
    const c = txt[p];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = p; break; } }
  }
  if (end < 0) throw new Error('"accounts" 数组未闭合');
  const inner = txt.slice(i + 1, end);
  const rec = `{ "nick": ${JSON.stringify(nick)}, "advid": ${JSON.stringify(advid)}, "enabled": true }`;
  const body = inner.replace(/\s*$/, '');
  const inserted = body.trim() ? `${body},\n    ${rec}\n  ` : `\n    ${rec}\n  `;
  const out = txt.slice(0, i + 1) + inserted + txt.slice(end);
  const j2 = JSON.parse(out);            // 回读硬校验
  const tmp = cfgAbs + '.nbadd.tmp';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, cfgAbs);
  return { count: j2.accounts.length, text: out };
}

// ── 小工具 ────────────────────────────────────────────────────────────────────
const log = m => console.log(m);
const step = m => console.log('\n' + m);
const ok = m => console.log('  ✅ ' + m);
const bad = m => console.log('  ❌ ' + m);
const warn = m => console.log('  ⚠️ ' + m);
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: ROOT, ...opts });
  if (r.error) return { code: -1, out: String(r.error.message) };
  return { code: r.status == null ? -1 : r.status, out: (r.stdout || '') + (r.stderr || '') };
}
const ssh = (host, remote, opts = {}) =>
  run('ssh', ['-i', SSH_KEY, '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=20', host, remote], opts);
const scpTo = (file, host, dest) => run('scp', ['-i', SSH_KEY, file, `${host}:${dest}`], { timeout: 60000 });

// ── 参数 ──────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
let side = 'a', nick = '', advid = '', list = false, noPre = false, noSync = false, selftest = false, syncOnly = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--side') side = argv[++i] || '';
  else if (a === '--list') list = true;
  else if (a === '--selftest') selftest = true;
  else if (a === '--sync-only') syncOnly = true;
  else if (a === '--no-precheck') noPre = true;
  else if (a === '--no-sync') noSync = true;
  else if (a === '-h' || a === '--help') { log(HELP); process.exit(0); }
  else if (!nick) nick = a;
  else if (!advid) advid = a;
  else { bad(`多余参数：${a}`); log(HELP); process.exit(2); }
}
const S = SIDES[side];
if (!S) { bad(`--side 只认 a | b（收到 "${side}"）`); process.exit(2); }
const CFG_ABS = path.join(ROOT, S.cfg);

// ── ① 参数校验 ────────────────────────────────────────────────────────────────
if (list) {
  step(`① 当前清单 · ${S.label} · ${S.cfg}`);
  const j = JSON.parse(fs.readFileSync(CFG_ABS, 'utf8'));
  log(`配置 ${S.cfg} · 阈值 ${j.threshold} 元 · 前缀 ${j.prefix} · 账户 ${j.accounts.length} 个`);
  j.accounts.forEach(a => log(`  ${a.enabled === false ? '⏸' : '✅'} ${a.nick}  advid=${a.advid}`));
  process.exit(0);
}
if (selftest) {
  // 零风险自检：只在副本上跑写入逻辑（不碰真源、不联网、不动执行机）
  step(`① 自检 · ${S.label} · 写入逻辑演练（副本）`);
  const src = fs.readFileSync(CFG_ABS, 'utf8');
  const tmp = path.join(os.tmpdir(), `nb-acc-add-selftest-${process.pid}.json`);
  let failed = 0;
  try {
    fs.writeFileSync(tmp, src);
    const before = JSON.parse(src).accounts.length;
    const r = addRecord(tmp, '自检账户-TEST', '1234567890123456');
    const after = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    const line = after.accounts.find(a => a.nick === '自检账户-TEST');
    const oneLine = r.text.split('\n').filter(l => l.includes('自检账户-TEST'));
    const checks = [
      ['账户数 +1', r.count === before + 1 && after.accounts.length === before + 1],
      ['新记录命中且 enabled=true', !!line && line.enabled === true && String(line.advid) === '1234567890123456'],
      ['原账户一个不少', JSON.parse(src).accounts.every(a => after.accounts.some(b => b.nick === a.nick && String(b.advid) === String(a.advid)))],
      ['保留「一行一记录」格式', oneLine.length === 1 && /^\s*\{ "nick": ".+", "advid": "\d+", "enabled": true \},?$/.test(oneLine[0])],
      ['真源字节未变', fs.readFileSync(CFG_ABS, 'utf8') === src],
      ['无残留临时文件', !fs.existsSync(CFG_ABS + '.nbadd.tmp')],
    ];
    for (const [name, pass] of checks) { pass ? ok(name) : (bad(name), failed++); }
  } catch (e) {
    bad(`自检异常：${e.message}`); failed++;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 已清理/不存在 */ }
  }
  log(failed ? `\n❌ 自检 FAIL ${failed} 项\n` : `\n✅ 自检全部 PASS（写入逻辑可安全用于真源）\n`);
  process.exit(failed ? 1 : 0);
}
if (syncOnly) {
  // 三端 md5 核对（零写入、不碰配置、不联网执行机跑手）——「三端同步铁律」收尾用
  step(`三端 sync-manifest md5 核对（零写入）· ${S.cfg}`);
  const snap = snapshot('核对');
  const bads = mismatchSet(snap);
  const managed = snap.local.size;
  if (!bads.length) {
    ok(`受管 ${managed} 条 · 三端不一致 0 条`);
    log(`\n✅ 三端核对：受管 ${managed} 条，不一致 0 条\n`);
    process.exit(0);
  }
  warn(`受管 ${managed} 条 · 不一致 ${bads.length} 条：\n      ${bads.join('\n      ')}`);
  log(`\n⚠️ 三端核对未归零 → 凭据类差异禁单向覆盖，须作者裁决方向；其余差异按 skill three-device-sync 处理\n`);
  process.exit(1);
}
step(`① 参数校验 · ${S.label} · ${S.cfg}`);
if (!nick || !advid) { bad('缺参数。' + HELP); process.exit(2); }
if (!fs.existsSync(CFG_ABS)) { bad(`配置不存在：${S.cfg}`); process.exit(2); }
if (nick.includes("'")) { bad('昵称含单引号，无法安全传给 ssh → 停问作者'); process.exit(2); }
if (!nick.trim()) { bad('昵称不能为空'); process.exit(2); }
if (!/^\d{16,19}$/.test(advid)) { bad(`aadvid 须为 16~19 位数字（现有账户均为 16 位），收到 "${advid}" → 停问作者`); process.exit(2); }
ok(`昵称=${nick} · advid=${advid}（${advid.length} 位）`);

// ── ② 幂等 / 冲突闸（本地真源，零网络）───────────────────────────────────────
step('② 幂等 / 冲突闸');
const gate = run(process.execPath, ['-e', `
const fs=require('fs');
const j=JSON.parse(fs.readFileSync(process.env.CFG,'utf8'));
const list=Array.isArray(j.accounts)?j.accounts:[];
if(list.some(a=>a.nick===process.env.NICK && String(a.advid)===process.env.ADVID)){console.log('EXISTS');process.exit(10);}
const cn=list.find(a=>a.nick===process.env.NICK);
if(cn){console.error('冲突：昵称已存在但 advid 不同（现有 '+cn.advid+' ≠ 传入 '+process.env.ADVID+'）→ 禁覆盖，停问作者');process.exit(11);}
const ca=list.find(a=>String(a.advid)===process.env.ADVID);
if(ca){console.error('冲突：advid 已存在但昵称不同（现有 '+ca.nick+' ≠ 传入 '+process.env.NICK+'）→ 禁覆盖，停问作者');process.exit(11);}
console.log('候选 OK：现 '+list.length+' 个账户，可新增');
`], { env: { ...process.env, CFG: CFG_ABS, NICK: nick, ADVID: advid } });
if (gate.code === 10) { ok('已存在（同 nick+advid）→ 零动作退出'); process.exit(10); }
if (gate.code !== 0) { bad(gate.out.trim()); process.exit(gate.code); }
ok(gate.out.trim());

// ── 快照（改前三端 md5，用于把「既有漂移」与「本次改动」分开）───────────────
function parseManifest(out) {
  const m = new Map();
  for (const line of out.split('\n')) {
    const t = line.trim();
    const sp = t.indexOf(' ');
    if (sp > 0) m.set(t.slice(sp + 1), t.slice(0, sp));
  }
  return m;
}
function snapshot(tag) {
  if (noSync) return null;
  const local = run('bash', ['runner/sync-manifest.sh'], { timeout: 90000 });
  const rem = {};
  for (const m of ALL_MACHINES) {
    const r = ssh(m.host, 'cd ~/chrome-auto-memory && bash runner/sync-manifest.sh', { timeout: 90000 });
    rem[m.host] = r.code === 0 ? parseManifest(r.out) : null;
    if (!rem[m.host]) warn(`${tag} ${m.host} 清单拉取失败（exit=${r.code}）：${r.out.trim().slice(0, 200)}`);
  }
  return { local: parseManifest(local.out), rem };
}
function diffMaps(a, b) {
  if (!a || !b) return ['(清单缺失)'];
  const out = [];
  for (const [p, h] of a) { if (!b.has(p)) out.push(`缺 ${p}`); else if (b.get(p) !== h) out.push(`异 ${p}`); }
  for (const p of b.keys()) if (!a.has(p)) out.push(`多 ${p}`);
  return out;
}
function mismatchSet(snap) {
  const all = new Map();
  const add = (who, map) => { if (!map) return; for (const [p, h] of map) { if (!all.has(p)) all.set(p, {}); all.get(p)[who] = h; } };
  add('mac', snap.local);
  for (const m of ALL_MACHINES) add(m.host.split('@')[0], snap.rem[m.host]);
  const bads = [];
  for (const [p, hs] of all) {
    const vals = Object.values(hs);
    if (new Set(vals).size > 1) {
      const miss = ALL_MACHINES.length + 1 - Object.keys(hs).length;
      bads.push(`${p}（${Object.keys(hs).join('/')}）${miss > 0 ? ` 缺 ${miss} 端` : ''}`);
    }
  }
  return bads;
}
const preSnap = snapshot('改前');

// ── ③ 执行机零写入预检（走跑手本体 nb-acc-check --add）───────────────────────
if (noPre) {
  step('③ 执行机预检 · 跳过（--no-precheck）');
  warn('跳过预检＝配置可能带病写入，仅应急用');
} else {
  step(`③ 执行机零写入预检 · ${S.label}（nb-acc-check --add：API 解析 + 巨量腿，约 1~3 分钟）`);
  const preCmd = `cd ~/chrome-auto-memory && CL_NB_ACCOUNTS=${shq(S.cfg)} ${S.rnode} runner/nb-acc-check.mjs --add ${shq(nick)} ${shq(advid)}`;
  const pre = ssh(S.host, preCmd, { timeout: 420000 });
  log(pre.out.trimEnd().split('\n').map(l => '    ' + l).join('\n'));
  if (pre.code !== 0) {
    bad(`预检 FAIL（exit=${pre.code}）→ 配置未改动，停问作者（处置见 docs/NB-ACCOUNTS-SOP.md §7）`);
    process.exit(1);
  }
  ok('预检 PASS（API 解析 + 巨量腿）');
}

// ── ④ 写 Mac 真源（外科插行，保留一行一记录格式）────────────────────────────
step(`④ 写 Mac 真源 · ${S.cfg}`);
let nWritten = 0;
try {
  const r = addRecord(CFG_ABS, nick, advid);
  nWritten = r.count;
  ok(`写入完成：${nWritten} 个账户`);
} catch (e) {
  bad(`写入失败（配置未改动）：${e.message}`);
  process.exit(1);
}
const after = JSON.parse(fs.readFileSync(CFG_ABS, 'utf8'));
const enabledCount = after.accounts.filter(a => a.enabled !== false).length;

// ── ⑤ scp 推两台执行机（显式目标路径，绝不平铺）─────────────────────────────
step('⑤ scp 推两台执行机');
for (const m of ALL_MACHINES) {
  const r = scpTo(CFG_ABS, m.host, `~/chrome-auto-memory/${S.cfg}`);
  if (r.code !== 0) { bad(`${m.host} 推送失败（exit=${r.code}）：${r.out.trim().slice(0, 300)}`); process.exit(1); }
  ok(`${m.host} ← ${S.cfg}`);
}

// ── ⑥ 三端 md5 核对（本次新增不一致必须 0；既有漂移单列）─────────────────────
step('⑥ 三端 sync-manifest md5 核对');
let preBad = [], postBad = [], managed = 0;
if (noSync) {
  warn('跳过三端核对（--no-sync）→ 未完成同步铁律，禁据此收工');
} else {
  const postSnap = snapshot('改后');
  preBad = mismatchSet(preSnap);
  postBad = mismatchSet(postSnap);
  managed = postSnap.local.size;
  const newBad = postBad.filter(x => !preBad.includes(x));
  ok(`受管 ${managed} 条 · 改前既有漂移 ${preBad.length} 条 · 改后 ${postBad.length} 条 · 本次新增不一致 ${newBad.length} 条`);
  if (preBad.length) warn(`既有漂移（改前已存在，非本次改动，禁单向覆盖，需作者裁决）：\n      ${preBad.join('\n      ')}`);
  if (newBad.length) { bad(`本次新增不一致（同步未完成）：\n      ${newBad.join('\n      ')}`); process.exit(1); }
}

// ── ⑦ 热加载生效确认 + 终态回执 ──────────────────────────────────────────────
step('⑦ 等跑手热加载（≤120s，跑手每轮读 mtime 免重启）');
const alive = ssh(S.host, 'pgrep -f "[c]l-nb-api-watch" >/dev/null && echo yes || echo no', { timeout: 30000 });
let hotLine = '', roundLine = '';
if (alive.out.trim() !== 'yes') {
  warn(`跑手进程未运行 → 配置已就位，下次启动即生效。启动命令：`);
  log(`      ssh -i ${SSH_KEY} ${S.host} 'setsid bash -c "cd ~/chrome-auto-memory && exec env DISPLAY=:0 ${S.rnode} runner/cl-nb-api-watch.mjs >> ${LIVE_LOG} 2>&1" < /dev/null > /dev/null 2>&1 &'`);
} else {
  // 跑手日志有两个可能路径（现行进程 logs/…；boot-services 开机自启 ~/nb-api-watch.log）→ 自动取 mtime 最新者
  const lg = ssh(S.host, 'cd ~/chrome-auto-memory && for f in logs/cl-nb-api-watch.log ~/nb-api-watch.log; do [ -f "$f" ] && echo "$(stat -c %Y "$f") $f"; done | sort -rn | head -1 | cut -d" " -f2-', { timeout: 30000 });
  const liveLog = (lg.out.trim().split('\n').pop() || '').trim() || LIVE_LOG;
  for (let t = 0; t < 24 && !hotLine; t++) {
    const r = ssh(S.host, `cd ~/chrome-auto-memory && grep -F ${shq(nick)} ${liveLog} 2>/dev/null | grep -F 热加载生效 | head -1`, { timeout: 30000 });
    if (r.out.trim()) { hotLine = r.out.trim(); break; }
    run('sleep', ['5']);
  }
  if (hotLine) {
    ok(`热加载已生效：${hotLine.replace(/^\[[^\]]+\]\s*/, '').slice(0, 200)}`);
    // 取热加载之后的最新一轮台账行 = 终态第 3 行
    const ln = ssh(S.host, `cd ~/chrome-auto-memory && grep -n -F ${shq(nick)} ${liveLog} | grep 热加载生效 | head -1 | cut -d: -f1`, { timeout: 30000 });
    const n = parseInt(ln.out.trim(), 10);
    // 等一条「热加载之后 ∧ 账户数已是新值」的轮台账：空账户巨量腿会把单轮拖到 ~2min，
    // 原 4×8s 窗口拿不到 → 回执第 3 行留空（2026-11-06 实测），改 10×10s 并按账户数钉死。
    const want = `账户 ${enabledCount} 个`;
    for (let t = 0; t < 10 && !roundLine; t++) {
      const r = Number.isFinite(n)
        ? ssh(S.host, `cd ~/chrome-auto-memory && tail -n +${n + 1} ${liveLog} | grep -F "[轮#" | grep -F ${shq(want)} | tail -1`, { timeout: 30000 })
        : { out: '' };
      if (r.out.trim()) { roundLine = r.out.trim(); break; }
      run('sleep', ['10']);
    }
    if (!roundLine) warn('热加载后暂未见新轮日志（空账户巨量腿可能把单轮拖到 ~2min）→ 稍后自行 grep 日志补第 3 行');
  } else {
    warn('120s 内未见热加载日志 → 跑手可能卡住/挂了，按 SOP §4 两步重启后复核');
    const t = ssh(S.host, `cd ~/chrome-auto-memory && tail -3 ${LIVE_LOG}`, { timeout: 30000 });
    log(t.out.trimEnd().split('\n').map(l => '      ' + l).join('\n'));
  }
}

// ── 终态回执（固定 3 行，SOP §5）──────────────────────────────────────────────
log('');
log('──────── 终态回执 ────────');
log(`已加：${nick}（advid ${advid}）→ ${S.cfg} 现 ${enabledCount} 个启用账户（共 ${after.accounts.length}）`);
log(`自检：API 解析 + 巨量腿 ${noPre ? '跳过(--no-precheck)' : 'PASS'} · 三端核对 受管 ${managed} 条 本次不一致 ${postBad.length && !noSync ? postBad.filter(x => !preBad.includes(x)).length : 0} 条${preBad.length ? `（既有漂移 ${preBad.length} 条待裁决）` : ''} · 热加载${hotLine ? '已生效' : alive.out.trim() === 'yes' ? '未见日志(见上⚠️)' : '待跑手启动'}`);
log(`跑手：${roundLine ? roundLine.replace(/^\[[^\]]+\]\s*/, '') : '(热加载后新轮日志待补)'}`);
process.exit(0);
