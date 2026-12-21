// 回帰テストのケース一覧（node tests/run.js で実行）
// page   : tests/ からのパス。https://fs.test/<page> として開く（本物のサイトには一切アクセスしない）
// scan   : フォーム探索・営業禁止の判定の期待値
// fill   : 入力結果の期待値。byKind は「項目の種類 → 入った値」（true は「何か入った」）、system はフォームの仕組み
// after  : 送信ボタンを押した後の判定。dom は「押した後に画面で起きること」を再現するスクリプト（画面遷移しないフォーム用）。
//          dom がなければ、フォームの送信先（tests/ 内の別のHTML）に実際に遷移する。confirmSend で確認画面の「送信する」も押す
// 不具合が見つかったら：そのページを tests/snapshots/ に保存し、ここに期待値を1件追加する
const PRESS = 'document.addEventListener("submit", (e) => e.preventDefault(), true);';

module.exports = [
  // ---- 実サイトのスナップショット ----
  {
    name: 'CF7（幸成不動産）：電話3分割・フリガナ・送信結果 sent を完了とみなす',
    page: 'snapshots/kousei.html',
    scan: { hasForm: true, refusal: null },
    fill: { system: 'cf7', byKind: { fullName: '酒井 海斗', fullNameKana: 'サカイ カイト', email: 'k.sakai@sss-web.jp', body: true }, customerOnly: [] },
    after: { dom: 'document.querySelector("form.wpcf7-form").setAttribute("data-status", "sent")', expect: { state: 'thanks', strength: 'strong', system: 'cf7' } }
  },
  {
    name: 'CF7（幸成不動産）：spam 判定はサイト側の拒否（E10）',
    page: 'snapshots/kousei.html',
    after: { dom: 'document.querySelector("form.wpcf7-form").setAttribute("data-status", "spam")', expect: { state: 'error', rejected: true } }
  },
  {
    name: '「営利目的・商用利用は固くお断り」（エム‐プラン）→ 営業禁止',
    page: 'snapshots/mplan.html',
    scan: { hasForm: true, refusal: (v) => !!v }
  },
  {
    name: '問い合わせ内容の選択肢から「その他」を選ぶ・任意の入居予定時期は触らない（ウイングライフ）',
    page: 'snapshots/winglife.html',
    scan: { hasForm: true, refusal: null },
    fill: { byKind: { '選択': 'その他', fullName: '酒井 海斗', phone: '03' }, customerOnly: [] }
  },

  // ---- 作成したテストページ ----
  {
    name: '汎用フォーム → 確認画面 → 完了URL（根拠：強）',
    page: 'fixtures/generic-confirm.html',
    fill: { system: 'generic', byKind: { company: '株式会社SSS', fullName: '酒井 海斗', email: 'k.sakai@sss-web.jp', phone: true, body: true } },
    after: { expect: { state: 'confirm' }, confirmSend: { expect: { state: 'thanks', strength: 'strong' } } }
  },
  {
    name: '送信後にトップへ戻り、フッターにしか「ありがとう」がない → 根拠が弱い（要確認 E09）',
    page: 'fixtures/generic-to-top.html',
    after: { expect: { state: 'thanks', strength: 'weak' } }
  },
  {
    name: '送信前から「ありがとうございます」がある同じ画面で、何も変わらない → 完了にしない',
    page: 'fixtures/pre-thanks-same-page.html',
    after: { dom: '', expect: { state: (v) => v !== 'thanks' } }
  },
  {
    name: 'MW WP Form：仕組みを判定し、完了クラスで完了（フッターの文言は使わない）',
    page: 'fixtures/mwwp.html',
    fill: { system: 'mwwp', byKind: { company: '株式会社SSS', email: 'k.sakai@sss-web.jp', body: true } },
    after: { expect: { state: 'thanks', strength: 'strong', system: 'mwwp' } }
  },
  {
    name: 'MW WP Form：確認画面を確認画面として読む',
    page: 'fixtures/mwwp.html',
    before: 'document.querySelector("form").action = "/fixtures/after/mwwp-confirm.html"',
    after: { expect: { state: 'confirm' }, confirmSend: { expect: { state: 'thanks', system: 'mwwp' } } }
  },
  {
    name: 'Snow Monkey Forms：data-screen=complete で完了',
    page: 'fixtures/snowmonkey.html',
    fill: { system: 'snowmonkey', byKind: { company: '株式会社SSS', email: 'k.sakai@sss-web.jp', body: true } },
    after: { dom: 'document.querySelector(".snow-monkey-form").setAttribute("data-screen", "complete")', expect: { state: 'thanks', strength: 'strong' } }
  },
  {
    name: 'Snow Monkey Forms：data-screen=invalid は入力エラー',
    page: 'fixtures/snowmonkey.html',
    after: { dom: 'document.querySelector(".snow-monkey-form").setAttribute("data-screen", "invalid")', expect: { state: 'error' } }
  },
  {
    name: 'WPForms：完了表示で完了',
    page: 'fixtures/wpforms.html',
    fill: { system: 'wpforms', byKind: { email: 'k.sakai@sss-web.jp', body: true } },
    after: { dom: 'document.querySelector(".wpforms-container").insertAdjacentHTML("beforeend", "<div class=\\"wpforms-confirmation-container-full\\">送信しました</div>")', expect: { state: 'thanks', strength: 'strong' } }
  },
  {
    name: '入力エラーが出た（同じ画面）→ error',
    page: 'fixtures/generic-to-top.html',
    after: { dom: 'document.querySelector("form").insertAdjacentHTML("afterbegin", "<p class=\\"error\\">メールアドレスの形式が正しくありません</p>")', expect: { state: 'error' } }
  },
  {
    name: '営業お断りの明記 → 営業禁止',
    page: 'fixtures/refusal.html',
    scan: { refusal: (v) => !!v }
  },
  {
    name: '「営業時間」「無断転載はご遠慮」は営業禁止にしない',
    page: 'fixtures/not-refusal.html',
    scan: { refusal: null, hasForm: true }
  },
  {
    name: '検索・メルマガ・問い合わせの3つのフォームから問い合わせを選ぶ（独自PHP）',
    page: 'fixtures/multi-form.html',
    fill: { system: 'php', byKind: { company: '株式会社SSS', department: '営業部', lastName: '酒井', firstName: '海斗', email: 'k.sakai@sss-web.jp', body: true } }
  },
  {
    name: '予約日・症状が必須の予約フォームしかない → 問い合わせフォームとして扱わず、用途不適合（E04）として記録',
    page: 'fixtures/reservation.html',
    scan: { hasForm: false, purposeReject: (v) => !!v }
  },
  {
    name: '一般の問い合わせフォームに必須の予約日がある → 送らずに要手動（用途不適合 E04）',
    page: 'fixtures/contact-with-date.html',
    scan: { hasForm: true },
    fill: { purposeHits: (v) => v.length > 0 }
  },
  {
    name: 'FAX必須で送信者にFAXが未登録 → 送信者情報の不一致（E14）',
    page: 'fixtures/fax-required.html',
    sender: { fax: '' },
    fill: { senderMissing: ['fax'], purposeHits: [] }
  },
  {
    name: '住所が都道府県・市区町村・番地・建物に分かれている',
    page: 'fixtures/split-address.html',
    fill: { byKind: { prefecture: '東京都', city: '渋谷区', street: '神宮前6-23-4 桑野ビル', zip: '150', phone: '03' } }
  },

  // ---- Wix などで見落としていた形（2026/12 実行ログの検証から） ----
  {
    name: 'Wix：メニューの項目が隠れていても「お問い合わせ」リンクを拾う／「リフォーム」「platform」はフォームの候補にしない',
    page: 'fixtures/wix/menu-hidden.html',
    scan: {
      hasForm: false,
      links: (v) => v.length > 0 && /blank-1/.test(v[0]) && !v.some((u) => /reform|platform/.test(u)),
      guesses: (v) => v[0] === 'https://fs.test/'
    }
  },
  {
    name: 'Wix：フォームがポップアップ（ライトボックス）の中にある → 開くボタンを見つける',
    page: 'fixtures/wix/popup.html',
    scan: { hasForm: false, popups: 1 }
  },
  {
    name: 'Wix：ポップアップを開くとフォームが見つかり、入力できる',
    page: 'fixtures/wix/popup.html',
    before: 'window.__FS.openPopup()',
    scan: { hasForm: true },
    fill: { system: 'wix', byKind: { lastName: '酒井', firstName: '海斗', email: 'k.sakai@sss-web.jp', body: true }, customerOnly: [] }
  },
  {
    name: 'Wix：label のない入力欄は、横に置かれた見出し（お名前 *・住所 * など）で判定する',
    page: 'fixtures/wix/contact-nolabel.html',
    scan: { hasForm: true },
    fill: { system: 'wix', byKind: { fullName: '酒井 海斗', email: 'k.sakai@sss-web.jp', phone: true, address: true, subject: 'テスト件名', body: true }, customerOnly: [], missing: [] }
  },
  {
    name: 'Wix：送信後に隠れていた「メッセージが送信されました」が見えたら完了（根拠：強）',
    page: 'fixtures/wix/contact-nolabel.html',
    after: { dom: 'document.getElementById("comp-success").style.visibility = "visible"', expect: { state: 'thanks', strength: 'strong', system: 'wix' } }
  },
  {
    name: 'Wix：送信後に欄が aria-invalid になったら入力エラー（押したのに送られていない）',
    page: 'fixtures/wix/contact-nolabel.html',
    after: { dom: 'document.getElementById("input_comp-kge4jym31").setAttribute("aria-invalid", "true")', expect: { state: 'error', system: 'wix' } }
  },
  {
    name: 'Wix：何も変わらなければ完了にしない',
    page: 'fixtures/wix/contact-nolabel.html',
    after: { dom: '', expect: { state: (v) => v !== 'thanks' } }
  },
  {
    name: '必須の1行欄「依頼内容」は件名として埋める（本文は複数行の欄）',
    page: 'fixtures/wix/irai.html',
    fill: { byKind: { fullName: '酒井 海斗', subject: 'テスト件名', body: true }, customerOnly: [] }
  },
  {
    name: '複数行の欄がなく「ご依頼内容」1行欄しかない → 本文として扱う（件名だけ送らない）',
    page: 'fixtures/wix/irai-only.html',
    fill: { byKind: { body: true, subject: (v) => v === undefined } }
  },
  {
    name: '「お断りいただいた後の無理な勧誘などもありません」「無理な売り込みは一切しません」は営業禁止にしない',
    page: 'fixtures/wix/faq-promise.html',
    scan: { hasForm: true, refusal: null }
  },
  {
    name: '「24時間営業／現金不可」「深夜営業」は営業禁止にしない（無人のアイス屋さん）',
    page: 'fixtures/open-24h.html',
    scan: { hasForm: true, refusal: null }
  },
  {
    name: 'サーバーに弾かれた画面（403 Forbidden）は「フォームなし」にせず、開き直しの対象にする',
    page: 'fixtures/blocked.html',
    scan: { blocked: (v) => !!v, hasForm: false }
  },
  {
    name: '普通のページは弾かれた画面と判定しない',
    page: 'fixtures/fax-required.html',
    scan: { blocked: '' }
  },
  {
    name: '送信先が mailto: のフォーム（メールソフトが開くだけ）は、送れるフォームとして扱わない',
    page: 'fixtures/mailto-form.html',
    scan: { hasForm: false, mailtoForm: true }
  },
  {
    name: 'フォームズ（formzu）：見出しのない電話3分割（tkph）を電話番号として入れる',
    page: 'fixtures/formzu.html',
    fill: { byKind: { fullName: '酒井 海斗', email: 'k.sakai@sss-web.jp', phone: '03', body: true }, customerOnly: [] }
  }
];
module.exports.PRESS = PRESS;
