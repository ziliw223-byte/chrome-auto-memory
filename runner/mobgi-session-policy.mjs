export function sessionIdentity({ user, pass, staticUser = '', account, portAccount }) {
  if (portAccount && account && portAccount !== account) throw new Error('port-account-conflict');
  const explicit = !!String(user || '').trim() && !!String(pass || '');
  return { explicit, expected: String(explicit ? user : staticUser).trim().toLowerCase() };
}
export function keepaliveFailure(error, stage, extra = {}) {
  return { runner: 'cl-keepalive', ok: false, fresh: false, retryable: false, error, stage, ...extra };
}
