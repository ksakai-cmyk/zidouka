// ツール画面: 条件設定 → 検索 → サイト確認 → 判定 → CSV
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DEFAULT_CFG = {
    purpose: 'phone', targetKinds: [], kindWords: {}, excludeOrg: true, japanOnly: true, industryCheck: true, industryWords: '', srcMode: 'search', listUrl: '', detailPattern: '', siteMaxPages: 10000, checkOfficial: true, hostInterval: 1,
    engine: 'google', braveKey: '', onCaptcha: 'manual', bringFront: true, notify: true, snsLogin: false, debug: false, site: '', customUrl: '', keywords: '', exact: true, autoExtra: true, extraWords: '',
    splitArea: false, areas: [], autoSplit: true, stopPreset: 'standard', maxQueries: 500, maxHours: 3, pagesPerQuery: 5, searchDelay: 8, excludes: LS.DEFAULT_EXCLUDES.join('\n'),
    empMin: '', empMax: '', capMin: '', capMax: '', foundFrom: '', foundTo: '', keepUnknown: false,
    activeSource: 'both', enActivity: true, enEmail: true, enAddress: true, enPhone: false, enTarget: 'ok', enAuto: true, enDepth: 'thorough',
    activeMode: 'none', activeNum: 6, activeUnit: 'month', activeFrom: '', activeTo: '', keepNoDate: false, concurrency: 4, formRender: 'auto', capEmpMode: 'and', unknownMode: 'review', searchFocus: 'auto', salesNgMode: 'review',
  };
  const FIELDS = ['excludeOrg', 'japanOnly', 'industryCheck', 'industryWords', 'activeSource', 'enActivity', 'enEmail', 'enAddress', 'enPhone', 'enTarget', 'enAuto', 'enDepth', 'autoSplit', 'stopPreset', 'maxQueries', 'maxHours', 'snsLogin', 'listUrl', 'detailPattern', 'siteMaxPages', 'checkOfficial', 'hostInterval', 'engine', 'braveKey', 'onCaptcha', 'bringFront', 'notify', 'site', 'customUrl', 'keywords', 'exact', 'autoExtra', 'extraWords', 'splitArea', 'pagesPerQuery', 'searchDelay', 'excludes',
    'empMin', 'empMax', 'capMin', 'capMax', 'foundFrom', 'foundTo', 'activeMode', 'activeNum', 'activeUnit', 'activeFrom', 'activeTo', 'keepNoDate', 'concurrency', 'formRender', 'capEmpMode', 'unknownMode', 'searchFocus', 'salesNgMode'];
  const PURPOSE_HINT = {
    phone: '電話番号が見つかった企業だけ残します（FAX番号は除きます）',
    email: 'メールアドレスが見つかった企業だけ残します',
    contact: 'お問い合わせの入力フォームを確かめられた企業だけ一致にします（フォームのない問い合わせページ・開けなかったページは要確認）',
  };

  let cfg = { ...DEFAULT_CFG };
  // 前の版の設定を引き継ぐ（「記載がない企業も残す」→「記載がないとき: 一致に残す」）
  function migrateCfg(c) {
    if (c.keepUnknown === true && !c._unknownMigrated) { c.unknownMode = 'keep'; }
    c._unknownMigrated = true;
    return c;
  }
  let sites = [];
  let siteMap = new Map();
  let search = null;
  let crawling = false;
  let activeWorkers = 0;

  // ------------------------------------------------------------ 設定フォーム
  function buildAreaUI() {
    $('prefs').innerHTML = LS.PREFS.map((p) => `<label><input type="checkbox" value="${p}">${p}</label>`).join('');
    $('regions').innerHTML = '<button data-r="__all">全国</button><button data-r="__none">クリア</button>' +
      Object.keys(LS.REGIONS).map((r) => `<button data-r="${r}">${r}</button>`).join('');
    $('regions').addEventListener('click', (e) => {
      const r = e.target.dataset.r;
      if (!r) return;
      const boxes = [...$('prefs').querySelectorAll('input')];
      if (r === '__all') boxes.forEach((b) => (b.checked = true));
      else if (r === '__none') boxes.forEach((b) => (b.checked = false));
      else {
        const set = new Set(LS.REGIONS[r]);
        const target = boxes.filter((b) => set.has(b.value));
        const allOn = target.every((b) => b.checked);
        target.forEach((b) => (b.checked = !allOn));
      }
      readForm();
    });
  }

  function writeForm() {
    document.querySelector(`input[name=purpose][value="${cfg.purpose}"]`).checked = true;
    document.querySelector(`input[name=srcMode][value="${cfg.srcMode || 'search'}"]`).checked = true;
    document.querySelectorAll('input[name=kind]').forEach((i) => { i.checked = (cfg.targetKinds || []).includes(i.value); });
    for (const k of EX.KIND_KEYS) $('kw-' + k).value = (cfg.kindWords && cfg.kindWords[k]) || EX.KIND_DEFAULT[k].words.split(' ').join(' ');
    for (const f of FIELDS) {
      const el = $(f);
      if (el.type === 'checkbox') el.checked = !!cfg[f];
      else el.value = cfg[f] == null ? '' : cfg[f];
    }
    const set = new Set(cfg.areas || []);
    $('prefs').querySelectorAll('input').forEach((b) => (b.checked = set.has(b.value)));
    updateFormUI();
    if (typeof updateColsNote === 'function') updateColsNote();
  }

  function readForm() {
    cfg.purpose = document.querySelector('input[name=purpose]:checked').value;
    cfg.srcMode = document.querySelector('input[name=srcMode]:checked').value;
    cfg.targetKinds = [...document.querySelectorAll('input[name=kind]:checked')].map((i) => i.value);
    cfg.kindWords = {};
    for (const k of EX.KIND_KEYS) { const v = $('kw-' + k).value.trim(); if (v && v.replace(/\s+/g, ' ') !== EX.KIND_DEFAULT[k].words) cfg.kindWords[k] = v; }
    for (const f of FIELDS) {
      const el = $(f);
      if (el.type === 'checkbox') cfg[f] = el.checked;
      else if (el.type === 'number') cfg[f] = el.value === '' ? '' : +el.value;
      else cfg[f] = el.value;
    }
    cfg.areas = [...$('prefs').querySelectorAll('input:checked')].map((b) => b.value);
    cfg.pagesPerQuery = Math.min(1000, Math.max(1, +cfg.pagesPerQuery || 5));
    cfg.searchDelay = Math.max(3, +cfg.searchDelay || 8);
    cfg.concurrency = Math.min(8, Math.max(1, +cfg.concurrency || 4));
    chrome.storage.local.set({ lead_config: cfg });
    updateFormUI();
    scheduleRender();
  }

  function updateFormUI() {
    $('purpose-hint').textContent = PURPOSE_HINT[cfg.purpose];
    const KL = { company: '会社', shop: '店舗', clinic: 'クリニック・医院' };
    $('kind-hint').textContent = (cfg.targetKinds || []).length
      ? `${cfg.targetKinds.map((k) => KL[k]).join('・')}の特徴があるサイトだけ残します（会社：会社概要・代表取締役・資本金…／店舗：営業時間・定休日・メニュー…／医院：診療時間・休診日・院長…）。`
      : '選んでいないので、種類では絞りません。サイトに出てくる特徴のことばで、会社・店舗・医院を判定できます。';
    $('auto-extra-list').textContent = '（' + LS.extrasFor(cfg).join(' / ') + '）';
    const siteMode = cfg.srcMode === 'site', mapsMode = cfg.srcMode === 'maps';
    $('site-fields').hidden = !siteMode;
    $('search-fields').hidden = siteMode;
    $('search-fields').classList.toggle('maps-mode', mapsMode);
    $('maps-hint').hidden = !mapsMode;
    $('btn-search').textContent = siteMode ? '▶ 掲載企業を集める' : mapsMode ? '▶ マップで集める' : '▶ 検索して集める';
    EX.setHostInterval((+cfg.hostInterval || 1) * 1000);
    $('custom-wrap').hidden = mapsMode || cfg.engine !== 'custom';
    $('api-wrap').hidden = mapsMode || cfg.engine !== 'brave';
    $('captcha-wrap').hidden = !mapsMode && cfg.engine === 'brave';
    $('act-recent').hidden = cfg.activeMode !== 'recent';
    $('act-range').hidden = cfg.activeMode !== 'range';
    $('area-wrap').hidden = !cfg.splitArea;
    if (cfg.activeSource !== 'site' && !cfg.enActivity) { cfg.enActivity = true; $('enActivity').checked = true; }
    $('active-src-hint').textContent = cfg.activeSource === 'site' ? 'サイトに日付が載っていない会社は判定できません。'
      : '⑥「名前で追加検索」の「活動」で、会社名を検索した結果から判定します（Googleでは期間を指定して検索するので、期間内に本人の結果があれば「活動あり」）。期間を変えた場合、Google以外は結果の日付で判定し直します。';
    updateEnrichEstimate();
    const P = LS.STOP_PRESETS[cfg.stopPreset] || LS.STOP_PRESETS.standard;
    $('stop-hint').textContent = `新しい企業が出なくなった検索を早めに切り上げます（5ページ目以降は、直近${P.lowN}ページで新しい企業が${P.lowMax}件以下でも次へ）。地域を細かく分けたときは、直近${P.groupN}回の検索で新しい企業が合計${P.groupMin}件未満なら、その県の残りの地域も飛ばします。`;
    const syn = LS.synonymsFor(cfg.keywords);
    $('syn-wrap').hidden = !syn.length;
    $('syn-list').innerHTML = syn.map((w) => `<button type="button" data-syn="${esc(w)}">＋ ${esc(w)}</button>`).join('');
    const qcfg = mapsMode ? LS.mapsCfg(cfg) : cfg;
    const qs = LS.buildQueries(qcfg);
    const api = !mapsMode && cfg.engine === 'brave';
    const per = mapsMode ? 1 : api ? Math.min(10, cfg.pagesPerQuery) : cfg.pagesPerQuery;
    const secPerPage = mapsMode ? (+cfg.searchDelay || 8) + 30 : api ? 1.5 : (+cfg.searchDelay || 8) + 3; // マップは一覧のスクロールに約30秒
    const pagesAll = qs.length * per;
    const minAll = pagesAll * secPerPage / 60;
    const fmtMin = (m) => m >= 60 ? `約${(m / 60).toFixed(1)}時間` : `約${Math.max(1, Math.round(m))}分`;
    // どの上限で止まりそうか
    const maxQ = +cfg.maxQueries || Infinity, maxMin = (+cfg.maxHours || Infinity) * 60;
    let stopLine;
    if (qs.length > maxQ) stopLine = `<li class="warnline">検索回数の上限（${cfg.maxQueries}回）が、最初に予定している検索（${qs.length}回）より少ないため、途中で止まります</li>`;
    else if (minAll > maxMin) stopLine = `<li class="warnline">全部のページを見ると${fmtMin(minAll)}かかるため、時間の上限（${cfg.maxHours}時間）で止まる可能性があります。実際は結果が尽きたり見切ったりして早く終わることが多いです</li>`;
    else stopLine = `<li>上限（${cfg.maxQueries || '-'}回・${cfg.maxHours || '-'}時間）には届かない見込みです</li>`;
    const ex = qs.slice(0, 3).map((q) => `<code>${esc((q === '*' ? '' : q) + (!mapsMode && LS.siteOf(cfg) ? ' site:' + LS.siteOf(cfg) : ''))}</code>`).join('') + (qs.length > 3 ? `<code>…ほか ${qs.length - 3}回</code>` : '');
    $('qprev').innerHTML = qs.length
      ? `<b>実行の予定</b><ul>
          <li>最初に予定している検索：<b>${qs.length.toLocaleString()}回</b>（${mapsMode ? 'キーワード×地域の組み合わせ・Googleマップ' : 'キーワード×地域×補助語の組み合わせ'}）</li>
          ${mapsMode ? `<li>1回の検索で：マップの一覧を最後まで読みます（最大120件ほど・1回 約30秒）</li>
          <li>検索だけの目安：${fmtMin(minAll)}（このあと公式サイトの確認があります）</li>`
          : `<li>1回の検索で：最大 ${per}ページ（約${(per * (api ? 20 : 10)).toLocaleString()}件）</li>
          <li>全部のページを見た場合：最大 ${pagesAll.toLocaleString()}ページ・${fmtMin(minAll)}${api ? `・API費用 約${(pagesAll * 5 / 1000).toFixed(2)}ドル` : ''}</li>`}
          ${stopLine}
          ${cfg.autoSplit !== false ? '<li>取りきれない検索は自動で細かい地域に分けるので、検索回数は増えることがあります（上限までで止まります）</li>' : ''}
        </ul>${ex}`
      : 'キーワードを入れると、ここに実行の予定が表示されます';
  }

  // ------------------------------------------------------------ 保存と同期
  function setSites(arr) {
    sites = arr || [];
    siteMap = new Map(sites.map((s) => [s.key, s]));
  }
  function mergeFromStorage(arr) {
    let added = 0;
    for (const s of arr || []) {
      if (!siteMap.has(s.key)) { sites.push(s); siteMap.set(s.key, s); added++; }
    }
    return added;
  }

  let saving = false, saveAgain = false, saveTimer = null;
  async function saveSites() {
    if (saving) { saveAgain = true; return; }
    saving = true;
    try {
      const { lead_sites } = await chrome.storage.local.get('lead_sites');
      mergeFromStorage(lead_sites); // 検索タブが追加した分を取り込んでから書く
      await chrome.storage.local.set({ lead_sites: sites });
    } finally {
      saving = false;
      if (saveAgain) { saveAgain = false; saveSites(); }
    }
  }
  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; saveSites(); }, 2500);
  }

  setInterval(() => { if (searchActive() || crawling) scheduleRender(); }, 5000);

  // 見張り: 検索タブが一定時間進まなければ、今のクエリを開き直す
  let lastSearchChange = Date.now();
  setInterval(async () => {
    // 時間を置いて自動再開
    if (search && search.phase === 'searchPaused' && search.resumeAt && Date.now() >= search.resumeAt) {
      search.resumeAt = null;
      resumeAll();
      return;
    }
    if (!searchActive() || search.api || search.site) return;
    if (Date.now() - lastSearchChange < (cfg.searchDelay || 8) * 1000 + 40000) return;
    lastSearchChange = Date.now();
    const url = LS.searchURL(cfg, search);
    try { await chrome.tabs.update(search.tabId, { url }); }
    catch (e) {
      const t = await chrome.tabs.create({ url: 'about:blank', active: false });
      search.tabId = t.id;
      await chrome.storage.local.set({ lead_search: search });
      await chrome.tabs.update(t.id, { url });
    }
  }, 5000);

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.lead_search) {
      lastSearchChange = Date.now();
      const prev = search;
      search = ch.lead_search.newValue || null;
      if (search && search.phase === 'searchDone' && prev && prev.phase === 'search') {
        if (search.tabId) chrome.tabs.remove(search.tabId).catch(() => {});
        if (search.enrich) {
          const filled = sites.filter((x) => x.data && (x.data.enriched || []).length).length;
          const m = `名前で追加検索が完了しました（${search.queriesRun}回）。${filled}社で項目を補いました。条件に一致: ${countOk()}社`;
          setMsg(m); addLog('info', '名前検索', m);
          notify(m, { tabId: appTabId, button: '結果を見る' });
          saveSites();
          hubAfterRun();
        }
      }
      if (search && search.phase === 'search' && !search.enrich && !crawling) startCrawl(true);
      if (search && search.phase === 'searchPaused' && search.blocked && !search.blockHandled) handleBlock();
      scheduleRender();
    }
    if (ch.lead_sites) {
      const nv = ch.lead_sites.newValue;
      if (!nv) { if (!crawling) setSites([]); }
      else if (mergeFromStorage(nv) && !crawling && hasPending()) startCrawl(true);
      scheduleRender();
    }
  });

  // ------------------------------------------------------------ 実行の単位（始めたときの設定を固定する）
  // 実行中に画面の設定を変えても、集める・確認するときの設定は変わらない（以前は途中の変更が混ざった）
  let runCfg = null, runId = '';
  const fmtRunId = (t) => { const d = new Date(t + 9 * 3600000).toISOString(); return d.slice(2, 10).replace(/-/g, '') + '-' + d.slice(11, 16).replace(':', ''); };
  const KIND_JA = { company: '会社', shop: '店舗', clinic: 'クリニック・医院' };
  const PURPOSE_JA = { phone: '電話', email: 'メール', contact: '問い合わせ' };
  function settingsLine(c) {
    const w = EX.activeWindow(c);
    return `用途=${PURPOSE_JA[c.purpose]}必須 ／ 狙う対象=${(c.targetKinds || []).map((k) => KIND_JA[k]).join('・') || '指定なし'} ／ 業種の確認=${c.industryCheck !== false && c.industryWords ? c.industryWords : 'なし'} ／ 活動=${w ? w.label : 'なし'}（日付なし: ${c.keepNoDate ? '残す' : '要確認'}） ／ 公的機関・紹介サイト除外=${c.excludeOrg !== false ? 'オン' : 'オフ'} ／ 集め方=${c.srcMode} ／ キーワード=${LS.lines(c.keywords).join(' | ') || '-'} ／ 補助語=${c.autoExtra ? 'オン' : 'オフ'}`;
  }
  function beginRun(kind) {
    runCfg = JSON.parse(JSON.stringify(cfg));
    runId = fmtRunId(Date.now());
    addLog('info', '実行', `[${runId}] ${kind}を始めます。設定: ${settingsLine(runCfg)}`);
    return runCfg;
  }
  const workCfg = () => runCfg || cfg;
  const isRunning = () => crawling || searchActive();
  // 実行中は条件の欄を変えられないようにする（一時停止すると変えられる）
  const LOCK_FREE = new Set(['notify', 'bringFront', 'filter', 'log-level']);
  function applyLock() {
    const on = isRunning();
    const box = document.querySelector('.wrap > div:first-child');
    if (!box) return;
    box.querySelectorAll('input, select, textarea, button').forEach((el) => {
      if (LOCK_FREE.has(el.id)) return;
      if (on) { if (!el.disabled) { el.disabled = true; el.dataset.locked = '1'; } }
      else if (el.dataset.locked) { el.disabled = false; delete el.dataset.locked; }
    });
    $('lock-note').hidden = !on;
  }

  // 始める前の確認（設定の要点と、前のデータの扱い）
  function confirmStart(queries, title) {
    return new Promise((resolve) => {
      const c = cfg, w = EX.activeWindow(c);
      const prev = sites.length;
      const qlist = queries.map((q) => `<li><code>${esc(q === '*' ? '（キーワードなし）' : q)}</code></li>`).join('');
      $('start-body').innerHTML = `<h2 style="margin:0 0 10px;font-size:16px">${esc(title)}の前の確認</h2>
        <table class="kv">
          <tr><th>用途（必須）</th><td><b>${PURPOSE_JA[c.purpose]}</b>${c.purpose === 'contact' ? '（一般のお問い合わせページ。予約・LINEだけのときは要確認）' : c.purpose === 'email' ? '（代表のアドレス。採用用だけのときは要確認）' : ''}</td></tr>
          <tr><th>狙う対象</th><td>${(c.targetKinds || []).map((k) => KIND_JA[k]).join('・') || '<span class="warnline">指定なし（種類で絞りません）</span>'}</td></tr>
          <tr><th>業種の確認</th><td>${c.industryCheck !== false && String(c.industryWords || '').trim() ? esc(c.industryWords) : '<span class="warnline">なし</span>'}</td></tr>
          <tr><th>活動の確認</th><td>${w ? esc(w.label) + `／日付が見つからないとき: <b>${c.keepNoDate ? '一致に残す' : '要確認に回す'}</b>` : 'しない'}</td></tr>
          <tr><th>除外</th><td>${c.excludeOrg !== false ? '公立・公的な病院（市立・県立・大学病院・赤十字・済生会・厚生連など）、学会・協会、紹介・求人サイト' : '<span class="warnline">しない</span>'}</td></tr>
          <tr><th>検索（${queries.length.toLocaleString()}回）</th><td><details${queries.length <= 6 ? ' open' : ''}><summary>検索する言葉をすべて見る</summary><ul class="qlist">${qlist}</ul></details></td></tr>
        </table>
        ${prev ? `<div class="warnline" style="margin:10px 0 4px">前のデータが ${prev.toLocaleString()}社 残っています。残したまま始めると、前の条件で集めた行と混ざります。</div>` : ''}
        <div class="actions" style="margin-top:12px">
          ${prev ? '<button class="pri" data-go="clear">前のデータを消して始める（おすすめ）</button><button data-go="keep">残して追加する</button>' : '<button class="pri" data-go="keep">始める</button>'}
          <button data-go="cancel">やめる</button>
        </div>`;
      $('start-modal').hidden = false;
      const done = (v) => { $('start-modal').hidden = true; $('start-body').onclick = null; resolve(v); };
      $('start-body').onclick = (e) => { const b = e.target.closest('[data-go]'); if (b) done(b.dataset.go); };
      $('start-close').onclick = () => done('cancel');
    });
  }
  async function clearData() {
    setSites([]);
    search = null;
    await chrome.storage.local.remove(['lead_sites', 'lead_search']);
  }
  // 始める前の共通の確認。false なら始めない
  async function preStart(queries, title) {
    if (await anotherAppOpen()) return false;
    // 管理ツールからの補充の依頼では、確認画面を出さずに前のデータを残して追加する（統合ブックの側で重複を除く）
    const go = hubAutoStart ? 'keep' : await confirmStart(queries, title);
    if (go === 'cancel') { setMsg('開始をやめました。'); return false; }
    if (go === 'clear') { await clearData(); addLog('info', '実行', '前のデータを消してから始めます'); }
    else if (sites.length) addLog('warn', '実行', `前のデータ ${sites.length}社 を残したまま追加します`);
    return true;
  }

  // ------------------------------------------------------------ 検索
  async function startSearch() {
    readForm();
    if (isRunning()) { setMsg('実行中です。止めてから始めてください。', true); return; }
    if (cfg.srcMode === 'site') return startSiteCrawl();
    if (cfg.industryCheck !== false && !String(cfg.industryWords || '').trim()) {
      const w = [...new Set(EX.suggestIndustryWords(cfg.keywords).concat(LS.synonymsFor(cfg.keywords).slice(0, 4)))];
      if (w.length) { cfg.industryWords = w.join(', '); $('industryWords').value = cfg.industryWords; chrome.storage.local.set({ lead_config: cfg }); addLog('info', '準備', `業種の確認ワードをキーワードから入れました: ${cfg.industryWords}（①で変えられます）`); }
    }
    if (cfg.srcMode === 'maps') return startMapsSearch();
    const plan = LS.buildPlan(cfg);
    const queries = plan.map((x) => x.q);
    if (!queries.length) { setMsg('キーワードか対象サイトを入れてください。サイトの掲載企業を全部取るときは、上で「サイトの掲載企業を全部取る」を選んでください。', true); return; }
    if (cfg.engine === 'custom' && !/\{q\}/.test(cfg.customUrl)) { setMsg('検索URLに {q} を入れてください。', true); return; }
    if (cfg.engine === 'brave' && !cfg.braveKey.trim()) { setMsg('Brave Search API のキーを入れてください。', true); return; }
    if (!(await preStart(queries, '検索'))) return;
    beginRun('検索');
    preflight(queries);
    if (cfg.engine === 'brave') {
      search = { runId, cfg: runCfg, phase: 'search', api: true, queries, qmeta: plan, queryIndex: 0, queryPage: 0, tabId: null, pagesDone: 0, queriesRun: 0, startedAt: Date.now(), apiCalls: 0, message: '検索を開始しました（API）' };
      await chrome.storage.local.set({ lead_search: search, lead_config: cfg });
      runApiSearch();
      startCrawl(true);
      render();
      return;
    }
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    search = { runId, cfg: runCfg, phase: 'search', queries, qmeta: plan, queryIndex: 0, queryPage: 0, tabId: tab.id, pagesDone: 0, queriesRun: 0, startedAt: Date.now(), message: '検索を開始しました' };
    await chrome.storage.local.set({ lead_search: search, lead_config: cfg });
    await chrome.tabs.update(tab.id, { url: LS.buildURL(cfg, queries[0], 0) });
    startCrawl(true);
    render();
  }

  // Googleマップで集める（「集め方」で選んだときだけ）
  // ツールの画面が2つ開いていると、同時に集めて設定と結果が混ざる
  async function anotherAppOpen() {
    try {
      const ctx = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [chrome.runtime.getURL('app.html')] });
      if (ctx.length > 1) { setMsg(`このツールの画面が ${ctx.length} つ開いています。同時に集めると設定と結果が混ざるので、ほかの画面を閉じてから始めてください。`, true); return true; }
    } catch (e) {}
    return false;
  }

  async function startMapsSearch() {
    const mc = LS.mapsCfg(cfg);
    const plan = LS.buildPlan(mc).filter((x) => x.q && x.q !== '*');
    const queries = plan.map((x) => x.q);
    if (!queries.length) { setMsg('キーワードを入れてください（例: 歯科、美容室）。', true); return; }
    if (!(await preStart(queries, 'Googleマップでの収集'))) return;
    beginRun('Googleマップでの収集');
    preflight(queries);
    addLog('info', '準備', 'Googleマップで集めます（店名・電話・住所・カテゴリはマップの情報、公式サイトはメール・問い合わせ・活動の確認に使います）');
    // マップは画面に出ていないと一覧が読み込まれないため、作業の邪魔にならない小さな別ウィンドウで開く
    let tab;
    try { const w = await chrome.windows.create({ url: 'about:blank', focused: false, width: 900, height: 800, type: 'normal' }); tab = w.tabs[0]; }
    catch (e) { tab = await chrome.tabs.create({ url: 'about:blank', active: false }); }
    search = { runId, cfg: runCfg, phase: 'search', engine: 'gmaps', queries, qmeta: plan, queryIndex: 0, queryPage: 0, tabId: tab.id, pagesDone: 0, queriesRun: 0, startedAt: Date.now(), message: 'Googleマップでの検索を開始しました' };
    await chrome.storage.local.set({ lead_search: search, lead_config: cfg });
    await chrome.tabs.update(tab.id, { url: LS.buildURL(mc, queries[0], 0) });
    startCrawl(true);
    render();
  }

  async function pauseAll() {
    crawling = false;
    if (search && search.phase === 'search') {
      search.phase = 'searchPaused';
      search.message = '一時停止しました。「再開」で続きから実行します。';
      await chrome.storage.local.set({ lead_search: search });
    }
    setMsg('一時停止しました（確認中のサイトが終わり次第止まります）。');
    render();
  }

  async function resumeAll() {
    readForm();
    if (anotherAppOpen && await anotherAppOpen()) return;
    {
      const before = search && search.cfg ? settingsLine(search.cfg) : runCfg ? settingsLine(runCfg) : '';
      runCfg = JSON.parse(JSON.stringify(cfg));
      if (!runId) runId = (search && search.runId) || fmtRunId(Date.now());
      const after = settingsLine(runCfg);
      if (before && before !== after) { runId = runId.replace(/(-r\d+)?$/, (m) => `-r${(+(m.slice(2)) || 0) + 1}`); addLog('warn', '実行', `[${runId}] 設定を変えて再開します。これ以降に集めた行は「取得した回」が ${runId} になります。設定: ${after}`); }
      else addLog('info', '実行', `[${runId}] 再開します`);
      if (search) { search.cfg = runCfg; search.runId = runId; }
    }
    if (search && search.phase === 'searchPaused' && search.site && search.nextUrl) {
      search.phase = 'search';
      search.message = '一覧の読み込みを再開しました';
      await chrome.storage.local.set({ lead_search: search });
      runSiteCrawl();
    } else if (search && search.phase === 'searchPaused' && search.api && search.queryIndex < search.queries.length) {
      search.phase = 'search';
      search.message = '検索を再開しました（API）';
      await chrome.storage.local.set({ lead_search: search });
      runApiSearch();
    } else if (search && search.phase === 'searchPaused' && !search.site && !search.api && search.queryIndex < search.queries.length) {
      let tabId = search.tabId;
      try { await chrome.tabs.get(tabId); } catch (e) { tabId = (await chrome.tabs.create({ url: 'about:blank', active: false })).id; }
      search.phase = 'search';
      search.blocked = false;
      search.awaitingHuman = false;
      search.resumeAt = null;
      search.tabId = tabId;
      search.message = '検索を再開しました';
      await chrome.storage.local.set({ lead_search: search });
      await chrome.tabs.update(tabId, { url: LS.searchURL(cfg, search) });
    }
    startCrawl(true);
    render();
  }

  // ------------------------------------------------------------ 通知
  let appTabId = null;
  chrome.tabs.getCurrent().then((t) => { if (t) appTabId = t.id; }).catch(() => {});
  function notify(message, opt) {
    opt = opt || {};
    chrome.runtime.sendMessage(Object.assign({ type: 'notify', message, notify: cfg.notify !== false }, opt)).catch(() => {});
  }

  // ------------------------------------------------------------ サイトの掲載企業を全部取る
  function normListUrl(u) {
    u = (u || '').trim();
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
    try { return new URL(u).href; } catch (e) { return ''; }
  }

  async function probe() {
    readForm();
    const url = normListUrl(cfg.listUrl);
    if (!url) { $('probe-result').textContent = '一覧ページのURLを入れてください。'; return; }
    $('probe-result').textContent = '読み込み中…';
    const r = await EX.fetch(url);
    if (!r.ok || !r.text) { $('probe-result').textContent = `読み込めませんでした（${r.status ? 'HTTP ' + r.status : r.error}）。URLを確認するか、ログインが必要なら先にChromeでログインしてください。`; return; }
    const a = SC.analyze(r.text, r.url || url, cfg.detailPattern ? SC.userPattern(cfg.detailPattern) : null);
    if (!a.details.length) {
      $('probe-result').innerHTML = '詳細ページへのリンクが見つかりませんでした。<br>・画面表示にJavaScriptが必要なサイトの可能性があります → 一覧を開いて「このページの一覧を取得」を使ってください<br>・「詳細ページの形を指定する」に、詳細ページのURLの形（例: /company/*/）を入れて試してください';
      return;
    }
    const per = a.details.length;
    const est = a.lastPage ? `・最終ページ ${a.lastPage} → 約 <b>${(a.lastPage * per).toLocaleString()}社</b>` : a.next ? '・次のページあり（全体の件数は読みながら判明）' : '・このページのみ';
    $('probe-result').innerHTML = `✓ 詳細ページの形 <b>${esc(a.pattern.label)}</b> ・ このページで <b>${per}社</b> ${est}` +
      a.details.slice(0, 4).map((d) => `<code>${esc(d.title || d.url)}</code>`).join('') +
      (a.next ? `<code>次のページ: ${esc(a.next)}</code>` : '');
  }

  async function startSiteCrawl() {
    const url = normListUrl(cfg.listUrl);
    if (!url) { setMsg('一覧ページのURLを入れてください。', true); return; }
    if (!(await preStart(['掲載ページ: ' + url], '掲載企業の収集'))) return;
    beginRun('掲載企業の収集');
    search = { runId, cfg: runCfg, phase: 'search', site: true, listUrl: url, nextUrl: url, visited: [], pagesDone: 0, zero: 0, queries: [url], queryIndex: 0, queryPage: 0, message: '一覧ページを読み込んでいます' };
    await chrome.storage.local.set({ lead_search: search, lead_config: cfg });
    runSiteCrawl();
    startCrawl(true);
    render();
  }

  let siteRunning = false;
  async function runSiteCrawl() {
    if (siteRunning) return;
    siteRunning = true;
    try {
      let errors = 0;
      const wc = workCfg();
      const userPat = wc.detailPattern ? SC.userPattern(wc.detailPattern) : null;
      while (search && search.phase === 'search' && search.site && search.nextUrl) {
        const r = await EX.fetch(search.nextUrl);
        if (!r.ok || !r.text) {
          errors++;
          if (errors >= 3) { search.phase = 'searchPaused'; search.message = `一覧ページを読み込めません（${r.status ? 'HTTP ' + r.status : r.error}）。時間を置いて「再開」してください。`; break; }
          await LS.sleep(5000);
          continue;
        }
        errors = 0;
        const a = SC.analyze(r.text, r.url || search.nextUrl, userPat || search.pattern || null);
        if (!search.pattern && a.pattern) search.pattern = a.pattern;
        if (a.lastPage) search.lastPage = Math.max(search.lastPage || 0, a.lastPage);
        const { lead_sites } = await chrome.storage.local.get('lead_sites');
        mergeFromStorage(lead_sites);
        const host = LS.domainKey(search.listUrl);
        let added = 0;
        for (const d of a.details) {
          const key = LS.siteKey(d.url, 'page');
          if (siteMap.has(key)) continue;
          const item = { key, url: d.url, title: d.title, query: '掲載: ' + host, mode: 'page' };
          sites.push(item); siteMap.set(key, item); added++;
        }
        addLog(a.details.length ? 'info' : 'warn', '一覧', `${search.nextUrl} → 詳細リンク ${a.details.length}件（形 ${a.pattern ? a.pattern.label : '不明'}）・追加 ${added}・次のページ ${a.next || 'なし'}`);
        search.visited.push(search.nextUrl);
        if (search.visited.length > 5000) search.visited = search.visited.slice(-5000);
        search.pagesDone++;
        search.zero = added ? 0 : (search.zero || 0) + 1;
        const next = a.next && !search.visited.includes(a.next) ? a.next : null;
        if (!a.details.length && search.pagesDone === 1) {
          search.phase = 'searchPaused';
          search.message = '詳細ページへのリンクが見つかりませんでした。「一覧を読み込んで確認」で確かめてください。';
        } else if (!next || search.pagesDone >= cfg.siteMaxPages || search.zero >= 2) {
          search.phase = 'searchDone';
          search.queryIndex = 1;
          search.nextUrl = null;
          search.message = `一覧の読み込み完了: ${search.pagesDone}ページ / ${sites.length.toLocaleString()}社`;
        } else {
          search.nextUrl = next;
          search.message = `一覧 ${search.pagesDone}ページ目${search.lastPage ? ' / ' + search.lastPage : ''}: ${a.details.length}件中 ${added}社を追加`;
        }
        await chrome.storage.local.set({ lead_sites: sites, lead_search: search });
        scheduleRender();
        const { lead_search } = await chrome.storage.local.get('lead_search');
        if (lead_search) search = lead_search; // 一時停止されていないか
      }
      await chrome.storage.local.set({ lead_search: search });
      if (search.phase === 'searchPaused') notify(search.message, { tabId: appTabId });
    } finally {
      siteRunning = false;
      render();
    }
  }

  // ------------------------------------------------------------ 名前で追加検索（補完）
  function updateEnrichEstimate() {
    if (!$('enrich-est')) return;
    const checked = sites.filter((x) => x.data && x.data.ok).length;
    if (!checked) { $('enrich-est').textContent = 'サイトを確認すると、対象の数と検索回数の目安が出ます'; return; }
    const { plan, skippedName } = LS.enrichPlan(sites, cfg, (x) => judgeOf(x));
    const n = new Set(plan.map((p) => p.key)).size;
    const by = {}; plan.forEach((p) => { by[p.field] = (by[p.field] || 0) + 1; });
    const LBL = { activity: '活動', email: 'メール', address: '住所', phone: '電話' };
    const maxN = plan.reduce((a, p) => a + 1 + (p.alts || []).length, 0);
    const fm = (k) => { const m = k * ((+cfg.searchDelay || 8) + 3) / 60; return m >= 60 ? (m / 60).toFixed(1) + '時間' : Math.max(1, Math.round(m)) + '分'; };
    $('enrich-est').innerHTML = plan.length
      ? `対象 <b>${n}社</b>・検索 <b>${plan.length}回</b>${maxN > plan.length ? `（見つからない場合は最大 ${maxN}回）` : ''}・内訳 ${Object.entries(by).map(([k, v]) => `${LBL[k]} ${v}`).join('・')}・約${fm(plan.length)}${maxN > plan.length ? `〜${fm(maxN)}` : ''}${skippedName ? `<br>※名前が短すぎる・読み取れない ${skippedName}社は対象外` : ''}`
      : '補う必要のある企業はありません（または項目が選ばれていません）';
  }

  async function startEnrich(auto) {
    readForm();
    if (searchActive()) { setMsg('検索中は実行できません。終わってから実行してください。', true); return; }
    const { plan } = LS.enrichPlan(sites, cfg, (x) => judgeOf(x));
    if (!plan.length) { if (!auto) setMsg('名前で追加検索をする対象がありません（項目の選択と「対象」を確認してください）。', true); return; }
    if (!auto && await anotherAppOpen()) return;
    if (!auto && plan.length > 300 && !confirm(`名前で追加検索を ${plan.length}回 行います。時間がかかりますが開始しますか？`)) return;
    if (!auto || !runCfg) beginRun('名前で追加検索');
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    search = { runId, cfg: runCfg, phase: 'search', enrich: true, queries: plan.map((p) => p.q), qmeta: plan, queryIndex: 0, queryPage: 0, tabId: tab.id, pagesDone: 0, queriesRun: 0, startedAt: Date.now(), engine: cfg.engine === 'brave' ? 'google' : undefined, message: '名前で追加検索を開始しました' };
    await chrome.storage.local.set({ lead_search: search, lead_config: cfg });
    addLog('info', '名前検索', `開始: ${plan.length}回（${new Set(plan.map((p) => p.key)).size}社）。例: ${plan.slice(0, 3).map((p) => p.q).join(' ／ ')}`);
    await chrome.tabs.update(tab.id, { url: LS.searchURL(cfg, search) });
    render();
  }

  // 検索タブから届いた結果を反映（見つからなかった項目だけ埋める）
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'enrichResult') return;
    const s = siteMap.get(msg.key);
    if (!s || !s.data) return;
    applyEnrich(s, msg.result);
    scheduleSave();
    scheduleRender();
  });
  function applyEnrich(s, r) {
    const d = s.data;
    d.enrich = d.enrich || { done: {} };
    d.enrich.done = d.enrich.done || {};
    d.enrich.done[r.field] = true;
    d.enrich[r.field] = r;
    d.enriched = d.enriched || [];
    const mark = (f) => { if (!d.enriched.includes(f)) d.enriched.push(f); };
    // 名前検索のメールは、公式サイトと同じドメインか公式サイトの結果に載っているものだけ（lib.js で絞り込み済み）
    if (r.field === 'email' && r.emails && r.emails.length && !(d.emails || []).length) { d.emails = r.emails; d.emailFrom = r.source || ''; mark('メール'); }
    if (r.field === 'address' && r.address && !d.address) { d.address = r.address; mark('住所'); }
    if (r.field === 'phone' && r.phones && r.phones.length && !(d.phones || []).length) {
      d.phones = r.phones; d.phoneDetails = r.phones.map((p) => `${p}（名前検索）`); d.phoneSure = '中'; mark('電話');
    }
    if (r.field === 'activity' && (r.hits || (r.dates || []).length)) mark('活動');
  }

  // 全件を確認し直す（名前検索で補った結果は残す）
  // 開けなかった行（再確認待ち）と、問い合わせページを開けなかった行だけを確認し直す
  async function recheckFailed() {
    if (searchActive() || crawling) { setMsg('実行中は使えません。止まってから押してください。', true); return; }
    const list = sites.filter((x) => { if (!x.data) return false; const j = judgeOf(x); return j.issues && j.issues.some((i) => i.code === 'retry' || /開けなかった/.test(i.text || '')); });
    if (!list.length) { setMsg('開けなかった行はありません。'); return; }
    if (await anotherAppOpen()) return;
    beginRun('開けなかった行の確認し直し');
    list.forEach((x) => { if (x.data.enrich) x.keepEnrich = x.data.enrich; delete x.data; });
    await saveSites();
    addLog('info', '確認', `開けなかった行の確認し直しを始めました（${list.length}社）`);
    startCrawl(false);
  }
  async function recheckAll() {
    if (searchActive() || crawling) { setMsg('実行中は使えません。止まってから押してください。', true); return; }
    const n = sites.filter((x) => x.data).length;
    if (!n) return;
    if (await anotherAppOpen()) return;
    if (!confirm(`確認済みの ${n.toLocaleString()}社 をもう一度確認します（名前検索で補った結果は残します）。時間がかかりますがよろしいですか？`)) return;
    beginRun('全件の確認し直し');
    sites.forEach((x) => { if (x.data) { if (x.data.enrich) x.keepEnrich = x.data.enrich; delete x.data; } });
    await saveSites();
    addLog('info', '確認', `全件の確認し直しを始めました（${n}社）`);
    startCrawl(false);
  }

  // ------------------------------------------------------------ 確認画面（CAPTCHA）が出たとき
  const ENGINE_NAME = { google: 'Google', bing: 'Bing', yahoo: 'Yahoo! JAPAN', custom: '指定の検索URL', brave: 'Brave Search API' };
  async function handleBlock() {
    const policy = cfg.onCaptcha || 'manual';
    addLog('warn', '検索', `確認画面（CAPTCHA）で停止（対応: ${policy}）`);
    const cur = search.engine || cfg.engine;
    search.blockHandled = true;
    if (policy === 'manual') { await chrome.storage.local.set({ lead_search: search }); return; }
    if (policy === 'switch' && cur !== 'custom') {
      const tried = search.triedEngines || [cfg.engine];
      const next = ['google', 'bing', 'yahoo'].find((e) => !tried.includes(e));
      if (next) {
        search.triedEngines = tried.concat(next);
        search.engine = next;
        search.blocked = false;
        search.blockHandled = false;
        search.phase = 'searchPaused';
        search.message = `${ENGINE_NAME[cur]}で確認画面が出たため、${ENGINE_NAME[next]}に切り替えて続けます。`;
        await chrome.storage.local.set({ lead_search: search });
        notify(search.message, { tabId: search.tabId });
        resumeAll();
        return;
      }
    }
    if (policy === 'wait' || policy === 'switch') {
      const level = search.backoff || 0;
      const mins = [15, 30, 60][level];
      if (mins) {
        search.backoff = level + 1;
        search.resumeAt = Date.now() + mins * 60000;
        const t = new Date(search.resumeAt);
        search.message = `確認画面が出たため、${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')} に自動で再開します（${level + 1}回目・${mins}分待機）。すぐ再開するには、検索タブで確認を済ませて「再開」を押してください。`;
        search.blocked = false;
        search.blockHandled = false;
        await chrome.storage.local.set({ lead_search: search });
        notify(`確認画面が出ました。${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')} に自動で再開します。すぐ続けたいときは、この通知から検索タブを開いて確認を済ませてください。`, { tabId: search.tabId, button: '検索タブを開く' });
        return;
      }
    }
    search.message = '確認画面が続けて出たため停止しました。検索タブで確認を済ませると、自動で再開します。';
    search.awaitingHuman = true;
    await chrome.storage.local.set({ lead_search: search });
    notify(search.message, { tabId: search.tabId, sticky: true, focus: cfg.bringFront !== false, button: '検索タブを開く' });
  }

  // ------------------------------------------------------------ Brave Search API で検索（確認画面が出ない）
  let apiRunning = false;
  async function runApiSearch() {
    if (apiRunning) return;
    apiRunning = true;
    try {
      const excludes = LS.lines(cfg.excludes);
      const pageMode = !!(cfg.site && cfg.site.trim());
      const maxPages = Math.min(10, cfg.pagesPerQuery);
      let errors = 0;
      while (search && search.phase === 'search' && search.api && search.queryIndex < search.queries.length) {
        const q = search.queries[search.queryIndex];
        const site = (cfg.site || '').trim().replace(/^site:/, '');
        const full = site ? `${q} site:${site}` : q;
        const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(full)}&count=20&offset=${search.queryPage}&country=JP`;
        let res, json = null;
        try {
          res = await fetch(url, { headers: { 'X-Subscription-Token': cfg.braveKey.trim(), Accept: 'application/json' } });
          if (res.ok) json = await res.json();
        } catch (e) { res = null; }
        search.apiCalls = (search.apiCalls || 0) + 1;
        if (!res || !res.ok) {
          const st = res ? res.status : 0;
          if (st === 401 || st === 403) { search.phase = 'searchPaused'; search.message = 'APIキーが正しくないか、利用できない状態です（' + st + '）。キーと残高を確認してください。'; break; }
          if (st === 402) { search.phase = 'searchPaused'; search.message = 'APIの残高（クレジット）が足りません。チャージしてから「再開」を押してください。'; break; }
          errors++;
          if (errors >= 5) { search.phase = 'searchPaused'; search.message = `APIの呼び出しに失敗が続いています（${st || '通信エラー'}）。時間を置いて「再開」してください。`; break; }
          const wait = st === 429 ? (+(res.headers.get('retry-after')) || 2) * 1000 : 3000;
          await LS.sleep(wait);
          continue;
        }
        errors = 0;
        const results = (json.web && json.web.results) || [];
        const { lead_sites } = await chrome.storage.local.get('lead_sites');
        mergeFromStorage(lead_sites);
        let added = 0;
        for (const r of results) {
          if (!r.url || !/^https?:/i.test(r.url)) continue;
          if (!pageMode && LS.isExcluded(LS.domainKey(r.url), excludes)) continue;
          const mode = pageMode ? 'page' : 'domain';
          const key = LS.siteKey(r.url, mode);
          if (!key || siteMap.has(key)) continue;
          const item = { key, url: r.url, title: (r.title || '').replace(/<[^>]+>/g, '').slice(0, 200), query: q, mode };
          sites.push(item); siteMap.set(key, item); added++;
        }
        search.message = `「${q}」 ${search.queryPage + 1}ページ目: ${results.length}件中 ${added}社を追加（API ${search.apiCalls}回）`;
        addLog(results.length ? 'info' : 'warn', 'API', search.message);
        const r = LS.advance(search, cfg, { links: results.length, added, hasNext: !!(json.query && json.query.more_results_available !== false), maxPages });
        r.logs.forEach((l) => addLog(l.level, 'API', l.msg));
        if (r.done) {
          search.phase = 'searchDone';
          search.queryIndex = search.queries.length;
          search.message = `${r.budget ? r.budget + ' ／ ' : '検索完了: '}${search.queriesRun}回検索 / ${sites.length}社（API ${search.apiCalls}回・約${(search.apiCalls * 5 / 1000).toFixed(2)}ドル）`;
        }
        await chrome.storage.local.set({ lead_sites: sites, lead_search: search });
        scheduleRender();
        await LS.sleep(1100);
        // 一時停止ボタンなどで状態が変わっていないか確認
        const { lead_search } = await chrome.storage.local.get('lead_search');
        if (lead_search) search = lead_search;
      }
      await chrome.storage.local.set({ lead_search: search });
      if (search.phase === 'searchPaused') notify(search.message, { tabId: appTabId });
    } finally {
      apiRunning = false;
      render();
    }
  }

  // ------------------------------------------------------------ サイト確認
  const hasPending = () => sites.some((s) => !s.data && !s.checking);
  const searchActive = () => search && search.phase === 'search';

  function startCrawl(quiet) {
    if (crawling) return;
    sites.forEach((s) => { s.checking = false; });
    if (!hasPending() && !searchActive()) { if (!quiet) setMsg('確認待ちのサイトはありません。'); render(); return; }
    crawling = true;
    if (!runCfg) beginRun('サイト確認');
    for (let i = 0; i < (+workCfg().concurrency || 4); i++) worker();
    render();
  }

  async function worker() {
    activeWorkers++;
    try {
      while (crawling) {
        const s = sites.find((x) => !x.data && !x.checking);
        if (!s) {
          if (searchActive()) { await LS.sleep(2000); continue; }
          break;
        }
        s.checking = true;
        if (!s.at) s.at = Date.now();
        if (!s.runId && runId) s.runId = runId;
        const t0 = Date.now();
        try { s.data = await EX.inspect(s, workCfg()); }
        catch (e) { s.data = { ok: false, error: String(e && e.message || e) }; }
        s.checking = false;
        if (s.keepEnrich && s.data && s.data.ok) {
          const ke = s.keepEnrich;
          s.data.enrich = { done: ke.done || {} };
          ['activity', 'email', 'address', 'phone'].forEach((f) => { if (ke[f]) applyEnrich(s, ke[f]); });
        }
        delete s.keepEnrich;
        logSite(s, Date.now() - t0);
        scheduleSave();
        scheduleRender();
      }
    } finally {
      activeWorkers--;
      if (activeWorkers === 0) {
        const wasCrawling = crawling;
        crawling = false;
        await saveSites();
        const searchLeft = search && search.phase !== 'searchDone' && search.queryIndex < (search.queries || []).length;
        if (wasCrawling && !hasPending() && !searchLeft) {
          const m = `完了しました。${sites.length.toLocaleString()}社中 ${countOk().toLocaleString()}社が条件に一致しています。`;
          setMsg(m);
          const rc = workCfg();
          if (rc.enAuto && (rc.enActivity || rc.enEmail || rc.enAddress || rc.enPhone) && !(search && search.enrich)) {
            addLog('info', '名前検索', 'サイト確認が終わったので、名前で追加検索を自動で始めます');
            startEnrich(true);
          } else { notify(m, { tabId: appTabId, button: '結果を見る' }); addLog('info', '実行', `[${runId}] 終わりました`); runCfg = null; hubAfterRun(); }
        }
        render();
      }
    }
  }

  // ------------------------------------------------------------ 表示
  let msgText = '', msgWarn = false;
  function setMsg(t, warn) { msgText = t; msgWarn = !!warn; scheduleRender(); }
  const countOk = () => judgeAll().list.filter((x) => x.j.state === 'ok').length;

  let renderTimer = null;
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; render(); }, 500);
  }

  // ------------------------------------------------------------ 進み具合と完了予定（実際の処理速度から計算）
  const speedLog = { checks: [], pages: [] };
  let lastChecked = null, lastPages = null, wasRunning = false;
  function logEvents(arr, n) { const t = Date.now(); for (let i = 0; i < Math.min(n, 200); i++) arr.push(t); }
  function perMinute(arr) {
    const now = Date.now();
    while (arr.length && (arr[0] < now - 6 * 60000 || arr.length > 400)) arr.shift();
    if (arr.length < 3) return null;
    const span = Math.max(20000, now - arr[0]);
    return arr.length / (span / 60000);
  }
  function fmtDur(ms) {
    const m = Math.round(ms / 60000);
    if (m < 1) return '1分未満';
    if (m < 60) return `${m}分`;
    const h = Math.floor(m / 60);
    return h < 48 ? `${h}時間${m % 60 ? (m % 60) + '分' : ''}` : `${Math.round(h / 24)}日`;
  }
  function fmtClock(t) {
    const d = new Date(t), now = new Date();
    const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  function searchProgress() {
    // 戻り値: { pct: 0..1 または null, remainPages: 残りページ数の見込み または null, label }
    if (!search) return { pct: 1, remainPages: 0, label: '' };
    if (search.phase === 'searchDone') return { pct: 1, remainPages: 0, label: search.site ? `一覧 ${search.pagesDone}ページ 完了` : `検索 ${search.queriesRun || search.queries.length}回 完了${search.skipped ? `（${search.skipped}地域は新しい企業が出ないため省略）` : ''}` };
    if (search.site) {
      if (search.lastPage) {
        const pct = Math.min(1, search.pagesDone / search.lastPage);
        return { pct, remainPages: Math.max(0, search.lastPage - search.pagesDone), label: `一覧 ${search.pagesDone} / ${search.lastPage}ページ（${Math.round(pct * 100)}%）` };
      }
      return { pct: null, remainPages: null, label: `一覧 ${search.pagesDone}ページ読み込み済み（全体のページ数は不明）` };
    }
    if (search.enrich) {
      const pct = search.queries.length ? search.queryIndex / search.queries.length : 1;
      return { pct, remainPages: Math.max(0, search.queries.length - search.queryIndex), label: `名前で追加検索 ${Math.min(search.queryIndex + 1, search.queries.length)} / ${search.queries.length}回（${Math.round(pct * 100)}%）` };
    }
    const maxPer = search.api ? Math.min(10, cfg.pagesPerQuery) : cfg.pagesPerQuery;
    const doneQ = search.queryIndex;
    const avg = doneQ >= 1 ? Math.min(maxPer, Math.max(1, (search.pagesDone - search.queryPage) / doneQ)) : Math.min(maxPer, 5);
    const remain = Math.max(0, avg - search.queryPage) + Math.max(0, search.queries.length - doneQ - 1) * avg;
    const pct = (search.pagesDone || 0) / ((search.pagesDone || 0) + remain || 1);
    const extra = (search.splitCount ? `・自動で細かく分けた +${search.splitCount}地域` : '') + (search.skipped ? `・飛ばした ${search.skipped}地域` : '');
    return { pct, remainPages: remain, label: `検索 ${Math.min(doneQ + 1, search.queries.length)} / ${search.queries.length}回（${Math.round(pct * 100)}%${extra}）` };
  }

  function renderProgress(checked) {
    const running = searchActive() || crawling;
    if (running && !wasRunning) { speedLog.checks = []; speedLog.pages = []; } // 再開直後は測り直す
    wasRunning = running;
    if (lastChecked != null && checked > lastChecked && crawling) logEvents(speedLog.checks, checked - lastChecked);
    const pagesNow = search ? search.pagesDone || 0 : 0;
    if (lastPages != null && pagesNow > lastPages && searchActive()) logEvents(speedLog.pages, pagesNow - lastPages);
    lastChecked = checked; lastPages = pagesNow;

    const collected = sites.length;
    const sp = searchProgress();
    const searching = searchActive() || (search && search.phase === 'searchPaused' && sp.pct !== 1);
    // 検索途中なら、ここまでの進み具合から最終的な社数を見込む
    let estTotal = collected;
    if (searching && sp.pct && sp.pct > 0.03) estTotal = Math.max(collected, Math.round(collected / sp.pct));
    const pctAll = estTotal ? Math.min(1, checked / estTotal) : 0;
    const shown = !search && !collected ? 0 : (sp.pct === 1 && checked >= collected && collected) ? 100 : Math.min(99.9, pctAll * 100);
    $('bar').style.width = shown.toFixed(1) + '%';
    $('pct-all').textContent = (shown >= 100 ? 100 : shown < 10 ? shown.toFixed(1) : Math.floor(shown)) + '%';

    const checkRate = perMinute(speedLog.checks);
    let pageRate = perMinute(speedLog.pages);
    if (!pageRate && searching) pageRate = search.site ? 60 / ((+cfg.hostInterval || 1) + 0.7) : search.api ? 40 : 60 / ((+cfg.searchDelay || 8) + 3);

    let eta = '', sub = '';
    const parts = [];
    if (search) parts.push(sp.label);
    if (collected) parts.push(`サイト確認 ${checked.toLocaleString()} / ${collected.toLocaleString()}社（${Math.round(checked / collected * 100)}%）`);
    if (estTotal > collected) parts.push(`最終的に約${estTotal.toLocaleString()}社の見込み`);

    if (running) {
      const now = Date.now();
      const searchMs = searching ? (sp.remainPages != null && pageRate ? sp.remainPages / pageRate * 60000 : null) : 0;
      const checkMs = checkRate ? (estTotal - checked) / checkRate * 60000 : null;
      const rates = [];
      if (checkRate) rates.push(`確認 ${checkRate >= 10 ? Math.round(checkRate) : checkRate.toFixed(1)}社/分`);
      if (searching && perMinute(speedLog.pages)) rates.push(`検索 ${perMinute(speedLog.pages).toFixed(1)}ページ/分`);
      if (searchMs == null || checkMs == null && collected > checked) {
        eta = '完了予定：計測中…';
        sub = searching && searchMs == null ? '（全体の件数がわかり次第表示します）' : '（数件処理すると表示されます）';
      } else {
        const remain = Math.max(searchMs, checkMs || 0);
        eta = `完了予定 ${fmtClock(now + remain)}`;
        sub = `（残り約${fmtDur(remain)}${searching ? '・見込み' : ''}）`;
      }
      if (rates.length) sub += '　' + rates.join(' ・ ');
      document.title = `${$('pct-all').textContent} 処理中 - リスト全件取得`;
    } else if (search && search.phase === 'searchPaused' && search.resumeAt) {
      eta = `確認画面のため ${fmtClock(search.resumeAt)} まで待機中`;
      document.title = `待機中 - リスト全件取得`;
    } else if (collected && checked >= collected && (!search || sp.pct === 1)) {
      eta = '完了';
      document.title = `完了 - リスト全件取得`;
    } else if (collected || search) {
      eta = '一時停止中';
      sub = '（再開すると、速度を測り直して完了予定を出します）';
      document.title = `一時停止中 - リスト全件取得`;
    } else {
      document.title = 'リスト全件取得 - 条件検索';
    }
    $('eta').innerHTML = eta ? `${esc(eta)} <span class="sub">${esc(sub)}</span>` : '';
    $('eta-sub').textContent = parts.join(' ／ ');
  }

  function render() {
    const checked = sites.filter((s) => s.data).length;
    judgedCache = null;
    const judged = judgeAll().list;
    const ok = judged.filter((x) => x.j.state === 'ok').length;
    const rev = judged.filter((x) => x.j.state === 'review');
    $('st-rev').textContent = rev.length.toLocaleString();
    // 要確認の内訳（押すとその行だけ表示）
    applyLock();
    const IL = { salesng: '営業お断り', retry: '再確認待ち', size: '規模（記載なし）', name: '名前', phone: '電話', email: 'メール', contact: '問い合わせ', kind: '種類', date: '活動（日付）', area: '地域', dup: '重複', other: '臨時休業など' };
    const cnt = {}; rev.forEach((x) => x.j.issues.forEach((i) => { cnt[i.code] = (cnt[i.code] || 0) + 1; }));
    const ng = judged.filter((x) => x.j.state === 'ng'), dups = ng.filter((x) => /^重複/.test(x.j.reasons[0] || '')).length;
    const ILX = { salesng: '営業お断りの記載あり', retry: '開けなかった（再確認待ち）', size: '従業員数・資本金の記載なし', date: '日付が見つからない・古い', area: '地域が違う', dup: '重複の疑い', other: '臨時休業など' };
    const revHtml = rev.length ? `<span class="hint">要確認の内訳：</span>${Object.keys(IL).filter((k) => cnt[k]).map((k) => `<button type="button" data-issue="${k}" class="${issueFilter === k ? 'on' : ''}">${ILX[k] || IL[k] + 'が怪しい'} ${cnt[k]}</button>`).join('')}` : '';
    // 除外の内訳（理由の種類ごとの件数。押すとその行だけ表示）
    const ngc = {};
    ng.forEach((x) => { const g = ngGroup(x.j.reasons[0] || ''); ngc[g] = (ngc[g] || 0) + 1; });
    const ngHtml = ng.length ? `<br><span class="hint">除外の内訳：</span>${Object.entries(ngc).sort((a, b) => b[1] - a[1]).map(([g, n]) => `<button type="button" data-ng="${esc(g)}" class="${ngFilter === g ? 'on' : ''}">${esc(g)} ${n}</button>`).join('')}` : '';
    $('issue-bar').innerHTML = revHtml + ngHtml + (issueFilter || ngFilter ? '<span class="hint">（もう一度押すと解除）</span>' : '');
    $('btn-fix-export').textContent = `直した内容を書き出す（${sites.filter((x) => x.fix).length}件）`;
    $('btn-fix-export').disabled = !sites.some((x) => x.fix);
    $('btn-csv-okrev').disabled = !(ok + rev.length);
    $('st-found').textContent = sites.length.toLocaleString();
    $('st-checked').textContent = checked.toLocaleString();
    $('st-ok').textContent = ok.toLocaleString();
    $('st-q-label').textContent = search && search.site ? '一覧ページ' : search && search.enrich ? '名前で追加検索' : '検索の回数';
    $('st-q').textContent = search && search.site ? `${search.pagesDone || 0}${search.lastPage ? ' / ' + search.lastPage : ''}` : search ? `${Math.min(search.queryIndex + (search.phase === 'searchDone' ? 0 : 1), search.queries.length)} / ${search.queries.length}` : '0 / 0';
    renderProgress(checked);
    $('btn-enrich').disabled = searchActive() || crawling;
    const noSample = cfg.industryCheck !== false && String(cfg.industryWords || '').trim() ? sites.filter((x) => x.data && x.data.ok && x.data.textSample == null).length : 0;
    $('ind-old-note').textContent = noSample ? `※以前に確認した ${noSample.toLocaleString()}社は文章を保存していないため、業種の確認ができません（「全件を確認し直す」で判定できます）` : '';
    if (!(searchActive() || crawling) || Math.random() < 0.2) updateEnrichEstimate();

    const sActive = searchActive();
    const running = sActive || crawling;
    const paused = !running && ((search && search.phase === 'searchPaused' && (search.site ? !!search.nextUrl : search.queryIndex < search.queries.length)) || (checked < sites.length && sites.length > 0));
    $('btn-search').disabled = running;
    $('btn-check').disabled = running || !hasPending();
    $('btn-recheck-all').disabled = running || !checked;
    { const nf = judged.filter((x) => x.j.issues && x.j.issues.some((i) => i.code === 'retry' || /開けなかった/.test(i.text || ''))).length; $('btn-recheck-failed').disabled = running || !nf; $('btn-recheck-failed').textContent = `開けなかった行を確認し直す（${nf}）`; }
    $('btn-pause').hidden = !running;
    $('btn-resume').hidden = !paused;
    $('btn-clear').disabled = running || !sites.length;
    $('btn-csv-ok').disabled = !ok;
    $('btn-csv-all').disabled = !sites.length;

    let m = msgText, warn = msgWarn;
    if (search && (search.phase === 'search' || search.phase === 'searchPaused')) {
      m = (search.phase === 'search' ? '検索中: ' : '') + (search.message || '');
      warn = !!search.blocked;
      if (crawling) m += ` ／ サイト確認中 ${checked}/${sites.length}`;
    } else if (crawling) {
      m = `サイト確認中… ${checked.toLocaleString()} / ${sites.length.toLocaleString()}社（条件一致 ${ok.toLocaleString()}社）`;
    } else if (!m && search && search.phase === 'searchDone') {
      m = search.message;
    }
    $('msg').textContent = m || '';
    $('msg').className = 'msg' + (warn ? ' warn' : '');

    // 表
    const rows = visibleSites();
    const LIMIT = 1000;
    $('tbl-note').textContent = rows.length > LIMIT ? `先頭 ${LIMIT}件を表示中（CSVには全件出ます）` : `${rows.length.toLocaleString()}件`;
    $('tbody').innerHTML = rows.slice(0, LIMIT).map(({ s, j }) => {
      const d = EX.effective(s) || {};
      const tag = s.checking ? '<span class="tag wait">確認中</span>' : tagOf(j.state) + (s.fix ? ' <span class="hint" title="人が直した行">✎</span>' : '');
      const url = d.finalUrl || s.url;
      return `<tr data-key="${esc(s.key)}">
        <td>${tag}</td>
        <td title="${esc(s.title)}">${esc(nameOf(s).name)}</td>
        <td>${esc(nameOf(s).corp)}</td>
        <td>${esc(kindLabel(s))}</td>
        <td title="${esc((d.phoneDetails || d.phones || []).join('\n') + ((d.fax || []).length ? '\nFAX: ' + d.fax.join(', ') : ''))}">${esc((d.phones || [])[0] || '')}${d.phoneType ? ` <span class="hint">${esc(d.phoneType)}</span>` : ''}${(d.phones || []).length > 1 ? ` <span class="hint">+${d.phones.length - 1}</span>` : ''}</td>
        <td title="${esc((d.emailTyped || []).map((x) => `${x.m}（${x.type}）`).join('\n'))}">${esc(d.emailMain || '')}${(d.emails || []).length && !d.emailMain ? `<span class="hint">${esc(((d.emailTyped || [])[0] || {}).type || '')}のみ</span>` : ''}</td>
        <td>${d.contactUrl ? `<a href="${esc(d.contactUrl)}" target="_blank">${esc(d.contactType || (d.hasForm ? 'フォーム' : 'ページ'))}</a>` : ''}</td>
        <td title="${esc(d.employeesText)}">${d.employees != null ? d.employees.toLocaleString() + '名' : ''}</td>
        <td title="${esc(d.capitalText)}">${d.capital != null ? d.capital.toLocaleString() + '万円' : ''}</td>
        <td title="${esc(d.foundedText)}">${d.founded || ''}</td>
        <td title="${esc((d.dates || []).slice(0, 10).join('\n'))}">${esc(d.lastDate || '')}</td>
        <td class="why">${esc(j.reasons.join('、'))}</td>
        <td><a href="${esc(url)}" target="_blank" title="${esc(url)}">${esc(LS.domainKey(url) || url)}</a></td>
      </tr>`;
    }).join('');
  }

  // ------------------------------------------------------------ デバッグ: ログ
  let logs = [];
  let logTimer = null;
  const LV = { info: 'i', warn: 'w', error: 'e' };
  function addLog(level, src, msg) {
    const t = new Date();
    logs.push({ t: `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`, level, src, msg });
    if (logs.length > 3000) logs = logs.slice(-3000);
    if (!logTimer) logTimer = setTimeout(() => { logTimer = null; chrome.storage.local.set({ lead_log: logs.slice(-1500) }); renderLog(); }, 800);
  }
  function renderLog() {
    if ($('debug-card').hidden) return;
    const lv = $('log-level').value;
    const list = logs.filter((l) => lv === 'all' || (lv === 'warn' ? l.level !== 'info' : l.level === 'error')).slice(-600);
    const el = $('log');
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
    el.innerHTML = list.map((l) => `<span class="t">${l.t}</span> <span class="s">[${esc(l.src)}]</span> <span class="${LV[l.level] || ''}">${esc(l.msg)}</span>`).join('\n') || '<span class="t">（まだ記録はありません。デバッグをオンにしたまま実行すると、ここに流れます）</span>';
    if (atBottom) el.scrollTop = el.scrollHeight;
  }
  const logText = () => logs.map((l) => `${l.t} [${l.src}] ${l.level === 'info' ? '' : l.level.toUpperCase() + ' '}${l.msg}`).join('\n');
  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === 'log') addLog(msg.level || 'info', msg.src || '検索', msg.msg || ''); });

  function logSite(s, ms) {
    const d = s.data || {};
    if (!d.ok) { addLog('error', '確認', `アクセス不可 ${s.url}（${d.error || ''}） ${ms}ms`); return; }
    const j = EX.judge(s, cfg);
    const fetched = (d.debug && d.debug.fetched) || [];
    const bad = fetched.filter((f) => f.status !== 200);
    addLog(j.state === 'ok' ? 'info' : 'warn', '確認',
      `${STATE_LABEL[j.state] || ''} ${nameOf(s).name}${nameOf(s).corp ? '（' + nameOf(s).corp + '）' : ''} ${d.finalUrl || s.url} ／ 電話${d.phones.length} メール${d.emails.length} 問合せ:${d.contactType || 'なし'} 公式:${d.officialChecked || '-'} ／ ${fetched.length}ページ ${ms}ms` +
      (bad.length ? ` ／ 失敗 ${bad.map((f) => (f.status || f.err) + ' ' + f.url).slice(0, 3).join(', ')}` : '') + (j.reasons.length ? ` ／ 理由: ${j.reasons.join('、')}` : ''));
  }

  // 検索を始める前に、つまずきやすい点を記録・警告する
  function preflight(queries) {
    const lines = LS.lines(cfg.keywords);
    const excludes = LS.lines(cfg.excludes);
    const P = LS.STOP_PRESETS[cfg.stopPreset] || LS.STOP_PRESETS.standard;
    addLog('info', '準備', `打ち切り: ${P.label}（${P.pageZero}ページ続けて新規0件、または直近${P.lowN}ページで${P.lowMax}件以下で次へ／分けた地域は直近${P.groupN}回で${P.groupMin}件未満なら残りを飛ばす）・自動で細かく分ける: ${cfg.autoSplit !== false ? 'オン' : 'オフ'}・上限 ${cfg.maxQueries || '-'}回／${cfg.maxHours || '-'}時間`);
    if ((cfg.targetKinds || []).length) addLog('info', '準備', `狙う対象: ${cfg.targetKinds.map((k) => ({ company: '会社', shop: '店舗', clinic: 'クリニック・医院' })[k]).join('・')}（特徴のことばで判定）`);
    addLog('info', '準備', `検索クエリ ${queries.length}件（エンジン: ${cfg.engine}）。例: ${queries.slice(0, 3).map((q) => (q === '*' ? '' : q) + (LS.siteOf(cfg) ? ' site:' + LS.siteOf(cfg) : '')).join(' ／ ')}`);
    if (lines.some((l) => /[“”″＂]/.test(l))) addLog('warn', '準備', '全角の引用符（” “）を半角の " に直しました');
    if (lines.some((l) => /["“”＂]\s*(site:|inurl:|intitle:)/i.test(l))) addLog('warn', '準備', '「"site:…」のように演算子の前に付いていた " を外しました（付いたままだと全体が1つの語句として検索され、0件になります）');
    if (lines.some((l) => ((l.replace(/[“”″＂]/g, '"').match(/"/g) || []).length) % 2 === 1)) addLog('warn', '準備', '" の数が合わない行があったので、余分な " を1つ外しました');
    const ops = lines.filter((l) => LS.hasOperators(l));
    if (ops.length && cfg.exact) addLog('info', '準備', `演算子を含む ${ops.length}行は、完全一致の " " を付けずにそのまま検索します`);
    const hosts = [...new Set(queries.flatMap((q) => LS.siteHostsOf(q)))];
    for (const h of hosts) {
      if (LS.isExcluded(h, excludes)) addLog('info', '準備', `${h} は除外リストにありますが、site: で指定しているので対象にします`);
      if (LS.isSNS(h)) addLog('info', '準備', `${h} はSNSなので、プロフィールごとに1件として扱います（投稿・リールのURLは持ち主のプロフィールにそろえ、持ち主がわからないものは除きます）`);
    }
    if (/-"\/(reel|p)\/"/.test(cfg.keywords)) addLog('info', '準備', '-"/reel/" -"/p/" は本文の文字を除く指定で、URLは除けません。投稿・リールのURLはこちらで自動的に除きます（指定はそのままでも問題ありません）');
  }

  // ------------------------------------------------------------ 詳細表示（行をクリック）
  // ------------------------------------------------------------ 人の修正（確認し直しても消えない）
  function fixFormHtml(s, d) {
    const f = s.fix || {};
    const n = nameOf(s);
    const v = (x) => esc(x == null ? '' : x);
    const kinds = ['', 'company', 'shop', 'clinic'];
    return `<details ${s.fix || judgeOf(s).state === 'review' ? 'open' : ''}><summary><b>内容を直す・確定する</b>${s.fix ? '（直してあります）' : ''}</summary>
      <div class="hint">空欄の項目は自動の読み取りのままです。直した内容は表・コピー・CSV に反映され、「全件を確認し直す」でも消えません。</div>
      <div class="fixform">
        <span>名前</span><input id="fx-name" value="${v(f.name != null ? f.name : '')}" placeholder="${v(n.name)}">
        <span>法人名</span><input id="fx-corp" value="${v(f.corp != null ? f.corp : '')}" placeholder="${v(n.corp)}">
        <span>電話番号</span><input id="fx-phone" value="${v(f.phone)}" placeholder="${v((d.phones || [])[0] || '')}">
        <span>メール</span><input id="fx-email" value="${v(f.email)}" placeholder="${v((d.emails || []).join(' '))}">
        <span>問い合わせURL</span><input id="fx-contact" value="${v(f.contact)}" placeholder="${v(d.contactUrl || '')}">
        <span>種類</span><select id="fx-kind">${kinds.map((k) => `<option value="${k}" ${f.kind === k || (!f.kind && !k) ? 'selected' : ''}>${k ? KIND_LABEL[k] : '自動の判定のまま'}</option>`).join('')}</select>
        <span>メモ</span><input id="fx-note" value="${v(f.note)}" placeholder="（任意）どこが違ったか">
      </div>
      <div class="actions">
        <button type="button" class="pri" id="fx-ok">この内容で確定（一致にする）</button>
        <button type="button" id="fx-save">直すだけ（判定は自動）</button>
        <button type="button" id="fx-ng">対象外にする</button>
        ${s.fix ? '<button type="button" id="fx-clear">直した内容を取り消す</button>' : ''}
      </div></details>`;
  }
  function bindFixForm(s) {
    if (!$('fx-ok')) return;
    const read = (verdict) => {
      const before = s.fix ? null : snapshotAuto(s);
      const g = (id) => $(id).value.trim();
      const f = { at: Date.now(), verdict };
      if (g('fx-name')) f.name = g('fx-name');
      if (g('fx-corp')) f.corp = g('fx-corp');
      if (g('fx-phone')) f.phone = g('fx-phone');
      if (g('fx-email')) f.email = g('fx-email');
      if (g('fx-contact')) f.contact = g('fx-contact');
      if ($('fx-kind').value) f.kind = $('fx-kind').value;
      if (g('fx-note')) f.note = g('fx-note');
      f.auto = (s.fix && s.fix.auto) || before; // 直す前の自動の読み取り（書き出し用）
      s.fix = f;
      addLog('info', '修正', `${f.verdict === 'ok' ? '確定' : f.verdict === 'ng' ? '対象外' : '修正'} ${f.name || nameOf(s).name} ${s.url}`);
      scheduleSave(); render(); showDetail(s);
    };
    $('fx-ok').onclick = () => read('ok');
    $('fx-save').onclick = () => read(null);
    $('fx-ng').onclick = () => read('ng');
    if ($('fx-clear')) $('fx-clear').onclick = () => { delete s.fix; scheduleSave(); render(); showDetail(s); };
  }
  function snapshotAuto(s) {
    const d = s.data || {};
    let k = null; try { k = d.ok ? EX.kindOf(d, cfg) : null; } catch (e) {}
    return { name: d.name, corp: d.corpName, nameSrc: d.nameSrc, nameScore: d.nameScore, nameCands: d.nameCands, phones: d.phones, phoneDetails: d.phoneDetails, evidence: d.evidence,
      emails: d.emails, contactUrl: d.contactUrl, contactType: d.contactType, address: d.address, kind: k && k.label, judge: EX.judge(Object.assign({}, s, { fix: null }), cfg) };
  }
  // 直した行を、元の読み取り・サイトの中身と一緒に書き出す（同じ間違いを直すための材料）
  // 詳細ログ（1社1行の JSON Lines）：なぜその名前・電話・問い合わせ先を選んだか、候補・取得元・HTTPの状態・判定の理由
  function exportDebugLog() {
    const ver = chrome.runtime.getManifest().version;
    const ctx = judgeAll();
    const lines = sites.filter((x) => x.data).map((s) => {
      const d = s.data, e = EX.mergedOf(s, ctx.dup) || {}, j = judgeOf(s);
      return JSON.stringify({
        tool: `リスト全件取得 ${ver}`, runId: s.runId || '', at: s.at ? new Date(s.at).toISOString() : '', key: s.key,
        search: { query: s.query || '', hitUrl: s.url, hitTitle: s.title || '', mode: s.mode },
        site: { finalUrl: d.finalUrl || '', officialUrl: d.officialUrl || '', operator: d.operator || '', companyPage: d.companyPage || '', pages: d.pages || 0 },
        verdict: { state: j.state, reasons: j.reasons, issues: (j.issues || []).map((i) => `${i.label}: ${i.text}`), conf: j.conf || {} },
        name: { value: e.name || '', corp: e.corpName || '', src: d.nameSrc || '', score: d.nameScore, support: d.nameSupport, candidates: d.nameCands || [], rejected: d.nameRejected || [] },
        phone: { value: (e.phones || [])[0] || '', type: e.phoneType || '', all: e.phones || [], details: d.phoneDetails || [], evidence: d.evidence || [], fax: d.fax || '' },
        email: { main: e.emailMain || '', typed: e.emailTyped || [], context: d.emailCtx || {}, from: d.emailFrom || '' },
        contact: { url: e.contactUrl || '', type: e.contactType || '', linkText: d.contactText || '', note: d.contactNote || '', status: d.contactStatus || '', removed: e.contactNG || '', candidates: d.contactLog || [] },
        address: { value: e.address || '', raw: d.address || '' },
        size: { employees: d.employees, employeesText: d.employeesText || '', capital: d.capital, capitalText: d.capitalText || '', founded: d.founded, foundedText: d.foundedText || '' },
        activity: { lastDate: d.lastDate || '', updated: d.updated || '', dates: (d.dates || []).slice(0, 10), enrich: d.enrich ? Object.keys(d.enrich) : [] },
        fetched: (d.debug && d.debug.fetched) || [], notes: (d.debug && d.debug.notes) || [], error: d.ok ? '' : d.error || '',
        facilities: { count: d.facilityNames || 0, sample: (d.facilityList || []).slice(0, 12) },
        changedLater: e.changes || [],
        fix: s.fix || null,
      });
    });
    if (!lines.length) { setMsg('書き出す行がありません。', true); return; }
    const t = new Date(), p = (n) => String(n).padStart(2, '0');
    saveBlob(URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'application/x-ndjson;charset=utf-8' })), `list-scraper-detail_${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}.jsonl`);
    setMsg(`詳細ログを書き出しました（${lines.length}社・1社1行）。名前・電話・問い合わせ先の候補と取得元、開いたページのHTTPの状態、判定の理由が入っています。`);
  }
  async function exportFixes() {
    const list = sites.filter((x) => x.fix);
    if (!list.length) return;
    const btn = $('btn-fix-export'); btn.disabled = true;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i], d = s.data || {};
      btn.textContent = `書き出し中… ${i + 1}/${list.length}`;
      const pages = [];
      const urls = [...new Set([d.finalUrl || s.url, ...((d.debug && d.debug.fetched) || []).map((f) => f.url)])].filter(Boolean).slice(0, 4);
      for (const u of urls) {
        try { const r = await EX.fetch(u, 12000); pages.push({ url: u, status: r.status, html: String(r.text || r.html || '').slice(0, 400000), error: r.ok ? undefined : r.error }); }
        catch (e) { pages.push({ url: u, error: String(e && e.message || e) }); }
      }
      out.push({ url: s.url, finalUrl: d.finalUrl, title: s.title, snippet: s.snippet, query: s.query, mode: s.mode, fix: Object.assign({}, s.fix, { auto: undefined }), auto: s.fix.auto || snapshotAuto(s), textSample: d.textSample, pages });
    }
    const blob = new Blob([JSON.stringify({ version: chrome.runtime.getManifest().version, at: new Date().toISOString(), purpose: cfg.purpose, targetKinds: cfg.targetKinds, items: out }, null, 1)], { type: 'application/json' });
    const t = new Date(), p = (n) => String(n).padStart(2, '0');
    saveBlob(URL.createObjectURL(blob), `list-scraper-fixes_${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}.json`);
    setMsg(`直した ${list.length}件 を書き出しました（サイトの中身つき）。このファイルを送ってもらえれば、同じ間違いをまとめて直します。`);
    render();
  }

  function showDetail(s) {
    const raw = s.data || {};
    const d = EX.effective(s) || {};
    const j = judgeOf(s);
    const conf = raw.ok ? EX.fieldConf(s, cfg) : {};
    const cf = (k) => { const c = conf[k]; return c && c.conf ? ` <span class="${c.conf === '低' ? 'conf-l' : c.conf === '高' || c.conf === '確認済み' ? 'conf-h' : ''}">［${c.conf}］</span>${c.why ? ' <span class="hint">' + esc(c.why) + '</span>' : ''}` : ''; };
    const kv = (rows) => `<div class="kv">${rows.filter((r) => r[1] !== '' && r[1] != null).map(([k, v]) => `<div>${esc(k)}</div><div>${v}</div>`).join('')}</div>`;
    const link = (u) => u ? `<a href="${esc(u)}" target="_blank">${esc(u)}</a>` : '';
    const dbg = d.debug || { fetched: [], notes: [] };
    $('modal-body').innerHTML = `<h2 style="margin:0 0 4px;font-size:16px">${esc(nameOf(s).name || s.url)}</h2>
      <div class="hint">${tagOf(j.state)} ${esc(j.reasons.join('、'))}</div>
      ${raw.ok || s.fix ? fixFormHtml(s, d) : ''}
      <h3>取得した内容</h3>${kv([
        ['名前の確度', cf('name').replace(/^ /, '')],
        ['法人名', esc(nameOf(s).corp)],
        ['種類の判定', s.fix && s.fix.kind ? esc(KIND_LABEL[s.fix.kind] + '（人が確認）') : (() => { const k = d.ok ? EX.kindOf(d, cfg) : null; if (!k) return '（以前のデータのため判定できません。「この1件を確認し直す」で判定）'; const L = { company: '会社', shop: '店舗', clinic: '医院' }; return esc(`${k.label} ／ ` + EX.KIND_KEYS.map((x) => `${L[x]} ${k[x].score}点${k[x].named ? '（名前）' : ''}${k[x].found.length ? '：' + k[x].found.join('・') : ''}`).join('　')); })()],
        ['名前の取得元', esc(d.nameSrc || '（以前のデータ・タイトルを整えて表示）')],
        ['URL', link(d.finalUrl || s.url)], ['公式サイト', link(d.officialUrl) + (d.officialChecked ? `（${esc(d.officialChecked)}）` : '')],
        ['電話番号', esc((s.fix && s.fix.phone != null ? d.phones : (d.phoneDetails || [])).join(' ／ ')) + cf('phone')], ['FAX', esc((d.fax || []).join(' ／ '))],
        ['メール', esc((d.emailTyped || []).map((x) => `${x.m}（${x.type}）`).join(' ／ ')) + ((d.emails || []).length ? cf('email') : '')], ['問い合わせ', d.contactUrl ? `${esc(d.contactType || '')} ${link(d.contactUrl)}${cf('contact')}` : ''],
        ['従業員数', esc(d.employeesText || '')], ['資本金', esc(d.capitalText || '')], ['設立', esc(d.foundedText || '')],
        ...(s.mode === 'maps' ? [['Googleマップ', `${esc(d.category || (s.maps && s.maps.category) || '')}${d.rating != null ? ` ／ 評価 ${d.rating}（口コミ ${d.reviews != null ? d.reviews : '-'}件）` : ''}${d.closed ? ` ／ <b>${d.closed === 'permanent' ? '閉業' : '臨時休業'}</b>` : ''} ${link(d.mapsUrl || (s.maps && s.maps.url) || '')}`],
          ['公式サイト', s.maps && s.maps.website ? link(s.maps.website) : '（マップに登録なし）']] : []),
        ['所在地', esc(d.address || '')], ['代表者', esc(d.rep || '')], ['最終更新', esc(d.lastDate || '')], ['日付', esc((d.dates || []).slice(0, 12).join(', '))],
        ['取得元', esc(d.source || (s.mode === 'page' ? '掲載ページ' : '公式サイト'))], ['検索クエリ', esc(s.query || '')], ['検索結果の説明文', esc(s.snippet || '')],
      ])}
      ${d.enrich ? `<h3>名前で追加検索</h3><div class="mono">${esc(['activity', 'email', 'address', 'phone'].filter((f) => d.enrich[f]).map((f) => { const r = d.enrich[f]; const L = { activity: '活動', email: 'メール', address: '住所', phone: '電話' }[f]; return `${L}: 「${r.query}」 本人の結果 ${r.hits}件 → ` + (f === 'activity' ? `日付 ${(r.dates || []).slice(0, 5).join(', ') || 'なし'}${r.filtered ? `（${r.windowLabel}で期間指定）` : ''}${(r.sample || []).length ? '\n   例: ' + r.sample.join('\n       ') : ''}` : f === 'email' ? ((r.emails || []).join(', ') || '見つからず') : f === 'address' ? (r.address || '見つからず') + (r.source ? '  ← ' + r.source : '') : ((r.phones || []).join(', ') || '見つからず') + (r.source ? '  ← ' + r.source : '')); }).join('\n'))}</div>` : ''}
      ${(d.nameCands || []).length ? `<h3>名前の候補（点数の高い順・括弧内は見つかった場所）</h3><div class="mono">${esc(d.nameCands.join('\n'))}</div>` : ''}
      ${(d.nameRejected || []).length ? `<h3>名前として外した候補</h3><div class="mono">${esc(d.nameRejected.join('\n'))}</div>` : ''}
      ${(d.evidence || []).length ? `<h3>電話番号の根拠（前後の文字）</h3><div class="mono">${esc(d.evidence.join('\n'))}</div>` : ''}
      <h3>読んだページ</h3><div class="mono">${esc(dbg.fetched.map((f) => `${f.status || 'ERR'}  ${String(f.ms).padStart(5)}ms  ${f.url}${f.err ? '  ' + f.err : ''}`).join('\n') || '（記録なし。前のバージョンで確認したデータです）')}</div>
      ${dbg.notes.length ? `<h3>メモ</h3><div class="mono">${esc(dbg.notes.join('\n'))}</div>` : ''}
      ${!d.ok && d.error ? `<h3>エラー</h3><div class="mono">${esc(d.error)}</div>` : ''}
      <div class="actions"><button id="btn-recheck" type="button">この1件を確認し直す</button></div>`;
    $('modal').hidden = false;
    bindFixForm(s);
    $('btn-recheck').onclick = async () => {
      $('btn-recheck').disabled = true; $('btn-recheck').textContent = '確認中…';
      const t0 = Date.now();
      try { s.data = await EX.inspect(s, cfg); } catch (e) { s.data = { ok: false, error: String(e && e.message || e) }; }
      logSite(s, Date.now() - t0);
      scheduleSave(); render(); showDetail(s);
    };
  }
  $('tbody').addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    const tr = e.target.closest('tr[data-key]');
    if (tr && siteMap.has(tr.dataset.key)) showDetail(siteMap.get(tr.dataset.key));
  });
  $('modal-close').onclick = () => { $('modal').hidden = true; };
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('modal').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modal').hidden = true; });

  // ------------------------------------------------------------ デバッグ: URLを1件だけ確認
  async function testUrl() {
    readForm();
    let url = $('test-url').value.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const host = LS.domainKey(url);
    const pageMode = $('test-page').checked || LS.isMultiTenant(host);
    const s = { key: 'test:' + url, url: pageMode && LS.isMultiTenant(host) ? (LS.profileUrl(url) || url) : url, title: '', snippet: '', query: '（1件テスト）', mode: pageMode ? 'page' : 'domain' };
    $('btn-test-url').disabled = true; $('btn-test-url').textContent = '確認中…';
    addLog('info', 'テスト', `${s.mode === 'page' ? '掲載ページ/SNS' : '公式サイト'}として確認: ${s.url}`);
    const t0 = Date.now();
    try { s.data = await EX.inspect(s, cfg); } catch (e) { s.data = { ok: false, error: String(e && e.message || e) }; }
    logSite(s, Date.now() - t0);
    $('btn-test-url').disabled = false; $('btn-test-url').textContent = '確認';
    showDetail(s);
    $('btn-recheck').parentElement.remove();
  }

  function setDebug(on) {
    cfg.debug = on;
    chrome.storage.local.set({ lead_config: cfg });
    $('debug-card').hidden = !on;
    $('btn-debug').style.background = on ? '#fbbf24' : '';
    $('btn-debug').style.color = on ? '#1f2937' : '';
    $('btn-debug').textContent = on ? 'デバッグ ON' : 'デバッグ';
    renderLog();
  }
  $('btn-debug').onclick = () => setDebug(!cfg.debug);
  $('btn-test-url').onclick = testUrl;
  $('test-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') testUrl(); });
  $('log-level').onchange = renderLog;
  $('btn-log-copy').onclick = async () => { await navigator.clipboard.writeText(logText()); setMsg('ログをコピーしました。'); };
  $('btn-log-save').onclick = () => {
    const extra = '\n\n--- 設定 ---\n' + JSON.stringify(Object.assign({}, cfg, { braveKey: cfg.braveKey ? '(設定あり)' : '' }), null, 2) + '\n\n--- 検索の状態 ---\n' + JSON.stringify(search, null, 2);
    const url = URL.createObjectURL(new Blob([logText() + extra], { type: 'text/plain;charset=utf-8' }));
    const t = new Date();
    saveBlob(url, `list-scraper-log_${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}_${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}.txt`);
  };
  $('btn-log-clear').onclick = () => { logs = []; chrome.storage.local.set({ lead_log: [] }); renderLog(); };

  // ------------------------------------------------------------ CSV
  // ---- 出力する項目（CSV・コピー共通）。sel=おすすめに入っているか
  const nameOf = (s) => EX.nameOf(s);
  const KIND_LABEL = { company: '会社', shop: '店舗', clinic: 'クリニック・医院', any: '（どれでもよい）' };
  const kindLabel = (s) => { if (s.fix && s.fix.kind) return KIND_LABEL[s.fix.kind] || ''; const k = s.data && s.data.ok ? EX.kindOf(s.data, cfg) : null; return k ? k.label : ''; };
  const STATE_LABEL = { ok: '一致', review: '要確認', ng: '除外', wait: '未確認' };
  const tagOf = (st) => `<span class="tag ${st === 'ok' ? 'ok' : st === 'review' ? 'rev' : st === 'ng' ? 'ng' : 'wait'}">${STATE_LABEL[st] || '待ち'}</span>`;
  // 全件の判定（一覧の中の重複も見る）。描画のたびに1回だけ作る
  let judgedCache = null;
  function judgeAll() {
    if (judgedCache) return judgedCache;
    const ctx = { dup: EX.dupIndex(sites, cfg) };
    const list = sites.map((s) => ({ s, j: EX.judge(s, cfg, ctx) }));
    const map = new Map(list.map((x) => [x.s.key, x.j]));
    judgedCache = { list, map, dup: ctx.dup };
    setTimeout(() => { judgedCache = null; }, 0);
    return judgedCache;
  }
  const judgeOf = (s) => (judgeAll().map.get(s.key)) || EX.judge(s, cfg);
  const CONF = (s, k) => { const j = judgeOf(s); const c = (j.conf || (s.data && s.data.ok ? EX.fieldConf(s, cfg) : {}))[k]; return c ? c.conf : ''; };
  const COLS = [
    { k: '判定', sel: false, f: (s, d, j) => STATE_LABEL[j.state] || '' },
    { k: '理由', sel: false, f: (s, d, j) => j.reasons.join(' / ') },
    { k: '要確認の理由', sel: false, f: (s, d, j) => (j.state === 'review' ? j.reasons.join(' / ') : '') },
    { k: '名前の確度', sel: false, f: (s) => CONF(s, 'name') },
    { k: 'メールの確度', sel: false, f: (s) => CONF(s, 'email') },
    { k: '問い合わせの確度', sel: false, f: (s) => CONF(s, 'contact') },
    { k: '人が直した', sel: false, f: (s) => (s.fix ? 'はい' : '') },
    { k: 'カテゴリ（マップ）', sel: false, f: (s, d) => d.category || '' },
    { k: 'GoogleマップURL', sel: false, f: (s, d) => d.mapsUrl || (s.maps && s.maps.url) || '' },
    { k: '評価（マップ）', sel: false, f: (s, d) => (d.rating != null ? d.rating : '') },
    { k: '口コミ数（マップ）', sel: false, f: (s, d) => (d.reviews != null ? d.reviews : '') },
    { k: '公式サイト', sel: false, f: (s, d) => (s.mode === 'maps' ? (s.maps && s.maps.website) || '' : d.finalUrl || s.url) },
    { k: 'クリニック名・会社名', sel: true, f: (s) => nameOf(s).name },
    { k: '法人名', sel: true, f: (s) => nameOf(s).corp },
    { k: '種類（判定）', sel: true, f: (s) => kindLabel(s) },
    { k: '電話番号', sel: true, f: (s, d) => (d.phones || [])[0] || '' },
    { k: '電話の種類', sel: true, f: (s, d) => d.phoneType || '' },
    { k: '電話番号(すべて)', sel: false, f: (s, d) => (d.phoneDetails || d.phones || []).join(' / ') },
    { k: '電話の確度', sel: false, f: (s) => CONF(s, 'phone') },
    { k: 'FAX', sel: false, f: (s, d) => (d.fax || []).join(' / ') },
    { k: 'メールアドレス', sel: true, f: (s, d) => d.emailMain || '' },
    { k: 'その他のメール（種類）', sel: true, f: (s, d) => (d.emailTyped || []).filter((x) => x.m !== d.emailMain).map((x) => `${x.m}（${x.type}）`).join(' / ') },
    { k: '問い合わせURL', sel: true, f: (s, d) => d.contactUrl || '' },
    { k: '問い合わせの種類', sel: true, f: (s, d) => d.contactType || (d.contactUrl ? (d.hasForm ? 'フォーム' : 'ページ') : '') },
    { k: '問い合わせの注意', sel: true, f: (s, d) => [d.contactNote, !d.contactUrl && d.contactStatus && !/確認済み/.test(d.contactStatus) ? d.contactStatus : ''].filter(Boolean).join(' ／ ') },
    { k: 'Instagram', sel: true, f: (s, d) => d.instagram || '' },
    { k: '所在地', sel: true, f: (s, d) => d.address || '' },
    { k: '代表者', sel: false, f: (s, d) => d.rep || '' },
    { k: 'URL', sel: true, f: (s, d) => d.finalUrl || s.url },
    { k: '公式サイト', sel: false, f: (s, d) => d.officialUrl || '' },
    { k: '従業員数', sel: false, f: (s, d) => d.employees ?? '' },
    { k: '従業員数(表記)', sel: false, f: (s, d) => d.employeesText || '' },
    { k: '資本金(万円)', sel: false, f: (s, d) => d.capital ?? '' },
    { k: '資本金(表記)', sel: false, f: (s, d) => d.capitalText || '' },
    { k: '設立年', sel: false, f: (s, d) => d.founded || '' },
    { k: '設立(表記)', sel: false, f: (s, d) => d.foundedText || '' },
    { k: '最終更新日', sel: true, f: (s, d) => d.lastDate || '' },
    { k: 'ネット上の最新の言及日', sel: false, f: (s, d) => (d.enrich && d.enrich.activity && (d.enrich.activity.dates || [])[0]) || '' },
    { k: '活動履歴(直近の日付)', sel: false, f: (s, d) => (d.dates || []).slice(0, 5).join(' / ') },
    { k: '名前検索で補った項目', sel: false, f: (s, d) => (d.enriched || []).join(' / ') },
    { k: '取得元(SNS等)', sel: false, f: (s, d) => d.source || '' },
    { k: '営業お断り表記(参考)', sel: false, f: (s, d) => (d.refusal ? 'あり' : '') },
    { k: '検索クエリ', sel: false, f: (s) => s.query || '' },
    { k: '検索結果タイトル', sel: false, f: (s) => s.title || '' },
    { k: '電話番号の根拠(確認用)', sel: false, f: (s, d) => (d.evidence || []).join(' / ') },
    { k: '重複でまとめた項目', sel: false, f: (s, d) => (d.mergedFrom || []).join(' / ') },
    { k: '照合キー（電話の数字）', sel: false, f: (s, d) => String((d.phones || [])[0] || '').replace(/\D/g, '') },
    { k: 'ドメイン', sel: false, f: (s, d) => { try { return new URL(d.finalUrl || s.url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } } },
    { k: '都道府県', sel: false, f: (s, d) => (String(d.address || '').normalize('NFKC').match(/(北海道|東京都|京都府|大阪府|[^\s\d〒]{2,3}県)/) || [])[1] || '' },
    { k: '取得日', sel: false, f: (s) => (s.at ? new Date(s.at + 9 * 3600000).toISOString().slice(0, 10) : '') },
    { k: '取得した回', sel: false, f: (s) => s.runId || '' },
  ];
  // 判定・理由は常に最後に出す（貼り付け先の列がずれないように）
  const TAIL = ['判定', '理由', '要確認の理由'];
  // 保存された出力項目に、新しく増えた「おすすめ」の項目を1回だけ足す
  const OUTCOLS_VER = 4;
  function migrateOutCols() {
    if (!Array.isArray(cfg.outCols) || !cfg.outCols.length || (cfg.outColsVer || 1) >= OUTCOLS_VER) return;
    const add = ['電話の種類', 'その他のメール（種類）', '問い合わせの注意', 'Instagram'];
    const out = [];
    for (const k of cfg.outCols) { out.push(k); if (k === '電話番号' && !cfg.outCols.includes('電話の種類')) out.push('電話の種類'); if (k === 'メールアドレス' && !cfg.outCols.includes('その他のメール（種類）')) out.push('その他のメール（種類）'); if (k === '問い合わせの種類' && !cfg.outCols.includes('問い合わせの注意')) out.push('問い合わせの注意'); }
    add.forEach((k) => { if (!out.includes(k)) out.push(k); });
    cfg.outCols = out; cfg.outColsVer = OUTCOLS_VER;
    chrome.storage.local.set({ lead_config: cfg });
  }
  const outCols = () => {
    migrateOutCols();
    const chosen = Array.isArray(cfg.outCols) && cfg.outCols.length ? cfg.outCols : COLS.filter((c) => c.sel).map((c) => c.k);
    const body = COLS.filter((c) => chosen.includes(c.k) && !TAIL.includes(c.k));
    return body.concat(COLS.filter((c) => chosen.includes(c.k) && TAIL.includes(c.k)));
  };
  // 一致以外の行が入るときは、判定・理由を必ず最後に付ける
  const colsFor = (states) => {
    const cols = outCols();
    if (!states.some((st) => st !== 'ok')) return { cols, added: false };
    const have = cols.map((c) => c.k);
    const add = COLS.filter((c) => (c.k === '判定' || c.k === '理由') && !have.includes(c.k));
    return { cols: cols.concat(add), added: add.length > 0 };
  };
  const rowValues = (s, cols) => { const ctx = judgeAll(); const d = EX.mergedOf(s, ctx.dup) || {}; const j = judgeOf(s); return cols.map((c) => { const v = c.f(s, d, j); return v == null ? '' : String(v); }); };

  // 表に表示している行（「一致のみ表示」と絞り込みの状態のまま。1000件を超えても全部）
  let issueFilter = '', ngFilter = '';
  // 除外の理由を、見分けやすい種類にまとめる
  function ngGroup(r) {
    r = String(r || '');
    if (/^重複/.test(r)) return '重複';
    if (/公立・公的/.test(r)) return '公立・公的な病院';
    if (/紹介|求人|情報サイト|検索サイト/.test(r)) return '紹介・求人・情報サイト';
    if (/自治体|学校|学会|協会|団体|事業者ではない/.test(r)) return '公的機関・団体';
    if (/海外/.test(r)) return '海外のサイト';
    if (/閉業/.test(r)) return '閉業';
    if (/狙っている種類/.test(r)) return '狙う対象と違う';
    if (/業種が違う/.test(r)) return '業種が違う';
    if (/電話番号なし|メールアドレスなし|問い合わせページなし/.test(r)) return r.replace(/（.*$/, '');
    if (/更新|言及|活動/.test(r)) return '活動の期間外';
    if (/アクセスでき/.test(r)) return 'アクセスできない';
    if (/人が対象外/.test(r)) return '人が対象外にした';
    if (/従業員|資本金|設立/.test(r)) return '指定条件（従業員・資本金・設立）';
    return 'その他';
  }
  const VIEW_OK = { all: () => true, ok: (j) => j.state === 'ok', review: (j) => j.state === 'review', okrev: (j) => j.state === 'ok' || j.state === 'review', ng: (j) => j.state === 'ng' };
  function visibleSites() {
    const q = $('filter').value.trim().toLowerCase();
    const v = $('viewState').value;
    let list = judgeAll().list;
    if (v === 'fixed') list = list.filter((x) => x.s.fix);
    else list = list.filter((x) => (VIEW_OK[v] || VIEW_OK.all)(x.j));
    if (issueFilter) list = list.filter((x) => x.j.state === 'review' && x.j.issues.some((i) => i.code === issueFilter));
    if (ngFilter) list = list.filter((x) => x.j.state === 'ng' && ngGroup(x.j.reasons[0]) === ngFilter);
    if (q) list = list.filter(({ s }) => JSON.stringify([s.title, s.url, s.data, s.fix]).toLowerCase().includes(q));
    return list;
  }

  function csv(mode) {
    const states = sites.map((s) => judgeOf(s).state).filter((st) => mode === 'all' || (mode === 'okrev' ? st === 'ok' || st === 'review' : st === 'ok'));
    const { cols } = colsFor(states);
    const q = (v) => {
      if (/^[=@]/.test(v)) v = "'" + v;
      return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    const out = [cols.map((c) => q(c.k)).join(',')];
    for (const s of sites) {
      const st = judgeOf(s).state;
      if (mode === 'ok' && st !== 'ok') continue;
      if (mode === 'okrev' && st !== 'ok' && st !== 'review') continue;
      out.push(rowValues(s, cols).map(q).join(','));
    }
    const dt = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = `list_${cfg.purpose}_${mode === 'ok' ? 'match' : mode === 'okrev' ? 'match-review' : 'all'}_${dt.getFullYear()}${p(dt.getMonth() + 1)}${p(dt.getDate())}_${p(dt.getHours())}${p(dt.getMinutes())}.csv`;
    const url = URL.createObjectURL(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    saveBlob(url, name);
  }

  // 表に表示している行を、スプレッドシート・Excel にそのまま貼れる形でコピー
  async function copyVisible() {
    const rows = visibleSites();
    if (!rows.length) { setMsg('コピーする行がありません。', true); return; }
    const { cols, added } = colsFor(rows.map((x) => x.j.state));
    const nonOk = rows.filter((x) => x.j.state !== 'ok').length;
    const cell = (v) => v.replace(/[\t\r\n]+/g, ' ');
    const lines = rows.map(({ s }) => rowValues(s, cols).map(cell).join('\t'));
    if (cfg.copyHeader !== false) lines.unshift(cols.map((c) => c.k).join('\t'));
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setMsg(`${rows.length.toLocaleString()}件 × ${cols.length}項目をコピーしました。スプレッドシートやExcelにそのまま貼り付けられます。` + (nonOk ? `\n注意: 一致ではない行（要確認・除外）が ${nonOk.toLocaleString()}件 入っています。${added ? '見分けられるよう、最後の列に「判定」「理由」を付けました。' : '「判定」の列で見分けてください。'}そのまま営業に使えるのは「一致のみ」の表示でコピーした行です。` : ''), !!nonOk);
    } catch (e) { setMsg('コピーできませんでした。もう一度押すか、CSVを使ってください。', true); }
  }

  // ------------------------------------------------------------ 統合ブックへ送る（v4.7）
  // 統合ブックが読む項目（出力する項目の選び方とは関係なく、いつもこの項目を送る）
  const HUB_COLS = ['クリニック名・会社名', '法人名', '種類（判定）', '電話番号', 'メールアドレス', '問い合わせURL', '問い合わせの種類', '問い合わせの注意', 'Instagram', '所在地', 'URL', '営業お断り表記(参考)', '判定', '取得日'];
  async function hubCall(body) {
    const url = String(cfg.hubUrl || '').trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/.test(url)) throw new Error('統合ブックのウェブアプリURL（https://script.google.com/macros/s/…/exec）を入れてください');
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: cfg.hubToken || '' }, body)), redirect: 'follow' });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error(`統合ブックから返事がありません（HTTP ${r.status}）。URL と、ウェブアプリのアクセスが「全員」になっているかを確かめてください`);
    if (!j.ok) throw new Error(j.error || '失敗しました');
    return j;
  }
  function hubSaveForm() {
    cfg.hubUrl = $('hub-url').value.trim();
    cfg.hubToken = $('hub-token').value.trim();
    cfg.hubAnken = $('hub-anken').value || cfg.hubAnken || '';
    cfg.hubList = $('hub-list').value.trim();
    chrome.storage.local.set({ lead_config: cfg });
  }
  async function hubLoad() {
    hubSaveForm();
    $('hub-status').textContent = '読み込み中…';
    try {
      const j = await hubCall({ action: 'status' });
      const list = (j.ankens || []).filter((a) => a.name !== '（案件なし）');
      $('hub-anken').innerHTML = list.map((a) => `<option value="${esc(a.name)}" ${a.name === cfg.hubAnken ? 'selected' : ''}>${esc(a.name)}（ストック ${a.stock.toLocaleString()}${a.target == null ? '・目標なし' : `／目標 ${a.target.toLocaleString()}・不足 ${a.shortage.toLocaleString()}`}）</option>`).join('');
      $('hub-lists').innerHTML = (j.lists || []).map((l) => `<option value="${esc(l.name)}">`).join('');
      $('hub-status').textContent = list.length ? '案件を選んで「表示中の行を送る」を押してください。' : '統合ブックの案件タブに案件がありません。';
      return list;
    } catch (e) { $('hub-status').textContent = '読み込めませんでした：' + e.message; return []; }
  }
  // 表示中の行を送る。返り値 {added, skipped}（管理ツールからの指示でも使う）
  async function hubSend(anken, rowsIn, listName) {
    const rows = rowsIn || visibleSites();
    if (!rows.length) throw new Error('送る行がありません（表示の切り替え・絞り込みを確かめてください）');
    const cols = HUB_COLS.map((k) => COLS.find((c) => c.k === k)).filter(Boolean);
    const objs = rows.map(({ s }) => { const v = rowValues(s, cols); const o = {}; cols.forEach((c, i) => { o[c.k] = v[i]; }); return o; });
    let added = 0, skipped = 0;
    for (let i = 0; i < objs.length; i += 1000) {
      const j = await hubCall({ action: 'import', anken, list: listName != null ? listName : (cfg.hubList || ''), rows: objs.slice(i, i + 1000) });
      added += j.added || 0; skipped += j.skipped || 0;
    }
    return { added, skipped, sent: objs.length };
  }
  // 管理ツールから「不足分を集めて統合ブックへ送る」と頼まれたとき（background が hub_refill_req に置く）
  let hubAutoStart = false;
  async function hubAfterRun() {
    const p = (await chrome.storage.local.get('hub_refill')).hub_refill;
    if (!p || !p.anken) return;
    await chrome.storage.local.remove('hub_refill');
    try {
      const rows = judgeAll().list.filter((x) => x.j.state === 'ok');
      const r = await hubSend(p.anken, rows);
      const m = `統合ブック（案件「${p.anken}」）へ一致の ${r.sent.toLocaleString()}件を送りました。ストックに入った行 ${r.added.toLocaleString()}件・重複など ${r.skipped.toLocaleString()}件`;
      setMsg(m); addLog('info', '統合ブック', m); notify(m, { tabId: appTabId, button: '結果を見る' });
      await chrome.storage.local.set({ hub_refill_last: { at: Date.now(), anken: p.anken, ok: true, added: r.added, skipped: r.skipped } });
    } catch (e) {
      const m = '統合ブックへ送れませんでした：' + e.message + '（「統合ブックへ送る」から送り直せます）';
      setMsg(m, true); addLog('warn', '統合ブック', m);
      await chrome.storage.local.set({ hub_refill_last: { at: Date.now(), anken: p.anken, ok: false, error: e.message } });
    }
  }
  // 管理ツールからの補充の依頼（background が hub_refill_req に置く）を受けて集め始める
  async function hubTakeRequest() {
    const req = (await chrome.storage.local.get('hub_refill_req')).hub_refill_req;
    if (!req || !req.anken) return;
    await chrome.storage.local.remove('hub_refill_req');
    const anken = req.anken;
    if (!cfg.hubUrl || !cfg.hubToken) { setMsg('管理ツールから補充の依頼が来ましたが、統合ブックの URL・合言葉が入っていません。「統合ブックへ送る」で入れてください。', true); return; }
    await chrome.storage.local.set({ hub_refill: { anken, at: Date.now() } });
    if (isRunning()) { setMsg(`実行中なので、終わったら一致の行を案件「${anken}」へ送ります。`); return; }
    addLog('info', '統合ブック', `管理ツールから案件「${anken}」の補充を頼まれたので、保存してある条件で集めます`);
    hubAutoStart = true;
    try { await startSearch(); } finally { hubAutoStart = false; }
    if (!isRunning()) { await chrome.storage.local.remove('hub_refill'); setMsg('補充の依頼で集め始められませんでした（キーワードなどの条件を確かめてください）。', true); }
  }
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.hub_refill_req && ch.hub_refill_req.newValue) hubTakeRequest(); });

  async function openHubModal() {
    $('hub-url').value = cfg.hubUrl || '';
    $('hub-token').value = cfg.hubToken || '';
    $('hub-list').value = cfg.hubList || '';
    $('hub-status').textContent = `表示中の行：${visibleSites().length.toLocaleString()}件`;
    $('hub-modal').hidden = false;
    if (cfg.hubUrl && cfg.hubToken) await hubLoad();
  }

  function openColsModal() {
    const chosen = outCols().map((c) => c.k);
    $('cols-list').innerHTML = COLS.map((c) => `<label class="chk"><input type="checkbox" value="${esc(c.k)}" ${chosen.includes(c.k) ? 'checked' : ''}>${esc(c.k)}</label>`).join('');
    $('copy-header').checked = cfg.copyHeader !== false;
    $('cols-modal').hidden = false;
  }
  function saveCols() {
    cfg.outCols = [...$('cols-list').querySelectorAll('input:checked')].map((i) => i.value);
    cfg.outColsVer = OUTCOLS_VER;
    cfg.copyHeader = $('copy-header').checked;
    chrome.storage.local.set({ lead_config: cfg });
    updateColsNote();
  }
  function updateColsNote() { const n = outCols().length; $('cols-note').textContent = `出力する項目: ${n}個`; }

  function saveBlob(url, name) {
    const a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 3000);
  }

  // ------------------------------------------------------------ イベント
  document.addEventListener('change', (e) => {
    if (e.target.closest('.wrap > div:first-child')) readForm();
  });
  document.addEventListener('input', (e) => {
    if (['keywords', 'extraWords', 'site', 'customUrl', 'listUrl', 'detailPattern', 'industryWords'].includes(e.target.id)) readForm();
    if (e.target.id === 'filter') scheduleRender();
  });
  $('btn-test-notify').onclick = async () => {
    const lv = await new Promise((r) => chrome.notifications.getPermissionLevel(r));
    chrome.runtime.sendMessage({ type: 'notify', message: '通知のテストです。クリックするとこの画面に戻ります。', tabId: appTabId, button: 'この画面を開く' });
    setMsg(lv === 'granted' ? 'テスト通知を送りました。表示されない場合は、下の案内に沿ってパソコン側の通知を許可してください。' : 'この拡張の通知がブロックされています。Chrome の設定で通知を許可してください。', lv !== 'granted');
  };
  // mousedown で処理する（クリックの前にキーワード欄のフォーカスが外れて候補が描き直されるため）
  $('syn-list').addEventListener('mousedown', (e) => {
    const w = e.target.closest('[data-syn]');
    if (!w) return;
    e.preventDefault();
    const ta = $('keywords');
    ta.value = (ta.value.replace(/\s+$/, '') + '\n' + w.dataset.syn).replace(/^\n/, '');
    readForm();
  });
  $('btn-enrich').onclick = () => startEnrich(false);
  $('btn-kw-reset').onclick = () => { for (const k of EX.KIND_KEYS) $('kw-' + k).value = EX.KIND_DEFAULT[k].words; readForm(); setMsg('判定に使うことばを初期に戻しました。'); };
  $('btn-ind-suggest').onclick = () => {
    const w = EX.suggestIndustryWords(cfg.keywords).concat(LS.synonymsFor(cfg.keywords).slice(0, 4));
    $('industryWords').value = [...new Set(w)].join(', ');
    readForm();
    setMsg(w.length ? `業種の確認ワードを入れました: ${$('industryWords').value}` : 'キーワードから確認ワードを作れませんでした。手で入れてください。', !w.length);
  };
  $('btn-probe').onclick = probe;
  $('btn-search').onclick = startSearch;
  $('btn-pause').onclick = pauseAll;
  $('btn-resume').onclick = resumeAll;
  $('btn-check').onclick = async () => { readForm(); msgText = ''; if (isRunning()) return; if (await anotherAppOpen()) return; runCfg = null; startCrawl(false); };
  $('btn-recheck-all').onclick = recheckAll;
  $('btn-recheck-failed').onclick = recheckFailed;
  $('btn-copy').onclick = copyVisible;
  $('btn-cols').onclick = openColsModal;
  $('btn-hub').onclick = openHubModal;
  $('hub-close').onclick = () => { hubSaveForm(); $('hub-modal').hidden = true; };
  $('hub-load').onclick = hubLoad;
  $('hub-anken').onchange = hubSaveForm;
  $('hub-send').onclick = async () => {
    hubSaveForm();
    const anken = $('hub-anken').value;
    if (!anken) { $('hub-status').textContent = '先に「案件と不足件数を読み込む」を押して、案件を選んでください。'; return; }
    $('hub-send').disabled = true;
    $('hub-status').textContent = '送っています…';
    try {
      const r = await hubSend(anken);
      $('hub-status').textContent = `${r.sent.toLocaleString()}件を送りました。ストックに入った行 ${r.added.toLocaleString()}件・重複などで入らなかった行 ${r.skipped.toLocaleString()}件`;
      setMsg(`統合ブック（案件「${anken}」）へ ${r.added.toLocaleString()}件を送りました（重複など ${r.skipped.toLocaleString()}件）。`);
      await hubLoad();
    } catch (e) { $('hub-status').textContent = '送れませんでした：' + e.message; }
    finally { $('hub-send').disabled = false; }
  };
  $('cols-close').onclick = () => { saveCols(); $('cols-modal').hidden = true; };
  $('cols-modal').addEventListener('change', saveCols);
  $('cols-modal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    const p = b.dataset.preset;
    $('cols-list').querySelectorAll('input').forEach((i) => { i.checked = p === 'all' ? true : p === 'none' ? false : COLS.find((c) => c.k === i.value).sel; });
    saveCols();
  });
  $('btn-csv-ok').onclick = () => csv('ok');
  $('btn-csv-okrev').onclick = () => csv('okrev');
  $('btn-csv-all').onclick = () => csv('all');
  $('viewState').onchange = () => { issueFilter = ''; ngFilter = ''; render(); };
  $('issue-bar').addEventListener('click', (e) => {
    const n = e.target.closest('[data-ng]');
    if (n) { ngFilter = ngFilter === n.dataset.ng ? '' : n.dataset.ng; issueFilter = ''; if (ngFilter && !['ng', 'all'].includes($('viewState').value)) $('viewState').value = 'ng'; render(); return; }
    const b = e.target.closest('[data-issue]'); if (!b) return; issueFilter = issueFilter === b.dataset.issue ? '' : b.dataset.issue; ngFilter = ''; if (issueFilter && !['review', 'okrev', 'all'].includes($('viewState').value)) $('viewState').value = 'review'; render(); });
  // よく使う設定（用途・狙う対象・活動の確認・名前検索をまとめて切り替える。キーワード・地域は変えない）
  const PRESETS = {
    'clinic-phone': { label: 'クリニック（電話営業）', purpose: 'phone', targetKinds: ['clinic'], excludeOrg: true, industryCheck: true, activeMode: 'recent', activeNum: 12, activeUnit: 'month', activeSource: 'both', keepNoDate: false, enActivity: true, enEmail: false, enAddress: true, enPhone: true, enAuto: true, autoExtra: true },
    'clinic-form': { label: 'クリニック（フォーム営業）', purpose: 'contact', targetKinds: ['clinic'], excludeOrg: true, industryCheck: true, activeMode: 'recent', activeNum: 12, activeUnit: 'month', activeSource: 'both', keepNoDate: false, enActivity: true, enEmail: true, enAddress: true, enPhone: false, enAuto: true, autoExtra: true },
    shop: { label: '店舗', purpose: 'phone', targetKinds: ['shop'], excludeOrg: true, industryCheck: true, activeMode: 'recent', activeNum: 12, activeUnit: 'month', activeSource: 'both', keepNoDate: false, enActivity: true, enEmail: false, enAddress: true, enPhone: true, enAuto: true, autoExtra: true },
    company: { label: '会社', purpose: 'contact', targetKinds: ['company'], excludeOrg: true, industryCheck: true, activeMode: 'recent', activeNum: 6, activeUnit: 'month', activeSource: 'both', keepNoDate: false, enActivity: true, enEmail: true, enAddress: false, enPhone: false, enAuto: true, autoExtra: true },
  };
  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pr]'); if (!b || isRunning()) return;
    const p = PRESETS[b.dataset.pr]; if (!p) return;
    const { label, ...vals } = p;
    Object.assign(cfg, vals);
    writeForm(); readForm();
    setMsg(`「${label}」の設定にしました：用途=${PURPOSE_JA[p.purpose]}必須・狙う対象=${p.targetKinds.map((k) => KIND_JA[k]).join('・')}・活動=直近${p.activeNum}か月（日付なしは要確認）・公的機関や紹介サイトは除外。キーワードと地域はそのままです。`);
  });
  $('btn-fix-export').onclick = exportFixes;
  $('btn-debug-export').onclick = exportDebugLog;
  $('btn-clear').onclick = async () => {
    if (!confirm(`収集した ${sites.length.toLocaleString()}社 のデータを消去します。よろしいですか？`)) return;
    await clearData();
    runCfg = null;
    setMsg('データを消去しました。');
    render();
  };
  $('export-settings').onclick = () => {
    readForm();
    const url = URL.createObjectURL(new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' }));
    saveBlob(url, 'list-scraper-settings.json');
  };
  $('import-settings').onclick = () => $('import-file').click();
  $('import-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      cfg = migrateCfg({ ...DEFAULT_CFG, ...JSON.parse(await f.text()) });
      writeForm();
      chrome.storage.local.set({ lead_config: cfg });
      setMsg('設定を読み込みました。');
      render();
    } catch (err) { setMsg('設定ファイルを読み込めませんでした。', true); }
    e.target.value = '';
  };

  // ------------------------------------------------------------ パスワードロック
  let lockWaiters = [];
  async function showLockIfNeeded() {
    if (await LOCK.isUnlocked()) { $('lockscreen').hidden = true; return true; }
    if ($('lockscreen').hidden) {
      $('modal').hidden = true; $('pw-modal').hidden = true;
      $('lockscreen').hidden = false;
      $('lock-pw').value = ''; $('lock-err').textContent = '';
      setTimeout(() => $('lock-pw').focus(), 50);
      document.title = 'ログイン - リスト全件取得';
    }
    return false;
  }
  function gateLock() {
    return new Promise(async (resolve) => {
      if (await showLockIfNeeded()) return resolve();
      lockWaiters.push(resolve);
    });
  }
  async function tryUnlock() {
    $('lock-go').disabled = true;
    const ok = await LOCK.unlock($('lock-pw').value);
    $('lock-go').disabled = false;
    if (!ok) { $('lock-err').textContent = 'パスワードが違います'; $('lock-pw').select(); return; }
    $('lockscreen').hidden = true;
    lockWaiters.splice(0).forEach((f) => f());
    render();
  }
  $('lock-go').onclick = tryUnlock;
  $('lock-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryUnlock(); });
  $('lock-reset').onclick = async () => {
    if (!confirm('集めたデータ・設定・記録をすべて消して、パスワードなしの状態に戻します。元に戻せません。よろしいですか？')) return;
    if (search && search.tabId) chrome.tabs.remove(search.tabId).catch(() => {});
    await LOCK.resetAll();
    location.reload();
  };
  setInterval(showLockIfNeeded, 5000); // ほかの画面（メニューなど）でログアウトしたら、こちらもログイン画面にする
  document.addEventListener('visibilitychange', () => { if (!document.hidden) showLockIfNeeded(); });

  async function openPwModal() {
    const has = await LOCK.hasPassword();
    const lock = await LOCK.getLock();
    $('pw-state').textContent = has ? 'パスワードが設定されています。変えるときは、今のパスワードと新しいパスワードを入れてください。' : 'まだパスワードは設定されていません。';
    $('pw-cur-wrap').hidden = !has;
    $('pw-remove').hidden = !has;
    $('pw-save').textContent = has ? '変更する' : '設定する';
    ['pw-cur', 'pw-new', 'pw-new2'].forEach((id) => { $(id).value = ''; });
    $('pw-err').textContent = '';
    $('pw-modal').hidden = false;
  }
  $('btn-lock').onclick = openPwModal;
  $('pw-close').onclick = () => { $('pw-modal').hidden = true; };
  $('pw-save').onclick = async () => {
    if ($('pw-new').value !== $('pw-new2').value) { $('pw-err').textContent = '確認用のパスワードが一致しません'; return; }
    const r = await LOCK.setPassword($('pw-new').value, $('pw-cur').value);
    if (!r.ok) { $('pw-err').textContent = r.error; return; }
    $('pw-modal').hidden = true;
    setMsg('パスワードを設定しました。このままログインした状態です。右上の「ログアウト」を押すと、次はログインが必要になります。');
    updateLockButton();
  };
  $('pw-remove').onclick = async () => {
    const r = await LOCK.removePassword($('pw-cur').value);
    if (!r.ok) { $('pw-err').textContent = r.error + '（外すには今のパスワードを入れてください）'; return; }
    $('pw-modal').hidden = true;
    setMsg('パスワードを外しました。');
    updateLockButton();
  };
  async function updateLockButton() {
    const has = await LOCK.hasPassword();
    $('btn-logout').hidden = !has;
    $('btn-lock').textContent = has ? 'パスワード変更' : 'パスワード設定';
  }
  $('btn-logout').onclick = async () => {
    const running = searchActive() || crawling;
    if (!confirm(running ? '実行中の処理はそのまま続きます。ログアウトしますか？' : 'ログアウトしますか？次に使うときはログインが必要です。')) return;
    await LOCK.logout();
    showLockIfNeeded();
  };

  // ------------------------------------------------------------ 起動
  (async () => {
    await gateLock();
    updateLockButton();
    buildAreaUI();
    const got = await chrome.storage.local.get(['lead_config', 'lead_sites', 'lead_search']);
    cfg = migrateCfg({ ...DEFAULT_CFG, ...(got.lead_config || {}) });
    // zip に組み込まれた統合ブックのつなぎ先（未設定のときだけ使う）
    const H = self.LS_HUB || {};
    if (!cfg.hubUrl && H.hubUrl) cfg.hubUrl = H.hubUrl;
    if (!cfg.hubToken && H.hubToken) cfg.hubToken = H.hubToken;
    logs = (await chrome.storage.local.get('lead_log')).lead_log || [];
    setDebug(!!cfg.debug);
    setSites(got.lead_sites);
    sites.forEach((x) => { x.checking = false; });
    search = got.lead_search || null;
    writeForm();
    render();
    if (cfg.activeMonths && !(got.lead_config || {}).activeMode) { cfg.activeMode = +cfg.activeMonths ? 'recent' : 'none'; cfg.activeNum = +cfg.activeMonths || 6; cfg.activeUnit = 'month'; writeForm(); }
    if (searchActive() && search.api) runApiSearch();
    if (searchActive() && search.site) runSiteCrawl();
    if (searchActive() || (sites.length && hasPending() && sites.some((s) => s.data))) {
      // 画面を開き直した場合は、確認の続きを自動で再開
      if (searchActive()) startCrawl(true);
      else setMsg(`未確認のサイトが ${sites.filter((s) => !s.data).length}件あります。「再開」で続きを確認します。`);
    } else if (sites.length && hasPending()) {
      startCrawl(true);
    }
    hubTakeRequest();
  })();
})();
