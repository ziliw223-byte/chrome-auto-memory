// Shared in-memory HTTPS login for candidate collection and report validation.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

export async function withCentralReportSession({credentials,target,fetchImpl=fetch}, read) {
  const require=createRequire(process.env.L8_TEST_DEPS ? resolve(process.env.L8_TEST_DEPS,'package.json') : import.meta.url);
  const {JSDOM,CookieJar}=require('jsdom');
  const origin=new URL(target).origin;
  const jar=new CookieJar();
  const browser=new JSDOM('',{url:target});
  async function request(url,options={}) {
    if(new URL(url).origin!==origin) throw Error('中台请求域名不符');
    const response=await fetchImpl(url,{...options,redirect:'manual',signal:AbortSignal.timeout(30000),
      headers:{Cookie:jar.getCookieStringSync(url),...options.headers}});
    for(const cookie of response.headers.getSetCookie()) jar.setCookieSync(cookie,url);
    return response;
  }
  try {
    const loginStart=performance.now();
    const login=new URL('/admin/auth/login',origin).href;
    const first=await request(login);
    if(!first.ok) throw Error('中台登录表单 HTTP '+first.status);
    const form=new browser.window.DOMParser().parseFromString(await first.text(),'text/html').querySelector('form input[name="password"]')?.form;
    const token=form?.elements.namedItem('_token')?.value;
    if(!token || !credentials.username || !credentials.password) throw Error('缺中台登录表单或本机登录配置');
    const action=new URL(form.getAttribute('action') || login,login);
    if(action.href!==login || form.method!=='post') throw Error('中台登录表单已变化');
    const fields=new URLSearchParams({_token:token,username:credentials.username,password:credentials.password});
    const signed=await request(login,{method:'POST',headers:{Origin:origin,Referer:login},body:fields});
    if (!(signed.ok || [302,303].includes(signed.status))) throw Error('中台登录 HTTP '+signed.status);

    return await read({request,browser,origin,loginStart});
  } finally {browser.window.close();jar.removeAllCookiesSync();}
}

export async function verifyCentralReports({credentials,target,headers,maxPage,maxCost,grabAll,benchmark=false,eligible,fetchImpl=fetch,onStage=stage=>console.log(JSON.stringify(stage))}) {
  return withCentralReportSession({credentials,target,fetchImpl},async ({request,browser,origin,loginStart})=>{
    const loginMs=Math.round(performance.now()-loginStart);
    if (benchmark) onStage({mode:'登录请求',elapsedMs:loginMs});
    const reports=[];
    const idsByMode=new Map();
    async function verifyMode(mode,cost,pageSize=cost==null?100:1000) {
      const start=Date.now(), captured=new Map(), totals=new Set();
      const timings=[];
      let parseMs=0;
      const readTimings=()=>({requests:timings.length,
        completedRequests:timings.filter(t=>t.stage==='complete').length,
        failedRequests:timings.filter(t=>t.stage!=='complete').length,
        pageTimings:timings.map(t=>({page:t.page,stage:t.stage,waitMs:Math.round(t.wait),bodyMs:Math.round(t.body)})),
        waitSumMs:Math.round(timings.reduce((s,t)=>s+t.wait,0)),bodySumMs:Math.round(timings.reduce((s,t)=>s+t.body,0)),
        parseMs:Math.round(parseMs)});
      class TimedParser extends browser.window.DOMParser {
        parseFromString(...args) {
          const t=performance.now();
          try {return super.parseFromString(...args);} finally {parseMs+=performance.now()-t;}
        }
      }
      const collect=async rawUrl=>{
        const url=new URL(rawUrl);
        assert.equal(url.pathname,new URL(target).pathname);
        assert.equal(url.searchParams.get('dadui'),'3');
        const page=Number(url.searchParams.get('page') || 1);
        const timing={page,stage:'headers',wait:0,body:0};
        timings.push(timing);
        const before=performance.now();
        let received;
        try {
          const response=await request(url.href);
          received=performance.now();
          timing.wait=received-before;
          if(!response.ok) {
            timing.stage='http';
            throw Error('报表请求未通过（HTTP '+response.status+'）');
          }
          timing.stage='body';
          const html=await response.text();
          timing.stage='complete';
          captured.set(page,html);
          return {status:200,url:url.href,text:async()=>html};
        } finally {
          if(received===undefined) timing.wait=performance.now()-before;
          else if(timing.stage!=='http') timing.body=performance.now()-received;
        }
      };
      // Replay the actual browser collector using Node HTTPS and a detached DOM, without CDP.
      let result;
      try {result=await grabAll(cost,source=>vm.runInNewContext(source,{
        fetch:collect,URL,DOMParser:TimedParser,location:{origin}
      }),pageSize);} catch(error) {
        if (benchmark) error.readTimings=readTimings();
        throw error;
      }
      const ids=result.rows.map(row=>row[headers.indexOf('素材id')]);
      const hitIds=benchmark?new Set(result.rows.filter(eligible).map(row=>row[headers.indexOf('素材id')])):undefined;
      const readyMs=Date.now()-start;
      assert(result.pages<=maxPage);
      let offset=0;
      for(let page=1;page<=result.pages;page++) {
        const doc=new browser.window.DOMParser().parseFromString(captured.get(page),'text/html');
        const team=doc.querySelector('select[name="dadui"]')?.selectedOptions[0];
        assert.equal(team?.value,'3');assert.equal(team.textContent.trim(),'C队');
        const table=[...doc.querySelectorAll('table')].find(t=>t.tHead?.rows[0]?.cells.length===headers.length);
        assert(table,'缺完整报表');
        const norm=s=>s.replace(/\s+/g,' ').trim();
        assert.deepEqual([...table.tHead.rows[0].cells].map(c=>norm(c.textContent)),headers);
        for(const row of table.tBodies[0].rows) {
          if(row.cells.length===1 && row.cells[0].colSpan===headers.length) continue;
          const fields=[...row.cells].map(c=>norm(c.textContent));
          if(fields.length!==headers.length || !fields.every((value,i)=>value===result.rows[offset]?.[i])) throw Error('逐行对照不一致，第 '+page+' 页');
          offset++;
        }
        const n=doc.body.textContent.match(/总共\s*([\d,]+)\s*条/);
        if(n)totals.add(Number(n[1].replaceAll(',','')));
        if(page===result.pages && [...doc.querySelectorAll('.pagination a[href]')].some(a=>Number(new URL(a.getAttribute('href'),target).searchParams.get('page'))>page))
          throw Error('终页仍有下一页');
      }
      assert.equal(offset,result.rows.length);
      if(totals.size) assert.deepEqual([...totals],[offset],'后台总条数不符');
      if(cost==null && !offset) throw Error('全量报表为空');
      let metrics;
      if(benchmark) {
        idsByMode.set(mode,ids);
        metrics={readyMs,hitIds:hitIds.size,...readTimings(),checkMs:Date.now()-start-readyMs};
      }
      return {mode,ok:true,...metrics,team:'C队',pages:result.pages,rows:offset,reportedTotal:[...totals][0]??null,pageSize,elapsedMs:Date.now()-start};
    }
    const modes=[['候选',maxCost],['全量',undefined]];
    if(benchmark) modes.push(['全量大分页',undefined,1000]);
    for(const [mode,cost,pageSize] of modes) {
      const started=Date.now();
      let stage;
      try {stage=await verifyMode(mode,cost,pageSize);}
      catch(error) {
        stage={mode,ok:false,reason:error.message,...(benchmark?{complete:false,elapsedMs:Date.now()-started,...error.readTimings}:{})};
        if (!benchmark || !/^采集失败: 报表总行数在翻页期间变化（第 \d+ 页，先前 \d+ 条，本页 \d+ 条）$/u.test(error.message)) {
          onStage(stage);
          throw error;
        }
      }
      reports.push(stage);
      onStage(stage);
    }
    if (!benchmark) return {ok:true,reports};
    const failed=reports.find(stage=>!stage.ok);
    if (failed) throw Error(failed.mode+'核验未完成：'+failed.reason);
    const small=idsByMode.get('全量').slice().sort(),large=idsByMode.get('全量大分页').slice().sort();
    if (small.length!==large.length || small.some((id,i)=>id!==large[i])) throw Error('两组全量素材 ID 不一致，无法比较耗时');
    return {ok:true,reports,loginMs,sameFullIds:true};
  });
}
