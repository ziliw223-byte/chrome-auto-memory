// runner/redis-client.mjs —— 零依赖 RESP2 客户端（L1 认证判定层唯一存储出口）
//
// 连接模式（2026-11-19 定案）：**每命令一条短连接**（connect → 写帧 → 读完整帧 → destroy）。
//   · QPS < 1（9 平台 × 15s + 登录事件），回环握手微秒级；不做长连接/连接池/pipeline/自动重连状态机；
//   · 服务端 60s idle 断开在客户端侧**不存在**（无常驻 socket，天然免疫半开连接）；
//   · "重连" = 下一条命令的下一次 net.connect；**请求内不重试**（fail-closed 红线）。
// 超时：连接建立用**显式 timer**（不依赖 socket.setTimeout 在连接阶段的可靠性），读帧同样显式 timer。
// 异常：ECONNREFUSED / ETIMEDOUT / 超时 / 半包后断 / 协议错 / 任何 `-ERR` 帧 → 一律归一 RedisDown。
//       上层（l1-auth.mjs）捕获 RedisDown → auth_status=REDIS_ERROR / 503 / can_run=false（禁止默认放行）。
import net from 'node:net';
import { resolveConf } from './l1-redis-conf.mjs';

export class RedisDown extends Error {
  constructor(cause) {
    super('redis-down: ' + String((cause && cause.message) || cause));
    this.name = 'RedisDown';
    this.cause = cause;
  }
}

export function encodeCmd(args) {
  const parts = [`*${args.length}\r\n`];
  for (const a of args) {
    const b = Buffer.from(String(a), 'utf8');
    parts.push(`$${b.length}\r\n`, b.toString('utf8'), '\r\n');
  }
  return parts.join('');
}

function readReply(buf) {                                      // {t,v,consumed} | null(不完整) | throw(协议错)
  const i = buf.indexOf('\r\n');
  if (i < 0) return null;
  const t = String.fromCharCode(buf[0]);
  if (t === '+' || t === '-' || t === ':') return { t, v: buf.toString('utf8', 1, i), consumed: i + 2 };
  if (t === '$') {
    const len = Number.parseInt(buf.toString('utf8', 1, i), 10);
    if (len === -1) return { t: '$', v: null, consumed: i + 2 };
    if (!Number.isInteger(len) || len < 0) throw new Error('protocol: bad bulk length');
    if (buf.length < i + 2 + len + 2) return null;
    return { t: '$', v: buf.toString('utf8', i + 2, i + 2 + len), consumed: i + 2 + len + 2 };
  }
  throw new Error(`protocol: bad reply type ${JSON.stringify(t)}`);
}

export async function cmd(args, { timeout = 300 } = {}) {
  const conf = resolveConf(process.env);
  // ① 建连（显式 timer；ECONNREFUSED/ETIMEDOUT/超时 → RedisDown）
  const sock = await new Promise((resolve, reject) => {
    let s;
    try { s = net.connect({ port: conf.port, host: conf.host }); }
    catch (e) { reject(new RedisDown(e)); return; }
    const timer = setTimeout(() => { try { s.destroy(); } catch { /* 已断 */ } reject(new RedisDown(new Error('connect-timeout'))); }, timeout);
    s.once('connect', () => { clearTimeout(timer); resolve(s); });
    s.once('error', e => { clearTimeout(timer); try { s.destroy(); } catch { /* 已断 */ } reject(new RedisDown(e)); });
  });
  try {
    // ② 读完整帧（显式 timer）
    const reply = await new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => reject(new RedisDown(new Error('reply-timeout'))), timeout);
      const settle = (fn, v) => { clearTimeout(timer); fn(v); };
      sock.on('data', b => {
        buf = Buffer.concat([buf, b]);
        try {
          const r = readReply(buf);
          if (r) settle(resolve, r);
        } catch (e) { settle(reject, new RedisDown(e)); }
      });
      sock.once('error', e => settle(reject, new RedisDown(e)));
      sock.once('close', () => settle(reject, new RedisDown(new Error('closed-before-reply'))));
      sock.write(encodeCmd(args));
    });
    // ③ 语义映射：`-ERR …` 一律 RedisDown（保守：服务端报错=状态不可信，不得当成功）
    if (reply.t === '-') throw new RedisDown(new Error('server-error: ' + reply.v));
    if (reply.t === ':') return Number(reply.v);
    return reply.v;                                             // '+' 或 '$'（bulk；null=$-1；''=空串，二者区分）
  } finally {
    try { sock.destroy(); } catch { /* 已断 */ }
  }
}

// ── 便捷封装（判定层用；全部同样 fail-closed）─────────────────────────
export const rget = k => cmd(['GET', k]);
export const rset = (k, v) => cmd(['SET', k, v]);
export const rsetex = (k, ttlSec, v) => cmd(['SETEX', k, Math.max(1, Math.ceil(ttlSec)), v]);
export const rdel = (...ks) => cmd(['DEL', ...ks]);
export const rexists = k => cmd(['EXISTS', k]);
export const rincr = k => cmd(['INCR', k]);
export const rpexpire = (k, ms) => cmd(['PEXPIRE', k, ms]);
export const rpttl = k => cmd(['PTTL', k]);
export const rping = () => cmd(['PING']);
export const rinfo = async () => {
  const text = await cmd(['INFO']);
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
};
