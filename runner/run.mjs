#!/usr/bin/env node
// 宜阅平台推广链接跑手 —— 零依赖（Node>=22 原生 WebSocket/fetch）
// 用法: node run.mjs [书名] [--confirm]
// 流程: 登录→选应用→搜书→查看内容(章节运算记标号)→生成推广链接弹窗(媒体/付费类型/金额)→默认停在确定前
// 每步截图存 ~/Desktop/宜阅图集/<书名_版本>/NN_*.png；失败拍 99_failure_<步骤>.png 并退出码 1
import fs from 'node:fs';
import path from 'node:path';
import { holder, edan, chanPrefix, cfgName } from './account.mjs'; // A/B 双账号 2026-10-16
import os from 'node:os';
import { fileURLToPath } from 'node:url'; // 2026-10-20 修：与 ocean-add/ocean-login 同批补，PROJ 改相对定位
import { ncBook } from './nc.mjs';

const CFG = JSON.parse(fs.readFileSync(new URL('./' + cfgName('config.json'), import.meta.url))); // ACCOUNT=B → config-b.json
const YY_PORT = process.env.YY_PORT ? +process.env.YY_PORT : null;  // 池模式：覆盖端口
const PORT = YY_PORT || CFG.port;
const BOOK = process.argv[2] || CFG.book;
const CONFIRM = process.argv.includes('--confirm');
const ATLAS = process.env.ATLAS_DIR || path.join(os.homedir(), 'Desktop', '宜阅图集'); // 2026-09-29：支持子文件夹分批（如 宜阅图集/9-29下午）
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // 2026-10-20 修：原 os.homedir()+'Projects/chrome-auto-memory' 是 Mac 硬编码，WSL 侧差一层 Projects
fs.mkdirSync(path.join(PROJ, 'logs'), { recursive: true }); // 2026-10-22 兜底：新机 logs/ 缺失时自建
const TMP = path.join(ATLAS, '.tmp_run');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let msgId = 0, ws, shotDir = TMP;
const pending = new Map();
const timings = [];
let t0All = Date.now(), tStep = Date.now();

async function connect() {
  for (let i = 0; i < 20; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = targets.find(t => t.type === 'page');
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        ws.onmessage = ev => {
          const m = JSON.parse(ev.data);
          if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        };
        return;
      }
    } catch {}
    await sleep(500);
  }
  throw new Error('无法连接调试端口 ' + CFG.port);
}
const send = (method, params = {}) => new Promise(res => { const id = ++msgId; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error('JS异常: ' + JSON.stringify(m.result.exceptionDetails.exception?.description || m.result.exceptionDetails).slice(0, 300));
  return m.result?.result?.value;
}
async function waitFor(cond, label, timeout = 25000) {
  const s = Date.now();
  while (Date.now() - s < timeout) {
    let v = false;
    try { v = await ev(`(() => { try { return !!(${cond}); } catch (e) { return false; } })()`); } catch {}
    if (v) return;
    await sleep(400);
  }
  throw new Error('等待超时: ' + label);
}
async function shot(name) {
  // 2026-09-30 作者裁决：书夹=4 张配置证据图(01/02/04/05)+命名码.txt 保底（03 不拍，linkInfo 断言覆盖）；KEEP_SHOTS=1 全落；99_failure 保留
  if (!process.env.KEEP_SHOTS && !/^(01_|02_|04_|05_|99_)/.test(name)) return;
  fs.mkdirSync(shotDir, { recursive: true });
  const m = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shotDir, name + '.png'), Buffer.from(m.result.data, 'base64'));
}
const step = name => { timings.push({ step: name, ms: Date.now() - tStep }); tStep = Date.now(); };
// 页面内通用助手（每次执行前注入，防刷新后丢失）
const HELPERS = `
window.__H = {
  setVal(el, v) { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); },
  fire(el) { for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); },
  dlg() { return [...document.querySelectorAll('.el-overlay-dialog')].find(d => d.innerText.includes('推广链接备注')); }
};'ok'`;

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true }); // 清空临时目录，防止上一本失败截图串进本书文件夹（2026-09-28 失忆后案例）
  fs.mkdirSync(TMP, { recursive: true });
  await connect();
  await send('Page.enable');

  // 步骤1/2 会话探测：登录态有效则免登录（日常跑走这条），失效才走登录表单
  await send('Page.navigate', { url: CFG.baseUrl + '/data' });
  let needLogin = false;
  {
    const s = Date.now();
    while (Date.now() - s < 15000) {
      const st = await ev(`({ login: location.pathname === '/login', data: location.pathname === '/data' && !!document.querySelector('.el-select__wrapper') })`).catch(() => null);
      if (st && st.login) { needLogin = true; break; }
      if (st && st.data) break;
      await sleep(400);
    }
  }
  await ev(HELPERS);
  if (needLogin) {
    await waitFor(`document.querySelector('input[placeholder="用户名"]')`, '登录页就绪');
    step('登录页就绪');
    const loginRes = await ev(`(() => {
      const u = document.querySelector('input[placeholder="用户名"]'), p = document.querySelector('input[placeholder="密码"]');
      if (!u || !p) return 'no-inputs';
      __H.setVal(u, ${JSON.stringify(CFG.username)}); __H.setVal(p, ${JSON.stringify(CFG.password)});
      [...document.querySelectorAll('button')].find(b => b.textContent.replace(/\\s/g, '').includes('登录')).click();
      return 'submitted';
    })()`);
    if (loginRes !== 'submitted') throw new Error('登录表单异常: ' + loginRes);
    await waitFor(`location.pathname === '/data'`, '登录跳转 /data');
    await waitFor(`document.querySelector('.el-select__wrapper')`, '数据页下拉就绪');
    await ev(HELPERS);
    step('登录');
  } else {
    step('会话有效免登录');
  }

  // 步骤3 选应用（点击后页面会刷新，waitFor 兜底）
  // 2026-10-14 池测A对照实证：新克隆实例首跑无缓存，下拉选项渲染慢于固定800ms → 改等「指梦宜倾」选项入DOM再点（选项永不出现仍回落原「应用选中且数据加载」超时语义）
  try {
    await ev(`(() => {
      const combo = document.querySelector('.el-select__wrapper');
      __H.fire(combo); return 'opened';
    })()`);
    await waitFor(`[...document.querySelectorAll('li, [role="option"]')].some(el => el.textContent.trim().startsWith('指梦宜倾'))`, '应用下拉选项渲染', 20000);
    await ev(`(() => {
      const opt = [...document.querySelectorAll('li, [role="option"]')].find(el => el.textContent.trim().startsWith('指梦宜倾'));
      if (!opt) return 'no-opt';
      opt.scrollIntoView({ block: 'center' }); opt.click(); return 'clicked';
    })()`);
  } catch {} // 刷新销毁上下文属正常
  await waitFor(`document.body.innerText.includes('指梦宜倾') && document.body.innerText.includes('今日数据')`, '应用选中且数据加载');
  await ev(HELPERS);
  step('选应用');

  // 步骤4 搜索
  await send('Page.navigate', { url: CFG.baseUrl + '/content/list' });
  await waitFor(`document.querySelector('input[placeholder="书籍名称"], input[placeholder="创意ID"]')`, '搜索表单就绪');
  await ev(HELPERS);
  // 搜索：全角/半角冒号等平台字面差异自动退避重试（2026-09-28 孕期热搜案例）
  const search = await ev(`(async () => {
    const setQ = async q => {
      const input = document.querySelector('input[placeholder="书籍名称"]') || document.querySelector('input[placeholder="创意ID"]');
      if (!input) return { total: null, title: null };
      __H.setVal(input, q);
      await new Promise(r => setTimeout(r, 200));
      [...document.querySelectorAll('button')].find(b => b.textContent.replace(/\\s/g, '') === '查询').click();
      await new Promise(r => setTimeout(r, 1800));
      const row = document.querySelector('.el-table__body-wrapper tbody tr');
      return { total: (document.body.innerText.match(/共\\s*\\d+\\s*条/) || [null])[0], title: row ? row.innerText.split('\\n')[0] : null };
    };
    const norm = s => (s || '').replace(/:/g, '：');
    const variants = [...new Set([${JSON.stringify(BOOK)}, ${JSON.stringify(BOOK.replace(/：/g, ':'))}, ${JSON.stringify(BOOK.replace(/:/g, '：'))}])];
    for (const q of variants) {
      const r = await setQ(q);
      if (r.title && norm(r.title).includes(norm(q))) return r;
    }
    return { total: null, title: null };
  })()`);
  if (!search || !search.title) throw new Error('搜索无结果: ' + BOOK);
  // 建书本文件夹（序号前缀=处理顺序，Finder 按序排列；2026-09-28 用户要求），把临时截图移进去
  // 序号全局唯一：扫 ATLAS 顶层目录 + ATLAS 一级子目录（分批子文件夹）的顶层目录 + 父目录顶层目录；
  // 不扫书夹内部（99_failure_*.png 污染→跳号100事故）；漏扫子文件夹→主文件夹重号082事故（均 2026-09-29）
  const seq = (() => { let max = 0; const scan = d => { try { for (const e of fs.readdirSync(d)) { try { if (!fs.statSync(path.join(d, e)).isDirectory()) continue; } catch { continue; } const m = e.match(/^(\d+)_/); if (m) max = Math.max(max, +m[1]); } } catch {} }; scan(ATLAS); scan(path.dirname(ATLAS)); try { for (const e of fs.readdirSync(ATLAS)) { try { if (fs.statSync(path.join(ATLAS, e)).isDirectory()) scan(path.join(ATLAS, e)); } catch {} } } catch {} return String(max + 1).padStart(3, '0'); })();
  shotDir = path.join(ATLAS, `${seq}_${search.title}`);
  fs.mkdirSync(shotDir, { recursive: true });
  for (const f of fs.readdirSync(TMP)) fs.renameSync(path.join(TMP, f), path.join(shotDir, f));
  step('搜索');

  // 步骤5 查看内容 + 章节运算
  await ev(`(() => {
    const row = document.querySelector('.el-table__body-wrapper tbody tr');
    [...row.querySelectorAll('button, a, span')].find(el => el.textContent.trim() === '查看内容').click();
    return 'ok';
  })()`);
  await waitFor(`[...document.querySelectorAll('.el-drawer, .el-dialog')].some(x => x.offsetHeight > 0 && x.innerText.includes('起始收费章节'))`, '内容弹窗');
  // 章节列表异步渲染，等其出现（≥6 处「第N章」）再提取，否则总数读成起始章
  await waitFor(`(() => { const d = [...document.querySelectorAll('.el-drawer, .el-dialog')].find(x => x.offsetHeight > 0 && x.innerText.includes('起始收费章节')); return d && (d.innerText.match(/第\\d+章/g) || []).length >= 6; })()`, '章节列表渲染');
  const chapters = await ev(`(() => {
    const d = [...document.querySelectorAll('.el-drawer, .el-dialog')].find(x => x.offsetHeight > 0 && x.innerText.includes('起始收费章节'));
    const nums = [...d.innerText.matchAll(/第(\\d+)章/g)].map(m => +m[1]);
    const pay = +(d.innerText.match(/起始收费章节：\\s*第(\\d+)章/) || [0, 0])[1];
    return { total: Math.max(...nums), pay };
  })()`);
  const diff = chapters.total - chapters.pay;
  const mark = diff >= 4 ? 1 : 2;
  step('查看内容'); await shot('01_付费章节');
  // 关 drawer
  await ev(`(() => { const cb = document.querySelector('.el-drawer__headerbtn, .el-drawer__close-btn'); if (cb) cb.click(); return 'closed'; })()`);
  await sleep(500);

  // 标号记录（同书同日不重复追加）
  const recPath = path.join(PROJ, 'logs', '宜阅书籍标注记录.md');
  const today = new Date().toISOString().slice(0, 10);
  if (!fs.existsSync(recPath)) fs.writeFileSync(recPath, '# 宜阅平台书籍标注记录\n\n规则：差值 = 总章节数 − 起始付费章节号；差值 ≥ 4 → 标号1；差值 < 4 → 标号2\n\n| 日期 | 书名 | 书籍ID | 总章节 | 起始付费章 | 差值 | 标号 |\n'); // 2026-10-22 兜底：新机缺账本文件时初始化表头（与 yy-api 同构）
  let rec = fs.readFileSync(recPath, 'utf8');
  if (!rec.includes(`| ${today} | ${search.title} |`)) {
    rec = rec.trimEnd() + `\n| ${today} | ${search.title} | - | ${chapters.total} | ${chapters.pay} | ${diff} | ${mark} |\n`;
    fs.writeFileSync(recPath, rec);
  }

  // 步骤6 推广弹窗 + 媒体
  await ev(HELPERS);
  const promo = await ev(`(async () => {
    const row = document.querySelector('.el-table__body-wrapper tbody tr');
    const btn = [...row.querySelectorAll('button, a, span')].find(el => el.textContent.trim() === '生成推广链接');
    __H.fire(btn.closest('button') || btn);
    await new Promise(r => setTimeout(r, 1200));
    const dlg = __H.dlg();
    if (!dlg) return 'no-dlg';
    const sel = dlg.querySelector('.el-select');
    __H.fire(sel.querySelector('.el-select__wrapper') || sel);
    await new Promise(r => setTimeout(r, 700));
    const opts = [...document.querySelectorAll('.el-select-dropdown__item')].filter(o => o.offsetParent !== null);
    const tx = o => o.textContent.trim();
    const named = opts.filter(o => tx(o).includes(${JSON.stringify(CFG.media)}));
    const unauth = o => /未授权/.test(tx(o));
    const authed = o => /已授权|授权过/.test(tx(o));
    const pool = named.length ? named : opts;
    const opt = pool.find(o => authed(o) && !unauth(o)) || pool.find(o => !unauth(o)) || pool.find(authed) || null;
    if (!opt) return 'no-media-opt:' + opts.map(tx).join('|');
    opt.click();
    await new Promise(r => setTimeout(r, 500));
    const si = dlg.querySelector('.el-select__input');
    if (si && si.value) { __H.setVal(si, ''); si.blur(); }
    await new Promise(r => setTimeout(r, 300));
    return 'media=' + dlg.querySelector('.el-select').innerText.trim() + ' || opts=[' + opts.map(tx).join(' / ') + ']';
  })()`);
  if (!String(promo).startsWith('media=')) throw new Error('推广弹窗/媒体失败: ' + promo);
  step('推广弹窗+媒体');

  // 步骤7 付费类型
  const pay = await ev(`(async () => {
    const dlg = __H.dlg();
    const t = [...dlg.querySelectorAll('label, .el-radio, span')].find(el => el.textContent && el.textContent.trim() === ${JSON.stringify(CFG.payType)});
    if (!t) return 'no-paytype';
    (t.closest('label') || t).click();
    await new Promise(r => setTimeout(r, 600));
    return [...dlg.querySelectorAll('.el-radio__original')].filter(r => r.checked).map(r => r.value).join(',');
  })()`);
  if (pay !== CFG.payTypeValue) throw new Error('付费类型未选中: ' + pay);
  step('付费类型');

  // 步骤8 金额
  const amt = await ev(`(async () => {
    const dlg = __H.dlg();
    const fi = [...dlg.querySelectorAll('.el-form-item')].find(x => (x.querySelector('.el-form-item__label') || {}).textContent?.includes('每章付费金额'));
    if (!fi) return 'no-amount-item';
    const input = fi.querySelector('.el-input__inner') || fi.querySelector('input');
    __H.setVal(input, ${JSON.stringify(CFG.amount)});
    await new Promise(r => setTimeout(r, 300));
    input.blur();
    await new Promise(r => setTimeout(r, 300));
    return input.value;
  })()`);
  if (amt !== CFG.amount) throw new Error('金额填入失败: ' + amt);
  // 备注固定格式：微大+汪自立+书名；书名口径=用户运行时输入的书名（合理简称，≤8字为佳但不强截；文件夹名仍用平台行全名）
  const remark = (CFG.remarkTemplate || `${edan('yiyue')}+${holder()}+{book}`).replace('{book}', BOOK); // 宜阅不在 2026-11-02 改版名单：保持 A=微大+汪自立 / B(一类)=微小+向子龙
  const remarkRes = await ev(`(async () => {
    const dlg = __H.dlg();
    const fi = [...dlg.querySelectorAll('.el-form-item')].find(x => (x.querySelector('.el-form-item__label') || {}).textContent?.includes('备注'));
    const ta = fi ? fi.querySelector('textarea') : dlg.querySelector('textarea');
    if (!ta) return 'no-textarea';
    const s = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    s.call(ta, ${JSON.stringify(remark)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    return ta.value;
  })()`);
  if (remarkRes !== remark) throw new Error('备注填入失败: ' + remarkRes);
  const formDump = await ev(`(() => {
    const dlg = __H.dlg();
    return [...dlg.querySelectorAll('.el-form-item')].map(x => {
      const lb = (x.querySelector('.el-form-item__label') || {}).textContent || '?';
      const c = x.querySelector('input, textarea');
      return lb.trim() + '=' + (c ? (c.tagName + ':' + String(c.value).slice(0, 20)) : 'none');
    }).join(' | ');
  })()`);
  step('金额+备注'); await shot('02_付费金额与备注');

  // 冒烟（2026-10-13 作者授权零写入验证）：YY_NO_SUBMIT=1 停在确定前，直接出契约（未提交）
  if (process.env.YY_NO_SUBMIT === '1') {
    console.error('【冒烟】YY_NO_SUBMIT=1，不点确定');
    // 2026-11-18 根治 bad-nc：B 段与契约书名（平台名 search.title）同源截断，同 yy-api 口径
    const code = `【T${holder()}-B${ncBook(search.title)}-P宜阅-PF中短-E${edan('yiyue')}-FG】`;
    console.log(JSON.stringify({ 命名码: code, 推广ID: '', 推广链接: '', 首个付费章: chapters.pay, 标号: mark, 书名: search.title, 未提交: true }));
    ws.close();
    // 2026-10-30 根治：stdout=管道异步写，写完契约立即 exit(0) 会截断未刷出的缓冲 → 等排空再退（同 zh-api/jz-api 口径）
    process.stdout.write('', () => process.exit(0));
  }

  // 生成链接：默认点确定（config.stopBeforeConfirm=true 时才停手）
  let confirmResult = '未点确定（stopBeforeConfirm）';
  let linkInfo = null;
  if (CONFIRM || !CFG.stopBeforeConfirm) {
    confirmResult = await ev(`(async () => {
      const dlg = __H.dlg();
      [...dlg.querySelectorAll('button')].find(b => b.textContent.replace(/\\s/g, '') === '确定').click();
      await new Promise(r => setTimeout(r, 1500));
      const msgs = [...document.querySelectorAll('.el-message, .el-notification')].map(m => m.innerText.trim()).join(';') || 'clicked-no-msg';
      const errs = [...document.querySelectorAll('.el-form-item__error')].map(e => e.innerText.trim()).join(';');
      return msgs + ' |err:' + (errs || '-') + '|open:' + (__H.dlg() ? 1 : 0);
    })()`);
    step('确定');
    if (/未授权|失败|错误|异常/.test(confirmResult)) throw new Error('确定提示: ' + confirmResult);
    // 回链接列表取新链接行的关键字段（模板名称/按链接回传）并拍 03
    await send('Page.navigate', { url: CFG.baseUrl + '/link/list' });
    try {
      await waitFor(`[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].some(tr => tr.innerText.includes(${JSON.stringify(search.title)}))`, '链接列表含新链接');
    } catch (e) {
      const rows = await ev(`[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].slice(0,3).map(tr => tr.innerText.replace(/\\n+/g,' ').slice(0,120)).join(' || ')`);
      throw new Error(e.message + ' | confirm=' + confirmResult + ' | form=' + formDump + ' | rows=' + (rows || 'empty'));
    }
    linkInfo = await ev(`(() => {
      const heads = [...document.querySelectorAll('.el-table__header-wrapper th')].map(t => t.innerText.trim());
      const row = [...document.querySelectorAll('.el-table__body-wrapper tbody tr')].find(tr => tr.innerText.includes(${JSON.stringify(search.title)}));
      const tds = [...row.querySelectorAll('td')].map(td => td.innerText.replace(/\\n+/g, ' ').trim());
      const pick = n => { const i = heads.indexOf(n); return i >= 0 ? tds[i] : undefined; };
      return { 链接ID: pick('链接ID'), 创建时间: pick('创建时间'), 模板名称: pick('模板名称'), 按链接回传: pick('按链接回传') };
    })()`);
    step('回查链接'); await shot('03_生成结果');
  }

  // 步骤8 按链接回传配置（仅当行状态为「未配置」时执行）
  const cbTag = await ev(`(() => {
    const heads=[...document.querySelectorAll('.el-table__header-wrapper th')].map(t=>t.innerText.trim());
    const i=heads.indexOf('按链接回传');
    const row=[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].find(tr=>tr.innerText.includes(${JSON.stringify(search.title)}));
    const tag=row && row.querySelectorAll('td')[i] ? row.querySelectorAll('td')[i].querySelector('.tag-btn') : null;
    if(!tag) return 'configured-or-missing';
    tag.click(); return 'opened';
  })()`);
  if (cbTag === 'opened') {
    await waitFor(`[...document.querySelectorAll('.el-overlay-dialog')].some(d=>d.offsetHeight>0&&d.innerText.includes('按链接配置回传'))`, '回传弹窗');
    await ev(`(async () => {
      const dlg=[...document.querySelectorAll('.el-overlay-dialog')].find(d=>d.offsetHeight>0&&d.innerText.includes('按链接配置回传'));
      const setVal=(el,v)=>{const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
      const fire=el=>{for(const t of ['pointerdown','mousedown','pointerup','mouseup','click'])el.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));};
      const clickRadio=t=>{const r=[...dlg.querySelectorAll('.el-radio')].find(x=>x.innerText.trim()===t);if(r)(r.closest('label')||r).click();return !!r;};
      clickRadio('开'); await new Promise(r=>setTimeout(r,500));
      clickRadio('小程序直投'); await new Promise(r=>setTimeout(r,600));
      const leaf=t=>[...dlg.querySelectorAll('*')].find(el=>el.childElementCount===0&&el.textContent.trim()===t);
      const inputNear=t=>{const l=leaf(t);if(!l)return null;let p=l.parentElement;for(let i=0;i<3&&p;i++){const inp=p.querySelector('input:not([class*=original])');if(inp)return inp;p=p.parentElement;}return null;};
      const xIn=inputNear('X ='); if(xIn) setVal(xIn, ${JSON.stringify(CFG.reportX)});
      clickRadio(${JSON.stringify(CFG.reportBehavior)}); await new Promise(r=>setTimeout(r,400));
      const maxIn=inputNear('最大金额(不包含)'); if(maxIn) setVal(maxIn, ${JSON.stringify(CFG.reportMax)});
      const rl=leaf('回传比例'); let scope=rl; for(let i=0;i<4&&scope;i++){if(scope.querySelector&&scope.querySelector('.el-select'))break;scope=scope.parentElement;}
      const sel=scope&&scope.querySelector('.el-select');
      if(sel){ fire(sel.querySelector('.el-select__wrapper')||sel); await new Promise(r=>setTimeout(r,700));
        const opt=[...document.querySelectorAll('.el-select-dropdown__item')].filter(o=>o.offsetParent!==null).find(o=>o.textContent.trim().startsWith(${JSON.stringify(CFG.ratio)}));
        if(opt) opt.click(); await new Promise(r=>setTimeout(r,400));
        const si=sel.querySelector('.el-select__input'); if(si&&si.value){setVal(si,'');si.blur();} }
      return 'filled';
    })()`);
    step('回传配置填写'); await shot('04_按链接回传配置');
    await ev(`(() => { const dlg=[...document.querySelectorAll('.el-overlay-dialog')].find(d=>d.offsetHeight>0&&d.innerText.includes('按链接配置回传')); [...dlg.querySelectorAll('button')].find(b=>b.textContent.replace(/\\s/g,'')==='确定').click(); return 1; })()`);
    await waitFor(`![...document.querySelectorAll('.el-overlay-dialog')].some(d=>d.offsetHeight>0&&d.innerText.includes('按链接配置回传'))`, '回传弹窗关闭');
    step('回传确认');
  }

  // 步骤9 充值配置：按标号后缀 -(mark) 选模板
  await ev(`(() => {
    const row=[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].find(tr=>tr.innerText.includes(${JSON.stringify(search.title)}));
    [...row.querySelectorAll('button, a, span')].find(e=>e.textContent.trim()==='充值配置').click(); return 1;
  })()`);
  await waitFor(`[...document.querySelectorAll('.el-overlay-dialog')].some(d=>d.offsetHeight>0&&d.innerText.includes('充值配置'))`, '充值配置弹窗');
  const tpl = await ev(`(async () => {
    const fire=el=>{for(const t of ['pointerdown','mousedown','pointerup','mouseup','click'])el.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));};
    const dlg=[...document.querySelectorAll('.el-overlay-dialog')].find(d=>d.offsetHeight>0&&d.innerText.includes('充值配置'));
    const sel=dlg.querySelector('.el-select');
    fire(sel.querySelector('.el-select__wrapper')||sel);
    await new Promise(r=>setTimeout(r,700));
    // ⚠️ 不能用 -(N) 后缀匹配：「全局默认充值模板-(1)」也会命中；必须按标号→模板全名前缀
    const tplName={1:'父-【中短大额】品精组专用',2:'父-【超短大额】品精组专用'}[${mark}];
    const opt=[...document.querySelectorAll('.el-select-dropdown__item')].filter(o=>o.offsetParent!==null).find(o=>o.textContent.trim().startsWith(tplName));
    if(!opt) return 'no-option';
    opt.click(); await new Promise(r=>setTimeout(r,500));
    const si=sel.querySelector('.el-select__input'); if(si&&si.value){const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;s.call(si,'');si.dispatchEvent(new Event('input',{bubbles:true}));si.blur();}
    await new Promise(r=>setTimeout(r,300));
    return sel.innerText.trim();
  })()`);
  if (tpl === 'no-option') throw new Error('充值模板选项缺失（标号 ' + mark + '）');
  step('充值模板选中'); await shot('05_充值配置');
  await ev(`(() => { const dlg=[...document.querySelectorAll('.el-overlay-dialog')].find(d=>d.offsetHeight>0&&d.innerText.includes('充值配置')); [...dlg.querySelectorAll('button')].find(b=>b.textContent.replace(/\\s/g,'')==='确定').click(); return 1; })()`);
  await waitFor(`![...document.querySelectorAll('.el-overlay-dialog')].some(d=>d.offsetHeight>0&&d.innerText.includes('充值配置'))`, '充值弹窗关闭');
  step('充值确认');

  // 终态回查（重载列表拿最新模板名称/回传状态）
  await send('Page.navigate', { url: CFG.baseUrl + '/link/list' });
  await waitFor(`[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].some(tr => tr.innerText.includes(${JSON.stringify(search.title)}))`, '终态列表');
  linkInfo = await ev(`(() => {
    const heads=[...document.querySelectorAll('.el-table__header-wrapper th')].map(t=>t.innerText.trim());
    const row=[...document.querySelectorAll('.el-table__body-wrapper tbody tr')].find(tr=>tr.innerText.includes(${JSON.stringify(search.title)}));
    const tds=[...row.querySelectorAll('td')].map(td=>td.innerText.replace(/\\n+/g,' ').trim());
    const pick=n=>{const i=heads.indexOf(n);return i>=0?tds[i]:undefined;};
    return { 链接ID: pick('链接ID'), 创建时间: pick('创建时间'), 模板名称: pick('模板名称'), 按链接回传: pick('按链接回传') };
  })()`);
  step('终态回查');

  // 命名码 txt（2026-09-28 用户指定格式）：B=纯书名，F=链接ID，PF 按标号 1=中短 2=超短
  const pf = '中短'; // 命名码PF固定中短(作者2026-09-28口径:中短=中篇短文,与标号无关;标号只决定充值模板)
  const code = `【T${holder()}-B${ncBook(search.title)}-P宜阅-PF${pf}-E${edan('yiyue')}-FG${linkInfo && linkInfo.链接ID ? linkInfo.链接ID : ''}】`;
  // 2026-09-28 用户追加：第二行起始付费章节
  // 命名码三行（2026-10-01 作者裁决：引擎号退场，改指令制随批下发）
  fs.writeFileSync(path.join(shotDir, '命名码.txt'), code + `\n起始付费章节：（${chapters.pay}）页\n标号：（${mark}）`);
  step('命名码');

  fs.rmSync(TMP, { recursive: true, force: true });
  const totalMs = Date.now() - t0All;
  const summary = { success: true, book: search.title, folder: shotDir, total: search.total, chapters, diff, mark, remark, confirmResult, linkInfo, totalMs, timings };
  fs.writeFileSync(path.join(PROJ, 'logs', `runner_${Date.now()}.json`), JSON.stringify(summary, null, 2));
  //  stdout 一行摘要省上下文（2026-09-29）；完整 JSON 在 logs/runner_*.json
  console.log(`完成: ${summary.book} | 链接${summary.linkInfo?.['链接ID']} | 标号${summary.mark} | 章${summary.chapters.total}/付费${summary.chapters.pay}/差${summary.diff} | 模板${summary.linkInfo?.['模板名称']} | 回传${summary.linkInfo?.['按链接回传']} | ${summary.totalMs}ms | ${summary.folder}`);
  // 网关契约 JSON（V3.2 B1，2026-10-12）：命名码/推广ID/推广链接/首个付费章/标号，一行给 gateway.parseL1Output
  console.log(JSON.stringify({ 命名码: code, 推广ID: (linkInfo && linkInfo['链接ID']) || '', 推广链接: '', 首个付费章: chapters.pay, 标号: mark, 书名: search.title }));
  ws.close();
  // 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退
  process.stdout.write('', () => process.exit(0));
}

main().catch(async e => {
  try { await shot('99_failure_' + timings.length); } catch {}
  const out = { success: false, error: String(e.message || e), atStep: timings[timings.length - 1]?.step, totalMs: Date.now() - t0All, timings };
  fs.writeFileSync(path.join(PROJ, 'logs', `runner_fail_${Date.now()}.json`), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  process.exit(1);
});
