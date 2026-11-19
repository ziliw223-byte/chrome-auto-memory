#!/bin/bash
# boot-services.sh — runner/setup-machine.mjs 生成于 2026-11-08T16:46（机器档案快照；account.mjs 端口变更后重跑向导再生成）
# 结构照 boot-services-c.sh：等网络就绪 → panel(19223) → 工作窗 → L1 口 ensure。凭据红线不变。
LOG=/tmp/boot-services.log
REPO="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node 2>/dev/null || echo "$HOME/.local/node25/bin/node")"
CHROME="${CHROME_BIN:-/usr/bin/google-chrome}"
echo "[$(date +%T)] boot-services(生成件) 开始 accounts=A" >> "$LOG"

# 1) tailscale（若装）：幂等确保在跑 + 等就绪（最多 60s）
if command -v tailscale >/dev/null 2>&1; then
  (systemctl start tailscaled >/dev/null 2>&1 || true)
  for i in $(seq 1 60); do tailscale status >/dev/null 2>&1 && break; sleep 1; done
fi

# 2) panel（19223；双闸后端；L4_ACCS=A 账号分机锁）
if ! pgrep -f "[p]anel.mjs$" >/dev/null; then
  nohup env L1_PROBE_ALLOW=1 PANEL_BIND=127.0.0.1 L4_ACCS=A "$NODE" "$REPO/runner/panel/panel.mjs" >> /tmp/panel.log 2>&1 &
  echo "[$(date +%T)] panel(19223) 已拉起" >> "$LOG"
fi

# jz1 工作窗（调试口 19224）
if ! pgrep -f ".panel-view-profile" >/dev/null; then
  nohup env DISPLAY=:0 "$CHROME" --remote-debugging-port=19224 --user-data-dir="$REPO/.panel-view-profile" \
    --window-size=1440,940 --window-position=40,40 --no-first-run --no-default-browser-check --disable-extensions \
    "$url" >> "/tmp/jz1-view.log" 2>&1 &
fi

# l4 工作窗（调试口 19227）
if ! pgrep -f ".panel-view-profile-l4" >/dev/null; then
  nohup env DISPLAY=:0 "$CHROME" --remote-debugging-port=19227 --user-data-dir="$REPO/.panel-view-profile-l4" \
    --window-size=1440,940 --window-position=40,40 --no-first-run --no-default-browser-check --disable-extensions \
    "$url" >> "/tmp/l4-view.log" 2>&1 &
fi
# pages 不含 nbwatch

sleep 3
# 3) L1 平台端口 ensure（快照：account.mjs MANAGED_<账号>）
nohup env DISPLAY=:0 "$NODE" "$REPO/runner/ensure-port.mjs" 9223 9224 9225 9226 9228 9229 9230 9231 9232 9233 9234 9236 9237 9238 9239 9250 9286 9292 9293 9294 9295 9296 9297 >> /tmp/l1ports-boot.log 2>&1 &
echo "[$(date +%T)] L1 口 ensure 已派（9223 9224 9225 9226 9228 9229 9230 9231 9232 9233 9234 9236 9237 9238 9239 9250 9286 9292 9293 9294 9295 9296 9297）" >> "$LOG"
