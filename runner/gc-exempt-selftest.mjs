// runner/gc-exempt-selftest.mjs —— gc-exempt 纯函数合成测试（跨平台，零真实进程/零文件依赖真实回执）
//   用法: node runner/gc-exempt-selftest.mjs
//   断言集 = plan T2 八项（spec §5）。
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readReceipts, exemptPorts } from './gc-exempt.mjs';

let checks = 0;
const check = (cond, label) => { assert.ok(cond, label); checks++; };

const rc = (over = {}) => ({
  key: 'a'.repeat(64), port: 58804, chromePid: 23176,
  profile: 'credtest-凤凰网-0b5028e76bc3-b2cd264eb3bf',
  plat: '凤凰网', ...over,
});
const proc = (pid, cmd) => ({ pid, cmd });

// ── exemptPorts 判据 ─────────────────────────────────────────────
{
  // 1. 死 pid（不在进程表）→ 不豁免
  const r = exemptPorts([rc()], [proc(111, '--remote-debugging-port=58804 --user-data-dir=x')]);
  check(r.exemptPorts.size === 0 && r.missed.length === 1, '1 死 pid 不豁免');
}
{
  // 2. pid 活但 cmd 无 port 标志且无 profile 名 → 不豁免（pid 复用成别的 Chrome）
  const r = exemptPorts([rc()], [proc(23176, '--remote-debugging-port=9999 --user-data-dir=other')]);
  check(r.exemptPorts.size === 0 && r.missed.length === 1, '2 pid 活但端口/profile 都不沾边不豁免');
}
{
  // 3. cmd 含 port 标志 → 豁免
  const r = exemptPorts([rc()], [proc(23176, 'chrome --remote-debugging-port=58804 --user-data-dir=C:\\x\\credtest-凤凰网-abc')]);
  check(r.exemptPorts.has(58804) && r.matched.length === 1 && r.missed.length === 0, '3 port 标志匹配豁免');
}
{
  // 4. 子进程口径：cmd 只含 profile 名、无 port 标志 → 其 port 已在 exemptPorts（主进程判过），
  //    本断言验证 exemptProfiles 收录该 profile（chrome-gc 按两集合判每进程）
  const r = exemptPorts(
    [rc(), rc({ chromePid: 999 })],                                   // 主进程 + 子进程各一条回执同 profile
    [proc(23176, 'chrome --remote-debugging-port=58804'),
     proc(999, 'chrome --type=renderer --user-data-dir=C:\\x\\credtest-凤凰网-0b5028e76bc3-b2cd264eb3bf')],
  );
  check(r.exemptPorts.has(58804) && r.exemptProfiles.has('credtest-凤凰网-0b5028e76bc3-b2cd264eb3bf')
    && r.missed.length === 0, '4 子进程 profile 名收录、port 集合含主 port');
}
{
  // 5. 坏收据单条（port 越界）→ 该条跳过、其余条目仍豁免（readReceipts 层）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcex-'));
  const f = path.join(dir, 'r.json');
  fs.writeFileSync(f, JSON.stringify({
    version: 1,
    records: [
      ['b'.repeat(64), { port: 99, chromePid: 1, profile: 'credtest-x-1', plat: '凤凰' }],   // port 越界
      ['c'.repeat(64), { port: 60000, chromePid: 2, profile: 'credtest-y-2', plat: '知乎' }],
    ],
  }));
  const { receipts, warnings } = readReceipts([f]);
  check(receipts.length === 1 && receipts[0].port === 60000, '5a 坏条目跳过、好条目保留');
  check(warnings.length === 1 && warnings[0].includes('回执损坏跳过'), '5b 坏条目打 warning 不静默');
  fs.rmSync(dir, { recursive: true, force: true });
}
{
  // 6. 文件 SyntaxError → 空集 + 「读取失败」warning（禁静默）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcex-'));
  const f = path.join(dir, 'bad.json');
  fs.writeFileSync(f, '{ not json');
  const { receipts, warnings } = readReceipts([f]);
  check(receipts.length === 0 && warnings.length === 1 && warnings[0].includes('读取失败'), '6 解析失败零豁免+必打日志');
  fs.rmSync(dir, { recursive: true, force: true });
}
{
  // 7. 主文件不存在 → 回退 legacy；两个都不存在 → 空集零 warning（正常态）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcex-'));
  const legacy = path.join(dir, 'verified-login-sessions.json');
  fs.writeFileSync(legacy, JSON.stringify({
    version: 1,
    records: [['d'.repeat(64), { port: 41001, chromePid: 7, profile: 'credtest-legacy-1', plat: '番茄' }]],
  }));
  const a = readReceipts([path.join(dir, 'nope.json'), legacy]);
  check(a.receipts.length === 1 && a.file === legacy && a.warnings.length === 0, '7a 主缺回退 legacy');
  const b = readReceipts([path.join(dir, 'nope1.json'), path.join(dir, 'nope2.json')]);
  check(b.receipts.length === 0 && b.warnings.length === 0 && b.file === null, '7b 全缺=空集零 warning（回旧行为）');
  fs.rmSync(dir, { recursive: true, force: true });
}
{
  // 8. FORCE 语义在 chrome-gc 侧（本模块不感知 FORCE）——结构断言锁口径
  const src = fs.readFileSync(new URL('./chrome-gc.mjs', import.meta.url), 'utf8');
  check(/CHROME_GC_FORCE !== '1'/.test(src), '8a chrome-gc 保留 FORCE 总闸');
  const forceIdx = src.indexOf("CHROME_GC_FORCE !== '1'");
  const exemptIdx = src.indexOf('exemptPorts(');
  check(forceIdx > 0 && exemptIdx > forceIdx, '8b 回执豁免计算位于 FORCE!==1 分支内');
}

// 真源结构核对：gc-exempt 被 chrome-gc 引用
{
  const src = fs.readFileSync(new URL('./chrome-gc.mjs', import.meta.url), 'utf8');
  check(src.includes("from './gc-exempt.mjs'"), '9 chrome-gc 已 import gc-exempt');
}

console.log(`PASS ${checks} assertions: gc-exempt 读回执容错 + 豁免判据 + FORCE 口径 + 接线存在（全合成 fixture）`);
