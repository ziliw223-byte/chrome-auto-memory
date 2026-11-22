// Account-owned native Chrome. This controller handles tab metadata only.
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { findOwnedSessionProcess } from './login-session-process.mjs';
import { selectLoginTab } from './login-window-tab.mjs';

const entries = new Map(Object.entries({
  '九州': ['https://open.duanju.com/admind/login.html','https://vuebookshopadmin.hudonggz.cn'],
  '番茄': ['https://www.changdupingtai.com/page/home?show=true'],
  '知乎': ['https://ecom.zhihu.com/vip-apps/out-distribution/home'],
  '巨量': ['https://business.oceanengine.com/ebp/home'],
  '凤凰网': ['https://cp.yc.ifeng.com/cp/'],
  '边锋': ['https://nds.sweetystory.com/works']
}));
async function freePort() {
  const server=net.createServer();
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}

// A single Panel owns this controller. Serialize explicit opens per account,
// including simultaneous clicks from two workbench pages.
export function createAccountLoginWindows(chrome) {
  const pending=new Map();
  async function open(profile, platform) {
    const dir=chrome.profilePath(profile);
    await chrome.ensureProfileDir(profile);
    const file=path.join(dir,'workbench-tabs.json');
    let state;
    try { state=JSON.parse(await fs.readFile(file,'utf8')); }
    catch(error) { if(error.code!=='ENOENT') throw Error('invalid-login-window-state'); }
    const save=async()=>{
      const temp=file+'.'+randomUUID();
      try {
        await fs.writeFile(temp,JSON.stringify(state),{flag:'wx',mode:0o600});
        await fs.rename(temp,file);
      } finally {await fs.rm(temp,{force:true});}
    };
    if (!state) {state={port:await freePort(),tabs:{}};await save();}
    if (!Number.isInteger(state.port)||state.port<1024||state.port>65535||!state.tabs||typeof state.tabs!=='object') throw Error('invalid-login-window-state');
    const record={profilePath:dir,port:state.port};
    let pid=await findOwnedSessionProcess(record);
    const [home,...origins]=entries.get(platform);
    if (!pid) {
      if(await chrome.probePort(state.port)) throw Error('login-window-port-in-use');
      await chrome.launchChrome(state.port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+state.port,
        '--user-data-dir='+dir,'--no-first-run','--no-default-browser-check',home]);
      for(let i=0;i<40;i++){
        if(await chrome.probePort(state.port,300)){pid=await findOwnedSessionProcess(record);if(pid)break;}
        await delay(250);
      }
      if(!pid) throw Error('login-window-unavailable');
    }
    if(state.pid!==pid){state.pid=pid;state.tabs={};}
    const list=await (await fetch('http://127.0.0.1:'+state.port+'/json/list',{signal:AbortSignal.timeout(3000)})).json();
    const previous=state.tabs[platform];
    const existing=previous && list.some(page=>page.id===previous);
    const id=await selectLoginTab(state.port,home,origins,fetch,existing?previous:'');
    state.tabs[platform]=id;
    await save();
    return {platform,targetId:id};
  }
  return function openPlatform(account,bid,platform){
    if(!['A','B','C'].includes(account)||!/^(?:bid|nbid)-[1-9]\d*$/.test(bid)||!entries.has(platform)) throw Error('invalid-login-workspace');
    const profile='account-login-'+account+'-'+bid;
    const job=(pending.get(profile)||Promise.resolve()).catch(()=>{}).then(()=>open(profile,platform));
    pending.set(profile,job);
    return job.finally(()=>{if(pending.get(profile)===job)pending.delete(profile);});
  };
}
