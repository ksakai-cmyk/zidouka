// 営業オート管理 - 画面
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const send = (m) => chrome.runtime.sendMessage(m);
const fmt = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const NOTE = {
  'OFZA〜送付まで（一括）': 'ストックの古い順に件数分を、OFZA 照合 → 振り分け → 本文作成 → 送付まで続けて進めます。',
  'OFZA〜本文作成まで（送付は待つ）': '空き時間用：OFZA 照合と本文作成までを済ませ、送らずに待ちます。あとで「準備済みを送付」で送ります。',
  '準備済みを送付': '本文作成まで済ませてある会社を、古い順に件数分だけ送ります。',
};

async function loadSettings() {
  const { mgr_settings: s = {} } = await chrome.storage.local.get('mgr_settings');
  const C = self.MGR_CONFIG || {};
  $('hubUrl').value = s.hubUrl || C.hubUrl || '';
  $('hubToken').value = s.hubToken || C.hubToken || '';
  $('autoRefill').checked = !!s.autoRefill;
  $('autoFollowup').checked = !!s.autoFollowup;
  $('followupHour').value = s.followupHour || 10;
  return s;
}
async function saveSettings() {
  const { mgr_settings: s = {} } = await chrome.storage.local.get('mgr_settings');
  Object.assign(s, { hubUrl: $('hubUrl').value.trim(), hubToken: $('hubToken').value.trim(), autoRefill: $('autoRefill').checked, autoFollowup: $('autoFollowup').checked, followupHour: Math.min(20, Math.max(0, Number($('followupHour').value) || 10)) });
  await chrome.storage.local.set({ mgr_settings: s });
}

async function loadHub() {
  const r = await send({ type: 'hubStatus' }).catch((e) => ({ ok: false, error: e.message }));
  if (!r || !r.ok) { $('ankens').innerHTML = `<span class="warn">統合ブックを読めません：${esc(r && r.error)}</span>`; return; }
  const cur = $('anken').value;
  const names = r.ankens.filter((a) => a.name !== '（案件なし）').map((a) => a.name);
  $('anken').innerHTML = ['すべて'].concat(names).map((n) => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
  $('ankens').innerHTML = (r.stopped ? '<div class="warn">統合ブックの設定タブで「送付を止める（一括停止）」が「はい」になっています</div>' : '') +
    `<table><tr><th>案件</th><th>ストック</th><th>OFZA待ち</th><th>送付中</th><th>準備済み</th><th>完了</th><th>追撃待ち</th><th>目標</th><th>不足</th><th></th></tr>` +
    r.ankens.map((a) => `<tr><td>${esc(a.name)}</td><td>${a.stock.toLocaleString()}</td><td>${(a.waiting || 0).toLocaleString()}</td><td>${(a.sending || 0).toLocaleString()}</td><td>${(a.prepared || 0).toLocaleString()}</td><td>${(a.done || 0).toLocaleString()}</td><td>${(a.followupDue || 0).toLocaleString()}</td><td>${a.target == null ? '上限なし' : a.target.toLocaleString()}</td><td class="${a.shortage ? 'warn' : 'ok'}">${a.target == null ? '−' : a.shortage.toLocaleString()}</td>` +
      `<td>${a.name !== '（案件なし）' ? `<button type="button" data-refill="${esc(a.name)}">${a.shortage ? '不足分を集める' : '追加で集める'}</button>` : ''}</td></tr>`).join('') + '</table>';
}

async function loadTools() {
  const r = await send({ type: 'tools' }).catch(() => null);
  if (!r || !r.ok) return;
  $('tools').innerHTML = Object.keys(MGR.TOOLS).map((k) => {
    const t = r.tools[k], name = MGR.TOOLS[k];
    let st = '';
    if (!t.found) st = '<span class="warn">入っていません</span>';
    else if (!t.found.enabled) st = '<span class="warn">無効です</span>';
    else if (!t.status || !t.status.ok) st = `<span class="warn">${esc((t.status && t.status.error) || '届きません')}</span>`;
    else {
      const s = t.status;
      st = '<span class="ok">つながっています</span> v' + esc(s.version);
      if (k === 'ofza') st += `<br>${s.loggedIn ? '' : '<span class="warn">ログアウト中</span> '}${s.running ? '照合中' : '待機中'}${s.fixedMode ? '' : '<br><span class="warn">固定モードがオフ</span>'}`;
      if (k === 'form') st += `<br>${s.composing ? '本文作成中' : s.sending ? '送信中' : s.dm ? 'DM 中' : '待機中'}（${esc(s.sheet || 'タブ未選択')}）`;
      if (k === 'mail') st += `<br>${s.open ? '操作画面が開いています' : '操作画面は閉じています'}${s.last ? `・前回 ${esc(s.last.state === 'done' ? '終了' : '実行中')}` : ''}`;
      if (k === 'list') st += `<br>${s.searching ? '集めています' : s.waiting ? '補充の依頼あり' : '待機中'}${s.hubReady ? '' : '<br><span class="warn">統合ブックの URL・合言葉が未設定</span>'}`;
    }
    return `<div class="tool"><b>${esc(name.label)}</b><span class="mut">${esc(name.name)}</span><br>${st}</div>`;
  }).join('');
}

async function renderJob() {
  const { mgr_job: j, mgr_log: logs = [] } = await chrome.storage.local.get(['mgr_job', 'mgr_log']);
  $('log').innerHTML = logs.slice(0, 120).map((l) => `<li class="${l.warn ? 'warn' : ''}"><span class="mut">${fmt(l.at)}</span>　${esc(l.text)}</li>`).join('');
  const running = j && j.phase !== 'done';
  $('btn-start').disabled = !!running;
  $('btn-stop').disabled = !running;
  if (!j) { $('job').innerHTML = ''; return; }
  const phase = j.phase === 'ofza' ? `OFZA 照合を待っています${j.waitingLeft ? `（残り ${j.waitingLeft.toLocaleString()}件）` : ''}` : j.phase === 'tools' ? '各ツールで本文作成・送付をしています' : j.stopped ? '止めました' : '終わりました';
  const steps = (j.steps || []).map((s, i) => `<li class="${s.done ? 'done' : i === j.i ? 'cur' : ''}">${esc(MGR.TOOLS[s.tool].label)}「${esc(s.sheet)}」：${esc(MGR.CMD_LABEL[s.cmd])}</li>`).join('');
  $('job').innerHTML = `<div><b>${esc(j.anken)}・${Number(j.count).toLocaleString()}件・${esc(j.mode)}</b>　<span class="${running ? '' : 'mut'}">${phase}</span>　<span class="mut">${fmt(j.startedAt)} 開始</span></div>` + (steps ? `<ol class="steps">${steps}</ol>` : '');
}

document.addEventListener('DOMContentLoaded', async () => {
  $('mode').innerHTML = MGR.MODES.map((m) => `<option>${esc(m)}</option>`).join('');
  const showNote = () => { $('mode-note').textContent = NOTE[$('mode').value] || ''; };
  $('mode').onchange = showNote; showNote();
  const s = await loadSettings();
  $('btn-save').onclick = async () => {
    await saveSettings();
    $('save-msg').textContent = '確かめています…';
    const r = await send({ type: 'hubStatus', sync: true }).catch((e) => ({ ok: false, error: e.message }));
    $('save-msg').textContent = r && r.ok ? `つながりました（統合ブック v${r.version}）${(r.synced || []).length ? '。' + r.synced.join('。') : ''}` : '接続できません：' + (r && r.error);
    if (r && r.ok) { loadHub(); loadTools(); }
  };
  $('autoRefill').onchange = saveSettings;
  $('autoFollowup').onchange = saveSettings;
  $('followupHour').onchange = saveSettings;
  $('btn-followup').onclick = async () => {
    $('btn-followup').disabled = true;
    const r = await send({ type: 'followup' }).catch((e) => ({ ok: false, error: e.message }));
    $('btn-followup').disabled = false;
    if (!r || !r.ok) alertMsg('追撃を始められません：' + (r && r.error));
    renderJob();
  };
  $('btn-reload').onclick = () => { loadHub(); loadTools(); };
  $('ankens').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-refill]');
    if (!b) return;
    b.disabled = true;
    const r = await send({ type: 'refill', anken: b.dataset.refill });
    b.textContent = r && r.ok ? '頼みました' : '頼めません';
    renderJob();
  });
  $('btn-start').onclick = async () => {
    const count = Math.floor(Number($('count').value) || 0);
    if (count < 1) { alertMsg('件数を入れてください'); return; }
    $('btn-start').disabled = true;
    const r = await send({ type: 'start', anken: $('anken').value, count, mode: $('mode').value }).catch((e) => ({ ok: false, error: e.message }));
    if (!r || !r.ok) alertMsg('始められません：' + (r && r.error));
    renderJob(); loadHub();
  };
  $('btn-stop').onclick = async () => { await send({ type: 'stop' }); renderJob(); };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.mgr_job || ch.mgr_log)) renderJob(); });
  renderJob();
  loadTools();
  if ($('hubUrl').value && $('hubToken').value) loadHub(); else $('ankens').textContent = '下の「つなぎ先」に統合ブックの URL と合言葉を入れてください。';
  setInterval(() => { if (document.visibilityState === 'visible') { loadTools(); if ($('hubUrl').value) loadHub(); } }, 60000);
});
// alert は使わず、記録の先頭に出す（画面が止まらないように）
function alertMsg(t) { $('job').innerHTML = `<div class="warn">${esc(t)}</div>` + $('job').innerHTML; }
