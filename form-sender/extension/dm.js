// Instagram DM 送付（③ DM）。background.js から読み込む。
// ・シートの L列「問い合わせ先指定URL」（またはB列のHP）が Instagram の行だけを、1件ずつ専用タブで送る
// ・本文はフォーム送信と同じ（E列の本文を、フォームと同じ差し込みにかけたもの）
// ・ステータス・送信日時・理由は、フォーム送信と同じく G・H・I 列に書く（処理中→送信中→送信済み など）
// ・安全装置：初期はオフ / 次の DM までランダムに待つ / 1日の上限で止まる / 同じアカウントには2回送らない /
//   ログイン切れ・Instagram の制限のお知らせが出たらその場で全体を止める / 「入力のみ」モードでは送信ボタンを押さない

const DM_STEP_MS = 120000;      // 1件の処理が2分以上止まったら打ち切る
const DM_SENT_KEEP = 20000;     // 送ったアカウントを覚えておく件数

let dmChain = Promise.resolve();
function dmMutate(fn) {
  const p = dmChain.then(async () => {
    const { dm } = await chrome.storage.local.get('dm');
    const s = dm || {};
    const r = await fn(s);
    await chrome.storage.local.set({ dm: s });
    return r;
  });
  dmChain = p.catch(() => {});
  return p;
}
async function dmState() { const { dm } = await chrome.storage.local.get('dm'); return dm || {}; }
async function dmSettings() { return Object.assign({}, self.FS_IG.DEFAULTS, await getSettings()); }
const dmSleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dmLog(msg) {
  const t = new Date().toLocaleTimeString('ja-JP');
  await dmMutate((s) => { s.log = [`${t} ${msg}`].concat(s.log || []).slice(0, 300); });
}

// 今日送った件数（日本時間の日付ごと）
async function dmDaily() {
  const { dmDaily: d } = await chrome.storage.local.get('dmDaily');
  const today = self.FS_IG.today();
  return d && d.date === today ? d : { date: today, count: 0 };
}
async function dmCountUp(handle) {
  const d = await dmDaily();
  d.count++;
  const { dmSent } = await chrome.storage.local.get('dmSent');
  const sent = Object.assign({}, dmSent || {});
  if (handle) sent[handle] = Date.now();
  const keys = Object.keys(sent);
  if (keys.length > DM_SENT_KEEP) keys.sort((a, b) => sent[a] - sent[b]).slice(0, keys.length - DM_SENT_KEEP).forEach((k) => delete sent[k]);
  await chrome.storage.local.set({ dmDaily: d, dmSent: sent });
  return d.count;
}
const dmLimit = (st) => Math.min(self.FS_IG.DAILY_MAX, Math.max(1, Number(st.dmDailyLimit) || self.FS_IG.DEFAULTS.dmDailyLimit));

// ---------- 開始・停止 ----------

async function dmStart() {
  const st = await dmSettings();
  if (!st.dmEnabled) return { ok: false, error: 'Instagram DM はオフです（設定画面の「Instagram DM」でオンにしてください）' };
  if (st.source !== 'sheet') return { ok: false, error: 'Instagram DM はスプレッドシート連携のときだけ使えます' };
  const cur = await dmState();
  if (cur.running && Date.now() - (cur.lastAt || 0) < DM_STEP_MS * 2) return { ok: false, error: 'すでに DM を実行中です' };
  const daily = await dmDaily();
  if (daily.count >= dmLimit(st)) return { ok: false, error: `今日はすでに上限の${dmLimit(st)}件を送りました（日本時間の0時に戻ります）` };
  const sender = activeProfile(st);
  let tab;
  try { tab = await chrome.tabs.create({ url: 'about:blank', active: st.dmMode === 'fill' }); }
  catch (e) { return { ok: false, error: 'タブを開けませんでした: ' + e.message }; }
  await dmMutate((s) => {
    Object.assign(s, { running: true, mode: st.dmMode === 'auto' ? 'auto' : 'fill', sheet: st.sheetName || '', queue: [], idx: 0, tried: [],
      tabId: tab.id, job: null, sender, nextAt: 0, lastAt: Date.now(), runId: newId(), run: { startedAt: Date.now(), counts: {} } });
  });
  chrome.alarms.create('fs-dm-watch', { periodInMinutes: 1 });
  await dmLog(`DM を開始します（${st.dmMode === 'auto' ? '自動送信' : '入力のみ：送信ボタンは自分で押す'}・今日の残り${dmLimit(st) - daily.count}件・間隔${st.dmMinSec}〜${st.dmMaxSec}秒）`);
  dmNext();
  return { ok: true };
}

async function dmStop(reason) {
  const s = await dmState();
  const job = s.job;
  await dmMutate((x) => { x.running = false; x.job = null; x.nextAt = 0; });
  chrome.alarms.clear('fs-dm-next');
  chrome.alarms.clear('fs-dm-watch');
  if (job) await dmWrite(job, job.pressed ? '要確認' : '', job.pressed ? `${reason || '停止したため'}、送信ボタンを押した後の結果を確認できませんでした` : '');
  if (s.tabId) { try { await chrome.tabs.sendMessage(s.tabId, { type: 'dmBannerRemove' }); } catch (e) { /* noop */ } }
  await dmLog(reason || 'DM を停止しました');
  return { ok: true };
}

// ---------- 次の行 ----------

let dmBusy = false;
async function dmNext() {
  if (dmBusy) return;
  dmBusy = true;
  try { await dmNextInner(); } catch (e) { await dmLog('DM の処理でエラー: ' + e.message); } finally { dmBusy = false; }
}

async function dmNextInner() {
  for (let guard = 0; guard < 200; guard++) {
    const s = await dmState();
    if (!s.running || s.job) return;
    if (s.nextAt && s.nextAt > Date.now()) { chrome.alarms.create('fs-dm-next', { when: s.nextAt }); return; }
    const st = await dmSettings();
    if (!st.dmEnabled) return dmStop('設定で Instagram DM がオフになったので停止しました');
    const daily = await dmDaily();
    if (daily.count >= dmLimit(st)) return dmFinishRun(`今日の上限（${dmLimit(st)}件）に達したので停止しました。続きは明日送れます`);
    const row = await dmPick(s);
    if (!row) return dmFinishRun('DM で送る行はすべて処理しました');
    if (row === 'skip') continue;
    return dmBegin(row, st);
  }
}

async function dmFinishRun(msg) {
  await dmMutate((x) => { x.running = false; x.job = null; x.nextAt = 0; });
  chrome.alarms.clear('fs-dm-next');
  chrome.alarms.clear('fs-dm-watch');
  await dmLog(msg);
}

// 次の行を選んで「処理中」にする（フォーム送信と同じ claim を使うので、同じ行を2回送らない・同じアカウントは「重複」になる）
async function dmPick(s) {
  if (s.idx >= (s.queue || []).length) {
    let j;
    try { j = await gas({ action: 'dmList', sheet: s.sheet }); }
    catch (e) { await dmLog('シートの読み込みに失敗: ' + e.message); return null; }
    const tried = new Set(s.tried || []);
    const rows = (j.rows || []).map((r) => Object.assign(r, { sheet: j.sheet, company: clean(r.company), url: clean(r.url), target: clean(r.target), subject: clean(r.subject), body: String(r.body || '').trim() }))
      .filter((r) => !tried.has(rowKey(r)));
    if (!rows.length) return null;
    await dmMutate((x) => { x.queue = rows; x.idx = 0; x.sheet = j.sheet; x.run = x.run || { counts: {} }; x.run.pending = j.pending; });
    await dmLog(`DM で送る行を${rows.length}件読み込みました（残り ${j.pending}件）`);
    s = await dmState();
  }
  const row = s.queue[s.idx];
  await dmMutate((x) => { x.idx = (x.idx || 0) + 1; x.tried = (x.tried || []).concat(rowKey(row)).slice(-5000); });
  row.claimId = newId();
  let c;
  try { c = await gas({ action: 'claim', row: row.row, sheet: row.sheet || '', url: row.url, claimId: row.claimId }); }
  catch (e) { c = { ok: false, error: e.message }; }
  if (!(c.ok && c.claimed)) {
    if (c.duplicate) await dmCount(row, '重複', c.reason || '');
    await dmLog(`[${row.company || row.url}] ${c.duplicate ? '重複' : '飛ばしました'}（${c.reason || c.error || '対象外'}）`);
    return 'skip';
  }
  return row;
}

async function dmCount(row, status, note) {
  await dmMutate((x) => {
    x.run = x.run || { counts: {} };
    x.run.counts[status] = (x.run.counts[status] || 0) + 1;
    x.results = [{ at: new Date().toLocaleString('ja-JP'), company: row.company, url: row.target || row.url, handle: row.handle || '', status, note: note || '' }].concat(x.results || []).slice(0, 1000);
  });
}

// ---------- 1件の処理 ----------

async function dmBegin(row, st) {
  const s = await dmState();
  const job = { id: newId(), row, claimId: row.claimId, token: Date.now(), stage: 'open', pressed: false, startedAt: Date.now(), lastAt: Date.now() };
  const handle = row.handle || self.FS_IG.handle(row.target || row.url);
  row.handle = handle;
  await dmMutate((x) => { x.job = job; x.lastAt = Date.now(); });
  if (!handle) return dmFinish(job, 'DM不可', `Instagram のアカウント名を読み取れません（${row.target || row.url}）`);
  const { dmSent } = await chrome.storage.local.get('dmSent');
  if (dmSent && dmSent[handle]) return dmFinish(job, '重複', `@${handle} にはこの拡張機能で送信済みです（${new Date(dmSent[handle]).toLocaleString('ja-JP')}）`);
  const text = personalize(row.body, row, s.sender || activeProfile(st));
  if (!text) return dmFinish(job, '要手動', 'E列の本文が空です');
  try { await chrome.tabs.get(s.tabId); } catch (e) { return dmStop('DM 用のタブが閉じられたので停止しました'); }
  await dmLog(`[${row.company || handle}] @${handle} を開きます`);
  try { await dmDrive(job, s.tabId, handle, text, st); }
  catch (e) { await dmFinish(job, job.pressed ? '要確認' : '送信失敗', 'DM の処理でエラー: ' + e.message); }
}

// タブを開いて読み込みを待ち、画面の部品を差し込む
async function dmOpen(tabId, url) {
  await chrome.tabs.update(tabId, { url });
  for (let i = 0; i < 30; i++) {
    await dmSleep(1000);
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete' && !/^about:/.test(t.url || '')) break;
  }
  await dmSleep(2500);   // Instagram は読み込み後に画面を描くので少し待つ
}
async function dmCall(tabId, fn, args) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['ig-page.js'] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: fn, args: args || [] });
  return r && r.result;
}
async function dmStill(job) { const s = await dmState(); return s.running && s.job && s.job.id === job.id; }
async function dmTouch(job, patch) {
  return dmMutate((x) => { if (x.job && x.job.id === job.id) { Object.assign(x.job, patch || {}, { lastAt: Date.now() }); Object.assign(job, patch || {}); } x.lastAt = Date.now(); });
}

async function dmDrive(job, tabId, handle, text, st) {
  const name = job.row.company || handle;
  await dmOpen(tabId, `https://www.instagram.com/${handle}/`);
  if (!(await dmStill(job))) return;
  let ps = await dmCall(tabId, () => window.__FSIG.state());
  if (ps.login) { await dmWrite(job, '', ''); await dmMutate((x) => { x.job = null; }); return dmStop('Instagram にログインしていません。DM 用のタブでログインしてから、もう一度開始してください'); }
  if (ps.blocked) { await dmWrite(job, '', ''); await dmMutate((x) => { x.job = null; }); return dmStop(`Instagram から制限のお知らせが出たので停止しました（「${ps.blocked}」）。しばらく時間をおいてください`); }
  if (ps.notFound) return dmFinish(job, 'DM不可', `アカウントが見つかりません（@${handle}）`);
  await dmTouch(job, { stage: 'thread' });
  // プロフィールの「メッセージ」を押して、入力欄が出るのを待つ（出なければ ig.me のDMリンクを1回試す）
  for (let attempt = 0; attempt < 2 && !ps.composer; attempt++) {
    if (attempt === 1) { await dmLog(`[${name}] メッセージボタンが見つからないので、DMリンクを試します`); await dmOpen(tabId, `https://ig.me/m/${handle}`); }
    for (let i = 0; i < 8; i++) {
      if (!(await dmStill(job))) return;
      await dmCall(tabId, () => window.__FSIG.dismiss());
      ps = await dmCall(tabId, () => window.__FSIG.state());
      if (ps.login || ps.blocked || ps.composer) break;
      if (ps.messageButton) await dmCall(tabId, () => window.__FSIG.openMessage());
      await dmSleep(2000);
    }
    if (ps.login) { await dmWrite(job, '', ''); await dmMutate((x) => { x.job = null; }); return dmStop('Instagram にログインしていません。DM 用のタブでログインしてから、もう一度開始してください'); }
    if (ps.blocked) { await dmWrite(job, '', ''); await dmMutate((x) => { x.job = null; }); return dmStop(`Instagram から制限のお知らせが出たので停止しました（「${ps.blocked}」）`); }
  }
  if (!ps.composer) return dmFinish(job, 'DM不可', 'メッセージを送れる画面になりません（非公開アカウント・DMの受信制限など）');
  await dmSleep(1000);
  const f = await dmCall(tabId, (t) => window.__FSIG.fill(t), [text]);
  if (!f || !f.ok) return dmFinish(job, '要手動', '文面を入力欄に入れられませんでした' + (f && f.error ? '（' + f.error + '）' : ''));
  if (!(await dmStill(job))) return;
  const sNow = await dmState();
  if (sNow.mode !== 'auto') {
    // 入力のみ：送信ボタンは押さず、利用者が押して「送った／送らない」を選ぶのを待つ
    await dmTouch(job, { stage: 'await_user' });
    await chrome.tabs.update(tabId, { active: true });
    await dmCall(tabId, (tok, c) => window.__FSIG.banner(tok, c), [job.token, name]);
    await dmLog(`[${name}] 文面を入れました。送信ボタンを押して、右上の「送った → 次へ」を押してください`);
    return;
  }
  // 自動送信：押す直前に「送信中」にする（この後は止まっても自動で送り直さない）
  let m;
  try { m = await gas({ action: 'mark', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId }); } catch (e) { m = { ok: false, error: e.message }; }
  if (!m.ok) return dmFinish(job, '要手動', '送信前にシートを「送信中」にできませんでした: ' + (m.error || ''));
  await dmTouch(job, { stage: 'sent', pressed: true });
  await dmCall(tabId, () => window.__FSIG.send());
  let r = null;
  for (let i = 0; i < 6; i++) {
    await dmSleep(2000);
    r = await dmCall(tabId, (t) => window.__FSIG.sent(t), [text]);
    if (r.blocked || (r.empty && r.shown)) break;
  }
  if (r && r.blocked) {
    await dmFinish(job, '要確認', `送信後に Instagram の制限のお知らせが出ました（「${r.blocked}」）`, { noNext: true });
    return dmStop('Instagram から制限のお知らせが出たので停止しました。しばらく時間をおいてください');
  }
  if (r && r.empty && r.shown) return dmFinish(job, '送信済み', '');
  return dmFinish(job, '要確認', 'DM の送信ボタンは押したが、会話に表示されたことを確認できませんでした');
}

// シートに結果を書く（フォーム送信と同じ result。空欄＝送信前なので次回また対象）
async function dmWrite(job, status, note) {
  try {
    const w = await gas({ action: 'result', row: job.row.row, sheet: job.row.sheet || '', url: job.row.url, claimId: job.claimId, status, formUrl: job.row.target || '', note: note ? `[Instagram DM] ${note}` : '' });
    if (w && w.ok === false) await dmLog(`結果の書き込みに失敗: ${w.error}`);
  } catch (e) { await dmLog(`[${job.row.company || job.row.url}] 結果の書き込みに失敗: ${e.message}`); }
}

async function dmFinish(job, status, note, opts) {
  opts = opts || {};
  const ok = await dmMutate((x) => { if (!x.job || x.job.id !== job.id) return false; x.job = null; return true; });
  if (!ok) return;
  await dmWrite(job, status, note);
  await dmCount(job.row, status, note);
  const name = job.row.company || job.row.handle || job.row.url;
  await dmLog(`[${name}] ${status}${note ? '（' + note + '）' : ''}`);
  if (status === '送信済み') {
    const n = await dmCountUp(job.row.handle);
    const st = await dmSettings();
    await dmLog(`今日の送信 ${n} / ${dmLimit(st)}件`);
  }
  if (opts.noNext) return;
  // 送った（送信ボタンを押した）ときだけ、次の DM までランダムに待つ。送らなかった行はすぐ次へ
  const st = await dmSettings();
  const wait = job.pressed || status === '送信済み' ? self.FS_IG.waitMs(st.dmMinSec, st.dmMaxSec) : 3000;
  await dmMutate((x) => { x.nextAt = Date.now() + wait; x.lastAt = Date.now(); });
  if (wait > 3000) await dmLog(`次の DM まで ${Math.round(wait / 1000)}秒待ちます`);
  chrome.alarms.create('fs-dm-next', { when: Date.now() + wait });   // 裏側が眠っても起きられるように（アラームは30秒未満にできない）
  if (wait < 30000) setTimeout(dmNext, wait + 50);
}

// 「入力のみ」モードで、利用者が画面右上のボタンを押したとき
async function dmConfirm(msg) {
  const s = await dmState();
  const job = s.job;
  if (!job || job.token !== msg.token || job.stage !== 'await_user') return { ok: false };
  if (msg.action === 'sent') { job.pressed = true; await dmFinish(job, '送信済み', ''); }
  else await dmFinish(job, 'スキップ', '手動でスキップ（入力のみモード）');
  return { ok: true };
}

async function dmMessage(msg) {
  if (msg.type === 'dmStart') {
    const { state } = await chrome.storage.local.get('state');
    if (state && state.running) return { ok: false, error: 'フォーム送信の実行中です。終わってから DM を開始してください' };
    return dmStart();
  }
  if (msg.type === 'dmStop') return dmStop();
  if (msg.type === 'dmConfirm') return dmConfirm(msg);
  if (msg.type === 'dmClear') { await dmMutate((x) => { x.log = []; x.results = []; if (!x.running) x.run = null; }); return { ok: true }; }
  return { ok: false };
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === 'fs-dm-next') return dmNext();
  if (a.name !== 'fs-dm-watch') return;
  const s = await dmState();
  if (!s.running) return;
  const job = s.job;
  // 1件が2分以上進まない（裏側が眠って止まった等）なら打ち切る。「入力のみ」で利用者を待っている間は打ち切らない
  if (job && job.stage !== 'await_user' && Date.now() - (job.lastAt || 0) > DM_STEP_MS) {
    await dmFinish(job, job.pressed ? '要確認' : '送信失敗', job.pressed ? 'DM の送信ボタンを押した後、2分以上結果を確認できませんでした' : 'DM の画面が2分以上応答しないため打ち切り');
  } else if (!job) dmNext();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await dmState();
  if (s.running && s.tabId === tabId) dmStop('DM 用のタブが閉じられたので停止しました');
});
