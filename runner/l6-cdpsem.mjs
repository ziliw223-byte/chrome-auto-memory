// runner/l6-cdpsem.mjs —— L6 双槽 CDP 段跨进程信号量（2026-11-14 作者裁决「方案A：CDP 段互斥、Node 段重叠」）
// 背景：流水线 upload/group 双槽同抢 9251 同一 Chrome → 页内 fetch 被拖慢 → 长表达式超时（kwTotal 8s 必超 12/12 exit 8 实锤）。
// 语义：一把文件锁 —— 同进程重入（本槽并发 ev 不互挡，保持上传并发池原行为）、跨进程互斥（upload↔group 串行 CDP 段）。
// 锁点=各跑手 send()/ev() 出口；**锁等待不计入 ev/send 自身超时**（acquire 在计时器启动前完成，防误报通道挂死）。
// 不锁（照旧并行）：TOS 直传、Carousel/save、fs、spawn —— 纯 Node 段不碰浏览器，零争抢（上传耗时大头在锁外）。
// 死锁兜底：持有者 pid 死 → 立即抢占；持有者活着但超 WAIT_MAX → 抛错（明确文案，非通道挂死）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEM = path.join(HERE, 'tmp', 'l6-cdp.sem');
const WAIT_MAX_MS = Math.max(1000, +(process.env.L6_CDP_SEM_WAIT || 180000));   // 等待上限（对方单条长表达式最长 60s + 连发余量）
const sleep = ms => new Promise(r => setTimeout(r, ms));

let depth = 0;        // 本进程持有深度（同进程重入计数）
let held = false;     // 本进程是否占着文件（depth>0 且文件持有者=自己）

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };
const readSem = () => { try { const o = JSON.parse(fs.readFileSync(SEM, 'utf8')); return Number.isFinite(o?.pid) ? o : null; } catch { return null; } };

export async function acquire() {
  if (depth > 0) { depth++; return; }                       // 同进程重入：并发 ev/落库不互挡（跨进程才互斥）
  const t0 = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(path.dirname(SEM), { recursive: true });
      const fd = fs.openSync(SEM, 'wx');                    // 原子创建：多进程同抢只有一个赢家
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      depth = 1; held = true;
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const o = readSem();
      if (!o) { try { fs.unlinkSync(SEM); } catch {} continue; }        // 半写/损坏 → 抢
      if (o.pid === process.pid) { depth++; held = true; return; }      // 自有锁：必须 depth++（置 1 会丢计数 → 提前放锁破互斥）
      if (!alive(o.pid)) { try { fs.unlinkSync(SEM); } catch {} continue; }   // 持有者已死 → 立即抢占
      if (Date.now() - t0 > WAIT_MAX_MS) throw new Error(`CDP信号量等待超时(${WAIT_MAX_MS}ms，持有者 pid=${o.pid} 仍活着——非通道挂死，勿跑 cl-keepalive 换票)`);
      await sleep(50);
    }
  }
}

export function release() {
  if (depth <= 0) return;
  depth--;
  if (depth > 0) return;
  held = false;
  try { const o = readSem(); if (o && o.pid === process.pid) fs.unlinkSync(SEM); } catch {}
}

// 进程退出兜底（含 fail()/process.exit）：只删自己持有的；SIGKILL 无此钩子 → 靠上面「pid 死抢占」
process.on('exit', () => {
  if (held && depth > 0) {
    try { const o = readSem(); if (o && o.pid === process.pid) fs.unlinkSync(SEM); } catch {}
  }
});
