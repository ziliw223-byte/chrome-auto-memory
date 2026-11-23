import assert from 'node:assert/strict';
import { zhTicketRequest } from './zh-ticket.mjs';

const cookie = {name:'account',value:'fixture',domain:'ecom.zhihu.com',path:'/api/km-agent'};
const ticket = {cookies:[cookie,{...cookie,domain:'example.com'},{...cookie,path:'/admin'},
  {...cookie,expires:1},{...cookie,name:'specific',path:'/api/km-agent/user_info'}]};
const who = '/api/km-agent/user_info';
const result = await zhTicketRequest(ticket,who,{},async (url,options) => {
  assert.equal(url.origin,'https://ecom.zhihu.com');
  assert.equal(options.redirect,'manual');
  assert.equal(options.headers.Cookie,'specific=fixture; account=fixture');
  return new Response('{"data":{"member_id":1949767219379671743}}');
});
assert.equal(result.json.data.member_id,'1949767219379671743');
for (const route of ['https://example.com'+who,'/admin','/api/km-agent/ad-link']) {
  await assert.rejects(zhTicketRequest(ticket,route,{},assert.fail),/route-invalid/);
}
for (const status of [401,302,503]) {
  await assert.rejects(zhTicketRequest(ticket,who,{},async()=>new Response(null,{status})),
    status===503?/request-unavailable/:/ticket-expired/);
}
await assert.rejects(zhTicketRequest(ticket,'/api/km-agent/ad-links',{},async()=>Response.json({})),/links-invalid/);
await assert.rejects(zhTicketRequest({cookies:[]},who,{},assert.fail),/ticket-expired/);
console.log('Zhihu ticket transport checks passed');
