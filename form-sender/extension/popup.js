const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, res));

async function settings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({ source: 'sheet', mode: 'auto', profiles: [] }, settings || {});
}
async function saveSettings(patch) {
  const s = await settings();
  await chrome.storage.local.set({ settings: Object.assign(s, patch) });
}

function renderProfiles(s) {
  const list = FS_profiles(s);
  const sel = $('profileId');
  sel.innerHTML = list.map((p) => `<option>${String(p.id).replace(/</g, '&lt;')}</option>`).join('') || '<option value="">設定画面で送信者を登録してください</option>';
  if (s.profileId && list.some((p) => p.id === s.profileId)) sel.value = s.profileId;
  renderTemplates(s);
}

// 雛形は送信者ごと。選んだ雛形は送信者の設定に覚える
function renderTemplates(s) {
  const p = FS_profiles(s).find((x) => x.id === $('profileId').value) || {};
  const list = p.templates || [];
  $('tplPick').innerHTML = list.length ? list.map((t) => `<option>${String(t.name).replace(/</g, '&lt;')}</option>`).join('') : '<option value="">この送信者には雛形がありません（設定画面で登録）</option>';
  if (list.some((t) => t.name === p.templateName)) $('tplPick').value = p.templateName;
  $('compose').disabled = !list.length;
}

// ---------- CSV ----------

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}


async function importCsv(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('shift_jis').decode(buf); // Excel の CSV（Shift_JIS）にも対応
  const rows = parseCsv(text);
  const body = /会社名|company/i.test(rows[0] ? rows[0][0] : '') ? rows.slice(1) : rows;
  // 列：会社名, HP, 電話番号, 件名, 本文, 本文作成済み, ステータス, 送信日時, 理由（スプレッドシートと同じ並び）
  const csvRows = body.map((r, i) => ({
    row: i + 2, company: r[0] || '', url: (r[1] || '').trim(), phone: r[2] || '', subject: r[3] || '', body: r[4] || '',
    ready: r[5] || '', status: r[6] || '', sentAt: r[7] || '', reason: r[8] || '', genre: r[10] || '', target: (r[11] || '').trim()   // L列：問い合わせ先指定URL（任意）
  })).filter((r) => r.url);
  await chrome.storage.local.set({ csvRows });
  const ok = (v) => /^(true|1|○|◯|済|はい|yes|y)$/i.test(String(v).trim());
  $('status').textContent = `${csvRows.length}行を読み込みました（送信対象：${csvRows.filter((r) => !r.status && ok(r.ready)).length}行）`;
}

async function exportCsv() {
  const { csvRows } = await chrome.storage.local.get('csvRows');
  const head = ['会社名', 'HP', '電話番号', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由', '本文文字数', '③ジャンル指定', '問い合わせ先指定URL'];
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [head.map(q).join(',')].concat((csvRows || []).map((r) =>
    [r.company, r.url, r.phone, r.subject, r.body, r.ready, r.status, r.sentAt, r.reason, String(r.body || '').length || '', r.genre || '', r.target || ''].map(q).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `送信結果_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

// ---------- 画面 ----------

let view = 'log';
const CAUSE_NAMES = { E01: 'ページ読み込み失敗', E02: '問い合わせページ未検出', E03: 'フォーム未検出', E04: '用途不適合', E05: '入力項目の意味を特定できない',
  E06: '必須項目の未入力', E07: '入力値の不一致', E08: '確認画面の判定不明', E09: '受付結果の判定不明', E10: 'サイト側の送信拒否', E11: '認証未完了',
  E12: '営業禁止', E13: '重複送信の可能性', E14: '送信者情報の不一致' };
const SYSTEM_NAMES = { cf7: 'Contact Form 7', mwwp: 'MW WP Form', snowmonkey: 'Snow Monkey Forms', wpforms: 'WPForms', hubspot: 'HubSpot', gform: 'Googleフォーム',
  formrun: 'formrun', mailformpro: 'メールフォームプロ', tayori: 'Tayori', wix: 'Wix', studio: 'STUDIO', jimdo: 'Jimdo', peraichi: 'ペライチ', goope: 'グーペ',
  iframe: 'iframe埋め込み', js: 'JavaScriptフォーム', php: '独自PHP/CGI', generic: '汎用' };
const STATUSES = [['送信済み', 'ok'], ['送信可能', 'ok'], ['フォームなし', 'warn'], ['営業禁止', 'warn'], ['要手動', 'warn'], ['要確認', 'warn'], ['送信失敗', 'ng'], ['重複', ''], ['スキップ', '']];

async function refresh() {
  const { state } = await chrome.storage.local.get('state');
  const s = state || {};
  const run = s.run || { counts: {}, secs: [], total: 0 };
  const done = Object.values(run.counts).reduce((a, b) => a + b, 0);
  if (s.running) {
    const jobs = Object.values(s.jobs || {});
    const sending = jobs.find((j) => ['submitted', 'captcha', 'awaiting_confirm'].includes(j.stage));
    const waiting = jobs.filter((j) => j.stage === 'ready').length;
    const defer = (s.deferred || []).length;
    $('status').textContent = `実行中 ${done} / ${run.total || 0}件完了・準備中${jobs.length - waiting - (sending ? 1 : 0)}社・送信待ち${waiting}社${defer ? '・再送待ち' + defer + '社' : ''}${sending ? '：送信中 ' + (sending.row.company || sending.row.url) : ''}`;
  } else if (!$('status').dataset.locked) {
    $('status').textContent = done ? `待機中（前回 ${done}件処理）` : '待機中';
  }
  // 送信率：営業禁止（送ってはいけない会社）と重複を除いた中で送れた割合
  const sent = (run.counts['送信済み'] || 0) + (run.counts['送信可能'] || 0);
  const target = done - (run.counts['営業禁止'] || 0) - (run.counts['重複'] || 0);
  $('rate').textContent = done ? `${s.dryRun ? '送れる率（試験）' : '送信率'} ${target ? Math.round(sent / target * 100) : 0}%（${sent} / ${target}件、営業禁止・重複を除く）` : '';
  const avg = run.secs.length ? run.secs.reduce((a, b) => a + b, 0) / run.secs.length : 0;
  const remain = Math.max(0, (run.total || 0) - done);
  const elapsed = run.startedAt ? Math.round((Date.now() - run.startedAt) / 1000) : 0;
  $('speed').textContent = done ? `平均 ${avg.toFixed(1)}秒/社・1時間あたり約${avg ? Math.round(3600 / avg) : 0}社・経過 ${fmt(elapsed)}${s.running && remain ? `・残り約 ${fmt(Math.round(avg * remain))}` : ''}` : '';
  $('stats').innerHTML = done ? STATUSES.map(([k, c]) => `<div class="st ${c}"><b>${run.counts[k] || 0}</b>${k} ${Math.round((run.counts[k] || 0) / done * 100)}%</div>`).join('') : '';
  // 原因別（E01〜E14）と、フォームの仕組み別の送信率
  const causes = Object.entries(run.causes || {}).sort((a, b) => b[1] - a[1]);
  const systems = Object.entries(run.systems || {}).sort((a, b) => b[1].total - a[1].total);
  $('causeBox').style.display = causes.length || systems.length ? '' : 'none';
  $('causes').innerHTML = (causes.length ? '<b>原因別</b><br>' + causes.map(([k, n]) => `${k} ${CAUSE_NAMES[k] || ''}：${n}件`).join('<br>') : '') +
    (systems.length ? '<br><b>フォームの仕組み別（送れた / 入力まで進んだ件数）</b><br>' + systems.map(([k, v]) => `${SYSTEM_NAMES[k] || k}：${v.sent} / ${v.total}`).join('<br>') : '');
  if (view === 'log') $('log').textContent = (s.log || []).join('\n');
  else $('log').textContent = (s.results || []).slice(0, 30).map((r) => `■ ${r.company || r.url}：${r.status}${r.cause ? ' ' + r.cause + ' ' + (CAUSE_NAMES[r.cause] || '') : ''}${r.system ? ' [' + (SYSTEM_NAMES[r.system] || r.system) + ']' : ''}（${r.sec}秒）${r.note ? '\n  理由: ' + r.note : ''}${r.formUrl ? '\n  フォーム: ' + r.formUrl : ''}\n  ${(r.steps || []).join('\n  ')}`).join('\n\n') || 'まだ記録がありません';
}

function fmt(sec) {
  const m = Math.floor(sec / 60), s2 = sec % 60;
  return m ? `${m}分${s2}秒` : `${s2}秒`;
}

async function exportDebug() {
  const { state } = await chrome.storage.local.get('state');
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['日時', '会社名', 'HP', 'ステータス', '原因コード', '原因', 'フォームの仕組み', '理由', 'フォームURL', '所要秒', '詳細ログ'];
  const lines = [head.map(q).join(',')].concat(((state && state.results) || []).map((r) =>
    [r.at, r.company, r.url, r.status, r.cause || '', CAUSE_NAMES[r.cause] || '', SYSTEM_NAMES[r.system] || r.system || '', r.note, r.formUrl, r.sec, (r.steps || []).join('\n')].map(q).join(',')));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `詳細ログ_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

// シートのタブ一覧をスプレッドシートと同期する（開くたび・↻ボタン・30秒ごと）
async function checkConn() {
  const r = await send({ type: 'ping' });
  if (r && r.sheets && r.sheets.length) {
    const s = await settings();
    const cur = s.sheetName || r.sheet || '';
    const sel = $('sheetSel');
    const before = sel.value;
    sel.innerHTML = r.sheets.map((n) => `<option>${n.replace(/</g, '&lt;')}</option>`).join('');
    if (r.sheets.includes(cur)) sel.value = cur;
    else if (cur) {
      // 選んでいたタブが消えた・名前が変わったとき
      sel.insertAdjacentHTML('afterbegin', `<option value="${cur.replace(/"/g, '&quot;')}">⚠ ${cur.replace(/</g, '&lt;')}（見つかりません）</option>`);
      sel.value = cur;
    }
    const known = s.knownSheets || [];
    const added = r.sheets.filter((n) => known.length && !known.includes(n));
    if (added.length) $('sheetNote').textContent = `新しいシート：${added.join('、')}`;
    await saveSettings({ knownSheets: r.sheets });
    if (before && before !== sel.value) refresh();
  }
  $('conn').textContent = (r && r.ok ? '● ' : '✕ ') + ((r && r.message) || '応答がありません');
  $('conn').style.color = r && r.ok ? '#188038' : '#c5221f';
  $('conn').title = 'クリックで再確認';
}
$('conn').onclick = checkConn;

async function init() {
  const s = await settings();
  $('mode').value = s.mode;
  $('speedSel').value = s.speed || 'normal';
  const sheet = s.source === 'sheet';
  $('csvBox').style.display = sheet ? 'none' : '';
  $('sheetBox').style.display = sheet ? '' : 'none';
  $('modeCompose').style.display = sheet ? '' : 'none';
  $('modeDm').style.display = sheet ? '' : 'none';
  if (!sheet) showMode('send');
  renderProfiles(s);
  checkConn();
  refresh();
  setInterval(refresh, 1000);
  if (sheet) setInterval(() => { if (!document.hidden) checkConn(); }, 30000);
}

// 送るシートは送信者ごとに覚える（担当者別のタブ運用）
$('sheetSel').onchange = async () => {
  const s = await settings();
  const sheetByProfile = Object.assign({}, s.sheetByProfile, { [$('profileId').value || '']: $('sheetSel').value });
  await saveSettings({ sheetName: $('sheetSel').value, sheetByProfile });
  checkConn();
};
$('profileId').onchange = async () => {
  const s = await settings();
  const id = $('profileId').value;
  const sheet = (s.sheetByProfile || {})[id];
  await saveSettings(sheet ? { profileId: id, sheetName: sheet } : { profileId: id });
  renderTemplates(await settings());
  checkConn();
};
$('tplPick').onchange = async () => {
  const s = await settings();
  const profiles = FS_profiles(s);
  const p = profiles.find((x) => x.id === $('profileId').value);
  if (!p) return;
  p.templateName = $('tplPick').value;
  await saveSettings({ profiles, profileId: p.id });
};
$('sheetReload').onclick = () => { $('conn').textContent = '確認中…'; checkConn(); };
$('mode').onchange = () => saveSettings({ mode: $('mode').value });
$('speedSel').onchange = () => saveSettings({ speed: $('speedSel').value });
$('tabLog').onclick = () => { view = 'log'; $('tabLog').classList.add('on'); $('tabDebug').classList.remove('on'); refresh(); };
$('tabDebug').onclick = () => { view = 'debug'; $('tabDebug').classList.add('on'); $('tabLog').classList.remove('on'); refresh(); };
$('exportDebug').onclick = exportDebug;
$('clearLog').onclick = async () => { await send({ type: 'clearResults' }); const { state } = await chrome.storage.local.get('state'); if (state && !state.running) { state.run = null; await chrome.storage.local.set({ state }); } refresh(); };
$('csv').onchange = (e) => { if (e.target.files[0]) importCsv(e.target.files[0]); };
$('export').onclick = exportCsv;
$('start').onclick = async () => {
  $('status').textContent = '開始しています…';
  const r = await send({ type: 'start' });
  if (r && r.ok === false) $('status').textContent = r.error;
};
$('stop').onclick = () => send({ type: 'stop' });
$('dry').onclick = async () => {
  $('status').textContent = '試験を開始しています…';
  const r = await send({ type: 'start', dryRun: true });
  if (r && r.ok === false) $('status').textContent = r.error;
};
$('compose').onclick = async () => {
  $('composeStatus').textContent = '本文作成を開始しています…';
  const r = await send({ type: 'composeStart' });
  if (r && r.ok === false) $('composeStatus').textContent = r.error;
};
$('composeStop').onclick = () => send({ type: 'composeStop' });
let cview = 'log';
async function refreshCompose() {
  const { composing, composeLog, composeResults } = await chrome.storage.local.get(['composing', 'composeLog', 'composeResults']);
  const c = composing || {};
  if (c.running) $('composeStatus').textContent = `本文作成中 ${c.done + 1} / ${c.total || '?'}件目：${c.cur || ''}`;
  else $('composeStatus').textContent = c.done ? `待機中（前回 ${c.done}件：作成 ${c.ok}件・作成不可 ${c.ng}件）` : '待機中';
  const done = c.done || 0;
  $('cstats').innerHTML = done ? [['作成', c.ok || 0, 'ok'], ['作成不可', c.ng || 0, 'warn'], ['残り', Math.max(0, (c.total || 0) - done), '']]
    .map(([k, n, cl]) => `<div class="st ${cl}"><b>${n}</b>${k}${k === '残り' ? '' : ' ' + Math.round(n / done * 100) + '%'}</div>`).join('') : '';
  $('clog').textContent = cview === 'log' ? (composeLog || []).join('\n')
    : (composeResults || []).slice(0, 30).map((r) => `■ ${r.company}：${r.status}（${r.sec}秒）\n  ${r.note}\n  ${(r.steps || []).join('\n  ')}`).join('\n\n') || 'まだ記録がありません';
}
$('ctabLog').onclick = () => { cview = 'log'; $('ctabLog').classList.add('on'); $('ctabDebug').classList.remove('on'); refreshCompose(); };
$('ctabDebug').onclick = () => { cview = 'debug'; $('ctabDebug').classList.add('on'); $('ctabLog').classList.remove('on'); refreshCompose(); };
$('cclear').onclick = async () => { await chrome.storage.local.set({ composeLog: [], composeResults: [] }); refreshCompose(); };
async function showMode(m) {
  $('panelCompose').style.display = m === 'compose' ? '' : 'none';
  $('panelSend').style.display = m === 'send' ? '' : 'none';
  $('panelDm').style.display = m === 'dm' ? '' : 'none';
  $('modeCompose').classList.toggle('on', m === 'compose');
  $('modeSend').classList.toggle('on', m === 'send');
  $('modeDm').classList.toggle('on', m === 'dm');
  await chrome.storage.local.set({ popupMode: m });
}
$('modeCompose').onclick = () => showMode('compose');
$('modeSend').onclick = () => showMode('send');
$('modeDm').onclick = () => showMode('dm');

// ---------- ③ Instagram DM ----------
let dview = 'log';
const DM_STATUSES = [['送信済み', 'ok'], ['DM不可', 'warn'], ['要確認', 'warn'], ['要手動', 'warn'], ['重複', ''], ['スキップ', ''], ['送信失敗', 'ng']];
async function refreshDm() {
  const { dm, dmDaily, settings: raw } = await chrome.storage.local.get(['dm', 'dmDaily', 'settings']);
  const st = Object.assign({}, FS_IG.DEFAULTS, raw || {});
  const d = dm || {};
  const limit = Math.min(FS_IG.DAILY_MAX, Math.max(1, Number(st.dmDailyLimit) || FS_IG.DEFAULTS.dmDailyLimit));
  const todayCount = dmDaily && dmDaily.date === FS_IG.today() ? dmDaily.count : 0;
  $('dmInfo').innerHTML = st.dmEnabled
    ? `状態：<b style="color:#188038">オン</b>・${st.dmMode === 'auto' ? '<b>自動送信</b>（送信ボタンまで押す）' : '<b>入力のみ</b>（送信ボタンは自分で押す）'}・今日 ${todayCount} / ${limit}件・間隔 ${st.dmMinSec}〜${st.dmMaxSec}秒`
    : '状態：<b>オフ</b>（設定画面の「Instagram DM」でオンにすると使えます）';
  $('dmStart').disabled = !st.dmEnabled || st.source !== 'sheet';
  if (d.running) {
    const wait = d.nextAt && d.nextAt > Date.now() ? Math.ceil((d.nextAt - Date.now()) / 1000) : 0;
    $('dmStatus').textContent = d.job ? `実行中：${d.job.row.company || d.job.row.handle || ''}${d.job.stage === 'await_user' ? '（送信ボタンを押して「送った → 次へ」を押してください）' : ''}` : wait ? `実行中：次の DM まで ${wait}秒` : '実行中';
  } else $('dmStatus').textContent = '待機中';
  const counts = (d.run && d.run.counts) || {};
  const done = Object.values(counts).reduce((a, b) => a + b, 0);
  $('dmStats').innerHTML = done ? DM_STATUSES.map(([k, c]) => `<div class="st ${c}"><b>${counts[k] || 0}</b>${k}</div>`).join('') : '';
  $('dlog').textContent = dview === 'log' ? (d.log || []).join('\n')
    : (d.results || []).slice(0, 50).map((r) => `■ ${r.company || ''} ${r.handle ? '@' + r.handle : r.url}：${r.status}（${r.at}）${r.note ? '\n  ' + r.note : ''}`).join('\n\n') || 'まだ記録がありません';
}
$('dmStart').onclick = async () => {
  $('dmStatus').textContent = 'DM を開始しています…';
  const r = await send({ type: 'dmStart' });
  if (r && r.ok === false) $('dmStatus').textContent = r.error;
};
$('dmStop').onclick = () => send({ type: 'dmStop' });
$('dtabLog').onclick = () => { dview = 'log'; $('dtabLog').classList.add('on'); $('dtabDebug').classList.remove('on'); refreshDm(); };
$('dtabDebug').onclick = () => { dview = 'debug'; $('dtabDebug').classList.add('on'); $('dtabLog').classList.remove('on'); refreshDm(); };
$('dclear').onclick = async () => { await send({ type: 'dmClear' }); refreshDm(); };
setInterval(refreshDm, 1000); refreshDm();
chrome.storage.local.get('popupMode').then(({ popupMode }) => showMode(popupMode || 'compose'));
setInterval(refreshCompose, 1000); refreshCompose();
$('openOptions').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
init();
