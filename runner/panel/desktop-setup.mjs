// The packaged desktop app uses the same field definitions as the CLI setup wizard.
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {AP_FILE,apReload} from '../account-params.mjs';
import {specFor,deriveAll,digGet,digSet,isEmpty,ALL_PLATS} from '../setup-params.mjs';

export async function desktopSetup(req,res,accounts,port){
  const reply=(status,data)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(data));
  if(req.headers.host!=='127.0.0.1:'+port)return reply(403,{error:'仅允许本机工作台访问'});
  try {
    const fields=specFor(ALL_PLATS,accounts).filter(x=>!x.derive && !x.path.startsWith('HOLDER.') && !['BID_FIXED','BUDGET_FIXED'].includes(x.path));
    const read=()=>JSON.parse(fs.readFileSync(AP_FILE,'utf8'));
    if(req.method==='GET'){
      const doc=read();
      return reply(200,{fields:fields.filter(f=>isEmpty(digGet(doc,f.path)))});
    }
    if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['content-type']!=='application/json')return reply(403,{error:'请从本机工作台保存'});
    const chunks=[];
    let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>200000)return reply(413,{error:'表单过大'});chunks.push(chunk)}
    const values=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!values||Array.isArray(values)||typeof values!=='object')return reply(400,{error:'表单格式无效'});
    const doc=read();
    const known=new Map(fields.map(f=>[f.path,f]));
    for(const [key,v] of Object.entries(values)){
      const field=known.get(key);
      if(!field||typeof v!=='string'||!v.trim()||v.length>2048||(field.num&&!/^\d+(\.\d+)?$/.test(v)))return reply(400,{error:'请检查字段：'+(field?.label||'未知字段')});
      if(!isEmpty(digGet(doc,key)))return reply(409,{error:'参数已被填写，请刷新后确认'});
      const value=key==='DOUYIN9'?v.split(/[,，]/).map(name=>name.trim()).filter(Boolean):v.trim();
      if(Array.isArray(value)&&!value.length)return reply(400,{error:'请填写抖音号名称'});
      digSet(doc,key,value);
    }
    const tmp=AP_FILE+'.'+randomUUID()+'.tmp';
    try{fs.writeFileSync(tmp,JSON.stringify(deriveAll(doc,ALL_PLATS,accounts),null,2)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,AP_FILE)}finally{fs.rmSync(tmp,{force:true})}
    apReload();return reply(200,{ok:true});
  }catch{return reply(400,{error:'无法读取或保存本机参数，请检查档案和填写内容'})}
}
