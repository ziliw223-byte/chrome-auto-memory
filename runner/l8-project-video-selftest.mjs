import assert from 'node:assert/strict';
import test from 'node:test';
import {lookupProjectVideo} from './l8-project-page.mjs';

const entry={material_id:'123',material_name:'fixture video'};

function searchFixture(submit,table=false) {
  const model={};
  const key=table?'materialTableData':'materialList';
  const domain=table?'local-table':'local-grid';
  const begin=()=>({setParams:()=>true,accepts:()=>true,isCurrent:()=>true,release(){}});
  const manager={begin};
  let submits=0;
  const input={
    $options:{name:'ClSearchInput'},$el:{getClientRects:()=>[{}],offsetWidth:100},
    model,filterList:[{value:'material_id',type:'eq'}],
    filterKey:'search_field',typeKey:'search_type',valueKey:'search_keyword',
    handleSelectChange(){},
    handleChange(){model.search_keyword=this.search_keyword_input_proxy;model.search_type='eq';},
    handleSubmit(){submits++;submit(query);}
  };
  const selector={
    $children:[input],materialForm:model,isListModel:table,[key]:[],materialRequestManager:manager,
    $nextTick:()=>Promise.resolve(),$set:(obj,k,v)=>{obj[k]=v;}
  };
  function query({keyword=model.search_keyword,release=true}={}) {
    const ticket=manager.begin(domain);
    ticket.setParams({...model,page:1,search_keyword:keyword});
    const response={list:[entry],page_info:{total_count:1}};
    if (ticket.accepts(response)) selector[key]=response.list;
    if (release) ticket.release();
  }
  return {
    run:()=>lookupProjectVideo(selector,entry),
    verify(){assert.equal(submits,1);assert.equal(manager.begin,begin);}
  };
}

test('one native submit can start immediately or after the grid debounce',async()=>{
  for (const [table,submit] of [[true,q=>q()],[false,q=>setTimeout(q,5)]]) {
    const f=searchFixture(submit,table);
    assert.equal(await f.run(),entry);
    f.verify();
  }
});

test('a deferred response must match the requested video ID',async()=>{
  const f=searchFixture(q=>queueMicrotask(()=>q({keyword:'456'})));
  await assert.rejects(f.run(),/ID相符=false/);
  f.verify();
});

test('distinguish a missing search from an unfinished request and restore the observer',async t=>{
  const realTimeout=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>realTimeout(fn,ms===45000?1:ms,...args));
  for (const [submit,reason] of [[()=>{},/未在时限内发起/],[q=>q({release:false}),/未在时限内结束/]]) {
    const f=searchFixture(submit);
    await assert.rejects(f.run(),reason);
    f.verify();
  }
});
