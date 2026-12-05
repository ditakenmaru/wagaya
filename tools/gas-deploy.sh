#!/bin/bash
# GAS（gas/ の中身）を Apps Script に入れて、今のデプロイを新しい版にする。持ち主のパソコン（Windows の Git Bash）で動かす。
# 最初の準備は docs/gas-deploy.md。鍵（~/.clasprc.json）と .clasp.json・.clasp-deploy はこのパソコンにだけ置く。
set -euo pipefail
cd "$(dirname "$0")/.."

command -v clasp >/dev/null || { echo "clasp がありません（docs/gas-deploy.md の準備1）"; exit 1; }
[ -f .clasp.json ] || { echo ".clasp.json がありません（docs/gas-deploy.md の準備5）"; exit 1; }
[ -f .clasp-deploy ] || { echo ".clasp-deploy がありません（docs/gas-deploy.md の準備6）"; exit 1; }
DEPLOY_ID=$(tr -d '[:space:]' < .clasp-deploy)

git pull --ff-only -q
[ -z "$(git status --porcelain gas)" ] || { echo "gas/ に手元の変更があります。GitHub の main と同じ状態にしてから"; exit 1; }

node tests/gas_test.js >/tmp/gas_test.log 2>&1 || { tail -20 /tmp/gas_test.log; echo "テストが通りません。入れずに止めます"; exit 1; }

API=$(grep -m1 -o 'API_VERSION = [0-9]*' gas/Code.gs | grep -o '[0-9]*$')
REV=$(git rev-parse --short HEAD)
read -r -p "API ${API}（${REV}）を入れて公開します。よいですか？ [y/N] " ok
[ "$ok" = "y" ] || { echo "やめました"; exit 0; }

clasp push -f
clasp update-deployment "$DEPLOY_ID" -d "API ${API} ${REV}"
echo "完了：API ${API}。新しいシート・列・権限がある変更なら、エディタで setup を1回実行してください。"
