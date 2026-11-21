// Opt-in validation only. The production poller does not load a DOM or cookie-jar dependency.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

export async function verifyCentralReports({credentials,target,headers,maxPage,maxCost,grabAll,fetchImpl=fetch,onStage=stage=>console.log(JSON.stringify(stage))}) {
  const require=createRequire(resolve(process.env.L8_TEST_DEPS || '.', 'package.json'));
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

    const reports=[];
    async function verifyMode(mode,cost) {
      const start=Date.now(), captured=new Map(), totals=new Set();
      const pageSize=cost==null?100:1000;
      const collect=async rawUrl=>{
        const url=new URL(rawUrl);
        assert.equal(url.pathname,new URL(target).pathname);
        assert.equal(url.searchParams.get('dadui'),'3');
        const page=Number(url.searchParams.get('page') || 1);
        const response=await request(url.href);
        if(!response.ok) throw Error('报表请求未通过（HTTP '+response.status+'）');
        const html=await response.text();
        captured.set(page,html);
        return {status:200,url:url.href,text:async()=>html};
      };
      // Replay the actual browser collector using Node HTTPS and a detached DOM, without CDP.
      const result=await grabAll(cost,source=>vm.runInNewContext(source,{
        fetch:collect,URL,DOMParser:browser.window.DOMParser,location:{origin}
      }));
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
      if(mode==='全量' && !offset) throw Error('全量报表为空');
      return {mode,ok:true,team:'C队',pages:result.pages,rows:offset,reportedTotal:[...totals][0]??null,pageSize,elapsedMs:Date.now()-start};
    }
    for(const [mode,cost] of [['候选',maxCost],['全量',undefined]]) {
      let stage;
      try {stage=await verifyMode(mode,cost);}
      catch(error) {
        onStage({mode,ok:false,reason:error.message});
        throw error;
      }
      reports.push(stage);
      onStage(stage);
    }
    return {ok:true,reports};
  } finally {browser.window.close();jar.removeAllCookiesSync();}
}
