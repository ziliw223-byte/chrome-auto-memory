#!/bin/bash
# 2026-10-19 WSL 迁移：WSL 启动时自动拉起 tailscaled + 网关（由 /etc/wsl.conf [boot] command 调用，root 身份执行）
# 目的：Mac 纯指令端依赖 WSL 侧服务自动恢复，避免 WSL 重启后需人工介入
LOG=/tmp/boot-services.log
echo "[$(date +%T)] boot-services 开始" >> $LOG

# 1) tailscaled（用户级安装在 ~/.local/tailscale，需 root 才能监听端口）
if ! pgrep -f "tailscale/tailscaled" >/dev/null; then
  nohup /home/lenovo/.local/tailscale/tailscaled >> /var/log/tailscaled.log 2>&1 &
  echo "[$(date +%T)] tailscaled 已拉起" >> $LOG
fi

# 2) 等 tailscale 网络就绪（最多 30s）
for i in $(seq 1 30); do
  /home/lenovo/.local/tailscale/tailscale status >/dev/null 2>&1 && break
  sleep 1
done
/home/lenovo/.local/tailscale/tailscale status 2>&1 | head -3 >> $LOG

# 3) 网关（以 lenovo 身份跑，避免 profile/日志属主变 root）
if false && ! pgrep -f "runner/gateway.mjs" >/dev/null; then # [2026-11-04 作者令·网关彻底清除] 自启停用，恢复=删掉行首 `if false && ` 即回原样
  nohup sudo -u lenovo -H bash -c "exec /home/lenovo/chrome-auto-memory/start-gw.sh" >> /home/lenovo/gw.log 2>&1 &
  echo "[$(date +%T)] 网关已拉起" >> $LOG
fi
# 3.5) L1 认证状态服务 lite（2026-11-19 作者定稿：零 apt / 零 root 依赖 / RESP2 兼容本机存储；fail-closed 全红语义）
#      路径·端口·node 全部变量化（缺省与 runner/l1-redis-conf.mjs 同源）；NODE_BIN 只认显式指定或默认 node25，不猜系统 node
#      D 机前提已核验（2026-11-19 ssh 实测）：/home/zilong/.local/node25/bin/node 存在（v25.8.1）；若某机不同 → 用 NODE_BIN=… 显式指定
L1_PROJECT_ROOT="${L1_PROJECT_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"   # 去硬编码：按脚本自身位置定仓根（可被环境覆盖，便于单段冒烟；M1=/home/lenovo/…，D=/home/zilong/…）
L1_USER_HOME="${L1_USER_HOME:-$(dirname "$L1_PROJECT_ROOT")}"
L1_USER="$(stat -c %U "$L1_USER_HOME" 2>/dev/null || echo lenovo)"  # 跑服务的本机用户（M1=lenovo / D=zilong）
L1_NODE="${NODE_BIN:-$L1_USER_HOME/.local/node25/bin/node}"
L1_PORT="${L1_REDIS_PORT:-6379}"
L1_DIR="${L1_REDIS_DIR:-$L1_PROJECT_ROOT/runner/tmp/l1-redis-lite-$L1_PORT}"   # 按端口分目录：冒烟实例与常驻实例 AOF 物理隔离
L1_PID="$L1_DIR/lite.pid"
L1_LOG="${L1_REDIS_LOG:-$L1_USER_HOME/l1-redis-lite-$L1_PORT.log}"  # 🟡 赋值提到 NODE_BIN 检查之前 + 统一带端口默认（与服务日志同文件）
export L1_REDIS_PORT="$L1_PORT" L1_REDIS_DIR="$L1_DIR" L1_REDIS_LOG="$L1_LOG"
# 本人已是对的目标用户 → 不走 sudo（本机无免密 sudo；boot 以 root 跑时照旧 sudo -u 降权）
l1_self() { [ "$(id -un)" = "$L1_USER" ]; }
l1_run()  { if l1_self; then "$@"; else sudo -u "$L1_USER" -H "$@"; fi; }
l1_start() { if l1_self; then nohup bash -c "$1" >/dev/null 2>&1 & else nohup sudo -u "$L1_USER" -H bash -c "$1" >/dev/null 2>&1 & fi; }
l1_log() { local m="[$(date +%F\ %T)] $1"; if l1_self; then echo "$m" >> "$L1_LOG"; else echo "$m" | sudo -u "$L1_USER" -H tee -a "$L1_LOG" >/dev/null 2>&1 || echo "$m" >> "$L1_LOG"; fi; }
l1_running=0; l1_started=0
if [ ! -x "$L1_NODE" ]; then
  l1_log "NODE_BIN_MISSING path=$L1_NODE → 认证状态服务不启动（全红 fail-closed；显式指定：NODE_BIN=/path/to/node bash boot-services.sh；不自动猜系统 node）"
else
  # 端口探测：ss 优先（带 2>/dev/null + timeout 2 防卡 boot），ss 缺失/异常 → 降级 node 回环 connect（不误判）
  l1_port_probe() {   # 0=端口有人听（冲突） 1=没人听
    local port="$1"
    if command -v ss >/dev/null 2>&1; then
      if timeout 2 ss -ltnH "sport = :$port" 2>/dev/null | grep -q .; then return 0; else return 1; fi
    fi
    "$L1_NODE" -e 'const n=require("net"),s=n.connect({port:+process.argv[1],host:"127.0.0.1"});s.setTimeout(500);s.on("connect",()=>{s.destroy();process.exit(0)});s.on("timeout",()=>{s.destroy();process.exit(1)});s.on("error",()=>process.exit(1));' "$port" 2>/dev/null
  }
  # 存活判定 = pidfile + /proc/<pid>/cmdline 双验（弃用裸 pgrep -f：自匹配与 PID 复用都会误判）
  if [ -r "$L1_PID" ]; then
    _l1pid=$(cat "$L1_PID" 2>/dev/null || true)
    if [ -n "$_l1pid" ] && [ -d "/proc/$_l1pid" ] && tr '\0' ' ' < "/proc/$_l1pid/cmdline" 2>/dev/null | grep -q "l1-redis-lite.mjs"; then
      l1_running=1
    else
      rm -f "$L1_PID"    # 陈旧 pidfile（进程已死 / PID 被无关进程复用且 cmdline 不符）
    fi
  fi
  if [ "$l1_running" -eq 0 ]; then
    if l1_port_probe "$L1_PORT"; then
      _holder="unknown"
      command -v ss >/dev/null 2>&1 && _holder=$(timeout 2 ss -ltnpH "sport = :$L1_PORT" 2>/dev/null | head -1)
      # 端口被非 lite 占用：不杀、不抢（服务菜单之外没有操作）→ 认证全红，占用者待作者裁决
      l1_log "PORT_CONFLICT port=$L1_PORT holder=${_holder:-unknown} → 未启动认证状态服务，/api/l1/* 恒 REDIS_ERROR（fail-closed）"
    else
      l1_start "cd \"$L1_PROJECT_ROOT\" && exec \"$L1_NODE\" runner/l1-redis-lite.mjs --port $L1_PORT --dir $L1_DIR >> \"$L1_LOG\" 2>&1"
      l1_started=1
      echo "[$(date +%F\ %T)] l1-redis-lite($L1_PORT) 已拉起" >> $LOG
    fi
  fi
  # 就绪闸：仅「已在跑」或「刚拉起」才 ping——冲突分支跳过（避免必失败的无意义 ping 刷日志）
  if [ "$l1_running" -eq 1 ] || [ "$l1_started" -eq 1 ]; then
    l1_ok=0
    for i in 1 2 3 4 5; do
      if l1_run "$L1_NODE" "$L1_PROJECT_ROOT/runner/l1-redis-lite.mjs" --ping --port "$L1_PORT" >/dev/null 2>&1; then l1_ok=1; break; fi
      sleep 1
    done
    if [ "$l1_ok" -eq 1 ]; then echo "[$(date +%F\ %T)] l1-redis-lite($L1_PORT) 就绪（PING→PONG）" >> $LOG
    else l1_log "PING_GATE_FAIL port=$L1_PORT 5 次未过 → 认证状态全红（fail-closed），查 $L1_LOG"; fi
    # 掉线守护（60s 探活 + read_only 只读告警；只读态不自动重启，日志 AOF_READ_ONLY 告警）
    if ! timeout 2 pgrep -f "[l]1-redis-keepalive.mjs" >/dev/null 2>&1; then
      l1_start "cd \"$L1_PROJECT_ROOT\" && L1_REDIS_PORT=$L1_PORT L1_REDIS_DIR=\"$L1_DIR\" L1_REDIS_LOG=\"$L1_LOG\" exec \"$L1_NODE\" runner/l1-redis-keepalive.mjs --port $L1_PORT --dir $L1_DIR >> \"$L1_LOG\" 2>&1"
      echo "[$(date +%F\ %T)] l1-redis-keepalive($L1_PORT) 已拉起" >> $LOG
    fi
  fi
fi
# 4) 一阶段出参网页 panel（2026-11-03 作者令「机器1也常驻」；jz1.html → 127.0.0.1:19223，L1_PROBE_ALLOW=1 双闸后端）
#    2026-11-07 判据精确化：原 `panel.mjs` 会把带端口的 L5 面板(19226)也算进去 → 主面板漏自启；改 `$` 锚定（只认无端口参数的主面板）
if ! pgrep -f "[p]anel.mjs$" >/dev/null; then
  nohup sudo -u lenovo -H env L1_PROBE_ALLOW=1 PANEL_BIND=0.0.0.0 L4_ACCS=B bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/panel/panel.mjs" >> /home/lenovo/panel.log 2>&1 &
  echo "[$(date +%T)] panel(19223) 已拉起" >> $LOG
fi
# jz1 网页有头窗口常驻（2026-11-03 作者令「本身的这个网页端口开出有头来」；专用 profile .panel-view-profile + 专用调试口 19224，不碰任何跑手口）
if ! pgrep -f "panel-view-profile" >/dev/null; then
  sleep 2
  nohup sudo -u lenovo -H env DISPLAY=:0 /usr/bin/google-chrome \
    --remote-debugging-port=19224 \
    --user-data-dir=/home/lenovo/chrome-auto-memory/.panel-view-profile \
    --window-size=1440,940 --window-position=40,40 \
    --no-first-run --no-default-browser-check --disable-extensions \
    "http://127.0.0.1:19223/jz1.html" >> /home/lenovo/panel-view.log 2>&1 &
  echo "[$(date +%T)] jz1 网页有头窗口已拉起" >> $LOG
fi
sleep 3
echo "[$(date +%T)] boot-services 结束" >> $LOG

# [2026-11-04 作者令] 全部 L1 平台端口加入 WSL 自启（机器1=B侧）；九州9250/边锋9233 按 START 规格=form headed 有头，其余无头
# 后台执行不阻塞 boot；DISPLAY=:0 必带——有头拉起无 display 必 30s 超时秒退（2026-11-04 实锤）
# [2026-11-08 真down断根] 点众/七猫/知乎/番茄 移出自启（作者令「我需要真正down掉」）：仅留 掌阅9263/边锋9233/九州9250；任务触发 ensure 照旧可拉
L1PORTS="9263 9233 9250"
nohup sudo -u lenovo -H env DISPLAY=:0 bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/ensure-port.mjs $L1PORTS" >> /home/lenovo/l1ports-boot.log 2>&1 &
echo "[$(date +%T)] L1 平台端口 ensure 已派（$L1PORTS）" >> $LOG

# NB 消耗监测·B侧巨量单源档（2026-11-05 作者令「B侧开NB监测，只走巨量api，账号与A侧不互通」；账号单真源 runner/nb-accounts-b.json，与A侧 nb-accounts.json 隔离）
⛔ 2026-11-10 作者令「AB双侧的NB监测都关掉」→ 跑手 cl-nb-api-watch 与 nbwatch 窗守护两段已摘自启（留档注释，恢复=作者明令解注释）；admin 19225 保留
# if ! pgrep -f "[c]l-nb-api-watch" >/dev/null; then
#   nohup sudo -u lenovo -H env DISPLAY=:0 ENSURE_FORM=headed CL_NB_ONLY_OC=1 CL_NB_ACCOUNTS=/home/lenovo/chrome-auto-memory/runner/nb-accounts-b.json CL_NB_OC_EVERY=3 bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/cl-nb-api-watch.mjs" >> /home/lenovo/nb-api-watch.log 2>&1 &
#   echo "[$(date +%T)] NB监测(B侧巨量单源)已拉起" >> $LOG
# fi

# 跑书管理端·B侧（2026-11-05 作者令「机器1开NBwatch网页」；19224=panel-view 调试口占用 → 用 19225；账号读 nb-accounts-b.json 与A侧隔离）
if ! pgrep -f "admin.mjs 19225" >/dev/null; then
  nohup sudo -u lenovo -H env CL_NB_ACCOUNTS=/home/lenovo/chrome-auto-memory/runner/nb-accounts-b.json bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/admin.mjs 19225" >> /home/lenovo/admin-19225.log 2>&1 &
  echo "[$(date +%T)] admin(19225) 已拉起" >> $LOG
fi
# NB 监测网页有头窗口常驻（nbwatch.html → 127.0.0.1:19225；60s 巡检守护，窗口挂了自动拉起）
# if ! pgrep -f "nbwatch-headed.mjs serve" >/dev/null; then
#   nohup sudo -u lenovo -H env DISPLAY=:0 NBWATCH_URL=http://127.0.0.1:19225/nbwatch.html bash -c "exec /home/lenovo/.local/node25/bin/node /home/lenovo/chrome-auto-memory/runner/nbwatch-headed.mjs serve" >> /home/lenovo/nbwatch-headed.log 2>&1 &
#   echo "[$(date +%T)] NB监测网页有头守护已拉起" >> $LOG
# fi

# 边锋登录态心跳保活（2026-11-06 作者令「补自启注册」；3min 一跳纯 HTTP 打 profile，只读零写入；每 tick 重读 sw-auth.json → 人工重登+刷缓存后自动接管，无需重启）
if ! pgrep -f "[s]w-keepalive.mjs" >/dev/null; then
  nohup sudo -u lenovo -H bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/sw-keepalive.mjs" >> /home/lenovo/chrome-auto-memory/runner/tmp/sw-keepalive.log 2>&1 &
  echo "[$(date +%T)] sw-keepalive(边锋心跳) 已拉起" >> $LOG
fi

# L5 素材上传面板（2026-11-07 作者批「刷新一下就无法访问」根治：常驻自启；端口 19226 避开 jz1 Chrome 调试口/admin 默认口 19224）
#    2026-11-11 作者令「换成该项目根目录下的服务」：由 Windows 桌面副本 /mnt/c/Users/lenovo/Desktop/11111/chrome-auto-memory 切到本仓根 /home/lenovo/chrome-auto-memory（L5/L6 已于 11-09 并入主项目）
if ! pgrep -f "[p]anel.mjs 19226" >/dev/null; then
  nohup sudo -u lenovo -H bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/panel/panel.mjs 19226" >> /home/lenovo/panel-l5.log 2>&1 &
  echo "[$(date +%T)] L5 panel(19226) 已拉起" >> $LOG
fi
# L5 面板掉线自愈守护（60s 探 ping，DOWN 自动拉起；与上面的 panel 段配套）
if ! pgrep -f "[l]5-keepalive.mjs" >/dev/null; then
  nohup sudo -u lenovo -H bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/l5-keepalive.mjs 19226" >> /home/lenovo/panel-l5.log 2>&1 &
  echo "[$(date +%T)] L5 keepalive(19226) 已拉起" >> $LOG
fi

# L8 起量素材轮询·机器1（2026-11-18 作者令「5 分钟一轮、全天、9240 重新列入常驻」；单实例自闸 l8-poll.pid，每轮 ensure-port 9240 自愈）
if ! pgrep -f "[l]8-poll.mjs" >/dev/null; then
  nohup sudo -u lenovo -H bash -c "cd /home/lenovo/chrome-auto-memory && exec /home/lenovo/.local/node25/bin/node runner/l8-poll.mjs" >> /home/lenovo/chrome-auto-memory/runner/tmp/l8-poll.log 2>&1 &
  echo "[$(date +%T)] l8-poll(起量素材) 已拉起" >> $LOG
fi
