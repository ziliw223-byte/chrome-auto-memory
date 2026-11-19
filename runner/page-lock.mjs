// runner/page-lock.mjs —— 跨进程「页内通道」互斥锁（2026-11-09 多路并行·回落锁）
// 用途：多路纯 HTTP 并行（1 主口 + N fetch 位）时，缓存失效回落「页内通道 / 浏览器导航」的瞬间
//   只准一个进程占用该口页面，其余排队——防同实例并行导航/evaluate 互踩（七猫 renderer 卡死同型病灶）。
// 实现：mkdir 原子锁目录 runner/tmp/.page-lock-<key>（目录已存在=被占）；持有者写 owner.json（pid+时刻）；
//   ① 同进程可重入（深度计数）——apiInit 内部再走 apiGet 回落等嵌套场景不自锁死；
//   ② 进程退出（含 process.exit 异常路径）自动释放自己持有的锁，不留死锁；
//   ③ 死锁自愈：锁目录创建超 PAGE_LOCK_STEAL（缺省 10min）视为持锁进程崩溃残留，直接抢占。
// 等待上限 PAGE_LOCK_WAIT 缺省 600000ms；acquirePageLock 超时回 false，交调用方按各自失败语义处置
//   （禁静默硬闯页面）。key 建议 `<平台>-<端口>`（同口同页面才互斥）。
import fs from 'node:fs';
const dirOf = key => new URL(`./tmp/.page-lock-${String(key).replace(/[^\w-]/g, '_')}/`, import.meta.url);
const STEAL_MS = +(process.env.PAGE_LOCK_STEAL || 10 * 60000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const held = new Map(); // key -> 深度（同进程可重入）
process.on('exit', () => { for (const k of held.keys()) { try { fs.rmSync(dirOf(k), { recursive: true, force: true }); } catch {} } });

export async function acquirePageLock(key, { waitMs = +(process.env.PAGE_LOCK_WAIT || 600000) } = {}) {
  const k = String(key).replace(/[^\w-]/g, '_');
  if (held.has(k)) { held.set(k, held.get(k) + 1); return true; } // 同进程重入
  const d = dirOf(k);
  const t0 = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(d, { recursive: true });
      try { fs.writeFileSync(new URL('owner.json', d), JSON.stringify({ pid: process.pid, at: Date.now() })); } catch {}
      held.set(k, 1);
      return true;
    } catch {
      try {
        const st = fs.statSync(d);
        if (Date.now() - st.mtimeMs > STEAL_MS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} continue; } // 陈旧锁抢占
      } catch {} // 目录刚被释放 → 下轮重试
      if (Date.now() - t0 > waitMs) return false;
      await sleep(500);
    }
  }
}
export function releasePageLock(key) {
  const k = String(key).replace(/[^\w-]/g, '_');
  const depth = held.get(k) || 0;
  if (depth > 1) { held.set(k, depth - 1); return; } // 重入未到底不真放
  held.delete(k);
  try { fs.rmSync(dirOf(k), { recursive: true, force: true }); } catch {}
}
export async function withPageLock(key, fn, opt) {
  if (!(await acquirePageLock(key, opt))) throw new Error('page-lock-timeout:' + key);
  try { return await fn(); } finally { releasePageLock(key); }
}
