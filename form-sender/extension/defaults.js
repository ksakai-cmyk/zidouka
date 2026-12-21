// 初期設定（この拡張機能を最初に入れたときから、管理用スプレッドシートにつながるようにする）
// 別のスプレッドシートで使うときは、設定画面で上書きできます。
self.FS_DEFAULTS = {
  source: 'sheet',
  gasUrl: 'https://script.google.com/macros/s/AKfycbyHBdFCgH-QXNWz1DF-kH_w8Jp4rlU1hR8Itu1zQiFd7URJu40qJjP63UOVPGeExnuN7g/exec',
  apiKey: 'gReb8k5WOWrgkjQJ7U75pbFz'
};

// 本文の雛形（設定画面で変更できます）。{会社名}{宛名}{ジャンル} の3か所だけが差し替わります
self.FS_TEMPLATE = {
  "subject": "Yahoo!Japan【{ジャンル}】特集について",
  "body": "{会社名}\n{宛名}\n\nお世話になっております。\n株式会社SSSの酒井と申します。\n\n現在、Yahoo!Japanにて新たに立ち上げております。\n【{ジャンル}】特集において、ぜひ{会社名}様を選出企業としてご紹介させていただきたく、ご連絡いたしました。\n\n────────────────────\n【本件の概要】\n\n・掲載内容：【{ジャンル}】特集へのご紹介\n・掲載先：  全国的にYahoo!Japanトップページでのご紹介を予定しております。\n・費用： 初期費用・固定費は一切頂かず、成果報酬のみでのご紹介となります。\n\n※本件は、広告枠やSEO・MEO対策、リスティング広告などのご案内ではございません。\n────────────────────\n\nまずは10〜20分ほど、掲載内容の概要をご説明できればと存じます。\nご都合がよろしければ、下記の日程調整URLよりご都合の良い日時をご選択いただけますでしょうか。\n\n▼オンライン面談・お電話の日程調整URL\nhttps://timerex.net/s/k.sakai_f10c_b138/197e276f\n\n※URLからのご調整が難しい場合は、本メールへのご返信にて候補日をいくつかお知らせいただけますと幸いです。\n\nご多忙のところ恐縮ですが、ご確認のほどよろしくお願いいたします。\n何卒よろしくお願いいたします。\n\n=====================================\n株式会社SSS\n営業部　課長\n酒井 海斗 sakai kaito\n〒150-0001\n東京都渋谷区神宮前6-23-4 桑野ビル\nTel：03-6670-2440\nFAX：03-6745-8439\nMail：k.sakai@sss-web.jp\nHP： https://sss-web.jp/\n====================================="
};

// 最初から入っている送信者（酒井・宮本・新垣）。雛形は送信者ごとに複数（A・B…）持てる
self.FS_DEFAULT_PROFILES = [{
  id: '酒井', website: 'https://sss-web.jp/', company: '株式会社SSS', companyKana: 'カブシキガイシャエスエスエス', companyHira: 'かぶしきがいしゃえすえすえす',
  department: '営業部', position: '課長', gender: '男性', employees: '25名', fax: '03-6745-8439',
  lastName: '酒井', firstName: '海斗', lastNameKana: 'サカイ', firstNameKana: 'カイト', lastNameHira: 'さかい', firstNameHira: 'かいと',
  email: 'k.sakai@sss-web.jp', phone: '03-6670-2440', zip: '150-0001', prefecture: '東京都', address: '渋谷区神宮前6-23-4 桑野ビル',
  templates: [{ name: 'A', subject: self.FS_TEMPLATE.subject, body: self.FS_TEMPLATE.body }],
  templateName: 'A'
}, {
  id: '宮本', website: 'https://mirai-value.com/', company: '株式会社ミライバリュー', companyKana: 'カブシキガイシャミライバリュー', companyHira: 'かぶしきがいしゃみらいばりゅー',
  department: '営業部', position: '主任', gender: '男性', employees: '25', fax: '',
  lastName: '宮本', firstName: '航平', lastNameKana: 'ミヤモト', firstNameKana: 'コウヘイ', lastNameHira: 'みやもと', firstNameHira: 'こうへい',
  email: 'k.miyamoto@mirai-value.com', phone: '080-8567-2430', zip: '107-6012', prefecture: '東京都', address: '港区赤坂1-12-32 アーク森ビル 12F',
  templates: [],
  templateName: ''
}, {
  id: '新垣', website: 'https://mirai-value.com/', company: '株式会社ミライバリュー', companyKana: 'カブシキガイシャミライバリュー', companyHira: 'かぶしきがいしゃみらいばりゅー',
  department: '営業部', position: '主任', gender: '男性', employees: '25', fax: '',
  lastName: '新垣', firstName: '翔', lastNameKana: 'アラガキ', firstNameKana: 'ショウ', lastNameHira: 'あらがき', firstNameHira: 'しょう',
  email: 's.aragaki@mirai-value.com', phone: '080-2332-1868', zip: '107-6012', prefecture: '東京都', address: '港区赤坂1-12-32 アーク森ビル 12F',
  templates: [],
  templateName: ''
}];

// 保存済みの設定から送信者一覧を取り出す（古い形式の設定もここで新しい形にそろえる）
self.FS_profiles = function (s) {
  s = s || {};
  let list = Array.isArray(s.profiles) ? s.profiles.map((p) => Object.assign({}, p)) : [];
  const filled = list.some((p) => p.company || p.lastName || p.email);
  if (!filled) return JSON.parse(JSON.stringify(self.FS_DEFAULT_PROFILES));
  list.forEach((p) => {
    // 後から追加した項目（性別・従業員数）を、最初から入っていた送信者に補う
    const d = self.FS_DEFAULT_PROFILES.find((x) => x.id === p.id);
    if (d) ['gender', 'employees', 'fax'].forEach((k) => { if (p[k] == null) p[k] = d[k]; });
    if (!Array.isArray(p.templates)) {
      const old = p.template || s.template;
      p.templates = old && old.body ? [{ name: 'A', subject: old.subject || '', body: old.body }] : [];
      delete p.template;
    }
    if (!p.templates.some((t) => t.name === p.templateName)) p.templateName = p.templates[0] ? p.templates[0].name : '';
  });
  return list;
};
