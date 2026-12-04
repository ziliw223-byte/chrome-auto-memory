const retopPrefix = /^(?:新\s*-\s*)?(?:\d+\s*-\s*)?(?:retop|repot)\s*-\s*/iu;

// 制作人标记可写在编号前后，也可带括号别名。只在素材另有尾标时识别。
const numberedCreatorPrefix = /^(?:\d{2}\s+\d{2}A[\p{Script=Han}]{1,3}\s*-\s*\d{2}|[\p{Script=Han}]{2,4}\d{2}|\d{1,2}\s*-\s*A[\p{Script=Han}]{1,3}|A[\p{Script=Han}]{1,3}(?:\([\p{Script=Han}]{1,3}\)|（[\p{Script=Han}]{1,3}）)(?:\d{2})?)\s*-\s*/iu;

const newMaterialPrefix = /^新\s*-\s*(?:\d+\s*-\s*)?/u;

function stripProductionSuffix(title) {
  return title.replace(/\s*-\s*AIGC$/iu, '').trimEnd().replace(/【改】$/u, '').trimEnd();
}

export function materialBookTitle(name) {
  const raw = String(name ?? '').trim();
  const prefix = /^(?:A[\p{Script=Han}]{1,3}\d{0,2}|dxm\d+|(?:\d+-)?top|(?:AIGC-)?adx|[\p{Script=Han}]{1,4}组)\s*-\s*/iu;
  const boundary = /\s*-\s*(?:X[\p{Script=Han}]{1,4}\d{1,2}|(?:\d{4}|\d{6})(?:\s*\(\d+\))?|图文(?:新)?|滚屏|漫剧AIGC|解压AIGC|解压|衍生)(?=\s*(?:-|$))/iu;
  const matchedPrefix = raw.match(retopPrefix) ?? raw.match(prefix) ?? (boundary.test(raw) ? raw.match(numberedCreatorPrefix) ?? raw.match(newMaterialPrefix) : null);
  let body = raw.slice(matchedPrefix?.[0].length ?? 0);
  if (/^(?:A[\p{Script=Han}]{1,3}|dxm\d+)\s*-/iu.test(raw)) {
    body = body.replace(/^\d{1,2}\s*-\s*|^0[1-9](?=[\p{Script=Han}《])/u, '');
    if (/^dxm/iu.test(raw)) body = body.replace(/^1(?=[\p{Script=Han}《])/u, '');
  }
  const end = body.search(boundary);
  if (!matchedPrefix && end < 0) return '';
  let candidate = (end < 0 ? body : body.slice(0, end)).trim();
  // 制作版本号紧接日期；仅对有制作人标记的素材使用这条规则。
  if (/^A\p{Script=Han}/iu.test(raw) && end >= 0 && /^\s*-\s*\d{6}(?=\s*(?:-|$))/u.test(body.slice(end))) {
    candidate = candidate.replace(/\s*-\s*01$/u, '');
  }
  const title = stripProductionSuffix(candidate).replace(/^《(.+)》$/u, '$1');
  return /\p{Script=Han}/u.test(title) && !/-\d{5,}\s*$/u.test(title) ? title : '';
}

// 合集素材必须用同一采集行的投放剧集确认书名。保留素材原名供创意云精确匹配。
export function followMaterialBook(name, series, platformName) {
  const title = materialBookTitle(name);
  if (!/[+＋]/u.test(title)) return title;
  if (!platformName || followPlatform(series) !== platformName) return '';
  const seriesBook = String(series).trim().replace(/[-－][^-－]+[-－][^-－]+$/u, '').trim();
  if (seriesBook === title) return title;
  const parts = title.split(/[+＋]/u).map(part => part.trim());
  return parts.every(Boolean) && parts.includes(seriesBook) ? seriesBook : '';
}

export function followQueueBookTitle(book, targets = []) {
  const prefix = book?.match(numberedCreatorPrefix) ?? book?.match(newMaterialPrefix);
  if (prefix) {
    const title = book.slice(prefix[0].length);
    const names = targets.flatMap(target => target.names || []);
    if (names.length && names.every(name => materialBookTitle(name) === title)) return title;
  }
  const candidate = stripProductionSuffix(String(book ?? '')).replace(/\s*-\s*01$/u, '');
  if (candidate && candidate !== book) {
    const names = targets.flatMap(target => target.names || []);
    if (names.length && names.every(name => materialBookTitle(name) === candidate)) return candidate;
  }
  return retopPrefix.test(book) ? materialBookTitle(book) || book : book;
}

export const followPlatforms = { 九州:'jz', 点众:'dz', 七猫:'qm', 知乎:'zh', 番茄:'fq', 边锋:'sw', 掌阅:'ga', 凤凰网:'fh', 宜阅:'yy' };
export const seriesPlatform = series => String(series ?? '').trim().split(/[-－]/u).at(-2)?.trim();
export function followPlatform(series) {
  const name = seriesPlatform(series);
  return Object.hasOwn(followPlatforms, name) ? name : '';
}

/* ── 自动跟投状态词（计划书 3）：总表＝排队中/生成参数中/提交中/已跟投/部分成功/跳过/失败/待核对；
   单档结果行＝「bid-1 · 创量已受理 · 任务 3662727」「bid-2 · 素材核验失败 · …」（例句原词）。
   纯函数：l8.html 总表与 l8-auto-follow-selftest.mjs 共用，禁带 IO。 ── */
export function followTargetStatus(target = {}) {
  if (target.stage === 'projects' && target.status === 'running') return '查找已有项目中';
  if (target.stage === 'projects' && target.status === 'failed') return '查找已有项目失败';
  if (target.stage === 'ad-check' && target.status === 'running') return '核对已有广告素材中';
  if (target.stage === 'ad-check' && target.status === 'failed') return '广告素材核对失败';
  if (target.stage === 'cleanup' && target.status === 'running') return '清理未启用项目中';
  if (target.stage === 'ad-verified' && target.status === 'accepted') return '已跟投';
  if (target.stage === 'append' && target.status === 'running') return '正在补素材';
  if (target.stage === 'append' && target.status === 'accepted') return '已补素材';
  if (target.status === 'running') return target.stage === 'materials' ? '核验创意云素材中' : target.stage === 'submit' ? '提交中' : '生成参数中';
  if (target.status === 'accepted') return '创量已受理';
  if (target.status === 'review') return '待核对';
  if (target.status === 'skipped') return '跳过';
  if (target.status === 'failed') {
    return target.stage === 'materials' ? '素材核验失败' : target.stage === 'l1' ? '生成参数失败' : '提交失败';
  }
  return '排队中';
}
export function followTargetResult(target = {}) {
  const parts = [target.tier, followTargetStatus(target)];
  if (target.status === 'accepted' && target.taskId) parts.push('任务 ' + target.taskId);
  else if (target.reason) parts.push(target.reason);
  return parts.join(' · ');
}
export function followBookStatus(task = {}) {
  const targets = Array.isArray(task.targets) ? task.targets : [];
  const running = targets.find(target => target.status === 'running');
  if (running) return followTargetStatus(running);
  if (targets.some(target => target.status === 'queued')) return '排队中';
  if (targets.some(target => target.status === 'accepted')) {
    if (!targets.every(target => target.status === 'accepted')) return '部分成功';
    return targets.some(target => target.stage === 'append') ? '已补素材' : '已跟投';
  }
  if (targets.some(target => target.status === 'review')) return '待核对';
  // 计划书 2-1：两档都没有可用素材（素材核验失败/缺配置跳过）→ 跳过这本并标明原因
  const effective = targets.filter(target => target.status !== 'skipped');
  if (!effective.length || effective.every(target => target.status === 'failed' && target.stage === 'materials')) return '跳过';
  return '失败';
}

export function followResultCopy(target, book) {
  const reason = String(target.reason || '');
  if (target.stage === 'ad-verified') return target.reason || '广告已包含所选素材';
  if (target.stage === 'append') return target.reason || followTargetStatus(target);
  if (target.stage === 'l1' && reason === '平台无书' && followQueueBookTitle(book, [target]) !== book) return '旧版书名解析有误';
  if (target.status === 'accepted') return '创量已受理';
  if (target.status === 'review') return '提交结果待确认';
  if (target.status === 'running' || target.status === 'queued') return followTargetStatus(target);
  if (reason.includes('头条创意词包接口返回服务内部错误（50000）')) return '头条创意词包预览失败（50000）';
  if (/已有提交或待核对记录|已有提交.*拦截/u.test(reason)) return '已有提交或待确认记录，已跳过';
  if (/书籍身份待核对|返回的书名与 L8 选书不一致/u.test(reason)) return '书名不一致，需核对';
  if (/L1 跑手退出码|L1 未返回单条可投放参数/u.test(reason)) return '未能生成推广参数';
  if (/未找到本书的跟投素材/u.test(reason)) return '创意云未找到素材';
  if (/槽位|双槽/u.test(reason)) return '需核对点众槽位';
  if (/^七猫(?:读取会话快照|恢复会话快照|核验会话身份)失败/u.test(reason)) return '七猫会话核验失败';
  if (/身份锚|身份不符|登录|会话/u.test(reason)) return '需核对账户或登录状态';
  if (target.status === 'skipped') return /配置|未登记/u.test(reason) ? '账户档配置待补齐' : '已跳过';
  return followTargetStatus(target);
}

export function followResultSummary(targets, book) {
  const counts = new Map();
  for (const target of targets) {
    const label = followResultCopy(target, book);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, count]) => targets.length > 1 ? `${label}（${count} 档）` : label).join(' · ');
}
