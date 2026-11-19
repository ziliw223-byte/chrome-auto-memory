#!/usr/bin/env node
// tt-free1.mjs —— L5 平台免费内容 · API 提交跑手（2026-11-11 作者批「L5 多加一块操作面板·走 API」）
// 设计=docs/superpowers/specs/2026-11-11-L5平台免费内容面板-design.md（§7 契约=ttclip bundle chunk-28b79ddc 静态解码零猜）
//
// 流程: 连 9231 → 登录判定 → platform_book_list 按书名搜书（精确匹配）→ platform_book_Chapter_content 取正文
//       → buildBookText 截断（番茄 40% 字数 / 其余 5000-6000-7000 档）→ makeFileName 组任务名
//       → 预检 clip_video_list 同名幂等（已存在=复用，绝不重复建任务）
//       → POST /v1/clip/input_text_upload（与自定义内容同一接口；file=正文自动生成的 txt）
//       → 回查裁决（任务行出现才 exit 0）
//
// env（TT_FREE_* 前缀；全部必填除注明）:
//   TT_FREE_NAME      主体名（如 子龙；拼进文件名首段）
//   TT_FREE_BOOK      书名（真书名；按它搜平台内容库）
//   TT_FREE_PLATFORM  平台 id：qimao|dianzhong|jiuzhou|fanqie（tt-free-lib FREE_PLATFORMS）
//   TT_FREE_BOOK_ID   可选：钉选 book_id（跳过按名搜索）
//   TT_FREE_DECO/SCRO 解压/滚屏条数 0-10 整数
//   TT_FREE_MUSIC     音乐组合（逗号路径，如 女频,现代,爽,轻松活泼；须为 tt-free-lib 预设叶子）
//   TT_FREE_IMAGE     滚屏背景图组合（如 女频,现代,虐；须为预设叶子）
//   TT_FREE_SUBMIT=0  只回查不提交（未选「生成」阶段；任务必须已存在否则 exit 5）
//   TT_FREE_DRY=1     零写入冒烟：搜书+取正文+组名+预检，打印载荷契约，不 POST 不回查裁决
//   TT_FREE_DUMP      落盘目录（可选，2026-11-12 作者令「生成视频之前拿到页面提供的 txt」）：
//                     组完任务名即把提交用 txt 写到 <目录>/<file_name>；配 TT_FREE_DRY=1 = 纯拿 txt 零写入零建任务
//   TT_PORT           缺省 9231
// 契约: stdout 单行 JSON {runner,ok,task_name,file_name,book_id,submitted,words,truncated,dump}；进度日志全在 stderr
// 退出码: 0 成功 / 2 用法错·接口传输异常 / 3 登录失效 / 4 字段未命中（平台未知·预设非法；同名多本 2026-11-13 起改取返回序第一本，不再 exit 4）/ 5 平台无此书（走回退链）/ 6 正文空 / 7 待裁决（任务态不确定，禁回退禁重跑——2026-11-13 修根）
//         / 5 内容库无此书·回查未命中 / 6 正文为空
// 红线: 非 0 禁重跑（防重复建任务）；同名预检命中=复用零写入；凭据不读不打印。
import { platNorm } from './tt-norm.mjs';
import { isTransport, loginDecision, retryTransport, sleep } from './tt5-net.mjs';
import { ensureTtclipLogin } from './ttclip-autologin.mjs';   // 2026-11-13 作者令：ttclip 无滑块 → 登录自愈
import { logx } from './logx.mjs';
import { ladderQueries, pickVariant } from './tt-free-ladder.mjs';   // 2026-11-14 变体前缀阶梯（搜书兜底，纯函数）
import fs from 'node:fs';
import path from 'node:path';
import {
  FREE_PLATFORMS, FREE_MUSIC_PRESETS, FREE_IMAGE_PRESETS, FREE_BACK_VIDEO,
  isMusicPreset, isImagePreset, musicPath, imagePath, makeFileName, buildBookText,
} from './tt-free-lib.mjs';

const E = k => (process.env[k] || '').trim();
// 主体名尾部 -/空白 归一（作者口径「名称=主体名加-」两种填法都收：填 子龙 / 子龙- 同落 子龙-书名-…，防平台 UI 同书不同名双任务）
const NAME = E('TT_FREE_NAME').replace(/[-\s]+$/, '');
const BOOK = E('TT_FREE_BOOK'), PLATFORM = E('TT_FREE_PLATFORM');
const BOOK_ID = E('TT_FREE_BOOK_ID');
const TASK_NAME_OVERRIDE = E('TT_FREE_TASK_NAME');   // 续跑：沿用上批任务名（跨日续跑防 yymmdd 变日新建任务）
const DECO = Number(E('TT_FREE_DECO') || ''), SCRO = Number(E('TT_FREE_SCRO') || '');
const MUSIC = musicPath(E('TT_FREE_MUSIC')), IMAGE = imagePath(E('TT_FREE_IMAGE'));
const SUBMIT = process.env.TT_FREE_SUBMIT !== '0';
const DRY = process.env.TT_FREE_DRY === '1';
const DUMP = E('TT_FREE_DUMP');   // 落盘目录（空=不落盘）
const PORT = process.env.TT_PORT || '9231';

// submit_result 事件=deriveStatus 的 t0 真源（缺它 → 批末无 submit 事件的书被判「未提交」失败）；仅任务名已知后才记
let BOOK_KEY = null;   // = 文件名（含 .txt），与 state.books 条目同值
const die = (code, msg) => {
  if (BOOK_KEY && code !== 0) logx('submit_fail', { txt: BOOK_KEY, error: String(msg || '').slice(-400) });
  console.error(msg); process.exit(code);
};
if (!NAME || !BOOK) die(2, '用法: TT_FREE_NAME/TT_FREE_BOOK/TT_FREE_PLATFORM/TT_FREE_DECO/TT_FREE_SCRO/TT_FREE_MUSIC/TT_FREE_IMAGE 必填');
if (!FREE_PLATFORMS.some(p => p.id === PLATFORM)) die(4, `平台未知: ${PLATFORM}（白名单: ${FREE_PLATFORMS.map(p => p.id).join('/')}）`);
if (!Number.isInteger(DECO) || DECO < 0 || DECO > 10 || !Number.isInteger(SCRO) || SCRO < 0 || SCRO > 10) die(2, `解压/滚屏须为 0-10 整数: ${E('TT_FREE_DECO')}/${E('TT_FREE_SCRO')}`);
if (!isMusicPreset(MUSIC)) die(4, `音乐组合非预设叶子: ${MUSIC}（共 ${FREE_MUSIC_PRESETS.length} 档预设）`);
if (!isImagePreset(IMAGE)) die(4, `滚屏背景图组合非预设叶子: ${IMAGE}（共 ${FREE_IMAGE_PRESETS.length} 档预设）`);

// ── CDP 通道（同 tt-api5：页面同源 fetch，Authorization=admin-pro-token + V 头）──
const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
const tab = pages.find(p => (p.url || '').includes('ttclip.onefun.cc')) || pages[0];
if (!tab) die(2, `${PORT} 无 ttclip 页面`);
if ((tab.url || '').includes('/login')) {
  const al = await ensureTtclipLogin(PORT, (...a) => console.error(...a));
  if (!al.ok) die(3, `ttclip 登录失效（#/login）且自愈失败: ${al.why}`);
  console.error(`[tt-free1] 登录自愈成功（${al.action}）`);
}
const ws = new WebSocket(tab.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } } catch {} };
ws.onerror = () => { for (const [, r] of pend) r({ __err: true }); pend.clear(); };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, 60000); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };

const ttFetch = (url, optsJson) => ev(`(async () => {
  try {
    const headers = { 'V': '1.0.2', 'Accept': 'application/json, text/plain, */*' };
    let tok = '';
    try { tok = localStorage.getItem('admin-pro-token') || ''; } catch (e) { return JSON.stringify({ err: 'localStorage-denied: ' + String(e) }); }
    if (tok) headers['Authorization'] = tok;
    const opts = ${optsJson || '{}'};
    opts.headers = Object.assign(headers, opts.headers || {});
    opts.credentials = 'include';
    const r = await fetch(${JSON.stringify(url)}, opts);
    const t = await r.text();
    return JSON.stringify({ http: r.status, body: (() => { try { return JSON.parse(t); } catch (e) { return t.slice(0, 500); } })() });
  } catch (e) { return JSON.stringify({ err: String(e) }); }
})()`);

const postJson = (url, data) => ttFetch(url, `{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(data))} }`);
const parseResp = (raw, what) => {
  let j = {}; try { j = JSON.parse(raw || '{}'); } catch { j = { err: 'non-json: ' + String(raw).slice(0, 200) }; }
  if (isTransport(j)) throw new Error(`${what}传输异常: ${j.err || 'CDP超时/空响应'}`);
  if (j.body.code !== 200) throw new Error(`${what} code=${j.body.code} ${j.body.msg || j.body.message || ''}`);
  return j.body.data;
};

// ── ① 登录判定（tt5-net 真源：传输层重试后仍败=exit 2，明确业务 code≠200=exit 3）──
const lg = await retryTransport(async () => JSON.parse(await ttFetch('/v1/user/userInfo?requestType=pc') || '{}'), {
  onRetry: (a) => console.error(`  [登录] 第 ${a}/5 次传输重试…`),
});
const dec = loginDecision(lg);
if (dec.action === 'net') die(2, `会话探活网络失败（5 次重试仍不通: ${dec.why}）→ exit 2（瞬断≠登录失效）`);
if (dec.action === 'login') {
  const al = await ensureTtclipLogin(PORT, (...a) => console.error(...a));
  if (al.ok) {
    const lg2 = await retryTransport(async () => JSON.parse(await ttFetch('/v1/user/userInfo?requestType=pc') || '{}'), {});
    const dec2 = loginDecision(lg2);
    if (dec2.action !== 'ok') die(3, `登录失效 code=${dec2.code}（自愈后复探仍失败）`);
    console.error(`[tt-free1] 登录自愈成功（${dec2.user}）`);
  } else die(3, `登录失效 code=${dec.code} 且自愈失败: ${al.why}`);
}
console.error(`[tt-free1] 登录 OK（${dec.user}）· 平台=${PLATFORM} · 书名=${BOOK}`);

// ── ② 搜书（platform_book_list；精确匹配禁猜；翻页至命中/穷尽/10 页）──
let book = null;
let cands = [];   // ②搜出的同名候选（外层声明：③正文空时按序换副本重取，2026-11-14 根治 exit6）
if (BOOK_ID) {
  // 钉选 book_id：仍回查一遍拿 book_name/word_count/book_label（正文与文件名需要）
  // 2026-11-12 RCA（freebatch-20261112-0311-e22d 症状甲 6 本 exit4）：内容库空名全量 total≈10.2 万行，
  //   旧路空名翻页 10 页×100=1000 行硬顶且不跟踪 data.total → 钉选 id 落窗外被误判「钉选失效」。
  //   改：①按名查询优先（与下方非钉选路同参 book_name=BOOK，服务端过滤，跨页收集，
  //        按 String(book_id)===String(BOOK_ID) 精确挑行——禁取第一本）→
  //       ②未中再空名全量兜底（按 data.total 穷尽翻页，cap 50 页，保留逐页行数保护）→
  //       ③仍未中才 die(4) 原文案（附按名候选 id 便于诊断）。非钉选分支/契约/退出码零改动。
  const scanPage = async (body) => {
    const w = await retryTransport(async () => ({ body: { data: await parseResp(await postJson('/v1/clip/platform_book_list', body), '书籍列表') } }), { onRetry: a => console.error(`  [搜书] 列表传输重试 ${a}/5…`) });
    if (!w || w.err || !w.body) die(2, `书籍列表传输异常（5 次重试仍不通，≠无书）: ${JSON.stringify(w).slice(0, 200)}`);
    const data = w.body.data;
    return { list: (data && data.list) || [], total: Number(data && data.total) || 0 };
  };
  const nameCands = [];
  for (let pg = 1; pg <= 50 && !book; pg++) {
    const { list, total } = await scanPage({ page: pg, limit: 100, platform: PLATFORM, book_name: BOOK });
    for (const b of list) if (String(b.book_name || '').trim() === BOOK) nameCands.push(b);
    book = list.find(b => String(b.book_id) === String(BOOK_ID)) || null;
    if (!list.length || list.length < 100 || (total && pg * 100 >= total)) break;
  }
  for (let pg = 1; pg <= 50 && !book; pg++) {
    const { list, total } = await scanPage({ page: pg, limit: 100, platform: PLATFORM, book_name: '' });
    book = list.find(b => String(b.book_id) === String(BOOK_ID)) || null;
    if (!list.length || list.length < 100 || (total && pg * 100 >= total)) break;
  }
  if (!book) die(4, `TT_FREE_BOOK_ID=${BOOK_ID} 在平台内容库未找到（钉选失效，停问禁猜）${nameCands.length ? `；按名查询同名候选: ${nameCands.map(b => `book_id=${b.book_id}`).join(' / ')}` : ''}`);
} else {
  // 2026-11-13 间歇空根治（作者报「平台能找到却报无书」；DRY 实证同书可搜到）：
  //   0 精确命中且近似候选也空 = 平台瞬时空返回 → 8s 后整轮重搜 1 次，仍空才 die(5)（真无书走回退链）。
  //   同名多本取第一本（作者令 2026-11-13）与 TT_FREE_BOOK_ID 钉选分支均不变。
  cands = [];   // （外层声明，见 ② 头）
  for (let attempt = 0; ; attempt++) {
    cands = [];
    const prefixCands = [];   // 2026-11-13 作者令「取第一个」安全落地：书单名=平台全名前缀（截断名）的候选
  for (let pg = 1; pg <= 10; pg++) {
    const w = await retryTransport(async () => ({ body: { data: await parseResp(await postJson('/v1/clip/platform_book_list', { page: pg, limit: 100, platform: PLATFORM, book_name: BOOK }), '书籍列表') } }), { onRetry: a => console.error(`  [搜书] 列表传输重试 ${a}/5…`) });
    if (!w || w.err || !w.body) die(2, `书籍列表传输异常（5 次重试仍不通，≠无书）: ${JSON.stringify(w).slice(0, 200)}`);
    const data = w.body.data;
    const list = (data && data.list) || [];
    for (const b of list) {
      const n = String(b.book_name || '').trim();
      if (n === BOOK) cands.push(b);
      else if (n.startsWith(BOOK)) prefixCands.push(b);   // 截断名前缀命中（如 书单《枝头无旧暖》→《枝头无旧暖，此去不相逢》）
    }
    if (cands.length > 1) break;
    const total = Number(data && data.total) || 0;
    if (!list.length || (total && pg * 100 >= total) || list.length < 100) break;
  }
    // 精确 0 命中 → 前缀候选提升为命中（取第一本；作者令 2026-11-13 的安全落地——前缀=同书截断名，不猜非前缀模糊）
    if (!cands.length && prefixCands.length) {
      cands.push(prefixCands[0]);
      console.error(`  [搜书] 精确 0 命中 → 前缀命中《${String(prefixCands[0].book_name).trim()}》取第一本（书单名为截断名；共 ${prefixCands.length} 个前缀候选）`);
    }
    if (cands.length || attempt >= 1) break;
    console.error(`  [搜书] 0 精确命中且无近似候选 → 8s 后重搜（第 ${attempt + 1}/1 次，防平台瞬时空返回误判）`);
    await new Promise(r => setTimeout(r, 8000));
  }
    if (cands.length > 1) {
      // 2026-11-13 作者令「同名多本固定选第一个」（同知乎 zh-api 2026-10-16 作者令 / 边锋 sw-api 取第一本并打印候选口径）：
      //   缺省取平台返回序第一本 + 全部候选 book_id/字数 stderr 留痕；TT_FREE_BOOK_ID 钉选仍最高优先（本分支只在未钉选时走）
      //   旧口径「同名多本 die(4) 禁猜」废除（free 队列 exit4 只标该本失败、不熔停，但要人手钉 id 才能过 → 作者令改为直接取第一本）
      console.error(`  [搜书] 同名多本 ${cands.length} 本 → 取返回序第一本（作者令 2026-11-13）；候选: ${cands.map(b => `book_id=${b.book_id}(${b.word_count ?? '-'}字)`).join(' / ')}`);
    }
  // 2026-11-14 作者令「根治人工有书跑手找不到」：变体前缀阶梯（服务端=前缀匹配；唯一候选+编辑距离≤3 才取，禁猜）
  if (!cands.length) {
    for (const pfx of ladderQueries(BOOK)) {
      try {
        const d = await parseResp(await postJson('/v1/clip/platform_book_list', { page: 1, limit: 100, platform: PLATFORM, book_name: pfx }), '书籍列表');
        const hit = pickVariant((d && d.list) || [], BOOK, pfx);
        if (hit) { cands = [hit]; console.error(`  [搜书] 变体前缀命中《${String(hit.book_name).trim()}》（前缀「${pfx}」唯一候选·编辑距离≤3）`); break; }
      } catch { /* 阶梯查询失败不阻断 die(5) 诊断 */ }
    }
  }
  if (!cands.length) {
    // 0 精确命中 → 打候选帮助定位（不猜不取模糊）
    let sample = [];
    try { const d2 = await parseResp(await postJson('/v1/clip/platform_book_list', { page: 1, limit: 10, platform: PLATFORM, book_name: BOOK }), '书籍列表'); sample = ((d2 && d2.list) || []).map(b => b.book_name); } catch {}
    // 2026-11-13 诊断打点（qimao/dz/jz 全线 0 命中 RCA）：空名查平台库总条数+样本 →
    //   total=0 → 库空（账号权限/平台侧）；total>0 有样本 → 库有书但无本书（书不在该平台）
    let libTotal = null, libSample = [];
    try { const d3 = await parseResp(await postJson('/v1/clip/platform_book_list', { page: 1, limit: 10, platform: PLATFORM, book_name: '' }), '书籍列表'); libTotal = d3 && d3.total; libSample = ((d3 && d3.list) || []).slice(0, 3).map(b => String(b.book_name || '').slice(0, 18)); } catch {}
    die(5, `内容库无此书: 《${BOOK}》（平台=${PLATFORM}；平台库total=${libTotal == null ? '?' : libTotal} 库样本=${libSample.length ? libSample.join(' / ') : '空'}）${sample.length ? `；近似候选: ${sample.join(' / ')}` : ''}；已试变体前缀阶梯`);
  }
  book = cands[0];
}
console.error(`  [搜书] 命中 book_id=${book.book_id} 《${book.book_name}》 label=${book.book_label || book.category || book.book_type || book.label || '-'} words=${book.word_count ?? '-'}`);

// ── ③ 取正文 + 截断（bundle loadBookText 语义；番茄按 word_count 40%）──
// 2026-11-14 作者令根治 exit6（正文为空定格；本批 27 本全番茄、多本实为同名多本取到空副本）：
//   首本文本空 → 不再一锤定音，按② 搜出的候选序逐本换 book_id 重取正文，全部候选仍空才 die(6)（附已试 id）。
//   精确同名多本 → 换本后 book_name 不变、任务名不变；钉选 TT_FREE_BOOK_ID / 单候选 → 行为与旧口径一致。
//   正文空只在真提交时致命；SUBMIT=0（只回查任务名/轮询）不依赖正文，不因此停、也不遍历候选。
const candList = cands.length ? cands : [book];
let content = null, text = '', truncated = false;
const triedIds = [];
for (let ci = 0; ci < candList.length; ci++) {
  const b = candList[ci];
  if (ci > 0) console.error(`  [正文] 首本文本空 → 换同名候选 book_id=${b.book_id}（${b.word_count ?? '-'}字）重取（${ci + 1}/${candList.length}）`);
  const wC = await retryTransport(async () => ({ body: { data: await parseResp(await postJson('/v1/clip/platform_book_Chapter_content', { book_id: b.book_id, platform: PLATFORM }), '正文获取') } }), { onRetry: a => console.error(`  [正文] 传输重试 ${a}/5…`) });
  if (!wC || wC.err || !wC.body) die(2, `正文获取传输异常（5 次重试仍不通，≠正文空）: ${JSON.stringify(wC).slice(0, 200)}`);
  content = wC.body.data;
  const r = buildBookText(content, PLATFORM, Number(b.word_count) || 0);
  text = r.text; truncated = r.truncated;
  triedIds.push(String(b.book_id));
  if (text) {
    if (ci > 0) { book = b; console.error(`  [正文] 换本命中 book_id=${b.book_id} 《${String(b.book_name).trim()}》（第一本正文空，取第 ${ci + 1} 本）`); }
    break;
  }
  if (!SUBMIT) break;   // 只回查档：content 已拿到即可（即便空），不遍历候选
}
if (!text && SUBMIT) die(6, `正文为空（平台返回空章节/归一后无内容）；已试候选 ${triedIds.length} 本: ${triedIds.join(' / ')}`);
if (!text) console.error('  [正文] 空（只回查档，不阻断）');
console.error(`  [正文] ${Array.from(text).length} 字${truncated ? '（原文超长已截取）' : ''}`);
// DRY 取证（2026-11-11「视频只有几秒」RCA）：打印平台返回结构与文本预览，定位「66 字」是平台少回还是解析错位
if (DRY) {
  const shape = o => Array.isArray(o) ? `array(${o.length})` : (o && typeof o === 'object' ? `object{${Object.keys(o).slice(0, 12).join(',')}}` : `${typeof o}:${String(o).slice(0, 40)}`);
  console.error(`  [取证] content 形态=${shape(content)}`);
  if (Array.isArray(content)) content.slice(0, 3).forEach((c, i) => console.error(`  [取证] ch[${i}]=${shape(c)} 首120字=${JSON.stringify((typeof c === 'string' ? c : JSON.stringify(c)).slice(0, 120))}`));
  else if (content && typeof content === 'object') for (const k of Object.keys(content).slice(0, 6)) console.error(`  [取证] content.${k}=${shape(content[k])}`);
  console.error(`  [取证] text 首300字=${JSON.stringify(text.slice(0, 300))}`);
}

// ── ④ 文件名与任务名（bundle makeFileName；任务名=去 .txt 的 stem，平台按文件名落任务）──
// 续跑（TT_FREE_TASK_NAME）：沿用上批任务名，跨日续跑不因 yymmdd 变日新建任务（同名预检幂等）
const fileName = TASK_NAME_OVERRIDE
  ? (TASK_NAME_OVERRIDE.endsWith('.txt') ? TASK_NAME_OVERRIDE : TASK_NAME_OVERRIDE + '.txt')
  : makeFileName(NAME, book.book_name, new Date(), book.book_label || book.category || book.book_type || book.label || '');
BOOK_KEY = fileName;
const taskStem = fileName.replace(/\.txt$/i, '');
console.error(`  [任务名] ${taskStem}${TASK_NAME_OVERRIDE ? '（续跑沿用）' : ''}`);

// ── ④.5 落盘（TT_FREE_DUMP，2026-11-12 作者令「生成视频之前拿到页面提供的 txt」）──
// 在预检/提交之前写盘：配 TT_FREE_DRY=1 即「页面提供的 txt」拿到手且零建任务零生成视频
let dumpPath = '';
if (DUMP) {
  try {
    fs.mkdirSync(DUMP, { recursive: true });
    dumpPath = path.join(DUMP, fileName);
    fs.writeFileSync(dumpPath, text, 'utf8');
    console.error(`  [落盘] ${dumpPath}（${Array.from(text).length} 字${truncated ? '，原文超长已截取' : ''}）`);
  } catch (e) { die(2, `落盘失败（${DUMP}/${fileName}）: ${String(e)}`); }
}

// ── ⑤ 预检（同名任务已存在=复用零写入；platNorm 两侧同口径）──
const fetchRows = async () => {
  const q = async name => {
    const raw = await ttFetch(`/v1/clip/clip_video_list?page=1&limit=50&task_name=${encodeURIComponent(name)}&task_type=&status=&start_time=&end_time=&requestType=pc`);
    const j = JSON.parse(raw || '{}');
    if (isTransport(j)) throw new Error(`列表查询传输异常: ${j.err || 'CDP超时/空响应'}`);
    if (j.body.code !== 200) throw new Error(`列表查询 code=${j.body.code} ${j.body.msg || ''}`);
    return j.body.data?.list || [];
  };
  const base = platNorm(taskStem);
  // 2026-11-12 RCA 症状乙（freebatch-20261112-0311-e22d）：移植 tt-run5.mjs fetchTaskRows 的「0 行兜底查询」——
  //   平台前缀/改写口径不稳时 q(base) 会 0 行假阴性（2026-11-10 EXPIIENCE 同族病史）。
  const pfx = platNorm(NAME) + '-';
  const tail = base.startsWith(pfx) ? base.slice(pfx.length) : base.replace(/^[^-]+-\d{8}-/, '');
  const qRetry = async name => {
    let list = null, lastErr = null;
    for (let a = 1; a <= 3; a++) {
      try { list = await q(name); lastErr = null; break; } catch (e) { lastErr = e; console.error(`  [预检] 第 ${a}/3 次查询失败: ${e.message} → 退避重试`); await sleep(1200 * a); }
    }
    if (lastErr) throw lastErr;
    return list;
  };
  let list = await qRetry(base);
  if (!list.length && tail && tail !== base) {
    console.error(`  [预检] q(base)=0 行 → 0 行兜底查询 tail=${tail}`);
    list = await qRetry(tail);
  }
  return list.filter(x => { const n = platNorm(x.task_name); return n === base || n.startsWith(base + '-') || n.endsWith('-' + base); });
};
// retryTransport 判定真源=isTransport（查 .body）→ 裸数组会被误判传输错误空转 5 轮，故包 {body:rows} 再解包
let rowsWrap = await retryTransport(async () => ({ body: { list: await fetchRows() } }), { onRetry: a => console.error(`  [预检] 传输重试 ${a}/5…`) });
if (isTransport(rowsWrap) || !Array.isArray(rowsWrap.body?.list)) die(2, `预检列表传输异常: ${JSON.stringify(rowsWrap).slice(0, 200)}`);
let rows = rowsWrap.body.list;
const existed = rows.length > 0;
if (existed) console.error(`  [预检] 同名任务已存在 ${rows.length} 行（${rows.map(r => platNorm(r.task_name) + '[' + r.status + ']').join(' | ')}）→ 复用，不重复提交`);

// ── ⑥ 载荷契约打印（DRY / 提交前留痕）──
const LABELS = { deco_music_label: MUSIC, scro_music_label: MUSIC, back_image_label: IMAGE, back_video_label: FREE_BACK_VIDEO };
console.error(`  [载荷] file=${fileName} task_type=BOTH deco_num=${DECO} scro_num=${SCRO} use_public=ALL`);
for (const [k, v] of Object.entries(LABELS)) console.error(`  [载荷] ${k}=${v}`);
if (DRY) {
  console.error('[tt-free1] DRY 零写入：不提交、不做回查裁决');
  console.log(JSON.stringify({ runner: 'tt-free1', ok: true, dry: true, task_name: taskStem, file_name: fileName, book_id: book.book_id, submitted: 'dry', words: Array.from(text).length, truncated, ...(dumpPath ? { dump: dumpPath } : {}) }));
  process.exit(0);
}
if (!SUBMIT && !existed) die(5, `未选「生成」阶段且平台无同名任务（无法回查）: ${taskStem}`);

// ── ⑦ 提交（唯一写点；同名已存在=跳过；页面同源 multipart，契约=input_text_upload）──
let submitted = 'reused';
if (SUBMIT && !existed) {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  const upRaw = await ev(`(async () => {
    try {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('file', new File([bytes], ${JSON.stringify(fileName)}, { type: 'text/plain' }));
      fd.append('task_type', 'BOTH');
      fd.append('deco_num', ${JSON.stringify(DECO)});
      fd.append('scro_num', ${JSON.stringify(SCRO)});
      fd.append('use_public', 'ALL');
      const labels = ${JSON.stringify(LABELS)};
      for (const k in labels) fd.append(k, labels[k]);
      const headers = { 'V': '1.0.2', 'Accept': 'application/json, text/plain, */*' };
      const tok = localStorage.getItem('admin-pro-token') || '';
      if (tok) headers['Authorization'] = tok;
      const r = await fetch('/v1/clip/input_text_upload', { method: 'POST', headers, credentials: 'include', body: fd });
      const t = await r.text();
      return JSON.stringify({ http: r.status, body: (() => { try { return JSON.parse(t); } catch (e) { return t.slice(0, 500); } })() });
    } catch (e) { return JSON.stringify({ err: String(e) }); }
  })()`);
  let up = {}; try { up = JSON.parse(upRaw || '{}'); } catch {}
  if (up.err) die(2, `提交传输异常: ${up.err}`);
  const ub = up.body || {};
  console.error(`  [提交] http=${up.http} code=${ub.code} total=${ub.data?.total} success=${ub.data?.success_count} fail=${ub.data?.fail_count} msg=${ub.msg || ub.message || ''}`);
  if (Number(ub.code) === 50000 && String(ub.msg || ub.message || '').includes('同名文件已存在')) {
    // 2026-11-12 RCA 症状乙：08:38 已把同名 txt 落进平台文件库、任务行按原名查不到 → 10:23 误判「无同名任务」
    //   重传撞文件库同名闸 code=50000。改为「转接管回查」：零重传零重建；查到=复用（走回查裁决），查不到=停问。
    console.error(`  [提交] code=50000 同名文件已存在 → 转接管回查（零重传零重建）`);
    let taken = [];
    for (let a = 1; a <= 5; a++) {
      await sleep(2000);
      try {
        const w = await retryTransport(async () => ({ body: { list: await fetchRows() } }), { onRetry: x => console.error(`  [接管回查] 传输重试 ${x}/5…`) });
        taken = (isTransport(w) || !Array.isArray(w.body?.list)) ? [] : w.body.list;
      } catch (e) { console.error(`  [接管回查] 第 ${a}/5 次异常: ${e.message}`); }
      if (taken.length) break;
    }
    if (!taken.length) die(7, `同名文件已在但任务行未查到（待裁决，禁重传禁回退）: ${taskStem}`);   // 2026-11-13 修根：原 die(5) 被引擎当「无此书」换平台→假「四平台均无」（xyj《关系户》实锤）
    console.error(`  [接管回查] ✅ 命中 ${taken.length} 行 → 复用不重传`);
    submitted = 'reused';
  } else if (ub.code !== 200 || (ub.data && ub.data.fail_count > 0)) die(2, `提交失败（code=${ub.code} fail=${ub.data?.fail_count}）——禁重跑，防重复建任务`);
  submitted = 'created';
}

// ── ⑦.5 回查裁决（提交后任务行必须出现；5×2s 退避；未命中=exit 5 禁重跑）──
rows = [];
for (let a = 1; a <= 5; a++) {
  await sleep(2000);
  try {
    const w = await retryTransport(async () => ({ body: { list: await fetchRows() } }), { onRetry: x => console.error(`  [回查] 传输重试 ${x}/5…`) });
    rows = (isTransport(w) || !Array.isArray(w.body?.list)) ? [] : w.body.list;
  } catch (e) { console.error(`  [回查] 第 ${a}/5 次异常: ${e.message}`); continue; }
  if (rows.length) break;
}
if (!rows.length) die(7, `回查未命中（任务行未出现，禁重跑防重复建任务，禁回退）: ${taskStem}`);   // 2026-11-13 同修根：任务在本平台已建，die(5) 回退=跨平台重复建
console.error(`  [回查] ✅ 命中 ${rows.length} 行: ${rows.map(r => platNorm(r.task_name) + '[' + r.status + ']').join(' | ')}`);

// submit_result=deriveStatus t0 真源（reused 也记：续跑/幂等复用同样代表「已提交」，否则耗时与生成态失真）
logx('submit_result', { txt: fileName, task: taskStem, submitted, book_id: book.book_id });
console.log(JSON.stringify({ runner: 'tt-free1', ok: true, task_name: taskStem, file_name: fileName, book_id: book.book_id, submitted, words: Array.from(text).length, truncated, ...(dumpPath ? { dump: dumpPath } : {}) }));
process.exit(0);
