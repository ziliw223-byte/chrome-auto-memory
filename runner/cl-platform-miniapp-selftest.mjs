import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('./cl-run4.mjs',import.meta.url),'utf8');
const a=source.indexOf('const CONFIGURED_MINIAPP ='),b=source.indexOf('console.log(`[vars]',a);assert(a>=0&&b>a);const code=source.slice(a,b);let checks=0;
for(const row of [{env:'',mapped:'',set:'fixture-selected-app',variant:'常规',exit:false},{env:'fixture-explicit-app',mapped:'',set:'',variant:'常规',exit:false},{env:'auto',mapped:'fixture-static-app',set:'',variant:'常规',exit:false},{env:'',mapped:'',set:'',variant:'常规',exit:true},{env:'',mapped:'',set:'',variant:'NB',exit:true},{env:'',mapped:'',set:'fixture-nb-app',variant:'NB',exit:false}]){
 let exited=false,calls=0;const context={PLATFORM:'凤凰网',VARIANT:row.variant,MINIAPP_MAP:row.mapped?{'凤凰网':row.mapped}:{},acc:()=> 'A',l1Miniapp:(p,acc,chain)=>{assert.equal(p,'凤凰网');assert.equal(acc,'A');assert.equal(chain,row.variant==='NB'?'nb':'std');calls++;return row.set},process:{env:{CL_MINIAPP:row.env},exit:()=>{exited=true;throw Error('fixture-stop')}},console:{error(){}}};
 try{vm.runInNewContext(code,context)}catch(e){if(e.message!=='fixture-stop')throw e}assert.equal(exited,row.exit);checks++;if(row.env==='fixture-explicit-app'){assert.equal(calls,0);checks++;}
}
console.log('cl-platform-miniapp: '+checks+'/'+checks+' passed; actual pre-CDP guard only, zero platform requests');
