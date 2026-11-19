#!/usr/bin/env bash
# gate-no-undef.sh — warn-only 静态门禁（2026-11-12 RCA：cl-upload6.mjs 整文件覆盖丢 CDP 声明块 → 首单元 ReferenceError: ws is not defined）
# 逻辑：对 <dir>/*.mjs（缺省 dir=runner，排 tmp/）逐文件——
#   用到 `new WebSocket(` / `pend.` / `++id`（含 `_ws`/`_pend`/`++_id` 前缀形态）却缺对应变量声明
#   （let/var/const … ws|pend|id）→ 打印 `WARN <file> -> <缺什么>`。
# 结束打印扫描文件数与 WARN 数。exit 恒 0（warn-only，未获作者明令禁转 fail）。
DIR="${1:-runner}"
scanned=0
warns=0
for f in "$DIR"/*.mjs; do
  [ -f "$f" ] || continue
  case "$f" in */runner/tmp/*) continue ;; esac   # 只排仓内 runner/tmp/（glob 非递归本就不含，双保险）
  scanned=$((scanned + 1))
  # 使用侧：提取被赋值的 WebSocket 变量名（无赋值形态如 `return new WebSocket(` → 回落通用 ws）
  wsIds=$(grep -ohE '[A-Za-z0-9_$]+[[:space:]]*=[[:space:]]*new WebSocket\(' "$f" 2>/dev/null | sed -E 's/[[:space:]]*=.*//' | sort -u)
  if grep -q 'new WebSocket(' "$f" 2>/dev/null && [ -z "$wsIds" ]; then wsIds=ws; fi
  # pend. 侧：只认 pend/_pend（排除 append. 这类同子串误命中）
  pendIds=$(grep -ohE '(^|[^A-Za-z0-9_$])_?pend\.' "$f" 2>/dev/null | tr -c 'A-Za-z0-9_' '\n' | grep -E '^_*pend$' | sort -u)
  # id 侧：++id / ++_id（++msgId 等不匹配，大小写敏感）
  idIds=$(grep -ohE '\+\+[A-Za-z0-9_$]*id\b' "$f" 2>/dev/null | sed 's/^++//' | sort -u)
  [ -z "${wsIds}${pendIds}${idIds}" ] && continue
  miss=""
  # 声明判定：① 关键字后直接跟标识符（let ws / const pend / let _ws）② 声明列表逗号位（let msgId = 0, ws）；
  #   旧式 `let|var|const[^;]*\bid` 会把用法行 `const i = ++id;` 误判成声明 → 故拆两式、排除用法误命中
  decl_ok() { # $1=file $2=ident
    grep -qE "\b(let|var|const)[[:space:]]+$2\b" "$1" && return 0
    grep -qE "\b(let|var|const)\b[^;]*,[[:space:]]*$2\b" "$1" && return 0
    return 1
  }
  for i in $wsIds; do decl_ok "$f" "$i" || miss="$miss WS:$i"; done
  for i in $pendIds; do decl_ok "$f" "$i" || miss="$miss PEND:$i"; done
  for i in $idIds; do decl_ok "$f" "$i" || miss="$miss ID:$i"; done
  if [ -n "$miss" ]; then
    echo "WARN $f ->$miss"
    warns=$((warns + 1))
  fi
done
echo "gate-no-undef: scanned=$scanned warns=$warns"
exit 0
