#!/usr/bin/env node
// runner/nb-acc-check.mjs —— NB 监测账号增减自检（零写入；2026-11-03 作者裁决「配合单真源改造」）
//
// 用法（**只在执行机跑，Mac 禁执行跑手**）：
//   node runner/nb-acc-check.mjs                          # 自检当前 nb-accounts.json：语法 + 逐账户 API 解析
//   node runner/nb-acc-check.mjs --oc                     # 追加验巨量腿（每账户各试一轮，慢 30-90s，新号 renderer 问题在此暴露）
//   node runner/nb-acc-check.mjs --add "<昵称>" <advid>    # **预检候选账户**（不写文件）：验它能否解析 + 巨量腿可达
//   node runner/nb-acc-check.mjs --list                   # 只打印配置（不跑跑手）
//
// 判据全部来自**跑手本体** `cl-nb-api-watch.mjs --once` 的 stdout（CL_NB_DRY=1、独立台账 = 严格零写入），
//   禁手搓 CDP / 禁绕过跑手自证（项目铁规：测试必须走跑手文件）。
// exit：0=全 PASS ／ 1=有 FAIL ／ 2=用法错
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CFG = process.env.CL_NB_ACCOUNTS || path.join(ROOT, 'runner', 'nb-accounts.json');
const RUNNER = path.join(HERE, 'cl-nb-api-watch.mjs');
const LEDGER = process.env.CL_NB_CHECK_LEDGER || '/tmp/nb-acc-check.jsonl';

const argv = process.argv.slice(2);
const has = f => argv.includes(f);
const val = (f, i) => argv[argv.indexOf(f) + i];
if (has('-h') || has('--help')) {
  console.log('用法: node runner/nb-acc-check.mjs [--oc] [--list] [--add "<昵称>" <advid>]');
  process.exit(2);
}

const note = m => console.log(m);
const ok = m => console.log('  ✅ ' + m);
const bad = m => console.log('  ❌ ' + m);

// ── ① 读配置（与跑手/管理端同一份真源）──────────────────────────────────────────
function readCfg() {
  try {
    const j = JSON.parse(fs.readFileSync(CFG, 'utf8'));
    const list = Array.isArray(j.accounts) ? j.accounts : [];
    if (!list.length) throw new Error('accounts 为空');
    return {
      threshold: Number(j.threshold || 8),
      accounts: list.map(a => ({ nick: String((a && a.nick) || '').trim(), advid: String((a && a.advid) || '').trim(), enabled: !(a && a.enabled === false) })),
    };
  } catch (e) {
    bad(`配置文件读取失败（${CFG}）：${e.message}`);
    process.exit(1);
  }
}

// ── ② 走跑手本体跑一轮（DRY + 独立台账 = 零写入）──────────────────────────────
function runRunner(env) {
  const r = spawnSync(process.execPath, [RUNNER, '--once'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: Number(process.env.CL_NB_CHECK_TIMEOUT || 240) * 1000,
    env: Object.assign({}, process.env, { CL_NB_DRY: '1', CL_NB_LEDGER: LEDGER }, env),
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// ── ③ 逐项验证 ────────────────────────────────────────────────────────────────
const cfg = readCfg();
const enabled = cfg.accounts.filter(a => a.enabled);
note(`\nNB 监测账号自检 · 配置源 ${CFG}\n阈值 ${cfg.threshold} 元 · 账户 ${cfg.accounts.length} 个（启用 ${enabled.length}）\n`);

if (has('--list')) {
  cfg.accounts.forEach(a => note(`  ${a.enabled ? '✅' : '⏸'} ${a.nick}  advid=${a.advid || '(缺)'}`));
  process.exit(0);
}

let fail = 0;

// --add 档：把候选塞进 env 覆盖档预检（不落盘；单账户覆盖即只跑它一个）
if (has('--add')) {
  const nick = val('--add', 1), advid = val('--add', 2);
  if (!nick || !advid) { bad('--add 需要两个参数: --add "<昵称>" <advid>'); process.exit(2); }
  note(`[预检] 候选账户 ${nick} / advid ${advid}（不写文件）`);
  const r1 = runRunner({ CL_NB_ACC_NAME: nick, CL_NB_OC_ADVID: advid, CL_NB_OC: '0' });
  if (r1.code === 0 && r1.out.includes(`[账户] ${nick} advertiser=`)) ok('账户解析 PASS（创量标准版 API 精确命中唯一账户）');
  else { bad(`账户解析 FAIL（exit=${r1.code}）`); console.log(r1.out.split('\n').slice(-8).join('\n')); fail++; }
  if (!has('--no-oc')) {
    const r2 = runRunner({ CL_NB_ACC_NAME: nick, CL_NB_OC_ADVID: advid });
    const legOk = r2.out.includes(`aadvid=${advid} 单元 `) || new RegExp(`aadvid=${advid} .*NB 项目 [1-9]`).test(r2.out);
    const empty = /巨量签名响应异常\(code=0 rows=0\)/.test(r2.out);
    if (legOk) ok('巨量腿 PASS（新标签取到单元数据）');
    else if (/掉登录/.test(r2.out)) { bad('巨量腿 FAIL：掉登录 → 需作者人工登一次，跑手不代登'); fail++; }
    else if (empty && !/掉登录/.test(r2.out)) { ok('巨量腿 PASS（空数据态 code=0 rows=0：该账户 0 推广单元=合法状态，非 renderer 故障；有单元后巨量腿自动恢复）'); console.log(r2.out.split('\n').slice(-6).join('\n')); }
    else { bad('巨量腿 FAIL（其它取数故障：renderer 起不来/签名超时/串户等 → 见 docs/NB-ACCOUNTS-SOP.md §7 故障分支）'); console.log(r2.out.split('\n').slice(-8).join('\n')); fail++; }
  }
  note('');
  process.exit(fail ? 1 : 0);
}

// 常规档：验配置里每个启用账户
for (const a of enabled) {
  note(`[验] ${a.nick}`);
  if (!a.advid) { bad('缺 advid（巨量腿无法配对）→ 补 19 位 aadvid'); fail++; continue; }
  const r1 = runRunner({ CL_NB_ACC_NAME: a.nick, CL_NB_OC_ADVID: a.advid, CL_NB_OC: '0' });
  if (r1.code === 0 && r1.out.includes(`[账户] ${a.nick} advertiser=`)) ok('API 解析 PASS');
  else { bad(`API 解析 FAIL（exit=${r1.code}）`); console.log(r1.out.split('\n').slice(-6).join('\n')); fail++; }
  if (has('--oc')) {
    const r2 = runRunner({ CL_NB_ACC_NAME: a.nick, CL_NB_OC_ADVID: a.advid });
    const legOk = r2.out.includes(`aadvid=${a.advid} 单元 `) || new RegExp(`aadvid=${a.advid} .*NB 项目 [1-9]`).test(r2.out);
    const empty = /巨量签名响应异常\(code=0 rows=0\)/.test(r2.out);
    if (legOk) ok('巨量腿 PASS');
    else if (/掉登录/.test(r2.out)) { bad('巨量腿 FAIL：掉登录 → 需作者人工登一次，跑手不代登'); fail++; }
    else if (empty) { ok('巨量腿 PASS（空数据态 code=0 rows=0：该账户 0 推广单元=合法状态，非 renderer 故障；有单元后巨量腿自动恢复）'); console.log(r2.out.split('\n').slice(-6).join('\n')); }
    else { bad(`巨量腿 FAIL（exit=${r2.code}；其它取数故障 → 见 docs/NB-ACCOUNTS-SOP.md §7 故障分支）`); console.log(r2.out.split('\n').slice(-6).join('\n')); fail++; }
  }
}

note(fail ? `\n❌ FAIL ${fail} 项 → 按上表处置，勿带病启用\n` : `\n✅ 全部 PASS（${enabled.length} 个账户）\n`);
process.exit(fail ? 1 : 0);
