# Futable／ふたぶる（家族アプリ。旧名：わが家の今日）— 作業メモ

夫婦2人だけが使う（名前は2026-11-22に持ち主が Futable（ふたぶる）に変えた。双葉＝双子＋table＝家族が囲む食卓、-able＝できる。ロゴの文字は FUTABLE、ロゴの絵は双葉のまま。シート「WAGAYA DB」・リポジトリ名・URLはそのまま）、iPhoneのホーム画面アプリ（PWA）。説明はいつも日本語で、結論から。

## 読み方（トークンを抑えるため）
- このファイルは毎回読む前提なので、決まりと地図だけにする。機能ごとの仕様は `docs/` に分けた。直す機能のファイルだけ読む（全部は読まない）
- app.js（約28万字）・Code.gs・index.html は丸ごと読まない。grep で関数名・クラス名を探して、その前後だけ読む
- 手順はスキルにした（Claude Code で自動で読まれる）：`.claude/skills/futable-change`（変える時の毎回の手順）・`futable-gas-deploy`（GAS を入れる）・`futable-design-review`（UIデザイナー役の見直し）
- 仕様を変えたら、`docs/` の該当ファイルを直す。ここ（CLAUDE.md）には足さない。どこにも当てはまらない時だけ新しいファイルを作り、下の表に1行足す

## 仕様の置き場（docs/）
| ファイル | 中身 |
|---|---|
| `docs/platform.md` | 上書きの見張り（行の版）・GASの作り・シート一覧・設定・画面シート・速さ（まとめ）・文字の書き込み・APIの版・アプリから書く・更新と新着・写真・天気・学ぶ仕組み・バックアップ・すぐ反映・通知・要望・ログイン |
| `docs/design.md` | ホーム・ロゴ・見た目の決まり（CSS変数）・見出し・動き・メニューの移動・時刻と旅行の並び・タブの順・デザインの見直し |
| `docs/duties.md` | たまの家事・家を出る時刻・担当替え（今日・別の日・取り消し・頼み返し）・大項目と小項目・今日の流れの申し送り・続けた日数 |
| `docs/plans.md` | 予定（4週間・‹ ›・plansMore・ホームの2週間）・期限・お出かけ |
| `docs/food.md` | 家にあるか（在庫）・一度だけ・献立（今週／来週）・材料を買い物へ・品名の横の献立・献立の写真・買うかも |
| `docs/talk.md` | 話題（横スライド・優先度・リンク集）・相談・申し送りと返信・詳細とコメント・マイクのボタン |
| `docs/muse.md` | Museへの指示（guide）・定期確認（check）・Muse の鍵と操作・日記の書き込み・Museに出さない担当・履歴・Museに相談／整えてもらうボタン |
| `docs/health.md` | 「じぶん」タブ（人1だけ。旧・健康タブ）・今年の目標と週の振り返り・ホームの入口・妻に見えない作り・歩数の読み方・後で足すもの（睡眠・ジム） |
| `docs/research.md` | 調べもの（人1だけ）・夜の調べものとテーマのニュースを読む場所・シートの列・未読の数え方 |
| `docs/life.md` | これから（ライフイベント。2人とも）・シート・準備・判断「準備：」から入る・CSVの受け渡し・最初の取り込み |
| `docs/gas-deploy.md` | GAS をコマンドで入れる（clasp）の準備・使い方・困った時 |
| `muse/README.md` | Museに渡す説明（鍵は書かない） |

## 構成
- 画面：このリポジトリ → GitHub Pages `https://ditakenmaru.github.io/wagaya/`（mainに置くと1〜2分で反映）
  - `index.html`：CSSと画面のテンプレート（`<template id="tpl">`。`{{式}}`、`<sc-for list as>`、`<sc-if value>`、`onClick="{{関数}}"`）
  - `app.js`：自前の小さな描画の仕組み（差分更新）＋画面のロジック（`App.renderVals()`）＋通信。`?demo=1` で通信なしの見本モード（`&trip=1` で旅行中の見本）
  - `config.js`：GASのURLとOAuthクライアントID（秘密ではない）
  - `sw.js`：画面のファイルだけキャッシュ（手元を先に出し、裏で更新。新しい版は次に開いた時）。写真は Cache Storage `wagaya-photos` に端末保存
  - **画面を変えたら版を上げる**：index.html の `app.js?v=N`・`config.js?v=N` と sw.js の `VERSION` を同じ番号に上げる（上げ忘れると、新しい index.html と古い app.js が混ざって画面が空になる）
- Google側：`gas/Code.gs` と `gas/appsscript.json` を、スプレッドシート「WAGAYA DB」（アプリ専用のGoogleアカウント。持ち主の個人アカウントとは別）の Apps Script に貼って使う
  - ウェブアプリ（実行：自分、アクセス：全員）。中身はログインした2人だけに返す
  - GASに家族のデータや見本の行を書かない。中身はすべてシートから読む
  - 列は1行目の見出しの名前で読む（列の追加・並べ替えOK）。id が空の行は中身から自動のidを付ける
  - API の版：app.js の `API_EXPECTED` は「画面が必要とする GAS の版の下限」。GAS の `API_VERSION` がそれより古い時だけ画面に知らせが出る。新しい機能は GAS の返す中身（swapsAhead など）があるかで出し分け、画面を先に公開しても壊れないようにする
  - 書き込む文字は先頭に ' を付けて文字として入れる（「1/2」が日付に、「=」「-」で始まる文が数式に化けない）
- ログイン：Googleの id_token をリダイレクトで受け取り（ポップアップなし）、GASが tokeninfo で確かめ、設定の2人なら180日のセッションを発行（_sessionsにはハッシュだけ保存）

## GASのコードを変えた時
- ふだん：持ち主のパソコン（Windows の Surface。Git Bash）で `./tools/gas-deploy.sh`（clasp。main を取り込み→gas_test→確認→push→今のデプロイを新しい版に。URLは変わらない）。準備と困った時は `docs/gas-deploy.md`。Claude は GAS の変更を main に入れたら、持ち主に「ドキュメントの Futable_GAS入れ替え.bat をダブルクリック→y（または Git Bash で ./tools/gas-deploy.sh）」と伝える（パソコンのシェルにつながっている時だけ Claude が打ってよい）。GAS の変更は1回のデプロイにまとめる
- 新しいシート・列・権限が増える時だけ、エディタで関数 setup を1回実行（足りない物だけ足す。今ある行は消さない）
- 予備（clasp が使えない時）：内蔵ブラウザで script.google.com/u/1/home/all の新しい方の「無題のプロジェクト」→ raw.githubusercontent.com のコミット固定URLの中身を Monaco の pushEditOperations で貼る →「ドライブにプロジェクトを保存」→ デプロイ → デプロイを管理 → 鉛筆 → 新バージョン → デプロイ。11/19にGoogleがプロジェクトを一時止めたことがあるので、機械的な操作を何度も繰り返さない

## 確かめ方
- 変更のたびに、別のエージェントでチェックする（2026-12-25 持ち主の決定。11-21 の「小さい変更は自分で点検」をやめた）：
  - コードを変えたら毎回、コミットの前に開発担当 `futable-code-reviewer`（`.claude/agents/`）に `git diff` と該当 docs だけを渡す。開発者・PMO・公開してよい情報か、の3つの目
  - 見た目・動き・押した時の反応を変えたら毎回、UXデザイナー役 `futable-ux-designer` に、作る前（案）と作った後（スクリーンショット）の2回見てもらう。P1 が入るまで出さない
  - 直した後、2人の指摘と直したことを持ち主に短く報告する
  - スクリーンショットは見た目を変えた時に1〜2枚だけ
  - 見た目を変える時は、UIデザイナーの目でも点検する：強調色は1つ（--accent）、1つの部品に載せる情報は3つまで、色や形をそろえる、目立たせる物は1か所だけ（Apple の HIG に沿う）
- `python3 tests/ui_ask_days.py`：別の日を頼む・取り消す（見本モード）
- `python3 tests/ui_subtasks.py`：大項目と小項目（見本モード）
- 画面：`python3 -m http.server 8765` で配信し、`python3 tests/ui_demo.py` と `python3 tests/ui_sections.py`（Playwright、見本モード、iPhoneサイズ）で操作を通しで確かめる。別のポートなら環境変数 `WAGAYA_PORT`
- GAS：`node tests/gas_test.js`（SpreadsheetApp などをまねて doPost を呼ぶ。ログイン、書き込み、読み出し、まとめの競合、文字の書き込み、ログアウト）
- GitHub ActionsなどでGoogleの鍵を預ける自動化はしない（持ち主の判断）。clasp の鍵は持ち主のパソコンにだけ置く
- 実物：GAS と github.io は作業環境の網から届かない。持ち主のパソコンの内蔵ブラウザ（Claude_Browser）で github.io を開き、fetch で確かめる
- 機能ごとのテスト（見本モード）：`tests/ui_plan_more.py`（予定の ‹ ›）・`tests/ui_menu_nav.py`（メニューの移動）・`tests/ui_muse_polish.py`（Museに整えてもらう）・`tests/ui_look.py`（見た目はガラス）・`tests/ui_glass_info.py`（リキッドグラスと図の動き）・`tests/ui_todo.py`（やることのチェック）・`tests/ui_went.py`（お出かけの行った）・`tests/ui_wish.py`（年間のやりたいこと）・`tests/ui_ask_detail.py`（判断の材料）・`tests/ui_rise.py`（スクロールで出る）

## アプリ側の書き込みの決まり
- 書き込みは1本の列に並べて順に送る（取り消しが先に届いて消える、を防ぐ）
- 読み込みの間に書き込みがあったら、その読み込み結果は捨てて、書き込み後に読み直す
- 前の日のデータを出したままは書かない（読み直してから）
- 失敗したら画面全体を戻さず、シートから読み直してそろえる
- 新しい版への切り替え（再読み込み）は、入力中でない時だけ

## 守ること
- このリポジトリは公開。家族のデータ、写真、メールアドレス、名前、アカウント名、秘密の値（クライアントシークレットなど）を置かない
- 公開前チェック（2026-12-07、持ち主の決定）：クローンしたら最初に `git config core.hooksPath .githooks` を打つ。以後、コミットとpushの前に `tools/privacy_check.py` が自動で走り、メール・電話・住所・緯度経度・Claude/Googleの文書リンク・秘密の値・コミットメッセージを確かめて止める。`--no-verify` で飛ばさない。引っかかったら直す。公開してよいと確かめた物だけ `tools/privacy_allow.txt` に足し、足したことを持ち主に伝える。push の後は GitHub Actions「公開前チェック」が同じことを見張る（失敗すると持ち主にメール）
- 家族の名前・園の名前などの「個人の言葉」の一覧は、このリポジトリに書かない。持ち主のパソコンの `~/.futable/private_words.txt`（1行1語）か、GitHub の Secret「PRIVATE_WORDS」に置く
- 見本モード・テスト・docs の例には、実際の家族の時刻・場所・日付・名前を使わない（架空にする）。開発担当のエージェントには「公開してよい情報か」の観点も必ず頼む
- 同じ GitHub アカウント（同じ github.io）に別のページを公開しない。同じ場所のページは、ログインの情報と端末の写真を読めてしまう
- 子どもの写真はMuseに渡さない。妻のiCloudに直接つながない
- 妻と合意していないことを決定扱いしない
