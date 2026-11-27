// Check option parsing and that the probe closes only the temporary pages it opened.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('./qm-form-options.mjs',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replace('export async function readQmFormOptions','async function readQmFormOptions');
const origin = 'https://new-media-fx.qimao.com', closed = [];
const button = (bookId, left) => ({
  textContent:'推广', getAttribute:()=>null, getClientRects:()=>[{}], scrollIntoView(){},
  querySelector:()=>({getBoundingClientRect:()=>({left,top:20,width:20,height:16})}),
  contains(node){return node===this;},
  closest:tag=>tag==='tr'?{cells:[],dataset:{rowKey:bookId},closest:()=>null}:null,
});
const covered = button('41',0), usable = button('42',100);
const findPromotion = vm.runInNewContext(source+';promotionButton',{
  document:{querySelectorAll:()=>[covered,usable],elementFromPoint:x=>x===105?usable:null}
});
assert.equal(findPromotion()?.bookId,'42');
assert.equal(findPromotion()?.x,105);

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
let mode='child', clicked=false;
const library=origin+'/backend/book-manage/book-content/index?appId=2&projectId=3&accountId=123';
const chapter=origin+'/new-reader/#/book/chapters?bookId=42';
const libraryTab={targetId:'book',type:'page',url:library};
const book = {
  ws:new EventTarget(), close(){},
  ev:async expr=>expr.includes('promotionButton') ? {x:20,y:10,bookId:'42',href:''} : true,
  async send(method,params){
    if(method==='Page.enable') return {};
    if(method==='Input.dispatchMouseEvent'){if(params.type==='mouseReleased')clicked=true;return {};}
    assert.equal(method,'Target.getTargets');
    const old={targetId:'old',openerId:'book',url:chapter,type:'page'};
    if(!clicked)return {targetInfos:[libraryTab,old]};
    const tab={targetId:'chapter',openerId:mode==='child'?'book':undefined,url:chapter,type:'page'};
    const wrong={...tab,targetId:'foreign',openerId:'other'};
    return {targetInfos:[old,wrong,...(mode==='same'?[{...libraryTab,url:chapter}]:
      mode==='ambiguous'?[libraryTab,tab,{...tab,targetId:'second'}]:[libraryTab,tab])]};
  }
};
const context = {Buffer,URL,AbortSignal,setTimeout,QM_IDENTITY_ORIGIN:origin,
  connectSessionPage:async(_port,{targetId})=>{assert(['book','chapter'].includes(targetId));return targetId==='book' && (!clicked || mode!=='same')?book:detail;},
  fetch:async(raw,opts)=>{const url=new URL(raw);assert.equal(url.host,'127.0.0.1:12345');
    if(url.pathname==='/json/new'){assert.equal(opts.method,'PUT');return {ok:true,json:async()=>({id:'book'})};}
    closed.push(url.pathname);return {ok:true};}
};
const probe=vm.runInNewContext(source+';readQmFormOptions',context);
const scope={accountId:'123',appId:2,projectId:3};
await assert.rejects(probe(12345,scope,'wrong'),/账号/);
for(mode of ['child','same','no-opener','ambiguous']){
  clicked=false;closed.length=0;
  if(mode==='ambiguous'){
    await assert.rejects(probe(12345,scope,'123'),/多个匹配/);
    assert.deepEqual(closed,['/json/close/book']);
    continue;
  }
  const lists=await probe(12345,scope,'123');
  assert.equal(lists.callback[0].id,'17');
  assert.equal(lists.recharge[0].名,'fixture #form_item_panel_group_id');
  assert.deepEqual(closed,mode!=='child'?['/json/close/book']:['/json/close/book','/json/close/chapter']);
}
console.log('Qimao form probe passed for original tab, popup, missing opener and ambiguous targets');
