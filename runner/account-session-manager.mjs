// Account identity owns authentication; bounded workers own Chrome processes.
import { automaticSession, sessionWorkerProfile } from './account-session-policy.mjs';
// 2026-11-19 作者令（session-worker-port-busy RCA）：空闲关停延时调大（原 2 分钟 → 缺省 10 分钟）；
// env `SESSION_WORKER_IDLE_MS` 可覆盖（0 = 不自动关停，worker 常驻）；显式传 idleMs 仍最高优先（自测档 idleMs:0 不变）。
const IDLE_DEFAULT_MS = 600000;
export function createAccountSessionManager({ records, version, acquire, release, alive, owns, launch, stop, capture, restore, read, write, verify, authenticate, workerRecords, registerWorker = worker => workerRecords.set(worker.profile, worker), relocateOccupiedPort = false, idleMs }) {
  const rawIdle = idleMs !== undefined ? Number(idleMs) : Number(process.env.SESSION_WORKER_IDLE_MS ?? IDLE_DEFAULT_MS);
  const idle = Number.isFinite(rawIdle) && rawIdle >= 0 ? rawIdle : IDLE_DEFAULT_MS;
  const timers=new Map(), active=new Map(), pending=new Map(), idleSince=new Map();
  const cancel=profile=>{clearTimeout(timers.get(profile));timers.delete(profile);idleSince.delete(profile)};
  const pendingAdd=(profile,delta)=>{const n=(pending.get(profile)||0)+delta;if(n>0)pending.set(profile,n);else pending.delete(profile)};
  const PORT_WAIT_MS=20000;   // 关停窗口 killPort ≤9s（SIGTERM+5s→探测→SIGKILL+1s→探测），留足余量；超时才回 session-worker-port-busy
  async function takePortLease(profile,port){
    pendingAdd(profile,1);    // 供 arm() 二次自检：有任务在等约时禁止关停
    try{
      const until=Date.now()+PORT_WAIT_MS;
      for(;;){
        const lease=acquire('port:'+port);
        if(lease)return lease;
        if(Date.now()>=until)return null;
        await new Promise(resolve=>setTimeout(resolve,250));
      }
    }finally{pendingAdd(profile,-1)}
  }
  // 2026-11-19 观测补强（B1）：arm 空闲关停原先完全无日志 → 关停/放弃都不可见（D 机 5 worker 同秒重启查不到是谁关的）。
  //   全部走 stderr（console.error），不碰 stdout JSON 契约；标签 [sess-arm] 便于 grep。
  function arm(worker){cancel(worker.profile);if(!(idle>0))return;idleSince.set(worker.profile,Date.now());const timer=setTimeout(async()=>{
    timers.delete(worker.profile);
    if(pending.get(worker.profile)){console.error(`[sess-arm] 放弃关停 ${worker.profile}（二次自检①：有任务在等端口，改下轮）`);return arm(worker);}   // 二次自检①
    const lease=acquire('port:'+worker.port);
    if(!lease){console.error(`[sess-arm] 放弃关停 ${worker.profile}（端口 ${worker.port} 租约被占，改下轮）`);return arm(worker);}
    try{
      if(pending.get(worker.profile)){console.error(`[sess-arm] 放弃关停 ${worker.profile}（二次自检②：等约期间又进任务）`);return;}               // 二次自检②
      if(await owns(worker, { adopt: false })){console.error(`[sess-arm] 空闲关停 ${worker.profile} port=${worker.port}（idle=${idle}ms 到期）`);await stop(worker);console.error(`[sess-arm] 关停完成 ${worker.profile} port=${worker.port}`);}
      else console.error(`[sess-arm] 跳过关停 ${worker.profile}（进程归属不符或已死）`);
    }catch(e){console.error(`[sess-arm] 关停异常 ${worker.profile}: ${String((e&&e.message)||e).slice(0,120)}`);}finally{release(lease)}
  },idle);timer.unref?.();timers.set(worker.profile,timer)}
  async function workerFor(platform, account, slot, scope, lane='main') {
    const profile=sessionWorkerProfile(account,platform,slot,lane);
    if(!scope)throw Error('work-scope-required');
    if(scope?.sessionWorkers?.has(profile)){const worker=scope.sessionWorkers.get(profile);if(worker.loading)throw Error('session-worker-load-in-progress');return worker;}
    let workerLease=acquire('session-worker:'+profile);
    const deadline=Date.now()+30*60*1000;
    while(!workerLease && scope.kind==='l1' && Date.now()<deadline){await new Promise(resolve=>setTimeout(resolve,250));workerLease=acquire('session-worker:'+profile);}
    if(!workerLease)throw Error('session-worker-busy');
    cancel(profile);   // 已有任务进来 → 先撤尚未触发的空闲关停计时（回调已在跑的由 takePortLease 的 pending 标记拦）
    const testing=scope.kind==='accset-testlogin';
    let worker, portLease, previousWorker;
    try {
      worker=workerRecords.get(profile);
      if(worker){
        portLease=await takePortLease(profile,worker.port);   // 抢不到不秒抛：等空闲关停窗口走完再拿
        if(!portLease)throw Error('session-worker-port-busy');
        cancel(profile);
        if(await alive(worker.port)){
          if (!(await owns(worker))) {
            if (!relocateOccupiedPort) throw Error('session-worker-owner-changed');
            previousWorker = worker;
            worker = undefined;
          } else if (testing) {
            await stop(worker);
            if(await alive(worker.port))throw Error('session-worker-stop-failed');
          }
        }
      }
      if (!worker || !(await alive(worker.port))) {
        const previous = previousWorker || worker;
        worker = await launch({ profile, platform, account, port: worker?.port });
        const relocated = previous && worker.port !== previous.port;
        if (relocated) {
          release(portLease);
          portLease = null;
        }
        portLease ||= await takePortLease(profile, worker.port);
        if (!portLease) throw Error('session-worker-port-busy');
        try {
          await registerWorker(worker, relocated ? previous : undefined);
        } catch (error) {
          // The new browser is disposable. Never close the listener on the old port.
          try { if (await owns(worker, { adopt: false })) await stop(worker); } catch {}
          throw error;
        }
        if (relocated) console.error(`[sess-relocate] ${profile} port=${previous.port}→${worker.port}`);
      }
      if (!portLease) throw Error('session-worker-port-busy');
      cancel(profile);active.set(profile,(active.get(profile)||0)+1);
      scope.sessionWorkers ||= new Map();
      scope.sessionWorkers.set(profile,worker);
      scope.ports.set(worker.port,portLease);
      scope.releases.push(async()=>{
        let stopped=false;
        try {
          const key=worker.loadedKey;
          if(testing && !key){
            if(await alive(worker.port)){
              if(!(await owns(worker, { adopt: false })))throw Error('session-worker-owner-changed');
              await stop(worker);
              if(await alive(worker.port))throw Error('session-worker-stop-failed');
            }
            stopped=true;
            return;
          }
          const record=key && records.get(key);
          if(record){
            try {
              const snapshot=await capture(worker);
              write(key,{...snapshot,key,platform:record.plat,servedAccount:record.servedAccount,sessionVersion:record.sessionVersion,identity:record.identity,authFingerprint:record.authFingerprint,createdAt:record.createdAt});
            }catch{ /* Authentication must be checked again on next use. */ }
          }
        }finally{
          active.set(profile,Math.max(0,(active.get(profile)||1)-1));
          release(portLease);
          release(workerLease);
          if(!stopped)arm(worker);
        }
      });
      return worker;
    }catch(error){if(portLease)release(portLease);release(workerLease);throw error}
  }
  async function load(key, credentials, scope, {lane='main', force=false, restoreOnly=false, onAuthentication}={}) {
    const record=records.get(key);if(!record)throw Error('login-test-required');
    if(!automaticSession(record.plat))return record;
    if(!scope)throw Error('work-scope-required');
    const worker=await workerFor(record.plat,record.servedAccount,record.slot||'',scope,lane);
    if(scope.sessionKeys?.get(worker.profile) && scope.sessionKeys.get(worker.profile)!==key)throw Error('session-worker-identity-in-use');
    scope.sessionKeys ||= new Map();scope.sessionKeys.set(worker.profile,key);
    const fresh={...record,port:worker.port,profile:worker.profile,chromePid:worker.chromePid,loginAccount:credentials.account};
    let valid=false;
    if(!force && worker.loadedKey===key && scope.sessionKeys?.get(worker.profile)===key && record.sessionVersion===version()){const checked=await verify(fresh);if(checked.ok)return fresh;}
    worker.loadedKey='';
    worker.loading=true;
    try {
    let stage = 'snapshot-read';
    let detail = 'snapshot-unavailable';
    if (!force) {
      try {
        const snapshot = read(key);
        if (snapshot.key !== key || snapshot.platform !== record.plat || snapshot.servedAccount !== record.servedAccount) {
          throw Error('snapshot-owner-mismatch');
        }
        stage = 'snapshot-restore';
        await restore(worker, snapshot);
        stage = 'identity-check';
        const checked = await verify({ ...fresh, sessionVersion: version(), createdAt:Date.now() });
        valid = checked.ok === true;
        if (!valid) detail = checked.detail || checked.reason || 'session-check-failed';
      } catch (error) {
        // File/parser exceptions may contain a local path or snapshot contents.
        const message = String(error?.message || '');
        if (error?.code === 'ENOENT') detail = 'snapshot-file-missing';
        else if (error instanceof SyntaxError) detail = 'snapshot-invalid';
        else if (/^(?:snapshot-[a-z-]+|session-[a-z-]+(?::[A-Za-z]+\.[A-Za-z]+)?)$/.test(message)) detail = message;
        else detail = stage + '-failed';
      }
    }
    if (!valid && restoreOnly) {
      throw Object.assign(Error('login-test-required'), { stage, detail });
    }
    if(!valid){const result=await authenticate(worker,record.plat,credentials,record.slot||'',onAuthentication,record.identity);if(!result.ok)throw Object.assign(Error(result.error||'automatic-login-failed'),{stage:result.stage,exitCode:result.exitCode,signal:result.signal,timeout:result.timeout===true});Object.assign(fresh,result.receipt,{sessionVersion:version(),createdAt:Date.now()});if(record.identity && fresh.identity!==record.identity)throw Error('account-mismatch')}
    fresh.sessionVersion=version();fresh.createdAt=Date.now();
    worker.loadedKey=key;
    const snapshot=await capture(worker);write(key,{...snapshot,key,platform:record.plat,servedAccount:record.servedAccount,sessionVersion:fresh.sessionVersion,identity:fresh.identity,authFingerprint:fresh.authFingerprint,createdAt:fresh.createdAt});
    // The receipt is portable across worker lanes; only the authentication metadata is authoritative.
    records.set(key,{...fresh,mode:'automatic',ownerDraft:record.ownerDraft,shared:record.shared});
    return fresh;
    } finally {worker.loading=false;}
  }
  const idleEligible = (worker, now = Date.now()) => idle > 0 && !active.get(worker.profile) && !pending.get(worker.profile) &&
    idleSince.has(worker.profile) && now - idleSince.get(worker.profile) >= idle;
  return {workerFor,load,active,cancel,arm,idleEligible};
}
