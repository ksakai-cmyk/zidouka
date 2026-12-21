// サイトの掲載企業を全件取得: 一覧ページから詳細ページのリンクと「次のページ」を見つける
var SC = (function () {
  const norm = LS.norm;
  const PAGER_RE = /\/page\/\d+\/?$|[?&](page|p|pg|paged|pageno|pn|offset|start)=\d+/i;
  const NEXT_TXT = /^(次へ|次のページ|次ページ|次|next|next page|>|›|»|>>|→|≫|＞|次の\d+件)\s*[>›»→≫]*$|^(次へ|次のページ|next)\s*[>›»→≫]+$/i;
  const SKIP_PATH = /\/(tag|tags|category|categories|author|search|login|signup|register|contact|inquiry|privacy|policy|terms|sitemap|feed|wp-admin|wp-login|cart|faq|help)(\/|$)/i;

  const sameHost = (a, b) => a.replace(/^www\./, '') === b.replace(/^www\./, '');
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // パスの形: 数字の部分を # に（例 /company/4743/ → /company/#/）
  function shapeNum(u) {
    const keys = [...u.searchParams.keys()].filter((k) => !/^utm_/.test(k)).sort();
    return u.pathname.replace(/\d+/g, '#') + (keys.length ? '?' + keys.join('&') : '');
  }
  // パスの形: 最後の部分を * に（例 /shop/ice-cafe/ → /shop/*/）
  function shapeLast(u) {
    const segs = u.pathname.split('/');
    let i = segs.length - 1;
    if (segs[i] === '') i--;
    if (i < 2) return null; // /xxx/ のような1階層目はメニューと区別できないので使わない
    segs[i] = '*';
    return segs.join('/');
  }
  function shapeToRegex(shape) {
    const [path, q] = shape.split('?');
    let re = '^' + escRe(path).replace(/#/g, '\\d+').replace(/\\\*/g, '[^/]+') + '$';
    return { re, keys: q ? q.split('&') : [] };
  }
  function userPattern(p) {
    // 利用者が入力した形（例 /company/*/ や /company/#/）
    p = p.trim();
    if (!p) return null;
    try { if (/^https?:/.test(p)) p = new URL(p).pathname; } catch (e) {}
    return { re: '^' + escRe(p).replace(/#/g, '\\d+').replace(/\\\*/g, '[^/]+') + '$', keys: [], label: p };
  }
  function matches(pattern, u) {
    if (!new RegExp(pattern.re).test(u.pathname)) return false;
    return pattern.keys.every((k) => u.searchParams.has(k));
  }

  function analyze(html, pageUrl, pattern) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = new URL(pageUrl);
    const links = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      let u;
      try { u = new URL(a.getAttribute('href'), base); } catch (e) { continue; }
      if (!/^https?:$/.test(u.protocol)) continue;
      u.hash = '';
      const heading = a.querySelector('h1,h2,h3,h4,.title,.name,[class*="title"],[class*="name"]');
      links.push({ u, href: u.href, text: norm((heading || a).textContent), rel: a.getAttribute('rel') || '', aria: a.getAttribute('aria-label') || a.getAttribute('title') || '' });
    }
    const internal = links.filter((l) => sameHost(l.u.hostname, base.hostname));

    // 詳細ページの形を決める（指定がなければ、同じ形のリンクが一番多いもの）
    let pat = pattern || null;
    if (!pat) {
      const groups = new Map();
      const add = (shape, l, kind) => {
        if (!shape) return;
        if (!groups.has(shape)) groups.set(shape, { shape, kind, urls: new Set(), texts: [] });
        const g = groups.get(shape);
        g.urls.add(l.href);
        g.texts.push(l.text);
      };
      for (const l of internal) {
        if (PAGER_RE.test(l.href) || SKIP_PATH.test(l.u.pathname) || l.u.pathname === base.pathname) continue;
        if (/^\d+$/.test(l.text) || NEXT_TXT.test(l.text)) continue;
        add(shapeNum(l.u), l, 'num');
        add(shapeLast(l.u), l, 'last');
      }
      let best = null;
      for (const g of groups.values()) {
        if (g.urls.size < 3) continue;
        if (g.kind === 'num' && !/#/.test(g.shape)) continue; // 数字を含まない形は「最後の部分」側で評価
        const score = g.urls.size + (g.kind === 'num' ? 0.5 : 0);
        if (!best || score > best.score) best = { ...g, score };
      }
      if (best) pat = { ...shapeToRegex(best.shape), label: best.shape.replace(/#/g, '数字') };
    }

    const details = new Map();
    if (pat) {
      for (const l of internal) {
        if (!matches(pat, l.u) || PAGER_RE.test(l.href)) continue;
        const prev = details.get(l.href);
        if (!prev || (l.text && l.text.length > prev.length && l.text.length < 120)) details.set(l.href, l.text);
      }
    }

    // 次のページ
    let next = null;
    const relNext = doc.querySelector('link[rel="next"][href], a[rel~="next"][href]');
    if (relNext) { try { next = new URL(relNext.getAttribute('href'), base).href; } catch (e) {} }
    if (!next) {
      const cand = internal.find((l) => (l.text.length <= 20 && NEXT_TXT.test(l.text)) || /^(次|next)/i.test(l.aria) || /次のページ|next page/i.test(l.aria));
      if (cand) next = cand.href;
    }
    // 最終ページ番号（表示用）
    let lastPage = null;
    for (const l of internal) {
      if (/^\d{1,5}$/.test(l.text) && PAGER_RE.test(l.href)) lastPage = Math.max(lastPage || 0, +l.text);
    }
    if (next && next === base.href) next = null;

    return {
      details: [...details].map(([url, title]) => ({ url, title })),
      next, lastPage, pattern: pat,
    };
  }

  return { analyze, userPattern };
})();
