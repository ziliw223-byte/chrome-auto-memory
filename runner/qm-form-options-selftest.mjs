// Check option parsing and that the probe closes only the temporary pages it opened.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('./qm-form-options.mjs',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replace('export async function readQmFormOptions','async function readQmFormOptions');
const origin = 'https://new-media-fx.qimao.com', closed = [];
let loader = 0;
const doc = {querySelectorAll:()=>[{
  getClientRects:()=>[{}],
  querySelector:id=>id==='.ant-modal-title' ? {textContent:'生成推广链接'} :
    {__vueParentComponent:{props:{options:[{label:'fixture '+id,value:17}]}}}
}]};
const detail = {
  ws:{addEventListener(){}},close(){},
  async send(method){
    if(method==='Page.reload'){loader++;return {};}
    return {frameTree:{frame:{loaderId:String(loader),url:origin+'/chapter-detail'}}};
  },
  async ev(expr){
    if(expr.includes('function formOptions'))return vm.runInNewContext(expr,{location:{origin},document:doc});
    assert(expr.includes('生成推广链接'));return true;
  }
};
const book = {ev:async()=>true,send:async()=>({targetInfos:[
  {targetId:'foreign',openerId:'other',url:origin+'/chapter-detail',type:'page'},
  {targetId:'chapter',openerId:'book',url:origin+'/chapter-detail',type:'page'}
]}),close(){}};
const context = {Buffer,URL,AbortSignal,setTimeout,QM_IDENTITY_ORIGIN:origin,
  connectSessionPage:async(_port,{targetId})=>{assert(['book','chapter'].includes(targetId));return targetId==='book'?book:detail;},
  fetch:async(raw,opts)=>{const url=new URL(raw);assert.equal(url.host,'127.0.0.1:12345');
    if(url.pathname==='/json/new'){assert.equal(opts.method,'PUT');return {ok:true,json:async()=>({id:'book'})};}
    closed.push(url.pathname);return {ok:true};}
};
const probe=vm.runInNewContext(source+';readQmFormOptions',context);
const scope={accountId:'123',appId:2,projectId:3};
await assert.rejects(probe(12345,scope,'wrong'),/账号/);
const lists=await probe(12345,scope,'123');
assert.equal(lists.callback[0].id,'17');
assert.equal(lists.recharge[0].名,'fixture #form_item_panel_group_id');
assert.deepEqual(closed,['/json/close/book','/json/close/chapter']);
console.log('Qimao scoped form probe passed (synthetic pages, zero platform requests)');
