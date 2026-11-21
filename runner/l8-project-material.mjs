import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ncBook } from './nc.mjs';
import { materialBookTitle } from './panel/l8-material-title.mjs';

// Historical manual L4 rows can contain a shortened catalogue title. Use an alias only
// when all selected assets independently identify the same full title and the B segment agrees.
export function receiptBook(row) {
  if (row.l8Follow?.platform===row.platform && row.l8Follow?.book) return row.l8Follow.book;
  const titles=new Set((row.matNames || []).map(materialBookTitle));
  const [title]=titles;
  if (titles.size===1 && row.book && title?.startsWith(row.book) && row.nc?.includes('-B'+ncBook(title)+'-P')) return title;
  return row.book;
}


const appendable = ['PROJECT_STATUS_ENABLE','PROJECT_STATUS_DISABLE'];
const projectFields = ['project_id','project_name','status_first','advertiser_id','product_id','product_name',
  'delivery_medium','landing_type','instance_id','micro_app_name','package_name','app_name'];

function requiredId(value, label) {
  if ((typeof value === 'number' && !Number.isSafeInteger(value)) || !/^[1-9]\d*$/.test(String(value))) {
    throw Error(label+' ID 缺失或失真');
  }
  return String(value);
}

export async function findFollowProjects(query, {book, platformName, advertisers, codes = [], day}) {
  const keyword = ncBook(book);
  const allowed = new Set(advertisers.map(id => requiredId(id,'媒体账户')));
  if (!keyword || !allowed.size) throw Error('缺书名或本档媒体账户池');
  const seen = new Set(), projects = [];
  const conditions = {search_field:'project_name',search_keyword:keyword,status_first:appendable,advertiser_ids:[...allowed]};
  let total;
  for (let page=1; page<=500; page++) {
    const data = await query({page,page_size:100,data_type:'list',start_date:day,end_date:day,
      sort_field:'stat_cost',sort_direction:'desc',conditions:JSON.stringify(conditions),select_kpi_fields:projectFields});
    if (!Array.isArray(data?.list)) throw Error('智擎项目列表未完整返回');
    const count = data.page_info?.total_count ?? data.total_count ?? data.total;
    if (count != null) {
      if (!Number.isSafeInteger(Number(count)) || Number(count)<0 || (total!=null && total!==Number(count))) throw Error('智擎项目总数变化，请核对');
      total=Number(count);
    }
    for (const row of data.list) {
      const id = requiredId(row.project_id,'项目');
      if (seen.has(id)) throw Error('智擎项目分页重复');
      seen.add(id);
      if (!allowed.has(requiredId(row.advertiser_id,'媒体账户')) || !appendable.includes(row.status_first)) continue;
      const name=String(row.project_name || '');
      const marker='-B'+keyword+'-P'+platformName+'-';
      const provenByReceipt=codes.some(code=>name.includes(code));
      const fullMarker='-B'+book+'-P'+platformName+'-';
      if (!name.includes(marker) && !name.includes(fullMarker) && !provenByReceipt) continue;
      if (keyword!==book && !name.includes(fullMarker) && !provenByReceipt && row.product_name!==book) {
        throw Error('项目仅命中截断书名，缺同书投放回执或商品全名');
      }
      projects.push({...row,project_id:id});
    }
    if (seen.size===total || data.list.length<100) {
      if (total!=null && seen.size!==total) throw Error('智擎项目分页数量不符');
      return projects;
    }
  }
  throw Error('智擎项目分页未结束');
}

function projectGroup(row) {
  const medium=row.delivery_medium || '';
  if (row.product_id && row.product_id !== '0') return ['product',requiredId(row.product_id,'商品'),row.product_name||String(row.product_id)];
  if ((medium==='QUICK_APP' || row.landing_type==='QUICK_APP') && row.package_name) return ['quick_app',row.package_name,'快应用：'+row.package_name];
  if (medium==='APP' && row.package_name) return ['app',row.package_name,row.app_name ? row.app_name+'（'+row.package_name+'）' : row.package_name];
  if (['BYTE_APP','BYTE_GAME','WECHAT_APP','WECHAT_GAME'].includes(medium) && row.instance_id) return ['micro',row.instance_id,row.micro_app_name||row.instance_id];
  return ['other','other','其他项目'];
}

// An advertiser may be present in two selected tiers. Platform project IDs are shared.
export function remainingProjects(projects, entries, org, history) {
  const keys = entries.map(m=>m.material_type+'|'+requiredId(m.material_id,'素材'));
  const used = new Map();
  for (const row of history) {
    if (row.org!==String(org) || !['accepted','review'].includes(row.status)) continue;
    for (const id of row.projectIds || []) {
      if (!used.has(id)) used.set(id,new Set());
      for (const key of row.assetKeys || []) used.get(id).add(key);
    }
  }
  return projects.filter(row=>{
    const count = keys.filter(key=>used.get(row.project_id)?.has(key)).length;
    if (count && count<keys.length) throw Error('跨档项目已有部分素材记录，请核对后追加剩余素材');
    return !count;
  });
}

export function appendPayload(projects, entries, org) {
  const groups=new Map(), videos=[], carousels=[];
  if (!entries.length || !projects.length) throw Error('追加清单为空');
  for (const m of entries) {
    const id=requiredId(m.material_id,'素材');
    if (m.material_type==='carousel') carousels.push({material_id:id,carousel_source:'LOCAL',material_name:m.material_name,poster_url:m.poster_url||''});
    else if (m.material_type==='video' && m.file_uri && m.file_md5) videos.push({material_source:'local',material_id:id,material_name:m.material_name,
      file_md5:m.file_md5,file_name:m.file_name||m.material_name,poster_url:m.poster_url||'',file_uri:m.file_uri,width:Number(m.width)||0,height:Number(m.height)||0});
    else throw Error('追加素材类型或视频文件信息不完整');
  }
  for (const row of projects) {
    const [type,id,name]=projectGroup(row), medium=row.delivery_medium||'';
    const key=JSON.stringify([type,id,medium]);
    if (!groups.has(key)) groups.set(key,{group_type:type,group_id:id,group_name:name,delivery_medium:medium,guide_video:'OFF',
      project_ids:[],video_materials:videos,image_materials:[],carousel_materials:carousels});
    groups.get(key).project_ids.push(requiredId(row.project_id,'项目'));
  }
  return {groups:[...groups.values()],upload_target:'ebp',ebp_advertiser_id:requiredId(org,'L4 组织账户')};
}

export function followedWithAppends(followed, receipts, accounts) {
  const byBook=new Map(followed.map(row=>[row.book,new Set(row.names)]));
  const appendedPlatforms=new Map();
  for (const row of receipts) {
    if (row.status!=='accepted' || !accounts.includes(row.account)) continue;
    if (!byBook.has(row.book)) byBook.set(row.book,new Set());
    if (!appendedPlatforms.has(row.book)) appendedPlatforms.set(row.book,new Set());
    appendedPlatforms.get(row.book).add(row.platform);
    for (const name of row.names) byBook.get(row.book).add(name);
  }
  return [...byBook].map(([book,names])=>({book,names:[...names],appendedPlatforms:[...(appendedPlatforms.get(book) || [])]}));
}

export function appendJournal(dir) {
  const rows=()=>fs.existsSync(dir) ? fs.readdirSync(dir).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'))) : [];
  function save(row) {
    if (!/^[a-f0-9-]{36}$/.test(row.runId)) throw Error('追加记录缺运行标识');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const tmp=path.join(dir,randomUUID()+'.tmp');
    fs.writeFileSync(tmp,JSON.stringify(row),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,path.join(dir,row.runId+'.json'));
  }
  return {rows,save};
}

export async function submitAppend(submit, journal, record, payload, beforeSend) {
  const projectCount=payload.groups.reduce((sum,g)=>sum+g.project_ids.length,0);
  const pending={...record,projectIds:payload.groups.flatMap(g=>g.project_ids),status:'review',reason:'补素材提交结果待核对',at:Date.now()};
  journal.save(pending);
  beforeSend();
  try {
    const data=await submit(payload);
    const result={...pending,status:'accepted',reason:'补素材已受理 · '+projectCount+' 个项目',at:Date.now(),taskId:String(data?.task_id||'')};
    journal.save(result);
    return result;
  } catch (error) {
    if (!error.rejected) return pending;
    const failed={...pending,status:'failed',reason:error.message};
    journal.save(failed);
    return failed;
  }
}
