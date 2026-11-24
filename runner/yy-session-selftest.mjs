#!/usr/bin/env node
// Offline regression: synthetic storage and stub GET only; no config, browser or business requests.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { yyPageAuth, yyReadSession, yyPoolCandidates } from './yy-pool-params.mjs';
import { yyDouyinLaunch, yyWechatLaunch } from './yy-launch.mjs';
import fs from 'node:fs';
let checks = 0;
const fixtureToken = 'fixture-only-token-for-session-tests';
function page(items = {}, overrides = {}) {
  const entries = Object.entries(items);
  return vm.createContext({
    location: { hostname: 'fixture.invalid', protocol: 'https:', origin: 'https://fixture.invalid', pathname: '/data' },
    document: { readyState: 'complete' },
    localStorage: { length: entries.length, key: i => entries[i]?.[0], getItem: k => items[k] ?? null },
    ...overrides,
  });
}
const read = ctx => vm.runInContext('(' + yyPageAuth.toString() + ')("fixture.invalid")', ctx);
const ok = value => ({ ok: true, json: async () => ({ code: 200, data: value }) });
const authPage = page({ userInfo: JSON.stringify({ data: { token: fixtureToken } }) });
assert.equal(read(page({ token: fixtureToken })).token, fixtureToken); checks++;
assert.equal(read(authPage).token, fixtureToken); checks++;
assert.equal(read(page()), null); checks++;
assert.equal(read(page({ token: fixtureToken }, { document: { readyState: 'loading' } })), null); checks++;
assert.equal(read(page({ token: fixtureToken }, { location: { hostname: 'other.invalid' } })), null); checks++;
let clock = 0, attempts = 0, calls = [];
const session = await yyReadSession(async expr => ++attempts < 3 ? null : vm.runInContext(expr, authPage), {
  baseUrl: 'http://fixture.invalid', now: () => clock, pause: async ms => { clock += ms; },
  fetcher: async (url, options) => { calls.push({ url, options }); return ok({ id: 'fixture-identity' }); },
});
assert.equal(session.identity, 'fixture-identity'); assert.equal(attempts, 3); checks++;
assert.equal(calls[0].url, 'https://fixture.invalid/api/tenant/biz/info');
assert.equal(calls[0].options.method, 'GET'); checks++;
await assert.rejects(yyReadSession(async () => null, { baseUrl: 'https://fixture.invalid', timeoutMs: 0,
  fetcher: async () => { throw new Error('must not fetch without auth'); } }), /鉴权未就绪/); checks++;
await assert.rejects(yyReadSession(async expr => vm.runInContext(expr, authPage), {
  baseUrl: 'https://fixture.invalid', fetcher: async () => ({ ok: true, json: async () => ({ code: 1104 }) }),
}), /鉴权已失效/); checks++;
await assert.rejects(yyReadSession(async expr => vm.runInContext(expr, authPage), {
  baseUrl: 'https://fixture.invalid', expectedIdentity: 'different-fixture', fetcher: async () => ok({ id: 'fixture-identity' }),
}), /身份改变/); checks++;
await assert.rejects(yyReadSession(async expr => vm.runInContext(expr, authPage), {
  baseUrl: 'https://fixture.invalid', fetcher: async () => ok({}),
}), /读不到登录身份/); checks++;
const urls = [];
const result = await yyPoolCandidates({ baseUrl: session.origin, token: session.token, appId: '', miniapp: 'fixture app',
  cfg: { reportX: '24', reportMax: '999', ratio: '1:1' }, type: 2,
  fetcher: async (url, options) => {
    assert(!options.method || options.method === 'GET'); urls.push(url);
    if (url.endsWith('/info')) return ok({ id: 'fixture-identity' });
    if (url.endsWith('/app/list')) return ok([{ app_name: 'fixture app', app_id: 'fixture-app' }]);
    if (url.includes('/report/config')) return ok({app_id:'fixture-app',hour:'24',type:2,rule_condition:[{min:0,max:99900,proportion:'1:1'}]});
    assert.equal(options.headers['app-id'], 'fixture-app');
    return ok([{ owner: 'parent', biz_id: 'fixture-biz', template_id: 'fixture-template', template_name: 'fixture template' }, { owner: 'child', biz_id: 'fixture-child-biz', template_id: 'fixture-child-template', template_name: 'fixture child template' }]);
  },
});
assert.equal(urls.length, 4); assert.equal(result.whoami, session.identity); assert.equal(result.recharge.length, 2); checks++;
// 2026-11-19 作者令「所有充值配置都需要拿到手」：非父模板同样入候选，且不加「父-」前缀。
assert.equal(result.recharge[0].名, '父-fixture template'); assert.equal(result.recharge[1].名, 'fixture child template'); checks++;
// 同一 copy 回包含普通路径和抖音内容库两套值时，只选后者且逐字保留参数。
const launchFixture = { miniprogram_path: 'pages/reader/reader?link_id=111', start_path: 'pages/ordinary/index', start_params: 'ordinary=1',
  dy_start_path: 'pages/douyin/index', dy_start_params: 'link_id=222&payload=%7B%22a%22%3A1%7D&x=a%2Bb' };
const expectedLaunch = { page: launchFixture.dy_start_path, params: launchFixture.dy_start_params,
  url: launchFixture.dy_start_path + '?' + launchFixture.dy_start_params, error: '' };
const wechat = vm.runInNewContext('(' + yyWechatLaunch.toString() + ')', { URLSearchParams });
for (const parse of [yyWechatLaunch, wechat]) {
  assert.equal(parse(launchFixture, '111').url, launchFixture.miniprogram_path); checks++;
  assert.match(parse(launchFixture, '222').error, /link_id/); checks++;
  assert.match(parse({ miniprogram_path: 'pages/reader/index?link_id=111&link_id=111' }, '111').error, /link_id/); checks++;
}
const injectedLaunch = vm.runInNewContext('(' + yyDouyinLaunch.toString() + ')');
for (const parse of [yyDouyinLaunch, injectedLaunch]) {
  assert.deepEqual(JSON.parse(JSON.stringify(parse(launchFixture, '222'))), expectedLaunch); checks++;
  for (const data of [undefined, { miniprogram_path: launchFixture.miniprogram_path },
    { ...launchFixture, dy_start_path: '' }, { ...launchFixture, dy_start_params: '' },
    { ...launchFixture, dy_start_params: 'link_id=333' }, { ...launchFixture, dy_start_params: 'link_id=222&link_id=333' },
    { ...launchFixture, dy_start_path: 'https://fixture.invalid/' }, { ...launchFixture, dy_start_params: 'x=1\n' }]) {
    const result = parse(data, '222');
    assert.equal(result.page, ''); assert.equal(result.params, ''); assert.equal(result.url, ''); assert(result.error); checks++;
  }
}
// 执行跑手本体的两份取参/契约代码；页内版本先经过真实模板插值。
const runnerSource = fs.readFileSync(new URL('./yy-api.mjs', import.meta.url), 'utf8');
const nodeStart = runnerSource.indexOf('  // 2.12 作者令：');
const pageStart = runnerSource.indexOf('      // 2.12 与 node 通道同源：');
assert(nodeStart >= 0 && pageStart >= 0);
const nodeBlock = runnerSource.slice(nodeStart, runnerSource.indexOf("  console.error('[yy-node] 终态回查OK');", nodeStart));
const pageBlock = runnerSource.slice(pageStart, runnerSource.indexOf("      log('终态回查OK');", pageStart));
// 现场 copy 结构（仅保留字段结构，全部值为合成夹具）：无 dy 字段时不可冒充成功。
const missingDyFixture = { app_id: 'fixture-app', original_id: 'fixture-original',
  miniprogram_path: 'pages/ordinary/index?link_id=222', miniprogram_work_path: 'pages/work/index', link_url: 'https://fixture.invalid/short' };
const responses = [ { data: launchFixture }, { data: missingDyFixture },
  { data: { ...launchFixture, dy_start_path: '' } }, { data: { ...launchFixture, dy_start_params: '' } },
  { data: { ...launchFixture, dy_start_path: 'https://fixture.invalid/' } },
  { data: { ...launchFixture, dy_start_params: 'link_id=222&link_id=333' } }, { err: 'fixture-copy-error' } ];
for (const block of [nodeBlock, pageBlock]) {
  for (const response of responses) {
    let requests = 0;
    const context = { yyLaunch: yyDouyinLaunch, yyDouyinLaunch, fin: { id: '222', link_url: 'https://fixture.invalid/short' },
      row: { book_name: 'fixture book' }, BOOK: 'fixture book', pay: 3, mark: 1, out: { row: { book_name: 'fixture book' }, chapters: { pay: 3 } },
      holder: () => 'fixture holder', ncBook: b => b, ncBk: b => b, edan: () => 'fixture edan',
      APP_NAME: 'fixture app', app: { type: 1 },
      log: () => {}, console: { error: () => {} },
      call: async (method, url) => {
        assert.equal(method, 'GET'); assert.equal(url, '/tenant/link/copy?link_id=222'); requests++;
        return response;
      },
    };
    const code = block === pageBlock ? vm.runInNewContext('`' + block + '`', context) : block;
    const output = await vm.runInNewContext('(async () => {' + code + '; return out; })()', context);
    assert.equal(requests, 1);
    if (response === responses[0]) {
      assert.equal(output.contract['启动页面'], expectedLaunch.page);
      assert.equal(output.contract['启动参数'], expectedLaunch.params); assert.equal(output.contract['推广链接'], expectedLaunch.url);
    } else {
      assert.equal(output.fatal, 'launch-params'); assert.equal(output.linkId, '222');
      assert.equal(output.contract, undefined); assert(output.detail.includes('禁止重建'));
    }
    checks++;
  }
}
// 跑手本体只读分流：全部请求 GET、固定已有ID、失败不会调用生产通道/清缓存/登录。
const probeStart = runnerSource.indexOf('async function yyCopyProbeMain() {');
const probeEnd = runnerSource.indexOf('async function nodeMain(', probeStart);
const probeSource = runnerSource.slice(probeStart, probeEnd);
for (const data of [launchFixture, missingDyFixture]) {
  const requests = [];
  const output = await vm.runInNewContext('(' + probeSource.trim() + ')()', {
    process: { env: { YY_COPY_PROBE: '222', L1_ACC_SET: 'fixture-set' } },
    CFG: { baseUrl: 'https://fixture.invalid' }, YAPP: 'fixture app', YSET: {}, YNODE: { idAnchor: 'fixture-identity' },
    yyWhoami: d => d.id, yyLoadAuth: () => ({ token: fixtureToken, appId: 'fixture-app' }), yyDouyinLaunch, AbortSignal,
    fetch: async (url, options) => {
      assert.equal(options.method, 'GET'); assert.equal(options.body, undefined); requests.push(url);
      return ok(url.endsWith('/info') ? { id: 'fixture-identity' } : url.endsWith('/app/list')
        ? [{ app_name: 'fixture app', app_id: 'fixture-app' }] : data);
    },
  });
  assert.equal(output.ok, true); assert.equal(requests.length, 3);
  assert(requests[2].endsWith('/copy?link_id=222')); checks++;
}
assert(runnerSource.indexOf('if (process.env.YY_COPY_PROBE) {') < runnerSource.indexOf('const nrun = await nodeMain(t0)')); checks++;
// 独立应用元信息本体：精确/前缀、身份、缓存与GET-only。
const appsStart = runnerSource.indexOf('async function yyAppsProbeMain() {');
const appsEnd = runnerSource.indexOf('async function yyCopyProbeMain() {', appsStart);
const appsSource = runnerSource.slice(appsStart, appsEnd);
for (const fixture of [
  { apps: [{ app_name: 'fixture app', app_id: 744, type: 1, secret: 'must-not-print' }], exact: 1, prefix: 1 },
  { apps: [{ app_name: 'fixture app extra', app_id: 745 }], exact: 0, prefix: 1 },
  { apps: [{ app_name: 'fixture app', app_id: 744 }, { app_name: 'fixture app', app_id: 745 }], exact: 2, prefix: 2 },
  { wrongIdentity: true }, { noCache: true }, { expired: true },
]) {
  const requests = [];
  const output = await vm.runInNewContext('(' + appsSource.trim() + ')()', {
    process: { env: { YY_APPS_PROBE: '1', L1_ACC_SET: 'fixture-set' } },
    CFG: { baseUrl: 'https://fixture.invalid' }, YAPP: 'fixture app', YSET: {}, YNODE: { idAnchor: 'fixture-identity' },
    yyWhoami: d => d.id, yyLoadAuth: () => fixture.noCache ? null : ({ token: fixtureToken, appId: 744 }), AbortSignal,
    fetch: async (url, options) => {
      assert.equal(options.method, 'GET'); assert.equal(options.body, undefined); requests.push(url);
      assert(url.endsWith('/info') || url.endsWith('/app/list'));
      if (fixture.expired) return { ok: true, status: 200, json: async () => ({ code: 1104 }) };
      return ok(url.endsWith('/info') ? { id: fixture.wrongIdentity ? 'different-identity' : 'fixture-identity' } : fixture.apps);
    },
  });
  if (fixture.noCache || fixture.wrongIdentity || fixture.expired) {
    assert.equal(output.ok, false); assert.equal(requests.length, fixture.noCache ? 0 : 1);
  } else {
    assert.equal(output.ok, true); assert.equal(requests.length, 2);
    assert.equal(output.exactCount, fixture.exact); assert.equal(output.prefixCount, fixture.prefix);
    assert.equal(JSON.stringify(output).includes('must-not-print'), false);
    assert.equal(output.cacheAppMatchesSelected, fixture.exact === 1);
  }
  checks++;
}
assert(runnerSource.indexOf("if (process.env.YY_APPS_PROBE === '1') {") < runnerSource.indexOf('const nrun = await nodeMain(t0)')); checks++;
console.log(`yy-session-selftest: ${checks}/${checks} PASS (offline, no browser or business requests)`);
