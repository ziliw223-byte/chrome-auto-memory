// Read the platform's own signed request response. Never synthesize Authorization or signatures.
export const QM_IDENTITY_ORIGIN = 'https://new-media-fx.qimao.com';
export const QM_IDENTITY_PATH = '/api/account/user-info';
const QM_SELECTOR_PATH = '/api/global/platform/top-select';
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
export function qmAppCandidates(response, body, platform) {
  const url = new URL(response?.url);
  if (url.origin !== QM_IDENTITY_ORIGIN || url.pathname !== QM_SELECTOR_PATH ||
      Number(response.status) !== 200 || (response.mimeType && !/json/i.test(response.mimeType))) {
    throw new Error('qm-app-selector-response-invalid');
  }
  let payload;
  try { payload = JSON.parse(body); } catch { throw new Error('qm-app-selector-json-invalid'); }
  const groups = payload?.data?.project_list;
  if (Number(payload?.code) !== 200 || !Array.isArray(groups)) throw new Error('qm-app-selector-business-invalid');
  const key = { 微信小程序:'wxminiapp', 抖音小程序:'dyminiapp' }[platform];
  if (!key) throw new Error('qm-app-selector-platform-invalid');
  const candidates = new Map();
  for (const group of groups) {
    const code = String(group?.value || '');
    const label = String(group?.label || '').trim();
    if (label !== platform && !code.includes(key)) continue;
    if ((key === 'wxminiapp' && code.includes('dyminiapp')) || (key === 'dyminiapp' && code.includes('wxminiapp'))) throw new Error('qm-app-selector-platform-mismatch');
    if (group.children != null && !Array.isArray(group.children)) throw new Error('qm-app-selector-business-invalid');
    for (const item of group.children || []) {
      const name = String(item?.label || '').trim(), id = String(item?.value || '').trim();
      if (!id || id === '0' || !name || name === '全部') continue;
      const options = Number(payload.data.role) === 1 ? item.children : payload.data.optimizer_option;
      const accounts = (Array.isArray(options) ? options : options ? [options] : [])
        .map(option => ({ id: String(option?.value ?? '').trim(), name: String(option?.label ?? '').trim() }))
        .filter(account => account.id && account.id !== '0');
      candidates.set(`${code}:${id}`, { 名:name, id, projectId:code, accounts });
    }
  }
  return [...candidates.values()];
}

export function qmSelectorScope(candidates, appName, accountId, selected) {
  if (selected) accountId = selected.accountId;
  const matches = candidates.filter(candidate => candidate.名 === appName &&
    candidate.projectId && (!selected || (candidate.projectId === selected.projectId && candidate.id === selected.appId)) &&
    candidate.accounts.some(account => account.id === accountId));
  if (matches.length !== 1) return null;
  const [{projectId, id:appId}] = matches;
  return {projectId, appId, accountId};
}

export async function readQmIdentity(ctx, { expectedId = '', appPlatform = '', timeoutMs = 8000 } = {}) {
  const current = String(await ctx.ev('location.href'));
  let page; try { page = new URL(current); } catch { throw new Error('qm-identity-page-origin'); }
  if (page.origin !== QM_IDENTITY_ORIGIN || /login|signin/i.test(page.pathname)) throw new Error('qm-identity-page-origin');
  if (!ctx.ws?.addEventListener || !ctx.ws?.removeEventListener) throw new Error('qm-identity-event-channel-required');
  let timer, settled = false, reloadStarted = false, resolveIdentity, rejectIdentity;
  let priorFrame, loaderId, identity, candidates;
  const requests = new Map();
  const result = new Promise((resolve, reject) => { resolveIdentity = resolve; rejectIdentity = reject; });
  // Attach rejection handling before reload: a bad response may arrive before its command ACK.
  result.catch(() => {});
  const fail = error => { if (!settled) { settled = true; rejectIdentity(error); } };
  const listener = event => {
    let message; try { message = JSON.parse(String(event.data)); } catch { return; }
    if (!reloadStarted || settled) return;
    const data = message.params || {};
    if (message.method === 'Network.requestWillBeSent') {
      if (data.frameId !== priorFrame.id || !data.loaderId || data.loaderId === priorFrame.loaderId) return;
      if (data.type === 'Document') {
        if (loaderId && loaderId !== data.loaderId) fail(new Error('qm-identity-navigation-changed'));
        loaderId = data.loaderId;
        return;
      }
      if (data.loaderId !== loaderId || data.type === 'Preflight' || data.request?.method === 'OPTIONS') return;
      let url; try { url = new URL(data.request?.url); } catch { return; }
      if (url.pathname !== QM_IDENTITY_PATH && !(appPlatform && url.pathname === QM_SELECTOR_PATH && data.request?.method === 'GET')) return;
      if (url.origin !== QM_IDENTITY_ORIGIN) { fail(new Error('qm-identity-response-origin')); return; }
      requests.set(data.requestId, null);
      return;
    }
    if (!requests.has(data.requestId)) return;
    if (message.method === 'Network.responseReceived') requests.set(data.requestId, data.response);
    if (message.method === 'Network.loadingFailed') fail(new Error('qm-identity-request-failed'));
    if (message.method !== 'Network.loadingFinished') return;
    const response = requests.get(data.requestId); requests.delete(data.requestId);
    if (!response) { fail(new Error('qm-identity-body-missing')); return; }
    Promise.resolve().then(() => ctx.send('Network.getResponseBody', { requestId: data.requestId }))
      .catch(() => { throw new Error('qm-identity-body-read-failed'); }).then(raw => {
      const packet = raw?.result?.body !== undefined ? raw.result : raw;
      if (!packet || typeof packet.body !== 'string') throw new Error('qm-identity-body-missing');
      const body = packet.base64Encoded ? Buffer.from(packet.body, 'base64').toString('utf8') : packet.body;
      if (new URL(response.url).pathname === QM_SELECTOR_PATH && appPlatform) {
        candidates = qmAppCandidates(response, body, appPlatform);
      } else {
        identity = qmIdentityResponse(response, body, expectedId);
      }
      if (!settled && identity && (!appPlatform || candidates)) {
        settled = true;
        resolveIdentity(appPlatform ? { ...identity, appPlatform, candidates } : identity);
      }
    }).catch(fail);
  };
  ctx.ws.addEventListener('message', listener);
  timer = setTimeout(() => fail(new Error(appPlatform ? 'qm-app-selector-response-timeout' : 'qm-identity-response-timeout')), timeoutMs);
  try {
    const work = (async () => {
      await ctx.send('Network.enable');
      const tree = await ctx.send('Page.getFrameTree');
      priorFrame = (tree?.result ?? tree)?.frameTree?.frame;
      if (!priorFrame?.id || !priorFrame.loaderId) throw new Error('qm-identity-frame-unavailable');
      if (settled) throw new Error('qm-identity-response-timeout');
      reloadStarted = true;
      await ctx.send('Page.reload', { ignoreCache: true });
      return await result;
    })();
    work.catch(() => {});
    return await Promise.race([work, result]);
  } finally { clearTimeout(timer); ctx.ws.removeEventListener('message', listener); requests.clear(); }
}
