import { openClHttp } from './cl-http.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { buildMaterialEntry } from './cl-submit-api.mjs';
import { searchLocalGroups, carouselLookup } from './cl-carousel.mjs';
import { materialSearchBody, searchBookMaterials } from './cl-material-query.mjs';

export async function listMaterialOrganizations(post, keyword = '') {
  const organizations = new Map();
  const seenPages = new Set();
  const pageSize = 50;
  let received = 0;
  for (let page = 1; ; page++) {
    const data = await post('/Toutiao/Advertiser/getEbpList', {keyword,page,page_size:pageSize});
    if (!Array.isArray(data?.list)) throw Error('创量未返回素材组织列表');
    const pageKey = JSON.stringify(data.list.map(row => String(row.advertiser_id ?? '')));
    if (seenPages.has(pageKey)) throw Error('创量素材组织分页未推进，请重新加载');
    seenPages.add(pageKey);
    for (const row of data.list) {
      const id = String(row.advertiser_id ?? '');
      if (!/^\d+$/.test(id) || ['PLATFORM_ROLE_ENTERPRISE_BP_OPERATOR', 'PLATFORM_ROLE_ENTERPRISE_BP_CUSTOM'].includes(row.account_role) || row.disabled) continue;
      organizations.set(id, {id,name:String(row.advertiser_nick || row.advertiser_name || row.name || id)});
    }
    received += data.list.length;
    const total = data.page_info?.total_count;
    if (!data.list.length || (Number.isFinite(Number(total)) && total != null ? received >= Number(total) : data.list.length < pageSize)) break;
  }
  return [...organizations.values()];
}

// Each caller provides a freshly validated snapshot. Only the same batch and
// credential generation can share the remote identity check, including in flight.
export function createMaterialBatchSession(open = openProjectApi) {
  const sessions = new Map();
  return (bid, batchId, {key,snapshot,login}) => {
    const scope = JSON.stringify([snapshot.servedAccount,bid]);
    const identity = JSON.stringify([batchId,key,snapshot.sessionVersion,snapshot.identity,snapshot.authFingerprint,snapshot.createdAt]);
    let session = sessions.get(scope);
    if (session?.identity !== identity) {
      clearTimeout(session?.timer);
      session = {identity, api:open(snapshot,login)};
      sessions.set(scope,session);
      session.timer = setTimeout(() => sessions.delete(scope),60000).unref();
    } else session.timer.refresh();
    return session.api;
  };
}

export function isMaterialLoginExpired(error) {
  return error?.clHttpStatus === 401 || [-10001, -10002].includes(error?.clBusinessCode);
}

export function createMaterialBatchRecovery() {
  const batches = new Map(), active = new Map(), accountQueues = new Map();
  return (account, key, batchId, renew) => {
    const batchKey = JSON.stringify([key, batchId]);
    const previous = batches.get(batchKey);
    if (previous) {
      previous.timer?.refresh();
      return previous.promise;
    }
    let promise = active.get(key);
    if (!promise) {
      const tail = accountQueues.get(account);
      promise = (tail ?? Promise.resolve()).then(renew);
      const settled = promise.then(() => {}, () => {});
      active.set(key, promise);
      accountQueues.set(account, settled);
      settled.then(() => {
        if (active.get(key) === promise) active.delete(key);
        if (accountQueues.get(account) === settled) accountQueues.delete(account);
      });
    }
    const attempt = {promise};
    batches.set(batchKey, attempt);
    const expire = () => { attempt.timer = setTimeout(() => batches.delete(batchKey), 30 * 60 * 1000).unref(); };
    promise.then(expire, expire);
    return promise;
  };
}

export async function openProjectApi(snapshot,login,request=fetch) {
  const {post}=await openClHttp(snapshot,login,request);
  const query=body=>post('/Toutiao/OcProjectPanel/getList',body);
  const pickLite = r => ({
  material_id: r.material_id, material_name: r.material_name, material_type: r.material_type,
  video_duration: r.video_duration, width: r.width, height: r.height,
  create_time: r.create_time, file_md5: r.file_md5, audit_status: r.audit_status,
});
  async function material(name,kind,mode='check',id,allPages=false) {
    if (allPages && (mode==='search' || mode==='group')) return searchBookMaterials(post,kind,mode,name,id);
    if (mode==='group') return searchLocalGroups(async body=>({code:0,data:await post('/Toutiao/Carousel/list',body)}),name,id);
    if (kind==='carousel') return carouselLookup(async body=>({code:0,data:await post('/Toutiao/Carousel/list',body)}),name,
      {search:mode==='search',id:mode==='entry'?id:undefined,follow:mode==='follow'?id:undefined});
    let selected=id;
    if (mode!=='entry') {
      const data=await post('/Material/Manage/lists',materialSearchBody(name));
      if (!Array.isArray(data?.list)) throw Error('创意云未返回素材列表');
      const total=data.page_info?.total_count;
      if (mode==='search') return {ok:true,mode,kw:name,day:null,total:total??data.list.length,candidates:data.list.map(pickLite)};
      const hit=data.list.find(row=>row.material_name===name);
      if (!hit) return {ok:true,mode,name,found:false,near:data.list.slice(0,5).map(pickLite),
        exactLookupComplete:total==null?data.list.length<100:Number(total)<=data.list.length};
      selected=hit.material_id;
    }
    const detail=await post('/Material/Manage/detail',{material_id:selected});
    const row=detail?.material_id?detail:detail?.list?.[0];
    const identity=mode==='entry'?{material_id:Number.isSafeInteger(Number(id))?Number(id):id}:{name};
    if (!row && mode==='entry') return {ok:true,mode,...identity,found:false};
    if (!row || String(row.material_id)!==String(selected) || (mode==='check' && row.material_name!==name)) throw Error('创意云素材详情不符');
    return {ok:true,mode,...identity,found:true,row:pickLite(row),entry:buildMaterialEntry(row)};
  }
  // Verify the selected identities with the same book filter in bulk, including deleted rows on readback.
  async function statuses(rows,body) {
    const expected=new Map(rows.map(row=>[row.project_id,row])), found=new Map();
    const conditions={...JSON.parse(body.conditions),status_first:[]};
    for (let page=1;page<=500;page++) {
      const data=await query({...body,page,conditions:JSON.stringify(conditions)});
      if (!Array.isArray(data?.list)) throw Error('项目状态列表不完整');
      for (const row of data.list) {
        const id=String(row.project_id), prior=expected.get(id);
        if (!prior) continue;
        if (found.has(id) || row.project_name!==prior.project_name || String(row.advertiser_id)!==String(prior.advertiser_id)) throw Error('项目身份已变化');
        found.set(id,row.status_first);
      }
      if (found.size===expected.size || data.list.length<body.page_size) return found;
    }
    throw Error('项目状态分页未结束');
  }
  let filter;
  return {material,query:body=>{filter=body;return query(body);},
    strategy:id=>post('/Toutiao/OcBatch/strategyDetail',{id}),
    async removeDisabled(rows) {
      try {
        const current=await statuses(rows,filter);
        if (!rows.every(row=>current.get(row.project_id)==='PROJECT_STATUS_DISABLE')) throw Error('项目未处于未启用状态');
      } catch (error) {error.rejected=true;throw error;}
      const result=await post('/Toutiao/OcProjectPanel/delete',{project_ids:rows.map(row=>row.project_id)});
      if (!result?.batch_id) throw Error('项目删除缺任务回执');
      const deadline=Date.now()+45000;
      do {
        const current=await statuses(rows,filter).catch(()=>null);
        if (rows.every(row=>current?.get(row.project_id)==='PROJECT_STATUS_DELETE')) return;
        await delay(1000);
      } while (Date.now()<deadline);
      throw Error('已请求批量删除，项目删除结果待核对');
    },
    async submit(payload,rows) {
      try {
        const current=await statuses(rows,filter);
        if (!rows.every(row=>current.get(row.project_id)==='PROJECT_STATUS_ENABLE')) throw Error('项目启用状态已变化');
      } catch (error) {error.rejected=true;throw error;}
      const data=await post('/Toutiao/OcProjectMaterial/submit',payload);
      if (data?.code!=null && data.code!==0) throw Object.assign(Error(String(data.message || '创量未受理追加')),{rejected:true});
      return data;
    }};
}
