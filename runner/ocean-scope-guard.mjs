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

export function selectedOceanLibraryOrg(pages, libId) {
  if (!Array.isArray(pages)) throw Error('无法读取工作台巨量窗口的标签页');
  const orgs = new Set(pages.filter(page => page?.type === 'page').map(page => oceanLibraryOrg(page.url, libId)).filter(Boolean));
  if (!orgs.size) throw Error(`请在工作台巨量窗口打开商品库 ${libId} 的详情页`);
  if (orgs.size > 1) throw Error(`商品库 ${libId} 同时打开在多个组织下，请只保留要使用的组织页面`);
  return orgs.values().next().value;
}

export async function readOceanLibraryOrg(port, libId) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {signal:AbortSignal.timeout(2500)});
  if (!response.ok) throw Error('无法读取工作台巨量窗口的标签页');
  return selectedOceanLibraryOrg(await response.json(), libId);
}

export async function assertOceanDetailScope(ctx, { ebpid, libId }) {
  const current = await ctx.ev('location.href');
  if (!isOceanLibraryDetail(current, ebpid, libId)) throw Error(`请在工作台的巨量窗口打开商品库详情页（组织 ${ebpid}，库 ${libId}）`);
  await assertOceanOrganization(ctx, String(ebpid));
}

async function assertOceanOrganization(ctx, org) {
  const roots = await ctx.ev(`(async()=>{const r=await fetch('/api/ebp/ebp_info/get_root_ebp',{credentials:'include'});if(!r.ok)return null;const j=await r.json();return j&&Array.isArray(j.data)?j.data.map(x=>String(x.rootId||'')):null;})()`);
  if (!Array.isArray(roots) || !roots.includes(org)) throw new Error('ocean-organization-not-owned');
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
