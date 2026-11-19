// runner/cl-slot.mjs — 上传槽位目录锁（2026-10-29 作者拍板#1「槽位目录替代 sleep 错峰」+ 决策2「60min TTL 告警接管」）
//                        2026-10-30 作者批「优化压缩」：1并发→2并发（CL_SLOT_MAX 缺省2）——修订纯串行口径：
//                        ENOMEM 根因=同进程双 TOS 并发；跨进程 2 槽内存安全（tt-api5 下载已 3 worker 并行无事故），
//                        同进程内仍严格逐件串行。其余机制（mkdir 原子抢锁/心跳/TTL接管/防双写）不变。
// 用途: 两个上传子代理共用同一槽位前缀 → 每进程抢 <前缀>-1 / <前缀>-2 之一，至多 2 个同刻上传。
// 机制:
//   抢锁 = mkdir（原子，EEXIST=占用）；锁内 owner.json 带唯一 token；持有期间心跳 = 刷 owner.json mtime
//   接管 = 心跳超 CL_SLOT_TTL_MS（缺省 60min）→ 告警 logx('slot_takeover') + rm 旧锁 + 重入竞争（幂等）
//   防双写 = 每件上传前 checkOwnership() 校验 token；不匹配（已被接管）→ logx('slot_conflict') 告警 + exit 7（以接管方为准）
//   释放 = release()，仅 token 匹配才删锁（防误删接管方的锁）；调用方须挂 process.on('exit', release)
// 环境变量: CL_UPLOAD_SLOT=<槽位前缀路径>（不设=完全禁用，行为与旧版一致）；CL_SLOT_MAX 并发上限（缺省2，设1=旧纯串行）；
//           CL_SLOT_TTL_MS 可调 TTL。调用方铁律不变：主代理勿预创建槽位目录（mkdir 抢锁要求初始不存在）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { logx } from './logx.mjs';

const SLOT = process.env.CL_UPLOAD_SLOT || '';
const MAX = Math.max(1, +(process.env.CL_SLOT_MAX || 2));
const TTL_MS = +(process.env.CL_SLOT_TTL_MS || 60 * 60 * 1000);   // 决策2：60min
const TOKEN = `${process.pid}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
let heldPath = '';   // 已抢到的具体槽位目录（<SLOT>-<i>）
let held = false;

const ownerOf = dir => path.join(dir, 'owner.json');

export const slotEnabled = () => !!SLOT;

export function slotAcquire() {
  if (!SLOT) return;
  // 2026-11-10 根治（谢雨洁机实踩 exit 1）：槽位前缀的**父目录**可能不存在——L5 编排把下载指到 D:\L5素材，
  // 桌面「成功文件夹」从未被创建 → mkdirSync 非递归 ENOENT 崩在 slotAcquire。
  // 只预建父目录（父目录≠锁本体，铁律「主代理/调用方勿预创建槽位目录」不受影响：锁 = <SLOT>-N 自身仍原子 mkdir）。
  try { fs.mkdirSync(path.dirname(SLOT), { recursive: true }); } catch (e) { logx('slot_error', { slot: SLOT, err: `parent mkdir: ${e.message || e}` }); }
  for (;;) {
    for (let i = 1; i <= MAX; i++) {
      const dir = `${SLOT}-${i}`;
      try {
        fs.mkdirSync(dir);   // 原子抢锁
        fs.writeFileSync(ownerOf(dir), JSON.stringify({ token: TOKEN, pid: process.pid, ts: new Date().toISOString() }));
        heldPath = dir; held = true;
        logx('slot_acquire', { slot: dir, slot_i: i, max: MAX, token: TOKEN });
        console.error(`[slot] 抢到槽位 ${i}/${MAX}: ${dir}`);
        return;
      } catch (e) {
        if (e.code !== 'EEXIST') { logx('slot_error', { slot: dir, err: String(e.message || e) }); throw e; }
        // 计龄：有 owner.json 按心跳 mtime；无 owner（陈旧垃圾目录/持有者崩溃在 mkdir 与写 owner 之间）按目录自身 mtime
        //   （2026-10-29 实弹修正：原逻辑无 owner 时 age=-1 永不超 TTL → 预存在空目录导致双半死锁，10.29 批实证）
        let age = -1, ownerless = false, ownerDead = false;
        try {
          age = Date.now() - fs.statSync(ownerOf(dir)).mtimeMs;
          // 2026-11-11 根治「死进程占槽拖死上传」（丹妮机实锤：面板重启风暴杀掉 cl-upload，槽位心跳停更但仍占位
          //   → 后续批 `[slot] 槽位 2/2 全占用（本槽心跳 2434s 前），等待…` 空等近 1h 直到 60min TTL 才接管 =「都不跑了」）：
          //   owner pid 已死（ESRCH）= 持有者绝无可能还在上传 → 立即接管，不再等 60min TTL（EPERM=进程仍在，照常按 TTL）
          try {
            const prev0 = JSON.parse(fs.readFileSync(ownerOf(dir), 'utf8'));
            if (prev0?.pid) { try { process.kill(prev0.pid, 0); } catch (e2) { if (e2?.code === 'ESRCH') ownerDead = true; } }
          } catch {}
        } catch { ownerless = true; try { age = Date.now() - fs.statSync(dir).mtimeMs; } catch { age = -1; } }
        if (age > TTL_MS || ownerDead) {
          let prev = null; try { prev = JSON.parse(fs.readFileSync(ownerOf(dir), 'utf8')); } catch {}
          console.error(`[slot] ⚠️ ${ownerDead ? `持有进程已死 pid=${prev?.pid}` : `槽位心跳超时 ${Math.round(age / 60000)}min${ownerless ? '（无 owner 陈旧目录）' : ''}`} → 接管（原 owner pid=${prev?.pid}）`);
          logx('slot_takeover', { slot: dir, age_ms: age, ownerless, owner_dead: ownerDead, prev_owner: prev, by_pid: process.pid, token: TOKEN });   // 决策2：接管必留审计
          try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
          break;   // 幂等：重入整个扫描（输了继续等）
        }
        if (i === MAX) console.error(`[slot] 槽位 ${MAX}/${MAX} 全占用（本槽心跳 ${Math.round(age / 1000)}s 前），等待…`);
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);   // 同步等 10s（此步无需事件循环）
  }
}

// 每件上传前调用：token 校验 + 心跳续期。已被接管 → 告警并 exit 7（决策2：冲突以接管方为准，不得双写）
export function slotCheckOwnership() {
  if (!SLOT || !held) return;
  let cur = null; try { cur = JSON.parse(fs.readFileSync(ownerOf(heldPath), 'utf8')); } catch {}
  if (!cur || cur.token !== TOKEN) {
    console.error(`[slot] ⚠️ 槽位所有权已变更（当前 owner=${cur?.pid}）→ 中止本进程上传，以接管方为准`);
    logx('slot_conflict', { slot: heldPath, my_token: TOKEN, cur_owner: cur, by_pid: process.pid });
    process.exit(7);
  }
  try { fs.utimesSync(ownerOf(heldPath), new Date(), new Date()); } catch {}   // 心跳
}

export function slotRelease() {
  if (!SLOT || !held) return;
  try {
    let cur = null; try { cur = JSON.parse(fs.readFileSync(ownerOf(heldPath), 'utf8')); } catch {}
    if (cur?.token === TOKEN) { fs.rmSync(heldPath, { recursive: true, force: true }); logx('slot_release', { slot: heldPath, token: TOKEN }); console.error(`[slot] 释放槽位 ${heldPath}`); }
    else { logx('slot_release_skip', { slot: heldPath, reason: 'token mismatch（已接管，不动他锁）' }); }
  } catch {}
  held = false;
}
