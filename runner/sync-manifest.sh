#!/bin/bash
# 四端源码清单核对（Mac 真源 / 机器1 WSL / 电脑D / 机器C 共用同一口径；2026-11-08 机器C 转正令起三端扩四端）
# 用法：bash runner/sync-manifest.sh [仓库根目录]   缺省=脚本所在仓库根
# 输出：每行 "<md5> <相对路径>"，四端各自跑一遍后比对 md5 即知分歧文件
set -u
ROOT="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT" || exit 1
{
  find runner memories bridge docs -maxdepth 2 -type f \
    \( -name '*.mjs' -o -name '*.js' -o -name '*.md' -o -name '*.sh' -o -name '*.html' -o -name '*.json' -o -name '*.example' \) \
    ! -path '*/tmp/*' ! -path '*/node_modules/*' ! -path '*/outbox/*' ! -path '*/logs/*' \
    ! -name 'cl-strategy-ledger.json' ! -name 'cl-stage4.json' ! -name 'sessions.json' ! -name '*.bak-*' \
    ! -name 'cl-combo-manju-a.json' ! -name 'cl-combo-manju-b.json' ! -name 'cl-combo-manju-c.json' ! -name 'cl-combo-nb-c.json' \
    ! -name 'cl-combo-nb-a.json' ! -name 'cl-combo-nb-b.json' \
    ! -name 'machine.json' ! -name 'account.json' ! -name 'l1-params.json'
  # 网页版（React+Vite，2026-11-06 新增）：源码 + dist 构建产物同步三端，node_modules 不同步
  find runner/panel/web -type f \
    \( -name '*.js' -o -name '*.jsx' -o -name '*.mjs' -o -name '*.css' -o -name '*.html' -o -name '*.json' -o -name '*.md' -o -name '*.svg' -o -name '*.woff2' \) \
    ! -path '*/node_modules/*' ! -name '*.bak-*'
  for f in AGENTS.md CLAUDE.md RULES.md boot-services-c.sh start-gw-c.sh setup.bat; do
    [ -f "$f" ] && echo "$f"
  done
} | sort -u | while read -r f; do
  [ -f "$f" ] || continue
  h=$(md5 -q "$f" 2>/dev/null || md5sum "$f" 2>/dev/null | awk '{print $1}')
  [ -n "$h" ] && echo "$h $f"
done
