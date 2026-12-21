// 企業サイトの確認: 電話・メール・問い合わせ・従業員数・資本金・設立・最終更新日
var EX = (function () {
  const norm = LS.norm;

  const COMPANY_TXT = /会社概要|企業情報|会社情報|会社案内|企業概要|法人概要|団体概要|事業所概要|会社紹介|企業紹介|私たちについて|about ?us|^about$|^company$|corporate|会社について|クリニック概要|医院概要|医院案内|医院紹介|クリニック紹介|クリニック案内|当院について|院内紹介|院長紹介|ドクター紹介|医師紹介|店舗情報|店舗案内|店舗紹介|サロン情報|サロン紹介|サロン案内|教室案内|事務所概要|事務所案内|事業者情報|特定商取引|特商法/i;
  const COMPANY_HREF = /company|about|corporate|profile|outline|gaiyou?|overview|kaisha|corp|clinic|doctor|shop|salon|store|tokusho|tokutei|legal|law/i;
  const CONTACT_TXT = /お問い?合わ?せ|問い?合わ?せ|お問合せ|contact|inquiry|ご相談|資料請求|見積|ご予約|予約|WEB予約|ネット予約|カウンセリング|来店予約/i;
  const CONTACT_HREF = /contact|inquiry|toiawase|otoiawase|mailform|form|reserve|reservation|yoyaku|booking|counsel/i;
  const LINE_RE = /^https?:\/\/(lin\.ee|line\.me\/(R\/)?ti\/p|page\.line\.me|liff\.line\.me)/i;
  const BOOKING_RE = /(airrsv\.net|coubic\.com|select-type\.com|reserva\.be|epark\.jp|beauty\.hotpepper\.jp|tol-app\.jp|squareup\.com\/appointments|stores\.jp|calendly\.com|timerex\.net|mr-reserve|clinics\.app|medicalpass|formrun|form\.run|tayori\.com|ssl\.form-mailer|1cs\.jp|reservestock|peraichi\.com\/landing_pages)/i;
  const NEWS_TXT = /お知らせ|ニュース|新着|最新情報|トピックス|更新情報|news|topics|information|ブログ|blog|インフォメーション/i;
  const NEWS_HREF = /news|topics|info|blog|whatsnew|release|oshirase/i;
  const ACCESS_TXT = /アクセス|所在地|拠点|事業所|営業所|店舗一覧|店舗情報|会社案内|access|location|office|map/i;
  const ACCESS_HREF = /access|location|office|map|shop|store|kyoten|base/i;
  const FORM_SERVICES = /form\.run|formrun|docs\.google\.com\/forms|forms\.gle|hsforms|hubspot|typeform|tayori|formzu|form-mailer|formmailer|jotform|wufoo|kintone|formbridge|cognito|mailchimp|ssgform|ws\.formzu/i;
  const REFUSAL = /営業(目的|関係|関連|活動)?の?(お電話|電話|メール|ご連絡|連絡|ご案内|勧誘|セールス)[^。\n]{0,20}(お断り|ご遠慮|お控え|受け付けて(い|お)りません)|(セールス|勧誘|売り込み)[^。\n]{0,15}(お断り|ご遠慮|お控え)|営業(メール|電話)?(は|を)?(一切)?(お断り|ご遠慮)/;
  const EMAIL_NOISE = /(example\.(com|jp|co\.jp)|sentry|wixpress|domain\.com|email\.com|xxx|sample|yourdomain|test\.com|\.(png|jpe?g|gif|webp|svg|css|js)$)/i;

  // ---- 同じサイトへのアクセスは間隔を空ける（掲載サイトに一度にアクセスが集中しないように）
  let hostInterval = 1000;
  const gates = new Map();
  function setHostInterval(ms) { hostInterval = Math.max(300, ms || 1000); }
  async function politeFetch(url, timeoutMs, opt) {
    const host = LS.domainKey(url);
    const gap = LS.isSNS(host) ? Math.max(3000, hostInterval * 3) : hostInterval; // SNSはゆっくり
    const msg = { type: 'pfetch', url, timeout: timeoutMs || 20000, gap, credentials: opt && opt.credentials };
    for (let i = 0; i < 2; i++) {
      try {
        const r = await chrome.runtime.sendMessage(msg);
        if (r) return r;
      } catch (e) { /* 裏方が再起動した直後などは1回だけやり直す */ }
    }
    return LS.fetchPage(url, timeoutMs, opt); // 念のための予備（ツール画面から直接読む）
  }

  // ---- 掲載ページから、その企業の公式サイトのURLを探す
  const SNS_RE = /(^|\.)(instagram\.com|twitter\.com|x\.com|facebook\.com|fb\.com|line\.me|lin\.ee|tiktok\.com|youtube\.com|youtu\.be|google\.[a-z.]+|goo\.gl|g\.page|maps\.app\.goo\.gl|tabelog\.com|hotpepper\.jp|gnavi\.co\.jp|retty\.me|amazon\.co\.jp|rakuten\.co\.jp|linktr\.ee|lit\.link|note\.com|ameblo\.jp)$/i;
  const OFFICIAL_LABEL = /^(URL|ホームページ|ホームページURL|HP|公式HP|公式サイト|公式ホームページ|Webサイト|WEBサイト|ウェブサイト|Web|WEB|サイト|website|web site|オフィシャルサイト)$/i;
  function findOfficial(page, excludes) {
    const portal = LS.domainKey(page.url);
    const ok = (href) => {
      if (!href || !/^https?:/i.test(href)) return false;
      const h = LS.domainKey(href);
      return h && h !== portal && !h.endsWith('.' + portal) && !SNS_RE.test(h) && !LS.isExcluded(h, excludes);
    };
    for (const k of Object.keys(page.pairs)) {
      if (!OFFICIAL_LABEL.test(k)) continue;
      const m = page.pairs[k].match(/https?:\/\/[^\s"'<>（）()、，,]+/);
      if (m && ok(m[0])) return m[0];
      const l = page.links.find((x) => ok(x.href) && page.pairs[k].includes(x.text) && x.text);
      if (l) return l.href;
    }
    const l = page.links.find((x) => ok(x.href) && (/公式サイト|公式HP|ホームページ|Webサイト|ウェブサイト|オフィシャル|website/i.test(x.text + ' ' + x.title) || /^https?:\/\//.test(x.text)));
    return l ? l.href.split('#')[0] : '';
  }

  function parse(html, url, mainOnly) {
    // ブロック要素の後ろに改行を入れて、行単位の「項目：値」を拾いやすくする
    html = html.replace(/<br\s*\/?>/gi, '\n').replace(/(<\/(p|div|li|tr|h[1-6]|dd|dt|td|th|section|article|table|ul|ol)>)/gi, '$1\n');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (mainOnly) {
      // 掲載サイトの詳細ページ: サイト自体のヘッダー・フッター・メニュー・サイドバーは見ない
      doc.querySelectorAll('header, footer, nav, aside, [role="banner"], [role="contentinfo"], [role="navigation"], [id*="header"], [id*="footer"], [class*="header"], [class*="footer"], [class*="sidebar"], [id*="sidebar"], [class*="breadcrumb"]')
        .forEach((e) => { if (e !== doc.body && !e.querySelector('main, article, h1')) e.remove(); });
    }
    const rss = doc.querySelector('link[rel="alternate"][type*="rss"], link[rel="alternate"][type*="atom"]');
    const og = doc.querySelector('meta[property="og:site_name"]');
    const metaDesc = norm(((doc.querySelector('meta[name="description"], meta[property="og:description"]') || {}).content) || '').slice(0, 300);
    // 名前の候補: 構造化データ（JSON-LD）に書かれた事業者名
    const ldNames = [], modDates = [];
    doc.querySelectorAll('meta[property="article:modified_time"], meta[property="og:updated_time"], meta[property="article:published_time"], meta[name="last-modified"]').forEach((m) => { const v = String(m.content || ''); if (/^(19|20)\d{2}-\d{2}-\d{2}/.test(v)) modDates.push(v.slice(0, 10)); });
    doc.querySelectorAll('time[datetime]').forEach((m) => { const v = String(m.getAttribute('datetime') || ''); if (/^(19|20)\d{2}-\d{2}-\d{2}/.test(v) && modDates.length < 30) modDates.push(v.slice(0, 10)); });
    doc.querySelectorAll('script[type="application/ld+json"]').forEach((sc) => {
      try {
        const walk = (o) => {
          if (!o || typeof o !== 'object') return;
          if (Array.isArray(o)) return o.forEach(walk);
          const t = [].concat(o['@type'] || []).join(',');
          if (o.name && typeof o.name === 'string' && /Organization|LocalBusiness|Dentist|MedicalClinic|Medical|Physician|Hospital|Store|Salon|HealthAndBeauty|ProfessionalService|Corporation|Restaurant|Dental|Clinic/i.test(t)) ldNames.push(o.name);
          for (const k of ['dateModified', 'datePublished']) if (typeof o[k] === 'string' && /^(19|20)\d{2}-\d{2}-\d{2}/.test(o[k])) modDates.push(o[k].slice(0, 10));
          if (o['@graph']) walk(o['@graph']);
          if (o.publisher) walk(o.publisher);
          if (o.provider) walk(o.provider);
        };
        walk(JSON.parse(sc.textContent));
      } catch (e) {}
    });
    const appName = (doc.querySelector('meta[name="application-name"], meta[name="apple-mobile-web-app-title"]') || {}).content || '';
    doc.querySelectorAll('script,style,noscript,template,svg').forEach((e) => e.remove());
    // ロゴ画像の説明文。メニューやバナーの画像（「一般歯科」「小児歯科」などのボタン）は除く
    const logoAlts = [];
    {
      let origin = ''; try { origin = new URL(url).origin; } catch (e) {}
      const isHome = (a) => { if (!a) return false; const h = (a.getAttribute('href') || '').trim(); if (/^(\/|\.\/|index\.html?|\/index\.html?|#?)$/i.test(h)) return true; try { const u = new URL(h, url); return u.origin === origin && /^\/(index\.(html?|php))?$/i.test(u.pathname); } catch (e) { return false; } };
      const inMenu = (img) => !!img.closest('nav, li, [class*="menu" i], [class*="nav" i], [class*="banner" i], [class*="slide" i], [class*="bnr" i], [id*="menu" i], [id*="nav" i]');
      const seen = new Set();
      const push = (img) => { const a = norm(img.getAttribute('alt') || ''); if (!a || a.length > 40 || seen.has(a)) return; seen.add(a); logoAlts.push(a); };
      // 確かなロゴ: class/id/ファイル名に logo、h1 の中、トップへのリンクの画像
      doc.querySelectorAll('img[alt]').forEach((img) => {
        const tag = `${img.className || ''} ${img.id || ''} ${img.getAttribute('src') || ''} ${(img.parentElement && img.parentElement.className) || ''}`;
        const logoish = /logo|ロゴ/i.test(tag) || !!img.closest('[class*="logo" i], [id*="logo" i], h1');
        if (logoish || (isHome(img.closest('a')) && !inMenu(img))) push(img);
      });
      // ほかに無ければ、ヘッダーの最初の画像（メニューの中のものは除く）
      if (!logoAlts.length) { const hd = doc.querySelector('header, #header, .header'); const img = hd && [...hd.querySelectorAll('img[alt]')].find((i) => !inMenu(i)); if (img) push(img); }
      logoAlts.splice(3);
    }
    // ヘッダーに文字で書かれたサイト名（画像ではないもの）
    const brand = [];
    {
      const hd = doc.querySelector('header, #header, .header, [role="banner"]') || doc.body;
      const seenB = new Set();
      const pushB = (t) => { t = norm(t || ''); if (t.length >= 2 && t.length <= 40 && !seenB.has(t)) { seenB.add(t); brand.push(t); } };
      if (hd) hd.querySelectorAll('.site-title, .site-name, .site-branding, [class*="site-title" i], [class*="sitename" i], [class*="site-name" i], [class*="sitetitle" i], [class*="brand" i], #logo, .logo, [class*="logo" i], [itemprop="name"], h1 a').forEach((e) => { if (brand.length < 3 && !e.closest('nav, li')) pushB(e.textContent); });
      doc.querySelectorAll('[itemscope][itemtype*="Organization" i] [itemprop="name"], [itemscope][itemtype*="LocalBusiness" i] [itemprop="name"], [itemscope][itemtype*="Medical" i] [itemprop="name"], [itemscope][itemtype*="Store" i] [itemprop="name"]').forEach((e) => { if (brand.length < 5) pushB(e.textContent); });
    }
    // 住所の直前（または同じ行の〒の前）に書かれた名前。フッター・住所欄・アクセス欄・医院／店舗情報の欄から
    const addrNames = [];
    {
      const blocks = [...doc.querySelectorAll('footer, address, [class*="footer" i], [id*="footer" i], [class*="access" i], [id*="access" i], [class*="address" i], [class*="clinic-info" i], [class*="clinicinfo" i], [class*="shop-info" i], [class*="shopinfo" i], [class*="store-info" i], [class*="company" i], [class*="overview" i], [class*="information" i], [class*="info" i]')].slice(0, 40);
      const seenA = new Set();
      const ADDR = /〒\s*\d{3}\s*-?\s*\d{4}|^(住所|所在地)\s*[:：]?|^(北海道|東京都|京都府|大阪府|[^\s]{2,3}県)\S{1,12}[市区町村郡]/;
      const SKIP = /^(TEL|Tel|tel|電話|FAX|Fax|住所|所在地|アクセス|営業時間|診療時間|受付時間|休診日|定休日|E-?mail|メール|MAP|地図|Google|最寄|駐車場|copyright|©)/i;
      for (const el of blocks) {
        if (addrNames.length >= 6) break;
        const lines = el.textContent.split('\n').map((x) => norm(x)).filter(Boolean);
        for (let i = 0; i < lines.length && addrNames.length < 6; i++) {
          if (!ADDR.test(lines[i])) continue;
          const before = lines[i].split(/〒|住所\s*[:：]?|所在地\s*[:：]?/)[0].trim();
          for (const c of [before, lines[i - 1], lines[i - 2]]) {
            if (!c) continue;
            const t = c.replace(/^(医院名|院名|店名|店舗名|名称|クリニック名|病院名|会社名|社名|施設名)\s*[:：]?\s*/, '').trim();
            if (t.length < 2 || t.length > 40 || SKIP.test(t) || /\d{2,4}-\d{2,4}-\d{3,4}|〒|@/.test(t) || seenA.has(t)) continue;
            seenA.add(t); addrNames.push(t); break;
          }
        }
      }
    }
    const footEl = doc.querySelector('footer, [class*="footer"], [id*="footer"], [class*="copyright"], [id*="copyright"]');
    const footText = norm(footEl ? footEl.textContent : '').slice(-600);
    const cm = footText.match(/(?:©|\(c\)|copyright)\s*(?:\d{4}(?:\s*[-–~〜]\s*\d{4})?\s*)?[,.]?\s*([^©]{2,50}?)\s*(?:all\s*rights\s*reserved|無断転載|$|\.(?:\s|$))/i);
    const copyright = cm ? cm[1].replace(/^\s*\d{4}\s*/, '').replace(/[.,\s]+$/, '').trim() : '';
    const h1 = norm((doc.querySelector('h1') || {}).textContent || '').slice(0, 60);
    const base = url;
    const abs = (h) => { try { return new URL(h, base).href; } catch (e) { return null; } };

    // Cloudflare のメール保護（画面では [email protected]、中身は暗号化）を元に戻す
    const cf = (hex) => { try { const k = parseInt(hex.slice(0, 2), 16); let o = ''; for (let i = 2; i < hex.length; i += 2) o += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return o; } catch (e) { return ''; } };
    doc.querySelectorAll('[data-cfemail]').forEach((e) => { const m = cf(e.getAttribute('data-cfemail')); if (m) e.textContent = ' ' + m + ' '; });
    doc.querySelectorAll('a[href*="/cdn-cgi/l/email-protection#"]').forEach((a) => {
      const m = cf((a.getAttribute('href').split('#')[1] || ''));
      if (m && m.includes('@')) { a.setAttribute('href', 'mailto:' + m); if (!a.textContent.includes('@')) a.textContent = ' ' + m + ' '; }
    });
    const links = [];
    const whereOf = (a) => { const w = a.closest && a.closest('header, footer, nav, [class*="menu"], [class*="nav"], [class*="fixed"], [class*="float"], [class*="cta"], [id*="menu"], [id*="nav"]'); return w ? (w.tagName === 'HEADER' ? 'ヘッダー' : w.tagName === 'FOOTER' ? 'フッター' : w.tagName === 'NAV' ? 'メニュー' : /cta|fixed|float/i.test((w.className || '') + (w.id || '')) ? '固定ボタン・バナー' : 'メニュー') : '本文'; };
    doc.querySelectorAll('a[href]').forEach((a) => {
      const raw = a.getAttribute('href');
      const img = a.querySelector('img[alt]');
      const text = norm(a.textContent || '') || norm(img ? img.getAttribute('alt') : '');
      links.push({ raw, href: abs(raw), text, title: [a.getAttribute('title'), a.getAttribute('aria-label'), img && norm(a.textContent || '') ? img.getAttribute('alt') : ''].filter(Boolean).join(' '), where: whereOf(a) });
    });
    // <a> 以外のボタン（data-href・onclick の画面移動）
    doc.querySelectorAll('[data-href], [data-url], [onclick*="location"]').forEach((a) => {
      const raw = a.getAttribute('data-href') || a.getAttribute('data-url') || ((a.getAttribute('onclick') || '').match(/location(?:\.href)?\s*=\s*['"]([^'"]+)/) || [])[1];
      if (raw) links.push({ raw, href: abs(raw), text: norm(a.textContent || ''), title: a.getAttribute('aria-label') || a.getAttribute('title') || '', where: whereOf(a) + '（ボタン）' });
    });
    let formInfo = null;
    try { formInfo = LS.formFacts(doc); } catch (e) {}
    const forms = [...doc.querySelectorAll('form')].filter((f) => f.querySelector('textarea, input[type="email"]') || /contact|inquiry|toiawase|mail/i.test(f.getAttribute('action') || ''));
    const formIframe = [...doc.querySelectorAll('iframe[src], script[src], embed[src]')].some((e) => FORM_SERVICES.test(e.getAttribute('src') || ''))
      || FORM_SERVICES.test(html.slice(0, 400000).match(/(?:src|action)=["'][^"']+["']/g)?.join(' ') || '');

    const text = (doc.body ? doc.body.textContent : '').normalize('NFKC');
    const pairs = {};
    const addPair = (k, v) => {
      k = norm(k).normalize('NFKC').replace(/[:：\s]+$/, '').replace(/\s/g, '');
      v = norm(v).normalize('NFKC');
      if (!k || !v || k.length > 15 || v.length > 300) return;
      if (pairs[k] == null) pairs[k] = v;
    };
    doc.querySelectorAll('dt').forEach((dt) => {
      let dd = dt.nextElementSibling;
      while (dd && dd.tagName !== 'DD' && dd.tagName !== 'DT') dd = dd.nextElementSibling;
      if (dd && dd.tagName === 'DD') addPair(dt.textContent, dd.textContent);
    });
    doc.querySelectorAll('tr').forEach((tr) => {
      const c = [...tr.children].filter((x) => x.tagName === 'TH' || x.tagName === 'TD');
      if (c.length >= 2 && (c[0].tagName === 'TH' || norm(c[0].textContent).length <= 12)) addPair(c[0].textContent, c[1].textContent);
    });
    // 「項目：値」形式の行
    for (const line of text.split('\n')) {
      const m = line.trim().match(/^([^\s:：]{2,10})\s*[:：]\s*(.{1,200})$/);
      if (m) addPair(m[1], m[2]);
    }

    return {
      url, title: norm(doc.title), ogSite: og ? og.getAttribute('content') : '', metaDesc, ldNames, modDates, appName, logoAlts, brand, addrNames, copyright, h1, links, hasForm: forms.length > 0 || formIframe, formInfo,
      text, pairs, rss: rss ? abs(rss.getAttribute('href')) : null,
    };
  }

  function sameSite(href, key) {
    const h = LS.domainKey(href);
    return h && (h === key || h.endsWith('.' + key) || key.endsWith('.' + h));
  }

  // お問い合わせのリンクを選ぶ（「コンタクトレンズ」「お知らせ」「採用」などのページは選ばない）
  const CONTACT_NG = /コンタクト\s*レンズ|contact[\s_\-]*lens|contactlens|glasses|眼鏡|メガネ|recruit|採用|求人|blog|ブログ|news|topics|お知らせ|新着|information|faq|よくある|コラム|column|症例|case|staff|doctor|treatment|medical|menu|price|料金|access|アクセス|privacy|プライバシー|sitemap/i;
  const CONTACT_HREF_W = /(^|[\/_\-.])(contact|contacts|contactus|contact-us|inquiry|inquiries|enquiry|toiawase|otoiawase|mailform|mail-form|form|forms|mail|request|consultation|quote|estimate|mitsumori|soudan)([\/_\-.]|$)/i;
  // どんな場合も問い合わせではないもの（コンタクトレンズ・採用）
  const CONTACT_NEVER = /コンタクト\s*レンズ|contact[\s_\-]*lens|contactlens|glasses|眼鏡|メガネ|recruit|採用|求人/i;
  const CONTACT_WORD = /お問い?合わ?せ|お問合せ|お問い合せ|問い?合わ?せ|問合せ|contact|inquiry|enquiry/i;
  // 問い合わせの入口になりやすいことば（候補を探すためだけに使う。決めるのはページの中身）
  const CONTACT_WIDE = /ご相談|無料相談|相談窓口|ご質問|ご依頼|お見積|見積(り)?依頼|無料見積|メールで(の)?(ご)?相談|メールフォーム|フォームはこちら|法人のお客様|資料請求|request|consultation|quote|estimate|mitsumori|soudan/i;
  const RESERVE_HREF_W = /(^|[\/_\-.])(reserve|reservation|yoyaku|booking|web-?yoyaku|appointment)([\/_\-.]|$)/i;
  const CONTACT_SHORT = /^(お問い?合わ?せ|お問合せ|問い?合わ?せ|お問い合わせ(フォーム|窓口|はこちら)?|メール(での)?お問い合わせ|メールフォーム|ご相談|資料請求|お見積り?(依頼)?|contact(\s*us)?|inquiry|mail)$/i;
  function bestContact(page, key, exclude) {
    const c = contactCandidates(page, key, exclude);
    return c[0] || null;
  }
  // 問い合わせの候補を点数順に並べる（同じサイトのページと、外部のフォーム）
  function contactCandidates(page, key, exclude) {
    const out = new Map();
    for (const l of page.links) {
      if (!l.href || !/^https?:/i.test(l.href)) continue;
      const ext = !sameSite(l.href, key);
      if (ext) {
        if (FORM_SERVICES.test(l.href) && !/hubspot\.com\/?$/.test(l.href)) { const u = l.href.split('#')[0]; if (!out.has(u)) out.set(u, { url: u, kind: 'external', text: norm(`${l.text || ''} ${l.title || ''}`).slice(0, 30), where: l.where || '', score: 7 }); }
        continue;
      }
      if (/\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?)(\?|$)/i.test(l.href)) continue;
      const u0 = l.href.split('#')[0];
      if (exclude && exclude.includes(u0) && !/#/.test(l.href)) continue;
      let path = ''; try { path = decodeURIComponent(new URL(l.href).pathname); } catch (e) {}
      const txt = norm(`${l.text || ''} ${l.title || ''}`).trim();
      const last = path.replace(/\/+$/, '').split('/').pop() || '';
      const pathOk = CONTACT_HREF_W.test('/' + last) && !CONTACT_NEVER.test(path);
      const txtOk = (CONTACT_WORD.test(txt) || CONTACT_WIDE.test(txt)) && !CONTACT_NEVER.test(txt) && txt.length <= 24;
      if (CONTACT_NEVER.test(path) || CONTACT_NEVER.test(txt)) continue;
      if ((CONTACT_NG.test(path) && !pathOk && !txtOk) || (CONTACT_NG.test(txt) && !txtOk && !pathOk)) continue;
      let sc = 0, kind = '';
      if (CONTACT_SHORT.test(txt.replace(/\s+/g, ''))) { sc += 6; kind = 'contact'; }
      else if (CONTACT_WORD.test(txt) && txt.length <= 24) { sc += 4; kind = 'contact'; }
      else if (CONTACT_WIDE.test(txt) && txt.length <= 24) { sc += 3; kind = 'contact'; }
      if (CONTACT_HREF_W.test(path)) { sc += 3; kind = kind || 'contact'; }
      if (!kind && /^(ご予約|予約|WEB予約|ネット予約|オンライン予約|予約フォーム|来院予約|来店予約|ご予約はこちら|予約はこちら)$/.test(txt.replace(/\s+/g, ''))) { sc += 3; kind = 'reserve'; }
      if (!kind && RESERVE_HREF_W.test(path)) { sc += 2; kind = 'reserve'; }
      if (!sc) continue;
      if (/ヘッダー|メニュー|フッター|固定/.test(l.where || '')) sc += 1;
      const prev = out.get(u0);
      if (!prev || prev.score < sc) out.set(u0, { url: u0, kind, text: txt.slice(0, 30), where: l.where || '', score: sc, anchor: /#/.test(l.href) ? l.href.split('#')[1] : '' });
    }
    return [...out.values()].sort((a, b) => b.score - a.score);
  }
  function _oldBestContact(page, key, exclude) {
    let best = null, bestScore = 0, bestKind = '', bestText = '';
    for (const l of page.links) {
      if (!l.href || !/^https?:/i.test(l.href) || !sameSite(l.href, key)) continue;
      if (/\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?)(\?|$)/i.test(l.href)) continue;
      if (exclude && exclude.includes(l.href.split('#')[0])) continue;
      let path = ''; try { path = decodeURIComponent(new URL(l.href).pathname); } catch (e) {}
      const txt = norm(`${l.text || ''} ${l.title || ''}`).trim();
      // 最後の区切りが contact などなら、親のフォルダ（/menu/ /information/）は問わない。
      // 文字が「アクセス・お問い合わせ」のように問い合わせを含むなら、ほかの語があっても候補にする
      const last = path.replace(/\/+$/, '').split('/').pop() || '';
      const pathOk = CONTACT_HREF_W.test('/' + last) && !CONTACT_NEVER.test(path);
      const txtOk = CONTACT_WORD.test(txt) && !CONTACT_NEVER.test(txt) && txt.length <= 20;
      if (CONTACT_NEVER.test(path) || CONTACT_NEVER.test(txt)) continue;
      if ((CONTACT_NG.test(path) && !pathOk && !txtOk) || (CONTACT_NG.test(txt) && !txtOk && !pathOk)) continue;
      let sc = 0, kind = '';
      if (CONTACT_SHORT.test(txt.replace(/\s+/g, ''))) { sc += 6; kind = 'contact'; }
      else if (CONTACT_WORD.test(txt) && txt.length <= 20) { sc += 4; kind = 'contact'; }
      if (CONTACT_HREF_W.test(path)) { sc += 3; kind = kind || 'contact'; }
      if (!kind && /^(ご予約|予約|WEB予約|ネット予約|オンライン予約|予約フォーム|来院予約|来店予約|ご予約はこちら|予約はこちら)$/.test(txt.replace(/\s+/g, ''))) { sc += 3; kind = 'reserve'; }
      if (!kind && RESERVE_HREF_W.test(path)) { sc += 2; kind = 'reserve'; }
      if (sc > bestScore) { best = l.href.split('#')[0]; bestScore = sc; bestKind = kind; bestText = txt.slice(0, 30); }
    }
    return best ? { url: best, kind: bestKind, text: bestText } : null;
  }

  // ページの入力フォームが何のフォームか決める
  // 戻り値 { verdict: 'contact'|'recruit'|'reserve'|'special'|'embed'|'none', fields, why }
  const RECRUIT_F = /応募|エントリー|採用|求人|履歴書|職務経歴|希望職種|志望|recruit|entry|career/i;
  const RESERVE_F = /予約|ご来院|来院日|来店日|希望日時|希望日|ご希望の日|診療予約|reserve|booking|appointment/i;
  const SPECIAL_F = /ハラスメント|内部通報|公益通報|コンプライアンス|個人情報(の)?(開示|訂正|利用停止|お問い合わせ窓口)|苦情|whistle|harassment/i;
  const MEDIA_F = /取材|メディア(関係|の方|掲載)|報道|プレス|press|広告掲載|掲載(の)?(ご)?依頼|出版|出演/i;
  const LOGIN_F = /ログイン|login|sign ?in|会員登録|新規登録|パスワード|マイページ/i;
  const NEWS_F = /メルマガ|メールマガジン|ニュースレター|newsletter|subscribe|購読|配信登録/i;
  const SEARCH_F = /検索|search|キーワード/i;
  const SEND_F = /送信|確認|次へ|入力内容|submit|send|confirm|問い合わせる|申し込|相談する|依頼する|進む/i;
  function judgeForms(info, pageText, pageTitle) {
    if (!info) return { verdict: 'none', fields: [], why: 'フォームの情報なし' };
    const head = `${pageTitle || ''} ${(info.heads || []).join(' ')}`;
    let best = null;
    for (const f of info.forms || []) {
      const lab = `${(f.labels || []).join(' ')} ${(f.buttons || []).join(' ')} ${f.head || ''} ${f.cls || ''} ${f.action || ''}`;
      if (f.password) continue; // ログイン
      if (f.search && f.inputs <= 2 && !f.textarea) continue; // サイト内検索
      if (!f.textarea && f.inputs <= 2 && (NEWS_F.test(lab) || (f.email && !f.tel && f.inputs <= 1))) continue; // メルマガ登録
      if (LOGIN_F.test(lab) && !f.textarea) continue;
      const contactish = (f.textarea >= 1 && f.inputs >= 1) || (f.inputs >= 3 && (f.email || f.tel)) || (f.textarea >= 1 && (f.email || f.tel));
      if (!contactish) continue;
      const sendOk = (f.buttons || []).some((b) => SEND_F.test(b)) || f.tag === 'form';
      const ctx = `${lab} ${head}`;
      let verdict = 'contact';
      if (SPECIAL_F.test(ctx)) verdict = 'special';
      else if (MEDIA_F.test(`${(f.labels || []).join(' ')} ${f.head || ''}`) || (MEDIA_F.test(head) && !CONTACT_WORD.test(head.replace(/取材.*$/, '')))) verdict = 'media';
      else if (RECRUIT_F.test(`${(f.labels || []).join(' ')} ${f.head || ''}`) || (RECRUIT_F.test(head) && !CONTACT_WORD.test(head))) verdict = 'recruit';
      else if (RESERVE_F.test(`${(f.labels || []).join(' ')} ${f.head || ''}`) && !CONTACT_WORD.test(`${f.head || ''} ${head}`)) verdict = 'reserve';
      const sc = (verdict === 'contact' ? 10 : 2) + (sendOk ? 2 : 0) + f.textarea + Math.min(f.inputs, 5) / 5;
      if (!best || sc > best.sc) best = { sc, verdict, fields: (f.labels || []).slice(0, 10), buttons: f.buttons || [], why: sendOk ? '' : '送信ボタンが見当たらない' };
    }
    if (best && best.verdict === 'contact') return best;
    // 埋め込み・外部のフォーム（Googleフォーム・formrun・HubSpot など）
    const emb = [...(info.iframes || []), ...(info.scripts || [])].find((x) => FORM_SERVICES.test(x || ''));
    if (emb) return { verdict: 'embed', fields: [], why: emb.slice(0, 80), src: emb };
    if (best) return best;
    return { verdict: 'none', fields: [], why: '' };
  }
  // 「営業のご連絡はご遠慮ください」などの記載（除外はしない。印だけ）
  const SALES_NG = /(営業|セールス|売り込み|勧誘)[^。\n]{0,20}(ご遠慮|お断り|お控え|禁止|受け付けて?(い|お)りません|対応(いた)?しかね|返信(いた)?しかね|ご返信(は)?(いた)?しません)/;
  const PAGE404 = /404|ページが見つかりません|お探しのページ(は|が)(見つかり|存在し)|ページは存在しません|not found|削除された可能性|移動した可能性/i;

  function bestLink(page, key, txtRe, hrefRe, exclude) {
    let best = null, bestScore = 0;
    for (const l of page.links) {
      if (!l.href || !/^https?:/i.test(l.href) || !sameSite(l.href, key)) continue;
      if (/\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?)(\?|$)/i.test(l.href)) continue;
      if (exclude && exclude.includes(l.href.split('#')[0])) continue;
      let s = 0;
      if (txtRe.test(l.text) || txtRe.test(l.title)) s += 3 + (l.text.length <= 10 ? 1 : 0);
      let path = '';
      try { path = new URL(l.href).pathname; } catch (e) {}
      if (hrefRe.test(path)) s += 2;
      if (s > bestScore) { best = l.href.split('#')[0]; bestScore = s; }
    }
    return best;
  }

  // ------------------------------------------------------------ 値の取り出し
  function field(pages, re) {
    for (const p of pages) for (const k of Object.keys(p.pairs)) if (re.test(k)) return p.pairs[k];
    return '';
  }

  function textField(pages, re) {
    for (const p of pages) {
      const m = p.text.match(re);
      if (m) return norm(m[1]);
    }
    return '';
  }

  function parseEmployees(s) {
    if (!s) return null;
    s = s.normalize('NFKC').replace(/,/g, '');
    const m = s.match(/(\d+(?:\.\d+)?)\s*(万)?\s*(名|人)/) || s.match(/(\d+)/);
    if (!m) return null;
    let n = parseFloat(m[1]);
    if (m[2]) n *= 10000;
    return n > 0 && n < 2000000 ? Math.round(n) : null;
  }

  function parseCapital(s) { // 万円で返す
    if (!s) return null;
    s = s.normalize('NFKC').replace(/[,，\s]/g, '');
    let m = s.match(/(\d+(?:\.\d+)?)億(?:(\d+(?:\.\d+)?)万)?/);
    if (m) return parseFloat(m[1]) * 10000 + (m[2] ? parseFloat(m[2]) : 0);
    m = s.match(/(\d+(?:\.\d+)?)千万/); if (m) return parseFloat(m[1]) * 1000;
    m = s.match(/(\d+(?:\.\d+)?)百万/); if (m) return parseFloat(m[1]) * 100;
    m = s.match(/(\d+(?:\.\d+)?)万/); if (m) return parseFloat(m[1]);
    m = s.match(/(\d+(?:\.\d+)?)千円/); if (m) return parseFloat(m[1]) / 10; // 10,000千円
    m = s.match(/(\d{5,})円/); if (m) return parseInt(m[1], 10) / 10000;
    return null;
  }

  const ERA = { 明治: 1867, 大正: 1911, 昭和: 1925, 平成: 1988, 令和: 2018 };
  function parseYear(s) {
    if (!s) return null;
    s = s.normalize('NFKC');
    let m = s.match(/(18|19|20)\d{2}/);
    if (m) return parseInt(m[0], 10);
    m = s.match(/(明治|大正|昭和|平成|令和)\s*(元|\d{1,2})\s*年/);
    if (m) return ERA[m[1]] + (m[2] === '元' ? 1 : parseInt(m[2], 10));
    return null;
  }

  // ---- 電話番号: ラベル（TEL / FAX / TEL・FAX兼用）を前後から判定し、複数番号をすべて拾う
  const NUM_RE = /(?<![\w\-])(?:(?:\+81[\s\-]*(?:\(0\))?[\s\-]*|0)\d{1,4}[\s\-‐−―ー–—.()]{1,3}\d{1,4}[\s\-‐−―ー–—.()]{1,3}\d{3,4}|0120[\s\-‐−―ー–—]?\d{2,3}[\s\-‐−―ー–—]?\d{3}|0\d{9,10})(?!\d)/g;
  const TEL_RE = /TEL|Tel|tel|T\s*E\s*L|電話|でんわ|☎|📞|Phone|PHONE|phone|代表|直通|携帯|フリーダイヤル|フリーコール|ナビダイヤル|問い?合わ?せ|予約|受付|(?<![A-Za-z])T\s*[.:]/g;
  const FAX_RE = /FAX|Fax|fax|F\s*A\s*X|ファックス|ファクス|ファクシミリ|📠|(?<![A-Za-z])F\s*[.:]/g;
  const BOTH_RE = /(TEL|Tel|tel|電話)\s*[・\/／&＆,、兼及び]\s*(FAX|Fax|fax|ファックス|ファクス)|(FAX|Fax|fax|ファックス|ファクス)\s*[・\/／&＆,、兼]\s*(TEL|Tel|tel|電話)|(FAX|ファックス)\s*兼用|兼\s*(FAX|ファックス)/;
  const NOT_PHONE_RE = /(法人番号|登録番号|許可番号|認可番号|届出番号|会員番号|適格|インボイス|郵便|〒|口座|振込|ISBN|No\.?\s*$)/;
  const LOC_RE = /(本社|本店|[^\s:：|｜\/・,、()0-9\-]{1,8}(?:支店|支社|営業所|工場|事業所|センター|事務所|店|オフィス|窓口))/g;

  function lastIndex(re, str) {
    re.lastIndex = 0;
    let m, last = -1;
    while ((m = re.exec(str))) last = m.index + m[0].length;
    return last;
  }
  function normDigits(raw) {
    let d = raw.replace(/\D/g, '');
    if (raw.trim().startsWith('+81') || /^81/.test(d) && d.length >= 11) d = '0' + d.slice(2).replace(/^0/, '');
    return d;
  }
  // 市外局番の桁数（10桁の固定電話。市外局番＋市内局番は必ず6桁）
  // 4桁の市外局番はおもなものを並べ、それ以外は3桁とみなす（01で始まるものは 011 を除いて4桁）
  const AREA4 = new Set('0123 0124 0125 0126 0133 0134 0135 0136 0137 0138 0139 0142 0143 0144 0145 0146 0152 0153 0154 0155 0156 0157 0158 0162 0163 0164 0165 0166 0167 0172 0173 0174 0175 0176 0178 0179 0182 0183 0184 0185 0186 0187 0191 0192 0193 0194 0195 0197 0198 0220 0223 0224 0225 0226 0228 0229 0233 0234 0235 0237 0238 0240 0241 0242 0243 0244 0246 0247 0248 0250 0254 0255 0256 0257 0258 0259 0260 0261 0263 0264 0265 0266 0267 0268 0269 0270 0274 0276 0277 0278 0279 0280 0282 0283 0284 0285 0287 0288 0289 0291 0293 0294 0295 0296 0297 0299 0422 0428 0436 0438 0439 0460 0463 0465 0466 0467 0470 0475 0476 0478 0479 0480 0493 0494 0495 0531 0532 0533 0536 0537 0538 0539 0544 0545 0547 0548 0550 0551 0553 0554 0555 0556 0557 0558 0561 0562 0563 0564 0565 0566 0567 0568 0569 0572 0573 0574 0575 0576 0577 0578 0581 0584 0585 0586 0587 0594 0595 0596 0597 0598 0599 0721 0725 0735 0736 0737 0738 0739 0740 0742 0743 0744 0745 0746 0747 0748 0749 0761 0763 0765 0766 0767 0768 0770 0771 0772 0773 0774 0776 0778 0779 0790 0791 0794 0795 0796 0797 0798 0799 0820 0823 0824 0826 0827 0829 0833 0834 0835 0836 0837 0838 0845 0846 0847 0848 0852 0853 0854 0855 0856 0857 0858 0859 0863 0865 0866 0867 0868 0869 0875 0877 0879 0880 0883 0884 0885 0887 0889 0892 0893 0894 0895 0896 0897 0898 0920 0930 0940 0942 0943 0944 0946 0947 0948 0949 0950 0952 0954 0955 0956 0957 0959 0964 0965 0966 0967 0968 0969 0972 0973 0974 0977 0978 0979 0980 0982 0983 0984 0985 0986 0987 0993 0994 0995 0996 0997'.split(' '));
  function areaLen(d) {
    if (/^0[36]/.test(d)) return 2;
    if (AREA4.has(d.slice(0, 4))) return 4;
    if (/^01/.test(d) && !/^011/.test(d)) return 4;
    return 3;
  }

  // 保存済みの電話番号の表示を整える（番号以外の文字を外す）
  function cleanPhone(v) {
    const d = normDigits(String(v || '').normalize('NFKC').replace(/^[^\d+]*/, ''));
    if (!validPhone(d)) { const m = String(v || '').normalize('NFKC').match(/0\d{1,4}[\s\-‐−―ー–—.()]*\d{1,4}[\s\-‐−―ー–—.()]*\d{3,4}/); return m && validPhone(normDigits(m[0])) ? displayNum(m[0], normDigits(m[0])) : ''; }
    return displayNum(String(v), d);
  }
  function validPhone(d) {
    if (!/^0\d{9,10}$/.test(d) || /^00/.test(d) || /^0(\d)\1{8,}$/.test(d)) return false;
    // 見本の番号（03-1234-5678、076-000-0000、012-345-6789 など）
    if (/12345678$|23456789$|0000000$|(\d)\1{6,}$/.test(d) || /^0123456789/.test(d)) return false;
    if (d.length === 11) return /^0[5789]0|^0800/.test(d);
    return true;
  }
  // 住所を整える（入力フォームの選択肢・郵便番号だけのもの・後ろの案内や電話番号を外す）
  const PREFS_ALL = /(北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)/g;
  function cleanAddress(a) {
    let t = norm(String(a || '').normalize('NFKC'));
    if (!t) return '';
    // フォームの入力欄・説明（都道府県の選択肢が並ぶ、「入力してください」など）
    if (/(?:(?:北海道|東京都|京都府|大阪府|\S{2,3}県)[\s,、・]*){3,}/.test(t.replace(/\d[\s\S]*$/, '')) && !/\d/.test(t.slice(0, 40)) || /選択|お選び|ご入力|都道府県を|〒\s*-\s*$/.test(t)) return '';
    // URL は住所ではない
    t = t.replace(/https?:\/\/\S+|www\.\S+/gi, ' ').replace(/\s+/g, ' ').trim();
    // 複数の拠点が並んでいるとき（本社：… 札幌支店：…）は本社（なければ最初）だけ
    {
      const LBL = /(?:^|\s)[^\s\d]{0,6}(本社|本店|本部|支社|支店|営業所|工場|事業所|出張所|オフィス|センター)(所在地)?\s*[:：]/g;
      const hits = [...t.matchAll(LBL)];
      if (hits.length >= 2) {
        const segs = hits.map((h, i) => ({ lbl: h[0], body: t.slice(h.index + h[0].length, i + 1 < hits.length ? hits[i + 1].index : undefined).trim() }));
        const pick = segs.find((x) => /^\s*(本社|本店|本部)/.test(x.lbl)) || segs[0];
        t = pick.body.replace(/\s+\S{1,8}$/, (m) => (/(支店|支社|営業所|工場|事業所|出張所|オフィス)$/.test(m) ? '' : m)).trim();
      }
    }
    // 全体が【…】で囲まれているときは外す
    { const w = t.match(/^【([^】]{6,})】$/); if (w) t = w[1].trim(); }
    // 先頭の見出し（【住所】 [所在地] 住所： など）は外す（以前は【以降を全部消していた）
    t = t.replace(/^\s*(?:【[^】]{0,8}】|\[[^\]]{0,8}\]|［[^］]{0,8}］|(?:住所|所在地|本社|本院)\s*[:：])\s*/, '');
    // 後ろに付いた電話・案内などを外す。英字の TEL は単語のときだけ（「Hotel」を切らない）
    t = t.replace(/\s*(?:[|｜]|(?<![A-Za-z])(?:TEL|Tel|tel|FAX|Fax|fax)(?![A-Za-z])|ＴＥＬ|電話|ファックス|フリーダイヤル|【|\[|［|\(google\s*map|google\s*maps?|googleマップ|Googleマップ|地図を見る|▶|►|■|※|アクセスの詳細|アクセスはこちら|アプリで開く|最寄り?駅|駐車場|経路案内|交通(?:手段|アクセス)?\s*[:：]|診療時間|営業時間|受付時間).*$/, '').trim();
    // 電話番号がくっついているとき（最後の区切りが4桁のものだけ。部屋番号「28-24-203」は残す）
    t = t.replace(/(?:\+81[-\s]?|\(?0)\d{1,4}\)?[-‐−]\d{1,4}[-‐−]\d{4}(?!\d).*$/, '').trim();
    t = t.replace(/\s*(アクセスマップ|アクセス地図|周辺地図|地図|マップ|アクセス|MAP|map|Google\s*Map)$/i, '').replace(/[\s(（\-・,、/／:：]+$/, '').trim();
    if (/^〒?\s*[\dl]{3}\s*-?\s*\d{0,4}$/.test(t) || t.length < 4) return '';
    if (/入力して|入力すると|自動で入力|ください|されます/.test(t)) return '';
    // 住所らしさ：都道府県・市区町村郡・番地のどれかがあること（「アクセスマップ」だけ、などは住所ではない）
    if (!new RegExp(PREF_RE).test(t) && !/[市区町村郡]/.test(t) && !/\d+(丁目|番地?|号|-\d)/.test(t)) return '';
    return t.slice(0, 120);
  }

  function displayNum(raw, d) {
    // 「お電話でのご予約 Tel 075-662-5660 電話予約」のように文字が付いていても、番号の部分だけにする
    const hit = String(raw).normalize('NFKC').match(/(?:\+81[\s\-]*(?:\(0\))?[\s\-]*|\(?0)\d{0,4}\)?[\s\-‐−―ー–—.()]*\d{1,4}[\s\-‐−―ー–—.()]*\d{3,4}/);
    if (hit && normDigits(hit[0]) === d) raw = hit[0];
    else if (d) raw = d;
    let s = raw.trim().replace(/^\+81[\s\-]*(\(0\))?[\s\-]*/, '0');
    if (!/[\s\-‐−―ー–—.()]/.test(s)) {
      // 区切りなしの番号は代表的な形に整える
      if (/^0120|^0800|^0570/.test(d)) return d.length === 10 ? `${d.slice(0, 4)}-${d.slice(4, 7)}-${d.slice(7)}` : `${d.slice(0, 4)}-${d.slice(4, 7)}-${d.slice(7)}`;
      if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
      if (/^0[36]/.test(d)) return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6)}`;
      if (d.length === 10) { const a = areaLen(d); return `${d.slice(0, a)}-${d.slice(a, 6)}-${d.slice(6)}`; }
      return d;
    }
    return s.replace(/[‐−―ー–—.]/g, '-').replace(/\s*[()]\s*/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  }

  // 番号の用途（「予約専用」「コンタクト専用」など）と受付時間を、番号の前後の文字から読む
  const USE_RE = /(予約|ご予約|コンタクト\s*レンズ?|コンタクト|健診|検診|人間ドック|ドック|採用|求人|医療機関|薬局|内科|皮膚科|歯科|美容|手術|紹介|往診|訪問)[^\n。]{0,6}専用|専用[^\n。]{0,3}(ダイヤル|電話|回線)/;
  function phoneUses(e, ctx) {
    const t = String(ctx || '').normalize('NFKC');
    const m = t.match(USE_RE);
    if (m) e.uses.add((m[1] || '').replace(/\s+/g, '') ? `${m[1].replace(/\s+/g, '').replace(/^ご/, '')}専用` : '専用');
    if (!m && /予約/.test(t) && !/問い?合わ?せ|代表/.test(t)) e.uses.add('予約');
    if (/代表/.test(t)) e.uses.add('代表');
    if (!e.hours) { const h = t.match(/受付(?:時間)?\s*[:：]?\s*([0-9]{1,2}[:：][0-9]{2}\s*[〜～~\-－ー]\s*[0-9]{1,2}[:：][0-9]{2})/); if (h) e.hours = h[1].replace(/\s+/g, ''); }
  }
  const NOT_MAIN_USE = /^(コンタクト|コンタクトレンズ|健診|検診|人間ドック|ドック|採用|求人|医療機関|薬局|美容|往診|訪問)専用$/;

  function findPhones(pages) {
    const map = new Map();
    const entry = (d, disp) => {
      if (!map.has(d)) map.set(d, { d, disp, tel: 0, fax: 0, both: 0, none: 0, link: 0, rep: 0, locs: new Set(), uses: new Set(), hours: '' });
      const e = map.get(d);
      if (disp && /-/.test(disp) && !/-/.test(e.disp || '')) e.disp = disp;
      return e;
    };
    for (const p of pages) {
      for (const l of p.links) {
        if (!l.raw || !/^tel:/i.test(l.raw)) continue;
        const raw = decodeURIComponent(l.raw.slice(4));
        const d = normDigits(raw);
        if (!validPhone(d)) continue;
        const e = entry(d, displayNum(/[\-()]/.test(l.text) ? l.text : raw, d));
        if (/FAX|ファックス|ファクス/i.test(l.text) && !/TEL|電話/i.test(l.text)) e.fax++; else e.link++;
        phoneUses(e, l.text || '');
        if (!e.ctx) e.ctx = 'tel:リンク「' + (l.text || raw).slice(0, 20) + '」';
      }
      const text = p.text;
      let m, prevEnd = 0;
      NUM_RE.lastIndex = 0;
      while ((m = NUM_RE.exec(text))) {
        const raw = m[0];
        const d = normDigits(raw);
        const idx = m.index, end = idx + raw.length;
        let win = text.slice(Math.max(prevEnd, idx - 28), idx);
        win = win.split('\n').slice(-2).join('\n'); // 1つ前の行までを見る（表の見出しセル対策）
        const after = text.slice(end, end + 14);
        prevEnd = end;
        if (!validPhone(d)) continue;
        const separated = /[\s\-‐−―ー–—.()]/.test(raw.trim());
        let type;
        if (BOTH_RE.test(win.slice(-18)) || /^\s*\(?\s*(TEL\s*[・\/]\s*FAX|FAX\s*[・\/]\s*TEL|電話\s*[・\/]\s*FAX|共通|兼用)/i.test(after)) type = 'both';
        else if (/^\s*\(\s*(FAX|ファックス|ファクス)/i.test(after)) type = 'fax';
        else if (/^\s*\(\s*(TEL|電話|代表|直通|携帯)/i.test(after)) type = 'tel';
        else {
          const t = lastIndex(TEL_RE, win), f = lastIndex(FAX_RE, win);
          type = t < 0 && f < 0 ? 'none' : f > t ? 'fax' : 'tel';
        }
        if (type === 'none' && (!separated || NOT_PHONE_RE.test(win))) continue;
        const e = entry(d, displayNum(raw, d));
        e[type]++;
        if (!e.ctx) e.ctx = (win.slice(-14) + '［' + raw.trim() + '］' + after.slice(0, 8)).replace(/\s+/g, ' ').trim();
        if (/代表/.test(win) || /^\s*\(\s*代表/.test(after)) e.rep++;
        phoneUses(e, win.split('\n').pop() + ' ' + text.slice(end, end + 40).split('\n')[0]);
        let lm, loc = '';
        LOC_RE.lastIndex = 0;
        const lw = text.slice(Math.max(0, idx - 40), idx).split('\n').slice(-2).join(' ');
        while ((lm = LOC_RE.exec(lw))) loc = lm[1];
        if (loc && type !== 'fax') e.locs.add(loc);
      }
    }

    const phones = [], fax = [];
    for (const e of map.values()) {
      const telish = e.tel + e.link;
      if (e.fax > 0 && telish === 0 && e.both === 0) { fax.push(e); continue; }
      e.shared = e.both > 0 || (e.fax > 0 && telish > 0);
      e.labeled = telish + e.both > 0;
      e.score = e.link * 4 + e.tel * 3 + e.both * 3 + e.none + e.rep * 5;
      // 専用の番号（コンタクト専用・健診専用など）は代表番号として選ばない。予約専用は代表があればその次
      if ([...e.uses].some((u) => NOT_MAIN_USE.test(u))) e.score -= 50;
      else if (e.uses.has('予約専用') || e.uses.has('予約')) e.score -= 3;
      phones.push(e);
    }
    phones.sort((a, b) => b.score - a.score);
    const tags = (e) => {
      const t = [];
      if (e.rep || e.uses.has('代表')) t.push('代表');
      [...e.uses].filter((u) => u !== '代表').forEach((u) => t.push(u));
      if (e.hours) t.push('受付' + e.hours);
      if (/^0120|^0800/.test(e.d)) t.push('フリーダイヤル');
      else if (/^0[789]0/.test(e.d)) t.push('携帯');
      else if (/^0570/.test(e.d)) t.push('ナビダイヤル');
      if (e.locs.size) t.push([...e.locs].slice(0, 2).join('・'));
      if (e.shared) t.push('TEL/FAX兼用');
      if (!e.labeled) t.push('表記なし');
      return t.length ? `${e.disp}（${t.join('・')}）` : e.disp;
    };
    return {
      phones: phones.slice(0, 10).map((e) => e.disp),
      phoneDetails: phones.slice(0, 10).map(tags),
      phoneSure: phones.length ? (phones[0].labeled ? '高' : '中') : '',
      evidence: phones.slice(0, 10).map((e) => `${e.disp} ← ${e.ctx || ''}`).concat(fax.slice(0, 5).map((e) => `FAX ${e.disp} ← ${e.ctx || ''}`)),
      fax: fax.slice(0, 5).map((e) => e.disp),
    };
  }

  // メールを整える（見本のアドレス・打ち間違いのドメイン・後ろに文字がくっついたものを外す）
  function cleanEmails(list) {
    const out = new Set();
    for (let e of list || []) {
      e = String(e || '').normalize('NFKC').trim().toLowerCase().replace(/^mailto:/, '');
      if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(e)) continue;
      if (/^(example|sample|test|dummy|address|your|yourname|youremail|mail@mail|xxx|aaa|abc|hoge|returns|noreply|no-reply|do-not-reply|donotreply|mailer-daemon)[@.]/.test(e) || /@(example|sample|test|domain|mail)\.(com|jp|co\.jp)$/.test(e)) continue;
      const dom = e.split('@')[1];
      // 打ち間違い（.comu .ocm）や、後ろに文字がくっついたもの（.comindependently）だけを外す。末尾の一覧では絞らない（.dental .care なども実在するため）
      const tld = dom.split('.').pop();
      // 後ろに文字がくっついたもの（.comindependently）は抽出の誤りなので外す。打ち間違い（.con・gamil.com）は残して「誤記の可能性」にする
      if (/^jpp$/.test(tld) || (/\.com[a-z]{3,}$|\.jp[a-z]{2,}$/.test(dom) && !/\.(company|community|computer|jprs)$/.test(dom)) || tld.length > 13 || /\d/.test(tld)) continue;
      out.add(e);
    }
    return [...out];
  }

  // 見つけたメールの、載っていたページと前後の文字（用途の判定と詳細ログに使う）
  let lastEmailCtx = {};
  function findEmails(pages) {
    const out = new Set();
    const ctx = {};
    const note = (m, p, t) => { m = m.toLowerCase(); if (!ctx[m]) ctx[m] = { page: p.url || '', text: String(t || '').replace(/\s+/g, ' ').slice(0, 80) }; };
    for (const p of pages) {
      for (const l of p.links) {
        if (l.raw && /^mailto:/i.test(l.raw)) {
          const m = decodeURIComponent(l.raw.slice(7).split('?')[0]).trim();
          if (m && !EMAIL_NOISE.test(m)) { out.add(m.toLowerCase()); const i = p.text.indexOf(m); note(m, p, i >= 0 ? p.text.slice(Math.max(0, i - 50), i) : l.text); }
        }
      }
      const t = p.text.replace(/\s*[\[(（【<＜]\s*(at|アット|あっと)\s*[\])）】>＞]\s*/gi, '@').replace(/\s*[\[(（【<＜]\s*(dot|ドット)\s*[\])）】>＞]\s*/gi, '.')
        // info★example.co.jp / info☆example.co.jp / info◎example.co.jp など、@ を記号に置き換えた書き方
        .replace(/([A-Za-z0-9._%+-]{2,})\s*[★☆◎●◆■＊*]\s*([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g, (m, a, b) => /\.(jp|com|net|org|co|biz|info|jp)$|\.[a-z]{2,}$/i.test(b) ? `${a}@${b}` : m)
        .replace(/([A-Za-z0-9._%+-]{2,})\s+@\s+([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g, '$1@$2');
      const re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
      let mm;
      while ((mm = re.exec(t))) { const m = mm[0]; if (!EMAIL_NOISE.test(m)) { out.add(m.toLowerCase()); note(m, p, t.slice(Math.max(0, mm.index - 50), mm.index)); } }
    }
    const list = cleanEmails([...out]).slice(0, 5);
    lastEmailCtx = Object.fromEntries(list.map((m) => [m, ctx[m] || null]).filter((x) => x[1]));
    return list;
  }

  // ---- 日付: ページ内の日付をすべて拾う（設立・創業などの日付は除く）
  // 「更新日」「最終更新」などの見出しが付いた日付（はっきりした更新日）
  function labeledUpdateDates(text) {
    const out = [];
    const re = /(最終更新|更新日時?|更新|掲載日|投稿日|公開日)\s*[:：]?\s*(20\d{2})\s*[.\/年\-]\s*(\d{1,2})\s*[.\/月\-]\s*(\d{1,2})/g;
    let m;
    while ((m = re.exec(text))) { const t = Date.UTC(+m[2], +m[3] - 1, +m[4]); if (t <= Date.now() + 12 * 3600000) out.push(t); }
    return out;
  }
  function findDates(text) {
    const now = Date.now() + 12 * 3600000; // 先の日付（予定・告知）は更新日ではない
    const out = new Set();
    const seen = [];
    const consider = (y, mo, d, idx) => {
      if (y < 1995 || mo < 1 || mo > 12 || d < 1 || d > 31) return;
      const t = Date.UTC(y, mo - 1, d);
      seen.push({ t, idx });
      if (t > now) return;
      if (/(設立|創業|創立|創刊|生まれ|生年月日|誕生)/.test(text.slice(Math.max(0, idx - 12), idx))) return;
      out.add(t);
    };
    let m;
    const re1 = /(20\d{2}|19\d{2})\s*[.\/年\-]\s*(\d{1,2})\s*[.\/月\-]\s*(\d{1,2})/g;
    while ((m = re1.exec(text))) consider(+m[1], +m[2], +m[3], m.index);
    const re2 = /(令和|平成)\s*(元|\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
    while ((m = re2.exec(text))) consider(ERA[m[1]] + (m[2] === '元' ? 1 : +m[2]), +m[3], +m[4], m.index);
    // 診療カレンダー・予定表：1日おきの連続した日付が短い間隔で並ぶものは更新日ではない
    seen.sort((a, b) => a.idx - b.idx);
    for (let i = 0; i + 5 < seen.length; i++) {
      const run = seen.slice(i, i + 6);
      const span = run[5].idx - run[0].idx;
      const days = run.map((x) => x.t).sort((a, b) => a - b);
      const step = (days[5] - days[0]) / 86400000;
      if (span < 260 && step <= 14) run.forEach((x) => out.delete(x.t));
    }
    return [...out];
  }

  function feedDates(xml) {
    const out = [];
    for (const m of xml.matchAll(/<(pubDate|updated|published|dc:date)>([^<]+)</g)) {
      const t = Date.parse(m[2].trim());
      if (!isNaN(t) && t <= Date.now() + 2 * 86400000) out.push(t);
    }
    return out;
  }

  // ---- 会社名・クリニック名・店名を決める
  // ページタイトルは「地域名＋診療内容」などが入りやすく精度が低いので、最後の手段にする
  const SUFFIX = '(?:歯科医院|歯科クリニック|デンタルクリニック|デンタルオフィス|デンタルケア|矯正歯科|小児歯科|口腔外科|歯科|医院|クリニック|病院|診療所|整骨院|接骨院|鍼灸院|治療院|整体院|整体|サロン|美容室|美容院|ヘアサロン|エステ|ネイル|動物病院|薬局|事務所|株式会社|有限会社|合同会社|工務店|製作所|商店|商会|ホーム|スクール|教室|塾|ジム|スタジオ|皮膚科|眼科|内科|小児科|耳鼻科|耳鼻咽喉科|産婦人科|婦人科|整形外科|形成外科|心療内科|泌尿器科|調剤薬局|本店|支店|食堂|酒場|カフェ|ベーカリー|ストア|ショップ|工房|ダイニング|キッチン|メディカルセンター|医療センター|健診センター|クリニックモール|センター|店|院|clinic|dental|hospital|salon|office|studio|cafe|shop|store)';
  const SUFFIX_END = new RegExp(SUFFIX + '$', 'i');
  const SUFFIX_ANY = new RegExp(SUFFIX, 'i');
  const PREF_RE = '(?:北海道|東京都|京都府|大阪府|[^\\s・の]{2,3}県)';
  const GENERIC = /^(just another wordpress site|my wordpress blog|my site|untitled|無題|新しいページ|ホーム|トップ|トップページ|home|top|index|公式|ようこそ|お知らせ|新着情報|会社概要|会社案内|お問い合わせ|アクセス|医院案内|診療案内|当院について|ブログ|blog|news|contact|about|menu|メニュー|サイトマップ|プライバシーポリシー)$/i;
  // 診療科目・メニュー名だけのもの（「一般歯科」「小児歯科」「矯正歯科」「インプラント」「カット」など）は名前ではない
  const DEPT_MOD = '(?:一般|小児|矯正|審美|予防|訪問|美容|総合|保険|自費|自由|成人|歯周病|口腔|障がい者|障害者|マタニティ|スポーツ|高齢者|形成|整形|心療|皮膚|内|外|眼|耳鼻咽喉|耳鼻|産婦人|婦人|泌尿器|精神|放射線|麻酔|消化器|循環器|呼吸器|糖尿病|アレルギー|リハビリテーション|リハビリ|歯科|医科|女性|漢方|在宅|往診|夜間|休日|救急|専門|保存|補綴|義歯|入れ歯|虫歯|むし歯|根管|親知らず|顎関節|小児矯正|マウスピース|ワイヤー|部分|床|インビザライン|腎臓|肝臓|心臓|胃腸|血管|乳腺|甲状腺|脳神経|神経|頭痛|睡眠|ペイン|緩和|老年|総合診療|透析|内視鏡|肛門|大腸|胃|肝|腎|脳|心|肺|整形|性病|性感染症|禁煙|生活習慣病|内分泌|代謝|血液|膠原病|リウマチ|感染症|呼吸|腫瘍|がん|乳がん|ドック)';
  const DEPT_FINAL = '歯科医院|口腔外科|人間ドック|インプラント|ホワイトニング|クリーニング|メンテナンス|ヘッドスパ|クリニック|診療所|整骨院|接骨院|鍼灸院|治療院|美容室|美容院|サロン|エステ|ネイル|料金表|メニュー|歯科|内科|外科|医療|診療|治療|矯正|入れ歯|義歯|検診|健診|医院|病院|整体|カット|カラー|パーマ|料金|ドック|外来|科';
  const byLen = (alts) => alts.split('|').sort((x, y) => y.length - x.length).join('|');
  const DEPT_END = new RegExp('(?:' + byLen(DEPT_FINAL) + ')$', 'i');
  const DEPT_HEAD = new RegExp('^(?:' + byLen(DEPT_MOD.slice(3, -1)) + ')', 'i');
  // 診療科目・メニュー名だけか（前から修飾語を1つずつ外し、最後が科目・メニュー名で終われば該当）
  function isDept(n) {
    let t = String(n || '').normalize('NFKC').replace(/[\s・/、と]+/g, '');
    if (!t || t.length > 24) return false;
    const m = t.match(DEPT_END);
    if (!m) return false;
    t = t.slice(0, t.length - m[0].length);
    for (let i = 0; i < 12 && t; i++) { const h = t.match(DEPT_HEAD); if (!h) return false; t = t.slice(h[0].length); }
    return !t;
  }
  // ================================================================ 名前として成り立つか
  // 一般名だけのもの（「眼科」「急性期病院」「メガネ専門店」「当院」など）
  const GENERIC_HEAD = /^(一般|急性期|慢性期|臨床研修|看護部|総合|専門|地域|大学|附属|付属|当|本|この|その|対象|おすすめ(の)?|人気(の)?|近く(の)?|いい|良い|よい|認定|提携|協力|関連|主な|各|全国(の)?|街の|町の|まちの|かかりつけ|メガネ|眼鏡|めがね|メガネ専門|眼鏡専門|専門の|医科|有床|無床|救急|夜間|休日|公立|私立|市立|県立|町立|村立|国立|都立|府立|道立|医療|健診|検診|在宅|訪問|動物|どうぶつ|ペット|美容|歯の|目の|眼の|はお|がお|般的な|高度な|アラフィフ|般|地域中核|中核|基幹|地域医療|地域密着|法律|会計|税理士|社労士|司法書士|行政書士|特許|設計|建築|不動産|保険|代理|取扱代理|取扱|販売|修理|整備)$/;
  // 見出し・ボタン・案内の文字
  const UI_WORD = /^(所在地|所在地・お問い?合わ?せ先|住所|お問い?合わ?せ(先|窓口)?|アクセス|交通アクセス|ご来院|ご来店|ご来院の方へ|ご案内|病院のご案内|医院のご案内|クリニックのご案内|施設のご案内|当院|当医院|当クリニック|当事務所|当社|弊社|当店|検索|拡大|拡大する|縮小|目標|理念|編集部|非公開|概要|会社概要|医院概要|ホーム|トップ|メニュー|採用|求人|採用情報|大学院|理学療法士|看護師|医師|スタッフ|院長|ドクター|診療時間|休診日|地図|map|マップ|サイトマップ|お知らせ|新着情報|ニュース|ブログ|blog|logo|ロゴ|閉じる|menu|search|home|top|access|contact|about|news)$/i;
  // 名前には出てこない言い回し（文章・案内・告知）
  const SENTENCE_RE = /(について|ください|下さい|しましょう|します|しました|でした|ません|でしょう|ですか|です$|ます$|。|！|!|？|\?|詳しくは|こちら|クリックして|をご覧|開催|募集|掲示板|ランキング|比較|まとめ|口コミ|名鑑|ホームページ作成|本気度|対策$|速報|日記|の当院|当院へ|当院で|当院は|毎日診療|数少ない|対策体制|体制$|都合により|の流れ|の説明|相談$|説明$|対応$|のため$|ため$|OK$|一覧$|市場規模|シェア$|イラストで|噂|真相|LP$|\d+選|[<>]|の$|徒歩\s*\d|駅\s*徒歩|ならでは|地域密着の|安心の|信頼の|唯一の|[へでをが]$|\d{1,2}月\d{1,2}日|\d{4}年\d{1,2}月)/;
  // 名前の頭に来ない文字（切れ端）
  const FRAGMENT_HEAD = /^([ンッァィゥェォャュョー]|般|内障|年(?!代)|立(?!川|石|花|山|野|岩|田|町|会|教|正))/;

  // 前後のゴミ（コピーライト・記号・ロゴ・MAP・公式サイトなど）を外す
  function stripNoise(raw) {
    let n = norm(String(raw || '').normalize('NFKC')).replace(/[“”"「」『』【】〔〕]/g, ' ').replace(/\s+/g, ' ').trim();
    n = n.replace(/^(?:©|\(c\)|copyright)\s*(?:\d{4}(?:\s*[-–~〜]\s*\d{4})?)?\s*[,.]?\s*/i, '');
    n = n.replace(/\s*(?:all\s*rights\s*reserved\.?|無断転載.*)$/i, '');
    n = n.replace(/^[\s■□●○◆◇☆★▶▷►▸・|｜\-–—:：\/／>＞※◎〇♪✓✔]+/, '').replace(/[\s■□●○◆◇☆★▶▷►▸|｜\-–—:：\/／>＞※◎〇♪]+$/, '');
    n = n.replace(/(?:'s)?\s*(?:ロゴ(?:マーク|画像)?|logo(?:\s*(?:image|mark|type))?)$/i, '').trim();
    n = n.replace(/^公式(?:サイト|ホームページ|HP)?\s*[|｜:：\-]?\s*/, '');
    // 末尾の「MAP」「ブログ」「公式サイト」「サイト」など
    for (let i = 0; i < 2; i++) n = n.replace(/\s*(?:の)?(?:MAP|マップ|地図|ブログ|blog|公式(?:サイト|ホームページ|HP|ウェブサイト)?|オフィシャルサイト|ウェブサイト|webサイト|サイト|ホームページ|トップページ|ホーム|HP)$/i, '').trim();
    // 「xxx.com 名前」のようにドメインが入っているもの
    n = n.replace(/(^|\s)\S+\.(com|net|jp|org|info|biz|co\.jp|or\.jp|ne\.jp|clinic|tokyo|nagoya|osaka)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
    return n;
  }
  // 区切り（| ： / など）で分かれた名前から、一番名前らしい部分を選ぶ
  function bestSegment(n) {
    const segs = n.split(/\s*(?:[|｜:：\/／〜~]|\s[-–—]\s|[–—])\s*/).map((x) => x.trim()).filter(Boolean);
    if (segs.length <= 1) return n;
    const rated = segs.map((x, i) => ({ x, sc: (nameIssue(x) ? -10 : 0) + (SUFFIX_END.test(x) ? 6 : SUFFIX_ANY.test(x) ? 2 : 0) - (x.length > 20 ? 2 : 0) - i * 0.1 }));
    rated.sort((a, b) => b.sc - a.sc);
    return rated[0].x;
  }
  // 名前として成り立たない理由（成り立つなら ''）
  function nameIssue(raw) {
    const n = String(raw || '').normalize('NFKC').trim();
    if (n.length < 2) return '短すぎる';
    if (n.length > 40) return '長すぎる（文章の可能性）';
    if (/(\d{1,4}-\d{1,4}(-\d{1,4})?|丁目|番地)/.test(n) && new RegExp(PREF_RE + '|[市区町村郡]').test(n)) return '住所';
    if (new RegExp('^(?:' + '(?:特定)?(?:社会)?医療法人(?:社団|財団)?|社団医療法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人' + ')\\s*\\S{1,14}?(会|団|グループ|\\))$').test(n)) return '法人名だけ（医院・店の名前ではない）';
    if (/^[\d\s\-_.]+$/.test(n)) return '数字だけ';
    // 法人格だけ（「医療法人社団」「株式会社」）
    if (new RegExp('^(?:' + CORP_PREFIX + '|株式会社|有限会社|合同会社|社団|財団)$').test(n.replace(/\s+/g, ''))) return '法人格だけ（名前がない）';
    // 「大宮院」「新宿院」のような院の拠点名だけ（ブランド名がない）
    if (/^[一-龯々ヶ]{1,4}院$/.test(n) && !/(医院|病院|寺院|整骨院|接骨院|鍼灸院|治療院|歯科院|美容院|整体院|学院|大学院|議院)$/.test(n)) return '院の拠点名だけ（ブランド名がない）';
    // 「すべてのクリニック」「おすすめの美容クリニック」
    if (/^(すべて|全て|全|各|おすすめ|オススメ|人気|近く|地域|話題|評判|最寄り|当地|地元)の/.test(n)) return '一般名（固有の名前がない）';
    // 「産科・婦人科」のような診療科の並び
    if (/[・,、]/.test(n) && n.split(/[・,、\s]+/).filter(Boolean).every((x) => /^[一-龯]{1,4}科$/.test(x) || (isDept(x) && !/[ぁ-んァ-ヴ]{2,}[一-龯]*科/.test(x)))) return '診療科目の並び（固有の名前がない）';
    // 制作会社・サーバー・サイト作成サービスの名前
    if (/^(heteml|xserver|x-server|lolipop|ロリポップ|sakura|さくらインターネット|wix(\.com)?|jimdo|wordpress|studio|peraichi|ペライチ|goope|グーペ|ameba|アメブロ|fc2|crayon|xrea|coreserver|conoha|onamae|お名前\.com|muumuu|ムームードメイン|squarespace|weebly|strikingly|webnode|hp\s*builder|ホームページビルダー|wp|theme|テーマ)$/i.test(n.replace(/\s+/g, ' '))) return '制作・サーバーの名前';
    // 支店・営業所などの拠点名だけ（会社名がない）
    if (!/(株式|有限|合同|合資|合名)会社|\(株\)|\(有\)|㈱|㈲/.test(n) && /^\S{0,8}(支店|支社|営業所|出張所|事業所|事務所|オフィス|本社|本店|本部|工場|倉庫|センター店|ショールーム)(一覧)?$/.test(n.replace(/\s+/g, ''))) return '支店・拠点の名前だけ';
    // 「建設工事会社」「電気工事業者」のような業種の一般名
    if (!/(株式|有限|合同|合資|合名|相互)会社/.test(n) && /^[^\s]{0,10}(会社|業者|企業|事業者|メーカー)(一覧|様)?$/.test(n.replace(/\s+/g, '')) && !/[ァ-ヴA-Za-z]{3,}/.test(n.replace(/(会社|業者|企業|事業者|メーカー)$/, ''))) return '業種の一般名（固有の名前がない）';
    // ページ・案内の見出し
    if (/^(休業日|定休日|休診日|営業日|営業時間|営業カレンダー|カレンダー|お休み|年末年始|施工実績|施工事例|実績紹介|事業内容|事業案内|業務内容|サービス|採用情報|求人情報|会社概要|企業情報|会社案内|アクセス|お知らせ|新着情報|トップ|トップページ|ホーム|home|top|about|about us|company|contact|recruit|インターン(シップ)?.*一覧|.*企業一覧|.*会社一覧|取引先.*|主要取引先)$/i.test(n.replace(/\s+/g, ' '))) return '見出し・ページ名';
    if (UI_WORD.test(n.replace(/[\s・]/g, '')) || n.split(/[・\s]+/).every((x) => UI_WORD.test(x) || /^(お問い?合わ?せ先?|ご案内|案内)$/.test(x))) return '見出し・ボタンの文字';
    if (GENERIC.test(n)) return '一般的なページ名';
    if (FRAGMENT_HEAD.test(n)) return '切れ端（前が欠けている）';
    if (SENTENCE_RE.test(n)) return '文章・案内の言い回し';
    if (isDept(n)) return '診療科目・メニュー名';
    // 一般名：種類の語を外した残りが一般的な語だけ（「眼科」「急性期病院」「メガネ専門店」「動物病院」「当院」など）
    let core = n.replace(/\s+/g, '');
    for (let i = 0; i < 3; i++) core = core.replace(SUFFIX_END, '');
    if (!core || GENERIC_HEAD.test(core) || isDept(core + '科')) return '一般名（固有の名前がない）';
    if (core.includes('・') && core.split('・').every((x) => !x || isDept(x) || isDept(x + '科') || GENERIC_HEAD.test(x))) return '診療科目の並び（固有の名前がない）';
    if (/(学教室|研究室|医局|講座)$/.test(n)) return '大学の教室・医局';
    // （「中村」「木村」「町田」のような名字と区別するため、町・村は地名とみなさない）
    if (!SUFFIX_ANY.test(n) && /^\S{1,5}[町村]$/.test(n)) return '地名だけ';
    if (core.length <= 8 && (new RegExp('^' + PREF_RE + '$').test(core) || new RegExp('^(?:' + PREF_RE + ')?\\S{1,6}[市区郡]$').test(core))) return '地名だけ';
    // 「金沢市のメガネ店」「高度な眼科」のような説明
    // （「那須あしたの眼科」のような名前は残すため、「地名の」「〜な」「〜い」「〜など」の形に限る）
    const d = n.match(/^(.+)(の|な|い|にある|など)([^のない]{1,12})$/);
    if (d && SUFFIX_END.test(d[3])) {
      let r = d[3]; for (let i = 0; i < 2; i++) r = r.replace(SUFFIX_END, '');
      const generic = !r || GENERIC_HEAD.test(r) || isDept(r + '科') || isDept(r);
      const descr = d[2] === 'の' ? /[都道府県市区町村郡駅]$|地域$|近く$|エリア$|周辺$/.test(d[1])
        : d[2] === 'な' ? /[一-龯]{2}$/.test(d[1])
        : d[2] === 'い' ? /(少な|多|高|安|近|新し|美し|優し|良|広|大き|小さ|若|数少な)$/.test(d[1])
        : true;
      if (generic && descr) return '説明の言い回し（「〜の眼科」など）';
    }
    return '';
  }

  const ORG_RE = /(学会|協会|連合会|連盟|協議会|組合|機構|研究会|医師会|歯科医師会|ポータル|検索サイト|病院検索|歯医者検索|クリニック検索|病院なび|ドクターズ・?ファイル|doctors\s*file|find\s*a\s*doc|caloo|epark|qlife|haisha|ランキング|比較サイト|口コミサイト|まとめサイト|ガイド$|ガイド\s|ドクターズ$|ドクターズ・?ファイル|医局$|なび$|ナビ$|navi$|ポータル|医療の広場|\d+選|評判|ジョブ|job|career|キャリア|ニュース|news|プレス|press|求人|転職|求人サイト|求人情報|人材紹介|人材派遣|ナース専科|看護師の求人|医師の求人|医師転職|看護師転職|M&A|事業承継|医療メディア|医療情報サイト|ニュースサイト|新聞社|出版社|書店|オンライン書店|同窓会|走友会|愛好会|同好会|患者会|家族会|友の会|後援会|自治会|町内会|保護者会|PTA|ファンクラブ|ボランティア団体)/i;
  const ORG_HOSTS = /(^|\.)(findadoc\.jp|doctorsfile\.jp|caloo\.jp|byoinnavi\.jp|haisha-yoyaku\.jp|epark\.jp|qlife\.jp|shika-town\.com|teeth-guide\.jp|dental-guide\.jp|minnano-shika\.com|scuel\.me|medicalnote\.jp|dentalcrew\.jp|jda\.or\.jp|jsdh\.jp|medicaldoc\.jp|hospita\.jp|job-medley\.com|kango-roo\.com|nurse-senka\.com|doctor-vision\.com|senmon-i\.net|10man-doc\.co\.jp|fdoc\.jp|[a-z]+-doctors\.com|sogo-medical-guide\.jp|home-dr\.jp|ganka\.work|dtod\.ne\.jp|guppy\.jp|lxnavi\.jp|co-medical\.com|doctor-agent\.com|doctor-navi\.jp|nursepower\.co\.jp|nurse-hellowork\.jp|r-agent\.com|toranet\.jp|sokuyaku\.jp|smile-nurse\.jp|ishi-job\.jp|kango-oshigoto\.jp|doctorcast\.jp|medrt\.com|m3\.com|medpeer\.jp|mbp-japan\.com|ikiikinet\.com|oishasan-net\.com|icl-search\.com|rougan-portal\.jp|ganka-doc\.com|medical-web\.site|m-life\.jp|melmo-app\.com|medicalpass\.jp|eyepedia\.info|medicalonline\.jp|iryou-hiroba\.com|clinicnote-tohoku\.com|cataract-surgery-portal\.com|doctor-map\.info|navita\.co\.jp|med-pro\.jp|doctors-interview\.jp|doctor-search\.tv|topaz\.ne\.jp|jmadbk\.med\.or\.jp|newscast\.jp|atpress\.ne\.jp|prtimes\.jp|buffett-code\.com|coherentmarketinsights\.com|fortunebusinessinsights\.com|jobnavi-next\.jp|jobmore\.co\.jp|nikkeihr\.co\.jp|550909\.com|indeed\.com|mynavi\.jp|doda\.jp|townwork\.net|stanby\.com|baitoru|hatarako\.net|hatalike\.jp|e-doctor\.ne\.jp|iryoto\.jp|isiten\.com|kyusaku\.jp|yakumatch\.com|findcare\.jp|localplace\.jp|ekiten\.jp|itp\.ne\.jp|baseconnect\.in|my-best\.com|osusume-dr\.com)$/i;

  const CORP_PREFIX = '(?:特定)?(?:社会)?医療法人|社団医療法人|医療財団法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人|地方独立行政法人|独立行政法人|日本赤十字社|JA\\S{0,6}厚生連';
  // 名前の整え方: 地域の前置き・キャッチコピー・「公式サイト」などを外し、医療法人などの法人名を分ける
  function tidyName(raw) {
    let n = stripNoise(bestSegment(stripNoise(raw)));
    const welcome = /^(ようこそ|welcome to)/i.test(n);
    n = n.replace(/^(ようこそ|welcome to)[!！\s]*/i, '').replace(/(へ|に)?ようこそ[!！。]*$/, '').replace(/[!！。]+$/, '');
    if (welcome) n = n.replace(/\s*(へ|に)$/, '');
    n = n.replace(/\s*[-–—|｜:：]\s*(公式(サイト|ホームページ|HP|ウェブサイト)?|オフィシャルサイト|ホームページ|トップページ|TOP|HOME)$/i, '');
    n = n.replace(/\s*(公式(サイト|ホームページ|HP|ウェブサイト)|オフィシャルサイト|ホームページ|トップページ)$/i, '').trim();
    // 後ろに付いたページ名（「株式会社FREEDOM トップ」「岡田電気工事とは ABOUT」）
    n = n.replace(/(\S)(?:とは)?\s*(?:\s(?:トップ|TOP|HOME|ホーム|ABOUT(?:\s*US)?|COMPANY|会社概要|会社案内|企業情報))+$/i, '$1').replace(/(\S{2,})とは$/, '$1').trim();
    // 「株式会社中村電気 札幌支店」→ 会社名だけ（拠点名は外す）
    { const b = n.match(/^(.+?)\s+\S{1,8}(支店|支社|営業所|出張所|事業所|オフィス|工場)$/); if (b && /(株式|有限|合同|合資|合名)会社|\(株\)|㈱|(工業|工務店|建設|電気|電設|商会|商事|製作所)$/.test(b[1])) n = b[1].trim(); }
    // 「〇〇市の歯医者なら △△歯科」→ △△歯科
    let m = n.match(/^(.+?)(?:なら|といえば|ならば)\s*(.+)$/);
    // 「銀座の美容クリニックなら十仁美容整形」：前が業種の言い方なら、後ろが名前（後ろに医院・店の語がなくても）
    if (m && (SUFFIX_ANY.test(m[2]) || /(クリニック|医院|病院|歯医者|歯科|眼科|美容外科|美容整形|整形外科|皮膚科|店|会社|業者|サロン|専門店|工務店|事務所)$/.test(m[1])) && !nameIssue(m[2].trim())) n = m[2].trim();
    // 「栃木県・宇都宮市の 坪山矯正歯科医院」「〇〇駅前の △△歯科」→ 名前だけ
    m = n.match(/^(.{1,24}?)(?:の|にある|で)\s*([^の]{2,40})$/);
    if (m && new RegExp(PREF_RE + '|[市区町村郡駅]').test(m[1]) && SUFFIX_ANY.test(m[2]) && !m[1].split(/\s+/).some((t) => SUFFIX_END.test(t) && !isDept(t) && !nameIssue(t))) n = m[2].trim();
    // 「栃木県下野市祇園 しもつけ矯正歯科」→ 空白の後ろ
    m = n.match(new RegExp('^((?:' + PREF_RE + ')\\S*|\\S{1,8}[市区町村]\\S*)\\s+(.+)$'));
    if (m && SUFFIX_ANY.test(m[2]) && !SUFFIX_ANY.test(m[1]) && !nameIssue(m[2].trim())) n = m[2].trim();
    // 「栃木県宇都宮市坪山歯科」のようにつながっている場合
    // （「茨城県立中央病院」「市立砺波総合病院」の「県立」「市立」は名前の一部なので外さない）
    m = n.match(new RegExp('^' + PREF_RE + '(?:[^\\s・]{1,5}?[市区町村])(.{3,})$'));
    if (m && SUFFIX_END.test(m[1]) && !/^[市区町村立営民]/.test(m[1])) n = m[1].trim();
    // 頭に付いた一般語（「眼科 ふくだ眼科クリニック」「診療所 ○○」「総合病院 ○○」）を外す
    m = n.match(/^(\S{1,8})\s+(.+)$/);
    if (m && (isDept(m[1]) || /^(診療所|病院|医院|クリニック|総合病院|歯科医院|眼科医院|公式|オフィシャル)$/.test(m[1])) && SUFFIX_ANY.test(m[2])) n = m[2].trim();
    // 「清澄白河 よこい眼科」のように漢字の地域名が頭に付いたもの → 後ろの名前
    m = n.match(/^([一-龯々ヶ]{2,6})\s+(\S+)$/);
    if (m && SUFFIX_END.test(m[2]) && !SUFFIX_ANY.test(m[1]) && !nameIssue(m[2]) && !/(法人|[会社団]|厚生連|赤十字)$/.test(m[1])) n = m[2];
    // 「眼科・白内障手術 けい眼科クリニック Kei Eye Clinic」「白内障手術の説明 中村眼科」→ 名前の形の語が1つだけならそれ
    {
      const tk = n.split(' ');
      if (tk.length >= 2) {
        const ja = tk.filter((t) => /[ぁ-んァ-ン一-龯]/.test(t) && SUFFIX_END.test(t) && !nameIssue(t) && !isDept(t));
        const others = tk.filter((t) => t !== ja[0]);
        const ascii = (t) => /^[A-Za-z][A-Za-z.&'’-]*$/.test(t);
        const descr = (t) => isDept(t) || /(手術|治療|診療|説明|対応|日帰り|専門|検査|相談|ブログ|LP|案内|・)/.test(t) || /[都道府県市区町村郡駅]$/.test(t);
        if (ja.length === 1 && others.every((t) => ascii(t) || (descr(t) && (!SUFFIX_END.test(t) || isDept(t)))) && !new RegExp('^(?:' + CORP_PREFIX + ')').test(n)) n = ja[0];
      }
    }
    // 「武蔵野市 中町 眼科 武蔵野眼科」のように地名・一般語が並ぶもの → 最後の名前
    const toks = n.split(' ');
    if (toks.length >= 3) {
      const lastIdx = toks.length - 1;
      if (SUFFIX_END.test(toks[lastIdx]) && !nameIssue(toks[lastIdx]) && toks.slice(0, lastIdx).every((t) => /[都道府県市区町村郡]$|^\S{1,3}町$|駅$/.test(t) || isDept(t) || nameIssue(t))) n = toks[lastIdx];
    }
    // 医療法人などの法人名を分ける（後ろが医院名のときだけ）
    let corp = '';
    const CORP = '(?:特定)?(?:社会)?医療法人(?:社団|財団)?|社団医療法人|財団医療法人|医療財団法人|医療社団法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人(?:恩賜財団)?|地方独立行政法人|独立行政法人|日本赤十字社|国家公務員共済組合連合会|JA\\S{0,6}厚生連|\\S{1,6}厚生連|学校法人';
    // 「医療法人社団 新緑会 森井眼科医院」「医療法人 真愛 新川崎眼科」「日本赤十字社 福島赤十字病院」
    m = n.match(new RegExp('^((?:' + CORP + ')\\S*)\\s+(.+)$'));
    if (m && SUFFIX_ANY.test(m[2])) {
      corp = m[1]; n = m[2];
      const t2 = n.split(' ');
      // 2つ目の語が法人の名前（「新緑会」「真愛」）で、医院名が後ろにある
      if (t2.length >= 2 && !SUFFIX_END.test(t2[0]) && t2[0].length <= 10 && SUFFIX_ANY.test(t2.slice(1).join(' '))) { corp = `${corp} ${t2[0]}`; n = t2.slice(1).join(' '); }
    } else {
      // 「医療法人社団青葉会あおば歯科」のようにつながっている
      m = n.match(new RegExp('^((?:' + CORP + ')\\S*?会)(\\S*?(?:歯科|医院|クリニック|病院|診療所|整骨院|接骨院|眼科|皮膚科|内科|センター)\\S*)$'));
      if (m) { corp = m[1]; n = m[2]; }
      else {
        // 「医療法人社団いずみ眼科」「医療法人藤田眼科」→ 名前「いずみ眼科」・法人名はそのまま
        m = n.match(new RegExp('^(' + CORP + ')(\\S{2,30})$'));
        if (m && SUFFIX_END.test(m[2]) && !nameIssue(m[2])) { corp = n; n = m[2]; }
      }
    }
    // 「白石市ホーム」「牛久走友会のページ」→ 末尾の「ホーム」「のページ」を外す
    const tail = n.replace(/\s*(の)?(ホームページ|ウェブサイト|webサイト|web\s*site|ページ|ホーム|ＨＰ|HP)$/i, '');
    if (tail.length >= 2 && tail !== n) n = tail;
    // 後ろに付いたキャッチコピー（「坪山矯正歯科医院 宇都宮市の矯正専門」など）
    m = n.match(new RegExp('^(\\S+?' + SUFFIX + ')\\s+(.{4,})$', 'i'));
    if (m && m[1].length >= 3 && (!SUFFIX_ANY.test(m[2]) || nameIssue(m[2]) || /[との]/.test(m[2]))) n = m[1];
    return { name: n.slice(0, 60), corp };
  }

  function scoreName(n, base) {
    if (!n || n.length < 2) return -99;
    let sc = base;
    if (GENERIC.test(n)) sc -= 10;
    if (isDept(n)) sc -= 15;
    if (SUFFIX_END.test(n)) sc += 5; else if (SUFFIX_ANY.test(n)) sc += 2;
    if ((n.match(/・/g) || []).length >= 2 && !SUFFIX_END.test(n)) sc -= 5;              // 「矯正・マウスピース矯正・インプラント」のような診療内容の羅列
    if (/(インプラント|マウスピース|ホワイトニング|審美|求人|採用|予約|診療時間|料金|費用|症例)/.test(n) && !SUFFIX_END.test(n)) sc -= 4;
    if (/(です|ます|。|！|\?|？|なら|おすすめ|人気|評判)/.test(n)) sc -= 4;
    // 「草加市谷塚駅徒歩1分の歯医者」のような場所・案内の言い回し
    if (/(徒歩\s*\d+\s*分|駅\s*\d+\s*分|駅から|駅近|最寄|近くの|エリア|の歯医者|歯医者さん$|^歯医者$|の歯科$|の皮膚科$|の美容室$|の整骨院$)/.test(n)) sc -= 6;
    if (/(徒歩|駅)/.test(n) && !SUFFIX_END.test(n.replace(/駅前$|駅$/, ''))) sc -= 2;
    // 文章になっているもの（「歯医者が苦手な人が…歯科医院」など）
    if (n.length > 10 && /[がをはにへでも](?![科院所店])/.test(n.replace(SUFFIX_ANY, '')) && /(が|を|な人|ような|ための|する|できる)/.test(n)) sc -= 7;
    if (/(でしたら|ください|ようです|ません|でしょう|ですか|ました|ので|ないよう|見て)/.test(n)) sc -= 8; // 「様子見てまた連絡ないようでしたら病院」など
    if (n.length > 25) sc -= 3;
    if (n.length > 40) sc -= 6;
    return sc;
  }

  // かな → ローマ字（ドメインとの照合用。shi/si・tsu/tu などの揺れも見る）
  const KANA = { あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',わ:'wa',を:'o',ん:'n',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',だ:'da',ぢ:'ji',づ:'zu',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',ゔ:'vu' };
  const SMALL = { ゃ:'ya',ゅ:'yu',ょ:'yo',ぁ:'a',ぃ:'i',ぅ:'u',ぇ:'e',ぉ:'o' };
  function romaji(t) {
    const h = String(t).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
    let o = '';
    for (let i = 0; i < h.length; i++) {
      const c = h[i], nx = h[i + 1];
      if (c === 'っ') { const r = KANA[nx] || ''; o += r ? r[0] : ''; continue; }
      if (c === 'ー') { o += o.slice(-1); continue; }
      let r = KANA[c];
      if (r === undefined) { o += /[a-z0-9]/i.test(c) ? c.toLowerCase() : ' '; continue; }
      if (nx && SMALL[nx]) { r = /^(shi|chi|ji)$/.test(r) ? r.slice(0, -1) + SMALL[nx].slice(-1) : r.slice(0, -1) + SMALL[nx]; i++; }
      o += r;
    }
    return o;
  }
  const NAME_WORDS = { 歯科: ['shika', 'dental', 'dent'], 医院: ['iin', 'clinic'], クリニック: ['clinic', 'cl'], 病院: ['hospital', 'byoin'], 整骨院: ['seikotsu'], 接骨院: ['sekkotsu'], 皮膚科: ['hifuka', 'derma'], 眼科: ['ganka', 'eye'], 内科: ['naika'], 動物病院: ['ah', 'animal', 'vet'] };
  function domainMatch(name, host) {
    const n = tidyName(name).name.normalize('NFKC');
    const parts = n.replace(new RegExp(SUFFIX, 'gi'), ' ').split(/[\s・]+/).filter(Boolean);
    for (const p of parts) {
      const r = romaji(p).replace(/[^a-z0-9]/g, '');
      if (r.length < 3) continue;
      const vars = new Set([r, r.replace(/shi/g, 'si').replace(/chi/g, 'ti').replace(/tsu/g, 'tu').replace(/fu/g, 'hu').replace(/ji/g, 'zi').replace(/sh(?=[auo])/g, 'sy').replace(/ch(?=[auo])/g, 'ty'), r.replace(/ou/g, 'o').replace(/uu/g, 'u'), r.replace(/n(?=[bmp])/g, 'm')]);
      for (const v of vars) if (v.length >= 3 && host.includes(v)) return true;
    }
    return false;
  }

  // ================================================================ 名前を決める
  // 取る場所ごとの確かさ。★はサイト自身の名前を示す場所（ここで裏付けられない名前は確度「低」）
  const NAME_SRC = {
    '会社概要の表': { base: 10, id: true }, '構造化データ': { base: 10, id: true }, '住所の前': { base: 9, id: true },
    'サイト名': { base: 7, id: true }, 'ロゴ': { base: 7, id: true }, 'ヘッダー': { base: 6, id: true }, 'コピーライト': { base: 6, id: true },
    'ページタイトル': { base: 4, id: true }, '見出し': { base: 2, id: false }, '検索結果のタイトル': { base: 2, id: false }, '本文によく出る名前': { base: 1, id: false },
  };
  const KIND_NAME = { clinic: /(歯科|医院|クリニック|clinic|診療所|病院|整骨院|接骨院|鍼灸院|治療院|動物病院|眼科|皮膚科|内科|外科|小児科|耳鼻|婦人科|泌尿器科|デンタル|dental|メディカル|医療センター)/i,
    shop: /(店|ショップ|ストア|サロン|美容室|美容院|ヘア|ネイル|エステ|カフェ|食堂|酒場|ベーカリー|工房|キッチン|ダイニング|ジム|スタジオ|教室|スクール|整体|shop|store|salon|cafe)/i,
    company: /(株式会社|有限会社|合同会社|\(株\)|（株）|㈱|co\.,?\s*ltd|inc\.?|corporation)/i };
  // 比べるための芯（空白・法人格・末尾の種類の語を外す）
  const coreOf = (n) => { let c = String(n || '').normalize('NFKC').toLowerCase().replace(/[\s・]+/g, '').replace(/(株式会社|有限会社|合同会社|\(株\)|㈱)/g, ''); for (let i = 0; i < 2; i++) c = c.replace(new RegExp(SUFFIX + '$', 'i'), ''); return c; };
  const keyOf = (n) => String(n || '').normalize('NFKC').toLowerCase().replace(/[\s・]+/g, '');

  function companyName(pages, siteInfo, kinds) {
    const top = pages[0];
    const raw = [];
    const add = (r, src) => { if (r && String(r).trim()) raw.push({ r: String(r), src }); };
    const pair = field(pages, /^(会社名|商号|社名|法人名|企業名|名称|事業者名|屋号|ビジネス名|店名|店舗名|施設名|事業所名|医院名|病院名|院名|クリニック名|サロン名|診療所名|販売業者|販売事業者|事業者|運営者|運営事業者)$/);
    if (pair) add(pair.split(/[（(\/]/)[0], '会社概要の表');
    pages.forEach((p) => (p.ldNames || []).forEach((x) => add(x, '構造化データ')));
    pages.forEach((p) => (p.addrNames || []).forEach((x) => add(x, '住所の前')));
    pages.forEach((p) => (p.logoAlts || []).forEach((x) => add(x, 'ロゴ')));
    pages.forEach((p) => (p.brand || []).forEach((x) => add(x, 'ヘッダー')));
    if (top.ogSite) add(top.ogSite, 'サイト名');
    if (top.appName) add(top.appName, 'サイト名');
    pages.forEach((p) => { if (p.copyright) add(p.copyright, 'コピーライト'); });
    add(top.title, 'ページタイトル');
    top.title.split(/\s*[|｜\-–—:：\/]\s*/).filter(Boolean).forEach((seg) => add(seg, 'ページタイトル'));
    if (top.h1) add(top.h1, '見出し');
    if (siteInfo && siteInfo.title) add(siteInfo.title, '検索結果のタイトル');
    // 本文に何度も出てくる「◯◯眼科」「◯◯歯科医院」などの名前（裏付けとしては数えない）
    const nameIn = new RegExp('([^\\s、。,・|｜「」『』()（）:：/]{1,18}?' + SUFFIX + '(?:[^\\s、。,|｜「」()（）:：/]{0,8}?(?:駅前|前|本院|分院|院|店))?)', 'gi');
    const counts = new Map();
    for (const m of (top.text || '').slice(0, 5000).matchAll(nameIn)) { const k = m[1]; if (k.length >= 3) counts.set(k, (counts.get(k) || 0) + 1); }
    [...counts].sort((a2, b2) => b2[1] - a2[1]).slice(0, 4).forEach(([k]) => add(k, '本文によく出る名前'));

    // 1) 整えて、名前として成り立たないものは外す
    const valid = [], rejected = [];
    for (const x of raw) {
      const t = tidyName(x.r);
      if (!t.name) continue;
      const issue = nameIssue(t.name);
      if (issue) { if (rejected.length < 8 && !rejected.some((z) => z.name === t.name)) rejected.push({ name: t.name, src: x.src, why: issue }); continue; }
      valid.push({ name: t.name, corp: t.corp, src: x.src, base: NAME_SRC[x.src].base });
    }
    if (!valid.length) {
      const t = tidyName(top.title);
      return { name: t.name || top.title.slice(0, 60), corp: t.corp, src: 'ページタイトル（名前らしい候補なし）', score: 0, support: 0, idSupport: 0, cands: [], rejected: rejected.map((z) => `${z.name}（${z.src}：${z.why}）`) };
    }
    // 2) 同じ名前（芯が同じ）をまとめる。表記は一番多くの場所で使われている形
    const groups = new Map();
    for (const c of valid) {
      const core = coreOf(c.name);
      const k = core.length >= 2 ? core : keyOf(c.name);
      if (!groups.has(k)) groups.set(k, { core: k, forms: new Map(), srcs: new Set(), corp: '', base: 0 });
      const g = groups.get(k);
      g.srcs.add(c.src); g.base = Math.max(g.base, c.base); if (!g.corp && c.corp) g.corp = c.corp;
      const f = g.forms.get(c.name) || { n: 0, base: 0 }; f.n++; f.base = Math.max(f.base, c.base); g.forms.set(c.name, f);
    }
    // 3) 裏付け：サイト自身の名前を示す場所（タイトル・ロゴ・サイト名・コピーライト・住所の前・ヘッダー・構造化データ・概要表）に、その名前が出ているか
    const idTexts = [['ページタイトル', top.title], ['サイト名', `${top.ogSite || ''} ${top.appName || ''}`], ['コピーライト', pages.map((p) => p.copyright).join(' ')],
      ['ロゴ', pages.map((p) => (p.logoAlts || []).join(' ')).join(' ')], ['ヘッダー', pages.map((p) => (p.brand || []).join(' ')).join(' ')],
      ['住所の前', pages.map((p) => (p.addrNames || []).join(' ')).join(' ')], ['構造化データ', pages.map((p) => (p.ldNames || []).join(' ')).join(' ')], ['会社概要の表', pair || '']]
      .map(([k, t]) => [k, keyOf(t)]);
    const searchText = keyOf(siteInfo ? `${siteInfo.title || ''} ${siteInfo.snippet || ''}` : '');
    let host = ''; try { host = new URL(top.url).hostname.replace(/^www\./, '').split('.').slice(0, -1).join('').replace(/[^a-z0-9]/g, ''); } catch (e) {}
    const hasJaWithSuffix = [...groups.values()].some((g) => [...g.forms.keys()].some((n) => /[ぁ-んァ-ン一-龯]/.test(n) && SUFFIX_ANY.test(n)));
    const kindRes = (kinds || []).map((k) => KIND_NAME[k]).filter(Boolean);
    const list = [...groups.values()].map((g) => {
      const forms = [...g.forms.entries()].sort((a2, b2) => b2[1].n - a2[1].n || (SUFFIX_END.test(b2[0]) ? 1 : 0) - (SUFFIX_END.test(a2[0]) ? 1 : 0) || b2[1].base - a2[1].base || b2[0].length - a2[0].length);
      const name = forms[0][0];
      const support = new Set(g.srcs);
      const k1 = keyOf(name), k2 = g.core.length >= 3 ? g.core : '';
      idTexts.forEach(([src, t]) => { if (t && (t.includes(k1) || (k2 && t.includes(k2)))) support.add(src); });
      if (searchText && (searchText.includes(k1) || (k2 && searchText.includes(k2)))) support.add('検索結果');
      const counted = [...support].filter((x) => x !== '本文によく出る名前');
      const idSupport = counted.filter((x) => NAME_SRC[x] && NAME_SRC[x].id).length;
      let score = g.base + Math.min(15, Math.max(0, counted.length - 1) * 5) + scoreName(name, 0);
      if (SUFFIX_END.test(name)) score += 3;
      if (host.length >= 4 && domainMatch(name, host)) { score += 4; support.add('ドメイン'); }
      if (kindRes.some((re) => re.test(name))) score += 3;
      if (!/[ぁ-んァ-ン一-龯]/.test(name) && hasJaWithSuffix) score -= 5; // 日本語の名前があれば英語表記より優先
      if (idSupport === 0) score -= 4;
      return { name, corp: g.corp, srcs: [...support], src: [...g.srcs].sort((x, y) => NAME_SRC[y].base - NAME_SRC[x].base)[0], score, support: counted.length, idSupport };
    });
    list.sort((x, y) => y.score - x.score || y.idSupport - x.idSupport || y.support - x.support);
    const best = list[0];
    // いろいろな医院・店の名前が並ぶサイト（紹介・求人・情報サイト）の目印
    const facilitySet = new Set([...counts.keys()].map((k) => tidyName(k).name).filter((k) => k && k.length >= 2 && !nameIssue(k)));
    const facilityNames = new Set([...facilitySet].map((k) => coreOf(k)).filter((k) => k.length >= 2)).size;
    const facilityList = [...facilitySet].slice(0, 40);
    return { name: best.name, corp: best.corp, src: best.src, score: best.score, support: best.support, idSupport: best.idSupport, facilityNames, facilityList,
      cands: list.slice(0, 6).map((c) => `${c.name}（${c.srcs.join('・')}・${c.score}点）`),
      rejected: rejected.slice(0, 6).map((z) => `${z.name}（${z.src}：${z.why}）`) };
  }

  // 事業者ではないサイト（学会・協会・紹介サイトなど）か
  const PUBLIC_HOST = /(^|\.)((city|town|vill|pref|ward)\.[a-z0-9-]+(\.[a-z0-9-]+)?\.jp|[a-z0-9-]+\.(lg|go|ed|ac)\.jp)$/i;
  const FOREIGN_TLD = /\.(ph|cn|kr|tw|hk|sg|us|uk|au|de|fr|in|vn|th|id|my|ca|br|ru|it|es|nl|nz|mx|ar|tr|pk|bd|ng|za|ae|sa|eu)$/i;
  // 公立・公的な病院（名前と法人名で見る。タイトルは「大学病院出身の院長」などで誤るので最初の区切りまでだけ）
  const PUBLIC_MED = /(^|[^私])(市立|県立|町立|村立|都立|府立|道立|区立|国立病院機構|国立大学|国立研究開発|国立がん|国立国際|国立成育|国立循環器|国立長寿|国立精神|公立|組合立|市民病院|町民病院|村民病院|国保|国民健康保険|地方独立行政法人|独立行政法人|大学病院|大学医学部|医学部附属|医学部付属|大学附属|大学付属|医科大学|歯科大学|眼科学教室|医局|赤十字|日赤|済生会|厚生連|JA[^\s]{0,4}厚生|厚生農業協同組合|共済病院|共済組合|国家公務員共済|地域医療機能推進機構|JCHO|労災病院|労働者健康安全機構|地域医療振興協会|JADECOM|社会保険[^\s]{0,4}病院|厚生(?:総合)?病院|協同病院|大学眼科$|大学\S{0,6}眼科学|警察病院|逓信病院|自衛隊|防衛医科|刑務所|矯正医療|県医療センター|市医療センター|都医療センター|府医療センター|総合医療センター$)/;
  function publicMed(name, corp, title, operator) {
    const head = String(title || '').split(/[|｜\-－—–:：／\/【\[（(]/)[0];
    const t = `${name || ''} ${corp || ''}`;
    if (PUBLIC_MED.test(String(name || '').trim()) || PUBLIC_MED.test(String(corp || '').trim())) return true;
    // コピーライト（運営者）が公的な法人（日本赤十字社・済生会・厚生連・地域医療振興協会・共済組合など）
    if (operator && /(日本赤十字社|赤十字|済生会|厚生連|厚生農業協同組合|地域医療振興協会|JADECOM|地域医療機能推進機構|JCHO|国家公務員共済|共済組合|労働者健康安全機構|国立病院機構|地方独立行政法人|市立|県立|都立|府立|道立|町立)/i.test(operator) && /(病院|医療センター|hospital|赤十字|済生会|厚生連|機構|協会|共済|法人)/i.test(`${name || ''} ${operator}`)) return true;
    if (PUBLIC_MED.test(t)) return true;
    // タイトルの先頭部分が公立病院名そのもので、名前が取れていない・科目名だけのとき
    if (head && PUBLIC_MED.test(head) && /(病院|センター|大学)/.test(head) && (!name || isDept(name) || /病院|センター/.test(name))) return true;
    return false;
  }
  const PUBLIC_MED_HOST = /(^|\.)(kkr\.or\.jp|jadecom\.or\.jp|jadecom\.jp|saiseikai\.or\.jp|jrc\.or\.jp|redcross\.or\.jp|johas\.go\.jp|hosp\.go\.jp|jcho\.go\.jp|[a-z-]*koseiren[a-z-]*\.(or\.)?jp|kouseiren[a-z-]*\.(or\.)?jp)$/i;
  function orgReason(name, title, url, corp, operator) {
    const host = LS.domainKey(url || '');
    if (PUBLIC_MED_HOST.test(host)) return '公立・公的な病院（市立・県立・大学病院・赤十字・済生会・厚生連など）';
    if (ORG_HOSTS.test(host)) return '紹介・検索サイト';
    if (PUBLIC_HOST.test(host)) return '自治体・学校など公的機関';
    if (/(市役所|町役場|村役場|区役所|県庁|都庁|^.{1,6}[市町村区]$|高等学校|中学校|小学校|大学$)/.test(tidyName(name).name) && !SUFFIX_END.test(tidyName(name).name)) return '自治体・学校など公的機関';
    // 公立病院・大学病院・大学の医局
    if (publicMed(name, corp, title, operator)) return '公立・公的な病院（市立・県立・大学病院・赤十字・済生会・厚生連など）';
    const tn = tidyName(name).name;
    if (!SUFFIX_END.test(tn) && (/^(一般|公益)(社団|財団)法人/.test(String(name || '').trim()) || /(医会|医師会|歯科医師会|事業|財団|連合会|協議会|研究会|学会|協会)$/.test(tn))) return '学会・協会などの団体';
    const txt = `${name || ''} ${title || ''}`;
    const m = txt.match(ORG_RE);
    if (m && !SUFFIX_END.test(tidyName(name).name)) return /会$|機構|組合|連盟|協議会/.test(m[1]) ? '学会・協会などの団体' : '紹介・検索サイト';
    if (m && /(学会|協会|医師会|連合会|連盟)/.test(m[1])) return '学会・協会などの団体';
    return '';
  }

  const fmtDate = (t) => { if (!t) return ''; const d = new Date(t); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; };

  // ------------------------------------------------------------ 1社分の確認
  function mergeOfficial(d, off, unionDates) {
    const seen = new Set(d.phones.map((x) => x.replace(/\D/g, '')));
    off.phones.forEach((x, i) => { if (!seen.has(x.replace(/\D/g, ''))) { d.phones.push(x); d.phoneDetails.push(off.phoneDetails[i] + '（公式サイト）'); } });
    if (!d.phoneSure) d.phoneSure = off.phoneSure;
    d.fax = [...new Set(d.fax.concat(off.fax))];
    d.emails = [...new Set(d.emails.concat(off.emails))];
    if (off.contactUrl && (!d.contactUrl || d.contactType === 'LINE' || d.contactType === '予約サイト')) { d.contactUrl = off.contactUrl; d.hasForm = off.hasForm || d.hasForm; d.contactType = off.contactType; }
    for (const k of ['employees', 'employeesText', 'capital', 'capitalText', 'founded', 'foundedText', 'address', 'rep']) {
      if (d[k] == null || d[k] === '') d[k] = off[k];
    }
    if (unionDates) d.dates = [...new Set(d.dates.concat(off.dates))].sort().reverse().slice(0, 80);
    else if (off.dates.length) d.dates = off.dates; // 掲載サイトの日付は掲載日なので、公式サイトの日付で見る
    d.lastDate = d.dates[0] || '';
    d.refusal = d.refusal || off.refusal;
    if (!d.instagram && off.instagram) d.instagram = off.instagram;
    d.officialChecked = 'OK';
    d.pages += off.pages;
    d.evidence = (d.evidence || []).concat((off.evidence || []).map((x) => '公式: ' + x));
    if (off.debug) { d.debug.fetched = d.debug.fetched.concat(off.debug.fetched); d.debug.notes = d.debug.notes.concat(off.debug.notes); }
    return d;
  }

  // ---- Googleマップで集めた場所：名前・電話・住所・カテゴリはマップの情報を使い、公式サイトはメール・問い合わせ・活動を見に行く
  async function inspectMaps(site, cfg) {
    const m = site.maps || {};
    const w = m.website || '';
    const wh = w ? LS.domainKey(w) : '';
    let d = null, note = '';
    if (w && !LS.isExcluded(wh, LS.lines(cfg.excludes))) {
      const sub = Object.assign({}, site, { url: w, mode: LS.isMultiTenant(wh) || LS.isSNS(wh) ? 'page' : 'domain', maps: undefined });
      d = await inspect(sub, cfg);
      if (!d.ok) { note = `公式サイトにアクセスできません（${d.error || ''}）。マップの情報だけで判定します`; d = null; }
    } else note = w ? `マップのウェブサイト欄が紹介サイト等（${wh}）のため、マップの情報だけで判定します` : 'マップにウェブサイトの登録がないため、マップの情報だけで判定します';
    if (!d) d = { ok: true, finalUrl: m.url, phones: [], phoneDetails: [], fax: [], emails: [], dates: [], textSample: '', contactUrl: '', contactType: '', debug: { fetched: [], notes: [] } };
    d.debug = d.debug || { fetched: [], notes: [] };
    if (note) d.debug.notes.push(note);
    if (m.name) {
      const t = tidyName(m.name);
      if (d.name && d.name !== m.name) d.siteName = d.name;
      d.name = t.name || m.name;
      if (t.corp && !d.corpName) d.corpName = t.corp;
      d.nameSrc = 'Googleマップ'; d.nameScore = 20; d.nameSupport = 3; d.nameIdSupport = 3;
      d.nameCands = [`${m.name}（Googleマップ）`].concat(d.nameCands || []).slice(0, 6);
    }
    if (m.phone) {
      const dg = m.phone.replace(/\D/g, '');
      d.phones = [m.phone].concat((d.phones || []).filter((x) => x.replace(/\D/g, '') !== dg));
      d.phoneDetails = [`${m.phone}（Googleマップ）`].concat((d.phoneDetails || []).filter((x) => x.replace(/\D/g, '').indexOf(dg) !== 0));
      d.fax = (d.fax || []).filter((x) => x.replace(/\D/g, '') !== dg);
      d.phoneSure = '高';
    }
    if (!d.address && m.address) {
      const a = m.address.trim();
      d.address = !/^(〒?\s*\d{3}-?\d{4}\s*)?(北海道|東京都|京都府|大阪府|.{2,3}県)/.test(a) && m.areaHint && !a.startsWith(m.areaHint) ? `${m.areaHint}${a}` : a;
    }
    Object.assign(d, { category: m.category || '', mapsUrl: m.url, rating: m.rating, reviews: m.reviews, closed: m.closed || '', officialUrl: d.officialUrl || (w || '') });
    d.textSample = `${m.category || ''} ${d.textSample || ''}`.trim();
    return d;
  }

  async function inspect(site, cfg) {
    if (site.mode === 'maps') return inspectMaps(site, cfg);
    const host = LS.domainKey(site.url);
    const dbg = { fetched: [], notes: [] };
    const d = site.mode === 'page' && LS.isSNS(host) ? await inspectSNS(site, cfg, dbg) : await inspectCore(site.url, site.mode, cfg, dbg, site);
    d.debug = d.debug || dbg;
    if (site.mode !== 'page' || !d.ok || cfg.checkOfficial === false) return d;
    // 掲載ページ・SNSに公式サイトのリンクがあれば、そちらも確認して足りない項目を補う
    if (!d.officialUrl) { d.officialChecked = 'リンクなし'; return d; }
    const offDbg = { fetched: [], notes: [] };
    const off = await inspectCore(d.officialUrl, 'domain', cfg, offDbg);
    off.debug = offDbg;
    if (!off.ok) { d.officialChecked = 'アクセス不可'; d.debug.notes.push(`公式サイトにアクセスできません: ${d.officialUrl}（${off.error}）`); return d; }
    return mergeOfficial(d, off, LS.isSNS(host));
  }

  // ---- SNS（Instagram など）のプロフィール
  // ---- Instagram のプロフィール（v4.6）：サイトのリンクから、その事業者の Instagram アカウントを1つ選ぶ
  const IG_RESERVED = /^(p|reel|reels|tv|explore|accounts|stories|direct|about|developer|legal|web|static|share|tags|locations|_u|_n)$/i;
  function igProfile(href) {
    const m = String(href || '').trim().match(/^(?:https?:)?\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
    if (!m || IG_RESERVED.test(m[1]) || /^\.|\.$/.test(m[1])) return '';
    return `https://www.instagram.com/${m[1].toLowerCase()}/`;
  }
  // いちばん多くリンクされているアカウント（同数ならヘッダー・フッターにあるもの → 先に出たもの）
  function findInstagram(links) {
    const score = new Map();
    (links || []).forEach((l, i) => {
      const u = igProfile(l.href || l.raw);
      if (!u) return;
      const s = score.get(u) || { n: 0, edge: 0, first: i };
      s.n++; if (/ヘッダー|フッター|header|footer/i.test(l.where || '')) s.edge = 1;
      score.set(u, s);
    });
    let best = '', bs = null;
    for (const [u, s] of score) if (!bs || s.n > bs.n || (s.n === bs.n && (s.edge > bs.edge || (s.edge === bs.edge && s.first < bs.first)))) { best = u; bs = s; }
    return best;
  }
  const AGGREGATOR_RE = /(^|\.)(lit\.link|linktr\.ee|linkfly\.to|profu\.link|potofu\.me|bio\.link|lnk\.bio|tap\.bio)$/i;
  async function inspectSNS(site, cfg, dbg) {
    const host = LS.domainKey(site.url);
    const F = async (u, t, o) => { const t0 = Date.now(); const r = await politeFetch(u, t, o); dbg.fetched.push({ url: u, status: r.status || 0, ms: Date.now() - t0, err: r.ok ? '' : (r.error || '') }); return r; };
    const r = await F(site.url, 15000, { credentials: cfg.snsLogin ? 'include' : 'omit' });
    const html = r.ok && r.text ? r.text : '';
    if (!html) dbg.notes.push(`プロフィールを読めませんでした（${r.status ? 'HTTP ' + r.status : r.error}）。検索結果の説明文だけで判定します`);
    const meta = (prop) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i')) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, 'i')); return m ? decodeEntities(m[1]) : ''; };
    const getJ = (k) => { const m = html.match(new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`)); if (!m) return ''; try { return JSON.parse(`"${m[1]}"`); } catch (e) { return m[1]; } };
    const ogTitle = meta('og:title'), ogDesc = meta('og:description'), desc = meta('description');
    const bio = getJ('biography'), fullName = getJ('full_name'), category = getJ('category_name') || getJ('business_category_name');
    let extUrl = getJ('external_url');
    const lm = html.match(/l\.instagram\.com\/\?u=([^&"\\]+)/);
    if (!extUrl && lm) { try { extUrl = decodeURIComponent(lm[1]); } catch (e) {} }
    const bPhone = getJ('business_phone_number') || getJ('public_phone_number') || getJ('contact_phone_number');
    const bEmail = getJ('business_email') || getJ('public_email');
    if (html && /login|ログイン/i.test(ogTitle + html.slice(0, 3000)) && !bio && !ogDesc) dbg.notes.push('ログイン画面が表示されました（ログインせずに読む設定のため）。検索結果の説明文で判定します');

    const corpus = [site.title, site.snippet, ogTitle, ogDesc, desc, fullName, category, bio, bPhone ? 'TEL ' + bPhone : '', bEmail].filter(Boolean).join('\n').normalize('NFKC');
    const pseudo = { url: site.url, title: ogTitle || site.title || '', ogSite: '', links: [], hasForm: false, text: corpus, pairs: {}, rss: null };
    const ph = findPhones([pseudo]);
    const emails = findEmails([pseudo]).filter((m) => !/instagram|facebook|cdninstagram|fbcdn/.test(m));
    const excludes = LS.lines(cfg.excludes);
    const okUrl = (u) => { const h = LS.domainKey(u); return h && !LS.isSNS(h) && !LS.isExcluded(h, excludes) && !/instagram|facebook|fbcdn|cdninstagram|google|apple\.com|play\.google/.test(h); };
    let official = extUrl && okUrl(extUrl) ? extUrl : '';
    if (!official) {
      for (const m of corpus.matchAll(/https?:\/\/[^\s"'<>、，,)）]+|(?<![@\w.])(?:[a-z0-9-]+\.)+(?:co\.jp|or\.jp|ne\.jp|jp|com|net|clinic|salon|tokyo|info|biz|beauty)(?:\/[^\s"'<>、，,)）]*)?/gi)) {
        const u = /^https?:/i.test(m[0]) ? m[0] : 'https://' + m[0];
        if (okUrl(u)) { official = u; break; }
      }
    }
    let line = '';
    // lit.link などのリンク集なら、中にある公式サイト・LINE・電話を探す
    if (official && AGGREGATOR_RE.test(LS.domainKey(official))) {
      const ar = await F(official, 15000, { credentials: 'omit' });
      if (ar.ok && ar.text) {
        const ap = parse(ar.text, ar.url || official);
        for (const p2 of findPhones([ap]).phones) if (!ph.phones.includes(p2)) { ph.phones.push(p2); ph.phoneDetails.push(p2 + '（リンク集）'); }
        findEmails([ap]).forEach((m) => { if (!emails.includes(m)) emails.push(m); });
        line = (ap.links.find((l) => LINE_RE.test(l.href || '')) || {}).href || '';
        const real = ap.links.find((l) => l.href && okUrl(l.href) && !AGGREGATOR_RE.test(LS.domainKey(l.href)) && !LINE_RE.test(l.href));
        dbg.notes.push(`リンク集 ${official} → ${real ? '公式サイト ' + real.href : '公式サイトなし'}`);
        official = real ? real.href : '';
      } else official = '';
    }
    const dates = [...new Set([...html.matchAll(/"taken_at(?:_timestamp)?":(\d{10})/g)].map((m) => fmtDate(+m[1] * 1000)))].sort().reverse().slice(0, 80);
    const clean = (t) => (t || '').replace(/\s*[(（]@[^)）]*[)）].*$/, '').replace(/\s*[•|｜].*$/, '').replace(/\s*on Instagram.*$/i, '').trim();
    const generic = /^(instagram|login|log in|ログイン|facebook|x|twitter|tiktok|threads)$/i;
    const name = [fullName, clean(site.title), clean(ogTitle)].find((t) => t && !generic.test(t)) || '';
    const handle = (site.url.match(/\.com\/(@?[^/?#]+)/) || [])[1] || '';
    dbg.notes.push(`SNS: ${host} @${handle.replace(/^@/, '')} ／ 説明文 ${corpus.length}文字 ／ 公式サイト ${official || 'なし'} ／ 投稿日 ${dates.length}件`);
    return {
      ok: true, finalUrl: site.url, name: name.slice(0, 80) || handle,
      phones: ph.phones, phoneDetails: ph.phoneDetails, phoneSure: ph.phoneSure, fax: ph.fax, emails, evidence: ph.evidence,
      contactUrl: line, contactType: line ? 'LINE' : '', hasForm: false,
      employees: null, employeesText: '', capital: null, capitalText: '', founded: null, foundedText: '',
      address: (corpus.match(/〒?\s*\d{3}-\d{4}[^\n]{4,50}|(東京都|北海道|(?:京都|大阪)府|.{2,3}県)[^\s\n]{2,30}/) || [''])[0].slice(0, 120), rep: '',
      lastDate: dates[0] || '', dates, refusal: false,
      officialUrl: official, source: host.replace(/\.com$/, ''), snsHandle: handle, instagram: /instagram\.com$/i.test(host) ? igProfile(site.url.replace(/^(https?:\/\/[^/]+\/[^/?#]+).*$/, '$1/')) : '', pages: 1, debug: dbg, textSample: corpus.slice(0, 3000),
    };
  }
  function decodeEntities(s) {
    return s.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'");
  }

  // 問い合わせ先を探して、実際に入力フォームがあるか・何のフォームかを確かめる
  // 1. トップ・会社概要のリンク（文字・画像の代替文字・aria-label・ボタン）から候補を点数順に
  // 2. 候補を開く：404・ソフト404は使わない、開けないものは「取得失敗」として記録
  // 3. 入力フォームの形と用途（一般・採用・予約・相談窓口）を見る。外部・埋め込みフォームも認める
  // 4. フォームがない問い合わせページは、その中のリンク（法人のお客様・フォームはこちら など）を1段だけたどる
  // 5. それでも見つからず、表示すれば出てくるページ（Wix・STUDIO など）は、設定でオンのときだけ表示して確かめる
  async function findContact(o) {
    const { top, cp, key, F, pages, fetched, cfg, log, dbg } = o;
    const seen = new Set();
    // 候補は全部並べる（一般の問い合わせ → 予約 の順、同じなら点数順）。一般の問い合わせフォームが見つかるまで開く
    const order = (a, b) => ((a.kind === 'reserve') - (b.kind === 'reserve')) || b.score - a.score;
    const queue = contactCandidates(top, key, []).map((c) => Object.assign(c, { from: top.url }));
    if (cp) for (const c of contactCandidates(cp, key, [])) if (!queue.some((q) => q.url === c.url)) queue.push(Object.assign(c, { from: cp.url }));
    queue.sort(order);
    const allCands = queue.slice();
    const maxOpen = cfg && cfg.formRender === 'deep' ? 14 : 10;
    let opened = 0, endWhy = '';
    let best = null, fallback = null, failed = 0, refusal = '';
    const okSeen = []; // 開けた候補（表示して確かめる対象）
    const rank = { contact: 5, embed: 4, external: 4, pageOnly: 2, mailOnly: 2, reserve: 1, recruit: 0, special: 0, media: 0 };
    const consider = (r) => { if (!fallback || rank[r.kind] > rank[fallback.kind]) fallback = r; };
    const looksContactPage = (p) => CONTACT_WORD.test(`${p.title} ${(p.formInfo && p.formInfo.heads || []).join(' ')} ${p.h1 || ''}`) || CONTACT_WIDE.test(`${p.title} ${p.h1 || ''}`);
    const evalPage = (p, cand, how) => {
      if (!refusal && SALES_NG.test(p.text.slice(0, 30000))) refusal = '営業お断りの記載あり';
      const v = judgeForms(p.formInfo, p.text, p.title);
      const entry = { url: cand.url, text: cand.text, where: cand.where, how, status: 200, verdict: v.verdict, fields: (v.fields || []).slice(0, 6).join('・'), why: v.why || '' };
      log.push(entry);
      if (v.verdict === 'contact') return { kind: 'contact', url: p.url || cand.url, text: cand.text, fields: v.fields };
      if (v.verdict === 'embed') return { kind: 'embed', url: p.url || cand.url, text: cand.text };
      if (v.verdict === 'recruit' || v.verdict === 'reserve' || v.verdict === 'special' || v.verdict === 'media') { consider({ kind: v.verdict, url: p.url || cand.url, text: cand.text }); return null; }
      if (looksContactPage(p)) {
        const mail = /mailto:/i.test(p.links.map((l) => l.raw || '').join(' '));
        consider({ kind: mail ? 'mailOnly' : 'pageOnly', url: p.url || cand.url, text: cand.text, page: p });
      } else entry.why = entry.why || 'お問い合わせのページではない（会社概要・一覧など）';
      return null;
    };
    // トップページ自体に問い合わせフォームがある（1ページのサイト）
    if (top.formInfo && looksContactPage(top) || (top.formInfo && (top.formInfo.forms || []).length)) {
      const v = judgeForms(top.formInfo, top.text, top.title);
      if (v.verdict === 'contact' || v.verdict === 'embed') { best = { kind: v.verdict, url: top.url, text: 'トップページのフォーム' }; log.push({ url: top.url, text: 'トップページ', how: '静的', status: 200, verdict: v.verdict, fields: (v.fields || []).slice(0, 6).join('・') }); }
    }
    let hops = 0;
    while (!best && queue.length) {
      if (opened >= maxOpen) { endWhy = `開く上限（${maxOpen}ページ）に達した`; break; }
      const c = queue.shift();
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      opened++;
      if (c.kind === 'external') { best = { kind: 'external', url: c.url, text: c.text }; log.push({ url: c.url, text: c.text, where: c.where, how: '外部フォーム', status: 0, verdict: 'external' }); break; }
      // 同じページ内の問い合わせ欄（/company/#contact など）
      let p = pages.find((x) => (x.url || '').split('#')[0] === c.url);
      if (!p) {
        const x = await F(c.url, 15000);
        if (!x.ok || !x.text) {
          const st = x.status || 0;
          log.push({ url: c.url, text: c.text, where: c.where, how: '静的', status: st, verdict: 'none', why: st === 404 || st === 410 ? '404（ページがない）' : `開けない（${st ? 'HTTP ' + st : x.error || '通信エラー'}）` });
          if (!(st === 404 || st === 410)) failed++;
          continue;
        }
        fetched.push(c.url);
        p = parse(x.text, x.url || c.url);
        // ソフト404（「ページが見つかりません」のページ）と、トップページへの転送
        if (PAGE404.test(`${p.title} ${(p.formInfo && p.formInfo.heads || []).join(' ')}`) && !(p.formInfo && p.formInfo.forms.length)) { log.push({ url: c.url, text: c.text, how: '静的', status: x.status, verdict: 'none', why: 'ソフト404（ページが見つかりません）' }); continue; }
        let movedTop = false; try { movedTop = new URL(x.url || c.url).pathname.replace(/\/+$/, '') === '' && new URL(c.url).pathname.replace(/\/+$/, '') !== ''; } catch (e) {}
        p.why = 'お問い合わせ';
        pages.push(p);
        if (looksContactPage(p) || CONTACT_HREF_W.test(c.url)) okSeen.push(p.url || c.url);
        if (movedTop) { const r0 = evalPage(p, c, '静的（トップへ転送）'); if (r0) { best = r0; break; } continue; }
      }
      const r = evalPage(p, c, '静的');
      if (r) { best = r; break; }
      // フォームのない問い合わせページ → その中の入口を1段だけたどる
      if (looksContactPage(p) && hops < 2) {
        hops++;
        const subs = contactCandidates(p, key, []).filter((s2) => !seen.has(s2.url)).slice(0, 4).map((s2) => Object.assign(s2, { text: `${c.text} → ${s2.text}`, from: p.url || c.url }));
        queue.unshift(...subs); allCands.push(...subs);
      }
    }
    // 表示して確かめる（Wix・STUDIO・Jimdo・独自のスクリプトのフォーム）
    const renderOn = cfg && cfg.formRender !== false && cfg.formRender !== 'off';
    // フォームは見つかったが用途が違う（採用・予約・相談窓口）ときは、表示しても変わらないので表示しない
    if (!best && renderOn && !(fallback && /recruit|special|reserve/.test(fallback.kind))) {
      const jsSite = /wix|studio\.design|jimdo|peraichi|webflow|squarespace|strikingly|framer|wpforms|contact-form-7|mw-wp-form|hubspot|tayori|formrun/i.test(`${top.url} ${(top.formInfo && top.formInfo.scripts || []).join(' ')}`) || top.text.length < 400;
      const target = (fallback && (fallback.kind === 'pageOnly' || fallback.kind === 'mailOnly') && fallback.url) || ((jsSite || cfg.formRender === 'deep') && okSeen[0]) || '';
      if (target) {
        let rr = null;
        try { rr = await chrome.runtime.sendMessage({ type: 'render', url: target }); } catch (e) {}
        if (rr && rr.facts) {
          const pseudo = { url: rr.url || target, title: rr.facts.title || '', text: String(rr.text || '').normalize('NFKC'), links: rr.links || [], formInfo: rr.facts, h1: '' };
          if (!refusal && SALES_NG.test(pseudo.text)) refusal = '営業お断りの記載あり';
          const v = judgeForms(rr.facts, pseudo.text, pseudo.title);
          log.push({ url: target, how: '表示して確認', status: rr.ok ? 200 : 0, verdict: v.verdict, fields: (v.fields || []).slice(0, 6).join('・'), why: v.why || '' });
          if (v.verdict === 'contact') best = { kind: 'rendered', url: pseudo.url, text: (fallback && fallback.text) || '' };
          else if (v.verdict === 'embed') best = { kind: 'embed', url: pseudo.url, text: (fallback && fallback.text) || '' };
        } else log.push({ url: target, how: '表示して確認', status: 0, verdict: 'none', why: (rr && rr.error) || '表示できませんでした' });
      }
    }
    if (!endWhy) endWhy = best ? '一般の問い合わせ先が見つかった' : queue.length ? '' : '候補をすべて確かめた';
    // 開かなかった候補も、点数と理由つきで記録する
    const triedUrls = new Set(log.map((x) => x.url));
    for (const c of allCands) if (!triedUrls.has(c.url)) log.push({ url: c.url, text: c.text, where: c.where, from: c.from || '', score: c.score, how: '開かなかった', status: '', verdict: '', why: best ? '先に一般の問い合わせ先が見つかったため' : endWhy || '上限' });
    for (const x of log) { const c = allCands.find((y) => y.url === x.url); if (c) { if (x.score == null) x.score = c.score; if (!x.from) x.from = c.from || ''; } }
    log.push({ how: '探索の終わり', why: endWhy || (fallback ? 'フォームは見つからなかった' : '候補なし'), opened });
    const pick = best || fallback;
    const TYPE = { contact: 'フォーム', rendered: 'フォーム（表示後に確認）', embed: 'フォーム（埋め込み）', external: 'フォーム（外部）', pageOnly: '問い合わせページのみ', mailOnly: 'メールのみ', reserve: '予約ページ', recruit: '採用専用', special: '相談窓口専用', media: '取材・メディア専用' };
    if (!pick) return { url: '', type: '', text: '', hasForm: false, note: refusal, status: failed ? '取得失敗' : (log.length ? '未発見（候補はあったが使えない）' : '未発見') };
    // 採用・相談窓口だけのフォームは、営業の問い合わせ先として出さない（URLは記録に残す）
    if (pick.kind === 'recruit' || pick.kind === 'special' || pick.kind === 'media') return { url: '', type: pick.kind === 'recruit' ? '採用のフォームのみ' : pick.kind === 'media' ? '取材・メディアのフォームのみ' : '相談窓口のフォームのみ', text: pick.text || '', hasForm: false, note: [refusal, `${TYPE[pick.kind]}: ${pick.url}`].filter(Boolean).join(' ／ '), status: '用途が違う', alts: fallback && fallback !== pick ? [fallback] : [] };
    return { url: pick.url, type: TYPE[pick.kind], text: pick.text || '', hasForm: /contact|rendered|embed|external/.test(pick.kind), note: refusal, status: '確認済み' };
  }

  async function inspectCore(url, mode, cfg, dbg, siteInfo) {
    dbg = dbg || { fetched: [], notes: [] };
    const F = async (u, t, o) => { const t0 = Date.now(); const r = await politeFetch(u, t, o); dbg.fetched.push({ url: u, status: r.status || 0, ms: Date.now() - t0, err: r.ok ? '' : (r.error || '') }); return r; };
    const site = { url, mode };
    const pageMode = mode === 'page';
    let startUrl = site.url;
    if (!pageMode) {
      try {
        const u = new URL(site.url);
        const seg = u.pathname.split('/').filter(Boolean);
        // Wix などの無料サイトは「ドメイン/サイト名/」が入口
        startUrl = /(^|\.)(wixsite\.com|wix\.com|crayonsite\.(net|com)|peraichi\.com|fc2\.com|jimdo\.com|weebly\.com)$/i.test(u.hostname) && seg[0] ? `${u.origin}/${seg[0]}/` : u.origin + '/';
      } catch (e) {}
    }
    let r = await F(startUrl);
    if ((!r.ok || !r.text) && startUrl !== site.url) r = await F(site.url);
    if (!r.ok || !r.text) return { ok: false, error: r.status ? `HTTP ${r.status}` : (r.error || '取得できません'), debug: dbg };

    const key = LS.domainKey(r.url || startUrl);
    const top = parse(r.text, r.url || startUrl, pageMode);
    if (siteInfo && siteInfo.snippet && pageMode) top.text += '\n' + siteInfo.snippet.normalize('NFKC'); // 検索結果の説明文も手がかりにする
    const pages = [top];
    const fetched = [top.url.split('#')[0]];
    const grab = async (u, why) => {
      if (!u || fetched.includes(u)) return null;
      fetched.push(u);
      const x = await F(u, 15000);
      if (!x.ok || !x.text) return null;
      const p = parse(x.text, x.url || u);
      p.why = why;
      pages.push(p);
      return p;
    };

    let contactUrl = '', hasForm = false, contactType = '', contactText = '', contactNote = '', contactStatus = '', companyPage = '';
    const contactLog = [];
    if (!pageMode) {
      const companyUrl = bestLink(top, key, COMPANY_TXT, COMPANY_HREF, fetched);
      const cp = await grab(companyUrl, '会社概要');
      companyPage = !companyUrl ? '未発見' : cp ? '確認済み' : '開けなかった';
      const cr = await findContact({ top, cp, key, F, pages, fetched, cfg, log: contactLog, dbg });
      contactUrl = cr.url; contactType = cr.type; contactText = cr.text; hasForm = cr.hasForm; contactNote = cr.note; contactStatus = cr.status;
      // 特定商取引法の表記（個人事業主・ネットショップは連絡先がここにあることが多い）
      const tk = top.links.find((l) => l.href && sameSite(l.href, key) && /特定商取引|特商法/.test(l.text));
      if (tk) await grab(tk.href.split('#')[0], '特定商取引法');
    }
    // フォームがないときの問い合わせ先は、最後にまとめて選ぶ（メールが分かればメール、なければ予約サイト・LINE）
    const contactAlts = [];
    if (!hasForm) {
      const all = pages.flatMap((p) => p.links);
      const line = all.find((l) => LINE_RE.test(l.href || ''));
      const book = all.find((l) => l.href && BOOKING_RE.test(l.href));
      if (book) contactAlts.push({ type: '予約サイト', url: book.href });
      if (line) contactAlts.push({ type: 'LINE', url: line.href });
    }

    // 電話番号が見つからなければ、アクセス・拠点ページも見る
    let ph = findPhones(pages);
    if (!ph.phones.length && !pageMode) {
      const accUrl = bestLink(top, key, ACCESS_TXT, ACCESS_HREF, fetched);
      if (await grab(accUrl, 'アクセス')) ph = findPhones(pages);
    }

    // 活動履歴: お知らせ・ニュースのページとRSSの日付をすべて集める（期間はあとから自由に変えられる）
    if (!pageMode) await grab(bestLink(top, key, NEWS_TXT, NEWS_HREF, fetched), 'お知らせ');
    const dateSet = new Set();
    for (const p of pages) for (const t of findDates(p.text)) dateSet.add(t);
    if (top.rss && dateSet.size < 5) {
      const fx = await F(top.rss, 12000);
      if (fx.ok && fx.text) for (const t of feedDates(fx.text)) dateSet.add(t);
    }
    const dates = [...new Set([...dateSet].map(fmtDate))].sort().reverse().slice(0, 80);
    // はっきりした更新日（構造化データ・metaの更新日時・「更新日」の見出し）
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const upd = [...new Set(pages.flatMap((p) => (p.modDates || []).concat(labeledUpdateDates(p.text || '').map(fmtDate))))].filter((t) => t <= today).sort().reverse();
    const updated = upd[0] || '';
    if (updated && !dates.includes(updated)) { dates.push(updated); dates.sort().reverse(); }

    let emails = findEmails(pages);
    // メールが見つからなければ、プライバシーポリシー・採用・特定商取引法・会社案内のページも読む（最大3ページ）
    if (!emails.length && !pageMode) {
      const MAIL_TXT = /個人情報|プライバシー|privacy|採用|求人|リクルート|recruit|career|特定商取引|特商法|会社案内|サイトポリシー|サイトのご利用|お問い?合わ?せ|contact/i;
      const MAIL_HREF = /privacy|policy|recruit|career|saiyo|saiyou|job|tokusho|tokutei|legal|law|contact|inquiry|sitepolicy/i;
      const cands = [];
      for (const p of pages) for (const l of p.links) {
        if (!l.href || !/^https?:/i.test(l.href) || !sameSite(l.href, key)) continue;
        const u = l.href.split('#')[0];
        if (fetched.includes(u) || cands.includes(u) || /\.(pdf|jpe?g|png|gif|zip)(\?|$)/i.test(u)) continue;
        let path = ''; try { path = new URL(u).pathname; } catch (e) {}
        if (MAIL_TXT.test(l.text) || MAIL_HREF.test(path)) cands.push(u);
      }
      for (const u of cands.slice(0, 3)) {
        await grab(u, 'メール探し');
        emails = findEmails(pages);
        if (emails.length) { dbg.notes.push(`メール: ${u} で見つかりました`); break; }
      }
      if (!emails.length && cands.length) dbg.notes.push(`メール: プライバシーポリシー等 ${Math.min(3, cands.length)}ページも見ましたが見つかりませんでした`);
    }
    if (pageMode) emails = emails.filter((m) => { const h = m.split('@')[1]; return h !== key && !h.endsWith('.' + key) && !key.endsWith('.' + h); });
    findEmails(pages); // 前後の文字を取り直す（並行して動くほかの確認と混ざらないよう、ここで同期的に読む）
    const emailCtx = Object.fromEntries(Object.entries(lastEmailCtx).filter(([m]) => emails.includes(m)));
    if (!pageMode && !hasForm) {
      const dom0 = regDomain(LS.domainKey(r.url || startUrl));
      const mainMail = emails.find((m) => /^代表/.test(emailType(m, dom0, '', emailCtx[m])));
      const weak = !contactUrl || /^(予約ページ|問い合わせページのみ)$/.test(contactType);
      if (mainMail && weak && contactType !== 'メールのみ') {
        if (contactUrl) contactAlts.unshift({ type: contactType, url: contactUrl });
        contactUrl = contactType === '問い合わせページのみ' ? contactUrl : `mailto:${mainMail}`;
        contactType = 'メールのみ';
        if (contactStatus !== '確認済み') contactStatus = '確認済み';
      } else if (!contactUrl && contactAlts.length && contactStatus !== '用途が違う') {
        const a = contactAlts.shift(); contactUrl = a.url; contactType = a.type; contactStatus = contactStatus || '確認済み';
      }
      if (contactAlts.length) contactNote = [contactNote, 'ほかの窓口: ' + contactAlts.map((a) => `${a.type} ${a.url}`).join(' ／ ')].filter(Boolean).join(' ／ ');
    }
    if (!contactUrl && !pageMode) contactType = contactStatus === '取得失敗' ? '取得失敗' : contactStatus === '用途が違う' ? contactType : '';
    const empText = field(pages, /^(従業員数?|正社員数?|社員数?|従業者数|職員数?|常勤(職員)?数?|スタッフ数?|在籍(人数|者数)|人員|総人員|構成人数|従業員)/) || textField(pages, /(?:従業員数?|社員数|職員数|スタッフ数)\s*[:：]?\s*([約\d,，.]+\s*(?:名|人)[^\n]{0,20})/);
    const capText = field(pages, /^資本金/) || textField(pages, /資本金\s*[:：]?\s*([\d,，.億千百万]+\s*円?)/);
    const fndText = field(pages, /^(設立|設立年月日?|会社設立|創立)/) || field(pages, /^(創業|創業年|開院|開院日|開業|開業日|開設|開設日|オープン|開店|開店日)/) || textField(pages, /(?:設立|創業|開院|開業)\s*[:：]?\s*((?:18|19|20)\d{2}\s*年[^\n]{0,10}|(?:明治|大正|昭和|平成|令和)\s*(?:元|\d{1,2})\s*年[^\n]{0,10})/);
    const address = field(pages, /^(所在地|本社所在地|本社|住所|本店所在地|本社住所|所在|店舗住所|医院所在地|クリニック所在地|事業所所在地)/) || textField(pages, /(〒\s*\d{3}-?\d{4}[^\n]{4,60})/);
    const rep = field(pages, /^(代表者|代表取締役|代表|代表者名|社長|院長|理事長|医院長|オーナー|店長|事業主|運営責任者|販売責任者)/);
    const allText = pages.map((p) => p.text).join('\n');
    dbg.notes.push(`${pageMode ? '掲載ページ' : '公式サイト'} ${key}: ${pages.map((p) => (p.why || 'トップ') + ' ' + p.url).join(' ／ ')}`);
    if (!ph.phones.length) dbg.notes.push('電話番号: 見つかりませんでした' + (ph.fax.length ? `（FAXのみ ${ph.fax.join(', ')}）` : ''));

    return {
      ok: true,
      finalUrl: top.url,
      ...(() => { const c = companyName(pages, siteInfo, cfg && cfg.targetKinds); return { name: c.name, corpName: c.corp, nameSrc: c.src, nameScore: c.score, nameSupport: c.support, nameIdSupport: c.idSupport, facilityNames: c.facilityNames, facilityList: c.facilityList || [], nameCands: c.cands || [], nameRejected: c.rejected || [] }; })(),
      phones: ph.phones, phoneDetails: ph.phoneDetails, phoneSure: ph.phoneSure, fax: ph.fax, emails, emailCtx, evidence: ph.evidence,
      contactUrl, hasForm, contactType, contactText, contactNote, contactStatus, contactLog: contactLog.slice(0, 60), companyPage,
      operator: [...new Set(pages.map((p) => p.copyright).filter(Boolean))].slice(0, 2).join(' / ').slice(0, 80),
      employees: parseEmployees(empText), employeesText: empText.slice(0, 60),
      capital: parseCapital(capText), capitalText: capText.slice(0, 60),
      founded: parseYear(fndText), foundedText: fndText.slice(0, 40),
      address: cleanAddress(address), rep: rep.slice(0, 60),
      lastDate: dates[0] || '', dates, updated,
      refusal: REFUSAL.test(allText),
      instagram: findInstagram(pages.flatMap((p) => p.links)),
      officialUrl: pageMode ? findOfficial(top, LS.lines(cfg.excludes)) : '',
      // 業種の確認用（あとから確認ワードを変えても判定し直せるよう、トップ・会社概要の文字を少しだけ保存）
      textSample: [top.title, top.metaDesc, top.h1, top.text.slice(0, 1500), ...pages.slice(1, 3).map((p) => p.title + ' ' + p.text.slice(0, 500))].join(' ').replace(/\s+/g, ' ').slice(0, 3000),
      pages: pages.length, debug: dbg,
    };
  }

  // ================================================================ 狙う種類（会社 / 店舗 / クリニック・医院）の判定
  // ★ は特に強い特徴（2点）、それ以外は1点。名前が種類らしい形ならしきい値を下げる
  const KIND_DEFAULT = {
    company: {
      label: '会社',
      words: '★株式会社 ★有限会社 ★合同会社 ★会社概要 ★企業情報 ★代表取締役 ★資本金 ★事業内容 ★法人番号 ★主要取引先 ★取引先 ★沿革 ★企業理念 ★経営理念 合資会社 合名会社 (株) ㈱ ㈲ Co.,Ltd. Inc. Corporation 会社情報 会社案内 企業概要 取締役 役員 代表者 設立 創業 従業員数 社員数 事業概要 本社 本店所在地 支社 営業所 工場 取引銀行 企業ビジョン 採用情報 新卒採用 中途採用 許可番号 登録番号 決算 売上高 株主 グループ会社 関連会社 子会社 協力会社 製品情報 導入事例 法人のお客様 お見積り 資料請求 BtoB',
      nameRe: '(株式会社|有限会社|合同会社|合資会社|合名会社|\\(株\\)|（株）|㈱|㈲|co\\.,?\\s*ltd|inc\\.?$|corporation|corp\\.|k\\.k\\.)',
    },
    shop: {
      label: '店舗',
      words: '★営業時間 ★定休日 ★店休日 ★店舗情報 ★店舗案内 ★店舗一覧 ★席数 ★ご来店 ★メニュー ★料金表 ★ラストオーダー ★テイクアウト ★スタイリスト ★年中無休 店舗紹介 最寄り駅 駐車場 個室 禁煙 喫煙 来店 ご予約 予約制 ネット予約 当日予約 料金 税込 デリバリー ランチ ディナー モーニング 店長 オーナー スタッフ紹介 セラピスト ネイリスト アイリスト クーポン ポイントカード お持ち帰り オンラインショップ 通販 入荷 新商品 新メニュー 営業日 L.O. 貸切 カット カラー パーマ 施術 コース',
      nameRe: '(店|本店|支店|商店|食堂|酒場|カフェ|cafe|ベーカリー|ストア|ショップ|shop|store|マート|工房|サロン|salon|美容室|美容院|ヘアサロン|理容室|ネイル|エステ|まつげ|ジム|スタジオ|教室|スクール|塾|整体院|リラクゼーション|バー|bar|ダイニング|キッチン|亭|屋)$',
    },
    clinic: {
      label: 'クリニック・医院',
      words: '★外来 ★入院 ★病棟 ★診療科 ★面会 ★看護部 ★救急外来 ★地域医療連携 ★外来担当医 ★受診 ★診療時間 ★休診日 ★院長 ★当院 ★保険診療 ★初診 ★医療法人 ★診療科目 ★歯科医師 ★医師紹介 ★ドクター紹介 ★問診票 ★医療費控除 ★保険医療機関 診療日 診療科 診療案内 診療内容 診療方針 外来 休診 受付時間 副院長 理事長 当医院 当クリニック 医院 クリニック 診療所 病院 自費診療 自由診療 保険適用 保険証 マイナ保険証 再診 初めての方 WEB予約 院内感染 感染対策 治療 診察 検査 処方 医療機関 医師 看護師 歯科衛生士 専門医 認定医 学会 経歴 院内紹介 設備紹介 症例 カウンセリング 予防歯科 小児歯科 矯正歯科 インプラント 整骨院 接骨院 鍼灸 柔道整復師 動物病院 獣医師',
      nameRe: '(歯科|医院|クリニック|clinic|診療所|病院|整骨院|接骨院|鍼灸院|治療院|動物病院|薬局|皮膚科|眼科|内科|小児科|耳鼻(咽喉)?科|産婦人科|婦人科|整形外科|形成外科|外科|心療内科|精神科|泌尿器科|デンタル|dental|メディカル)',
    },
  };
  const KIND_KEYS = ['company', 'shop', 'clinic'];
  // Googleマップのカテゴリ → 種類（医院 → 会社 → 店舗 の順に見る。「工務店」「不動産屋」は会社）
  const CAT_CLINIC = /(歯科|歯医者|医院|クリニック|病院|診療所|内科|外科|皮膚科|眼科|耳鼻|小児科|産婦人科|婦人科|泌尿器|精神科|心療内科|整骨院|接骨院|鍼灸|はり|きゅう|動物病院|獣医|薬局|医療|矯正|透析|リハビリ|助産|clinic|dentist|doctor|hospital|physician)/i;
  const CAT_COMPANY = /(会社|企業|事務所|工場|メーカー|製造|卸|商社|代理店|建設|工務店|リフォーム|不動産|事業所|本社|オフィス|コンサル|税理士|会計|社労士|司法書士|行政書士|弁護士|法律|設計|測量|印刷|運送|物流|倉庫|ソフトウェア|IT|人材|派遣|広告|corporate|company|manufacturer|contractor|agency)/i;
  const CAT_SHOP = /(店|ショップ|ストア|美容|ヘア|理容|床屋|ネイル|エステ|サロン|まつ|レストラン|カフェ|喫茶|居酒屋|バー|料理|食堂|ラーメン|寿司|焼肉|焼き鳥|そば|うどん|パン|ベーカリー|菓子|スイーツ|スーパー|コンビニ|ジム|フィットネス|ヨガ|ピラティス|スタジオ|教室|スクール|塾|ホテル|旅館|民宿|クリーニング|マッサージ|リラクゼーション|整体|カイロ|花|写真館|ペット|トリミング|shop|store|salon|restaurant|cafe|bar|gym|school)/i;
  const catKind = (c) => { c = String(c || ''); if (!c) return ''; return CAT_CLINIC.test(c) ? 'clinic' : CAT_COMPANY.test(c) ? 'company' : CAT_SHOP.test(c) ? 'shop' : ''; };
  const parseWords = (txt) => String(txt || '').split(/[\s,、，\n]+/).filter(Boolean).map((w) => ({ w: w.replace(/^★/, '').normalize('NFKC').toLowerCase(), strong: w.startsWith('★') })).filter((x) => x.w.length >= 2);
  function kindDefs(cfg) {
    const out = {};
    for (const k of KIND_KEYS) {
      const custom = cfg && cfg.kindWords && cfg.kindWords[k];
      out[k] = { label: KIND_DEFAULT[k].label, words: parseWords(custom && custom.trim() ? custom : KIND_DEFAULT[k].words), nameRe: new RegExp(KIND_DEFAULT[k].nameRe, 'i') };
    }
    return out;
  }
  const kindCache = new WeakMap();
  // サイトがどの種類らしいか（点数と見つかったことば）。結果は覚えておき、辞書が変わったら計算し直す
  function kindOf(d, cfg) {
    if (!d || d.textSample == null) return null;
    const ver = JSON.stringify((cfg && cfg.kindWords) || '');
    const hit = kindCache.get(d);
    if (hit && hit.ver === ver) return hit.res;
    const defs = kindDefs(cfg);
    const name = tidyName(d.name || '').name;
    const hay = `${d.name || ''} ${d.textSample}`.normalize('NFKC').toLowerCase();
    const res = {};
    for (const k of KIND_KEYS) {
      const found = defs[k].words.filter((x) => hay.includes(x.w));
      const score = found.reduce((a, x) => a + (x.strong ? 2 : 1), 0);
      // 「株式会社○○デンタル」のように法人格が付いた名前は、医院・店舗らしい名前とはみなさない
      const named = defs[k].nameRe.test(name) && (k === 'company' || !defs.company.nameRe.test(name));
      res[k] = { score, named, found: found.slice(0, 6).map((x) => x.w), match: score >= 4 || (named && score >= 2) };
    }
    // Googleマップのカテゴリがあれば、それで種類を決める
    const ck = catKind(d.category);
    if (ck) { res[ck].score += 10; res[ck].named = true; res[ck].match = true; res[ck].found = [`カテゴリ「${d.category}」`].concat(res[ck].found).slice(0, 6); res.fromCategory = true; }
    // 名前が「〜眼科」「〜クリニック」「医療法人〜」なら、店舗のことば（予約・料金など）より医院を優先
    const clinicNamed = (defs.clinic.nameRe.test(name) && !defs.company.nameRe.test(name) && !/(技工所|技工|商事|商会|製作所|工業|販売|卸|サプライ|メーカー|ラボ|研究所)/.test(name)) || /医療法人/.test(`${name} ${d.corpName || ''}`);
    if (clinicNamed && res.clinic.score >= 1) { res.clinic.named = true; res.clinic.match = true; }
    // 名前が医院らしくない会社・団体（「〇〇建築技術センター」「〇〇電設」など）は、「病院」「診療所」が取引先・施工先として
    // 出てくるだけでは医院にしない。「当院」「院長」「診療時間」など自分のことを言うことばが2つ以上あるときだけ
    if (!clinicNamed && !res.fromCategory && (res.company.score >= 3 || /(技術|建築|設計|工業|電気|電設|電工|工事|建設|設備|工務|不動産|商事|製作|研究|センター|サービス|システム|エンジニア)/.test(name))) {
      const self = ['当院', '院長', '診療時間', '休診日', '診療科目', '初診', '保険医療機関', '外来担当医', '当クリニック', '当医院', '受付時間'].filter((w) => hay.includes(w)).length;
      if (self < 2) res.clinic.match = false;
    }
    const best = (ck && res[ck]) ? ck : (clinicNamed && res.clinic.match && !res.company.named) ? 'clinic' : KIND_KEYS.filter((k) => res[k].match).sort((a, b) => res[b].score - res[a].score)[0] || '';
    res.best = best;
    res.label = best ? defs[best].label : '不明';
    kindCache.set(d, { ver, res });
    return res;
  }

  // 業種のことばがあるか。そのままの形のほか、間にことばが入った形（電気工事 → 電気設備工事・電気配線工事）と、
  // 仲間のことば（電設・電気設備 など）も見る。見つかったことばを返す
  function industryHit(hay, words) {
    for (const w of words) {
      if (hay.includes(w)) return w;
      // 漢字の複合語は、前後に分けて間に6文字まで入ってよい
      if (/^[一-龯ァ-ヴー]{4,}$/.test(w)) for (let i = 2; i <= w.length - 2; i++) {
        const re = new RegExp(w.slice(0, i) + '[一-龯ァ-ヴー]{1,6}' + w.slice(i));
        const m = hay.match(re); if (m) return m[0];
      }
      for (const r of LS.relatedWords ? LS.relatedWords(w) : []) { const x = r.normalize('NFKC').toLowerCase(); if (x.length >= 2 && hay.includes(x)) return x; }
    }
    return '';
  }
  // 業種の確認ワード（入力がなければ空＝確認しない）
  function industryWords(cfg) {
    return [...new Set(String(cfg.industryWords || '').split(/[\n,、，\s]+/).map((w) => w.normalize('NFKC').toLowerCase().trim()).filter((w) => w.length >= 2))];
  }
  // キーワードから確認ワードの候補を作る（演算子・地域名・引用符を外す）
  function suggestIndustryWords(keywords) {
    const out = new Set();
    for (const line of String(keywords || '').split(/\n/)) {
      let t = LS.normQuery(line).replace(/(^|\s)-("[^"]*"|\S+)/g, ' ').replace(/(^|\s)(site|inurl|intitle|intext|filetype):\S+/gi, ' ').replace(/"/g, ' ');
      for (const w of t.split(/\s+/)) {
        if (!w || w.length < 2 || /^(OR|AND)$/.test(w) || LS.PREFS.includes(w) || /[都道府県市区町村]$/.test(w) && w.length <= 5) continue;
        // どのサイトにも出てくる一般語は業種の確認にならないので入れない
        if (/^(個人情報|開示|訂正|削除|利用停止|具体的|手続き|お?問い?合わ?せ|問合せ|会社概要|企業情報|アクセス|メール|メールアドレス|電話|電話番号|TEL|FAX|住所|所在地|地図|営業時間|診療時間|予約|ご予約|料金|サイト|ホームページ|公式|求人|採用|情報|一覧|おすすめ|口コミ|評判|ランキング)$/i.test(w)) continue;
        out.add(w);
      }
    }
    return [...out].slice(0, 12);
  }

  const UNIT = { day: [86400000, '日'], week: [7 * 86400000, '週間'], month: [30.44 * 86400000, 'ヶ月'], year: [365.25 * 86400000, '年'] };
  function activeWindow(cfg) {
    if (cfg.activeMode === 'recent') {
      const n = +cfg.activeNum;
      if (!n) return null;
      const [ms, lb] = UNIT[cfg.activeUnit] || UNIT.month;
      return { from: Date.now() - n * ms, to: Date.now() + 2 * 86400000, label: `直近${n}${lb}`, recent: true };
    }
    if (cfg.activeMode === 'range' && (cfg.activeFrom || cfg.activeTo)) {
      const from = cfg.activeFrom ? Date.parse(cfg.activeFrom) : 0;
      const to = cfg.activeTo ? Date.parse(cfg.activeTo) + 86400000 - 1 : Date.now() + 2 * 86400000;
      return { from, to, label: `${cfg.activeFrom || '〜'}〜${cfg.activeTo || '今日'}` };
    }
    return null;
  }

  // ------------------------------------------------------------ 判定（データを読み直さずに何度でも実行できる）
  // 除外の理由（はっきり対象外のもの）
  function hardReasons(site, d, cfg) {
    const r = [];
    if (cfg.excludeOrg !== false) { const o = orgReason(nameOf(site).name || d.name, site.title, d.finalUrl || site.url, nameOf(site).corp || d.corpName, d.operator); if (o) r.push(/公立・公的/.test(o) ? o : `${o}の可能性（事業者ではない）`); }
    if (cfg.japanOnly !== false && FOREIGN_TLD.test(LS.domainKey(d.finalUrl || site.url))) r.push('海外のサイト');
    if (d.closed === 'permanent') r.push('閉業（Googleマップで「閉業」と表示）');
    // 多くの医院・店の名前が並ぶだけでは除外しない（複数院を持つ公式サイトもある）。
    // 同じブランドの「〇〇院」が並ぶならグループの公式サイト。ばらばらの名前が並び、さらに紹介サイトの特徴もあるときだけ除外
    if (cfg.excludeOrg !== false && site.mode !== 'maps' && (d.facilityNames || 0) >= 8 && facilityKind(site, d) === 'listing' && /(一覧|比較|ランキング|おすすめ|口コミ|掲載|検索|まとめ|選)/.test(`${site.title || ''} ${(d.textSample || '').slice(0, 1500)}`)) r.push(`紹介・比較サイトの可能性（ばらばらの医院・店の名前が ${d.facilityNames}件並ぶ）`);
    // 狙う種類（会社・店舗・クリニック）に当てはまるか
    const kinds = (cfg.targetKinds || []).filter((k) => KIND_KEYS.includes(k));
    if (kinds.length && d.kindFix) { if (d.kindFix !== 'any' && !kinds.includes(d.kindFix)) r.push(`狙っている種類ではない（人が「${KIND_DEFAULT[d.kindFix] ? KIND_DEFAULT[d.kindFix].label : d.kindFix}」と確認）`); }
    else if (kinds.length) {
      const kr = kindOf(d, cfg);
      // ほかの種類の特徴がはっきりあるときだけ除外（どれとも決められないときは「要確認」）
      if (kr && kr.best && !kinds.some((k) => kr[k].match)) {
        const defs = kindDefs(cfg);
        const other = kr.best ? `${defs[kr.best].label}の特徴あり: ${kr[kr.best].found.slice(0, 3).join('・')}` : '特徴のことばが少ない';
        r.push(`狙っている種類（${kinds.map((k) => defs[k].label).join('・')}）ではない可能性（${other}）`);
      }
    }
    // 業種の確認: 指定したことばが、名前・タイトル・説明・本文のどこにも出てこない
    const words = industryWords(cfg);
    if (cfg.industryCheck !== false && words.length && d.textSample != null) {
      const hay = `${d.name || ''} ${site.title || ''} ${site.snippet || ''} ${d.textSample}`.normalize('NFKC').toLowerCase();
      if (!industryHit(hay, words)) r.push(`業種が違う可能性（「${words.slice(0, 3).join('」「')}」とその仲間のことばがサイトにない）`);
    }
    if (/営業お断り/.test(d.contactNote || '') && cfg.salesNgMode === 'exclude') r.push('営業お断りの記載あり（設定で除外）');
    if (cfg.purpose === 'phone' && !d.phones.length) r.push('電話番号なし');
    if (cfg.purpose === 'email' && !d.emails.length) r.push('メールアドレスなし');
    if (cfg.purpose === 'contact' && !d.contactUrl && !d.contactNG && !/^(取得失敗|採用|相談窓口|取材)/.test(d.contactType || '')) r.push('問い合わせページなし');
    // 記載がないときの扱い：要確認（初期）・残す・除外。記載がないのか、会社概要が見つからない・開けないのかも分けて書く
    const unk = unknownMode(cfg);
    const range = (v, min, max, label, unit) => {
      const f = (x) => (unit === '年' ? String(x) : (+x).toLocaleString());
      const hasMin = min !== '' && min != null, hasMax = max !== '' && max != null;
      if (!hasMin && !hasMax) return null;
      if (v == null) return unk === 'exclude' ? `${label}の記載なし（${companyPageText(d)}）` : 'unknown';
      if (hasMin && v < +min) return `${label} ${f(v)}${unit}（${f(min)}${unit}より前・未満）`.replace(unit === '年' ? '未満' : 'より前・', '');
      if (hasMax && v > +max) return `${label} ${f(v)}${unit}（${f(max)}${unit}${unit === '年' ? 'より後' : '超'}）`;
      return 'ok';
    };
    const re = range(d.employees, cfg.empMin, cfg.empMax, '従業員数', '名');
    const rc = range(d.capital, cfg.capMin, cfg.capMax, '資本金', '万円');
    const isNg = (x) => x && x !== 'ok' && x !== 'unknown';
    if (cfg.capEmpMode === 'or' && re && rc) {
      // どちらかを満たせばよい：両方とも条件外のときだけ除外
      if (isNg(re) && isNg(rc)) r.push(`${re}・${rc}（どちらも条件外）`);
    } else { if (isNg(re)) r.push(re); if (isNg(rc)) r.push(rc); }
    const rf = range(d.founded, cfg.foundFrom, cfg.foundTo, '設立', '年');
    if (isNg(rf)) r.push(rf);
    const w = activeWindow(cfg);
    if (w) {
      const src = cfg.activeSource || 'site';
      const inW = (x) => { const t = Date.parse(x); return t >= w.from && t <= w.to; };
      const siteDates = d.dates || (d.lastDate ? [d.lastDate] : []);
      const enr = d.enrich && d.enrich.activity;
      let active = false, any = false;
      if (src !== 'search') { if (siteDates.length) any = true; if (siteDates.some(inW)) active = true; }
      if (src !== 'site' && enr) {
        if (enr.hits > 0 || (enr.dates || []).length) any = true;
        if ((enr.dates || []).some(inW)) active = true;
        // Google の期間指定で検索して本人の結果があり、その期間が今の判定期間の内側なら「活動あり」
        if (enr.filtered && enr.hits > 0 && enr.from >= w.from - 2 * 86400000 && enr.to <= w.to + 2 * 86400000) active = true;
      }
      if (!active) {
        // 日付が見つからない・医院や店の古い日付は「要確認」に回す（医院や店はサイトを更新しないことが多い。softReasons で扱う）
        const kr = kindOf(d, cfg);
        const soft = !any || (kr && /clinic|shop/.test(kr.best || ''));
        if (!soft) {
          if (src === 'search') r.push(`ネット上で${w.label}の言及なし`);
          else r.push(w.recent ? `最終更新 ${d.lastDate || (enr && enr.dates && enr.dates[0]) || '-'}（${w.label}に更新なし）` : `${w.label} に更新なし（最終 ${d.lastDate || '-'}）`);
        }
      }
    }
    return r;
  }


  // ================================================================ 項目ごとの確度と「要確認」
  const FREE_MAIL = /(^|\.)(gmail\.com|googlemail\.com|yahoo\.co\.jp|ymail\.ne\.jp|icloud\.com|me\.com|mac\.com|outlook\.(com|jp)|hotmail\.(com|co\.jp)|live\.(jp|com)|msn\.com|docomo\.ne\.jp|ezweb\.ne\.jp|au\.com|softbank\.ne\.jp|i\.softbank\.jp|nifty\.com|ocn\.ne\.jp|biglobe\.ne\.jp|so-net\.ne\.jp|plala\.or\.jp|dion\.ne\.jp|aol\.com|zoho\.com|proton\.me|protonmail\.com)$/i;
  const BOOKING_HOSTS = /(^|\.)(line\.me|lin\.ee|beauty\.hotpepper\.jp|hotpepper\.jp|tabelog\.com|epark\.jp|reserva\.be|airrsv\.net|coubic\.com|select-type\.com|stores\.jp|toreta\.in|ebica\.jp|tablecheck\.com|dentry\.jp|apo-toolboxes\.stransa\.co\.jp|mrso\.jp|byoinnavi\.jp|haisha-yoyaku\.jp|google\.com|forms\.gle|docs\.google\.com|formrun\.com|form\.run|tayori\.com|formzu\.net|ssl\.form-mailer\.jp|form-mailer\.jp|hubspot\.com|jotform\.com|typeform\.com|wix\.com|peraichi\.com|jimdofree\.com|jimdosite\.com|instagram\.com)$/i;
  // 市外局番 → 都道府県（地域がはっきり決まるものだけ）
  const AREA_PREF = [['011', '北海道'], ['022', '宮城県'], ['025', '新潟県'], ['044', '神奈川県'], ['045', '神奈川県'], ['048', '埼玉県'], ['052', '愛知県'], ['075', '京都府'], ['078', '兵庫県'], ['082', '広島県'], ['086', '岡山県'], ['087', '香川県'], ['089', '愛媛県'], ['092', '福岡県'], ['093', '福岡県'], ['096', '熊本県'], ['098', '沖縄県'], ['099', '鹿児島県'], ['03', '東京都'], ['06', '大阪府|兵庫県']];
  const regDomain = (h) => { h = String(h || '').toLowerCase().replace(/^www\./, ''); const p = h.split('.'); return p.length > 2 && /^(co|or|ne|ac|go|lg|ed|gr|ad)$/.test(p[p.length - 2]) && p[p.length - 1] === 'jp' ? p.slice(-3).join('.') : p.slice(-2).join('.'); };
  const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };

  // 名前の決定（人の修正 ＞ 新しい読み取り ＞ 以前のデータを整えたもの）。表示・出力・判定で同じものを使う
  function nameOf(site) {
    const d = site.data || {}, f = site.fix || {};
    if (f.name) return { name: f.name, corp: f.corp != null ? f.corp : (d.corpName || ''), fixed: true };
    let res;
    if (d.nameSrc) {
      res = { name: d.name || site.title || '', corp: d.corpName || '' };
      if (isDept(res.name)) {
        const alt = (d.nameCands || []).map((c) => c.replace(/（[^（]*）$/, '')).find((n) => n && !isDept(n));
        const t = tidyName(site.title || '');
        if (alt) res = { name: alt, corp: d.corpName || '', fallback: true };
        else if (t.name && !isDept(t.name)) res = { name: t.name, corp: d.corpName || t.corp, fallback: true };
      }
    } else {
      const t = tidyName(d.name || site.title || '');
      res = { name: t.name, corp: d.corpName || t.corp, legacy: true };
    }
    if (f.corp != null) res.corp = f.corp;
    return res;
  }

  // メールの種類：代表として営業に使えるか（採用・個人情報窓口・別ドメイン・個人名らしいものは代表にしない）
  const ROLE_LOCAL = /(info|contact|mail|office|clinic|reception|uketsuke|yoyaku|toiawase|otoiawase|support|admin|webmaster|ganka|eye|hospital|hp|center|desk|soumu|jimu|kanri|shop|store|sales|order|customer|service|general|main)/;
  // 打ち間違いの疑いがあるドメイン（推測で直さず、原文のまま要確認にする）
  const MAIL_TYPO = /@(gamil|gmial|gmai|gmil|gnail|gmaill|gmal|gmali)\.com$|@(yahooo|yaho|yahho|yhaoo)\.(co\.jp|com)$|@(hotmial|hotmal|hotmai|homail)\.com$|@(outlok|outloook|outlook)\.(con|co)$|@(icloud|iclould)\.con$|@docomo\.ne\.jo$|\.(con|cpm|cmo|ocm|coom|comu|cojp|nejp|orjp)$/;
  function emailType(m, dom, offDom, ctx) {
    const [loc, host] = String(m).split('@');
    const rd = regDomain(host);
    if (MAIL_TYPO.test(m)) return '誤記の可能性';
    // 載っていた場所の前後の文字（「採用のお問い合わせ」「取材のご依頼」「個人情報の窓口」など）
    const c = String((ctx && ctx.text) || '');
    if (c) {
      if (/採用|求人|応募|エントリー|リクルート/.test(c)) return '採用';
      if (/ハラスメント|内部通報|公益通報|コンプライアンス|苦情/.test(c)) return '相談・通報窓口';
      if (/個人情報/.test(c)) return '個人情報窓口';
      if (/取材|プレス|報道|メディア|広報|掲載/.test(c)) return '広報・研修など';
      if (/制作|ホームページ制作|web制作|デザイン.*(制作|会社)|Produced|Designed|Powered/i.test(c)) return '別ドメイン';
    }
    if (/(recruit|saiyo|saiyou|jinji|kyujin|career|boshu|bosyu|^hr$|^hr[._-]|[a-z][._-]?hr$|^job|nurse-?bosyu)/.test(loc)) return '採用';
    if (/^(privacy|kojin|pmark|personal|kojinjoho|p-mark)/.test(loc)) return '個人情報窓口';
    if (/(harassment|harass|hotline|whistle|koueki|kouekitsuho|naibu|tsuho|tsuuhou|compliance|kujo|kujou|claim|sodan-?madoguchi)/.test(loc)) return '相談・通報窓口';
    if (/^(seminar|press|pr|ir|media|koho|kouhou|kenshu|kenshuu|rinsho|chiken|gakkai)([._-]|$)/.test(loc)) return '広報・研修など';
    // 別ドメイン。ただしプロバイダのメール（○○.ne.jp）と、名前の似たドメイン（ohashi-eye.jp と ohashi-eye.com）は本人のもの
    const label = (x) => String(x || '').split('.')[0].replace(/[^a-z0-9]/g, '');
    const similar = (a, b) => { a = label(a); b = label(b); return a.length >= 4 && b.length >= 4 && (a === b || a.includes(b) || b.includes(a)); };
    if (rd && dom && rd !== dom && rd !== offDom && !FREE_MAIL.test(host)) {
      if (/\.(ne|or)\.jp$/.test(host) && !/\.(go|lg|ac|ed)\.jp$/.test(host)) return '代表（プロバイダのメール）';
      if (similar(rd, dom) || similar(rd, offDom)) return '代表';
      return '別ドメイン';
    }
    // 個人名らしい形（taro.yamada など）も代表には使える。印だけ付ける
    const personal = /^[a-z]{3,10}[._][a-z]{3,12}$/.test(loc) && !ROLE_LOCAL.test(loc);
    return (FREE_MAIL.test(host) ? '代表（フリーメール）' : '代表') + (personal ? '・個人名の可能性' : '');
  }
  // 問い合わせURLの点検（保存済みデータにも使う）。コンタクトレンズ・お知らせ・採用などのページは問い合わせではない
  const CONTACT_OK_SEG = /(^|[\/_\-.])(contact|contacts|contactus|contact-us|inquiry|inquiries|toiawase|otoiawase|mailform|mail-form|form|mail)([\/_\-.]|$)/i;
  const CONTACT_NG_SEG = /(^|\/)(contact[-_]?lens(es)?|contactlens\d*|contact_lens\d*|glasses[^\/]*|recruit[^\/]*|saiyo[^\/]*|news|topics(\.php)?|blog|column|faq|first|information|info|medical|treatment|menu|price|access|privacy|sitemap|cataract|icl|lasik|ope|surgery|archives|category|post|page-\d+)(\/|$|\.)/i;
  const RESERVE_SEG = /(^|[\/_\-.])(reserve|reservation|yoyaku|booking|web-?yoyaku|appointment|resea)([\/_\-.]|$)/i;
  function contactKind(url) {
    if (!url) return '';
    if (LINE_RE.test(url)) return 'LINE';
    // 外部のフォーム（Googleフォーム・formrun・Tayori など）は一般の問い合わせ
    if (/docs\.google\.com\/forms|forms\.gle|formrun|form\.run|tayori\.com|form-mailer|formzu|jotform|typeform|hsforms|hubspot\.com|questant|mailform|cbiz\.ne\.jp|form\.k3r|pro\.form-mailer/i.test(url)) return 'general';
    if (BOOKING_RE.test(url)) return '予約サイト';
    let path = ''; try { path = decodeURIComponent(new URL(url).pathname); } catch (e) { return ''; }
    if (/コンタクト\s*レンズ|contact[\s_\-]*lens|contactlens|ortho-?k|orthokeratology|オルソケラトロジー|glasses|眼鏡|メガネ|recruit|saiyo|採用|求人/i.test(path)) return 'NG';
    let qs = ''; try { qs = new URL(url).search; } catch (e) {}
    if (/[?&](post_type=(news|post|blog|topics|info)|cat|tag)=?/.test(qs) && !/contact|inquiry|toiawase/i.test(qs)) return 'NG';
    if (/[?&](p|page_id)=\d/.test(qs) && (path === '/' || path === '' || /index\.php$/.test(path))) return 'unknown';
    if (/(^|\/)(category|tag|archives?|author|date|\d{4}\/\d{2})(\/|$)/i.test(path)) return 'NG';
    const last = path.replace(/\/+$/, '').split('/').pop() || '';
    if (CONTACT_OK_SEG.test('/' + last) || /問い?合わ?せ|お問合せ/.test(last)) return 'general';
    if (RESERVE_SEG.test('/' + last) || /予約/.test(last)) return 'reserve';
    if (CONTACT_NG_SEG.test(path)) return 'NG';
    if (CONTACT_OK_SEG.test(path) || /問い?合わ?せ/.test(path)) return 'general';
    if (RESERVE_SEG.test(path)) return 'reserve';
    if (path === '/' || path === '') return 'top';
    return 'unknown';
  }

  // 番号の種類（先頭と桁数で1つに決める。0800 は携帯ではなくフリーダイヤル）
  function lineKind(d) {
    d = String(d || '').replace(/\D/g, '');
    if (/^0120\d{6}$/.test(d) || /^0800\d{7}$/.test(d)) return 'フリーダイヤル';
    if (/^0570\d{6}$/.test(d)) return 'ナビダイヤル';
    if (/^050\d{8}$/.test(d)) return 'IP電話';
    if (/^0[789]0\d{8}$/.test(d)) return '携帯';
    return '';
  }

  // 保存済みのデータも、表示・判定・出力の前に整える（電話は番号だけ・見本や打ち間違いのメールを外す・住所のゴミ・先の日付）
  const cleanCache = new WeakMap();
  function cleaned(d) {
    if (!d || !d.ok) return d;
    // 名前での追加検索などで中身が後から増えるので、中身が変わったら作り直す
    const en = d.enrich || {};
    const sig = JSON.stringify([d.phones, d.phoneDetails, d.emails, d.emailCtx, d.address, d.dates, d.lastDate, d.contactUrl, d.contactType, d.contactStatus, d.contactText, d.contactNote, d.hasForm, d.contactLog && d.contactLog.length, d.enriched, Object.keys(en.done || {}), ((en.activity || {}).dates || []).length, d.finalUrl, d.officialUrl]);
    const hit = cleanCache.get(d);
    if (hit && hit.sig === sig) return hit.e;
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const e = Object.assign({}, d);
    const ph = [];
    for (const x of d.phones || []) { const v = cleanPhone(x); if (v && !ph.some((y) => y.replace(/\D/g, '') === v.replace(/\D/g, ''))) ph.push(v); }
    e.phones = ph;
    // 電話：番号だけにし、用途（予約専用など）は「電話の種類」に分ける
    const phoneUse = (raw) => { const t = String(raw || '').normalize('NFKC'); const m = t.match(USE_RE); return m ? `${(m[1] || '').replace(/\s+/g, '').replace(/^ご/, '')}専用` : /代表/.test(t) ? '代表' : ''; };
    const det = (d.phoneDetails || [])[0] || '';
    const tags = (det.match(/（([^（）]*)）\s*$/) || [])[1] || '';
    const p0 = String((d.phones || [])[0] || '').replace(/\D/g, '');
    e.phoneType = [...new Set([phoneUse((d.phones || [])[0]), ...tags.split('・'), lineKind(p0)].filter(Boolean))].join('・');
    // メール：種類を付け、代表として使えるものを先頭に
    const dom = regDomain(hostOf(d.finalUrl || '')), offDom = regDomain(hostOf(d.officialUrl || ''));
    const typed = cleanEmails(d.emails).map((m) => ({ m, type: emailType(m, dom, offDom, (d.emailCtx || {})[m]) }));
    typed.sort((a, b) => (/^代表/.test(b.type) ? 1 : 0) - (/^代表/.test(a.type) ? 1 : 0));
    e.emailTyped = typed;
    e.emails = typed.map((x) => x.m);
    e.emailMain = (typed.find((x) => /^代表/.test(x.type)) || {}).m || '';
    e.address = cleanAddress(d.address);
    // 問い合わせ：ページを開いて確かめた結果（v4.4 以降の contactStatus）があればそれを使い、URLの文字では上書きしない。
    // URLの文字での判定は、確かめていない前の版のデータだけに使う
    e.changes = [];
    const verified = !!d.contactStatus;
    let ck = d.contactUrl && !verified ? contactKind(d.contactUrl) : '';
    // リンクの文字が「お問い合わせ」だったもの（Wix の /blank-1 など）は、URLに語がなくても問い合わせページ
    if ((ck === 'unknown' || ck === 'top') && (d.contactText ? CONTACT_WORD.test(d.contactText) : d.hasForm)) ck = 'general';
    if (ck === 'NG') { e.contactNG = d.contactUrl; e.contactUrl = ''; e.contactType = ''; e.hasForm = false; e.changes.push({ field: '問い合わせ', before: d.contactUrl, after: '', why: '前の版のデータ：URLが問い合わせ以外のページ（コンタクトレンズ・お知らせなど）' }); }
    else if (ck === 'unknown' || ck === 'top') e.contactUnsure = true;
    else if (ck === 'reserve') e.contactType = '予約ページ';
    else if (ck === 'LINE') e.contactType = 'LINE';
    else if (ck === '予約サイト') e.contactType = '予約サイト';
    else if (ck === 'general' && (d.contactType === '予約サイト' || FORM_SERVICES.test(d.contactUrl || ''))) { e.contactType = 'フォーム（外部）'; e.hasForm = true; }
    if (!verified && d.contactType && e.contactType !== d.contactType) e.changes.push({ field: '問い合わせの種類', before: d.contactType, after: e.contactType, why: '前の版のデータ：URLから種類を判定' });
    if ((d.phones || [])[0] && (d.phones || [])[0] !== e.phones[0]) e.changes.push({ field: '電話', before: d.phones[0], after: e.phones[0] || '', why: '番号以外の文字・見本の番号を外した' });
    if (d.address && d.address !== e.address) e.changes.push({ field: '所在地', before: d.address, after: e.address, why: '住所以外の文字（URL・電話・案内）を外した' });
    if (e.emailMain !== ((d.emails || [])[0] || '')) e.changes.push({ field: 'メール', before: (d.emails || [])[0] || '', after: e.emailMain, why: `代表として使えるものを選んだ（${(typed.find((x) => x.m === (d.emails || [])[0]) || {}).type || '形式が不正'}）` });
    e.dates = (d.dates || []).filter((t) => t <= today);
    e.lastDate = e.dates[0] || (d.lastDate && d.lastDate <= today ? d.lastDate : '');
    cleanCache.set(d, { sig, e });
    return e;
  }

  // 人の修正を反映したデータ
  function effective(site) {
    const d = cleaned(site.data);
    if (!d || !site.fix) return d;
    const f = site.fix, e = Object.assign({}, d);
    const n = nameOf(site); e.name = n.name; e.corpName = n.corp;
    if (f.phone != null) { e.phones = f.phone ? [f.phone] : []; e.phoneSure = f.phone ? '確認済み' : ''; }
    if (f.email != null) e.emails = f.email ? f.email.split(/[\s,、／/]+/).filter(Boolean) : [];
    if (f.contact != null) { e.contactUrl = f.contact; e.contactType = f.contact ? (d.contactType || 'ページ') : ''; }
    if (f.kind) e.kindFix = f.kind;
    return e;
  }

  // 項目ごとの確度（高・中・低・確認済み）と、その理由
  function fieldConf(site, cfg) {
    const d = effective(site) || {}, f = site.fix || {};
    const out = {};
    const host = hostOf(d.finalUrl || site.url), dom = regDomain(host), offDom = regDomain(hostOf(d.officialUrl || ''));
    // 名前
    const n = nameOf(site);
    if (n.fixed) out.name = { conf: '確認済み', why: '' };
    else if (!n.name) out.name = { conf: '低', why: '名前が取れていない' };
    else if (isDept(n.name)) out.name = { conf: '低', why: `「${n.name}」は診療科目・メニュー名の可能性` };
    else if (!SUFFIX_END.test(n.name) && (/(法人|グループ|会|財団|ホールディングス|HD)$/i.test(n.name) || nameIssue(n.name) === '法人名だけ')) out.name = { conf: '低', why: `「${n.name}」は法人・グループの名前（どの院か分からない）` };
    else if (nameIssue(n.name)) out.name = { conf: '低', why: `「${n.name}」は名前として不自然（${nameIssue(n.name)}）` };
    else if (n.legacy) out.name = { conf: '中', why: '以前のデータ（タイトルを整えた名前）' };
    else {
      const src = d.nameSrc || '', sc = d.nameScore, sup = d.nameSupport || 1, ids = d.nameIdSupport;
      if (ids == null) { // 以前のデータ
        if (/会社概要の表|構造化データ|Googleマップ/.test(src) || sup >= 2) out.name = { conf: '中', why: '' };
        else out.name = { conf: '低', why: `名前の裏付けが少ない（以前のデータ・${src || '取得元不明'}）。「全件を確認し直す」で新しい基準で決め直せます` };
      } else if (/会社概要の表|構造化データ|Googleマップ/.test(src) || ids >= 2) out.name = { conf: '高', why: '' };
      else if (ids >= 1 && sup >= 2) out.name = { conf: '中', why: '' };
      else if (ids === 0) out.name = { conf: '低', why: `サイト自身の名前（タイトル・ロゴ・住所の前など）に出てこない名前（${src}だけ）。紹介・求人サイトの掲載名の可能性` };
      else out.name = { conf: '低', why: `名前の裏付けが1か所だけ（${src}${sc != null ? '・' + sc + '点' : ''}）` };
      if (n.fallback) out.name = { conf: '低', why: '自動で選んだ名前が診療科目・メニュー名だったため候補から選び直した' };
    }
    // 電話
    const ph = d.phones || [];
    if (!ph.length) out.phone = { conf: '', why: '' };
    else if (f.phone) out.phone = { conf: '確認済み', why: '' };
    else {
      let conf = d.phoneSure || '中', why = '';
      if (ph.length >= 4 && conf !== '高') { conf = '低'; why = `電話番号の候補が ${ph.length} 件あり、代表番号を決めきれない`; }
      const pref = (String(d.address || '').match(/(北海道|東京都|京都府|大阪府|[^\s\d〒]{2,3}県)/) || [])[1];
      const digits = String(ph[0]).replace(/\D/g, '');
      const ap = !/^0(120|800|570|50|[789]0)/.test(digits) && AREA_PREF.find(([c]) => digits.startsWith(c));
      if (pref && ap && !new RegExp(`^(${ap[1]})$`).test(pref)) { conf = '低'; why = `市外局番（${ap[0]}＝${ap[1].replace('|', '・')}）と所在地（${pref}）が合わない`; }
      if ((d.enriched || []).includes('電話') && conf === '高') conf = '中';
      out.phone = { conf, why };
    }
    // メール
    const em = d.emails || [];
    if (!em.length) out.email = { conf: '', why: '' };
    else if (f.email) out.email = { conf: '確認済み', why: '' };
    else {
      const ed = regDomain(String(em[0]).split('@')[1] || '');
      if (ed && (ed === dom || ed === offDom)) out.email = { conf: '高', why: '' };
      else if (FREE_MAIL.test(ed)) out.email = { conf: '中', why: '' };
      else if (site.mode === 'page' || d.source) out.email = { conf: '中', why: '' };
      else out.email = { conf: '低', why: `メールのドメイン（${ed}）がサイト（${dom}）と違う（制作会社・別会社の可能性）` };
      if ((d.enriched || []).includes('メール') && out.email.conf === '高') out.email = { conf: '中', why: '' };
    }
    // 問い合わせ
    if (!d.contactUrl) out.contact = { conf: '', why: '' };
    else if (f.contact) out.contact = { conf: '確認済み', why: '' };
    else {
      const ch = hostOf(d.contactUrl), cd = regDomain(ch);
      if (d.contactType === 'フォーム' && (cd === dom || cd === offDom)) out.contact = { conf: '高', why: '' };
      else if (cd === dom || cd === offDom || BOOKING_HOSTS.test(ch)) out.contact = { conf: '中', why: '' };
      else out.contact = { conf: '低', why: `問い合わせ先が別のサイト（${ch}）` };
    }
    // 種類
    const kinds = (cfg.targetKinds || []).filter((k) => KIND_KEYS.includes(k));
    if (d.kindFix) out.kind = { conf: '確認済み', why: '' };
    else {
      const kr = kindOf(d, cfg);
      if (!kr) out.kind = { conf: '', why: '' };
      else if (!kr.best) out.kind = { conf: '低', why: '会社・店舗・医院のどれとも決められない（特徴のことばが少ない）' };
      else out.kind = { conf: kr.fromCategory || kr[kr.best].score >= 8 ? '高' : '中', why: '' };
      if (kinds.length && kr && kr.best && !kinds.some((k) => kr[k].match)) out.kind.conf = '低';
    }
    return out;
  }

  // 一覧の中の重複。表全体から1回だけ作る
  // ・同じ電話番号で、名前か市区町村が同じ → 同じ施設
  // ・同じ名前で、市区町村かドメインが同じ（または片方に電話・住所がない） → 同じ施設
  // ・同じ名前でも電話も市区町村も違う → 別の施設（チェーン・同名の別医院）
  // 残す行は「本サイトのドメイン・項目が多い」もの。消える行の項目は残す行に足して出力する
  const LP_HOST = /(jimdo|jimdofree|jimdosite|peraichi|wixsite|wix\.com|netlify|github\.io|studio\.site|webnode|crayonsite|goope|hp\.peraichi|ameblo|fc2|blogspot|wordpress\.com|lit\.link|linktr\.ee|instagram|facebook|line\.me)/i;
  function cityOf(addr) {
    const t = String(addr || '').normalize('NFKC').replace(/\s+/g, '');
    const m = t.match(new RegExp('(' + PREF_ALL + ')?(.{1,6}?[市区郡町村])'));
    return m ? (m[2] || '') : '';
  }
  function dupIndex(sites, cfg) {
    const norm2 = (t) => String(t || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    const rows = [];
    sites.forEach((s, i) => {
      const d = effective(s);
      if (!d || !d.ok || hardReasons(s, d, cfg).length || (s.fix && s.fix.verdict === 'ng')) return;
      const p = String((d.phones || [])[0] || '').replace(/\D/g, '');
      const host = hostOf(d.finalUrl || s.url);
      const filled = ['phones', 'emails'].filter((k) => (d[k] || []).length).length + (d.contactUrl ? 1 : 0) + (d.address ? 1 : 0);
      const score = filled * 2 + (LP_HOST.test(host) ? -5 : 0) + (s.fix && s.fix.verdict === 'ok' ? 20 : 0) - i * 1e-6;
      rows.push({ s, i, d, p: p && !/^0(120|800|570)/.test(p) ? p : '', nm: norm2(nameOf(s).name), city: cityOf(d.address), dom: LP_HOST.test(host) ? host : regDomain(host), lp: LP_HOST.test(host), score });
    });
    const parent = new Map(rows.map((r) => [r.s.key, r.s.key]));
    const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
    const join = (a, b) => { const x = find(a), y = find(b); if (x !== y) parent.set(y, x); };
    const review = new Map();
    const byP = new Map(), byN = new Map(), byD = new Map();
    for (const r of rows) {
      if (r.p) { if (!byP.has(r.p)) byP.set(r.p, []); byP.get(r.p).push(r); }
      if (r.nm.length >= 3) { if (!byN.has(r.nm)) byN.set(r.nm, []); byN.get(r.nm).push(r); }
      if (r.dom) { if (!byD.has(r.dom)) byD.set(r.dom, []); byD.get(r.dom).push(r); }
    }
    for (const g of byP.values()) for (let i = 1; i < g.length; i++) for (let j = 0; j < i; j++) {
      const a = g[j], b = g[i];
      if (a.nm === b.nm || !a.city || !b.city || a.city === b.city || !a.nm || !b.nm || a.dom === b.dom) join(a.s.key, b.s.key);
      else review.set(b.s.key, `同じ電話番号（${b.p}）で名前・所在地が違う行がある（${nameOf(a.s).name}）`);
    }
    for (const g of byN.values()) for (let i = 1; i < g.length; i++) for (let j = 0; j < i; j++) {
      const a = g[j], b = g[i];
      // 市区町村が両方わかっていて違う → 同じ名前の別の施設（チェーン・同名の医院）。それ以外は同じ施設
      const otherPlace = a.city && b.city && a.city !== b.city;
      const otherPhone = a.p && b.p && a.p !== b.p;
      if (!otherPhone && (!otherPlace || (a.dom === b.dom && !a.lp))) join(a.s.key, b.s.key);
    }
    // 同じサイト（同じドメイン）で名前が同じか空 → 同じ施設
    for (const g of byD.values()) for (let i = 1; i < g.length; i++) { const a = g[0], b = g[i]; if (!a.lp && (a.nm === b.nm || !a.nm || !b.nm) && (!a.p || !b.p || a.p === b.p)) join(a.s.key, b.s.key); }
    const groups = new Map();
    for (const r of rows) { const k = find(r.s.key); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const loser = new Map(), members = new Map();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      g.sort((a, b) => b.score - a.score);
      const keep = g[0];
      members.set(keep.s.key, g.slice(1).map((r) => r.s));
      for (const r of g.slice(1)) loser.set(r.s.key, { keep: keep.s.key, why: r.p && r.p === keep.p ? `同じ電話番号: ${r.p}` : r.nm === keep.nm ? '同じ名前・同じ地域' : '同じサイト', keepName: nameOf(keep.s).name, keepUrl: keep.d.finalUrl || keep.s.url });
    }
    return { loser, members, review, norm2 };
  }
  // 重複で消える行の項目を、残す行の空いている項目に足す（出力用）
  function mergedOf(site, dup) {
    const d = effective(site);
    const ms = dup && dup.members && dup.members.get(site.key);
    if (!d || !ms || !ms.length) return d;
    const e = Object.assign({}, d), from = [];
    for (const m of ms) {
      const o = effective(m); if (!o) continue;
      if (!(e.phones || []).length && (o.phones || []).length) { e.phones = o.phones; e.phoneType = o.phoneType; from.push('電話'); }
      if (!e.emailMain && o.emailMain) { e.emails = [o.emailMain].concat(e.emails || []); e.emailTyped = [{ m: o.emailMain, type: '代表' }].concat(e.emailTyped || []); e.emailMain = o.emailMain; from.push('メール'); }
      if (!e.contactUrl && o.contactUrl) { e.contactUrl = o.contactUrl; e.contactType = o.contactType; from.push('問い合わせ'); }
      if (!e.address && o.address) { e.address = o.address; from.push('住所'); }
    }
    if (from.length) e.mergedFrom = [...new Set(from)];
    return e;
  }

  // 並んでいる施設名が、同じブランドの院・店（チェーンの公式サイト）か、ばらばら（紹介サイト）か
  function facilityKind(site, d) {
    const list = d.facilityList || [];
    if (list.length < 5) return (d.facilityNames || 0) >= 8 ? 'unknown' : '';
    const norm3 = (t) => String(t).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    const heads = {};
    for (const t of list) { const h = norm3(t).slice(0, 3); heads[h] = (heads[h] || 0) + 1; }
    const top = Math.max(...Object.values(heads));
    const brand = norm3(nameOf(site).name || d.name || '').replace(/(院|店|本院|本店)$/, '').slice(0, 3);
    const sameBrand = list.filter((t) => brand && norm3(t).includes(brand)).length;
    if (top / list.length >= 0.5 || sameBrand / list.length >= 0.5) return 'chain';
    return 'listing';
  }
  // 「要確認」に回す理由（除外するほどではないが、人が見たほうがよいもの）
  const PREF_ALL = '北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県';
  const PREF_FIND = new RegExp('(' + PREF_ALL + ')');
  const PREF_SHORT = new RegExp('(^|[\\s　])(' + PREF_ALL.split('|').map((p) => p === '北海道' ? p : p.replace(/[都府県]$/, '')).join('|') + ')([\\s　]|$)');
  function prefOfQuery(q) {
    const t = String(q || '').normalize('NFKC');
    const m = t.match(PREF_FIND); if (m) return m[1];
    const s2 = t.match(PREF_SHORT); if (!s2) return '';
    const hit = PREF_ALL.split('|').find((p) => p === s2[2] || p.replace(/[都府県]$/, '') === s2[2]);
    return hit || '';
  }
  function unknownMode(cfg) { return cfg.unknownMode || (cfg.keepUnknown ? 'keep' : 'review'); }
  function companyPageText(d) { return d.companyPage === '確認済み' ? '会社概要を確認したが記載なし' : d.companyPage === '開けなかった' ? '会社概要のページを開けなかった' : d.companyPage === '未発見' ? '会社概要のページが見つからない' : '記載が見つからない'; }
  function softReasons(site, d, cfg) {
    const out = [];
    if (cfg.excludeOrg !== false && site.mode !== 'maps' && (d.facilityNames || 0) >= 8 && facilityKind(site, d) !== 'chain' && !hardReasons(site, d, cfg).some((x) => /紹介・比較/.test(x))) out.push({ code: 'kind', label: '種類', text: `多くの医院・店の名前が並ぶサイト（${d.facilityNames}件。紹介サイトかグループの公式サイトか確認）` });
    // 営業お断りの記載（初期は要確認。設定で「一致に残す」「除外する」も選べる）
    if (/営業お断り/.test(d.contactNote || '') && (cfg.salesNgMode || 'review') === 'review') out.push({ code: 'salesng', label: '営業お断り', text: '問い合わせページに「営業目的のご連絡はご遠慮ください」などの記載あり' });
    // 従業員数・資本金・設立の記載がない（初期は要確認。除外にするか残すかは設定で選べる）
    if (unknownMode(cfg) === 'review') {
      const has = (a, b) => (a !== '' && a != null) || (b !== '' && b != null);
      const miss = [];
      const wantE = has(cfg.empMin, cfg.empMax), wantC = has(cfg.capMin, cfg.capMax);
      if (wantE && d.employees == null) miss.push('従業員数');
      if (wantC && d.capital == null) miss.push('資本金');
      // どちらかでよい設定で、片方が条件内なら要確認にしない
      const eOk = wantE && d.employees != null && !(cfg.empMin !== '' && cfg.empMin != null && d.employees < +cfg.empMin) && !(cfg.empMax !== '' && cfg.empMax != null && d.employees > +cfg.empMax);
      const cOk = wantC && d.capital != null && !(cfg.capMin !== '' && cfg.capMin != null && d.capital < +cfg.capMin) && !(cfg.capMax !== '' && cfg.capMax != null && d.capital > +cfg.capMax);
      if (cfg.capEmpMode === 'or' && (eOk || cOk)) miss.length = 0;
      if (has(cfg.foundFrom, cfg.foundTo) && d.founded == null) miss.push('設立');
      if (miss.length) out.push({ code: 'size', label: '規模', text: `${miss.join('・')}の記載なし（${companyPageText(d)}）` });
    }
    const nm = nameOf(site).name || '';
    // 活動：日付が見つからない・医院や店の日付が古い
    const w = activeWindow(cfg);
    if (w) {
      const src = cfg.activeSource || 'site';
      const inW = (x) => { const t = Date.parse(x); return t >= w.from && t <= w.to; };
      const siteDates = d.dates || (d.lastDate ? [d.lastDate] : []);
      const enr = d.enrich && d.enrich.activity;
      let active = false, any = false;
      if (src !== 'search') { if (siteDates.length) any = true; if (siteDates.some(inW)) active = true; }
      if (src !== 'site' && enr) { if (enr.hits > 0 || (enr.dates || []).length) any = true; if ((enr.dates || []).some(inW)) active = true; if (enr.filtered && enr.hits > 0 && enr.from >= w.from - 2 * 86400000 && enr.to <= w.to + 2 * 86400000) active = true; }
      if (!active) {
        if (!any) { if (!cfg.keepNoDate) out.push({ code: 'date', label: '活動', text: src === 'search' && !enr ? '名前検索が未実行（活動を判定できない）' : '更新日が見つからない（医院・店はサイトを更新しないことが多い）' }); }
        else { const kr = kindOf(d, cfg); if (kr && /clinic|shop/.test(kr.best || '')) out.push({ code: 'date', label: '活動', text: `最終更新 ${d.updated || d.lastDate || '-'}（${w.label}に更新なし。医院・店はサイトの更新が少ないため要確認）` }); }
      }
    }
    // 民間の総合病院（医院を狙っているとき。名前に業種のことばがある専門病院は残す）
    const kinds = cfg.targetKinds || [];
    if (kinds.includes('clinic') && cfg.excludeOrg !== false && /(病院|医療センター|メディカルセンター)/.test(nm) && !/(動物病院|クリニック|医院)/.test(nm)) {
      const words = industryWords(cfg);
      const nn = nm.normalize('NFKC').toLowerCase();
      if (!words.length || !words.some((x) => nn.includes(x))) out.push({ code: 'kind', label: '種類', text: `総合病院の可能性（「${nm}」。医院・クリニックではない）` });
    }
    // 地域：検索した都道府県と所在地が違う
    const qp = prefOfQuery(site.query), ap = (String(d.address || '').normalize('NFKC').match(PREF_FIND) || [])[1];
    if (qp && ap && qp !== ap && site.mode !== 'page') out.push({ code: 'area', label: '地域', text: `検索した地域（${qp}）と所在地（${ap}）が違う` });
    // メール：代表として使えるアドレスがない（採用用・個人情報窓口だけなど）
    if (cfg.purpose === 'email' && (d.emails || []).length && !d.emailMain) {
      const t = (d.emailTyped || []).map((x) => x.type);
      out.push({ code: 'email', label: 'メール', text: `代表として使えるメールがない（${[...new Set(t)].join('・') || '種類不明'}だけ）` });
    }
    // 問い合わせ：保存済みのURLが問い合わせページではなかった・予約やLINEだけ
    if (d.contactNG) out.push({ code: 'contact', label: '問い合わせ', text: `問い合わせURLが問い合わせページではない（${d.contactNG}）。外しました` });
    if (cfg.purpose === 'contact' && !(site.fix && site.fix.contact)) {
      const t = d.contactType || '';
      if (!d.contactUrl && t === '取得失敗') out.push({ code: 'contact', label: '問い合わせ', text: '問い合わせページを開けなかった（時間をおいて再確認）' });
      else if (!d.contactUrl && /^(採用|相談窓口|取材)/.test(t)) out.push({ code: 'contact', label: '問い合わせ', text: `一般の問い合わせ先がない（${t}）` });
      else if (d.contactUrl && /^(問い合わせページのみ|ページ|メールのみ)$/.test(t)) out.push({ code: 'contact', label: '問い合わせ', text: `入力フォームを確認できない（${t === 'ページ' ? '前の版で集めた行' : t}）` });
    }
    if (cfg.purpose === 'contact' && d.contactUrl && d.contactUnsure && !(site.fix && site.fix.contact)) out.push({ code: 'contact', label: '問い合わせ', text: `問い合わせページか分からない（URLに問い合わせの語がない: ${d.contactUrl}）` });
    if (cfg.purpose === 'contact' && d.contactUrl && /予約|LINE/.test(d.contactType || '')) out.push({ code: 'contact', label: '問い合わせ', text: `問い合わせが${d.contactType}だけ（営業の連絡に使えるか確認）` });
    // 電話：代表番号が専用番号だけ
    if (cfg.purpose === 'phone' && (d.phones || []).length && /(コンタクト|健診|検診|ドック|採用|求人)専用/.test(d.phoneType || '')) out.push({ code: 'phone', label: '電話', text: `電話番号が${d.phoneType}の番号` });
    return out;
  }

  // 判定：一致 ／ 要確認 ／ 除外
  // ctx.dup を渡すと、一覧の中の重複も見る
  function judge(site, cfg, ctx) {
    const raw = site.data;
    if (!raw) return { state: 'wait', reasons: [], issues: [] };
    const f = site.fix || {};
    if (f.verdict === 'ng') return { state: 'ng', reasons: ['人が対象外にした' + (f.note ? `（${f.note}）` : '')], issues: [] };
    if (!raw.ok && f.verdict !== 'ok') {
      // 一時的なもの（タイムアウト・混雑・サーバーの不調・アクセス制限）は「再確認待ち」として要確認に残す。
      // ページがない（404・410）・ドメインがない は除外
      const err = String(raw.error || '');
      const retry = /タイムアウト|HTTP (408|425|429|5\d\d)|HTTP 40[13]|通信|Failed to fetch|NetworkError|取得できません/.test(err) && !/ERR_NAME_NOT_RESOLVED|HTTP 40[4]|HTTP 410/.test(err);
      if (retry) return { state: 'review', reasons: [`再確認待ち：サイトを開けなかった（${err}）`], issues: [{ code: 'retry', label: '再確認待ち', text: `サイトを開けなかった（${err}）。時間をおいて「開けなかった行を確認し直す」` }] };
      return { state: 'ng', reasons: ['サイトにアクセスできません（' + err + '）'], issues: [] };
    }
    const d = effective(site);
    const hard = raw.ok ? hardReasons(site, d, cfg) : [];
    if (f.verdict === 'ok') return { state: 'ok', reasons: ['人が確認済み'], issues: [], conf: raw.ok ? fieldConf(site, cfg) : {} };
    // 一覧の中の重複（項目が多い・本サイトの行を残す）
    if (ctx && ctx.dup && !hard.length) {
      const l = ctx.dup.loser && ctx.dup.loser.get(site.key);
      if (l) hard.push(`重複（${l.why}。残す行: ${l.keepName || l.keepUrl}）`);
    }
    if (hard.length) return { state: 'ng', reasons: hard, issues: [] };
    const conf = fieldConf(site, cfg);
    const issues = [];
    const add = (code, label, c) => { if (c && c.conf === '低') issues.push({ code, label, text: c.why || `${label}の確度が低い` }); };
    add('name', '名前', conf.name);
    if (cfg.purpose === 'phone') add('phone', '電話', conf.phone);
    if (cfg.purpose === 'email') add('email', 'メール', conf.email);
    if (cfg.purpose === 'contact') add('contact', '問い合わせ', conf.contact);
    if ((cfg.targetKinds || []).length) add('kind', '種類', conf.kind);
    if (d.closed === 'temporary') issues.push({ code: 'other', label: 'その他', text: '臨時休業中（Googleマップ）' });
    for (const x of softReasons(site, d, cfg)) issues.push(x);
    if (ctx && ctx.dup && ctx.dup.review && ctx.dup.review.get(site.key)) issues.push({ code: 'dup', label: '重複', text: ctx.dup.review.get(site.key) });
    return issues.length ? { state: 'review', reasons: issues.map((x) => x.text), issues, conf } : { state: 'ok', reasons: [], issues: [], conf };
  }

  return { _findEmails: findEmails, tidyName, orgReason, industryWords, industryHit, suggestIndustryWords, kindOf, KIND_DEFAULT, KIND_KEYS, isDept, nameIssue, _bestContact: bestContact, _contactCandidates: contactCandidates, _judgeForms: judgeForms, _findContact: (o) => findContact(o), cleanPhone, cleanAddress, cleanEmails, nameOf, effective, mergedOf, softReasons, contactKind, emailType, publicMed, prefOfQuery, fieldConf, dupIndex, catKind, _companyName: companyName, inspect, setHostInterval, fetch: politeFetch, judge, parse, parseCapital, parseEmployees, parseYear, findDates, findPhones, activeWindow };
})();
