// 検索エンジンのタブで動き、検索結果のURLを集めて次のページ・次のクエリへ進む
(async () => {
  if (window.__LS_SEARCH__) return;
  window.__LS_SEARCH__ = true;

  const get = async (keys) => chrome.storage.local.get(keys);
  const me = (await chrome.runtime.sendMessage({ type: 'whoami' })).tabId;
  let { lead_search: s, lead_config: cfg } = await get(['lead_search', 'lead_config']);
  if (s && s.cfg) cfg = s.cfg; // 実行を始めたときの設定（途中で画面の設定を変えても混ざらない）
  if (!s || s.tabId !== me || !cfg) return;
  // 確認画面で止まっている間に、このタブで確認が済んで検索結果が表示された場合は自動で再開する
  const resumedByHuman = s.phase === 'searchPaused' && s.awaitingHuman;
  if (s.phase !== 'search' && !resumedByHuman) return;
  cfg = Object.assign({}, cfg, { engine: s.engine || cfg.engine }); // 途中で切り替えたエンジン
  // Googleマップの一覧は maps.js が読む（名前での追加検索だけはここで行う）
  if (s.engine === 'gmaps') {
    const m = s.qmeta && s.qmeta[s.queryIndex];
    if (!(m && m.type === 'enrich')) return;
    cfg.engine = 'google';
  }

  const ENGINE_HOST = /(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.co\.jp|yahoo\.com|duckduckgo\.com)$/i;

  function isBlocked() {
    if (/^\/sorry/.test(location.pathname)) return true;
    if (document.querySelector('#captcha-form, #recaptcha, .g-recaptcha, #b_captcha, iframe[src*="recaptcha"][src*="bframe"], #challenge-form')) {
      return [...document.querySelectorAll('#captcha-form, #recaptcha, .g-recaptcha, #b_captcha, iframe[src*="bframe"], #challenge-form')]
        .some((e) => e.getBoundingClientRect().height > 20);
    }
    return /unusual traffic|通常と異なるトラフィック|ロボットではない|自動化されたクエリ/i.test(document.body ? document.body.innerText.slice(0, 3000) : '');
  }

  function decodeRedirect(href) {
    let u;
    try { u = new URL(href); } catch (e) { return null; }
    if (!ENGINE_HOST.test(u.hostname) && !(cfg.engine === 'custom' && u.hostname === location.hostname && !cfg.site)) return u.href;
    // 検索エンジンのリダイレクトURLから本来のURLを取り出す
    const ru = u.pathname.match(/\/RU=([^/]+)/);
    if (ru) return decodeURIComponent(ru[1]);
    for (const p of ['uddg', 'url', 'q', 'u', 'adurl']) {
      let v = u.searchParams.get(p);
      if (!v) continue;
      if (p === 'u' && /^a1/.test(v)) {
        try { v = atob(v.slice(2).replace(/-/g, '+').replace(/_/g, '/')); } catch (e) { continue; }
      }
      if (/^https?:\/\//.test(v)) return v;
    }
    return u.hostname === location.hostname ? u.href : null;
  }

  function resultLinks() {
    const out = [];
    const seenUrl = new Set();
    const anchors = [...document.querySelectorAll('a[href]')];
    for (const a of anchors) {
      const heading = a.querySelector('h2,h3,h4') || a.closest('h2,h3,h4');
      if (!heading) continue;
      if (a.closest('#tads, #bottomads, [data-text-ad], .b_ad, .sw-Ad, .ads-ad, [aria-label="広告"]')) continue;
      const url = decodeRedirect(a.href);
      if (!url || !/^https?:/i.test(url)) continue;
      let host;
      try { host = new URL(url).hostname; } catch (e) { continue; }
      if (ENGINE_HOST.test(host)) continue;
      if (cfg.engine === 'custom' && !cfg.site && host === location.hostname) continue;
      if (seenUrl.has(url)) continue;
      seenUrl.add(url);
      const title = LS.norm(heading.textContent).slice(0, 200);
      out.push({ url, title, snippet: snippetOf(a, title) });
    }
    return out;
  }

  // 検索結果の説明文（SNSのプロフィール文や電話番号が載っていることが多い）
  function snippetOf(a, title) {
    let box = a.closest('.MjjYud, div.g, li.b_algo, .sw-CardBase, .algo, .result, [data-snc], [data-hveid]');
    if (!box) { box = a; for (let i = 0; i < 4 && box.parentElement; i++) { box = box.parentElement; if (LS.norm(box.textContent).length > title.length + 40) break; } }
    let t = LS.norm(box.innerText || box.textContent || '');
    if (t.startsWith(title)) t = t.slice(title.length);
    t = t.replace(/\s*(含まれない|Missing)\s*[:：].*$/i, '').replace(/\s*必須にする\s*[:：].*$/, '');
    return t.slice(0, 500);
  }

  // 「一致する情報は見つかりませんでした」などの表示
  function noResultsText() {
    const t = document.body ? document.body.innerText.slice(0, 4000) : '';
    const m = t.match(/一致する情報は見つかりませんでした|did not match any documents|検索結果はありません|に一致する検索結果がありません|There are no results for|該当するページが見つかりません|No results found/i);
    return m ? m[0] : '';
  }

  const log = (level, msg) => chrome.runtime.sendMessage({ type: 'log', level, src: '検索', msg }).catch(() => {});

  function hasNextPage() {
    if (document.querySelector('#pnnext, a.sb_pagN, a[rel~="next"], .Pagenation__next a, a.Pagination__next')) return true;
    return [...document.querySelectorAll('a,button')].some((e) => /^(次へ|次のページ|次|next)\s*[>›»]?$/i.test(LS.norm(e.textContent)) || /次のページ|next page/i.test(e.getAttribute('aria-label') || ''));
  }

  async function waitResults(ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (resultLinks().length || isBlocked()) return;
      await LS.sleep(500);
    }
  }

  await LS.sleep(1200);
  await waitResults(8000);

  if (isBlocked()) {
    if (resumedByHuman) return; // まだ確認画面のまま
    s.phase = 'searchPaused';
    s.blocked = true;
    s.awaitingHuman = true;
    s.blockedAt = Date.now();
    s.message = '検索エンジンの確認画面（CAPTCHA）が出ました。検索タブで確認を済ませると、自動で再開します。';
    log('warn', `確認画面（CAPTCHA）を検出: ${location.href}`);
    await chrome.storage.local.set({ lead_search: s });
    if ((cfg.onCaptcha || 'manual') === 'manual') {
      chrome.runtime.sendMessage({
        type: 'notify', tabId: me, sticky: true,
        focus: cfg.bringFront !== false, notify: cfg.notify !== false,
        message: '検索エンジンの確認画面が出ました。このタブで確認を済ませると、自動で再開します。',
      });
    }
    return;
  }

  if (resumedByHuman) {
    if (!resultLinks().length) return; // 検索結果のページではない
    ({ lead_search: s } = await get('lead_search'));
    if (!s || s.tabId !== me || s.phase !== 'searchPaused') return;
    Object.assign(s, { phase: 'search', blocked: false, awaitingHuman: false, blockHandled: false, resumeAt: null, message: '確認が済んだので、検索を自動で再開しました' });
    await chrome.storage.local.set({ lead_search: s });
    if (cfg.notify !== false) chrome.runtime.sendMessage({ type: 'notify', message: '確認が済んだので、検索を自動で再開しました。' });
  }

  // ---- 名前で追加検索（補完）: 結果の説明文から日付・メール・住所・電話を読み取り、ツール画面に渡す
  const meta0 = s.qmeta && s.qmeta[s.queryIndex];
  if (meta0 && meta0.type === 'enrich') {
    const results = resultLinks();
    const res = LS.readEnrich(results, meta0);
    chrome.runtime.sendMessage({ type: 'enrichResult', key: meta0.key, result: res }).catch(() => {});
    const LABEL = { activity: '活動', email: 'メール', address: '住所', phone: '電話' };
    const got = res.field === 'activity' ? `言及 ${res.hits}件${res.dates && res.dates.length ? '・最新 ' + res.dates[0] : ''}${meta0.tbs ? '（期間指定あり）' : ''}`
      : res.field === 'email' ? (res.emails && res.emails.length ? res.emails.join(', ') : '見つからず')
      : res.field === 'address' ? (res.address || '見つからず') : (res.phones && res.phones.length ? res.phones.join(', ') : '見つからず');
    log(results.length ? 'info' : 'warn', `名前検索「${meta0.q}」（${LABEL[res.field]}）: 結果 ${results.length}件・本人の結果 ${res.hits}件 → ${got}${results.length ? '' : (noResultsText() ? '（検索エンジンの表示: ' + noResultsText() + '）' : '')}`);
    ({ lead_search: s } = await get('lead_search'));
    if (!s || s.tabId !== me) return;
    s.backoff = 0;
    // 念入り: 見つからなければ、次の候補の検索をすぐ後ろに差し込む
    if (!LS.enrichFound(res) && meta0.alts && meta0.alts.length) {
      const next = Object.assign({}, meta0, { q: meta0.alts[0], alts: meta0.alts.slice(1), attempt: (meta0.attempt || 1) + 1 });
      s.queries.splice(s.queryIndex + 1, 0, next.q);
      s.qmeta.splice(s.queryIndex + 1, 0, next);
      log('info', `  → 見つからなかったので、別の検索「${next.q}」も試します（${next.attempt}回目）`);
    }
    s.message = `名前で追加検索 ${s.queryIndex + 1} / ${s.queries.length}: ${meta0.name}（${LABEL[res.field]}）`;
    const r = LS.advance(s, Object.assign({}, cfg, { maxQueries: 0, maxHours: 0 }), { links: results.length, added: 1, hasNext: false, maxPages: 1 });
    if (r.done) { s.phase = 'searchDone'; s.queryIndex = s.queries.length; s.message = `名前で追加検索 完了（${s.queriesRun}回）`; }
    await chrome.storage.local.set({ lead_search: s });
    if (!r.done && s.phase === 'search') chrome.runtime.sendMessage({ type: 'searchNext', delayMs: LS.jitter((cfg.searchDelay || 8) * 1000) });
    return;
  }

  // 結果を追加（会社サイトはドメイン単位、SNS・ブログ・対象サイトのページは1ページ＝1件で重複除外）
  const links = resultLinks();
  const query = s.queries[s.queryIndex];
  const pageModeAll = !!(cfg.site && cfg.site.trim());
  const excludes = LS.lines(cfg.excludes);
  const exempt = LS.siteHostsOf(query).concat(LS.siteOf(cfg) ? [LS.domainKey('https://' + LS.siteOf(cfg))] : []);
  const isExempt = (host) => exempt.some((d) => d && (host === d || host.endsWith('.' + d)));
  const { lead_sites: sites0 } = await get('lead_sites');
  const sites = sites0 || [];
  const keys = new Set(sites.map((x) => x.key));
  const prevRun = new Map(sites.map((x) => [x.key, x.runId || '']));
  s.seenPrev = s.seenPrev || [];
  const seenPrev = new Set(s.seenPrev);
  let added = 0, freshPrev = 0;
  const why = { dup: 0, excluded: 0, post: 0, prev: 0 };
  const exHosts = new Set();
  for (const l of links) {
    const host = LS.domainKey(l.url);
    if (!isExempt(host) && LS.isExcluded(host, excludes)) { why.excluded++; exHosts.add(host); continue; }
    const perPage = pageModeAll || isExempt(host) || LS.isMultiTenant(host);
    let url = l.url;
    if (perPage && LS.isMultiTenant(host)) {
      url = LS.profileUrl(l.url);
      if (!url) { why.post++; continue; } // 投稿・リールなど持ち主がわからないページ
    }
    const mode = perPage ? 'page' : 'domain';
    const key = LS.siteKey(url, mode);
    if (!key || keys.has(key)) {
      // 前の回で集めて残したデータと同じもの：この回では初めて見たので「新しい結果」として数える（打ち切りの判定がずれないように）
      if (key && prevRun.has(key) && prevRun.get(key) !== (s.runId || '') && !seenPrev.has(key)) { seenPrev.add(key); freshPrev++; why.prev++; }
      else why.dup++;
      continue;
    }
    keys.add(key);
    sites.push({ key, url, title: l.title, snippet: l.snippet, query, mode, runId: s.runId || '', at: Date.now() });
    added++;
  }
  // デバッグ用の記録
  const detail = [`結果 ${links.length}件`, `追加 ${added}`];
  if (why.dup) detail.push(`重複 ${why.dup}`);
  if (why.prev) detail.push(`前のデータにある ${why.prev}`);
  if (why.excluded) detail.push(`除外リスト ${why.excluded}（${[...exHosts].slice(0, 4).join(', ')}）`);
  if (why.post) detail.push(`投稿・リール等 ${why.post}`);
  if (!links.length) {
    const nr = noResultsText();
    log('warn', `「${query}」${s.queryPage + 1}ページ目: 検索結果0件 — ${nr ? `検索エンジンの表示「${nr}」（検索語を見直してください）` : '結果のリンクを読み取れませんでした（ページの作りが違う可能性）'} ${location.href}`);
  } else {
    log(added ? 'info' : 'warn', `「${query}」${s.queryPage + 1}ページ目: ${detail.join(' / ')}`);
  }

  // 最新の状態を読み直す（ツール画面で停止された場合に備えて）
  ({ lead_search: s } = await get('lead_search'));
  if (!s || s.tabId !== me) return;
  s.backoff = 0; // 正常に取れたら待ち時間の段階をリセット
  s.seenPrev = [...seenPrev].slice(-20000);
  const pageNo = (s.queryPage || 0) + 1;
  s.message = `「${query}」 ${pageNo}ページ目: ${links.length}件中 ${added}件を追加` + (why.excluded ? `（除外リスト ${why.excluded}件）` : '');
  // 次のページ・次の検索・地域の分割・打ち切り・上限を決める
  const r = LS.advance(s, cfg, { links: links.length, added: added + freshPrev, hasNext: hasNextPage(), maxPages: cfg.pagesPerQuery });
  r.logs.forEach((l) => log(l.level, l.msg));
  const done = r.done;
  if (done) {
    s.phase = 'searchDone';
    s.queryIndex = s.queries.length;
    s.message = r.budget ? `${r.budget}（${sites.length}件）` : `検索完了: ${s.queriesRun || s.queries.length}回検索 / ${sites.length}件`;
  }
  await chrome.storage.local.set({ lead_sites: sites, lead_search: s });
  if (done || s.phase !== 'search') return;

  // 待機と次ページへの移動は background が行う（裏のタブでもタイマーが遅れないように）
  chrome.runtime.sendMessage({ type: 'searchNext', delayMs: LS.jitter((cfg.searchDelay || 8) * 1000) });
})();
