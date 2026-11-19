#!/usr/bin/env node
// 九州一阶段 · 人工交接桩跑手 —— 2026-10-15 作者令接入（第二封信重构）
//
// 背景：九州平台无法迁移到 Mac（无浏览器自动化），一阶段改为人工在
//       runner/panel/second.html（爱的第二次信）填参数 → 付印样下段产出 L1 契约 JSON
//       → 手工存为 runner/tmp/jz-handoff-<书名>.json。
// 本跑手只做一件事：读该交接文件 → 校验 → 把 L1 契约 JSON 吐到 stdout 供网关 parseL1Output 吃。
// 后续链路全部由网关承担：L2(ocean-add 巨量入库) → verify(回查) → L4(cl-run4 创量存策略)。
//
// 用法：node runner/jz-l1.mjs "<书名>"（网关注入 ACCOUNT=B 时走 B 套，缺省 A）
// 交接文件（2026-10-17 起分账号，防 A/B 同书对发互覆；作者令「AB剥离度一定要做好」）：
//   A → runner/tmp/jz-handoff-<书名>.json      （10-15 旧名沿用，已落盘 8 本均属此类）
//   B → runner/tmp/jz-handoff-b-<书名>.json
//   形如
//   {"账号":"B","命名码":"【T向子龙-B书名-P九州-PF中短-E抖小-FG123】",
//    "推广ID":"123456","推广链接":"pages/xxx/xxx","首个付费章":15,"标号":"1","男女频":"女频"}
//
// 契约（stdout 单行中文 JSON；进度/诊断日志全走 stderr，禁混 stdout）：
//   账号/命名码/推广ID/推广链接/首个付费章/标号/男女频
//   「账号」为新增冗余键（网关 parseL1Output 只取所需键，多键无碍），供台账/回读核对 A/B 未串档
//
// 退出码：
//   0  成功（契约已输出）
//   2  用法错误（缺书名参数）
//   3  缺交接文件（需人工从第二封信付印样下段复制并存盘）
//   4  交接文件字段缺失或非法 / **账号与本任务不符（A/B 串档阻断）**
//
// 说明：标号为作者手选（第二封信 M 档），不走知乎/点众的规则A自动推演。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(RUNNER, 'tmp');

const BOOK = String(process.argv[2] || '').trim().replace(/^《|》$/g, '');
if (!BOOK) {
  console.error('用法: node runner/jz-l1.mjs "<书名>"（交接文件 runner/tmp/jz-handoff-<书名>.json 需先由第二封信产出）');
  process.exit(2);
}

// 账号分档（2026-10-17 九州开 A/B：A=悬镜看书 / B=御览看书〔原「都视故事会」2026-10-21 作废〕，作者令「AB剥离度一定要做好」）
//   网关对 B 任务注入 ACCOUNT=B（accEnv），A 不注入 → 缺省 A，与书单标签/面板缺省同口径
const ACC = process.env.ACCOUNT === 'B' ? 'B' : 'A';
const isB = ACC === 'B';

// 档位分档（2026-10-21 TIER 轴；缺省一类，与网关 normTier/accEnv 同口径——accEnv 恒注入 TIER）
//   一类契约文件名插 -t1（二类原名零改动）→ 同书一类/二类各跑一次两份契约不互覆（面板 second.html 同规则出名）
const TIER = String(process.env.TIER || '1') === '2' ? '2' : '1';
const tierLabel = TIER === '2' ? '二类' : '一类';

const t1 = TIER === '1' ? '-t1' : '';
const file = path.join(TMP, `jz-handoff${t1}${isB ? '-b' : ''}-${BOOK}.json`);
console.error(`── 九州一阶段（人工交接·账号${ACC}·${tierLabel}${isB ? '·御览看书' : '·悬镜看书'}）：《${BOOK}》 读 ${file} ──`);

if (!fs.existsSync(file)) {
  console.error(`缺交接文件: ${file}`);
  console.error('处理：打开跑书工作台 → 第二次信（second.html）→ 选账号' + ACC + '、选档位' + tierLabel + ' → 填该书参数 → 盖章入仓 → 付印样');
  console.error('     → 复制下段 L1 契约 JSON，存为上述路径（每本一个文件；' + (isB ? 'B 账号文件名带 b-' : 'A 账号文件名不带前缀') + (TIER === '1' ? '、一类文件名带 t1-' : '') + '）后重跑');
  process.exit(3);
}

let raw;
try {
  raw = fs.readFileSync(file, 'utf8');
} catch (e) {
  console.error(`交接文件读取失败: ${e.message}`);
  process.exit(4);
}

let j;
try {
  j = JSON.parse(raw.replace(/^﻿/, ''));
} catch (e) {
  console.error(`交接文件非合法 JSON: ${e.message}`);
  process.exit(4);
}

// ── 字段归一（兼容第二封信产物与手工书写两种口径） ──
const nc = String(j['命名码'] || j.namingCode || '').trim();
const fgId = String(j['推广ID'] || j['推广链接ID'] || j.fgId || j.fg || '').trim();
let link = String(j['推广链接'] || j.promoteUrl || j.link || '').trim();
const firstPaidRaw = j['首个付费章'] != null ? j['首个付费章'] : j.firstPaid;
const mark = String(j['标号'] != null ? j['标号'] : (j.mark != null ? j.mark : '')).trim();
const gender = String(j['男女频'] || j.gender || '').trim();

// ── 账号校验（2026-10-17 九州开 A/B，作者令「AB剥离度一定要做好」）──────────
// 文件显式写了「账号」→ 必须与本任务账号一致，不符即阻断（防 A 任务误读 B 交接文件）；
// 没写（10-15 旧文件/手写）→ 按命名码 T 段主体判：向子龙=B、汪自立=A，判出不符同样阻断；
// 两者都判不出 → 只警告不阻断（不臆造约束），契约按本任务账号写。
const fileAcc = String(j['账号'] || j.account || '').trim().toUpperCase();
const ncHolder = (nc.match(/^【T([^-\】]+)/) || [])[1] || '';
const holderAcc = ncHolder === '向子龙' ? 'B' : (ncHolder === '汪自立' ? 'A' : '');
if (fileAcc && fileAcc !== ACC) {
  console.error(`账号串档阻断：交接文件标「账号${fileAcc}」但本任务是「账号${ACC}」（${isB ? 'B 文件名应带 b-' : 'A 文件名不带前缀'}）`);
  console.error('处理：确认该书该走哪个账号 → 用第二封信选对应账号重新出付印样 → 存为对应文件名');
  process.exit(4);
}
if (!fileAcc && holderAcc && holderAcc !== ACC) {
  console.error(`账号串档阻断：交接文件命名码主体=${ncHolder}（账号${holderAcc}）但本任务是「账号${ACC}」`);
  console.error('处理：该交接文件属另一账号，请改由账号' + holderAcc + '的任务读取（或用第二封信重出本账号付印样）');
  process.exit(4);
}
if (!fileAcc && !holderAcc) console.error(`⚠ 交接文件无「账号」键、命名码主体无法判档（T段=${ncHolder || '空'}），按本任务账号${ACC}处理`);

// ── 档位校验（2026-10-21 TIER 轴；与账号校验同构的串档闸）──────────────────────
// 文件显式标「档位」→ 必须与本任务档位一致，不符 exit 4（一/二类进不同巨量组织，读错=书进错组织事后难清理）；
// 没标且本任务**一类** → 同样 exit 4（一类契约必须显式标档，防一类任务误读二类存量文件=静默回落）；
// 没标且本任务二类 → 沿用 2026-10-21 前存量文件口径，只警告（不臆造约束）。
const fileTierRaw = String(j['档位'] || j.tier || '').trim();
const fileTier = fileTierRaw ? (/^(二类|2|t2|T2|tier2)$/i.test(fileTierRaw) ? '2' : '1') : '';
if (fileTier && fileTier !== TIER) {
  console.error(`档位串档阻断：交接文件标「${fileTier === '2' ? '二类' : '一类'}」但本任务是「${tierLabel}」（文件=${file}）`);
  console.error('处理：确认该书走哪一档 → 第二次信选对应档位重出付印样 → 存为对应文件名（一类带 t1- 前缀）');
  process.exit(4);
}
if (!fileTier && TIER === '1') {
  console.error('档位缺失阻断：本任务是一类，但交接文件无「档位」键（二类存量文件不可直接用于一类，禁静默回落）');
  console.error('处理：第二次信把「档位」选成「一类」重出付印样；或确认该书应走二类 → 改任务档位再跑');
  process.exit(4);
}
if (!fileTier) console.error(`⚠ 交接文件无「档位」键 → 按二类（2026-10-21 前存量口径）处理，本任务=${tierLabel}`);

// 首个付费章必须是 ≥1 的整数（L2 刚性入参，null 会判 l1:no-params）
const firstPaid = /^-?\d+$/.test(String(firstPaidRaw == null ? '' : firstPaidRaw).trim())
  ? parseInt(String(firstPaidRaw).trim(), 10)
  : null;

// 缺页：创量路径参数要 pages/ 开头（同知乎/番茄口径）；含 pages/ 则自动截取
if (link) {
  const i = link.indexOf('pages/');
  if (i >= 0) link = link.slice(i).trim();
}

const miss = [];
if (!nc) miss.push('命名码');
if (!fgId) miss.push('推广ID');
if (!link) miss.push('推广链接（需含 pages/）');
if (firstPaid === null || firstPaid < 1) miss.push('首个付费章（≥1 整数）');
if (!mark) miss.push('标号');
if (!gender) miss.push('男女频');
if (miss.length) {
  console.error(`交接文件字段缺失/非法: ${miss.join(' / ')}`);
  console.error('处理：第二封信付印样下段 JSON 需含全部六键；标号仅 1/2，男女频仅 男频/女频');
  process.exit(4);
}
if (mark !== '1' && mark !== '2') {
  console.error(`标号非法: ${mark}（仅 1 或 2；差值≥4→1，<4→2）`);
  process.exit(4);
}
if (gender !== '男频' && gender !== '女频') {
  console.error(`男女频非法: ${gender}（仅 男频 或 女频）`);
  process.exit(4);
}

console.error(`《${BOOK}》 [账号${ACC}] FG=${fgId} 首付章=${firstPaid} 标号=${mark} ${gender} 链接=${link}`);

// ── 契约 → stdout（单行中文 JSON，网关 parseL1Output 只认这些键；「账号」为冗余核对键） ──
process.stdout.write(JSON.stringify({
  '账号': ACC,
  '命名码': nc,
  '推广ID': fgId,
  '推广链接': link,
  '首个付费章': firstPaid,
  '标号': mark,
  '男女频': gender,
}) + '\n');
// 2026-10-30 根治（batch-20261030-1447 同型竞态）：stdout=管道异步写，写完契约立即 exit(0) 会截断 → 等排空再退（同 zh-api/jz-api 口径）
process.stdout.write('', () => process.exit(0));
