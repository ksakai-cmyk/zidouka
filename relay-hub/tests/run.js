// 送付ハブのテスト：node relay-hub/tests/run.js（本物のシートにはつながない）
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { makeGlobals, FakeBook, FakeSheet } = require('../../hub/tests/fake-gas.js');
FakeSheet.prototype.getParent = function () { return this.book; };
const FID = '1KJFTzmvtEW48DNmOrPW__nkd33eybEFEtqRbEMS4NIE', MID = '13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE';
const T0 = Date.parse('2026-12-22T03:00:00Z');
function world() {
  const g = makeGlobals({}); let now = T0;
  class D extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  Object.assign(g, { Date: D, Object, JSON, Math, String, Number, RegExp, Array });
  g.SpreadsheetApp.flush = () => {};
  const c = vm.createContext(g);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../Code.gs'), 'utf8'), c);
  const f = new FakeBook(FID, 'フォーム'), m = new FakeBook(MID, 'メール'); g.__books[FID] = f; g.__books[MID] = m;
  const fs1 = f.insertSheet('酒井');
  // 本物と同じ形（A1 が空・J1 が #REF!・N〜P に集計）
  fs1.getRange(1, 1, 1, 16).setValues([['', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '#REF!', '③ジャンル指定（任意）', '問い合わせ先指定URL（任意・Instagram可）', '', '送付率', 'フォームなし', '本日']]);
  const ms = m.insertSheet('酒井M　クリニック');
  ms.getRange(1, 1).setValue('説明');
  ms.getRange(2, 1, 1, 19).setValues([['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ', '下書き作成']]);
  g.setup();
  g.navParts_ = () => { if (w.nav === null) throw new Error('x'); return { parts: [], updated: w.nav === undefined ? g.Utilities.formatDate(new D(), 'Asia/Tokyo', 'yyyy-MM-dd') + ' 00:10' : w.nav }; };
  const w = { g, f, m, fs1, ms, hub: g.__books.HUB, at: (s) => { now = Date.parse(s); }, D };
  w.cfg = (k, v) => { const s = w.hub.getSheetByName('設定'); for (let r = 2; r <= s.getLastRow(); r++) if (s.cell(r, 1) === k) s.put(r, 2, v); };
  w.list = (name, rows) => { const s = g.ensureList_(name); rows.forEach((r) => s.appendRow(r)); return s; };
  w.rows = () => { const s = w.hub.getSheetByName('マスター'), h = s.data[0]; return s.data.slice(1).filter((r) => r[0]).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] == null ? '' : r[i]]))); };
  w.row = (n) => w.rows().find((r) => r['会社名'] === n);
  w.edit = (n, k, v) => { const s = w.hub.getSheetByName('マスター'), h = s.data[0], i = s.data.findIndex((r) => r[3] === n); s.put(i + 1, h.indexOf(k) + 1, v); const rg = s.getRange(i + 1, h.indexOf(k) + 1); g.onEdit({ range: { getSheet: () => s, getRow: () => i + 1, getNumRows: () => 1, getColumn: () => rg.c, getNumColumns: () => 1 } }); };
  w.token = () => { const s = w.hub.getSheetByName('設定'); for (let r = 2; r <= s.getLastRow(); r++) if (String(s.cell(r, 1)).startsWith('合言葉')) return s.cell(r, 2); };
  w.api = (p) => JSON.parse(g.doPost({ postData: { contents: JSON.stringify({ token: w.token(), ...p }) } }).getContent());
  w.check = (judge = () => ({ bm: 'ofza問題なし', reason: 'なし' })) => { for (;;) { const t = w.api({ action: 'firstTodo', limit: 100, worker: 't' }); if (!t.items.length) return t; w.api({ action: 'firstResult', nav: g.navParts_().updated + '／9', results: t.items.map((x) => ({ id: x.id, ...judge(x) })) }); } };
  w.run = () => { const r = g.runHub(); assert(!/^エラー/.test(r), r); return r; };
  return w;
}
const R = (n, i, o = {}) => [n, `03-1000-${String(i).padStart(4, '0')}`, o.hp === undefined ? `https://c${i}.example.jp/` : o.hp, o.mail || '', o.form || '', '', o.want || '', '', ''];
let ok = 0, ng = 0;
const test = (n, f) => { try { f(); ok++; console.log('✓ ' + n); } catch (e) { ng++; console.log('✗ ' + n + '\n  ' + e.stack.split('\n').slice(0, 4).join('\n  ')); } };

test('追加シート → マスター → 営業対象：確認できた会社だけ・初期値では送付シートに書かない', () => {
  const w = world(); w.list('A', [R('甲', 1), R('乙', 2, { mail: 'a@b.jp', hp: '' }), R('甲の重複', 1)]);
  const before = JSON.stringify([w.fs1.data, w.ms.data]);
  w.run(); assert.deepEqual(w.rows().map((r) => r['状況']), ['未確認', '未確認']);
  w.check((x) => x.company === '甲' ? { bm: 'ofza問題なし', reason: '' } : { bm: '成約済みNG', reason: 'x' }); w.run();
  assert.equal(w.row('甲')['状況'], '営業対象'); assert.equal(w.row('乙')['状況'], '対応できない');
  assert(/FILTER/.test(w.hub.getSheetByName('営業対象：A').cell(2, 1))); assert(w.hub.getSheetByName('集計').getLastRow() >= 3);
  assert.equal(JSON.stringify([w.fs1.data, w.ms.data]), before);
});
test('割り振り：指定が優先、なければ窓口。書くのは基本情報と管理IDだけで、M列・本文・承認には書かない', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.fs1.getRange(2, 1, 1, 8).setValues([['既存', 'https://old.example.com/', '', '件', '本', true, '送信済み', '2026/12/14 12:39']]);
  w.ms.getRange(3, 1, 1, 4).setValues([['既存M', '011-111-1111', 'https://oldm.example.com/', 'x@oldm.jp']]);
  const old = JSON.stringify([w.fs1.data[1], w.ms.data[2]]);
  w.list('A', [R('フ', 1, { form: 'https://c1.example.jp/contact', mail: 'a@c1.jp' }), R('メ', 2, { mail: 'a@c2.jp' }), R('希望', 3, { form: 'https://c3.example.jp/f', mail: 'a@c3.jp', want: 'メール' }), R('HPだけ', 4)]);
  w.run(); w.check(); w.run();
  assert.deepEqual(w.rows().map((r) => r['割り振り先']), ['フォーム', 'メール', 'メール', 'フォーム']);
  assert.equal(JSON.stringify([w.fs1.data[1], w.ms.data[2].slice(0, 4).concat(w.ms.data[2].slice(4))]), old);
  const f = w.fs1.data[2]; assert.equal(f[0], 'フ'); assert.equal(f[11], 'https://c1.example.jp/contact'); assert.equal(f[17], 'N000001-1');
  [3, 4, 5, 6, 7, 8, 12, 16].forEach((c) => assert(!f[c], 'フォーム ' + c));
  const m = w.ms.data[3]; assert.equal(m[3], 'a@c2.jp'); assert.equal(m[19], 'N000002-1'); [5, 6, 7, 8, 9, 10, 18].forEach((c) => assert(!m[c], 'メール ' + c));
  const n = w.fs1.getLastRow(); w.run(); w.run(); assert.equal(w.fs1.getLastRow(), n); // 2回足さない
});
test('上限：送付待ちが上限になるまで。送った分だけ次が入る', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい'); w.cfg('送付待ちの上限（フォーム）', 2);
  w.list('A', [1, 2, 3, 4].map((i) => R('社' + i, i))); w.run(); w.check(); w.run();
  assert.equal(w.rows().filter((r) => r['状況'] === '送付待ち').length, 2);
  w.fs1.put(2, 7, '送信済み'); w.fs1.put(2, 8, '2026/12/22 13:00'); w.run();
  assert.equal(w.row('社1')['済'], '済 2026/12/22'); assert.equal(w.rows().filter((r) => r['状況'] === '送付待ち').length, 2);
});
test('済＋2か月で確かめ直し → 前と違う手段で割り振り。履歴が残る', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.list('A', [R('甲', 1, { form: 'https://c1.example.jp/f', mail: 'a@c1.jp' })]); w.run(); w.check(); w.run();
  w.fs1.put(2, 7, '送信済み'); w.fs1.put(2, 8, '2026/12/23 10:00'); w.run();
  assert.equal(w.row('甲')['状況'], '済'); assert.equal(w.row('甲')['戻り日'], '2027/02/23');
  w.at('2027-02-22T03:00:00Z'); w.run(); assert.equal(w.row('甲')['状況'], '済');
  w.at('2027-02-23T03:00:00Z'); w.run(); assert.equal(w.row('甲')['状況'], '未確認');
  w.check(); w.run(); assert.equal(w.row('甲')['割り振り先'], 'メール'); assert.equal(w.ms.data[2][19], 'N000001-2');
  assert(/フォーム：送信済み/.test(w.row('甲')['送付履歴'])); assert.equal(w.row('甲')['済'], '済 2026/12/23');
});
test('切り替え日より前の送付は1か月、後は2か月（OFZAの備考も送付シートも）', () => {
  const w = world();
  w.fs1.getRange(2, 1, 1, 8).setValues([['前', 'https://c1.example.jp/', '', '', '', true, '送信済み', '2026/12/14 12:39']]);
  w.list('A', [R('前', 1), R('後', 2), R('前備考', 3)]); w.run();
  w.check((x) => x.company === '後' ? { bm: '送付1月以内NG', reason: '備考「2026/12/22 リスト送付済み」' } : x.company === '前備考' ? { bm: '送付1月以内NG', reason: '「2026/12/04 送付」' } : { bm: 'ofza問題なし', reason: '' }); w.run();
  assert.deepEqual(w.rows().map((r) => [r['状況'], r['済'], r['戻り日']]), [['済', '済 2026/12/14', '2027/01/14'], ['済', '済 2026/12/22', '2027/02/22'], ['済', '済 2026/12/04', '2027/01/04']]);
});
test('未送付で載っている会社（電話・メール・HPのどれか一致）には割り振らない', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.m.insertSheet('長谷川').getRange(2, 1, 1, 11).setValues([w.ms.data[1].slice(0, 11)]);
  w.m.getSheetByName('長谷川').getRange(3, 1, 1, 4).setValues([['別名', '', '', 'A@c1.jp']]);
  w.fs1.getRange(2, 1, 1, 3).setValues([['x', '', 310000002]]);   // 数値になって先頭の0が落ちた電話（0310000002）
  w.list('A', [R('甲', 1, { mail: 'a@c1.jp' }), R('乙', 2)]); w.run(); w.check(); w.run();
  assert.deepEqual(w.rows().map((r) => [r['状況'], r['割り振り先']]), [['送付シートにあり・未送付', ''], ['送付シートにあり・未送付', '']]);
});
test('届かなかったら、ほかの手段へすぐ回す。営業禁止は止める', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.list('A', [R('甲', 1, { mail: 'a@c1.jp', form: 'https://c1.example.jp/f' }), R('乙', 2)]); w.run(); w.check(); w.run();
  w.fs1.put(2, 7, 'フォームなし'); w.fs1.put(3, 7, '営業禁止'); w.run();
  assert.equal(w.row('甲')['割り振り先'], 'メール'); assert.equal(w.row('乙')['状況'], '対応できない'); w.run(); assert.equal(w.ms.getLastRow(), 3);
});
test('商談・返信・断りが入った会社は、期間がたっても戻さない', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.list('A', [R('甲', 1), R('乙', 2)]); w.run(); w.check(); w.run();
  [2, 3].forEach((r) => { w.fs1.put(r, 7, '送信済み'); w.fs1.put(r, 8, '2026/12/22 13:00'); }); w.run();
  w.edit('甲', '反応', '断り'); assert.equal(w.row('甲')['状況'], '断り');
  w.at('2027-06-01T03:00:00Z'); w.run(); assert.equal(w.row('甲')['状況'], '断り'); assert.notEqual(w.row('乙')['状況'], '済');
});
test('マスターを直すと状況が変わる', () => {
  const w = world(); w.list('A', [R('甲', 1)]); w.run(); w.check(() => ({ bm: '判定不可NG', reason: '' })); w.run();
  assert.equal(w.row('甲')['状況'], '判定不可'); w.edit('甲', '一次確認', '対応できる'); assert.equal(w.row('甲')['状況'], '営業対象'); w.edit('甲', '手動指定', '除外'); assert.equal(w.row('甲')['状況'], '除外');
});
test('送付シートが読めない・見出しが違う回は割り振らない', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい'); w.list('A', [R('甲', 1)]); w.run(); w.check();
  w.ms.put(2, 11, '別'); assert(/止めました/.test(w.run())); assert.equal(w.fs1.getLastRow(), 1); w.ms.put(2, 11, '送信日時'); w.run(); assert.equal(w.fs1.getLastRow(), 2);
});
test('足した直後に止まっても二重に足さない・行が消えたら要確認', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい'); w.list('A', [R('甲', 1)]); w.run(); w.check(); w.run();
  ['割り振り先', '割り振り日時'].forEach((k) => w.edit('甲', k, '')); w.run(); assert.equal(w.row('甲')['状況'], '送付待ち'); assert.equal(w.fs1.getLastRow(), 2);
  w.fs1.deleteRows(2, 1); w.run(); assert.equal(w.row('甲')['状況'], '要確認'); assert.equal(w.fs1.getLastRow(), 1);
});
test('全件ナビが古い・読めないと割り振りを止め、集計に出す。更新後は最新のナビで確かめ直してから割り振る', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい'); w.list('A', [R('甲', 1), R('乙', 2), R('手', 3)]); w.run();
  w.nav = '2026-12-20 09:00'; w.check((x) => ({ bm: x.company === '手' ? '判定不可NG' : 'ofza問題なし', reason: '' })); w.edit('手', '一次確認', '対応できる');
  assert(/全件ナビが古い/.test(w.run())); assert.equal(w.fs1.getLastRow(), 1);
  assert(w.hub.getSheetByName('集計').data.some((r) => /割り振り停止中/.test(String(r && r[2]))));
  w.nav = null; assert(/読めません/.test(w.run())); w.nav = ''; assert(/日時を読めません/.test(w.run())); assert.equal(w.fs1.getLastRow(), 1);
  w.nav = '2026-12-22 09:43'; w.run(); assert.deepEqual(w.rows().map((r) => r['状況']), ['未確認', '未確認', '送付待ち']);
  w.check((x) => x.company === '乙' ? { bm: '送付1月以内NG', reason: '2026/12/22 送付' } : { bm: 'ofza問題なし', reason: '' }); w.run();
  assert.deepEqual(w.rows().map((r) => r['状況']), ['送付待ち', '済', '送付待ち']);
});
test('送付記録：実際に送ったものだけ1回1行。回が変わっても残り、結果の変更は同じ行を直す', () => {
  const w = world(); w.cfg('割り振りを送付シートに書き込む', 'はい');
  w.list('A', [R('甲', 1, { form: 'https://c1.example.jp/f', mail: 'a@c1.jp' }), R('記載だけ', 2)]); w.run();
  w.check((x) => x.company === '甲' ? { bm: 'ofza問題なし', reason: '' } : { bm: '送付1月以内NG', reason: '2026/12/22 リスト送付済み' }); w.run();
  w.fs1.put(2, 7, '要確認'); w.fs1.put(2, 8, '2026/12/23 10:00'); w.run(); w.run(); w.fs1.put(2, 7, '送信済み'); w.run();
  const rec = () => w.hub.getSheetByName('送付記録').data.slice(1).filter((r) => r && r[0]).map((r) => [r[2], r[3], r[5], r[8]]);
  assert.deepEqual(rec(), [['フォーム', '送信済み', '甲', 'ハブ']]);
  w.at('2027-02-23T03:00:00Z'); w.run(); w.check(); w.run(); w.ms.put(3, 10, '済み'); w.ms.put(3, 11, '2027/02/23 13:00'); w.run();
  assert.deepEqual(rec()[1], ['メール', '送信済み', '甲', 'ハブ']); assert.equal(rec().filter((x) => x[2] === '甲').length, 2);
});
test('3万社のリスト：取込・確認の受け渡し・割り振り', () => {
  const w = world(); w.list('大', Array.from({ length: 30000 }, (_, i) => { const r = R('社' + i, 1, { hp: `https://b${i}.example.jp/` }); r[1] = '0' + (900000000 + i); return r; }));
  for (let i = 0; i < 6; i++) w.run(); assert.equal(w.rows().length, 30000);
  const t = Date.now(), x = w.api({ action: 'firstTodo', limit: 15 }); assert.equal(x.items.length, 15); assert.equal(x.left, 29985); console.log('  受け渡し1回 ' + (Date.now() - t) + 'ms（手元の計算だけ）');
});
console.log(`${ok} 件成功・${ng} 件失敗`); process.exit(ng ? 1 : 0);
