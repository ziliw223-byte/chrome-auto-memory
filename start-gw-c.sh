#!/bin/bash
# 2026-10-20 机器2（desktop-30evfln）：账号C 专用网关启动脚本（node25 PATH + 绑 0.0.0.0 + bearer 鉴权；GW_ACCOUNTS=C 只服务 C）
# 2026-10-23 补 export DISPLAY=:0（作者令接 C 机九州 9330=常驻·有头）：
#   与机器1 start-gw.sh 同口径——网关进程无 DISPLAY 时，巡检/preflight 有头拉起必 30s 超时静默退。
#   开机自启那条路本就由 boot-services.sh 用 `env DISPLAY=:0` 注入，本行补的是**手工重启网关**（ssh setsid）这条漏口。
cd ~/chrome-auto-memory
export PATH="$HOME/.local/node25/bin:$PATH"
export GW_PORT=9100
export GW_BIND=0.0.0.0
export GW_ACCOUNTS=C
export DISPLAY=:0
export GW_TOKEN=9c87b1dfb5bf4c24211b40f7b49d2d64
exec node runner/gateway.mjs
