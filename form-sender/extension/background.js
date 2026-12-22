importScripts('defaults.js', 'compose.js', 'instagram.js');

// 問い合わせフォーム送信ツール：全体の進行を管理する
// 状態は chrome.storage.local に保存し、Service Worker が止まっても再開できるようにする。

const DEFAULT_KEYWORDS = [
  '営業禁止', '営業お断り', '営業目的のお問い合わせはご遠慮', 'セールスお断り', '売り込み',
  '営業メール', '営業・勧誘', '勧誘目的', '営業のご連絡はご遠慮', '営業目的での利用', '営業目的のご連絡はお断り'
];

// 速度設定ごとの待ち時間（ページ読み込み後にJSの描画を待つ時間 / 送信後に結果を確認するまでの時間）
const SPEEDS = { fast: [1200, 3500], normal: [2500, 6000], slow: [4000, 9000] };
let PAGE_WAIT_MS = 2500;
let SUBMIT_CHECK_MS = 6000;
async function applySpeed() {
  const st = await getSettings();
  [PAGE_WAIT_MS, SUBMIT_CHECK_MS] = SPEEDS[st.speed] || SPEEDS.normal;
}
const MAX_CONTACT_HOPS = 12;    // 問い合わせページ候補（リンク・よくあるURL）を何ページまで試すか
const MAX_SUBMIT_STEPS = 3;     // 「確認→送信」など、送信ボタンを押す最大回数

// ---------- 保存 ----------

async function getState() {
  const { state } = await chrome.storage.local.get('state');
  return state || { running: false, queue: [], idx: 0, log: [], results: [] };
}
async function setState(patch) {
  return mutate((s) => { Object.assign(s, patch); return s; });
}
async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const st = Object.assign({
    source: self.FS_DEFAULTS.source,   // 'sheet'（Apps Script 連携）または 'csv'
    gasUrl: self.FS_DEFAULTS.gasUrl, apiKey: self.FS_DEFAULTS.apiKey,
    mode: 'auto',             // 'auto'（自動送信）または 'confirm'（1社ずつ確認）
    intervalSec: 10,
    sender: {},               // CSV モード用の送信者情報
    keywords: DEFAULT_KEYWORDS.join('\n'),
    speed: 'normal',          // 'fast' | 'normal' | 'slow'
    captchaWaitSec: 20,       // 画像認証が出たときに待つ秒数（過ぎたら要手動にして次へ）
    parallelTabs: 3,          // 探す・入力するのを同時に進めるタブ数（送信は1社ずつ）
    platformGapMin: 10,       // 同じホームページサービスのサイトへ続けて送るときにあける分数
    skipCaptcha: false        // true: 画像認証があるサイトは送信を試さず「要手動」にする
  }, settings || {});
  // 空欄のままなら初期設定の値を使う
  // 空欄、または /exec 形式でないURL（スプレッドシートのURLなど）が保存されていたら初期設定の値を使う
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(st.gasUrl || '')) st.gasUrl = self.FS_DEFAULTS.gasUrl;
  // 営業オートの中では、前の管理ブックのURLが残っていたら統合専用ブックに切り替える
  if (self.FS_OLD_GAS && st.gasUrl === self.FS_OLD_GAS) st.gasUrl = self.FS_DEFAULTS.gasUrl;
  if (!st.apiKey) st.apiKey = self.FS_DEFAULTS.apiKey;
  return st;
}

async function log(msg) {
  const t = new Date().toLocaleTimeString('ja-JP');
  await mutate((s) => {
    s.log = [`${t} ${msg}`, ...(s.log || [])].slice(0, 300);
    s.lastActivity = Date.now();
  });
}

// ---------- スプレッドシート連携（Apps Script） ----------

async function gas(params) {
  const st = await getSettings();
  if (!st.gasUrl) throw new Error('Apps Script のURLが設定されていません');
  // 30秒で打ち切り、1回だけやり直す（Apps Script が混んでいるときのタイムアウト対策）
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 45000);
    try {
      res = await fetch(st.gasUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ key: st.apiKey }, params)),
        signal: ac.signal
      });
      clearTimeout(t);
      break;
    } catch (e) {
      clearTimeout(t);
      if (attempt === 1) throw new Error('Apps Script の応答がありません（' + (e.name === 'AbortError' ? '45秒でタイムアウト' : e.message) + '）');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch (e) {
    throw new Error('URLが違うか、デプロイのアクセスが「全員」になっていません（HTTP ' + res.status + '）');
  }
  if (!j.ok) throw new Error(j.error || 'スプレッドシートとの通信に失敗しました');
  return j;
}

// 接続テスト：シートを読めるか、APIキーが合っているかを確認する
async function ping(override) {
  const st = Object.assign(await getSettings(), override || {});
  if (st.source !== 'sheet') {
    const { csvRows } = await chrome.storage.local.get('csvRows');
    return { ok: true, message: `CSVモード（読み込み済み ${(csvRows || []).length}行）` };
  }
  if (!st.gasUrl) return { ok: false, message: 'Apps Script のURLが未設定です' };
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(st.gasUrl)) return { ok: false, message: 'URLの形が違います（https://script.google.com/macros/s/…/exec）' };
  const post = async (body) => {
    const res = await fetch(st.gasUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: st.apiKey }, body)) });
    const text = await res.text();
    try { return JSON.parse(text); } catch (e) { return null; }
  };
  try {
    // 先にタブ一覧を取り、選んでいるシートが実在するか確かめる（名前を変えた・別のスプレッドシートにした場合の対策）
    const j2 = await post({ action: 'sheets' });
    if (!j2) return { ok: false, message: 'URLが違うか、デプロイのアクセスが「全員」になっていません' };
    if (!j2.ok && j2.error === 'API キーが一致しません') return { ok: false, message: 'APIキーがシートの「設定」タブC2と一致しません' };
    const sheets = (j2.ok && j2.sheets) || [];
    let sheetName = st.sheetName || '';
    if (sheets.length && !sheets.includes(sheetName)) {
      // 保存済みのシート名が見つからないときは「送信者と同じ名前のタブ」→「送信リスト…」→ 先頭のタブの順で自動で選び直す
      const me = String(st.profileId || (FS_profiles(st)[0] || {}).id || '');
      sheetName = (st.sheetByProfile || {})[me] && sheets.includes(st.sheetByProfile[me]) ? st.sheetByProfile[me]
        : sheets.includes(me) ? me : sheets.find((n) => n.startsWith('送信リスト')) || sheets[0];
      if (!override) {
        const { settings } = await chrome.storage.local.get('settings');
        const byProfile = Object.assign({}, (settings || {}).sheetByProfile);
        for (const k of Object.keys(byProfile)) if (!sheets.includes(byProfile[k])) byProfile[k] = sheets.includes(k) ? k : sheetName;
        await chrome.storage.local.set({ settings: Object.assign({}, settings || {}, { sheetName, sheetByProfile: byProfile }) });
      }
    }
    const j = await post({ action: 'list', sheet: sheetName });
    if (!j) return { ok: false, sheets, message: 'URLが違うか、デプロイのアクセスが「全員」になっていません' };
    if (!j.ok) {
      const msg = j.error === 'API キーが一致しません' ? 'APIキーがシートの「設定」タブC2と一致しません'
        : !sheets.length && /シート「.*」が見つかりません/.test(j.error || '') ? j.error + '（スプレッドシートに「設定」以外のタブがあるか確認してください）' : j.error;
      return { ok: false, sheets, message: msg };
    }
    await chrome.storage.local.set({ lastPing: { ok: true, at: Date.now() } });
    return { ok: true, sheets, sheet: j.sheet || sheetName, message: `接続OK「${j.sheet || sheetName || '送信リスト'}」送信対象 ${typeof j.pending === 'number' ? j.pending : j.rows.length}行・除外キーワード ${j.keywords.length}件` };
  } catch (e) {
    return { ok: false, message: 'Apps Script に接続できません: ' + e.message };
  }
}

// ---------- 送信の進め方 ----------
// ・「HPを開く → 問い合わせフォームを探す → 入力する」までは、複数のタブで同時に進める（同時に開くタブ数は設定）。
// ・実際に送信ボタンを押すのは、いつも1社ずつ。前の送信から「送信の間隔」をあけて押す。
// ・同じホームページサービスで作られたサイトどうしは、さらに長く間隔をあける（サービス側の連続送信制限に配慮）。
// ・送信ボタンを押す直前にシートを「送信中」にし、押した後の行は自動で送り直さない（二重送信を防ぐ）。
// ・状態はすべて chrome.storage に置き、書き換えは1本の列に並べて行う（同時に動く処理が上書きし合わないように）。

let stateChain = Promise.resolve();
// 状態の書き換えは必ずここを通す（fn の中では長い待ちをしない）
function mutate(fn) {
  const p = stateChain.then(async () => {
    const s = await getState();
    const r = await fn(s);
    await chrome.storage.local.set({ state: s });
    return r;
  });
  stateChain = p.catch(() => {});
  return p;
}

const jobName = (job) => job.row.company || job.row.url;
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function jlog(job, msg) {
  const t = new Date().toLocaleTimeString('ja-JP');
  await mutate((s) => {
    s.log = [`${t} [${jobName(job)}] ${msg}`, ...(s.log || [])].slice(0, 300);
    s.steps = s.steps || {};
    s.steps[job.id] = (s.steps[job.id] || []).concat(`${t} ${msg}`).slice(-80);
    s.lastActivity = Date.now();
    if (s.jobs && s.jobs[job.tabId] && s.jobs[job.tabId].id === job.id) s.jobs[job.tabId].lastAt = Date.now();
  });
}
async function dlog(job, msg) {
  if (!job) return;
  const t = new Date().toLocaleTimeString('ja-JP');
  await mutate((s) => {
    s.steps = s.steps || {};
    s.steps[job.id] = (s.steps[job.id] || []).concat(`${t} [詳細] ${msg}`).slice(-80);
    s.lastActivity = Date.now();
  });
}

// 手元の job を保存する。すでに終わった（または別の会社に入れ替わった）job なら保存せず false
async function saveJob(job) {
  job.lastAt = Date.now();
  return mutate((s) => {
    const cur = s.running && s.jobs && s.jobs[job.tabId];
    if (!cur || cur.id !== job.id) return false;
    s.jobs[job.tabId] = job;
    s.lastActivity = Date.now();
    return true;
  });
}
async function isCurrent(job) {
  const s = await getState();
  return !!(s.running && s.jobs && s.jobs[job.tabId] && s.jobs[job.tabId].id === job.id);
}
async function currentJob(tabId) {
  const s = await getState();
  return (s.running && s.jobs && s.jobs[tabId]) || null;
}

// ---------- ページ側の小さなスクリプト（alert / confirm / 離脱確認で止まらないように） ----------
async function registerDialogs() {
  try { await chrome.scripting.unregisterContentScripts({ ids: ['fs-dialogs'] }); } catch (e) { /* 未登録 */ }
  try {
    await chrome.scripting.registerContentScripts([{ id: 'fs-dialogs', matches: ['<all_urls>'], js: ['dialogs.js'], runAt: 'document_start', allFrames: true, world: 'MAIN', persistAcrossSessions: false }]);
  } catch (e) { /* 古いChrome */ }
}
async function unregisterDialogs() {
  try { await chrome.scripting.unregisterContentScripts({ ids: ['fs-dialogs'] }); } catch (e) { /* 未登録 */ }
}

// ---------- 開始・停止 ----------

async function loadQueue(sheetName, all) {
  const st = await getSettings();
  if (st.source === 'sheet') {
    const j = await gas({ action: 'list', sheet: sheetName == null ? (st.sheetName || '') : sheetName, all: !!all, limit: all ? 500 : undefined });
    return { sheet: j.sheet, rows: j.rows.map((r) => Object.assign(r, { sheet: j.sheet, company: clean(r.company), url: clean(r.url), target: clean(r.target), subject: clean(r.subject), body: String(r.body || '').trim() })),
      pending: typeof j.pending === 'number' ? j.pending : j.rows.length,
      sender: activeProfile(st), keywords: (j.keywords && j.keywords.length) ? j.keywords : splitLines(st.keywords) };
  }
  const { csvRows } = await chrome.storage.local.get('csvRows');
  // CSVでも「本文作成済み」が TRUE/○/済 の行だけを送る（列がないCSVは全行）
  const ok = (v) => v === undefined || /^(true|1|○|◯|済|はい|yes|y)$/i.test(String(v).trim());
  // L列「問い合わせ先指定URL」が Instagram の行は DM で送るので、フォームの送信からは外す
  const rows = (csvRows || []).filter((r) => !self.FS_IG.isInstagram(r.target || r.url) && (all ? !!r.url : (!r.status || r.status === '未送信') && ok(r.ready)));
  return { sheet: '', rows, pending: rows.length, sender: activeProfile(st), keywords: splitLines(st.keywords) };
}

// 送信者情報は拡張機能の設定に保存（複数登録し、ポップアップで切り替え）
function activeProfile(st) {
  const list = self.FS_profiles(st);
  return list.find((p) => p.id === st.profileId) || list[0] || {};
}

// セル内の改行や前後の空白を取り除く
const clean = (v) => String(v || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

const splitLines = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

async function start(opts) {
  const dryRun = !!(opts && opts.dryRun);
  const cur = await getState();
  if (cur.running && Date.now() - (cur.lastActivity || 0) < STUCK_MS) return { ok: false, error: 'すでに送信を実行中です' };
  if (cur.running) await stop('前回の実行が止まっていたので片付けました');
  const st = await getSettings();
  const { rows, pending, sender, keywords, sheet } = await loadQueue(undefined, dryRun);
  if (!sender || !sender.email) { await log('送信者情報が未設定です（設定画面で登録してください）'); return { ok: false, error: '送信者情報を設定画面で登録してください' }; }
  if (!rows.length) { await log('送信対象の行がありません（本文作成済みにチェックがあり、ステータスが空の行）'); return { ok: true, count: 0 }; }
  await applySpeed();
  await registerDialogs();
  const tabs = Math.min(6, Math.max(1, Number(st.parallelTabs) || 3));
  await mutate((s) => {
    Object.assign(s, { running: true, dryRun, sheetName: sheet || st.sheetName || '', queue: rows, idx: 0, sender, keywords, tried: [], deferred: [], pauseUntil: 0, loadFails: [],
      jobs: {}, sendLock: null, steps: {}, workerTabs: [], parallel: tabs, lastActivity: Date.now(), runId: newId(),
      run: { startedAt: Date.now(), total: pending, counts: {}, secs: [] } });
    s.platformSent = s.platformSent || {};   // サービスごとの最後の送信時刻は、実行をまたいで覚えておく
  });
  await log(dryRun ? `試験モード：${pending}件を確認します（送信ボタンは押さず、シートにも書き込みません）` : `${pending}件の送信を開始します（探す・入力するのは${tabs}タブ同時、送信は1社ずつ${Math.max(0, Number(st.intervalSec) || 0)}秒以上あけて）`);
  fillSlots();
  return { ok: true, count: pending };
}

// 停止：送信ボタンを押す前の行は空欄に戻し（次回また対象）、押した後の行は「要確認」にする（勝手に送り直さない）
async function stop(reason) {
  const s = await getState();
  const jobs = Object.values(s.jobs || {});
  await mutate((x) => { x.running = false; x.jobs = {}; x.sendLock = null; });
  for (const job of jobs) await releaseOrReview(job, '停止したため');
  await unregisterDialogs();
  await log(reason || '停止しました');
  return { ok: true };
}

async function releaseOrReview(job, why) {
  const st = await getSettings();
  const pressed = (job.pressCount || 0) > 0;
  if (st.source === 'sheet' && job.claimed && !(await getState()).dryRun) {
    try {
      await gas({ action: 'result', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId,
        status: pressed ? '要確認' : '', note: pressed ? `${why}、送信ボタンを押した後の結果を確認できませんでした` : '' });
    } catch (e) { /* 30分後に自動で再対象（押した後なら「送信中」のまま残るので再送はされない） */ }
  }
}

const BATCH = 50;
const rowKey = (r) => `${r.sheet || ''}:${r.row}:${r.url}`;

// 空いているタブに次の会社を割り当てる
let fillBusy = false;
let pauseTimer = null;
const LOAD_FAIL_WINDOW_MS = 5 * 60000;   // この時間内に
const LOAD_FAIL_LIMIT = 3;               // この件数のページが開けなければ
const LOAD_PAUSE_MS = 10 * 60000;        // 新しい会社を開くのをこの時間止める
async function noteLoadFail(job, why) {
  const now = Date.now();
  let paused = false;
  await mutate((x) => {
    x.loadFails = (x.loadFails || []).filter((t) => now - t < LOAD_FAIL_WINDOW_MS).concat(now);
    if (x.loadFails.length >= LOAD_FAIL_LIMIT && !(x.pauseUntil > now)) { x.pauseUntil = now + LOAD_PAUSE_MS; x.loadFails = []; paused = true; }
  });
  if (paused) await log(`ページが続けて開けませんでした（${why}）。同じサーバーに短時間でアクセスしすぎて一時的に弾かれている可能性があるため、${LOAD_PAUSE_MS / 60000}分休んでから再開します`);
}
async function noteLoadOk() {
  const s = await getState();
  if ((s.loadFails || []).length) await mutate((x) => { x.loadFails = []; });
}

async function fillSlots() {
  if (fillBusy) return;
  fillBusy = true;
  try { await fillSlotsInner(); } catch (e) { await log('次の会社の準備に失敗: ' + e.message); } finally { fillBusy = false; }
}

async function fillSlotsInner() {
  const st = await getSettings();
  for (let guard = 0; guard < 500; guard++) {
    const s = await getState();
    if (!s.running) return;
    const active = Object.keys(s.jobs || {}).length;
    if (active >= (s.parallel || 1)) return;
    // ページが続けて開けなかったあと（同じサーバーにまとめて弾かれている可能性）は、しばらく新しい会社を開かない
    if (s.pauseUntil && s.pauseUntil > Date.now()) {
      if (!pauseTimer) pauseTimer = setTimeout(() => { pauseTimer = null; fillSlots(); }, s.pauseUntil - Date.now() + 500);
      return;
    }
    const row = await pickRow(st);
    if (row === 'wait') return;
    if (!row) {
      if (!active && !(s.deferred || []).length) return done();
      return;
    }
    await beginJob(row);
  }
}

// 次に処理する行を選んで「処理中」にする。待つべきなら 'wait'、もうなければ null
async function pickRow(st) {
  const s = await getState();
  const deferred = s.deferred || [];
  const ready = deferred.find((d) => d.readyAt <= Date.now());
  if (ready) {
    await mutate((x) => { x.deferred = (x.deferred || []).filter((d) => rowKey(d.row) !== rowKey(ready.row)); });
    if (await claimRow(ready.row, st)) { ready.row.resumed = true; return ready.row; }
    return pickRow(st);
  }
  if (s.idx >= (s.queue || []).length) {
    if (st.source === 'sheet') {
      let more;
      try { more = await loadQueue(s.sheetName, s.dryRun); } catch (e) { await log('次の行の読み込みに失敗: ' + e.message); return deferred.length ? 'wait' : null; }
      const tried = new Set(s.tried || []);
      const rows = more.rows.filter((r) => !tried.has(rowKey(r)));
      if (rows.length) {
        await mutate((x) => {
          x.queue = rows; x.idx = 0; x.keywords = more.keywords;
          x.run = x.run || { counts: {}, secs: [] };
          x.run.total = Object.values(x.run.counts || {}).reduce((a, b) => a + b, 0) + Object.keys(x.jobs || {}).length + more.pending;
        });
        await log(`次の${rows.length}件を読み込みました（残り ${more.pending}件）`);
        return pickRow(st);
      }
    }
    if (deferred.length) {
      const next = Math.min(...deferred.map((d) => d.readyAt));
      if (!Object.keys(s.jobs || {}).length) await log(`残りは再送待ちの${deferred.length}件です。あと${Math.max(1, Math.ceil((next - Date.now()) / 60000))}分で送り直します`);
      setTimeout(fillSlots, Math.min(Math.max(1000, next - Date.now()), 60000));
      return 'wait';
    }
    return null;
  }
  const row = s.queue[s.idx];
  await mutate((x) => { x.idx = (x.idx || 0) + 1; x.tried = (x.tried || []).concat(rowKey(row)).slice(-5000); });
  if (await claimRow(row, st)) return row;
  return pickRow(st);
}

async function claimRow(row, st) {
  row.claimId = newId();
  if (st.source !== 'sheet' || (await getState()).dryRun) return true;
  let c;
  try { c = await gas({ action: 'claim', row: row.row, sheet: row.sheet || '', url: row.url, claimId: row.claimId }); }
  catch (e) { c = { ok: false, error: e.message }; }
  if (c.ok && c.claimed) return true;
  if (c.duplicate) {
    await mutate((x) => {
      x.run = x.run || { counts: {}, secs: [] };
      x.run.counts['重複'] = (x.run.counts['重複'] || 0) + 1;
      x.run.causes = x.run.causes || {};
      x.run.causes.E13 = (x.run.causes.E13 || 0) + 1;
      x.results = [{ at: new Date().toLocaleString('ja-JP'), company: row.company, url: row.url, status: '重複', cause: 'E13', note: c.reason || '', formUrl: '', sec: 0, steps: [] }].concat(x.results || []).slice(0, 1000);
    });
    await log(`[${row.company || row.url}] 重複（${c.reason}）`);
  } else {
    await log(`[${row.company || row.url}] 飛ばしました（${c.reason || c.error || '対象外'}）`);
  }
  return false;
}

// 作業用タブ：空いているタブを使い回し、足りなければ裏で開く
async function freeTab() {
  const s = await getState();
  const busy = new Set(Object.keys(s.jobs || {}).map(Number));
  for (const id of s.workerTabs || []) {
    if (busy.has(id)) continue;
    try { await chrome.tabs.get(id); return id; } catch (e) { /* 閉じられた */ }
  }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  await mutate((x) => { x.workerTabs = (x.workerTabs || []).filter((t) => t !== tab.id).concat(tab.id); });
  return tab.id;
}

async function beginJob(row) {
  const tabId = await freeTab();
  const job = { id: newId(), tabId, row, claimed: (await getSettings()).source === 'sheet', claimId: row.claimId,
    stage: 'home', hops: 0, links: [], submitSteps: 0, pressCount: 0, formFrame: 0, formUrl: '', token: Date.now(), startedAt: Date.now(), lastAt: Date.now() };
  const ok = await mutate((s) => {
    if (!s.running) return false;
    s.jobs = s.jobs || {};
    if (s.jobs[tabId]) return false;
    s.jobs[tabId] = job;
    return true;
  });
  if (!ok) { await releaseOrReview(job, '開始できなかったため'); return; }
  // 送信前の確認（③が本業と合っているか）。合わなければHPを開かずに止める
  {
    let chk = null;
    try { chk = await genreCheck(job); } catch (e) { chk = null; }
    if (chk) await dlog(job, `送信前の③確認: 「${chk.genre}」 / HPの本業: ${(chk.evident || []).join('・') || '判定できず'} → ${chk.ok ? 'OK' : 'NG'}`);
    if (chk && !chk.ok) return finishJob(job, '要手動', '送信していません（送信前の確認で停止）: ' + chk.reason + '。本文を作り直すか、K列で③を指定してください');
  }
  // L列「問い合わせ先指定URL」が入っていれば、問い合わせページを探さずにそのページのフォームへ入力する（フォームがなければそのページのリンクを1段たどる）
  if (row.target && normalizeUrl(row.target) !== normalizeUrl(row.url)) {
    job.stage = 'contact'; job.depth = 1; job.hops = 1; job.links = []; job.guesses = [];
    if (!(await saveJob(job))) return;
    await jlog(job, `問い合わせ先指定URLを開きます: ${row.target}`);
    try { await chrome.tabs.update(tabId, { url: normalizeUrl(row.target) }); }
    catch (e) { await finishJob(job, '送信失敗', '問い合わせ先指定URLを開けませんでした: ' + e.message); }
    return;
  }
  await jlog(job, row.resumed ? '時間をおいたので、もう一度HPを開きます' : 'HPを開きます');
  try { await chrome.tabs.update(tabId, { url: normalizeUrl(row.url) }); }
  catch (e) { await finishJob(job, '送信失敗', 'HPを開けませんでした: ' + e.message); }
}

async function done() {
  const s = await getState();
  if (!s.running) return;
  await mutate((x) => { x.running = false; x.jobs = {}; x.sendLock = null; });
  await unregisterDialogs();
  for (const id of s.workerTabs || []) { try { await chrome.tabs.remove(id); } catch (e) { /* noop */ } }
  await mutate((x) => { x.workerTabs = []; });
  await log('すべての行を処理しました');
}

function normalizeUrl(u) {
  u = String(u || '').trim();
  return /^https?:\/\//i.test(u) ? u : 'https://' + u;
}

// ---------- 1社の終わり方 ----------

// 送信先が「しばらく時間をおいて」などで、こちらの1回目の送信を受け付けなかったとき：行を後回しにして時間をおいて1回だけ送り直す
const RATE_LIMIT_RE = /すでに送信|既に送信|送信済みです|しばらく(時間を)?(おいて|置いて|経って)|時間をおいて|時間を置いて|連続(して|での)?送信|短時間|too many|rate limit|try again later/i;

async function deferJob(job, message, opts) {
  opts = opts || {};
  const st = await getSettings();
  const counted = opts.counted !== false;
  const deferMin = Math.max(0.1, Number(st.deferMin) || 10);
  if (counted && job.row.deferCount >= 1) return finishJob(job, '要手動', `${message}（${deferMin}分おいても送れませんでした）`);
  const removed = await mutate((s) => {
    const cur = s.jobs && s.jobs[job.tabId];
    if (!cur || cur.id !== job.id) return false;
    delete s.jobs[job.tabId];
    if (s.sendLock && s.sendLock.tabId === job.tabId) s.sendLock = null;
    const row = Object.assign({}, job.row, { deferCount: (job.row.deferCount || 0) + (counted ? 1 : 0) });
    s.deferred = (s.deferred || []).filter((d) => rowKey(d.row) !== rowKey(row)).concat({ row, readyAt: opts.readyAt || Date.now() + deferMin * 60000 });
    return true;
  });
  if (!removed) return;
  // シートの「処理中」は空欄に戻しておく（送り直すときにもう一度「処理中」にする）。送信ボタンを押す前なので二重送信にはならない
  if (st.source === 'sheet' && job.claimed) {
    try { await gas({ action: 'result', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId, status: '', note: '' }); } catch (e) { /* 30分後に自動で再対象 */ }
  }
  await jlog(job, opts.why || `送信先が連続送信を受け付けませんでした（${message}）。${deferMin}分後にもう一度送ります`);
  setTimeout(fillSlots, 500);
  setTimeout(pumpSubmit, 500);
}

// ---------- 原因コード（どこで・なぜ止まったか） ----------
// ステータス（送信済み・要手動など）はそのままに、原因を E01〜E14 で分類する。
// side: tool＝ツール側で直せる / site＝サイト側の制限 / data＝元データ・送信者情報の問題
const CAUSES = {
  E01: { name: 'ページ読み込み失敗', side: 'site' },
  E02: { name: '問い合わせページ未検出', side: 'tool' },
  E03: { name: 'フォーム未検出', side: 'tool' },
  E04: { name: '用途不適合', side: 'site' },
  E05: { name: '入力項目の意味を特定できない', side: 'tool' },
  E06: { name: '必須項目の未入力', side: 'tool' },
  E07: { name: '入力値の不一致', side: 'data' },
  E08: { name: '確認画面の判定不明', side: 'tool' },
  E09: { name: '受付結果の判定不明', side: 'tool' },
  E10: { name: 'サイト側の送信拒否', side: 'site' },
  E11: { name: '認証未完了', side: 'site' },
  E12: { name: '営業禁止', side: 'site' },
  E13: { name: '重複送信の可能性', side: 'site' },
  E14: { name: '送信者情報の不一致', side: 'data' }
};
// 呼び出し側でコードを渡さなかったときに、ステータスと理由の文から決める
function inferCause(status, note) {
  const n = String(note || '');
  if (['送信済み', '送信可能', 'スキップ', ''].includes(status)) return '';
  if (status === '営業禁止') return 'E12';
  if (status === '重複') return 'E13';
  if (status === 'フォームなし') return /リンクが見つかりません/.test(n) ? 'E02' : 'E03';
  if (/画像認証|reCAPTCHA|hCaptcha|Turnstile|認証/i.test(n)) return 'E11';
  if (/HPを開けません|ページを開けません|応答しない|作業用タブが見つかりません/.test(n) && status !== '要確認') return 'E01';
  if (/フォームが見つかりません|送信ボタンが見つかりません/.test(n)) return 'E03';
  if (/送信前の確認で停止|文字数の上限/.test(n)) return 'E07';
  if (/サイト側で送信が受け付けられ|分おいても送れません/.test(n)) return 'E10';
  if (/入力エラー|入力チェック|送信ボタンが押せない|未入力/.test(n)) return 'E06';
  if (/合う答え|合う選択肢/.test(n)) return 'E05';
  if (status === '要確認') return 'E09';
  return status === '送信失敗' ? 'E01' : 'E05';
}

async function finishJob(job, status, note, cause) {
  if (cause === undefined) cause = inferCause(status, note);
  const st = await getSettings();
  const now = Date.now();
  const res = await mutate((s) => {
    const cur = s.jobs && s.jobs[job.tabId];
    if (!cur || cur.id !== job.id) return null;
    delete s.jobs[job.tabId];
    const pressed = (cur.pressCount || job.pressCount || 0) > 0;
    if (s.sendLock && s.sendLock.tabId === job.tabId) {
      s.sendLock = null;
      if (pressed) s.lastSubmitAt = now;
    }
    if (pressed && job.platform) { s.platformSent = s.platformSent || {}; s.platformSent[job.platform] = now; }
    const sec = Math.round((now - (job.startedAt || now)) / 100) / 10;
    s.run = s.run || { counts: {}, secs: [] };
    s.run.counts[status] = (s.run.counts[status] || 0) + 1;
    // 原因別・フォームシステム別の件数（改善効果を数字で見るため）
    if (cause) { s.run.causes = s.run.causes || {}; s.run.causes[cause] = (s.run.causes[cause] || 0) + 1; }
    if (job.system) {
      s.run.systems = s.run.systems || {};
      const sy = s.run.systems[job.system] = s.run.systems[job.system] || { total: 0, sent: 0 };
      sy.total++;
      if (status === '送信済み' || status === '送信可能') sy.sent++;
    }
    s.run.secs.push(sec);
    const steps = (s.steps && s.steps[job.id]) || [];
    if (s.steps) delete s.steps[job.id];
    s.results = [{ at: new Date().toLocaleString('ja-JP'), company: job.row.company, url: job.row.url, status, cause: cause || '', system: job.system || '', note: note || '', formUrl: job.formUrl || '', sec, steps }].concat(s.results || []).slice(0, 1000);
    return { pressed, dryRun: !!s.dryRun };
  });
  if (!res) return;   // すでに終わっている（二重に終わらせない）
  // シートの理由（I列）の先頭に原因コードを付ける（フィルタ・集計用）。送信済みは理由を書かない
  const causeLabel = cause && CAUSES[cause] ? `${cause} ${CAUSES[cause].name}` : '';
  note = causeLabel ? `[${causeLabel}] ${note || ''}`.trim() : note;
  try {
    if (res.dryRun) { /* 試験モードはシートに書かない */ }
    else if (st.source === 'sheet') {
      const w = await gas({ action: 'result', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId, status, formUrl: job.formUrl, note: note || '' });
      if (w && w.ok === false) await log(`結果の書き込みに失敗: ${w.error}`);
    } else {
      const { csvRows } = await chrome.storage.local.get('csvRows');
      const r = (csvRows || []).find((x) => x.row === job.row.row);
      if (r) {
        r.status = status;
        r.reason = status === '送信済み' ? '' : (note || '');
        if (status === '送信済み') r.sentAt = new Date().toLocaleString('ja-JP');
        await chrome.storage.local.set({ csvRows });
      }
    }
  } catch (e) {
    await log(`[${jobName(job)}] 結果の書き込みに失敗: ${e.message}`);
  }
  await log(`[${jobName(job)}] ${status}${note ? '（' + note + '）' : ''}`);
  setTimeout(fillSlots, 300);
  setTimeout(pumpSubmit, 300);
}

// ---------- ページ操作 ----------

// 入力内容の指紋（入れ直しで何か変わったかを見る）
const fillSig = (r) => JSON.stringify((r.filled || []).map((f) => f.label + '=' + f.value).sort());

async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
}

async function runInFrames(tabId, fn, args, frameIds) {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  const res = await chrome.scripting.executeScript({ target, func: fn, args: args || [] });
  return res.map((r) => ({ frameId: r.frameId, result: r.result }));
}

// ページが開けなかったとき（エラー画面・応答なし）の立て直し。送信ボタンを押す前に限り、
// 少し待って同じページを開き直す（2回まで）。それでも開けなければ、行を後回しにして時間をおいてもう一度最初から試す。
// 2回目の後回しでも開けなかったときだけ「送信失敗（E01）」にする。
const LOAD_RETRY_WAIT_MS = [5000, 20000];
async function retryLoad(job, why) {
  if ((job.pressCount || 0) > 0 || job.stage === 'submitted' || job.stage === 'awaiting_confirm') return false;   // 押した後は開き直さない（二重送信防止）
  await noteLoadFail(job, why);
  const n = job.loadRetries || 0;
  if (n < LOAD_RETRY_WAIT_MS.length) {
    job.loadRetries = n + 1;
    job.token = Date.now();
    job.lastAt = Date.now();
    job.handledToken = null;
    if (!(await saveJob(job))) return true;
    let url = '';
    try { url = (await chrome.tabs.get(job.tabId)).url || ''; } catch (e) { url = ''; }
    if (!/^https?:/.test(url)) url = job.currentUrl || normalizeUrl(job.row.url);
    await jlog(job, `ページを開けませんでした（${why}）。${LOAD_RETRY_WAIT_MS[n] / 1000}秒後に開き直します（${n + 1}回目）`);
    const id = job.id, tabId = job.tabId, token = job.token;
    setTimeout(async () => {
      const j = await currentJob(tabId);
      if (!j || j.id !== id || j.token !== token) return;
      j.lastAt = Date.now();
      await saveJob(j);
      chrome.tabs.update(tabId, { url }).catch(() => finishJob(j, '送信失敗', 'ページを開けませんでした: ' + why));
    }, LOAD_RETRY_WAIT_MS[n]);
    return true;
  }
  if (!job.row.loadDeferred) {
    job.row = Object.assign({}, job.row, { loadDeferred: true, resumed: true });
    await deferJob(job, why, { counted: false, why: `ページを開き直しても開けませんでした（${why}）。通信の一時的な不調の可能性があるため、時間をおいてもう一度最初から試します` });
    return true;
  }
  return false;
}

// ページの読み込み完了ごとに、今の段階に応じて処理を進める
async function onPageReady(tabId, token) {
  const job = await currentJob(tabId);
  if (!job || job.token !== token) return;
  try { const t = await chrome.tabs.get(tabId); if (/^(about:|chrome)/.test(t.url || '')) return; } catch (e) { return; }
  if (job.handledToken === job.token && job.stage !== 'submitted') return;
  job.handledToken = job.token;
  if (!(await saveJob(job))) return;
  try {
    await inject(tabId);
  } catch (e) {
    if (job.stage === 'contact') return handleSearch(job);
    if (job.stage === 'submitted') return handleAfterSubmit(job);
    if (await retryLoad(job, e.message)) return;
    return finishJob(job, '送信失敗', 'ページを開けませんでした（開き直しても同じ）: ' + e.message);
  }
  if (job.stage === 'home' || job.stage === 'contact') return handleSearch(job);
  if (job.stage === 'submitted') return handleAfterSubmit(job);
  if (job.stage === 'awaiting_confirm') {
    // 確認モードで、利用者がサイトの送信ボタンを直接押した場合
    job.stage = 'submitted';
    job.pressCount = (job.pressCount || 0) + 1;
    if (await saveJob(job)) return handleAfterSubmit(job);
  }
}

// 送信前の確認：本文の③が、HPから分かる本業と食い違っていないか（例：不動産会社に「パン・ベーカリー」）
// 食い違っていたら送らずに「要手動」にする。HPのトップは裏で軽く読み込む（画面は動かさない・送信はしない）
async function genreCheck(job) {
  const st = await getSettings();
  const tpls = self.FS_profiles(st).flatMap((p) => p.templates || []);
  const genre = FSCompose.extractGenre(tpls, job.row.subject, job.row.body);
  if (!genre) return null;
  const pages = [];
  try {
    const u = new URL(normalizeUrl(job.row.url));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(u.origin + '/', { credentials: 'omit', signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) pages.push(FSCompose.extract(await res.text()));
  } catch (e) { /* 読めなければ、開いているページだけで確認 */ }
  if (!pages.length) return null;
  return Object.assign({ genre }, FSCompose.checkGenre(pages, job.row.company, genre));
}

async function handleSearch(job) {
  const s = await getState();
  let frames = [];
  try {
    frames = await runInFrames(job.tabId, (kw) => window.__FS.scan(kw), [s.keywords]);
  } catch (e) {
    frames = [{ frameId: 0, result: { notFound: true, links: [], url: '' } }];
  }
  if (!(await isCurrent(job))) return;
  if (job.stage === 'home' && !frames.some((f) => f.frameId === 0 && f.result && f.result.url)) {
    if (await retryLoad(job, '画面を読み取れない')) return;
    return finishJob(job, '送信失敗', 'HPを開けませんでした（開き直しても同じ）');
  }
  // 弾かれた画面・中身のない画面は「フォームなし」にせず、開き直す（送信ボタンを押す前なので二重送信にはならない）
  const topBlocked = frames.find((f) => f.frameId === 0 && f.result && f.result.blocked);
  if (topBlocked) {
    if (await retryLoad(job, topBlocked.result.blocked)) return;
    return finishJob(job, '送信失敗', `ページを開けませんでした（${topBlocked.result.blocked}。開き直しても同じ）`);
  }
  if (frames.some((f) => f.frameId === 0 && f.result && f.result.url)) noteLoadOk().catch(() => {});
  const refused = frames.find((f) => f.result && f.result.refusal);
  if (refused) {
    job.formUrl = refused.result.url;
    return finishJob(job, '営業禁止', `「${refused.result.refusal.keyword}」: ${refused.result.refusal.snippet}`);
  }
  const top = frames.find((f) => f.frameId === 0);
  const topRes = (top && top.result) || {};
  await dlog(job, `ページ確認: ${topRes.url || '(開けず)'} / フレーム${frames.length}個 / フォーム${frames.some((f) => f.result && f.result.hasForm) ? 'あり' : 'なし'} / 問い合わせリンク候補${(topRes.links || []).length}件${topRes.notFound ? ' / 404ページ' : ''}`);
  // いちばん問い合わせフォームらしいフレームを選ぶ（ページ上部の予約フォームより、埋め込みの問い合わせフォームを優先）
  const pr = frames.find((f) => f.result && f.result.purposeReject);
  if (pr && !job.purposeReject) { job.purposeReject = pr.result.purposeReject; await dlog(job, `用途の合わないフォームを外しました（${job.purposeReject}）`); }
  const withForm = frames.filter((f) => f.result && f.result.hasForm).sort((a, b) => (b.result.formScore || 0) - (a.result.formScore || 0))[0];
  // 査定・予約・内覧などの専用フォームしかないページで、別の問い合わせページへのリンクがあれば、先にそちらを見る
  const unvisitedLinks = (topRes.links || []).filter((u) => !(job.visited || []).includes(u.split('#')[0]) && u.split('#')[0] !== (topRes.url || '').split('#')[0]);
  if (withForm && withForm.result.formSpecial && !job.acceptSpecial && unvisitedLinks.length && (job.hops || 0) < MAX_CONTACT_HOPS) {
    job.fallbackUrl = topRes.url;
    await dlog(job, '専用フォーム（査定・予約など）なので、先に一般の問い合わせページを探します');
  } else if (withForm && !topRes.notFound) {
    job.formFrame = withForm.frameId;
    job.formUrl = withForm.result.url;
    job.stage = 'fill';
    if (!(await saveJob(job))) return;
    return handleFill(job);
  }
  // フォームがまだ表示されていないだけかもしれないページ（問い合わせページ・埋め込みフォームあり）は、少し待ってもう一度だけ見る
  const pageKey = (topRes.url || '').split('#')[0];
  // Wix などで、フォームが「お問い合わせ」ボタンで開くポップアップ（ライトボックス）の中にある。開いてから探し直す（送信はしない）
  const popFrame = !withForm && frames.find((f) => f.result && f.result.popups > 0);
  job.popupTried = job.popupTried || [];
  if (popFrame && pageKey && !job.popupTried.includes(pageKey)) {
    job.popupTried.push(pageKey);
    if (!(await saveJob(job))) return;
    await dlog(job, '問い合わせのポップアップを開きます');
    let r = null;
    try { [r] = await runInFrames(job.tabId, () => window.__FS.openPopup(), [], [popFrame.frameId]); } catch (e) { r = null; }
    if (!(await isCurrent(job))) return;
    if (r && r.result && r.result.hasForm) {
      await dlog(job, `ポップアップの中にフォームがありました（${r.result.label || 'ボタン'}）`);
      job.formFrame = popFrame.frameId;
      job.formUrl = popFrame.result.url;
      job.stage = 'fill';
      if (!(await saveJob(job))) return;
      return handleFill(job);
    }
    await dlog(job, 'ポップアップを開きましたが、フォームはありませんでした');
  }
  if (frames.some((f) => f.result && f.result.mailtoForm)) job.mailtoForm = true;
  const looksContact = /contact|inquiry|toiawase|otoiawase|form|お問い?合わ?せ|問合/i.test(decodeURIComponent(pageKey)) || frames.length > 1;
  job.rescanned = job.rescanned || [];
  if (!withForm && !topRes.notFound && looksContact && pageKey && !job.rescanned.includes(pageKey)) {
    job.rescanned.push(pageKey);
    if (!(await saveJob(job))) return;
    const id = job.id, tabId = job.tabId, token = job.token;
    setTimeout(async () => {
      const j = await currentJob(tabId);
      if (!j || j.id !== id || j.token !== token) return;
      try { await inject(tabId); } catch (e) { /* noop */ }
      handleSearch(j).catch(() => {});
    }, 3000);
    return;
  }
  // 候補の積み方：リンク（HP→問い合わせページ→フォームページの2段階まで）→ よくあるURL
  job.visited = job.visited || [];
  if (topRes.url) job.visited.push(topRes.url.split('#')[0]);
  if (job.stage === 'home') {
    job.links = (topRes.links || []).map((u) => ({ u, depth: 1 }));
    job.guesses = topRes.guesses || [];
  } else if (!topRes.notFound && (job.depth || 1) < 2) {
    const deeper = (topRes.links || []).map((u) => ({ u, depth: 2 }));
    job.links = deeper.concat(job.links || []);
  }
  let next = null;
  while (job.links && job.links.length) {
    const c = job.links.shift();
    if (!job.visited.includes(c.u.split('#')[0])) { next = c; break; }
  }
  if (!next && job.guesses && job.guesses.length) {
    // よくあるURLは、開く前に存在するかを確かめて、あるものだけ開く
    const found = await firstExisting(job.guesses.filter((g) => !job.visited.includes(g)), job.row.url);
    job.guesses = [];
    if (found) next = { u: found, depth: 1, guess: true };
  }
  if (next && job.hops < MAX_CONTACT_HOPS) {
    job.hops++;
    job.depth = next.depth;
    job.stage = 'contact';
    job.token = Date.now();
    if (!(await saveJob(job))) return;
    job.currentUrl = next.u;
    if (!(await saveJob(job))) return;
    await jlog(job, `${next.guess ? 'よくあるURLを試します' : '問い合わせページ候補を開きます'}: ${next.u}`);
    return chrome.tabs.update(job.tabId, { url: next.u }).catch(() => finishJob(job, '送信失敗', 'ページを開けませんでした'));
  }
  if (job.fallbackUrl && !job.acceptSpecial) {
    // 一般の問い合わせフォームが見つからなかったので、最初の専用フォームに戻って入力を試す
    job.acceptSpecial = true;
    job.stage = 'contact';
    job.token = Date.now();
    if (!(await saveJob(job))) return;
    await jlog(job, `一般の問い合わせフォームがないため、最初のフォームに戻ります: ${job.fallbackUrl}`);
    return chrome.tabs.update(job.tabId, { url: job.fallbackUrl }).catch(() => finishJob(job, '送信失敗', 'ページを開けませんでした'));
  }
  // 一般の問い合わせフォームはなく、予約・査定など用途の合わないフォームだけがあった（用途不適合として分けて数える）
  if (job.purposeReject) return finishJob(job, 'フォームなし', `一般の問い合わせフォームがなく、用途の合わないフォーム（${job.purposeReject}）のみでした（${job.hops || 0}ページ確認）`, 'E04');
  if (job.mailtoForm) return finishJob(job, 'フォームなし', `送れるフォームがありません（送信先がメール（mailto:）で、押してもメールソフトが開くだけのフォームのみ・${job.hops || 0}ページ確認）`, 'E03');
  return finishJob(job, 'フォームなし', job.hops ? `問い合わせフォームが見つかりません（${job.hops}ページ確認）` : '問い合わせページへのリンクが見つかりません');
}

// よくあるURLを試す。1社で何十回もアクセスするとサーバーの防御（WAF）に弾かれ、同じサーバーの他社まで開けなくなるので、
// サイトのトップと代表的なURLだけを、間をあけて試す。弾かれた（403/429）ら、そこでやめる
const MAX_GUESSES = 7;
async function firstExisting(urls, home) {
  const homeUrl = normalizeUrl(home).replace(/\/$/, '');
  for (const [i, u] of urls.slice(0, MAX_GUESSES).entries()) {
    if (i) await new Promise((r) => setTimeout(r, 600));
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(u, { method: 'GET', redirect: 'follow', signal: ctrl.signal, credentials: 'omit' });
      clearTimeout(timer);
      if (res.status === 403 || res.status === 429) return null;
      if (!res.ok) continue;
      const finalUrl = res.url.replace(/\/$/, '');
      if (/\/(404|not[-_]?found|error)(\/|\.html?|$)/i.test(new URL(res.url).pathname)) continue;   // 404ページへの転送
      if (finalUrl === homeUrl) continue; // トップへ転送されるURLは除外
      const text = await res.text();
      if (/<textarea|<form|type=["']?email/i.test(text) || /お問い?合わ?せ|contact/i.test(text)) return res.url;
    } catch (e) { /* 次へ */ }
  }
  return null;
}

function personalize(body, row, sender) {
  return String(body || '')
    .replace(/\{相手会社名\}/g, row.company || '')
    .replace(/\{会社名\}/g, sender.company || '')
    .replace(/\{担当者名\}/g, [sender.lastName, sender.firstName].filter(Boolean).join(' '));
}

async function fillForm(job) {
  const s = await getState();
  const body = personalize(job.row.body, job.row, s.sender || {}) || (s.dryRun ? '（試験用の本文です。送信はしません）' : '');
  const senderForRow = Object.assign({}, s.sender || {}, { subject: job.row.subject || '' }); // 件名はシートの行ごと
  const [r] = await runInFrames(job.tabId, (sender, b) => window.__FS.fill(sender, b), [senderForRow, body], [job.formFrame]);
  return r && r.result;
}

// 入力まで済ませて「送信待ち」にする（送信は pumpSubmit が1社ずつ行う）
async function handleFill(job) {
  const st = await getSettings();
  const res = await fillForm(job);
  if (!(await isCurrent(job))) return;
  if (!res || !res.ok) return finishJob(job, '送信失敗', (res && res.error) || '入力できませんでした');
  await jlog(job, `${res.filled.length}項目を入力しました（送信待ち）`);
  await dlog(job, '入力した項目: ' + res.filled.map((f) => `${f.label}=${f.value}`).join(' / '));
  if (res.system) await dlog(job, 'フォームの仕組み: ' + res.system);
  const whys = res.filled.filter((f) => f.why).map((f) => `${f.label}←${f.why}`);
  if (whys.length) await dlog(job, '項目の判定根拠: ' + whys.join(' / '));
  if (res.missing.length) await dlog(job, '判定できなかった必須らしき欄: ' + res.missing.join(' / '));
  if (res.fallback && res.fallback.length) await dlog(job, '補完入力: ' + res.fallback.join(' / '));
  if (res.captcha) await dlog(job, '画像認証: ' + res.captcha);
  if (res.platform) await dlog(job, 'ホームページサービス: ' + res.platform);
  if (res.overLimit && res.overLimit.length) {
    const msg = res.overLimit.map((o) => `${o.field}が文字数の上限を超えています（${o.length}文字 / 上限${o.limit}文字、${o.length - o.limit}文字オーバー）`).join(' / ');
    return finishJob(job, '要手動', msg + '。切れた文章が届かないよう送信していません');
  }
  if (res.customerOnly && res.customerOnly.length) {
    if (!(res.purposeHits || []).length && (res.senderMissing || []).length) {
      return finishJob(job, '要手動', `送信者情報に未登録の必須項目（${[...new Set(res.senderMissing)].join('・')}）があるため送信していません。設定画面の送信者情報に入れてください`, 'E14');
    }
    return finishJob(job, '要手動', `合う答えを入れられない必須項目（${res.customerOnly.join('・')}）があるため送信していません。お客様向け（入居・査定・予約など）のフォームの可能性があります`,
      (res.purposeHits || []).length ? 'E04' : 'E05');
  }
  if (res.trimmed && res.trimmed.length) await dlog(job, '上限に合わせて切り詰めた欄: ' + res.trimmed.join(' / '));
  job.notes = [];
  if (res.fallback && res.fallback.length) job.notes.push('補完入力: ' + res.fallback.join(', '));
  if (res.missing.length) job.notes.push('未入力の必須らしき欄: ' + res.missing.join(', '));
  if (res.captcha) job.notes.push(res.captcha + 'あり');
  if (res.captcha && st.skipCaptcha) return finishJob(job, '要手動', job.notes.join(' / '));
  job.captcha = res.captcha || '';
  job.platform = res.platform || '';
  job.system = res.system || '';
  job.filled = res.filled;
  job.missing = res.missing;
  job.fillSig = fillSig(res);
  if ((await getState()).dryRun) {
    return finishJob(job, '送信可能', [res.captcha ? res.captcha + 'あり（人の認証が必要）' : '', job.notes.join(' / ')].filter(Boolean).join(' / '));
  }
  job.stage = 'ready';
  job.readyAt = Date.now();
  if (!(await saveJob(job))) return;
  pumpSubmit();
}

// ---------- 送信は1社ずつ ----------

let pumpBusy = false;
async function pumpSubmit() {
  if (pumpBusy) return;
  pumpBusy = true;
  try { await pumpInner(); } catch (e) { await log('送信の順番待ちでエラー: ' + e.message); } finally { pumpBusy = false; }
}

async function pumpInner() {
  const st = await getSettings();
  const gapMs = Math.max(0, Number(st.intervalSec) || 0) * 1000;
  const platformGapMs = Math.max(0, Number(st.platformGapMin == null ? 10 : st.platformGapMin)) * 60000;
  const s = await getState();
  if (!s.running) return;
  if (s.sendLock) {
    const holder = s.jobs && s.jobs[s.sendLock.tabId];
    if (holder) return;                          // 送信中・認証待ちの会社がある
    await mutate((x) => { x.sendLock = null; });  // 持ち主がいなくなった鍵は外す
  }
  const ready = Object.values(s.jobs || {}).filter((j) => j.stage === 'ready').sort((a, b) => a.readyAt - b.readyAt);
  if (!ready.length) return;
  // 同じホームページサービスへの送信が近すぎる会社は、押さずに後回し（サービス側の連続送信制限に配慮）
  const now = Date.now();
  const okJobs = [];
  for (const j of ready) {
    const last = j.platform && (s.platformSent || {})[j.platform];
    if (last && now - last < platformGapMs) {
      const readyAt = last + platformGapMs;
      if (readyAt - now > 60000) {
        await deferJob(j, '', { counted: false, readyAt, why: `同じホームページサービス（${j.platform}）への送信が続くため、押さずに${Math.ceil((readyAt - now) / 60000)}分後に回します` });
      } else {
        setTimeout(pumpSubmit, readyAt - now + 50);   // もうすぐ間隔があくので、それまで待つ
      }
      continue;
    }
    okJobs.push(j);
  }
  const job = okJobs[0];
  if (!job) return;
  const wait = (s.lastSubmitAt || 0) + gapMs - now;
  if (wait > 0) { setTimeout(pumpSubmit, Math.min(wait + 50, 60000)); return; }
  const got = await mutate((x) => {
    if (!x.running || x.sendLock) return false;
    const cur = x.jobs && x.jobs[job.tabId];
    if (!cur || cur.id !== job.id || cur.stage !== 'ready') return false;
    x.sendLock = { tabId: job.tabId, at: Date.now() };
    return true;
  });
  if (!got) return;
  if (st.mode === 'confirm') {
    job.stage = 'awaiting_confirm';
    job.token = Date.now();
    if (!(await saveJob(job))) return;
    await focusTab(job.tabId);
    await runInFrames(job.tabId, showConfirmPanel, [job.row.company || '', job.filled || [], job.missing || [], job.captcha, job.token], [0]).catch(() => {});
    return;
  }
  if (job.captcha) return waitForCaptcha(job, job.captcha);
  return doSubmit(job);
}

async function focusTab(tabId) {
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true, drawAttention: true });
  } catch (e) { /* noop */ }
}

// 送信ボタンを押す。押す直前にシートを「送信中」にする（この後は自動で送り直さない）
async function doSubmit(job) {
  if (!(await isCurrent(job))) return;
  const st = await getSettings();
  if (st.source === 'sheet' && job.claimed && !job.marked) {
    try { await gas({ action: 'mark', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId }); job.marked = true; }
    catch (e) {
      // 「送信中」を記録できないまま押すと、止まったときに同じ行をもう一度送るおそれがある。押さずに要確認で止める（1.9.2）
      await dlog(job, '「送信中」の記録に失敗: ' + e.message);
      return finishJob(job, '要確認', '「送信中」をシートに記録できなかったので、送信ボタンは押していません（' + e.message + '）');
    }
    if (!(await isCurrent(job))) return;
  }
  // 入力から時間がたっているので、念のため入力し直してから押す（ページ側で消された・別タブ操作の影響を避ける）
  if (job.readyAt && Date.now() - job.readyAt > 60000 && !job.refilled) {
    job.refilled = true;
    try { await fillForm(job); } catch (e) { /* noop */ }
  }
  job.stage = 'submitted';
  job.submitSteps = (job.submitSteps || 0) + 1;
  job.token = Date.now();
  job.waitedMore = 0;
  if (!(await saveJob(job))) return;
  let r;
  try { [r] = await runInFrames(job.tabId, () => window.__FS.submit(), [], [job.formFrame]); }
  catch (e) {
    // 押す途中で応答が切れた：押せたかどうか分からないので、失敗（＝次の手段へ）ではなく要確認にする（1.9.2）
    return finishJob(job, '要確認', '送信ボタンを押す途中で応答が切れました（押せたかどうか分かりません）：' + (e && e.message || e));
  }
  const res = r && r.result;
  if (!res || !res.ok) {
    const msg = (res && res.error) || '送信ボタンが見つかりません';
    return finishJob(job, (job.notes && job.notes.length) || (res && res.invalid) ? '要手動' : '送信失敗', [msg].concat(job.notes || []).join(' / '));
  }
  job.pressCount = (job.pressCount || 0) + 1;
  job.preThanks = !!res.preThanks;
  await saveJob(job);
  await jlog(job, `送信ボタンを押しました（${res.button || '送信'}）`);
  const token = job.token;
  setTimeout(() => checkStill(job.tabId, job.id, token), SUBMIT_CHECK_MS);
}

// 画像認証は解かずに一時停止し、人が解いたら自動で送信を続ける（待つのは設定の秒数まで）
async function waitForCaptcha(job, kind) {
  const st = await getSettings();
  job.captchaWaitSec = Math.max(5, Number(st.captchaWaitSec) || 20);
  job.stage = 'captcha';
  job.captchaWaited = true;
  job.captchaSince = Date.now();
  job.captchaKind = kind;
  job.token = Date.now();
  if (!(await saveJob(job))) return;
  await jlog(job, `${kind}があります。このタブで認証をお願いします（${job.captchaWaitSec}秒以内に解除されたら自動で送信、されなければ次の会社へ進みます）`);
  await focusTab(job.tabId);
  await runInFrames(job.tabId, showCaptchaBanner, [kind, job.token], [0]).catch(() => {});
  pollCaptcha(job.tabId, job.id, job.token);
}

async function pollCaptcha(tabId, id, token) {
  const job = await currentJob(tabId);
  if (!job || job.id !== id || job.token !== token || job.stage !== 'captcha') return;
  let solved = false;
  try {
    await inject(tabId);
    const c = await runInFrames(tabId, () => window.__FS && window.__FS.captchaSolved(), []);
    solved = c.some((x) => x.result === true);
    if (!solved) await runInFrames(tabId, showCaptchaBanner, [job.captchaKind, token], [0]).catch(() => {});
  } catch (e) { /* 読み込み中 */ }
  if (solved) {
    await jlog(job, '認証が解除されたので送信します');
    await runInFrames(tabId, () => { const b = document.getElementById('__fs_captcha'); if (b) b.remove(); }, [], [0]).catch(() => {});
    if (job.confirmPage) return pressConfirm(job, job.formFrame);
    return doSubmit(job);
  }
  if (Date.now() - job.captchaSince > (job.captchaWaitSec || 20) * 1000) {
    await runInFrames(tabId, () => { const b = document.getElementById('__fs_captcha'); if (b) b.remove(); }, [], [0]).catch(() => {});
    if ((job.pressCount || 0) > 0) return finishJob(job, '要確認', `確認画面の${job.captchaKind || '画像認証'}が${job.captchaWaitSec || 20}秒以内に解除されず、送信を完了できていない可能性があります`);
    return finishJob(job, '要手動', `${job.captchaKind || '画像認証'}が${job.captchaWaitSec || 20}秒以内に解除されなかったためスキップ`);
  }
  setTimeout(() => pollCaptcha(tabId, id, token), 2000);
}

function showCaptchaBanner(kind, token) {
  if (document.getElementById('__fs_captcha')) return;
  const d = document.createElement('div');
  d.id = '__fs_captcha';
  d.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#fbbc04;color:#202124;font:bold 15px sans-serif;padding:10px;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.3)';
  d.textContent = `問い合わせフォーム送信ツール：入力済みです。${kind}の認証をしてください。解除されたら自動で送信します。 `;
  const b = document.createElement('button');
  b.textContent = 'この会社をスキップ';
  b.style.cssText = 'margin-left:12px;padding:4px 10px;font:13px sans-serif;cursor:pointer';
  b.onclick = () => { d.remove(); chrome.runtime.sendMessage({ type: 'confirm', action: 'skip', token }); };
  d.appendChild(b);
  document.documentElement.appendChild(d);
}

async function pressConfirm(job, frameId) {
  job.stage = 'submitted';
  job.submitSteps = (job.submitSteps || 0) + 1;
  job.formFrame = frameId;
  job.token = Date.now();
  job.waitedMore = 0;
  if (!(await saveJob(job))) return;
  await jlog(job, '確認画面で送信ボタンを押します');
  let r;
  try { [r] = await runInFrames(job.tabId, () => window.__FS.clickConfirmSend(), [], [frameId]); } catch (e) { r = null; }
  if (r && r.result && r.result.ok) { job.pressCount = (job.pressCount || 0) + 1; await saveJob(job); }
  const token = job.token;
  setTimeout(() => checkStill(job.tabId, job.id, token), SUBMIT_CHECK_MS);
}

async function checkStill(tabId, id, token) {
  const job = await currentJob(tabId);
  if (!job || job.id !== id || job.token !== token || job.stage !== 'submitted') return;
  return handleAfterSubmit(job);
}

const afterSubmitBusy = new Set();
async function handleAfterSubmit(job) {
  // 送信後の確認も同時に2本走らせない（確認画面で送信ボタンを2回押すのを防ぐ）
  const key = `${job.id}:${job.token}`;
  if (afterSubmitBusy.has(key)) return;
  afterSubmitBusy.add(key);
  try { return await afterSubmitInner(job); } finally { afterSubmitBusy.delete(key); }
}

async function afterSubmitInner(job) {
  // 読み込み途中なら判定しない（送信の返事が返ってくる前に「まだフォームがある」と見間違えないため）
  try {
    const tab = await chrome.tabs.get(job.tabId);
    if (tab.status !== 'complete' && (job.loadWaits || 0) < 10) {
      job.loadWaits = (job.loadWaits || 0) + 1;
      await saveJob(job);
      const token = job.token;
      setTimeout(() => checkStill(job.tabId, job.id, token), 2000);
      return;
    }
  } catch (e) { return finishJob(job, job.pressCount ? '要確認' : '送信失敗', '作業用タブが見つかりません'); }
  try { await inject(job.tabId); } catch (e) { /* 読み込み途中 */ }
  let frames = [];
  try { frames = await runInFrames(job.tabId, (pre) => window.__FS && window.__FS.afterSubmit(pre), [!!job.preThanks]); } catch (e) { frames = []; }
  if (!(await isCurrent(job))) return;
  // 判定に使うのは、ページ本体と入力したフォームのフレームだけ（広告やチャットの枠の「ありがとう」は数えない）
  const states = frames.filter((f) => f.frameId === 0 || f.frameId === job.formFrame)
    .map((f) => Object.assign({ frameId: f.frameId }, f.result || { state: 'unknown' }));
  await dlog(job, '送信後の画面: ' + (states.map((x) => x.state + (x.message ? '(' + x.message + ')' : '') + (x.sameDoc ? '[同じ画面]' : '')).join(' / ') || '読み取れず'));
  const notes = (job.notes || []).join(' / ');
  const thanks = states.find((x) => x.state === 'thanks' && x.strength !== 'weak') || states.find((x) => x.state === 'thanks');
  if (thanks) await dlog(job, `完了判定の根拠: ${thanks.via || '完了文言'}（${{ strong: '強', medium: '中', weak: '弱' }[thanks.strength] || '中'}）`);
  // 根拠が弱い完了（送信前から同じ文言があった・フッターにしかない等）は送信済みに数えない
  if (thanks && thanks.strength === 'weak') return finishJob(job, '要確認', `完了画面らしき表示はあるが根拠が弱い（${thanks.via}）。届いたか確認してください`, 'E09');
  if (thanks) return finishJob(job, '送信済み', (job.notes || []).filter((n) => /補完/.test(n)).join(' / '));
  const confirm = states.find((x) => x.state === 'confirm');
  if (confirm) job.sawConfirm = true;
  if (confirm && job.submitSteps < MAX_SUBMIT_STEPS) {
    // 確認画面に画像認証がある場合も、人が解くのを待つ
    if (!job.captchaWaited) {
      let cap = [];
      try { cap = await runInFrames(job.tabId, () => window.__FS && window.__FS.captchaType(), []); } catch (e) { /* noop */ }
      const found = cap.find((c) => c.result);
      if (found) { job.formFrame = confirm.frameId; job.confirmPage = true; return waitForCaptcha(job, found.result); }
    }
    return pressConfirm(job, confirm.frameId);
  }
  const err = states.find((x) => x.state === 'error');
  if (err && RATE_LIMIT_RE.test(err.message || '')) {
    // 1回しか押していないのに断られた＝こちらの送信は受け付けられていない。時間をおいて1回だけ送り直す
    if ((job.pressCount || 0) <= 1) return deferJob(job, err.message);
    return finishJob(job, '要確認', `${err.message}（2回以上押した後のため、届いているか確認してください）`, 'E13');
  }
  if (err && (err.rejected || /^サイト側で送信が受け付けられませんでした/.test(err.message || ''))) return finishJob(job, '要手動', err.message, 'E10');
  if (err && !job.retried) {
    // サイトが入力エラーを返した＝送信は受け付けられていない。1回だけ入力し直して押す
    job.retried = true;
    job.formFrame = err.frameId;
    job.submitSteps = 0;
    job.stage = 'fill';
    if (!(await saveJob(job))) return;
    job.lastError = err.message;
    if (!(await saveJob(job))) return;
    await jlog(job, `入力エラーのため入力し直します（${err.message}）`);
    let re = null;
    try { re = await fillForm(job); } catch (e) { /* noop */ }
    if (re && re.customerOnly && re.customerOnly.length) {
      return finishJob(job, '要手動', `入力エラー（${err.message.slice(0, 80)}）。${re.customerOnly.join('・')} に合う答えがないため送信していません`);
    }
    // エラーに名前が出ている欄が、入れ直しても空のまま＝押しても同じエラーになるので押さない
    let left = [];
    try { const [u] = await runInFrames(job.tabId, (m) => window.__FS.unresolved(m), [err.message], [job.formFrame]); left = (u && u.result) || []; } catch (e) { /* noop */ }
    if (left.length) return finishJob(job, '要手動', `入力エラーを直せませんでした（${left.join('・')}）。送信は受け付けられていません: ${err.message.slice(0, 100)}`);
    if (re && job.fillSig && fillSig(re) === job.fillSig) {
      return finishJob(job, '要手動', `入力エラーが出ましたが、入れ直しても内容が変わらないため押し直していません（送信は受け付けられていません）: ${err.message.slice(0, 120)}`);
    }
    return doSubmit(job);
  }
  if (err) return finishJob(job, job.notes && job.notes.length ? '要手動' : '送信失敗', [err.message, notes].filter(Boolean).join(' / '), 'E06');
  // 完了もエラーも出ていない：少し待ってもう一度だけ見る（送信の返事が遅いサイト・画面が切り替わらないサイト向け）
  if ((job.waitedMore || 0) < 1) {
    job.waitedMore = (job.waitedMore || 0) + 1;
    if (!(await saveJob(job))) return;
    const token = job.token;
    setTimeout(() => checkStill(job.tabId, job.id, token), SUBMIT_CHECK_MS);
    return;
  }
  // 押した後に完了画面を確認できない：届いたか分からないので、押し直さずに「要確認」
  const form = states.find((x) => x.state === 'form');
  // 1回目で入力エラーが出て（＝受け付けられていない）、入れ直して押しても同じ画面のまま＝まだ入力エラーのまま
  if (job.retried && job.lastError && form && form.sameDoc) {
    return finishJob(job, '要手動', `入力エラーが解消できませんでした（${job.lastError.slice(0, 120)}）。送信は受け付けられていません`);
  }
  const why = form && form.sameDoc ? '送信ボタンを押しても画面が変わらず、完了表示もありません（サイト側で止まった可能性）'
    : '送信ボタンは押したが完了画面を確認できず';
  // 確認画面までは進んだが、その先が読めなかった＝確認画面の扱いの問題（E08）。それ以外は受付結果が読めない（E09）
  return finishJob(job, '要確認', [why + '。届いたか分からないため押し直していません', notes].filter(Boolean).join(' / '), job.sawConfirm || confirm ? 'E08' : 'E09');
}

// 確認モードで画面右上に出すパネル（ページ内で実行される）
function showConfirmPanel(company, filled, missing, captcha, token) {
  const old = document.getElementById('__fs_panel');
  if (old) old.remove();
  const host = document.createElement('div');
  host.id = '__fs_panel';
  host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  root.innerHTML = `
    <style>
      .p{font:13px/1.5 sans-serif;background:#fff;color:#222;border:2px solid #1a73e8;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25);width:340px;max-height:70vh;overflow:auto;padding:12px}
      h3{margin:0 0 8px;font-size:14px}
      table{width:100%;border-collapse:collapse}td{border-top:1px solid #eee;padding:3px;vertical-align:top;word-break:break-all}
      .w{color:#c5221f;margin:6px 0}
      button{margin:8px 6px 0 0;padding:6px 12px;border-radius:4px;border:1px solid #1a73e8;cursor:pointer;font-size:13px}
      .s{background:#1a73e8;color:#fff}
    </style>
    <div class="p">
      <h3>送信前の確認：${esc(company)}</h3>
      <table>${filled.map((f) => `<tr><td>${esc(f.label)}</td><td>${esc(f.value)}</td></tr>`).join('')}</table>
      ${missing.length ? `<div class="w">未入力の必須項目：${esc(missing.join(', '))}</div>` : ''}
      ${captcha ? `<div class="w">${esc(captcha)} があります。画面で操作してから送信してください。</div>` : ''}
      <div class="w" style="color:#555">ページ上で内容を直してから「送信する」を押せます。</div>
      <button class="s" id="send">送信する</button><button id="skip">スキップ</button>
    </div>`;
  root.getElementById('send').onclick = () => { host.remove(); chrome.runtime.sendMessage({ type: 'confirm', action: 'send', token }); };
  root.getElementById('skip').onclick = () => { host.remove(); chrome.runtime.sendMessage({ type: 'confirm', action: 'skip', token }); };
  document.documentElement.appendChild(host);
}

// ---------- イベント ----------

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const job = await currentJob(tabId);
  if (!job) return;
  const token = job.token;
  setTimeout(() => { onPageReady(tabId, token).catch((e) => finishJob(job, job.pressCount ? '要確認' : '送信失敗', e.message)); }, PAGE_WAIT_MS);
});

// 作業用タブが閉じられたら、その会社だけ片付けて、別のタブで続ける
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await getState();
  if (!s.running) return;
  await mutate((x) => { x.workerTabs = (x.workerTabs || []).filter((t) => t !== tabId); });
  const job = s.jobs && s.jobs[tabId];
  if (!job) return;
  if (job.pressCount) return finishJob(job, '要確認', '送信ボタンを押した後に作業用タブが閉じられました');
  const removed = await mutate((x) => {
    const cur = x.jobs && x.jobs[tabId];
    if (!cur || cur.id !== job.id) return false;
    delete x.jobs[tabId];
    if (x.sendLock && x.sendLock.tabId === tabId) x.sendLock = null;
    x.deferred = (x.deferred || []).concat({ row: job.row, readyAt: Date.now() });
    return true;
  });
  if (removed) {
    await releaseOrReview(job, 'タブが閉じられたため');
    await jlog(job, '作業用タブが閉じられたので、後でもう一度処理します');
    setTimeout(fillSlots, 500);
    setTimeout(pumpSubmit, 500);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (/^dm[A-Z]/.test(msg.type || '')) return dmMessage(msg);   // ③ Instagram DM（dm.js）
    if (msg.type === 'composeStart') return composeStart();
    if (msg.type === 'composeStop') { await chrome.storage.local.set({ composeStopReq: true }); return { ok: true }; }
    if (msg.type === 'start') { const { composing, dm } = await chrome.storage.local.get(['composing', 'dm']); if (composing && composing.running) return { ok: false, error: '本文作成の実行中です' }; if (dm && dm.running) return { ok: false, error: 'Instagram DM の実行中です' }; return start({ dryRun: !!msg.dryRun }); }
    if (msg.type === 'stop') return stop();
    if (msg.type === 'ping') return ping(msg.override);
    if (msg.type === 'clearResults') { await mutate((s) => { s.results = []; s.log = []; }); return { ok: true }; }
    if (msg.type === 'confirm') {
      const s = await getState();
      const job = Object.values(s.jobs || {}).find((j) => j.token === msg.token);
      if (!job) return { ok: false };
      if (msg.action === 'skip') { await finishJob(job, job.pressCount ? '要確認' : 'スキップ', '手動でスキップ'); return { ok: true }; }
      if (job.stage !== 'awaiting_confirm') return { ok: false };
      await doSubmit(job);
      return { ok: true };
    }
    return { ok: false };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
  return true;
});

// ---------- 見張り（タイムアウト対策） ----------
// Chrome は拡張機能の裏側を30秒ほどで眠らせるため、タイマーが消えて止まることがある。
// 1分ごとに起きて、止まった処理を動かし直し、進まなくなった会社は打ち切る。
const STUCK_MS = 120000;  // 2分なにも進まなければ打ち切る
// 実行中はパソコンがスリープしないようにする（画面ロックや画面オフは可。止まるのはスリープ・電源オフ・ブラウザ終了のときだけ）
async function syncKeepAwake() {
  const s = await getState();
  const { composing } = await chrome.storage.local.get('composing');
  const { dm } = await chrome.storage.local.get('dm');
  const busy = s.running || (composing && composing.running) || (dm && dm.running);
  try { busy ? chrome.power.requestKeepAwake('system') : chrome.power.releaseKeepAwake(); } catch (e) { /* power が使えない環境 */ }
  return busy;
}
chrome.storage.onChanged.addListener((ch) => { if (ch.state || ch.composing || ch.dm) syncKeepAwake(); });

chrome.alarms.create('fs-watchdog', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'fs-watchdog') return;
  await syncKeepAwake();
  const s = await getState();
  if (!s.running) return;
  await applySpeed();
  const now = Date.now();
  for (const job of Object.values(s.jobs || {})) {
    const idle = now - (job.lastAt || job.startedAt || 0);
    if (job.stage === 'ready' || job.stage === 'awaiting_confirm') continue;     // 送信の順番待ち・確認待ち
    if (job.stage === 'captcha') {
      if (now - job.captchaSince > (job.captchaWaitSec || 20) * 1000 + 30000) pollCaptcha(job.tabId, job.id, job.token);
      continue;
    }
    if (job.stage === 'submitted') {
      if (idle > SUBMIT_CHECK_MS * 2 && idle < STUCK_MS) handleAfterSubmit(job);   // 消えたタイマーの代わりに結果を見る
      else if (idle >= STUCK_MS) await finishJob(job, '要確認', '送信ボタンを押した後、2分以上結果を確認できませんでした');
      continue;
    }
    if (idle > STUCK_MS) {
      if (await retryLoad(job, 'ページが2分以上応答しない')) continue;
      await finishJob(job, '送信失敗', 'ページが2分以上応答しないため打ち切り（開き直しても同じ）');
    }
  }
  fillSlots();
  pumpSubmit();
});


// ---------- 本文作成（A会社名・B HPから D件名・E本文を作る） ----------
// HPは作業用タブで実際に開いて、表示された画面の内容を読む（JavaScriptで描くページにも対応）。
// 1社あたり トップ＋会社概要などのページ最大3つ＋事業内容などのページ最大2つ。

let composeTabId = null;
async function composeTab() {
  try { if (composeTabId) { await chrome.tabs.get(composeTabId); return composeTabId; } } catch (e) { composeTabId = null; }
  composeTabId = (await chrome.tabs.create({ url: 'about:blank', active: true })).id;
  return composeTabId;
}

// タブでページを開き、読み込み完了と描画を待ってから、表示中のHTMLを読む
async function readPage(url) {
  const tabId = await composeTab();
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = (err) => { if (done) return; done = true; clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); err ? reject(err) : resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    const timer = setTimeout(() => finish(), 20000);   // 20秒で読み込みが終わらなくても、表示できている分を読む
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.update(tabId, { url }).catch(finish);
  });
  await new Promise((r) => setTimeout(r, PAGE_WAIT_MS));
  let res;
  try { [res] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ html: document.documentElement.outerHTML, url: location.href }) }); }
  catch (e) { throw new Error('ページを表示できない'); }
  if (!res || !res.result || !/^https?:/.test(res.result.url)) throw new Error('ページを表示できない');
  return res.result;
}

// 雛形は送信者ごと。ポップアップで選んだ雛形（A・B…）を使う
function getTemplate(st) {
  const p = activeProfile(st);
  const t = (p.templates || []).find((x) => x.name === p.templateName) || (p.templates || [])[0];
  if (!t || !t.body) return { error: `送信者「${p.id || '未登録'}」に本文の雛形がありません（設定画面で登録してください）`, profile: p.id };
  if (!(t.subject + t.body).includes('{会社名}') || !(t.subject + t.body).includes('{ジャンル}')) return { error: `雛形「${t.name}」に {会社名} と {ジャンル} が必要です`, profile: p.id };
  return { subject: t.subject || '', body: t.body, name: t.name, profile: p.id };
}

async function composeOne(row, st) {
  const steps = [];
  const pages = [];
  const texts = [];
  let home;
  // シートのURLがお問い合わせページなどでも、必ずトップページから読む（トップに本業がいちばん書かれているため）
  let top = normalizeUrl(row.url);
  try {
    const u = new URL(top);
    // github.io などはサイトがフォルダの下にあるので、最初のフォルダまでをトップとみなす
    top = /\.github\.io$/.test(u.hostname) ? u.origin + '/' + (u.pathname.split('/')[1] || '') + '/' : u.origin + '/';
  } catch (e) { /* そのまま */ }
  try { home = await readPage(top); }
  catch (e) {
    try { home = await readPage(normalizeUrl(row.url)); }
    catch (e2) { return { ok: false, reason: 'HPを開けない（' + e2.message + '）', steps }; }
  }
  const p0 = FSCompose.extract(home.html);
  pages.push(p0); texts.push(p0.body);
  // トップの中身がほとんどない（入口ページなど）ときは、シートのURLのページも読む
  if (p0.body.replace(/\s/g, '').length < 300 && normalizeUrl(row.url) !== top) {
    try { const h = await readPage(normalizeUrl(row.url)); const pi = FSCompose.extract(h.html); pages.push(pi); texts.push(pi.body); } catch (e) { /* なくても続ける */ }
  }
  const prof = FSCompose.profileLinks(p0, home.url, 3);
  const serv = FSCompose.serviceLinks(p0, home.url, 2).filter((u) => !prof.includes(u));
  const links = prof.concat(serv);
  steps.push('会社概要などのページ: ' + (prof.join(' ') || 'なし') + '／事業内容などのページ: ' + (serv.join(' ') || 'なし'));
  for (const u of links) {
    try { const h = await readPage(u); const pi = FSCompose.extract(h.html); pages.push(pi); texts.push(pi.body); }
    catch (e) { steps.push('取得失敗: ' + u); }
  }
  // ③ シートのK列に指定があれば最優先
  let genre = row.genre, genreFrom = 'シート指定';
  if (!genre) {
    const g = FSCompose.pickGenre(pages, row.company);
    steps.push('③候補: ' + (g.candidates || []).map((c) => c.label + '(' + Math.round(c.total) + ')').join(' / ') + (g.fallback ? ' [HP記載のサービス名]' : ''));
    if (!g.genre) return { ok: false, reason: g.reason, steps };
    genre = g.genre; genreFrom = g.fallback ? 'HP記載のサービス名' : '業種辞書';
  }
  // ② 代表者名：公式HPに明記されていて、候補が1人に決まるときだけ使う
  const rep = FSCompose.findRepresentative(texts);
  steps.push('②代表者: ' + (rep.name ? rep.full + ' → ' + rep.name + ' 様' : 'ご担当者（' + rep.reason + '）'));
  const tpl = getTemplate(st);
  if (tpl.error) return { ok: false, reason: tpl.error, steps };
  steps.push(`雛形: ${tpl.profile} / ${tpl.name}`);
  const r = FSCompose.compose(tpl, { company: row.company, repName: rep.name, genre });
  if (!r.ok) return { ok: false, reason: r.reason, steps };
  steps.push('雛形との一致確認: OK');
  return { ok: true, subject: r.subject, body: r.body, genre, genreFrom, rep: rep.name, steps };
}

// 本文作成のログは送信のログと分けて保存する
async function clog(msg) {
  const { composeLog } = await chrome.storage.local.get('composeLog');
  const t = new Date().toLocaleTimeString('ja-JP');
  await chrome.storage.local.set({ composeLog: [`${t} ${msg}`, ...(composeLog || [])].slice(0, 300) });
}

async function composeStart() {
  const st = await getSettings();
  if (st.source !== 'sheet') return { ok: false, error: '本文作成はスプレッドシート連携のときだけ使えます' };
  const s = await getState();
  if (s.running) return { ok: false, error: '送信の実行中です' };
  const { composing } = await chrome.storage.local.get('composing');
  if (composing && composing.running && Date.now() - (composing.at || 0) < 120000) return { ok: false, error: 'すでに本文作成を実行中です' };
  const tpl = getTemplate(st);
  if (tpl.error) return { ok: false, error: tpl.error };
  await clog(`雛形「${tpl.name}」（送信者: ${tpl.profile}）で本文を作成します`);
  await chrome.storage.local.set({ composeStopReq: false, composing: { running: true, at: Date.now(), done: 0, ok: 0, ng: 0, total: 0, cur: '' } });
  await applySpeed();
  composeLoop(st).catch(async (e) => { await clog('本文作成が止まりました: ' + e.message); await chrome.storage.local.set({ composing: { running: false } }); });
  return { ok: true };
}

async function composeLoop(st) {
  const tried = [];
  const c = { running: true, at: Date.now(), done: 0, ok: 0, ng: 0, total: 0, cur: '' };
  await clog('本文作成を開始します（A会社名・B HPがあり、本文が空の行）');
  for (;;) {
    const list = await gas({ action: 'composeList', sheet: st.sheetName || '', limit: 20, skip: tried });
    if (!c.total) c.total = list.pending;
    const rows = list.rows.filter((r) => !tried.includes(r.row));
    if (!rows.length) break;
    for (const row of rows) {
      const { composeStopReq } = await chrome.storage.local.get('composeStopReq');
      if (composeStopReq) { await clog('本文作成を停止しました'); await chrome.storage.local.set({ composing: Object.assign(c, { running: false }) }); return; }
      tried.push(row.row);
      c.cur = row.company; c.at = Date.now();
      await chrome.storage.local.set({ composing: c });
      const t0 = Date.now();
      let r;
      try { r = await composeOne(row, st); } catch (e) { r = { ok: false, reason: e.message, steps: [] }; }
      const sec = Math.round((Date.now() - t0) / 100) / 10;
      try {
        await gas(r.ok
          ? { action: 'compose', sheet: list.sheet, row: row.row, url: row.url, subject: r.subject, body: r.body, note: '' }
          : { action: 'compose', sheet: list.sheet, row: row.row, url: row.url, note: r.reason });
      } catch (e) { r = { ok: false, reason: '書き込み失敗: ' + e.message, steps: r.steps }; }
      c.done++; if (r.ok) c.ok++; else c.ng++;
      await clog(`[${row.company}] 本文作成${r.ok ? `OK（③${r.genre}／${r.genreFrom}・②${r.rep ? r.rep + ' 様' : 'ご担当者 様'}）` : '不可（' + r.reason + '）'}`);
      const { composeResults } = await chrome.storage.local.get('composeResults');
      const results = [{ at: new Date().toLocaleString('ja-JP'), company: row.company, url: row.url, status: r.ok ? '本文作成OK' : '本文作成不可',
        note: r.ok ? `③${r.genre}（${r.genreFrom}）／②${r.rep ? r.rep + ' 様' : 'ご担当者 様'}` : r.reason, formUrl: '', sec, steps: r.steps || [] }].concat(composeResults || []).slice(0, 500);
      await chrome.storage.local.set({ composeResults: results });
      await chrome.storage.local.set({ composing: c });
    }
  }
  await clog(`本文作成が終わりました（作成 ${c.ok}件・作成不可 ${c.ng}件）`);
  await chrome.storage.local.set({ composing: Object.assign(c, { running: false, cur: '' }) });
}

// ---------- ③ Instagram DM（L列「問い合わせ先指定URL」・B列が Instagram の行） ----------
importScripts('dm.js');

// ---------- 管理ツール（営業オート管理）からの指示（1.9.0） ----------
// 管理ツールの拡張機能 ID だけを受け付ける。指示は画面のボタンと同じ処理を呼ぶだけ
const MANAGER_ID = 'efegmjjnimbfnklhkeobcjgjnnhdngje';
async function managerStatus() {
  const s = await getState();
  const { composing, dm, settings } = await chrome.storage.local.get(['composing', 'dm', 'settings']);
  return { ok: true, tool: 'form', version: chrome.runtime.getManifest().version, sheet: (settings && settings.sheetName) || '',
    sending: !!s.running, composing: !!(composing && composing.running), dm: !!(dm && dm.running),
    chainSend: !!(await chrome.storage.local.get('mgrChainSend')).mgrChainSend,
    counts: (s.run && s.run.counts) || {}, total: (s.run && s.run.total) || 0 };
}
async function useSheet(sheet) {
  if (!sheet) return;
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: Object.assign({}, settings || {}, { sheetName: String(sheet) }) });
}
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== MANAGER_ID || !msg) return;
  (async () => {
    if (msg.cmd === 'status') return managerStatus();
    await useSheet(msg.sheet);
    if (msg.cmd === 'compose') return composeStart();
    if (msg.cmd === 'send') {
      const { composing, dm } = await chrome.storage.local.get(['composing', 'dm']);
      if (composing && composing.running) return { ok: false, error: '本文作成の実行中です' };
      if (dm && dm.running) return { ok: false, error: 'Instagram DM の実行中です' };
      return start({});
    }
    // 本文作成 → 終わったら送信（本文作成の終わりは下の storage の見張りで拾う）
    if (msg.cmd === 'composeThenSend') {
      const r = await composeStart();
      if (r && r.ok) await chrome.storage.local.set({ mgrChainSend: true });
      return r;
    }
    if (msg.cmd === 'dm') return dmMessage({ type: 'dmStart' });
    if (msg.cmd === 'stop') { await chrome.storage.local.set({ mgrChainSend: false, composeStopReq: true }); await stop('管理ツールから止めました'); return { ok: true }; }
    return { ok: false, error: '知らない指示です：' + msg.cmd };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'local' || !ch.composing) return;
  const was = ch.composing.oldValue && ch.composing.oldValue.running, now = ch.composing.newValue && ch.composing.newValue.running;
  if (!was || now) return;
  const { mgrChainSend } = await chrome.storage.local.get('mgrChainSend');
  if (!mgrChainSend) return;
  await chrome.storage.local.set({ mgrChainSend: false });
  await log('管理ツールの指示：本文作成が終わったので送信を始めます');
  start({});
});
