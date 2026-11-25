// runner/keepalive-selftest.mjs —— 规则1/2/3 落码结构断言（spec §5；plan T8）
//   panel.mjs 5000+ 行 import 面过大（vm 拆分会拖入 server/DB 全依赖）→ 按 plan 预授权降级：
//   ① 状态机纯逻辑无法独立运行的部分 → 源码结构断言（锚点唯一性 + 分支次序 + 禁手写枚举）
//   ② 复核分发动态比对 probe-session-guard hosts 键集（防漂移，评审 #3/#附注3）
//   用法: node runner/keepalive-selftest.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

let checks = 0;
const check = (cond, label) => { assert.ok(cond, label); checks++; };
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const panel = read('./panel/panel.mjs');
const jz1 = read('./panel/jz1.html');
const jzs = read('./jz-session.mjs');
const guard = read('./probe-session-guard.mjs');

// A retained Ocean Engine background browser can have a live port but no page targets.
{
  const src = panel.slice(panel.indexOf('async function prepareVisibleBrowser'), panel.indexOf('async function reopenSavedBrowser'));
  const record = {plat:'巨量', port:9123, profile:'fixture', form:'headless'};
  let alive = true, owns = true, closes = 0, reopens = 0, ownerChanges = false;
  const prepare = vm.runInNewContext(src+';prepareVisibleBrowser', {
    ownsLoginTestProcess: async () => owns,
    loginTestAlive: async () => alive,
    connectSessionPage: async () => { throw Error('session-page-missing'); },
    connectSessionBrowser: async port => {
      assert.equal(port,record.port);
      if (ownerChanges) owns = false;
      return {send:async method => {assert.equal(method,'Browser.close');closes++;alive=false;}, close(){}};
    },
    reopenSavedBrowser: async (key,r,headed) => {
      assert.equal(key,'original');assert.equal(r,record);assert.equal(headed,true);assert.equal(alive,false);reopens++;
    },
    setTimeout,
  });
  await prepare('original',record);
  check(closes===1 && reopens===1, '巨量无页面时用浏览器端点关闭，再用原档有头重开');
  alive=true;ownerChanges=true;
  await assert.rejects(prepare('original',record), /session-process-changed/);
  await prepare('original',record);
  check(closes===1 && reopens===1, '连接期间进程变更或端口属于其他进程时保留现场');
  owns=true;record.form='headed';
  await prepare('original',record);
  check(closes===1 && reopens===1, '已有有头窗口不重启');
}

// ── 规则1 · 保活巡检结构（panel.mjs）────────────────────────────────
check(panel.includes('function keepAlivePass'), '1a keepAlivePass 存在');
check(panel.includes("mode !== 'human'"), '1b 只巡 human 组（automatic 自愈不入巡）');
check(panel.includes('KEEPALIVE_MS') && /KEEPALIVE_MS > 0/.test(panel), '1c KEEPALIVE_MS=0 关闭位存在');
check(panel.includes('KA_COOLDOWN_MS = 10 * 60 * 1000'), '1d 10min 冷却常量');
check(panel.includes('KA_MAX_MISS = 3'), '1e 3 次放弃常量');
check(panel.includes('keepalive-giveup') && panel.includes('stale 回执不复活'), '1f giveup/stale 日志在');
check(panel.includes("purpose: 'keepalive'"), '1g lease purpose=keepalive');
check(panel.includes('keepalive-login-lost') && panel.includes("'-noverify'"), '1h login-lost/noverify 分支在');
check(panel.includes('launchChrome(port, args)') && !/spawn\([^)]*chrome/i.test(panel.slice(panel.indexOf('keepaliveOne'), panel.indexOf('keepAlivePass'))), '1i 重拉只经 chromeCtl.launchChrome（本段无手搓 spawn）');
// 占口回退：listen(0) 取新口，且位于 keepAlivePass 段内
{
  const seg = panel.slice(panel.indexOf('async function keepaliveOne'), panel.indexOf('async function keepAlivePass'));
  check(seg.includes('listen(0') && seg.includes('EADDRINUSE'), '1j 占口 → listen(0) 随机新口回写（spec 步骤4）');
  check(seg.includes('releaseLease(lease)'), '1k lease finally 释放');  check(seg.includes('LOGIN_TEST_USES') && seg.includes('LOGIN_TEST_ACTIVE'), '1l 在用中跳过闸在');
  check(seg.includes('verifiedLoginTestSession(updated)'), '1m 复核走真源 verifiedLoginTestSession');
  check(!/plat\s*===\s*'九州'/.test(seg), '1n 复核分发禁手写平台枚举（走 catch unsupported 自动分发）');
}
// 首轮 60s + interval
check(/setTimeout\(\(\) => \{ keepAlivePass\(\)\.catch\(\(\) => \{\}\); \}, 60000\)/.test(panel), '1p 首轮 60s');
// stale 判据：createdAt < bootAt && 未见过 UP
check(panel.includes('record.createdAt < ka.bootAt && !ka.seenAlive.has(key)'), '1q stale 判据（评审#7）');

// ── 复核分发 vs hosts 键集（动态比对，防漂移；评审#附注3）────────────
{
  const m = guard.match(/const hosts=\{([^}]+)\}/);
  assert.ok(m, '3a probe-session-guard hosts 表可解析');
  const hostKeys = [...m[1].matchAll(/([一-龥]+):/g)].map(x => x[1]);
  check(hostKeys.length >= 8, `3b hosts 键数合理（${hostKeys.length}）`);
  // 每个 hosts 平台（宜阅走 verifiedHost 特判）都必须有重拉首页 URL，否则复活后复核找不到页 → 误报 login-lost
  const km = panel.match(/const KA_HOME = \{([\s\S]*?)\};/);
  assert.ok(km, '3c KA_HOME 存在');
  const homeKeys = [...km[1].matchAll(/'([一-龥]+)':/g)].map(x => x[1]);
  const missing = hostKeys.filter(h => h !== '宜阅' && !homeKeys.includes(h));
  check(missing.length === 0, `3d KA_HOME 覆盖全部 hosts 平台（缺=${missing.join(',')||'无'}；宜阅=verifiedHost 特判）`);
  check(panel.includes("record.plat === '宜阅' && record.verifiedHost"), '3e 宜阅 verifiedHost 特判在（pathname==/data）');
}

// ── 规则2 · 失败回收（panel.mjs testlogin 段）─────────────────────────
{
  const seg = panel.slice(panel.indexOf('const reclaimAllocated'), panel.indexOf("else if (op === 'probe')"));
  check(panel.includes('const reclaimAllocated'), '2a reclaimAllocated 定义在');
  check((panel.match(/await reclaimAllocated\(/g) || []).length >= 4, `2b 回收调用点 ≥4（实 ${ (panel.match(/await reclaimAllocated\(/g) || []).length }：spawn-fail/process-changed/auth-recheck/not-ok）`);
  check(seg.includes('some(r => r.profile === profile)'), '2c 已发布不碰（回执在册即跳过）');
  check(seg.includes('ownsLoginTestProcess(candidate)'), '2d 归属不符不碰');
  check(seg.includes('killPort(allocatedPort)'), '2e kill 本口');
}

// ── 规则3 · clearSession 次序 + 九州 pending + 前端接线 ──────────────
{
  const clearIdx = panel.indexOf('body.clearSession === true');
  const jzIdx = panel.indexOf("if (plat === '九州')");
  const bidIdx = panel.indexOf("error:'acc-set-required'}), MIME['.json']);\n          // 规则3");
  check(clearIdx > 0 && jzIdx > 0 && clearIdx < jzIdx, '3-1 clearSession 判位于九州判之前（评审#1 顺序修正）');
  check(panel.indexOf("error:'acc-set-required'}), MIME['.json']);") < clearIdx, '3-2 bid 闸仍在 clearSession 之前（前端必带 bid）');
  // jz1 前端
  check(jz1.includes('clearSession: true'), '3-3 前端更换账号发 clearSession');
  check(/clearSession: true, plat: p, slot/.test(jz1) && jz1.includes('bid: AF_DRAFT?.id'), '3-4 请求体带 bid+plat+slot（评审#1 前端侧）');
  {
    const chStart = jz1.indexOf('button[data-change-account]');
    const chEnd = jz1.indexOf("const bT = e.target.closest('button[data-login-test]')");
    const chBlock = jz1.slice(chStart, chEnd);
    check(chStart > 0 && chEnd > chStart, '3-5a change-account 块定位');
    check(chBlock.indexOf('clearSession: true') > -1 && chBlock.indexOf('clearSession: true') < chBlock.indexOf('delete AF_LOGIN_STATE[key]'), '3-5 先发后端再清本地闸（change-account 块内次序）');
  }
  // jz-session pending 修法（评审#2）
  check(jzs.includes('!records.has(key)'), '3-6 pending 死现场判 records 无该 key');
  check(jzs.includes('pendingJzSessions.delete(pendingKey);record=null;'), '3-7 删 pending 再重开（防非客户档死循环）');
  const pendingDelCount = (jzs.match(/pendingJzSessions\.delete\(pendingKey\)/g) || []).length;
  check(pendingDelCount >= 3, `3-8 pending 删除点 ≥3（实 ${pendingDelCount}）`);
}

// ── 红线：凭据/手搓进程/发布闸 ───────────────────────────────────────
{
  const kaSeg = panel.slice(panel.indexOf('const KEEPALIVE_MS'), panel.indexOf('const L1C_STATE'));
  check(!/LOGIN_TEST_PASS|password/i.test(kaSeg), 'r1 保活段无凭据变量（不读不传密码）');
  check(!/config.*\.json|require\(.*config/.test(kaSeg), 'r2 保活段不读 config');
  check(!/process\.spawn|spawnSync|execSync/.test(kaSeg), 'r3 保活段无子进程 spawn（launch 走 chromeCtl）');
  check(panel.includes('sessionResultReady') && panel.includes('verifiedLoginTestSession'), 'r4 发布闸真源仍在（未被改动语义）');
}

console.log(`PASS ${checks} assertions: keepalive/规则123 落码结构 + hosts 覆盖动态比对 + 红线（源码结构断言档）`);
