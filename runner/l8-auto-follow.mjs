import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { accSetConfiguredPlatforms, bSetOf } from './acc-sets.mjs';
import { materialBookTitle, followPlatforms, followPlatform } from './panel/l8-material-title.mjs';

export const DEFAULT_FOLLOW_INTERVAL_SECONDS = 120;
const SHORT_WAIT = 5000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const noBookExit5 = new Set(['dz', 'qm', 'zh', 'fq', 'sw', 'fh']);
const materialChecksPath = fileURLToPath(new URL('./tmp/l8-material-checks.json', import.meta.url));

function platformConfigured(account, tier, platform) {
  const entry = bSetOf(tier, account, 'std');
  if (!entry || entry.builtin || entry.l1Only || entry.libIn !== false ||
    !accSetConfiguredPlatforms(entry.plats, account, 'std').includes(platform) || !entry.clTpl?.[platform] ||
    !entry.sysCred?.cl?.account || !entry.sysCred?.cl?.password) return false;
  const node = entry.plats[platform];
  if (platform === '九州') return !!node?.sessionKey && !!node?.idAnchor;
  if (platform === '点众') {
    return ['A','B'].every(slot=>/^\d+$/.test(String(node?.slots?.[slot]?.idAnchor || node?.idAnchor?.[slot] || '').trim()));
  }
  return !['七猫','知乎','宜阅'].includes(platform) || !!node?.idAnchor;
}

function readMaterialChecks(file) {
  try {
    const checks = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(checks) ? checks : [];
  } catch {
    return [];
  }
}

function missingNames(checks, account, task, tier) {
  return new Set(checks.filter(row => row?.account === account && row.chain === 'std' &&
    row.tier === tier && row.platform === task.platform && row.book === task.book).map(row => row.name));
}

function materialMissing(file, account, task, target) {
  if (!target.names.length) return false;
  const names = missingNames(readMaterialChecks(file),account,task,target.tier);
  return target.names.every(name=>names.has(name));
}

function confirmedNoBook(platform, target, result) {
  if (target.stage !== 'l1' || result.status !== 'failed' || result.sessionError) return false;
  const reason = String(result.reason || '').trim();
  return (noBookExit5.has(platform) && reason === 'L1 跑手退出码 5') ||
    /^(?:内容库无此书|双账号均无此书|书库查询空态已渲染（真无书）)/u.test(reason);
}

export function planAutoFollow({ hits, account, tiers, eligible, accepted,
  intervalSeconds = DEFAULT_FOLLOW_INTERVAL_SECONDS, materialChecks = readMaterialChecks(materialChecksPath) }) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 1 || intervalSeconds > 86400) {
    throw Error('跟投派发间隔须为 1 到 86400 秒的整数');
  }
  const groups = new Map();
  for (const row of [...hits].sort((a,b) => Number(b.消耗) - Number(a.消耗))) {
    const spend = Number(row.消耗);
    const platformName = followPlatform(row.剧集);
    const platform = followPlatforms[platformName];
    const name = String(row.素材名称 || '').trim();
    const book = materialBookTitle(name);
    if (!book || book.length > 100 || !name || row.消耗 == null || !Number.isFinite(spend) || spend >= 50 || !platform || platform === 'ga') continue;
    const key = JSON.stringify([platform, book]);
    if (!groups.has(key)) groups.set(key, { book, platform, platformName, names: new Set() });
    groups.get(key).names.add(name);
  }
  const checksByPlatform = new Map();
  const tasks = [];
  for (const { names, ...group } of groups.values()) {
    if (!checksByPlatform.has(group.platformName)) {
      checksByPlatform.set(group.platformName, tiers.map(tier => ({ tier, ...eligible(tier, group.platformName) })));
    }
    const checks = checksByPlatform.get(group.platformName);
    if (checks.some(check => check.reason)) continue;
    const targets = checks.map(({ tier, contextDigest }) => {
      const prior = accepted.get(JSON.stringify([account,tier,group.platform,group.book]));
      const missing = missingNames(materialChecks,account,group,tier);
      const unsubmitted = [...names].filter(name => !prior?.has(name));
      const pending = unsubmitted.filter(name=>!missing.has(name)).slice(0,20);
      const reason = pending.length ? '' : unsubmitted.length ? '创意云无素材（精确核验未命中）' : '本档已有提交或待核对记录';
      return { tier, names: pending, contextDigest: contextDigest || '', status: reason ? 'skipped' : 'queued', reason };
    });
    if (targets.every(target=>target.reason.startsWith('创意云无素材'))) continue;
    tasks.push({ ...group, targets });
  }
  const excludedPlatforms = [...checksByPlatform].flatMap(([platform, checks]) => {
    const missing = checks.filter(check => check.reason).map(check => check.tier);
    return missing.length ? [{ platform, tiers: missing }] : [];
  });
  return { account, tiers, tasks, excludedPlatforms, intervalSeconds, token: digest([account,tiers,tasks,excludedPlatforms,intervalSeconds]) };
}

export function openAutoFollow(file, { execute, reconcile, refresh, now = Date.now, enabled = () => true,
  configured = platformConfigured }) {
  const materialChecksFile = path.join(path.dirname(file), 'l8-material-checks.json');
  let state = null;
  let active = false;
  let lastReviewCheck = -Infinity;
  try { state = JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  function save(next) {
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    const tmp = file+'.'+randomUUID()+'.tmp';
    try {
      fs.writeFileSync(tmp,JSON.stringify(next),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file);
    } finally { fs.rmSync(tmp,{force:true}); }
    state = next;
  }
  if (state) state.intervalSeconds ??= DEFAULT_FOLLOW_INTERVAL_SECONDS;
  const view = () => state && structuredClone(state);
  function deferDispatch(result, intervalSeconds = state.intervalSeconds) {
    const delay = result.status === 'accepted' || result.status === 'review' ? intervalSeconds * 1000 : SHORT_WAIT;
    state.nextAt = Math.max(state.nextAt, (result.at || now()) + delay);
  }
  const selectedTiers = () => state.tiers || [...new Set(state.tasks.flatMap(task=>task.targets.map(target=>target.tier)))];
  function start(plan) {
    if (!enabled()) throw Error('本机未开放自动跟投');
    if (active || (state && ['running','paused','stopping'].includes(state.status))) throw Error('已有一轮自动跟投');
    if (!plan.tasks.some(task => task.targets.some(target => target.status === 'queued'))) throw Error('本轮没有可执行的跟投任务');
    const reviewHolds = [...(state?.reviewHolds || [])];
    for (const task of state?.tasks || []) {
      for (const target of task.targets) {
        if (target.status !== 'review' || !target.runId) continue;
        reviewHolds.push({book:task.book,platform:task.platform,target,intervalSeconds:state.intervalSeconds});
      }
    }
    save({id:randomUUID(),account:plan.account,status:'running',recheck:false,nextAt:Math.max(now(),state?.nextAt || 0),
      intervalSeconds:plan.intervalSeconds ?? DEFAULT_FOLLOW_INTERVAL_SECONDS,
      tiers:plan.tiers, tasks:structuredClone(plan.tasks),reviewHolds});
    return view();
  }
  function control(action) {
    if (!state || !['running','paused','stopping'].includes(state.status)) throw Error('当前没有运行中的队列');
    if (action === 'pause' && state.status === 'running') state.status='paused';
    else if (action === 'continue' && state.status === 'paused' && enabled()) {
      state.status = 'running';
      if (state.refresh?.status === 'failed') delete state.refresh;
    }
    else if (action === 'stop') state.status=active ? 'stopping' : 'stopped';
    else throw Error('该操作与当前队列状态不符');
    save(state);
    return view();
  }
  async function tick() {
    if (!state || active) return;
    // Reconcile interrupted targets even if this round was paused.
    for (const task of state.tasks) {
      for (const target of task.targets.filter(item => item.status === 'running')) {
        const result = reconcile(target);
        if (result.running) return;
        Object.assign(target,result);
        if (refresh) {
          state.recheck = true;
          state.recheckAfter = result.at || now();
        }
        deferDispatch(result);
        save(state);
      }
    }
    if (now() - lastReviewCheck >= 30000) {
      lastReviewCheck = now();
      let changed = false;
      const targets = state.tasks.flatMap(task => task.targets.map(target => ({target,intervalSeconds:state.intervalSeconds})));
      for (const {target, intervalSeconds = DEFAULT_FOLLOW_INTERVAL_SECONDS} of [...targets, ...(state.reviewHolds || [])]) {
        if (target.status !== 'review') continue;
        const result = reconcile(target);
        if (!result || !['accepted','failed'].includes(result.status)) continue;
        Object.assign(target,result);
        if (result.status === 'accepted') deferDispatch(result, intervalSeconds);
        changed = true;
      }
      if (changed) {
        state.reviewHolds = (state.reviewHolds || []).filter(hold => hold.target.status === 'review');
        save(state);
      }
    }
    if (state.status === 'stopping') { state.status='stopped';save(state);return; }
    if (!enabled() || state.status !== 'running') return;
    const task = state.tasks.find(item=>item.targets.some(target=>target.status==='queued'));
    if (!task) { state.status='finished';save(state);return; }
    // 已开始的书先处理完剩余档。runId 随队列保存，重启后仍能识别同一本书。
    if (refresh && state.recheck !== false && !task.targets.some(target=>target.runId)) {
      active = true;
      const attemptedAt = now();
      let needsSave = false;
      try {
        // 兼容更新前保存的队列，用前一次派发结果时间恢复刷新门槛。
        state.recheckAfter ??= state.tasks.flatMap(item=>item.targets).findLast(target=>target.runId)?.at || attemptedAt;
        const waitingSince = state.refresh?.status === 'waiting' ? state.refresh.since : null;
        const plan = await refresh(selectedTiers(), {
          after: state.recheckAfter,
          waitingSince,
          onCollect: () => {
            state.refresh = {status:'running', note:'正在更新起量素材并重新筛选剩余书单'};
            save(state);
          },
        });
        if (plan === null) {
          if (waitingSince == null) {
            state.refresh = {status:'waiting', since:attemptedAt, note:'等待 L8 采集端口空闲，空闲后自动继续'};
            needsSave = true;
          }
          return;
        }
        needsSave = true;
        const fresh = new Map(plan.tasks.map(task=>[JSON.stringify([task.platform,task.book]),task]));
        const excluded = new Map((plan.excludedPlatforms || []).map(item=>[item.platform,item.tiers]));
        for (const task of state.tasks) {
          const current = fresh.get(JSON.stringify([task.platform,task.book]));
          for (const target of task.targets.filter(item=>item.status==='queued')) {
            const candidate = current?.targets.find(item=>item.tier===target.tier);
            const names = target.names.filter(name=>candidate?.names.includes(name));
            if (candidate?.status === 'queued' && names.length && candidate.contextDigest === target.contextDigest) {
              target.names = names;
            } else {
              Object.assign(target,{status:'skipped',reason:candidate?.reason ||
                (excluded.has(task.platformName) ? '平台配置未齐：'+excluded.get(task.platformName).join('、') :
                  candidate?.contextDigest && candidate.contextDigest !== target.contextDigest ? '账户档配置已变化，请重新预览' : '最新起量清单中已无符合条件的原预览素材')});
            }
          }
        }
        state.recheck = false;
        state.refresh = {status:'done', note:'已按最新起量数据筛选剩余书单'};
      } catch (error) {
        needsSave = true;
        if (state.status === 'running') state.status = 'paused';
        state.refresh = {status:'failed', note:'起量数据未更新，已暂停派发。'+error.message};
      } finally {
        active = false;
        if (state.status === 'stopping') {
          state.status = 'stopped';
          needsSave = true;
        }
        if (needsSave) save(state);
      }
      return;
    }
    if (now() < state.nextAt) return;
    const target = task.targets.find(item => item.status === 'queued');
    let missingTiers;
    try {
      missingTiers = selectedTiers().filter(tier=>!configured(state.account,tier,task.platformName));
    } catch {
      state.status = 'paused';
      state.refresh = {status:'failed',note:'无法读取投放账户档，已暂停派发'};
      save(state);
      return;
    }
    if (missingTiers.length) {
      for (const item of state.tasks.filter(item=>item.platform === task.platform)) {
        for (const pending of item.targets.filter(item=>item.status === 'queued')) {
          Object.assign(pending,{status:'skipped',reason:'平台配置未齐：'+missingTiers.join('、')});
        }
      }
      save(state);
      return;
    }
    if (materialMissing(materialChecksFile,state.account,task,target)) {
      Object.assign(target,{status:'skipped',reason:'创意云无素材（精确核验未命中）'});
      save(state);
      return;
    }
    active = true;
    try {
      const stage = (value, matNames) => {
        target.stage = value;
        if (matNames) target.checkedNames = matNames;
        save(state);
      };
      Object.assign(target, { status: 'running', runId: randomUUID() });
      stage('materials');
      let result;
      try { result = await execute(state.account, task, target, stage); }
      catch {
        result = target.stage === 'submit'
          ? { status: 'review', reason: '提交结果待核对' }
          : { status: 'failed', reason: '执行中断，请核对本档状态' };
      }
      if (confirmedNoBook(task.platform,target,result)) {
        result = {status:'skipped',reason:'平台无书'};
      } else if (target.stage === 'materials' && result.reason === '创意云未找到本书的跟投素材' &&
        materialMissing(materialChecksFile,state.account,task,target)) {
        result = {status:'skipped',reason:'创意云无素材（精确核验未命中）'};
      }
      Object.assign(target, result);
      if (refresh) {
        state.recheck = true;
        state.recheckAfter = result.at || now();
      }
      if (result.sessionError) {
        const failures = state.tasks.filter(item => item.platform === task.platform)
          .flatMap(item => item.targets)
          .filter(item => item.tier === target.tier && item.status === 'failed' && item.sessionError === result.sessionError);
        if (failures.length >= 2) {
          for (const item of state.tasks.filter(item => item.platform === task.platform)) {
            for (const pending of item.targets.filter(item => item.tier === target.tier && item.status === 'queued')) {
              Object.assign(pending,{status:'skipped',reason:'本轮暂缓：'+result.reason});
            }
          }
        }
      }
      deferDispatch(result);
      if (state.status === 'stopping') state.status = 'stopped';
      save(state);
    } finally { active=false; }
  }
  return { view,start,control,tick,inFlight:()=>active };
}
