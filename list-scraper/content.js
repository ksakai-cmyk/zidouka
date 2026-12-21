// リスト全件取得 - content script
(() => {
  if (window.__LS_LOADED__) return;
  window.__LS_LOADED__ = true;

  // ---------------------------------------------------------------- 状態
  const DEFAULTS = {
    panelOpen: false, minimized: false, panelPos: null,
    host: '', rowSelector: '', childSig: '',
    columns: [], columnsAuto: false, rows: [],
    paginationMode: 'auto', nextSelector: '', nextText: '',
    delaySec: 3, maxPages: 1000,
    running: false, paused: false, phase: '', pagesDone: 0,
    zeroStreak: 0, scrollMiss: 0, message: '',
    linkColumn: '', detailIndex: 0,
  };
  let STKEY = null;
  let state = null;
  let seen = new Set();
  let previewRows = [];
  let candidates = [];
  let candIndex = 0;
  let loopActive = false;
  let processed = new WeakMap();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => Math.round(ms * (0.8 + Math.random() * 0.4));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function load() {
    const r = await chrome.runtime.sendMessage({ type: 'whoami' });
    STKEY = 'tab_' + r.tabId;
    const s = (await chrome.storage.local.get(STKEY))[STKEY];
    state = Object.assign({}, DEFAULTS, s || {});
    if (state.host && state.host !== location.host && !state.running) {
      Object.assign(state, { rowSelector: '', childSig: '', nextSelector: '', nextText: '' });
    }
    state.host = location.host;
    seen = new Set(state.rows.map(rowHash));
  }

  let saveTimer = null;
  function save(now) {
    if (!STKEY) return Promise.resolve();
    const write = () => chrome.storage.local.set({ [STKEY]: state }).catch(() => {});
    if (now) { clearTimeout(saveTimer); saveTimer = null; return write(); }
    if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; write(); }, 600);
    return Promise.resolve();
  }

  function rowHash(row) {
    return Object.keys(row).filter((k) => !k.startsWith('d:') && k !== '_all').sort()
      .map((k) => k + '=' + row[k]).join('\u0001');
  }

  // ---------------------------------------------------------------- DOM ユーティリティ
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH', 'IFRAME', 'LINK', 'META', 'BR', 'HR']);
  const STATE_CLS = /^(active|selected|current|hover|focus|focused|odd|even|first|last|open|opened|show|shown|visible|hidden|in|on|off|is-|has-|js-|ng-|v-|_)/i;

  function goodClass(c) {
    if (!c || c.length > 40) return false;
    if (STATE_CLS.test(c)) return false;
    if (/\d{3,}/.test(c)) return false;
    if (/^(css|sc|jsx|emotion|svelte|tw)-/.test(c)) return false;
    const last = c.split(/[_-]+/).pop();
    if (last.length >= 5 && /\d/.test(last) && /[a-z]/i.test(last)) return false; // CSS Modules のハッシュ等
    return true;
  }
  const goodClasses = (el) => [...(el.classList || [])].filter(goodClass).sort();
  const sigOf = (el) => el.tagName.toLowerCase() + goodClasses(el).map((c) => '.' + CSS.escape(c)).join('');
  const segOf = (el) => { const c = goodClasses(el)[0]; return el.tagName.toLowerCase() + (c ? '.' + c : ''); };
  const isOurs = (el) => !!(el && el.closest && el.closest('[data-ls-ui]'));
  const hashyId = (id) => /\d{4,}|^[a-f0-9-]{16,}$|^:|^ember|^react/i.test(id);

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    return el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true;
  }
  function directText(el) {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue + ' ';
    if (!t.trim() && el.tagName === 'INPUT' && /^(text|button|submit)$/i.test(el.type)) t = el.value;
    return norm(t);
  }
  function cssPath(el) {
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && !hashyId(el.id)) {
        const sel = '#' + CSS.escape(el.id);
        if (document.querySelectorAll(sel).length === 1) { parts.unshift(sel); break; }
      }
      let p = el.tagName.toLowerCase();
      const parent = el.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === el.tagName);
        if (same.length > 1) p += `:nth-of-type(${same.indexOf(el) + 1})`;
      }
      parts.unshift(p);
      el = parent;
    }
    return parts.join(' > ');
  }
  function parentSelector(p) {
    if (p.id && !hashyId(p.id)) {
      const s = '#' + CSS.escape(p.id);
      if (document.querySelectorAll(s).length === 1) return s;
    }
    const s = sigOf(p);
    if (s.includes('.')) { try { if (document.querySelectorAll(s).length === 1) return s; } catch (e) {} }
    return cssPath(p);
  }

  // ---------------------------------------------------------------- 一覧の検出
  function scoreGroup(els) {
    const lens = els.map((e) => norm(e.textContent).length);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const filled = lens.filter((l) => l > 0).length / lens.length;
    if (avg < 4 || filled < 0.6) return 0;
    return Math.pow(els.length, 1.5) * Math.min(avg, 250);
  }

  function detectCandidates() {
    const out = [];
    for (const p of document.body.querySelectorAll('*')) {
      if (p.children.length < 3 || SKIP_TAGS.has(p.tagName.toUpperCase()) || isOurs(p)) continue;
      const groups = new Map();
      for (const c of p.children) {
        if (SKIP_TAGS.has(c.tagName.toUpperCase())) continue;
        const s = sigOf(c);
        if (!groups.has(s)) groups.set(s, []);
        groups.get(s).push(c);
      }
      for (const [sig, els] of groups) {
        if (els.length < 3) continue;
        const vis = els.filter(visible);
        if (vis.length < 3) continue;
        const score = scoreGroup(vis);
        if (score > 0) out.push({ parent: p, sig, els: vis, score });
      }
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 15);
  }

  function groupFromClicked(el) {
    let cur = el, best = null;
    while (cur && cur.parentElement && cur !== document.body) {
      const p = cur.parentElement;
      const sig = sigOf(cur);
      const sibs = [...p.children].filter((c) => sigOf(c) === sig && visible(c));
      if (sibs.length >= 2) {
        const score = sibs.length >= 3 ? scoreGroup(sibs) : 1;
        if (!best || score > best.score) best = { parent: p, sig, els: sibs, score };
      }
      cur = p;
    }
    return best;
  }

  function buildRowSelector(c) {
    let sel = parentSelector(c.parent) + ' > ' + c.sig;
    try {
      if (document.querySelectorAll(sel).length < c.els.length) sel = cssPath(c.parent) + ' > ' + c.sig;
    } catch (e) { sel = cssPath(c.parent) + ' > ' + c.sig; }
    return sel;
  }

  function findRows() {
    if (!state.rowSelector) return [];
    let els = [];
    try { els = [...document.querySelectorAll(state.rowSelector)]; } catch (e) {}
    if (!els.length && state.childSig) {
      // ページ構造が少し変わった場合の予備: 同じ形の要素が一番多く並んでいる親を探す
      const m = new Map();
      try {
        for (const e of document.querySelectorAll(state.childSig)) {
          const p = e.parentElement;
          if (!m.has(p)) m.set(p, []);
          m.get(p).push(e);
        }
      } catch (e) {}
      for (const arr of m.values()) if (arr.length >= 2 && arr.length > els.length) els = arr;
    }
    return els.filter((e) => !isOurs(e) && visible(e) && !(e.tagName === 'TR' && !e.querySelector('td')));
  }

  function rowsSig() {
    const r = findRows();
    if (!r.length) return '';
    return r.length + '|' + norm(r[0].textContent).slice(0, 200) + '|' + norm(r[r.length - 1].textContent).slice(0, 200);
  }

  // ---------------------------------------------------------------- 1行の抽出
  function tableHeaders(row) {
    if (row.tagName !== 'TR') return null;
    const table = row.closest('table');
    if (!table) return null;
    let hr = table.querySelector('thead tr');
    if (!hr) {
      const first = table.querySelector('tr');
      if (first && first !== row && first.querySelector('th') && !first.querySelector('td')) hr = first;
    }
    return hr ? [...hr.children].map((c) => norm(c.textContent)) : null;
  }

  function extractRow(row, headers) {
    const out = {}, hints = {}, counters = {};
    const add = (key, val, hint) => {
      if (val == null || val === '') return;
      out[key] = out[key] != null ? out[key] + ' ' + val : val;
      if (hint && !hints[key]) hints[key] = hint;
    };
    add('_self', directText(row), 'テキスト');
    if (row.tagName === 'A' && row.href) add('_self@href', row.href, 'リンク');

    const walk = (el, path, inherited, headerHint) => {
      let idx = 0;
      for (const c of el.children) {
        const tag = c.tagName.toUpperCase();
        if (SKIP_TAGS.has(tag)) continue;
        const i = idx++;
        const p = path ? path + '>' + segOf(c) : segOf(c);
        counters[p] = (counters[p] || 0) + 1;
        const key = p + '#' + counters[p];
        const fromHeader = !path && headers && headers[i] ? headers[i] : headerHint;
        const own = goodClasses(c)[0];
        const hint = fromHeader || (own && own.length > 2 ? own : inherited);
        if (c.checkVisibility && !c.checkVisibility({ visibilityProperty: true })) continue;
        add(key, directText(c), hint);
        if (tag === 'A') {
          const h = c.getAttribute('href');
          if (h && !/^(javascript:|#)/i.test(h)) add(key + '@href', c.href, (hint || '') + 'リンク');
        }
        if (tag === 'IMG') add(key + '@src', c.currentSrc || c.src, (hint || '') + '画像');
        walk(c, p, hint, fromHeader);
      }
    };
    walk(row, '', null, null);
    add('_all', norm(row.innerText || row.textContent), '行全体テキスト');
    return { row: out, hints };
  }

  function uniqueName(name) {
    const names = new Set(state.columns.map((c) => c.name));
    if (!names.has(name)) return name;
    let n = 2;
    while (names.has(name + n)) n++;
    return name + n;
  }

  function mergeColumns(items) {
    const known = new Set(state.columns.map((c) => c.key));
    const allCol = state.columns.find((c) => c.key === '_all');
    for (const { row, hints } of items) {
      for (const k of Object.keys(row)) {
        if (known.has(k)) continue;
        known.add(k);
        let base = hints[k] || (k.endsWith('@href') ? 'リンク' : k.endsWith('@src') ? '画像' : 'テキスト');
        const col = { key: k, name: uniqueName(base), enabled: !k.endsWith('@src') && k !== '_all' };
        if (allCol && k !== '_all') state.columns.splice(state.columns.indexOf(allCol), 0, col);
        else state.columns.push(col);
      }
    }
  }

  function autoDisableConstant(rows) {
    if (rows.length < 5) return;
    for (const c of state.columns) {
      if (c.key.endsWith('@href')) continue;
      // 「詳細を見る」のような全行同じリンク・ボタン文言だけ自動でオフにする
      if (!/(^|>)(a|button)(\.[^>#]*)?#\d+$/.test(c.key)) continue;
      const vals = rows.map((r) => r[c.key]);
      const filled = vals.filter((v) => v != null);
      if (filled.length === rows.length && new Set(filled).size === 1) c.enabled = false;
    }
  }

  function extractPage() {
    const rows = findRows();
    const headers = rows[0] ? tableHeaders(rows[0]) : null;
    const items = [];
    for (const r of rows) {
      const txt = r.textContent;
      if (processed.get(r) === txt) continue; // 無限スクロールで同じ要素を何度も処理しない
      processed.set(r, txt);
      items.push(extractRow(r, headers));
    }
    mergeColumns(items);
    let added = 0;
    for (const { row } of items) {
      const h = rowHash(row);
      if (!h || seen.has(h)) continue;
      seen.add(h);
      state.rows.push(row);
      added++;
    }
    return { found: rows.length, added };
  }

  function setList(c) {
    if (!c) return false;
    state.rowSelector = buildRowSelector(c);
    state.childSig = c.sig;
    if (!state.rows.length) { state.columns = []; state.columnsAuto = false; }
    refreshPreview();
    highlight(findRows(), '#2563eb');
    save();
    return true;
  }

  function refreshPreview() {
    const rows = findRows();
    const headers = rows[0] ? tableHeaders(rows[0]) : null;
    const items = rows.slice(0, 30).map((r) => extractRow(r, headers));
    mergeColumns(items);
    previewRows = items.map((i) => i.row);
    if (!state.columnsAuto && !state.rows.length && previewRows.length >= 5) {
      autoDisableConstant(previewRows);
      state.columnsAuto = true;
    }
  }

  function doDetect() {
    candidates = detectCandidates();
    candIndex = 0;
    if (!candidates.length) { state.message = '一覧が見つかりませんでした。「手で選ぶ」で1件分をクリックしてください。'; render(); return; }
    setList(candidates[0]);
    state.message = '';
    render();
  }

  // ---------------------------------------------------------------- ページ送り
  const NEXT_RE = /^(次へ|次ページ|次のページ|次の?\d+件|次|next|next page|older|>|›|»|>>|→|≫|＞)$|^(次へ|次のページ|next)\s*[>›»→≫]+$|^[<‹«]?\s*(次へ|next)$/i;
  const MORE_RE = /^(もっと見る|もっと表示|さらに表示|さらに読み込む|続きを見る|続きを表示|次の\d+件を表示|load more|show more|see more|more results)$/i;
  const CLICKABLE = 'a,button,[role="button"],[role="link"],input[type="button"],input[type="submit"],[onclick]';

  function isDisabled(el) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return true;
    const bad = (e) => e && typeof e.className === 'string' && /(^|[\s_-])(disabled?|inactive)($|[\s_-])/i.test(e.className);
    return bad(el) || bad(el.parentElement);
  }
  const labelOf = (el) => norm(el.textContent || el.value || (el.querySelector && el.querySelector('img[alt]') ? el.querySelector('img[alt]').alt : ''));

  function autoFindNext() {
    const ok = (el) => el && !isOurs(el) && visible(el) && !isDisabled(el);
    const relNext = [...document.querySelectorAll('a[rel~="next"]')].find(ok);
    if (relNext) return relNext;

    let best = null, bestScore = 0;
    for (const el of document.querySelectorAll(CLICKABLE)) {
      if (!ok(el)) continue;
      const t = labelOf(el);
      const aria = norm(el.getAttribute('aria-label') || el.getAttribute('title') || '');
      let s = 0;
      if (t.length <= 20 && NEXT_RE.test(t)) s = 10;
      else if (/^(next|次)/i.test(aria) || /next page|次のページ|次へ/i.test(aria)) s = 8;
      else if (t.length <= 20 && MORE_RE.test(t)) s = 6;
      if (s && /pag|pager|nav/i.test((el.closest('[class*="pag"],[class*="Pag"],nav,[role="navigation"]') || {}).className + '')) s += 1;
      if (s > bestScore) { best = el; bestScore = s; }
    }
    if (best) return best;

    // 番号式のページャー: 現在のページ番号 + 1 を探す
    const curEls = document.querySelectorAll('[aria-current="page"], [class*="pag"] .current, [class*="pag"] .active, [class*="pag"] .is-current, [class*="pag"] .is-active, [class*="Pag"] [class*="current"], [class*="Pag"] [class*="active"]');
    for (const cur of curEls) {
      if (isOurs(cur)) continue;
      const n = parseInt(norm(cur.textContent), 10);
      if (!n) continue;
      let box = cur;
      for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
        const hit = [...box.querySelectorAll(CLICKABLE)].find((e) => ok(e) && norm(e.textContent) === String(n + 1));
        if (hit) return hit;
      }
    }
    return null;
  }

  function findNext() {
    if (state.paginationMode === 'manual' && (state.nextSelector || state.nextText)) {
      let el = null;
      try { el = document.querySelector(state.nextSelector); } catch (e) {}
      if (el && visible(el) && !isDisabled(el) && (!state.nextText || labelOf(el) === state.nextText)) return el;
      if (state.nextText) {
        const hit = [...document.querySelectorAll(CLICKABLE)].find((e) => !isOurs(e) && visible(e) && !isDisabled(e) && labelOf(e) === state.nextText);
        if (hit) return hit;
      }
      return null;
    }
    return autoFindNext();
  }

  async function clickEl(el) {
    el.scrollIntoView({ block: 'center' });
    await sleep(300);
    if (el.tagName === 'A' && el.target && el.target !== '_self') el.removeAttribute('target');
    el.click();
  }

  async function waitForChange(sigBefore, urlBefore, timeout) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      await sleep(300);
      const n = findRows().length;
      if (n && (rowsSig() !== sigBefore || location.href !== urlBefore)) { await sleep(1000); return true; }
    }
    return false;
  }

  async function waitForRows(timeout) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (findRows().length) return true;
      await sleep(400);
    }
    return false;
  }

  function detectCaptcha() {
    if (document.querySelector('#challenge-form, #cf-challenge-running, #challenge-stage')) return true;
    if (/just a moment|attention required|ロボットではありません|アクセスが集中/i.test(document.title)) return true;
    for (const f of document.querySelectorAll('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"]')) {
      const r = f.getBoundingClientRect();
      if (r.height > 100 && visible(f) && /bframe|challenge|hcaptcha/.test(f.src)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- 実行ループ
  function finish(msg) {
    state.running = false; state.paused = false; state.phase = '';
    state.message = msg;
    save(true); render();
  }
  function pause(msg) {
    state.running = false; state.paused = true;
    state.message = msg;
    save(true); render();
  }

  async function runList() {
    if (loopActive) return;
    loopActive = true;
    try {
      while (state.running && state.phase === 'list') {
        if (detectCaptcha()) { pause('確認画面（CAPTCHAなど）が出ました。画面で解決してから「再開」を押してください。'); break; }
        await waitForRows(10000);
        const { found, added } = extractPage();
        state.pagesDone++;
        if (!state.columnsAuto && state.rows.length >= 5) { autoDisableConstant(state.rows); state.columnsAuto = true; }
        state.zeroStreak = added === 0 ? state.zeroStreak + 1 : 0;
        state.message = `${state.pagesDone}ページ目: ${found}件中 ${added}件を追加`;
        await save(true);
        render();

        if (!found && state.pagesDone === 1) { finish('一覧が見つかりません。①で一覧を指定し直してください。'); break; }
        if (state.zeroStreak >= 3) { finish('新しいデータが3回続けて無かったため終了しました。'); break; }
        if (state.pagesDone >= state.maxPages) { finish(`最大ページ数（${state.maxPages}）に達したため終了しました。`); break; }
        if (state.paginationMode === 'none') { finish('このページの取得が完了しました。'); break; }

        const sigB = rowsSig(), urlB = location.href;
        if (state.paginationMode === 'scroll') {
          await sleep(jitter(state.delaySec * 1000));
          if (!state.running) break;
          const sc = scrollableAncestor(findRows()[0]);
          if (sc) sc.scrollTop = sc.scrollHeight;
          window.scrollTo(0, document.documentElement.scrollHeight);
          const changed = await waitForChange(sigB, urlB, 10000);
          state.scrollMiss = changed ? 0 : state.scrollMiss + 1;
          if (state.scrollMiss >= 3) { finish(`これ以上読み込まれないため終了しました（${state.rows.length}件）。`); break; }
          continue;
        }

        const next = findNext();
        if (!next) { finish(`取得完了: ${state.pagesDone}ページ / ${state.rows.length}件（次へボタンが無くなりました）`); break; }
        await sleep(jitter(state.delaySec * 1000));
        if (!state.running) break;
        await save(true);
        await clickEl(next);
        const changed = await waitForChange(sigB, urlB, 20000);
        if (!changed) { finish('「次へ」を押してもページが変わらなかったため終了しました。'); break; }
      }
    } catch (e) {
      pause('エラーで一時停止しました: ' + (e && e.message || e));
    } finally {
      loopActive = false;
    }
  }

  function scrollableAncestor(el) {
    for (let e = el && el.parentElement; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 10) return e;
    }
    return null;
  }

  // ---------------------------------------------------------------- 詳細ページ
  function parseDetail(html, base) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,template').forEach((e) => e.remove());
    const out = {};
    const title = norm(doc.title);
    if (title) out['d:ページタイトル'] = title;
    const text = (doc.body ? doc.body.textContent : '').normalize('NFKC');

    const emails = new Set();
    doc.querySelectorAll('a[href^="mailto:"]').forEach((a) => {
      const m = decodeURIComponent(a.getAttribute('href').slice(7).split('?')[0]).trim();
      if (m) emails.add(m);
    });
    for (const m of text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []) {
      if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(m)) emails.add(m);
    }
    if (emails.size) out['d:メール'] = [...emails].slice(0, 5).join(' / ');

    const phones = new Set();
    doc.querySelectorAll('a[href^="tel:"]').forEach((a) => phones.add(a.getAttribute('href').slice(4).trim()));
    const re = /(?:\+81[\s-]?|0)\d{1,4}[\s\-‐−―ー(（)）]{1,2}\d{1,4}[\s\-‐−―ー)）]{1,2}\d{3,4}/g;
    for (const m of text.match(re) || []) {
      const digits = m.replace(/\D/g, '');
      if (digits.length >= 10 && digits.length <= 12) phones.add(m.trim());
    }
    if (phones.size) out['d:電話番号'] = [...phones].slice(0, 5).join(' / ');

    // 会社概要などの「項目名: 値」の表
    let pairs = 0;
    const addPair = (k, v) => {
      k = norm(k).replace(/[:：]\s*$/, '');
      v = norm(v);
      if (!k || !v || k.length > 20 || v.length > 400 || pairs >= 40) return;
      const key = 'd:' + k;
      if (out[key] == null) { out[key] = v; pairs++; }
    };
    doc.querySelectorAll('dl').forEach((dl) => {
      dl.querySelectorAll('dt').forEach((dt) => {
        let dd = dt.nextElementSibling;
        while (dd && dd.tagName !== 'DD' && dd.tagName !== 'DT') dd = dd.nextElementSibling;
        if (dd && dd.tagName === 'DD') addPair(dt.textContent, dd.textContent);
      });
    });
    doc.querySelectorAll('tr').forEach((tr) => {
      const cells = [...tr.children];
      if (cells.length === 2 && (cells[0].tagName === 'TH' || norm(cells[0].textContent).length <= 12)) {
        addPair(cells[0].textContent, cells[1].textContent);
      }
    });
    return out;
  }

  function addDetailColumns(info) {
    const known = new Set(state.columns.map((c) => c.key));
    for (const k of Object.keys(info)) {
      if (known.has(k)) continue;
      known.add(k);
      const label = k.slice(2);
      const taken = state.columns.some((c) => c.name === label);
      state.columns.push({ key: k, name: uniqueName(taken ? label + '(詳細)' : label), enabled: true });
    }
  }

  async function runDetail() {
    if (loopActive) return;
    loopActive = true;
    let blocked = 0;
    try {
      const col = state.linkColumn;
      while (state.running && state.phase === 'detail' && state.detailIndex < state.rows.length) {
        const row = state.rows[state.detailIndex];
        const url = row[col];
        if (url && /^https?:/i.test(url)) {
          const res = await chrome.runtime.sendMessage({ type: 'fetch', url });
          if (res && res.text && res.ok) {
            if (/just a moment|attention required|g-recaptcha|h-captcha|cf-challenge/i.test(res.text.slice(0, 20000)) && res.text.length < 60000) {
              pause(`詳細ページで確認画面が出ました（${state.detailIndex + 1}件目）。そのURLを開いて解決してから「再開」を押してください。`);
              break;
            }
            const info = parseDetail(res.text, res.url || url);
            Object.assign(row, info);
            addDetailColumns(info);
            blocked = 0;
          } else {
            row['d:取得エラー'] = res ? (res.status ? 'HTTP ' + res.status : res.error || '失敗') : '失敗';
            addDetailColumns({ 'd:取得エラー': 1 });
            if (res && (res.status === 429 || res.status === 403)) blocked++;
            if (blocked >= 3) { pause('アクセス制限がかかった可能性があります。時間を置くか、待機秒数を増やして「再開」してください。'); break; }
          }
          await sleep(jitter(state.delaySec * 1000));
        }
        state.detailIndex++;
        state.message = `詳細ページ ${state.detailIndex} / ${state.rows.length}`;
        if (state.detailIndex % 5 === 0) await save(true);
        render();
      }
      if (state.phase === 'detail' && state.detailIndex >= state.rows.length) finish(`詳細ページの取得が完了しました（${state.rows.length}件）。`);
      else save(true);
    } catch (e) {
      pause('エラーで一時停止しました: ' + (e && e.message || e));
    } finally {
      loopActive = false;
    }
  }

  // ---------------------------------------------------------------- 書き出し
  function enabledCols() { return state.columns.filter((c) => c.enabled); }
  function cell(v) {
    v = v == null ? '' : String(v);
    if (/^[=@]/.test(v)) v = "'" + v; // Excel の数式として解釈されないように
    return v;
  }
  function toCSV() {
    const cols = enabledCols();
    const q = (v) => { v = cell(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const lines = [cols.map((c) => q(c.name)).join(',')];
    for (const r of state.rows) lines.push(cols.map((c) => q(r[c.key])).join(','));
    return '﻿' + lines.join('\r\n');
  }
  function toTSV() {
    const cols = enabledCols();
    const t = (v) => cell(v).replace(/[\t\r\n]+/g, ' ');
    return [cols.map((c) => t(c.name)).join('\t')].concat(state.rows.map((r) => cols.map((c) => t(r[c.key])).join('\t'))).join('\n');
  }
  function downloadCSV() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const name = `${location.hostname}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.csv`;
    const url = URL.createObjectURL(new Blob([toCSV()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.setAttribute('data-ls-ui', '');
    document.documentElement.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
  }

  // ---------------------------------------------------------------- ハイライト / 要素選択
  let hlLayer = null;
  function clearHighlight() { if (hlLayer) hlLayer.innerHTML = ''; }
  function highlight(els, color) {
    if (!hlLayer) {
      hlLayer = document.createElement('div');
      hlLayer.setAttribute('data-ls-ui', '');
      hlLayer.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;';
      document.documentElement.appendChild(hlLayer);
    }
    clearHighlight();
    const frag = document.createDocumentFragment();
    els.slice(0, 300).forEach((el) => {
      const r = el.getBoundingClientRect();
      const b = document.createElement('div');
      b.style.cssText = `position:absolute;left:${r.left + scrollX}px;top:${r.top + scrollY}px;width:${r.width}px;height:${r.height}px;` +
        `outline:2px solid ${color};background:${color}1f;border-radius:3px;box-sizing:border-box;pointer-events:none;`;
      frag.appendChild(b);
    });
    hlLayer.appendChild(frag);
  }

  function pickElement(promptText) {
    return new Promise((resolve) => {
      setBanner(promptText + '（Escでキャンセル）');
      const move = (e) => { if (!isOurs(e.target)) highlight([e.target], '#f59e0b'); };
      const block = (e) => { if (isOurs(e.target)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
      const click = (e) => { if (isOurs(e.target)) return; block(e); cleanup(); resolve(e.target); };
      const key = (e) => { if (e.key === 'Escape') { cleanup(); resolve(null); } };
      const evs = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick'];
      const cleanup = () => {
        document.removeEventListener('mousemove', move, true);
        evs.forEach((t) => document.removeEventListener(t, block, true));
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
        setBanner('');
        clearHighlight();
      };
      document.addEventListener('mousemove', move, true);
      evs.forEach((t) => document.addEventListener(t, block, true));
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
    });
  }

  // ---------------------------------------------------------------- パネル UI
  let hostEl = null, root = null, banner = '';
  const CSS_TEXT = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Hiragino Sans","Yu Gothic UI",Meiryo,sans-serif}
    .panel{width:350px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;background:#fff;color:#1f2937;border:1px solid #d1d5db;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);font-size:12.5px;line-height:1.5;overflow:hidden}
    .hd{display:flex;align-items:center;gap:6px;padding:9px 12px;background:#1e3a8a;color:#fff;cursor:move;user-select:none}
    .hd b{font-size:13px}.hd .cnt{margin-left:auto;font-size:12px;opacity:.9}
    .hd button{background:transparent;border:0;color:#fff;font-size:16px;cursor:pointer;padding:0 4px;line-height:1}
    .bd{overflow:auto;padding:4px 12px 12px}
    section{padding:9px 0;border-bottom:1px solid #f0f1f3}
    section:last-child{border-bottom:0}
    h3{margin:0 0 6px;font-size:12px;color:#1e3a8a}
    .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0}
    button.b{border:1px solid #cbd5e1;background:#f8fafc;color:#1f2937;border-radius:7px;padding:5px 10px;font-size:12px;cursor:pointer}
    button.b:hover{background:#eef2f7}
    button.pri{background:#2563eb;border-color:#2563eb;color:#fff}button.pri:hover{background:#1d4ed8}
    button.stop{background:#dc2626;border-color:#dc2626;color:#fff}
    button.warn{color:#b91c1c}
    button.big{flex:1;padding:8px;font-size:13px;font-weight:600}
    button:disabled{opacity:.45;cursor:default}
    select,input[type=number]{border:1px solid #cbd5e1;border-radius:6px;padding:4px 6px;font-size:12px;background:#fff;color:#1f2937}
    select{width:100%}input[type=number]{width:62px}
    .info{color:#4b5563;font-size:11.5px}
    .ok{color:#15803d}.ng{color:#b45309}
    .status{background:#f1f5f9;border-radius:8px;padding:7px 9px;margin-top:4px}
    .status .n{font-size:18px;font-weight:700;color:#1e3a8a}
    .banner{background:#fef3c7;color:#78350f;padding:7px 12px;font-size:12px;border-bottom:1px solid #fde68a}
    .cols{max-height:220px;overflow:auto;border:1px solid #eef0f3;border-radius:8px}
    .col{display:grid;grid-template-columns:18px 110px 1fr;gap:6px;align-items:center;padding:3px 6px;border-bottom:1px solid #f4f5f7}
    .col.off{opacity:.5}
    .col input[type=text]{width:100%;border:1px solid transparent;border-radius:4px;padding:2px 4px;font-size:12px;background:transparent;color:#111827}
    .col input[type=text]:hover,.col input[type=text]:focus{border-color:#cbd5e1;background:#fff;outline:0}
    .smp{color:#6b7280;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .hint{color:#6b7280;font-size:11px;margin-top:3px}
    label.inl{display:flex;align-items:center;gap:4px}
  `;

  function mount() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.setAttribute('data-ls-ui', '');
    hostEl.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:16px;right:16px;';
    if (state.panelPos) Object.assign(hostEl.style, { left: state.panelPos.x + 'px', top: state.panelPos.y + 'px', right: 'auto' });
    root = hostEl.attachShadow({ mode: 'open' });
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('mousedown', onDragStart);
    document.documentElement.appendChild(hostEl);
    render();
  }
  function unmount() {
    if (hostEl) hostEl.remove();
    if (hlLayer) hlLayer.remove();
    hostEl = root = hlLayer = null;
  }
  function setBanner(t) { banner = t; render(); }

  function sampleOf(key) {
    const src = state.rows.length ? state.rows : previewRows;
    for (const r of src.slice(0, 50)) if (r[key] != null) return String(r[key]);
    return '';
  }

  function render() {
    if (!root) return;
    const ae = root.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT')) {
      const st = root.getElementById('status');
      if (st) st.innerHTML = statusHTML();
      return;
    }
    const nRows = findRows().length;
    const next = (state.paginationMode === 'auto' || state.paginationMode === 'manual') ? findNext() : null;
    const linkCols = state.columns.filter((c) => c.key.endsWith('@href'));
    const enabledN = state.columns.filter((c) => c.enabled).length;
    const running = state.running;

    let nextInfo = '';
    if (state.paginationMode === 'scroll') nextInfo = '<span class="info">下までスクロールして続きを読み込みます</span>';
    else if (state.paginationMode === 'none') nextInfo = '<span class="info">今表示されているページだけ取得します</span>';
    else if (next) nextInfo = `<span class="ok">✓ 「${esc(labelOf(next).slice(0, 20) || 'ボタン')}」を検出</span>`;
    else nextInfo = '<span class="ng">次へボタンが見つかりません（最終ページか、「手で指定」を選んでください）</span>';

    root.innerHTML = `<style>${CSS_TEXT}</style>
    <div class="panel">
      <div class="hd" data-drag><b>リスト全件取得</b><span class="cnt">${state.rows.length.toLocaleString()}件</span>
        <button data-a="min" title="最小化">${state.minimized ? '▢' : '–'}</button><button data-a="close" title="閉じる">×</button></div>
      ${banner ? `<div class="banner">${esc(banner)}</div>` : ''}
      ${state.minimized ? '' : `
      <div class="bd">
        <section>
          <h3>① 一覧を指定</h3>
          <div class="row">
            <button class="b" data-a="detect" ${running ? 'disabled' : ''}>自動検出</button>
            <button class="b" data-a="nextcand" ${running || candidates.length < 2 ? 'disabled' : ''}>別の候補</button>
            <button class="b" data-a="pick" ${running ? 'disabled' : ''}>手で選ぶ</button>
            <button class="b" data-a="showrows">表示</button>
          </div>
          <div class="info">${state.rowSelector ? `<span class="${nRows ? 'ok' : 'ng'}">このページで ${nRows}件 の行を検出（青枠）</span>` : '検索結果を表示してから「自動検出」を押してください'}</div>
        </section>
        <section>
          <h3>② ページ送り</h3>
          <select data-f="paginationMode" ${running ? 'disabled' : ''}>
            <option value="auto">次へボタン（自動で探す）</option>
            <option value="manual">次へボタン（手で指定）</option>
            <option value="scroll">無限スクロール / もっと見る</option>
            <option value="none">このページだけ</option>
          </select>
          ${state.paginationMode === 'manual' ? `<div class="row"><button class="b" data-a="picknext" ${running ? 'disabled' : ''}>次へボタンをクリックで指定</button></div>` : ''}
          <div class="row">${nextInfo} ${next ? '<button class="b" data-a="shownext">場所を表示</button>' : ''}</div>
          <div class="row">
            <label class="inl">待機 <input type="number" data-f="delaySec" min="1" step="0.5" value="${state.delaySec}"> 秒</label>
            <label class="inl">最大 <input type="number" data-f="maxPages" min="1" value="${state.maxPages}"> ページ</label>
          </div>
          <div class="hint">待機はページごとの間隔です。数千件なら3秒以上を推奨（サイトに負担をかけないため）</div>
        </section>
        <section>
          <h3>③ 取得</h3>
          <div class="row">
            ${running
              ? '<button class="b stop big" data-a="stop">■ 停止</button>'
              : `<button class="b pri big" data-a="start">▶ ここから全件取得</button>${state.paused && state.phase ? '<button class="b" data-a="resume">再開</button>' : ''}`}
          </div>
          <div class="status" id="status">${statusHTML()}</div>
          <div class="hint">既存のデータに追加されます（重複は除外）。検索条件を変えて続けて取得することもできます</div>
        </section>
        <section>
          <h3>④ 出力する列（${enabledN} / ${state.columns.length}）</h3>
          ${state.columns.length ? `<div class="cols">${state.columns.map((c, i) => `
            <div class="col ${c.enabled ? '' : 'off'}">
              <input type="checkbox" data-col="${i}" ${c.enabled ? 'checked' : ''}>
              <input type="text" data-colname="${i}" value="${esc(c.name)}">
              <span class="smp" title="${esc(sampleOf(c.key))}">${esc(sampleOf(c.key).slice(0, 60))}</span>
            </div>`).join('')}</div>
          <div class="row"><button class="b" data-a="allon">全部オン</button><button class="b" data-a="alloff">全部オフ</button></div>
          <div class="hint">列名はクリックして変更できます</div>` : '<div class="info">一覧を指定すると列が表示されます</div>'}
        </section>
        <section>
          <h3>⑤ 詳細ページからも取得（任意）</h3>
          ${linkCols.length ? `
          <select data-f="linkColumn" ${running ? 'disabled' : ''}>
            <option value="">リンク列を選択…</option>
            ${linkCols.map((c) => `<option value="${esc(c.key)}" ${state.linkColumn === c.key ? 'selected' : ''}>${esc(c.name)}（${esc(sampleOf(c.key).slice(0, 40))}）</option>`).join('')}
          </select>
          <div class="row"><button class="b" data-a="detail" ${running || !state.linkColumn || !state.rows.length ? 'disabled' : ''}>各行の詳細ページを取得</button></div>
          <div class="hint">会社概要の表（所在地・代表者・設立など）、電話番号、メールを各行に追加します。ログイン中ならそのまま見られます</div>`
          : '<div class="info">リンク列があると使えます</div>'}
        </section>
        <section>
          <h3>⑥ 条件チェックに送る（任意）</h3>
          ${linkCols.length ? `<div class="row"><button class="b" data-a="tolead" ${running || !state.linkColumn || !state.rows.length ? 'disabled' : ''}>⑤で選んだリンク先を条件チェックへ送る</button></div>
          <div class="hint">各リンク先を開いて、電話・メール・問い合わせ・従業員数・資本金・設立・更新日で絞り込みます</div>` : '<div class="info">リンク列があると使えます</div>'}
        </section>
        <section>
          <div class="row">
            <button class="b pri" data-a="csv" ${state.rows.length ? '' : 'disabled'}>CSV保存</button>
            <button class="b" data-a="copy" ${state.rows.length ? '' : 'disabled'}>表をコピー</button>
            <button class="b warn" data-a="clear" ${running || !state.rows.length ? 'disabled' : ''}>データ消去</button>
            <button class="b" data-a="restore" style="display:none">前回分を復元</button>
          </div>
        </section>
      </div>`}
    </div>`;
    const sel = root.querySelector('select[data-f="paginationMode"]');
    if (sel) sel.value = state.paginationMode;
    if (!state.rows.length && !running) {
      chrome.storage.local.get('last_closed').then((o) => {
        const lc = o.last_closed;
        const btn = root && root.querySelector('[data-a="restore"]');
        if (lc && lc.rows && lc.rows.length && btn) { btn.style.display = ''; btn.textContent = `前回分（${lc.rows.length}件）を復元`; }
      }).catch(() => {});
    }
  }

  function statusHTML() {
    return `<span class="n">${state.rows.length.toLocaleString()}</span> 件取得済み` +
      (state.running ? ' ・ <b>実行中</b>' : state.paused ? ' ・ 一時停止中' : '') +
      (state.message ? `<div class="info">${esc(state.message)}</div>` : '');
  }

  async function onClick(e) {
    const btn = e.target.closest('[data-a]');
    if (!btn || btn.disabled) return;
    const a = btn.dataset.a;
    if (a === 'close') { state.panelOpen = false; save(true); unmount(); return; }
    if (a === 'min') { state.minimized = !state.minimized; save(); render(); return; }
    if (a === 'detect') { doDetect(); return; }
    if (a === 'nextcand') {
      candIndex = (candIndex + 1) % candidates.length;
      setList(candidates[candIndex]);
      state.message = `候補 ${candIndex + 1} / ${candidates.length}`;
      render(); return;
    }
    if (a === 'pick') {
      const el = await pickElement('取得したい一覧の「1件分」をクリックしてください');
      if (!el) return;
      const g = groupFromClicked(el);
      if (!g) { state.message = '同じ形の行が見つかりませんでした。1件分の外枠あたりをクリックしてみてください。'; render(); return; }
      candidates = [g]; candIndex = 0;
      setList(g); state.message = ''; render(); return;
    }
    if (a === 'showrows') { highlight(findRows(), '#2563eb'); return; }
    if (a === 'picknext') {
      const el = await pickElement('「次へ」ボタンをクリックしてください（ページは移動しません）');
      if (!el) return;
      const target = el.closest(CLICKABLE) || el;
      state.nextSelector = cssPath(target);
      state.nextText = labelOf(target);
      save(); render();
      highlight([target], '#16a34a');
      return;
    }
    if (a === 'shownext') { const n = findNext(); if (n) { n.scrollIntoView({ block: 'center' }); await sleep(200); highlight([n], '#16a34a'); } return; }
    if (a === 'start') {
      if (!state.rowSelector || !findRows().length) doDetect();
      if (!findRows().length) return;
      clearHighlight();
      Object.assign(state, { running: true, paused: false, phase: 'list', pagesDone: 0, zeroStreak: 0, scrollMiss: 0, message: '開始しました' });
      processed = new WeakMap();
      await save(true); render();
      runList(); return;
    }
    if (a === 'resume') {
      state.running = true; state.paused = false;
      await save(true); render();
      state.phase === 'detail' ? runDetail() : runList();
      return;
    }
    if (a === 'stop') {
      state.running = false; state.paused = true;
      state.message = '停止しました。「再開」で続きから実行できます。';
      save(true); render(); return;
    }
    if (a === 'detail') {
      if (state.detailIndex >= state.rows.length) state.detailIndex = 0;
      Object.assign(state, { running: true, paused: false, phase: 'detail', message: '詳細ページの取得を開始しました' });
      await save(true); render();
      runDetail(); return;
    }
    if (a === 'tolead') {
      const col = state.linkColumn;
      const nameCol = state.columns.find((c) => c.enabled && !c.key.endsWith('@href') && !c.key.endsWith('@src') && c.key !== '_all');
      const { lead_sites } = await chrome.storage.local.get('lead_sites');
      const list = lead_sites || [];
      const keys = new Set(list.map((x) => x.key));
      let added = 0;
      for (const r of state.rows) {
        const url = r[col];
        if (!url || !/^https?:/i.test(url)) continue;
        let host = '';
        try { host = new URL(url).hostname; } catch (err) { continue; }
        const mode = host === location.hostname ? 'page' : 'domain';
        const u = new URL(url); u.hash = '';
        const key = mode === 'page' ? u.href : host.replace(/^www\./, '').toLowerCase();
        if (keys.has(key)) continue;
        keys.add(key);
        list.push({ key, url, title: nameCol ? String(r[nameCol.key] || '') : '', query: location.hostname + ' の一覧', mode });
        added++;
      }
      await chrome.storage.local.set({ lead_sites: list });
      state.message = `${added}件を条件チェックへ送りました`;
      render();
      chrome.runtime.sendMessage({ type: 'openApp' });
      return;
    }
    if (a === 'allon' || a === 'alloff') { state.columns.forEach((c) => { c.enabled = a === 'allon'; }); save(); render(); return; }
    if (a === 'csv') { downloadCSV(); return; }
    if (a === 'copy') {
      try { await navigator.clipboard.writeText(toTSV()); state.message = 'コピーしました。Excel やスプレッドシートに貼り付けできます。'; }
      catch (err) { state.message = 'コピーできませんでした。CSV保存を使ってください。'; }
      render(); return;
    }
    if (a === 'clear') {
      if (!confirm(`取得済みの ${state.rows.length}件 を消去します。よろしいですか？`)) return;
      Object.assign(state, { rows: [], columns: [], columnsAuto: false, detailIndex: 0, pagesDone: 0, paused: false, phase: '', message: 'データを消去しました' });
      seen = new Set(); processed = new WeakMap();
      refreshPreview(); save(true); render(); return;
    }
    if (a === 'restore') {
      const lc = (await chrome.storage.local.get('last_closed')).last_closed;
      if (!lc) return;
      Object.assign(state, { rows: lc.rows, columns: lc.columns, columnsAuto: true, linkColumn: lc.linkColumn || '', detailIndex: lc.detailIndex || 0, message: `前回分 ${lc.rows.length}件 を復元しました` });
      seen = new Set(state.rows.map(rowHash));
      await chrome.storage.local.remove('last_closed');
      save(true); render(); return;
    }
  }

  function onChange(e) {
    const t = e.target;
    if (t.dataset.f) {
      const f = t.dataset.f;
      if (f === 'delaySec') state.delaySec = Math.max(1, parseFloat(t.value) || 3);
      else if (f === 'maxPages') state.maxPages = Math.max(1, parseInt(t.value, 10) || 1000);
      else state[f] = t.value;
      save(); t.blur(); render(); return;
    }
    if (t.dataset.col != null) {
      state.columns[+t.dataset.col].enabled = t.checked;
      save(); render(); return;
    }
    if (t.dataset.colname != null) {
      state.columns[+t.dataset.colname].name = t.value.trim() || state.columns[+t.dataset.colname].name;
      save(); t.blur(); render(); return;
    }
  }

  function onDragStart(e) {
    const hd = e.target.closest('[data-drag]');
    if (!hd || e.target.closest('button')) return;
    e.preventDefault();
    const rect = hostEl.getBoundingClientRect();
    const dx = e.clientX - rect.left, dy = e.clientY - rect.top;
    const move = (ev) => {
      const x = Math.max(0, Math.min(innerWidth - 80, ev.clientX - dx));
      const y = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy));
      Object.assign(hostEl.style, { left: x + 'px', top: y + 'px', right: 'auto' });
      state.panelPos = { x, y };
    };
    const up = () => { window.removeEventListener('mousemove', move, true); window.removeEventListener('mouseup', up, true); save(); };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  }

  // ---------------------------------------------------------------- 起動
  const ready = load().catch(() => {});

  const loggedIn = async () => { try { return (await chrome.runtime.sendMessage({ type: 'isUnlocked' })).ok; } catch (e) { return false; } };

  async function toggle() {
    await ready;
    if (!state) return;
    if (hostEl) { state.panelOpen = false; save(true); unmount(); return; }
    if (!(await loggedIn())) return; // ログアウト中はパネルを開かない
    state.panelOpen = true;
    save(true);
    mount();
    if (!state.rowSelector || !findRows().length) doDetect();
    else { refreshPreview(); render(); }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'toggle') toggle();
  });
  // ほかの画面でログアウトしたら、パネルを閉じる（実行中の取得はそのまま続く）
  setInterval(async () => { if (hostEl && !(await loggedIn())) unmount(); }, 5000);

  (async () => {
    await ready;
    if (!state) return;
    if (state.panelOpen && (await loggedIn())) {
      mount();
      if (state.rowSelector) { await waitForRows(5000); refreshPreview(); render(); }
    }
    if (state.running) {
      await sleep(1200);
      if (state.phase === 'detail') runDetail();
      else if (state.phase === 'list') runList();
    }
  })();
})();
