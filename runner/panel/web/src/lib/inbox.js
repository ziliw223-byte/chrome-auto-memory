import { L4_INBOX_KEY } from './constants.js'

// jz1「送L4 / 整仓送L4」→ localStorage['l4-inbox'] → L4 页读完即删（与旧页 jz1.html/l4.html 同键互通）
export function pushInbox (rows) {
  localStorage.setItem(L4_INBOX_KEY, JSON.stringify(rows))
}

export function pullInboxRaw () {
  let raw = ''
  try {
    raw = localStorage.getItem(L4_INBOX_KEY) || ''
  } catch {
    return null
  }
  if (!raw) return null
  try {
    localStorage.removeItem(L4_INBOX_KEY) // 一次性：读完即删
  } catch {
    /* 忽略 */
  }
  try {
    const rows = JSON.parse(raw)
    return Array.isArray(rows) && rows.length ? rows : null
  } catch {
    return null
  }
}
