// 操作画面：シートから対象を読み、Gmailタブに1通ずつ送らせ、結果をシートに記録する
const $ = (id) => document.getElementById(id);
const FIELDS = ['url', 'token', 'staff', 'sheet', 'kind', 'dailyCap', 'minSec', 'maxSec', 'startHour', 'endHour', 'testTo', 'schedStart', 'schedStep', 'perHour', 'paceMode'];
const CHECKS = ['requireApproval', 'debug', 'schedMode', 'draftOnly'];
// 接続先（URL・合言葉）は defaults.js に組み込み済み。どのPCでも拡張機能を入れるだけで使える
const DEFAULTS = { url: (self.BULK_DEFAULTS || {}).url || '', token: (self.BULK_DEFAULTS || {}).token || '',
  staff: '', sheet: '', requireApproval: false, debug: false, kind: 'first', dailyCap: 2000, minSec: 3, maxSec: 50, paceMode: 'std', perHour: 200, startHour: 9, endHour: 18, schedMode: false, draftOnly: false, schedStart: '', schedStep: 2 };

let running = false;
let stopRequested = false;
let sender = '';     // 選んだ担当の送信者メールアドレス（なければ雛形_投入の送信者）
let sheetName = '';
let cfg = { sheets: [], staff: [] };
let pcId = '';

/* ---------- 共通 ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function sleepStoppable(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (stopRequested) return false;
    await sleep(Math.min(1000, end - Date.now()));
  }
  return true;
}
const pad = (n) => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

async function log(msg) {
  const line = `[${now()}] ${msg}`;
  const el = $('log');
  el.textContent += line + '\n';
  el.scrollTop = el.scrollHeight;
  const { logLines = [] } = await chrome.storage.local.get('logLines');
  logLines.push(line);
  await chrome.storage.local.set({ logLines: logLines.slice(-2000) });
}
function setStatus(s) { $('status').textContent = s; }
const dbg = async (msg) => { if ($('debug').checked) await log('  [詳細] ' + msg); };
const secs = (ms) => (ms / 1000).toFixed(1) + '秒';
function fmtDur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return Math.round(ms / 1000) + '秒';
  return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`;
}

const PACE_STD = { perHour: 200, minSec: 3, maxSec: 50 };
// 標準のときは件数・間隔を固定表示（触れない）、カスタムのときだけ自由に変えられる
function applyPaceMode() {
  const custom = $('paceMode').value === 'custom';
  ['perHour', 'minSec', 'maxSec'].forEach((f) => { $(f).disabled = !custom; if (!custom) $(f).value = PACE_STD[f]; });
}
function settings() {
  const s = {};
  FIELDS.forEach((f) => { s[f] = $(f).value.trim(); });
  ['dailyCap', 'minSec', 'maxSec', 'startHour', 'endHour', 'schedStep', 'perHour'].forEach((f) => { s[f] = Number(s[f]); });
  CHECKS.forEach((f) => { s[f] = $(f).checked; });
  if (s.paceMode !== 'custom') { s.perHour = PACE_STD.perHour; s.minSec = PACE_STD.minSec; s.maxSec = PACE_STD.maxSec; } // 標準は固定値
  return s;
}
async function saveSettings() { await chrome.storage.local.set({ settings: settings() }); }

/* ---------- 送信記録 ----------
   二重送信の防止と1日の件数はシート側（Apps Script）で管理する。どのPCから送っても同じ記録を見る。
   このPCに残すのは「送信できたがシート記入に失敗した行」の記入し直し用だけ。 */

async function getStore() {
  const st = await chrome.storage.local.get(['pendingMarks']);
  return { pendingMarks: st.pendingMarks || [] };
}
let today = 0;
async function todayCount() { return today; }
function setToday(n) { if (typeof n === 'number') { today = n; $('todayCount').textContent = n; } }
async function refreshCount() { $('todayCount').textContent = today; }

/* ---------- シート連携 ---------- */

// まずログイン情報なしで呼ぶ（公開設定「全員」のとき確実）。JSONが返らなければログイン情報つきでもう一度
async function fetchText(url, opt) {
  let text = '';
  try { text = await (await fetch(url, { ...opt, credentials: 'omit', redirect: 'follow' })).text(); } catch (e) { text = ''; }
  if (/^\s*\{/.test(text)) return text;
  return await (await fetch(url, { ...opt, credentials: 'include', redirect: 'follow' })).text();
}

async function api(action, params = {}) {
  const s = settings();
  if (!s.url || !s.token) throw new Error('シート連携URLと合言葉を入れてください');
  const q = new URLSearchParams({ action, token: s.token, sheet: s.sheet || '', ...params });
  const text = await fetchText(`${s.url}?${q}`, {});
  let json;
  try { json = JSON.parse(text); } catch (e) {
    throw new Error('シート連携の応答が読めません（ウェブアプリのアクセス権・URLを確認してください）');
  }
  if (!json.ok) throw new Error(json.error || 'シート連携でエラー');
  return json;
}

// 長い本文を送るときは POST で
async function apiPost(action, payload) {
  const s = settings();
  if (!s.url || !s.token) throw new Error('シート連携URLと合言葉を入れてください');
  const text = await fetchText(s.url, { method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, token: s.token, sheet: s.sheet || '', ...payload }) });
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error('シート連携の応答が読めません（ウェブアプリを新しいバージョンでデプロイし直したか確認してください）'); }
  if (!json.ok) throw new Error(json.error || 'シート連携でエラー');
  return json;
}
// 統合ブックのタブは、統合ブックが「承認」を入れた行（OFZA に記載できた会社）だけを送る。設定のチェックに関係なく必ず承認を見る
const HUB_TAB = '統合ブック';
const approvalParam = () => ({ requireApproval: settings().requireApproval || settings().sheet === HUB_TAB ? '1' : '' });

// 担当・対象シートの一覧を読み込んで選択肢にする
async function loadConfig() {
  cfg = await api('config');
  const s = settings();
  const fill = (sel, opts, cur, first) => {
    sel.innerHTML = '';
    if (first) { const o = document.createElement('option'); o.value = ''; o.textContent = first; sel.appendChild(o); }
    opts.forEach((v) => { const o = document.createElement('option'); o.value = v.value; o.textContent = v.label; sel.appendChild(o); });
    if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
  };
  fill($('staff'), cfg.staff.map((x) => ({ value: x.name, label: `${x.name}（${x.email || 'メール未入力'}）` })), s.staff, cfg.staff.length ? '' : '（担当シートに未登録）');
  if (!$('staff').value && cfg.staff.length) $('staff').value = cfg.staff[0].name;
  fill($('sheet'), cfg.sheets.map((n) => ({ value: n, label: n })), s.sheet || '', `雛形_投入の設定どおり（${cfg.defaultSheet}）`);
  setToday(cfg.today);
  await saveSettings();
}

function currentStaff() { return cfg.staff.find((x) => x.name === $('staff').value) || null; }

async function ping() {
  if (!cfg.sheets.length) await loadConfig();
  const r = await api('ping');
  const st = currentStaff();
  sender = ((st && st.email) || r.sender || '').toLowerCase();
  sheetName = r.sheet;
  setToday(r.today);
  $('pingInfo').textContent = `OK：対象シート「${r.sheet}」／担当 ${st ? st.name : '未選択'}／送信者 ${sender || '（未入力）'}`;
  return r;
}

// 担当を選んだら、その担当の対象シートに切り替える
function onStaffChange() {
  const st = currentStaff();
  if (st && st.sheet && [...$('sheet').options].some((o) => o.value === st.sheet)) $('sheet').value = st.sheet;
  saveSettings();
}

async function markWithRetry(kind, item) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await api('mark', { row: item.row, kind, to: item.to.join(','), sheet: item.sheet || settings().sheet || '', ...(item.at ? { at: item.at } : {}), ...(item.draft ? { draft: '1' } : {}) });
      setToday(r.today);
      return r;
    } catch (e) {
      if (i === 2) throw e;
      await sleep(3000);
    }
  }
}

async function retryPendingMarks() {
  const st = await getStore();
  if (!st.pendingMarks.length) return;
  await log(`前回シートに記入できなかった ${st.pendingMarks.length} 件を記入し直します`);
  const rest = [];
  for (const p of st.pendingMarks) {
    try {
      const r = await markWithRetry(p.kind, p.item);
      await log(`  行${p.item.row} ${p.item.name}：記入しました ${JSON.stringify(r.readback || {})}`);
    } catch (e) {
      rest.push(p);
      await log(`  行${p.item.row} ${p.item.name}：まだ記入できません（${e.message}）`);
    }
  }
  await chrome.storage.local.set({ pendingMarks: rest });
}

/* ---------- Gmailタブ ---------- */

async function pingTab(tabId) {
  try { return await chrome.tabs.sendMessage(tabId, { type: 'ping' }); } catch (e) { return null; }
}

async function ensureContent(tabId) {
  let r = await pingTab(tabId);
  if (!r) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    await sleep(500);
    r = await pingTab(tabId);
  }
  return r;
}

// Gmail が送信できる状態になるまで待つ（読み込み中・休止中のタブにも対応。20秒たっても駄目なら1回だけ再読み込み）
async function waitGmailReady(tabId, maxMs = 60000) {
  const t0 = Date.now();
  let r = null, reloaded = false;
  while (Date.now() - t0 < maxMs) {
    r = await ensureContent(tabId).catch(() => null);
    if (r && r.ready) return r;
    if (!reloaded && Date.now() - t0 > 20000) {
      await log('Gmailの準備ができないため、Gmailのタブを再読み込みします' + (r && r.reason ? '（' + r.reason + '）' : ''));
      await chrome.tabs.reload(tabId).catch(() => {});
      reloaded = true;
    }
    await sleep(1000);
  }
  return r;
}

function notReadyMessage(r) {
  const why = r && r.reason ? r.reason : '拡張機能がGmailのタブに入れません';
  return 'Gmailの画面が準備できていません：' + why + '。Gmailのタブを開いて受信トレイが表示された状態にしてから、もう一度押してください';
}

async function getGmailTab() {
  const tabs = (await chrome.tabs.query({ url: 'https://mail.google.com/mail/*' }))
    .sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  let fallback = null;
  for (const t of tabs) {
    const r = await ensureContent(t.id).catch(() => null);
    if (!r) continue;
    if (sender && r.account && r.account !== sender) continue;
    if (r.ready) return t;
    if (!fallback) fallback = t;
  }
  if (fallback) return fallback;
  // 見つからなければ開く
  await log('Gmailのタブを開きます');
  const win = (await chrome.windows.getAll({ windowTypes: ['normal'] }))[0];
  const t = await chrome.tabs.create({ url: sender ? 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(sender) : 'https://mail.google.com/mail/u/0/#inbox', windowId: win ? win.id : undefined, active: true });
  const r = await waitGmailReady(t.id, 60000);
  if (!r || !r.ready) throw new Error(notReadyMessage(r) + '（ログインを確認してください）');
  if (sender && r.account && r.account !== sender) {
    throw new Error(`開いたGmailのアカウント（${r.account}）が送信者（${sender}）と違います。送信者のアカウントでGmailを開いてから再実行してください`);
  }
  return t;
}

async function sendViaGmail(tab, mail) {
  await chrome.tabs.update(tab.id, { active: true });
  // Chromeが最小化されていると処理が極端に遅くなるため、元に戻す
  const w = await chrome.windows.get(tab.windowId).catch(() => null);
  if (w && w.state === 'minimized') await chrome.windows.update(tab.windowId, { state: 'normal' });
  const r = await waitGmailReady(tab.id, 60000);
  if (!r || !r.ready) throw new Error(notReadyMessage(r));
  if (sender && r.account && r.account !== sender) {
    throw new Error(`Gmailのアカウント（${r.account}）が送信者（${sender}）と違います`);
  }
  return await chrome.tabs.sendMessage(tab.id, { type: 'send', ...mail });
}

/* ---------- 実行 ---------- */

function inHours(s) {
  const h = new Date().getHours();
  return h >= s.startHour && h < s.endHour;
}

/* ---------- 送付ペース ----------
   1時間あたりの目標件数（例：200通＝平均18秒に1通）に着地するよう、次の送信までの待ち時間を決める。
   待ち時間は「短い（最短〜最短+9秒）」か「長い（25秒〜最長）」をばらばらに選び、
   遅れていれば短い方を多く、進んでいれば長い方を多く選ぶ。一定のリズムにならないようにするため。 */
function nextWaitMs(s, runStart, doneCount) {
  const lo = Math.max(1, s.minSec), hi = Math.max(lo + 1, s.maxSec);
  const cycle = 3600 / Math.max(1, s.perHour);               // 1通あたりの目標秒数（送信操作の時間を含む）
  const ahead = (runStart + doneCount * cycle * 1000 - Date.now()) / 1000; // 目標まで余っている秒数
  const shortLo = lo, shortHi = Math.min(hi, lo + 9);
  const longLo = Math.min(hi, Math.max(shortHi, 25)), longHi = hi;
  const mShort = (shortLo + shortHi) / 2, mLong = (longLo + longHi) / 2;
  let p = mLong > mShort ? (ahead - mShort) / (mLong - mShort) : 0; // 長い待ちを選ぶ確率
  p = Math.min(1, Math.max(0, p));
  const w = Math.random() < p ? longLo + Math.random() * (longHi - longLo) : shortLo + Math.random() * (shortHi - shortLo);
  return Math.round(w * 1000);
}

/* ---------- 送付予約 ---------- */
const SCHED_MAX = 100; // Gmailで同時に予約できる上限
const fmtAt = (t) => { const d = new Date(t); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
// 予約時刻を送信する時間帯の中に収める（外なら翌日以降の開始時刻へ）
function fitHours(t, s) {
  const d = new Date(t); d.setSeconds(0, 0);
  for (let k = 0; k < 8; k++) {
    if (d.getHours() < s.startHour) { d.setHours(s.startHour, 0, 0, 0); continue; }
    if (d.getHours() >= s.endHour) { d.setDate(d.getDate() + 1); d.setHours(s.startHour, 0, 0, 0); continue; }
    break;
  }
  return d.getTime();
}

let showPace = null;
let urgentReq = false; // 実行中に「急ぎだけ送る」が押された
async function loadQueue(opt = {}) {
  const s = settings();
  await ping();
  const r = await api('queue', { kind: s.kind, ...approvalParam(), ...(opt.urgentOnly ? { urgentOnly: '1' } : {}) });
  setToday(r.today);
  // 急ぎ（R列）の行を先に送る
  const items = r.items.map((it) => ({ ...it, sheet: r.sheet })).sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
  if (opt.urgentOnly) return items;
  $('queueInfo').textContent = `「${r.sheet}」の送信対象 ${items.length} 件` + (r.drafted ? `／Gmailの下書き作成済み ${r.drafted} 件（対象外。送付対象に戻すときは「下書きの記録を消す」）` : '') + (r.stuck && r.stuck.length ? `／送信中のまま止まっている行 ${r.stuck.length} 件（自動では送り直しません。Gmailの送信済みを確認してください：${r.stuck.map((x) => '行' + x.row).join('、')}）` : '');
  if (r.stuck && r.stuck.length) await log(`要確認：送信中のまま止まっている行 ${r.stuck.map((x) => `行${x.row}（${x.by} ${x.at}）`).join('、')}。送れていなければ、少し待ってから管理者がスクリプトの予約を外してください`);
  return items;
}

async function start(opt = {}) {
  if (opt && opt.type) opt = {}; // ボタンのクリックイベントで呼ばれたとき
  if (running || composing) return;
  const s = settings();
  if (s.minSec > s.maxSec) { alertLog('送信間隔の最短が最長より大きくなっています'); return; }
  await saveSettings();
  running = true; stopRequested = false;
  $('btnStart').disabled = true; $('btnStop').disabled = false;
  let sent = 0, failed = 0, consecutiveFail = 0;
  const runStart = Date.now();
  let opTotal = 0, opCount = 0, cycleTotal = 0, cycleCount = 0;
  try {
    await retryPendingMarks();
    const items = await loadQueue({ urgentOnly: !!opt.urgentOnly });
    if (opt.urgentOnly) await log(`急ぎ（R列）の行だけ実行します：${items.length} 件`);
    else if (items.some((x) => x.urgent)) await log(`急ぎ（R列）の行 ${items.filter((x) => x.urgent).length} 件を先に送ります`);
    let nextAt = 0;
    if (s.draftOnly) {
      await log(`下書き作成開始：${s.kind === 'followup' ? '追撃' : '初回'} 対象 ${items.length} 件（送信はしません。Gmailの「下書き」に保存します）`);
    } else if (s.schedMode) {
      const base = Date.parse(s.schedStart);
      if (!s.schedStart || isNaN(base)) { await log('予約の開始日時を入れてください'); return; }
      if (base < Date.now() + 3 * 60000) { await log('予約の開始日時は、今から3分以上先にしてください'); return; }
      if (!(s.schedStep >= 1)) { await log('1通ごとにずらす間隔（分）を1以上にしてください'); return; }
      nextAt = fitHours(base, s);
      await log(`予約開始：${s.kind === 'followup' ? '追撃' : '初回'} 対象 ${items.length} 件（今回の予約は最大 ${SCHED_MAX} 通）／1通目 ${fmtAt(nextAt)}・${s.schedStep}分ずつ・${s.startHour}時〜${s.endHour}時`);
    } else {
      await log(`送信開始：${s.kind === 'followup' ? '追撃' : '初回'} 対象 ${items.length} 件／本日の上限 ${s.dailyCap} 件／目標 1時間 ${s.perHour} 通（間隔 ${s.minSec}〜${s.maxSec} 秒でばらつかせる）`);
    }
    const tab = await getGmailTab();

    for (let i = 0; i < items.length; i++) {
      if (stopRequested) break;
      if (urgentReq) {
        // 実行中に急ぎが押された：急ぎの行を次に差し込む（同じ行は二重にしない）
        urgentReq = false;
        try {
          const u = await loadQueue({ urgentOnly: true });
          const add = u.filter((x) => !items.slice(0, i).some((y) => y.row === x.row));
          for (const x of add) { const j = items.findIndex((y, k) => k >= i && y.row === x.row); if (j >= 0) items.splice(j, 1); }
          items.splice(i, 0, ...add);
          await log(`急ぎの行 ${add.length} 件を次に送ります${add.length ? '（' + add.map((x) => '行' + x.row).join('、') + '）' : ''}`);
        } catch (e) { await log('急ぎの読み込みエラー：' + e.message); }
      }
      const item = items[i];

      if (!s.draftOnly && (await todayCount()) >= s.dailyCap) { await log(`本日の上限 ${s.dailyCap} 件に達したので止めます`); break; }
      if (!s.draftOnly && s.schedMode && sent >= SCHED_MAX) { await log(`予約できる上限 ${SCHED_MAX} 通に達したので止めます（予約分が送られた後に、続きを実行してください）`); break; }
      while (!s.schedMode && !s.draftOnly && !inHours(s)) {
        setStatus(`時間帯外のため待機中（${s.startHour}時〜${s.endHour}時に送信）`);
        if (!(await sleepStoppable(60000))) break;
      }
      if (stopRequested) break;

      // 送る直前に行を予約する（どのPCからでも同じ行を二重に送らない／承認の取り消し・行のずれも確認）
      const stf = currentStaff();
      const chk = await api('claim', { row: item.row, kind: s.kind, to: item.to.join(','), by: `${stf ? stf.name : '担当未選択'}@${pcId}`, ...approvalParam() });
      if (!chk.claimed) { await log(`行${item.row} ${item.name}：飛ばしました（${chk.reason}）`); continue; }
      if (chk.item.subject !== item.subject || chk.item.body !== item.body) {
        item.subject = chk.item.subject; item.body = chk.item.body; // 読み込み後に直された最新の文面で送る
      }

      const cycleStart = Date.now();
      setStatus(`送信中 ${i + 1}/${items.length}：行${item.row} ${item.name}`);
      let res;
      const opStart = Date.now();
      if (s.schedMode && !s.draftOnly && nextAt < Date.now() + 2 * 60000) nextAt = fitHours(Date.now() + 2 * 60000, s); // 予約時刻が近づきすぎたら後ろへ
      const at = s.schedMode && !s.draftOnly ? nextAt : 0;
      try { res = await sendViaGmail(tab, { to: item.to, subject: item.subject, body: item.body, scheduleAt: at || undefined, draftOnly: s.draftOnly || undefined }); }
      catch (e) { res = { ok: false, error: e.message }; }
      const opMs = Date.now() - opStart;
      opTotal += opMs; opCount++;
      if (res && res.steps) await dbg(`行${item.row} Gmail操作の内訳：${res.steps.join(' → ')}`);

      if (res && res.ok) {
        sent++; consecutiveFail = 0;
        try {
          if (at) { item.at = at; nextAt = fitHours(at + s.schedStep * 60000, s); }
          if (s.draftOnly) item.draft = true;
          const m = await markWithRetry(s.kind, item);
          await log(`行${item.row} ${item.name} → ${item.to.join(', ')}：${s.draftOnly ? '下書き保存OK' : at ? fmtAt(at) + ' に予約OK' : '送信OK'}（送信操作 ${secs(opMs)}／記入まで ${secs(Date.now() - cycleStart)}）、シート記入 ${JSON.stringify(m.readback || (m.already ? '記入済み' : ''))}${res.note ? '（' + res.note + '）' : ''}`);
          if (!m.ok) throw new Error('読み戻しで不一致');
          // 統合ブックに「Gmail の下書きに入れた」と伝えるため控えておく（管理ツールが取りに来る）
          if (s.draftOnly && s.kind !== 'followup') {
            const { hubDrafts } = await chrome.storage.local.get('hubDrafts');
            const list = (hubDrafts || []).concat([{ sheet: item.sheet || s.sheet || '', row: item.row, at: Date.now() }]).slice(-5000);
            await chrome.storage.local.set({ hubDrafts: list });
          }
        } catch (e) {
          const st = await getStore();
          st.pendingMarks.push({ kind: s.kind, item });
          await chrome.storage.local.set({ pendingMarks: st.pendingMarks });
          await log(`行${item.row} ${item.name}：送信はできたがシート記入に失敗（${e.message}）。次回開始時に記入し直します（予約は残すので、他のPCからも送られません）`);
        }
      } else {
        failed++; consecutiveFail++;
        // 送信ボタンを押す前の失敗なら予約を外す（押した後は外さない＝二重送信を防ぐため自動で送り直さない）
        if (!res || !res.clicked) { try { await api('release', { row: item.row, kind: s.kind }); } catch (e) { /* 予約は30分後に要確認として表示される */ } }
        else await log(`行${item.row}：送信ボタンは押したため、予約を残しました（Gmailの送信済みを確認してください）`);
        await log(`行${item.row} ${item.name} → ${item.to.join(', ')}：送信できませんでした（${res && res.error}）（${secs(opMs)}）`);
        if (res && res.fatal) { await log('Gmail側の問題のため止めます。Gmailの画面を確認してください'); break; }
        if (consecutiveFail >= 3) { await log('3件続けて失敗したため止めます'); break; }
      }

      if (i < items.length - 1) {
        const wait = (s.schedMode || s.draftOnly) ? 1000 + Math.round(Math.random() * 2000) : nextWaitMs(s, runStart, sent + failed);
        // 1件あたり＝送信操作＋記入＋平均の待ち時間 で残りの目安を出す
        const perItem = (cycleTotal + (Date.now() - cycleStart)) / (cycleCount + 1) + ((s.schedMode || s.draftOnly) ? 2000 : Math.max(0, 3600000 / Math.max(1, s.perHour) - (cycleTotal + (Date.now() - cycleStart)) / (cycleCount + 1)));
        const remain = Math.min(items.length - i - 1, Math.max(0, s.dailyCap - (await todayCount())));
        setStatus(`次の送信まで ${Math.round(wait / 1000)} 秒待機（送信 ${sent}／失敗 ${failed}｜1件あたり約${secs(perItem)}・残り${remain}件で約${fmtDur(perItem * remain)}）`);
        cycleTotal += Date.now() - cycleStart; cycleCount++;
        if (!(await sleepStoppable(wait))) break;
      }
    }
  } catch (e) {
    await log('エラーで止まりました：' + e.message);
  } finally {
    const total = Date.now() - runStart;
    const done = sent + failed;
    await log(`終了：${s.draftOnly ? '下書き' : s.schedMode ? '予約' : '送信'} ${sent} 件／失敗 ${failed} 件${stopRequested ? '（停止ボタンで終了）' : ''}｜合計 ${fmtDur(total)}` +
      (done && !s.draftOnly && !s.schedMode ? `・1時間あたり約 ${Math.round(done / (total / 3600000))} 通ペース` : '') +
      (done ? `・1件あたり ${secs(total / done)}（うちGmail操作 平均 ${secs(opTotal / Math.max(1, opCount))}、残りは待ち時間）` : ''));
    setStatus(`終了（送信 ${sent}／失敗 ${failed}）`);
    running = false;
    $('btnStart').disabled = false; $('btnStop').disabled = true;
  }
}

async function testSend() {
  const s = settings();
  if (!s.testTo) { await log('テスト送信先を入れてください'); return; }
  await saveSettings();
  try {
    const items = await loadQueue();
    if (!items.length) { await log('テストに使える対象行がありません'); return; }
    const it = items[0];
    const tab = await getGmailTab();
    await log(`テスト送信：行${it.row} ${it.name} の内容を ${s.testTo} へ送ります（シートには記入しません）`);
    const t0 = Date.now();
    const res = await sendViaGmail(tab, { to: [s.testTo], subject: it.subject, body: it.body });
    if (res.steps) await log(`  Gmail操作の内訳：${res.steps.join(' → ')}`);
    await log(res.ok ? `テスト送信OK（${secs(Date.now() - t0)}）。受信した本文をシートのH列と見比べてください${res.note ? '（' + res.note + '）' : ''}` : `テスト送信失敗：${res.error}`);
  } catch (e) { await log('テスト送信エラー：' + e.message); }
}

async function alertLog(m) { await log(m); }

// 本文作成 → 送付 を続けて行う
async function composeThenSend() {
  if (running || composing) return;
  await log('本文作成と送付を続けて実行します');
  await composeRun();
  if (composeStopReq) { await log('本文作成を停止したので、送付は始めません'); return; }
  await start();
}

/* ---------- 本文作成（HPを開いて読み、雛形に①②③を差し込む） ---------- */

let composing = false;
let composeStopReq = false;
let readTabId = null;
const PAGE_WAIT_MS = 2500;
const normalizeUrl = (u) => { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : 'https://' + u; };

async function readTab() {
  try { if (readTabId) { await chrome.tabs.get(readTabId); return readTabId; } } catch (e) { readTabId = null; }
  const win = (await chrome.windows.getAll({ windowTypes: ['normal'] }))[0];
  readTabId = (await chrome.tabs.create({ url: 'about:blank', active: true, windowId: win ? win.id : undefined })).id;
  return readTabId;
}

// タブでページを開き、表示された内容（JavaScriptで描くページも）を読む
async function readPage(url) {
  const tabId = await readTab();
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    const timer = setTimeout(finish, 20000);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.update(tabId, { url }).catch(finish);
  });
  await sleep(PAGE_WAIT_MS);
  let res;
  try { [res] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ html: document.documentElement.outerHTML, url: location.href }) }); }
  catch (e) { throw new Error('ページを表示できない'); }
  if (!res || !res.result || !/^https?:/.test(res.result.url)) throw new Error('ページを表示できない');
  return res.result;
}

// 「雛形_投入」の①②③を、本文作成の部品が使うしるしに置き換える（それ以外の文字は変えない）
function convertTemplate(t) {
  if (!t.subject || !t.body) return { error: '「雛形_投入」の件名の雛形・本文の雛形が空です' };
  if (String(t.rule4 || '').trim()) return { error: '「雛形_投入」で差し替え④が使われています。④はツールでは作れないため、本文作成はAIで行ってください' };
  const conv = (x) => x.replace(/①/g, '{会社名}').replace(/②/g, '{宛名}').replace(/③/g, '{ジャンル}');
  const subject = conv(t.subject), body = conv(t.body);
  const all = subject + body;
  if (!all.includes('{会社名}') || !all.includes('{ジャンル}')) return { error: '雛形に ①（会社名）と ③（ジャンル）が見つかりません' };
  if (/[④⑤⑥⑦⑧⑨]/.test(all)) return { error: '雛形に④以降の番号があります。ツールでは作れないため、本文作成はAIで行ってください' };
  return { subject, body, name: '雛形_投入' };
}

// HPに載っているメールアドレス。1つに決まるときだけ返す
function pickMail(htmls, siteUrl) {
  let host = '';
  try { host = new URL(siteUrl).hostname.replace(/^www\./, ''); } catch (e) { /* なし */ }
  const found = new Set();
  for (const h of htmls) {
    const txt = String(h || '').replace(/%40/g, '@');
    (txt.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g) || []).forEach((a) => {
      a = a.replace(/^mailto:/i, '').replace(/\.+$/, '').toLowerCase();
      if (/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(a)) return;
      if (/example\.|sentry|wixpress|wix\.com|godaddy|domain\.com|xxx|your-?mail|sample/.test(a)) return;
      found.add(a);
    });
  }
  const list = [...found];
  const same = host ? list.filter((a) => { const d = a.split('@')[1]; return d === host || d.endsWith('.' + host) || host.endsWith('.' + d); }) : [];
  if (same.length === 1) return { mail: same[0], candidates: list };
  if (same.length === 0 && list.length === 1) return { mail: list[0], candidates: list };
  return { mail: '', candidates: list };
}

async function composeOne(row, tpl) {
  const steps = [];
  const pages = [], texts = [], htmls = [];
  let home;
  let top = normalizeUrl(row.url);
  try { const u = new URL(top); top = u.origin + '/'; } catch (e) { /* そのまま */ }
  try { home = await readPage(top); }
  catch (e) {
    try { home = await readPage(normalizeUrl(row.url)); }
    catch (e2) { return { ok: false, reason: 'HPを開けない（' + e2.message + '）', steps }; }
  }
  const p0 = FSCompose.extract(home.html);
  pages.push(p0); texts.push(p0.body); htmls.push(home.html);
  if (p0.body.replace(/\s/g, '').length < 300 && normalizeUrl(row.url) !== top) {
    try { const h = await readPage(normalizeUrl(row.url)); const pi = FSCompose.extract(h.html); pages.push(pi); texts.push(pi.body); htmls.push(h.html); } catch (e) { /* 続ける */ }
  }
  const prof = FSCompose.profileLinks(p0, home.url, 3);
  const serv = FSCompose.serviceLinks(p0, home.url, 2).filter((u) => !prof.includes(u));
  steps.push(`トップ読込 ${home.url}`);
  steps.push('読むページ: ' + (prof.concat(serv).join(' ') || 'トップのみ'));
  for (const u of prof.concat(serv)) {
    if (composeStopReq) return { ok: false, reason: '停止しました', steps };
    try { const h = await readPage(u); const pi = FSCompose.extract(h.html); pages.push(pi); texts.push(pi.body); htmls.push(h.html); }
    catch (e) { steps.push('取得失敗: ' + u); }
  }
  // ③ F列に指定があれば優先
  let genre = row.genre, genreFrom = 'F列の指定';
  if (!genre) {
    const g = FSCompose.pickGenre(pages, row.company);
    steps.push('③候補: ' + (g.candidates || []).map((c) => c.label + '(' + Math.round(c.total) + ')').join(' / '));
    if (!g.genre) return { ok: false, reason: '③ジャンルが決まらない（' + g.reason + '）', steps };
    genre = g.genre; genreFrom = g.fallback ? 'HP記載のサービス名' : '業種辞書';
  }
  // ② 代表者名：HPに明記されていて1人に決まるときだけ
  const rep = FSCompose.findRepresentative(texts);
  steps.push('②代表者: ' + (rep.name ? rep.full + ' → ' + rep.name + ' 様' : 'ご担当者（' + rep.reason + '）'));
  const r = FSCompose.compose(tpl, { company: row.company, repName: rep.name, genre });
  if (!r.ok) return { ok: false, reason: r.reason, steps };
  // 送信先：D列が空のときだけHPから
  let mail = '', mailNote = '';
  if (!row.hasMail) {
    const m = pickMail(htmls, home.url);
    mail = m.mail;
    mailNote = mail ? `D列に ${mail}` : (m.candidates.length ? `メールアドレスが1つに決まらずD列は空欄（候補: ${m.candidates.slice(0, 4).join(', ')}）` : 'HPにメールアドレスなし（D列は空欄）');
  }
  return { ok: true, subject: r.subject, body: r.body, genre, genreFrom, rep: rep.name, mail, mailNote, steps };
}

async function composeRun() {
  if (composing || running) return;
  await saveSettings();
  composing = true; composeStopReq = false; stopRequested = false;
  $('btnCompose').disabled = true; $('btnComposeStop').disabled = false; $('btnStart').disabled = true;
  let ok = 0, ng = 0;
  const runStart = Date.now();
  let rowTotal = 0, rowCount = 0;
  try {
    await ping();
    const tpl = convertTemplate(await api('template'));
    if (tpl.error) throw new Error(tpl.error);
    const list = await api('composeList');
    await log(`本文作成を開始：対象 ${list.rows.length} 件（A列・C列あり／H列が空）`);
    for (let i = 0; i < list.rows.length; i++) {
      if (composeStopReq) break;
      const row = list.rows[i];
      const avg = rowCount ? rowTotal / rowCount : 0;
      $('composeStatus').textContent = `作成中 ${i + 1}/${list.rows.length}：行${row.row} ${row.company}` +
        (avg ? `｜1件あたり約${secs(avg)}・残り約${fmtDur(avg * (list.rows.length - i))}` : '');
      const rowStart = Date.now();
      let r;
      try { r = await composeOne(row, tpl); } catch (e) { r = { ok: false, reason: e.message }; }
      if (r.steps) for (const st of r.steps) await dbg(`行${row.row} ${st}`);
      if (r.ok) {
        try {
          const w = await apiPost('compose', { row: row.row, company: row.company, genre: r.genre, subject: r.subject, body: r.body, mail: r.mail });
          ok++;
          await log(`行${row.row} ${row.company}：本文作成OK（${secs(Date.now() - rowStart)}）（③${r.genre}／${r.genreFrom}・②${r.rep ? r.rep + ' 様' : 'ご担当者 様'}${r.mailNote ? '・' + r.mailNote : ''}）`);
        } catch (e) { ng++; await log(`行${row.row} ${row.company}：作成はできたがシートに書けませんでした（${e.message}）（${secs(Date.now() - rowStart)}）`); }
      } else {
        ng++;
        await log(`行${row.row} ${row.company}：本文作成不可（${r.reason}）（${secs(Date.now() - rowStart)}）`);
      }
      rowTotal += Date.now() - rowStart; rowCount++;
    }
  } catch (e) {
    await log('本文作成エラー：' + e.message);
  } finally {
    await log(`本文作成 終了：作成 ${ok} 件／作成不可 ${ng} 件${composeStopReq ? '（停止ボタンで終了）' : ''}｜合計 ${fmtDur(Date.now() - runStart)}` +
      (rowCount ? `・1件あたり ${secs(rowTotal / rowCount)}` : ''));
    $('composeStatus').textContent = `終了（作成 ${ok}／不可 ${ng}）`;
    composing = false;
    $('btnCompose').disabled = false; $('btnComposeStop').disabled = true; $('btnStart').disabled = false;
    if (readTabId) { chrome.tabs.remove(readTabId).catch(() => {}); readTabId = null; }
  }
}

/* ---------- 画面 ---------- */

document.addEventListener('DOMContentLoaded', async () => {
  const { settings: saved = {}, logLines = [] } = await chrome.storage.local.get(['settings', 'logLines']);
  const s = { ...DEFAULTS, ...saved };
  // 営業オート：前のつなぎ先（既存の管理シート）が保存されていたら、統合専用ブックに切り替える
  if (self.BULK_OLD_URL && saved.url === self.BULK_OLD_URL) { s.url = DEFAULTS.url; s.token = DEFAULTS.token; }
  if (saved.minSec === 60 && saved.maxSec === 120) { s.minSec = DEFAULTS.minSec; s.maxSec = DEFAULTS.maxSec; } // 旧版の初期値は新しい初期値に置き換える
  FIELDS.forEach((f) => { if (s[f] !== undefined && $(f).tagName !== 'SELECT') $(f).value = s[f]; });
  if (!s.url) $('url').value = DEFAULTS.url;
  if (!s.token) $('token').value = DEFAULTS.token;
  // PCごとの識別名（ログと予約の記録用）
  const st0 = await chrome.storage.local.get('pcId');
  pcId = st0.pcId || ('PC-' + Math.random().toString(36).slice(2, 6).toUpperCase());
  await chrome.storage.local.set({ pcId });
  $('kind').value = s.kind;
  $('paceMode').value = s.paceMode === 'custom' ? 'custom' : 'std';
  applyPaceMode();
  $('paceMode').addEventListener('change', () => { applyPaceMode(); saveSettings(); showPace && showPace(); });
  CHECKS.forEach((f) => { $(f).checked = !!s[f]; $(f).addEventListener('change', saveSettings); });
  $('log').textContent = logLines.slice(-300).join('\n') + (logLines.length ? '\n' : '');
  FIELDS.forEach((f) => $(f).addEventListener('change', saveSettings));
  // 担当・シートの選択肢を読み込む（前回の選択を復元）
  for (const f of ['staff', 'sheet']) {
    const o = document.createElement('option'); o.value = s[f] || ''; o.textContent = s[f] || '読み込み中…';
    $(f).innerHTML = ''; $(f).appendChild(o);
  }
  if ($('url').value && $('token').value) {
    try { await loadConfig(); await ping(); } catch (e) { $('pingInfo').textContent = '接続できません：' + e.message; }
  }

  $('btnPing').addEventListener('click', async () => {
    try { await saveSettings(); await loadConfig(); await ping(); await log('接続確認OK'); } catch (e) { $('pingInfo').textContent = 'NG'; await log('接続確認NG：' + e.message); }
  });
  $('btnLoad').addEventListener('click', async () => {
    try { await saveSettings(); const items = await loadQueue(); await log(`対象を読み込みました：${items.length} 件`); } catch (e) { await log('読み込みエラー：' + e.message); }
  });
  $('btnTest').addEventListener('click', testSend);
  $('btnUndraft').addEventListener('click', async () => {
    if (running) return;
    if (!confirm('この対象シートの「下書き作成済み」の記録を消して、送付対象に戻します。Gmailに残っている下書きは消えません。よろしいですか？')) return;
    try { const r = await api('undraft', { kind: settings().kind }); await log(`下書きの記録を ${r.cleared} 件消しました（送付対象に戻りました）`); } catch (e) { await log('エラー：' + e.message); }
  });
  showPace = () => { const v = Number($('perHour').value) || 0; $('paceInfo').textContent = v ? `平均 ${(3600 / v).toFixed(1)} 秒に1通（送信操作を含む）。1日の上限 ${$('dailyCap').value} 通には約 ${(Number($('dailyCap').value) / v).toFixed(1)} 時間で達します` : ''; };
  ['perHour', 'dailyCap'].forEach((f) => $(f).addEventListener('input', showPace)); showPace();
  $('btnBoth').addEventListener('click', composeThenSend);
  $('btnReload').addEventListener('click', async () => { try { await loadConfig(); await ping(); await log('担当・シートの一覧を読み込みました'); } catch (e) { await log('読み込みエラー：' + e.message); } });
  $('staff').addEventListener('change', onStaffChange);
  $('btnStart').addEventListener('click', start);
  $('btnUrgent').addEventListener('click', async () => {
    if (running) { urgentReq = true; await log('急ぎ（R列）の行を、今の送信の次に差し込みます'); return; }
    await start({ urgentOnly: true });
  });
  $('btnCompose').addEventListener('click', composeRun);
  $('btnComposeStop').addEventListener('click', () => { composeStopReq = true; $('composeStatus').textContent = '停止します…'; });
  $('btnStop').addEventListener('click', () => { stopRequested = true; setStatus('停止します…'); });
  $('btnClearLog').addEventListener('click', async () => { $('log').textContent = ''; await chrome.storage.local.set({ logLines: [] }); });
  $('btnCopyLog').addEventListener('click', () => navigator.clipboard.writeText($('log').textContent));
  managerAuto();
});

/* ---------- 管理ツール（営業オート管理）からの指示（v2.5） ----------
 * background が control.html#auto=both|compose|send&sheet=… で開く（開いていればハッシュを変える）。
 * 統合ブックが「送ってよい行」だけに I「承認」を入れるので、指示で動くときは「I列が承認の行だけ送る」をオンにする */
async function managerAuto() {
  const m = location.hash.match(/^#auto=(both|compose|send|followup)(?:&sheet=(.*))?$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  if (running || composing) { await log('管理ツールの指示：実行中なので、今回の指示は飛ばしました'); return; }
  const sheet = m[2] ? decodeURIComponent(m[2]) : '';
  if (sheet) {
    if (![...$('sheet').options].some((o) => o.value === sheet)) { await log(`管理ツールの指示：対象シート「${sheet}」が選択肢にありません。指示を飛ばしました`); return; }
    $('sheet').value = sheet;
  }
  $('requireApproval').checked = true;
  $('draftOnly').checked = false;
  // 追撃は「追撃」モード、それ以外は「初回」モードで動かす（終わったら初回に戻す）
  $('kind').value = m[1] === 'followup' ? 'followup' : 'first';
  await saveSettings();
  await chrome.storage.local.set({ mgrMail: { state: 'running', what: m[1], sheet: $('sheet').value, at: Date.now() } });
  await log(`管理ツールの指示：${m[1] === 'both' ? '本文作成 → 送付' : m[1] === 'compose' ? '本文作成' : m[1] === 'followup' ? '追撃の送付' : '送付'}を始めます（対象シート「${$('sheet').value}」・I列が承認の行だけ送る）`);
  try {
    if (m[1] === 'both') await composeThenSend();
    else if (m[1] === 'compose') await composeRun();
    else await start();
  } finally {
    if (m[1] === 'followup') { $('kind').value = 'first'; await saveSettings(); }
    await chrome.storage.local.set({ mgrMail: { state: 'done', what: m[1], sheet: $('sheet').value, at: Date.now() } });
  }
}
window.addEventListener('hashchange', managerAuto);

window.addEventListener('beforeunload', (e) => { if (running || composing) { e.preventDefault(); e.returnValue = ''; } });
