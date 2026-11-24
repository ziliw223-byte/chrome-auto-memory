// Exact account + strategy write-ahead journal. Unknown never expires into retryable.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openRecoveryStore } from './l4-recovery-store.mjs';
const DEFAULT=path.join(path.dirname(fileURLToPath(import.meta.url)),'tmp/l4-submit-journal');
const directKey = fields => 'direct-' + createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const acceptedInWindow = fact => fact?.status === 'accepted' && !(Date.now() - fact.at >= 12 * 3600e3);
const duplicate = () => Object.assign(Error('submit-duplicate-blocked：本平台本 BID 同书同链已有提交'), { exit: 5 });
const bidKey = value => String(value || '').trim() || 'bid-1';

export function legacyDirectSubmissions(acct, bookName, chainKey, platform, readRecovery = openRecoveryStore().read) {
  return [[bookName, chainKey], [bookName, chainKey, platform]].flatMap(fields => {
    const fact = submitJournal(acct, directKey(fields)).read();
    if (!fact) return [];
    let owner;
    try { owner = readRecovery(fact.requestId); } catch {}
    const row = owner?.input?.row;
    const scoped = owner?.prepared?.direct === true && owner.input.opt.acc === acct &&
      row?.book === bookName && row.chain === chainKey && /^[a-z]+$/.test(row.platform || '') &&
      (fields.length === 2 || row.platform === platform) &&
      (!owner.result?.taskId || owner.result.taskId === fact.taskId);
    return [{ fact, version: fields.length - 1, platform: scoped ? row.platform : '', bid: scoped ? bidKey(owner.input.opt.accSet) : '' }];
  });
}

// The local full-pool replacement boundary is shared with the L8 planner.
export function directPoolSince(acct, chain, bid, at = Date.now()) {
  if (chain !== 'std') return 0;
  const file = path.join(path.dirname(DEFAULT), 'l8-pool-cutovers.json');
  let cutovers;
  try { cutovers = JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  const since = cutovers[acct]?.[bidKey(bid)];
  if (since == null) return 0;
  if (!Number.isSafeInteger(since) || since <= 0) throw Error('账户池切换时间无效');
  return at >= since ? since : 0;
}

export function directSubmitJournal(acct, bookName, chainKey, platform, bid, at = Date.now()) {
  if (!bookName || !chainKey || !/^[a-z]+$/.test(platform || '')) throw Error('submit-journal-identity-invalid');
  const scopeBid = bidKey(bid);
  const since = directPoolSince(acct,chainKey,bid,at);
  const fields = [bookName,chainKey,platform,scopeBid];
  const journal = submitJournal(acct, directKey(since ? [...fields,since] : fields));
  const legacy = () => {
    const rows = legacyDirectSubmissions(acct,bookName,chainKey,platform);
    if (!since) return rows;
    const previous = submitJournal(acct,directKey(fields)).read();
    if (previous) rows.unshift({fact:previous,platform,bid:scopeBid});
    // Pre-upgrade sends on the replacement pool used the old key. Keep them and any uncertain sends.
    return rows.filter(({fact}) => fact.status !== 'accepted' || !Number.isFinite(fact.at) || fact.at >= since);
  };
  const matches = item => item.platform === platform && item.bid === scopeBid;
  return {
    ...journal,
    read() {
      return journal.read() || legacy().find(matches)?.fact || null;
    },
    begin(requestId, options = {}) {
      for (const item of legacy()) {
        if (!item.platform || matches(item)) {
          if (options.allowNewRequest && item.fact.status === 'accepted' && item.fact.requestId !== requestId) continue;
          if (acceptedInWindow(item.fact) && matches(item)) throw duplicate();
          if (item.fact.status !== 'accepted' || acceptedInWindow(item.fact)) {
            throw Object.assign(Error('submit-legacy-unresolved：旧提交归属或结果待核对'), { exit: 6, submitAttempted: true });
          }
        }
      }
      return journal.begin(requestId, options);
    },
  };
}
export function mediaSubmitJournal(acct,book,chain,platform,ids,replayRound) {
  return submitJournal(acct,directKey(['advertisers',book,chain,platform,[...ids].sort(),...(replayRound?[replayRound]:[])]));
}
export function submitJournal(acct,strategyId,dir=process.env.L4_SUBMIT_JOURNAL_DIR||DEFAULT) {
  const direct = /^direct-[a-f0-9]{64}$/.test(String(strategyId));
  if(!['A','B','C'].includes(acct)||(!direct&&!/^[0-9]+$/.test(String(strategyId))))throw Error('submit-journal-identity-invalid');
  const key=createHash('sha256').update(acct+'|'+strategyId).digest('hex'),target=path.join(dir,key+'.json');
  const read=()=>{try{return JSON.parse(fs.readFileSync(target,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
  const write=fact=>{fs.mkdirSync(dir,{recursive:true,mode:0o700});const tmp=target+'.'+randomUUID();try{fs.writeFileSync(tmp,JSON.stringify({version:1,acct,strategyId:String(strategyId),...fact,at:Date.now()}),{mode:0o600,flag:'wx'});fs.renameSync(tmp,target);}finally{try{fs.unlinkSync(tmp);}catch{}}};
  const begin=(requestId='',{allowNewRequest=false}={})=>{fs.mkdirSync(dir,{recursive:true,mode:0o700});const lock=target+'.lock';let fd;try{fd=fs.openSync(lock,'wx',0o600);fs.writeFileSync(fd,String(process.pid));}catch(e){throw Object.assign(Error('submit-journal-busy：已有提交占用，先核对结果'),{exit:6,submitAttempted:true});}finally{if(fd!=null)fs.closeSync(fd);}const release=()=>{try{fs.unlinkSync(lock);}catch{}};try{const old=read();const canReplace = direct && old?.status === 'accepted' && (allowNewRequest ? !!requestId && old.requestId !== requestId : Date.now()-old.at>=12*3600e3);if(direct && acceptedInWindow(old) && !canReplace)throw duplicate();if(old && !canReplace)throw Object.assign(Error('submit-journal-existing：已有提交事实，禁止重新提交'),{exit:6,submitAttempted:true,taskId:old.taskId||''});write({status:'unknown',taskId:'',requestId});return release;}catch(e){release();throw e;}};
  return {read,write,begin};
}
