// The API exposes wechat_app_id: this anchor identifies the platform miniapp, never a user ID.
export function assertJzMiniappIdentity(actual, expected) {
  if (!String(expected || '').trim()) throw new Error('jz-miniapp-identity-anchor-required');
  if (!String(actual || '').trim()) throw new Error('jz-miniapp-identity-unavailable');
  if (String(actual) !== String(expected)) throw new Error('jz-miniapp-identity-mismatch');
  return String(actual);
}
