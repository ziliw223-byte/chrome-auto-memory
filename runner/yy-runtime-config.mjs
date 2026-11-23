// Portable Yiyue runtime inputs. Credentials and customer choices never default to author values.
import { yyRuleFromId, yyWhoami } from './yy-pool-params.mjs';

export const YY_BASE_URL = 'https://yft.onefun.net';

export function yySnapshotAuth(snapshot, account, identity) {
  if (!identity || snapshot?.platform !== '宜阅' || snapshot.servedAccount !== account ||
      String(snapshot.identity) !== String(identity) || snapshot.origin !== YY_BASE_URL ||
      new URL(snapshot.url).origin !== YY_BASE_URL) throw Error('yy-snapshot-mismatch');
  let token = '';
  for (const [key,value] of Object.entries(snapshot.local || {})) {
    if (/token/i.test(key) && typeof value === 'string' && value.length > 20) token = value;
  }
  if (!token) {
    try { token = JSON.parse(snapshot.local.userInfo).token; } catch {}
  }
  if (!token || typeof token !== 'string') throw Error('yy-ticket-missing');
  return {origin:YY_BASE_URL,token,appId:String(snapshot.local.app_id || '')};
}

export async function verifyYyTicket(auth, identity, fetcher = fetch) {
  const r = await fetcher(YY_BASE_URL + '/api/tenant/biz/info', {redirect:'error',signal:AbortSignal.timeout(4500),
    headers:{'applet-access-token':auth.token,'app-id':auth.appId}});
  if (r.status === 401) throw Error('yy-ticket-expired');
  if (!r.ok) throw Error('yy-service-unavailable');
  const body = await r.json();
  if (Number(body.code) === 1104) throw Error('yy-ticket-expired');
  if (body.code !== 200 || !yyWhoami(body.data)) throw Error('yy-identity-unavailable');
  if (yyWhoami(body.data) !== String(identity)) throw Error('yy-identity-mismatch');
}

export function yyPoolRuntime(node, credentials) {
  if (!node || !String(node.miniapp || '').trim() || !String(node.idAnchor || '').trim()) throw Error('宜阅账户档缺小程序或登录身份锚，请完成候选并保存');
  if (!credentials?.account || !credentials?.password || credentials.account !== node.account || credentials.password !== node.password) throw Error('宜阅账户档凭据缺失或与本次快照不一致');
  if (node.amount == null || node.amount === '' || !Number.isFinite(Number(node.amount)) || Number(node.amount) <= 0) throw Error('宜阅账户档缺有效单章价格，禁止回落旧配置');
  if (!node.callback?.name || !node.recharge?.name || !/^\d+\|\d+$/.test(String(node.recharge.id || ''))) throw Error('宜阅账户档回传或充值配置不完整');
  const rule = yyRuleFromId(node.callback.id);
  return {
    baseUrl: YY_BASE_URL, username: credentials.account, password: credentials.password,
    media: '头条', payType: '按-章节付费', amount: String(node.amount), stopBeforeConfirm: true,
    reportBehavior: rule.type, reportX: rule.hour, reportMax: String(rule.rules[0].max / 100), ratio: rule.rules[0].proportion,
  };
}

export function yyRuntimeConfig({ probe = false, node = null, credentials = null, legacyReader } = {}) {
  if (probe) return { baseUrl: YY_BASE_URL, stopBeforeConfirm: true };
  if (node) return yyPoolRuntime(node, credentials);
  if (typeof legacyReader !== 'function') throw Error('宜阅未选账户档且本机原配置不可用，请配置并选择账户档');
  try {
    const config=legacyReader();
    if (credentials?.account && credentials?.password) {config.username=credentials.account;config.password=credentials.password;}
    return config;
  }
  catch (error) {
    if (error?.code === 'ENOENT') throw Error('宜阅本机无原配置，请完成账户档的测试登录、小程序、回传充值后选择该档运行');
    throw error;
  }
}

export function yyValidatePoolCandidates(candidates, node) {
  if (String(candidates?.whoami || '') !== String(node.idAnchor)) throw Error('宜阅候选身份与所选账户档不符');
  yyRuleFromId(node.callback?.id);
  if (!candidates.recharge?.some(c => c.id === node.recharge.id && c.名 === node.recharge.name)) throw Error('宜阅所选充值已不在当前应用真实候选中');
  return true;
}
