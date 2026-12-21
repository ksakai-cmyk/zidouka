// Googleマップのタブで動き、検索結果の一覧を最後までスクロールして、店名・電話・住所・カテゴリ・ウェブサイトを集める
// （「集め方」で「Googleマップで探す」を選んだときだけ使う）
(async () => {
  if (window.__LS_MAPS__) return;
  window.__LS_MAPS__ = true;

  const get = async (keys) => chrome.storage.local.get(keys);
  const me = (await chrome.runtime.sendMessage({ type: 'whoami' })).tabId;
  let { lead_search: s, lead_config: cfg } = await get(['lead_search', 'lead_config']);
  if (s && s.cfg) cfg = s.cfg; // 実行を始めたときの設定
  if (!s || s.tabId !== me || !cfg || s.engine !== 'gmaps') return;
  const meta0 = s.qmeta && s.qmeta[s.queryIndex];
  if (meta0 && meta0.type === 'enrich') return; // 名前での追加検索は search.js が行う
  const resumedByHuman = s.phase === 'searchPaused' && s.awaitingHuman;
  if (s.phase !== 'search' && !resumedByHuman) return;
  cfg = LS.mapsCfg(cfg);

  const norm = (t) => LS.norm(String(t || ''));
  const log = (level, msg) => chrome.runtime.sendMessage({ type: 'log', level, src: 'マップ', msg }).catch(() => {});
  const testOrigin = (() => { try { return cfg.mapsBase ? new URL(cfg.mapsBase).origin : ''; } catch (e) { return ''; } })(); // テスト用
  const isMapsPage = () => (/(^|\.)google\.[a-z.]+$/i.test(location.hostname) || location.origin === testOrigin) && location.pathname.startsWith('/maps');
  const feed = () => document.querySelector('div[role="feed"]');
  const placePanel = () => location.pathname.startsWith('/maps/place/') && document.querySelector('h1');

  function isBlocked() {
    if (/^\/sorry/.test(location.pathname) || /(^|\.)consent\.google\./i.test(location.hostname)) return true;
    if ([...document.querySelectorAll('iframe[src*="recaptcha"], #captcha-form, .g-recaptcha')].some((e) => e.getBoundingClientRect().height > 20)) return true;
    return /unusual traffic|通常と異なるトラフィック|ロボットではない/i.test(document.body ? document.body.innerText.slice(0, 2000) : '');
  }
  const atEnd = () => { const f = feed(); return !!f && /リストの最後に到達しました|You've reached the end of the list|You.ve reached the end/i.test(f.innerText.slice(-400)); };
  const noResults = () => /Google マップで見つかりませんでした|結果が見つかりませんでした|Google Maps can't find|No results found/i.test(document.body ? document.body.innerText.slice(0, 3000) : '');

  // ---- 場所のURL → 重複を見分けるためのキー
  function placeKey(href) {
    const id = String(href).match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i);
    if (id) return id[1].toLowerCase();
    const cid = String(href).match(/[?&]cid=(\d+)/);
    if (cid) return 'cid' + cid[1];
    const nm = String(href).match(/\/maps\/place\/([^/]+)/), ll = String(href).match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
    return nm ? decodeURIComponent(nm[1]).replace(/\+/g, ' ') + (ll ? `@${(+ll[1]).toFixed(5)},${(+ll[2]).toFixed(5)}` : '') : '';
  }
  // Googleを経由するリンクから本来のURLを取り出す
  function realUrl(href) {
    try {
      const u = new URL(href);
      if (/(^|\.)google\.[a-z.]+$/i.test(u.hostname)) { const q = u.searchParams.get('q') || u.searchParams.get('url'); return q && /^https?:/i.test(q) ? q : ''; }
      return /^https?:$/.test(u.protocol) ? u.href : '';
    } catch (e) { return ''; }
  }
  const PHONE_RE = /(?:\+81[\s-]?)?0\d{1,4}[\s-]\d{1,4}[\s-]\d{3,4}|0120[\s-]?\d{2,3}[\s-]?\d{3}|0\d{9,10}(?!\d)/;
  const BUTTON_WORDS = /^(ウェブサイト|ルート|経路|予約|オンライン予約|オンラインで予約|メニュー|注文|共有|保存|電話|順番待ち|クーポン|予約する|Website|Directions|Order online|Reserve a table|Call)$/;
  const HOURS_RE = /^(営業中|営業時間外|まもなく営業終了|まもなく営業開始|営業開始|営業終了|24 時間営業|24時間営業|定休日|臨時休業|閉業|Open|Closed|Opens|Closes)/;
  const IS_ADDR = (t) => /\d|丁目|番地|[都道府県市区町村郡]/.test(t) && !HOURS_RE.test(t) && !/^[¥￥$]/.test(t) && t.length <= 60;

  function closedOf(text) {
    if (/閉業|Permanently closed/i.test(text)) return 'permanent';
    if (/臨時休業|Temporarily closed/i.test(text)) return 'temporary';
    return '';
  }
  function ratingOf(el) {
    const img = el.querySelector('[role="img"][aria-label]');
    const a = img ? img.getAttribute('aria-label') : '';
    const r = a.match(/([0-5](?:\.\d)?)/), n = a.match(/(\d[\d,]*)\s*件|(\d[\d,]*)\s*(?:reviews|クチコミ)/i);
    return { rating: r ? +r[1] : null, reviews: n ? +String(n[1] || n[2]).replace(/,/g, '') : null };
  }

  // ---- 一覧の1件（カード）を読む
  function readCard(a) {
    let card = a.closest('[role="article"]');
    if (!card) { card = a; for (let i = 0; i < 4 && card.parentElement && card.parentElement !== feed(); i++) { const p = card.parentElement; if (p.querySelectorAll('a[href*="/maps/place/"]').length > 1) break; card = p; } }
    const text = card.innerText || '';
    if (/^\s*(スポンサー|広告|Sponsored)\s*$/m.test(text)) return null; // 広告の枠は地域外のことがあるため除く
    const name = norm(a.getAttribute('aria-label') || card.getAttribute('aria-label') || '');
    if (!name) return null;
    const lines = text.split('\n').map(norm).filter((l) => l && l !== name && !BUTTON_WORDS.test(l) && !/^[0-5](\.\d)?$/.test(l) && !/^\([\d,]+\)$/.test(l));
    let category = '', address = '';
    for (const l of lines) {
      if (!l.includes('·')) continue;
      const parts = l.split('·').map((x) => norm(x.replace(/[⠀⠀]/g, ''))).filter(Boolean);
      if (!parts.length || HOURS_RE.test(parts[0])) continue;
      if (!category && !IS_ADDR(parts[0]) && !/^[¥￥$]/.test(parts[0])) category = parts[0];
      const ad = parts.slice(category ? 1 : 0).find(IS_ADDR);
      if (!address && ad) address = ad;
      if (category) break;
    }
    const pm = text.match(PHONE_RE);
    const web = [...card.querySelectorAll('a[href]')].map((x) => ({ x, u: realUrl(x.href) })).find(({ x, u }) => u && !/\/maps\//.test(u) && (/ウェブサイト|website/i.test(`${x.getAttribute('aria-label') || ''} ${x.getAttribute('data-value') || ''} ${x.textContent}`) || !/(^|\.)google\./i.test(new URL(u).hostname)));
    return Object.assign({ name, url: a.href.split('?')[0], category, address, phone: pm ? norm(pm[0]) : '', website: web ? web.u : '', closed: closedOf(text) }, ratingOf(card));
  }

  // ---- 1件だけ一致して、場所のページが直接開いたとき
  function readPlacePanel() {
    const h1 = document.querySelector('h1');
    const name = norm(h1 && h1.textContent);
    if (!name) return null;
    const root = h1.closest('[role="main"]') || document.body;
    const btn = (sel) => root.querySelector(sel);
    const cat = btn('button[jsaction*="category"]');
    const adr = btn('button[data-item-id="address"]');
    const tel = btn('button[data-item-id^="phone:tel:"]');
    const web = btn('a[data-item-id="authority"]');
    const telNo = tel ? (norm(tel.innerText).match(PHONE_RE) || [])[0] || tel.getAttribute('data-item-id').replace('phone:tel:', '') : '';
    return Object.assign({ name, url: location.href.split('?')[0], category: norm(cat && cat.textContent), address: norm(adr && (adr.getAttribute('aria-label') || adr.innerText)).replace(/^住所[:：]\s*/, ''),
      phone: norm(telNo), website: web ? realUrl(web.href) : '', closed: closedOf(root.innerText.slice(0, 1500)) }, ratingOf(root));
  }

  // 変化があるまで待つ（タイマーだけに頼らない：裏のタブでも止まりにくい）
  const waitMut = (el, ms) => new Promise((res) => {
    let done = false;
    const mo = new MutationObserver(() => { if (!done) { done = true; mo.disconnect(); setTimeout(res, 300); } });
    mo.observe(el, { childList: true, subtree: true });
    setTimeout(() => { if (!done) { done = true; mo.disconnect(); res(); } }, ms);
  });

  // ---- 表示を待つ
  for (let i = 0; i < 40 && !feed() && !placePanel() && !isBlocked() && !noResults(); i++) await LS.sleep(500);

  if (isBlocked()) {
    if (resumedByHuman) return;
    Object.assign(s, { phase: 'searchPaused', blocked: true, awaitingHuman: true, blockedAt: Date.now(), message: 'Googleマップで確認画面（同意・CAPTCHA）が出ました。マップのタブで確認を済ませると、自動で再開します。' });
    log('warn', `確認画面を検出: ${location.href}`);
    await chrome.storage.local.set({ lead_search: s });
    chrome.runtime.sendMessage({ type: 'notify', tabId: me, sticky: true, focus: cfg.bringFront !== false, notify: cfg.notify !== false, message: 'Googleマップで確認画面が出ました。このタブで確認を済ませると、自動で再開します。' });
    return;
  }
  if (!isMapsPage()) return;
  if (resumedByHuman) {
    ({ lead_search: s } = await get('lead_search'));
    if (!s || s.tabId !== me || s.phase !== 'searchPaused') return;
    Object.assign(s, { phase: 'search', blocked: false, awaitingHuman: false, resumeAt: null, message: '確認が済んだので、マップでの検索を自動で再開しました' });
    await chrome.storage.local.set({ lead_search: s });
    if (cfg.notify !== false) chrome.runtime.sendMessage({ type: 'notify', message: '確認が済んだので、マップでの検索を自動で再開しました。' });
  }

  const query = s.queries[s.queryIndex];
  const t0 = Date.now();
  let places = [], status = 'none';
  if (feed()) {
    // 一覧を最後までスクロール（「リストの最後に到達しました」が出るか、増えなくなるまで）
    const f = feed();
    let last = -1, still = 0;
    status = 'time';
    while (Date.now() - t0 < 150000) {
      if (isBlocked()) { status = 'blocked'; break; }
      if (atEnd()) { status = 'end'; break; }
      const as = f.querySelectorAll('a[href*="/maps/place/"]');
      if (as.length === last) { if (++still >= 6) { status = 'stall'; break; } } else { still = 0; last = as.length; }
      if (as.length >= 400) { status = 'cap'; break; }
      if (as.length) as[as.length - 1].scrollIntoView({ block: 'end' });
      f.scrollTop = f.scrollHeight; // 最後に一番下へ（途中の位置に戻ると次が読み込まれない）
      // 画面に出ていないタブではスクロールの合図が届かないことがあるため、合図も直接送る
      f.dispatchEvent(new Event('scroll'));
      f.dispatchEvent(new WheelEvent('wheel', { deltaY: 1200, bubbles: true }));
      await waitMut(f, 2500);
    }
    const seen = new Set();
    for (const a of f.querySelectorAll('a[href*="/maps/place/"]')) {
      const k = placeKey(a.href);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const c = readCard(a);
      if (c) places.push(Object.assign(c, { key: k }));
    }
  } else if (placePanel()) {
    const c = readPlacePanel();
    if (c) places = [Object.assign(c, { key: placeKey(location.href) })];
    status = 'end';
  } else status = noResults() ? 'end' : 'none';

  // ---- 追加
  const { lead_sites: sites0 } = await get('lead_sites');
  const sites = sites0 || [];
  const keys = new Set(sites.map((x) => x.key));
  let added = 0, dup = 0, closed = 0, noWeb = 0;
  for (const p of places) {
    const key = 'maps:' + p.key;
    if (keys.has(key)) { dup++; continue; }
    keys.add(key);
    if (p.closed === 'permanent') closed++;
    if (!p.website) noWeb++;
    sites.push({ key, url: p.website || p.url, title: p.name, snippet: [p.category, p.address, p.phone].filter(Boolean).join(' / '), query, mode: 'maps', runId: s.runId || '', at: Date.now(),
      maps: Object.assign({}, p, { areaHint: (meta0 && meta0.area) || '' }) });
    added++;
  }
  const full = status === 'end';
  if (status === 'stall' && places.length && places.length % 20 === 0 && document.hidden)
    log('warn', `「${query}」: 一覧の読み込みが ${places.length}件で止まりました。マップのウィンドウが最小化されているか、ほかの画面に隠れていると読み込まれないことがあります。マップのウィンドウを見える場所に置いてください`);
  const STATUS = { end: '一覧の最後まで読みました', stall: 'これ以上読み込まれませんでした', time: '時間の上限（2分半）で区切りました', cap: '400件で区切りました', none: '一覧を読み取れませんでした', blocked: '確認画面が出ました' };
  log(places.length ? 'info' : 'warn', `「${query}」: ${places.length}件（追加 ${added}・重複 ${dup}${closed ? '・閉業 ' + closed : ''}${noWeb ? '・ウェブサイトなし ' + noWeb : ''}）— ${STATUS[status]} ${Math.round((Date.now() - t0) / 1000)}秒${status === 'none' ? ' ' + location.href : ''}`);

  ({ lead_search: s } = await get('lead_search'));
  if (!s || s.tabId !== me) return;
  s.backoff = 0;
  s.message = `マップ「${query}」: ${places.length}件中 ${added}件を追加`;
  // 一覧の最後まで読めなかった（件数が多い）ときは「取りきれていない」として、細かい地域に分ける
  const r = LS.advance(s, cfg, { links: places.length, added, hasNext: !full && places.length >= 60, maxPages: 1 });
  r.logs.forEach((l) => log(l.level, l.msg));
  if (r.done) {
    s.phase = 'searchDone';
    s.queryIndex = s.queries.length;
    s.message = r.budget ? `${r.budget}（${sites.length}件）` : `マップでの検索完了: ${s.queriesRun || s.queries.length}回 / ${sites.length}件`;
  }
  await chrome.storage.local.set({ lead_sites: sites, lead_search: s });
  if (r.done || s.phase !== 'search') return;
  chrome.runtime.sendMessage({ type: 'searchNext', delayMs: LS.jitter((cfg.searchDelay || 8) * 1000) });
})();
