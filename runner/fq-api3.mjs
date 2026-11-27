// runner/fq-api3.mjs —— 番茄一阶段「真·纯 fetch 档」跑手（2a 三件套：零浏览器、零端口、零 CDP）
// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-09 2a 立项落成（作者令「改写+立项」；RE 全图与三件套实证=memories/番茄平台.md）：
//   ① a_bogus 本地算：node vm 沙箱跑 bdms.js 签名器（runner/fq-signer.mjs，assets/bdms-1.0.1.20.js）——
//      钩子照常给 ^/novelsale 请求签名，实测服务端 code=0（msToken 非必需，a_bogus-only 即过）。
//   ② cookie 脱浏览器提取：Chrome profile Cookies SQLite + v10 解密（runner/fq-cookie.mjs，实测 23/23 与 CDP 全等）。
//   ③ 业务头最小集=appid/apptype/distributorid 三元组（fq-oracle-probe bisect 实证；aduserid/agw-js-conv 不需要），
//      全部来自 get_available_packages 响应 → 零人工常量。
//   相比 fq-create1.mjs（DOM 全删）与 fq-api2.mjs（页面签名 oracle）：**完全不起浏览器**，如 jz-api 零口并行可用。
//   ⚠️ SDK 版本钉死（bdms 1.0.1.20）：签名失效先查 assets bundle 与站上版本（fq-signer.mjs 头注）。
//
// ⚠️ 档位口径（2026-11-13）：本文件=生产档（执行机 2026-11-10 切档令起；客户机 2026-11-13 起测试接入）；
//   fq-create1.mjs=DOM 逃生档，panel `FQ_RUNNER=fq-create1` 一键切换（两档并存、可任意切回，禁删 1 档）。
//
// 契约（与 fq-create1 逐键一致）：stdout 单行中文 JSON {书名/命名码/推广ID/推广链接/首个付费章/标号/男女频}，日志全 stderr。
// 退出码：0 成功 / 2 连接·签名·写入·回查异常 / 3 未登录（cookie 缺失/4001/CDP 兜底失败）/ 4 回传或充值模板候选未命中 / 5 多轮首页查询无精确同名本（A 类判定口径，含 ID 反查失败）
//         / 6 无应用（~~8 付费节点越界已废：2026-11-10 CSV 退出 L1，多章定价硬编码 KW_MULTI/NODE_MULTI~~）
// env：FQ_BOOK_ID / FQ_REUSE / FQ_DRY / FQ_MARK / FQ_APP_NAME / FQ_CB_NAME / FQ_RC_NAME / FQ_LINK_NAME /
//      FQ_TOTAL_PRICE / FQ_KW_PRICE / FQ_GENDER / FQ_FIRST_PAID / FQ_ROUNDS(10 多轮首页) / FQ_AFTER_ROUNDS(2) / FQ_PORT(CDP cookie 兜底口，缺省 portOf(9234)) /
//      FQ_BUDGET_S(540) / L1_CHAIN(std|nb) / FQ_PROFILE(cookie 来源 profile 目录) / FQ_BDMS(签名器 bundle)
// DRY：set_price / promotion/create 一律不发（打印 payload 即止）；读接口照发（只读零写入）。
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { acquireLease, releaseLease } from './operation-lease.mjs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ncBook } from './nc.mjs';
import { holder, edan, portOf, acc, isB, miniappOf, assertDNotRunning, FQ_C, chanName, chanSfx, linkNameEdan } from './account.mjs';
import { l1Callback, l1Recharge, l1Chain, l1Deploy } from './l1-params.mjs'; // l1Deploy=2026-11-13 deploy 整本价/千字价（与 fq-create1 同段对齐）
// 2026-11-13 C·常规 cid-2 双档（spec §3 #1b/#4/#5）：单源=account.chanSfx()（C + 非nb + L1_ACC_SET=cid-2）
//   ① _cInj CB/RC 改取 std2（防 env 遮蔽）② 链名尾标 -c2 ③ handoff 加 c2 分键
const CID2 = chanSfx() === '-c2';
import { L1_DUP_WIN_MS } from './l1dup.mjs';
import { createSigner, UA_DEFAULT } from './fq-signer.mjs';
import { readRunContext, handoffIdentity, handoffIdentityMatches } from './acc-set-context.mjs';
// fq-cookie.mjs 改惰性导入（signerInit 内 try/catch）：其 node:sqlite 依赖在客户机 Node 22.11 无 flag 时会炸模块加载
assertDNotRunning('fq-api3');

const FQ_BID = String(process.env.FQ_BOOK_ID || '').trim();
let BOOK = process.argv[2] || '';
if (!BOOK && !FQ_BID) { console.error('用法: node runner/fq-api3.mjs "书名"（或书名传空 + FQ_BOOK_ID=<book_id> 按ID反查书名）'); process.exit(2); }

const BASE = 'https://www.changdupingtai.com';
const T0 = Date.now();
const BUDGET_MS = +(process.env.FQ_BUDGET_S || 540) * 1000;
const walkedPgs = [];
let interrupt = null;
const die = async (code, ...msgs) => {
  for (const m of msgs) console.error(String(m));
  await new Promise(res => process.stdout.write('', res)); // stdout 排空再退（同 fq-create1 口径）
  process.exit(code);
};
const checkBudget = async (what) => {
  if (Date.now() - T0 <= BUDGET_MS) return;
  const used = Math.round((Date.now() - T0) / 1000);
  await die(2, `时间预算耗尽 FQ_BUDGET_S=${BUDGET_MS / 1000}s 已用=${used}s 已扫页=[${walkedPgs.join(',')}] 中断=${interrupt ? `第${interrupt}页` : '否'} 发生于${what} → 停问作者`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 2026-11-13 L1 配置自服务（设计 §3.2①，与 fq-create1 同段逐行对齐）：deploy 注入 env——先于下方 _cInj、仅 env 未显式给定：
//   env(deploy 注入) > l1Chain > 内置；deploy 盖过 FQ_C 缺省、不盖显式 env；C 五值守卫 deploy 有值=显式给定；客户机不注入=零变化
const _poolPriceNode = l1Chain('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {};
const _depT = l1Deploy('fq.totalPrice.' + acc());
const _depK = l1Deploy('fq.kwPrice.' + edan('番茄'));
if (_depT && !_poolPriceNode.totalPrice && !process.env.FQ_TOTAL_PRICE) process.env.FQ_TOTAL_PRICE = String(_depT);
if (_depK && !_poolPriceNode.kwPrice && !process.env.FQ_KW_PRICE) process.env.FQ_KW_PRICE = String(_depK);
if (_poolPriceNode.totalPrice && !process.env.FQ_TOTAL_PRICE) process.env.FQ_TOTAL_PRICE = String(_poolPriceNode.totalPrice);
if (_poolPriceNode.kwPrice && !process.env.FQ_KW_PRICE) process.env.FQ_KW_PRICE = String(_poolPriceNode.kwPrice);
// ── C 档注入 + 五值守卫（与 fq-create1 同源语义）──
if (acc() === 'C') {
  const _cInj = { FQ_APP_NAME: FQ_C.APP_NAME, FQ_CB_NAME: (process.env.L1_CHAIN === 'nb' ? ((l1Callback('番茄', 'C', 'nb') || {}).name || '') : CID2 ? ((l1Callback('番茄', 'C', 'std') || {}).name || '') : FQ_C.CB_NAME), FQ_RC_NAME: (process.env.L1_CHAIN === 'nb' ? ((l1Recharge('番茄', 'C', 'nb', '2') || {}).name || '') : CID2 ? ((l1Recharge('番茄', 'C', 'std', '2') || {}).name || '') : FQ_C.RC_NAME), FQ_TOTAL_PRICE: FQ_C.TOTAL_PRICE, FQ_KW_PRICE: FQ_C.KW_PRICE }; // 2026-11-09 C·NB 接线搬入 api3：NB 充值名取 l1-params nb 节点（抖超超小/1648638，作者 2026-11-09 给值）——原注空必触五值守卫 exit 4；2026-11-11 FQ_CB_NAME 同款按链取（NB=全回传 1880847411236899 单列，原恒注 FQ_C.CB_NAME=卡50 会把 NB 错选常规规则）；**2026-11-13 cid-2**：CB/RC 改取 std2（经 l1Chain 自动走 std2），cid-1 逐字节保持 FQ_C.*（spec §3 #1b 必改，否则 env 遮蔽 std2=错值建链不报错）
  for (const [k, v] of Object.entries(_cInj)) if (v && !process.env[k]) process.env[k] = String(v);
}
const APP_NAME = process.env.FQ_APP_NAME || miniappOf('番茄') || '跃雾小说';
const E段 = edan('番茄');
const OPERATOR = holder();
const sanitizeName = s => String(s).replace(/[^一-龥a-zA-Z0-9-]/g, '');
let LINK_NAME_RAW = '', LINK_NAME = '';
const CB_NAME = process.env.FQ_CB_NAME || (l1Callback('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std') || {}).name || 'roi';
const FQ_MARK_V = String(process.env.FQ_MARK || '2');
const RC_NAME = process.env.FQ_RC_NAME || (l1Recharge('番茄', acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std', FQ_MARK_V) || {}).name
  || (process.env.L1_CHAIN === 'nb' || acc() === 'B' ? '抖小-xzl' : (FQ_MARK_V === '2' ? '抖大B-wzl' : '抖大A-wzl'));
// 整本价按链取（2026-11-13 接线对齐 fq-create1 L109-113；客户机档案真源=account.json：常规 9.9 / NB 2）：
//   FQ_TOTAL_PRICE env > l1Chain(番茄,acc,链).totalPrice > 缺省分档（A19.9/B6.9）
const _priceNode = _poolPriceNode;
const _totalV = process.env.FQ_TOTAL_PRICE || _priceNode.totalPrice || '';
const TOTAL_PRICE = _totalV || (isB() ? '6.9' : '19.9');
// 2026-11-13 对齐 fq-create1 2026-11-10 三改口径（原 fq-api3 的 CSV 付费节点路与 KW_PRICE 旧档已漂移作废）：
//   多章=千字价格按 E 段硬编码（抖大2/抖小2/抖超超小1）+ 起始收费章节硬编码 6（章数<6 降第 2 章）；整本价见上。
const KW_MULTI = _priceNode.kwPrice || l1Deploy('fq.kwPrice.' + E段) || (E段 === '抖超超小' ? '1' : '2'); // 账户档 > deploy > 原按E段默认
const NODE_MULTI = Number(_priceNode.startChapter || 6);
const nodeFor = ch => (ch >= NODE_MULTI ? String(NODE_MULTI) : '2'); // 低于起始收费章 → 降为平台表单下限第 2 章
if (acc() === 'C') {
  const _need = [['FQ_APP_NAME', process.env.FQ_APP_NAME], ['FQ_CB_NAME', process.env.FQ_CB_NAME], ['FQ_RC_NAME', process.env.FQ_RC_NAME], ['FQ_TOTAL_PRICE', process.env.FQ_TOTAL_PRICE], ['FQ_KW_PRICE', process.env.FQ_KW_PRICE]].filter(([, v]) => !v).map(([k]) => k);
  if (_need.length) { console.error(`C 档番茄配置未回填（作者未给定，2026-10-29 守卫）：缺 ${_need.join('/')} → exit 4 停问；禁回落 A 档`); process.exit(4); }
}
const DRY = process.env.FQ_DRY === '1';
const GENDER = process.env.FQ_GENDER || '女频';
const FIRST_PAID = String(process.env.FQ_FIRST_PAID || '1');
const MARK = FQ_MARK_V;
const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tmp');
const CSV_PATH = ''; // 2026-11-10 付费节点表退出 L1（多章定价硬编码 KW_MULTI/NODE_MULTI），本变量仅留名兼容
const CHAIN_NB = process.env.L1_CHAIN === 'nb';
const RUN_CONTEXT = readRunContext();
const HANDOFF_IDENTITY = handoffIdentity(RUN_CONTEXT);
let HF = '';
const bakeNames = () => {
  const nameEdan = linkNameEdan('番茄');
  if (sanitizeName(nameEdan) !== nameEdan) throw new Error('番茄广告名称的 E 段仅支持常用汉字、字母、数字和连字符');
  LINK_NAME_RAW = process.env.FQ_LINK_NAME || chanName(BOOK, '番茄'); // 2026-11-13 cid-2 尾标 -c2
  LINK_NAME = sanitizeName(LINK_NAME_RAW);
  const setKey = HANDOFF_IDENTITY ? `set-${HANDOFF_IDENTITY.setId}-${HANDOFF_IDENTITY.digest.slice(0, 16)}-` : '';
  HF = path.join(TMP, `fq-handoff-${acc()}-${CHAIN_NB ? 'nb-' : ''}${CID2 ? 'c2-' : ''}${setKey}${BOOK}.json`); // 档 handoff 随身份摘要隔离
};

// ── 0) handoff 回放（与 fq-create1 逐语义一致）──
const replayHandoff = async (why) => {
  const hf0 = HF;
  if (!fs.existsSync(hf0)) await die(5, `回放：handoff 不存在 ${hf0} → 该书本链没跑过一阶段，停问作者（禁猜禁建链）`);
  let h = null;
  try { h = JSON.parse(fs.readFileSync(hf0, 'utf8')); } catch (e) { await die(2, `回放：handoff 解析失败 ${hf0}`); }
  if (String(h.书名) !== BOOK) await die(2, `回放：handoff 书名不符（${h.书名} ≠ ${BOOK}）→ 停问作者`);
  if (!handoffIdentityMatches(h.账户档身份 || null, HANDOFF_IDENTITY)) await die(2, '回放：handoff 账户档身份与当前账号/档/摘要/链/小程序不一致 → 停问作者');
  if (FQ_BID && String(h.书籍id) !== FQ_BID) await die(2, '同名 handoff 的书籍 ID 与本次指定 ID 不同，禁止复用');
  if (!h.推广ID || !String(h.推广链接 || '').startsWith('pages/')) await die(2, `回放：handoff 缺推广ID或链接非 pages/ → 停问作者`);
  const namingCode = h.命名码 || `【T${holder()}-B${ncBook(BOOK)}-P番茄-PF中短-E${edan('番茄')}-FG${h.推广ID}】`;
  console.error(`✅ 番茄一阶段【${why}】${BOOK}（零写入：链/价均用已有真值）FG=${h.推广ID} 链名=${h.链名 || '—'} 收费=${JSON.stringify(h.收费 || {})}`);
  console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: String(h.推广ID), 推广链接: String(h.推广链接), 首个付费章: String(h.首个付费章 || '1'), 标号: String(h.标号 || '2'), 男女频: String(h.男女频 || '女频') }));
  await new Promise(res => process.stdout.write('', res));
  process.exit(0);
};
const preflight = async () => {
  bakeNames();
  if (!DRY) {
    const linkKey = createHash('sha256').update(LINK_NAME).digest('hex');
    const lease = acquireLease('fq-link:' + acc() + ':' + linkKey, { purpose: 'fq-build-link' });
    if (!lease) await die(2, '同名番茄链正在执行，本次未建链');
    process.once('exit', () => releaseLease(lease));
  }
  if (HANDOFF_IDENTITY && !fs.existsSync(HF)) {
    const legacy = path.join(TMP, `fq-handoff-${acc()}-${CHAIN_NB ? 'nb-' : ''}${CID2 ? 'c2-' : ''}${BOOK}.json`);
    if (fs.existsSync(legacy) && Date.now() - fs.statSync(legacy).mtimeMs < L1_DUP_WIN_MS) await die(2, '旧格式 handoff 缺少可验证的账户档来源，30min窗内禁止静默复用或重复建链；请核对旧产物来源');
  }
  console.error(`审题: 书=《${BOOK}》 应用=${APP_NAME} 链=${CHAIN_NB ? 'NB' : '常规'} 链名=${LINK_NAME} 回传=${CB_NAME} 充值=${RC_NAME} ${DRY ? '【零写入 DRY 档】' : '【真写档】'} 【fq-api3 真·纯fetch档·零浏览器】`);
  if (LINK_NAME !== LINK_NAME_RAW) console.error(`  ⚠️ 链名已按平台规则清洗（去非法字符）: ${LINK_NAME_RAW} → ${LINK_NAME}`);
  if (process.env.FQ_REUSE === '1') await replayHandoff('复用档');
  const hfPrev = HF;
  if (fs.existsSync(hfPrev)) {
    const ageMs = Date.now() - fs.statSync(hfPrev).mtimeMs;
    if (ageMs < L1_DUP_WIN_MS) {
      console.error(`  [30min窗] 《${BOOK}》上次 handoff 距今仅 ${(ageMs / 3600e3).toFixed(1)}h（<30min）→ 自动复用（回放契约）`);
      await replayHandoff('30min窗内自动复用');
    } else {
      console.error(`  [30min窗] 上次 handoff 距今 ${(ageMs / 3600e3).toFixed(1)}h ≥30min → 放行重建（旧链保留）`);
    }
  }
};

// ── 0.5) 付费节点表：2026-11-10 已退出 L1（fq-create1 同口径）——多章定价=KW_MULTI/NODE_MULTI 硬编码，不再查表 ──

// ═════════════════════════ 本地签名器 + cookie（零浏览器）═════════════════════════
// fq-signer.mjs：node vm 沙箱跑 bdms.js → 对任意请求生成 a_bogus（实测服务端 code=0；msToken 非必需）。
// fq-cookie.mjs：profile Cookies SQLite + v10 解密取会话 cookie（实测 23/23 与 CDP 全等）。
// 业务头最小集=appid/apptype/distributorid 三元组（fq-oracle-probe bisect：aduserid/agw-js-conv 不需要），
//   取自 get_available_packages 响应 → 零人工常量；get_available_packages 本身不验签、裸查即得。
let SIGNER = null;
let COOKIE = '';
const CTX = {}; // 应用上下文三头（应用命中后注入：appid/apptype/distributorid）

// CDP 取 cookie（磁盘路失败时的兜底；2026-11-13 客户机实测：浏览器级 target Storage.getCookies，解密在浏览器进程内）
// 纪律：cookie 值绝不打印；错误消息遮蔽长值；value 按字节保真（CDP 回 UTF-8 串 → latin1 还原 wire 原始字节），
//   含控制字符的值丢弃（fq-cookie 同款纪律，实证非必需）。
const cdpCookie = async (port) => {
  for (let att = 0; ; att++) {
    try {
      const vr = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const ws = new WebSocket(vr.webSocketDebuggerUrl);
      const cks = await new Promise((res, rej) => {
        const to = setTimeout(() => { try { ws.close(); } catch {} rej(new Error('cdp-timeout')); }, 12000);
        ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Storage.getCookies' })));
        ws.addEventListener('message', ev => {
          let m = null; try { m = JSON.parse(String(ev.data)); } catch { return; }
          if (!m || m.id !== 1) return;
          clearTimeout(to);
          if (m.error) rej(new Error('cdp:' + String(m.error.message).slice(0, 60)));
          else res((m.result && m.result.cookies) || []);
        });
        ws.addEventListener('error', () => { clearTimeout(to); rej(new Error('cdp-error')); });
      });
      try { ws.close(); } catch {}
      const mine = cks.filter(c => String(c.domain || '').includes('changdupingtai'));
      const kept = mine.map(c => ({ n: c.name, v: Buffer.from(String(c.value || ''), 'utf8').toString('latin1') })).filter(x => !/[\x00-\x1F\x7F]/.test(x.v));
      return kept.map(x => `${x.n}=${x.v}`).join('; ');
    } catch (e) {
      if (att < 1) { await new Promise(r => setTimeout(r, 800)); continue; } // 瞬时（连接竞态）重试 1 次
      throw new Error(`CDP ${port} 取 cookie 失败: ${e && e.name || 'Error'} ${String((e && e.message) || '').slice(0, 60)} → 口 DOWN 则 ensure-port 拉起后重跑`);
    }
  }
};

async function signerInit() {
  // cookie：① 磁盘 fq-cookie（Linux/mac 执行机路；Windows Chrome=DPAPI 解不开、Node<23.5 无 node:sqlite → 失败落②）
  //        ② CDP 兜底（客户机 Windows 路；仅磁盘失败才走，保住「零口」语义）；两路都取不到 → exit 3
  const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const profName = { A: '.fanqie-profile', B: '.b-fanqie-profile', C: '.c-fanqie-profile' }[acc()] || '.fanqie-profile';
  const prof = process.env.FQ_PROFILE || path.join(REPO, profName);
  const snapshot = process.env.FQ_VERIFIED_COOKIE_B64;
  delete process.env.FQ_VERIFIED_COOKIE_B64;
  let ck = snapshot ? { ok: true, cookieStr: Buffer.from(snapshot, 'base64').toString('latin1') } : null;
  try {
    if (!ck) {
      const m = await import('./fq-cookie.mjs');
      ck = m.loadCookies({ profileDir: prof });
    }
  }
  catch (e) { console.error(`  磁盘 cookie 模块不可用（${e.code || String(e.message).slice(0, 40)}）→ 落 CDP 路`); }
  if (ck && ck.ok) {
    COOKIE = ck.cookieStr;
    if (snapshot) console.error('cookie(已验证会话快照)');
    else console.error(`cookie(磁盘) ${profName}（v10 解密 ${ck.ok}/${ck.total}，弃非法字节 ${ck.unsafe || 0}）`);
  } else {
    const port = +(process.env.FQ_PORT || portOf(9234));
    console.error(`cookie(磁盘) 不可用 → CDP ${port} 取`);
    try { COOKIE = await cdpCookie(port); } catch (e) { await die(3, `${e.message} → 停问作者（fq-create1 exit 3 同款救援：有头登录刷新 profile）`); }
    if (!COOKIE) await die(3, `CDP ${port} 无 changdupingtai cookie（登录态过期）→ 有头登录刷新后重跑`);
    console.error(`cookie(CDP) ${COOKIE.split(';').length} 条`);
  }
  SIGNER = createSigner({ ua: UA_DEFAULT, base: BASE });
  SIGNER.init();
  // 自检：签一条只读 URL 看 a_bogus 出没（不发请求）
  const probe = await SIGNER.sign('/novelsale/distributor/get_available_packages/v2/', 'GET');
  if (!probe || !/a_bogus=/.test(probe.url)) await die(2, `本地签名器自检失败（a_bogus 未生成）→ 检查 assets/bdms-1.0.1.20.js 与 SDK 版本（fq-signer.mjs 头注）`);
  console.error(`本地签名器就绪（a_bogus ✓；init=${SIGNER.note || '钩子装载即签'}）`);
}

// signSend：本地签名器生成 a_bogus → node 纯 fetch 执行 → 回 {status,json,text}
// 2026-11-11 RCA G1：第 5 参 retriable=false——只读白名单调用点传 true 才允许有限重试（≤2 次、间隔 1s、
//   每次重签重发，a_bogus 单次有效；每次重试前过 checkBudget 不许突破 FQ_BUDGET_S=540s）；
//   自定义收费(set_price)/建链(promotion/create)/建后回查 恒不传=零重试；本地签名失败/签名器自检失败不重试。
async function signSend(label, method, urlPath, body, retriable = false) {
  await checkBudget(label);
  const mask = s => String(s || '').replace(/[A-Za-z0-9+/_=%-]{20,}/g, '<略>');
  for (let att = 0; ; att++) {
    const signed = await SIGNER.sign(urlPath, method, body, CTX);
    if (!signed) { interrupt = label; await die(2, `本地签名失败（${label} ${method} ${String(urlPath).slice(0, 80)}）→ 停问作者`); }
    const hs = {
      'accept': 'application/json, text/plain, */*',
      'user-agent': UA_DEFAULT,
      'cookie': COOKIE, // 已 latin1 字节保真（fq-cookie.mjs），直接透传；再 utf8→latin1 反而破坏二进制值
      ...CTX,
    };
    if (body != null) hs['Content-Type'] = 'application/json';
    const ctl = AbortSignal.timeout(25000);
    let r;
    // ⚠ 错误消息禁带原值（undici 的 header 报错会把 cookie/头值原文带出来——2026-11-09 泄漏事故根治）；
    //   保留诊断：错误名 + 遮蔽后的 cause 消息（≥20 字符的长值一律 <略>）
    try { r = await fetch(signed.url, { method: signed.method, headers: hs, body: signed.method === 'GET' ? undefined : (signed.body ?? body), redirect: 'manual', signal: ctl }); }
    catch (e) {
      if (retriable && att < 2) { // 只读瞬时失败：重签重发（限 2 次），写段永不进此分支
        console.error(`  [重试] ${label} 第${att + 1}次（${(e && e.name) || 'Error'}）`);
        await checkBudget(label); await sleep(1000); continue;
      }
      interrupt = label;
      await die(2, `node fetch 异常（${label}）: ${e && e.name || 'Error'} cause=${mask(e && e.cause && e.cause.message)} → 停问作者`);
    }
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    console.error(`  [fetch] ${label}: ${signed.method} ${new URL(signed.url).pathname} → status=${r.status} code=${json && json.code}${json && json.message ? ' msg=' + String(json.message).slice(0, 40) : ''}`);
    // 2026-11-11 RCA G1 实测细化：fetch 成功但 body 非 JSON（实测「搜书 p1 status=200 code=null → rowsOf(null) → 搜书异常」）
    //   同属只读瞬时形态 → 与 fetch 失败同走有限重试；retriable=false（写段/回查）永不触发，正常一次成功不打 [重试]
    if (retriable && json == null && att < 2) {
      console.error(`  [重试] ${label} 第${att + 1}次（body 非 JSON json=null）`);
      await checkBudget(label); await sleep(1000); continue;
    }
    return { status: r.status, json, text };
  }
}

// ═════════════════════════ API 契约层（P0 六接口）═════════════════════════
const rowsOf = (j) => {
  const d = (j && j.data) !== undefined ? j.data : j;
  if (Array.isArray(d)) return d;
  for (const src of [d, j]) {
    if (src && typeof src === 'object') {
      for (const k of ['list', 'items', 'records', 'config_list', 'template_list', 'recharge_template_list']) if (Array.isArray(src[k])) return src[k];
    }
  }
  return [];
};

async function getPackages() {
  const r = await signSend('应用清单', 'GET', '/novelsale/distributor/get_available_packages/v2/', undefined, true /* retriable=true 只读白名单 */);
  if (r.json && +r.json.code === 4001) await die(3, `应用清单 4001 "User not login" → 会话未登录，需作者有头登录后重跑`);
  const apps = [];
  for (const arr of Object.values((r.json && r.json.available_packages) || {})) for (const a of arr || []) apps.push(a);
  return apps;
}

async function detailBook(bid) {
  const r = await signSend(`详情 ${bid}`, 'GET', `/novelsale/distributor/content/book/detail/v1/?book_id=${bid}`, undefined, true /* retriable=true 只读白名单 */);
  return (r.json && r.json.data) || null;
}

async function chapterInfo(bid) {
  const r = await signSend(`章节 ${bid}`, 'GET', `/novelsale/distributor/content/chapter/info/v1?book_id=${bid}&page_index=0&page_size=20`, undefined, true /* retriable=true 只读白名单 */);
  const first = rowsOf(r.json)[0];
  return first && first.item_id ? String(first.item_id) : '';
}

async function searchBooks(query, pageIndex) {
  const r = await signSend(`搜书 p${pageIndex}`, 'GET', `/novelsale/distributor/content/book/list/v1?permission_statuses=3,4&search_type=2&query=${encodeURIComponent(query)}&page_index=${pageIndex}&page_size=10`, undefined, true /* retriable=true 只读白名单 */);
  return { rows: rowsOf(r.json), raw: r.json };
}

async function listCallbacks() {
  const r = await signSend('回传配置', 'GET', '/novelsale/distributor/ad_callback_config/config_list/v1/?page_index=0&page_size=50&media_source=1', undefined, true /* retriable=true 只读白名单 */);
  const rows = rowsOf(r.json);
  if (!rows.length) console.error(`  [响应形态] config_list: ${String(r.text).slice(0, 300)}`);
  return rows;
}

async function listRecharge(bid) {
  const r = await signSend('充值模板', 'GET', `/novelsale/distributor/template/get_recharge_template_list/v2?page_index=0&page_size=50&book_id=${bid}`, undefined, true /* retriable=true 只读白名单 */);
  const rows = rowsOf(r.json);
  if (!rows.length) console.error(`  [响应形态] recharge_template: ${String(r.text).slice(0, 300)}`);
  return rows;
}

// 写接口：DRY 一律不发（打印 payload 即止）；真写档经 oracle 签名后 node 执行
async function setPrice(payload) {
  const body = JSON.stringify(payload);
  if (DRY) { console.error(`  【DRY 档】set_price 不发（payload: ${body}）`); return { json: { code: 0, data: {} } }; }
  const r = await signSend('自定义收费(set_price)', 'POST', '/novelsale/distributor/book/set_price/v1', body);
  return r;
}

async function createPromotion(payload) {
  const body = JSON.stringify(payload);
  if (DRY) { console.error(`  【DRY 档】promotion/create 不发（payload: ${body}）`); return { json: { code: 0, data: {} } }; }
  const r = await signSend('建链(promotion/create)', 'POST', '/novelsale/distributor/promotion/create/v1', body);
  return r;
}

// ═════════════════════════ 主流程 ═════════════════════════
await signerInit();
if (BOOK) await preflight();

// 应用清单 + 登录判据 + 应用命中
const apps = await getPackages();
const acands = apps.filter(a => String(a.app_name) === APP_NAME &&
  (!process.env.FQ_APP_TYPE || String(a.app_type) === process.env.FQ_APP_TYPE));
if (!acands.length) await die(6, `应用清单无 ${APP_NAME}（候选: ${apps.map(a => a.app_name).join('、') || '空'}）→ exit 6 停问`);
const app = acands.find(a => +a.novel_genre_tag === 2) || acands[0];
console.error(`应用命中: ${app.app_name} app_type=${app.app_type} app_id=${app.app_id} distributor_id=${app.distributor_id} 长短篇tag=${app.novel_genre_tag}`);
CTX.appid = String(app.app_id); CTX.apptype = String(app.app_type); CTX.distributorid = String(app.distributor_id); // 业务头三元组（⑨ 实证必带）

// ── 纯ID行：按 FQ_BOOK_ID 详情接口反查书名（fq-create1 同语义：三路兜底收敛为 detail API 主路 + 失败停问）──
if (!BOOK) {
  const d = await detailBook(FQ_BID);
  const nm = d && d.book_name ? String(d.book_name) : '';
  if (!nm) await die(5, `ID 反查书名失败：FQ_BOOK_ID=${FQ_BID} 详情接口未回书名 → 停问作者（纯ID行无书名可回落，禁猜）`);
  BOOK = nm;
  console.error(`[ID反查] FQ_BOOK_ID=${FQ_BID} → 《${nm}》`);
  await preflight();
}

// ── 搜书：**多轮首页查询**（2026-11-13 作者令；探针实证：命中恒 p0[0]、结果集=每次独立采样、单窗未命中≠无书）──
//   每轮只查 page_index=0（0 基首页，1 个 GET）；首中后再补 FQ_AFTER_ROUNDS(2) 轮首页收同名副本（单章优先/create 备胎）→ 停；
//   全部轮次不中 → exit 5（多轮无书判定=A 类）；CDP 深翻页整段废除（命中时恒首页、未命中时翻穿也翻不出采样窗）。
const ROUNDS = +(process.env.FQ_ROUNDS || 10);
const PGS_PER_ROUND = FQ_BID ? 3 : 1; // ID 直选档每轮多扫 2 页（同名副本按 id 钉选需更宽视野）；名字搜恒首页
const AFTER_HIT_ROUNDS = +(process.env.FQ_AFTER_ROUNDS || 2); // 首中后补收副本轮数（每轮 1 GET）
const cands = new Map(); // book_id -> row（首见序）
// 2026-11-11 RCA（移植 fq-create1 2026-11-05 H1 实现）：跨轮累计扫到的行（只读缓存，按 book_id 去重）——
//   exit5「搜索无精确同名本」时按「与 BOOK 公共前缀长度降序」给近似候选提示；只提示不放宽（禁前缀/包含匹配、禁自动换书）
const nearCands = new Map();
const addNear = rows => { if (Array.isArray(rows)) for (const r of rows) if (r && r.book_id != null) nearCands.set(String(r.book_id), r); };
let firstHitRd = 0;
for (let rd = 1; rd <= ROUNDS; rd++) {
  await checkBudget(`搜书第${rd}轮`);
  for (let pg = 0; pg < PGS_PER_ROUND; pg++) { // 0 基分页（应用 page_index=0=首页，2026-11-09 fq-oracle-probe ⑤ 实证）
    await checkBudget(`搜书第${rd}轮p${pg}`);
    walkedPgs.push(`${rd}-p${pg}`);
    let rows = [];
    try { ({ rows } = await searchBooks(BOOK, pg)); } catch (e) { interrupt = `第${rd}轮p${pg}`; await die(2, `搜书异常: ${e.message}`); }
    addNear(rows); // 累计近似候选（只读缓存，供 exit5 提示；不参与取书判定）
    if (!rows.length) break;
    if (rd === 1 && pg === 0) console.error(`  [样本] 首页 ${rows.length} 行: ${rows.slice(0, 5).map(x => `${x.book_name || x.name || '?'}(${x.book_id || x.id || '?'}|${x.chapter_amount ?? x.chapter_count ?? '?'}章)`).join('、')}`);
    for (const r of rows) {
      const id = String(r.book_id || '');
      if (!id) continue;
      const exact = String(r.book_name || '') === BOOK;
      const idHit = FQ_BID && id === FQ_BID;
      if ((exact || idHit) && !cands.has(id)) cands.set(id, r);
    }
    if (FQ_BID && cands.has(FQ_BID)) break;
  }
  if (FQ_BID && cands.has(FQ_BID)) { console.error(`  已按 FQ_BOOK_ID=${FQ_BID} 命中指定书籍（第${rd}轮）→ 收候选 ${cands.size} 本，不再凑副本`); break; }
  if (cands.size && !firstHitRd) { firstHitRd = rd; console.error(`  第${rd}轮命中 → 收候选 ${cands.size} 本（探针实证命中恒首页）`); }
  else if (cands.size) console.error(`  第${rd}轮补收副本 → 累计 ${cands.size} 本`);
  else if (rd === 1 || rd % 3 === 0) console.error(`  第${rd}轮未命中 → 重查（采样独立，多轮才判无书）`);
  if (firstHitRd && rd >= firstHitRd + AFTER_HIT_ROUNDS) { console.error(`  命中即停（首中第${firstHitRd}轮，补收 ${rd - firstHitRd} 轮 → 共 ${cands.size} 本）`); break; }
  if (rd < ROUNDS) await sleep(400);
}
if (FQ_BID && !cands.has(FQ_BID)) {
  await die(5, `搜索未见作者指定的书籍 ID=${FQ_BID}（书《${BOOK}》，给定 FQ_BOOK_ID 直选档）→ 多轮首页查询全不中（A 类判定口径）→ 停问作者（已走查=[${walkedPgs.join(',')}]）`);
}
// 2026-11-11 RCA（体验缺口根治，移植 fq-create1 H1）：0 精确同名时给「近似候选」提示——
//   口径不放宽：禁前缀/包含匹配、禁自动换书、取书标准仍=全名精确匹配；仅供提示作者换完整书名重跑
if (!cands.size) {
  const pfx = s => { let i = 0; const a = String(s || ''), b = String(BOOK || ''); while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i; };
  const top5 = [...nearCands.values()].sort((x, y) => pfx(String(y.book_name || '')) - pfx(String(x.book_name || '')) || String(y.book_name || '').length - String(x.book_name || '').length).slice(0, 5);
  if (top5.length) {
    console.error(`  近似候选（与《${BOOK}》公共前缀降序 top${top5.length}，仅供提示，匹配口径不放宽）：`);
    top5.forEach(r => console.error(`    ${JSON.stringify(String(r.book_name || ''))} id=${r.book_id} ${r.chapter_amount ?? r.chapter_count ?? '?'}章`));
    console.error(`  若目标书为其中之一 → 请用其完整书名重跑（口径不放宽，禁自动改匹配）`);
  } else {
    console.error(`  近似候选：本轮未扫到任何行（无缓存可提示）`);
  }
}
if (!cands.size) await die(5, `多轮（${ROUNDS} 轮首页查询）均无精确同名《${BOOK}》 → 平台无该书（A 类，2026-11-11 判定口径：多轮全不中才判无书）→ 停问作者（已走查=[${walkedPgs.join(',')}] 中断=${interrupt || '否'}）`);
console.error(`  候选 ${cands.size} 本: ${[...cands.keys()].join('、')}`);

// ── 定候选：FQ_BID 钉选恒最前；否则**单章优先**（11-10 口径：单章=整本价在前、多章=千字在后，组内平台返回序）──
let picked = null;
{
  const list = [...cands.entries()].map(([id, r]) => ({ id, r }));
  const pinned = FQ_BID ? list.filter(x => x.id === FQ_BID) : [];
  const rest = list.filter(x => !pinned.includes(x));
  const chOf = x => +(x.r.chapter_amount ?? x.r.chapter_count ?? 0);
  const ordered = [...pinned, ...rest.filter(x => chOf(x) === 1), ...rest.filter(x => chOf(x) !== 1)];
  for (const { id, r } of ordered) {
    const chapters = +(r.chapter_amount ?? r.chapter_count ?? 0);
    const genre = r.genre !== undefined ? +r.genre : undefined;
    const row = { id, name: String(r.book_name || ''), chapters, genre, start: r.start_percentage, root: r.root_book_id, multi: !!r.is_multi_version, raw: r };
    picked = chapters === 1 ? { ...row, mode: '整本', node: null } : { ...row, mode: '章节', node: nodeFor(chapters) };
    break;
  }
}
if (!picked) await die(5, `无可用精确同名本：《${BOOK}》候选=[${[...cands.keys()].join(',')}] → 停问作者`);
if (FQ_BID && picked.name && picked.name !== BOOK) console.error(`  ⚠️ 对照警告：FQ_BOOK_ID=${FQ_BID} 命中书名「${picked.name}」≠ 请求名「${BOOK}」→ 以 ID 为准（jz1 2026-11-09 口径）`);
console.error(`  定候选: ID=${picked.id} 章数=${picked.chapters} mode=${picked.mode}${picked.node ? ` 起始收费章节=${picked.node}` : ''} genre=${picked.genre}`);

// ── 详情补 genre + 章节 item_id（多版本书 chapter/info 对 root 形态恒空 → 双 ID 兜底）──
if (picked.genre === undefined) {
  const d = await detailBook(picked.id);
  if (d && d.genre !== undefined) picked.genre = +d.genre;
}
if (picked.genre === undefined) await die(2, `genre 未取到（book_id=${picked.id}）→ 停问作者`);
let item_id = await chapterInfo(picked.id);
if (!item_id && picked.root && String(picked.root) !== picked.id) item_id = await chapterInfo(String(picked.root));
if (!item_id) await die(2, `章节 item_id 未取到（book_id=${picked.id}，含 root 兜底）→ 停问作者`);
console.error(`  item_id（第一章）= ${item_id}  genre=${picked.genre}`);

// ── 回传/充值模板按名取 id（表单候选未命中=exit 4，同 fq-create1 语义）──
const cbRows = await listCallbacks();
const nameOf = x => String(x.name || x.config_name || x.ad_callback_config_name || x.template_name || x.recharge_template_name || x.recharge_name || '');
const cb = cbRows.find(x => nameOf(x) === CB_NAME);
if (!cb) await die(4, `回传规则「${CB_NAME}」未命中（候选: ${cbRows.map(nameOf).filter(Boolean).join('、') || '空'}）→ exit 4 停问`);
const rcRows = await listRecharge(picked.id);
const rc = rcRows.find(x => nameOf(x) === RC_NAME);
if (!rc) await die(4, `充值模版「${RC_NAME}」未命中（候选: ${rcRows.map(nameOf).filter(Boolean).join('、') || '空'}）→ exit 4 停问`);
const cbId = cb.id ?? cb.config_id ?? cb.ad_callback_config_id;
const rcId = rc.id ?? rc.template_id ?? rc.recharge_template_id;
console.error(`  回传=${CB_NAME}(${cbId}) 充值=${RC_NAME}(${rcId})`);

// ── 写 payload（P0 契约；整本=元→分，千字价恒填不换算；阅读百分比=保持现值）──
let pricePayload;
if (picked.mode === '整本') {
  if (picked.start === undefined || picked.start === null) await die(2, `start_percentage 未取到（book_id=${picked.id}，整本模式需回填「保持现值」值）→ 停问作者`);
  pricePayload = { book_id: picked.id, start_percentage: +picked.start, total_price: Math.round(parseFloat(TOTAL_PRICE) * 100), genre: picked.genre };
} else {
  pricePayload = { book_id: picked.id, short_start_chapter: +picked.node, short_thousand_words_price: Math.round(parseFloat(KW_MULTI) * 100), genre: picked.genre };
}
const createPayload = {
  book_id: picked.id, oa_book_store_scene: 2, item_id, promotion_name: LINK_NAME, media_source: 1,
  ad_callback_config_id: cbId, recharge_template_id: rcId, batch_num: 1, landing_info: { landing_type: 1, content_type: 1 },
};
console.error(`  set_price payload: ${JSON.stringify(pricePayload)}`);
console.error(`  建链 payload: ${JSON.stringify(createPayload)}`);

// ── 执行两写（DRY 内部跳过）──
const sp = await setPrice(pricePayload);
if (!DRY && !(sp.json && +sp.json.code === 0)) await die(2, `自定义收费失败: ${String(sp.text).slice(0, 200)} → 停问作者（禁重跑）`);
console.error(`  ✅ 自定义收费已${DRY ? '（DRY 未发）' : '写入'}`);
const cr = await createPromotion(createPayload);
const crj = cr.json || {};
if (!DRY && !(crj && +crj.code === 0)) await die(2, `建链失败: ${String(cr.text).slice(0, 200)} → 停问作者（禁重跑，防重复建链）`);
console.error(`  ✅ 建链${DRY ? '（DRY 未发）' : '已提交'}`);

// ── 回查裁决（同 fq-create1：链名过滤取末条；未命中 → 建链回包兜底；再无 → die 2）──
let fg = String(crj?.data?.promotion_id || '');
let promoUrl = String(crj?.data?.promotion_url || '');
if (DRY) {
  console.error(`  【DRY 档】跳过回查（链未真建）`);
} else {
  let ov = null;
  for (let a = 0; a < 4 && !ov; a++) {
    const rr = await signSend(`回查 p${a + 1}`, 'GET', `/novelsale/distributor/promotion_overview/v1?book_name=${encodeURIComponent(BOOK)}&begin_date=&end_date=&scene=0&page_index=0&page_size=20`);
    try {
      const mine = rowsOf(rr.json).filter(x => String(x.promotion_name || '') === LINK_NAME);
      if (mine.length) ov = mine[mine.length - 1];
    } catch {}
    if (!ov) await sleep(2000);
  }
  if (!ov) {
    const fgc = String(crj?.data?.promotion_id || crj?.data?.id || '');
    const urlc = String(crj?.data?.promotion_url || '');
    if (fgc && urlc.startsWith('pages/')) {
      console.error(`  ⚠️ 回查未命中，采用建链回包真值 promotion_id=${fgc}（请人工在后台核对该链存在）`);
      fg = fgc; promoUrl = urlc;
    } else {
      await die(2, `建后回查未命中链名「${LINK_NAME}」→ 停问作者（禁重跑，防重复建链）`);
    }
  } else {
    fg = String(ov.promotion_id || '');
    promoUrl = String(ov.promotion_url || '');
    console.error(`  回查命中: promotion_id=${fg} url=${String(promoUrl).slice(0, 60)}…`);
  }
}

// ── 固定口径校验 + 产物（同 fq-create1）──
if (!DRY && !promoUrl.startsWith('pages/')) await die(2, `推广链接不是 pages/ 开头（实得 ${String(promoUrl).slice(0, 80)}）→ 停问作者`);
if (!DRY && !/^1879|^1880/.test(fg)) console.error(`⚠️ 推广ID 非 1879/1880 段（${fg}）——照实上报，不停`);
const namingCode = `【T${OPERATOR}-B${ncBook(BOOK)}-P番茄-PF中短-E${E段}-FG${fg || 'DRY'}】`;
const handoff = {
  书名: BOOK, 库书名: picked.name, 命名码: namingCode,
  ...(HANDOFF_IDENTITY ? { 账户档身份: HANDOFF_IDENTITY } : {}),
  推广ID: fg, 推广链接: promoUrl,
  首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER,
  书籍id: picked.id, item_id, 章节数: picked.chapters, genre: picked.genre,
  收费: picked.mode === '整本' ? { 模式: '整本', 整本价: TOTAL_PRICE, 阅读百分比: '保持现值' } : { 模式: '章节', 起始收费章节: picked.node, 千字价格: KW_MULTI },
  回传规则: CB_NAME, 充值模板: RC_NAME, 媒体渠道: '巨量引擎',
  链名: LINK_NAME, 应用: { appType: app.app_type, appId: app.app_id, distributorId: app.distributor_id },
  DRY, set_price_payload: JSON.stringify(pricePayload), create_payload: JSON.stringify(createPayload),
  采集于: new Date().toISOString(),
};
if (DRY) {
  console.error(`  【DRY 档】不落 handoff（防污染 30min 防重判据）；内容: ${JSON.stringify(handoff).slice(0, 400)}…`);
} else {
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(HF, JSON.stringify(handoff, null, 2));
  console.error(`  handoff → ${HF}`);
}
console.error(`✅ 番茄一阶段建链${DRY ? '（DRY 未真写）' : '完成'}（fq-api3 真·纯fetch档·零浏览器 FG=${fg || 'DRY'} 链=${LINK_NAME} 收费=${picked.mode === '整本' ? '整本' + TOTAL_PRICE : '第' + picked.node + '章起·千字' + KW_MULTI}）`);
console.log(JSON.stringify({ 书名: BOOK, 命名码: namingCode, 推广ID: fg, 推广链接: promoUrl, 首个付费章: FIRST_PAID, 标号: MARK, 男女频: GENDER }));
await die(0);
