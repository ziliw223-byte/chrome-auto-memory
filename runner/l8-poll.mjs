// runner/l8-poll.mjs —— L8 起量素材·轮询守护（2026-11-18 作者令：5 分钟一轮、全天、跑在机器1 WSL）
//
// 每轮：ensure-port 9240（DOWN 自动按 START 规格拉起）→ l8-fetch.runOnce() 采集+判据 → 落盘 l8-state.json
// 单实例：runner/tmp/l8-poll.pid（已有活进程则自己退出，防双跑）
// 失败口径（对齐铁规 1，不盲目重试）：
//   exit 3 登录失败   → 写 alert 继续下一轮（下一轮自带自动重登；连续 3 轮失败仍写 alert 留痕）
//   exit 4 表头结构变更 / exit 5 全量 0 行 → **halted 停轮**（禁改参重试，停问作者）
//   exit 1/2 端口·页面 → 下一轮 ensure-port 自愈；连续 6 轮失败 → halted 停轮
// 日志：runner/tmp/l8-poll.log（超 2MB 自动截尾）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensurePort } from './ensure-port.mjs';
import { runOnce } from './l8-fetch.mjs';
import { acquireLease, releaseLease } from './operation-lease.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'runner', 'tmp');
const PID = path.join(TMP, 'l8-poll.pid');
const LOG = path.join(TMP, 'l8-poll.log');
const STATE = path.join(TMP, 'l8-state.json');
const INTERVAL = +(process.env.L8_INTERVAL_MS || 5 * 60 * 1000);
const PORT = +(process.env.CENTRAL_PORT || 9240);
const STOP_ON = new Set([4, 5]);   // 结构变更 / 0 行：停轮
const MAX_SOFT_FAIL = 6;           // 端口·页面类连续失败上限

const now = () => new Date().toISOString();
const log = line => {
  try {
    fs.appendFileSync(LOG, `[${now()}] ${line}\n`);
    if (fs.statSync(LOG).size > 2 * 1024 * 1024) {
      const t = fs.readFileSync(LOG, 'utf8').split('\n');
      fs.writeFileSync(LOG, t.slice(-500).join('\n'));
    }
  } catch {}
};
const markFail = (code, msg) => {
  try {
    const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
    fs.writeFileSync(STATE + '.tmp', JSON.stringify({ ...prev, ok: false, ts: now(), lastSuccessAt: prev.ok === true ? prev.ts : prev.lastSuccessAt, alert: `exit=${code} ${msg}` }, null, 1));
    fs.renameSync(STATE + '.tmp', STATE);
  } catch {}
};

// ── 单实例闸 ──
if (fs.existsSync(PID)) {
  const old = +fs.readFileSync(PID, 'utf8').trim();
  if (old && old !== process.pid) {
    try { process.kill(old, 0); console.log(`l8-poll 已在运行(pid=${old})，本进程退出`); process.exit(0); }
    catch { log(`清理崩溃残留 pid=${old}`); }
  }
}
fs.writeFileSync(PID, String(process.pid));
process.on('exit', () => { try { if (fs.readFileSync(PID, 'utf8').trim() === String(process.pid)) fs.unlinkSync(PID); } catch {} });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { log(`收到 ${s}，退出`); process.exit(0); });

log(`l8-poll 启动 pid=${process.pid} 间隔=${INTERVAL / 1000}s 端口=${PORT}`);

let softFail = 0;
let halted = false;
while (!halted) {
  const lease = acquireLease('port:' + PORT, { purpose: 'l8-poll' });
  if (!lease) {
    await new Promise(r => setTimeout(r, INTERVAL));
    continue;
  }
  const t0 = Date.now();
  try {
    await ensurePort(PORT); // DOWN 自动拉起（ensure-port 内含 probe）
    const s = await runOnce();
    softFail = 0;
    log(`ok date=${s.date} pages=${s.pages} rows=${s.totalRows} hits=${s.stats.hits} unpriced=${s.stats.unpricedRows} 用时${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) {
    const code = e && e.code ? e.code : 1;
    const msg = (e && e.message) || String(e);
    markFail(code, msg);
    log(`FAIL exit=${code} ${msg}`);
    if (STOP_ON.has(code)) {
      halted = true;
      log(`⛔ 停轮（exit=${code} 属「禁改参重试」类，需作者裁决后重启本守护）`);
      break;
    }
    if (code === 1 || code === 2) {
      softFail++;
      if (softFail >= MAX_SOFT_FAIL) {
        halted = true;
        log(`⛔ 连续 ${softFail} 轮端口/页面失败，停轮待处理`);
        break;
      }
    }
  } finally { releaseLease(lease); }
  await new Promise(r => setTimeout(r, INTERVAL));
}
log('l8-poll 结束');
