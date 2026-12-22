// 1万件の仮想テスト：node hub/tests/sim10k.js [件数]
// 統合ブック（Code.gs）を Apps Script のまね（fake-gas.js）で動かし、OFZA 照合・フォーム送信・一括送信の各ツールの動きもまねて、
// 取込 → OFZA → 振り分け → 配布 → 回収 → 次の手段 → 追撃 を、全部が終わるまで 10分ごとの実行で回す。
// Apps Script の呼び出しにかかる時間を、仮想の時計で数える（1回の実行が6分の上限に届かないかを見る）。
'use strict';
const fs = require('fs');
const BODY = 'はじめてご連絡いたします。株式会社サンプルの担当でございます。このたびは貴院のホームページを拝見し、集患のご支援についてご案内したくご連絡いたしました。';
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { FakeBook, makeGlobals } = require('./fake-gas');

const N = Number(process.argv[2]) || 10000;
let seed = 12345;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (pairs) => { let x = rnd(), acc = 0; for (const [v, p] of pairs) { acc += p; if (x < acc) return v; } return pairs[pairs.length - 1][0]; };

/* ---------------- 仮想の時計と、Apps Script の呼び出しにかかる時間 ---------------- */
let vnow = Date.UTC(2026, 11, 21, 1, 0); // 2026/12/21 10:00（東京）
const RealDate = Date;
class VDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(vnow); else super(...a); }
  static now() { return vnow; }
}
const COST = { call: 40, readCell: 0.004, writeCell: 0.02, openById: 400, insertSheet: 300, fetch: 900, log: 60 };
let spent = 0;
const cost = (ms) => { vnow += ms; spent += ms; };

const G = makeGlobals({ pages: {} });
G.Date = VDate;
// HP の読み込み（営業お断りの文面・Instagram 探し）：お断りの記載がある会社のページだけ用意する
const pages = {};
G.UrlFetchApp.fetch = (url) => {
  cost(COST.fetch);
  const body = pages[url];
  if (body == null) return { getResponseCode: () => 200, getBlob: () => ({ getDataAsString: () => '<html><body>会社案内</body></html>' }) };
  if (body === 404) return { getResponseCode: () => 404, getBlob: () => ({ getDataAsString: () => '' }) };
  return { getResponseCode: () => 200, getBlob: () => ({ getDataAsString: () => body }) };
};
let triggers = [];
G.ScriptApp = {
  getProjectTriggers: () => triggers.slice(),
  newTrigger: (fn) => { const t = { fn, at: 0, timeBased: () => t, everyMinutes: () => t, after: (ms) => { t.at = vnow + ms; return t; }, create: () => { triggers.push(t); return t; }, getHandlerFunction: () => fn, getUniqueId: () => fn + t.at }; return t; },
  deleteTrigger: (t) => { triggers = triggers.filter((x) => x !== t); },
};
vm.createContext(G);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), G);

// 呼び出しの時間を足す（範囲の読み書き・ブックを開く・シートを作る・ログ）
const hub = G.SpreadsheetApp.getActiveSpreadsheet();
const R = hub.insertSheet('_tmp').getRange(1, 1).constructor.prototype;
hub.sheets = hub.sheets.filter((s) => s.name !== '_tmp');
const wrap = (obj, name, f) => { const o = obj[name]; obj[name] = function (...a) { f.call(this, a); return o.apply(this, a); }; };
let calls = 0;
['getValues', 'getDisplayValues', 'getValue', 'getDisplayValue'].forEach((m) => wrap(R, m, function () { calls++; cost(COST.call + this.nr * this.nc * COST.readCell); }));
['setValues', 'setValue', 'clearContent', 'setFormula', 'insertCheckboxes'].forEach((m) => wrap(R, m, function () { calls++; cost(COST.call + this.nr * this.nc * COST.writeCell); }));
wrap(G.SpreadsheetApp, 'openById', () => cost(COST.openById));
const FS = require('./fake-gas').FakeSheet; FS.prototype.__onList = (n) => { calls++; cost(COST.call + n * COST.writeCell); };
wrap(FakeBook.prototype, 'insertSheet', () => cost(COST.insertSheet));
wrap(hub.constructor.prototype, 'getSheetByName', () => cost(3));

/* ---------------- ツールのブック ---------------- */
const FORM_ID = 'FORMBOOK_0000000000000000000000000', MAIL_ID = 'MAILBOOK_0000000000000000000000000';
const fb = new FakeBook(FORM_ID); G.__books[FORM_ID] = fb;
const tplF = fb.insertSheet('送信リスト 雛形');
['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '', '問い合わせ先指定URL（任意・Instagram可）'].forEach((h, i) => tplF.put(1, i + 1, h));
const mb = new FakeBook(MAIL_ID); G.__books[MAIL_ID] = mb;
const zen = mb.insertSheet('全ジャンル');
['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ'].forEach((h, i) => zen.put(2, i + 1, h));
const tp = mb.insertSheet('雛形_投入');
tp.put(1, 1, '追撃の件名（任意）'); tp.put(1, 2, '【再送】ご案内'); tp.put(2, 1, '追撃本文の雛形（任意）'); tp.put(2, 2, '①\n②\n先日のご案内の件です。');

G.setupHub();
const cfgSh = hub.getSheetByName('設定');
const cfgSet = (k, v) => { const keys = cfgSh.getRange(1, 1, cfgSh.getLastRow(), 1).getValues(); const i = keys.findIndex((r) => r[0] === k); assert.ok(i >= 0, k); cfgSh.put(i + 1, 2, v); };
cfgSet('フォーム送信ブックID', FORM_ID); cfgSet('メール送信ブックID', MAIL_ID); cfgSet('重複を照合する既存ブックID', ''); // 既存ブックの照合は run.js・review-cases.js で確かめる（ここでは開けるブックがない）
G.ensureToolTabs_(G.readCfg_());
// 送付ブックのタブ（統合ブック＋リストごとのタブ）
const formTabs = () => fb.getSheets().filter((x) => x.name !== '送信リスト 雛形');
const mailTabs = () => mb.getSheets().filter((x) => x.name !== '全ジャンル');

/* ---------------- 1万件のリスト（重複・連絡先なし・お断り表記などを混ぜる） ---------------- */
const truth = {}; // 会社名 → 生成したときの性質
const rows = [['会社名', '電話番号', 'メールアドレス', '問い合わせURL', '問い合わせの種類', 'Instagram', 'URL', '営業お断り表記(参考)', 'リスト']];
const LISTS = ['', '歯科', '皮膚科', '眼科']; // リストごとのタブ（v1.12）を試す。空＝リストなし（案件の送り先のタブ）
let dupPlanned = 0;
const base = [];
for (let i = 1; i <= N; i++) {
  if (base.length > 50 && rnd() < 0.06) { // 6% は前の会社の重複（電話・ドメイン・Instagram のどれかが同じ）
    const b = base[Math.floor(rnd() * base.length)];
    const how = pick([['phone', 0.4], ['url', 0.4], ['ig', 0.2]]);
    if ((how === 'ig' && !b.ig) || (how === 'url' && (!b.url || b.ig === b.url))) { i--; continue; }
    rows.push(['重複' + i + '社', how === 'phone' ? b.phone : '03-9' + String(i).padStart(7, '0'), '', '', '', how === 'ig' ? b.ig : '', how === 'url' ? b.url : `https://dup${i}.example.jp/`, '', LISTS[i % 4]]);
    dupPlanned++;
    continue;
  }
  const c = { name: '会社' + i, phone: '0' + (3 + (i % 7)) + '-' + String(i).padStart(4, '0') + '-' + String(i * 7 % 10000).padStart(4, '0'), url: `https://c${i}.example.jp/` };
  const kind = pick([['form', 0.55], ['mailonly', 0.15], ['formmail', 0.15], ['snsonly', 0.05], ['none', 0.10]]);
  c.contactType = kind === 'form' || kind === 'formmail' ? 'フォーム' : kind === 'mailonly' ? 'メールのみ' : kind === 'none' ? '取得失敗' : '';
  c.contactUrl = c.contactType === 'フォーム' ? c.url + 'contact/' : '';
  c.mail = kind === 'mailonly' || kind === 'formmail' ? `info@c${i}.example.jp` : '';
  if (kind === 'snsonly') { c.url = `https://www.instagram.com/shop_${i}/`; c.ig = `https://www.instagram.com/shop_${i}/`; }
  else if (rnd() < 0.2) c.ig = `https://www.instagram.com/c_${i}/`;
  if (kind === 'none') { c.url = ''; }
  // お断り表記 4%：電話だけ／メールも／文面を読めない
  if (c.url && !c.ig && rnd() < 0.04) {
    c.refusal = pick([['phone', 0.5], ['all', 0.3], ['unreadable', 0.1], ['notfound', 0.1]]);
    pages[c.url] = c.refusal === 'phone' ? '<p>営業目的のお電話はご遠慮ください。</p>' : c.refusal === 'all' ? '<p>営業・勧誘目的のお問い合わせはご遠慮ください。</p>' : c.refusal === 'unreadable' ? 404 : '<p>会社案内</p>';
  }
  truth[c.name] = c;
  base.push(c);
  rows.push([c.name, c.phone, c.mail || '', c.contactUrl, c.contactType, c.ig || '', c.url, c.refusal ? '営業お断り' : '', LISTS[i % 4]]);
}

/* ---------------- 各ツールのまね ---------------- */
// OFZA 照合：1回（5分）に最大 30件ずつ。結果の割合は今の運用に近い想定
const OFZA_PER_RUN = 60; // 10分で2回
const ofzaAnswer = {};
function ofzaTool() {
  const o = hub.getSheetByName('OFZA確認');
  let k = 0;
  for (let r = 2; r <= o.getLastRow() && k < OFZA_PER_RUN; r++) {
    if (!o.cell(r, 8) || o.cell(r, 65)) continue; // H 会社名あり・BM 空
    const id = o.cell(r, 37);
    let bm = ofzaAnswer[id];
    if (!bm) bm = ofzaAnswer[id] = pick([['ofza問題なし', 0.82], ['成約済みNG', 0.04], ['商談済みNG', 0.03], ['画面誘導NG', 0.02], ['送付1月以内NG', 0.03], ['判定不可NG', 0.06]]);
    else if (bm === '判定不可NG' && rnd() < 0.5) bm = ofzaAnswer[id] = 'ofza問題なし'; // 確認し直すと半分は判定できる
    o.put(r, 65, bm); o.put(r, 32, bm === '判定不可NG' ? '要確認（同じ事業者か確定できない候補あり）' : '照合済み'); o.put(r, 34, new VDate());
    k++;
  }
  return k;
}
// フォーム送信ツール：本文作成 → 送信。1日 1000件まで、10分で 80件ほど
const FORM_PER_RUN = 80;
function formTool() {
  let k = 0;
  for (const fs1 of formTabs()) {
  for (let r = 2; r <= fs1.getLastRow() && k < FORM_PER_RUN; r++) {
    if (!fs1.cell(r, 1)) continue;
    if (fs1.cell(r, 7) === '送信待ち') { if (fs1.cell(r, 6) !== true) { fs1.put(r, 5, BODY); fs1.put(r, 6, true); k++; } continue; } // 本文だけ作る
    if (fs1.cell(r, 7)) continue;
    const dm = /#DM$/.test(fs1.cell(r, 13) || '');
    const st = dm ? pick([['送信済み', 0.7], ['DM不可', 0.3]]) : pick([['送信済み', 0.55], ['フォームなし', 0.15], ['要手動', 0.08], ['送信失敗', 0.07], ['要確認', 0.08], ['営業禁止', 0.05], ['スキップ', 0.02]]);
    fs1.put(r, 5, BODY); fs1.put(r, 6, true); fs1.put(r, 7, st); fs1.put(r, 8, new VDate());
    k++;
  }
  }
  return k;
}
// 一括送信ツール：10分で 300通ほど。追撃モードも
function mailTool() {
  let k = 0, f = 0;
  for (const ms of mailTabs()) {
  for (let r = 3; r <= ms.getLastRow() && k < 300; r++) {
    if (!ms.cell(r, 1) || ms.cell(r, 10) || ms.cell(r, 12)) continue;
    if (ms.cell(r, 9) !== '承認') { if (!ms.cell(r, 8)) { ms.put(r, 7, '件名'); ms.put(r, 8, BODY); k++; } continue; } // 承認なし＝本文だけ作る
    if (rnd() < 0.93) { ms.put(r, 7, '件名'); ms.put(r, 8, BODY); ms.put(r, 10, '済み'); ms.put(r, 11, new VDate()); } else ms.put(r, 12, 'Gmail のエラー');
    k++;
  }
  // 追撃：N列の式が「未返信」になる日を過ぎて、O/P がある行（返信は 15% と想定）
  for (let r = 3; r <= ms.getLastRow(); r++) {
    const n = String(ms.cell(r, 14) || '');
    const m = n.match(/DATE\((\d+),(\d+),(\d+)\)/);
    if (!m || ms.cell(r, 17) || !ms.cell(r, 16)) continue;
    if (vnow < Date.UTC(+m[1], +m[2] - 1, +m[3]) - 9 * 3600000) continue;
    if (rnd() < 0.15) { ms.put(r, 14, '返信あり'); continue; }
    ms.put(r, 17, '済み'); f++;
  }
  }
  return k + f;
}

// OFZA照合ツールの「送付済みを記録する」（管理ツールが毎回動かす想定）：B「記載OK」の行だけ。3% は判断できず記載しない
const recorded = {};
function ofzaRecord() {
  const o = hub.getSheetByName('OFZA確認');
  let k = 0;
  for (let r = 2; r <= o.getLastRow(); r++) {
    if (o.cell(r, 2) !== '記載OK' || o.cell(r, 79) === true) continue;
    if (rnd() < 0.97) { o.put(r, 79, true); recorded[o.cell(r, 37)] = true; k++; }
  }
  const tok = hub.getSheetByName('設定').getRange(1, 1, hub.getSheetByName('設定').getLastRow(), 2).getValues().find((x) => x[0] === '合言葉（ツール連携）')[1];
  const res = JSON.parse(G.doPost({ postData: { contents: JSON.stringify({ token: tok, action: 'recordDone' }) } }).getContent());
  recordFailed += res.failed || 0;
  return k;
}
let recordFailed = 0;

/* ---------------- 回す ---------------- */
const master = () => { const m = hub.getSheetByName('マスター'); const v = m.getRange(1, 1, m.getLastRow(), m.getLastColumn()).getValues(); const h = v[0]; return v.slice(1).filter((r) => r[0]).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const t0 = RealDate.now();
// 取込：5000件ずつ2回に分けて貼る（取込タブの B1 に案件）
const im = hub.getSheetByName('取込');
const half = Math.ceil((rows.length - 1) / 2);
const runs = [];
function oneRun(label) {
  const before = vnow; spent = 0; calls = 0;
  const r0 = RealDate.now();
  const msg = label === '続き' ? G.runHubContinue() : G.runHub();
  const cpu = RealDate.now() - r0;
  cost(cpu * 3); // Apps Script は node より遅いとみて 3倍
  runs.push({ label, ms: spent, calls, msg });
  return { msg, ms: vnow - before };
}
[rows.slice(1, 1 + half), rows.slice(1 + half)].forEach((part, i) => {
  im.put(1, 1, '案件'); im.put(1, 2, '全ジャンル');
  [rows[0]].concat(part).forEach((row, j) => row.forEach((v, c) => im.put(2 + j, c + 1, v)));
  const r = oneRun('取込' + (i + 1));
  console.log(`取込 ${i + 1}：${r.msg.slice(0, 120)}（Apps Script の時間 ${(r.ms / 1000).toFixed(1)} 秒）`);
});
// リストごとのタブを試す：取り込んだ会社に、リスト（歯科・皮膚科・眼科・なし）を付ける（管理ツールから「リスト：名前」に入れたのと同じ）
{ const m = hub.getSheetByName('マスター'); const h = m.getRange(1, 1, 1, m.getLastColumn()).getValues()[0]; const cn = h.indexOf('会社名') + 1, cl = h.indexOf('リスト') + 1;
  const byName = {}; rows.slice(1).forEach((x) => { byName[x[0]] = x[8]; });
  for (let r = 2; r <= m.getLastRow(); r++) { const n = m.cell(r, cn); if (n in byName) m.put(r, cl, byName[n]); } }
// 全部を一括で流す
const dash = hub.getSheetByName('ダッシュボード');
dash.put(3, 2, 'すべて'); dash.put(4, 2, N); dash.put(5, 2, 'OFZA〜送付まで（一括）'); dash.put(6, 2, true);

let tick = 0, lastChange = 0, sig = '';
const MAX_TICKS = 6 * 24 * 21; // 最長 3週間（10分 × 3024）
for (; tick < MAX_TICKS; tick++) {
  // 10分たつ（途中の続きのトリガーがあれば、それも動かす）
  const due = triggers.filter((t) => t.at && t.at <= vnow + 600000);
  vnow += 600000;
  ofzaTool(); formTool(); mailTool(); ofzaRecord();
  oneRun('10分ごと');
  for (const t of due) { if (triggers.includes(t)) oneRun('続き'); }
  if (tick % 36 === 0) {
    const ms2 = master();
    const cnt = {}; ms2.forEach((r) => { const k = String(r['状況']).replace(/（.*/, ''); cnt[k] = (cnt[k] || 0) + 1; });
    const s = JSON.stringify(cnt);
    console.log(`${new RealDate(vnow + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ')}  ${s}`);
    if (s !== sig) { sig = s; lastChange = tick; }
    if (tick - lastChange > 6 * 24 * 3 && !ms2.some((r) => /送付中|OFZA待ち/.test(r['状況']) || r['追撃'] === '予定')) break;
    if (tick - lastChange > 6 * 24 * 5) break;
  }
}

/* ---------------- 結果 ---------------- */
const M = master();
const byState = {}; M.forEach((r) => { byState[r['状況']] = (byState[r['状況']] || 0) + 1; });
const why = {}; M.filter((r) => /要確認|OFZA待ち|送付中/.test(r['状況'])).forEach((r) => { const k = r['状況'] + '｜' + String(r['理由・メモ']).replace(/[0-9０-９]+/g, '#').replace(/（.*$/, '').slice(0, 60); why[k] = (why[k] || 0) + 1; });
const fu = {}; M.forEach((r) => { if (r['追撃']) fu[r['追撃']] = (fu[r['追撃']] || 0) + 1; });
console.log('\n==== 結果 ====');
console.log('送付ブックのタブ', 'フォーム：' + formTabs().map((x) => x.name).join('・'), '／メール：' + mailTabs().map((x) => x.name).join('・'));
console.log('マスターの行数', M.length, '（取込', N, '件・作った重複', dupPlanned, '件）');
console.log('状況', byState);
console.log('止まっている理由', why);
console.log('追撃', fu);
const worst = runs.slice().sort((a, b) => b.ms - a.ms).slice(0, 5);
console.log('Apps Script の時間（長い順）', worst.map((r) => `${r.label} ${(r.ms / 1000).toFixed(1)}秒・呼び出し${r.calls}回`).join(' ／ '));
console.log('回数', runs.length, '回・かかった日数', ((vnow - Date.UTC(2026, 11, 21, 1, 0)) / 86400000).toFixed(1), '日・計算', ((RealDate.now() - t0) / 1000).toFixed(0), '秒');

// 守るべきこと
const errs = [];
const count = (sh, col, first) => { const c = {}; for (let r = first; r <= sh.getLastRow(); r++) { const v = sh.cell(r, col); if (v) c[v] = (c[v] || 0) + 1; } return c; };
const merge = (a) => a.reduce((o, c) => { Object.entries(c).forEach(([k, v]) => { o[k] = (o[k] || 0) + v; }); return o; }, {});
const fcount = merge(formTabs().map((x) => count(x, 13, 2))), mcount = merge(mailTabs().map((x) => count(x, 19, 3)));
Object.entries(fcount).forEach(([k, v]) => { if (v > 1) errs.push('フォームに2回配った：' + k); });
Object.entries(mcount).forEach(([k, v]) => { if (v > 1) errs.push('メールに2回配った：' + k); });
M.forEach((r) => {
  const id = r['管理ID'];
  const got = ['フォーム', 'メール', 'DM'].filter((k) => r[k] === '送信済み');
  if (got.length > 1) errs.push('送れたのに次の手段も送った：' + r['会社名'] + ' ' + got.join('・'));
  if (/^(成約済み|商談済み|画面誘導)NG$/.test(r['OFZA確認']) && (fcount[id] || mcount[id])) errs.push('OFZA NG なのに配った：' + r['会社名']);
  const t = truth[r['会社名']];
  if (t && t.refusal === 'all' && (fcount[id] || mcount[id] || fcount[id + '#DM'])) errs.push('お断り（メール等も）なのに配った：' + r['会社名']);
});
// OFZA に記載していない会社に送っていないか（フォームの G に結果がある行・メールの J 済みの行）
let sentUnrec = 0;
for (const fs1 of formTabs()) for (let r = 2; r <= fs1.getLastRow(); r++) { const v = fs1.cell(r, 7); if (v && v !== '送信待ち' && !recorded[String(fs1.cell(r, 13)).replace(/#DM$/, '')]) sentUnrec++; }
for (const ms of mailTabs()) for (let r = 3; r <= ms.getLastRow(); r++) { if ((ms.cell(r, 10) || ms.cell(r, 12)) && !recorded[ms.cell(r, 19)]) sentUnrec++; }
if (sentUnrec) errs.push('OFZA に記載していない会社に送った：' + sentUnrec + '件');
console.log('OFZA に記載できず止めた', recordFailed, '件');
const dsh = hub.getSheetByName('重複・除外');
const dupCount = dsh ? dsh.getRange(2, 7, Math.max(dsh.getLastRow() - 1, 1), 1).getValues().filter((v) => /^重複/.test(v[0])).length : 0;
console.log('重複・除外タブ', dupCount, '件（作った重複', dupPlanned, '件）');
if (dupCount < dupPlanned * 0.95) errs.push(`重複を見落とした：作った ${dupPlanned}・見つけた ${dupCount}`);
if (worst[0].ms > 330000) errs.push('6分の上限に近い回がある：' + (worst[0].ms / 1000).toFixed(0) + '秒');
const stuck = M.filter((r) => /送付中|OFZA待ち/.test(r['状況'])).length;
if (stuck) errs.push('終わらずに残った行：' + stuck);
console.log(errs.length ? '\nNG\n' + [...new Set(errs)].slice(0, 30).join('\n') + (errs.length > 30 ? `\n…ほか ${errs.length - 30}件` : '') : '\nOK：2回配った行・送れたのに次も送った行・NG やお断りへの配布・取りこぼした重複・6分を超える回・残った行 はありません');
process.exit(errs.length ? 1 : 0);
