import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createMaterialBatchRecovery,createMaterialBatchSession,isMaterialLoginExpired,openProjectApi} from './l8-project-api.mjs';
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

test('concurrent reads share only the validated BID, batch and login generation',async()=>{
  let opened=0;
  const session=createMaterialBatchSession(async()=>++opened);
  const verified={key:'key',snapshot:{...snapshot,identity:'1',servedAccount:'A',sessionVersion:1,authFingerprint:'first'},login:'fixture'};
  const first=session('bid-3','batch-1',verified);
  assert.equal(session('bid-3','batch-1',verified),first);
  assert.equal(await session('bid-4','batch-1',verified),2);
  assert.equal(await session('bid-3','batch-2',verified),3);
  assert.equal(await session('bid-3','batch-2',{...verified,snapshot:{...verified.snapshot,authFingerprint:'new'}}),4);
  assert.equal(await session('bid-3','batch-2',{...verified,
    snapshot:{...verified.snapshot,authFingerprint:'new',createdAt:2}}),5);
  assert.equal(await first,1);
});

test('material login recovery shares concurrent work, caches failure per batch and serializes the shared account worker',async()=>{
  const recover = createMaterialBatchRecovery();
  const events = [];
  let reject;
  const waiting = new Promise((_resolve, fail) => { reject = fail; });
  const first = recover('A','key-a','batch-1',async()=>{
    events.push('login-a');
    return waiting;
  });
  assert.equal(recover('A','key-a','batch-1',()=>assert.fail('same batch repeated login')),first);
  assert.equal(recover('A','key-a','batch-2',()=>assert.fail('concurrent identity repeated login')),first);
  const second = recover('A','key-b','batch-1',async()=>events.push('login-b'));
  await recover('B','key-c','batch-1',async()=>events.push('login-c'));
  assert.deepEqual(events,['login-a','login-c']);
  reject(Error('login refused'));
  await assert.rejects(first,/login refused/);
  await second;
  assert.equal(recover('A','key-a','batch-2',()=>assert.fail('failed login repeated')),first);
  await recover('A','key-a','batch-3',async()=>events.push('login-a again'));
  assert.deepEqual(events,['login-a','login-c','login-b','login-a again']);
});

test('only explicit HTTP or business login errors request material session recovery',async()=>{
  for (const [response, expected] of [
    [new Response('',{status:401}),true],
    [new Response('',{status:403}),false],
    [Response.json({code:-10001}),true],
    [Response.json({code:-10002}),true],
    [Response.json({code:42,message:'登录超时'}),false],
  ]) {
    await assert.rejects(openProjectApi(snapshot,'fixture',async()=>response),error=>isMaterialLoginExpired(error)===expected);
  }
});

test('panel batch uses approved credentials once for missing or expired login and leaves other errors alone',async()=>{
  const panel = readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
  const start = panel.indexOf('const materialBatchSession = createMaterialBatchSession();');
  const end = panel.indexOf('async function l8ProjectApi(entry)',start);
  assert.ok(start>=0 && end>start);
  const entry = {id:'bid-3',acc:'A',sysCred:{cl:{account:'fixture',password:'fixture-pass'}}};
  const oldRecord = {plat:'创量',servedAccount:'A'};
  for (const scenario of ['healthy','missing','stale','remote-expired','remote-forbidden','wrong-owner','login-failed']) {
    const events = [];
    const records = new Map();
    if (scenario !== 'missing' && scenario !== 'login-failed') {
      records.set('credential-key',scenario === 'wrong-owner' ? {...oldRecord,servedAccount:'B'} : oldRecord);
    }
    let generation = ['healthy','remote-expired','remote-forbidden'].includes(scenario) ? 1 : 0;
    const box = vm.createContext({
      createMaterialBatchRecovery, isMaterialLoginExpired, LOGIN_TEST_SESSIONS:records,
      console:{error:()=>{}}, diagnosticReason:result=>result.error,
      loginTestKey:(platform,slot,login,pass,account)=>{
        assert.deepEqual([platform,slot,login,pass,account],['创量','','fixture','fixture-pass','A']);
        return 'credential-key';
      },
      clSnapshotFor:configured=>{
        assert.equal(configured,entry);
        if (!generation) throw Error('snapshot unavailable');
        return {key:'credential-key',login:'fixture',snapshot:{createdAt:generation}};
      },
      createMaterialBatchSession:()=>async(_bid,_batch,current)=>{
        events.push('api:'+current.snapshot.createdAt);
        return current.snapshot.createdAt;
      },
      ACCOUNT_SESSIONS:{
        load:async(key,node,scope,{force})=>{
          assert.equal(key,'credential-key');
          assert.equal(node.account,entry.sysCred.cl.account);
          assert.equal(node.password,entry.sysCred.cl.password);
          events.push('load:'+force);
          scope.releases.push(()=>events.push('release'));
          generation = 2;
        },
        workerFor:async(platform,account,_slot,scope)=>{
          assert.deepEqual([platform,account],['创量','A']);
          scope.releases.push(()=>events.push('release'));
          return {};
        },
        authenticate:async(_worker,platform,node)=>{
          assert.equal(platform,'创量');
          assert.equal(node.account,entry.sysCred.cl.account);
          events.push('login');
          return scenario === 'login-failed' ? {ok:false,error:'credentials-rejected'} : {ok:true};
        },
      },
      retireLegacyAutomatic:()=>{},
      publishAutomaticLogin:async()=>{generation=2;return {ok:true};},
    });
    vm.runInContext(panel.slice(start,end),box);
    const search = async current => {
      if (current === 1 && scenario === 'remote-expired') throw Object.assign(Error('expired'),{clBusinessCode:-10002});
      if (scenario === 'remote-forbidden') throw Object.assign(Error('forbidden'),{clHttpStatus:403});
      return current;
    };
    const run = () => box.runMaterialBatch(entry,'batch-id',search);
    if (scenario === 'wrong-owner') {
      await assert.rejects(run(),/session-owner-mismatch/);
      assert.deepEqual(events,[]);
    } else if (scenario === 'login-failed') {
      await assert.rejects(run(),/credentials-rejected/);
      await assert.rejects(run(),/credentials-rejected/);
      assert.deepEqual(events,['login','release']);
    } else if (scenario === 'remote-forbidden') {
      await assert.rejects(run(),/forbidden/);
      assert.deepEqual(events,['api:1']);
    } else {
      const expected = {
        healthy:['api:1'],
        missing:['login','release','api:2'],
        stale:['load:false','release','api:2'],
        'remote-expired':['api:1','load:true','release','api:2'],
      };
      assert.equal(await run(),scenario === 'healthy' ? 1 : 2);
      assert.deepEqual(events,expected[scenario]);
    }
  }
});

test('batch book lookup reads every page for videos, carousels and local groups',async()=>{
  for (const [kind,mode] of [['ordinary','search'],['carousel','search'],['ordinary','group']]) {
    const pages = [];
    const api = await openProjectApi(snapshot,'fixture',transport((route,body)=>{
      assert.equal(route, kind==='ordinary' && mode==='search' ? '/Material/Manage/lists' : '/Toutiao/Carousel/list');
      if (kind==='ordinary' && mode==='search') {
        assert.equal(body.page_size,50);
        assert.equal(body.day_time,90);
        assert.equal(body.person_label_range,'any');
        assert.deepEqual(body.data_tag_filters,[]);
        assert.equal(Object.hasOwn(body,'req_page_source'),false);
      }
      pages.push(body.page);
      const start = (body.page-1)*body.page_size;
      const list = Array.from({length:Math.min(body.page_size,105-start)},(_,i)=>{
        const id = start+i+1;
        return {id,material_id:id,file_name:'book '+id,material_name:'book '+id,images:[{file_uri:'fixture'}]};
      });
      return {code:0,data:{list,page_info:{total_count:105}}};
    }));
    const result = await api.material('book',kind,mode,'book',true);
    assert.equal((result.candidates || result.groups).length,105);
    assert.deepEqual(pages,mode==='search' ? [1,2,3] : [1,2]);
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
  const derivative={...original,material_id:15081932400,material_name:'fixture original-衍生',create_time:'2026-11-10 20:53:19'};
  const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
    if (route==='/Material/Manage/lists') {
      assert.equal(body.search_keyword,original.material_name);
      return {code:0,data:{list:[derivative,original],page_info:{total_count:2}}};
    }
    if (route==='/Material/Manage/detail') {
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
  const {found,entry}=await api.material(original.material_name,'ordinary');
  assert.equal(found,true);
  const projects=await findFollowProjects(api.query,selection);
  const result=await api.submit(appendPayload(projects,[entry],'91'),projects);
  assert.equal(result.task_id,'fixture-task');
});

test('follow checks exact carousel identity across pages and rechecks the manual choice',async()=>{
  const name='图文 全名', recordId='7704169342544248873';
  const make=(id,file_name=name)=>({id,file_name,images:[{file_uri:'img'}],create_time:'2026-11-05'});
  const rows=[make(101),...Array.from({length:49},(_,i)=>make(i+201,name+'衍生')),make(102)];
  const api=await openProjectApi(snapshot,'fixture',transport((route,body)=>{
    assert.equal(route,'/Toutiao/Carousel/list');
    return {code:0,data:{list:rows.slice((body.page-1)*50,body.page*50),page_info:{total_count:rows.length}}};
  }));
  const lookup=identity=>api.material(name,'carousel','follow',identity);
  assert.equal((await lookup({recordId:'102'})).entry.material_id,102);
  const conflict=await lookup({recordId});
  assert.deepEqual(conflict.choice.candidates.map(c=>c.id),['101','102']);
  assert.equal(conflict.choice.recordId,recordId);
  assert.equal((await lookup({recordId,selectedId:'101'})).entry.material_id,101);
  const selected=await lookup({recordId,selectedId:['102','101']});
  assert.deepEqual(selected.entries.map(e=>e.material_id),[102,101]);
  assert.deepEqual(selected.entries.map(e=>e.material_name),[name,name]);
  assert.deepEqual(appendPayload([row],selected.entries,'91').groups[0].carousel_materials.map(c=>c.material_id),['102','101']);
  rows[0].file_name+='已改名';
  assert.equal((await lookup({recordId,selectedId:['102','101']})).found,undefined);
  assert.deepEqual((await lookup({recordId,selectedId:'101'})).choice.candidates.map(c=>c.id),['102']);
  assert.equal((await lookup({recordId})).entry.material_id,102);
  assert.equal((await lookup({})).entry.material_id,102);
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
