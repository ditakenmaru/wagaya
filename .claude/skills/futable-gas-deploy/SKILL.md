---
name: futable-gas-deploy
description: Futable の gas/ を変えて main に入れた後、持ち主のパソコン（Windows の Surface、Git Bash）で Apps Script に入れて新しい版を公開する時に使う。clasp での入れ方、setup が要る時、うまくいかない時の予備の手順。
---

# GAS を入れる（clasp）

準備（clasp・ログイン・.clasp.json・.clasp-deploy）は docs/gas-deploy.md。済んでいる前提で進める。鍵はこのパソコンの `~/.clasprc.json` にだけある。中身を読まない、写さない、どこにも書かない。

## 手順
1. 公開する前に、持ち主に一言伝える：「API N（コミット）を入れて公開します」。持ち主が「全部やって」と言っている時は、伝えてそのまま進めてよい
2. リポジトリの直下で `echo y | ./tools/gas-deploy.sh` を実行する（スクリプトが main を取り込み、`node tests/gas_test.js` を流し、`clasp push -f` と `clasp update-deployment` を行う。URL は変わらない）
3. 最後に「完了：API N」と出れば成功。途中で止まったら、出た文をそのまま持ち主に伝え、下の「困った時」を見る
4. 新しいシート・列・権限が増える変更なら、エディタで関数 `setup` を1回実行する必要がある。ブラウザを操作できるなら自分で行う（script.google.com/u/1/home/all の一番新しい「無題のプロジェクト」→ 関数の選択で setup → 実行 → 実行ログが「実行完了」になるまで待つ）。できなければ持ち主に頼む
5. 持ち主に結果を伝える：入れた API の版、setup をしたか、実行ログに出た取り込みの件数

## 困った時
- `clasp: command not found`：Git Bash を開き直す
- `$'\r': command not found`：`git pull` で最新にする（.gitattributes で LF に固定済み）
- 401・ログイン切れ：持ち主に `clasp login`（アプリ専用の Google アカウントを選ぶ）を頼む。代わりにログインしない
- 「Apps Script API が有効でない」：docs/gas-deploy.md の準備3
- gas/ に手元の変更があると止まる：手元の変更をコミットするか捨てて、main と同じにする

## 予備（clasp が使えない時だけ）
ブラウザで Apps Script のエディタを開き、GitHub の raw のコミット固定 URL から gas/Code.gs を取り、Monaco の pushEditOperations で丸ごと貼る →「ドライブにプロジェクトを保存」→ 貼った中身が元のファイルと同じかを確かめる（Monaco は改行が CRLF になるので、`\r\n` を `\n` に直して比べる）→ デプロイ → デプロイを管理 → 鉛筆 → 新バージョン → 説明に「API N: 何をしたか」→ デプロイ。
Google が機械的な操作でプロジェクトを止めたことがある（2026-11-19）ので、同じ操作を何度も繰り返さない。
