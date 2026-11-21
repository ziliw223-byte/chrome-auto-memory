#!/usr/bin/env node
// runner/machine.mjs — 机器档案 machine.json 加载/校验/解析（PACKAGE-DESIGN T1，2026-01-08）
// 设计真源 docs/PACKAGE-DESIGN.md §3：每台电脑「自己的信息」的唯一入口。
// 优先级 = env 显式覆盖 > machine.json > hostname 兜底 > 内置缺省；
//   缺档案/损坏 → loadMachine 返回 machine:null，调用方回退现状行为（三机零扰动）。
// 凭据红线：本模块只读 machine.json（非凭据），绝不接触 config*.json 内容。
// 纯函数为主（loadMachine 唯一读文件），自检 runner/tmp/machine-selftest.mjs。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, '..');

export const SCHEMA_VERSION = 1;
export const ACCOUNTS = ['A', 'B', 'C'];
export const PAGES = ['jz1', 'l4', 'nbwatch'];
export const ROLES = ['customer', 'executor']; // 机器性质（2026-11-10 作者令 1+2）：customer=三客户机 / executor=自有执行机

// ── 内置缺省（=作者三机现状真源，2026-01-08 自 panel.mjs 迁入；machine.json 可逐键覆盖）──
export const HOST_L4_ACCS = { LAPTOP_3OGTP57B: 'B', DESKTOP_30EVFLN: 'C' }; // 键=hostname 大写（点/横线归一为 _）
export const BUILTIN_L4_CFG = {
  // ✅ 2026-11-10 A 侧换巨量/创量新号（作者令）：A 漫剧库换 勤乐短剧-汪自立 5244691188549439、
  //   ebpid 补显式值 1869031332568073（新组织=武汉一阅科技经开区奕趣分公司，ocean-manju-probe13 实测）——
  //   panel `/api/l4` 的 CL_EBPID=cfg.ebpid 直传；原缺键回落 tmp/ocean-env.json（旧组织值，换号后必错）。
  //   libName=库显示名（cl-run4 [vars] 商品库字段；原回落旧名「微大-汪自立-智擎版-一类」误导，2026-11-10 作者令改）。
  //   NB 四件（2026-11-10 作者令「A侧走入库 智擎版-汪自立-抖小 ID:5282794351658795」）：nb*=A·NB 入库/回查/L4
  //   商品查找资产——库=智擎版-汪自立-抖小（**小说库**）、组织=新巨量号 1869031332568073、口=9286（新巨量登录口）；
  //   四值经零写入探针 ocean-manju-probe13 9286 5282794351658795 实证（HIT_EBPID=1869031332568073 + 库详情页名/ID 全对），禁猜。
  A: { port: 9225, libId: '5244691188549439', ebpid: '1869031332568073', libName: '勤乐短剧-汪自立', nbLibId: '5282794351658795', nbLibName: '智擎版-汪自立-抖小', nbEbpId: '1869031332568073', nbPort: '9286' }, // A 创量口 + 新漫剧库 + 新组织 + A·NB 小说库（入库/回查/商品查找）
  B: { port: 9265, libId: '2218498600257330', ebpid: '1867790684473355' },                    // B 创量口 + 抖小-向子龙-漫剧库 + 组织号（2026-11-13 雷霆战机L4根治：A/C 均内置 ebpid，B 原缺 → 网页版 L4 走回选行选号时必抛『缺 ebpid』；值取自机器1 tmp/ocean-env-t1-b.json 实测（tier1/B，2026-10-21 识别），与机器1 env 回落值同源零差异）
  // 2026-11-09 C·NB 通道（docs/C账号-NB通道-设计.md）：NB 专用小说库——巨量侧入库目标=模版侧商品查找库
  //   （鹏市新-王伟-超超小 3485980577367850；与常规的 博建短剧/漫剧 1288498409686803 分库）。
  //   ⚠️ 该库属**鹏市新组织**（炫洋茂 9304 单组织够不着，2026-11-09 零写入探针实证）→ NB 入库走专用巨量口
  //   9368（config-ocean-cnb.json 登录，ocean-login 识别产物 tmp/ocean-env-cnb.json）；nbEbpId=识别后回填。
  // ⛔ 2026-11-09 作者令纠错：C 常规商品库=**博建短剧/漫剧 1288498409686803**（作者早有明示、当时漏落档探错库）。
  //   旧值 6571660299814694（炫洋茂-小说-微小ww，646 行历史小说存量库）**作废**——646×18 组合账随之作废重置。
  //   探针实证：1288498409686803 = 短剧/漫剧商品行 31 行（清单同源书目），`assets/manju-lib-c.tsv` 已重导。
  C: { port: 9305, libId: '1288498409686803', ebpid: '1879126774472089', nbLibId: '3485980577367850', nbLibName: '鹏市新-王伟-超超小', nbPort: 9368, nbEbpId: '1869031332568073', std2EbpId: '1869031332568073' }, // C 创量口 + 博建短剧/漫剧库 + 巨量组织 + NB 小说库（鹏市新=武汉一阅科技经开区奕趣分公司，2026-11-09 ocean-login 识别实证）；**std2EbpId=2026-11-13 C·常规 cid-2 方案A（spec §6 拍板1）**：ROI 前50 账户与博建库同属 1869031332568073（探针实证），cid-2 档 CL_EBPID 用它覆盖 ebpid（库/CL_LIB_ID 不变、无 L2 段）
};
export const BUILTIN_L4_PORTS = {
  A: [9225, 9236, 9237, 9238, 9239],
  B: [9265, 9276, 9277, 9278, 9279],
  C: [9305, 9316, 9317, 9318, 9319, 9306, 9372, 9373, 9374, 9375], // C=A+80（memories/账号C平台参数.md）；2026-11-09 作者令「C侧L4十口并行」：+9306(=9226+80，.c-mobgi-profile6)、9372-9375(=9292-9295+80，profile7-10)——口池 10 口，空闲 2 分钟自动关口不会常驻全热；并发灰度档 L4_MAX=5（机器C boot-services-c.sh）
};

const normHost = (h) => String(h || '').trim().toUpperCase().replace(/[.\-]/g, '_');

export function machineFile(baseDir = PROJECT_ROOT) {
  return path.join(baseDir, 'runner', 'machine.json');
}

// schema 校验：返回 {ok, errors[]}（只查结构，不查业务值真假——业务值由探针/向导产生）
export function validateMachine(m) {
  const errors = [];
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { ok: false, errors: ['machine.json 必须是 JSON 对象'] };
  if (m.schemaVersion != null && Number(m.schemaVersion) > SCHEMA_VERSION)
    errors.push(`schemaVersion ${m.schemaVersion} 高于本机支持 ${SCHEMA_VERSION}，请升级代码`);
  const accs = m.accounts;
  if (!Array.isArray(accs) || !accs.length) errors.push('accounts 必须是非空数组');
  else for (const a of accs) if (!ACCOUNTS.includes(a)) errors.push(`accounts 含未知账号 ${a}（只认 A/B/C）`);
  if (m.pages != null) {
    if (!Array.isArray(m.pages)) errors.push('pages 必须是数组');
    else for (const p of m.pages) if (!PAGES.includes(p)) errors.push(`pages 含未知工作窗 ${p}（只认 ${PAGES.join('/')}）`);
  }
  if (m.panelBind != null && typeof m.panelBind !== 'string') errors.push('panelBind 必须是字符串');
  if (m.customer != null && typeof m.customer !== 'string') errors.push('customer 必须是字符串（客户名，作者可改）');
  if (m.role != null && !ROLES.includes(m.role)) errors.push(`role 只认 ${ROLES.join('/')}`); // 2026-11-10 作者令 1+2：可选字段，缺省由 resolveRole 推断
  if (m.assets != null) {
    if (typeof m.assets !== 'object' || Array.isArray(m.assets)) errors.push('assets 必须是对象');
    else for (const [k, v] of Object.entries(m.assets)) {
      if (!ACCOUNTS.includes(k)) { errors.push(`assets 含未知账号键 ${k}`); continue; }
      if (!v || typeof v !== 'object' || Array.isArray(v)) { errors.push(`assets.${k} 必须是对象`); continue; }
      if (v.port != null && !Number.isInteger(v.port)) errors.push(`assets.${k}.port 必须是整数`);
      if (v.ports != null) {
        if (!Array.isArray(v.ports) || v.ports.some(n => !Number.isInteger(n) || n < 9200 || n > 9400))
          errors.push(`assets.${k}.ports 必须是 9200-9400 整数数组`);
      }
      for (const key of ['libId', 'ebpid', 'nbLibId', 'nbLibName', 'nbEbpId', 'libName']) if (v[key] != null && typeof v[key] !== 'string') errors.push(`assets.${k}.${key} 必须是字符串`);
      if (v.nbPort != null && !Number.isInteger(v.nbPort)) errors.push(`assets.${k}.nbPort 必须是整数`);
    }
  }
  return { ok: !errors.length, errors };
}

// 读档案：{machine|null, error|null, file}——损坏/非法一律 machine:null（调用方回退现状）
export function loadMachine(baseDir = PROJECT_ROOT) {
  const file = machineFile(baseDir);
  if (!fs.existsSync(file)) return { machine: null, error: null, file };
  try {
    const machine = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const v = validateMachine(machine);
    if (!v.ok) return { machine: null, error: 'machine.json 非法: ' + v.errors.join('; '), file };
    return { machine, error: null, file };
  } catch (e) {
    return { machine: null, error: 'machine.json 解析失败: ' + e.message, file };
  }
}

// 机器性质：显式 machine.role（customer/executor）> customer 推断（machine.customer 字段 /
//   本机 runner/account.json 存在=customerMode，只 stat 不读内容）> 'executor'。
// 2026-11-10 作者令 1+2：给 AI/脚本认机器性质的机制锚点（账号字母 A/C 跨机撞名的消歧）；
//   存量机零改动——三客户机有 customer 字段+account.json 必得 customer，自有执行机得 executor。
export function resolveRole({ machine = null, baseDir = PROJECT_ROOT } = {}) {
  if (machine && ROLES.includes(machine.role)) return machine.role;
  if (machine && typeof machine.customer === 'string' && machine.customer) return 'customer';
  return fs.existsSync(path.join(baseDir, 'runner', 'account.json')) ? 'customer' : 'executor';
}

// 账号服务集：env L4_ACCS（逗号）> machine.accounts > hostname 兜底 > ['A']
// 注意：env 值非法（滤后为空）不算显式覆盖，继续走后续兜底——旧代码此时会静默掉回 'A'（正是
//   2026-11-05「服务集掉回 A」事故的形态），此处为有意修正；合法 env 覆盖语义不变。
export function resolveAccounts({ env = process.env, hostname = os.hostname(), machine = null } = {}) {
  const envRaw = String(env.L4_ACCS || '').split(',').map(s => s.trim().toUpperCase()).filter(a => ACCOUNTS.includes(a));
  if (envRaw.length) return envRaw;
  if (machine && Array.isArray(machine.accounts) && machine.accounts.length) return machine.accounts.filter(a => ACCOUNTS.includes(a));
  const hb = HOST_L4_ACCS[normHost(hostname)];
  if (hb) return [hb];
  return ['A'];
}

// 单账号资产：machine.assets[acc] 逐键覆盖 BUILTIN_L4_CFG[acc]（缺键回落内置）
export function resolveAsset(acc, { machine = null } = {}) {
  const base = { ...(BUILTIN_L4_CFG[acc] || {}) };
  const over = machine && machine.assets && machine.assets[acc] ? machine.assets[acc] : {};
  const out = { ...base };
  // 2026-11-09 客户机 NB 入库接线（跨机借鉴：谢雨洁机 assets 样例带 nbEbpId，原键表漏合并=静默丢弃）：nbEbpId/nbPort 一并合并
  for (const key of ['port', 'libId', 'ebpid', 'nbLibId', 'nbLibName', 'nbEbpId', 'nbPort', 'libName']) if (over[key] != null) out[key] = over[key];
  return out;
}

// L4 并行口池：env L4_PORTS（逗号，作用于全部服务账号）> machine.assets[acc].ports > BUILTIN
export function resolveL4Ports(acc, { env = process.env, machine = null } = {}) {
  const envPool = String(env.L4_PORTS || '').split(',').map(Number).filter(n => n >= 9200 && n <= 9400);
  if (envPool.length) return envPool;
  const over = machine && machine.assets && machine.assets[acc] && Array.isArray(machine.assets[acc].ports) && machine.assets[acc].ports.length
    ? machine.assets[acc].ports : null;
  return over || BUILTIN_L4_PORTS[acc] || (BUILTIN_L4_CFG[acc] ? [BUILTIN_L4_CFG[acc].port] : []);
}
