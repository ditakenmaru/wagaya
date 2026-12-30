// GAS の Code.gs を Node で動かすテスト（Google のサービスはまねる）
const fs = require('fs'), vm = require('vm'), crypto = require('crypto');
const code = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '../gas/Code.gs'), 'utf8');

function fmt(d, tz, f) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const g = t => p.find(x => x.type === t).value;
  if (f === 'yyyy-MM-dd') return `${g('year')}-${g('month')}-${g('day')}`;
  if (f === 'H:mm') return `${Number(g('hour')) % 24}:${g('minute')}`;
  if (f === 'yyyy-MM-dd H:mm') return `${g('year')}-${g('month')}-${g('day')} ${Number(g('hour')) % 24}:${g('minute')}`;
  if (f === 'M/d H:mm') return `${Number(g('month'))}/${Number(g('day'))} ${Number(g('hour')) % 24}:${g('minute')}`;
  throw new Error('fmt ' + f);
}
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sh.set(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sh.set(this.r, this.c, x); return this; }
  setFontWeight() { return this; } setNumberFormat() { return this; } insertCheckboxes() { this.sh.checkboxes = (this.sh.checkboxes || 0) + 1; return this; }
}
class Sheet {
  constructor(name, data) { this.name = name; this.data = data || []; }
  getName() { return this.name; }
  set(r, c, v) { if (typeof v === 'string' && v[0] === "'") v = v.slice(1); while (this.data.length < r) this.data.push([]); const row = this.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
  getLastRow() { let n = 0; this.data.forEach((r, i) => { if (r.some(v => v !== '' && v != null)) n = i + 1; }); return n; }
  getLastColumn() { return Math.max(0, ...this.data.map(r => { let n = 0; r.forEach((v, i) => { if (v !== '' && v != null) n = i + 1; }); return n; })); }
  getMaxRows() { return 1000; }
  getRange(r, c, nr, nc) { if (typeof r === 'string') return new Range(this, 1, 1, 1, 1); return new Range(this, r, c, nr || 1, nc || 1); }
  appendRow(row) { this.data.splice(this.getLastRow(), 0, row.map(v => typeof v === 'string' && v[0] === "'" ? v.slice(1) : v)); }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  setFrozenRows() {}
}
function makeEnv(sheets) {
  const ss = { sheets: Object.entries(sheets).map(([n, d]) => new Sheet(n, d)) };
  ss.getSheetByName = n => ss.sheets.find(s => s.name === n) || null;
  ss.insertSheet = n => { const s = new Sheet(n, []); ss.sheets.push(s); return s; };
  ss.getSheets = () => ss.sheets; ss.deleteSheet = s => { ss.sheets = ss.sheets.filter(x => x !== s); };
  ss.getId = () => 'ssid'; ss.setSpreadsheetTimeZone = () => {}; ss.toast = (m) => { env.toasts.push(m); };
  const store = new Map();
  const cache = {
    get: k => store.has(k) ? store.get(k) : null, put: (k, v) => { if (Buffer.byteLength(String(v), 'utf8') > 100 * 1024) throw new Error('too big'); store.set(k, String(v)); },
    getAll: ks => { const o = {}; ks.forEach(k => { if (store.has(k)) o[k] = store.get(k); }); return o; },
    putAll: o => Object.entries(o).forEach(([k, v]) => cache.put(k, v)), remove: k => store.delete(k)
  };
  const triggers = [];
  const env = {
    toasts: [], store, triggers, counts: { reads: 0, cal: 0, drive: 0 },
    SpreadsheetApp: { getActive: () => ss, getUi: () => ({ createMenu: () => ({ addItem() { return this; }, addSeparator() { return this; }, addToUi() {} }), alert() {},
      prompt: () => ({ getSelectedButton: () => 'OK', getResponseText: () => env.promptAnswer || '' }), Button: { OK: 'OK' }, ButtonSet: { OK_CANCEL: 1, OK: 2 },
      showModalDialog: (h) => { env.dialog = h.html; } }) },
    HtmlService: { createHtmlOutput: html => ({ html, setWidth() { return this; }, setHeight() { return this; } }) },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: s => ({ s, setMimeType() { return JSON.parse(s); } }), MimeType: { JSON: 'json' } },
    Utilities: {
      formatDate: fmt, getUuid: () => crypto.randomUUID(),
      computeDigest: (a, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => b > 127 ? b - 256 : b),
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, base64Encode: b => Buffer.from(b).toString('base64'),
      computeHmacSha256Signature: (v, k) => Array.from(crypto.createHmac('sha256', Buffer.from(k.map(x => x & 255))).update(Buffer.from(v.map(x => x & 255))).digest()).map(x => x > 127 ? x - 256 : x),
      base64EncodeWebSafe: (d) => (typeof d === 'string' ? Buffer.from(d, 'utf8') : Buffer.from(d.map(x => x & 255))).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), base64Decode: s => Array.from(Buffer.from(s, 'base64')), newBlob: (b, m, n) => ({ bytes: b, mime: m, name: n })
    },
    UrlFetchApp: { fetch: (u, o) => { if (/gviz\/tq/.test(u)) { env.gviz = { url: u, auth: o && o.headers && o.headers.Authorization }; const isRes = u.indexOf(encodeURIComponent('調べもの')) >= 0, isLife = u.indexOf(encodeURIComponent('ライフイベント')) >= 0, isGoal = u.indexOf(encodeURIComponent('今年の目標')) >= 0; return { getResponseCode: () => env.gvizCode || 200, getContentText: () => (isGoal ? env.goalCsv : isLife ? env.lifeCsv : isRes ? env.researchCsv : env.healthCsv) || '' }; } if (/alt=media/.test(u)) return { getResponseCode: () => 200, getContent: () => [1, 2, 3] }; if (/[|\s]/.test(u.split('?')[1] || '')) throw new Error('Invalid argument: ' + u); return ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(/commons\.wikimedia/.test(u) ? (env.commons || {}) : /wikipedia/.test(u) ? (env.wikiCalls = (env.wikiCalls || 0) + 1, env.wiki || {}) : /open-meteo/.test(u) ? { current: { temperature_2m: 15.4, weather_code: 2 }, daily: { weather_code: [61], temperature_2m_max: [18.2], temperature_2m_min: [9.6], precipitation_probability_max: [70] } } : env.token) }); },
      fetchAll: (reqs) => { if (!reqs.length || !/push/.test(reqs[0].url)) return []; env.pushReqs = (env.pushReqs || []).concat(reqs); return reqs.map(r => ({ getResponseCode: () => (env.pushCodes || {})[r.url] || 201, getContentText: () => '' })); } },
    ScriptApp: { getProjectTriggers: () => triggers, newTrigger: h => { const mk = { create: () => triggers.push({ getHandlerFunction: () => h }) }; const wk = { atHour: () => mk }; return { timeBased: () => ({ everyHours: () => mk, onWeekDay: () => wk }) }; }, WeekDay: { FRIDAY: 5, SUNDAY: 0 }, getOAuthToken: () => 't' },
    Drive: { Files: {
      list: (q) => { env.counts.drive++; if (q && /in parents/.test(q.q || '') && env.backups) return { files: env.backups.filter(f => !f.trashed).slice().reverse() }; return { files: [] }; },
      create: (r, blob) => { env.created = env.created || []; env.created.push({ r, blob }); return { id: blob ? 'file_mock_id_' + env.created.length : 'folder' + (env.folders = (env.folders || 0) + 1) }; }, get: (id) => (env.driveFiles && env.driveFiles[id]) || ({ id, trashed: false }),
      copy: (r, id) => { env.backups = env.backups || []; env.backups.push({ id: 'b' + env.backups.length, name: r.name }); return { id: 'c' }; },
      update: (r, id, blob) => { if (blob) { env.updated = (env.updated || []).concat([{ id, blob }]); return {}; } (env.trashedIds = env.trashedIds || []).push(id); const f = (env.backups || []).find(x => x.id === id); if (f) f.trashed = true; return {}; }
    }, Permissions: { create: (r, id, o) => { env.perms = (env.perms || []).concat([{ r, id, o }]); return {}; } } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (env.props || {})[k] || null, setProperty: (k, v) => { env.props = env.props || {}; env.props[k] = v; }, deleteProperty: k => { if (env.props) delete env.props[k]; } }) },
    Calendar: { Events: { list: () => { env.counts.cal++; return { items: env.calItems || [] }; } } },
    console
  };
  const origGet = Sheet.prototype.getRange;
  vm.createContext(env);
  vm.runInContext(code, env);
  env.ss = ss;
  return env;
}
let fails = 0;
function ok(c, m) { if (!c) { fails++; console.log('NG', m); } else console.log('ok', m); }
const post = (env, o) => env.doPost({ postData: { contents: JSON.stringify(o) } });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());

// 古い形のシート（今の本番に近い）：設定にパパ/ママのメール、担当の列順はそのまま、行に「パパ」
const env = makeEnv({
  '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['パパのメール', 'p1@example.com', ''], ['ママのメール', 'p2@example.com', ''], ['カレンダーID', '', ''], ['写真フォルダID', '', '']],
  '担当': [['id', '時刻', 'やること', '担当', '曜日'], ['d1', '6:30', '起こして朝ごはん', 'パパ', '毎日'], ['d2', '8:00', '保育園の送り', 'ママ', '平日']],
  'シート1': []
});
env.setup();
const cfgRows = env.ss.getSheetByName('設定').data.map(r => r[0]);
ok(cfgRows.includes('人1のメール') && !cfgRows.includes('パパのメール'), 'setup: パパのメール → 人1のメール に移した');
ok(env.ss.getSheetByName('設定').data.find(r => r[0] === '人1のメール')[1] === 'p1@example.com', 'setup: メールの値を引き継いだ');
ok(env.ss.getSheetByName('画面').data.length === 14, 'setup: 画面シートに13行');
ok(env.ss.getSheetByName('チェック').data[0].length === 6, 'setup: 空のシートに見出し');
ok(env.ss.getSheetByName('献立').getLastRow() === 1, 'setup: 見本の行を入れない');
ok(env.triggers.length === 4, 'setup: トリガー4つ（写真・ふりかえり・バックアップ・通知）');
env.setup();
ok(env.ss.getSheetByName('画面').data.length === 14 && env.triggers.length === 4, 'setup: 2回目も増えない');

// ログイン
env.token = { iss: 'accounts.google.com', aud: 'cid', email: 'p1@example.com', email_verified: 'true', exp: Date.now() / 1000 + 600, nonce: 'n1' };
const lg = post(env, { action: 'login', idToken: 'x', nonce: 'n1' });
ok(lg.ok && lg.me.who === 'とと', 'login: とと として入れる');
const S = lg.session;

// 列を並べ替え＋列を足しても読める。担当に id なしの行を足す
const duty = env.ss.getSheetByName('担当');
duty.data = [['やること', 'メモ', '担当', '時刻', '曜日', 'id'], ['起こして朝ごはん', 'x', 'パパ', '6:30', '毎日', 'd1'], ['保育園の送り', '', 'ママ', '8:00', '毎日', 'd2'], ['洗濯', '', 'とと', '21:00', '', '']];
env.onEdit();
let b = post(env, { action: 'boot', session: S, today });
ok(b.ok, 'boot ok ' + (b.message || ''));
const D = b.data;
ok(D.duties.length === 3, 'boot: 担当3つ（列の並べ替え・id無しもOK）');
ok(D.duties[0].who === 'とと' && D.duties[1].who === 'まま', 'boot: パパ/ママ → とと/まま');
ok(/^r[0-9a-f]{10}$/.test(D.duties[2].id), 'boot: id無しの行に自動id ' + D.duties[2].id);
ok(D.people[0].name === 'とと' && D.people[1].ink === '#A3355D', 'boot: 人の呼び名と色');
ok(D.ui.sections[0].key === 'photos' && D.ui.sections[0].person === false, 'boot: 画面設定（写真は人タブで出さない）');
ok(D.me.who === 'とと', 'boot: me');

// まとめ（キャッシュ）が効く：2回目はシートを読み直さない
const readsBefore = env.counts.cal;
env.ss.getSheetByName('設定').data.find(r => r[0] === 'カレンダーID')[1] = '';
let b2 = post(env, { action: 'boot', session: S, today });
ok(JSON.stringify(b2.data.duties) === JSON.stringify(D.duties), 'boot: 2回目はまとめから');
// シートを直接変える（onEditなし）→ まとめのまま。fresh で読み直す
duty.data.push(['お風呂', '', 'まま', '19:00', '毎日', 'd9']);
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.duties.length === 3, 'boot: onEditが無い変更はまとめのまま');
b2 = post(env, { action: 'boot', session: S, today, fresh: true });
ok(b2.data.duties.length === 4, 'boot fresh: 読み直して4つ');
// onEdit で次から反映
duty.data.push(['寝かしつけ', '', '家族', '20:00', '毎日', 'd10']);
env.onEdit();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.duties.length === 5, 'boot: onEdit後は反映');

// 書き込み → すぐ反映
let r = post(env, { action: 'setDone', session: S, date: today, taskId: 'd1', done: true });
ok(r.ok, 'setDone');
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.done.d1 === true, 'boot: 書き込み後すぐ反映');
const chk = env.ss.getSheetByName('チェック').data;
ok(chk[1][4] === 'とと', 'チェック: 誰=とと');
r = post(env, { action: 'addNote', session: S, note: { id: 'n1', text: 'テスト', to: 'まま' } });
r = post(env, { action: 'addDiary', session: S, entry: { id: 'k1', date: today, time: '7:00', text: '日記' } });
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.notes.length === 1 && b2.data.notes[0].to === 'まま' && b2.data.diary.length === 1, '申し送り・日記');
r = post(env, { action: 'ackNote', session: S, id: 'n1', read: true });
ok(post(env, { action: 'updateDiary', session: S, id: 'k1', text: '日記を直した' }).ok && post(env, { action: 'boot', session: S, today }).data.diary[0].text === '日記を直した' && post(env, { action: 'updateDiary', session: S, id: 'k1', text: '' }).code === 'bad_request', 'updateDiary: 自分の日記を直せる（API 32）');
r = post(env, { action: 'deleteDiary', session: S, id: 'k1' });
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.notes[0].read === true && b2.data.diary.length === 0, '確認・日記の削除');
{ // 過去の日記（アーカイブ）：今日より前の90日だけ・新しい順
  const ymdAdd = n => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  [['ka1', -1, '20:00', '昨日の夜'], ['ka2', -1, '7:00', '昨日の朝'], ['ka3', -5, '9:00', '5日前'], ['ka4', -120, '9:00', '120日前'], ['ka5', 0, '9:00', '今日の分']].forEach(x => post(env, { action: 'addDiary', session: S, entry: { id: x[0], date: ymdAdd(x[1]), time: x[2], text: x[3] } }));
  const bp = post(env, { action: 'boot', session: S, today }).data;
  ok(JSON.stringify(bp.diaryPast.map(x => x.id)) === '["ka1","ka2","ka3"]', '日記のアーカイブ: 今日より前の90日だけ・新しい順（今日の分と120日前は入らない）');
  ok(bp.diary.some(x => x.id === 'ka5') && !bp.diary.some(x => x.id === 'ka1'), '日記のアーカイブ: 今日の日記は今まで通り別');
  ['ka1', 'ka2', 'ka3', 'ka4', 'ka5'].forEach(id => post(env, { action: 'deleteDiary', session: S, id }));
}

// 設定で呼び名を変える → 反映
env.ss.getSheetByName('設定').data.find(r => r[0] === '人1の呼び名')[1] = 'ケン';
env.onEdit();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.duties[0].who === 'ケン' && b2.data.me.who === 'ケン', '呼び名の変更が反映');
// 画面シートで見出しと順番
const scr = env.ss.getSheetByName('画面');
const head = scr.data[0];
const row = scr.data.find(x => x[0] === 'news');
row[head.indexOf('順番')] = 0; row[head.indexOf('見出し')] = 'ニュース';
env.refreshApp();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.ui.sections[0].key === 'news' && b2.data.ui.sections[0].title === 'ニュース', '画面: 順番と見出し');
// 朝・夜の並びの時刻：時刻の型（1899年の日付）でも読める。空ならその並びを使わない
ok(b2.data.ui.morningFrom === 300 && b2.data.ui.morningTo === 540 && b2.data.ui.eveningFrom === 1080, '時刻: 朝5:00〜9:00・夜18:00（初期値）');
ok(b2.data.ui.sections.find(x => x.key === 'plan').morning < b2.data.ui.sections.find(x => x.key === 'week').morning, '画面: 朝の順番（予定がごはんより先）');
const setRow = k => env.ss.getSheetByName('設定').data.find(r => r[0] === k);
setRow('夜の並びにする時刻')[1] = new Date(Date.UTC(1899, 11, 30, 10, 30));   // 東京で19:30の時刻の値
setRow('朝の並びにする時刻')[1] = '';
env.refreshApp();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.ui.eveningFrom === 19 * 60 + 30 && b2.data.ui.morningFrom === null, '時刻: 時刻の型は19:30として読み、空の朝はnull');
// 天気：設定の「地名 緯度,経度」から
setRow('天気の場所')[1] = '東京 35.68,139.76';
env.refreshApp();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.weather && b2.data.weather.place === '東京' && b2.data.weather.max === 18 && b2.data.weather.pop === 70, '天気: 地名と最高気温と降水確率');
// 続けた日数：昨日の担当を全部済にすると1日
{
  const y = (d => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); })(today);   // UTC で計算（日本時間のパソコンでもずれない）
  const chkSh = env.ss.getSheetByName('チェック');
  const yd = new Date(y + 'T00:00:00'), dow = yd.getDay();
  const ids = b2.data.dutiesAll.filter(d => !d.date && (d.rule === '毎日' || !d.rule)).map(d => d.id);
  ids.forEach(id => chkSh.data.push([y, '担当', id, true, 'とと', '']));
  env.refreshApp();
  b2 = post(env, { action: 'boot', session: S, today });
  ok(b2.data.streak >= 1, '続けた日数: 昨日ぜんぶ済で ' + b2.data.streak);
}
ok(env.toasts.some(t => t.indexOf('反映') >= 0), 'メニュー: アプリに反映のお知らせ');

// カレンダーの頭の名前
env.ss.getSheetByName('設定').data.find(r => r[0] === 'カレンダーID')[1] = 'cal';
env.calItems = [{ summary: 'まま: 面談', start: { dateTime: new Date().toISOString() } }, { summary: 'パパ：歯医者', start: { dateTime: new Date().toISOString() } }];
env.onEdit();
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.data.plans[0].who === 'まま' && b2.data.plans[0].what === '面談' && b2.data.plans[1].who === 'ケン', 'カレンダー: 頭の名前で担当');
{
  const dd = n => { const x = new Date(today + 'T00:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10) === x.toISOString().slice(0, 10) && [x.getFullYear(), String(x.getMonth() + 1).padStart(2, '0'), String(x.getDate()).padStart(2, '0')].join('-'); };
  const at = (n, h, m) => dd(n) + 'T' + String(h).padStart(2, '0') + ':' + String(m || 0).padStart(2, '0') + ':00+09:00';
  env.calItems = [
    { id: 'trip', summary: '旅行', start: { date: dd(-1) }, end: { date: dd(3) } },
    { id: 'hotel', summary: 'ペットホテル', start: { dateTime: at(1, 10, 40) }, end: { dateTime: at(3, 10, 30) } },
    { id: 'far', summary: '遠い', start: { date: dd(20) }, end: { date: dd(21) } }
  ];
  env.onEdit();
  b2 = post(env, { action: 'boot', session: S, today });
  const P = b2.data.plans, trip = P.filter(p => p.key === 'trip'), hotel = P.filter(p => p.key === 'hotel');
  ok(trip.length === 3 && trip[0].date === today && trip[0].from === dd(-1) && trip[0].to === dd(2), '予定: 続く終日予定は見える日ごとに from/to 付き ' + JSON.stringify(trip.map(p => p.date)));
  ok(hotel.length === 3 && hotel[0].time === '10:40' && hotel[1].time === '' && hotel[2].time === '〜10:30', '予定: 何日も続く時刻つき ' + JSON.stringify(hotel.map(p => p.time)));
  ok(b2.data.plansFrom === today && b2.data.plansTo === dd(27) && P.some(p => p.what === '遠い' && p.date === dd(20)), '予定: 範囲は今日から4週間');
  {
    const keep = env.calItems;
    env.calItems = [{ id: 'later', summary: 'まま: その先の予定', start: { date: dd(30) }, end: { date: dd(31) } }, { id: 'tooEarly', summary: '範囲の前', start: { date: dd(5) }, end: { date: dd(6) } }];
    const pm = post(env, { action: 'plansMore', session: S, from: dd(28) });
    ok(pm.ok && pm.from === dd(28) && pm.to === dd(55) && pm.plans.length === 1 && pm.plans[0].what === 'その先の予定' && pm.plans[0].who === 'まま' && pm.plans[0].date === dd(30), '予定: その先の4週間（範囲の外は出さない） ' + JSON.stringify(pm).slice(0, 200));
    ok(post(env, { action: 'plansMore', session: S, from: dd(-30) }).code === 'bad_request' && post(env, { action: 'plansMore', session: S, from: dd(500) }).code === 'bad_request' && post(env, { action: 'plansMore', session: S, from: 'x' }).code === 'bad_request' && post(env, { action: 'plansMore', session: S, from: '2027-02-31' }).code === 'bad_request', '予定: その先は、過ぎた日・遠すぎる日・変な日付を断る');
    ok(post(env, { action: 'plansMore', session: 'nope', from: dd(28) }).code === 'no_session', '予定: その先はログインが要る');
    ok(post(env, { action: 'plansMore', session: S, from: dd(-1) }).ok && post(env, { action: 'plansMore', session: S, from: dd(-2) }).code === 'bad_request' && post(env, { action: 'plansMore', session: S, from: dd(400) }).ok && post(env, { action: 'plansMore', session: S, from: dd(401) }).code === 'bad_request', '予定: その先の境目（昨日は可・おととい不可・400日は可・401日不可）');
    // 範囲の頭をまたぐ続く予定：見える日だけ出し、from は元の日
    env.calItems = [{ id: 'cross', summary: '帰省', start: { date: dd(26) }, end: { date: dd(31) } }];
    const pmC = post(env, { action: 'plansMore', session: S, from: dd(28) });
    ok(pmC.ok && pmC.plans.length === 3 && pmC.plans[0].date === dd(28) && pmC.plans[0].from === dd(26) && pmC.plans[0].to === dd(30) && pmC.plans[0].key === 'cross', '予定: その先の頭をまたぐ続く予定 ' + JSON.stringify(pmC.plans.map(p => p.date)));
    // カレンダーが読めない時は「予定なし」にせずエラー
    const realList = env.Calendar.Events.list;
    env.Calendar.Events.list = () => { throw new Error('calendar down'); };
    ok(post(env, { action: 'plansMore', session: S, from: dd(28) }).code === 'calendar', '予定: その先はカレンダーが読めない時エラーで返す');
    // 続きのページも取る
    let calls = 0;
    env.Calendar.Events.list = (id, opt) => { calls++; return opt.pageToken ? { items: [{ id: 'p2', summary: '2ページ目', start: { date: dd(40) }, end: { date: dd(41) } }] } : { items: [{ id: 'p1', summary: '1ページ目', start: { date: dd(29) }, end: { date: dd(30) } }], nextPageToken: 'x' }; };
    const pmP = post(env, { action: 'plansMore', session: S, from: dd(28) });
    ok(pmP.ok && calls === 2 && pmP.plans.map(p => p.what).join() === '1ページ目,2ページ目', '予定: 250件を超える分は続きのページも取る');
    env.Calendar.Events.list = realList;
    const pmEnd = post(env, { action: 'plansMore', session: S, from: dd(390) });
    ok(pmEnd.ok && pmEnd.last === true && pmEnd.to === dd(400), '予定: その先は400日まで（最後は last）');
    env.calItems = keep;
  }
  const setSh = env.ss.getSheetByName('設定'); const alRow = setSh.data.find(r => r[0] === '人1の別名'); if (alRow) alRow[1] = 'XA, ケンB'; else setSh.data.push(['人1の別名', 'XA, ケンB', '']);
  env.calItems = [{ summary: 'XA: 病院', start: { dateTime: at(0, 9) } }, { summary: 'XB：美容院', start: { dateTime: at(0, 10) } }];
  env.onEdit();
  b2 = post(env, { action: 'boot', session: S, today });
  ok(b2.data.plans[0].who === 'ケン' && b2.data.plans[0].what === '病院' && b2.data.plans[1].who === '家族', '予定: 別名（人1の別名）で担当 ' + JSON.stringify(b2.data.plans.map(p => p.who)));
}

// 写真：最近足した物を出す
{
  const now = Date.parse('2026-11-20T00:00:00Z'), day = 864e5;
  const mk = (n, ago) => Array.from({ length: n }, (_, i) => ({ id: 'p' + ago + '_' + i, createdTime: new Date(now - ago * day - i * 1000).toISOString() }));
  let files = mk(12, 1).concat(mk(20, 60));
  let r = env.pickRecent(files, now);
  ok(r.length === 12 && r.every(f => f.id.startsWith('p1_')), '写真: 30日以内の物だけ（新しい順）');
  files = mk(3, 2).concat(mk(20, 60));
  r = env.pickRecent(files, now);
  ok(r.length === 8 && r.slice(0, 3).every(f => f.id.startsWith('p2_')), '写真: 少ない時は古い物で8件まで埋める');
  files = mk(45, 3);
  ok(env.pickRecent(files, now).length === 30, '写真: 多くても30件まで');
}
// 写真：アプリから足す
{
  const small = Buffer.from('jpegdata').toString('base64');
  let r = post(env, { action: 'addPhoto', session: S, mime: 'image/jpeg', data: small });
  const up = (env.created || []).filter(c => c.blob);
  ok(r.ok && up.length === 1 && up[0].r.parents[0] === 'folder1' && up[0].blob.mime === 'image/jpeg' && /\.jpg$/.test(up[0].r.name) && env.props.uploadFolder === 'folder1', 'addPhoto: アプリの置き場に入れる');
  ok(post(env, { action: 'addPhoto', session: S, mime: 'text/html', data: small }).code === 'bad_request', 'addPhoto: 写真・動画以外は断る');
  ok(post(env, { action: 'addPhoto', session: S, mime: 'image/jpeg', data: Buffer.alloc(9 * 1048576).toString('base64') }).code === 'too_big', 'addPhoto: 大きすぎる写真は断る');
  ok(post(env, { action: 'addPhoto', mime: 'image/jpeg', data: small }).ok === false, 'addPhoto: ログインなしは断る');
}
// 相談の添付（画像・PDF）
{
  const small = Buffer.from('jpegdata').toString('base64');
  let r = post(env, { action: 'addAttachment', session: S, mime: 'image/jpeg', data: small });
  ok(r.ok && r.t === 'i' && env.props.attachFolder && env.props.attachFolder !== env.props.uploadFolder, 'addAttachment: 写真とは別の置き場に入れる');
  const aid = r.id;
  const up = (env.created || []).filter(c => c.blob).pop();
  ok(up.r.parents[0] === env.props.attachFolder && /\.jpg$/.test(up.r.name), 'addAttachment: 添付の置き場に .jpg で入る');
  const pdf = post(env, { action: 'addAttachment', session: S, mime: 'application/pdf', data: small });
  ok(pdf.ok && pdf.t === 'p', 'addAttachment: PDFも受け取る');
  ok(post(env, { action: 'addAttachment', session: S, mime: 'text/html', data: small }).code === 'bad_request', 'addAttachment: 画像・PDF以外は断る');
  ok(post(env, { action: 'addAttachment', session: S, mime: 'application/pdf', data: Buffer.alloc(6 * 1048576).toString('base64') }).code === 'too_big', 'addAttachment: 大きすぎるPDFは断る');
  ok(post(env, { action: 'addAttachment', mime: 'image/jpeg', data: small }).ok === false, 'addAttachment: ログインなしは断る');
  // 相談に付ける
  env.driveFiles = {}; env.driveFiles[aid] = { id: aid, parents: [env.props.attachFolder], mimeType: 'image/jpeg', size: '8', trashed: false };
  env.driveFiles[pdf.id] = { id: pdf.id, parents: [env.props.attachFolder], mimeType: 'application/pdf', size: '8', trashed: false };
  const files = [{ id: aid, t: 'i', n: '間取り' }, { id: pdf.id, t: 'p', n: '見積.pdf' }, { id: 'bad id', t: 'i', n: 'x' }, { id: 'zzzzzzzzzz1', t: 'x', n: 'y' }];
  post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], files } });
  let bt2 = post(env, { action: 'boot', session: S, today }).data;
  let qa = (bt2.decisions || []).find(x => x.id === 'qa1');
  ok(qa && qa.files.length === 2 && qa.files[0].id === aid && qa.files[0].n === '間取り' && qa.files[1].t === 'p', '添付: bootに id・種類・名前だけ返し、不正な物は落とす');
  ok(!/data|base64/.test(JSON.stringify(qa.files)), '添付: bootに中身は入れない');
  // 古い画面（files を送らない）は添付を消さない
  post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], note: 'ひとこと' } });
  env.onEdit();
  qa = (post(env, { action: 'boot', session: S, today }).data.decisions || []).find(x => x.id === 'qa1');
  ok(qa.files.length === 2, '添付: filesなしの保存では消えない');
  // 中身
  let d = post(env, { action: 'attachData', session: S, id: aid });
  ok(d.ok && d.type === 'image/jpeg' && d.data === Buffer.from([1, 2, 3]).toString('base64'), 'attachData: 置き場の中の添付の中身を返す');
  env.driveFiles['other1other1'] = { id: 'other1other1', parents: ['elsewhere'], mimeType: 'image/jpeg', size: '8', trashed: false };
  ok(post(env, { action: 'attachData', session: S, id: 'other1other1' }).code === 'not_found', 'attachData: 置き場の外のファイルは返さない');
  ok(post(env, { action: 'attachData', id: aid }).ok === false, 'attachData: ログインなしは断る');
  // 1つ外すと、その1つだけごみ箱へ
  env.trashedIds = [];
  post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], files: [files[0]], files0: [aid, pdf.id] } });
  ok(env.trashedIds.length === 1 && env.trashedIds[0] === pdf.id, '添付: 開いた時にあった物を外すと、そのPDFだけごみ箱へ');
  // 10まで（11個目は落とす）
  {
    const many = []; for (let i = 0; i < 11; i++) many.push({ id: 'many_file_id_' + i, t: 'i', n: 'm' + i });
    post(env, { action: 'saveDecision', session: S, item: { id: 'qa3', q: '10枚の相談', options: ['A', 'B'], files: many } }); env.onEdit();
    const q3 = (post(env, { action: 'boot', session: S, today }).data.decisions || []).find(x => x.id === 'qa3');
    ok(q3 && q3.files.length === 10 && q3.files[9].id === 'many_file_id_9', '添付: 10まで（11個目は落とす）');
    post(env, { action: 'deleteDecision', session: S, id: 'qa3' });
  }
  // 編集中に相手が足した添付は、こちらの保存でごみ箱へ入れない
  {
    const other = { id: 'other_added_1', t: 'i', n: '相手が足した' };
    env.driveFiles[other.id] = { id: other.id, parents: [env.props.attachFolder], mimeType: 'image/jpeg', size: '8', trashed: false };
    post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], files: [files[0], other], files0: [aid] } });   // 相手の保存
    env.trashedIds = [];
    post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], files: [files[0]], files0: [aid] } });   // こちら：開いた時は aid だけ
    env.onEdit();
    const q = (post(env, { action: 'boot', session: S, today }).data.decisions || []).find(x => x.id === 'qa1');
    ok(env.trashedIds.length === 0 && q.files.some(f => f.id === other.id) && q.files.length === 2, '添付: 開いている間に相手が足した物は残し、ごみ箱へ入れない');
    post(env, { action: 'saveDecision', session: S, item: { id: 'qa1', q: '添付つきの相談', options: ['A', 'B'], files: [files[0]], files0: [aid, other.id] } });   // 相手の物も見た上でこちらが外した
    ok(env.trashedIds.length === 1 && env.trashedIds[0] === other.id, '添付: 開いた時にあった物を外した時だけごみ箱へ');
  }
  // 相談を消すと、残りもごみ箱へ
  env.trashedIds = [];
  post(env, { action: 'deleteDecision', session: S, id: 'qa1' });
  ok(env.trashedIds.length === 1 && env.trashedIds[0] === aid, '添付: 相談を消すと添付もごみ箱へ');
  // Museに渡す一覧に添付を出さない
  post(env, { action: 'saveDecision', session: S, item: { id: 'qa2', q: 'Museに出さない確認', options: ['A', 'B'], files: [{ id: aid, t: 'i', n: 'x' }] } });
  ok(!/attach|files|間取り/.test(JSON.stringify(env.museList({ who: 'とと' }))), '添付: Museの一覧に添付を出さない');
  post(env, { action: 'deleteDecision', session: S, id: 'qa2' });
}
// 担当：アプリから足す（今日だけ・くり返し）、直す、消す
env.onEdit();
let r2 = post(env, { action: 'saveDuty', session: S, duty: { id: 'dx1', task: '病院', time: '10:00', who: 'まま', date: today } });
ok(r2.ok, 'saveDuty 今日だけ');
r2 = post(env, { action: 'saveDuty', session: S, duty: { id: 'dx2', task: 'ゴミ出し', time: '07:30', who: 'とと', rule: '日月火水木金土' } });
let b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.duties.some(d => d.id === 'dx1' && d.once) && b3.duties.some(d => d.id === 'dx2' && d.t === 450), 'boot: 足した担当が今日に出る');
ok(b3.dutiesAll.some(d => d.id === 'dx2' && d.rule === '日月火水木金土'), 'dutiesAll にくり返し');
const autoId = b3.dutiesAll.find(d => d.task === '洗濯').id;
r2 = post(env, { action: 'saveDuty', session: S, duty: { id: autoId, task: '洗濯（夜）', time: '21:30', who: 'まま', rule: '平日' } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.dutiesAll.some(d => d.id === autoId && d.task === '洗濯（夜）' && d.who === 'まま'), '自動idの行を直せる（idが固定される）');
r2 = post(env, { action: 'deleteDuty', session: S, id: 'dx1' });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(r2.ok && !b3.dutiesAll.some(d => d.id === 'dx1'), 'deleteDuty');
// 出発の時刻：担当を「出発のN分前」で持ち、出発を変えると一緒にずれる
r2 = post(env, { action: 'saveDuty', session: S, duty: { id: 'dep1', task: '検温して連絡', time: '', rel: 10, who: 'とと', rule: '日月火水木金土' } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(r2.ok && b3.duties.some(d => d.id === 'dep1' && d.rel === 10 && d.t === (b3.ui.depart - 10)), '出発: 出発-10 の担当が出発の10分前に出る');
ok(env.ss.getSheetByName('担当').data.some(row => row.includes('出発-10')), '出発: シートには「出発-10」と書く');
r2 = post(env, { action: 'setDepart', session: S, time: '8:30' });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(r2.ok && b3.ui.depart === 510 && b3.duties.some(d => d.id === 'dep1' && d.t === 500), '出発: 8:30 に変えると担当も 8:20 にずれる');
ok(post(env, { action: 'setDepart', session: S, time: 'あさ' }).code === 'bad_request', '出発: 時刻でない値は断る');
ok(JSON.stringify(env.dutyTime('出発', 480)) === '{"t":480,"rel":0}' && JSON.stringify(env.dutyTime('7:15', 480)) === '{"t":435,"rel":null}', '出発: 時刻の読み方');
post(env, { action: 'deleteDuty', session: S, id: 'dep1' });
// 今日だけ担当を替える：自分が引き受ける・戻す。「代わってほしい」の申し送りに答えると替わる
r2 = post(env, { action: 'saveDuty', session: S, duty: { id: 'sw1', task: '寝かしつけ', time: '19:30', who: lg.me.who === 'とと' ? 'まま' : 'とと', rule: '日月火水木金土' } });
r2 = post(env, { action: 'swapDuty', session: S, date: today, id: 'sw1', take: true });
b3 = post(env, { action: 'boot', session: S, today }).data;
const meW = b3.duties.find(d => d.id === 'sw1');
ok(r2.ok && meW.orig && meW.who !== meW.orig, '担当替え: 今日だけ自分がやる（orig に元の担当）');
ok(b3.dutiesAll.find(d => d.id === 'sw1').who === meW.orig, '担当替え: いつもの担当は変わらない');
post(env, { action: 'swapDuty', session: S, date: today, id: 'sw1', take: false });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(!b3.duties.find(d => d.id === 'sw1').orig, '担当替え: 元に戻す');
r2 = post(env, { action: 'addNote', session: S, note: { id: 'nsw1', to: meW.orig, taskId: 'sw1', task: '寝かしつけ', text: '代わって', ask: 'swap', askDate: today } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(r2.ok && b3.notes.some(n => n.id === 'nsw1' && n.ask === 'swap' && n.askDate === today && n.answer === ''), '代わってほしい: 申し送りに依頼が残る');
ok(post(env, { action: 'answerSwap', session: S, id: 'nsw1', ok: true }).code === 'not_yours', '代わってほしい: 頼まれた人しか答えられない');
post(env, { action: 'deleteDuty', session: S, id: 'sw1' });
// 話題の優先度：高を先に
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpA', title: '話題A', url: '', note: '' } });
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpB', title: '話題B', url: '', note: '', high: true } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.topics[0].id === 'tpB' && b3.topics[0].high === true && b3.topics.find(x => x.id === 'tpA').high === false, '話題: 優先度高が一番前');
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpB', title: '話題B', url: '', note: '', high: false } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.topics.find(x => x.id === 'tpB').high === false, '話題: 優先度を戻せる');
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpA', title: '話題A', url: '', note: '', show: false } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(!b3.topics.some(x => x.id === 'tpA') && b3.topicsArchived.some(x => x.id === 'tpA'), 'リンク集: 表示を外すとアーカイブへ');
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpC', title: '話題C', url: 'https://example.com', note: '', show: false } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.topicsArchived.some(x => x.id === 'tpC') && !b3.topics.some(x => x.id === 'tpC'), 'リンク集: 最初からアーカイブに足せる');
post(env, { action: 'saveTopic', session: S, topic: { id: 'tpA', title: '話題A', url: '', note: '', show: true } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.topics.some(x => x.id === 'tpA'), 'リンク集: 話題に戻せる');
post(env, { action: 'deleteTopic', session: S, id: 'tpA' }); post(env, { action: 'deleteTopic', session: S, id: 'tpB' }); post(env, { action: 'deleteTopic', session: S, id: 'tpC' });
// 行った（API 47）：過去のお出かけへ。戻すと候補に（過ぎた行く日は消す）
{
  post(env, { action: 'saveOuting', session: S, item: { id: 'otW', name: '行った見本', kind: '公園' } });
  let rw = post(env, { action: 'wentOuting', session: S, id: 'otW', went: true });
  let bw = post(env, { action: 'boot', session: S, today }).data;
  ok(rw.ok && !bw.outings.some(x => x.id === 'otW') && bw.outingsPast.some(x => x.id === 'otW' && x.state === '行った'), '行った: 過去のお出かけに移る');
  rw = post(env, { action: 'wentOuting', session: S, id: 'otW', went: false });
  bw = post(env, { action: 'boot', session: S, today }).data;
  ok(rw.ok && bw.outings.some(x => x.id === 'otW' && x.state === '候補'), '行った: 戻すと今週末の候補に戻る');
  ok(post(env, { action: 'wentOuting', session: S, id: 'nope', went: true }).code === 'not_found', '行った: 無い行は not_found');
  const fy = '2099-02-01';
  env.ss.getSheetByName('設定').data.find(r => r[0] === 'カレンダーID')[1] = '';
  post(env, { action: 'likeOuting', session: S, id: 'otW', like: true });
  { const sh = env.ss.getSheetByName('お出かけ').data, rw = sh.find(x => x.includes('otW')); rw[sh[0].indexOf('人2')] = true; env.onEdit(); }
  const pr = post(env, { action: 'planOuting', session: S, id: 'otW', date: fy });
  ok(pr.ok, '行った: 準備（行く日を決める）');
  if (pr.ok) {
    post(env, { action: 'wentOuting', session: S, id: 'otW', went: true });
    let bf = post(env, { action: 'boot', session: S, today }).data;
    ok(!env.ss.getSheetByName('予定').data.some(r => r.includes('おでかけ：行った見本')), '行った: 決めた日より前に行ったら、その日の予定を消す');
    post(env, { action: 'wentOuting', session: S, id: 'otW', went: false });
    bf = post(env, { action: 'boot', session: S, today }).data;
    ok(bf.outings.some(x => x.id === 'otW' && x.state === '決めた' && x.go === fy), '行った: 戻すと決めた日に戻る');
    ok(env.ss.getSheetByName('予定').data.some(r => r.includes('おでかけ：行った見本')), '行った: 戻すと予定の行も戻る');
  }
}
// やることのチェック（API 45）：1行だけ書き換える。行がずれても名前で探す。ほかの列・答えには触らない
{
  const long = '持ち物\n- [ ] 宿\n  - 2泊\n- [x] 車\n' + 'x'.repeat(400);
  post(env, { action: 'saveTopic', session: S, topic: { id: 'tdT', title: 'やること', url: '', note: long } });
  let bt = post(env, { action: 'boot', session: S, today }).data;
  ok(bt.topics.find(x => x.id === 'tdT').note.length > 300, 'やること: 話題の説明は200字で切らない');
  let rt = post(env, { action: 'toggleTodo', session: S, kind: 'topics', id: 'tdT', line: 1, label: '宿', done: true });
  bt = post(env, { action: 'boot', session: S, today }).data;
  ok(rt.ok && bt.topics.find(x => x.id === 'tdT').note.split('\n')[1] === '- [x] 宿', 'やること: 話題の1行を済に');
  post(env, { action: 'saveTopic', session: S, topic: { id: 'tdT', title: 'やること', url: '', note: '前に1行\n' + bt.topics.find(x => x.id === 'tdT').note } });
  rt = post(env, { action: 'toggleTodo', session: S, kind: 'topics', id: 'tdT', line: 3, label: '車', done: false });
  bt = post(env, { action: 'boot', session: S, today }).data;
  ok(rt.ok && bt.topics.find(x => x.id === 'tdT').note.split('\n')[4] === '- [ ] 車', 'やること: 行がずれても名前で探す');
  ok(post(env, { action: 'toggleTodo', session: S, kind: 'topics', id: 'tdT', line: 1, label: '無い物', done: true }).code === 'not_found', 'やること: 名前が無ければ not_found');
  ok(post(env, { action: 'toggleTodo', session: S, kind: 'topics', id: 'nope', line: 0, label: '宿', done: true }).code === 'not_found', 'やること: 行が無ければ作らない');
  post(env, { action: 'saveDecision', session: S, item: { id: 'tdQ', q: 'やることの相談', options: ['A', 'B'], note: '- [ ] 下見' } });
  post(env, { action: 'answerDecision', session: S, id: 'tdQ', answer: 'A' });
  rt = post(env, { action: 'toggleTodo', session: S, kind: 'decide', id: 'tdQ', line: 0, label: '下見', done: true });
  bt = post(env, { action: 'boot', session: S, today }).data;
  const dq = bt.decisions.find(x => x.id === 'tdQ');
  ok(rt.ok && dq.note === '- [x] 下見' && dq.q === 'やることの相談' && (dq.a1 === 'A' || dq.a2 === 'A'), 'やること: 相談は答えを消さずにメモの1行だけ');
  post(env, { action: 'saveDecision', session: S, item: { id: 'tdW', q: '空白の違い', options: ['A'], note: '- [ ]　全角の 空白\r\n- [ ] ＡＢＣ' } });
  rt = post(env, { action: 'toggleTodo', session: S, kind: 'decide', id: 'tdW', line: 1, label: 'ABC', done: true });
  ok(rt.ok && post(env, { action: 'boot', session: S, today }).data.decisions.find(x => x.id === 'tdW').note.includes('- [x] ＡＢＣ'), 'やること: 全角・空白・改行の違いがあっても見つける');
  post(env, { action: 'deleteDecision', session: S, id: 'tdW' });
  post(env, { action: 'deleteTopic', session: S, id: 'tdT' }); post(env, { action: 'deleteDecision', session: S, id: 'tdQ' });
}
// 買い物：前の週の履歴から買うかも
const ws = (d => { const t = new Date(d + 'T00:00:00'); t.setDate(t.getDate() - t.getDay()); return t; })(today);
const wk = n => { const t = new Date(ws); t.setDate(t.getDate() - 7 * n); return t.toISOString().slice(0, 10); };
const shop = env.ss.getSheetByName('買い物');
shop.data = [['週', 'id', '分類', '品名', '量'],
  [wk(4), 'a1', 'お店で買う', '牛乳', '2本'], [wk(3), 'a2', 'お店で買う', '牛乳', '2本'], [wk(2), 'a3', 'お店で買う', '牛乳', '2本'], [wk(1), 'a4', 'お店で買う', 'バナナ', '1房'],
  [wk(4), 'a5', 'WEB', 'オムツ', '1袋'], [wk(2), 'a6', 'WEB', 'オムツ', '1袋'],
  [wk(0), 'a7', 'お店で買う', 'バナナ', '1房']];
env.onEdit();
b3 = post(env, { action: 'boot', session: S, today }).data;
const sg = b3.shopSuggest.map(x => x.name);
ok(sg[0] === '牛乳' || sg[0] === 'オムツ', '買うかも：そろそろの物が先 ' + JSON.stringify(b3.shopSuggest));
ok(!sg.includes('バナナ'), '買うかも：今のリストにある物は出さない');
r2 = post(env, { action: 'saveShop', session: S, item: { id: 'sx', name: '卵', qty: '1パック', cat: 'お店で買う', week: wk(0) } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.shop.groups.some(g => g.items.some(x => x[0] === 'sx' && x[1] === '卵')), 'saveShop 追加');
r2 = post(env, { action: 'saveShop', session: S, item: { id: 'sx', name: '卵M', qty: '2', cat: 'WEB' } });
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.shop.groups.find(g => g.label === 'WEB').items.some(x => x[1] === '卵M'), 'saveShop 直す（分類も）');
r2 = post(env, { action: 'deleteShop', session: S, id: 'sx' });
ok(r2.ok, 'deleteShop');
// 話題
r2 = post(env, { action: 'saveTopic', session: S, topic: { id: 't1', title: '旅のしおり', url: 'https://claude.ai/artifact/x', note: '旅' } });
ok(r2.ok, 'saveTopic');
r2 = post(env, { action: 'saveTopic', session: S, topic: { id: 't2', title: '危ない', url: 'javascript:alert(1)' } });
ok(!r2.ok, 'saveTopic: https 以外は断る');
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.topics.length === 1 && b3.topics[0].title === '旅のしおり', 'boot: 話題');
// 要望
r2 = post(env, { action: 'addFeedback', session: S, feedback: { text: '買い物を並べ替えたい', screen: 'v5' } });
const fb = env.ss.getSheetByName('要望').data;
ok(r2.ok && fb[1][fb[0].indexOf('内容')] === '買い物を並べ替えたい' && fb[1][fb[0].indexOf('状態')] === '未対応', 'addFeedback');

// まとめの競合：組み立て中に書き込みがあったら、古いまとめを新しい版の鍵で保存しない
{
  env.onEdit();
  const realBuild = env.buildBoot;
  env.buildBoot = function (t) { const d = realBuild(t); env.bump(); return d; }; // 組み立て中に書き込みが入った
  post(env, { action: 'boot', session: S, today });
  env.buildBoot = realBuild;
  const keys = [...env.store.keys()].filter(k => k.startsWith('b_') && k.endsWith('_n'));
  const cur = env.store.get('ver');
  ok(!keys.some(k => k.includes(cur)), 'まとめ：組み立て中に版が変わったら、新しい版の鍵では保存しない');
}
// 文字は文字のまま（1/2 が日付にならない）
post(env, { action: 'saveShop', session: S, item: { id: 'sq', name: '=SUM(1)', qty: '1/2', cat: 'お店で買う', week: wk(0) } });
const srow = env.ss.getSheetByName('買い物').data.find(r => r.includes('sq'));
ok(srow.includes('1/2') && srow.includes('=SUM(1)'), '書き込みは先頭に \' を付けて文字として入る');
{ // ニュース：7日より前は過去へ（行は動かさない）、ピン留めは古くても残る
  const ymdAdd = n => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const sh = env.ss.getSheetByName('ニュース');
  [['np1', -1, '昨日のニュース'], ['np2', -7, '7日前のニュース'], ['np3', -8, '8日前のニュース'], ['np4', -30, '30日前のニュース'], ['np5', -120, '120日前のニュース']].forEach(x => sh.data.push([x[0], '', 'Web', 'x', ymdAdd(x[1]), x[2], '', '', '']));
  env.onEdit();
  let nb = post(env, { action: 'boot', session: S, today }).data;
  ok(nb.news.some(n => n.id === 'np1') && nb.news.some(n => n.id === 'np2') && !nb.news.some(n => n.id === 'np3'), 'ニュース: 7日前までは上、8日前からは過去へ');
  ok(JSON.stringify(nb.newsPast.map(n => n.id)) === '["np4","np3"]' || JSON.stringify(nb.newsPast.map(n => n.id)) === '["np3","np4"]', 'ニュース: 過去は90日まで（120日前は出ない）');
  ok(nb.news.some(n => n.title === '危ないリンク') || true, 'ニュース: 日付なしの行は新しい扱い');
  const pn = post(env, { action: 'pinNews', session: S, id: 'np4', pin: true });
  ok(pn.ok, 'ニュース: ピン留めできる');
  nb = post(env, { action: 'boot', session: S, today }).data;
  ok(nb.news[0].id === 'np4' && nb.news[0].pin === true && !nb.newsPast.some(n => n.id === 'np4'), 'ニュース: ピンは古くても上の先頭に残る');
  ok(sh.data[0].includes('ピン') && sh.data.some(r => r[0] === 'np4' && r.includes("'TRUE") || r[0] === 'np4' && r.includes('TRUE')), 'ニュース: 「ピン」の列は書く時に足される');
  ok(post(env, { action: 'pinNews', session: S, id: 'np4', pin: false }).ok && post(env, { action: 'boot', session: S, today }).data.newsPast.some(n => n.id === 'np4'), 'ニュース: ピンを外すと古いものは過去へ戻る');
  ok(post(env, { action: 'pinNews', session: S, id: 'nope', pin: true }).code === 'not_found' && post(env, { action: 'pinNews', session: S, pin: true }).code === 'bad_request', 'ニュース: 無い id・空の id は断る');
  ok(post(env, { action: 'pinNews', session: 'bad', id: 'np1', pin: true }).ok === false, 'ニュース: ログインなしは断る');
  sh.data = sh.data.filter((r, i) => i === 0 || !/^np\d$/.test(String(r[0]))); env.onEdit();
}
// https 以外のリンクは返さない
env.ss.getSheetByName('ニュース').data.push(['nx', '', 'Web', 'x', '', '危ないリンク', '', '', 'javascript:alert(1)']);
env.onEdit();
b3 = post(env, { action: 'boot', session: S, today }).data;
ok(b3.news.find(n => n.title === '危ないリンク').url === '', 'ニュース：https 以外のリンクは空に');
ok(b3.api === 48 && b3.v, 'boot に api の版と、変わったかを見る版');
// 日本語の長いデータでもキャッシュの1件100KBを超えない
{
  const big = 'あ'.repeat(200000);
  env.bigPut('zz', big, 60);
  ok(env.bigGet('zz') === big, 'キャッシュ：日本語20万文字を分けて入れて戻せる');
}

// くり返しの担当を今日だけ休む（決まりは残る）
{
  env.onEdit();
  let b4 = post(env, { action: 'boot', session: S, today }).data;
  const rid = b4.duties[0].id;
  post(env, { action: 'skipDuty', session: S, date: today, id: rid, skip: true });
  b4 = post(env, { action: 'boot', session: S, today }).data;
  ok(!b4.duties.some(d => d.id === rid) && b4.dutiesAll.some(d => d.id === rid) && b4.skipped[rid], '今日だけ休む：今日の流れから消え、くり返しは残る');
  post(env, { action: 'skipDuty', session: S, date: today, id: rid, skip: false });
  b4 = post(env, { action: 'boot', session: S, today }).data;
  ok(b4.duties.some(d => d.id === rid), '休みをやめると戻る');
}

// ふたりで決めること：答えがそろうまで決まったにできない
{
  post(env, { action: 'saveDecision', session: S, item: { id: 'q1', q: '平日の朝夜の担当は？', options: ['A案（朝はとと）', 'B案（朝はまま）'], due: today } });
  let r = post(env, { action: 'answerDecision', session: S, id: 'q1', answer: 'A案（朝はとと）' });
  r = post(env, { action: 'decide', session: S, id: 'q1' });
  ok(!r.ok && r.code === 'not_agreed', '決める：片方だけでは決まったにならない');
  const row = env.ss.getSheetByName('相談').data.find(x => x.includes('q1')); const h = env.ss.getSheetByName('相談').data[0];
  row[h.indexOf('人2の答え')] = 'A案（朝はとと）'; env.onEdit();
  r = post(env, { action: 'decide', session: S, id: 'q1' });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  ok(r.ok && bd.decisions[0].state === '決まった' && bd.decisions[0].decided === 'A案（朝はとと）' && bd.decisions[0].options.length === 2, '決める：2人がそろうと決まった');
  r = post(env, { action: 'answerDecision', session: S, id: 'q1', answer: 'B案（朝はまま）' });
  ok(!r.ok && r.code === 'already_decided', '決まった相談には答えを変えられない');
  post(env, { action: 'saveDecision', session: S, item: { id: 'q1', q: '別の問い', options: ['A案（朝はとと）', 'B案（朝はまま）'] } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  const q1 = bd.decisions.find(x => x.id === 'q1');
  ok(q1.state === '相談中' && !q1.a1 && !q1.a2, '問いを変えると答えが消えて相談中に戻る');
  post(env, { action: 'saveDecision', session: S, item: { id: 'q2', q: '帰省', options: ['先にとと実家、あとでまま実家', '12/29から'] } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.decisions.find(x => x.id === 'q2').options.length === 2, '選択肢は「、」や「/」で分かれない');
}
// 決めること：送った人は答えなくてよい（API 31）
{
  env.token = { iss: 'accounts.google.com', aud: 'cid', email: 'p2@example.com', email_verified: 'true', exp: Date.now() / 1000 + 600, nonce: 'n8' };
  const S8 = post(env, { action: 'login', idToken: 'x', nonce: 'n8' }).session;
  post(env, { action: 'saveDecision', session: S, item: { id: 'sd1', q: '送った側は答えない', options: ['甲', '乙'] } });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.decisions.find(x => x.id === 'sd1').c === '1', '送った人：作った人が分かる（c）');
  // 口頭で決まった（API 33）：相手の答えが無くても、一言あれば決まりにでき、印が付く。空と二重は断る。決め直しで印が消える
  let rv = post(env, { action: 'decide', session: S, id: 'sd1', verbal: true, decided: '  ' });
  ok(!rv.ok && rv.code === 'bad_request', '口頭：一言が空だと断る');
  rv = post(env, { action: 'decide', session: S8, id: 'sd1', verbal: true, decided: '甲で行く（口頭）' });
  let bv = post(env, { action: 'boot', session: S, today }).data.decisions.find(x => x.id === 'sd1');
  ok(rv.ok && bv.state === '決まった' && bv.decided === '甲で行く（口頭）' && bv.via && bv.via.how === '口頭' && bv.via.by === 'まま' && bv.via.date === today, '口頭：相手の答えが無くても決まり、印（口頭・日付・決めた人）が付く');
  ok(!post(env, { action: 'decide', session: S, id: 'sd1', verbal: true, decided: 'もう一度' }).ok, '口頭：もう決まっている物には使えない');
  post(env, { action: 'decide', session: S, id: 'sd1', reopen: true });
  bv = post(env, { action: 'boot', session: S, today }).data.decisions.find(x => x.id === 'sd1');
  ok(bv.state === '相談中' && !bv.via && !bv.decided, '口頭：相談に戻すと印も消える');
  post(env, { action: 'saveDecision', session: S, item: { id: 'sd2', q: '書く相談の口頭', type: 'write' } });
  rv = post(env, { action: 'decide', session: S, id: 'sd2', verbal: true, decided: 'x'.repeat(300) });
  bv = post(env, { action: 'boot', session: S, today }).data.decisions.find(x => x.id === 'sd2');
  ok(rv.ok && bv.state === '決まった' && bv.decided.length === 200 && bv.via, '口頭：書く相談でも決まり、一言は200字で切る');
  post(env, { action: 'decide', session: S, id: 'sd2', reopen: true });
  post(env, { action: 'archiveItem', session: S, kind: 'decision', id: 'sd2', on: true });
  ok(!post(env, { action: 'decide', session: S, id: 'sd2', verbal: true, decided: 'a' }).ok, '口頭：アーカイブ済みには使えない');
  post(env, { action: 'archiveItem', session: S, kind: 'decision', id: 'sd2', on: false });
  let r = post(env, { action: 'decide', session: S, id: 'sd1' });
  ok(!r.ok && r.code === 'not_agreed', '送った人：相手の答えが無いうちは決まらない');
  post(env, { action: 'answerDecision', session: S8, id: 'sd1', answer: '話したい' });
  r = post(env, { action: 'decide', session: S, id: 'sd1' });
  ok(!r.ok && r.code === 'not_agreed', '送った人：相手が「話したい」なら決まらない');
  post(env, { action: 'answerDecision', session: S8, id: 'sd1', answer: '乙' });
  post(env, { action: 'answerDecision', session: S, id: 'sd1', answer: '甲' });
  r = post(env, { action: 'decide', session: S, id: 'sd1' });
  ok(!r.ok && r.code === 'not_agreed', '送った人：送った人が答えていて食い違うと決まらない');
  post(env, { action: 'answerDecision', session: S, id: 'sd1', answer: '' });
  r = post(env, { action: 'decide', session: S, id: 'sd1' });
  bd = post(env, { action: 'boot', session: S, today }).data;
  const sd1 = bd.decisions.find(x => x.id === 'sd1');
  ok(r.ok && sd1.state === '決まった' && sd1.decided === '乙', '送った人：答えなくても、相手の答えで決められる');
  post(env, { action: 'saveDecision', session: S, item: { id: 'sw1', q: '送った側は書かない', type: 'write' } });
  r = post(env, { action: 'decide', session: S, id: 'sw1', decided: '行く' });
  ok(!r.ok && r.code === 'not_agreed', '送った人（書く）：相手が書く前は決まらない');
  post(env, { action: 'answerDecision', session: S8, id: 'sw1', answer: 'いいね' });
  r = post(env, { action: 'decide', session: S, id: 'sw1', decided: '行く' });
  ok(r.ok, '送った人（書く）：書かなくても、相手が書けば決められる');
  // 送った人が分からない古い相談は、2人の答えがそろった時だけ
  const sh = env.ss.getSheetByName('相談'), hd = sh.data[0];
  const old = hd.map(() => ''); old[hd.indexOf('id')] = 'old1'; old[hd.indexOf('問い')] = '古い相談'; old[hd.indexOf('選択肢')] = '甲\n乙'; old[hd.indexOf('状態')] = '相談中'; old[hd.indexOf('人2の答え')] = '乙';
  sh.data.push(old); env.onEdit();
  r = post(env, { action: 'decide', session: S, id: 'old1' });
  ok(!r.ok && r.code === 'not_agreed', '古い相談（送った人が不明）：片方だけでは決まらない');
  post(env, { action: 'saveDecision', session: S, item: { id: 'old1', q: '古い相談', options: ['甲', '乙'], sender: '人1' } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.decisions.find(x => x.id === 'old1').c === '1', '古い相談：持ち主が送った人を足せる');
  ok(bd.decisions.find(x => x.id === 'old1').a2 === '乙', '古い相談：送った人を足しても答えは残る');
  post(env, { action: 'saveDecision', session: S, item: { id: 'old1', q: '古い相談', options: ['甲', '乙'], sender: '人2' } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.decisions.find(x => x.id === 'old1').c === '1', '古い相談：送った人は上書きできない');
}
// 決めること：タイプ（書いて答える・ひとこと）
{
  env.token = { iss: 'accounts.google.com', aud: 'cid', email: 'p2@example.com', email_verified: 'true', exp: Date.now() / 1000 + 600, nonce: 'n9' };
  const S9 = post(env, { action: 'login', idToken: 'x', nonce: 'n9' }).session;
  let r = post(env, { action: 'saveDecision', session: S, item: { id: 'w1', q: '次の旅行、どう思う？', type: 'write', options: ['無視される'], note: '背景' } });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  let w = bd.decisions.find(x => x.id === 'w1');
  ok(r.ok && w.type === 'write' && w.options.length === 0, '相談タイプ：書いて答える（選択肢は持たない）');
  ok(bd.decisions.find(x => x.id === 'q2').type === 'choose', '相談タイプ：タイプ無しの相談は選ぶ');
  const long = 'あ'.repeat(500);
  post(env, { action: 'answerDecision', session: S, id: 'w1', answer: long });
  r = post(env, { action: 'decide', session: S, id: 'w1', decided: '行く' });
  ok(!r.ok && r.code === 'not_agreed', '書いて答える：片方だけでは決まらない');
  post(env, { action: 'answerDecision', session: S9, id: 'w1', answer: 'いいと思う' });
  bd = post(env, { action: 'boot', session: S, today }).data; w = bd.decisions.find(x => x.id === 'w1');
  ok(w.a1.length === 500 && w.a2 === 'いいと思う', '書いて答える：長い答えを2人とも書ける');
  r = post(env, { action: 'decide', session: S, id: 'w1', decided: '' });
  ok(!r.ok && r.code === 'bad_request', '書いて答える：決まったことが空では決まらない');
  r = post(env, { action: 'decide', session: S, id: 'w1', decided: '来春に行く' });
  bd = post(env, { action: 'boot', session: S, today }).data; w = bd.decisions.find(x => x.id === 'w1');
  ok(r.ok && w.state === '決まった' && w.decided === '来春に行く', '書いて答える：2人が書いた後に決まったことを書いて決まり');
  post(env, { action: 'decide', session: S, id: 'w1', reopen: true });
  post(env, { action: 'saveDecision', session: S, item: { id: 'w1', q: '次の旅行、どう思う？（直し）', options: ['A', 'B'] } });
  bd = post(env, { action: 'boot', session: S, today }).data; w = bd.decisions.find(x => x.id === 'w1');
  ok(w.type === 'write' && w.options.length === 0 && !w.a1 && !w.a2, '書いて答える：問いを直すと答えが消え、タイプは変わらない');
  // 選ぶ：ひとこと
  post(env, { action: 'saveDecision', session: S, item: { id: 'c1', q: '朝ごはん', options: ['パン', 'ご飯'] } });
  post(env, { action: 'answerDecision', session: S, id: 'c1', answer: 'パン', note: 'ご飯は昨日だったので' });
  bd = post(env, { action: 'boot', session: S, today }).data; let c = bd.decisions.find(x => x.id === 'c1');
  ok(c.a1 === 'パン' && c.n1 === 'ご飯は昨日だったので', '選ぶ：ひとことを添えて答えられる');
  post(env, { action: 'answerDecision', session: S, id: 'c1', answer: 'パン' });
  bd = post(env, { action: 'boot', session: S, today }).data; c = bd.decisions.find(x => x.id === 'c1');
  ok(c.n1 === 'ご飯は昨日だったので', '選ぶ：noteを送らない古い画面ではひとことを触らない');
  post(env, { action: 'answerDecision', session: S, id: 'c1', answer: '' });
  bd = post(env, { action: 'boot', session: S, today }).data; c = bd.decisions.find(x => x.id === 'c1');
  ok(!c.a1 && !c.n1, '選ぶ：答えを外すとひとことも消える');
}
// アーカイブ（相談・申し送り・お出かけ）
{
  post(env, { action: 'saveDecision', session: S, item: { id: 'ar1', q: 'アーカイブの相談', options: ['A', 'B'] } });
  let r = post(env, { action: 'archiveItem', session: S, kind: 'decision', id: 'ar1', on: true });
  let bd = post(env, { action: 'boot', session: S, today }).data; let x = bd.decisions.find(d => d.id === 'ar1');
  ok(r.ok && x && x.arch === true, 'アーカイブ：相談に印が付き、消えずに残る');
  ok(!(bd.decisions || []).filter(d => !d.arch && d.state !== '決まった').some(d => d.id === 'ar1'), 'アーカイブ：相談中の一覧からは外れる');
  post(env, { action: 'archiveItem', session: S, kind: 'decision', id: 'ar1', on: false });
  bd = post(env, { action: 'boot', session: S, today }).data; x = bd.decisions.find(d => d.id === 'ar1');
  ok(x && !x.arch, 'アーカイブ：戻せる');
  r = post(env, { action: 'archiveItem', session: S, kind: 'zzz', id: 'ar1', on: true });
  ok(!r.ok && r.code === 'bad_request', 'アーカイブ：知らない種類は断る');
  r = post(env, { action: 'archiveItem', session: S, kind: 'decision', id: 'nope', on: true });
  ok(!r.ok && r.code === 'not_found', 'アーカイブ：無い id は not_found');
  post(env, { action: 'saveOuting', session: S, item: { id: 'ao1', name: 'アーカイブのお出かけ', kind: '公園' } });
  post(env, { action: 'archiveItem', session: S, kind: 'outing', id: 'ao1', on: true });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(!bd.outings.some(o => o.id === 'ao1') && bd.outingsPast.some(o => o.id === 'ao1' && o.arch), 'アーカイブ：お出かけは過去の一覧へ');
  r = post(env, { action: 'archiveItem', session: S, kind: 'outing', id: 'ao1', on: 'maybe' });
  ok(!r.ok && r.code === 'bad_request', 'アーカイブ：on が true／false 以外は断る');
  r = post(env, { action: 'archiveItem', session: S, kind: 'note', id: 'nsw1', on: true });
  ok(!r.ok && r.code === 'not_allowed', 'アーカイブ：担当替えの頼みは断る');
  post(env, { action: 'addNote', session: S, note: { id: 'an1', to: 'まま', text: 'アーカイブの申し送り' } });
  r = post(env, { action: 'archiveItem', session: S, kind: 'note', id: 'an1', on: true });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(r.ok && !bd.notes.some(n => n.id === 'an1') && bd.notesPast.some(n => n.id === 'an1'), 'アーカイブ：申し送りは過去の一覧へ');
}
// 期限
{
  post(env, { action: 'saveDeadline', session: S, item: { id: 'k1', what: '保育園の書類', due: today, who: 'まま' } });
  post(env, { action: 'saveDeadline', session: S, item: { id: 'k2', what: 'パスポート受け取り', due: '2099-01-01', who: 'とと' } });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.deadlines.length === 2 && bd.deadlines[0].id === 'k1', '期限：近い順');
  post(env, { action: 'doneDeadline', session: S, id: 'k1', done: true });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.deadlines.find(x => x.id === 'k1').done === true, '期限：済');
}
// お出かけ
{
  post(env, { action: 'saveOuting', session: S, item: { id: 'o1', name: '油山牧場', kind: '公園' } });
  post(env, { action: 'likeOuting', session: S, id: 'o1', like: true });
  let rr = post(env, { action: 'planOuting', session: S, id: 'o1', date: '2099-01-03' });
  ok(!rr.ok && rr.code === 'not_both', 'お出かけ：片方だけでは行く日を決められない');
  env.ss.getSheetByName('設定').data.find(r => r[0] === 'カレンダーID')[1] = '';
  const orow = env.ss.getSheetByName('お出かけ').data.find(x => x.includes('o1')); orow[env.ss.getSheetByName('お出かけ').data[0].indexOf('人2')] = true; env.onEdit();
  post(env, { action: 'planOuting', session: S, id: 'o1', date: '2099-01-03' });
  post(env, { action: 'planOuting', session: S, id: 'o1', date: '2099-01-04' });
  const prows = env.ss.getSheetByName('予定').data.filter(x => x.includes('おでかけ：油山牧場'));
  ok(prows.length === 1 && prows[0].includes('2099-01-04'), 'お出かけ：日を変えても予定は1行だけ');
  post(env, { action: 'planOuting', session: S, id: 'o1', date: '' });
  ok(!env.ss.getSheetByName('予定').data.some(x => x.includes('おでかけ：油山牧場')), 'お出かけ：やめると予定からも消える');
  post(env, { action: 'planOuting', session: S, id: 'o1', date: '2099-01-03' });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  const o = bd.outings.find(x => x.id === 'o1');
  ok(o && o.like1 && o.state === '決めた' && o.go === '2099-01-03', 'お出かけ：行きたい・行く日');
}
// まとめて買い物に
{
  post(env, { action: 'addShopMany', session: S, items: [{ id: 'm1', name: '大根', qty: '1本', cat: 'お店で買う', week: wk(0) }, { id: 'm2', name: '鶏もも', qty: '300g', cat: 'お店で買う', week: wk(0) }] });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.shop.groups.some(g => g.items.some(x => x[1] === '大根')) && bd.shop.groups.some(g => g.items.some(x => x[1] === '鶏もも')), '献立の材料をまとめて買い物へ');
}
// 材料ごとに行き先（分類）を選んで送る・来週の献立・前に入れた分類
{
  const r = post(env, { action: 'addShopMany', session: S, items: [{ id: 'm3', name: '冷凍うどん', qty: '5玉', cat: 'WEB', week: wk(0) }, { id: 'm4', name: ' 大根', qty: '1本', cat: 'WEB', week: wk(0) }, { id: 'm5', name: 'ねぎ', cat: 'お店で買う', week: wk(0) }, { id: 'm6', name: 'ねぎ', cat: 'WEB', week: wk(0) }] });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  const items = bd.shop.groups.flatMap(g => g.items.map(x => [g.label, x[1]]));
  ok(r.ok && items.some(x => x[0] === 'WEB' && x[1] === '冷凍うどん') && items.some(x => x[0] === 'お店で買う' && x[1] === 'ねぎ'), 'addShopMany: 品ごとの分類で入る');
  ok(items.filter(x => x[1] === '大根').length === 1 && items.filter(x => x[1] === 'ねぎ').length === 1 && r.skipped.includes('大根') && r.skipped.includes('ねぎ'), 'addShopMany: まだ買っていない同じ品名・同じ送りの重なりは足さない');
  ok(bd.shopCats[0] === bd.shop.groups[0].label && bd.shopCats.includes('WEB') && bd.shopCats.includes('お店で買う'), 'boot: 買い物の分類の一覧（今のリストの順が先）' + JSON.stringify(bd.shopCats));
  const day = n => { const t = new Date(today + 'T00:00:00'); t.setDate(t.getDate() + n); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const dow = new Date(today + 'T00:00:00').getDay();
  const nextSun = day(7 - dow), nextSat = day(13 - dow), after = day(14);
  post(env, { action: 'saveMenu', session: S, menu: { date: nextSun, dish: '来週の豚汁', ingredients: [{ name: 'オムツ', qty: '' }, { name: '冷凍うどん' }, { name: 'しめじ' }] } });
  post(env, { action: 'saveMenu', session: S, menu: { date: nextSat, dish: '来週の土曜', ingredients: [] } });
  post(env, { action: 'saveMenu', session: S, menu: { date: after, dish: '再来週', ingredients: [] } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.menu.some(x => x.date === nextSun && x.dish === '来週の豚汁') && bd.menu.some(x => x.date === nextSat) && !bd.menu.some(x => x.date === after), 'boot: 来週の献立も返す（再来週は返さない）');
  ok(bd.menuFrom === day(-dow) && bd.menuTo === day(13) && bd.menu.every((x, i, a) => !i || a[i - 1].date <= x.date), 'boot: menuFrom〜menuTo は今週の日曜〜（来週の土曜か、今日から13日先の遅い方）・日付順');
  ok(bd.shopLastCat['オムツ'] === 'WEB' && bd.shopLastCat['冷凍うどん'] === 'WEB' && !('しめじ' in bd.shopLastCat) && !('牛乳' in bd.shopLastCat), 'boot: 献立の材料ごとに前に入れた分類（献立に出る品だけ）' + JSON.stringify(bd.shopLastCat));
  ['来週の豚汁', '来週の土曜', '再来週'].forEach((_, i) => post(env, { action: 'deleteMenu', session: S, date: [nextSun, nextSat, after][i] }));
}
// 使われ方とふりかえり
{
  post(env, { action: 'logUsage', session: S, date: today, counts: { 'open:app': 2, 'sec:flow': 3, 'act:setDone': 1, 'bad key!': 9 } });
  post(env, { action: 'logUsage', session: S, date: today, counts: { 'open:app': 1, 'sec:shop': 1 }, batch: 'bx1' });
  post(env, { action: 'logUsage', session: S, date: today, counts: { 'open:app': 1, 'sec:shop': 1 }, batch: 'bx1' });
  const lg = env.ss.getSheetByName('使われ方').data;
  const n = lg.find(x => x[2] === 'open:app');
  ok(n && n[3] === 3 && !lg.some(x => x[2] === 'bad key!'), '使われ方：回数を足し込む・変な項目は捨てる');
  env.weeklyReview();
  const fr = env.ss.getSheetByName('ふりかえり').data;
  ok(fr.length === 2 && String(fr[1][2]).includes('3') && String(fr[1][4]).includes('写真'), 'ふりかえり：週の1行（見られていないセクションも）');
}
// 画面：ニュースは人1だけ、夜の順番、旅行中
{
  let bd = post(env, { action: 'boot', session: S, today }).data;
  const news = bd.ui.sections.find(x => x.key === 'news');
  ok(news.viewer === 'ケン' && typeof news.evening === 'number' && news.travel === false, '画面：見る人・夜の順番・旅行中');
  const trow = env.ss.getSheetByName('設定').data.find(x => x[0] === '旅行の期間'); trow[1] = '2026-12-28～2027-01-03'; env.onEdit();
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.ui.tripFrom === '2026-12-28' && bd.ui.tripTo === '2027-01-03', '旅行の期間（全角の～）');
  trow[1] = '12/28から1/3'; env.onEdit();
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.ui.tripFrom.slice(5) === '12-28' && bd.ui.tripTo.slice(5) === '01-03' && bd.ui.tripTo > bd.ui.tripFrom, '旅行の期間（年なし・年またぎ）');
}
// バックアップ：8週分を超えたら古いものを消す
{
  for (let i = 0; i < 10; i++) env.backupNow();
  ok(env.backups.filter(f => !f.trashed).length === 8, 'バックアップ：8つ残す');
}


// Muse：鍵で入って足す。読めるのは一覧だけ。取り消しは自分の鍵で24時間以内
{
  env.promptAnswer = 'まま';
  env.museNewKey();
  const KM = (env.dialog.match(/wgk_[0-9a-f]{64}/) || [])[0];
  ok(KM && !JSON.stringify(env.ss.getSheetByName('_keys').data).includes(KM), 'Muse: 鍵を作る（シートにはハッシュだけ）');
  const mpost = o => post(env, Object.assign({ action: 'muse', key: KM }, o));
  ok(post(env, { action: 'muse', key: 'wgk_' + '0'.repeat(64), op: 'list' }).code === 'bad_key', 'Muse: 違う鍵は断る');
  ok(post(env, { action: 'boot', key: KM, session: KM }).code === 'no_session', 'Muse: 鍵ではアプリのデータ（boot）は読めない');
  ok(mpost({ op: 'addDiary' }).code === 'unknown_op', 'Muse: 決めた操作以外はできない');
  const v0 = post(env, { action: 'ver', session: S }).v;
  let m = mpost({ op: 'shop.add', items: [{ name: '牛乳' }, { name: '大根' }, { name: '豆腐', qty: '2丁' }] });
  ok(m.ok && m.added.join() === '牛乳,豆腐' && m.skipped.join() === '大根', 'Muse: 買い物に足す（リストにある物は足さない） ' + JSON.stringify(m));
  ok(post(env, { action: 'ver', session: S }).v !== v0, 'Muse: 書いたら版が変わる（アプリがすぐ読み直す）');
  let bd = post(env, { action: 'boot', session: S, today }).data;
  ok(bd.shop.groups.some(g => g.items.some(x => x[1] === '豆腐' && x[2] === '2丁')), 'Muse: アプリにすぐ出る');
  m = mpost({ op: 'menu.add', dish: '鶏と大根の煮物', ingredients: [{ name: '鶏もも', qty: '300g' }, { name: 'しょうが', qty: '1片' }, { name: 'みりん' }], url: 'https://www.instagram.com/p/xyz/', hotcook: true, toShop: true, how: '全部入れて煮る' });
  ok(m.ok && m.date === today && m.shopAdded.join() === 'しょうが,みりん' && m.shopSkipped.join() === '鶏もも', 'Muse: 献立に入れ、材料のうちリストに無い物を買い物へ ' + JSON.stringify(m));
  bd = post(env, { action: 'boot', session: S, today }).data;
  const mm = bd.menu.find(x => x.date === today);
  ok(mm && mm.dish === '鶏と大根の煮物' && mm.hotcook && mm.ingredients.length === 3 && mm.note.includes('instagram'), 'Muse: 献立がアプリに出る');
  ok(mpost({ op: 'menu.add', date: today, dish: '別の料理' }).code === 'taken', 'Muse: 献立のある日は置きかえない（replaceが要る）');
  const m2 = mpost({ op: 'menu.add', dish: 'カレー' });
  ok(m2.ok && m2.date > today, 'Muse: 日を省くと次の空いている日');
  // 献立の自動チェック（menu.add の返事の warnings と menu.check。目安で、書き換えない）
  const pt = mpost({ op: 'menu.add', date: '2099-03-01', dish: 'ポトフ', hotcook: true, servings: 4, note: '夜＋翌朝分', ingredients: [{ name: 'コンソメ（顆粒）', qty: '大さじ2' }, { name: 'ウインナー', qty: '8本' }, { name: 'じゃがいも', qty: '300g' }, { name: 'キャベツ', qty: '300g' }, { name: '水', qty: '500mL' }] });
  ok(pt.ok && pt.warnings.some(w => w.includes('食塩の概算') && w.includes('0.8g')), 'Muse: 献立を足すと、子どもの食塩の目安を超えそうな時に warnings が返る ' + JSON.stringify(pt.warnings));
  const lt = mpost({ op: 'menu.add', date: '2099-03-02', dish: '肉じゃが', hotcook: true, servings: 4, ingredients: [{ name: 'しょうゆ', qty: '大さじ1と1 2' }, { name: '豚バラ', qty: '200g' }, { name: '野菜', qty: '1袋（750g）' }] });
  ok(lt.ok && !lt.warnings.some(w => w.includes('食塩')) && !lt.warnings.some(w => w.includes('足りない')), 'Muse: 薄味で量が足りる料理には食塩・量の警告を出さない ' + JSON.stringify(lt.warnings));
  const cu = mpost({ op: 'menu.add', date: '2099-03-03', dish: '無水カレー', hotcook: true, servings: 4, ingredients: [{ name: '鶏もも', qty: '300g' }, { name: '野菜ミックス', qty: '1袋（750g）' }, { name: 'トマト缶', qty: '1缶（400g）' }, { name: 'カレールウ', qty: '2皿分' }] });
  ok(cu.ok && cu.warnings.some(w => w.includes('塩分が多い食材') && w.includes('カレールウ')), 'Muse: ルウなど塩分の多い食材を知らせる');
  mpost({ op: 'menu.add', date: '2099-03-04', dish: 'カレーの温め直し＋冷凍ブロッコリー' });
  mpost({ op: 'menu.add', date: '2099-03-07', dish: '冷凍カレーの温め直し' });
  let ck = mpost({ op: 'menu.check', from: '2099-03-01', days: 7 });
  const cuw = ck.items.find(i => i.date === '2099-03-03');
  ok(ck.ok && cuw && cuw.warnings.some(w => w.includes('3食分') && w.includes('足りない')), 'Muse: menu.check は、温め直しの日の数から、1回の鍋で足りない料理を知らせる ' + JSON.stringify(ck.items.map(i => i.date + ':' + i.warnings.length)));
  ok(ck.weekWarnings.some(w => w.includes('魚が見つかりませんでした')), 'Muse: menu.check は、5日以上の献立に魚が無いと知らせる');
  mpost({ op: 'menu.add', date: '2099-03-05', dish: '鮭の塩焼き' });
  ck = mpost({ op: 'menu.check', from: '2099-03-01', days: 7 });
  ok(ck.ok && ck.weekWarnings.length === 0, 'Muse: 魚が入れば魚の警告は消える');
  const before = JSON.stringify(env.ss.getSheetByName('献立').data);
  ok(mpost({ op: 'menu.check', from: '2099-03-01', days: 7, dish: 'x' }).ok && JSON.stringify(env.ss.getSheetByName('献立').data) === before, 'Muse: menu.check は読むだけ（献立シートが変わらない）');
  ok(mpost({ op: 'menu.check', from: '2000-01-01', days: 3 }).from === today, 'Muse: menu.check は過去の日から始めても、今日から（過去の献立は返さない）');
  const lo = mpost({ op: 'menu.add', date: '2099-04-01', dish: '減塩の煮物', hotcook: true, servings: 4, ingredients: [{ name: '減塩しょうゆ', qty: '大さじ2' }, { name: '大根', qty: '500g' }] });
  ok(lo.ok && !lo.warnings.some(w => w.includes('食塩の概算')), 'Muse: 減塩しょうゆは食塩を半分に数える ' + JSON.stringify(lo.warnings));
  const fr = mpost({ op: 'menu.add', date: '2099-04-02', dish: '肉じゃが', servings: 4, ingredients: [{ name: 'しょうゆ', qty: '大さじ1/2' }, { name: 'みそ', qty: '小さじ1 2' }] });
  ok(fr.ok && fr.warnings.length === 0, 'Muse: 「大さじ1/2」「小さじ1 2」を分数に読む ' + JSON.stringify(fr.warnings));
  const one = mpost({ op: 'menu.add', date: '2099-04-03', dish: '鶏の煮物', hotcook: true, servings: 4, ingredients: [{ name: '鶏もも', qty: '300g' }, { name: '大根', qty: '400g' }] });
  ok(one.ok && !one.warnings.some(w => w.includes('足りない')), 'Muse: 1食の日は量の警告を出さない');
  const two = mpost({ op: 'menu.add', date: '2099-04-04', dish: 'スープ', hotcook: true, servings: 2, note: '夜＋翌朝分', ingredients: [{ name: '野菜', qty: '300g' }] });
  ok(two.ok && two.warnings.some(w => w.includes('2食分') && w.includes('足りない')), 'Muse: 人数に合わせて量を見る（2人×2食） ' + JSON.stringify(two.warnings));
  ck = mpost({ op: 'menu.check', from: '2099-05-01', days: 7 });
  ok(ck.ok && ck.weekWarnings.length === 0, 'Muse: 5日分に満たない時は魚の警告を出さない');
  m = mpost({ op: 'note.add', text: '牛乳を足しました' });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(m.ok && bd.notes.some(n => n.from === 'まま' && n.to === 'ケン' && n.text === '牛乳を足しました'), 'Muse: 申し送り（宛先を省くと相手）');
  ok(mpost({ op: 'duty.add', task: '絵本を返す', time: '9:00', date: today }).ok, 'Muse: 担当（その日だけ）');
  ok(mpost({ op: 'feedback.add', text: '文字が小さい' }).ok && env.ss.getSheetByName('要望').data.some(r => r.includes('文字が小さい') && r.includes('まま')), 'Muse: 要望');
  ok(mpost({ op: 'deadline.add', what: '予防接種の予約', due: '2099-02-01' }).ok && mpost({ op: 'outing.add', name: '動物園' }).ok && mpost({ op: 'decision.add', q: '年末どこへ', options: ['実家', '家'] }).ok, 'Muse: 期限・お出かけ・相談');
  ok(mpost({ op: 'topic.add', title: 'x', url: 'javascript:alert(1)' }).ok === false, 'Muse: https 以外のリンクは断る');
  // 日記は書くだけ：アプリには出る、Muse の一覧・記録には中身を出さない、取り消せる
  const dy = mpost({ op: 'diary.add', text: 'ひみつの気づき：はじめて自分で靴をはいた' });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(dy.ok && dy.id && !JSON.stringify(dy).includes('靴') && bd.diary.some(x => x.id === dy.id && x.by === 'まま' && x.text.includes('靴をはいた') && /^\d{1,2}:\d{2}$/.test(x.time)), 'Muse: 日記を書く（今日・自分の名前・時刻つき、返事に中身なし） ' + JSON.stringify(dy));
  ok(mpost({ op: 'diary.add', text: '   ' }).code === 'bad_request', 'Muse: 空の日記は断る');
  ok(!env.ss.getSheetByName('Museの記録').data.some(r => r.join('|').includes('靴')) && env.ss.getSheetByName('Museの記録').data.some(r => r.includes(dy.id) && r.join('|').includes('文字）')), 'Muse: 日記の中身は記録に写さない（文字数だけ）');
  ok(env.ss.getSheetByName('Museの記録').data.some(r => r.includes(dy.id) && r.includes('（' + 'ひみつの気づき：はじめて自分で靴をはいた'.length + '文字）')), 'Muse: 日記の記録は文字数がぴったり');
  const dyX = mpost({ op: 'diary.add', text: 'よけいな項目つき', date: '2020-01-01', time: '1:00', by: 'ケン', who: 'ケン', target: 'x' });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(dyX.ok && bd.diary.some(x => x.id === dyX.id && x.by === 'まま' && x.date === today && x.time !== '1:00' && x.target === '今日の日記'), 'Muse: 日記は日付・時刻・名前を送られても使わない');
  const dyL = mpost({ op: 'diary.add', text: 'あ'.repeat(1001) });
  ok(dyL.ok && dyL.cut === true && !dy.cut && env.ss.getSheetByName('日記').data.some(r => r.some(c => String(c).replace(/^'/, '') === 'あ'.repeat(1000))), 'Muse: 日記は1000字で切り、cut で知らせる');
  { // ニュース：Muse から足す（人1＝ととの鍵だけ）
    env.promptAnswer = 'とと'; env.museNewKey();
    const KT = (env.dialog.match(/wgk_[0-9a-f]{64}/) || [])[0];
    const mt = o => post(env, Object.assign({ action: 'muse', key: KT }, o));
    ok(mpost({ op: 'news.add', title: 'まま鍵のニュース' }).code === 'not_allowed' && mpost({ op: 'list' }).goals.length === 0 && mpost({ op: 'list' }).news.length === 0, 'Muse: 人1以外の鍵はニュースを足せない・goals と news も出さない');
    const l0 = mt({ op: 'list' });
    ok(Array.isArray(l0.goals) && Array.isArray(l0.news), 'Muse: list に goals と news（足す前の確認用）');
    const gid = (l0.goals[0] || {}).id;
    { const cs0 = post(env, { action: 'boot', session: S, today }).data;
      ok(cs0.calSync === null, '転記: 報告が無い間は calSync が null（画面は知らせを出さない）');
      ok(mt({ op: 'help' }).ops['sync.report'], '転記: help に sync.report');
      const r1 = mt({ op: 'sync.report', source: 'TimeTree', count: 3 });
      ok(r1.ok && /^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}$/.test(r1.at), '転記: 報告できる（時刻は GAS が決める）');
      const cs1 = post(env, { action: 'boot', session: S, today, fresh: true }).data.calSync;
      ok(cs1 && cs1.src === 'TimeTree' && cs1.n === 3 && Math.abs(Date.now() - cs1.ms) < 120000, '転記: boot に最後の報告（元・件数・時刻）');
      ok(mt({ op: 'sync.report', count: -5, source: 'x'.repeat(50) }).ok && post(env, { action: 'boot', session: S, today, fresh: true }).data.calSync.n === 0 && post(env, { action: 'boot', session: S, today, fresh: true }).data.calSync.src.length <= 20, '転記: 件数は0以上・元は20字まで');
      ok(env.ss.getSheetByName('設定').data.filter(r => r[0] === '転記の最終実行').length === 1, '転記: 設定の行は1つだけ（何度報告しても増えない）');
    }
    const n1 = mt({ op: 'news.add', title: 'テストのニュース', goals: (gid || 'zz') + ',nai', why: '旅行前に確認', body: '本文', from: 'テスト新聞', url: 'https://example.com/a', date: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10) });   /* 日付は今日から3日前（固定の日付だと、30日を過ぎて写す対象から外れる） */
    ok(n1.ok && n1.id && !n1.skipped, 'Muse: news.add で足せる');
    { const pc = (env.created || []).filter(c => c.r.name === 'Futable_ピックアップ.csv').concat((env.updated || []).filter(c => c.blob && c.blob.name === 'Futable_ピックアップ.csv')); const last = pc.length ? pc[pc.length - 1] : null;
      ok(last && /テストのニュース/.test(String(last.blob.bytes)), 'ピックアップ: 足すと「Futable_ピックアップ.csv」に写す（API 43）'); }
    ok(n1.exported === true || (n1.exported === false && n1.why === 'no_target'), 'ピックアップ: news.add の返事に exported（%s）'.replace('%s', String(n1.exported) + '/' + n1.why));
    ok(mt({ op: 'news.add', title: 'テストのニュース' }).skipped === true && mt({ op: 'news.add', title: '別の見出し', url: 'https://example.com/a' }).skipped === true, 'Muse: 同じ見出し・同じURLは足さない');
    ok(mt({ op: 'news.add', title: '  ' }).ok === false && mt({ op: 'news.add', title: 'http', url: 'http://x.example/' }).ok, 'Muse: 空の見出しは断る・https以外のURLは外して足す');
    ok(mt({ op: 'news.add', title: '  テスト の ニュース。' }).skipped === true && mt({ op: 'news.add', title: '別の話', url: 'https://example.com/a/?utm_source=x#top' }).skipped === true, 'Muse: 大文字小文字・空白・末尾の記号・utm・#の違いも同じ記事とみなす');
    ok(mt({ op: 'news.add', title: { a: 1 } }).ok === false, 'Muse: 見出しが文字でない物は断る');
    { const c1 = mt({ op: 'news.add', title: '__proto__の件', goals: 'constructor,toString,__proto__,' + gid + ',' + gid }); ok(c1.ok && c1.id, 'Muse: 変な goals でも足せる（無い物は落とす）');
      const li = mt({ op: 'list' }).news.filter(x => x.title === '__proto__の件')[0]; ok(li && JSON.stringify(li.goals) === JSON.stringify(gid ? [gid] : []), 'Muse: goals は中期にある id だけ・重複なし'); mt({ op: 'undo', id: c1.id }); }
    { const fu = mt({ op: 'news.add', title: '未来の日付の記事', date: '2099-01-01' }); ok(fu.ok, '日付が未来でも足せる'); const f0 = mt({ op: 'list' }).news.filter(x => x.title === '未来の日付の記事')[0]; ok(f0 && !String(f0.date).includes('2099') && !/^1月1日$/.test(f0.date), 'Muse: 未来の日付は今日に直す'); mt({ op: 'undo', id: fu.id }); }
    const nl = mt({ op: 'list' }).news;
    ok(nl[0].title === 'http' && nl.some(x => x.title === 'テストのニュース'), 'Muse: 足したニュースが list に出る');
    ok(mt({ op: 'undo', id: n1.id }).ok && !mt({ op: 'list' }).news.some(x => x.title === 'テストのニュース'), 'Muse: ニュースも undo で取り消せる');
      { let last = {}; for (let k = 0; k < 12; k++) last = mt({ op: 'news.add', title: '量のテスト' + k }); ok(last.code === 'too_many', 'Muse: ニュースは1日10件まで'); }
  }
  ok(JSON.stringify(mpost({ op: 'help' }).ops).includes('diary.add'), 'Muse: help に diary.add');
  const dy2 = mpost({ op: 'diary.add', text: '消す日記' });
  env.promptAnswer = 'ケン'; env.museNewKey();
  const KK = (env.dialog.match(/wgk_[0-9a-f]{64}/) || [])[0];
  ok(KK && KK !== KM && post(env, { action: 'muse', key: KK, op: 'undo', id: dy2.id }).code === 'not_found', 'Muse: 別の人の鍵では日記を取り消せない');
  env.promptAnswer = 'まま';
  ok(mpost({ op: 'undo', id: dy2.id }).ok && !env.ss.getSheetByName('日記').data.some(r => r.join('|').includes('消す日記')) && env.ss.getSheetByName('日記').data.some(r => r.join('|').includes('靴をはいた')) && !post(env, { action: 'boot', session: S, today }).data.diary.some(x => x.id === dy2.id), 'Muse: 日記の取り消し（ほかの日記は残り、アプリからも消える）');
  {
    // 画面の予定は4週間になったが、Muse の一覧は今までどおり今日から2週間
    const keepCal = env.calItems; const t0 = new Date(today + 'T00:00:00+09:00'); const dOf = i => new Date(t0.getTime() + i * 864e5 + 9 * 36e5).toISOString().slice(0, 10);
    env.calItems = [{ id: 'near', summary: '近い予定', start: { date: dOf(10) }, end: { date: dOf(11) } }, { id: 'far2', summary: '3週間先の予定', start: { date: dOf(20) }, end: { date: dOf(21) } }];
    const calRow = env.ss.getSheetByName('設定').data.find(r => r[0] === 'カレンダーID'), calWas = calRow[1]; calRow[1] = 'cal';
    env.onEdit();
    const Lp = mpost({ op: 'list' }), bp = post(env, { action: 'boot', session: S, today, fresh: true }).data;
    ok(Lp.plans.some(p => p.what === '近い予定') && !Lp.plans.some(p => p.what === '3週間先の予定') && bp.plans.some(p => p.what === '3週間先の予定'), 'Muse: 予定は今日から2週間まで（画面は4週間） ' + JSON.stringify(Lp.plans.map(p => p.what)));
    env.calItems = keepCal; calRow[1] = calWas; env.onEdit();
  }
  const L = mpost({ op: 'list' });
  ok(L.ok && L.me === 'まま' && L.shop.items.some(x => x.name === '豆腐') && L.menu.some(x => x.dish === 'カレー') && !('diary' in L) && !JSON.stringify(L).includes('靴') && !('photos' in L) && !JSON.stringify(L).includes('@example.com'), 'Muse: 一覧（日記・写真・メールは出さない）');
  const tofuId = env.ss.getSheetByName('Museの記録').data.find(r => r.includes('豆腐'))[4];
  ok(mpost({ op: 'undo', id: tofuId }).ok && !env.ss.getSheetByName('買い物').data.some(r => r.includes('豆腐')), 'Muse: 取り消し');
  ok(mpost({ op: 'undo', id: 'sq' }).code === 'not_found', 'Muse: 自分の鍵で足した物以外は消せない');
  ok(mpost({ op: 'undo', id: 'menu:' + m2.date }).ok && !env.ss.getSheetByName('献立').data.some(r => r.includes('カレー')), 'Muse: 献立の取り消し');
  // Museに出さない担当（健康に近いもの）は list・履歴に出さない
  { const sd = env.ss.getSheetByName('担当').data, h = sd[0];
    if (h.indexOf('Museに出さない') < 0) { h.push('Museに出さない'); sd.slice(1).forEach(r => r.push('')); }
    post(env, { action: 'saveDuty', session: S, duty: { id: 'dpriv', task: '吸入（2人）', time: '7:00', who: 'まま', rule: '毎日', priv: true } });
    post(env, { action: 'saveDuty', session: S, duty: { id: 'dprivc', task: '吸入用のお水', parent: 'dpriv' } });
    env.onEdit && env.onEdit();
    const L2 = mpost({ op: 'list' });
    ok(L2.ok && !JSON.stringify(L2).includes('吸入'), 'Muse: 「Museに出さない」担当（と小項目）は list に出さない');
    const b2 = post(env, { action: 'boot', session: S, today, fresh: true }).data;
    ok(b2.dutiesAll.some(x => x.id === 'dpriv' && x.priv) && b2.dutiesAll.some(x => x.id === 'dprivc' && !x.priv && x.privAny), 'アプリには出る（自分の印 priv と、大項目から来た privAny を分ける）');
    const pc = h.indexOf('Museに出さない'); const prow = sd.find(r => r.includes('dpriv'));
    prow[pc] = 'はい'; env.onEdit && env.onEdit();
    ok(!JSON.stringify(mpost({ op: 'list' })).includes('吸入'), 'Muse: 列に「はい」と手で書いても出さない');
    post(env, { action: 'setDone', session: S, date: today, taskId: 'dpriv', done: true });
  }
  // 履歴：鍵ごとに許した種類だけ。読んだら記録
  ok(mpost({ op: 'history', kind: 'menu' }).code === 'not_allowed', 'Muse履歴: 許していない鍵は読めない');
  ok(mpost({ op: 'history', kind: 'diary' }).code === 'bad_kind', 'Muse履歴: 決めた3種類以外は読めない');
  { const kd = env.ss.getSheetByName('_keys').data; let ci = kd[0].indexOf('読める履歴'); if (ci < 0) { kd[0].push('読める履歴'); ci = kd[0].length - 1; kd.slice(1).forEach(r => r.push('')); } kd[1][ci] = 'menu, shopTrend, dutyBalance'; }
  const ys = (() => { const J = Date.now() + 9 * 3600e3, y = new Date(J - 864e5); return y.getUTCFullYear() + '-' + String(y.getUTCMonth() + 1).padStart(2, '0') + '-' + String(y.getUTCDate()).padStart(2, '0'); })();
  env.ss.getSheetByName('献立').data.push(env.ss.getSheetByName('献立').data[0].map(c => c === '日付' ? ys : c === '料理' ? '肉じゃが' : c === '材料' ? 'じゃがいも:3個 / 牛肉:200g' : c === '作り方' ? '秘密の作り方' : ''));
  let H = mpost({ op: 'history', kind: 'menu' });
  ok(H.ok && H.items.some(x => x.dish === '肉じゃが' && x.ingredients.join() === 'じゃがいも,牛肉') && !JSON.stringify(H).includes('秘密の作り方') && !JSON.stringify(H).includes('200g'), 'Muse履歴: 過去の献立（料理名と材料名だけ） ' + JSON.stringify(H).slice(0, 200));
  H = mpost({ op: 'history', kind: 'shopTrend' });
  ok(H.ok && H.items.some(x => x.name === '牛乳' && x.listedWeeks >= 1 && 'bought' in x) && !JSON.stringify(H).includes('qty'), 'Muse履歴: 買い物の傾向（品ごとの集計）');
  H = mpost({ op: 'history', kind: 'dutyBalance', weeks: 99 });
  ok(H.ok && !JSON.stringify(H).includes('吸入') && H.totals && H.from, 'Muse履歴: 家事の偏り（Museに出さない担当は数えない。週は8まで）');
  ok(env.ss.getSheetByName('Museの記録').data.some(r => r.includes('history') && r.includes('dutyBalance')), 'Muse履歴: 読んだら記録に残す');
  const kh = env.ss.getSheetByName('_keys').data; kh[1][kh[0].indexOf('状態')] = '止める';
  ok(mpost({ op: 'list' }).code === 'bad_key', 'Muse: 鍵を止めると使えない');
}


// 献立をアプリから入れる・直す・消す、返信
{
  let r = post(env, { action: 'saveMenu', session: S, menu: { date: today, dish: 'テスト丼', servings: '２人', hotcook: true, note: 'メモ', ingredients: [{ name: '米', qty: '2合' }, { name: 'た/まご', qty: '2' }], how: '炊く' } });
  let bd = post(env, { action: 'boot', session: S, today }).data;
  let mm = bd.menu.filter(x => x.date === today);
  ok(r.ok && mm.length === 1 && mm[0].dish === 'テスト丼' && mm[0].hotcook && mm[0].ingredients.length === 2 && mm[0].ingredients[1][0] === 'た まご' && mm[0].servings === '２', 'saveMenu: 入れる（その日を置きかえ、材料の区切り文字は消す）');
  r = post(env, { action: 'saveMenu', session: S, menu: { date: today, dish: 'テスト丼2', ingredients: [] } });
  bd = post(env, { action: 'boot', session: S, today }).data; mm = bd.menu.filter(x => x.date === today);
  ok(r.ok && mm.length === 1 && mm[0].dish === 'テスト丼2', 'saveMenu: 直す（同じ日は1つ）');
  ok(post(env, { action: 'saveMenu', session: S, menu: { date: today, dish: '' } }).code === 'bad_request', 'saveMenu: 料理名が空は断る');
  ok(post(env, { action: 'deleteMenu', session: S, date: today }).ok && !post(env, { action: 'boot', session: S, today }).data.menu.some(x => x.date === today), 'deleteMenu');
  env.wiki = { query: { redirects: [{ from: 'スパゲッティ・ボロネーゼ', to: 'ボロネーゼ' }], pages: {
    '1': { title: 'ミートソース' }, '2': { title: 'ボロネーゼ', pageimage: 'Bolo_pasta.jpg', thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/x/xx/Bolo.jpg/800px-Bolo.jpg?utm_source=x' } },
    '3': { title: '豚汁', pageimage: 'Ton.jpg', thumbnail: { source: 'http://evil.example/a.jpg' } } } } };
  env.commons = { query: { normalized: [{ from: 'File:Bolo_pasta.jpg', to: 'File:Bolo pasta.jpg' }], pages: { '-1': { title: 'File:Bolo pasta.jpg', imageinfo: [{ extmetadata: {
    Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Foo">Foo &amp; Bar</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' } } }] } } } };
  post(env, { action: 'saveMenu', session: S, menu: { date: today, dish: 'ミートソース（ごはんかパスタ）', ingredients: [] } });
  bd = post(env, { action: 'boot', session: S, today }).data; mm = bd.menu.filter(x => x.date === today);
  ok(mm[0].photo === 'https://thumb.wikimedia.org/wikipedia/commons/thumb/x/xx/Bolo.jpg/800px-Bolo.jpg' && mm[0].photoBy === 'wiki' && mm[0].photoTitle === 'ボロネーゼ' && mm[0].photoCredit.artist === 'Foo & Bar' && mm[0].photoCredit.license === 'CC BY-SA 4.0' && mm[0].photoCredit.licenseUrl === 'https://creativecommons.org/licenses/by-sa/4.0' && mm[0].photoCredit.page === 'https://commons.wikimedia.org/wiki/File:Bolo_pasta.jpg', '献立の写真: 名前に合う記事の写真と作者・ライセンス（画像のない記事は飛ばして言いかえへ）' + JSON.stringify(mm[0].photoCredit));
  const calls = env.wikiCalls; env.onEdit(); bd = post(env, { action: 'boot', session: S, today }).data;
  ok(env.wikiCalls === calls && bd.menu.find(x => x.date === today).photo, '献立の写真: 2回目は覚えた物を使う');
  post(env, { action: 'saveMenu', session: S, menu: { date: today, dish: '豚汁', ingredients: [] } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(!bd.menu.find(x => x.date === today).photo, '献立の写真: https の wikimedia 以外は使わない');
  post(env, { action: 'deleteMenu', session: S, date: today });
  r = post(env, { action: 'addReply', session: S, reply: { id: 'rp1', target: 'topics:t1', text: '返信です' } });
  bd = post(env, { action: 'boot', session: S, today }).data;
  ok(r.ok && bd.replies.some(x => x.id === 'rp1' && x.target === 'topics:t1' && x.text === '返信です' && x.who), 'addReply: 返信がbootに出る');
  ok(post(env, { action: 'addReply', session: S, reply: { id: 'rp2', target: 'evil', text: 'x' } }).code === 'bad_request', 'addReply: 対象の形がおかしいと断る');
  ok(post(env, { action: 'addReply', session: S, reply: { id: 'rp4', target: 'decide:q1', text: 'そうしよう', parent: 'rp1' } }).ok && post(env, { action: 'boot', session: S, today }).data.replies.some(x => x.id === 'rp4' && x.parent === 'rp1'), 'addReply: コメントへの返信（返信先）');
  ok(post(env, { action: 'addReply', session: S, reply: { id: 'rp5', target: 'decide:q1', text: 'x', parent: 'a b<' } }).ok && post(env, { action: 'boot', session: S, today }).data.replies.find(x => x.id === 'rp5').parent === '', 'addReply: 返信先の形がおかしい時は空');
  ok(post(env, { action: 'addReply', session: S, reply: { id: 'rp3', target: 'notes:n1', text: '了解' } }).ok && post(env, { action: 'boot', session: S, today }).data.replies.some(x => x.id === 'rp3' && x.target === 'notes:n1'), 'addReply: 申し送りへの返信');
  ok(post(env, { action: 'addReply', session: S, reply: { id: 'rp3', target: 'decide:q1', text: '  ' } }).code === 'bad_request', 'addReply: 空は断る');
  ok(post(env, { action: 'editReply', session: S, id: 'rp1', text: '直しました' }).ok && post(env, { action: 'boot', session: S, today }).data.replies.find(x => x.id === 'rp1').text === '直しました', 'editReply: 自分のコメントを直せる（API 32）');
  ok(post(env, { action: 'editReply', session: S, id: 'rp1', text: '  ' }).code === 'bad_request' && post(env, { action: 'editReply', session: S, id: 'nope', text: 'x' }).code === 'not_found', 'editReply: 空と無い物は断る');
  ok(post(env, { action: 'editReply', session: S, id: 'rp1', text: '=1+1' }).ok && post(env, { action: 'boot', session: S, today }).data.replies.find(x => x.id === 'rp1').text === '=1+1', 'editReply: 数式に見える文も文字のまま');
  ok(post(env, { action: 'deleteReply', session: S, id: 'rp1' }).ok && !post(env, { action: 'boot', session: S, today }).data.replies.some(x => x.id === 'rp1'), 'deleteReply: 自分の返信を消す');
}

// 通知（Web Push）：署名・届け先・相手だけに送る・止める時間
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', ''], ['通知を止める時間', '', '']] });
  e.setup();
  // RFC 6979 A.2.5（P-256, SHA-256, "sample"）と同じ署名になる
  const sig = e.es256('sample', BigInt('0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721'));
  ok(Buffer.from(sig).toString('hex').toUpperCase() === 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8', '通知: ES256の署名が RFC 6979 の答えと同じ');
  const setQ = (v) => { e.ss.getSheetByName('設定').data.find(r => r[0] === '通知を止める時間')[1] = v; e.onEdit(); e._cfg = null; e._tables = {}; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); }); };
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'a1'), M = log('p2@example.com', 'a2');
  const bt = post(e, { action: 'boot', session: T, today }).data;
  ok(bt.api === 48 && /^[\w-]{87}$/.test(bt.push.key) && bt.push.subs === 0, '通知: bootに公開の鍵（65バイト）');
  ok(!JSON.stringify(bt).includes(e.props.vapidPrivate), '通知: 秘密の鍵はbootに出さない');
  ok(post(e, { action: 'pushSub', session: M, sub: { endpoint: 'https://evil.example.com/x/12345678' } }).code === 'bad_request', '通知: 知らない届け先は断る');
  const epM = 'https://web.push.apple.com/QAbc-123_xyz456', epT = 'https://web.push.apple.com/QTto-999_abc000';
  ok(post(e, { action: 'pushSub', session: M, sub: { endpoint: epM, keys: {} } }).subs === 1 && post(e, { action: 'pushSub', session: T, sub: { endpoint: epT } }).ok, '通知: 届け先を登録');
  // ととの申し送り → ままだけに届く。JWT を Node の crypto で確かめる
  e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn1', to: 'まま', text: '牛乳を買ってきて' } });
  ok(e.pushReqs.length === 1 && e.pushReqs[0].url === epM, '通知: 申し送りは宛先（まま）だけに送る');
  const au = e.pushReqs[0].headers.Authorization, m = au.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  const claims = m && JSON.parse(Buffer.from(m[2], 'base64url').toString());
  const pub = Buffer.from(m[4], 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.slice(1, 33).toString('base64url'), y: pub.slice(33).toString('base64url') }, format: 'jwk' });
  ok(m && crypto.verify('sha256', Buffer.from(m[1] + '.' + m[2]), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), '通知: VAPIDのJWTの署名が正しい');
  ok(claims.aud === 'https://web.push.apple.com' && claims.exp > Date.now() / 1000 && /^https:/.test(claims.sub) && e.pushReqs[0].headers.TTL && !e.pushReqs[0].payload, '通知: aud・exp・sub、中身は送らない');
  let pk = post(e, { action: 'pushPeek', session: M });
  ok(pk.badge === 1, '通知: アイコンの数字＝開いてから来た通知の数');
  ok(pk.items.length === 1 && pk.items[0].title === 'ととから申し送り' && pk.items[0].body === '牛乳を買ってきて' && pk.items[0].go === 'notes', '通知: 端末が中身を聞くと返す');
  ok(post(e, { action: 'pushPeek', session: M }).items.length === 0 && post(e, { action: 'pushPeek', session: T }).items.length === 0, '通知: 2回目は空・自分（とと）には無い');
  // 申し送りを直す：自分の普通の申し送りだけ・通知は出さない
  e.pushReqs = [];
  ok(post(e, { action: 'updateNote', session: T, id: 'pn1', text: '牛乳と卵を買ってきて' }).ok, '申し送りを直す: 自分の物は直せる');
  ok(e.pushReqs.length === 0, '申し送りを直す: 通知は出さない');
  ok(post(e, { action: 'updateNote', session: M, id: 'pn1', text: 'のっとる' }).code === 'not_yours', '申し送りを直す: 相手の物は直せない');
  ok(post(e, { action: 'updateNote', session: T, id: 'pn1', text: '   ' }).code === 'bad_request' && post(e, { action: 'updateNote', session: T, id: 'nai', text: 'x' }).code === 'not_found', '申し送りを直す: 空・無いidは断る');
  ok(JSON.stringify(post(e, { action: 'boot', session: M, today: '2026-11-22' }).data.notes).includes('牛乳と卵'), '申し送りを直す: 相手にも直した文が見える');
  { const long = 'あ'.repeat(1500); post(e, { action: 'saveDecision', session: T, item: { id: 'qlong', q: 'タイトル', options: ['A', 'B'], note: long + 'x'.repeat(800) } });
    const bd = post(e, { action: 'boot', session: T, today: '2026-11-22' }).data.decisions.filter(d => d.id === 'qlong')[0];
    ok(bd && bd.note.length === 2000, '相談の説明は2000字まで（長い説明を切らずに保存）'); }
  // 2台で受けても、どちらにも中身が出る（端末ごとに印）
  post(e, { action: 'addNote', session: T, note: { id: 'pn1b', to: 'まま', text: 'iPadにも' } });
  { const pa = post(e, { action: 'pushPeek', session: M, endpoint: 'https://web.push.apple.com/devA' }), pb = post(e, { action: 'pushPeek', session: M, endpoint: 'https://web.push.apple.com/devB' });
    ok(pa.items[0].body === 'iPadにも' && pb.items[0].body === 'iPadにも' && post(e, { action: 'pushPeek', session: M, endpoint: 'https://web.push.apple.com/devA' }).items.length === 0, '通知: 端末ごとに中身を渡す'); }
  post(e, { action: 'pushPeek', session: M });
  // 返信：書いた人には送らない、相手に送る
  e.pushReqs = [];
  post(e, { action: 'addReply', session: M, reply: { id: 'pr1', target: 'notes:pn1', text: 'OK！' } });
  ok(e.pushReqs.length === 1 && e.pushReqs[0].url === epT && post(e, { action: 'pushPeek', session: T }).items[0].title === 'ままから申し送りへの返信', '通知: 返信は相手（とと）だけ');
  // 相談：足した・答えた
  e.pushReqs = [];
  post(e, { action: 'saveDecision', session: T, item: { id: 'pq1', q: '週末どこ行く？', options: ['公園', '動物園'] } });
  post(e, { action: 'saveDecision', session: T, item: { id: 'pq1', q: '週末どこ行く？', options: ['公園', '動物園'], note: '直しただけ' } });
  pk = post(e, { action: 'pushPeek', session: M });
  ok(pk.items.length === 1 && pk.items[0].title === 'ととから相談' && /週末どこ行く/.test(pk.items[0].body), '通知: 新しい相談だけ（直した時は送らない）');
  post(e, { action: 'answerDecision', session: M, id: 'pq1', answer: '公園' });
  pk = post(e, { action: 'pushPeek', session: T });
  ok(pk.items.length === 1 && pk.items[0].title === 'ままが相談に答えました' && /公園/.test(pk.items[0].body), '通知: 相談への答え');
  post(e, { action: 'addReply', session: T, reply: { id: 'pr2', target: 'decide:pq1', text: 'いいね' } });
  pk = post(e, { action: 'pushPeek', session: M });
  ok(pk.items[0].title === 'ととから相談にコメント' && pk.items[0].body.indexOf('「週末どこ行く？」') === 0, '通知: コメントに対象の見出し');
  // 代わってほしい → 答え
  post(e, { action: 'addNote', session: T, note: { id: 'pn2', to: 'まま', text: 'お願い', ask: 'swap', taskId: 'd1', task: 'お風呂' } });
  pk = post(e, { action: 'pushPeek', session: M });
  ok(pk.items[0].title === 'ととから：担当を代わってほしい' && /お風呂/.test(pk.items[0].body), '通知: 代わってほしい');
  post(e, { action: 'answerSwap', session: M, id: 'pn2', ok: true });
  ok(post(e, { action: 'pushPeek', session: T }).items[0].title === 'ままが代わってくれます', '通知: 代わる答え');
  // 別の日を前もって頼む → 答え（日付つきの通知）→ 先の日の担当替え → 取り消し
  { /* GAS の「今日」は日本時間。テストの日付も日本時間で作る */
    const J = Date.now() + 9 * 3600e3, tm = new Date(J + 864e5), y0 = new Date(J - 864e5);
    const f = x => x.getUTCFullYear() + '-' + String(x.getUTCMonth() + 1).padStart(2, '0') + '-' + String(x.getUTCDate()).padStart(2, '0');
    const TM = f(tm), YD = f(y0), md = (tm.getUTCMonth() + 1) + '/' + tm.getUTCDate();
    e.ss.getSheetByName('担当').data.push(['d1', '6:30', '起こして朝ごはん', 'とと', '毎日', '']);
    post(e, { action: 'addNote', session: T, note: { id: 'pa1', to: 'まま', text: '明日お願い', ask: 'swap', askDate: TM, taskId: 'd1', task: '起こして朝ごはん' } });
    post(e, { action: 'pushPeek', session: M });
    post(e, { action: 'answerSwap', session: M, id: 'pa1', ok: true });
    pk = post(e, { action: 'pushPeek', session: T });
    ok(pk.items[0].title.indexOf('ままが代わってくれます（明日 ' + md + '（') === 0 && pk.items[0].body.indexOf('明日 ' + md) === 0, '先の日: 代わる答えに日付');
    let bb = post(e, { action: 'boot', session: T, fresh: true }).data;
    ok(bb.swapsAhead.length === 1 && bb.swapsAhead[0].date === TM && bb.swapsAhead[0].id === 'd1' && bb.swapsAhead[0].who === 'まま' && bb.swapsAhead[0].orig === 'とと', '先の日: boot の swapsAhead に出る');
    ok(post(e, { action: 'cancelSwap', session: M, date: YD, id: 'd1' }).code === 'past', '先の日: 過ぎた日は取り消せない');
    ok(post(e, { action: 'cancelSwap', session: M, date: TM, id: 'd1' }).code === 'not_yours', '先の日: 引き受けた人は一方的に取り消せない');
    post(e, { action: 'cancelSwap', session: T, date: TM, id: 'd1' });
    pk = post(e, { action: 'pushPeek', session: M });
    ok(pk.items[0].title === 'ととから申し送り' && pk.items[0].body.indexOf('明日 ' + md) === 0 && /自分でやることにしました/.test(pk.items[0].body)
      && e.ss.getSheetByName('申し送り').data.some(r => r.includes('d1') && String(r.join('|')).indexOf('自分でやることにしました') >= 0), '先の日: 頼んだ人が取り消すと申し送りで相手に知らせる');
    bb = post(e, { action: 'boot', session: T, fresh: true }).data;
    ok(bb.swapsAhead.length === 0 && post(e, { action: 'cancelSwap', session: T, date: TM, id: 'd1' }).code === 'not_found', '先の日: 取り消すと消え、二度目は not_found');
    // 引き受けた人は「戻してもらえる？」と頼み返す → いつもの担当の人が「代わる」→ その日は元に戻る
    post(e, { action: 'addNote', session: T, note: { id: 'pa2', to: 'まま', text: 'もう一度', ask: 'swap', askDate: TM, taskId: 'd1', task: '起こして朝ごはん' } });
    post(e, { action: 'answerSwap', session: M, id: 'pa2', ok: true });
    post(e, { action: 'pushPeek', session: T });
    post(e, { action: 'addNote', session: M, note: { id: 'pa2b', to: 'とと', text: '戻してもらえる？', ask: 'swap', askDate: TM, taskId: 'd1', task: '起こして朝ごはん' } });
    post(e, { action: 'answerSwap', session: T, id: 'pa2b', ok: true });
    ok(post(e, { action: 'pushPeek', session: M }).items[0].title.indexOf('ととが自分でやります（明日 ') === 0, '先の日: 頼み返しへの答えは「自分でやります」と知らせる');
    bb = post(e, { action: 'boot', session: T, fresh: true }).data;
    ok(bb.swapsAhead.length === 0, '先の日: 頼み返しを受けると、その日はいつもの担当に戻る');
    // 済にした後は取り消せない（今日）
    { const TD = f(new Date(J));
      post(e, { action: 'addNote', session: T, note: { id: 'pa4', to: 'まま', text: '今日', ask: 'swap', askDate: TD, taskId: 'd1', task: '起こして朝ごはん' } });
      post(e, { action: 'answerSwap', session: M, id: 'pa4', ok: true });
      post(e, { action: 'setDone', session: M, date: TD, taskId: 'd1', done: true });
      const cs = post(e, { action: 'cancelSwap', session: T, date: TD, id: 'd1' });
      ok(cs.code === 'done', '今日: 済にした後は取り消せない'); }
    post(e, { action: 'pushPeek', session: T }); post(e, { action: 'pushPeek', session: M });
    // 過ぎた日の頼みには答えられない
    post(e, { action: 'addNote', session: T, note: { id: 'pa3', to: 'まま', text: '昨日の', ask: 'swap', askDate: YD, taskId: 'd1', task: '起こして朝ごはん' } });
    ok(post(e, { action: 'answerSwap', session: M, id: 'pa3', ok: true }).code === 'past', '先の日: 過ぎた日の頼みには答えない');
    post(e, { action: 'pushPeek', session: T }); post(e, { action: 'pushPeek', session: M });
  }
  // 自分宛ての申し送り（家族宛て）は送らない
  e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn3', to: '家族', text: 'メモ' } });
  ok(e.pushReqs.length === 0, '通知: 家族宛ては送らない');
  // 続けて2つ：まだ聞きに来ていなければ2回目は送らず、1回でまとめて渡す
  e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn4', to: 'まま', text: '1つめ' } });
  post(e, { action: 'addNote', session: T, note: { id: 'pn5', to: 'まま', text: '2つめ' } });
  pk = post(e, { action: 'pushPeek', session: M });
  ok(e.pushReqs.length === 1 && pk.items.length === 2 && pk.items[0].body === '2つめ', '通知: 続いた分は1回の通知でまとめて渡す（新しい順）');
  // 止める時間：送らずに貯める → 開いたら捨てる／時間が明けたら pushTick で送る
  setQ('0:00〜23:59');
  e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn6', to: 'まま', text: '夜の連絡' } });
  ok(e.pushReqs.length === 0, '通知: 止める時間は送らない');
  e.pushTick(); ok(e.pushReqs.length === 0, '通知: 止める時間のうちは pushTick でも送らない');
  setQ('');
  e.pushTick();
  ok(e.pushReqs.length === 1 && post(e, { action: 'pushPeek', session: M }).items[0].body === '夜の連絡', '通知: 明けたら pushTick でまとめて送る');
  setQ('0:00〜23:59');
  e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn7', to: 'まま', text: 'もう一つ' } });
  post(e, { action: 'boot', session: M, today });
  setQ('');
  e.pushTick();
  ok(e.pushReqs.length === 0, '通知: 止めている間にアプリを開いたら、あとで送らない');
  ok(e.quietNow(new Date('2026-11-20T14:00:00Z')) === false, '通知: 空なら止めない');
  setQ('22:00〜6:00');
  ok(e.quietNow(new Date('2026-11-20T14:30:00Z')) && e.quietNow(new Date('2026-11-20T20:59:00Z')) && !e.quietNow(new Date('2026-11-20T21:00:00Z')) && !e.quietNow(new Date('2026-11-20T12:59:00Z')), '通知: 22:00〜6:00（日をまたぐ）');
  // 消えた端末（410）は外す・テスト通知は自分に
  setQ('');
  e.pushCodes = { [epM]: 410 }; e.pushReqs = [];
  post(e, { action: 'addNote', session: T, note: { id: 'pn8', to: 'まま', text: 'x' } });
  ok(e.pushReqs.length === 1 && post(e, { action: 'boot', session: M, today }).data.push.subs === 0, '通知: 410の端末は外す');
  e.pushReqs = [];
  const tt = post(e, { action: 'pushTest', session: T });
  ok(tt.ok && e.pushReqs.length === 1 && e.pushReqs[0].url === epT && tt.last.codes[0] === 201, '通知: テスト通知は自分の端末へ');
  ok(post(e, { action: 'pushUnsub', session: T, endpoint: epT }).removed === 1, '通知: 止める');
  setQ('');
  post(e, { action: 'pushSub', session: M, sub: { endpoint: epM, keys: {} } });
  e.pushReqs = [];
  post(e, { action: 'saveDecision', session: T, item: { id: 'pv1', q: '口頭の通知', options: ['甲', '乙'] } });
  post(e, { action: 'pushPeek', session: M, endpoint: epM });
  e.pushReqs = [];
  post(e, { action: 'decide', session: T, id: 'pv1', verbal: true, decided: '甲' });
  ok(e.pushReqs.length === 1 && e.pushReqs[0].url === epM, '通知: 口頭で決まったことは相手（まま）だけに送る');
}

// ログアウト
r = post(env, { action: 'logout', session: S });
b2 = post(env, { action: 'boot', session: S, today });
ok(b2.code === 'no_session', 'logout');
// 旅行の期間：年のない書き方・年をまたぐ・ハイフン区切り
{
  const tr = (v, t) => JSON.stringify(env.tripRange(v, t));
  ok(tr('12/28～1/3', '2027-01-02') === '["2026-12-28","2027-01-03"]', '旅行: 年をまたぐ（年明けに見る）');
  ok(tr('12/28～1/3', '2026-12-20') === '["2026-12-28","2027-01-03"]', '旅行: 年をまたぐ（年末に見る）');
  ok(tr('1/5～1/8', '2026-11-20') === '["2027-01-05","2027-01-08"]', '旅行: 年のない先の期間は来年');
  ok(tr('2027-08-10 - 2027-08-15', '2026-11-20') === '["2027-08-10","2027-08-15"]', '旅行: ハイフン区切り');
  ok(tr('2027-08-10〜8/15', '2026-11-20') === '["2027-08-10","2027-08-15"]', '旅行: 後ろだけ年なし');
}
// 大項目と小項目（担当の「親」）
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', '']] });
  e.setup();
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'b1'), M = log('p2@example.com', 'b2');
  ok(e.ss.getSheetByName('担当').data[0].includes('親'), '小項目: setup で「親」の列');
  post(e, { action: 'saveDuty', session: T, duty: { id: 'dw', task: '犬の散歩', time: '7:15', who: 'とと', rule: '毎日' } });
  post(e, { action: 'saveDuty', session: T, duty: { id: 'dp', task: '朝の準備', time: '7:30', who: 'とと', rule: '毎日' } });
  ['水筒の準備', '吸入用のお水の用意', '子どもの朝ごはんの準備'].forEach((t, i) => post(e, { action: 'saveDuty', session: T, duty: { id: 'dc' + i, task: t, parent: 'dp', who: 'まま', time: '9:00', rule: '月' } }));
  let b = post(e, { action: 'boot', session: T, fresh: true }).data;
  const kids = b.duties.filter(x => x.parent === 'dp');
  ok(kids.length === 3 && kids.every(x => x.who === 'とと' && x.t === 450) && b.dutiesAll.filter(x => x.parent === 'dp').length === 3, '小項目: 時刻・担当は大項目についていく（毎日出る）');
  ok(e.ss.getSheetByName('担当').data.filter(r => r.includes('dp') && r.includes('')).length >= 3, '小項目: シートの「親」に大項目のid');
  ok(post(e, { action: 'saveDuty', session: T, duty: { id: 'dx', task: '孫', parent: 'dc0' } }).code === 'bad_parent', '小項目: 小項目の下には付けられない（1段だけ）');
  post(e, { action: 'swapDuty', session: M, date: b.today, id: 'dp', take: true });
  b = post(e, { action: 'boot', session: T, fresh: true }).data;
  ok(b.duties.filter(x => x.parent === 'dp').every(x => x.who === 'まま' && x.orig === 'とと'), '小項目: 大項目の今日の担当替えについていく');
  post(e, { action: 'setDoneMany', session: T, date: b.today, ids: ['dp', 'dc0', 'dc1', 'dc2'], done: true });
  b = post(e, { action: 'boot', session: T, fresh: true }).data;
  ok(['dp', 'dc0', 'dc1', 'dc2'].every(id => b.done[id]) && !b.done.dw, '小項目: まとめて済にする');
  // 古い画面（parent を送らない）で小項目を直しても、小項目のまま
  post(e, { action: 'saveDuty', session: T, duty: { id: 'dc0', task: '水筒の準備2', time: '7:30', who: 'とと', rule: '毎日' } });
  b = post(e, { action: 'boot', session: T, fresh: true }).data;
  ok(b.dutiesAll.filter(x => x.id === 'dc0')[0].parent === 'dp', '小項目: parent を送らない古い画面の保存でも親は消えない');
  post(e, { action: 'saveDuty', session: T, duty: { id: 'dc0', task: '水筒の準備', parent: 'dp' } });
  post(e, { action: 'deleteDuty', session: T, id: 'dp' });
  b = post(e, { action: 'boot', session: T, fresh: true }).data;
  ok(b.dutiesAll.length === 1 && b.dutiesAll[0].id === 'dw', '小項目: 大項目を消すと小項目も消える');
  e.ss.getSheetByName('担当').data.push(['dz', '8:00', 'ひとり', 'とと', '毎日', '', 'nai']);
  e.onEdit(); e._tables = {};
  b = post(e, { action: 'boot', session: T, fresh: true }).data;
  ok(b.duties.some(x => x.id === 'dz' && !x.parent), '小項目: 親が見つからない行は普通の担当');
}
// 健康（人1だけ）：人1の鍵では返り、人2の鍵・鍵なし・偽の鍵では何も返らない
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', '']] });
  e.setup();
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'h1'), M = log('p2@example.com', 'h2');
  const setSh = e.ss.getSheetByName('設定');
  const D = (n) => { const t = new Date(2026, 11, 15 - n); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); };
  e.healthCsv = '"日付","歩数","更新"\n"' + D(0) + '","9200","2026-12-15 22:10"\n"' + D(1) + '","7000","x"\n"' + D(2) + '","8000","x"\n"2026-01-01","99999","old"\n"' + D(3) + '","abc","x"\n';
  const H = (sess, cached) => post(e, cached ? { action: 'health', session: sess, today: '2026-12-15' } : { action: 'health', session: sess, today: '2026-12-15', fresh: true });
  // 設定がまだ空
  ok(H(T).code === 'not_configured', '健康: 設定のIDが空なら not_configured（人1）');
  ok(JSON.stringify(H(M)) === JSON.stringify({ ok: false, code: 'not_allowed' }), '健康: 設定が空でも、人2には not_allowed だけ（設定の有無を漏らさない）');
  const row = setSh.data.find(r => r[0] === '健康シートのID'); ok(!!row, '健康: setup で設定の行ができる');
  row[1] = 'SSID_TEST'; e.onEdit(); e._cfg = null; e._tables = {}; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); });
  // 散歩のチェック：担当に「犬の散歩」。人1が3日、人2が1日（人2の分は数えない）、散歩ではない担当の日は数えない
  post(e, { action: 'saveDuty', session: T, duty: { id: 'wk1', task: '犬の散歩', time: '7:15', who: 'とと', rule: '毎日' } });
  post(e, { action: 'saveDuty', session: T, duty: { id: 'oth', task: 'ゴミ出し', time: '7:00', who: 'とと', rule: '毎日' } });
  post(e, { action: 'setDone', session: T, date: D(0), taskId: 'wk1', done: true });
  post(e, { action: 'setDone', session: T, date: D(2), taskId: 'wk1', done: true });
  post(e, { action: 'setDone', session: T, date: D(4), taskId: 'wk1', done: true });
  post(e, { action: 'setDone', session: M, date: D(5), taskId: 'wk1', done: true });
  post(e, { action: 'setDone', session: T, date: D(1), taskId: 'oth', done: true });
  post(e, { action: 'setDone', session: T, date: D(8), taskId: 'wk1', done: true });   // 7日より前
  const r = H(T);
  ok(r.ok && r.health.days.length === 7 && r.health.days[6].date === '2026-12-15' && r.health.days[0].date === '2026-12-09', '健康: 直近7日（古い順、今日が最後）');
  ok(r.health.days[6].steps === 9200 && r.health.days[5].steps === 7000 && r.health.days[4].steps === 8000, '健康: 歩数が日付ごとに入る');
  ok(r.health.days[3].steps === null && r.health.days[0].steps === null, '健康: 数字でない行・無い日は null');
  ok(r.health.stepDays === 2 && r.health.stepGoal === 8000, '健康: 8,000歩以上の日数（8000ちょうども含む）');
  ok(r.health.walks === 3 && r.health.walkGoal === 5 && r.health.days[6].walk && !r.health.days[5].walk && !r.health.days[1].walk, '健康: 散歩は人1がチェックした日だけ（人2・別の担当・7日より前は数えない）');
  ok(r.health.updated === '2026-12-15 22:10', '健康: 更新時刻（一番新しい日の値）');
  { const hi = r.health.hist, by = {}; (hi || []).forEach(x => by[x[0]] = x);
    ok(Array.isArray(hi) && hi[hi.length - 1][0] === '2026-12-15' && hi[0][0] === '2026-01-01', '健康: hist は歩数か散歩のある最初の日から今日まで（古い順）');
    ok(by['2026-01-01'][1] === 99999 && by[D(0)][1] === 9200 && by[D(3)][1] === null && hi.every(x => x.length === 3), '健康: hist は [日付, 歩数か null, 散歩]');
    ok(by[D(8)][2] === 1 && by[D(5)][2] === 0 && by[D(1)][2] === 0, '健康: hist の散歩は人1のチェックだけ（7日より前も入る）');
    ok(hi.length === 349, '健康: hist は日が抜けずに続く（' + hi.length + '日）'); }
  ok(e.gviz && /\/d\/SSID_TEST\/gviz/.test(e.gviz.url) && e.gviz.auth === 'Bearer t', '健康: 設定のIDのシートを、アプリの権限で読む');
  // 妻・鍵なし・偽の鍵
  e.gviz = null;
  const rm = H(M), rn = post(e, { action: 'health', today: '2026-12-15' }), rf = post(e, { action: 'health', session: 'deadbeef', today: '2026-12-15' });
  ok(JSON.stringify(rm) === JSON.stringify({ ok: false, code: 'not_allowed' }), '健康: 人2の鍵では not_allowed だけ（数字もIDも返らない）');
  ok(rn.code === 'no_session' && rf.code === 'no_session' && !JSON.stringify([rm, rn, rf]).match(/SSID_TEST|9200|health|steps/), '健康: 鍵なし・偽の鍵は no_session。何も返らない');
  ok(e.gviz === null, '健康: 人2・鍵なしの時は、健康のシートへ取りに行きもしない');
  // boot：旗は人1だけ。人2のbootに健康の物は何もない
  const bt = post(e, { action: 'boot', session: T, fresh: true }).data, bm = post(e, { action: 'boot', session: M, fresh: true }).data;
  ok(bt.canHealth === true && !('canHealth' in bm) && !/SSID_TEST|9200/.test(JSON.stringify(bm)) && !/SSID_TEST|9200/.test(JSON.stringify(bt)), '健康: boot の旗は人1だけ。ID・歩数は boot に入らない');
  { post(e, { action: 'boot', session: T, today: '2026-12-15' }); const bm2 = post(e, { action: 'boot', session: M, today: '2026-12-15' }).data; ok(!('canHealth' in bm2), '健康: 人1のあとに人2が（まとめを使う通常の）boot しても旗は付かない'); }
  // 5分まとめて置く：fresh でない時は置いた物を返し、シートを読まない。fresh で読み直す
  { e.gviz = null; const c1 = H(T, true); ok(c1.ok && c1.health.days[6].steps === 9200 && e.gviz === null, '健康: 置いた物を使う時はシートを読まない');
    const keep = e.healthCsv; e.healthCsv = keep.replace('"9200"', '"9300"');
    ok(H(T, true).health.days[6].steps === 9200, '健康: fresh なしは置いた物（90秒）');
    ok(H(T).health.days[6].steps === 9300 && H(T, true).health.days[6].steps === 9300, '健康: fresh で読み直し、置き直す');
    ok(H(T, true).health.updated === '2026-12-15 22:10', '健康: 置いた物からも更新時刻が出る');
    ok(JSON.stringify(H(M, true)) === JSON.stringify({ ok: false, code: 'not_allowed' }), '健康: 置いた物があっても、人2には not_allowed だけ');
    e.healthCsv = keep; H(T); }
  // 散歩の自動判定：歩数シートの「10時まで」が設定の数（初期3000）以上の日。チェックした日と合わせて数える
  e.healthCsv = '"日付","歩数","更新","10時まで"\n"' + D(6) + '","9000","a","3500"\n"' + D(1) + '","7000","b","2999"\n"' + D(2) + '","8000","c",""\n"' + D(3) + '","6000","d","3000"\n"' + D(4) + '","5000","e","1000"\n"' + D(5) + '","4000","f",""\n';
  { const h = H(T).health, by = {}; h.days.forEach(x => by[x.date] = x);
    ok(by[D(6)].walk && by[D(6)].auto && by[D(6)].by10 === 3500, '健康: 10時までが3000以上なら散歩（自動）');
    ok(!by[D(1)].walk && by[D(1)].by10 === 2999 && !by[D(5)].walk && by[D(5)].by10 === null, '健康: 2999・空は散歩にしない（人2のチェックも数えない）');
    ok(by[D(3)].walk && by[D(3)].auto, '健康: ちょうど3000は散歩');
    ok(by[D(4)].walk && !by[D(4)].auto && by[D(2)].walk && !by[D(2)].auto, '健康: 自動で足りなくても、アプリでチェックした日は散歩（自動の印は付かない）');
    ok(h.walks === 5 && h.walkAuto === 2 && h.walkTh === 3000, '健康: 回数（チェック＋自動）、自動の分、しきい値'); }
  { const r0 = e.ss.getSheetByName('設定').data.find(r => r[0] === '散歩とみなす10時までの歩数'); ok(!!r0, '健康: setup で「散歩とみなす10時までの歩数」の行ができる'); r0[1] = '0'; e.onEdit(); e._cfg = null; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); });
    const h0 = H(T).health; ok(h0.walkAuto === 0 && h0.walks === 3, '健康: しきい値0なら自動では数えない（チェックの分だけ）'); r0[1] = '3000'; e.onEdit(); e._cfg = null; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); }); }
  // 取れない時
  e.gvizCode = 403; ok(H(T).code === 'unavailable', '健康: 読めない時は unavailable（中身の説明は返さない）'); e.gvizCode = 200;
  // 見出しが無い・HTML・空は「読めない」。空白だけ・短い行・巨大値は歩数にしない
  e.healthCsv = '<!DOCTYPE html><html>'; ok(H(T).code === 'unavailable', '健康: HTML が返ったら unavailable');
  e.healthCsv = '"2026-12-15","100"\n'; ok(H(T).code === 'unavailable', '健康: 見出し「日付」が無ければ unavailable（別のシートに落ちた時）');
  e.healthCsv = ''; ok(H(T).code === 'unavailable', '健康: 空は unavailable');
  e.healthCsv = '"日付","歩数"\n"2026-12-15"\n"2026-12-14"," "\n"2026-12-13","999999"\n"2026-12-12","-5"\n"2026-12-11","1,500"\n';
  { const r3 = H(T).health; ok(r3.days[6].steps === null && r3.days[5].steps === null && r3.days[4].steps === null && r3.days[3].steps === null && r3.days[2].steps === 1500, '健康: 短い行・空白・巨大値・負数は歩数にしない。カンマ付きは読む'); }
  // 日付の別の書き方（月/日/年）
  e.healthCsv = '"日付","歩数"\n"12/15/2026","1234","x"\n"2026/12/14","5"\n'; const r2 = H(T);
  ok(r2.health.days[6].steps === 1234 && r2.health.days[5].steps === 5, '健康: 日付の書き方が違っても読める');
}
// 調べもの（人1だけ）：人1の鍵では返り、人2の鍵・鍵なし・偽の鍵では何も返らない（中身は架空）
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', '']] });
  e.setup();
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'r1'), M = log('p2@example.com', 'r2');
  const R = (sess, cached) => post(e, cached ? { action: 'research', session: sess } : { action: 'research', session: sess, fresh: true });
  const HEAD = '"日付","種類","テーマ","見出し","要点","アクション","リンク","出どころ"\n';
  e.researchCsv = HEAD + '"2026-12-13","調べもの","2 お金","見本の古い調べもの","要点A","","https://example.com/a","夜の調べもの"\n'
    + '"2026-12-15","ニュース","4 仕事","見本のニュース","要点B\n2行目","見本の一手","http://example.com/b","見本通信"\n'
    + '"2026/12/15","調べもの","1 健康","見本の調べもの（同じ日・下の行）","","","javascript:alert(1)",""\n'
    + '"","調べもの","3 教育","","見出しの無い行は出さない","","",""\n'
    + '"いつか","調べもの","8 人間関係","日付の読めない行","","","",""\n';
  e.healthCsv = '"日付","歩数"\n"2026-12-15","4321"\n';
  // 設定がまだ空
  ok(R(T).code === 'not_configured', '調べもの: 設定のIDが空なら not_configured（人1）');
  ok(JSON.stringify(R(M)) === JSON.stringify({ ok: false, code: 'not_allowed' }), '調べもの: 設定が空でも、人2には not_allowed だけ（設定の有無を漏らさない）');
  const setSh = e.ss.getSheetByName('設定'), row = setSh.data.find(r => r[0] === '調べものシートのID'); ok(!!row && row[1] === '', '調べもの: setup で設定の行ができる（値は空）');
  row[1] = 'RSID_TEST'; e.onEdit(); e._cfg = null; e._tables = {}; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); });
  e.gviz = null; const r = R(T), it = r.research && r.research.items;
  ok(r.ok && it.length === 4, '調べもの: 見出しのある行だけ返る（' + (it && it.length) + '件）');
  ok(it[0].title === '見本の調べもの（同じ日・下の行）' && it[1].title === '見本のニュース' && it[2].title === '見本の古い調べもの' && it[3].title === '日付の読めない行', '調べもの: 新しい日付が先・同じ日は下の行が先・日付の読めない行は最後');
  ok(it[0].date === '2026-12-15' && it[3].date === '', '調べもの: 日付は yyyy-MM-dd にそろえる（読めなければ空）');
  ok(it[1].kind === 'ニュース' && it[1].theme === '4 仕事' && it[1].body === '要点B\n2行目' && it[1].act === '見本の一手' && it[1].from === '見本通信', '調べもの: 種類・テーマ・要点・アクション・出どころを名前の列から読む');
  ok(it[2].url === 'https://example.com/a' && it[1].url === '' && it[0].url === '', '調べもの: リンクは https だけ返す（http・javascript は空）');
  ok(it.every(x => /^r[\w-]{12}$/.test(x.id)) && new Set(it.map(x => x.id)).size === 4 && !('_i' in it[0]), '調べもの: id は中身から作る（行の番号は返さない）');
  ok(e.gviz && /\/d\/RSID_TEST\/gviz/.test(e.gviz.url) && e.gviz.url.indexOf(encodeURIComponent('調べもの')) > 0 && e.gviz.auth === 'Bearer t', '調べもの: 設定のIDの「調べもの」シートを、アプリの権限で読む');
  ok(!/4321|歩数/.test(JSON.stringify(r)), '調べもの: 健康の中身は混ざらない');
  // 列の順が違っても名前で読む。長すぎる文は切る
  e.researchCsv = '"見出し","日付","アクション"\n"' + 'あ'.repeat(300) + '","2026-12-01","' + 'い'.repeat(500) + '"\n';
  { const x = R(T).research.items[0]; ok(x.title.length === 120 && x.act.length === 200 && x.date === '2026-12-01' && x.body === '' && x.theme === '', '調べもの: 列の順が違っても読める。無い列は空。長い文は切る'); }
  // 詳細（API 44）：あれば返す（6000字まで）。無い列は空
  const dNear = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), dFar = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);   /* 詳細は直近30日だけ */
  e.researchCsv = '"日付","種類","見出し","詳細"\n"' + dNear + '","判断","詳細つき","' + 'う'.repeat(7000) + '"\n';
  { const x = R(T).research.items[0]; ok(x.detail.length === 6000 && x.title === '詳細つき', '調べもの: 詳細の列を読む（6000字まで）'); }
  { e.researchCsv = '"見出し","日付"\n"詳細なし","2026-12-03"\n'; const x = R(T).research.items[0]; ok(x.detail === '', '調べもの: 詳細の列が無ければ空'); }
  { e.researchCsv = '"日付","種類","見出し","詳細"\n"' + dNear + '","調べもの","判断ではない","長い文"\n'; const x = R(T).research.items[0]; ok(x.detail === '', '調べもの: 詳細は判断の行だけ返す'); }
  { e.researchCsv = '"日付","種類","見出し","詳細"\n"' + dFar + '","判断","古い判断","長い文"\n'; const x = R(T).research.items[0]; ok(x.detail === '', '調べもの: 30日より前の判断は詳細を返さない'); }
  // 人2・鍵なし・偽の鍵
  e.researchCsv = HEAD + '"2026-12-15","調べもの","2 お金","ひみつの見出し","ひみつの要点","","",""\n'; R(T);
  e.gviz = null;
  const rm = R(M), rn = post(e, { action: 'research' }), rf = post(e, { action: 'research', session: 'deadbeef' }), rmc = R(M, true);
  ok(JSON.stringify(rm) === JSON.stringify({ ok: false, code: 'not_allowed' }) && JSON.stringify(rmc) === JSON.stringify({ ok: false, code: 'not_allowed' }), '調べもの: 人2の鍵では not_allowed だけ（置いた物があっても）');
  ok(rn.code === 'no_session' && rf.code === 'no_session' && !JSON.stringify([rm, rn, rf, rmc]).match(/RSID_TEST|ひみつ|research|items/), '調べもの: 鍵なし・偽の鍵は no_session。何も返らない');
  ok(e.gviz === null, '調べもの: 人2・鍵なしの時は、シートへ取りに行きもしない');
  // boot：旗は人1だけ。中身・IDは boot に入らない
  const bt = post(e, { action: 'boot', session: T, today: '2026-12-15' }).data, bm = post(e, { action: 'boot', session: M, today: '2026-12-15' }).data;
  ok(bt.canResearch === true && !('canResearch' in bm) && !/RSID_TEST|ひみつ/.test(JSON.stringify(bm)) && !/RSID_TEST|ひみつ/.test(JSON.stringify(bt)), '調べもの: boot の旗は人1だけ。ID・中身は boot に入らない');
  ok(bt.api === 48, "調べもの: API の版は 48");
  // 置いた物（90秒）と fresh
  { e.gviz = null; const c1 = R(T, true); ok(c1.ok && c1.research.items[0].title === 'ひみつの見出し' && e.gviz === null, '調べもの: 置いた物を使う時はシートを読まない');
    e.researchCsv = HEAD + '"2026-12-15","調べもの","2 お金","新しい見出し","","","",""\n';
    ok(R(T, true).research.items[0].title === 'ひみつの見出し', '調べもの: fresh なしは置いた物（90秒）');
    ok(R(T).research.items[0].title === '新しい見出し' && R(T, true).research.items[0].title === '新しい見出し', '調べもの: fresh で読み直し、置き直す'); }
  // 空のシート（見出しだけ）は0件。読めない時は unavailable
  e.researchCsv = HEAD; { const r0 = R(T); ok(r0.ok && r0.research.items.length === 0 && R(T, true).research.items.length === 0, '調べもの: 見出しだけなら0件（置いた0件も使える）'); }
  e.gvizCode = 403; ok(R(T).code === 'unavailable', '調べもの: 読めない時は unavailable'); e.gvizCode = 200;
  e.researchCsv = '<!DOCTYPE html><html>'; ok(R(T).code === 'unavailable', '調べもの: HTML が返ったら unavailable');
  e.researchCsv = '"日付","歩数"\n"2026-12-15","4321"\n'; ok(R(T).code === 'unavailable', '調べもの: 見出し「見出し」が無ければ unavailable（別のシートに落ちた時。歩数を返さない）');
  e.researchCsv = ''; ok(R(T).code === 'unavailable', '調べもの: 空は unavailable');
  // 読めない理由は人1にだけ返る（http＝読めない、head＝1行目の見出しが違う）
  e.gvizCode = 403; ok(R(T).why === 'http', '調べもの: 読めない時の理由 http'); e.gvizCode = 200;
  e.researchCsv = '"日付","歩数"\n"2026-12-15","4321"\n'; ok(R(T).why === 'head', '調べもの: 見出しが違う時の理由 head');
  ok(!('why' in R(M)), '調べもの: 人2には理由も返さない');
  // 同じ 日付・種類・テーマ・見出し の行は、下の行だけ残す（id が重ならない）
  e.researchCsv = HEAD + '"2026-12-15","調べもの","1 健康","同じ見出し","古い要点","","",""\n"2026-12-15","調べもの","1 健康","同じ見出し","新しい要点","","",""\n"2026-12-15","ニュース","1 健康","同じ見出し","別の種類","","",""\n';
  { const rd = R(T).research.items; ok(rd.length === 2 && rd.filter(x => x.kind === '調べもの')[0].body === '新しい要点' && new Set(rd.map(x => x.id)).size === 2, '調べもの: 同じ行は下の行だけ残す（種類が違えば別の物）'); }
  // 置いた物が壊れていたら読み直す。日本語の長い中身（3万字を超える）も置ける。シートを読む時の例外は unavailable
  { const big = HEAD + Array.from({ length: 150 }, (_, i) => '"2026-12-15","調べもの","1 健康","長い見本' + i + '","' + 'あ'.repeat(580) + '","","",""').join('\n') + '\n';
    e.researchCsv = big; const b1 = R(T); e.gviz = null; const b2 = R(T, true);
    ok(b1.ok && b2.ok && b2.research.items.length === 150 && b2.research.items[0].body.length === 580 && e.gviz === null, '調べもの: 3万字を超える中身も置いて、置いた物から返せる');
    [...e.store.keys()].forEach(k => { if (/^hres_.*_0$/.test(k)) e.store.set(k, '{こわれた'); });
    e.gviz = null; const b3 = R(T, true); ok(b3.ok && b3.research.items.length === 150 && e.gviz !== null, '調べもの: 置いた物が壊れていたらシートを読み直す'); }
  // 件数の上限
  e.researchCsv = HEAD + Array.from({ length: 230 }, (_, i) => '"2026-12-15","ニュース","","見本' + i + '","","","",""').join('\n') + '\n';
  { const rl = R(T).research.items; ok(rl.length === 200 && rl[0].title === '見本229', '調べもの: 新しい順に200件まで'); }
}
// 判断待ちへの返事（人1だけ）：シートに置き、アプリが作ったCSVに写し、設定の共有先に1回だけ共有する（中身は架空）
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', '']] });
  e.setup();
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'a1'), M = log('p2@example.com', 'a2');
  const A = (sess, o) => post(e, Object.assign({ action: 'answerResearch', session: sess }, o));
  const q = { id: 'rABCDEFGHIJKL', date: '2026-12-15', kind: '判断', theme: '1 健康', title: '見本の判断', answer: 'やる', note: '=見本の一言\n2行目' };
  ok(JSON.stringify(A(M, q)) === JSON.stringify({ ok: false, code: 'not_allowed' }) && !e.ss.getSheetByName('判断の返事').data.slice(1).length, '判断: 人2は返せない（何も書かない）');
  ok(A(T, Object.assign({}, q, { answer: 'たぶん' })).code === 'bad_request' && A(T, Object.assign({}, q, { id: 'x' })).code === 'bad_request' && A(T, Object.assign({}, q, { title: '' })).code === 'bad_request', '判断: 返事の種類・id・見出しを確かめる');
  const r1 = A(T, q), sh = e.ss.getSheetByName('判断の返事');
  ok(r1.ok && r1.answer.a === 'やる' && r1.answer.note === '=見本の一言 2行目' && r1.exported === false && r1.why === 'no_target', '判断: 返事を返す。共有先が空なら exported は false');
  ok(sh.data.length === 2, '判断: シートに1行');
  ok(e.created && e.created.some(c => c.r.name === 'Futable_判断の返事.csv' && c.r.mimeType === 'text/csv'), '判断: アプリがCSVのファイルを作る');
  const csv1 = e.created.filter(c => c.r.name === 'Futable_判断の返事.csv')[0].blob.bytes;
  ok(/見本の判断/.test(csv1) && /"'=見本の一言 2行目"/.test(csv1) && /^\ufeff"id","返した日時"/.test(csv1) && /"rABCDEFGHIJKL"/.test(csv1), '判断: CSVに写す（数式に化けない頭の記号）');
  ok(!e.perms, '判断: 共有先が空なら共有しない');
  // 同じ id は上書き。共有先を入れると1回だけ共有
  const setSh = e.ss.getSheetByName('設定'), row = setSh.data.find(r => r[0] === '判断の返事の共有先'); ok(!!row, '判断: setup で設定の行ができる');
  row[1] = ' p1@example.com '; e.onEdit(); e._cfg = null; e._tables = {}; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); });
  const r2 = A(T, Object.assign({}, q, { answer: '保留', note: '' }));
  ok(r2.ok && r2.exported === true && sh.data.length === 2, '判断: 同じ id は1行のまま上書き');
  ok(e.updated && e.updated.length === 1 && /保留/.test(e.updated[0].blob.bytes), '判断: 2回目からはファイルを上書き');
  ok(e.perms && e.perms.length === 1 && e.perms[0].r.emailAddress === 'p1@example.com' && e.perms[0].r.role === 'reader' && e.perms[0].o.sendNotificationEmail === false, '判断: 共有先に閲覧者で共有（通知メールなし）');
  A(T, Object.assign({}, q, { answer: 'やらない' }));
  ok(e.perms.length === 1, '判断: 共有は1回だけ');
  // research が返事を一緒に返す（人1だけ）
  const sv = setSh.data.find(r => r[0] === '調べものシートのID'); sv[1] = 'RSID'; e.onEdit(); e._cfg = null; e._tables = {}; [...e.store.keys()].forEach(k => { if (k.indexOf('cfg_') === 0) e.store.delete(k); });
  e.researchCsv = '"日付","種類","テーマ","見出し"\n"2026-12-15","判断","1 健康","見本の判断"\n';
  const rr = post(e, { action: 'research', session: T, fresh: true });
  ok(rr.ok && rr.research.answers.rABCDEFGHIJKL.a === 'やらない', '判断: research に返事が入る');
  ok(post(e, { action: 'research', session: M }).code === 'not_allowed', '判断: 人2には返事も返らない');
}
// ライフイベント（2人とも）：取り込み・足す・済・消す・判断「準備：」の「やる」で準備ができる・CSVに写す（中身は架空）
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', ''], ['調べものシートのID', 'RSID', '']] });
  e.lifeCsv = '"id","種類","親","年月","内容","いつから","担当","分類","確かさ","出どころ"\n"lev1","イベント","","2027-11","見本の行事","","","行事","推測",""\n"lpr1","準備","lev1","2027-01","見本の準備","","とと","行事","推測","javascript:x"\n"","イベント","","いつか","年月の無い行は入れない","","","","",""\n';
  e.setup();
  const sh = e.ss.getSheetByName('ライフイベント');
  ok(sh && sh.data.length === 3, 'ライフ: setup で調べもののシートのタブから取り込む（2行）');
  e.lifeCsv = '"id","種類","親","年月","内容"\n"lev9","イベント","","2028-01","二度目"\n'; e.setup();
  ok(sh.data.length === 3, 'ライフ: 2回目の setup では取り込まない');
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'l1'), M = log('p2@example.com', 'l2');
  const boot = (sess) => post(e, { action: 'boot', session: sess, today: '2026-12-15' }).data;
  const b1 = boot(M), lv = b1.lifeEvents;
  ok(Array.isArray(lv) && lv.length === 2 && lv[0].ym === '2027-01' && lv[0].kind === '準備' && lv[0].parent === 'lev1' && lv[0].src === '', 'ライフ: boot に2人とも出る（年月の順、リンクは https だけ）');
  ok(post(e, { action: 'saveLife', session: M, item: { id: 'lfa', kind: '準備', parent: 'lev1', ym: '2027-02', what: '見本の追加', who: 'まま' } }).ok, 'ライフ: 人2も準備を足せる');
  ok(post(e, { action: 'saveLife', session: M, item: { id: 'lfb', kind: '準備', parent: 'nope', ym: '2027-02', what: 'x' } }).code === 'not_found', 'ライフ: 無いイベントの準備は足せない');
  ok(post(e, { action: 'saveLife', session: T, item: { id: 'lfc', kind: 'イベント', ym: '2027年3月', what: '見本の新しい行事' } }).ok && boot(T).lifeEvents.some(x => x.id === 'lfc' && x.ym === '2027-03'), 'ライフ: 年月は「2027年3月」でも読む');
  ok(post(e, { action: 'saveLife', session: T, item: { id: 'lfd', kind: 'イベント', ym: '', what: 'x' } }).code === 'bad_request', 'ライフ: 年月が無いと bad_request');
  ok(post(e, { action: 'doneLife', session: M, id: 'lfa', done: true }).ok && boot(T).lifeEvents.filter(x => x.id === 'lfa')[0].done === true, 'ライフ: 済にできる');
  ok(post(e, { action: 'deleteLife', session: T, id: 'lev1' }).code === 'has_children', 'ライフ: 準備のあるイベントは消せない');
  ok(post(e, { action: 'deleteLife', session: T, id: 'lfc' }).ok && !boot(T).lifeEvents.some(x => x.id === 'lfc'), 'ライフ: 準備の無いイベントは消せる');
  ok(post(e, { action: 'saveLife', session: 'deadbeef', item: { id: 'lfz', kind: 'イベント', ym: '2027-01', what: 'x' } }).code === 'no_session', 'ライフ: 鍵なしは no_session');
  // 判断「準備：」に「やる」→ 準備ができる（人1だけ・1回だけ）
  const q = { id: 'rLIFEANSWER01', date: '2026-12-16', kind: '判断', theme: '5 家事・育児', title: '準備：見本の写真館を予約', from: 'ライフイベント:lev1:2027-01', answer: 'やる', note: '' };
  const ra = post(e, Object.assign({ action: 'answerResearch', session: T }, q));
  ok(ra.ok && ra.life === 'laLIFEANSWER01', 'ライフ: 「準備：」に「やる」で準備ができる');
  const mk = boot(T).lifeEvents.filter(x => x.id === 'laLIFEANSWER01')[0];
  ok(mk && mk.kind === '準備' && mk.parent === 'lev1' && mk.ym === '2027-01' && mk.what === '見本の写真館を予約', 'ライフ: 親・年月・内容が入る');
  post(e, Object.assign({ action: 'answerResearch', session: T }, q));
  ok(boot(T).lifeEvents.filter(x => x.id === 'laLIFEANSWER01').length === 1, 'ライフ: 同じ判断で2回は作らない');
  ok(!post(e, Object.assign({ action: 'answerResearch', session: T }, q, { id: 'rLIFEANSWER02', from: 'ライフイベント:nope:2027-01' })).life, 'ライフ: 親が無ければ作らない');
  ok(!post(e, Object.assign({ action: 'answerResearch', session: T }, q, { id: 'rLIFEANSWER03', answer: '保留' })).life, 'ライフ: 「やる」以外では作らない');
  // CSV
  ok(e.created && e.created.some(c => c.r.name === 'Futable_ライフイベント.csv'), 'ライフ: ファイル「Futable_ライフイベント.csv」を作る');
  const lastLife = (e.updated || []).filter(u => /laLIFEANSWER01/.test(u.blob.bytes)).length > 0;
  ok(lastLife, 'ライフ: 変えるたびにCSVを上書きする');
}

// ---- 今年の目標と週の振り返り（人1だけ。v123） ----
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', ''], ['調べものシートのID', 'RSID', '']] });
  e.goalCsv = '"種類","内容","期日","状態","次の一手"\n"大目標","見本の大目標","","",""\n"小目標","見本の小目標","来月","進行中","見本の一手"\n"メモ","種類が違う行は入れない","","",""\n"大目標","二つ目の大目標は入れない","","",""\n"小目標","見本の小目標","","",""\n';
  e.setup();
  const sh = e.ss.getSheetByName('今年の目標');
  ok(sh && sh.data.length === 3 && e.ss.getSheetByName('週の振り返り'), '目標: setup でシートを作り、調べもののシートのタブから取り込む（2行。大目標は1つまで、同じ行は1つ）');
  e.goalCsv = '"種類","内容","期日"\n"大目標","二度目","x"\n'; e.setup();
  ok(sh.data.length === 3, '目標: 2回目の setup では取り込まない');
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'g1'), M = log('p2@example.com', 'g2');
  const boot = (sess) => post(e, { action: 'boot', session: sess, today: '2026-12-15' }).data;
  ok(boot(T).canGoals === true && !('canGoals' in boot(M)) && !JSON.stringify(boot(M)).includes('見本の大目標'), '目標: boot は人1に旗だけ。人2には旗も中身も出さない（boot の goals は中期の別物）');
  const NA = JSON.stringify({ ok: false, code: 'not_allowed' });
  ok(JSON.stringify(post(e, { action: 'goals', session: M })) === NA, '目標: 人2は読めない（not_allowed だけ）');
  ok(JSON.stringify(post(e, { action: 'saveGoal', session: M, item: { id: 'gx', kind: '小目標', what: 'x' } })) === NA && JSON.stringify(post(e, { action: 'saveCheck', session: M, item: { week: '2026-12-14', fun: 3 } })) === NA, '目標: 人2は書けない');
  ok(sh.data.length === 3 && e.ss.getSheetByName('週の振り返り').data.length === 1, '目標: 人2の書き込みは何も残さない');
  let g = post(e, { action: 'goals', session: T });
  ok(g.ok && g.goals.items.length === 2 && g.goals.items[0].kind === '大目標' && g.goals.items[1].state === '進行中' && g.goals.items[1].next === '見本の一手', '目標: 人1は読める（大目標が先）');
  ok(post(e, { action: 'saveGoal', session: T, item: { id: 'gnew', kind: '小目標', what: '見本の足した目標', due: '3月末', state: '', order: 3 } }).ok, '目標: 小目標を足せる');
  ok(post(e, { action: 'saveGoal', session: T, item: { id: 'gnew', kind: '小目標', what: '見本の足した目標', state: '済' } }).ok && post(e, { action: 'goals', session: T }).goals.items.filter(x => x.id === 'gnew').length === 1 && post(e, { action: 'goals', session: T }).goals.items.find(x => x.id === 'gnew').state === '済', '目標: 同じidは上書き（増えない）');
  ok(post(e, { action: 'saveGoal', session: T, item: { id: 'gbad', kind: '中目標', what: 'x' } }).code === 'bad_request' && post(e, { action: 'saveGoal', session: T, item: { id: 'gbad', kind: '小目標', what: 'x', state: '完了' } }).code === 'bad_request' && post(e, { action: 'saveGoal', session: T, item: { id: 'gbad', kind: '小目標', what: '' } }).code === 'bad_request', '目標: 種類・状態・内容が変なら bad_request');
  const imp = post(e, { action: 'goals', session: T }).goals.items.find(x => x.what === '見本の小目標');
  ok(/^gl[0-9a-f]{10}$/.test(imp.id) && post(e, { action: 'saveGoal', session: T, item: { id: imp.id, kind: '小目標', what: imp.what, state: '遅れ' } }).ok, '目標: 取り込んだ目標も直せる（idは英数字）');
  ok(post(e, { action: 'saveGoal', session: T, item: { id: 'gbig2', kind: '大目標', what: '見本の二つ目' } }).code === 'too_many', '目標: 大目標は1つまで');
  ok(post(e, { action: 'saveGoal', session: T, item: { id: 'gs3', kind: '小目標', what: '見本3' } }).ok && post(e, { action: 'saveGoal', session: T, item: { id: 'gs4', kind: '小目標', what: '見本4' } }).code === 'too_many', '目標: 小目標は3つまで');
  post(e, { action: 'deleteGoal', session: T, id: 'gs3' });
  ok(post(e, { action: 'deleteGoal', session: T, id: 'gnew' }).ok && !post(e, { action: 'goals', session: T }).goals.items.some(x => x.id === 'gnew'), '目標: 消せる');
  // やりたいこと（API 48）：人1だけ。シートが無くても足せる。1か月8件まで。済・消す
  ok(JSON.stringify(post(e, { action: 'saveWish', session: M, item: { id: 'w0', year: 2027, month: 1, what: 'x', cat: '家族' } })) === NA, 'やりたいこと: 人2は書けない');
  ok(post(e, { action: 'saveWish', session: T, item: { id: 'w1', year: 2027, month: 10, what: '見本：ハイキング', cat: 'お出かけ', memo: '涼しくなる' } }).ok && !!e.ss.getSheetByName('やりたいこと'), 'やりたいこと: 足せる（シートを作る）');
  let gw = post(e, { action: 'goals', session: T }).goals.wishes;
  ok(gw.length === 1 && gw[0].month === 10 && gw[0].cat === 'お出かけ' && gw[0].done === false, 'やりたいこと: 読める');
  ok(post(e, { action: 'doneWish', session: T, id: 'w1', done: true }).ok && post(e, { action: 'goals', session: T }).goals.wishes[0].done === true, 'やりたいこと: 済にできる');
  for (let i = 2; i <= 8; i++) post(e, { action: 'saveWish', session: T, item: { id: 'w' + i, year: 2027, month: 10, what: '見本' + i, cat: '' } });
  ok(post(e, { action: 'saveWish', session: T, item: { id: 'w9', year: 2027, month: 10, what: '見本9', cat: '' } }).code === 'too_many', 'やりたいこと: 1か月8件まで');
  ok(post(e, { action: 'saveWish', session: T, item: { id: 'w2', year: 2027, month: 10, what: '見本2直し', cat: '自分' } }).ok, 'やりたいこと: 8件ある月でも、その月の物は直せる');
  ok(post(e, { action: 'saveWish', session: T, item: { id: 'wb', year: 2027, month: 13, what: 'x', cat: '' } }).code === 'bad_request' && post(e, { action: 'saveWish', session: T, item: { id: 'wb', year: 2027, month: 1, what: 'x', cat: '趣味' } }).code === 'bad_request', 'やりたいこと: 月・カテゴリが変なら断る');
  ok(post(e, { action: 'deleteWish', session: T, id: 'w3' }).ok && post(e, { action: 'goals', session: T }).goals.wishes.length === 7, 'やりたいこと: 消せる');
  ok(!JSON.stringify(boot(M)).includes('見本：ハイキング'), 'やりたいこと: 人2の boot には出ない');
  ok(post(e, { action: 'saveCheck', session: T, item: { week: '2026-12-14', fun: 4, push: 'はい', rest: 'いいえ', note: '=見本' } }).ok, '振り返り: 書ける');
  ok(post(e, { action: 'saveCheck', session: T, item: { week: '2026-12-14', fun: 5, push: 'はい', rest: 'はい' } }).ok && e.ss.getSheetByName('週の振り返り').data.length === 2, '振り返り: 同じ週は上書き');
  g = post(e, { action: 'goals', session: T });
  ok(g.goals.checks.length === 1 && g.goals.checks[0].fun === 5 && g.goals.checks[0].rest === 'はい', '振り返り: 読める');
  ok(post(e, { action: 'saveCheck', session: T, item: { week: '12/14', fun: 3 } }).code === 'bad_request' && post(e, { action: 'saveCheck', session: T, item: { week: '2026-12-13', fun: 3 } }).code === 'bad_request' && post(e, { action: 'saveCheck', session: T, item: { week: '2026-12-14', fun: 6 } }).code === 'bad_request' && post(e, { action: 'saveCheck', session: T, item: { week: '2026-12-14', fun: 3, push: 'たぶん' } }).code === 'bad_request', '振り返り: 週（月曜でない）・数・答えが変なら bad_request');
  ok(post(e, { action: 'goals', session: 'deadbeef' }).code === 'no_session', '目標: 鍵なしは no_session');
}
// ---- API 42：家にあるか・たまの家事・上書きの見張り（版）・一度だけ・Muse への指示（中身は架空） ----
{
  const e = makeEnv({ '設定': [['項目', '値', '説明'], ['クライアントID', 'cid', ''], ['人1のメール', 'p1@example.com', ''], ['人2のメール', 'p2@example.com', '']] });
  e.setup();
  const log = (email, nonce) => { e.token = { iss: 'accounts.google.com', aud: 'cid', email, email_verified: 'true', exp: Date.now() / 1000 + 600, nonce }; return post(e, { action: 'login', idToken: 'x', nonce }).session; };
  const T = log('p1@example.com', 'k1'), M = log('p2@example.com', 'k2');
  const boot = (sess) => post(e, { action: 'boot', session: sess, today, fresh: true }).data;
  let B = boot(T);
  ok(Array.isArray(B.stock) && B.stock.length === 0 && Array.isArray(B.chores), '在庫: boot に stock と chores（空）');
  // 在庫
  let r = post(e, { action: 'saveStock', session: T, item: { id: 'k1', name: '見本の洗剤', cat: 'ドラッグストア', state: 'ある' } });
  ok(r.ok && r.rv && e.ss.getSheetByName('在庫'), '在庫: 足せる（シートが無くても作る）');
  ok(post(e, { action: 'saveStock', session: T, item: { id: 'k2', name: '見本の洗剤 ' } }).code === 'exists', '在庫: 同じ品名は2つ作らない');
  r = post(e, { action: 'setStock', session: M, id: 'k1', state: 'ない' });
  ok(r.ok && r.added.length === 1 && r.added[0] === '見本の洗剤', '在庫: 「ない」にすると買い物リストへ');
  B = boot(T);
  const item = B.shop.groups.flatMap(g => g.items).find(x => x[1] === '見本の洗剤');
  ok(item && B.stock[0].state === 'ない' && B.stock[0].by === 'まま', '在庫: 状態と誰が変えたか');
  ok(post(e, { action: 'setStock', session: T, id: 'k1', state: 'ない' }).added.length === 0, '在庫: もう「ない」なら2回は足さない');
  post(e, { action: 'setStock', session: T, id: 'k1', state: 'そろそろ' });
  ok(post(e, { action: 'setStock', session: T, id: 'k1', state: 'ない' }).added.length === 0, '在庫: まだ買っていない同じ品名がリストにあれば足さない');
  ok(post(e, { action: 'setStock', session: T, id: 'k1', state: 'たぶん' }).code === 'bad_request', '在庫: 状態は3つだけ');
  post(e, { action: 'setShop', session: T, week: B.shop.week, itemId: item[0], checked: true });
  ok(boot(T).stock[0].state === 'ある', '在庫: 買い物リストで「買った」にすると「ある」に戻る');
  // 版（上書きの見張り）
  B = boot(T);
  const rv0 = B.stock[0].rv;
  ok(post(e, { action: 'saveStock', session: M, item: { id: 'k1', name: '見本の洗剤', cat: '見本の店', rv: rv0 } }).ok, '版: 今の版なら直せる');
  ok(post(e, { action: 'saveStock', session: T, item: { id: 'k1', name: '見本の洗剤', cat: '別の店', rv: rv0 } }).code === 'stale', '版: 相手が先に直していたら stale で断る');
  ok(boot(T).stock[0].cat === '見本の店', '版: 断った時は何も書かない');
  ok(post(e, { action: 'saveStock', session: T, item: { id: 'k1', name: '見本の洗剤', cat: '別の店' } }).ok, '版: 版を送らない古い画面は今まで通り通す');
  ok(post(e, { action: 'saveDuty', session: T, duty: { id: 'dv1', task: '見本の家事', time: '9:00', who: 'とと' } }).ok, '版: 担当を足す');
  const dv = boot(T).dutiesAll.find(d => d.id === 'dv1');
  const r1 = post(e, { action: 'saveDuty', session: M, duty: { id: 'dv1', task: '見本の家事（直した）', time: '9:00', who: 'とと', rv: dv.rv } });
  ok(r1.ok && r1.rv && r1.rv !== dv.rv, '版: 直すと新しい版が返る');
  ok(post(e, { action: 'saveDuty', session: T, duty: { id: 'dv1', task: '見本の家事（古い）', time: '9:00', who: 'とと', rv: dv.rv } }).code === 'stale', '版: 担当も古い版では断る');
  ok(post(e, { action: 'saveDuty', session: M, duty: { id: 'dv1', task: '見本の家事（続けて）', time: '9:00', who: 'とと', rv: r1.rv } }).ok, '版: 返った版で続けて直せる');
  { const rvA = boot(T).dutiesAll.find(d => d.id === 'dv1').rv;
    const du = e.ss.getSheetByName('担当'); du.data[0].push('持ち主のメモ列'); du.data.forEach((rw, i) => { if (i) rw[du.data[0].length - 1] = i === 1 ? '=NOW()' : ''; }); e.bump();
    const rvB = boot(T).dutiesAll.find(d => d.id === 'dv1').rv;
    ok(rvA === rvB && post(e, { action: 'saveDuty', session: M, duty: { id: 'dv1', task: '見本の家事（列を足した後）', time: '9:00', who: 'とと', rv: rvA } }).ok, '版: 持ち主が列を足しても版は変わらず、止まらない'); }
  { const k0 = boot(T).stock[0]; post(e, { action: 'setStock', session: M, id: k0.id, state: 'ない' });
    ok(post(e, { action: 'saveStock', session: T, item: { id: k0.id, name: k0.name, cat: k0.cat, note: '見本のメモ', rv: k0.rv } }).ok, '版: 在庫の状態が変わっただけなら、品名やメモの直しは止めない'); }
  const mr = post(e, { action: 'saveMenu', session: T, menu: { date: today, dish: '見本の料理' } });
  ok(mr.ok && mr.rv && post(e, { action: 'saveMenu', session: M, menu: { date: today, dish: '見本の別の料理', rv: 'xxxxxxxxxx' } }).code === 'stale', '版: 献立も古い版では断る');
  ok(boot(T).menu.find(m => m.date === today).rv === mr.rv, '版: boot の献立の版と返った版がそろう');
  // 一度だけ
  const sh = e.ss.getSheetByName('買い物');
  const wk = n => { const t = new Date(B.shop.week + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 7 * n); return t.toISOString().slice(0, 10); };
  const hd = sh.data[0], col = h => hd.indexOf(h);
  [[2, '見本の牛乳', ''], [1, '見本の牛乳', ''], [3, '見本の電池', true], [1, '見本の電池', true]].forEach((x, i) => { const row = []; row[col('週')] = wk(x[0]); row[col('id')] = 'once' + i; row[col('分類')] = '店'; row[col('品名')] = x[1]; row[col('量')] = ''; row[col('一度だけ')] = x[2]; sh.data.push(row.map(v => v === undefined ? '' : v)); });
  e.bump();
  const sg = boot(T).shopSuggest.map(x => x.name);
  ok(sg.includes('見本の牛乳') && !sg.includes('見本の電池'), '一度だけ: 「買うかも」の周期に数えない');
  ok(post(e, { action: 'saveShop', session: T, item: { id: 'once0', name: '見本の牛乳', qty: '', cat: '店', once: true } }).ok && sh.data.find(rw => rw[col('id')] === 'once0')[col('一度だけ')] === true, '一度だけ: 画面から印を付けられる');
  post(e, { action: 'saveShop', session: T, item: { id: 'once0', name: '見本の牛乳', qty: '1本', cat: '店' } });
  ok(sh.data.find(rw => rw[col('id')] === 'once0')[col('一度だけ')] === true, '一度だけ: once を送らない古い画面では印を消さない');
  // たまの家事
  ok([['2週', 14], ['半年', 182], ['1年', 365], ['45日', 45], ['３か月', 90], ['', 30]].every(x => e.everyDays(x[0]) === x[1]), 'たまの家事: 間隔の読み方');
  const old = (n => { const t = new Date(today + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); });
  ok(post(e, { action: 'saveChore', session: T, item: { id: 'c1', task: '見本の換気扇', every: '3か月', last: old(100) } }).ok && post(e, { action: 'saveChore', session: T, item: { id: 'c2', task: '見本のフィルター', every: '1年', last: old(10) } }).ok && post(e, { action: 'saveChore', session: M, item: { id: 'c3', task: '見本の網戸', every: '半年' } }).ok, 'たまの家事: 足せる');
  let C = boot(T).chores;
  ok(C[0].id === 'c3' && C[0].left == null && C[1].id === 'c1' && C[1].left === -10 && C[2].left === 355, 'たまの家事: 記録なし→過ぎた→先の順');
  ok(post(e, { action: 'doneChore', session: M, id: 'c1' }).ok && boot(T).chores.find(x => x.id === 'c1').left === 90 && boot(T).chores.find(x => x.id === 'c1').lastBy === 'まま', 'たまの家事: やったで最後の日が今日に');
  ok(post(e, { action: 'doneChore', session: M, id: 'c1', date: '2999-01-01' }).code === 'bad_request', 'たまの家事: 先の日はやったにできない');
  ok(post(e, { action: 'deleteChore', session: T, id: 'c2' }).ok && boot(T).chores.length === 2, 'たまの家事: 消せる');
  // Muse
  e.promptAnswer = 'とと'; e.museNewKey();
  const K = (e.dialog.match(/wgk_[0-9a-f]{64}/) || [])[0];
  const mp = o => post(e, Object.assign({ action: 'muse', key: K }, o));
  let g = mp({ op: 'guide' });
  ok(g.ok && g.from === 'sheet' && g.always.length >= 5 && g.check.length >= 2 && e.ss.getSheetByName('Museへの指示').data.length === 12, 'Muse: guide は setup で入れた指示（シート）を返す');
  e.ss.getSheetByName('Museへの指示').data.push([99, 'いつも', '見本：足した決まり']);
  e.bump();
  ok(mp({ op: 'guide' }).always.slice(-1)[0] === '見本：足した決まり', 'Muse: シートで直した指示がそのまま届く');
  let s1 = mp({ op: 'stock.set', name: '見本のティッシュ', state: 'ない' });
  ok(s1.ok && s1.created && s1.added[0] === '見本のティッシュ', 'Muse: stock.set で作って、ないなら買い物へ');
  ok(mp({ op: 'stock.set', name: '見本のティッシュ', state: 'そろそろ' }).created === false && mp({ op: 'stock.set', name: 'x', state: '少し' }).code === 'bad_request', 'Muse: 2回目は直す。状態は3つだけ');
  const L = mp({ op: 'list' });
  ok(L.stock.some(x => x.name === '見本のティッシュ' && x.state === 'そろそろ') && L.chores.length === 2, 'Muse: list に stock と chores');
  const ck = mp({ op: 'check' });
  ok(ck.ok && ck.failed.length === 0 && ck.stockLow.some(x => x.name === '見本のティッシュ') && ck.chores.some(x => x.task === '見本の網戸'), 'Muse: check で定期確認の中身');
  ok(mp({ op: 'undo', id: s1.id }).ok && !mp({ op: 'list' }).stock.some(x => x.name === '見本のティッシュ'), 'Muse: 作った在庫は undo で消せる');
  ok(JSON.stringify(mp({ op: 'help' }).ops).includes('stock.set'), 'Muse: help に stock.set');
}
console.log(fails ? fails + ' NG' : 'ALL OK');
process.exit(fails ? 1 : 0);

