import assert from 'node:assert/strict';
import test from 'node:test';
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
