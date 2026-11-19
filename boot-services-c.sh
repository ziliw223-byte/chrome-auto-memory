#!/bin/bash
# 2026-11-08 机器C（desktop-30evfln，wangwei）转正令：C=独立执行机（源码+凭据+profile 全量落地，本地直管 Chrome），
#   不再是哑端口/代跑机（2026-10-23~11-07 的 chrome-agent+隧道+机器1 混服口径整体退役，留史实）。
# 本脚本=C 机 WSL 开机自启真源（由 /etc/wsl.conf [boot] command 调 ~/chrome-auto-memory/boot-services.sh 桩
#   exec 转发到本文件）；形态照抄机器1 boot-services.sh 的 panel/jz1/L1 口段，差异：
#   ① tailscaled 为 systemd 托管（apt 装、enabled），脚本只做幂等兜底+等就绪
#   ② panel 启动带 L4_ACCS=C（账号分机锁：本机只服务 C 账号 L4；机器1=B、电脑D=A）+ L4_MAX=5（2026-11-09 作者令
#      「C侧L4十口并行」：口池=BUILTIN_L4_PORTS.C 10 口〔9305+9316-9319+9306+9372-9375〕，并发先 5 灰度，稳后可调）
#   ③ 无网关段（2026-11-05 RULES.md 网关已停用）、无 L5；**NB 监测 2026-11-09 作者令「给C侧加上」加入，
#      2026-11-10 作者令「把C侧的nb监测停掉」→ 跑手 cl-nb-api-watch 与 nbwatch 窗守护两段已摘自启（留档注释，
#      恢复=作者明令解注释）；admin 19225 自启保留**（跑手 ONLY_OC 巨量单源·CL_NB_ALLOW_EMPTY 空转待加号·巨量腿=9368 鹏市新 NB 口）
LOG=/tmp/boot-services.log
echo "[$(date +%T)] boot-services(c) 开始" >> "$LOG"

# 1) tailscaled（systemd 托管）：幂等确保在跑
systemctl start tailscaled >/dev/null 2>&1 || true

# 2) 等 tailscale 网络就绪（最多 60s；WSL 冷启 + DERP 中继可能慢）
for i in $(seq 1 60); do
  /usr/bin/tailscale status >/dev/null 2>&1 && break
  sleep 1
done
/usr/bin/tailscale status 2>&1 | head -3 >> "$LOG"

# 3) 一阶段出参网页 panel（19223；L1_PROBE_ALLOW=1 双闸后端；L4_ACCS=C 账号分机锁）
#    判据 `$` 锚定（只认无端口参数的主面板），照机器1 2026-11-07 口径
if ! pgrep -f "[p]anel.mjs$" >/dev/null; then
  sudo -u wangwei -H env L1_PROBE_ALLOW=1 PANEL_BIND=0.0.0.0 L4_ACCS=C L4_MAX=5 bash -c "cd /home/wangwei/chrome-auto-memory && exec /home/wangwei/.local/node25/bin/node runner/panel/panel.mjs" >> /home/wangwei/panel.log 2>&1 &
  echo "[$(date +%T)] panel(19223) 已拉起" >> "$LOG"
fi

# 4) jz1 网页有头窗口常驻（专用 profile .panel-view-profile + 专用调试口 19224，不碰任何跑手口）
if ! pgrep -f "panel-view-profile" >/dev/null; then
  sleep 2
  sudo -u wangwei -H env DISPLAY=:0 /usr/bin/google-chrome \
    --remote-debugging-port=19224 \
    --user-data-dir=/home/wangwei/chrome-auto-memory/.panel-view-profile \
    --window-size=1440,940 --window-position=40,40 \
    --no-first-run --no-default-browser-check --disable-extensions \
    "http://127.0.0.1:19223/jz1.html" >> /home/wangwei/panel-view.log 2>&1 &
  echo "[$(date +%T)] jz1 网页有头窗口已拉起" >> "$LOG"
fi
sleep 3
echo "[$(date +%T)] boot-services(c) 结束" >> "$LOG"

# C 段 L1 平台端口加入 WSL 自启（2026-11-08 转正令；恒有头档=D 机/机器1 口径照抄，DISPLAY=:0 必带）
# 端口清单=account.mjs MANAGED_C 14 口；形态按 START 规格（九州 9330=有头常驻）
L1PORTS="9303 9304 9305 9308 9309 9310 9312 9313 9314 9316 9317 9318 9319 9330"
nohup sudo -u wangwei -H env DISPLAY=:0 bash -c "cd /home/wangwei/chrome-auto-memory && exec /home/wangwei/.local/node25/bin/node runner/ensure-port.mjs $L1PORTS" >> /home/wangwei/l1ports-boot.log 2>&1 &
echo "[$(date +%T)] L1 平台端口 ensure 已派（$L1PORTS）" >> "$LOG"

# ── NB 消耗监测（2026-11-09 作者令「给C侧加上」→ ⛔ 2026-11-10 作者令「把C侧的nb监测停掉」自启摘除，留档禁删）──
# 形态=作者构想「脚本+两个端口」：巨量腿 9368（.c-ocean-nb-profile 鹏市新 NB 口，ensure-port 自愈）+ nbwatch 网页。
# 跑手 CL_NB_ONLY_OC=1（无创量 token 也能跑）+ CL_NB_ALLOW_EMPTY=1（0 账户空转待加号，网页自助加号热加载自动开测）。
# if ! pgrep -f "[c]l-nb-api-watch.mjs" >/dev/null; then
#   nohup sudo -u wangwei -H env DISPLAY=:0 CL_NB_ONLY_OC=1 CL_NB_ALLOW_EMPTY=1 CL_NB_OC_EVERY=3 CL_NB_OC_PORT=9368 \
#     CL_NB_ACCOUNTS=/home/wangwei/chrome-auto-memory/runner/nb-accounts-c.json \
#     bash -c "cd /home/wangwei/chrome-auto-memory && exec /home/wangwei/.local/node25/bin/node runner/cl-nb-api-watch.mjs" \
#     >> /home/wangwei/nb-api-watch.log 2>&1 &
#   echo "[$(date +%T)] NB 监测跑手已拉起（C 侧·巨量单源·巨量腿 9368·空档待加号）" >> "$LOG"
# fi
# NB 监测管理端（19225·仅本机；自助加号写 nb-accounts-c.json）
if ! pgrep -f "runner/admin.mjs" >/dev/null; then
  nohup sudo -u wangwei -H env CL_NB_ACCOUNTS=/home/wangwei/chrome-auto-memory/runner/nb-accounts-c.json \
    bash -c "cd /home/wangwei/chrome-auto-memory && exec /home/wangwei/.local/node25/bin/node runner/admin.mjs 19225" \
    >> /home/wangwei/admin.log 2>&1 &
  echo "[$(date +%T)] NB 管理端(19225) 已拉起" >> "$LOG"
fi
# NB 监测网页常驻有头窗（60s 守护；窗口操作亦可走 panel /api/page=nbwatch）
# ⛔ 2026-11-10 作者令「把C侧的nb监测停掉」→ 守护与跑手一并摘自启（留档禁删）；admin 19225 保留自启。
# if ! pgrep -f "nbwatch-headed.mjs serve" >/dev/null; then
#   nohup sudo -u wangwei -H env DISPLAY=:0 NBWATCH_URL=http://127.0.0.1:19225/nbwatch.html \
#     bash -c "exec /home/wangwei/.local/node25/bin/node /home/wangwei/chrome-auto-memory/runner/nbwatch-headed.mjs serve" \
#     >> /home/wangwei/nbwatch-headed.log 2>&1 &
#   echo "[$(date +%T)] nbwatch 网页有头守护已拉起" >> "$LOG"
# fi
