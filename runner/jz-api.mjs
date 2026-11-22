#!/usr/bin/env node
// 九州一阶段 · 纯 API 跑手 —— 2026-10-21 作者令接入（open.duanju.com 后台）
//
// 背景：九州原是「唯一无浏览器跑手的人工交接平台」（jz-l1.mjs 读 second.html 产出的交接文件）。
//       2026-10-21 作者给出后台 https://open.duanju.com/admind/login.html 并人工微信扫码登录，
//       命令「按照七猫平台的纯api角度冒烟完成」→ 本跑手把一阶段改成纯 API（无签名无加密，两个自定义头）。
//
// 架构（实测逆向自前端 bundle，2026-10-21）：
//   ① SSO：POST /v1/agent.platform/generate/token  (service=AuthSSO)
//        body={app_id:"79", user_id, undid, open_id} → data.token
//      **A/B 共存一个实例的关键**：app_id 恒为 "79"（平台级），只差 user_id
//        A=22259（悬镜看书）／B=24586（御览看书）→ 两个 token 天然隔离（各自只看到自己的模板）
//      undid/open_id = 作者微信扫码登录后 login.html URL 带的参数，落盘 runner/config-jz.json
//   ② 业务接口（service=JXzj_BooKshOp，baseURL=https://open.duanju.com）：
//        查书   POST /admin/book/index          → data[0].uuid(=book_uid)/chapters/words/sort_name
//        模板   POST /admin/put/link/template/index → 按 id 命中校验
//        查重   POST /admin/put/link/index      按 ad_id
//        创建   POST /admin/put/link/create
//        回查   POST /admin/put/link/index      按 ad_id
//      鉴权头：X-JiuZhou-Authorization=<token> + X-JiuZhou-Service=<service>；无签名无 CSRF
//   ③ 投放路径（configure-hLJwUKss.js 逆向）：
//        query = `linkType=<template.put_channel>&linkId=<link_id>`（抖音再加 &book_id=<bytedance_book_id>）
//        path  = wx 小程序 "pages/index/index" ／ tt "pages/novel_plugin/index"
//        fullPath = path + "?" + query   ← 这就是「复制投放路径」，也是 L4 的推广链接（pages/ 开头）
//
// 用法：
//   node runner/jz-api.mjs "书名"                 （真跑：查书→校验→建链→回查→吐契约）
//   JZ_NO_SUBMIT=1 node runner/jz-api.mjs "书名"  （零写入冒烟：只查书/校验模板/打印 payload，不 POST create）
//   ACCOUNT=B node runner/jz-api.mjs "书名"       （B 账号=御览看书；缺省 A=悬镜看书）
//
// 固定口径（2026-10-21 作者令）：
//   广告名称 = **抖小-汪自立-书名（A，2026-11-02 渠道名前缀改版，六平台统一）**／ **抖小-向子龙-书名（B，同日改版，原一类 微小-向子龙 作废）**  ← 同 account.mjs chanName
//   卡点 pay_episode 缺省 5（JZ_PAY_EPISODE 可覆盖）
//   金额 pay_amount  = A 400 / B 200（config-jz.json users[].pay_amount，JZ_PAY_AMOUNT 可覆盖）
//   回传模板 = **走 l1-params.json**（2026-11-02 起）：A std 标1=抖大A-wzl(6623)／标2=抖大B-wzl(6624)（本跑手恒取标1）／ B 6425 xzl-微小-卡50%（按 id 命中 + 名称校验，不符 exit 4）；旧 A=6260 wzl-微大-卡50% 随悬镜账号作废
//   ad_id = `${Unix秒}${4个随机字母}`（复刻前端 Jwe()；正则 ^[a-zA-Z0-9]{1,25}$）
//
// 契约（stdout 单行中文 JSON；进度/诊断日志全走 stderr，禁混 stdout）——**逐键同 jz-l1.mjs**：
//   账号/命名码/推广ID/推广链接/启动页面/启动参数/首个付费章/标号/男女频（九键）
//   映射：推广ID=link_id ／ 推广链接=fullPath（pages/ 开头）／ 首个付费章=pay_episode
//   启动页面/启动参数=fullPath 按首个 ? 拆的两段（2026-11-03 作者令「下次拆开来」）；
//   推广链接键保留不动（网关 parseL1Output/promoteUrl 只读它，新增两键为附加键零扰动）
//        标号=JZ_MARK（缺省 **1**，2026-10-21 作者令「默认1即可」；⚠️ 与卡点/金额无推导关系）
//
// 退出码：0 成功／2 用法错／3 SSO 或接口异常／4 书未命中或模板未命中／5 创建失败（回查未命中）／6 非法响应

import fs from 'node:fs';
import { readRunContext } from './acc-set-context.mjs';
import { assertJzMiniappIdentity } from './jz-identity.mjs';
import { verifyJzTicket } from './jz-ticket.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ncBook } from './nc.mjs';
import { holder, edan, chanName, nc, l1NbTplOf, assertDNotRunning } from './account.mjs';
import { l1Recharge, l1Chain, l1Deploy } from './l1-params.mjs'; // 2026-11-02 三参数真源（九州回传=充值同模板，一处覆盖两用）；l1Chain=2026-11-09 客户机按链金额；l1Deploy=2026-11-13 deploy 卡点/金额（客户机恒 undefined=零变化）
import { customerMode } from './account-params.mjs'; // 2026-11-09 客户机按链金额（作者拍板「小改跑手按链取值」）：缺值停问禁回落作者值
import { l1ShouldReuse, l1AgeH, l1AdIdTsMs } from './l1dup.mjs';
assertDNotRunning('jz-api'); // D 未回填 → exit 4（禁用 A 的 user_id/模板/金额跑 D；D 段九州=9370 有头）

const RUNNER = path.dirname(fileURLToPath(import.meta.url));
const log = (...a) => console.error(...a);
const die = (code, msg) => { log(msg); process.exit(code); };

let BOOK = String(process.argv[2] || '').trim().replace(/^《|》$/g, '');
// 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名可空，但必须给 JZ_BOOK_UID/JZ_BOOK_ID
//   → 查书段按 ID 直查反查书名（命名码/AD_NAME 全用反查名）；反查不到 = exit 4 停问，禁拿ID当书名
const JZ_UID = String(process.env.JZ_BOOK_UID || process.env.JZ_BOOK_ID || '').trim();
// ⛔ 2026-11-10 根治（作者令「123都做」）：原闸未豁免 JZ_LIST_TPL → 用法闸(L65) 先 die(2)，
//   枚举分支(L179)永远到不了，只读档形同虚设（实测 JZ_LIST_TPL=1 只回用法行）。
//   豁免口径同 dz DZ_LIST_TPL / zh ZH_LIST_OPT / sw SW_LIST_TPL（书名可省、零写入）。
const JZ_LIST_ON = /^(1|true|yes)$/i.test(process.env.JZ_LIST_TPL || '');
// 2026-11-14 档管理·九州小程序探针（作者令「九州取消固定小程序，改探针选择」）：JZ_LIST_APP=1 只读枚举书城清单（零写入）
const JZ_APP_ON = /^(1|true|yes)$/i.test(process.env.JZ_LIST_APP || '');
if (!BOOK && !JZ_UID && !JZ_LIST_ON && !JZ_APP_ON) die(2, '用法: node runner/jz-api.mjs "<书名>"（JZ_NO_SUBMIT=1 零写入冒烟；ACCOUNT=B 走御览看书）；或书名传空 + JZ_BOOK_UID=<uuid> 按ID反查书名；或 JZ_LIST_TPL=1 只读枚举模板候选表；或 JZ_LIST_APP=1 只读枚举书城（小程序）清单');

const ACC = process.env.ACCOUNT === 'D' ? 'D' : (/^(C)$/i.test(process.env.ACCOUNT || '') ? 'C' : (process.env.ACCOUNT === 'B' ? 'B' : 'A')); // 2026-10-23 三账号 C（阁楼看书 23726）；原两档逻辑会把 C 静默归 A=串档风险；2026-10-23 +D 显式（防静默归 A）
// 2026-10-21 TIER 轴：九州**一类/二类平台参数完全同值**（**2026-11-02 换号：A=都视故事会/user_id 21534、模板走 l1-params std 标1=6623 抖大A-wzl**、
//   B=御览看书 模板 6425 `xzl-微小-卡50%`；《一类账号配置.txt》九州行给的正是 `6425-xzl-微小-卡50%`，
//   小程序两档同值 `MINIAPP_T1_B.九州=御览看书`）→ 本跑手**不换值**，只记录档位供台账/日志追；
//   档位差异全在 L4 创量模板前缀（cl-run4 走 account.tplPrefix()，已档位感知）。禁编造：不臆造不存在的档位分支。
const TIER = String(process.env.TIER || '1') === '2' ? '2' : '1';
log(`档位: ${TIER === '2' ? '二类' : '一类'}（九州平台参数两档同值，差异在 L4 创量模板前缀）`);
const NO_SUBMIT = /^(1|true|yes)$/i.test(process.env.JZ_NO_SUBMIT || '');
const BASE = 'https://open.duanju.com';
const SVC_BIZ = 'JXzj_BooKshOp', SVC_SSO = 'AuthSSO';

log('[stage] start');
log(`── 九州一阶段·纯API（账号${ACC}${ACC === 'A' ? '·都视故事会' : ACC === 'C' ? '·阁楼看书' : ACC === 'D' ? '·D主体待回填' : '·御览看书'}${NO_SUBMIT ? '·零写入冒烟' : ''}）：《${BOOK}》 ──`); // 2026-11-02 A 换号（悬镜→都视，真源 config users.A.name）

// ── SSO 会话参数（凭据：chmod 600，禁回显）────────────────────────────────
const isolatedJz = process.env.JZ_SESSION_FILE ? JSON.parse(fs.readFileSync(process.env.JZ_SESSION_FILE,'utf8')) : null;
let verifiedBusiness = null;
if (isolatedJz) {
  try { verifiedBusiness = await verifyJzTicket(isolatedJz); } catch { die(3, 'jz-ticket-invalid'); }
}
const cfgPath = path.join(RUNNER, 'config-jz.json');
if (!isolatedJz && !fs.existsSync(cfgPath)) die(3, `缺 config-jz.json（${cfgPath}）—— 需作者微信扫码登录后从 login.html URL 取 undid/open_id`);
let CFG;
try { CFG = isolatedJz ? {...isolatedJz,users:{[ACC]:{}}} : JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^﻿/, '')); }
catch (e) { die(3, `config-jz.json 非法 JSON: ${e.message}`); }
const U = (CFG.users || {})[ACC];
if (!isolatedJz && (!U || !U.user_id)) die(3, `config-jz.json 缺 users.${ACC}（需 user_id）`);
// ── 2026-11-02 l1-params.json 覆盖（三参数真源；std 模板=回传+充值同模板，九州唯一例外口径不变；缺文件=原值零变化）──
const MARK = String(process.env.JZ_MARK || '1').trim();
if (MARK !== '1' && MARK !== '2') die(2, `JZ_MARK 非法: ${MARK}（仅 1 或 2）`);
// 候选刷新发生在首次选择模板之前，只需检查已登录的业务身份。
const needsTemplate = !JZ_LIST_ON && !JZ_APP_ON;
const _l1std = needsTemplate ? l1Recharge('九州', ACC, 'std', MARK) : null; // 2026-11-09 两档生效：按 JZ_MARK 切充值模板（标1/标2）
if (_l1std && _l1std.id) { U.template_id = _l1std.id; U.template_name = _l1std.name; }
// ── 2026-10-24 两链拆分：NB 链（网关注入 L1_CHAIN=nb）充值换 NB 模板·2026-11-03=抖汐-xzl 6633（真源 account.L1_NB_TPL）──
//   回传=与常规一致不在此处动；未回填 → exit 4 停问作者，**禁回落常规充值**（作者令）
//   九州=**回传也走同一模板**（作者令「仅九州例外：回传也走 zl-超超小 模板」）→ 整个覆盖 template_id/name。
//   ⚠️ 就地改 U 只影响本次进程内存，不写回 config-jz.json。名称按枚举档实测：2026-11-03 起 A/B 两侧均叫「抖汐-xzl」(6633)。
if (needsTemplate && process.env.L1_CHAIN === 'nb') {
  const nbId = l1NbTplOf('九州', ACC);
  if (!nbId) { console.error('STOP: 九州 NB 链模板未回填（account.L1_NB_TPL.九州）→ 停问作者，禁回落常规模板'); process.exit(4); }
  const _l1nb = l1Recharge('九州', ACC, 'nb', 1); // 2026-11-02 l1-params 优先（id+name 同源；缺文件回落 nbId+固定名）
  U.template_id = (_l1nb && _l1nb.id) || nbId; U.template_name = (_l1nb && _l1nb.name) || '抖汐-xzl';
  log(`NB 链：回传模板覆盖 → ${U.template_id}「${U.template_name}」（九州回传同模板）`);
}
if (!verifiedBusiness && (!CFG.undid || !CFG.open_id)) die(3, 'config-jz.json 缺 undid/open_id（微信授权产物，失效需重新扫码登录）');
if (verifiedBusiness && JZ_APP_ON) {
  const currentContext=readRunContext();
  if(currentContext){if(currentContext.platform!=='九州')die(4,'jz-context-platform-mismatch');try{assertJzMiniappIdentity(verifiedBusiness.identity.wechatAppId,currentContext.entry.plats?.九州?.idAnchor)}catch(error){die(4,error.message)}}
  const full = verifiedBusiness.identity.name, index = full.indexOf('-'), name = index > 0 ? full.slice(index + 1) : full;
  console.log(JSON.stringify({ 小程序: [{ 名: name }], whoami: verifiedBusiness.identity.wechatAppId, 范围: '当前已验证业务小程序' }));
  process.stdout.write('', () => process.exit(0)); await new Promise(() => {});
}

// ── 2026-11-14 档管理·书城（小程序）清单枚举档（作者令「九州取消固定小程序，改探针选择」）────────
//   JZ_LIST_APP=1 → POST /v1/agent.platform/list（契约取自 login.html 内联 JS：header X-JiuZhou-Service: AuthSSO、
//   body {open_id,undid}、响应 data.apps[].users[].name=书城名如「抖音-都视故事会」）→ 剥「平台-」前缀去重
//   → stdout 单行 {小程序:[{名}]} 后 exit 0（零写入；L4 cl-run4 按裸名匹配创量小程序）。
//   ⚠️ 该接口验微信回跳票据（open_id/undid+time，实测 ~1~2h 过期；失效回 ErrorUserAuth「链接失效」）：
//     成功 → 刷新缓存 tmp/jz-apps-cache.json；票据失效 → 回落缓存吐候选（stderr 警示）；
//     无缓存 → exit 3 停问作者在 9250 重新扫码（禁猜候选、禁空表放行）。
if (JZ_APP_ON) {
  const CACHE = isolatedJz ? process.env.JZ_SESSION_FILE+'.apps.json' : path.join(RUNNER, 'tmp', 'jz-apps-cache.json');
  const strip = n => { const s = String(n || '').trim(); const i = s.indexOf('-'); return i > 0 ? s.slice(i + 1) : s; }; // 「抖音-都视故事会」→「都视故事会」
  const pick = j => {
    const seen = new Set(); const out = [];
    for (const a of ((j && j.data && j.data.apps) || [])) {
      for (const u of (a.users || [])) {
        const nm = String(u.name || '').trim();
        if (!nm || nm === 'Other accounts') continue; // 页面同款占位行（disable）不算书城
        const b = strip(nm);
        if (b && !seen.has(b)) { seen.add(b); out.push({ 名: b }); }
      }
    }
    return out;
  };
  let list = null, err = '';
  try {
    const r = await fetch(BASE + '/v1/agent.platform/list', { method: 'POST', headers: { 'X-JiuZhou-Service': SVC_SSO, 'Content-Type': 'application/json' }, body: JSON.stringify({ open_id: CFG.open_id, undid: CFG.undid }), signal: AbortSignal.timeout(60000) });
    const t = await r.text();
    let j = null; try { j = JSON.parse(t); } catch { /* 非 JSON 落 err */ }
    if (r.status >= 200 && r.status < 300 && j && j.data) list = pick(j);
    else err = `HTTP ${r.status} ${String(t).slice(0, 160)}`;
  } catch (e) { err = String((e && e.message) || e); }
  if (list && list.length) {
    try { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify({ at: new Date().toISOString(), 小程序: list }, null, 1)); } catch { /* 缓存写失败不阻断本次出参 */ }
    console.log(JSON.stringify({ 小程序: list }));
    process.stdout.write('', () => process.exit(0));
    await new Promise(() => {}); // 竞态护栏：阻断顶层主流程继续（exit 回调前禁入查书/建链段）
  }
  let cached = null;
  try { cached = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* 无缓存 */ }
  if (cached && Array.isArray(cached.小程序) && cached.小程序.length) {
    log(`[JZ_LIST_APP] 实时清单失败（${err}）→ 回落缓存（${cached.at || '?'}）；要刷新请作者在 9250 重新扫码后重试`);
    console.log(JSON.stringify({ 小程序: cached.小程序, 缓存: true, 缓存时间: cached.at || '' }));
    process.stdout.write('', () => process.exit(0));
    await new Promise(() => {}); // 竞态护栏：同上
  }
  die(3, `九州书城清单获取失败且无缓存（${err}）——微信回跳票据已过期，需作者在 9250 页面重新扫码后重试（禁猜候选）`);
}

// ── HTTP ────────────────────────────────────────────────────────────────
// 2026-10-27 修（batch-20261027-1453 t5/t6 双本 exit3「SSO fetch failed」实锤）：
//   open.duanju.com 从执行机 connect 实测 11~20s 级慢链路，网络级瞬时失败（fetch failed/
//   ETIMEDOUT/UND_ERR_CONNECT_TIMEOUT）一次抖动就毙整本 → 对齐 cl-run4 clFetch 口径：
//   **仅网络级异常**自愈重试 ≤2 次（3s/6s 退避 + 60s AbortSignal 上限）；HTTP/业务失败
//   照旧不重试；⑥创建段 retries=0 但改 **回查裁决 + 安全重发**（见 ⑥ 段注释，同日 batch-20261027-1625 t14 二修）。
//   单次请求超时 JZ_HTTP_TIMEOUT（缺省 60s，慢链路 connect 20s 级仍放行）。
//   soft=true（仅创建段用）：网络异常重试耗尽 / 业务失败 → **throw 不 die**，交调用方走回查裁决。
const HTTP_TO = +(process.env.JZ_HTTP_TIMEOUT || 60000);
const isNetErr = e => /fetch failed|ETIMEDOUT|ECONNRESET|UND_ERR|socket hang up|aborted/i.test(String(e && e.message || e));
const call = async (url, { method = 'POST', svc = SVC_BIZ, token = '', body, retries = 3, soft = false } = {}) => {
  const h = { 'X-JiuZhou-Service': svc };
  if (token) h['X-JiuZhou-Authorization'] = token;
  if (body != null) h['Content-Type'] = 'application/json';
  // 2026-10-27 根治二修（作者令「根治，出现了好多次」；batch-20261027-1814 t12「重试2次仍失败」实锤）：
  //   3s/6s 线性退避总窗口仅 9s，盖不住批跑 Chrome 冷启负载高峰（复刻实测 20~40s，connect max 10.5s 撞穿
  //   undici 10s 线）→ 退避改 [4s,8s,15s]（总窗口 ~40s，默认 retries 2→3）。创建段仍由调用方传 retries=0
  //   （回查裁决+安全重发另治），软失败 soft 语义不变。
  const BACKOFF = [4000, 8000, 15000];
  let r;
  for (let att = 0; ; att++) {
    try { r = await fetch(BASE + url, { method, headers: h, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(HTTP_TO) }); break; }
    catch (e) {
      if (!isNetErr(e) || att >= retries) {
        const msg = `网络异常 ${url}: ${e.message}${att ? `（已重试 ${att} 次）` : ''}`;
        if (soft) throw new Error(msg);
        die(3, msg);
      }
      const wait = BACKOFF[att] || 15000;
      log(`  [网络重试] ${url}: ${e.message} → ${wait / 1000}s 后重发 ${att + 1}/${retries}`);
      await new Promise(rs => setTimeout(rs, wait));
    }
  }
  if (r.status === 401) die(3, `401 未授权 ${url} —— undid/open_id 可能已过期，需作者重新扫码登录并更新 config-jz.json`);
  let j; try { j = await r.json(); } catch { die(6, `${url} 响应非 JSON（HTTP ${r.status}）`); }
  // 成功判据与前端拦截器逐字对齐（index bundle）：/^2/.test(code) || code==="ok" || code===0
  //   ⚠️ 2026-10-21 实测踩坑：/admin/put/link/create 成功返回 code=201 msg=success，
  //      首版只认 200/'ok'/0 → 把成功判成业务失败（exit 3）。故必须按 /^2/ 放行。
  if (!(/^2/.test(String(j.code)) || j.code === 'ok' || j.code === 0)) {
    const msg = `${url} 业务失败: code=${j.code} msg=${j.message || j.msg || ''}`;
    if (soft) { const err = new Error(msg); err.biz = true; throw err; }
    die(3, msg);
  }
  return j;
};

if (verifiedBusiness) {
  const actual=verifiedBusiness.identity, full=actual.name, index=full.indexOf('-'), name=index>0?full.slice(index+1):full;
  const wanted=String(process.env.JZ_APP_NAME||readRunContext()?.entry.plats?.九州?.miniapp||'').trim();
  if (!wanted || wanted !== name) die(4, '独立业务会话小程序未精确命中，请选择本会话小程序');
  U.user_id=actual.id; U.name=actual.name; U.miniapp_app_id=actual.wechatAppId; CFG.platform_app_id=actual.appId;
}
// ── ① SSO 换 token ───────────────────────────────────────────────────────
log('[stage] login');
log(`[1/6] SSO 换 token（user_id=${U.user_id} ${U.name}）…`);
const tokRes = verifiedBusiness ? null : await call('/v1/agent.platform/generate/token', { svc: SVC_SSO, body: { app_id: String(CFG.platform_app_id || '79'), user_id: String(U.user_id), undid: CFG.undid, open_id: CFG.open_id } });
const TOKEN = verifiedBusiness ? isolatedJz.token : tokRes?.data?.token;
if (!TOKEN) die(3, `SSO 未返回 token: ${JSON.stringify(tokRes).slice(0, 200)}`);
log(`     token OK（${TOKEN.length} 字符，不回显）`);

// ── ①.5 登录态身份核验（真正的 A/B 剥离闸）────────────────────────────────
//   前端建链时 app_id 取的是登录态 wechat_app_id（store setUserInfo ← /v1/user/detail），
//   故此处必须核验实际 wechat_app_id 与 config 预期一致，防 token 与账号配置串档。
//   ⚠️ 模板的 app_id 字段与建链 app_id **无关**（实测 B 模板 6425 记的是悬镜 app_id，
//      但 B 御览账号确实用它建链——模板 app_id 只是建模板时的快照），故仅警告不阻断。
log('[1.5/6] 登录态身份核验…');
const ud = verifiedBusiness ? {data:{id:verifiedBusiness.identity.id,app_id:verifiedBusiness.identity.appId,name:verifiedBusiness.identity.name,wechat_app_id:verifiedBusiness.identity.wechatAppId}} : await call('/v1/user/detail', { svc: SVC_SSO, token: TOKEN, method: 'GET' });
const realName = ud?.data?.name || '', realWxApp = ud?.data?.wechat_app_id || '';
const selectedJzContext = readRunContext();
if (selectedJzContext) {
  if (selectedJzContext.platform !== '九州') die(4, 'jz-context-platform-mismatch');
  try { assertJzMiniappIdentity(realWxApp, selectedJzContext.entry.plats?.九州?.idAnchor); }
  catch (error) { die(4, String(error.message)); }
} // idAnchor = /v1/user/detail.wechat_app_id，平台小程序身份，不冒称user_id。
log(`     登录态: name=${realName} wechat_app_id=${realWxApp}`);
if (!selectedJzContext && U.miniapp_app_id && realWxApp && realWxApp !== U.miniapp_app_id) {
  die(4, `登录态小程序 ${realWxApp}（${realName}）≠ 账号${ACC}预期 ${U.miniapp_app_id}（${U.miniapp}）—— token 与账号配置串档，阻断`);
}
if (!realWxApp) log('     ⚠ user/detail 未回 wechat_app_id，跳过身份核验');

// ── 枚举档（2026-10-23 新增，同 fq-api `FQ_LIST_TPL` 先例）─────────────────
//   JZ_LIST_TPL=1 → 只拉本账号模板表打成 JSON 就 exit 0（零写入）。
//   用途：新账号回填 `users.<ACC>.template_id`——模板 ID 禁猜，必须从该账号模板表实测；
//   顺带回打登录态 wechat_app_id，供回填 `users.<ACC>.miniapp_app_id` 身份核验键。
if (JZ_LIST_ON) {
  const tl = await call('/admin/put/link/template/index', { token: TOKEN, body: { page: 1, page_size: 500 } });
  const list = (tl.data || []).map(x => ({ id: x.id, template_name: x.template_name, put_channel: x.put_channel }));
  console.log(JSON.stringify({ 账号: ACC, 登录态: realName, wechat_app_id: realWxApp, 模板数: list.length, 模板: list }, null, 1));
  // 同 emit 段口径（2026-10-30）：stdout 管道异步写，等排空再退防截断
  process.stdout.write('', () => process.exit(0));
  await new Promise(()=>{}); // stop before any book lookup or create while stdout drains
}

// ── ② 查书 ───────────────────────────────────────────────────────────────
log('[stage] search');
log(`[2/6] 查书《${BOOK}》…`);
// 2026-11-09 ID 直选（JZ_BOOK_UID〔别名 JZ_BOOK_ID〕，对齐 DZ_BOOK_ID/FQ_BOOK_ID 先例；2026-11-08 零写入探针
//   jz-idsearch-probe 实测：book/index 的 body.uuid= 是精确过滤〔book_id/book_uid 键被忽略、ID 当书名搜无效〕）——
//   给 ID → uuid 直查命中即取（跳过按名搜与同名禁猜；书名对照只 warn 不阻断，作者 ID 优先）；直查未中 → warn 回落按名搜旧口径（零猜测）。
let B = null;
if (JZ_UID) {
  const jd = await call('/admin/book/index', { token: TOKEN, body: { page: 1, page_size: 5, need_big_book: null, book_name: '', uuid: JZ_UID } });
  const jrows = jd.data || [];
  const jhit = jrows.find(x => String(x.uuid || x.book_id) === JZ_UID);
  if (jhit) {
    // 2026-11-09 纯ID行档：书名空 → 按ID反查书名（下游 AD_NAME/命名码/契约全用反查名，禁拿ID当书名）
    if (!BOOK) {
      BOOK = String(jhit.book_name || '').trim();
      if (!BOOK) die(4, `JZ_BOOK_UID=${JZ_UID} 直查命中但书行缺 book_name，反查不到书名 → 停问作者`);
      log(`     [ID反查] JZ_BOOK_UID=${JZ_UID} → 《${BOOK}》`);
    } else if (jhit.book_name !== BOOK) log(`     ⚠ [ID直选] 书名对照：JZ_BOOK_UID=${JZ_UID} 对应《${jhit.book_name}》≠ 请求名《${BOOK}》→ 以 ID 为准`);
    log(`     [ID直选] uuid=${JZ_UID} 直查命中 → 跳过按名搜`);
    B = jhit;
  } else {
    if (!BOOK) die(4, `JZ_BOOK_UID=${JZ_UID} 直查未命中（返回 ${jrows.length} 行）且纯ID行无书名可回落按名搜 → exit 4 停问`);
    log(`     [ID直选] JZ_BOOK_UID=${JZ_UID} 直查未命中（返回 ${jrows.length} 行）→ 回落按名搜旧口径`);
  }
}
if (!B) {
  // 2026-10-30 batch-20261030-1602 RCA：page_size=20 单页窗口=点众「检索窗口盲区」同型隐患（模糊 book_name 命中>20 条且目标排位靠后即假阴性 exit4）——
  //   扩到 500（与下方模板查询同口径）；满页仍无精确命中时打警告，禁静默下「无书」结论
  const bk = await call('/admin/book/index', { token: TOKEN, body: { page: 1, page_size: 500, need_big_book: null, book_name: BOOK } });
  const rows = bk.data || [];
  if (!rows.length) die(4, `内容库无此书《${BOOK}》（模糊检索 500 条窗口内 0 命中；书名含弯引号/全角空格请核对）`);
  const exact = rows.filter(x => x.book_name === BOOK);
  if (exact.length > 1) die(4, `同名书 ${exact.length} 本，禁猜：${exact.map(x => x.uuid).join(' / ')}`);
  B = exact[0] || rows[0];
  if (exact[0] === undefined && rows[0].book_name !== BOOK) log(`     ⚠ 无全名精确命中，取首条:《${rows[0].book_name}》(${rows[0].uuid})`);
  if (rows.length >= 500 && !exact.length) log(`     ⚠ book/index 回满 500 条窗口且无全名精确命中——书可能排在窗口外，勿据此断定「无书」`);
}
const uuid = B.uuid || B.book_id;
if (!uuid) die(6, `书行缺 uuid: ${JSON.stringify(B).slice(0, 200)}`);
log(`     命中 uuid=${uuid} 章节=${B.chapters} 字数=${B.words} 频道=${B.sort_name} 抖音书ID=${B.bytedance_book_id || '无'}`);

// ── ③ 校验回传模板（按 id 命中 + 名称/app 校验，防 A/B 串档）─────────────
const wantTpl = Number(U.template_id);
log('[stage] prep');
log(`[3/6] 校验回传模板 ${wantTpl}（${U.template_name}）…`);
const tpl = await call('/admin/put/link/template/index', { token: TOKEN, body: { page: 1, page_size: 500 } });
const T = (tpl.data || []).find(x => Number(x.id) === wantTpl);
if (!T) die(4, `模板 ${wantTpl}「${U.template_name}」不在账号${ACC}模板列表（共${(tpl.data || []).length}个）—— A/B 模板隔离，确认该模板属本账号`);
if (T.template_name !== U.template_name) log(`     ⚠ 模板名不符：实际「${T.template_name}」≠ 预期「${U.template_name}」`);
if (U.miniapp_app_id && T.app_id && T.app_id !== U.miniapp_app_id) log(`     ⚠ 模板 app_id=${T.app_id} ≠ 本账号小程序 ${U.miniapp_app_id}（模板 app_id 仅为建模板时快照，不影响建链，不阻断）`);
log(`     模板 OK id=${T.id}「${T.template_name}」put_channel=${T.put_channel} app_id=${T.app_id}`);

// ── ④ 组装 payload ───────────────────────────────────────────────────────
const _payRaw = U.pay_amount;
// 2026-11-09 客户机按链金额（作者拍板「小改跑手按链取值」）：l1 链节点可选 payAmount（如抖小=200/抖超超小=100）
//   优先于 config 标号档 U.pay_amount；作者机 l1 节点无此字段 → 原 U.pay_amount[标号] 路逐字节零变化。
//   客户模式两者皆缺 → 停问（禁回落作者值），作者机缺值仍走下方「JZ_PAY_AMOUNT 非法」原闸。
// 2026-11-13 deploy 接入：env > deploy.jz.payAmount.<acc>（插 env 之后、l1Chain 之前，设计 §3.1）> l1Chain > config-jz（缺段/客户机=原链零变化）
const _payNode = l1Chain('九州', ACC, process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {};
// 显式 env > 账户档 > deploy > config/跑手缺省；未填档字段时旧优先级不变。
const _epSrc = process.env.JZ_PAY_EPISODE || _payNode.payEpisode || l1Deploy('jz.payEpisode') || '5';
const PAY_EPISODE = parseInt(_epSrc, 10);
const _payV = process.env.JZ_PAY_AMOUNT || _payNode.payAmount || l1Deploy('jz.payAmount.' + ACC) || String((_payRaw && typeof _payRaw === 'object') ? (_payRaw[MARK] ?? '') : (_payRaw ?? ''));
if (customerMode() && !/^\d+$/.test(String(_payV))) die(2, `缺参数停问：account.json l1.platforms.九州.${ACC}.${process.env.L1_CHAIN === 'nb' ? 'nb' : 'std'} 缺 payAmount（客户金额禁回落作者值）`);
const PAY_AMOUNT = parseInt(_payV, 10); // 两档：pay_amount={1:100,2:200} 按标号（作者机旧口径；客户机按链 payAmount）
if (!Number.isInteger(PAY_EPISODE) || PAY_EPISODE < 1) die(2, `JZ_PAY_EPISODE 非法: ${_epSrc}`);
if (!Number.isInteger(PAY_AMOUNT) || PAY_AMOUNT < 1) die(2, `JZ_PAY_AMOUNT 非法: ${_payV}`);
const AD_NAME = chanName(BOOK, '九州');                 // A=抖小-汪自立-书名（1102）／ B=抖小-向子龙-书名（1102 渠道名前缀改版，原一类微小作废）
const AD_ID = `${Math.floor(Date.now() / 1000)}${Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 52)]).join('')}`;

// app_id 用登录态真实 wechat_app_id（与前端 setUserInfo 同源），核验过且优先于 config
const APP_ID = realWxApp || U.miniapp_app_id;
// 2026-11-03 RCA（症状：跑手建行 link_1793708329_GZYK 列表「书籍名称」为空）：UI create payload 实证必带 book_name。
//   实证来源 chunk=linkIdDialog-CNXowezc.js：表单态 t 含 book_name（选书回调 t.book_name=e.book_name），
//   提交 $ 只 delete cache_wechat_book_id/cache_bytedance_book_id/template_info/visible/options（新建再 delete link_id、补 app_id）
//   → Q(e)=/admin/put/link/create 收到的 body 含 book_name；跑手 8 字段缺它 → 行落库 book_name 空。
//   值口径照 UI=选书行的 book_name → 跑手侧即查书命中行 B.book_name（无则回落命令行书名 BOOK）。
const payload = { ad_name: AD_NAME, ad_id: AD_ID, template_id: wantTpl, book_uid: uuid, book_name: B.book_name || BOOK, pay_episode: PAY_EPISODE, pay_amount: PAY_AMOUNT, baidu_url: '', app_id: APP_ID };
log(`[4/6] payload: 广告名称=${AD_NAME} 广告ID=${AD_ID} 书籍名称=${payload.book_name} 卡点=${PAY_EPISODE} 金额=${PAY_AMOUNT}`);

// ── 投放路径 + 契约输出（复用与新建两条路共用；必须先于幂等闸定义）────────
//   fullPath（configure-hLJwUKss.js 逆向）：query = linkType=<put_channel>&linkId=<link_id>
//   抖音再加 &book_id=<bytedance_book_id>；wx 小程序 path=pages/index/index、tt=pages/novel_plugin/index
const emit = (LINK, BOOKROW) => {
  const linkId = LINK.link_id;
  if (!linkId) die(6, `链接行缺 link_id: ${JSON.stringify(LINK).slice(0, 200)}`);
  const putChannel = LINK.template_info?.put_channel || T.put_channel || '';
  const isTT = /^tt/.test(String(APP_ID || ''));
  const PAGE_PATH = isTT ? 'pages/novel_plugin/index' : 'pages/index/index';
  let query = `linkType=${putChannel}&linkId=${linkId}`;
  if (isTT && BOOKROW.bytedance_book_id) query += `&book_id=${BOOKROW.bytedance_book_id}`;
  const fullPath = `${PAGE_PATH}?${query}`;
  log(`     投放路径=${fullPath}`);

  const NC = nc({ book: ncBook(BOOK), plat: '九州', pf: '中短', fg: linkId });
  const GENDER = BOOKROW.sort_name === '男频' || BOOKROW.sort_name === '女频' ? BOOKROW.sort_name : (BOOKROW.sort_name || '');
  if (!GENDER) die(6, `书行缺 sort_name（男女频），无法出契约`);
  log(`《${BOOK}》 [账号${ACC}] FG=${linkId} 首付章=${LINK.pay_episode} 标号=${MARK} ${GENDER} 链接=${fullPath}`);
  process.stdout.write(JSON.stringify({
    '账号': ACC,
    '书名': BOOK,
    '命名码': NC,
    '推广ID': linkId,
    '推广链接': fullPath,
    '启动页面': PAGE_PATH,
    '启动参数': query,
    '首个付费章': LINK.pay_episode,
    '标号': MARK,
    '男女频': GENDER,
  }) + '\n');
  // 2026-10-30 根治（batch-20261030-1447 jz-08 实锤：exit 0 但网关 outLen=0 → l1:output-parse-fail，
  //   同批其余 9 本成功=偶发竞态；任务记录无 outTail=stdout 收到 0 字节，errTail 恰停在 [5/6] 之后
  //   =尾部 stderr 一并被截）：stdout/stderr 是管道（POSIX 异步写），写完契约立即 process.exit(0)
  //   会截断未刷出的缓冲 → 网关 parseL1Output 拿不到契约判 parse-fail。与 2026-10-28 zh-api 同类
  //   竞态同修法：等 stdout 排空后再退，契约必达网关。
  process.stdout.write('', () => process.exit(0));
};

// ── ⑤ 广告ID 查重 + 同名预检复用（幂等，防重复建链）────────────────────
log('[stage] create');
log('[5/6] 广告ID 查重 + 同名预检…');
const dup = await call('/admin/put/link/index', { token: TOKEN, body: { page: 1, page_size: 5, ad_id: AD_ID } });
if ((dup.data || []).length) die(4, `广告ID ${AD_ID} 已存在（碰撞，重跑即可）`);

// 幂等闸（2026-10-21 实测踩坑后补；同边锋「建前预检复用」口径）：
//   同账号 + 同 ad_name（A=抖小-汪自立-书名 / B=抖小-向子龙-书名）+ 同 book_uid 已有链接 → 直接复用，绝不重复 POST
//   ⚠️ 背景：/admin/put/link/create 成功返回 code=201，首版判据误判 exit 3，链接其实已落库；
//      若无此闸，重跑必产生重复链接（九州无链接名唯一约束）。JZ_FORCE=1 可强制新建。
//   ⚠️ ad_name 过滤在服务端不生效（实测回 total=1475 全量），故本地再按 ad_name+book_uid 精确匹配。
// ── 2026-11-02 作者令·L1 12h 统一防重窗（真源 runner/l1dup.mjs）────────────
//   行无独立时间字段 → 取 ad_id 头 10 位 Unix 秒（ad_id=<Unix秒><4随机字母>，建链时刻即生成）：
//     同名链**最新一条** <12h → 复用吐契约；≥12h → 放行重建（旧链保留）；时间不可解析 → 保守复用。
//   NB/常规：ad_name 含 E 段（std=抖大/抖小、nb=抖超超小〔2026-11-05 改名，原抖汐/超超小作废〕）→ 分键天然互不相通。
const existing = await call('/admin/put/link/index', { token: TOKEN, body: { page: 1, page_size: 500, ad_name: AD_NAME } });
const cands = (existing.data || []).filter(x => x.ad_name === AD_NAME && x.book_uid === uuid)
  .sort((a, b) => (l1AdIdTsMs(b.ad_id) || 0) - (l1AdIdTsMs(a.ad_id) || 0));   // 同名多条取最新（重建后会累积多条）
const SAME = cands[0] || null;
const SAME_TS = SAME ? l1AdIdTsMs(SAME.ad_id) : null;
const FORCE_JZ = /^(1|true|yes)$/i.test(process.env.JZ_FORCE || '');
const ageTxt = t => { const h = l1AgeH(t); return h == null ? '时间未知' : `${h.toFixed(1)}h 前`; };
if (SAME && cands.length > 1) log(`[12h窗] 同名链共 ${cands.length} 条，取最新 ad_id=${SAME.ad_id}`);
if (SAME && !FORCE_JZ && l1ShouldReuse(SAME_TS)) {
  log(`[12h窗] 同名链接已存在 link_id=${SAME.link_id} ad_id=${SAME.ad_id}（${ageTxt(SAME_TS)}${l1AgeH(SAME_TS) == null ? '' : '，<12h'}）—— 复用，跳过创建（JZ_FORCE=1 可强制新建）`);
  emit(SAME, B);
} else {
  if (SAME) log(`[12h窗] 同名链接最新 ad_id=${SAME.ad_id}（${ageTxt(SAME_TS)}）→ ${FORCE_JZ ? 'JZ_FORCE=1 强制重建' : '≥12h 按 2026-11-02 统一口径重建'}（旧链保留，绝不删链）`);

if (NO_SUBMIT) {
  log('[冒烟] JZ_NO_SUBMIT=1 —— 跳过创建，零写入。以下为将要 POST 的 payload：');
  log(JSON.stringify(payload, null, 1));
  log('[冒烟] 冒烟通过（查书/模板/查重三段全绿）。真跑去掉 JZ_NO_SUBMIT 即可。');
  process.exit(0);
}

// ── ⑥ 创建 + 回查 ────────────────────────────────────────────────────────
// 2026-10-27 二修（batch-20261027-1625 t14 实锤「create 网络抖动 fetch failed → exit 3」）：
//   原 retries=0 禁重试（防请求已达服务端、重发=重复建链）→ 一次抖动毙整本。现改 **回查裁决 + 安全重发**：
//   创建调用网络/业务异常 → 先按 ad_id（精确主键，本 run 内恒定）回查——命中=首请求其实已生效 →
//   视为创建成功走后续流程；未命中=确未落库 → 同 payload（同 ad_id）安全重发 ≤2 次，每次重发后同样回查；
//   若服务端回「ad_id 重复」类业务错=首请求已生效 → 回查兜底命中即成功。两轮皆空才 die，绝无重复建链面。
log('[6/6] 创建推广链接 POST /admin/put/link/create…');
const lookupAd = async () => {
  const back = await call('/admin/put/link/index', { token: TOKEN, body: { page: 1, page_size: 20, ad_id: AD_ID } });
  return (back.data || []).find(x => x.ad_id === AD_ID) || null;
};
let created = null, LINK = null;
for (let att = 0; att <= 2 && !LINK; att++) {
  try {
    created = await call('/admin/put/link/create', { token: TOKEN, body: payload, retries: 0, soft: true });
    log(`     创建响应 code=${created.code} msg=${created.message || created.msg || ''}`);
    break;   // 创建调用未抛异常 → 交后续回查裁决（响应体仍不可全信，同边锋口径）
  } catch (e) {
    log(`  [创建异常] ${e.message} → 回查裁决（ad_id=${AD_ID}）`);
    LINK = await lookupAd().catch(() => null);
    if (LINK) { log(`  [回查裁决] 首请求其实已生效 link_id=${LINK.link_id} —— 视为创建成功`); break; }
    if (att >= 2) die(3, `创建请求异常: ${e.message}`);
    log(`  [回查裁决] 确未落库 → 同 ad_id 安全重发 ${att + 1}/2`);
    await new Promise(rs => setTimeout(rs, 3000 * (att + 1)));
  }
}

// 成败由回查裁决（同边锋口径：创建接口响应体不可全信）
log('[stage] verify');
if (!LINK) LINK = await lookupAd();
if (!LINK) die(5, `创建后回查未命中 ad_id=${AD_ID} —— 禁重跑（防重复建链），请人工到「推广管理-回传配置」核对`);
log(`     回查命中 link_id=${LINK.link_id} 模板=${LINK.template_id} 卡点=${LINK.pay_episode} 金额=${LINK.pay_amount}`);
emit(LINK, B);

}
