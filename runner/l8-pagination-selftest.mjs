import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import {verifyCentralReports} from './l8-verify-http.mjs';

process.env.L8_MANUAL_LOGIN='1';
process.env.L8_MAX_PAGE='1';
const {grabAll,runOnce}=await import('./l8-fetch.mjs');
const require=createRequire(process.env.L8_TEST_DEPS ? resolve(process.env.L8_TEST_DEPS,'package.json') : import.meta.url);
const {JSDOM}=require('jsdom');
const headers=['投放','剧集','素材id','素材类型','素材名称','总绑定计划数','今日绑定计划数','消耗','转化数(计费时间)','转化成本(计费时间)','时速','激活数','激活成本','编辑','剪辑','剪辑分组'];
function reportHtml({rows,total,more=false,pager=true,team=3,columns=headers}) {
  const nav=pager?'<div><div><ul class="pagination"><li class="active">1</li>'+
    (more?'<li><a href="?page=2">2</a></li>':'')+'</ul></div>'+(total!=null?'总共 '+total+' 条':'')+'</div>':'';
  return '<select name="dadui"><option selected value="'+team+'">C队</option></select><table><thead><tr>'+
    columns.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+
    ('<tr>'+'<td>1</td>'.repeat(headers.length)+'</tr>').repeat(rows)+'</tbody></table>'+nav;
}
async function collect(cost,options) {
  const origin='https://central.server68.cn';
  const browser=new JSDOM('');
  const html=reportHtml(options);
  try {
    return await grabAll(cost,source=>vm.runInNewContext(source,{URL,DOMParser:browser.window.DOMParser,location:{origin},
      fetch:async url=>({status:200,url:String(url),text:async()=>html})}));
  } finally {browser.window.close();}
}
test('候选直连只查询筛选报表，分页核验失败保留已发布快照',async t=>{
  const dir=fs.mkdtempSync(resolve(os.tmpdir(),'l8-direct-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const statePath=resolve(dir,'candidates.json');
  let team=3, reports=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const parsed=new URL(url);
    assert.equal(parsed.origin,'https://central.server68.cn');
    if (parsed.pathname==='/admin/auth/login') return options.method==='POST' ? new Response(null,{status:302}) :
      new Response('<form method="post"><input type="password" name="password"><input name="_token" value="fixture"></form>');
    assert.equal(parsed.pathname,'/admin/DpAdvMaterialCostNewData');
    assert.equal(parsed.searchParams.get('convert_cost_max'),'24');
    reports++;
    const samples=[['抖小',2,7.2],['抖小',2,7.21],['抖大',2,24],['抖大',2,24.01],['抖小',1,6]];
    const rows=samples.map(([tier,conv,cost],i)=>{
      const cells=Array(headers.length).fill('1');
      cells[headers.indexOf('剧集')]='测试-'+tier;
      cells[headers.indexOf('素材id')]=String(i);
      cells[headers.indexOf('转化数(计费时间)')]=conv;
      cells[headers.indexOf('转化成本(计费时间)')]=cost;
      return '<tr>'+cells.map(value=>'<td>'+value+'</td>').join('')+'</tr>';
    }).join('');
    const response=new Response(reportHtml({rows:0,total:samples.length,team}).replace('<tbody>','<tbody>'+rows));
    Object.defineProperty(response,'url',{value:parsed.href});
    return response;
  });
  const collect=()=>runOnce({candidateOnly:true,direct:true,statePath,credentials:{username:'fixture',password:'fixture'}});
  assert.deepEqual((await collect()).hits.map(row=>row.素材id),['0','2']);
  const published=fs.readFileSync(statePath,'utf8');
  team=2;
  await assert.rejects(collect,/C 队/);
  assert.equal(fs.readFileSync(statePath,'utf8'),published);
  assert.equal(reports,2);
});

for(const cost of [undefined,100]) {
  const size=cost==null?100:1000;
  test((cost==null?'全量':'候选')+'到上限须有末页证据',async()=>{
    await assert.rejects(()=>collect(cost,{rows:size,total:size+1,more:true}),/超过采集上限/);
    assert.equal((await collect(cost,{rows:size,total:size})).rows.length,size);
    await assert.rejects(()=>collect(cost,{rows:size,pager:false}),/超过采集上限/);
    assert.equal((await collect(cost,{rows:1,pager:false})).rows.length,1);
    await assert.rejects(()=>collect(cost,{rows:1,total:1,more:true}),/总行数与分页不一致/);
    await assert.rejects(()=>collect(cost,{rows:1,total:1,team:2}),/C 队/);
    await assert.rejects(()=>collect(cost,{rows:1,total:1,columns:headers.slice(1)}),/表头结构变更/);
  });
}

test('核验即时报告候选成功以及全量第 2 页的 101→102 变化，全程不写入快照',async t=>{
  process.env.L8_MAX_PAGE='2';
  const {grabAll:twoPages}=await import('./l8-fetch.mjs?two-pages');
  process.env.L8_MAX_PAGE='1';
  for(const method of ['writeFileSync','renameSync']) {
    const original=fs[method];
    t.mock.method(fs,method,(...args)=>{
      assert(!args.slice(0,method==='renameSync'?2:1).some(file=>String(file).includes('l8-state.json')));
      return original(...args);
    });
  }
  const stages=[];
  async function fetchImpl(url,options) {
    const parsed=new URL(url);
    if (parsed.pathname==='/admin/auth/login') {
      if(options.method==='POST')return new Response(null,{status:302});
      return new Response('<form method="post"><input type="password" name="password"><input name="_token" value="fixture"></form>');
    }
    assert.equal(parsed.pathname,'/admin/DpAdvMaterialCostNewData');
    assert.equal(options.method,undefined);
    if(parsed.searchParams.has('convert_cost_max'))return new Response(reportHtml({rows:1,total:1}));
    assert.equal(stages[0]?.mode,'候选');
    assert.equal(stages[0]?.ok,true);
    return new Response(parsed.searchParams.get('page')==='2'?reportHtml({rows:2,total:102}):reportHtml({rows:100,total:101,more:true}));
  }
  await assert.rejects(()=>verifyCentralReports({
    credentials:{username:'fixture',password:'fixture'},target:'https://central.server68.cn/admin/DpAdvMaterialCostNewData?dadui=3',
    headers,maxPage:2,maxCost:100,grabAll:twoPages,fetchImpl,onStage:stage=>stages.push(stage)
  }),/第 2 页，先前 101 条，本页 102 条/);
  assert.equal(stages.length,2);
  assert.equal(stages[0].rows,1);
  assert.deepEqual(stages[1],{mode:'全量',ok:false,reason:'采集失败: 报表总行数在翻页期间变化（第 2 页，先前 101 条，本页 102 条）'});
});

test('基准各组独立留证，分页漂移或 ID 不一致时拒绝给出速度结论',async()=>{
  process.env.L8_MAX_PAGE='2';
  const {grabAll:twoPages}=await import('./l8-fetch.mjs?benchmark-two-pages');
  process.env.L8_MAX_PAGE='1';
  for(const drift of [true,false]) {
    const calls=[],stages=[];
    async function fetchImpl(raw,options) {
      const url=new URL(raw);
      if(url.pathname==='/admin/auth/login') {
        calls.push(options.method || 'GET');
        return options.method==='POST'?new Response(null,{status:302}):
          new Response('<form method="post"><input type="password" name="password"><input name="_token" value="fixture"></form>');
      }
      const page=Number(url.searchParams.get('page') || 1);
      const mode=url.searchParams.has('convert_cost_max')?'候选':url.searchParams.has('per_page')?'大页':'小页';
      calls.push(mode+page);
      if(mode==='小页' && drift) return new Response(reportHtml(page===1?{rows:100,total:101,more:true}:{rows:2,total:102}));
      const html=reportHtml({rows:1,total:1});
      return new Response(mode==='大页'?html.replaceAll('<td>1</td>','<td>2</td>'):html);
    }
    await assert.rejects(()=>verifyCentralReports({credentials:{username:'fixture',password:'fixture'},
      target:'https://central.server68.cn/admin/DpAdvMaterialCostNewData?dadui=3',headers,maxPage:2,maxCost:100,
      benchmark:true,eligible:()=>true,grabAll:twoPages,fetchImpl,onStage:stage=>stages.push(stage)}),
      drift?/101 条，本页 102 条/:/素材 ID 不一致/);
    assert.deepEqual(calls,['GET','POST','候选1','小页1',...(drift?['小页2']:[]),'大页1']);
    assert.deepEqual(stages.map(s=>s.mode),['登录请求','候选','全量','全量大分页']);
    assert(stages.every(s=>Number.isFinite(s.elapsedMs)));
    assert.equal(stages[3].ok,true);
    if(drift) {
      assert.equal(stages[2].ok,false);assert.equal(stages[2].complete,false);
      assert.equal(stages[2].requests,2);assert.equal(stages[2].readyMs,undefined);
    }
  }
});

test('基准保留超时阶段与并发成功请求',async()=>{
  process.env.L8_MAX_PAGE='3';
  const {grabAll:threePages}=await import('./l8-fetch.mjs?timeout-three-pages');
  process.env.L8_MAX_PAGE='1';
  for(const failure of ['headers','body','http']) {
    const stages=[];
    async function fetchImpl(raw,options) {
      const url=new URL(raw);
      if(url.pathname==='/admin/auth/login') return options.method==='POST'?new Response(null,{status:302}):
        new Response('<form method="post"><input type="password" name="password"><input name="_token" value="fixture"></form>');
      const page=Number(url.searchParams.get('page') || 1);
      if(page===2) {
        if(failure==='headers') throw Error('模拟响应头超时');
        if(failure==='http') return new Response(null,{status:503});
        return {ok:true,status:200,headers:new Headers(),text:async()=>{throw Error('模拟正文超时');}};
      }
      return new Response(reportHtml(page===1?{rows:1,total:3,more:true}:{rows:1,total:3}));
    }
    await assert.rejects(()=>verifyCentralReports({credentials:{username:'fixture',password:'fixture'},
      target:'https://central.server68.cn/admin/DpAdvMaterialCostNewData?dadui=3',headers,maxPage:3,maxCost:100,
      benchmark:true,eligible:()=>true,grabAll:threePages,fetchImpl,onStage:s=>stages.push(s)}),/第 2 页读取失败/);
    const stage=stages.at(-1);
    assert.equal(stage.complete,false);assert.equal(stage.readyMs,undefined);
    assert.equal(stage.requests,3);assert.equal(stage.completedRequests,2);assert.equal(stage.failedRequests,1);
    assert.deepEqual(stage.pageTimings.map(t=>[t.page,t.stage]),[[1,'complete'],[2,failure],[3,'complete']]);
    assert(stage.pageTimings.every(t=>Number.isFinite(t.waitMs) && Number.isFinite(t.bodyMs)));
  }
});
