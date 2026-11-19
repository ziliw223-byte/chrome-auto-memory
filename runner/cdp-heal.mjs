// runner/cdp-heal.mjs —— CDP renderer 卡死探针 + 本机实例硬重启（2026-10-29 batch-20261029-1525-c RCA 根治）
// 病灶实锤（七猫 C 9310）：Chrome 浏览器进程活着（/json/version、/json/list 应答正常）但目标页 renderer 卡死
//   → Page.enable / Runtime.evaluate 90s 超时连环、重连重发仍死；网关 60s 巡检只探 /json/version 探不到，
//   常驻口被连环复用同一病实例（一次卡死连灭 17 本）。诊断证据：Runtime.evaluate '1' 10s 无响应 + free 正常（非 OOM）。
// 用法：import { probeRenderer, hardRestartPort, machineSnapshot, diagCdp } from './cdp-heal.mjs'
//   probeRenderer(port, { ms=8000, match='', target=null }) → boolean：对目标页发 Runtime.evaluate '1'，超时/无页/ws 错 = false
//     match=URL 子串（如 'qimao'）：优先探跑手真正要用的那个页签——不同 tab 可属不同 renderer 进程，探错页会假活
//     target=直接给目标页对象（2026-11-07 新增）：跑手自探时传自己将要连的那个 target，避免「探 A 页、连 B 页」假活
//   hardRestartPort(port) → { ok, msg }：closePort（SIGTERM→5s→SIGKILL，复用 ensure-port 导出）→ 等 DOWN → ensurePort 重拉 → 就绪判定
//   machineSnapshot() → 'load1=… load15=… MemAvailable=…MB SwapUsed=…MB'（读 /proc，失败回占位串；零平台分支）
//   diagCdp(port, {ms,match,target}) → 'channel=alive|dead <snapshot>'：**新开一条连接**探活 + 机器快照，
//     供 CDP 超时类错误判因——channel=dead=渲染进程/整机不响应；channel=alive=本跑手那条 ws 半开或该命令页内卡住
// 边界（防误用，改动纪律）：
//   1) 只准在「开跑前 / 无半程写入」处调用——重启丢的是页面内存态（登录态在持久 profile 不丢）；
//      建链等真写动作中途禁调（防半程状态丢失后重跑 = 重复写）。diagCdp/probeRenderer 只读，随时可用。
//   2) 远端哑代理模式（CHROME_AGENT 已设）不自动重启：返回 ok:false，调用方保持旧行为 exit 2 呈报。
//   3) 本文件零平台分支；目前接线 = qm-run1.mjs / qm-env.mjs 开跑前自愈（见各自「renderer 卡死自愈」块）
//      + cl-run4.mjs / cl-std-nb.mjs L4 开跑前就绪闸与超时判因（2026-11-07 作者令「根治 cdp-send-timeout:Runtime.evaluate」）。
import fs from 'node:fs';
import { ensurePort, closePort, probe } from './ensure-port.mjs';
import { startSpecFor } from './account.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export const probeRendererEx = async (port, opts = {}) => {
  const ms = +(opts.ms || 8000);
  const match = opts.match || '';
  let ws = null;
  try {
    let target = opts.target || null;                       // 2026-11-07：调用方指定目标页（跑手真正要连的那个）
    if (!target) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), ms);
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: ctl.signal })).json();
      clearTimeout(t);
      const pages = (Array.isArray(list) ? list : []).filter(x => x && x.type === 'page' && !String(x.url || '').startsWith('chrome://'));
      target = (match && pages.find(x => String(x.url || '').includes(match))) || pages[0];
    }
    if (!target) return { ok: false, reason: 'no-target' };
    ws = new WebSocket(target.webSocketDebuggerUrl);
    return await new Promise(res => {
      const to = setTimeout(() => res({ ok: false, reason: 'unresponsive' }), ms);
      ws.onopen = () => {
        ws.onmessage = e => { try { const m = JSON.parse(String(e.data)); if (m.id === 1) { clearTimeout(to); res({ ok: !m.error && !m.result?.exceptionDetails && m.result?.result?.value === 1, reason: !m.error && !m.result?.exceptionDetails && m.result?.result?.value === 1 ? 'ok' : 'unresponsive' }); } } catch {} };
        try { ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: '1', returnByValue: true } })); } catch { clearTimeout(to); res({ ok: false, reason: 'unresponsive' }); }
      };
      ws.onerror = () => { clearTimeout(to); res({ ok: false, reason: 'unresponsive' }); };
    });
  } catch { return { ok: false, reason: 'unresponsive' }; }
  finally { try { if (ws) ws.close(); } catch {} }
};

export const probeRenderer = async (port, opts = {}) => (await probeRendererEx(port, opts)).ok;

export const hardRestartPort = async port => {
  if (process.env.CHROME_AGENT) return { ok: false, msg: `远端哑代理模式（CHROME_AGENT 已设）不自动重启 ${port}，保持 exit 2 呈报` };
  // 随机测试登录口没有 START 规格：先校验，禁止先关掉已验证会话再发现无法重拉。
  if (!startSpecFor(+port)) return { ok: false, reason: 'no-spec', msg: 'no-spec: ' + port + ' 无启动规格，保留会话，未关闭实例' };
  try { await closePort(+port); } catch (e) { console.error(`[heal] closePort(${port}) 异常（继续等 DOWN）: ` + String(e && e.message || e).slice(0, 100)); }
  for (let i = 0; i < 20 && await probe(+port, 1500); i++) await sleep(500);
  if (await probe(+port, 1500)) return { ok: false, msg: `杀后 ${port} 仍 up（closePort 未生效）` };
  try {
    const r = await ensurePort(+port);
    return { ok: true, msg: `${port} 已重拉（status=${r.status} profile=${r.profile}）` };
  } catch (e) { return { ok: false, msg: `ensurePort(${port}) 失败: ` + String(e && e.message || e).slice(0, 120) }; }
};

// ── 机器状态快照（2026-11-07；与 cl-stage4-pool 2026-10-31 起附带的快照同口径）──────────────
//  动机：`cdp-send-timeout` 这类错误单看串分不清「单口/单页僵死」还是「整机内存·负载抖动」
//   （实证 batch-20261031-1107-b 机器1 8GB：dmesg「Under memory pressure」373 条全落批窗、
//    loadavg15=14.4 → saveStrategy/CDP 连环超时）。读 /proc 纯只读，任何失败回占位串不抛。
export const machineSnapshot = () => {
  try {
    const la = fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/);
    const mi = fs.readFileSync('/proc/meminfo', 'utf8');
    const kb = k => { const m = mi.match(new RegExp('^' + k + ':\\s+(\\d+) kB', 'm')); return m ? Math.round(+m[1] / 1024) : -1; };
    const av = kb('MemAvailable'), st = kb('SwapTotal'), sf = kb('SwapFree');
    return `load1=${la[0]} load15=${la[2]} MemAvailable=${av}MB SwapUsed=${st < 0 || sf < 0 ? -1 : st - sf}MB`;
  } catch { return 'snapshot:unavailable'; }
};

// 超时判因：**新开一条连接**探同一页 + 机器快照（只读，随时可用，含保存中——不碰原 ws）
export const diagCdp = async (port, opts = {}) => {
  let alive = false;
  try { alive = await probeRenderer(port, { ms: +(opts.ms || 8000), match: opts.match || '', target: opts.target || null }); }
  catch { alive = false; }
  return `channel=${alive ? 'alive' : 'dead'} ${machineSnapshot()}`;
};
