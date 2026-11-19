// Real panel captures, isolated rendering context. No business request reaches panel.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const out=path.join(root,'public/textures-v3');fs.mkdirSync(out,{recursive:true});
const browser=await puppeteer.launch({executablePath:'/home/lenovo/.cache/puppeteer/chrome/chrome-linux64/chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const pages=[['home','home.html'],['l1','jz1.html'],['l4','l4.html'],['l5','l5.html'],['l6','l6.html'],['l7','l7.html'],['accounts','jz1.html?view=accounts'],['params','l1params.html'],['clean','scql.html'],['control','ctrl.html'],['naming','first.html'],['convert','fourth.html'],['search','fifth.html'],['audio','sixth.html']];
const layout={pageW:1920};
const state={ok:true,L4_ACCS:['B'],accs:['B'],servedAccounts:['B'],account:'B',maxConc:2,busy:false,current:null,running:[],queue:[],books:[],rows:[],items:[],sets:[],activeSet:null,platforms:['九州','点众','七猫','知乎','番茄','边锋','掌阅'],status:'idle',config:{},gate:{paused:false},counts:{},units:[]};
for(const [name,url] of pages){
 const page=await browser.newPage();await page.setViewport({width:1920,height:1080,deviceScaleFactor:2});
 await page.setRequestInterception(true);
 page.on('request',r=>{
  const u=new URL(r.url());
  if(u.pathname==='/api/l4/state')return r.respond({status:200,contentType:'application/json',body:JSON.stringify({ok:true,combo:false,note:'演示状态 · 未连接执行设备',maxConc:2,l4Routes:['zy'],accLabels:{B:'示例账号'},accs:['B']})});
  if(u.pathname==='/api/l1params')return r.respond({status:200,contentType:'application/json',body:JSON.stringify({ok:true,params:{},machine:'示例设备',accs:['示例账号']})});
  if(u.pathname.startsWith('/api/')||!['127.0.0.1','localhost'].includes(u.hostname)&&!r.url().startsWith('data:')){
   return r.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(state)});
  }
  if(!['GET','HEAD'].includes(r.method()))return r.abort();
  return r.continue();
 });
 await page.evaluateOnNewDocument(()=>{localStorage.clear();sessionStorage.clear();window.confirm=()=>false;});
 await page.goto('http://127.0.0.1:19223/'+url,{waitUntil:'networkidle2'});
 await page.evaluate(()=>document.fonts.ready);
 await page.addStyleTag({content:'*{animation:none!important;transition:none!important;caret-color:transparent!important}dialog,.suite-dialog,.suite-showcase,.suite-showcase-trigger,details{display:none!important}input[type=password],pre,code{visibility:hidden!important}'});
 await page.evaluate(()=>{
  document.querySelectorAll('dialog').forEach(e=>e.remove());
  if(location.pathname.endsWith('/l1params.html')){document.querySelectorAll('.legend,.sub,.kicker,#machineBox,.guide').forEach(e=>e.remove());document.querySelectorAll('body *').forEach(e=>{if(e.children.length)return;if(/runner\/|l1-params|acc-sets|写入顺序|env 覆盖|仅本机|平台模板|候选探针|exit.?4|灰字=/.test(e.textContent||''))e.remove();});}
  if(location.pathname.endsWith('/ctrl.html'))document.querySelectorAll('.sub,.guide').forEach(e=>e.remove());
  document.querySelectorAll('input').forEach(e=>{if(e.type!=='checkbox'&&e.type!=='radio')e.value='';});
  // Promotional display draft only. No IDs, successful results or live numbers.
  const draft=document.querySelector('#books,#booksInput,#freeBooks');
  if(draft){draft.value='演示书名 · 春山来信\n演示书名 · 月色归途\n演示书名 · 长街有风';draft.dispatchEvent(new Event('input',{bubbles:true}));}
  if(location.pathname.endsWith('/l7.html')){const input=document.querySelector('#input');if(input){input.value='https://example.invalid/chapter/demo 春山来信';input.dispatchEvent(new Event('input',{bubbles:true}));}}
  document.querySelectorAll('input,textarea').forEach(e=>{
   if(/(?:\d{12,}|100\.\d+\.\d+\.\d+|\/home\/|\/mnt\/|https?:\/\/)/.test(e.value))e.value='';
  });
  // Replace machine identifiers in text nodes, without changing layout or controls.
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;
  while(n=walker.nextNode()){if(n.parentElement.closest('script,style'))continue;n.textContent=n.textContent.replace(/100\.\d+\.\d+\.\d+/g,'设备地址').replace(/(?:lenovo|zilong|wangwei|laptop-3ogtp57b-1|desktop-30evfln)/g,'执行设备').replace(/汪自立|向子龙|王伟|徐丹妮|谢雨洁|文海燕/g,'投放账号').replace(/\d{6,}/g,'—');}
 });
 // Only stage drafts locally. The request handler still blocks all business APIs.
 if(name==='l1'||name==='l4')await page.evaluate(()=>document.querySelector('#btnStage')?.click());
 await page.evaluate(()=>{
  document.querySelectorAll('input,textarea').forEach(e=>{e.placeholder=e.placeholder.replace(/https?:\/\/[^\s]+/g,'章节链接').replace(/\d{6,}/g,'—');});
  const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let t;while(t=w.nextNode()){if(!t.parentElement.closest('script,style'))t.textContent=t.textContent.replace(/汪自立|向子龙|王伟|徐丹妮|谢雨洁|文海燕/g,'投放账号').replace(/\d{6,}/g,'—');}
 });
 await new Promise(r=>setTimeout(r,180));
 await page.evaluate(()=>{
  const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;
  while(n=w.nextNode()){
   if(n.parentElement.closest('script,style'))continue;
   const raw=n.textContent;
   n.textContent=raw.replace(/余量读取失败[^\n]*/g,'策略仓 · 示例状态').replace(/(?:TypeError|ReferenceError):[^\n]*/g,'演示状态').replace(/100\.\d+\.\d+\.\d+/g,'示例地址').replace(/lenovo|zilong|wangwei|laptop-3ogtp57b-1|desktop-30evfln|电脑D|机器1|机器C|雷霆战机/g,'示例设备').replace(/汪自立|向子龙|王伟|徐丹妮|谢雨洁|文海燕/g,'投放账号').replace(/runner\/l1-params\.json|\.[a-z][\w-]*profile|\/home\/[^\s，。；)]+|\/mnt\/[^\s，。；)]+/g,'已隐藏').replace(/\b\d{4,}\b/g,'—').replace(/undefined/g,'—');
   if(/当前.*整体|整体.*%/.test(raw))n.textContent='当前：待开始 · 0/0 单元 · 整体 0%';
   else if(/^—%$/.test(n.textContent.trim()))n.textContent='0%';
  }
  document.querySelectorAll('input,textarea').forEach(e=>{e.placeholder=e.placeholder.replace(/https?:\/\/[^\s]+/g,'章节链接').replace(/\b\d{4,}\b/g,'—');});
  if(location.pathname.endsWith('/l5.html')){const s=document.querySelector('#railState');if(s)s.textContent='当前：待开始 · 0/0 单元 · 整体 0%';const p=document.querySelector('#pctTxt');if(p)p.textContent='0%';const b=document.querySelector('#pctBar');if(b)b.style.width='0%';}
 });

 const entry={pageH:await page.evaluate(()=>document.documentElement.scrollHeight),elements:[]};
 await page.screenshot({path:path.join(out,name+'-full.png'),fullPage:true});
 const selectors=name==='home'?'.suite-directory > a':name==='l1'||name==='l4'?'#qrows tr':name==='l6'?'.fnode':'.suite-heading,.ticket,.pane,.stage,.suite-account-capabilities > div';
 const els=await page.$$(selectors);
 for(let i=0;i<Math.min(els.length,12);i++){
  const el=els[i];const b=await el.evaluate(e=>{const r=e.getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height};});if(!b||b.width<20||b.height<10)continue;
  const file=`${name}-cut-${i}.png`;
  await el.screenshot({path:path.join(out,file),omitBackground:true});
  entry.elements.push({x:b.x,y:b.y,w:b.width,h:b.height,file});
 }
 if(name==='home'&&entry.elements.length){
  await page.setViewport({width:1920,height:1080,deviceScaleFactor:4});
  await (await page.$('.suite-directory > a')).screenshot({path:path.join(out,'home-hero-4x.png'),omitBackground:true});
 }
 layout[name]=entry;await page.close();console.log(name,entry.pageH,entry.elements.length);
}
await browser.close();fs.mkdirSync(path.join(root,'src'),{recursive:true});fs.writeFileSync(path.join(root,'src/layout-v3.json'),JSON.stringify(layout,null,2));
