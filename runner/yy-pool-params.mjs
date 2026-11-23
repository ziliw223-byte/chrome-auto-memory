// 宜阅按链接回传没有平台模板 ID；账户档保存原跑手规则的序列化值，不伪造平台模板 ID。
function yuanToCents(value) {
  if (!['string','number'].includes(typeof value) || !/^[0-9]+(?:\.[0-9]{1,2})?$/.test(String(value))) throw new Error('宜阅回传上限需为非负金额，最多两位小数');
  const [whole,fraction='']=String(value).split('.');
  const cents=BigInt(whole)*100n+BigInt((fraction+'00').slice(0,2));
  if (cents>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('宜阅回传上限超出精确金额范围');
  return Number(cents);
}
export function yyRuleFromId(id) {
  if (typeof id !== 'string' || !id.startsWith('link:') || id.length > 64) throw new Error('宜阅回传配置无效；请重新获取当前账号的回传候选');
  let a; try { a = JSON.parse(id.slice(5)); } catch { throw new Error('宜阅回传规则解析失败'); }
  if (!Array.isArray(a) || a.length !== 4) throw new Error('宜阅回传规则字段缺失');
  const [hour, type, max, ratio] = a;
  if (!Number.isFinite(Number(hour)) || Number(hour) <= 0 || ![1,2,3,4].includes(type) || !Number.isFinite(Number(max)) || Number(max) < 0 || !['string','number'].includes(typeof ratio) || !/^\d+(?:\.\d+)?(?::\d+(?:\.\d+)?)?$/.test(String(ratio))) throw new Error('宜阅回传规则值域错误');
  return { hour: String(hour), type, rules: [{ min: 0, max: yuanToCents(max), proportion: ratio }] };
}
export function yyRuleCandidate(cfg, type) {
  const id = 'link:' + JSON.stringify([String(cfg.reportX), Number(type), String(cfg.reportMax), cfg.ratio]);
  yyRuleFromId(id);
  return { 名: `按链接回传·${cfg.reportX}小时·规则${type}·上限${cfg.reportMax}·比例${cfg.ratio}`, id };
}
// Native link rules and report/config have different envelopes; both are read-only sources.
export function yyNativeRuleCandidate(value, source = '本应用已保存规则') {
  let rule = value;
  try {
    if (typeof rule === 'string') rule = JSON.parse(rule);
    if (rule && Object.hasOwn(rule, 'rule_condition')) {
      let condition = rule.rule_condition;
      if (typeof condition === 'string') condition = JSON.parse(condition);
      rule = Array.isArray(condition) ? { hour: rule.hour, type: rule.type, rules: condition } : condition;
    }
    if (!rule || !Array.isArray(rule.rules) || rule.rules.length !== 1) return null;
    const row = rule.rules[0];
    if (!['string','number'].includes(typeof row.min) || String(row.min).trim()==='' || Number(row.min)!==0 || !['string','number'].includes(typeof row.max) || !/^[0-9]+$/.test(String(row.max)) || !Number.isSafeInteger(Number(row.max))) return null;
    const cfg = { reportX: String(rule.hour), reportMax: String(Number(row.max) / 100), ratio: row.proportion };
    const candidate = yyRuleCandidate(cfg, Number(rule.type));
    const restored = yyRuleFromId(candidate.id);
    if (restored.rules[0].max !== Number(row.max)) return null;
    return { ...candidate, 名: candidate.名 + '（' + source + '）', source };
  } catch { return null; }
}
export function yyWhoami(info) {
  const value = info && (info.id ?? info.biz_id ?? info.user_id ?? info.account ?? info.username ?? info.user_name);
  return value == null ? '' : String(value);
}
// 2026-11-19 作者令「所有充值配置都需要拿到手」：取消 owner==='parent' 只收父模板的过滤 → 全量返回。
//   仍要求 biz_id/template_id 齐：id=biz_id|template_id 是账户档校验键（yy-runtime-config /^\d+\|\d+$/）与建链 POST 的入参，缺=用不了。
//   显示名与建链按名匹配同源（yyRechargeName）：父模板=「父-<模板名>」、非父模板=原名（不加「父-」，否则建链按名对不上）。
export function yyRechargeName(row) {
  return (row && row.owner === 'parent' ? '父-' : '') + String(row && row.template_name != null ? row.template_name : '');
}
export function yyRechargeCandidates(rows) {
  return (Array.isArray(rows) ? rows : []).filter(x => x.biz_id != null && x.template_id != null).map(x => ({ 名: yyRechargeName(x), id: String(x.biz_id) + '|' + String(x.template_id) }));
}
// 仅 GET：在已通过测试登录的会话中读取应用和充值模板，不搜书、不建链。
export async function yyPoolCandidates({ baseUrl, token, appId, miniapp, includeCallback = true, fetcher = fetch }) {
  if (!token) throw new Error('宜阅测试登录会话中读不到鉴权，请重新测试登录');
  const call = async endpoint => {
    const r = await fetcher(baseUrl + '/api' + endpoint, { headers: { 'applet-access-token': token, 'app-id': String(appId || '') }, signal: AbortSignal.timeout(30000) });
    const j = await r.json();
    if (!r.ok || j.code !== 200) throw new Error('宜阅只读候选接口失败：' + String(j.code || r.status));
    return j.data;
  };
  const [info, apps] = await Promise.all([
    call('/tenant/biz/info'),
    call('/tenant/biz/app/list'),
  ]);
  const identity = yyWhoami(info);
  if (identity == null || String(identity) === '') throw new Error('宜阅当前登录身份读不到；拒绝将旧账号候选用于新账户池');
  if (!Array.isArray(apps)) throw new Error('宜阅应用列表形状异常');
  const out = { miniapp: apps.filter(x => x.app_name && x.app_id != null).map(x => ({ 名: String(x.app_name), id: String(x.app_id), ...(x.type == null ? {} : { type:x.type }) })), whoami: String(identity), recharge: [], callback: [] };
  if (!miniapp) return out;
  const hits = apps.filter(x => String(x.app_name || '') === miniapp);
  if (hits.length !== 1) throw new Error('宜阅所选小程序未在当前账号中唯一命中');
  appId = String(hits[0].app_id);
  const [recharge, report] = await Promise.all([
    call('/tenant/recharge/template/list'),
    includeCallback ? call('/tenant/report/config?platform=1') : null,
  ]);
  out.recharge = yyRechargeCandidates(recharge);
  if (!includeCallback) return out;
  // Read the selected application's real rules.
  const callbacks = new Map();
  // Empty platform defaults may carry app_id=0; never borrow another application's recipe.
  const configured = report && String(report.app_id) === appId ? yyNativeRuleCandidate(report, '所选小程序回传配置') : null;
  if (configured) callbacks.set(configured.id, configured);
  if (!configured) {
    let complete=false,read=0;const seen=new Set();
    for (let page=1;page<=20;page++) {
      const links=await call('/tenant/link/list?limit=50&page='+page);
      const total=links?.count;
      if (!links || !Array.isArray(links.list) || total==null || total==='' || !Number.isSafeInteger(Number(total)) || Number(total)<0) throw new Error('宜阅现有链接规则列表形状异常');
      let newRows=0;
      for (const row of links.list) {
        const key=row.id==null?null:String(row.id);
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);newRows++;
        if (String(row.app_id ?? '') !== appId) continue;
        const candidate=yyNativeRuleCandidate(row.rule_condition,'所选小程序已有链接');
        if (candidate && !callbacks.has(candidate.id)) callbacks.set(candidate.id,candidate);
      }
      read+=links.list.length;
      if (callbacks.size) break;
      if (read>=Number(total)) {complete=true;break;}
      if (!newRows) throw new Error('宜阅链接规则分页未前进，扫描未完成，不能判定没有规则');
    }
    if (!callbacks.size && !complete) throw new Error('宜阅链接规则扫描达到分页上限，尚未完成，不能判定没有规则');
  }
  out.callback = [...callbacks.values()];
  if (!out.callback.length) throw new Error('宜阅所选小程序没有有效的已保存单档回传规则；请在宜阅后台配置回传规则后刷新，未使用默认规则或其他应用规则');
  return out;
}


// Shared by the tested login session and its read-only candidate probe. Never log this result.
export function yyPageAuth(expectedHost) {
  if (location.hostname !== expectedHost || !['http:', 'https:'].includes(location.protocol) ||
      document.readyState !== 'complete' || location.pathname !== '/data') return null;
  let token = '';
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i), value = localStorage.getItem(key) || '';
    if (/token/i.test(key) && value.length > 20) token = value;
  }
  if (!token) {
    const match = (localStorage.getItem('userInfo') || '').match(/"token"\s*:\s*"([^"]{20,})"/);
    if (match) token = match[1];
  }
  return token ? { token, appId: localStorage.getItem('app_id') || '', origin: location.origin } : null;
}

export async function yyReadSession(evaluate, { baseUrl, expectedIdentity = '', timeoutMs = 12000,
  fetcher = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const target = new URL(baseUrl);
  const expression = '(' + yyPageAuth.toString() + ')(' + JSON.stringify(target.hostname) + ')';
  const end = now() + timeoutMs;
  let auth;
  do {
    let timer;
    try {
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => resolve(null), Math.max(0, end - now()));
      });
      auth = await Promise.race([evaluate(expression), deadline]);
    } catch { auth = null; }
    finally { clearTimeout(timer); }
    if (auth?.token && auth.origin && (target.protocol !== 'https:' || new URL(auth.origin).protocol === 'https:')) break;
    auth = null;
    if (now() >= end) break;
    await pause(250);
  } while (now() <= end);
  if (!auth) throw new Error('宜阅测试登录会话鉴权未就绪（页面跳转或登录态丢失），请重新测试登录');
  let response, data;
  try {
    response = await fetcher(auth.origin + '/api/tenant/biz/info', {
      method: 'GET', headers: { 'applet-access-token': auth.token, 'app-id': String(auth.appId || '') },
      signal: AbortSignal.timeout(10000),
    });
    data = await response.json();
  } catch { throw new Error('宜阅测试登录会话身份核验请求失败'); }
  if (!response.ok || data?.code !== 200) throw new Error('宜阅测试登录会话鉴权已失效，请重新测试登录');
  const identity = yyWhoami(data.data);
  if (!identity) throw new Error('宜阅测试登录会话读不到登录身份，拒绝候选探针');
  if (expectedIdentity && identity !== String(expectedIdentity)) throw new Error('宜阅切换无头后登录身份改变，拒绝保留会话');
  return { ...auth, identity };
}
