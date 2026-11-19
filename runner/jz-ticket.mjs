// Persistent business authentication. One-use callback URLs are never replayed.
import { createHash } from 'node:crypto';
export const JZ_TICKET_ORIGIN = 'https://open.duanju.com';
export const JZ_BUSINESS_HOST = 'vuebookshopadmin.hudonggz.cn';
export const JZ_BUSINESS_SCHEMA = 'jz-business-token-v2';
const invalid = () => Object.assign(new Error('jz-ticket-invalid'), { code: 'jz-ticket-invalid', needHuman: true });
export async function verifyJzTicket(ticket, { fetcher = fetch, timeoutMs = 15000, expectedProof = '' } = {}) {
  try {
    if (!ticket || ticket.version !== 2 || ticket.kind !== JZ_BUSINESS_SCHEMA || typeof ticket.token !== 'string' || !ticket.token.trim() || /\s/.test(ticket.token)) throw invalid();
    const response = await fetcher(JZ_TICKET_ORIGIN + '/v1/user/detail', { method: 'GET', redirect: 'manual', headers: { 'X-JiuZhou-Service': 'AuthSSO', 'X-JiuZhou-Authorization': ticket.token }, signal: AbortSignal.timeout(timeoutMs) });
    if (!response || response.status !== 200 || (response.url && response.url !== JZ_TICKET_ORIGIN + '/v1/user/detail')) throw invalid();
    const result = await response.json();
    if (!(String(result?.code).startsWith('2') || result?.code === 'ok' || result?.code === 0)) throw invalid();
    const data = result.data;
    const field = key => { const value = data?.[key]; if (!['string', 'number'].includes(typeof value) || !String(value).trim()) throw invalid(); return String(value).trim(); };
    const identity = { id: field('id'), appId: field('app_id'), wechatAppId: field('wechat_app_id'), name: field('name') };
    const proof = createHash('sha256').update(JSON.stringify([JZ_BUSINESS_SCHEMA, identity.id, identity.appId, identity.wechatAppId, identity.name])).digest('hex');
    if ((ticket.proof && ticket.proof !== proof) || (expectedProof && expectedProof !== proof)) throw invalid();
    return { ok: true, proof, proofVersion: JZ_BUSINESS_SCHEMA, principalCount: 1, identity };
  } catch { throw invalid(); }
}
