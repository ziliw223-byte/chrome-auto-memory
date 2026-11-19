// runner/dl-atomic.mjs — 原子下载 + ffprobe 校验（2026-10-29 作者拍板#3；从 tt-api5 抽出成可直测模块）
// 机制: 先写 <dest>.part 完整落盘 → ffprobe 校验通过 → rename 转正（同盘原子）；半截文件永不被续传判据信任
//       校验失败删中间态计入重试；重试耗尽清 .part。收尾清扫由调用方负责（批末扫目录）。
// ffprobe 缺失（决策1）: 跳过校验照跑，但必记 ffprobe_missing 事件（每进程一次，不静默）。
// 环境变量: TT_FFPROBE=0 关校验；TT_DL_RETRIES（缺省5）；TT_DL_TIMEOUT ms（缺省120000）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logx } from './logx.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DL_RETRIES = +(process.env.TT_DL_RETRIES || 5);
const DL_TIMEOUT = +(process.env.TT_DL_TIMEOUT || 120000);
const FFPROBE_ON = process.env.TT_FFPROBE !== '0';
// 2026-11-09 主代理根治（ffprobe_missing 每批 7-8 次实踩）：无 sudo 环境改用仓内静态二进制 runner/bin/ffprobe
// （TT_FFPROBE_BIN 可覆盖；都不存在才走系统 PATH 并按旧行为降级留痕）
const _HERE = path.dirname(fileURLToPath(import.meta.url));
const FF_BIN = process.env.TT_FFPROBE_BIN
  || (fs.existsSync(path.join(_HERE, 'bin', 'ffprobe')) ? path.join(_HERE, 'bin', 'ffprobe') : 'ffprobe');
let _ffprobeLogged = false;

export function probeVideo(dest) {
  if (!FFPROBE_ON) return { ok: true, skip: 'off' };
  const r = spawnSync(FF_BIN, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', dest], { encoding: 'utf8', timeout: 30000 });
  if (r.error && r.error.code === 'ENOENT') {   // 决策1：缺失 → 降级跳过，必留痕
    if (!_ffprobeLogged) { _ffprobeLogged = true; logx('ffprobe_missing', { note: 'ffprobe 不存在，视频校验降级跳过，后续可补' }); console.error('  [PROBE] ffprobe 不存在 → 校验降级跳过（已记 ffprobe_missing）'); }
    return { ok: true, skip: 'missing' };
  }
  if (r.status !== 0) return { ok: false, why: `ffprobe exit=${r.status} ${(r.stderr || '').slice(0, 120)}` };
  const dur = parseFloat(r.stdout);
  if (!isFinite(dur) || dur <= 0) return { ok: false, why: `duration=${JSON.stringify(String(r.stdout).slice(0, 40))}` };
  return { ok: true, dur };
}

export async function dlOne(url, dest) {
  // 2026-11-09 根治：返回 {st, err}——旧返回裸 'fail' 不带错因 → dl_fail 事件 err 恒空（run5 五次空错因实踩）
  try { if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return { st: 'skip' }; } catch {}   // 续传判据只认最终名（.part 中间态不算）
  const part = dest + '.part';
  let lastMsg = '';
  for (let a = 1; a <= DL_RETRIES; a++) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(DL_TIMEOUT) });
      if (!resp.ok) throw new Error(`http=${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(part, buf);                    // 中间态
      const pv = probeVideo(part);
      if (!pv.ok) { fs.unlinkSync(part); throw new Error('校验失败: ' + pv.why); }
      fs.renameSync(part, dest);                      // 完整落盘才转正（原子）
      return { st: 'ok' };
    } catch (e) {
      const msg = (e && (e.message || e.code || String(e))) || '?';
      lastMsg = msg;
      console.error(`  [DL] 重试${a}/${DL_RETRIES} ${path.basename(dest)}: ${msg}`);
      if (a < DL_RETRIES) await sleep(1000 * (2 ** (a - 1)));
    }
  }
  try { fs.unlinkSync(part); } catch {}   // 耗尽清中间态，防残留混入 mp4 计数
  return { st: 'fail', err: lastMsg };
}
