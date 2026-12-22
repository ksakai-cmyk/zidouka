// 統合ブックのテスト：node hub/tests/run.js
// Apps Script をメモリ上でまねた環境（fake-gas.js）で、取込 → OFZA → 振り分け → 配布 → 結果の回収 を通しで動かす
'use strict';
const fs = require('fs');
const BODY = 'はじめてご連絡いたします。株式会社サンプルの担当でございます。このたびは貴院のホームページを拝見し、集患のご支援についてご案内したくご連絡いたしました。';
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { FakeBook, makeGlobals, colIndex } = require('./fake-gas');

const CODE = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  NG  ' + name + '\n      ' + (e && e.stack || e).split('\n').slice(0, 4).join('\n      ')); }
}
function load(opts) {
  const g = makeGlobals(opts);
  vm.createContext(g);
  vm.runInContext(CODE, g);
  return g;
}

/* ------------------------------------------------------------ 純粋な関数 */
console.log('純粋な関数');
const G = load();

test('営業お断り：電話だけ', () => {
  const r = G.classifyRefusal_('お問い合わせ\n営業目的のお電話はご遠慮ください。\n24時間営業です');
  assert.strictEqual(r.kind, 'phone');
});
test('営業お断り：お電話でのご連絡だけ → 電話だけ', () => {
  assert.strictEqual(G.classifyRefusal_('営業のお電話でのご連絡はお断りしております。').kind, 'phone');
});
test('営業お断り：問い合わせ・メールも', () => {
  assert.strictEqual(G.classifyRefusal_('営業・勧誘目的のお問い合わせはご遠慮ください。').kind, 'all');
  assert.strictEqual(G.classifyRefusal_('営業電話およびメールでのご連絡はお断りいたします').kind, 'all');
  assert.strictEqual(G.classifyRefusal_('セールスのご連絡はお断りします').kind, 'all');
});
test('営業お断り：営業時間・24時間営業はお断りではない', () => {
  assert.strictEqual(G.classifyRefusal_('営業時間外のお電話はご遠慮ください').kind, 'none');
  assert.strictEqual(G.classifyRefusal_('年中無休・24時間営業。駐車場は禁止区域があります').kind, 'none');
});
test('Instagram のアカウント', () => {
  assert.strictEqual(G.igHandle_('https://www.instagram.com/Sakura_Dental/?hl=ja'), 'sakura_dental');
  assert.strictEqual(G.igHandle_('@abc.def'), 'abc.def');
  assert.strictEqual(G.igHandle_('https://instagram.com/p/xyz/'), '');
  assert.strictEqual(G.findInstagram_('<a href="https://instagram.com/p/1">x</a><a href="https://www.instagram.com/shop_a/">i</a><a href=\'https://instagram.com/shop_a\'>i</a><a href="https://www.instagram.com/other/">'), 'https://www.instagram.com/shop_a/');
});
const cfg = { '手段の順番': 'フォーム,メール,DM', '営業お断りの文面を確認する': 'はい' };
const base = { 'OFZA確認': 'ofza問題なし', 'HP': 'https://a.example.jp/', '問い合わせURL': 'https://a.example.jp/contact/', '問い合わせの種類': 'フォーム', 'メールアドレス': 'info@a.example.jp', 'Instagram': 'https://www.instagram.com/a/' };
test('振り分け：使える手段を順に', () => {
  const d = G.decideRoute_(Object.assign({}, base), cfg, {});
  assert.deepStrictEqual(Array.from(d.channels), ['フォーム', 'メール', 'DM']);
  assert.strictEqual(d.state, '送付中');
});
test('振り分け：案件の手段だけ（メールの案件）', () => {
  const d = G.decideRoute_(Object.assign({ '案件': 'メール案件' }, base), cfg, { 'メール案件': { order: 'メール' } });
  assert.deepStrictEqual(Array.from(d.channels), ['メール']);
});
test('振り分け：案件にメールが無い会社は対象外', () => {
  const d = G.decideRoute_(Object.assign({ '案件': 'メール案件' }, base, { 'メールアドレス': '' }), cfg, { 'メール案件': { order: 'メール' } });
  assert.strictEqual(d.state, '対象外（送れる手段なし）');
});
test('振り分け：案件タブに無い案件は要確認', () => {
  assert.strictEqual(G.decideRoute_(Object.assign({ '案件': 'ない案件' }, base), cfg, {}).state, '要確認');
});
test('振り分け：OFZA の NG は除外、判定不可は1回確認し直してだめなら除外（設定で要確認に残す）、未確認は待ち', () => {
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '成約済みNG' }), cfg, {}).state, '除外');
  // 読み込みの失敗など一時的な理由は1回確認し直す。OFZA の中身が理由（送付の記録に日付がない等）なら確認し直さずに除外（v1.10）
  const tmp = '【OFZAツール】判定：判定不可NG\n理由：判定に必要な登録を読み込めませんでした';
  const d1 = G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '判定不可NG', 'OFZA照合メモ': tmp }), cfg, {});
  assert.deepStrictEqual([d1.state, d1.recheck], ['OFZA待ち', true]);
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '判定不可NG', 'OFZA照合メモ': tmp, 'OFZA確認し直し': 1 }), cfg, {}).state, '除外');
  const d2 = G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '判定不可NG', 'OFZA照合メモ': '【OFZAツール】判定：判定不可NG\n理由：判定不可：送付の記録1（備考【MV】）は日付が書かれていない' }), cfg, {});
  assert.deepStrictEqual([d2.state, !!d2.recheck], ['除外', false]);
  assert.ok(/日付が書かれていない/.test(d2.reason));
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '判定不可NG' }), Object.assign({}, cfg, { 'OFZAで判定できないとき': '要確認に残す' }), {}).state, '要確認');
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '' }), cfg, {}).state, 'OFZA待ち');
});
test('リストの連絡方法：希望の手段を先にする・最優先の連絡先を URL とメールに振り分ける', () => {
  const both = Object.assign({}, base, { 'OFZA確認': 'ofza問題なし', 'メールアドレス': 'info@a.jp', '問い合わせURL': 'https://a.jp/contact/' });
  const d0 = G.decideRoute_(both, cfg, {});
  assert.strictEqual(Array.from(d0.channels)[0], 'フォーム');
  const d1 = G.decideRoute_(Object.assign({}, both, { '希望の手段': 'メール' }), cfg, {});
  assert.deepStrictEqual(Array.from(d1.channels).slice(0, 2), ['メール', 'フォーム']);
  const d2 = G.decideRoute_(Object.assign({}, both, { 'メールアドレス': '', '希望の手段': 'メール' }), cfg, {});
  assert.strictEqual(Array.from(d2.channels)[0], 'フォーム');
  const r1 = G.fillContact_({ '_最優先': 'https://a.jp/contact/', '希望の手段': '問い合わせ' });
  assert.deepStrictEqual([r1['問い合わせURL'], r1['希望の手段'], r1['_最優先']], ['https://a.jp/contact/', 'フォーム', undefined]);
  const r2 = G.fillContact_({ '_最優先': 'info@b.jp', '希望の手段': 'メール' });
  assert.deepStrictEqual([r2['メールアドレス'], r2['希望の手段']], ['info@b.jp', 'メール']);
  const r3 = G.fillContact_({ '_最優先': 'https://x.jp/form', '問い合わせURL': 'https://x.jp/other' });
  assert.strictEqual(r3['問い合わせURL'], 'https://x.jp/other');
});
test('振り分け：手動指定は成約済みには効かない・判定不可には効く', () => {
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '成約済みNG', '手動指定': 'メール' }), cfg, {}).state, '除外');
  const d = G.decideRoute_(Object.assign({}, base, { 'OFZA確認': '判定不可NG', '手動指定': 'メール' }), cfg, {});
  assert.deepStrictEqual([d.state, Array.from(d.channels)], ['送付中', ['メール']]);
});
test('振り分け：営業お断り（メール等も）は除外・電話のみは送る・判断できないのは設定どおり（初期値は除外）', () => {
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { '営業お断り': 'あり（メール等も）' }), cfg, {}).state, '除外');
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { '営業お断り': 'あり（電話のみ）' }), cfg, {}).state, '送付中');
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { '営業お断り': 'あり（文面を読めず）' }), cfg, {}).state, '除外');
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { '営業お断り': 'あり（文面を読めず）' }), Object.assign({}, cfg, { 'お断りの文面が判断できないとき': '要確認に残す' }), {}).state, '要確認（文面）');
  assert.strictEqual(G.decideRoute_(Object.assign({}, base, { '営業お断り': 'あり（文面見つからず）' }), Object.assign({}, cfg, { 'お断りの文面が判断できないとき': '電話のみとみなして送る' }), {}).state, '送付中');
});
test('問い合わせフォームの URL：リストに入っていれば使う（種類が空でも）・なければ HP から探す', () => {
  assert.strictEqual(G.formUrl_('https://a.jp/contact/', ''), 'https://a.jp/contact/');
  assert.strictEqual(G.formUrl_('https://a.jp/contact/', 'フォーム'), 'https://a.jp/contact/');
  assert.strictEqual(G.formUrl_('https://a.jp/contact/', 'メールのみ'), '');
  assert.strictEqual(G.formUrl_('https://www.instagram.com/abc/', ''), '');
  assert.strictEqual(G.formUrl_('mailto:a@b.jp', ''), '');
  assert.strictEqual(G.availableChannels_({ 'HP': '', '問い合わせURL': 'https://a.jp/form' })['フォーム'], 'フォームの URL あり');
  assert.strictEqual(G.availableChannels_({ 'HP': 'https://a.jp/' })['フォーム'], 'HP から探す');
});
test('振り分け：メールのみ・Instagram の HP はフォームにしない', () => {
  const d = G.decideRoute_(Object.assign({}, base, { '問い合わせの種類': 'メールのみ', '問い合わせURL': 'mailto:info@a.example.jp' }), cfg, {});
  assert.deepStrictEqual(Array.from(d.channels), ['メール', 'DM']);
  const d2 = G.decideRoute_({ 'OFZA確認': 'ofza問題なし', 'HP': 'https://www.instagram.com/a/', 'Instagram': 'https://www.instagram.com/a/' }, cfg, {});
  assert.deepStrictEqual(Array.from(d2.channels), ['DM']);
});
const step = (row, o) => G.nextStep_(row, Object.assign({ onlyIfFailed: true, stopOnBan: true, interval: 0, now: Date.now() }, o || {}));
test('次の手段：届いたら終わり（送れなかった時だけ次へ）', () => {
  const r = step({ '送る手段': 'フォーム→メール→DM', 'フォーム': '送信済み', 'メール': '予定', 'DM': '予定' });
  assert.strictEqual(r.action, 'finish');
  assert.deepStrictEqual(Array.from(r.cancel), ['メール', 'DM']);
});
test('次の手段：フォームなしならメールへ', () => {
  const r = step({ '送る手段': 'フォーム→メール→DM', 'フォーム': 'フォームなし', 'メール': '予定', 'DM': '予定' });
  assert.deepStrictEqual([r.action, r.channel], ['send', 'メール']);
});
test('次の手段：すべての手段を順に', () => {
  const r = step({ '送る手段': 'フォーム→メール', 'フォーム': '送信済み', 'メール': '予定' }, { onlyIfFailed: false });
  assert.deepStrictEqual([r.action, r.channel], ['send', 'メール']);
});
test('次の手段：配布済み・処理中は待つ／日数を空ける', () => {
  assert.strictEqual(step({ '送る手段': 'フォーム→メール', 'フォーム': '処理中', 'メール': '予定' }).action, 'wait');
  const now = Date.now();
  assert.strictEqual(step({ '送る手段': 'フォーム→メール', 'フォーム': 'フォームなし', 'フォーム日時': new Date(now - 3600000), 'メール': '予定' }, { interval: 86400000, now }).action, 'wait');
});
test('次の手段：営業禁止なら止める', () => {
  const r = step({ '送る手段': 'フォーム→メール', 'フォーム': '営業禁止', 'メール': '予定' });
  assert.strictEqual(r.action, 'stop');
});
test('止める判断：自分たちの送付記録による送付1月以内NGでは止めない', () => {
  assert.strictEqual(G.haltReason_({ 'OFZA確認': '送付1月以内NG', 'フォーム': 'フォームなし', 'メール': '予定' }), '');
  assert.ok(/送付1月以内NG/.test(G.haltReason_({ 'OFZA確認': '送付1月以内NG', 'フォーム': '予定' })));
  assert.strictEqual(G.haltReason_({ 'OFZA確認': '' }), 'wait');
});

/* ------------------------------------------------------------ 通しのテスト */
console.log('通しのテスト（取込 → OFZA → 振り分け → 配布 → 回収）');
const FORM_ID = 'FORMBOOK_0000000000000000000000000';
const MAIL_ID = 'MAILBOOK_0000000000000000000000000';
const E = load({ pages: {
  'https://e.example.jp/': '<html><head><meta charset="utf-8"></head><body><p>営業目的のお電話はご遠慮ください。</p><a href="https://www.instagram.com/e_shop/">IG</a></body></html>',
  'https://f.example.jp/': '<html><body><p>営業のご連絡はお断りいたします。</p></body></html>',
  'https://b.example.jp/': '<html><body><a href="https://instagram.com/b_salon">Instagram</a></body></html>',
} });
const hub = E.SpreadsheetApp.getActiveSpreadsheet();
// フォーム送信ツールのブック（F はチェックボックス、J は数式で、どちらも下の行まで値が入っている）
const fb = new FakeBook(FORM_ID); E.__books[FORM_ID] = fb;
const fs1 = fb.insertSheet('送信リスト');
['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '③ジャンル指定（任意）', '問い合わせ先指定URL（任意・Instagram可）'].forEach((h, i) => fs1.put(1, i + 1, h));
fs1.put(2, 1, '既存の会社'); fs1.put(2, 2, 'https://old.example.jp/'); fs1.put(2, 7, '送信済み');
for (let r = 2; r <= 300; r++) { if (fs1.cell(r, 6) == null) fs1.put(r, 6, false); fs1.put(r, 10, 0); }
fs1.put(1, 14, '送付率'); // N1 の集計
// 一括送信ツールのブック（2行目が見出し、N は数式）
const mb = new FakeBook(MAIL_ID); E.__books[MAIL_ID] = mb;
const ms = mb.insertSheet('全ジャンル');
ms.put(1, 1, '既存施策とは別の施策です｜…');
['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ'].forEach((h, i) => ms.put(2, i + 1, h));
for (let r = 3; r <= 300; r++) { ms.put(r, 14, ''); ms.put(r, 18, false); }
const ms2 = mb.insertSheet('メール専用案件');
['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容'].forEach((h, i) => ms2.put(2, i + 1, h));

test('初期設定でタブができる', () => {
  E.setupHub();
  ['マスター', '取込', 'OFZA確認', '案件', '設定', '実行ログ'].forEach((n) => assert.ok(hub.getSheetByName(n), n));
  const cfgSh = hub.getSheetByName('設定');
  const keys = cfgSh.getRange(1, 1, cfgSh.getLastRow(), 2).getValues();
  const set = (k, v) => { const i = keys.findIndex((r) => r[0] === k); cfgSh.put(i + 1, 2, v); };
  set('フォーム送信ブックID', 'https://docs.google.com/spreadsheets/d/' + FORM_ID + '/edit');
  set('メール送信ブックID', MAIL_ID);
  // 既存の送付ブック（他の担当のタブ）。統合ブックのタブは読まない
  const old = new FakeBook('OLDBOOK_000000000000000000000000000', '既存の送付ブック'); E.__books[old.id] = old;
  const os = old.insertSheet('酒井'); ['会社名', 'HP（トップURL）', '電話番号（管理用）'].forEach((h, i) => os.put(1, i + 1, h)); os.put(2, 1, '既存社'); os.put(2, 2, 'https://kizon.example.jp/'); os.put(2, 3, '06-1234-5678');
  const ot = old.insertSheet('統合ブック'); ['会社名', 'HP'].forEach((h, i) => ot.put(1, i + 1, h)); ot.put(2, 1, '統合の行'); ot.put(2, 2, 'https://togo.example.jp/');
  set('重複を照合する既存ブックID', old.id);
  set('フォーム送信タブ', '送信リスト'); set('DM送信タブ', '送信リスト'); set('メール送信シート', '全ジャンル');
  // 案件タブにメールだけの案件を足す
  const ak = hub.getSheetByName('案件');
  ['送信リスト', '送信リスト', '全ジャンル'].forEach((v, i) => ak.put(2, 4 + i, v));
  ['メール案件', 'メール', '', '', '', 'メール専用案件', ''].forEach((v, i) => ak.put(3, i + 1, v));
});

function master() {
  const m = hub.getSheetByName('マスター');
  const v = m.getRange(1, 1, m.getLastRow(), m.getLastColumn()).getValues();
  const h = v[0];
  return v.slice(1).filter((r) => r[0]).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
const byName = (n) => master().find((r) => r['会社名'] === n);
const fmtJ = (d) => { const j = new Date(d.getTime() + 9 * 3600000); const p = (n) => String(n).padStart(2, '0'); return j.getUTCFullYear() + '/' + p(j.getUTCMonth() + 1) + '/' + p(j.getUTCDate()); };
const mhead = () => { const m = hub.getSheetByName('マスター'); return m.getRange(1, 1, 1, m.getLastColumn()).getValues()[0]; };
const mrow = (n) => { const m = hub.getSheetByName('マスター'); const ci = mhead().indexOf('会社名') + 1; for (let r = 2; r <= m.getLastRow(); r++) if (m.cell(r, ci) === n) return r; return 0; };
const mset = (r, h, v) => hub.getSheetByName('マスター').put(r, mhead().indexOf(h) + 1, v);
const cfgSet = (k, v) => { const c = hub.getSheetByName('設定'); const keys = c.getRange(1, 1, c.getLastRow(), 1).getValues(); const i = keys.findIndex((r) => r[0] === k); c.put(i + 1, 2, v); };
cfgSet('一次確認（全件ナビ）を使う', 'いいえ'); // v1.12 までのテストは一次確認なしで確かめる（一次確認は最後のテストで）
cfgSet('送付タブをリストごとに分ける', 'いいえ'); // ここまでのテストは案件の送り先のタブで確かめる（リストごとのタブは最後のテストで）
const tokenOf = () => { const c = hub.getSheetByName('設定'); return c.getRange(1, 1, c.getLastRow(), 2).getValues().find((r) => r[0] === '合言葉（ツール連携）')[1]; };

test('取込：重複とリストの除外を外して、案件と管理IDを付ける', () => {
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  const rows = [
    ['クリニック名・会社名', '電話番号', 'メールアドレス', '問い合わせURL', '問い合わせの種類', 'Instagram', 'URL', '営業お断り表記(参考)', '判定'],
    ['A社', '03-1111-1111', 'info@a.example.jp', 'https://a.example.jp/contact/', 'フォーム', '', 'https://a.example.jp/', '', '一致'],
    ['B社', '03-2222-2222', 'info@b.example.jp', 'mailto:info@b.example.jp', 'メールのみ', '', 'https://b.example.jp/', '', '一致'],
    ['C社', '', '', '', '', '', 'https://www.instagram.com/c_cafe/', '', '一致'],
    ['A社（重複）', '0311111111', '', '', '', '', 'https://a2.example.jp/', '', '一致'],
    ['E社', '03-5555-5555', '', 'https://e.example.jp/contact/', 'フォーム', '', 'https://e.example.jp/', 'あり', '一致'],
    ['F社', '03-6666-6666', 'f@f.example.jp', 'https://f.example.jp/contact/', 'フォーム', '', 'https://f.example.jp/', 'あり', '一致'],
    ['G社', '03-7777-7777', '', '', '', '', 'https://g.example.jp/', '', '除外'],
    ['H社', '03-8888-8888', 'h@h.example.jp', '', '', '', 'https://h.example.jp/', '', '一致'],
  ];
  rows.forEach((r, i) => r.forEach((v, j) => im.put(i + 2, j + 1, v)));
  const res = E.run_();
  assert.ok(/取込 6件/.test(res), res);
  assert.strictEqual(master().length, 6);
  assert.strictEqual(byName('A社')['案件'], '全ジャンル');
  assert.ok(/^H\d{6}$/.test(byName('A社')['管理ID']));
  assert.strictEqual(byName('C社')['Instagram'], 'https://www.instagram.com/c_cafe/');
  assert.strictEqual(im.getLastRow(), 1, '取込タブは見出しから下が消える（B1 の案件は残る）');
  assert.strictEqual(byName('A社')['状況'], '未対応');
  assert.strictEqual(hub.getSheetByName('OFZA確認').getLastRow(), 1, 'ストックのうちは OFZA に回さない');
});

const dash = hub.getSheetByName('ダッシュボード');
function release(anken, n, mode) {
  dash.put(3, 2, anken); dash.put(4, 2, n); dash.put(5, 2, mode || 'OFZA〜送付まで（一括）'); dash.put(6, 2, true);
  return E.run_();
}
test('ダッシュボードで件数を選んで流す（ストックの古い順）', () => {
  const res = release('すべて', 6);
  assert.ok(/6件を送付まで流しました/.test(res), res);
  assert.strictEqual(byName('A社')['状況'], 'OFZA待ち');
  assert.strictEqual(byName('A社')['流し方'], '送付まで');
  assert.strictEqual(dash.cell(6, 2), false, '印は外れる');
  const t = dash.getRange(10, 1, 3, 18).getValues();
  assert.strictEqual(t[0][0], '案件');
  assert.strictEqual(t[0][1], '未対応');
  assert.strictEqual(t[0][9], '追撃対象');
  assert.ok(t.some((r) => r[0] === '全ジャンル' && r[16] === '上限なし' && r[17] === ''), 'ストック目標が空欄なら上限なし');
});

const ofza = hub.getSheetByName('OFZA確認');
const ofzaRowOf = (id) => { for (let r = 2; r <= ofza.getLastRow(); r++) if (ofza.cell(r, colIndex('AK')) === id) return r; return 0; };
test('OFZA確認タブに 会社名 H・URL I・電話 C・案件ID AK が入る', () => {
  const a = byName('A社');
  const r = ofzaRowOf(a['管理ID']);
  assert.ok(r);
  assert.strictEqual(ofza.cell(r, colIndex('H')), 'A社');
  assert.strictEqual(ofza.cell(r, colIndex('I')), 'https://a.example.jp/');
  assert.strictEqual(ofza.cell(r, colIndex('C')), '03-1111-1111');
  assert.strictEqual(ofza.cell(1, colIndex('BM')), 'OFZA確認');
  assert.strictEqual(ofza.cell(1, colIndex('CA')), 'OFZA記載完了');
  assert.strictEqual(ofzaRowOf(byName('C社')['管理ID']) > 0, true);
});

test('OFZA の結果で振り分けて、各ツールのブックに配る', () => {
  // OFZA ツールが書いたつもり
  master().forEach((m) => {
    const r = ofzaRowOf(m['管理ID']);
    ofza.put(r, colIndex('BM'), m['会社名'] === 'H社' ? '成約済みNG' : 'ofza問題なし');
    ofza.put(r, colIndex('AH'), new Date());
    ofza.put(r, colIndex('AF'), '【OFZAツール】判定：…');
  });
  const res = E.run_();
  assert.ok(/配布/.test(res), res);
  assert.strictEqual(byName('H社')['状況'], '除外');
  assert.strictEqual(byName('F社')['状況'], '除外');
  assert.strictEqual(byName('F社')['営業お断り'], 'あり（メール等も）');
  assert.strictEqual(byName('E社')['営業お断り'], 'あり（電話のみ）');
  assert.strictEqual(byName('E社')['Instagram'], 'https://www.instagram.com/e_shop/');
  assert.strictEqual(byName('A社')['送る手段'], 'フォーム→メール');
  assert.strictEqual(byName('A社')['フォーム'], '配布済み');
  assert.strictEqual(byName('B社')['送る手段'], 'メール→DM');
  assert.strictEqual(byName('B社')['メール'], '配布済み');
  assert.strictEqual(byName('C社')['DM'], '配布済み');
  // フォーム送信ツールのタブ：既存の行の下（チェックボックス・数式の行ではなく A 列の最後）に足す
  assert.strictEqual(fs1.cell(3, 1), 'A社');
  assert.strictEqual(fs1.cell(3, 12), 'https://a.example.jp/contact/');
  assert.strictEqual(fs1.cell(3, 13), byName('A社')['管理ID']);
  assert.strictEqual(fs1.cell(3, 6), false, 'F のチェックには触らない');
  assert.strictEqual(fs1.cell(3, 7), '送信待ち', 'OFZA に記載するまでは G＝送信待ち（送信の対象にならない）');
  assert.strictEqual(fs1.cell(1, 17), 'OFZA状況');
  assert.strictEqual(fs1.cell(3, 17), '確認のみ（本文未対応）');
  assert.strictEqual(fs1.cell(1, 13), '管理ID（統合ブック）');
  const dmRow = [3, 4, 5, 6].find((r) => String(fs1.cell(r, 13)).endsWith('#DM'));
  assert.ok(dmRow, 'DM の行がある');
  assert.strictEqual(fs1.cell(dmRow, 12), 'https://www.instagram.com/c_cafe/');
  // メールのタブ
  assert.strictEqual(ms.cell(3, 1), 'B社');
  assert.strictEqual(ms.cell(3, 4), 'info@b.example.jp');
  assert.strictEqual(ms.cell(3, 19), byName('B社')['管理ID']);
  assert.strictEqual(ms.cell(2, 19), '管理ID（統合ブック）');
});

test('本文を人に頼むとき：確認のみの行に「本文の担当」「本文の期限」が入り、AIのときは入らない', () => {
  const hs = () => { const o = {}; for (let c = 1; c <= fs1.getLastColumn(); c++) o[fs1.cell(1, c)] = c; return o; };
  assert.ok(!hs()['本文の担当'], 'AI のときは列を作らない');
  cfgSet('本文の作り方', '人に頼む'); cfgSet('本文の担当', '山田');
  E.run_();
  const h = hs();
  assert.ok(h['本文の担当'] && h['本文の期限'], '列ができる');
  assert.strictEqual(fs1.cell(3, h['本文の担当']), '山田');
  assert.strictEqual(Object.prototype.toString.call(fs1.cell(3, h['本文の期限'])), '[object Date]', '期限が日付で入る');
  const st = E.doPost({ postData: { contents: JSON.stringify({ token: tokenOf(), action: 'status' }) } });
  const j = JSON.parse(st.getContent ? st.getContent() : st.content);
  assert.strictEqual(j.compose, '人に頼む');
  assert.ok(j.assign.open >= 1, JSON.stringify(j.assign));
  cfgSet('本文の作り方', 'AI（ツールで作る）'); cfgSet('本文の担当', '');
});

test('結果を回収して、送れなかった手段だけ次へ回す', () => {
  const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
  const a = byName('A社'), c = byName('C社'), e = byName('E社'), b = byName('B社');
  fs1.put(find(fs1, a['管理ID'], 13), 7, 'フォームなし');
  fs1.put(find(fs1, c['管理ID'] + '#DM', 13), 7, '送信済み');
  fs1.put(find(fs1, c['管理ID'] + '#DM', 13), 8, new Date());
  fs1.put(find(fs1, e['管理ID'], 13), 7, '送信済み');
  ms.put(find(ms, b['管理ID'], 19), 10, '済み');
  ms.put(find(ms, b['管理ID'], 19), 11, new Date());
  E.run_();
  assert.strictEqual(byName('A社')['フォーム'], 'フォームなし');
  assert.strictEqual(byName('A社')['メール'], '配布済み');
  assert.strictEqual(byName('C社')['状況'], '完了');
  assert.strictEqual(byName('E社')['状況'], '完了');
  assert.strictEqual(byName('E社')['DM'], '不要（送付済み）');
  assert.strictEqual(byName('B社')['状況'], '完了');
  assert.strictEqual(byName('B社')['DM'], '不要（送付済み）');
  assert.ok([3, 4, 5].some((r) => ms.cell(r, 1) === 'A社'), 'A社がメールに配られる');
});

test('案件「メール案件」の行はメール専用の案件シートへ、メールだけで送る', () => {
  const im = hub.getSheetByName('取込');
  im.put(1, 2, 'メール案件');
  [['会社名', 'メールアドレス', 'URL', '問い合わせURL', '問い合わせの種類'], ['M社', 'm@m.example.jp', 'https://m.example.jp/', 'https://m.example.jp/contact/', 'フォーム']]
    .forEach((r, i) => r.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  assert.strictEqual(byName('M社')['状況'], '未対応');
  release('メール案件', 10);
  const m = byName('M社');
  ofza.put(ofzaRowOf(m['管理ID']), colIndex('BM'), 'ofza問題なし');
  ofza.put(ofzaRowOf(m['管理ID']), colIndex('AH'), new Date());
  E.run_();
  assert.strictEqual(byName('M社')['送る手段'], 'メール');
  assert.strictEqual(byName('M社')['フォーム'], '—');
  assert.strictEqual(ms2.cell(3, 1), 'M社');
});

test('一括停止中は配らない（回収は続ける）', () => {
  const cfgSh = hub.getSheetByName('設定');
  const keys = cfgSh.getRange(1, 1, cfgSh.getLastRow(), 1).getValues();
  cfgSh.put(keys.findIndex((r) => r[0] === '送付を止める（一括停止）') + 1, 2, 'はい');
  const res = E.run_();
  assert.ok(/送付を止めています/.test(res), res);
  cfgSh.put(keys.findIndex((r) => r[0] === '送付を止める（一括停止）') + 1, 2, 'いいえ');
});

test('OFZA の確認が古い行は、次の手段を配る前に確認し直す', () => {
  const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
  const a = byName('A社');
  const r = ofzaRowOf(a['管理ID']);
  // A社のメールはエラーで、次は DM はない → 予定が無いので完了。代わりに新しい行で試す
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  [['会社名', 'URL', 'メールアドレス', '問い合わせの種類'], ['K社', 'https://k.example.jp/', 'k@k.example.jp', '']].forEach((row, i) => row.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  release('全ジャンル', 1);
  const k = byName('K社');
  const kr = ofzaRowOf(k['管理ID']);
  ofza.put(kr, colIndex('BM'), 'ofza問題なし');
  ofza.put(kr, colIndex('AH'), new Date());
  E.run_();
  assert.strictEqual(byName('K社')['フォーム'], '配布済み');
  // フォームなし → メールの番。OFZA の確認を 10 日前にする
  fs1.put(find(fs1, k['管理ID'], 13), 7, 'フォームなし');
  ofza.put(kr, colIndex('AH'), new Date(Date.now() - 10 * 86400000));
  const mrow = hub.getSheetByName('マスター');
  const hdr = mrow.getRange(1, 1, 1, mrow.getLastColumn()).getValues()[0];
  const ri = master().findIndex((x) => x['会社名'] === 'K社') + 2;
  mrow.put(ri, hdr.indexOf('OFZA確認日時') + 1, new Date(Date.now() - 10 * 86400000));
  E.run_();
  assert.strictEqual(byName('K社')['メール'], '予定');
  assert.strictEqual(ofza.cell(kr, colIndex('BM')), '', 'BM を消して照合し直してもらう');
  // OFZA ツールがもう一度 OK を書いた
  ofza.put(kr, colIndex('BM'), 'ofza問題なし');
  ofza.put(kr, colIndex('AH'), new Date());
  E.run_();
  assert.strictEqual(byName('K社')['メール'], '配布済み');
  assert.ok(r > 0);
});

test('メールの行は OFZA に記載できるまで I「承認」を入れず、記載できたら入れる', () => {
  assert.strictEqual(ms2.cell(3, 9) || '', '', '記載前は承認なし');
  const id = ms2.cell(3, 19);
  const or = ofzaRowOf(id);
  ms2.put(3, 7, '件名'); ms2.put(3, 8, BODY); // 一括送信ツールが本文を作った
  E.run_();
  assert.strictEqual(byName('M社')['メール'], '送信待ち（本文あり）');
  assert.strictEqual(ofza.cell(or, colIndex('B')), '記載OK', '本文ができたら OFZA に記載してよい印');
  assert.strictEqual(ms2.cell(3, 9) || '', '', 'まだ記載していないので承認なし');
  assert.strictEqual(ms2.cell(2, 20), 'OFZA状況');
  assert.strictEqual(ms2.cell(3, 20), '記載前（本文済み）');
  ofza.put(or, colIndex('CA'), true); // OFZA照合ツールが記載した
  E.run_();
  assert.strictEqual(ms2.cell(3, 9), '承認', '記載できたので送る');
  assert.strictEqual(byName('M社')['メール'], '送付待ち');
  assert.strictEqual(ms2.cell(3, 20), '記載済み（送付許可）', '記載済み＝送付許可');
});

test('OFZA に記載できなかった行は送らずに要確認にする', () => {
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(o) } }).getContent());
  const token = hub.getSheetByName('設定').getRange(1, 1, hub.getSheetByName('設定').getLastRow(), 2).getValues().find((r) => r[0] === '合言葉（ツール連携）')[1];
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  [['会社名', 'URL', '問い合わせURL', '問い合わせの種類'], ['Q社', 'https://q.example.jp/', 'https://q.example.jp/contact/', 'フォーム']].forEach((row, i) => row.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  release('全ジャンル', 1);
  const id = byName('Q社')['管理ID'];
  const or = ofzaRowOf(id);
  ofza.put(or, colIndex('BM'), 'ofza問題なし'); ofza.put(or, colIndex('AH'), new Date());
  E.run_();
  let fr = 0; for (let r = 1; r <= fs1.getLastRow(); r++) if (fs1.cell(r, 13) === id) fr = r;
  fs1.put(fr, 4, '件名'); fs1.put(fr, 5, BODY); fs1.put(fr, 6, true);
  E.run_();
  assert.strictEqual(ofza.cell(or, colIndex('B')), '記載OK');
  // OFZA照合ツールが記載せずに終わった（判断できず保留など）
  const r = post({ token, action: 'recordDone' });
  assert.deepStrictEqual([r.ok, r.failed], [true, 1]);
  assert.strictEqual(byName('Q社')['状況'], '要確認');
  assert.strictEqual(byName('Q社')['フォーム'], '中止');
  assert.strictEqual(ofza.cell(or, colIndex('B')) || '', '', '印は外す');
  E.run_();
  assert.strictEqual(fs1.cell(fr, 7), '送信待ち', '送信の対象には戻さない');
});

test('空き時間に OFZA と本文作成まで済ませ、あとで準備済みを送付する', () => {
  const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  [['会社名', 'URL', '問い合わせURL', '問い合わせの種類', 'メールアドレス'],
    ['P1社', 'https://p1.example.jp/', 'https://p1.example.jp/contact/', 'フォーム', ''],
    ['P2社', 'https://p2.example.jp/', 'https://p2.example.jp/contact/', 'フォーム', ''],
    ['P3社', 'https://p3.example.jp/', '', 'メールのみ', 'p3@p3.example.jp']].forEach((row, i) => row.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  release('全ジャンル', 3, 'OFZA〜本文作成まで（送付は待つ）');
  ['P1社', 'P2社', 'P3社'].forEach((n) => { const r = ofzaRowOf(byName(n)['管理ID']); ofza.put(r, colIndex('BM'), 'ofza問題なし'); ofza.put(r, colIndex('AH'), new Date()); });
  E.run_();
  const p1 = byName('P1社'), p2 = byName('P2社'), p3 = byName('P3社');
  const r1 = find(fs1, p1['管理ID'], 13), r2 = find(fs1, p2['管理ID'], 13), r3 = find(ms, p3['管理ID'], 19);
  assert.strictEqual(fs1.cell(r1, 7), '送信待ち', 'フォームの行は G＝送信待ち（送信の対象にならない）');
  assert.strictEqual(ms.cell(r3, 9) || '', '', 'メールの行は承認なし');
  // フォーム送信ツールが P1 の本文を作った（F にチェック）、一括送信ツールが P3 の本文を作った
  fs1.put(r1, 4, '件名'); fs1.put(r1, 5, BODY); fs1.put(r1, 6, true);
  ms.put(r3, 7, '件名'); ms.put(r3, 8, BODY);
  E.run_();
  assert.strictEqual(byName('P1社')['フォーム'], '送信待ち（本文あり）');
  assert.strictEqual(byName('P2社')['フォーム'], '送信待ち');
  assert.strictEqual(byName('P3社')['メール'], '送信待ち（本文あり）');
  const t = dash.getRange(10, 1, 3, 18).getValues().find((r) => r[0] === '全ジャンル');
  assert.strictEqual(t[3], 2, 'OFZA問題なし・記載待ち 2件');
  assert.strictEqual(byName('P1社')['段階'], 'OFZA問題なし・記載待ち');
  // 準備済みを送付（10件指定でも、本文ができている2件だけ）
  const res = release('全ジャンル', 10, '準備済みを送付');
  assert.ok(/準備済みから 2件/.test(res) && /2件は OFZA に記載してから/.test(res), res);
  assert.strictEqual(fs1.cell(r1, 7), '送信待ち', 'OFZA に記載するまでは送らない');
  assert.strictEqual(byName('P1社')['流し方'], '送付まで');
  E.run_();
  const o1 = ofzaRowOf(p1['管理ID']), o3 = ofzaRowOf(p3['管理ID']), o2 = ofzaRowOf(p2['管理ID']);
  assert.strictEqual(ofza.cell(o1, colIndex('B')), '記載OK');
  assert.strictEqual(ofza.cell(o3, colIndex('B')), '記載OK');
  assert.strictEqual(ofza.cell(o2, colIndex('B')) || '', '', '本文がまだの行は記載しない');
  ofza.put(o1, colIndex('CA'), true); ofza.put(o3, colIndex('CA'), true);
  E.run_();
  assert.strictEqual(byName('P1社')['段階'] === '送付中' || byName('P1社')['段階'] === 'OFZA記録済み・送付前', true);
  assert.strictEqual(fs1.cell(r1, 7), '', 'G を空にして送信の対象に戻す');
  assert.strictEqual(fs1.cell(r2, 7), '送信待ち', '本文がまだの行はそのまま');
  assert.strictEqual(ms.cell(r3, 9), '承認');
  assert.strictEqual(byName('P1社')['流し方'], '送付まで');
  assert.strictEqual(byName('P1社')['フォーム'], '送付待ち');
});

test('既存の送付ブックにある会社は、OFZA に回す前に除外する（統合ブックのタブは見ない）', () => {
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  [['会社名', 'URL', '問い合わせURL', '問い合わせの種類'], ['既存社のコピー', 'https://www.kizon.example.jp/', 'https://kizon.example.jp/contact/', 'フォーム'], ['統合の行のコピー', 'https://togo.example.jp/', 'https://togo.example.jp/contact/', 'フォーム']].forEach((row, i) => row.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  release('全ジャンル', 2);
  E.run_();
  assert.strictEqual(byName('既存社のコピー')['状況'], '除外');
  assert.ok(/既存の送付シートに同じ会社：既存の送付ブック／酒井/.test(byName('既存社のコピー')['理由・メモ']), byName('既存社のコピー')['理由・メモ']);
  assert.strictEqual(byName('統合の行のコピー')['状況'], 'OFZA待ち');
  assert.ok(ofzaRowOf(byName('統合の行のコピー')['管理ID']) > 0);
  assert.ok(!ofzaRowOf(byName('既存社のコピー')['管理ID']));
});

test('記載と送付を別々の件数で指示する（記載のみ → 記載済みを送付）・新しい順', () => {
  const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '全ジャンル');
  [['会社名', 'URL', '問い合わせURL', '問い合わせの種類'], ['R1社', 'https://r1.example.jp/', 'https://r1.example.jp/contact/', 'フォーム'], ['R2社', 'https://r2.example.jp/', 'https://r2.example.jp/contact/', 'フォーム']].forEach((row, i) => row.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  // 新しい順で1件：あとから入った R2社 が先
  dash.put(9, 2, '新しい順');
  release('全ジャンル', 1, 'OFZA〜本文作成まで（送付は待つ）');
  assert.strictEqual(byName('R2社')['状況'], 'OFZA待ち');
  assert.strictEqual(byName('R1社')['状況'], '未対応');
  dash.put(9, 2, '古い順');
  release('全ジャンル', 1, 'OFZA〜本文作成まで（送付は待つ）');
  ['R1社', 'R2社'].forEach((n) => { const r = ofzaRowOf(byName(n)['管理ID']); ofza.put(r, colIndex('BM'), 'ofza問題なし'); ofza.put(r, colIndex('AH'), new Date()); });
  E.run_();
  const r1 = find(fs1, byName('R1社')['管理ID'], 13), r2 = find(fs1, byName('R2社')['管理ID'], 13);
  [r1, r2].forEach((r) => { fs1.put(r, 4, '件名'); fs1.put(r, 5, BODY); fs1.put(r, 6, true); });
  E.run_();
  // 記載のみ 1件
  const res = release('全ジャンル', 1, 'OFZAに記載のみ（送付は待つ）');
  assert.ok(/本文済みから 1件を OFZA に記載します/.test(res), res);
  const o1 = ofzaRowOf(byName('R1社')['管理ID']), o2 = ofzaRowOf(byName('R2社')['管理ID']);
  const marked = [o1, o2].filter((o) => ofza.cell(o, colIndex('B')) === '記載OK');
  assert.strictEqual(marked.length, 1, '1件だけ記載OK');
  ofza.put(marked[0], colIndex('CA'), true);
  E.run_();
  const recRow = marked[0] === o1 ? r1 : r2;
  assert.strictEqual(fs1.cell(recRow, 7), '送信待ち', '記載のみなので送らない');
  assert.strictEqual(fs1.cell(recRow, 17), '記載済み（送付許可）');
  // 記載済みを送付 5件 → 記載済みの1件だけ
  const res2 = release('全ジャンル', 5, '記載済みを送付');
  assert.ok(/記載済みから 1件を送付に回しました/.test(res2), res2);
  assert.strictEqual(fs1.cell(recRow, 7) || '', '', '送信の対象に戻る');
  assert.strictEqual(fs1.cell(recRow === r1 ? r2 : r1, 7), '送信待ち', '記載していない方はそのまま');
});

test('マスターに直接入れた行にも重複チェックをして管理ID を付ける', () => {
  const m = hub.getSheetByName('マスター');
  const hdr = m.getRange(1, 1, 1, m.getLastColumn()).getValues()[0];
  const r = m.getLastRow() + 1;
  m.put(r, hdr.indexOf('会社名') + 1, 'Z社'); m.put(r, hdr.indexOf('HP') + 1, 'https://z.example.jp/');
  m.put(r + 1, hdr.indexOf('会社名') + 1, 'A社のコピー'); m.put(r + 1, hdr.indexOf('電話番号') + 1, '03-1111-1111');
  E.run_();
  assert.strictEqual(byName('Z社')['状況'], '未対応');
  assert.strictEqual(byName('A社のコピー')['状況'], '重複');
});

test('リスト作成ツールからの直接送信（合言葉・重複・不足件数）', () => {
  const cfgSh = hub.getSheetByName('設定');
  const keys = cfgSh.getRange(1, 1, cfgSh.getLastRow(), 2).getValues();
  const token = keys.find((r) => r[0] === '合言葉（ツール連携）')[1];
  assert.ok(token && token.length >= 20);
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(o) } }).getContent());
  assert.strictEqual(post({ token: 'x', action: 'status' }).ok, false);
  const r = post({ token, action: 'import', anken: '全ジャンル', rows: [{ 'クリニック名・会社名': 'API社', 'URL': 'https://api.example.jp/', '電話番号': '03-9999-0000' }, { 'クリニック名・会社名': 'A社2', '電話番号': '03-1111-1111' }] });
  assert.deepStrictEqual([r.ok, r.added, r.skipped], [true, 1, 1]);
  const st = JSON.parse(E.doGet({ parameter: { token, action: 'status' } }).getContent());
  const z = st.ankens.find((a) => a.name === '全ジャンル');
  assert.strictEqual(z.target, null, 'ストック目標は空欄＝上限なし');
  assert.strictEqual(z.shortage, 0);
  assert.ok(z.stock >= 1);
  const ak = hub.getSheetByName('案件');
  const ah = ak.getRange(1, 1, 1, ak.getLastColumn()).getValues()[0];
  ak.put(2, ah.indexOf('ストック目標') + 1, 5000);
  const z2 = JSON.parse(E.doGet({ parameter: { token, action: 'status' } }).getContent()).ankens.find((a) => a.name === '全ジャンル');
  assert.strictEqual(z2.shortage, 5000 - z2.stock);
  ak.put(2, ah.indexOf('ストック目標') + 1, '');
  assert.strictEqual(post({ token, action: 'import', anken: 'ない案件', rows: [{ '会社名': 'X' }] }).ok, false);
});

test('リストのタブ：貼ったら取り込み、重複は同じ行に出す・リストを選んで流す', () => {
  const sh = E.ensureListTab_('美容').sheet;
  assert.strictEqual(sh.getName(), 'リスト：美容');
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const put = (r, o) => Object.keys(o).forEach((k) => sh.put(r, h.indexOf(k) + 1, o[k]));
  put(2, { '会社名': '美容1', 'URL': 'https://biyou1.example.jp/', '電話番号': '03-5555-0001', '案件': '全ジャンル' });
  put(3, { '会社名': '美容2', 'URL': 'https://biyou2.example.jp/', '案件': '全ジャンル' });
  put(4, { '会社名': 'A社の別名', '電話番号': '03-1111-1111', '案件': '全ジャンル' });
  E.run_();
  const sc = h.indexOf('統合ブック') + 1;
  assert.ok(/^H\d{6}$/.test(sh.cell(2, sc)), String(sh.cell(2, sc)));
  assert.ok(/^重複（電話/.test(sh.cell(4, sc)), String(sh.cell(4, sc)));
  assert.strictEqual(sh.cell(2, 1), '美容1', '貼った行はタブに残る');
  assert.strictEqual(byName('美容1')['リスト'], '美容');
  // もう一度回しても取り込み直さない
  const before = hub.getSheetByName('マスター').getLastRow();
  E.run_();
  assert.strictEqual(hub.getSheetByName('マスター').getLastRow(), before);
  // リストを選んで流す（美容のストックだけ）
  dash.put(8, 2, '美容');
  const res = release('すべて', 10);
  dash.put(8, 2, 'すべて');
  assert.ok(/リスト「美容」の未対応から 2件/.test(res), res);
  assert.strictEqual(byName('美容1')['状況'], 'OFZA待ち');
});

test('ツールからリストを足す・リストに一括で入れる（重複はそのタブに出る）', () => {
  const cfgSh = hub.getSheetByName('設定');
  const token = cfgSh.getRange(1, 1, cfgSh.getLastRow(), 2).getValues().find((r) => r[0] === '合言葉（ツール連携）')[1];
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(Object.assign({ token }, o)) } }).getContent());
  assert.strictEqual(post({ action: 'addList', name: '飲食' }).ok, true);
  assert.ok(hub.getSheetByName('リスト：飲食'));
  const r = post({ action: 'import', list: '飲食', anken: '全ジャンル', rows: [{ '店舗名': '飲食1', 'HP': 'https://inshoku1.example.jp/' }, { '店舗名': '美容1のコピー', '電話': '03-5555-0001' }] });
  assert.deepStrictEqual([r.ok, r.added, r.skipped], [true, 1, 1], JSON.stringify(r));
  const sh = hub.getSheetByName('リスト：飲食');
  const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  assert.strictEqual(sh.cell(2, h.indexOf('会社名') + 1), '飲食1', '別名の見出し（店舗名）は会社名の列へ');
  assert.ok(/^重複/.test(sh.cell(3, h.indexOf('統合ブック') + 1)));
  const st = post({ action: 'status' });
  const l = st.lists.find((x) => x.name === '飲食');
  assert.deepStrictEqual([l.rows, l.stock], [2, 1]);
  // 貼ったばかりで取込が終わっていない行があると、流さずに知らせる
  sh.put(4, h.indexOf('会社名') + 1, '飲食2'); sh.put(4, h.indexOf('HP') + 1, 'https://inshoku2.example.jp/');
  const rl = post({ action: 'release', list: '飲食', count: 5, mode: 'OFZA〜本文作成まで（送付は待つ）' });
  assert.deepStrictEqual([rl.ok, rl.pending], [false, 1], JSON.stringify(rl));
  assert.ok(/取込がまだ途中/.test(rl.error));
  E.run_();
  const rl2 = post({ action: 'release', list: '飲食', count: 5, mode: 'OFZA〜本文作成まで（送付は待つ）' });
  assert.deepStrictEqual([rl2.ok, rl2.released], [true, 2], JSON.stringify(rl2));
  assert.strictEqual(post({ action: 'addAnken', name: '新案件' }).ok, true);
  assert.ok(E.readAnken_()['新案件']);
  // 新規案件：送り先のタブを新しく作る／既存のタブに足す
  const a1 = post({ action: 'addAnken', name: '歯科', newTab: '歯科' });
  assert.ok(a1.ok, JSON.stringify(a1));
  assert.ok(fb.getSheetByName('歯科'), 'フォーム送信ブックにタブ');
  assert.ok(mb.getSheetByName('歯科'), '一括送信ブックにシート');
  assert.strictEqual(E.readAnken_()['歯科'].formTab, '歯科');
  const tabs = post({ action: 'tabs' });
  assert.ok(tabs.both.includes('歯科'), JSON.stringify(tabs));
  assert.strictEqual(post({ action: 'addAnken', name: '美容2', tab: '送信リスト' }).tab, '送信リスト');
});

test('見出しが違うツールのタブには何も書かない', () => {
  const bad = new FakeBook('BADBOOK_00000000000000000000000000'); E.__books[bad.id] = bad;
  const sh = bad.insertSheet('送信リスト'); sh.put(1, 1, '名前'); sh.put(1, 2, 'URL');
  const ctx = { cfg: Object.assign(E.readCfg_(), { 'フォーム送信ブックID': bad.id }), t0: Date.now(), fetches: 0 };
  assert.strictEqual(E.toolFor_(ctx, 'フォーム', ''), null);
  assert.strictEqual(sh.getLastRow(), 1);
});

test('祝日（振替休日・国民の休日を含む）', () => {
  const h26 = E.jpHolidays_(2026);
  ['1/1', '1/12', '2/11', '2/23', '3/20', '4/29', '5/3', '5/4', '5/5', '5/6', '7/20', '8/11', '9/21', '9/22', '9/23', '10/12', '11/3', '11/23'].forEach((k) => assert.ok(h26[k], '2026 ' + k));
  assert.strictEqual(h26['5/6'], '振替休日');
  assert.strictEqual(h26['9/22'], '国民の休日');
  assert.ok(!h26['11/24']);
  const h27 = E.jpHolidays_(2027);
  assert.strictEqual(h27['3/22'], '振替休日', '2027 春分 3/21 は日曜');
});

test('土日祝を除いて4営業日後', () => {
  const jst = (y, m, d, hh) => new Date(Date.UTC(y, m - 1, d, (hh || 10) - 9));
  const ymd = fmtJ;
  assert.strictEqual(ymd(E.addBusinessDays_(jst(2026, 12, 21), 4, {})), '2026/12/25', '月→金');
  assert.strictEqual(ymd(E.addBusinessDays_(jst(2026, 12, 24), 4, {})), '2026/12/30', '木→翌週水');
  assert.strictEqual(ymd(E.addBusinessDays_(jst(2026, 12, 24), 4, { '12/29': 1, '12/30': 1, '12/31': 1, '1/1': 1, '1/2': 1 })), '2027/01/05', '年末年始を休みに');
  assert.strictEqual(ymd(E.addBusinessDays_(jst(2026, 9, 17), 4, {})), '2026/09/28', 'シルバーウィークをまたぐ');
  assert.strictEqual(ymd(E.addBusinessDays_(jst(2026, 4, 30, 23), 2, {})), '2026/05/07', '夜23時でも東京の日付で数える');
});

test('メールを送った行に追撃の日を入れる（する／しない・案件ごと）', () => {
  const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
  const tp = mb.getSheetByName('雛形_投入') || mb.insertSheet('雛形_投入');
  tp.put(1, 1, '項目'); tp.put(2, 1, '追撃の件名（任意）'); tp.put(2, 2, '【再送】①様へのご案内'); tp.put(3, 1, '追撃本文の雛形（任意）'); tp.put(3, 2, '①\n②\n先日のご案内の件です。');
  const b = byName('B社');
  const rb = find(ms, b['管理ID'], 19);
  ms.put(rb, 8, 'B社\n山田様\nはじめまして。');
  ms.put(rb, 11, new Date(Date.UTC(2026, 11, 21, 1)));
  const r1 = mrow('B社'); mset(r1, '追撃', ''); mset(r1, '追撃予定日', '');
  E.run_();
  const B = byName('B社');
  assert.strictEqual(B['追撃'], '予定');
  assert.strictEqual(fmtJ(B['追撃予定日']), '2026/12/25');
  assert.strictEqual(ms.cell(rb, 14), '=IF(AND(Q' + rb + '<>"済み",TODAY()>=DATE(2026,12,25)),"未返信","")');
  assert.strictEqual(ms.cell(rb, 15), '【再送】B社様へのご案内');
  assert.strictEqual(ms.cell(rb, 16), 'B社\n山田様\n先日のご案内の件です。');
  mset(r1, '追撃予定日', new Date(Date.now() - 86400000)); // 追撃の日を過ぎたことにする
  const st = JSON.parse(E.doGet({ parameter: { token: tokenOf(), action: 'status' } }).getContent());
  assert.ok(st.ankens.find((a) => a.name === (B['案件'] || '（案件なし）')).followupDue >= 1, '追撃の日を過ぎた行を数える');
  ms.put(rb, 17, '済み');
  E.run_();
  assert.strictEqual(byName('B社')['追撃'], '済み');
  // しない
  cfgSet('メールの追撃', 'しない');
  mset(r1, '追撃', '');
  ms.put(rb, 17, '');
  E.run_();
  assert.strictEqual(byName('B社')['追撃'], 'しない');
  assert.strictEqual(ms.cell(rb, 14), '');
  cfgSet('メールの追撃', 'する');
});

test('初期設定で、フォーム送信・一括送信のブックに「統合ブック」タブを作る（ある行には触らない）', () => {
  const f2 = new FakeBook('FORM2_000000000000000000000000000'); E.__books[f2.id] = f2;
  const tpl = f2.insertSheet('送信リスト 雛形');
  ['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '', '問い合わせ先指定URL（任意・Instagram可）'].forEach((h, i) => tpl.put(1, i + 1, h));
  const m2 = new FakeBook('MAIL2_000000000000000000000000000'); E.__books[m2.id] = m2;
  const zen = m2.insertSheet('全ジャンル'); zen.put(1, 1, '説明'); ms.getRange(2, 1, 1, 18).getValues()[0].forEach((h, i) => zen.put(2, i + 1, h)); zen.put(3, 1, '既存の店');
  const cfg = Object.assign(E.readCfg_(), { 'フォーム送信ブックID': f2.id, 'メール送信ブックID': m2.id, 'フォーム送信タブ': '統合ブック', 'DM送信タブ': '統合ブック', 'メール送信シート': '統合ブック' });
  const out = E.ensureToolTabs_(cfg);
  assert.strictEqual(out.length, 2, out.join(' / '));
  const ft = f2.getSheetByName('統合ブック'), mt = m2.getSheetByName('統合ブック');
  assert.strictEqual(ft.cell(1, 1), '会社名'); assert.strictEqual(ft.cell(1, 13), '管理ID（統合ブック）'); assert.strictEqual(ft.cell(2, 6), false);
  assert.strictEqual(mt.cell(2, 1), '店舗名'); assert.strictEqual(mt.cell(2, 19), '管理ID（統合ブック）'); assert.ok(!mt.cell(3, 1), '既存の行は写さない');
  const ctx = { cfg, t0: Date.now(), fetches: 0 };
  assert.ok(E.toolFor_(ctx, 'フォーム', ''), 'フォームのタブとして使える');
  assert.ok(E.toolFor_(ctx, 'メール', ''), 'メールのシートとして使える');
  assert.strictEqual(E.ensureToolTabs_(cfg).length, 0, '2回目は作らない');
});

test('合言葉は初期設定で作られ、リポジトリには入っていない', () => {
  const tok = tokenOf();
  assert.ok(/^[0-9a-f]{20,}$/.test(tok));
  const fs = require('fs'), path = require('path');
  ['manager/background.js', 'manager/config.js', 'list-scraper/background.js', 'hub/Code.gs'].forEach((f) => assert.ok(!/[0-9a-f]{32}/.test(fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')), f + ' に合言葉らしい値があります'));
});


test('OFZA 照合ツールが飛ばした会社は、30分たったら要確認に回す（ほかの会社は待たずに進む）（v1.10）', () => {
  const r0 = E.importRecords_([{ '会社名': '飛ばし1社', 'HP': 'https://skip1.example.jp/', '電話番号': '03-9191-0001', 'メールアドレス': 'a@skip1.example.jp' },
    { '会社名': '飛ばし2社', 'HP': 'https://skip2.example.jp/', '電話番号': '03-9191-0002', 'メールアドレス': 'a@skip2.example.jp' }], '全ジャンル');
  assert.strictEqual(r0.added, 2);
  E.run_();
  const mt0 = E.masterTable_();
  mt0.rows.filter((r) => /^飛ばし/.test(r.get('会社名'))).forEach((r) => { r.set('状況', 'OFZA待ち'); r.set('流し方', '送付まで'); });
  mt0.flush();
  E.run_();
  const id1 = byName('飛ばし1社')['管理ID'], id2 = byName('飛ばし2社')['管理ID'];
  const r1 = ofzaRowOf(id1), r2 = ofzaRowOf(id2);
  assert.ok(r1 > 0 && r2 > r1, '2社とも OFZA確認タブへ（1社目が上）');
  // まだ30分たっていない：待つ
  ofza.put(r2, colIndex('BM'), '送付1月以内NG'); ofza.put(r2, colIndex('AH'), new Date()); ofza.put(r2, colIndex('AF'), '【OFZAツール】判定：送付1月以内NG');
  E.run_();
  assert.strictEqual(byName('飛ばし1社')['状況'], 'OFZA待ち');
  assert.strictEqual(byName('飛ばし2社')['状況'], '除外', '結果の出た会社は待たずに進む');
  // 1社目を渡したのが40分前で、その後に下の行の結果が出ている → ツールが飛ばした
  const mt = E.masterTable_();
  mt.rows.find((r) => r.get('管理ID') === id1).set('最終更新', new Date(Date.now() - 40 * 60000));
  mt.flush();
  const res = E.run_();
  assert.ok(/飛ばした 1件を要確認に/.test(res), res);
  assert.strictEqual(byName('飛ばし1社')['状況'], '要確認');
  assert.ok(/飛ばして/.test(byName('飛ばし1社')['理由・メモ']));
});

const find = (sh, id, col) => { for (let r = 1; r <= sh.getLastRow(); r++) if (sh.cell(r, col) === id) return r; return 0; };
test('AI の本文：空・短い・差し込みの残りは「本文あり」にしない（記載・送付に進まない）。直せば進む（v1.11）', () => {
  assert.strictEqual(E.bodyProblem_('件名', '', false), '本文が空');
  assert.ok(/短い/.test(E.bodyProblem_('件名', '短い本文です', false)));
  assert.ok(/差し込み/.test(E.bodyProblem_('件名', BODY + '{会社名}', false)) || /差し込み/.test(E.bodyProblem_('件名', BODY + '{{会社名}}', false)));
  assert.ok(/差し込み/.test(E.bodyProblem_('件名', '【会社名】' + BODY, false)));
  assert.strictEqual(E.bodyProblem_('', BODY, true), '件名が空');
  assert.strictEqual(E.bodyProblem_('ご案内', BODY, true), '');
  // 実際の流れ：本文作成まで流した Q 社の本文に差し込みが残っている → 記載待ちにならない
  E.importRecords_([{ '会社名': '本文確認社', 'HP': 'https://honbun-kakunin.example.jp/', '問い合わせURL': 'https://honbun-kakunin.example.jp/contact/', '問い合わせの種類': 'フォーム', '電話番号': '03-7272-9901' }], '全ジャンル');
  E.run_();
  const mt0 = E.masterTable_(); const q0 = mt0.rows.find((r) => r.get('会社名') === '本文確認社'); q0.set('状況', 'OFZA待ち'); q0.set('流し方', '準備まで'); mt0.flush();
  E.run_();
  const orow = ofzaRowOf(byName('本文確認社')['管理ID']); ofza.put(orow, colIndex('BM'), 'ofza問題なし'); ofza.put(orow, colIndex('AH'), new Date());
  E.run_();
  const fr = find(fs1, byName('本文確認社')['管理ID'], 13);
  assert.ok(fr > 0);
  fs1.put(fr, 4, 'ご案内'); fs1.put(fr, 5, '○○様\n' + BODY); fs1.put(fr, 6, true);
  E.run_();
  assert.strictEqual(byName('本文確認社')['フォーム'], '送信待ち', '差し込みが残っていれば本文ありにしない');
  assert.ok(/本文を確かめてください（差し込みが残っている/.test(byName('本文確認社')['理由・メモ']), byName('本文確認社')['理由・メモ']);
  fs1.put(fr, 5, '本文確認社 ご担当者様\n' + BODY);
  E.run_();
  assert.strictEqual(byName('本文確認社')['フォーム'], '送信待ち（本文あり）');
});
test('雛形：リスト → 案件 → 既定の順で選び、本文がまだの行の「雛形」列に名前を書く（本文ができた行は変えない）（v1.11）', () => {
  cfgSet('本文の作り方', 'AI（まとめて作る）'); cfgSet('既定の雛形', '');
  const tpl = hub.getSheetByName('雛形'), lt = hub.getSheetByName('リストの雛形');
  assert.ok(tpl && lt, '雛形タブ・リストの雛形タブがある');
  assert.strictEqual(tpl.cell(2, 1), 'これまでの雛形（酒井A）', 'これまでの雛形が最初から入っている');
  assert.ok(/Yahoo/.test(tpl.cell(2, 2)));
  tpl.put(2, 1, '歯科A'); tpl.put(2, 2, '【ご提案】{会社名}様'); tpl.put(2, 3, '{会社名} ご担当者様\n…');
  tpl.put(3, 1, '美容B'); tpl.put(3, 2, 'ご案内');
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: E.readCfg_()['合言葉（ツール連携）'] }, o)) } }).getContent());
  const t0 = post({ action: 'templates' });
  assert.deepStrictEqual(Array.from(t0.names), ['歯科A', '美容B']);
  assert.strictEqual(post({ action: 'setListTemplate', list: 'なし', template: '無い雛形' }).ok, false, '無い雛形は選べない');
  // R 社（リスト「歯科」）・S 社（リストなし）を本文作成まで流す
  E.importRecords_([{ '会社名': '雛形R社', 'HP': 'https://r.example.jp/', '問い合わせURL': 'https://r.example.jp/c/', '問い合わせの種類': 'フォーム', '電話番号': '03-7373-0001', 'リスト': '歯科' },
    { '会社名': '雛形S社', 'HP': 'https://s.example.jp/', '問い合わせURL': 'https://s.example.jp/c/', '問い合わせの種類': 'フォーム', '電話番号': '03-7373-0002' }], '全ジャンル');
  assert.strictEqual(post({ action: 'setListTemplate', list: 'リスト：歯科', template: '歯科A' }).ok, true);
  E.run_();
  const mt0 = E.masterTable_(); mt0.rows.filter((r) => /^雛形[RS]社$/.test(r.get('会社名'))).forEach((r) => { r.set('状況', 'OFZA待ち'); r.set('流し方', '準備まで'); }); mt0.flush();
  E.run_();
  ['雛形R社', '雛形S社'].forEach((n) => { const o = ofzaRowOf(byName(n)['管理ID']); ofza.put(o, colIndex('BM'), 'ofza問題なし'); ofza.put(o, colIndex('AH'), new Date()); });
  E.run_();
  const hs = []; for (let c = 1; c <= 30; c++) hs.push(fs1.cell(1, c));
  const tc = hs.indexOf('雛形') + 1;
  assert.ok(tc > 0, '「雛形」列ができる');
  const rr = find(fs1, byName('雛形R社')['管理ID'], 13), sr = find(fs1, byName('雛形S社')['管理ID'], 13);
  assert.strictEqual(fs1.cell(rr, tc), '歯科A', 'リストの雛形');
  assert.strictEqual(fs1.cell(sr, tc), '（雛形なし）', '選んでいなければ雛形なしと出す');
  // 既定の雛形を入れると、本文がまだの S 社にだけ入る。R 社の本文ができたあとでリストの雛形を変えても、R 社は変わらない
  const cfgSheet = hub.getSheetByName('設定');
  for (let r = 2; r <= cfgSheet.getLastRow(); r++) if (cfgSheet.cell(r, 1) === '既定の雛形') cfgSheet.put(r, 2, '美容B');
  fs1.put(rr, 4, 'ご提案'); fs1.put(rr, 5, '雛形R社 ご担当者様\n' + BODY); fs1.put(rr, 6, true);
  post({ action: 'setListTemplate', list: '歯科', template: '美容B' });
  E.run_();
  assert.strictEqual(fs1.cell(sr, tc), '美容B');
  assert.strictEqual(fs1.cell(rr, tc), '歯科A', '本文ができた行の雛形は変えない');
  assert.strictEqual(E.composeMode_({}, ''), 'AI（まとめて作る）', '本文の作り方の初期値は AI（まとめて作る）');
  cfgSet('本文の作り方', 'AI（ツールで作る）'); E.run_();
  const s2 = find(fs1, byName('雛形S社')['管理ID'], 13); assert.strictEqual(fs1.cell(s2, tc), '美容B', 'ツールで作る設定に戻しても書いた名前は残る（機能は残す）');
});
test('送付タブ：リストごとに分ける（はい）と、リスト名のタブを作って配る。前に配った会社はタブを変えない・手段の切り替え（v1.12）', () => {
  cfgSet('送付タブをリストごとに分ける', 'はい'); cfgSet('本文の作り方', 'AI（まとめて作る）');
  E.importRecords_([{ '会社名': 'タブ1社', 'HP': 'https://tab1.example.jp/', '問い合わせURL': 'https://tab1.example.jp/c/', '問い合わせの種類': 'フォーム', '電話番号': '03-7474-0001', 'メールアドレス': 'a@tab1.example.jp', 'リスト': 'クリニックA' },
    { '会社名': 'タブ2社', 'HP': 'https://tab2.example.jp/', '問い合わせURL': 'https://tab2.example.jp/c/', '問い合わせの種類': 'フォーム', '電話番号': '03-7474-0002', 'メールアドレス': 'b@tab2.example.jp', 'リスト': 'クリニックA' }], '全ジャンル');
  E.run_();
  const mt0 = E.masterTable_(); mt0.rows.filter((r) => /^タブ[12]社$/.test(r.get('会社名'))).forEach((r) => { r.set('状況', 'OFZA待ち'); r.set('流し方', '準備まで'); }); mt0.flush();
  E.run_();
  ['タブ1社', 'タブ2社'].forEach((n) => { const o = ofzaRowOf(byName(n)['管理ID']); ofza.put(o, colIndex('BM'), 'ofza問題なし'); ofza.put(o, colIndex('AH'), new Date()); });
  E.run_();
  const tab = fb.getSheetByName('クリニックA');
  assert.ok(tab, 'フォーム送信ブックにリスト名のタブができる');
  assert.ok(find(tab, byName('タブ1社')['管理ID'], 13) > 0, 'リストのタブに配る');
  assert.strictEqual(byName('タブ1社')['送付タブ'], 'クリニックA');
  // 本文は AI 待ち：営業オートは作らない。メールに切り替える（まず数えるだけ）
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: E.readCfg_()['合言葉（ツール連携）'] }, o)) } }).getContent());
  const pv = post({ action: 'setListPrefer', list: 'クリニックA', prefer: 'メール' });
  assert.strictEqual(pv.switched, 2, JSON.stringify(pv));
  assert.ok(['配布済み', '送信待ち'].includes(byName('タブ1社')['フォーム']), '数えるだけでは変えない');
  const ap = post({ action: 'setListPrefer', list: 'クリニックA', prefer: 'メール', apply: true });
  assert.strictEqual(ap.switched, 2);
  assert.ok(/^メール→/.test(byName('タブ1社')['送る手段']));
  const fr = find(tab, byName('タブ1社')['管理ID'], 13);
  assert.ok(/^中止/.test(tab.cell(fr, 7)), 'フォームの行は中止にして送らない：' + tab.cell(fr, 7));
  E.run_();
  assert.strictEqual(byName('タブ1社')['フォーム'], '予定', '中止にしたフォームの行は読まない（送れなかったときの次の手段として残る）');
  assert.ok(['配布済み', '送信待ち'].includes(byName('タブ1社')['メール']), 'メールに配る：' + byName('タブ1社')['メール']);
  const mtab = mb.getSheetByName('クリニックA');
  assert.ok(mtab, 'メールのブックにもリスト名のタブ');
  // 設定を「いいえ」に戻しても、配った会社のタブは変わらない
  cfgSet('送付タブをリストごとに分ける', 'いいえ'); E.run_();
  assert.strictEqual(byName('タブ1社')['送付タブ'], 'クリニックA');
});
test('流し方の名前（v1.12）：前の名前も同じ意味で受け付ける・確認だけは本文まで流す扱い', () => {
  assert.strictEqual(E.normMode_('OFZA〜送付まで（一括）'), E.MODES[0]);
  assert.strictEqual(E.normMode_('準備済みを送付'), '記載・送付のみ（本文済みの会社・実際に送ります）');
  assert.strictEqual(E.normMode_('OFZAに記載のみ（送付は待つ）'), '記載のみ（本文済みの会社・送付しない）');
  assert.strictEqual(E.normMode_('記載済みを送付'), '送付のみ');
  assert.strictEqual(E.normMode_('確認だけ（記載しない）'), '確認だけ（記載しない）');
  assert.strictEqual(E.normMode_('でたらめ'), '');
});
test('一次確認（v1.13）：全件ナビで確かめた「対応できる」だけ流す・1か月待ちは戻り日で確かめ直し・送付から1か月で次の回', () => {
  const post = (o) => JSON.parse(E.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: E.readCfg_()['合言葉（ツール連携）'] }, o)) } }).getContent());
  cfgSet('一次確認（全件ナビ）を使う', 'はい');
  const ak = hub.getSheetByName('案件');
  const ah = ak.getRange(1, 1, 1, ak.getLastColumn()).getValues()[0];
  const ar = ak.getLastRow() + 1;
  ak.put(ar, ah.indexOf('案件名') + 1, '一次案件'); if (ah.indexOf('使う手段') >= 0) ak.put(ar, ah.indexOf('使う手段') + 1, ak.cell(2, ah.indexOf('使う手段') + 1));
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '一次案件');
  [['クリニック名・会社名', '電話番号', 'URL'], ['一次OK社', '06-7788-9901', 'https://ichiji-zz1.jp/'], ['一次送付社', '06-7788-9902', 'https://ichiji-zz2.jp/'], ['一次成約社', '06-7788-9903', 'https://ichiji-zz3.jp/'], ['一次保留社', '06-7788-9904', 'https://ichiji-zz4.jp/']]
    .forEach((r, i) => r.forEach((v, j) => im.put(i + 2, j + 1, v)));
  const ir = E.run_();
  ['一次OK社', '一次送付社', '一次成約社', '一次保留社'].forEach((n) => assert.strictEqual((byName(n) || {})['状況'], '未対応', n + '：' + ir));
  let res = release('一次案件', 4);
  assert.ok(/0件/.test(res) && /対応できる/.test(res), '一次確認の前は流さない：' + res);
  // OFZA照合ツールが行を取る（同じ行は30分ほかに渡さない）
  const t1 = post({ action: 'firstTodo', limit: 10, anken: '一次案件', worker: 'PC1' });
  assert.strictEqual(t1.items.length, 4, JSON.stringify(t1));
  assert.strictEqual(byName('一次OK社')['一次確認'], '確認中');
  const t2 = post({ action: 'firstTodo', limit: 10, anken: '一次案件', worker: 'PC2' });
  assert.strictEqual(t2.items.length, 0, '2台目には同じ会社を渡さない');
  const id = (n) => byName(n)['管理ID'];
  const fr = post({ action: 'firstResult', results: [
    { id: id('一次OK社'), bm: 'ofza問題なし', reason: 'OFZA に登録あり・記録なし', ofzaId: '17243' },
    { id: id('一次送付社'), bm: '送付1月以内NG', reason: '1か月以内に送付の記録：備考【MV】「2026/11/30 フォーム送付」' },
    { id: id('一次成約社'), bm: '成約済みNG', reason: '契約あり' },
    { id: id('一次保留社'), hold: { reason: '検索を終えられませんでした' } },
    { id: 'H999999', bm: 'ofza問題なし' } ] });
  assert.deepStrictEqual([fr.done, fr.hold, fr.skipped], [3, 1, 1], JSON.stringify(fr));
  assert.strictEqual(byName('一次OK社')['一次確認'], '対応できる');
  assert.strictEqual(byName('一次送付社')['一次確認'], '1か月待ち');
  assert.ok(/^2026\/12\/30$/.test(String(byName('一次送付社')['戻り日'])), '戻り日＝記録の日付＋1か月：' + byName('一次送付社')['戻り日']);
  assert.strictEqual(byName('一次成約社')['一次確認'], '対応できない');
  assert.strictEqual(byName('一次保留社')['一次確認'], '', '保留は次の回にやり直す');
  assert.strictEqual(byName('一次OK社')['状況'], '未対応', 'ラベルを付けても状況は変えない');
  const st = post({ action: 'status' });
  assert.ok(st.first && st.firstCounts.ok >= 1 && st.firstCounts.wait >= 1, JSON.stringify(st.firstCounts));
  assert.strictEqual(st.autoPipe, false, '通しの自動は初期値で止めてある');
  const cs = st.cases.find((x) => x.anken === '一次案件');
  assert.deepStrictEqual([cs.total, cs.ok, cs.wait, cs.ng, cs.unchecked], [4, 1, 1, 1, 1], JSON.stringify(cs));
  // 流すのは「対応できる」だけ
  res = release('一次案件', 4);
  assert.ok(/1件/.test(res), res);
  assert.strictEqual(byName('一次OK社')['状況'], 'OFZA待ち');
  assert.strictEqual(byName('一次送付社')['状況'], '未対応');
  assert.ok(hub.getSheetByName('案件管理'), '案件管理タブができる');
  assert.ok(hub.getSheetByName('案件管理').getRange(1, 1, 1, 6).getValues()[0].includes('対応できる（確認済み・有効な営業対象）'));
  // 1か月待ちの戻り日を過ぎたら、確かめ直しへ
  mset(mrow('一次送付社'), '戻り日', '2020/01/01'); E.run_();
  assert.strictEqual(byName('一次送付社')['一次確認'], '', '戻り日を過ぎたらラベルを外して確かめ直す');
  // 送付済みの会社：送付日から1か月で「次の回」の日が付き、その日が来たら新しい行で未対応に戻す（送付は自動で始めない）
  const or = mrow('一次成約社');
  mset(or, '状況', '完了'); mset(or, 'フォーム', '送信済み'); mset(or, 'フォーム日時', '2026/10/05 10:00');
  E.run_();
  assert.strictEqual(String(byName('一次成約社')['次の回']), '2026/11/05', '送付日＋1か月：' + byName('一次成約社')['次の回']);
  mset(or, '次の回', '2020/01/01'); const before = master().length; E.run_();
  assert.strictEqual(master().length, before + 1, '次の回の行が増える');
  assert.ok(/^→ H\d{6}$/.test(byName('一次成約社')['次の回']), byName('一次成約社')['次の回']);
  const nw = master().filter((r) => r['会社名'] === '一次成約社').find((r) => r['状況'] === '未対応');
  assert.ok(nw && nw['一次確認'] === '' && /次の回/.test(nw['理由・メモ']), '新しい行は未対応・一次確認まだ');
  const nRows = master().length; E.run_();
  assert.strictEqual(master().length, nRows, '次の回は1回だけ作る');
  // 営業対象タブ（v1.14）：対応できる会社と、流してまだ送っていない会社。送った会社は外れる
  const tg = hub.getSheetByName('営業対象：取込');
  assert.ok(tg, '営業対象タブができる');
  const tnames = tg.getRange(1, 1, tg.getLastRow(), 3).getValues().map((r) => r[2]);
  assert.ok(tnames.includes('一次OK社'), '流し中（まだ送っていない）は入る：' + tnames.join(','));
  assert.ok(!tnames.includes('一次送付社') && tnames.filter((n) => n === '一次成約社').length === 0, '確かめ直し中・送った会社は入らない');
  // 計上（v1.15）：OFZA に記載できた会社を1社1行（2回目の実行でも増えない）
  mset(mrow('一次成約社'), 'OFZA記載完了', true); E.run_(); E.run_();
  const lg = hub.getSheetByName('計上');
  const ids = lg.getRange(2, 4, lg.getLastRow() - 1, 1).getValues().map((r) => r[0]);
  assert.strictEqual(ids.filter((x) => x === master().find((r) => r['会社名'] === '一次成約社' && r['状況'] === '完了')['管理ID']).length, 1, '1社1行');
  cfgSet('一次確認（全件ナビ）を使う', 'いいえ');
});
test('既存の送付シートの送信日時（v1.13）：1か月以内なら1か月待ち・前なら送ってよい・日時なしは対応できない', () => {
  cfgSet('一次確認（全件ナビ）を使う', 'はい');
  const old = E.__books['OLDBOOK_000000000000000000000000000'];
  const os = old.insertSheet('一括送信');
  ['会社名', 'HP', '電話番号', '送信日時'].forEach((h, i) => os.put(1, i + 1, h));
  const near = new Date(Date.now() - 5 * 86400000), far = new Date(Date.now() - 70 * 86400000);
  const ymd = (d) => d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0') + ' 10:00';
  [['既存近い社', 'https://kizon-near.jp/', '06-5555-0001', ymd(near)], ['既存古い社', 'https://kizon-far.jp/', '06-5555-0002', ymd(far)], ['既存日なし社', 'https://kizon-nodate.jp/', '06-5555-0003', '']]
    .forEach((r, i) => r.forEach((v, j) => os.put(i + 2, j + 1, v)));
  E.PropertiesService.getScriptProperties().deleteProperty('existIndex');
  const im = hub.getSheetByName('取込');
  im.put(1, 2, '一次案件');
  [['クリニック名・会社名', '電話番号', 'URL'], ['既存近い社', '06-5555-0001', 'https://kizon-near.jp/'], ['既存古い社', '06-5555-0002', 'https://kizon-far.jp/'], ['既存日なし社', '06-5555-0003', 'https://kizon-nodate.jp/']]
    .forEach((r, i) => r.forEach((v, j) => im.put(i + 2, j + 1, v)));
  E.run_();
  ['既存近い社', '既存古い社', '既存日なし社'].forEach((n) => mset(mrow(n), '一次確認', '対応できる'));
  E.run_(); E.run_();
  assert.strictEqual(byName('既存近い社')['一次確認'], '1か月待ち', byName('既存近い社')['一次確認メモ']);
  assert.ok(byName('既存近い社')['戻り日'], '戻り日が付く');
  assert.strictEqual(byName('既存古い社')['一次確認'], '対応できる', '1か月より前の送付なら送ってよい');
  assert.ok(/か月以上前/.test(byName('既存古い社')['一次確認メモ']));
  assert.strictEqual(byName('既存日なし社')['一次確認'], '対応できない', '日時が読めないものは推測で埋めない');
  cfgSet('一次確認（全件ナビ）を使う', 'いいえ');
});
console.log(`\n${pass} 件 OK / ${fail} 件 NG`);
process.exit(fail ? 1 : 0);
