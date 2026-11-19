#!/usr/bin/env bash
# runner/gw-restart-guard.sh —— 带「在途批闸」的本机网关 kill+重启（2026-10-31 作者令「要」，RCA batch-20261031-1530-b）
#
# 为什么存在：裸 `kill $(pgrep -f "[g]ateway.mjs")` + 重启是文档纪律，人会忘。本次实证=机器1 网关在 L4 池
#   在途时被外部 kill → shutdown 连坐杀池 → 6 任务同刻 `l4:exitnull` 全灭。本脚本把闸从「纪律」升为「工具强制」。
#
# 闸（任一命中即拒绝重启，exit 4）：
#   ① /health 的 batch 存在且 settled=false
#   ② 任一平台 running>0 或 waiting>0、或 L2 busy>0、或 l1Holders 非空
# 跳闸：GW_FORCE=1（仍打印大字警告 + 谁跳的闸）；作者明令时才用。
#
# 用法（在网关所在机器上跑，Mac 上无网关）：bash runner/gw-restart-guard.sh
# 行为：kill → setsid 拉起（日志 **追加** ~/gw.log，不截断，保留现场）→ 轮询 /health 至 up:true（≤90s）
set -u
GW_PID="$(pgrep -f '[g]ateway.mjs' | head -1)"
if [ -z "${GW_PID}" ]; then
  echo "[guard] 本机无网关进程（pgrep 无命中）→ 直接按 start-gw.sh 拉起"
else
  TOKEN="$(tr '\0' '\n' < "/proc/${GW_PID}/environ" 2>/dev/null | sed -n 's/^GW_TOKEN=//p' | head -1)"
  if [ -z "${TOKEN}" ]; then
    echo "[guard] ABORT: 取不到 GW_TOKEN（/proc/${GW_PID}/environ 不可读）——宁可不重启，等作者人工处理"; exit 5
  fi
  HEALTH="$(curl -s -m 10 -H "Authorization: Bearer ${TOKEN}" http://127.0.0.1:9100/health || true)"
  if [ -z "${HEALTH}" ]; then
    echo "[guard] WARN: /health 无响应（网关可能已僵死）——按无在途批处理继续重启"; HEALTH='{}'
  fi
  NODE_BIN="$(command -v node || echo "$HOME/.local/node25/bin/node")"
  CHECK="$(printf '%s' "${HEALTH}" | "${NODE_BIN}" -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
      try{const h=JSON.parse(s);const reasons=[];
        if(h.batch && h.batch.settled===false) reasons.push("在途批 "+h.batch.batchId+"（"+(h.batch.total||"?")+" 本未收口）");
        for(const [k,p] of Object.entries(h.platforms||{})){ if((p.running||0)>0||(p.waiting||0)>0) reasons.push("平台 "+k+" running="+(p.running||0)+" waiting="+(p.waiting||0)); }
        if(((h.l2||{}).busy||0)>0) reasons.push("L2 busy="+(h.l2.busy));
        if((h.l1Holders||[]).length) reasons.push("L1 持锁 "+h.l1Holders.length+" 个");
        process.stdout.write(reasons.join(" | "));
      }catch(e){process.stdout.write("");}
    });' 2>/dev/null)"
  if [ -n "${CHECK}" ] && [ "${GW_FORCE:-0}" != "1" ]; then
    echo "[guard] ❌ 拒绝重启（在途工作未收口）：${CHECK}"
    echo "[guard] → 等批收口后再重启；确属作者明令要带伤重启才用 GW_FORCE=1（L4 池已由 gateway.mjs 豁免连坐）"
    exit 4
  fi
  if [ -n "${CHECK}" ]; then
    echo "[guard] ⚠️⚠️ GW_FORCE=1 跳过在途闸（作者明令才允许）：${CHECK}"
  fi
  kill "${GW_PID}" && echo "[guard] 已发 SIGTERM 给 pid=${GW_PID}（在途闸已过 / GW_FORCE）"
  for i in $(seq 1 40); do pgrep -f '[g]ateway.mjs' >/dev/null || break; sleep 0.25; done
fi
setsid bash -c "exec \$HOME/chrome-auto-memory/start-gw.sh >> \$HOME/gw.log 2>&1" < /dev/null > /dev/null 2>&1 &
for i in $(seq 1 90); do
  sleep 1
  NODE_BIN="$(command -v node || echo "$HOME/.local/node25/bin/node")"
  if curl -s -m 5 -H "Authorization: Bearer ${TOKEN:-$(tr '\0' '\n' < "/proc/$(pgrep -f '[g]ateway.mjs' | head -1)/environ" 2>/dev/null | sed -n 's/^GW_TOKEN=//p' | head -1)}" http://127.0.0.1:9100/health 2>/dev/null | grep -q '"up": *true'; then
    echo "[guard] ✅ 网关已重启且 up:true（${i}s）"; exit 0
  fi
done
echo "[guard] ⚠️ 90s 内未探到 up:true → 看 ~/gw.log 尾部，按 §0 兜底处理"; exit 3
