#!/bin/bash
# 2026-10-19 WSL 迁移：网关启动脚本（node25 PATH + 绑 0.0.0.0 + bearer 鉴权）
cd ~/chrome-auto-memory
export PATH="$HOME/.local/node25/bin:$PATH"
export GW_ACCOUNTS=B   # 2026-11-08 机器C 转正令：C 独立出去，本机只服务 B（原 B,C 混服口径退役）
export DISPLAY=:0
export GW_PORT=9100
export GW_BIND=0.0.0.0
export GW_TOKEN=a1e940ffcd940c16dacd55384236fd95
export GW_KEEPALIVE=${GW_KEEPALIVE:-0}   # 2026-11-08 真down断根：缺省关常驻口保活（启动拉齐+60s巡检+轮换全停）；要保活显式 GW_KEEPALIVE=1
# ⛔ 2026-11-08 退役（机器C 转正，RULES.md §5）：# export CHROME_AGENT=http://127.0.0.1:9300
# export CHROME_AGENT_ROOT=/home/wangwei/chrome-br
# export CHROME_AGENT_PORTS=9303-9330
# export CHROME_AGENT_PROFILES=.c-
exec node runner/gateway.mjs
