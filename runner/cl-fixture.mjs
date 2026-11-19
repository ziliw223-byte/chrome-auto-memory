#!/usr/bin/env node
// runner/cl-fixture.mjs —— 提交模板 fixture 一键取证器 v2（2026-11-18 终极根治版）
//
// 根治终局：thin = buildThin(cfg)（runner/cfg2thin.mjs）——UI 序列化变换已完整逆向，A/B 两对真值 **0 差异**验证；
//   fat = thin + cfg 真值搬运（audience 全量行 + titlePackage；A 金标准逐键一致）；
//   全程**零 UI 交互、零渲染依赖**：一条 strategyDetail API 拉 cfg 即出 fixture，低内存机渲染卡死问题彻底消失。
//
// 用法: node runner/cl-fixture.mjs <port> <strategyId> <书名> [--tpl 常规番茄-B]
//   产物: runner/tmp/cl-submit-tpl-<tpl>.json（CL_SUBMIT_TPL 同名即生效）
//   收口: chainCore --dry 端到端验收（preview ok 50 项目 + checkUnique ok = 服务端接受）
// 退出码: 0 成功／2 用法／3 登录不可救／4 cfg/真值来源缺失／5 dry 验收未过
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildThin } from './cfg2thin.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(HERE, 'tmp');
const NODE = process.execPath;
const [, , portArg, sidArg, bookNameArg, ...rest] = process.argv;
const PORT = +(portArg || 9225);
const SID = String(sidArg || '');
const BOOK = String(bookNameArg || '');
const TPL_KEY = String((rest.includes('--tpl') ? rest[rest.indexOf('--tpl') + 1] : '') || `常规番茄${SID ? '-S' + SID : ''}`);
if (!SID || !BOOK) { console.error('用法: cl-fixture <port> <strategyId> <书名> [--tpl 常规番茄-B]'); process.exit(2); }
const OUT = path.join(TMP, `cl-submit-tpl-${TPL_KEY}.json`);
const L = s => console.log('[fixture] ' + s);

async function connectPage() {
  const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
  const t = pages.find(p => /toutiao-oc\/batch/.test(p.url || '')) || pages.find(p => /cl\.mobgi\.com/.test(p.url || '')) || pages[pages.length - 1];
  if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const ev = async (expr, ms = 30000) => {
    const r = await Promise.race([
      new Promise(r2 => { const i = ++id; pend.set(i, r2); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); }),
      new Promise(r2 => setTimeout(() => r2({ timeout: true }), ms)),
    ]);
    return r.result?.result?.value !== undefined ? r.result.result.value : '__timeout__';
  };
  return { ws, ev };
}

// ── ① 会话预备：口拉起 → 单标签创编页 → 掉登续登（API 调用只需活会话，不挑渲染）──
async function prep() {
  try { execSync(`curl -s --max-time 5 http://127.0.0.1:${PORT}/json >/dev/null`); } catch {
    L(`口 ${PORT} 不可达 → ensure-port 拉起`);
    spawnSync(NODE, [path.join(HERE, 'ensure-port.mjs'), String(PORT)], { timeout: 120000 });
    await new Promise(r => setTimeout(r, 4000));
  }
  execSync(`curl -s -X PUT --max-time 8 "http://127.0.0.1:${PORT}/json/new?https://cl.mobgi.com/promotion/ad/toutiao-oc/batch" >/dev/null`);
  await new Promise(r => setTimeout(r, 6000));
  // 登录并入 fetchCfg 重试环（见 -10002 才登）——单独预登偶发挂死在冷页态上（2026-11-18 实锤）
}

// 登录（120s 封顶，挂死换轮）
function tryLogin() {
  const login = path.join(TMP, 'mobgi-login.mjs'); // ⚠ 必须 runner/tmp/
  if (!fs.existsSync(login)) return;
  const r = spawnSync(NODE, [login, String(PORT)], { encoding: 'utf8', timeout: 120000 });
  L('login-rc=' + (r.status ?? '?'));
}

// ── ② 拉策略 cfg（唯一数据源）──
// 2026-11-18 实锤：登录着陆页的会话初始化未跑完就关标签 → API 恒 -10002；登录后禁关标签，
//   仅 __timeout__（渲染卡死）才重置页重试；-10002 → 续登（不动标签）后重试。
async function fetchCfgOnce(resetTabs) {
  if (resetTabs) {
    try {
      const pages = JSON.parse(execSync(`curl -s --max-time 5 http://127.0.0.1:${PORT}/json`, { encoding: 'utf8' }));
      for (const p of pages.filter(x => x.type === 'page')) execSync(`curl -s --max-time 5 "http://127.0.0.1:${PORT}/json/close/${p.id}" >/dev/null`);
    } catch {}
    await new Promise(r => setTimeout(r, 2000));
    execSync(`curl -s -X PUT --max-time 8 "http://127.0.0.1:${PORT}/json/new?https://cl.mobgi.com/promotion/ad/toutiao-oc/batch" >/dev/null`);
    await new Promise(r => setTimeout(r, 6000));
  }
  const c = await connectPage(); if (!c) throw new Error('无页面（会话未起）');
  const raw = String(await c.ev(`(async()=>{
    const ls=JSON.parse(localStorage.getItem("login_user")||"{}");
    const h={"client-user":String(ls.user_id||""),"ff-request-id":String(Date.now()),"Content-Type":"application/json"};
    const r=await fetch("https://cli1.mobgi.com/Toutiao/OcBatch/strategyDetail",{method:"POST",headers:h,credentials:"include",body:${JSON.stringify(JSON.stringify({ id: Number(SID) }))}});
    return await r.text();
  })()`, 45000));
  c.ws.close();
  if (!raw || raw === '__timeout__') { const e = new Error('ev 超时/空（' + String(raw).slice(0, 20) + '）'); e.kind = 'timeout'; throw e; }
  const j = JSON.parse(raw);
  if (j && j.code === -10002) { tryLogin(); const e = new Error('会话失效，已触发续登（不动标签）'); e.kind = 'login'; throw e; }
  if (!j || j.code !== 0 || !j.data || !j.data.configAreaData) throw new Error('strategyDetail 非成功响应：' + raw.slice(0, 120));
  return j.data.configAreaData;
}
async function fetchCfg() {
  let last, needReset = false;
  for (let k = 1; k <= 4; k++) {
    try { return await fetchCfgOnce(needReset); } catch (e) { last = e; needReset = e.kind === 'timeout'; L('fetchCfg 第' + k + '轮失败：' + String(e.message || e).slice(0, 100)); }
  }
  throw Object.assign(new Error('fetchCfg 多轮未过：' + String(last && last.message || last)), { exit: 4 });
}

// ── ③ 构造 fixture：thin=cfg2thin（0 差异验证）；fat=thin + cfg 真值搬段（A 金标准逐键一致）──
function buildFixture(thin, cfg) {
  const fat = JSON.parse(JSON.stringify(thin));
  if (cfg.targetingConfig && Array.isArray(cfg.targetingConfig.selectedPackages)) {
    fat.audience_config = fat.audience_config || {};
    fat.audience_config.selected_packages = JSON.parse(JSON.stringify(cfg.targetingConfig.selectedPackages));
  } else throw Object.assign(new Error('cfg.targetingConfig.selectedPackages 缺——audience 展开段无真值来源，禁构造'), { exit: 4 });
  if (cfg.titleConfig && cfg.titleConfig.titlePackage !== undefined) {
    fat.title_config = fat.title_config || {};
    fat.title_config.titlePackage = JSON.parse(JSON.stringify(cfg.titleConfig.titlePackage));
  } else throw Object.assign(new Error('cfg.titleConfig.titlePackage 缺——禁构造'), { exit: 4 });
  return {
    extractedAt: new Date().toISOString(),
    source: `cl-fixture.mjs v2 sid=${SID}（thin=cfg2thin 构造 A/B 双对 0 差异；fat audience/titlePackage=cfg 真值搬运；素材三桶=运行时重写）`,
    meta: { strategyId: SID, book: BOOK },
    thin, fat,
  };
}

// ── ④ dry 端到端验收（五变量取 cfg 真值 + 真实素材；preview ok=服务端接受）──
// materials=运行时人工闸变量（cfg 里没有）——验收取一个真实素材喂入（cl-matsearch 检索→entry 33 字段条目）
function pickMaterialFile() {
  const s = spawnSync(NODE, [path.join(HERE, 'cl-matsearch.mjs'), String(PORT), 'search', BOOK], { encoding: 'utf8', timeout: 120000 });
  let name = '', id = '';
  try {
    const j = JSON.parse(String(s.stdout || '').trim().split('\n').filter(Boolean).pop() || '{}');
    const c = (j.candidates || [])[0];
    if (c) { name = c.material_name; id = String(c.material_id); }
  } catch {}
  if (!id) return null;
  const e = spawnSync(NODE, [path.join(HERE, 'cl-matsearch.mjs'), String(PORT), 'entry', id], { encoding: 'utf8', timeout: 120000 });
  try {
    const j = JSON.parse(String(e.stdout || '').trim().split('\n').filter(Boolean).pop() || '{}');
    if (j && j.entry) {
      const f = path.join(TMP, `cl-fixmat-${id}.json`);
      fs.writeFileSync(f, JSON.stringify([j.entry]));
      L('验收素材：' + name);
      return f;
    }
  } catch {}
  return null;
}
function dryValidate(cfg) {
  const ml = cfg.microLink || {};
  const env = {
    ...process.env,
    CL_SUBMIT_TPL: OUT,
    CL_SUBMIT_NC: String(((cfg.namingRuleConfig || {}).list || [{}])[0].projectName || '【取证】'),
    CL_SUBMIT_PRODUCTS: JSON.stringify(cfg.selectedProducts || []),
    CL_SUBMIT_AWEMES: JSON.stringify((cfg.selectedAwemes || []).map(a => ({ aweme_id: a.aweme_id, aweme_name: a.aweme_name }))),
    CL_LINK: ml.autoPath ? `${ml.autoPath}?${ml.autoParams || ''}` : '',
  };
  const matFile = pickMaterialFile() || '-';
  const r = spawnSync(NODE, [path.join(HERE, 'cl-submit-api.mjs'), '--dry', String(PORT), BOOK, matFile, SID], { env, encoding: 'utf8', timeout: 300000 });
  process.stdout.write(r.stdout || '');
  const ok = /preview ok/.test(r.stdout || '') && /checkUnique ok/.test(r.stdout || '');
  if (!ok) process.stderr.write(r.stderr || '');
  return ok ? 0 : 5;
}

// ── 主流程（零 UI 交互）──
try {
  await prep();
  const cfg = await fetchCfg();
  L(`cfg 到手（${Object.keys(cfg).length} 键）`);
  const thin = buildThin(cfg);
  L(`thin 构造完成（${Object.keys(thin).length} 键，cfg2thin 双对 0 差异验证）`);
  fs.writeFileSync(OUT, JSON.stringify(buildFixture(thin, cfg)));
  L(`fixture 落盘 ${OUT}`);
  const rc = dryValidate(cfg);
  if (rc) { console.error('[fixture] ❌ dry 验收未过（preview/checkUnique 未全绿）'); process.exit(rc); }
  L('✅ 取证完成并验收通过——CL_SUBMIT_TPL 指向该文件即可真发');
} catch (e) {
  console.error('[fixture] 失败：' + String((e && e.message) || e));
  process.exit(e.exit || 1);
}
