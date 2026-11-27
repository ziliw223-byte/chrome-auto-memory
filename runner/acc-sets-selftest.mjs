#!/usr/bin/env node
// Isolated regression checks for A/B account scopes and NB pools. No browser or business requests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'account-scope-test-'));
process.env.ACC_SETS_FILE = path.join(temp, 'registry.json');
process.env.AP_FILE = path.join(temp, 'absent-account.json');
const originalAccount = process.env.ACCOUNT;
let checks = 0;
const check = (name, fn) => { fn(); checks++; };
try {
  const sets = await import('./acc-sets.mjs');
  const {executionDigest,linkDigest,deliveryCidEntry}=await import('./acc-set-context.mjs');
  const { yyRuleCandidate } = await import('./yy-pool-params.mjs');
  const node = () => ({ account: 'fixture-account', password: 'fixture-only', miniapp: 'test miniapp', callback: { name: 'test callback', id: '000001' }, recharge: { name: 'test recharge', id: '000002' } });
  const yyNode = () => ({ ...node(), idAnchor: 'fixture-identity', callback: (() => { const c = yyRuleCandidate({ reportX: '24', reportMax: '999', ratio: '1:1' }, 2); return { name: c.名, id: c.id }; })(), recharge: { name: 'fixture recharge', id: '11|22' } });
  const dzNode = slot => ({ ...node(), account: `fixture-dz-${slot}`, password: 'fixture-only', miniapp: 'test miniapp' });
  const entry = (acc, id, chain) => ({
    acc, id, chain, name: sets.setName(chain, 'test'), label: 'test fixture', edan: 'test',
    chanSfx: chain === 'nb' ? '-testn' : '-tests', libIn: true, libId: '000000000123',   // 2026-11-17 作者令⑦：是否入库都必填商品库ID（原 libIn:false+libId:'' 已成非法档）
    plats: Object.fromEntries(sets.accSetPlatforms(acc, chain).map(p => [p, p === '点众' ? { slots: { A: dzNode('A'), B: dzNode('B') } } : p === '宜阅' ? yyNode() : p === '凤凰网' ? { ...node(), idAnchor: 'fixture-account', fhScope: {session_distributor_id:'fixture-distributor',session_platform_id:'fixture-platform',session_package_value:'fixture-app'} } : node()])),
    clTpl: Object.fromEntries(sets.ACC_SET_PLATS.map(p => [p, 'test template'])),
    pool: [{ name: 'test fixture', id: '000000000001' }],
    ...(chain === 'nb' ? { nbMode: 'reuse' } : {}),
  });
  check('A original configuration', () => assert.equal(sets.bSetOf('bid-1', 'A', 'std').acc, 'A'));
  check('B original configuration', () => assert.equal(sets.bSetOf('bid-1', 'B', 'std').acc, 'B'));
  // 2026-11-16 作者令「开这一档」C 机接入投放账户档 → C 也有内置 bid-1（原「C 独立=返 null」口径作废）
  check('C shares builtin since 2026-11-16', () => assert.equal(sets.bSetOf('bid-1', 'C', 'std').acc, 'C'));
  check('Phoenix is available to any locally supported side', () => assert(['A','B','C'].every(acc=>sets.accSetPlatforms(acc).includes('凤凰网'))));
  check('B retains Phoenix', () => assert(sets.accSetPlatforms('B').includes('凤凰网')));
  check('nine template bindings required for both chains', () => {
    assert.equal(sets.accSetTemplatePlatforms().length, 9);
    for (const acc of ['A', 'B']) for (const chain of ['std', 'nb']) {
      const tpl = entry(acc, 'bid-9', chain).clTpl;
      assert.equal(sets.validateClTpl(tpl, acc, chain), null);
      delete tpl['宜阅']; assert.match(sets.validateClTpl(tpl, acc, chain), /clTpl.宜阅/);
    }
    assert(!sets.accSetPlatforms('B', 'nb').includes('宜阅'));
  });
  check('UI shows nine templates on NB while L1 stays separately gated', () => {
    const html = fs.readFileSync(new URL('./panel/jz1.html', import.meta.url), 'utf8');
    const start = html.indexOf('const AF_PLATS = '), end = html.indexOf('const AF_SHORT = ', start);
    const ui = vm.createContext({ afChain: () => 'nb' });
    vm.runInContext(html.slice(start, end) + ';globalThis.keys=afTplKeys;globalThis.params=afPlatKeys;', ui);
    assert.deepEqual(Array.from(ui.keys()), sets.accSetTemplatePlatforms());
    assert.equal(ui.params().length, 8);
  });
  check('platform fees accepted and preserved by pool shape', () => {
    const e = entry('B', 'bid-6', 'std');
    e.plats['点众'].kandian = '180';
    e.plats['九州'].payEpisode = '7'; e.plats['九州'].payAmount = '350';
    e.plats['七猫'].price = '3.5'; e.plats['掌阅'].price = '2.5';
    e.plats['番茄'].totalPrice = '12.9'; e.plats['番茄'].kwPrice = '1.5'; e.plats['番茄'].startChapter = '8';
    e.plats['宜阅'].amount = '3';
    assert.equal(sets.validatePlats(e.plats, 'B', 'std'), null);
    assert.equal(sets.bSetPlatNode(e, '七猫').price, '3.5');
  });
  check('platform fees reject non-positive and fractional episode values', () => {
    const e = entry('B', 'bid-6', 'std');
    e.plats['七猫'].price = '0';
    assert.match(sets.validatePlats(e.plats, 'B', 'std'), /七猫\.price/);
    delete e.plats['七猫'].price;
    e.plats['九州'].payEpisode = '2.5';
    assert.match(sets.validatePlats(e.plats, 'B', 'std'), /九州\.payEpisode/);
  });
  for (const acc of ['A', 'B']) {
    for (const [id, chain] of [['bid-2', 'std'], ['nbid-1', 'nb']]) {
      const e = entry(acc, id, chain);
      e.plats['七猫'].account = 'fixture-' + acc;
      e.plats['七猫'].password = 'fixture-only';
      check(acc + ' shape ' + chain, () => assert.equal(sets.validateBSet(e), null));
      check(acc + ' save ' + chain, () => { sets.accSetsSave(e); const saved = sets.bSetOf(id, acc, chain); assert.equal(saved.acc, acc); assert.deepEqual(Object.keys(saved.clTpl), sets.accSetTemplatePlatforms()); });
    }
  }
  check('duplicate account-set name allowed with distinct suffix', () => {
    const duplicate = entry('B', 'bid-3', 'std');
    duplicate.chanSfx = '-b3';
    duplicate.plats['七猫'].account = 'fixture-B'; // 同名测试沿用原登录账号，不改变 B 凭据草稿预期
    sets.accSetsSave(duplicate);
    assert.equal(sets.bSetOf('bid-3', 'B', 'std').name, sets.bSetOf('bid-2', 'B', 'std').name);
  });
  check('duplicate account-set suffix remains rejected', () => {
    const duplicate = entry('B', 'bid-4', 'std');
    assert.match(sets.validateUnique(duplicate, [sets.bSetOf('bid-2', 'B', 'std')]), /chanSfx 撞档/);
  });
  check('A filtered list', () => assert(sets.bSetsList('A', 'std').every(e => e.acc === 'A')));
  check('B filtered list', () => assert(sets.bSetsList('B', 'nb').every(e => e.acc === 'B')));
  check('A draft scope', () => assert.equal(sets.credDraftRead('A')['七猫'].account, 'fixture-A'));
  check('B draft scope', () => assert.equal(sets.credDraftRead('B')['七猫'].account, 'fixture-B'));
  for (const acc of ['A', 'B']) {
    process.env.ACCOUNT = acc;
    process.env.L1_ACC_SET = 'nbid-1';
    process.env.L1_CHAIN = 'nb';
    check(acc + ' active NB scope', () => assert.equal(sets.bSetActive(acc, 'nb').acc, acc));
    check(acc + ' login scope', () => assert.equal(sets.bSetLoginCred('七猫').account, 'fixture-' + acc));
    process.env.L1_CHAIN = 'std';
    check(acc + ' chain mismatch', () => assert.throws(() => sets.bSetActive(acc, 'std')));
  }
  // ── 2026-11-16 v3（spec 池三形态/双槽凭据）：validatePoolDraft 三形态矩阵 ──
  check('draft pool id-only ok', () => assert.equal(sets.validatePoolDraft([{ name: '', id: '1234567890123456' }]), null));
  check('draft pool name-only ok', () => assert.equal(sets.validatePoolDraft([{ name: 'ROI-1', id: '' }]), null));
  check('draft pool both ok', () => assert.equal(sets.validatePoolDraft([{ name: 'ROI-1', id: '1234567890123456' }]), null));
  check('draft pool empty row rejected', () => assert.ok(sets.validatePoolDraft([{ name: '', id: '' }])));
  check('draft pool bad id rejected', () => assert.ok(sets.validatePoolDraft([{ name: '', id: 'abc' }])));
  check('draft pool dup id rejected', () => assert.ok(sets.validatePoolDraft([{ name: '', id: '1234567890123456' }, { name: 'x', id: '1234567890123456' }])));
  check('strict pool still needs name+id', () => assert.ok(sets.validatePool([{ name: '', id: '1234567890123456' }])));
  // ── 点众双槽凭据：槽账密 → 旧单值 → null（bSetLoginCred 第 3 参 slot）──
  check('slot password requires account', () => {
    const e3 = entry('B', 'bid-3', 'std');
    delete e3.plats['点众'].slots.A.account;
    e3.plats['点众'].slots.A.password = 'pw-only';
    assert.ok(sets.validatePlats(e3.plats, 'B'));
  });
  {
    const e2 = entry('B', 'bid-2', 'std');
    e2.plats['点众'].slots.A.account = 'dz-slot-a'; e2.plats['点众'].slots.A.password = 'pw-slot-a';
    e2.plats['点众'].account = 'dz-flat'; e2.plats['点众'].password = 'pw-flat'; // 旧单值（绑定账号位）
    e2.plats['点众'].miniapp = 'test miniapp';   // 同生共死：account 已填须带 miniapp
    sets.accSetsSave(e2);
    // Only the temporary registry gets a legacy fixture; reads keep legacy fallbacks, new saves stay strict.
    const legacy = JSON.parse(fs.readFileSync(process.env.ACC_SETS_FILE));
    const legacySet = legacy.sets.find(x => x.acc === 'B' && x.id === 'bid-2');
    for (const node of [legacySet.plats['点众'].slots.B, legacySet.plats['七猫']]) { delete node.account; delete node.password; }
    fs.writeFileSync(process.env.ACC_SETS_FILE, JSON.stringify(legacy));
    sets.accSetsReload();
    process.env.ACCOUNT = 'B'; process.env.L1_ACC_SET = 'bid-2'; process.env.L1_CHAIN = 'std';
    check('dz slot A cred wins', () => assert.equal(sets.bSetLoginCred('点众', 'B', 'A').account, 'dz-slot-a'));
    check('dz slot B falls back to flat', () => assert.equal(sets.bSetLoginCred('点众', 'B', 'B').account, 'dz-flat'));
    check('dz flat without slot', () => assert.equal(sets.bSetLoginCred('点众', 'B').account, 'dz-flat'));
    check('other plat no cred in this set', () => assert.equal(sets.bSetLoginCred('七猫', 'B', 'A'), null)); // bid-2 重存后七猫无账密；slot 参对无 slots 平台无副作用
  }
  const before = fs.readFileSync(process.env.ACC_SETS_FILE);
  check('unsupported account rejected', () => assert.throws(() => sets.accSetsSave(entry('D', 'bid-2', 'std')))); // 2026-11-16 C 已接入 → 非法账号用 D
  // ── 2026-11-17 作者令⑦/⑥：libId 恒必填（libIn=否 也必填）+ label 可留空 ──
  check('libId required even when libIn=false', () => {
    const e4 = entry('B', 'bid-4', 'std'); e4.libIn = false; e4.libId = '';
    assert.match(String(sets.validateBSet(e4, [])), /libId/);
  });
  check('wechat uses existing products and does not require ingest prices', () => {
    const row = { ...entry('B', 'bid-5', 'std'), route: 'wechat', libIn: true,
      ingestPrices: { chapter: '1', max: '20', min: '9.9', suggest: '9.9' } };
    assert.equal(sets.validateBSet(row), null);
    assert.equal(sets.validateBSet({ ...row, libIn: false, ingestPrices: null }), null);
    assert.match(sets.validateBSet({ ...row, libIn: false, ingestPrices: null, libId: '' }), /商品库ID/);
    assert.equal(sets.validateBSet({ ...row, ingestPrices: null }), null);
    assert.match(sets.validateBSet({ ...row, route: 'douyin', ingestPrices: { ...row.ingestPrices, suggest: '21' } }), /最大充值/);
    assert.equal(sets.validateBSet({ ...row, route: 'douyin', libIn: false, ingestPrices: null }), null);
  });
  check('label optional since 2026-11-17', () => {
    const e5 = entry('B', 'bid-5', 'std'); delete e5.label;
    assert.equal(sets.validateBSet(e5, []), null);
  });
  check('L1_LOGIN_* overrides档凭据', () => {
    process.env.ACCOUNT = 'B'; process.env.L1_ACC_SET = 'bid-2'; process.env.L1_CHAIN = 'std';
    process.env.L1_LOGIN_ACCOUNT = 'ov-user'; process.env.L1_LOGIN_PASSWORD = 'ov-pass';
    const got = sets.bSetLoginCred('七猫', 'B');
    delete process.env.L1_LOGIN_ACCOUNT; delete process.env.L1_LOGIN_PASSWORD;
    assert.deepEqual(got, { account: 'ov-user', password: 'ov-pass' });
  });
  check('invalid save leaves bytes intact', () => assert.deepEqual(fs.readFileSync(process.env.ACC_SETS_FILE), before));
  check('delete A only', () => { sets.accSetsSave(null, { deleteId: 'bid-2', acc: 'A' }); assert.equal(sets.bSetOf('bid-2', 'A'), null); assert.equal(sets.bSetOf('bid-2', 'B').acc, 'B'); });
  check('original can be edited as a regular configuration', () => {
    const original = entry('A', 'bid-1', 'std');
    original.chanSfx = '-aorig'; // Deleted bid-2's suffix remains reserved.
    original.builtin = true; // untrusted client flag must never bypass execution
    sets.accSetsSave(original);
    assert.equal(sets.bSetOf('bid-1', 'A').builtin, undefined);
    assert.equal(sets.bSetsList('A', 'std').filter(x => x.id === 'bid-1').length, 1);
    process.env.ACCOUNT = 'A'; process.env.L1_ACC_SET = 'bid-1'; process.env.L1_CHAIN = 'std';
    assert.equal(sets.bSetActive('A', 'std').pool.length, 1);
    assert.equal(sets.bSetLoginCred('七猫', 'A').account, 'fixture-account');
    assert.equal(sets.bSetOf('bid-1', 'B').builtin, true);
  });
  check('saved configuration cannot switch chains', () => {
    const original = entry('A', 'bid-1', 'nb');
    assert.throws(() => sets.accSetsSave(original), /不可更换链类型/);
  });
  check('original deletion persists and remains account scoped', () => {
    const extra = entry('A', 'bid-3', 'std'); extra.chanSfx = '-a3'; sets.accSetsSave(extra);
    sets.accSetsSave(null, { deleteId: 'bid-1', acc: 'A' });
    sets.accSetsReload();
    assert.equal(sets.bSetOf('bid-1', 'A'), null);
    assert(!sets.bSetsList('A', 'std').some(x => x.id === 'bid-1'));
    assert.equal(sets.bSetOf('bid-1', 'B').builtin, true);
    sets.accSetsSave(null, { deleteId: 'bid-3', acc: 'A' });
    assert.deepEqual(sets.bSetsList('A','std'), []);
    assert.throws(() => sets.accSetsSave(null, { deleteId: 'bid-1', acc: 'A' }), /不存在/);
  });
  check('unedited original can be deleted without returning after reload', () => {
    sets.accSetsSave(null, { deleteId: 'bid-1', acc: 'B' });
    sets.accSetsReload();
    assert.equal(sets.bSetOf('bid-1', 'B'), null);
    assert(!sets.bSetsList('B', 'std').some(x => x.id === 'bid-1'));
  });
  check('NB replacement can be deleted without affecting the original NB', () => {
    const replacement = entry('A', 'nbid-2', 'nb'); replacement.chanSfx = '-an2'; sets.accSetsSave(replacement);
    sets.accSetsSave(null, { deleteId: 'nbid-2', acc: 'A' });
    assert(sets.bSetOf('nbid-1','A','nb'));
  });

  const rotate = await import('./cl-acc-rotate.mjs');
  delete process.env.CL_ACC_POOL;
  delete process.env.CL_ACC_LEDGER;
  for (const acc of ['A', 'B']) {
    const identity = sets.bSetOf('nbid-1',acc).instanceId;
    check(acc + ' selected NB pool path', () => assert.match(rotate.resolvePaths(acc, 'nbid-1', { dir: temp }).pool, new RegExp('acc-set-pool-' + acc.toLowerCase() + '-' + identity + '-[a-f0-9]{64}\\.json$')));
    check(acc + ' selected NB ledger path', () => assert.match(rotate.resolvePaths(acc, 'nbid-1', { dir: temp }).ledger, new RegExp('cl-acc-ledger-' + acc.toLowerCase() + '-' + identity + '\\.json$')));
  }
  process.env.CL_ACC_POOL = path.join(temp, 'pool.json');
  process.env.CL_ACC_LEDGER = path.join(temp, 'ledger.json');
  fs.writeFileSync(process.env.CL_ACC_POOL, JSON.stringify(entry('A', 'nbid-1', 'nb').pool));
  process.env.ACCOUNT = 'A';
  process.env.CL_ACC_SET = 'nbid-1';
  check('NB preview does not write ledger', () => { assert(rotate.preview('A', 'nbid-1')); assert(!fs.existsSync(process.env.CL_ACC_LEDGER)); });
  check('NB rotate consumes once', () => { assert(rotate.claim('fixture book', 'A', 'nbid-1')); assert.equal(rotate.preview('A', 'nbid-1'), null); });
  check('NB reuse loops within pool', () => { const a = rotate.claimCycle('fixture one', 'A', 'nbid-1'); const b = rotate.claimCycle('fixture two', 'A', 'nbid-1'); assert.equal(a.id, b.id); });
  check('credential-only tiers can be selected but require platform initialization before execution', () => {
    const draft = { ...entry('A','bid-90','std'), chanSfx:'-b90', loginName:'七猫主账号',
      loginPlatforms:{ 七猫:{account:'fixture-saved',password:'fixture-secret'} }, loginSystems:{ cl:{account:'fixture-cl-plan',password:'fixture-secret'} } };
    draft.deliveryPreset = {operatorName:'测试投手',fixedBid:'13.25',dailyBudget:'800'};
    sets.accSetsSave(draft, { expectedRevision:'new', credentialsOnly:true });
    const saved = sets.bSetOf(draft.id, 'A', 'std');
    assert.equal(saved.loginName, '七猫主账号');
    assert.deepEqual(saved.deliveryPreset, {operatorName:'测试投手'});
    assert.deepEqual(saved.plats, {});
    assert.equal(saved.loginSystems.cl.account, 'fixture-cl-plan');
    assert.equal(sets.systemLoginConfigured(saved, 'cl'), false);
    assert.equal(sets.platformLoginConfigured(saved,'七猫'),false);
    assert.equal(sets.bSetOf(draft.id,'B','std'),null);
    const initialized = { ...saved, plats:{ 七猫:{...draft.plats.七猫,...saved.loginPlatforms.七猫} } };
    sets.accSetsSave(initialized, {expectedRevision:saved.revision,platformOnly:'七猫'});
    const ready = sets.bSetOf(draft.id,'A','std');
    assert.equal(sets.platformLoginConfigured(ready,'七猫'),true);
    assert.equal(ready.l1Only,undefined);
    assert.match(sets.validateBSet({...ready,l1Only:true,libId:''}),/商品库ID/);
    assert.deepEqual(ready.deliveryPreset,saved.deliveryPreset);
    assert.equal(ready.loginSystems.cl.account,'fixture-cl-plan');
    sets.accSetsSave({ ...ready, chanSfx:'-renamed90', loginName:'七猫新名称', loginPlatforms:{ 七猫:{account:'other-fixture',password:'fixture-secret'} } }, {expectedRevision:ready.revision,credentialsOnly:true});
    const updated = sets.bSetOf(draft.id,'A','std');
    assert.equal(updated.chanSfx,'-renamed90');
    assert.equal(updated.loginName,'七猫新名称');
    assert.equal(sets.platformLoginConfigured(updated,'七猫'),false);
    const settings = { ...updated, name:'常规-微小', edan:'微小', libId:'000000000456' };
    sets.accSetsSave(settings, { expectedRevision:updated.revision, credentialsOnly:true });
    const configured = sets.bSetOf(draft.id,'A','std');
    assert.equal(configured.edan,'微小');
    assert.equal(configured.libId,'');
    assert.equal(configured.pendingLibId,'000000000456');
    assert.deepEqual(configured.plats,updated.plats);
    assert.throws(() => sets.accSetsSave({ ...settings, libId:'invalid' }, {
      expectedRevision:configured.revision, credentialsOnly:true,
    }), /商品库 ID/);
    const naming = { ...settings, namingEdan:'自定义-A' };
    sets.accSetsSave(naming, { expectedRevision:configured.revision, credentialsOnly:true });
    const custom = sets.bSetOf(draft.id,'A','std');
    assert.equal(custom.namingEdan,'自定义-A');
    assert.equal(custom.edan,configured.edan);
    assert.throws(() => sets.accSetsSave({ ...naming, namingEdan:'错误-FG值' }, {
      expectedRevision:custom.revision, credentialsOnly:true,
    }), /命名码 E 段/);
  });
  check('customer account can switch a saved legacy route to WeChat and back', () => {
    const old = sets.bSetOf('bid-90','A');
    const request = { ...old, route:'wechat', libIn:true, namingEdan:'微小',
      ingestPrices:{chapter:'1',min:'9.9',suggest:'9.9',max:'20'} };
    assert.equal(sets.validateBSet({ ...request, libIn:false, ingestPrices:undefined }, [], {credentialsOnly:true}), null);
    assert.equal(sets.validateBSet({ ...request, ingestPrices:undefined }, [], {credentialsOnly:true}), null);
    assert.equal(sets.bSetOf('bid-90','A').revision,old.revision);
    sets.accSetsSave(request, {expectedRevision:old.revision, credentialsOnly:true, customer:true});
    const wx = sets.bSetOf('bid-90','A');
    assert.equal(wx.route,'wechat');
    assert.equal(wx.libIn,false);
    assert.equal(wx.instanceId,old.instanceId);
    assert.deepEqual(wx.loginPlatforms,old.loginPlatforms);
    assert.deepEqual(wx.plats,{});
    assert.equal(wx.templateBindings,undefined);
    assert.deepEqual(wx.inactiveRouteSettings.douyin.plats,old.plats);
    sets.accSetsSave({...wx,route:'douyin',libIn:false,namingEdan:'抖小'}, {
      expectedRevision:wx.revision, credentialsOnly:true, customer:true,
    });
    const dy = sets.bSetOf('bid-90','A');
    assert.equal(dy.route,'douyin');
    assert.equal(dy.libIn,false);
    assert.deepEqual(dy.plats,{});
    assert.deepEqual(dy.inactiveRouteSettings.douyin.plats,old.plats);
  });
  check('CID identity uses only the sorted advertiser IDs inside the parent BID', () => {
    const base = sets.bSetOf('bid-90','A');
    sets.accSetsSave({...base,loginSystems:{...base.loginSystems,ocean:{account:'fixture-ocean',password:'fixture'}}},
      {expectedRevision:base.revision,credentialsOnly:true});
    const saveCid = (pool,cidName) => {
      const bid = sets.bSetOf('bid-90','A');
      sets.accSetsSave({...bid,pool,cidName},{expectedRevision:bid.revision,cidOnly:true});
      return sets.bSetOf('bid-90','A');
    };
    const one = {id:'123456',name:'One'}, two = {id:'234567',name:'Two'};
    const first = saveCid([one,two],' 首投组 ');
    assert.equal(first.cids[0].name,'首投组');
    const again = saveCid([two,{...one,name:'Renamed'}]);
    assert.equal(again.cids.length,1);
    assert.equal(again.cids[0].identity,first.cids[0].identity);
    assert.equal(again.cids[0].name,'首投组');
    const rename=(name,revision)=>sets.accSetsSave({id:base.id,acc:base.acc,cidName:name},{expectedRevision:revision,customer:true,renameCid:'cid-1'});
    assert.throws(()=>rename('无效','old-revision'),/revision-conflict/);
    assert.throws(()=>rename('a'.repeat(33),again.revision),/32/);
    rename('微大一组',again.revision);
    const renamed=sets.bSetOf(base.id,base.acc);
    assert.deepEqual(renamed.cids[0],{...JSON.parse(JSON.stringify(again.cids[0])),name:'微大一组'});
    for (const digest of [executionDigest,linkDigest]) {
      assert.equal(digest(deliveryCidEntry(renamed,'cid-1'),'七猫'),digest(deliveryCidEntry(again,'cid-1'),'七猫'));
    }
    rename('',renamed.revision);
    assert.equal(sets.bSetOf(base.id,base.acc).cids[0].name,'');
    const second = saveCid([one]);
    assert.deepEqual(second.cids.map(group=>group.id),['cid-1','cid-2']);
    assert.deepEqual(second.pool,base.pool);
    const remove = (ids, revision) => sets.accSetsSave({id:base.id,acc:base.acc},
      {deleteCids:ids,expectedRevision:revision,customer:true});
    assert.throws(() => remove(['cid-2'], first.revision), /revision-conflict/);
    assert.throws(() => remove(['cid-1','cid-99'], second.revision), /CID 列表已变化/);
    remove(['cid-2'], second.revision);
    const third = saveCid([two]);
    assert.deepEqual(third.cids.map(group=>group.id), ['cid-1','cid-3']);
    assert.equal(third.cids[0].identity, first.cids[0].identity);
    remove(['cid-1','cid-3'], third.revision);
    const fourth = saveCid([one,two]);
    assert.deepEqual(fourth.cids.map(group=>group.id), ['cid-4']);
    assert.notEqual(fourth.cids[0].identity, first.cids[0].identity);
    assert.deepEqual(fourth.pool, base.pool);
    assert.throws(() => saveCid(Array.from({length:51},(_,i)=>({id:String(100000+i),name:'Advertiser '+i}))),/50/);
  });
  check('L1 seed preference is verified, editable, retained per BID and cleared on deletion', () => {
    const current=()=>sets.bSetOf('bid-90','A');
    const save=(data,options)=>sets.accSetsSave({...current(),...data},{expectedRevision:current().revision,customer:true,...options});
    save({route:'wechat',libIn:false,namingEdan:'微小'},{credentialsOnly:true});
    const group=number=>({id:String(number),name:'seed fixture'});
    save({pool:[group(345678)]},{cidOnly:true,setOrangeSeed:true});
    const first=current().orangeSeedCid;
    assert.equal(current().cids.find(item=>item.id===first).pool[0].id,'345678');
    assert.throws(()=>save({},{orangeSeedCid:'cid-4'}),/单账户/);
    save({pool:[group(456789)]},{cidOnly:true,setOrangeSeed:true});
    assert.notEqual(current().orangeSeedCid,first);
    save({},{orangeSeedCid:first});
    assert.equal(current().orangeSeedCid,first);
    save({},{deleteCids:[first]});assert.equal(current().orangeSeedCid,undefined);
  });
  check('last NB tier can be deleted, retires its ID and leaves other accounts intact', () => {
    sets.accSetsSave(null,{deleteId:'nbid-1',acc:'A'});
    assert.deepEqual(sets.bSetsList('A','nb'), []);
    assert(sets.bSetOf('nbid-1','B','nb'));
    assert(sets.accSetReservations('A').retiredIds.includes('nbid-1'));
  });
  console.log(JSON.stringify({ ok: true, checks, platform: process.platform, isolated: true, businessRequests: 0 }));
} finally {
  if (originalAccount === undefined) delete process.env.ACCOUNT; else process.env.ACCOUNT = originalAccount;
  fs.rmSync(temp, { recursive: true, force: true });
}
