import { createHash } from 'node:crypto';
// No explicit verified-slot variables means the legacy CLI port semantics stay unchanged.
export function resolveDzSlotSessions(env = process.env) {
  const keys = ['DZ_PORT_A', 'DZ_PORT_B', 'DZ_VERIFIED_SESSION_A', 'DZ_VERIFIED_SESSION_B', 'DZ_ID_ANCHOR_A', 'DZ_ID_ANCHOR_B'];
  if (!keys.some(key => String(env[key] || '').trim())) return null;
  const slots = {};
  for (const slot of ['A', 'B']) {
    const port = Number(env['DZ_PORT_' + slot]), session = String(env['DZ_VERIFIED_SESSION_' + slot] || '').trim(), idAnchor = String(env['DZ_ID_ANCHOR_' + slot] || '').trim();
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[A-Za-z0-9_-]{1,128}$/.test(session) || !/^\d+$/.test(idAnchor)) throw new Error('dz-verified-slots-incomplete');
    slots[slot] = Object.freeze({ port, session, idAnchor });
  }
  if (slots.A.port === slots.B.port || slots.A.session === slots.B.session) throw new Error('dz-verified-slots-must-be-independent');
  return Object.freeze(slots);
}
export function dzSlotCacheKey({ account, setId, slot, session, port }) {
  if (!/^[AB]$/.test(String(slot)) || !session || !Number.isInteger(Number(port))) throw new Error('dz-cache-identity-incomplete');
  return createHash('sha256').update(JSON.stringify([account, setId, slot, session, Number(port)])).digest('hex');
}
