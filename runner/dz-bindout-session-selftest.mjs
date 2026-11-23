import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const s=fs.readFileSync(new URL('./cred-login-test.mjs',import.meta.url),'utf8');const a=s.indexOf('async function dzBindOut(ctx)'),b=s.indexOf('async function testDianzhong(ctx)',a);assert(a>=0&&b>a);let checks=0;
for(const scenario of ['ok','empty','wrong','failed']){let called=0;const ev=()=>{};const c={CREDS:{user:'fixture-user'},readDzBindings:async actual=>{assert.equal(actual,ev);called++;if(scenario==='failed')throw Object.assign(Error('fixture-native-failed'),{code:'login-required'});return scenario==='empty'?[]:[{账号:scenario==='wrong'?'other-user':'fixture-user',小程序:'fixture-app',昵称:'fixture-nick'}]}};vm.runInNewContext(s.slice(a,b)+';globalThis.run=dzBindOut;',c);if(scenario==='ok'){const r=await c.run({ev});assert.equal(r.miniapp,'fixture-app');checks++;assert.equal(r.accts.length,1);checks++;}else{await assert.rejects(()=>c.run({ev}),scenario==='empty'?/empty-list/:scenario==='wrong'?/account-miss/:/fixture-native-failed/);checks++;}assert.equal(called,1);checks++;}
const start=s.indexOf('async function configCreds('),end=s.indexOf('let CREDS =',start),ctx={MODE:'dry'};vm.runInNewContext(s.slice(start,end).replaceAll('import.meta.url',JSON.stringify('file:///fixture/cred-login-test.mjs'))+';globalThis.cfg=configCreds;',ctx);assert.equal((await ctx.cfg('点众')).url,'https://admin.wqxsw.com/admin/index/login');checks++;

// Exercise the actual runner initialization while keeping all config and I/O synthetic.
const check = (value, description) => { assert.ok(value, description); checks++; };
const dzRunner = fs.readFileSync(new URL('./dz-run1.mjs', import.meta.url), 'utf8');
const bootStart = dzRunner.indexOf('const listingOnSelectedPort');
const bootEnd = dzRunner.indexOf('// ── 2026-01-08', bootStart);
assert(bootStart >= 0 && bootEnd > bootStart);
const boot = dzRunner.slice(bootStart, bootEnd).replace('import.meta.url', '"file:///fixture/dz-run1.mjs"')
  + '\n({ slotPort, slotOwner });';
const fixtureSlots = { A: { port: 35101, idAnchor: '101' }, B: { port: 35102, idAnchor: '102' } };
const fixtureContext = { platform: '点众', entry: { plats: { 点众: { slots: { A: { idAnchor: '101' }, B: { idAnchor: '102' } } } } } };
function bootFixture({ slots, snapshot, env = {} } = {}) {
  let reads = 0;
  const run = () => vm.runInNewContext(boot, {
    URL, process: { env }, resolveDzSlotSessions: () => slots, readRunContext: () => snapshot,
    dzCfgName: () => 'fixture.json',
    fs: { readFileSync() {
      reads++;
      if (snapshot || env.DZ_LIST_TPL) throw Error('legacy-config-read-forbidden');
      return '{"accounts":{"A":{"port":35103,"adminId":"103"}}}';
    } },
  });
  return { run, reads: () => reads };
}
const bidBoot = bootFixture({ slots: fixtureSlots, snapshot: fixtureContext });
const source = bidBoot.run();
check(bidBoot.reads() === 0 && source.slotPort('A') === 35101 && source.slotOwner('B') === '102',
  'verified BID startup never reads legacy config and uses the verified slot source');
const invalidBoot = bootFixture({ slots: { ...fixtureSlots, B: { port: 35102, idAnchor: '999' } }, snapshot: fixtureContext });
assert.throws(invalidBoot.run, /dz-selected-set-owner-anchor-mismatch/);
check(invalidBoot.reads() === 0, 'mismatched BID anchor fails before any legacy config read');
const oldBoot = bootFixture();
const legacy = oldBoot.run();
check(oldBoot.reads() === 1 && legacy.slotPort('A') === 35103 && legacy.slotOwner('A') === '103',
  'legacy startup still reads its own config');
const listingBoot = bootFixture({ env: { DZ_PORT: '35104', DZ_LIST_TPL: '1' } });
check(listingBoot.run().slotPort('A') === 35104 && listingBoot.reads() === 0,
  'explicit listing port still skips legacy config');
console.log('dz-bindout-session: '+checks+'/'+checks+' passed; production same-session helper, zero child spawn/config/platform requests');
