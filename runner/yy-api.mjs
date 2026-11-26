#!/usr/bin/env node
// 宜阅一阶段 API 主路跑手（2026-10-15 阶段1，作者令「图集弃用」）
// 用法: node runner/yy-api.mjs "书名" [--confirm]
//   env: YY_PORT 缺省 9223（复用常驻实例会话）；YY_NO_SUBMIT=1 零写入冒烟（搜书+算标号即停）
// 流程: 会话校验→搜书→章节运算记标号→查重→生成推广链接→回传配置(仅未配置)→充值配置(按标号)→终态回查
// 产物: stdout 两行（完成摘要 + 契约 JSON，同 run.mjs 口径）+ logs/runner_*.json；无图集写入（作者 2026-10-15 令弃用）
// 鉴权: 请求头 applet-access-token + app-id（页内取用，token 不落盘、不回显）
// 退出码: 0 成功 / 1 失败（details 在 stderr）/ 3 登录态失效（人工救援）
import fs from 'node:fs';
import path from 'node:path';
import { holder, edan, chanName, linkNameEdan, cfgName, isB, isT1, miniappOf, assertDNotRunning } from './account.mjs'; // A/B 双账号 2026-10-16；isT1=一类 B 价 2 元/章（2026-10-22 作者定）；D 守卫 2026-10-23
import { ncBook } from './nc.mjs';
import { bSetActive, bSetPlatNode, bSetLoginCred } from './acc-sets.mjs';
import { yyRuleFromId, yyPoolCandidates, yyWhoami, yyReadSession, yyRechargeName } from './yy-pool-params.mjs';
import { readBrowserSnapshot } from './browser-session-state.mjs';
import { yySnapshotAuth, yyRuntimeConfig, yyValidatePoolCandidates } from './yy-runtime-config.mjs';
import { createHash } from 'node:crypto';
import { yyDouyinLaunch, yyWechatLaunch } from './yy-launch.mjs';
import { L1_DUP_WIN_MS, l1ShouldReuse } from './l1dup.mjs'; // 2026-11-02 作者令·L1 30min 统一防重窗（页内注入段用同款内联实现，见 2.4）
// 2026-11-17 恢复 L1：A/B 常规原配置与自建账户池共用跑手；NB 保持关闭。
// 2026-11-19 作者令（机器C 宜阅接入续·授权「探针 + 选档建链都放」）——C 放开两档：
//   ① 只读探针 `YY_POOL_PROBE=1`（拉回传/充值/小程序候选，供用户刷新使用；零写入）
//   ② C 选**自建档**建链（`L1_ACC_SET=bid-N/nbid-N`）——值必从档来，缺锚/尾标/字段由下方既有 throw 硬停；
//   C **无档或 bid-1 原配置建链**仍拦（会回落 config.json 里 A/B 的回传充值与价 = 错账号值）；
//   NB（L1_CHAIN=nb）与 D（assertDNotRunning 未回填）照旧拦。
const ACC_IN = process.env.ACCOUNT || 'A';
const POOL_PROBE = process.env.YY_POOL_PROBE === '1';
const C_SET_IN = ACC_IN === 'C' && !!process.env.L1_ACC_SET && process.env.L1_ACC_SET !== 'bid-1';
if (process.env.L1_CHAIN === 'nb' || (!['A', 'B'].includes(ACC_IN) && !POOL_PROBE && !C_SET_IN)) {
  console.error('宜阅仅支持 A/B 常规链；C 需选账户档或只跑探针；NB/D 缺参数，禁止回落');
  process.exit(4);
}
assertDNotRunning('yy-api'); // D 未回填 → exit 4（禁用 A 的 app_id/价 跑 D）

// Probe, selected-account execution and legacy execution have separate inputs.
const VALIDATE_ONLY = process.env.YY_VALIDATE_ONLY === '1';
const YSET = POOL_PROBE ? null : bSetActive(process.env.ACCOUNT || 'A', 'std');
if (!POOL_PROBE && process.env.L1_ACC_SET && process.env.L1_ACC_SET !== 'bid-1' && !YSET) throw new Error('宜阅账户池未注册，禁止回落原配置');
if (YSET && !YSET.plats?.宜阅?.idAnchor) throw new Error('宜阅账户池缺登录身份锚，请先测试登录并获取候选后保存');
if (YSET && !YSET.chanSfx) throw new Error('宜阅账户池缺链名尾标，禁止跨档复用');
const YNODE = YSET ? bSetPlatNode(YSET, '宜阅') : null;
const YCREDS = POOL_PROBE ? null : bSetLoginCred('宜阅', process.env.ACCOUNT || 'A');
const CFG = yyRuntimeConfig({ probe: POOL_PROBE, node: YNODE, credentials: YCREDS,
  legacyReader: () => JSON.parse(fs.readFileSync(new URL('./' + cfgName('config.json'), import.meta.url))) });
const VERIFIED_SESSION = !!YSET && process.env.YY_VERIFIED_SESSION === '1';
const ticketKey = VERIFIED_SESSION && !POOL_PROBE && process.env.YY_TICKET_KEY;
if ((POOL_PROBE || YSET) && !ticketKey && (!/^\d+$/.test(String(process.env.YY_PORT || '')) || !process.env.L1_PROBE_SESSION)) throw new Error('宜阅探针/账户档必须使用本次已验证会话端口，禁止回落共享端口');
if (YSET && (!VERIFIED_SESSION || String(process.env.YY_ID_ANCHOR || '') !== String(YNODE.idAnchor))) throw new Error('宜阅账户档缺本次已验证会话身份锚，未启动业务');
if (VALIDATE_ONLY && !VERIFIED_SESSION) throw new Error('宜阅前写校验必须使用所选账户档的已验证会话');
const PORT = process.env.YY_PORT ? +process.env.YY_PORT : 9223;
const BOOK = process.argv[2] || CFG.book;
const CONFIRM = process.argv.includes('--confirm');
// 2026-10-22 作者定「B一类的宜阅是2元/章」→ 一类 B `chapter_pay_num=2`；A 与二类 B 沿用 config.json `amount`=4 零改动（作者令「A账号侧的所有平台均不变！」）
const AMOUNT = YNODE && YNODE.amount != null ? String(YNODE.amount) : ((isB() && isT1()) ? '2' : String(CFG.amount));
const NO_SUBMIT = process.env.YY_NO_SUBMIT === '1';
const RESUME = process.env.YY_RESUME === '1'; // 续跑：接管已有同备注链接，从回传/充值配置续做（作者 2026-10-15 口径）
const PROJ = path.join(process.cwd());
if (!POOL_PROBE && !VALIDATE_ONLY) fs.mkdirSync(path.join(PROJ, 'logs'), { recursive: true }); // 2026-10-22 兜底：新机 logs/ 缺失时自建（单本直跑不经网关时无人代建）
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 固定口径映射（枚举值取自 2026-10-15 静态解码+真实数据验证，禁猜）
const MEDIA_MAP = { '头条': '1', 'adq': '9' };
const PAYTYPE_MAP = { '按-章节付费': 'chapterPay', '按-字数付费': 'fontPay' };
// reportBehavior 双认：config 里存数字 1-4 或 radio 文本均可解析（run.mjs 按文本点选）
const RB_TEXT_MAP = {
  '上报用户注册后X小时内所有充值行为': 1,
  '上报用户注册后X小时内首次充值行为': 2,
  '上报用户在注册后当天自然日X小时内所有充值行为': 3,
  '上报用户在注册后当天自然日X小时内首次充值行为': 4,
};
const rbRaw = String(CFG.reportBehavior ?? '').trim();
const REPORT_BEHAVIOR = /^[1-4]$/.test(rbRaw) ? +rbRaw : (RB_TEXT_MAP[rbRaw] || 0);
const YRULE = POOL_PROBE ? null : YNODE ? yyRuleFromId(YNODE.callback.id) : { hour: String(CFG.reportX), type: Number(REPORT_BEHAVIOR), rules: [{ min: 0, max: 100 * Number(CFG.reportMax), proportion: CFG.ratio }] };
const YREMARK = YSET ? `${linkNameEdan('yiyue')}+${holder()}+${BOOK}${YSET.chanSfx}` : null;
const YY_APP_TYPE = process.env.YY_APP_TYPE || '';
const yyLaunch = YY_APP_TYPE === '1' ? yyWechatLaunch : yyDouyinLaunch;
const YAPP = POOL_PROBE ? String(process.env.YY_APP || '') : YNODE ? String(YNODE.miniapp) : process.env.YY_APP || miniappOf('宜阅');

let msgId = 0, ws; const pending = new Map();
const send = (method, params = {}) => new Promise(res => { const id = ++msgId; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error('JS异常: ' + JSON.stringify(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails).slice(0, 300));
  return m.result?.result?.value;
}

// ══ 2026-10-23 作者令「开工」改造：node 直跑通道（缓存 token 优先，纯 HTTP 免浏览器）══
// 依据：yy-token-probe 实证双头 token 离开页面 status=200 code=200（TTL ≥60min）
// 策略：读缓存 → biz/info 验证 → 全链纯 fetch（与页内 2.1~2.12 同口径）；
//       缓存缺失/会话验证不过 → 清缓存回落页内通道（原 main() 含案A 自动重登）= 零回归；
//       写操作（2.7 起）之后的任何失败一律 fatal 走既有分流，绝不回落（防重复建链）
// 缓存按账号和端口隔离；不接管旧共享缓存，防 A/B 会话串用。
const YY_SESSION = createHash('sha256').update(JSON.stringify([process.env.L1_PROBE_SESSION || '', process.env.L1_ACC_SET || '', CFG.username || '', CFG.password || ''])).digest('hex').slice(0, 16);
const AUTH_FILE = new URL(`./tmp/yy-auth-${process.env.ACCOUNT || 'A'}-${PORT}-${YY_SESSION}.json`, import.meta.url);
function yyLoadAuth() {
  try { const c = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')); if (c && c.token && c.appId) return c; } catch {}
  return null;
}
function yySaveAuth(token, appId) {
  try { fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); fs.writeFileSync(AUTH_FILE, JSON.stringify({ token, appId, capturedAt: Date.now() }), { mode: 0o600 }); } catch {}
}
function yyDelAuth() { try { fs.unlinkSync(AUTH_FILE); } catch {} }

async function handleRun(run, closeTab, t0) {
  // 3. 结果分流（原 main() 内联块抽出，页内/node 两通道共用；行为逐字不变）
  if (run?.fatal === 'no-auth') { console.error('【宜阅API】读不到 token/app_id | ' + (run.detail || '')); await closeTab(); process.exit(3); }
  if (run?.fatal) {
    const out = { success: false, error: run.detail || run.fatal, fatal: run.fatal, linkId: run.linkId, chapters: run.chapters, book: run.row, totalMs: Date.now() - t0 };
    fs.writeFileSync(path.join(PROJ, 'logs', `runner_${Date.now()}.json`), JSON.stringify(out, null, 2));
    console.error(JSON.stringify(out, null, 2));
    await closeTab(); process.exit(1);
  }
  // 标号记录（同书同日去重；ocean-add 二阶段依赖此文件）
  if (run.chapters && run.row) {
    const recPath = path.join(PROJ, 'logs', '宜阅书籍标注记录.md');
    const today = new Date().toISOString().slice(0, 10);
    if (!fs.existsSync(recPath)) fs.writeFileSync(recPath, '# 宜阅平台书籍标注记录\n\n规则：差值 = 总章节数 − 起始付费章节号；差值 ≥ 4 → 标号1；差值 < 4 → 标号2\n\n| 日期 | 书名 | 书籍ID | 总章节 | 起始付费章 | 差值 | 标号 |\n'); // 2026-10-22 兜底：新机缺账本文件时初始化表头（原 readFileSync 无兜底→建链成功后 ENOENT exit 1，D 机 4 本批实测踩坑）
    let rec = fs.readFileSync(recPath, 'utf8');
    if (!rec.includes(`| ${today} | ${run.row.book_name} |`)) {
      rec = rec.trimEnd() + `\n| ${today} | ${run.row.book_name} | - | ${run.chapters.total} | ${run.chapters.pay} | ${run.chapters.diff} | ${run.chapters.mark} |\n`;
      fs.writeFileSync(recPath, rec);
    }
  }
  const totalMs = Date.now() - t0;
  const summary = { success: true, book: run.row?.book_name, chapters: run.chapters, remark: run.remark, linkInfo: run.linkInfo, smoke: !!run.smoke, totalMs };
  fs.writeFileSync(path.join(PROJ, 'logs', `runner_${Date.now()}.json`), JSON.stringify(summary, null, 2));
  console.log(`完成: ${summary.book} | 链接${run.linkInfo?.['链接ID'] || '-'} | 标号${run.chapters?.mark} | 章${run.chapters?.total}/付费${run.chapters?.pay}/差${run.chapters?.diff} | 模板${run.linkInfo?.['模板名称'] || '-'} | 回传${run.linkInfo?.['按链接回传'] || '-'} | ${totalMs}ms | api主路`);
  console.log(JSON.stringify(run.contract));
  await closeTab();
  // 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
  process.stdout.write('', () => process.exit(0));
}

// 2026-11-18 只读取证：只读当前档缓存与既有链接，绝不登录/建链/回落生产通道。
// 独立应用元信息取证：不读取链接、不复现失败 detail，不登录或切换账户。
async function yyAppsProbeMain() {
  const fail = error => ({ ok: false, probe: 'yy-apps', error });
  const cache = yyLoadAuth();
  if (!cache) return fail('当前账户池无会话缓存；只读档禁止登录或使用其他档');
  const call = async endpoint => {
    const res = await fetch(CFG.baseUrl + '/api' + endpoint, { method: 'GET', signal: AbortSignal.timeout(30000),
      headers: { 'applet-access-token': cache.token, 'app-id': String(cache.appId) } });
    const j = await res.json();
    if (!res.ok || j?.code !== 200) throw new Error('GET ' + endpoint + ' HTTP=' + res.status + ' code=' + j?.code);
    return j.data;
  };
  try {
    const info = await call('/tenant/biz/info');
    if (!yyWhoami(info) || (YSET && yyWhoami(info) !== String(YNODE.idAnchor))) return fail('当前账户池身份不符');
    const apps = await call('/tenant/biz/app/list');
    if (!Array.isArray(apps)) return fail('应用列表形状异常');
    const allowed = new Set(['app_name', 'app_id', 'ad_status', 'type', 'platform', 'app_type']);
    const safe = a => ({ values: Object.fromEntries(Object.entries(a).filter(([k,v]) => allowed.has(k) && ['string','number','boolean'].includes(typeof v))),
      fields: Object.fromEntries(Object.entries(a).map(([k,v]) => [k, typeof v])) });
    const exact = apps.filter(a => String(a.app_name || '') === YAPP);
    const prefix = apps.filter(a => String(a.app_name || '').startsWith(YAPP));
    return { ok: true, probe: 'yy-apps', set: process.env.L1_ACC_SET || '', selectedName: YAPP, identityMatched: true,
      exactCount: exact.length, prefixCount: prefix.length, cacheAppMatchesSelected: exact.length === 1 && String(exact[0].app_id) === String(cache.appId),
      selected: exact.map(safe), apps: apps.map(safe) };
  } catch (e) { return fail(String(e?.message || e)); }
}

async function yyCopyProbeMain() {
  const linkId = String(process.env.YY_COPY_PROBE || '');
  const fail = error => ({ ok: false, probe: 'yy-copy', linkId, error });
  if (!/^\d+$/.test(linkId)) return fail('链接ID必须是数字');
  const cache = yyLoadAuth();
  if (!cache) return fail('当前账户池无会话缓存；只读档禁止登录或使用其他档');
  let appId = String(cache.appId);
  const call = async url => {
    const res = await fetch(CFG.baseUrl + '/api' + url, { method: 'GET', signal: AbortSignal.timeout(30000),
      headers: { 'applet-access-token': cache.token, 'app-id': appId } });
    const j = await res.json();
    if (!res.ok || j?.code !== 200) throw new Error('GET ' + url.split('?')[0] + ' HTTP=' + res.status + ' code=' + j?.code);
    return j.data;
  };
  try {
    const info = await call('/tenant/biz/info');
    if (!yyWhoami(info) || (YSET && yyWhoami(info) !== String(YNODE.idAnchor))) return fail('当前账户池身份不符');
    const apps = await call('/tenant/biz/app/list');
    const hits = (Array.isArray(apps) ? apps : []).filter(a => String(a.app_name || '').startsWith(YAPP));
    if (hits.length !== 1) return fail('本档小程序命中数=' + hits.length);
    appId = String(hits[0].app_id);
    const data = await call('/tenant/link/copy?link_id=' + linkId);
    const fields = Object.fromEntries(Object.entries(data || {}).map(([k,v]) => [k, { type: typeof v, length: typeof v === 'string' ? v.length : null }]));
    const launch = yyDouyinLaunch(data, linkId);
    return { ok: true, probe: 'yy-copy', linkId, set: process.env.L1_ACC_SET || '', app: hits[0].app_name, identityMatched: true,
      fields, dyPage: typeof data?.dy_start_path === 'string' ? data.dy_start_path : null,
      paramLinkIds: typeof data?.dy_start_params === 'string' ? [...data.dy_start_params.matchAll(/(?:^|[?&])link_id=(\d+)(?=&|$)/g)].map(m=>m[1]) : [],
      launch: { page: launch.page, paramsLength: launch.params.length, error: launch.error } };
  } catch (e) { return fail(String(e?.message || e)); }
}

async function nodeMain(t0, verifiedAuth = null) {
  if (VERIFIED_SESSION && !verifiedAuth) return { __fallback: '账户档必须从当前验证会话读取鉴权' };
  if (process.env.YY_POOL_PROBE === '1') return { __fallback: '账户池只读探针必须使用已测试登录会话' };
  const cache = verifiedAuth || yyLoadAuth();
  if (!cache) return { __fallback: '无缓存' };
  if (verifiedAuth) {
    const candidates=await yyPoolCandidates({baseUrl:verifiedAuth.origin,token:verifiedAuth.token,appId:verifiedAuth.appId,miniapp:YNODE.miniapp, includeCallback: false});
    yyValidatePoolCandidates(candidates,YNODE);
  }
  const H = { token: cache.token, appId: cache.appId };
  const call = async (method, url, body) => {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
    let res;
    try {
      res = await fetch(CFG.baseUrl + '/api' + url, {
        method, signal: ctl.signal,
        headers: Object.assign({ 'applet-access-token': H.token, 'app-id': H.appId }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { clearTimeout(to); return { err: 'http:' + String(e && e.message || e) }; }
    clearTimeout(to);
    const j = await res.json().catch(() => null);
    if (!j || j.code !== 200) return { err: (j && (j.code + ':' + j.message)) || ('http' + res.status) };
    return { data: j.data };
  };
  // 2.1 会话与应用校验（会话验证不过=缓存 token 失效 → 清缓存回落页内通道重登）
  const info = await call('GET', '/tenant/biz/info');
  if (info.err) { if (verifiedAuth) return { fatal:'session', detail:'本次验证会话鉴权失效，未重登或回落' }; yyDelAuth(); return { __fallback: '会话验证不过(' + info.err + ')→清缓存回页内通道' }; }
  if (YSET && yyWhoami(info.data) !== String(YNODE.idAnchor)) return { fatal:'identity', detail:'当前验证会话身份与账户档不符，未重登或回落' };
  const apps = await call('GET', '/tenant/biz/app/list');
  const APP_NAME = YAPP;
  const appRows = (apps.data || []).filter(a => (!YY_APP_TYPE || String(a.type) === YY_APP_TYPE) && (YSET ? String(a.app_name || '') === APP_NAME : String(a.app_name || '').startsWith(APP_NAME)));
  const app = YSET ? (appRows.length === 1 ? appRows[0] : null) : appRows[0];
  if (!app) return { fatal: 'no-app', detail: '应用列表无「' + APP_NAME + '」' };
  if (String(app.app_id) !== String(H.appId)) {
    H.appId = String(app.app_id); if (!verifiedAuth) yySaveAuth(H.token, H.appId); // 案a 同口径：按名命中值为准并回写缓存
    console.error('[yy-node] app_id 按名命中回写缓存 → ' + H.appId);
  }
  console.error('[yy-node] 会话OK app=' + APP_NAME + '(' + app.app_id + ')（node 直跑·纯 HTTP 免浏览器）');
  // 2026-10-24：原 YY_LIST_TPL 分支只在页内(CDP)通道，缓存命中走 node 直跑时到不了 → 此处补同款只读枚举档
  if (process.env.YY_LIST_TPL === '1') {
    const lst = await call('GET', '/tenant/recharge/template/list');
    if (lst.err) { console.error('【宜阅枚举档】失败: ' + JSON.stringify(lst)); process.exit(3); }
    console.log(JSON.stringify((lst.data || []).map(x => ({ 名: yyRechargeName(x), owner: x.owner, biz_id: x.biz_id, template_id: x.template_id })), null, 1));
    // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
    process.stdout.write('', () => process.exit(0));
  }
  const out = { appId: H.appId };

  // 2.2 搜书（全/半角冒号变体退避；精确规范化匹配取首行=最新上架）
  const norm = s => (s || '').replace(/:/g, '：');
  const variants = [...new Set([BOOK, BOOK.replace(/：/g, ':'), BOOK.replace(/:/g, '：')])];
  let row = null, matchCount = 0, total = null;
  for (const q of variants) {
    const bl = await call('GET', '/tenant/book/list?limit=10&page=1&search_name=' + encodeURIComponent(q));
    if (bl.err) return { fatal: 'api', detail: 'book/list ' + bl.err };
    const list = bl.data?.list || [];
    total = bl.data?.count;
    const hits = list.filter(x => norm(x.book_name).includes(norm(q)));
    if (hits.length) { row = hits[0]; matchCount = hits.length; break; }
  }
  if (!row) return { fatal: 'not-found', detail: BOOK + '（全平台 ' + total + ' 条模糊命中 0 条精确）' };
  console.error('[yy-node] 搜书OK ' + row.book_name + ' id=' + row.book_id + ' 同名命中' + matchCount + '条');
  out.row = { book_id: row.book_id, book_name: row.book_name, pay_sort: row.pay_sort, book_status: row.book_status, is_wx_auth: row.is_wx_auth, matchCount };

  // 2.3 章节运算：总章=max(sort)，起始收费章=pay_sort；≥4→标号1 <4→标号2
  const ch = await call('GET', '/tenant/book/chapter/list?limit=999&page=1&book_id=' + encodeURIComponent(row.book_id));
  if (ch.err) return { fatal: 'api', detail: 'chapter/list ' + ch.err };
  const clist = ch.data?.list || [];
  if (!clist.length) return { fatal: 'api', detail: '章节列表为空 book_id=' + row.book_id };
  const total_ch = Math.max(...clist.map(c => +c.sort));
  const pay = +row.pay_sort;
  const diff = total_ch - pay;
  const mark = diff >= 4 ? 1 : 2;
  out.chapters = { total: total_ch, pay, diff, mark };
  console.error('[yy-node] 章节OK 总' + total_ch + '/付' + pay + '/差' + diff + '→标号' + mark);

  // 2.4 查重 → 2026-11-02 作者令·L1 30min 统一防重窗（真源 runner/l1dup.mjs；原「同备注同日去重 dup-link-today exit 1」废除）
  //   同备注（链名含 E 段 → NB/常规分键互不相通）最新一条（link/list 按创建时间倒序 → sameRemark[0]）：
  //   <30min → 自动接管复用（原 YY_RESUME 手动接管语义缺省化）；≥30min → 放行重建新链；时间不可解析 → 保守复用。
  const remark = YREMARK || (isB() ? `${edan('yiyue')}+${holder()}+{book}` : (CFG.remarkTemplate || `${edan('yiyue')}+${holder()}+{book}`)).replace('{book}', BOOK);
  const ll = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
  if (ll.err) return { fatal: 'api', detail: 'link/list ' + ll.err };
  const sameRemark = (ll.data?.list || []).filter(x => x.remark === remark);
  const yyNewest = sameRemark[0] || null;
  const yyAutoReuse = !RESUME && !!yyNewest && l1ShouldReuse(yyNewest.created_at);
  if (yyAutoReuse) console.error(`[30min窗] 同备注链接 ${yyNewest.id}（${yyNewest.created_at}，<30min）→ 自动接管复用（原同日停问 2026-11-02 废除）`);
  else if (yyNewest && !RESUME) console.error(`[30min窗] 同备注最新链接 ${yyNewest.id}（${yyNewest.created_at}，≥30min）→ 按 2026-11-02 统一口径重建新链`);
  out.remark = remark;

  // 2.5 零写入冒烟分叉
  // 2026-11-18 根治 bad-nc：命名码 B 段必须与契约书名同源（=平台书名 row.book_name）——
  //   原 B 段用入参 BOOK 截断、契约书名用平台名 → 平台名带 `_日期` 后缀（或入参写简称）时
  //   B 段≠书名截断 → L4 防贴错闸 400 拒收（机器1 实盘《不辞冰雪为卿热_20261116》）。
  //   仅在两者本就一致的书上零变化（同截断结果），只在原本报错的书上改值。
  if (NO_SUBMIT) {
    const code = `【T${holder()}-B${ncBook(row.book_name)}-P宜阅-PF中短-E${edan('yiyue')}-FG】`;
    return { smoke: true, row: out.row, chapters: out.chapters, remark, contract: { 命名码: code, 推广ID: '', 推广链接: '', 首个付费章: pay, 标号: mark, 书名: row.book_name, 未提交: true } };
  }
  // 2.6 真提交闸门
  if (!CONFIRM && !!CFG.stopBeforeConfirm) return { fatal: 'no-confirm', detail: '未提交（缺 --confirm 且 stopBeforeConfirm=true）', chapters: out.chapters };

  // 2.7 生成推广链接（RESUME=接管最近一条同备注链接，不新建；30min 窗内自动接管同义，2026-11-02）——自此起失败绝不回落（防重复建链）
  let linkId = null;
  if (RESUME || yyAutoReuse) {
    if (!sameRemark.length) return { fatal: 'no-resume-target', detail: '无同备注链接可接管（book_name=' + row.book_name + '）' };
    linkId = sameRemark[0].id;
    out.linkId = linkId;
    console.error(`${RESUME ? '续跑接管' : '[30min窗] 自动接管复用'} link_id=${linkId} created=${sameRemark[0].created_at}`);
  } else {
    const launchMedia = MEDIA_MAP[String(CFG.media)];
    if (!launchMedia) return { fatal: 'cfg', detail: '未知媒体: ' + String(CFG.media) };
    const linkType = PAYTYPE_MAP[String(CFG.payType)];
    if (!linkType) return { fatal: 'cfg', detail: '未知付费类型: ' + String(CFG.payType) };
    if (!REPORT_BEHAVIOR) return { fatal: 'cfg', detail: '无法解析 reportBehavior: ' + String(rbRaw) };
    const gen = await call('POST', '/tenant/link/generate', { book_id: row.book_id, remark, launch_media: launchMedia, chapter_pay_num: Number(AMOUNT), link_type: linkType });
    if (gen.err || !gen.data?.link_id) return { fatal: 'api', detail: 'link/generate ' + (gen.err || '无 link_id') };
    linkId = gen.data.link_id;
    out.linkId = linkId;
    console.error('[yy-node] 生成链接OK link_id=' + linkId);
  }
  const launchMedia = MEDIA_MAP[String(CFG.media)];
  const linkType = PAYTYPE_MAP[String(CFG.payType)];

  // 2.8 回查新行 + 断言关键字段
  const ll2 = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
  const lrow = (ll2.data?.list || []).find(x => x.id === linkId);
  if (!lrow) return { fatal: 'api', detail: 'link/list 未找到新链接 ' + linkId };
  if (lrow.remark !== remark || lrow.link_type !== linkType || +lrow.chapter_pay_num !== Number(AMOUNT)) return { fatal: 'assert', detail: '新行字段不符: ' + JSON.stringify({ remark: lrow.remark, link_type: lrow.link_type, chapter_pay_num: lrow.chapter_pay_num }) };
  console.error('[yy-node] 回查OK ' + JSON.stringify({ id: lrow.id, link_url: lrow.link_url }));

  // 2.9 按链接回传（仅 report_status=0 未配置时）
  if (+lrow.report_status === 0) {
    const set = await call('POST', '/tenant/link/edit', {
      link_id: linkId, report_status: 1, iaa_report_type: 1,
      rule_condition: YRULE
    });
    if (set.err) return { fatal: 'api', detail: 'link/edit(回传) ' + set.err, linkId: out.linkId };
    console.error('[yy-node] 回传配置OK via link/edit');
  } else console.error('[yy-node] 回传已配置，跳过');

  // 2.10 充值配置（匹配=精确相等优先→唯一前缀回落；同族多条停问，与页内口径一致）
  //   2026-11-19 作者令「所有充值配置都需要拿到手」：候选不再按 owner==='parent' 过滤（非父模板同样可选可用），按名匹配统一走 yyRechargeName。
  const tplName = YNODE ? YNODE.recharge.name : (isB() ? '父-【小额W】品精组专用' : ({ 1: '父-【中短大额】品精组专用', 2: '父-【超短大额】品精组专用' }[mark]));
  const tplExact = tplName;
  const tl = await call('GET', '/tenant/recharge/template/list');
  if (tl.err) return { fatal: 'api', detail: 'template/list ' + tl.err };
  const cands = (tl.data || []).filter(x => (YNODE ? String(x.biz_id) + '|' + String(x.template_id) === String(YNODE.recharge.id) && yyRechargeName(x) === tplName : yyRechargeName(x).startsWith(tplName)));
  const tpl = cands.find(x => yyRechargeName(x) === tplExact) || (cands.length === 1 ? cands[0] : null);
  if (!tpl) return { fatal: 'api', detail: '充值模板缺失或多条候选（标号' + mark + '）精确名=' + tplExact + ' → 候选=' + (cands.map(yyRechargeName).join(' / ') || '空') };
  const rt = await call('POST', '/tenant/link/recharge/template', { link_id: linkId, new_tpl_biz_id: String(tpl.biz_id), recharge_template_id: Number(tpl.template_id) });
  if (rt.err) return { fatal: 'api', detail: 'link/recharge/template ' + rt.err };
  console.error('[yy-node] 充值配置OK ' + tplName);

  // 2.11 终态回查
  const ll3 = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
  const fin = (ll3.data?.list || []).find(x => x.id === linkId);
  if (!fin) return { fatal: 'api', detail: '终态回查未找到 ' + linkId };
  if (+fin.report_status !== 1) return { fatal: 'assert', detail: '回传未生效 report_status=' + fin.report_status };
  if (String(fin.new_recharge_template_id) !== tpl.biz_id + '|' + tpl.template_id) return { fatal: 'assert', detail: '充值模板未生效: ' + fin.new_recharge_template_id };
  // 2.12 作者令：取抖音内容库-启动页面/启动参数，禁止回落 miniprogram_path。
  const cp = await call('GET', '/tenant/link/copy?link_id=' + fin.id);
  const launch = yyLaunch(cp.data, fin.id);
  if (cp.err || launch.error) return { ...out, fatal: 'launch-params', detail: '当前已选应用「' + APP_NAME + '」(type=' + String(app.type) + ') 未返回此链路的启动参数；请核对同链复制弹窗及应用配置（既有链接 ' + fin.id + ' 保留，禁止重建）: ' + (cp.err || launch.error), linkId: fin.id };
  else console.error('[yy-node] 投放路径 ' + launch.url);
  out.linkInfo = { 链接ID: fin.id, 推广链接: fin.link_url, 投放路径: launch.url, 启动页面: launch.page, 启动参数: launch.params, 创建时间: fin.created_at, 模板名称: fin.recharge_template_name, 按链接回传: '已配置(' + fin.report_status + ')' };
  const code = `【T${holder()}-B${ncBook(row.book_name)}-P宜阅-PF中短-E${edan('yiyue')}-FG${fin.id}】`;
  out.contract = { 命名码: code, 推广ID: String(fin.id), 推广链接: launch.url, 启动页面: launch.page, 启动参数: launch.params, 首个付费章: pay, 标号: mark, 书名: row.book_name };
  console.error('[yy-node] 终态回查OK');
  return out;
}

async function main() {
  const t0 = Date.now();
  // 1. 开跑手专用小标签（跑完即关，不碰常驻页；与 run.mjs 共存无冲突）
  const existingSession = POOL_PROBE || VERIFIED_SESSION;
  let tab;
  if (existingSession) {
    const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, {signal:AbortSignal.timeout(8000)})).json();
    tab = pages.find(p => { try { const u=new URL(p.url);return p.type==='page' && u.hostname==='yft.onefun.net' && u.pathname==='/data'; } catch {return false;} });
    if (!tab) throw new Error('宜阅已验证会话业务页不存在，请先测试登录；未导航或重新登录');
  } else {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(CFG.baseUrl + '/data')}`, { method: 'PUT' });
    tab = await r.json();
  }
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev2 => { const m = JSON.parse(ev2.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const closeTab = async () => { try { ws.close(); if (!existingSession) await fetch(`http://127.0.0.1:${PORT}/json/close/${tab.id}`); } catch {} };

  try {
    await send('Page.enable');
    if (process.env.YY_POOL_PROBE === '1') {
      // Read only the tested session, after redirects and auth are ready. No login/cache fallback.
      const auth = await yyReadSession(ev, { baseUrl: CFG.baseUrl, expectedIdentity:String(process.env.YY_ID_ANCHOR || '') });
      const data = await yyPoolCandidates({ baseUrl: auth.origin, token: auth.token, appId: auth.appId, miniapp: process.env.YY_APP || '', appType: YY_APP_TYPE, includeCallback: false });
      console.log(JSON.stringify(data));
      await closeTab();
      await new Promise(r => process.stdout.write('', r));
      process.exit(0);
    }
    if (VERIFIED_SESSION) {
      const auth = await yyReadSession(ev, {baseUrl:CFG.baseUrl,expectedIdentity:String(YNODE.idAnchor)});
      if (VALIDATE_ONLY) {
        const candidates=await yyPoolCandidates({baseUrl:auth.origin,token:auth.token,appId:auth.appId,miniapp:YNODE.miniapp, includeCallback: false});
        yyValidatePoolCandidates(candidates,YNODE);
        console.log(JSON.stringify({ok:true,validation:'yy-before-business-write',identityMatched:true,miniappMatched:true,callbackMatched:true,rechargeMatched:true,amount:String(AMOUNT),rule:YRULE,confirmed:CONFIRM,businessWrites:0}));
        await closeTab();await new Promise(r=>process.stdout.write('',r));process.exit(0);
      }
      // Use this session's in-memory auth. No cache/profile clearing, app switching or re-login.
      const run=await nodeMain(t0,auth);
      if (run?.__fallback) throw new Error('宜阅验证会话执行失败，禁止回落共享口或自动重登');
      await handleRun(run,closeTab,t0);return;
    }
    let landed = null;
    for (let i = 0; i < 40; i++) {
      landed = await ev('location.pathname').catch(() => null);
      if (landed === '/data' || landed === '/login') break;
      await sleep(400);
    }
    if (YSET) {
      if (landed !== '/data' && landed !== '/login') throw new Error('宜阅登录页未就绪，禁止在未知页面切换账户');
      // 确认落在宜阅域后才清该域存储；按池账密重新登录，随后另核验身份锚。
      await ev(`(() => {localStorage.clear();sessionStorage.clear();})()`);
      await send('Page.navigate', {url: CFG.baseUrl.replace(/\/$/,'') + '/login'});
      landed = null;
      for (let i=0;i<40;i++) { if (await ev('location.pathname').catch(()=>null) === '/login') { landed='/login'; break; } await sleep(400); }
    }
    if (landed === '/login') {
      // 案A 2026-10-16 作者令「开窗自动重登」：yft 登录=会话 cookie，不跨重启（按需开关必失效）→ 照 run.mjs 既有填值口径自动重登，仍登不上才 exit 3
      console.error('【宜阅API】会话失效 → 开窗自动重登中（案A）…');
      const fillRes = await ev(`(async () => {
        const setVal = (el, v) => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
        let u = null, p = null;
        const t0 = Date.now();
        while (Date.now() - t0 < 8000) {
          u = document.querySelector('input[placeholder="用户名"]');
          p = document.querySelector('input[placeholder="密码"]');
          if (u && p) break;
          await new Promise(r => setTimeout(r, 200));
        }
        if (!u || !p) return 'no-inputs';
        setVal(u, ${JSON.stringify(CFG.username)}); setVal(p, ${JSON.stringify(CFG.password)});
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent.replace(/\\s/g, '').includes('登录'));
        if (!btn) return 'no-button';
        btn.click();
        return 'submitted';
      })()`);
      if (fillRes === 'submitted') {
        for (let i = 0; i < 45; i++) { // 只认 /data 为成功（登录中可能经过中间路由，见 login 即失败会误判 → 只等 /data）
          const p2 = await ev('location.pathname').catch(() => null);
          if (p2 === '/data') { landed = '/data'; break; }
          await sleep(400);
        }
      }
      if (landed !== '/data') { console.error('【宜阅API】登录态失效（/login），需人工救援（自动重登 fill=' + fillRes + '）'); await closeTab(); process.exit(3); }
      console.error('【宜阅API】自动重登成功（/data）');
    }
    if (landed !== '/data') throw new Error('页面未就绪, path=' + landed);

    // 1.5 app_id 缺失自愈（2026-10-20 作者令「先救A」实测根因：token=有 app_id=无 path=/data，
    //   存量键仅 type|userInfo —— 旧码在读键处直接 no-auth 退出，永远走不到案a 的「app 列表按名回写」）
    //   → 按 run.mjs 步骤3 同口径点选本账号档应用（A=指梦宜倾 / B=阅乡书文），回写后再进 API 段
    if (!(await ev('localStorage.getItem("app_id")').catch(() => null))) {
      const APPN = YAPP;
      console.error('【宜阅API】app_id 缺失 → 自愈：选应用「' + APPN + '」回写…');
      let comboReady = false;
      for (let i = 0; i < 25 && !comboReady; i++) {  // 数据页下拉就绪 ≤10s
        comboReady = await ev('!!document.querySelector(".el-select__wrapper")').catch(() => false);
        if (!comboReady) await sleep(400);
      }
      const opened = comboReady ? await ev(`(() => {
        const combo = document.querySelector('.el-select__wrapper');
        const fire = el => { for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true })); };
        fire(combo); return 'opened';
      })()`).catch(() => 'err') : 'no-combo';
      let optFound = false;
      if (opened === 'opened') {
        for (let i = 0; i < 50 && !optFound; i++) {   // 选项入 DOM ≤20s（同 run.mjs waitFor 口径）
          optFound = await ev(`[...document.querySelectorAll('li,[role="option"]')].some(el => el.textContent.trim().startsWith(${JSON.stringify(APPN)}))`).catch(() => false);
          if (!optFound) await sleep(400);
        }
        if (optFound) await ev(`(() => {
          const opt = [...document.querySelectorAll('li,[role="option"]')].find(el => el.textContent.trim().startsWith(${JSON.stringify(APPN)}));
          if (!opt) return 'no-opt';
          opt.scrollIntoView({ block: 'center' }); opt.click(); return 'clicked';
        })()`).catch(() => null);
      }
      let healed = false;
      for (let i = 0; i < 25 && !healed; i++) {        // 回写 ≤10s（点选后页面可能刷新）
        healed = await ev('!!localStorage.getItem("app_id")').catch(() => false);
        if (!healed) await sleep(400);
      }
      console.error('【宜阅API】app_id 自愈 ' + (healed ? 'OK = ' + await ev('localStorage.getItem("app_id")').catch(() => '?') : '失败(open=' + opened + ',opt=' + optFound + ')'));
    }

    // ── 1.9 只读枚举档（2026-10-21；YY_LIST_TPL=1 → 打「充值模板」候选表后 exit 0，不查书不建链零写入）──
    //   2026-11-19 作者令「所有充值配置都需要拿到手」：stdout 改全量（不再只出 owner=parent），非父模板名不加「父-」；
    //   动机：宜阅充值模板只能在建链后改、外部探针进不去（同 FQ/QM/GAIA 各 LIST_TPL 的原因）；
    //   用于实证《一类账号配置.txt》宜阅行「父-【微小】品精组专用-(4)」在表内是否存在/是否同族多条（多条须交作者裁决）。
    //   用法：YY_LIST_TPL=1 node runner/yy-api.mjs（BOOK 可省）
    if (process.env.YY_LIST_TPL === '1') {
      const lst = await ev(`(async () => {
        const H = {};
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k) || ''; if (/token/i.test(k) && v.length > 20) H.token = v; }
        if (!H.token) { const u = localStorage.getItem('userInfo') || ''; const m = u.match(/"token"\\s*:\\s*"([^"]{20,})"/); if (m) H.token = m[1]; }
        H.appId = localStorage.getItem('app_id');
        if (!H.token || !H.appId) return { err: 'no-auth token=' + (H.token ? '有' : '无') + ' app_id=' + (H.appId ? '有' : '无') };
        const res = await fetch('/api/tenant/recharge/template/list', { headers: { 'applet-access-token': H.token, 'app-id': H.appId } });
        const j = await res.json().catch(() => null);
        if (!j || j.code !== 200) return { err: (j && (j.code + ':' + j.message)) || ('http ' + res.status) };
        return { rows: (j.data || []).map(x => ({ 名: (x.owner === 'parent' ? '父-' : '') + x.template_name, owner: x.owner, biz_id: x.biz_id, template_id: x.template_id })) };
      })()`);
      await closeTab();
      if (!lst || lst.err) { console.error('【宜阅枚举档】失败: ' + JSON.stringify(lst)); process.exit(3); }
      const parents = (lst.rows || []).filter(x => x.owner === 'parent');
      console.error(`[枚举档] 充值模板共 ${lst.rows.length} 条｜owner=parent ${parents.length} 条｜非父 ${lst.rows.length - parents.length} 条｜APP_NAME=${miniappOf('宜阅')}`);
      console.log(JSON.stringify(lst.rows, null, 1)); // 2026-11-19 作者令：全量出参（父模板仍留 parents 供下方实证行按名核对）
      const hit = parents.filter(x => x.名 === '父-【微小】品精组专用-(4)');
      const pre = parents.filter(x => x.名.startsWith('父-【微小】品精组专用'));
      console.error(`[实证] 一类B 精确名「父-【微小】品精组专用-(4)」命中 ${hit.length} 条；同前缀共 ${pre.length} 条: ${pre.map(x => x.名).join(' / ') || '空'}`);
      console.error(`[实证] 二类B 名「父-【小额W】品精组专用」同前缀共 ${parents.filter(x => x.名.startsWith('父-【小额W】品精组专用')).length} 条`);
      // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
      process.stdout.write('', () => process.exit(0));
    }

    // 2. 页内 API 通道：token/app-id 页内取用（永不回传 Node 侧）
    const run = await ev(`(async () => {
      const log = (...a) => console.error('[yy-api]', ...a);
      const H = {};
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k) || ''; if (/token/i.test(k) && v.length > 20) H.token = v; }
      if (!H.token) { const u = localStorage.getItem('userInfo') || ''; const m = u.match(/"token"\\s*:\\s*"([^"]{20,})"/); if (m) H.token = m[1]; }
      H.appId = localStorage.getItem('app_id');
      if (!H.token || !H.appId) {
        // 救援诊断（2026-10-20 作者令「先救A」）：区分缺哪枚键 + 存量键名（只打键名不打值，token 不回显）
        const keys = []; for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
        return { fatal: 'no-auth', detail: 'token=' + (H.token ? '有' : '无') + ' app_id=' + (H.appId ? '有' : '无') + ' path=' + location.pathname + '；存量键=' + keys.join('|').slice(0, 400) };
      }
      const headers = { 'applet-access-token': H.token, 'app-id': H.appId };
      const call = async (method, url, body) => {
        const res = await fetch('/api' + url, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body ? JSON.stringify(body) : undefined });
        const j = await res.json().catch(() => null);
        if (!j || j.code !== 200) return { err: (j && (j.code + ':' + j.message)) || ('http' + res.status) };
        return { data: j.data };
      };
      const out = { appId: H.appId };
      // 2026-11-18 根治 bad-nc：页内通道的命名码 B 段同样改与契约书名（平台书名 row.book_name）同源截断；
      //   页内无模块作用域 → 注入 ncBook 真源（同下方 yyDouyinLaunch 注入法），禁在页内复写一份截断逻辑。
      const ncBk = ${ncBook.toString()};

      // 2.1 会话与应用校验（app 必须==本账号档的小程序：A=指梦宜倾 / B=阅乡书文；2026-10-17 作者令「修」——
      //   旧码硬编码「指梦宜倾」致 B 三链(104257-59)建在 A 应用下，book_id/link_id 全不可用）
      const info = await call('GET', '/tenant/biz/info');
      if (info.err) return { fatal: 'session', detail: info.err };
      const yyWhoami = ${yyWhoami.toString()};
      const expected = ${JSON.stringify(YNODE ? String(YNODE.idAnchor) : '')};
      if (expected && yyWhoami(info.data) !== expected) return {fatal:'identity',detail:'当前宜阅登录身份与账户池不符，已在建链前拦截'};
      const apps = await call('GET', '/tenant/biz/app/list');
      const APP_NAME = ${JSON.stringify(YAPP)};
      const appType = ${JSON.stringify(YY_APP_TYPE)};
      const app = (apps.data || []).find(a => (!appType || String(a.type) === appType) && String(a.app_name || '').startsWith(APP_NAME));
      if (!app) return { fatal: 'no-app', detail: '应用列表无「' + APP_NAME + '」' };
      if (String(app.app_id) !== String(H.appId)) {
        // 案a 2026-10-16 作者令：以 app 列表按名命中 id 为准并回写 localStorage（B 克隆 profile 的 app_id 是 A 源残留 → 用列表值覆盖；A 侧 721==721 恒等零变化）
        try { localStorage.setItem('app_id', String(app.app_id)); } catch {}
        H.appId = String(app.app_id);
        headers['app-id'] = H.appId;   // headers 在 2.1 之前已按旧值构造，须同步
        out.appId = H.appId;
        log('app_id 按名命中回写 → ' + H.appId);
      }
      log('会话OK app=' + APP_NAME + '(' + app.app_id + ')');

      // 2.2 搜书（全/半角冒号变体退避；精确规范化匹配取首行=最新上架）
      const norm = s => (s || '').replace(/:/g, '：');
      const variants = [...new Set([${JSON.stringify(BOOK)}, ${JSON.stringify(BOOK.replace(/：/g, ':'))}, ${JSON.stringify(BOOK.replace(/:/g, '：'))}])];
      let row = null, matchCount = 0, total = null;
      for (const q of variants) {
        const bl = await call('GET', '/tenant/book/list?limit=10&page=1&search_name=' + encodeURIComponent(q));
        if (bl.err) return { fatal: 'api', detail: 'book/list ' + bl.err };
        const list = bl.data?.list || [];
        total = bl.data?.count;
        const hits = list.filter(x => norm(x.book_name).includes(norm(q)));
        if (hits.length) { row = hits[0]; matchCount = hits.length; break; }
      }
      if (!row) return { fatal: 'not-found', detail: ${JSON.stringify(BOOK)} + '（全平台 ' + total + ' 条模糊命中 0 条精确）' };
      log('搜书OK ' + row.book_name + ' id=' + row.book_id + ' 同名命中' + matchCount + '条');
      out.row = { book_id: row.book_id, book_name: row.book_name, pay_sort: row.pay_sort, book_status: row.book_status, is_wx_auth: row.is_wx_auth, matchCount };

      // 2.3 章节运算：总章=max(sort)，起始收费章=pay_sort；≥4→标号1 <4→标号2
      const ch = await call('GET', '/tenant/book/chapter/list?limit=999&page=1&book_id=' + encodeURIComponent(row.book_id));
      if (ch.err) return { fatal: 'api', detail: 'chapter/list ' + ch.err };
      const list = ch.data?.list || [];
      if (!list.length) return { fatal: 'api', detail: '章节列表为空 book_id=' + row.book_id };
      const total_ch = Math.max(...list.map(c => +c.sort));
      const pay = +row.pay_sort;
      const diff = total_ch - pay;
      const mark = diff >= 4 ? 1 : 2;
      out.chapters = { total: total_ch, pay, diff, mark };
      log('章节OK 总' + total_ch + '/付' + pay + '/差' + diff + '→标号' + mark);

      // 2.4 查重 → 2026-11-02 作者令·L1 30min 统一防重窗（真源 runner/l1dup.mjs；原「同备注同日去重 dup-link-today exit 1」废除）
      //   同备注最新一条 <30min → 自动接管复用；≥30min → 放行重建新链；时间不可解析 → 保守复用（页内同款内联实现）
      // 2026-10-17 作者令「宜阅定口径用微小/改微小」：B 档备注忽略 config-b 旧模板，E 段走例外表 edan('yiyue')=微小；A 档仍走 config 原模板零扰动
      const remark = ${JSON.stringify(YREMARK)} || (${isB()} ? ${JSON.stringify(`${edan('yiyue')}+${holder()}+{book}`)} : (${JSON.stringify(CFG.remarkTemplate)} || ${JSON.stringify(`${edan('yiyue')}+${holder()}+{book}`)})).replace('{book}', ${JSON.stringify(BOOK)});
      const ll = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
      if (ll.err) return { fatal: 'api', detail: 'link/list ' + ll.err };
      const sameRemark = (ll.data?.list || []).filter(x => x.remark === remark);
      const withinDupWindow = ts => { const t = Date.parse(String(ts || '')); return !isFinite(t) ? true : (Date.now() - t) < ${L1_DUP_WIN_MS}; };
      const yyNewest = sameRemark[0] || null; // link/list 已按创建时间倒序
      const yyAutoReuse = !${RESUME} && !!yyNewest && withinDupWindow(yyNewest.created_at);
      if (yyAutoReuse) log('[30min窗] 同备注链接 ' + yyNewest.id + '（' + yyNewest.created_at + '，<30min）→ 自动接管复用（原同日停问 2026-11-02 废除）');
      else if (yyNewest && !${RESUME}) log('[30min窗] 同备注最新链接 ' + yyNewest.id + '（' + yyNewest.created_at + '，≥30min）→ 按 2026-11-02 统一口径重建新链');
      out.remark = remark;

      // 2.5 零写入冒烟分叉（停在生成链接前；标号记录照写，同 run.mjs 口径）
      if (${NO_SUBMIT}) {
        const code = '【T${holder()}-B' + ncBk(row.book_name) + '-P宜阅-PF中短-E${edan('yiyue')}-FG】';
        return { smoke: true, row: out.row, chapters: out.chapters, remark, contract: { 命名码: code, 推广ID: '', 推广链接: '', 首个付费章: pay, 标号: mark, 书名: row.book_name, 未提交: true } };
      }

      // 2.6 真提交闸门（同 run.mjs：--confirm 或 config.stopBeforeConfirm=false）
      if (!(${CONFIRM}) && ${!!CFG.stopBeforeConfirm}) return { fatal: 'no-confirm', detail: '未提交（缺 --confirm 且 stopBeforeConfirm=true）', chapters: out.chapters };

      // 2.7 生成推广链接（RESUME / 30min 窗自动接管 = 接管最近一条同备注链接，不新建）
      let linkId = null;
      if (${RESUME} || yyAutoReuse) {
        if (!sameRemark.length) return { fatal: 'no-resume-target', detail: '无同备注链接可接管（book_name=' + row.book_name + '）' };
        linkId = sameRemark[0].id; // link/list 已按创建时间倒序
        out.linkId = linkId;
        log((${RESUME} ? '续跑接管' : '[30min窗] 自动接管复用') + ' link_id=' + linkId + ' created=' + sameRemark[0].created_at);
      } else {
        const launchMedia = ${JSON.stringify(MEDIA_MAP[String(CFG.media)]) || 'undefined'};
        if (!launchMedia) return { fatal: 'cfg', detail: '未知媒体: ' + ${JSON.stringify(CFG.media)} };
        const linkType = ${JSON.stringify(PAYTYPE_MAP[String(CFG.payType)]) || 'undefined'};
        if (!linkType) return { fatal: 'cfg', detail: '未知付费类型: ' + ${JSON.stringify(CFG.payType)} };
        if (!${REPORT_BEHAVIOR}) return { fatal: 'cfg', detail: '无法解析 reportBehavior: ' + ${JSON.stringify(rbRaw)} };
        const gen = await call('POST', '/tenant/link/generate', { book_id: row.book_id, remark, launch_media: launchMedia, chapter_pay_num: Number(${JSON.stringify(AMOUNT)}), link_type: linkType });
        if (gen.err || !gen.data?.link_id) return { fatal: 'api', detail: 'link/generate ' + (gen.err || '无 link_id') };
        linkId = gen.data.link_id;
        out.linkId = linkId;
        log('生成链接OK link_id=' + linkId);
      }
      const launchMedia = ${JSON.stringify(MEDIA_MAP[String(CFG.media)]) || 'undefined'};
      const linkType = ${JSON.stringify(PAYTYPE_MAP[String(CFG.payType)]) || 'undefined'};

      // 2.8 回查新行 + 断言关键字段
      const ll2 = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
      const lrow = (ll2.data?.list || []).find(x => x.id === linkId);
      if (!lrow) return { fatal: 'api', detail: 'link/list 未找到新链接 ' + linkId };
      if (lrow.remark !== remark || lrow.link_type !== linkType || +lrow.chapter_pay_num !== Number(${JSON.stringify(AMOUNT)})) return { fatal: 'assert', detail: '新行字段不符: ' + JSON.stringify({ remark: lrow.remark, link_type: lrow.link_type, chapter_pay_num: lrow.chapter_pay_num }) };
      log('回查OK ' + JSON.stringify({ id: lrow.id, link_url: lrow.link_url }));

      // 2.9 按链接回传（仅 report_status=0 未配置时；口径=开/小程序直投/首次充值/X小时/最大金额999/1:1）
      // ⚠️ 真实接口=link/edit（2026-10-15 有头抓包底牌）；bundle 里的 report/config/set 是废弃端点——收参数回200但不落库
      if (+lrow.report_status === 0) {
        const set = await call('POST', '/tenant/link/edit', {
          link_id: linkId, report_status: 1, iaa_report_type: 1,
          rule_condition: ${JSON.stringify(YRULE)}
        });
        if (set.err) return { fatal: 'api', detail: 'link/edit(回传) ' + set.err, linkId: out.linkId };
        log('回传配置OK via link/edit');
      } else log('回传已配置，跳过');

      // 2.10 充值配置：A=按标号选父模板（全名前缀口径同 run.mjs）；
      //   B=固定「父-【小额W】品精组专用」唯一模板、不随标号切（2026-10-17 作者令两次定稿：721 阅乡书文域 tid1，链接显示名带 -(1) 后缀=平台按 tid 追加，前缀匹配）。
      //   ⚠ 2026-10-21 一类档：作者先令「宜阅指定 txt 内的『父-【微小】品精组专用-(4)』」→ 双域零写入枚举实证后**改判「沿用」**：
      //     该名只在 **A 域（指梦宜倾）tid=4**（-(4) 正是 tid 追加口径），B 域（阅乡书文）12 条父模板里根本没有 →
      //     一类 B = 二类 B 同值沿用；作者令「A账号侧的所有平台均不变！」→ A 按标号分支零改动。
      //   匹配=精确相等优先（-(N) 后缀=平台按 tid 追加）→ 唯一前缀才回落；同族多条 → 打候选列表交作者裁决，禁猜禁取第一条
      //   （A/B 域实证名皆唯一 → 与旧 find 行为全等，零回归；只在将来出现同族多条时才由静默取第一条改为停问）。
      const yNode = ${JSON.stringify(YNODE ? { recharge: YNODE.recharge } : null)};
      // 2026-11-19 作者令「所有充值配置都需要拿到手」：候选不再按 owner==='parent' 过滤 → 页内同源注入名称真源（同 yyDouyinLaunch 注入法）
      const yyRechargeName = ${yyRechargeName.toString()};
      const tplName = yNode ? yNode.recharge.name : (${isB()} ? '父-【小额W】品精组专用' : ({ 1: '父-【中短大额】品精组专用', 2: '父-【超短大额】品精组专用' }[mark]));
      const tplExact = tplName;
      const tl = await call('GET', '/tenant/recharge/template/list');
      if (tl.err) return { fatal: 'api', detail: 'template/list ' + tl.err };
      const cands = (tl.data || []).filter(x => (yNode ? String(x.biz_id) + '|' + String(x.template_id) === String(yNode.recharge.id) && yyRechargeName(x) === tplName : yyRechargeName(x).startsWith(tplName)));
      const tpl = cands.find(x => yyRechargeName(x) === tplExact) || (cands.length === 1 ? cands[0] : null);
      if (!tpl) return { fatal: 'api', detail: '充值模板缺失或多条候选（标号' + mark + '）精确名=' + tplExact + ' → 候选=' + (cands.map(yyRechargeName).join(' / ') || '空') };
      const rt = await call('POST', '/tenant/link/recharge/template', { link_id: linkId, new_tpl_biz_id: String(tpl.biz_id), recharge_template_id: Number(tpl.template_id) });
      if (rt.err) return { fatal: 'api', detail: 'link/recharge/template ' + rt.err };
      log('充值配置OK ' + tplName);

      // 2.11 终态回查
      const ll3 = await call('GET', '/tenant/link/list?limit=20&page=1&book_name=' + encodeURIComponent(row.book_name));
      const fin = (ll3.data?.list || []).find(x => x.id === linkId);
      if (!fin) return { fatal: 'api', detail: '终态回查未找到 ' + linkId };
      if (+fin.report_status !== 1) return { fatal: 'assert', detail: '回传未生效 report_status=' + fin.report_status };
      if (String(fin.new_recharge_template_id) !== tpl.biz_id + '|' + tpl.template_id) return { fatal: 'assert', detail: '充值模板未生效: ' + fin.new_recharge_template_id };
      // 2.12 与 node 通道同源：抖音内容库两字段直接出参，不拆旧小程序路径。
      const cp = await call('GET', '/tenant/link/copy?link_id=' + fin.id);
      const yyLaunch = ${yyLaunch.toString()};
      const launch = yyLaunch(cp.data, fin.id);
      if (cp.err || launch.error) return { ...out, fatal: 'launch-params', detail: '当前已选应用「' + APP_NAME + '」(type=' + String(app.type) + ') 未返回此链路的启动参数；请核对同链复制弹窗及应用配置（既有链接 ' + fin.id + ' 保留，禁止重建）: ' + (cp.err || launch.error), linkId: fin.id };
      else log('投放路径 ' + launch.url);
      out.linkInfo = { 链接ID: fin.id, 推广链接: fin.link_url, 投放路径: launch.url, 启动页面: launch.page, 启动参数: launch.params, 创建时间: fin.created_at, 模板名称: fin.recharge_template_name, 按链接回传: '已配置(' + fin.report_status + ')' };
      const code = '【T${holder()}-B' + ncBk(row.book_name) + '-P宜阅-PF中短-E${edan('yiyue')}-FG' + fin.id + '】';
      out.contract = { 命名码: code, 推广ID: String(fin.id), 推广链接: launch.url, 启动页面: launch.page, 启动参数: launch.params, 首个付费章: pay, 标号: mark, 书名: row.book_name };
      log('终态回查OK');
      return out;
    })()`);

    // 3. 结果分流（抽为 handleRun，页内/node 两通道共用）
    // 2026-10-23 改造：页内通道成功后顺手回写鉴权缓存（供下次 node 直跑；值禁打印）
    try {
      const a = await ev(`(async () => { let t=null; for (let i=0;i<localStorage.length;i++){const k=localStorage.key(i),v=localStorage.getItem(k)||''; if(/token/i.test(k)&&v.length>20)t=v;} if(!t){const u=localStorage.getItem('userInfo')||''; const m=u.match(/"token"\\s*:\\s*"([^"]{20,})"/); if(m)t=m[1];} return JSON.stringify({t, a: localStorage.getItem('app_id')}); })()`).catch(() => null);
      const P = JSON.parse(String(a || '{}'));
      if (P.t && P.a) { yySaveAuth(P.t, P.a); console.error('【宜阅API】鉴权已缓存（供 node 直跑）'); }
    } catch {}
    await handleRun(run, closeTab, t0);
  } catch (e) {
    console.error('【宜阅API】异常: ' + e.message);
    await closeTab(); process.exit(1);
  }
}
// ══ 入口改造（2026-10-23 作者令「开工」）：缓存命中 → node 直跑（纯 HTTP 免浏览器）；否则/失败回落页内通道 ══
if (process.env.YY_APPS_PROBE === '1') {
  const probe = await yyAppsProbeMain();
  console.log(JSON.stringify(probe));
  await new Promise(r => process.stdout.write('', r));
  process.exit(probe.ok ? 0 : 3);
} else if (process.env.YY_COPY_PROBE) {
  const probe = await yyCopyProbeMain();
  console.log(JSON.stringify(probe));
  await new Promise(r => process.stdout.write('', r));
  process.exit(probe.ok ? 0 : 3);
} else if (ticketKey) {
  const start = Date.now();
  const auth = yySnapshotAuth(readBrowserSnapshot(PROJ,ticketKey),ACC_IN,YNODE.idAnchor);
  if (VALIDATE_ONLY) {
    const candidates = await yyPoolCandidates({baseUrl:auth.origin,token:auth.token,appId:auth.appId,miniapp:YNODE.miniapp,appType:YY_APP_TYPE,includeCallback:false});
    yyValidatePoolCandidates(candidates,YNODE);
    console.log(JSON.stringify({ok:true,validation:'yy-before-business-write',businessWrites:0}));
  } else {
    const result = await nodeMain(start,auth);
    if (result?.__fallback) throw Error('宜阅票据执行失败，未重试建链');
    await handleRun(result,async () => {},start);
  }
} else {
  const t0 = Date.now();
  const nrun = await nodeMain(t0).catch(e => ({ __fallback: 'node通道异常:' + String(e && e.message || e) }));
  if (nrun && !nrun.__fallback) { await handleRun(nrun, async () => {}, t0); }
  else { console.error('【宜阅API】node 直跑跳过（' + (nrun?.__fallback || '空') + '）→ 走页内通道'); main(); }
}
