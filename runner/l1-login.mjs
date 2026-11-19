#!/usr/bin/env node
// runner/l1-login.mjs —— L1 登录态探/刷统一跑手（2026-11-16 作者令①②③：jz1 登录缓存条 / 一键刷新缓存 / 备书命中闸的执行体）
//
// 用法: node runner/l1-login.mjs <probe|refresh> <jz|dz|qm|zh|fq|sw|ga|fh> [--acc A|B|C]
//   acc 缺省取 env.ACCOUNT，再缺 B（机器1 缺省账）。
//   probe  = 零业务写入探登录态（尽量轻：zh/ga 走 login-heal --dry 不填登；dz/fq 走只读枚举档；
//            sw=平台既有探针 SW_LOGIN_PROBE（死会话免登自愈属平台既有语义，清 nds 域存储非业务写）；
//            qm 例外=其最清晰判活入口就是 qm-env（自带「登录判定 + 掉登自动填登」，填登只在掉登时发生=授权内动作，
//            且顺手回写 qm-env 材料缓存 → 探活即续期，正是本功能要的）。
//   refresh= 刷：自动组（dz/qm/zh/ga/fq/sw）跑平台既有「登录判定+自动填登/自愈」例程——
//            活着=会话触碰续期+材料缓存回写，死了=静默重登；自动组仍失败 → needHuman（由 panel 拉有头）。
//            人工组：jz=跑 jz-login-qr 导航扫码页+等扫+回填票据（超时=已开窗待扫）；fh=探后 needHuman（panel 拉有头）。
//
// 契约: stdout **末行单 JSON** {ok,mode,pkey,acc,alive,needHuman,na?,ports?:number[],detail,ms}；进度日志一律 stderr 禁混 stdout。
// 退出: 0=活/刷成/不适用(na) · 3=登录态死（probe=未命中待处置；refresh=已尽力+已开窗待人工） · 2=用法/环境错（JSON ok:false）
//
// 纪律（红线不豁免）：
//   ① 零业务写入——绝不碰建链/改价/入库/存策略等写接口；探针只读判活。
//   ② 端口**一个一个拉**（ensure 串行，禁并行拉起——作者令「系统得一个一个拉」）。
//   ③ 子进程异常/超时如实进 detail 呈报，禁编造禁换路重试（同铁规 1 语义：detail 带 exit+stderr 尾）。
//   ④ 需人工登录 → needHuman:true + ports，panel 负责 portOp('headed') 拉有头（jz 例外：本文件直跑 jz-login-qr 开扫码窗）。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { portsFor } from './account.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const T0 = Date.now();
const argv = process.argv.slice(2);
const MODE = String(argv[0] || '');
const PLAT = String(argv[1] || '');
const _ai = argv.indexOf('--acc');
const ACC = String((_ai >= 0 && argv[_ai + 1]) || process.env.ACCOUNT || 'B').toUpperCase();

const PLATS = ['jz', 'dz', 'qm', 'zh', 'fq', 'sw', 'ga', 'fh'];
const out = o => console.log(JSON.stringify({ ms: Date.now() - T0, mode: MODE, pkey: PLAT, acc: ACC, ...o }));
const die2 = d => { console.error(String(d)); out({ ok: false, detail: String(d) }); process.exit(2); };
const tail = r => String((r && (r.se || r.so)) || '').trim().slice(-260);
const lastJson = s => {
  const ls = String(s || '').trim().split('\n');
  for (let i = ls.length - 1; i >= 0; i--) { try { const j = JSON.parse(ls[i]); if (j && typeof j === 'object') return j; } catch { /* 上溯 */ } }
  return null;
};
const R = f => path.join(HERE, f);

if (MODE !== 'probe' && MODE !== 'refresh') die2('用法: node runner/l1-login.mjs <probe|refresh> <jz|dz|qm|zh|fq|sw|ga|fh> [--acc A|B|C]');
if (!PLATS.includes(PLAT)) die2(`未知平台「${PLAT}」（可选: ${PLATS.join('/')}）`);
if (!['A', 'B', 'C'].includes(ACC)) die2(`账号只认 A/B/C（收到 ${ACC}）`);

// ── 子跑手执行器（process.execPath 跑 .mjs 免 PATH 依赖；管道收集、超时 SIGKILL、禁继承 stdio 防混 stdout）──
function runNode(file, args, env, timeoutMs) {
  return new Promise(res => {
    const ch = spawn(process.execPath, [file, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let so = '', se = '';
    const tm = setTimeout(() => { try { ch.kill('SIGKILL'); } catch { /* 已死 */ } res({ code: -9, so, se: se + `\n[timeout] ${timeoutMs}ms 被杀` }); }, timeoutMs);
    ch.stdout.on('data', b => { so += b; if (so.length > 4e5) so = so.slice(-2e5); });
    ch.stderr.on('data', b => { se += b; if (se.length > 4e5) se = se.slice(-2e5); });
    ch.on('close', c => { clearTimeout(tm); res({ code: c, so, se }); });
    ch.on('error', e => { clearTimeout(tm); res({ code: -1, so, se: se + '\n' + String((e && e.message) || e) }); });
  });
}
const portUp = async p => {
  try { const r = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: AbortSignal.timeout(2500) }); return !!r.ok; } catch { return false; }
};
// 端口一个一个拉（串行 ensure，拉完复探；DOWN 才拉、UP 不动）
async function ensurePorts(ports) {
  const down = [];
  for (const p of ports) if (!(await portUp(p))) down.push(p);
  if (!down.length) return { ok: true };
  console.error(`[l1c] 端口未起 ${down.join(',')} → 串行 ensure-port`);
  for (const p of down) {
    const r = await runNode(R('ensure-port.mjs'), [String(p)], {}, 150000);
    if (r.code !== 0) console.error(`[l1c] ensure-port ${p} exit ${r.code}: ${tail(r)}`);
  }
  const still = [];
  for (const p of ports) if (!(await portUp(p))) still.push(p);
  return { ok: !still.length, down: still };
}
const envOf = extra => ({ ACCOUNT: ACC, ...extra });

// ── 平台分派（probe / refresh 各自实现；共同约定见文件头契约）──────────────────────────
async function doProbe() {
  switch (PLAT) {
    case 'jz': {
      return {ok:true,alive:false,needHuman:true,error:'jz-login-test-required',ports:[],detail:'九州缓存须通过面板已保存账户档的原业务会话核验；请在账户档测试登录并保存，CLI不读取旧config、不另开扫码窗口'};
    }
    case 'dz': {
      const ports = portsFor('dz', ACC) || [];
      if (!ports.length) return { ok: false, detail: `点众无端口配置（acc=${ACC}）` };
      const e = await ensurePorts(ports);
      if (!e.ok) return { ok: false, detail: `点众端口未起：${(e.down || []).join(',')}（ensure-port 失败）` };
      const dead = [], errs = [];
      for (const p of ports) { // 每口独立探（DZ_LIST_ACCT=只读枚举绑定账号，401/登录页=exit 3）
        const r = await runNode(R('dz-run1.mjs'), [], envOf({ DZ_LIST_ACCT: '1', DZ_PORT: String(p) }), 75000);
        if (r.code === 0) continue;
        if (r.code === 3) dead.push(p); else errs.push(`口${p} exit ${r.code}: ${tail(r)}`);
      }
      if (dead.length) return { ok: true, alive: false, needHuman: false, ports: dead, detail: `点众口 ${dead.join('/')} 登录态死${errs.length ? '；' + errs.join('；') : ''}` };
      if (errs.length) return { ok: false, detail: `点众探针异常：${errs.join('；')}` };
      return { ok: true, alive: true, detail: `点众 ${ports.join('/')} 登录态 OK` };
    }
    case 'qm': {
      const port = (portsFor('qm', ACC) || [])[0];
      if (!port) return { ok: false, detail: `七猫无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `七猫端口 ${port} 未起（ensure-port 失败）` };
      // qm-env = 最清晰判活入口（登录判定→掉登自动填登→回写 qm-env 缓存）；exit 0=活 3=填登失败 2/4=环境/选择器
      const r = await runNode(R('qm-env.mjs'), [], envOf({ QM_PORT: String(port) }), 180000);
      if (r.code === 0) return { ok: true, alive: true, detail: `七猫登录态 OK（qm-env 判活，材料缓存已回写）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: false, detail: `七猫登录死且自动填登失败：${tail(r)}` };
      return { ok: false, detail: `qm-env exit ${r.code}：${tail(r)}` };
    }
    case 'zh': case 'ga': {
      const pkey = PLAT === 'zh' ? 'zh' : 'gaia', healKey = PLAT === 'zh' ? 'zhihu' : 'gaia';
      const port = (portsFor(pkey, ACC) || [])[0];
      if (!port) return { ok: false, detail: `${PLAT} 无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `${PLAT} 端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('login-heal.mjs'), [String(port), healKey, '--dry'], envOf({}), 75000);
      const j = lastJson(r.se) || lastJson(r.so); // --dry 的 JSON 打在 stderr
      if (r.code === 0 && j && typeof j.loggedIn === 'boolean') {
        return { ok: true, alive: j.loggedIn, needHuman: false, detail: j.loggedIn ? `${PLAT} 登录态 OK（login-heal --dry 零写入探针）` : `${PLAT} 登录态死（login-heal --dry 零写入探针）` };
      }
      return { ok: false, detail: `login-heal --dry exit ${r.code}：${tail(r)}` };
    }
    case 'fq': {
      const port = (portsFor('fq', ACC) || [])[0];
      if (!port) return { ok: false, detail: `番茄无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `番茄端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('fq-api.mjs'), [], envOf({ FQ_LIST_TPL: '1', FQ_PORT: String(port) }), 150000);
      if (r.code === 0) return { ok: true, alive: true, detail: '番茄登录态 OK（FQ_LIST_TPL 只读枚举+守卫过）' };
      if (r.code === 3) return { ok: true, alive: false, needHuman: false, detail: `番茄登录态死（守卫/4001）：${tail(r)}` };
      return { ok: false, detail: `fq-api(FQ_LIST_TPL) exit ${r.code}：${tail(r)}` };
    }
    case 'sw': {
      const port = (portsFor('sw', ACC) || [])[0];
      if (!port) return { ok: false, detail: `边锋无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `边锋端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('sw-api.mjs'), [], envOf({ SW_LOGIN_PROBE: '1' }), 180000);
      if (r.code === 0) return { ok: true, alive: true, detail: `边锋登录态 OK（SW_LOGIN_PROBE 自愈链过，sw-auth 已回写）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: false, detail: `边锋免登自愈失败（疑出网 IP 变更，需 code-login 短信）：${tail(r)}` };
      return { ok: false, detail: `sw-api(SW_LOGIN_PROBE) exit ${r.code}：${tail(r)}` };
    }
    case 'fh': {
      const port = (portsFor('fh', ACC) || [])[0] || 9298;
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `凤凰端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('fh-api.mjs'), [], envOf({ FH_LOGIN_PROBE: '1', FH_PORT: String(port) }), 120000);
      if (r.code === 0) return { ok: true, alive: true, detail: `凤凰登录态 OK（${(lastJson(r.so) && lastJson(r.so).detail) || '列表接口通'}）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: false, ports: [port], detail: `凤凰登录态死（列表接口弹回登录页）：${tail(r)}` };
      if (r.code === 4) return { ok: false, detail: `凤凰参数/模板缺（请核本机账户池与登录会话）：${tail(r)}` };
      return { ok: false, detail: `fh-api(FH_LOGIN_PROBE) exit ${r.code}：${tail(r)}` };
    }
  }
  return { ok: false, detail: `未实现平台 ${PLAT}` };
}

async function doRefresh() {
  switch (PLAT) {
    case 'jz': {
      return {ok:true,alive:false,needHuman:true,error:'jz-login-test-required',ports:[],detail:'九州缓存须通过面板已保存账户档的原业务会话核验；请在账户档测试登录并保存，CLI不读取旧config、不另开扫码窗口'};
    }
    case 'dz': {
      const ports = portsFor('dz', ACC) || [];
      if (!ports.length) return { ok: false, detail: `点众无端口配置（acc=${ACC}）` };
      const e = await ensurePorts(ports);
      if (!e.ok) return { ok: false, detail: `点众端口未起：${(e.down || []).join(',')}` };
      const r = await runNode(R('dz-run1.mjs'), [], envOf({ DZ_LOGIN_ONLY: '1' }), 240000);
      if (r.code === 0) return { ok: true, alive: true, detail: (lastJson(r.so) && lastJson(r.so).detail) || `点众 ${ports.join('/')} 登录态 OK（逐槽 ensureLogin 续期）` };
      const loginish = /登录失败|登录框未找到|落登录页|仍停登录页/.test(String(r.se));
      const j = lastJson(r.so);
      // 2026-11-19 作者令：环境未就绪（端口/Chrome/CDP）单独成因——不误判 needHuman（拉有头也没用），交 panel 分类+自动重试一次
      if ((j && j.error === 'env-not-ready') || /env-not-ready|ERR_INVALID_URL|端口未就绪|端口 null|仍不可达|ensure-port/.test(String(r.se))) {
        return { ok: false, error: 'env-not-ready', detail: (j && j.detail) || `dz-run1 环境未就绪：${tail(r)}`, ports, needHuman: false };
      }
      if (r.code === 3 || (r.code === 2 && loginish)) {
        return { ok: true, alive: false, needHuman: true, ports: (j && j.ports) || ports, detail: `点众自动填登未全过（可能滑块/账密）：${(j && j.detail) || tail(r)}` };
      }
      return { ok: false, detail: `dz-run1(DZ_LOGIN_ONLY) exit ${r.code}：${tail(r)}` };
    }
    case 'qm': {
      const port = (portsFor('qm', ACC) || [])[0];
      if (!port) return { ok: false, detail: `七猫无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `七猫端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('qm-env.mjs'), [], envOf({ QM_PORT: String(port) }), 180000);
      if (r.code === 0) return { ok: true, alive: true, detail: `七猫刷成（qm-env 判活/填登 + 材料缓存回写，口 ${port}）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: true, ports: [port], detail: `七猫自动填登失败（滑块/账密？）：${tail(r)}` };
      return { ok: false, detail: `qm-env exit ${r.code}：${tail(r)}` };
    }
    case 'zh': case 'ga': {
      const pkey = PLAT === 'zh' ? 'zh' : 'gaia', healKey = PLAT === 'zh' ? 'zhihu' : 'gaia';
      const port = (portsFor(pkey, ACC) || [])[0];
      if (!port) return { ok: false, detail: `${PLAT} 无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `${PLAT} 端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('login-heal.mjs'), [String(port), healKey], envOf({}), 120000);
      if (r.code === 0) {
        const h = lastJson(r.se) || lastJson(r.so) || {};
        return { ok: true, alive: true, detail: `${PLAT} 刷成（${h.detail === 'already-logged-in' ? '已登录·会话触碰续期' : h.detail || '登录完成'}）` };
      }
      if (/开临时 tab 失败|ws-connect-fail/.test(String(r.se))) return { ok: false, detail: `login-heal 环境失败：${tail(r)}` };
      return { ok: true, alive: false, needHuman: true, ports: [port], detail: `${PLAT} 自动填登失败（滑块/验证码/账密？）：${tail(r)}` };
    }
    case 'fq': {
      const port = (portsFor('fq', ACC) || [])[0];
      if (!port) return { ok: false, detail: `番茄无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `番茄端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('fq-create1.mjs'), [], envOf({ FQ_LOGIN_ONLY: '1', FQ_PORT: String(port) }), 240000);
      if (r.code === 0) return { ok: true, alive: true, detail: `番茄刷成（bootTab 登录守卫+4001 校验过，口 ${port}）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: true, ports: [port], detail: `番茄自动重登失败/无档凭据（L1_ACC_SET 两值齐才自愈）：${tail(r)}` };
      return { ok: false, detail: `fq-create1(FQ_LOGIN_ONLY) exit ${r.code}：${tail(r)}` };
    }
    case 'sw': {
      const port = (portsFor('sw', ACC) || [])[0];
      if (!port) return { ok: false, detail: `边锋无端口配置（acc=${ACC}）` };
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `边锋端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('sw-api.mjs'), [], envOf({ SW_LOGIN_PROBE: '1' }), 180000);
      if (r.code === 0) return { ok: true, alive: true, detail: `边锋刷成（SW_LOGIN_PROBE 自愈链 + sw-auth 回写，口 ${port}）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: true, ports: [port], detail: `边锋免登自愈失败（疑 IP 变更，需 code-login 短信）：${tail(r)}` };
      return { ok: false, detail: `sw-api(SW_LOGIN_PROBE) exit ${r.code}：${tail(r)}` };
    }
    case 'fh': {
      const port = (portsFor('fh', ACC) || [])[0] || 9298;
      const e = await ensurePorts([port]);
      if (!e.ok) return { ok: false, detail: `凤凰端口 ${port} 未起（ensure-port 失败）` };
      const r = await runNode(R('fh-api.mjs'), [], envOf({ FH_LOGIN_PROBE: '1', FH_PORT: String(port) }), 120000);
      if (r.code === 0) return { ok: true, alive: true, detail: `凤凰登录态 OK（${(lastJson(r.so) && lastJson(r.so).detail) || '列表接口通'}）` };
      if (r.code === 3) return { ok: true, alive: false, needHuman: true, ports: [port], detail: `凤凰登录态死（禁自动填登令 → 已留探针窗，请在有头窗输验证码完成登录，口 ${port}）：${tail(r)}` };
      if (r.code === 4) return { ok: false, detail: `凤凰参数/模板缺（请核本机账户池与登录会话）：${tail(r)}` };
      return { ok: false, detail: `fh-api(FH_LOGIN_PROBE) exit ${r.code}：${tail(r)}` };
    }
  }
  return { ok: false, detail: `未实现平台 ${PLAT}` };
}

try {
  const r = MODE === 'probe' ? await doProbe() : await doRefresh();
  out(r);
  process.exit(r.ok === false ? 2 : (r.alive ? 0 : 3));
} catch (e) {
  out({ ok: false, detail: 'l1-login 崩溃: ' + String((e && e.stack) || e).slice(0, 400) });
  process.exit(2);
}
