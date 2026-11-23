import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {dzLoginObserver, dzLoginUrl, inspectDzSlot} from './dz-manual-session.mjs';

const origin = new URL(dzLoginUrl).origin;
let submitted = '', callbacks = {};
vm.runInNewContext(dzLoginObserver, {
  location:{origin,pathname:'/admin/index/login'},
  document:{querySelector(selector){assert.equal(selector,'input[name=username]');return {value:' short '};},
    addEventListener(event,fn){callbacks[event]=fn;}},
  sessionStorage:{setItem(key,value){assert.equal(key,'workbench.dz.login');submitted=value;}}
});
callbacks.submit();
assert.equal(submitted,'short');

let identity='101', path='/admin/', currentUser=submitted, available=true;
const page={ev:async source => {
  if(source.includes('sessionStorage.getItem'))return {origin,path,user:currentUser};
  if(source.includes('const ownerOf='))return {adminId:identity};
  return available ? {ok:true,accounts:[{账号:'short',昵称:'short-app',小程序:'short'}]} : {ok:false,reason:'permission-denied'};
}};
const inspect = (anchor='',otherAnchor='') => inspectDzSlot(page,{user:'short',anchor,otherAnchor});
assert.equal((await inspect()).nick,'short-app');
available=false;
assert.deepEqual(await inspect(),{identity:'101',account:'short',nick:'',miniapp:''});
await assert.rejects(inspect('','101'),/同一个/);
await assert.rejects(inspect('102'),/不一致/);
currentUser='another';await assert.rejects(inspect(),/配置的账号/);
currentUser='';assert.equal((await inspect('101')).identity,'101');
path='/admin/index/login';await assert.rejects(inspect(),/完成登录/);

// Exercise the same confirm endpoint used by the page, with synthetic, already-open windows.
const panel=fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
const code=panel.slice(panel.indexOf('const dzPendingWindows'),panel.indexOf('const l4PortLeases'));
const records=new Map(), windows=new Map();
const sandbox={bSetOf:()=>({id:'bid-1',loginPlatforms:{点众:{slots:{A:{account:'short',password:'fixture'},B:{account:'long',password:'fixture'}}}}}),
  loginTestKey:(_p,s)=>s, LOGIN_TEST_SESSIONS:records,holdWorkPort(){},ownsLoginTestProcess:async()=>true,
  connectSessionPage:async port=>windows.get(port),dzHost:new URL(dzLoginUrl).host,inspectDzSlot,retainedProof:async()=>'proof',
  verifiedLoginTestSession:async()=>({ok:true}),getCurrentSessionVersion:()=>1,refreshSessionReferences(){}};
vm.runInNewContext(code+';globalThis.pending=dzPendingWindows;',sandbox);
for(const [slot,port] of [['A',40001],['B',40002]]) {
  sandbox.pending.set(slot,{port,slot,mode:'human'});
  windows.set(port,{...page,close(){}});
}
const call=(slot,action,id)=>sandbox.customerDzLogin({bid:'bid-1',slot,action,identity:id},'A',{});
path='/admin/';currentUser='short';
await assert.rejects(call('B','inspect'),/先验证/);
await call('A','inspect');assert.equal(records.size,0);
await assert.rejects(call('A','confirm','102'),/已变化/);
await call('A','confirm','101');currentUser='long';
await assert.rejects(call('B','inspect'),/同一个/);
assert.equal(records.size,1);identity='202';
await call('B','confirm','202');
assert.equal(records.get('A').port,40001);assert.equal(records.get('B').port,40002);
console.log('点众双槽手动登录、身份确认及绑定读取失败回归通过');
