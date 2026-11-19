// bridge/.test/routing.test.mjs —— T3 验收：路由判定逐行断言（STOP 整句精确匹配优先，防「书名含停」误杀）
import assert from "node:assert/strict";
import { decideRoute } from "../server.mjs";

const cases = [
  ["停", "STOP"],
  ["stop", "STOP"],
  ["STOP", "STOP"],
  ["打断", "STOP"],
  ["停止", "STOP"],
  ["V3\n《书名A》 · 阶段1-2、4 · 平台点众", "NEW_SESSION"],
  ["v3 单本点众 《测试书》", "NEW_SESSION"],
  ["来一份书单", "NEW_SESSION"],
  ["派个新批次", "NEW_SESSION"],
  ["查进度", "QUERY_STATUS"],
  ["现在状态怎么样了", "QUERY_STATUS"],
  ["跑到哪了", "QUERY_STATUS"],
  ["新话题", "RESET"],
  ["重置会话", "RESET"],
  // 2026-10-23 新增清上下文词表
  ["清理上下文", "RESET"],
  ["清空上下文", "RESET"],
  ["清上下文", "RESET"],
  ["忘记之前聊的", "RESET"],
  ["重新开始", "RESET"],
  ["换个话题吧", "RESET"],
  ["清会话", "RESET"],
  ["清理记忆", "RESET"],
  // 清上下文 + 带残余任务：仍判 RESET（残余由 residueAfterReset 取出交给 agent）
  ["清理上下文，然后跑《新书》", "RESET"],
  ["重置 《测试书》 平台点众", "RESET"],
  ["新会话", "NEW_SESSION"],
  ["开个新对话吧", "NEW_SESSION"],
  ["列会话", "LIST_SESSIONS"],
  ["会话列表", "LIST_SESSIONS"],
  ["现在有哪些会话", "LIST_SESSIONS"],
  ["列一下未关闭的会话清单", "LIST_SESSIONS"],
  ["这本书《停云记》怎么样", "CONTINUE"], // 书名含「停」但非整句 STOP → 不误杀
  ["帮我看看上一批的命名码", "CONTINUE"],
  ["你好呀，帮我查下命名码", "CONTINUE"], // 非整句寒暄（带任务）→ 不吃秒回，走 agent
  ["", "CONTINUE"],
  ["你好", "GREETING"], // 整句寒暄 → 桥接秒回，不经 agent
  ["在吗", "GREETING"],
  ["Hi", "GREETING"],
  ["嗨", "GREETING"],
];
for (const [input, expected] of cases) {
  assert.equal(decideRoute(input), expected, `decideRoute(${JSON.stringify(input)}) 应为 ${expected}，实际 ${decideRoute(input)}`);
}
console.log(`T3 routing.test: PASS (${cases.length}/${cases.length})`);
