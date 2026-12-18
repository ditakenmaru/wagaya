#!/bin/sh
# 公開前チェックを呼ぶ共通部分（Windows の Git Bash でも動くように python を探す）
# Windows の python3 は、入っていなくても「ストアを開く空の入口」が見つかるので、実際に動く物を選ぶ
ROOT=$(git rev-parse --show-toplevel)
PY=""
for c in python3 python py; do
  p=$(command -v "$c" 2>/dev/null) || continue
  if "$p" -c "import sys; sys.exit(0 if sys.version_info >= (3, 6) else 1)" >/dev/null 2>&1; then PY=$p; break; fi
done
if [ -z "$PY" ]; then echo "公開前チェック：Python が見つからないので止めます"; exit 1; fi
exec "$PY" "$ROOT/tools/privacy_check.py" "$@"
