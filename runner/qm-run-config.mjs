// Verify the selected account scope before any runner reads legacy configuration.
export function qmVerifiedScope(env, context) {
  if (context && context.platform !== '七猫') throw Error('qm-context-platform-mismatch');
  const node = context?.entry?.plats?.七猫;
  const anchor = String(env.QM_ID_ANCHOR || node?.idAnchor || '').trim();
  if (context && (!env.L1_PROBE_SESSION || !anchor || anchor !== String(node?.idAnchor || '').trim())) {
    throw Error('qm-verified-identity-anchor-required');
  }
  const verified = !!env.L1_PROBE_SESSION || !!context;
  const port = String(env.QM_PORT || '');
  if (verified && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    throw Error('qm-verified-port-required');
  }
  const app = String(node?.miniapp || '').trim();
  if (context && !app) throw Error('qm-verified-miniapp-required');
  return { verified, port, anchor, app };
}
