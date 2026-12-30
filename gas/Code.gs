/**
 * わが家の今日 — Google側（スプレッドシート「WAGAYA DB」に入れるコード）
 *
 * このコードには家族のデータを書かない。中身はすべてスプレッドシートから読む。
 * - 列は「1行目の見出しの名前」で読む。列を足したり並べ替えたりしてよい
 * - 人の呼び名・色・誕生日・時間帯などは「設定」シート、見出し・表示・順番は「画面」シート
 * - シートを直すと自動で反映（数十秒〜）。すぐ反映したい時は、メニュー「わが家 → アプリに反映」
 *
 * 使い方（コードを変えた時）
 * 1. このファイルと appsscript.json を Apps Script に貼って保存
 * 2. 関数 setup を実行（足りないシート・列・設定の行だけ足す。今ある行は消さない）
 * 3. デプロイ → デプロイを管理 → 鉛筆 → 新バージョン → デプロイ（URLは変わらない）
 *
 * 守り：どの操作も、Googleでログインした「設定」シートの2人だけが使える。
 */

var TZ = 'Asia/Tokyo';
var DOWS = ['日', '月', '火', '水', '木', '金', '土'];
var SESSION_DAYS = 180;
var SNAP_SECONDS = 600;   // まとめたデータを覚えておく時間（予定・写真の更新の目安）
var API_VERSION = 48;     // 画面（app.js の API_EXPECTED）と合わせる。ずれたら画面に「Google側の更新がまだ」と出る
var BACKUP_KEEP = 8;      // バックアップを何週分残すか

/* 各シートの見出し（setupで足りない列を足すのに使う。並べ替えは自由） */
var SHEETS = {
  '設定': ['項目', '値', '説明'],
  '画面': ['キー', '見出し', 'みんなのタブ', '人のタブ', '順番', '夜の順番', '旅行中', '見る人', '説明', '下のタブ', '朝の順番'],
  '担当': ['id', '時刻', 'やること', '担当', '曜日', '日付', '親', 'Museに出さない'],
  'チェック': ['日付', '種類', '対象ID', '済', '誰', '更新'],
  '申し送り': ['id', '作成', 'from', 'to', 'taskId', 'task', 'text', '確認', '確認した人', '依頼', '依頼の日', '依頼の答え', 'アーカイブ'],
  '日記': ['id', '日付', '時刻', '誰', 'text', '対象'],
  '献立': ['日付', '料理', 'ホットクック', 'メモ', '材料', '作り方', '写真URL', '人数'],
  '買い物': ['週', 'id', '分類', '品名', '量', '一度だけ'],
  '在庫': ['id', '品名', '分類', '状態', '更新', '誰', 'メモ'],
  'たまの家事': ['id', 'やること', '間隔', '最後', '最後の人', '担当', 'メモ'],
  'Museへの指示': ['順', '種類', '本文'],
  '予定': ['日付', '時刻', '内容', '誰'],
  '中期': ['id', '名前', '次の一手', '期限'],
  'ニュース': ['id', '中期ID', '出どころ', '発信元', '日付', '見出し', 'なぜ今', '本文', 'URL', 'ピン'],
  '話題': ['id', '見出し', 'URL', '説明', '日付', '表示', '優先'],
  '要望': ['id', '日時', '誰', '内容', '画面', '状態', 'メモ'],
  '相談': ['id', '問い', '選択肢', '期限', '状態', '決まったこと', '人1の答え', '人2の答え', 'メモ', '作成', '添付', 'タイプ', '人1のひとこと', '人2のひとこと', 'アーカイブ', '送った人', '決め方'],
  '期限': ['id', '内容', '期限', '担当', '済', 'URL', 'メモ'],
  'お出かけ': ['id', '名前', '種類', '日付', '場所', 'URL', 'メモ', '人1', '人2', '状態', '行く日', 'アーカイブ'],
  '使われ方': ['日付', '誰', '項目', '回数'],
  'ふりかえり': ['週', '作成', '開いた回数', 'よく見たセクション', '見られていないセクション', 'よく使った操作', '未対応の要望', 'エラー', '気づき'],
  '改善ログ': ['日付', 'きっかけ', '仮説', '変えたこと', '結果', '状態'],
  '_sessions': ['hash', 'email', '作成', '期限'],
  '返信': ['id', '対象', '誰', '日時', '本文', '返信先'],
  '_keys': ['hash', '誰', '作成', '状態', '最後に使った', '回数', '読める履歴'],
  'Museの記録': ['日時', '誰', '操作', 'シート', 'id', '内容'],
  '判断の返事': ['id', '日付', '種類', 'テーマ', '見出し', '返事', '一言', '返した日時'],
  'ライフイベント': ['id', '種類', '親', '年月', '内容', 'いつから', '担当', '済', '分類', '確かさ', '出どころ', 'メモ', '足した人'],
  '今年の目標': ['id', '種類', '内容', '期日', '状態', '次の一手', '並び', '更新'],
  'やりたいこと': ['id', '年', '月', '内容', 'カテゴリ', 'メモ', '済', '済んだ日', '並び', '更新'],   /* v151・API 48：年間のやりたいこと（人1だけ） */
  '週の振り返り': ['週', '楽しく働けたか', '追い詰めていないか', '休めたか', '一言', '日時']
};

/* 設定シートの行（setupで、無い行だけ足す） */
var SETTING_ROWS = [
  ['クライアントID', '', 'Google CloudのOAuthクライアントID（…apps.googleusercontent.com）'],
  ['人1の呼び名', 'とと', 'アプリでの呼び名。「担当」「予定」などの誰の欄にもこの名前を書く（パパ・ととでも通じる）'],
  ['人1のメール', '', 'この人がログインに使うGoogleアカウント'],
  ['人1の色', '#3046A6', '色コード（#から始まる6けた）'],
  ['人2の呼び名', 'まま', 'アプリでの呼び名（ママ・ままでも通じる）'],
  ['人2のメール', '', 'この人がログインに使うGoogleアカウント'],
  ['人2の色', '#A3355D', '色コード'],
  ['健康シートのID', '', '「健康」タブ（人1だけ）が歩数を読む、別のスプレッドシートのID。空なら健康タブは「まだつながっていません」と出す。ここ以外（コード・公開の場所）には書かない'],
  ['調べものシートのID', '', '「調べもの」（人1だけ）が読む、別のスプレッドシートのID（夜の調べものとテーマのニュースの見出しと要点）。空なら「まだつながっていません」と出す。ここ以外（コード・公開の場所）には書かない'],
  ['判断の返事の共有先', '', '「調べもの」の判断待ち（人1だけ）への返事を、アプリが作るファイル「Futable_判断の返事」に写し、このGoogleアカウントに閲覧者で共有する（夜の見直しが読む）。空なら共有しない。ここ以外（コード・公開の場所）には書かない'],
  ['散歩とみなす10時までの歩数', '3000', '健康タブ（人1だけ）：歩数シートの「10時まで」がこの数以上の日を、散歩した日として数える（アプリでチェックした日と合わせて数える）。0なら自動では数えない'],
  ['人1の別名', '', 'カレンダーの予定名の頭（例「XX: 病院」）や誰の欄で、この人として扱う別の書き方。読点・カンマ区切りで複数'],
  ['人2の別名', '', '人2の別の書き方（人1の別名と同じ）'],
  ['家族の色', '#2C6B52', '「家族」の担当・予定の色'],
  ['子どもの呼び方', 'ふたり', '写真の上の「ふたり 2歳4か月」の前半'],
  ['子どもの誕生日', '', 'yyyy-mm-dd。空なら年齢を出さない'],
  ['時間帯のはじまり', '6:00', '「つぎの担当」の帯の左はし'],
  ['時間帯のおわり', '21:00', '「つぎの担当」の帯の右はし'],
  ['献立がない日の料理名', 'まだ決まっていません', ''],
  ['献立がない日のメモ', '日曜の15分で決めます。', ''],
  ['カレンダーID', '', '家族の共有Googleカレンダーの「カレンダーID」。空なら「予定」シートを使う。予定名の頭に「とと:」「まま:」で担当の色'],
  ['写真フォルダID', '', '子どもの写真と動画を置くGoogleドライブのフォルダID（URLの folders/ の後ろ）。空なら写真は出さない'],
  ['写真を出す期間（日）', '30', 'この日数のうちに足した写真・動画を新しい順に出す（最大30件）。少ない時は古い物で8件まで埋める'],
  ['動画の上限MB', '10', 'これより大きい動画は、アプリでは1コマだけ出す（最大15）'],
  ['旅行の期間', '', '例：2027-08-10〜2027-08-15。この間は「画面」の「旅行中」に印がある部分だけ出し、話題を一番上に'],
  ['夜の並びにする時刻', '18:00', 'この時刻から、画面の並びを「夜の順番」にする。空なら夜の並びは使わない'],
  ['朝の出発時刻', '8:00', '朝、家を出る時刻。担当の時刻に「出発」や「出発-30」と書くと、出発ちょうど・30分前として動き、ここを変えると一緒にずれる'],
  ['通知を止める時間', '22:00〜6:00', 'この間に来た通知は、終わる時刻のあと（1時間以内）にまとめて届ける。空なら止めない'],
  ['朝の並びにする時刻', '5:00', 'この時刻から「朝の並びを終える時刻」までは「朝の順番」で並べる。空なら朝の並びは使わない'],
  ['朝の並びを終える時刻', '9:00', 'この時刻から夜の並びまでは、ふだんの「順番」'],
  ['天気の場所', '', '例：東京 35.68,139.76（地名と緯度,経度）。上の見出しに今日の天気を出す。空なら出さない'],
  ['旅行先の天気の場所', '', '例：ハワイ 21.31,-157.86。旅行の期間はこちらの天気を出す']
];

/* 画面シートの行（キーはアプリ側の名前なので変えない。見出し・表示・順番は自由） */
/* キー, 見出し, みんなのタブ, 人のタブ, 順番, 夜の順番, 旅行中, 見る人（空＝2人とも。'人1'＝人1だけ）, 説明, 下のタブ（アプリの下の切り替え。同じ名前のものが同じ画面に出る）, 朝の順番 */
var SCREEN_ROWS = [
  ['photos', '写真', true, false, 1, 0, true, '', '子どもの写真のスライド', '今日', 0],
  ['hero', 'つぎの担当', true, true, 2, 1, false, '', '大きな時計と時間帯の帯', '今日', 1],
  ['flow', '今日の流れ', true, true, 3, 2, false, '', '今日の担当のチェック', '今日', 2],
  ['decide', 'ふたりで決めること', true, true, 3.6, 3, true, '', '相談中のことに、それぞれが答える（「相談」シート）', 'ふたりで', 5],
  ['deadline', '期限があるもの', true, true, 3.7, 6, true, '', '書類・支払い・予約などの期限（「期限」シート）', 'ふたりで', 4],
  ['topics', '話題', true, true, 3.5, 9, true, '', '旅のしおりなど、いま話している資料へのリンク（「話題」シート）', '予定', 9],
  ['diary', '今日の日記', true, true, 4, 10, true, '', '気づき・成長のメモ', '今日', 11],
  ['week', '今週のごはん', true, true, 5, 4, false, '', '献立。材料を買い物リストへ送れる', 'ごはん', 7],
  ['shop', '買い物リスト', true, true, 6, 5, false, '', '', 'ごはん', 8],
  ['weekend', '今週末', true, true, 6.5, 7, false, '', 'お出かけの候補と決まったところ（「お出かけ」シート）', '予定', 10],
  ['plan', 'これからの予定', true, true, 7, 8, true, '', '人のタブでは、その人と家族の予定だけ', '予定', 3],
  ['life', 'これから', true, true, 7.5, 8.5, false, '', '子どもの0〜18歳の行事・健診・入園入学と、その準備（「ライフイベント」シート）。2人とも足せる', '予定', 3.5],
  ['news', 'ピックアップニュース', true, true, 8, 12, false, '人1', '見る人を人1にすると、人1がログインした時だけ出る', 'ニュース', 6]
];

/* ================= 入口 ================= */

function doGet() {
  return out({ ok: true, app: 'wagaya' });
}

function doPost(e) {
  _tables = {}; _cfg = null;
  try {
    var req = JSON.parse(e.postData.contents || '{}');
    var action = String(req.action || '');
    if (action === 'login') return out(login(req));
    if (action === 'muse') return out(museCall(req));   // Muse（AIの手伝い）用の入口。ログインの代わりに「鍵」で入る。できることは足すことと一覧を見ることだけ
    var me = sessionUser(req.session);
    if (!me) return out({ ok: false, code: 'no_session' });
    switch (action) {
      case 'boot': return out({ ok: true, data: bootFor(req, me) });
      case 'health': return out(healthFor(req, me));
      case 'research': return out(researchFor(req, me));   // 調べもの（人1だけ）。人1以外には何も返さない
      case 'goals': return out(goalsFor(me));   // 今年の目標と週の振り返り（人1だけ。人2には何も返さない）
      case 'saveGoal': return out(withLock(function () { return saveGoal(req.item || {}, me); }));
      case 'saveWish': return out(withLock(function () { return saveWish(req.item || {}, me); }));   /* API 48 */
      case 'doneWish': return out(withLock(function () { if (!healthOwner(me)) return { ok: false, code: 'not_allowed' }; if (!sheet('やりたいこと')) return { ok: false, code: 'not_found' }; var r = findById('やりたいこと', req.id, ['年', '月', '内容']); if (!r) return { ok: false, code: 'not_found' }; setCells('やりたいこと', r._row, { '済': !!req.done, '済んだ日': req.done ? ymd(new Date()) : '' }); return { ok: true }; }));
      case 'deleteWish': return out(withLock(function () { if (!healthOwner(me)) return { ok: false, code: 'not_allowed' }; if (!sheet('やりたいこと')) return { ok: false, code: 'not_found' }; return deleteById('やりたいこと', req.id, ['年', '月', '内容']); }));
      case 'deleteGoal': return out(withLock(function () { if (!healthOwner(me)) return { ok: false, code: 'not_allowed' }; return deleteById('今年の目標', req.id, ['種類', '内容']); }));
      case 'saveCheck': return out(withLock(function () { return saveCheck(req.item || {}, me); }));
      case 'saveLife': return out(withLock(function () { return saveLife(req.item || {}, me); }));   // ライフイベントと準備（2人とも）
      case 'doneLife': return out(withLock(function () { var r = findById('ライフイベント', req.id, ['種類', '年月', '内容']); if (!r) return { ok: false, code: 'not_found' }; setCells('ライフイベント', r._row, { '済': !!req.done }); lifeExportSafe(); return { ok: true }; }));
      case 'deleteLife': return out(withLock(function () { return deleteLife(req.id); }));
      case 'answerResearch': return out(withLock(function () { return answerResearch(req, me); }));   // 判断待ちへの返事（人1だけ）
      case 'plansMore': return out(plansMore(req));   // 予定の「その先の4週間」。読むだけ
      case 'ver': return out({ ok: true, v: ver() });   // 変わったかだけ確かめる（軽い）。変わっていたら画面が boot で読み直す
      case 'photos': return out({ ok: true, photos: photoList() });
      case 'photosBatch': return out(photosBatch(req.ids));
      case 'video': return out(videoData(req.id));
      case 'addPhoto': return out(addPhoto(req, me));
      case 'addAttachment': return out(addAttachment(req, me));
      case 'attachData': return out(attachData(req.id));
      case 'logout': return out(logout(req.session));
      case 'setDone': return out(withLock(function () { return setCheck(req.date, '担当', req.taskId, !!req.done, me); }));
      case 'setDoneMany': return out(withLock(function () { return setDoneMany(req.date, req.ids, !!req.done, me); }));
      case 'setShop': return out(withLock(function () { var rs = setCheck(req.week, '買い物', req.itemId, !!req.checked, me); if (rs.ok && req.checked) try { stockBought(req.itemId, me); } catch (e) { console.error(e); } return rs; }));   /* 買ったら同じ品名の在庫を「ある」に（API 42） */
      case 'saveStock': return out(withLock(function () { return saveStock(req.item || {}, me); }));   /* 家にあるか（API 42） */
      case 'setStock': return out(withLock(function () { return setStock(req.id, req.state, me); }));
      case 'deleteStock': return out(withLock(function () { if (!sheet('在庫')) return { ok: false, code: 'not_found' }; return deleteById('在庫', req.id, ['品名']); }));
      case 'saveChore': return out(withLock(function () { return saveChore(req.item || {}); }));   /* たまの家事（API 42） */
      case 'doneChore': return out(withLock(function () { return doneChore(req.id, req.date, me); }));
      case 'deleteChore': return out(withLock(function () { if (!sheet('たまの家事')) return { ok: false, code: 'not_found' }; return deleteById('たまの家事', req.id, ['やること']); }));
      case 'addNote': return out(withLock(function () { return addNote(req.note, me); }));
      case 'ackNote': return out(withLock(function () { return ackNote(req.id, !!req.read, me); }));
      case 'pinNews': return out(withLock(function () { return pinNews(req.id, req.pin, me); }));
      case 'updateNote': return out(withLock(function () { return updateNote(req.id, req.text, me); }));
      case 'archiveItem': return out(withLock(function () { return archiveItem(req.kind, req.id, req.on, me); }));
      case 'deleteNote': return out(withLock(function () { return deleteOwn('申し送り', req.id, 'from', me); }));
      case 'addDiary': return out(withLock(function () { return addDiary(req.entry, me); }));
      case 'deleteDiary': return out(withLock(function () { return deleteOwn('日記', req.id, '誰', me); }));
      case 'swapDuty': return out(withLock(function () { return swapDuty(req.date, req.id, req.take, me); }));
      case 'answerSwap': return out(withLock(function () { return answerSwap(req.id, !!req.ok, me); }));
      case 'cancelSwap': return out(withLock(function () { return cancelSwap(req.date, req.id, me); }));
      case 'skipDuty': return out(withLock(function () { return setCheck(req.date, '休み', req.id, !!req.skip, me); }));
      case 'setDepart': return out(withLock(function () { return setDepart(req.time); }));
      case 'saveDuty': return out(withLock(function () { return saveDuty(req.duty || {}); }));
      case 'deleteDuty': return out(withLock(function () { return deleteDuty(req.id); }));
      case 'saveShop': return out(withLock(function () { return saveShop(req.item || {}); }));
      case 'deleteShop': return out(withLock(function () { return deleteById('買い物', req.id, SHOP_KEYS); }));
      case 'saveTopic': return out(withLock(function () { return saveTopic(req.topic || {}); }));
      case 'toggleTodo': return out(withLock(function () { return toggleTodo(req); }));   /* API 45：説明の中のやることのチェック */
      case 'deleteTopic': return out(withLock(function () { return deleteById('話題', req.id, TOPIC_KEYS); }));
      case 'saveDecision': return out(withLock(function () { return saveDecision(req.item || {}, me); }));
      case 'answerDecision': return out(withLock(function () { return answerDecision(req.id, req.answer, me, req.note); }));
      case 'decide': return out(withLock(function () { return decide(req.id, req.decided, !!req.reopen, !!req.verbal, me); }));
      case 'deleteDecision': return out(withLock(function () { var r0 = findById('相談', req.id, ['問い']), old0 = r0 ? cleanAttach(r0['添付']) : []; var res0 = deleteById('相談', req.id, ['問い']); if (old0.length) trashAttach(old0.map(function (f) { return f.id; })); return res0; }));
      case 'saveDeadline': return out(withLock(function () { return saveDeadline(req.item || {}); }));
      case 'doneDeadline': return out(withLock(function () { var r = findById('期限', req.id, ['内容', '期限']); if (!r) return { ok: false, code: 'not_found' }; setCells('期限', r._row, { '済': !!req.done }); return { ok: true }; }));
      case 'deleteDeadline': return out(withLock(function () { return deleteById('期限', req.id, ['内容', '期限']); }));
      case 'saveOuting': return out(withLock(function () { return saveOuting(req.item || {}); }));
      case 'likeOuting': return out(withLock(function () { return likeOuting(req.id, !!req.like, me); }));
      case 'wentOuting': return out(withLock(function () { return wentOuting(req.id, !!req.went); }));   /* API 47 */
      case 'planOuting': return out(withLock(function () { return planOuting(req.id, req.date, me); }));
      case 'deleteOuting': return out(withLock(function () { return deleteById('お出かけ', req.id, ['名前']); }));
      case 'saveMenu': return out(withLock(function () { return saveMenu(req.menu || {}); }));
      case 'deleteMenu': return out(withLock(function () { return deleteMenu(req.date); }));
      case 'addReply': return out(withLock(function () { return addReply(req.reply || {}, me); }));
      case 'deleteReply': return out(withLock(function () { return deleteOwn('返信', req.id, '誰', me); }));
      case 'editReply': return out(withLock(function () { return editOwnText('返信', req.id, '誰', '本文', req.text, me); }));   /* API 32：自分のコメントを直す */
      case 'updateDiary': return out(withLock(function () { return editOwnText('日記', req.id, '誰', 'text', req.text, me); }));   /* API 32：自分の日記を直す */
      case 'addShopMany': return out(withLock(function () { return addShopMany(req.items || []); }));
      case 'logUsage': return out(logUsage(req.counts, req.date, me, req.batch));
      case 'addFeedback': return out(withLock(function () { return addFeedback(req.feedback || {}, me); }));
      case 'pushSub': return out(pushLock(function () { return pushSub(req.sub, me); }));
      case 'pushUnsub': return out(pushLock(function () { return pushUnsub(req.endpoint, me); }));
      case 'pushPeek': return out(pushLock(function () { return pushPeek(me, req.endpoint); }));
      case 'pushTest': return out(pushLock(function () { notify(me.who, '通知のテスト', 'この端末に届きました（' + Utilities.formatDate(new Date(), TZ, 'H:mm') + '）', '', true); return { ok: true, last: pushLast() }; }));
    }
    return out({ ok: false, code: 'unknown_action' });
  } catch (err) {
    console.error(err);
    return out({ ok: false, code: 'error', message: String(err && err.message || err) });
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* 書き込みは1つずつ。終わったら、まとめたデータを作り直す合図を出す */
function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  _tables = {};
  try { var r = fn(); return r || { ok: true }; } finally { bump(); lock.releaseLock(); }
}

/* ================= スプレッドシートのメニューと自動反映 ================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('わが家')
    .addItem('アプリに反映', 'refreshApp')
    .addItem('シートを整える（足りない列・行を足す）', 'setup')
    .addSeparator()
    .addItem('Muse用の鍵を作る', 'museNewKey')
    .addToUi();
}

/* 手でシートを直したら、次にアプリが読む時に作り直す */
function onEdit() { bump(); }

function refreshApp() {
  bump();
  _tables = {}; _cfg = null;
  var today = ymd(new Date()), v = ver();
  snapPut(today, buildBoot(today), v);
  SpreadsheetApp.getActive().toast('アプリに反映しました。アプリを下に引っぱると新しい内容が出ます。', 'わが家', 5);
}

/* ================= 設定 ================= */

var _cfg = null;
function settings() {
  if (_cfg) return _cfg;
  var cache = CacheService.getScriptCache(), key = 'cfg_' + ver();
  var hit = cache.get(key);
  if (hit) return (_cfg = JSON.parse(hit));
  var s = {};
  rowsOf('設定').forEach(function (r) {
    var k = String(r['項目'] || '').trim(); if (!k) return;
    var v = r['値'];
    /* 「18:00」と打つとシートが時刻の型にする。文字の「18:00」にそろえる（1900年より前の日付は時刻だけの値） */
    if (v && typeof v.getFullYear === 'function') v = Utilities.formatDate(v, TZ, v.getFullYear() < 1901 ? 'H:mm' : 'yyyy-MM-dd');
    s[k] = String(v == null ? '' : v).trim();
  });
  try { cache.put(key, JSON.stringify(s), 21600); } catch (e) {}
  return (_cfg = s);
}

/* 2人と家族。呼び名は設定シート、昔の呼び方（パパ・ママ）でも通じる */
function people() {
  var s = settings();
  var p1 = s['人1の呼び名'] || 'とと', p2 = s['人2の呼び名'] || 'まま';
  var more = function (v) { return String(v || '').split(/[,，、\s]+/).map(function (x) { return x.trim(); }).filter(function (x) { return x; }); };
  return {
    list: [
      { name: p1, email: (s['人1のメール'] || s['パパのメール'] || '').toLowerCase(), ink: s['人1の色'] || '#3046A6', alias: [p1, 'パパ', 'とと', '人1'].concat(more(s['人1の別名'])) },
      { name: p2, email: (s['人2のメール'] || s['ママのメール'] || '').toLowerCase(), ink: s['人2の色'] || '#A3355D', alias: [p2, 'ママ', 'まま', '人2'].concat(more(s['人2の別名'])) }
    ],
    family: { name: '家族', ink: s['家族の色'] || '#2C6B52' }
  };
}

function whoOf(v) {
  var s = String(v || '').trim();
  var ps = people().list;
  for (var i = 0; i < ps.length; i++) if (ps[i].alias.indexOf(s) >= 0) return ps[i].name;
  return '家族';
}

/* ================= ログイン ================= */

function nameOfEmail(email) {
  email = String(email || '').toLowerCase();
  var ps = people().list;
  for (var i = 0; i < ps.length; i++) if (ps[i].email && ps[i].email === email) return ps[i].name;
  return null;
}

function login(req) {
  var cache = CacheService.getScriptCache(), rk = 'login_' + Math.floor(Date.now() / 600000);
  var n = Number(cache.get(rk) || 0) + 1;
  cache.put(rk, String(n), 900);
  if (n > 30) return { ok: false, code: 'busy' };   // 10分に30回まで（入口を連打されてもGoogle側の上限を使い切らない）
  var s = settings();
  if (!s['クライアントID']) return { ok: false, code: 'not_configured' };
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(req.idToken || ''), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false, code: 'bad_token' };
  var c = JSON.parse(res.getContentText());
  var issOk = c.iss === 'accounts.google.com' || c.iss === 'https://accounts.google.com';
  if (c.aud !== s['クライアントID'] || !issOk || String(c.email_verified) !== 'true' || Number(c.exp) * 1000 < Date.now()) return { ok: false, code: 'bad_token' };
  if (!req.nonce || c.nonce !== req.nonce) return { ok: false, code: 'bad_token' };
  var email = String(c.email).toLowerCase();
  var who = nameOfEmail(email);
  if (!who) return { ok: false, code: 'not_allowed' };
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var now = new Date();
  appendObj('_sessions', { hash: sha(token), email: email, '作成': now, '期限': new Date(now.getTime() + SESSION_DAYS * 864e5) });
  return { ok: true, session: token, me: { email: email, who: who } };
}

function sessionUser(token) {
  if (!token) return null;
  var h = sha(String(token));
  var cache = CacheService.getScriptCache();
  var email = cache.get('s_' + h);
  if (!email) {
    var rows = rowsOf('_sessions');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].hash === h && new Date(rows[i]['期限']).getTime() > Date.now()) { email = rows[i].email; break; }
    }
    if (!email) return null;
    cache.put('s_' + h, email, 21600);
  }
  var who = nameOfEmail(email);
  return who ? { email: email, who: who } : null;
}

function logout(token) {
  var h = sha(String(token || ''));
  CacheService.getScriptCache().remove('s_' + h);
  var rows = rowsOf('_sessions'), sh = sheet('_sessions');
  for (var i = rows.length - 1; i >= 0; i--) if (rows[i].hash === h) sh.deleteRow(rows[i]._row);
  return { ok: true };
}

function sha(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

/* ================= 読み出し ================= */

/* まとめたデータがあればそれを返す（速い）。fresh のときは必ず作り直す */
function bootFor(req, me) {
  var today = /^\d{4}-\d{2}-\d{2}$/.test(req.today || '') ? req.today : ymd(new Date());
  var v = ver();   // 組み立てる前の版で保存する（組み立て中に書き込みがあれば、その版のまとめは使われない）
  var data = req.fresh ? null : snapGet(today, v);
  if (!data) { data = buildBoot(today); snapPut(today, data, v); }
  data.me = me; data.api = API_VERSION; data.v = v;
  if (healthOwner(me)) { data.canHealth = true; data.canResearch = true; data.canGoals = true; }   /* 旗だけ（中身は健康のAPIが、人1の鍵にだけ返す）。人2のbootには何も入れない */
  data.push = pushInfo(me);   /* 通知の鍵（公開の方）と、この人の登録数。開いたら、止めていた分は届けない */
  return data;
}

function buildBoot(today) {
  var t = parseYmd(today);
  var weekStart = new Date(t.getFullYear(), t.getMonth(), t.getDate() - t.getDay());
  /* 献立は今週と来週（日〜土を MENU_WEEKS 週）。金曜に来週を考えられるように */
  var menuEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7 * MENU_WEEKS - 1);
  var menuEnd2 = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 13);   /* 画面の7日の窓は今日が左はし。「その先」まで14日分を必ず返す（土曜でも先が空にならない） */
  if (menuEnd2 > menuEnd) menuEnd = menuEnd2;
  var dow = t.getDay();
  var s = settings();

  /* 担当：日付があれば「その日だけ」、なければ曜日のくり返し */
  var depart = departMin(s);
  var dutyRows = rowsOf('担当').filter(function (r) { return text(r['やること']); }).map(function (r) {
    var dt = dutyTime(r['時刻'], depart);
    return { id: idOf(r, DUTY_KEYS), t: dt.t, rel: dt.rel, task: text(r['やること']), who: whoOf(r['担当']), rule: text(r['曜日']) || '毎日', date: normDate(r['日付']), parent: text(r['親']), priv: privMark(r['Museに出さない']), privOwn: privMark(r['Museに出さない']),
      _who0: !!text(r['担当']), _rule0: !!text(r['曜日']), rv: revOf(r) };
  });
  linkDutyParents(dutyRows);
  var skipped = {};
  var swaps = {};   /* 今日だけの担当替え（チェックの種類「担当替え」。誰＝代わった人） */
  rowsOf('チェック').forEach(function (r) {
    if (normDate(r['日付']) !== today || !truthy(r['済'])) return;
    if (r['種類'] === '休み') skipped[String(r['対象ID'])] = true;
    if (r['種類'] === '担当替え') swaps[String(r['対象ID'])] = whoOf(r['誰']);
  });
  var onToday = function (d) { return (d.date ? d.date === today : dayMatch(d.rule, dow)) && !skipped[d.id]; };
  var dutyById = {}; dutyRows.forEach(function (d) { dutyById[d.id] = d; });
  var duties = dutyRows.filter(function (d) { return onToday(d) && (!d.parent || onToday(dutyById[d.parent])); })   /* 小項目は大項目が出る日だけ */
    .map(function (d) {
      var sw = swaps[d.id] && swaps[d.id] !== d.who ? swaps[d.id] : '';
      var p = d.parent ? dutyById[d.parent] : null;
      if (p && !d._who0) sw = swaps[p.id] && swaps[p.id] !== p.who ? swaps[p.id] : '';   /* 担当が空の小項目は、大項目の今日の担当についていく */
      var o = { id: d.id, t: d.t, rel: d.rel, task: d.task, who: sw || d.who, orig: sw ? d.who : '', once: !!d.date };
      if (d.parent) o.parent = d.parent;
      return o;
    });
  var dutiesAll = dutyRows.filter(function (d) { return !d.date || d.date >= today; }).map(function (d) {
    var o = { id: d.id, t: d.t, rel: d.rel, task: d.task, who: d.who, rule: d.rule, date: d.date, rv: d.rv };
    if (d.parent) o.parent = d.parent;
    if (d.privOwn) o.priv = true;          /* その行の印（編集シートが読む・書く） */
    if (d.priv) o.privAny = true;          /* 大項目から来た分も含めた「Museに出さない」 */
    return o;
  });
  /* 先の日の担当替え（明日から SWAP_AHEAD_DAYS 日先まで）。「別の日を代わってほしい」の状態と取り消しに使う */
  var aheadTo = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + SWAP_AHEAD_DAYS));
  var dutyWho = {}; dutyRows.forEach(function (d) { dutyWho[d.id] = d.who; });
  var swapsAhead = [];
  rowsOf('チェック').forEach(function (r) {
    var d = normDate(r['日付']), id = String(r['対象ID']), w = whoOf(r['誰']);
    if (r['種類'] !== '担当替え' || !truthy(r['済']) || !d || d <= today || d > aheadTo || !dutyWho[id] || w === dutyWho[id]) return;
    swapsAhead.push({ date: d, id: id, who: w, orig: dutyWho[id] });
  });

  var shop = shopFor(weekStart);
  var done = {}, checked = {}, doneBy = {}, skipBy = {}, firstDay = today;
  rowsOf('チェック').forEach(function (r) {
    if (!truthy(r['済'])) return;
    var d = normDate(r['日付']);
    if (r['種類'] === '担当' && d === today) done[String(r['対象ID'])] = true;
    if (r['種類'] === '買い物' && d === shop.week) checked[String(r['対象ID'])] = true;
    if (r['種類'] === '担当' && d) { (doneBy[d] = doneBy[d] || {})[String(r['対象ID'])] = true; if (d < firstDay) firstDay = d; }
    if (r['種類'] === '休み' && d) (skipBy[d] = skipBy[d] || {})[String(r['対象ID'])] = true;
  });
  var streak = streakOf(dutyRows, doneBy, skipBy, firstDay, t);

  var since = Date.now() - 14 * 864e5;
  var noteMap = function (r) {
    return { arch: truthy(r['アーカイブ']), id: String(r.id), createdAt: new Date(r['作成']).getTime(), from: whoOf(r.from), to: whoOf(r.to), taskId: text(r.taskId), task: text(r.task), text: text(r.text), read: truthy(r['確認']),
      ask: text(r['依頼']) === 'swap' ? 'swap' : '', askDate: normDate(r['依頼の日']), answer: text(r['依頼の答え']) };
  };
  var noteRows = rowsOf('申し送り').filter(function (r) { return r.id; }).map(noteMap);
  /* 申し送り：アーカイブした物と、確認済みで2週間より前の物は「過去の申し送り」へ（新しい順に60件） */
  var notes = noteRows.filter(function (n) { return !n.arch && (!n.read || n.createdAt >= since); });
  var notesPast = noteRows.filter(function (n) { return n.arch || (n.read && n.createdAt < since); }).reverse().slice(0, 60);

  var diary = rowsOf('日記').filter(function (r) { return r.id && normDate(r['日付']) === today; }).map(function (r) {
    return { id: String(r.id), date: today, time: normTime(r['時刻']), by: whoOf(r['誰']), text: text(r.text), target: text(r['対象']) };
  });

  /* 過去の日記（アーカイブ）：今日より前の90日、新しい順に最大120件 */
  var dpFrom = (function () { var t0 = parseYmd(today); return ymd(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - 90)); })();
  var diaryPast = rowsOf('日記').filter(function (r) { var d = normDate(r['日付']); return r.id && text(r.text) && d && d < today && d >= dpFrom; }).map(function (r) {
    return { id: String(r.id), date: normDate(r['日付']), time: normTime(r['時刻']), by: whoOf(r['誰']), text: text(r.text) };
  }).sort(function (a, b) {
    var tm = function (t) { var m = String(t).match(/(\d+):(\d+)/); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
    return a.date < b.date ? 1 : a.date > b.date ? -1 : tm(b.time) - tm(a.time);
  }).slice(0, 120);

  var menu = rowsOf('献立').filter(function (r) { var d = normDate(r['日付']); return d && d >= ymd(weekStart) && d <= ymd(menuEnd); }).map(function (r) {
    return { date: normDate(r['日付']), dish: text(r['料理']), hotcook: truthy(r['ホットクック']), note: text(r['メモ']), ingredients: parseIngredients(r['材料']), how: text(r['作り方']), photo: safeUrl(r['写真URL']), servings: text(r['人数']), rv: revOf(r) };
  }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });   /* 日付順（写真を探すのも今週の分から） */
  /* 写真URLが空の献立は、料理名に合うウィキペディアの写真を付ける（見つからなければ空のまま） */
  try {
    var auto = dishPhotos(menu.filter(function (m) { return !m.photo && m.dish; }).map(function (m) { return m.dish; }));
    menu.forEach(function (m) {
      var h = auto[m.dish]; if (m.photo || !h) return;
      m.photo = h.url; m.photoBy = 'wiki'; m.photoTitle = h.title;
      m.photoCredit = { artist: h.artist, license: h.license, licenseUrl: h.licenseUrl, page: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(String(h.file).replace(/ /g, '_')) };
    });
  } catch (err) { console.error(err); }

  var replies = rowsOf('返信').filter(function (r) { return r.id && text(r['本文']); }).slice(-400).map(function (r) {
    return { id: String(r.id), target: text(r['対象']), who: whoOf(r['誰']), at: new Date(r['日時']).getTime() || 0, text: text(r['本文']), parent: text(r['返信先']) };
  });

  var goals = rowsOf('中期').filter(function (r) { return text(r['名前']); }).map(function (r) {
    return { id: idOf(r, ['名前']), label: text(r['名前']), next: text(r['次の一手']), due: text(r['期限']) };
  });
  /* ニュース：日付が7日より前は「過去のニュース」へ（行は動かさない。重複の判定がシートの全行を見るため）。ピン留めは古くても残る。日付の無い行は新しい扱い */
  var nwFrom = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 7)), nwPastFrom = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 90));
  var newsAll = rowsOf('ニュース').filter(function (r) { return text(r['見出し']); }).reverse().map(function (r) {
    var d = r['日付'], nd = normDate(d);
    return { id: idOf(r, ['見出し']), goals: text(r['中期ID']).split(/[,、\s]+/).filter(String), src: text(r['出どころ']) || 'Web', from: text(r['発信元']), date: d instanceof Date ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : text(d), title: text(r['見出し']), why: text(r['なぜ今']), body: text(r['本文']), url: safeUrl(r['URL']), pin: truthy(r['ピン']), _nd: nd };
  });
  var newsOut = function (n) { return { id: n.id, goals: n.goals, src: n.src, from: n.from, date: n.date, title: n.title, why: n.why, body: n.body, url: n.url, pin: n.pin, nd: n._nd || '' }; };
  var news = newsAll.filter(function (n) { return n.pin; }).slice(0, 20).concat(newsAll.filter(function (n) { return !n.pin && (!n._nd || n._nd >= nwFrom); }).slice(0, 40)).map(newsOut);   /* ピンと新着は別々に数える（ピンが多くても新着が落ちない） */
  var newsPast = newsAll.filter(function (n) { return !n.pin && n._nd && n._nd < nwFrom && n._nd >= nwPastFrom; }).slice(0, 120).map(newsOut);

  var shown = function (r) { return r['表示'] === '' || r['表示'] == null || truthy(r['表示']); };
  var topicOf = function (r) {
    var d = r['日付'];
    var pr = text(r['優先']);
    return { id: idOf(r, TOPIC_KEYS), title: text(r['見出し']), url: safeUrl(r['URL']), note: text(r['説明']), date: d instanceof Date ? (d.getMonth() + 1) + '/' + d.getDate() : text(d),
      high: pr === '高' || truthy(r['優先']), rv: revOf(r) };
  };
  var topicRows = rowsOf('話題').filter(function (r) { return text(r['見出し']); });
  var topics = topicRows.filter(shown).map(topicOf).reverse();
  /* リンク集（アーカイブ）：「表示」を外した話題。新しい順に50件まで */
  var topicsArchived = topicRows.filter(function (r) { return !shown(r); }).map(topicOf).reverse().slice(0, 50);
  /* 優先度が高い話題を先に（その中は新しい順のまま） */
  topics = topics.filter(function (x) { return x.high; }).concat(topics.filter(function (x) { return !x.high; }));

  /* ふたりで決めること：相談中のものと、決まって2週間以内のもの */
  var dsince = ymd(new Date(t.getTime() - 14 * 864e5));
  var decisions = rowsOf('相談').filter(function (r) { return text(r['問い']); }).map(function (r) {
    return { id: idOf(r, ['問い']), q: text(r['問い']), options: splitOptions(r['選択肢']), due: normDate(r['期限']), state: text(r['状態']) || '相談中', decided: text(r['決まったこと']), via: viaOf(r['決め方']),
      a1: text(r['人1の答え']), a2: text(r['人2の答え']), note: text(r['メモ']), created: normDate(r['作成']), files: cleanAttach(r['添付']),
      arch: truthy(r['アーカイブ']), type: text(r['タイプ']) === '書く' ? 'write' : 'choose', n1: text(r['人1のひとこと']), n2: text(r['人2のひとこと']), c: text(r['送った人']) === '人1' ? '1' : text(r['送った人']) === '人2' ? '2' : '' };
  });
  /* 相談：アーカイブ（arch）した物と決まった物は新しい順に最大100件まで。相談中の物は全部 */
  (function () { var open = [], past = []; decisions.forEach(function (x) { (x.state === '決まった' || x.arch ? past : open).push(x); }); decisions = open.concat(past.slice(-100)); })();

  /* 期限があるもの：済んでいないものと、済んで3日以内のもの */
  var deadlines = rowsOf('期限').filter(function (r) { return text(r['内容']); }).map(function (r) {
    return { id: idOf(r, ['内容', '期限']), what: text(r['内容']), due: normDate(r['期限']), who: whoOf(r['担当']), done: truthy(r['済']), url: safeUrl(r['URL']), note: text(r['メモ']), rv: revOf(r) };
  }).filter(function (x) { return !x.done || (x.due && x.due >= ymd(new Date(t.getTime() - 3 * 864e5))); })
    .sort(function (a, b) { return (a.due || '9999') < (b.due || '9999') ? -1 : 1; });

  /* お出かけ：行った・やめた以外 */
  var outingAll = rowsOf('お出かけ').filter(function (r) { return text(r['名前']); }).map(function (r) {
    return { arch: truthy(r['アーカイブ']), id: idOf(r, ['名前']), name: text(r['名前']), kind: text(r['種類']), date: normDate(r['日付']), place: text(r['場所']), url: safeUrl(r['URL']), note: text(r['メモ']),
      like1: truthy(r['人1']), like2: truthy(r['人2']), state: text(r['状態']) || '候補', go: normDate(r['行く日']), rv: revOf(r) };
  });
  var outingLive = function (x) { return !x.arch && x.state !== '行った' && x.state !== 'やめた' && (!x.date || x.date >= today) && !(x.go && x.go < today); };
  var outings = outingAll.filter(outingLive);
  var outingsPast = outingAll.filter(function (x) { return !outingLive(x); }).reverse().slice(0, 60);   /* 過去のお出かけ（アーカイブ・行った・やめた・日が過ぎた） */

  var trip = tripRange(s['旅行の期間'], today);
  var ps = people();
  return {
    lifeEvents: lifeRows(), stock: stockList(), chores: choresList(today),   /* API 42：家にあるか・たまの家事 */
    topics: topics, topicsArchived: topicsArchived, decisions: decisions, deadlines: deadlines, outings: outings, outingsPast: outingsPast, notesPast: notesPast, streak: streak,
    weather: weatherFor(trip[0] && trip[1] && today >= trip[0] && today <= trip[1] && s['旅行先の天気の場所'] ? s['旅行先の天気の場所'] : s['天気の場所'], today),
    today: today, duties: duties, dutiesAll: dutiesAll, swapsAhead: swapsAhead, skipped: skipped, shopSuggest: shopSuggest(shop), done: done, checked: checked, notes: notes, diary: diary, diaryPast: diaryPast,
    menu: menu, menuFrom: ymd(weekStart), menuTo: ymd(menuEnd), calSync: calSyncInfo(s), shopCats: shopCatsOf(shop), shopLastCat: shopLastCat(menu),
    replies: replies, shop: shop, plans: plansFor(t, new Date(t.getFullYear(), t.getMonth(), t.getDate() + PLAN_DAYS - 1), s['カレンダーID']), plansFrom: ymd(t), plansTo: ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + PLAN_DAYS - 1)),   /* 今日から4週間（PLAN_DAYS） */ goals: goals, news: news, newsPast: newsPast,
    photosReady: photoFolders().length > 0, photos: photoList(),
    people: ps.list.map(function (p) { return { name: p.name, ink: p.ink }; }), family: ps.family,
    ui: {
      sections: screenRows(),
      timeStart: minutes(s['時間帯のはじまり']) || 360, timeEnd: minutes(s['時間帯のおわり']) || 1260,
      kidsLabel: s['子どもの呼び方'] || '', kidsBirth: normDate(s['子どもの誕生日']),
      noMenuDish: s['献立がない日の料理名'] || 'まだ決まっていません', noMenuNote: s['献立がない日のメモ'] || '',
      eveningFrom: timeOrNull(s['夜の並びにする時刻'], 1080), quiet: s['通知を止める時間'] == null ? '22:00〜6:00' : s['通知を止める時間'],
      depart: departMin(s), morningFrom: timeOrNull(s['朝の並びにする時刻'], null), morningTo: timeOrNull(s['朝の並びを終える時刻'], null),
      tripFrom: trip[0] || '', tripTo: trip[1] || ''
    }
  };
}

/* 担当を全部終えた日が何日続いているか（今日は全部終わっていれば数える。担当がない日・休みは飛ばす） */
function streakOf(dutyRows, doneBy, skipBy, firstDay, t) {
  var dayOf = function (k) { var x = new Date(t.getTime()); x.setDate(x.getDate() - k); return x; };
  /* 新しく足した担当で、昔の日が「できていない」にならないよう、担当ごとに初めて済になった日から数える */
  var first = {};
  Object.keys(doneBy).forEach(function (d) { Object.keys(doneBy[d]).forEach(function (id) { if (!first[id] || d < first[id]) first[id] = d; }); });
  var allDone = function (x) {
    var d = ymd(x), dow = x.getDay(), dn = doneBy[d] || {}, sk = skipBy[d] || {};
    var list = dutyRows.filter(function (r) { return !r.parent && (r.date ? r.date === d : dayMatch(r.rule, dow)) && !sk[r.id] && first[r.id] && first[r.id] <= d; });   /* 数えるのは大項目（とふつうの担当）だけ。小項目は大項目の済に含まれる */
    if (!list.length) return null;
    return list.every(function (r) { return dn[r.id]; });
  };
  var n = 0;
  for (var k = 1; k <= 60; k++) {
    var x = dayOf(k);
    if (ymd(x) < firstDay) break;
    var a = allDone(x);
    if (a === null) continue;
    if (!a) break;
    n++;
  }
  if (allDone(dayOf(0)) === true) n++;
  return n;
}

/* 今日の天気（Open-Meteo。登録なし・無料）。設定の「地名 緯度,経度」から。1時間まとめて置く */
function weatherFor(spec, today) {
  var m = String(spec || '').match(/(-?\d+(?:\.\d+)?)\s*[,、]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  var place = String(spec).replace(m[0], '').trim();
  var key = 'wx_' + m[1] + '_' + m[2] + '_' + today, cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) return hit === 'none' ? null : JSON.parse(hit);
  var fail = function () { try { cache.put(key, 'none', 600); } catch (e) {} return null; };   /* 取れない時は10分おく（毎回待たない） */
  try {
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + m[1] + '&longitude=' + m[2] +
      '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1';
    var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return fail();
    var j = JSON.parse(r.getContentText()), dl = j.daily || {}, cu = j.current || {};
    if (!dl.temperature_2m_max || !dl.temperature_2m_min) return fail();
    var w = { place: place, code: dl.weather_code ? dl.weather_code[0] : cu.weather_code, now: Math.round(cu.temperature_2m),
      max: Math.round(dl.temperature_2m_max[0]), min: Math.round(dl.temperature_2m_min[0]), pop: dl.precipitation_probability_max ? dl.precipitation_probability_max[0] : null };
    cache.put(key, JSON.stringify(w), 3600);
    return w;
  } catch (e) { return fail(); }
}

/* 画面シート：見出し・表示・順番。行が無いキーは初期値 */
/* 見る人：空・みんな・知らない名前なら2人とも。人1/人2/呼び名/パパ・ママならその人だけ */
function viewerOf(v) {
  v = text(v);
  if (!v || v === 'みんな' || v === '2人') return '';
  var ps = people().list;
  if (v === '人1') return ps[0].name;
  if (v === '人2') return ps[1].name;
  for (var i = 0; i < ps.length; i++) if (ps[i].alias.indexOf(v) >= 0) return ps[i].name;
  return '';
}

function screenRows() {
  var byKey = {};
  rowsOf('画面').forEach(function (r) { var k = text(r['キー']); if (k) byKey[k] = r; });
  return SCREEN_ROWS.map(function (d, i) {
    var r = byKey[d[0]];
    var num = r && r['順番'] !== '' && r['順番'] != null && !isNaN(Number(r['順番'])) ? Number(r['順番']) : d[4];
    var has = function (h) { return r && r[h] !== '' && r[h] != null; };
    var eve = has('夜の順番') && !isNaN(Number(r['夜の順番'])) ? Number(r['夜の順番']) : d[5];
    var morn = has('朝の順番') && !isNaN(Number(r['朝の順番'])) ? Number(r['朝の順番']) : d[10];
    var viewer = has('見る人') ? text(r['見る人']) : (r && ('見る人' in r) ? '' : d[7]);
    return {
      key: d[0], title: r && text(r['見出し']) || d[1],
      all: has('みんなのタブ') ? truthy(r['みんなのタブ']) : d[2],
      person: has('人のタブ') ? truthy(r['人のタブ']) : d[3],
      order: num + i / 100, evening: eve + i / 100, morning: morn + i / 100,
      travel: has('旅行中') ? truthy(r['旅行中']) : d[6],
      tab: has('下のタブ') ? text(r['下のタブ']) : d[9],
      viewer: viewerOf(viewer)
    };
  }).sort(function (a, b) { return a.order - b.order; });
}

function shopFor(weekStart) {
  var ws = ymd(weekStart);
  var rows = rowsOf('買い物').filter(function (r) { return text(r['品名']); });
  var weeks = rows.map(function (r) { return normDate(r['週']); }).filter(function (w) { return w && w <= ws; }).sort();
  var week = weeks.indexOf(ws) >= 0 ? ws : (weeks.length ? weeks[weeks.length - 1] : ws);
  var groups = [], byLabel = {};
  rows.forEach(function (r) {
    if (normDate(r['週']) !== week) return;
    var label = text(r['分類']) || 'その他';
    if (!byLabel[label]) { byLabel[label] = { label: label, items: [] }; groups.push(byLabel[label]); }
    byLabel[label].items.push([idOf(r, SHOP_KEYS), text(r['品名']), text(r['量']), revOf(r), truthy(r['一度だけ']) ? 1 : 0]);   /* 4つ目は版（上書きの見張り）、5つ目は「一度だけ」 */
  });
  return { week: week, groups: groups };
}

/* 買い物リストの分類（シートの値）：今のリストの順に、ほかは最近使った順。献立の材料を送る時の選択肢 */
function shopCatsOf(shop) {
  var out = shop.groups.map(function (g) { return g.label; }), last = {};
  rowsOf('買い物').forEach(function (r) { var c = text(r['分類']), w = normDate(r['週']) || ''; if (c && (!last[c] || w >= last[c])) last[c] = w || '0'; });
  Object.keys(last).sort(function (a, b) { return last[a] < last[b] ? 1 : last[a] > last[b] ? -1 : 0; }).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); });
  return out.slice(0, 6);
}
/* 献立の材料ごとに、前にその品を入れた分類（品名をそろえた名前 → 分類）。献立に出てくる品だけ返す */
function shopLastCat(menu) {
  var want = {}, res = {}, wk = {};
  menu.forEach(function (m) { (m.ingredients || []).forEach(function (x) { if (x[0]) want[normName(x[0])] = 1; }); });
  if (!Object.keys(want).length) return res;
  rowsOf('買い物').forEach(function (r) {
    var k = normName(r['品名']), c = text(r['分類']), w = normDate(r['週']) || '';
    if (!want[k] || !c) return;
    if (wk[k] == null || w >= wk[k]) { wk[k] = w; res[k] = c; }   /* 同じ週なら下の行（あとで足した方） */
  });
  return res;
}

/* 予定：今日から PLAN_DAYS 日（その先は画面の「その先の4週間を見る」＝plansMore）。何日も続く予定（終日・時刻つき）は、見える日ごとに1件ずつ出し、
 * key（同じ予定の印）・from・to（最初と最後の日）を付ける。時刻は最初の日だけ、最後の日は「〜H:mm」 */
var PLAN_DAYS = 28;   /* 4週間（妻の希望、2026-11-21）。その先は plansMore で4週間ずつ */
var MUSE_PLAN_DAYS = 14;   /* Muse の list に出す予定は今日から2週間（画面を4週間にしても広げない） */
var PLAN_MORE_MAX = 400;   /* plansMore で見られるのは今日からこの日数まで */
var SWAP_AHEAD_DAYS = 8;   /* 画面は明日から7日先まで頼める（app.js の ASK_DAYS）。1日余裕を持たせる */
var MENU_WEEKS = 2;   /* 献立を返す週の数（今週と来週） */
/* その先の予定：from（yyyy-mm-dd）から PLAN_DAYS 日ぶん。読むだけ。昨日より前（時差の分は通す）と、PLAN_MORE_MAX 日より先は断る。
 * カレンダーが読めなかった時は「予定なし」にせず、エラーで返す（画面が「読み込めませんでした」と出す） */
function plansMore(req) {
  var from = /^\d{4}-\d{2}-\d{2}$/.test(req.from || '') ? String(req.from) : '';
  if (!from) return { ok: false, code: 'bad_request' };
  var t = parseYmd(ymd(new Date())), f = parseYmd(from);
  var lo = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1), hi = new Date(t.getFullYear(), t.getMonth(), t.getDate() + PLAN_MORE_MAX);
  if (isNaN(f.getTime()) || ymd(f) !== from || f < lo || f > hi) return { ok: false, code: 'bad_request' };
  var end = new Date(f.getFullYear(), f.getMonth(), f.getDate() + PLAN_DAYS - 1);
  if (end > hi) end = hi;
  var plans;
  try { plans = plansFor(f, end, settings()['カレンダーID'], true); } catch (err) { console.error(err); return { ok: false, code: 'calendar' }; }
  return { ok: true, from: from, to: ymd(end), last: ymd(end) >= ymd(hi), plans: plans };
}
function plansFor(rangeStart, rangeEnd, calendarId, strict) {
  var from = ymd(rangeStart), to = ymd(rangeEnd);
  if (!calendarId) {
    return rowsOf('予定').filter(function (r) { var d = normDate(r['日付']); return d && d >= from && d <= to; })
      .map(function (r) { return { date: normDate(r['日付']), time: normTime(r['時刻']), what: text(r['内容']), who: whoOf(r['誰']) }; });
  }
  var end = new Date(rangeEnd.getFullYear(), rangeEnd.getMonth(), rangeEnd.getDate() + 1);
  var items = [];
  try {
    /* 1回250件まで。くり返しの予定が多い時に後ろの日が欠けないよう、続きを3ページまで取る */
    var token = null;
    for (var pg = 0; pg < 3; pg++) {
      var opt = { timeMin: rangeStart.toISOString(), timeMax: end.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 250 };
      if (token) opt.pageToken = token;
      var resp = Calendar.Events.list(calendarId, opt);
      items = items.concat(resp.items || []);
      token = resp.nextPageToken;
      if (!token) break;
    }
  } catch (err) { if (strict) throw err; console.error(err); return []; }
  var names = [];
  people().list.forEach(function (p) { names = names.concat(p.alias); });
  names.push('家族');
  var re = new RegExp('^(' + names.map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')\\s*[：:]\\s*');
  var outList = [];
  items.forEach(function (ev, i) {
    if (ev.status === 'cancelled') return;
    var title = String(ev.summary || '（予定）'), who = '家族';
    var m = title.match(re);
    if (m) { who = whoOf(m[1]); title = title.slice(m[0].length); }
    var first, last, t0 = '', t1 = '';
    if (ev.start.dateTime) {
      var st = new Date(ev.start.dateTime), en = new Date(ev.end && ev.end.dateTime ? ev.end.dateTime : ev.start.dateTime);
      first = ymd(st); t0 = Utilities.formatDate(st, TZ, 'H:mm');
      /* 0:00ちょうどに終わる予定は前の日まで */
      var enDay = new Date(en.getTime() - (Utilities.formatDate(en, TZ, 'H:mm') === '0:00' && en > st ? 1 : 0));
      last = ymd(enDay); t1 = Utilities.formatDate(en, TZ, 'H:mm');
    } else {
      var e = parseYmd(ev.end.date);
      first = ev.start.date; last = ymd(new Date(e.getFullYear(), e.getMonth(), e.getDate() - 1));
      if (last < first) last = first;
    }
    if (first === last) { if (first >= from && first <= to) outList.push({ date: first, time: t0, what: title, who: who }); return; }
    var key = String(ev.id || ('e' + i)).slice(0, 60);
    for (var d = parseYmd(first > from ? first : from); ymd(d) <= last && ymd(d) <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      var day = ymd(d);
      outList.push({ date: day, time: day === first ? t0 : (day === last && t1 ? '〜' + t1 : ''), what: title, who: who, key: key, from: first, to: last });
    }
  });
  return outList;
}

/* 献立の写真：料理名から、日本語版ウィキペディアの記事の写真（自由なライセンスの物だけ。Wikimedia Commons）を探す。
 * 記事名がぴったり合う時だけ使う（検索の上位は関係ない記事が混ざるので使わない）。
 * 候補：料理名（かっこを外し、＆などで分けた先頭から）→「〜の」の後ろ（鶏と大根の煮物→煮物）→ 下の言いかえ。
 * 見つかった物は60日、見つからなかった物は7日覚える（スクリプトのプロパティ） */
var DISH_ALIAS = { 'ミートソース': 'ボロネーゼ', 'クリーム煮': 'クリームシチュー', 'トマト煮': 'カチャトーラ', 'トマト煮込み': 'カチャトーラ', 'カレー': 'カレーライス', 'シチュー': 'クリームシチュー', '焼き鮭': '焼き魚', '鮭の塩焼き': '焼き魚' };
function dishCandidates(name) {
  var out = [];
  var add = function (t) { t = String(t || '').trim(); if (t.length >= 2 && out.indexOf(t) < 0) out.push(t); if (DISH_ALIAS[t] && out.indexOf(DISH_ALIAS[t]) < 0) out.push(DISH_ALIAS[t]); };
  var s = String(name || '').replace(/[（(][^）)]*[）)]/g, ' ').replace(/煮こみ/g, '煮込み').replace(/[0-9０-９]+段/g, ' ');
  s.split(/[＆&＋+、,，／\/]|\s+/).forEach(function (part) {
    part = part.trim(); if (!part) return;
    add(part);
    var seg = part.split('の'); if (seg.length > 1) add(seg[seg.length - 1]);
  });
  return out.slice(0, 8);
}
function dishPhotos(names) {
  var props = PropertiesService.getScriptProperties(), now = Date.now(), res = {}, need = [];
  var hitOf = function (c) { return { url: c.u, title: c.ti || '', file: c.f || '', artist: c.a || '', license: c.l || '', licenseUrl: c.lu || '' }; };
  names.forEach(function (n) {
    if (res[n] || need.indexOf(n) >= 0) return;
    var c = null; try { c = JSON.parse(props.getProperty('dishimg:' + n) || 'null'); } catch (e) { c = null; }
    /* 作者・ライセンスを覚えていない古い物（f が無い）は取り直す */
    if (c && (c.u ? c.f : true) && now - c.t < (c.u ? 60 : 7) * 864e5) { if (c.u) res[n] = hitOf(c); return; }
    need.push(n);
  });
  if (!need.length) return res;
  need = need.slice(0, 10);
  var cands = {}, all = [];
  need.forEach(function (n) { cands[n] = dishCandidates(n); cands[n].forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); }); });
  var UA = { 'Api-User-Agent': 'wagaya-family-app/1.0 (private use)' };
  var found = {};   /* 書いた名前 → { url, title, file } */
  for (var i = 0; i < all.length; i += 50) {
    var chunk = all.slice(i, i + 50);
    var r = UrlFetchApp.fetch('https://ja.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail%7Cname&pithumbsize=800&pilicense=free&titles=' + encodeURIComponent(chunk.join('|')), { muteHttpExceptions: true, headers: UA });
    if (r.getResponseCode() !== 200) return res;
    var q = (JSON.parse(r.getContentText()) || {}).query || {};
    var to = {};
    (q.normalized || []).forEach(function (x) { to[x.from] = x.to; });
    (q.redirects || []).forEach(function (x) { to[x.from] = x.to; });
    var byTitle = {};
    Object.keys(q.pages || {}).forEach(function (k) { var pg = q.pages[k]; if (pg.thumbnail && pg.thumbnail.source && pg.pageimage) byTitle[pg.title] = { url: pg.thumbnail.source.split('?')[0], file: String(pg.pageimage) }; });
    chunk.forEach(function (t) {
      var tt = t, hop = 0; while (to[tt] && hop++ < 3) tt = to[tt];
      var h = byTitle[tt];
      if (h && /^https:\/\/(upload|thumb)\.wikimedia\.org\/[^\s"'<>]+$/.test(h.url)) found[t] = { url: h.url, title: tt, file: h.file };
    });
  }
  /* 使う写真の作者とライセンスを Commons から取る（表示の条件を守るため。取れない写真は使わない） */
  var pick = {}, files = [];
  need.forEach(function (n) {
    for (var j = 0; j < cands[n].length; j++) { var h = found[cands[n][j]]; if (h) { pick[n] = h; if (files.indexOf(h.file) < 0) files.push(h.file); return; } }
  });
  var meta = {};
  for (var k2 = 0; k2 < files.length; k2 += 40) {
    var fc = files.slice(k2, k2 + 40);
    var r2 = UrlFetchApp.fetch('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=Artist%7CCredit%7CLicenseShortName%7CLicenseUrl&iiextmetadatalanguage=ja&titles=' + encodeURIComponent(fc.map(function (f) { return 'File:' + f; }).join('|')), { muteHttpExceptions: true, headers: UA });
    if (r2.getResponseCode() !== 200) return res;
    var q2 = (JSON.parse(r2.getContentText()) || {}).query || {};
    var back = {};
    (q2.normalized || []).forEach(function (x) { back[x.to] = x.from; });
    Object.keys(q2.pages || {}).forEach(function (k) {
      var pg = q2.pages[k], em = pg.imageinfo && pg.imageinfo[0] && pg.imageinfo[0].extmetadata; if (!em) return;
      var v = function (key) { return em[key] && em[key].value ? plainText(em[key].value) : ''; };
      var name = String(back[pg.title] || pg.title).replace(/^File:/, '');
      meta[name] = { artist: (v('Artist') || v('Credit')).slice(0, 60), license: v('LicenseShortName').slice(0, 40), licenseUrl: safeUrl(em.LicenseUrl && em.LicenseUrl.value) };
    });
  }
  need.forEach(function (n) {
    var h = pick[n], m = h && (meta[h.file] || meta[h.file.replace(/_/g, ' ')]);
    var hit = h && m && m.license ? { url: h.url, title: h.title, file: h.file, artist: m.artist, license: m.license, licenseUrl: m.licenseUrl } : null;
    try { props.setProperty('dishimg:' + n, JSON.stringify(hit ? { u: hit.url, ti: hit.title, f: hit.file, a: hit.artist, l: hit.license, lu: hit.licenseUrl, t: now } : { u: '', t: now })); } catch (e) { /* いっぱいの時は覚えない */ }
    if (hit) res[n] = hit;
  });
  return res;
}
/* HTMLの断片から文字だけを取る（作者名は <a> で来ることがある） */
function plainText(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
}

/* 買うかも：これまでの買い物リストから、くり返し買っている物を出す。
 * 何週ごとに買っているかを見て、そろそろの物を先に。今のリストにある物は出さない */
function shopSuggest(shop) {
  var now = {};
  shop.groups.forEach(function (g) { g.items.forEach(function (x) { now[normName(x[1])] = 1; }); });
  var byName = {};
  rowsOf('買い物').forEach(function (r) {
    var name = text(r['品名']), w = normDate(r['週']);
    if (!name || !w || w > shop.week || truthy(r['一度だけ'])) return;   /* 一度だけ買う物は「買うかも」の周期に数えない（API 42） */
    var k = normName(name);
    var e = byName[k] || (byName[k] = { name: name, weeks: {}, qty: '', cat: '' });
    e.weeks[w] = 1; e.qty = text(r['量']) || e.qty; e.cat = text(r['分類']) || e.cat; e.name = name;
  });
  var base = parseYmd(shop.week).getTime(), list = [];
  Object.keys(byName).forEach(function (k) {
    if (now[k]) return;
    var e = byName[k], ws = Object.keys(e.weeks).sort(), n = ws.length;
    var last = parseYmd(ws[n - 1]).getTime(), since = Math.round((base - last) / 864e5);
    var gap = n >= 2 ? (last - parseYmd(ws[0]).getTime()) / 864e5 / (n - 1) : 0;
    var due = n >= 2 && since >= gap * 0.9;
    var weeksGap = Math.max(1, Math.round(gap / 7));
    list.push({
      name: e.name, qty: e.qty, cat: e.cat, n: n, due: due,
      note: due ? 'そろそろ（' + weeksGap + '週ごと）' : (n >= 2 ? n + '回買った' : (since <= 7 ? '先週買った' : Math.round(since / 7) + '週前に買った')),
      score: (due ? 1000 : 0) + n * 10 - since / 7
    });
  });
  return list.sort(function (a, b) { return b.score - a.score; }).slice(0, 12)
    .map(function (x) { return { name: x.name, qty: x.qty, cat: x.cat, note: x.note, due: x.due }; });
}
function normName(s) { return String(s || '').replace(/[\s　]/g, '').toLowerCase(); }

/* ================= まとめたデータ（スナップショット） ================= */

function ver() {
  var cache = CacheService.getScriptCache();
  var v = cache.get('ver');
  if (!v) { v = String(Date.now()); cache.put('ver', v, 21600); }
  return v;
}
function bump() {
  try { CacheService.getScriptCache().put('ver', String(Date.now()) + Math.random().toString(36).slice(2, 6), 21600); } catch (e) {}
  _cfg = null;
}
function snapGet(today, v) {
  var s = bigGet('b_' + today + '_' + (v || ver()));
  return s ? JSON.parse(s) : null;
}
function snapPut(today, data, v) {
  var copy = {}; Object.keys(data).forEach(function (k) { if (k !== 'me') copy[k] = data[k]; });
  bigPut('b_' + today + '_' + (v || ver()), JSON.stringify(copy), SNAP_SECONDS);
}

/* CacheService は1件100KBまでなので、分けて入れる */
function bigGet(key) {
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get(key + '_n') || 0);
  if (!n) return null;
  var keys = [];
  for (var i = 0; i < n; i++) keys.push(key + '_' + i);
  var got = cache.getAll(keys), parts = [];
  for (var k = 0; k < n; k++) { if (got[keys[k]] == null) return null; parts.push(got[keys[k]]); }
  return parts.join('');
}
/* 1件100KB（バイト）まで。日本語は1文字最大3バイトなので3万文字ずつ */
function bigPut(key, str, seconds) {
  var size = 30000, count = Math.ceil(str.length / size) || 1, put = {};
  if (count > 40) return;
  for (var j = 0; j < count; j++) put[key + '_' + j] = str.slice(j * size, (j + 1) * size);
  put[key + '_n'] = String(count);
  try { CacheService.getScriptCache().putAll(put, seconds); } catch (e) {}
}

/* ================= 写真 ================= */

/* 写真のフォルダ：設定の「写真フォルダID」と、アプリから足した写真の置き場（GASが作る。drive.file の権限で書ける） */
function photoFolders() {
  var ids = [], a = String(settings()['写真フォルダID'] || '').trim(), b = PropertiesService.getScriptProperties().getProperty('uploadFolder') || '';
  if (a) ids.push(a);
  if (b && ids.indexOf(b) < 0) ids.push(b);
  return ids;
}
function photoQuery() {
  var ids = photoFolders();
  if (!ids.length) return '';
  return '(' + ids.map(function (id) { return "'" + id.replace(/'/g, '') + "' in parents"; }).join(' or ') + ") and (mimeType contains 'image/' or mimeType contains 'video/') and trashed = false";
}
/* アプリから足した写真の置き場。無ければ作る */
function uploadFolder() { return appFolder('uploadFolder', 'WAGAYA 写真（アプリから）'); }
/* 相談に付ける画像・PDFの置き場。写真のスライドに混ざらないよう、別のフォルダにする */
function attachFolder() { return appFolder('attachFolder', 'WAGAYA 添付（アプリから）'); }
function appFolder(prop, name) {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty(prop);
  if (id) {
    try { if (Drive.Files.get(id, { fields: 'id,trashed' }).trashed) id = ''; }
    catch (e) { if (/not ?found|404/i.test(String(e && e.message))) id = ''; else throw e; }
  }
  if (!id) {
    id = Drive.Files.create({ name: name, mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' }).id;
    props.setProperty(prop, id);
  }
  return id;
}
/* アプリから写真・動画を足す。画面で縮めた写真（JPEG）か、上限までの動画だけ受け取る */
var PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov' };
function addPhoto(req, me) {
  var mime = String(req.mime || ''), ext = PHOTO_TYPES[mime], data = String(req.data || '');
  if (!ext || !data || !/^[A-Za-z0-9+\/=]+$/.test(data)) return { ok: false, code: 'bad_request' };
  var video = /^video\//.test(mime), max = video ? videoLimit() : 8 * 1048576;
  if (data.length * 3 / 4 > max + 4) return { ok: false, code: 'too_big' };
  var bytes = Utilities.base64Decode(data);
  if (bytes.length > max) return { ok: false, code: 'too_big' };
  var name = ymd(new Date()).replace(/-/g, '') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + ext;
  var f = Drive.Files.create({ name: name, parents: [uploadFolder()], description: 'アプリから（' + me.who + '）' }, Utilities.newBlob(bytes, mime, name), { fields: 'id' });
  bump();
  return { ok: true, id: f.id };
}
function videoLimit() { var n = Number(settings()['動画の上限MB']); return (n > 0 ? Math.min(n, 15) : 10) * 1048576; }

/* 相談に付ける画像・PDF。画像は画面で縮めたJPEG（8MBまで）、PDFは5MBまで。1つの相談に10まで（API 21。20までは3つ） */
var ATTACH_TYPES = { 'image/jpeg': ['.jpg', 'i'], 'image/png': ['.png', 'i'], 'application/pdf': ['.pdf', 'p'] };
var ATTACH_MAX = 10, ATTACH_PDF_MAX = 5 * 1048576, ATTACH_IMG_MAX = 8 * 1048576;
function addAttachment(req, me) {
  var mime = String(req.mime || ''), t = ATTACH_TYPES[mime], data = String(req.data || '');
  if (!t || !data || !/^[A-Za-z0-9+\/=]+$/.test(data)) return { ok: false, code: 'bad_request' };
  var max = t[1] === 'p' ? ATTACH_PDF_MAX : ATTACH_IMG_MAX;
  if (data.length * 3 / 4 > max + 4) return { ok: false, code: 'too_big' };
  var bytes = Utilities.base64Decode(data);
  if (bytes.length > max) return { ok: false, code: 'too_big' };
  var name = 'a_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + t[0];
  var f = Drive.Files.create({ name: name, parents: [attachFolder()], description: '相談の添付（' + me.who + '）' }, Utilities.newBlob(bytes, mime, name), { fields: 'id' });
  return { ok: true, id: f.id, t: t[1] };
}
/* シートの「添付」の列（JSON）を、[{id, t:'i'|'p', n:名前}] にそろえる */
function cleanAttach(v) {
  var a = v;
  if (typeof v === 'string') { try { a = JSON.parse(v); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  return a.filter(function (f) { return f && /^[A-Za-z0-9_-]{10,}$/.test(String(f.id || '')) && (f.t === 'i' || f.t === 'p'); }).slice(0, ATTACH_MAX)
    .map(function (f) { return { id: String(f.id), t: f.t, n: String(f.n || '').replace(/[\r\n]/g, ' ').slice(0, 40) }; });
}
/* 添付の中身。添付の置き場の中のものだけ返す */
function attachData(id) {
  var folder = PropertiesService.getScriptProperties().getProperty('attachFolder');
  if (!folder || !/^[A-Za-z0-9_-]+$/.test(String(id || ''))) return { ok: false, code: 'bad_request' };
  var f;
  try { f = Drive.Files.get(String(id), { fields: 'id,parents,mimeType,size,trashed' }); } catch (err) { return { ok: false, code: 'not_found' }; }
  if (f.trashed || (f.parents || []).indexOf(folder) < 0 || !ATTACH_TYPES[f.mimeType || '']) return { ok: false, code: 'not_found' };
  if (Number(f.size || 0) > ATTACH_IMG_MAX) return { ok: false, code: 'too_big' };
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id) + '?alt=media', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { ok: false, code: 'fetch_failed' };
  return { ok: true, type: f.mimeType, data: Utilities.base64Encode(r.getContent()) };
}
/* 外した添付・消した相談の添付は、ごみ箱へ（置き場の中のものだけ。できなくても進める） */
function trashAttach(ids) {
  var folder = PropertiesService.getScriptProperties().getProperty('attachFolder');
  if (!folder) return;
  ids.forEach(function (id) {
    try {
      var f = Drive.Files.get(String(id), { fields: 'id,parents' });
      if ((f.parents || []).indexOf(folder) >= 0) Drive.Files.update({ trashed: true }, String(id));
    } catch (err) { console.error(err); }
  });
}

/* 写真と動画の一覧（idだけ。軽い）。動画は大きさも見る。
 * みてねのように「最近足した物」を出す：足した日（ドライブに入った日）が新しい順に、設定「写真を出す期間（日）」（既定30）の分だけ、最大 PHOTO_MAX 件。
 * その期間の物が PHOTO_MIN 件より少ない時は、古い物で PHOTO_MIN 件まで埋める（スライドが寂しくならないように） */
var PHOTO_MAX = 30, PHOTO_MIN = 8, PHOTO_SCAN = 60;
function photoFiles() {
  var q = photoQuery();
  if (!q) return [];
  return Drive.Files.list({ q: q, pageSize: PHOTO_SCAN, orderBy: 'createdTime desc', fields: 'files(id,modifiedTime,createdTime,mimeType,size,thumbnailLink)' }).files || [];
}
function pickRecent(files, now) {
  var days = Number(settings()['写真を出す期間（日）']); if (!(days > 0)) days = 30;
  var since = now - days * 864e5;
  var recent = files.filter(function (f) { return new Date(f.createdTime || f.modifiedTime || 0).getTime() >= since; }).slice(0, PHOTO_MAX);
  return recent.length >= PHOTO_MIN ? recent : files.slice(0, Math.max(PHOTO_MIN, recent.length));
}
function photoList() {
  try {
    var lim = videoLimit();
    return pickRecent(photoFiles(), Date.now()).map(function (f) {
      var v = /^video\//.test(f.mimeType || '');
      return { id: f.id, v: f.modifiedTime, video: v, big: v && Number(f.size || 0) > lim, at: f.createdTime || '' };
    });
  } catch (err) { console.error(err); return []; }
}

/* 動画の中身（写真フォルダの中のものだけ、上限まで） */
function videoData(id) {
  var folders = photoFolders();
  if (!folders.length || !id) return { ok: false, code: 'bad_request' };
  var f;
  try { f = Drive.Files.get(String(id), { fields: 'id,parents,mimeType,size' }); } catch (err) { return { ok: false, code: 'not_found' }; }
  if (!(f.parents || []).some(function (p) { return folders.indexOf(p) >= 0; }) || !/^video\//.test(f.mimeType || '')) return { ok: false, code: 'not_found' };
  if (Number(f.size || 0) > videoLimit()) return { ok: false, code: 'too_big' };
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id) + '?alt=media', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { ok: false, code: 'fetch_failed' };
  return { ok: true, type: f.mimeType, data: Utilities.base64Encode(r.getContent()) };
}

/* 写真をまとめて返す（写真フォルダの中のものだけ）。覚えている分はすぐ返し、足りない分は並行して取る */
function photosBatch(ids) {
  var q = photoQuery();
  if (!q) return { ok: true, photos: {} };
  var want = {};
  (ids || []).forEach(function (id) { want[String(id)] = 1; });
  var files;
  try { files = photoFiles(); }
  catch (err) { console.error(err); return { ok: true, photos: {} }; }
  var res0 = {}, need = [];
  files.forEach(function (f) {
    if (!want[f.id]) return;
    var src = bigGet('p_' + f.id);
    if (src) res0[f.id] = src; else if (f.thumbnailLink) need.push(f);
  });
  if (need.length) {
    var token = ScriptApp.getOAuthToken();
    var res = UrlFetchApp.fetchAll(need.map(function (f) {
      return { url: f.thumbnailLink.replace(/=s\d+$/, '=s800'), headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true };
    }));
    res.forEach(function (r, i) {
      if (r.getResponseCode() !== 200) return;
      var src = 'data:' + (r.getHeaders()['Content-Type'] || 'image/jpeg') + ';base64,' + Utilities.base64Encode(r.getContent());
      res0[need[i].id] = src;
      bigPut('p_' + need[i].id, src, 21600);
    });
  }
  return { ok: true, photos: res0 };
}

/* 1時間ごと（setupで予約）：写真と今日のまとめを先に用意しておく */
function warmPhotos() {
  photosBatch(photoList().map(function (p) { return p.id; }));
  var today = ymd(new Date()), v = ver();
  if (!snapGet(today, v)) snapPut(today, buildBoot(today), v);
  cleanSessions();
}

/* 期限が切れたログインの行を消す */
function cleanSessions() {
  var rows = rowsOf('_sessions'), sh = sheet('_sessions'), now = Date.now();
  for (var i = rows.length - 1; i >= 0; i--) if (rows[i].hash && new Date(rows[i]['期限']).getTime() < now) sh.deleteRow(rows[i]._row);
  delete _tables['_sessions'];
}

/* ================= 書き込み ================= */

function setCheck(date, kind, id, val, me) {
  var d = normDate(date);
  if (!d || !id) return { ok: false, code: 'bad_request' };
  var rows = rowsOf('チェック');
  for (var i = 0; i < rows.length; i++) {
    if (normDate(rows[i]['日付']) === d && rows[i]['種類'] === kind && String(rows[i]['対象ID']) === String(id)) {
      setCells('チェック', rows[i]._row, { '済': val, '誰': me.who, '更新': new Date() });
      return { ok: true };
    }
  }
  appendObj('チェック', { '日付': d, '種類': kind, '対象ID': String(id), '済': val, '誰': me.who, '更新': new Date() });
  return { ok: true };
}

function addNote(n, me) {
  n = n || {};
  var body = String(n.text || '').slice(0, 1000).trim();
  if (!body || !n.id) return { ok: false, code: 'bad_request' };
  var o = { id: String(n.id), '作成': new Date(), from: me.who, to: whoOf(n.to), taskId: String(n.taskId || ''), task: String(n.task || ''), text: body, '確認': '', '確認した人': '' };
  if (n.ask === 'swap' && n.taskId) { o['依頼'] = 'swap'; o['依頼の日'] = normDate(n.askDate) || ymd(new Date()); o['依頼の答え'] = ''; }   /* 「代わってほしい」の頼み */
  appendObj('申し送り', o);
  if (o['依頼']) notify(o.to, me.who + 'から：担当を代わってほしい', (o.task ? '「' + o.task + '」' : '') + '\n' + body, 'notes');
  else notify(o.to, me.who + 'から申し送り', body, 'notes');
  return { ok: true };
}

/* 自分が書いた普通の申し送りの文を直す（担当替えの頼みは対象外）。相手への通知は出さない */
/* ニュースのピン留め（気になる印）。ニュースの画面は人1向けなので人1だけ。ピン留めは7日たっても過去へ回らない */
/* 相談・申し送り・お出かけのアーカイブ（消さずに「過去」へ。on=false で戻す）。申し送りは自分が書いた物だけ */
function archiveItem(kind, id, on, me) {
  var M = { decision: ['相談', ['問い']], note: ['申し送り', ['text']], outing: ['お出かけ', ['名前']] }[kind];
  if (!M || typeof id !== 'string' || !id || id.length > 80 || [true, false, 'true', 'false'].indexOf(on) < 0) return { ok: false, code: 'bad_request' };
  var r = findById(M[0], id, M[1]);
  if (!r) return { ok: false, code: 'not_found' };
  if (kind === 'note' && (whoOf(r.from) !== me.who || text(r['依頼']) === 'swap')) return { ok: false, code: 'not_allowed' };   /* 自分が書いた普通の申し送りだけ（担当替えの頼みは取り消しの仕組みがある） */
  setCells(M[0], r._row, { 'アーカイブ': (on === true || on === 'true') ? 'TRUE' : '' });
  return { ok: true };
}

function pinNews(id, pin, me) {
  if (!newsOwner(me)) return { ok: false, code: 'not_allowed' };
  if (!id || typeof id !== 'string' || id.length > 60) return { ok: false, code: 'bad_request' };
  var rows = rowsOf('ニュース');
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i];
    if (!text(r['見出し']) || idOf(r, ['見出し']) !== id) continue;
    setCells('ニュース', r._row, { 'ピン': (pin === true || pin === 'true') ? 'TRUE' : '' });
    newsExportSafe();   /* ピン留めはピックアップのファイルにも写す（30日より古くても残す印） */
    return { ok: true };
  }
  return { ok: false, code: 'not_found' };
}

function updateNote(id, text, me) {
  var body = String(text || '').slice(0, 1000).trim();
  if (!id || !body) return { ok: false, code: 'bad_request' };
  var rows = rowsOf('申し送り');
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i];
    if (String(r.id) !== String(id)) continue;
    if (whoOf(r.from) !== me.who) return { ok: false, code: 'not_yours' };
    if (r['依頼']) return { ok: false, code: 'bad_request' };
    setCells('申し送り', r._row, { text: body });
    return { ok: true };
  }
  return { ok: false, code: 'not_found' };
}

/* 今日だけ担当を変える。自分が引き受ける（who＝自分）か、元に戻す（who 空）だけ。相手に回す時は申し送りで頼む */
function swapDuty(date, id, take, me) { return setCheck(date, '担当替え', id, !!take, me); }

/* 引き受けてもらった担当替えを取り消す（今日か先の日）。いつもの担当の人（やっぱり自分でやる）だけ。
   引き受けた人は一方的に戻さず、「戻してもらえる？」と申し送りで頼み返す（片方で決めない）。
   その日の担当を済にした後は取り消さない。取り消しは申し送りとして相手に残し、通知もそこから出す */
function cancelSwap(date, id, me) {
  var d = normDate(date), today = ymd(new Date());
  if (!d || !id) return { ok: false, code: 'bad_request' };
  if (d < today) return { ok: false, code: 'past' };
  var duty = rowsOf('担当').filter(function (r) { return text(r['やること']) && idOf(r, DUTY_KEYS) === String(id); })[0];
  if (!duty) return { ok: false, code: 'not_found' };
  var orig = whoOf(duty['担当']), task = text(duty['やること']), taker = '', done = false;
  rowsOf('チェック').forEach(function (r) {
    if (normDate(r['日付']) !== d || String(r['対象ID']) !== String(id) || !truthy(r['済'])) return;
    if (r['種類'] === '担当替え') taker = whoOf(r['誰']);
    if (r['種類'] === '担当') done = true;
  });
  if (!taker || taker === orig) return { ok: false, code: 'not_found' };
  if (me.who !== orig) return { ok: false, code: 'not_yours' };
  if (done) return { ok: false, code: 'done' };
  setCheck(d, '担当替え', id, false, me);
  var dw = dayWord(d);
  addNote({ id: 'nc' + Utilities.getUuid().replace(/-/g, '').slice(0, 12), to: taker, taskId: String(id), task: task,
    text: dw + 'の「' + task + '」は自分でやることにしました。代わらなくて大丈夫です（アプリで取り消し）' }, me);
  return { ok: true };
}
/* 「今日」「明日 11/21（土）」「11/23（月）」 */
function dayWord(d) {
  var today = ymd(new Date()), x = parseYmd(d), t = parseYmd(today);
  if (d === today) return '今日';
  var md = (x.getMonth() + 1) + '/' + x.getDate() + '（' + DOWS[x.getDay()] + '）';
  return Math.round((x - t) / 864e5) === 1 ? '明日 ' + md : md;
}

/* 「代わってほしい」への答え。頼まれた人だけが答えられる。代わる時は、その日のその担当を自分に替える */
function answerSwap(noteId, ok, me) {
  var rows = rowsOf('申し送り');
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.id) !== String(noteId)) continue;
    if (text(r['依頼']) !== 'swap') return { ok: false, code: 'bad_request' };
    if (whoOf(r.to) !== me.who) return { ok: false, code: 'not_yours' };
    var day = normDate(r['依頼の日']) || ymd(new Date());
    if (day < ymd(new Date())) return { ok: false, code: 'past' };   /* 過ぎた日の頼みには答えない */
    if (ok) setCheck(day, '担当替え', text(r.taskId), true, me);
    setCells('申し送り', r._row, { '依頼の答え': ok ? 'ok' : 'ng', '確認': true, '確認した人': me.who });
    var dw = dayWord(day);
    /* 頼み返し（引き受けた人が「戻してもらえる？」）への答えなら、言葉を「自分でやります」に */
    var dRow = rowsOf('担当').filter(function (x) { return text(x['やること']) && idOf(x, DUTY_KEYS) === text(r.taskId); })[0];
    var back = ok && dRow && whoOf(dRow['担当']) === me.who;
    notify(whoOf(r.from), back ? me.who + 'が自分でやります（' + dw + '、担当が戻りました）' : ok ? me.who + 'が代わってくれます' + (day === ymd(new Date()) ? '' : '（' + dw + '）') : me.who + 'は' + dw + 'はむずかしいそうです', text(r.task) ? dw + '「' + text(r.task) + '」' : '', 'notes');
    return { ok: true };
  }
  return { ok: false, code: 'not_found' };
}

function ackNote(id, read, me) {
  var rows = rowsOf('申し送り');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(id)) { setCells('申し送り', rows[i]._row, { '確認': read, '確認した人': read ? me.who : '' }); return { ok: true }; }
  }
  return { ok: false, code: 'not_found' };
}

function addDiary(k, me) {
  k = k || {};
  var body = String(k.text || '').slice(0, 1000).trim();
  if (!body || !k.id) return { ok: false, code: 'bad_request' };
  appendObj('日記', { id: String(k.id), '日付': normDate(k.date) || ymd(new Date()), '時刻': String(k.time || ''), '誰': me.who, text: body, '対象': String(k.target || '今日の日記') });
  return { ok: true };
}

/* 献立：日付ごとに1つ。材料は「品名:量」を「 / 」でつなぐ（シートで手で書く形と同じ） */
function saveMenu(m) {
  var date = normDate(m.date), dish = String(m.dish || '').slice(0, 80).trim();
  if (!date || !dish) return { ok: false, code: 'bad_request' };
  var ings = (m.ingredients || []).slice(0, 40).map(function (x) {
    var n = String(x.name || '').replace(/[:：\/／\n]/g, ' ').slice(0, 40).trim(), q = String(x.qty || '').replace(/[:：\/／\n]/g, ' ').slice(0, 20).trim();
    return n ? n + (q ? ':' + q : '') : '';
  }).filter(String);
  var obj = { '日付': date, '料理': dish, 'ホットクック': !!m.hotcook, 'メモ': String(m.note || '').slice(0, 300).trim(), '材料': ings.join(' / '), '作り方': String(m.how || '').slice(0, 3000).trim(), '人数': String(m.servings || '').replace(/[^0-9０-９]/g, '').slice(0, 2) };
  var rows = rowsOf('献立'), mrv = function () { delete _tables['献立']; var x = rowsOf('献立').filter(function (r) { return normDate(r['日付']) === date; })[0]; return revOf(x); };
  for (var i = 0; i < rows.length; i++) if (normDate(rows[i]['日付']) === date) {
    if (staleOf(rows[i], m.rv)) return { ok: false, code: 'stale' };
    setCells('献立', rows[i]._row, obj); return { ok: true, rv: mrv() };
  }
  appendObj('献立', obj);
  return { ok: true, rv: mrv() };
}
function deleteMenu(date) {
  var d = normDate(date), rows = rowsOf('献立'), n = 0;
  if (!d) return { ok: false, code: 'bad_request' };
  for (var i = rows.length - 1; i >= 0; i--) if (normDate(rows[i]['日付']) === d) { sheet('献立').deleteRow(rows[i]._row); n++; }
  delete _tables['献立'];
  return n ? { ok: true } : { ok: false, code: 'not_found' };
}

/* 返信：話題・相談・日記・お出かけなどへの、ふたりのやりとり。対象は「種類:id」 */
function addReply(r, me) {
  var body = String(r.text || '').slice(0, 1000).trim(), target = String(r.target || '').slice(0, 80);
  if (!body || !r.id || !/^(topics|decide|diary|weekend|deadline|news|notes):\S{1,60}$/.test(target)) return { ok: false, code: 'bad_request' };
  var parent = /^[\w-]{1,40}$/.test(String(r.parent || '')) ? String(r.parent) : '';   /* コメントへの返信なら、そのコメントのid */
  appendObj('返信', { id: String(r.id), '対象': target, '誰': me.who, '日時': new Date(), '本文': body, '返信先': parent });
  var tg = targetLabel(target), isNote = target.indexOf('notes:') === 0;
  notify(otherOf(me.who), me.who + 'から' + (isNote ? '申し送りへの返信' : parent ? 'コメントへの返信' : tg.kind + 'にコメント'), (tg.label ? '「' + tg.label + '」\n' : '') + body, isNote ? 'notes' : tg.go);
  return { ok: true };
}

var DUTY_KEYS = ['時刻', 'やること'];
var SHOP_KEYS = ['週', '分類', '品名'];
var TOPIC_KEYS = ['見出し', 'URL'];

/* 話題：旅のしおりなどのリンク。https だけ受け付ける */
function saveTopic(t) {
  var title = String(t.title || '').slice(0, 100).trim(), url = String(t.url || '').trim();
  if (!title || !t.id || (url && !/^https:\/\/[^\s]+$/.test(url))) return { ok: false, code: 'bad_request' };
  var obj = { id: String(t.id), '見出し': title, 'URL': url, '説明': String(t.note || '').slice(0, 2000).trim() };   /* API 45 から2000字（やることのチェックを書けるように。44までは200字） */
  if (t.high != null) obj['優先'] = t.high ? '高' : '';
  if (t.show != null) obj['表示'] = !!t.show;   /* false でリンク集（アーカイブ）へ */
  var r = findById('話題', t.id, TOPIC_KEYS);
  if (staleOf(r, t.rv)) return { ok: false, code: 'stale' };
  if (r) setCells('話題', r._row, obj);
  else {
    obj['日付'] = ymd(new Date()); if (t.show == null) obj['表示'] = true; appendObj('話題', obj);
    var t2 = table('話題');
    if (t2.col['表示'] != null) t2.sh.getRange(t2.sh.getLastRow(), t2.col['表示'] + 1).insertCheckboxes().setValue(!!obj['表示']);
  }
  return { ok: true, rv: revAfter('話題', t.id, TOPIC_KEYS) };
}

/* やることのチェック（API 45、docs/talk.md）：相談のメモ・話題の説明の「- [ ] 名前」の1行だけを、シートの今の文の上で書き換える。
   ほかの列（問い・選択肢・答え）には触らない。行番号の行の名前が違えば（相手が直して行がずれた）、同じ名前の最初の行を探す。無ければ not_found。
   done は押した後の状態（トグルではなく、同じ物が2回届いても同じ結果） */
function toggleTodo(x) {
  var isDec = x.kind === 'decide', sheet = isDec ? '相談' : '話題', keys = isDec ? ['問い'] : TOPIC_KEYS, col = isDec ? 'メモ' : '説明';
  if (!x.id || (x.kind !== 'decide' && x.kind !== 'topics')) return { ok: false, code: 'bad_request' };
  /* 名前は空白（全角も）を除き、全角・半角をそろえて比べる（Muse などが書いた文の空白の違いで見つからない、を防ぐ）。
     同じ id の行が2つある時（作り直しなど）は、その名前がある行を使う */
  var norm = function (v) { v = String(v || ''); try { v = v.normalize('NFKC'); } catch (e) {} return v.replace(/[\s\u3000\u00a0]+/g, ''); };
  var re = /^\s*[-*]\s*\[( |x|X)\]\s*(.*)$/, label = norm(x.label);
  var rows = rowsOf(sheet).filter(function (r) { return idOf(r, keys) === String(x.id); });
  if (!rows.length) return { ok: false, code: 'not_found', why: 'row' };
  for (var k = 0; k < rows.length; k++) {
    var r = rows[k], lines = String(r[col] == null ? '' : r[col]).replace(/\r/g, '').split('\n');
    var hit = function (i) { var m = (lines[i] || '').match(re); return m && norm(m[2]) === label ? m : null; };
    var idx = hit(Number(x.line)) ? Number(x.line) : -1;
    for (var i = 0; idx < 0 && i < lines.length; i++) if (hit(i)) idx = i;
    if (idx < 0) continue;
    var want = x.done == null ? hit(idx)[1] === ' ' : !!x.done;
    lines[idx] = lines[idx].replace(/\[( |x|X)\]/, want ? '[x]' : '[ ]');
    var o = {}; o[col] = lines.join('\n'); setCells(sheet, r._row, o);
    return { ok: true, done: want };
  }
  return { ok: false, code: 'not_found', why: 'label' };
}

/* idで行を探す（idの列が空の行は、中身から決まるidで探す） */
function findById(name, id, keys) {
  var rows = rowsOf(name);
  for (var i = 0; i < rows.length; i++) if (idOf(rows[i], keys) === String(id)) return rows[i];
  return null;
}
function deleteById(name, id, keys) {
  var r = findById(name, id, keys);
  if (!r) return { ok: false, code: 'not_found' };
  sheet(name).deleteRow(r._row); delete _tables[name];
  return { ok: true };
}

/* 大項目と小項目：「親」に大項目の id がある行が小項目。1段だけ。
   小項目の時刻・担当・曜日が空なら大項目のものを使う（大項目の時刻を変えれば一緒に動く）。親が見つからない・親にも親がある時は普通の担当として扱う */
function linkDutyParents(rows) {
  var by = {}; rows.forEach(function (d) { by[d.id] = d; });
  rows.forEach(function (d) {
    var p = d.parent ? by[d.parent] : null;
    if (!p || p.parent || p === d) { d.parent = ''; return; }
    if (!d._who0) d.who = p.who;
    if (d.t == null && d.rel == null) { d.t = p.t; d.rel = p.rel; }
    if (!d._rule0 && !d.date) { d.rule = p.rule; d.date = p.date; }
    if (p.priv) d.priv = true;   /* 大項目を Muse に出さないなら小項目も */
  });
  rows.forEach(function (d) { if (d.parent && by[d.parent].parent) d.parent = ''; });
}
/* 大項目を消す時は、小項目も一緒に消す */
function deleteDuty(id) {
  var r = findById('担当', id, DUTY_KEYS);
  if (!r) return { ok: false, code: 'not_found' };
  var rows = rowsOf('担当').filter(function (x) { return text(x['親']) === String(id); }).map(function (x) { return x._row; });
  rows.concat([r._row]).sort(function (a, b) { return b - a; }).forEach(function (n) { sheet('担当').deleteRow(n); });
  delete _tables['担当'];
  return { ok: true };
}
/* 大項目と小項目をまとめて済にする・戻す（1回の書き込みで） */
function setDoneMany(date, ids, val, me) {
  ids = (ids || []).map(String).filter(String).slice(0, 30);
  if (!ids.length) return { ok: false, code: 'bad_request' };
  for (var i = 0; i < ids.length; i++) { var r = setCheck(date, '担当', ids[i], val, me); if (!r.ok) return r; }
  return { ok: true };
}

/* 担当を足す・直す。date があれば「その日だけ」、なければ rule（毎日・平日・土日・月水金など）でくり返す */
function saveDuty(d) {
  var task = String(d.task || '').slice(0, 100).trim();
  if (!task || !d.id) return { ok: false, code: 'bad_request' };
  var parent = String(d.parent || '').trim();
  if (parent) {
    /* 小項目：時刻・担当・曜日は空（大項目についていく）。大項目は1段だけ（小項目の下には付けない） */
    var p = findById('担当', parent, DUTY_KEYS);
    if (!p || text(p['親']) || parent === String(d.id)) return { ok: false, code: 'bad_parent' };
    var objC = { id: String(d.id), '時刻': '', 'やること': task, '担当': '', '曜日': '', '日付': '', '親': parent };
    if ('priv' in d) objC['Museに出さない'] = d.priv ? true : '';
    var rc = findById('担当', d.id, DUTY_KEYS);
    if (staleOf(rc, d.rv)) return { ok: false, code: 'stale' };
    if (rc) setCells('担当', rc._row, objC); else appendObj('担当', objC);
    return { ok: true, rv: revAfter('担当', d.id, DUTY_KEYS) };
  }
  var rel = d.rel == null || d.rel === '' ? null : Math.max(0, Math.min(600, Math.round(Number(d.rel) || 0)));
  var obj = { id: String(d.id), '時刻': rel != null ? '出発' + (rel ? '-' + rel : '') : (normTime(d.time) || ''), 'やること': task, '担当': whoOf(d.who), '曜日': d.date ? '' : (String(d.rule || '毎日').trim() || '毎日'), '日付': normDate(d.date) || '' };
  if ('parent' in d) obj['親'] = '';   /* 「親」は新しい画面が送った時だけ書き換える（古い画面で小項目を直しても、小項目のまま） */
  if ('priv' in d) obj['Museに出さない'] = d.priv ? true : '';
  var r = findById('担当', d.id, DUTY_KEYS);
  if (staleOf(r, d.rv)) return { ok: false, code: 'stale' };
  if (r) setCells('担当', r._row, obj); else appendObj('担当', obj);
  return { ok: true, rv: revAfter('担当', d.id, DUTY_KEYS) };
}

/* 買い物を足す・直す（週は、アプリに出ているリストの週） */
function saveShop(x) {
  var name = String(x.name || '').slice(0, 60).trim();
  if (!name || !x.id) return { ok: false, code: 'bad_request' };
  var r = findById('買い物', x.id, SHOP_KEYS);
  if (staleOf(r, x.rv)) return { ok: false, code: 'stale' };
  var obj = { id: String(x.id), '品名': name, '量': String(x.qty || '').slice(0, 30).trim(), '分類': String(x.cat || '').slice(0, 30).trim() || 'その他' };
  if ('once' in x) obj['一度だけ'] = x.once ? true : '';   /* 送った時だけ書く（古い画面で直しても印は消えない） */
  if (r) setCells('買い物', r._row, obj);
  else { obj['週'] = normDate(x.week) || ymd(new Date()); appendObj('買い物', obj); }
  return { ok: true, rv: revAfter('買い物', x.id, SHOP_KEYS) };
}

/* ふたりで決めること */
function saveDecision(x, me) {
  var q = String(x.q || '').slice(0, 200).trim();
  if (!q || !x.id) return { ok: false, code: 'bad_request' };
  var opts = (x.options || []).map(function (o) { return String(o).slice(0, 60).trim(); }).filter(String);
  var r0 = findById('相談', x.id, ['問い']);
  var isWrite = r0 ? text(r0['タイプ']) === '書く' : x.type === 'write';   /* 既存の行は行のタイプが正（あとから変えない）。 タイプは作る時に決める（あとから変えない）。古い画面・Museは type を送らない＝選ぶ */
  if (isWrite) opts = [];
  var obj = { id: String(x.id), '問い': q, '選択肢': opts.join('\n'), '期限': normDate(x.due), 'メモ': String(x.note || '').slice(0, 2000) };
  var files = x.files === undefined ? null : cleanAttach(x.files);   /* 古い画面は files を送らない＝触らない */
  var r = findById('相談', x.id, ['問い']);
  if (files && r) {
    /* 編集画面を開いた時の一覧（files0）にあって、今の一覧に無い物だけ「外した」。開いている間に相手が足した物は残す（ごみ箱へ入れない） */
    var keep = {}, was = {}; files.forEach(function (f) { keep[f.id] = 1; });
    var old = cleanAttach(r['添付']);
    if (Array.isArray(x.files0)) {
      x.files0.forEach(function (id) { was[String(id)] = 1; });
      old.forEach(function (f) { if (!keep[f.id] && !was[f.id] && files.length < ATTACH_MAX) { files.push(f); keep[f.id] = 1; } });
      var gone = old.filter(function (f) { return !keep[f.id]; }).map(function (f) { return f.id; });
      if (gone.length) trashAttach(gone);
    }
  }
  if (files) obj['添付'] = JSON.stringify(files);
  if (r) {
    /* 問いか選択肢が変わったら、2人の答えを消して相談中に戻す（違う問いへの答えで決まりにならないように） */
    var wasWrite = text(r['タイプ']) === '書く';
    if (wasWrite) { obj['選択肢'] = ''; }   /* 書いて答える相談の型は変えない */
    if (text(r['問い']) !== q || (!wasWrite && splitOptions(r['選択肢']).join('\n') !== opts.join('\n'))) { obj['人1の答え'] = ''; obj['人2の答え'] = ''; obj['人1のひとこと'] = ''; obj['人2のひとこと'] = ''; obj['状態'] = '相談中'; obj['決まったこと'] = ''; }
    if (!text(r['送った人']) && (x.sender === '人1' || x.sender === '人2')) obj['送った人'] = x.sender;   /* 送った人の記録が無い古い相談に、持ち主が1度だけ足す */
    setCells('相談', r._row, obj);
  } else {
    obj['状態'] = '相談中'; obj['作成'] = ymd(new Date()); if (me) obj['送った人'] = personCol(me); if (isWrite) obj['タイプ'] = '書く'; appendObj('相談', obj);
    if (me) notify(otherOf(me.who), me.who + 'から相談', q + (isWrite ? '\n（書いて答える）' : opts.length ? '\n' + opts.join('／') : ''), 'decide');
  }
  return { ok: true };
}
function personCol(me) { return people().list[0].name === me.who ? '人1' : '人2'; }
function answerDecision(id, answer, me, note) {
  var r = findById('相談', id, ['問い']);
  if (!r) return { ok: false, code: 'not_found' };
  if (text(r['状態']) === '決まった') return { ok: false, code: 'already_decided' };   // 変えたい時は「相談に戻す」から
  var isWrite = text(r['タイプ']) === '書く', col = personCol(me), o = {};
  var ans = String(answer || '').slice(0, isWrite ? 1000 : 60).trim();
  if (isWrite && /^(賛成|反対|話したい)$/.test(ans)) return { ok: false, code: 'bad_request' };   /* 古い画面が書く相談に選択肢を送っても、書いた文章を上書きしない */
  var prevAns = text(r[col + 'の答え']);
  o[col + 'の答え'] = ans;
  if (!isWrite) {
    /* 選ぶ：ひとこと（任意）。note を送らない古い画面では触らない。答えを外したらひとことも消す */
    if (!ans) o[col + 'のひとこと'] = '';
    else if (typeof note === 'string') o[col + 'のひとこと'] = note.slice(0, 200).trim();
  }
  setCells('相談', r._row, o);
  if (ans && ans !== prevAns) notify(otherOf(me.who), me.who + (isWrite ? 'が相談に書きました' : 'が相談に答えました'), '「' + text(r['問い']) + '」' + (isWrite ? '' : '→ ' + ans.slice(0, 60)), 'decide');   /* 書く相談は本文を通知に出さない。答えが変わった時だけ通知 */
  return { ok: true };
}
/* 決まったにするのは、相手（送った人ではない側）の答えがある時だけ。送った人は答えなくてよい（API 31）。
   送った人が答えていて食い違う時は決めない。送った人が分からない古い相談は、2人の答えがそろっている時だけ（片方の判断で決定扱いにしない） */
/* 決め方の列：口頭で決めた時だけ「口頭|日付|決めた人」。普通に決まった時と、決め直した時は空 */
function viaOf(v) { var a = String(v || '').split('|'); return a[0] === '口頭' ? { how: '口頭', date: normDate(a[1]), by: whoOf(a[2]) } : null; }
function decide(id, decided, reopen, verbal, me) {
  var r = findById('相談', id, ['問い']);
  if (!r) return { ok: false, code: 'not_found' };
  if (reopen) {
    var wasVia = viaOf(r['決め方']);
    setCells('相談', r._row, { '状態': '相談中', '決まったこと': '', '決め方': '' });
    if (wasVia && me) notify(otherOf(me.who), me.who + 'が口頭の決まりを相談に戻しました', '「' + text(r['問い']) + '」', 'decide');   /* 口頭で決めた物を戻した時だけ知らせる */
    return { ok: true };
  }
  if (verbal) {   /* API 33：口頭で合意した。相手の答えが無くても、決まったことを一言書けば決まりにできる（印を残し、相手に知らせる。決め直しで戻せる） */
    var vt = String(decided || '').replace(/\s+/g, ' ').slice(0, 200).trim();
    if (!vt) return { ok: false, code: 'bad_request' };
    if (text(r['状態']) === '決まった' || truthy(r['アーカイブ'])) return { ok: false, code: 'bad_request' };
    setCells('相談', r._row, { '状態': '決まった', '決まったこと': vt, '決め方': '口頭|' + ymd(new Date()) + '|' + me.who });
    var theirs = text(r[(personCol(me) === '人1' ? '人2' : '人1') + 'の答え']);   /* 相手が別の答えを出していたら、通知に添える（書く相談は本文を通知に出さない決まり） */
    var isW = text(r['タイプ']) === '書く';
    notify(otherOf(me.who), me.who + 'が口頭で決まったことにしました', '「' + text(r['問い']) + '」' + (isW ? '' : '→ ' + vt.slice(0, 60)) + (!isW && theirs && theirs !== vt ? '\n（あなたの答え：' + theirs.slice(0, 30) + '）' : '') + '\n違っていたら「相談に戻す」で戻せます', 'decide');
    return { ok: true };
  }
  var a1 = text(r['人1の答え']), a2 = text(r['人2の答え']), sender = text(r['送った人']);   /* '人1' | '人2' | '' */
  var other = sender === '人1' ? a2 : sender === '人2' ? a1 : '', mine = sender === '人1' ? a1 : sender === '人2' ? a2 : '';
  if (text(r['タイプ']) === '書く') {   /* 書いて答える：相手が書いた後、決まったこと（ひとこと）を書いて決まりにする */
    var dt = String(decided || '').replace(/\s+/g, ' ').slice(0, 200).trim();
    if (sender ? !other : (!a1 || !a2)) return { ok: false, code: 'not_agreed' };
    if (!dt) return { ok: false, code: 'bad_request' };
    setCells('相談', r._row, { '状態': '決まった', '決まったこと': dt, '決め方': '' });
    return { ok: true };
  }
  if (!sender) {
    if (!a1 || a1 !== a2 || a1 === '話したい') return { ok: false, code: 'not_agreed' };
    setCells('相談', r._row, { '状態': '決まった', '決まったこと': a1, '決め方': '' });
    return { ok: true };
  }
  if (!other || other === '話したい' || (mine && mine !== other)) return { ok: false, code: 'not_agreed' };
  setCells('相談', r._row, { '状態': '決まった', '決まったこと': other, '決め方': '' });
  return { ok: true };
}

function saveDeadline(x) {
  var what = String(x.what || '').slice(0, 120).trim();
  if (!what || !x.id) return { ok: false, code: 'bad_request' };
  var obj = { id: String(x.id), '内容': what, '期限': normDate(x.due), '担当': whoOf(x.who), 'URL': safeUrl(x.url), 'メモ': String(x.note || '').slice(0, 300) };
  var r = findById('期限', x.id, ['内容', '期限']);
  if (staleOf(r, x.rv)) return { ok: false, code: 'stale' };
  if (r) setCells('期限', r._row, obj); else { obj['済'] = false; appendObj('期限', obj); }
  return { ok: true, rv: revAfter('期限', x.id, ['内容', '期限']) };
}

function saveOuting(x) {
  var name = String(x.name || '').slice(0, 80).trim();
  if (!name || !x.id) return { ok: false, code: 'bad_request' };
  var obj = { id: String(x.id), '名前': name, '種類': String(x.kind || '').slice(0, 20), '日付': normDate(x.date), '場所': String(x.place || '').slice(0, 80), 'URL': safeUrl(x.url), 'メモ': String(x.note || '').slice(0, 300) };
  var r = findById('お出かけ', x.id, ['名前']);
  if (staleOf(r, x.rv)) return { ok: false, code: 'stale' };
  if (r) setCells('お出かけ', r._row, obj); else { obj['状態'] = '候補'; appendObj('お出かけ', obj); }
  return { ok: true, rv: revAfter('お出かけ', x.id, ['名前']) };
}
/* 行った（API 47、2026-12-29 持ち主「行ったボタンを付けて、行った所は過去のお出かけに」）：状態を「行った」に（行く日はそのまま）。went=false で候補（今日以降の行く日があれば決めた）に戻す */
function wentOuting(id, went) {
  var r = findById('お出かけ', id, ['名前']);
  if (!r) return { ok: false, code: 'not_found' };
  var o = {}, g = normDate(r['行く日']), today = ymd(new Date()), label = 'おでかけ：' + text(r['名前']);
  var dropPlan = function () { var plans = rowsOf('予定'); for (var i = plans.length - 1; i >= 0; i--) if (text(plans[i]['内容']) === label) sheet('予定').deleteRow(plans[i]._row); delete _tables['予定']; };
  if (went) { o['状態'] = '行った'; if (g && g > today && !settings()['カレンダーID']) dropPlan(); }   /* 決めた日より前に行った：その日の予定は消す */
  else if (g && g >= today) {
    o['状態'] = '決めた';
    if (!settings()['カレンダーID'] && !rowsOf('予定').some(function (p) { return text(p['内容']) === label; })) appendObj('予定', { '日付': g, '時刻': '', '内容': label, '誰': '家族' });
  } else { o['状態'] = '候補'; o['行く日'] = ''; }   /* 戻す時、過ぎた行く日は消す（残すと「日が過ぎた」で過去のまま）。過去の予定の行は記録として残す */
  setCells('お出かけ', r._row, o);
  return { ok: true };
}
function likeOuting(id, like, me) {
  var r = findById('お出かけ', id, ['名前']);
  if (!r) return { ok: false, code: 'not_found' };
  var o = {}; o[personCol(me)] = like; setCells('お出かけ', r._row, o);
  return { ok: true };
}
/* 行く日を決める（予定シートにも入れる。カレンダーを使っている時は予定シートには入れない） */
function planOuting(id, date, me) {
  var r = findById('お出かけ', id, ['名前']);
  if (!r) return { ok: false, code: 'not_found' };
  var d = normDate(date), label = 'おでかけ：' + text(r['名前']);
  if (d && !(truthy(r['人1']) && truthy(r['人2']))) return { ok: false, code: 'not_both' };   // 2人とも「行きたい」の時だけ決める
  setCells('お出かけ', r._row, { '状態': d ? '決めた' : '候補', '行く日': d });
  /* 前に入れた予定の行は消す（日を変えた時・やめた時に、予定が残ったり重なったりしないように） */
  var plans = rowsOf('予定');
  for (var i = plans.length - 1; i >= 0; i--) if (text(plans[i]['内容']) === label) sheet('予定').deleteRow(plans[i]._row);
  delete _tables['予定'];
  if (d && !settings()['カレンダーID']) appendObj('予定', { '日付': d, '時刻': '', '内容': label, '誰': '家族' });
  return { ok: true };
}

/* 使われ方：回数だけ（書いた文章は残さない）。日付×人×項目で足し込む */
function logUsage(counts, date, me, batch) {
  var d = normDate(date) || ymd(new Date());
  var keys = Object.keys(counts || {}).filter(function (k) { return /^[a-z]+:[A-Za-z0-9_\-]{1,40}$/.test(k) && Number(counts[k]) > 0; }).slice(0, 80);
  if (!keys.length) return { ok: true };
  var cache = CacheService.getScriptCache(), bk = batch ? 'u_' + String(batch).replace(/[^\w]/g, '').slice(0, 40) : '';
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (bk && cache.get(bk)) return { ok: true, dup: true };   // 同じ送信が2回届いても1回だけ数える（鍵の中で確かめる）
    _tables = {};
    var t = ensureCols('使われ方', SHEETS['使われ方']), at = {};
    t.rows.forEach(function (r) { if (normDate(r['日付']) === d && whoOf(r['誰']) === me.who) at[text(r['項目'])] = r; });
    var add = [];
    keys.forEach(function (k) {
      var n = Math.min(500, Math.floor(Number(counts[k])));
      if (at[k]) t.sh.getRange(at[k]._row, t.col['回数'] + 1).setValue(Number(at[k]['回数'] || 0) + n);
      else add.push({ '日付': d, '誰': me.who, '項目': k, '回数': n });
    });
    appendRows('使われ方', add);
    if (bk) cache.put(bk, '1', 21600);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* 献立の材料をまとめて買い物リストへ（1回で書く）。分類（どこで買うか）は品ごとに選んだもの。
 * その週にまだ買っていない同じ品名と、同じ送りの中の重なりは足さない */
function addShopMany(items) {
  var have = {}, skipped = [];
  var add = (items || []).slice(0, 40).map(function (x) {
    var name = String(x.name || '').slice(0, 60).trim();
    if (!name || !x.id) return null;
    var week = normDate(x.week) || ymd(new Date()), k = normName(name);
    if (!have[week]) have[week] = unboughtNames(week);
    if (have[week][k]) { skipped.push(name); return null; }
    have[week][k] = true;
    return { id: String(x.id), '週': week, '分類': String(x.cat || '').slice(0, 30).trim() || 'その他', '品名': name, '量': String(x.qty || '').slice(0, 30).trim() };
  }).filter(Boolean);
  appendRows('買い物', add);
  return { ok: true, added: add.map(function (a) { return a['品名']; }), skipped: skipped };
}
/* その週の買い物リストで、まだ買っていない品名（そろえた名前 → true） */
function unboughtNames(week) {
  var bought = {}, have = {};
  rowsOf('チェック').forEach(function (r) { if (r['種類'] === '買い物' && truthy(r['済']) && normDate(r['日付']) === week) bought[String(r['対象ID'])] = true; });
  rowsOf('買い物').forEach(function (r) { if (text(r['品名']) && normDate(r['週']) === week && !bought[idOf(r, SHOP_KEYS)]) have[normName(r['品名'])] = true; });
  return have;
}

/* 毎週金曜の夜（setupで予約）：1週間の使われ方を「ふりかえり」に1行まとめる */
function weeklyReview() {
  _tables = {};
  var now = new Date(), from = ymd(new Date(now.getTime() - 6 * 864e5)), to = ymd(now);
  var opens = {}, secs = {}, acts = {}, errs = 0;
  rowsOf('使われ方').forEach(function (r) {
    var d = normDate(r['日付']); if (!d || d < from || d > to) return;
    var k = text(r['項目']), n = Number(r['回数'] || 0), who = whoOf(r['誰']);
    if (k === 'open:app') opens[who] = (opens[who] || 0) + n;
    else if (k.indexOf('sec:') === 0) secs[k.slice(4)] = (secs[k.slice(4)] || 0) + n;
    else if (k.indexOf('act:') === 0) acts[k.slice(4)] = (acts[k.slice(4)] || 0) + n;
    else if (k.indexOf('err:') === 0) errs += n;
  });
  var top = function (o, n) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).slice(0, n).map(function (k) { return k + ' ' + o[k]; }).join('、'); };
  var titles = {}; screenRows().forEach(function (x) { titles[x.key] = x.title; });
  var unseen = SCREEN_ROWS.map(function (x) { return x[0]; }).filter(function (k) { return !secs[k]; }).map(function (k) { return titles[k] || k; }).join('、');
  var open = rowsOf('要望').filter(function (r) { return text(r['状態']) !== '対応済み' && text(r['内容']); }).length;
  var secNamed = {}; Object.keys(secs).forEach(function (k) { secNamed[titles[k] || k] = secs[k]; });
  appendObj('ふりかえり', { '週': from + '〜' + to, '作成': new Date(), '開いた回数': Object.keys(opens).map(function (w) { return w + ' ' + opens[w]; }).join('、') || '0',
    'よく見たセクション': top(secNamed, 5), '見られていないセクション': unseen, 'よく使った操作': top(acts, 6), '未対応の要望': open, 'エラー': errs, '気づき': 'バックアップ：' + (PropertiesService.getScriptProperties().getProperty('backupLast') || 'まだ') });
}

/* 毎週日曜の朝（setupで予約）：シートを丸ごとコピーしてバックアップ。古いものは BACKUP_KEEP を超えたら消す */
function backupNow() {
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty('backupFolder'), how = '';
  if (folderId) {
    try { if (Drive.Files.get(folderId, { fields: 'id,trashed' }).trashed) folderId = ''; }
    catch (e) { if (/not ?found|404/i.test(String(e && e.message))) folderId = ''; else throw e; }   // 見つからない時だけ作り直す
  }
  if (!folderId) {
    folderId = Drive.Files.create({ name: 'WAGAYA DB バックアップ', mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' }).id;
    props.setProperty('backupFolder', folderId);
  }
  var id = SpreadsheetApp.getActive().getId(), name = 'WAGAYA DB ' + ymd(new Date());
  try {
    Drive.Files.copy({ name: name, parents: [folderId] }, id, { fields: 'id' });
    how = 'コピー';
  } catch (e) {
    /* コピーできない権限の時は、Excel形式に書き出して置く（読み取りの権限で足りる） */
    var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=' + encodeURIComponent('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) { props.setProperty('backupLast', ymd(new Date()) + ' 失敗（' + res.getResponseCode() + '）'); throw e; }
    Drive.Files.create({ name: name + '.xlsx', parents: [folderId] }, res.getBlob().setName(name + '.xlsx'), { fields: 'id' });
    how = 'Excel形式';
  }
  var files = Drive.Files.list({ q: "'" + folderId + "' in parents and trashed = false", orderBy: 'createdTime desc', fields: 'files(id)', pageSize: 50 }).files || [];
  files.slice(BACKUP_KEEP).forEach(function (f) { try { Drive.Files.update({ trashed: true }, f.id); } catch (e) {} });
  props.setProperty('backupLast', ymd(new Date()) + ' 成功（' + how + '）');
  return how;
}

/* 旅行の期間：「2027-08-10〜2027-08-15」「8/10～8/15」「8/10から8/15」などを読む。年が無ければ今年（終わりが前なら翌年） */
/* 旅行の期間：「2027-08-10〜2027-08-15」「8/10～8/15」「12/28〜1/3」「2027-08-10 - 2027-08-15」。
   年がない時は今日から見て決める（終わりが今日より前にならない年。年をまたぐ期間もそろえる） */
function tripRange(v, today) {
  var str = String(v || '').trim();
  var full = str.match(/^(\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\s*[-–—]\s*(\d{4}[-\/]\d{1,2}[-\/]\d{1,2})$/);
  var parts = full ? [full[1], full[2]] : str.split(/\s*(?:〜|～|~|から|まで)\s*/).filter(String);
  if (parts.length < 2) return ['', ''];
  var a = normDate(parts[0]), b = normDate(parts[1]);
  if (!a || !b) return ['', ''];
  var ya = /^\d{4}/.test(parts[0].trim()), yb = /^\d{4}/.test(parts[1].trim());
  var setY = function (d, y) { return String(y) + d.slice(4); };
  today = today || ymd(new Date());
  if (!ya && !yb) {
    var y = Number(today.slice(0, 4));
    a = setY(a, y); b = setY(b, y);
    if (b < a) { if (b >= today) a = setY(a, y - 1); else b = setY(b, y + 1); }
    else if (b < today) { a = setY(a, y + 1); b = setY(b, y + 1); }
  } else if (ya && !yb) {
    b = setY(b, Number(a.slice(0, 4))); if (b < a) b = setY(b, Number(a.slice(0, 4)) + 1);
  } else if (!ya && yb) {
    a = setY(a, Number(b.slice(0, 4))); if (a > b) a = setY(a, Number(b.slice(0, 4)) - 1);
  }
  return [a, b];
}

/* 選択肢は1行に1つ（「、」や「12/29」の「/」では分けない）。前後に空白のある「 / 」も区切りとして読む */
function splitOptions(v) { return String(v || '').split(/\n| [\/／] /).map(function (x) { return x.trim(); }).filter(String); }
function splitList(v) { return String(v || '').split(/\s*[\/／、,\n]\s*/).map(function (x) { return x.trim(); }).filter(String); }

/* 要望・不具合のメモ（Claudeがあとで読んで直す） */
function addFeedback(f, me) {
  var body = String(f.text || '').slice(0, 2000).trim();
  if (!body) return { ok: false, code: 'bad_request' };
  appendObj('要望', { id: 'f' + Date.now().toString(36), '日時': new Date(), '誰': me.who, '内容': body, '画面': String(f.screen || '').slice(0, 300), '状態': '未対応', 'メモ': '' });
  return { ok: true };
}

/* ================= Muse（AIの手伝い）からの書き込み =================
 * 入口は doPost の action:'muse'。ログインの代わりに「鍵」で入る（鍵はメニュー「Muse用の鍵を作る」で人ごとに作り、
 * シートにはハッシュだけ残す。止める時は「_keys」の状態を「止める」に）。
 * できること：一覧を見る（list）と、足すこと（買い物・献立・担当・申し送り・日記・要望・話題・相談・期限・お出かけ）、
 * 自分の鍵で足したものを24時間以内に取り消すこと（undo）。日記は書くだけ（読めない）。写真・設定は読めない・書けない。
 * 書いたものは「Museの記録」に1行ずつ残す。 */

var MUSE_LOG = 'Museの記録';

function museCall(req) {
  var cache = CacheService.getScriptCache();
  var fk = 'mfail_' + Math.floor(Date.now() / 600000);
  if (Number(cache.get(fk) || 0) >= 30) return { ok: false, code: 'busy' };   // 違う鍵が続いたら10分止める
  var owner = keyOwner(String(req.key || ''));
  if (!owner) { cache.put(fk, String(Number(cache.get(fk) || 0) + 1), 900); return { ok: false, code: 'bad_key' }; }
  var rk = 'mrate_' + owner.hash.slice(0, 16) + '_' + Math.floor(Date.now() / 3600000);
  var n = Number(cache.get(rk) || 0) + 1; cache.put(rk, String(n), 3700);
  if (n > 200) return { ok: false, code: 'too_many', message: '1時間に200回までです' };
  var me = { who: owner.who, email: '' };
  var op = String(req.op || '');
  if (op === 'help') return { ok: true, me: me.who, ops: MUSE_HELP };
  if (op === 'list') return museList(me);
  if (op === 'guide') return museGuide();   /* API 42：Muse への指示（シートから） */
  if (op === 'check') return museCheck(me);   /* API 42：定期確認（読むだけ） */
  if (op === 'history') return museHistory(req, me, owner);
  var fn = MUSE_OPS[op];
  if (!fn) return { ok: false, code: 'unknown_op', ops: Object.keys(MUSE_HELP) };
  return withLock(function () {
    var r = fn(req, me) || { ok: true };
    if (r.ok) {
      appendRows(MUSE_LOG, (r.log || []).map(function (l) { return { '日時': new Date(), '誰': me.who, '操作': op, 'シート': l[0], 'id': l[1], '内容': String(l[2] || '').slice(0, 120) }; }));
      setCells('_keys', owner.row, { '最後に使った': new Date(), '回数': Number(owner.count || 0) + 1 });
      delete r.log;
    }
    return r;
  });
}

function keyOwner(key) {
  if (!/^wgk_[0-9a-f]{64}$/.test(key)) return null;
  var h = sha(key), rows = rowsOf('_keys');
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].hash !== h) continue;
    if (text(rows[i]['状態']) !== '使う') return null;
    var who = whoOf(rows[i]['誰']);
    return who === '家族' ? null : { who: who, hash: h, row: rows[i]._row, count: rows[i]['回数'] };
  }
  return null;
}

function museId(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function otherOf(who) { var ps = people().list; return ps[0].name === who ? ps[1].name : ps[0].name; }

/* ================= Muse が読める履歴（読むだけ・用途ごとの集計） =================
 * 全件や生の記録は出さない。出すのは用途ごとに決めた3種類だけ：
 *   menu        過去の献立（日付・料理名・材料名。量・作り方・メモ・写真は出さない）→ 献立の提案
 *   shopTrend   品ごとの「リストに入った週の数・買った回数・最後の週・何週ごとか」（週ごとの明細は出さない）→ 買い物の傾向
 *   dutyBalance 担当ごと・人ごとの「済」の回数（日付・時刻・誰が何時に、は出さない）→ 家事の偏り
 * 「Museに出さない」担当は数えない。日記・写真・申し送り・相談のコメント・メール・子どもの名前と誕生日は出さない。
 * 鍵ごとの「読める履歴」（_keys の列。menu,shopTrend,dutyBalance をカンマ区切り。空＝読めない）で許した種類だけ。
 * 読んだら「Museの記録」に種類と件数だけ残す。1日に30回まで。 */
var HISTORY_KINDS = ['menu', 'shopTrend', 'dutyBalance'];
/* 「Museに出さない」の列：空・FALSE・いいえ・0・no 以外は全部「出さない」（「はい」「x」「✓」と手で書いても漏れない） */
function privMark(v) { var t = String(v == null ? '' : v).trim(); return !!t && !/^(false|いいえ|0|no|off|出す)$/i.test(t); }
/* Museに出さない担当の id（大項目にあれば小項目も）。担当シート全体から */
function privDutyIds() {
  var rows = rowsOf('担当').filter(function (r) { return text(r['やること']); }), out = {}, par = {};
  rows.forEach(function (r) { var id = idOf(r, DUTY_KEYS); par[id] = text(r['親']); if (privMark(r['Museに出さない'])) out[id] = true; });
  Object.keys(par).forEach(function (id) { if (par[id] && out[par[id]]) out[id] = true; });
  return out;
}
function museHistory(req, me, owner) {
  var kind = String(req.kind || '');
  if (HISTORY_KINDS.indexOf(kind) < 0) return { ok: false, code: 'bad_kind', kinds: HISTORY_KINDS };
  var row = rowsOf('_keys').filter(function (r) { return r.hash === owner.hash; })[0];
  var allow = splitList(row && row['読める履歴']);
  if (allow.indexOf(kind) < 0) return { ok: false, code: 'not_allowed', message: 'この鍵では ' + kind + ' を読めません（持ち主が「_keys」の「読める履歴」で許可します）' };
  var cache = CacheService.getScriptCache(), dk = 'mhist_' + owner.hash.slice(0, 16) + '_' + ymd(new Date());
  var n = Number(cache.get(dk) || 0) + 1; cache.put(dk, String(n), 90000);
  if (n > 30) return { ok: false, code: 'too_many', message: '履歴は1日に30回までです' };
  var weeks = Math.max(1, Math.min(8, Math.round(Number(req.weeks) || (kind === 'dutyBalance' ? 4 : 8))));
  var t = parseYmd(ymd(new Date())), from = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - weeks * 7)), today = ymd(t);
  var out = { ok: true, kind: kind, from: from, to: today };
  if (kind === 'menu') {
    out.items = rowsOf('献立').filter(function (r) { var d = normDate(r['日付']); return d && d >= from && d < today && text(r['料理']); })
      .map(function (r) { return { date: normDate(r['日付']), dish: text(r['料理']), ingredients: parseIngredients(r['材料']).map(function (x) { return x[0]; }).filter(String) }; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  } else if (kind === 'shopTrend') {
    var bought = {};
    rowsOf('チェック').forEach(function (r) { if (r['種類'] === '買い物' && truthy(r['済'])) bought[String(r['対象ID']) + '|' + normDate(r['日付'])] = true; });
    var by = {};
    rowsOf('買い物').forEach(function (r) {
      var name = text(r['品名']), w = normDate(r['週']);
      if (!name || !w || w < from) return;
      var k = normName(name), e = by[k] || (by[k] = { name: name, cat: '', weeks: {}, bought: 0 });
      e.weeks[w] = 1; e.cat = text(r['分類']) || e.cat; e.name = name;
      if (bought[idOf(r, SHOP_KEYS) + '|' + w]) e.bought++;
    });
    out.items = Object.keys(by).map(function (k) {
      var e = by[k], ws = Object.keys(e.weeks).sort(), n = ws.length;
      var gap = n >= 2 ? Math.round((parseYmd(ws[n - 1]) - parseYmd(ws[0])) / 864e5 / 7 / (n - 1) * 10) / 10 : null;
      return { name: e.name, cat: e.cat, listedWeeks: n, bought: e.bought, lastWeek: ws[n - 1], everyWeeks: gap };
    }).sort(function (a, b) { return b.listedWeeks - a.listedWeeks; }).slice(0, 150);
    out.note = 'bought は「買った」が押された回数。押し忘れがあるので、listedWeeks（リストに入った週の数）と合わせて見る';
  } else {
    var duties = rowsOf('担当').filter(function (r) { return text(r['やること']); }).map(function (r) {
      return { id: idOf(r, DUTY_KEYS), task: text(r['やること']), who: whoOf(r['担当']), parent: text(r['親']) };
    });
    var byId = {}, pv = privDutyIds(); duties.forEach(function (d) { byId[d.id] = d; d.priv = !!pv[d.id]; });
    var cnt = {}, ps = people().list.map(function (p) { return p.name; });
    rowsOf('チェック').forEach(function (r) {
      if (r['種類'] !== '担当' || !truthy(r['済'])) return;
      var d = normDate(r['日付']), du = byId[String(r['対象ID'])];
      if (!d || d < from || d >= today || !du || du.priv || du.parent) return;   /* 小項目は大項目の済に含まれる */
      var w = whoOf(r['誰']), c = cnt[du.id] || (cnt[du.id] = { task: du.task, usual: du.who, done: {} });
      c.done[w] = (c.done[w] || 0) + 1;
    });
    out.items = Object.keys(cnt).map(function (k) { return cnt[k]; });
    var tot = {}; ps.forEach(function (p) { tot[p] = 0; });
    out.items.forEach(function (c) { Object.keys(c.done).forEach(function (w) { tot[w] = (tot[w] || 0) + c.done[w]; }); });
    out.totals = tot;
    out.note = '「済」を押した人で数える（押し忘れ・相手がまとめて押した日は実際とずれる）。Museに出さない担当は含まない';
  }
  /* 記録と鍵の「最後に使った」は、書き込みと重ならないようロックの中で */
  try { withLock(function () {
    appendObj(MUSE_LOG, { '日時': new Date(), '誰': me.who, '操作': 'history', 'シート': kind, 'id': '', '内容': weeks + '週・' + out.items.length + '件（読むだけ）' });
    setCells('_keys', owner.row, { '最後に使った': new Date(), '回数': Number(owner.count || 0) + 1 });
    return { ok: true };
  }); } catch (e) {}
  return out;
}

/* ================= 健康（人1だけ） =================
   歩数は、家族用とは別のスプレッドシート（設定「健康シートのID」）の「歩数」シートにある（A=日付 B=歩数 C=更新時刻。1日1行）。
   読むのは health の時だけ。人1のログインでなければ何も返さない（bootには旗だけ）。ID・歩数・URLはこのリポジトリに置かない */
var HEALTH_STEP_GOAL = 8000;   /* 厚労省「健康づくりのための身体活動・運動ガイド2023」の歩行 約8,000歩/日 */
var HEALTH_HIST_DAYS = 1830;   // 健康タブの長い図に返す日数（5年。歩数か散歩のある最初の日から）
var HEALTH_WALK_GOAL = 5;      /* 直近7日で、犬の散歩を5回 */
function healthOwner(me) { return !!me && me.who === people().list[0].name; }

function csvRows(t) {
  var rows = [], row = [], f = '', q = false;
  for (var i = 0; i < t.length; i++) {
    var c = t.charAt(i);
    if (q) { if (c === '"') { if (t.charAt(i + 1) === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

function healthDate(v) {
  var m = String(v || '').match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);   /* 月/日/年 */
  return m ? m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : '';
}

/* 別のスプレッドシートの「歩数」シートを読む（Googleのgviz。ドライブの読み取り権限でCSVが返る）。失敗したら null */
function healthSteps(id) {
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/gviz/tq?tqx=out:csv&headers=0&sheet=' + encodeURIComponent('歩数'),
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  var body = res.getContentText(), rows = csvRows(body);
  if (/^\s*</.test(body) || !rows.length || String(rows[0][0] || '').trim() !== '日付') return null;   /* ログイン画面・別のシートに落ちた時は「読めない」（見出し「日付」で確かめる） */
  var map = {};
  rows.forEach(function (r) {
    var d = healthDate(r[0]), raw = String(r[1] == null ? '' : r[1]).replace(/[,\s]/g, ''), n = Number(raw);
    var r10 = String(r[3] == null ? '' : r[3]).replace(/[,\s]/g, '');
    if (d && raw !== '' && /^\d+(\.\d+)?$/.test(raw) && n <= 200000) map[d] = { n: Math.round(n), at: String(r[2] || ''), n10: /^\d+(\.\d+)?$/.test(r10) ? Math.round(Number(r10)) : null };
  });
  return map;
}

function healthFor(req, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };   /* 人2・鍵なしには、設定の有無も含めて何も返さない */
  var id = text(settings()['健康シートのID']);
  if (!id) return { ok: false, code: 'not_configured' };
  var today = /^\d{4}-\d{2}-\d{2}$/.test(req.today || '') ? req.today : ymd(new Date());
  var t = parseYmd(today), dates = [];
  for (var i = 6; i >= 0; i--) dates.push(ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - i)));
  var steps;
  /* 歩数のシートは読むのに1〜3秒かかるので、90秒まとめて置く（今日の歩数が古いまま残りすぎないよう短め）（「更新」ボタンは fresh で読み直す）。鍵にIDを入れて、IDを変えたら別物にする */
  var hc = CacheService.getScriptCache(), hk = 'hsteps_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id)).slice(0, 16);
  if (!req.fresh) { try { var hit = hc.get(hk); if (hit) { steps = {}; JSON.parse(hit).forEach(function (x) { steps[x[0]] = { n: x[1], n10: x[2], at: x[3] || '' }; }); } } catch (e) { steps = null; } }
  if (!steps) {
    try { steps = healthSteps(id); } catch (e) { steps = null; }
    if (steps) { try {   /* 置くのは短い形（更新時刻は直近7日だけ）。大きすぎる時は置かない（毎回読むだけ） */
      var cut = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - HEALTH_HIST_DAYS)); var js = JSON.stringify(Object.keys(steps).filter(function (d) { return d >= cut; }).map(function (d) { var x = steps[d]; return dates.indexOf(d) >= 0 && x.at ? [d, x.n, x.n10, x.at] : [d, x.n, x.n10]; }));
      if (js.length < 95000) hc.put(hk, js, 90); } catch (e) {} }
  }
  if (!steps) return { ok: false, code: 'unavailable' };
  /* 犬の散歩：「担当」の中で名前に「散歩」を含むやることを、自分（人1）がチェックした日 */
  var walkIds = {};
  rowsOf('担当').forEach(function (r) { if (text(r['やること']).indexOf('散歩') >= 0) walkIds[idOf(r, DUTY_KEYS)] = true; });
  var walked = {};
  rowsOf('チェック').forEach(function (r) {
    var d = normDate(r['日付']);
    if (r['種類'] === '担当' && truthy(r['済']) && walkIds[String(r['対象ID'])] && r['誰'] === me.who && d) walked[d] = true;
  });
  /* 散歩の自動判定：10時までの歩数（歩数シートの「10時まで」）が設定の数以上の日。アプリでチェックした日と合わせて数える */
  var th = Number(settings()['散歩とみなす10時までの歩数']); if (!isFinite(th) || th < 0) th = 3000;
  var days = dates.map(function (d) {
    var n10 = steps[d] ? steps[d].n10 : null, auto = th > 0 && n10 != null && n10 >= th;
    return { date: d, steps: steps[d] ? steps[d].n : null, by10: n10, walk: !!walked[d] || auto, auto: auto && !walked[d] };
  });
  var latest = ''; dates.forEach(function (d) { if (steps[d] && steps[d].at) latest = steps[d].at; });
  /* 長い期間（v116）：今日から HEALTH_HIST_DAYS 日前まで、歩数か散歩のある最初の日から今日までを [日付, 歩数か null, 散歩 1/0] で返す（移動平均・月・年の図に使う）。散歩はアプリのチェックだけ */
  var hist = [], h0 = '';
  for (var j = HEALTH_HIST_DAYS - 1; j >= 0; j--) {
    var hd = ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() - j)), hs = steps[hd] ? steps[hd].n : null;
    if (!h0 && hs == null && !walked[hd]) continue;
    h0 = h0 || hd;
    hist.push([hd, hs == null ? null : hs, walked[hd] ? 1 : 0]);
  }
  return { ok: true, health: {
    days: days, stepGoal: HEALTH_STEP_GOAL, walkGoal: HEALTH_WALK_GOAL,
    stepDays: days.filter(function (x) { return x.steps != null && x.steps >= HEALTH_STEP_GOAL; }).length,
    walks: days.filter(function (x) { return x.walk; }).length, walkAuto: days.filter(function (x) { return x.auto; }).length, walkTh: th, updated: latest, hist: hist } };
}

/* ================= 調べもの（人1だけ） =================
   夜の調べものと、テーマに使えるニュースの「見出しと要点」。家族用とは別のスプレッドシート（設定「調べものシートのID」）の「調べもの」シートにある。
   1行目の見出しの名前で読む（日付／種類／テーマ／見出し／要点／アクション／リンク／出どころ。列の順は自由。日付と見出しが無ければ「読めない」）。
   読むのは research の時だけ。人1のログインでなければ何も返さない（boot には旗だけ）。ID・中身・URLはこのリポジトリに置かない。このアプリからは書かない */
var RESEARCH_MAX = 200;   // 返す件数（新しい順）
function researchItems(id) {
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/gviz/tq?tqx=out:csv&headers=0&sheet=' + encodeURIComponent('調べもの'),
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { err: 'http' };   /* 共有が外れた・IDが違う など */
  var body = res.getContentText(), rows = csvRows(body);
  if (/^\s*</.test(body) || !rows.length) return { err: 'http' };   /* ログイン画面などに落ちた時は「読めない」 */
  var head = rows[0].map(function (h) { return String(h || '').trim(); }), col = function (n) { return head.indexOf(n); };
  var cD = col('日付'), cT = col('見出し');
  if (cD < 0 || cT < 0) return { err: 'head' };   /* 1行目に「日付」「見出し」が無い（列の名前を変えた・別のシートに落ちた。同じ名前のタブが無い時、gviz は最初のタブを返す） */
  var cK = col('種類'), cTh = col('テーマ'), cB = col('要点'), cA = col('アクション'), cU = col('リンク'), cF = col('出どころ'), cX = col('詳細');   /* 詳細（API 44）：判断の材料の長い説明。列が無ければ空 */
  var cell = function (r, c, max) { return c < 0 ? '' : String(r[c] == null ? '' : r[c]).trim().slice(0, max); };
  var items = [], seen = {};
  for (var i = rows.length - 1; i >= 1; i--) {   /* 下の行（後から足した物）から見る。日付・種類・テーマ・見出しが同じ行は、下の行だけ残す（id が重なると、片方を開いた時に両方が既読になる） */
    var r = rows[i], title = cell(r, cT, 120); if (!title) continue;
    var d = healthDate(cell(r, cD, 20)), kind = cell(r, cK, 12), theme = cell(r, cTh, 24), key = [d, kind, theme, title].join('|');
    if (seen[key]) continue; seen[key] = true;
    items.push({ id: 'r' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8)).slice(0, 12),
      date: d, kind: kind, theme: theme, title: title, body: cell(r, cB, 600), act: cell(r, cA, 200), url: safeUrl(cell(r, cU, 500)), from: cell(r, cF, 40), detail: kind === '判断' && d >= ymd(new Date(Date.now() - 30 * 864e5)) ? cell(r, cX, 6000) : '', _i: i });   /* 詳細は判断の直近30日だけ（応答を大きくしない） */
  }
  /* 新しい日付が先。同じ日は下の行（後から足した物）が先。日付の読めない行は最後 */
  items.sort(function (a, b) { return a.date === b.date ? b._i - a._i : (a.date < b.date ? 1 : -1); });
  return { items: items.slice(0, RESEARCH_MAX).map(function (x) { delete x._i; return x; }) };
}

function researchFor(req, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };   /* 人2・鍵なしには、設定の有無も含めて何も返さない（シートへ取りに行きもしない） */
  var id = text(settings()['調べものシートのID']);
  if (!id) return { ok: false, code: 'not_configured' };
  /* 90秒まとめて置く（「更新」は fresh で読み直す）。鍵にIDを入れて、IDを変えたら別物にする。日本語が多いので bigPut（3万字ずつ）で置く。大きすぎる時は置かない（毎回読むだけ） */
  var items = null, rk = 'hres_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id)).slice(0, 16);
  if (!req.fresh) { try { var hit = bigGet(rk); if (hit) items = JSON.parse(hit); } catch (e) { items = null; } }
  if (!Array.isArray(items)) {
    var got; try { got = researchItems(id); } catch (e) { got = { err: 'http' }; }
    if (!got || !got.items) return { ok: false, code: 'unavailable', why: (got && got.err) || 'http' };   /* why は人1にだけ返る（ここまで来るのは人1だけ）。http＝読めない、head＝1行目の見出しが違う */
    items = got.items;
    bigPut(rk, JSON.stringify(items), 90);
  }
  return { ok: true, research: { items: items, answers: researchAnswers() } };
}

/* ---- 判断待ち（調べものの種類「判断」。人1だけ） ----
   返事（やる／やらない／保留＋一言）は、このシートの「判断の返事」に置き、アプリが作ったファイル「Futable_判断の返事」（CSV）に写す。
   ファイルは drive.file（アプリが作った物だけ触れる）で書き、設定「判断の返事の共有先」に閲覧者で共有する（夜の見直しは、そのアカウントのコネクターで読む）。
   調べもののシート（人1の個人のシート）には書かない。スコープは増やさない */
var ANSWER_KINDS = ['やる', 'やらない', '保留'];
var ANSWER_KEEP_DAYS = 60;   // ファイルに写すのは、この日数の返事だけ（シートには全部残す）
function researchAnswers() {
  var m = {};
  rowsOf('判断の返事').forEach(function (r) {
    var id = text(r.id); if (!id) return;
    m[id] = { a: text(r['返事']), note: text(r['一言']), at: text(r['返した日時']) };
  });
  return m;
}
function answerResearch(req, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };
  var id = text(req.id), a = text(req.answer);
  if (!/^r[\w-]{12}$/.test(id) || (a && ANSWER_KINDS.indexOf(a) < 0)) return { ok: false, code: 'bad_request' };
  var obj = { id: id, '日付': text(req.date).slice(0, 10), '種類': text(req.kind).slice(0, 12), 'テーマ': text(req.theme).slice(0, 24), '見出し': text(req.title).slice(0, 120),
    '返事': a, '一言': text(req.note).replace(/[\r\n]+/g, ' ').slice(0, 200), '返した日時': (function (n) { var h = Utilities.formatDate(n, TZ, 'H:mm'); return ymd(n) + ' ' + (h.length < 5 ? '0' + h : h); })(new Date()) };
  if (!obj['見出し']) return { ok: false, code: 'bad_request' };
  var hit = rowsOf('判断の返事').filter(function (r) { return text(r.id) === id; })[0];
  if (hit) setCells('判断の返事', hit._row, obj); else appendObj('判断の返事', obj);
  var made = '';
  if (a === 'やる' && /^準備：/.test(obj['見出し'])) made = lifeFromAnswer(id, obj['見出し'].replace(/^準備：\s*/, ''), text(req.from));
  var shared = true, why = '';
  try { shared = exportAnswers(); if (!shared) why = 'no_target'; } catch (e) { shared = false; why = 'drive'; console.warn('判断の返事を写せなかった: ' + (e && e.message)); }   /* ファイルに写せなくても、返事はシートに残す（次の返事の時に写し直す） */
  var res = { ok: true, answer: { a: obj['返事'], note: obj['一言'], at: obj['返した日時'] }, exported: shared };
  if (why) res.why = why;
  if (made) res.life = made;
  return res;
}
function csvCell(v) { var t = String(v == null ? '' : v); if (/^[=+\-@]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; }
function exportAnswers() {
  var cut = ymd(new Date(Date.now() - ANSWER_KEEP_DAYS * 864e5));
  var head = ['id', '返した日時', '日付', '種類', 'テーマ', '見出し', '返事', '一言'];   /* id＋返した日時で、新しい返事・直した返事を見分ける */
  var rows = rowsOf('判断の返事').filter(function (r) { return text(r['返した日時']).slice(0, 10) >= cut; })
    .sort(function (x, y) { return text(x['返した日時']) < text(y['返した日時']) ? 1 : -1; });
  var csv = '\ufeff' + [head.map(csvCell).join(',')].concat(rows.map(function (r) { return head.map(function (h) { return csvCell(text(r[h])); }).join(','); })).join('\r\n') + '\r\n';
  return shareCsv('answerFile', 'Futable_判断の返事.csv', 'Futable の判断待ちへの返事（人1だけ）。アプリが上書きする', csv);
}
/* アプリが作ったCSVのファイルを上書きし、設定「判断の返事の共有先」に閲覧者で1回だけ共有する（drive.file。スコープは増やさない） */
function shareCsv(prop, name, desc, csv) {
  var props = PropertiesService.getScriptProperties(), fid = props.getProperty(prop), sp = prop + 'Shared';
  if (fid) { try { if (Drive.Files.get(fid, { fields: 'id,trashed' }).trashed) fid = ''; } catch (e) { if (/not ?found|404/i.test(String(e && e.message))) fid = ''; else throw e; } }
  var blob = Utilities.newBlob(csv, 'text/csv', name);
  if (fid) Drive.Files.update({}, fid, blob);
  else { fid = Drive.Files.create({ name: name, mimeType: 'text/csv', description: desc }, blob, { fields: 'id' }).id; props.setProperty(prop, fid); props.deleteProperty(sp); }
  var to = text(settings()['判断の返事の共有先']).toLowerCase();
  if (!to) return false;
  if (props.getProperty(sp) !== sha(to + '|' + fid)) {
    Drive.Permissions.create({ type: 'user', role: 'reader', emailAddress: to }, fid, { sendNotificationEmail: false });
    props.setProperty(sp, sha(to + '|' + fid));
  }
  return true;
}

/* ---- 今年の目標と週の振り返り（人1だけ。v123／API 41） ----
   10年後から降ろした「今年の大目標1つ・小目標3つまで」と、週の3つの問い（週＝月〜日。キーはその週の月曜。日曜に答えてもその週）。妻（人2）には見せない（boot は旗 canGoals だけ、中身は goals を人1の鍵にだけ返す）。
   最初の中身は、setup の時に調べもののシートの「今年の目標」タブから写す（リポジトリには置かない） */
var GOAL_KINDS = ['大目標', '小目標'], GOAL_STATES = ['進行中', '済', '遅れ', ''];
function goalsFor(me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };
  var goals = rowsOf('今年の目標').filter(function (r) { return text(r['内容']); }).map(function (r) {
    return { id: idOf(r, ['種類', '内容']), kind: text(r['種類']) === '大目標' ? '大目標' : '小目標', what: text(r['内容']).slice(0, 200), due: text(r['期日']).slice(0, 20),
      state: GOAL_STATES.indexOf(text(r['状態'])) >= 0 ? text(r['状態']) : '', next: text(r['次の一手']).slice(0, 200), order: Number(r['並び']) || 0 };
  }).sort(function (a, b) { return (a.kind === '大目標' ? 0 : 1) - (b.kind === '大目標' ? 0 : 1) || a.order - b.order; });
  var checks = rowsOf('週の振り返り').map(function (r) {
    var w = r['週'] instanceof Date ? ymd(r['週']) : text(r['週']).slice(0, 10);
    return { week: w, fun: Number(r['楽しく働けたか']) || 0, push: text(r['追い詰めていないか']), rest: text(r['休めたか']), note: text(r['一言']).slice(0, 200) };
  }).filter(function (c) { return /^\d{4}-\d{2}-\d{2}$/.test(c.week); }).sort(function (a, b) { return a.week < b.week ? -1 : 1; }).slice(-26);
  var y0 = new Date().getFullYear();
  var wishes = sheet('やりたいこと') ? rowsOf('やりたいこと').filter(function (r) { return text(r['内容']) && Number(r['年']) >= y0; }).slice(0, 400).map(function (r) {
    var m = Number(r['月']) || 0;
    return { id: idOf(r, ['年', '月', '内容']), year: Number(r['年']), month: m >= 1 && m <= 12 ? m : 0, what: text(r['内容']).slice(0, 120), cat: WISH_CATS.indexOf(text(r['カテゴリ'])) >= 0 ? text(r['カテゴリ']) : '',
      memo: text(r['メモ']).slice(0, 300), done: truthy(r['済']), doneAt: r['済んだ日'] instanceof Date ? ymd(r['済んだ日']) : text(r['済んだ日']).slice(0, 10), order: Number(r['並び']) || 0 };
  }) : [];
  return { ok: true, goals: { items: goals, checks: checks, wishes: wishes } };
}
function saveGoal(x, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };
  var what = String(x.what || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!what || !/^[\w-]{1,40}$/.test(String(x.id || '')) || GOAL_KINDS.indexOf(x.kind) < 0 || GOAL_STATES.indexOf(String(x.state || '')) < 0) return { ok: false, code: 'bad_request' };
  var obj = { id: String(x.id), '種類': x.kind, '内容': what, '期日': String(x.due || '').slice(0, 20), '状態': String(x.state || ''), '次の一手': String(x.next || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
    '並び': Number(x.order) || 0, '更新': ymd(new Date()) };
  var r = findById('今年の目標', x.id, ['種類', '内容']);
  if (!r) {   /* 新しく足す時だけ数を見る：大目標1つ・小目標3つまで */
    var same = rowsOf('今年の目標').filter(function (g) { return text(g['内容']) && (text(g['種類']) === '大目標' ? '大目標' : '小目標') === x.kind; }).length;
    if (same >= (x.kind === '大目標' ? 1 : 3)) return { ok: false, code: 'too_many' };
  }
  if (r) setCells('今年の目標', r._row, obj); else appendObj('今年の目標', obj);
  return { ok: true };
}
/* 年間のやりたいこと（v151・API 48、2026-12-31 持ち主「年間プランナーを自分の機能として」）：年・月（1〜12）・内容・カテゴリ・メモ・済。1か月8件まで（新しく足す時と月を変えた時に数える）。
   シートが無ければ作る（setup を待たない）。人1だけ */
var WISH_CATS = ['家族', 'お出かけ', '自分', '仕事', '家', ''];
function saveWish(x, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };
  var what = String(x.what || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120), y = Number(x.year), m = Number(x.month);
  if (!what || !/^[\w-]{1,40}$/.test(String(x.id || '')) || !(y >= 2020 && y <= 2100) || !(m >= 1 && m <= 12 && Math.round(m) === m) || WISH_CATS.indexOf(String(x.cat || '')) < 0) return { ok: false, code: 'bad_request' };
  ensureSheet('やりたいこと');
  var r = findById('やりたいこと', x.id, ['年', '月', '内容']);
  if (!r || Number(r['年']) !== y || Number(r['月']) !== m) {
    var same = rowsOf('やりたいこと').filter(function (w) { return text(w['内容']) && Number(w['年']) === y && Number(w['月']) === m && (!r || w._row !== r._row); }).length;
    if (same >= 8) return { ok: false, code: 'too_many' };
  }
  var obj = { id: String(x.id), '年': y, '月': m, '内容': what, 'カテゴリ': String(x.cat || ''), 'メモ': String(x.memo || '').replace(/[\r\n]+/g, ' ').slice(0, 300), '並び': Number(x.order) || 0, '更新': ymd(new Date()) };
  if (r) setCells('やりたいこと', r._row, obj); else { obj['済'] = false; appendObj('やりたいこと', obj); }
  return { ok: true };
}
function saveCheck(x, me) {
  if (!healthOwner(me)) return { ok: false, code: 'not_allowed' };
  var week = String(x.week || ''), fun = Number(x.fun);
  var yn = function (v) { return v === 'はい' || v === 'いいえ' || v === '' ? v : null; };
  var wd = /^\d{4}-\d{2}-\d{2}$/.test(week) ? parseYmd(week) : null;
  if (!wd || wd.getDay() !== 1 || !(fun >= 0 && fun <= 5 && Math.round(fun) === fun) || yn(String(x.push || '')) === null || yn(String(x.rest || '')) === null) return { ok: false, code: 'bad_request' };
  var obj = { '週': week, '楽しく働けたか': fun || '', '追い詰めていないか': String(x.push || ''), '休めたか': String(x.rest || ''), '一言': String(x.note || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
    '日時': ymd(new Date()) };
  var hit = rowsOf('週の振り返り').filter(function (r) { return (r['週'] instanceof Date ? ymd(r['週']) : text(r['週']).slice(0, 10)) === week; })[0];
  if (hit) setCells('週の振り返り', hit._row, obj); else appendObj('週の振り返り', obj);
  return { ok: true };
}
function importGoalsOnce() {
  if (rowsOf('今年の目標').some(function (r) { return text(r['内容']); })) return 0;
  var id = text(settings()['調べものシートのID']); if (!id) return 0;
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/gviz/tq?tqx=out:csv&headers=0&sheet=' + encodeURIComponent('今年の目標'),
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return 0;
  var rows = csvRows(res.getContentText()); if (!rows.length) return 0;
  var head = rows[0].map(function (h) { return String(h || '').trim(); }), col = function (n) { return head.indexOf(n); };
  if (col('種類') < 0 || col('内容') < 0 || col('期日') < 0) return 0;   /* 別のタブに落ちた時は写さない */
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i], g = function (n, max) { var c = col(n); return c < 0 ? '' : String(r[c] == null ? '' : r[c]).trim().slice(0, max); };
    var what = g('内容', 200), kind = g('種類', 8); if (!what || GOAL_KINDS.indexOf(kind) < 0) continue;
    if (out.filter(function (o) { return o['種類'] === kind; }).length >= (kind === '大目標' ? 1 : 3)) continue;   /* 大目標1つ・小目標3つまで */
    var gid = 'gl' + sha(kind + what).slice(0, 10); if (out.some(function (o) { return o.id === gid; })) continue;
    var st = g('状態', 8);
    out.push({ id: gid, '種類': kind, '内容': what, '期日': g('期日', 20), '状態': GOAL_STATES.indexOf(st) >= 0 ? st : '', '次の一手': g('次の一手', 200), '並び': i, '更新': '' });
  }
  appendRows('今年の目標', out);
  console.log('今年の目標を取り込んだ: ' + out.length + '行');
  return out.length;
}

/* ---- ライフイベント（2人とも。v122／API 40） ----
   子どもの0〜18歳の行事・健診・入園入学（種類「イベント」）と、その準備（種類「準備」。親＝イベントのid）。年月は「YYYY-MM」。
   2人とも足す・直す・済にする・消すができる。夜の見直しが読めるよう、変えるたびに「Futable_ライフイベント.csv」に写す（共有先は判断の返事と同じ）。
   夜の見直しの案（判断待ちの「準備：」）に人1が「やる」と返すと、ここに準備として入る（出どころ「ライフイベント:親のid:YYYY-MM」）。 */
var LIFE_KINDS = ['イベント', '準備'];
function lifeRows() {
  return rowsOf('ライフイベント').filter(function (r) { return text(r['内容']); }).map(function (r) {
    return { id: idOf(r, ['種類', '年月', '内容']), kind: text(r['種類']) === '準備' ? '準備' : 'イベント', parent: text(r['親']), ym: lifeYm(r['年月']), what: text(r['内容']).slice(0, 200),
      from: text(r['いつから']).slice(0, 40), who: text(r['担当']) ? whoOf(r['担当']) : '', done: truthy(r['済']), cat: text(r['分類']).slice(0, 20), sure: text(r['確かさ']).slice(0, 80),
      src: safeUrl(r['出どころ']), note: text(r['メモ']).slice(0, 300), by: text(r['足した人']).slice(0, 20) };
  }).sort(function (a, b) { return a.ym < b.ym ? -1 : a.ym > b.ym ? 1 : 0; });
}
function lifeYm(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  var m = text(v).match(/^(\d{4})[-\/年](\d{1,2})/);
  return m ? m[1] + '-' + pad(Number(m[2])) : '';
}
function saveLife(x, me) {
  var what = String(x.what || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200), ym = lifeYm(x.ym), kind = LIFE_KINDS.indexOf(x.kind) >= 0 ? x.kind : 'イベント';
  if (!what || !ym || !/^[\w-]{1,40}$/.test(String(x.id || ''))) return { ok: false, code: 'bad_request' };
  var parent = kind === '準備' ? String(x.parent || '') : '';
  if (parent) {
    if (parent === String(x.id)) return { ok: false, code: 'bad_request' };
    var pr = findById('ライフイベント', parent, ['種類', '年月', '内容']);
    if (!pr) return { ok: false, code: 'not_found' };
    if (text(pr['種類']) === '準備') return { ok: false, code: 'bad_request' };   /* 親になれるのはイベントだけ */
  }
  var old0 = findById('ライフイベント', x.id, ['種類', '年月', '内容']);
  if (old0 && (text(old0['種類']) === '準備' ? '準備' : 'イベント') !== kind) return { ok: false, code: 'bad_request' };   /* 種類は変えない（子を持ったまま準備になるのを防ぐ） */
  var obj = { id: String(x.id), '種類': kind, '親': parent, '年月': ym, '内容': what, 'いつから': String(x.from || '').slice(0, 40), '担当': x.who ? whoOf(x.who) : '', 'メモ': String(x.note || '').slice(0, 300) };
  if (old0) setCells('ライフイベント', old0._row, obj); else { obj['済'] = false; obj['足した人'] = me.who; appendObj('ライフイベント', obj); }
  lifeExportSafe();
  return { ok: true };
}
function deleteLife(id) {
  var kids = rowsOf('ライフイベント').filter(function (r) { return text(r['親']) === String(id); });
  if (kids.length) return { ok: false, code: 'has_children' };   /* 準備が残っているイベントは消さない（先に準備を消す） */
  var r = deleteById('ライフイベント', id, ['種類', '年月', '内容']);
  lifeExportSafe();
  return r;
}
function lifeFromAnswer(rid, what, from) {
  var m = from.match(/^ライフイベント:([\w-]{1,40}):(\d{4}-\d{2})$/);
  if (!m || !what) return '';
  var nid = 'la' + rid.slice(1);
  if (findById('ライフイベント', nid, ['種類', '年月', '内容'])) return nid;   /* 同じ判断から2回は作らない */
  if (!findById('ライフイベント', m[1], ['種類', '年月', '内容'])) return '';
  appendObj('ライフイベント', { id: nid, '種類': '準備', '親': m[1], '年月': m[2], '内容': what.slice(0, 200), '担当': people().list[0].name, '済': false, '確かさ': '推測（AI案）', '足した人': '夜の見直し（人1が「やる」）' });
  lifeExportSafe();
  return nid;
}
/* ピックアップ（v131・API 43。2026-12-19 持ち主の決定）：Muse が足したニュースを「Futable_ピックアップ.csv」に写す（直近30日・新しい順。共有先は判断の返事と同じ）。
   夜の取り込みが読み、各テーマの問いに使えそうな物を、案に磨いて受け取り箱へ入れる（夜の側の手順は docs/research.md）。写せなくてもニュースは残す（次に足した時に写し直す） */
var NEWS_EXPORT_DAYS = 30;
function newsExportSafe() {
  try { return exportNews() ? { ok: true } : { ok: false, why: 'no_target' }; }
  catch (e) { console.warn('ピックアップを写せなかった: ' + (e && e.message)); return { ok: false, why: 'drive' }; }
}
function exportNews() {
  _tables['ニュース'] = null; delete _tables['ニュース'];
  var cut = ymd(new Date(Date.now() - NEWS_EXPORT_DAYS * 864e5)), names = Object.create(null);
  rowsOf('中期').forEach(function (r) { if (text(r['名前'])) names[idOf(r, ['名前'])] = text(r['名前']); });
  var head = ['id', '日付', '中期', '発信元', '見出し', 'なぜ今', '本文', 'URL', 'ピン'];
  var rows = rowsOf('ニュース').filter(function (r) { return text(r['見出し']); }).map(function (r) {
    var d = r['日付'] instanceof Date ? ymd(r['日付']) : text(r['日付']).slice(0, 10);
    var g = text(r['中期ID']).split(/[,、\s]+/).filter(String).map(function (k) { return names[k] || k; }).join('、');
    return [idOf(r, ['見出し']), d, g, text(r['発信元']), text(r['見出し']), text(r['なぜ今']), text(r['本文']), safeUrl(text(r['URL'])), truthy(r['ピン']) ? 'ピン' : ''];
  }).filter(function (x) { return x[1] >= cut || x[8]; }).sort(function (a, b) { return a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0; });
  var csv = '\ufeff' + [head.map(csvCell).join(',')].concat(rows.map(function (r) { return r.map(csvCell).join(','); })).join('\r\n') + '\r\n';
  return shareCsv('newsFile', 'Futable_ピックアップ.csv', 'Futable のピックアップニュース（人1だけが見る）。アプリが上書きする', csv);
}
function lifeExportSafe() { try { exportLife(); } catch (e) { console.warn('ライフイベントを写せなかった: ' + (e && e.message)); } }
function exportLife() {
  _tables['ライフイベント'] = null; delete _tables['ライフイベント'];
  var head = ['id', '種類', '親', '年月', '内容', 'いつから', '担当', '済', '分類', '確かさ', 'メモ', '足した人'];
  var rows = lifeRows().map(function (x) { return [x.id, x.kind, x.parent, x.ym, x.what, x.from, x.who, x.done ? '済' : '', x.cat, x.sure, x.note, x.by]; });
  var csv = '\ufeff' + [head.map(csvCell).join(',')].concat(rows.map(function (r) { return r.map(csvCell).join(','); })).join('\r\n') + '\r\n';
  return shareCsv('lifeFile', 'Futable_ライフイベント.csv', 'Futable のライフイベントと準備（2人で使う）。アプリが上書きする', csv);
}
/* 最初の取り込み（setup の時だけ）：シート「ライフイベント」が空で、調べもののシートに同じ名前のタブがあれば、そこから写す（中身はリポジトリに置かない） */
function importLifeOnce() {
  if (rowsOf('ライフイベント').some(function (r) { return text(r['内容']); })) return 0;
  var id = text(settings()['調べものシートのID']); if (!id) return 0;
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/gviz/tq?tqx=out:csv&headers=0&sheet=' + encodeURIComponent('ライフイベント'),
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return 0;
  var rows = csvRows(res.getContentText()); if (!rows.length) return 0;
  var head = rows[0].map(function (h) { return String(h || '').trim(); }), col = function (n) { return head.indexOf(n); };
  if (col('年月') < 0 || col('内容') < 0 || col('種類') < 0) return 0;   /* 別のタブに落ちた時は写さない */
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i], g = function (n, max) { var c = col(n); return c < 0 ? '' : String(r[c] == null ? '' : r[c]).trim().slice(0, max); };
    var what = g('内容', 200), ym = lifeYm(g('年月', 10)); if (!what || !ym) continue;
    out.push({ id: g('id', 40) || ('lf' + sha(ym + what).slice(0, 10)), '種類': g('種類', 8) === '準備' ? '準備' : 'イベント', '親': g('親', 40), '年月': ym, '内容': what, 'いつから': g('いつから', 40),
      '担当': g('担当', 20), '済': false, '分類': g('分類', 20), '確かさ': g('確かさ', 80), '出どころ': safeUrl(g('出どころ', 500)), 'メモ': g('メモ', 300), '足した人': '取り込み' });
  }
  appendRows('ライフイベント', out);
  console.log('ライフイベントを取り込んだ: ' + out.length + '行');
  return out.length;
}

/* 今の一覧（Museが重ならないように足したり、相談に使ったりする）。日記・写真・申し送りの他人宛ては出さない */
/* ニュースの画面は人1向け（「画面」シートの見る人）。足せる・中期の目標を見られるのも人1の鍵だけ */
function newsOwner(me) { return me.who === people().list[0].name; }
function newsKey(v) { return String(v || '').toLowerCase().replace(/[\s　]+/g, '').replace(/[。、.,!！?？「」『』"']+$/, ''); }
function urlKey(u) { return String(u || '').toLowerCase().replace(/#.*$/, '').replace(/[?&]utm_[^&]*/g, '').replace(/\/+$/, ''); }
function museList(me) {
  var today = ymd(new Date()), v = ver();
  var D = snapGet(today, v);
  if (!D) { D = buildBoot(today); snapPut(today, D, v); }
  var items = [];
  (D.shop.groups || []).forEach(function (g) { g.items.forEach(function (it) { items.push({ name: it[1], qty: it[2], cat: g.label, bought: !!D.checked[it[0]] }); }); });
  /* 「Museに出さない」担当（吸入・薬など健康に近いもの）と、それに付いた申し送りは出さない */
  var privIds = privDutyIds();   /* 過ぎた日だけの担当も含め、担当シート全体から */
  return { ok: true, today: today, me: me.who, partner: otherOf(me.who),
    shop: { week: D.shop.week, categories: (D.shop.groups || []).map(function (g) { return g.label; }), items: items },
    menu: (D.menu || []).map(function (m) { return { date: m.date, dish: m.dish, ingredients: m.ingredients.map(function (x) { return x[0] + (x[1] ? ' ' + x[1] : ''); }) }; }),
    duties: (D.dutiesAll || []).filter(function (d) { return !d.privAny && !d.priv; }).map(function (d) { return { task: d.task, time: d.t == null ? '' : Math.floor(d.t / 60) + ':' + pad(d.t % 60), who: d.who, repeat: d.date ? '' : d.rule, date: d.date || '' }; }),
    plans: (function () { var t0 = parseYmd(today), lim = ymd(new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + MUSE_PLAN_DAYS - 1)); return (D.plans || []).filter(function (p) { return p.date >= today && p.date <= lim; }); })(),   /* 画面は4週間になったが、Muse に渡すのは今までどおり2週間 */
    deadlines: (D.deadlines || []).filter(function (x) { return !x.done; }).map(function (x) { return { what: x.what, due: x.due, who: x.who }; }),
    decisions: (D.decisions || []).filter(function (x) { return x.state !== '決まった' && !x.arch; }).map(function (x) { return { q: x.q, options: x.options, due: x.due }; }),
    outings: (D.outings || []).map(function (x) { return { name: x.name, date: x.date, place: x.place, state: x.state, go: x.go }; }),
    goals: newsOwner(me) ? (D.goals || []).map(function (g) { return { id: g.id, name: String(g.label).slice(0, 40), next: String(g.next).slice(0, 80) }; }) : [],   /* ニュースを足す時の「中期ID」。ニュースの画面は人1向けなので、人1の鍵だけ */
    news: newsOwner(me) ? rowsOf('ニュース').filter(function (r) { return text(r['見出し']); }).slice(-15).reverse().map(function (r) { var d = r['日付']; return { title: text(r['見出し']), date: d instanceof Date ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : text(d), from: text(r['発信元']), goals: text(r['中期ID']).split(/[,、\s]+/).filter(String) }; }) : [],   /* 足す前に、同じ話がないか見る（7日より前の分も含めて、シートの新しい順） */   /* 足す前に、同じ話がないか見る */
    stock: (D.stock || []).map(function (x) { return { name: x.name, state: x.state, at: x.at, cat: x.cat }; }),   /* 家にあるか（API 42） */
    chores: (D.chores || []).map(function (x) { return { task: x.task, every: x.everyLabel, last: x.last, next: x.next, who: x.who }; }),
    notesForMe: (D.notes || []).filter(function (x) { return x.to === me.who && !x.read && !privIds[x.taskId]; }).map(function (x) { return { from: x.from, text: x.text }; })
  };
}

/* 今アプリに出ている買い物リストの週と、まだ買っていない品名 */
function shopNow() {
  var t = parseYmd(ymd(new Date()));
  var shop = shopFor(new Date(t.getFullYear(), t.getMonth(), t.getDate() - t.getDay()));
  var bought = {};
  rowsOf('チェック').forEach(function (r) { if (r['種類'] === '買い物' && truthy(r['済']) && normDate(r['日付']) === shop.week) bought[String(r['対象ID'])] = true; });
  var have = {};
  shop.groups.forEach(function (g) { g.items.forEach(function (it) { if (!bought[it[0]]) have[normName(it[1])] = true; }); });
  return { week: shop.week, firstCat: shop.groups[0] ? shop.groups[0].label : 'その他', have: have };
}
function addToShop(list, cat) {
  var s = shopNow(), add = [], log = [], skipped = [];
  (list || []).slice(0, 40).forEach(function (x) {
    var name = String(x.name || '').slice(0, 60).trim();
    if (!name) return;
    if (s.have[normName(name)]) { skipped.push(name); return; }
    s.have[normName(name)] = true;
    var id = museId('s');
    add.push({ id: id, '週': s.week, '分類': String(x.cat || cat || '').slice(0, 30).trim() || s.firstCat, '品名': name, '量': String(x.qty || '').slice(0, 30).trim() });
    log.push(['買い物', id, name]);
  });
  appendRows('買い物', add);
  return { added: add.map(function (a) { return a['品名']; }), skipped: skipped, log: log };
}

/* TimeTree→Google カレンダーの転記（Muse がする）の「最後に動いた時刻」。Muse が実行のたびに報告し、時刻は GAS が決める（Muse の申告は件数と元だけ）。
 * 画面は、この時刻が12時間より古いと「転記が止まっているかも」と小さく知らせる（動いている証拠が無いまま気づけないのを防ぐ） */
function calSyncInfo(s) {
  var at = s['転記の最終実行'];
  if (!at) return null;
  if (!/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/.test(at)) return { at: String(at).slice(0, 20), ms: 1, n: 0, src: '' };   /* 手で直して型が変わった等：読めない時は「ずっと前」にして知らせを出す（黙って消さない） */
  var m = at.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{1,2}):(\d{2})$/);
  return { at: at, ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]), n: Number(s['転記の件数']) || 0, src: String(s['転記の元'] || '').slice(0, 20) };
}
function setSetting(key, val, note) {
  var rs = rowsOf('設定').filter(function (x) { return text(x['項目']) === key; });
  if (rs.length) rs.forEach(function (r) { setCells('設定', r._row, { '値': val }); }); else appendObj('設定', { '項目': key, '値': val, '説明': note || '' });
}

var MUSE_HELP = {
  'sync.report': 'source?(転記の元。例 TimeTree・20字まで), count?(今回足した・直した予定の数。0〜9999) 転記を終えるたびに1回。時刻は GAS が決める。アプリは12時間以上報告が無いと「転記が止まっているかも」と知らせる。失敗した時は報告しない（報告しないことで気づく）',
  guide: '最初に読む。Muse が守る決まり（always）と定期確認の手順（check）。持ち主がシートで直すので、毎回読み直す',
  check: '定期確認（読むだけ）：家にあるかの「ない」「そろそろ」・目安が7日以内のたまの家事・7日以内の期限。failed に入った種類は読めなかった物（0件ではない）',
  list: '今の一覧を見る（買い物・献立・担当・予定・期限・相談・お出かけ・家にあるか・たまの家事・自分宛ての申し送り）',
  'stock.set': 'name, state(ない・そろそろ・ある), cat? 家にあるかを記録する（無い品名は新しく作る）。「ない」にすると、まだ買っていない同じ品名が無ければ買い物リストに足す。数は数えない',
  history: 'kind（menu＝過去の献立 / shopTrend＝品ごとの買い方 / dutyBalance＝担当ごと・人ごとの済の回数）, weeks?(1〜8。既定 menu・shopTrend 8、dutyBalance 4) 読むだけ。鍵ごとに読める種類が決まっている',
  'shop.add': 'items:[{name, qty?, cat?}] 買い物リストに足す（まだ買っていない同じ品名は足さない）',
  'menu.check': 'from?(yyyy-mm-dd。省くと今日), days?(1〜14。省くと7) 読むだけ。その期間の献立を点検する（子どもの食塩の目安・1回の鍋で足りる量・魚が入っているか）。警告は目安で、決めるのは2人。menu.add の返事の warnings・weekWarnings も同じ点検',
  'menu.add': 'servings?(何人分), date?(yyyy-mm-dd。省くと今日から7日で献立が空いている最初の日), dish, ingredients:[{name, qty?}], how?, note?, url?(https), hotcook?(true/false), toShop?(true＝材料のうちリストに無い物を買い物に足す), replace?(true＝その日の献立を置きかえる)',
  'duty.add': 'task, time?(H:mm), who?(呼び名・家族。省くと自分), date?(その日だけ) か repeat?(毎日・平日・土日・月水金 など。省くと毎日)',
  'note.add': 'text, to?(省くと相手) 相手への申し送り',
  'diary.add': 'text(1000字まで。超えた分は切れて cut:true が返る) 今日の日記（気づき）に、自分の名前で1件足す。書くだけ（日記は list にも履歴にも出ない。読めない）。本人が話した言葉をそのまま入れる。日付と時刻は日本時間。1日30件まで',
  'feedback.add': 'text, screen? アプリの要望・不具合（「ここ直しといて」）',
  'topic.add': 'title, url?(https), note? いま話している資料へのリンク',
  'news.add': 'title, goals?(中期の id をカンマ区切り。list の goals から。省くと全体向け), why?(なぜ今・80字まで), body?(本文・300字まで), from?(発信元), url?(https), date?(yyyy-mm-dd。省くと今日) ニュース画面に出る記事。同じ見出し・同じURLは足さない（skipped:true）',
  'decision.add': 'q, options?:[..], due?, note?, type?("write"=書いて答える) ふたりで決めることに出す（答えと決定はアプリで2人がする）',
  'deadline.add': 'what, due?, who?, url?, note? 期限があるもの',
  'outing.add': 'name, kind?, date?, place?, url?, note? お出かけの候補',
  undo: 'id（足した時に返ったid）自分の鍵で足したものを24時間以内なら取り消す'
};

/* ================= 献立の自動チェック（目安。決めつけない） =================
 * Muse が献立を足した時（menu.add の返事の warnings）と、いつでも（menu.check）に使う。読むだけで、何も書き換えない。
 * 係数は食品成分表で確かめた値ではない概算で、誤差が大きい。「多そう・足りなさそう」の目安にだけ使い、直すのは Muse と持ち主。
 * 食塩の目標：幼児（1〜2歳）の低い方で1日2.5g未満（日本人の食事摂取基準2025年版）。1食あたり約0.8g。 */
var MENU_SALT_PER_SERVING = 1.0;   // 1人分（大人サイズ）の食塩の概算がこれを超えたら知らせる。子どもは量が少ない分を見込んだ値
var MENU_MEAL_G = 185;             // 1人1食の量の目安（推測）。人数をかけて使う
var MENU_SALT_SPOON = [            // [名前, 大さじ1あたりの食塩g]（小さじは1/3）
  [/しょうゆ|醤油/, 2.7], [/^塩$|^食塩$/, 15], [/コンソメ|ブイヨン/, 3.9], [/味噌|みそ/, 2.2], [/鶏がら|中華(だし|スープ)/, 3.0]
];
var MENU_SALT_GRAM = [             // [名前, 1gあたりの食塩g, 1つあたりのg（「8本」など）]
  [/ベーコン/, 0.02, 20], [/ウインナー|ソーセージ/, 0.019, 18], [/ハム/, 0.025, 15]
];
var MENU_SALTY_NAMES = /ルウ|めんつゆ|ポン酢|ケチャップ|ソース|ちくわ|かまぼこ|チーズ|漬/;
var MENU_FISH = /魚|鮭|サケ|サーモン|サバ|鯖|ブリ|鰤|タラ|鱈|アジ|鯵|イワシ|鰯|サンマ|秋刀魚|カレイ|ホッケ|サワラ|マグロ|まぐろ|カツオ|かつお|しらす|シラス|ツナ|エビ|えび|海老|イカ|タコ|ホタテ|あさり|アサリ|カニ|鯛|ししゃも/;

function menuIsHc(r) { var v = r['ホットクック']; return v === true || String(v).toUpperCase() === 'TRUE'; }
function menuParseIngs(s) {
  return String(s || '').split(' / ').map(function (x) { var i = x.indexOf(':'); return i < 0 ? { name: x.trim(), qty: '' } : { name: x.slice(0, i).trim(), qty: x.slice(i + 1).trim() }; }).filter(function (x) { return x.name; });
}
/* 大さじ・小さじを大さじ換算で足す。「1と1 2」＝1と1/2、「1 2」＝1/2（書き込みで / は空白になる） */
function menuSpoons(qty) {
  var re = /(大さじ|小さじ)\s*(\d+(?:\.\d+)?)(?:\s*と\s*(\d)[\s\/]+(\d)(?![\dgkmL])|[\s\/]+(\d)(?![\dgkmL]))?/g, m, t = 0;   /* 「1/2」「1 2」＝1/2、「1と1/2」。分母は1けただけ（「大さじ1 50g」を分数に読まない） */
  while ((m = re.exec(qty))) {
    var v = Number(m[2]);
    if (m[3] && Number(m[4])) v += Number(m[3]) / Number(m[4]);
    else if (m[5] && Number(m[5]) > v) v = v / Number(m[5]);
    t += v * (m[1] === '大さじ' ? 1 : 1 / 3);
  }
  return t;
}
function menuGrams(qty) {
  var re = /(\d+(?:\.\d+)?)\s*(kg|g|ml|mL|L)/g, m, t = 0;
  while ((m = re.exec(qty))) { var v = Number(m[1]), u = m[2]; t += u === 'kg' || u === 'L' ? v * 1000 : v; }
  return t;
}
function menuSalt(ings) {
  var t = 0;
  ings.forEach(function (x) {
    var k = /無塩/.test(x.name) ? 0 : /減塩|塩分カット|低塩/.test(x.name) ? 0.5 : 1;   /* 減塩は半分、無塩は0（目安） */
    MENU_SALT_SPOON.some(function (p) { if (!p[0].test(x.name)) return false; t += menuSpoons(x.qty) * p[1] * k; return true; });
    MENU_SALT_GRAM.some(function (p) {
      if (!p[0].test(x.name)) return false;
      var g = menuGrams(x.qty), n = x.qty.match(/(\d+)\s*(本|枚|切れ|個)/);
      t += (g || (n ? Number(n[1]) * p[2] : 0)) * p[1] * k; return true;
    });
  });
  return t;
}
function menuPotGrams(ings) {
  var t = 0;
  ings.forEach(function (x) { if (!/冷凍|ごはん|ご飯|米/.test(x.name)) t += menuGrams(x.qty); });
  return t;
}
/* その料理を何食ぶん作る必要があるか：その日の夕食＋「翌朝」＋あとで「○○の温め直し」になる日の数 */
function menuMeals(r, all) {
  var d = normDate(r['日付']), dish = text(r['料理']), n = 1;
  if (/翌朝/.test(dish + text(r['メモ']) + text(r['作り方']))) n++;
  all.forEach(function (o) {
    var od = normDate(o['日付']), m = text(o['料理']).match(/^(?:冷凍)?(.+?)の温め直し/);
    if (!m || od <= d) return;
    var best = null;
    all.forEach(function (c) { var cd = normDate(c['日付']); if (cd < od && menuIsHc(c) && text(c['料理']).indexOf(m[1]) >= 0 && (!best || cd > normDate(best['日付']))) best = c; });
    if (best && normDate(best['日付']) === d) n++;
  });
  return n;
}
function menuRowWarnings(r, all) {
  var w = [], ings = menuParseIngs(r['材料']), sv = Number(r['人数']) || 4, hc = menuIsHc(r);
  var salt = menuSalt(ings), per = salt / sv;
  if (Math.round(per * 10) / 10 > MENU_SALT_PER_SERVING) w.push('食塩の概算が約' + salt.toFixed(1) + 'g（' + sv + '人分で1人あたり約' + per.toFixed(1) + 'g）。子ども1食の目安（約0.8g）を超えるかもしれません。しょうゆ・コンソメ・ベーコンなどをレシピの半分にして、子どもの分を先に取り分け、大人は食べる時に足してください（概算・誤差大）');
  var salty = ings.filter(function (x) { return MENU_SALTY_NAMES.test(x.name); }).map(function (x) { return x.name; });
  if (salty.length) w.push('塩分が多い食材：' + salty.join('、') + '。箱の「食塩相当量」を確かめ、子どもの分は量を減らしてください');
  if (hc) {
    var have = menuPotGrams(ings), meals = menuMeals(r, all), need = meals * sv * MENU_MEAL_G;
    if (meals >= 2 && have >= 300 && need > have)   /* 翌朝・温め直しに回す時だけ見る（1食の日は材料の重さと食べる量が比べにくい） */ w.push(meals + '食分（約' + need + 'g必要の目安）に対して、材料の合計が約' + Math.round(have) + 'gで、足りないかもしれません（食べる量は推測の目安）。冷凍や翌朝に回す分を減らすか、材料を増やしてください');
  }
  return w;
}
function menuReview(from, days) {
  delete _tables['献立'];
  var all = rowsOf('献立').filter(function (r) { return normDate(r['日付']) && text(r['料理']); });
  var f = parseYmd(from), e = new Date(f.getFullYear(), f.getMonth(), f.getDate() + days - 1), to = ymd(e);
  var win = all.filter(function (r) { var d = normDate(r['日付']); return d >= from && d <= to; }).sort(function (a, b) { return normDate(a['日付']) < normDate(b['日付']) ? -1 : 1; });
  var items = [];
  win.forEach(function (r) { var w = menuRowWarnings(r, all); if (w.length) items.push({ date: normDate(r['日付']), dish: text(r['料理']), warnings: w }); });
  var weekWarnings = [];
  if (days >= 5 && win.length >= 5 && !win.some(function (r) { return MENU_FISH.test(text(r['料理']) + ' ' + text(r['材料'])); })) weekWarnings.push(from + '〜' + to + 'の' + win.length + '日分に、魚が見つかりませんでした（入っていないかもしれません）。どこかで1〜2回入れるか、持ち主に聞いてください（これは提案で、公的な基準ではありません）');
  return { from: from, to: to, days: days, count: win.length, items: items, weekWarnings: weekWarnings, note: '目安です。食塩と量は概算で誤差が大きい。決めるのは2人' };
}

var MUSE_OPS = {
  'menu.check': function (q) {
    var today0 = ymd(new Date()), from = normDate(q.from) || today0, days = Math.max(1, Math.min(14, Math.round(Number(q.days)) || 7));
    if (from < today0) from = today0;   /* 過去の献立は返さない（過去の読み取りは history の許可を通す） */
    var r = menuReview(from, days); r.ok = true; return r;
  },
  'sync.report': function (q) {
    var src = typeof q.source === 'string' ? q.source.replace(/\s+/g, ' ').slice(0, 20).trim() : '';
    var n = Math.max(0, Math.min(9999, Math.round(Number(q.count) || 0)));
    var at = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd H:mm');
    setSetting('転記の最終実行', at, 'Muse が転記を終えた時刻（GASが書く）。手で直さない');
    setSetting('転記の件数', String(n), '今回の転記で足した・直した予定の数');
    setSetting('転記の元', src, '転記の元（例 TimeTree）');
    return { ok: true, at: at, log: [['設定', 'sync', (src || '転記') + ' ' + n + '件']] };
  },
  'stock.set': function (q, me) {
    var name = String(q.name || '').replace(/\s+/g, ' ').slice(0, 40).trim(), state = String(q.state || '');
    if (!name || STOCK_STATES.indexOf(state) < 0) return { ok: false, code: 'bad_request', message: 'state は ない・そろそろ・ある のどれか' };
    ensureSheet('在庫');
    var r = stockByName(name);
    if (r) {
      var res = setStock(idOf(r, ['品名']), state, me);
      if (!res.ok) return res;
      return { ok: true, created: false, added: res.added, log: [['在庫', 'stockset:' + idOf(r, ['品名']), name + '→' + state]] };   /* 直した分は undo で消さない（行が消えるため。id に印） */
    }
    var id = museId('k'), res2 = saveStock({ id: id, name: name, state: state, cat: q.cat }, me);
    if (!res2.ok) return res2;
    return { ok: true, created: true, id: id, added: res2.added, log: [['在庫', id, name + '→' + state]] };
  },
  'shop.add': function (q) {
    var r = addToShop(q.items || (q.name ? [{ name: q.name, qty: q.qty, cat: q.cat }] : []), q.cat);
    if (!r.added.length && !r.skipped.length) return { ok: false, code: 'bad_request' };
    return { ok: true, added: r.added, skipped: r.skipped, ids: r.log.map(function (l) { return l[1]; }), log: r.log };
  },
  'menu.add': function (q) {
    var dish = String(q.dish || '').slice(0, 80).trim();
    if (!dish) return { ok: false, code: 'bad_request' };
    var used = {};
    rowsOf('献立').forEach(function (r) { var d = normDate(r['日付']); if (d && text(r['料理'])) used[d] = r; });
    var date = normDate(q.date);
    if (!date) {
      for (var i = 0; i < 7 && !date; i++) { var d0 = new Date(); d0.setDate(d0.getDate() + i); if (!used[ymd(d0)]) date = ymd(d0); }
      if (!date) return { ok: false, code: 'no_free_day', message: 'この7日は献立が埋まっています。date と replace:true で置きかえてください' };
    }
    if (used[date] && !q.replace) return { ok: false, code: 'taken', message: date + 'はすでに「' + text(used[date]['料理']) + '」です。置きかえるなら replace:true' };
    var ings = (q.ingredients || []).slice(0, 40).map(function (x) { return { name: String(x.name || '').replace(/[:：\/／\n]/g, ' ').slice(0, 40).trim(), qty: String(x.qty || '').replace(/[:：\/／\n]/g, ' ').slice(0, 20).trim() }; }).filter(function (x) { return x.name; });
    var url = safeUrl(q.url), note = String(q.note || '').slice(0, 200).trim();
    var obj = { '日付': date, '料理': dish, 'ホットクック': !!q.hotcook, 'メモ': (note + (url ? (note ? ' ' : '') + url : '')).trim(),
      '材料': ings.map(function (x) { return x.name + (x.qty ? ':' + x.qty : ''); }).join(' / '), '作り方': String(q.how || '').slice(0, 1500).trim(), '人数': String(q.servings || '').replace(/[^0-9]/g, '').slice(0, 2) };
    if (used[date]) setCells('献立', used[date]._row, obj); else appendObj('献立', obj);
    var log = [['献立', 'menu:' + date, dish]], res = { ok: true, date: date, dish: dish, replaced: !!used[date] };
    if (q.toShop && ings.length) { var s = addToShop(ings); res.shopAdded = s.added; res.shopSkipped = s.skipped; log = log.concat(s.log); }
    res.warnings = []; res.weekWarnings = [];
    try {   /* 足した直後の自動チェック（読むだけ。警告は目安）。失敗しても、もう書いた献立の返事は成功のまま返す */
      var rv = menuReview(date, 1), rw = menuReview(ymd(new Date()), 7);
      res.warnings = rv.items.length ? rv.items[0].warnings : []; res.weekWarnings = rw.weekWarnings;
    } catch (e) { res.checkFailed = true; }
    res.ids = log.map(function (l) { return l[1]; }); res.log = log;
    return res;
  },
  'duty.add': function (q, me) {
    var id = museId('d');
    var r = saveDuty({ id: id, task: q.task, time: q.time, who: q.who || me.who, date: q.date, rule: q.repeat || q.rule });
    return r.ok ? { ok: true, id: id, log: [['担当', id, q.task]] } : r;
  },
  'note.add': function (q, me) {
    var id = museId('n');
    var r = addNote({ id: id, text: q.text, to: q.to || otherOf(me.who) }, me);
    return r.ok ? { ok: true, id: id, log: [['申し送り', id, q.text]] } : r;
  },
  /* 日記は「書くだけ」：今日の日付・今の時刻・鍵の持ち主の名前で足す。Muse には返さない（list・履歴に日記は無い）。
   * 「Museの記録」には文字数だけ残す（中身は日記シートにあるので写さない）。取り消しは undo（24時間以内・自分の鍵の分） */
  'diary.add': function (q, me) {
    var raw = String(q.text || '').trim(), body = raw.slice(0, 1000).trim();
    if (!body) return { ok: false, code: 'bad_request' };
    var now = new Date(), cache = CacheService.getScriptCache(), dk = 'mdiary_' + sha(me.who).slice(0, 16) + '_' + ymd(now);
    var n = Number(cache.get(dk) || 0) + 1;
    if (n > 30) return { ok: false, code: 'too_many', message: '日記は1日に30件までです' };
    var id = museId('y');
    var r = addDiary({ id: id, date: ymd(now), time: Utilities.formatDate(now, TZ, 'H:mm'), text: body, target: '今日の日記' }, me);
    if (!r.ok) return r;
    cache.put(dk, String(n), 90000);
    var res = { ok: true, id: id, log: [['日記', id, '（' + body.length + '文字）']] };
    if (raw.length > body.length) res.cut = true;   /* 1000字で切れたことを Muse に知らせる（中身は返さない） */
    return res;
  },
  'feedback.add': function (q, me) {
    var r = addFeedback({ text: q.text, screen: 'Museから' + (q.screen ? ' / ' + q.screen : '') }, me);
    return r.ok ? { ok: true, log: [['要望', '', q.text]] } : r;
  },
  'topic.add': function (q) {
    var id = museId('t');
    var r = saveTopic({ id: id, title: q.title, url: q.url, note: q.note });
    return r.ok ? { ok: true, id: id, log: [['話題', id, q.title]] } : r;
  },
  'news.add': function (q, me) {
    if (!newsOwner(me)) return { ok: false, code: 'not_allowed', message: 'ニュースは人1の鍵だけが足せます' };
    var title = typeof q.title === 'string' ? q.title.replace(/\s+/g, ' ').slice(0, 100).trim() : '';
    if (!title) return { ok: false, code: 'bad_request' };
    var url = safeUrl(q.url).slice(0, 500), tk = newsKey(title), uk = urlKey(url), dup = false;
    rowsOf('ニュース').forEach(function (r) { if (newsKey(text(r['見出し'])) === tk || (uk && urlKey(text(r['URL'])) === uk)) dup = true; });
    if (dup) return { ok: true, skipped: true };
    var today = ymd(new Date()), n = 0;   /* 1日10件まで（数えるのはサーバーの時刻。鍵が漏れても膨らまないように） */
    rowsOf(MUSE_LOG).forEach(function (r) { if (text(r['操作']) === 'news.add' && r['日時'] instanceof Date && ymd(r['日時']) === today) n++; });
    if (n >= 10) return { ok: false, code: 'too_many', message: 'ニュースは1日10件までです' };
    var ids = Object.create(null); rowsOf('中期').forEach(function (r) { if (text(r['名前'])) ids[idOf(r, ['名前'])] = true; });
    var seen = Object.create(null), goals = (typeof q.goals === 'string' ? q.goals : '').split(/[,、\s]+/).filter(function (g) { if (!g || !ids[g] || seen[g]) return false; seen[g] = true; return true; }).join(',');
    var one = function (v, n0) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').slice(0, n0).trim() : ''; };
    var d = normDate(q.date), t0 = parseYmd(today), dd = d ? Math.round((parseYmd(d) - t0) / 864e5) : 0;
    if (!d || dd > 1 || dd < -60) d = today;   /* 未来や大昔の日付で並びの先頭に居座らせない */
    var id = museId('m');
    appendObj('ニュース', { id: id, '中期ID': goals, '出どころ': 'Muse', '発信元': one(q.from, 30), '日付': d, '見出し': title, 'なぜ今': one(q.why, 80), '本文': one(q.body, 300), 'URL': url });
    var ex = newsExportSafe();
    return { ok: true, id: id, exported: ex.ok, why: ex.why, log: [['ニュース', id, title]] };   /* exported:false なら夜の側にまだ届かない（why：no_target＝共有先が空・drive＝写せなかった） */
  },
  'decision.add': function (q, me) {
    var id = museId('q');
    var r = saveDecision({ id: id, q: q.q, options: q.options || [], due: q.due, note: q.note, type: q.type === 'write' ? 'write' : '' }, me);
    return r.ok ? { ok: true, id: id, log: [['相談', id, q.q]] } : r;
  },
  'deadline.add': function (q, me) {
    var id = museId('k');
    var r = saveDeadline({ id: id, what: q.what, due: q.due, who: q.who || me.who, url: q.url, note: q.note });
    return r.ok ? { ok: true, id: id, log: [['期限', id, q.what]] } : r;
  },
  'outing.add': function (q) {
    var id = museId('o');
    var r = saveOuting({ id: id, name: q.name, kind: q.kind, date: q.date, place: q.place, url: q.url, note: q.note });
    return r.ok ? { ok: true, id: id, log: [['お出かけ', id, q.name]] } : r;
  },
  undo: function (q, me) {
    var id = String(q.id || ''), since = Date.now() - 864e5, hit = null;
    if (!id) return { ok: false, code: 'bad_request' };
    rowsOf(MUSE_LOG).forEach(function (r) { if (text(r.id) === id && whoOf(r['誰']) === me.who && new Date(r['日時']).getTime() >= since && text(r['操作']) !== 'undo') hit = r; });
    if (!hit) return { ok: false, code: 'not_found', message: '自分の鍵で24時間以内に足したものだけ取り消せます' };
    var name = text(hit['シート']), rows;
    if (name === '献立') {
      var date = id.replace(/^menu:/, '');
      rows = rowsOf('献立');
      for (var i = rows.length - 1; i >= 0; i--) if (normDate(rows[i]['日付']) === date && text(rows[i]['料理']) === text(hit['内容'])) { sheet('献立').deleteRow(rows[i]._row); delete _tables['献立']; return { ok: true, log: [[name, id, '取り消し']] }; }
      return { ok: false, code: 'not_found' };
    }
    rows = rowsOf(name);
    for (var j = rows.length - 1; j >= 0; j--) if (String(rows[j].id) === id) { sheet(name).deleteRow(rows[j]._row); delete _tables[name]; return { ok: true, log: [[name, id, '取り消し']] }; }
    return { ok: false, code: 'not_found' };
  }
};

/* ================= 家にあるか（在庫。API 42） =================
 * 数は持たない。状態は3つだけ：ない（今ない・買う）／そろそろ（補充してもよい）／ある。
 * 「ない」にすると、まだ買っていない同じ品名が無ければ今週の買い物リストへ足す。買い物リストで「買った」にすると、同じ品名の在庫は「ある」に戻す。
 * 予測（買うかも）は別の物で、予測だけで状態は変えない。 */
var STOCK_STATES = ['ない', 'そろそろ', 'ある'];
function stockState(v) { var t = text(v); return STOCK_STATES.indexOf(t) >= 0 ? t : (/切れ|無|なし|買う/.test(t) ? 'ない' : /少|そろ|補充/.test(t) ? 'そろそろ' : 'ある'); }
function stockList() {
  if (!sheet('在庫')) return [];
  var rank = { 'ない': 0, 'そろそろ': 1, 'ある': 2 };
  return rowsOf('在庫').filter(function (r) { return text(r['品名']); }).map(function (r) {
    var at = r['更新'];
    return { id: idOf(r, ['品名']), name: text(r['品名']), cat: text(r['分類']), state: stockState(r['状態']), at: at instanceof Date ? ymd(at) : normDate(at) || '', by: whoOf(r['誰']) || '', note: text(r['メモ']), rv: revOf(r) };
  }).sort(function (a, b) { return rank[a.state] - rank[b.state] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0); });
}
function stockByName(name) {
  var k = normName(name), hit = null;
  if (!sheet('在庫')) return null;
  rowsOf('在庫').forEach(function (r) { if (!hit && text(r['品名']) && normName(r['品名']) === k) hit = r; });
  return hit;
}
/* 「ない」になった品を今週の買い物リストへ（まだ買っていない同じ品名があれば足さない） */
function stockToShop(name, cat) {
  var r = addToShop([{ name: name, cat: cat }], cat);
  return r.added.length ? r.added : [];
}
function saveStock(x, me) {
  var name = String(x.name || '').replace(/\s+/g, ' ').slice(0, 40).trim();
  if (!name || !x.id) return { ok: false, code: 'bad_request' };
  ensureSheet('在庫');
  var r = findById('在庫', x.id, ['品名']);
  if (staleOf(r, x.rv)) return { ok: false, code: 'stale' };
  if (!r) { var same = stockByName(name); if (same) return { ok: false, code: 'exists' }; }
  var obj = { id: String(x.id), '品名': name, '分類': String(x.cat || '').slice(0, 30).trim(), 'メモ': String(x.note || '').slice(0, 200).trim() };
  var was = r ? stockState(r['状態']) : '';
  if (x.state != null || !r) { obj['状態'] = STOCK_STATES.indexOf(x.state) >= 0 ? x.state : 'ある'; obj['更新'] = new Date(); obj['誰'] = me.who; }
  if (r) setCells('在庫', r._row, obj); else appendObj('在庫', obj);
  var added = obj['状態'] === 'ない' && was !== 'ない' ? stockToShop(name, obj['分類']) : [];
  return { ok: true, rv: revAfter('在庫', x.id, ['品名']), added: added };
}
/* 状態だけを変える（押すだけの操作。版は見ない：事実の更新なので後の方が正しい） */
function setStock(id, state, me) {
  if (STOCK_STATES.indexOf(state) < 0) return { ok: false, code: 'bad_request' };
  if (!sheet('在庫')) return { ok: false, code: 'not_found' };
  var r = findById('在庫', id, ['品名']);
  if (!r) return { ok: false, code: 'not_found' };
  var was = stockState(r['状態']);
  setCells('在庫', r._row, { '状態': state, '更新': new Date(), '誰': me.who });
  var added = state === 'ない' && was !== 'ない' ? stockToShop(text(r['品名']), text(r['分類'])) : [];
  return { ok: true, added: added };
}
/* 買い物リストで「買った」にした品と同じ名前の在庫を「ある」にする（買った事実と在庫の状態は別の記録。チェックはチェックのシートに残る） */
function stockBought(itemId, me) {
  if (!sheet('在庫')) return;
  var sr = findById('買い物', itemId, SHOP_KEYS); if (!sr) return;
  var st = stockByName(sr['品名']); if (!st || stockState(st['状態']) === 'ある') return;
  setCells('在庫', st._row, { '状態': 'ある', '更新': new Date(), '誰': me.who });
}

/* ================= たまの家事（API 42） =================
 * エアコンのフィルター・換気扇など、毎日ではない家事。「間隔」（例 2週・1か月・3か月・半年・1年・45日）と「最後」にやった日から目安の日を出す。
 * 目安は期限ではない：過ぎた物・7日以内の物を先に出し、先の物は畳む。最後が空の物は「まだ記録なし」として先に出す。 */
function everyDays(v) {
  var t = text(v).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  if (/半年/.test(t)) return 182;
  var m = t.match(/(\d+(?:\.\d+)?)\s*(日|週|か月|ヶ月|カ月|ケ月|ヵ月|月|年)?/);
  if (!m) return /毎年|年/.test(t) ? 365 : /毎月|月/.test(t) ? 30 : /毎週|週/.test(t) ? 7 : 30;
  var n = Number(m[1]), u = m[2] || '日';
  var d = u === '日' ? n : u === '週' ? n * 7 : u === '年' ? n * 365 : n * 30;
  return Math.max(1, Math.min(1100, Math.round(d)));
}
function choresList(today) {
  if (!sheet('たまの家事')) return [];
  var t0 = parseYmd(today).getTime();
  return rowsOf('たまの家事').filter(function (r) { return text(r['やること']); }).map(function (r) {
    var last = r['最後'] instanceof Date ? ymd(r['最後']) : normDate(r['最後']) || '', every = everyDays(r['間隔']);
    var next = last ? ymd(new Date(parseYmd(last).getTime() + every * 864e5)) : '';
    var left = next ? Math.round((parseYmd(next).getTime() - t0) / 864e5) : null;
    return { id: idOf(r, ['やること']), task: text(r['やること']), every: every, everyLabel: text(r['間隔']) || (every + '日'), last: last, lastBy: whoOf(r['最後の人']) || '', next: next, left: left, who: whoOf(r['担当']) || '', note: text(r['メモ']), rv: revOf(r) };
  }).sort(function (a, b) { var x = a.left == null ? -9999 : a.left, y = b.left == null ? -9999 : b.left; return x - y; });
}
function saveChore(x) {
  var task = String(x.task || '').slice(0, 60).trim();
  if (!task || !x.id) return { ok: false, code: 'bad_request' };
  ensureSheet('たまの家事');
  var r = findById('たまの家事', x.id, ['やること']);
  if (staleOf(r, x.rv)) return { ok: false, code: 'stale' };
  var obj = { id: String(x.id), 'やること': task, '間隔': String(x.every || '1か月').slice(0, 12).trim(), '担当': x.who ? whoOf(x.who) : '', 'メモ': String(x.note || '').slice(0, 200).trim() };
  if ('last' in x) obj['最後'] = normDate(x.last) || '';
  if (r) setCells('たまの家事', r._row, obj); else appendObj('たまの家事', obj);
  return { ok: true, rv: revAfter('たまの家事', x.id, ['やること']) };
}
function doneChore(id, date, me) {
  if (!sheet('たまの家事')) return { ok: false, code: 'not_found' };
  var r = findById('たまの家事', id, ['やること']);
  if (!r) return { ok: false, code: 'not_found' };
  var d = normDate(date) || ymd(new Date());
  if (d > ymd(new Date(Date.now() + 864e5))) return { ok: false, code: 'bad_request' };
  setCells('たまの家事', r._row, { '最後': d, '最後の人': me.who });
  return { ok: true };
}

/* ================= Muse への指示を配る（API 42） =================
 * Muse は始めに op:'guide' で「いつも守ること」と「定期確認の手順」を読み、それに従う。指示はシート「Museへの指示」（順・種類・本文）で直せる
 * （muse/README.md を貼り直さなくてよい）。シートが無い・空なら下の既定を返す。家族の名前・個人の情報は既定に書かない。 */
var MUSE_GUIDE_DEFAULT = [
  ['いつも', '最初に guide を読み、ここに書いた決まりに従う。決まりが変わっていることがあるので、毎回読み直す'],
  ['いつも', '「洗剤ある？」のような質問には、list の stock（家にあるか）で答える。stock に無い品は「記録がない」と答え、勝手に「ある」と言わない'],
  ['いつも', '家にあるかは3つの状態（ない・そろそろ・ある）だけ。数は数えない。買ったことと家にあることは別：買い物リストの「買った」で在庫は「ある」に戻る'],
  ['いつも', '「買うかも」は買い方の傾向からの予測。予測だけで在庫を「ない」にしない。決めるのは本人'],
  ['いつも', '読めなかった物（エラー・空の返事）を「0件」「ない」と言わない。「読めなかった」と言う'],
  ['いつも', 'できなかった操作を「やった」と言わない。失敗は失敗のまま伝える'],
  ['いつも', '買う・注文する・払う・外の人へ連絡するは、本人の「はい」なしにしない'],
  ['定期確認', 'op:check を読む。failed に入っている種類は「読めなかった」と伝え、0件扱いしない'],
  ['定期確認', '先に伝える順：家にあるかの「ない」→ 目安を過ぎた・7日以内のたまの家事 → 7日以内の期限'],
  ['定期確認', '前回伝えた時から状態が変わっていない「ない」「そろそろ」は、繰り返し伝えない（at の日付で見分ける）'],
  ['定期確認', '変化が無ければ、何も送らない']
];
function museGuide() {
  var rows = sheet('Museへの指示') ? rowsOf('Museへの指示').filter(function (r) { return text(r['本文']); }) : [];
  var list = rows.length ? rows.map(function (r, i) { return { n: Number(r['順']) || i + 1, kind: text(r['種類']) || 'いつも', text: text(r['本文']).slice(0, 400) }; }).sort(function (a, b) { return a.n - b.n; })
    : MUSE_GUIDE_DEFAULT.map(function (x, i) { return { n: i + 1, kind: x[0], text: x[1] }; });
  return { ok: true, from: rows.length ? 'sheet' : 'default',
    always: list.filter(function (x) { return x.kind !== '定期確認'; }).map(function (x) { return x.text; }),
    check: list.filter(function (x) { return x.kind === '定期確認'; }).map(function (x) { return x.text; }) };
}
/* 定期確認（読むだけ）：家にあるかの「ない」「そろそろ」・目安が近いたまの家事・7日以内の期限。読めなかった種類は failed に入れ、0件にしない */
function museCheck(me) {
  var today = ymd(new Date()), out = { ok: true, today: today, failed: [] };
  try { out.stockLow = stockList().filter(function (x) { return x.state !== 'ある'; }).map(function (x) { return { name: x.name, state: x.state, at: x.at }; }); } catch (e) { out.failed.push('stock'); }
  try { out.chores = choresList(today).filter(function (x) { return x.left == null || x.left <= 7; }).map(function (x) { return { task: x.task, next: x.next, left: x.left, who: x.who }; }); } catch (e) { out.failed.push('chores'); }
  try {
    var lim = ymd(new Date(parseYmd(today).getTime() + 7 * 864e5));
    out.deadlines = rowsOf('期限').filter(function (r) { var d = normDate(r['期限']); return text(r['内容']) && !truthy(r['済']) && d && d <= lim; }).map(function (r) { return { what: text(r['内容']), due: normDate(r['期限']), who: whoOf(r['担当']) }; });
  } catch (e) { out.failed.push('deadlines'); }
  return out;
}

/* メニュー「Muse用の鍵を作る」：鍵はこの画面で1回だけ見せる。シートにはハッシュだけ */
function museNewKey() {
  var ui = SpreadsheetApp.getUi(), ps = people().list;
  var r = ui.prompt('Muse用の鍵を作る', 'だれのMuseに渡す鍵ですか？（' + ps[0].name + ' か ' + ps[1].name + '）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var who = whoOf(r.getResponseText());
  if (who === '家族') { ui.alert('呼び名が見つかりません。' + ps[0].name + ' か ' + ps[1].name + ' と入れてください。'); return; }
  _tables = {};
  if (!sheet('_keys')) setup();
  var key = 'wgk_' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  appendObj('_keys', { hash: sha(key), '誰': who, '作成': new Date(), '状態': '使う', '最後に使った': '', '回数': 0 });
  var html = '<div style="font:14px sans-serif;line-height:1.6">' + who + 'のMuseに、この鍵を直接わたしてください。<b>この画面を閉じると二度と出ません。</b>メールやメモには残さないでください。' +
    '<input id="k" readonly value="' + key + '" style="width:100%;margin:10px 0;padding:8px;font:13px monospace" onclick="this.select()">' +
    '<button onclick="var k=document.getElementById(\'k\');k.select();document.execCommand(\'copy\');this.textContent=\'コピーしました\'">コピー</button>' +
    '<p style="color:#666">止める時は「_keys」シートの状態を「止める」に。なくした時は止めて、作り直します。</p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(250), 'Muse用の鍵（' + who + '）');
}

/* 自分が書いたものだけ消せる（whoHead は「誰」の列の見出し） */
/* 自分が書いた行の文だけを直す（コメント・日記）。相手の物・空の文は断る（API 32） */
function editOwnText(name, id, whoHead, textHead, newText, me) {
  var body = String(newText || '').slice(0, 1000).trim();
  if (!id || !body) return { ok: false, code: 'bad_request' };
  var rows = rowsOf(name), o = {};
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i].id) !== String(id)) continue;
    if (whoOf(rows[i][whoHead]) !== me.who) return { ok: false, code: 'not_yours' };
    o[textHead] = body; setCells(name, rows[i]._row, o);
    return { ok: true };
  }
  return { ok: false, code: 'not_found' };
}
function deleteOwn(name, id, whoHead, me) {
  var rows = rowsOf(name);
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i].id) === String(id) && whoOf(rows[i][whoHead]) === me.who) { sheet(name).deleteRow(rows[i]._row); delete _tables[name]; return { ok: true }; }
  }
  return { ok: false, code: 'not_found' };
}

/* ================= 道具 ================= */

function sheet(name) { return SpreadsheetApp.getActive().getSheetByName(name); }

/* シートを「見出し → 値」の行として読む。_row はシート上の行番号 */
var _tables = {};
function table(name) {
  if (_tables[name]) return _tables[name];
  var sh = sheet(name);
  var t = { sh: sh, head: [], col: {}, rows: [] };
  if (sh && sh.getLastRow() >= 1 && sh.getLastColumn() >= 1) {
    var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    t.head = vals[0].map(function (h) { return String(h).trim(); });
    t.head.forEach(function (h, i) { if (h && !(h in t.col)) t.col[h] = i; });
    for (var r = 1; r < vals.length; r++) {
      var o = { _row: r + 1 };
      Object.defineProperty(o, '_sh', { value: name });   /* どのシートの行か（版を作る時に使う。数えない・書き出さない） */
      t.head.forEach(function (h, j) { if (h && !(h in o)) o[h] = vals[r][j]; });
      t.rows.push(o);
    }
  }
  return (_tables[name] = t);
}
function rowsOf(name) { return table(name).rows; }
/* 文字はそのまま文字として入れる（「1/2」が日付に、「-」「=」で始まる文が数式に化けないように） */
function asCell(v) { return typeof v === 'string' && v !== '' ? "'" + v : v; }

/* 書き込む列が見出しに無ければ、右はしに足す（列を消してしまっても、書いた値が消えないように） */
function ensureCols(name, keys) {
  var t = table(name);
  if (!t.head.length) return t;
  var add = keys.filter(function (k) { return !(k in t.col) && SHEETS[name] && SHEETS[name].indexOf(k) >= 0; });
  if (!add.length) return t;
  t.sh.getRange(1, t.head.length + 1, 1, add.length).setValues([add]).setFontWeight('bold');
  delete _tables[name];
  return table(name);
}
function setCells(name, rowNum, obj) {
  var t = ensureCols(name, Object.keys(obj));
  Object.keys(obj).forEach(function (k) { if (t.col[k] != null) t.sh.getRange(rowNum, t.col[k] + 1).setValue(asCell(obj[k])); });
  delete _tables[name];
}
/* 何行かをまとめて下に足す（1回で書く） */
function appendRows(name, objs) {
  if (!objs || !objs.length) return;
  var keys = {}; objs.forEach(function (o) { Object.keys(o).forEach(function (k) { keys[k] = 1; }); });
  var t = ensureCols(name, Object.keys(keys));
  var head = t.head.length ? t.head : SHEETS[name];
  var vals = objs.map(function (o) { return head.map(function (h) { return h in o ? asCell(o[h]) : ''; }); });
  t.sh.getRange(t.sh.getLastRow() + 1, 1, vals.length, head.length).setValues(vals);
  delete _tables[name];
}
function appendObj(name, obj) {
  var t = ensureCols(name, Object.keys(obj));
  var head = t.head.length ? t.head : SHEETS[name];
  t.sh.appendRow(head.map(function (h) { return h in obj ? asCell(obj[h]) : ''; }));
  delete _tables[name];
}

/* idの列が空の行にも、中身から決まったidを付ける（中身を変えるとidも変わる） */
function idOf(r, keys) {
  if (r.id !== '' && r.id != null) return String(r.id);
  return 'r' + sha(keys.map(function (k) { return text(r[k]); }).join('|')).slice(0, 10);
}

/* 行の版（API 42）：行の中身から作る短い印。画面は読んだ時の版を添えて「直す」を送り、GAS は今の行の版と違えば stale で断る
 * （相手が先に直した物を、古い画面のまま気づかずに上書きしないため）。版を送らない古い画面・Muse は今まで通り通す */
/* 版に入れる列は SHEETS の列だけ（持ち主が足した列・数式の列では変わらない）。空の値は数えない（列が増えても版が変わらない）。
 * 在庫の状態・たまの家事の最後は入れない（押すだけの操作で、品名やメモの直しを止めないため） */
var REV_SKIP = { '在庫': ['状態', '更新', '誰'], 'たまの家事': ['最後', '最後の人'] };
function revOf(r) {
  if (!r) return '';
  var sk = REV_SKIP[r._sh] || [], cols = SHEETS[r._sh] || Object.keys(r), parts = [];
  cols.forEach(function (k) {
    if (k === '_row' || k === '' || sk.indexOf(k) >= 0 || !(k in r)) return;
    var v = r[k]; if (v === '' || v == null || v === false) return;   /* チェックボックスの空と FALSE は同じに数える */
    parts.push(k + '=' + (v && typeof v.getTime === 'function' ? v.getTime() : String(v)));
  });
  return sha(parts.join('\u0001')).slice(0, 10);
}
function staleOf(r, rv) { return !!(r && rv != null && rv !== '' && revOf(r) !== String(rv)); }
function revAfter(name, id, keys) { delete _tables[name]; return revOf(findById(name, id, keys)); }
/* シートが無ければ見出しつきで作る（setup を待たずに使い始められるように） */
function ensureSheet(name) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold'); sh.setFrozenRows(1); }
  else if (sh.getLastRow() === 0) { sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold'); sh.setFrozenRows(1); }
  delete _tables[name];
  return sh;
}

function safeUrl(v) { var u = text(v); return /^https:\/\/[^\s"'<>]+$/.test(u) ? u : ''; }
function text(v) { return v == null ? '' : String(v).trim(); }
function pad(n) { return ('0' + n).slice(-2); }
function ymd(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function parseYmd(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
function normDate(v) {
  if (v instanceof Date) return ymd(v);
  var s = String(v || '').trim(), m;
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})$/))) return new Date().getFullYear() + '-' + pad(m[1]) + '-' + pad(m[2]);
  return '';
}
function normTime(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'H:mm');
  var m = String(v || '').match(/^(\d{1,2})[:：](\d{2})/);
  return m ? Number(m[1]) + ':' + m[2] : '';
}
/* 設定の時刻：行が無ければ初期値、空なら null（その並びを使わない） */
function timeOrNull(v, dflt) { if (v === undefined) return dflt; return normTime(v) ? minutes(v) : null; }
function minutes(v) { var t = normTime(v); if (!t) return 0; var p = t.split(':'); return Number(p[0]) * 60 + Number(p[1]); }
/* 朝の出発時刻（分）。設定が無ければ 8:00、空なら null */
function departMin(s) { return timeOrNull((s || settings())['朝の出発時刻'], 480); }
/* 担当の時刻：「7:30」か「出発」「出発-30」（出発の30分前）。出発の時刻が無い時は時刻なし */
function dutyTime(v, depart) {
  var m = String(v instanceof Date ? '' : (v || '')).trim().match(/^出発\s*(?:[-−－ー]\s*(\d{1,3}))?/);
  if (m) { var rel = Number(m[1] || 0); return { t: depart == null ? null : Math.max(0, depart - rel), rel: rel }; }
  return { t: normTime(v) ? minutes(v) : null, rel: null };
}
/* 出発の時刻を変える（2人とも変えられる） */
function setDepart(v) {
  var t = normTime(v);
  if (!t) return { ok: false, code: 'bad_request' };
  var r = rowsOf('設定').filter(function (x) { return text(x['項目']) === '朝の出発時刻'; })[0];
  if (r) setCells('設定', r._row, { '値': t }); else appendObj('設定', { '項目': '朝の出発時刻', '値': t, '説明': '朝、家を出る時刻' });
  _cfg = null;
  return { ok: true, depart: minutes(t) };
}
function truthy(v) { return v === true || v === 'TRUE' || v === 'true' || v === '済' || v === '○' || v === 1; }
function dayMatch(rule, dow) {
  rule = rule.trim();
  if (!rule || rule === '毎日') return true;
  if (rule === '平日') return dow >= 1 && dow <= 5;
  if (rule === '土日' || rule === '週末') return dow === 0 || dow === 6;
  return rule.indexOf(DOWS[dow]) >= 0;
}
function parseIngredients(v) {
  return String(v || '').split(/\s*[\/／\n]\s*/).filter(String).map(function (x) {
    var p = x.split(/[:：]/); return [p[0].trim(), (p[1] || '').trim()];
  });
}

/* ================= 通知（Web Push） =================
 * ホーム画面のアプリに通知を出す。中身は送らない（空の通知だけ送り、受け取ったアプリがログインの控えで「何が来たか」を聞きに来る）。
 * なので中身は Apple や Google の通知の仕組みを通らない。
 * - 鍵（VAPID）はこのスクリプトの中で作り、秘密の方はスクリプトのプロパティにだけ置く（コードにもシートにも書かない）
 * - 届け先（端末ごとの endpoint）もスクリプトのプロパティ。消えた端末（404・410）は自動で外す
 * - 自分の書き込みでは自分に送らない。設定「通知を止める時間」の間は貯めておき、終わったら pushTick（1時間ごと）でまとめて送る
 * - アプリを開いたら、止めていた分は送らない（もう見たため）
 * 署名は ES256（P-256 の ECDSA、k は RFC 6979 で決める）。BigInt で計算する */
var PUSH_SUB = 'https://ditakenmaru.github.io/wagaya/';   /* JWT の sub（連絡先）。メールアドレスは書かない */
var PUSH_HOSTS = /^https:\/\/([\w-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\/[\w\-\/.~%:+=]{8,800}$/;
var P256 = null;
function p256() {
  if (P256) return P256;
  var B = BigInt;
  P256 = {
    p: B('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
    n: B('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
    G: [B('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), B('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')],
    Z: B(0), I: B(1), T2: B(2), T3: B(3), T4: B(4), T8: B(8)
  };
  return P256;
}
function bmod(a, m) { var r = a % m; return r < p256().Z ? r + m : r; }
function binv(a, m) {   /* 拡張ユークリッドで逆数 */
  var c = p256(), lo = c.I, hi = c.Z, low = bmod(a, m), high = m;
  while (low > c.I) { var r = high / low, nm = hi - lo * r, nw = high - low * r; hi = lo; high = low; lo = nm; low = nw; }
  return bmod(lo, m);
}
/* ヤコビ座標の点 [X,Y,Z]。a = -3 の曲線 */
function ecDouble(P) {
  var c = p256(), p = c.p, X = P[0], Y = P[1], Z = P[2];
  if (Y === c.Z || Z === c.Z) return [c.Z, c.I, c.Z];
  var d = bmod(Z * Z, p), g = bmod(Y * Y, p), be = bmod(X * g, p), al = bmod(c.T3 * (X - d) * (X + d), p);
  var X3 = bmod(al * al - c.T8 * be, p), Z3 = bmod((Y + Z) * (Y + Z) - g - d, p), Y3 = bmod(al * (c.T4 * be - X3) - c.T8 * g * g, p);
  return [X3, Y3, Z3];
}
function ecAddAffine(P, q) {   /* P（ヤコビ）＋ q（[x,y]） */
  var c = p256(), p = c.p;
  if (P[2] === c.Z) return [q[0], q[1], c.I];
  var Z1Z1 = bmod(P[2] * P[2], p), U2 = bmod(q[0] * Z1Z1, p), S2 = bmod(q[1] * P[2] * Z1Z1, p);
  var H = bmod(U2 - P[0], p), r = bmod(c.T2 * (S2 - P[1]), p);
  if (H === c.Z) return r === c.Z ? ecDouble([q[0], q[1], c.I]) : [c.Z, c.I, c.Z];
  var HH = bmod(H * H, p), I = c.T4 * HH, J = bmod(H * I, p), V = bmod(P[0] * I, p);
  var X3 = bmod(r * r - J - c.T2 * V, p), Y3 = bmod(r * (V - X3) - c.T2 * P[1] * J, p), Z3 = bmod((P[2] + H) * (P[2] + H) - Z1Z1 - HH, p);
  return [X3, Y3, Z3];
}
function ecMul(k, q) {
  var c = p256(), R = [c.Z, c.I, c.Z], bits = k.toString(2);
  for (var i = 0; i < bits.length; i++) { R = ecDouble(R); if (bits[i] === '1') R = ecAddAffine(R, q); }
  if (R[2] === c.Z) return null;
  var zi = binv(R[2], c.p), z2 = bmod(zi * zi, c.p);
  return [bmod(R[0] * z2, c.p), bmod(R[1] * z2 * zi, c.p)];
}
function u8(a) { return a.map(function (b) { return b & 255; }); }
function s8(a) { return a.map(function (b) { return b > 127 ? b - 256 : b; }); }
function bigOf(bytes) { var h = u8(bytes).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); return BigInt('0x' + (h || '0')); }
function bytesOf(n, len) { var h = n.toString(16); while (h.length < len * 2) h = '0' + h; var o = []; for (var i = 0; i < len * 2; i += 2) o.push(parseInt(h.substr(i, 2), 16)); return o; }
function b64u(bytes) { return Utilities.base64EncodeWebSafe(s8(u8(bytes))).replace(/=+$/, ''); }
function hmac(key, data) { return u8(Utilities.computeHmacSha256Signature(s8(data), s8(key))); }
/* ES256 の署名（r||s の64バイト） */
function es256(msg, d) {
  var c = p256(), n = c.n;
  var h = u8(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, msg, Utilities.Charset.UTF_8));
  var z = bigOf(h), x = bytesOf(d, 32), h1 = bytesOf(bmod(z, n), 32);
  var V = [], K = []; for (var i = 0; i < 32; i++) { V.push(1); K.push(0); }
  K = hmac(K, V.concat([0], x, h1)); V = hmac(K, V);
  K = hmac(K, V.concat([1], x, h1)); V = hmac(K, V);
  for (var tries = 0; tries < 50; tries++) {
    V = hmac(K, V);
    var k = bigOf(V);
    if (k > c.Z && k < n) {
      var R = ecMul(k, c.G), r = R ? bmod(R[0], n) : c.Z;
      if (r !== c.Z) { var s = bmod(binv(k, n) * (z + r * d), n); if (s !== c.Z) return bytesOf(r, 32).concat(bytesOf(s, 32)); }
    }
    K = hmac(K, V.concat([0])); V = hmac(K, V);
  }
  throw new Error('sign failed');
}
/* 鍵：無ければ作る（1回だけ）。秘密の方はプロパティだけに置く */
function vapid() {
  var props = PropertiesService.getScriptProperties(), pub = props.getProperty('vapidPublic'), prv = props.getProperty('vapidPrivate');
  if (pub && prv) return { pub: pub, d: BigInt('0x' + prv) };
  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    pub = props.getProperty('vapidPublic'); prv = props.getProperty('vapidPrivate');
    if (pub && prv) return { pub: pub, d: BigInt('0x' + prv) };
    var c = p256(), seed = u8(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now(), Utilities.Charset.UTF_8));
    var d = bmod(bigOf(seed), c.n - c.I) + c.I, Q = ecMul(d, c.G);
    pub = b64u([4].concat(bytesOf(Q[0], 32), bytesOf(Q[1], 32)));
    props.setProperty('vapidPrivate', d.toString(16)); props.setProperty('vapidPublic', pub);
    return { pub: pub, d: d };
  } finally { lock.releaseLock(); }
}
function vapidJwt(aud) {
  var cache = CacheService.getScriptCache(), key = 'vjwt:' + aud, hit = cache.get(key);
  if (hit) return hit;
  var v = vapid(), enc = function (o) { return Utilities.base64EncodeWebSafe(JSON.stringify(o), Utilities.Charset.UTF_8).replace(/=+$/, ''); };
  var input = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUB });
  var jwt = input + '.' + b64u(es256(input, v.d));
  try { cache.put(key, jwt, 6 * 3600); } catch (e) {}
  return jwt;
}

/* 届け先と、人ごとの「届けるもの」の列（スクリプトのプロパティ） */
function pushGet(k, def) { try { var v = PropertiesService.getScriptProperties().getProperty(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
function pushSet(k, v) { PropertiesService.getScriptProperties().setProperty(k, JSON.stringify(v)); }
function pushSubs() { return pushGet('push:subs', []); }
function pushQKey(who) { return 'push:q:' + sha(who).slice(0, 12); }
function pushLast() { return pushGet('push:last', null); }
function pushLock(fn) { var lock = LockService.getScriptLock(); lock.waitLock(15000); try { return fn() || { ok: true }; } finally { lock.releaseLock(); } }

function pushInfo(me) {
  try {
    var v = vapid(), n = pushSubs().filter(function (x) { return x.w === me.who; }).length;
    var q = pushGet(pushQKey(me.who), []), held = q.filter(function (x) { return x.st === 'held'; });
    if (held.length) { held.forEach(function (x) { x.st = 'seen'; }); pushSet(pushQKey(me.who), q); }   /* 開いたので、止めていた分は送らない */
    var ok = 'push:open:' + sha(me.who).slice(0, 12), last = Number(pushGet(ok, 0)) || 0;
    if (Date.now() - last > 60000) pushSet(ok, Date.now());   /* 最後に開いた時（アイコンの数字＝これより後に来た通知の数） */
    return { key: v.pub, subs: n };
  } catch (e) { console.error(e); return { key: '', subs: 0 }; }
}
function pushSub(sub, me) {
  var ep = String(sub && sub.endpoint || '');
  if (!PUSH_HOSTS.test(ep)) return { ok: false, code: 'bad_request' };
  var list = pushSubs().filter(function (x) { return x.ep !== ep; });
  list.push({ w: me.who, ep: ep, t: Date.now() });
  var mine = list.filter(function (x) { return x.w === me.who; });
  if (mine.length > 5) { var drop = mine.slice(0, mine.length - 5).map(function (x) { return x.ep; }); list = list.filter(function (x) { return drop.indexOf(x.ep) < 0; }); }
  pushSet('push:subs', list);
  return { ok: true, subs: list.filter(function (x) { return x.w === me.who; }).length };
}
function pushUnsub(ep, me) {
  var list = pushSubs(), next = list.filter(function (x) { return !(x.ep === String(ep || '') && x.w === me.who); });
  pushSet('push:subs', next);
  return { ok: true, removed: list.length - next.length };
}
/* 通知を受け取った端末が「何が来たか」を聞く。この端末にまだ渡していない物（送って30分以内）を新しい順に返し、渡した印を付ける。
   端末ごとに印を付けるので、iPhone と iPad の両方で受けても、どちらにも同じ中身が出る */
function pushPeek(me, ep) {
  var key = pushQKey(me.who), q = pushGet(key, []), now = Date.now(), h = ep ? sha(String(ep)).slice(0, 8) : '-';
  var items = q.filter(function (x) { return x.st === 'sent' && now - (x.s || x.t) < 30 * 60000 && (x.pk || []).indexOf(h) < 0; });
  items.forEach(function (x) { x.pk = (x.pk || []).concat([h]).slice(-6); });
  pushSet(key, q);
  var opened = Number(pushGet('push:open:' + sha(me.who).slice(0, 12), 0)) || 0;
  var badge = q.filter(function (x) { return x.st !== 'held' && x.t > opened && now - x.t < 2 * 864e5; }).length;
  return { ok: true, badge: badge, items: items.reverse().slice(0, 3).map(function (x) { return { id: x.id, title: x.title, body: x.body, go: x.go }; }), more: Math.max(0, items.length - 3) };
}

function quietNow(d) {
  var v = settings()['通知を止める時間'];
  if (v == null) v = '22:00〜6:00';
  var m = String(v).match(/(\d{1,2})[:：](\d{2})\s*[〜～~\-－ー]\s*(\d{1,2})[:：](\d{2})/);
  if (!m) return false;
  var a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4], t = minutes(Utilities.formatDate(d || new Date(), TZ, 'H:mm'));
  return a <= b ? (t >= a && t < b) : (t >= a || t < b);
}
/* 通知する。to は呼び名（家族・空は送らない）。書いた人には送らない（呼ぶ側で相手を渡す） */
function notify(to, title, body, go, force) {
  try {
    if (!to || to === '家族' || !people().list.some(function (p) { return p.name === to; })) return;
    var key = pushQKey(to), q = pushGet(key, []), now = Date.now();
    q = q.filter(function (x) { return now - x.t < 2 * 864e5; }).slice(-20);
    var quiet = !force && quietNow(new Date());
    /* 少し前に送った通知をまだ端末が聞きに来ていなければ、送らずにそれと一緒に渡す（同じ中身の通知が2回出ないように） */
    var waiting = !force && q.some(function (x) { return x.st === 'sent' && now - (x.s || x.t) < 120000 && !(x.pk || []).length; });
    q.forEach(function (x) { if (!quiet && x.st === 'held') { x.st = 'sent'; x.s = now; } });
    q.push({ id: 'p' + now.toString(36) + Math.floor(Math.random() * 1e4), t: now, s: quiet ? 0 : now, title: String(title).slice(0, 60), body: String(body || '').slice(0, 160), go: String(go || ''), st: quiet ? 'held' : 'sent' });
    pushSet(key, q);
    if (!quiet && !waiting) pushSend(to);
  } catch (e) { console.error(e); }
}
function pushSend(to) {
  var subs = pushSubs(), mine = subs.filter(function (x) { return x.w === to; });
  if (!mine.length) return [];
  var v = vapid(), reqs = mine.map(function (x) {
    var aud = x.ep.match(/^https:\/\/[^\/]+/)[0];
    return { url: x.ep, method: 'post', muteHttpExceptions: true, headers: { Authorization: 'vapid t=' + vapidJwt(aud) + ', k=' + v.pub, TTL: '86400', Urgency: 'high' } };
  });
  var res = UrlFetchApp.fetchAll(reqs), codes = [], gone = [];
  res.forEach(function (r, i) { var c = r.getResponseCode(); codes.push(c); if (c === 404 || c === 410) gone.push(mine[i].ep); });
  if (gone.length) pushSet('push:subs', subs.filter(function (x) { return gone.indexOf(x.ep) < 0; }));
  pushSet('push:last', { t: Utilities.formatDate(new Date(), TZ, 'M/d H:mm'), to: to, codes: codes, msg: codes.some(function (c) { return c >= 300; }) ? String(res[codes.findIndex(function (c) { return c >= 300; })].getContentText()).slice(0, 120) : '' });
  return codes;
}
/* 1時間ごと：止める時間が終わっていたら、貯めた分を送る */
function pushTick() {
  if (quietNow(new Date())) return;
  pushLock(function () {
    people().list.forEach(function (p) {
      var key = pushQKey(p.name), q = pushGet(key, []), held = q.filter(function (x) { return x.st === 'held'; });
      if (!held.length) return;
      var now = Date.now();
      held.forEach(function (x) { x.st = 'sent'; x.s = now; });
      pushSet(key, q);
      try { pushSend(p.name); } catch (e) { console.error(e); }
    });
  });
}
/* 返信の対象の見出し（通知の文に使う） */
function targetLabel(target) {
  var m = String(target).split(':'), kind = m[0], id = m.slice(1).join(':');
  var map = { topics: ['話題', '話題', TOPIC_KEYS, '見出し', 'topics'], decide: ['相談', '相談', ['問い'], '問い', 'decide'], diary: ['日記', '日記', ['日付', 'text'], 'text', 'diary'], weekend: ['お出かけ', 'お出かけ', ['名前'], '名前', 'weekend'],
    deadline: ['期限', '期限', ['内容', '期限'], '内容', 'deadline'], news: ['ニュース', 'ニュース', ['見出し'], '見出し', 'news'], notes: ['申し送り', '申し送り', ['text'], 'text', 'notes'] };
  var x = map[kind]; if (!x) return { kind: 'コメント', label: '', go: '' };
  var label = '';
  try { var r = findById(x[0], id, x[2]); if (r) label = text(r[x[3]]).slice(0, 40); } catch (e) {}
  return { kind: x[1], label: label, go: x[4] };
}

/* ================= シートを整える（何度実行しても、今ある行は消さない） ================= */

function setup() {
  var ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);
  var newCols = [];
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var want = SHEETS[name];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, want.length).setValues([want]).setFontWeight('bold');
      sh.setFrozenRows(1);
      return;
    }
    var head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(function (h) { return String(h).trim(); });
    var missing = want.filter(function (h) { return head.indexOf(h) < 0; });
    if (missing.length) sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
    if (name === '画面') newCols = missing;
  });
  _tables = {};
  try { importGoalsOnce(); } catch (e) { console.warn('今年の目標の取り込み: ' + (e && e.message)); }
  try { var nLife = importLifeOnce(); if (nLife) { _tables = {}; lifeExportSafe(); } } catch (e) { console.warn('ライフイベントの取り込み: ' + (e && e.message)); }

  // 時刻は文字のまま扱う（Googleの時刻の型はずれやすいため）
  [['担当', '時刻'], ['日記', '時刻'], ['予定', '時刻']].forEach(function (x) {
    var t = table(x[0]), c = t.col[x[1]];
    if (c != null) t.sh.getRange(1, c + 1, t.sh.getMaxRows(), 1).setNumberFormat('@');
  });

  // 設定：無い行だけ足す。昔の「パパのメール」「ママのメール」は人1・人2へ移す
  var cfg = table('設定'), have = {};
  cfg.rows.forEach(function (r) { have[text(r['項目'])] = r; });
  var legacy = { '人1のメール': 'パパのメール', '人2のメール': 'ママのメール' };
  SETTING_ROWS.forEach(function (row) {
    if (have[row[0]]) return;
    var v = row[1];
    if (legacy[row[0]] && have[legacy[row[0]]]) v = text(have[legacy[row[0]]]['値']);
    appendObj('設定', { '項目': row[0], '値': v, '説明': row[2] });
  });
  _tables = {};
  table('設定').rows.slice().reverse().forEach(function (r) {
    var k = text(r['項目']);
    if (k === 'パパのメール' || k === 'ママのメール') sheet('設定').deleteRow(r._row);
  });
  _tables = {};

  // 画面：無いキーだけ足す。今回足された列（夜の順番・旅行中・見る人・下のタブ）は、空の欄に初期値を入れる
  var scr = table('画面'), keys = {};
  scr.rows.forEach(function (r) { keys[text(r['キー'])] = 1; });
  SCREEN_ROWS.forEach(function (row) {
    if (keys[row[0]]) return;
    appendObj('画面', { 'キー': row[0], '見出し': row[1], 'みんなのタブ': row[2], '人のタブ': row[3], '順番': row[4], '夜の順番': row[5], '旅行中': row[6], '見る人': row[7], '説明': row[8], '下のタブ': row[9], '朝の順番': row[10] });
  });
  _tables = {};
  scr = table('画面');
  var def = {}; SCREEN_ROWS.forEach(function (row) { def[row[0]] = row; });
  scr.rows.forEach(function (r) {
    var d = def[text(r['キー'])]; if (!d) return;
    var o = {};
    if (newCols.indexOf('夜の順番') >= 0 && (r['夜の順番'] === '' || r['夜の順番'] == null)) o['夜の順番'] = d[5];
    if (newCols.indexOf('旅行中') >= 0 && (r['旅行中'] === '' || r['旅行中'] == null)) o['旅行中'] = d[6];
    if (newCols.indexOf('見る人') >= 0 && d[7] && (r['見る人'] === '' || r['見る人'] == null)) o['見る人'] = d[7];
    if (newCols.indexOf('下のタブ') >= 0 && (r['下のタブ'] === '' || r['下のタブ'] == null)) o['下のタブ'] = d[9];
    if (newCols.indexOf('朝の順番') >= 0 && (r['朝の順番'] === '' || r['朝の順番'] == null)) o['朝の順番'] = d[10];
    if (Object.keys(o).length) setCells('画面', r._row, o);
  });
  _tables = {};
  scr = table('画面');
  ['みんなのタブ', '人のタブ', '旅行中'].forEach(function (h) {
    var c = scr.col[h];
    if (c != null && scr.rows.length) scr.sh.getRange(2, c + 1, scr.rows.length, 1).insertCheckboxes();
  });

  /* Museへの指示：空なら既定を入れる（持ち主が直せる。直した後は上書きしない） */
  var mg = table('Museへの指示');
  if (mg.sh && !mg.rows.some(function (r) { return text(r['本文']); })) { appendRows('Museへの指示', MUSE_GUIDE_DEFAULT.map(function (x, i) { return { '順': i + 1, '種類': x[0], '本文': x[1] }; })); _tables = {}; }

  var tp = table('話題');
  if (tp.col['表示'] != null && tp.rows.length) tp.sh.getRange(2, tp.col['表示'] + 1, tp.rows.length, 1).insertCheckboxes();

  var trig = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  if (trig.indexOf('warmPhotos') < 0) ScriptApp.newTrigger('warmPhotos').timeBased().everyHours(1).create();
  if (trig.indexOf('weeklyReview') < 0) ScriptApp.newTrigger('weeklyReview').timeBased().onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(23).create();
  if (trig.indexOf('backupNow') < 0) ScriptApp.newTrigger('backupNow').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  if (trig.indexOf('pushTick') < 0) ScriptApp.newTrigger('pushTick').timeBased().everyHours(1).create();
  try { vapid(); } catch (e) { console.error(e); }
  var first = ss.getSheets()[0];
  if (first.getName() === 'シート1' && first.getLastRow() === 0) ss.deleteSheet(first);
  bump();
  try { ss.toast('シートを整えました。「設定」と「画面」で呼び名・見出し・表示を変えられます。', 'わが家', 6); } catch (e) {}
}

/* 権限の許可ページのURLを実行ログに出す（ポップアップでアカウントが切り替わらない時に、同じタブで開くため） */
function authUrl() {
  var info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
  Logger.log(info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED ? info.getAuthorizationUrl() : '権限はそろっています');
}
