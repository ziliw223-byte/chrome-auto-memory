import fs from 'node:fs';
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

async function currentLegacyTicket(record) {
  if (!record.chromePid || await findOwnedSessionProcess({port:record.port,profilePath:profilePath(record.profile)})!==record.chromePid) {
    throw Error('jz-ticket-invalid');
  }
  const ctx=await connectSessionPage(record.port,{host:JZ_BUSINESS_HOST});
  try {
    const token=await ctx.ev('location.origin==="https://'+JZ_BUSINESS_HOST+'" && localStorage.getItem("BOOKSHOP_DISTRIBUTION_TOKEN")');
    return {version:2,kind:JZ_BUSINESS_SCHEMA,token,at:Date.now()};
  } finally {ctx.close();}
}

// Migrate a verified local receipt once. An existing shared ticket always takes precedence.
export async function verifySharedJz(root, account, records, shared, verify = verifyJzTicket) {
  if (fs.existsSync(shared.file)) {
    try { return await verify(JSON.parse(fs.readFileSync(shared.file,'utf8'))); }
    catch { throw Error('jz-ticket-invalid'); }
  }
  const candidates = new Map();
  for (const [key,record] of records) {
    if (record.servedAccount!==account || record.plat!=='九州' || !record.savedReferences?.length ||
        !record.authFingerprint?.startsWith('jz-business-token-v2:')) continue;
    const proof = record.authFingerprint.slice('jz-business-token-v2:'.length);
    try {
      let ticket,result;
      try {
        ticket=JSON.parse(fs.readFileSync(jzSessionFile(root,key),'utf8'));
        result=await verify(ticket,{expectedProof:proof});
      } catch {
        ticket=await currentLegacyTicket(record);
        result=await verify(ticket,{expectedProof:proof});
      }
      candidates.set(result.proof,{ticket,result});
    } catch { continue; }
  }
  if (candidates.size!==1) throw Error('jz-login-test-required');
  const {ticket,result} = candidates.values().next().value;
  const tmp = shared.file+'.'+randomUUID();
  try {
    fs.writeFileSync(tmp,JSON.stringify({...ticket,proof:result.proof}),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,shared.file);
  } finally { fs.rmSync(tmp,{force:true}); }
  return result;
}
