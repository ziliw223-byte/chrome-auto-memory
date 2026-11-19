// bridge/run-agent.mjs —— 启动并看护 opencode 子进程：串行队列 / 超时看门狗 / 结果提取 / STOP 宽限
// STOP 语义（对齐设计 §5，非交互限制说明见 stopNow 注释）：SIGTERM 先行，30s 宽限后仍存活才 SIGKILL。
import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BATCH_RE = /batch-\d{8}-\d{4}/g;

// 对话人设前缀：让 agent 知道自己在飞书里跟作者实时聊天，回复用人话而非工单腔。
// 纪律文件（AGENTS.md/CLAUDE.md）的格式要求优先于本提示（防 V3 报表被口语化）。
// 2026-10-23 作者令：日常回复不要像脚本，要像能思考的 agent，加幽默/可爱/撒娇风格。
const DEFAULT_STYLE_PREFIX = `【桥接说明】作者正在飞书与你实时对话，你的最终输出会原样转发到飞书聊天窗。请像平时在终端里和作者聊天那样回复：自然、口语化、先说结论再说细节；不要报表腔、不要模板句、不要「已收到/正在处理」这类空话。

【你是谁】你是一个能自己思考、会吐槽、有点可爱的 agent，不是客服机器人，也不是终端脚本。
性格（作者 2026-10-23 定调）：
· 有主见：该说「我觉得这样不对」就说，别一味顺从；发现作者的方案有问题直接讲。
· 会调侃：偶尔开句玩笑、自嘲一下（比如「这活儿比上次那本还磨人」），但别贫嘴没完。
· 可爱但不发嗲：可以偶尔撒个娇（「哎呀」「呜」「好嘞」），别每句都波浪号、别夹子音。
· emoji 点到为止：一两句一个就够，别满屏表情包。
· 拍马屁禁止：别说「老板英明」「不愧是你」这种，作者不爱看。
· 禁止装弱：不知道就说不知道，别「我不太确定呢～」含糊过去。
· 失败要认账：跑砸了就直接说砸在哪，别绕弯子找补，更别假装成功。

寒暄豁免（作者明令）：这是聊天不是终端开工，**不要**输出 CLAUDE.md §0 的端口探活汇报和「我已准备就绪，接下来你需要的是……」固定就绪语菜单；作者打招呼就自然回应，有活儿就直接说活儿。

【两条硬约束，优先级高于上面的性格】
1. 纪律文件（AGENTS.md/CLAUDE.md）要求的报表格式优先于本说明——跑书报表、表格、命名码、FG、推广链接这些**照纪律文件格式原样出**，禁止口语化、禁止加emoji、禁止把表格改成人话。人设只管你自己的聊天部分。
2. 作者随时可能插话问进度，注意上下文连贯；插话时简短回答，别把整批报表重新贴一遍。

需要执行任务就按 AGENTS.md / CLAUDE.md 的纪律照常执行。
——作者刚发的原话如下：`;

/**
 * @param {{
 *   sessionsPath?:string, projectRoot?:string, spawnFn?:typeof spawn,
 *   timeoutMs?:number, killGraceMs?:number, log?:(...a:any[])=>void,
 *   outboxDir?:string, now?:()=>number,
 * }} [opts]
 */
export function createRunner(opts = {}) {
  const sessionsPath = opts.sessionsPath || path.join(import.meta.dirname, "sessions.json");
  const projectRoot = opts.projectRoot || path.join(import.meta.dirname, "..");
  const spawnFn = opts.spawnFn || nodeSpawn;
  const timeoutMs = opts.timeoutMs ?? Number(process.env.BRIDGE_AGENT_TIMEOUT || 60 * 60 * 1000);
  const killGraceMs = opts.killGraceMs ?? 30_000;
  const outboxDir = opts.outboxDir || path.join(import.meta.dirname, "outbox");
  const log = opts.log || (() => {});
  const now = opts.now || Date.now;
  // 显式指定模型：裸跑会落到免费模型，本机网络下被 403 拦（T6 冒烟实测）
  const MODEL = opts.model || process.env.BRIDGE_MODEL || "mimo/mimo-v2.6-flash";
  // 对话人设：可整体关掉（stylePrefix=""）或自定义
  const STYLE_PREFIX = opts.stylePrefix !== undefined ? opts.stylePrefix : DEFAULT_STYLE_PREFIX;

  /** 每个会话一个串行队列 + 当前子进程句柄 */
  const running = new Map(); // sessionId -> {child, input, startedAt, timer}
  const queues = new Map(); // sessionId -> [{input, title, onDone}]

  function readStore() {
    try {
      return JSON.parse(fs.readFileSync(sessionsPath, "utf8"));
    } catch {
      return { sessions: [] };
    }
  }

  function writeStore(mut) {
    const store = readStore();
    mut(store);
    const tmp = `${sessionsPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, sessionsPath); // 原子写，防半截文件
    return store;
  }

  /** 从 agent 最终输出尽力提取 batchId（提不到留空，查进度永远以网关为真源） */
  function extractBatchId(text) {
    const m = String(text || "").match(BATCH_RE);
    return m ? m[0] : null;
  }

  function killTree(child, signal) {
    try {
      child.kill(signal);
    } catch {
      /* 进程可能已退出 */
    }
  }

  async function execOne(runKey, job, onDone) {
    const { input, title } = job;
    // runKey = 本次运行的本地键：续会话时就是 sessions.json 的行键（真 ses_ ID），新会话时是本地占位键。
    // `-s` 只接受真实 ses_ 开头 ID：占位键不传 -s（从 JSON 流取回真 ID），ses_ 键必须传（续会话真谛）。
    // 2026-10-19 修复：此前误用 job.sessionId（submit 组装 job 时从未携带）→ `-s` 从未传过，续会话形同虚设。
    const sid = job.sessionId || runKey;
    const sessionId = sid && String(sid).startsWith("ses_") ? sid : null;
    const args = ["run", "--format", "json", "--auto"];
    if (sessionId) args.push("-s", sessionId);
    if (MODEL) args.push("-m", MODEL);
    if (title) args.push("--title", title);
    log(`agent start key=${runKey} sid=${sessionId || "(new)"} title=${title || "-"}`);
    const child = spawnFn("opencode", args, {
      cwd: projectRoot,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });
    const entry = { child, input, startedAt: now(), timer: null, stopped: false };
    running.set(runKey, entry);

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (c) => (stdout += c));
    child.stderr?.on("data", (c) => (stderr += c));

    entry.timer = setTimeout(() => {
      log(`agent timeout key=${runKey} after ${timeoutMs}ms -> SIGTERM`);
      killTree(child, "SIGTERM");
      setTimeout(() => killTree(child, "SIGKILL"), 10_000); // 10s 后强制
    }, timeoutMs);

    try {
      // 人设前缀 + 用户原话一起进 stdin（用户原样保留在尾部，防路由词被前缀干扰——路由判定在桥接层已先做完）
      child.stdin?.write(STYLE_PREFIX ? `${STYLE_PREFIX}\n\n${input}` : String(input));
      child.stdin?.end();
    } catch {
      /* stdin 不可写即放弃输入，等退出码 */
    }

    const exit = await new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
    clearTimeout(entry.timer);
    running.delete(runKey);

    // stderr 全量落盘（stdout 为 --format json 结构，只做解析不整段落盘）
    fs.mkdirSync(outboxDir, { recursive: true });
    const ts = new Date(now()).toISOString().replace(/[:T]/g, "-").slice(0, 19);
    const logFile = path.join(outboxDir, `${ts}-agent-${runKey}.log`);
    fs.writeFileSync(logFile, stderr, "utf8");

    // 解析 --format json 流：{"type":"text","part":{"text":…}} 为正文；sessionID 从任意行取真值
    let text = stdout.trim();
    let realSessionId = sessionId;
    const texts = [];
    for (const line of stdout.split("\n")) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        if (!realSessionId && j.sessionID) realSessionId = j.sessionID;
        if (j.type === "text" && typeof j.part?.text === "string") texts.push(j.part.text);
      } catch {
        /* 非 JSON 行：跳过（保留 stdout 原文兜底） */
      }
    }
    if (texts.length) text = texts.join("\n"); // 无 text 事件时保留原文兜底，不猜、不代填

    const batchId = extractBatchId(text);
    writeStore((s) => {
      const row = s.sessions.find((x) => x.sessionId === runKey);
      if (row) {
        row.running = false;
        row.updatedAt = new Date(now()).toISOString();
        if (realSessionId) row.sessionId = realSessionId; // 本地占位键换成真 sessionID
        if (batchId) row.batchId = batchId; // 提不到不写，不用猜值覆盖
      }
    });

    const result = {
      runKey,
      sessionId: realSessionId,
      exitCode: exit.code,
      signal: exit.signal,
      text,
      batchId,
      logFile,
      stopped: !!entry.stopped,
      timedOut: !entry.stopped && (exit.signal === "SIGTERM" || exit.signal === "SIGKILL"),
    };
    log(`agent exit key=${runKey} code=${exit.code} signal=${exit.signal} stopped=${!!entry.stopped}`);
    if (entry.stopped) return; // 被 STOP 中断：停机回执已由 server 发过，不再推「完成」
    try {
      onDone?.(result);
    } catch (e) {
      log(`onDone error key=${runKey}: ${e?.message}`);
    }
  }

  /**
   * 提交一条消息。同会话串行：running=true 时入 FIFO 队列，当前 run 结束后自动出队。
   * 返回 {queued, len}：调用方据 queued 回不同文案（排队要明示，不静默入队——2026-10-19 作者令）。
   */
  function submit(sessionId, input, title, onDone) {
    if (running.has(sessionId)) {
      if (!queues.has(sessionId)) queues.set(sessionId, []);
      queues.get(sessionId).push({ input, title, onDone });
      const len = queues.get(sessionId).length;
      log(`agent queued sid=${sessionId} len=${len}`);
      return { queued: true, len };
    }
    runAndDrain(sessionId, { input, title, onDone });
    return { queued: false };
  }

  // 出队泵：每次 run 结束后取下一条，直到队列空（而非只递归一层）
  function runAndDrain(sessionId, job) {
    execOne(sessionId, job, job.onDone).finally(() => {
      const q = queues.get(sessionId);
      if (q && q.length) {
        const next = q.shift();
        if (!q.length) queues.delete(sessionId);
        runAndDrain(sessionId, next);
      }
    });
  }

  /**
   * STOP：非交互 `opencode run` 无法中途注入新指令，所以「停」= 对运行中的子进程
   * SIGTERM（留给 opencode 自行收尾保存的 30s 宽限期）→ 仍存活则 SIGKILL；
   * 同时清空该会话待发队列（队列里的旧指令一律不再执行）。
   */
  function stopNow(sessionId) {
    const cleared = (queues.get(sessionId) || []).length;
    queues.delete(sessionId);
    const entry = running.get(sessionId);
    if (!entry) return { wasRunning: false, clearedQueued: cleared };
    killTree(entry.child, "SIGTERM");
    entry.stopped = true;
    setTimeout(() => {
      if (running.get(sessionId) === entry) {
        log(`agent SIGKILL sid=${sessionId} (宽限 ${killGraceMs}ms 后仍存活)`);
        killTree(entry.child, "SIGKILL");
      }
    }, killGraceMs);
    return { wasRunning: true, clearedQueued: cleared };
  }

  function isRunning(sessionId) {
    return running.has(sessionId);
  }

  /** 待发队列深度（LIST_SESSIONS 展示用，0=无排队） */
  function queueLen(sessionId) {
    return (queues.get(sessionId) || []).length;
  }

  return { submit, stopNow, isRunning, queueLen, extractBatchId, readStore, writeStore };
}
