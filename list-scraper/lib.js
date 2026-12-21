// 共通ライブラリ（background / 検索タブ / ツール画面で共有）
/* eslint-disable no-unused-vars */
var LS = (function () {
  const PREFS = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
    '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
    '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];

  const REGIONS = {
    '北海道・東北': PREFS.slice(0, 7), '関東': PREFS.slice(7, 14), '中部': PREFS.slice(14, 23),
    '近畿': PREFS.slice(23, 30), '中国': PREFS.slice(30, 35), '四国': PREFS.slice(35, 39), '九州・沖縄': PREFS.slice(39),
  };

  // 用途ごとに自動で組み合わせる補助語
  const PURPOSE_EXTRAS = {
    phone: ['会社概要', '企業情報'],
    email: ['会社概要 メール', 'お問い合わせ メール'],
    contact: ['お問い合わせ', 'お問い合わせフォーム'],
  };

  // 狙う対象ごとの補助語（クリニック・店舗に「会社概要」を付けると、会社・求人サイトばかり出るため）
  const KIND_EXTRAS = {
    clinic: { phone: ['診療時間', '院長'], email: ['診療時間 メール', 'お問い合わせ メール'], contact: ['診療時間 お問い合わせ', 'お問い合わせフォーム'] },
    shop: { phone: ['営業時間', '店舗情報'], email: ['営業時間 メール', 'お問い合わせ メール'], contact: ['営業時間 お問い合わせ', 'お問い合わせフォーム'] },
  };
  // 検索の重点：母数重視（補助語なし）・問い合わせ重視・会社情報重視・おまかせ（用途と狙う対象から決める）
  const FOCUS_EXTRAS = { wide: [], contact: ['お問い合わせ', '見積依頼'], company: ['会社概要', '資本金'] };
  function extrasFor(cfg) {
    if (cfg.searchFocus && cfg.searchFocus !== 'auto' && FOCUS_EXTRAS[cfg.searchFocus]) return FOCUS_EXTRAS[cfg.searchFocus].slice();
    const k = (cfg.targetKinds || []);
    const pick = k.includes('company') || !k.length ? null : k.includes('clinic') ? 'clinic' : k.includes('shop') ? 'shop' : null;
    return ((pick ? KIND_EXTRAS[pick] : PURPOSE_EXTRAS)[cfg.purpose] || []).slice();
  }

  const DEFAULT_EXCLUDES = [
    'wikipedia.org', 'youtube.com', 'twitter.com', 'x.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'tiktok.com', 'line.me',
    'amazon.co.jp', 'amazon.com', 'rakuten.co.jp', 'yahoo.co.jp', 'google.com', 'google.co.jp', 'bing.com', 'goo.ne.jp', 'msn.com',
    'indeed.com', 'townwork.net', 'mynavi.jp', 'rikunabi.com', 'doda.jp', 'en-japan.com', 'baitoru.com', 'hellowork.mhlw.go.jp', 'type.jp', 'green-japan.com', 'wantedly.com', 'openwork.jp', 'jobtalk.jp', 'kyujinbox.com', 'stanby.com',
    'note.com', 'ameblo.jp', 'hatenablog.com', 'hatena.ne.jp', 'livedoor.jp', 'fc2.com', 'qiita.com', 'zenn.dev',
    'prtimes.jp', 'nikkei.com', 'itmedia.co.jp', 'tabelog.com', 'hotpepper.jp', 'retty.me', 'itp.ne.jp', 'ekiten.jp', 'mapion.co.jp', 'navitime.co.jp',
    'baseconnect.in', 'houjin.jp', 'houjin-bangou.nta.go.jp', 'salesnow.jp', 'musubu.in', 'imitsu.jp', 'biz.ne.jp', 'minkabu.jp', 'kabutan.jp', 'irbank.net',
    '.go.jp', '.lg.jp', '.ac.jp', '.ed.jp',
  ];

  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => Math.round(ms * (0.8 + Math.random() * 0.4));
  const lines = (s) => (s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

  function domainKey(url) {
    try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; }
  }
  function siteKey(url, mode) {
    if (mode === 'page') { try { const u = new URL(url); u.hash = ''; return u.href; } catch (e) { return url; } }
    return domainKey(url);
  }
  function isExcluded(host, list) {
    host = (host || '').replace(/^www\./, '').toLowerCase();
    return list.some((d) => {
      d = d.trim().toLowerCase();
      if (!d) return false;
      if (d.startsWith('.')) return host.endsWith(d);
      return host === d || host.endsWith('.' + d);
    });
  }

  // 全角の引用符・空白などを Google が理解できる形に直す
  function normQuery(q) {
    let t = (q || '')
      .replace(/[“”″„‟〝〞＂]/g, '"')
      .replace(/[‐－−―]/g, '-')
      .replace(/　/g, ' ')
      .replace(/"((?:site|inurl|intitle|intext|allintitle|filetype):[^\s"]+)"/gi, '$1') // "site:xxx" → site:xxx
      .replace(/(^|\s)"(site:|inurl:|intitle:|intext:|allintitle:|filetype:)/gi, '$1$2') // "site:… のように演算子の直前の " は外す（全体が1つのフレーズになって0件になるため）
      .replace(/site:\s*https?:\/\//gi, 'site:')
      .replace(/(site:[^\s/"]+)\/(?=[\s"]|$)/gi, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    // " の数が奇数なら、余分な1つを外す（先頭 → 末尾 → 最後の1つの順）
    if (((t.match(/"/g) || []).length) % 2 === 1) {
      if (t.startsWith('"')) t = t.slice(1);
      else if (t.endsWith('"')) t = t.slice(0, -1);
      else { const i = t.lastIndexOf('"'); t = t.slice(0, i) + t.slice(i + 1); }
      t = t.replace(/\s+/g, ' ').trim();
    }
    return t;
  }
  // site: / - / " / OR などの検索演算子を含む行は、書かれたとおりに検索する
  const OPERATOR_RE = /(^|\s)(site:|inurl:|intitle:|intext:|allintitle:|filetype:|related:|-\S)|\sOR\s|"/i;
  const hasOperators = (q) => OPERATOR_RE.test(normQuery(q));
  // クエリ中の site: のドメイン（除外リストの対象外にする）
  function siteHostsOf(q) {
    const out = [];
    for (const m of normQuery(q).matchAll(/(?:^|[\s"(])site:([^\s/")]+)/gi)) out.push(m[1].replace(/^https?:\/\//i, '').replace(/^www\./i, '').toLowerCase());
    return out;
  }

  // SNS・ブログなど「1つのドメインに多数の事業者がいる」サイト（ページごとに1件として扱う）
  const MULTI_TENANT_RE = /(^|\.)(instagram\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com|threads\.net|ameblo\.jp|note\.com|lit\.link|linktr\.ee|line\.me|beauty\.hotpepper\.jp|hotpepper\.jp|tabelog\.com|epark\.jp|minimodel\.jp|peraichi\.com|jimdosite\.com|fc2\.com|goo\.ne\.jp|livedoor\.(jp|com|blog)|hatenablog\.com|youtube\.com)$/i;
  const SNS_RE = /(^|\.)(instagram\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com|threads\.net)$/i;
  const isMultiTenant = (host) => MULTI_TENANT_RE.test((host || '').toLowerCase());
  const isSNS = (host) => SNS_RE.test((host || '').toLowerCase());
  const SNS_RESERVED = /^(p|reel|reels|explore|stories|tv|accounts|direct|about|legal|developer|web|static|share|hashtag|search|i|intent|home|groups|watch|events|marketplace|gaming|login|signup|privacy|policy|help|settings|notifications|messages|status|tag|tags|discover|music|video|photo|photos|story\.php|permalink\.php|profile\.php|sharer|dialog|plugins)$/i;

  // SNS の投稿URLなどをプロフィールURLにそろえる（投稿だけで持ち主がわからないものは null）
  function profileUrl(url) {
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const host = u.hostname.toLowerCase();
    const seg = u.pathname.split('/').filter(Boolean);
    const first = seg[0] ? decodeURIComponent(seg[0]) : '';
    const tidy = (path) => `https://${host.replace(/^m\./, 'www.')}${path}`;
    if (/(^|\.)instagram\.com$/.test(host) || /(^|\.)threads\.net$/.test(host)) {
      if (!first || SNS_RESERVED.test(first)) return null;
      return tidy(`/${first}/`);
    }
    if (/(^|\.)(x|twitter)\.com$/.test(host)) {
      if (!first || SNS_RESERVED.test(first)) return null;
      return `https://x.com/${first}`;
    }
    if (/(^|\.)tiktok\.com$/.test(host)) {
      return first.startsWith('@') ? `https://www.tiktok.com/${first}` : null;
    }
    if (/(^|\.)facebook\.com$/.test(host)) {
      if (!first || SNS_RESERVED.test(first) || first === 'pages' && !seg[2]) return null;
      if (first === 'profile.php') return u.searchParams.get('id') ? `https://www.facebook.com/profile.php?id=${u.searchParams.get('id')}` : null;
      return `https://www.facebook.com/${first === 'pages' ? seg.slice(0, 3).join('/') : first}/`;
    }
    if (/(^|\.)(ameblo\.jp|note\.com|lit\.link|linktr\.ee)$/.test(host)) {
      return first ? `https://${host}/${first}${host === 'ameblo.jp' || host === 'note.com' ? '/' : ''}` : null;
    }
    u.hash = '';
    return u.href;
  }

  // ---- 検索の計画: 最初に回す検索（1件ずつ「どこまで分けたか」の情報つき）
  function buildPlan(cfg) {
    let kws = lines(cfg.keywords).map((k) => {
      if (hasOperators(k)) return normQuery(k); // 演算子入りの行はそのまま
      k = normQuery(k);
      return cfg.exact ? `"${k.replace(/"/g, '')}"` : k;
    });
    if (!kws.length) {
      if (!siteOf(cfg)) return [];
      kws = ['']; // 対象サイトだけ指定（キーワードなし）
    }
    let extras = cfg.autoExtra ? extrasFor(cfg) : [];
    extras = [...new Set(extras.concat(lines(cfg.extraWords)))];
    const auto = new Set(cfg.autoExtra ? extrasFor(cfg) : []);
    const areas = cfg.splitArea && cfg.areas && cfg.areas.length ? cfg.areas : [''];
    const out = [], seen = new Set();
    for (const k of kws) {
      // SNS・ブログを site: で指定した行には「会社概要」などの自動の補助語は付けない（プロフィールに出てこないため）
      const sns = siteHostsOf(k).some((h) => isMultiTenant(h));
      let ex = sns ? extras.filter((e) => !auto.has(e)) : extras;
      // キーワードにすでに入っていることば（「問い合わせ」「会社概要」など）と重なる補助語は付けない
      const core = (w) => String(w).replace(/["「」]/g, '').replace(/^お/, '').replace(/(フォーム|窓口|はこちら)$/, '').trim();
      const kn = k.replace(/["「」]/g, '').replace(/お問い?合わ?せ|お問合せ/g, '問い合わせ');
      ex = ex.filter((e) => !auto.has(e) || !e.split(/\s+/).some((t) => { const c = core(t).replace(/問い?合わ?せ|問合せ/, '問い合わせ'); return c.length >= 2 && kn.includes(c); }));
      if (!ex.length) ex = [''];
      for (const a of areas) for (const e of ex) {
        const q = compose(k, a, e);
        if (seen.has(q)) continue;
        seen.add(q);
        out.push({ q, kw: k, extra: e, area: a, pref: a, level: a ? 'pref' : 'top', group: `${k}|${e}|${a ? '' : '全国'}` });
      }
    }
    return out;
  }
  const compose = (k, a, e) => [k, a, e].filter(Boolean).join(' ') || '*';
  function buildQueries(cfg) { return buildPlan(cfg).map((x) => x.q); }
  // Googleマップで集めるときの設定（「キーワード 地域」だけで探す。完全一致・補助語・演算子・対象サイトは使わない）
  function mapsCfg(cfg) {
    const kw = lines(cfg.keywords).map((k) => normQuery(k).replace(/(^|\s)-?(site|inurl|intitle):\S+/gi, ' ').replace(/(^|\s)-"[^"]*"/g, ' ').replace(/(^|\s)-\S+/g, ' ').replace(/["]/g, '').replace(/\s+OR\s+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    return Object.assign({}, cfg, { engine: 'gmaps', exact: false, autoExtra: false, extraWords: '', site: '', keywords: [...new Set(kw)].join('\n') });
  }

  // ---- 取りきれなかった検索を、1段細かい地域に分ける（全国→都道府県→市・東京23区→政令市の区）
  function childQueries(meta, cfg) {
    if (typeof AREAS === 'undefined' || !meta) return [];
    let list = [];
    if (meta.level === 'top') {
      const prefs = cfg.splitArea && cfg.areas && cfg.areas.length ? cfg.areas : PREFS;
      list = prefs.map((p) => ({ area: p, pref: p, level: 'pref' }));
    } else if (meta.level === 'pref') {
      const p = meta.pref;
      if (p === '東京都') list = AREAS.tokyo23.map((w) => ({ area: '東京都' + w, pref: p, level: 'city' }));
      list = list.concat((AREAS.cities[p] || []).map((c) => ({ area: p + c, pref: p, level: 'city', city: c })));
    } else if (meta.level === 'city' && meta.city && AREAS.wards[meta.city]) {
      list = AREAS.wards[meta.city].map((w) => ({ area: meta.city + w, pref: meta.pref, level: 'ward' }));
    }
    return list.map((x) => Object.assign({ q: compose(meta.kw, x.area, meta.extra), kw: meta.kw, extra: meta.extra, group: `${meta.kw}|${meta.extra}|${meta.level === 'top' ? '全国' : meta.pref}` }, x));
  }

  // ---- 打ち切りの基準（ゆるめ / 標準 / きびしめ）
  const STOP_PRESETS = {
    loose: { label: 'ゆるめ', pageZero: 3, lowN: 4, lowMax: 1, groupN: 20, groupMin: 3 },
    standard: { label: '標準', pageZero: 2, lowN: 3, lowMax: 2, groupN: 10, groupMin: 3 },
    strict: { label: 'きびしめ', pageZero: 1, lowN: 2, lowMax: 2, groupN: 5, groupMin: 2 },
  };
  const SATURATE_MIN = 3; // 最後のページでまだ新しい企業がこの数以上出ていたら「取りきれていない」

  // ---- 検索1ページ分の結果を受けて、次に何をするかを決める（ブラウザ検索・APIで共通）
  // info: { links: 結果の件数, added: 新しく増えた件数, hasNext: 次のページがあるか, maxPages: 1検索あたりの最大ページ }
  function advance(s, cfg, info) {
    const P = STOP_PRESETS[cfg.stopPreset] || STOP_PRESETS.standard;
    const logs = [];
    s.pagesDone = (s.pagesDone || 0) + 1;
    s.queryPage = (s.queryPage || 0) + 1;
    s.curNew = (s.curNew || 0) + info.added;
    s.zeroRun = info.added === 0 ? (s.zeroRun || 0) + 1 : 0;
    s.recentAdds = (s.recentAdds || []).concat(info.added).slice(-6);
    s.qmeta = s.qmeta || [];
    const meta = s.qmeta[s.queryIndex] || { level: 'none' };
    const q = s.queries[s.queryIndex];

    let reason = '', saturated = false;
    if (!info.links) reason = '結果なし';
    else if (!info.hasNext) reason = '結果の最後まで到達';
    else if (s.zeroRun >= P.pageZero) reason = `${P.pageZero}ページ続けて新しい企業0件のため打ち切り`;
    else if (s.queryPage >= 5 && s.recentAdds.length >= P.lowN && s.recentAdds.slice(-P.lowN).reduce((a, b) => a + b, 0) <= P.lowMax) {
      reason = `直近${P.lowN}ページの新しい企業が${s.recentAdds.slice(-P.lowN).reduce((a, b) => a + b, 0)}件のため打ち切り（深いページはほぼ重複）`;
    }
    else if (s.queryPage >= info.maxPages) {
      reason = '最大ページに到達';
      saturated = info.added >= SATURATE_MIN;
    }
    if (reason) {
      logs.push({ level: 'info', msg: `「${q}」終了: ${reason}（${s.queryPage}ページ・新規 ${s.curNew}件）` });
      // ③ 取りきれていなければ、1段細かい地域に分けて、すぐ後ろに差し込む
      if (saturated && cfg.autoSplit !== false) {
        const done = new Set(s.queries);
        const kids = childQueries(meta, cfg).filter((k) => !done.has(k.q));
        if (kids.length) {
          s.queries.splice(s.queryIndex + 1, 0, ...kids.map((k) => k.q));
          s.qmeta.splice(s.queryIndex + 1, 0, ...kids);
          s.splitCount = (s.splitCount || 0) + kids.length;
          logs.push({ level: 'warn', msg: `「${q}」は取りきれていないため、${meta.area || '全国'}を ${kids.length}地域に分けて検索します（${kids.slice(0, 3).map((k) => k.area).join('、')}…）` });
        } else if (meta.level !== 'none') {
          logs.push({ level: 'info', msg: `「${q}」は取りきれていませんが、これ以上細かく分けられません` });
        }
      }
      // ② 細かく分けた検索のまとまりで、新しい企業がほとんど出なくなったら残りを飛ばす
      if (meta.level === 'city' || meta.level === 'ward' || (meta.level === 'pref' && meta.group.endsWith('|全国'))) {
        s.groups = s.groups || {};
        const g = (s.groups[meta.group] = s.groups[meta.group] || []);
        g.push(s.curNew);
        const recent = g.slice(-P.groupN);
        const sum = recent.reduce((x, y) => x + y, 0);
        if (recent.length >= P.groupN && sum < P.groupMin) {
          let skipped = 0;
          for (let i = s.queries.length - 1; i > s.queryIndex; i--) {
            if (s.qmeta[i] && s.qmeta[i].group === meta.group && s.qmeta[i].level === meta.level) { s.queries.splice(i, 1); s.qmeta.splice(i, 1); skipped++; }
          }
          if (skipped) {
            s.skipped = (s.skipped || 0) + skipped;
            logs.push({ level: 'warn', msg: `直近${P.groupN}回の検索で新しい企業が${sum}件のため、${meta.group.split('|').pop()}の残り${skipped}地域を飛ばします` });
          }
          s.groups[meta.group] = [];
        }
      }
      s.queriesRun = (s.queriesRun || 0) + 1;
      s.queryIndex++;
      s.queryPage = 0; s.curNew = 0; s.zeroRun = 0; s.recentAdds = [];
    }
    // ④ 全体の上限
    let budget = '';
    if (+cfg.maxQueries && s.queriesRun >= +cfg.maxQueries) budget = `検索の上限（${cfg.maxQueries}回）に達したため終了`;
    else if (+cfg.maxHours && s.startedAt && Date.now() - s.startedAt > +cfg.maxHours * 3600000) budget = `時間の上限（${cfg.maxHours}時間）に達したため終了`;
    if (budget) logs.push({ level: 'warn', msg: budget });
    const done = !!budget || s.queryIndex >= s.queries.length;
    return { done, logs, budget, ended: !!reason };
  }

  // ---- 業種の言い換え候補（チェックしたものだけ検索に足す）
  const SYNONYMS = [
    ['美容外科', '美容クリニック', '美容整形', '形成外科', '美容皮膚科', '美容医療'],
    ['美容皮膚科', '皮膚科', '美容クリニック', 'スキンクリニック', '美容外科'],
    ['歯科', '歯医者', 'デンタルクリニック', '歯科医院', '矯正歯科', '小児歯科'],
    ['整骨院', '接骨院', '整体院', '鍼灸院', '整体'],
    ['美容室', '美容院', 'ヘアサロン', '理容室', 'ヘアカット'],
    ['エステ', 'エステサロン', '脱毛サロン', 'フェイシャルサロン', 'リラクゼーションサロン'],
    ['ネイル', 'ネイルサロン', 'まつげエクステ', 'まつエク', 'アイラッシュサロン'],
    ['税理士', '税理士事務所', '会計事務所', '公認会計士'],
    ['社労士', '社会保険労務士', '社労士事務所'],
    ['弁護士', '法律事務所', '司法書士', '行政書士'],
    ['不動産', '不動産会社', '不動産仲介', '賃貸管理', '不動産売買'],
    ['工務店', 'リフォーム', '住宅会社', 'ハウスメーカー', '建設会社'],
    ['製造業', '製作所', '工業', '金属加工', '部品加工', 'メーカー'],
    ['飲食店', 'レストラン', 'カフェ', '居酒屋', 'ダイニング'],
    ['動物病院', '獣医', 'ペットクリニック', 'トリミング', 'ペットサロン'],
    ['クリニック', '医院', '診療所', '内科', 'メディカルクリニック'],
    ['学習塾', '塾', '個別指導', '予備校', '家庭教師'],
    ['ジム', 'パーソナルジム', 'フィットネス', 'ヨガ', 'ピラティス'],
    ['介護', '介護施設', 'デイサービス', '訪問介護', '老人ホーム'],
    ['保育園', '幼稚園', 'こども園', '託児所'],
    ['電気工事', '電気設備工事', '電設', '電気工事業', '電気通信工事', '受変電設備', '照明設備工事', '電気設備'],
    ['塗装', '外壁塗装', '塗装工事', '屋根塗装'],
    ['水道工事', '給排水設備', '管工事', '水道設備', '配管工事'],
    ['空調工事', '空調設備', 'エアコン工事', '冷暖房設備'],
    ['解体工事', '解体業', '家屋解体'],
    ['運送', '運送会社', '物流', '配送', 'トラック輸送'],
  ];
  // 業種の確認で同じ仲間とみなすことば（「電気工事」なら「電気設備工事」「電設」も）
  function relatedWords(w) {
    const out = new Set();
    for (const row of SYNONYMS) if (row.includes(w)) row.forEach((x) => { if (x !== w) out.add(x); });
    return [...out];
  }
  function synonymsFor(text) {
    const words = lines(text).map((l) => normQuery(l).replace(/^.*\s/, '').replace(/"/g, '')); // 行の最後の語（演算子付きの行でも業種語を拾う）
    const have = new Set(lines(text).map((l) => normQuery(l).replace(/"/g, '')));
    const out = new Set();
    for (const w of words) for (const row of SYNONYMS) {
      if (row.includes(w)) row.forEach((x) => { if (x !== w && !words.includes(x)) out.add(x); });
    }
    return [...out].filter((x) => !have.has(x)).slice(0, 12);
  }

  // 対象サイト欄に URL を貼っても site: 用の形に直す（https:// や末尾の / を外す）
  function siteOf(cfg) {
    return (cfg.site || '').trim().replace(/^site:/, '').replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  }

  function buildURL(cfg, q, page, opt) {
    opt = opt || {};
    const site = opt.noSite ? '' : siteOf(cfg);
    if (q === '*') q = '';
    const full = (site ? `${q} site:${site}` : q).trim();
    const enc = encodeURIComponent(full);
    switch (cfg.engine) {
      case 'bing': return `https://www.bing.com/search?q=${enc}&first=${page * 10 + 1}&setlang=ja`;
      case 'yahoo': return `https://search.yahoo.co.jp/search?p=${enc}&b=${page * 10 + 1}`;
      case 'gmaps': return `${cfg.mapsBase || 'https://www.google.com'}/maps/search/${encodeURIComponent(String(q || '').replace(/"/g, '').trim())}?hl=ja`;
      case 'custom':
        return (cfg.customUrl || '').replace('{q}', enc).replace('{page}', String(page + 1)).replace('{start}', String(page * 10));
      default: return `https://www.google.com/search?q=${enc}&hl=ja&start=${page * 10}${opt.tbs ? '&tbs=' + encodeURIComponent(opt.tbs) : ''}`;
    }
  }

  // 検索状態（途中でエンジンを切り替えた場合も含む）から、今開くべき検索URLを作る
  function searchURL(cfg, s) {
    const meta = s.qmeta && s.qmeta[s.queryIndex];
    if (meta && meta.type === 'enrich') {
      let engine = s.engine || (cfg.engine === 'brave' ? 'google' : cfg.engine);
      if (engine === 'gmaps') engine = 'google'; // 名前での追加検索は通常の検索で行う
      return buildURL(Object.assign({}, cfg, { engine }), s.queries[s.queryIndex], s.queryPage, { tbs: meta.tbs, noSite: true });
    }
    return buildURL(Object.assign({}, cfg, { engine: s.engine || cfg.engine }), s.queries[s.queryIndex], s.queryPage);
  }

  // ================================================================ 名前で追加検索（補完）
  const CORP_RE = /(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人|医療法人社団|医療法人財団|医療法人|特定非営利活動法人|NPO法人|学校法人|宗教法人|\(株\)|（株）|\(有\)|（有）|㈱|㈲)/g;
  // 表示名から検索に使う名前を作る（「| 港区の美容皮膚科」などのキャッチコピーを外す）
  function cleanName(name) {
    let n = normQuery(name || '').replace(/[“”"]/g, '');
    n = n.split(/\s*[|｜\-–—:：<>＜＞«»【】\[\]]\s*/).filter(Boolean)[0] || '';
    n = n.replace(/\s*(公式(サイト|ホームページ|HP)?|オフィシャルサイト|ホームページ|トップページ|TOP)$/i, '').trim();
    return n.slice(0, 40);
  }
  const nameCore = (name) => cleanName(name).replace(CORP_RE, '').replace(/[\s・]/g, '');
  const GENERIC_NAME = /^(ホーム|home|top|トップ|トップページ|instagram|facebook|x|login|ログイン|会社概要|お問い合わせ|index|untitled|無題)$/i;

  // 活動チェックの期間を Google の期間指定（tbs）にする
  function activityFilter(cfg) {
    const DAY = 86400000;
    const pad = (n) => String(n).padStart(2, '0');
    const md = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };
    if (cfg.activeMode === 'recent' && +cfg.activeNum) {
      const n = +cfg.activeNum;
      const unit = { day: 'd', week: 'w', month: 'm', year: 'y' }[cfg.activeUnit] || 'm';
      const ms = { d: DAY, w: 7 * DAY, m: 30.44 * DAY, y: 365.25 * DAY }[unit];
      return { tbs: `qdr:${unit}${n}`, from: Date.now() - n * ms, to: Date.now() + 2 * DAY, label: `直近${n}${{ d: '日', w: '週間', m: 'ヶ月', y: '年' }[unit]}` };
    }
    if (cfg.activeMode === 'range' && (cfg.activeFrom || cfg.activeTo)) {
      const from = cfg.activeFrom ? Date.parse(cfg.activeFrom) : Date.parse('2000-01-01');
      const to = cfg.activeTo ? Date.parse(cfg.activeTo) + DAY - 1 : Date.now();
      return { tbs: `cdr:1,cd_min:${md(from)},cd_max:${md(to)}`, from, to, label: `${cfg.activeFrom || '〜'}〜${cfg.activeTo || '今日'}` };
    }
    return { tbs: '', from: Date.now() - 365.25 * DAY, to: Date.now() + 2 * DAY, label: '直近1年' };
  }

  // 補完検索の計画を作る（見つからなかった項目だけ・必要なら条件に合う企業だけ）
  // judge(site) → { state, reasons }
  function enrichPlan(sites, cfg, judge) {
    const fields = { activity: !!cfg.enActivity, email: !!cfg.enEmail, address: !!cfg.enAddress, phone: !!cfg.enPhone };
    const plan = [];
    const act = activityFilter(cfg);
    const google = (cfg.engine === 'brave' ? 'google' : cfg.engine) === 'google'; // 期間指定の検索は Google だけ
    let skippedName = 0;
    for (const s of sites) {
      const d = s.data;
      if (!d || !d.ok) continue;
      const done = (d.enrich && d.enrich.done) || {};
      if (cfg.enTarget !== 'all') {
        // 補完で解消できない理由（電話なし以外の条件違反など）があれば対象外
        const j = judge(s);
        const fixable = /メールアドレスなし|電話番号なし|更新日が見つからない|に更新なし|記載なし|未実行|言及なし/;
        if (j.state === 'ng' && !j.reasons.every((r) => fixable.test(r))) continue;
      }
      const name = cleanName(d.name || s.title);
      const core = nameCore(name);
      const domain = d.officialUrl ? domainKey(d.officialUrl) : (s.mode === 'domain' ? domainKey(d.finalUrl || s.url) : '');
      const okName = core.length >= 2 && !GENERIC_NAME.test(core);
      const pref = ((d.address || '').match(/(北海道|東京都|京都府|大阪府|.{2,3}県)/) || [])[1] || '';
      const base = { type: 'enrich', key: s.key, name, core, domain, level: 'enrich', group: 'enrich' };
      const ownDomain = domain && !isMultiTenant(domain);
      const thorough = cfg.enDepth !== 'standard';
      // 1項目につき、見つかるまで試す検索の候補（「標準」は最初の1つだけ）
      const add = (field, qs, extra) => {
        qs = qs.filter(Boolean);
        if (!qs.length) return;
        const alts = thorough ? qs.slice(1, 3) : [];
        plan.push(Object.assign({ q: qs[0], field, alts }, extra || {}, base));
      };
      if (fields.activity && !done.activity && (okName || ownDomain)) {
        add('activity', [okName ? `"${name}"` : '', ownDomain ? `site:${domain}` : ''], { tbs: google ? act.tbs : '', from: act.from, to: act.to, windowLabel: act.label });
      }
      if (fields.email && !done.email && !(d.emails || []).length) {
        add('email', ownDomain
          ? [`"@${domain}"`, `site:${domain} "@${domain}"`, okName ? `"${name}" メールアドレス` : '']
          : [okName ? `"${name}" メール ${pref}`.trim() : '', okName ? `"${name}" メールアドレス` : '']);
      }
      if (fields.address && !done.address && !d.address && okName) add('address', [`"${name}" 住所 ${pref}`.trim(), `"${name}" アクセス`]);
      if (fields.phone && !done.phone && !(d.phones || []).length && okName) add('phone', [`"${name}" 電話番号 ${pref}`.trim(), `"${name}" TEL`]);
      if (!okName && !ownDomain && (fields.activity || fields.address || fields.phone)) skippedName++;
    }
    return { plan, skippedName };
  }

  // ---- 検索結果の説明文から読み取る
  function snippetDates(text) {
    const now = Date.now(), out = [];
    const t = (text || '').normalize('NFKC');
    for (const m of t.matchAll(/(20\d{2})\s*[./年-]\s*(\d{1,2})\s*[./月-]\s*(\d{1,2})/g)) {
      const v = Date.UTC(+m[1], +m[2] - 1, +m[3]);
      if (+m[2] >= 1 && +m[2] <= 12 && v <= now + 2 * 86400000) out.push(v);
    }
    const unit = { 分: 60000, 時間: 3600000, 日: 86400000, 週間: 7 * 86400000, 週: 7 * 86400000, か月: 30.44 * 86400000, ヶ月: 30.44 * 86400000, カ月: 30.44 * 86400000, ヵ月: 30.44 * 86400000, 年: 365.25 * 86400000 };
    for (const m of t.matchAll(/(\d+)\s*(分|時間|日|週間|週|か月|ヶ月|カ月|ヵ月|年)前/g)) out.push(now - +m[1] * unit[m[2]]);
    for (const m of t.matchAll(/(\d+)\s*(minute|hour|day|week|month|year)s?\s+ago/gi)) out.push(now - +m[1] * { minute: 60000, hour: 3600000, day: 86400000, week: 7 * 86400000, month: 30.44 * 86400000, year: 365.25 * 86400000 }[m[2].toLowerCase()]);
    return out;
  }
  function emailsFrom(text, domain) {
    const t = (text || '').normalize('NFKC').replace(/\s*[\[(（【]\s*(at|アット)\s*[\])）】]\s*/gi, '@');
    const all = [...new Set((t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) || []).map((m) => m.toLowerCase()))]
      .filter((m) => !/(example\.|sentry|wixpress|\.(png|jpe?g|gif|webp|svg)$)/.test(m));
    return domain ? all.filter((m) => m.endsWith('@' + domain) || m.endsWith('.' + domain)).concat(all.filter((m) => !m.includes(domain))).slice(0, 5) : all.slice(0, 5);
  }
  function addressFrom(text) {
    const t = (text || '').normalize('NFKC');
    const m = t.match(/〒\s*\d{3}-?\d{4}\s*[^\s、。|｜]{4,50}/) || t.match(/(北海道|東京都|京都府|大阪府|[^\s、。]{2,3}県)[^\s、。|｜「」]{2,25}?[0-9０-９]+(?:[-−‐ー－丁目番地号の][0-9０-９]+)*/);
    return m ? m[0].trim().slice(0, 80) : '';
  }
  function phonesFrom(text) {
    const t = (text || '').normalize('NFKC');
    const out = [];
    for (const m of t.matchAll(/0\d{1,4}[-(]\d{1,4}[-)]\d{3,4}/g)) {
      const before = t.slice(Math.max(0, m.index - 8), m.index);
      if (/FAX|ファックス|ファクス/i.test(before)) continue;
      const d = m[0].replace(/\D/g, '');
      if (d.length >= 10 && d.length <= 11 && !out.includes(m[0])) out.push(m[0].replace(/[()]/g, '-'));
    }
    return out.slice(0, 3);
  }
  // 結果がその会社のことか（名前が含まれる / 公式ドメインの結果）
  function mentions(result, meta) {
    const txt = (result.title + ' ' + result.snippet).normalize('NFKC').replace(/[\s・]/g, '');
    if (meta.domain && domainKey(result.url) === meta.domain) return true;
    return meta.core && meta.core.length >= 2 && txt.includes(meta.core.normalize('NFKC'));
  }
  const enrichFound = (r) => r.field === 'activity' ? r.hits > 0 : r.field === 'email' ? !!(r.emails && r.emails.length) : r.field === 'address' ? !!r.address : !!(r.phones && r.phones.length);
  // 補完検索1回分の結果をまとめる
  function readEnrich(results, meta) {
    const hit = results.filter((r) => mentions(r, meta));
    const out = { field: meta.field, query: meta.q, hits: hit.length, at: Date.now() };
    if (meta.field === 'activity') {
      out.dates = [...new Set(hit.flatMap((r) => snippetDates(r.snippet)).map((t) => new Date(t).toISOString().slice(0, 10)))].sort().reverse().slice(0, 30);
      out.from = meta.from; out.to = meta.to; out.filtered = !!meta.tbs; out.windowLabel = meta.windowLabel;
      out.sample = hit.slice(0, 3).map((r) => r.url);
    } else if (meta.field === 'email') {
      // 本人に関係する結果（hit）だけから取る。公式サイトと同じドメインのアドレスか、公式サイトの結果に載っているアドレスに限る
      // （以前は検索結果の全部から取っていたため、別の施設・役所のアドレスが入ることがあった）
      const dom = String(meta.domain || '').replace(/^www\./, '');
      const same = (m) => { const d = m.split('@')[1] || ''; return !!dom && (d === dom || d.endsWith('.' + dom)); };
      const ownSite = (r) => { try { const h = new URL(r.url).hostname.replace(/^www\./, ''); return !!dom && (h === dom || h.endsWith('.' + dom)); } catch (e) { return false; } };
      const cand = emailsFrom(hit.map((r) => r.title + ' ' + r.snippet).join('\n'), '');
      const fromOwn = emailsFrom(hit.filter(ownSite).map((r) => r.title + ' ' + r.snippet).join('\n'), '');
      out.emails = [...new Set(cand.filter(same).concat(fromOwn))].slice(0, 5);
      out.rejected = cand.filter((m) => !out.emails.includes(m)).slice(0, 5);
      out.source = (hit.find(ownSite) || hit[0] || {}).url || '';
    } else if (meta.field === 'address') {
      for (const r of hit) { const a = addressFrom(r.snippet); if (a) { out.address = a; out.source = r.url; break; } }
    } else if (meta.field === 'phone') {
      for (const r of hit) { const p = phonesFrom(r.snippet); if (p.length) { out.phones = p; out.source = r.url; break; } }
    }
    return out;
  }


  // ページの入力フォームの形を読む（自分だけで完結する関数。表示後のページでもそのまま動かすため、外の変数を使わない）
  // <form> のほか、Wix などの <form> を使わない入力欄のまとまりも拾う
  function formFacts(doc) {
    doc = doc || document;
    const T = (el) => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
    const textLike = (i) => i.tagName === 'TEXTAREA' || i.tagName === 'SELECT' || (i.tagName === 'INPUT' && !/^(hidden|submit|button|image|reset|checkbox|radio|file|range|color)$/i.test(i.getAttribute('type') || 'text'));
    const labelOf = (i) => {
      let t = '';
      const id = i.getAttribute('id');
      if (id) { try { const l = doc.querySelector(`label[for="${(window.CSS && CSS.escape) ? CSS.escape(id) : id}"]`); if (l) t = T(l); } catch (e) {} }
      if (!t) { const l = i.closest('label'); if (l) t = T(l); }
      if (!t) t = i.getAttribute('placeholder') || i.getAttribute('aria-label') || i.getAttribute('title') || '';
      if (!t) { const row = i.closest('tr, dl, li, p, .form-group, .wpcf7-form-control-wrap, div'); if (row) t = T(row.querySelector('th, dt, label, span, p') || row).slice(0, 30); }
      return (t + ' ' + (i.getAttribute('name') || '')).replace(/\s+/g, ' ').trim().slice(0, 40);
    };
    const groups = [...doc.querySelectorAll('form')];
    // <form> の外にある入力欄（Wix・STUDIO・独自のフォーム）：ボタンを含むまとまりまで上にたどる
    const loose = [...doc.querySelectorAll('textarea, input, select')].filter((e) => !e.closest('form') && textLike(e));
    for (const e of loose.slice(0, 40)) {
      if (groups.some((g) => g.contains(e))) continue;
      let c = e.parentElement;
      for (let i = 0; i < 8 && c && c !== doc.body; i++, c = c.parentElement) {
        const n = [...c.querySelectorAll('textarea, input, select')].filter(textLike).length;
        if (n >= 2 && c.querySelector('button, [role="button"], input[type="submit"], input[type="button"], a[href^="javascript"]')) break;
      }
      if (c && c !== doc.body && !groups.includes(c)) groups.push(c);
    }
    const forms = groups.slice(0, 8).map((g) => {
      const all = [...g.querySelectorAll('textarea, input, select')];
      const fields = all.filter(textLike);
      const btns = [...g.querySelectorAll('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]')].map((b) => (T(b) || b.getAttribute('value') || b.getAttribute('alt') || b.getAttribute('aria-label') || '').slice(0, 20)).filter(Boolean).slice(0, 6);
      let head = '';
      for (let el = g, i = 0; el && i < 6 && !head; i++, el = el.parentElement) {
        let sib = el.previousElementSibling;
        for (let k = 0; sib && k < 4 && !head; k++, sib = sib.previousElementSibling) if (/^H[1-4]$/.test(sib.tagName) || sib.querySelector && sib.querySelector('h1,h2,h3,h4')) head = T(/^H[1-4]$/.test(sib.tagName) ? sib : sib.querySelector('h1,h2,h3,h4')).slice(0, 40);
      }
      return {
        tag: g.tagName.toLowerCase(), action: (g.getAttribute && g.getAttribute('action')) || '',
        textarea: all.filter((i) => i.tagName === 'TEXTAREA').length,
        inputs: fields.filter((i) => i.tagName !== 'TEXTAREA').length,
        email: all.filter((i) => /email/i.test(i.getAttribute('type') || '') || /mail/i.test(i.getAttribute('name') || '')).length,
        tel: all.filter((i) => /tel/i.test(i.getAttribute('type') || '') || /tel|phone/i.test(i.getAttribute('name') || '')).length,
        password: all.filter((i) => /password/i.test(i.getAttribute('type') || '')).length,
        search: all.filter((i) => /search/i.test(i.getAttribute('type') || '') || /^(s|q|keyword|keywords|search)$/i.test(i.getAttribute('name') || '')).length,
        checks: all.filter((i) => /checkbox|radio/i.test(i.getAttribute('type') || '')).length,
        labels: fields.slice(0, 16).map(labelOf).filter(Boolean),
        buttons: btns, head, cls: String((g.getAttribute && g.getAttribute('class')) || '').slice(0, 80),
      };
    });
    const iframes = [...doc.querySelectorAll('iframe[src], iframe[data-src]')].map((f) => f.getAttribute('src') || f.getAttribute('data-src')).filter(Boolean).slice(0, 12);
    const scripts = [...doc.querySelectorAll('script[src]')].map((f) => f.getAttribute('src')).filter((x) => /form|hubspot|hsforms|tayori|typeform|jotform|formzu|mailer|kintone/i.test(x || '')).slice(0, 8);
    const heads = [...doc.querySelectorAll('h1, h2')].map(T).filter(Boolean).slice(0, 8).map((x) => x.slice(0, 40));
    return { forms, iframes, scripts, heads, title: String(doc.title || '').slice(0, 80) };
  }

  // 文字コードを判定して HTML を取得（ログイン中の Cookie 付き）
  async function fetchPage(url, timeoutMs, opt) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
    try {
      const r = await fetch(url, { credentials: (opt && opt.credentials) || 'include', redirect: 'follow', signal: ctrl.signal });
      const ct = r.headers.get('content-type') || '';
      if (ct && !/html|xml|text/i.test(ct)) return { ok: false, status: r.status, url: r.url, error: 'HTMLではありません' };
      let buf = await r.arrayBuffer();
      if (buf.byteLength > 4e6) buf = buf.slice(0, 4e6);
      let cs = (ct.match(/charset=["']?([\w-]+)/i) || [])[1];
      if (!cs) {
        const head = new TextDecoder('windows-1252').decode(buf.slice(0, 4096));
        cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || (head.match(/encoding=["']([\w-]+)/i) || [])[1];
      }
      let text;
      try { text = new TextDecoder(cs || 'utf-8').decode(buf); } catch (e) { text = new TextDecoder('utf-8').decode(buf); }
      return { ok: r.ok, status: r.status, url: r.url, text };
    } catch (e) {
      return { ok: false, status: 0, url, error: e && e.name === 'AbortError' ? 'タイムアウト' : String(e && e.message || e) };
    } finally {
      clearTimeout(timer);
    }
  }

  return { PREFS, REGIONS, PURPOSE_EXTRAS, extrasFor, DEFAULT_EXCLUDES, norm, sleep, jitter, lines, domainKey, siteKey, isExcluded, siteOf, normQuery, hasOperators, siteHostsOf, isMultiTenant, isSNS, profileUrl, buildPlan, buildQueries, childQueries, advance, STOP_PRESETS, mapsCfg, synonymsFor, buildURL, searchURL, fetchPage, cleanName, nameCore, activityFilter, enrichPlan, readEnrich, enrichFound, snippetDates, addressFrom, phonesFrom, emailsFrom, formFacts, relatedWords };
})();
