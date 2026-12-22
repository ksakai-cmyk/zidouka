// 統合専用ブック用のシート連携（mail-tool/apps-script/Code.gs）のテスト：node mail-tool/tests/api.js
// 拡張機能（control.js）が呼ぶ action に、想定どおり答えるかを確かめる。本物のシート・Gmail には触れない
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { makeGlobals, FakeSheet, FakeBook } = require('../../hub/tests/fake-gas');
const CODE = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
let pass = 0, fail = 0;
function test(name, fn) { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  NG  ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 3).join('\n      ')); } }

// 足りないまね
let sid = 1;
FakeSheet.prototype.getSheetId = function () { return this._id || (this._id = sid++); };
FakeSheet.prototype.getDataRange = function () { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); };
FakeSheet.prototype.copyTo = function (book) { const s = book.insertSheet('コピー ' + this.name); s.data = JSON.parse(JSON.stringify(this.data)); return s; };
FakeSheet.prototype.setName = function (n) { this.name = n; return this; };
FakeBook.prototype.deleteSheet = function (s) { this.sheets = this.sheets.filter((x) => x !== s); };
const ins = FakeBook.prototype.insertSheet;
FakeBook.prototype.insertSheet = function (n) { return ins.call(this, n); };

const g = makeGlobals();
g.Session = { getEffectiveUser: () => ({ getEmail: () => 'sender@example.invalid' }) };
g.SpreadsheetApp.flush = () => {};
// 元のブック（雛形・担当を写す元）
const orig = new FakeBook('13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE', '元');
g.__books[orig.id] = orig;
const tpl = orig.insertSheet('雛形_投入');
[['項目', '入力欄'], ['対象シート名', '全ジャンル'], ['件名の雛形', '【③】①様へ'], ['本文の雛形', '②\n①のご案内'], ['追撃の件名（任意）', 'Re'], ['追撃本文の雛形（任意）', '①\n再送']].forEach((r, i) => r.forEach((v, j) => tpl.put(i + 1, j + 1, v)));
const ost = orig.insertSheet('担当');
[['担当名', '送信者メールアドレス'], ['担当A', 'a@example.invalid']].forEach((r, i) => r.forEach((v, j) => ost.put(i + 1, j + 1, v)));

vm.createContext(g); vm.runInContext(CODE, g);
const book = g.SpreadsheetApp.getActiveSpreadsheet();
let TOKEN;
const call = (action, p) => JSON.parse(g.handle_(Object.assign({ action, token: TOKEN }, p || {})).getContent());

console.log('統合専用ブックのシート連携');
test('初期設定：統合ブック・担当・雛形_投入を作り、合言葉を出す', () => {
  TOKEN = g['初期設定']();
  assert.ok(TOKEN && TOKEN.length >= 20);
  assert.ok(book.getSheetByName('統合ブック') && book.getSheetByName('担当') && book.getSheetByName('雛形_投入'));
  assert.strictEqual(book.getSheetByName('担当').cell(2, 3), '統合ブック');
  assert.strictEqual(book.getSheetByName('雛形_投入').cell(2, 2), '統合ブック');
  // もう一度実行しても同じ合言葉・シートは増えない
  const n = book.getSheets().length;
  assert.strictEqual(g['初期設定'](), TOKEN);
  assert.strictEqual(book.getSheets().length, n);
});
test('合言葉が違うと断る', () => { const r = JSON.parse(g.handle_({ action: 'config', token: 'x' }).getContent()); assert.strictEqual(r.ok, false); });
test('config：担当とシートの一覧', () => {
  const r = call('config');
  assert.ok(r.ok); assert.deepStrictEqual(r.sheets, ['統合ブック']); assert.strictEqual(r.defaultSheet, '統合ブック');
  assert.strictEqual(r.staff[0].name, '担当A');
});
const sh = book.getSheetByName('統合ブック');
const put = (row, o) => Object.entries(o).forEach(([c, v]) => sh.put(row, g.C[c], v));
put(3, { name: '架空A', url: 'https://a.example.invalid/', email: 'info@a.example.invalid', subject: '件名A', body: '本文A', approve: '承認', hubId: 'H1' });
put(4, { name: '架空B', url: 'https://b.example.invalid/', email: 'info@b.example.invalid', subject: '件名B', body: '本文B', hubId: 'H2' }); // 承認なし
put(5, { name: '架空C', url: 'https://c.example.invalid/', email: '', hubId: 'H3' }); // 本文なし・メールなし
put(6, { name: '架空D', url: 'https://d.example.invalid/', email: 'info@d.example.invalid', subject: '件名D', body: '本文D', approve: '承認', error: 'Gmail のエラー' });
test('queue：統合ブックのタブは「承認」の行だけ（設定のチェックがなくても）', () => {
  const r = call('queue', { sheet: '統合ブック', kind: 'first' });
  assert.deepStrictEqual(r.items.map((x) => x.row), [3]);
  assert.deepStrictEqual(r.items[0].to, ['info@a.example.invalid']);
});
test('claim：予約すると、ほかのPCからは同じ行を取れない', () => {
  const a = call('claim', { sheet: '統合ブック', kind: 'first', row: 3, to: 'info@a.example.invalid', by: 'PC1' });
  assert.ok(a.claimed); assert.strictEqual(a.item.body, '本文A');
  const b = call('claim', { sheet: '統合ブック', kind: 'first', row: 3, to: 'info@a.example.invalid', by: 'PC2' });
  assert.ok(!b.claimed && /予約済み/.test(b.reason));
  assert.deepStrictEqual(call('queue', { sheet: '統合ブック', kind: 'first' }).items, []);
});
test('claim：承認のない行・宛先が変わった行は取らない', () => {
  assert.ok(!call('claim', { sheet: '統合ブック', kind: 'first', row: 4, to: 'info@b.example.invalid' }).claimed);
  sh.put(4, 9, '承認');
  assert.ok(!call('claim', { sheet: '統合ブック', kind: 'first', row: 4, to: 'other@example.invalid' }).claimed);
  call('release', { sheet: '統合ブック', kind: 'first', row: 4 }); sh.put(4, 9, '');
});
test('mark：J「済み」・K送信日時を書き、予約を外し、今日の件数が増える', () => {
  const r = call('mark', { sheet: '統合ブック', kind: 'first', row: 3, to: 'info@a.example.invalid' });
  assert.ok(r.ok); assert.strictEqual(sh.cell(3, 10), '済み'); assert.ok(Object.prototype.toString.call(sh.cell(3, 11)) === '[object Date]'); assert.strictEqual(r.today, 1);
  assert.ok(!call('claim', { sheet: '統合ブック', kind: 'first', row: 3, to: 'info@a.example.invalid' }).claimed); // 送った行は二度と取れない
});
test('mark：宛先が違えば書かない', () => {
  const r = call('mark', { sheet: '統合ブック', kind: 'first', row: 6, to: 'x@example.invalid' });
  assert.strictEqual(r.ok, false); assert.ok(!sh.cell(6, 10));
});
test('下書き：J「下書き」は送付対象から外れ、件数に出て、undraft で戻る', () => {
  sh.put(4, 9, '承認');
  call('claim', { sheet: '統合ブック', kind: 'first', row: 4, to: 'info@b.example.invalid' });
  call('mark', { sheet: '統合ブック', kind: 'first', row: 4, to: 'info@b.example.invalid', draft: '1' });
  assert.strictEqual(sh.cell(4, 10), '下書き'); assert.ok(!sh.cell(4, 11));
  const q = call('queue', { sheet: '統合ブック', kind: 'first' });
  assert.strictEqual(q.drafted, 1); assert.deepStrictEqual(q.items, []);
  assert.strictEqual(call('undraft', { sheet: '統合ブック', kind: 'first' }).cleared, 1);
  assert.deepStrictEqual(call('queue', { sheet: '統合ブック', kind: 'first' }).items.map((x) => x.row), [4]);
});
test('追撃：N「未返信」・O/P あり・Q 空の行だけ。送ったら Q「済み」', () => {
  put(3, { fuSubject: 'Re: 件名A', fuBody: '再送A' });
  assert.deepStrictEqual(call('queue', { sheet: '統合ブック', kind: 'followup' }).items, []); // N が空（追撃の日の前）
  put(3, { state: '未返信' });
  const q = call('queue', { sheet: '統合ブック', kind: 'followup' });
  assert.deepStrictEqual(q.items.map((x) => [x.row, x.subject, x.body]), [[3, 'Re: 件名A', '再送A']]);
  assert.ok(call('claim', { sheet: '統合ブック', kind: 'followup', row: 3, to: 'info@a.example.invalid' }).claimed);
  call('mark', { sheet: '統合ブック', kind: 'followup', row: 3, to: 'info@a.example.invalid' });
  assert.strictEqual(sh.cell(3, 17), '済み');
  put(3, { state: '返信あり' });
  assert.deepStrictEqual(call('queue', { sheet: '統合ブック', kind: 'followup' }).items, []);
});
test('本文作成：composeList は本文が空でHPがある行。compose は店舗名が合うときだけ書く', () => {
  const l = call('composeList', { sheet: '統合ブック' });
  assert.deepStrictEqual(l.rows.map((x) => x.row), [5]);
  const bad = call('compose', { sheet: '統合ブック', row: 5, company: '別の会社', subject: 's', body: 'b' });
  assert.strictEqual(bad.ok, false); assert.ok(!sh.cell(5, 8));
  call('compose', { sheet: '統合ブック', row: 5, company: '架空C', subject: '件名C', body: '本文C', genre: '美容', mail: 'info@c.example.invalid' });
  assert.strictEqual(sh.cell(5, 8), '本文C'); assert.strictEqual(sh.cell(5, 4), 'info@c.example.invalid'); assert.strictEqual(sh.cell(5, 13), '雛形_投入');
  assert.deepStrictEqual(call('queue', { sheet: '統合ブック', kind: 'first' }).items.map((x) => x.row), [4]); // 承認がないので5行目はまだ送らない
});
test('template：雛形_投入を読む', () => {
  const t = call('template');
  assert.strictEqual(t.subject, '【③】①様へ'); assert.strictEqual(t.body, '②\n①のご案内'); assert.strictEqual(t.fuBody, '①\n再送');
});
test('止まった予約：30分たった予約は stuck に出る', () => {
  call('claim', { sheet: '統合ブック', kind: 'first', row: 4, to: 'info@b.example.invalid', by: 'PC9' });
  const k = Object.keys(g.__props).find((x) => /^claim:/.test(x) && /:4:i$/.test(x));
  const c = JSON.parse(g.__props[k]); c.t -= 31 * 60000; g.__props[k] = JSON.stringify(c);
  const q = call('queue', { sheet: '統合ブック', kind: 'first' });
  assert.deepStrictEqual(q.stuck.map((x) => [x.row, x.by]), [[4, 'PC9']]);
});
console.log(`${pass} 件 OK / ${fail} 件 NG`);
process.exit(fail ? 1 : 0);
