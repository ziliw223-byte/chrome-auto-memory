import assert from 'node:assert/strict';
import { verifyJzTicket, JZ_BUSINESS_SCHEMA } from './jz-ticket.mjs';
const ticket={version:2,kind:JZ_BUSINESS_SCHEMA,token:'fixture-private-token'};
const data={id:123,app_id:79,wechat_app_id:'fixture-wx',name:'抖音-夹具书城'};
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++};
const response=(body={code:'ok',data},extra={})=>({status:200,url:'https://open.duanju.com/v1/user/detail',json:async()=>body,...extra});
const seen=[];const fetcher=async(url,options)=>{seen.push({url,options});return response()};
const good=await verifyJzTicket(ticket,{fetcher});eq(good.ok,true);eq(good.identity.id,'123');eq(good.identity.wechatAppId,'fixture-wx');eq(good.proofVersion,JZ_BUSINESS_SCHEMA);eq(good.proof.length,64);
eq(seen[0].url,'https://open.duanju.com/v1/user/detail');eq(seen[0].options.method,'GET');eq(seen[0].options.redirect,'manual');eq(seen[0].options.headers['X-JiuZhou-Authorization'],ticket.token);eq(seen[0].options.headers['X-JiuZhou-Service'],'AuthSSO');eq(seen[0].options.body,undefined);
for(const key of ['id','app_id','wechat_app_id','name']){for(const value of ['',null,{},[]]){await assert.rejects(verifyJzTicket(ticket,{fetcher:async()=>response({code:'ok',data:{...data,[key]:value}})}),{message:'jz-ticket-invalid'});checks++;}await assert.rejects(verifyJzTicket({...ticket,proof:good.proof},{fetcher:async()=>response({code:'ok',data:{...data,[key]:'different'}})}),{message:'jz-ticket-invalid'});checks++;}
for(const extra of [{status:401},{status:302},{url:'https://evil.invalid/v1/user/detail'},{url:'https://open.duanju.com/v1/user/detail?redirect=evil'},{json:async()=>{throw Error('fixture-private-token')}}]){await assert.rejects(verifyJzTicket(ticket,{fetcher:async()=>response(undefined,extra)}),{message:'jz-ticket-invalid'});checks++;}
for(const invalid of [{open_id:'fixture',undid:'fixture'},{...ticket,version:1},{...ticket,token:''},{...ticket,token:'contains space'}]){let calls=0;await assert.rejects(verifyJzTicket(invalid,{fetcher:async()=>{calls++;return response()}}),{message:'jz-ticket-invalid'});checks++;eq(calls,0);}
await assert.rejects(verifyJzTicket(ticket,{expectedProof:'wrong',fetcher}),{message:'jz-ticket-invalid'});checks++;eq((await verifyJzTicket({...ticket,proof:good.proof},{expectedProof:good.proof,fetcher})).proof,good.proof);
console.log('jz-ticket-v2: '+checks+'/'+checks+' passed; synthetic native identity, zero callback replay or platform requests');
