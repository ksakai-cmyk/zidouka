/**
 * 送付ハブ（中間ハブ）v1.0.0
 *
 * 担当するのは「集計」と「割り振り」だけ。送るのは2個の送付スプレッドシートのツールで、ここからは送らない。
 *
 *   リスト：〇〇（追加シート）→ マスター（一次確認）→ 営業対象：〇〇 → 割り振り
 *        ├ フォーム → 問い合わせフォーム送信リスト
 *        └ メール   → 一括送信ツール 管理シート
 *   送付シートの送信日時・結果・理由 → マスター（済＋日付で保管し、2か月で確かめ直し。次は別の手段へ）
 *
 * 守ること
 *  - 送付シートには新しい行を足すだけ。書くのは会社の基本情報と管理IDだけで、件名・本文・承認・チェック・ステータスには書かない
 *    （どちらのツールも、本文のない行は送らない。人が「送信開始」を押すまで何も始まらない）
 *  - 今ある行は変えない
 *  - 2個の送付シートの全タブを毎回読み、未送付で載っている会社・送付から期間のたっていない会社には割り振らない
 *  - どちらかのシートが読めない回は、割り振らない
 */
var VERSION = '1.0.0';
var SH = { master: 'マスター', sum: '集計', sent: '送付記録', cfg: '設定', log: '実行ログ' };
var LIST_PREFIX = 'リスト：', TARGET_PREFIX = '営業対象：', LIST_STATUS = 'ハブ';
var LIST_HEADERS = ['会社名', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '問い合わせの種類', '連絡方法', '所在地', LIST_STATUS];
var HEADERS = ['管理ID', '取込日', 'リスト', '会社名', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '問い合わせの種類', '所在地', '希望の手段', '手動指定',
  '状況', '済', '反応', '反応日', '反応メモ', '一次確認', '一次確認メモ', '一次確認日時', '確認に使ったナビ', '戻り日', '送付シートの状態', '回', '割り振り先', '割り振り日時', '送付結果', '送信日時', '備考',
  '使えない手段', 'フォーム最終送付', 'メール最終送付', '送付履歴', '最終更新'];
var BY_HAND = '手動', RECHECK = '割り振り前に、最新の全件ナビで確かめ直し';
var SENT_HEADERS = ['キー', '送信日時', '手段', '結果', 'リスト', '会社名', '管理ID', '回', '割り振り元', '場所'];   // 1回の送付＝1行。消さずにためる
var CLAIM = '確認中', CLAIM_MS = 30 * 60000, BUDGET_MS = 240000, IMPORT_MAX = 5000;
var ST = { un: '未確認', ok: '営業対象', wait: '送付待ち', done: '済', exist: '送付シートにあり・未送付', ng: '対応できない', unknown: '判定不可', check: '要確認', none: '使える手段なし', out: '除外', talk: '商談', reply: '返信', no: '断り' };
var ST_ORDER = [ST.un, ST.ok, ST.wait, ST.done, ST.reply, ST.talk, ST.no, ST.exist, ST.none, ST.check, ST.unknown, ST.ng, ST.out];
var REACT = ['商談', '返信', '断り'];                           // 「反応」列に入れられる値。入っている会社は、期間がたっても営業対象に戻さない
var CFG = [
  ['割り振りを送付シートに書き込む', 'いいえ', '「はい」＝営業対象の会社を、2個の送付シートに新しい行として足します。「いいえ」＝確認と集計だけ'],
  ['送付待ちの上限（フォーム）', 200, 'まだ送っていない割り振り済みの会社が、この数になるまで足します。送った分だけ次が入ります'],
  ['送付待ちの上限（メール）', 200, '同じく、メール'],
  ['次に送るまでの月数', 2, '切り替え日から後の送付（OFZA の備考を含む）は、送付日からこの月数がたつと、もう一度一次確認を通し、前と違う手段を優先して割り振ります'],
  ['切り替え日より前の送付の月数', 1, '切り替え日より前の送付・備考に使う月数'],
  ['切り替え日', '2026/12/22', 'この日から後の送付に「次に送るまでの月数」を使います'],
  ['全件ナビを古いとみなす時間', 36, '全件ナビの最新日時からこの時間がたっていたら、割り振りを止めます（集計タブに表示）'],
  ['一次確認の有効日数', 7, '割り振るときに一次確認がこれより古ければ、割り振らずに確かめ直します'],
  ['フォーム送信ブックID', '1KJFTzmvtEW48DNmOrPW__nkd33eybEFEtqRbEMS4NIE', '問い合わせフォーム送信リスト'],
  ['フォーム送信タブ', '酒井', '行を足すタブ'],
  ['メール送信ブックID', '13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE', '一括送信ツール 管理シート'],
  ['メール送信タブ', '酒井M　クリニック', '行を足すタブ'],
  ['全件ナビID', '1P9YV3mEK_K0hQU075Q83ZgGOpHM1Y_efTy-v6QOyiB8', '一次確認に使う OFZA の写し（読むだけ）'],
  ['合言葉（ツール連携）', '', 'OFZA照合ツールと同じ値（初期設定で自動で作ります）']
];
// 送付シートの列（1始まり）。id はハブが使う列で、ほかの用途に使われていないことを毎回確かめる
// フォームの M列は使わない（フォーム送信ツールが、M列に管理IDのある行を別の仕組みの行とみなすため）
var FORM = { head: 1, name: 1, url: 2, phone: 3, body: 5, status: 7, at: 8, why: 9, target: 12, id: 18 };
var MAIL = { head: 2, name: 1, phone: 2, url: 3, email: 4, form: 5, body: 8, status: 10, at: 11, why: 12, id: 20 };
var ID_HEADER = '管理ID（送付ハブ）';
var SENT = ['送信済み', '要確認', '送信中', '処理中', '済み'];       // 要確認＝届いたか分からない。二重に送らないよう、送った扱い
var FAILED = ['フォームなし', '要手動', '送信失敗', 'スキップ', '重複', 'DM不可', 'エラー'];
var BANNED = ['営業禁止', '廃業'];

/* ================================================================ メニュー・初期設定 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('送付ハブ')
    .addItem('今すぐ動かす', 'runNow').addItem('リストのシートを追加', 'addList').addSeparator()
    .addItem('初期設定', 'setup').addItem('自動実行を入れる（10分ごと）', 'installTrigger').addItem('自動実行を止める', 'removeTrigger').addToUi();
}
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  var c = sheet_(ss, SH.cfg);
  if (!c.getLastRow()) head_(c, ['項目', '値', '説明']);
  var have = {}; c.getRange(1, 1, c.getLastRow(), 1).getDisplayValues().forEach(function (r) { have[r[0]] = 1; });
  CFG.forEach(function (d) { if (!have[d[0]]) c.appendRow([d[0], d[0].indexOf('合言葉') === 0 ? Utilities.getUuid().replace(/-/g, '') : d[1], d[2]]); });
  c.setColumnWidth(1, 240); c.setColumnWidth(2, 360); c.setColumnWidth(3, 620);
  var m = sheet_(ss, SH.master);
  if (!m.getLastRow()) {
    head_(m, HEADERS); m.setFrozenColumns(4);
    var n = m.getMaxRows() - 1, H = HEADERS.indexOf.bind(HEADERS);
    m.getRange(2, H('電話番号') + 1, n, 1).setNumberFormat('@');
    m.getRange(2, H('手動指定') + 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['フォーム', 'メール', '除外'], true).setAllowInvalid(false).build());
    m.getRange(2, H('一次確認') + 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['対応できる', '送付済み', '対応できない', '判定不可'], true).setAllowInvalid(true).build());
    m.getRange(2, H('反応') + 1, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(REACT, true).setAllowInvalid(false).build());
    m.getRange(1, H('反応') + 1).setNote('「商談」「返信」「断り」のどれか（AI が入れる欄）。日付は「反応日」に 2026/12/22 の形、内容は「反応メモ」に。入っている会社は、期間がたっても営業対象に戻しません。空にすると元の流れに戻ります');
    m.getRange(1, H('手動指定') + 1).setNote('「除外」か、送る手段を選びます。自動の割り振りより優先します');
    m.getRange(1, H('一次確認') + 1).setNote('ここを直すと、状況・営業対象・集計が変わります。空にすると、もう一度確かめます');
  }
  sheet_(ss, SH.sum);
  var l = sheet_(ss, SH.log); if (!l.getLastRow()) head_(l, ['日時', '内容']);
  views_(ss);
  return 'ok';
}
function addList() {
  var ui = SpreadsheetApp.getUi(), r = ui.prompt('リストの名前', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) { ensureList_(r.getResponseText().trim()); views_(SpreadsheetApp.getActiveSpreadsheet()); }
}
function ensureList_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), t = (LIST_PREFIX + name).slice(0, 95), sh = ss.getSheetByName(t);
  if (!sh) { sh = ss.insertSheet(t); head_(sh, LIST_HEADERS); }
  return sh;
}
function removeTrigger() { ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); }); }
function installTrigger() { removeTrigger(); ScriptApp.newTrigger('runHub').timeBased().everyMinutes(10).create(); }
function runNow() { SpreadsheetApp.getActiveSpreadsheet().toast(runHub(), '送付ハブ', 10); }

/* ================================================================ 1回の実行 */
function runHub() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return '前の回がまだ動いています';
  try {
    var ctx = { t0: Date.now(), cfg: readCfg_(), sent: [] }, out = [], mt = master_();
    out.push(importLists_(mt, ctx));
    var books = readBooks_(ctx, mt);
    out.push(collect_(mt, books, ctx));
    out.push(nextRound_(mt, ctx));
    out.push(applyExisting_(mt, books, ctx));
    mt.rows.forEach(derive_);
    ctx.nav = navState_(ctx.cfg);
    out.push(allocate_(mt, books, ctx));
    mt.flush(); saveSent_(ctx.sent);
    views_(SpreadsheetApp.getActiveSpreadsheet(), ctx.nav);
    var msg = out.filter(Boolean).join(' ／ ');
    if (msg) log_(msg);
    return msg || '変化なし';
  } catch (e) { log_('エラー：' + (e && e.stack || e)); return 'エラー：' + e; } finally { lock.releaseLock(); }
}

/* ---------------------------------------------------------------- 取込（追加シート → マスター） */
function importLists_(mt, ctx) {
  var out = [], keys = null, seq = null, props = PropertiesService.getScriptProperties();
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(function (sh) {
    if (sh.getName().indexOf(LIST_PREFIX) !== 0 || Date.now() - ctx.t0 > BUDGET_MS / 2) return;
    var list = sh.getName().slice(LIST_PREFIX.length), last = sh.getLastRow(), lc = sh.getLastColumn();
    if (last < 2) return;
    var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    var sc = head.indexOf(LIST_STATUS);
    var map = mapImportHeader_(head);
    if (map['会社名'] == null && map['HP'] == null) { out.push('リスト「' + list + '」は1行目に見出し（会社名・HP など）がありません'); return; }
    if (sc < 0) { sc = lc; if (sh.getMaxColumns() < sc + 1) sh.insertColumnsAfter(sh.getMaxColumns(), 1); sh.getRange(1, sc + 1).setValue(LIST_STATUS).setFontWeight('bold'); }
    var marks = sh.getRange(2, sc + 1, last - 1, 1).getDisplayValues(), from = 0;
    while (from < marks.length && marks[from][0]) from++;
    if (from >= marks.length) return;
    var n = Math.min(IMPORT_MAX, marks.length - from), vals = sh.getRange(2 + from, 1, n, lc).getDisplayValues();
    if (!keys) { keys = {}; mt.rows.forEach(function (r) { keysOf_(r.o()).forEach(function (k) { if (!keys[k]) keys[k] = r.get('管理ID'); }); }); seq = Number(props.getProperty('seq') || 0); }
    var add = [], dup = 0, now = new Date();
    var res = vals.map(function (v, i) {
      if (marks[from + i][0]) return [marks[from + i][0]];
      var g = function (k) { return map[k] == null ? '' : String(v[map[k]] || '').trim(); };
      if (!g('会社名') && !g('HP')) return [''];
      if (/除外/.test(g('リスト判定'))) return ['除外（リストの判定）'];
      var rec = { 'リスト': list, '会社名': g('会社名') || g('法人名'), '電話番号': g('電話番号'), 'HP': g('HP'), 'メールアドレス': g('メールアドレス'), '問い合わせURL': g('問い合わせURL'), '問い合わせの種類': g('問い合わせの種類'), '所在地': g('所在地'), '希望の手段': wantChannel_(g('希望の手段')) };
      if (rec['希望の手段'] === 'DM') rec['希望の手段'] = '';
      var top = g('_最優先'), em = top.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
      if (/^https?:/i.test(top)) { if (!rec['問い合わせURL']) rec['問い合わせURL'] = top; } else if (em && !rec['メールアドレス']) rec['メールアドレス'] = em[0];
      var ks = keysOf_(rec), hit = ks.filter(function (k) { return keys[k]; })[0];
      if (hit) { dup++; return ['重複（' + keys[hit] + '）']; }
      seq++; rec['管理ID'] = 'N' + ('000000' + seq).slice(-6);
      ks.forEach(function (k) { keys[k] = rec['管理ID']; });
      rec['取込日'] = fmtDate_(now); rec['回'] = 1; rec['状況'] = ST.un; rec['最終更新'] = now;
      add.push(rec);
      return [rec['管理ID']];
    });
    props.setProperty('seq', String(seq));
    mt.append(add);
    sh.getRange(2 + from, sc + 1, n, 1).setValues(res.map(function (x) { return [x[0] || '空の行']; }));
    out.push('リスト「' + list + '」取込 ' + add.length + '社' + (dup ? '（重複 ' + dup + '社）' : '') + (n < marks.length - from ? '・残りは次の回' : ''));
  });
  return out.join('・');
}
function keysOf_(o) {
  var out = [], d = String(o['電話番号'] || '').normalize('NFKC').replace(/\D/g, '');
  if (/^[1-9]\d{8}$/.test(d)) d = '0' + d;                       // 数値として入って先頭の0が落ちた電話
  if (d.length >= 10) out.push('電話 ' + d);
  [o['HP'], o['問い合わせURL']].forEach(function (u) { var h = igHandle_(u), k = h ? 'instagram.com/' + h : domain_(u); if (k && out.indexOf('HP ' + k) < 0) out.push('HP ' + k); });
  emails_(o['メールアドレス']).forEach(function (m) { out.push('メール ' + m); });
  return out;
}
function emails_(s) { return String(s || '').toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []; }

/* ---------------------------------------------------------------- 2個の送付シートを読む */
// own：ハブが足した行（管理ID-回 → 結果）／ext：それ以外の行（キー → 送信日時・未送付など）
function readBooks_(ctx, mt) {
  var res = { ok: true, errors: [], own: {}, ext: {}, targets: {} };
  [['フォーム', FORM, bookId_(ctx.cfg['フォーム送信ブックID']), ctx.cfg['フォーム送信タブ']], ['メール', MAIL, bookId_(ctx.cfg['メール送信ブックID']), ctx.cfg['メール送信タブ']]].forEach(function (x) {
    var ch = x[0], L = x[1], tab = String(x[3]);
    try {
      var found = false;
      var book = SpreadsheetApp.openById(x[2]), title = book.getName();
      book.getSheets().forEach(function (sh) {
        var lc = sh.getLastColumn(), last = sh.getLastRow();
        if (last < L.head || lc < 3) return;
        var h = sh.getRange(L.head, 1, 1, Math.max(lc, L.id)).getDisplayValues()[0].map(function (v) { return String(v).trim(); });
        var isList = ch === 'フォーム' ? /^HP/.test(h[1]) && h[6] === 'ステータス' && h[7] === '送信日時' : h[0] === '店舗名' && h[3] === 'メールアドレス' && h[10] === '送信日時';
        var mine = sh.getName() === tab;
        if (mine && !isList) throw new Error('タブ「' + tab + '」の見出しが想定と違います');
        if (!isList) return;
        if (mine) {
          found = true;
          if (h[L.id - 1] && h[L.id - 1] !== ID_HEADER) throw new Error('タブ「' + tab + '」の管理IDの列に別の見出し「' + h[L.id - 1] + '」があります');
          res.targets[ch] = { sh: sh, L: L };
        }
        var n = last - L.head; if (n < 1) return;
        var w = Math.max(L.id, 12), v = sh.getRange(L.head + 1, 1, n, w).getValues();
        if (mine && !h[L.id - 1] && v.some(function (r) { return String(r[L.id - 1]).trim(); })) throw new Error('タブ「' + tab + '」の管理IDの列に、見出しのない値があります');
        var place = title + '／' + sh.getName() + ' ';   // 行ごとに名前を聞くと何分もかかるので、先に1回だけ
        v.forEach(function (r, i) { readRow_(res, ch, L, place, r, L.head + 1 + i, mine); });
      });
      if (!found) throw new Error('タブ「' + tab + '」がありません');
    } catch (e) { res.ok = false; res.errors.push(ch + '：' + (e && e.message || e)); }
  });
  return res;
}
function readRow_(res, ch, L, place, r, row, mine) {
  var g = function (c) { return c ? String(r[c - 1] == null ? '' : r[c - 1]).trim() : ''; };
  if (!g(L.name) && !g(L.url) && !g(L.email)) return;
  var st = g(L.status), at = toDate_(r[L.at - 1]);
  if (ch === 'メール' && !st && g(L.why)) st = 'エラー';
  var one = { ch: ch, st: st, at: at, why: g(L.why), where: place + row + '行目' };
  var id = mine ? g(L.id) : '';
  if (/^N\d{6,}-\d+$/.test(id)) { res.own[id] = one; return; }
  var kind = BANNED.indexOf(st) >= 0 ? 'ban' : SENT.indexOf(st) >= 0 || (at && FAILED.indexOf(st) < 0) ? 'sent' : FAILED.indexOf(st) >= 0 ? 'fail' : 'pending';
  one.kind = kind;
  var o = { '電話番号': g(L.phone), 'HP': g(L.url), 'メールアドレス': g(L.email), '問い合わせURL': g(L.target || L.form) };
  keysOf_(o).forEach(function (k) { (res.ext[k] = res.ext[k] || []).push(one); });
}

/* ---------------------------------------------------------------- 結果をマスターへ */
function collect_(mt, books, ctx) {
  var n = 0, lost = 0;
  mt.rows.forEach(function (r) {
    var x = books.own[r.get('管理ID') + '-' + (r.get('回') || 1)], to = r.get('割り振り先');
    if (!x) {
      // 足したはずの行が消えている：送ったかどうか分からないので、割り振り直さずに人へ
      if (to && !r.get('送付結果') && books.ok) { r.set('送付結果', '要確認'); r.set('備考', '送付シートに行が見つかりません。割り振り直すときは「割り振り先」「送付結果」を空にしてください'); lost++; }
      return;
    }
    if (!to) {
      if (r.get('使えない手段').indexOf(x.ch) >= 0) return;      // 送れなかった行（回収済み）
      r.set('割り振り先', x.ch); r.set('割り振り日時', new Date()); // 足した直後に止まった行を引き取る
    }
    if (!x.st || x.st === r.get('送付結果')) return;
    n++;
    r.set('最終更新', new Date());
    r.set('備考', x.why.slice(0, 500));
    if (SENT.indexOf(x.st) >= 0) {
      var at = x.at || new Date();
      r.set('送付結果', x.st); r.set('送信日時', at); done_(r, at, ctx.cfg);
      setLast_(r, x.ch, at);
      if (x.at) sent_(ctx, r, x, 'ハブ');
      if (x.st !== '処理中' && x.st !== '送信中') history_(r, fmt_(at) + ' ' + x.ch + '：' + x.st);
    } else if (BANNED.indexOf(x.st) >= 0) {
      r.set('送付結果', x.st); r.set('一次確認', '対応できない'); r.set('一次確認メモ', x.ch + 'で「' + x.st + '」');
      history_(r, fmtDate_(new Date()) + ' ' + x.ch + '：' + x.st);
    } else if (FAILED.indexOf(x.st) >= 0) {
      // 届いていない：この手段は外し、ほかの手段があればすぐ営業対象に戻す
      history_(r, fmtDate_(new Date()) + ' ' + x.ch + '：' + x.st);
      r.set('使えない手段', (r.get('使えない手段') ? r.get('使えない手段') + ',' : '') + x.ch);
      r.set('割り振り先', ''); r.set('割り振り日時', ''); r.set('送付結果', ''); r.set('送信日時', ''); r.set('戻り日', '');
      r.set('備考', x.ch + '：' + x.st + (x.why ? '（' + x.why.slice(0, 300) + '）' : ''));
      r.set('回', Number(r.get('回') || 1) + 1);
    } else { r.set('送付結果', '要確認'); r.set('備考', '知らないステータス「' + x.st + '」'); }
  });
  return (n ? '送付結果 ' + n + '件' : '') + (lost ? '・送付シートから消えた行 ' + lost + '件を要確認に' : '');
}
// 送付記録：実際の送信日時があるものだけ。OFZA に記載があるだけの会社は入らない
function sent_(ctx, r, x, by) {
  if (['送信済み', '済み', '要確認'].indexOf(x.st) < 0) return;
  ctx.sent.push([[r.get('管理ID'), x.ch, minute_(x.at)].join('|'), x.at, x.ch, x.st === '要確認' ? '要確認' : '送信済み', r.get('リスト'), r.get('会社名'), r.get('管理ID'), r.get('回') || 1, by, x.where || '']);
}
function saveSent_(add) {
  if (!add.length) return;
  var sh = sheet_(SpreadsheetApp.getActiveSpreadsheet(), SH.sent); if (!sh.getLastRow()) head_(sh, SENT_HEADERS);
  var last = sh.getLastRow(), at = {}, fresh = [];
  if (last > 1) sh.getRange(2, 1, last - 1, 4).getValues().forEach(function (v, i) { at[v[0]] = [i + 2, v[3]]; });
  add.forEach(function (v) {
    var h = at[v[0]];
    if (!h) { at[v[0]] = [0, v[3]]; fresh.push(v); } else if (h[0] && h[1] !== v[3]) { sh.getRange(h[0], 4).setValue(v[3]); h[1] = v[3]; }
  });
  if (!fresh.length) return;
  if (sh.getMaxRows() < last + fresh.length) sh.insertRowsAfter(sh.getMaxRows(), last + fresh.length - sh.getMaxRows());
  sh.getRange(last + 1, 1, fresh.length, SENT_HEADERS.length).setValues(fresh);
  sh.getRange(last + 1, 2, fresh.length, 1).setNumberFormat('yyyy/mm/dd hh:mm');
}
// 「済＋日付」と、確かめ直しに戻す日
function done_(r, at, cfg) { r.set('済', '済 ' + fmtDate_(at)); r.set('戻り日', fmtDate_(back_(at, cfg))); }
function back_(at, cfg) {
  var cut = toDate_(cfg['切り替え日']), late = cut && fmtDate_(at) >= fmtDate_(cut);
  return monthsLater_(at, num_(cfg[late ? '次に送るまでの月数' : '切り替え日より前の送付の月数'], late ? 2 : 1));
}
function setLast_(r, ch, at) { var h = ch + '最終送付', c = toDate_(r.get(h)); if (!c || at > c) r.set(h, at); }
function history_(r, t) { var h = r.get('送付履歴'); if (h.split('\n').indexOf(t) < 0) r.set('送付履歴', (h ? h + '\n' : '') + t); }

// 戻り日が来た会社は、次の回として確かめ直しへ。履歴・最後に送った日・使えない手段は残す
function nextRound_(mt, ctx) {
  var today = fmtDate_(new Date()), n = 0;
  mt.rows.forEach(function (r) {
    var d = toDate_(r.get('戻り日'));
    if (!d || fmtDate_(d) > today || r.get('反応')) return;
    if (r.get('割り振り先')) r.set('回', Number(r.get('回') || 1) + 1);
    ['割り振り先', '割り振り日時', '送付結果', '送信日時', '戻り日', '一次確認日時'].forEach(function (h) { r.set(h, ''); });
    if (r.get('一次確認') !== '対応できない') { r.set('一次確認', ''); r.set('一次確認メモ', '期間がたったので確かめ直し'); }
    n++;
  });
  return n ? '確かめ直しに戻した ' + n + '社' : '';
}

// ほかの人が入れた行との照合。未送付で載っていれば止め、送付日があれば1か月の計算と手段の選び方に使う
function applyExisting_(mt, books, ctx) {
  if (!books.ok) return '送付シートを読めないため割り振りを止めました（' + books.errors.join('・') + '）';
  var today = fmtDate_(new Date());
  mt.rows.forEach(function (r) {
    if (r.get('割り振り先')) { r.set('送付シートの状態', ''); return; }
    var hits = [], seen = {};
    keysOf_(r.o()).forEach(function (k) { (books.ext[k] || []).forEach(function (x) { if (!seen[x.where]) { seen[x.where] = 1; hits.push(x); } }); });
    var by = function (k) { return hits.filter(function (x) { return x.kind === k; }); };
    var pend = by('pending')[0], ban = by('ban')[0], last = null, unread = null;
    by('sent').forEach(function (x) { if (!x.at) { unread = x; return; } setLast_(r, x.ch, x.at); sent_(ctx, r, x, 'ハブ以外'); if (!last || x.at > last.at) last = x; });
    by('fail').forEach(function (x) { if (x.ch === 'フォーム' && r.get('使えない手段').indexOf('フォーム') < 0) r.set('使えない手段', (r.get('使えない手段') ? r.get('使えない手段') + ',' : '') + 'フォーム'); });
    r.set('送付シートの状態', ban ? '止める：' + ban.st + '（' + ban.where + '）' : pend ? '未送付：' + pend.where : unread ? '日時不明：' + unread.where : last ? '送付 ' + fmt_(last.at) + '：' + last.where : '');
    if (last && fmtDate_(back_(last.at, ctx.cfg)) > today && fmtDate_(back_(last.at, ctx.cfg)) > fmtDate_(toDate_(r.get('戻り日')) || new Date(0))) done_(r, last.at, ctx.cfg);
  });
  return '';
}

/* ---------------------------------------------------------------- 状況（マスターの列だけから決まる） */
function derive_(r) {
  var ex = r.get('送付シートの状態'), f = r.get('一次確認'), res = r.get('送付結果'), back = toDate_(r.get('戻り日')), s;
  if (r.get('手動指定') === '除外') s = ST.out;
  else if (REACT.indexOf(r.get('反応')) >= 0) s = r.get('反応');
  else if (r.get('反応')) s = ST.check;
  else if (r.get('割り振り先') && !res) s = ST.wait;
  else if (res && SENT.indexOf(res) < 0) s = BANNED.indexOf(res) >= 0 ? ST.ng : ST.check;
  else if (res && !r.get('送信日時')) s = ST.check;
  else if (/^止める/.test(ex)) s = ST.ng;
  else if (res || (back && fmtDate_(back) > fmtDate_(new Date())) || f === '送付済み') s = ST.done;
  else if (/^未送付/.test(ex)) s = ST.exist;
  else if (/^日時不明/.test(ex)) s = ST.check;
  else if (f === '対応できる') s = method_(r) ? ST.ok : ST.none;
  else if (f === '対応できない') s = ST.ng;
  else if (f === '判定不可') s = ST.unknown;
  else s = ST.un;
  r.set('状況', s);
}
// 送る手段：手動指定 → まだ使っていない手段（希望の手段 → 見つかった窓口の順）→ 前に使ったメール
// 一度送ったフォームは選ばない（フォーム送信ツールが、同じHPへの2回目を「重複」として止めるため）
function method_(r) {
  var ng = r.get('使えない手段'), cu = r.get('問い合わせURL'), ct = r.get('問い合わせの種類'), hp = r.get('HP'), can = {};
  var sns = igHandle_(hp) || /(^|\.)(facebook\.com|x\.com|twitter\.com|tiktok\.com|line\.me|lin\.ee)$/i.test(domain_(hp));
  if (ng.indexOf('フォーム') < 0 && !r.get('フォーム最終送付') && (formUrl_(cu, ct) || (/^https?:/i.test(hp) && !sns && !NO_FORM_TYPES.test(ct)))) can['フォーム'] = 1;
  if (ng.indexOf('メール') < 0 && emails_(r.get('メールアドレス')).length) can['メール'] = 1;
  var man = r.get('手動指定'), want = r.get('希望の手段');
  if (man === 'フォーム' || man === 'メール') return can[man] ? man : '';
  if (can['メール'] && r.get('メール最終送付') && can['フォーム']) return 'フォーム';
  if (can[want] && !r.get(want + '最終送付')) return want;
  if (can['フォーム'] && formUrl_(cu, ct)) return 'フォーム';
  return can['メール'] ? 'メール' : can['フォーム'] ? 'フォーム' : '';
}

/* ---------------------------------------------------------------- 割り振り（送付シートに行を足す） */
function allocate_(mt, books, ctx) {
  if (!yes_(ctx.cfg['割り振りを送付シートに書き込む']) || !books.ok) return '';
  if (!ctx.nav.ok) return '割り振りを止めています（' + ctx.nav.text + '）';
  var room = {}, pick = { 'フォーム': [], 'メール': [] }, old = {}, olds = 0, valid = num_(ctx.cfg['一次確認の有効日数'], 7) * 86400000;
  ['フォーム', 'メール'].forEach(function (ch) { room[ch] = num_(ctx.cfg['送付待ちの上限（' + ch + '）'], 0); });
  mt.rows.forEach(function (r) { if (r.get('状況') === ST.wait) room[r.get('割り振り先')]--; });
  // 最新の全件ナビで確認した会社から割り振る。前のナビで確認した会社は、空いている分だけ先に確かめ直す
  var stale = [];
  mt.rows.forEach(function (r) {
    if (r.get('状況') !== ST.ok) return;
    var ch = method_(r), at = toDate_(r.get('一次確認日時')), by = r.get('確認に使ったナビ');
    var fresh = at && (!valid || Date.now() - at.getTime() <= valid) && (by === BY_HAND || (by && minute_(by) === ctx.nav.at));
    if (!fresh) stale.push([r, ch]); else if (pick[ch].length < room[ch]) pick[ch].push(r);
  });
  stale.forEach(function (x) {
    if (pick[x[1]].length + (old[x[1]] || 0) >= room[x[1]]) return;
    x[0].set('一次確認', ''); x[0].set('一次確認メモ', RECHECK); derive_(x[0]); old[x[1]] = (old[x[1]] || 0) + 1; olds++;
  });
  var out = [];
  ['フォーム', 'メール'].forEach(function (ch) {
    var rows = pick[ch]; if (!rows.length) return;
    append_(books.targets[ch], ch, rows);
    var now = new Date();
    rows.forEach(function (r) { r.set('割り振り先', ch); r.set('割り振り日時', now); r.set('送付結果', ''); r.set('最終更新', now); derive_(r); });
    mt.flush();   // 足した印をすぐ残す（この前に止まっても、次の回の collect_ が管理IDで引き取る）
    out.push(ch + ' ' + rows.length + '社');
  });
  return (out.length ? '割り振り：' + out.join('・') : '') + (olds ? '（最新の全件ナビで確かめ直し ' + olds + '社）' : '');
}
function append_(t, ch, rows) {
  var sh = t.sh, L = t.L, first = L.head + 1;
  var start = Math.max(lastDataRow_(sh, ch === 'フォーム' ? [L.name, L.url, L.phone, L.body, L.status] : [L.name, L.url, L.email, L.body, L.status], first) + 1, first);
  var need = start + rows.length - 1;
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
  if (sh.getMaxColumns() < L.id) sh.insertColumnsAfter(sh.getMaxColumns(), L.id - sh.getMaxColumns());
  if (!String(sh.getRange(L.head, L.id).getDisplayValue()).trim()) sh.getRange(L.head, L.id).setValue(ID_HEADER);
  var txt = function (v) { v = String(v || ''); return /^[=+@]/.test(v) ? "'" + v : v; };
  // 管理IDを先に書く（途中で止まっても、どの会社の行か分かる）
  sh.getRange(start, L.id, rows.length, 1).setValues(rows.map(function (r) { return [r.get('管理ID') + '-' + (r.get('回') || 1)]; }));
  if (ch === 'フォーム') {
    sh.getRange(start, L.phone, rows.length, 1).setNumberFormat('@');
    sh.getRange(start, 1, rows.length, 3).setValues(rows.map(function (r) { return [txt(r.get('会社名')), r.get('HP') || r.get('問い合わせURL'), txt(r.get('電話番号'))]; }));
    sh.getRange(start, L.target, rows.length, 1).setValues(rows.map(function (r) { return [formUrl_(r.get('問い合わせURL'), r.get('問い合わせの種類'))]; }));
  } else {
    sh.getRange(start, L.phone, rows.length, 1).setNumberFormat('@');
    sh.getRange(start, 1, rows.length, 5).setValues(rows.map(function (r) { return [txt(r.get('会社名')), txt(r.get('電話番号')), r.get('HP'), emails_(r.get('メールアドレス'))[0], r.get('問い合わせURL')]; }));
  }
  SpreadsheetApp.flush();
}

/* ---------------------------------------------------------------- 営業対象・集計（マスターを見る数式。マスターを直すとすぐ変わる） */
var TARGET_COLS = ['管理ID', '会社名', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '一次確認メモ', 'フォーム最終送付', 'メール最終送付', '送付履歴'];
function views_(ss, nav) {
  var lists = ss.getSheets().map(function (s) { return s.getName(); }).filter(function (n) { return n.indexOf(LIST_PREFIX) === 0; }).map(function (n) { return n.slice(LIST_PREFIX.length); });
  var hd = ss.getSheetByName(SH.master).getRange(1, 1, 1, HEADERS.length + 20 > ss.getSheetByName(SH.master).getMaxColumns() ? ss.getSheetByName(SH.master).getMaxColumns() : HEADERS.length + 20).getDisplayValues()[0];
  var col = function (h) { var L = letter_(hd.indexOf(h) + 1); return "'" + SH.master + "'!$" + L + '$2:$' + L; };
  lists.forEach(function (l) {
    var name = (TARGET_PREFIX + l).slice(0, 99);
    if (ss.getSheetByName(name)) return;
    var sh = ss.insertSheet(name); head_(sh, TARGET_COLS);
    sh.getRange(2, 1).setFormula('=IFERROR(FILTER({' + TARGET_COLS.map(col).join(',') + '},' + col('リスト') + '="' + l.replace(/"/g, '""') + '",' + col('状況') + '="' + ST.ok + '"),"")');
    sh.getRange(2, TARGET_COLS.indexOf('フォーム最終送付') + 1, sh.getMaxRows() - 1, 2).setNumberFormat('yyyy/mm/dd hh:mm');
  });
  var p = PropertiesService.getScriptProperties(), sig = VERSION + '|' + lists.join('|') + '|' + hd.join(','), s = ss.getSheetByName(SH.sum);
  var base = lists.length + 4;   // 一覧と合計の下に、全件ナビの状態と「いつ何社戻るか」
  var showNav = function () { if (nav) s.getRange(base, 1, 1, 3).setValues([['全件ナビの最新日時', nav.at || '不明', nav.ok ? nav.text : '割り振り停止中：' + nav.text]]).setBackground(nav.ok ? '#e6f4ea' : '#fce8e6'); };
  if (p.getProperty('sumSig') === sig && s.getLastRow()) { showNav(); return; }
  s.clearContents();
  var rc = function (h) { var L = letter_(SENT_HEADERS.indexOf(h) + 1); return "'" + SH.sent + "'!$" + L + '$2:$' + L; };
  if (!ss.getSheetByName(SH.sent)) head_(ss.insertSheet(SH.sent), SENT_HEADERS);
  // リストごと。送った会社＝実際の送信日時がある会社。OFZA に記載があるだけの会社は「済（送信記録なし）」に分ける
  var cols = ['リスト', '会社数', '確認済み'].concat(ST_ORDER, ['済（送信記録なし）', '送った会社', 'フォームで送った', 'メールで送った', '返信率', '商談率', '断り率', '最後の送付日']);
  var at = function (h) { return letter_(cols.indexOf(h) + 1); }, ff = col('フォーム最終送付'), mm = col('メール最終送付');
  var rates = function (i) { return ['返信', '商談', '断り'].map(function (h) { return '=IF($' + at('送った会社') + i + '=0,"",' + at(h) + i + '/$' + at('送った会社') + i + ')'; }); };
  head_(s, cols);
  var rows = lists.map(function (l, i) {
    var n = i + 2, c = col('リスト') + ',$A' + n, f = col('一次確認');
    var mx = 'MAX(MAXIFS(' + ff + ',' + c + '),MAXIFS(' + mm + ',' + c + '))';
    return [l, '=COUNTIF(' + c + ')', '=SUM(COUNTIFS(' + c + ',' + f + ',"対応できる"),COUNTIFS(' + c + ',' + f + ',"送付済み"),COUNTIFS(' + c + ',' + f + ',"対応できない"),COUNTIFS(' + c + ',' + f + ',"判定不可"))']
      .concat(ST_ORDER.map(function (x) { return '=COUNTIFS(' + c + ',' + col('状況') + ',' + at(x) + '$1)'; }),
        ['=COUNTIFS(' + c + ',' + col('状況') + ',"' + ST.done + '",' + ff + ',"",' + mm + ',"")',
          '=COUNTIFS(' + c + ',' + ff + ',">0")+COUNTIFS(' + c + ',' + mm + ',">0")-COUNTIFS(' + c + ',' + ff + ',">0",' + mm + ',">0")',
          '=COUNTIFS(' + c + ',' + ff + ',">0")', '=COUNTIFS(' + c + ',' + mm + ',">0")'], rates(n), ['=IF(' + mx + '=0,"",' + mx + ')']);
  });
  if (rows.length) {
    var e = rows.length + 1, Z = at('最後の送付日'), range = Z + '2:' + Z + e;
    rows.push(['合計'].concat(cols.slice(1, cols.indexOf('返信率')).map(function (x) { return '=SUM(' + at(x) + '2:' + at(x) + e + ')'; }), rates(e + 1), ['=IF(MAX(' + range + ')=0,"",MAX(' + range + '))']));
    s.getRange(2, 1, rows.length, cols.length).setValues(rows);
    s.getRange(2, cols.indexOf('返信率') + 1, rows.length, 3).setNumberFormat('0.0%');
    s.getRange(2, cols.length, rows.length, 1).setNumberFormat('yyyy/mm/dd');
  }
  var table = function (row, heads, make) {
    s.getRange(row, 1, 1, heads.length).setValues([heads]).setFontWeight('bold').setBackground('#e8eaed');
    var v = []; for (var k = 0; k < 12; k++) v.push(make('$A' + (row + 1 + k), k));
    s.getRange(row + 1, 1, 12, heads.length).setValues(v);
    s.getRange(row + 1, 1, 12, 1).setNumberFormat('yyyy/mm');
  };
  var within = function (h, A) { return h + ',">="&' + A + ',' + h + ',"<"&EDATE(' + A + ',1)'; };
  // 月ごとの送付数（送付記録から。1回の送付＝1件）と、反応の数
  table(base + 2, ['月', '送付数', 'フォーム', 'メール', 'うちハブから', '届いたか要確認', '返信', '商談', '断り'], function (A, k) {
    var w = within(rc('送信日時'), A), ok = w + ',' + rc('結果') + ',"送信済み"', q = within(col('反応日'), A);
    return ['=EDATE(EOMONTH(TODAY(),-1)+1,-' + k + ')', '=COUNTIFS(' + ok + ')', '=COUNTIFS(' + ok + ',' + rc('手段') + ',"フォーム")', '=COUNTIFS(' + ok + ',' + rc('手段') + ',"メール")',
      '=COUNTIFS(' + ok + ',' + rc('割り振り元') + ',"ハブ")', '=COUNTIFS(' + w + ',' + rc('結果') + ',"要確認")']
      .concat(['返信', '商談', '断り'].map(function (h) { return '=COUNTIFS(' + q + ',' + col('反応') + ',"' + h + '")'; }));
  });
  // いつ何社、確かめ直しに戻るか
  table(base + 16, ['確かめ直しに戻る月', '戻る会社', 'フォームだけ送付済み', 'メールだけ送付済み', '送信記録なし'], function (A, k) {
    var w = col('状況') + ',"' + ST.done + '",' + within(col('戻り日'), A);
    return ['=EDATE(EOMONTH(TODAY(),-1)+1,' + k + ')', '=COUNTIFS(' + w + ')', '=COUNTIFS(' + w + ',' + ff + ',">0",' + mm + ',"")', '=COUNTIFS(' + w + ',' + mm + ',">0",' + ff + ',"")', '=COUNTIFS(' + w + ',' + ff + ',"",' + mm + ',"")'];
  });
  showNav();
  p.setProperty('sumSig', sig);
}
function letter_(c) { var s = ''; while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }

// マスターを手で直したら、その行の状況をすぐ決め直す（営業対象と集計は数式なので一緒に変わる）
function onEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() !== SH.master || e.range.getRow() + e.range.getNumRows() < 3) return;
  var from = Math.max(2, e.range.getRow()), n = Math.min(500, e.range.getRow() + e.range.getNumRows() - from);
  var mt = master_(from, n), c0 = e.range.getColumn(), c1 = c0 + e.range.getNumColumns() - 1, f = mt.col('一次確認');
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID')) return;
    if (f >= c0 && f <= c1 && r.get('一次確認')) { r.set('一次確認日時', new Date()); r.set('確認に使ったナビ', BY_HAND); }
    derive_(r);
  });
  mt.flush();
}

/* ================================================================ OFZA照合ツールからの呼び出し（一次確認） */
function doGet() { return json_({ ok: true, name: '送付ハブ', version: VERSION }); }
function doPost(e) {
  var p; try { p = JSON.parse(e.postData.contents); } catch (x) { return json_({ ok: false, error: '内容を読めません' }); }
  try { return json_(api_(p)); } catch (x) { return json_({ ok: false, error: String(x && x.message || x) }); }
}
function api_(p) {
  var cfg = readCfg_(), tk = String(cfg['合言葉（ツール連携）'] || '').trim();
  if (!tk || p.token !== tk) return { ok: false, error: '合言葉が違います' };
  if (p.action === 'navMeta') { var nm = navParts_(cfg); return { ok: true, parts: nm.parts, updated: nm.updated, navId: navId_(cfg) }; }
  if (p.action === 'navPart') return navPart_(p, cfg);
  if (p.action === 'navRows') return navRows_(p, cfg);
  if (p.action === 'navCols') return navCols_(cfg);
  if (p.action !== 'firstTodo' && p.action !== 'firstResult') return { ok: false, error: '知らない操作です：' + p.action };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, busy: true, error: 'いまハブが動いています。少し待ってからもう一度' };
  try { return p.action === 'firstTodo' ? firstTodo_(p, cfg) : firstResult_(p, cfg); } finally { lock.releaseLock(); }
}
// 何万行あっても軽いように、必要な列だけを読み、渡す行だけを開く
function firstTodo_(p, cfg) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.master), last = sh.getLastRow(), H = headMap_(sh);
  if (last < 2) return { ok: true, items: [], left: 0 };
  var read = function (h) { return sh.getRange(2, H[h], last - 1, 1).getValues(); };
  var st = read('状況'), f = read('一次確認'), at = read('一次確認日時'), memo = read('一次確認メモ'), first = [], now = Date.now(), lim = Math.max(1, Math.min(200, num_(p.limit, 30))), pick = [], left = 0;
  for (var i = 0; i < st.length; i++) {
    if (st[i][0] !== ST.un) continue;
    if (f[i][0] === CLAIM) { var t = toDate_(at[i][0]); if (t && now - t.getTime() < CLAIM_MS) continue; } else if (f[i][0]) continue;
    left++;
    if (memo[i][0] === RECHECK) { if (first.length < lim) first.push(i + 2); } else if (pick.length < lim) pick.push(i + 2);
  }
  pick = first.concat(pick).slice(0, lim);   // 割り振りを待っている会社を先に
  var items = pick.map(function (row) {
    var r = master_(row, 1).rows[0];
    r.set('一次確認', CLAIM); r.set('一次確認日時', new Date(now)); r.set('一次確認メモ', '確認中：' + String(p.worker || '').slice(0, 40)); r.flush();
    return { id: r.get('管理ID'), company: r.get('会社名'), url: r.get('HP'), phone: r.get('電話番号'), address: r.get('所在地'), mail: r.get('メールアドレス'), list: r.get('リスト') };
  });
  return { ok: true, items: items, left: left - items.length, sentRule: { from: fmtDate_(toDate_(cfg['切り替え日']) || new Date()), months: num_(cfg['次に送るまでの月数'], 2) } };
}
function firstResult_(p, cfg) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.master), H = headMap_(sh), row = {}, n = { done: 0, hold: 0, skipped: 0 }, now = new Date();
  if (sh.getLastRow() >= 2) sh.getRange(2, H['管理ID'], sh.getLastRow() - 1, 1).getValues().forEach(function (v, i) { row[v[0]] = i + 2; });
  (p.results || []).forEach(function (x) {
    var r = row[x.id] && master_(row[x.id], 1).rows[0];
    if (!r || r.get('一次確認') !== CLAIM) { n.skipped++; return; }
    if (x.hold) { r.set('一次確認', ''); r.set('一次確認メモ', '保留（やり直します）：' + String(x.hold.reason || '').slice(0, 300)); r.flush(); n.hold++; return; }
    var lab = firstLabelOf_(x.bm, x.reason);
    r.set('一次確認', lab); r.set('一次確認日時', now); r.set('確認に使ったナビ', toDate_(String(p.nav || '').split('／')[0]) || '');
    r.set('一次確認メモ', (String(x.bm || '') + '：' + String(x.reason || '')).slice(0, 800) + (x.ofzaId ? '（OFZA ID ' + x.ofzaId + '）' : ''));
    if (lab === '送付済み') done_(r, latestDateIn_(x.reason) || now, cfg); else r.set('戻り日', '');
    r.set('最終更新', now); derive_(r); r.flush(); n.done++;
  });
  return { ok: true, done: n.done, hold: n.hold, skipped: n.skipped };
}

/* ================================================================ マスターの読み書き・小物 */
function headMap_(sh) {
  var m = {}; sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].forEach(function (h, i) { h = String(h).trim(); if (h && !m[h]) m[h] = i + 1; });
  var miss = HEADERS.filter(function (h) { return !m[h]; });
  if (miss.length) throw new Error('マスターの見出しが足りません：' + miss.join('、'));
  return m;
}
function master_(from, count) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.master), H = headMap_(sh), w = sh.getLastColumn(), f = from || 2;
  var n = count || Math.max(0, sh.getLastRow() - 1), vals = n > 0 ? sh.getRange(f, 1, n, w).getValues() : [], dirty = {};
  var api = { rows: [], col: function (h) { return H[h]; } };
  var wrap = function (v, i) {
    var r = {
      get: function (h) { var x = v[H[h] - 1]; return x instanceof Date ? x : String(x == null ? '' : x).trim(); },
      set: function (h, x) { var c = H[h] - 1, a = v[c], same = a instanceof Date && x instanceof Date ? a.getTime() === x.getTime() : a === x || (x === '' && a == null); if (!same) { v[c] = x; dirty[i] = 1; } },
      o: function () { return { '電話番号': r.get('電話番号'), 'HP': r.get('HP'), 'メールアドレス': r.get('メールアドレス'), '問い合わせURL': r.get('問い合わせURL') }; },
      flush: function () { api.flush(); }
    };
    return r;
  };
  api.rows = vals.map(wrap);
  // 変わった行だけを、続いている範囲ごとに書く
  api.flush = function () {
    var ix = Object.keys(dirty).map(Number).sort(function (a, b) { return a - b; }), i = 0;
    while (i < ix.length) { var j = i; while (j + 1 < ix.length && ix[j + 1] === ix[j] + 1) j++; sh.getRange(f + ix[i], 1, ix[j] - ix[i] + 1, w).setValues(vals.slice(ix[i], ix[j] + 1)); i = j + 1; }
    dirty = {};
  };
  api.append = function (recs) {
    if (!recs.length) return;
    var add = recs.map(function (o) { var v = []; for (var k = 0; k < w; k++) v.push(''); Object.keys(o).forEach(function (h) { if (H[h]) v[H[h] - 1] = o[h]; }); return v; }), at = f + vals.length;
    if (sh.getMaxRows() < at + add.length - 1) sh.insertRowsAfter(sh.getMaxRows(), at + add.length - 1 - sh.getMaxRows());
    sh.getRange(at, H['電話番号'], add.length, 1).setNumberFormat('@');
    sh.getRange(at, 1, add.length, w).setValues(add);
    add.forEach(function (v) { vals.push(v); api.rows.push(wrap(v, vals.length - 1)); });
  };
  return api;
}
function readCfg_() {
  var c = {}, sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.cfg);
  CFG.forEach(function (d) { c[d[0]] = d[1]; });
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { if (r[0]) c[String(r[0]).trim()] = r[1]; });
  return c;
}
function navId_(cfg) { return bookId_(cfg['全件ナビID']); }
function sheet_(ss, n) { return ss.getSheetByName(n) || ss.insertSheet(n); }
function head_(sh, h) { sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#e8eaed'); sh.setFrozenRows(1); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function log_(t) { var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.log); if (!s) return; s.insertRowAfter(1); s.getRange(2, 1, 1, 2).setValues([[new Date(), String(t).slice(0, 5000)]]); if (s.getLastRow() > 1000) s.deleteRows(1001, s.getLastRow() - 1000); }

/* ================================================================ 全件ナビ（読むだけ） */
function navParts_(cfg) {
  var cache = CacheService.getScriptCache(), key = 'navParts:' + navId_(cfg);
  var hit = cache.get(key); if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var nav = SpreadsheetApp.openById(navId_(cfg)).getSheetByName('全件ナビ');
  if (!nav) throw new Error('全件ナビのタブが見つかりません');
  var rng = nav.getRange('A6:H20'), rich = rng.getRichTextValues(), disp = rng.getDisplayValues(), parts = [];
  for (var i = 0; i < rich.length; i++) {
    for (var j = 0; j < rich[i].length; j++) {
      var u = rich[i][j] && rich[i][j].getLinkUrl(); var m = u && /\/d\/([A-Za-z0-9_-]{30,})/.exec(u);
      if (m && parts.every(function (p) { return p.id !== m[1]; })) { parts.push({ id: m[1], label: disp[i].filter(String).join(' ').slice(0, 80) }); break; }
    }
  }
  var upd = '';
  try { upd = nav.getRange('A1:H5').getDisplayValues().map(function (r) { return r.join(' '); }).join(' ').match(/20\d\d[\/\-年]\d{1,2}[\/\-月]\d{1,2}[^\s]*\s*\d{1,2}:\d{2}/); upd = upd ? upd[0] : ''; } catch (e) {}
  var out = { parts: parts, updated: upd };
  cache.put(key, JSON.stringify(out), 600);
  return out;
}
// 全件ナビがいつの時点のものか。読めない・日時がない・古いときは割り振らない
function minute_(v) { var d = toDate_(v); return d ? Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : ''; }
function navState_(cfg) {
  var upd; try { upd = navParts_(cfg).updated; } catch (e) { return { ok: false, at: '', text: '全件ナビを読めません' }; }
  var d = toDate_(upd); if (!d) return { ok: false, at: '', text: '全件ナビの日時を読めません' };
  var h = (Date.now() - d.getTime()) / 3600000, old = h > num_(cfg['全件ナビを古いとみなす時間'], 36);
  return { ok: !old, at: minute_(d), text: old ? '全件ナビが古い（' + minute_(d) + ' 時点）' : '最新' };
}
var NAV_INDEX_COLS = ['ID', '名前', '店舗名', 'Phone_1', 'Phone_2', 'Phone_3', 'Phone_4', 'データフォルダID', 'URL_1'];
function navPart_(p, cfg) {
  var meta = navParts_(cfg);
  var part = meta.parts.filter(function (x) { return x.id === String(p.partId || ''); })[0];
  if (!part) return { ok: false, error: '全件ナビのリンクにない ID です' };
  var sh = SpreadsheetApp.openById(part.id).getSheets()[0];
  var last = sh.getLastRow(), lc = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0];
  var cols = NAV_INDEX_COLS.map(function (h) { return head.indexOf(h); });
  var off = Math.max(0, Math.floor(num_(p.offset, 0))), lim = Math.max(1, Math.min(20000, Math.floor(num_(p.limit, 10000))));
  var from = 2 + off, n = Math.min(lim, last - from + 1);
  if (n <= 0) return { ok: true, cols: NAV_INDEX_COLS, rows: [], next: null, total: Math.max(0, last - 1) };
  var maxCol = Math.max.apply(null, cols) + 1;
  var vals = sh.getRange(from, 1, n, maxCol).getDisplayValues();
  var rows = vals.map(function (v, i) { return [from + i].concat(cols.map(function (c) { return c < 0 ? '' : v[c]; })); });
  return { ok: true, cols: ['行'].concat(NAV_INDEX_COLS), rows: rows, next: from + n - 2 < last - 1 ? off + n : null, total: last - 1 };
}
function navRows_(p, cfg) {
  var meta = navParts_(cfg), out = [];
  var items = (p.items || []).slice(0, 30);
  var byPart = {};
  items.forEach(function (x) { (byPart[x.partId] = byPart[x.partId] || []).push(x); });
  Object.keys(byPart).forEach(function (pid) {
    if (!meta.parts.some(function (x) { return x.id === pid; })) return;
    var sh = SpreadsheetApp.openById(pid).getSheets()[0], lc = sh.getLastColumn();
    var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0];
    byPart[pid].forEach(function (x) {
      var row = Math.floor(num_(x.row, 0)); if (row < 2) return;
      var v = sh.getRange(row, 1, 1, lc).getDisplayValues()[0];
      if (String(v[0]) !== String(x.id)) return;   // ID が違えば渡さない（並びが変わった）
      var o = {}; head.forEach(function (h, i) { if (h) o[h] = v[i]; });
      out.push({ partId: pid, row: row, id: String(x.id), rec: o });
    });
  });
  return { ok: true, rows: out };
}
function navCols_(cfg) {
  var sh = SpreadsheetApp.openById(navId_(cfg)).getSheetByName('項目対応表');
  if (!sh) return { ok: false, error: '項目対応表のタブがありません' };
  var v = sh.getDataRange().getDisplayValues(), map = [];
  v.forEach(function (r) { var a = String(r[0] || '').trim(), b = String(r[1] || '').trim(); if (/^[a-z_0-9]+$/.test(a) && b) map.push([a, b]); });
  return { ok: true, map: map };
}

/* ================================================================ 会社の見分け方・日付など（統合ブックと同じ決まり） */
var IMPORT_ALIASES = {
  '会社名': ['クリニック名・会社名', '会社名', '店舗名', '店名', '名前', '顧客名'],
  '法人名': ['法人名'],
  '種類': ['種類（判定）', '種類'],
  '電話番号': ['電話番号', '電話', '電話番号（管理用）'],
  'HP': ['URL', 'HP', 'ホームページ', '公式サイト', 'HP（トップURL）'],
  'メールアドレス': ['メールアドレス', 'メール'],
  '問い合わせURL': ['問い合わせURL', '問い合わせフォーム', '問い合わせ先URL', '問い合わせ先指定URL（任意・Instagram可）', '問い合わせ先指定URL', 'お問い合わせURL', 'フォームURL', '問い合わせフォームURL', '問い合わせ先'],
  '問い合わせの種類': ['問い合わせの種類'],
  'Instagram': ['Instagram', 'インスタ', 'インスタグラム'],
  '所在地': ['所在地', '住所'],
  'リスト判定': ['判定'],
  '営業お断り': ['営業お断り表記(参考)', '営業お断り'],
  '取込日': ['取得日'],
  '_注意': ['問い合わせの注意'],
  '案件': ['案件', '案件名'],
  '希望の手段': ['希望の手段', '連絡方法', 'アプローチ方法'],
  '_最優先': ['最優先の連絡先', '優先連絡先']
};
var SHARED_HOSTS = /(^|\.)(github\.io|sites\.google\.com|ameblo\.jp|note\.com|peraichi\.com|instagram\.com|facebook\.com|hotpepper\.jp|tabelog\.com|stores\.jp|base\.shop|lit\.link|linktr\.ee|crayonsite\.net|wixsite\.com|jimdofree\.com|fc2\.com|blogspot\.com|hatenablog\.com|netlify\.app)$/;
function domain_(url) {
  var u = String(url || '').normalize('NFKC').trim().toLowerCase();
  var m = u.match(/^(?:https?:\/\/)?([^\/?#:\s]+\.[^\/?#:\s]+)(?::\d+)?(\/[^?#]*)?/);
  if (!m) return '';
  var host = m[1].replace(/\.$/, '').replace(/^(www|m|sp)\./, '');
  if (SHARED_HOSTS.test(host)) {
    var seg = String(m[2] || '').split('/').filter(function (x) { return x; });
    if (/sites\.google\.com|peraichi\.com/.test(host)) return host + '/' + seg.slice(0, 2).join('/');
    if (seg.length && !/\.(html?|php)$/.test(seg[0])) return host + '/' + seg[0];
  }
  return host;
}
var IG_RESERVED = /^(p|reel|reels|tv|explore|accounts|stories|direct|about|developer|legal|web|static|share|tags|locations|_u|_n)$/i;
function igHandle_(s) {
  s = String(s || '').trim();
  var m = s.match(/^@([A-Za-z0-9._]{1,30})$/);
  if (m) return m[1].toLowerCase();
  m = s.match(/^(?:https?:)?(?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
  if (!m || IG_RESERVED.test(m[1]) || /^\.|\.$/.test(m[1])) return '';
  return m[1].toLowerCase();
}
var NO_FORM_TYPES = /メールのみ|LINE|予約|採用|相談窓口|取材|取得失敗|問い合わせページのみ/;
function formUrl_(cu, ct) {
  cu = String(cu || '').trim(); ct = String(ct || '').trim();
  if (!/^https?:/i.test(cu) || igHandle_(cu)) return '';
  if (/(^|\.)(facebook\.com|x\.com|twitter\.com|tiktok\.com|line\.me|lin\.ee)$/i.test(domain_(cu))) return '';
  if (!ct) return cu;
  return /フォーム/.test(ct) && !NO_FORM_TYPES.test(ct.replace(/フォーム（[^）]*）/, '')) ? cu : '';
}
function wantChannel_(v) {
  v = String(v || '').trim();
  if (!v) return '';
  if (/メール|mail/i.test(v)) return 'メール';
  if (/DM|インスタ|instagram/i.test(v)) return 'DM';
  if (/問い?合わ?せ|フォーム|form/i.test(v)) return 'フォーム';
  return '';
}
function mapImportHeader_(row) {
  var out = {};
  var norm = row.map(function (h) { return nz_(h); });
  Object.keys(IMPORT_ALIASES).forEach(function (k) {
    var al = IMPORT_ALIASES[k];
    for (var a = 0; a < al.length; a++) {
      var i = norm.indexOf(nz_(al[a]));
      if (i >= 0) { out[k] = i; return; }
    }
  });
  return out;
}
function firstLabelOf_(bm, reason) {
  var b = String(bm || '');
  if (/問題なし/.test(b)) return '対応できる';
  if (/送付1月以内/.test(b)) return '送付済み';
  if (/判定不可/.test(b) || !b) return '判定不可';
  return '対応できない';
}
function monthsLater_(d, m) { var x = new Date(d.getTime()); x.setMonth(x.getMonth() + Math.max(1, Math.floor(m || 1))); return x; }
function latestDateIn_(text) {
  var best = null, re = /(20\d\d)\s*[\/年\-.]\s*(\d{1,2})\s*[\/月\-.]\s*(\d{1,2})/g, m;
  while ((m = re.exec(String(text || '')))) {
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (!isNaN(d.getTime()) && (!best || d > best)) best = d;
  }
  return best;
}
function toDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  var s = String(v || '').trim();
  if (!s) return null;
  var d = new Date(s.replace(/-/g, '/'));
  return isNaN(d.getTime()) ? null : d;
}
function num_(v, d) { if (v == null) return d; var n = Number(String(v).replace(/[^\d.]/g, '')); return String(v).trim() === '' || isNaN(n) ? d : n; }
function yes_(v) { return v === true || /^(はい|yes|true|on|オン|する)$/i.test(String(v || '').trim()); }
function nz_(s) { return String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase(); }
function bookId_(s) { var m = String(s || '').match(/\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : String(s || '').trim(); }
function fmt_(d) { return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'); }
function fmtDate_(d) { return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd'); }
function lastDataRow_(sh, cols, firstRow) {
  var max = sh.getLastRow();
  if (max < firstRow) return firstRow - 1;
  var last = firstRow - 1;
  cols.forEach(function (c) {
    var v = sh.getRange(firstRow, c, max - firstRow + 1, 1).getValues();
    for (var i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim() !== '') { last = Math.max(last, firstRow + i); break; }
  });
  return last;
}
