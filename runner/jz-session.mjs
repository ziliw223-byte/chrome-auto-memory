import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {findOwnedSessionProcess} from './login-session-process.mjs';
import {verifyJzTicket} from './jz-ticket.mjs';
export const JZ_SHARED_PORT = 9250;
export const JZ_SHARED_PROFILE = '.jz-profile';
export const jzSessionKey=account=>createHash('sha256').update('jz-shared-session:'+account).digest('hex');
export function jzSessionFile(root,key){if(!/^[a-f0-9]{64}$/.test(key))throw Error('jz-session-key-invalid');return path.join(root,'runner/tmp/account-session-v1',key+'.jz.json')}
export async function verifyJzSessionTicket(record,root,options={}){
  try { const ticket=JSON.parse(fs.readFileSync(jzSessionFile(root,record.key),'utf8')); return await verifyJzTicket(ticket,{...options,expectedProof:options.expectedProof!==undefined?options.expectedProof:(record.authFingerprint?.startsWith('jz-business-token-v2:')?record.authFingerprint.slice('jz-business-token-v2:'.length):record.authFingerprint||'')}); }
  catch { throw Object.assign(Error('jz-ticket-invalid'),{code:'jz-ticket-invalid',needHuman:true}); }
}
export async function jzSessionReady(record,root,chrome,anchor){
  if(!record||record.plat!=='九州'||record.port!==JZ_SHARED_PORT||record.profile!==JZ_SHARED_PROFILE||!(await chrome.probePort(record.port)))return false;
  if(await findOwnedSessionProcess({profilePath:chrome.profilePath(record.profile),port:record.port})!==record.chromePid)return false;
  try{const {identity}=await verifyJzSessionTicket(record,root);return !anchor || identity.wechatAppId===String(anchor)}catch{return false}
}
export async function testJzSession({root,account,records,chrome,spawn,version,isHeaded}){
  const key = jzSessionKey(account);
  const port = JZ_SHARED_PORT;
  const profile = JZ_SHARED_PROFILE;
  const profilePath = chrome.profilePath(profile);
  const existing = records.get(key);
  const occupied = () => ({ok:false,error:'port-busy',port,note:'九州需要 9250 上的有头窗口，请检查该端口'});
  if (!(await chrome.probePort(port))) {
    await chrome.ensureProfileDir(profile);
    if(!process.env.DISPLAY)process.env.DISPLAY=':0';
    await chrome.launchChrome(port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+profilePath,'--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','https://open.duanju.com/admind/login.html']);
    for(let n=0;n<60 && !(await chrome.probePort(port));n++)await new Promise(r=>setTimeout(r,500));
  }
  const chromePid = await findOwnedSessionProcess({profilePath,port});
  if (!chromePid || !(await isHeaded(port))) return occupied();
  const record={...existing,servedAccount:account,plat:'九州',slot:'',port,profile,chromePid,mode:'human',form:'headed',shared:true,createdAt:Date.now(),sessionVersion:version,authProof:key,key};
  const result=await spawn(path.join(root,'runner/jz-login-qr.mjs'),[String(port)],{ACCOUNT:account,JZ_SESSION_FILE:jzSessionFile(root,key),JZ_EXPECTED_BUSINESS_PROOF:existing?.authFingerprint?.startsWith('jz-business-token-v2:')?existing.authFingerprint.slice('jz-business-token-v2:'.length):'',DISPLAY:process.env.DISPLAY||':0'},210000);
  let parsed;for(const line of String(result.stdout||'').trim().split('\n').reverse()){try{parsed=JSON.parse(line);break}catch{}}
  if(result.exitCode===0&&parsed?.ok){
    try{const proof=await verifyJzSessionTicket({...record,key,authFingerprint:record.authFingerprint?.startsWith('jz-business-token-v2:')?record.authFingerprint.slice('jz-business-token-v2:'.length):''},root);record.authFingerprint=proof.proofVersion+':'+proof.proof;record.identity=proof.identity.id;record.sessionVersion=version;records.set(key,record);return {ok:true,plat:'九州',sessionKey:key,test:{ok:true,retained:true,port:record.port,form:'headed',detail:'共享扫码会话与平台原生主体已确认'},exitCode:0}}
    catch{return {ok:false,error:'jz-ticket-invalid',needHuman:true,port:record.port,exitCode:3,test:{ok:false,retained:true,port:record.port,form:'headed',detail:'九州未确认本窗口票据，原窗口已保留'}}}
  }
  return {ok:false,error:parsed?.error||'jz-login-failed',needHuman:true,port:record.port,exitCode:result.exitCode,test:{ok:false,retained:!!record.chromePid,port:record.port,form:'headed',detail:'扫码未通过，原窗口已保留'}};
}
