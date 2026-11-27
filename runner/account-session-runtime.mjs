import fs from 'node:fs';
import { diagnosticReason, diagnosticStage, safeQmFormPage } from './accset-diagnostics.mjs';
import { sessionResultReady } from './probe-session-guard.mjs';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { createAccountSessionManager } from './account-session-manager.mjs';
import { captureBrowserState, restoreBrowserState, connectSessionPage, readBrowserSnapshot, writeBrowserSnapshot } from './browser-session-state.mjs';
import { findOwnedSessionProcess } from './login-session-process.mjs';
import { acquireLease, releaseLease } from './operation-lease.mjs';
export function createSessionRuntime({root,chrome,records,version,verify,spawn,spawnProcess}) {
  const registry = path.join(root, 'runner/tmp/account-session-workers-v1.json');
  const leaseDir = path.join(root, 'runner/tmp/operation-leases');
  const acquire = key => acquireLease(key, {
    dir: leaseDir,
    purpose: 'account-session',
    ...(key.startsWith('session-worker:accworker-掌阅-') && {
      onBlocked: detail => console.error('[session-worker-lock]', JSON.stringify({platform:'掌阅', stage:'acquire', ...detail})),
    }),
  });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const alive = port => chrome.probePort(port, 1200);
  const windows = process.platform === 'win32';
  const processId = (w, diagnostic) => findOwnedSessionProcess({ profilePath: chrome.profilePath(w.profile), port: w.port },
    { diagnostic, preferListener:windows, timeoutMs:windows ? 20000 : 8000, ...(spawnProcess && {spawnProcess}) });

  function readRegistry() {
    let bytes;
    try { bytes = fs.readFileSync(registry, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
    let data;
    try { data = JSON.parse(bytes); } catch { throw Error('session-worker-registry-invalid'); }
    if (!Array.isArray(data?.workers) || data.version !== 1) throw Error('session-worker-registry-invalid');
    const rows = new Map();
    for (const w of data.workers) {
      if (!w || !/^accworker-[\p{L}\p{N}_-]+$/u.test(w.profile) || !Number.isInteger(w.port) ||
          w.port < 1024 || w.port > 65535 || !Number.isInteger(w.chromePid) || rows.has(w.profile)) {
        throw Error('session-worker-record-invalid');
      }
      rows.set(w.profile, w);
    }
    return rows;
  }

  const workerRecords = readRegistry();
  async function persistWorker(worker, pid, { adoption = false, previous } = {}) {
    let lease;
    for (let attempt = 0; attempt < 80 && !lease; attempt++) {
      if (attempt) await wait(50);
      lease = acquire('session-worker-registry');
    }
    if (!lease) throw Error('session-worker-registry-busy');
    try {
      const rows = readRegistry();
      const current = rows.get(worker.profile);
      if (previous) {
        if (current?.port !== previous.port || current.chromePid !== previous.chromePid ||
            worker.port === previous.port || await processId(worker) !== pid) {
          throw Error('session-worker-owner-changed');
        }
      } else if (current && (current.port !== worker.port || current.chromePid !== worker.chromePid)) {
        // A concurrent update needs fresh ownership evidence before changing the same profile.
        if (current.port !== worker.port || await processId(worker) !== pid) {
          throw Error('session-worker-owner-changed');
        }
      }
      const { profile, port, platform, account } = worker;
      rows.set(profile, { profile, port, chromePid: pid, platform, account });
      const temp = registry + '.write-' + randomUUID();
      try {
        fs.writeFileSync(temp, JSON.stringify({ version: 1, workers: [...rows.values()] }), { flag: 'wx', mode: 0o600 });
        fs.renameSync(temp, registry);
      } catch {
        throw Error('session-worker-registry-write-failed');
      } finally {
        try { fs.unlinkSync(temp); } catch { /* No temporary file after successful rename. */ }
      }
      if (adoption) worker.loadedKey = '';
      worker.chromePid = pid;
      workerRecords.set(profile, worker);
      for (const [key, value] of rows) if (!workerRecords.has(key)) workerRecords.set(key, value);
    } finally { releaseLease(lease); }
  }

  async function owns(worker, { adopt = true } = {}) {
    const diagnostic = {};
    const pid = await processId(worker, diagnostic);
    if (!Number.isInteger(pid)) {
      if (windows) {
        console.error('[session-worker-ownership] ' + JSON.stringify({platform:worker.platform,port:worker.port,...diagnostic}));
        if (/^scan-|^windows-process-query-failed$/.test(diagnostic.reason || '')) throw Error('session-worker-owner-unverified');
      }
      return false;
    }
    if (pid === worker.chromePid) return true;
    if (!adopt) return false;
    const previous = worker.chromePid;
    await persistWorker(worker, pid, { adoption: true });
    console.error(`[sess-adopt] ${worker.profile} port=${worker.port} pid ${previous}→${pid}`);
    return true;
  }

  async function reconcileWorkerOwners() {
    let changed = 0;
    for (const worker of [...workerRecords.values()]) {
      const lease = acquire('port:' + worker.port);
      if (!lease) continue;
      try {
        const previous = worker.chromePid;
        if (await alive(worker.port) && await owns(worker) && worker.chromePid !== previous) changed++;
      } catch (error) {
        console.error('[sess-reconcile] reason=' + diagnosticReason({ error: error.code || error.message }));
      } finally { releaseLease(lease); }
    }
    return changed;
  }
  const relocateOccupiedPort = windows;
  async function availablePort(port = 0) {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const selected = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return selected;
  }
  const launch=async ({profile,platform,account,port})=>{
    if (!port) port = await availablePort();
    else if (relocateOccupiedPort) {
      try { await availablePort(port); }
      catch (error) {
        if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
        port = await availablePort();
      }
    }
    await chrome.ensureProfileDir(profile);
    await chrome.launchChrome(port,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+chrome.profilePath(profile),'--headless=new','--window-size=1400,900','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--disable-gpu','--renderer-process-limit=2','about:blank']);
    const worker = {profile,platform,account,port};
    let ownershipChecks = 0, diagnostic = {};
    for (let n = 0; n < 60; n++) {
      if (await alive(port)) {
        diagnostic = {};
        worker.chromePid = await processId(worker, diagnostic);
        if (worker.chromePid) return worker;
        if (windows && ++ownershipChecks >= 2) break;
      }
      await wait(500);
    }
    if (windows) console.error('[session-worker-ownership] ' + JSON.stringify({
      platform,port,stage:'launch',reason:'debug-port-not-ready',...diagnostic,
    }));
    throw Error('session-worker-launch-failed');
  };
  const capture=async w=>{const hosts={创量:'cl.mobgi.com',点众:'admin.wqxsw.com',七猫:'new-media-fx.qimao.com',掌阅:'gaia.zhangyue.com'};const ctx=await connectSessionPage(w.port,{host:hosts[w.platform]||''});try{return await captureBrowserState(ctx)}finally{ctx.close()}};
  const restore=async(w,s)=>{const ctx=await connectSessionPage(w.port);try{await restoreBrowserState(ctx,s)}finally{ctx.close()}};
  const authenticate=async(w,platform,credentials,slot,onAuthentication,expectedId='')=>{
    const result=await spawn(path.join(root,'runner/cred-login-test.mjs'),[platform,...(slot?['--slot',slot]:[])],{ACCOUNT:w.account,LOGIN_TEST_EXPECTED_ID:platform==='七猫'?String(expectedId||''):'',LOGIN_TEST_USER:credentials.account,LOGIN_TEST_PASS:credentials.password,LOGIN_TEST_KEEP:'1',LOGIN_TEST_MANAGED:'1',LOGIN_TEST_PROFILE:w.profile,LOGIN_TEST_PORT:String(w.port)},450000);
    let parsed;for(const line of String(result.stdout||'').trim().split('\n').reverse()){try{parsed=JSON.parse(line);break}catch{}}
    const child={exitCode:Number.isInteger(result.exitCode)?result.exitCode:null,signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV','SIGINT'].includes(result.signal)?result.signal:'',timeout:result.timeout===true||result.timedOut===true||result.forced===true||result.killed===true};
    const publish=(ok,error,stage=diagnosticStage(parsed||{},'auth'))=>{
      const qmPage = platform==='七猫' && error==='login-form-timeout' ? safeQmFormPage(parsed?.qmPage) : undefined;
      const safe={ok,...child,stage,...(qmPage && {qmPage}),reason:ok?'ok':error,retained:ok&&parsed?.retained===true};
      try{onAuthentication?.(safe)}catch{}
      return ok ? {...safe} : {...safe,error};
    };
    if(child.timeout)return publish(false,'login-test-budget-exhausted');
    if(result.exitCode!==0||result.signal||!parsed?.ok){const reason=diagnosticReason(parsed?.ok?{error:'test-exit-failed'}:parsed||{error:'test-spawn-fail'});return publish(false,reason==='unclassified-failure'?'automatic-login-failed':reason);}
    // A child signs its own source version; never promote an older receipt to the parent's current version.
    const currentVersion=version();
    if(parsed.sessionVersion!==currentVersion)return publish(false,'session-stale','publish');
    const hosts={创量:'cl.mobgi.com',点众:'admin.wqxsw.com',七猫:'new-media-fx.qimao.com',掌阅:'gaia.zhangyue.com'};
    const host=typeof parsed.verifiedHost==='string'?parsed.verifiedHost:'';
    let validHost=false;try{const url=new URL('https://'+host);validHost=!!host&&url.hostname===host&&!url.port&&!url.username&&!url.password&&url.pathname==='/'&&(!hosts[platform]||host===hosts[platform]);}catch{}
    const nativeIdentity=['点众','七猫','掌阅','宜阅'].includes(platform);
    const fingerprintRequired=['点众','七猫','掌阅'].includes(platform);
    if(!sessionResultReady(parsed,currentVersion)||parsed.port!==w.port||!/^[a-f0-9]{64}$/.test(parsed.authProof||'')||!validHost||(nativeIdentity&&(typeof parsed.whoami!=='string'||!parsed.whoami))||(fingerprintRequired&&(typeof parsed.authFingerprint!=='string'||!parsed.authFingerprint)))return publish(false,'session-publish-failed','publish');
    return{...publish(true,'','retain'),parsed,receipt:{identity:String(parsed.whoami||''),authProof:String(parsed.authProof||''),authFingerprint:String(parsed.authFingerprint||''),verifiedHost:String(parsed.verifiedHost||''),form:'headless'}};
  };
  const manager=createAccountSessionManager({records,version,acquire,release:releaseLease,alive,owns,launch,stop:w=>chrome.killPort(w.port),capture,restore,read:key=>readBrowserSnapshot(root,key),write:(key,value)=>writeBrowserSnapshot(root,key,value),verify,authenticate,workerRecords,relocateOccupiedPort,registerWorker:(worker,previous)=>persistWorker(worker,worker.chromePid,{previous})});
  for(const worker of workerRecords.values())manager.arm(worker);
  return {...manager,authenticate,capture,workerRecords,reconcileWorkerOwners,owns,registerWorker:worker=>persistWorker(worker,worker.chromePid)};
}
