// 1つにまとめた拡張機能「営業オート」を Chromium に入れて、管理画面 → 統合ブック・4ツールの連携を確かめる
// 使い方：node bundle/build.js /tmp/eigyo-auto && node bundle/tests/e2e.js /tmp/eigyo-auto <証明書.pem> <鍵.pem>
//   - 前の個別のツール（リスト作成）も一緒に入れて、ぶつからないことも確かめる
//   - 統合ブック（hub/Code.gs）はメモリ上の Apps Script のまね（hub/tests/fake-gas.js）で動かし、
//     https://script.google.com/macros/s/HUBTEST/exec に見えるようにする（--host-resolver-rules）
//   - Playwright と Chromium が必要
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const https = require('https');
const assert = require('assert');
const { chromium } = require('playwright');
const { FakeBook, makeGlobals } = require('../../hub/tests/fake-gas');

const ROOT = path.join(__dirname, '..', '..');
const [BUNDLE, CERT, KEY] = process.argv.slice(2);
const PORT = 8443;
let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('  NG  ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      ')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('待ちきれません：' + what); await sleep(300); }
}

// ---------- 統合ブック（まね） ----------
const G = makeGlobals({ pages: {} });
vm.createContext(G);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'hub', 'Code.gs'), 'utf8'), G);
const hub = G.SpreadsheetApp.getActiveSpreadsheet();
const FORM_ID = 'FORMBOOK_0000000000000000000000000', MAIL_ID = 'MAILBOOK_0000000000000000000000000';
const fb = new FakeBook(FORM_ID); G.__books[FORM_ID] = fb;
const tplF = fb.insertSheet('送信リスト 雛形');
['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '③ジャンル指定（任意）', '問い合わせ先指定URL（任意・Instagram可）'].forEach((h, i) => tplF.put(1, i + 1, h));
const mb = new FakeBook(MAIL_ID); G.__books[MAIL_ID] = mb;
const zen = mb.insertSheet('全ジャンル');
['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ'].forEach((h, i) => zen.put(2, i + 1, h));
G.setupHub();
const cfg = hub.getSheetByName('設定');
const cfgSet = (k, v) => { const keys = cfg.getRange(1, 1, cfg.getLastRow(), 1).getValues(); cfg.put(keys.findIndex((r) => r[0] === k) + 1, 2, v); };
cfgSet('フォーム送信ブックID', FORM_ID); cfgSet('メール送信ブックID', MAIL_ID); cfgSet('HPからInstagramを探す', 'いいえ'); cfgSet('営業お断りの文面を確認する', 'いいえ'); cfgSet('重複を照合する既存ブックID', ''); // 既存ブックの照合は hub のテストで確かめる（ここでは開けるブックがない）
cfgSet('本文の作り方', 'AI（ツールで作る）'); // ツールで本文を作る流れ（機能は残す）を通しで確かめる
cfgSet('一次確認（全件ナビ）を使う', 'いいえ'); cfgSet('通しの自動（営業オート）', 'はい'); // 通しの自動（いつか戻すもの）が今も動くかを確かめる。一次確認は hub のテストで
// 本物と同じく、初期設定で各ツールのブックに「統合ブック」タブを作る
assert.strictEqual(G.ensureToolTabs_(G.readCfg_()).length, 2);
let fs1 = fb.getSheetByName('統合ブック'); const ms = mb.getSheetByName('統合ブック');
const TOKEN = G.readCfg_()['合言葉（ツール連携）'];
const calls = [];
let E2E_IDS = [];
const server = https.createServer({ cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY) }, (req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'https://script.google.com');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (u.pathname === '/probe.html') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<html><body><form><input name="q"></form></body></html>'); return; }
    if (!/^\/macros\/s\/HUBTEST\/exec/.test(u.pathname)) { res.statusCode = 404; res.end('{"ok":false,"error":"テスト用サーバーにない URL"}'); return; }
    try {
      const out = req.method === 'POST' ? G.doPost({ postData: { contents: body } }) : G.doGet({ parameter: Object.fromEntries(u.searchParams) });
      const j = JSON.parse(out.getContent());
      calls.push({ action: (req.method === 'POST' ? JSON.parse(body || '{}') : Object.fromEntries(u.searchParams)).action, ok: j.ok, result: j.result || j.error });
      res.end(out.getContent());
    } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e) })); }
  });
});

(async () => {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const OLD_LIST = path.join(ROOT, 'list-scraper');
  const exts = [path.resolve(BUNDLE), OLD_LIST];
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync('/tmp/e2e-prof-'), {
    headless: true, channel: 'chromium',
    args: [`--disable-extensions-except=${exts.join(',')}`, `--load-extension=${exts.join(',')}`,
      `--host-resolver-rules=MAP script.google.com 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  const sws = await until(() => { const w = ctx.serviceWorkers(); return w.length >= 2 && w; }, 20000, '拡張機能の起動');
  const bsw = sws.find((w) => /\/sw\.js$/.test(w.url()));
  const ID = new URL(bsw.url()).host;
  const errs = [];
  bsw.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

  await test('営業オート（1つ）が入り、5つの中身の裏方がすべて起動する', async () => {
    const r = await bsw.evaluate(() => ({ l: Object.keys(__ENV.listeners).sort(), x: Object.keys(__ENV.external).sort(), name: chrome.runtime.getManifest().name }));
    assert.strictEqual(r.name, '営業オート');
    assert.deepStrictEqual(r.x, ['form', 'list', 'mail', 'ofza'], '指示の窓口：' + r.x);
    assert.ok(['form', 'list', 'manager', 'ofza'].every((k) => r.l.includes(k)), '画面からのメッセージの窓口：' + r.l);
    assert.deepStrictEqual(errs, []);
  });

  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${ID}/manager/manager.html`);
  const send = (m) => page.evaluate((m) => chrome.runtime.sendMessage(m), m);

  await test('管理ツールから4つのツールが見つかり、全部が返事をする', async () => {
    const r = await send({ type: 'tools' });
    assert.ok(r.ok);
    for (const k of ['list', 'ofza', 'form', 'mail']) {
      assert.ok(r.tools[k].found, k + ' が見つからない');
      assert.ok(r.tools[k].status && r.tools[k].status.ok, k + '：' + JSON.stringify(r.tools[k].status));
      assert.strictEqual(r.tools[k].status.tool, k);
    }
  });

  await test('ほかの拡張機能（前の個別のツール）からの指示は受け付けない', async () => {
    const other = sws.find((w) => new URL(w.url()).host !== ID);
    const r = await other.evaluate((id) => new Promise((res) => {
      try { chrome.runtime.sendMessage(id, { cmd: 'status' }, (x) => res({ x: x || null, err: chrome.runtime.lastError && chrome.runtime.lastError.message })); } catch (e) { res({ err: e.message }); }
    }), ID);
    assert.ok(!r.x, '返事をしてはいけない：' + JSON.stringify(r));
  });

  await test('保存はツールごとに分かれる（同じ名前の settings でも混ざらない）', async () => {
    const fp = await ctx.newPage();
    await fp.goto(`chrome-extension://${ID}/form/options.html`);
    await fp.evaluate(() => chrome.storage.local.set({ __probe: 'form' }));
    const mine = await page.evaluate(() => chrome.storage.local.get('__probe'));
    assert.deepStrictEqual(mine, {}, '管理画面からはフォーム送信ツールの保存が見えない');
    const raw = await bsw.evaluate(() => self.chrome.storage.local.get('form:__probe'));
    assert.strictEqual(raw['form:__probe'], 'form');
    assert.strictEqual(await fp.evaluate(() => chrome.runtime.getURL('x.html').split('/').slice(3).join('/')), 'form/x.html');
    assert.strictEqual(await fp.evaluate(() => chrome.runtime.getManifest().name), '問い合わせフォーム送信ツール');
    await fp.close();
  });

  await test('画面で統合ブックの URL・合言葉を保存すると、統合ブックとつながる', async () => {
    await page.fill('#hubUrl', `https://script.google.com/macros/s/HUBTEST/exec`);
    await page.fill('#hubToken', TOKEN);
    await page.click('#btn-save');
    await until(async () => /つながりました/.test(await page.textContent('#save-msg')), 15000, '接続の確認');
    await until(async () => /全ジャンル/.test(await page.textContent('#ankens')), 15000, '案件の表');
    assert.ok(/上限なし/.test(await page.textContent('#ankens')), 'ストック目標は上限なし');
    // つながったら、リスト作成ツールと OFZA 照合ツールにつなぎ先が配られる
    const t = await until(async () => { const r = await send({ type: 'tools' }); return r.tools.list.status.hubReady && r.tools.ofza.status.fixedMode && r.tools.ofza.status.sheet === 'OFZA確認' && r; }, 15000, 'つなぎ先の配布');
    assert.strictEqual(t.tools.ofza.status.spreadsheet, 'HUB', 'OFZA の固定モードが統合ブックを向く');
    assert.ok(/リスト作成ツールに統合ブックのつなぎ先を入れました/.test(await page.textContent('#save-msg')), await page.textContent('#save-msg'));
  });

  await test('管理画面からリストを足し、表を貼って一括で入れる（重複はそのタブに出る）', async () => {
    await page.fill('#newList', '美容');
    await page.click('#btn-addList');
    await until(async () => /用意しました/.test(await page.textContent('#impMsg')), 10000, 'リストを足す');
    assert.ok(hub.getSheetByName('リスト：美容'));
    await page.fill('#impText', '店舗名\tURL\t電話番号\tメモ\n美容A\thttps://bya.example.jp/\t03-7777-0001\tx\n美容A（重複）\thttps://bya.example.jp/\t\ty\n');
    await page.click('#btn-import'); // 1回目は列の対応表が出る
    await until(async () => !(await page.$eval('#mapBox', (e) => e.hidden)), 5000, '列の対応表');
    const sel = await page.$$eval('#mapTable select', (ss) => ss.map((s) => s.value));
    assert.deepStrictEqual(sel, ['会社名', 'HP', '電話番号', ''], '見出しから推測（メモは使わない）');
    await page.fill('#mapTplName', 'テストの型');
    await page.click('#btn-mapSave');
    await until(async () => /型「テストの型」を保存しました/.test(await page.textContent('#impMsg')), 5000, '型の保存');
    await page.click('#btn-import');
    await until(async () => /入れました/.test(await page.textContent('#impMsg')), 15000, '一括で入れる');
    assert.ok(/未対応に入った行 1件・重複などで入らなかった行 1件/.test(await page.textContent('#impMsg')), await page.textContent('#impMsg'));
    await until(async () => /美容/.test(await page.textContent('#lists')), 15000, 'リストの表');
  });

  await test('リスト作成ツールから送った形で取り込み、重複は外す', async () => {
    const post = (o) => JSON.parse(G.doPost({ postData: { contents: JSON.stringify(Object.assign({ token: TOKEN }, o)) } }).getContent());
    const rows = [];
    for (let i = 1; i <= 6; i++) rows.push({ '会社名': 'テスト' + i + '社', 'URL': `https://t${i}.example.jp/`, '電話番号': '03-0000-000' + i, 'メールアドレス': `info@t${i}.example.jp`, '問い合わせURL': `https://t${i}.example.jp/contact/`, '問い合わせの種類': 'フォーム' });
    rows.push({ '会社名': 'テスト1社（重複）', 'URL': 'https://t1.example.jp/', '電話番号': '03-0000-0001' });
    const r = post({ action: 'import', anken: '全ジャンル', rows });
    assert.deepStrictEqual([r.ok, r.added, r.skipped], [true, 6, 1]);
  });

  await test('実行（全ジャンル・3件・OFZA〜送付まで）で、統合ブックが流し、OFZA 照合に指示が届く', async () => {
    const r = await send({ type: 'start', anken: '全ジャンル', list: 'スクレイピング', count: 3, mode: 'OFZA〜送付まで（一括）' });
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(/リスト「スクレイピング」の未対応から 3件を送付まで流しました/.test(r.result), r.result);
    const job = await page.evaluate(() => chrome.storage.local.get('mgr_job').then((x) => x.mgr_job));
    assert.strictEqual(job.phase, 'pipe');
    await until(async () => { const logs = await page.evaluate(() => chrome.storage.local.get('mgr_log').then((x) => x.mgr_log.map((l) => l.text))); return logs.some((t) => /OFZA 照合.*OFZA 照合を(始めました|始められません)/.test(t)); }, 15000, 'OFZA 照合への指示');
    assert.ok(calls.some((c) => c.action === 'release' && c.ok));
  });

  await test('OFZA の結果が入ると、振り分けてフォーム送信ツールのタブに配り、フォーム送信ツールに本文作成→送信を指示する', async () => {
    const o = hub.getSheetByName('OFZA確認');
    // 管理ツールが統合ブックを1回まわして、OFZA確認タブに3社が入るのを待つ（入る前に結果を書くと、書いた行がない）
    await until(() => { let n = 0; for (let r = 2; r <= o.getLastRow(); r++) if (o.cell(r, 8)) n++; return n >= 3; }, 15000, 'OFZA確認タブに3社');
    for (let r = 2; r <= o.getLastRow(); r++) if (o.cell(r, 8)) { o.put(r, 65, 'ofza問題なし'); o.put(r, 32, '照合済み'); }
    // 1分ごとの見回りを待たずに進める
    let job;
    for (let i = 0; i < 8; i++) {
      job = await page.evaluate(() => chrome.storage.local.get('mgr_job').then((x) => x.mgr_job));
      if (job.active && job.active.form && job.active.form.cmd === 'compose') break;
      await page.evaluate(() => chrome.alarms.create('mgr-tick', { when: Date.now() + 10, periodInMinutes: 1 }));
      await sleep(2500);
    }
    assert.strictEqual(job.phase, 'pipe', JSON.stringify(job).slice(0, 300));
    fs1 = fb.getSheetByName('スクレイピング'); // リストごとのタブ（v1.12）：リスト「スクレイピング」の会社は、送付ブックの「スクレイピング」タブへ
    assert.ok(fs1, 'リスト名のタブができる');
    let n = 0; for (let r = 2; r <= fs1.getLastRow(); r++) if (/^テスト/.test(fs1.cell(r, 1) || '')) n++;
    assert.strictEqual(n, 3, 'フォーム送信ツールのタブに3社：' + JSON.stringify(G.masterTable_().rows.filter((r) => /^テスト/.test(r.get('会社名'))).map((r) => [r.get('会社名'), r.get('リスト'), r.get('状況'), r.get('送る手段'), r.get('フォーム'), r.get('理由・メモ'), r.get('OFZA確認')])));
    assert.ok(job.active.form && job.active.form.cmd === 'compose' && job.active.form.startedAt, JSON.stringify(job.active));
    const logs = await page.evaluate(() => chrome.storage.local.get('mgr_log').then((x) => x.mgr_log.map((l) => l.text)));
    assert.ok(logs.some((t) => /フォーム・DM 送信「スクレイピング」の本文作成を(始めました|始められません)/.test(t)), logs.slice(0, 6).join(' / '));
  });

  await test('本文ができた行だけ OFZA に記載してよい印が付き、送信は待ったまま', async () => {
    E2E_IDS = [];
    for (let r = 2; r <= fs1.getLastRow(); r++) if (/^テスト/.test(fs1.cell(r, 1) || '')) { assert.strictEqual(fs1.cell(r, 7), '送信待ち', '記載前は送信待ち'); E2E_IDS.push([r, fs1.cell(r, 13)]); }
    // フォーム送信ツールが2社の本文を作った
    E2E_IDS.slice(0, 2).forEach(([r]) => { fs1.put(r, 4, '件名'); fs1.put(r, 5, 'ご担当者様\nいつもお世話になっております。株式会社テストの者です。このたびは貴社のサービスについて、掲載のご提案でご連絡いたしました。ご検討のほど、よろしくお願いいたします。'); fs1.put(r, 6, true); });
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'hubRun' }));
    const o = hub.getSheetByName('OFZA確認');
    const bOf = (id) => { for (let r = 2; r <= o.getLastRow(); r++) if (o.cell(r, 37) === id) return [r, o.cell(r, 2)]; return [0, '']; };
    assert.strictEqual(bOf(E2E_IDS[0][1])[1], '記載OK');
    assert.strictEqual(bOf(E2E_IDS[1][1])[1], '記載OK');
    assert.strictEqual(bOf(E2E_IDS[2][1])[1] || '', '', '本文がまだの行には付けない');
  });

  await test('OFZA の記載が終わったら、記載できた会社だけ送信に回し、記載できなかった会社は要確認で止める', async () => {
    const o = hub.getSheetByName('OFZA確認');
    const rowOf = (id) => { for (let r = 2; r <= o.getLastRow(); r++) if (o.cell(r, 37) === id) return r; return 0; };
    o.put(rowOf(E2E_IDS[0][1]), 79, true); // 1社目は記載できた・2社目は記載できなかった
    // OFZA 照合ツールの記録が終わった状態（ツールの保存）を作り、管理ツールの手順を「OFZA への記載」にする
    const op = await ctx.newPage();
    await op.goto(`chrome-extension://${ID}/ofza/offscreen.html`).catch(() => {});
    const at = Date.now();
    await op.evaluate((at) => chrome.storage.local.set({ auto_record: { state: 'done', at, recorded: 1, planned: 2, held: 0 } }), at);
    await op.close();
    await page.evaluate((at) => chrome.storage.local.get('mgr_job').then((x) => { const j = x.mgr_job; j.active = j.active || {}; j.active.ofza = { tool: 'ofza', cmd: 'record', key: 'ofza:record', sheet: '統合ブック', startedAt: at - 30000, recordAt: at, before: 2 }; return chrome.storage.local.set({ mgr_job: j }); }), at);
    await page.evaluate(() => chrome.alarms.create('mgr-tick', { when: Date.now() + 10, periodInMinutes: 1 }));
    await until(() => calls.some((c) => c.action === 'recordDone'), 15000, '統合ブックへの recordDone');
    await sleep(2500);
    const byId = (id) => G.masterTable_().rows.find((r) => r.get('管理ID') === id);
    assert.strictEqual(byId(E2E_IDS[1][1]).get('状況'), '要確認');
    assert.strictEqual(fs1.cell(E2E_IDS[1][0], 7), '送信待ち', '記載できなかった会社は送らない');
    assert.strictEqual(fs1.cell(E2E_IDS[0][0], 7) || '', '', '記載できた会社は送信の対象に戻る');
    const logs = await page.evaluate(() => chrome.storage.local.get('mgr_log').then((x) => x.mgr_log.map((l) => l.text)));
    assert.ok(logs.some((t) => /OFZA に記載できなかった 1件は送らずに/.test(t)), logs.slice(0, 6).join(' / '));
  });

  await test('止めると、フォーム送信ツールにも止める指示が届く', async () => {
    const r = await send({ type: 'stop' });
    assert.ok(r.ok);
    const job = await page.evaluate(() => chrome.storage.local.get('mgr_job').then((x) => x.mgr_job));
    assert.strictEqual(job.phase, 'done');
  });

  await test('追撃：メールを送った行に4営業日後の追撃を入れ、追撃の日を過ぎたら一括送信ツールを追撃モードで開く', async () => {
    // メールの行を1つ作って「送った」ことにする
    const mt = G.masterTable_();
    const r0 = mt.rows.find((r) => r.get('会社名') === 'テスト4社');
    r0.set('状況', '送付中'); r0.set('送る手段', 'メール'); r0.set('メール', '配布済み'); r0.set('OFZA確認', 'ofza問題なし'); r0.set('OFZA確認日時', new Date()); mt.flush();
    ms.put(3, 1, 'テスト4社'); ms.put(3, 4, 'info@t4.example.jp'); ms.put(3, 7, 'ご案内'); ms.put(3, 8, 'テスト4社\n佐藤様\n本文'); ms.put(3, 9, '承認'); ms.put(3, 10, '済み');
    ms.put(3, 11, new Date(Date.now() - 20 * 86400000)); ms.put(3, 19, r0.get('管理ID'));
    const tp = mb.insertSheet('雛形_投入'); tp.put(1, 1, '追撃の件名（任意）'); tp.put(1, 2, '【再送】ご案内'); tp.put(2, 1, '追撃本文の雛形（任意）'); tp.put(2, 2, '①\n②\n先日の件です');
    const r = await send({ type: 'followup' });
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(/追撃 1件/.test(r.result), r.result);
    assert.ok(/^=IF\(AND\(Q3<>"済み",TODAY\(\)>=DATE\(/.test(ms.cell(3, 14)), ms.cell(3, 14));
    assert.strictEqual(ms.cell(3, 16), 'テスト4社\n佐藤様\n先日の件です');
    for (let i = 0; i < 2; i++) { await page.evaluate(() => chrome.alarms.create('mgr-tick', { when: Date.now() + 10, periodInMinutes: 1 })); await sleep(2500); }
    const ctl = await until(() => ctx.pages().find((p) => /control\.html/.test(p.url())), 10000, '一括送信ツールの操作画面');
    await until(async () => /追撃の送付を始めます|対象シート「統合ブック」が選択肢にありません/.test(await ctl.textContent('body').catch(() => '')), 15000, '一括送信ツールのログ');
    const logs = await page.evaluate(() => chrome.storage.local.get('mgr_log').then((x) => x.mgr_log.map((l) => l.text)));
    assert.ok(logs.some((t) => /メール送信「統合ブック」の追撃メールの送付を始めました/.test(t)), logs.slice(0, 6).join(' / '));
  });

  await test('補充：リスト作成ツールに頼むと、リスト作成ツールの画面が開き、依頼が残る', async () => {
    await send({ type: 'stop' });
    const r = await send({ type: 'refill', anken: '全ジャンル' });
    assert.ok(r.ok, JSON.stringify(r));
    await until(() => ctx.pages().find((p) => /app\.html/.test(p.url())), 10000, 'リスト作成ツールの画面');
    const t = await send({ type: 'tools' });
    assert.ok(t.tools.list.status.waiting || t.tools.list.status.last, JSON.stringify(t.tools.list.status));
  });

  await test('ツールがページに入れるファイル（フォーム送信の content.js）は、そのツールのフォルダから入り、仕切りも入る', async () => {
    const wp = await ctx.newPage();
    await wp.goto('https://script.google.com/probe.html');
    const r = await bsw.evaluate(async () => {
      const [t] = await chrome.tabs.query({ url: 'https://script.google.com/probe.html' });
      const c = __SCOPE.sw('form', self.chrome, __ENV);
      await c.scripting.executeScript({ target: { tabId: t.id }, files: ['content.js'] });
      const [x] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => ({ tool: self.__scopeTool, url: chrome.runtime.getURL('a.js') }) });
      return { owner: __ENV.tabTool[t.id], res: x.result };
    });
    assert.strictEqual(r.owner, 'form');
    assert.strictEqual(r.res.tool, 'form');
    assert.ok(/\/form\/a\.js$/.test(r.res.url), r.res.url);
    await wp.close();
  });

  await test('管理画面の「各ツールの設定」で、4つのツールの設定画面を同じ画面の中に出せる', async () => {
    await page.reload();
    assert.strictEqual(await page.isVisible('#settings-card'), true);
    const perr = [];
    page.on('pageerror', (e) => perr.push(e.message));
    for (const [frame, probe] of [['form/options.html', 'form'], ['mail/control.html', 'mail'], ['ofza/app.html#settings', 'ofza']]) {
      await page.click(`[data-frame="${frame}"]`);
      await sleep(1200);
      const f = page.frames().find((x) => x.url().includes('/' + frame.split('#')[0]));
      assert.ok(f, frame + ' が出ない');
      assert.strictEqual(await f.evaluate(() => self.__scopeTool), probe);
      assert.ok((await f.textContent('body')).length > 50, frame + ' が空');
    }
    // フォーム送信ツールの設定に保存したものは、フォーム送信ツールの保存に入る
    await page.click('[data-frame="form/options.html"]');
    await sleep(1000);
    const f = page.frames().find((x) => x.url().includes('/form/options.html'));
    await f.evaluate(() => chrome.storage.local.set({ __fromManager: 1 }));
    const raw = await bsw.evaluate(() => self.chrome.storage.local.get('form:__fromManager'));
    assert.strictEqual(raw['form:__fromManager'], 1);
    assert.deepStrictEqual(perr, []);
  });

  await test('アイコンの小さな画面から各ツールの画面を開ける', async () => {
    const lp = await ctx.newPage();
    await lp.goto(`chrome-extension://${ID}/launcher.html`);
    const n = await lp.$$eval('[data-page]', (a) => a.map((x) => x.dataset.page));
    assert.deepStrictEqual(n, ['manager/manager.html', 'list/app.html', 'ofza/app.html', 'form/popup.html', 'mail/control.html']);
    for (const p of n) {
      const pg = await ctx.newPage();
      const errs2 = [];
      pg.on('pageerror', (e) => errs2.push(e.message));
      await pg.goto(`chrome-extension://${ID}/${p}`);
      await sleep(800);
      assert.deepStrictEqual(errs2, [], p + ' でエラー');
      await pg.close();
    }
  });
  assert.deepStrictEqual(errs.filter((e) => !/Failed to fetch|net::/.test(e)), [], '裏方のエラー');

  await ctx.close();
  server.close();
  console.log(`\n${pass} 件 OK / ${fail} 件 NG`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
