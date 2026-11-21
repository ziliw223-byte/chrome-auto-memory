import { materialNameMatches } from './cl-carousel.mjs';
import { randomUUID } from 'node:crypto';
import { appendPayload, submitAppend } from './l8-project-material.mjs';
import fs from 'node:fs';
import { connectSessionPage } from './browser-session-state.mjs';

const origin = 'https://ad.oceanengine.com';
const materialTemplate = JSON.parse(fs.readFileSync(new URL('./assets/s7-listbody.json',import.meta.url)));
const pageSize = 100;

async function pages(read, visit) {
  for (let offset=0; offset<50000; offset+=pageSize) {
    const data = await read(offset);
    if (!Array.isArray(data?.rows) || data.rows.length>pageSize) throw Error('巨量广告清单未完整返回');
    const complete = visit(data.rows);
    if (complete === true || data.rows.length<pageSize) return;
  }
  throw Error('巨量广告分页未结束');
}

export async function readAdAssets(post, projects, entries) {
  const byId = new Map(projects.map(row=>[row.project_id,row]));
  const promotions = new Map(), present = new Map();
  const endTime = Date.now(), startTime = endTime-30*86400000;
  await pages(offset=>post('/ad/api/agw/promotion/std/projects/list',{
    parameter:{cascadeMetrics:['project_id','promotion_id','project_name'],startTime,endTime,fields:[],
      limit:pageSize,offset,orderType:1,orderField:'create_time',oneCampaignMode:1,needProjectBasicStats:false,needTransToLocal:true},
    filter:{stdProject:{campaignType:[1],ocProjectStatusFirst:[-1]}}},
  ),rows=>{
    for (const row of rows) {
      const id=String(row.project_id);
      if (!byId.has(id)) continue;
      const promotion=String(row.promotion_id);
      if (byId.get(id).project_name!==row.project_name || !/^[1-9]\d*$/.test(promotion)) throw Error('巨量与创量项目身份不符');
      if (!promotions.has(id)) promotions.set(id,new Set());
      promotions.get(id).add(promotion);
    }
  });
  for (const id of byId.keys()) {
    if (!promotions.has(id)) throw Error('巨量未查到对应项目的广告，无法核对素材');
    const names=new Set();
    for (const promotion of promotions.get(id)) {
      const info=await post('/superior/api/v2/std/project/detail',{ProjectId:id,PromotionId:promotion,NeedMaster:true,NeedIsDel:true,
        MaterialOptions:{Limit:800,LastIndex:0,Need:{NeedMaster:true},Filter:{AutoMaterialSources:[0]}}});
      if (!info || typeof info!=='object' || Array.isArray(info)) throw Error('巨量项目详情缺失');
      for (const type of new Set(entries.map(m=>m.material_type==='carousel'?15:3))) {
        const wanted=entries.filter(m=>(m.material_type==='carousel'?15:3)===type);
        const foundAll=()=>wanted.every(m=>names.has(m.material_name));
        if (foundAll()) continue;
        const body=structuredClone(materialTemplate);
        Object.assign(body.parameter,{startTime,endTime,limit:pageSize});
        Object.assign(body.filter,{projectInfo:info,stdProject:{projectIds:[id]},promotion:{promotionIds:[promotion]}});
        body.filter.materialFilter.type=type;
        await pages(offset=>{
          body.parameter.offset=offset;
          return post('/ad/api/std/promotion/materials/list',body);
        },rows=>{
          for (const row of rows) {
            if (typeof row.material_name!=='string' || !row.material_name.trim() || row.material_name==='--') throw Error('广告返回未命名素材，无法确认是否重复');
            for (const m of wanted) {
              if (materialNameMatches(m,row.material_name)) names.add(m.material_name);
            }
          }
          return foundAll();
        });
      }
      if (entries.every(m=>names.has(m.material_name))) break;
    }
    present.set(id,names);
  }
  return present;
}

export async function appendMissingAds({projects,entries,present,org,history,journal,record,submit,stage}) {
  const groups=new Map();
  for (const project of projects) {
    const id=project.project_id, names=present.get(id);
    if (!names) throw Error('广告素材清单缺项目');
    const missing=entries.filter(m=>!names.has(m.material_name));
    if (!missing.length) continue;
    const keys=missing.map(m=>m.material_type+'|'+m.material_id);
    if (history.some(row=>row.status==='review' && row.org===String(org) && row.projectIds?.includes(id) &&
        row.assetKeys?.some(key=>keys.includes(key)))) {
      return {status:'skipped',reason:'广告缺少素材，但该项目上次追加的结果仍待核对'};
    }
    const key=JSON.stringify(keys);
    if (!groups.has(key)) groups.set(key,{assets:missing,keys,projects:[]});
    groups.get(key).projects.push(project);
  }
  if (!groups.size) return {status:'accepted',stage:'ad-verified',reason:'已跟投，本档广告已包含所选素材'};
  // Each native confirmation applies the same assets to every selected project.
  const root={...record,org:String(org),names:entries.map(m=>m.material_name),at:Date.now()};
  const pending={...root,status:'review',reason:'补素材分组提交结果待核对'};
  const batches=[...groups.values()].map(group=>({...group,payload:appendPayload(group.projects,group.assets,org)}));
  journal.save(pending);
  stage();
  let count=0;
  for (const {assets,keys,projects:rows,payload} of batches) {
    const child={...root,runId:randomUUID(),parentRunId:record.runId,names:assets.map(m=>m.material_name),assetKeys:keys};
    const result=await submitAppend(body=>submit(body,assets),journal,child,payload,()=>{});
    if (result.status!=='accepted') {
      const stop={...pending,status:count?'review':result.status,reason:(count?count+' 个项目已受理，':'')+result.reason};
      journal.save(stop);
      return stop;
    }
    count+=rows.length;
  }
  const result={...root,status:'accepted',reason:'补素材已受理 · '+count+' 个项目'};
  journal.save(result);
  return result;
}

export async function inspectFollowAds(port,projects,entries) {
  const base='http://127.0.0.1:'+Number(port), result=new Map();
  for (const advertiser of new Set(projects.map(p=>String(p.advertiser_id)))) {
    const url=origin+'/ad/web/std/manage?aadvid='+advertiser;
    const tab=await (await fetch(base+'/json/new?'+encodeURIComponent(url),{method:'PUT',signal:AbortSignal.timeout(10000)})).json();
    if (!tab.id) throw Error('巨量核对标签创建失败');
    let ctx;
    try {
      ctx=await connectSessionPage(port,{targetId:tab.id,timeoutMs:30000});
      let ready=false;
      const deadline=Date.now()+25000;
      while (Date.now()<deadline && !ready) {
        ready=await ctx.ev(`location.origin===${JSON.stringify(origin)} &&
          new URL(location.href).searchParams.get('aadvid')===${JSON.stringify(advertiser)} &&
          /ID[：:]\\s*${advertiser}(?!\\d)/.test((document.body?.innerText||'').slice(0,1200))`).catch(()=>false);
        if (!ready) await new Promise(resolve=>setTimeout(resolve,200));
      }
      if (!ready) throw Error('巨量广告账户页身份未确认');
      async function post(route,body) {
        const raw=await ctx.ev(`(async()=>{if(location.origin!==${JSON.stringify(origin)})return null;
          const csrf=(document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/)||[])[1]||'';
          const r=await fetch(${JSON.stringify(route+'?aadvid='+advertiser)},{method:'POST',credentials:'include',
            headers:{'Content-Type':'application/json;charset=UTF-8','X-CSRFToken':csrf},body:${JSON.stringify(JSON.stringify(body))}});
          return r.ok ? r.text() : null})()`);
        const response=JSON.parse(raw,(_key,value,context)=>
          Number.isInteger(value) && !Number.isSafeInteger(value) ? context.source : value);
        if (response?.code!==0) throw Error('巨量广告素材读取失败');
        return response.data;
      }
      const matches=await readAdAssets(post,projects.filter(p=>String(p.advertiser_id)===advertiser),entries);
      for (const [id,names] of matches) result.set(id,names);
    } finally {
      ctx?.close();
      await fetch(base+'/json/close/'+encodeURIComponent(tab.id),{signal:AbortSignal.timeout(5000)}).catch(()=>{});
    }
  }
  return result;
}
