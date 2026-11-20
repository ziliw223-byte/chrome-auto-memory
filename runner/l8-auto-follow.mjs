import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { materialBookTitle, followPlatforms, followPlatform } from './panel/l8-material-title.mjs';

const WAIT = 120000;
const SHORT_WAIT = 5000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function planAutoFollow({ hits, account, tiers, eligible, accepted }) {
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
  const tasks = [...groups.values()].map(({ names, ...group }) => ({
    ...group, targets: tiers.map(tier => {
      const check = eligible(tier, group.platformName);
      const prior = accepted.get(JSON.stringify([account,tier,group.platform,group.book]));
      const pending = [...names].filter(name => !prior?.has(name)).slice(0,20);
      const reason = check.reason || (pending.length ? '' : '本档已有提交或待核对记录');
      return { tier, names: pending, contextDigest: check.contextDigest || '', status: reason ? 'skipped' : 'queued', reason };
    }),
  }));
  return { account, tasks, token: digest([account,tasks]) };
}

export function openAutoFollow(file, { execute, reconcile, now = Date.now, enabled = () => true }) {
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
  const view = () => state && structuredClone(state);
  function start(plan) {
    if (!enabled()) throw Error('本机未开放自动跟投');
    if (active || (state && ['running','paused','stopping'].includes(state.status))) throw Error('已有一轮自动跟投');
    if (!plan.tasks.some(task => task.targets.some(target => target.status === 'queued'))) throw Error('本轮没有可执行的跟投任务');
    const reviewHolds = [...(state?.reviewHolds || [])];
    for (const task of state?.tasks || []) {
      for (const target of task.targets) {
        if (target.status !== 'review' || !target.runId) continue;
        reviewHolds.push({book:task.book,platform:task.platform,target});
      }
    }
    save({id:randomUUID(),account:plan.account,status:'running',nextAt:Math.max(now(),state?.nextAt || 0),tasks:plan.tasks,reviewHolds});
    return view();
  }
  function control(action) {
    if (!state || !['running','paused','stopping'].includes(state.status)) throw Error('当前没有运行中的队列');
    if (action === 'pause' && state.status === 'running') state.status='paused';
    else if (action === 'continue' && state.status === 'paused' && enabled()) state.status='running';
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
        const delay = result.status === 'accepted' || result.status === 'review' ? WAIT : SHORT_WAIT;
        state.nextAt = Math.max(state.nextAt,(result.at || now()) + delay);
        save(state);
      }
    }
    if (now() - lastReviewCheck >= 30000) {
      lastReviewCheck = now();
      let changed = false;
      for (const target of state.tasks.flatMap(task => task.targets)) {
        if (target.status !== 'review') continue;
        const result = reconcile(target);
        if (!result || !['accepted','failed'].includes(result.status)) continue;
        Object.assign(target,result);
        if (result.status === 'accepted') state.nextAt = Math.max(state.nextAt,(result.at || now()) + WAIT);
        changed = true;
      }
      if (changed) save(state);
    }
    if (state.status === 'stopping') { state.status='stopped';save(state);return; }
    if (!enabled() || state.status !== 'running') return;
    const task=state.tasks.find(item=>item.targets.some(target=>target.status==='queued'));
    if (!task) { state.status='finished';save(state);return; }
    if (now()<state.nextAt) return;
    active=true;
    let nextAt=now()+SHORT_WAIT;
    try {
      for (const target of task.targets.filter(item=>item.status==='queued')) {
        if (state.status !== 'running') break;
        const stage = (value, matNames) => {
          target.stage=value;
          if (matNames) target.checkedNames=matNames;
          save(state);
        };
        Object.assign(target,{status:'running',runId:randomUUID()});
        stage('materials');
        let result;
        try { result=await execute(state.account,task,target,stage); }
        catch { result={status:target.stage==='submit'?'review':'failed',reason:target.stage==='submit'?'提交结果待核对':'执行中断，请核对本档状态'}; }
        Object.assign(target,result);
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
        const delay=result.status==='accepted' || result.status==='review' ? WAIT : SHORT_WAIT;
        nextAt=Math.max(nextAt,(result.at || now())+delay);
        state.nextAt=nextAt;
        save(state);
      }
      if (state.status==='stopping') { state.status='stopped';save(state); }
    } finally { active=false; }
  }
  return { view,start,control,tick,inFlight:()=>active };
}
