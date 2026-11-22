import fs from 'node:fs';
const script = fs.readFileSync(new URL('./weekly-license-ui.js',import.meta.url));
const lockedPage = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>工作台授权 · 兰宇科技</title><body data-license-locked><script src="/weekly-license-ui.js"></script></body></html>';
export function licenseRoute(req,res,url,license,port) {
  const send=(code,type,data)=>{
    res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    res.end(data);
  };
  const json=(code,obj)=>send(code,'application/json; charset=utf-8',JSON.stringify(obj));
  const host='127.0.0.1:'+port;
  if (req.headers.host!==host && req.headers.host!=='localhost:'+port) { json(403,{error:'local-only'}); return true; }
  const openShowcase = () => {
    res.writeHead(303, {Location:'/atelier/customer-showcase.html','Cache-Control':'no-store'});
    res.end();
  };
  if (req.method==='GET' && url.pathname==='/license-entry') {
    license.sync(true).then(openShowcase);
    return true;
  }
  if (req.method==='GET' && url.pathname==='/' && license.status().state==='open') {
    openShowcase();
    return true;
  }
  if (req.method==='GET' && url.pathname==='/api/ping') return false;
  if (req.method==='GET' && url.pathname==='/weekly-license-ui.js') {send(200,'text/javascript; charset=utf-8',script);return true;}
  if (req.method==='GET' && url.pathname==='/api/license/status') {json(200,license.status());return true;}
  if (req.method==='POST' && ['/api/license/retry','/api/license/unlock'].includes(url.pathname)) {
    if (req.headers.origin!=='http://'+req.headers.host || req.headers['content-type']!=='application/json') {json(403,{error:'请从本机工作台验证'});return true;}
    (async()=>{
      let body='';
      for await(const chunk of req){body+=chunk;if(body.length>512){json(413,{error:'输入过长'});return;}}
      if(url.pathname==='/api/license/retry'){json(200,await license.sync(true));return;}
      const {password}=JSON.parse(body);
      if(await license.unlock(password)) json(200,license.status());
      else json(403,{...license.status(),error:'请核对当期密码或重试联网'});
    })().catch(()=>{if(!res.headersSent)json(400,{error:'验证失败，请重试'});});
    return true;
  }
  if (license.status().state==='open') return false;
  if (req.method==='GET' && (url.pathname==='/' || url.pathname.endsWith('.html'))) send(200,'text/html; charset=utf-8',lockedPage);
  else json(423,{ok:false,error:'license-locked',note:'工作台授权待验证，尚未开始新任务'});
  return true;
}
