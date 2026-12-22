// 2部署の検品（2026-12-22）の境界例を、統合ブックのテストに移したもの：node hub/tests/review-cases.js
// 検品の再現コード（eigyo-check.cjs / routing-check.cjs）と同じ入力・期待値。改修後の版で通ることを確かめる
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { makeGlobals } = require('./fake-gas');
const CODE = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  NG  ' + name + '\n      ' + (e && e.stack || e).split('\n').slice(0, 3).join('\n      ')); }
}
const g = makeGlobals(); vm.createContext(g); vm.runInContext(CODE, g);
const row = (o) => ({ get: (k) => o[k], set: (k, v) => { o[k] = v; }, _o: o });
const book = { key: 'stub', release: (ids, n) => Object.fromEntries(ids.slice(0, n).map((x) => [x, true])) };
g.toolFor_ = () => book; g.ankens_ = () => ({}); g.log_ = () => {};
const opt = { stopOnBan: true, onlyIfFailed: true, interval: 0, now: Date.now() };
const route = (v) => { const n = g.nextStep_({ '送る手段': 'フォーム→メール', 'フォーム': v, 'メール': '予定' }, opt); return n.action === 'send' ? n.channel : n.action; };

console.log('境界例（検品 01〜16）');
test('01 フォームなし → メールへ', () => assert.strictEqual(route('フォームなし'), 'メール'));
test('02 送信済み → 代わりの手段は送らない', () => assert.strictEqual(route('送信済み'), 'finish'));
test('03 営業禁止 → 止める', () => assert.strictEqual(route('営業禁止'), 'stop'));
test('04 重複 → ほかの手段に回さず保留', () => assert.strictEqual(route('重複'), 'hold'));
test('05 知らない結果 → 保留', () => assert.strictEqual(route('結果不明'), 'hold'));
test('06 完了行でもフォームが要確認なら段階は要確認', () => assert.strictEqual(g.stage_(row({ '状況': '完了', 'フォーム': '要確認' })), '要確認'));
const rec = { '会社名': '架空社', 'メールアドレス': 'info@example.invalid' };
test('07 統合の中の重複キーにメールを使う', () => assert.ok(g.rowKeys_(rec).includes('メール info@example.invalid')));
test('08 既存ブックの照合キーにメールを使う（重ならない）', () => { const ks = g.existingKeys_(rec); assert.ok(ks.includes('メール info@example.invalid')); assert.strictEqual(new Set(ks).size, ks.length); });
const refusal = { 'OFZA確認': 'ofza問題なし', '営業お断り': 'あり（メール等も）', 'メールアドレス': rec['メールアドレス'] };
test('09 営業お断り（メール等も）→ 除外', () => assert.strictEqual(g.decideRoute_(refusal, {}, {}).state, '除外'));
test('10 手動指定より営業お断りが優先', () => assert.strictEqual(g.decideRoute_(Object.assign({}, refusal, { '手動指定': 'メール' }), {}, {}).state, '除外'));
const ctx = { cfg: { 'OFZA確認の有効日数': 3 }, full: true };
const sample = (id, flow, done, age) => row({ '管理ID': id, '流し方': flow, 'OFZA記載完了': done, 'OFZA確認': 'ofza問題なし', 'OFZA確認日時': new Date(Date.now() - age * 86400000), '状況': '送付中', 'メール': '送信待ち（本文あり）', '案件': '' });
test('11 記載済みでも確認から4日目は送らない（要確認）', () => {
  const r = sample('A1', '記載まで', true, 4);
  g.sendRecorded_({ rows: [r] }, ctx, 'すべて', 1, 'すべて', '古い順');
  assert.notStrictEqual(r.get('メール'), '送付待ち'); assert.strictEqual(r.get('状況'), '要確認');
});
test('12 有効な記載済み1件は送付に回る', () => {
  const r = sample('A2', '記載まで', true, 0);
  g.sendRecorded_({ rows: [r] }, ctx, 'すべて', 1, 'すべて', '古い順');
  assert.strictEqual(r.get('メール'), '送付待ち');
});
test('13 準備済みから「新しい順」で1件 → A2', () => {
  const rows = [sample('A1', '準備まで', false, 0), sample('A2', '準備まで', false, 0)];
  g.releasePrepared_({ rows }, ctx, 'すべて', 1, 'すべて', '新しい順');
  assert.strictEqual(rows.find((r) => r.get('流し方') === '送付まで').get('管理ID'), 'A2');
});
for (const [i, cur] of ['', '予定'].entries()) {
  test((i ? '15 予定にした後' : '14 初めて回収する前') + 'の「返信あり」を追撃の式で上書きしない', () => {
    const x = Array(19).fill(''); x[9] = '済み'; x[10] = new Date('2026-12-01T00:00:00Z'); x[13] = '返信あり'; x[14] = '件名'; x[15] = '架空本文';
    let state = x[13];
    const sh = { getRange: () => ({ setFormula: () => { state = '期日式'; }, clearContent: () => { state = '空欄'; }, setValues: () => {} }) };
    g.followup_(sh, 'stub', 3, x, row({ '追撃': cur }), { cfg: { 'メールの追撃': 'する' } });
    assert.strictEqual(state, '返信あり');
  });
}
test('16 既存ブックの1冊が開けないときは索引を完成にしない', () => {
  let saved = '';
  const ix = { clear: () => {}, getRange: () => ({ setValues: () => ({ setFontWeight: () => {} }) }), getLastRow: () => 1 };
  const save = { PropertiesService: g.PropertiesService, SpreadsheetApp: g.SpreadsheetApp };
  g.PropertiesService = { getScriptProperties: () => ({ getProperty: () => saved, setProperty: (k, v) => { saved = v; } }) };
  g.SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheetByName: () => ix }), openById: (id) => { if (id.startsWith('b')) throw Error('架空の読取失敗'); return { getSheets: () => [], getName: () => 'x' }; } };
  try { g.refreshExistingIndex_({ cfg: { '重複を照合する既存ブックID': 'a'.repeat(25) + ',' + 'b'.repeat(25) } }); }
  finally { Object.assign(g, save); }
  assert.strictEqual(JSON.parse(saved).done, false);
});
console.log('\n' + pass + ' 件 OK / ' + fail + ' 件 NG');
process.exitCode = fail ? 1 : 0;
