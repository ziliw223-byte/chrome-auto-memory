// Refuse a second terminal response without corrupting an already-open NDJSON stream.
export function sendResponseOnce(res, status, headers, body, warn = console.error) {
  if (res.destroyed || res.writableEnded || res.headersSent) {
    try { warn('[panel] response-already-started status=' + status); } catch {}
    return false;
  }
  res.writeHead(status, headers); res.end(body); return true;
}
