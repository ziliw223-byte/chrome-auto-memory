import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { portsFor, startSpecFor } from './account.mjs';
import { jzSessionFile, jzSessionKey } from './jz-session.mjs';
import { connectSessionPage } from './browser-session-state.mjs';
import { findOwnedSessionProcess } from './login-session-process.mjs';
import { profilePath } from './chrome-ctl.mjs';
import { JZ_BUSINESS_SCHEMA, JZ_BUSINESS_HOST, verifyJzTicket } from './jz-ticket.mjs';

export function sharedJzSession(root, account) {
  const [port] = portsFor('jz',account);
  const {profile} = startSpecFor(port);
  const key = jzSessionKey('shared',String(port));
  return {key,port,profile,file:jzSessionFile(root,key)};
}

async function currentWindowTicket(record) {
  const pid = await findOwnedSessionProcess({port:record.port,profilePath:profilePath(record.profile)});
  if (!pid || (record.chromePid && record.chromePid !== pid)) {
    throw Error('jz-ticket-invalid');
  }
  const ctx=await connectSessionPage(record.port,{host:JZ_BUSINESS_HOST});
  try {
    const token=await ctx.ev('location.origin==="https://'+JZ_BUSINESS_HOST+'" && localStorage.getItem("BOOKSHOP_DISTRIBUTION_TOKEN")');
    return {version:2,kind:JZ_BUSINESS_SCHEMA,token,at:Date.now()};
  } finally {ctx.close();}
}

// Migrate a verified local receipt once. An existing shared ticket always takes precedence.
export async function verifySharedJz(root, account, records, shared, verify = verifyJzTicket, readWindow = currentWindowTicket) {
  const hasSaved = fs.existsSync(shared.file);
  let saved;
  if (hasSaved) {
    try {
      saved = JSON.parse(fs.readFileSync(shared.file,'utf8'));
      return await verify(saved);
    } catch { /* The shared browser may already have renewed this identity. */ }
  }
  if (hasSaved && !saved?.proof) throw Error('jz-ticket-invalid');
  try {
    const ticket = await readWindow(shared);
    const result = await verify(ticket,{expectedProof:saved?.proof});
    persist(shared.file,ticket,result.proof);
    return result;
  } catch (error) {
    if (error.code && error.code !== 'jz-ticket-invalid') throw error;
  }
  const candidates = new Map();
  for (const [key,record] of records) {
    if (record.servedAccount!==account || record.plat!=='九州' || !record.savedReferences?.length ||
        !record.authFingerprint?.startsWith('jz-business-token-v2:')) continue;
    const proof = record.authFingerprint.slice('jz-business-token-v2:'.length);
    if (hasSaved && proof !== saved.proof) continue;
    try {
      let ticket,result;
      try {
        ticket=JSON.parse(fs.readFileSync(jzSessionFile(root,key),'utf8'));
        result=await verify(ticket,{expectedProof:proof});
      } catch {
        if (!record.chromePid) continue;
        ticket=await currentWindowTicket(record);
        result=await verify(ticket,{expectedProof:proof});
      }
      candidates.set(result.proof,{ticket,result});
    } catch { continue; }
  }
  if (candidates.size!==1) throw Error(hasSaved ? 'jz-ticket-invalid' : 'jz-login-test-required');
  const {ticket,result} = candidates.values().next().value;
  persist(shared.file,ticket,result.proof);
  return result;
}

function persist(file,ticket,proof) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const tmp = file+'.'+randomUUID();
  try {
    fs.writeFileSync(tmp,JSON.stringify({...ticket,proof}),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}
