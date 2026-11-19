// bridge/.test/tone.test.mjs —— 2026-10-23 验收：文案人性化 + 硬信息零损失
//
// 两条主线：
//   ① residueAfterReset：清上下文消息去掉路由词后剩什么（决定要不要再烧一次 agent）
//   ② 文案填充：硬信息（退出码/日志路径/batchId/身份码/排队位次）必须一个不少地
//      出现在回执里——这是红线「禁截断失真」在桥接层的落点，也是本次改动最容易
//      出事的地方（文案变口语化时最容易把字段吞掉）。
import assert from "node:assert/strict";
import { residueAfterReset } from "../server.mjs";
import {
  say, fill, pick,
  DONE_OK, DONE_TIMEOUT, DONE_FAIL,
  ACK_NEW, ACK_QUEUE, ACK_CONTINUE,
  STOP_RUNNING, STOP_IDLE_QUEUED, STOP_NOTHING,
  AUTH_GRANTED, AUTH_REVOKED, AUTH_REPORT_STRANGER, AUTH_REJECT,
  LIST_EMPTY, LIST_HEAD,
  STATUS_IDLE, STATUS_BATCH, STATUS_DOWN,
  RESET_PURE, RESET_WITH_TEXT, ERR_HANDLER,
} from "../tone.mjs";

let n = 0;
const ok = (label) => { n++; console.log(`  ✅ ${label}`); };

// ───────────────────────── ① residueAfterReset ─────────────────────────
console.log("── ① residueAfterReset（清上下文残余提取）──");
assert.equal(residueAfterReset("清理上下文"), "", "纯清上下文 → 残余应为空（不烧 agent）");
assert.equal(residueAfterReset("清空上下文"), "", "清空上下文 → 残余应为空");
assert.equal(residueAfterReset("重置"), "", "重置 → 残余应为空");
assert.equal(residueAfterReset("新话题"), "", "新话题 → 残余应为空");
assert.equal(residueAfterReset("换个话题"), "", "换个话题 → 残余应为空");
ok("纯清上下文类消息残余均为空");

assert.equal(residueAfterReset("清理上下文，然后跑《新书》"), "，然后跑《新书》", "带任务残余应保留任务部分");
assert.equal(residueAfterReset("重置 《测试书》 平台点众"), "《测试书》 平台点众", "重置+书单 → 残余=书单");
assert.ok(residueAfterReset("清上下文 V3\n《书》 · 平台点众").includes("《书》"), "清上下文+V3批 → 残余含书单");
ok("带任务的清上下文残余不丢任务");

// ───────────────────────── ② 硬信息零损失 ─────────────────────────
console.log("── ② 硬信息零损失（红线：禁截断失真）──");

// 退出码 / 日志路径 / batchId —— DONE_FAIL
{
  const s = say(DONE_FAIL, { t: "某书", code: 7, batch: "，batchId=batch-20261023-1130", log: "/tmp/x.log" });
  assert.ok(s.includes("7"), `DONE_FAIL 必须含退出码 7，实际: ${s}`);
  assert.ok(s.includes("/tmp/x.log"), `DONE_FAIL 必须含日志路径，实际: ${s}`);
  assert.ok(s.includes("batch-20261023-1130"), `DONE_FAIL 必须含 batchId，实际: ${s}`);
  assert.ok(s.includes("某书"), `DONE_FAIL 必须含书名/标题，实际: ${s}`);
  ok("DONE_FAIL：退出码 + 日志路径 + batchId + 标题 全在");
}
// 超时：日志路径
{
  const s = say(DONE_TIMEOUT, { t: "某书", log: "/tmp/timeout.log" });
  assert.ok(s.includes("/tmp/timeout.log"), `DONE_TIMEOUT 必须含日志路径，实际: ${s}`);
  ok("DONE_TIMEOUT：日志路径在");
}
// 成功：标题
{
  for (const tpl of DONE_OK) {
    const s = fill(tpl, { t: "某书" });
    assert.ok(s.includes("某书"), `DONE_OK 变体必须含标题: ${tpl}`);
  }
  ok("DONE_OK 全部变体含标题");
}
// 排队位次 + 标题
{
  for (const tpl of ACK_QUEUE) {
    const s = fill(tpl, { t: "某书", n: 3 });
    assert.ok(s.includes("3"), `ACK_QUEUE 变体必须含位次: ${tpl}`);
    assert.ok(s.includes("某书"), `ACK_QUEUE 变体必须含标题: ${tpl}`);
  }
  ok("ACK_QUEUE 全部变体含位次+标题");
}
// 停止：SIGTERM / 30 秒 / 强杀 三要素 + 清掉条数
{
  for (const tpl of STOP_RUNNING) {
    const s = fill(tpl, { t: "某书", n: 2 });
    assert.ok(s.includes("SIGTERM"), `STOP_RUNNING 必须含 SIGTERM: ${tpl}`);
    assert.ok(/30/.test(s), `STOP_RUNNING 必须含 30 秒宽限: ${tpl}`);
    assert.ok(s.includes("强杀"), `STOP_RUNNING 必须含强杀: ${tpl}`);
    assert.ok(s.includes("2"), `STOP_RUNNING 必须含清掉条数: ${tpl}`);
  }
  ok("STOP_RUNNING 全部变体含 SIGTERM+30秒+强杀+条数");
  const idle = say(STOP_IDLE_QUEUED, { t: "某书", n: 5 });
  assert.ok(idle.includes("5"), "STOP_IDLE_QUEUED 必须含清掉条数");
  assert.ok(say(STOP_NOTHING).length > 0, "STOP_NOTHING 非空");
  ok("STOP_IDLE_QUEUED 含条数 / STOP_NOTHING 非空");
}
// 身份码 ou_xxx —— 作者要照抄授权，一个字符都不能少
{
  const oid = "ou_a1b2c3d4e5f6g7h8";
  for (const [tpl, name] of [[AUTH_GRANTED, "AUTH_GRANTED"], [AUTH_REVOKED, "AUTH_REVOKED"], [AUTH_REPORT_STRANGER, "AUTH_REPORT_STRANGER"], [AUTH_REJECT, "AUTH_REJECT"]]) {
    const s = fill(tpl, { oid, n: 3 });
    assert.ok(s.includes(oid), `${name} 必须原样含身份码 ${oid}，实际: ${s}`);
  }
  ok("授权类 4 条文案身份码 ou_xxx 原样保留（作者照抄用）");
}
// 查进度：batchId + 本数 + dry 值
{
  const s = fill(STATUS_BATCH, { bid: "batch-20261023-1130", n: 8, created: "2026-10-23T11:30:00", settled: false, file: "\n任务状态：success=6 / failed=2" });
  assert.ok(s.includes("batch-20261023-1130"), "STATUS_BATCH 必须含 batchId");
  assert.ok(s.includes("8"), "STATUS_BATCH 必须含本数");
  assert.ok(s.includes("success=6"), "STATUS_BATCH 必须含任务状态明细");
  const idle = fill(STATUS_IDLE, { dry: false });
  assert.ok(idle.includes("false"), "STATUS_IDLE 必须含 dry 值");
  ok("STATUS_BATCH / STATUS_IDLE 数值字段全在");
}
// 异常：错误原文一个字不改
{
  const msg = "Error: spawn opencode ENOENT (exit 2)";
  for (const tpl of ERR_HANDLER) {
    const s = fill(tpl, { msg });
    assert.ok(s.includes(msg), `ERR_HANDLER 必须原样含错误原文: ${tpl}`);
  }
  ok("ERR_HANDLER 错误原文原样保留");
}

// ───────────────────────── ③ 占位符填充纪律 ─────────────────────────
console.log("── ③ 占位符填充纪律（未知占位符不误删）──");
assert.equal(fill("a {x} b {y}", { x: 1 }), "a 1 b {y}", "未知占位符 {y} 应原样保留");
assert.equal(fill("{n}{n}", { n: "7" }), "77", "重复占位符都替换");
assert.equal(say([]), "", "空变体数组返回空串不崩");
ok("fill 只替换已知占位符 / say 空数组安全");

// ───────────────────────── ④ 变体非空 & 风格抽检 ─────────────────────────
console.log("── ④ 变体池完整性 ─────────────────────────");
const pools = {
  DONE_OK, DONE_TIMEOUT, DONE_FAIL, ACK_NEW, ACK_QUEUE, ACK_CONTINUE,
  STOP_RUNNING, STOP_IDLE_QUEUED, STOP_NOTHING, LIST_EMPTY,
  STATUS_IDLE, STATUS_DOWN, RESET_PURE, ERR_HANDLER,
};
for (const [name, pool] of Object.entries(pools)) {
  assert.ok(Array.isArray(pool) && pool.length >= 1, `${name} 变体池至少 1 条`);
  for (const t of pool) assert.ok(typeof t === "string" && t.length > 0, `${name} 变体非空字符串`);
}
assert.equal(typeof LIST_HEAD, "string", "LIST_HEAD 是字符串");
assert.equal(typeof STATUS_BATCH, "string", "STATUS_BATCH 是字符串");
assert.equal(typeof RESET_WITH_TEXT, "string", "RESET_WITH_TEXT 是字符串");
ok("全部变体池非空、类型正确");

// 随机取一条不崩、能取到
for (let i = 0; i < 20; i++) assert.ok(typeof pick(DONE_OK) === "string");
ok("pick 随机取值 20 次稳定");

// 风格抽检：确认不是旧的工单腔（旧文案特征词应已消失）
const allPools = Object.values(pools).flat().concat([LIST_HEAD, STATUS_BATCH, RESET_WITH_TEXT]);
const stale = ["无活跃会话，无需停止", "已经发 SIGTERM，30 秒还不退就强杀；排着的", "跑完了：", "处理异常：", "已授权 ", "当前授权名单"];
for (const bad of stale) {
  for (const t of allPools) assert.ok(!t.includes(bad), `旧工单腔残留：${bad}`);
}
ok("旧工单腔文案已全部替换");

console.log(`\nT3 tone.test: PASS (${n}/${n} 组断言)`);
