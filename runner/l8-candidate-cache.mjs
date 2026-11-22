// Each Panel instance has one C-team report source for account A.
export function candidateCache({read, collect, now = Date.now}) {
  const day = time => new Date(time).toLocaleDateString('sv-SE', {timeZone:'Asia/Shanghai'});
  const ttl = 120000;
  const refreshAhead = 90000;
  let pending, lastError, retryAt = 0;
  function latest() {
    const time = now();
    let best = null;
    for (const state of read()) {
      if (state?.dadui !== '3' || !Array.isArray(state.hits) || state.date !== day(time)) continue;
      const ts = state.ok === true ? state.ts : state.lastSuccessAt;
      const at = Date.parse(ts);
      if (!Number.isFinite(at) || at > time || day(at) !== state.date || (best && at <= Date.parse(best.ts))) continue;
      best = {...state, ok:true, ts};
    }
    return best;
  }
  function fresh(maxAge = ttl) {
    const data = latest();
    return data && now() - Date.parse(data.ts) < maxAge ? data : null;
  }
  function refresh() {
    if (pending) return pending;
    if (now() < retryAt) return Promise.reject(lastError);
    pending = Promise.resolve().then(collect).then(()=>{
      const data = fresh();
      if (!data) throw Error('未取得当天有效的候选清单');
      lastError = null;
      return data;
    }).catch(error=>{
      lastError = error;
      retryAt = now() + refreshAhead;
      throw error;
    }).finally(()=>{pending = null;});
    return pending;
  }
  return {latest, fresh, refresh, ensure:()=>fresh() || refresh(),
    warm:()=>fresh(refreshAhead) || refresh(), error:()=>lastError?.message};
}
