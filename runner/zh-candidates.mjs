// Read only the selected Zhihu session; authentication stays in the business tab.
import { connectSessionPage } from './browser-session-state.mjs';
import { resolveZhAsset } from './acc-set-context.mjs';

// agent/apps lists searchable products; config-options supplies their delivery assets.
export function zhProductGroups(packet) {
  const groups = packet?.data?.apps ?? packet?.apps;
  if (!Array.isArray(groups) || groups.some(g => !Array.isArray(g?.data) ||
      g.data.some(a => !a || typeof a.app_name !== 'string' || !a.app_name.trim()))) {
    throw Error('知乎产品接口 agent/apps 返回的列表格式异常');
  }
  return groups;
}

export function zhProductId(groups, name) {
  const apps = groups.flatMap(group => group.data);
  if (!apps.length) throw Error('知乎产品接口 agent/apps 返回 0 个产品，请核对当前知乎身份的产品列表');
  const suffix = /[（(]\s*(IAP|IAA)\s*[)）]\s*$/i;
  let matches = apps.filter(a => a.app_name === name);
  if (!matches.length) {
    const base = name.replace(suffix,'').trim(), type = name.match(suffix)?.[1].toUpperCase();
    matches = apps.filter(a => {
      const otherType = a.app_name.match(suffix)?.[1].toUpperCase();
      return a.app_name.replace(suffix,'').trim() === base && (!type || !otherType || type === otherType);
    });
  }
  if (!matches.length) throw Error(`知乎产品接口共返回 ${apps.length} 项，未找到「${name}」，请刷新并重新选择小程序`);
  const ids = new Set(matches.map(a => String(a.app_id ?? '').trim()));
  if (ids.size !== 1 || ids.has('')) throw Error(`知乎产品「${name}」未匹配到唯一的产品 ID，请核对产品列表`);
  return matches[0].app_id;
}

export async function zhCandidates(env, miniappsOnly, connect = connectSessionPage) {
  const port = Number(env.ZH_PORT), expected = env.ZH_ID_ANCHOR;
  if (!env.L1_PROBE_SESSION || !Number.isInteger(port) || port < 1 || port > 65535 || !expected) {
    throw Error('请先验证当前投放账户的知乎登录，再刷新候选');
  }
  const selected = String(env.ZH_APP || '').trim();
  if (!miniappsOnly && !selected) throw Error('请先选择知乎小程序');
  const ctx = await connect(port, {host:'ecom.zhihu.com'});
  async function get(path) {
    const response = await ctx.ev(`(async () => {
      if (location.origin !== 'https://ecom.zhihu.com') return null;
      const r = await fetch(${JSON.stringify(path)}, {mode:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
      if (!r.ok) return null;
      return r.text();
    })()`);
    let json;
    try {
      // Quote integer IDs before JSON.parse can round them. Consume complete
      // JSON strings so matching text inside a display name stays untouched.
      const exact = response.replace(/"(?:\\.|[^"\\])*"(?:\s*:\s*\d{16,}(?=\s*[,}]))?/g, token =>
        token.replace(/^("(?:id|app_id|work_id)"\s*:\s*)(\d{16,})$/, '$1"$2"'));
      json = JSON.parse(exact);
    } catch { throw Error('知乎未返回有效的候选数据，请检查当前登录状态'); }
    if (!json || json.error || Number(json.code) === 40100) throw Error('知乎会话不可用，请重新验证当前账号');
    return json;
  }
  async function identity() {
    const {data} = await get('/api/km-agent/user_info');
    const who = String(data?.member_name || data?.name || data?.staff_name || data?.member_id || '');
    if (who !== expected) throw Error('知乎登录身份已变化，请重新验证当前账号');
    return who;
  }
  try {
    await identity();
    const result = await get('/api/km-agent/agent/apps');
    const groups = zhProductGroups(result);
    const apps = groups.flatMap(g=>g.data);
    const cands = [...new Set(apps.map(app=>app.app_name).filter(Boolean))].map(名=>({名,id:''}));
    if (miniappsOnly) return {cands,whoami:await identity()};
    const appId = zhProductId(groups, selected);
    let workId;
    for (const work of ['', '的', '一', '了']) {
      const query = new URLSearchParams({work,app_type:'6',app_id:appId,offset:'0',limit:'5'});
      const {data} = await get('/api/km-agent/works?'+query);
      if (!Array.isArray(data)) throw Error('知乎返回的作品列表格式异常');
      workId = data.find(row=>row.work_id)?.work_id;
      if (workId) break;
    }
    if (!workId) throw Error('所选知乎小程序没有可用于读取回传和充值候选的作品');
    const query = new URLSearchParams({app_id:appId,section_id:String(workId),media_channel_type:'5'});
    const packet = await get('/api/km-agent/ad-link/config-options?'+query);
    const options = packet.data ?? packet;
    if (env.ZH_ROUTE_APP_TYPE) resolveZhAsset(options.apps, appId, env.ZH_ROUTE_APP_TYPE);
    function list(rows) {
      if (!Array.isArray(rows) || rows.some(r=>!r?.name || r.id == null)) throw Error('知乎返回的回传或充值候选格式异常');
      return rows.map(r=>({名:r.name,id:String(r.id)}));
    }
    return {callback:list(options.callback_rules),recharge:list(options.payment_templates),miniapp:cands,whoami:await identity()};
  } finally { ctx.close(); }
}
