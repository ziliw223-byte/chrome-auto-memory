// runner/tt5-net.mjs — ttclip 传输层 vs 登录态判定唯一真源（2026-11-09 主代理根治）
// 背景（run5 实踩）：页面侧网络瞬断返回 `TypeError: Failed to fetch`，旧 tt-api5 把它与「登录失效」混判
//   → `登录失效 code=TypeError: Failed to fetch` → exit 3 → 整批按人工登录上报（误报，险些喊作者手登）。
// 口径：拿到明确业务 code 才是登录问题（exit 3）；err / 空响应 / CDP 超时 / 非 JSON 响应 = 传输层（退避重试后仍败 → exit 2）。
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const isTransport = o => !o || o.err || !o.body || typeof o.body !== 'object';
export function loginDecision(j) {
  if (isTransport(j)) return { action: 'net', why: j?.err || 'CDP超时/空响应/非JSON' };
  if (j.body.code !== 200) return { action: 'login', code: j.body.code };
  return { action: 'ok', user: j.body.data?.username || '?' };
}
// 传输层退避重试：fn 返回判定对象；传输类失败/抛错 → 重试，拿到非传输结果即返回；耗尽返回最后一次结果
export async function retryTransport(fn, { tries = 5, baseMs = 1500, onRetry = () => {} } = {}) {
  let last = null;
  for (let a = 1; a <= tries; a++) {
    try {
      const v = await fn(a);
      if (!isTransport(v)) return v;
      last = v;
    } catch (e) { last = { err: String((e && e.message) || e) }; }
    onRetry(a, last);
    if (a < tries) await sleep(baseMs * a);
  }
  return last;
}
