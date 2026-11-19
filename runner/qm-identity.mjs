// Read the platform's own signed request response. Never synthesize Authorization or signatures.
export const QM_IDENTITY_ORIGIN = 'https://new-media-fx.qimao.com';
export const QM_IDENTITY_PATH = '/api/account/user-info';
export function qmIdentityResponse(response, body, expectedId = '') {
  let url; try { url = new URL(response?.url); } catch { throw new Error('qm-identity-response-origin'); }
  if (url.origin !== QM_IDENTITY_ORIGIN || url.pathname !== QM_IDENTITY_PATH) throw new Error('qm-identity-response-origin');
  if (Number(response.status) !== 200 || (response.mimeType && !/json/i.test(response.mimeType))) throw new Error('qm-identity-http-or-type');
  let value; try { value = JSON.parse(String(body).replace(/"account_id"\s*:\s*(\d{15,})/g, '"account_id":"$1"')); } catch { throw new Error('qm-identity-invalid-json'); }
  if (Number(value?.code) !== 200 || !value?.data?.account_id) throw new Error('qm-identity-business-invalid');
  const accountId = String(value.data.account_id).trim();
  if (!accountId || (expectedId && accountId !== String(expectedId))) throw new Error('qm-account-mismatch');
  return { accountId, accountName: String(value.data.account_name || '') };
}
export async function readQmIdentity(ctx, { expectedId = '', timeoutMs = 8000 } = {}) {
  const current = String(await ctx.ev('location.href'));
  let page; try { page = new URL(current); } catch { throw new Error('qm-identity-page-origin'); }
  if (page.origin !== QM_IDENTITY_ORIGIN || /login|signin/i.test(page.pathname)) throw new Error('qm-identity-page-origin');
  if (!ctx.ws?.addEventListener || !ctx.ws?.removeEventListener) throw new Error('qm-identity-event-channel-required');
  let timer, settled = false, reloadStarted = false, resolveIdentity, rejectIdentity;
  const responses = new Map();
  const result = new Promise((resolve, reject) => { resolveIdentity = resolve; rejectIdentity = reject; });
  // Attach rejection handling before reload: a bad response may arrive before its command ACK.
  result.catch(() => {});
  const fail = error => { if (!settled) { settled = true; rejectIdentity(error); } };
  const listener = event => {
    let message; try { message = JSON.parse(String(event.data)); } catch { return; }
    if (!reloadStarted) return;
    const data = message.params || {};
    if (message.method === 'Network.responseReceived') {
      let url; try { url = new URL(data.response?.url); } catch { return; }
      if (url.pathname !== QM_IDENTITY_PATH) return;
      if (url.origin !== QM_IDENTITY_ORIGIN) { fail(new Error('qm-identity-response-origin')); return; }
      responses.set(data.requestId, data.response);
    }
    if (message.method === 'Network.loadingFailed' && responses.has(data.requestId)) fail(new Error('qm-identity-request-failed'));
    if (message.method !== 'Network.loadingFinished' || !responses.has(data.requestId) || settled) return;
    const response = responses.get(data.requestId); responses.delete(data.requestId);
    Promise.resolve(ctx.send('Network.getResponseBody', { requestId: data.requestId })).then(raw => {
      const packet = raw?.result?.body !== undefined ? raw.result : raw;
      if (!packet || typeof packet.body !== 'string') throw new Error('qm-identity-body-missing');
      const body = packet.base64Encoded ? Buffer.from(packet.body, 'base64').toString('utf8') : packet.body;
      const identity = qmIdentityResponse(response, body, expectedId);
      if (!settled) { settled = true; resolveIdentity(identity); }
    }).catch(fail);
  };
  ctx.ws.addEventListener('message', listener);
  timer = setTimeout(() => fail(new Error('qm-identity-response-timeout')), timeoutMs);
  try {
    const work = (async () => {
      await ctx.send('Network.enable');
      if (settled) throw new Error('qm-identity-response-timeout');
      reloadStarted = true;
      await ctx.send('Page.reload', { ignoreCache: true });
      return await result;
    })();
    work.catch(() => {});
    return await Promise.race([work, result]);
  } finally { clearTimeout(timer); ctx.ws.removeEventListener('message', listener); responses.clear(); }
}
