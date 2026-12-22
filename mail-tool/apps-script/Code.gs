/**
 * 一括送信ツール（Gmail画面操作）のシート連携 ── 統合専用ブック用（v1.0.0）
 *
 * 営業オートの統合ブックが書く「統合ブック」タブ（と、同じ見出しの案件シート）を、
 * 一括送信ツールの拡張機能から読み書きするためのウェブアプリです。
 * 既存の「一括送信ツール 管理シート」の連携スクリプトと同じ呼び方（action）に答えます。
 *
 * 列（2行目が見出し、3行目から）：
 *   A店舗名 B電話番号 C HP Dメールアドレス E問い合わせフォーム F特集名 G件名 H本文 I送信承認 J下書き（済み）
 *   K送信日時 Lエラー内容 M本文パターン N状況 O追撃件名 P追撃文 Q下書き（追撃） R急ぎ S管理ID（統合ブック） T OFZA状況
 *
 * 守ること
 *  - 「統合ブック」で始まるタブは、I列「承認」の行だけ送る（統合ブックが OFZA に記載できた会社だけに承認を入れる）
 *  - 送る直前に行を予約（claim）し、同じ行を2台のPCから送らない
 *  - 送信ボタンを押した後の失敗では予約を外さない（拡張機能側）。30分たった予約は「要確認」として知らせる
 *
 * 使い方：初期設定() を1回実行 → デプロイ（ウェブアプリ・自分として実行・全員）
 */
var MAIL_API_VERSION = '1.0.0';
var C = { headerRow: 2, dataRow: 3, name: 1, phone: 2, url: 3, email: 4, form: 5, genre: 6, subject: 7, body: 8, approve: 9, done: 10, sentAt: 11, error: 12, pattern: 13, state: 14, fuSubject: 15, fuBody: 16, fuDone: 17, urgent: 18, hubId: 19, ofza: 20 };
var LAST_COL = 20;
var HUB_TAB_PREFIX = '統合ブック';
var CLAIM_STALE_MS = 30 * 60 * 1000;
var HEADERS = ['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ', '管理ID（統合ブック）', 'OFZA状況'];
// 雛形・担当を写す元（既存の一括送信ツール 管理シート。開けなければ空の雛形を作る）
var ORIGINAL_BOOK_ID = '13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE';

function SS_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function props_() { return PropertiesService.getScriptProperties(); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function s_(v) { return String(v == null ? '' : v).trim(); }
function todayKey_() { return 'sent:' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd'); }
function today_() { return Number(props_().getProperty(todayKey_()) || 0); }
function isHubTab_(name) { return String(name || '').indexOf(HUB_TAB_PREFIX) === 0; }

/* ---------------- 入口 ---------------- */
function doGet(e) { return handle_((e && e.parameter) || {}); }
function doPost(e) {
  var p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: '送られた内容が読めません' }); }
  return handle_(p);
}
function handle_(p) {
  var token = props_().getProperty('TOKEN');
  if (!token || p.token !== token) return json_({ ok: false, error: '合言葉が違います' });
  try {
    var f = API[p.action];
    if (!f) return json_({ ok: false, error: '知らない指示です：' + p.action });
    var r = f(p);
    r.ok = r.ok !== false;
    r.version = MAIL_API_VERSION;
    return json_(r);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------------- シート ---------------- */
function caseSheets_() {
  return SS_().getSheets().filter(function (sh) {
    return sh.getLastRow() >= C.headerRow && s_(sh.getRange(C.headerRow, 1).getDisplayValue()) === '店舗名';
  });
}
function defaultSheet_() {
  var t = SS_().getSheetByName('雛形_投入');
  if (t) {
    var v = t.getDataRange().getDisplayValues();
    for (var i = 0; i < v.length; i++) if (s_(v[i][0]).replace(/\s/g, '').indexOf('対象シート名') === 0 && s_(v[i][1])) return s_(v[i][1]);
  }
  var hub = SS_().getSheetByName(HUB_TAB_PREFIX);
  if (hub) return HUB_TAB_PREFIX;
  var c = caseSheets_();
  return c.length ? c[0].getName() : '';
}
function sheet_(p) {
  var name = s_(p.sheet) || defaultSheet_();
  var sh = SS_().getSheetByName(name);
  if (!sh) throw new Error('シート「' + name + '」がありません');
  if (s_(sh.getRange(C.headerRow, 1).getDisplayValue()) !== '店舗名') throw new Error('シート「' + name + '」の2行目が想定の見出し（A2「店舗名」）ではありません');
  return sh;
}
function rows_(sh) {
  var last = sh.getLastRow();
  if (last < C.dataRow) return [];
  var n = last - C.dataRow + 1;
  var v = sh.getRange(C.dataRow, 1, n, LAST_COL).getValues();
  var d = sh.getRange(C.dataRow, 1, n, LAST_COL).getDisplayValues();
  return v.map(function (x, i) { return { row: C.dataRow + i, v: x, d: d[i] }; });
}
function mails_(s) { return s_(s).split(/[,\s、;；]+/).map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }); }
function needApproval_(sh, p) { return isHubTab_(sh.getName()) || p.requireApproval === '1' || p.requireApproval === true; }

// 送る対象か（理由つき）。kind = first（初回）/ followup（追撃）
function eligible_(x, kind, approval) {
  var v = x.v, d = x.d;
  if (!s_(v[C.name - 1])) return '店舗名が空';
  var to = mails_(v[C.email - 1]);
  if (!to.length) return 'メールアドレスがない';
  if (kind === 'followup') {
    if (s_(v[C.done - 1]) !== '済み') return '初回を送っていない';
    if (s_(v[C.fuDone - 1])) return '追撃は済み';
    if (s_(d[C.state - 1]) !== '未返信') return 'N列が「未返信」ではない（追撃の日の前か、返信あり）';
    if (!s_(v[C.fuSubject - 1]) || !s_(v[C.fuBody - 1])) return '追撃の件名・本文が空';
    return '';
  }
  if (s_(v[C.done - 1])) return 'J列が「' + s_(v[C.done - 1]) + '」';
  if (s_(v[C.error - 1])) return 'L列にエラーあり';
  if (!s_(v[C.subject - 1]) || !s_(v[C.body - 1])) return '件名・本文が空';
  if (approval && s_(v[C.approve - 1]) !== '承認') return 'I列が「承認」ではない';
  return '';
}
function item_(x, kind) {
  var v = x.v, fu = kind === 'followup';
  return { row: x.row, name: s_(v[C.name - 1]), to: mails_(v[C.email - 1]), subject: s_(v[fu ? C.fuSubject - 1 : C.subject - 1]), body: String(v[fu ? C.fuBody - 1 : C.body - 1] || '').trim(), urgent: v[C.urgent - 1] === true };
}

/* ---------------- 予約（同じ行を2回送らない） ---------------- */
function claimKey_(sh, row, kind) { return 'claim:' + sh.getSheetId() + ':' + row + ':' + (kind === 'followup' ? 'f' : 'i'); }
function claimOf_(sh, row, kind) { var s = props_().getProperty(claimKey_(sh, row, kind)); try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function stuck_(sh) {
  var all = props_().getProperties(), out = [], pre = 'claim:' + sh.getSheetId() + ':';
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(pre) !== 0) return;
    var c; try { c = JSON.parse(all[k]); } catch (e) { return; }
    if (Date.now() - c.t > CLAIM_STALE_MS) out.push({ row: Number(k.split(':')[2]), by: c.by, at: Utilities.formatDate(new Date(c.t), 'Asia/Tokyo', 'MM/dd HH:mm') });
  });
  return out;
}
function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ほかの操作の途中です。少し待ってからもう一度');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------------- 指示 ---------------- */
var API = {
  config: function () {
    var staff = [];
    var st = SS_().getSheetByName('担当');
    if (st && st.getLastRow() >= 2) st.getRange(2, 1, st.getLastRow() - 1, 3).getDisplayValues().forEach(function (r) {
      if (s_(r[0])) staff.push({ name: s_(r[0]), email: s_(r[1]), sheet: s_(r[2]) });
    });
    return { staff: staff, sheets: caseSheets_().map(function (s) { return s.getName(); }), defaultSheet: defaultSheet_(), today: today_() };
  },
  ping: function (p) {
    var sh = sheet_(p);
    var me = ''; try { me = Session.getEffectiveUser().getEmail(); } catch (e) { /* なし */ }
    return { sheet: sh.getName(), sender: me, today: today_() };
  },
  queue: function (p) {
    var sh = sheet_(p), kind = p.kind === 'followup' ? 'followup' : 'first', ap = needApproval_(sh, p);
    var items = [], drafted = 0;
    rows_(sh).forEach(function (x) {
      if (kind === 'first' && s_(x.v[C.done - 1]) === '下書き') drafted++;
      if (eligible_(x, kind, ap)) return;
      if (claimOf_(sh, x.row, kind)) return;
      var it = item_(x, kind);
      if (p.urgentOnly === '1' && !it.urgent) return;
      items.push(it);
    });
    return { sheet: sh.getName(), items: items, drafted: drafted, stuck: stuck_(sh), today: today_() };
  },
  claim: function (p) {
    var sh = sheet_(p), kind = p.kind === 'followup' ? 'followup' : 'first', row = Number(p.row);
    if (!(row >= C.dataRow)) return { claimed: false, reason: '行番号が正しくありません' };
    return locked_(function () {
      var x = { row: row, v: sh.getRange(row, 1, 1, LAST_COL).getValues()[0], d: sh.getRange(row, 1, 1, LAST_COL).getDisplayValues()[0] };
      var why = eligible_(x, kind, needApproval_(sh, p));
      if (why) return { claimed: false, reason: why };
      var want = mails_(p.to).join(','), now = mails_(x.v[C.email - 1]).join(',');
      if (want && want !== now) return { claimed: false, reason: '読み込んだ後にメールアドレスが変わりました（行がずれた可能性）' };
      var c = claimOf_(sh, row, kind);
      if (c) return { claimed: false, reason: '予約済み（' + c.by + '）' };
      props_().setProperty(claimKey_(sh, row, kind), JSON.stringify({ by: s_(p.by) || '不明', t: Date.now() }));
      return { claimed: true, item: item_(x, kind) };
    });
  },
  release: function (p) {
    var sh = sheet_(p);
    props_().deleteProperty(claimKey_(sh, Number(p.row), p.kind === 'followup' ? 'followup' : 'first'));
    return {};
  },
  mark: function (p) {
    var sh = sheet_(p), kind = p.kind === 'followup' ? 'followup' : 'first', row = Number(p.row);
    if (!(row >= C.dataRow)) throw new Error('行番号が正しくありません');
    return locked_(function () {
      var now = mails_(sh.getRange(row, C.email).getValue()).join(',');
      var want = mails_(p.to).join(',');
      if (want && want !== now) throw new Error('行' + row + 'のメールアドレスが送った宛先と違います（記入していません）');
      var draft = p.draft === '1';
      var at = p.at ? new Date(Number(p.at)) : new Date();
      if (kind === 'followup') sh.getRange(row, C.fuDone).setValue(draft ? '下書き' : '済み');
      else {
        sh.getRange(row, C.done).setValue(draft ? '下書き' : '済み');
        if (!draft) sh.getRange(row, C.sentAt).setValue(at).setNumberFormat('yyyy/mm/dd hh:mm');
      }
      props_().deleteProperty(claimKey_(sh, row, kind));
      var k = todayKey_();
      if (!draft) props_().setProperty(k, String(today_() + 1));
      SpreadsheetApp.flush();
      var rb = sh.getRange(row, C.done, 1, 2).getDisplayValues()[0];
      return { today: today_(), readback: { J: rb[0], K: rb[1], Q: s_(sh.getRange(row, C.fuDone).getDisplayValue()) } };
    });
  },
  undraft: function (p) {
    var sh = sheet_(p), col = p.kind === 'followup' ? C.fuDone : C.done, n = 0;
    rows_(sh).forEach(function (x) { if (s_(x.v[col - 1]) === '下書き') { sh.getRange(x.row, col).clearContent(); n++; } });
    return { cleared: n };
  },
  template: function () {
    var t = SS_().getSheetByName('雛形_投入');
    if (!t) throw new Error('「雛形_投入」シートがありません');
    var out = { subject: '', body: '', rule4: '', fuSubject: '', fuBody: '' };
    t.getDataRange().getDisplayValues().forEach(function (r) {
      var k = s_(r[0]).replace(/\s/g, '');
      if (k.indexOf('件名の雛形') === 0) out.subject = String(r[1] || '');
      else if (k.indexOf('本文の雛形') === 0) out.body = String(r[1] || '');
      else if (k.indexOf('差し替え④') === 0) out.rule4 = String(r[1] || '');
      else if (k.indexOf('追撃の件名') === 0) out.fuSubject = String(r[1] || '');
      else if (k.indexOf('追撃本文の雛形') === 0) out.fuBody = String(r[1] || '');
    });
    return out;
  },
  composeList: function (p) {
    var sh = sheet_(p), rows = [];
    rows_(sh).forEach(function (x) {
      var v = x.v;
      if (!s_(v[C.name - 1]) || !s_(v[C.url - 1]) || s_(v[C.body - 1]) || s_(v[C.done - 1])) return;
      rows.push({ row: x.row, company: s_(v[C.name - 1]), url: s_(v[C.url - 1]), genre: s_(v[C.genre - 1]), mail: s_(v[C.email - 1]) });
    });
    return { sheet: sh.getName(), rows: rows };
  },
  compose: function (p) {
    var sh = sheet_(p), row = Number(p.row);
    if (!(row >= C.dataRow)) throw new Error('行番号が正しくありません');
    return locked_(function () {
      var v = sh.getRange(row, 1, 1, LAST_COL).getValues()[0];
      if (s_(v[C.name - 1]) !== s_(p.company)) throw new Error('行' + row + 'の店舗名が「' + s_(v[C.name - 1]) + '」に変わっています（書いていません）');
      if (s_(v[C.body - 1])) return { skipped: '本文はすでにあります' };
      sh.getRange(row, C.subject, 1, 2).setValues([[String(p.subject || ''), String(p.body || '')]]);
      sh.getRange(row, C.pattern).setValue('雛形_投入');
      if (p.genre && !s_(v[C.genre - 1])) sh.getRange(row, C.genre).setValue(String(p.genre));
      if (p.mail && !s_(v[C.email - 1])) sh.getRange(row, C.email).setValue(String(p.mail));
      return {};
    });
  },
};

/* ---------------- 初期設定（最初に1回） ---------------- */
function 初期設定() {
  var ss = SS_();
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  var src = null;
  try { src = SpreadsheetApp.openById(ORIGINAL_BOOK_ID); } catch (e) { Logger.log('元のブックを開けませんでした：' + e); }
  // 雛形_投入・プロンプト_汎用 は元のブックから写す（ある場合は触らない）
  ['雛形_投入', 'プロンプト_汎用'].forEach(function (name) {
    if (ss.getSheetByName(name) || !src) return;
    var s = src.getSheetByName(name);
    if (s) s.copyTo(ss).setName(name);
  });
  if (!ss.getSheetByName('雛形_投入')) {
    var t = ss.insertSheet('雛形_投入');
    t.getRange(1, 1, 6, 2).setValues([['項目', '入力欄'], ['対象シート名', HUB_TAB_PREFIX], ['件名の雛形', ''], ['本文の雛形', ''], ['追撃の件名（任意）', ''], ['追撃本文の雛形（任意）', '']]);
  }
  // 担当（元のブックの担当を写す。対象シートは「統合ブック」にする）
  if (!ss.getSheetByName('担当')) {
    var st = ss.insertSheet('担当');
    st.getRange(1, 1, 1, 4).setValues([['担当名', '送信者メールアドレス', '対象シート（空欄なら雛形_投入の対象シート名）', '備考']]).setFontWeight('bold').setBackground('#e8eaed');
    st.setFrozenRows(1);
    var o = src && src.getSheetByName('担当');
    if (o && o.getLastRow() >= 2) {
      var rows = o.getRange(2, 1, o.getLastRow() - 1, 2).getDisplayValues().filter(function (r) { return s_(r[0]); }).map(function (r) { return [r[0], r[1], HUB_TAB_PREFIX, '']; });
      if (rows.length) st.getRange(2, 1, rows.length, 4).setValues(rows);
    }
  }
  // 「雛形_投入」の対象シート名を統合ブックにする
  var tp = ss.getSheetByName('雛形_投入');
  var tv = tp.getDataRange().getDisplayValues();
  for (var i = 0; i < tv.length; i++) if (s_(tv[i][0]).replace(/\s/g, '').indexOf('対象シート名') === 0) { tp.getRange(i + 1, 2).setValue(HUB_TAB_PREFIX); break; }
  // 統合ブック タブ（統合ブックのスクリプトも、無ければ同じ見出しで作る）
  var hub = ss.getSheetByName(HUB_TAB_PREFIX);
  if (!hub) {
    hub = ss.insertSheet(HUB_TAB_PREFIX, 0);
    hub.getRange(1, 1).setValue('営業オート（統合ブック）が行を足します。I列「承認」は OFZA に記載できた会社だけに入ります。手で承認を入れないでください。');
    hub.getRange(C.headerRow, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    hub.setFrozenRows(C.headerRow);
  }
  ['シート1', 'Sheet1'].forEach(function (n) { var s = ss.getSheetByName(n); if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });
  var token = props_().getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid().replace(/-/g, ''); props_().setProperty('TOKEN', token); }
  Logger.log('TOKEN: ' + token);
  return token;
}

// 30分たっても送信の記録が来ない予約を外す（Gmail の送信済みを確かめてから実行）
function 止まった予約を外す() {
  var all = props_().getProperties(), n = 0;
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('claim:') !== 0) return;
    try { if (Date.now() - JSON.parse(all[k]).t > CLAIM_STALE_MS) { props_().deleteProperty(k); n++; } } catch (e) { /* 読めない予約はそのまま */ }
  });
  Logger.log('外した予約：' + n + '件');
}
