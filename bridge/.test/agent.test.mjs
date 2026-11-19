// bridge/.test/agent.test.mjs —— T4 验收：正常收尾 / 超时看门狗 / STOP 宽限 kill / 同会话串行排队
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createRunner } from "../run-agent.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 假 opencode 子进程：可编程 stdout/退出时机，记录收到的信号 */
function makeFakeChild(script) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.stdinData = "";
  child.stdin.on("data", (c) => (child.stdinData += c)); // 记录喂给 agent 的完整输入
  child.killed = [];
  child.kill = (sig) => {
    child.killed.push(sig);
    if (script.onKill) script.onKill(sig, child);
    return true;
  };
  setTimeout(() => {
    if (script.out) child.stdout.write(script.out);
    if (script.err) child.stderr.write(script.err);
    if (script.exitAt != null) setTimeout(() => child.emit("exit", script.exitCode ?? 0, null), script.exitAt);
  }, script.startDelay ?? 5);
  return child;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "runner-test-"));
const sessionsPath = path.join(tmp, "sessions.json");
fs.writeFileSync(sessionsPath, JSON.stringify({ sessions: [{ sessionId: "sid-1", title: "T", running: false, updatedAt: "2026-10-19T00:00:00Z" }] }));

// 1) 正常收尾：JSON 行解析 assistant 文本 + batchId 回填 + running 复位
{
  const children = [];
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 5000,
    spawnFn: () => { const c = makeFakeChild({ out: '{"type":"session","sessionID":"ses_fake001"}\n{"type":"text","part":{"text":"批 3/3 全绿 batch-20261019-1010 完成"},"sessionID":"ses_fake001"}\n', exitAt: 20, exitCode: 0 }); children.push(c); return c; },
  });
  const got = await new Promise((resolve) => {
    runner.submit("sid-1", "V3 《书》", "T", resolve);
  });
  assert.equal(got.exitCode, 0);
  assert.ok(got.text.includes("全绿"), "应解析出正文");
  assert.equal(got.sessionId, "ses_fake001", "应从 JSON 流取回真实 sessionID");
  assert.equal(got.batchId, "batch-20261019-1010", "应从输出提取 batchId");
  const store = JSON.parse(fs.readFileSync(sessionsPath, "utf8"));
  assert.equal(store.sessions[0].sessionId, "ses_fake001", "本地占位键应换成真 sessionID");
  assert.equal(store.sessions[0].batchId, "batch-20261019-1010", "batchId 应回填映射表");
  assert.equal(store.sessions[0].running, false, "结束后 running 应复位");
  assert.ok(fs.existsSync(got.logFile), "stderr 应落盘日志文件");
  assert.equal(runner.isRunning("sid-1"), false);
  assert.ok(children[0].stdinData.includes("作者正在飞书与你实时对话"), "stdin 应带对话人设前缀");
  assert.ok(children[0].stdinData.endsWith("V3 《书》"), "用户原话应完整保留在尾部");
  console.log("  1 正常收尾+人设前缀 PASS");
}

// 2) 超时看门狗：不退出的子进程被 SIGTERM
{
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 100, killGraceMs: 50,
    spawnFn: () => makeFakeChild({ onKill: (sig, c) => c.emit("exit", null, sig) }), // 收 SIGTERM 即退
  });
  const got = await new Promise((resolve) => runner.submit("sid-1", "慢任务", "T", resolve));
  assert.ok(got.timedOut, "超时应标记 timedOut");
  assert.ok(got.signal === "SIGTERM" || got.signal === "SIGKILL", "应有终止信号");
  console.log("  2 超时看门狗 PASS");
}

// 3) STOP：先 SIGTERM，宽限后仍存活则 SIGKILL；队列被清空
{
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 60000, killGraceMs: 60,
    spawnFn: () => makeFakeChild({
      onKill: (sig, c) => { if (sig === "SIGKILL") c.emit("exit", null, sig); }, // SIGTERM 不理，SIGKILL 才退
    }),
  });
  let doneCount = 0;
  runner.submit("sid-1", "长任务", "T", () => doneCount++);
  await sleep(20);
  runner.submit("sid-1", "排队消息1", "T", () => doneCount++);
  const stop = runner.stopNow("sid-1");
  assert.equal(stop.wasRunning, true, "应识别到在跑");
  assert.equal(stop.clearedQueued, 1, "应清空 1 条待发队列");
  const r = await new Promise((resolve) => {
    const t = setInterval(() => { if (!runner.isRunning("sid-1")) { clearInterval(t); resolve(); } }, 20);
  });
  assert.equal(doneCount, 0, "被停任务与其排队消息都不应回调完成");
  console.log("  3 STOP 宽限+清队 PASS");
}

// 4) 同会话串行：running 时提交入队，前一个结束后自动出队
{
  let scriptIdx = 0;
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 5000,
    spawnFn: () => makeFakeChild({ out: `{"type":"text","part":{"text":"第${++scriptIdx}个任务完成"},"sessionID":"ses_fake001"}\n`, exitAt: 30, exitCode: 0 }),
  });
  const order = [];
  runner.submit("sid-1", "A", "T", () => order.push("A"));
  const qb = runner.submit("sid-1", "B", "T", () => order.push("B"));
  const qc = runner.submit("sid-1", "C", "T", () => order.push("C"));
  assert.equal(qb.queued, true, "在跑时提交应标记 queued");
  assert.equal(qb.len, 1, "B 应为队列第 1 条");
  assert.equal(qc.queued, true);
  assert.equal(qc.len, 2, "C 应为队列第 2 条");
  assert.equal(runner.queueLen("sid-1"), 2, "queueLen 应报告队列深度 2");
  await sleep(400);
  assert.deepEqual(order, ["A", "B", "C"], "同会话必须串行且保序");
  assert.equal(scriptIdx, 3, "应恰好 spawn 3 次");
  assert.equal(runner.queueLen("sid-1"), 0, "排空后 queueLen 归 0");
  console.log("  4 串行队列+排队深度 PASS");
}

// 5) stylePrefix 可关：空串时 stdin 只有用户原话（逃生口，防止前缀污染特殊任务）
{
  const children = [];
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 5000, stylePrefix: "",
    spawnFn: () => { const c = makeFakeChild({ out: '{"type":"text","part":{"text":"ok"},"sessionID":"ses_fake001"}\n', exitAt: 10, exitCode: 0 }); children.push(c); return c; },
  });
  await new Promise((resolve) => runner.submit("sid-1", "裸指令", "T", resolve));
  assert.equal(children[0].stdinData, "裸指令", "stylePrefix 空串时 stdin 应为纯用户原话");
  console.log("  5 stylePrefix 逃生口 PASS");
}

// 6) `-s` 传参锁死（2026-10-19 事故回归案）：ses_ 开头 runKey 必须传 -s 续会话；占位键禁传
{
  const spawns = [];
  const runner = createRunner({
    sessionsPath, projectRoot: tmp, timeoutMs: 5000, stylePrefix: "",
    spawnFn: (bin, args) => { spawns.push(args); return makeFakeChild({ out: '{"type":"text","part":{"text":"ok"},"sessionID":"ses_continued"}\n', exitAt: 10, exitCode: 0 }); },
  });
  await new Promise((resolve) => runner.submit("ses_continued000111222", "续会话消息", "T", resolve));
  assert.ok(spawns[0].includes("-s") && spawns[0].includes("ses_continued000111222"), `ses_ 键必须传 -s，实际 args=${spawns[0].join(" ")}`);
  await new Promise((resolve) => runner.submit("feishu-1760000000-abc123", "新会话消息", "T", resolve));
  assert.ok(!spawns[1].includes("-s"), `占位键禁传 -s，实际 args=${spawns[1].join(" ")}`);
  console.log("  6 -s 传参锁死 PASS");
}

console.log("T4 agent.test: PASS (6/6)");
