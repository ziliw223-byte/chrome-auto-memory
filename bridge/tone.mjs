// bridge/tone.mjs —— 桥接层回执文案库（2026-10-23 作者令：日常回复要像能思考的 agent，
//                     加幽默/可爱/撒娇风格，不要像个脚本）
//
// 为什么文案要集中在这里：桥接层的 ack/停止/授权/异常话术不经过 agent，人设前缀
// （run-agent.mjs DEFAULT_STYLE_PREFIX）管不到它们，是「僵硬」的主要来源。
// 本文件只管「怎么说」，硬信息（退出码/日志路径/batchId/身份码/错误原文）由调用方
// 传入占位符，**一个字都不许在这里被吞掉或改写**（红线：禁截断失真）。
//
// 风格纪律（作者 2026-10-23 定调）：
//   · 先说结论再说细节；偶尔撒娇但不发嗲；每类备 2~3 条轮换，避免每条一模一样像脚本
//   · emoji 点到为止，不许满屏
//   · 例外：授权/身份码类回执**固定单条**（作者要照抄 ou_xxx 开通，变体容易看花眼）
//   · 例外：GREETING_REPLY「总裁哥哥我在。」为作者明令一字不改，在 server.mjs 不在本文件

/** 从变体数组里取一条（空数组返回空串，调用方不崩） */
export function pick(arr) {
  return Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : "";
}

// ───────────────────────── 提交回执（ack） ─────────────────────────
// 占位符 {t}=会话标题  {n}=排队位次
export const ACK_NEW = [
  "好嘞～「{t}」这就开跑，跑完我喊你，你先忙别的去 👋",
  "「{t}」开跑了～有进展我叫你，想看进度随时发「查进度」",
  "安排！「{t}」已经在跑了，完事我第一时间喊你",
];
export const ACK_QUEUE = [
  // 三条都必须带 {t}：作者连发多条时，不带书名根本不知道排的是哪句（2026-10-23 测试抓出）
  "哎呀，「{t}」上一条还在磨，你这条我乖乖排到第 {n} 位啦，一腾出手就办～想插队就发「停」",
  "「{t}」手上还有活，你这条排第 {n} 位了哦，等它忙完就轮到～想插队发「停」",
  "稍等哈，「{t}」前一条没跑完，这条我排第 {n} 位，前面一完事立刻办。等不及就发「停」",
];
export const ACK_CONTINUE = [
  "好，「{t}」接着办，完事叫你",
  "收到，「{t}」继续～跑完喊你",
];

// ───────────────────────── 完成回执（result） ─────────────────────────
// 占位符 {t}=标题  {code}=退出码  {batch}=「，batchId=xxx」或空  {log}=日志路径
export const DONE_OK = [
  "搞定！「{t}」跑完了，你过目 👇",
  "「{t}」跑完了，结果在这儿 👇",
  "完事儿～「{t}」成了，瞅瞅 👇",
];
export const DONE_TIMEOUT = [
  "呜…「{t}」卡太久被看门狗掐了（日志：{log}），你看看要不要重来",
  "「{t}」超时挂了，看门狗动的手（日志：{log}）。要不要再跑一次你说了算",
];
export const DONE_FAIL = [
  "哎，「{t}」退出码 {code}{batch}（日志：{log}），你看看啥情况 👇",
  "「{t}」没跑成，退出码 {code}{batch}（日志：{log}），错误原文在这儿 👇",
];

// ───────────────────────── 停止回执（STOP） ─────────────────────────
// 占位符 {t}=标题  {n}=被清掉的排队条数
export const STOP_RUNNING = [
  "喊停啦～「{t}」已经发 SIGTERM，30 秒还不肯退就强杀；排着的 {n} 条也一并作废了哦",
  "停了停了～先温柔让它收尾（SIGTERM），30 秒不退就强杀，排着的 {n} 条作废",
];
export const STOP_IDLE_QUEUED = [
  "「{t}」本来就没在跑，不用停～倒是帮你清掉了 {n} 条排着的旧消息",
];
export const STOP_NOTHING = [
  "本来就没在跑啥，不用停～",
  "没东西可停呀，你是不是记错啦",
];

// ───────────────────────── 会话列表（LIST_SESSIONS） ─────────────────────────
export const LIST_EMPTY = [
  "现在没有未关闭的会话～发 V3 + 书单就能开新批次",
];
export const LIST_HEAD = "现在这几个会话在跑/待命："; // 后接逐行明细

// ───────────────────────── 查进度（QUERY_STATUS） ─────────────────────────
export const STATUS_DOWN = [
  "网关这会儿连不上。本机跑手不受影响，要复活按 CLAUDE.md 来～",
];
export const STATUS_IDLE = [
  "网关活着，眼下没有在途批次（dry={dry}）",
];
// 有在途批次：{bid} {n} {created} {settled} {file}
export const STATUS_BATCH = "在途批次 {bid}：{n} 本，创建 {created}，settled={settled}。{file}";

// ───────────────────────── 授权（固定单条，不轮换） ─────────────────────────
// 占位符 {oid}=身份码  {n}=名单人数
export const AUTH_OWNER_ONLY = "授权管理仅限作者本人哦。";
export const AUTH_ALREADY_OWNER = "这就是你本人呀，不用授权～";
export const AUTH_GRANTED = "已授权 {oid}，现在名单 {n} 人。";
export const AUTH_REVOKED = "已收回 {oid} 的授权，名单剩 {n} 人。";
export const AUTH_LIST_HEAD = "授权名单（{n} 人）："; // 后接逐行 + 你本人
// 上报 owner（未授权用户想指挥）—— 固定单条，身份码一个字不许动
export const AUTH_REPORT_STRANGER =
  "⚠️ 有未授权用户想指挥我：身份码 {oid}。回复「授权 {oid}」开通，「取消授权 {oid}」收回。";
// 回绝未授权者 —— 固定单条
export const AUTH_REJECT = "这个号还没授权哦～身份码 {oid}，发作者「授权 {oid}」开通就能用啦。";

// ───────────────────────── RESET（清上下文）回执 ─────────────────────────
// 2026-10-23 新增：清上下文是纯路由动作，没必要再烧一次 agent，桥接层直接回。
export const RESET_PURE = [
  "好，上下文清了，咱们从头来～你想说啥？",
  "清干净啦，之前聊的都翻篇了，你接着说",
];
export const RESET_WITH_TEXT = "好，前面的翻篇～「{t}」新话题这就开跑，完事叫你 👋";

// ───────────────────────── 异常 ─────────────────────────
// 占位符 {msg}=错误原文（一个字不许改写）
export const ERR_HANDLER = [
  "哎呀出岔子了：{msg}",
  "呜，处理的时候炸了：{msg}",
];

// ───────────────────────── 上下文清理（ctx.mjs）回执 ─────────────────────────
export const CTX_COMPACTED = "（上下文有点长，我偷偷瘦身了一下，接着聊不费劲～）";
export const CTX_PRUNED = "（顺手清了 {n} 个旧会话，最近 5 个留着呢）";
export const CTX_STALE_CLOSED = "（发现 {n} 个会话记录已经找不到了，帮你标成已结束）";

/** 模板填充：只替换已知占位符，未知的原样保留（防误吞硬信息） */
export function fill(tpl, vars = {}) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** 便捷：取一条变体并填充 */
export function say(pool, vars = {}) {
  return fill(pick(pool), vars);
}
