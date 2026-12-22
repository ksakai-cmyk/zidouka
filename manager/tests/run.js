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
  assert.strictEqual(MGR.KIND[MGR.normMode('OFZAに記載のみ（送付は待つ）')], 'record', '前の名前も同じ意味');
  assert.strictEqual(MGR.KIND[MGR.normMode('記載済みを送付')], 'sendonly');
  assert.strictEqual(MGR.KIND[MGR.normMode('準備済みを送付')], 'send');
  assert.strictEqual(MGR.KIND['送付のみ'], 'sendonly');
  assert.strictEqual(MGR.KIND['確認だけ（記載しない）'], 'check');
  assert.deepStrictEqual(MGR.STEPS_OF.send, ['記載', '送付']);
  assert.ok(MGR.SENDS.all && MGR.SENDS.send && MGR.SENDS.sendonly && !MGR.SENDS.record && !MGR.SENDS.check && !MGR.SENDS.prep);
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
  MGR.MODES.filter((m) => MGR.KIND[m] !== 'followup').forEach((m) => assert.ok(src.includes("'" + m + "'"), m));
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

// ---- 並行に進める（v2.8） ----
const W0 = { waiting: 0, composeForm: 0, composeMail: 0, composeDm: 0, recordable: 0, sendForm: 0, sendMail: 0, sendDm: 0 };
const W = (o) => Object.assign({}, W0, o);
const idle = { ofza: false, form: false, mail: false };
const jobAll = () => ({ wants: MGR.WANTS.all, sheets: { form: ['統合ブック'], mail: ['統合ブック'], dm: ['統合ブック'] }, stuck: {} });
const cmds = (plan) => plan.map((p) => p.tool + ':' + p.cmd).sort();
t('並行：確認中の会社が残っていても、確認が済んだ会社の本文作成・送付を空いたツールに出す', () => {
  const plan = MGR.planPipe(jobAll(), W({ waiting: 1, composeForm: 4, sendMail: 3 }), idle, Date.now());
  assert.deepStrictEqual(cmds(plan), ['form:compose', 'mail:send', 'ofza:runNow']);
});
t('並行：動いているツールには指示を出さない（1つのツールに同時に2つは出さない）', () => {
  const plan = MGR.planPipe(jobAll(), W({ waiting: 5, composeForm: 4, sendMail: 3 }), { ofza: true, form: true, mail: false }, Date.now());
  assert.deepStrictEqual(cmds(plan), ['mail:send']);
  // どのツールも1つまで
  const p2 = MGR.planPipe(jobAll(), W({ composeForm: 4, sendForm: 9, composeMail: 2, sendMail: 3 }), idle, Date.now());
  assert.deepStrictEqual(cmds(p2), ['form:compose', 'mail:compose']);
});
t('並行：OFZA の確認と記載は1つずつ・両方あるときは交互（確認は1回分ずつ）', () => {
  const j = jobAll();
  const a = MGR.planPipe(j, W({ waiting: 50, recordable: 3 }), idle, 0).find((p) => p.tool === 'ofza');
  assert.deepStrictEqual([a.cmd, a.maxRounds], ['runNow', 1]);
  j.lastOfza = 'runNow';
  assert.strictEqual(MGR.planPipe(j, W({ waiting: 50, recordable: 3 }), idle, 0).find((p) => p.tool === 'ofza').cmd, 'record');
  j.lastOfza = 'record';
  assert.strictEqual(MGR.planPipe(j, W({ waiting: 50, recordable: 3 }), idle, 0).find((p) => p.tool === 'ofza').cmd, 'runNow');
  assert.strictEqual(MGR.planPipe(j, W({ waiting: 50 }), idle, 0).find((p) => p.tool === 'ofza').maxRounds, 100);
});
t('並行：本文作成までの流しでは、記載・送付を出さない', () => {
  const j = jobAll(); j.wants = MGR.WANTS.prep;
  assert.deepStrictEqual(cmds(MGR.planPipe(j, W({ recordable: 3, sendForm: 2, composeMail: 1 }), idle, 0)), ['mail:compose']);
  j.wants = MGR.mergeWants(MGR.WANTS.prep, MGR.WANTS.sendonly);
  assert.deepStrictEqual(cmds(MGR.planPipe(j, W({ recordable: 3, sendForm: 2 }), idle, 0)), ['form:send']);
});
t('並行：本文を人に頼む案件では、ツールに本文を作らせない', () => {
  const j = jobAll(); j.noCompose = true;
  assert.deepStrictEqual(cmds(MGR.planPipe(j, W({ composeForm: 3, sendForm: 1 }), idle, 0)), ['form:send']);
});
t('並行：終えても件数が減らなかった仕事は、件数が変わるまで繰り返さない', () => {
  const j = jobAll(); j.stuck = { 'ofza:runNow': { count: 1, since: 0 }, 'form:compose': { count: 4, since: 0 } };
  assert.deepStrictEqual(cmds(MGR.planPipe(j, W({ waiting: 1, composeForm: 4, sendForm: 2 }), idle, 0)), ['form:send']);
  assert.deepStrictEqual(cmds(MGR.planPipe(j, W({ waiting: 2, composeForm: 4 }), idle, 0)), ['ofza:runNow']);
});
t('並行：残りの仕事・進まない仕事は45分たったら残りに数えない', () => {
  const j = jobAll(); j.stuck = { 'ofza:runNow': { count: 1, since: 0 } };
  assert.deepStrictEqual(MGR.pendingWork(j, W({ waiting: 1 }), 10 * 60000, 45 * 60000), ['ofza:runNow']);
  assert.deepStrictEqual(MGR.pendingWork(j, W({ waiting: 1 }), 50 * 60000, 45 * 60000), []);
  assert.deepStrictEqual(MGR.pendingWork(j, W({ sendDm: 3 }), 0, 1), [], 'DM は入力のみ（送信は人）なので終わりを待たない');
});
t('並行：ツールが空いているかの判定', () => {
  const now = 1e9;
  assert.strictEqual(MGR.toolBusy('form', { ok: true, composing: true }, null, now), true);
  assert.strictEqual(MGR.toolBusy('form', { ok: true }, { startedAt: now - 5000 }, now), true, '出したばかり');
  assert.strictEqual(MGR.toolBusy('form', { ok: true }, { startedAt: now - 60000 }, now), false);
  assert.strictEqual(MGR.toolBusy('mail', { ok: true, last: { state: 'running', at: now - 1000 } }, null, now), true);
  assert.strictEqual(MGR.toolBusy('ofza', { ok: true, running: false, record: { state: 'starting', at: now } }, null, now), true);
  assert.strictEqual(MGR.toolBusy('ofza', { ok: false }, null, now), true, '届かないツールには出さない');
});
t('列の推測：同じ項目は1つの列だけ（名前がそのまま同じ列を優先）', () => {
  const g = MGR.guessAll(['医院名カナ', '会社名', '最優先の連絡先', '連絡方法', 'メール', '備考']);
  assert.deepStrictEqual([g['医院名カナ'], g['会社名'], g['最優先の連絡先'], g['連絡方法'], g['メール'], g['備考']], ['', '会社名', '最優先の連絡先', '連絡方法', 'メールアドレス', '']);
});
t('リストの送る手段：最優先の連絡先を振り分け、連絡方法・メール優先を希望の手段に', () => {
  const rows = [{ 名: 'A', 先: 'https://a.jp/contact/', 方法: '問い合わせ' }, { 名: 'B', 先: 'info@b.jp', 方法: 'メール' }, { 名: 'C', 先: '', 方法: '' }];
  const m = { 名: '会社名', 先: '最優先の連絡先', 方法: '連絡方法' };
  const r1 = MGR.applyMapping(rows, m, '列');
  assert.deepStrictEqual(r1.map((o) => [o['問い合わせURL'] || '', o['メールアドレス'] || '', o['希望の手段'] || '']), [['https://a.jp/contact/', '', 'フォーム'], ['', 'info@b.jp', 'メール'], ['', '', '']]);
  assert.ok(!('連絡方法' in r1[0]) && !('最優先の連絡先' in r1[0]));
  const r2 = MGR.applyMapping(rows, m, 'メール');
  assert.deepStrictEqual(r2.map((o) => o['希望の手段'] || ''), ['フォーム', 'メール', '']);
  assert.deepStrictEqual(MGR.applyMapping(rows, m, '').map((o) => o['希望の手段'] || ''), ['', '', '']);
  assert.strictEqual(MGR.guessPrefer(m), '列');
  assert.strictEqual(MGR.guessPrefer({ x: '会社名', y: 'メールアドレス' }), 'メール');
});
console.log(`\n${ok} 件 OK / ${ng} 件 NG`);
process.exit(ng ? 1 : 0);
