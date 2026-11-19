// runner/gc-exempt.mjs —— 测试登录回执豁免纯函数（2026-11-19 作者令「测试登录成功→加入有头常驻保活」）
//   spec = docs/superpowers/specs/2026-11-19-测试登录端口GC豁免与有头保活-design.md §3.1 A
//   职责边界：本模块只做「读回执（逐条容错）」+「算豁免集合（纯判据）」，零 IO 依赖注入（paths 由调用方给），
//   进程枚举/wmic/日志打印全留在 chrome-gc.mjs —— 判据跨平台可注入合成进程表跑 selftest
//   （chrome-gc.mjs:14 非 win32 直接 exit 0，不抽出来 Mac 侧测不了）。
//   红线：不读凭据、不碰 runner/config*.json、不杀不拉任何进程。

import fs from 'node:fs';

// 回执文件（panel 真源 = verified-session-store.mjs 写的 accset-session-receipts-v1.json；legacy 兼容旧客户版）
export const RECEIPT_FILES = Object.freeze([
  ['runner/tmp/accset-session-receipts-v1.json'],
  ['runner/tmp/verified-login-sessions.json'],
]);

// 单条形状校验（与 verified-session-store.receipt() 同口径的最小集；坏条目=跳过该条，禁整文件抛错——
//   整文件抛错会让一条坏收据静默废掉整个豁免修复，设计评审 #4）
function shapeOk(value) {
  return !!value
    && Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535
    && Number.isInteger(value.chromePid) && value.chromePid >= 1
    && typeof value.profile === 'string' && value.profile.length > 0
    && typeof value.plat === 'string' && value.plat.length > 0;
}

/**
 * 逐条容错读回执。
 * @param {string[]} paths 候选文件绝对/相对路径（按序取第一个存在的）
 * @returns {{receipts:Array<{key,port,chromePid,profile,plat}>, warnings:string[], file:string|null}}
 *   文件不存在 → 空集零 warning（行为回旧=不豁免，正常态）；
 *   文件存在但解析/结构失败 → 空集 + warning「读取失败…零豁免」（禁静默）；
 *   结构内单条坏 → 跳过该条 + warning「回执损坏跳过」，其余照常。
 */
export function readReceipts(paths) {
  const receipts = [], warnings = [];
  let file = null;
  for (const p of paths) {
    let raw;
    try { raw = fs.readFileSync(p, 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') continue;          // 不存在=换下一个候选
      warnings.push(`[chrome-gc] 回执读取失败(${p})：${String(e && e.message || e).slice(0, 120)}…零豁免`);
      return { receipts, warnings, file: p };
    }
    file = p;
    let doc;
    try { doc = JSON.parse(raw); } catch (e) {
      warnings.push(`[chrome-gc] 回执读取失败(${p})：JSON 解析失败 ${String(e && e.message || e).slice(0, 120)}…零豁免`);
      return { receipts, warnings, file: p };
    }
    if (!doc || doc.version !== 1 || !Array.isArray(doc.records)) {
      warnings.push(`[chrome-gc] 回执读取失败(${p})：结构不符(version!==1 或 records 非数组)…零豁免`);
      return { receipts, warnings, file: p };
    }
    for (const row of doc.records) {
      const key = Array.isArray(row) ? String(row[0] || '') : '';
      const value = Array.isArray(row) ? row[1] : null;
      if (!/^[a-f0-9]{64}$/.test(key) || !shapeOk(value)) {
        warnings.push(`[chrome-gc] 回执损坏跳过 key=${key.slice(0, 12) || '(无键)'}`);
        continue;
      }
      receipts.push({ key, port: value.port, chromePid: value.chromePid, profile: value.profile, plat: value.plat });
    }
    return { receipts, warnings, file };                // 只读第一个存在的文件
  }
  return { receipts, warnings, file };                  // 全部不存在 → 空集零 warning
}

/**
 * 算豁免集合（纯判据）。
 * 判据（spec §3.1 A）：回执 chromePid 进程**仍存活**（防 pid 复用/回执过期），
 *   且豁免按两集合下发给 chrome-gc 逐进程比对：
 *   - exemptPorts：带 `--remote-debugging-port=<port>` 标志的进程（浏览器主进程）；
 *   - exemptProfiles：回执 profile 名（credtest-…/accworker-…，即 --user-data-dir 路径段），
 *     用于豁免不带 port 标志的 renderer/gpu 子进程——只匹配 port 标志会把子进程杀掉 → 有头窗 tab 崩 →
 *     下轮复核不过误报 login-lost，削弱规则1（设计评审 #5）。
 * @param {Array<{key,port,chromePid,profile,plat}>} receipts
 * @param {Array<{pid:number, cmd:string}>} processes chrome-gc 枚举注入（合成表可测）
 * @returns {{exemptPorts:Set<number>, exemptProfiles:Set<string>, matched:Array<{plat,port,pid}>, missed:string[]}}
 *   missed = chromePid 不在进程表（死/复用）→ 不豁免的回执 key 列表（供 chrome-gc 打点，不报警）。
 */
export function exemptPorts(receipts, processes) {
  const byPid = new Map();
  for (const p of processes) if (Number.isInteger(p.pid)) byPid.set(p.pid, p.cmd || '');
  const exemptPorts = new Set(), exemptProfiles = new Set(), matched = [], missed = [];
  for (const r of receipts) {
    const cmd = byPid.get(r.chromePid);
    if (cmd === undefined) { missed.push(r.key); continue; }   // pid 死/复用 → 不豁免
    // pid 存活即认领该回执的 port+profile 双集合；
    // 进一步防「pid 活但已不是本会话」的极端复用：cmd 至少要沾边（port 标志或 profile 名），
    // 两者皆不沾 = 该 pid 已变成别的 Chrome（pid 复用成新实例）→ 不豁免。
    const portFlag = `--remote-debugging-port=${r.port}`;
    if (!cmd.includes(portFlag) && !cmd.includes(r.profile)) { missed.push(r.key); continue; }
    exemptPorts.add(r.port);
    exemptProfiles.add(r.profile);
    matched.push({ plat: r.plat, port: r.port, pid: r.chromePid });
  }
  return { exemptPorts, exemptProfiles, matched, missed };
}
