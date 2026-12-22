// ツールバーのアイコンで画面を開く（開いていれば前面へ）＋ 対象ブック固定モードの定期処理
//
// 役割の分け方（v1.5.0・実測にもとづく）
//   offscreen の文書から使える拡張機能の API は chrome.runtime だけで、chrome.tabs・chrome.scripting・
//   chrome.storage・chrome.alarms は使えない（Chrome 153 で実測）。そのため、
//   ・offscreen：公式サイトの HTML の解析（DOMParser が必要な処理）だけ
//   ・この service worker：定期実行（alarms）・OFZA との通信（ログイン済みタブ経由）・スプレッドシート（GAS）との通信・保存
importScripts('logic.js', 'fixed.js', 'hub-config.js', 'nav.js');

const APP_URL = chrome.runtime.getURL('app.html');
async function openApp(hash) {
  const tabs = await chrome.tabs.query({url: APP_URL + '*'});
  if (tabs.length) {
    await chrome.windows.update(tabs[0].windowId, {focused: true});
    await chrome.tabs.update(tabs[0].id, {active: true});
    return;
  }
  await chrome.tabs.create({url: APP_URL + (hash || '')});
}
chrome.action.onClicked.addListener(() => { openApp(); });

// ------------------------------------------------------------------ offscreen（HTML の解析だけ）
let creatingOffscreen = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  const has = chrome.runtime.getContexts ? (await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url]})).length > 0 : false;
  if (has) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: '公式サイトの HTML から会社名・電話番号を読み取るため'})
      .catch(e => { if (!/single offscreen|only a single/i.test(String(e && e.message))) throw e; })
      .finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}
setPageParser(async (html, url) => {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({target: 'offscreen', type: 'parse', html, url});
  if (!r || r.error) throw new Error('ページを解析できませんでした' + (r && r.error ? '：' + r.error : ''));
  return r.page;
});

// ------------------------------------------------------------------ 定期処理
const ALARM = 'ofza-fixed-poll';
async function schedule() {
  const s = await loadSettings();
  const want = s.fixed_mode && s.poll_enabled;
  const cur = await chrome.alarms.get(ALARM);
  if (!want) { if (cur) await chrome.alarms.clear(ALARM); return; }
  if (!cur || cur.periodInMinutes !== s.poll_minutes) await chrome.alarms.create(ALARM, {periodInMinutes: s.poll_minutes, delayInMinutes: s.poll_minutes});
}
const store = {get: async (k) => (await chrome.storage.local.get(k))[k], set: (k, v) => chrome.storage.local.set({[k]: v})};

// 自動処理と画面からの手動実行は同時に走らせない（Web Locks。待たずに、使用中ならその回はスキップ）
async function pollOnce(trigger) {
  const s = await loadSettings();
  if (!s.fixed_mode) return {state: 'off'};
  // ログアウト中は自動処理をしない（v1.5.20）
  if (!(await authLoggedIn())) return {state: 'locked', message: 'ログアウト中のため、自動処理は止めています（ログインすると再開します）'};
  if (trigger !== 'manual' && !s.poll_enabled) return {state: 'off'};
  const prev = (await store.get('fixed_status')) || {};
  const result = await navigator.locks.request('ofza-run', {ifAvailable: true}, async (lock) => {
    if (!lock) return null;
    await store.set('fixed_running', {at: Date.now(), trigger});
    const keep = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}); }, 20000);   // 処理中に service worker が止まらないように
    try {
      return await runFixedPoll({
        settings: s, gas: (p) => gasCall(s, p), makeOfza: (st) => new Ofza(st, null, {noOpen: true}), store,
        now: () => new Date(), keepAlive: () => {},
        onProgress: (i, n, v) => { store.set('fixed_running', {at: Date.now(), trigger, i, n, row: v.row}); },
      });
    } catch (e) {
      return {at: Date.now(), state: 'error', message: '自動処理が止まりました：' + (e && e.message || e) + '（書き戻していない行は次回やり直します）', detected: 0, processed: 0, held: 0, holds: [], written: []};
    } finally { clearInterval(keep); await chrome.storage.local.remove('fixed_running'); }
  });
  if (!result) {
    const st = {...prev, lastSkip: {at: Date.now(), trigger, reason: '実行中のためスキップ'}};
    await store.set('fixed_status', st);
    return {state: 'skipped', reason: '実行中のためスキップ'};
  }
  result.trigger = trigger;
  result.offlineStreak = result.state === 'offline' ? (prev.offlineStreak || 0) + 1 : 0;
  // 直近に書いた行は、前回までの分も少し残す（画面で確かめられるように）
  result.recent = [...(result.written || []).map(w => ({...w, at: result.at})), ...(prev.recent || [])].slice(0, 100);
  await store.set('fixed_status', result);
  return result;
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) pollOnce('alarm'); });
chrome.runtime.onStartup.addListener(() => { schedule(); });
// 起動時に1回：chrome.storage.session はブラウザーを起動し直すと空になる。空なら、この起動で最初の1回として自動処理を動かす
// （onStartup は読み込み方によって来ないことがあるため、こちらで確実に1回動かす。拡張機能を再読み込みしたときも1回動く）
async function startupOnce() {
  try {
    const r = await chrome.storage.session.get('ofza_started');
    if (r.ofza_started) return;
    await chrome.storage.session.set({ofza_started: Date.now()});
  } catch (e) { return; }
  await schedule();
  pollOnce('startup');
}
chrome.runtime.onInstalled.addListener(async (d) => { if (d.reason === 'install') openApp('#settings'); await schedule(); });
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) schedule(); });
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.target !== 'background') return;
  if (m.type === 'dbg-dump') { reply({text: dbg.t0 ? dbgText({mask: !!m.mask, version: chrome.runtime.getManifest().version}) : ''}); return; }
  if (m.type === 'poll-now') { pollOnce('manual').then(reply, e => reply({state: 'error', message: String(e && e.message || e)})); return true; }
});
schedule();
startupOnce();
firstSchedule();

// ------------------------------------------------------------------ 一次確認（全件ナビ）v1.7.0
// 統合ブックのつなぎ先が入っていれば、2分ごとに統合ブックの「一次確認まだ」の会社を全件ナビで確かめて返す。
// OFZA には接続しない（送る直前の OFZA の確認と記載は今までどおり）。止めたいときは first_enabled を false に
const FIRST_ALARM = 'ofza-first';
async function firstSchedule() {
  const on = !!navHub().url && (await store.get('first_enabled')) !== false;
  const cur = await chrome.alarms.get(FIRST_ALARM);
  if (!on) { if (cur) await chrome.alarms.clear(FIRST_ALARM); return; }
  if (!cur) await chrome.alarms.create(FIRST_ALARM, {periodInMinutes: 2, delayInMinutes: 1});
}
async function firstNow(trigger) {
  if (!navHub().url) return {state: 'off', message: '統合ブックのつなぎ先が入っていません'};
  if ((await store.get('first_enabled')) === false && trigger !== 'manual') return {state: 'off'};
  if (!(await authLoggedIn())) return {state: 'locked', message: 'OFZA 照合ツールにログインしていないため、一次確認は止めています'};
  return navigator.locks.request('ofza-first', {ifAvailable: true}, async (lock) => {
    if (!lock) return {state: 'skipped', message: '前の一次確認がまだ動いています'};
    const s = await loadSettings();
    const st = {state: 'running', at: Date.now(), trigger};
    await store.set('first_status', st);
    try {
      const r = await firstRunOnce(s, {progress: (t) => { st.progress = t; store.set('first_status', st); }});
      const fin = {state: 'done', at: Date.now(), ...r};
      await store.set('first_status', fin);
      return fin;
    } catch (e) {
      const fin = {state: 'error', at: Date.now(), message: String(e && e.message || e)};
      await store.set('first_status', fin);
      return fin;
    }
  });
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === FIRST_ALARM) firstNow('alarm'); });
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.target !== 'background') return;
  if (m.type === 'first-now') { firstNow('manual').then(reply, e => reply({state: 'error', message: String(e && e.message || e)})); return true; }
  if (m.type === 'first-status') { store.get('first_status').then(x => reply({status: x || null, nav: navLabel(), enabled: !!navHub().url})); return true; }
});

// 検証用（テストから呼ぶ）
self.__ofzaBg = {pollOnce, schedule, ensureOffscreen};

// ------------------------------------------------------------------ 管理ツール（営業オート管理）からの指示（v1.5.34）
// 管理ツールの拡張機能 ID だけを受け付ける。「今すぐ自動処理を実行」と同じ処理を、残りがなくなるまで続ける
const MANAGER_ID = 'efegmjjnimbfnklhkeobcjgjnnhdngje';
let mgrLoop = null;
async function managerRunUntilEmpty(maxRounds) {
  const out = {rounds: 0, processed: 0, last: null};
  for (let i = 0; i < maxRounds; i++) {
    const r = await pollOnce('manual');
    out.rounds++; out.last = r;
    if (!r || r.state === 'skipped' || r.state === 'off' || r.state === 'locked' || r.state === 'error' || r.state === 'offline') break;
    out.processed += r.processed || 0;
    if (!(r.deferred > 0) || !(r.processed > 0)) break;   // 残りがない、または進まない（保留だけ）なら終わり
  }
  return out;
}
chrome.runtime.onMessageExternal.addListener((m, sender, reply) => {
  if (!sender || sender.id !== MANAGER_ID || !m) return;
  (async () => {
    if (m.cmd === 'status') {
      const s = await loadSettings();
      return {ok: true, tool: 'ofza', version: chrome.runtime.getManifest().version, fixedMode: !!s.fixed_mode, poll: !!s.poll_enabled, sheet: s.fixed_sheet, spreadsheet: s.fixed_spreadsheet,
        loggedIn: await authLoggedIn(), running: !!(await store.get('fixed_running')) || !!mgrLoop, status: (await store.get('fixed_status')) || null,
        recordGate: !!s.fixed_record_gate, record: (await store.get('auto_record')) || null, first: (await store.get('first_status')) || null};
    }
    // 営業オート管理から：固定モードの対象を統合ブックの「OFZA確認」タブにする（前の設定は fixed_backup に残す）
    if (m.cmd === 'config') {
      const id = String(m.spreadsheet || '').trim();
      if (!/^[\w-]{3,}$/.test(id)) return {ok: false, error: '統合ブックの ID が正しくありません'};
      const s = await loadSettings();
      const sheet = String(m.sheet || 'OFZA確認'), hr = Number(m.headerRow) || 1, dr = Number(m.dataRow) || 2;
      if (s.fixed_mode && s.fixed_record_gate && s.fixed_spreadsheet === id && s.fixed_sheet === sheet && Number(s.fixed_header_row) === hr && Number(s.fixed_data_row) === dr) return {ok: true, unchanged: true};
      await store.set('fixed_backup', {at: Date.now(), fixed_mode: s.fixed_mode, fixed_spreadsheet: s.fixed_spreadsheet, fixed_sheet: s.fixed_sheet, fixed_header_row: s.fixed_header_row, fixed_data_row: s.fixed_data_row});
      await saveSettings({...s, fixed_mode: true, poll_enabled: true, fixed_record_gate: true, fixed_spreadsheet: id, fixed_sheet: sheet, fixed_header_row: hr, fixed_data_row: dr, fixed_cols: {...DEFAULT_SETTINGS.fixed_cols}});
      return {ok: true, changed: true};
    }
    // 営業オート管理から：統合ブックが「記載OK」にした行を OFZA に記録する（画面の「記録の準備」→「OFZA に記録する」と同じ手順。
    // 準備（登録の確認）・書く前後の読み直し・同じ登録への書き込みを1つずつ、はそのまま。人の確認の代わりに、迷う行は書かずに残す）
    if (m.cmd === 'record') {
      const s = await loadSettings();
      if (!s.fixed_mode || !s.fixed_record_gate) return {ok: false, error: '統合ブックとつないでいないため、自動の記録はしません（管理画面から統合ブックにつないでください）'};
      if (!(await authLoggedIn())) return {ok: false, error: 'OFZA 照合ツールにログインしていません'};
      const at = Date.now();
      await store.set('auto_record', {state: 'starting', at});
      // 画面が開いていれば、画面が auto_record を見て始める。開いていなければ開く
      const tabs = await chrome.tabs.query({url: APP_URL + '*'});
      if (!tabs.length) await chrome.tabs.create({url: APP_URL + '#autorecord', active: false});
      return {ok: true, started: true, at};
    }
    if (m.cmd === 'firstRun') { firstNow('manual'); return {ok: true, started: true}; }
    if (m.cmd === 'runNow') {
      if (mgrLoop) return {ok: true, already: true};
      const rounds = Math.max(1, Math.min(200, Number(m.maxRounds) || 100));
      mgrLoop = managerRunUntilEmpty(rounds).finally(() => { mgrLoop = null; });
      return {ok: true, started: true};
    }
    return {ok: false, error: '知らない指示です：' + m.cmd};
  })().then(reply, e => reply({ok: false, error: String(e && e.message || e)}));
  return true;
});
