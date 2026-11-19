// runner/sw-disk-token.mjs —— 边锋 localStorage（Chrome Local Storage leveldb）磁盘直读 token
// 2026-11-07 新增（作者令「走磁盘读」）：为 sw-keepalive 提供「页面当前活 token」，替代只读 sw-auth.json 缓存。
//
// 背景（真机实证，详见 memories/边锋平台.md 2026-11-07 节）：
//   页面每 3~8 分钟换一枚新 token 落 localStorage；服务端会话表只认最新那枚，旧的随即作废。
//   sw-auth.json 只在人工登录后由 sw-api 刷一次 → 永远滞后 → keepalive 拿旧 token 打必 401。
//   磁盘（leveldb）上始终有页面最新 token，按 exp 取最大即得。
//
// 逆向真源（bootstrap.js 内 SecureLS.js）：
//   写序 processData(): JSON.stringify -> AES.encrypt(passphrase) -> toString -> LZString.compressToUTF16
//   读序 get():        LZString.decompressFromUTF16 -> AES.decrypt(..).toString(Utf8) -> JSON.parse
//   实例化: { encodingType:"aes", encryptionSecret:"please-replace-me-with-your-own-key", isCompression:!0 }
//   值在 leveldb 里是 **UTF-16LE** 编码（非 UTF-8）；对象双层序列化；字段名 = accessToken。
//
// 纪律：token 全程禁打印禁落盘，只回 sha8/exp；只读文件，零业务写入。
// 依赖：仅 node:crypto / node:fs / node:path（LZString 解压已内联，零 npm 依赖）。

import { createHash, createDecipheriv } from 'node:crypto';
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SECRET = 'please-replace-me-with-your-own-key'; // bundle 字面量
const NS = 'distribution-admin-frontend-5.5.9-prod';
const KEY = `${NS}-core-access`;
const KEY_B = Buffer.from(KEY, 'utf8');

// ── 内联 lz-string@1.5.0 decompressFromUTF16（与官方逐字节同源，对拍 30000 轮 x5 扰动 mismatch=0）
const LZString = {
  decompressFromUTF16(compressed) {
    if (compressed == null) return '';
    if (compressed === '') return null;
    var f = String.fromCharCode;
    var length = compressed.length, resetValue = 16384;
    var getNextValue = function (index) { return compressed.charCodeAt(index) - 32; };
  var getNextValue = function (index) { return compressed.charCodeAt(index) - 32; };
    var dictionary = [],
        next,
        enlargeIn = 4,
        dictSize = 4,
        numBits = 3,
        entry = "",
        result = [],
        i,
        w,
        bits, resb, maxpower, power,
        c,
        data = {val:getNextValue(0), position:resetValue, index:1};

    for (i = 0; i < 3; i += 1) {
      dictionary[i] = i;
    }

    bits = 0;
    maxpower = Math.pow(2,2);
    power=1;
    while (power!=maxpower) {
      resb = data.val & data.position;
      data.position >>= 1;
      if (data.position == 0) {
        data.position = resetValue;
        data.val = getNextValue(data.index++);
      }
      bits |= (resb>0 ? 1 : 0) * power;
      power <<= 1;
    }

    switch (next = bits) {
      case 0:
          bits = 0;
          maxpower = Math.pow(2,8);
          power=1;
          while (power!=maxpower) {
            resb = data.val & data.position;
            data.position >>= 1;
            if (data.position == 0) {
              data.position = resetValue;
              data.val = getNextValue(data.index++);
            }
            bits |= (resb>0 ? 1 : 0) * power;
            power <<= 1;
          }
        c = f(bits);
        break;
      case 1:
          bits = 0;
          maxpower = Math.pow(2,16);
          power=1;
          while (power!=maxpower) {
            resb = data.val & data.position;
            data.position >>= 1;
            if (data.position == 0) {
              data.position = resetValue;
              data.val = getNextValue(data.index++);
            }
            bits |= (resb>0 ? 1 : 0) * power;
            power <<= 1;
          }
        c = f(bits);
        break;
      case 2:
        return "";
    }
    dictionary[3] = c;
    w = c;
    result.push(c);
    while (true) {
      if (data.index > length) {
        return "";
      }

      bits = 0;
      maxpower = Math.pow(2,numBits);
      power=1;
      while (power!=maxpower) {
        resb = data.val & data.position;
        data.position >>= 1;
        if (data.position == 0) {
          data.position = resetValue;
          data.val = getNextValue(data.index++);
        }
        bits |= (resb>0 ? 1 : 0) * power;
        power <<= 1;
      }

      switch (c = bits) {
        case 0:
          bits = 0;
          maxpower = Math.pow(2,8);
          power=1;
          while (power!=maxpower) {
            resb = data.val & data.position;
            data.position >>= 1;
            if (data.position == 0) {
              data.position = resetValue;
              data.val = getNextValue(data.index++);
            }
            bits |= (resb>0 ? 1 : 0) * power;
            power <<= 1;
          }

          dictionary[dictSize++] = f(bits);
          c = dictSize-1;
          enlargeIn--;
          break;
        case 1:
          bits = 0;
          maxpower = Math.pow(2,16);
          power=1;
          while (power!=maxpower) {
            resb = data.val & data.position;
            data.position >>= 1;
            if (data.position == 0) {
              data.position = resetValue;
              data.val = getNextValue(data.index++);
            }
            bits |= (resb>0 ? 1 : 0) * power;
            power <<= 1;
          }
          dictionary[dictSize++] = f(bits);
          c = dictSize-1;
          enlargeIn--;
          break;
        case 2:
          return result.join('');
      }

      if (enlargeIn == 0) {
        enlargeIn = Math.pow(2, numBits);
        numBits++;
      }

      if (dictionary[c]) {
        entry = dictionary[c];
      } else {
        if (c === dictSize) {
          entry = w + w.charAt(0);
        } else {
          return null;
        }
      }
      result.push(entry);

      // Add w+entry[0] to the dictionary.
      dictionary[dictSize++] = w + entry.charAt(0);
      enlargeIn--;

      w = entry;

      if (enlargeIn == 0) {
        enlargeIn = Math.pow(2, numBits);
        numBits++;
      }

    }
  },
};

// ── 定位 Local Storage/leveldb ──
function findLS(root) {
  const cands = [];
  const walk = (d, depth) => {
    if (depth > 6) return;
    let ents = [];
    try { ents = readdirSync(d); } catch { return; }
    for (const e of ents) {
      const p = d + '/' + e;
      let st; try { st = statSync(p); } catch { continue; }
      if (e === 'Local Storage' && st.isDirectory()) cands.push(p);
      else if (st.isDirectory() && !/Cache|Code Cache|Service Worker|GPUCache|DawnCache|GrShaderCache/.test(e)) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return cands;
}

function readRun(buf, start, enc, maxLen = 8192) {
  const lim = Math.min(buf.length, start + maxLen);
  if (enc === 'utf16le') {
    let s = '';
    for (let i = start; i + 1 < lim; i += 2) {
      const cu = buf[i] | (buf[i + 1] << 8);
      if (cu < 0x20) break;              // LZString 产物全 charCode>=32
      s += String.fromCharCode(cu);
    }
    return s;
  }
  let end = start;
  for (let i = start; i < lim; i++) if (buf[i] < 0x20) { end = i; break; } else end = i + 1;
  if (end <= start) return '';
  return buf.subarray(start, end).toString('utf8').replace(/\uFFFD+$/, '');
}

function evpBytesToKey(password, salt, keyLen, ivLen) {
  let d = Buffer.alloc(0), prev = Buffer.alloc(0);
  while (d.length < keyLen + ivLen) {
    prev = Buffer.concat([prev, Buffer.from(password, 'binary'), salt]);
    const md5 = (b) => { const c = createHash('md5'); c.update(b); return c.digest(); };
    prev = md5(prev);
    d = Buffer.concat([d, prev]);
  }
  return { key: d.subarray(0, keyLen), iv: d.subarray(keyLen, keyLen + ivLen) };
}

function tryOpenSSL(b64) {
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.subarray(0, 8).toString('binary') !== 'Salted__') return null;
    const salt = buf.subarray(8, 16), data = buf.subarray(16);
    const { key, iv } = evpBytesToKey(SECRET, salt, 32, 16);
    const dec = createDecipheriv('aes-256-cbc', key, iv);
    return Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
  } catch { return null; }
}

function deepParse(s) {
  let x = s;
  for (let k = 0; k < 4; k++) {
    if (typeof x !== 'string') break;
    try { x = JSON.parse(x); } catch { break; }
  }
  return x;
}

const sha8 = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8);

/**
 * 从磁盘 leveldb 读出页面最新 accessToken。
 * @param {string} profileDir  Chrome profile 目录（缺省=仓库根 .sweety-profile）
 * @returns {{token:string,sha8:string,expMs:number|null,expIso:string|null,file:string,candidates:number}|{err:string}}
 */
export function readNewestDiskToken(profileDir) {
  const root = profileDir || path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.sweety-profile');
  if (!existsSync(root)) return { err: 'no-profile:' + root };
  const lsDirs = findLS(root);
  if (!lsDirs.length) return { err: 'no-local-storage' };
  const lsDir = lsDirs[0];
  const ldbDir = lsDir + '/leveldb';
  const lvlDir = existsSync(ldbDir) ? ldbDir : lsDir + '/LevelDB';
  if (!existsSync(lvlDir)) return { err: 'no-leveldb-dir' };
  const files = readdirSync(lvlDir).filter((f) => !/^LOCK$/.test(f));
  if (!files.length) return { err: 'empty-leveldb' };

  const ENCS = ['utf16le', 'utf8'];   // UTF-16LE 主路（真机实锤），UTF-8 兜底
  const seen = new Set();
  const rows = [];
  for (const f of files) {
    const buf = readFileSync(lvlDir + '/' + f);
    let from = 0;
    while (true) {
      const idx = buf.indexOf(KEY_B, from);
      if (idx < 0) break;
      from = idx + KEY_B.length;
      const base = idx + KEY_B.length;
      for (const enc of ENCS) {
        for (let off = 0; off <= 16; off++) {
          const s = readRun(buf, base + off, enc);
          if (!s || s.length < 20) continue;
          let dec = null;
          try { dec = LZString.decompressFromUTF16(s); } catch { dec = null; }
          // 硬判据：解出值必须是 crypto-js OpenSSL base64（`U2FsdGVkX1`=base64("Salted__")）
          if (dec && /^U2FsdGVkX1[A-Za-z0-9+/=]+$/.test(dec.trim())) {
            const cipher = dec.trim();
            if (seen.has(cipher)) continue;
            seen.add(cipher);
            let plain = tryOpenSSL(cipher);
            if (!plain) plain = tryOpenSSL(cipher.replace(/-/g, '+').replace(/_/g, '/'));
            if (!plain) break;
            const obj = deepParse(plain);
            let tok = plain;
            if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
              tok = obj.accessToken || obj.data || obj.token || obj.access || plain;
            }
            if (typeof tok !== 'string' || !tok.startsWith('eyJ')) break;
            let expMs = null;
            try {
              const p = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString());
              if (p.exp) expMs = p.exp * 1000;
            } catch {}
            rows.push({ token: tok, sha8: sha8(tok), expMs, file: f, enc, off });
            break;
          }
        }
      }
    }
  }
  if (!rows.length) return { err: 'no-accessToken-on-disk' };
  rows.sort((a, b) => (b.expMs ?? -1) - (a.expMs ?? -1));   // 按 exp 取最新
  const top = rows[0];
  return {
    token: top.token, sha8: top.sha8, expMs: top.expMs,
    expIso: top.expMs ? new Date(top.expMs).toISOString() : null,
    file: top.file, candidates: rows.length,
  };
}

/**
 * 读 sw-auth.json 缓存（sw-api 人工登录后刷写）。
 * @returns {{token:string,capturedAt:number}|{err:string}}
 */
export function readCacheToken(cachePath) {
  const p = cachePath || path.join(path.dirname(new URL(import.meta.url).pathname), 'tmp', 'sw-auth.json');
  try {
    const { token, capturedAt } = JSON.parse(readFileSync(p, 'utf8'));
    if (!token) return { err: 'cache-empty' };
    return { token, capturedAt: capturedAt || 0 };
  } catch (e) { return { err: 'cache-unreadable:' + String((e && e.code) || e.message) }; }
}

/**
 * 取最佳 token：**优先磁盘最新**，回落缓存。
 * @returns {{token:string,src:'disk'|'cache',sha8:string,expIso:string|null,candidates:number,capturedAgeMin:number|null}}
 */
export function loadBestToken(opts = {}) {
  const disk = readNewestDiskToken(opts.profileDir);
  if (!disk.err) {
    return {
      token: disk.token, src: 'disk', sha8: disk.sha8, expIso: disk.expIso,
      candidates: disk.candidates, file: disk.file, capturedAgeMin: null,
    };
  }
  const cache = readCacheToken(opts.cachePath);
  if (cache.err) return { token: null, src: null, err: disk.err + ' / ' + cache.err };
  return {
    token: cache.token, src: 'cache', sha8: sha8(cache.token), expIso: null,
    candidates: 0, file: null,
    capturedAgeMin: cache.capturedAt ? Math.round((Date.now() - cache.capturedAt) / 60000) : null,
  };
}
