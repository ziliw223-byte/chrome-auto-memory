// runner/l5-status.mjs —— L5 素材上传面板 · 状态真值库（2026-11-06 作者拍板「乙案」配套）
// 真值源只有两个，零新造埋点：
//   ① runner/tmp/l5-state.json —— tt5-orch.mjs / tt5-retry.mjs 写的编排状态（参数/阶段/半份路径/错误原文）
//   ② logs/<YYYYMMDD>.jsonl    —— logx 结构化事件（TT_RUN_ID 合流：submit_result/dry_poll/dl_ok/up_file/check_hit…）
// 纪律: 删除仅当回查全过（cleanupHalf/finalizeIfDone 只由跑手在 cl-upload exit 0 且全书成功后调用）；凭据禁碰；日志只读。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');                       // chrome-auto-memory
export const STATE_PATH = path.join(HERE, 'tmp', 'l5-state.json');
// 2026-11-10 项2 暂停键：面板写此标记后再发 SIGTERM → 编排判为「暂停」（绿态）而非「停止」（红态）
export const PAUSE_FLAG = path.join(HERE, 'tmp', 'l5-pause.flag');
export const LOCK_PATH = path.join(HERE, 'tmp', 'l5-orch.lock');
const LOG_DIR = process.env.TT_LOG_DIR || path.join(ROOT, 'logs');
const isWin = process.platform === 'win32';
// 2026-11-11 机器D 接入根治（L5 面板报「目录不存在: /mnt/c/Users/lenovo/Desktop/text」）：非 win32 原写死机器1 WSL 桌面，
// 电脑D/机器C 等 WSL 机 Windows 用户不同 → 桌面不存在，L5/L6 面板读目录全挂。现按机探测真实 Windows 用户桌面：
// L5_DESKTOP env > win32 homedir > 探测（含 L5 工作目录的桌面优先，其次非空桌面，mtime 决胜）> 旧常量回落（机器1 lenovo 桌面命中即零扰动）。
const LEGACY_DESKTOP = '/mnt/c/Users/lenovo/Desktop';
export function detectDesktop() {
  if (process.env.L5_DESKTOP) return process.env.L5_DESKTOP;
  if (isWin) return path.join(os.homedir(), 'Desktop');
  try {
    const USERS = '/mnt/c/Users';
    const SKIP = /^(all users|default|default user|public|.*appdata.*)$/i;
    const WORKDIRS = ['text', '成功文件夹', '图文素材'];
    const cands = fs.readdirSync(USERS, { withFileTypes: true })
      .filter(d => d.isDirectory() && !SKIP.test(d.name))
      .map(d => path.join(USERS, d.name, 'Desktop'))
      .filter(d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
    const scored = cands.map(d => {
      let s = 0;
      if (WORKDIRS.some(w => fs.existsSync(path.join(d, w)))) s += 4;
      try { if (fs.readdirSync(d).some(n => n !== 'desktop.ini')) s += 1; } catch {}
      let mtime = 0; try { mtime = fs.statSync(d).mtimeMs; } catch {}
      return { d, s, mtime };
    }).sort((a, b) => b.s - a.s || b.mtime - a.mtime);
    if (scored.length && scored[0].s > 0) return scored[0].d;
    if (cands.includes(LEGACY_DESKTOP)) return LEGACY_DESKTOP;
  } catch {}
  return LEGACY_DESKTOP;
}
export const DESKTOP = detectDesktop();

// ── L5 域 profile 路径解析（2026-11-11 机器D/机器C 按客户机构架接入）──
// 口径：env > 机器1 旧档（存在即沿用=零变化）> 客户机构架=仓库根 profile（win32 同名）。
// 9226 旧档=机器1 B 段名 .b-mobgi-profile6；D/C 及 win32 一律 .mobgi-profile6（account.mjs START 正名）。
export function clProfileDir(port) {
  const p = String(port);
  if (p === '9225') return path.join(ROOT, '.mobgi-profile');               // 旧档=ROOT/.mobgi-profile 同值，恒等零变化
  const legacy = '/home/lenovo/chrome-auto-memory/.b-mobgi-profile6';
  return fs.existsSync(legacy) ? legacy : path.join(ROOT, '.mobgi-profile6');
}
export function ttclipProfileDir() {
  const legacy = '/mnt/c/Users/lenovo/Desktop/11111/chrome-auto-memory/.ttclip-profile';
  return fs.existsSync(legacy) ? legacy : path.join(ROOT, '.ttclip-profile'); // 客户机构架=仓库根（account.mjs 9231 正名）
}
// 2026-11-09 作者令「L5 下载素材迁 D 盘」：C 盘只剩几个 G，整批 178 本 ≈130G 必写爆（当日实测 16G→6.9G）。
// 半份下载根目录 = <DL_ROOT>/l5-A|l5-B；临时切回 C 只需设环境变量 L5_DL_ROOT。
// win32（客户机分发适配 2026-11-09）：缺省 D:\L5素材，无 D 盘的机器用 L5_DL_ROOT 指到别的盘。
export const DL_ROOT = process.env.L5_DL_ROOT || (isWin ? 'D:\\L5素材' : '/mnt/d/L5素材');
// ⚠️ 槽位锁**故意留在 C**：与第五阶段 agent 流同前缀（成功文件夹/.slot），跨流全机≤2 并发上传防 ENOMEM；搬走会破互斥。
export const SLOT_PREFIX = path.join(DESKTOP, '成功文件夹', '.slot');
export const STAGE_NAME = '_l5选';                            // 面板暂存子目录（text/_l5选；与 agent 流的 text/_A 互不相扰）
export const DEFAULT_DIR = path.join(DESKTOP, 'text');

// ── 状态文件（原子写） ──
export function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')); } catch { return null; }
}
export function writeState(obj) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    const tmp = STATE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, STATE_PATH);
    return true;
  } catch { return false; }
}

// ── 结果仓库台账（2026-11-07 作者批「运行层与结果仓库互不影响」；按书名去重） ──
export const SHELF_PATH = path.join(HERE, 'tmp', 'l5-shelf.json');
export function readShelf() {
  try { const o = JSON.parse(fs.readFileSync(SHELF_PATH, 'utf8')); return Array.isArray(o) ? o : []; } catch { return []; }
}
export function writeShelf(arr) {
  try {
    fs.mkdirSync(path.dirname(SHELF_PATH), { recursive: true });
    const tmp = SHELF_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Array.isArray(arr) ? arr : [], null, 2));
    fs.renameSync(tmp, SHELF_PATH);
    return true;
  } catch { return false; }
}
// 合并：台账 ∪ 当前批次成功书，按书名去重，当前批次（live）优先
export function mergeShelf(shelf, live) {
  const m = new Map();
  for (const r of shelf || []) if (r && r.name) m.set(r.name, r);
  for (const r of live || []) if (r && r.name) m.set(r.name, r);
  return [...m.values()];
}

// ── 书名提取（2026-11-10 作者批「结果仓库只显示书名，成功失败分开」）──
// 三型结构 = logs/*.jsonl 全量文件名实测（禁凭想象）：
//   P1 平台型: 平台-规格-频-情绪-书名-X码NN-MMDD      （点众-中短-女频-现代言情-春和不负景明-X梁01-0408）
//   P2 书名前置: 书名-X码NN-YYMMDD[-频-时代-情绪]      （恨总比爱容易放下-X卓01-261028-女频-现代-虐文）
//   P3 逗号尾:  书名-01-女频，现代，虐文              （tt-labels 2026-10-24 记录格式；逗号合段整体判词）
// 剥法：先剥副本 (N)/【改】→ 尾部右剥（日期/序号/作者码/频/时代/情绪/规格/平台，含逗号合并段）→ 左剥平台词 → 余段即书名
const T_PLATFORM = new Set(['点众', '七猫', '九州', '九洲', '番茄', '宜阅', '边锋', '掌阅', '知乎', '疯读', '飞卢', '米读', '青果', '话本', '塔读', '纵横', '起点', '晋江', '书旗', '常读', '17k', 'QQ阅读']);
const T_SPEC = new Set(['中短', '超短', '短篇', '中篇', '长篇', '短剧']);
const T_FREQ = new Set(['女频', '男频', '女频现代', '男频现代']);
const T_MOOD = new Set(['现代言情', '古代言情', '年代言情', '都市言情', '民国言情', '玄幻言情', '年代文言情', '年代重生', '现代世情', '现言', '世情', '虐文', '爽文', '虐爽', '现言虐文', '言情虐文', '现代', '年代', '古代', '校园言情', '都市', '校园', '古风', '未来', '科幻', '甜宠', '豪门', '赘婿', '穿越', '重生', '种田', '打脸', '萌宝', '闪婚', '马甲', '战神', '神豪', '宫斗', '宅斗', '悬疑紧张', '轻松活泼']);
const T_VOCAB = new Set([...T_PLATFORM, ...T_SPEC, ...T_FREQ, ...T_MOOD]);
const isVocabSeg = s => T_VOCAB.has(s)
  || (/[,，]/.test(s) && s.split(/[,，]/).map(x => x.trim()).filter(Boolean).every(x => T_VOCAB.has(x)));   // P3 逗号合并段：全部是词才剥（防误伤含逗号书名）
const isTailSeg = s => /^\d{4,6}$/.test(s)          // 日期 YYMMDD(6) / MMDD(4)
  || /^\d{1,2}$/.test(s)                            // 序号 01
  || /^X[一-龥A-Za-z]{1,6}\d{0,2}$/.test(s)         // 作者码 X李 / X爽01（码内可带横杠：X李-01 已被 '-' 切开）
  || isVocabSeg(s);
export function bookTitle(name0) {
  let stem = String(name0 || '').replace(/\.txt$/i, '').trim()
    .replace(/(\s*\(\d+\))+\s*$/, '').replace(/【[^】]*】\s*$/, '').trim();   // 副本 (N) 与【改】
  let segs = stem.split(/[-=＝]/).map(s => s.trim()).filter(Boolean);        // '=' 也当段分隔（实测坏名「古代言情=不辞妄春山」）
  if (!segs.length) return stem;
  while (segs.length > 1 && isTailSeg(segs[segs.length - 1])) segs.pop();   // 右剥尾码/词段
  while (segs.length > 1 && isVocabSeg(segs[0])) segs.shift();              // 左剥平台/规格/频/情绪
  return segs.join('-') || stem;
}
// 台账失败书并入（2026-11-10 项5：失败书入册持久；同名已有成功记录则不覆盖成功）
export function upsertShelfFails(shelf, failed) {
  const arr = Array.isArray(shelf) ? [...shelf] : [];
  const okNames = new Set(arr.filter(x => x && x.status !== 'fail').map(x => x.name));
  const have = new Set(arr.filter(x => x && x.status === 'fail').map(x => x.name));
  for (const f of failed || []) {
    if (!f || !f.name || okNames.has(f.name) || have.has(f.name)) continue;
    arr.push({ name: f.name, title: f.title || bookTitle(f.name), status: 'fail', err: f.err || '失败', fail_stage: f.fail_stage || null, mode: f.mode || undefined, at: new Date().toISOString() });   // 2026-11-12 mode=来源角标（free/txt；undefined 自动不落 JSON）
    have.add(f.name);
  }
  return arr;
}

// ── 执行前磁盘容量预估（2026-11-09 作者令「每次执行前预估，容量不足提醒用户」） ──
// 口径：需要字节 = 书数 × 每本件数(解压+滚屏) × 单件均值；均值优先实测目标目录现役 mp4，无样本用 L5_AVG_MB（缺省 125MB，当日实测 124.7）。
const AVG_MB_DEFAULT = +(process.env.L5_AVG_MB || 125);
function freeBytes(p) {
  let dir = String(p || '/');
  for (let i = 0; i < 6; i++) {
    try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch {}
    const n = path.dirname(dir); if (n === dir) break; dir = n;        // 目录不存在 → 逐级上探到能 statfs 的父目录
  }
  return null;
}
export function estimateDisk(bookCount, perBook, dir = DL_ROOT) {
  let avgMb = AVG_MB_DEFAULT, samples = 0;
  try {
    const names = fs.readdirSync(dir).filter(f => /\.mp4$/i.test(f));
    if (names.length >= 5) {
      let bytes = 0;
      for (const n of names) { try { bytes += fs.statSync(path.join(dir, n)).size; } catch {} }
      if (bytes > 0) { avgMb = bytes / names.length / 1048576; samples = names.length; }
    }
  } catch { /* 目录还没有 → 用缺省均值 */ }
  const books = Math.max(0, +bookCount || 0), per = Math.max(0, +perBook || 0);
  const need = Math.round(books * per * avgMb * 1048576);
  const avail = freeBytes(dir);
  const G = 1073741824;
  return {
    ok: avail == null ? null : avail >= need,                    // null = 目标盘读不到（不阻断）
    dir, books, per, avg_mb: Math.round(avgMb * 10) / 10, samples,
    need_bytes: need, avail_bytes: avail,
    need_gb: Math.round(need / G * 10) / 10,
    avail_gb: avail == null ? null : Math.round(avail / G * 10) / 10,
    short_gb: avail == null ? null : Math.round((need - avail) / G * 10) / 10,
  };
}

// ── 单实例锁（mkdir 原子抢锁；死 pid 陈锁接管；与面板 /api/l5/* 共用） ──
export function lockInfo() {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(LOCK_PATH, 'owner.json'), 'utf8'));
    let alive = false;
    if (o?.pid) {
      try { process.kill(o.pid, 0); alive = true; }
      catch (e) { alive = e?.code === 'EPERM'; }   // EPERM=进程存在但无权限发信号 → 活；ESRCH=不存在 → 死
    }
    return { pid: o?.pid || 0, alive, ts: o?.ts || 0 };
  } catch { return { pid: 0, alive: false, ts: 0 }; }
}
export function acquireLock(selfPid = process.pid) {
  try { fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true }); } catch {}
  for (let i = 0; i < 3; i++) {
    try {
      fs.mkdirSync(LOCK_PATH);
      fs.writeFileSync(path.join(LOCK_PATH, 'owner.json'), JSON.stringify({ pid: selfPid, ts: Date.now() }));
      return { ok: true };
    } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, err: String(e.message || e) };
      const inf = lockInfo();
      if (inf.pid === selfPid) return { ok: true };
      if (inf.alive) return { ok: false, busy: inf };
      try { fs.rmSync(LOCK_PATH, { recursive: true, force: true }); } catch {}   // 陈死锁 → 接管
    }
  }
  return { ok: false, err: '锁争用' };
}
export function releaseLock(selfPid = process.pid) {
  try { const inf = lockInfo(); if (!inf.pid || inf.pid === selfPid) fs.rmSync(LOCK_PATH, { recursive: true, force: true }); } catch {}
}

// ── 日志事件（当日+昨日两个文件，跨零点批；runId 空=不过滤） ──
export function readEvents(runId, now = new Date()) {
  const files = [now, new Date(now.getTime() - 86400000)].map(d =>
    path.join(LOG_DIR, `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.jsonl`));
  const out = [];
  for (const f of [...new Set(files)]) {
    let raw = ''; try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { const o = JSON.parse(line); if (!runId || o.run_id === runId) out.push(o); } catch { /* 跳过坏行 */ }
    }
  }
  out.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  return out;
}

const PHASE_LABEL = {
  init: '待命', pre: '准备段', staging: '暂存书单', split: '均分', submit: '提交生成',
  pipeline: '增量推进', keepalive: '保活', 'final-dl': '收尾下载', 'final-up': '收尾上传',
  cleanup: '删源', retry: '重试中', done: '完成', failed: '失败', paused: '已暂停',
};
// 横杆阶段：null = 按书状态推导
const PHASE_RAIL = {
  init: '准备', pre: '准备', staging: '准备', split: '准备', submit: '生成',
  pipeline: null, keepalive: null, retry: null,
  'final-dl': '下载', 'final-up': '上传', cleanup: '入库', done: '入库', failed: null,
};

// ── 主推导：state + events → 面板状态包 ──
export function deriveStatus(state, events, now = Date.now(), childAlive = false) {
  const books = state?.books || [];
  const expected = (+(state?.deco) || 0) + (+(state?.scro) || 0);   // 每本预期视频数 = 解压+滚屏（=平台行数）
  // 书名 stem → 归一化后再做子串匹配（2026-11-09 作者批 A）：平台会改写文件名里的标点，
  // 实测 `…X爽01-0319 (3)` 落到素材名变成 `…X爽01-0319__3`（空格/括号→下划线、右括号消失），
  // 原样 includes 匹配不到 → 47 个已上传文件记不到书上 → 页面「上传 0/60、55 本失败」失真。
  const norm = s => String(s).replace(/[^0-9A-Za-z㐀-䶿一-鿿]+/g, '');   // 只留字母/数字/汉字
  // 2026-11-11 根治「前缀书名归属失配」（雨洁机继女婚礼实锤：10/10 已入库却被判「未上传」失败）：
  //   上传文件名=「谢雨洁01-继女婚礼…」（客户名+2位运行序号），书名=「谢雨洁-继女婚礼…」——
  //   norm 后「谢雨洁01继女」不含「谢雨洁继女」→ up_file 归属 0 → uniqUp=0 → 成功书误判失败、不入结果仓库。
  //   修法：把「夹在汉字间的 2 位数字」（运行序号）剥掉再比，两侧对称应用（书名自带同形数字两侧同剥=安全）。
  const stripSeq = s => String(s).replace(/(?<=[㐀-䶿一-鿿])\d{2}(?=[㐀-䶿一-鿿])/g, '');
  const stems = books.map(b => b.replace(/\.txt$/i, ''))
    .map(raw => ({ raw, n: norm(raw), n2: stripSeq(norm(raw)) })).filter(x => x.n)
    .sort((a, b) => b.raw.length - a.raw.length);                          // 长名优先防前缀撞（含 (3) 的先于不带的）
  const bookOf = f => {
    const nf = norm(f), nf2 = stripSeq(nf);
    const hit = stems.find(x => nf.includes(x.n) || (x.n2 && nf2.includes(x.n2)));
    return hit ? books.find(b => b.replace(/\.txt$/i, '') === hit.raw) : null;
  };

  const B = {};
  for (const b of books) B[b] = { submit: null, submitFail: null, polls: [], dls: [], dlFails: [], ups: [], upFails: [], noSucc: null };
  for (const e of events) {
    const t = e.txt && B[e.txt];
    if (t) {
      if (e.event === 'submit_result') t.submit = e;
      else if (e.event === 'submit_fail') t.submitFail = e;
      else if (e.event === 'dry_poll') t.polls.push(e);
      else if (e.event === 'dl_ok' || e.event === 'dl_skip') t.dls.push(e);
      else if (e.event === 'dl_fail') t.dlFails.push(e);
      else if (e.event === 'no_succ') t.noSucc = e;
    }
    if ((e.event === 'up_file' || e.event === 'up_fail') && e.file) {
      const b = bookOf(e.file);
      if (b) (e.event === 'up_file' ? B[b].ups : B[b].upFails).push(e);
    }
  }

  const rows = []; const summary = { '待运行': 0, '生成中': 0, '下载中': 0, '上传中': 0, '成功': 0, '失败': 0 };
  let genDone = 0, dlDone = 0, upDone = 0, upItems = 0;   // upItems=件级已传数（2026-11-12 上传条改件级）
  const results = [];
  const phaseFailed = state?.phase === 'failed';
  // 2026-11-10 项4（个别书错误不停批次）：done 也算终态——带失败收尾后 phase=done，
  // 未达成成功判据的书必须落「失败」，不能挂在生成中/下载中/上传中
  const terminalFail = phaseFailed || state?.phase === 'done';
  const why = phaseFailed ? '批次中断' : '批次结束';
  // ── 2026-11-10 项6 阶段分离：stages 缺省全选（旧状态零变化）；up⇒dl；成功判据随所选阶段收缩 ──
  const rawST = state?.stages || {};
  const ST = { gen: rawST.gen !== false, dl: rawST.dl !== false, up: rawST.up !== false };
  if (ST.up) ST.dl = true;
  const successLabel = ST.up ? '成功' : (ST.dl ? '已下载' : '已生成');
  // 2026-11-10 方案1：只生成批正常收尾（done）时，「已提交未确认」是生成状态不是错误 → 落「生成未确认」绿态
  //   （不进 report.failed、不入失败台账；续跑 submittedSet 命中不重提、直接轮询确认）。全链/中断态口径不变。
  const genOnly = ST.gen && !ST.dl && !ST.up;
  // ── 孤儿批次（2026-11-07 作者批「断流根治」）：非终态 + 单实例锁已死 + 面板无在跑子进程 + 启动宽限 20s 已过
  //    → 编排进程已消失（WSL 关机/重启），状态仍是「进行中」= 僵死，必须显式识别，否则页面永远显示生成中 ──
  const TERMINAL = ['done', 'failed', 'paused'];   // 2026-11-10 项2：paused=可续终态（running=false、不判孤儿）
  const startedMs = state?.started_at ? Date.parse(state.started_at) : NaN;
  const fresh = Number.isFinite(startedMs) && (now - startedMs) < 20000;   // 刚启动：锁可能尚未落盘，宽限防误判
  const orphan = !!state && !TERMINAL.includes(state.phase) && !lockInfo().alive && !childAlive && !fresh;

  for (const b of books) {
    const t = B[b];
    const uniqUp = [...new Map(t.ups.map(e => [e.file, e])).values()];   // 秒传复用会重复记 up_file，按文件去重
    // 2026-11-11 根治「下载计数乱跳」（雨洁机实锤：进度显示 下载 94/10）：dl_ok/dl_skip 秒传复用反复记同一文件，
    //   原按事件数累计越滚越大 → 计数/判据/报错文案统一按文件去重（与 uniqUp 同口径）
    const uniqDl = [...new Map(t.dls.map(e => [e.file, e])).values()];
    upItems += Math.min(uniqUp.length, expected);   // 件级累计（每本封顶 expected 防超 100%；2026-11-12 上传条改件级）
    const lastPoll = t.polls[t.polls.length - 1] || null;
    const outstandingUpFail = new Set(t.upFails.filter(e => !uniqUp.some(u => u.file === e.file)).map(e => e.file)); // 后来传成功的失败不算数
    const genEnd = (t.polls.find(p => expected && p.succ >= expected) || null);   // 生成完成的首个轮询证据
    let stage = '待运行', err = null, fail_stage = null;
    // 2026-11-10 项6：成功判据随所选阶段收缩（只生成=生成齐 / 生成+下载=下载齐 / 含上传=上传齐）
    const genOk = !!genEnd;
    const dlOk = !!(expected && uniqDl.length >= expected);
    const upOk = !!(expected && uniqUp.length >= expected && !outstandingUpFail.size);
    const successOk = ST.up ? upOk : (ST.dl ? dlOk : genOk);

    if (successOk) stage = '成功';
    else if (outstandingUpFail.size && uniqUp.length < expected) { stage = '失败'; err = t.upFails.filter(e => outstandingUpFail.has(e.file)).slice(-1)[0]?.err || '上传失败'; fail_stage = 'upload'; }
    else if (uniqUp.length > 0) {
      if (terminalFail) { stage = '失败'; fail_stage = 'upload'; err = `已上传 ${uniqUp.length}/${expected} 件，未传齐（${why}）`; }
      else stage = '上传中';
    }
    else if (uniqDl.length > 0) {
      if (terminalFail) { stage = '失败'; fail_stage = (expected && uniqDl.length >= expected) ? 'upload' : 'download'; err = fail_stage === 'upload' ? `下载完成 ${uniqDl.length}/${expected}，未上传（${why}）` : `下载中断 ${uniqDl.length}/${expected} 件（${why}）`; }
      else stage = '下载中';
    }
    else if (genEnd) {
      if (terminalFail) { stage = '失败'; fail_stage = 'download'; err = `生成完成${t.dlFails.length ? `（下载失败${t.dlFails.length}件）` : ''}，未下载（${why}）`; }
      else stage = '下载中';                                   // 已生成，下载即将进行（轮询/收尾轮马上补事件）
    }
    else if (t.noSucc && !t.noSucc.pending && terminalFail) { stage = '失败'; fail_stage = 'generate'; err = `平台无 SUCC 行（命中 ${t.noSucc.rows} 行，生成失败）`; }
    else if (t.submit) {
      if (state?.phase === 'done' && genOnly) stage = '生成未确认';   // 方案1：只生成·正常收尾 → 看生成状态，不用报错
      else { stage = terminalFail ? '失败' : '生成中'; if (terminalFail) { fail_stage = 'download'; err = `${why}（生成未确认；重试将轮询生成并续传）`; } }
    }
    else if (t.submitFail) { stage = '失败'; fail_stage = 'generate'; err = t.submitFail.error || '提交失败'; }
    else if (terminalFail) { stage = '失败'; fail_stage = 'generate'; err = phaseFailed ? '未提交（编排中断于提交前）' : '未提交（批次结束仍未提交）'; }

    // ── 三段耗时（事件 ts 差；进行中=now−段起点，前端走秒） ──
    let gen_ms = null, dl_ms = null, up_ms = null, running = null;
    const t0 = t.submit?.ts ? Date.parse(t.submit.ts) : null;
    if (t0 != null && genEnd) gen_ms = Math.max(0, Date.parse(genEnd.ts) - t0);
    else if (t0 != null && t.dls.length) gen_ms = Math.max(0, Date.parse(t.dls[0].ts) - t0);
    if (t.dls.length) {
      const ts = t.dls.map(e => Date.parse(e.ts)).sort((x, y) => x - y);
      dl_ms = Math.max(0, ts[ts.length - 1] - ts[0]);
      if (stage === '下载中') running = { seg: 'dl', ms: now - ts[0] };
    }
    if (uniqUp.length) {
      const ts = uniqUp.map(e => Date.parse(e.ts)).sort((x, y) => x - y);
      up_ms = Math.max(0, ts[ts.length - 1] - ts[0]);
      if (stage === '上传中') running = { seg: 'up', ms: now - ts[0] };
    }
    if (stage === '生成中' && t0 != null) running = { seg: 'gen', ms: now - t0 };
    if (stage === '下载中' && !running && genEnd) running = { seg: 'dl', ms: now - Date.parse(genEnd.ts) };

    if (stage === '成功') {
      if (ST.gen) genDone++;
      if (ST.dl) dlDone++;
      if (ST.up) upDone++;
      // 2026-11-10 项6：结果仓库=入库台账，仅「上传完成」才入册（非全链完成书看监控表+进程结束汇报）
      if (ST.up) results.push({ name: b, title: bookTitle(b), ids: uniqUp.map(e => e.material_id).filter(v => v != null), uploaded_at: uniqUp.map(e => e.ts).sort().pop() || null });
    }
    else {
      if (ST.gen && (genEnd || t.dls.length)) genDone++;
      if (ST.dl && expected && uniqDl.length >= expected) dlDone++;
      // 2026-11-07 修正：上传只算「已全部传完」的书（= 成功），不再把「传过 1 件」的书计入
      // —— 否则 11/22 还在传时 stage_progress 上传=[22/22]、pct 已 100%，进度条失真
    }
    summary[stage] = (summary[stage] || 0) + 1;
    rows.push({ name: b, title: bookTitle(b), stage, stage_text: stage === '成功' ? successLabel : stage, err, fail_stage, gen_ms, dl_ms, up_ms, running, progress: { succ: lastPoll?.succ ?? null, rows: lastPoll?.rows ?? null, dl: uniqDl.length, up: uniqUp.length, expected } });
  }

  // ── 横杆：全成入库 > 阶段定值 > 书状态推导 ──
  const allOk = books.length > 0 && summary['成功'] === books.length;
  let bookRail = '准备';
  if (summary['上传中'] > 0) bookRail = '上传';
  else if (summary['下载中'] > 0) bookRail = '下载';
  else if (summary['生成中'] > 0) bookRail = '生成';
  else if (summary['失败'] > 0) bookRail = '失败';
  let rail;
  if (allOk) rail = ST.up ? '入库' : successLabel;   // 项6：非全链完成不叫「入库」
  else if (phaseFailed) rail = '失败';
  else if (state?.phase === 'done' && summary['失败'] > 0) rail = '完成·有失败';   // 2026-11-10 项4：带失败收尾
  else if (state?.phase === 'done' && summary['生成未确认'] > 0) rail = '完成·待确认';   // 方案1：只生成收尾有未确认（无失败时）
  else if (orphan) rail = '已中断';
  else rail = PHASE_RAIL[state?.phase] ?? bookRail;

  const marks = state?.marks || {};
  const ms = (a, b) => (marks[a] && marks[b] ? Math.max(0, Date.parse(marks[b]) - Date.parse(marks[a])) : null);
  const curIndex = rows.findIndex(r => r.stage !== '成功');
  // 2026-11-10 项6：全链沿用 0.3/0.3/0.4 配比（零回归）；非全链按所选段等权
  const pct = !books.length ? 0 : Math.round((ST.up
    ? (genDone * 0.3 + dlDone * 0.3 + upDone * 0.4) / books.length
    : ST.dl ? ((ST.gen ? genDone : 0) + dlDone) / (books.length * (ST.gen ? 2 : 1))
    : genDone / books.length) * 100);
  // 方案2（3组贯穿）：halves 键动态（旧 A/B 状态、新 A/B/C 状态通吃）
  const halves = state?.halves ? Object.fromEntries(Object.keys(state.halves).map(h => [h, state.halves[h] ? { dl_dir: state.halves[h].dl_dir, txt_dir: state.halves[h].txt_dir, books: state.halves[h].books } : null])) : null;

  return {
    ok: true, run_id: state?.run_id || null, date: state?.date || null, dir: state?.dir || null,
    deco: state?.deco ?? null, scro: state?.scro ?? null, prefix: state?.prefix || null, port: state?.port || null,
    special: state?.special || null, group: state?.group || null,   // 2026-11-06 上传路径可改（空=跑手缺省）
    phase: state?.phase || 'init',
    phase_label: orphan ? '已中断' : (PHASE_LABEL[state?.phase] || state?.phase || '待命'),
    rail, running: !!state && !TERMINAL.includes(state.phase) && !orphan,
    orphan,
    failed: phaseFailed,
    error: state?.error || (orphan ? {
      stage: 'reboot', code: null, at: state?.started_at || null,
      tail: `编排进程已消失（WSL 重启/关机）—— 批次中断于「${PHASE_LABEL[state?.phase] || state?.phase}」；可点「重试续跑」按原参数断点推进（已完成的书自动跳过）`,
    } : null),
    submitted: !!state?.submitted,
    started_at: state?.started_at || null, ended_at: state?.ended_at || null, mark: state?.mark || null,
    total: books.length, expected, pct, stages: ST, success_label: successLabel,   // 项6：阶段集与成功标签（页面进度/文案用）
    cur_index: curIndex >= 0 ? curIndex + 1 : books.length,
    summary, stage_progress: { 生成: [genDone, books.length], 下载: [dlDone, books.length], 上传: [upDone, books.length] },
    // 2026-11-12 上传条改件级（作者批）：item_progress.上传=[Σ已传件(每本封顶 expected), 书数×expected]，单调递增不提前满格；
    // stage_progress 上传=[整本完成数, 书数] 原口径不动（前端条旁附「整本 X 本」用）
    item_progress: { 上传: [upItems, books.length * expected] },
    seg_ms: { 准备: ms('t0', 't_submit'), 生成: ms('t_submit', 't_gen'), 下载: ms('t_gen', 't_dl'), 上传: ms('t_dl', 't_up') },
    books: rows, results, halves, stage_path: state?.stage || null,
    // 2026-11-10 项4/5：进程结束汇报契约（成功/失败书名单，页面两区与收尾 toast 直接用）
    report: {
      ok: results.map(r => r.name),
      failed: rows.filter(r => r.stage === '失败').map(r => ({ name: r.name, title: r.title, err: r.err, fail_stage: r.fail_stage })),
      unconfirmed: rows.filter(r => r.stage === '生成未确认').map(r => ({ name: r.name, title: r.title })),   // 方案1：非失败，只汇报（续跑轮询即确认）
    },
    deleted: state?.deleted || {},
    can_retry: !!(state?.halves) && books.length > 0 && state?.mode !== 'free',   // free 批无实体 txt → 单书重试（tt5-retry）不适用；用「重试续跑」（tt-free1 幂等）
    check: events.filter(e => e.event === 'check_hit').slice(-1)[0] || null,
    keepalive: events.filter(e => e.event === 'ka_check' || e.event === 'ka_refresh').slice(-1)[0] || null,
  };
}

// ── 清理（仅回查全过后由跑手调用；面板零删除） ──
// 2026-11-11 作者批「成功文本归档」：成功书源 txt 不再删除，统一移入 text/成功文本/ 供客户查找（失败书留原目录不动）。
//   归档目标=<text 根>/成功文本/；同名已存在 → 书名(2).txt 递增避让；失败静默返回 false（不阻断收尾）。
export function moveSrcToOk(src) {
  try {
    if (!src || !fs.existsSync(src)) return false;
    let d = path.dirname(src), root = null;
    while (d && d !== path.dirname(d)) { if (path.basename(d).toLowerCase() === 'text') { root = d; break; } d = path.dirname(d); }
    if (!root) root = path.dirname(path.dirname(src));                       // 找不到 text 根 → 退两级（<root>/<画像>/<名>.txt）
    const okDir = path.join(root, '成功文本');
    fs.mkdirSync(okDir, { recursive: true });
    const stem = path.basename(src).replace(/\.txt$/i, '');
    let dst = path.join(okDir, path.basename(src));
    for (let i = 2; fs.existsSync(dst); i++) dst = path.join(okDir, `${stem}(${i}).txt`);
    fs.renameSync(src, dst);
    return true;
  } catch { return false; }
}
// half.books = 本尝试暂存的半份书；half.all = 跨尝试该半份全集（含已成功未清者，源删全集兜底）
export function cleanupHalf(state, h) {
  const half = state?.halves?.[h];
  if (!half) return null;
  const set = half.all || half.books || [];
  const r = { mp4: 0, half_txt: 0, src_txt: 0 };
  try { r.mp4 = fs.readdirSync(half.dl_dir).filter(f => /\.mp4$/i.test(f)).length; } catch {}
  try { fs.rmSync(half.dl_dir, { recursive: true, force: true }); } catch {}               // 删整个子目录不留壳
  try { r.half_txt = fs.readdirSync(half.txt_dir).filter(f => /\.txt$/i.test(f)).length; } catch {}
  try { fs.rmSync(half.txt_dir, { recursive: true, force: true }); } catch {}
  for (const b of set) {
    try { if (state.stage) fs.rmSync(path.join(state.stage, b), { force: true }); } catch {} // 暂存根副本
    const src = state.source_map?.[b];
    if (src) { if (moveSrcToOk(src)) r.src_txt++; }                          // 2026-11-11 改删源→归档「成功文本」（作者批：便于客户查找）
  }
  state.deleted = state.deleted || {};
  state.deleted[h] = r;
  return r;
}

// 全部书成功 → 收尾（兜底删源 + 清暂存/下载目录 + phase=done）
export function finalizeIfDone(state, status) {
  if (!state || !status) return false;
  const allOk = status.total > 0 && status.summary['成功'] === status.total;
  if (!allOk) return false;
  for (const b of status.books) {                                                        // 兜底：正常路径 cleanupHalf 已删，此处防清理中途崩溃的孤儿源
    if (b.stage !== '成功') continue;
    const src = state.source_map?.[b.name];
    if (src) { moveSrcToOk(src); }                                            // 2026-11-11 改删源→归档「成功文本」
  }
  try { if (state.stage && fs.existsSync(state.stage)) fs.rmSync(state.stage, { recursive: true, force: true }); } catch {}
  for (const h of Object.keys(state.halves || {})) {                                   // 半份下载目录残壳（续跑路径可能未走 cleanupHalf；方案2 组动态）
    const d = state.halves?.[h]?.dl_dir;
    if (d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
  state.phase = 'done'; state.error = null; state.ended_at = new Date().toISOString();
  writeState(state);
  return true;
}

// ── 2026-11-10 项4（个别书错误不停批次）：带失败收尾 ──
// 语义：批次正常跑到收尾、但有书没达成成功判据 → phase=done、不置 error（页面不报红横幅），
//   ① 成功书逐本删源 txt + 删其 mp4（已入库，防 D 盘堆积）② 失败书入册持久（结果仓库失败区）
//   ③ 失败书的源 txt / 半份 txt / 下载目录全部保留 → 单书重试或续跑可断点推进
export function finalizePartial(state, status) {
  if (!state || !status) return false;
  const okBooks = (status.books || []).filter(b => b.stage === '成功').map(b => b.name);
  const r = { mp4: 0, src_txt: 0 };
  for (const b of okBooks) {
    const src = state.source_map?.[b];
    if (src) { if (moveSrcToOk(src)) r.src_txt++; }                          // 2026-11-11 改删源→归档「成功文本」
    const stem = String(b).replace(/\.txt$/i, '');
    for (const h of Object.keys(state.halves || {})) {                                  // 方案2：组动态（A/B/C 通吃）
      const dl = state.halves?.[h]?.dl_dir;
      if (!dl) continue;
      try { for (const f of fs.readdirSync(dl)) if (/\.mp4$/i.test(f) && f.includes(stem)) { fs.unlinkSync(path.join(dl, f)); r.mp4++; } } catch {}
    }
  }
  const failed = (status.books || []).filter(b => b.stage === '失败')
    .map(b => ({ name: b.name, title: b.title, err: b.err, fail_stage: b.fail_stage }));
  if (failed.length) writeShelf(upsertShelfFails(readShelf(), failed));   // 失败书入册持久（同名成功不覆盖）
  state.phase = 'done'; state.error = null; state.ended_at = new Date().toISOString();
  state.partial_cleanup = { ...r, failed: failed.length, at: state.ended_at };   // 留痕供排障
  writeState(state);
  return true;
}
