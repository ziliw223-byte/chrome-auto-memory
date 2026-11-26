#!/usr/bin/env node
// 点众第一阶段·单本全流程（2026-10-07 教学固化；口径见 memories/点众平台.md）
// 用法: node runner/dz-run1.mjs "书名" [A|B]   （账号可选，默认 A→未命中自动 B）
// 2026-11-03 作者令·出链即停（缺省单链·中短槽优先）：order=A(中短)→B(超短)，任一槽出链（新建回查命中或 <30min 复用）
//   即 break 不再跑下一槽；槽A 无书才兜底跑槽B；异常照旧即停呈报（禁换路）。DZ_TWO_SLOTS=1 逃生恢复双槽都建
//   （推翻 2026-10-16「1347+1355 都建」双槽令；V3 同步生效=单链，网关取尾段歧义随之消失）
// 流程: 登录判定→书库搜书(精确取行,男女频/章节数)→详情页找首个付费￥→算标号→表单填口径→确定→推广列表回查 FG+推广链接→一条链连跑:
//   第二阶段 ocean-add（商品）→ 第四阶段 cl-run4（创量 VAR 段→存为新策略）→ 停（素材段人工）
//   **第三阶段 remark-apply（账户备注）已从链中删除**（2026-10-19 作者令「压根不需要第三阶段，模板替代了，第三阶段就是累赘」）
// PF 硬编码「中短」（作者令 2026-10-08）；跳过开关: DZ_SKIP_OCEAN=1 / DZ_SKIP_CL=1（DZ_SKIP_REMARK=1 随三阶段删除，传了也无读取点）
// B 档口径（2026-10-16 作者令，探针实证）: 回传=ROI(448183)、充值面板固定抖小(18580305) 不随标号切；
//   推广列表新增「启动页面/启动参数」两列直读（B 侧操作列无「查看」按钮，A 侧无此两列）→ 进 stdout JSON 与交接产物
// 交接产物: runner/tmp/dz-handoff-<书名>.json（书名/FG/推广链接/命名码等，素材段用）
// 退出码: 0 成功；2 页面/提交异常（停下问）；4 字段不符；5 双账号均无此书
//   10 平台拒绝建链（POST 回包是 JSON 但 data 空且 msg 非空 → STOP 打平台原文停问；2026-11-03 batch-20261103-120031-f43d-b RCA 加，
//      病灶=原先这种回包被当成「响应非 JSON」静默放行 → 继续回查必 exit2 且日志看不出平台说了什么；禁给建链 POST 加任何重试；
//      码值取 10 不取 6——跨平台码表里 6=创建后回查未命中〔sw/zh 本义〕，用 6 会让点众这条被误读成回查问题）
// DZ_NO_SUBMIT=1 只填不提交（冒烟）
// 引擎号账本/exit 6 索号机制 **已删除（2026-10-19 作者令「早就废弃掉引擎号这个部分了」）**：
//   原每书 3 号从 runner/engine-ledger.json 自动分配、号不够 exit 6 索号——整套移除；四阶段账户早已改
//   模板内预生成（见 cl-run4.mjs 注释，其不读 CL_ACCOUNTS）；账本 engine-ledger.json 与 memories/引擎号.md 一并删除
// DZ_API=1 API 主路（2026-10-17 作者令「开P1」）：搜书/首付章/推广列表回查三段走页面内 fetch 接口直调，
//   实测一阶段 87s→9.3s（9.4×，四步工作段 17×）；接口来自 tmp/dz-net.mjs 抓包实证，无签名无 CSRF。
//   字段映射逐字核对 UI 列值（2026-10-17 反查实证）：推广链接=spreadLink／启动页面+启动参数=spreadLink 拆「?」前后段／
//   回传规则=huichuan_name／充值模板=recharge_name／创建=utime；章表付费位=isPay(1=付费)。缺省（不设）=UI 旧路保底，零改动。
//   写段（建链 POST）：2026-10-19 作者令「我授权 干」+「接入」→ **纯 API 无点击**（submitPureApi：
//   GET 建链页 HTML 正则提取 row[admin_id] 做归属硬闸 + POST 同 URL，body=36 字段 dump 模板逐字节实证）。
//   2026-11-04 作者令改：模板里「自定义短剧收费配置」由默认关闭改**启用**（charge_switch=1／起始0／看点随 E 段 100/400/200），
//   36 字段个数与其余字段不变（dump 旧值 charge_switch=0/空 已作废，DZ_DUMP_POST 现吐新值）。
//   逃生：DZ_WRITE_UI=1 回旧 submitApi（DOM 填表+浏览器序列化）；不设 DZ_API=1 整体回 UI 旧路保底。
// DZ_SLOT_PROBE=1 单口双号槽位探针（2026-10-16 阶段3⑦）：逐槽检测 9268 当前在线账号（不符自动点开
//   「切换账号」窗口点目标行 ▶切换）即止——零写入不搜书不占号不落交接，专供切换自动化验证
import fs from 'node:fs';
import { fileURLToPath } from 'node:url'; // 2026-10-19 跨平台 codemod 补
import { ncBook } from './nc.mjs';
import { cfgName, dzCfgName, chanName, chanPrefix, holder, edan, l1NbTplOf, isB, isC, isT1, acc, assertDNotRunning, chanSfx } from './account.mjs'; // A/B 双账号 2026-10-16；TIER 档位 2026-10-21；isC=三账号 2026-10-23；D 未就绪守卫 2026-10-23；acc=账号轴真源（2026-11-05 契约「账号」键改用它，原误填槽位字母）；chanSfx=2026-11-13 C·cid-2 链名/handoff 尾标
import { l1Callback, l1Recharge, l1Deploy } from './l1-params.mjs'; // 2026-11-02 三参数真源（点众 L1 无小程序字段）
import { l1ShouldReuse } from './l1dup.mjs'; // 2026-11-02 作者令·L1 30min 统一防重窗
import { bSetLoginCred, bSetActive } from './acc-sets.mjs'; // 档账号密码与点众收费配置
import { acquirePageLock, releasePageLock } from './page-lock.mjs'; // 2026-11-09 多路并行·回落锁（页内通道互斥）
import { lookup as dnsLookup } from 'node:dns/promises'; // 2026-11-10 RCA B1-1：网络级失败诊断取 DNS 解析（只读，3s 上限，禁写盘禁落凭据）
import net from 'node:net'; // 2026-11-10 RCA B1-5（第 2 轮）：网络可达性快探=纯 TCP connect 443（零 HTTP、零凭据）
import { spawn } from 'node:child_process'; // 2026-11-19 作者令：ensure-port 前置（auto-login 档环境就绪闸）
import { readDzBindings } from './dz-authswitch.mjs';
import { loadAutomaticTicket, verifyAutomaticTicket, dzRows, dzRequest } from './automatic-l1-ticket.mjs';
import { extractDzOwner, readDzOwner } from './dz-owner.mjs';
import { resolveDzSlotSessions, dzSlotCacheKey } from './dz-slot-session.mjs';
import { readRunContext } from './acc-set-context.mjs';
import { probeRenderer, hardRestartPort, machineSnapshot, diagCdp } from './cdp-heal.mjs'; // 2026-11-10 RCA B2：开跑前就绪闸 + 超时判因（照 cl-run4.mjs:72 同款接法：只读探针/自愈，零平台分支）
assertDNotRunning('dz-run1'); // D 档参数未回填 → exit 4（禁静默用 A 的 CB/TPL 参数跑 D）
// 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名可空但必须给 DZ_BOOK_ID → 槽内按ID反查书名
let BOOK = process.argv[2] || '';
// 2026-11-16 保存档预登录修：DZ_SLOT_PROBE=1 槽位探针档豁免书名（panel accSetPreLogin 传 ['',槽字母]+DZ_SLOT_PROBE=1，
//   原闸不认该位 → 打印用法 exit1 → dz-prelogin-failed 拒存；探针零写入本就不需要书名）
if (!BOOK && !process.env.DZ_BOOK_ID && process.env.DZ_LIST_TPL !== '1' && process.env.DZ_LIST_ACCT !== '1' && process.env.DZ_SLOT_PROBE !== '1' && process.env.DZ_LOGIN_ONLY !== '1') { console.error('用法: node runner/dz-run1.mjs "书名" [A|B]（或 DZ_LIST_TPL=1 只读枚举回传/充值候选表；或 DZ_LIST_ACCT=1 只读枚举绑定账号列表〔档管理账号→小程序绑定〕；或书名传空 + DZ_BOOK_ID=<bookId> 按ID反查书名；或 DZ_SLOT_PROBE=1 槽位探针档〔零写入，书名可空〕；或 DZ_LOGIN_ONLY=1 登录只刷档〔零业务写入，逐槽 ensureLogin〕）'); process.exit(1); }
const ONLY = (process.argv[3] || '').toUpperCase();
//   ⚠️ 2026-10-24 当天曾按「NB 链走 B 侧账号 DZ_L1_NB」改过本段，**同日作者令换回原策略**（「先把A侧的NB空出来，
//      A的常规照以前的一类不变」）→ 已全量回滚：阶段1 一律原账号原口径，NB 只在创量(L4)侧多传微信小程序。
const listingOnSelectedPort = process.env.DZ_PORT && (process.env.DZ_LIST_TPL === '1' || process.env.DZ_LIST_ACCT === '1');
const VERIFIED_SLOTS = resolveDzSlotSessions(process.env);
const DZ_CONTEXT = readRunContext();
const detachedSlots = Boolean(process.env.DZ_TICKET_A || process.env.DZ_TICKET_B);
let slotTicket = null;
if (detachedSlots && (!DZ_CONTEXT || !VERIFIED_SLOTS || process.env.DZ_API !== '1' || process.env.DZ_WRITE_UI === '1')) throw Error('dz-ticket-context-required');
if (DZ_CONTEXT) {
  if (DZ_CONTEXT.platform !== '点众' || !VERIFIED_SLOTS) throw new Error('dz-selected-set-verified-slots-required');
  const node = DZ_CONTEXT.entry.plats?.点众;
  for (const slot of ['A', 'B']) {
    const anchor = String(node?.slots?.[slot]?.idAnchor || (typeof node?.idAnchor === 'object' ? node.idAnchor[slot] : '') || '');
    if (detachedSlots && process.env['DZ_TICKET_'+slot]?.slice(0,16) !== VERIFIED_SLOTS[slot].session) throw Error('dz-ticket-slot-mismatch');
    if (!anchor || anchor !== VERIFIED_SLOTS[slot].idAnchor) throw new Error('dz-selected-set-owner-anchor-mismatch');
  }
}

// BID runs already carry verified slot sessions and cannot use legacy login configuration.
const CFG = DZ_CONTEXT ? { accounts: {} }
  : listingOnSelectedPort ? {} : JSON.parse(fs.readFileSync(new URL('./' + dzCfgName(), import.meta.url)));
const slotPort = slot => VERIFIED_SLOTS?.[slot]?.port || Number(process.env.DZ_PORT) || CFG.accounts?.[slot]?.port;
const slotOwner = slot => VERIFIED_SLOTS?.[slot]?.idAnchor || String(CFG.accounts?.[slot]?.adminId || ''); // ACCOUNT=B→config-dz-b.json；B+TIER=1→config-dz-t1b.json（一类 B 新账号 9290/9291）

// ── 2026-01-08 只读枚举档（T3b-b 探针选型，同 fq/qm/gaia/zh/jz 先例）────────────────
//   DZ_LIST_TPL=1 DZ_PORT=<口> → 对该口拉「回传规则/充值资源」两个 selectconfig 页表格打 JSON 后 exit 0。
//   零写入：只 GET 页面、不填表不提交（同 dz-acct-params-audit 口径）；不读不打印凭据。
//   双槽机（单口双槽）由调用方先跑 DZ_SLOT_PROBE=1 切好槽再枚举（切槽有状态，枚举档不代切）。
if (process.env.DZ_LIST_TPL === '1') {
  const PORT = slotPort('A') || 9228;
  const sleep2 = ms => new Promise(r => setTimeout(r, ms));
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const tab = pages.find(t => t.type === 'page' && t.url.includes('wqxsw')) || pages.find(t => t.type === 'page');
  if (!tab) { console.error(`端口 ${PORT} 无页面`); process.exit(2); }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0;
  const send = (m, p = {}) => new Promise(r => { const i = ++id; ws.onmessage = e => { const d = JSON.parse(e.data); if (d.id === i) r(d); }; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
  await send('Page.enable');
  const readPage = async (url, read) => {
    const navigation = await send('Page.navigate', { url });
    const loader = navigation.result?.loaderId;
    if (!loader || navigation.result?.errorText) throw new Error('点众探针页面导航失败');
    const deadline = Date.now() + 5000;
    let value;
    do {
      const tree = await send('Page.getFrameTree');
      const frame = tree.result?.frameTree?.frame;
      if (frame?.loaderId === loader && frame.url.startsWith('https://admin.wqxsw.com/')) {
        if (new URL(frame.url).pathname.includes('/login')) {
          console.error('端口 ' + PORT + ' 落登录页=登录态失效');
          ws.close();
          process.exit(3);
        }
        if (new URL(frame.url).pathname === new URL(url).pathname) {
          value = await ev(read);
          if (Array.isArray(value) ? value.length : value) return value;
        }
      }
      await sleep2(150);
    } while (Date.now() < deadline);
    if (value === undefined) throw new Error('点众探针未读到目标页面');
    return value;
  };
  const TBL = `(() => {
    const docs = [document, ...[...document.querySelectorAll('iframe')].map(f => { try { return f.contentDocument; } catch (e) { return null; } }).filter(Boolean)];
    for (const d of docs) {
      const rows = [...d.querySelectorAll('table tr')].map(tr => [...tr.querySelectorAll('td,th')].map(c => (c.innerText || '').replace(/\\s+/g, ' ').trim())).filter(r => r.length > 1);
      if (rows.length > 1) return rows.slice(1).map(r => ({ id: r.find(x => /^\\d+$/.test(x)) || '', 名: r.filter(x => !/^\\d+$/.test(x) && x).join('|') }));
    }
    return [];
  })()`;
  const cb = await readPage('https://admin.wqxsw.com/admin/toutiao/huichuan/rule/selectconfig?media_source=dy', TBL);
  const rc = await readPage('https://admin.wqxsw.com/admin/referral/recharge/selectconfig', TBL);
  // 2026-11-16 作者令「回传和充值必须在指定的账号中探针」：当前登录身份=建链页隐藏位 row[admin_id]
  //   （tmp/dz-whoami-probe ③ 同款权威读法；取该口自己书库首行 bookId 只读导航，不填不提交零写入；
  //    读不到=空串 → 探针侧 whoami-unavailable 拒探呈报，禁猜放行）
  let who = '';
  try {
    const bk = String(await ev(`(async () => { const r = await fetch('/admin/bookshort/book/channelindex?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D', { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } }); const j = await r.json(); return (j.rows && j.rows[0] && j.rows[0].bookId) || ''; })()`));
    if (bk) {
      who = String(await readPage(`https://admin.wqxsw.com/admin/referral/referral/add?book_id=${bk}&chapter_id=1`, `(() => { const docs = [document, ...[...document.querySelectorAll('iframe')].map(f => { try { return f.contentDocument; } catch (e) { return null; } }).filter(Boolean)]; for (const d of docs) { const i = d.querySelector('input[name="row[admin_id]"]'); if (i) return String(i.value); } return ''; })()`) || '');
    } else { console.error('[WHOAMI] 书库无行取不到 bookId → 身份留空（探针侧将拒探呈报）'); }
  } catch (e) { console.error('[WHOAMI] 身份读取异常（不阻断候选表；空值由探针侧拒探）: ' + String((e && e.message) || e).slice(0, 160)); }
  ws.close();
  console.log(JSON.stringify({ 端口: PORT, 回传规则: cb, 充值资源: rc, 登录身份: who }, null, 1));
  await new Promise(resolve => process.stdout.write('', resolve));
  process.exit(0);
}
// ── 2026-11-14 档管理·点众账号绑定枚举档（作者令「点众是账号和小程序捆绑，改为用户输入账号来绑定小程序」）──
//   DZ_LIST_ACCT=1 DZ_PORT=<口> → 页内 GET /admin/auth/authswitch/index（绑定账号列表，零业务写）→
//   stdout 单行 {端口, 账号:[{账号,昵称,小程序}]}（小程序=昵称首段「翰墨书城-抖小-超短1355-一分传媒」→「翰墨书城」）
//   后 exit 0。**只吐 账号/昵称/小程序 三键，禁吐 password/salt/token**；登录态失效/非 JSON → exit 3。
//   双槽（9290/9291）绑定列表实测同源（total=6 一致）→ 单口探即可，调用方传 DZ_PORT。
if (process.env.DZ_LIST_ACCT === '1') {
  const PORT = slotPort('A') || 9228;
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const tab = pages.find(t => t.type === 'page' && t.url.includes('wqxsw')) || pages.find(t => t.type === 'page');
  if (!tab) { console.error(`端口 ${PORT} 无页面`); process.exit(2); }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  let id = 0;
  const send = (m, p = {}) => new Promise(r => { const i = ++id; ws.onmessage = e => { const d = JSON.parse(e.data); if (d.id === i) r(d); }; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
  // 2026-11-16 修（重启后冒烟实锤 HTTP 0）：本档原先**不导航**直接页内 fetch——口上只剩 about:blank（重启恢复态）
  //   时相对路径 fetch 落 null origin 必失败 → 误报「登录态失效」。补：先落到 admin origin 再取（导航只读零写入；
  //   未登录 → 落 /login → fetch 401 → 照旧 exit 3 真报，不掩盖掉登）。
  await send('Page.enable');
  await send('Page.navigate', { url: 'https://admin.wqxsw.com/' });
  await new Promise(r => setTimeout(r, 5000));
  let accts;
  try { accts = await readDzBindings(ev); }
  catch (e) { ws.close(); console.error('端口 ' + PORT + ' ' + e.message); process.exit(e.code === 'login-required' ? 3 : 2); }
  ws.close();
  console.log(JSON.stringify({ 端口: PORT, 账号: accts }));
  process.stdout.write('', () => process.exit(0));
  await new Promise(() => {}); // 竞态护栏：阻断顶层主流程继续（否则 exit 回调前会往下跑登录/建链段；stdout 写回调必达）
}
const NO_SUBMIT = process.env.DZ_NO_SUBMIT === '1';
const DZ_PORT = process.env.DZ_PORT ? +process.env.DZ_PORT : null;  // 池模式：覆盖账号端口
const SLOT_PROBE = process.env.DZ_SLOT_PROBE === '1';               // 槽位探针档（零写入）
const API_MODE = process.env.DZ_API === '1';                        // P1 API 主路（2026-10-17 作者令「开P1」）；缺省=UI 保底
const TWO_SLOTS = process.env.DZ_TWO_SLOTS === '1';                 // 2026-11-03 出链即停逃生位：=1 恢复双槽都建（缺省=单链·中短槽优先）
const sleep = ms => new Promise(r => setTimeout(r, ms));
let NAME = BOOK ? chanName(BOOK) : ''; // A=抖小-汪自立-书名 / B=抖小-向子龙-书名（2026-11-02 渠道名前缀改版；点众在改版名单）；2026-11-09 纯ID行档书名反查后补落
const EDAN_HOLDER = chanPrefix(); // 渠道名前缀（findFG 按前缀找列：B 列表多 E 段列致列位右移，2026-10-16 修复）
// ── 2026-11-04 作者令「自定义短剧收费配置-启用」（推翻 2026-10-07「默认关闭」旧口径）──────────
//   表单选**启用**后填三项：收费起始章节=0（=走小说中心-书籍收费配置逻辑）／消费方式=按章收费(extend[consume_type]=1，表单缺省即此值)／
//   单章价格(看点) 与 消费看点/千字 **同值**，按渠道名 E 段取（与账号 A/B 无关）：
//     抖超超小(NB 链)=100／抖大(A 常规)=400／抖小(B 常规)=200（作者表三值截图实证；存量平台行实测亦为启用态）
//     2026-11-05 作者令 NB 的 E 段 抖汐→抖超超小：**NB 档看点值仍=100（值不随改名变）**，`抖汐` 键留作旧 E 段兜底
//   作者表未列的 E 段（C=微小、D=空）→ CHARGE_KANDIAN 空串 → 写段 exit 4 停问，禁猜值
const _dzFeeSet = bSetActive(acc(), process.env.L1_CHAIN === 'nb' ? 'nb' : 'std');
const _dzFeeNode = (_dzFeeSet && _dzFeeSet.plats && _dzFeeSet.plats['点众']) || {};
const CHARGE_KANDIAN = _dzFeeNode.kandian || l1Deploy('dz.kandian.' + edan()) || ({ 抖超超小: '100', 抖汐: '100', 抖大: '400', 抖小: '200' })[edan()] || ''; // 账户档 > deploy > 原按E段默认
// 回传规则/充值模板按**槽位**分档（2026-10-17 作者裁决「1.确认」：B 侧两槽是两个独立账号，各有各的资源，不可共用一套硬编码）
//   1347（翰墨书城-抖小-巨量1347，admin 96306）→ ROI=448197 / 抖小=18580321（创建人 yfcm1347）
//   1355（翰墨书城-抖小-超短1355，admin 96366）→ ROI=448183 / 抖小=18580305（创建人 yfcmcd1355）
//   旧写法整档共用 1355 的 id → 1347 建链会静默引用 1355 的规则/模板（id 全局有效所以不报错，正是它能悄悄错下去的原因）
//   A 侧 2026-11-02 作者表换号二轮（原「两槽共用微大 448588+18580833/18580834」作废）：
//     9228 中短=yfcmcd1355(admin 96366) → ROI=448183 / 抖大A-汪自立=18583980(标1) / 抖大B-汪自立=18583998(标2)
//     9229 超短=yfcm1347(admin 96306)  → ROI=448197 / 抖大A-汪自立=18584000(标1) / 抖大B-汪自立=18584001(标2)
//     真源=runner/l1-params.json A 节点（下方 l1-params 覆盖段优先）；本文件硬编码仅作缺文件兜底
//   真源=各账号 selectconfig 全表；一键复核 runner/tmp/dz-acct-params-audit.mjs（异常 exit 2）
// 2026-10-21 一类档（TIER 轴）：一类 B 点众=**新账号**（中短 yfcm2588 / 超短 yfcmcd2576，端口 9290/9291），
//   回传/充值 ID 与二类 B 完全不同。《一类账号配置.txt》只给**名称**（回传「卡50%」/支付模板「小额」），ID 禁猜 →
//   下表待 9290/9291 手动首登后实测回填；**未回填前一律 exit 4 停问，绝不静默回落二类**（作者令 2026-10-21）。
//   一类 A 全沿用二类 A（A 分支取值不变）。
// 2026-10-21 实测回填（tmp/dz-acct-params-audit.mjs AUDIT_ONLY=T1B，两口全覆盖 exit 0）：
//   9290 中短 yfcm2588（admin 115183，链49）／9291 超短 yfcmcd2576（admin 115266，链147）
//   ⚠️ 回传表两号都有「卡50%（首次保护）」（447659/447660）——凡按名匹配必须**精确相等**，includes 会 2 命中；
//      本跑手直接用下表 ID（不按名过滤）天然免疫。
//   ⚠️ 支付模板「小额」各号仅 1 条（表内共 3 条：小额/抖小/微高 之类），标号1/2 同值＝二类 B 同款口径。
//  ▶ 2026-11-02 晚 B 侧常规换号（作者令「B侧常规点众的账号 回传 充值配置 按照A的方法改成点众（中短账号）」，
//     与 A 侧同表镜像；上段 10-21 一类B 2588/2576·卡50%·小额 口径作废，两旧号彻底退场）：
//     9290 中短槽=yfcmcd1355(admin 96366) → ROI=448183 / 抖小-xzl=18580305（标1=标2）
//     9291 超短槽=yfcm1347(admin 96306)   → ROI=448197 / 抖小-xzl=18584029（标1=标2）
//     真源=runner/l1-params.json 点众 B 节点（下方 l1-params 覆盖段优先）；本表仅缺文件兜底；登录换号见 config-dz-t1b.json
const T1B_PARAMS = {
  CB: { A: '448183', B: '448197' },
  TPL: { A: { 1: '18580305', 2: '18580305' }, B: { 1: '18584029', 2: '18584029' } },
  NAME: { A: '抖小-xzl(18580305)', B: '抖小-xzl(18584029)' },   // 仅展示（stdout/交接文件的「充值模板」字段），非写入字段
};
// 2026-11-08 C 新表换号（原 2026-10-23 档 yfcm2584/yfcmcd2572 作废）：中短 yfcm3251／超短 yfcmcd3236，端口 9308/9309：
//   回传=卡50（2026-11-11 王伟表两槽统一 **451003**；11-08 档 中短 451379／超短 451378 作废）；支付模板=抖大39.9（中短 18584327／超短 18584283），
//   每号仅 1 条 → 标号1/2 同值（NB=抖超超小 中短 18584814／超短 18584817，走 L1_NB_TPL；NB 回传=451378 全回传，l1-params 单列）
const C_PARAMS = {
  CB: { A: '451003', B: '451003' },
  TPL: { A: { 1: '18584327', 2: '18584327' }, B: { 1: '18584283', 2: '18584283' } },
  NAME: { A: '抖大39.9(18584327)', B: '抖大39.9(18584283)' },
};
const CB_OF = isC() ? C_PARAMS.CB : (isB() ? (isT1() ? T1B_PARAMS.CB : { A: '448197', B: '448183' }) : { A: '448183', B: '448197' });
const TPL_OF = isC() ? C_PARAMS.TPL : (isB() ? (isT1() ? T1B_PARAMS.TPL : { A: { 1: '18580321', 2: '18580321' }, B: { 1: '18580305', 2: '18580305' } })
                     : { A: { 1: '18583980', 2: '18583998' }, B: { 1: '18584000', 2: '18584001' } });
let CB_ID = null, TPL = null;   // 循环内按槽位落位（顺序 await，无并发）
let CUR_ACCT = null;            // 2026-10-17 作者令（改2「硬性回查」）：当前槽位键，写入前回查要用
// 充值模板展示名：B=按槽位（两槽抖小 id 各不同）；A=按标号 抖大A-汪自立/抖大B-汪自立（2026-11-02 作者表，原 A-wzl/B-wzl 作废）
const TPL_NAME = isC() ? C_PARAMS.NAME : (isB() ? (isT1() ? T1B_PARAMS.NAME : { A: '抖小(18580321)', B: '抖小(18580305)' }) : null);
// ── 2026-11-02 l1-params.json 覆盖（三参数真源；一类 A/B 按槽位×标号注入；2026-11-08 C 新表接入同样走覆盖；D/缺文件=零变化）──
//   只换值不换形状：CB_OF/TPL_OF 结构照旧（槽位键 + 标号键），一类B就绪闸（上方 miss 检查）继续生效。
if (acc() === 'A' || acc() === 'B' || acc() === 'C') {
  const _pa = acc();
  for (const _s of ['A', 'B']) {
    const _cb = l1Callback('点众', _pa, 'std', _s);
    if (_cb && _cb.id) CB_OF[_s] = _cb.id;
    for (const _m of [1, 2]) {
      const _rc = l1Recharge('点众', _pa, 'std', _m, _s);
      if (_rc && _rc.id) TPL_OF[_s][_m] = _rc.id;
    }
  }
}
// 审题（作者令 2026-10-10）：需求阶段 DZ_STAGES（缺省 1-4 全链）
const STG = String(process.env.DZ_STAGES || '1-4').match(/\d+/g).map(Number);
const STG_LO = Math.min(...STG), STG_HI = Math.max(...STG);
const WANT4 = STG_LO <= 4 && STG_HI >= 4;   // 2026-10-19 三阶段删除（模板替代），WANT3 随之退役

// ── 2026-11-19 作者令（点众 auto-login 环境前置；实测报错复盘）────────────────────────
// 实锤链：DZ_LOGIN_ONLY 档**从未 connect()** → ensureLogin→nav 时 ws=undefined → `ws-send-failed:
//   Cannot read properties of undefined (reading 'send')` → nav 重连 connect(DZ_CUR_PORT=null)
//   → fetch http://127.0.0.1:null/json → ERR_INVALID_URL「端口 null…先跑 ensure-port null」exit 2。
// 修复四条（作者令）：①构造 URL 前端口硬校验 ②导航前先 ensure-port 成功 ③ws 发送前校验连接对象+连接用 await
//   ④重连重发前重新 ensure-port（不复用旧/空端口）；并把「环境未就绪」做成明确原因（login-only 档吐结构化 JSON）。
const envReadyFail = detail => {            // 环境未就绪：明确报因，禁裸退 2 让人工跑 ensure-port
  console.error(`[env-not-ready] ${detail}`);
  if (process.env.DZ_LOGIN_ONLY === '1') {   // 仅登录档吐结构化 JSON（供 l1-login/panel 分类）；L1 主流程 stdout 契约不动
    process.stdout.write(JSON.stringify({ ok: false, error: 'env-not-ready', detail }) + '\n', () => process.exit(2));
    setTimeout(() => process.exit(2), 1000);
  } else { process.exit(2); }
};
const resolveRuntimePort = () => {          // 运行时端口来源：已落定值 > DZ_PORT > 当前槽 > 配置 A/B
  const p = Number(DZ_CUR_PORT) || Number(process.env.DZ_PORT) || Number(slotPort(CUR_ACCT)) || Number(slotPort('A')) || Number(slotPort('B'));
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : 0;
};
const probePort = async p => { try { const r = await fetch(`http://127.0.0.1:${p}/json`, { signal: AbortSignal.timeout(3000) }); return Array.isArray(await r.json()); } catch { return false; } };
async function ensureReadyPort(port) {      // #2/#4：导航/重连前先确保 Chrome 调试端口就绪（至多 ensure 一次，再失败=明确报环境问题）
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0 || p > 65535) envReadyFail(`端口未就绪（resolve=${JSON.stringify(port)}）——Chrome 未起或端口配置缺失`);
  if (await probePort(p)) return p;
  console.error(`[env] 端口 ${p} 不可达 → ensure-port 拉起一次`);
  try {
    const ch = spawn(process.execPath, [fileURLToPath(new URL('./ensure-port.mjs', import.meta.url)), String(p)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const code = await new Promise(res => {
      const t = setTimeout(() => { try { ch.kill('SIGKILL'); } catch { /* 已退 */ } res(-1); }, 120000);
      ch.on('close', c => { clearTimeout(t); res(c); });
      ch.on('error', e => { clearTimeout(t); res(-1); console.error(`[env] ensure-port spawn 失败：${String(e && e.message || e)}`); });
    });
    console.error(`[env] ensure-port ${p} exit=${code}`);
  } catch (e) { console.error(`[env] ensure-port 异常：${String(e && e.message || e)}`); }
  const dl = Date.now() + 45000;            // 拉起落地窗（对齐 ensure-port 30s 预算 + 余量）
  while (Date.now() < dl) { if (await probePort(p)) return p; await sleep(1000); }
  envReadyFail(`端口 ${p} 仍不可达（ensure-port 已试一次）——属环境问题（本机 Chrome 未拉起该口），非账号/密码/缓存问题`);
  return p;                                 // envReadyFail 必退出，此处仅为语法完整
}
// ── CDP ──
let ws, id = 0; const pend = new Map();
async function connect(port) {
  if (detachedSlots) throw Error('dz-ticket-browser-fallback-forbidden');
  // 2026-11-19 作者令①：构造 URL 前端口硬校验——非法端口不再进 fetch（原报 ERR_INVALID_URL「端口 null…先跑 ensure-port null」）
  const cp = Number(port);
  if (!Number.isInteger(cp) || cp <= 0 || cp > 65535) envReadyFail(`connect 端口非法：${JSON.stringify(port)}（未 resolve 或配置缺失）——不导航、不重连`);
  port = cp;
  DZ_CUR_PORT = cp; // 2026-10-23 改造：落定运行时端口（缓存文件按端口分，防四槽串账号）
  // 2026-10-19 修：端口 DOWN（未起/空闲已关）时原实现直接 uncaught `fetch failed` 炸栈 exit 1，
  //   排障看不出是端口问题。改为明确报态+给处置路径 exit 2（端口 2026-10-16 起全按需，DOWN≠异常）
  let pages;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json`);
    pages = (await res.json()).filter(x => x.type === 'page');
  } catch (e) {
    const code = String((e && e.cause && e.cause.code) || e.code || e.message || e);
    console.error(`端口 ${port} 不可达（Chrome 未起或已空闲关闭）：${code}`);
    console.error(`→ 先跑 node runner/ensure-port.mjs ${port} 拉起后再执行本跑手`);
    process.exit(2);
  }
  const t = pages[pages.length - 1];
  if (!t) { console.error(`端口 ${port} 无页面`); process.exit(2); }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  // 2026-10-19 修：ws 断连即明确报态（原 pend 永不 settle → exit 13 挂死）
  // 2026-10-27 改：ws 死 → reject 全部 pending（不再当场 exit），交上层 nav 重连重发；未处理 rejection 兜回 dieWs
  ws.onclose = e => { if (!wsDead) { wsDead = `onclose code=${e && e.code}`; rejectAll(wsDead); } };
  ws.onerror = () => { if (!wsDead) { wsDead = 'onerror'; rejectAll(wsDead); } };
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
// 2026-10-19 修：原 send 无超时、ws 断连时 pend 里的 promise 永不 settle → 顶层 await 挂死 exit 13
//   （UnsettledTopLevelAwait，排障看不出是 CDP 连接断了）。改为断连/超时即明确报态 exit 2。
// 2026-10-27 根治（作者令「找到问题-解决问题-同步设备」，对齐 cl-run4 同日三层修；实锤
//   batch-20261027-1201/1226 三条并发同刻「缓存40min过期→集体回落 CDP 两闸 nav→共用页互踩
//   →Page.navigate/Runtime.evaluate 90s 超时」+ 手工批 renderer 假活同型）：
//   ① send 超时/ws 死 → **reject**（不再当场 exit），nav 捕获后重连重发 1 次，再失败才死；
//   ② 共用页导航跨进程互斥锁（下方 navLock），同刻只有一个实例导航=互踩根除；
//   ③ 未处理 rejection 兜回 dieWs（exit 2 报态与原文案保留）。
const WS_TIMEOUT = +(process.env.DZ_WS_TIMEOUT || 90000);
// 2026-10-30 RCA（batch-20261030-1422-a）：页内通道 fetch 原**无超时** → 网络劣化时单请求挂满 90s CDP 闸
//   （t03 exit1 cdp-send-timeout 崩出；t01/t02/t04 同因逐请求拖长直接烧穿 600s L1 预算）。
//   页内 fetch 自带 AbortSignal（缺省 45s，>node 直跑 20s、<CDP 90s 闸），网络级失败重连重试 1 次后
//   **显式 exit 2 停问**（禁静默降级成「请求失败」跳滑窗 → 假 exit5 无书）。
const PAGE_FETCH_TO = +(process.env.DZ_PAGE_FETCH_TIMEOUT || 45000);
let wsDead = '';
const dieWs = why => {
  console.error(`CDP 连接不可用（${why}）→ 停下问用户（端口可能被空闲关闭/Chrome 重启，先跑 ensure-port 再重试）`);
  process.exit(2);
};
const rejectAll = why => { for (const [i, rj] of [...pend]) { pend.delete(i); try { rj(new Error('cdp-dead:' + why)); } catch {} } };
const send = (m, p = {}) => new Promise((resolve, reject) => {
  if (wsDead) return reject(new Error('cdp-dead:' + wsDead));
  if (!ws || typeof ws.send !== 'function') return reject(new Error('ws-not-connected: CDP 连接未建立（交 nav 前 ensure+connect 补挂）'));   // 2026-11-19 作者令③：发送前校验连接对象（原 TypeError `undefined.send`）
  const i = ++id;
  const timer = setTimeout(() => { if (pend.delete(i)) reject(new Error(`cdp-send-timeout:${m}(${WS_TIMEOUT / 1000}s)`)); }, WS_TIMEOUT);
  pend.set(i, x => { clearTimeout(timer); resolve(x); });
  try { ws.send(JSON.stringify({ id: i, method: m, params: p })); } catch (e) { pend.delete(i); clearTimeout(timer); reject(new Error('ws-send-failed: ' + String(e && e.message || e))); }
});
process.on('unhandledRejection', e => dieWs('unhandled: ' + String(e && e.message || e)));
// 2026-10-30 RCA（batch-20261030-1422-a t03 实锤 exit 1：`cdp-send-timeout:Runtime.evaluate(90s)` 以
//   **未捕获异常**形态崩出）：顶层 await 的 rejection 走的是 uncaughtException 不是 unhandledRejection
//   → 原来裸崩 exit 1 无报态。加全局兜底：任何未捕获异常 → 打印栈 + **exit 2 报态停问**（与 dieWs 同档）。
process.on('uncaughtException', e => { console.error('dz-run1 未捕获异常 → 停问作者: ' + String((e && e.stack) || e)); process.exit(2); });
// 重连同端口共用页（nav 重发前用）：旧 ws 摘钩、清 pending、重新挂新目标页
async function reconnect() {
  if (VERIFIED_SLOTS) throw new Error('dz-verified-session-reconnect-forbidden');
  const old = ws; wsDead = '';
  try { if (old) { old.onclose = null; old.onerror = null; old.close(); } } catch {}
  await connect(DZ_CUR_PORT);
}
const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('EXC ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200)); return r.result?.result?.value; };
const q = async js => JSON.parse(String(await ev(`(() => { try { return JSON.stringify(${js}); } catch (e) { return JSON.stringify({err:String(e)}); } })()`)));
const clickAt = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(180); for (const tp of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type: tp, x, y, button: 'left', clickCount: 1 }); await sleep(120); } };
// 2026-10-27 根治②：共用标签页导航**跨进程互斥锁**——并发实例（GW_DZ_SLOTS=3）同刻 nav 会互相
//   打断对方 Page.navigate 的 commit（互踩，1201 批实锤）；锁粒度=单次 nav，120s 陈旧锁自动接管。
const navLockPath = () => new URL(`./tmp/dz-nav-${DZ_CUR_PORT || 'default'}.lock`, import.meta.url);
async function navLock() {
  const f = navLockPath();
  try { fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); } catch {}
  const deadline = Date.now() + 120000;
  for (;;) {
    if (Date.now() > deadline) { console.error('[nav-lock] 等锁 120s 未得 → 强占继续'); try { fs.unlinkSync(f); } catch {} return; }
    try { fs.writeFileSync(f, JSON.stringify({ pid: process.pid, ts: Date.now() }), { flag: 'wx' }); return; } catch (e) { if (e && e.code !== 'EEXIST') return; }
    let st = null;
    try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { st = null; }
    if (!st || Date.now() - (+st.ts || 0) > 120000) { try { fs.unlinkSync(f); } catch {} await sleep(300); continue; }
    await sleep(500);
  }
}
function navUnlock() { try { fs.unlinkSync(navLockPath()); } catch {} }
// ── 2026-11-10 RCA B2：跨进程 heal 锁（wx 文件，60s 陈旧接管；防多进程同时硬重启同口）──
//   与 cdp-heal.mjs hardRestartPort 配套（cdp-heal 本身零锁，锁由调用方持有）；粒度=一次自愈，持锁方负责释放。
const healLockPath = port => new URL(`./tmp/dz-heal-${port}.lock`, import.meta.url);
async function healLockAcquire(port) {
  const f = healLockPath(port);
  try { fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true }); } catch {}
  const deadline = Date.now() + 60000;
  for (;;) {
    if (Date.now() > deadline) { console.error(`[heal-lock] ${port} 等锁 60s 未得 → 放弃自愈交上层判死`); return false; }
    try { fs.writeFileSync(f, JSON.stringify({ pid: process.pid, ts: Date.now() }), { flag: 'wx' }); return true; } catch (e) { if (e && e.code !== 'EEXIST') return false; }
    let st = null;
    try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { st = null; }
    if (!st || Date.now() - (+st.ts || 0) > 60000) { try { fs.unlinkSync(f); } catch {} await sleep(300); continue; }
    await sleep(500);
  }
}
function healLockRelease(port) { try { fs.unlinkSync(healLockPath(port)); } catch {} }
// B2-4：写段置位（建链等真写动作中途禁硬重启——cdp-heal 边界1「半程状态丢失后重跑=重复写」）
let DZ_WRITING = false;
const navOnce = async url => { await send('Page.enable'); await send('Page.navigate', { url }); await sleep(5000); };
// 2026-10-27 根治③：nav 超时/ws 死（renderer 假活、慢启动、瞬断）→ 重连重发 1 次，再失败才抛（兜底 exit 2）
// 2026-11-10 RCA B2-3（点众 C NB exit2 cdp-send-timeout）：重发**仍失败**后加判因——diagCdp 新开连接探同一页：
//   channel=dead 且 DZ_WRITING 未置位（非写段）→ 取 dz-heal-<port> 锁硬重启一次 → reconnect → navOnce 再一次 → 仍死才抛；
//   channel=alive（本跑手那条 ws 半开/该命令页内卡住）→ 不重启，走原重发失败路径；
//   DZ_WRITING=true（建链等真写动作中途）→ 禁重启（cdp-heal 边界1：半程状态丢失后重跑=重复写）。
const nav = async url => {
  await navLock();
  try {
    // 2026-11-19 作者令②③：导航前必须连接就绪（DZ_LOGIN_ONLY 档此前从未 connect → ws=undefined → ws-send-failed）
    if (!ws || typeof ws.send !== 'function') {
      const p0 = resolveRuntimePort();
      if (!p0) envReadyFail('nav 前端口未就绪：DZ_CUR_PORT/DZ_PORT/slotPort 均取不到有效值（配置缺失）');
      await ensureReadyPort(p0);   // ② 先 ensure-port 成功
      await connect(p0);           // ③ 连接建立用 await
    }
    try { await navOnce(url); }
    catch (e) {
      const msg = String(e && e.message || e);
      if (VERIFIED_SLOTS || !/cdp-|ws-/.test(msg)) throw e;
      console.error(`[nav] ${msg} → 重连重发 1 次: ${String(url).slice(0, 90)}`);
      await ensureReadyPort(resolveRuntimePort());   // ④ 重连前重新 ensure，不复用旧/空端口
      await reconnect();
      try { await navOnce(url); }
      catch (e2) {
        const dg = await diagCdp(DZ_CUR_PORT, { ms: 8000 });
        console.error(`[nav] 重发仍失败判因 ${dg}（DZ_WRITING=${DZ_WRITING ? 1 : 0}）`);
        if (/channel=dead/.test(dg) && !DZ_WRITING) {
          if (!(await healLockAcquire(DZ_CUR_PORT))) { console.error('[nav] heal 锁 60s 未得 → 走既有 exit 2 呈报'); throw e2; }
          try {
            const h = await hardRestartPort(DZ_CUR_PORT);   // CHROME_AGENT 自拒 = 保持 exit 2 呈报（cdp-heal 边界2）
            console.error(`[nav] renderer 死 → 自愈硬重启 ${DZ_CUR_PORT}：${h.ok ? h.msg : '自拒/未过——' + h.msg}`);
            if (h.ok) {
              const dl = Date.now() + 20000;   // 重拉后给 Chrome 落地留窗（同 cl-run4 就绪闸口径）
              let alive = false;
              while (Date.now() < dl) {
                await sleep(1000);
                const d2 = await diagCdp(DZ_CUR_PORT, { ms: 8000 });
                if (/channel=alive/.test(d2)) { alive = true; break; }
              }
              if (alive) {
                await reconnect();
                await navOnce(url);           // 仍死 → 抛出走既有 exit 2
                console.error(`[nav] 自愈后导航成功: ${String(url).slice(0, 90)}`);
                return;
              }
            }
            console.error(`[nav] 自愈未过 → 走既有 exit 2 呈报｜${machineSnapshot()}`);
          } finally { healLockRelease(DZ_CUR_PORT); }
        } else if (/channel=dead/.test(dg)) {
          console.error('[nav] channel=dead 但写段进行中（DZ_WRITING=1）→ 禁重启（cdp-heal 边界1），走既有 exit 2 呈报');
        } else {
          console.error('[nav] channel=alive（本跑手 ws 半开/页内卡住）→ 不重启，走原重发失败路径');
        }
        throw e2;
      }
    }
  } finally { navUnlock(); }
};
// 内容文档：直开内容 URL 时=主文档；带 ref=addtabs 时在同源 iframe 内
const DOC = `(() => { const f = [...document.querySelectorAll('iframe')].find(x => { try { return x.contentDocument && x.contentDocument.body; } catch (e) { return false; } }); return (f && f.contentDocument.body.innerText.length > 5) ? f.contentDocument : document; })()`;

// ── 登录（凭据自读 config，不打印）──
async function ensureLogin(port, acct) {
  if (VERIFIED_SLOTS) throw new Error('dz-verified-session-login-forbidden');
  // 2026-11-19 作者令②：登录执行体先确保 ensure-port 成功再导航；并先落定运行时端口（根治 nav 重连打到 null 端口）
  const p0 = Number(port);
  if (!Number.isInteger(p0) || p0 <= 0 || p0 > 65535) envReadyFail(`ensureLogin 端口非法：${JSON.stringify(port)}（配置缺失/未 resolve）——环境问题非账号问题`);
  DZ_CUR_PORT = p0;
  await ensureReadyPort(p0);
  await nav(CFG.startUrl);
  const onLogin = String(await ev('location.href.includes("/login")')) === 'true';
  if (!onLogin) return;
  console.error(`[${acct}] 登录态失效，自动登录`);
  // 2026-11-15 P2（作者裁定2/6）：档 plats.点众 account+password 两值齐 → 覆盖 config 登录凭据；缺任一回落 config（零变化）。值不回显。
  // 2026-11-16 点众双槽令：按槽取（acct=A中短/B超短 → slots.<槽> 槽账密 → 旧单值 → config）；两口 admin_id 归属不同，禁混用。
  const DC = bSetLoginCred('点众', process.env.ACCOUNT || 'B', acct);
  if (DC) console.error(`[${acct}] 登录凭据=档覆盖（L1_ACC_SET，值不回显）`);
  // 2026-11-16 档保存预登录覆盖位：DZ_USER/DZ_PASS=表单档账密（panel accSetPreLogin 传入；值不回显；优先级 DC > env > config）
  const LU = DC ? DC.account : (String(process.env.DZ_USER || '').trim() || CFG.accounts[acct].user);
  const LP = DC ? DC.password : (process.env.DZ_PASS || CFG.accounts[acct].pass);
  const filled = await ev(`(() => {
    const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const u = document.querySelector('input[name=username]'), p = document.querySelector('input[name=password]');
    if (!u || !p) return 0;
    set(u, ${JSON.stringify(LU)}); set(p, ${JSON.stringify(LP)});
    return 1;
  })()`);
  if (!filled) { console.error('登录框未找到'); process.exit(2); }
  const btn = await q(`(() => { const b = [...document.querySelectorAll('button,a')].find(x => ((x.innerText||'').replace(/\\s+/g,'')).includes('登录')); if (!b) return null; const r = b.getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
  if (!btn) { console.error('登录按钮未找到'); process.exit(2); }
  await clickAt(btn.x, btn.y);
  for (let i = 0; i < 15; i++) { await sleep(1000); if (String(await ev('location.href.includes("/login")')) !== 'true') break; }
  if (String(await ev('location.href.includes("/login")')) === 'true') { console.error('登录失败，停下问用户'); process.exit(2); }
  console.error(`[${acct}] 登录成功`);
}

// ── 单口双号槽位保障（2026-10-16 阶段3⑦）：双槽同端口（B=9268）时逐槽检测当前在线账号，
//    不符自动点开「切换账号」窗口点目标行「▶切换账号」再继续；A 侧双端口（9228/9229）不受影响。
//    检测源=可见 a.auth_switch_bar 真身文本（顶栏在 iframe 体系里，顶层同名元素是隐藏副本——坑见 tmp/dz-switch-menu.mjs）
//    作者令 2026-10-16「点众不用管槽位，账号下有书有参数就行」：order 双槽照跑，只保证每槽落在对的号上
const slotAccounts = DZ_CONTEXT
  ? Object.fromEntries(['A', 'B'].map(slot => [slot, DZ_CONTEXT.entry.plats.点众.slots?.[slot]?.account || '']))
  : Object.fromEntries(Object.entries(CFG.accounts || {}).map(([slot, account]) => [slot, account?.user || '']));
const SLOT_DIGITS = Object.fromEntries(Object.entries(slotAccounts).map(([slot, account]) =>
  [slot, account.match(/(\d{3,})$/)?.[1] || '']));
// 2026-10-16 作者令（改2）：切槽改按 config `nick`（后台昵称全称）精确匹配——9268 绑定列表里有多个带「1347」的号
//   （旧 yfcmcd1347=烟火故事屋-抖小-超短1347 与新 yfcm1347=翰墨书城-抖小-巨量1347 并存），按号段点第一行会点错号。
//   config 无 nick 时退回号段匹配（A 侧多端口路径零影响）。
const SLOT_NICK = Object.fromEntries(Object.entries(CFG.accounts || {}).map(([k, a]) => [k, String(((a || {}).nick) || '')]));
const SINGLE_PORT = !VERIFIED_SLOTS && !DZ_PORT && !!(CFG.accounts.A && CFG.accounts.B && CFG.accounts.A.port && CFG.accounts.A.port === CFG.accounts.B.port);
const FIND_BAR = `(() => {
  const walk = doc => {
    const a = doc.querySelector('a.auth_switch_bar');
    if (a && a.getBoundingClientRect().width > 0) { const r = a.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: (a.textContent || '').trim() }; }
    for (const f of doc.querySelectorAll('iframe')) { try { const d2 = f.contentDocument; if (d2) { const hit = walk(d2); if (hit) return hit; } } catch {} }
    return null;
  };
  return walk(document);
})()`;
// 诊断 2026-10-16：bar 文本恒为「切换账号」四字（非昵称）——当前在线号段只能从下拉窗口「在线」行读
const PANEL_OPEN = `(() => {
  const walk = doc => {
    for (const e of doc.querySelectorAll('div,ul,table,td')) { const t = e.textContent || ''; const r = e.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && t.includes('解除绑定') && t.length < 3000) return '1'; }
    for (const f of doc.querySelectorAll('iframe')) { try { const d2 = f.contentDocument; if (d2 && walk(d2) === '1') return '1'; } catch {} }
    return '0';
  };
  return walk(document);
})()`;
const CUR_DIGITS = `(() => {
  const walk = doc => {
    const a = doc.querySelector('aside.main-sidebar');
    if (a && a.getBoundingClientRect().width > 0) return (a.textContent || '').trim().slice(0, 120);
    for (const f of doc.querySelectorAll('iframe')) { try { const d2 = f.contentDocument; if (d2) { const hit = walk(d2); if (hit) return hit; } } catch {} }
    return '';
  };
  return walk(document);
})()`;
async function ensureSlotAccount(acct) {
  if (VERIFIED_SLOTS) throw new Error('dz-verified-session-switch-forbidden');
  if (!SINGLE_PORT) return { skip: 'multi-port' };
  const target = SLOT_DIGITS[acct];
  const nick = SLOT_NICK[acct] || '';               // 2026-10-16 作者令（改2）：优先按昵称全称匹配
  if (!target && !nick) return { skip: 'no-digits' };
  const want = nick || target;                      // 多个同号段绑定行并存时按号段会点错号 → 有 nick 一律用 nick
  const match = txt => (nick ? String(txt).includes(nick) : String(txt).includes(target));
  const panelOpen = async () => String(await ev(PANEL_OPEN)) === '1';
  const openPanel = async () => {
    if (await panelOpen()) return true;
    const bar = await q(FIND_BAR);
    if (!bar || !bar.x) return false;
    await clickAt(bar.x, bar.y);                 // 点开「切换账号」窗口
    await sleep(2500);
    return panelOpen();
  };
  if (!await openPanel()) return { err: 'no-panel' };
  let cur = String((await ev(CUR_DIGITS)) || '');
  if (match(cur)) return { action: 'same', by: nick ? 'nick' : 'digits', cur: cur.slice(0, 60) };
  const btn = await q(`(() => {
    const want = ${JSON.stringify(want)};
    const out = [];
    const walk = (doc, off) => {
      const anchors = [...doc.querySelectorAll('*')].filter(e => (e.textContent || '').includes(want) && e.getBoundingClientRect().width > 0 && ![...e.children].some(c => (c.textContent || '').includes(want)));
      for (const anc of anchors) {
        let p = anc, row = null;
        for (let d = 0; d < 6 && p; d++, p = p.parentElement) { if ((p.textContent || '').includes('切换账号')) { row = p; break; } }
        if (!row) continue;
        const btns = [...row.querySelectorAll('a,button,span,div,li')].filter(e => { const t = (e.textContent || '').trim(); return t.includes('切换账号') && !t.includes('解除') && ![...e.children].some(c => (c.textContent || '').includes('切换账号')); });
        for (const b of btns) { const r = b.getBoundingClientRect(); if (r.width > 0 && r.height > 0) { out.push({ x: Math.round(r.x + off.x + r.width / 2), y: Math.round(r.y + off.y + r.height / 2) }); return; } }
      }
      for (const f of doc.querySelectorAll('iframe')) { try { const d2 = f.contentDocument; if (d2) { const r2 = f.getBoundingClientRect(); walk(d2, { x: off.x + r2.x, y: off.y + r2.y }); } } catch {} }
    };
    walk(document, { x: 0, y: 0 });
    return out[0] || null;
  })()`);
  if (!btn || !btn.x) return { err: 'no-switch-btn', want, cur: cur.slice(0, 60) };
  await clickAt(btn.x, btn.y);                   // ▶切换账号
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    cur = String((await ev(CUR_DIGITS)) || '');   // 切换后整页重载 → 侧栏即当前账号
    if (match(cur)) return { action: 'switched', by: nick ? 'nick' : 'digits', cur: cur.slice(0, 60) };
  }
  return { err: 'switch-timeout', want, cur: cur.slice(0, 60) };
}

// ── 账号归属校验（2026-10-17 作者令「目标明确发送账号之后能检验账号归属之后再执行任务」）──
//   权威源=建链页隐藏位 row[admin_id]（探针 tmp/dz-whoami-probe.mjs 四槽实证：104324/104320/96306/96366，
//   与各账号既有链的 admin_id 完全一致；侧栏昵称/号段都可能重名或改名，隐藏位是登录会话直接吐的、不可伪造）
//   流程：取该账号自己书库首行 bookId（只读）→ 开建链页（只读导航，不填不提交）→ 读隐藏位 → 与 config.adminId 比对
//   不符/取不到 → exit 2 停下问用户（禁继续执行：链会建到别人账号上，正是当天 1347 引用 1355 资源那类事故的上游）
async function verifyOwner(acct) {
  if (VERIFIED_SLOTS) return (await readDzOwner(ev, { expectedId: slotOwner(acct) })).adminId;
  const want = String(slotOwner(acct) || '');
  if (!want) { console.error(`[${acct}] config 缺 adminId，无法校验归属，停下问用户`); process.exit(2); }
  // 2026-11-09 根治（谢雨洁机《紫霞未裁，先葬我一身白雪》实锤）：原单发 fetch 无重试、失败模式不分——
  //   登录页 HTML/空包/瞬断全被吞成「书库取不到 bookId」假「无书」结论（实测同刻 channelindex total=202487 有行）。
  //   新口径对齐 2026-10-27 根治②：读路径重试 ≤2 + 失败模式明示 + 非JSON=疑似登录态失效先 ensureLogin 自愈 +
  //   内容库兜底（channelindex⊂内容库子集缺口，同搜书 2026-10-20 口径；bookId 只用于开建链页，归属判据仍是隐藏位不变）。
  const fetchIdxText = () => ev(`(async () => { const r = await fetch('/admin/bookshort/book/channelindex?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D', { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } }); return await r.text(); })()`);
  let bid = null, mode = '';
  for (let att = 0; att < 3 && !bid; att++) {
    if (att) { console.error(`[${acct}] 归属闸取 bookId 重试 ${att}/2（${mode}）`); await sleep(3000 * att); }
    let raw = '';
    try { raw = String(await fetchIdxText()); }
    catch (e) { mode = 'fetch异常:' + String(e && e.message || e).slice(0, 60); continue; }
    try {
      const j = JSON.parse(raw);
      bid = j?.rows?.[0]?.bookId || null;
      if (!bid) mode = `rows空(total=${j && j.total})`;
    } catch {
      mode = '响应非JSON(疑似登录态失效/瞬断)';
      try { await ensureLogin(slotPort(acct), acct); } catch {}
    }
  }
  if (!bid) {
    let raw2 = '';
    try { raw2 = String(await ev(`(async () => { const r = await fetch('/admin/bookshort/book/index?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D', { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } }); return await r.text(); })()`)); } catch {}
    try { bid = JSON.parse(raw2)?.rows?.[0]?.bookId || null; } catch {}
    if (bid) console.error(`[${acct}] 归属闸 channelindex 无可用行（${mode}）→ 内容库兜底 bookId=${bid}（归属判据仍=建链页隐藏位，不变）`);
  }
  if (!bid) { console.error(`[${acct}] 书库取不到 bookId（${mode}；渠道列表+内容库兜底均无行/响应异常），归属校验无法进行，停下问用户`); process.exit(2); }
  await nav(`https://admin.wqxsw.com/admin/referral/referral/add?book_id=${bid}&chapter_id=1`);
  const readAdmin = () => ev(`(() => { const docs = [document, ...[...document.querySelectorAll('iframe')].map(f => { try { return f.contentDocument; } catch (e) { return null; } }).filter(Boolean)]; for (const d of docs) { const i = d.querySelector('input[name="row[admin_id]"]'); if (i) return String(i.value); } return ''; })()`);
  let cur = String(await readAdmin());
  if (!cur) { await sleep(2000); cur = String(await readAdmin()); console.error(`[${acct}] 归属隐藏位首读为空，${'2s'} 后重读=${cur || '(仍空)'}`); }   // 2026-10-24 修（batch-20261024-1937 假千金实证）：空值多为表单渲染竞态≠归属不符，重读一次再判，禁误炸 exit 2
  if (cur !== want) { console.error(`[${acct}] 账号归属校验失败：浏览器在线 admin_id=${cur}，config 期望 ${want}（端口 ${slotPort(acct)}）→ 停下问用户`); process.exit(2); }
  console.error(`[${acct}] 归属校验通过：admin_id=${cur}`);
  return cur;
}

// ── 2026-10-24 作者令「开锁」：前置双闸（登录探针+归属校验）node 直跑 ──
//   根因：connect 挂端口共用标签页，ensureLogin(L133)/verifyOwner(L247) 每槽各 nav 一次（+5s 睡眠）——
//   并行多实例同端口时共享页被来回导航=互踩（网关 dz 锁组常年 1 的真原因）。
//   本段用缓存 cookie 纯 HTTP 完成与两闸**同判据**的核验（channelindex 200=登录在、建链页 HTML 正则 row[admin_id]=归属），
//   通过=本槽全程零导航 → 同端口并行安全；任一环失败 → 返回 false 走原 CDP 两闸（ensureLogin 含自动重登，零回归）。
//   仅 API_MODE 生效（UI 保底路整段依赖页内 DOM，不适用）；SINGLE_PORT（单口双号需 DOM 切槽）/SLOT_PROBE 恒走原路。
//   connect() 仍照常执行（供 apiGet 等回落 ev 用），它只挂 ws 不导航，无互踩面。
// 2026-10-27 根治②（batch-20261027-1625 t05 实锤：node 直跑一次 `fetch failed` 抖动 → 回落页内通道 →
//   并发共用页被他任务 nav 打断 → exit 2 整本灭）：读路径（登录探针/建链页 GET/apiGet）网络级瞬时异常
//   **自愈重试 ≤2 次**（3s/6s 退避），对齐 jz-api/cl-run4 口径；重试耗尽才回落 CDP/页内通道（原逻辑零回归）。
//   写路径 POST 照旧只发一次绝不重试（防重复建链）。
const dzIsNetErr = e => /fetch failed|ETIMEDOUT|ECONNRESET|UND_ERR|socket hang up|aborted|TimeoutError/i.test(String(e && e.message || e) + ' ' + String((e && e.name) || ''));
// ── 2026-11-10 RCA B1-1（点众 C NB 一阶段 exit2 cdp-send-timeout；本因=机器C 出网 admin.wqxsw.com TCP 黑洞）──
//   ① dzErrChain(e)：逐层展开 e.cause 链 + AggregateError.errors，收集 code/name/message
//      （UND_ERR_CONNECT_TIMEOUT / UND_ERR_HEADERS_TIMEOUT / ETIMEDOUT / ECONNRESET / TimeoutError 等）
//   ② dzIsBlackhole(e)：链含 connect/headers timeout 或 TimeoutError（含 AbortSignal 20s 超时）= 黑洞型；
//      抖动型 = ECONNRESET / ECONNREFUSED / socket hang up（不在此列 → 照旧 3s/6s 两轮重试）
//   ③ dzNetDiag(label, e)：打印 cause 链 + 目标 host + DNS 解析（dns.lookup all，3s 上限，失败记 dns-miss）
//      —— 纯 stderr 只读诊断：禁写盘、禁落凭据（cookie/token 一概不打）
const dzErrChainParts = e => {
  const out = [], seen = new Set();
  const push = x => {
    if (!x) return;
    const code = String(x.code || (x.name === 'TimeoutError' ? 'TimeoutError' : '') || '');
    const msg = String(x.message || '');
    const k = code + '|' + msg;
    if (seen.has(k)) return;
    seen.add(k);
    out.push([code, msg].filter(Boolean).join(':') || String(x));
    if (Array.isArray(x.errors)) for (const y of x.errors) push(y);   // AggregateError（DNS 多地址/connect 聚合）
  };
  let cur = e, depth = 0;
  while (cur && depth < 8) { push(cur); cur = cur.cause; depth++; }
  return out;
};
const dzErrChain = e => dzErrChainParts(e).join(' ← ') || String(e && e.message || e);
const dzIsBlackhole = e => dzErrChainParts(e).some(s => /UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|ETIMEDOUT|TimeoutError|aborted due to timeout/i.test(s));
async function dzNetDiag(label, e) {
  let dns = 'dns-miss';
  try {
    const r = await Promise.race([
      dnsLookup('admin.wqxsw.com', { all: true }),
      new Promise((_, rj) => setTimeout(() => rj(new Error('dns-timeout')), 3000)),
    ]);
    dns = (Array.isArray(r) ? r : [r]).map(x => x && x.address).filter(Boolean).join(',') || 'dns-miss';
  } catch { dns = 'dns-miss'; }
  console.error(`[dz-net] ${label} 网络级失败 cause=${dzErrChain(e)} 目标=admin.wqxsw.com 解析=${dns}`);
}
// B1-5（2026-11-10 RCA 第 2 轮·点众 C NB 一阶段 exit2 第二次根治）：不依赖 cookie 的网络可达性快探。
//   第 1 轮 B1 判死挂在 preflightNode 的 fetch catch 内 → cookie 超龄/缺失时 dzLoadAuth 返回 null、
//   preflightNode `if (!cookie) return false` 早退 → 判死路径一次未执行 → 仍进 CDP 两闸 → 黑洞 240s exit 2（S8 实测）。
//   本函数在主流程循环顶、B2 就绪闸之前调用（唯一调用点）：纯 DNS(≤3s) + TCP connect 443(≤5s)、
//   不带 Cookie、不发任何 HTTP 业务请求；memo 化=每进程只探一次。
//   不可达 → 复用 dzNetDiag 打 cause=+/解析= + 「出网点众后台不可达」 → process.exit(2) 快停；
//   可达 → 置 memo 放行，后续 dzLoadAuth/preflightNode/页内通道逻辑零变化（零语义变化）。
//   ⛕ 本段新增文案**禁含字面**「回落 CDP 两闸」「缓存超 24h」「cdp-send-timeout」（S8 验收④ 按运行输出 grep，禁自撞）。
let DZ_NET_GATE_OK = false;
async function dzNetGate(label = '开跑快探') {
  if (DZ_NET_GATE_OK) return true;
  const t0 = Date.now();
  const host = 'admin.wqxsw.com';
  // ① DNS ≤3s（IPv4 优先——机器C curl -4 实测走 A 记录，坏 IPv6 路径不得造成假死判）
  let addrs = [];
  try {
    const r = await Promise.race([
      dnsLookup(host, { all: true }),
      new Promise((_, rj) => setTimeout(() => rj(Object.assign(new Error('dns-timeout: getaddrinfo ' + host), { code: 'ETIMEOUT' })), 3000)),
    ]);
    addrs = (Array.isArray(r) ? r : [r]).map(x => x && x.address).filter(Boolean)
      .sort((a, b) => (a.includes(':') ? 1 : 0) - (b.includes(':') ? 1 : 0));
    if (!addrs.length) throw Object.assign(new Error('dns-miss: no address for ' + host), { code: 'ENOTFOUND' });
  } catch (e) {
    await dzNetDiag(label, e);            // 复用第 1 轮：cause= + 目标= + 解析=（内部再做 ≤3s DNS）
    console.error(`[dz-net] 出网点众后台不可达（DNS 阶段失败，预算 3s）→ 停问作者（快探 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);
    console.error(`  处置：机器C 出网 ${host} DNS 不可解析 → 等网络恢复后重跑；禁降级浏览器 CDP 通道硬救、禁换路硬救`);
    process.exit(2);
  }
  // ② TCP connect 443 ≤5s（累计预算内逐地址试；只完成三次握手，不发送任何字节、不带 Cookie）
  let terr = null;
  const deadline = Date.now() + 5000;
  for (const ip of addrs) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    terr = await new Promise(res => {
      let s = null, to = null, done = false;
      const fin = e => { if (done) return; done = true; if (to) clearTimeout(to); try { if (s) s.destroy(); } catch {} ; res(e || null); };
      try { s = net.connect({ host: ip, port: 443 }); } catch (e) { return fin(e); }
      to = setTimeout(() => fin(Object.assign(new Error(`connect ETIMEDOUT ${ip}:443`), { code: 'ETIMEDOUT' })), left);
      s.on('connect', () => fin(null));
      s.on('error', e => fin(e));
    });
    if (!terr) break;
  }
  if (terr) {
    await dzNetDiag(label, terr);
    console.error(`[dz-net] 出网点众后台不可达（${dzIsBlackhole(terr) ? '黑洞型超时' : 'TCP 连接失败'}，目标=${addrs.join(',')} 耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）→ 停问作者`);
    console.error(`  处置：机器C 出网 ${host} TCP 不可达 → 等网络恢复后重跑；禁降级浏览器 CDP 通道硬救、禁换路硬救`);
    process.exit(2);
  }
  DZ_NET_GATE_OK = true;
  console.error(`[dz-net] ${label} 可达（DNS+TCP443 握手 OK，${addrs.join(',')}，${((Date.now() - t0) / 1000).toFixed(1)}s）`);
  return true;
}
// B1-2：重试日志改用 dzErrChain 打 cause；黑洞型首败 → 5s 快速复核一次（防单次抖动误判）→ 仍网络级即 throw，不再空耗 3s/6s 两轮
// （抖动型照旧 3s/6s 两轮重试；B1-4 时间预算：20s 首发 + 5s 复核 + 3s DNS ≈ 28s ≤ 30s，见 preflightNode 注释）
async function dzNetRetry(fn, label, retries = 2) {
  for (let att = 0; ; att++) {
    try { return await fn(); }
    catch (e) {
      if (!dzIsNetErr(e)) throw e;
      if (dzIsBlackhole(e)) {
        console.error(`[dz-node] ${label} 黑洞型首败 cause=${dzErrChain(e)} → 5s 快速复核一次（防单次抖动误判）`);
        let re = null;
        try {
          re = await Promise.race([
            fn().then(v => ({ ok: true, v }), err => ({ ok: false, err })),
            new Promise(res => setTimeout(() => res({ ok: false, timeout: true }), 5000)),
          ]);
        } catch (err) { re = { ok: false, err }; }
        if (re && re.ok) { console.error(`[dz-node] ${label} 复核通过（单次抖动）→ 继续`); return re.v; }
        throw e;   // 复核仍网络级/超时 → 抛原错（token 保持 dzIsNetErr 可识别，交 preflightNode 判死 exit 2）
      }
      if (att >= retries) throw e;
      const wait = 3000 * (att + 1);
      console.error(`[dz-node] ${label} 网络级瞬时异常 cause=${dzErrChain(e)} → ${wait / 1000}s 后重试 ${att + 1}/${retries}`);
      await new Promise(r => setTimeout(r, wait));
    }
  }
}
async function preflightNode(acct) {
  if (VERIFIED_SLOTS) throw new Error('dz-verified-path-disallows-legacy-preflight');
  if (!API_MODE || SINGLE_PORT || SLOT_PROBE) return false;
  const cookie = dzLoadAuth();
  if (!cookie) return false;
  const want = String(slotOwner(acct) || '');
  if (!want) { console.error(`[${acct}] config 缺 adminId，无法校验归属，停下问用户`); process.exit(2); }
  const meta = dzAuthMeta(); // 缓存快照（cookie + 写入时 admin_id 指纹）
  if (meta && meta.adminId && String(meta.adminId) !== want) { // 指纹即归属快照：对不上=错号缓存 → 不带进探针/业务，直接回落浏览器真态
    console.error(`[${acct}] 缓存指纹归属不符（缓存 adminId=${meta.adminId}，config 期望 ${want}）→ 作废缓存，回落浏览器真态复核`);
    dzInvalidateAuth();
    return false;
  }
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  try {
    const r1 = await dzNetRetry(() => fetch('https://admin.wqxsw.com/admin/bookshort/book/channelindex?sort=id&order=desc&offset=0&limit=1&filter=%7B%7D&op=%7B%7D', { headers: { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json', 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(20000) }), '前置登录探针');
    if (r1.status !== 200) { console.error(`[dz-node] 前置登录探针非 200（${r1.status}）→ 回落 CDP 两闸`); return false; }
    let bid = null; try { bid = JSON.parse(await r1.text())?.rows?.[0]?.bookId || null; } catch {}
    if (!bid) { console.error('[dz-node] 前置探针书库取不到 bookId → 回落 CDP 两闸'); return false; }
    dzSaveAuth(cookie); // 2026-10-27 验证续期制：登录探针 200 即缓存有效 → 刷新 capturedAt（防并发实例同刻按龄集体回落）
    // 建链页必须用**普通导航请求头**（2026-10-24 实测：带 X-Requested-With 会拿到无表单变体页 len 26953 → regex MISS；裸头才是含 form 的 25108）
    const r2 = await dzNetRetry(() => fetch(`https://admin.wqxsw.com/admin/referral/referral/add?book_id=${bid}&chapter_id=1`, { headers: { Cookie: cookie, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(20000) }), '建链页 GET');
    if (r2.status !== 200) { console.error(`[dz-node] 建链页 GET 非 200（${r2.status}）→ 回落 CDP 两闸`); return false; }
    const html = await r2.text();
    const m = String(html).match(/name="row\[admin_id\]"[^>]*value="(\d+)"/) || String(html).match(/value="(\d+)"[^>]*name="row\[admin_id\]"/);
    const cur = m ? m[1] : '';
    if (!cur) { console.error('[dz-node] 建链页未提取到 row[admin_id] → 回落 CDP 两闸'); return false; }   // 提取不到≠归属不符：回 CDP DOM 闸再核，禁误炸 exit 2
    if (cur !== want) {
      // 2026-11-13 根治（文海燕机 wyh 9229 实锤：dz-auth-9228/9229 同秒同尺寸写入=同一份 120330 会话，
      //   浏览器实态 9228=120330 / 9229=119610 均正确）：缓存会话归属不符 ≠ 浏览器登错号——禁直接 exit 2 误报。
      //   先作废该口缓存（错号会话禁带进业务写段）→ 回落 CDP 两闸复核浏览器真态；真态也错才 exit 2（verifyOwner 拦）。
      console.error(`[${acct}] 归属不符（node 通道·缓存会话 admin_id=${cur}，config 期望 ${want}）→ 作废该口缓存，回落浏览器真态复核`);
      dzInvalidateAuth();
      return false;
    }
    dzSaveAuth(cookie, cur); // 归属命中才落 admin_id 指纹（错号会话禁靠 200 续期制续命）
    console.error(`[dz-node] 前置双闸纯 HTTP 通过：登录 OK + 归属 admin_id=${cur}（免浏览器免导航）`);
    return true;
  } catch (e) {
    // B1-3（2026-11-10 RCA，作者已批 B 方案）：网络级异常（黑洞型超时 / 抖动型两轮耗尽）→ 快速定位 + 快速停问，
    //   **不再 return false 回落 CDP 两闸**（同出口网络浏览器必死 → Page.enable/Runtime.evaluate 90s 超时 exit 2 空耗 271s）。
    //   非网络级异常（status 非 200 / 无 bookId / regex miss / 归属不符）保持现文案与现行为零变化（下方原文案不动）。
    // B1-4 时间预算（黑洞型）：AbortSignal.timeout(20000) 首发 20s → dzNetRetry 内 5s 快速复核 → 本处 dns.lookup ≤3s
    //   → process.exit(2)，合计 ≈28s ≤30s；禁在黑洞路径保留 2×20s 全额两轮。
    if (dzIsNetErr(e)) {
      await dzNetDiag('前置双闸', e);
      console.error(`[dz-net] 出网点众后台不可达（${dzIsBlackhole(e) ? '黑洞型超时' : '网络级重试耗尽'}）→ 停问作者`);
      console.error('  处置：机器C 出网 admin.wqxsw.com 网络级失败 → 停问作者等网络恢复；禁回落 CDP 两闸（同网必死）、禁换路硬救');
      process.exit(2);
    }
    console.error('[dz-node] 前置双闸 node 直跑异常 → 回落 CDP 两闸: ' + String(e && e.message || e));
    return false;
  }
}

// 候选相似度排序（2026-10-16 作者令「修一下」）：公共前缀×10 + 公共字数，降序
const bySim = rows => [...rows].map(r => {
  const a = BOOK, b = (r && r.name) || '';
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  const set = new Set(b); let common = 0; for (const ch of a) if (set.has(ch)) common++;
  return { ...r, _s: p * 10 + common };
}).sort((x, y) => y._s - x._s);

// ── P1 API 主路（2026-10-17 作者令「开P1」）：页面上下文 fetch 直调，接口来自 dz-net.mjs 抓包实证 ──
//   返回结构与 UI 版逐字段对齐（同名同型），主流程零改动即可切换；任一段拿不到数据 → 返回 {err:2} 走既有停问路径
// 2026-10-23 作者令「开工」改造：apiGet 优先走 node 直跑（缓存 cookie 纯 HTTP 免浏览器；
//   探针 cookie-probe 实证点众 session cookie 离开页面 status=200 真数据 total=31065，TTL≥49min）
//   缓存缺失/非 200 → 回落页内 fetch（原逻辑零改动）= 零回归；页内通道成功后回写缓存
let DZ_CUR_PORT = DZ_PORT || null; // 运行时端口（connect() 时落定；四槽=四独立会话，缓存文件按它分）
const dzAuthIdentity = () => {
  const selected = VERIFIED_SLOTS?.[CUR_ACCT];
  return selected ? dzSlotCacheKey({ account: acc(), setId: process.env.L1_ACC_SET || '', slot: CUR_ACCT, session: selected.session, port: selected.port }) : '';
};
const dzAuthFile = () => new URL(`./tmp/dz-auth-${dzAuthIdentity() || DZ_CUR_PORT || 'default'}.json`, import.meta.url); // 按端口分文件：混用会串账号
function dzLoadAuth() {
  try {
    const c = JSON.parse(fs.readFileSync(dzAuthFile(), 'utf8'));
    const age = Date.now() - c.capturedAt;
    // 2026-10-27 根治①（作者令「找到问题-解决问题-同步设备」）：40min 硬 TTL → **探针验证续期制**。
    //   旧口径=缓存按龄过期 → 并发实例同刻集体回落 CDP 两闸（含 nav）→ 共用页互踩 → 90s 超时整批 exit 2
    //   （batch-20261027-1201/1226 实锤：三条 ageMin 40.5/41.6/41.5 同刻过期同刻炸）。
    //   新口径=龄期只兜极端陈旧（24h），有效性由 preflightNode/apiGet 的 200 探针逐次验证，通过即续期；
    //   真失效=探针非 200 → 回落 CDP 两闸自动重登 → 页内通道回写缓存（原零回归）。
    if (VERIFIED_SLOTS && c.identityKey !== dzAuthIdentity()) return null;
    if (c && c.cookie && age < 24 * 3600000) return c.cookie;
    console.error('[dz-node] 缓存超 24h ageMin=' + (age / 60000).toFixed(1) + ' → 回落页内通道并刷新缓存');
  } catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[dz-node] 缓存读取失败: ' + String(e && e.message || e)); }
  return null;
}
function dzSaveAuth(cookie, adminId) {
  // adminId 可选：给了=落归属指纹（防错号会话续命/串口）；没给且 cookie 与现文件一致=续期保留旧指纹；
  //   cookie 变了=页内通道真态捕获，指纹清掉（下轮建链页权威读再落）
  try {
    fs.mkdirSync(new URL('./tmp/', import.meta.url), { recursive: true });
    const f = dzAuthFile();
    let id = adminId;
    if (id === undefined) { try { const prev = JSON.parse(fs.readFileSync(f, 'utf8')); if (prev && prev.cookie === cookie && prev.adminId) id = prev.adminId; } catch {} }
    fs.writeFileSync(f, JSON.stringify({ cookie, capturedAt: Date.now(), ...(VERIFIED_SLOTS ? { identityKey: dzAuthIdentity() } : {}), ...(id !== undefined && id !== '' ? { adminId: String(id) } : {}) }), { mode: 0o600 });
  } catch {}
}
function dzAuthMeta() {
  try { const j = JSON.parse(fs.readFileSync(dzAuthFile(), 'utf8')); return j && j.cookie && (!VERIFIED_SLOTS || j.identityKey === dzAuthIdentity()) ? j : null; } catch { return null; }
}
function dzInvalidateAuth() {
  try { fs.unlinkSync(dzAuthFile()); console.error('[dz-node] 已作废该口缓存（错号会话禁带进业务写段）'); }
  catch (e) { if ((e && e.code) !== 'ENOENT') console.error('[dz-node] 作废缓存失败: ' + String(e && e.message || e)); }
}
let DZ_NODE_TRIED = false, DZ_NODE_LOGGED = false;
async function apiGet(pathq) {
  if (slotTicket) return dzRows(slotTicket,pathq);
  const cached = DZ_NODE_TRIED ? null : dzLoadAuth();
  if (cached) {
    try {
      const r = await dzNetRetry(() => fetch('https://admin.wqxsw.com' + pathq, {
        signal: AbortSignal.timeout(20000), redirect: 'manual',
        headers: { Cookie: cached, 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      }), 'apiGet ' + pathq.slice(0, 40));
      if (r.status !== 200) { DZ_NODE_TRIED = true; console.error(`[dz-node] 缓存 cookie 非 200（${r.status}）→ 回落页内通道`); }
      else {
        const t = await r.text();
        if (!DZ_NODE_LOGGED) { DZ_NODE_LOGGED = true; dzSaveAuth(cached); console.error('[dz-node] 纯 HTTP 直跑命中缓存 cookie（免浏览器）: ' + pathq.slice(0, 70)); } // 2026-10-27 验证续期制：200 即续期
        try { return JSON.parse(t); } catch { console.error('[dz-node] API 响应非 JSON'); return null; }
      }
    } catch (e) { DZ_NODE_TRIED = true; console.error('[dz-node] node 直跑异常 → 回落页内通道: ' + String(e && e.message || e)); }
  }
  // 2026-10-30 RCA 根治（batch-20261030-1422-a t03 实锤 exit1 cdp-send-timeout:Runtime.evaluate(90s)）：
  //   页内 fetch 原无超时 → 网络劣化时挂满 90s CDP 闸崩 exit1；改 ①页内 fetch 自带 AbortSignal（DZ_PAGE_FETCH_TIMEOUT
  //   缺省 45s，页内 catch 住 abort 回 {neterr} 不再抛 exceptionDetails）②网络级失败 reconnect 重试 1 次
  //   ③两轮均网络级失败 = **显式 exit 2 停问**（禁静默 return null——会把网络故障降级成「该短语请求失败」
  //   跳过滑窗 → 假 exit5 无书）。HTTP 非 200 / 响应非 JSON 仍照旧 return null（平台语义零变化）。
  // 2026-11-09 多路并行·回落锁：页内通道只准一个进程占用该口页面（防并发 nav/evaluate 互踩；纯 HTTP 主路不受锁影响）
  const _plk = `dz-${DZ_CUR_PORT}`;
  if (!(await acquirePageLock(_plk))) { console.error('[dz-page] 页内通道互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2); }
  try {
  if (!ws) await connect(DZ_CUR_PORT);   // B3-2（2026-11-10）：惰性补挂——API 主路 preflight 通过时全程零 ws 预挂，进页内通道才连（页面锁内执行，符合 2026-11-09 回落锁设计）
  const pageExpr = () => `(async () => { try { const r = await fetch(${JSON.stringify(pathq)}, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' }, signal: AbortSignal.timeout(${PAGE_FETCH_TO}) }); const t = await r.text(); return JSON.stringify({ status: r.status, body: t }); } catch (e) { return JSON.stringify({ neterr: String(e && e.message || e) }); } })()`;
  let o = null;
  for (let att = 0; ; att++) {
    let raw = null;
    try { raw = String(await ev(pageExpr())); }
    catch (e) { raw = JSON.stringify({ neterr: 'cdp:' + String(e && e.message || e) }); }
    try { o = JSON.parse(raw); } catch { console.error('API 响应非 JSON（页内通道）'); return null; }  // 非 JSON=平台语义照旧 return null（非网络级）
    if (!o.neterr) break;
    console.error(`[dz-page] 页内 fetch 网络失败(${o.neterr}) @${pathq.slice(0, 60)}`);
    if (att >= 1) { console.error('[dz-page] 页内通道两轮均网络级失败（非平台无书）→ 停问作者'); process.exit(2); }
    try { await reconnect(); } catch (e2) { console.error('[dz-page] 重连失败 → 停问作者: ' + String(e2 && e2.message || e2)); process.exit(2); }
    console.error('[dz-page] 已重连，重试 1 次');
  }
  if (o.status !== 200) { console.error(`API ${o.status}: ${pathq.slice(0, 90)}`); return null; }
  // 页内通道成功后回写 cookie 缓存（供下次 node 直跑；值禁打印）
  try {
    const cks = await send('Network.getCookies', { urls: ['https://admin.wqxsw.com/'] });
    const list = ((cks.result && cks.result.cookies) || []);
    if (list.length) dzSaveAuth(list.map(x => `${x.name}=${x.value}`).join('; '));
  } catch {}
  try { return JSON.parse(o.body); } catch { console.error('API 响应非 JSON'); return null; }
  } finally { releasePageLock(_plk); }
}
// 2026-11-09 ID 反查书名（纯ID行档，作者令「单行只输入id → 默认走id搜索」）——
//   路由经零写入探针 dz-idname-probe（2026-11-09）实测定：列表接口 book/index·channelindex 的 bookId filter 被后端忽略
//   （total=全库 296561/202207）且 offset≥3000 恒空（平台窗约束）→ 分页扫全不可行；章表 book/info 无书名字段。可用两路：
//   ①建链页 HTML `add?book_id=`（精确、任意书可用；与 submitPureApi 归属闸同源同 URL）「短剧名称」readonly input 的 value
//   ②链接行 admin/referral.referral/index filter book_id=（精确 total=1）→ book_name（仅已有链的书可走）
//   都取不到 → 返回 null（调用方停问/换槽，禁拿 ID 当书名编造）。
async function reverseNameById(id) {
  if (slotTicket) {
    const res = await dzRequest(slotTicket,'/admin/referral/referral/add?book_id='+encodeURIComponent(id)+'&chapter_id=1');
    const html = await res.text();
    if (extractDzOwner(html) !== String(slotTicket.identity)) throw Error('dz-owner-mismatch');
    const name = html.match(/短剧名称[\s\S]{0,400}?value=\\?"([^"\\]+)\\?"/);
    if (name) return name[1].trim();
  }
  const RUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  // ① 建链页 HTML（只读 GET）
  try {
    const cached = slotTicket || DZ_NODE_TRIED ? null : dzLoadAuth();
    if (cached) {
      const r = await dzNetRetry(() => fetch(`https://admin.wqxsw.com/admin/referral/referral/add?book_id=${id}&chapter_id=1`, {
        signal: AbortSignal.timeout(20000), redirect: 'manual',
        headers: { Cookie: cached, Accept: 'text/html', 'User-Agent': RUA },
      }), '反查·建链页GET');
      if (r.status === 200) {
        const html = await r.text();
        const m = html.match(/短剧名称[\s\S]{0,400}?value=\\?"([^"\\]+)\\?"/);   // 页面表单 HTML 为转义串，引号带反斜杠
        if (m && m[1]) return String(m[1]).trim();
        console.error(`[ID反查] 建链页 HTML 未解析出「短剧名称」value（len=${html.length}）`);
      } else console.error(`[ID反查] 建链页 GET 非 200（${r.status}）`);
    } else console.error('[ID反查] 无缓存 cookie，跳过建链页路');
  } catch (e) { console.error('[ID反查] 建链页 GET 异常: ' + String(e && e.message || e)); }
  // ② 链接行 book_id 精确（已有链的书）
  try {
    const j = await apiGet(`/admin/referral.referral/index?push=&sort=id&order=desc&offset=0&limit=20&filter=${encodeURIComponent(JSON.stringify({ book_id: id }))}&op=${encodeURIComponent(JSON.stringify({ book_id: '=' }))}`);
    const hit = ((j && j.rows) || []).find(x => String(x.book_id) === String(id));
    if (hit && hit.book_name) return String(hit.book_name).trim();
    console.error(`[ID反查] 链接行 filter book_id 未命中（total=${j ? j.total : 'NA'}）`);
  } catch (e) { console.error('[ID反查] 链接行查询异常: ' + String(e && e.message || e)); }
  return null;
}
// 书库搜书（API）：全名原样精确匹配是唯一取书标准，模糊候选只报不取——与 UI 版同口径
// 2026-10-20「筛极致」修③终案（作者裁决：AB 书库为交集、绝不可能单边漏书 → 4 本 exit5 全是**检索窗口**假阴性）：
//   **多级缩词扫描**：全名 → 前4字 → 前2字 逐级缩圈（后端 filter=分词 OR 匹配，词越少命中行越少），
//   每级 limit=3000 一页拉全、页不满即到底；取书标准始终=全名精确匹配（缩词只缩候选圈，不放宽验收）。
//   依据（DZ_SEARCH_PROBE=1 全部实测）：op 形式无关（四组 total 恒等）／sort·order 被忽略（四路首行相同）／
//   offset 窗上限 3000（≥3000 恒空）／limit 上限 3000（5000 恒空）→ 结果集 >3000 行必有盲区，唯缩词可解
//   （实测《筠叶落尽又逢春》全名 13062 → 前4字 7384 → 前2字 1849，末级进入窗口可扫全）。
//   ENV：DZ_SEARCH_LIMIT（单页行数，缺省 3000，上限 3000）／DZ_SEARCH_MAXPAGES（每级最多页，缺省 6，实际有效 1 页）／
//   DZ_SEARCH_PROBE=1 探针档（只读，零写入：op 四组 + offset 边界 + 排序 + limit 边界 + 缩词五组对照）。
//   失败口径=「多级缩词仍未命中」——不再对书是否存在下全称结论（双槽都查过 ≠ 全库查过）。
//   历史：2026-10-19 曾以「加 MAXPAGES 双向扫」缓解（缺省 1→6 页），2026-10-20 实测证明单向窗上限 3000 使该路不够用，已被缩词法取代。
async function searchBookApi() {
  const LIMIT = Math.min(3000, Math.max(100, +(process.env.DZ_SEARCH_LIMIT || 3000)));  // 2026-10-20 实测：单页 limit 上限 3000（5000 恒返回 0 行）
  const MAXP = Math.max(1, +(process.env.DZ_SEARCH_MAXPAGES || 6));                     // 实际有效 1 页（offset 上限 3000，第 2 页即空）
  const urlOf = (phrase, offset, lim) => `/admin/bookshort/book/channelindex?sort=id&order=desc&offset=${offset}&limit=${lim == null ? LIMIT : lim}&filter=${encodeURIComponent(JSON.stringify({ bookName: phrase }))}&op=${encodeURIComponent(JSON.stringify({ bookName: '=' }))}`;
  if (process.env.DZ_SEARCH_PROBE === '1') {   // ③ 探针档（只读 GET，零写入；2026-10-20 全部边界实测均在此档产出）
    const rawUrl = (phrase, offset, limit, op) => `/admin/bookshort/book/channelindex?sort=id&order=desc&offset=${offset}&limit=${limit}&filter=${encodeURIComponent(JSON.stringify({ bookName: phrase }))}&op=${encodeURIComponent(JSON.stringify(op))}`;
    const combos = [
      ["op='='", { bookName: '=' }],
      ["op='like %...%'", { bookName: 'like %...%' }],
      ['filter-only(无op)', {}],
      ['op=like短语', { bookName: `like %${BOOK}%` }],
    ];
    for (const [tag, op] of combos) {
      const j = await apiGet(rawUrl(BOOK, 0, 500, op));
      const rows = (j && j.rows) || [];
      console.error(`[搜书探针] ${tag}: total=${j ? j.total : 'NA'} 行数=${rows.length} 含目标名=${rows.some(r => r.bookName === BOOK)} 首行=${rows[0] ? rows[0].bookName : '无'}`);
      await sleep(300);
    }
    // 2026-10-20 offset 边界探针：后端单向窗上限是否真卡 3000 行（决定漏书是「加页数」还是必须 bookId 直查）
    for (const off of [2500, 3000, 3500, 5000, 10000]) {
      const j = await apiGet(rawUrl(BOOK, off, 500, { bookName: '=' }));
      const rows = (j && j.rows) || [];
      console.error(`[offset探针] offset=${off}: 行数=${rows.length} 含目标名=${rows.some(r => r.bookName === BOOK)} 首行=${rows[0] ? rows[0].bookName : '(空)'}`);
      await sleep(300);
    }
    // 多路排序探针：看 bookName 排序下 total 与目标名位置（聚拢成片则多路扫有效）
    for (const [sf, ord] of [['id', 'desc'], ['id', 'asc'], ['bookName', 'asc'], ['bookName', 'desc']]) {
      const j = await apiGet(rawUrl(BOOK, 0, 500, { bookName: '=' }));   // sort/order 后端忽略（2026-10-20 实测四路首行相同），此组仅留档证明
      const rows = (j && j.rows) || [];
      console.error(`[排序探针] sort=${sf} ${ord}: total=${j ? j.total : 'NA'} 首行=${rows[0] ? rows[0].bookName : '(空)'}`);
      await sleep(300);
    }
    // 2026-10-20 limit 边界探针（offset 上限已钉死 3000，limit 若无上限则一页拉全 → 漏书彻底解决）
    for (const lim of [500, 1000, 3000, 5000]) {
      const j = await apiGet(rawUrl(BOOK, 0, lim, { bookName: '=' }));
      const rows = (j && j.rows) || [];
      console.error(`[limit探针] limit=${lim}: 行数=${rows.length} 含目标名=${rows.some(r => r.bookName === BOOK)}`);
      await sleep(300);
    }
    // 2026-10-20 缩词探针：后端是分词 OR 匹配（4 组 op total 恒等已证）→ 词越少命中行越少，
    //   缩到 total ≤ 3000 就能一次扫全，再按全名精确匹配取书
    for (const phrase of [BOOK, BOOK.slice(0, 4), BOOK.slice(0, 2)]) {
      const j = await apiGet(rawUrl(phrase, 0, 3000, { bookName: '=' }));
      const rows = (j && j.rows) || [];
      console.error(`[缩词探针] filter="${phrase}"(${phrase.length}字): total=${j ? j.total : 'NA'} 行数=${rows.length} 含目标名=${rows.some(r => r.bookName === BOOK)} 首行=${rows[0] ? rows[0].bookName : '(空)'}`);
      await sleep(300);
    }
    // 2026-10-20 内容库接口探针：channelindex 实测=渠道书目列表子集（书在内容库、章表 14 章，但 channelindex 三级缩词扫全也无行）
    //   → 找内容库全量列表接口，找到即可「按书名查内容库拿 bookId」→ 自动走直建，不必人工提供 bookId
    for (const p of ['/admin/bookshort/book/index', '/admin/bookshort/book/bookindex', '/admin/bookshort/index', '/admin/bookshort/book/list', '/admin/bookshort/book/channelindex_no']) {
      const url = `${p}?sort=id&order=desc&offset=0&limit=500&filter=${encodeURIComponent(JSON.stringify({ bookName: BOOK }))}&op=${encodeURIComponent(JSON.stringify({ bookName: '=' }))}`;
      const j = await apiGet(url);
      const rows = (j && j.rows) || [];
      console.error(`[内容库探针] ${p}: total=${j ? j.total : 'NA'} 行数=${rows.length} 含目标名=${rows.some(r => (r.bookName || r.name) === BOOK)} 字段=${rows[0] ? Object.keys(rows[0]).join(',') : '(空)'}`);
      if (rows[0]) console.error(`[内容库探针] 首行取值: ${JSON.stringify({ bookId: rows[0].bookId, bookName: rows[0].bookName, totalChapterNum: rows[0].totalChapterNum, sexTxt: rows[0].sexTxt, bookLongType: rows[0].bookLongType, status: rows[0].status })}`);
      await sleep(300);
    }
  }
  // ── 多级缩词扫描（2026-10-20「筛极致」终案；2026-10-26 补丁「滑窗多路缩词」）────────
  // 实测钉死的后端约束（DZ_SEARCH_PROBE=1 产出）：
  //   · filter=分词 OR 匹配，op 形式传什么都一样（'='/'like %...%'/'like 短语'/无op 四组 total 恒等）；
  //   · sort/order 被忽略（id/bookName × asc/desc 四路首行完全相同）→ 换排序换窗口位置不可行；
  //   · offset 窗上限 3000（offset≥3000 恒返回 0 行）、单页 limit 上限 3000（5000 恒空）→ 结果集 >3000 行必有盲区；
  //   · 缩词可把 total 压进窗口——但**前缀三级不保证进窗口**（2026-10-26 批 5 本 exit5 实证：
  //     「萌宝」2字级 total=6491 仍 >3000 → 前缀路盲区：书在库里也搜不到=假阴性）。
  // 2026-10-26 作者令「不是本来就有两个槽位吗？找到问题-解决问题」→ 根因非槽位（双槽已查满 2/2），
  //   是检索窗口盲区 → **滑窗多路缩词**：书名内**所有连续 2 字片段**（滑窗，跳过含标点片段）都当候选短语——
  //   目标书必含每个片段，凡 total≤3000 的「小圈」逐圈扫全找精确名，稀有片段（如「打分」「捡漏」）就是能进窗口的小圈；
  //   小圈全不中再回退旧三级窗口档（全名→前4→前2 各扫前 3000 行，best effort）。
  //   取书标准始终=全名精确匹配（候选只缩圈，不放宽验收）；DZ_SEARCH_LIMIT/DZ_SEARCH_MAXPAGES 语义不变。
  const LEVELS = [BOOK, BOOK.slice(0, 4), BOOK.slice(0, 2)].filter((v, i, a) => v && a.indexOf(v) === i);
  const WIN2 = []; for (let i = 0; i + 2 <= BOOK.length; i++) { const w = BOOK.slice(i, i + 2); if (/^[一-龥a-zA-Z0-9]{2}$/.test(w)) WIN2.push(w); }
  const CANDS = [...new Set([...LEVELS, ...WIN2])];
  const mapRows = raw => raw.map(r => ({ id: String(r.bookId), name: r.bookName, cat: r.bookLongType, gender: r.sexTxt, words: String(r.totalWordSize ?? ''), chapters: String(r.totalChapterNum ?? '') }));
  const p1c = new Map();
  // 2026-11-03 提速（作者令「搜书扫描拉太多数据」）：探圈 page1=limit=1 只取 total（候选十几发整页 3000 行=慢网大头）；
  //   只有 total≤LIMIT 的小圈与 PassB 回退档才 page1Full 拉整页；取书标准（全名精确匹配）零放宽。
  const page1 = async (phrase) => {
    if (p1c.has(phrase)) return p1c.get(phrase);
    const j = await apiGet(urlOf(phrase, 0, 1));
    const v = j ? { total: +(j.total || 0), rows: null } : null;
    p1c.set(phrase, v); return v;
  };
  const page1Full = async (phrase) => {
    const p = p1c.get(phrase);
    if (p && p.rows) return p;
    const j = await apiGet(urlOf(phrase, 0));
    if (!j) return p || null;
    const v = { total: +(j.total || 0) || (p ? p.total : 0), rows: mapRows(j.rows || []) };
    p1c.set(phrase, v); return v;
  };
  let tot = 0, scanned = 0; const tried = [];
  // Pass A：探圈（limit=1 只取 total）→ 小圈扫全——凡 ≤ LIMIT 的整圈翻页扫，精确名命中即取（按 total 升序，小圈优先）
  const _tA = Date.now();
  const small = [];
  for (const phrase of CANDS) {
    const p = await page1(phrase);
    if (!p) { tried.push(`${phrase}:请求失败`); continue; }
    if (phrase === BOOK) tot = p.total;
    if (p.total <= LIMIT) small.push([phrase, p]); else tried.push(`滑窗${phrase}:${p.total}>窗`);
    // 2026-11-05 提速：删探圈每候选 150ms 固定间隔（候选≈10~20 发白烧 1.5~3s；仍顺序请求不并行，日志顺序不变）
  }
  console.error(`[计时][搜书] PassA探圈 ${((Date.now() - _tA) / 1000).toFixed(1)}s（候选 ${CANDS.length}，小圈 ${small.length}）`);
  const _tA2 = Date.now();
  small.sort((a, b) => a[1].total - b[1].total);
  for (const [phrase] of small) {
    const pF = await page1Full(phrase);
    if (!pF || !pF.rows) { tried.push(`${phrase}:整页拉取失败`); continue; }
    let lv = 0;
    for (let pg = 0; pg < MAXP; pg++) {
      const rows = pg === 0 ? pF.rows : mapRows(((await apiGet(urlOf(phrase, pg * LIMIT))) || {}).rows || []);
      scanned += rows.length; lv += rows.length;
      const exact = rows.filter(r => r.name === BOOK);
      if (exact.length) {
        console.error(`[搜书] 滑窗级 filter="${phrase}" 命中精确名（total=${pF.total}，已扫 ${lv} 行）`);
        if (exact.length > 1 || rows.length > 1) console.error(`候选 ${rows.length} 行（精确 ${exact.length}）：${bySim(rows).map(r => r.name).join(' / ').slice(0, 160)}`);
        return { book: exact[0], multi: rows.length };
      }
      if (!rows.length || rows.length < LIMIT) break;   // 页空/页不满 = 本圈到底
    }
    tried.push(`滑窗${phrase}:${lv}/${pF.total}`);
  }
  console.error(`[计时][搜书] PassA扫圈 ${((Date.now() - _tA2) / 1000).toFixed(1)}s`);
  // Pass B：回退旧三级窗口档（大圈只扫前 LIMIT 行，best effort；首请求失败=真异常 exit 2 照旧）
  const _tB = Date.now();
  for (let li = 0; li < LEVELS.length; li++) {
    const phrase = LEVELS[li];
    const p = await page1Full(phrase);
    if (!p || !p.rows) { if (li === 0) return { err: 2 }; console.error(`[搜书] 第${li + 1}级 filter="${phrase}" 请求失败，跳过该级`); continue; }
    console.error(`[搜书] 第${li + 1}级 filter="${phrase}"(${phrase.length}字): total=${p.total}${p.total > LIMIT ? ' ⚠️超窗口3000（本级有盲区）' : '（窗口内，本级可扫全）'}`);
    let lv = 0;
    for (let pg = 0; pg < MAXP; pg++) {
      const rows = pg === 0 ? p.rows : mapRows(((await apiGet(urlOf(phrase, pg * LIMIT))) || {}).rows || []);
      scanned += rows.length; lv += rows.length;
      const exact = rows.filter(r => r.name === BOOK);
      if (exact.length) {
        console.error(`[搜书] 第${li + 1}级 filter="${phrase}" 第 ${pg + 1} 页命中精确名，累计已扫 ${scanned} 行`);
        if (exact.length > 1 || rows.length > 1) console.error(`候选 ${rows.length} 行（精确 ${exact.length}）：${bySim(rows).map(r => r.name).join(' / ').slice(0, 160)}`);
        return { book: exact[0], multi: rows.length };
      }
      if (!rows.length || rows.length < LIMIT) break;   // 页空/页不满 = 本级到底
    }
    tried.push(`第${li + 1}级${phrase.length}字:${lv}/${p.total}`);
  }
  console.error(`[计时][搜书] PassB回退 ${((Date.now() - _tB) / 1000).toFixed(1)}s`);
  const fr = (await page1Full(BOOK))?.rows || [];   // 失败报模糊候选时才拉全名整页（成功路径零成本）
  console.error(`无精确名，模糊行不取，转下一账号；模糊候选: ${bySim(fr).slice(0, 10).map(r => r.name).join(' / ')}（滑窗+三级已扫 ${scanned} 行 / 全名 total=${tot} / ${tried.join(' | ')}）`);
  // ── 内容库兜底（2026-10-20「筛极致」终案二段）──────────────────────────────────
  // channelindex 实测=**渠道书目列表子集**（《筠叶落尽又逢春》章表 14 章在 A 账号内容库、渠道列表三级缩词扫全却无行）。
  //   故 channelindex 未命中后，用同一套三级缩词扫内容库全量 /admin/bookshort/book/index（total 13712 vs 渠道 9656 实测不同集合），
  //   命中即取 bookId → 章表接口取口径（首付章/总章节）→ 返回后由主流程照常建链（bookId 直建已实证 POST 可过）。
  //   DZ_CONTENT=0 关闭本段（逃生回「只查渠道列表」旧行为）。
  if (process.env.DZ_CONTENT !== '0') {
    // 落槽约束：内容库是账号级（total 13712）而渠道列表按槽分（1646/1347=中短、1566/1355=超短，2026-10-20 实证
    //   《栀子花…》1566=超短、《筠叶…》1347=中短）→ 兜底命中必须 bookLongType 与当前槽类型一致，防误建到错误槽。
    // 2026-10-26 补丁：与渠道列表同法改「滑窗多路缩词」（小圈扫全优先，回退三级窗口档）。
    const SLOT_CAT = { A: '中短', B: '超短' };
    const wantCat = SLOT_CAT[CUR_ACCT] || '';
    const cUrl = (phrase, offset, lim) => `/admin/bookshort/book/index?sort=id&order=desc&offset=${offset}&limit=${lim == null ? LIMIT : lim}&filter=${encodeURIComponent(JSON.stringify({ bookName: phrase }))}&op=${encodeURIComponent(JSON.stringify({ bookName: '=' }))}`;
    const cMap = raw => raw.map(r => ({ bookId: r.bookId, bookName: r.bookName, bookLongType: r.bookLongType, sexTxt: r.sexTxt, totalChapterNum: r.totalChapterNum }));
    // 2026-11-03 提速：探圈 limit=1 只取 total，小圈/回退档才 cFull 拉整页（与渠道列表同法）
    const cFull = async (phrase) => {
      const p = cp1.get(phrase);
      if (p && p.rows) return p;
      const j = await apiGet(cUrl(phrase, 0));
      if (!j) return p || null;
      const v = { total: +(j.total || 0) || (p ? p.total : 0), rows: cMap(j.rows || []) };
      cp1.set(phrase, v); return v;
    };
    const cScan = async (phrase, p0, lvLabel) => {
      for (let pg = 0; pg < MAXP; pg++) {
        const raw = pg === 0 ? p0.rows : cMap(((await apiGet(cUrl(phrase, pg * LIMIT))) || {}).rows || []);
        const sameName = raw.filter(r => String(r.bookName || '') === BOOK);
        const hits = wantCat ? sameName.filter(r => String(r.bookLongType || '') === wantCat) : sameName;
        if (sameName.length && !hits.length) console.error(`[搜书·内容库] 同名 ${sameName.length} 行但类型不符（均为 ${sameName.map(r => r.bookLongType).join('/')}，本槽要「${wantCat}」）→ 不取`);
        if (hits.length) {
          if (hits.length > 1) console.error(`[搜书·内容库] 同槽同名 ${hits.length} 行，取第一本（接口返回序，与知乎同名书口径一致）`);
          const bid = String(hits[0].bookId);
          console.error(`[搜书·内容库] ${lvLabel}命中《${BOOK}》bookId=${bid} 类型=${hits[0].bookLongType} ${hits[0].sexTxt || ''} → 取章表口径走直建`);
          const fpc = await firstPayChapterApi(bid);
          if (fpc.err) return { err: 2 };
          return { book: { id: bid, name: BOOK, gender: String(hits[0].sexTxt || ''), cat: String(hits[0].bookLongType || ''), chapters: String(fpc.chapters || hits[0].totalChapterNum || '') }, multi: hits.length, viaContent: true };
        }
        if (!raw.length || raw.length < LIMIT) break;
      }
      return null;
    };
    const cp1 = new Map();
    const cSmall = [];
    for (const phrase of CANDS) {
      let cpv = cp1.get(phrase);
      if (!cpv) {
        const j = await apiGet(cUrl(phrase, 0, 1));   // 2026-11-03 提速：探圈 limit=1 只取 total
        cpv = j ? { total: +(j.total || 0), rows: null } : null;
        cp1.set(phrase, cpv);
      }
      if (!cpv) continue;
      if (cpv.total <= LIMIT) cSmall.push([phrase, cpv]);
      else console.error(`[搜书·内容库] 滑窗 filter="${phrase}"(${phrase.length}字): total=${cpv.total} ⚠️超窗口（跳过小圈）`);
      // 2026-11-05 提速：同上删内容库探圈 150ms 固定间隔（顺序请求照旧）
    }
    cSmall.sort((a, b) => a[1].total - b[1].total);
    for (const [phrase] of cSmall) {
      const pF = await cFull(phrase);
      if (!pF || !pF.rows) continue;
      const hit = await cScan(phrase, pF, `滑窗${phrase}(total=${pF.total})`);
      if (hit) return hit;
    }
    for (let li = 0; li < LEVELS.length; li++) {
      const phrase = LEVELS[li];
      const p = await cFull(phrase);
      if (!p || !p.rows) continue;
      console.error(`[搜书·内容库] 第${li + 1}级 filter="${phrase}"(${phrase.length}字): total=${p.total}${p.total > LIMIT ? ' ⚠️超窗口3000（有盲区）' : '（窗口内）'}`);
      const hit = await cScan(phrase, p, `第${li + 1}级`);
      if (hit) return hit;
    }
  }
  // 2026-10-20 书目存在性终验（只读，DZ_BOOK_ID=<bookId> 时触发）：缩词扫全仍未命中时，按 bookId 精确查本槽行——
  //   bookId filter 是精确匹配（本文件复用分支已实证 total 恒 1 行），不受 offset/limit 窗口影响，可终验「书到底在不在本槽」：
  //   命中=缩词检索漏了（OR 分词可能未覆盖），无行=本槽确无此 bookId（AB 交集裁决的实证依据）
  if (process.env.DZ_BOOK_ID) {
    // ⚠️ 判据说明：不能用 channelindex 的 bookId filter（2026-10-20 实测它同为 OR 模糊匹配、total 恒等于全库行数，
    //   只在返回行里 find 不到 ≠ 书不存在）；改用 **章表接口 book/info?bookId=**（按 bookId 精确取章节，
    //   本文件 firstPayChapterApi 同源）：有章节行 = 书在本账号库；空 = 不在。
    const j = await apiGet(`/admin/bookshort/book/info?bookId=${process.env.DZ_BOOK_ID}&sort=id&order=asc&offset=0&limit=5&filter=${encodeURIComponent('{}')}&op=${encodeURIComponent(JSON.stringify({ chapterName: '=' }))}`);
    const rows = (j && j.rows) || [];
    console.error(`[书目终验] 章表接口按 bookId=${process.env.DZ_BOOK_ID}: ${rows.length ? `有 ${j.total || rows.length} 章行（首章 idx=${rows[0].chapterId} isPay=${rows[0].isPay}）→ **书在本账号库**，缩词检索漏了` : `0 行 → 本账号内容库确无此 bookId`}`);
  }
  console.error(`⚠️ 多级缩词仍未命中（全名→前4字→前2字三级，凡 total≤3000 的级已扫全）——书大概率真不在本槽书库；AB 双账号书库互为交集可交叉验证，仍不中则停问作者`);
  return { none: true };
}
// 首个付费章（API）：章表一次取全 limit=500，isPay=1 的首章即首个付费——省掉 UI 最多 20 页×2.5s 翻页
// 2026-10-19 复用路径修复连带：回传 chapters（总章数；优先 total、行数兜底）供复用分支算标号
async function firstPayChapterApi(bookId) {
  const url = `/admin/bookshort/book/info?bookId=${bookId}&sort=id&order=asc&offset=0&limit=500&filter=${encodeURIComponent('{}')}&op=${encodeURIComponent(JSON.stringify({ chapterName: '=' }))}`;
  const j = await apiGet(url);
  if (!j) return { err: 2 };
  const rows = j.rows || [];
  const chapters = +(j.total || 0) || rows.length;
  if (!rows.length) console.error(`[章表诊断] bookId=${bookId} 行数0，原始响应: ${JSON.stringify(j).slice(0, 300)}`); // 2026-10-19 复用修复排障：定位空响应结构
  if (!j.total && rows.length >= 500) console.error('⚠️ 章表命中满 500 行且响应无 total，总章数可能截断');
  if (!rows.length) return { firstPaid: 0, chapters };
  const hit = rows.find(x => +x.isPay === 1);
  return { firstPaid: hit ? +hit.chapterId : 0, chapters };
}
// 推广列表回查（API）：字段映射=spreadLink/huichuan_name/recharge_name/utime（2026-10-17 反查与 UI 列值逐字核对）
// 2026-10-20「筛极致」修②（作者裁决：链已存在但回查报找不到 → 4 本 exit2 假阴性）：
//   ① id 直取：submitPureApi 的 POST 响应 data.id 传入 expectId → 按**主键**精确查 1 行（名称不符才降级名称查）；
//   ② sort 写法：原 `sort=id+desc&order=`（query 里 `+` 解码成空格 → 后端多半解析不到排序，新链 id 最大反被排到窗口外）
//      改标准两参 `sort=id&order=desc`（与本文件搜书接口同写法，实测可用）；
//   ③ 窗口：limit 20→200（DZ_FG_LIMIT），未命中自动翻页（DZ_FG_MAXPAGES 缺省 5 → 1000 行）。
async function findFgApi(channel, expectId, attempts) {   // 2026-11-05 提速：attempts=名称回查轮数（缺省 5=原行为零变化；建链前查重传 1）
  const LIMIT = Math.max(20, +(process.env.DZ_FG_LIMIT || 200));
  const MAXP = Math.max(1, +(process.env.DZ_FG_MAXPAGES || 5));
  const packRow = row => {
    const link = String(row.spreadLink || '');
    const [pg, pr] = link.split('?');
    // 2026-10-17 作者质疑修正：启动页面/启动参数=B 侧列表**独有两列**，A 侧 UI 无此两列→UI 路取不到恒为空串。
    //   原实现无条件拆 spreadLink 填值，致 A 侧凭空多出两值（口径偏差，且 B 档 exit 2 硬校验只该约束 B）。
    //   现按 isB() 门控：B=拆 spreadLink（与 B 列表列值逐字一致，已核）；A=空串（与 UI 路一致）。spreadLink 本身照旧进 link。
    const isBacct = isB();
    return { fg: String(row.id), link, launchPage: isBacct ? (pg || '') : '', launchParams: isBacct ? (pr || '') : '', rule: row.huichuan_name || '', tpl: row.recharge_name || '', channel: row.name, create: row.utime || '' };
  };
  if (expectId) {   // ① 主键直取：不受列表排序/窗口影响，1 行命中即回
    // 2026-10-20 实测：字符串型 filter={"id":"630863099"} 返回 total=0（后端 id 字段要数字类型）→ 转数字再查；仍不中自动降级名称回查，无风险
    // 2026-10-22 修假阴性（batch-20261022-1500/1501 两本 exit2：POST 回包带 id、链实际已落库〔事后 DZ_FG_ONLY 回查命中〕，但建链后立刻查列表 total=0——**列表接口有刷新延迟**，原主键直取只查 1 次即降级，名称 LIKE 查询同样受延迟 → 双路全空 exit2）：
    //   主键直取加重试窗（2026-10-24 扩：缺省 6×2s≈12s → **20×4s=80s**——1914/1919/1938 三批共 7 本 POST 成功回 id 但 30s 内列表双路回查全空、约 20min 后必中实证索引延迟分钟级），命中即回；重试窗尽仍不中才降级名称回查。
    const idVal = /^\d+$/.test(String(expectId)) ? +expectId : expectId;
    const url = `/admin/referral.referral/index?push=&sort=id&order=desc&offset=0&limit=1&filter=${encodeURIComponent(JSON.stringify({ id: idVal }))}&op=${encodeURIComponent(JSON.stringify({ id: '=' }))}`;
    const ID_RETRY = Math.max(1, +(process.env.DZ_FG_ID_RETRY || 20));
    const ID_WAIT = Math.max(300, +(process.env.DZ_FG_ID_WAIT || 4000));
    for (let att = 1; att <= ID_RETRY; att++) {
      const j = await apiGet(url);
      const row = j && (j.rows || []).find(r => String(r.id) === String(expectId));
      if (row && row.name === channel) { if (att > 1) console.error(`[回查] id=${expectId} 第 ${att} 次主键命中「${row.name}」`); return packRow(row); }
      if (row) { console.error(`[回查] id=${expectId} 命中行名不符（行名「${row.name}」≠期望「${channel}」）→ 降级名称回查`); break; }
      if (att < ID_RETRY) { console.error(`[回查] id=${expectId} 第 ${att} 次未命中（total=${j ? j.total : 'NA'}），${Math.round(ID_WAIT / 1000)}s 后重试（防列表刷新延迟假阴性）`); await sleep(ID_WAIT); }
      else console.error(`[回查] id=${expectId} 主键 ${ID_RETRY} 次均未命中（末次 total=${j ? j.total : 'NA'}）→ 降级名称回查`);
    }
  }
  // 2026-11-05 提速：名称回查轮数改可选 attempts（缺省 5=建链后回查原行为；建链前查重传 1=历史链早已索引不必重试；非法值兜底 5）
  const ATT = (attempts == null || !Number.isFinite(+attempts)) ? 5 : Math.max(1, +attempts);
  for (let att = 1; att <= ATT; att++) {   // 2026-10-24 扩窗：索引延迟分钟级（batch-20261024-1914/1919/1938 共 7 本 POST 成功但 30s 内双路回查全空实证）——3×15s→5×(5页+3s)
    for (let pg = 0; pg < MAXP; pg++) {   // ③ 窗口：200×5 页 = 1000 行（原 20×1=20）
      const url = `/admin/referral.referral/index?push=&sort=id&order=desc&offset=${pg * LIMIT}&limit=${LIMIT}&filter=${encodeURIComponent(JSON.stringify({ name: channel }))}&op=${encodeURIComponent(JSON.stringify({ name: 'LIKE %...%' }))}`;
      const j = await apiGet(url);
      if (!j) break;
      const rows = j.rows || [];
      const row = rows.find(r => r.name === channel);
      if (row) { if (pg > 0) console.error(`[回查] 第 ${pg + 1} 页（offset=${pg * LIMIT}）名称命中「${channel}」`); return packRow(row); }
      if (!rows.length) break;
    }
    if (att < ATT) await sleep(3000);   // 2026-11-05 提速：随 ATT 缩放（建链后回查仍 5 轮×3s 防列表索引延迟假阴性）
  }
  return null;
}

// ── 书库搜书 ──
// P1 分发器（2026-10-17）：DZ_API=1 → API 主路；缺省 → UI 保底（返回结构逐字段对齐，主流程不感知）
const searchBook = async () => (API_MODE ? searchBookApi() : searchBookUi());
async function searchBookUi() {
  await nav('https://admin.wqxsw.com/admin/bookshort/book/channelindex');
  await sleep(3000);
  const set = async (sel, val) => ev(`(() => { const d = ${DOC}; const i = d.querySelector(${JSON.stringify(sel)}); if (!i) return 0; const p = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); p.set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input', {bubbles:true})); i.dispatchEvent(new Event('change', {bubbles:true})); return 1; })()`);
  if (!await set('input[name=bookName]', BOOK)) { console.error('书名筛选框未找到'); return { err: 2 }; }
  const clicked = await ev(`(() => { const d = ${DOC}; const b = [...d.querySelectorAll('form button, form a')].find(x => (x.innerText||'').replace(/\\s+/g,'').trim() === '提交'); if (!b) return 0; b.click(); return 1; })()`);
  if (!clicked) { console.error('提交按钮未找到'); return { err: 2 }; }
  let fuzzyHit = '';
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    const rows = await q(`(() => { const d = ${DOC}; return [...d.querySelectorAll('table tr')].slice(1).map(tr => { const td = [...tr.querySelectorAll('td')].map(c => (c.innerText||'').replace(/\\s+/g,' ').trim()); return { id: td[1], name: td[3], cat: td[4], gender: td[5], words: td[11], chapters: td[12] }; }).filter(x => x.id); })()`);
    if (rows.length && rows.some(r => r.name.includes(BOOK.slice(0, 4)))) {
      const exact = rows.filter(r => r.name === BOOK);
      if (exact.length) {
        if (exact.length > 1 || rows.length > 1) console.error(`候选 ${rows.length} 行（精确 ${exact.length}）：${bySim(rows).map(r => r.name).join(' / ').slice(0, 160)}`);
        return { book: exact[0], multi: rows.length };
      }
      fuzzyHit = bySim(rows).slice(0, 10).map(r => r.name).join(' / '); // 2026-10-16 作者令「修一下」：相似度排序+报满10行（原前3行误导）
    }
  }
  const anyRows = await q(`(() => { const d = ${DOC}; return [...d.querySelectorAll('table tr')].slice(1).map(tr => (tr.innerText||'').replace(/\\s+/g,' ').trim().slice(0,40)); })()`);
  if (fuzzyHit) console.error(`无精确名，模糊行不取，转下一账号；模糊候选: ${fuzzyHit}`);
  else console.error(`书库无「${BOOK}」（现有 ${anyRows.length} 行）`);
  return { none: true };
}

// ── 详情页：首个付费￥ ──
const firstPayChapter = async id => (API_MODE ? firstPayChapterApi(id) : firstPayChapterUi(id));
async function firstPayChapterUi(bookId) {
  await nav(`https://admin.wqxsw.com/admin/bookshort/book/info?bookId=${bookId}`);
  await sleep(4000);
  for (let page = 0; page < 20; page++) {
    const r = await q(`(() => {
      const rows = [...document.querySelectorAll('table tr')].slice(1).map(tr => {
        const td = [...tr.querySelectorAll('td')];
        return { idx: (td[2]?.innerText||'').replace(/[^0-9]/g,''), paid: (td[4]?.innerText||'').includes('￥') };
      }).filter(x => x.idx);
      const hit = rows.find(x => x.paid);
      const next = [...document.querySelectorAll('a,button')].find(x => (x.innerText||'').trim() === '下一页' && !x.closest('[disabled]') && !x.classList.contains('disabled'));
      return { n: rows.length, firstPaid: hit ? hit.idx : null, hasNext: !!next };
    })()`);
    if (r.err) { console.error('章表读取异常:', r.err); return { err: 2 }; }
    if (r.firstPaid) return { firstPaid: +r.firstPaid };
    if (!r.hasNext || !r.n) return { firstPaid: 0 };   // 全书免费
    await ev(`(() => { const b = [...document.querySelectorAll('a,button')].find(x => (x.innerText||'').trim() === '下一页'); if (b) b.click(); return 1; })()`);
    await sleep(2500);
  }
  console.error('章表翻页超限'); return { err: 2 };
}

// ── P2 写段（2026-10-17 作者令「p2」）：页面上下文 fetch 提交 ──
//   body=浏览器自己序列化表单（new FormData(form) → URLSearchParams），**不手拼载荷**——手拼=猜字段，违反禁编造纪律；
//   同一张 form、同一套浏览器「成功控件」规则（未勾 radio/禁用项天然不进 body）→ 字段集合与点「确定」完全同源。
//   成败判定不在本段：提交后主流程照旧走 findFG 回查（查不到→exit 2 停问），与 UI 路同一道闸。
//   DZ_DUMP_POST=1 只生成 body 不发（与抓包存档逐字段比对用，零写入）
async function submitApi() {
  DZ_WRITING = true;   // B2-4（2026-11-10）：UI 提交路同点置位（与主流程写段分发点同语义，只置位不复位）
  const dump = process.env.DZ_DUMP_POST === '1';
  // 2026-10-17 作者令（改2「硬性回查账号准确性」）：写入前再核一道账号身份——表单页自带 row[admin_id] 隐藏位
  //   （它就在 new FormData(f) 序列化里），故零额外导航成本；不符即 exit 2 绝不 POST（链落到别人账号=最坏结果）
  const wantAcct = String(slotOwner(CUR_ACCT) || '');
  const curAcct = String(await ev(`(() => { const f = document.querySelector('form#add-form') || document.querySelector('form'); const i = f && f.elements && f.elements['row[admin_id]']; return i ? String(i.value) : ''; })()`));
  if (!wantAcct || curAcct !== wantAcct) { console.error(`写入前归属回查失败：表单 admin_id=${curAcct || '(无)'}，期望 ${wantAcct}（槽位 ${CUR_ACCT}）→ 停下问用户，不提交`); process.exit(2); }
  console.error(`写入前归属回查通过：admin_id=${curAcct}（槽位 ${CUR_ACCT}）`);
  const expr = `(async () => {
    const f = document.querySelector('form#add-form') || document.querySelector('form');
    if (!f) return JSON.stringify({ err: 'no-form' });
    const entries = [...new FormData(f).entries()];
    const body = new URLSearchParams(entries).toString();
    ` + (dump
      ? `return JSON.stringify({ dump: true, fieldCount: entries.length, body });`
      : `let resp; try { resp = await fetch(f.getAttribute('action') || location.href, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body }); } catch (e) { return JSON.stringify({ err: String(e) }); }
    const t = await resp.text();
    return JSON.stringify({ status: resp.status, redirected: resp.redirected, len: t.length, head: t.slice(0, 160) });`) + `
  })()`;
  let o; try { o = JSON.parse(String(await ev(expr))); } catch (e) { o = { err: 'parse:' + String(e).slice(0, 120) }; }
  if (dump) { console.error(`【DUMP】body 字段数=${o.fieldCount}`); console.error(o.body); process.exit(0); }
  if (o.err) { console.error('提交异常，停下问用户: ' + JSON.stringify(o)); process.exit(2); }
  console.error(`API 提交: status=${o.status} redirected=${o.redirected} len=${o.len} head=${o.head}`);
  return { api: true, status: o.status };
}

// ── P2 写段·纯 API 路（2026-10-19 作者令「我授权 干」+「接入」）──────────────────
//   零 DOM 零点击：① GET 建链页 HTML → 正则提取 row[admin_id] 做归属硬闸（不符 exit 2 绝不 POST）
//                 ② POST 同 URL，body=36 字段模板
//   body 来源（**非猜**）：本跑手 DZ_DUMP_POST=1 实测产物（浏览器 new FormData 同源序列化），
//     2026-10-19 与纯 API 构造逐字节 diff=true 实证；抓包契约 47 字段里 11 个为未勾选的 media_source radio
//     等「非成功控件」，同源序列化本就排除 → 36 字段即真实提交全集
//   36 字段中仅 3 个随书变化：row[book_id] / row[name] / row[referral_goods_batch_id]（标号1/2 换模板）
//   逃生开关：DZ_WRITE_UI=1 → 回旧 submitApi（DOM 填表+浏览器序列化），零改动保留
//   成败判定不在本段：提交后主流程照旧走 findFG 回查（查不到→exit 2 停问），与 UI 路同一道闸
async function submitPureApi(bookId, mark) {
  if (VERIFIED_SLOTS && !slotTicket) await readDzOwner(ev, { expectedId: slotOwner(CUR_ACCT), bookId });
  if (!CHARGE_KANDIAN) { console.error(`STOP: 自定义短剧收费配置看点值未覆盖 E段「${edan()}」（作者表只有 抖超超小[NB]=100/抖大=400/抖小=200）→ 停问作者，禁猜值不提交`); process.exit(4); }
  const addUrl = `https://admin.wqxsw.com/admin/referral/referral/add?book_id=${bookId}&chapter_id=1`;
  // ① 归属硬闸（纯 HTTP 实现，不再依赖 DOM 隐藏位——与 verifyOwner 同判据、同 config 真源）
  //   2026-10-24 修（batch-20261024-1919 B 批 10 本 exit2 实证「建链页 GET 异常 Failed to fetch」）：
  //   根因=按需冷启端口（一类B 9290/9291 START url=about:blank）页停空白页，页内 fetch 跨源必炸；
  //   现改 **node 直跑优先**（dzLoadAuth 缓存 cookie 纯 HTTP，与 preflightNode 同判据同请求头——建链页须裸导航头，
  //   带 X-Requested-With 会拿到无表单变体页），缓存缺失/失败才回落页内 fetch（回落前先 nav 到建链页同源，零回归）。
  const wantAcct = String(slotOwner(CUR_ACCT) || '');
  if (!wantAcct) { console.error(`[${CUR_ACCT}] config 缺 adminId，无法校验归属，停下问用户`); process.exit(2); }
  let curAdmin = '';
  let nodeCh = false;   // GET 走了 node 通道 → POST 同通道（防 cookie 与页内会话不是同一登录态）
  const UA537 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const nzCookie = (VERIFIED_SLOTS || SINGLE_PORT || SLOT_PROBE) ? null : dzLoadAuth();   // 单口双号/探针档仍恒走页内（cookie 缓存按端口分、可能不是本槽登录态）
  if (slotTicket) {
    const response = await dzRequest(slotTicket,addUrl);
    curAdmin = extractDzOwner(await response.text());
    if (!curAdmin || curAdmin !== wantAcct) throw Error('dz-owner-mismatch');
  } else if (nzCookie) {
    try {
      const r = await dzNetRetry(() => fetch(addUrl, { headers: { Cookie: nzCookie, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'User-Agent': UA537 }, redirect: 'manual', signal: AbortSignal.timeout(20000) }), '[纯API] 建链页 GET');
      if (r.status === 200) {
        const html = await r.text();
        const m = html.match(/name="row\[admin_id\]"[^>]*value="(\d+)"/) || html.match(/value="(\d+)"[^>]*name="row\[admin_id\]"/);
        if (m) { curAdmin = m[1]; nodeCh = true; console.error('[纯API] 建链页 GET node 直跑命中缓存 cookie（免浏览器）'); }
      } else console.error(`[纯API] node 建链页 GET 非 200（${r.status}）→ 回落页内 fetch`);
    } catch (e) { console.error('[纯API] node 建链页 GET 异常 → 回落页内 fetch: ' + String(e && e.message || e)); }
  }
  if (!curAdmin) {
    try {
      if (!ws) await connect(DZ_CUR_PORT);   // B3-2 惰性补挂（API 主路零预挂档下，页内兜底才连；UI/单口/探针档本就前置 connect，此处为 no-op）
      // 页内兜底前置导航（2026-10-24 修）：冷启端口 about:blank 页内 fetch 跨源必炸 → 先 nav 到建链页同源再 fetch
      try { await nav(addUrl); await sleep(1500); } catch (e) { console.error('[纯API] 页内导航异常（仍尝试页内 fetch）: ' + String(e && e.message || e)); }
      const raw = String(await ev(`(async () => { const r = await fetch(${JSON.stringify(addUrl)}, { credentials: 'include' }); const t = await r.text(); return JSON.stringify({ status: r.status, html: t }); })()`));
      const o = JSON.parse(raw);
      if (o.status !== 200) { console.error(`建链页 GET ${o.status} → 停下问用户`); process.exit(2); }
      const m = String(o.html).match(/name="row\[admin_id\]"[^>]*value="(\d+)"/) || String(o.html).match(/value="(\d+)"[^>]*name="row\[admin_id\]"/);
      curAdmin = m ? m[1] : '';
    } catch (e) { console.error('建链页 GET 异常: ' + String(e).slice(0, 160)); process.exit(2); }
  }
  if (!curAdmin || curAdmin !== wantAcct) {
    console.error(`[纯API] 写入前归属回查失败：建链页 admin_id=${curAdmin || '(未提取到)'}，config 期望 ${wantAcct}（槽位 ${CUR_ACCT}）→ 停下问用户，不提交`);
    process.exit(2);
  }
  console.error(`[纯API] 归属回查通过：admin_id=${curAdmin}（槽位 ${CUR_ACCT}）`);
  // ② body 构造（模板=dump 实测原值逐字沿用；仅替换随书字段）
  const F = {
    'row[admin_id]': curAdmin, 'row[book_id]': String(bookId), 'row[chapter_id]': '1', 'row[chapter_name]': '1',
    'row[name]': NAME, 'row[create_num]': '1', 'row[media_source]': 'dy',
    // 自定义短剧收费配置=**启用**（2026-11-04 作者令；起始章节 0、按章收费、看点值随 E 段，见文件头 CHARGE_KANDIAN）
    'extend[guide_chapter]': '', 'extend[charge_switch]': '1', 'extend[chapter_charge_start]': '0', 'extend[consume_type]': '1',
    'extend[chapter_kandian]': CHARGE_KANDIAN, 'extend[words_price]': CHARGE_KANDIAN, 'row[token]': '',
    'extend[xt_benefit]': '', 'extend[jx_benefit]': '', 'extend[vivo_ad_id]': '', 'extend[vivo_ad_source]': '', 'extend[vivo_access_token]': '',
    'extend[oppo_ad_id]': '', 'extend[oppo_api_id]': '', 'extend[oppo_api_key]': '', 'extend[youkuAppKey]': '', 'extend[youkuToken]': '',
    'extend[huaweiSecretKey]': '', 'extend[wifiClientId]': '', 'extend[wifiSecretKey]': '', 'extend[appKey360]': '', 'extend[secret360]': '',
    'extend[jzqs]': '', 'extend[sph_id]': '', 'extend[sp_id]': '',
    'row[callbacktype]': '1', 'row[callback_config_id]': CB_ID, 'row[recharge-template-type]': '1', 'row[referral_goods_batch_id]': TPL[mark],
  };
  const body = new URLSearchParams(Object.entries(F)).toString();
  console.error(`[纯API] body 字段数=${Object.keys(F).length} 渠道=${NAME} 回传=${CB_ID} 模板=${TPL[mark]}(标号${mark}) 收费配置=启用/起始0/看点${CHARGE_KANDIAN}`);
  if (process.env.DZ_DUMP_POST === '1') { console.error(`【DUMP】body 字段数=${Object.keys(F).length}`); console.error(body); process.exit(0); }
  if (NO_SUBMIT) { console.error('【冒烟】DZ_NO_SUBMIT=1，未提交'); return { dry: true, pure: true }; }
  // ③ POST（写）——2026-10-24 修：跟随 GET 同通道（nodeCh=node 直跑，cookie+XHR 头与页内提交逐字段一致；失败回落页内）
  let sub = null;
  if (slotTicket) {
    const response = await dzRequest(slotTicket,addUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},body});
    const text = await response.text();
    sub = {status:response.status,len:text.length,body:text};
  } else if (nodeCh && nzCookie) {
    try {
      const r = await fetch(addUrl, { method: 'POST', redirect: 'follow', headers: { Cookie: nzCookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': UA537, Accept: '*/*' }, body, signal: AbortSignal.timeout(30000) });
      const t = await r.text();
      sub = { status: r.status, len: t.length, body: t };
      console.error(`[纯API] POST node 直跑 status=${r.status} len=${t.length}`);
    } catch (e) { console.error('[纯API] node POST 异常 → 回落页内 fetch: ' + String(e && e.message || e)); sub = null; }
  }
  if (!sub) {
    try {
      if (!ws) await connect(DZ_CUR_PORT);   // B3-2 惰性补挂（node POST 失败回落页内提交时才连）
      sub = JSON.parse(String(await ev(`(async () => { try { const r = await fetch(${JSON.stringify(addUrl)}, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: ${JSON.stringify(body)} }); const t = await r.text(); return JSON.stringify({ status: r.status, len: t.length, body: t }); } catch (e) { return JSON.stringify({ err: String(e) }); } })()`)));
    } catch (e) { console.error('纯API 提交异常: ' + String(e).slice(0, 160)); process.exit(2); }
    if (sub.err) { console.error('纯API 提交异常，停下问用户: ' + JSON.stringify(sub)); process.exit(2); }
  }
  // 2026-10-20「筛极致」修①（作者裁决：链已存在却报找不到 → 4 本 exit2 假阴性）：响应不再只截 head 160——
  //   POST 回包 data 里带新链 id，直接取出来传给 findFG 按**主键**精确回查，绕开「列表排序失效+窗口 20 行」的假阴性
  let respBody = null, respId = '';
  try { respBody = JSON.parse(String(sub.body || '')); } catch { respBody = null; } // 非 JSON（如 302 跳转页）→ respBody 保持 null，走下方文案区分
  const rd = respBody && typeof respBody.data === 'object' && respBody.data ? respBody.data : null;
  const rmsg = respBody && respBody.msg != null && String(respBody.msg).trim() !== '' ? String(respBody.msg).trim() : '';
  if (rd) {
    respId = String(rd.id ?? rd.referral_id ?? rd.link_id ?? rd.spread_id ?? '');
    console.error(`[纯API] POST status=${sub.status} len=${sub.len} head=${String(sub.body || '').slice(0, 160)} data键=${Object.keys(rd).join(',')}${respId ? ` 新链id=${respId}` : '（data 无 id 类字段）'}`);
  } else if (respBody && rmsg) {
    // 2026-11-03 batch-20261103-120031-f43d-b RCA 根治：回包是 JSON、data 空、msg 非空 = **平台明确拒绝**（实证 b08：
    //   {"code":0,"msg":"书籍线上状态异常","data":"","url":"","wait":3}）——原先落 else 被写成「响应非 JSON」，
    //   既误导（data 空≠非 JSON）又掩盖平台原文 → 一律 STOP 打原文 + exit 10 停问，绝不静默回查、绝不重试 POST（POST 零重试铁律）
    console.error(`[纯API] POST status=${sub.status} len=${sub.len} head=${String(sub.body || '').slice(0, 160)}`);
    console.error(`STOP: 点众平台拒绝：${rmsg}（code=${respBody.code ?? '无'}, wait=${respBody.wait ?? '无'}）`);
    console.error('  处置：平台侧拒绝建链（回包 data 空且 msg 非空，非「响应非 JSON」）→ 停问作者；禁重试 POST、禁换路子硬救');
    process.exit(10);
  } else if (respBody) {
    console.error(`[纯API] POST status=${sub.status} len=${sub.len} head=${String(sub.body || '').slice(0, 160)}（回包为 JSON 但 data 空且 msg 也空，取不到新链 id → 回名称回查）`);
  } else {
    console.error(`[纯API] POST status=${sub.status} len=${sub.len} head=${String(sub.body || '').slice(0, 160)}（响应非 JSON（如 302 跳转页），取不到新链 id → 回名称回查）`);
  }
  return { api: true, pure: true, status: sub.status, respId };
}

// ── 表单填口径 + 确定 ──
async function fillAndSubmit(bookId, mark, book) {
  if (!CHARGE_KANDIAN) { console.error(`STOP: 自定义短剧收费配置看点值未覆盖 E段「${edan()}」（作者表只有 抖超超小[NB]=100/抖大=400/抖小=200）→ 停问作者，禁猜值不提交`); process.exit(4); }
  await nav(`https://admin.wqxsw.com/admin/referral/referral/add?book_id=${bookId}&chapter_id=1`);
  await sleep(3500);
  const setInput = (name, val) => ev(`(() => { const i = document.querySelector('input[name=${JSON.stringify(name)}]'); if (!i) return 0; const p = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); p.set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input', {bubbles:true})); i.dispatchEvent(new Event('change', {bubbles:true})); return 1; })()`);
  const steps = [];
  steps.push(['渠道名称', await setInput('row[name]', NAME)]);
  steps.push(['抖音', await ev(`(() => { const r = document.querySelector('#media_source_dy'); if (!r) return 0; r.click(); return 1; })()`)]);
  // 自定义短剧收费配置=启用（2026-11-04 作者令）：起始章节0/按章收费(缺省即1)/单章看点与千字看点同值随 E 段
  steps.push(['收费启用', await ev(`(() => { const r = document.querySelector('input[name="extend[charge_switch]"][value="1"]'); if (!r) return 0; r.click(); return 1; })()`)]);
  steps.push(['收费起始章节', await setInput('extend[chapter_charge_start]', '0')]);
  steps.push(['单章看点', await setInput('extend[chapter_kandian]', CHARGE_KANDIAN)]);
  steps.push(['消费看点/千字', await setInput('extend[words_price]', CHARGE_KANDIAN)]);
  steps.push(['自定义回传', await ev(`(() => { const r = document.querySelector('input[name="row[callbacktype]"][value="1"]'); if (!r) return 0; r.click(); return 1; })()`)]);
  steps.push(['回传规则id', await setInput('row[callback_config_id]', CB_ID)]);
  steps.push(['自定义充值模板', await ev(`(() => { const r = document.querySelector('input[name="row[recharge-template-type]"][value="1"]'); if (!r) return 0; r.click(); return 1; })()`)]);
  steps.push(['充值模板id', await setInput('row[referral_goods_batch_id]', TPL[mark])]);
  console.error('填表:', JSON.stringify(steps));
  if (steps.some(s => !s[1])) { console.error('有字段未填上，停下问'); process.exit(2); }
  // 全字段回读
  const rb = await q(`(() => {
    const gv = n => { const i = document.querySelector('input[name="'+n+'"]'); return i ? String(i.value) : '(无)'; };
    const radio = n => { const r = document.querySelector('input[name="'+n+'"]:checked'); return r ? String(r.value) : '(无)'; };
    const chk = sel => { const r = document.querySelector(sel); return r ? r.checked : null; };
    return { 渠道名称: gv('row[name]'), 创建数: gv('row[create_num]'), 抖音: chk('#media_source_dy'),
      关注章节: gv('extend[guide_chapter]'), 收费开关: radio('extend[charge_switch]'),
      收费起始: gv('extend[chapter_charge_start]'), 单章看点: gv('extend[chapter_kandian]'), 千字看点: gv('extend[words_price]'),
      回传类型: radio('row[callbacktype]'), 回传规则: gv('row[callback_config_id]'),
      模板类型: radio('row[recharge-template-type]'), 模板id: gv('row[referral_goods_batch_id]') };
  })()`);
  console.error('回读:', JSON.stringify(rb));
  const ok = rb.渠道名称 === NAME && rb.抖音 === true && rb.回传规则 === CB_ID && rb.模板id === TPL[mark]
    && rb.回传类型 === '1' && rb.模板类型 === '1'
    && rb.收费开关 === '1' && rb.收费起始 === '0' && rb.单章看点 === CHARGE_KANDIAN && rb.千字看点 === CHARGE_KANDIAN;   // 2026-11-04 收费配置=启用+分段看点（原 ==='0' 关闭态作废）
  if (!ok) { console.error('回读不符，停下问'); process.exit(4); }
  if (NO_SUBMIT) { console.error('【冒烟】DZ_NO_SUBMIT=1，未提交'); return { dry: true, rb }; }
  if (API_MODE) { console.error('【P2】API 路提交（DZ_API=1）'); const r = await submitApi(); return { rb, ...r }; }
  const clicked = await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText||'').replace(/\\s+/g,'').trim() === '确定'); if (!b) return 0; b.click(); return 1; })()`);
  if (!clicked) { console.error('确定按钮未找到'); process.exit(2); }
  console.error('已点确定，等待提交...');
  await sleep(6000);
  return { rb };
}

// ── 推广列表回查 FG ──
// P1 分发器（2026-10-17）：DZ_API=1 → API 主路；缺省 → UI 保底。三处调用（FG_ONLY/查重/建链后回查）统一走这里
const findFG = async (channel, expectId, attempts) => (API_MODE ? findFgApi(channel, expectId, attempts) : findFgUi(channel));   // 2026-11-05 提速：透传 attempts（仅 API 路生效，UI 保底路零改动）
async function findFgUi(channel) {
  await nav('https://admin.wqxsw.com/admin/referral/referral/bookshort_index');
  await sleep(3000);
  const set = async (sel, val) => ev(`(() => { const d = ${DOC}; const i = d.querySelector(${JSON.stringify(sel)}); if (!i) return 0; const p = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); p.set.call(i, ${JSON.stringify(val)}); i.dispatchEvent(new Event('input', {bubbles:true})); i.dispatchEvent(new Event('change', {bubbles:true})); return 1; })()`);
  for (let att = 1; att <= 3; att++) {
    await set('input[name=name]', channel);
    await ev(`(() => { const d = ${DOC}; const b = [...d.querySelectorAll('form button, form a')].find(x => (x.innerText||'').replace(/\\s+/g,'').trim() === '提交'); if (b) b.click(); return 1; })()`);
    for (let i = 0; i < 10; i++) {
      await sleep(1500);
      // 2026-10-16 改按表头名找列（B 列表多「启动页面/启动参数」两列、A 有「新短链」，写死索引会错位）：
      //   表头解析失败退回旧 A 侧索引 td[1]/td[2]
      const pack = await q(`(() => { const d = ${DOC};
        const trs = [...d.querySelectorAll('table tr')];
        const htr = trs.find(tr => tr.querySelectorAll('th').length > 3);
        const H = htr ? [...htr.querySelectorAll('th')].map(c => (c.innerText||'').replace(/\\s+/g,' ').trim()) : [];
        const PFX = ${JSON.stringify(EDAN_HOLDER)};
        return { H, rows: trs.slice(1).map(tr => { const td = [...tr.querySelectorAll('td')].map(c => (c.innerText||'').replace(/\\s+/g,' ').trim());
          const pick = n => { const k = H.indexOf(n); return k >= 0 ? (td[k] || '') : ''; };
          const byName = pick('推广ID');
          return { fg: byName || td[1], link: pick('推广链接') || td[2],
            launchPage: pick('启动页面'), launchParams: pick('启动参数'),
            rule: pick('回传规则'), tplType: pick('充值模板类型'), tpl: pick('充值模板'),
            channel: td.find(x => x.startsWith(PFX)) || '', create: td.find(x => /^\\d{4}-\\d{2}-\\d{2}/.test(x)) || '' }; }).filter(x => x.fg) };
      })()`);
      const rows = pack.rows;
      if (i === 0 && pack.H.length) console.error(`列表表头(${pack.H.length}列): ${pack.H.slice(0, 16).join('/')}`);
      const hit = rows.find(r => r.channel === channel);
      if (hit) return hit;
      if (rows.length && i > 4) break;
    }
  }
  return null;
}

// ── 登录只刷档（2026-11-16 作者令①：jz1「一键刷新缓存」执行体之一；零业务写入）──────────
// DZ_LOGIN_ONLY=1 → 逐槽 ensureLogin（登录判定+掉登自动填登）全过后吐契约 exit 0，不搜书不建链；
// 任一槽填登失败 → 落登录态死 exit 3（detail 带槽位与 stderr 尾），由 l1-login 判 needHuman 拉有头。
if (process.env.DZ_LOGIN_ONLY === '1') {
  if (VERIFIED_SLOTS) throw new Error('dz-verified-session-login-forbidden');
  const slots = DZ_PORT ? [DZ_PORT] : [...new Set(Object.values(CFG.accounts || {}).map(a => a && a.port).filter(Boolean))];
  if (!slots.length) envReadyFail(`点众登录档端口配置缺失：${dzCfgName()} 的 accounts 无有效 port 且未给 DZ_PORT——环境问题非账号问题（禁静默 exit 0 假绿）`);
  const dead = [], errs = [];
  for (const p of slots) {
    const acctOf = Object.entries(CFG.accounts || {}).find(([, a]) => a && a.port === p);
    const acct = acctOf ? acctOf[0] : 'A';
    try {
      await ensureLogin(p, acct);
      console.error(`[login-only] 槽 ${p}(${acct}) 登录态 OK`);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/登录失败|登录框未找到|仍停登录页|落登录页/.test(msg)) dead.push(`口${p}(${acct}): ${msg.slice(0, 140)}`);
      else errs.push(`口${p} exit-异常: ${msg.slice(0, 160)}`);
    }
  }
  if (dead.length) {
    console.error(`[login-only] 登录态死槽位: ${dead.join('；')}`);
    process.stdout.write(JSON.stringify({ ok: true, detail: `点众自动填登未全过：${dead.join('；')}`, ports: slots }) + '\n', () => process.exit(3));
    setTimeout(() => process.exit(3), 1000);
  } else if (errs.length) {
    console.error(`[login-only] 异常: ${errs.join('；')}`);
    process.stdout.write(JSON.stringify({ ok: false, detail: `点众登录刷异常：${errs.join('；')}` }) + '\n', () => process.exit(2));
    setTimeout(() => process.exit(2), 1000);
  } else {
    process.stdout.write(JSON.stringify({ ok: true, detail: `点众 ${slots.join('/')} 登录态 OK（逐槽 ensureLogin 续期）` }) + '\n', () => process.exit(0));
    setTimeout(() => process.exit(0), 1000);
  }
} // 三分支各自 exit（write 回调 + setTimeout 同码兜底），绝不落后续主流程

// ── 主流程 ──
// 2026-10-19 引擎号分配已删（作者令废弃）：原在此 allocEngine 每书 3 号 + 号不够 exit 6 索号
// ── 成功出口助手（2026-10-30 batch-20261030-1545 RCA 根治）──────────────────────────
// 原竞态实锤：`process.stdout.write('', () => process.exit(0))` 的 exit 回调是**异步**的（须等事件循环回下一轮），
// 而出口块之后的覆盖判定是**同步**代码 → 末行 `process.exit(5)` 恒**先于**回调执行 → 任一槽已建链成功也 exit5 假阴性
//   （本批 t01/t02/t03：stderr 同时出现「完成槽位: 2584(A)→FG655032895（共 1 条）」与「双账号均无此书」，exitCode=5；
//    病灶=2026-10-30 早前修「stdout 截断」时把同步 exit(0) 换成 write+回调，回归出同步尾巴抢跑）。
// 根治：①统一走本助手（排空 stdout 再退 + 1s 兜底同码退出防回调不触发挂死）；②出口改 if/else-if/else 互斥三分支，
//   凡 results 非空（任一槽已建链）或探针档绝不落入「均无此书」覆盖判定。
const exitFlush = (code) => {
  let done = false;
  const go = () => { if (!done) { done = true; process.exit(code); } };
  process.stdout.write('', go);
  setTimeout(go, 1000);            // 兜底：正常=write 回调先触发零感知；万一不触发也 1s 内同码退出，不挂死
};
const order = ONLY ? [ONLY] : ['A', 'B'];
const slotProbe = [];
// 2026-10-17 作者令（防线1）：覆盖清单——每查过一个账号/槽位就记一条，末尾结论必须带覆盖数，
//   禁止拿单点观察下全称结论（当天教训：手动只查 9228 就断言"A 库无此书"，实际 9229 有货）
const cover = [];
const results = [];                       // 2026-10-16 作者令双槽循环收集（已推翻）→ 2026-11-03 作者令出链即停：缺省单链·中短槽优先，见文首
let oceanDone = false; // 二阶段按书跑一次（同库同书，重复入库无意义）；四阶段每槽各存一条策略（作者令「各建一条」）；三阶段 2026-10-19 已删（模板替代）
console.error('[stage] start');
for (const acct of order) {
  const _tSlot = Date.now();
  const slotT = () => console.error(`[计时] 槽${acct} 合计 ${((Date.now() - _tSlot) / 1000).toFixed(1)}s`);
  CUR_ACCT = acct;
  const a = VERIFIED_SLOTS ? (CFG.accounts[acct] || {}) : CFG.accounts[acct];
  if (!VERIFIED_SLOTS && (!a || !a.user)) { console.error(`账号 ${acct} 未配置，跳过`); continue; }
  console.error(`── 账号 ${acct}（端口 ${slotPort(acct)}）──`);
  console.error('[stage] login');
  const _port = slotPort(acct);
  // B3-1（2026-11-10 惰性 ws 低风险档）：仅 API 主路可用档（API_MODE && !SINGLE_PORT && !SLOT_PROBE && 非 DZ_WRITE_UI 逃生）
  //   把 DZ_CUR_PORT 提前落定（dzAuthFile 只依赖它 → preflightNode 能按端口取缓存），connect() 从循环头移入下方回落分支
  //   → preflight 通过（常态=网络通）则**全程零 ws 预挂**，同口并发进程不再挤占共用页 renderer。
  //   UI 保底路 / DZ_WRITE_UI=1 / SINGLE_PORT / SLOT_PROBE 维持原样先 connect（零回归）。
  DZ_CUR_PORT = _port;
  let slot;
  if (detachedSlots) {
    slotTicket = loadAutomaticTicket(process.cwd(),process.env['DZ_TICKET_'+acct],'点众',acc(),slotOwner(acct));
    await verifyAutomaticTicket(slotTicket,DZ_CONTEXT.entry.plats.点众.slots[acct].account);
    slot = {skip:'verified-ticket',adminId:slotOwner(acct)};
  } else if (VERIFIED_SLOTS) {
    await connect(_port);
    await readDzOwner(ev, { expectedId: slotOwner(acct) });
    slot = { skip: 'verified-session', adminId: slotOwner(acct) };
  } else {
  const _lazyWs = API_MODE && !SINGLE_PORT && !SLOT_PROBE && process.env.DZ_WRITE_UI !== '1';
  DZ_CUR_PORT = _port;
  // B1-5（2026-11-10 RCA 第 2 轮）：网络可达性快探——补在一切「决定回落页内/CDP 通道」的早退点之前：
  //   dzLoadAuth 超龄/缺文件、preflightNode `!cookie` 与 `!API_MODE||SINGLE_PORT||SLOT_PROBE` 分支、
  //   apiGet/submitPureApi/reverseNameById 的缓存缺失回落，全在本行之后 → 不可达时这些路径一个都不会被执行。
  //   置于 B2 就绪闸之前：网络死=本跑必死，先 ≤11s 快停，省掉 renderer 探测/自愈耗时（S8 验收③ ≤30s 的前提）。
  await dzNetGate('开跑快探');
  // ── B2-2 开跑前就绪闸（对照 cl-run4.mjs:236-268 同构：探活 → diagCdp+machineSnapshot 证据 → heal 锁 → 硬重启 → 重探）──
  {
    const listT = async () => {
      try { const l = await (await fetch(`http://127.0.0.1:${_port}/json/list`, { signal: AbortSignal.timeout(8000) })).json(); return (Array.isArray(l) ? l : []).filter(x => x && x.type === 'page').slice(-1)[0] || null; }
      catch { return 'unreachable'; }
    };
    let _t = await listT();
    if (_t === 'unreachable') { console.error(`[heal-gate] ${_port} 口不可达（/json/list 探测失败）｜${machineSnapshot()}`); process.exit(2); }
    if (!_t) { console.error(`[heal-gate] ${_port} 无页面，先复活实例｜${machineSnapshot()}`); process.exit(2); }
    if (await probeRenderer(_port, { ms: 8000, target: _t })) console.error(`[heal-gate] ${_port} renderer OK`);
    else {
      console.error(`[heal-gate] ${_port} renderer 无响应（僵）：${await diagCdp(_port, { ms: 8000, target: _t })}｜${machineSnapshot()}`);
      if (!(await healLockAcquire(_port))) { console.error(`[heal-gate] ${_port} heal 锁 60s 未得 → exit 2 呈报｜${machineSnapshot()}`); process.exit(2); }
      try {
        const _t2 = await listT();   // 复探（可能他进程刚自愈完）
        if (_t2 && _t2 !== 'unreachable' && await probeRenderer(_port, { ms: 8000, target: _t2 })) console.error(`[heal-gate] ${_port} 复探已活（他进程已自愈）→ 继续`);
        else {
          const h = await hardRestartPort(_port);   // CHROME_AGENT 下自拒 = 保持 exit 2 呈报（cdp-heal 边界2）
          console.error(`[heal-gate] ${_port} 自愈硬重启：${h.ok ? h.msg : '自拒/未过——' + h.msg}`);
          let _alive = false;
          if (h.ok) {
            const _dl = Date.now() + 20000;
            while (Date.now() < _dl) {
              await sleep(1000);
              const _t3 = await listT();
              if (_t3 && _t3 !== 'unreachable' && await probeRenderer(_port, { ms: 8000, target: _t3 })) { _alive = true; break; }
            }
          }
          if (!_alive) { console.error(`[heal-gate] ${_port} 重拉后仍僵（或自拒）→ exit 2 呈报｜${machineSnapshot()}`); process.exit(2); }
          console.error(`[heal-gate] ${_port} 自愈后 renderer OK`);
        }
      } finally { healLockRelease(_port); }
    }
  }
  if (!_lazyWs) await connect(_port);   // UI/逃生/单口/探针档维持原样前置 connect（零回归）

  if (await preflightNode(acct)) {
    slot = { skip: 'node-preflight' };   // 2026-10-24「开锁」：登录+归属已纯 HTTP 核验 → 免 ensureLogin/verifyOwner 两次共用页导航（并行同端口零互踩）
  } else {
    if (_lazyWs) await connect(_port);   // B3-1：回落分支内才挂 ws（preflight 通过 = 全程零 ws 预挂）
    // 2026-11-09 多路并行·回落锁：CDP 两闸（导航+DOM）只准一个进程占用该口页面
    const _plk = `dz-${slotPort(acct)}`;
    if (!(await acquirePageLock(_plk))) { console.error('[dz] CDP 两闸互斥锁等待超时 → 停下问作者（禁硬闯共用页）'); process.exit(2); }
    try {
    await ensureLogin(slotPort(acct), acct);
    slot = await ensureSlotAccount(acct);   // 单口双号：检测+必要时 ▶切换（多端口=skip 零扰动）
    console.error(`[槽位] ${acct}(${SLOT_DIGITS[acct] || '?'}${SLOT_NICK[acct] ? '｜' + SLOT_NICK[acct] : ''}): ${JSON.stringify(slot)}`);
    // 2026-10-17 作者令（改2「硬性回查账号准确性」）：归属校验升级为**无条件硬闸**（含 SLOT_PROBE 探针档，
    //   原先探针档 continue 在前会跳过校验）——挂在槽位就绪后、任何业务动作之前；不符即 exit 2
    await verifyOwner(acct);
    } finally { releasePageLock(_plk); }
  }
  }
  console.error(`[计时] 槽${acct} 登录/归属闸 ${((Date.now() - _tSlot) / 1000).toFixed(1)}s`);
  if (SLOT_PROBE) { slotProbe.push({ acct, ...slot }); continue; }
  if (slot.err) { cover.push({ acct, port: slotPort(acct), slot: SLOT_DIGITS[acct], 查了: false, err: slot.err }); console.error('切换账号失败，停下问用户: ' + JSON.stringify(slot)); process.exit(2); }
  cover.push({ acct, port: slotPort(acct), slot: SLOT_DIGITS[acct], 查了: true });
  // 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：BOOK 空 → 按 DZ_BOOK_ID 反查书名（本槽内容库/渠道列表找精确行）；
  //   反查不到 → 本槽记「无此书」换下一槽再试（两槽都无 → 落「双账号均无此书」exit 5 出口），禁拿 ID 当书名编造
  if (!BOOK && process.env.DZ_BOOK_ID) {
    const _tRv = Date.now();
    const rn = await reverseNameById(process.env.DZ_BOOK_ID);
    console.error(`[计时] 槽${acct} ID反查书名 ${((Date.now() - _tRv) / 1000).toFixed(1)}s`);
    if (!rn) {
      console.error(`[${acct}] DZ_BOOK_ID=${process.env.DZ_BOOK_ID} 反查不到书名（内容库/渠道列表均无精确行）→ 换下一槽再试`);
      const c0 = cover.find(x => x.acct === acct); if (c0) c0.无此书 = true;
      continue;
    }
    BOOK = rn; NAME = chanName(BOOK);
    console.error(`[ID反查] DZ_BOOK_ID=${process.env.DZ_BOOK_ID} → 《${BOOK}》（渠道名=${NAME}）`);
  }
  // 2026-10-17 作者裁决：回传/充值按**槽位**分档（B 两槽各一套；A 两槽共用微大口径）
  // 2026-10-21 一类档防呆闸（作者令「一类未就绪 → exit 4 停问，绝不静默回落二类」）：
  //   一类 B 是新账号，回传/充值/模板名与二类 B 全不同；T1B_PARAMS 未回填时**禁止**拿二类 ID 建链。
  if (isB() && isT1()) {
    const miss = [];
    if (!CB_OF[acct]) miss.push('回传配置ID');
    if (!(TPL_OF[acct] && TPL_OF[acct][1] && TPL_OF[acct][2])) miss.push('充值/支付模板ID(标号1+2)');
    if (!TPL_NAME || !TPL_NAME[acct]) miss.push('模板展示名');
    if (miss.length) {
      console.error(`[一类B点众] 槽位 ${acct}（端口 ${CFG.accounts[acct]?.port || '?'}）参数未就绪，缺：${miss.join('、')} → exit 4 停问作者`);
      console.error('  处置：9290/9291 手动首登后跑只读审计取 ID，回填 dz-run1.mjs 的 T1B_PARAMS；不回填不放行，禁回落二类');
      process.exit(4);
    }
  }
  // 2026-10-24 两链拆分：NB 链（L1_CHAIN=nb）充值换 NB 模板·2026-11-03=抖汐-xzl 18584087(中短1355)/18584101(超短1347)（真源 account.L1_NB_TPL）；回传 nb 已单列=与常规同值(448183/448197)
  const NB_TPL = process.env.L1_CHAIN === 'nb' ? l1NbTplOf('点众', acc(), acct) : null;
  if (process.env.L1_CHAIN === 'nb' && !NB_TPL) { console.error('STOP: 点众 NB 链充值模板未回填（account.L1_NB_TPL.点众）→ 停问作者，禁回落常规充值'); process.exit(4); }
  // ⛔ 2026-11-10 根治（作者令「123都做」）：原 `CB_ID = CB_OF[acct]` 不分链，而 CB_OF 由 L145 用 'std' 写入
  //   → NB 链实提交回传=std 的 450930/450929（DZ_NO_SUBMIT 零写入探针实锤），而 handoff 标签按 _ch 取 nb 名
  //   → **标签显示正确值、平台收到 std ID**（比七猫更隐蔽）。充值侧已有 NB_TPL 分支，回传照抄同款。
  //   nb 节点缺失 → l1Callback 自动继承 std（l1CallbackRaw 口径），行为同旧零回归。
  const NB_CB = process.env.L1_CHAIN === 'nb' ? (l1Callback('点众', acc(), 'nb', acct) || {}).id : null;
  CB_ID = NB_CB || CB_OF[acct]; TPL = NB_TPL || TPL_OF[acct]; CUR_ACCT = acct;
  console.error(`[${acct}] 参数档: 回传=${CB_ID} 充值=${TPL[1]}(标号1)/${TPL[2]}(标号2)`);
  if (process.env.DZ_FG_ONLY === '1') {          // 只回查 FG（验证/补查，不写）
    const fg = await findFG(NAME);
    if (!fg) { console.error(`[${acct}] 槽位 ${SLOT_DIGITS[acct]} 列表无「${NAME}」`); continue; }
    results.push({ acct, slot: SLOT_DIGITS[acct], fg: fg.fg });
    console.log(JSON.stringify({ 书名: BOOK, 账号: acc(), 槽位键: acct, 槽位: SLOT_DIGITS[acct], 渠道名称: NAME, 推广ID: fg.fg, 推广链接: fg.link, 启动页面: fg.launchPage, 启动参数: fg.launchParams, 回传规则: fg.rule, 充值模板: fg.tpl, 创建: fg.create }, null, 1));
    slotT();
    if (TWO_SLOTS) continue;
    break;                                      // 2026-11-03 出链即停：本槽已出链 → 下一槽不跑
  }
  // 建链前查重（2026-10-16 作者令双账号建链后新增防呆）：该槽已有同渠道名链 → 复用不重建，防重复建链
  // ── 2026-11-02 作者令·L1 30min 统一防重窗（真源 runner/l1dup.mjs）────────────
  //   同渠道名（链名含 E 段：std=抖大/抖小、nb=抖超超小〔2026-11-05 E段改名，原抖汐/超超小作废〕 → NB/常规分键互不相通；findFG 按 sort=id desc 取最新）
  //   <30min → 复用吐契约；≥30min → 放行重建（旧链保留）；时间=row.utime 不可解析 → 保守复用。
  const _tPre = Date.now(); const pre = await findFG(NAME, '', process.env.DZ_FG_PRE_ATT ? +process.env.DZ_FG_PRE_ATT : 1); console.error(`[计时] 槽${acct} 建链前查重 ${((Date.now() - _tPre) / 1000).toFixed(1)}s`);   // 2026-11-05 提速：查重只查 1 次（历史链早已索引，原 5 轮×3s=12s 白烧）；DZ_FG_PRE_ATT=5 回退旧行为
  const preFresh = pre ? l1ShouldReuse(pre.create) : false;
  if (pre && !preFresh) console.error(`[${acct}] 槽位 ${SLOT_DIGITS[acct]} 已有同名链 FG=${pre.fg}（${pre.create}）已超 30min 窗 → 按 2026-11-02 统一口径重建（旧链保留）`);
  if (preFresh) {
    console.error(`[${acct}] 槽位 ${SLOT_DIGITS[acct]} 已有同名链 FG=${pre.fg}（${pre.create}，<30min）→ 复用不重建`);
    // 2026-10-19 作者令「先修跑手再补跑」：原复用分支只吐链接字段，缺 首个付费章/标号/命名码 →
    //   网关 L2 报 l1:no-params、L4 候选筛掉（须 namingCode）→ 全链断。现补算章节口径后再吐契约：
    //   bookId 取自复用链（promoteUrl 指向的书即标号所依）；按名搜书只为取男女频，行 id 与链 bookId 一致才采信。
    const reLink = String(pre.link || '');
    const bookIdRe = (reLink.match(/[?&]bookId=(\d+)/) || [])[1] || '';
    if (!bookIdRe) { console.error(`[${acct}] 复用链取不到 bookId（link=${reLink.slice(0, 80)}），停下问用户`); process.exit(2); }
    console.error('[stage] search');
    const _tRs = Date.now(); const reS = await searchBook(); console.error(`[计时] 槽${acct} 搜书(复用口径) ${((Date.now() - _tRs) / 1000).toFixed(1)}s`);
    if (reS.err) process.exit(2);
    const sameBook = !!(reS.book && String(reS.book.id) === bookIdRe);
    if (reS.book && !sameBook) console.error(`[${acct}] 搜书行 id=${reS.book.id} 与链 bookId=${bookIdRe} 不一致，男女频不采信（继续）`);
    if (reS.none) console.error(`[${acct}] 按名搜书未命中（书目口径取链 bookId=${bookIdRe}），男女频缺省（ocean 缺省女频）`);
    console.error('[stage] prep');
    const _tFp1 = Date.now(); const fp = await firstPayChapter(bookIdRe); console.error(`[计时] 槽${acct} 首付章(复用) ${((Date.now() - _tFp1) / 1000).toFixed(1)}s`);
    if (fp.err) process.exit(2);
    const firstPaid = fp.firstPaid || 0;
    const chapters = (sameBook && +reS.book.chapters) || fp.chapters || 0;
    const gender = sameBook ? (reS.book.gender || '') : '';
    if (!chapters) {
      // 2026-10-19 复用修复排障：章表空 → ① 按 bookId 反查 channelindex（只读诊断）② 试 booklong 章表（长篇假设）
      const ub = `/admin/bookshort/book/channelindex?sort=id&order=desc&offset=0&limit=10&filter=${encodeURIComponent(JSON.stringify({ bookId: bookIdRe }))}&op=${encodeURIComponent(JSON.stringify({ bookId: '=' }))}`;
      const uj = await apiGet(ub);
      const u0 = uj && uj.rows && uj.rows[0];
      console.error(`[书目诊断] bookId=${bookIdRe} 反查 channelindex: total=${uj ? uj.total : 'NA'} 行数=${uj && uj.rows ? uj.rows.length : 'NA'} 首行=${u0 ? JSON.stringify({ id: u0.bookId, name: u0.bookName, chapters: u0.totalChapterNum, sex: u0.sexTxt }) : '无'}`);
      const lj = await apiGet(`/admin/booklong/book/info?bookId=${bookIdRe}&sort=id&order=asc&offset=0&limit=500&filter=${encodeURIComponent('{}')}&op=${encodeURIComponent(JSON.stringify({ chapterName: '=' }))}`);
      const lr = lj && lj.rows || [];
      console.error(`[章表诊断-长篇] booklong info: ${lj ? `total=${lj.total} 行数=${lr.length}` : '非JSON/不可达'} 首行=${lr[0] ? JSON.stringify({ idx: lr[0].chapterId, pay: lr[0].isPay }) : '无'}`);
      // ③ 链接行全列（看有无 book_name/book_id 等当前书字段——旧链 bookId 疑与书库现 id 脱钩）
      const rr = await apiGet(`/admin/referral.referral/index?push=&sort=id&order=desc&offset=0&limit=200&filter=${encodeURIComponent(JSON.stringify({ name: NAME }))}&op=${encodeURIComponent(JSON.stringify({ name: 'LIKE %...%' }))}`);
      const rrow = rr && (rr.rows || []).find(r => r.name === NAME);
      console.error(`[链接行诊断] 全列: ${rrow ? JSON.stringify(rrow).slice(0, 700) : '未命中'}`);
      console.error(`[${acct}] 复用链 bookId=${bookIdRe} 取不到总章数（章表空/无 total），停下问用户`); process.exit(2);
    }
    const diff = (parseInt(String(chapters), 10) || 0) - firstPaid;
    const mark = diff >= 4 ? 1 : 2;
    console.error(`复用口径: bookId=${bookIdRe} 首个付费=${firstPaid} 总章节=${chapters} 差值=${diff} → 标号${mark}`);
    results.push({ acct, slot: SLOT_DIGITS[acct], fg: pre.fg, reused: true, launchPage: pre.launchPage, launchParams: pre.launchParams });
    console.log(JSON.stringify({ 书名: BOOK, 账号: acc(), 槽位键: acct, 槽位: SLOT_DIGITS[acct], 书籍id: bookIdRe, ...(gender ? { 男女频: gender } : {}), 章节数: chapters, 首个付费章: firstPaid, 差值: diff, 标号: mark, 渠道名称: NAME, 推广ID: pre.fg, 推广链接: pre.link, 启动页面: pre.launchPage, 启动参数: pre.launchParams, 回传规则: pre.rule, 充值模板: pre.tpl, 命名码: `【T${holder()}-B${ncBook(BOOK)}-P点众-PF中短-E${edan()}-FG${pre.fg}】`, 创建: pre.create, 复用: true }, null, 1));
    slotT();
    if (TWO_SLOTS) continue;
    break;                                 // 2026-11-03 出链即停：<30min 复用也算出链 → 下一槽不跑
  }
  console.error('[stage] search');
  const _tS = Date.now(); let sr = await searchBook(); console.error(`[计时] 槽${acct} 搜书 ${((Date.now() - _tS) / 1000).toFixed(1)}s`);
  if (sr.err) process.exit(2);
  // 2026-10-20「筛极致」直建路径（DZ_BOOK_ID 指定时）：channelindex（渠道书目列表）检索未命中 ≠ 书不在内容库——
  //   实测《筠叶落尽又逢春》三级缩词扫全（全名5311/前4字3122/前2字521 全部扫尽）仍无行，但章表接口
  //   book/info?bookId=11010499375 返回 14 章 → 书在 A 账号内容库，channelindex 只是渠道列表子集。
  //   此时若持有 bookId（对发侧命中结果 / 作者提供），用章表接口取章节口径后跳过渠道列表直接建链。
  if (sr.none && process.env.DZ_BOOK_ID) {
    const fp0 = await firstPayChapter(process.env.DZ_BOOK_ID);
    if (fp0.err) process.exit(2);
    const ch0 = fp0.chapters || 0;
    if (!fp0.firstPaid || !ch0) { console.error(`[${acct}] DZ_BOOK_ID=${process.env.DZ_BOOK_ID} 章表取不到口径（首个付费章=${fp0.firstPaid} 总章节=${ch0}），停下问用户`); process.exit(2); }
    const d0 = ch0 - fp0.firstPaid, m0 = d0 >= 4 ? 1 : 2;
    console.error(`[${acct}] channelindex 未命中 → 走 DZ_BOOK_ID 直建：bookId=${process.env.DZ_BOOK_ID} 首个付费=${fp0.firstPaid} 总章节=${ch0} 差值=${d0} → 标号${m0}（男女频缺省，ocean 缺省女频）`);
    sr = { book: { id: process.env.DZ_BOOK_ID, name: BOOK, gender: '', cat: '', chapters: String(ch0) }, multi: 0, viaBookId: true };
  }
  if (sr.none) { console.error(`[${acct}] 检索窗口未命中（非全库结论：AB 书库为交集，作者令 2026-10-20——书大概率仍在未扫窗口里）`); const c = cover.find(x => x.acct === acct); if (c) c.无此书 = true; continue; }
  const b = sr.book;
  console.error(`命中: ${b.id} 《${b.name}》 ${b.gender} ${b.cat} ${b.chapters}章（候选${sr.multi}）`);
  console.error('[stage] prep');
  const _tFp = Date.now(); const fp = await firstPayChapter(b.id); console.error(`[计时] 槽${acct} 首付章 ${((Date.now() - _tFp) / 1000).toFixed(1)}s`);
  if (fp.err) process.exit(2);
  const diff = (parseInt(b.chapters, 10) || 0) - (fp.firstPaid || 0);
  const mark = diff >= 4 ? 1 : 2;
  console.error(`首个付费=${fp.firstPaid} 总章节=${b.chapters} 差值=${diff} → 标号${mark}`);
  // 写段分发（2026-10-19 作者令「接入」）：DZ_API=1 → 纯 API 无点击（submitPureApi，GET归属闸+POST）；
  //   DZ_WRITE_UI=1 → 旧 submitApi（DOM 填表+浏览器序列化）逃生；不设 DZ_API=1 → UI 旧路保底，零改动
  console.error('[stage] create');
  const _tSub = Date.now();
  DZ_WRITING = true;   // B2-4（2026-11-10）：进入写段（建链提交）→ 置位，nav/自愈段据此禁硬重启（cdp-heal 边界1，只置位不复位）
  const sub = (API_MODE && process.env.DZ_WRITE_UI !== '1')
    ? await submitPureApi(b.id, mark)
    : await fillAndSubmit(b.id, mark, b);
  console.error(`[计时] 槽${acct} 建链提交 ${((Date.now() - _tSub) / 1000).toFixed(1)}s`);
  if (sub.dry) {
    console.log(JSON.stringify({ 书名: BOOK, 账号: acc(), 槽位键: acct, 槽位: SLOT_DIGITS[acct], 书籍id: b.id, 男女频: b.gender, 章节数: b.chapters, 首个付费章: fp.firstPaid, 差值: diff, 标号: mark, 渠道名称: NAME, 冒烟: true, 未提交: true }, null, 1));
    // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
    // 2026-10-30 二次根治（batch-20261030-1545 RCA）：改走 exitFlush（排空+兜底退码），与出口三分支同口径
    exitFlush(0);
  }
  // 2026-10-20「筛极致」修①接线：把 POST 响应里的新链 id 交给 findFG 主键直取（无 id 则照旧名称回查）
  console.error('[stage] verify');
  const _tFg = Date.now(); const fg = await findFG(NAME, (sub && sub.respId) || ''); console.error(`[计时] 槽${acct} 建链后回查 ${((Date.now() - _tFg) / 1000).toFixed(1)}s`);
  if (!fg) { console.error('推广列表回查不到新链（id 主键 + 名称翻页双路均未命中），停下问用户'); process.exit(2); }
  // B 档两值（启动页面/启动参数=列表独立两列；A 列表无此两列，仅 B 校验——2026-10-16 作者令）
  if (isB() && (!fg.launchPage || !fg.launchParams)) { console.error('B 档列表未取到启动页面/启动参数两值，停下问用户: ' + JSON.stringify({ 启动页面: fg.launchPage, 启动参数: fg.launchParams })); process.exit(2); }
  const _ch = process.env.L1_CHAIN === 'nb' ? 'nb' : 'std'; // 2026-11-09 修（作者「显示名得修改」）：标签名按链取真源
  const TPL_LABEL = ((l1Recharge('点众', acc(), _ch, mark, acct) || {}).name) || (TPL_NAME ? TPL_NAME[acct] : (mark === 1 ? '抖大A-汪自立' : '抖大B-汪自立'));   // 2026-11-02 l1-params 优先；2026-11-09 改 acc()+按链（原 isB()?'B':'A' 致 C 拿 A 名、「ROI/抖大A-汪自立」串档实证）
  console.log(JSON.stringify({ 书名: BOOK, 账号: acc(), 槽位键: acct, 槽位: SLOT_DIGITS[acct], 书籍id: b.id, 男女频: b.gender, 章节数: b.chapters, 首个付费章: fp.firstPaid, 差值: diff, 标号: mark, 渠道名称: NAME, 回传规则: ((l1Callback('点众', acc(), _ch, acct) || {}).name) || (isB() ? (isT1() ? '卡50%' : 'ROI') : 'ROI'), 充值模板: TPL_LABEL, 推广ID: fg.fg, 推广链接: fg.link, 启动页面: fg.launchPage, 启动参数: fg.launchParams, 命名码: `【T${holder()}-B${ncBook(BOOK)}-P点众-PF中短-E${edan()}-FG${fg.fg}】`, 创建: fg.create }, null, 1));
  results.push({ acct, slot: SLOT_DIGITS[acct], fg: fg.fg, launchPage: fg.launchPage, launchParams: fg.launchParams });
  const { spawnSync } = await import('node:child_process');
  if (!fg.link) { console.error('推广链接列值为空（td[2]），路径参数取不到，停下问用户'); process.exit(2); }
  // ── 交接产物（素材段人工用）──
  const hp = fileURLToPath(new URL(`./tmp/dz-handoff-${BOOK}${process.env.L1_CHAIN === 'nb' ? '-nb' : ''}${chanSfx()}.json`, import.meta.url)); // 2026-11-03 链分键：nb=-nb 后缀；2026-11-13 cid-2 分键：c2=-c2 尾标（防同书跨池回放错契约）
  fs.writeFileSync(hp, JSON.stringify({ 书名: BOOK, 推广ID: fg.fg, 推广链接: fg.link, 启动页面: fg.launchPage, 启动参数: fg.launchParams, 命名码: `【T${holder()}-B${ncBook(BOOK)}-P点众-PF中短-E${edan()}-FG${fg.fg}】`, 首个付费章: fp.firstPaid, 标号: mark, 渠道名称: NAME, 回传规则: ((l1Callback('点众', acc(), _ch, acct) || {}).name) || (isB() ? (isT1() ? '卡50%' : 'ROI') : 'ROI'), 充值模板: TPL_LABEL, 创建: fg.create }, null, 1));
  console.error('交接产物:', hp);
  // ── 下游段（2026-10-16 作者令「各建一条」）：二阶段按书跑一次；四阶段每槽用自己的链各存一条策略（三阶段 2026-10-19 已删） ──
  if (process.env.DZ_SKIP_OCEAN !== '1' && !oceanDone) {
    const gender = String(b.gender || '').includes('男') ? '男' : '';
    console.error(`── 第二阶段 ocean-add：《${BOOK}》起始付费章=${fp.firstPaid} 标号=${mark} ${gender || '女'}频 ──`);
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./ocean-add.mjs', import.meta.url)), BOOK, String(fp.firstPaid), String(mark)], {
      stdio: 'inherit',
      // OCEAN_PLATFORM（2026-10-23 作者令）：版权方=书单平台名（本链=点众）、作者=佚名，ocean-add 白名单硬校验缺了即 exit 1
      env: { ...process.env, OCEAN_PLATFORM: '点众', ...(gender ? { OCEAN_GENDER: gender } : {}) },
      timeout: 600000
    });
    if (r.status !== 0) { console.error('ocean-add 退出码', r.status, '停下问用户'); process.exit(2); }
    oceanDone = true;
    console.error('✅ 第二阶段完成');
  }
  // ── 审题（2026-10-10 作者令；2026-10-19 作者令「压根不需要第三阶段，模板替代了，是累赘」→ 三阶段整段删除，链=1/2/4）──
  console.error(`审题: 需求阶段=${process.env.DZ_STAGES || '1-4(缺省全链)'} 路=${API_MODE ? 'API(DZ_API=1)' : 'UI(保底)'} → 四阶段${WANT4 ? '跑' : '跳'}（三阶段已删：账户备注由模板替代）`);
  if (!WANT4) { console.error('审题结论: 用户需求止于二阶段，本槽链完成'); slotT(); if (TWO_SLOTS) continue; break; }  // 2026-11-03 出链即停
  // ── 第四阶段连跑：创量 VAR 段（作者令 2026-10-08 一条链；2026-10-16 作者令「各建一条」：每槽用自己的链各存一条策略）──
  //   ⚠ 2026-10-31 作者令（原「同名策略 cl-run4 自动续 v2/v3 永不覆盖」**整句废除**：续号=掩盖重复建策略的逃跑路线）：
  //     双槽策略名的区分改走**命名正名**——本槽给 cl-run4 传 CL_NAME_SUFFIX=`-槽${acct}`，
  //     策略名从 `常规点众<书名全称>` 变为 `常规点众<书名全称>-槽A` / `…-槽B`（尾部加，前缀筛选零影响；2026-11-05 起书名全称）。
  //     两槽各自唯一命名 → 谁都不再撞名；若仍撞名 = 疑重跑，cl-run4 会 exit 9 停问（绝不静默续号）。
  if (WANT4 && process.env.DZ_SKIP_CL !== '1') {
    console.error(`── 第四阶段 cl-run4：《${BOOK}》槽位 ${SLOT_DIGITS[acct]} FG=${fg.fg} → 存为新策略（名尾 -槽${acct}） ──`);
    const r3 = spawnSync(process.execPath, [fileURLToPath(new URL('./cl-run4.mjs', import.meta.url)), BOOK, fg.fg, fg.link], {
      stdio: 'inherit',
      env: { ...process.env, CL_PLATFORM: '点众', CL_NAME_SUFFIX: `-槽${acct}` }, // 2026-10-31 槽位正名（取代废除的 v2/v3 续号）
      timeout: 900000
    });
    if (r3.status !== 0) {
      if (r3.status === 9) console.error('⛔ exit 9=同名策略已存在（疑本槽重跑／正名失效）→ 停问作者，禁重跑、禁改名绕过');
      console.error('cl-run4 退出码', r3.status, '停下问用户'); process.exit(r3.status ?? 2);
    }
    console.error('✅ 第四阶段 VAR 段完成（已存为新策略）；素材段=人工');
  }
  slotT();
  if (TWO_SLOTS) continue;                  // DZ_TWO_SLOTS=1 逃生：继续下一槽
  break;                                    // 2026-11-03 作者令：出链即停（缺省单链·中短槽优先，推翻 2026-10-16「1347+1355 都建」）
}
// ── 出口三分支（2026-10-30 batch-20261030-1545 RCA 根治，与 exitFlush 配套）──────────────
// 原病灶：`write+回调 exit(0)` 的回调是异步的，块后同步覆盖判定的 `process.exit(5)` 恒抢跑 →
//   t01/t02/t03 已建链成功（results 有条目、handoff 已落、stderr 有「完成槽位→FG…」）仍 exit5 假阴性。
// 现：探针档 / 已建链成功（results 非空）/ 真无书 三者互斥——凡已建链必 exit(0) 吐契约，
//   「双账号均无此书」覆盖判定只在**一条链都没建成**（results 空）时才执行。
if (SLOT_PROBE) {
  console.log(JSON.stringify({ 探针: 'dz-slot-switch', 单口: SINGLE_PORT, 号段: SLOT_DIGITS, 结果: slotProbe }));
  exitFlush(0);                    // 探针档原同型回归（同样会掉进末行 exit5），一并入互斥分支
} else if (results.length) {
  console.error(`完成槽位: ${results.map(r => `${r.slot}(${r.acct})→FG${r.fg}${r.reused ? ' 复用' : ''}`).join(' / ')}（共 ${results.length} 条）`);
  exitFlush(0);                    // 只要任一槽已建链成功（拿到 FG/落 handoff）即成功出口，禁再判 exit5
} else {
  // 2026-10-19 引擎号账本已删：原此处 `if (eng && !eng.reuse) releaseEngine(BOOK)` 一条链都没建成才释放号
  // 2026-10-17 作者令（防线1）：结论必须带覆盖数——「均无此书」只在**全部账号/槽位都查过**时才成立
  const checked = cover.filter(c => c.查了);
  const skipped = cover.filter(c => !c.查了);
  console.error(`[覆盖] 已查 ${checked.length}/${cover.length} 个账号槽位：${checked.map(c => `${c.port}-${c.slot}${c.无此书 ? '(无此书)' : ''}`).join(' / ')}${skipped.length ? `；未查：${skipped.map(c => `${c.port}-${c.slot}(${c.err || '未到达'})`).join(' / ')}` : ''}`);
  if (checked.length < cover.length) { console.error(`⚠️ 有 ${skipped.length} 个账号槽位未查到，不能下「均无此书」结论，停下问用户`); process.exit(2); }
  const onlyNote = ONLY ? `（⚠️ 本次用第 3 个参数限定了槽位「${ONLY}」，另一槽未查——该书可能在另一账号库，请去掉槽位限定重跑）` : '';
  console.error(`双账号均无此书（已查全 ${checked.length}/${cover.length} 个账号槽位）${onlyNote}`);
  process.exit(5);
}
