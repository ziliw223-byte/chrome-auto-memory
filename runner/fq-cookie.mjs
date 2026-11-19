// runner/fq-cookie.mjs —— 番茄会话 cookie 脱浏览器提取（Chrome profile Cookies SQLite + v10 解密）
// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-09 2a 立项落成（POC=runner/tmp/fq-cookie-poc.mjs 实测 v10 解密 23/23、与 CDP 基线全等）：
//   Linux Chrome cookie 值加密 v10 = AES-128-CBC，key=PBKDF2('peanuts','saltysalt',1,16,sha1)，IV=16 空格；
//   v11/v12=OS 钥匙串（headless 无钥匙串通常落 v10；遇到不解密=返回 null，调用方按缺 cookie 处理）。
//   node:sqlite 读库（Node ≥22.5 内置）；活库先复制 +wal 防锁。
// 纪律：cookie 值禁打印禁写 md；调用方拿到串直接进请求头（latin1 字节透传）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const KEY = crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
const decV10 = (enc) => {
  try {
    const body = enc.subarray(3);
    // 实测（2026-11-09 哈希+长度对照钉死）：本 Chrome v10 = "v10" + AES-128-CBC(固定IV=16空格, 明文=32字节前缀+值)
    //   32 字节前缀（SHA-256 块）恒定；剥掉后即真值（长度差实验：全部 cookie +32，中文值另有 UTF-8 字节数差）
    const d = crypto.createDecipheriv('aes-128-cbc', KEY, Buffer.alloc(16, ' '));
    const plain = Buffer.concat([d.update(body), d.final()]);
    return plain.subarray(32).toString('latin1'); // 字节保真：wire 上就是这些字节
  } catch { return null; }
};

// loadCookies({ profileDir, domain }) → { cookieStr, names, total, ok, fail, other } 或 null（无库）
export function loadCookies(opts = {}) {
  const prof = opts.profileDir || path.join(os.homedir(), 'chrome-auto-memory', '.b-fanqie-profile');
  const domain = opts.domain || 'changdupingtai';
  let dbPath = path.join(prof, 'Default', 'Network', 'Cookies'); // 2026-11-13 Chrome 157 布局（客户机实测）：Cookies 在 Default\Network\ 下
  if (!fs.existsSync(dbPath)) dbPath = path.join(prof, 'Default', 'Cookies');
  if (!fs.existsSync(dbPath)) dbPath = path.join(prof, 'Cookies');
  if (!fs.existsSync(dbPath)) return null;
  const tmpd = fs.mkdtempSync(path.join(os.tmpdir(), 'fqck-'));
  try {
    for (const suf of ['', '-wal', '-shm']) { try { fs.copyFileSync(dbPath + suf, path.join(tmpd, 'Cookies' + suf)); } catch {} }
    const db = new DatabaseSync(path.join(tmpd, 'Cookies'));
    const rows = db.prepare(`SELECT host_key, name, encrypted_value FROM cookies WHERE host_key LIKE ? ORDER BY name`).all(`%${domain}%`);
    try { db.close(); } catch {}
    const pairs = [];
    let ok = 0, fail = 0, other = 0, unsafe = 0;
    for (const r of rows) {
      const enc = r.encrypted_value ? Buffer.from(r.encrypted_value) : null;
      const pref = enc && enc.length >= 3 ? enc.subarray(0, 3).toString('latin1') : '';
      let val = null;
      if (pref === 'v10') { val = decV10(enc); val !== null ? ok++ : fail++; } else other++;
      // 控制字符（0x00-0x1F/0x7F）= undici 拒绝的非法头值（二进制型 cookie 解密后常见）→ 丢弃该条
      //   （浏览器能发是因服务端不校验这些值；fq-api2 mojibake 档照样鉴权过=实证非必需）
      if (val !== null && /[\x00-\x1F\x7F]/.test(val)) { unsafe++; continue; }
      if (val !== null) pairs.push(`${r.name}=${val}`);
    }
    return { cookieStr: pairs.join('; '), names: pairs.map(p => p.split('=')[0]), total: rows.length, ok, fail, other, unsafe };
  } finally {
    try { fs.rmSync(tmpd, { recursive: true, force: true }); } catch {}
  }
}
