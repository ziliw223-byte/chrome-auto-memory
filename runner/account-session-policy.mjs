// Platform policy is shared by login tests and execution consumers.
import { createHash } from 'node:crypto';
export const AUTO_SESSION_PLATFORMS = Object.freeze(['点众', '七猫', '掌阅', '宜阅', '创量']);
export const HUMAN_SESSION_PLATFORMS = Object.freeze(['番茄', '九州', '边锋', '凤凰网', '巨量', '知乎']);
export const automaticSession = platform => AUTO_SESSION_PLATFORMS.includes(platform);
export function sessionWorkerProfile(account, platform, slot = '', lane = '') {
  if (!['A','B','C'].includes(account) || !automaticSession(platform)) throw new Error('invalid-session-worker');
  const id = createHash('sha256').update(JSON.stringify([account,platform,slot,lane])).digest('hex').slice(0,20);
  return 'accworker-' + platform + '-' + id;
}
export function sessionReferences(entries, keyFor) {
  const keys = new Set();
  for (const entry of entries.filter(e => !e.builtin)) {
    for (const [platform,node] of Object.entries(entry.plats || {})) {
      if (platform === '点众') { for (const slot of ['A','B']) {const n=node.slots?.[slot];if(n?.account && n?.password)keys.add(keyFor(platform,slot,n.account,n.password,entry.acc,entry.id));} }
      else if(node.account && node.password)keys.add(keyFor(platform,'',node.account,node.password,entry.acc,entry.id));
      else if(platform==='九州' && node.sessionKey)keys.add(node.sessionKey);
    }
    for(const [kind,platform] of [['cl','创量'],['ocean','巨量']]) {const n=entry.sysCred?.[kind];if(n?.account && n?.password)keys.add(keyFor(platform,'',n.account,n.password,entry.acc,entry.id));}
  }
  return keys;
}
