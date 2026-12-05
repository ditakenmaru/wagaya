# GAS をコマンドで入れる（clasp）

ブラウザで貼る代わりに、持ち主のパソコン（Windows の Surface）の **Git Bash** で `./tools/gas-deploy.sh` を1回打つ。clasp は Google 公式の Apps Script 用コマンド（3.x）。
鍵はパソコンの `~/.clasprc.json`（C:\Users\あなた\.clasprc.json）にだけ置き、GitHub には預けない（持ち主の判断どおり）。
PowerShell ではなく Git Bash を使う（スクリプトがそのまま動き、PowerShell の「スクリプトの実行が無効」にも当たらない）。

## 準備（最初の1回）
1. PowerShell で2つ入れる：`winget install OpenJS.NodeJS.LTS` と `winget install Git.Git`（Node.js は 22 以上。ARM の Surface でも動く）。入れたら PowerShell を閉じる
2. スタートメニューから「Git Bash」を開き、`npm i -g @google/clasp` → `clasp --version` で確認（以下はすべて Git Bash）
3. **アプリ専用の Google アカウント**で https://script.google.com/home/usersettings を開き、「Google Apps Script API」をオン
4. `clasp login` → 開いたブラウザで**アプリ専用のアカウント**を選ぶ（個人のアカウントではない）
5. `git clone https://github.com/ditakenmaru/wagaya.git ~/Documents/wagaya && cd ~/Documents/wagaya`
6. Apps Script のエディタの「プロジェクトの設定」→ スクリプト ID を写し、`echo '{"scriptId":"ここにID","rootDir":"gas"}' > .clasp.json`
7. `clasp list-deployments` → `@HEAD` ではない方（今のウェブアプリ）の ID で、`echo 'ここにID' > .clasp-deploy`
8. 最初の1回だけ確かめる：push は Apps Script の中身を丸ごと置き換える。エディタのファイルが「コード.gs」と appsscript.json だけか見ておく（ほかにあると消える）。入れた後は「コード.gs」が「Code.gs」という名前になる（動きは同じ）

.clasp.json・.clasp-deploy は .gitignore 済み（公開リポジトリに入らない）。

## 使い方
いちばん楽な方法：ドキュメントの「Futable_GAS入れ替え.bat」をダブルクリック → y（中身は下と同じ。リポジトリの外に置いた手元だけのファイル。Git Bash の場所が違うと動かないので、その時は下の1行で）

Git Bash で `cd ~/Documents/wagaya && ./tools/gas-deploy.sh`
1. GitHub の main を取り込む（gas/ に手元の変更があれば止まる）
2. `node tests/gas_test.js` を流す（通らなければ止まる）
3. 「API N を入れて公開します。よいですか？」に y
4. `clasp push -f` → `clasp update-deployment`（新しい版を作って今のデプロイに当てる。URL は変わらない）

新しいシート・列・権限が増える変更の時だけ、エディタで関数 setup を1回実行する（Claude が知らせる）。

## 困った時
- `clasp: command not found`：Git Bash を開き直す（入れた直後は道が通っていないことがある）
- `$'\r': command not found`：スクリプトの改行が Windows 式になっている。`git pull` で最新にする（.gitattributes で LF に固定済み）
- 401・ログインが切れた：`clasp login` をやり直す
- 「Apps Script API が有効でない」：準備3
- どうしても動かない時は、CLAUDE.md の予備（ブラウザでの手順）で入れられる
