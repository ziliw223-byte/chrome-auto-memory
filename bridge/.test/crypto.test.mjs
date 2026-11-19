// bridge/.test/crypto.test.mjs —— T3 验收：企微 AES-256-CBC 加解密往返 + receiveId 校验 + sha1 签名
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { encryptWeCom, decryptWeCom, verifyWeComSignature } from "../server.mjs";

const AES_KEY = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG"; // 43 字节 encodingAESKey
const CORP = "ww1234567890abcdef";

// 1) 加密 → 解密 往返，明文逐字节一致
const plain = `<xml><Content>V3 《岁岁平安》 · 阶段1-2 · 平台点众</Content><MsgId>123456</MsgId></xml>`;
const enc = encryptWeCom(plain, AES_KEY, CORP);
const dec = decryptWeCom(enc, AES_KEY, CORP);
assert.equal(dec, plain, "往返解密应与原文逐字节一致");

// 2) receiveId 不匹配必须抛错（防跨应用串扰）
const otherCorp = "ww9999999999999999";
assert.throws(() => decryptWeCom(enc, AES_KEY, otherCorp), /receiveId mismatch/);

// 3) 签名验证：正确签名过、篡改签名拒
const token = "testtoken", ts = "1699999999", nonce = "nonce123";
const sig = crypto.createHash("sha1").update([token, ts, nonce, enc].sort().join("")).digest("hex");
assert.equal(verifyWeComSignature(token, ts, nonce, enc, sig), true, "正确签名应通过");
assert.equal(verifyWeComSignature(token, ts, nonce, enc, "deadbeef"), false, "错误签名应拒绝");

// 4) 密钥长度必须是 43 字节（否则 base64 解出非 32B key）
assert.equal(Buffer.from(AES_KEY + "=", "base64").length, 32, "encodingAESKey+\"=\" 应解出 32B key");

console.log("T3 crypto.test: PASS (4/4)");
