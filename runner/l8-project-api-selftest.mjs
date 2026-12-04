import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import {openProjectApi} from './l8-project-api.mjs';
import {appendPayload,findFollowProjects} from './l8-project-material.mjs';

const snapshot={origin:'https://cl.mobgi.com',local:{login_user:JSON.stringify({user_id:'2',email:'fixture'})},
  cookies:[{domain:'.mobgi.com',path:'/',name:'session',value:'test'},{domain:'cl.mobgi.com',path:'/',name:'private',value:'excluded'}]};
const row={project_id:'9007199254740993',project_name:'【T测试-B书-P宜阅-X】',advertiser_id:'3',status_first:'PROJECT_STATUS_ENABLE'};
const selection={book:'书',platformName:'宜阅',advertisers:['3'],day:'2026-11-21'};
function transport(handle) {
  return async (url,options)=>{
    assert.equal(new URL(url).origin,'https://cli1.mobgi.com');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Cookie,'session=test');
    assert.match(options.headers['ff-request-id'],/^\d{14}[a-f0-9]{32}ff$/);
    const route=new URL(url).pathname;
    const response=route.endsWith('/getMainUserInfo') ? {code:0,data:{}} : handle(route,JSON.parse(options.body));
    return new Response(JSON.stringify(response).replaceAll('"9007199254740993"','9007199254740993'));
  };
}

test('L8 authenticates once before material reads and L4 can reuse the resulting snapshot',async()=>{
  const panel=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
  const source=panel.slice(panel.indexOf('async function clSnapshotFor('),panel.indexOf('async function checkFollowMaterial('));
  const entry={acc:'A',sysCred:{cl:{account:'fixture',password:'test'}}};
  for(const initial of ['missing','expired','server-expired','network']){
    const records=new Map();
    const receipt={identity:'user',authFingerprint:'proof',plat:'创量',servedAccount:'A',sessionVersion:'current'};
    if(initial!=='missing')records.set('key',{...receipt,sessionVersion:initial==='expired'?'old':'current'});
    let stored={...snapshot,...receipt,platform:'创量'},logins=0,opens=0;
    const worker={port:1234,profile:'fixture',chromePid:2};
    async function open(value,login){
      opens++;
      const request=async(url,opts)=>{
        if(initial==='network')throw Error('network unavailable');
        if(initial==='server-expired' && !logins)return new Response(JSON.stringify({code:-10002}));
        return transport(()=>({code:0,data:{list:[]}}))(url,opts);
      };
      return openProjectApi(value,login,request);
    }
    const api=vm.runInNewContext(source+';({l8ProjectApi,clSnapshotFor})',{
      PROJECT_ROOT:'.',loginTestKey:()=>'key',LOGIN_TEST_SESSIONS:records,ACCOUNT_WORK:{getStore:()=>({})},
      getCurrentSessionVersion:()=>'current',sessionReusable:r=>r?.sessionVersion==='current',
      readBrowserSnapshot:()=>stored,writeBrowserSnapshot:(_r,_k,s)=>{stored=s;},refreshSessionReferences:()=>{},
      verifiedLoginTestSession:async()=>({ok:true}),openProjectApi:open,openClHttp:open,
      ACCOUNT_SESSIONS:{workerFor:async()=>worker,authenticate:async(_w,plat,cred)=>{
        assert.equal(plat,'创量');assert.equal(cred,entry.sysCred.cl);logins++;return {ok:true,receipt};
      },capture:async()=>snapshot}
    });
    if(initial==='network'){
      await assert.rejects(api.l8ProjectApi(entry),/network unavailable/);
      assert.equal(logins,0);continue;
    }
    const client=await api.l8ProjectApi(entry);
    assert.equal((await client.material('fixture','carousel','follow')).found,false);
    assert.equal((await api.clSnapshotFor(entry)).key,'key');
    assert.equal(logins,1);assert.equal(opens,initial==='server-expired'?3:2);
  }
});

test('bulk API append validates identity and forwards acceptance, rejection or lost reply once',async()=>{
  for (const outcome of ['accepted','rejected','unknown','disabled']) {
    let lists=0, submits=0;
    const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
      if (route.endsWith('/getList')) {
        lists++;
        const status=lists===2 && outcome==='disabled'?'PROJECT_STATUS_DISABLE':row.status_first;
        return {code:0,data:{list:[{...row,status_first:status}],page_info:{total_count:1}}};
      }
      assert.equal(route,'/Toutiao/OcProjectMaterial/submit');
      assert.deepEqual(body.groups[0].project_ids,[row.project_id]);
      submits++;
      if (outcome==='unknown') throw Error('连接中断');
      return outcome==='rejected'?{code:1,message:'素材已存在'}:{code:0,data:{task_id:'123'}};
    }));
    const projects=await findFollowProjects(api.query,selection);
    const payload=appendPayload(projects,[{material_type:'carousel',material_id:'42'}],'91');
    const send=()=>api.submit(payload,projects);
    if (outcome==='accepted') assert.equal((await send()).task_id,'123');
    else await assert.rejects(send,e=>outcome==='unknown'?e.rejected!==true:e.rejected===true);
    assert.equal(submits,outcome==='disabled'?0:1);
  }
});

test('an older exact-name video reaches the project append even when a newer derivative is listed first',async()=>{
  const original={material_id:13677877620,material_name:'fixture original',create_time:'2026-06-26 11:08:14',
    material_type:'video',file_md5:'fixture-original-md5',file_uri:'fixture/original.mp4'};
  const image={...original,material_id:77,material_type:'image'};
  const derivative={...original,material_id:15081932400,material_name:'fixture original-衍生',create_time:'2026-11-10 20:53:19'};
  const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
    if (route==='/Material/Manage/lists') {
      assert.equal(body.search_keyword,original.material_name);
      assert.equal(body.material_type,'video');
      return {code:0,data:{list:[image,derivative,original],page_info:{total_count:3}}};
    }
    if (route==='/Material/Manage/detail') {
      if (body.material_id===image.material_id) return {code:0,data:image};
      assert.equal(body.material_id,original.material_id);
      return {code:0,data:original};
    }
    if (route.endsWith('/getList')) return {code:0,data:{list:[row],total_count:1}};
    assert.equal(route,'/Toutiao/OcProjectMaterial/submit');
    const videos=body.groups[0].video_materials;
    assert.deepEqual(videos.map(v=>[v.material_id,v.material_name,v.file_md5]),
      [[String(original.material_id),original.material_name,original.file_md5]]);
    return {code:0,data:{task_id:'fixture-task'}};
  }));
  const search=await api.material(original.material_name,'ordinary','search');
  assert.equal(search.total,2);
  assert.deepEqual(search.candidates.map(item=>item.material_id),[derivative.material_id,original.material_id]);
  assert.equal((await api.material(image.material_name,'ordinary','entry',image.material_id)).found,false);
  const {found,entry}=await api.material(original.material_name,'ordinary');
  assert.equal(found,true);
  const projects=await findFollowProjects(api.query,selection);
  const result=await api.submit(appendPayload(projects,[entry],'91'),projects);
  assert.equal(result.task_id,'fixture-task');
});

test('follow selects every distinct valid full-name carousel across all pages',async()=>{
  const name='图文 全名';
  const make=(id,file_name=name)=>({id,file_name,images:[{file_uri:'img'}],create_time:'2026-11-05'});
  const rows=[make(101),...Array.from({length:49},(_,i)=>make(i+201,name+'衍生')),make(102)];
  const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
    assert.equal(route,'/Toutiao/Carousel/list');
    return {code:0,data:{list:rows.slice((body.page-1)*50,body.page*50),page_info:{total_count:rows.length}}};
  }));
  const lookup=()=>api.material(name,'carousel','follow');
  rows.push(make(101),{...make(103),is_invalid:1});
  const selected=await lookup();
  assert.deepEqual(selected.entries.map(e=>e.material_id),[101,102]);
  assert.deepEqual(appendPayload([row],selected.entries,'91').groups[0].carousel_materials.map(c=>c.material_id),['101','102']);
  for(const item of rows) if(item.id===101)item.file_name+='已改名';
  assert.deepEqual((await lookup()).entries.map(e=>e.material_id),[102]);
  rows.find(item=>item.id===102).is_delete=1;
  assert.equal((await lookup()).found,false);
});

test('disabled cleanup requires disabled identity, batch receipt and deleted status',async()=>{
  let status='PROJECT_STATUS_DISABLE', deletes=0;
  const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
    if(route.endsWith('/getList'))return {code:0,data:{list:[{...row,status_first:status}],total_count:1}};
    assert.equal(route,'/Toutiao/OcProjectPanel/delete');
    assert.deepEqual(body.project_ids,[row.project_id]);
    deletes++;status='PROJECT_STATUS_DELETE';return {code:0,data:{batch_id:'7'}};
  }));
  const projects=await findFollowProjects(api.query,selection);
  await api.removeDisabled(projects);
  await assert.rejects(()=>api.removeDisabled(projects),e=>e.rejected===true);
  assert.equal(deletes,1);
});
