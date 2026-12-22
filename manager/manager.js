// 営業オート管理 - 画面
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const send = (m) => chrome.runtime.sendMessage(m);
const fmt = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
// 流し方ごとの説明（工程の図・対象の件数・実際に送るかは、その下に出す）
const NOTE = {
  all: '未対応の会社から件数分を、OFZA 照合 → 振り分け → 本文 → OFZA に送付を記載 → 記載できた会社だけ送付まで、続けて進めます。',
  check: 'OFZA 照合だけをします（OFZA には記載しません・送りません）。問題なしの会社は送付シートの「確認のみ（本文未対応）」で止まり、AI の本文作成の対象になります。NG・お断りは除外。',
  prep: '空き時間用：OFZA 照合と本文までを済ませ、記載も送付もせずに待ちます。あとで「記載・送付のみ」で送ります。',
  record: '本文ができている会社を、件数分だけ OFZA に送付を記載します（記載済み＝送付許可）。送りません。送るのは「送付のみ」で。',
  send: '本文ができている会社を、件数分だけ OFZA に送付を記載し、記載できた会社だけ送ります。',
  sendonly: 'OFZA に記載済み（送付許可）で待っている会社を、件数分だけ送ります。記載はしません。',
  followup: 'メールを送ってから決まった営業日がたち、返信のない会社に、追撃メールを送ります（件数・リストの指定は使いません）。',
};
let LAST_HUB = null;
let showNote = null;

// 案件ごとの段階（統合ブックの「段階」と同じ名前。古い統合ブックなら前の数え方で出す）
const STAGE_COLS = [['未対応', '未対応'], ['OFZA確認中', 'OFZA確認中'], ['OFZA問題なし・記載待ち', '記載待ち'], ['OFZA記録済み・送付前', '送付前'], ['送付中', '送付中'], ['下書き', '下書き'], ['送付済み', '送付済み'], ['追撃候補', '追撃候補'], ['追撃対象', '追撃対象']];
function stageNum(a, k) {
  if (a.stages && a.stages[k] != null) return Number(a.stages[k]) || 0;
  const old = { '未対応': a.stock, 'OFZA確認中': a.waiting, '送付中': a.sending, 'OFZA問題なし・記載待ち': a.prepared, '送付済み': a.done, '追撃対象': a.followupDue };
  return Number(old[k]) || 0;
}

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
  // つながるたびに、リスト作成・OFZA 照合のつなぎ先がまだなら入れる（入っていれば何もしない）
  const r = await send({ type: 'hubStatus', sync: true }).catch((e) => ({ ok: false, error: e.message }));
  if (r && r.ok) { LAST_HUB = r; if (showNote) showNote(); }
  if (r && r.ok && (r.synced || []).length) loadTools();
  if (!r || !r.ok) { $('ankens').innerHTML = `<span class="warn">統合ブックを読めません：${esc(r && r.error)}</span>`; return; }
  const cur = $('anken').value;
  const names = r.ankens.filter((a) => a.name !== '（案件なし）').map((a) => a.name);
  $('anken').innerHTML = ['すべて'].concat(names).map((n) => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const curI = $('impAnken').value;
  $('impAnken').innerHTML = ['（リストの案件の列・なし）'].concat(names).map((n, i) => `<option value="${i ? esc(n) : ''}" ${n === curI ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const lists = r.lists || [];
  const curL = $('list').value;
  $('list').innerHTML = ['すべて'].concat(lists.map((l) => l.name)).map((n) => `<option ${n === curL ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const tplNames = r.templates || [], byList = r.listTemplates || {};
  const tplOpt = (sel, none) => [`<option value="">${esc(none)}</option>`].concat(tplNames.map((n) => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`)).join('');
  const curT = $('impTpl').value;
  $('impTpl').innerHTML = tplOpt(curT, tplNames.length ? '（選ばない：案件・既定の雛形を使う）' : '（雛形がまだありません：統合ブックの「雛形」タブに登録）');
  $('listNames').innerHTML = lists.map((l) => `<option value="${esc(l.name)}">`).join('');
  $('lists').innerHTML = lists.length ? `<table><tr><th>リスト</th><th>貼った行</th><th>未対応</th><th>流し中</th><th>完了</th><th>重複・除外</th><th>本文の雛形</th><th>送る手段を切り替え</th></tr>` +
    lists.map((l) => `<tr><td>${esc(l.name)}</td><td>${(l.rows || 0).toLocaleString()}</td><td>${l.stock.toLocaleString()}</td><td>${l.flowing.toLocaleString()}</td><td>${l.done.toLocaleString()}</td><td>${l.dup.toLocaleString()}</td><td><select data-ltpl="${esc(l.name)}">${tplOpt(byList[l.name] || '', '（案件・既定）')}</select></td><td><select data-pref="${esc(l.name)}"><option>メール</option><option>フォーム</option><option>DM</option></select> <button type="button" data-prefgo="${esc(l.name)}">数える</button></td></tr>`).join('') + '</table>' : 'まだリストがありません。';
  $('lists').querySelectorAll('[data-ltpl]').forEach((sel) => { sel.onchange = async () => {
    const x = await send({ type: 'hub', action: 'setListTemplate', list: sel.dataset.ltpl, template: sel.value }).catch((e) => ({ ok: false, error: e.message }));
    $('impMsg').textContent = x && x.ok ? `「リスト：${sel.dataset.ltpl}」の雛形を「${sel.value || '案件・既定'}」にしました（本文ができている会社は変わりません）` : '雛形を変えられません：' + (x && x.error);
  }; });
  // 送る手段の切り替え：1回目は数えるだけ、2回目で切り替える（まだ送っていない会社だけ）
  $('lists').querySelectorAll('[data-prefgo]').forEach((btn) => { btn.onclick = async () => {
    const list = btn.dataset.prefgo, prefer = $('lists').querySelector(`[data-pref="${CSS.escape(list)}"]`).value;
    const apply = btn.dataset.ready === prefer;
    btn.disabled = true;
    const x = await send({ type: 'hub', action: 'setListPrefer', list, prefer, apply }).catch((e) => ({ ok: false, error: e.message }));
    btn.disabled = false;
    if (!x || !x.ok) { $('impMsg').textContent = '切り替えられません：' + (x && x.error); return; }
    const detail = `まだ流していない ${x.notYet}社・流し中でまだ送っていない ${x.switched}社（もう送った・送信中 ${x.sent}社、${prefer}の宛先がない ${x.noAddress}社、除外など ${x.excluded}社は変えません）`;
    if (apply) { $('impMsg').textContent = `「リスト：${list}」の送る手段を「${prefer}」にしました：${detail}`; btn.dataset.ready = ''; btn.textContent = '数える'; loadHub(); }
    else { $('impMsg').textContent = `「リスト：${list}」を「${prefer}」を先に送る形にすると：${detail}。よければもう一度押してください`; btn.dataset.ready = prefer; btn.textContent = `${x.notYet + x.switched}社を切り替える`; }
  }; });
  renderCases(r);
  const as = r.assign || {};
  $('ankens').innerHTML = (r.stopped ? '<div class="warn">統合ブックの設定タブで「送付を止める（一括停止）」が「はい」になっています</div>' : '') +
    (as.overdue ? `<div class="warn">本文を頼んでいる行のうち、期限を過ぎたものが ${as.overdue.toLocaleString()}件あります（送付シートの「本文の担当」「本文の期限」）</div>` : '') +
    `<table><tr><th>案件</th>` + STAGE_COLS.map((c) => `<th>${c[1]}</th>`).join('') + `<th>目標</th><th>不足</th><th></th></tr>` +
    r.ankens.map((a) => `<tr><td>${esc(a.name)}${a.compose && a.compose !== 'AI（ツールで作る）' ? '<br><small>本文：' + esc(a.compose) + '</small>' : ''}</td>` + STAGE_COLS.map((c) => `<td>${stageNum(a, c[0]).toLocaleString()}</td>`).join('') + `<td>${a.target == null ? '上限なし' : a.target.toLocaleString()}</td><td class="${a.shortage ? 'warn' : 'ok'}">${a.target == null ? '−' : a.shortage.toLocaleString()}</td>` +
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
      if (k === 'ofza') st += `<br>${s.loggedIn ? '' : '<span class="warn">ログアウト中</span>（下の「各ツールの設定」→ OFZA 照合でログイン） '}${s.running ? '照合中' : '待機中'}${s.fixedMode ? '' : '<br><span class="warn">統合ブックにまだ向いていません</span> <button type="button" data-sync="1">統合ブックにつなぐ</button>'}`;
      if (k === 'form') st += `<br>${s.composing ? '本文作成中' : s.sending ? '送信中' : s.dm ? 'DM 中' : '待機中'}${s.sheet ? `（${esc(s.sheet)}）` : '<span class="mut">（指示のときに、案件のタブを選んで動きます）</span>'}`;
      if (k === 'mail') st += `<br>${s.open ? '操作画面が開いています' : '待機中<span class="mut">（指示のときに操作画面を自動で開きます）</span>'}${s.last ? `・前回 ${esc(s.last.state === 'done' ? '終了' : '実行中')}` : ''}`;
      if (k === 'list') st += `<br>${s.searching ? '集めています' : s.waiting ? '補充の依頼あり' : '待機中'}${s.hubReady ? '' : '<br><span class="warn">統合ブックにまだつながっていません</span> <button type="button" data-sync="1">統合ブックにつなぐ</button>'}`;
    }
    if (t.found && t.found.copies > 1) st += `<br><span class="warn">同じツールが ${t.found.copies} 個入っています（${[t.found].concat(t.found.others).map((x) => 'v' + esc(x.version) + (x.enabled ? '' : '・オフ')).join('、')}）。古い方は chrome://extensions で削除してください</span>`;
    return `<div class="tool"><b>${esc(name.label)}</b><span class="mut">${esc(name.name)}</span><br>${st}</div>`;
  }).join('');
}

async function renderJob() {
  const { mgr_job: j, mgr_log: logs = [] } = await chrome.storage.local.get(['mgr_job', 'mgr_log']);
  $('log').innerHTML = logs.slice(0, 120).map((l) => `<li class="${l.warn ? 'warn' : ''}"><span class="mut">${fmt(l.at)}</span>　${esc(l.text)}</li>`).join('');
  const running = j && j.phase !== 'done';
  $('btn-start').disabled = !!(running && !j.pipe);
  $('btn-start').textContent = running && j.pipe ? '実行中の流れに足す' : '実行';
  $('btn-stop').disabled = !running;
  if (!j) { $('job').innerHTML = ''; return; }
  if (j.pipe) {
    const w = j.work || {};
    const n = (x) => Number(x || 0).toLocaleString();
    const st = running ? '並行で進めています' : j.stopped ? '止めました' : '終わりました';
    const tools = (j.doing || []).map((d) => `<li class="${d.busy ? 'cur' : 'mut'}">${esc(d.label)}：${d.busy ? esc(d.cmd || '動いています') : '空き'}</li>`).join('');
    const left = `OFZA 確認中 ${n(w.waiting)}・本文作成待ち（フォーム ${n(w.composeForm)}・メール ${n(w.composeMail)}・DM ${n(w.composeDm)}）・記載待ち ${n(w.recordable)}・送付待ち（フォーム ${n(w.sendForm)}・メール ${n(w.sendMail)}・DM ${n(w.sendDm)}）`;
    $('job').innerHTML = `<div><b>${esc(j.anken)}${j.list ? `（リスト：${esc(j.list)}）` : ''}・${n(j.count)}件・${esc(j.mode)}</b>　<span class="${running ? '' : 'mut'}">${st}</span>　<span class="mut">${fmt(j.startedAt)} 開始</span></div>`
      + `<div class="mut">${esc(left)}</div>` + (tools ? `<ul class="steps">${tools}</ul>` : '') + (j.stuckNote ? `<div class="warn">${esc(j.stuckNote)}（理由は記録と、統合ブックの「要確認」で分かります）</div>` : '');
    return;
  }
  const phase = j.phase === 'ofza' ? `OFZA 照合を待っています${j.waitingLeft ? `（残り ${j.waitingLeft.toLocaleString()}件）` : ''}` : j.phase === 'tools' ? '各ツールで本文作成・送付をしています' : j.stopped ? '止めました' : '終わりました';
  const steps = (j.steps || []).map((s, i) => `<li class="${s.done ? 'done' : i === j.i ? 'cur' : ''}">${esc(MGR.TOOLS[s.tool].label)}「${esc(s.sheet)}」：${esc(MGR.CMD_LABEL[s.cmd])}</li>`).join('');
  $('job').innerHTML = `<div><b>${esc(j.anken)}${j.list ? `（リスト：${esc(j.list)}）` : ''}・${Number(j.count).toLocaleString()}件・${esc(j.mode)}</b>　<span class="${running ? '' : 'mut'}">${phase}</span>　<span class="mut">${fmt(j.startedAt)} 開始</span></div>` + (steps ? `<ol class="steps">${steps}</ol>` : '');
}

document.addEventListener('DOMContentLoaded', async () => {
  $('mode').innerHTML = MGR.MODES.map((m) => `<option>${esc(m)}</option>`).join('');
  showNote = () => {
    const kind = MGR.KIND[$('mode').value] || 'all';
    const on = MGR.STEPS_OF[kind] || [];
    const chain = kind === 'followup' ? ['追撃'] : ['確認', '本文', '記載', '送付'];
    // 対象の件数（統合ブックの案件ごとの件数から。リストを選んでいれば、未対応はそのリストの数）
    const r = LAST_HUB, an = $('anken').value, li = $('list').value;
    let cnt = '';
    if (r && r.ankens) {
      const as = r.ankens.filter((a) => an === 'すべて' || a.name === an);
      const sum = (f) => as.reduce((n, a) => n + (Number(f(a)) || 0), 0);
      const st = (k) => sum((a) => (a.stages || {})[k]);
      const lst = (r.lists || []).find((l) => l.name === li);
      if (kind === 'all' || kind === 'check' || kind === 'prep') cnt = `未対応 ${(li !== 'すべて' && lst ? lst.stock : st('未対応')).toLocaleString()}社`;
      else if (kind === 'record' || kind === 'send') cnt = `本文済み・記載待ち ${st('OFZA問題なし・記載待ち').toLocaleString()}社` + (li !== 'すべて' ? '（案件の合計）' : '');
      else if (kind === 'sendonly') cnt = `記載済み・送付前 ${st('OFZA記録済み・送付前').toLocaleString()}社` + (li !== 'すべて' ? '（案件の合計）' : '');
      else if (kind === 'followup') cnt = `追撃の日を過ぎた ${sum((a) => a.followupDue).toLocaleString()}社`;
    }
    $('mode-flow').innerHTML = chain.map((x) => `<span class="st${on.includes(x) ? ' on' : ''}">${esc(x)}</span>`).join('<span class="ar">→</span>') +
      (cnt ? `<span class="cnt">対象：${esc(cnt)}</span>` : '') + (MGR.SENDS[kind] ? '<span class="send">実際に送ります</span>' : '<span class="cnt mut">送りません</span>');
    // AI で本文を作る設定なら、「本文」は AI 待ちになることを出す
    const a0 = r && r.ankens ? (r.ankens.find((a) => a.name === an) || {}) : {};
    const comp = (an !== 'すべて' && a0.compose) || (r && r.compose) || '';
    const aiNote = on.includes('本文') && comp && comp !== 'AI（ツールで作る）' ? `　※本文の作り方が「${comp}」なので、「本文」は営業オートでは作らずに待ちます（送付シートの「確認のみ（本文未対応）」の行に、AI が「雛形」で件名・本文を入れると、記載・送付に進みます）。` : '';
    // 前に「全部まとめて」で流して記載待ちになっている会社も、記載のある流し方では一緒に記載（と送付）する
    const rec = r && r.ankens ? r.ankens.reduce((n, a) => n + (Number(a.recordable) || 0), 0) : 0;
    const recNote = rec && on.includes('記載') ? `　★前に「全部まとめて」で流して OFZA 記載待ちの ${rec.toLocaleString()}社も、一緒に OFZA に記載して送ります（「全部まとめて」で流した会社は、記載できたら送る指示のままです）。` : '';
    $('mode-note').textContent = (NOTE[kind] || '') + aiNote + recNote;
  };
  $('mode').onchange = showNote; $('anken').addEventListener('change', showNote); $('list').addEventListener('change', showNote); showNote();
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
    const r = await send({ type: 'start', anken: $('anken').value, list: $('list').value, count, mode: $('mode').value, order: $('order').value }).catch((e) => ({ ok: false, error: e.message }));
    if (!r || !r.ok) alertMsg('始められません：' + (r && r.error));
    renderJob(); loadHub();
  };
  $('btn-addList').onclick = async () => {
    const name = $('newList').value.trim();
    if (!name) { $('impMsg').textContent = 'リストの名前を入れてください'; return; }
    const r = await send({ type: 'hub', action: 'addList', name }).catch((e) => ({ ok: false, error: e.message }));
    $('impMsg').textContent = r && r.ok ? `「リスト：${r.list}」を用意しました。統合ブックのそのタブに直接貼るか、下に貼って「このリストに入れる」を押してください。` : 'リストを足せません：' + (r && r.error);
    loadHub();
  };
  $('newAnkenTabMode').onchange = async () => {
    const exist = $('newAnkenTabMode').value === 'exist';
    $('newAnkenTabExistWrap').hidden = !exist;
    if (exist && !$('newAnkenTab').options.length) {
      const t = await send({ type: 'hub', action: 'tabs' }).catch(() => null);
      const names = (t && t.ok ? t.both : []).filter((n) => !/雛形|プロンプト|マニュアル|担当/.test(n));
      $('newAnkenTab').innerHTML = names.map((n) => `<option>${esc(n)}</option>`).join('') || '<option value="">（フォームとメールの両方にあるタブがありません）</option>';
    }
  };
  $('btn-addAnken').onclick = async () => {
    const name = $('newAnken').value.trim();
    if (!name) return;
    const exist = $('newAnkenTabMode').value === 'exist';
    const body = { type: 'hub', action: 'addAnken', name, order: $('newAnkenOrder').value.trim() };
    if (exist) body.tab = $('newAnkenTab').value; else body.newTab = name;
    const r = await send(body).catch((e) => ({ ok: false, error: e.message }));
    $('impMsg').textContent = r && r.ok ? `案件「${r.anken}」を足しました。送り先は「${r.tab || '設定タブの送り先'}」タブです` + (r.made && r.made.length ? `（${r.made.join('・')}）` : '') : '案件を足せません：' + (r && r.error);
    loadHub();
  };
  // ---------- 貼ったリストの列の対応付け ----------
  let mapRows = [], mapHeads = [];
  const readMapping = () => { const m = {}; document.querySelectorAll('#mapTable select[data-h]').forEach((s) => { m[s.dataset.h] = s.value; }); return m; };
  // このリストの送る手段：列の選び方から推測（人が選び直したら、それを使う）
  let preferTouched = false;
  const setPrefer = (reset) => { if (reset) preferTouched = false; if (!preferTouched) $('mapPrefer').value = MGR.guessPrefer(readMapping()); };
  const showWarn = () => { const w = MGR.checkMapping(mapRows, readMapping()); $('mapWarn').innerHTML = w.map((x) => `<li>${esc(x)}</li>`).join(''); return w; };
  async function loadTpls() {
    const { mgr_mapTpl: t } = await chrome.storage.local.get('mgr_mapTpl');
    $('mapTpl').innerHTML = '<option value="">（見出しから推測）</option>' + Object.keys(t || {}).map((n) => `<option>${esc(n)}</option>`).join('');
    return t || {};
  }
  async function preview() {
    mapRows = MGR.parseTable($('impText').value);
    if (!mapRows.length) { $('mapBox').hidden = true; $('impMsg').textContent = '見出しの行と、1行以上のデータを貼ってください'; return false; }
    mapHeads = Object.keys(mapRows[0]);
    const tpls = await loadTpls();
    const tpl = tpls[$('mapTpl').value] || null;
    const opt = (sel) => ['<option value="">使わない</option>'].concat(MGR.FIELDS.map((f) => `<option${f === sel ? ' selected' : ''}>${esc(f)}</option>`)).join('');
    const guessed = MGR.guessAll(mapHeads);
    const pick = (h) => (tpl && h in tpl ? tpl[h] : guessed[h]);
    $('mapTable').innerHTML = '<tr>' + mapHeads.map((h) => `<th>${esc(h)}<br><select data-h="${esc(h)}">${opt(pick(h))}</select></th>`).join('') + '</tr>' +
      mapRows.slice(0, 5).map((r) => '<tr>' + mapHeads.map((h) => `<td>${esc(String(r[h] || '').slice(0, 40))}</td>`).join('') + '</tr>').join('');
    $('mapBox').hidden = false;
    $('mapTable').querySelectorAll('select').forEach((s) => { s.onchange = () => { showWarn(); setPrefer(); }; });
    $('mapPrefer').innerHTML = MGR.PREFERS.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    setPrefer(true);
    showWarn();
    return true;
  }
  $('btn-preview').onclick = preview;
  $('mapPrefer').onchange = () => { preferTouched = true; };
  $('impText').addEventListener('change', () => { $('mapBox').hidden = true; });
  $('mapTpl').onchange = async () => { const keep = $('mapTpl').value; await preview(); $('mapTpl').value = keep; };
  $('btn-mapSave').onclick = async () => {
    const name = $('mapTplName').value.trim();
    if (!name) { $('impMsg').textContent = '型の名前を入れてください'; return; }
    const { mgr_mapTpl: t } = await chrome.storage.local.get('mgr_mapTpl');
    await chrome.storage.local.set({ mgr_mapTpl: Object.assign({}, t || {}, { [name]: readMapping() }) });
    await loadTpls(); $('mapTpl').value = name;
    $('impMsg').textContent = `型「${name}」を保存しました。次からは型を選ぶだけで同じ対応になります`;
  };
  $('impFile').onchange = async () => { const f = $('impFile').files[0]; if (f) { $('impText').value = await f.text(); preview(); } };
  $('btn-import').onclick = async () => {
    const list = $('newList').value.trim();
    if (!list) { $('impMsg').textContent = '入れるリストの名前を入れてください（無い名前なら新しく作ります）'; return; }
    // 列の対応を確かめてから入れる（まだ見ていなければ、まず対応表を出す）
    if ($('mapBox').hidden) { if (await preview()) $('impMsg').textContent = '列の対応を確かめて、もう一度「このリストに入れる」を押してください'; return; }
    const w = showWarn();
    if (w.some((x) => /選んでください/.test(x))) { $('impMsg').textContent = w[0]; return; }
    const rows = MGR.applyMapping(mapRows, readMapping(), $('mapPrefer').value);
    if (!rows.length) { $('impMsg').textContent = '入れられる行がありません（会社名か HP の列を選んでください）'; return; }
    $('btn-import').disabled = true;
    let added = 0, skipped = 0;
    try {
      for (let i = 0; i < rows.length; i += 1000) {
        $('impMsg').textContent = `入れています… ${i.toLocaleString()} / ${rows.length.toLocaleString()}`;
        const r = await send({ type: 'hub', action: 'import', list, anken: $('impAnken').value, rows: rows.slice(i, i + 1000) });
        if (!r || !r.ok) throw new Error(r && r.error);
        added += r.added || 0; skipped += r.skipped || 0;
      }
      if ($('impTpl').value) { const t = await send({ type: 'hub', action: 'setListTemplate', list, template: $('impTpl').value }); if (!t || !t.ok) throw new Error('雛形を選べません：' + (t && t.error)); }
      $('impMsg').textContent = `${rows.length.toLocaleString()}行を「リスト：${list}」に入れました。未対応に入った行 ${added.toLocaleString()}件・重複などで入らなかった行 ${skipped.toLocaleString()}件（どの行かは、そのタブの「統合ブック」列で分かります）`;
      $('impText').value = ''; $('impFile').value = ''; $('mapBox').hidden = true; mapRows = [];
    } catch (e) { $('impMsg').textContent = `途中で止まりました（${added.toLocaleString()}件は入っています）：` + e.message; }
    finally { $('btn-import').disabled = false; loadHub(); }
  };
  $('tools').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    b.disabled = true;
    const r = await send({ type: 'hubStatus', sync: true }).catch((x) => ({ ok: false, error: x.message }));
    b.textContent = r && r.ok ? ((r.synced || []).join('。') || 'つながっています') : 'つなげません：' + (r && r.error);
    setTimeout(loadTools, 800);
  });
  // 各ツールの設定（1つにまとめた「営業オート」の中だけ：同じ画面の中に各ツールの設定画面を出す）
  if (location.pathname.startsWith('/manager/')) {
    $('settings-card').hidden = false;
    $('settings-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-frame]');
      if (!b) return;
      document.querySelectorAll('#settings-tabs button').forEach((x) => x.classList.toggle('pri', x === b));
      const f = $('settings-frame');
      if (b.dataset.frame === 'list') { f.hidden = true; $('settings-list').hidden = false; return; }
      $('settings-list').hidden = true;
      f.hidden = false;
      f.src = '/' + b.dataset.frame;
    });
    $('btn-openList').onclick = () => chrome.tabs.create({ url: '/list/app.html' });
  }
  $('btn-stop').onclick = async () => { await send({ type: 'stop' }); renderJob(); };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.mgr_job || ch.mgr_log)) renderJob(); });
  renderJob();
  loadTools();
  if ($('hubUrl').value && $('hubToken').value) loadHub(); else $('ankens').textContent = '下の「つなぎ先」に統合ブックの URL と合言葉を入れてください。';
  setInterval(() => { if (document.visibilityState === 'visible') { loadTools(); if ($('hubUrl').value) loadHub(); } }, 60000);
});
// alert は使わず、記録の先頭に出す（画面が止まらないように）

function alertMsg(t) { $('job').innerHTML = `<div class="warn">${esc(t)}</div>` + $('job').innerHTML; }

// ---------- デバッグ情報 ----------
async function dbgText() {
  const { mgr_debug: d, mgr_job: job, mgr_log: logs } = await chrome.storage.local.get(['mgr_debug', 'mgr_job', 'mgr_log']);
  const t = (x) => new Date(x).toLocaleString('ja-JP');
  const lines = ['営業オート管理 デバッグ情報 ' + t(Date.now()) + '　' + (chrome.runtime.getManifest().bundleVersion ? '営業オート v' + chrome.runtime.getManifest().bundleVersion + '（管理 v' + chrome.runtime.getManifest().version + '）' : 'v' + chrome.runtime.getManifest().version), '', '■ いまの指示', JSON.stringify(job || null, null, 1), '', '■ 記録（新しい順・50件）'];
  (logs || []).slice(0, 50).forEach((l) => lines.push(t(l.at) + (l.warn ? ' ！' : '　') + l.text));
  lines.push('', '■ 統合ブック・ツールへの指示と返事（新しい順）');
  (d || []).slice().reverse().forEach((e) => lines.push(t(e.at) + ' [' + e.kind + '] ' + JSON.stringify(e.data).slice(0, 1500)));
  return lines.join('\n');
}
document.addEventListener('DOMContentLoaded', () => {
  const box = document.getElementById('dbg');
  if (!box) return;
  box.addEventListener('toggle', async () => { if (box.open) document.getElementById('dbgPre').textContent = (await dbgText()).slice(0, 200000); });
  document.getElementById('btn-dbgCopy').onclick = async () => { await navigator.clipboard.writeText(await dbgText()); document.getElementById('dbgMsg').textContent = 'コピーしました'; };
  document.getElementById('btn-dbgSave').onclick = async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([await dbgText()], { type: 'text/plain' }));
    a.download = 'eigyo-auto-debug-' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.txt';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    document.getElementById('dbgMsg').textContent = '保存しました';
  };
  document.getElementById('btn-dbgClear').onclick = async () => { await chrome.storage.local.set({ mgr_debug: [] }); document.getElementById('dbgPre').textContent = ''; document.getElementById('dbgMsg').textContent = '消しました'; };
});

// 案件管理（v2.11）：案件×リストごとの「確認済み（有効な営業対象）」などの件数
function renderCases(r) {
  const c = r.firstCounts || {}, rows = r.cases || [];
  const auto = r.autoPipe ? '<span class="ok">通しの自動：オン</span>' : '<span class="mut">通しの自動：オフ（統合ブックに流すだけ。確認・記載・送付は各ツールの画面で）</span>';
  const head = r.first === false ? '<div class="warn">統合ブックの設定で「一次確認（全件ナビ）を使う」が「いいえ」です（一次確認なしで流します）</div>' : '';
  const n = (x) => Number(x || 0).toLocaleString();
  $('cases').innerHTML = head + `<div>${auto}　全体：確認済み <b>${n(c.ok)}</b>社・一次確認まだ ${n(c.unchecked)}・確認中 ${n(c.checking)}・1か月待ち ${n(c.wait)}${c.nextBack ? '（次の戻り日 ' + esc(c.nextBack) + '）' : ''}・対応できない ${n(c.ng)}・判定不可 ${n(c.unknown)}</div>` +
    (rows.length ? `<table><tr><th>案件</th><th>リスト</th><th>会社</th><th>確認済み<br><small>有効な営業対象</small></th><th>一次確認まだ</th><th>確認中</th><th>1か月待ち</th><th>次の戻り日</th><th>対応できない</th><th>判定不可</th><th>流し中</th><th>送付済み</th><th>最後の送付</th><th>次の回</th></tr>` +
      rows.map((x) => `<tr><td>${esc(x.anken)}</td><td>${esc(x.list)}</td><td>${n(x.total)}</td><td class="ok"><b>${n(x.ok)}</b></td><td>${n(x.unchecked)}</td><td>${n(x.checking)}</td><td>${n(x.wait)}</td><td>${esc(x.nextBack || '')}</td><td>${n(x.ng)}</td><td>${n(x.unknown)}</td><td>${n(x.flowing)}</td><td>${n(x.sent)}</td><td>${esc(x.lastSent || '')}</td><td>${x.nextRound ? n(x.nextRound) + '社' : ''}</td></tr>`).join('') + '</table>' : '<div>まだ会社がありません。</div>');
}
document.addEventListener('DOMContentLoaded', () => {
  const b = document.getElementById('btn-first');
  if (b) b.addEventListener('click', async () => {
    b.disabled = true;
    const x = await send({ type: 'firstNow' }).catch((e) => ({ ok: false, error: e.message }));
    b.disabled = false;
    $('cases').insertAdjacentHTML('afterbegin', `<div class="${x && x.ok ? 'ok' : 'warn'}">${x && x.ok ? 'OFZA照合ツールで一次確認を始めました（数分ごとに件数が変わります）' : '一次確認を始められません：' + esc(x && x.error)}</div>`);
  });
});
