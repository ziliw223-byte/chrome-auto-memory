// Media IDs are strings: platform IDs may exceed JavaScript's safe integer range.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {executionDigest} from './acc-set-context.mjs';
import {followMaterialBook,followPlatforms} from './panel/l8-material-title.mjs';
import {receiptBook} from './l8-project-material.mjs';
import {directSubmitJournal, mediaSubmitJournal} from './l4-submit-journal.mjs';
import {isProvenPreSubmitFailure} from './l4-recovery-store.mjs';
const runner = path.dirname(fileURLToPath(import.meta.url));
export function mediaIds(values) {
  if (!Array.isArray(values) || !values.length || values.some(id=>
    (typeof id !== 'string' && !Number.isSafeInteger(id)) || !/^\d+$/.test(String(id)) || /^0+$/.test(String(id)))) throw Error('媒体账户名单缺失或 ID 无效');
  return [...new Set(values.map(String))].sort();
}
export function assertMediaEcho(planned,prepared,preview,submit) {
  const expected=JSON.stringify(mediaIds(planned));
  for(const ids of [prepared,preview,submit]){
    if(JSON.stringify(mediaIds(ids))!==expected)throw Error('提交媒体账户与预览名单不一致，请重新预览');
  }
}
export function selectedPool(pool, selected) {
  const ids = mediaIds(selected), rows = pool.filter(row=>ids.includes(String(row.id)));
  if (JSON.stringify(mediaIds(rows.map(r=>r.id)))!==JSON.stringify(ids)) throw Error('所选媒体账户已离开账户池，请重新预览');
  return rows;
}
export function readPoolHistory(file=path.join(runner,'tmp/l8-media-pools.json')) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); } catch(e) { if(e.code==='ENOENT')return {}; throw e; }
}
// Keep only the non-secret data necessary to resolve an older run.
export function rememberPool(history,entry,at) {
  if (!entry || entry.chain!=='std' || !entry.pool?.length) return;
  const ids=mediaIds(entry.pool.map(r=>r.id));
  const key=JSON.stringify([entry.acc,entry.id]);
  const versions=history[key]??=[];
  const last=versions.at(-1);
  const digests=Object.keys(entry.plats||{}).map(platform=>executionDigest(entry,platform));
  if (last && JSON.stringify(last.ids)===JSON.stringify(ids)) {
    last.digests=[...new Set([...last.digests,...digests])];return;
  }
  const previous=last?.ids || [];
  versions.push({at,ids,digests,added:ids.filter(id=>!previous.includes(id)),removed:previous.filter(id=>!ids.includes(id))});
}
export function mediaHistory({records,appends=[],history,account,ignoreId,chain='std',resolveAdvertisers}) {
  const indexed=new Map();
  function add(book,platform,fact) {
    const key=JSON.stringify([platform,book]);
    if (!indexed.has(key)) indexed.set(key,[]);
    indexed.get(key).push(fact);
  }
  function scope(tier,at,digest,actual) {
    if (actual) return {ids:mediaIds(actual)};
    const versions=history[JSON.stringify([account,tier])]||[];
    const match=versions.find(v=>digest && v.digests.includes(digest)) ||
      versions.findLast(v=>v.at<=at);
    if (match) return {ids:match.ids};
    return {unknown:true,disjoint:versions[0]?.priorDisjoint || []};
  }
  for(const r of records){
    const {opt,row}=r.input || {};
    if ((ignoreId && r.id===ignoreId) || opt?.acc!==account || row?.chain!==chain || !opt.autoSubmit) continue;
    // The coordinator has no media submission until the target runner prepares its exact accounts.
    if (opt.orangeSeedChoice && !opt.orangeSeedPlan && !r.prepared && !r.resource) continue;
    const result=r.result||{}, status=result.submitState?.status;
    // Older runners can omit the submit receipt when they exit during preparation.
    // A settled init failure with a released (or unallocated) slot never reached submit.
    if (r.status === 'settled' && isProvenPreSubmitFailure(result)) continue;
    const submitted=['accepted','verified'].includes(status);
    const accepted=submitted && /^[1-9]\d*$/.test(String(result.submitState?.taskId || result.taskId || ''));
    if (!submitted && !(r.status==='running' || ['pending','unknown'].includes(status) || result.saveState==='unknown')) continue;
    const fact={...scope(opt.accSet,r.createdAt,opt.accSetContext?.executionDigest,
      r.prepared?.advertiserIds || r.orangeTarget?.advertisers || opt.orangeSeedPlan?.advertisers || row.l8Follow?.advertiserIds || resolveAdvertisers?.(r)),accepted,replayRound:opt.replayRound,recordIds:(row.matNames||[]).map(n=>row.l8Follow?.recordIds?.[n]).filter(Boolean),names:row.matNames||[],at:r.updatedAt,nc:row.nc,requestId:r.id};
    fact.taskId = String(result.submitState?.taskId || result.taskId || '');
    add(receiptBook(row),row.platform,fact);
    if(row.book!==receiptBook(row))add(row.book,row.platform,fact);
  }
  for(const r of appends){
    if(chain!=='std' || r.account!==account || !['review','accepted'].includes(r.status))continue;
    const range=scope(r.tier,r.at,null,r.advertiserIds);
    add(r.book,r.platform,{...range,unverifiedSubset:!r.advertiserIds,accepted:r.status==='accepted',names:r.names||[],at:r.at,append:true});
  }
  return (platform,book)=>indexed.get(JSON.stringify([platform,book]))||[];
}
export const covers=(fact,id)=>fact.unknown ? !fact.disjoint.includes(id) : fact.ids.includes(id);
export function readMediaRecords(dir=path.join(runner,'tmp/l4-recovery')) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f=>/^[a-f0-9-]{36}\.json$/.test(f)).map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')));
}
export function checkMediaSend(facts,ids,now=Date.now(),replayRound) {
  for(const fact of facts) {
    if(!ids.some(id=>covers(fact,id)))continue;
    if(!fact.accepted || (!replayRound && fact.unknown)) {
      const detail = fact.accepted ? '缺媒体账户归属' : fact.taskId ? '任务回执待确认' : '缺可核验的任务ID';
      throw Error('媒体账户历史提交归属或结果待核对：'+detail+
        (fact.requestId ? '，历史请求 '+fact.requestId : '')+(fact.taskId ? '，任务 '+fact.taskId : ''));
    }
    if((replayRound ? fact.replayRound===replayRound : !fact.append && now-fact.at<12*3600e3))throw Error('submit-duplicate-blocked：媒体账户同书同链已有提交');
  }
}

// The caller holds the submit slot. A second claim protects each old record from manual recovery.
export async function reconcileMediaHistory(facts, ids, store, readRecentTaskIds) {
  const pending = [...new Set(facts.filter(fact => !fact.accepted && fact.requestId &&
    ids.some(id => covers(fact,id))).map(fact => fact.requestId))];
  let recentTasks;
  const repaired = [];
  for (const id of pending) {
    let release;
    try {
      release = store.claim(id);
      const record = store.read(id);
      const {row,opt} = record.input;
      const current = record.result?.submitState;
      if (record.status !== 'settled' || !record.prepared?.direct || !opt.autoSubmit ||
          !['pending','unknown','accepted','verified'].includes(current?.status)) continue;
      const preparedIds = record.prepared.advertiserIds;
      const journal = preparedIds
        ? mediaSubmitJournal(opt.acc,row.l8Follow?.book || row.book,row.chain,row.platform,mediaIds(preparedIds),opt.replayRound)
        : directSubmitJournal(opt.acc,row.book,row.chain,row.platform,opt.accSet,record.createdAt);
      const receipt = journal.read();
      const taskId = String(receipt?.taskId || '');
      if (receipt?.requestId !== id || !/^[1-9]\d{0,31}$/.test(taskId) ||
          [record.result.taskId,current.taskId].some(saved => saved && String(saved) !== taskId)) continue;
      if (receipt.status !== 'accepted') {
        if (receipt.status !== 'unknown' || receipt.previewVerified !== true) continue;
        recentTasks ??= Promise.resolve().then(readRecentTaskIds).catch(() => new Set());
        if (!(await recentTasks).has(taskId)) continue;
        journal.write({...receipt,status:'accepted'});
      }
      record.result = {...record.result,ok:true,taskId,
        submitState:{requested:true,status:'accepted',reason:'accepted',taskId},
        note:'已自动核对，创量已受理 · 任务 ' + taskId};
      store.write(record);
      repaired.push(record);
    } catch {
      // A busy record, unusable response or failed write leaves the history blocker in place.
    } finally {
      release?.();
    }
  }
  return repaired;
}

// Build each account's eligible materials, then batch only identical material lists and actions.
export function planMediaTargets({basePlan,params,pools,facts,previous,refresh,checks}) {
  const grouped=new Map(), conflicts=new Set(), excluded=new Map(), holds=new Set(), claimed=new Set();
  const eligibility=new Map();
  function eligible(tier,platform) {
    const key=JSON.stringify([tier,platform]);
    if(!eligibility.has(key)) eligibility.set(key,params.eligible(tier,platform));
    return eligibility.get(key);
  }
  for(const tier of params.tiers) {
    const ids=mediaIds(pools[tier]);
    for(const id of ids) {
      const accepted=new Map();
      const base=basePlan({...params,tiers:[tier],eligible,forRefresh:true,materialChecks:checks,accepted,
        admittedRecordKeys:[],blockedMaterialKeys:[],poolSince:{},
        includeMaterial(platform,book,name,recordId) {
          const prior=facts(platform,book).filter(f=>covers(f,id));
          if(prior.some(f=>f.accepted && !f.unknown && !f.unverifiedSubset && (f.names.includes(name) || (recordId && f.recordIds?.includes(recordId)))))return false;
          if(prior.some(f=>f.unknown || f.unverifiedSubset || !f.accepted)){holds.add(book);return false;}
          const old=previous?.tasks?.find(t=>t.book===book && t.platform===platform);
          if(old?.targets.some(t=>t.advertiserIds?.includes(id) && (t.status==='review' || (refresh && t.status!=='queued')) && t.names.includes(name)))return false;
          return !claimed.has(JSON.stringify([JSON.stringify([platform,book]),id,name]));
        }});
      for(const message of base.identityConflicts)conflicts.add(message);
      for(const row of base.excludedPlatforms)excluded.set(JSON.stringify(row),row);
      for(const task of base.tasks) {
        const target=task.targets[0],key=JSON.stringify([task.platform,task.book]);
        const prior=facts(task.platform,task.book).filter(f=>covers(f,id));
        const names=target.names;
        if(!names.length)continue;
        for(const name of names)claimed.add(JSON.stringify([key,id,name]));
        let group=grouped.get(key);
        if(!group)grouped.set(key,group={...task,targets:[]});
        const mode=prior.length?'append':'launch';
        let batch=group.targets.find(t=>t.tier===tier && t.mediaMode===mode && JSON.stringify(t.names)===JSON.stringify(names));
        if(!batch)group.targets.push(batch={...target,names,mediaMode:mode,advertiserIds:[]});
        batch.advertiserIds.push(id);
      }
    }
  }
  const ranked=[...grouped.values()].sort((a,b)=>Number(!a.targets.some(t=>t.mediaMode==='launch'))-Number(!b.targets.some(t=>t.mediaMode==='launch')));
  return {tasks:refresh?ranked:ranked.slice(0,3),identityConflicts:[...conflicts],excludedPlatforms:[...excluded.values()],heldBooks:[...holds]};
}

// Replay is a fixed, user-selected list built from actual L8 submission receipts.
export function manualReplayTasks({records,facts,pools,eligible,checks=[],missingBooks=[]}) {
  const groups=new Map(), assigned=new Set(), contexts=new Map();
  for(const record of [...records].sort((a,b)=>b.createdAt-a.createdAt)){
    const {row,opt}=record.input||{}, receipt=record.result?.submitState;
    if(opt?.acc!=='A' || row?.chain!=='std' || !row.l8Follow?.book || !['accepted','verified'].includes(receipt?.status) || !receipt.taskId)continue;
    const book=receiptBook(row),platform=row.platform,key=JSON.stringify([platform,book]);
    const platformName=Object.keys(followPlatforms).find(name=>followPlatforms[name]===platform);
    if(!platformName || platform==='ga' || missingBooks.includes(JSON.stringify(['A',platform,book])))continue;
    const prior=facts(platform,book), source=prior.find(f=>f.requestId===record.id && f.accepted && !f.unknown);
    if(!source)continue;
    const kind=row.matKind || 'ordinary';
    for(const [tier,pool] of Object.entries(pools)){
      const scope=JSON.stringify([tier,platform]);
      if(!contexts.has(scope))contexts.set(scope,eligible(tier,platformName));
      const context=contexts.get(scope);
      if(context.reason)continue;
      const names=[...new Set(row.matNames || [])].filter(n=>followMaterialBook(n,null,platformName)===book &&
        !checks.some(c=>c.account==='A' && c.tier===tier && c.chain==='std' && c.book===book && [platform,platformName].includes(c.platform) && c.name===n && (c.matKind||'ordinary')===kind)).slice(0,20);
      if(!names.length)continue;
      const ids=pool.filter(id=>source.ids.includes(id) && !assigned.has(JSON.stringify([key,id])) &&
        !prior.some(f=>!f.accepted && covers(f,id)));
      if(!ids.length)continue;
      for(const id of ids)assigned.add(JSON.stringify([key,id]));
      if(!groups.has(key))groups.set(key,{book,platform,platformName,kinds:{},targets:[]});
      const group=groups.get(key);
      for(const n of names)group.kinds[n]=kind;
      group.targets.push({tier,names,recordIds:row.l8Follow.recordIds || {},advertiserIds:ids,mediaMode:'replay',
        dadui:'3',contextDigest:context.contextDigest,status:'queued',reason:''});
    }
  }
  return [...groups.values()];
}
export function confirmedReplayRound(state,clientRunId,row,opt) {
  if(!state?.manualReplay || !clientRunId.startsWith('l8-l4-') || !opt.confirmReal || !opt.autoSubmit ||
     opt.acc!==state.account || row.chain!=='std')return undefined;
  const task=state.tasks.find(t=>t.platform===row.platform && t.book===row.l8Follow?.book);
  const target=task?.targets.find(t=>t.mediaMode==='replay' && t.status==='running' && t.stage==='submit' &&
    'l8-l4-'+t.runId===clientRunId && t.tier===opt.accSet && t.contextDigest===opt.accSetContext?.executionDigest);
  if(!target || JSON.stringify(target.advertiserIds)!==JSON.stringify(row.l8Follow.advertiserIds) ||
     !row.matNames?.length || !row.matNames.every(n=>target.names.includes(n)))return undefined;
  return state.id;
}
