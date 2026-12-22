#!/usr/bin/env node
// 回帰テスト：保存したHTMLを本物のChrome（ヘッドレス）で開き、content.js の判定を確かめる。
// 本物のサイトには一切アクセスせず、送信もしない（https://fs.test/ を tests/ フォルダに差し替える）。
// 使い方：  npm i -D playwright   （初回のみ。PCの Chrome を使います）
//           node tests/run.js            … 全件
//           node tests/run.js MW         … 名前に「MW」を含むケースだけ
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const cases = require('./cases');
const { PRESS } = cases;

function loadPlaywright() {
  try { return require('playwright'); } catch (e) { /* グローバルを探す */ }
  try { return require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); } catch (e) { /* noop */ }
  console.error('playwright が見つかりません。 npm i -D playwright を実行してください');
  process.exit(2);
}

// 拡張機能の初期設定と同じ送信者・除外キーワード
function extDefaults() {
  const ctx = { self: {} };
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'defaults.js'), 'utf8'), ctx);
  const bg = fs.readFileSync(path.join(EXT, 'background.js'), 'utf8');
  const kw = vm.runInNewContext(bg.match(/const DEFAULT_KEYWORDS = (\[[\s\S]*?\]);/)[1]);
  return { sender: ctx.self.FS_DEFAULT_PROFILES[0], keywords: kw };
}

// 期待値との部分一致（関数は判定式、配列・値は一致）
function check(actual, expected, where, errs) {
  for (const k of Object.keys(expected || {})) {
    const e = expected[k], a = actual == null ? undefined : actual[k];
    const at = `${where}.${k}`;
    if (typeof e === 'function') { if (!e(a)) errs.push(`${at}: 条件に合いません（実際: ${JSON.stringify(a)}）`); }
    else if (e === true) { if (!a) errs.push(`${at}: 値が入っていません`); }
    else if (Array.isArray(e)) { if (JSON.stringify(a || []) !== JSON.stringify(e)) errs.push(`${at}: 期待 ${JSON.stringify(e)} / 実際 ${JSON.stringify(a)}`); }
    else if (e && typeof e === 'object') check(a, e, at, errs);
    else if (a !== e) errs.push(`${at}: 期待 ${JSON.stringify(e)} / 実際 ${JSON.stringify(a)}`);
  }
}

// background.js の原因コードの決め方（chrome API はダミー）
function causeTests() {
  const dummy = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : dummy), apply: () => dummy });
  const ctx = { chrome: dummy, self: {}, console, setTimeout: () => 0, setInterval: () => 0 };
  ctx.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx));
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), ctx);
  const T = [
    ['送信済み', '', ''], ['営業禁止', '「営業禁止」: …', 'E12'], ['重複', '同じHPに送信済み', 'E13'],
    ['フォームなし', '問い合わせページへのリンクが見つかりません', 'E02'], ['フォームなし', '問い合わせフォームが見つかりません（3ページ確認）', 'E03'],
    ['送信失敗', 'HPを開けませんでした: net::ERR', 'E01'], ['送信失敗', 'ページが2分以上応答しないため打ち切り', 'E01'],
    ['要手動', 'reCAPTCHAが20秒以内に解除されなかったためスキップ', 'E11'], ['要手動', '本文が文字数の上限を超えています', 'E07'],
    ['要手動', '送信していません（送信前の確認で停止）: …', 'E07'], ['要手動', 'サイト側で送信が受け付けられませんでした（spam）', 'E10'],
    ['要手動', '入力エラーを直せませんでした（電話）', 'E06'], ['送信失敗', '送信ボタンが見つかりません', 'E03'],
    ['要確認', '送信ボタンは押したが完了画面を確認できず', 'E09'], ['要確認', '送信ボタンを押した後、2分以上結果を確認できませんでした', 'E09'],
    ['要確認', '作業用タブが見つかりません', 'E09'], ['送信可能', '', '']
  ];
  const errs = [];
  for (const [st, note, want] of T) { const got = ctx.inferCause(st, note); if (got !== want) errs.push(`inferCause(${st}, ${note}) = ${got}（期待 ${want}）`); }
  return errs;
}

// Instagram DM：アカウント名の読み取りと、シート側の振り分け（L列「問い合わせ先指定URL」）
function igUnitTests() {
  const errs = [];
  const IG = require(path.join(EXT, 'instagram.js'));
  const H = [['https://www.instagram.com/Test_Shop/', 'test_shop'], ['instagram.com/shop.b?hl=ja', 'shop.b'], ['@cafe_c', 'cafe_c'],
    ['https://www.instagram.com/p/AbC123/', ''], ['https://example.com/', ''], ['https://notinstagram.com/x', '']];
  for (const [v, want] of H) if (IG.handle(v) !== want) errs.push(`handle(${v}) = ${IG.handle(v)}（期待 ${want}）`);
  if (!IG.isInstagram('https://www.instagram.com/p/AbC123/') || IG.isInstagram('https://example.com/')) errs.push('isInstagram の判定が違います');
  const w = [IG.waitMs(120, 300, 0), IG.waitMs(120, 300, 1), IG.waitMs(10, 5, 0.5)];
  if (w[0] !== 120000 || w[1] !== 300000 || w[2] !== 30000) errs.push('待ち時間 ' + w.join(','));
  if (IG.DEFAULTS.dmEnabled !== false || IG.DEFAULTS.dmMode !== 'fill') errs.push('DM の初期値はオフ・入力のみであること');

  // Apps Script をダミーのシートで動かす
  const gs = { console };
  vm.createContext(gs);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8'), gs);
  const grid = [
    ['会社名', 'HP', '電話', '件名', '本文', '済', 'ステータス', '日時', '理由', '文字数', 'ジャンル', '問い合わせ先指定URL'],
    ['A社', 'https://a.example.jp/', '', 's', '本文A', true, '', '', '', '', '', ''],
    ['B店', 'https://b.example.jp/', '', 's', '本文B', true, '', '', '', '', '', 'https://www.instagram.com/b_shop/'],
    ['C店', 'https://www.instagram.com/c_shop/', '', 's', '本文C', true, '', '', '', '', '', ''],
    ['D社', 'https://d.example.jp/', '', 's', '本文D', true, '', '', '', '', '', 'https://d.example.jp/form/'],
    ['E店', 'https://e.example.jp/', '', 's', '本文E', true, '', '', '', '', '', '@b_shop'],
    ['F店', 'https://f.example.jp/', '', 's', '', false, '', '', '', '', '', '@f_shop']
  ];
  const sheet = {
    getName: () => 'テスト', getLastRow: () => grid.length, getMaxColumns: () => 12, getLastColumn: () => 12,
    getRange: (r, c, n, m) => { const g = () => grid.slice(r - 1, r - 1 + (n || 1)).map((row) => row.slice(c - 1, c - 1 + (m || 1))); return { getValues: g, getDisplayValues: g }; }
  };
  const ss = { getSheetByName: (n) => (n === 'テスト' ? sheet : null), getSheets: () => [sheet] };
  gs.keywords_ = () => [];
  const form = gs.list_(ss, 'テスト', 50, false);
  const dm = gs.list_(ss, 'テスト', 50, false, 'dm');
  // 統合ブックのタブ：M列に管理ID・Q列に OFZA状況。記載済み（送付許可）の行だけが候補（G列が空でも、記載前は送らない）
  {
    const H = ['会社名', 'HP', '電話', '件名', '本文', '済', 'ステータス', '日時', '理由', '文字数', 'ジャンル', '問い合わせ先指定URL', '管理ID（統合ブック）', 'N', 'O', 'P', 'OFZA状況'];
    const g2 = [H,
      ['P社', 'https://p.example.jp/', '', 's', '本文', true, '', '', '', '', '', '', 'H1', '', '', '', '記載済み（送付許可）'],
      ['Q社', 'https://q.example.jp/', '', 's', '本文', true, '', '', '', '', '', '', 'H2', '', '', '', '記載前（本文済み）'],
      ['R社', 'https://r.example.jp/', '', 's', '本文', true, '', '', '', '', '', '', 'H3', '', '', '', ''],
      ['S社', 'https://s.example.jp/', '', 's', '本文', true, '送信待ち', '', '', '', '', '', 'H4', '', '', '', '記載済み（送付許可）']];
    const sh2 = { getName: () => '統合ブック', getLastRow: () => g2.length, getMaxColumns: () => 17, getLastColumn: () => 17,
      getRange: (r, c, n, m) => { const g = () => g2.slice(r - 1, r - 1 + (n || 1)).map((row) => row.slice(c - 1, c - 1 + (m || 1))); return { getValues: g, getDisplayValues: g }; } };
    const ss2 = { getSheetByName: (n) => (n === '統合ブック' ? sh2 : null), getSheets: () => [sh2] };
    const got = gs.list_(ss2, '統合ブック', 50, false);
    const names = (got.rows || []).map((x) => x.company || x.url);
    if ((got.rows || []).length !== 1 || !/p\.example/.test(JSON.stringify(got.rows[0]))) throw new Error('統合ブックの OFZA状況による絞り込みが違う：' + JSON.stringify(names));
    console.log('✓ 統合ブックのタブは OFZA状況が「記載済み（送付許可）」の行だけを送る（記載前・空欄・送信待ちは送らない）');
  }
  const names = (j) => j.rows.map((r) => r.company).join(',');
  if (names(form) !== 'A社,D社') errs.push(`フォームで送る行: ${names(form)}（期待 A社,D社）`);
  if (names(dm) !== 'B店,C店') errs.push(`DM で送る行: ${names(dm)}（期待 B店,C店。E店は同じアカウントなので1件にまとめる）`);
  if (dm.pending !== 3) errs.push(`DM の残り件数 ${dm.pending}（期待 3）`);
  const d = form.rows.find((r) => r.company === 'D社');
  if (!d || d.target !== 'https://d.example.jp/form/') errs.push('D社の問い合わせ先指定URLが渡っていません');
  const b = dm.rows.find((r) => r.company === 'B店');
  if (!b || b.handle !== 'b_shop' || b.body !== '本文B') errs.push('B店のアカウント名・本文が渡っていません');
  return errs;
}

// Instagram DM：裏側の流れ（dm.js）を、chrome API とシートをまねた環境で動かす（ネットにも Instagram にも出ない）
async function dmFlowTests() {
  const out = [];
  const run = async (opts) => {
    const store = { settings: Object.assign({ source: 'sheet', dmEnabled: true, dmMode: 'auto', dmMinSec: 120, dmMaxSec: 300, dmDailyLimit: 2 }, opts.settings || {}) };
    Object.assign(store, opts.store || {});
    const calls = [];
    const rows = opts.rows;
    let page = { login: false, notFound: false, blocked: '', messageButton: true, composer: false };
    const pressed = [];
    const handlers = { alarm: [] };
    const listener = () => ({ addListener: (f) => { (handlers.x = handlers.x || []).push(f); } });
    const chrome = {
      storage: { local: { get: async (k) => { const o = {}; [].concat(k).forEach((x) => { if (x in store) o[x] = JSON.parse(JSON.stringify(store[x])); }); return o; },
        set: async (o) => { Object.assign(store, JSON.parse(JSON.stringify(o))); } }, onChanged: listener() },
      tabs: { create: async () => ({ id: 7 }), get: async () => ({ id: 7, status: 'complete', url: 'https://www.instagram.com/x/' }), update: async (id, u) => { if (u.url) { calls.push('open ' + u.url); page = Object.assign({}, (opts.pages || {})[u.url] || { messageButton: true }, { composer: false }); } return {}; },
        remove: async () => {}, sendMessage: async () => {}, onRemoved: listener(), onUpdated: listener() },
      scripting: { executeScript: async (o) => {
        if (o.files) return [{}];
        const src = String(o.func);
        if (src.includes('state()')) return [{ result: Object.assign({}, page) }];
        if (src.includes('dismiss()')) return [{ result: false }];
        if (src.includes('openMessage()')) { if (page.messageButton) page.composer = true; return [{ result: { ok: page.messageButton } }]; }
        if (src.includes('fill(')) { calls.push('fill'); return [{ result: { ok: true } }]; }
        if (src.includes('banner(')) { calls.push('banner'); return [{ result: true }]; }
        if (src.includes('send()')) { pressed.push(o.args); calls.push('send'); return [{ result: { ok: true } }]; }
        if (src.includes('sent(')) return [{ result: { empty: true, shown: true, blocked: page.afterBlocked || '' } }];
        return [{}];
      }, registerContentScripts: async () => {}, unregisterContentScripts: async () => {} },
      alarms: { create: (n, o) => calls.push('alarm ' + n + (o && o.when ? ' +' + Math.round((o.when - Date.now()) / 1000) + 's' : '')), clear: () => {}, onAlarm: { addListener: (f) => handlers.alarm.push(f) } },
      runtime: { onMessage: listener(), onMessageExternal: listener(), onInstalled: listener(), onStartup: listener() }, power: { requestKeepAwake() {}, releaseKeepAwake() {} },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {} }
    };
    const sheet = [];
    const ctx = { chrome, self: {}, console, URL, AbortController, TextEncoder, crypto: globalThis.crypto,
      setTimeout: (f) => setImmediate(f), clearTimeout: () => {}, setInterval: () => 0 };   // 待ち時間はすべて0にする
    ctx.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx));
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), ctx);
    let listed = false;
    ctx.gas = async (p) => {
      if (p.action === 'dmList') { const r = listed ? [] : rows; listed = true; return { ok: true, sheet: 'テスト', rows: JSON.parse(JSON.stringify(r)), pending: r.length }; }
      if (p.action === 'claim') return { ok: true, claimed: true };
      if (p.action === 'mark') { sheet.push([p.row, '送信中']); return { ok: true }; }
      if (p.action === 'result') { sheet.push([p.row, p.status, p.note]); return { ok: true }; }
      return { ok: false };
    };
    const r = await ctx.dmMessage({ type: 'dmStart' });
    for (let i = 0; i < 50; i++) await new Promise((res) => setImmediate(res));
    // 待ち時間が過ぎたことにして、次の行へ進める（アラームの代わり）
    for (let k = 0; k < 6; k++) {
      await ctx.dmMutate((x) => { x.nextAt = 0; });
      for (const f of handlers.alarm) f({ name: 'fs-dm-next' });
      for (let i = 0; i < 50; i++) await new Promise((res) => setImmediate(res));
    }
    return { r, calls, sheet, store, pressed, ctx };
  };
  const R = (n, h, body) => ({ row: n, company: h + '店', url: 'https://' + h + '.example.jp/', target: 'https://www.instagram.com/' + h + '/', handle: h, body: body || '本文' + h });
  {
    const errs = [];
    const x = await run({ settings: { dmEnabled: false }, rows: [R(2, 'a')] });
    if (x.r.ok !== false || x.calls.some((c) => c.startsWith('open'))) errs.push('オフなのに開始しました');
    out.push(['Instagram DM 流れ：初期オフのときは開始できない', errs]);
  }
  {
    const errs = [];
    const x = await run({ rows: [R(2, 'a'), R(3, 'b'), R(4, 'c')] });
    const sent = x.sheet.filter((s) => s[1] === '送信済み').map((s) => s[0]);
    if (JSON.stringify(sent) !== '[2,3]') errs.push('送信済みの行: ' + JSON.stringify(sent) + '（期待 [2,3]：上限2件で止まる）');
    if (x.sheet.some((s) => s[0] === 4)) errs.push('上限を超えて4行目に触りました');
    if (!x.sheet.some((s) => s[0] === 2 && s[1] === '送信中')) errs.push('送信ボタンの前に「送信中」にしていません');
    const waits = x.calls.filter((c) => /alarm fs-dm-next \+\d+s/.test(c)).map((c) => Number(c.match(/\+(\d+)s/)[1]));
    if (!waits.length || waits.some((w) => w < 119 || w > 300)) errs.push('次の DM までの待ち時間: ' + JSON.stringify(waits));
    if (x.store.dmDaily.count !== 2 || !x.store.dmSent.a || !x.store.dmSent.b) errs.push('今日の件数・送信済みアカウントの記録: ' + JSON.stringify([x.store.dmDaily, x.store.dmSent]));
    if (!/上限/.test((x.store.dm.log || []).join('\n'))) errs.push('上限で止まったことがログにありません');
    out.push(['Instagram DM 流れ：自動送信・送信中→送信済みをシートに記録・ランダム待ち・1日の上限で停止', errs]);
  }
  {
    const errs = [];
    const x = await run({ rows: [R(2, 'a'), R(3, 'b')], store: { dmSent: { a: 1 } } });
    const a = x.sheet.find((s) => s[0] === 2);
    if (!a || a[1] !== '重複') errs.push('送信済みのアカウントが「重複」になりません: ' + JSON.stringify(a));
    if (x.pressed.length !== 1) errs.push('送信ボタンを押した回数 ' + x.pressed.length + '（期待 1）');
    out.push(['Instagram DM 流れ：送ったことのあるアカウントには送らない', errs]);
  }
  {
    const errs = [];
    const x = await run({ settings: { dmMode: 'fill' }, rows: [R(2, 'a'), R(3, 'b')] });
    if (x.pressed.length) errs.push('入力のみモードで送信ボタンを押しました');
    if (!x.calls.includes('banner')) errs.push('案内が出ていません');
    if (x.sheet.some((s) => s[0] === 3)) errs.push('利用者の返事を待たずに次の行へ進みました');
    const tok = x.store.dm.job && x.store.dm.job.token;
    await x.ctx.dmMessage({ type: 'dmConfirm', action: 'sent', token: tok });
    const a = x.sheet.find((s) => s[0] === 2 && s[1] === '送信済み');
    if (!a) errs.push('「送った → 次へ」で送信済みになりません');
    out.push(['Instagram DM 流れ：入力のみモードは送信を押さず、利用者の「送った」で記録', errs]);
  }
  {
    const errs = [];
    const x = await run({ rows: [R(2, 'a'), R(3, 'b')], pages: { 'https://www.instagram.com/a/': { login: true } } });
    if (x.pressed.length) errs.push('ログイン切れなのに送信しました');
    const a = x.sheet.find((s) => s[0] === 2);
    if (!a || a[1] !== '') errs.push('ログイン切れの行を空欄に戻していません: ' + JSON.stringify(a));
    if (x.store.dm.running) errs.push('止まっていません');
    out.push(['Instagram DM 流れ：ログインしていなければ行を空欄に戻して全体を止める', errs]);
  }
  {
    const errs = [];
    const x = await run({ rows: [R(2, 'a'), R(3, 'b')], pages: { 'https://www.instagram.com/a/': { messageButton: true, afterBlocked: '後でもう一度実行してください' } } });
    const a = x.sheet.find((s) => s[0] === 2 && s[1] === '要確認');
    if (!a) errs.push('制限のお知らせの行が「要確認」になりません');
    if (x.pressed.length !== 1 || x.store.dm.running) errs.push('制限のお知らせの後も続けました');
    out.push(['Instagram DM 流れ：送信後に制限のお知らせが出たら全体を止める', errs]);
  }
  {
    const errs = [];
    const x = await run({ rows: [R(2, 'a'), R(3, 'b')], pages: { 'https://www.instagram.com/a/': { messageButton: false }, 'https://ig.me/m/a': { messageButton: false } } });
    const a = x.sheet.find((s) => s[0] === 2);
    if (!a || a[1] !== 'DM不可') errs.push('メッセージボタンのない行: ' + JSON.stringify(a));
    if (!x.sheet.some((s) => s[0] === 3 && s[1] === '送信済み')) errs.push('次の行へ進んでいません');
    out.push(['Instagram DM 流れ：DMできないアカウントは「DM不可」にして次へ', errs]);
  }
  return out;
}

// Instagram DM：画面の部品（ig-page.js）を、Instagram をまねたテストページで確かめる（本物の Instagram には接続しない・送信もしない）
async function igPageTests(ctx) {
  const igJs = path.join(EXT, 'ig-page.js');
  const out = [];
  const open = async (name) => { const p = await ctx.newPage(); await p.goto('https://fs.test/fixtures/instagram/' + name); await p.addScriptTag({ path: igJs }); return p; };
  const text = '中央台たなか眼科\n田中様\n\nお世話になっております。';
  {
    const errs = []; const p = await open('profile.html');
    let st = await p.evaluate(() => window.__FSIG.state());
    if (st.login || st.notFound || st.blocked || !st.messageButton || st.composer) errs.push('プロフィールの状態: ' + JSON.stringify(st));
    if (!(await p.evaluate(() => window.__FSIG.dismiss()))) errs.push('「後で」でお知らせを閉じられません');
    await p.evaluate(() => window.__FSIG.openMessage());
    st = await p.evaluate(() => window.__FSIG.state());
    if (!st.composer) errs.push('メッセージを押した後に入力欄が見つかりません');
    const f = await p.evaluate((t) => window.__FSIG.fill(t), text);
    if (!f.ok) errs.push('文面の入力: ' + JSON.stringify(f));
    if ((await p.evaluate(() => window.__sentText)) !== undefined) errs.push('入力だけで送信されてしまいました');
    const before = await p.evaluate((t) => window.__FSIG.sent(t), text);
    if (before.empty || before.shown) errs.push('送信前なのに送れた判定: ' + JSON.stringify(before));
    await p.evaluate(() => window.__FSIG.send());
    const sent = await p.evaluate(() => window.__sentText);
    if (!sent || !sent.includes('田中様') || !sent.includes('お世話になっております。')) errs.push('送信された文面が違います: ' + JSON.stringify(sent));
    if (sent && sent.split('\n').length < 3) errs.push('改行が入っていません: ' + JSON.stringify(sent));
    const after = await p.evaluate((t) => window.__FSIG.sent(t), text);
    if (!after.empty || !after.shown) errs.push('送信後の判定: ' + JSON.stringify(after));
    await p.close(); out.push(['Instagram DM：プロフィール → メッセージ → 改行つきで入力 → 送信 → 送れた判定', errs]);
  }
  {
    const errs = []; const p = await open('profile.html');
    await p.evaluate(() => window.__FSIG.openMessage());
    await p.evaluate((t) => window.__FSIG.fill(t), text);
    await p.evaluate(() => window.__FSIG.banner(1, 'テスト店'));
    if (!(await p.evaluate(() => !!document.getElementById('fsig-banner')))) errs.push('「入力のみ」の案内が出ません');
    if ((await p.evaluate(() => window.__sentText)) !== undefined) errs.push('入力のみモードで送信されてしまいました');
    await p.close(); out.push(['Instagram DM：入力のみモードは送信ボタンを押さない', errs]);
  }
  for (const [file, key, name] of [['login.html', 'login', 'ログイン画面 → 全体を止める'], ['notfound.html', 'notFound', '存在しないアカウント → DM不可'], ['blocked.html', 'blocked', '制限のお知らせ → 全体を止める']]) {
    const errs = []; const p = await open(file);
    const st = await p.evaluate(() => window.__FSIG.state());
    if (!st[key]) errs.push(`${key} を検出できません: ` + JSON.stringify(st));
    await p.close(); out.push(['Instagram DM：' + name, errs]);
  }
  {
    const errs = []; const p = await open('private.html');
    const st = await p.evaluate(() => window.__FSIG.state());
    if (st.messageButton || st.composer || st.login || st.notFound) errs.push('状態: ' + JSON.stringify(st));
    await p.close(); out.push(['Instagram DM：メッセージボタンのないアカウント（非公開など）', errs]);
  }
  return out;
}

(async () => {
  const filter = process.argv[2] || '';
  const { chromium } = loadPlaywright();
  const { sender, keywords } = extDefaults();
  const contentJs = path.join(EXT, 'content.js');
  let browser;
  try { browser = await chromium.launch({ channel: 'chrome' }); }
  catch (e) { browser = await chromium.launch(); }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'fs.test') return route.abort();          // 外へは一切出ない
    let p = path.join(__dirname, decodeURIComponent(u.pathname));
    if (p.endsWith('/')) p += 'index.html';
    if (!p.startsWith(__dirname) || !fs.existsSync(p)) return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: '<html><body>ページが見つかりません</body></html>' });
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(p) });
  });

  let pass = 0, fail = 0;
  const report = (name, errs) => {
    if (errs.length) { fail++; console.log(`✗ ${name}\n    ${errs.join('\n    ')}`); }
    else { pass++; console.log(`✓ ${name}`); }
  };

  for (const c of cases.filter((x) => x.name.includes(filter))) {
    const errs = [];
    const page = await ctx.newPage();
    try {
      await page.goto('https://fs.test/' + c.page);
      await page.addScriptTag({ path: contentJs });
      if (c.before) await page.evaluate(c.before);
      if (c.scan) {
        const scan = await page.evaluate((k) => window.__FS.scan(k), keywords);
        check(scan, c.scan, 'scan', errs);
      }
      const s = Object.assign({}, sender, { subject: 'テスト件名' }, c.sender || {});
      const fill = await page.evaluate(([se, b]) => window.__FS.fill(se, b), [s, 'テスト本文です。\n送信はしません。']);
      if (c.fill) {
        fill.byKind = {};
        for (const f of fill.filled || []) if (!(f.label in fill.byKind)) fill.byKind[f.label] = f.value;
        check(fill, c.fill, 'fill', errs);
      }
      if (c.after) {
        const step = async (a, pressFn) => {
          let r;
          if (a.dom !== undefined) {
            await page.evaluate(PRESS);
            const sub = await page.evaluate(pressFn);
            if (a.dom) await page.evaluate(a.dom);
            r = await page.evaluate((pre) => window.__FS.afterSubmit(pre), !!(sub && sub.preThanks));
          } else {
            const [sub] = await Promise.all([page.evaluate(pressFn), page.waitForNavigation({ waitUntil: 'load' })]);
            await page.addScriptTag({ path: contentJs });
            r = await page.evaluate((pre) => window.__FS.afterSubmit(pre), !!(sub && sub.preThanks));
          }
          return r;
        };
        const r1 = await step(c.after, () => window.__FS.submit());
        check(r1, c.after.expect, 'after', errs);
        if (c.after.confirmSend) {
          const r2 = await step(c.after.confirmSend, () => window.__FS.clickConfirmSend());
          check(r2, c.after.confirmSend.expect, 'confirmSend', errs);
        }
      }
    } catch (e) { errs.push('実行エラー: ' + e.message.split('\n')[0]); }
    await page.close();
    report(c.name, errs);
  }
  if (!filter || '原因コード'.includes(filter)) report('原因コード（E01〜E14）の決め方', causeTests());
  if (!filter || 'Instagram'.includes(filter)) {
    report('Instagram DM：アカウント名の読み取り・シートの振り分け（L列 問い合わせ先指定URL）', igUnitTests());
    for (const [name, errs] of await dmFlowTests()) report(name, errs);
    for (const [name, errs] of await igPageTests(ctx)) report(name, errs);
  }
  await browser.close();
  console.log(`\n${pass}件成功 / ${fail}件失敗`);
  process.exit(fail ? 1 : 0);
})();
