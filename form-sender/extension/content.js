// 問い合わせフォーム送信ツール：ページ内で動く処理（外部APIは使わず、すべてルールで判定）
// background.js から chrome.scripting.executeScript で全フレームに注入され、window.__FS の関数が呼ばれる。
(() => {
  if (window.__FS) return;

  // =====================================================================
  // 文言パターン
  // =====================================================================

  const CONTACT_LINK_RE = /お問い?合わ?せ|問い?合わ?せ|問合わせ|お問合せ|ご相談|ご依頼|お見積|見積り?依頼|contact|inquiry|inquiries|enquiry|enquiries|toiawase|otoiawase|otoiawse|mailform|mail_form|formmail|form_mail|support\/?form|get[-_ ]?in[-_ ]?touch|reach[-_ ]?us/i;
  const CONTACT_LINK_NG_RE = /採用|リクルート|recruit|求人|エントリー|entry|新卒|中途|キャリア|career|jobs?\b|資料請求|ダウンロード|download|ログイン|login|会員登録|signup|register|カート|cart|ショップ|faq|よくある|プライバシー|privacy|個人情報|特定商取引|sitemap|サイトマップ|ir情報|株主/i;
  const COMMON_CONTACT_PATHS = ['/contact/', '/contact', '/contact.html', '/contact.php', '/contactus/', '/contact-us/', '/inquiry/', '/inquiry', '/inquiry.html', '/otoiawase/', '/toiawase/', '/otoiawase.html', '/form/', '/contact/form/', '/inquiry/form/', '/mailform/', '/support/contact/', '/company/contact/', '/info/contact/', '/ja/contact/', '/jp/contact/', '/contact/index.html', '/inquiry/index.html'];

  const THANKS_RE = /ありがとうございま|送信(が|を)?完了|送信しました|送信いたしました|送信されました|受け付けました|受付けました|受け付けいたしました|受付いたしました|受付完了|受け付け完了|お問い?合わ?せを?(受|承)|承りました|thank\s*you|thanks for|has been (sent|submitted|received)|successfully (sent|submitted)|we('ve| have) received|message sent/i;
  const CONFIRM_PAGE_RE = /確認画面|内容を確認|以下の内容|入力内容の確認|入力内容をご確認|ご確認ください|ご確認の上|よろしければ|この内容で送信|confirm/i;
  const SUBMIT_TEXT_RE = /送信|確認|次へ|進む|入力内容|申し?込|問い?合わ?せる|問合せる|送る|submit|send|confirm|next|continue|go\b/i;
  const NOT_SUBMIT_RE = /戻る|修正|訂正|リセット|クリア|取り?消|キャンセル|reset|clear|back|cancel|検索|search|ログイン|login|サインイン|sign\s?in|購読|subscribe|newsletter|メルマガ|閉じる|close|添付|ファイル|参照/i;
  const CONSENT_RE = /同意|承諾|了承|了解|確認しました|確認の上|確認のうえ|確認した上で|確認したうえで|正しいことを確認|内容を確認|内容に間違い|間違いありません|相違ありません|相違ない|チェックを入れてください|チェックしてください|check this box|confirm|I have read|プライバシー|個人情報|privacy|policy|ポリシー|agree|accept|consent|規約|terms|acceptance|個人情報保護/i;
  const PREFERRED_OPTION_RE = /その他|other|ご提案|提案|営業|提携|協業|パートナー|partner|ビジネス|business|法人|取引|サービスについて|サービスに関する|一般|general|お問い?合わ?せ/i;
  const AVOID_OPTION_RE = /採用|求人|recruit|個人のお客様|購入済|修理|故障|返品|クレーム|苦情|\bir\b|株主|資料請求|予約/i;
  // 問い合わせ種別は、この順に探して最初に見つかったものを選ぶ（その他 → メディア取材 → 広報 → 問い合わせ）
  const OPTION_ORDER = [/その他|other/i, /メディア|取材|media|press|プレス/i, /広報|PR/, /お?問い?合わ?せ|inquiry|contact/i];
  function orderedPick(items, labelOf) {
    for (const re of OPTION_ORDER) { const hit = items.find((x) => re.test(labelOf(x)) && !AVOID_OPTION_RE.test(labelOf(x).replace(re, ''))); if (hit) return hit; }
    return null;
  }
  const REQUIRED_MARK_RE = /必須|必要|required|mandatory|\*|＊|※/i;

  const PREFS = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];

  // =====================================================================
  // 入力項目の判定ルール
  // 各項目について「どの手がかりに、どの文言が出たら何点」を OR で積み上げ、最も点の高い項目に決める。
  // 手がかりの重み：autocomplete > type > ラベル/aria > name/id > placeholder > 周辺テキスト
  // =====================================================================

  const W = { autocomplete: 10, type: 6, label: 5, aria: 5, nameId: 4, placeholder: 3, nearby: 2 };

  const R = {
    email: [/e-?mail/i, /メール/, /ﾒｰﾙ/, /mail_?add?r/i, /mailaddress/i, /\bmail\b/i, /^mail/i, /電子メール/, /ｅ－?ｍａｉｌ/i],
    emailConfirm: [/確認/, /confirm/i, /[-_]check$/i, /再入力/, /もう一度/, /again/i, /re[-_]?mail/i, /mail_?2|email_?2|mail_?conf|mail_?chk|mail_?check|verify/i, /念のため/],
    phone: [/電話/, /^tkph\d/i, /\btel\d*\b|tel[-_]|[-_]tel|^tel/i, /phone/i, /携帯/, /mobile/i, /連絡先番号/, /ＴＥＬ/, /ﾃﾞﾝﾜ|でんわ/, /電話番号/, /contact_?number/i],
    fax: [/fax/i, /ＦＡＸ/, /ファックス/, /ファクス/],
    zip: [/郵便/, /〒/, /zip/i, /postal/i, /post_?code/i, /postcode/i, /yubin/i, /ゆうびん/],
    prefecture: [/都道府県/, /pref/i, /\bstate\b/i, /province/i, /region/i, /todofuken/i, /address[-_]?level1/i],
    city: [/市区町村/, /市町村/, /city/i, /locality/i, /address[-_]?level2/i, /区市町村/],
    street: [/番地/, /町名/, /丁目/, /street/i, /address[-_]?line1/i, /address1|addr1|address_1/i],
    building: [/建物/, /ビル名/, /マンション/, /部屋番号/, /building/i, /address[-_]?line2/i, /address2|addr2|address_2/i, /\bapt\b|\bsuite\b/i],
    address: [/住所/, /所在地/, /address/i, /addr/i, /じゅうしょ/, /jusho|jyusho/i, /ご住所/, /会社所在地/],
    subject: [/件名/, /題名/, /表題/, /依頼内容/, /ご?用件/, /subject/i, /タイトル/, /\btitle\b/i, /用件名/, /お問い?合わ?せ件名/],
    companyKana: [],
    company: [/会社/, /企業/, /法人/, /団体/, /組織/, /貴社/, /御社/, /社名/, /屋号/, /所属先/, /勤務先/, /事業者/, /店舗名/, /company/i, /corp/i, /organi[sz]ation/i, /\borg\b/i, /\bfirm\b/i, /business_?name/i, /kaisha|kaisya/i, /houjin/i],
    department: [/部署/, /所属/, /部門/, /部課/, /department/i, /division/i, /\bdept\b/i, /section/i, /busho/i, /部\/課/],
    position: [/役職/, /肩書/, /position/i, /job_?title/i, /yakushoku/i],
    gender: [/性別/, /gender/i, /\bsex\b/i, /seibetsu|seibetu/i],
    occupation: [/職業/, /ご職業/, /occupation/i, /shokugyo|syokugyo/i],
    employees: [/従業員/, /社員数/, /従業者/, /スタッフ数/, /職員数/, /employees?/i, /staff_?(num|count|size)/i, /company_?size/i],
    url: [/url/i, /website/i, /web_?site/i, /homepage/i, /ホームページ/, /ウェブサイト/, /webサイト/i, /サイトアドレス/, /\bhp\b/i, /ｈｐ/i, /\burl\b/i],
    lastName: [/姓(?!名)/, /苗字/, /名字/, /last[-_ ]?name/i, /family[-_ ]?name/i, /\blast\b/i, /surname/i, /\bsei\b/i, /name_?sei|sei_?name|name1|name_1|name_?l\b/i, /myouji|myoji/i, /(^|[\s|（(])(せい|セイ|ｾｲ)($|[\s|）)])/],
    firstName: [/(^|[\s|（(【\[・/])名(\s|$|[|）)】\]:：*＊※（(])/, /下の名前/, /first[-_ ]?name/i, /given[-_ ]?name/i, /\bfirst\b/i, /\bmei\b/i, /name_?mei|mei_?name|name2|name_2|name_?f\b/i, /(^|[\s|（(])(めい|メイ|ﾒｲ)($|[\s|）)])/],
    fullName: [/^tkna\d/i, /氏名/, /姓名/, /^(フリガナ|ふりがな|ﾌﾘｶﾞﾅ|よみがな|カナ)/, /お名前/, /名前/, /担当者/, /ご担当/, /担当者名/, /代表者/, /ご芳名/, /\bname\b/i, /^name$/i, /your[-_ ]?name/i, /full[-_ ]?name/i, /namae|shimei|simei/i, /なまえ/],
    body: [/内容/, /本文/, /詳細/, /ご質問/, /ご用件/, /ご要望/, /ご相談/, /お問い?合わ?せ/, /メッセージ/, /備考/, /コメント/, /message/i, /comment/i, /content/i, /body/i, /inquiry/i, /enquiry/i, /detail/i, /question/i, /naiyou|naiyo/i, /textarea/i]
  };
  const KANA_RE = [/ふりがな/, /フリガナ/, /ﾌﾘｶﾞﾅ/, /カナ/, /かな/, /ｶﾅ/, /kana/i, /furi/i, /ruby/i, /yomi/i, /よみ/, /読み/, /phonetic/i, /reading/i, /フリ/];
  const AUTOCOMPLETE_MAP = {
    email: 'email', tel: 'phone', 'tel-national': 'phone', 'postal-code': 'zip', 'address-level1': 'prefecture', 'address-level2': 'city',
    'address-line1': 'street', 'address-line2': 'building', 'street-address': 'address', organization: 'company', 'organization-title': 'position',
    'family-name': 'lastName', 'given-name': 'firstName', name: 'fullName', url: 'url'
  };
  // 例示（placeholder）の中身から推測する
  const PLACEHOLDER_HINTS = [
    [/@/, 'email', 6], [/^(例[:：]?\s*)?0\d{1,4}[-ー]?\d{1,4}[-ー]?\d{3,4}$/, 'phone', 6], [/^(例[:：]?\s*)?\d{3}[-ー]?\d{4}$/, 'zip', 6],
    [/^(例[:：]?\s*)?(山田|鈴木|佐藤|田中|やまだ)$/, 'lastName', 6], [/^(例[:：]?\s*)?(太郎|花子|一郎|たろう)$/, 'firstName', 6],
    [/^(例[:：]?\s*)?(ヤマダ|スズキ|サトウ|タナカ|やまだ)$/, 'lastName', 6], [/^(例[:：]?\s*)?(タロウ|ハナコ|イチロウ|たろう)$/, 'firstName', 6],
    [/(山田|鈴木|佐藤)\s*(太郎|花子|一郎)/, 'fullName', 6], [/(ヤマダ|スズキ|サトウ)\s*(タロウ|ハナコ|イチロウ)/, 'fullName', 6],
    [/株式会社|有限会社|合同会社|\(株\)|㈱|inc\.|co\.,?\s?ltd/i, 'company', 6], [/^https?:\/\//, 'url', 6],
    [/(東京都|大阪府|千代田区|市.+町|丁目)/, 'address', 4]
  ];

  // =====================================================================
  // 共通
  // =====================================================================

  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const pageText = () => clean(document.body ? document.body.innerText : '');
  const toHiragana = (s) => String(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const toKatakana = (s) => String(s).replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const zen2han = (s) => String(s).replace(/[０-９ａ-ｚＡ-Ｚ－＠．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

  function visible(el) {
    if (!el || el.type === 'hidden') return false;
    const st = getComputedStyle(el);
    // 透明度0は数えない（ページの表示演出で、裏のタブでは透明のまま止まっていることがある）
    if (st.visibility === 'hidden' || st.display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  // チェックボックスやラジオは本体を隠してラベルで代用するサイトが多いので、ラベルが見えていれば可視とみなす
  const visibleChoice = (el) => visible(el) || [...(el.labels || [])].some(visible) || visible(el.parentElement);

  function textOf(n) { return n ? clean(n.innerText || n.textContent || '') : ''; }

  // 入力欄の左（同じ行）か真上にある、短い文字を見出しとみなす
  function visualLabel(el) {
    const r = el.getBoundingClientRect();
    if (!(r.width > 1 && r.height > 1)) return '';
    const root = el.closest('form') || el.parentElement && el.parentElement.parentElement && el.parentElement.parentElement.parentElement || document.body;
    const cy = r.top + r.height / 2;
    let best = '', bestD = Infinity;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = clean(n.textContent);
      if (!t || t.length > 30) continue;
      const pe = n.parentElement;
      if (!pe || pe.closest('button, select, option, textarea, [role=button], script, style') || !visible(pe)) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const tr = range.getBoundingClientRect();
      if (!(tr.width > 0 && tr.height > 0)) continue;
      const tcy = tr.top + tr.height / 2;
      let d = Infinity;
      const dx = r.left - tr.right;
      if (Math.abs(tcy - cy) <= Math.max(r.height / 2, 12) && dx >= -2 && dx <= 260) d = dx;            // 同じ行の左
      const dy = r.top - tr.bottom;
      if (dy >= -2 && dy <= 36 && tr.left < r.right && tr.right > r.left - 20) d = Math.min(d, dy + 5); // 真上
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  // 入力欄の手がかりを、出どころ別に集める
  function signals(el) {
    const label = [];
    if (el.labels) for (const l of el.labels) label.push(textOf(l));
    const lb = el.getAttribute('aria-labelledby');
    if (lb) lb.split(/\s+/).forEach((id) => label.push(textOf(document.getElementById(id))));
    // 表組み（th/td）、定義リスト（dt/dd）、よくあるフォームビルダーの見出し
    const cell = el.closest('td, dd');
    if (cell) {
      const prev = cell.previousElementSibling;
      if (prev && /^(TH|TD|DT)$/.test(prev.tagName)) label.push(textOf(prev));
      const tr = cell.closest('tr');
      if (tr) { const th = tr.querySelector('th'); if (th) label.push(textOf(th)); }
    }
    const wrap = el.closest('.form-group, .form-item, .form-row, .field, .formItem, .form_item, .wpcf7-form-control-wrap, .mw_wp_form, .hs-form-field, .form-field, li, fieldset');
    if (wrap) {
      const head = wrap.querySelector('label, legend, .label, .title, .ttl, .name, .form-label, .hs-form-field > label, dt, th, h3, h4, p');
      if (head && !head.contains(el)) label.push(textOf(head));
    }
    // 近い親で、入力欄が少ない範囲の文字（入力欄の前に書かれた見出し）
    const nearby = [];
    let p = el.parentElement;
    for (let i = 0; i < 4 && p && p !== document.body; i++, p = p.parentElement) {
      const n = p.querySelectorAll('input:not([type=hidden]), select, textarea').length;
      if (n > 4) break;
      const t = textOf(p);
      if (t && t.length < 150) { nearby.push(t); break; }
    }
    const prevText = el.previousSibling && el.previousSibling.nodeType === 3 ? clean(el.previousSibling.textContent) : '';
    if (prevText) nearby.push(prevText);
    const prevEl = el.previousElementSibling;
    if (prevEl && /^(LABEL|SPAN|P|DIV|B|STRONG)$/.test(prevEl.tagName) && textOf(prevEl).length < 40) nearby.push(textOf(prevEl));
    // 見出しが label でつながっておらず、別の文字部品として横（または真上）に置かれているだけのフォーム（Wix など）。
    // 他に名前の手がかりがないときだけ、画面上の位置で見出しを探す
    if (!label.filter(Boolean).length && !el.getAttribute('aria-label') && !clean(el.placeholder || '') && !nearby.length) {
      const v = visualLabel(el);
      if (v) label.push(v);
    }

    return {
      autocomplete: (el.getAttribute('autocomplete') || '').toLowerCase(),
      type: (el.type || '').toLowerCase(),
      label: clean(label.join(' | ')),
      aria: clean([el.getAttribute('aria-label'), el.title].filter(Boolean).join(' ')),
      nameId: clean([el.name, el.id, el.className].filter(Boolean).join(' ')),
      placeholder: clean(el.placeholder || ''),
      nearby: clean(nearby.join(' | '))
    };
  }

  const describeSig = (s) => clean([s.label, s.aria, s.placeholder, s.nameId, s.nearby].filter(Boolean).join(' | '));
  // 欄の名前だけ（周りの文章は含めない）
  const shortSig = (el) => { const g = signals(el); return [...new Set([g.label, g.aria, g.placeholder].join(' | ').split(' | ').map((x) => clean(x || '')).filter(Boolean))].join(' ') || clean(g.nameId || ''); };

  // 手がかりの出どころ（デバッグログに出す名前）
  const SRC_NAME = { label: 'ラベル', aria: 'aria', nameId: 'name/id', placeholder: '入力例', nearby: '周辺の文字' };
  function score(sig, el, why) {
    const sc = {};
    // why（任意）：項目ごとに「どの手がかりで何点」を記録し、判定の根拠としてログに残す
    const add = (k, v, reason) => { sc[k] = (sc[k] || 0) + v; if (why && reason) (why[k] = why[k] || []).push(reason); };
    // autocomplete 属性
    const ac = sig.autocomplete.split(/\s+/).pop();
    if (AUTOCOMPLETE_MAP[ac]) add(AUTOCOMPLETE_MAP[ac], W.autocomplete, 'autocomplete=' + ac);
    // type 属性
    if (sig.type === 'email') add('email', W.type, 'type=email');
    if (sig.type === 'tel') add('phone', W.type, 'type=tel');
    if (sig.type === 'url') add('url', W.type, 'type=url');
    if (el.tagName === 'TEXTAREA') add('body', W.type + 4, '複数行の欄');
    if (el.tagName === 'SELECT' && el.options && [...el.options].filter((o) => PREFS.some((p) => o.text.includes(p.replace(/[都府県]$/, '')))).length >= 40) add('prefecture', 20, '選択肢が都道府県');
    // 文言（OR で各ルールが当たるたびに加点）
    for (const src of ['label', 'aria', 'nameId', 'placeholder', 'nearby']) {
      const t = sig[src];
      if (!t) continue;
      for (const k in R) for (const re of R[k]) { const m = re.exec(t); if (m) { add(k, W[src], `${SRC_NAME[src]}「${clean(m[0]).slice(0, 12)}」`); break; } }
    }
    // placeholder の例示
    for (const [re, k, w] of PLACEHOLDER_HINTS) if (re.test(sig.placeholder)) add(k, w, `入力例「${sig.placeholder.slice(0, 15)}」`);

    // 判定の調整
    const all = [sig.label, sig.aria, sig.nameId, sig.placeholder].join(' ');
    if (sc.email && sc.emailConfirm) { sc.email += 0; } else delete sc.emailConfirm; // 確認用はメール欄のときだけ
    if (sc.fax && sc.phone) sc.phone -= sc.fax;               // 「FAX番号」は電話番号にしない
    if (sc.company && (sc.fullName || sc.lastName) && /会社名|社名|company|organization|貴社名|御社名/i.test(all)) { sc.fullName = 0; sc.lastName = 0; sc.firstName = 0; }
    if (/氏名|お名前|名前|担当者/.test(sig.label + sig.nearby) && sc.firstName && !/(姓|名)\s*[:：]?$/.test(sig.label)) sc.firstName -= 3;
    if (el.tagName !== 'TEXTAREA') sc.body = (sc.body || 0) - 8;   // 本文は基本 textarea
    if (el.tagName === 'TEXTAREA') { for (const k of Object.keys(sc)) if (k !== 'body' && k !== 'address') sc[k] -= 6; }
    if (sc.address && (sc.city || sc.street || sc.building)) sc.address -= 2;
    if (sc.url && sc.email) sc.url -= 4;
    return sc;
  }

  function isKana(sig) {
    // 周辺テキストは隣の欄の見出しを拾いやすいので、ラベルが無いときだけ短いものを使う
    const near = !sig.label && sig.nearby.length < 25 ? sig.nearby : '';
    const t = [sig.label, sig.aria, sig.nameId, sig.placeholder, near].join(' ');
    if (KANA_RE.some((re) => re.test(t))) return true;
    return /^(例[:：]?\s*)?[゠-ヿ぀-ゟ\s　]+$/.test(sig.placeholder) && sig.placeholder.length > 0;
  }

  function classify(el) {
    const sig = signals(el);
    const why = {};
    const sc = score(sig, el, why);
    let best = null, bestScore = 1;
    for (const k in sc) if (sc[k] > bestScore) { best = k; bestScore = sc[k]; }
    if (best && isKana(sig)) {
      if (best === 'company') best = 'companyKana';
      else if (best === 'lastName') best = 'lastNameKana';
      else if (best === 'firstName') best = 'firstNameKana';
      else if (best === 'fullName') best = 'fullNameKana';
    }
    const base = best && best.replace(/Kana$/, '');
    const reason = best ? [...new Set((why[best] || why[base] || []))].slice(0, 3).join('・') + (best !== base ? '・カナ指定' : '') + `（${bestScore}点）` : '';
    return { kind: best, sig, desc: describeSig(sig), score: bestScore, reason };
  }

  // はっきり必須と書かれている（属性・クラス・欄名の「必須」）。周りの注意書きの「※」は数えない
  function strongRequired(el, sig) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/required|hissu|is-required|validate\[required/i.test(el.className + ' ' + (el.getAttribute('data-validation') || '') + ' ' + (el.getAttribute('data-rule') || ''))) return true;
    if (/必須|required|\*|＊/i.test(sig ? sig.label : '')) return true;
    // 見出し（th / dt / label）に「必須」のクラスが付いている（form-must, required, hissu など）
    const box = el.closest('tr, dl, .form-group, .form-item, .field, li, p');
    const head = box && box.querySelector('th, dt, label, .label, legend');
    if (head && /must|required|hissu|need|mandatory/i.test(head.className + ' ' + [...head.querySelectorAll('*')].map((x) => x.className).join(' '))) return true;
    return false;
  }

  function isRequired(el, sig) {
    if (strongRequired(el, sig)) return true;
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/required|must|hissu|is-required|validate\[required/i.test(el.className + ' ' + (el.getAttribute('data-validation') || '') + ' ' + (el.getAttribute('data-rule') || ''))) return true;
    const near = sig ? (sig.label + ' ' + sig.nearby) : '';
    return REQUIRED_MARK_RE.test(near);
  }

  function setValue(el, value) {
    try { el.focus(); } catch (e) { /* noop */ }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    for (const ev of ['input', 'change', 'keyup', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true }));
  }

  function check(el) {
    if (el.checked) return;
    const label = [...(el.labels || [])].find(visible);
    if (visible(el)) el.click(); else if (label) label.click(); else el.click();
    if (!el.checked) {
      el.checked = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('click', { bubbles: true }));
    }
  }

  // =====================================================================
  // フォーム探索
  // =====================================================================

  function isSearchOrLogin(root) {
    const t = (root.getAttribute('action') || '') + ' ' + (root.getAttribute('role') || '') + ' ' + root.className + ' ' + root.id;
    if (/search|login|signin|newsletter|subscribe|cart|検索/i.test(t)) return true;
    if (root.querySelector('input[type=password]')) return true;
    return false;
  }

  // 人には見えない「おとり欄」（ボット対策）。入力すると送信が捨てられるので触らない
  const HONEYPOT_NAME_RE = /honey|^hp_|_hp$|trap|leave.?(this.?)?blank|nospam|no-spam|bot.?check|^url2$|^address2_hp/i;
  const HONEYPOT_LABEL_RE = /入力しないで|空欄のまま|何も入力|記入しないで|leave (this )?(field )?(blank|empty)|do not (fill|enter)/i;
  function isHoneypot(el) {
    const ty = (el.type || '').toLowerCase();
    if (['checkbox', 'radio'].includes(ty)) return false;
    if (HONEYPOT_NAME_RE.test((el.name || '') + ' ' + (el.id || ''))) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    if (el.tabIndex === -1 && /off|nope/i.test(el.getAttribute('autocomplete') || '')) return true;
    const lab = [...(el.labels || [])].map(textOf).join(' ') + ' ' + (el.placeholder || '');
    if (HONEYPOT_LABEL_RE.test(lab)) return true;
    const r = el.getBoundingClientRect();
    const dw = Math.max(document.documentElement.scrollWidth, innerWidth);
    if (r.right < 0 || r.bottom < -2000 || r.left > dw + 50) return true;   // 画面の外に追い出された欄
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const st = getComputedStyle(a);
      // 透明な箱が「この欄だけ」を包んでいるときだけ罠とみなす（ページ全体の表示演出は除く）
      if (Number(st.opacity) === 0 && a.querySelectorAll('input:not([type=hidden]), textarea, select').length <= 1) return true;
      const ar = a.getBoundingClientRect();
      if (a !== el && (ar.height < 2 || ar.width < 2) && st.overflow === 'hidden') return true;
      if (st.clip && st.clip !== 'auto' && /rect\(0(px)?,? ?0(px)?/.test(st.clip)) return true;
    }
    return false;
  }

  function inputsIn(root) {
    return [...root.querySelectorAll('input, textarea, select')].filter((el) => {
      const ty = (el.type || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes(ty)) return false;
      // 入力欄の飾り（読み取り専用の検証アイコンなど）は数えない
      if ((el.readOnly && el.tagName !== 'SELECT') || el.getAttribute('role') === 'presentation') return false;
      if (!(visible(el) || (['checkbox', 'radio'].includes(ty) && visibleChoice(el)))) return false;
      return !isHoneypot(el);
    });
  }

  // 問い合わせフォームらしさを点数化し、最も高いものを選ぶ
  function findForm() {
    const cands = new Set();
    document.querySelectorAll('form').forEach((f) => cands.add(f));
    // form タグを使わないフォーム：textarea か メール欄から送信ボタンを持つ親までさかのぼる
    document.querySelectorAll('textarea, input[type=email], input[name*=mail i]').forEach((el) => {
      if (el.closest('form') || !visible(el)) return;
      let r = el.parentElement;
      while (r && r !== document.body && !findSubmit(r)) r = r.parentElement;
      if (r) cands.add(r);
    });
    let best = null, bestScore = 0, bestSpecial = false;
    let purposeReject = '';   // 用途（予約・査定など）だけが理由で外したフォームがあれば、その用途
    lastMailtoForm = false;
    for (const root of cands) {
      let special = false;
      // 送信先が mailto: のフォームは、押してもメールソフトが開くだけでサイトには届かない
      const ownForm = root.tagName === 'FORM' ? root : root.closest('form');
      if (ownForm && /^\s*mailto:/i.test(ownForm.getAttribute('action') || '')) { if (inputsIn(root).length) lastMailtoForm = true; continue; }
      let penalty = 0, purpose = '';
      if (isSearchOrLogin(root)) continue;
      const fields = inputsIn(root);
      const textLike = fields.filter((el) => !['checkbox', 'radio'].includes((el.type || '').toLowerCase()) && el.tagName !== 'SELECT');
      if (!textLike.length || !findSubmit(root)) continue;
      let s = 0;
      if (fields.some((el) => el.tagName === 'TEXTAREA' && visible(el))) s += 6;
      if (fields.some((el) => el.type === 'email' || /mail/i.test(el.name + el.id))) s += 3;
      s += Math.min(textLike.length, 8);
      if (CONTACT_LINK_RE.test(textOf(root).slice(0, 2000) + ' ' + (root.getAttribute('action') || '') + ' ' + root.id + ' ' + root.className)) s += 2;
      if (textLike.length < 2 && !fields.some((el) => el.tagName === 'TEXTAREA')) s -= 10;
      const head = textOf(root).slice(0, 300) + ' ' + (root.getAttribute('action') || '') + ' ' + root.id + ' ' + root.className;
      const pm = head.match(/予約|reserve|reservation|資料請求|会員登録|新規登録|エントリー|応募|ログイン|login|signup|sign.?up|newsletter|メルマガ|購読|カート|cart/i);
      if (pm) { s -= 5; special = true; penalty += 5; purpose = pm[0]; }
      // 査定・売却・内覧などの専用フォーム（送信ボタンや送信先の名前で判断）
      const sb = findSubmit(root);
      const sm = (clean((sb && (sb.innerText || sb.value)) || '') + ' ' + (root.getAttribute('action') || '') + ' ' + root.id + ' ' + location.pathname).match(/査定|売却|買取|内覧|見学|assess|satei|sell|baikyaku/i);
      if (sm) { s -= 4; special = true; penalty += 4; purpose = purpose || sm[0]; }
      if (!fields.some((el) => el.tagName === 'TEXTAREA') && !CONTACT_LINK_RE.test(head)) s -= 2;
      // お客様向けの項目（入居予定時期・年齢・予約日など）が多いフォームは、一般の問い合わせフォームより後回し
      const cust = textLike.concat(fields.filter((el) => el.tagName === 'SELECT')).filter((el) => CUSTOMER_FIELD_RE.test(shortSig(el))).length;
      s -= Math.min(cust * 2, 6);
      penalty += Math.min(cust * 2, 6);
      if (cust && !purpose) purpose = 'お客様向けの項目（予約日・物件など）';
      if (s > bestScore) { best = root; bestScore = s; bestSpecial = special; }
      if (s < 7 && s + penalty >= 7 && !/login|ログイン|newsletter|メルマガ|購読|cart|カート/i.test(purpose)) purposeReject = purposeReject || purpose;
    }
    lastFormScore = bestScore;
    lastFormSpecial = bestSpecial;
    lastPurposeReject = bestScore >= 7 ? '' : purposeReject;
    return bestScore >= 7 ? best : null;
  }
  let lastFormScore = 0;
  let lastMailtoForm = false;     // 送信先が mailto: のフォームだけがあった
  let lastFormSpecial = false;   // 査定・予約・内覧などの専用フォーム
  let lastPurposeReject = '';    // 一般の問い合わせフォームがなく、用途の合わないフォームだけがあった

  function findSubmit(root) {
    const cands = [...root.querySelectorAll('button, input[type=submit], input[type=image], input[type=button], a[role=button], [role=button], a.btn, a.button, a[class*=submit], a[onclick]')]
      .filter(visible);
    const sc = (b) => {
      const t = clean(b.innerText || b.value || b.alt || b.getAttribute('aria-label') || b.title || '').replace(/[\s　]+/g, '');   // 「送 信」のような字間の空白を詰める
      if (NOT_SUBMIT_RE.test(t)) return -1;
      let s = 0;
      if (b.type === 'submit' || b.type === 'image') s += 3;
      if (SUBMIT_TEXT_RE.test(t)) s += 3;
      if (/送信|submit|send/i.test(t)) s += 1;
      if (/submit|send|confirm|btn-primary/i.test(b.className + ' ' + b.id + ' ' + (b.name || ''))) s += 1;
      if (b.tagName === 'BUTTON' && !b.getAttribute('type') && b.closest('form')) s += 2; // form内の type 省略ボタンは submit
      return s >= 3 ? s : -1;
    };
    const ranked = cands.map((b) => [sc(b), b]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
    return ranked.length ? ranked[0][1] : null;
  }

  // ---------- 営業お断りの検出 ----------
  // 文単位で見る。表記ゆれ（全角半角・空白・中黒・堅く/固く など）をそろえてから判定する
  const REFUSE_SUBJ = /(営業|セールス|売り?込み|売込|勧誘|宣伝|広告|営利|商用|商業目的|販促|販売促進|(?<!事)業者|斡旋|あっせん|ダイレクトメール|(?<![A-Za-z])DM(?![A-Za-z])|ご?提案|協賛|(?<![A-Za-z])SEO(?![A-Za-z])|掲載(の)?(ご?依頼|ご?案内)|取材|メディア|求人広告|代理店|一斉送信|ビジネス目的|ビジネスのご?案内|サービスのご?案内|商品のご?案内)/;
  const REFUSE_VERB = /(お断り|おことわり|ご遠慮|遠慮(して|いただ|願)|禁止|禁じ|お控え|控えて|ご?(対応|返信|返答|回答|連絡)(は|を|に|も|等は|などは)?(いた|致|でき|出来)?し?(かね|ません|ておりません|ていません)|お受け(して|いたして|し|いたし|でき)?(おりません|いません|ません|かね)|受け(て|いたして)?おりません|不要|お答え(でき|いたし|致し)かね|受け?付け?て?(おりません|いません)|受付(を)?(して|いたして|致して)?(おりません|いません)|ご?利用(いただけ|でき|頂け)ません|ご?利用を?(固く)?(禁|お断)|(?<![A-Za-z])NG(?![A-Za-z])|不可(?!欠|能|分|思議|避)|拒否|謝絶)/;
  // 営業時間・営業日 など「営業」を含むが関係のない語は消してから見る
  const SUBJ_NOISE = /[0-9０-９]+時間営業|(通常|深夜|夜間|早朝|終日|年中無休|無休|休日|土日祝?|祝日|平日|臨時|時短|元旦|正月)営業|営業(時間|日|所|部|中|案内|カレンダー|再開|開始|終了|期間|状況|拠点|エリア|担当|形態|許可|品目|種目)|ご?遠慮(なく|せず)|お気軽/g;
  // 著作権（無断転載・画像の商用利用禁止など）や個人情報の扱いの文は、営業お断りとはみなさない
  // 「お断りいただいた後の無理な勧誘などもありません」「無理な売り込みは一切しません」のような、会社側の約束の文
  const PROMISE_RE = /(営業|勧誘|売り?込み|セールス)(など|等)?(は|も)?(一切|決して)?((いた)?し|行い|おこない|ござい|あり)ません|お断りいただ|お断りになっ|断られ/;
  const NOT_REFUSAL_CTX = /(転載|複製|転用|二次利用|画像|写真|著作|コンテンツ|無断使用|無断で|個人情報|第三者|クッキー|Cookie|利用規約に)/i;

  const normJa = (t) => String(t || '').normalize('NFKC')
    .replace(/[\s・･,、/|「」『』【】()"'“”〈〉《》<>~〜\-ー―]/g, '')
    .replace(/堅く|かたく/g, '固く').replace(/お問合せ|お問合わせ|お問い合せ|問合せ|問い合せ/g, 'お問い合わせ')
    .replace(/致/g, 'いた');

  function findRefusal(keywords) {
    const raw = document.body ? document.body.innerText : '';
    const sentences = raw.split(/[。！？!?\n\t]+/).map((x) => x.trim()).filter((x) => x && x.length < 400);
    const kws = (keywords || []).map((k) => ({ k, n: normJa(k) })).filter((x) => x.n);
    const both = new RegExp(REFUSE_SUBJ.source + '.{0,40}?' + REFUSE_VERB.source);
    const verbFirst = new RegExp('(' + REFUSE_VERB.source + ')(して|いた|しており|ております|します|しています|いたします)*[:：]?.{0,12}?' + REFUSE_SUBJ.source);
    for (const sen of sentences) {
      const n = normJa(sen);
      // 会社側の約束（「無理な勧誘はしません」など）は、断り書きではない
      if (PROMISE_RE.test(n)) continue;
      // 1) 設定タブの除外キーワード（表記ゆれをそろえて比較）
      const hit = kws.find((x) => n.includes(x.n));
      if (hit) return { keyword: hit.k, snippet: sen.slice(0, 120) };
      // 2) 組み込みの判定：「営業・勧誘・商用利用…」と「お断り・ご遠慮・禁止…」が同じ文にある
      if (NOT_REFUSAL_CTX.test(n)) continue;
      const m = n.replace(SUBJ_NOISE, '').match(both) || n.replace(SUBJ_NOISE, '').match(verbFirst);
      if (m) return { keyword: m[0].slice(0, 30), snippet: sen.slice(0, 120) };
    }
    return null;
  }

  // 一般の問い合わせではなく、お客様向け（入居・来店予約・宿泊・診療など）の項目
  const CUSTOMER_FIELD_RE = /(入居|内見|内覧|来店|来場|来院|予約日|予約時間|ご?予約|ご?希望日|希望日時|希望時間|宿泊|チェックイン|チェックアウト|人数|年齢|生年月日|年収|勤務先|間取り|希望物件|物件|査定|売却|買取|見学|面積|築年|現況|お部屋|入学|受講|診療|症状|ペット|車種|ナンバー|保険証|会員番号|注文番号|ご?購入日|ご?注文)/;

  function contactLinks() {
    const here = location.hostname.replace(/^www\./, '');
    const seen = new Set([location.href.split('#')[0]]);
    const out = [];
    for (const a of document.querySelectorAll('a[href], area[href]')) {
      let url;
      try { url = new URL(a.href, location.href); } catch (e) { continue; }
      if (!/^https?:$/.test(url.protocol)) continue;
      const href = url.href.split('#')[0];
      if (seen.has(href)) continue;
      const img = a.querySelector('img');
      // メニューの項目は、裏のタブや狭い画面では「More」の中に隠れて innerText が空になる（Wix など）ので textContent も見る
      const text = clean((a.innerText || a.textContent || '') + ' ' + (a.getAttribute('aria-label') || '') + ' ' + (a.title || '') + ' ' + (img ? img.alt + ' ' + img.src : ''));
      let path = url.pathname + url.search;
      try { path = decodeURIComponent(path); } catch (e) { /* noop */ }
      let s = 0;
      if (CONTACT_LINK_RE.test(text)) s += 4;
      if (CONTACT_LINK_RE.test(path)) s += 3;
      if (/(?<!リ)フォーム|(?<![a-z])form(?![a-z])|form(s|ulario)?\b/i.test((text + ' ' + path).replace(/reform|platform|inform|perform|uniform|transform/gi, ''))) s += 1;
      if (s === 0) continue;
      if (CONTACT_LINK_NG_RE.test(text + ' ' + path)) s -= 4;
      const host = url.hostname.replace(/^www\./, '');
      if (host === here || host.endsWith('.' + here) || here.endsWith('.' + host)) s += 2;
      else if (/formrun|form\.run|hubspot|hsforms|tayori|formzu|formmailer|google\.com\/forms|forms\.gle|typeform|jotform|kintone|form-mailer|questant|mailform|ssl-form|secure\.?form/i.test(host)) s += 1;
      else s -= 2; // 他社サイトへのリンクは優先度を下げる
      if (a.closest('header, nav, footer, .header, .footer, .gnav, .global-nav, #header, #footer')) s += 1;
      if (s <= 0) continue;
      seen.add(href);
      out.push({ href, s });
    }
    return out.sort((a, b) => b.s - a.s).map((x) => x.href).slice(0, 8);
  }

  // サイトのトップ（Wix の無料サイトは https://〇〇.wixsite.com/サイト名 がトップ）。
  // 会社概要などの下のページから始まったとき、トップの「お問い合わせ」欄を見落とさないよう最初に試す
  function siteTop() {
    if (/\.wixsite\.com$/.test(location.hostname)) {
      const seg = location.pathname.split('/').filter(Boolean)[0];
      return location.origin + '/' + (seg ? seg : '');
    }
    return location.origin + '/';
  }
  function guessPaths() {
    const top = siteTop();
    const here = location.href.split('#')[0].replace(/\/$/, '');
    const out = top.replace(/\/$/, '') !== here ? [top] : [];
    return out.concat(COMMON_CONTACT_PATHS.map((p) => location.origin + p));
  }

  // Wix のポップアップ（ライトボックス）を開くボタンのうち、問い合わせ用のもの
  function popupButtons() {
    return [...document.querySelectorAll('[data-popupid], [aria-haspopup=dialog]')].filter((b) => {
      const t = clean((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.title || ''));
      return (CONTACT_LINK_RE.test(t) || /(?<!リ)フォーム|メール/.test(t)) && !CONTACT_LINK_NG_RE.test(t) && (visible(b) || b.getClientRects().length);
    });
  }
  // 問い合わせ用のポップアップを開き、フォームが現れるまで少し待つ（送信はしない）
  async function openPopup() {
    const btns = popupButtons();
    if (!btns.length) return { opened: false, hasForm: !!findForm() };
    try { btns[0].click(); } catch (e) { return { opened: false, hasForm: false }; }
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (findForm()) return { opened: true, hasForm: true, label: clean(btns[0].textContent || btns[0].getAttribute('aria-label') || '').slice(0, 20) };
    }
    return { opened: true, hasForm: false };
  }

  function captchaType() {
    const box = document.querySelector('.g-recaptcha');
    if (document.querySelector('iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/enterprise/anchor"]') || (box && box.getAttribute('data-size') !== 'invisible')) {
      const fr = document.querySelector('iframe[src*="recaptcha"][src*="anchor"]');
      if (!fr || !/size=invisible/.test(fr.src)) return 'reCAPTCHA';
    }
    if (document.querySelector('iframe[src*="hcaptcha.com"], .h-captcha')) return 'hCaptcha';
    if (document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile')) return 'Turnstile';
    if ([...document.querySelectorAll('img')].some((i) => /captcha|画像認証/i.test(i.src + i.alt)) && [...document.querySelectorAll('input')].some((i) => /captcha/i.test(i.name + i.id))) return '画像認証';
    return null;
  }

  // 画像認証が解かれたか（各サービスが応答トークンを入れる欄で判定。認証自体には手を出さない）
  function captchaSolved() {
    const sel = 'textarea[name="g-recaptcha-response"], textarea[name="h-captcha-response"], input[name="cf-turnstile-response"], input[name="g-recaptcha-response"]';
    const els = [...document.querySelectorAll(sel)];
    if (!els.length) return null;
    return els.some((el) => el.value && el.value.length > 20);
  }

  // サーバーの防御（WAF）に弾かれたときの画面や、中身のない画面（読み込みが途中で止まった）
  const BLOCKED_RE = /\b(403|406|429|503)\b|Forbidden|Access Denied|Not Acceptable|Too Many Requests|Service (Temporarily )?Unavailable|Request (Rejected|Blocked)|アクセス(が|を)?(制限|拒否|ブロック|集中)|一時的に(アクセス|ご利用)|しばらく(時間を)?(おいて|経って)から/i;
  function blockedPage() {
    const links = document.querySelectorAll('a[href]').length;
    const text = pageText();
    if (links < 5 && BLOCKED_RE.test(document.title + ' ' + text.slice(0, 400))) return 'アクセス制限の画面';
    if (links === 0 && text.length < 15 && !document.querySelector('iframe, frame, input, textarea')) return '中身のない画面';
    return '';
  }

  function scan(keywords) {
    const top = window === window.top;
    return {
      url: location.href,
      top,
      blocked: top ? blockedPage() : '',
      refusal: findRefusal(keywords),
      hasForm: !!findForm(),
      mailtoForm: lastMailtoForm,
      popups: popupButtons().length,
      formScore: lastFormScore,
      formSpecial: lastFormSpecial,
      purposeReject: lastPurposeReject,
      links: top ? contactLinks() : [],
      guesses: top ? guessPaths() : [],
      notFound: top && /404|not found|ページが見つかりません|お探しのページ/i.test(document.title + ' ' + pageText().slice(0, 300))
    };
  }

  // =====================================================================
  // 入力
  // =====================================================================

  function prefOption(sel, pref) {
    if (!pref) return null;
    const short = pref.replace(/[都府県]$/, '');
    const idx = PREFS.indexOf(pref);
    const opts = [...sel.options];
    return opts.find((o) => clean(o.text) === pref) || opts.find((o) => clean(o.text) === short) ||
      opts.find((o) => o.value === pref || o.value === short) || opts.find((o) => clean(o.text).includes(short)) ||
      (idx >= 0 ? opts.find((o) => Number(o.value) === idx + 1 && opts.length >= 47) : null);
  }

  // 「1〜10名」「11-50人」「50名以上」のような範囲の選択肢から、人数が入るものを選ぶ
  function inRange(text, n) {
    const t = clean(text).normalize('NFKC').replace(/,/g, '');
    const nums = (t.match(/\d+/g) || []).map(Number);
    if (!nums.length) return false;
    if (nums.length >= 2) return n >= nums[0] && n <= nums[1];
    if (/以上|超|over|\+|~$|〜$|から$/i.test(t)) return n >= nums[0];
    if (/以下|未満|まで|under|^[~〜]/i.test(t)) return /未満/.test(t) ? n < nums[0] : n <= nums[0];
    return n === nums[0];
  }
  function rangeOption(sel, value) {
    const n = Number(String(value || '').replace(/[^0-9]/g, ''));
    if (!n) return null;
    return [...sel.options].find((o) => o.value !== '' && inRange(o.text, n)) || null;
  }

  function pickOption(sel, desc, required) {
    const opts = [...sel.options].filter((o) => o.value !== '' && !o.disabled && !/^(選択|お?選び|--|―|－|select|choose|please)/i.test(clean(o.text)));
    if (!opts.length) return null;
    // 合う選択肢（その他・取材・広報・問い合わせ・法人・提案など）だけを選ぶ。なければ選ばない（必須なら要手動になる）
    return orderedPick(opts, (o) => clean(o.text)) || opts.find((o) => PREFERRED_OPTION_RE.test(o.text) && !AVOID_OPTION_RE.test(o.text)) || null;
  }

  // どの項目にも当てはまらない必須欄に入れる値
  // どの項目にも当てはまらない必須欄：形式から答えが決まるもの・「備考」のような自由記入欄だけ埋める。
  // それ以外（数量・日付・業種など、こちらが答えようのない欄）は空のままにし、送らずに要手動にする
  const FREE_NOTE_RE = /備考|補足|その他|ご要望|ご質問|メモ|コメント|連絡事項|特記|自由記入|ご意見|希望物件|物件名|note|remark|comment|other/i;
  function fallbackValue(el, s, label) {
    const ty = (el.type || '').toLowerCase();
    if (ty === 'email') return s.email;
    if (ty === 'tel') return s.phone;
    if (ty === 'url') return s.website || '';
    if (['number', 'date', 'datetime-local', 'time', 'month', 'week', 'range'].includes(ty)) return '';
    if (!FREE_NOTE_RE.test(label || '')) return '';
    const ml = Number(el.maxLength) > 0 ? Number(el.maxLength) : 0;
    const v = '特になし';
    return ml && ml < v.length ? '-' : v;
  }

  function fill(sender, body) {
    const root = findForm();
    if (!root) return { ok: false, error: 'フォームが見つかりません' };

    const s = Object.assign({}, sender);
    s.email = zen2han(s.email || '');
    s.phone = zen2han(s.phone || '');
    s.zip = zen2han(s.zip || '');
    const fullName = [s.lastName, s.firstName].filter(Boolean).join(' ');
    const fullKana = [s.lastNameKana, s.firstNameKana].filter(Boolean).join(' ');
    const filled = [];
    const missing = [];
    const fallback = [];
    const overLimit = [];   // 本文・件名が上限を超えた（送らない）
    const trimmed = [];     // 氏名などを上限に合わせて切り詰めた
    const customerOnly = []; // お客様向けの必須項目（でたらめな値を入れないため、送らずに要手動にする）
    const purposeHits = [];  // customerOnly のうち、お客様向け（入居・予約・査定など）と分かるもの＝用途が合わない
    const senderMissing = []; // 項目は分かったが、送信者情報に値が登録されていない必須欄

    const fields = inputsIn(root);
    const textFields = fields.filter((el) => !['checkbox', 'radio'].includes((el.type || '').toLowerCase()));
    const typed = textFields.map((el) => { const c = classify(el); return Object.assign({ el, origKind: c.kind }, c); });

    // 選択欄（select）は本文にしない。「ご用件」「お問い合わせ項目」などは種別として選ぶ
    typed.forEach((t) => { if (t.el.tagName === 'SELECT' && t.kind === 'body') t.kind = ''; });
    // 本文の欄がなく「ご依頼内容」「ご用件」の1行欄しかないときは、そこが本文の欄（件名だけ送ることのないように）
    if (!typed.some((t) => t.kind === 'body')) {
      const alt = typed.find((t) => t.kind === 'subject' && t.el.tagName !== 'SELECT' && /内容|用件/.test(shortSig(t.el)));
      if (alt) alt.kind = 'body';
    }
    // メール欄が2つ並んでいたら2つ目は確認用
    const emails = typed.filter((t) => t.kind === 'email' || t.kind === 'emailConfirm');
    emails.forEach((t, i) => { if (i > 0) t.kind = 'emailConfirm'; });

    // 同じ種類の欄が複数ある＝分割入力（電話 3分割、郵便番号 2分割、氏名が「お名前」ラベル下に2欄 など）
    const groups = {};
    typed.forEach((t) => { if (t.kind) (groups[t.kind] = groups[t.kind] || []).push(t); });
    if (groups.fullName && groups.fullName.length === 2 && !groups.lastName && !groups.firstName) {
      groups.fullName[0].kind = 'lastName'; groups.fullName[1].kind = 'firstName';
    }
    if (groups.fullNameKana && groups.fullNameKana.length === 2 && !groups.lastNameKana && !groups.firstNameKana) {
      groups.fullNameKana[0].kind = 'lastNameKana'; groups.fullNameKana[1].kind = 'firstNameKana';
    }
    // 「姓」だけ判定でき、隣が「お名前」扱いになった場合などを補正
    for (const sfx of ['', 'Kana']) {
      const L = groups['lastName' + sfx], F = groups['firstName' + sfx], N = groups['fullName' + sfx];
      if (N && N.length === 1) {
        if (L && L.length === 1 && !F) N[0].kind = 'firstName' + sfx;
        else if (F && F.length === 1 && !L) N[0].kind = 'lastName' + sfx;
      }
    }
    if (groups.address && groups.address.length >= 2 && !groups.city && !groups.street) {
      groups.address[0].kind = 'address'; groups.address.slice(1).forEach((t) => { t.kind = 'building'; });
    }
    const counts = {};
    typed.forEach((t) => { if (t.kind) counts[t.kind] = (counts[t.kind] || 0) + 1; });
    // 本文は複数行の欄（textarea）を優先する
    const bodyAll = typed.filter((t) => t.kind === 'body');
    const textareas = bodyAll.some((t) => t.el.tagName === 'TEXTAREA') ? bodyAll.filter((t) => t.el.tagName === 'TEXTAREA') : bodyAll;
    const mainBody = textareas.length > 1 ? (textareas.find((x) => /(内容|本文|message|詳細|ご質問|お問い?合わ?せ|comment|content|body|ご用件|ご要望|ご相談)/i.test(x.desc)) || textareas[0]) : textareas[0];

    // 住所の分け方：都道府県欄・市区町村欄があるかで入れ方を変える
    const addrRest = s.address || '';
    const cityMatch = addrRest.match(/^(.+?[市区町村郡])(.*)$/);

    const seenIdx = {};
    for (const t of typed) {
      const { el, kind, desc, sig } = t;
      const idx = seenIdx[kind] = (seenIdx[kind] ?? -1) + 1;
      const required = isRequired(el, sig);
      let v = '';
      const isDateLike = ['date', 'datetime-local', 'time', 'month', 'week'].includes((el.type || '').toLowerCase());
      const freeText = (el.tagName === 'TEXTAREA' || ['text', ''].includes((el.type || '').toLowerCase())) && FREE_NOTE_RE.test(shortSig(el)) && !/年齢|生年月日|面積|築年|人数|査定/.test(shortSig(el));
      if (!kind && required && !freeText && (!el.value || (el.tagName === 'SELECT' && el.selectedIndex <= 0)) && (CUSTOMER_FIELD_RE.test(shortSig(el)) || isDateLike)) {
        customerOnly.push(shortSig(el).replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20));
        purposeHits.push(shortSig(el).replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20));
        continue;
      }
      switch (kind) {
        case 'body': v = t === mainBody ? body : ''; break;
        case 'email': case 'emailConfirm': v = s.email; break;
        case 'zip': {
          const z = s.zip.replace(/[^0-9]/g, '');
          if (counts.zip >= 2) v = idx === 0 ? z.slice(0, 3) : z.slice(3);
          else v = Number(el.maxLength) === 7 || el.type === 'number' || /ハイフンなし|ハイフン無|半角数字のみ|7桁|数字のみ/.test(desc) ? z : (z.length === 7 ? z.slice(0, 3) + '-' + z.slice(3) : s.zip);
          break;
        }
        case 'prefecture': v = s.prefecture; break;
        case 'city': v = cityMatch ? cityMatch[1] : addrRest; break;
        case 'street': v = counts.city ? (cityMatch ? cityMatch[2] : '') : addrRest; break;
        case 'building': v = ''; break;
        case 'address': v = (counts.prefecture ? '' : (s.prefecture || '')) + (counts.city ? (cityMatch ? cityMatch[2] : addrRest) : addrRest); break;
        case 'phone': {
          const parts = s.phone.split(/[-ー－‐()（）\s]+/).filter(Boolean);
          const digits = s.phone.replace(/[^0-9]/g, '');
          if (counts.phone >= 3) v = parts[idx] || '';
          else if (Number(el.maxLength) > 0 && Number(el.maxLength) <= 11 || el.type === 'number' || /ハイフンなし|ハイフン無|ハイフン不要|数字のみ|半角数字/.test(desc)) v = digits;
          else v = s.phone;
          break;
        }
        case 'fax': v = required ? (s.fax || '') : ''; break;
        case 'subject': v = s.subject || 'お問い合わせ'; break; // 件名はシートの行ごとの値（background.js で設定）
        case 'company': v = s.company; break;
        case 'companyKana': v = s.companyKana; break;
        case 'department': v = s.department; break;
        case 'position': v = s.position; break;
        case 'gender': v = s.gender || ''; break;
        case 'occupation': v = s.occupation || '会社員'; break;
        case 'employees': {
          const n = String(s.employees || '').replace(/[^0-9]/g, '');
          const numOnly = el.type === 'number' || /^\s*(例[:：]?)?\s*\d+\s*$/.test(el.placeholder || '') || (Number(el.maxLength) > 0 && Number(el.maxLength) <= 5) ||
            /^(名|人)/.test(clean((el.nextSibling && el.nextSibling.textContent) || ''));
          v = numOnly ? n : (s.employees || '');
          break;
        }
        case 'url': v = s.website; break;
        case 'lastName': v = s.lastName; break;
        case 'firstName': v = s.firstName; break;
        case 'lastNameKana': v = s.lastNameKana; break;
        case 'firstNameKana': v = s.firstNameKana; break;
        case 'fullName': v = fullName; break;
        case 'fullNameKana': v = fullKana; break;
        default: v = '';
      }
      // ひらがな指定・カタカナ指定に合わせる（ひらがなは設定の「ふりがな」欄を優先し、無ければカタカナから変換）
      if (v && /Kana$/.test(kind || '')) {
        const all = sig.label + ' ' + sig.placeholder + ' ' + sig.nearby;
        const wantsHira = (/(ふりがな|ひらがな|よみがな)/.test(all) && !/(カナ|フリガナ)/.test(all)) ||
          /^(例[:：]?\s*)?[\u3040-\u309f\s　]+$/.test(sig.placeholder);
        if (wantsHira) {
          const hira = { companyKana: s.companyHira, lastNameKana: s.lastNameHira, firstNameKana: s.firstNameHira,
            fullNameKana: [s.lastNameHira, s.firstNameHira].filter(Boolean).join(' ') }[kind];
          v = hira || toHiragana(v);
        } else v = toKatakana(v);
      }

      if (el.tagName === 'SELECT') {
        let opt = null;
        if (kind === 'prefecture') opt = prefOption(el, s.prefecture);
        else if (kind === 'employees') opt = rangeOption(el, s.employees);
        else if (kind === 'occupation') opt = [...el.options].find((o) => clean(o.text) === (s.occupation || '会社員')) || [...el.options].find((o) => /会社員|会社役員|役員|経営|勤務|正社員/.test(o.text));
        else if (kind === 'gender') opt = [...el.options].find((o) => s.gender && clean(o.text).startsWith(s.gender.slice(0, 1)));
        else if (v) opt = [...el.options].find((o) => clean(o.text) === v || o.value === v) || [...el.options].find((o) => v && clean(o.text).includes(v));
        if (!opt && (!el.value || el.selectedIndex <= 0)) opt = pickOption(el, desc, required);
        if (opt) { setValue(el, opt.value); filled.push({ label: kind || '選択', value: clean(opt.text) }); }
        else if (required && el.selectedIndex <= 0 && !strongRequired(el, sig)) missing.push(desc.slice(0, 40) || el.name);
        else if (required && el.selectedIndex <= 0) customerOnly.push(shortSig(el).replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20) + '（合う選択肢なし）');
        continue;
      }

      if (!v && required && !el.value) {
        if (kind === 'body' && t !== mainBody) v = '特になし';
        else if (!kind || ['building', 'fax', 'position', 'url', 'department', 'subject'].includes(kind)) {
          v = kind === 'building' ? '-' : kind === 'fax' ? (s.fax || '') : fallbackValue(el, s, shortSig(el));
          if (v) fallback.push(`${(sig.label || sig.aria || sig.placeholder || el.name || '').split(' | ')[0].replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20)}＝${v}`);
        }
      }
      if (!v) {
        if (required && !el.value && strongRequired(el, sig)) {
          // はっきり必須なのに入れる値がない欄は、空のまま送らない（要手動）
          customerOnly.push((shortSig(el) || el.name || '').replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20));
          if (kind && kind !== 'body') senderMissing.push(kind);
          missing.push(desc.slice(0, 40) || el.name);
        } else if (required && !el.value) missing.push(desc.slice(0, 40) || el.name);
        continue;
      }
      // 文字数の上限：maxlength 属性、または欄の説明（「1000文字以内」など）から読み取る
      const textLimit = (() => {
        const m = (sig.label + ' ' + sig.placeholder + ' ' + sig.nearby).match(/(\d{2,5})\s*(文字|字)\s*(以内|まで|以下)/);
        return m ? Number(m[1]) : 0;
      })();
      const limit = [Number(el.maxLength) > 0 ? Number(el.maxLength) : 0, textLimit].filter((n) => n > 0).sort((a, b) => a - b)[0] || 0;
      if (limit && v.length > limit) {
        if (kind === 'body' || kind === 'subject') {
          // 本文・件名は切り詰めて送らない（途中で切れた文章が届くのを防ぐ）
          overLimit.push({ field: kind === 'body' ? '本文' : '件名', limit, length: v.length });
          continue;
        }
        trimmed.push(`${(sig.label || el.name || kind).split(' | ')[0].slice(0, 20)}（${v.length}→${limit}文字）`);
        v = v.slice(0, limit);
      }
      setValue(el, v);
      filled.push({ label: kind || '補完', value: v.length > 60 ? v.slice(0, 60) + '…' : v,
        why: kind ? (t.reason || '') + (t.origKind && t.origKind !== kind ? `→並びから${kind}に補正` : '') : '' });
    }

    // ラジオボタン（問い合わせ種別、法人/個人 など）
    const radios = fields.filter((el) => el.type === 'radio');
    const rGroups = {};
    radios.forEach((r) => { (rGroups[r.name || r.id] = rGroups[r.name || r.id] || []).push(r); });
    for (const name in rGroups) {
      const g = rGroups[name];
      const labelOf = (r) => clean([...(r.labels || [])].map(textOf).join(' ') || r.value || describeSig(signals(r)) || textOf(r.parentElement));
      const preChecked = g.find((r) => r.checked);
      if (preChecked) {
        // あらかじめ選ばれているのが「物件仲介について」などで、「その他」などの合う選択肢があれば、そちらに替える
        const better = orderedPick(g, labelOf);
        const curOk = orderedPick([preChecked], labelOf) || /法人|企業|会社|メール|e-?mail/i.test(labelOf(preChecked));
        if (better && better !== preChecked && !curOk && !/性別|gender|男性|女性/i.test(labelOf(preChecked))) {
          check(better); filled.push({ label: '選択', value: labelOf(better).slice(0, 40) });
        }
        continue;
      }
      const gHead = shortSig(g[0]) + ' ' + textOf(g[0].closest('tr, dl, fieldset, .form-group, .form-item') || g[0].parentElement).slice(0, 40);
      // 性別：設定の性別を選ぶ
      if (/性別|gender|\bsex\b/i.test(gHead) || g.every((r) => /^(男|女|male|female|その他|回答しない|無回答)/i.test(labelOf(r)))) {
        const gp = s.gender && g.find((r) => labelOf(r).startsWith(s.gender.slice(0, 1)));
        if (gp) { check(gp); filled.push({ label: '性別', value: labelOf(gp).slice(0, 20) }); }
        continue;
      }
      // 従業員数（範囲の選択肢）
      if (/従業員|社員数|従業者|employees?/i.test(gHead)) {
        const n = Number(String(s.employees || '').replace(/[^0-9]/g, ''));
        const ep = n && g.find((r) => inRange(labelOf(r), n));
        if (ep) { check(ep); filled.push({ label: '従業員数', value: labelOf(ep).slice(0, 20) }); }
        continue;
      }
      const gReq = g.some((r) => r.required) || strongRequired(g[0], signals(g[0])) || /必須|required|\*|＊/i.test(gHead);
      // お客様向けの質問（入居予定・物件種別など）：任意なら触らない。必須なら送らずに要手動
      if (CUSTOMER_FIELD_RE.test(gHead) && !orderedPick(g, labelOf)) {
        if (gReq) { customerOnly.push(clean(gHead).slice(0, 20)); purposeHits.push(clean(gHead).slice(0, 20)); }
        continue;
      }
      const pick = orderedPick(g, labelOf) || g.find((r) => /法人|企業|会社/.test(labelOf(r))) ||
        g.find((r) => PREFERRED_OPTION_RE.test(labelOf(r)) && !AVOID_OPTION_RE.test(labelOf(r))) ||
        g.find((r) => /メール|e-?mail/i.test(labelOf(r))) || null;
      if (!pick) {
        // 合う選択肢がない：任意なら触らない。必須なら関係ない答えを選ばずに要手動
        if (gReq) customerOnly.push((clean(shortSig(g[0])) || clean(gHead)).replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20) + '（合う選択肢なし）');
        continue;
      }
      check(pick);
      filled.push({ label: '選択', value: labelOf(pick).slice(0, 40) });
    }

    // チェックボックス：同意欄はチェック。必須グループは1つ選ぶ
    const boxes = fields.filter((el) => el.type === 'checkbox');
    const consentBoxes = boxes.filter((cb) => CONSENT_RE.test(clean([...(cb.labels || [])].map(textOf).join(' ') + ' ' + describeSig(signals(cb)))));
    for (const cb of consentBoxes) { check(cb); filled.push({ label: '同意', value: describeSig(signals(cb)).slice(0, 40) }); }
    const bGroups = {};
    boxes.filter((cb) => !consentBoxes.includes(cb)).forEach((cb) => { const k = (cb.name || cb.id).replace(/\[\d*\]$/, ''); (bGroups[k] = bGroups[k] || []).push(cb); });
    for (const name in bGroups) {
      const g = bGroups[name];
      if (g.some((c) => c.checked)) continue;
      const head = g[0].closest('fieldset, tr, dl, .form-group, .form-item, .field') || (g[0].closest('li') && g[0].closest('li').parentElement && g[0].closest('li').parentElement.parentElement) || g[0].parentElement;
      const sig = signals(g[0]);
      const labelOf = (c) => clean([...(c.labels || [])].map(textOf).join(' ') || c.value);
      const headText = textOf(head).slice(0, 60);
      // 「お問い合わせ内容」「ご用件」「種別」などの選択は、必須の印がなくても（サーバー側で必須のことが多い）選ぶ
      const isTypeGroup = /お?問い?合わ?せ(内容|種別|項目|区分)|ご?用件|ご相談(内容|項目)|種別|区分|項目/.test(headText.split(/\n/)[0] + ' ' + shortSig(g[0]));
      const req = g.some((c) => c.required) || strongRequired(g[0], sig) || /必須|required|\*|＊/i.test(headText);
      if (!req && !isTypeGroup) continue;
      const neutral = orderedPick(g, labelOf);
      if (!neutral) {
        // 合う選択肢（その他・取材・広報・問い合わせ）がないときは、関係のない項目を選ばずに要手動にする
        // 任意の種別欄なら選ばずに送る（サイトが必須として断ったら、エラーの文から判断して要手動にする）
        if (req) customerOnly.push((textOf(head.querySelector('th, dt, legend')) || headText.split(/\n/)[0] || '選択項目').replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 20) + '（合う選択肢なし）');
        continue;
      }
      const pick = neutral;
      check(pick);
      filled.push({ label: '選択', value: labelOf(pick).slice(0, 40) });
    }

    return { ok: true, url: location.href, filled, missing, fallback, overLimit, trimmed, customerOnly, purposeHits, senderMissing, captcha: captchaType(), platform: platformOf(root), system: formSystem(root) };
  }

  function platformOf(root) {
    const form = root && (root.tagName === 'FORM' ? root : root.closest('form'));
    const action = form ? (form.getAttribute('action') || '') : '';
    if (/\/contact\/sendmail\/?$/.test(action) && form.querySelector('input[name=token]')) return 'goope';
    if (/wix\.com|wixsite/.test(location.host + action)) return 'wix';
    if (/jimdo/.test(location.host + action)) return 'jimdo';
    if (/peraichi/.test(location.host + action)) return 'peraichi';
    return '';
  }

  // =====================================================================
  // フォームシステム（フォームを作っている仕組み）
  // 会社ごとの例外ではなく、仕組みごとに「見分け方」と「送信後の結果の読み方」を持つ。
  // 見分けられないときは generic（今までの汎用処理）。result() が null を返したときも汎用処理で判定する。
  // =====================================================================

  const shown = (sel) => [...document.querySelectorAll(sel)].some(visible);
  const shownText = (sel) => [...document.querySelectorAll(sel)].filter(visible).map(textOf).join(' ').slice(0, 150);
  const generator = () => ((document.querySelector('meta[name=generator]') || {}).content || '');
  const SYSTEMS = [
    {
      id: 'cf7', name: 'Contact Form 7',
      detect: (f) => !!(f && (f.matches('form.wpcf7-form') || f.closest('.wpcf7'))),
      // 結果はフォーム自体の data-status / クラスが持っている（同じ画面のまま）
      result: () => {
        const f = document.querySelector('form.wpcf7-form');
        if (!f || !window.__fsPressedAt) return null;
        const st = f.getAttribute('data-status') || ((f.className.match(/\b(sent|invalid|unaccepted|spam|failed|aborted|submitting)\b/) || [])[1]) || '';
        const out = clean(textOf(f.querySelector('.wpcf7-response-output') || f).slice(0, 150));
        if (st === 'sent') return { state: 'thanks', via: 'Contact Form 7 の送信結果（sent）', strength: 'strong' };
        if (/^(invalid|unaccepted)$/.test(st)) return { state: 'error', message: out || '入力内容に誤りがあります（Contact Form 7）' };
        if (/^(spam|failed|aborted)$/.test(st)) return { state: 'error', rejected: true, message: 'サイト側で送信が受け付けられませんでした（' + st + '）: ' + out };
        if (st === 'submitting') return { state: 'unknown', sameDoc: true };
        return null;
      }
    },
    {
      id: 'mwwp', name: 'MW WP Form',
      detect: (f) => !!(f && (f.closest('.mw_wp_form') || f.querySelector('input[name="mw-wp-form-form-id"], input[name="mw_wp_form_token"], input[name^="mwf_"]'))),
      // 確認・完了は外側の箱のクラス（mw_wp_form_confirm / mw_wp_form_complete）で分かる
      result: () => {
        if (shown('.mw_wp_form_complete')) return { state: 'thanks', via: 'MW WP Form の完了画面（mw_wp_form_complete）', strength: 'strong' };
        if (shown('.mw_wp_form_confirm') && findSubmit(document.body)) return { state: 'confirm', via: 'MW WP Form の確認画面' };
        if (shown('.mw_wp_form .error')) return { state: 'error', message: shownText('.mw_wp_form .error') };
        return null;
      }
    },
    {
      id: 'snowmonkey', name: 'Snow Monkey Forms',
      detect: (f) => !!(f && (f.matches('.snow-monkey-form') || f.closest('.snow-monkey-form'))),
      // フォームの data-screen が input / confirm / complete / invalid / systemerror
      result: () => {
        const f = document.querySelector('.snow-monkey-form');
        const sc = f && f.getAttribute('data-screen');
        if (!sc) return null;
        if (sc === 'complete') return { state: 'thanks', via: 'Snow Monkey Forms の完了画面（data-screen=complete）', strength: 'strong' };
        if (sc === 'confirm') return { state: 'confirm', via: 'Snow Monkey Forms の確認画面' };
        if (sc === 'invalid') return { state: 'error', message: shownText('.smf-error-messages') || '入力内容に誤りがあります（Snow Monkey Forms）' };
        if (sc === 'systemerror') return { state: 'error', rejected: true, message: 'サイト側で送信が受け付けられませんでした（Snow Monkey Forms: systemerror）' };
        return null;
      }
    },
    {
      id: 'wpforms', name: 'WPForms',
      detect: (f) => !!(f && (f.matches('.wpforms-form') || f.closest('.wpforms-container'))),
      result: () => {
        if (shown('.wpforms-confirmation-container, .wpforms-confirmation-container-full')) return { state: 'thanks', via: 'WPForms の完了表示', strength: 'strong' };
        if (shown('.wpforms-error, label.wpforms-error, .wpforms-error-container')) return { state: 'error', message: shownText('.wpforms-error, .wpforms-error-container') };
        return null;
      }
    },
    {
      id: 'hubspot', name: 'HubSpot Forms',
      detect: (f) => !!(f && (f.matches('.hs-form, form[id^=hsForm_], [data-hs-cf-bound]') || /hsforms|hubspot/i.test(f.getAttribute('action') || ''))),
      result: () => {
        if (shown('.submitted-message, .hs-form__thankyou, .hs-form-thank-you')) return { state: 'thanks', via: 'HubSpot の完了表示', strength: 'strong' };
        if (shown('.hs-error-msgs, .hs-error-msg')) return { state: 'error', message: shownText('.hs-error-msgs, .hs-error-msg') };
        return null;
      }
    },
    {
      id: 'gform', name: 'Googleフォーム',
      detect: () => location.host === 'docs.google.com' && /\/forms\//.test(location.pathname),
      result: () => (location.host === 'docs.google.com' && /\/formResponse/.test(location.pathname)
        ? { state: 'thanks', via: 'Googleフォームの回答記録画面（formResponse）', strength: 'strong' } : null)
    },
    { id: 'formrun', name: 'formrun', detect: (f) => /(^|\.)form\.run$/.test(location.host) || !!(f && f.matches('[data-formrun-form], .formrun')) },
    { id: 'mailformpro', name: 'メールフォームプロ', detect: (f) => !!(f && (f.id === 'mailformpro' || /mailformpro/i.test(f.getAttribute('action') || ''))) },
    { id: 'tayori', name: 'Tayori', detect: () => /tayori\.com$/.test(location.host) },
    {
      id: 'wix', name: 'Wix',
      detect: () => /wixsite|wix\.com|wixstatic/.test(location.host) || /Wix\.com/i.test(generator()),
      // Wix のフォームは送信後も同じ画面のまま。完了メッセージ（送信前は visibility:hidden の文字部品）が見えるようになるか、
      // 入力に問題のある欄に aria-invalid=true が付く
      result: () => {
        if (!window.__fsPressedAt || !(/wixsite|wix\.com|wixstatic/.test(location.host) || /Wix\.com/i.test(generator()))) return null;
        const base = window.__fsBaseText || '';
        for (const f of document.querySelectorAll('form')) {
          const msg = [...f.querySelectorAll('.wixui-rich-text, [data-testid=richTextElement], [data-hook*=success], [role=status], [role=alert]')]
            .filter(visible).map(textOf).find((t) => t && THANKS_RE.test(t) && !base.includes(t));
          if (msg) return { state: 'thanks', via: 'Wixフォームの完了メッセージ「' + msg.slice(0, 30) + '」', strength: 'strong' };
        }
        const dlg = [...document.querySelectorAll('#POPUPS_ROOT, [data-testid=lightbox], [role=dialog]')].filter(visible).map(textOf).join(' ');
        if (THANKS_RE.test(dlg) && !base.includes(quoteThanks(dlg))) return { state: 'thanks', via: 'Wixのポップアップの完了文言「' + quoteThanks(dlg) + '」', strength: 'medium' };
        const bad = [...document.querySelectorAll('form input, form textarea, form select')].filter((e) => e.getAttribute('aria-invalid') === 'true' && visible(e));
        if (bad.length) {
          const names = bad.map((e) => (shortSig(e) || e.name || e.type || '').replace(/[（(]?必須[）)]?|[*＊※]/g, '').trim().slice(0, 15)).filter(Boolean);
          return { state: 'error', message: '送信ボタンを押しましたが、入力に問題のある欄があり送られていません（Wix）: ' + [...new Set(names)].slice(0, 4).join(' / ') };
        }
        return null;
      }
    },
    { id: 'studio', name: 'STUDIO', detect: () => /\.studio\.site$/.test(location.host) || /STUDIO/.test(generator()) },
    { id: 'jimdo', name: 'Jimdo', detect: () => /jimdo/.test(location.host) || /Jimdo/i.test(generator()) },
    { id: 'peraichi', name: 'ペライチ', detect: () => /peraichi/.test(location.host) },
    { id: 'goope', name: 'グーペ', detect: (f) => platformOf(f) === 'goope' }
  ];
  // 仕組みが分からないときの分類（汎用処理で扱う）
  function genericKind(root) {
    const form = root && (root.tagName === 'FORM' ? root : root.closest('form'));
    if (window !== window.top) return 'iframe';
    if (!form) return 'js';
    if (/\.(php|cgi)(\?|$)/i.test(form.getAttribute('action') || '')) return 'php';
    return 'generic';
  }
  const GENERIC_NAMES = { iframe: 'iframe埋め込み（不明）', js: 'JavaScriptフォーム', php: '独自PHP/CGIフォーム', generic: '汎用' };
  function formSystem(root) {
    for (const sy of SYSTEMS) { try { if (sy.detect(root)) return sy.id; } catch (e) { /* noop */ } }
    return genericKind(root);
  }
  const systemName = (id) => (SYSTEMS.find((x) => x.id === id) || {}).name || GENERIC_NAMES[id] || id;
  // 送信後：ページにある仕組みの印から結果を読む（フォームが消えた後の画面でも読めるよう、ページ全体で探す）
  function systemResult() {
    for (const sy of SYSTEMS) {
      if (!sy.result) continue;
      let r = null;
      try { r = sy.result(); } catch (e) { r = null; }
      if (r) return Object.assign({ system: sy.id }, r);
    }
    return null;
  }

  // 送信後にエラーが出た欄を補って、もう一度入力する
  function refill(sender, body) {
    return fill(sender, body);
  }

  // =====================================================================
  // 送信
  // =====================================================================

  const THANKS_URL_RE = /thanks?|thank[-_]?you|complete|completion|finish|done|success|sent|kanryo|kanryou|end\b|result/i;
  const quoteThanks = (t) => { const i = t.search(THANKS_RE); return i < 0 ? '' : clean(t.slice(Math.max(0, i - 5), i + 25)); };
  const errorTexts = () => [...document.querySelectorAll('.error, .err, .errors, .wpcf7-not-valid-tip, .mw_wp_form .error, [role=alert], .is-error, .invalid-feedback, .hs-error-msgs, .help-block, .error-message, .errMsg, [class*=error], #mfp_error, .mfp_err, [class*=mfp_err], .formError, [class*=alert-danger]')]
    .filter(visible).map(textOf).filter((t) => t && t.length < 200);

  function submit() {
    const root = findForm();
    const btn = (root && findSubmit(root)) || findSubmit(document.body);
    if (!btn) return { ok: false, error: '送信ボタンが見つかりません' };
    // 無効化されたボタンは、入力イベント後に有効になることがあるので解除を試みない（未入力の目印）
    if (btn.disabled) return { ok: false, error: '送信ボタンが押せない状態です（未入力の必須項目がある可能性）' };
    // ブラウザの入力チェック（必須・形式）で止まる欄があれば、押しても送られないので先に知らせる
    const form = root && (root.tagName === 'FORM' ? root : root.closest('form'));
    if (form && typeof form.checkValidity === 'function' && !form.checkValidity()) {
      const bad = [...form.elements].filter((e) => e.willValidate && !e.checkValidity()).map((e) => clean(([...(e.labels || [])].map(textOf).join(' ') || e.name || e.id) + '：' + e.validationMessage).slice(0, 60));
      return { ok: false, invalid: true, error: '入力チェックで止まる欄があります: ' + bad.slice(0, 4).join(' / ') };
    }
    if (form) form.target = '_self';   // 別タブに開く送信先は同じタブで開く
    // 押す前の画面を覚えておく（同じ画面のまま「ありがとう」等の文言やエラー表示が元からあった場合に、誤って判定しないため）
    window.__fsPressedAt = Date.now();
    window.__fsBaseText = pageText();
    window.__fsBaseErrors = errorTexts();
    document.documentElement.removeAttribute('data-fs-dialog');
    btn.click();
    return { ok: true, button: clean(btn.innerText || btn.value || ''), preThanks: THANKS_RE.test(window.__fsBaseText) };
  }

  function afterSubmit(preThanks) {
    const text = pageText();
    const form = findForm();
    const sameDoc = !!window.__fsPressedAt;           // 押した後も同じ画面のまま（画面が切り替わっていない）
    const base = sameDoc ? (window.__fsBaseText || '') : '';
    const dialog = document.documentElement.getAttribute('data-fs-dialog') || '';
    if (dialog && THANKS_RE.test(dialog)) return { state: 'thanks', via: 'ダイアログの完了文言「' + dialog.slice(0, 30) + '」', strength: 'medium' };
    if (dialog && /エラー|error|入力してください|必須|正しく|失敗|できません/.test(dialog)) return { state: 'error', message: dialog.slice(0, 150) };
    // フォームシステム固有の結果（CF7 の data-status、MW WP Form の完了クラスなど）。いちばん確かな根拠なので先に見る
    const sys = systemResult();
    if (sys) return sys;
    // 確認画面（入力欄がなく、送信ボタンがある）を、完了画面より先に見る
    const isSearch = (el) => el.type === 'search' || /^(q|s|search|keyword|kw)$/i.test(el.name || '') || !!el.closest('[role=search], form[action*=search], .search, #search');
    const editable = [...document.querySelectorAll('textarea, input[type=text], input[type=email], input[type=tel]')].filter((el) => visible(el) && !isSearch(el)).length;
    const btn = findSubmit(document.body);
    if (btn && editable === 0 && CONFIRM_PAGE_RE.test(text) && /送信|submit|send|確定|申し?込/i.test(btn.innerText || btn.value || '')) {
      return { state: 'confirm' };
    }
    // 同じページ内で完了メッセージが出るタイプ
    const msgs = [...document.querySelectorAll('.wpcf7-response-output, .mw_wp_form_complete, .hs-form__thankyou, .submitted-message, [class*=thanks], [class*=complete], [class*=success], [role=status], [role=alert]')]
      .filter(visible).map(textOf).join(' ');
    const fresh = (t) => !sameDoc || !base.includes(t);
    if (THANKS_RE.test(msgs) && fresh(msgs.slice(0, 80))) return { state: 'thanks', via: '完了メッセージ欄に新しく出た文言「' + quoteThanks(msgs) + '」', strength: 'medium' };
    // 同じ画面のままフォームが消えて「ありがとう」等が出た（押す前から書いてあった文言は数えない）
    if (sameDoc && !form && THANKS_RE.test(text) && !THANKS_RE.test(base)) return { state: 'thanks', via: 'フォームが消えて完了文言が出た「' + quoteThanks(text) + '」', strength: 'medium' };
    // 画面が切り替わり、フォームがなく「ありがとう」等が出ている
    if (!sameDoc && !form && THANKS_RE.test(text)) {
      const thanksUrl = THANKS_URL_RE.test(location.pathname + location.search);
      // 見出し・メニュー・フッター・サイドバーを除いた本体に完了文言があるか（「ご来店ありがとうございます」のような飾りの文を数えない）
      let main = document.body ? document.body.innerText : '';
      document.querySelectorAll('header, footer, nav, aside, [role=banner], [role=contentinfo], [role=navigation]').forEach((x) => { const t = x.innerText; if (t) main = main.split(t).join(' '); });
      const inMain = THANKS_RE.test(clean(main));
      // 根拠が弱い：送信前のページにも同じ文言があった／完了らしいURLでなく、文言が本体になくフッターなどにしかない
      const weak = !thanksUrl && (!!preThanks || !inMain);
      return { state: 'thanks', via: (thanksUrl ? '完了らしいURL（' + location.pathname.slice(0, 40) + '）と' : '画面遷移後の') + '完了文言「' + quoteThanks(text) + '」' + (weak ? (preThanks ? '（送信前のページにも同じ文言あり）' : '（文言がメニュー・フッターにしかない）') : ''), strength: weak ? 'weak' : (thanksUrl ? 'strong' : 'medium'), weak };
    }
    const baseErr = sameDoc ? (window.__fsBaseErrors || []) : [];
    const err = errorTexts().filter((t) => !baseErr.includes(t));
    if (err.length) return { state: 'error', message: [...new Set(err)].slice(0, 3).join(' / ') };
    if (btn && editable === 0 && /送信|submit|send/i.test(btn.innerText || btn.value || '') && CONFIRM_PAGE_RE.test(text)) return { state: 'confirm' };
    if (form) return { state: 'form', sameDoc };
    return { state: 'unknown', sameDoc };
  }

  function clickConfirmSend() {
    const f = [...document.forms].find((x) => findSubmit(x));
    const btn = (f && findSubmit(f)) || findSubmit(document.body);
    if (!btn) return { ok: false };
    window.__fsPressedAt = Date.now();
    window.__fsBaseText = pageText();
    window.__fsBaseErrors = errorTexts();
    btn.click();
    return { ok: true, button: clean(btn.innerText || btn.value || '') };
  }

  // 入力エラーの文に名前が出ている欄のうち、まだ空のもの（直せていない欄）
  function unresolved(message) {
    const root = findForm();
    if (!root) return [];
    const msg = clean(message || '');
    const out = [];
    const seenGroup = new Set();
    for (const el of inputsIn(root)) {
      const ty = (el.type || '').toLowerCase();
      const isChoice = ['checkbox', 'radio'].includes(ty);
      if (isChoice) { if (seenGroup.has(el.name)) continue; seenGroup.add(el.name); }
      const empty = ['checkbox', 'radio'].includes(ty)
        ? !root.querySelectorAll(`input[name="${CSS.escape(el.name || '')}"]:checked`).length
        : el.tagName === 'SELECT' ? el.selectedIndex <= 0 && !el.value : !String(el.value || '').trim();
      if (!empty) continue;
      const box = el.closest('tr, dl, fieldset, .form-group, .form-item');
      const head = box && box.querySelector('th, dt, legend');
      const names = (isChoice && head ? [textOf(head)] : [shortSig(el), textOf((el.closest('tr, dl, fieldset, .form-group, .form-item') || {}).querySelector ? el.closest('tr, dl, fieldset, .form-group, .form-item').querySelector('th, dt, legend, label') : null)])
        .map((x) => clean(x || '').replace(/[（(]?必須[）)]?|[*＊※:：]/g, '').trim()).filter((x) => x.length >= 2);
      if (names.some((n) => msg.includes(n.slice(0, 12))) || el.getAttribute('aria-invalid') === 'true') out.push(names[0] || el.name);
    }
    return [...new Set(out)].slice(0, 5);
  }

  window.__FS = { openPopup, captchaSolved, scan, fill, refill, submit, afterSubmit, clickConfirmSend, captchaType, classify, findForm, unresolved, formSystem, systemName };
})();
