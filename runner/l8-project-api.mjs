import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { buildMaterialEntry } from './cl-submit-api.mjs';
import { carouselLookup } from './cl-carousel.mjs';
import { materialSearchBody } from './cl-material-query.mjs';

const host='cli1.mobgi.com';
export async function openProjectApi(snapshot,login,request=fetch) {
  const user=JSON.parse(snapshot.local.login_user || '{}');
  if (snapshot.origin!=='https://cl.mobgi.com' || !login || !user.user_id ||
      user.email?.trim().toLowerCase()!==login.trim().toLowerCase()) throw Error('创量快照账户不符，请重新测试登录');
  async function post(route,body) {
    const cookie=snapshot.cookies.filter(c=>{
      const domain=c.domain.replace(/^\./,'');
      return (host===domain || (c.domain.startsWith('.') && host.endsWith('.'+domain))) &&
        (route===c.path || route.startsWith(c.path.endsWith('/')?c.path:c.path+'/')) &&
        (!(c.expires>0) || c.expires>Date.now()/1000);
    }).sort((a,b)=>b.path.length-a.path.length).map(c=>c.name+'='+c.value).join('; ');
    const now=new Date();
    const timestamp=[now.getFullYear(),now.getMonth()+1,now.getDate(),now.getHours(),now.getMinutes(),now.getSeconds()].map(v=>String(v).padStart(2,'0')).join('');
    const headers={'Content-Type':'application/json','client-user':String(user.user_id),'main-user-id':String(user.main_user_id || ''),
      'ff-request-id':timestamp+randomUUID().replaceAll('-','')+'ff',Origin:snapshot.origin,Referer:snapshot.origin+'/',Cookie:cookie};
    if (snapshot.local.qf_token) headers['Qf-Access-Token']=snapshot.local.qf_token;
    const response=await request('https://'+host+route,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw Error('创量接口 HTTP '+response.status);
    const result=JSON.parse(await response.text(),(_key,value,context)=>
      Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value);
    if (!Number.isInteger(result?.code)) throw Error('创量接口缺业务回执');
    if (result.code!==0) throw Object.assign(Error(String(result.message || result.msg || '创量未受理')+'（'+result.code+'）'),{rejected:true});
    return result.data;
  }
  await post('/User/AdminUser/getMainUserInfo',{});
  const query=body=>post('/Toutiao/OcProjectPanel/getList',body);
  const pickLite = r => ({
  material_id: r.material_id, material_name: r.material_name, material_type: r.material_type,
  video_duration: r.video_duration, width: r.width, height: r.height,
  create_time: r.create_time, file_md5: r.file_md5, audit_status: r.audit_status,
});
  async function material(name,kind,mode='check',id) {
    if (kind==='carousel') return carouselLookup(async body=>({code:0,data:await post('/Toutiao/Carousel/list',body)}),name,
      {search:mode==='search',id:mode==='entry'?id:undefined});
    let selected=id;
    if (mode!=='entry') {
      const data=await post('/Material/Manage/lists',materialSearchBody(name));
      if (!Array.isArray(data?.list)) throw Error('创意云未返回素材列表');
      const total=data.page_info?.total_count;
      if (mode==='search') return {ok:true,mode,kw:name,day:'7',total:total??data.list.length,candidates:data.list.map(pickLite)};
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
