// Exercise the customer L1 button, its mutation handler and account registry offline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {sessionReferences} from './account-session-policy.mjs';
import {removeZhTicket} from './zh-ticket.mjs';
import {openSessionStore} from './verified-session-store.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'zh-logout-'));
process.env.ACC_SETS_FILE = path.join(root,'registry.json');
const registry = await import('./acc-sets.mjs');
const panel = fs.readFileSync(new URL('./panel/panel.mjs',import.meta.url),'utf8');
const html = fs.readFileSync(new URL('./panel/jz1.html',import.meta.url),'utf8');
function section(text,start,end) {
  const a=text.indexOf(start), b=text.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a);
  return text.slice(a,b);
}
const creds = {account:'fixture',password:'fixture'};
const old = {...creds,miniapp:'旧产品',idAnchor:'old',callback:{id:'1',name:'cb'},recharge:{id:'2',name:'rc'}};
const account = 'A';
try {
  for (const mode of ['closed','open','foreign-port','shared-scope','legacy']) {
    const entry = {acc:account,chain:'std',id:'bid-2',revision:'r1',libId:'123456',plats:{知乎:old,七猫:old}};
    if (mode!=='legacy') Object.assign(entry,{loginScope:'fixture-scope',loginPlatforms:{知乎:creds}});
    const other = {...entry,id:'bid-3',loginScope:mode==='shared-scope' ? entry.loginScope : 'other-scope'};
    fs.writeFileSync(process.env.ACC_SETS_FILE,JSON.stringify({sets:[entry,other]}));
    registry.accSetsReload();
    const receipts = path.join(root,mode+'-receipts.json');
    const sessions = openSessionStore(receipts);
    let alive = mode==='open' || mode==='foreign-port', closed=0;
    const req={headers:{origin:'http://localhost','host':'localhost','x-workbench-session':'logout'}};
    const ctx=vm.createContext({...registry,sessionReferences,createHash,CUSTOMER_PANEL:true,automaticSession:()=>false,
      LOGIN_TEST_SESSIONS:sessions,LOGIN_TEST_ACTIVE:new Set(),LOGIN_TEST_USES:new Map(),removeZhTicket,PROJECT_ROOT:root,
      loginTestAlive:async()=>alive,ownsLoginTestProcess:async()=>mode!=='foreign-port',
      connectSessionPage:async()=>({send:async method=>{assert.equal(method,'Browser.close');closed++;alive=false;},close(){}}),removeLoginTestProfile:()=>true,
      holdWorkPort(){},requestWork:{},account,req,res:{},MIME:{},send:(_res,_status,body)=>JSON.parse(body)});
    vm.runInContext(section(panel,'const loginTestKey =','const loginTestAlive =')+
      section(panel,'function refreshSessionReferences(','function removeLoginTestProfile('),ctx);
    const keyFor = id=>ctx.resolveLoginTestKey('知乎','',creds.account,creds.password,account,id);
    const oldKey = await keyFor(entry.id);
    const record={plat:'知乎',servedAccount:account,port:39901,profile:'credtest-知乎-'+oldKey.slice(0,12)+'-fixture',
      chromePid:42,mode:'human',createdAt:1,authProof:'fixture',authFingerprint:'old',sessionVersion:'fixture'};
    sessions.set(oldKey,record);
    const dir=path.join(root,'runner','tmp','account-session-v1');
    fs.mkdirSync(dir,{recursive:true});
    const ticket=path.join(dir,oldKey+'.json');
    fs.writeFileSync(ticket,'fixture');
    const route = vm.runInContext('(async function(body){const op=body.op;'+
      section(panel,"if (op === 'logout-zh') {","if (op === 'rename-cid') {")+'})',ctx);
    let result;
    const status={}, lamp={replaceChildren(...children){this.children=children;},appendChild(node){this.children.push(node);}};
    const ui=vm.createContext({confirm:()=>true,L1_INITIALIZING:'',deliveryAction:false,running:false,B_SETS:[entry],B_NB_SETS:[],
      document:{createElement:()=>({addEventListener(type,fn){this[type]=fn;}})},CUSTOMER_PANEL:true,
      tierGateNow:()=>({chain:'std',setId:entry.id}),platEnabledForTier:()=>true,authCell:()=>({querySelector:()=>lamp}),authStatusNote:()=>'',
      currentDeliveryTier:()=>entry,AUTH:{zh:{auth_status:'VALID',can_run:true}},$:()=>status,fetch:async(_url,options)=>{
        const body=JSON.parse(options.body);
        assert.equal(options.headers['X-Workbench-Session'],'logout');
        registry.assertAccSetRevision(body.id,body.acc,body.revision);
        result=await route(body);
        return {ok:true,json:async()=>result};
      }});
    vm.runInContext(section(html,'function authPaint(p)','async function initializeL1Platform('),ui);
    ui.authPaint('zh');
    assert.ok(lamp.children.some(node=>node.textContent==='平台参数'));
    await lamp.children.find(node=>node.textContent==='退出登录').click();
    assert.ok(lamp.children.some(node=>node.textContent==='登录'));
    assert.ok(result?.ok, status.textContent);
    assert.equal(result.cleanupPending,mode==='foreign-port');
    assert.equal(ui.AUTH.zh.can_run,false);
    assert.equal(closed,mode==='open'?1:0);
    const saved=registry.bSetOf(entry.id,account);
    assert.equal(registry.platformLoginConfigured(saved,'知乎'),false);
    assert.deepEqual(saved.plats.七猫,old);
    assert.deepEqual(saved.loginPlatforms?.知乎 || saved.plats.知乎,creds);
    assert.deepEqual(registry.bSetOf(other.id,account).plats.知乎,old);
    const newKey=await keyFor(entry.id);
    assert.notEqual(newKey,oldKey);
    assert.equal(sessions.has(newKey),false);
    assert.equal(openSessionStore(receipts).has(oldKey),mode==='shared-scope');
    assert.equal(fs.existsSync(ticket),mode==='shared-scope');
    assert.throws(()=>registry.assertAccSetRevision(entry.id,account,'r1'),/revision-conflict/);
    const fresh={...old,miniapp:'新产品',idAnchor:registry.whoamiGate('知乎',creds.account,'new',saved.plats.知乎?.idAnchor).anchor};
    registry.accSetsSave({...saved,plats:{...saved.plats,知乎:fresh}},{platformOnly:'知乎',expectedRevision:saved.revision});
    registry.accSetsReload();
    assert.equal(registry.bSetOf(entry.id,account).plats.知乎.idAnchor,'new');
    assert.equal(await keyFor(entry.id),newKey);
    console.log('PASS '+mode);
  }
} finally { fs.rmSync(root,{recursive:true,force:true}); }
