// 七猫推广链接提取跑手（2026-10-13 作者令固化）
// 用法: node runner/qm-link.mjs "书名" ["书名2" ...]  或  node runner/qm-link.mjs --all
// 流程: 连 9230 → 导航推广链接列表 link-manage/promotion-link → 按书名/FG 筛选行 → 点「查看」→ 弹窗取推广链接
// 输出: JSON 数组 [{bookName, fg, bookId, promoteUrl, namingCode}] 或单本对象
// 退出码: 0 成功；2 页面异常；3 连接失败；5 书库无此书
// ENV: QM_PORT=9230  七猫实例端口
import fs from 'node:fs';
import { readQmIdentity } from './qm-identity.mjs';
import { qmVerifiedScope } from './qm-run-config.mjs';
import { readRunContext } from './acc-set-context.mjs';
import { ncBook } from './nc.mjs';
import { holder, edan, cfgName, portOf, qmEnvFile, chanSfx } from './account.mjs'; // A/B 双账号 2026-10-16；qmEnvFile=分账号环境文件 2026-10-19；chanSfx=2026-11-13 C·cid-2 分键（读端与 qm-run1 写端同键）

const args = process.argv.slice(2);
if (!args.length) { console.error('用法: node runner/qm-link.mjs "书名" ["书名2"...]  |  --pairs \'[{"bookName":"书","fg":"123"}]\'  |  --all'); process.exit(1); }
const ALL = args.includes('--all');
// 2026-10-19 修（作者令「修之后补跑」）：--pairs 显式带 FG（fg=网关 task.fgId 本账号真值），绕开
//   tmp/qm-handoff-<书名>.json 文件名不分账号的 A/B 互覆 → 拿对方账号 FG 搜本账号列表 row-not-found
//   （batch-20261019-2132 三条 L4 失败根因）。不带 --pairs 时行为与旧版逐字节一致。
const PAIRS = (() => { const i = process.argv.indexOf('--pairs'); if (i < 0) return null; try { const v = JSON.parse(process.argv[i + 1] || '[]'); return Array.isArray(v) ? v : null; } catch { return null; } })();
const BOOKS = ALL || PAIRS ? [] : args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--pairs');
const QM_CONTEXT = readRunContext();
const { verified:QM_VERIFIED, port:QM_SESSION_PORT, anchor:QM_EXPECTED_ANCHOR, app:QM_SELECTED_APP, selection:QM_SELECTION } = qmVerifiedScope(process.env, QM_CONTEXT);
if (QM_VERIFIED && (!QM_CONTEXT || ALL || !PAIRS?.length ||
    PAIRS.some(pair => !/^\d+$/.test(String(pair?.fg || ''))))) throw Error('qm-verified-link-explicit-fg-required');
const CFG = QM_VERIFIED ? {} : JSON.parse(fs.readFileSync(new URL('./' + cfgName('config-qimao.json'), import.meta.url))); // ACCOUNT=B → config-qimao-b.json
const PORT = QM_SESSION_PORT || String(CFG.port || 9230);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── CDP 连接 ──
let ws = null, id = 0;
const pend = new Map();
async function connectTo(t) {
  if (ws) try { ws.close(); } catch (e) {}
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => { ws.onopen = r; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
}
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
// CDP Runtime.evaluate 返回 {result:{result:{type,value}}}，取 .result.result.value
const evalJS = async (expression) => {
  const m = await send('Runtime.evaluate', { expression, returnByValue: true });
  return m?.result?.result?.value;
};

async function getTabs() {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(t => t.type === 'page');
}

// ── 读环境文件（2026-10-19 分账号：B 读 qm-env-b.json——此前硬编码 qm-env.json 拿 A 的 projectId/appId
//    去 B 端口导航 → 列表上下文错 → row-not-found，batch-20261019-1026 B 侧 L4 两本堵在此）──
const envPath = new URL('./tmp/' + qmEnvFile(), import.meta.url);
if (!fs.existsSync(envPath)) { console.error('缺 tmp/qm-env.json，先跑 qm-env.mjs'); process.exit(3); }
const ENV = JSON.parse(fs.readFileSync(envPath, 'utf8'));
const scopeKeys = ['projectId', 'appId', 'accountId'];
if (QM_VERIFIED && (Number(ENV.port) !== Number(PORT) || ENV.miniProgram !== QM_SELECTED_APP ||
    ENV.loginAnchor !== QM_EXPECTED_ANCHOR ||
    ENV.selectorPlatform !== (process.env.QM_PLATFORM || '抖音小程序') ||
    (QM_SELECTION ? !scopeKeys.every(key => ENV[key] === QM_SELECTION[key]) : ENV.accountId !== QM_EXPECTED_ANCHOR) ||
    !scopeKeys.every(key => ENV[key]))) throw Error('qm-verified-link-scope-mismatch');

// ── 导航到推广链接列表 ──
async function gotoPromoList() {
  const tabs = await getTabs();
  const tab = tabs.find(t => t.url.includes('qimao')) || tabs[tabs.length - 1];
  if (!tab) { console.error('无七猫 tab'); process.exit(3); }
  await connectTo(tab);
  if (QM_VERIFIED) await readQmIdentity({ ws, send, ev:evalJS }, { expectedId:QM_EXPECTED_ANCHOR });
  await send('Page.enable', {});

  const url = `https://new-media-fx.qimao.com/backend/link-manage/promotion-link?projectId=${ENV.projectId}&appId=${ENV.appId}&accountId=${ENV.accountId}`;
  const target = new URL(url);
  if (QM_VERIFIED) target.search = new URLSearchParams(scopeKeys.map(key => [key, ENV[key]])).toString();
  await send('Page.navigate', { url:target.href });

  // 轮询等待页面就绪（最多 10 秒）
  let ready = false;
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const v = await evalJS(`!!document.querySelector('.ant-table-tbody') || (document.body.innerText||'').includes('推广链接')`);
    if (v) {
      if (QM_VERIFIED) {
        const scope = await evalJS(`(() => {
          const app = document.querySelector('#app') || document.body;
          const scope = app?.__vue_app__?.config?.globalProperties?.$pinia?.state?.value?.user?.userSelectorValue;
          return { projectId:String(scope?.projectId ?? ''), appId:String(scope?.appId ?? ''), accountId:String(scope?.accountId ?? '') };
        })()`);
        const active = new URL(String(await evalJS('location.href')));
        if (active.origin !== target.origin || active.pathname !== target.pathname ||
            !scopeKeys.every(key => String(scope?.[key] ?? '') === String(ENV[key]))) continue;
      }
      ready = true;
      break;
    }
  }
  if (!ready) { console.error('推广链接列表页未就绪'); process.exit(2); }
}

// ── 按 FG 或书名筛选并提取 ──
async function extractLink(keyword) {
  // 在搜索框输入关键词（FG 数字→推广链接ID；书名→推广书籍名称）
  const isFG = /^\d+$/.test(keyword);
  const phTarget = isFG ? '推广链接ID' : '推广书籍名称';
  const fill = await evalJS(`(() => {
    const inputs = [...document.querySelectorAll('input')];
    const inp = inputs.find(i => (i.placeholder||'') === ${JSON.stringify(phTarget)});
    if (!inp) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, ${JSON.stringify(keyword)});
    inp.dispatchEvent(new Event('input', {bubbles:true}));
    inp.dispatchEvent(new Event('change', {bubbles:true}));
    return 'ok';
  })()`);
  if (fill === 'no-input') { console.error('搜索框未找到: ' + phTarget); process.exit(2); }
  await sleep(300);

  // 点查询按钮
  await evalJS(`(() => {
    const btns = [...document.querySelectorAll('button')];
    const q = btns.find(b => (b.innerText||'').replace(/\\s/g,'') === '查询');
    if (q) { q.click(); return 'ok'; }
    return 'no-btn';
  })()`);
  await sleep(2000);

  // 定位行并点「查看」
  const click = await evalJS(`(() => {
    const rows = [...document.querySelectorAll('.ant-table-tbody tr')];
    const matches = ${QM_VERIFIED}
      ? rows.filter(tr => [...tr.querySelectorAll('td')].some(td => td.innerText.trim() === ${JSON.stringify(keyword)}))
      : rows.filter(tr => (tr.innerText || '').includes(${JSON.stringify(keyword.slice(0, 12))}));
    const row = matches[0];
    if (${QM_VERIFIED} && matches.length > 1) return 'ambiguous-fg';
    if (!row) return 'row-not-found';
    const btn = [...row.querySelectorAll('button, a')].find(b => (b.innerText||'').replace(/\\s/g,'') === '查看');
    if (!btn) return 'btn-not-found';
    btn.click();
    return 'clicked';
  })()`);
  if (click !== 'clicked') {
    return { keyword, error: click || 'unknown' };
  }
  await sleep(2500);

  // 从弹窗提取推广链接（表单结构：label + p.form-item-node-text）
  const extract = await evalJS(`(() => {
    const modals = [...document.querySelectorAll('.ant-modal')].filter(m => m.getBoundingClientRect().width > 100);
    if (!modals.length) return { error: 'no-modal' };
    const modal = modals[modals.length - 1];
    const items = [...modal.querySelectorAll('.ant-form-item')];
    const data = {};
    for (const item of items) {
      const label = (item.querySelector('label')?.innerText || '').trim();
      const val = (item.querySelector('.form-item-node-text')?.innerText || item.querySelector('.ant-form-item-control-input-content')?.innerText || '').trim();
      if (label && val) data[label] = val;
    }
    // 推广链接可能在特殊元素中
    const allText = modal.innerText || modal.textContent || '';
    const linkMatch = allText.match(/(pages\\/[^\\s]+)/);
    return {
      promoteUrl: linkMatch ? linkMatch[1] : (data['推广链接'] || ''),
      bookId: data['书籍ID'] || '',
      bookName: data['书籍名称'] || '',
      linkName: data['链接名称'] || '',
    };
  })()`);

  // 关闭弹窗
  await evalJS(`(() => {
    const modals = [...document.querySelectorAll('.ant-modal, .el-dialog')].filter(m => m.getBoundingClientRect().width > 100);
    if (!modals.length) return;
    const close = modals[modals.length-1].querySelector('.ant-modal-close, .el-dialog__close, [class*="close"]');
    if (close) close.click();
  })()`);
  await sleep(500);

  return extract || { error: 'extract-failed' };
}

// ── 从 handoff 文件读 FG ──
function getHandoff(bookName) {
  const p = new URL(`./tmp/qm-handoff-${bookName}${process.env.L1_CHAIN === 'nb' ? '-nb' : ''}${chanSfx()}.json`, import.meta.url); // 2026-11-03 链分键（与 qm-run1 写端同口径；L1_CHAIN 由调用方 env 透传）；2026-11-13 cid-2 分键 -c2 同步读端
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// ── 主流程 ──
(async () => {
  await gotoPromoList();

  // 确定要处理的书
  let targets = [];
  if (ALL) {
    // 从 handoff 文件扫描所有书
    const files = fs.readdirSync(new URL('./tmp/', import.meta.url))
      .filter(f => f.startsWith('qm-handoff-') && f.endsWith('.json'));
    for (const f of files) {
      const h = JSON.parse(fs.readFileSync(new URL(`./tmp/${f}`, import.meta.url), 'utf8'));
      targets.push({ bookName: h['书名'], fg: h['推广链接ID'], bookId: h['书籍ID'] });
    }
  } else if (PAIRS) {
    for (const p of PAIRS) {
      const h = QM_VERIFIED ? null : getHandoff(p.bookName);
      targets.push({ bookName: p.bookName, fg: p.fg || h?.['推广链接ID'] || '', bookId: h?.['书籍ID'] || '' });
    }
  } else {
    for (const b of BOOKS) {
      const h = getHandoff(b);
      targets.push({ bookName: b, fg: h?.['推广链接ID'] || '', bookId: h?.['书籍ID'] || '' });
    }
  }

  const results = [];
  for (const t of targets) {
    const keyword = t.fg || t.bookName;
    let r = await extractLink(keyword);
    // 2026-10-19 修：按 FG 精确搜未命中 → 回落按书名搜一次（防 FG 脏值/历史错档；命中即采纳）
    if (!QM_VERIFIED && r && r.error && t.fg) {
      console.error(`  FG=${t.fg} 未命中(${r.error}) → 回落书名搜「${t.bookName}」`);
      const r2 = await extractLink(t.bookName);
      if (r2 && !r2.error) r = r2;
    }
    if (QM_VERIFIED && (!r || r.error || !String(r.promoteUrl || '').startsWith('pages/'))) {
      throw Error('qm-verified-link-unavailable');
    }
    const namingCode = t.fg
      ? `【T${holder()}-B${ncBook(t.bookName)}-P七猫-PF中短-E${edan()}-FG${t.fg}】`
      : '';
    results.push({ ...t, ...r, namingCode });
  }

  console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 1));
  ws.close();
  // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
  process.stdout.write('', () => process.exit(0));
})().catch(e => { console.error(e.message); process.exit(2); });
