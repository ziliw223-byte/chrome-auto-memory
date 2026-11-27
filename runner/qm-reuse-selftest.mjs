import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('./qm-run1.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
function block(start,end) {
  const a=code.indexOf(start), b=code.indexOf(end,a+1);
  assert.ok(a>=0 && b>a);
  return code.slice(a,b);
}
const book='书名', name='档-书名-b3', first={promotion_id:'6474590870646582301',promotion_name:name,book_name:book,book_id:12,create_time:'2026-11-23 12:00:00'};
const numbered={...first,promotion_id:'99',promotion_name:name+'_1',create_time:'2026-11-24 10:00:00'};
let page, calls, time = 0;
const ctx=vm.createContext({BOOK:book,NAME:name,FIND_START:'start',FIND_END:'end',process:{env:{}},console:{error(){}},
  Date:{now:()=>time}, qmPageEnvEnsure:async()=>true, sleep:async ms=>{time+=ms}, apiGet:async(path,filter)=>{
    calls++;
    assert.equal(new URLSearchParams(filter).get('book_name'),book);
    return page(Number(new URLSearchParams(path.split('?')[1]).get('page')));
  }});
vm.runInContext(block("let PROMOTE_URL = '';","// ── 真实键入"),ctx);
const response=(list,count=list.length)=>({code:200,data:{list,pagination:{count}}});
const unrelated=Array.from({length:49},(_,i)=>({...first,promotion_id:String(100+i),promotion_name:name+'其他'}));
calls=0;page=n=>n===1?response([first,...unrelated],53):response([numbered,{...first,promotion_id:'51',book_id:13},{...first,promotion_id:'52',book_name:'同前缀书'}],53);
const matched=await ctx.qmPromoMine({},12);
assert.deepEqual(Array.from(matched,r=>r.promotion_id),['99',first.promotion_id]);
assert.equal(calls,2);
page=()=>response([first],2);await assert.rejects(ctx.qmPromoMine({},12),/不完整/);
page=()=>response([first,first]);await assert.rejects(ctx.qmPromoMine({},12),/重复/);
page=()=>({code:503});await assert.rejects(ctx.qmPromoMine({},12),/不完整/);
let postsForNewLink = 0;
Object.assign(ctx, {
  NO_SUBMIT: false,
  COND_WAIT: true,
  PB_OPT: {value:'1'},
  TPL_OPT: {value:'2'},
  apiPost: async (path, payload) => {
    assert.equal(path, '/api/promotion/create');
    assert.equal(payload.promotion_name, name);
    postsForNewLink++;
    return {code:200, data:{}};
  },
});
vm.runInContext(block('async function apiCreate(bookId)', '// 2026-10-29'), ctx);
const newLink = {...first, promotion_id:'102', promotion_name:name+'_2_1',create_time:'2026-11-24 10:00:02'};
const submittedName = await ctx.apiCreate(12);
calls = 0;
page = () => response(calls < 6 ? [first,numbered] : [first,numbered,newLink]);
assert.equal((await ctx.apiFindLink({},12,submittedName,[first,numbered]))[0], newLink.promotion_id);
assert.equal(calls, 6);
assert.equal(time, 3750);
assert.equal(postsForNewLink, 1);

time = 0;
page = () => response([first,numbered]);
assert.equal(await ctx.apiFindLink({},12,name,[first,numbered]), null);
assert.equal(time, 15000);
assert.equal(postsForNewLink, 1);

calls = 0;
assert.equal((await ctx.apiFindLink({},12,undefined,[first]))[0], numbered.promotion_id);
assert.equal(calls, 1);

const nested = {...newLink,promotion_id:'103',promotion_name:name+'_1_1',create_time:'2026-11-24 10:00:01'};
page = () => response([first,numbered,nested,newLink]);
assert.equal((await ctx.apiFindLink({},12,name,[first,numbered]))[0], newLink.promotion_id);
assert.equal((await ctx.apiFindLink({},12,name,[first,numbered]))[1], newLink.promotion_name);
assert.equal(await ctx.apiFindLink({},12,name,[first,numbered,newLink]), null);

page = () => response([first,newLink,{...newLink,promotion_id:'104',promotion_name:name}]);
await assert.rejects(ctx.apiFindLink({},12,name,[first]), /多个新增推广 ID/);

const flow=block("console.error('[stage] prep');\nconst before", 'if (!hit) { console.error(\'推广列表回查不到新链');
for(const mode of ['reuse','expired','unavailable']){
  const actions=[];
  const context={env:{},bookId:12,apiBook:{},API_MODE:true,API_SUBMIT:true,NO_SUBMIT:false,console:{error(){}},
    qmPromoMine:async()=>{actions.push('check');if(mode==='unavailable')throw Error('unavailable');return [first]},
    l1ShouldReuse:()=>mode==='reuse',apiModifyPrice:async()=>actions.push('price'),apiChaptersOpts:async()=>actions.push('chapters'),
    createLink:async()=>{actions.push('create');return name},promotionFields:()=>actions.push('reuse'),
    apiFindLink:async()=>actions.push('verify')};
  const run=vm.runInNewContext('(async()=>{'+flow+'})()',context);
  if(mode==='unavailable')await assert.rejects(run,/unavailable/);else await run;
  assert.deepEqual(actions,mode==='reuse'?['check','chapters','reuse']:mode==='expired'?['check','price','create','verify']:['check']);
}

let drain, posts=0;
const stop=Error('exit');
const dry=vm.createContext({NO_SUBMIT:true,NAME:name,BOOK:book,PB_OPT:{value:'1'},TPL_OPT:{value:'1'},PRICE:1,TOTAL:1,FIRST_PAID:1,DIFF:1,MARK:1,
  holder:()=>'',ncBook:()=>book,edan:()=>'',console:{error(){},log(){}},apiPost:async()=>{posts++},
  process:{stdout:{write:(_,cb)=>{drain=cb}},exit:()=>{throw stop}}});
vm.runInContext(block('async function finishOutput()', 'const VERIFIED_OPTIONS_PROBE =')+block('async function apiCreate(bookId)', '// 2026-10-29'),dry);
const finished=dry.apiCreate(12);
await new Promise(resolve=>setImmediate(resolve)); assert.equal(posts,0);assert.equal(typeof drain,'function');
drain(); await assert.rejects(finished,e=>e===stop); assert.equal(posts,0);
console.log('PASS 七猫分页、精确复用、定价顺序、新链回查、只读退出');
