// 画面の動き
'use strict';
const $ = (id) => document.getElementById(id);

const state = {
  mode: 'check', src: 'paste', running: false, stop: false,
  items: [], results: [], plans: [], phase: '', done: 0,
  sheet: null,   // {title, name, headerRow, spreadsheet, grid, rowNumbers, mapping, key, skipped}
  paste: null,   // {grid, mapping, key}（タブ区切りで貼ったとき）
  written: new Set(),
  awaitingConfirm: false, finished: false, sheetWrite: '',
};
let settings = null;

// ------------------------------------------------------------------ 画面の切り替え
function showView(v) {
  $('viewMain').classList.toggle('hidden', v !== 'main');
  $('viewSettings').classList.toggle('hidden', v !== 'settings');
  $('btnBack').classList.toggle('hidden', v !== 'settings');
  $('btnSettings').classList.toggle('hidden', v === 'settings');
}
$('btnSettings').onclick = () => { if (!state.running) { fillSettingsForm(); renderDiagCreate(); showView('settings'); } };
$('btnBack').onclick = () => showView('main');

for (const b of document.querySelectorAll('.tab')) {
  b.onclick = () => {
    if (state.running) return;
    state.mode = b.dataset.mode;
    resetResults();
    if (state.src === 'sheet') { renderWriteCols(); state.sheet = null; $('sheetMap').classList.add('hidden'); }
    render();
  };
}
for (const r of document.querySelectorAll('input[name=src]')) {
  r.onchange = () => {
    if (state.running) return;
    state.src = r.value;
    resetResults();
    if (state.src === 'sheet') { renderWriteCols(); loadSheetList(); }
    render();
    renderFixed();
  };
}

function resetResults() {
  Object.assign(state, {items: [], results: [], plans: [], phase: '', done: 0, awaitingConfirm: false, finished: false, sheetWrite: '', written: new Set(), fixedChecked: 0, fixedHeld: 0, speed: '', runId: '', resumable: 0, excluded: new Set()});
  $('onlyDone').checked = false;
  $('runMsg').textContent = '';
}

// ------------------------------------------------------------------ 設定
function fillSettingsForm() {
  renderTodoState();
  renderHistState();
  const f = $('settingsForm');
  for (const [k, v] of Object.entries(settings)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  }
  for (const [k, v] of Object.entries(settings.fixed_cols || {})) if (f.elements['fc_' + k]) f.elements['fc_' + k].value = v;
  for (const [k, v] of Object.entries(settings.fixed_expect || {})) if (f.elements['fe_' + k]) f.elements['fe_' + k].value = v;
  renderGasUrlMsg();
}
function formSettings() {
  const f = $('settingsForm'), out = {fixed_cols: {...settings.fixed_cols}, fixed_expect: {...settings.fixed_expect}};
  for (const el of f.elements) {
    if (!el.name) continue;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.name.startsWith('fc_')) out.fixed_cols[el.name.slice(3)] = v;
    else if (el.name.startsWith('fe_')) out.fixed_expect[el.name.slice(3)] = v;
    else out[el.name] = v;
  }
  return out;
}
$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fs = formSettings();
  if (histMatrix) fs.history_fields = readHistMatrix();
  settings = await saveSettings({...settings, ...fs, record_field: fs.affiliation !== settings.affiliation ? '' : settings.record_field});
  renderHistState();
  fillFieldOptions(KNOWN_FIELDS); updateRecPreview();
  $('ssUrl').value = settings.gas_spreadsheet || '';
  const p = settingsProblems(settings, true);
  $('settingsMsg').textContent = p.length ? p.join('\n') : '';
  $('savedMark').classList.remove('hidden');
  setTimeout(() => { $('savedMark').classList.add('hidden'); if (!p.length) showView('main'); }, 800);
  render();
  refreshConn();
  renderFixed();
});
// v1.5.28：ウェブアプリの URL の欄に、スクリプト ID やスプレッドシートの URL が入っていたら、その場で知らせる
function renderGasUrlMsg() {
  const el = document.querySelector('[name=gas_url]'); if (!el) return;
  const bad = gasUrlProblem(normalizeGasUrl(el.value));
  $('gasUrlMsg').textContent = bad; $('gasUrlMsg').classList.toggle('hidden', !bad);
}
document.querySelector('[name=gas_url]').addEventListener('input', renderGasUrlMsg);
$('btnGasTest').onclick = async () => {
  $('gasTestMsg').textContent = '確認しています…';
  try {
    const s = {...settings, ...formSettings()};
    const id = extractSpreadsheetId(s.gas_spreadsheet);
    if (s.gas_spreadsheet && !id) { $('gasTestMsg').textContent = 'スプレッドシートの URL（または ID）の形が正しくありません'; return; }
    const j = await gasCall(s, {action: 'ping', ...(id ? {spreadsheetId: id} : {})});
    if (!j.scriptVersion || j.scriptVersion < GAS_VERSION) { $('gasTestMsg').textContent = `つながりましたが、スクリプトが古い版です。「スクリプトをコピー」で写した中身に貼り直し、「デプロイを管理」→ 新バージョンでデプロイしてください`; return; }
    $('gasTestMsg').textContent = `接続できました：「${j.title}」（シート ${j.sheets.length} 枚）`;
  } catch (e) { $('gasTestMsg').textContent = e.message; }
};
// ------------------------------------------------------------------ ToDo タブの読み取りを設定する（v1.5.2）
// OFZA のタブに、通信を書き留める仕掛けを入れる → 人が ToDo のある顧客の「ToDo」タブを押す → そのときの通信と画面の顧客 ID からひな形を作る
const TODO_HOOK = () => {
  if (!window.__ofzaCapOn) {
    window.__ofzaCapOn = true; window.__ofzaCap = [];
    const keep = (e) => { window.__ofzaCap.push(e); if (window.__ofzaCap.length > 60) window.__ofzaCap.shift(); };
    const of = window.fetch;
    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      const body = init && typeof init.body === 'string' ? init.body : '';
      const r = await of.apply(this, arguments);
      try { const t = await r.clone().text(); keep({url: new URL(url, location.href).href, method, body, status: r.status, text: t.slice(0, 50000), at: Date.now()}); } catch (e) {}
      return r;
    };
    const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { try { this.__cap = {method: String(m).toUpperCase(), url: new URL(u, location.href).href}; } catch (e) {} return oo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function (b) {
      const c = this.__cap;
      if (c) { c.body = typeof b === 'string' ? b : ''; this.addEventListener('loadend', () => { try { keep({...c, status: this.status, text: String(this.responseText || '').slice(0, 50000), at: Date.now()}); } catch (e) {} }); }
      return os.apply(this, arguments);
    };
  }
  window.__ofzaCapFrom = Date.now();
  return true;
};
const TODO_READ = () => ({cap: (window.__ofzaCap || []).filter(e => e.at >= (window.__ofzaCapFrom || 0)), text: document.body ? document.body.innerText.slice(0, 30000) : ''});
let todoPick = null;
function renderTodoState() {
  const t = settings && settings.todo_api;
  $('todoApiState').textContent = !t ? 'ToDo タブの読み取り：未設定（検索結果に入っている ToDo の情報だけで確かめています。設定してください）'
    : t.dateKey ? `ToDo タブの読み取り：設定済み（${t.method} ${t.url}・予定日の項目「${t.dateKey}」${t.learned ? '・' + t.learned : ''}）`
    : `⚠ ToDo タブの読み取り：予定日の項目をまだ覚えていません。「ToDo タブの読み取りを設定する」をもう一度行ってください（v1.5.7 から、画面の ToDo の日時と同じ項目だけを見ます）`;
}
$('btnTodoLearn').onclick = async () => {
  todoPick = null; $('todoLearnUse').classList.add('hidden'); $('todoLearnOut').innerHTML = '';
  const msg = (t) => { $('todoLearnMsg').textContent = t; };
  const s = {...settings, ...formSettings()};
  let tab;
  try { tab = await new Ofza(s).findTab(); } catch (e) {}
  if (!tab) return msg('OFZA のタブが見つかりません。同じブラウザーで OFZA を開いてログインしてから、もう一度押してください');
  try { await chrome.scripting.executeScript({target: {tabId: tab.id}, world: 'MAIN', func: TODO_HOOK}); }
  catch (e) { return msg('OFZA のタブで準備できませんでした：' + e.message); }
  msg('OFZA のタブで、ToDo が入っている顧客を開き、右側の「ToDo」タブを押してください（90 秒待ちます）。\n反応が無いときは、顧客を開き直してからもう一度「ToDo」タブを押してください。');
  let last = null;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 1500));
    let r;
    try { [r] = await chrome.scripting.executeScript({target: {tabId: tab.id}, world: 'MAIN', func: TODO_READ}); } catch (e) { continue; }
    const p = todoCapturePick(r.result.cap, r.result.text, s.ofza_base);
    last = p;
    if (!p.ok) continue;
    todoPick = p;
    const ti = todoInfo([p.data || {}], new Date(), {all: true, dateKey: p.dateKey});
    $('todoLearnOut').innerHTML = tableHtml(['項目', '内容'], [
      ['画面の顧客 ID', p.id],
      ['ToDo タブの通信', `${p.tpl.method} ${p.tpl.url}${p.tpl.body ? '　' + p.tpl.body : ''}`],
      ['予定日の項目（画面の日時と同じ値の項目）', p.dateKey || '⚠ 見つかりません（画面に ToDo の日時が出ている顧客で、もう一度やり直してください）'],
      ['当日以降の ToDo（止める）', ti.future.map(f => `${f.path}=${f.text}`).join('、') || 'なし'],
      ['当日より前の ToDo（止めない）', ti.past.map(f => `${f.path}=${f.text}`).join('、') || 'なし'],
    ]);
    msg(`顧客 ID ${p.id} の ToDo タブの通信が見つかりました。画面の ToDo と同じ日時が出ているか確かめて、「これを使う」を押してください。`);
    $('todoLearnUse').classList.remove('hidden');
    return;
  }
  msg((last && last.reason) || 'ToDo タブの通信が見つかりませんでした。もう一度押してやり直してください');
};
$('btnTodoUse').onclick = async () => {
  if (!todoPick) return;
  settings = await saveSettings({...settings, ...formSettings(), todo_api: {...todoPick.tpl, learned: `顧客 ID ${todoPick.id} で設定（${new Date().toLocaleString('ja-JP')}）`}});
  $('todoLearnUse').classList.add('hidden'); $('todoLearnMsg').textContent = 'ToDo タブの読み取りを設定しました。'; renderTodoState();
};
$('btnTodoClear').onclick = async () => {
  settings = await saveSettings({...settings, ...formSettings(), todo_api: null});
  $('todoLearnMsg').textContent = 'ToDo タブの読み取りの設定を消しました。'; renderTodoState();
};

// ------------------------------------------------------------------ 記録を探す欄（v1.5.3）
const HIST_KINDS = [['sent', '送付'], ['screen', '画面誘導'], ['meeting', 'Zoom・商談'], ['inquiry', '問い合わせ']];
let histMatrix = false;   // 表を出していれば、設定の保存のときにその選択を保存する
function renderHistState() {
  const hf = settings && settings.history_fields;
  if (!hf) { $('histState').textContent = '今は自動：全部の備考（名前に 備考・情報・課・メモ・記録・履歴・問い合わせ が付く欄）と顧客の Memo を、どの種類でも見ます'; return; }
  $('histState').textContent = HIST_KINDS.map(([k, l]) => `${l}：${(hf[k] || []).length ? hf[k].join('、') : '（どの欄も見ない＝この記録は確かめません）'}`).join('\n');
}
$('btnHistLoad').onclick = async () => {
  $('histState').textContent = 'OFZA から欄を読み込んでいます…';
  try {
    const s = {...settings, ...formSettings()};
    const o = new Ofza(s);
    if (!(await o.findTab())) throw new Error('OFZA のタブが見つかりません。OFZA を開いてログインしてから押してください');
    const cols = Object.keys(await o.columns());
    const auto = new Set([...memoFieldNames(Object.fromEntries(cols.map(c => [c, c])), {...s, history_fields: null}), 'Memo']);
    const memoLike = cols.filter(c => auto.has(c)), others = cols.filter(c => !auto.has(c));
    const cur = settings.history_fields;
    const checked = (k, f) => cur ? (cur[k] || []).includes(f) : auto.has(f);
    const row = (f, label) => `<tr><td>${escH(label || f)}</td>${HIST_KINDS.map(([k]) => `<td style="text-align:center"><input type="checkbox" class="histcb" data-k="${k}" data-f="${escH(f)}"${checked(k, f) ? ' checked' : ''}></td>`).join('')}</tr>`;
    const head = `<thead><tr><th>欄</th>${HIST_KINDS.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>`;
    $('histOut').innerHTML = `<table>${head}<tbody>${[...memoLike.map(f => row(f)), row('Memo', 'Memo（顧客の Memo タブ）')].join('')}</tbody></table>` +
      (others.length ? `<details><summary>ほかの欄（${others.length}）</summary><table>${head}<tbody>${others.map(f => row(f)).join('')}</tbody></table></details>` : '');
    histMatrix = true;
    $('histState').textContent = 'チェックを付けた欄から、その種類の記録を探します。選んだら「設定を保存」を押してください。';
  } catch (e) { $('histState').textContent = e.message; }
};
function readHistMatrix() {
  const out = Object.fromEntries(HIST_KINDS.map(([k]) => [k, []]));
  for (const cb of document.querySelectorAll('#histOut .histcb')) if (cb.checked) out[cb.dataset.k].push(cb.dataset.f);
  return out;
}
$('btnHistAuto').onclick = async () => {
  settings = await saveSettings({...settings, ...formSettings(), history_fields: null});
  histMatrix = false; $('histOut').innerHTML = ''; renderHistState();
};

const GAS_VERSION = 3;   // v1.5.0 はスクリプト第3版が必要（手動の読み込みも含む）
// 対象ブックの見出しを確かめる（読むだけ。何も書かない）
$('btnFixedTest').onclick = async () => {
  $('fixedTestMsg').textContent = '確かめています…'; $('fixedTestOut').innerHTML = '';
  try {
    const s = {...settings, ...formSettings()};
    s.fixed_cols = {...DEFAULT_SETTINGS.fixed_cols, ...s.fixed_cols}; s.fixed_expect = {...DEFAULT_SETTINGS.fixed_expect, ...s.fixed_expect};
    const p = fixedProblems(s); if (p.length) { $('fixedTestMsg').textContent = p.join('\n'); return; }
    const j = await gasCall(s, {action: 'fixedRead', ...fixedBase(s), read: fixedReadLetters(s), expect: fixedExpect(s)});
    if (!j.scriptVersion || j.scriptVersion < GAS_VERSION) { $('fixedTestMsg').textContent = 'スクリプトが古い版です。「スクリプトをコピー」で写した第3版に貼り直し、「デプロイを管理」→ 新バージョンでデプロイしてください'; return; }
    const views = (j.rows || []).map(r => fixedRowView(s, r));
    const det = fixedDetect(views);
    const label = {company: '会社名', url: '公式URL', phone: '登録番号（電話）', caseId: '案件ID', bm: 'OFZA確認', af: '照合結果・OFZA ID', status: '登録状況', at: '準備確認日時', target: '対象外の表示'};
    const rows = FIXED_COL_KEYS.map(k => [label[k], s.fixed_cols[k], j.headers[s.fixed_cols[k]] || '（空）', s.fixed_expect[k] || '（確かめない）']);
    $('fixedTestOut').innerHTML = tableHtml(['役割', '列', `${s.fixed_header_row} 行目の見出し`, '想定の言葉'], rows);
    $('fixedTestMsg').textContent = (j.headerProblems.length ? '⚠ 見出しが想定と違います（このままでは何も書きません）：\n' + j.headerProblems.join('\n') + '\n' : '見出しは想定どおりです。') +
      `「${j.title}」の「${j.sheet}」：データ ${views.length} 行、未処理 ${det.pending.length + det.preHeld.length} 行。` +
      (j.doneCol ? `「OFZA記載完了」は ${j.doneCol} 列にあります。` : j.doneProblem ? '⚠ ' + j.doneProblem : '「OFZA記載完了」の列はまだありません（最初にチェックを付けるときに CA 列に作ります）。');
  } catch (e) { $('fixedTestMsg').textContent = e.message; }
};
async function gasCodeText() { return (await fetch(chrome.runtime.getURL('gas/Code.gs'))).text(); }
$('btnCopyGas').onclick = async () => {
  const code = await gasCodeText();
  $('gasCode').value = code; $('gasCode').classList.remove('hidden');
  try { await navigator.clipboard.writeText(code); $('copyGasMsg').textContent = 'コピーしました。Apps Script に貼り付けてください'; }
  catch (e) { $('gasCode').select(); $('copyGasMsg').textContent = '下の枠を全部選んでコピーしてください（Ctrl+C）'; }
};

// ------------------------------------------------------------------ OFZA の接続状態
async function refreshConn() {
  const el = $('connState');
  try {
    const o = new Ofza(settings);
    const tab = await o.findTab();
    if (!tab) { el.innerHTML = '<span class="dot off"></span>OFZA：タブが開いていません'; return false; }
    const ok = await o.loggedIn();
    el.innerHTML = ok ? '<span class="dot on"></span>OFZA：ログイン済み' : '<span class="dot off"></span>OFZA：未ログイン';
    return ok;
  } catch (e) { el.innerHTML = '<span class="dot off"></span>OFZA：確認できません'; return false; }
}
$('btnLogin').onclick = async () => {
  try { await new Ofza(settings).openTab(true); } catch (e) { $('runMsg').textContent = e.message; }
  setTimeout(refreshConn, 1500);
};
setInterval(() => { if (!state.running) refreshConn(); }, 15000);

// ------------------------------------------------------------------ 列分け（貼り付け・シート共通）
let colmaps = {};
chrome.storage.local.get('colmaps').then(r => { colmaps = r.colmaps || {}; });
const saveColmap = (key, mapping) => { colmaps[key] = {map: mapping.map, hasHeader: mapping.hasHeader}; chrome.storage.local.set({colmaps}); };
function storedMapping(grid, key, width, hasHeader) {
  const m = colmaps[key];
  return m && m.map.length === width && m.hasHeader === hasHeader ? {hasHeader, width, map: m.map.slice()} : null;
}
const FIELD_LABEL = Object.fromEntries(FIELD_DEFS);
// 列分けの表：1行目に各列の意味を選ぶ欄、その下に見出しと先頭の数行
function renderMap(box, grid, mapping, opts) {
  box.textContent = '';
  box.classList.remove('hidden');
  const top = document.createElement('div'); top.className = 'maptop';
  if (opts.headerToggle) {
    const lb = document.createElement('label'); lb.className = 'check'; lb.style.margin = '0';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = mapping.hasHeader; cb.id = opts.id + 'Header';
    cb.onchange = () => opts.onHeader(cb.checked);
    lb.append(cb, document.createTextNode(' 1行目は見出し'));
    top.appendChild(lb);
  }
  const info = document.createElement('span'); info.id = opts.id + 'Info';
  top.appendChild(info);
  box.appendChild(top);
  const tbl = document.createElement('table');
  const trSel = document.createElement('tr');
  for (let i = 0; i < mapping.width; i++) {
    const th = document.createElement('th');
    const sel = document.createElement('select'); sel.dataset.col = i;
    for (const [v, l] of FIELD_DEFS) { const o = document.createElement('option'); o.value = v; o.textContent = l; sel.appendChild(o); }
    sel.value = mapping.map[i] || 'ignore';
    sel.classList.toggle('on', sel.value !== 'ignore');
    sel.onchange = () => { mapping.map[i] = sel.value; opts.onChange(); };
    th.appendChild(sel); trSel.appendChild(th);
  }
  tbl.appendChild(trSel);
  const {problems, dup} = mappingProblems(mapping);
  trSel.querySelectorAll('select').forEach(x => { if (dup.includes(x.value)) x.classList.add('bad'); });
  const colName = (i) => String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1);
  // 見出し（無ければ 列A・列B…）＋先頭10行
  const rows = mapping.hasHeader ? grid.slice(0, 11) : [Array.from({length: mapping.width}, (_, i) => `列${colName(i)}`)].concat(grid.slice(0, 10));
  rows.forEach((r, ri) => {
    const tr = document.createElement('tr'); if (ri === 0) tr.className = 'head';
    for (let i = 0; i < mapping.width; i++) { const td = document.createElement('td'); td.textContent = String(r[i] ?? '').replace(/\n/g, ' '); td.title = td.textContent; tr.appendChild(td); }
    tbl.appendChild(tr);
  });
  box.appendChild(tbl);
  const {items, skipped} = itemsFromGrid(grid, mapping, opts.rowNumbers);
  const cnt = (f) => items.filter(it => it[f]).length;
  const has = (f) => mapping.map.includes(f);
  const parts = [`${items.length} 社を読み込みます`];
  for (const f of ['company', 'yago', 'rep', 'phone', 'url', 'url2', 'lp', 'date', 'address']) if (has(f)) parts.push(`${FIELD_LABEL[f].replace(/（.*）/, '')} ${cnt(f)}`);
  info.textContent = parts.join('　');
  if (skipped.length) info.appendChild(document.createTextNode(`　読み飛ばした行 ${skipped.length}（会社名・電話・URL がどれも無い行）`));
  const assign = mapping.map.map((f, i) => (f !== 'ignore' ? `${FIELD_LABEL[f].replace(/（.*）/, '')}＝${mapping.hasHeader && String(grid[0][i] || '').trim() ? String(grid[0][i]).trim() : '列' + colName(i)}` : '')).filter(Boolean);
  const as = document.createElement('div'); as.className = 'assign'; as.textContent = '列の割り当て：' + (assign.join('／') || 'なし'); box.insertBefore(as, tbl);
  for (const p of problems) { const w = document.createElement('div'); w.className = 'warn'; w.textContent = '⚠ ' + p + '（このままでは実行できません）'; box.insertBefore(w, tbl); }
  const noPhone = items.filter(it => digits(it.phone).length < 9).length;
  if (noPhone && items.length) info.appendChild(document.createTextNode(`　電話番号のない ${noPhone} 社は、URL があれば公式サイトから探します`));
  return items;
}

// ------------------------------------------------------------------ 一覧を貼る
let pasteTimer = null;
function refreshPaste() {
  const text = $('list').value;
  const box = $('pasteMap');
  if (!text.includes('\t')) {
    // 列に分かれていない（URL だけ・1列だけなど）
    state.paste = null; box.classList.add('hidden');
    const {items, skipped} = parseList(text);
    const noPhone = items.filter(i => digits(i.phone).length < 9).length;
    $('parseInfo').textContent = items.length ? `${items.length} 社（列に分かれていない一覧として読みました）` + (noPhone ? `　電話番号のない ${noPhone} 社は、URL があれば公式サイトから番号・代表者を探します` : '') + (skipped.length ? `　読めない行 ${skipped.length}` : '') : '';
    return;
  }
  $('parseInfo').textContent = '';
  const grid = parseTSV(text);
  const guess = guessMapping(grid);
  const width = guess.width;
  const sig = width + ':' + (grid[0] || []).join('\t');
  if (state.paste && state.paste.sig !== sig) state.paste.forcedHeader = undefined;   // 別の一覧を貼ったら見出しの指定は戻す
  let mapping = (state.paste && state.paste.width === width && state.paste.forcedHeader !== undefined)
    ? (storedMapping(grid, mappingKey(grid, state.paste.forcedHeader), width, state.paste.forcedHeader) || guessMapping(grid, state.paste.forcedHeader))
    : (storedMapping(grid, mappingKey(grid, guess.hasHeader), width, guess.hasHeader) || guess);
  const forcedHeader = state.paste && state.paste.width === width ? state.paste.forcedHeader : undefined;
  state.paste = {grid, mapping, width, forcedHeader, sig};
  const draw = () => renderMap(box, grid, mapping, {
    id: 'paste', headerToggle: true,
    onHeader: (h) => { state.paste.forcedHeader = h; mapping = storedMapping(grid, mappingKey(grid, h), width, h) || guessMapping(grid, h); state.paste.mapping = mapping; draw(); },
    onChange: () => { saveColmap(mappingKey(grid, mapping.hasHeader), mapping); draw(); },
  });
  draw();
}
$('list').addEventListener('input', () => { clearTimeout(pasteTimer); pasteTimer = setTimeout(refreshPaste, 250); });

// ------------------------------------------------------------------ スプレッドシート
function sheetPayload(extra) {
  const ss = $('ssUrl').value.trim();
  const id = extractSpreadsheetId(ss);
  if (ss && !id) throw new Error('スプレッドシートの URL（または ID）の形が正しくありません（…/spreadsheets/d/〇〇/edit の形の URL を貼ってください）');
  return {...extra, ...(id ? {spreadsheetId: id} : {})};
}
async function sheetCall(payload) {
  const j = await gasCall(settings, sheetPayload(payload));
  if (!j.scriptVersion || j.scriptVersion < GAS_VERSION) throw new Error('スプレッドシート側のスクリプトが古い版です。設定 →「スプレッドシート連携」の「スクリプトをコピー」で写した中身に貼り直し、「デプロイを管理」→ 新バージョンでデプロイしてください');
  return j;
}
async function loadSheetList() {
  const sel = $('sheetSel');
  $('sheetNotSet').classList.toggle('hidden', !!settings.gas_url);
  if (!settings.gas_url) { sel.innerHTML = '<option value="">（未設定）</option>'; return; }
  try {
    $('sheetInfo').textContent = 'シートの一覧を読み込んでいます…';
    const j = await sheetCall({action: 'sheets'});
    const cur = sel.value || settings.gas_sheet || '';
    sel.innerHTML = '';
    for (const n of j.sheets) { const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); }
    if (cur && j.sheets.includes(cur)) sel.value = cur;
    $('sheetInfo').textContent = `「${j.title}」につながりました。シートを選んで「シートを読み込む」を押してください`;
  } catch (e) { sel.innerHTML = '<option value="">（読み込めません）</option>'; $('sheetInfo').textContent = e.message; }
}
$('btnSheetList').onclick = () => loadSheetList();
$('ssUrl').addEventListener('change', async () => { settings = await saveSettings({...settings, gas_spreadsheet: $('ssUrl').value.trim()}); if ($('settingsForm').elements.gas_spreadsheet) $('settingsForm').elements.gas_spreadsheet.value = settings.gas_spreadsheet; state.sheet = null; $('sheetMap').classList.add('hidden'); loadSheetList(); });
$('sheetSel').addEventListener('change', () => { state.sheet = null; $('sheetMap').classList.add('hidden'); });
const resultColName = () => (state.mode === 'check' ? 'OFZA照合' : 'OFZA記録');
async function loadSheetRows() {
  const name = $('sheetSel').value;
  const headerRow = Math.max(1, parseInt($('sheetHeaderRow').value, 10) || 1);
  const from = parseInt($('sheetFrom').value, 10) || '', to = parseInt($('sheetTo').value, 10) || '';
  if (from && from <= headerRow) throw new Error('「読む行」の開始は、見出しの行より下にしてください');
  if (from && to && to < from) throw new Error('「読む行」の終了が開始より前になっています');
  $('sheetInfo').textContent = 'シートを読み込んでいます…';
  await sheetCall({action: 'ping'});   // 先にスクリプトの版を確かめる（古い版なら読み込みも始めない）
  const j = await sheetCall({action: 'read', sheet: name, headerRow, startRow: from, endRow: to});
  if (!j.header.some(h => String(h).trim())) throw new Error(`シート「${j.sheet}」の ${headerRow} 行目に見出しがありません（「見出しの行」を確認してください）`);
  let rows = j.rows;
  const skipCol = j.header.indexOf(resultColName());
  let skippedDone = 0;
  if ($('sheetSkipDone').checked && skipCol >= 0) { const before = rows.length; rows = rows.filter(r => !String(r.cells[skipCol] || '').trim()); skippedDone = before - rows.length; }
  // 結果の列（OFZA照合 など）は一覧の列として使わない
  const width = j.header.length;
  const grid = [j.header, ...rows.map(r => Array.from({length: width}, (_, i) => r.cells[i] ?? ''))];
  const rowNumbers = [headerRow, ...rows.map(r => r.row)];
  const key = 'sheet:' + mappingKey(grid, true);
  let mapping = storedMapping(grid, key, width, true) || guessMapping(grid, true);
  mapping.map = mapping.map.map((f, i) => (/^(OFZA|サイトから読んだ)/.test(String(j.header[i])) ? 'ignore' : f));
  state.sheet = {title: j.title, name: j.sheet, headerRow, spreadsheetId: extractSpreadsheetId($('ssUrl').value), grid, rowNumbers, mapping, key, skippedDone};
  settings = await saveSettings({...settings, gas_sheet: j.sheet});
  const draw = () => renderMap($('sheetMap'), grid, mapping, {id: 'sheet', rowNumbers, onChange: () => { saveColmap(key, mapping); draw(); }});
  const items = draw();
  $('sheetInfo').textContent = `「${j.title}」の「${j.sheet}」から ${rows.length} 行を読みました` + (skippedDone ? `（結果が書いてある ${skippedDone} 行は飛ばしました）` : '') + (from || to ? `（${from || headerRow + 1}〜${to || '最後'} 行目）` : '');
  return items;
}
$('btnSheetLoad').onclick = async () => {
  try { await loadSheetRows(); $('runMsg').textContent = ''; }
  catch (e) { $('runMsg').textContent = e.message; $('sheetInfo').textContent = ''; }
};

// 書き戻す列
const CHECK_COLS = [
  ['OFZA照合', (r) => (r.reason && r.reason !== r.label ? `${r.label}（${r.reason}）` : r.label)],
  ['OFZA照合の詳細', (r) => r.detail || ''],
  ['OFZA照合日時', (r, now) => now],
  ['サイトから読んだ会社名', (r) => r.found_name || ''],
  ['サイトから読んだ電話番号', (r) => r.found_phone || ''],
  ['OFZA登録ID', (r) => (r.ofza_id ? String(r.ofza_id) : '')],
  ['OFZA詳細URL', (r) => r.ofza_url || ''],
  ['OFZA検索の記録', (r) => r.log || ''],
];
const RECORD_COLS = [
  ['OFZA記録', (r) => r.label],
  ['OFZA記録の詳細', (r) => r.detail || ''],
  ['OFZA記録日時', (r, now) => (r.kind === 'done' ? now : '')],
  ['OFZA記録の登録ID', (r) => (r.ofza_id ? String(r.ofza_id) : '')],
  ['OFZA記録の検索記録', (r) => r.log || ''],
];
function renderWriteCols() {
  const box = $('writeCols'); box.textContent = '';
  for (const [name] of (state.mode === 'check' ? CHECK_COLS : RECORD_COLS)) {
    const lb = document.createElement('label'); lb.className = 'check'; lb.style.margin = '0';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !settings.write_cols_off.includes(name);
    cb.disabled = name === resultColName();   // 判定の列は必ず書く（飛ばす行の目印になるため）
    if (cb.disabled) cb.checked = true;
    cb.onchange = async () => {
      const off = new Set(settings.write_cols_off);
      cb.checked ? off.delete(name) : off.add(name);
      settings = await saveSettings({...settings, write_cols_off: [...off]});
    };
    lb.append(cb, document.createTextNode(' ' + name));
    box.appendChild(lb);
  }
  $('sheetSkipLabel').textContent = `結果の列（${resultColName()}）に既に書いてある行は飛ばす`;
}
// 記録の前に手で外した行は、シートに結果を書かない（次に読み込んだときにまた出てくるように。v1.5.33）
function sheetResults() { return state.results.map(r => (r && r.excluded ? null : r)); }
// 終わった行を書き戻す（途中でも 20 社ごとに。final なら残り全部）
async function sheetFlush(final) {
  if (state.src === 'fixed') return fixedFlush(final);   // 固定モードは第3版（列の指定＋書いてよい列だけ）の経路だけを使う
  if (state.src !== 'sheet' || !state.sheet) return;
  const idx = pendingWriteIndexes(state.items, sheetResults(), state.written, final, 20);
  if (!idx.length) return;
  state.flushCalls = (state.flushCalls || []).concat([idx.map(i => state.items[i].row)]);   // 確認用（書き戻した行番号）
  const now = new Date().toLocaleString('ja-JP');
  const defs = (state.mode === 'check' ? CHECK_COLS : RECORD_COLS).filter(([name]) => name === resultColName() || !settings.write_cols_off.includes(name));
  const columns = {};
  for (const [name, fn] of defs) columns[name] = idx.map(i => ({row: state.items[i].row, value: fn(state.results[i], now)})).filter(x => x.value !== '');
  state.sheetWrite = 'スプレッドシートに書き戻しています…'; render();
  try {
    // 入力として使っている列の見出しは、書き込み禁止としてスクリプトにも伝える
    const protect = state.sheet.mapping.map.map((f, i) => (f !== 'ignore' ? String(state.sheet.grid[0][i] || '').trim() : '')).filter(Boolean);
    const j = await gasCall(settings, {action: 'write', sheet: state.sheet.name, headerRow: state.sheet.headerRow, ...(state.sheet.spreadsheetId ? {spreadsheetId: state.sheet.spreadsheetId} : {}), protect, columns});
    idx.forEach(i => state.written.add(i));
    state.sheetWrite = `スプレッドシート「${state.sheet.name}」に ${state.written.size} 社分の結果を書き戻しました（${j.written} マス）`;
  } catch (e) { state.sheetWrite = '書き戻せませんでした：' + e.message + '（結果は画面と CSV に残っています）'; }
  render();
}



// 固定ブックの記録：OFZA に書けた行（記載済み）だけに「OFZA記載完了」のチェックを付ける（20社ごと）
async function fixedFlush(final) {
  if (state.mode !== 'record') return;
  const idx = pendingWriteIndexes(state.items, sheetResults(), state.written, final, 20);
  if (!idx.length) return;
  const done = idx.filter(i => state.results[i].kind === 'done');
  state.flushCalls = (state.flushCalls || []).concat([done.map(i => state.items[i].row)]);
  if (!done.length) { idx.forEach(i => state.written.add(i)); return; }
  state.sheetWrite = 'スプレッドシートに「OFZA記載完了」のチェックを付けています…'; render();
  try {
    const j = await gasCall(settings, fixedDonePayload(settings, done.map(i => state.items[i])));
    if (!j.scriptVersion || j.scriptVersion < GAS_VERSION) throw new Error('スプレッドシート側のスクリプトが古い版です');
    const byRow = new Map((j.results || []).map(r => [Number(r.row), r]));
    for (const i of done) {
      const r = byRow.get(state.items[i].row);
      if (r && r.ok) { state.fixedChecked = (state.fixedChecked || 0) + 1; state.results[i].sheetNote = '「OFZA記載完了」にチェックを付けました'; }
      else { state.fixedHeld = (state.fixedHeld || 0) + 1; state.results[i].sheetNote = 'チェックを付けませんでした：' + ((r && r.reason) || '結果が返ってきませんでした'); }
    }
    idx.forEach(i => state.written.add(i));
    state.sheetWrite = `「OFZA記載完了」のチェック：${state.fixedChecked || 0} 行に付けました` + (state.fixedHeld ? `／付けなかった行 ${state.fixedHeld}（各行の詳細に理由）` : '') + (j.doneCreated ? `（「OFZA記載完了」の列を ${j.doneCol} 列に作りました）` : '');
  } catch (e) { state.sheetWrite = 'チェックを付けられませんでした：' + e.message + '（OFZA への記録は済んでいます。結果は画面と CSV に残っています）'; }
  render();
}

// ------------------------------------------------------------------ 対象ブック（固定）の状態
const KIND_LABEL = {transient: '一時的な失敗', offline: 'OFZA 未接続', identity: '行の確認', conflict: '既存の値'};
async function renderFixed() {
  if (!settings) return;
  $('srcFixedLabel').classList.toggle('hidden', !settings.fixed_mode);
  if (!settings.fixed_mode && state.src === 'fixed') { state.src = 'paste'; document.querySelector('input[name=src][value=paste]').checked = true; render(); }
  if (!settings.fixed_mode) return;
  $('fixedTarget').textContent = `対象：ブック ${settings.fixed_spreadsheet ? extractSpreadsheetId(settings.fixed_spreadsheet).slice(0, 10) + '…' : '（未設定）'}／シート「${settings.fixed_sheet}」／見出し ${settings.fixed_header_row} 行目・データ ${settings.fixed_data_row} 行目〜　自動処理：${settings.poll_enabled ? settings.poll_minutes + ' 分ごと（ブラウザーの起動時にも1回）' : 'オフ（「今すぐ自動処理を実行」で動かせます）'}`;
  const {fixed_status: st, fixed_running: run} = await chrome.storage.local.get(['fixed_status', 'fixed_running']);
  const box = $('fixedStatus'); box.textContent = '';
  const line = (text, cls) => { const d = document.createElement('div'); d.textContent = text; if (cls) d.className = cls; box.appendChild(d); return d; };
  if (run) line(`自動処理を実行中です${run.n ? `（${run.i}/${run.n}・${run.row} 行目）` : ''}`, 'progress');
  if (!st || !st.at) { line('まだ自動処理をしていません', 'hint'); return; }
  const trig = {alarm: '定期', startup: '起動時', manual: '手動'}[st.trigger] || '';
  line(`直近の自動処理：${new Date(st.at).toLocaleString('ja-JP')}${trig ? `（${trig}）` : ''}　${st.state === 'done' ? '終了' : st.state === 'offline' ? '保留（OFZA 未接続）' : st.state === 'error' ? '止まりました' : st.state}`);
  const chips = document.createElement('div'); chips.className = 'stat'; box.appendChild(chips);
  const chip = (t, c) => { const e = document.createElement('span'); e.className = 'chip ' + (c || ''); e.textContent = t; chips.appendChild(e); };
  chip(`検出 ${st.detected || 0}`); chip(`処理 ${st.processed || 0}`, 'ok'); chip(`保留 ${st.held || 0}`, st.held ? 'rv' : '');
  if (st.deferred) chip(`次回に回す ${st.deferred}`);
  const alerts = (st.holds || []).filter(h => h.alert);
  if (alerts.length) chip(`連続失敗 ${alerts.length}`, 'ex');
  if (st.message) line(st.message, st.state === 'error' || st.state === 'offline' ? 'msg' : 'hint');
  if (st.offlineStreak > 1) line(`OFZA に接続できない状態が ${st.offlineStreak} 回続いています。OFZA のタブを開いてログインしてください`, 'msg');
  if (st.lastSkip && st.lastSkip.at > st.at) line(`${new Date(st.lastSkip.at).toLocaleString('ja-JP')}：${st.lastSkip.reason}`, 'msg');
  if (alerts.length) line(`⚠ 連続失敗：${alerts.map(h => `${h.row} 行目「${h.company}」（${h.fails} 回）`).join('、')}。BM には書いていません。原因（サイト・通信など）を確かめてください`, 'msg');
  if ((st.holds || []).length) {
    const det = document.createElement('details'); det.open = alerts.length > 0 || st.holds.length <= 10;
    const sm = document.createElement('summary'); sm.textContent = `保留の一覧（${st.holds.length} 行・BM には書いていません。次回またやり直します）`; det.appendChild(sm);
    const tbl = document.createElement('table');
    tbl.innerHTML = '<thead><tr><th>行</th><th>会社名</th><th>案件ID</th><th>種類</th><th>理由</th><th>失敗回数</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const h of st.holds) {
      const tr = document.createElement('tr'); if (h.alert) tr.className = 'alert';
      for (const t of [h.row, h.company, h.caseId || '（なし）', '', h.reason, h.fails ? String(h.fails) : '']) { const td = document.createElement('td'); td.textContent = t ?? ''; tr.appendChild(td); }
      const b = document.createElement('span'); b.className = 'badge ' + (h.alert ? 'b-alert' : 'b-hold'); b.textContent = h.alert ? '連続失敗' : (KIND_LABEL[h.kind] || h.kind); tr.children[3].appendChild(b);
      tb.appendChild(tr);
    }
    tbl.appendChild(tb); det.appendChild(tbl); box.appendChild(det);
  }
  if ((st.recent || []).length) {
    const det = document.createElement('details');
    const sm = document.createElement('summary'); sm.textContent = `最近書き戻した行（${st.recent.length} 行）`; det.appendChild(sm);
    const tbl = document.createElement('table');
    tbl.innerHTML = '<thead><tr><th>日時</th><th>行</th><th>会社名</th><th>OFZA確認（BM）</th><th>行の確認</th></tr></thead>';
    const tb = document.createElement('tbody');
    for (const w of st.recent) { const tr = document.createElement('tr'); for (const t of [new Date(w.at).toLocaleString('ja-JP'), w.row, w.company, w.bm, w.akless ? 'AKなし・H／Iで確認' : '案件ID＋会社名']) { const td = document.createElement('td'); td.textContent = t ?? ''; tr.appendChild(td); } tb.appendChild(tr); }
    tbl.appendChild(tb); det.appendChild(tbl); box.appendChild(det);
  }
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.fixed_status || ch.fixed_running)) renderFixed(); });
async function pollNow() {
  $('pollNowMsg').textContent = '自動処理を実行しています…';
  try {
    const r = await chrome.runtime.sendMessage({target: 'background', type: 'poll-now'});
    $('pollNowMsg').textContent = !r ? '' : r.state === 'skipped' ? '実行中のためスキップしました' : r.state === 'off' ? '対象ブック固定モードがオフです' : r.state === 'done' ? `終わりました（処理 ${r.processed}・保留 ${r.held}）` : (r.message || r.state);
  } catch (e) { $('pollNowMsg').textContent = e.message; }
  renderFixed();
}
$('btnPollNow').onclick = pollNow;

// ------------------------------------------------------------------ 記録の書き込み先・内容
const KNOWN_FIELDS = ['情報', '備考【MV】', '備考【AP】', '備考【FS】', '備考【RF】', 'CS課'];
function fillFieldOptions(names) {
  const sel = $('recField');
  const cur = recordField(settings);
  sel.textContent = '';
  const list = Array.from(new Set([cur, ...names].filter(Boolean)));
  for (const n of list) { const o = document.createElement('option'); o.value = n; o.textContent = n + (n === AFFILIATIONS[settings.affiliation] ? '（所属の欄）' : ''); sel.appendChild(o); }
  if (!list.length) { const o = document.createElement('option'); o.value = ''; o.textContent = '（欄を選んでください）'; sel.appendChild(o); }
  sel.value = cur || list[0] || '';
}
// 画面の「日付」「位置」「内容」 ⇔ 保存する形（{日付} 入りの1行）
for (const [k, v] of Object.entries(DATE_FORMATS)) { const o = document.createElement('option'); o.value = k; o.textContent = '例 ' + v.label; $('recDateFmt').appendChild(o); }
function splitTemplate(tpl) {
  const t = String(tpl || '');
  if (t.startsWith('{日付}')) return {pos: 'head', text: t.slice(4).trim()};
  if (t.endsWith('{日付}') && t.split('{日付}').length === 2) return {pos: 'tail', text: t.slice(0, -4).trim()};
  return {pos: 'inline', text: t};
}
function buildTemplate() {
  // 日付をそのまま打ち込んだ場合は、日付の項目に置き換える（例：26/11/16 GMAP… → 日付「26/11/16」形式＋内容「GMAP…」）
  const raw = $('recText').value.trim();
  const conv = templatizeDate(raw);
  if (conv) {
    $('recDateFmt').value = conv.fmt;
    const sp = splitTemplate(conv.text);
    $('recDatePos').value = sp.pos; $('recText').value = sp.text;
  } else if (raw.includes('{日付}')) {
    const sp = splitTemplate(raw);
    $('recDatePos').value = sp.pos; $('recText').value = sp.text;
  } else if ($('recDatePos').value === 'inline') $('recDatePos').value = 'head';
  const text = $('recText').value.trim() || 'リスト送付済み';
  const pos = $('recDatePos').value;
  return pos === 'inline' ? text : pos === 'tail' ? `${text} {日付}` : `{日付} ${text}`;
}
function showTemplate() {
  if (!String(settings.record_text).includes('{日付}')) { $('recText').value = settings.record_text; saveRecordOptions(); return; }
  const sp = splitTemplate(settings.record_text);
  $('recDateFmt').value = settings.record_date_format;
  $('recDatePos').value = sp.pos; $('recText').value = sp.text;
}
async function saveRecordOptions() {
  const tpl = buildTemplate();
  settings = await saveSettings({...settings, record_field: $('recField').value, record_text: tpl, record_date_format: $('recDateFmt').value, phone_only_record: $('recPhoneOnly').checked, moved_phone_update: $('recMovedPhone').checked, phone_all_site: $('recAllPhones').checked});
  updateRecPreview();
  render();
}
function previewTemplate() {
  const raw = $('recText').value.trim();
  if (templatizeDate(raw) || raw.includes('{日付}')) return {tpl: templatizeDate(raw) ? templatizeDate(raw).text : raw, fmt: templatizeDate(raw) ? templatizeDate(raw).fmt : $('recDateFmt').value};
  const text = raw || 'リスト送付済み', pos = $('recDatePos').value;
  return {tpl: pos === 'tail' ? `${text} {日付}` : `{日付} ${text}`, fmt: $('recDateFmt').value};
}
const localISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const recDate = () => parseDate($('recDate').value) || new Date();
function updateRecPreview() {
  const {tpl, fmt} = previewTemplate();
  const future = recDate() > new Date() ? '　※ 未来の日付が選ばれています' : '';
  $('recPreview').textContent = `書き込む1行の例：「${recordLine(recDate(), tpl, fmt)}」${future}（「${$('recField').value || '未選択'}」欄の末尾に足します）　照合では、この形の行と「日付 リスト送付済み」の行を送付済みとして扱います`;
}
$('recDate').value = localISO(new Date());
$('recDate').addEventListener('change', () => { if (!$('recDate').value) $('recDate').value = localISO(new Date()); updateRecPreview(); });
$('btnToday').onclick = () => { $('recDate').value = localISO(new Date()); updateRecPreview(); };
$('recField').onchange = saveRecordOptions;
$('recDateFmt').onchange = saveRecordOptions;
$('recPhoneOnly').onchange = saveRecordOptions;
$('recMovedPhone').onchange = saveRecordOptions;
$('recAllPhones').onchange = saveRecordOptions;
$('recDatePos').onchange = saveRecordOptions;
$('recText').addEventListener('input', updateRecPreview);
$('recText').addEventListener('change', saveRecordOptions);
$('btnLoadCols').onclick = async () => {
  try {
    const o = new Ofza(settings);
    if (!(await o.loggedIn())) { $('runMsg').textContent = 'OFZA にログインしてから押してください'; return; }
    const cols = await o.columns();
    const names = Object.keys(cols).filter(n => !/^(契約状況|URL_\d+)$/.test(n));
    fillFieldOptions(names);
    $('runMsg').textContent = '';
    updateRecPreview();
  } catch (e) { $('runMsg').textContent = e.message; }
};


// ------------------------------------------------------------------ OFZA との対応を確認（読み取りだけ）
const escH = (t) => String(t ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
function tableHtml(head, rows) {
  return '<table><thead><tr>' + head.map(h => `<th>${escH(h)}</th>`).join('') + '</tr></thead><tbody>' +
    rows.map(r => '<tr>' + r.map(c => `<td>${escH(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
}
function diagSettings() { return {...settings, ...formSettings()}; }
async function diagOfza() {
  const o = new Ofza(diagSettings());
  if (!(await o.loggedIn())) throw new Error('OFZA にログインしていません（右上の「OFZA を開く」からログインしてください）');
  return o;
}
function renderDiagCreate() {
  const s = diagSettings();
  $('diagCreate').innerHTML = tableHtml(['OFZA の項目', '入れる内容'], [
    ['① 新規登録', '（OFZA の「顧客を作る」通信）'],
    ['顧客名', '一覧の会社名（無ければ屋号 → 公式サイトの正式名）'],
    ['電話番号1', '確認できた電話番号（数字だけ・先頭の0は残す。一覧に無ければ公式サイトの番号）' + (s.no_phone_create ? '。公式サイトに番号が載っていない会社は仮の番号（000 で始まる11桁・登録のたびに作る未登録の番号）' : '')],
    ['電話番号2〜4', '空'],
    ['ワークスペース ID', String(s.workspace_id)],
    ['リスト ID（登録先）', String(s.group_id)],
    ['② 続けて項目を更新', '（上で作った顧客に）'],
    [s.url_field || 'URL の項目', '一覧の URL（URL がある行だけ。既存の顧客の URL は変えません）'],
    [recordField(s) || '書き込む欄', '送付記録の1行（記録の画面で選んだ欄・内容）'],
    ['その他の項目', '入れません（代表者・住所・契約状況などは空のまま）'],
    ['登録の直前', '同じ電話番号の顧客ができていないか、もう一度検索してから登録します'],
  ]);
}
$('settingsForm').addEventListener('input', (e) => { if (e.target.name) renderDiagCreate(); });
$('diagQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('btnDiagSearch').click(); } });
$('btnDiagCols').onclick = async () => {
  $('diagMsg').textContent = '読み込んでいます…'; $('diagOut').innerHTML = '';
  try {
    const o = await diagOfza(); const s = o.s;
    const cols = await o.columns();
    const field = recordField(s);
    const use = (n) => {
      const u = [];
      if (n === s.contract_field) u.push(`契約済みの判定（値が「${s.contracted_value}」なら除外）`);
      if (n === s.url_field) u.push('候補の突き合わせ（URL）／新規登録した顧客に URL を入れる');
      if (n === field) u.push('送付記録を追記する欄');
      if (Object.values(AFFILIATIONS).includes(n) || /備考|情報|課|メモ/.test(n) || n === field) u.push(`${periodLabel(s)}以内の送付記録を探す（送付済みとみなす言葉：${s.sent_keywords}）`);
      if (/代表/.test(n)) u.push('候補の突き合わせ（代表者）' + (s.rep_search === 'search' ? '・代表者名の検索結果の完全一致の判定' : ''));
      if (/住所|所在地/.test(n)) u.push('候補の突き合わせ（所在地）');
      return u.join('／') || '使いません';
    };
    const rows = Object.entries(cols).map(([n, k]) => [n, k, use(n)]);
    rows.push(['（禁止）', 'prohibit_flag', '禁止の判定（1 なら除外）']);
    rows.push(['（顧客名・電話番号1〜4）', 'name・tel_1〜tel_4', '検索結果との完全一致の判定（顧客名は「/」で区切った各名前も比べる）']);
    const missing = [s.contract_field, s.url_field, field].filter(n => n && !cols[n]);
    $('diagMsg').textContent = (missing.length ? `※ OFZA に見つからない項目があります：${missing.join('、')}（設定の項目名を確認してください）　` : '') + `ワークスペース ${s.workspace_id} の項目 ${Object.keys(cols).length} 件`;
    $('diagOut').innerHTML = tableHtml(['OFZA の項目名', '内部の名前', 'このツールでの使い方'], rows);
  } catch (e) { $('diagMsg').textContent = e.message; }
};
$('btnDiagSearch').onclick = async () => {
  const q = $('diagQuery').value.trim();
  if (!q) { $('diagMsg').textContent = '会社名か電話番号を入れてください'; return; }
  $('diagMsg').textContent = '検索しています…'; $('diagOut').innerHTML = '';
  try {
    const o = await diagOfza();
    const isPhone = digits(q).length >= 9 && !/[^\d\s\-‐－ー()（）+]/.test(q.normalize('NFKC'));
    const queries = isPhone ? phoneVariants(q) : nameVariants(q);
    const d = digits(q);
    const rows = [];
    for (const v of queries) {
      const res = await o.rawSearch(v);
      const exact = res.filter(r => isPhone ? [r.tel_1, r.tel_2, r.tel_3, r.tel_4].some(t => digits(t) === d) : nameParts(r.name).includes(cleanName(v)));
      rows.push([`「${v}」`, `${res.length} 件`, `${exact.length} 件`, '', '', '', '', '']);
      for (const r of res.slice(0, 20)) { const td = todoInfo([r]); rows.push(['', '', exact.includes(r) ? '完全一致' : '', r.id, r.name, [r.tel_1, r.tel_2, r.tel_3, r.tel_4].filter(Boolean).join(' / '), `${r.customer_group_id ?? ''}${Number(r.prohibit_flag) === 1 ? '・禁止' : ''}`, td.future.length ? '予約中：' + td.text : td.items.length ? td.text : 'なし']); }
      if (res.length > 20) rows.push(['', '', '', '…', `ほか ${res.length - 20} 件`, '', '', '']);
    }
    $('diagMsg').textContent = `${isPhone ? '電話番号' : '会社名'}として、照合と同じ ${queries.length} 通りで検索しました。OFZA の画面の検索欄に同じ文字を入れた結果と見比べてください（「OFZA の結果」は OFZA が返した件数、「完全一致」はツールが同じと判断した件数）`;
    $('diagOut').innerHTML = tableHtml(['検索した文字', 'OFZA の結果', '完全一致', 'ID', '顧客名', '電話番号', 'リスト ID', 'ToDo（OFZA が返した項目）'], rows);
  } catch (e) { $('diagMsg').textContent = e.message; }
};

// ------------------------------------------------------------------ 一覧
$('list').addEventListener('input', () => {
  const {items, skipped} = parseList($('list').value);
  const noPhone = items.filter(i => digits(i.phone).length < 9).length;
  $('parseInfo').textContent = items.length ? `${items.length} 社` + (noPhone ? `（電話番号のない ${noPhone} 社は、URL があれば公式サイトから番号・代表者を探します）` : '') + (skipped.length ? `　読めない行 ${skipped.length}` : '') : '';
});

async function collectItems() {
  if (state.src === 'fixed') {
    const p = fixedProblems(settings);
    if (p.length) throw new Error(p.join('\n'));
    const j = await gasCall(settings, {action: 'fixedRead', ...fixedBase(settings), read: fixedReadLetters(settings), expect: fixedExpect(settings)});
    if (!j.scriptVersion || j.scriptVersion < GAS_VERSION) throw new Error('スプレッドシート側のスクリプトが古い版です（第3版が必要）。設定 →「スプレッドシート連携」の「スクリプトをコピー」で写した中身に貼り直し、「デプロイを管理」→ 新バージョンでデプロイしてください');
    if (j.headerProblems.length) throw new Error('対象ブックの見出しが想定と違うため、読み込みをやめました：' + j.headerProblems.join('／'));
    const from = parseInt($('fixedFrom').value, 10) || 0, to = parseInt($('fixedTo').value, 10) || 0;
    if (from && to && to < from) throw new Error('「読む行」の終了が開始より前になっています');
    const items = fixedRecordTargets(settings, j, from, to).map(fixedRecordItem);
    $('sheetWriteInfo').textContent = `「${j.title}」の「${j.sheet}」から、OFZA確認が「ofza問題なし」で「OFZA記載完了」が付いていない ${items.length} 行を読みました`;
    return items;
  }
  if (state.src === 'sheet') {
    // 実行のたびにシートを読み直す（列分けは選んだまま）
    await loadSheetRows();
    const pr = mappingProblems(state.sheet.mapping).problems;
    if (pr.length) throw new Error('列分けを直してください：' + pr.join('／'));
    return applyColumnMap(state.sheet.grid, state.sheet.mapping, state.sheet.rowNumbers).items;
  }
  if ($('list').value.includes('\t')) {
    clearTimeout(pasteTimer); refreshPaste();   // 貼った直後でも最新の内容で
    const m = state.paste.mapping;
    const pr = mappingProblems(m).problems;
    if (pr.length) throw new Error('列分けを直してください：' + pr.join('／'));
    return applyColumnMap(state.paste.grid, m).items;
  }
  return parseList($('list').value).items;
}

// ------------------------------------------------------------------ 実行
async function prepare(forRecord) {
  const p = settingsProblems(settings, forRecord);
  if (p.length) throw new Error(p.join('\n'));
  const items = await collectItems();
  if (!items.length) throw new Error('会社の一覧がありません');
  if (items.length > 1000) throw new Error(`一度に扱えるのは1000社までです（${items.length}社あります）`);
  const ofza = new Ofza(forRecord ? {...settings, record_date: $('recDate').value} : settings);
  if (!(await ofza.loggedIn())) {
    await ofza.openTab(true);
    throw new Error('OFZA にログインしていません。開いた OFZA のタブでログインしてから、もう一度押してください');
  }
  return {items, ofza};
}

async function runCheck() {
  resetResults();
  state.running = true; state.stop = false; state.phase = '準備しています'; render();
  try {
    const {items, ofza} = await prepare(false);
    await mirrorPrepare();
    state.items = items; state.results = items.map(() => null);
    const seen = new Map();
    // 複数の会社を同時に調べる（v1.5.6）。一覧内の重複の確認・シートへの書戻しは、元の順番で行う
    const raw = items.map(() => null);
    let post = 0, started = 0, halted = false;
    const t0 = Date.now();
    const postInOrder = async () => {
      while (post < items.length && raw[post]) {
        const i = post++;
        let r = raw[i];
        if (r.kind !== 'error') {
          // 一覧の中で同じ会社が2回出てきたら、2回目は送付OKにしない（同じ会社に2回送らない）
          const dup = findBatchDuplicate(seen, items[i], r);
          if (dup && (r.kind === 'ok' || r.kind === 'review')) r = {...r, kind: 'review', label: '要確認（一覧内で重複）', reason: '', detail: `一覧の No.${dup.no} と${dup.key}が同じため、送付OKにしません（同じ会社に2回送らないため）。元の判定：${r.label}${r.detail ? '・' + r.detail : ''}`};
          rememberBatch(seen, i + 1, items[i], r);
        }
        state.results[i] = r;
        await sheetFlush(false);
      }
    };
    let posting = Promise.resolve();
    perfReset(ofza.s); ofza.cache = new Map(); const spd = speedMeter();   // 同じ検索・読み込みは1回だけ（読むだけの段階）
    dbgReset(`照合 ${items.length} 社`);
    await mapPool(settings.parallel_companies || 1, items.length, async (i) => {
      started++;
      const dc = dbgCompany(i); dc.name = items[i].company || items[i].yago || items[i].url || ''; dc.t0 = Date.now();
      prefetchSites(items, ofza.s, i, (settings.parallel_companies || 1) * 3);   // 先の会社のサイトを先読み（v1.5.14）
      state.phase = `登録を確認しています（完了 ${state.results.filter(Boolean).length}/${items.length}・同時に ${settings.parallel_companies || 1} 社）`; render();
      try { raw[i] = await checkOne(dbgTagged(ofza, i), items[i]); }
      catch (e) {
        raw[i] = {kind: 'error', label: '検索未完了', detail: e.message + '（未登録とは判断していません）'};
        if (e.code === 'login') { $('runMsg').textContent = e.message; halted = true; }
      }
      dc.t1 = Date.now(); dc.result = raw[i].label || raw[i].kind;
      posting = posting.then(postInOrder);
      await posting;
      state.done = state.results.filter(Boolean).length;
      state.speed = spd(state.done);
      render();
    }, () => state.stop || halted);
    await posting;
    state.done = state.results.filter(Boolean).length;
    state.finished = true; state.phase = state.stop ? '停止しました' : '照合が終わりました';
    await sheetFlush(true);
  } catch (e) { $('runMsg').textContent = e.message; state.phase = ''; }
  finally { state.running = false; render(); refreshConn(); }
}

// 1社あたりの時間：始めからの平均ではなく、直近 20 社の平均（同時に始めた最初の数社で大きく出ないように）。v1.5.14
function speedMeter() {
  const t0 = Date.now(), marks = [];
  return (done) => {
    marks.push([Date.now(), done]);
    while (marks.length > 2 && marks[marks.length - 1][1] - marks[0][1] > 20) marks.shift();
    const [ta, da] = marks.length > 1 && done - marks[0][1] >= 5 ? marks[0] : [t0, 0];
    return `1社あたり 約 ${((Date.now() - ta) / 1000 / Math.max(1, done - da)).toFixed(1)} 秒`;
  };
}

async function runRecordPlan() {
  resetResults();
  state.running = true; state.stop = false; state.phase = '準備しています'; render();
  try {
    const {items, ofza} = await prepare(true);
    await mirrorPrepare();
    state.planSettings = ofza.s;   // 再開のときも、同じ記録日・同じ設定で確かめ直す
    state.items = items; state.plans = items.map(() => null); state.results = items.map(() => null);
    const seen = new Map();
    // 複数の会社を同時に調べる（v1.5.6）。一覧内の重複の確認は、元の順番で行う（調べるだけで OFZA には書かない）
    const raw = items.map(() => null);
    let post = 0;
    const t0 = Date.now();
    const postInOrder = () => {
      while (post < items.length && raw[post]) {
        const i = post++;
        let p = raw[i];
        if (!p.__error) {
          // 一覧の中で同じ会社が2回出てきたら、2回目は登録も記録もしない（重複登録・二重記録を作らない）
          const dup = findBatchDuplicate(seen, items[i], p);
          if (dup && (p.action === 'append' || p.action === 'create')) p = {...p, action: 'skip', label: '記録しない（一覧内で重複）', detail: `一覧の No.${dup.no} と${dup.key}が同じため、登録も記録もしません（重複を作らないため）`};
          rememberBatch(seen, i + 1, items[i], p);
        } else { p = {action: 'skip', label: '記録しない', detail: p.detail}; }
        state.plans[i] = p;
      }
    };
    perfReset(ofza.s); ofza.cache = new Map(); const spd = speedMeter();   // 同じ検索・読み込みは1回だけ（読むだけの段階）
    dbgReset(`記録の準備 ${items.length} 社`);
    await mapPool(settings.parallel_companies || 1, items.length, async (i) => {
      const dc = dbgCompany(i); dc.name = items[i].company || items[i].yago || items[i].url || ''; dc.t0 = Date.now();
      prefetchSites(items, ofza.s, i, (settings.parallel_companies || 1) * 3);   // 先の会社のサイトを先読み（v1.5.14）
      state.phase = `記録の準備をしています（完了 ${state.plans.filter(Boolean).length}/${items.length}・同時に ${settings.parallel_companies || 1} 社）`; render();
      try { raw[i] = await planRecord(dbgTagged(ofza, i), items[i]); }
      catch (e) {
        raw[i] = {__error: true, detail: e.message};
        if (e.code === 'login') { $('runMsg').textContent = e.message; state.stop = true; }
      }      dc.t1 = Date.now(); dc.result = (raw[i] && (raw[i].label || raw[i].action)) || '';

      postInOrder();
      const done = state.plans.filter(Boolean).length;
      state.speed = spd(done);
      render();
    }, () => state.stop);
    if (state.stop) { state.phase = '停止しました（OFZA には何も書いていません）'; return; }
    const n = (a) => state.plans.filter(p => p && p.action === a).length;
    if (!n('append') && !n('create')) { state.phase = '記録する会社はありません'; state.finished = true; return; }
    state.phase = '内容を確認して「OFZA に記録する」を押してください';
    state.awaitingConfirm = true;
  } catch (e) { $('runMsg').textContent = e.message; state.phase = ''; }
  finally { state.running = false; render(); }
}

async function runRecordExecute() {
  state.awaitingConfirm = false; state.resumable = 0;
  state.running = true; state.stop = false; render();
  try {
    const ofza = new Ofza(settings);
    if (!(await ofza.loggedIn())) throw Object.assign(new Error('OFZA にログインしていません。ログインしてから、もう一度「記録の準備」からやり直してください'), {code: 'login'});
    // まだ結果の出ていない行だけ記録する（「再開」のときは、記録できなかった行だけになる）
    const excl = state.excluded || (state.excluded = new Set());
    const targets = state.items.map((it, i) => i).filter(i => state.plans[i] && state.plans[i].action !== 'skip' && !state.results[i] && !excl.has(i));
    // 記録の前に手で外した行（v1.5.33）：書かない。あとから「この行を記録する」で、確かめ直してから記録できる
    for (const i of excl) if (state.plans[i] && !state.results[i]) state.results[i] = {kind: 'skip', label: '外した（記録していません）', excluded: true, detail: '記録の前に外しました（OFZA には何も書いていません）。「この行を記録する」で、登録を確かめ直してから記録できます。' + (state.plans[i].label ? `外す前の準備の内容：${state.plans[i].label}（${state.plans[i].detail || ''}）` : ''), ofza_id: state.plans[i].ofza_id || '', found_name: state.plans[i].found_name, found_phone: state.plans[i].found_phone, log: state.plans[i].log};
    dbg.label = (dbg.label ? dbg.label + ' → ' : '') + `OFZA に記録 ${targets.length} 社`; dbgEvent('記録', `OFZA への記録を始めます（${targets.length} 社）`);
    if (!state.runId) state.runId = 'run-' + Date.now();   // 再開しても依頼文の履歴は同じ1回分にまとめる
    const runId = state.runId;
    let k = 0, done = 0, tabFails = 0, halted = '';
    // 同時に記録する社数（v1.5.22）。同じ登録（同じ ID・同じ新規登録先）への書き込みは1つずつ（追記がぶつかって消えないように）
    const par = Math.max(1, Math.min(6, settings.record_parallel || 3));
    perfReset(ofza.s, true); const spd = speedMeter();   // 内訳は記録の分を数え直す（同時の問い合わせの本数は準備で覚えた数のまま）
    const after = serialQueue();   // 依頼文の保存・シートへの書戻しは1つずつ
    const phase = (extra) => { state.phase = `OFZA に記録しています（済み ${done}/${targets.length}・同時に ${par} 社）${extra || ''}`; };
    await mapPool(par, targets.length, async (n) => {
      const i = targets[n];
      k++; phase(); render();
      try {
        let res;
        try { res = await withRowLocks(rowLockKeys(state.plans[i]), () => recordOne(dbgTagged(ofza, i), state.items[i], state.plans[i])); }
        catch (e1) {
          // OFZA のタブ・通信の失敗なら、OFZA のページを更新（または開き直し）したうえで、登録を確かめ直してから1回だけやり直す。
          // 前の準備の内容はそのまま使わない（新規登録・追記が途中まで届いていたかもしれないため）
          if (e1.code !== 'tab' && e1.code !== 'transient') throw e1;
          phase('：うまくいかなかった会社を、OFZA を更新して確かめ直しています'); render();
          await sleep(1500);
          dbgEvent('やり直し', `記録がうまくいかなかったため、確かめ直してやり直します：${e1.message}`, i);
          res = await withRowLocks(rowLockKeys(state.plans[i]), async (owned) => {
            const p2 = await replanRow(dbgTagged(ofza, i), i);
            if (p2.action === 'skip') return {kind: 'skip', label: p2.label, detail: p2.detail + '（やり直しの前の確認で分かりました）', ofza_id: p2.ofza_id || '', log: p2.log};
            return withRowLocks(rowLockKeys(p2), () => recordOne(dbgTagged(ofza, i), state.items[i], p2), owned);
          });
          if (res && res.kind === 'done') res.detail += '（1回目はうまくいかず、OFZA を更新して確かめ直してから記録しました）';
        }
        state.results[i] = {found_name: state.plans[i].found_name, found_phone: state.plans[i].found_phone, ...res};
        tabFails = 0;
      } catch (e) {
        state.results[i] = {kind: 'error', label: '記録できませんでした', retry: true, detail: e.message + (e.code === 'tab' || e.code === 'transient' ? '。「記録できなかった分を再開」で、登録を確かめ直してから記録できます' : ''), log: state.plans[i].log};
        if (e.code === 'login') { $('runMsg').textContent = e.message; halted = 'login'; }
        // OFZA のタブ・通信が（更新・やり直しをしても）3社続けてだめなら、残りは書かずに止める（残りは「再開」で記録する）
        else if ((e.code === 'tab' || e.code === 'transient') && ++tabFails >= 3) halted = 'tab';
        else if (e.code !== 'tab' && e.code !== 'transient') tabFails = 0;
      }
      done++;
      state.speed = spd(done); phase(); render();
      const wasDone = state.results[i] && state.results[i].kind === 'done';
      await after(async () => {
        if (wasDone) await saveReqHist(runId, doneRows());   // 1社書けるたびに依頼文を保存
        await sheetFlush(false);
      });
    }, () => state.stop || !!halted);
    // 中断・停止で手を付けなかった行は「未記録」と表示する（「再開」で記録できる）
    for (const i of targets) if (!state.results[i]) state.results[i] = {kind: 'error', label: halted || state.stop ? `未記録（${state.stop && !halted ? '停止' : '中断'}）` : '未記録', retry: true, untouched: true, detail: 'まだ記録していません（OFZA には何も書いていません）。「記録できなかった分を再開」で記録できます', log: state.plans[i].log};
    state.items.forEach((it, i) => { if (!state.results[i] && state.plans[i] && state.plans[i].action === 'skip') state.results[i] = {kind: 'skip', label: state.plans[i].label, detail: state.plans[i].detail, ofza_id: state.plans[i].ofza_id || '', found_name: state.plans[i].found_name, found_phone: state.plans[i].found_phone}; });
    state.finished = true;
    state.resumable = resumeTargets().length;
    const tail = state.resumable ? `。記録できなかった・まだの会社 ${state.resumable} 社は「記録できなかった分を再開」で続けられます` : '';
    state.phase = halted === 'tab' ? `OFZA のタブ・通信がうまくいかない状態が続いたため中断しました（OFZA の更新・やり直しもしました。中断の前に記録した分は OFZA に残っています）${tail}`
      : halted === 'login' ? `OFZA のログインが切れたため中断しました${tail}（ログインしてから押してください）`
      : state.stop ? `停止しました（停止の前に記録した分は OFZA に残っています）${tail}` : `記録が終わりました${tail}`;
    await sheetFlush(true);
  } catch (e) { $('runMsg').textContent = e.message; if (state.results.some(Boolean)) { state.finished = true; state.resumable = resumeTargets().length; } }
  finally { state.running = false; render(); refreshConn(); }
}

// 同じ登録への書き込みを1つずつにする鍵（v1.5.22）：追記は登録の ID、新規登録は電話番号と顧客名
function rowLockKeys(p) {
  if (!p) return [];
  const keys = [];
  if (p.ofza_id) keys.push('id:' + p.ofza_id);
  if (p.action === 'create') { if (p.newPhone) keys.push('tel:' + digits(p.newPhone)); if (p.newName) keys.push('name:' + nameKey(p.newName)); }
  return keys;
}
const rowLocks = new Map();
// owned：外側ですでに持っている鍵（入れ子で同じ鍵を待って止まらないように、持っている鍵は取り直さない）
async function withRowLocks(keys, fn, owned = new Set()) {
  keys = Array.from(new Set(keys)).filter(k => !owned.has(k)).sort();
  const held = [];
  try {
    for (const k of keys) {
      while (rowLocks.has(k)) await rowLocks.get(k);
      let release; const p = new Promise(r => { release = r; });
      p.release = release; rowLocks.set(k, p); held.push([k, p]);
    }
    return await fn(new Set([...owned, ...keys]));
  } finally { for (const [k, p] of held) { if (rowLocks.get(k) === p) rowLocks.delete(k); p.release(); } }
}
// 渡した処理を、呼んだ順に1つずつ動かす
function serialQueue() {
  let last = Promise.resolve();
  return (fn) => { const r = last.then(fn, fn); last = r.catch(() => {}); return r; };
}

// 1社だけ「記録の準備」をやり直す（登録を読み直す）。一覧の中で前にある行との重複も確かめ直す。結果は state.plans に入れる（v1.5.12）
async function replanRow(ofza, i) {
  let p = await planRecord(ofzaWithPlanSettings(ofza), state.items[i]);
  const seen = new Map();
  for (let j = 0; j < i; j++) if (state.plans[j]) rememberBatch(seen, j + 1, state.items[j], state.plans[j]);
  const dup = findBatchDuplicate(seen, state.items[i], p);
  if (dup && (p.action === 'append' || p.action === 'create')) p = {...p, action: 'skip', label: '記録しない（一覧内で重複）', detail: `一覧の No.${dup.no} と${dup.key}が同じため、登録も記録もしません（重複を作らないため）`};
  state.plans[i] = p;
  return p;
}
// 記録日などは「記録の準備」をしたときの設定のまま（同じ OFZA のタブを使う）
function ofzaWithPlanSettings(ofza) {
  if (!state.planSettings) return ofza;
  const o = new Ofza(state.planSettings);
  o.tabId = ofza.tabId; o.cols = ofza.cols;
  return o;
}

// ------------------------------------------------------------------ 記録の再開（v1.5.12）
// 「記録できませんでした」とまだ記録していない行だけを、もう一度「記録の準備」（登録の確認）からやり直して記録する。
// 前回の準備の内容はそのまま使わない（途中まで届いた新規登録・追記があるかもしれないため、登録を読み直してから決める）
function resumeTargets() {
  return state.items.map((it, i) => i).filter(i => {
    const p = state.plans[i], r = state.results[i];
    if (!p || p.action === 'skip') return false;
    return !r || r.kind === 'error';
  });
}
async function runRecordResume() {
  const idx = resumeTargets();
  if (!idx.length) return;
  state.running = true; state.stop = false; state.finished = false; state.resumable = 0;
  state.phase = `記録できなかった ${idx.length} 社の登録を確かめ直しています`; render();
  try {
    const ofza = new Ofza(state.planSettings || settings);
    if (!(await ofza.loggedIn())) throw Object.assign(new Error('OFZA にログインしていません。OFZA にログインしてから、もう一度「記録できなかった分を再開」を押してください'), {code: 'login'});
    const fresh = new Map();
    let n = 0;
    await mapPool(settings.parallel_companies || 1, idx.length, async (k) => {
      const i = idx[k];
      try { fresh.set(i, await planRecord(ofza, state.items[i])); }
      catch (e) {
        fresh.set(i, {__error: true, detail: e.message});
        if (e.code === 'login') { $('runMsg').textContent = e.message; state.stop = true; }
      }
      state.phase = `記録できなかった ${idx.length} 社の登録を確かめ直しています（${++n}/${idx.length}）`; render();
    }, () => state.stop);
    if (state.stop) { state.finished = true; state.resumable = idx.length; state.phase = '止めました（OFZA には何も書いていません）'; return; }
    // 一覧の中の重複の確認を、元の順番でやり直す（ほかの行は前回の準備の内容のまま）
    const seen = new Map();
    state.items.forEach((it, i) => {
      let p = fresh.has(i) ? fresh.get(i) : state.plans[i];
      if (!p) return;
      if (fresh.has(i)) {
        state.written.delete(i);   // シートへの書戻し・チェックも、新しい結果でやり直す
        if (p.__error) {
          // 確かめ直せなかった行は書かない（前回の準備の内容のまま、結果は「記録できませんでした」）
          state.results[i] = {kind: 'error', label: '記録できませんでした', retry: true, detail: p.detail + '（登録を確かめ直せなかったため、書いていません）', log: state.plans[i].log};
          rememberBatch(seen, i + 1, it, state.plans[i]);
          return;
        }
        const dup = findBatchDuplicate(seen, it, p);
        if (dup && (p.action === 'append' || p.action === 'create')) p = {...p, action: 'skip', label: '記録しない（一覧内で重複）', detail: `一覧の No.${dup.no} と${dup.key}が同じため、登録も記録もしません（重複を作らないため）`};
        state.plans[i] = p;
        state.results[i] = p.action === 'skip' ? {kind: 'skip', label: p.label, detail: p.detail, ofza_id: p.ofza_id || '', found_name: p.found_name, found_phone: p.found_phone, log: p.log} : null;
      }
      rememberBatch(seen, i + 1, it, p);
    });
    const todo = state.items.map((it, i) => i).filter(i => state.plans[i] && state.plans[i].action !== 'skip' && !state.results[i]);
    if (!todo.length) { state.finished = true; state.resumable = resumeTargets().length; state.phase = '確かめ直した結果、記録する会社はありませんでした（記録済み・記録しない に変わった行は表に出ています）'; await sheetFlush(true); return; }
    state.phase = `再開：${todo.length} 社を確かめ直しました。内容を確認して「OFZA に記録する」を押してください`;
    state.awaitingConfirm = true;
  } catch (e) { $('runMsg').textContent = e.message; state.finished = true; state.resumable = resumeTargets().length; }
  finally { state.running = false; render(); refreshConn(); }
}

// 外した行を1行だけ記録する（v1.5.33）：その行の登録を確かめ直し（準備をやり直し）、内容を見せてから「OFZA に記録する」で書く
async function runRecordOneRow(i) {
  state.running = true; state.stop = false; state.finished = false;
  state.phase = `No.${i + 1} の登録を確かめ直しています`; render();
  try {
    const ofza = new Ofza(state.planSettings || settings);
    if (!(await ofza.loggedIn())) throw Object.assign(new Error('OFZA にログインしていません。OFZA にログインしてから、もう一度押してください'), {code: 'login'});
    (state.excluded || (state.excluded = new Set())).delete(i);
    const p = await replanRow(ofza, i);
    state.written.delete(i);
    if (p.action === 'skip') {
      state.results[i] = {kind: 'skip', label: p.label, detail: p.detail + '（確かめ直した結果）', ofza_id: p.ofza_id || '', found_name: p.found_name, found_phone: p.found_phone, log: p.log};
      state.finished = true; state.resumable = resumeTargets().length;
      state.phase = `No.${i + 1} は確かめ直した結果「${p.label}」になったため、記録しません`;
      await sheetFlush(true);
      return;
    }
    state.results[i] = null;
    state.phase = `No.${i + 1} を確かめ直しました。内容を確認して「OFZA に記録する」を押してください（この1行だけ書きます）`;
    state.awaitingConfirm = true;
  } catch (e) { $('runMsg').textContent = e.message; state.finished = true; }
  finally { state.running = false; render(); }
}
// 自動処理（固定モード）と同時には走らせない。使用中なら待たずにその回はスキップ
async function withRunLock(fn) {
  if (!navigator.locks) return fn();
  const r = await navigator.locks.request('ofza-run', {ifAvailable: true}, async (lock) => { if (!lock) return 'busy'; await fn(); return 'ok'; });
  if (r === 'busy') { $('runMsg').textContent = '自動処理の実行中のためスキップしました（終わってから、もう一度押してください）'; state.phase = '実行中のためスキップ'; render(); }
  return r;
}
$('btnRun').onclick = () => {
  $('runMsg').textContent = '';
  if (state.mode === 'check' && state.src === 'fixed') return pollNow();
  return withRunLock(state.mode === 'check' ? runCheck : runRecordPlan);
};
$('btnStop').onclick = () => { state.stop = true; render(); };
$('btnExecute').onclick = () => withRunLock(runRecordExecute);
// 表の「記録する」の印をまとめて付ける・外す（v1.5.33）
$('btnPickAll').onclick = () => { state.excluded = new Set(); render(); };
$('btnPickNone').onclick = () => { state.excluded = new Set(state.items.map((it, i) => i).filter(i => state.plans[i] && state.plans[i].action !== 'skip' && !state.results[i])); render(); };
$('btnResume').onclick = () => { $('runMsg').textContent = ''; return withRunLock(runRecordResume); };
$('btnCancel').onclick = () => { state.awaitingConfirm = false; state.finished = state.results.some(Boolean); state.phase = 'やめました（OFZA には何も書いていません）'; render(); };

// ------------------------------------------------------------------ 書き出し
function rowsForExport() {
  return state.items.map((it, i) => {
    const r = state.results[i] || (state.mode === 'record' ? state.plans[i] : null) || {};
    const tels = state.mode === 'record' && r.tels && r.tels.some(Boolean) ? telCols(it, r, null) : ['', '', '', ''];
    return [i + 1, it.company, it.yago || '', it.rep || '', it.phone, it.url, it.date || '', r.found_name || '', r.found_phone || '', r.reason && r.reason !== r.label ? `${r.label}（${r.reason}）` : (r.label || ''), r.detail || '', r.ofza_id || '', r.ofza_url || '', r.log || '', it.url2 || '', it.lp || '', ...tels];
  });
}
$('btnCsv').onclick = () => {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['No', '会社名', '屋号', '代表者', '電話番号', 'URL', '送付日', '検索に使った会社名', '検索に使った電話番号', state.mode === 'check' ? '照合結果' : '記録結果', '詳細', 'OFZA ID', 'OFZA詳細URL', '検索の記録', 'URL2', 'LP', '登録した電話番号1', '登録した電話番号2', '登録した電話番号3', '登録した電話番号4'];
  const csv = '﻿' + [head, ...rowsForExport()].map(r => r.map(q).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
  a.download = (state.mode === 'check' ? 'OFZA照合_' : 'OFZA記録_') + new Date().toISOString().slice(0, 16).replace(/[:T-]/g, '') + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('btnCopyOk').onclick = async () => {
  const lines = state.items.filter((it, i) => state.results[i] && state.results[i].kind === 'ok').map(it => [it.company, it.phone, it.url].join('\t'));
  try { await navigator.clipboard.writeText(lines.join('\n')); } catch (e) {
    const ta = document.createElement('textarea'); ta.value = lines.join('\n'); document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  $('copied').classList.remove('hidden'); setTimeout(() => $('copied').classList.add('hidden'), 1500);
};

// 記載済み（今回 OFZA に書き込んだ会社）だけを、送付依頼に貼れる形でコピー
function doneRows() {
  return state.items.map((it, i) => ({it, r: state.results[i], p: state.plans[i]})).filter(x => x.r && x.r.kind === 'done');
}
// 電話番号は1つの番号を1つの列に（電話番号1〜4。OFZA に書いた後の登録の番号。v1.5.32）。0 が消えないよう 0X-XXXX-XXXX の形で出す
const REQ_HEAD = ['会社名', '電話番号1', '電話番号2', '電話番号3', '電話番号4', 'URL', 'OFZA登録ID', '書いた内容'].join('\t');
function telCols(it, r, p) {
  const t = (r && r.tels && r.tels.some(Boolean)) ? r.tels.slice(0, 4) : [it.phone || (p && p.found_phone) || ''];
  const out = t.map(v => (digits(v) ? fmtPhone(v) : ''));
  while (out.length < 4) out.push('');
  return out;
}
const reqLine = ({it, r, p}) => [it.company || it.yago || (p && p.found_name) || '', ...telCols(it, r, p), it.url || '', (r && r.ofza_id) || (p && p.ofza_id) || '', (r && r.line) || (p && p.line) || ''].join('\t');
function requestText(rows) { return [REQ_HEAD, ...rows.map(reqLine)].join('\n'); }
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  state.lastCopied = text;
  $('copied').classList.remove('hidden'); setTimeout(() => $('copied').classList.add('hidden'), 1500);
}
$('btnCopyDone').onclick = () => copyText(requestText(doneRows()));

// ------------------------------------------------------------------ 依頼文の履歴（v1.5.5）：直近3回分だけ残す（それより前は消える）
// 記録している間も1社書けるたびに保存するので、途中で画面を閉じたり一覧を貼り替えたりしても消えない
const REQ_KEEP = 3;
async function loadReqHist() { return ((await chrome.storage.local.get('request_history')).request_history || []); }
async function saveReqHist(runId, rows, note) {
  if (!rows.length) return;
  const list = (await loadReqHist()).filter(h => h.id !== runId);
  list.unshift({id: runId, at: Date.now(), count: rows.length, note: note || '', text: requestText(rows)});
  await chrome.storage.local.set({request_history: list.slice(0, REQ_KEEP)});
  if (!$('reqHistBox').classList.contains('hidden')) renderReqHist();
}
async function renderReqHist() {
  const box = $('reqHistBox'); box.textContent = '';
  const list = await loadReqHist();
  const p = document.createElement('p'); p.className = 'hint'; p.style.margin = '0 0 6px';
  p.textContent = list.length ? `依頼文の履歴（直近 ${REQ_KEEP} 回分まで。それより前は自動で消えます）` : '依頼文の履歴はまだありません（記録すると、記載済みの会社の依頼文がここに残ります）';
  box.appendChild(p);
  list.forEach((h, n) => {
    const d = document.createElement('div'); d.className = 'fixedbox'; d.style.marginBottom = '6px';
    const t = document.createElement('div'); t.textContent = `${n + 1}. ${new Date(h.at).toLocaleString('ja-JP')}　${h.count} 社${h.note ? '　' + h.note : ''}`; d.appendChild(t);
    const act = document.createElement('div'); act.className = 'actions'; act.style.margin = '4px 0 0';
    const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'small'; b1.textContent = 'この依頼文をコピー'; b1.dataset.hist = String(n); b1.onclick = () => copyText(h.text);
    const ta = document.createElement('textarea'); ta.readOnly = true; ta.value = h.text; ta.rows = Math.min(10, h.count + 1); ta.style.width = '100%'; ta.className = 'hidden';
    const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'small'; b2.textContent = '中身を見る'; b2.onclick = () => ta.classList.toggle('hidden');
    act.append(b1, b2); d.append(act, ta); box.appendChild(d);
  });
}
$('btnReqHist').onclick = async () => { const box = $('reqHistBox'); box.classList.toggle('hidden'); if (!box.classList.contains('hidden')) await renderReqHist(); };
// 取り戻し用：記録の準備で「記録済み」（今日の1行が既にある＝前に書いた）と出た会社も含めて、依頼文の形でコピーする（OFZA には何も書かない）
function recordedRows() {
  return state.items.map((it, i) => ({it, r: state.results[i], p: state.plans[i]})).filter(x => (x.r && x.r.kind === 'done') || (x.p && x.p.label === '記録済み'));
}
$('btnCopyRecorded').onclick = async () => {
  const rows = recordedRows();
  await copyText(requestText(rows));
  await saveReqHist('recover-' + Date.now(), rows, '（記録済みから作り直し）');
};
$('onlyDone').onchange = () => render();

// ------------------------------------------------------------------ 表示
function render() {
  const isCheck = state.mode === 'check';
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.mode === state.mode);
  $('modeHint').textContent = isCheck
    ? '会社名・屋号、電話番号、代表者をそれぞれ OFZA で検索し（スペースあり／なし）、同じ事業者と確認できた登録で「成約済み（最優先）／禁止／送付済み（期間内）／送付OK／要確認」に分けます。検索した文字列と結果は「検索の記録」に残ります。OFZA には何も書きません。'
    : '送付した会社の OFZA の欄（下で選択）の末尾に、決めた内容を1行足します。まず内容を確認し、確認後に書き込みます。';
  $('recOptions').classList.toggle('hidden', isCheck);
  $('recField').disabled = $('recText').disabled = $('recDate').disabled = $('btnToday').disabled = $('recDateFmt').disabled = $('recDatePos').disabled = $('recPhoneOnly').disabled = $('recMovedPhone').disabled = $('recAllPhones').disabled = $('btnLoadCols').disabled = state.running || state.awaitingConfirm;
  $('btnRun').textContent = isCheck ? (state.src === 'fixed' ? '今すぐ自動処理を実行' : '照合する') : '記録の準備（まだ書き込みません）';
  $('btnRun').disabled = state.running || state.awaitingConfirm;
  $('btnStop').disabled = !state.running || state.stop;
  $('srcPaste').classList.toggle('hidden', state.src !== 'paste');
  $('srcSheet').classList.toggle('hidden', state.src !== 'sheet');
  $('srcFixed').classList.toggle('hidden', state.src !== 'fixed');
  $('fixedCheckPane').classList.toggle('hidden', !isCheck);
  $('fixedRecordPane').classList.toggle('hidden', isCheck);
  $('list').disabled = state.running;
  $('affState').textContent = settings && settings.affiliation ? `所属：${settings.affiliation}` : '';

  const sn = $('setupNotice');
  const probs = settings ? settingsProblems(settings, !isCheck) : [];
  sn.classList.toggle('hidden', !probs.length);
  sn.textContent = probs.length ? '設定が必要です：' + probs.join('、') : '';

  const pg = $('progress');
  pg.textContent = '';
  if (state.running) { const sp = document.createElement('span'); sp.className = 'spinner'; pg.appendChild(sp); }
  const t = document.createElement('span');
  t.textContent = (state.phase || (state.items.length ? '' : 'まだ実行していません')) + (state.speed ? `（${state.speed}）` : '');
  if (!state.phase && !state.items.length) t.className = 'hint';
  pg.appendChild(t);
  // 時間の内訳（v1.5.14）：どこで時間がかかっているか
  const ps = (state.running || state.finished || state.awaitingConfirm) && perf.ofzaN ? perfSummary() : '';
  if (ps) {
    const d = document.createElement('div'); d.className = 'hint perf'; d.id = 'perfLine';
    const h = perfHint();
    d.textContent = '内訳：' + ps + (h ? `　→ ${h}` : '');
    pg.appendChild(d);
  }

  // 集計
  const sum = $('summary'); sum.textContent = '';
  const chip = (text, cls) => { const c = document.createElement('span'); c.className = 'chip ' + (cls || ''); c.textContent = text; sum.appendChild(c); };
  if (isCheck && state.items.length) {
    const c = (k) => state.results.filter(r => r && r.kind === k).length;
    chip(`全 ${state.items.length} 社`); chip(`送付OK ${c('ok')}`, 'ok'); chip(`送付済み ${state.results.filter(r => r && r.reason === '送付済み').length}`, 'ex'); chip(`成約済み ${state.results.filter(r => r && r.reason === '成約済み').length}`, 'ex'); chip(`禁止 ${state.results.filter(r => r && r.reason === '禁止').length}`, 'ex'); chip(`要確認 ${c('review')}`, 'rv'); if (c('error')) chip(`検索未完了 ${c('error')}`, 'ex');
  } else if (!isCheck && state.items.length) {
    const pa = (a) => state.plans.filter(p => p && p.action === a).length;
    const rk = (k) => state.results.filter(r => r && r.kind === k).length;
    chip(`全 ${state.items.length} 社`);
    if (state.finished || state.results.some(Boolean)) { chip(`記載済み ${rk('done')}`, 'ok'); chip(`記録しない・記録済み ${state.results.filter(r => r && r.kind === 'skip' && !r.excluded).length}`); const nx = state.results.filter(r => r && r.excluded).length; if (nx) chip(`外した ${nx}`); chip(`エラー ${rk('error')}`, 'ex'); }
    else { chip(`追記 ${pa('append')}`, 'ok'); chip(`新規登録して追記 ${pa('create')}`, 'ok'); chip(`成約済み ${state.plans.filter(p => p && p.label === '成約済み').length}`, 'ex'); chip(`送付済み ${state.plans.filter(p => p && p.label === '送付済み').length}`, 'ex'); chip(`記録しない・記録済み ${state.plans.filter(p => p && p.action === 'skip' && !['送付済み', '成約済み'].includes(p.label)).length}`); }
  }

  // 確認
  const cb = $('confirmBox');
  cb.classList.toggle('hidden', !state.awaitingConfirm);
  if (state.awaitingConfirm) {
    const excl = state.excluded || new Set();
    const open = (p, i) => p && !state.results[i] && !excl.has(i);   // まだ結果の出ていない行（再開のときは確かめ直した行）だけ数える。外した行は数えない
    const pa = (a) => state.plans.filter((p, i) => open(p, i) && p.action === a).length;
    const nEx = [...excl].filter(i => state.plans[i] && !state.results[i] && state.plans[i].action !== 'skip').length;
    $('confirmText').textContent = (state.results.some(Boolean) ? '【再開】' : '') + `OFZA の「${recordField(settings)}」欄の末尾に「${recordLine(recDate(), settings.record_text, settings.record_date_format)}」（一覧に送付日がある行はその日付）を書き込みます：追記 ${pa('append')} 社、新規登録して追記 ${pa('create')} 社（記録しない ${pa('skip')} 社${nEx ? `・外した ${nEx} 社` : ''}）。怪しい行は、表の「記録する」の印を外せば、その行だけ書かずに残りを記録できます。元の文章は消さず、末尾に1行足すだけです。下の一覧を確認してから押してください。`;
  }

  // 表
  const tb = $('tbody'); tb.textContent = '';
  $('table').classList.toggle('hidden', !state.items.length);
  const onlyDone = !isCheck && $('onlyDone').checked;
  state.items.forEach((it, i) => {
    const r = state.results[i];
    const p = state.plans[i];
    const shown = r || (!isCheck ? p : null);
    if (onlyDone && !(r && r.kind === 'done')) return;
    const tr = document.createElement('tr');
    const td = (text, cls) => { const d = document.createElement('td'); if (cls) d.className = cls; d.textContent = text ?? ''; tr.appendChild(d); return d; };
    td(String(i + 1), 'n');
    const found = shown && !it.company && !it.yago ? shown.found_name : '';
    const nameTd = td((it.company || it.yago || (found ? `${found}（サイトから）` : (shown ? '（会社名なし）' : '（サイトから読み取ります）'))) + (it.company && it.yago ? `（${it.yago}）` : '') + (it.rep ? `　代表：${it.rep}` : ''));
    if (it.url) { const u = document.createElement('div'); u.className = 'url'; u.textContent = it.url; nameTd.appendChild(u); }
    for (const [k, lb] of [['url2', 'URL2'], ['lp', 'LP']]) if (it[k]) { const u = document.createElement('div'); u.className = 'url'; u.textContent = `${lb}：${it[k]}`; nameTd.appendChild(u); }
    const fp = shown && !it.phone ? shown.found_phone : '';
    td(it.phone || (fp ? `${fp}（サイトから）` : (shown ? '（なし）' : '')), 'tel');
    const st = td('');
    const b = document.createElement('span');
    if (shown) {
      const kind = r ? r.kind : p.action;
      b.className = 'badge b-' + kind;
      b.textContent = shown.reason && shown.reason !== shown.label ? `${shown.label}（${shown.reason}）` : shown.label;
    } else { b.className = 'badge b-wait'; b.textContent = '待機中'; }
    st.appendChild(b);
    // v1.5.33：記録の前に、行ごとに「記録する」の印を外せる（外した行は書かない）
    if (!isCheck && state.awaitingConfirm && p && p.action !== 'skip' && !r) {
      const lb = document.createElement('label'); lb.className = 'rowpick'; lb.style.cssText = 'display:block;margin-top:6px;font-size:12px;white-space:nowrap;cursor:pointer';
      const ck = document.createElement('input'); ck.type = 'checkbox'; ck.className = 'rowPick'; ck.dataset.i = String(i);
      ck.checked = !(state.excluded && state.excluded.has(i));
      ck.onchange = () => { const ex = state.excluded || (state.excluded = new Set()); ck.checked ? ex.delete(i) : ex.add(i); render(); };
      lb.append(ck, document.createTextNode(' 記録する'));
      st.appendChild(lb);
      if (!ck.checked) tr.classList.add('excluded');
    }
    // 外した行は、あとから1行だけ記録できる
    if (!isCheck && r && r.excluded && !state.running && !state.awaitingConfirm) {
      const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'small rowRecord'; bt.style.cssText = 'display:block;margin-top:6px';
      bt.textContent = 'この行を記録する'; bt.title = 'この行の登録を確かめ直してから、内容を見せます（「OFZA に記録する」を押すまで書きません）';
      bt.onclick = () => { $('runMsg').textContent = ''; return withRunLock(() => runRecordOneRow(i)); };
      st.appendChild(bt);
    }
    const dt = td(shown ? (shown.detail || '') + (shown.sheetNote ? `（シート：${shown.sheetNote}）` : '') : '');
    // 会社名・電話番号が分からない行は、Google で探すボタン（開くだけ。自動では読み取らない）
    if (shown && shown.kind !== 'done') {
      const name = it.company || it.yago || shown.found_name || '';
      const phone = it.phone || shown.found_phone || '';
      const lacks = (!name && !it.url) || !phone || shown.need;
      if (lacks && (phone || name)) {
        const a = document.createElement('a'); a.className = 'gsearch'; a.target = '_blank'; a.rel = 'noopener';
        const q = !name ? phone : name;
        a.href = 'https://www.google.com/search?q=' + encodeURIComponent(q);
        a.textContent = `🔍 Googleで探す（${q}）`;
        dt.appendChild(document.createElement('br')); dt.appendChild(a);
      }
    }
    if (shown && shown.log) {
      const det = document.createElement('details');
      const sm = document.createElement('summary'); sm.textContent = '検索の記録'; sm.style.marginTop = '4px';
      const pre = document.createElement('div'); pre.style.cssText = 'white-space:pre-wrap;font-size:12px;color:var(--sub);margin-top:4px';
      pre.textContent = shown.log;
      det.appendChild(sm); det.appendChild(pre); dt.appendChild(det);
    }
    const idTd = td(shown && shown.ofza_id ? String(shown.ofza_id) : '', 'n');
    if (shown && shown.ofza_url) { idTd.textContent = ''; const a = document.createElement('a'); a.href = shown.ofza_url; a.target = '_blank'; a.textContent = String(shown.ofza_id); idTd.appendChild(a); }
    tb.appendChild(tr);
  });

  const any = state.results.some(Boolean) || state.plans.some(Boolean);
  $('btnCsv').classList.toggle('hidden', !any || state.running);
  $('btnCopyOk').classList.toggle('hidden', !isCheck || !state.results.some(r => r && r.kind === 'ok') || state.running);
  const hasDone = !isCheck && state.results.some(r => r && r.kind === 'done');
  $('btnCopyDone').classList.toggle('hidden', !hasDone || state.running);
  $('btnCopyRecorded').classList.toggle('hidden', state.mode !== 'record' || state.running || !state.plans.some(p => p && p.label === '記録済み'));
  $('onlyDoneBox').classList.toggle('hidden', !hasDone);
  const canResume = state.mode === 'record' && !state.running && !state.awaitingConfirm && state.finished && resumeTargets().length > 0;
  $('btnResume').classList.toggle('hidden', !canResume);
  if (canResume) $('btnResume').textContent = `記録できなかった分を再開（${resumeTargets().length} 社）`;
  $('sheetWriteInfo').textContent = state.sheetWrite || '';
}

window.addEventListener('beforeunload', (e) => { if (state.running) { e.preventDefault(); e.returnValue = ''; } });

// 検証用
window.__ofzaTest = {state, runCheck, runRecordPlan, runRecordExecute, withRunLock, renderFixed, pollNow, reloadSettings: async () => { settings = await loadSettings(); $('ssUrl').value = settings.gas_spreadsheet || ''; render(); await renderFixed(); }, setList: (t) => { $('list').value = t; clearTimeout(pasteTimer); refreshPaste(); }, refreshPaste, loadSheetRows, setSrc: (v) => { document.querySelector(`input[name=src][value=${v}]`).click(); }};

// ------------------------------------------------------------------ ログイン（v1.5.20）
// ログインするまで画面（見出し・本文）を出さない。ログイン状態は自分でログアウトするまで続く。
// ほかのタブでログイン・ログアウトしたら、このタブも同じにする
// 画面のロック中（v1.5.23）は、ログインの画面と同じ所でパスワードを聞くが、処理は止めない。進み具合だけ見せる
let lockMode = '';   // '' | 'login' | 'screen'
function applyLock(loggedIn, scr) {
  const mode = !loggedIn ? 'login' : scr ? 'screen' : '';
  const was = lockMode; lockMode = mode;
  document.body.classList.toggle('locked', !!mode);
  $('lockLead').textContent = mode === 'screen' ? '画面をロックしています。パスワードを入れると開きます（処理は止まらずに続いています）' : 'パスワードを入れてログインしてください';
  $('lockBtn').textContent = mode === 'screen' ? 'ロックを解除' : 'ログイン';
  renderLockProgress();
  if (mode && mode !== was) { $('lockPw').value = ''; $('lockErr').textContent = ''; setTimeout(() => $('lockPw').focus(), 0); }
}
function renderLockProgress() {
  const show = lockMode === 'screen' && (state.running || state.finished || state.awaitingConfirm) && state.phase;
  $('lockProgress').classList.toggle('hidden', !show);
  if (show) $('lockProgress').textContent = [state.running ? '処理中：' : '', state.phase, state.speed ? `（${state.speed}）` : ''].join('');
}
setInterval(() => { if (lockMode === 'screen') renderLockProgress(); }, 1000);
async function refreshLock() { applyLock(await authLoggedIn(), await screenLocked()); }
let lockWait = 0;
$('lockForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('lockErr').textContent = ''; $('lockBtn').disabled = true;
  try {
    if (Date.now() < lockWait) await sleep(lockWait - Date.now());
    const pw = $('lockPw').value;
    const ok = lockMode === 'screen' ? await screenUnlock(pw) : await authLogin(pw);
    if (ok) { await refreshLock(); if (lockMode === '') { refreshConn(); renderFixed(); } }
    else { lockWait = Date.now() + 1000; $('lockErr').textContent = 'パスワードが違います'; $('lockPw').select(); }
  } finally { $('lockBtn').disabled = false; }
});
$('lockShow').onclick = () => { const t = $('lockPw').type === 'password'; $('lockPw').type = t ? 'text' : 'password'; $('lockShow').textContent = t ? '隠す' : '表示'; };
$('btnLogout').onclick = async () => {
  if (state.running) { $('runMsg').textContent = '実行中はログアウトできません。処理を続けたまま閉じるときは「画面をロック」を押してください（止めてからならログアウトできます）'; return; }
  await authLogoutAll();
  await refreshLock();
};
$('btnScreenLock').onclick = async () => { await screenLock(); await refreshLock(); };
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !(ch.auth || ch.screen_lock)) return;
  authLoggedIn().then(async ok => { if (!ok && state.running) state.stop = true; applyLock(ok, await screenLocked()); });
});

(async () => {
  await refreshLock();
  settings = await loadSettings();
  $('ssUrl').value = settings.gas_spreadsheet || '';
  fillFieldOptions(KNOWN_FIELDS);
  showTemplate();
  $('recPhoneOnly').checked = !!settings.phone_only_record;
  $('recMovedPhone').checked = settings.moved_phone_update !== false;
  $('recAllPhones').checked = settings.phone_all_site !== false;
  updateRecPreview();
  render();
  refreshConn();
  showView(location.hash === '#settings' ? 'settings' : 'main');
  if (location.hash === '#settings') { fillSettingsForm(); renderDiagCreate(); }
  if (settings.fixed_mode) { state.src = 'fixed'; document.querySelector('input[name=src][value=fixed]').checked = true; render(); }
  renderFixed();
  autoRecordCheck();
})();

// ------------------------------------------------------------------ 営業オート管理からの自動の記録（v1.6.0）
// 画面の「記録の準備」→（人の確認）→「OFZA に記録する」と同じ関数を、そのまま順に呼ぶ。準備（登録の確認）・一覧内の重複・
// 書く前後の読み直し・同じ登録への書き込みを1つずつ・失敗時の確かめ直し、はすべて同じ。
// 人が見て外していた行の代わりに、次の行は書かずに残す（「外した」として表示。統合ブックでは要確認になり、送りません）：
//   ・電話番号だけが合う登録への追記（設定で許可していても、自動では書かない）
//   ・準備で「記録しない」「要確認」「記録済み」などになった行（もともと書かない）
const AUTO_RECORD_FRESH_MS = 10 * 60000;
let autoRecording = false;
async function autoRecordCheck() {
  const {auto_record: a} = await chrome.storage.local.get('auto_record');
  if (!a || a.state !== 'starting' || Date.now() - (a.at || 0) > AUTO_RECORD_FRESH_MS || autoRecording) return;
  if (state.running || state.awaitingConfirm) { await chrome.storage.local.set({auto_record: {...a, state: 'busy', message: 'OFZA 照合ツールの画面で別の処理を実行中です（終わったら、もう一度頼んでください）'}}); return; }
  autoRecording = true;
  const put = (o) => chrome.storage.local.set({auto_record: {...a, ...o, updatedAt: Date.now()}});
  try {
    await put({state: 'running', phase: '記録の準備'});
    settings = await loadSettings();
    if (!settings.fixed_mode || !settings.fixed_record_gate) throw new Error('統合ブックとつないでいないため、自動の記録はしません');
    state.src = 'fixed'; document.querySelector('input[name=src][value=fixed]').checked = true;
    state.mode = 'record';
    $('runMsg').textContent = '';
    $('recDate').value = localISO(new Date()); updateRecPreview();
    render();
    const r1 = await withRunLock(runRecordPlan);
    if (r1 === 'busy') throw new Error('自動処理（照合）の実行中のため、記録できませんでした。照合が終わってから、もう一度頼みます');
    const msg = $('runMsg').textContent;
    if (/会社の一覧がありません/.test(msg)) { await put({state: 'done', planned: 0, recorded: 0, skipped: 0, message: '記載OK の行はありませんでした'}); return; }
    if (msg && !state.awaitingConfirm && !state.finished) throw new Error(msg);
    const planned = state.plans.filter(Boolean);
    const count = (a2) => planned.filter(p => p.action === a2).length;
    if (!state.awaitingConfirm) { await put({state: 'done', planned: planned.length, recorded: 0, skipped: planned.length, message: state.phase || '記録する会社はありません'}); return; }
    // 自動では書かない行を外す
    state.excluded = new Set(state.items.map((it, i) => i).filter(i => state.plans[i] && state.plans[i].action === 'append' && /電話のみ一致/.test(state.plans[i].label || '')));
    await put({state: 'running', phase: 'OFZA に記録', planned: planned.length, append: count('append'), create: count('create'), held: state.excluded.size});
    await withRunLock(runRecordExecute);
    const done = state.results.filter(r => r && r.kind === 'done').length;
    const failed = state.results.filter(r => r && r.kind === 'error').length;
    await put({state: 'done', planned: planned.length, recorded: done, failed, held: state.excluded.size, skipped: state.results.filter(r => r && r.kind === 'skip').length, checked: state.fixedChecked || 0, message: state.phase + (state.sheetWrite ? '／' + state.sheetWrite : '')});
  } catch (e) {
    await put({state: 'error', message: String(e && e.message || e)});
  } finally { autoRecording = false; render(); }
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.auto_record && ch.auto_record.newValue && ch.auto_record.newValue.state === 'starting') autoRecordCheck(); });

// ------------------------------------------------------------------ デバッグ情報（v1.5.16）
function dbgStatus() { return [state.phase, state.speed].filter(Boolean).join('　'); }
function dbgNow() { return dbgText({mask: $('dbgMask').checked, version: chrome.runtime.getManifest().version, settings, status: dbgStatus()}); }
setInterval(() => { if ($('dbgBox').open && (state.running || !$('dbgPre').textContent)) $('dbgPre').textContent = dbgNow(); }, 1000);
$('dbgBox').addEventListener('toggle', () => { if ($('dbgBox').open) $('dbgPre').textContent = dbgNow(); });
$('dbgMask').onchange = () => { $('dbgPre').textContent = dbgNow(); };
async function dbgAll() {
  let bg = '';
  try {
    const r = await chrome.runtime.sendMessage({target: 'background', type: 'dbg-dump', mask: $('dbgMask').checked});
    if (r && r.text) bg = '\n\n==================== 自動処理（バックグラウンド）の記録 ====================\n' + r.text;
  } catch (e) {}
  return dbgNow() + bg;
}
$('btnDbgSave').onclick = async () => {
  const text = await dbgAll();
  const a = document.createElement('a');
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  a.href = URL.createObjectURL(new Blob([text], {type: 'text/plain'}));
  a.download = `ofza-debug-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.txt`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  $('dbgMsg').textContent = `保存しました（${a.download}）`;
};
$('btnDbgCopy').onclick = async () => {
  const text = await dbgAll();
  await copyText(text);
  $('dbgMsg').textContent = 'コピーしました。このまま貼り付けて送れます';
};

// ------------------------------------------------------------------ OFZA の写し（v1.5.27）
// 実行の前に、全件ナビの更新日を見て、新しければ読み直す。読めなければ、持っている写し（無ければ写しなし＝全部 OFZA で検索）で続ける
async function mirrorPrepare() {
  if (!settings.mirror_enabled) return;
  try {
    const r = await mirrorSync(settings, (t) => { state.phase = t; render(); });
    if (!r.same) dbgEvent('写し', `写しを読み込みました（${r.count.toLocaleString()} 件）`);
  } catch (e) {
    await mirrorLoad();
    $('runMsg').textContent = `写しを新しくできませんでした（${e.message}）。` + (mirror.ready ? `前に読み込んだ${mirrorLabel()}で続けます` : '今回はすべて OFZA で検索します');
  }
  renderMirrorMsg();
}
function renderMirrorMsg() {
  const el = $('mirrorMsg'); if (!el) return;
  el.textContent = mirror.ready ? `${mirrorLabel()}・読み込み ${new Date(mirror.syncedAt).toLocaleString('ja-JP')}` : '（まだ読み込んでいません）';
}
$('btnMirrorSync').onclick = async () => {
  const s2 = {...settings, ...formSettings()};
  $('btnMirrorSync').disabled = true;
  try {
    const r = await mirrorSync(s2, (t) => { $('mirrorMsg').textContent = t; }, true);
    $('mirrorMsg').textContent = `読み込みました：${mirrorLabel()}`;
  } catch (e) { $('mirrorMsg').textContent = e.message; }
  finally { $('btnMirrorSync').disabled = false; }
};
mirrorLoad().then(renderMirrorMsg);
