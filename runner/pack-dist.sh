#!/bin/bash
# runner/pack-dist.sh — 整机服务包分发打包（PACKAGE-DESIGN §2，2026-01-08）
# 分发包 = sync-manifest 受管清单 − 私有件（config*.json、bridge/config.json、machine.json、account.json）。
# ⛔ 凭据红线：包内绝不含任何 config*.json 真文件；打包后脚本自检解包断言，不过=不产出。
# 用法：bash runner/pack-dist.sh [输出目录=dist]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# Classifier runtime must not depend on an interactive shell's PATH. Resolve before any workdir/copy.
if [ "${NODE_BIN+x}" = x ]; then
  PACK_NODE="$NODE_BIN"
else
  PACK_NODE="$(command -v node 2>/dev/null || true)"
  if [ -z "$PACK_NODE" ]; then PACK_NODE="$HOME/.local/node25/bin/node"; fi
fi
case "$PACK_NODE" in
  /*) ;;
  *) echo '⛔ Node 运行时不可用：NODE_BIN 必须为可执行文件的绝对路径；未创建分发包' >&2; exit 2 ;;
esac
if [ ! -f "$PACK_NODE" ] || [ ! -x "$PACK_NODE" ]; then
  echo '⛔ Node 运行时不可用：请设置 NODE_BIN 为有效绝对路径；未创建分发包' >&2
  exit 2
fi
OUTDIR="${1:-dist}"
STAMP="$(date +%Y%m%d-%H%M%S)"
PKG="chrome-auto-memory-$STAMP"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/$PKG"

# 1) 受管清单 − 私有件（=分发清单）
bash runner/sync-manifest.sh | awk '{print $2}' | "$PACK_NODE" runner/private-files.mjs --filter | grep -v -E '(^|/)cust-watch\.(html|mjs)$' > "$WORK/files.txt"

# 纸本编辑室的共享源码、品牌展台与预构建演示位于更深目录；显式补入，保持 sync-manifest 不变。
if [ -d runner/panel/atelier ]; then
  find runner/panel/atelier -type f \
    \( -name '*.html' -o -name '*.css' -o -name '*.js' -o -name '*.svg' -o -name '*.py' -o -name '*.md' -o -name 'STAGESHOW-LICENSE' \) \
    ! -path '*/node_modules/*' ! -path '*/__pycache__/*' >> "$WORK/files.txt"
  LC_ALL=C sort -u "$WORK/files.txt" -o "$WORK/files.txt"
fi

# Check the complete candidate set, including appended nested sources, before copying.
"$PACK_NODE" runner/private-files.mjs --assert-public < "$WORK/files.txt"

# 2) 逐文件拷贝（保目录结构）
while read -r f; do
  [ -f "$f" ] || continue
  mkdir -p "$WORK/$PKG/$(dirname "$f")"
  cp "$f" "$WORK/$PKG/$f"
done < "$WORK/files.txt"

# 4) VERSION + manifest（受管文件 md5，供升级 diff）
echo "$STAMP" > "$WORK/$PKG/VERSION"
# 记录实际分发清单，Mac专用件与私有档案不进入升级manifest。
while IFS= read -r dist_file; do
  [ -f "$dist_file" ] || continue
  dist_file_hash=$(md5 -q "$dist_file" 2>/dev/null || md5sum "$dist_file" | awk '{print $1}')
  printf '%s %s\n' "$dist_file_hash" "$dist_file"
done < "$WORK/files.txt" > "$WORK/$PKG/manifest.txt"

# The classifier is also the final package assertion; filenames only, no private contents.
(cd "$WORK/$PKG" && find . -type f) | "$PACK_NODE" runner/private-files.mjs --assert-public

# 5) 自检：断言零凭据、零档案（红线验收 §7.5；.example 骨架放行）——不过=删包退出非 0
if find "$WORK/$PKG" \( -name 'config*.json' -o -name 'machine.json' -o -name 'account.json' -o -name 'acc-sets.json' -o -name 'cust-watch.html' -o -name 'cust-watch.mjs' \) ! -name '*.example.json' | grep -q .; then
  echo '⛔ 自检失败：包内发现凭据/档案或Mac专用看板文件，已丢弃' >&2
  exit 1
fi
grep -q 'machine.example.json' <(cd "$WORK/$PKG" && find . -name 'machine.example.json') || { echo '⛔ 自检失败：缺 machine.example.json 骨架' >&2; exit 1; }

mkdir -p "$OUTDIR"
tar -czf "$OUTDIR/$PKG.tar.gz" -C "$WORK" "$PKG"
N=$(wc -l < "$WORK/files.txt" | tr -d ' ')
echo "✅ $OUTDIR/$PKG.tar.gz（$N 文件，零凭据零档案，VERSION=${STAMP}）"
