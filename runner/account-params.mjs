#!/usr/bin/env node
// runner/account-params.mjs — 账号参数档案 account.json 覆盖层（PACKAGE-DESIGN T7，2026-01-08）
// 模式判据（设计 §客户模式核心规则）：
//   客户模式 = runner/account.json 存在且合法 → 顶层键整棵替换内置基表（禁与作者值混用）；
//     缺键 = 缺值停问（抛「缺参数停问」→ 跑手非 0 退出原文呈报），绝不静默回落内置值（FQ_C 守卫教训推广）。
//   作者模式 = 无 account.json → 全部走内置缺省（=作者值），三机零扰动。
// 逃生位：ACCT_STRICT=0 → 缺键回落内置值 + stderr 严厉警告（仅供向导生成期/排障，禁长期）。
// 取值优先级：env 显式覆盖（各跑手原有 env 位）> account.json > 内置缺省。
// 凭据红线：本文件只读 account.json（业务参数），绝不接触 config*.json。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const AP_FILE = process.env.AP_FILE || path.join(HERE, 'account.json'); // env 覆盖仅供自检/工具

// 期望键清单（setup-params.mjs --check 用；与 account.mjs/cl-run4 覆盖点同源，codemod 生成点维护）
// 2026-11-14 根治（作者令「补键+改码根治」）：DOUYIN_EXCLUDED_C_NB 移出客户档案契约（纯 C·NB 内部常量、EDAN_C_CID2 本就不在表内——两者均改 account.mjs 直接常量，客户机不消费曾 import 即炸）。
export const AP_KEYS = [
  'HOLDER', 'EDAN_DEFAULT', 'EDAN_A_KEEP', 'EDAN_B_T1_KEEP', 'EDAN_B_OVERRIDE', 'EDAN_C_OVERRIDE', 'EDAN_D_OVERRIDE', 'EDAN_NB',
  'L1_NB_TPL', 'FQ_C', 'GOODS_LIB', 'GOODS_LIB_T1', 'GOODS_LIB_NB', 'GOODS_LIB_MANJU', 'LIB_MANJU_A', 'LIB_MANJU_B',
  'TPL_SUBJECT', 'CL_TPL', 'MINIAPP_IID', 'CL_MINIAPP_NB', 'MINIAPP', 'MINIAPP_T1_B', 'DOUYIN9', 'DOUYIN_A', 'DOUYIN_B', 'DOUYIN_C18',
  'WXAPP_GH', 'BID_FIXED', 'BUDGET_FIXED',
];

let _archive;
const _missing = new Set();
export function readAccountArchive(file = AP_FILE) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) { return { status: error.code === 'ENOENT' ? 'missing' : 'unreadable' }; }
  let data;
  try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { return { status: 'invalid-json' }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { status: 'invalid-shape' };
  const version = data.schemaVersion === undefined ? 1 : Number(data.schemaVersion);
  if (!Number.isInteger(version) || version < 1) return { status: 'invalid-version' };
  if (version > 1) return { status: 'unsupported-version' };
  return { status: 'ok', data };
}
const archive = () => _archive ??= readAccountArchive();
export const accountArchiveStatus = () => archive().status;
function doc() {
  return archive().data ?? null;
}
/** 测试/热读用：丢弃缓存重读盘 */
export function apReload() { _archive = undefined; _missing.clear(); return doc(); }
export const customerMode = () => !!doc();
/** 顶层节点原样取（如 'l1'）；无 → undefined */
export const apNode = (k) => { const d = doc(); return d && k in d ? d[k] : undefined; };
/** 已记录的缺键（自检/诊断用） */
export const apMissing = () => [..._missing];

/** 覆盖取值：作者模式=内置零扰动；客户模式=档案整棵替换，缺键停问（ACCT_STRICT=0 逃生） */
export function apOr(key, builtin) {
  const d = doc();
  if (!d) {
    if (accountArchiveStatus() === 'missing') return builtin;
    throw new Error(`account.json: ${accountArchiveStatus()}`);
  }
  if (key in d) {
    // 2026-11-09 数值归一（文海燕机首跑实证：部署期把 BID_FIXED=6/BUDGET_FIXED=9999999 写成字符串，
    //   cl-run4 `!==` 严格比较 6!=="6" 误杀全部常规链「面板值不符」）——内置值是数字而档案是数值字符串 → 转数字。
    //   只做这一种窄归一，字符串键零扰动。
    const v = d[key];
    if (typeof builtin === 'number' && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return v;
  }
  _missing.add(key);
  if (process.env.ACCT_STRICT === '0') {
    console.error(`[account-params] ⚠️ 客户模式缺 ${key}，临时回落内置值（ACCT_STRICT=0 逃生档，禁止长期）`);
    return builtin;
  }
  throw new Error(`缺参数停问：account.json 缺 ${key}（客户模式禁回落内置值；补齐后跑 node runner/setup-params.mjs --check）`);
}

/** 齐套体检（不抛）：返回缺键清单（AP_KEYS + l1 节点存在性） */
export function apCheck() {
  const d = doc();
  if (!d) {
    const status = accountArchiveStatus();
    return { customer: false, missing: [], status, note: status === 'missing' ? '无 account.json' : `account.json: ${status}` };
  }
  const missing = AP_KEYS.filter(k => !(k in d));
  if (!d.l1 || typeof d.l1 !== 'object' || !d.l1.platforms) missing.push('l1.platforms');
  return { customer: true, missing, note: missing.length ? `缺 ${missing.length} 键` : '齐套' };
}

// ── CLI：node runner/account-params.mjs --check | --selftest ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] || '--check';
  if (mode === '--selftest') {
    // 纯函数自检在 runner/tmp/ap-selftest.mjs（含临时目录 fixture）；此处只验模块自洽
    const r = apCheck();
    console.log(`account-params 自洽：customer=${r.customer} missing=${r.missing.length}`);
    process.exit(0);
  }
  const r = apCheck();
  if (r.status && r.status !== 'missing') { console.error(r.note); process.exit(1); }
  console.log(`模式：${r.customer ? '客户（account.json）' : '作者（内置缺省）'}`);
  if (r.customer && r.missing.length) {
    for (const k of r.missing) console.log(`⛔ 缺 ${k}`);
    process.exit(1);
  }
  console.log('✅ ' + r.note);
}
