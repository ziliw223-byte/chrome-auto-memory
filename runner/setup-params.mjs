#!/usr/bin/env node
// runner/setup-params.mjs — 账号参数档案 account.json 向导（PACKAGE-DESIGN T3b-a，2026-01-08）
// 生成/补全客户机的 account.json（充值/回传/小程序/命名主体/E段/创量模板/号池/价格 全量业务参数）。
// 用法：
//   node runner/setup-params.mjs --gen [--plats 点众,七猫,...] [--accounts A]   生成模板（含可推导项），不问答
//   node runner/setup-params.mjs --fill            逐项问答补全缺项（幂等，已填不动）
//   node runner/setup-params.mjs --check           齐套+结构体检（零写入；缺项退出码 1）
//   node runner/setup-params.mjs --from <档案>      以参考机 account.json 为底稿（如客户旧机迁移）
//   node runner/setup-params.mjs --dry             任何写操作只打印不落盘
// 红线：不读 config*.json；缺值=列清单停问禁猜；值一律来自客户自己后台（后续探针选型=T3b-b 在执行机补）。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { AP_FILE, AP_KEYS, apCheck, apReload } from './account-params.mjs';
import { machineFile, loadMachine } from './machine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ALL_PLATS = ['点众', '七猫', '知乎', '番茄', '边锋', '九州', '掌阅']; // 七平台全量（2026-01-08 作者裁决六平台；2026-11-10 作者令「123都做」补掌阅——掌阅 L1 早已在跑，原清单致 --check/--gen 永远体检不到掌阅节点）
const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf('--' + k); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : false; };
const DRY = !!flag('dry');

// ── 字段规格表（驱动 --fill；path 支持 <plat>/<acc> 占位展开）──
function specFor(plats, accs) {
  const S = [];
  for (const acc of accs) {
    S.push({ path: `HOLDER.${acc}`, label: `${acc} 主体名（命名码 T 段）`, where: '你方投放主体名（营业执照主体/巨量开户主体名）', eg: '汪自立' });
    S.push({ path: `EDAN_DEFAULT.${acc}`, label: `${acc} E段渠道前缀·常规`, where: '命名码 E 段渠道前缀（A=抖大 / B=抖小 / 掌阅宜阅系=微大微小）', eg: '抖大' });
    S.push({ path: `EDAN_NB`, label: `E段渠道前缀·NB`, where: 'NB 链统一用这个前缀', eg: '抖超超小' });
    S.push({ path: `TPL_SUBJECT.1.${acc}`, label: `${acc} 创量模板主体名`, where: '创量后台模板名第三段（模板名形如 常规-平台-<主体>-50）', eg: '初始网络' });
    S.push({ path: `CL_TPL.1.${acc}.常规`, label: `${acc} 创量常规模板名`, where: '创量 → 模板管理 → 模板全名', eg: '常规-{平台}-初始网络-50' });
    S.push({ path: `CL_TPL.1.${acc}.NB`, label: `${acc} 创量NB模板名`, where: '创量 → 模板管理 → 模板全名', eg: 'NB-{平台}-初始网络-50' });
  }
  for (const plat of plats) {
    for (const acc of accs) {
      const b = `l1.platforms.${plat}.${acc}`;
      S.push({ path: `${b}.miniapp`, label: `${plat}·${acc} 小程序名`, where: '创量后台 → 小程序/资产列表 → 名称', eg: '悬镜看书' });
      // 点众=双槽（l1 节点 slots.A/B 各带 std/nb）；其余平台链节点平铺
      const slots = plat === '点众' ? ['A', 'B'] : [''];
      for (const slot of slots) {
        const p = slot ? `${b}.slots.${slot}` : b;
        const tag = slot ? `·槽${slot}` : '';
        for (const [chain, cn] of [['std', '常规'], ['nb', 'NB']]) {
          S.push({ path: `${p}.${chain}.callback.name`, label: `${plat}·${acc}${tag} ${cn}回传名${chain === 'nb' ? '（同常规可回车沿用）' : ''}`, where: `${plat}后台 → 回传模板/回传管理 → 模板名`, eg: '卡50%', ...(chain === 'nb' ? { sameAs: `${p}.std.callback.name` } : {}) });
          S.push({ path: `${p}.${chain}.callback.id`, label: `${plat}·${acc}${tag} ${cn}回传ID`, where: `同上模板的 ID 列（数字）`, eg: '448183', num: true, ...(chain === 'nb' ? { sameAs: `${p}.std.callback.id` } : {}) });
          S.push({ path: `${p}.${chain}.recharge.1.name`, label: `${plat}·${acc}${tag} ${cn}充值·标1 名`, where: `${plat}后台 → 充值模板/充值管理 → 模板名`, eg: '抖大A-wzl' });
          S.push({ path: `${p}.${chain}.recharge.1.id`, label: `${plat}·${acc}${tag} ${cn}充值·标1 ID`, where: `同上模板的 ID 列（数字）`, eg: '1245', num: true });
          S.push({ path: `${p}.${chain}.recharge.2.name`, label: `${plat}·${acc}${tag} ${cn}充值·标2 名`, sameAs: `${p}.${chain}.recharge.1.name`, where: '标2 充值模板名（多数情况与标1相同）', eg: '抖大B-wzl' });
          S.push({ path: `${p}.${chain}.recharge.2.id`, label: `${plat}·${acc}${tag} ${cn}充值·标2 ID`, sameAs: `${p}.${chain}.recharge.1.id`, where: '标2 充值模板 ID', eg: '1246', num: true });
        }
      }
    }
    S.push({ path: `CL_TPL.__skip.${plat}`, label: `（推导）${plat} MINIAPP/L1_NB_TPL 同步`, derive: true });
  }
  S.push({ path: `DOUYIN9`, label: `抖音号池（逗号分隔名字）`, where: '创量后台 → 抖音号管理 → 号名称', eg: '抖1,抖2,抖3' });
  S.push({ path: `BID_FIXED`, label: `L4 固定出价`, where: '你方投放出价策略（A/B 档可能不同）', eg: '28', num: true });
  S.push({ path: `BUDGET_FIXED`, label: `L4 日预算`, where: '单策略日预算上限', eg: '99999', num: true });
  if (plats.includes('番茄') && accs.includes('C')) {
    S.push({ path: `FQ_C.APP_NAME`, label: `番茄·C 小程序名`, where: '番茄后台 → 应用列表 → 应用名', eg: '乔宜书屋' });
    S.push({ path: `FQ_C.CB_NAME`, label: `番茄·C 回传名`, where: '番茄后台 → 回传模板 → 名称', eg: '50' });
    S.push({ path: `FQ_C.CB_ID`, label: `番茄·C 回传ID`, where: '同上模板 ID', eg: '1880843819352128', num: true });
    S.push({ path: `FQ_C.RC_NAME`, label: `番茄·C 充值名`, where: '番茄后台 → 充值模板 → 名称', eg: '微小' });
    S.push({ path: `FQ_C.RC_ID`, label: `番茄·C 充值ID`, where: '同上模板 ID', eg: '1634214', num: true });
    S.push({ path: `FQ_C.TOTAL_PRICE`, label: `番茄·C 整本价`, where: '你方定价（C 账号整本价格）', eg: '19.9', num: true });
    S.push({ path: `FQ_C.KW_PRICE`, label: `番茄·C 千字价`, where: '你方定价（C 账号千字价格）', eg: '5', num: true });
  }
  return S;
}

// ── JSON path 工具 ──
const digSet = (o, p, v) => { const ks = p.split('.'); let c = o; for (let i = 0; i < ks.length - 1; i++) c = c[ks[i]] ??= {}; c[ks[ks.length - 1]] = v; };
const digGet = (o, p) => p.split('.').reduce((c, k) => (c == null ? undefined : c[k]), o);
const isEmpty = v => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Object.keys(v).length);

function deriveAll(doc, plats, accs) {
  // 推导项：MINIAPP[acc][plat] ← l1 miniapp；L1_NB_TPL[plat][acc] ← nb.recharge.1.id；LIB_MANJU_* ← machine assets
  for (const plat of plats) for (const acc of accs) {
    const m = digGet(doc, `l1.platforms.${plat}.${acc}.miniapp`);
    if (m) digSet(doc, `MINIAPP.${acc}.${plat}`, m);
    if (plat === '点众') {
      // 槽位键式（同 account.mjs L1_NB_TPL.点众 形状：{A:{1,2},B:{1,2}}）
      const slotMap = {};
      for (const slot of ['A', 'B']) {
        const id = digGet(doc, `l1.platforms.点众.${acc}.slots.${slot}.nb.recharge.1.id`);
        const id2 = digGet(doc, `l1.platforms.点众.${acc}.slots.${slot}.nb.recharge.2.id`) || id;
        if (id) slotMap[slot] = { 1: id, 2: id2 };
      }
      if (Object.keys(slotMap).length) digSet(doc, `L1_NB_TPL.点众.${acc}`, slotMap);
    } else {
      const nbId = digGet(doc, `l1.platforms.${plat}.${acc}.nb.recharge.1.id`);
      if (nbId) digSet(doc, `L1_NB_TPL.${plat}.${acc}`, nbId);
    }
    digSet(doc, `MINIAPP_T1_B.${plat}`, m || '');
  }
  const mach = loadMachine(ROOT).machine;
  if (mach && mach.assets) for (const acc of accs) {
    const a = mach.assets[acc];
    if (a && a.libId) digSet(doc, `LIB_MANJU_${acc}`, a.libId);
  }
  // 结构性兜底（客户可后改）
  for (const k of AP_KEYS) if (!(k in doc)) {
    if (['DOUYIN9', 'DOUYIN_A', 'DOUYIN_B', 'DOUYIN_C18'].includes(k)) doc[k] = [];
    else if (['BID_FIXED', 'BUDGET_FIXED'].includes(k)) doc[k] = null;
    else if (k === 'l1') continue;
    else doc[k] = {};
  }
  doc.schemaVersion = doc.schemaVersion || 1;
  return doc;
}

// ── 结构体检（--check 深校验）──
function deepCheck(doc, plats, accs) {
  const bad = [];
  for (const plat of plats) for (const acc of accs) {
    const b = `l1.platforms.${plat}.${acc}`;
    const reqs = plat === '点众'
      ? ['miniapp', 'slots.A.std.callback.name', 'slots.A.std.callback.id', 'slots.A.std.recharge.1.name', 'slots.A.std.recharge.1.id',
        'slots.B.std.callback.name', 'slots.B.std.callback.id', 'slots.B.std.recharge.1.name', 'slots.B.std.recharge.1.id']
      : ['miniapp', 'std.callback.name', 'std.callback.id', 'std.recharge.1.name', 'std.recharge.1.id'];
    for (const f of reqs) {
      if (isEmpty(digGet(doc, `${b}.${f}`))) bad.push(`${b}.${f}`);
    }
    if (isEmpty(digGet(doc, `MINIAPP.${acc}.${plat}`))) bad.push(`MINIAPP.${acc}.${plat}`);
  }
  for (const acc of accs) {
    for (const f of [`HOLDER.${acc}`, `EDAN_DEFAULT.${acc}`, `TPL_SUBJECT.1.${acc}`, `CL_TPL.1.${acc}.常规`, `CL_TPL.1.${acc}.NB`]) {
      if (isEmpty(digGet(doc, f))) bad.push(f);
    }
  }
  for (const f of ['EDAN_NB', 'DOUYIN9', 'BID_FIXED', 'BUDGET_FIXED']) if (isEmpty(digGet(doc, f))) bad.push(f);
  if (plats.includes('番茄') && accs.includes('C') && isEmpty(digGet(doc, 'FQ_C'))) bad.push('FQ_C');
  for (const k of AP_KEYS) if (k !== 'l1' && !(k in doc)) bad.push(k + '（键缺失）');
  return [...new Set(bad)];
}

async function main() {
  const plats = String(flag('plats') || ALL_PLATS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const mach = loadMachine(ROOT).machine;
  const accs = String(flag('accounts') || (mach && mach.accounts || ['A']).join(',')).split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const S = specFor(plats, accs);

  let doc = {};
  const from = flag('from');
  if (from && from !== true) { doc = JSON.parse(fs.readFileSync(from, 'utf8')); console.log(`底稿：${from}`); }
  else if (fs.existsSync(AP_FILE)) { doc = JSON.parse(fs.readFileSync(AP_FILE, 'utf8')); console.log('底稿：现有 account.json（幂等补缺）'); }

  if (flag('gen') || from) {
    doc = deriveAll(doc, plats, accs);
    if (DRY) { console.log(JSON.stringify(doc, null, 2)); return; }
    fs.writeFileSync(AP_FILE, JSON.stringify(doc, null, 2) + '\n');
    console.log(`✅ account.json 骨架已生成（accounts=${accs.join(',')} plats=${plats.join(',')}）；跑 --fill 补缺值`);
    return;
  }

  // 提问器：TTY 走 readline；piped stdin 预读全量行队列（readline 在管道下会丢无监听者的行 → 必须预读）
  let ask;
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    ask = async (q) => { process.stdout.write(q); return (await rl.question('')).trim(); };
  } else {
    const buf = await new Promise(res => { let s = ''; process.stdin.on('data', d => s += d); process.stdin.on('end', () => res(s)); });
    const queue = buf.split(/\r?\n/);
    ask = async () => (queue.shift() || '').trim();
  }

  // ── --probe <平台>：跑手只读枚举档 → 候选菜单选型 → 写档案（T3b-b）──
  const probePlat = flag('probe');
  if (probePlat && probePlat !== true) {
    const plat = String(probePlat);
    const { probe } = await import('./params-probe.mjs');
    const select = async (label, list, def) => {
      list.forEach((x, i) => console.log(`  ${i + 1}. ${x.名}（id=${x.id}）`));
      const a = (await ask(`${label}${def ? ' [' + def + ']' : ''}: `)).trim() || def || '';
      const idx = /^\d+$/.test(a) ? +a - 1 : list.findIndex(x => x.名 === a);
      return idx >= 0 && idx < list.length ? list[idx] : null;
    };
    const put = (base, sel) => { if (sel) { digSet(doc, base + '.name', sel.名); digSet(doc, base + '.id', sel.id); } };
    const chainAsk = async (prefix, cands, p, defCb = '') => {
      const cb = await select(`${prefix} 回传${defCb ? '（回车=同常规）' : ''}`, cands.callback, defCb);
      put(`${p}.callback`, cb);
      const rc1 = await select(`${prefix} 充值·标1`, cands.recharge);
      put(`${p}.recharge.1`, rc1);
      put(`${p}.recharge.2`, await select(`${prefix} 充值·标2（回车=同标1）`, cands.recharge, rc1 ? rc1.名 : ''));
    };
    if (plat === '点众') {
      // 点众=双槽（slots.A/B 各带 std/nb，候选表按槽各查各的口）；miniapp=点众 L1 无小程序字段（--fill 不含此项）
      for (const slot of ['A', 'B']) {
        const defPort = slot === 'A' ? '9228' : '9229';
        const port = (await ask(`点众·槽${slot} 端口（默认 ${defPort}；单口双槽机先切槽）: `)).trim() || defPort;
        const cands = await probe('点众', { DZ_PORT: port });
        console.log(`槽${slot}(:${port}) 探针取数：充值${cands.recharge.length} / 回传${cands.callback.length}`);
        for (const acc of accs) {
          let stdCb = '';
          for (const [chain, cn] of [['std', '常规'], ['nb', 'NB']]) {
            await chainAsk(`点众·${acc}·槽${slot}·${cn}`, cands, `l1.platforms.点众.${acc}.slots.${slot}.${chain}`, chain === 'nb' ? stdCb : '');
            if (chain === 'std') { const v = digGet(doc, `l1.platforms.点众.${acc}.slots.${slot}.std.callback.name`); stdCb = v || ''; }
          }
        }
      }
    } else {
      const cands = await probe(plat);
      console.log(`探针取数完成：充值${cands.recharge.length} 候选 / 回传${cands.callback.length} 候选 / 小程序${cands.miniapp.length} 候选`);
      for (const acc of accs) {
        const b = `l1.platforms.${plat}.${acc}`;
        const mp = await select(`${plat}·${acc} 小程序`, cands.miniapp);
        if (mp) digSet(doc, `${b}.miniapp`, mp.名); // miniapp=标量名（候选可无 id，如知乎资产分组产品名）
        let stdCb = '';
        for (const [chain, cn] of [['std', '常规'], ['nb', 'NB']]) {
          await chainAsk(`${plat}·${acc}·${cn}`, cands, `${b}.${chain}`, chain === 'nb' ? stdCb : '');
          if (chain === 'std') stdCb = digGet(doc, `${b}.std.callback.name`) || '';
        }
      }
    }
    doc = deriveAll(doc, plats, accs);
    if (DRY) { console.log(JSON.stringify(doc, null, 2)); return; }
    fs.writeFileSync(AP_FILE, JSON.stringify(doc, null, 2) + '\n');
    console.log('✅ account.json 探针选型落盘；跑 --check 验齐套');
    return;
  }

  if (flag('fill')) {
    const todo = S.filter(x => !x.derive && isEmpty(digGet(doc, x.path)));
    if (!todo.length) { console.log('✅ 没有缺项，无需填写（--check 验齐套）'); return; }
    console.log(`─── 逐项向导：共 ${todo.length} 项待填（随时 Ctrl+C 中断，已填的自动保存可续）───`);
    console.log('提示：值都在各平台后台的模板/资产列表里，照抄名称和 ID；拿不准就先回车跳过，回头补。\n');
    let n = 0;
    for (const item of S) {
      if (item.derive) continue;
      const cur = digGet(doc, item.path);
      if (!isEmpty(cur)) continue;
      n++;
      const hint = item.sameAs ? (digGet(doc, item.sameAs) || '') : '';
      console.log(`[${n}/${todo.length}] ${item.label}`);
      if (item.where) console.log(`  📍 在哪拿：${item.where}`);
      if (item.eg) console.log(`  💡 示例：${item.eg}`);
      while (true) {
        const a = (await ask(`  请输入${hint ? `（回车=沿用「${hint}」）` : '（回车=跳过稍后补）'}：`)).trim();
        const v = a || hint;
        if (!v) break; // 跳过：幂等，下次 --fill 只补缺
        if (item.num && !/^\d+(\.\d+)?$/.test(v)) { console.log('  ⚠️ 这项应填数字（ID/价格），请重填'); continue; }
        digSet(doc, item.path, v);
        break;
      }
    }
    doc = deriveAll(doc, plats, accs);
    if (DRY) { console.log(JSON.stringify(doc, null, 2)); return; }
    fs.writeFileSync(AP_FILE, JSON.stringify(doc, null, 2) + '\n');
    console.log('\n✅ account.json 已保存，自动体检：');
    const bad = deepCheck(doc, plats, accs);
    for (const b of bad) console.log(`⛔ 还缺/空 ${b}`);
    console.log(bad.length ? `⛔ 还有 ${bad.length} 项没填（随时再跑 --fill 续填）` : '✅ 齐套（结构+值）——参数向导完成');
    return;
  }

  // --check（缺省动作）
  doc = deriveAll(doc, plats, accs);
  const bad = deepCheck(doc, plats, accs);
  const ap = apCheck();
  console.log(`模式：${ap.customer ? '客户' : '作者（无 account.json）'}；accounts=${accs.join(',')} plats=${plats.join(',')}`);
  if (!ap.customer) { console.log('（作者模式无需体检；客户机先跑 --gen）'); return; }
  for (const b of bad) console.log(`⛔ 缺/空 ${b}`);
  console.log(bad.length ? `⛔ 共 ${bad.length} 项待补（--fill 或手工编辑后重查）` : '✅ 齐套（结构+值）');
  process.exit(bad.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error('⛔ ' + (e && e.stack || e)); process.exit(1); });

export { specFor, deriveAll, digGet, digSet, isEmpty, ALL_PLATS };
