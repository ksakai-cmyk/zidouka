/**
 * OFZA 照合・送付記録 ― スプレッドシート連携用スクリプト（第4版）
 *
 * 使い方（最初に1回）
 *   1. 連携したいスプレッドシートで「拡張機能」→「Apps Script」を開き、このファイルの中身を全部貼り付けて保存
 *   2. 上の関数の選択で「setup」を選んで「実行」→ 許可を求められたら「権限を確認」→「詳細」→「移動」→「許可」
 *      → 実行ログに「合言葉」が出るので控える
 *   3. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *      次のユーザーとして実行：自分 ／ アクセスできるユーザー：全員 →「デプロイ」→ ウェブアプリの URL を控える
 *   4. 拡張機能の「設定」→「スプレッドシート連携」に URL と合言葉を入れて「接続確認」
 *
 * 新しい版に貼り直したとき：「デプロイ」→「デプロイを管理」→ 鉛筆 →「バージョン：新バージョン」→「デプロイ」（URL は変わりません）
 *
 * 合言葉を知らない人は、URL が分かっても読み書きできません。
 * このスクリプトがするのは、指定されたシートの読み込みと、決まった列への書き込みだけです。
 *  ・手動の読み込み（第2版からの機能）：結果の列（見出しの名前で探し、無ければ右端に作る）にだけ書きます。
 *  ・対象ブック固定モード（第3版）：BM（OFZA確認）・AF・C・D・AH と「OFZA記載完了」の列にだけ書きます。
 *    それ以外の列（P・Q・V の承認チェック、BL・BN・BZ を含む）には、拡張機能から頼まれても書きません。
 *    書く前に見出しの行（18行目）の見出しと、その行の案件ID・会社名（案件IDが無ければ会社名・URL）を読み直し、
 *    照合したときと違えば、その行には何も書きません。
 *  ・OFZA の写し（第4版）：「OFZA API 全件ナビ」と、そこからリンクされた分割の一覧を「読むだけ」です。
 *    読むのは ID・名前・Phone_1〜4 の列だけで、写しには何も書きません。
 */
var VERSION = 4;   // 拡張機能はこの番号（scriptVersion）を見て、古い版なら読み書きしない（写しは第4版から）
// ---- 対象ブック固定モード（第3版）で書いてよい列。ここに無い列には書かない（列の文字で決める）
var FIXED_ALLOWED = ['BM', 'AF', 'C', 'D', 'AH'];
// 何があっても書かない列（承認チェック P・Q・V、BL・BN・BZ）
var FIXED_FORBIDDEN = ['P', 'Q', 'V', 'BL', 'BN', 'BZ'];
var DONE_HEADER = 'OFZA記載完了';   // OFZA への書込みが終わった行に付けるチェックの列（見出し）
var DONE_DEFAULT_COL = 'CA';        // 無いときに作る場所（BZ の次）
var TOOL_MARK = '【OFZAツール】';    // ツールが AF に書いた印（途中で止まったときの書き残しを見分ける）
// 書き込んでよい結果の列（この名前の列にしか書かない）
var RESULT_COLUMNS = /^(OFZA照合|OFZA照合の詳細|OFZA照合日時|OFZA登録ID|OFZA詳細URL|OFZA検索の記録|サイトから読んだ会社名|サイトから読んだ電話番号|OFZA記録|OFZA記録の詳細|OFZA記録日時|OFZA記録の登録ID|OFZA記録の検索記録)$/;

function setup() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    props.setProperty('TOKEN', token);
  }
  Logger.log('合言葉：' + token);
  return token;
}

function doGet(e) { return out_({error: 'この URL は拡張機能から使います（POST のみ）', scriptVersion: VERSION}); }
function doPost(e) {
  var p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return out_({error: '受け取った内容を読めません'}); }
  try { return handle_(p); } catch (err) { return out_({error: String(err && err.message || err)}); }
}

function book_(p) {
  var noAccess = 'スプレッドシートを開けません（URL・ID と、このスクリプトを作ったアカウントでそのスプレッドシートを開く権限があるかを確認してください）';
  if (p.spreadsheetId) { try { return SpreadsheetApp.openById(String(p.spreadsheetId).trim()); } catch (err) { throw new Error(noAccess); } }
  if (p.spreadsheetUrl) { try { return SpreadsheetApp.openByUrl(String(p.spreadsheetUrl).trim()); } catch (err) { throw new Error(noAccess); } }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('スプレッドシートの URL を入れてください');
  return ss;
}

function handle_(p) {
  var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token) return out_({error: 'setup をまだ実行していません'});
  if (String(p.token || '') !== token) return out_({error: '合言葉が違います'});
  if (p.action === 'mirrorMeta') return mirrorMeta_(p);
  if (p.action === 'mirrorPart') return mirrorPart_(p);
  var ss = book_(p);

  if (p.action === 'ping' || p.action === 'sheets') {
    return out_({ok: true, scriptVersion: VERSION, title: ss.getName(), sheets: ss.getSheets().map(function (s) { return s.getName(); })});
  }
  var sh = p.sheet ? ss.getSheetByName(p.sheet) : ss.getSheets()[0];
  if (!sh) return out_({error: 'シート「' + p.sheet + '」が見つかりません'});
  var headerRow = Math.max(1, Number(p.headerRow) || 1);
  var lastRow = sh.getLastRow(), lastCol = Math.max(sh.getLastColumn(), 1);

  if (p.action === 'read') {
    if (lastRow < headerRow) return out_({ok: true, scriptVersion: VERSION, title: ss.getName(), sheet: sh.getName(), header: [], rows: []});
    var header = sh.getRange(headerRow, 1, 1, lastCol).getDisplayValues()[0];
    var from = Math.max(headerRow + 1, Number(p.startRow) || headerRow + 1);
    var to = Math.min(lastRow, Number(p.endRow) || lastRow);
    var rows = [];
    if (to >= from) {
      var values = sh.getRange(from, 1, to - from + 1, lastCol).getDisplayValues();
      for (var i = 0; i < values.length; i++) {
        if (values[i].join('').trim() === '') continue;
        rows.push({row: from + i, cells: values[i]});
      }
    }
    return out_({ok: true, scriptVersion: VERSION, title: ss.getName(), sheet: sh.getName(), header: header, rows: rows});
  }

  if (p.action === 'fixedRead') return fixedRead_(ss, sh, p);
  if (p.action === 'fixedWrite') return fixedWrite_(ss, sh, p);

  if (p.action === 'write') {
    // p.columns: { 見出し名: [ {row: 行番号, value: 値}, ... ] }
    var lock = LockService.getDocumentLock();
    lock.waitLock(30000);
    try {
      var head = sh.getRange(headerRow, 1, 1, lastCol).getDisplayValues()[0];
      var written = 0;
      // 入力の列（会社名・電話番号など）には絶対に書かない：結果の列の名前以外、または入力として使っている列名なら止める
      var protect = (p.protect || []).map(String);
      var bad = Object.keys(p.columns || {}).filter(function (name) { return !RESULT_COLUMNS.test(name) || protect.indexOf(name) >= 0; });
      if (bad.length) return out_({error: '入力の列には書き込めません：' + bad.join('、'), scriptVersion: VERSION});
      Object.keys(p.columns || {}).forEach(function (name) {
        var cells = (p.columns[name] || []).filter(function (c) { return Number(c.row) > headerRow && Number(c.row) <= Math.max(lastRow, headerRow + 1); });
        var col = head.indexOf(name) + 1;
        if (col === 0) {
          col = head.length + 1;
          while (col > 1 && head[col - 2] === '') col--;   // 右端の空いている列から使う
          sh.getRange(headerRow, col).setValue(name);
          head[col - 1] = name;
        }
        if (!cells.length) return;
        // 行の並びが続いている所ごとにまとめて書く（書かない行のセルには触らない）
        cells.sort(function (a, b) { return Number(a.row) - Number(b.row); });
        var run = [];
        var flush = function () {
          if (!run.length) return;
          var range = sh.getRange(Number(run[0].row), col, run.length, 1);
          range.setNumberFormat('@');          // 先頭の 0（電話番号など）や日付が変わらないように文字として書く
          range.setValues(run.map(function (c) { return [String(c.value)]; }));
          written += run.length; run = [];
        };
        cells.forEach(function (c) {
          if (run.length && Number(c.row) === Number(run[run.length - 1].row)) { run[run.length - 1] = c; return; }
          if (run.length && Number(c.row) !== Number(run[run.length - 1].row) + 1) flush();
          run.push(c);
        });
        flush();
      });
      SpreadsheetApp.flush();
      return out_({ok: true, scriptVersion: VERSION, written: written});
    } finally {
      lock.releaseLock();
    }
  }
  return out_({error: '不明な操作です'});
}

// ------------------------------------------------------------------ 対象ブック固定モード（第3版）
function colIndex_(letter) {
  var t = String(letter || '').trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(t)) throw new Error('列の指定が正しくありません：' + letter);
  var n = 0;
  for (var i = 0; i < t.length; i++) n = n * 26 + (t.charCodeAt(i) - 64);
  return n;
}
function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function nfkc_(s) { var t = String(s == null ? '' : s); return t.normalize ? t.normalize('NFKC') : t; }   // 古い実行環境（Rhino）でも止まらないように
function norm_(s) { return nfkc_(s).replace(/\s+/g, '').toLowerCase(); }
function digitsOf_(s) { return nfkc_(s).replace(/\D/g, ''); }

function fixedCfg_(p) {
  var headerRow = Number(p.headerRow), dataRow = Number(p.dataRow);
  if (!(headerRow >= 1) || !(dataRow > headerRow)) throw new Error('見出しの行・データの開始行の指定が正しくありません');
  var ids = p.ids || {};
  ['caseId', 'company', 'url', 'target'].forEach(function (k) { if (!ids[k]) throw new Error('列の指定（' + k + '）がありません'); colIndex_(ids[k]); });
  return {headerRow: headerRow, dataRow: dataRow, ids: ids};
}
// 見出しの確認：指定された列の見出しに、想定の言葉が入っているか（空白・全角半角・英字の大小は区別しない）
function headerProblems_(header, expect) {
  var out = [];
  Object.keys(expect || {}).forEach(function (L) {
    var actual = String(header[colIndex_(L) - 1] || '');
    if (!expect[L] || norm_(actual).indexOf(norm_(expect[L])) < 0) out.push(L + '列の見出しが「' + actual + '」です（想定：「' + expect[L] + '」を含む）');
  });
  return out;
}
// 完了チェックの列：見出しの行で「OFZA記載完了」を探す。無ければ CA が空のときだけ作れる
function findDoneCol_(header) {
  for (var i = 0; i < header.length; i++) {
    if (norm_(header[i]) === norm_(DONE_HEADER)) {
      var L = colLetter_(i + 1);
      if (FIXED_FORBIDDEN.indexOf(L) >= 0) return {letter: '', problem: '「' + DONE_HEADER + '」の見出しが書き込み禁止の列（' + L + '）にあります'};
      return {letter: L, col: i + 1};
    }
  }
  var at = colIndex_(DONE_DEFAULT_COL);
  var cur = String(header[at - 1] || '').trim();
  if (cur) return {letter: '', problem: DONE_DEFAULT_COL + '列に別の見出し「' + cur + '」があるため、「' + DONE_HEADER + '」の列を作れません'};
  return {letter: '', canCreate: true};
}
function createDoneCol_(sh, cfg) {
  var at = colIndex_(DONE_DEFAULT_COL);
  if (sh.getMaxColumns() < at) sh.insertColumnsAfter(sh.getMaxColumns(), at - sh.getMaxColumns());
  sh.getRange(cfg.headerRow, at).setValue(DONE_HEADER);
  var n = sh.getMaxRows() - cfg.dataRow + 1;
  if (n > 0) sh.getRange(cfg.dataRow, at, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  return {letter: DONE_DEFAULT_COL, col: at, created: true};
}

function fixedRead_(ss, sh, p) {
  var cfg = fixedCfg_(p);
  var maxCol = Math.max(sh.getLastColumn(), 1);
  var header = sh.getRange(cfg.headerRow, 1, 1, maxCol).getDisplayValues()[0];
  var read = (p.read || []).map(function (L) { colIndex_(L); return String(L).toUpperCase(); });
  var done = findDoneCol_(header);
  var rows = [];
  var last = sh.getLastRow();
  if (last >= cfg.dataRow) {
    var vals = sh.getRange(cfg.dataRow, 1, last - cfg.dataRow + 1, maxCol).getDisplayValues();
    for (var i = 0; i < vals.length; i++) {
      var v = {}, any = false;
      for (var j = 0; j < read.length; j++) {
        var x = vals[i][colIndex_(read[j]) - 1];
        v[read[j]] = x == null ? '' : String(x);
        if (v[read[j]].trim()) any = true;
      }
      if (done.col) v.__done = String(vals[i][done.col - 1] || '');
      if (any) rows.push({row: cfg.dataRow + i, v: v});
    }
  }
  var headers = {};
  read.forEach(function (L) { headers[L] = String(header[colIndex_(L) - 1] || ''); });
  return out_({ok: true, scriptVersion: VERSION, title: ss.getName(), sheet: sh.getName(), headers: headers,
    headerProblems: headerProblems_(header, p.expect), doneCol: done.letter || '', doneProblem: done.problem || '', rows: rows});
}

function fixedWrite_(ss, sh, p) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var cfg = fixedCfg_(p);
    var rows = p.rows || [];
    // 書いてよい列以外が1つでも入っていたら、何も書かずに止める
    var bad = [];
    rows.forEach(function (r) {
      Object.keys(r.values || {}).forEach(function (L) {
        var u = String(L).toUpperCase();
        if (FIXED_ALLOWED.indexOf(u) < 0 || FIXED_FORBIDDEN.indexOf(u) >= 0 || u !== L) bad.push(L);
      });
    });
    if (bad.length) return out_({error: '書き込めない列です：' + bad.join('、') + '（書けるのは ' + FIXED_ALLOWED.join('・') + ' と「' + DONE_HEADER + '」だけです）', scriptVersion: VERSION});
    // 見出しの確認：書く列と、行の確認に使う列（案件ID・会社名・URL）の見出しが想定どおりでなければ、何も書かない
    var expect = p.expect || {};
    var need = [cfg.ids.caseId, cfg.ids.company, cfg.ids.url];
    rows.forEach(function (r) { Object.keys(r.values || {}).forEach(function (L) { if (need.indexOf(L) < 0) need.push(L); }); });
    var missing = need.filter(function (L) { return !expect[L]; });
    if (missing.length) return out_({error: '見出しの確認に使う言葉がありません：' + missing.join('、') + '列', scriptVersion: VERSION});
    var maxCol = Math.max(sh.getLastColumn(), 1);
    var header = sh.getRange(cfg.headerRow, 1, 1, maxCol).getDisplayValues()[0];
    var sub = {};
    need.forEach(function (L) { sub[L] = expect[L]; });
    var hp = headerProblems_(header, sub);
    if (hp.length) return out_({error: '見出しが想定と違うため、何も書きませんでした：' + hp.join('／'), headerProblems: hp, scriptVersion: VERSION});
    // 完了チェックの列（頼まれたときだけ。無ければ CA が空のときに作る）
    var done = {letter: ''}, doneErr = '';
    if (rows.some(function (r) { return r.done; })) {
      done = findDoneCol_(header);
      if (!done.letter) { if (done.problem) doneErr = done.problem; else done = createDoneCol_(sh, cfg); }
    }
    var results = rows.map(function (r) { return writeRow_(sh, cfg, r, done, doneErr); });
    SpreadsheetApp.flush();
    return out_({ok: true, scriptVersion: VERSION, results: results, doneCol: done.letter || '', doneCreated: !!done.created, doneProblem: doneErr});
  } finally {
    lock.releaseLock();
  }
}

// 1行分：書く直前に読み直して、照合した行と同じか・書く先が空いているかを確かめてから書く
function writeRow_(sh, cfg, row, done, doneErr) {
  var r = Number(row.row);
  var hold = function (reason) { return {row: r, ok: false, reason: reason}; };
  if (!(r >= cfg.dataRow) || r > sh.getLastRow()) return hold('データの行ではありません');
  var maxCol = Math.max(sh.getLastColumn(), 1);
  var cur = sh.getRange(r, 1, 1, maxCol).getDisplayValues()[0];
  var g = function (L) { return String(cur[colIndex_(L) - 1] == null ? '' : cur[colIndex_(L) - 1]).trim(); };
  var k = row.key || {};
  var AK = g(cfg.ids.caseId), H = g(cfg.ids.company), I = g(cfg.ids.url);
  if (String(k.AK || '').trim()) {
    if (AK !== String(k.AK).trim() || H !== String(k.H || '').trim()) return hold('案件ID・会社名が照合した時と違います（行がずれた・書き換えられた可能性）。書きませんでした');
  } else {
    if (!String(k.H || '').trim() || !String(k.I || '').trim()) return hold('案件IDが無く、会社名・URLもそろっていないため、同じ行か確かめられません');
    if (AK) return hold('照合している間に案件IDが付きました。次回あらためて照合します');
    if (H !== String(k.H).trim() || I !== String(k.I).trim()) return hold('案件IDが無く、会社名・URLが照合した時と違います（行がずれた・書き換えられた可能性）。書きませんでした');
  }
  var vals = row.values || {};
  var has = function (L) { return Object.prototype.hasOwnProperty.call(vals, L); };
  if (has('BM')) {
    if (g('BM')) return hold('OFZA確認（BM）に既に記入があります（人が記入した可能性）。書きませんでした');
    if (g(cfg.ids.target).indexOf('対象外') >= 0) return hold('照合している間に「対象外」になりました。書きませんでした');
  }
  var mine = g('AF').indexOf(TOOL_MARK) === 0;   // 前回ツールが途中まで書いた行（BM は空のまま）
  if (has('AF') && g('AF') && !mine) return hold('AF に既に値があります。上書きしません');
  if (has('AH') && g('AH') && !mine) return hold('AH に既に値があります。上書きしません');
  if (has('D') && g('D') && !mine && g('D') !== String(vals.D)) return hold('登録状況（D）に別の値「' + g('D') + '」があります。上書きしません');
  var writeC = has('C');
  if (writeC && g('C') && !mine) {
    var same = digitsOf_(g('C')) && digitsOf_(g('C')) === digitsOf_(vals.C) || g('C') === String(vals.C);
    if (!same) return hold('登録番号（C）に別の値「' + g('C') + '」があります（書こうとした値「' + vals.C + '」）。上書きしません');
    writeC = false;   // 同じ番号が既にある
  }
  if (has('AH') && !(Number(vals.AH) > 0)) return hold('照合日時の値が正しくありません');
  if (row.done && !done.letter) return hold(doneErr || '「' + DONE_HEADER + '」の列がありません');
  var wrote = [];
  if (has('AF')) { sh.getRange(r, colIndex_('AF')).setValue(String(vals.AF).slice(0, 45000)); wrote.push('AF'); }
  if (writeC) { var c = sh.getRange(r, colIndex_('C')); c.setNumberFormat('@'); c.setValue(String(vals.C)); wrote.push('C'); }
  if (has('D')) { sh.getRange(r, colIndex_('D')).setValue(String(vals.D)); wrote.push('D'); }
  if (has('AH')) { var a = sh.getRange(r, colIndex_('AH')); a.setValue(new Date(Number(vals.AH))); a.setNumberFormat('yyyy/mm/dd hh:mm'); wrote.push('AH'); }
  if (has('BM')) { sh.getRange(r, colIndex_('BM')).setValue(String(vals.BM)); wrote.push('BM'); }   // BM は最後（人が BM に書いたときと同じ流れに乗る）
  if (row.done) {
    var cell = sh.getRange(r, done.col || colIndex_(done.letter));
    if (cell.getValue() !== true) { cell.setValue(true); wrote.push(done.letter); }   // チェックは付けるだけ（外さない）
  }
  return {row: r, ok: true, wrote: wrote};
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ------------------------------------------------------------------ OFZA の写し（第4版・読むだけ）
// 全件ナビ：「一覧」の表（件数・開始ID・終了ID・リンク）から分割の一覧を探す。今回更新日も返す
function mirrorNav_(p) {
  var id = String(p.navId || '').trim().replace(/^.*\/d\/([^/]+).*$/, '$1');
  if (!id) throw new Error('写し（全件ナビ）の URL か ID を入れてください');
  var nav;
  try { nav = SpreadsheetApp.openById(id); } catch (err) { throw new Error('写し（全件ナビ）を開けません（このスクリプトを作ったアカウントで開けるか確認してください）'); }
  var sh = nav.getSheetByName('全件ナビ') || nav.getSheets()[0];
  var last = sh.getLastRow();
  var vals = sh.getRange(1, 1, last, 6).getDisplayValues();
  var rich = sh.getRange(1, 5, last, 1).getRichTextValues();
  var parts = [], updated = '', latestCall = '';
  for (var i = 0; i < last; i++) {
    var a = String(vals[i][0] || '');
    if (/^全件\s*\d+/.test(a)) {
      var url = (rich[i][0] && rich[i][0].getLinkUrl()) || '';
      var m = String(url).match(/\/d\/([^/]+)/);
      if (m) parts.push({name: a, id: m[1], count: Number(String(vals[i][1]).replace(/,/g, '')) || 0, from: vals[i][2], to: vals[i][3]});
    }
    if (a === '今回更新日') updated = String(vals[i][1] || '');
    if (a === '最新の最終架電') latestCall = String(vals[i][1] || '');
  }
  if (!parts.length) throw new Error('写し（全件ナビ）に、分割の一覧へのリンクが見つかりません');
  return {title: nav.getName(), parts: parts, updated: updated, latestCall: latestCall};
}
function mirrorMeta_(p) {
  var n = mirrorNav_(p);
  return out_({ok: true, scriptVersion: VERSION, title: n.title, parts: n.parts, updated: n.updated, latestCall: n.latestCall, total: n.parts.reduce(function (a, x) { return a + x.count; }, 0)});
}
// 分割の一覧から、ID・名前・Phone_1〜4 だけを offset 行目から limit 行読む（1行目は見出し）
function mirrorPart_(p) {
  var n = mirrorNav_(p);
  var part = null;
  for (var i = 0; i < n.parts.length; i++) if (n.parts[i].id === String(p.partId || '')) part = n.parts[i];
  if (!part) throw new Error('全件ナビに無い一覧は読みません');
  var sh = SpreadsheetApp.openById(part.id).getSheets()[0];
  var lastCol = sh.getLastColumn(), lastRow = sh.getLastRow();
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var want = ['ID', '名前', 'Phone_1', 'Phone_2', 'Phone_3', 'Phone_4'];
  var cols = want.map(function (w) { return head.indexOf(w) + 1; });
  if (!cols[0] || !cols[1]) throw new Error('一覧の見出しに ID・名前 がありません');
  var offset = Math.max(0, Number(p.offset) || 0), limit = Math.max(1, Math.min(50000, Number(p.limit) || 25000));
  var start = 2 + offset, count = Math.max(0, Math.min(limit, lastRow - start + 1));
  var rows = [];
  if (count > 0) {
    var data = cols.map(function (c) { return c ? sh.getRange(start, c, count, 1).getDisplayValues() : null; });
    for (var r = 0; r < count; r++) rows.push(data.map(function (d) { return d ? String(d[r][0]) : ''; }));
  }
  return out_({ok: true, scriptVersion: VERSION, part: part.name, offset: offset, rows: rows, done: start + count > lastRow});
}
