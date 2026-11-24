// Server-owned local recovery facts; never store credentials or raw strategy config.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clone = x => JSON.parse(JSON.stringify(x));
export function isProvenPreSubmitFailure(result = {}) {
  const submission = result.submitState;
  return result.saveState === 'not-sent' && result.saveStage === 'init' && result.timeout === false &&
    ['released','not-allocated'].includes(result.ledger) && submission?.status === 'unknown' &&
    submission.reason === 'receipt-missing' && !submission.taskId && !result.taskId && !result.strategyId && !result.error;
}
export function recoveryAction(result = {}) {
  if (result.ok === true || (result.autoSubmit === true && result.saveState === 'not-sent' && result.submitState?.reason === 'duplicate-blocked')) return 'none';
  if (isProvenPreSubmitFailure(result)) return 'create-retry';
  if (result.autoSubmit === true && ['pending','accepted','unknown'].includes(result.submitState?.status)) return 'reconcile';
  if (result.saveState === 'not-sent') return 'create-retry';
  if (['saved','verified'].includes(result.saveState) && result.strategyId && result.autoSubmit === true && result.submitState?.status === 'failed' && result.submitState.reason !== 'duplicate-blocked') return 'submit-resume';
  return 'reconcile';
}
export function openRecoveryStore(dir = path.join(ROOT, 'runner/tmp/l4-recovery')) {
  const file = id => { if (!/^[a-f0-9-]{36}$/.test(String(id))) throw Error('recovery-id-invalid'); return path.join(dir, id + '.json'); };
  const read = id => JSON.parse(fs.readFileSync(file(id), 'utf8'));
  const write = row => { fs.mkdirSync(dir,{recursive:true,mode:0o700}); const target=file(row.id),tmp=target+'.'+randomUUID()+'.tmp'; try { fs.writeFileSync(tmp,JSON.stringify(row),{mode:0o600,flag:'wx'});fs.renameSync(tmp,target); } finally { try { fs.unlinkSync(tmp); } catch {} } return row; };
  function alive(pid) { try { process.kill(pid,0);return true; } catch {return false;} }
  const view = row => ({ id:row.id, action:row.status==='running'?'reconcile':recoveryAction(row.result), saveState:row.result?.saveState||'unknown', submitState:row.result?.submitState||null, strategyId:String(row.result?.strategyId||''),taskId:String(row.result?.taskId||''),running:row.status==='running'&&alive(row.pid),note:row.status==='running'?'原执行在途或结果待核对，未重复派发':'' });
  function claim(id) {
    const lock=file(id)+'.lock';fs.mkdirSync(dir,{recursive:true,mode:0o700});
    for(let attempt=0;attempt<2;attempt++) {
      let fd;try{fd=fs.openSync(lock,'wx',0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);return ()=>{try{fs.unlinkSync(lock);}catch{}};}
      catch(error){if(fd!=null)try{fs.closeSync(fd);}catch{};if(error.code!=='EEXIST')throw error;let pid;try{pid=Number(fs.readFileSync(lock,'utf8'));}catch{};if(!pid||alive(pid)||attempt)throw Error('recovery-busy');try{fs.unlinkSync(lock);}catch{throw Error('recovery-busy');}}
    }
    throw Error('recovery-busy');
  }
  function create(input) { const row={version:1,id:randomUUID(),clientRunId:String(input.clientRunId||'').slice(0,100),createdAt:Date.now(),updatedAt:Date.now(),status:'ready',input:{row:Object.fromEntries(['book','page','params','promoteLink','platform','platCN','chain','slot','nc','fg','productId','productName','ingestEbpId','matKind','matIds','matNames','matGroupIds','matGroupNames','l8Follow'].filter(k=>Object.hasOwn(input.row,k)).map(k=>[k,clone(input.row[k])])),opt:clone(input.opt)},result:{saveState:'not-sent'}};return write(row); }
  function findClient(clientRunId) { if(!clientRunId)return null;try {for(const name of fs.readdirSync(dir)){if(!/^[a-f0-9-]{36}[.]json$/.test(name))continue;const row=read(name.slice(0,-5));if(row.clientRunId===clientRunId)return row;}}catch(e){if(e.code!=='ENOENT')throw e;}return null; }
  function start(row, groups) {const latest=read(row.id);if(groups)Object.assign(latest.input.row,groups);latest.status='running';latest.pid=process.pid;latest.updatedAt=Date.now();latest.result={...latest.result,saveState:latest.result?.saveState==='not-sent'?'unknown':latest.result?.saveState||'unknown'};write(latest);Object.assign(row,latest);return row;}
  function settle(row,result) {const latest=read(row.id);latest.status='settled';latest.updatedAt=Date.now();latest.result=clone(result);write(latest);Object.assign(row,latest);return row;}
  function resource(id,resource) {const row=read(id);row.resource=clone(resource);write(row);}
  let followCache = { key: '', at: 0, rows: [] };
  function followedMaterials(accounts) {
    const key = accounts.join(',');
    if (followCache.key === key && Date.now() - followCache.at < 10000) return followCache.rows;
    const byBook = new Map();
    let files;
    try { files = fs.readdirSync(dir); } catch { return []; }
    for (const name of files) {
      if (!/^[a-f0-9-]{36}[.]json$/.test(name)) continue;
      let record;
      try { record = read(name.slice(0, -5)); } catch { continue; }
      const input = record.input?.row;
      const book = input?.l8Follow?.book;
      const submission = record.result?.submitState;
      if (!book || !accounts.includes(record.input?.opt?.acc) || !['accepted', 'verified'].includes(submission?.status) ||
          !/^[1-9]\d*$/.test(String(submission.taskId || record.result?.taskId || ''))) continue;
      if (!byBook.has(book)) byBook.set(book, new Set());
      for (const material of input.matNames || []) if (material) byBook.get(book).add(material);
    }
    const rows = [...byBook].map(([book, names]) => ({ book, names: [...names] }));
    followCache = { key, at: Date.now(), rows };
    return rows;
  }
  return {read,write,create,findClient,claim,start,settle,resource,view,followedMaterials};
}
const stable = x => Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export function strategyFingerprint(cfg) {
  const critical={accounts:(cfg.selectAccountList||[]).map(x=>String(x.advertiser_id)).sort(),products:(cfg.selectedProducts||[]).map(x=>String(x.product_id)).sort(),awemes:(cfg.selectedAwemes||[]).map(x=>String(x.aweme_id)).sort(),naming:cfg.namingRule?.projectName||'',namingConfig:cfg.namingRuleConfig,launch:cfg.microLink};
  return createHash('sha256').update(JSON.stringify(stable(critical))).digest('hex');
}
