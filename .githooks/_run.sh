#!/bin/sh
# 公開前チェックを呼ぶ共通部分（Windows の Git Bash でも動くように python を探す）
ROOT=$(git rev-parse --show-toplevel)
PY=$(command -v python3 || command -v python || command -v py)
if [ -z "$PY" ]; then echo "公開前チェック：Python が見つからないので止めます"; exit 1; fi
exec "$PY" "$ROOT/tools/privacy_check.py" "$@"
