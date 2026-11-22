import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createHash,randomUUID} from 'node:crypto';
import {findOwnedSessionProcess} from './login-session-process.mjs';
import {verifyJzTicket,JZ_TICKET_ORIGIN,JZ_BUSINESS_HOST} from './jz-ticket.mjs';
// Failed manual windows remain recoverable, but are never published as verified sessions.
const pendingJzSessions = new Map();
export const jzSessionKey=(account,owner)=>createHash('sha256').update('jz-session:'+account+':'+owner).digest('hex');
export function jzSessionFile(root,key){if(!/^[a-f0-9]{64}$/.test(key))throw Error('jz-session-key-invalid');return path.join(root,'runner/tmp/account-session-v1',key+'.jz.json')}
export async function verifyJzSessionTicket(record,root,options={}){
  try { const ticket=JSON.parse(fs.readFileSync(jzSessionFile(root,record.key),'utf8')); return await verifyJzTicket(ticket,{...options,expectedProof:options.expectedProof!==undefined?options.expectedProof:(record.authFingerprint?.startsWith('jz-business-token-v2:')?record.authFingerprint.slice('jz-business-token-v2:'.length):record.authFingerprint||'')}); }
  catch { throw Object.assign(Error('jz-ticket-invalid'),{code:'jz-ticket-invalid',needHuman:true}); }
}
export async function jzSessionReady(record,root,chrome){
  if(!record||record.plat!=='九州'||!(await chrome.probePort(record.port)))return false;
  if(await findOwnedSessionProcess({profilePath:chrome.profilePath(record.profile),port:record.port})!==record.chromePid)return false;
  try{await verifyJzSessionTicket(record,root);return true}catch{return false}
}
export async function testJzSession({root,account,key,owner,records,chrome,spawn,version,reopenClosed=false,showExisting,onWindow}){
  const pendingKey=path.resolve(root)+':'+account+':'+key;
  let record=records.get(key)||pendingJzSessions.get(pendingKey),created=false;
  // 2026-11-19 规则3 修（spec §3.3 评审#2）：pending 副本（未发布的失败现场）端口已死且 records 无该 key →
  //   一并删 pending 再重开；否则非客户档（reopenClosed=false）下次取到死 pending → :31 恒回 login-required
  //   且不删 pending → 死循环锁死到 panel 重启。已发布回执（records 有）死窗仍走原停问路，零变化。
  if(record && !records.has(key)){
    const pendingAlive= !record.noPage && await chrome.probePort(record.port);
    const pendingOwned=pendingAlive && await findOwnedSessionProcess({profilePath:chrome.profilePath(record.profile),port:record.port})===record.chromePid;
    if(!pendingAlive || !pendingOwned){pendingJzSessions.delete(pendingKey);record=null;}
  }
  let reopenPort = 0;
  if (record) {
    record = {...record,key};
    const alive = await chrome.probePort(record.port);
    if (!alive && reopenClosed) {
      reopenPort = record.port;
      pendingJzSessions.delete(pendingKey);
      record = null;
    } else if (!alive || await findOwnedSessionProcess({profilePath:chrome.profilePath(record.profile),port:record.port}) !== record.chromePid) {
      return {ok:false,error:'login-required',needHuman:true,port:record.port,note:'原九州窗口不可用，请在原窗口重新扫码'};
    }
  }
  if (!record) {
    const server=net.createServer();await new Promise((r,j)=>{server.on('error',j);server.listen(reopenPort,'127.0.0.1',r)});const port=server.address().port;await new Promise(r=>server.close(r));
    const profile='credtest-九州-'+key.slice(0,12)+'-'+randomUUID().replaceAll('-','').slice(0,12);await chrome.ensureProfileDir(profile);
    if(!process.env.DISPLAY)process.env.DISPLAY=':0';
    await chrome.launchChrome(port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+chrome.profilePath(profile),'--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--new-window','https://open.duanju.com/admind/login.html']);
    record={servedAccount:account,plat:'九州',slot:'',port,profile,mode:'human',form:'headed',ownerDraft:owner,createdAt:Date.now(),sessionVersion:version,authProof:key,identity:'',key};created=true;
    for(let n=0;n<60;n++){if(await chrome.probePort(port)){record.chromePid=await findOwnedSessionProcess({profilePath:chrome.profilePath(profile),port});if(record.chromePid)break}await new Promise(r=>setTimeout(r,500))}
  }
  if (!created && record.chromePid && showExisting) {
    await showExisting(record.port, JZ_TICKET_ORIGIN + '/admind/login.html', ['https://' + JZ_BUSINESS_HOST]);
  }
  if (record.chromePid) onWindow?.(record.chromePid);
  if(record.chromePid)pendingJzSessions.set(pendingKey,record);
  const result=record.chromePid ? await spawn(path.join(root,'runner/jz-login-qr.mjs'),[String(record.port),...(!created?['--renew']:[])],{ACCOUNT:account,JZ_SESSION_FILE:jzSessionFile(root,key),JZ_EXPECTED_BUSINESS_PROOF:record.authFingerprint?.startsWith('jz-business-token-v2:')?record.authFingerprint.slice('jz-business-token-v2:'.length):'',DISPLAY:process.env.DISPLAY||':0'},210000) : {exitCode:4,stdout:''};
  let parsed;for(const line of String(result.stdout||'').trim().split('\n').reverse()){try{parsed=JSON.parse(line);break}catch{}}
  if (parsed?.error === 'no-tab' && !records.has(key)) record.noPage = true;
  if(result.exitCode===0&&parsed?.ok){
    try{const proof=await verifyJzSessionTicket({...record,key,authFingerprint:record.authFingerprint?.startsWith('jz-business-token-v2:')?record.authFingerprint.slice('jz-business-token-v2:'.length):''},root);record.authFingerprint=proof.proofVersion+':'+proof.proof;record.identity=proof.identity.id;record.sessionVersion=version;records.set(key,record);pendingJzSessions.delete(pendingKey);return {ok:true,plat:'九州',sessionKey:key,test:{ok:true,retained:true,port:record.port,form:'headed',detail:'独立扫码会话与平台原生主体已确认'},exitCode:0}}
    catch{return {ok:false,error:'jz-ticket-invalid',needHuman:true,port:record.port,exitCode:3,test:{ok:false,retained:true,port:record.port,form:'headed',detail:'九州未确认本窗口票据，原窗口已保留'}}}
  }
  return {ok:false,error:parsed?.error||'jz-login-failed',needHuman:true,port:record.port,exitCode:result.exitCode,test:{ok:false,retained:!!record.chromePid,port:record.port,form:'headed',detail:'扫码未通过，原窗口已保留'}};
}
