import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { accSetConfiguredPlatforms, bSetOf } from './acc-sets.mjs';
import { followQueueBookTitle, followMaterialBook, materialBookTitle, followPlatforms, followPlatform } from './panel/l8-material-title.mjs';

export const DEFAULT_FOLLOW_INTERVAL_SECONDS = 120;
const FOLLOW_POOL_SIZE = 3;
const taskKey = task => JSON.stringify([task.platform,task.book]);
const missingBookKey = (account,platform,book) => JSON.stringify([account,platform,book]);
export const NO_APPEND_PROJECT = '本档有投放记录，但未找到同书可追加的项目';
const materialKey = (account,task,tier,name) => JSON.stringify([account,tier,task.platform,task.book,name]);
const poolAccount = (account, tier, since) => since ? JSON.stringify([account,tier,since]) : account;
const recordKey = (account,platform,type,value) => JSON.stringify([account,platform,type,value]);
function previouslyAdmitted(keys,account,platform,name,id) {
  if (keys.has(recordKey(account,platform,'legacy-name',name))) return true;
  return id ? keys.has(recordKey(account,platform,'id',id)) : keys.has(recordKey(account,platform,'name',name));
}
const inPool = task => task.targets.some(target => ['running','queued'].includes(target.status));

function limitFollowPool(tasks, dispatchBook = null) {
  // Reserve slots for work already running and explicit retries before admitting fresh books.
  const kept = new Set(tasks.filter(task => (taskKey(task) === dispatchBook && inPool(task)) || task.targets.some(target =>
    target.status === 'running' || (target.status === 'queued' && target.retryOf))));
  return tasks.filter(task => {
    if (!inPool(task) || kept.has(task)) return true;
    if (kept.size < FOLLOW_POOL_SIZE) {
      kept.add(task);
      return true;
    }
    task.targets = task.targets.filter(target => target.status !== 'queued');
    return task.started || task.targets.some(target => target.runId);
  });
}

const SHORT_WAIT = 5000;
const ALREADY_TRACKED = '本档已有提交或待核对记录';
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
    row.tier === tier && (row.platform === task.platform || row.platform === task.platformName) && row.book === task.book && (row.matKind || 'ordinary') === (task.kinds?.[row.name] || 'ordinary')).map(row => row.name));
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

export function planAutoFollow({ hits, dadui = null, account, tiers, eligible, accepted, followedBooks = new Set(), missingBookKeys = [], blockedMaterialKeys = [], admittedRecordKeys = [],
  includeMaterial = () => true, poolSince = {}, forRefresh = false, intervalSeconds = DEFAULT_FOLLOW_INTERVAL_SECONDS, materialChecks = readMaterialChecks(materialChecksPath) }) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 1 || intervalSeconds > 86400) {
    throw Error('跟投派发间隔须为 1 到 86400 秒的整数');
  }
  const missingBooks = new Set(missingBookKeys);
  const blockedMaterials = new Set(blockedMaterialKeys);
  const admittedRecords = new Set(admittedRecordKeys);
  const groups = new Map();
  const identityConflicts = new Set();
  for (const row of [...hits].sort((a,b) => Number(b.消耗) - Number(a.消耗))) {
    const spend = Number(row.消耗);
    const platformName = followPlatform(row.剧集);
    const platform = followPlatforms[platformName];
    const name = String(row.素材名称 || '').trim();
    if (!name || row.消耗 == null || !Number.isFinite(spend) || spend >= 100 || !platform || platform === 'ga') continue;
    const id = String(row.素材id ?? '').trim().replace(/^(?:--?|—)$/u,'');
    if (tiers.every(tier=>previouslyAdmitted(admittedRecords,poolAccount(account,tier,poolSince[tier]),platform,name,id))) continue;
    const book = followMaterialBook(name, row.剧集, platformName);
    if (!book || book.length > 100) {
      if (!book && /[+＋]/u.test(materialBookTitle(name))) identityConflicts.add(name+'（'+row.剧集+'）');
      continue;
    }
    if (!includeMaterial(platform,book,name,id) || missingBooks.has(missingBookKey(account,platform,book))) continue;
    const key = JSON.stringify([platform, book]);
    if (!groups.has(key)) groups.set(key, { book, platform, platformName, materials: new Map(), kinds: Object.create(null) });
    const {materials,kinds} = groups.get(key);
    if (/[+＋]/u.test(materialBookTitle(name))) {
      const group = groups.get(key);
      group.seriesByName ??= Object.create(null);
      group.seriesByName[name] = row.剧集;
    }
    kinds[name] = row.素材类型 === '图文' ? 'carousel' : 'ordinary';
    if (!materials.has(name) || (id && !materials.get(name))) materials.set(name, id);
  }
  const checksByPlatform = new Map();
  const firstLaunches = [];
  const supplements = [];
  for (const { materials, ...group } of groups.values()) {
    if (!checksByPlatform.has(group.platformName)) {
      checksByPlatform.set(group.platformName, tiers.map(tier => ({ tier, ...eligible(tier, group.platformName) })));
    }
    const checks = checksByPlatform.get(group.platformName);
    if (checks.some(check => check.reason)) continue;
    const targets = checks.map(({ tier, contextDigest }) => {
      const prior = new Set(accepted.get(JSON.stringify([account,tier,group.platform,group.book])));
      for (const name of Object.keys(group.seriesByName || {})) {
        const legacyBook = materialBookTitle(name);
        if (accepted.get(JSON.stringify([account,tier,group.platform,legacyBook]))?.has(name)) prior.add(name);
      }
      const missing = missingNames(materialChecks,account,group,tier);
      const knownIds = new Set();
      for (const name of prior || []) {
        const id = materials.get(name);
        if (id) knownIds.add(id);
      }
      const unsubmitted = [...materials].filter(([name,id]) => !prior?.has(name) && !knownIds.has(id));
      const owner = poolAccount(account,tier,poolSince[tier]);
      const fresh = unsubmitted.filter(([name,id]) => !previouslyAdmitted(admittedRecords,owner,group.platform,name,id));
      const candidates = fresh.filter(([name]) => !blockedMaterials.has(materialKey(owner,group,tier,name)));
      const pending = [];
      for (const [name,id] of candidates) {
        if (missing.has(name) || (id && knownIds.has(id))) continue;
        // L4 首投每次选择一种素材库；其余类型由下一次采集接续。
        if (pending.length && group.kinds[name] !== group.kinds[pending[0]]) continue;
        pending.push(name);
        if (id) knownIds.add(id);
        if (pending.length === 20) break;
      }
      const reason = pending.length ? '' : candidates.length ? '创意云无素材（精确核验未命中）' : fresh.length ? NO_APPEND_PROJECT : ALREADY_TRACKED;
      const recordIds = Object.fromEntries(pending.filter(name=>materials.get(name)).map(name=>[name,materials.get(name)]));
      return { tier, ...(poolSince[tier] ? {poolSince:poolSince[tier]} : {}), dadui, names: pending, ...(Object.keys(recordIds).length ? {recordIds} : {}), contextDigest: contextDigest || '', status: reason ? 'skipped' : 'queued', reason };
    });
    if (!targets.some(target=>target.status === 'queued')) continue;
    const bucket = followedBooks.has(taskKey(group)) ? supplements : firstLaunches;
    bucket.push({ ...group, targets });
  }
  const ranked = [...firstLaunches, ...supplements];
  const tasks = forRefresh ? ranked : ranked.slice(0, FOLLOW_POOL_SIZE);
  const excludedPlatforms = [...checksByPlatform].flatMap(([platform, checks]) => {
    const missing = checks.filter(check => check.reason).map(check => check.tier);
    return missing.length ? [{ platform, tiers: missing }] : [];
  });
  return { account, tiers, tasks, excludedPlatforms, identityConflicts:[...identityConflicts], intervalSeconds, token: digest([account,tiers,tasks,excludedPlatforms,intervalSeconds]) };
}

export function openAutoFollow(file, { execute, reconcile, readUpdate, collect, needsSnapshot, now = Date.now, enabled = () => true,
  poolCutovers = {}, clearedSubmitBlock = () => false, configured = platformConfigured }) {
  const materialChecksFile = path.join(path.dirname(file), 'l8-material-checks.json');
  let state = null;
  let active = false;
  let collection = null;
  let lastReviewCheck = -Infinity;
  try { state = JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const missingBooks = new Set(state?.missingBookKeys || []);
  const blockedMaterials = new Set(state?.blockedMaterialKeys || []);
  const admittedRecords = new Set(state?.admittedRecordKeys || []);
  function admissionKeys(account,task,target) {
    if (target.advertiserIds) return [];
    const scope = poolAccount(account,target.tier,target.poolSince);
    return (target.names || []).flatMap(name=>{
      const id = target.recordIds?.[name];
      return id ? [recordKey(scope,task.platform,'id',id),recordKey(scope,task.platform,'name',name)]
        : [recordKey(scope,task.platform,'legacy-name',name)];
    });
  }
  function rememberAdmissions(account,tasks,legacy = false) {
    for (const task of tasks) {
      for (const target of task.targets) {
        if (legacy || target.status === 'queued') {
          for (const key of admissionKeys(account,task,target)) admittedRecords.add(key);
        }
      }
    }
  }
  function releaseUnsentAdmissions(round) {
    if (!['finished','stopped'].includes(round.status)) return;
    const release = new Set(), keep = new Set();
    for (const task of round.tasks) {
      for (const target of task.targets) {
        const uniqueChoice = target.materialChoices?.length && target.materialChoices.every(choice =>
          choice.candidates?.length === 1 && !target.selectedIds?.[choice.name]);
        const retryable = target.poolSince && target.status === 'failed' &&
          ((target.stage === 'materials' && (target.reason === 'fetch failed' || uniqueChoice)) ||
           (target.stage === 'submit' && clearedSubmitBlock(round.account,task,target)));
        for (const key of admissionKeys(round.account,task,target)) (retryable ? release : keep).add(key);
      }
    }
    for (const key of release) if (!keep.has(key)) admittedRecords.delete(key);
  }
  function rememberProjectMiss(task,target) {
    if (target.stage !== 'projects' || target.status !== 'failed' || target.reason !== NO_APPEND_PROJECT) return;
    for (const name of target.checkedNames ?? target.names) {
      blockedMaterials.add(materialKey(poolAccount(state.account,target.tier,target.poolSince),task,target.tier,name));
    }
  }
  function filterQueuedMaterials(account,task) {
    for (const target of task.targets) {
      if (target.status !== 'queued' || target.advertiserIds) continue;
      target.names = target.names.filter(name=>!blockedMaterials.has(materialKey(poolAccount(account,target.tier,target.poolSince),task,target.tier,name)));
      if (!target.names.length) Object.assign(target,{status:'skipped',reason:NO_APPEND_PROJECT});
    }
  }
  function rememberMissing(task) {
    missingBooks.add(missingBookKey(state.account,task.platform,task.book));
    for (const pending of task.targets) {
      if (pending.status === 'queued') Object.assign(pending,{status:'skipped',reason:'平台无书'});
    }
  }
  function save(next) {
    releaseUnsentAdmissions(next);
    next.admittedRecordKeys = [...admittedRecords];
    next.blockedMaterialKeys = [...blockedMaterials];
    next.missingBookKeys = [...missingBooks];
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    const tmp = file+'.'+randomUUID()+'.tmp';
    try {
      fs.writeFileSync(tmp,JSON.stringify(next),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file);
    } finally { fs.rmSync(tmp,{force:true}); }
    state = next;
  }
  if (state) {
    // Recover admissions made on the replacement pool before cutover tracking was installed.
    // An unsuccessful lookup based on old project history is eligible for a fresh lookup.
    for (const task of state.tasks) {
      for (const target of task.targets) {
        const since = poolCutovers[state.account]?.[target.tier];
        if (!since || target.poolSince || state.snapshotAt < since || target.reason === NO_APPEND_PROJECT) continue;
        if (!['accepted','review','failed'].includes(target.status)) continue;
        target.poolSince = since;
        rememberAdmissions(state.account,[{...task,targets:[target]}],true);
      }
    }
    for (const task of state.tasks) {
      if (task.targets.some(target => target.status === 'skipped' && target.reason === '平台无书' &&
          followQueueBookTitle(task.book,[target]) === task.book)) rememberMissing(task);
    }
    for (const task of state.tasks) {
      for (const target of task.targets) rememberProjectMiss(task,target);
      filterQueuedMaterials(state.account,task);
    }
    state.blockedMaterialKeys = [...blockedMaterials];
    state.missingBookKeys = [...missingBooks];
    if (!Object.hasOwn(state,'dispatchBook')) {
      const unfinished = state.tasks.find(task => task.started && inPool(task));
      state.dispatchBook = unfinished ? taskKey(unfinished) : null;
    }
    if (state.status === 'stopping') prepareStop();
    state.intervalSeconds ??= DEFAULT_FOLLOW_INTERVAL_SECONDS;
    state.snapshotAt ??= 0;
    // Old previews could persist a book made entirely of pre-dispatch duplicate placeholders.
    state.tasks = state.tasks.filter(task => !task.targets.length || !task.targets.every(target =>
      target.status === 'skipped' && !target.runId &&
      (target.reason === ALREADY_TRACKED || target.reason?.startsWith('创意云无素材'))));
    if (!state.manualReplay) state.tasks = limitFollowPool(state.tasks,state.dispatchBook);
    if (!state.admittedRecordKeys) rememberAdmissions(state.account,state.tasks,true);
    releaseUnsentAdmissions(state);
    state.admittedRecordKeys = [...admittedRecords];
    state.poolKeys ??= state.tasks.filter(inPool).map(taskKey);
    state.collectRequested ??= !!collect && state.recheck === true;
    if (collect && ['running','waiting'].includes(state.refresh?.status)) state.collectRequested = true;
  }
  const view = () => state && structuredClone(state);
  function deferDispatch(result, intervalSeconds = state.intervalSeconds) {
    const delay = result.status === 'accepted' || result.status === 'review' ? intervalSeconds * 1000 : SHORT_WAIT;
    state.nextAt = Math.max(state.nextAt, (result.at || now()) + delay);
  }
  const scopeKey = (task,target) => JSON.stringify([task.platform,target.tier]);
  function rememberContexts(contexts, tasks) {
    for (const task of tasks) {
      for (const target of task.targets) contexts[scopeKey(task,target)] ??= target.contextDigest;
    }
    return contexts;
  }
  function applyLatestSnapshot() {
    if (!readUpdate) return;
    let update;
    try { update = readUpdate(state.snapshotAt, selectedTiers()); }
    catch (error) {
      if (state.refresh?.note !== error.message) {
        state.refresh = {status:'failed',note:error.message};
        save(state);
      }
      return;
    }
    if (!update || update.at < state.snapshotAt) return;

    if (state.pools && JSON.stringify(state.pools)!==JSON.stringify(update.plan.pools)) {
      state.status='paused';
      state.refresh={status:'failed',note:'媒体账户池已变化，请结束旧轮次并重新预览'};
      save(state);
      return;
    }
    const contexts = rememberContexts(state.contexts || {}, state.tasks);
    const history = new Map(state.tasks.map(task => [taskKey(task), {
      ...task, targets:task.targets.filter(target=>target.status !== 'queued' || target.retryOf),
    }]));
    const failures = new Map();
    const pausedScopes = new Set();
    for (const task of history.values()) {
      for (const target of task.targets) {
        if (!target.sessionError || target.status !== 'failed') continue;
        const scope = scopeKey(task,target);
        const key = JSON.stringify([scope,target.sessionError]);
        const count = (failures.get(key) || 0)+1;
        failures.set(key,count);
        if (count >= 2) pausedScopes.add(scope);
      }
    }

    const tasks = [];
    for (const fresh of update.plan.tasks) {
      if (missingBooks.has(missingBookKey(state.account,fresh.platform,fresh.book))) continue;
      const key = taskKey(fresh);
      const task = history.get(key) || {...fresh,targets:[]};
      for (const candidate of fresh.targets) {
        if (candidate.status !== 'queued') continue;
        const scope = scopeKey(fresh,candidate);
        if (pausedScopes.has(scope)) continue;
        if (Object.hasOwn(contexts,scope) && contexts[scope] !== candidate.contextDigest) continue;
        const prior = task.targets.filter(target=>target.tier === candidate.tier && (!candidate.advertiserIds ||
          JSON.stringify(target.advertiserIds)===JSON.stringify(candidate.advertiserIds)));
        if (prior.some(target=>target.reason === '平台无书')) continue;
        const attempted = new Set(prior.flatMap(target=>target.names));
        const names = candidate.names.filter(name=>!attempted.has(name) &&
          (candidate.advertiserIds || !previouslyAdmitted(admittedRecords,poolAccount(state.account,candidate.tier,candidate.poolSince),fresh.platform,name,candidate.recordIds?.[name])) &&
          (candidate.advertiserIds || !blockedMaterials.has(materialKey(poolAccount(state.account,candidate.tier,candidate.poolSince),fresh,candidate.tier,name))));
        if (names.length) {
          if (fresh.seriesByName) task.seriesByName = {...task.seriesByName,...fresh.seriesByName};
          task.kinds = {...task.kinds,...fresh.kinds};
          task.targets.push({...candidate,names});
        }
      }
      if (task.targets.length) tasks.push(task);
      history.delete(key);
    }
    tasks.push(...[...history.values()].filter(task=>task.targets.length));
    const admitted = limitFollowPool(tasks);
    rememberAdmissions(state.account,admitted);
    save({...state,tasks:admitted,poolKeys:admitted.filter(inPool).map(taskKey),snapshotAt:update.at,collectRequested:false,
      contexts:rememberContexts(contexts,tasks),
      refresh:{status:'done',note:'已切换到最新起量素材'}});
  }
  function requestCollection(task) {
    if (!state.manualReplay && state.status !== 'stopping' && collect && !collection && !task.targets.some(target=>target.status === 'queued')) {
      state.collectRequested = true;
    }
  }
  function startCollection() {
    if (state.manualReplay || !collect || collection || !state.collectRequested) return;
    let job;
    try { job = collect(); }
    catch (error) { job = Promise.reject(error); }
    if (!job) {
      if (state.refresh?.status !== 'waiting') {
        state.refresh = {status:'waiting',note:'等待采集端口空闲'};
        save(state);
      }
      return;
    }
    const {id,snapshotAt} = state;
    collection = job.catch(error => {
      if (state.id !== id || state.snapshotAt !== snapshotAt || !['running','paused'].includes(state.status)) return;
      state.refresh = {status:'failed',note:'新一轮采集失败，保留现有素材。'+error.message};
      save(state);
    }).finally(()=>{ collection=null; });
    state.collectRequested = false;
    state.refresh = {status:'running',note:'正在后台采集新素材'};
    save(state);
  }
  const selectedTiers = () => state.tiers || [...new Set(state.tasks.flatMap(task=>task.targets.map(target=>target.tier)))];
  function start(plan) {
    if (!enabled()) throw Error('本机未开放自动跟投');
    if (active || (state && ['running','paused','stopping'].includes(state.status))) throw Error('已有一轮自动跟投');
    const candidates = structuredClone(plan.tasks).filter(task => !missingBooks.has(missingBookKey(plan.account,task.platform,task.book)));
    for (const task of candidates) {
      for (const target of task.targets) {
        if (target.status !== 'queued') continue;
        target.names = target.names.filter(name=>target.advertiserIds || !previouslyAdmitted(admittedRecords,poolAccount(plan.account,target.tier,target.poolSince),task.platform,name,target.recordIds?.[name]));
        if (!target.names.length) Object.assign(target,{status:'skipped',reason:'采集记录已入过池'});
      }
      filterQueuedMaterials(plan.account,task);
    }
    if (!candidates.some(task => task.targets.some(target => target.status === 'queued'))) throw Error('本轮没有可执行的跟投任务');
    const reviewHolds = [...(state?.reviewHolds || [])];
    for (const task of state?.tasks || []) {
      for (const target of task.targets) {
        if (target.status !== 'review' || !target.runId) continue;
        reviewHolds.push({book:task.book,platform:task.platform,platformName:task.platformName,target,intervalSeconds:state.intervalSeconds});
      }
    }
    const tasks = plan.manualReplay ? candidates.filter(inPool) : limitFollowPool(candidates.filter(inPool));
    rememberAdmissions(plan.account,tasks);
    save({id:randomUUID(),manualReplay:plan.manualReplay===true,account:plan.account,status:'running',snapshotAt:plan.snapshotAt ?? 0,
      collectRequested:false,contexts:rememberContexts({},plan.tasks),nextAt:Math.max(now(),state?.nextAt || 0),
      intervalSeconds:plan.intervalSeconds ?? DEFAULT_FOLLOW_INTERVAL_SECONDS,
      tiers:plan.tiers,pools:plan.pools,tasks,poolKeys:tasks.filter(inPool).map(taskKey),reviewHolds});
    return view();
  }
  async function loadChoices(roundId,runId,lookup) {
    const task=state?.tasks.find(item=>item.targets.some(t=>t.runId===runId && t.status==='failed'));
    const target=task?.targets.find(t=>t.runId===runId);
    if (!enabled() || state?.id!==roundId || !runId || !target || target.stage!=='materials' ||
        target.reason!=='图文全名匹配多个 ID，请按 ID 选择') throw Error('素材失败记录已变化');
    if (!target.materialChoices) {
      const choices=await lookup(state.account,task,target);
      if (!Array.isArray(choices)) throw Error(choices?.note || '暂时无法读取图文候选');
      if (state.id!==roundId || !state.tasks.includes(task) || !task.targets.includes(target) || target.status!=='failed') throw Error('失败记录已变化');
      target.materialChoices=choices;
      save(state);
    }
    return view();
  }
  function retry(roundId, runId, selections={}) {
    if (!enabled() || !state || state.id !== roundId || !runId ||
        !['running','paused','finished','stopped'].includes(state.status)) throw Error('本轮状态已变更，请刷新后重试');
    for (const task of state.tasks) {
      const index = task.targets.findIndex(target => target.runId === runId && target.status === 'failed');
      if (index < 0) continue;
      if (missingBooks.has(missingBookKey(state.account,task.platform,task.book))) throw Error('平台无书');
      if (!inPool(task) && state.tasks.filter(inPool).length >= FOLLOW_POOL_SIZE) throw Error('跟投池已满，请等有空位后重试');
      const {tier,contextDigest,dadui} = task.targets[index];
      const names = task.targets[index].names.filter(name=>task.targets[index].advertiserIds || !blockedMaterials.has(materialKey(poolAccount(state.account,tier,task.targets[index].poolSince),task,tier,name)));
      if (!names.length) throw Error(NO_APPEND_PROJECT);
      const target=task.targets[index];
      if (target.reason==='图文全名匹配多个 ID，请按 ID 选择' && !target.materialChoices) throw Error('请先查看图文候选');
      const selectedIds={...target.selectedIds};
      const choices=(target.materialChoices || []).filter(choice=>names.includes(choice.name));
      if (!selections || typeof selections!=='object' || Array.isArray(selections) ||
          Object.keys(selections).some(name=>!choices.some(choice=>choice.name===name))) throw Error('素材选择与本档失败记录不符');
      for (const {name,candidates} of choices) {
        const value=selections[name];
        const ids=[...new Set(Array.isArray(value)?value:[value])];
        if (!ids.length || ids.some(id=>!candidates.some(candidate=>candidate.id===id))) throw Error('请为每条冲突素材选择有效的候选 ID');
        selectedIds[name]=ids;
      }
      if (names.reduce((count,name)=>count+(Array.isArray(selectedIds[name])?selectedIds[name].length:1),0)>20) {
        throw Error('单档每次最多可投 20 个素材 ID，请减少勾选');
      }
      task.targets[index] = {tier,names,contextDigest,dadui,poolSince:target.poolSince,...(target.advertiserIds?{advertiserIds:target.advertiserIds,mediaMode:target.mediaMode}:{}),recordIds:target.recordIds,selectedIds,status:'queued',retryOf:runId};
      if (!state.poolKeys.includes(taskKey(task))) {
        state.poolKeys = state.tasks.filter(inPool).map(taskKey);
      }
      if (state.status === 'finished') state.status = 'running';
      if (state.status === 'stopped') state.status = 'paused';
      save(state);
      return view();
    }
    throw Error('该失败记录已变更，请查看最新队列');
  }
  function prepareStop() {
    for (const task of state.tasks) {
      if (task.started || task.targets.some(target => target.runId || target.retryOf)) continue;
      for (const target of task.targets.filter(target => target.status === 'queued')) {
        Object.assign(target,{status:'skipped',reason:'已结束本轮，未开始跟投'});
      }
    }
    state.collectRequested = false;
    delete state.refresh;
    state.status = 'stopping';
  }
  function finishStop() {
    if (state.status === 'stopping' && !state.tasks.some(inPool)) state.status = 'stopped';
  }
  function control(action) {
    if (!state || !['running','paused','stopping'].includes(state.status)) throw Error('当前没有运行中的队列');
    if (action === 'pause' && state.status === 'running') state.status='paused';
    else if (action === 'continue' && state.status === 'paused' && enabled()) {
      state.status = state.resumeStopping ? 'stopping' : 'running';
      delete state.resumeStopping;
      if (state.refresh?.status === 'failed') delete state.refresh;
    }
    else if (action === 'stop') {
      prepareStop();
      finishStop();
    }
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
        requestCollection(task);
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
    if (state.status === 'stopping') {
      finishStop();
      if (state.status === 'stopped') { save(state); return; }
    }
    if (!enabled() || !['running','stopping'].includes(state.status)) return;
    // Keep the entire admitted batch until all its dispatches have settled.
    const unfinished = state.tasks.find(task => taskKey(task) === state.dispatchBook &&
      task.targets.some(target => target.status === 'queued'));
    if (state.status === 'running') {
      if (!state.tasks.some(inPool) && !collection) {
        state.dispatchBook = null;
        if (state.manualReplay) { state.status='finished';save(state);return; }
        if (needsSnapshot?.()) {
          if (state.refresh?.status === 'failed') {
            state.status = 'paused';
            save(state);
          } else {
            state.collectRequested = true;
            startCollection();
          }
          return;
        }
        applyLatestSnapshot();
      }
      startCollection();
    }
    const task = unfinished || state.tasks.find(item=>item.targets.some(target=>target.status==='queued'));
    if (!task) {
      if (state.status === 'running' && !collection && !state.collectRequested) { state.status='finished';save(state); }
      return;
    }
    if (now() < state.nextAt) return;
    const target = task.targets.find(item => item.status === 'queued');
    let missingTiers;
    try {
      missingTiers = selectedTiers().filter(tier=>!configured(state.account,tier,task.platformName));
    } catch {
      state.resumeStopping = state.status === 'stopping';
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
      requestCollection(task);
      save(state);
      return;
    }
    state.dispatchBook = taskKey(task);
    task.started = true;
    if (materialMissing(materialChecksFile,state.account,task,target)) {
      Object.assign(target,{status:'skipped',reason:'创意云无素材（精确核验未命中）'});
      requestCollection(task);
      save(state);
      return;
    }
    active = true;
    try {
      const stage = (value, matNames, linkReceipt) => {
        target.stage = value;
        if (matNames) target.checkedNames = matNames;
        if (linkReceipt) target.linkReceipt = linkReceipt;
        save(state);
      };
      Object.assign(target, { status: 'running', runId: randomUUID() });
      stage('materials');
      let result;
      try { result = await execute(state.account, task, target, stage); }
      catch {
        result = ['append','submit'].includes(target.stage)
          ? { status: 'review', reason: '提交结果待核对' }
          : { status: 'failed', reason: '执行中断，请核对本档状态' };
      }
      if (confirmedNoBook(task.platform,target,result)) {
        rememberMissing(task);
        result = {status:'skipped',reason:'平台无书'};
      } else if (target.stage === 'materials' && result.reason === '创意云未找到本书的跟投素材' &&
        materialMissing(materialChecksFile,state.account,task,target)) {
        result = {status:'skipped',reason:'创意云无素材（精确核验未命中）'};
      }
      Object.assign(target, result);
      rememberProjectMiss(task,target);
      requestCollection(task);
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
      finishStop();
      save(state);
    } finally { active=false; }
  }
  return { view,start,control,loadChoices,retry,tick,inFlight:()=>active };
}
