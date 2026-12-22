// 一次確認（全件ナビ）の確かめ：node ofza-tool/tests/nav.test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const dir = path.join(__dirname, '..');
const NOW = new Date();
const ymd = (d) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
const recent = ymd(new Date(NOW.getTime() - 10 * 86400000));
// 全件ナビの写し（見出しは本物と同じ名前）
const HEAD = ['ID', '名前', '店舗名', 'Phone_1', 'Phone_2', 'Phone_3', 'Phone_4', 'データフォルダID', 'URL_1', '契約状況', '契約フラグ', '架電禁止フラグ', '次回ToDo', '備考【AP】', '備考【MV】', 'Memo'];
const ROWS = [
  [101, '株式会社さくら歯科', '', '03-1111-2222', '', '', '', '7', '', '', 'FALSE', 'FALSE', '', '', '', ''],
  [102, 'みどり整骨院', '', '06-3333-4444', '', '', '', '7', '', '', 'FALSE', 'FALSE', '', `${recent} リスト送付済み`, '', ''],
  [103, 'あおば商事', '', '045-555-6666', '', '', '', '7', '', '契約済み', 'TRUE', 'FALSE', '', '', '', ''],
];
const part = 'PART0000000000000000000000000001';
const calls = [];
let todoLeft = [{id: 'H1', company: '株式会社さくら歯科', phone: '03-1111-2222', url: ''}, {id: 'H2', company: 'みどり整骨院', phone: '06-3333-4444', url: ''}, {id: 'H3', company: 'あおば商事', phone: '045-555-6666', url: ''}, {id: 'H4', company: 'どこにもない会社', phone: '011-999-0000', url: ''}];
const results = [];
const hub = (p) => {
  calls.push(p.action);
  if (p.action === 'navMeta') return {ok: true, parts: [{id: part, label: '01'}], updated: '2026/12/22 09:43'};
  if (p.action === 'navPart') return {ok: true, rows: p.offset ? [] : ROWS.map((r, i) => [i + 2, r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]]), next: null};
  if (p.action === 'navCols') return {ok: true, map: [['id', 'ID'], ['name', '名前'], ['tel_1', 'Phone_1'], ['tel_2', 'Phone_2'], ['tel_3', 'Phone_3'], ['tel_4', 'Phone_4'], ['list_item_001', '契約状況'], ['list_item_018', '備考【AP】'], ['list_item_019', '備考【MV】'], ['memo', 'Memo'], ['next_todo', '次回ToDo'], ['list_item_002', '店舗名']]};
  if (p.action === 'navRows') return {ok: true, rows: p.items.map((x) => { const r = ROWS[x.row - 2]; if (!r || String(r[0]) !== x.id) return null; const o = {}; HEAD.forEach((h, i) => { o[h] = String(r[i]); }); return {partId: x.partId, row: x.row, id: x.id, rec: o}; }).filter(Boolean)};
  if (p.action === 'firstTodo') { const it = todoLeft; todoLeft = []; return {ok: true, items: it, left: 0}; }
  if (p.action === 'firstResult') { results.push(...p.results); return {ok: true, done: p.results.filter((x) => !x.hold).length, hold: p.results.filter((x) => x.hold).length}; }
  return {ok: false, error: 'unknown'};
};
const mem = {};
const ctx = {
  console, setTimeout, clearTimeout, URL, TextDecoder, TextEncoder, AbortController,
  self: {OFZA_HUB: {hubUrl: 'https://hub.example/exec', hubToken: 't'}},
  chrome: {storage: {local: {get: async (k) => ({[k]: mem[k]}), set: async (o) => Object.assign(mem, o)}}, runtime: {getManifest: () => ({version: 'test'})}},
  fetch: async (url, o) => { if (url !== 'https://hub.example/exec') throw new Error('外に出ない：' + url); const p = JSON.parse(o.body); return {json: async () => hub(p)}; },
};
ctx.store = {get: async (k) => mem[k], set: async (k, v) => { mem[k] = v; }};
vm.createContext(ctx);
const src = ['logic.js', 'fixed.js', 'nav.js'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/^if \(typeof module !== 'undefined'\).*$/m, '')).join('\n;\n');
vm.runInContext(src + '\n;this.__t = {navSync, navFind, navIndex, NavOfza, firstRunOnce, DEFAULT_SETTINGS, FIXED_BM, historyScan};', ctx);
const T = ctx.__t;
let pass = 0, fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('  NG  ' + name + '\n      ' + (e && e.stack || e)); } };
(async () => {
  await test('全件ナビの索引：名前（部分一致・全角半角）と電話（数字が同じ）で見つかる', async () => {
    const r = await T.navSync(() => {});
    assert.strictEqual(r.count, 3);
    assert.strictEqual(JSON.stringify(Array.from(T.navFind('さくら歯科'), (i) => T.navIndex.ids[i])), "[101]");
    assert.strictEqual(JSON.stringify(Array.from(T.navFind('03-1111-2222'), (i) => T.navIndex.ids[i])), "[101]");
    assert.strictEqual(JSON.stringify(Array.from(T.navFind('0311112222'), (i) => T.navIndex.ids[i])), "[101]");
    assert.deepStrictEqual(T.navFind('ﾐﾄﾞﾘ').length, 0);
    assert.deepStrictEqual(T.navFind('ない会社').length, 0);
  });
  await test('一次確認：固定モードと同じ判定で、統合ブックに結果を返す（OFZA には接続しない）', async () => {
    const out = await T.firstRunOnce({...T.DEFAULT_SETTINGS, affiliation: 'AP'}, {budgetMs: 20000});
    const by = Object.fromEntries(results.map((x) => [x.id, x]));
    assert.strictEqual(by.H1.bm, T.FIXED_BM.ok, JSON.stringify(by.H1));
    assert.strictEqual(by.H2.bm, T.FIXED_BM.sent, JSON.stringify(by.H2));
    assert.ok(new RegExp(recent.replace(/\//g, '\\/')).test(by.H2.reason), by.H2.reason);
    assert.strictEqual(by.H3.bm, T.FIXED_BM.contracted, JSON.stringify(by.H3));
    assert.strictEqual(by.H4.bm, T.FIXED_BM.ok, '未登録は送ってよい：' + JSON.stringify(by.H4));
    assert.ok(!calls.some((c) => !/^(navMeta|navPart|navCols|navRows|firstTodo|firstResult)$/.test(c)), calls.join(','));
    assert.strictEqual(out.done, 4);
  });
  await test('送付ハブの決まり：切り替え日から後の送付は2か月、前の送付は1か月', async () => {
    const st = {...T.DEFAULT_SETTINGS, affiliation: 'AP'}, rule = {...st, sent_rule: {from: '2026/12/22', months: 2}};
    const field = (st.history_fields && (st.history_fields.sent || [])[0]) || '備考【AP】';
    const hit = (s, d, now) => T.historyScan([{field, text: `${d} リスト送付済み`}], s, new Date(now)).sent.hits.length > 0;
    assert.ok(hit(rule, '2026/12/22', '2027-02-10T10:00:00+09:00'), '12/22 は2か月止める');
    assert.ok(!hit(st, '2026/12/22', '2027-02-10T10:00:00+09:00'), '決まりがなければ今までどおり1か月');
    assert.ok(!hit(rule, '2026/12/21', '2027-02-10T10:00:00+09:00'), '12/21 は1か月で外れる');
    assert.ok(!hit(rule, '2026/12/22', '2027-02-24T10:00:00+09:00'), '2か月たてば外れる');
    assert.ok(hit(rule, '2026/12/15', '2026-12-22T10:00:00+09:00'), '前の送付も1か月は止める');
  });
  console.log(`\n${pass} 件 OK / ${fail} 件 NG`);
  process.exit(fail ? 1 : 0);
})();
