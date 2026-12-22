/**
 * 問い合わせフォーム送信ツール：スプレッドシート連携用 Apps Script
 *
 * 使い方
 *  1. 管理用スプレッドシートを開き「拡張機能 > Apps Script」を開く
 *  2. このファイルの中身を Code.gs に貼り付けて保存
 *  3. 「デプロイ > デプロイを管理 > 編集 > バージョン: 新バージョン > デプロイ」（URLは変わりません）
 *  ※「設定」以外のタブは、どれも送信リストとして使えます（担当者別にタブを増やせます）
 *    空のタブを追加すると、拡張機能が接続したときに見出し・チェック列・書式を自動で用意します
 *
 * 送信対象：「本文作成済み」にチェックがあり、ステータスが空欄の行
 * 二重送信の防止：送信前に行を「処理中」にしてから送る（同時に2台で動かしても同じ行は取り合わない）
 *   送信ボタンを押す直前に「送信中」にする。「送信中」の行は、止まっても自動で送り直さない（人が確認する）
 * 重複の防止：同じHP（ドメイン）に、どのタブでも送信済み・処理中なら送らず「重複」にする
 * 中断への備え：「処理中」のまま30分たった行は、止まったものとみなして再び送信対象にする
 * 大量の行への備え：未処理の行だけを50行ずつ渡す
 * 軽さ（タイムアウト対策）：判定にはURL・チェック・ステータス・日時の細い列だけを読み、本文は送る行の分だけ読む
 * 送り先の振り分け：L列「問い合わせ先指定URL」が入っていればそのURLへ送る（Instagram のURLなら DM、それ以外はそのページのフォーム）。
 *   空なら従来どおり B列のHPから問い合わせフォームを探す。B列が Instagram のURLなら DM で送る。
 *   DM で送る行もステータス・送信日時・理由は G・H・I 列に同じように書く（list は DM の行を、dmList はフォームの行を返さない）
 */

var SHEET_LIST = '送信リスト';   // シート名の指定がないときに使うシート
var SHEET_SETTINGS = '設定';
var PROCESSING = '処理中';
var SENDING = '送信中';
// 拡張機能が書き込めるステータス（これ以外の値は受け付けない）
var STATUS_LIST = ['', '送信済み', '要確認', 'フォームなし', '営業禁止', '要手動', '送信失敗', 'スキップ', '重複', 'DM不可'];
// 「送った（かもしれない）」とみなすステータス。同じHPへの重複送信の判定に使う
var SENT_LIKE = ['送信済み', SENDING, '要確認'];
var DUPLICATE = '重複';
var STALE_MINUTES = 30;
var DEFAULT_LIMIT = 50;

// 送信リストの列（1始まり）
var COL = {
  company: 1,   // A 会社名
  url: 2,       // B HP
  phone: 3,     // C 電話番号（管理用。フォームには使わない）
  subject: 4,   // D 件名
  body: 5,      // E 本文
  ready: 6,     // F 本文作成済み（チェックボックス）
  status: 7,    // G ステータス（拡張機能が書き込む）
  sentAt: 8,    // H 送信日時（拡張機能が書き込む。処理中は開始時刻）
  reason: 9,    // I 理由（拡張機能が書き込む）
  length: 10,   // J 本文文字数（シートの数式で自動計算）
  genre: 11,    // K ③ジャンル指定（任意。書いてあれば本文作成でこれを使う）
  target: 12    // L 問い合わせ先指定URL（任意。入っていればB列のHPより優先。Instagram のURLなら DM で送る）
};

function doPost(e) {
  var params = {};
  try {
    params = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'JSON を読み取れません' });
  }
  return handle_(params);
}

function handle_(p) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingsSheet = ss.getSheetByName(SHEET_SETTINGS);
  if (!settingsSheet) return json_({ ok: false, error: '「設定」タブが見つかりません（タブ名を「設定」にして、C2にAPIキーを入れてください）' });
  var key = String(settingsSheet.getRange('C2').getValue() || '').trim();
  if (!key || p.key !== key) {
    return json_({ ok: false, error: 'API キーが一致しません' });
  }
  try {
    if (p.action === 'sheets') return json_(sheets_(ss));
    if (p.action === 'list') return json_(list_(ss, p.sheet, p.limit, p.all));
    if (p.action === 'dmList') return json_(list_(ss, p.sheet, p.limit, p.all, 'dm'));
    if (p.action === 'claim') return json_(withLock_(function () { return claim_(ss, p); }));
    if (p.action === 'mark') return json_(withLock_(function () { return mark_(ss, p); }));
    if (p.action === 'result') return json_(withLock_(function () { return result_(ss, p); }));
    if (p.action === 'composeList') return json_(composeList_(ss, p.sheet, p.limit, p.skip));
    if (p.action === 'compose') return json_(withLock_(function () { return compose_(ss, p); }));
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
  return json_({ ok: false, error: '不明な action です' });
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'シートが混み合っています。少し待って再実行してください' };
  try { return fn(); } finally { lock.releaseLock(); }
}

function listSheets_(ss) {
  return ss.getSheets().filter(function (sh) { return sh.getName() !== SHEET_SETTINGS; });
}

function sheets_(ss) {
  var list = listSheets_(ss);
  list.forEach(function (sh) {
    if (sh.getLastRow() === 0) setupSheet_(sh);  // 空の新しいタブだけ準備する
    else addTargetHeader_(sh);                   // 前からあるタブには、L列「問い合わせ先指定URL」の見出しだけ足す（A〜K列はそのまま）
    addSummary_(sh, false);                      // N〜P列の上部に集計（送付率・フォームなし・日別件数）を置く（空いているときだけ）
  });
  return { ok: true, sheets: list.map(function (sh) { return sh.getName(); }) };
}

var HEADERS = ['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '③ジャンル指定（任意）', '問い合わせ先指定URL（任意・Instagram可）'];
var VALIDATION_LIST = ['送信待ち', '処理中', '送信中', '送信済み', '要確認', 'フォームなし', '営業禁止', '要手動', '送信失敗', '重複', 'スキップ', 'DM不可'];

// 新しいタブに、送信リストと同じ見出し・チェック列・ステータスの選択肢・書式を入れる
function setupSheet_(sh) {
  var rows = Math.max(sh.getMaxRows(), 1000);
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  if (sh.getMaxColumns() < HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), HEADERS.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#e8f0fe');
  sh.setFrozenRows(1);
  sh.getRange(2, COL.ready, rows - 1, 1).insertCheckboxes();
  sh.getRange(2, COL.status, rows - 1, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(VALIDATION_LIST, true).setAllowInvalid(true).build());
  sh.getRange(2, 10).setFormula('=ARRAYFORMULA(IF(E2:E="",,LEN(E2:E)))');
  sh.getRange(1, 1, rows, HEADERS.length).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setVerticalAlignment('top');
  sh.setRowHeights(1, rows, 21);
  [160, 220, 120, 160, 300, 90, 100, 120, 220, 80, 160, 220].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
}

// ---------- 集計（各タブの上部・N〜P列の3セル分） ----------
// 行は1行も足さない（1行目が見出し・2行目からデータという前提を崩さない）。A〜L列にも触らない。
// 中身はすべて数式なので、拡張機能が書き込むたびに自動で更新される。
//   N1 送付率 / O1 フォームなし / P1 本日の送信（1行目は固定行なので、スクロールしても見える）
//   N2:P2 見出し「日付・送信済み・要確認」、N3:P16 直近14日の日別件数（新しい日が上）
var SUMMARY_COL = 14;   // N列
var SUMMARY_DAYS = 14;
var SUMMARY_HEAD = '日付';
// 送付率の分母：実際に送ろうとして結果が出た行（重複・スキップ・処理中・送信中・空欄は数えない）
var SUMMARY_TRIED = ['送信済み', '要確認', 'フォームなし', '営業禁止', '要手動', '送信失敗', 'DM不可'];

// force=false：N1:P16 が空のときだけ置く / force=true：前に置いた集計なら置き直す（手で何か書いてあれば触らない）
function addSummary_(sh, force) {
  var rows = SUMMARY_DAYS + 2;
  if (sh.getMaxColumns() < SUMMARY_COL + 2) sh.insertColumnsAfter(sh.getMaxColumns(), SUMMARY_COL + 2 - sh.getMaxColumns());
  if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
  var area = sh.getRange(1, SUMMARY_COL, rows, 3);
  var empty = area.getFormulas().every(function (r) { return r.every(function (f) { return !f; }); }) &&
              area.getValues().every(function (r) { return r.every(function (v) { return v === ''; }); });
  var ours = String(sh.getRange(2, SUMMARY_COL).getValue()) === SUMMARY_HEAD;
  if (!empty && !(force && ours)) return false;

  var st = '$G$2:$G', day = 'IFERROR(INT($H$2:$H),IFERROR(DATEVALUE(LEFT($H$2:$H,10)),0))';
  var tried = 'SUMPRODUCT(COUNTIF(' + st + ',{"' + SUMMARY_TRIED.join('","') + '"}))';
  var sent = 'COUNTIF(' + st + ',"送信済み")';
  var f = [[
    '="送付率 "&IF(' + tried + '=0,"-",TEXT(' + sent + '/' + tried + ',"0.0%"))',
    '="フォームなし "&COUNTIF(' + st + ',"フォームなし")',
    '="本日 "&SUMPRODUCT((' + st + '="送信済み")*(' + day + '=TODAY()))&"件"'
  ]];
  var d = [];
  for (var i = 0; i < SUMMARY_DAYS; i++) {
    var r = 3 + i, c = 'N' + r;
    d.push(['=TODAY()-' + i,
            '=SUMPRODUCT((' + st + '="送信済み")*(' + day + '=' + c + '))',
            '=SUMPRODUCT((' + st + '="要確認")*(' + day + '=' + c + '))']);
  }
  area.clearContent();
  sh.getRange(1, SUMMARY_COL, 1, 3).setFormulas(f).setFontWeight('bold').setBackground('#fce8b2')
    .setNote('送付率＝送信済み ÷（' + SUMMARY_TRIED.join('・') + '）。重複・スキップ・処理中・送信中・空欄は分母に入れません');
  sh.getRange(2, SUMMARY_COL, 1, 3).setValues([[SUMMARY_HEAD, '送信済み', '要確認']]).setFontWeight('bold').setBackground('#fef7e0');
  sh.getRange(3, SUMMARY_COL, SUMMARY_DAYS, 3).setFormulas(d);
  sh.getRange(3, SUMMARY_COL, SUMMARY_DAYS, 1).setNumberFormat('m/d(ddd)');
  sh.getRange(1, SUMMARY_COL, rows, 3).setHorizontalAlignment('left');
  return true;
}

// メニュー「送信ツール > 集計を置く・作り直す」から、全タブに集計を置く
function onOpen() {
  SpreadsheetApp.getUi().createMenu('送信ツール').addItem('集計を置く・作り直す', 'refreshSummaries').addToUi();
}
function refreshSummaries() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var done = [], skipped = [];
  listSheets_(ss).forEach(function (sh) { (addSummary_(sh, true) ? done : skipped).push(sh.getName()); });
  var msg = '集計を置きました：' + (done.join('、') || 'なし');
  if (skipped.length) msg += '\nN1〜P16 にほかの内容があるため置かなかったタブ：' + skipped.join('、');
  SpreadsheetApp.getUi().alert(msg);
}

// 前からあるタブに L列「問い合わせ先指定URL」の見出しを足す（見出しが空のときだけ。中身には触らない）
function addTargetHeader_(sh) {
  if (sh.getMaxColumns() < COL.target) sh.insertColumnsAfter(sh.getMaxColumns(), COL.target - sh.getMaxColumns());
  var h = sh.getRange(1, COL.target);
  if (String(h.getValue()).trim()) return;
  h.setValue(HEADERS[COL.target - 1]).setFontWeight('bold').setBackground('#e8f0fe');
  sh.setColumnWidth(COL.target, 220);
}

function listSheet_(ss, name) {
  name = String(name || '').trim();
  var sh = name ? ss.getSheetByName(name) : (ss.getSheetByName(SHEET_LIST) || listSheets_(ss)[0]);  // 指定なしなら「送信リスト」、なければ先頭のタブ
  if (!sh || sh.getName() === SHEET_SETTINGS) {
    var names = listSheets_(ss).map(function (s) { return s.getName(); });
    throw new Error('シート「' + (name || SHEET_LIST) + '」が見つかりません（今あるタブ：' + (names.join('、') || 'なし') + '）');
  }
  return sh;
}

// 判定用の細い列だけを読む（本文は読まない）。戻り値は列番号で引ける配列（[url, ready, status, sentAt] を COL の位置に置く）
function values_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var n = last - 1;
  var url = sh.getRange(2, COL.url, n, 1).getValues();
  var fgh = sh.getRange(2, COL.ready, n, 3).getValues();   // F 本文作成済み / G ステータス / H 送信日時
  var tg = sh.getMaxColumns() >= COL.target ? sh.getRange(2, COL.target, n, 1).getValues() : null;   // L 問い合わせ先指定URL
  // 統合ブックのタブ：見出し「管理ID（統合ブック）」「OFZA状況」の列も読む（記載済みでない行は、G列が空でも送らない）
  var lc = sh.getLastColumn(), hs = lc ? sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (x) { return String(x).trim(); }) : [];
  var hc = hs.indexOf('管理ID（統合ブック）'), oc = hs.indexOf('OFZA状況');
  var hid = hc >= 0 ? sh.getRange(2, hc + 1, n, 1).getValues() : null;
  var ost = hid && oc >= 0 ? sh.getRange(2, oc + 1, n, 1).getValues() : null;
  var out = new Array(n);
  for (var i = 0; i < n; i++) {
    var r = [];
    r[COL.url - 1] = url[i][0];
    r[COL.ready - 1] = fgh[i][0];
    r[COL.status - 1] = fgh[i][1];
    r[COL.sentAt - 1] = fgh[i][2];
    r[COL.target - 1] = tg ? tg[i][0] : '';
    if (hid) { r[12] = hid[i][0]; r[16] = ost ? ost[i][0] : ''; }   // M 管理ID ／ Q OFZA状況（統合ブックのタブだけ）
    out[i] = r;
  }
  return out;
}

// 実際に送る先：L列「問い合わせ先指定URL」があればそれ、なければB列のHP
function dest_(r) {
  return String(r[COL.target - 1] || '').trim() || String(r[COL.url - 1] || '').trim();
}

// Instagram のアカウント名（instagram.com/xxx、@xxx）。Instagram でなければ ''
function igHandle_(v) {
  var s = String(v || '').normalize('NFKC').trim();
  var m = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
  if (m && !/^(p|reel|reels|stories|explore|accounts|direct|tv)$/i.test(m[1])) return m[1].toLowerCase();
  m = s.match(/^@([A-Za-z0-9._]{1,30})$/);
  return m ? m[1].toLowerCase() : '';
}

// Instagram の URL・@アカウント名か（投稿のURLなどアカウント名が読めないものも Instagram として扱い、DM側で「DM不可」にする）
function isInstagram_(v) {
  var s = String(v || '').normalize('NFKC').trim();
  return /^@[A-Za-z0-9._]+$/.test(s) || /^(?:https?:\/\/)?(?:[a-z]+\.)?(?:instagram\.com|instagr\.am)(?:[\/?#]|$)/i.test(s);
}

// 重複判定のキー：Instagram はアカウント名、それ以外はドメイン
function destKey_(r) {
  var d = dest_(r);
  var h = igHandle_(d);
  return h ? 'instagram.com/' + h : domain_(d);
}

// HPのURLからドメインを取り出す（www. と末尾の / は無視）
// 共用のドメイン（1つのドメインに多くの店・会社のページがあるもの）は、ドメイン＋最初のフォルダまでで見分ける
var SHARED_HOSTS = /(^|\.)(github\.io|sites\.google\.com|ameblo\.jp|note\.com|peraichi\.com|instagram\.com|facebook\.com|hotpepper\.jp|tabelog\.com|stores\.jp|base\.shop|lit\.link|linktr\.ee|crayonsite\.net|wixsite\.com|jimdofree\.com|fc2\.com|blogspot\.com|hatenablog\.com|netlify\.app)$/;
function domain_(url) {
  var u = String(url || '').normalize('NFKC').trim().toLowerCase();
  var m = u.match(/^(?:https?:\/\/)?([^\/?#:]+)(?::\d+)?(\/[^?#]*)?/);
  if (!m) return '';
  var host = m[1].replace(/\.$/, '').replace(/^(www|m|sp)\./, '');
  if (SHARED_HOSTS.test(host)) {
    var seg = String(m[2] || '').split('/').filter(function (x) { return x; });
    if (/sites\.google\.com|peraichi\.com/.test(host)) return host + '/' + seg.slice(0, 2).join('/');
    if (seg.length && !/\.(html?|php)$/.test(seg[0])) return host + '/' + seg[0];
  }
  return host;
}

// 数式として動いてしまう値（= + @ で始まる）は文字として書き込む
function safe_(v) {
  v = String(v == null ? '' : v);
  return /^[=+@]/.test(v) ? "'" + v : v;
}

// 行ごとの「処理中」の持ち主（拡張機能が送ってくる claimId）を6時間覚えておく
function claimKey_(sheetName, row) { return 'claim:' + sheetName + ':' + row; }
function claimOwner_(sheetName, row) { return CacheService.getScriptCache().get(claimKey_(sheetName, row)); }

function isStale_(sentAt) {
  var t = sentAt instanceof Date ? sentAt.getTime() : Date.parse(String(sentAt).replace(/\//g, '-').replace(' ', 'T') + ':00+09:00');
  return !t || (Date.now() - t) > STALE_MINUTES * 60 * 1000;
}

function isPending_(r) {
  if (r[COL.ready - 1] !== true) return false;                 // 本文作成済みのチェックがない行は送らない
  if (!String(r[COL.url - 1]).trim()) return false;
  // 統合ブックの行（M列に管理ID）は、OFZA状況が「記載済み（送付許可）」のときだけ送る（G列が消されても送らない）（1.8.3）
  if (String(r[12] == null ? '' : r[12]).trim() && !/^記載済み/.test(String(r[16] == null ? '' : r[16]).trim())) return false;
  var status = String(r[COL.status - 1]).trim();
  if (status === '' || status === '未送信') return true;
  if (status === PROCESSING) return isStale_(r[COL.sentAt - 1]); // 止まったままの行だけ再対象（送信ボタンを押す前の行）
  return false;                                                 // 「送信中」は押した後なので、自動では再対象にしない
}

// 未処理の行だけを、同じドメインは1件にまとめて limit 行まで返す
// channel: 'form'（既定）＝問い合わせフォームで送る行 / 'dm'＝Instagram の DM で送る行
function list_(ss, sheetName, limit, all, channel) {
  var sh = listSheet_(ss, sheetName);
  limit = Math.max(1, Math.min(500, Number(limit) || DEFAULT_LIMIT));
  var values = values_(sh);
  var rows = [];
  var pending = 0;
  var seen = {};
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    // all（試験モード）：ステータスに関係なく、HPのある行をすべて返す（書き込みはしない）
    if (all ? !String(r[COL.url - 1]).trim() : !isPending_(r)) continue;
    if (isInstagram_(dest_(r)) !== (channel === 'dm')) continue;   // フォームの行と DM の行を分ける
    pending++;
    var d = destKey_(r);
    if (rows.length >= limit || seen[d]) continue;
    seen[d] = true;
    rows.push({ row: i + 2, url: String(r[COL.url - 1]).trim(), target: String(r[COL.target - 1] || '').trim() });
  }
  // 本文などは、送る行の範囲だけまとめて1回で読む
  if (rows.length) {
    var first = rows[0].row, lastRow = rows[rows.length - 1].row;
    var block = sh.getRange(first, 1, lastRow - first + 1, COL.body).getValues();
    var genres = sh.getRange(first, COL.genre, lastRow - first + 1, 1).getValues();
    rows.forEach(function (x) {
      var b = block[x.row - first];
      x.company = String(b[COL.company - 1]);
      x.subject = String(b[COL.subject - 1]);
      x.body = String(b[COL.body - 1]);
      x.genre = String(genres[x.row - first][0] || '').trim();
      if (channel === 'dm') x.handle = igHandle_(x.target || x.url);
    });
  }
  return { ok: true, sheet: sh.getName(), keywords: keywords_(ss), rows: rows, pending: pending };
}

// 行の並び替えや削除で行番号がずれても、HPのURLで正しい行を探し直す
function findRow_(sh, values, p, test) {
  var row = Number(p.row);
  var url = String(p.url || '').trim();
  if (row >= 2 && row - 2 < values.length && String(values[row - 2][COL.url - 1]).trim() === url && test(values[row - 2])) return row;
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][COL.url - 1]).trim() === url && test(values[i])) return i + 2;
  }
  return 0;
}

// 同じドメインが、どのタブかで送信済み・処理中になっていないか
function findDuplicate_(ss, d, selfSheet, selfRow) {
  var sheets = listSheets_(ss);
  for (var s = 0; s < sheets.length; s++) {
    var values = values_(sheets[s]);
    for (var i = 0; i < values.length; i++) {
      if (sheets[s].getName() === selfSheet && i + 2 === selfRow) continue;
      var st = String(values[i][COL.status - 1]).trim();
      if (SENT_LIKE.indexOf(st) < 0 && !(st === PROCESSING && !isStale_(values[i][COL.sentAt - 1]))) continue;
      if (destKey_(values[i]) === d) return { sheet: sheets[s].getName(), row: i + 2, status: st };
    }
  }
  return null;
}

// 送信を始める前に行を「処理中」にする。対象外・重複なら断る
function claim_(ss, p) {
  var sh = listSheet_(ss, p.sheet);
  var values = values_(sh);
  // 同じ claimId での取り直し（通信のやり直し）なら、すでに取れているものとして返す
  if (p.claimId) {
    var mine = findRow_(sh, values, p, function (r) { return String(r[COL.status - 1]).trim() === PROCESSING; });
    if (mine && claimOwner_(sh.getName(), mine) === String(p.claimId)) return { ok: true, claimed: true, row: mine };
  }
  var row = findRow_(sh, values, p, isPending_);
  if (!row) return { ok: true, claimed: false, reason: '対象外（処理済み・処理中・本文未作成、または行が見つからない）' };
  var dup = findDuplicate_(ss, destKey_(values[row - 2]), sh.getName(), row);
  if (dup) {
    var why = (igHandle_(dest_(values[row - 2])) ? '同じInstagramアカウントに' : '同じHPに') + dup.status + '（' + dup.sheet + ' ' + dup.row + '行目）';
    sh.getRange(row, COL.status, 1, 3).setValues([[DUPLICATE, '', why]]);
    return { ok: true, claimed: false, duplicate: true, reason: why };
  }
  sh.getRange(row, COL.status, 1, 3).setValues([[PROCESSING, now_(), '']]);
  if (p.claimId) CacheService.getScriptCache().put(claimKey_(sh.getName(), row), String(p.claimId), 21600);
  return { ok: true, claimed: true, row: row };
}

// 送信ボタンを押す直前に「送信中」にする（この後は止まっても自動で送り直さない）
function mark_(ss, p) {
  var sh = listSheet_(ss, p.sheet);
  var values = values_(sh);
  var row = findRow_(sh, values, p, function (r) { return String(r[COL.status - 1]).trim() === PROCESSING; });
  if (!row) return { ok: false, error: '「処理中」の行が見つかりません' };
  var owner = claimOwner_(sh.getName(), row);
  if (p.claimId && owner && owner !== String(p.claimId)) return { ok: false, error: '別の実行がこの行を処理しています' };
  sh.getRange(row, COL.status).setValue(SENDING);
  return { ok: true, row: row };
}

function result_(ss, p) {
  var sh = listSheet_(ss, p.sheet);
  var values = values_(sh);
  var row = findRow_(sh, values, p, function (r) { var st = String(r[COL.status - 1]).trim(); return st === PROCESSING || st === SENDING; });
  if (!row) return { ok: false, error: '書き込む行が見つかりません（URL: ' + p.url + '）' };
  var owner = claimOwner_(sh.getName(), row);
  if (p.claimId && owner && owner !== String(p.claimId)) return { ok: false, error: '別の実行がこの行を処理しています（書き込みませんでした）' };
  var status = String(p.status || '');
  if (STATUS_LIST.indexOf(status) < 0) return { ok: false, error: '使えないステータスです: ' + status };
  var cur = String(values[row - 2][COL.status - 1]).trim();
  // 送信ボタンを押した後の行を、空欄（再送対象）には戻さない
  if (cur === SENDING && status === '') { status = '要確認'; p.note = (p.note ? p.note + ' / ' : '') + '送信ボタンを押した後に中断'; }
  var sent = status === '送信済み';
  sh.getRange(row, COL.status, 1, 3).setValues([[
    status,
    sent || status === '要確認' ? now_() : '',
    sent ? '' : safe_(String(p.note || '').slice(0, 500))
  ]]);
  if (status === '' || status !== PROCESSING) CacheService.getScriptCache().remove(claimKey_(sh.getName(), row));
  return { ok: true, row: row };
}

// ---------- 本文作成 ----------
// 統合ブック（営業アプローチの振り分け）が「本文作成まで（送付は待つ）」で足した行の G。送信の対象にはならない（isPending_ は空欄だけを見る）
var HOLD_STATUS = '送信待ち';
// 対象：会社名(A)とHP(B)があり、本文(E)が空で、ステータス(G)が空か「送信待ち」の行。本文の有無は J（文字数）で軽く判定する
function composeList_(ss, sheetName, limit, skip) {
  var sh = listSheet_(ss, sheetName);
  limit = Math.max(1, Math.min(200, Number(limit) || DEFAULT_LIMIT));
  var skipSet = {};
  (skip || []).forEach(function (r) { skipSet[r] = true; });
  var last = sh.getLastRow();
  if (last < 2) return { ok: true, sheet: sh.getName(), rows: [], pending: 0 };
  var n = last - 1;
  var ab = sh.getRange(2, 1, n, 2).getValues();
  var g = sh.getRange(2, COL.status, n, 1).getValues();
  var j = sh.getRange(2, COL.length, n, 1).getValues();
  var rows = [], pending = 0;
  for (var i = 0; i < n; i++) {
    if (!String(ab[i][0]).trim() || !String(ab[i][1]).trim()) continue;
    var gs = String(g[i][0]).trim();
    if (String(j[i][0]).trim() !== '' || (gs !== '' && gs !== HOLD_STATUS)) continue;   // 「送信待ち」（統合ブックが止めている行）も本文は作る
    pending++;
    if (rows.length >= limit || skipSet[i + 2]) continue;
    rows.push({ row: i + 2, company: String(ab[i][0]).replace(/[\r\n\t]+/g, '').trim(), url: String(ab[i][1]).trim() });
  }
  if (rows.length) {
    var first = rows[0].row, lastRow = rows[rows.length - 1].row;
    var k = sh.getRange(first, COL.genre, lastRow - first + 1, 1).getValues();
    rows.forEach(function (x) { x.genre = String(k[x.row - first][0] || '').trim(); });
  }
  return { ok: true, sheet: sh.getName(), rows: rows, pending: pending };
}

// 件名(D)・本文(E)を書き込み、本文作成済み(F)にチェックを入れる。失敗のときは理由(I)だけ書く。書いている間に人が本文を入れていたら上書きしない
function compose_(ss, p) {
  var sh = listSheet_(ss, p.sheet);
  var row = Number(p.row);
  if (!(row >= 2 && row <= sh.getLastRow())) return { ok: false, error: '行が見つかりません' };
  var cur = sh.getRange(row, 1, 1, COL.body).getValues()[0];
  if (String(cur[COL.url - 1]).trim() !== String(p.url || '').trim()) return { ok: false, error: '行がずれています（URLが一致しません）' };
  if (String(cur[COL.body - 1]).trim()) return { ok: true, written: false, reason: '本文がすでに入っています' };
  if (p.subject && p.body) {
    sh.getRange(row, COL.subject, 1, 3).setValues([[safe_(p.subject), safe_(p.body), true]]);   // D件名・E本文を入れ、F本文作成済みにチェック
    sh.getRange(row, COL.reason).setValue(p.note ? safe_(String(p.note).slice(0, 500)) : '');
    return { ok: true, written: true };
  }
  sh.getRange(row, COL.reason).setValue('本文作成不可：' + safe_(String(p.note || '').slice(0, 480)));
  return { ok: true, written: false };
}

function keywords_(ss) {
  var sh = ss.getSheetByName(SHEET_SETTINGS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 1).getValues()
    .map(function (r) { return String(r[0]).trim(); })
    .filter(function (s) { return s; });
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
