#!/usr/bin/env node
// runner/l6-run.mjs —— 第六阶段一键跑批（纯脚本：不依赖面板、不依赖网页、不依赖 agent；2026-11-07 作者令「纯脚本，不依靠你」）
//
// 用法:
//   node runner/l6-run.mjs <素材目录> [选项]
// 选项:
//   --date M.D|YYYY-MM-DD   目标日期（缺省=今天；日期目录名=**不补零** M.D，如 11.7）
//   --special <名>          上传顶层（缺省 品精组）
//   --group <名>            上传组层（缺省 精测C组（子龙+自立））
//   --cate <名|id>          建组分类（缺省 品精组 → 2597）
//   --del-local             两步全绿后删本地源（逐本按精确路径删，禁通配）
//   --dry                   干跑（零平台写入、零仓库写入，只看流程/耗时）
//   --timeout <分钟>        单步超时（缺省 20）
//   --yes                   跳过确认直接跑（非交互场景必带）
//
// 2026-11-14 作者裁决①②④：--skip-upload 已删除 —— 每单元跑前由平台探针自动裁决（组已建→标完成、图全在库→跳传）；
//   结果仓库(shelf)不再预过滤（组是否已建以平台探针为唯一裁决）。
//
// 流程: 扫单元(含 jpg 的最深层目录) → 解析日期目录ID → 解析分类 → 打印清单等确认
//       → 起 runner/l6-orch.mjs（与面板同一条编排，同一把锁、同一份状态/结果仓库）
// 退出码: 与编排一致 —— 0 成功 / 2 前置·端口·锁 / 3 登录 / 4 参数·日期目录·核验 / 其余=子跑手原码
// 纪律: 非0 即停（禁改参重跑），原文呈现「退出码+末段输出」；凭据不碰。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import { ensurePort, ensureSession } from './l6-ensure9251.mjs';   // Ask2（2026-11-09）：9251 自行拉起+会话保活（与面板同一 helper）

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const NODE = (() => {
  const c = [process.env.L6_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
  return c.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;
})();

// ── 参数 ──
const argv = process.argv.slice(2);
const SRC = (argv.find(a => !a.startsWith('--')) || '').trim();
const opt = (name, def = null) => { const i = argv.indexOf(name); return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def; };
const flag = name => argv.includes(name);
if (!SRC) {
  console.error('用法: node runner/l6-run.mjs <素材目录> [--date 11.7] [--only 关键词] [--special 品精组] [--group 精测C组（子龙+自立）] [--cate 品精组] [--del-local] [--dry] [--timeout 20] [--force] [--yes]');
  process.exit(4);
}
const now = new Date();
const DRY = flag('--dry');
const DEL_LOCAL = flag('--del-local');
const YES = flag('--yes');
const TIMEOUT = Math.max(5, Math.min(120, +(opt('--timeout', '20'))));
const SPECIAL = opt('--special', '品精组');
const GROUP = opt('--group', '精测C组（子龙+自立）');
const DATE_ISO = (() => {
  const d = opt('--date', null);
  if (!d) return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(d);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\.(\d{1,2})$/.exec(d);
  if (m) return `${now.getFullYear()}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  console.error(`日期格式不对: ${d}（用 11.7 或 2026-11-07）`); process.exit(4);
})();
const DATE_DIR = (() => { const [, y, m, d] = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(DATE_ISO); return `${+m}.${+d}`; })();   // 不补零

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtDur = ms => { if (ms == null || ms < 0) return '—'; const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; const p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`; };

// ── 子进程（只读工具；stdout 末行 JSON 或裸串） ──
function run(script, args, env = {}, timeoutMs = 60000) {
  return new Promise(resolve => {
    let out = '', err = '';
    const abs = path.isAbsolute(script) ? script : path.join(ROOT, 'runner', script);
    let p;
    try { p = spawn(NODE, [abs, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }); }
    catch (e) { return resolve({ ok: false, err: String(e.message || e) }); }
    p.stdout.on('data', b => { out += b; });
    p.stderr.on('data', b => { err += b; if (err.length > 8000) err = err.slice(-8000); });
    const tm = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeoutMs);
    p.on('error', e => { clearTimeout(tm); resolve({ ok: false, err: String(e.message || e) }); });
    p.on('close', code => {
      clearTimeout(tm);
      const last = String(out).trim().split('\n').filter(Boolean).pop() || '';
      if (code === 0) { try { resolve({ ok: true, code, out, last, ...JSON.parse(last) }); } catch { resolve({ ok: true, code, out, last }); } }
      else resolve({ ok: false, code, out, last, err: String(err).slice(-800) });
    });
  });
}

// ── 1) 扫单元：含 jpg 的最深层目录 = 一个单元（一本书的一套文案） ──
function scan(dir, dateISO) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { console.error(`目录不存在: ${dir}`); process.exit(4); }
  const found = [];
  const collect = (d, depth) => {
    if (depth > 8) return;
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    let jpgs = 0; const subs = [];
    for (const e of ents) { if (e.isDirectory()) subs.push(path.join(d, e.name)); else if (/\.jpg$/i.test(e.name)) jpgs++; }
    if (jpgs) found.push({ path: d, jpgs });
    for (const s of subs) collect(s, depth + 1);
  };
  collect(dir, 0);
  const leaves = found.filter(x => !found.some(y => y.path !== x.path && y.path.startsWith(x.path + path.sep)));
  return leaves.map(u => {
    const warns = [];
    let files = []; try { files = fs.readdirSync(u.path).filter(f => /\.jpg$/i.test(f)).sort(); } catch {}
    const nums = files.map(f => { const m = /^(\d+)/.exec(f); return m ? parseInt(m[1], 10) : NaN; });
    const seqOk = files.length > 0 && nums.every((n, i) => n === i + 1);
    if (!seqOk) warns.push('序号不连续');
    const bases = [...new Set(files.map(f => f.replace(/^\d+-/, '').replace(/\.jpg$/i, '')))];
    const name = bases[0] || '';
    if (bases.length > 1) warns.push(`${bases.length} 种文件名基准，取首张推导`);
    // 关键词=以「图文」为锚的区分段（图文 前两段 + 图文 + 其后），兼容 `-图文` 与 `-图文-新` 两种尾缀；
    // 纯「末三段」在 `…-X杉01-261107-图文-新` 上会截成 `261107-图文-新`（2026-11-07 实扫 10 单元暴露）
    const kwOf = n => { const p = String(n).split('-'); const i = p.lastIndexOf('图文'); return i > 0 ? p.slice(Math.max(0, i - 2)).join('-') : p.slice(-3).join('-'); };
    const kw = kwOf(name);
    const dseg = /(?:^|-)(\d{6})(?:-|$)/.exec(name)?.[1] || '';
    // 日期段不作限制（2026-11-09 作者批「时间锁删掉」）：昨天素材可传今日目录，date_seg 仅透传展示，不再告警
    let mp3 = []; try { mp3 = fs.readdirSync(u.path).filter(f => /\.mp3$/i.test(f)); } catch {}
    if (!mp3.length) warns.push('缺音频 mp3（建组必失败）');
    else if (mp3.length > 1) warns.push(`多个音频，取第一个: ${mp3[0]}`);
    if (!files.length) warns.push('无 jpg');
    return {
      key: path.relative(dir, u.path) || path.basename(dir), path: u.path,
      expect: files.length, seq_ok: seqOk, audio: mp3.length ? path.join(u.path, mp3[0]) : null,
      name, kw, date_seg: dseg, warns,
    };
  }).sort((a, b) => a.key.localeCompare(b.key, 'zh'));
}

// ── 主流程 ──
let units = scan(SRC, DATE_ISO);
const ONLY = opt('--only', null);                            // 只跑命中子串的单元（部分重跑/单测用）
if (ONLY) units = units.filter(u => u.key.includes(ONLY) || u.name.includes(ONLY) || u.kw.includes(ONLY));
if (!units.length) { console.error(ONLY ? `--only「${ONLY}」没有命中任何单元` : `目录内没有含 jpg 的子目录: ${SRC}`); process.exit(4); }
// ── 2026-11-14 裁决②：结果仓库(shelf)预过滤已删 —— 组是否已建由跑前平台探针逐单元裁决（shelf 只展示不拦）──
const FORCE = flag('--force');
const todo = units;
const noAudio = todo.filter(u => !u.audio);
if (noAudio.length) { console.error(`以下单元缺 mp3（建组必失败，先补齐）: ${noAudio.map(u => u.key).join('、')}`); process.exit(4); }
const jpgs = todo.reduce((a, u) => a + u.expect, 0);

console.log('\n════ 第六阶段 · 图文素材上传（纯脚本） ════');
console.log(`源目录   : ${SRC}`);
console.log(`单元/张数: ${todo.length} 个单元（共扫描 ${units.length}）· ${jpgs} 张 jpg`);
todo.forEach((u, i) => {
  console.log(`  ${i + 1}) ${u.key}`);
  console.log(`     ${u.expect} 张 · 音频 ${u.audio ? path.basename(u.audio) : '缺'} · KW=${u.kw}`);
  console.log(`     CL_NAME=${u.name}`);
  if (u.warns.length) u.warns.forEach(w => console.log(`     ⚠ ${w}`));
});

// ── 1.5) 端口与会话（Ask2 2026-11-09）：9251 DOWN → 自动拉起；过期 → 自动换票（仅 2/5 转人工） ──
const CL_PORT = process.env.CL_PORT || '9251';
console.log(`\n前置 · 端口 ${CL_PORT} 探活…`);
const ep = await ensurePort({ port: CL_PORT, log: m => console.log(m.replace(/^\[ensure9251\]\s*/, '  ')) });
if (!ep.ok) { console.error(`\n[退出码 2] ${ep.tail}`); process.exit(2); }
console.log(`  ✓ ${ep.launched ? '已自动拉起并就绪' : '已在运行'}`);
const es = await ensureSession({ port: CL_PORT, log: m => console.log(m.replace(/^\[ensure9251\]\s*/, '  ')) });
if (!es.ok) { console.error(`\n[退出码 ${es.code ?? 3}] ${es.tail}`); process.exit(es.code === 2 || es.code === 5 ? es.code : 3); }
console.log(`  ✓ ${es.healed ? '会话已自愈续期' : '会话新鲜'}`);

// ── 2) 解析日期目录 ID（只读；未命中=列现有子目录，禁新建） ──
process.stdout.write(`\n解析日期目录 ${SPECIAL} › ${GROUP} › ${DATE_DIR} … `);
const ids = await run('cl-getids.mjs', [DATE_DIR], { CL_PORT, CL_SPECIAL_NAME: SPECIAL, CL_GROUP_NAME: GROUP }, 60000);
const idv = String(ids.out || '').trim().split(',').map(s => parseInt(s, 10));
if (!ids.ok || idv.length !== 2 || !idv.every(Number.isFinite)) {
  console.log('失败');
  console.error(`\n[退出码 ${ids.code ?? '—'}] 日期目录「${DATE_DIR}」解析失败:\n${String(ids.err || ids.out || '').trim()}`);
  process.exit(ids.code === 3 ? 3 : 4);
}
console.log(`OK special=${idv[0]} group=${idv[1]}`);

// ── 3) 解析建组分类 ──
const cateArg = opt('--cate', '品精组');
const cateR = await run('cl-cate6.mjs', [], { CL_PORT }, 30000);
let cateId = null, cateName = '';
if (cateR.ok && Array.isArray(cateR.items)) {
  const hit = /^\d+$/.test(cateArg) ? cateR.items.find(i => String(i.id) === cateArg) : cateR.items.find(i => i.name === cateArg);
  if (hit) { cateId = hit.id; cateName = hit.name; }
  else { console.error(`\n分类「${cateArg}」不在列表中，现有: ${cateR.items.map(i => i.name).join('、')}`); process.exit(4); }
} else if (/^\d+$/.test(cateArg)) { cateId = +cateArg; cateName = '(id ' + cateId + ')'; }
else { console.error(`\n建组目录读取失败: ${String(cateR.err || '').slice(-300)}（或直接 --cate <数字id>）`); process.exit(4); }

console.log(`目标路径 : ${SPECIAL} › ${GROUP} › ${DATE_DIR}`);
console.log(`建组分类 : ${cateName}（${cateId}）`);
console.log(`模式     : 干跑=${DRY ? '开' : '关'} · 删本地源=${DEL_LOCAL ? '开' : '关'} · 强制重跑=${FORCE ? '开' : '关'} · 单步超时=${TIMEOUT}min（跑前自动平台探针：组已建标完成/图全在库跳传）`);

// ── 4) 确认 ──
if (!YES) {
  if (!process.stdin.isTTY) { console.error('\n非交互终端：请加 --yes 才能跑（防误跑）'); process.exit(4); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question('\n确认无误，开始运行第六阶段？(y/N) ')).trim().toLowerCase();
  rl.close();
  if (a !== 'y' && a !== 'yes') { console.log('已取消（未运行）'); process.exit(0); }
}

// ── 5) 起编排（与面板同一条链：同一把锁、同一份状态与结果仓库） ──
const req = {
  run_id: `l6-cli-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`,
  dir: SRC, dateDir: DATE_DIR, dateISO: DATE_ISO, special: SPECIAL, group: GROUP,
  specialId: idv[0], groupId: idv[1], cateId, cateName,
  port: CL_PORT, timeoutMin: TIMEOUT, delLocal: DEL_LOCAL,
  dry: DRY, force: FORCE, units: todo.map(u => ({ key: u.key, path: u.path, name: u.name, kw: u.kw, expect: u.expect, audio: u.audio })),
};
const reqPath = path.join(HERE, 'tmp', `l6-cli-req-${Date.now()}.json`);
fs.mkdirSync(path.dirname(reqPath), { recursive: true });
fs.writeFileSync(reqPath, JSON.stringify(req, null, 2));

console.log(`\n── 运行（批次 ${req.run_id}）──`);
const child = spawn(NODE, [path.join(HERE, 'l6-orch.mjs'), '--req', reqPath], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const kill = sig => { try { child.kill(sig); } catch {} };
process.on('SIGINT', () => { console.log('\n[收到 Ctrl+C → 转发停止信号]'); kill('SIGTERM'); });
process.on('SIGTERM', () => kill('SIGTERM'));
let buf = '';
const pump = b => {
  buf += b.toString('utf8');
  const lines = buf.split('\n'); buf = lines.pop();
  for (const l of lines) {
    if (!l.trim()) continue;
    let o; try { o = JSON.parse(l); } catch { console.log('  ' + l); continue; }
    if (o.type === 'log') console.log('  ' + String(o.data).replace(/\n/g, '\n  '));
    else if (o.type === 'error') console.error('  [错误] ' + JSON.stringify(o.data));
    else if (o.type === 'exit') console.log(`\n── 子进程退出码 ${o.data} ──`);
  }
};
child.stdout.on('data', pump);
child.stderr.on('data', pump);
const code = await new Promise(res => child.on('close', res));
try { fs.rmSync(reqPath, { force: true }); } catch {}

// ── 6) 结果摘要 ──
let st = null; try { st = JSON.parse(fs.readFileSync(path.join(HERE, 'tmp', 'l6-state.json'), 'utf8')); } catch {}
if (st) {
  console.log('\n════ 结果 ════');
  console.log(`批次 ${st.run_id} · ${st.phase}${st.error ? ` · 失败于【${st.error.stage}】exit ${st.error.code}` : ''}`);
  for (const u of st.units || []) {
    const up = u.upload ? fmtDur(Date.parse(u.upload.end || Date.now()) - Date.parse(u.upload.start)) : '—';
    const gr = u.group ? fmtDur(Date.parse(u.group.end || Date.now()) - Date.parse(u.group.start)) : '—';
    console.log(`  [${u.stage === 'done' ? '✓' : '✗'}] ${u.key}`);
    console.log(`      上传 ${up}${u.upload?.sub ? `（${u.upload.sub}）` : ''} · 建组 ${gr}${u.group?.id ? `（组 id ${u.group.id}）` : u.group?.sub ? `（${u.group.sub}）` : ''}`);
    if (u.err) console.log(`      ✗ ${String(u.err).slice(0, 300)}`);
  }
  if (st.error?.tail) console.log(`\n末段输出:\n${String(st.error.tail).slice(-1200)}`);
}
try {
  const shelf = JSON.parse(fs.readFileSync(path.join(HERE, 'tmp', 'l6-shelf.json'), 'utf8'));
  console.log(`\n结果仓库: ${Array.isArray(shelf) ? shelf.length : 0} 个单元（面板 l6.html 结果仓库同源）`);
} catch { console.log('\n结果仓库: 空'); }

if (code !== 0) console.error(`\n❌ 非0 退出（exit ${code}）→ 按纪律停手，禁改参重跑；把上面「退出码+末段输出」交作者裁决`);
else console.log('\n✅ 第六阶段完成');
process.exit(code);
