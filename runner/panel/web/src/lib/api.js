// panel.mjs HTTP 契约薄封装 —— 只透传，不改语义（同 jz1.html / l4.html 原始 fetch）
async function req (path, opts) {
  const r = await fetch(path, opts)
  const j = await r.json().catch(() => null)
  return { status: r.status, j }
}
const post = body =>
  req('/api/jz1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

export const postJz1 = body => post(body) // {books:[book], platform, acc, chain, confirmReal} → {ok, results[]}
export const postL4 = body =>
  req('/api/l4', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) // {row:{book,page,params,platform,chain,nc}, acc, confirmReal, dry}
export const getL4State = acc => req(`/api/l4/state?acc=${encodeURIComponent(acc)}`) // 只读组合余量 + 本机服务账号集
export const getL1Params = () => req('/api/l1params') // L1 三参数真源（小程序名称列）
export const getPing = () => req('/api/ping') // {ok, port}
