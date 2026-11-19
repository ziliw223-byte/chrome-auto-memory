// runner/l1-jwt.mjs —— HS256 JWT 签发/验签（零依赖：node:crypto）
//
// 2026-11-19 作者定稿 Token 设计：
//   header {"alg":"HS256","typ":"JWT"}
//   claims  必备九件：platform / account_id / jti / ver / exp / iat / nbf / iss / aud / typ
//   · platform 必须在 claims 里（缺 = 直接拒绝，判定层 step1）；
//   · ver = 签发时 auth:ver:{platform}:{account_id} 的当前值（批量失效靠比对它，零遍历删除）；
//   · iss=l1-panel、aud=l1-runner、typ=access、TTL=7200s（L1_AUTH_TTL 可覆盖）、nbf=iat-5 容钟偏。
// 纪律：密钥 runner/tmp/l1-auth-secret.key（0600、32B 随机、首启自动生成；runner/tmp 禁同步=各机各自密钥），
//       **禁读入上下文、禁打印、禁写入任何文档**（同 config*.json 红线）。
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { PROJECT_ROOT } from './l1-redis-conf.mjs';

const SECRET_FILE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l1-auth-secret.key');
let secretCache = null;

export function authSecret() {
  if (secretCache) return secretCache;
  try {
    const s = fs.readFileSync(SECRET_FILE);
    if (s.length >= 32) { secretCache = s; return s; }
  } catch { /* 首启：落盘生成 */ }
  const s = randomBytes(32);
  fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
  fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
  try { fs.chmodSync(SECRET_FILE, 0o600); } catch { /* 已按 mode 建 */ }
  secretCache = s;
  return s;
}

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s), 'base64url');

export function jwtSign(payload, secret = authSecret()) {
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

// 验签失败/结构非法 → {ok:false, err:'bad-signature'}；仅验签与结构，业务 claims 校验在 l1-auth.mjs 判定层做
export function jwtVerify(token, secret = authSecret()) {
  if (typeof token !== 'string') return { ok: false, err: 'bad-signature' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, err: 'bad-signature' };
  const [h, b, s] = parts;
  let head;
  try { head = JSON.parse(fromB64u(h).toString('utf8')); } catch { return { ok: false, err: 'bad-signature' }; }
  if (!head || head.alg !== 'HS256' || head.typ !== 'JWT') return { ok: false, err: 'bad-signature' };
  const expect = createHmac('sha256', secret).update(`${h}.${b}`).digest();
  const got = fromB64u(s);
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return { ok: false, err: 'bad-signature' };
  let payload;
  try { payload = JSON.parse(fromB64u(b).toString('utf8')); } catch { return { ok: false, err: 'bad-signature' }; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, err: 'bad-signature' };
  return { ok: true, payload };
}

export const newJti = () => randomUUID();
