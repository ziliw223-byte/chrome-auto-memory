import { connectSessionPage } from './browser-session-state.mjs';

export function oceanLibraryDetailUrl(ebpid, libId) {
  const url = new URL(`https://business.oceanengine.com/ebp/asset/dpa/platform/library/${libId}/detail`);
  url.searchParams.set('ebpid', String(ebpid));
  if (String(ebpid) === '1873411627085831' && String(libId) === '5095900057798441') {
    url.searchParams.set('uuid', '8c2aca68-b243-4894-8c6e-b57f4b5a4ec4');
  }
  return url.href;
}

function oceanLibraryOrg(value, libId) {
  if (!/^\d+$/.test(String(libId))) return '';
  try {
    const url = new URL(value);
    const ids = url.searchParams.getAll('ebpid');
    return url.origin === 'https://business.oceanengine.com' && !url.username && !url.password &&
      url.pathname === `/ebp/asset/dpa/platform/library/${libId}/detail` &&
      ids.length === 1 && /^\d+$/.test(ids[0]) ? ids[0] : '';
  } catch { return ''; }
}

export function isOceanLibraryDetail(value, ebpid, libId) {
  return /^\d+$/.test(String(ebpid)) && oceanLibraryOrg(value, libId) === String(ebpid);
}

export function selectedOceanLibraryOrg(pages, libId, { allowMissing = false } = {}) {
  if (!Array.isArray(pages)) throw Error('无法读取工作台巨量窗口的标签页');
  const orgs = new Set(pages.filter(page => page?.type === 'page').map(page => oceanLibraryOrg(page.url, libId)).filter(Boolean));
  if (!orgs.size && !allowMissing) throw Error(`请在工作台巨量窗口打开商品库 ${libId} 的详情页`);
  if (orgs.size > 1) throw Error(`商品库 ${libId} 同时打开在多个组织下，请只保留要使用的组织页面`);
  return orgs.values().next().value || '';
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function prepareOceanLibrary(ctx, libId, { expectedOrg = '', sleep = wait } = {}) {
  if (!/^\d+$/.test(String(libId))) throw Error('商品库 ID 无效');
  const orgs = await readOceanOrganizations(ctx);
  if (!orgs.length) throw Error('当前巨量账号未返回可访问的组织');
  let org = expectedOrg || selectedOceanLibraryOrg(ctx.pages, libId, { allowMissing:true });
  if (org && !orgs.includes(org)) throw Error('当前巨量账号无权访问该商品库所在组织');
  if (!org && orgs.length === 1) org = orgs[0];
  if (!org) {
    const matches = [];
    for (const candidate of orgs) {
      const nav = await ctx.send('Page.navigate', {url:`https://business.oceanengine.com/ebp/asset/dpa/platform/list?ebpid=${candidate}`});
      if (nav?.errorText) throw Error('巨量商品库列表打开失败');
      for (let attempt=0; attempt<12; attempt++) {
        const page = await ctx.ev(`({url:location.href,rows:[...document.querySelectorAll('tbody tr')].map(row=>row.innerText)})`).catch(()=>null);
        const url = page?.url ? new URL(page.url) : null;
        if (url?.origin === 'https://business.oceanengine.com' && url.pathname === '/ebp/asset/dpa/platform/list' &&
            url.searchParams.get('ebpid') === candidate && page.rows?.some(row => new RegExp('ID[:：]\\s*' + libId + '(?![0-9])').test(row))) {
          matches.push(candidate);
          break;
        }
        await sleep(500);
      }
    }
    if (matches.length !== 1) throw Error(matches.length ? '目标商品库出现在多个巨量组织中，无法唯一确认' : '当前巨量账号的组织中未找到目标商品库');
    [org] = matches;
  }
  if (!isOceanLibraryDetail(await ctx.ev('location.href').catch(()=>''), org, libId)) {
    const nav = await ctx.send('Page.navigate', {url:oceanLibraryDetailUrl(org, libId)});
    if (nav?.errorText) throw Error('巨量商品库详情页打开失败');
    for (let attempt=0; attempt<16; attempt++) {
      if (isOceanLibraryDetail(await ctx.ev('location.href').catch(()=>''), org, libId)) return org;
      await sleep(500);
    }
    throw Error(`未能自动打开巨量商品库详情页（组织 ${org}，库 ${libId}）`);
  }
  return org;
}

export async function openOceanLibraryForSession(port, libId, options) {
  const ctx = await connectSessionPage(port, {host:'business.oceanengine.com'});
  try { return await prepareOceanLibraryWithRefresh(ctx, libId, options); }
  finally { ctx.close(); }
}

export async function prepareOceanLibraryWithRefresh(ctx, libId, { onRefresh, sleep = wait, ...options } = {}) {
  try { return await prepareOceanLibrary(ctx, libId, { ...options, sleep }); }
  catch (error) {
    if (!/^session-command-(?:failed|timeout):Runtime\.evaluate$/.test(error?.message || '') &&
        !/^巨量商品库(?:列表|详情页)打开失败$/.test(error?.message || '')) throw error;
    onRefresh?.();
    await ctx.send('Page.reload', { ignoreCache: true });
    for (let attempt = 0; attempt < 12; attempt++) {
      await sleep(500);
      const ready = await ctx.ev("location.origin === 'https://business.oceanengine.com' && document.readyState !== 'loading'").catch(() => false);
      if (ready) return prepareOceanLibrary(ctx, libId, { ...options, sleep });
    }
    throw Error('巨量页面刷新后仍未就绪');
  }
}

export async function assertOceanDetailScope(ctx, { ebpid, libId }) {
  const current = await ctx.ev('location.href');
  if (!isOceanLibraryDetail(current, ebpid, libId)) throw Error(`巨量商品库详情页未就绪或已切换（组织 ${ebpid}，库 ${libId}）`);
  await assertOceanOrganization(ctx, String(ebpid));
}

async function readOceanOrganizations(ctx) {
  const roots = await ctx.ev(`(async()=>{const r=await fetch('/api/ebp/ebp_info/get_root_ebp',{credentials:'include'});if(!r.ok)return null;const j=await r.json();return j&&Array.isArray(j.data)?j.data.map(x=>String(x.rootId||'')):null;})()`);
  return Array.isArray(roots) ? [...new Set(roots.filter(id => /^\d+$/.test(id)))] : [];
}

async function assertOceanOrganization(ctx, org) {
  if (!(await readOceanOrganizations(ctx)).includes(org)) throw new Error('ocean-organization-not-owned');
}

// Shared read-only ownership gate. It runs before product upload/save and never chooses another org.
export async function assertOceanScope(ctx, { ebpid, libId, sleep = ms => new Promise(r => setTimeout(r, ms)), rounds = 12 } = {}) {
  const org = String(ebpid || ''), library = String(libId || '');
  if (!/^\d+$/.test(org) || !/^\d+$/.test(library)) throw new Error('ocean-scope-arguments-invalid');
  await assertOceanOrganization(ctx, org);
  const nav = await ctx.send('Page.navigate', { url: `https://business.oceanengine.com/ebp/asset/dpa/platform/list?ebpid=${org}` });
  if (nav?.errorText) throw new Error('ocean-library-navigation-failed');
  for (let n = 0; n < rounds; n++) {
    const page = await ctx.ev(`({ebpid:new URL(location.href).searchParams.get('ebpid'),rows:[...document.querySelectorAll('tbody tr')].map(r=>r.innerText)})`);
    if (page?.ebpid && page.ebpid !== org) throw new Error('ocean-library-organization-mismatch');
    if (page?.ebpid === org && Array.isArray(page.rows) && page.rows.some(row => new RegExp('ID[:：]\\s*' + library + '(?![0-9])').test(String(row)))) return { ok: true, ebpid: org, libId: library };
    await sleep(500);
  }
  throw new Error('ocean-library-not-owned-or-not-visible');
}
