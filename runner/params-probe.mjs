#!/usr/bin/env node
// runner/params-probe.mjs — 账号参数探针聚合层（PACKAGE-DESIGN T3b-b，2026-01-08）
// 把各平台跑手现成的只读枚举档（*_LIST_TPL=1，零写入先例）收成统一候选表：
//   { recharge: [{名,id}], callback: [{名,id}], miniapp: [{名,id}] }
// 被 setup-params.mjs --probe 调用；也可独立跑：node runner/params-probe.mjs <平台>
// 红线：探针恒只读零写入；不打印不落盘任何凭据；失败保留原文和退出码，后续按项目持续处理规则取证修复。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// 适配器表：file=跑手；env=只读枚举档；parse=stdout → 统一候选表（输出格式逐台上机核对后启用）
const ADAPTERS = {
  边锋: {
    file: 'sw-api.mjs', args: [], env: { SW_LIST_TPL: '1' },
    parse: (out) => {
      const j = JSON.parse(extractJson(out));
      return { recharge: norm(j.充值模板), callback: norm(j.回传模板), miniapp: norm(j.小程序), whoami: String(j.登录身份 || '') }; // 2026-11-16 账号优先探针：登录身份=profile.email（同源直比键）
    },
  },
  九州: {
    // 九州回传=充值同模板（作者令唯一例外）→ 模板表同时作 recharge/callback 候选；miniapp 候选不在模板表（--fill 补）
    file: 'jz-api.mjs', args: ['(枚举档)'], env: { JZ_LIST_TPL: '1' },
    parse: (out) => {
      const j = JSON.parse(extractJson(out));
      const list = norm((j.模板 || []).map(x => ({ 名: x.template_name, id: x.id })));
      return { recharge: list, callback: list, miniapp: [], whoami: String(j.wechat_app_id || '') };
    },
  },
  七猫: {
    // qm 枚举档 stdout=两段 JSON 数组（充值配置/回传规则，键 {名,ID} 大写）；无小程序候选；
    //   2026-11-16 身份段（账号优先探针）=第三段 {登录身份:{账号:account_id,名}}（QM_LIST_TPL 内 fresh user-info）
    file: 'qm-run1.mjs', args: [], env: { QM_LIST_TPL: '1', QM_API: '1' },
    parse: (out) => {
      const vals = extractJsonValues(out).map(s => JSON.parse(s));
      const w = vals.find(v => v && typeof v === 'object' && !Array.isArray(v) && v.登录身份);
      return { recharge: norm(vals[0] || []), callback: norm(vals[1] || []), miniapp: [], whoami: w ? String(w.登录身份.账号 || '') : '' };
    },
  },
  知乎: {
    // zh 枚举档=out 单对象：回传规则/付费页模版（{名,ID}）；小程序=资产分组产品名（无 id，名即用）；
    //   2026-11-16 身份段=登录身份（member_name，账号优先探针锚值）
    file: 'zh-api.mjs', args: ['(枚举档)'], env: { ZH_LIST_OPT: '1' },
    parse: (out) => {
      const j = JSON.parse(extractJson(out));
      const mp = [];
      for (const g of j.资产分组 || []) for (const n of g.产品 || []) mp.push({ 名: String(n), id: '' });
      return { recharge: norm(j.付费页模版), callback: norm(j.回传规则), miniapp: mp, whoami: String(j.登录身份 || '') };
    },
  },
  番茄: {
    // fq-api 枚举档=抓包审计流（多段 JSON）；候选表体：recharge_template_list（充值）/ config_list（回传，
    //   仅收带 config_id 项——「平台默认回传」无 id 不可回填）；FQ_APP_NAME 可经 env 透传指定应用
    file: 'fq-api.mjs', args: [], env: { FQ_LIST_TPL: '1' },
    parse: (out) => {
      const vals = allJsonValues(out).map(s => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
      let recharge = [], callback = [];
      for (const v of vals) {
        if (Array.isArray(v.recharge_template_list)) recharge = v.recharge_template_list.map(x => ({ 名: String(x.recharge_template_name), id: String(x.recharge_template_id) }));
        if (Array.isArray(v.config_list) && v.config_list.some(x => x.config_id)) callback = v.config_list.filter(x => x.config_id).map(x => ({ 名: String(x.config_name), id: String(x.config_id) }));
      }
      return { recharge, callback, miniapp: [] };
    },
  },
  点众: {
    // dz-run1 枚举档（DZ_LIST_TPL=1 DZ_PORT=<口>）：该口当前槽的 回传规则/充值资源 两表；miniapp=点众 L1 无小程序字段；
    //   2026-11-16 身份段=登录身份（建链页隐藏位 row[admin_id]，每口一值——账号优先探针锚值）
    file: 'dz-run1.mjs', args: [], env: { DZ_LIST_TPL: '1' },
    parse: (out) => {
      const j = JSON.parse(extractJson(out));
      return { recharge: norm(j.充值资源), callback: norm(j.回传规则), miniapp: [], whoami: String(j.登录身份 || '') };
    },
  },
  掌阅: {
    // gaia 枚举档 stdout=三段 JSON 数组先后打：[回传策略, 收银台标1, 收银台标2]（{名,ID}/{name,id} 混键）；
    // 端口经 extraEnv GAIA_PORT 覆盖（A 缺省 9223；panel B 探针传 9263），应用名由 l1Miniapp(acc) 自取。
    file: 'gaia-run1.mjs', args: ['9223', 'gaia.zhangyue.com'], env: { GAIA_LIST_TPL: '1', GAIA_PORT: '9223' },
    parse: (out) => {
      const vals = extractJsonValues(out).map(s => JSON.parse(s));
      const seen = new Map();
      for (const arr of [vals[1] || [], vals[2] || []]) for (const x of arr) seen.set(String(x.id ?? x.ID ?? ''), x);
      const w = vals.find(v => v && typeof v === 'object' && !Array.isArray(v) && v.登录身份); // 2026-11-16 身份段（账号优先探针锚值）
      return { recharge: norm([...seen.values()]), callback: norm(vals[0] || []), miniapp: [], whoami: w ? String(w.登录身份.agent_id || '') : '' };
    },
  },
  宜阅: { file:'yy-api.mjs', args:[], env:{YY_POOL_PROBE:'1'}, parse:out=>JSON.parse(extractJson(out)) },
  凤凰: {
    // 当前账号原生分销主体/平台/小程序及模板候选；不借用本机旧配置
    file: 'fh-api.mjs', args: [], env: { FH_POOL_PROBE: '1' },
    parse: out => JSON.parse(extractJson(out)),
  },
  // 待实测接线（枚举档已在跑手内，格式上机核对后补 parse）：
  //   七猫 QM_LIST_TPL=1 / 番茄 FQ_LIST_TPL=1 / 九州 JZ_LIST_TPL=1 / 知乎 ZH_LIST_OPT=1（上方已接，掌阅/凤凰 2026-11-14 补）
};
// 小程序候选适配器（2026-11-14 v3「小程序先行令」）：点众/九州=L1 契约不绑小程序 → 不接线（档管理置灰固定）
// 2026-11-16 账号优先探针：全部 parse 统一返回 {cands, whoami}（whoami=当前登录身份，供核验「在指定账号中探针」）；
//   七猫在 qm-env 枚举候选的同一浏览器会话中读取原生账号身份。
const MINIAPP_ADAPTERS = {
  边锋: { file: 'sw-api.mjs', args: [], env: { SW_LIST_TPL: '1', SW_LIST_APP: '1' }, parse: out => { const j = JSON.parse(extractJson(out)); return { cands: norm(j.小程序 || []), whoami: String(j.登录身份 || '') }; } },
  知乎: { file: 'zh-api.mjs', args: ['(枚举档)'], env: { ZH_LIST_OPT: '1', ZH_LIST_APP: '1' }, parse: out => { const j = JSON.parse(extractJson(out)); const mp = []; for (const g of j.资产分组 || []) for (const n of (g.产品 || [])) mp.push({ 名: String(n), id: '', appType: g.组 }); return { cands: mp, whoami: String(j.登录身份 || '') }; } },
  宜阅: {file:'yy-api.mjs',args:[],env:{YY_POOL_PROBE:'1'},parse:out=>{const j=JSON.parse(extractJson(out));return {cands:j.miniapp||[],whoami:j.whoami||''};}},
  凤凰: { file: 'fh-api.mjs', args: [], env: { FH_SCOPE_DISCOVER: '1' }, parse: out => { const j = JSON.parse(extractJson(out)); if (j.ok === false) throw Error(j.detail || j.error); return { cands: j.miniapp || [], whoami: j.whoami || '', platformGroups:j.platformGroups || [] }; } },
  番茄: { file: 'fq-api.mjs', args: [], env: { FQ_LIST_TPL: '1', FQ_LIST_APP: '1' }, parse: out => { for (const v of allJsonValues(out)) { try { const o = JSON.parse(v); if (o && Array.isArray(o.应用清单)) return { cands: o.应用清单, whoami: '' }; } catch { /* 多段扫描，非目标段跳过 */ } } return { cands: [], whoami: '' }; } },
  掌阅: { file: 'gaia-run1.mjs', args: ['9223', 'gaia.zhangyue.com'], env: { GAIA_LIST_APP: '1', GAIA_PORT: '9223' }, parse: out => { const vals = allJsonValues(out).map(s => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean); let cands = [], whoami = ''; for (const o of vals) { if (o && Array.isArray(o.应用)) cands = o.应用.map(x => ({ 名: String(x.名 || x.name || ''), id: String(x.id || x.uniq_id || ''), 组: x.组, 类型: x.类型 })); if (o && o.登录身份) whoami = String(o.登录身份.agent_id || ''); } return { cands, whoami }; } },
  七猫: { file: 'qm-env.mjs', args: [], env: { QM_LIST_APP: '1' }, parse: out => { for (const v of allJsonValues(out)) { try { const o = JSON.parse(v); if (o && Array.isArray(o.小程序)) return { cands: o.小程序.filter(x => String((x && x.名) || '').trim() !== '全部'), whoami: String(o.登录身份?.账号 || ''), appPlatform: String(o.小程序平台 || '') }; } catch { /* 多段扫描 */ } } return { cands: [], whoami: '' }; } },
  // 2026-11-14 作者令「九州取消固定小程序，改探针选择」：纯 API 书城清单（jz-api JZ_LIST_APP 档，票据失效回落缓存）
  九州: { file: 'jz-api.mjs', args: [], env: { JZ_LIST_APP: '1' }, parse: out => { for (const v of allJsonValues(out)) { try { const o = JSON.parse(v); if (o && Array.isArray(o.小程序)) { if (o.缓存) throw new Error('九州实时清单失败，旧缓存不能作为新账号候选，请重新扫码登录'); return { cands: o.小程序, whoami: String(o.whoami || '') }; } } catch (e) { if (String(e.message).includes('九州实时清单失败')) throw e; } } return { cands: [], whoami: '' }; } },
};
// 账号绑定枚举（2026-11-14 点众令「账号和小程序捆绑，用户输入账号来绑定小程序」）：账号→昵称→小程序（昵称首段）
const ACCT_ADAPTERS = {
  点众: { file: 'dz-run1.mjs', args: [], env: { DZ_LIST_ACCT: '1' }, parse: out => { for (const v of allJsonValues(out)) { try { const o = JSON.parse(v); if (o && Array.isArray(o.账号)) return o.账号; } catch { /* 多段扫描 */ } } return []; } },
};
const ALIAS = { sw: '边锋', sweetystory: '边锋', 凤凰网: '凤凰' }; // 2026-11-14：面板平台键=凤凰网、适配器键=凤凰

const norm = a => (Array.isArray(a) ? a.map(x => ({ 名: String(x.名 ?? x.name ?? ''), id: String(x.id ?? x.ID ?? '') })) : []);
// 提取 stdout 里全部顶层 JSON 值（对象/数组均可；qm 枚举档=两段数组先后打）。
// 定界符只认双引号（JSON 标准）——单引号分支曾误吞含 ' 的段，2026-01-08 番茄排障修正。
function extractJsonValues(s) {
  const t = String(s), out = [];
  let depth = 0, start = -1, quote = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quote) { if (c === '\\') { i++; continue; } if (c === '"') quote = false; continue; }
    if (c === '"') { quote = true; continue; }
    if (c === '{' || c === '[') { if (depth === 0) start = i; depth++; }
    else if (c === '}' || c === ']') { depth--; if (depth === 0 && start >= 0) { out.push(t.slice(start, i + 1)); start = -1; } }
  }
  return out;
}
function extractJson(s) {
  const t = String(s).trim();
  try { JSON.parse(t); return t; } catch { /* 多行/带杂讯 → 取首个顶层 JSON 值 */ }
  const v = extractJsonValues(t)[0];
  if (!v) throw new Error('探针输出无 JSON（原文末段）：\n' + t.slice(-500));
  return v;
}
// 双通道取值：整体扫描 + 逐行闭合行补漏——fq-api 枚举档对超长 body 有打印截断（切断行=非法 JSON
//   会毒化整体扫描的引号配对、殃及后续段），而候选表行本身完整 → 逐行独立 parse 补回（2026-01-08 番茄排障）。
function allJsonValues(s) {
  const vals = extractJsonValues(s);
  for (const line of String(s).split(/\r?\n/)) {
    const t = line.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) vals.push(t);
  }
  return vals;
}

function runSpec(ad, extraEnv) { // spawn 适配器子进程 → close 后 parse（probe / probeMiniapp 共用）
  return new Promise((res, rej) => {
    const ch = spawn(process.execPath, [path.join(ROOT, 'runner', ad.file), ...ad.args], {
      env: { ...process.env, ...ad.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    ch.stdout.setEncoding('utf8'); ch.stderr.setEncoding('utf8');
    ch.stdout.on('data', d => out += d);
    ch.stderr.on('data', d => err += d);
    if (process.env.PROBE_RAW === '1') { // 调试：透传子进程 stdout/stderr
      ch.stdout.on('data', d => process.stderr.write('[OUT] ' + d));
      ch.stderr.on('data', d => process.stderr.write(d));
    }
    ch.on('close', code => { // 2026-01-08 番茄排障：'exit' 时大 stdout 可能未读完（截断段 parse 被丢弃）→ 'close' 等 stdio 全关闭
      if (code !== 0 && ad.env.QM_LIST_FORM === '1') {
        const note = err.match(/^QM_FORM_ERROR ([^\r\n]+)$/m)?.[1];
        if (note) return rej(new Error(note));
      }
      if (code !== 0) return rej(new Error(`探针 exit=${code}（原文末段）：\n${String(err).slice(-600)}`));
      try { res(ad.parse(out)); } catch (e) { rej(new Error('探针输出解析失败: ' + e.message)); }
    });
    ch.on('error', e => rej(e));
  });
}

export async function probe(plat, extraEnv = {}) {
  const key = ALIAS[String(plat || '').trim()] || String(plat || '').trim();
  if (key === '七猫' && extraEnv.L1_PROBE_SESSION) {
    return runSpec({file:'qm-env.mjs',args:[],env:{QM_LIST_FORM:'1', QM_RESET:'1'},parse:JSON.parse}, extraEnv);
  }
  if (key === '知乎' && (extraEnv.L1_PROBE_SESSION || process.env.YIFEN_EDITION === 'windows-customer')) {
    const {zhCandidates} = await import('./zh-candidates.mjs');
    return zhCandidates(extraEnv, false);
  }
  const ad = ADAPTERS[key];
  if (!ad) return Promise.reject(new Error(`探针未接线: ${plat}（已接：${Object.keys(ADAPTERS).join('/')}；其余平台先手动填，接线后重跑 --probe）`));
  return runSpec(ad, extraEnv);
}
/** 小程序候选探针（2026-11-14 v3；零写入）。点众/九州=L1 不绑小程序 → 显式拒（档管理置灰固定）
 *  2026-11-16 账号优先探针：返回 {cands, whoami}（whoami=当前登录身份，供 panel 核验在指定账号中）。 */
export async function probeMiniapp(plat, extraEnv = {}) {
  const key = ALIAS[String(plat || '').trim()] || String(plat || '').trim();
  if (key === '知乎' && (extraEnv.L1_PROBE_SESSION || process.env.YIFEN_EDITION === 'windows-customer')) {
    const {zhCandidates} = await import('./zh-candidates.mjs');
    return zhCandidates(extraEnv, true);
  }
  const ad = MINIAPP_ADAPTERS[key];
  if (!ad) {
    if (key === '点众') return Promise.reject(new Error('小程序枚举不适用: 点众（账号与小程序捆绑——走 probeAcct 账号枚举由账号带出小程序，无自由候选）'));
    return Promise.reject(new Error(`小程序枚举未接线: ${plat}（已接：${Object.keys(MINIAPP_ADAPTERS).join('/')}）`));
  }
  const r = await runSpec(ad, extraEnv);
  return Array.isArray(r) ? { cands: r, whoami: '' } : r;
}
/** 账号绑定枚举探针（2026-11-14 点众令；零写入 authswitch 列表）→ [{账号,昵称,小程序}] */
export function probeAcct(plat, extraEnv = {}) {
  const key = ALIAS[String(plat || '').trim()] || String(plat || '').trim();
  const ad = ACCT_ADAPTERS[key];
  if (!ad) return Promise.reject(new Error(`账号枚举未接线: ${plat}（已接：${Object.keys(ACCT_ADAPTERS).join('/')}）`));
  return runSpec(ad, extraEnv);
}

// ── CLI：node runner/params-probe.mjs <平台> ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  probe(process.argv[2]).then(c => {
    console.log(JSON.stringify(c, null, 1));
    process.stdout.write('', () => process.exit(0));
  }).catch(e => { console.error('⛔ ' + (e && e.message || e)); process.exit(1); });
}
