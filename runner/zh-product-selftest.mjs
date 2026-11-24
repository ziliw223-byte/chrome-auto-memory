import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {makeRunContext} from './acc-set-context.mjs';
import {writeBrowserSnapshot} from './browser-session-state.mjs';
import {zhCandidates, zhProductGroups, zhProductId} from './zh-candidates.mjs';

const product = {app_name:'测试故事会(IAP)',app_id:'fixture-product'};
const groups = [{name:'产品',data:[product]}];
assert.equal(zhProductId(zhProductGroups({data:{apps:groups}}),'测试故事会'),product.app_id);
assert.throws(()=>zhProductGroups({data:{}}),/格式异常/);
assert.throws(()=>zhProductId([],product.app_name),/0 个产品/);
assert.throws(()=>zhProductId(groups,'测试故事会(IAA)'),/未找到/);
assert.throws(()=>zhProductId([{data:[product,{...product,app_id:'other'}]}],product.app_name),/唯一/);

const work = {work_id:'fixture-book',work_title:'知乎选品离线测试',section_list:[{is_free:false}],section_count:1};
const key = 'b'.repeat(64), host = 'ecom.zhihu.com', who = 'fixture-member';
const fields = {callback:{name:'fixture-cb',id:'1'},recharge:{name:'fixture-pay',id:'2'}};
const entry = {acc:'A',chain:'std',id:'bid-8',edan:'测试',chanSfx:'-test',deliveryPreset:{operatorName:'测试'},
  plats:{知乎:{...fields,miniapp:product.app_name,idAnchor:who}}};
const encoded = makeRunContext(entry,{...entry,platform:'知乎'}).encoded;
const env = {ACCOUNT:'A',L1_ACC_SET:entry.id,L1_ACC_SET_CONTEXT:encoded,ZH_ID_ANCHOR:who,
  L1_PROBE_SESSION:key.slice(0,16),ZH_TICKET_KEY:key,ZH_NO_SUBMIT:'1',ZH_STAGES:'1',ZH_PORT:'12345',ZH_APP:product.app_name};
function fixtureFetch(packets) {
  return async (input,options={})=>{
    const url=new URL(input,'https://ecom.zhihu.com');
    if (url.hostname!=='ecom.zhihu.com' || (options.method||'GET')!=='GET') throw Error('unexpected fixture request');
    if (url.pathname.endsWith('/works') || url.pathname.endsWith('/config-options')) {
      if (url.searchParams.get('app_id')!=='fixture-product') throw Error('wrong product lookup');
    }
    const packet=packets[url.pathname.split('/').at(-1)];
    if (!packet) throw Error('unexpected fixture path');
    return Response.json(packet);
  };
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'zh-products-'));
try {
  writeBrowserSnapshot(root,key,{key,platform:'知乎',servedAccount:'A',identity:who,origin:'https://'+host,
    cookies:[{name:'fixture',value:'fixture',domain:host,path:'/'}]});
  for (const [route,available] of [['微信小程序','微信小程序'],['抖音小程序','抖音小程序'],['微信小程序','抖音小程序']]) {
    const appType=available==='微信小程序'?6:4;
    const packets={user_info:{data:{member_id:who}},apps:{apps:groups},works:{data:[work]},
      'config-options':{data:{apps:[{app_type_name:available,data:[{...product,app_type:appType}]}],
        callback_rules:[fields.callback],payment_templates:[fields.recharge],
        media_channels:[{media_channel_name:'头条媒体渠道',media_channel_type:5}]}}};
    const selected={...env,ZH_ROUTE_APP_TYPE:route};
    const connect=async()=>({close(){},ev:script=>vm.runInNewContext(script,{
      fetch:fixtureFetch(packets),location:{origin:'https://'+host},AbortSignal})});
    assert.equal((await zhCandidates(selected,true,connect)).cands[0].名,product.app_name);
    const options=zhCandidates(selected,false,connect);
    if (route===available) assert.equal((await options).callback[0].id,'1');
    else await assert.rejects(options,/该产品可用类型：抖音小程序/);
    const preload='globalThis.fetch=('+fixtureFetch.toString()+')('+JSON.stringify(packets)+');';
    const child=spawnSync(process.execPath,['--import','data:text/javascript;base64,'+Buffer.from(preload).toString('base64'),
      fileURLToPath(new URL('./zh-api.mjs',import.meta.url)),work.work_title],
      {cwd:root,env:{...process.env,...selected},encoding:'utf8',timeout:30000});
    assert.equal(child.status,route===available?0:4,child.stderr || String(child.error));
    if (route===available) {
      const receipt=JSON.parse(child.stderr.split('\n').find(line=>line.startsWith('{"bookName"')));
      assert.equal(receipt.noSubmit,true);
      assert.equal(receipt.payload.app_id,product.app_id);
      assert.equal(receipt.payload.app_type,appType);
    } else assert.match(child.stderr,/该产品可用类型：抖音小程序/);
  }
  console.log('PASS: product resolution, customer candidates and L1 dry runs for both routes, wrong-route rejection (fixture GET only)');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
