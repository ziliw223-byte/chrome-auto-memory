// The Windows build replaces this single literal in the packaged module.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const packagedSchedule = null;
const week = 7 * 86400000;
const refreshMs = 300000;
export const timeSource = 'https://f.m.suning.com/api/ct.do';
export function parseTime(body, callback) {
  const text = body.trim(), prefix = callback + '(';
  if (!text.startsWith(prefix) || !text.endsWith(')')) throw Error('时间响应编号不匹配');
  const data = JSON.parse(text.slice(prefix.length, -1));
  if (data.api !== 'time' || data.code !== '1' || !Number.isSafeInteger(data.currentTime) || data.currentTime < 1e12) throw Error('时间响应无效');
  return data.currentTime;
}
export async function networkTime() {
  const callback = 'yifen' + randomBytes(16).toString('hex');
  const r = await fetch(timeSource + '?callback=' + callback, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(5000)});
  if (r.status !== 200 || Number(r.headers.get('age') || 0) !== 0) throw Error('时间服务不可用');
  let body = '';
  for await (const part of r.body) {
    body += Buffer.from(part).toString('utf8');
    if (body.length > 2048) throw Error('时间响应过长');
  }
  return parseTime(body, callback);
}
function validPassword(schedule, period, value) {
  const row = schedule.weeks[period-1];
  if (!row || typeof value !== 'string' || !/^[A-Z2-9]{32}$/.test(value)) return false;
  const digest = createHash('sha256').update([schedule.startMs,period,row.salt,value].join(':')).digest();
  return timingSafeEqual(digest, Buffer.from(row.digest,'hex'));
}

// Local-user DPAPI. Secrets travel via stdin only and never enter process arguments or error logs.
function dpapi(protect, value) {
  const action = protect ? 'Protect' : 'Unprotect';
  const script = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
    "$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());" +
    '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' + action + "($b,$null,'CurrentUser'))";
  const shell = path.win32.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject) => {
    const child = execFile(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:8000,maxBuffer:8192}, (err,out) => err ? reject(Error('本机授权凭据不可用')) : resolve(Buffer.from(out.trim(),'base64')));
    child.stdin.on('error',()=>{});
    child.stdin.end(value.toString('base64'));
  });
}
export function receiptFile(file) {
  return {
    async read() {
      try { return (await dpapi(false,await fs.readFile(file))).toString('utf8'); }
      catch { return ''; }
    },
    async write(password) {
      const bytes = await dpapi(true,Buffer.from(password));
      const tmp = file + '.' + randomBytes(12).toString('hex');
      try { await fs.writeFile(tmp,bytes,{flag:'wx',mode:0o600}); await fs.rename(tmp,file); }
      finally { await fs.rm(tmp,{force:true}); }
    }
  };
}

export function createLicense(schedule, receipt, {lookup=networkTime, mono=()=>performance.now(), wall=Date.now}={}) {
  if (schedule?.version !== 1 || !Number.isSafeInteger(schedule.startMs) || schedule.weeks?.length !== 52 ||
      schedule.weeks[0] !== null || schedule.weeks.slice(1).some(r=>!r || !/^[a-f0-9]{32}$/.test(r.salt) || !/^[a-f0-9]{64}$/.test(r.digest))) throw Error('年度授权清单无效');
  // All period boundaries are Sundays at midnight in Beijing (UTC+8).
  const sunday = Date.parse('1970-01-04T00:00:00+08:00');
  const firstSunday = sunday + Math.floor((schedule.startMs - sunday) / week) * week;
  let sample, password='', pending, lastAttempt=-Infinity, highWater=0;
  function status() {
    if (sample) {
      const elapsed=mono()-sample.mono;
      // Wall time can only invalidate a sample (sleep/clock change), never grant time.
      if (elapsed<0 || elapsed>=refreshMs || Math.abs(wall()-sample.wall-elapsed)>2000) sample=null;
      else {
        const now=sample.utc+elapsed;
        if (now<schedule.startMs) return {state:'early',until:schedule.startMs};
        const period=Math.floor((now-firstSunday)/week)+1;
        if (period>52) return {state:'ended'};
        return {state:period===1 || validPassword(schedule,period,password) ? 'open':'password',period,until:firstSunday+period*week};
      }
    }
    return {state:'offline'};
  }
  function sync(force=false) {
    if (pending) return pending;
    if ((!force && status().state!=='offline' && mono()-sample.mono < refreshMs-30000) || mono()-lastAttempt<1500) return Promise.resolve(status());
    lastAttempt=mono();
    pending=(async()=>{
      try {
        const utc=await lookup();
        if (utc<highWater) throw Error('时间倒退');
        highWater=utc;
        sample={utc,mono:mono(),wall:wall()};
      } catch { sample=null; }
      return status();
    })().finally(()=>{pending=null;});
    return pending;
  }
  return {
    status,sync,
    async init(){ password=await receipt.read(); return sync(true); },
    async unlock(value){
      const s=await sync();
      if (s.state!=='password' || !validPassword(schedule,s.period,value)) return false;
      await receipt.write(value);
      password=value;
      return status().state==='open';
    }
  };
}
