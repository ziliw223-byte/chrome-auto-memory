// runner/logx.mjs — 结构化 JSONL 日志（2026-10-29 作者拍板「#5 地基」）
// 落点: logs/<YYYYMMDD>.jsonl 单文件合流（主代理+2子代理+各跑手共写；O_APPEND 单行 <4KB 原子，不丢行不串行）
// 行格式: {ts, run_id, worker_id, event, ...data}
//   run_id   = TT_RUN_ID（主代理每批生成一次并传给全部子代理；缺省=进程启动时刻，仅兜底）
//   worker_id = TT_WORKER_ID（派发时指定，如 tt5-A/tt5-B/main；缺省=脚本名）
// 用法: import { logx } from './logx.mjs'; logx('dl_ok', { file, size });
// 纪律: 纯追加、永不截断、异常静默吞（日志故障不得打断主流程）
import fs from 'node:fs';
import path from 'node:path';

const RUN_ID = process.env.TT_RUN_ID || `r${Date.now().toString(36)}-${process.pid}`;
const WORKER_ID = process.env.TT_WORKER_ID || path.basename(process.argv[1] || 'unknown').replace(/\.mjs$/, '');
const _d = new Date();
const DATE = `${_d.getFullYear()}${String(_d.getMonth() + 1).padStart(2, '0')}${String(_d.getDate()).padStart(2, '0')}`;
const LOG_DIR = process.env.TT_LOG_DIR || path.join(process.cwd(), 'logs');

export function logx(event, data = {}) {
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), run_id: RUN_ID, worker_id: WORKER_ID, event, ...data });
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, `${DATE}.jsonl`), line + '\n');
  } catch { /* 日志故障不打断主流程 */ }
}
