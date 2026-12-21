// node manager/tests/run.js
'use strict';
const assert = require('assert');
const MGR = require('../core.js');
let ok = 0, ng = 0;
function t(name, fn) { try { fn(); ok++; console.log('  ok ' + name); } catch (e) { ng++; console.log('  NG ' + name + '\n    ' + e.message); } }

const sheets = { form: ['送信リスト', '送信リスト', ''], mail: ['全ジャンル'], dm: ['DM'] };
t('一括：本文作成→送信、DM は待たない', () => {
  const s = MGR.buildSteps('all', sheets);
  assert.deepStrictEqual(s.map((x) => x.tool + ':' + x.cmd + ':' + x.sheet), ['form:compose:送信リスト', 'mail:compose:全ジャンル', 'ofza:record:統合ブック', 'form:send:送信リスト', 'mail:send:全ジャンル', 'form:dm:DM']);
  assert.strictEqual(s[5].noWait, true);
});
t('準備まで：本文作成だけ、DM なし', () => {
  const s = MGR.buildSteps('prep', sheets);
  assert.deepStrictEqual(s.map((x) => x.cmd), ['compose', 'compose']);
});
t('本文を人に頼む案件：ツールに本文を作らせない（一括は記載→送付、本文作成までは何もしない）', () => {
  assert.deepStrictEqual(MGR.buildSteps('all', sheets, { noCompose: true }).map((x) => x.cmd), ['record', 'send', 'send', 'dm']);
  assert.deepStrictEqual(MGR.buildSteps('prep', sheets, { noCompose: true }), []);
});
t('準備済みを送付：送信だけ', () => {
  assert.deepStrictEqual(MGR.buildSteps('send', sheets).map((x) => x.cmd), ['record', 'send', 'send', 'dm']);
});
t('記載のみ：OFZA の記載だけ／記載済みを送付：記載せずに送信だけ', () => {
  assert.deepStrictEqual(MGR.buildSteps('record', sheets).map((x) => x.tool + ':' + x.cmd), ['ofza:record']);
  assert.deepStrictEqual(MGR.buildSteps('sendonly', sheets).map((x) => x.cmd), ['send', 'send', 'dm']);
  assert.strictEqual(MGR.KIND['OFZAに記載のみ（送付は待つ）'], 'record');
  assert.strictEqual(MGR.KIND['記載済みを送付'], 'sendonly');
});
t('列の対応付け：見出しから推測し、選んだ項目名の行に直す', () => {
  assert.strictEqual(MGR.guessField('クリニック名・会社名'), '会社名');
  assert.strictEqual(MGR.guessField('HP（トップURL）'), 'HP');
  assert.strictEqual(MGR.guessField('問い合わせフォームURL'), '問い合わせURL');
  assert.strictEqual(MGR.guessField('ﾒｰﾙｱﾄﾞﾚｽ'), 'メールアドレス');
  assert.strictEqual(MGR.guessField('メモ'), '');
  const rows = [{ A: 'X社', B: 'https://x.jp/', C: 'z' }, { A: '', B: '', C: 'w' }];
  assert.deepStrictEqual(MGR.applyMapping(rows, { A: '会社名', B: 'HP', C: '' }), [{ '会社名': 'X社', 'HP': 'https://x.jp/' }]);
  assert.ok(MGR.checkMapping(rows, { A: '', B: '', C: 'メールアドレス' }).some((w) => /会社名」か「HP/.test(w)));
});
t('見張り：同じ進み具合のまま30分たったら止まっている', () => {
  let w = MGR.stalled(null, 'a', 0, 1800000);
  assert.strictEqual(w.stalled, false);
  w = MGR.stalled(w, 'a', 1000000, 1800000); assert.strictEqual(w.stalled, false);
  w = MGR.stalled(w, 'a', 1900000, 1800000); assert.strictEqual(w.stalled, true);
  w = MGR.stalled(w, 'b', 2000000, 1800000); assert.strictEqual(w.stalled, false, '進んだらやり直し');
});
t('OFZA の記載は、頼んだ後に done・error・busy になったら終わり', () => {
  const step = { tool: 'ofza', cmd: 'record', startedAt: 0, recordAt: 1000 };
  assert.strictEqual(MGR.stepDone(step, { ok: true, record: { state: 'running', at: 1000 } }, 5000), false);
  assert.strictEqual(MGR.stepDone(step, { ok: true, record: { state: 'done', at: 500 } }, 5000), false, '前の回の done は数えない');
  assert.strictEqual(MGR.stepDone(step, { ok: true, record: { state: 'done', at: 1000 } }, 5000), true);
  assert.strictEqual(MGR.stepDone(step, { ok: true, record: { state: 'error', at: 1000 } }, 5000), true);
});
t('流し方の文字が統合ブックと同じ', () => {
  const src = require('fs').readFileSync(__dirname + '/../../hub/Code.gs', 'utf8');
  MGR.MODES.forEach((m) => assert.ok(src.includes("'" + m + "'"), m));
});
t('フォームは15秒たって送信も作成もしていなければ終わり', () => {
  const step = { tool: 'form', startedAt: 0 };
  assert.strictEqual(MGR.stepDone(step, { ok: true, sending: false }, 10000), false);
  assert.strictEqual(MGR.stepDone(step, { ok: true, sending: true }, 20000), false);
  assert.strictEqual(MGR.stepDone(step, { ok: true }, 20000), true);
  assert.strictEqual(MGR.stepDone(step, null, 20000), false);
});
t('メールは開始後に done になったら終わり', () => {
  const step = { tool: 'mail', startedAt: 100000 };
  assert.strictEqual(MGR.stepDone(step, { ok: true, last: { state: 'done', at: 50000 } }, 200000), false);
  assert.strictEqual(MGR.stepDone(step, { ok: true, last: { state: 'running', at: 150000 } }, 200000), false);
  assert.strictEqual(MGR.stepDone(step, { ok: true, last: { state: 'done', at: 150000 } }, 200000), true);
});
const ankens = [{ name: 'A', stock: 10, shortage: 4990 }, { name: 'B', stock: 4000, shortage: 1000 }, { name: '（案件なし）', shortage: 9999 }];
t('合計（すべて・案件指定）', () => {
  assert.strictEqual(MGR.sumOf(ankens, 'すべて', 'stock'), 4010);
  assert.strictEqual(MGR.sumOf(ankens, 'B', 'stock'), 4000);
});
t('補充は不足の多い案件から、最近頼んだ案件と案件なしは外す', () => {
  const H = 6 * 3600e3, now = 10 * H;
  assert.strictEqual(MGR.refillTarget(ankens, {}, now, H).name, 'A');
  assert.strictEqual(MGR.refillTarget(ankens, { A: now - 1000 }, now, H).name, 'B');
  assert.strictEqual(MGR.refillTarget(ankens, { A: now, B: now }, now, H), null);
});
t('追撃：メールの案件シートごとに追撃モードで送る', () => {
  assert.deepStrictEqual(MGR.followupSteps({ mail: ['全ジャンル', '全ジャンル', 'B'] }).map((s) => s.cmd + ':' + s.sheet), ['followup:全ジャンル', 'followup:B']);
});
t('追撃：毎日決めた時刻を過ぎたら1回だけ', () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  assert.strictEqual(MGR.followupTime(at(22, 9), 10, 0), false);
  assert.strictEqual(MGR.followupTime(at(22, 10), 10, 0), true);
  assert.strictEqual(MGR.followupTime(at(22, 15), 10, at(22, 10)), false);
  assert.strictEqual(MGR.followupTime(at(23, 10), 10, at(22, 10)), true);
});
console.log(`\n${ok} 件 OK / ${ng} 件 NG`);
process.exit(ng ? 1 : 0);
