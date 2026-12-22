/**
 * 営業アプローチ 統合ブック（ハブ） v1.1.0
 *
 * ① リスト作成（list-scraper）の結果を「取込」タブに貼るか、ツールから直接送る → 重複を除いて「マスター」にストックする
 * ①' ダッシュボードで案件と件数を選んで「実行する」に印 → ストックの古い順にその件数だけ次へ流す
 * ② OFZA 照合ツールの「対象ブック固定モード」で「OFZA確認」タブを照合してもらい、結果をマスターに戻す
 * ③ 振り分け：OFZA の結果・営業お断りの文面・連絡先から、送る手段（フォーム → メール → DM）を決める
 * ④ 手段の順に、フォーム送信ツール・一括送信ツールの「今の管理ブック」へ行を足す（ツールは改修しない）
 * ⑤ 各ツールの結果（送信済み・フォームなし・エラー など）をマスターに戻し、次の手段へ進める
 *
 * 守っていること
 *  - 各ツールのブックには「新しい行を足す」ことと「読む」ことだけをする。ツールが書く状態の列には書かない
 *  - 列は見出しの名前で探す。見出しが想定と違えば、そのブックには何も書かずに止めて「実行ログ」に残す
 *  - 「送付を止める」を「はい」にすると、配る処理だけをすぐ止める（結果の回収は続ける）
 *  - 1日の配布上限、1回の処理件数、1回の実行時間（4分半）で打ち切り、続きは次の回にする
 */
var HUB_VERSION = '1.15.0';

var SH = { tpl: '雛形', listTpl: 'リストの雛形', dash: 'ダッシュボード', master: 'マスター', imp: '取込', dup: '重複・除外', ofza: 'OFZA確認', anken: '案件', cfg: '設定', log: '実行ログ', exist: '既存送付の索引' };
// リストのタブ：名前が「リスト：」で始まるタブに、リストを見出しごと貼る（例：リスト：美容 / リスト：飲食）
var LIST_PREFIX = /^リスト[：:]\s*/;
var LIST_STATUS = '統合ブック';   // リストのタブの右端に足す列。取り込んだら管理ID、重複なら「重複（…）」を入れる
var LIST_ROWS_PER_RUN = 3000;     // 1回の実行で1つのタブから取り込む上限（6分の対策。残りは次の回）
var DUP_HEADERS = ['日時', '案件', '会社名', '電話番号', 'HP', 'Instagram', '理由', '同じとみた会社（管理ID）', '取込元'];

// マスターの見出し（並びは初期設定で作るもの。処理は見出しの名前で列を探すので、列を足しても動く）
var MASTER_HEADERS = ['管理ID', '取込日', '案件', '会社名', '法人名', '種類', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '問い合わせの種類',
  'Instagram', '所在地', 'リスト判定', '営業お断り', 'OFZA確認', 'OFZA照合メモ', 'OFZA確認日時', 'OFZA記載完了',
  '手動指定', '状況', '流し方', '送る手段', '理由・メモ', 'フォーム', 'フォーム日時', 'メール', 'メール日時', 'DM', 'DM日時', '最終更新', '追撃予定日', '追撃', 'OFZA確認し直し', 'リスト', '段階', '希望の手段', '送付タブ', '一次確認', '一次確認メモ', '一次確認日時', '戻り日', '次の回'];

// 手段 → マスターの列
var CH = {
  'フォーム': { cell: 'フォーム', at: 'フォーム日時', cap: '1日の配布上限（フォーム）' },
  'メール': { cell: 'メール', at: 'メール日時', cap: '1日の配布上限（メール）' },
  'DM': { cell: 'DM', at: 'DM日時', cap: '1日の配布上限（DM）' }
};

// 設定タブの初期値（A列＝項目、B列＝値、C列＝説明）
var CFG_DEFAULTS = [
  ['一次確認（全件ナビ）を使う', 'はい', '「はい」＝取り込んだ会社を、OFZA照合ツールが全件ナビ（OFZA の写し）で先に確かめ、マスターの「一次確認」列に「対応できる／1か月待ち／対応できない／判定不可」を付けます。流すのは「対応できる」の会社だけ。送る直前の OFZA の確認と記載は今までどおり'],
  ['全件ナビID', '1P9YV3mEK_K0hQU075Q83ZgGOpHM1Y_efTy-v6QOyiB8', '一次確認に使う「OFZA API 全件ナビ」のスプレッドシート ID（読むだけ）'],
  ['送付から次の回までの月数', 1, '送った会社・「1か月待ち」の会社を、何か月で対象に戻すか。戻った会社はもう一度一次確認を通ってから「対応できる」に入ります（送付は自動では始めません）'],
  ['通しの自動（営業オート）', 'いいえ', '「はい」＝営業オート（管理）が、確認から送付まで各ツールに指示を出して通しで回します。「いいえ」＝統合ブックは案件管理と一次確認だけ。流した会社の確認・記載・送付は、各ツールの画面で始めます（通しの自動は消さずに残してあり、「はい」に戻せばまた使えます）'],
  ['送付を止める（一括停止）', 'いいえ', '「はい」にすると、各ツールへ配る処理をすぐ止めます（取込・OFZA・結果の回収は続けます）'],
  ['送り方', '送れなかった時だけ次へ', '「送れなかった時だけ次へ」（前の手段が届いたら終わり）か「すべての手段を順に」'],
  ['手段の順番', 'フォーム,メール,DM', 'カンマ区切り。使わない手段は消します'],
  ['次の手段までの日数', 0, '前の手段の結果が出てから、次の手段を配るまでに空ける日数'],
  ['1日の配布上限（フォーム）', 1000, '0 にすると配りません'],
  ['1日の配布上限（メール）', 1800, 'Google Workspace の上限（1日約2000通）より低くしてください'],
  ['1日の配布上限（DM）', 50, 'Instagram は自動 DM を規約で禁止しています。フォーム送信ツールの「入力のみ」で使ってください'],
  ['1回の処理件数', 500, '1回の実行で振り分け・配布する最大の行数。残ったら1分後に続きを動かします（1回の実行は4分半で切り上げ、6分の上限に届かないようにします）'],
  ['メールの追撃', 'する', '「する」か「しない」。メールを送った会社に、返信がなければ追撃メールを送ります（案件タブで案件ごとに変えられます）'],
  ['追撃までの営業日', 4, '送信日から、土日祝を除いて何営業日後に追撃するか（案件タブで案件ごとに変えられます）'],
  ['追撃で休みにする日', '', '土日祝のほかに休みにする日。例：12/29,12/30,12/31,1/2,1/3（月/日 か 年/月/日、カンマ区切り）'],
  ['ストック目標', '', '案件ごとに貯めておきたい件数（案件タブの「ストック目標」が空のとき）。空欄なら上限なし（不足件数は出さず、自動の補充もしません）'],
  ['OFZA確認の有効日数', 3, '照合からこの日数を過ぎた行は、配る前に OFZA で確認し直します'],
  ['本文の作り方', 'AI（まとめて作る）', '「AI（まとめて作る）」＝ツールは本文を作らずに待ち、AI が送付シートの「確認のみ（本文未対応）」の行に、行の「雛形」列の雛形で件名・本文をまとめて入れます（入れ方は「AIの本文作成の手順」）。「AI（ツールで作る）」＝各ツールが1社ずつ本文を作ります。「人に頼む」＝ツールは本文を作らず、送付シートの「本文の担当」「本文の期限」を埋めて待ちます（担当が本文を書いて F列にチェックすると「記載前」に移ります）。案件タブの「本文の作り方」が優先'],
  ['送付タブをリストごとに分ける', 'はい', '「はい」＝フォーム・メールの送付ブックに、リストの名前のタブを作って、そのリストの会社を入れます（1つのリスト＝1つのタブ＝1つの雛形）。リストのない会社と「いいえ」のときは、案件タブの「フォーム送信タブ」などの送り先（なければこの設定タブの送り先）に入れます。一度配った会社は、あとで設定を変えても同じタブのまま'],
  ['既定の雛形', 'これまでの雛形（酒井A）', 'リストにも案件にも雛形を選んでいないときに使う雛形の名前（「雛形」タブの雛形名）。空なら本文を作らずに待ちます'],
  ['本文の担当', '', '「人に頼む」ときに、担当が空の行へ入れる名前（案件タブの「本文の担当」が優先）'],
  ['本文の期限（営業日）', 2, '「人に頼む」ときの期限。流した日から、土日祝を除いて何営業日後か'],
  ['OFZAに記載してから送る', 'はい', 'はい＝本文ができたら OFZA に送付を記載し、記載できた会社だけ送ります（OFZA照合ツールの「送付済みを記録する」が、OFZA確認タブ B列「記載OK」の行だけを記載します）'],
  ['営業お断りの文面を確認する', 'はい', '「はい」なら HP・問い合わせページを読み、電話だけのお断りか、メール等もお断りかを分けます'],
  ['HPからInstagramを探す', 'はい', 'Instagram が空の行は、HP のリンクから探します'],
  ['フォームで営業禁止が出たら', '除外する', '「除外する」（ほかの手段も送らない）・「次の手段へ進む」・「要確認にして止める」'],
  ['OFZAで判定できないとき', '1回確認し直して、だめなら除外', '判定不可NG の会社。「1回確認し直して、だめなら除外」か「要確認に残す」'],
  ['OFZAで飛ばされた行を要確認にするまでの分', '30', 'OFZA照合ツールが保留して下の行へ進んだ会社を、何分で要確認に回すか（0＝回さない）'],
  ['お断りの文面が判断できないとき', '除外する', '営業お断りの記載はあるが、電話だけか読み取れない会社。「除外する」・「電話のみとみなして送る」・「要確認に残す」'],
  ['既定の案件', '', '取込タブの B1 も案件の列も空のときに使う案件名（空なら案件なし＝この設定タブの値で送ります）'],
  ['フォーム送信ブックID', '1KJFTzmvtEW48DNmOrPW__nkd33eybEFEtqRbEMS4NIE', 'フォーム送信ツールの管理スプレッドシートの ID（URL でも可）'],
  ['フォーム送信タブ', '統合ブック', 'フォームの行を足すタブ（初期設定で「送信リスト 雛形」から作ります。案件タブで案件ごとに変えられます）'],
  ['DM送信タブ', '統合ブック', 'Instagram DM の行を足すタブ（フォームと同じでも可）'],
  ['メール送信ブックID', '13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE', '一括送信ツールの管理シートの ID（URL でも可）'],
  ['メール送信シート', '統合ブック', 'メールの行を足す案件シート（初期設定で「全ジャンル」の見出しから作ります。案件タブで案件ごとに変えられます）'],
  ['送付タブがなければ作る', 'はい', '案件タブに、送付ブックにないタブ名を書いたら、そのタブを雛形の見出しで作ります'],
  ['重複を照合する既存ブックID', '1KJFTzmvtEW48DNmOrPW__nkd33eybEFEtqRbEMS4NIE, 13XwFJTzjz_6__LyJYGr1arJgTWiHQ8-hkHlwNKrB8wE', '他の担当も使う既存の送付ブック（ID か URL をカンマ区切り）。全部のタブを読み、同じ会社（電話・HP・メール・Instagram）があれば OFZA に回す前に止めます。「統合ブック」タブは読みません'],
  ['既存ブックに同じ会社があったら', '除外する', '「除外する」か「要確認にする」'],
  ['合言葉（ツール連携）', '', '営業オート管理・リスト作成ツールと同じ合言葉（初期設定で自動で作ります。変えたときは営業オート管理の「つなぎ先」も変える）'],
  ['最終実行', '', '（自動で書きます）']
];

// 案件タブ：案件ごとのアプローチ方法と送り先。空欄の項目は設定タブの値を使う
var ANKEN_HEADERS = ['案件名', '手段の順番', '送り方', 'フォーム送信タブ', 'DM送信タブ', 'メール送信シート', 'ストック目標', 'メールの追撃', '追撃までの営業日', '備考', '本文の作り方', '本文の担当', '雛形'];

// OFZA 照合ツールの固定モードが読む列（GAS が書ける列は BM・AF・C・D・AH に決まっているので、この並びに合わせる）
var OFZA = { headerRow: 1, dataRow: 2, target: 'B', phone: 'C', status: 'D', company: 'H', url: 'I', af: 'AF', at: 'AH', caseId: 'AK', bm: 'BM', done: 'CA' };
var OFZA_HEADERS = { B: '対象外', C: '登録番号', D: '登録状況', H: '会社名', I: 'URL', AF: '照合', AH: '準備確認', AK: '案件ID', BM: 'OFZA確認', CA: 'OFZA記載完了' };
var OFZA_BM = ['ofza問題なし', '成約済みNG', '商談済みNG', '画面誘導NG', '送付1月以内NG', '判定不可NG'];
var OFZA_NG = ['成約済みNG', '商談済みNG', '画面誘導NG', '送付1月以内NG'];

// フォーム送信ツールの列（1行目が見出し・2行目からデータ）
var FORM = { company: 1, url: 2, phone: 3, subject: 4, body: 5, ready: 6, status: 7, sentAt: 8, reason: 9, target: 12, hubId: 13, ofza: 17 };
// 一括送信ツールの列（2行目が見出し・3行目からデータ）
var MAIL = { headerRow: 2, dataRow: 3, name: 1, phone: 2, url: 3, email: 4, form: 5, subject: 7, body: 8, approve: 9, done: 10, sentAt: 11, error: 12, state: 14, fuSubject: 15, fuBody: 16, fuDone: 17, hubId: 19, ofza: 20 };
// 送付シートの「OFZA状況」列（統合ブックが書く。集計と、AI の本文作成の対象選びに使う）
var OFZA_STATE_HEADER = 'OFZA状況';
var OFZA_STATE = { only: '確認のみ（本文未対応）', before: '記載前（本文済み）', ok: '記載済み（送付許可）', sent: '送付済み', draft: '下書き', fail: '送付できず', out: '除外', check: '要確認' };
// マスターの行と手段から、送付シートの OFZA状況 を決める
function ofzaState_(r, k) {
  var v = String(r.get(CH[k].cell) || '');
  var rec = r.get('OFZA記載完了') === true;
  if (v === '送信済み') return OFZA_STATE.sent;
  if (v === '下書き') return OFZA_STATE.draft;
  if (v === '中止') return r.get('状況') === '要確認' ? OFZA_STATE.check : OFZA_STATE.out;
  if (/^不要/.test(v)) return OFZA_STATE.out;
  if (v === HOLD + '（本文あり）') return rec && r.get('流し方') !== '準備まで' ? OFZA_STATE.ok : OFZA_STATE.before;
  if (v.indexOf(HOLD) === 0 || v === '配布済み') return rec && r.get('流し方') !== '準備まで' ? OFZA_STATE.ok : OFZA_STATE.only;
  if (v === '送付待ち') return OFZA_STATE.ok;
  if (v === '要確認') return OFZA_STATE.check;
  if (v && v !== '予定' && v !== '—') return OFZA_STATE.fail + '（' + v + '）';
  return '';
}
// ---- 本文の確かめ（v1.11）：空・短い・差し込みの残りがある本文は「本文あり」にしない（記載・送付に進めない）
var BODY_MIN = 50;
var BODY_PLACEHOLDER = /\{\{|\}\}|【\s*(会社名|医院名|店舗名|御社名|貴社名|担当者?名?|お名前|氏名|社名|名前)\s*】|○○|〇〇|●●|ＸＸ|XX様|＊＊|\[\s*(会社名|名前)\s*\]/;
function bodyProblem_(subject, body, needSubject) {
  var b = String(body || '').trim(), sj = String(subject || '').trim();
  if (!b) return '本文が空';
  if (needSubject && !sj) return '件名が空';
  if (b.replace(/\s/g, '').length < BODY_MIN) return '本文が短い（' + BODY_MIN + '文字未満）';
  if (BODY_PLACEHOLDER.test(b) || BODY_PLACEHOLDER.test(sj)) return '差し込みが残っている（' + ((b + sj).match(BODY_PLACEHOLDER) || [''])[0] + '）';
  return '';
}

// ---- 雛形（v1.11）：「雛形」タブに名前付きで登録し、リストごと（「リストの雛形」タブ）→ 案件 → 設定の「既定の雛形」の順で選ぶ
var TPL_HEADERS = ['雛形名', 'フォームの件名', 'フォームの本文', 'メールの件名', 'メールの本文', '追撃の件名', '追撃の本文', 'AIへの指示（任意）', '備考'];
var LIST_TPL_HEADERS = ['リスト', '雛形名', '備考'];
var TPL_HEADER = '雛形';
var TPL_CACHE = null;
// これまでフォーム送信ツールで使っていた雛形（送信者 酒井・A）。新しく「雛形」タブを作るときに1行目として入れ、設定の「既定の雛形」の初期値にする
var TPL_SEED_NAME = 'これまでの雛形（酒井A）';
var TPL_SEED = [TPL_SEED_NAME, "Yahoo!Japan【{ジャンル}】特集について", "{会社名}\n{宛名}\n\nお世話になっております。\n株式会社SSSの酒井と申します。\n\n現在、Yahoo!Japanにて新たに立ち上げております。\n【{ジャンル}】特集において、ぜひ{会社名}様を選出企業としてご紹介させていただきたく、ご連絡いたしました。\n\n────────────────────\n【本件の概要】\n\n・掲載内容：【{ジャンル}】特集へのご紹介\n・掲載先：  全国的にYahoo!Japanトップページでのご紹介を予定しております。\n・費用： 初期費用・固定費は一切頂かず、成果報酬のみでのご紹介となります。\n\n※本件は、広告枠やSEO・MEO対策、リスティング広告などのご案内ではございません。\n────────────────────\n\nまずは10〜20分ほど、掲載内容の概要をご説明できればと存じます。\nご都合がよろしければ、下記の日程調整URLよりご都合の良い日時をご選択いただけますでしょうか。\n\n▼オンライン面談・お電話の日程調整URL\nhttps://timerex.net/s/k.sakai_f10c_b138/197e276f\n\n※URLからのご調整が難しい場合は、本メールへのご返信にて候補日をいくつかお知らせいただけますと幸いです。\n\nご多忙のところ恐縮ですが、ご確認のほどよろしくお願いいたします。\n何卒よろしくお願いいたします。\n\n=====================================\n株式会社SSS\n営業部　課長\n酒井 海斗 sakai kaito\n〒150-0001\n東京都渋谷区神宮前6-23-4 桑野ビル\nTel：03-6670-2440\nFAX：03-6745-8439\nMail：k.sakai@sss-web.jp\nHP： https://sss-web.jp/\n=====================================", "Yahoo!Japan【{ジャンル}】特集について", "{会社名}\n{宛名}\n\nお世話になっております。\n株式会社SSSの酒井と申します。\n\n現在、Yahoo!Japanにて新たに立ち上げております。\n【{ジャンル}】特集において、ぜひ{会社名}様を選出企業としてご紹介させていただきたく、ご連絡いたしました。\n\n────────────────────\n【本件の概要】\n\n・掲載内容：【{ジャンル}】特集へのご紹介\n・掲載先：  全国的にYahoo!Japanトップページでのご紹介を予定しております。\n・費用： 初期費用・固定費は一切頂かず、成果報酬のみでのご紹介となります。\n\n※本件は、広告枠やSEO・MEO対策、リスティング広告などのご案内ではございません。\n────────────────────\n\nまずは10〜20分ほど、掲載内容の概要をご説明できればと存じます。\nご都合がよろしければ、下記の日程調整URLよりご都合の良い日時をご選択いただけますでしょうか。\n\n▼オンライン面談・お電話の日程調整URL\nhttps://timerex.net/s/k.sakai_f10c_b138/197e276f\n\n※URLからのご調整が難しい場合は、本メールへのご返信にて候補日をいくつかお知らせいただけますと幸いです。\n\nご多忙のところ恐縮ですが、ご確認のほどよろしくお願いいたします。\n何卒よろしくお願いいたします。\n\n=====================================\n株式会社SSS\n営業部　課長\n酒井 海斗 sakai kaito\n〒150-0001\n東京都渋谷区神宮前6-23-4 桑野ビル\nTel：03-6670-2440\nFAX：03-6745-8439\nMail：k.sakai@sss-web.jp\nHP： https://sss-web.jp/\n=====================================", '', '', "{会社名}・{ジャンル}・{宛名}を会社ごとに埋める。{ジャンル}はリストのジャンル（なければ HP から業種を1語で）。{宛名}は担当者名が分かれば「〇〇様」、分からなければ「ご担当者様」。それ以外の文面は変えない", 'フォーム送信ツールの初期の雛形をそのまま移したもの'];
function templates_() {
  if (TPL_CACHE) return TPL_CACHE;
  var out = { byName: {}, byList: {} };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var t = ss.getSheetByName(SH.tpl);
  if (t && t.getLastRow() > 1) t.getRange(2, 1, t.getLastRow() - 1, TPL_HEADERS.length).getValues().forEach(function (v) { var n = String(v[0] || '').trim(); if (n) out.byName[n] = v; });
  var l = ss.getSheetByName(SH.listTpl);
  if (l && l.getLastRow() > 1) l.getRange(2, 1, l.getLastRow() - 1, 2).getValues().forEach(function (v) { var n = String(v[0] || '').trim().replace(LIST_PREFIX, ''); if (n && String(v[1] || '').trim()) out.byList[n] = String(v[1]).trim(); });
  TPL_CACHE = out;
  return out;
}
// その会社に使う雛形の名前（登録のない名前は「（雛形なし：名前）」）
function templateFor_(r, cfg) {
  var T = templates_();
  var a = readAnkenCached_()[r.get('案件')] || {};
  var name = T.byList[String(r.get('リスト') || '').trim()] || String(a.tpl || '').trim() || String((cfg || {})['既定の雛形'] || '').trim();
  if (!name) return '（雛形なし）';
  return T.byName[name] ? name : '（雛形なし：' + name + '）';
}
function setListTemplate_(list, name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var l = setupTemplateTabs_(ss).list;
  list = String(list || '').trim().replace(LIST_PREFIX, '');
  if (!list) return '';
  var last = l.getLastRow();
  var v = last > 1 ? l.getRange(2, 1, last - 1, 1).getValues() : [];
  for (var i = 0; i < v.length; i++) if (String(v[i][0]).trim().replace(LIST_PREFIX, '') === list) { l.getRange(i + 2, 2).setValue(name || ''); TPL_CACHE = null; return list; }
  l.getRange(last + 1, 1, 1, 2).setValues([[list, name || '']]);
  TPL_CACHE = null;
  return list;
}
function setupTemplateTabs_(ss) {
  var t = ss.getSheetByName(SH.tpl);
  if (!t) {
    t = ss.insertSheet(SH.tpl);
    t.getRange(1, 1, 1, TPL_HEADERS.length).setValues([TPL_HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    t.getRange(1, 1).setNote('1行に1つの雛形。雛形名で選びます。本文の差し込みは {会社名} {担当者名} などの {…} で書き、AI が会社ごとに埋めます（埋め残しがあると記載・送付に進みません）');
    t.getRange(2, 1, 1, TPL_HEADERS.length).setValues([TPL_SEED]);
    t.setFrozenRows(1);
  }
  var l = ss.getSheetByName(SH.listTpl);
  if (!l) {
    l = ss.insertSheet(SH.listTpl);
    l.getRange(1, 1, 1, LIST_TPL_HEADERS.length).setValues([LIST_TPL_HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    l.getRange(1, 1).setNote('リストの名前（「リスト：」のあと）と、そのリストの会社に使う雛形名。選んでいないリストは、案件タブの「雛形」→ 設定タブの「既定の雛形」の順で使います。変えても、もう本文ができている会社の本文は変わりません');
    l.setFrozenRows(1);
  }
  return { tpl: t, list: l };
}
// 送付シートの「雛形」列：本文がまだの行（確認のみ）にだけ、いま使う雛形の名前を書く（本文ができた行は変えない）
function writeTemplateNames_(sh, firstRow, hubCol, byId, headerRow, cfg) {
  var last = sh.getLastRow();
  if (last < firstRow) return 0;
  var lc = Math.max(sh.getLastColumn(), 1);
  var hs = sh.getRange(headerRow, 1, 1, lc).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
  var col = hs.indexOf(TPL_HEADER) + 1;
  var ids = sh.getRange(firstRow, hubCol, last - firstRow + 1, 1).getValues();
  var want = [];
  ids.forEach(function (x, i) {
    var key = String(x[0] || '').trim(); if (!key) return;
    var r = byId[key.replace(/#DM$/, '')]; if (!r) return;
    if (ofzaState_(r, sh.__mail ? 'メール' : /#DM$/.test(key) ? 'DM' : 'フォーム') !== OFZA_STATE.only) return;
    if (composeMode_(cfg, r.get('案件')) === 'AI（ツールで作る）') return;
    want.push({ i: i, name: templateFor_(r, cfg) });
  });
  if (!want.length) return 0;
  if (col < 1) {
    col = lc + 1; while (col > 1 && !hs[col - 2]) col--;
    if (sh.getMaxColumns() < col) sh.insertColumnsAfter(sh.getMaxColumns(), col - sh.getMaxColumns());
    sh.getRange(headerRow, col).setValue(TPL_HEADER).setFontWeight('bold');
  }
  var cur = sh.getRange(firstRow, col, last - firstRow + 1, 1).getValues();
  var byVal = {}, n = 0;
  want.forEach(function (w) { if (String(cur[w.i][0] || '') !== w.name) { (byVal[w.name] = byVal[w.name] || []).push(colLetter_(col) + (firstRow + w.i)); n++; } });
  Object.keys(byVal).forEach(function (v) { setCells_(sh, byVal[v], v); });
  return n;
}

// 送付シートの OFZA状況 列を書く（変わった行だけ、同じ値ごとにまとめて1回）
function writeOfzaStates_(sh, firstRow, hubCol, col, byId, header, headerRow) {
  var last = sh.getLastRow();
  if (last < firstRow) return 0;
  // 見出し「OFZA状況」の列を探す。なければ、使っている列（フォームの N〜P は集計）より右の空き列に作る
  var lc = Math.max(sh.getLastColumn(), 1);
  var hs = sh.getRange(headerRow, 1, 1, lc).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
  var found = hs.indexOf(header);
  if (found >= 0) col = found + 1;
  else {
    col = Math.max(col, lc + 1);
    if (sh.getMaxColumns() < col) sh.insertColumnsAfter(sh.getMaxColumns(), col - sh.getMaxColumns());
    sh.getRange(headerRow, col).setValue(header).setFontWeight('bold');
  }
  var ids = sh.getRange(firstRow, hubCol, last - firstRow + 1, 1).getValues();
  var cur = sh.getRange(firstRow, col, last - firstRow + 1, 1).getValues();
  var byVal = {}, n = 0;
  ids.forEach(function (x, i) {
    var key = String(x[0] || '').trim();
    if (!key) return;
    var dm = /#DM$/.test(key);
    var r = byId[key.replace(/#DM$/, '')];
    if (!r) return;
    var want = ofzaState_(r, sh.__mail ? 'メール' : dm ? 'DM' : 'フォーム');
    if (String(cur[i][0] || '') === want) return;
    var a1 = colLetter_(col) + (firstRow + i);
    (byVal[want] = byVal[want] || []).push(a1);
    n++;
  });
  Object.keys(byVal).forEach(function (v) { setCells_(sh, byVal[v], v === '' ? null : v); });
  return n;
}
// 本文を人に頼むとき：「確認のみ（本文未対応）」の行に「本文の担当」「本文の期限」を入れる。期限切れの件数を数える
var ASSIGN_HEADERS = ['本文の担当', '本文の期限'];
var ASSIGN_STATS = { open: 0, overdue: 0 };
function composeMode_(cfg, an) {
  var a = (an && readAnkenCached_()[an]) || {};
  var m = String(a.compose || cfg['本文の作り方'] || 'AI（まとめて作る）');
  return /人/.test(m) ? '人に頼む' : /ツール/.test(m) ? 'AI（ツールで作る）' : 'AI（まとめて作る）';
}
var ANKEN_CACHE = null;
function readAnkenCached_() { if (!ANKEN_CACHE) ANKEN_CACHE = readAnken_(); return ANKEN_CACHE; }
function writeAssignees_(sh, firstRow, hubCol, byId, headerRow, cfg) {
  var last = sh.getLastRow();
  if (last < firstRow) return 0;
  var lc = Math.max(sh.getLastColumn(), 1);
  var hs = sh.getRange(headerRow, 1, 1, lc).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
  var cols = ASSIGN_HEADERS.map(function (h) { return hs.indexOf(h) + 1; });
  var ids = sh.getRange(firstRow, hubCol, last - firstRow + 1, 1).getValues();
  var need = [];
  ids.forEach(function (x, i) {
    var key = String(x[0] || '').trim(); if (!key) return;
    var r = byId[key.replace(/#DM$/, '')]; if (!r) return;
    if (ofzaState_(r, sh.__mail ? 'メール' : /#DM$/.test(key) ? 'DM' : 'フォーム') !== OFZA_STATE.only) return;
    if (composeMode_(cfg, r.get('案件')) !== '人に頼む') return;
    need.push({ i: i, an: r.get('案件') });
  });
  if (!need.length && cols[0] === 0) return 0;
  // 見出しがなければ右端に作る
  cols = cols.map(function (c, k) {
    if (c > 0) return c;
    var nc = Math.max(sh.getLastColumn(), 1) + 1;
    if (sh.getMaxColumns() < nc) sh.insertColumnsAfter(sh.getMaxColumns(), nc - sh.getMaxColumns());
    sh.getRange(headerRow, nc).setValue(ASSIGN_HEADERS[k]).setFontWeight('bold');
    return nc;
  });
  var n = last - firstRow + 1;
  var who = sh.getRange(firstRow, cols[0], n, 1).getValues();
  var due = sh.getRange(firstRow, cols[1], n, 1).getValues();
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var changed = false;
  need.forEach(function (o) {
    var a = readAnkenCached_()[o.an] || {};
    if (!String(who[o.i][0] || '').trim()) { var w = String(a.composer || cfg['本文の担当'] || '').trim(); if (w) { who[o.i][0] = w; changed = true; } }
    if (!due[o.i][0]) { due[o.i][0] = addBusinessDays_(today, Math.max(0, Math.floor(num_(cfg['本文の期限（営業日）'], 2))), extraHolidays_({ cfg: cfg })); changed = true; }
    ASSIGN_STATS.open++;
    var d = due[o.i][0] instanceof Date ? due[o.i][0] : new Date(due[o.i][0]);
    if (!isNaN(d) && d < today) ASSIGN_STATS.overdue++;
  });
  if (changed) { sh.getRange(firstRow, cols[0], n, 1).setValues(who); sh.getRange(firstRow, cols[1], n, 1).setValues(due).setNumberFormat('yyyy/mm/dd'); }
  return need.length;
}
function assignStats_() {
  try { var p = PropertiesService.getScriptProperties().getProperty('assignStats'); return p ? JSON.parse(p) : { open: 0, overdue: 0 }; } catch (e) { return { open: 0, overdue: 0 }; }
}
function colLetter_(c) { var s = ''; while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }
var HUB_ID_HEADER = '管理ID（統合ブック）';

// 結果の分け方
var RESULT_OK = ['送信済み', '要確認', '下書き'];   // 下書き＝Gmail の下書きに入れた（人が確かめて送る）。次の手段には回さない
                       // 届いた（かもしれない）
var RESULT_NG = ['フォームなし', '要手動', '送信失敗', 'スキップ', 'DM不可', 'エラー'];   // エラー＝一括送信ツールの L列（送れていない）
// 次の手段に回さず、人が確かめるまで止める結果（重複＝同じ会社へ別のタブ・ツールから送った可能性）。知らない値も同じ扱い
var RESULT_HOLD = ['重複'];
var PENDING = ['予定', '配布済み', '送付待ち', '処理中', '送信中', '未送信', ''];
var HOLD = '送信待ち';            // 「OFZA〜本文作成まで」で流した行。本文は作るが、送らずに待つ（フォーム送信ツールの G 列）
// 流し方（v1.12 で名前を「工程のどこからどこまでか」が分かる形に変えた。並びの意味は前と同じ。5 は新しく足した「確認だけ」）
var MODES = ['全部まとめて（確認→本文→記載→送付）', '確認→本文まで（記載・送付しない）', '記載・送付のみ（本文済みの会社・実際に送ります）', '記載のみ（本文済みの会社・送付しない）', '送付のみ', '確認だけ（記載しない）'];
var OLD_MODES = ['OFZA〜送付まで（一括）', 'OFZA〜本文作成まで（送付は待つ）', '準備済みを送付', 'OFZAに記載のみ（送付は待つ）', '記載済みを送付'];
// 前の名前（ダッシュボードに残った値・古い管理ツール）も同じ意味で受け付ける
function normMode_(m) { m = String(m || '').trim(); var i = OLD_MODES.indexOf(m); return i >= 0 ? MODES[i] : MODES.indexOf(m) >= 0 ? m : ''; }
var ORDERS = ['古い順', '新しい順'];
// 流し方 → どう流すか
function releaseByMode_(mt, ctx, mode, anken, n, list, order) {
  LAST_RELEASED = 0;
  if (mode === MODES[2]) return releasePrepared_(mt, ctx, anken, n, list, order);
  if (mode === MODES[3]) return markForRecord_(mt, anken, n, list, order);
  if (mode === MODES[4]) return sendRecorded_(mt, ctx, anken, n, list, order);
  return releaseStock_(mt, anken, n, mode === MODES[1] || mode === MODES[5] ? '準備まで' : '送付まで', list, order);
}
// 並べる順（新しい順＝管理ID の大きい順）
function ordered_(rows, order) {
  if (order !== '新しい順') return rows;
  return rows.slice().sort(function (a, b) { return String(b.get('管理ID')).localeCompare(String(a.get('管理ID')), 'ja', { numeric: true }); });
}
function pickable_(r, anken, list) {
  if (anken && anken !== 'すべて' && r.get('案件') !== anken) return false;
  if (list && list !== 'すべて' && r.get('リスト') !== list) return false;
  return true;
}
// 本文ができていて OFZA にまだ記載していない行を n 件、「記載まで」にする（次の回で記載OK の印 → OFZA照合ツールが記載。送付は待つ）
function markForRecord_(mt, anken, n, list, order) {
  if (!(n > 0)) return '件数が 0 なので何もしませんでした';
  var picked = 0;
  ordered_(mt.rows, order).forEach(function (r) {
    if (picked >= n || r.get('状況') !== '送付中' || r.get('OFZA記載完了') === true || !hasBody_(r) || !pickable_(r, anken, list)) return;
    if (r.get('流し方') === '送付まで') return; // すでに送付まで流している行はそのまま
    r.set('流し方', '記載まで'); r.set('最終更新', new Date()); picked++;
  });
  LAST_RELEASED = picked;
  return (anken && anken !== 'すべて' ? '案件「' + anken + '」' : 'すべての案件') + 'の本文済みから ' + picked + '件を OFZA に記載します（送付は待ちます）' + (picked < n ? '（本文済みで未記載の行が ' + n + '件に足りませんでした）' : '');
}
// OFZA に記載済みで送付を待っている行を n 件、送信に回す
function sendRecorded_(mt, ctx, anken, n, list, order) {
  if (!(n > 0)) return '件数が 0 なので送りませんでした';
  var picked = 0, staleN = 0;
  ordered_(mt.rows, order).forEach(function (r) {
    if (picked >= n || r.get('状況') !== '送付中' || r.get('OFZA記載完了') !== true || !hasBody_(r) || !pickable_(r, anken, list)) return;
    if (r.get('流し方') === '送付まで') return;
    if (ofzaStale_(r, ctx && ctx.cfg)) { holdStaleRecorded_(r, ctx && ctx.cfg); staleN++; return; }
    r.set('流し方', '送付まで'); r.set('最終更新', new Date()); picked++;
  });
  var rel = picked && ctx && ctx.full ? releaseRecorded_(mt, ctx) : '';
  LAST_RELEASED = picked;
  return (anken && anken !== 'すべて' ? '案件「' + anken + '」' : 'すべての案件') + 'の記載済みから ' + picked + '件を送付に回しました' + (rel ? '（' + rel + '）' : '') + (picked < n ? '（記載済みで送付待ちの行が ' + n + '件に足りませんでした）' : '') + (staleN ? '。OFZA の確認が古い ' + staleN + '件は要確認にしました' : '');
}
// OFZA の確認が有効日数（設定。初期3日）を過ぎていないか。日時が空も「過ぎた」とみなす
function ofzaStale_(r, cfg) {
  var validMs = num_(cfg && cfg['OFZA確認の有効日数'], 3) * 86400000;
  if (!(validMs > 0)) return false;
  var at = r.get('OFZA確認日時');
  var ms = at instanceof Date ? at.getTime() : (at ? new Date(at).getTime() : 0);
  return !ms || Date.now() - ms > validMs;
}
// OFZA に記載済みでも確認が古い行は、自動では送らずに止める（記載し直すと自分たちの記録で「送付1月以内NG」になるため、人が OFZA を見て決める）
function holdStaleRecorded_(r, cfg) {
  Object.keys(CH).forEach(function (k) { if (String(r.get(CH[k].cell)).indexOf(HOLD) === 0) r.set(CH[k].cell, '中止'); });
  r.set('状況', '要確認');
  r.set('理由・メモ', 'OFZA に記載済みですが、確認から ' + num_(cfg && cfg['OFZA確認の有効日数'], 3) + '日を過ぎたので送っていません。OFZA を見て、送ってよければ手動指定で流し直してください');
  r.set('最終更新', new Date());
}
var CANCEL_WORD = '中止';
function isPending_(v) { v = String(v == null ? '' : v).trim(); return PENDING.indexOf(v) >= 0 || v.indexOf(HOLD) === 0; }
var STOP_WORD = '営業禁止';

var TIME_BUDGET_MS = 270000; // 4分半で打ち切る（GAS の上限は6分）
var FETCH_LIMIT = 20;        // 1回の実行で HP を読む上限

/* ================================================================ メニュー・トリガー */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('統合ブック')
    .addItem('今すぐ実行', 'runNow')
    .addItem('取込タブ・リストのタブをマスターへ取り込む', 'importNow')
    .addItem('リストのタブを足す', 'addListTab')
    .addItem('ダッシュボードの件数で流す', 'releaseNow')
    .addSeparator()
    .addItem('自動実行を入れる（10分ごと）', 'installTrigger')
    .addItem('自動実行を外す', 'removeTrigger')
    .addItem('各ツールのブックを確かめる', 'checkConnections')
    .addSeparator()
    .addItem('初期設定（タブを作る）', 'setupHub')
    .addToUi();
}

// トリガーから呼ぶ関数（名前の最後が _ の関数はトリガーから呼べないため、公開の名前を置く）
function runHub() { return run_(); }
function runHubContinue() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'runHubContinue') ScriptApp.deleteTrigger(t); });
  PropertiesService.getScriptProperties().deleteProperty('continueAt');
  return run_();
}
// 処理が残ったまま時間切れ・件数切れで終わった回は、10分を待たずに1分後に続きを動かす（6分の上限の対策）
function scheduleContinue_() {
  var p = PropertiesService.getScriptProperties();
  var at = Number(p.getProperty('continueAt') || 0);
  if (at && Date.now() - at < 15 * 60000) return false; // すでに予約してある
  ScriptApp.newTrigger('runHubContinue').timeBased().after(60000).create();
  p.setProperty('continueAt', String(Date.now()));
  return true;
}

function installTrigger() {
  removeTrigger();
  ScriptApp.newTrigger('runHub').timeBased().everyMinutes(10).create();
  log_('設定', '自動実行を入れました（10分ごと）');
  toast_('自動実行を入れました（10分ごと）');
}
function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (['run_', 'runHub', 'runHubContinue'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}
function runNow() { var r = run_(); toast_(r); }
function importNow() { var r = withLock_(function () { return [importRows_(), importListTabs_({ cfg: readCfg_(), t0: Date.now() })].filter(Boolean).join(' ／ ') || '取り込む行はありませんでした'; }); toast_(r || '他の処理が動いています。少し待ってください'); }

/* ================================================================ 初期設定 */

function setupHub() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Tokyo');
  // マスター
  var m = sheet_(ss, SH.master);
  if (!String(m.getRange(1, 1).getValue()).trim()) {
    m.getRange(1, 1, 1, MASTER_HEADERS.length).setValues([MASTER_HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    m.setFrozenRows(1); m.setFrozenColumns(3);
    var hm = headerMap_(MASTER_HEADERS);
    var rows = Math.max(m.getMaxRows() - 1, 999);
    m.getRange(2, hm['手動指定'], rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(['除外', 'フォーム', 'メール', 'DM', 'フォーム,メール', 'フォーム,DM', 'メール,DM', 'フォーム,メール,DM'], true).setAllowInvalid(true).build());
    m.getRange(1, hm['手動指定']).setNote('入れると自動の振り分けより優先します。「除外」か、送る手段（カンマ区切り）');
    m.getRange(1, hm['状況']).setNote('OFZA待ち／送付中／完了／除外／要確認／対象外（送れる手段なし）');
    ['フォーム日時', 'メール日時', 'DM日時', '最終更新', 'OFZA確認日時', '追撃予定日'].forEach(function (h) { m.getRange(2, hm[h], rows, 1).setNumberFormat('yyyy/mm/dd hh:mm'); });
    m.getRange(2, hm['電話番号'], rows, 1).setNumberFormat('@');
    m.getRange(2, hm['OFZA記載完了'], rows, 1).insertCheckboxes();
  }
  // 取込
  var im = sheet_(ss, SH.imp);
  if (!String(im.getRange(1, 1).getValue()).trim()) {
    im.getRange(1, 1).setValue('案件').setFontWeight('bold')
      .setNote('B1 に案件名（案件タブの名前）を入れ、A2 から下に list-scraper の「表示中の行をコピー」を見出しごと貼ります。メニュー「統合ブック > 取込タブをマスターへ移す」か、10分ごとの自動実行で取り込みます。見出しの名前で列を判別するので、出力する項目や並びが違っても構いません');
    im.getRange(1, 3).setValue('← B1 に案件名。A2 から下に list-scraper の結果を見出しごと貼る');
  }
  // 雛形・リストの雛形
  setupTemplateTabs_(ss);
  // 案件
  var ak = sheet_(ss, SH.anken);
  if (!String(ak.getRange(1, 1).getValue()).trim()) {
    ak.getRange(1, 1, 1, ANKEN_HEADERS.length).setValues([ANKEN_HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    ak.getRange(2, 1, 1, ANKEN_HEADERS.length).setValues([['全ジャンル', 'フォーム,メール,DM', '', '統合ブック', '統合ブック', '統合ブック', '', '', '', '例：手段の順番を「メール」だけにすると、メールだけで送ります', '', '', '']]);
    ak.getRange(1, 2).setNote('この案件で使う手段と順番。フォーム・メール・DM をカンマ区切りで（例：メール／フォーム,メール）');
    ak.getRange(1, 3).setNote('空なら設定タブの「送り方」。「送れなかった時だけ次へ」か「すべての手段を順に」');
    ak.setFrozenRows(1);
  }
  // OFZA確認
  var o = sheet_(ss, SH.ofza);
  var oc = colIndex_(OFZA.done);
  if (o.getMaxColumns() < oc) o.insertColumnsAfter(o.getMaxColumns(), oc - o.getMaxColumns());
  Object.keys(OFZA_HEADERS).forEach(function (L) { o.getRange(OFZA.headerRow, colIndex_(L)).setValue(OFZA_HEADERS[L]).setFontWeight('bold'); });
  var on = o.getMaxRows() - OFZA.dataRow + 1;
  o.getRange(OFZA.dataRow, colIndex_(OFZA.bm), on, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(OFZA_BM, true).build());
  o.getRange(OFZA.dataRow, colIndex_(OFZA.done), on, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  o.getRange(OFZA.dataRow, colIndex_(OFZA.phone), on, 1).setNumberFormat('@');
  o.setFrozenRows(1);
  // 設定
  var c = sheet_(ss, SH.cfg);
  var have = {};
  if (c.getLastRow() >= 1) c.getRange(1, 1, c.getLastRow(), 1).getDisplayValues().forEach(function (r) { have[String(r[0]).trim()] = 1; });
  if (!have['項目']) c.getRange(1, 1, 1, 3).setValues([['項目', '値', '説明']]).setFontWeight('bold').setBackground('#e8eaed');
  CFG_DEFAULTS.forEach(function (d) { if (!have[d[0]]) c.appendRow(d); });
  c.setColumnWidth(1, 220); c.setColumnWidth(2, 320); c.setColumnWidth(3, 520);
  // ダッシュボード
  setupDash_(ss);
  // 合言葉
  var cfgNow = readCfg_();
  if (!String(cfgNow['合言葉（ツール連携）'] || '').trim()) setCfg_('合言葉（ツール連携）', Utilities.getUuid().replace(/-/g, ''));
  // フォーム送信・一括送信のブックに、統合ブック用のタブを作る（無いときだけ。ある行には触らない）
  try { ensureToolTabs_(readCfg_()); } catch (e) { log_('エラー', '各ツールのタブを作れません：' + e); }
  // 実行ログ
  var lg = sheet_(ss, SH.log);
  if (!String(lg.getRange(1, 1).getValue()).trim()) lg.getRange(1, 1, 1, 3).setValues([['日時', '種類', '内容']]).setFontWeight('bold');
  lg.getRange('A:A').setNumberFormat('yyyy/mm/dd hh:mm:ss');
  ss.setActiveSheet(ss.getSheetByName(SH.dash));
  log_('設定', '初期設定をしました（v' + HUB_VERSION + '）。ブック ID：' + ss.getId());
  return 'ok';
}

/* ================================================================ 本体（10分ごと） */

function run_() {
  TPL_CACHE = null; ANKEN_CACHE = null;
  var res = withLock_(function () {
    var t0 = Date.now();
    var ctx = { t0: t0, cfg: readCfg_(), fetches: 0, notes: [], full: true };
    var out = [];
    out.push(importRows_());
    out.push(importListTabs_(ctx));
    if (late_(ctx)) { scheduleContinue_(); return out.join(' ／ '); }
    var mt = masterTable_();
    out.push(normalizeMaster_(mt));
    out.push(nextRound_(mt, ctx));
    out.push(releaseFromDash_(mt, ctx));
    out.push(refreshExistingIndex_(ctx));
    out.push(existingFirst_(mt, ctx));
    out.push(syncOfza_(mt, ctx));
    out.push(collectResults_(mt, ctx));
    out.push(routeRows_(mt, ctx));
    out.push(dispatchRows_(mt, ctx));
    out.push(gateRecord_(mt, ctx));
    out.push(releaseRecorded_(mt, ctx));
    setStages_(mt);
    mt.flush();
    if (!late_(ctx)) labelTools_(mt, ctx);
    updateDash_(mt, ctx);
    try { updateCases_(mt, ctx); } catch (e) { log_('エラー', '案件管理タブ：' + e); }
    try { updateTargets_(mt, ctx); } catch (e) { log_('エラー', '営業対象タブ：' + e); }
    try { var lg = recordLedger_(mt, ctx); if (lg) out.push(lg); } catch (e) { log_('エラー', '計上タブ：' + e); }
    if ((ctx.more || late_(ctx)) && scheduleContinue_()) out.push('続きを1分後に動かします');
    var msg = out.filter(Boolean).join(' ／ ') || '変化なし';
    setCfg_('最終実行', fmt_(new Date()) + '　' + msg);
    if (out.filter(Boolean).length) log_('実行', msg);
    return msg;
  });
  if (!res) return '前の回がまだ動いているので、この回は飛ばしました';
  return res;
}

/* ---------------------------------------------------------------- ① 取込 */

// list-scraper の出力の見出し → マスターの見出し
var IMPORT_ALIASES = {
  '会社名': ['クリニック名・会社名', '会社名', '店舗名', '店名', '名前', '顧客名'],
  '法人名': ['法人名'],
  '種類': ['種類（判定）', '種類'],
  '電話番号': ['電話番号', '電話', '電話番号（管理用）'],
  'HP': ['URL', 'HP', 'ホームページ', '公式サイト', 'HP（トップURL）'],
  'メールアドレス': ['メールアドレス', 'メール'],
  '問い合わせURL': ['問い合わせURL', '問い合わせフォーム', '問い合わせ先URL', '問い合わせ先指定URL（任意・Instagram可）', '問い合わせ先指定URL', 'お問い合わせURL', 'フォームURL', '問い合わせフォームURL', '問い合わせ先'],
  '問い合わせの種類': ['問い合わせの種類'],
  'Instagram': ['Instagram', 'インスタ', 'インスタグラム'],
  '所在地': ['所在地', '住所'],
  'リスト判定': ['判定'],
  '営業お断り': ['営業お断り表記(参考)', '営業お断り'],
  '取込日': ['取得日'],
  '_注意': ['問い合わせの注意'],
  '案件': ['案件', '案件名'],
  '希望の手段': ['希望の手段', '連絡方法', 'アプローチ方法'],
  '_最優先': ['最優先の連絡先', '優先連絡先']
};

function importRows_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var im = ss.getSheetByName(SH.imp);
  if (!im || im.getLastRow() < 2) return '';
  var vals = im.getRange(1, 1, im.getLastRow(), Math.max(im.getLastColumn(), 1)).getDisplayValues();
  // 見出しの行：「会社名」に当たる見出しがある最初の行（説明の行を飛ばす）
  var hr = -1;
  for (var i = 0; i < Math.min(vals.length, 5); i++) if (mapImportHeader_(vals[i])['会社名'] != null) { hr = i; break; }
  if (hr < 0) { log_('取込', '取込タブに見出し（会社名・クリニック名・会社名 など）が見つかりません。見出しごと貼ってください'); return '取込：見出しなし'; }
  var map = mapImportHeader_(vals[hr]);
  var cfg = readCfg_();
  var defAnken = nz_(vals[0][0]) === '案件' ? String(vals[0][1] || '').trim() : '';
  var today = fmtDate_(new Date());
  var recs = [];
  for (var r = hr + 1; r < vals.length; r++) { var rec = importRecord_(vals[r], map, today); if (rec) { rec._from = SH.imp; recs.push(rec); } }
  var res = importRecords_(recs, defAnken || String(cfg['既定の案件'] || '').trim());
  if (res.error) return '取込：' + res.error;
  im.getRange(hr + 1, 1, vals.length - hr, Math.max(im.getLastColumn(), 1)).clearContent();
  return res.text;
}

// 「リスト：名前」のタブ：貼ったリストはタブに残したまま、まだ取り込んでいない行（右端の「統合ブック」列が空の行）だけを取り込む。
// 結果（管理ID・重複・除外）は同じ行の「統合ブック」列に書くので、どの行が重複だったかがそのタブで分かる
function listTabs_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function (sh) { return LIST_PREFIX.test(sh.getName()); });
}
var LIST_HEADERS = ['会社名', '法人名', '種類', '電話番号', 'URL', 'メールアドレス', '問い合わせURL', '問い合わせの種類', 'Instagram', '所在地', '営業お断り', '案件', LIST_STATUS];
function ensureListTab_(name) {
  name = String(name || '').replace(LIST_PREFIX, '').replace(/[\[\]\*\?\/\\:：]/g, ' ').trim();
  if (!name) throw new Error('リストの名前が空です');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var full = 'リスト：' + name;
  var sh = ss.getSheetByName(full);
  if (!sh) {
    sh = ss.insertSheet(full);
    sh.getRange(1, 1, 1, LIST_HEADERS.length).setValues([LIST_HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    sh.setFrozenRows(1);
    sh.getRange(2, 4, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    sh.getRange(1, 1).setNote('2行目から下にリストを貼ります（見出しの名前で列を判別するので、別の並びの表を見出しごと貼っても構いません）。10分ごとに取り込み、右端の「統合ブック」列に管理ID か「重複（…）」が入ります');
  }
  return { sheet: sh, name: name };
}
function addListTab() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('リストのタブを足す', 'リストの名前（例：美容 2025冬）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var t = ensureListTab_(r.getResponseText());
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(t.sheet);
  toast_('「リスト：' + t.name + '」を作りました。2行目から下にリストを貼ってください');
}
// ツールから送られた行を、リストのタブの下に足す（見出しはタブに合わせ、無い見出しは右に足す）
function appendToList_(name, heads, rows) {
  var t = ensureListTab_(name);
  var sh = t.sheet;
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var sc = head.indexOf(LIST_STATUS);
  var map = {};
  heads.forEach(function (h) {
    var i = head.indexOf(h);
    if (i < 0) {
      // 別名で同じ項目の列があればそこへ（例：クリニック名・会社名 → 会社名）
      var k = Object.keys(mapImportHeader_([h]))[0];
      if (k) { var m2 = mapImportHeader_(head)[k]; if (m2 != null && m2 !== sc) i = m2; }
    }
    if (i < 0) {
      i = sc >= 0 ? sc : lastHeaderCol_(head);
      if (sc >= 0) { sh.insertColumnBefore(sc + 1); head.splice(sc, 0, h); sc++; }
      else head[i] = h;
      sh.getRange(1, i + 1).setValue(h).setFontWeight('bold').setBackground('#e8eaed');
    }
    map[h] = i;
  });
  var width = head.length;
  var out = rows.map(function (o) { var a = []; for (var c = 0; c < width; c++) a.push(''); heads.forEach(function (h) { a[map[h]] = o[h] == null ? '' : String(o[h]); }); return a; });
  var start = Math.max(lastDataRow_(sh, [1, 2, 3, 4, 5], 2), 1) + 1;
  if (sh.getMaxRows() < start + out.length) sh.insertRowsAfter(sh.getMaxRows(), start + out.length - sh.getMaxRows());
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  sh.getRange(start, 1, out.length, width).setNumberFormat('@').setValues(out);
  return t;
}
// リストごとの件数（ダッシュボード・管理画面）
function listStats_(mt) {
  var by = {};
  listTabs_().forEach(function (sh) { by[listName_(sh)] = { name: listName_(sh), tab: true, rows: Math.max(sh.getLastRow() - 1, 0), stock: 0, flowing: 0, done: 0, dup: 0 }; });
  mt.rows.forEach(function (r) {
    var l = r.get('リスト'); if (!l) return;
    if (!by[l]) by[l] = { name: l, tab: false, rows: 0, stock: 0, flowing: 0, done: 0, dup: 0 };
    var st = r.get('状況');
    if (st === '未対応') by[l].stock++;
    else if (st === 'OFZA待ち' || st === '送付中') by[l].flowing++;
    else if (st === '完了') by[l].done++;
  });
  var dsh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.dup);
  if (dsh && dsh.getLastRow() > 1) dsh.getRange(2, 9, dsh.getLastRow() - 1, 1).getDisplayValues().forEach(function (v) { if (by[v[0]]) by[v[0]].dup++; });
  return Object.keys(by).map(function (k) { return by[k]; });
}
function listName_(sh) { return sh.getName().replace(LIST_PREFIX, '').trim() || sh.getName(); }
function importListTabs_(ctx) {
  var out = [];
  var cfg = (ctx && ctx.cfg) || readCfg_();
  listTabs_().forEach(function (sh) {
    if (ctx && ctx.t0 && late_(ctx)) { ctx.more = true; return; }
    var name = listName_(sh);
    if (ctx && ctx.only && ctx.only !== name) return;
    var lastRow = sh.getLastRow(), lastCol = Math.max(sh.getLastColumn(), 1);
    if (lastRow < 2) return;
    var vals = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    var hr = -1;
    for (var i = 0; i < Math.min(vals.length, 5); i++) if (mapImportHeader_(vals[i])['会社名'] != null || mapImportHeader_(vals[i])['HP'] != null) { hr = i; break; }
    if (hr < 0) { out.push('リスト「' + name + '」：見出しが見つかりません'); return; }
    var head = vals[hr].map(function (h) { return String(h).trim(); });
    var sc = head.indexOf(LIST_STATUS);
    if (sc < 0) {
      sc = lastHeaderCol_(head);
      if (sh.getMaxColumns() < sc + 1) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
      sh.getRange(hr + 1, sc + 1).setValue(LIST_STATUS).setFontWeight('bold').setBackground('#e8eaed')
        .setNote('統合ブックが書く列です。取り込んだら管理ID、重複・除外ならその理由が入ります。空にすると、次の回にもう一度取り込みます');
      head[sc] = LIST_STATUS;
    }
    var map = mapImportHeader_(head.map(function (h, j) { return j === sc ? '' : h; }));
    // 案件：タブの1行目が「案件｜名前」ならそれ、なければ案件の列、なければタブの名前と同じ案件、なければ設定の既定の案件
    var ankens = readAnken_();
    var defAnken = nz_(vals[0][0]) === '案件' && hr > 0 ? String(vals[0][1] || '').trim() : (ankens[name] ? name : String(cfg['既定の案件'] || '').trim());
    var today = fmtDate_(new Date());
    var recs = [];
    for (var r = hr + 1; r < vals.length && recs.length < LIST_ROWS_PER_RUN; r++) {
      if (String(vals[r][sc] || '').trim()) continue;
      var rec = importRecord_(vals[r], map, today);
      if (!rec) continue;
      rec._from = name; rec['リスト'] = name; rec._row = r + 1;
      recs.push(rec);
    }
    if (!recs.length) return;
    var res = importRecords_(recs, defAnken);
    if (res.error) { out.push('リスト「' + name + '」：' + res.error); return; }
    // 結果を「統合ブック」列へ（続いている行ごとにまとめて書く）
    var cells = {};
    recs.forEach(function (rec) { cells[rec._row] = rec._result || '取込'; });
    var rowsIdx = Object.keys(cells).map(Number).sort(function (a, b) { return a - b; });
    var k = 0;
    while (k < rowsIdx.length) {
      var j = k;
      while (j + 1 < rowsIdx.length && rowsIdx[j + 1] === rowsIdx[j] + 1) j++;
      sh.getRange(rowsIdx[k], sc + 1, j - k + 1, 1).setValues(rowsIdx.slice(k, j + 1).map(function (x) { return [cells[x]]; }));
      k = j + 1;
    }
    if (recs.length >= LIST_ROWS_PER_RUN && ctx) ctx.more = true;
    out.push('リスト「' + name + '」' + res.text);
  });
  return out.join(' ／ ');
}

// 取り込む（取込タブ・リストのタブ・リスト作成ツールからの直接送信で使う）。重複は電話・ドメイン・Instagram で見る
function importRecords_(recs, defAnken) {
  var ankens = readAnken_();
  var mt = masterTable_();
  var keys = mt.keySet();
  var add = [], skipped = [], dupRows = [];
  for (var i = 0; i < recs.length; i++) {
    var rec = recs[i];
    rec['案件'] = rec['案件'] || defAnken || '';
    if (rec['_最優先'] != null || rec['希望の手段'] != null) fillContact_(rec);
    if (rec['案件'] && !ankens[rec['案件']]) {
      var msg = '案件「' + rec['案件'] + '」が案件タブにありません。取込を止めました（案件タブに足すか、案件名を直してください）';
      log_('取込', msg);
      return { error: msg };
    }
    if (/除外/.test(rec['リスト判定'] || '')) { rec._result = '除外（リストで除外）'; skipped.push(rec['会社名'] + '（リストで除外）'); dupRows.push(dupRow_(rec, 'リストで除外', '')); continue; }
    var ks = rowKeys_(rec);
    var dup = ks.filter(function (k) { return keys[k]; })[0];
    if (dup) { rec._result = '重複（' + dup + (keys[dup] === 1 ? '' : '／' + keys[dup]) + '）'; skipped.push(rec['会社名'] + '（重複：' + dup + '）'); dupRows.push(dupRow_(rec, '重複（' + dup + '）', keys[dup] === 1 ? '' : keys[dup])); continue; }
    ks.forEach(function (k) { keys[k] = (rec['会社名'] || '') + '（今回の取込）'; });
    add.push(rec);
  }
  var ids = nextIds_(add.length);
  add.forEach(function (rec, j) { rec['管理ID'] = ids[j]; rec['状況'] = '未対応'; rec['最終更新'] = new Date(); rec['リスト'] = rec['リスト'] || rec._from || ''; rec._result = ids[j]; });
  mt.append(add);
  if (skipped.length) log_('取込', '取り込まなかった行 ' + skipped.length + '件（「' + SH.dup + '」タブに残しました）：' + skipped.slice(0, 20).join('、') + (skipped.length > 20 ? ' ほか' : ''));
  writeDupRows_(dupRows);
  return { added: add.length, skipped: skipped.length, text: '取込 ' + add.length + '件' + (skipped.length ? '（重複・除外 ' + skipped.length + '件）' : '') };
}

// 取り込まなかった行（重複・リストで除外）を「重複・除外」タブに残す（どの会社と同じとみたかも）
function dupRow_(rec, why, same) {
  return [new Date(), rec['案件'] || '', rec['会社名'] || '', rec['電話番号'] || '', rec['HP'] || '', rec['Instagram'] || '', why, same || '', rec['_from'] || ''];
}
function writeDupRows_(rows) {
  if (!rows.length) return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = sheet_(ss, SH.dup);
  if (!String(sh.getRange(1, 1).getValue()).trim()) { sh.getRange(1, 1, 1, DUP_HEADERS.length).setValues([DUP_HEADERS]).setFontWeight('bold').setBackground('#e8eaed'); sh.setFrozenRows(1); }
  var start = sh.getLastRow() + 1;
  if (sh.getMaxRows() < start + rows.length) sh.insertRowsAfter(sh.getMaxRows(), start + rows.length - sh.getMaxRows());
  sh.getRange(start, 1, rows.length, DUP_HEADERS.length).setValues(rows);
}

function mapImportHeader_(row) {
  var out = {};
  var norm = row.map(function (h) { return nz_(h); });
  Object.keys(IMPORT_ALIASES).forEach(function (k) {
    var al = IMPORT_ALIASES[k];
    for (var a = 0; a < al.length; a++) {
      var i = norm.indexOf(nz_(al[a]));
      if (i >= 0) { out[k] = i; return; }
    }
  });
  return out;
}

function importRecord_(row, map, today) {
  var g = function (k) { return map[k] == null ? '' : String(row[map[k]] || '').trim(); };
  var rec = {};
  Object.keys(map).forEach(function (k) { rec[k] = g(k); });
  if (!rec['会社名'] && !rec['HP']) return null;
  rec['取込日'] = rec['取込日'] || today;
  // HP が Instagram のとき（site:instagram.com で集めた行）は Instagram の列へ
  var ig = igUrl_(rec['HP']);
  if (ig && !rec['Instagram']) rec['Instagram'] = ig;
  if (rec['Instagram']) rec['Instagram'] = igUrl_(rec['Instagram']) || rec['Instagram'];
  var ng = (rec['営業お断り'] && !/^(なし|-|ー|false|no)$/i.test(rec['営業お断り'])) || /営業お断り/.test(rec['_注意'] || '');
  rec['営業お断り'] = ng ? 'あり' : '';
  delete rec['_注意'];
  fillContact_(rec);
  return rec;
}

// 「最優先の連絡先」（URL かメール）を、問い合わせURL／メールアドレスに振り分ける。「連絡方法」は希望の手段（フォーム／メール／DM）に読み替える（v1.10）
function fillContact_(rec) {
  var pc = String(rec['_最優先'] || '').trim();
  delete rec['_最優先'];
  if (pc) {
    var em = pc.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
    if (em && !/^https?:/i.test(pc)) { if (!rec['メールアドレス']) rec['メールアドレス'] = em[0]; }
    else if (/^https?:\/\//i.test(pc)) { if (igHandle_(pc)) { if (!rec['Instagram']) rec['Instagram'] = igUrl_(pc) || pc; } else if (!rec['問い合わせURL']) rec['問い合わせURL'] = pc; }
  }
  rec['希望の手段'] = wantChannel_(rec['希望の手段']);
  return rec;
}
function wantChannel_(v) {
  v = String(v || '').trim();
  if (!v) return '';
  if (/メール|mail/i.test(v)) return 'メール';
  if (/DM|インスタ|instagram/i.test(v)) return 'DM';
  if (/問い?合わ?せ|フォーム|form/i.test(v)) return 'フォーム';
  return '';
}

// 重複を見分けるキー：電話の数字・ドメイン・Instagram
function rowKeys_(rec) {
  var out = [];
  var d = String(rec['電話番号'] || '').replace(/\D/g, '');
  if (d.length >= 10) out.push('電話 ' + d);
  var dom = domain_(rec['HP']);
  if (dom && !igHandle_(rec['HP'])) out.push('HP ' + dom);
  var h = igHandle_(rec['Instagram']);
  if (h) out.push('Instagram @' + h);
  var m = String(rec['メールアドレス'] || '').trim().toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
  if (m) out.push('メール ' + m[0]);   // v1.9.1：統合の中の重複にもメールを使う（既存ブックの照合と同じキー）
  return out;
}

/* ---------------------------------------------------------------- ストック・件数を指定して流す・ダッシュボード */

// マスターに直接入れた行（管理ID が空）にも、重複チェックをして管理ID を付け、ストックにする
function normalizeMaster_(mt) {
  var keys = {};
  mt.rows.forEach(function (r) { if (r.get('管理ID')) rowKeys_(rowObj_(r)).forEach(function (k) { keys[k] = 1; }); });
  var fresh = mt.rows.filter(function (r) { return !r.get('管理ID') && (r.get('会社名') || r.get('HP')); });
  var ids = nextIds_(fresh.length);
  var add = 0, dup = 0;
  fresh.forEach(function (r, i) {
    var o = rowObj_(r);
    var ks = rowKeys_(o);
    var hit = ks.filter(function (k) { return keys[k]; })[0];
    r.set('管理ID', ids[i]);
    r.set('取込日', r.get('取込日') || fmtDate_(new Date()));
    if (r.get('Instagram')) r.set('Instagram', igUrl_(r.get('Instagram')) || r.get('Instagram'));
    if (hit) { r.set('状況', '重複'); r.set('理由・メモ', '重複：' + hit); dup++; }
    else { ks.forEach(function (k) { keys[k] = 1; }); r.set('状況', '未対応'); add++; }
    r.set('最終更新', new Date());
  });
  // 1.5 までの「ストック」は「未対応」に読み替える
  mt.rows.forEach(function (r) { if (r.get('管理ID') && (r.get('状況') === '' || r.get('状況') === 'ストック')) { r.set('状況', '未対応'); } });
  return add || dup ? 'マスターに直接入った行 ' + add + '件を未対応に' + (dup ? '（重複 ' + dup + '件）' : '') : '';
}

var DASH = { anken: 'B3', count: 'B4', mode: 'B5', go: 'B6', last: 'B7', list: 'B8', order: 'B9', updated: 'B2', tableRow: 10 };
var LIST_COLS = ['リスト', '貼った行', '未対応', '流し中', '送付済み', '重複・除外'];
var STAGES = ['未対応', 'OFZA確認中', 'OFZA問題なし・記載待ち', 'OFZA記録済み・送付前', '送付中', '下書き', '送付済み', '追撃候補', '追撃対象', '追撃済み', '送付できず', '除外', '要確認', '対象外', '重複'];
var DASH_COLS = ['案件'].concat(STAGES).concat(['目標', '不足件数']);
var DASH_COUNT_KEYS = STAGES;

// 段階（マスターの「段階」列・ダッシュボード・管理画面で使う名前）
//   未対応：重複チェックだけ済んだ ／ OFZA確認中 ／ OFZA問題なし・記載待ち：本文あり・OFZA にまだ書いていない
//   OFZA記録済み・送付前：送るだけ ／ 送付中 ／ 下書き：Gmail の下書きまで入れた ／ 送付済み
//   追撃候補：新規で送って、追撃の日の前 ／ 追撃対象：追撃の日を過ぎた（未返信）／ 追撃済み ／ 送付できず ／ 除外 ／ 重複 ／ 要確認 ／ 対象外
function stage_(r) {
  var st = String(r.get('状況') || '');
  if (st === '未対応' || st === 'ストック') return '未対応';
  if (st === 'OFZA待ち') return 'OFZA確認中';
  if (/^要確認/.test(st)) return '要確認';
  if (/^対象外/.test(st)) return '対象外';
  var cells = Object.keys(CH).map(function (c) { return String(r.get(CH[c].cell) || ''); });
  if (!cells.some(function (v) { return v === '送信済み'; }) && cells.some(function (v) { return v === '要確認'; })) return '要確認';
  var sent = cells.some(function (v) { return v === '送信済み'; });
  var draft = cells.some(function (v) { return v === '下書き'; });
  if (st === '完了' || (st === '送付中' && (sent || draft))) {
    if (!sent && draft) return '下書き';
    var fu = String(r.get('追撃') || '');
    if (fu === '予定') { var fd = toDate_(r.get('追撃予定日')); return fd && fd.getTime() <= endOfToday_() ? '追撃対象' : '追撃候補'; }
    if (fu === '済み') return '追撃済み';
    return st === '完了' ? '送付済み' : '送付中';
  }
  if (st !== '送付中') return st;
  var rec = r.get('OFZA記載完了') === true;
  if (cells.some(function (v) { return v === HOLD + '（本文あり）'; })) return rec ? 'OFZA記録済み・送付前' : 'OFZA問題なし・記載待ち';
  if (cells.some(function (v) { return v.indexOf(HOLD) === 0; })) return 'OFZA問題なし・本文作成中';
  return '送付中';
}
function setStages_(mt) { mt.rows.forEach(function (r) { if (r.get('管理ID')) r.set('段階', stage_(r)); }); }

function setupDash_(ss) {
  var d = sheet_(ss, SH.dash);
  if (String(d.getRange('A1').getValue()).trim()) return d;
  d.getRange('A1').setValue('ダッシュボード').setFontWeight('bold');
  d.getRange('A2').setValue('最終更新');
  d.getRange('A3').setValue('案件');
  d.getRange('A4').setValue('件数');
  d.getRange('A5').setValue('流し方');
  d.getRange('A6').setValue('実行する');
  d.getRange('A7').setValue('前回の実行');
  d.getRange(DASH.anken).setValue('すべて');
  d.getRange(DASH.count).setValue(500).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['50', '100', '300', '500', '1000', '2000'], true).setAllowInvalid(true).build());
  d.getRange(DASH.mode).setValue(MODES[0]).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(MODES, true).setAllowInvalid(false).build());
  d.getRange(DASH.go).insertCheckboxes();
  d.getRange('A8').setValue('リスト');
  d.getRange(DASH.list).setValue('すべて');
  d.getRange('C8').setValue('← どのリスト（「リスト：名前」のタブ）から流すか。すべて＝リストを問わず古い順');
  d.getRange('C3').setValue('← 流す案件（すべて＝全案件から古い順）');
  d.getRange('C4').setValue('← 何件流すか（一覧にない数も入れられます）');
  d.getRange('C5').setValue('← 一括＝送付まで／本文作成まで＝OFZA 照合と本文まで（OFZA には書かない）／準備済みを送付＝本文済みを OFZA に記載して送る／記載のみ＝本文済みを OFZA に記載して送付は待つ／記載済みを送付＝OFZA に記載済みの行を送る');
  d.getRange('C6').setValue('← 印を付けると流します（流したら印は自動で外れます）');
  d.getRange(DASH.tableRow, 1, 1, DASH_COLS.length).setValues([DASH_COLS]).setFontWeight('bold').setBackground('#e8eaed');
  d.setColumnWidth(1, 160);
  return d;
}

// ダッシュボードの「実行する」に印があれば、指定の件数をストックから流す
function releaseFromDash_(mt, ctx) {
  var d = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.dash);
  if (!d || d.getRange(DASH.go).getValue() !== true) return '';
  var anken = String(d.getRange(DASH.anken).getDisplayValue() || '').trim() || 'すべて';
  var n = Math.floor(num_(d.getRange(DASH.count).getValue(), 0));
  var mode = normMode_(d.getRange(DASH.mode).getDisplayValue()) || MODES[0];
  var list = String(d.getRange(DASH.list).getDisplayValue() || '').trim() || 'すべて';
  var order = String(d.getRange(DASH.order).getDisplayValue() || '').trim() || ORDERS[0];
  if ((mode === MODES[2] || mode === MODES[4]) && (!ctx || !ctx.full)) return ''; // 各ツールのブックを開くので、自動実行（10分ごと）かメニューで行う
  var res = releaseByMode_(mt, ctx, mode, anken, n, list, order);
  d.getRange(DASH.go).setValue(false);
  d.getRange(DASH.last).setValue(fmt_(new Date()) + '　' + res);
  log_('実行', res);
  return res;
}

// ストックの古い順（マスターの上から）に n 件を「OFZA待ち」にする
var LAST_RELEASED = 0;
// リストのタブに、まだ取り込んでいない行（「統合ブック」列が空の行）が何行あるか
function pendingListRows_(list) {
  var n = 0;
  listTabs_().forEach(function (sh) {
    var name = listName_(sh);
    if (list && list !== 'すべて' && name !== list) return;
    var lastRow = sh.getLastRow(), lastCol = Math.max(sh.getLastColumn(), 1);
    if (lastRow < 2) return;
    var vals = sh.getRange(1, 1, Math.min(lastRow, 5), lastCol).getDisplayValues();
    var hr = -1, sc = -1;
    for (var i = 0; i < vals.length; i++) if (mapImportHeader_(vals[i])['会社名'] != null || mapImportHeader_(vals[i])['HP'] != null) { hr = i; sc = vals[i].map(function (h) { return String(h).trim(); }).indexOf(LIST_STATUS); break; }
    if (hr < 0) return;
    if (sc < 0) { n += lastRow - hr - 1; return; }
    var rows = lastRow - hr - 1;
    if (rows <= 0) return;
    var st = sh.getRange(hr + 2, sc + 1, rows, 1).getDisplayValues();
    var a = sh.getRange(hr + 2, 1, rows, Math.min(lastCol, 3)).getDisplayValues();
    st.forEach(function (v, k) { if (!String(v[0]).trim() && a[k].some(function (x) { return String(x).trim(); })) n++; });
  });
  return n;
}

function releaseStock_(mt, anken, n, how, list, order) {
  if (!(n > 0)) return '件数が 0 なので流しませんでした';
  var all = !anken || anken === 'すべて';
  var allL = !list || list === 'すべて';
  var picked = 0;
  var rows = ordered_(mt.rows, order);
  for (var i = 0; i < rows.length && picked < n; i++) {
    var r = rows[i];
    if (r.get('状況') !== '未対応' && r.get('状況') !== 'ストック') continue;
    if (FIRST_ON && r.get('一次確認') !== '対応できる') continue;   // 事前に確認できた会社だけ流す（v1.13）
    if (!all && r.get('案件') !== anken) continue;
    if (!allL && r.get('リスト') !== list) continue;
    r.set('状況', 'OFZA待ち');
    r.set('流し方', how || '送付まで');
    r.set('最終更新', new Date());
    picked++;
  }
  LAST_RELEASED = picked;
  return (all ? 'すべての案件' : '案件「' + anken + '」') + (allL ? '' : '・リスト「' + list + '」') + 'の未対応から ' + picked + '件を' + (how === '準備まで' ? '本文作成まで（送付は待つ）' : '送付まで') + '流しました' + (picked < n ? (FIRST_ON ? '（一次確認で「対応できる」の会社が ' + n + '件に足りませんでした）' : '（未対応が ' + n + '件に足りませんでした）') : '');
}

// 「本文作成まで」で流して本文ができた行を、古い順に n 件送れる状態にする
// 配る時に送信を待たせる行：本文作成まで（送付は待つ）で流した行と、OFZA にまだ送付を記載していない行
var RECORD_GATE = true; // readCfg_ の「OFZAに記載してから送る」で上書き
function mustHold_(r) { return r.get('流し方') === '準備まで' || r.get('流し方') === '記載まで' || (RECORD_GATE && r.get('OFZA記載完了') !== true); }
function hasBody_(r) { return Object.keys(CH).some(function (k) { return r.get(CH[k].cell) === HOLD + '（本文あり）'; }); }
function heldNow_(r) { return Object.keys(CH).some(function (k) { return String(r.get(CH[k].cell)).indexOf(HOLD) === 0; }); }

// 本文ができた「送付まで」の行に、OFZA確認タブ B列「記載OK」を付ける（OFZA照合ツールはこの行だけを記載する）。
// 記載の前に、OFZA の確認が古い行は確認し直す（確認の質は落とさない）。対象でなくなった行の「記載OK」は外す
function gateRecord_(mt, ctx) {
  if (!RECORD_GATE) return '';
  var o = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.ofza);
  if (!o || o.getLastRow() < OFZA.dataRow) return '';
  var n0 = o.getLastRow() - OFZA.dataRow + 1;
  var tgt = o.getRange(OFZA.dataRow, colIndex_(OFZA.target), n0, 1).getValues();
  var ids = o.getRange(OFZA.dataRow, colIndex_(OFZA.caseId), n0, 1).getDisplayValues();
  var dn = o.getRange(OFZA.dataRow, colIndex_(OFZA.done), n0, 1).getValues();
  var rowOf = {};
  ids.forEach(function (x, i) { if (x[0]) rowOf[String(x[0]).trim()] = i; });
  var validMs = num_(ctx.cfg['OFZA確認の有効日数'], 3) * 86400000;
  var want = {}, rech = 0;
  mt.rows.forEach(function (r) {
    var id = r.get('管理ID');
    if (!id || r.get('状況') !== '送付中' || r.get('流し方') === '準備まで' || r.get('OFZA記載完了') === true) return;
    if (!hasBody_(r) || r.get('OFZA確認') !== 'ofza問題なし') return;
    var at = r.get('OFZA確認日時');
    var ms = at instanceof Date ? at.getTime() : (at ? new Date(at).getTime() : 0);
    if (validMs > 0 && (!ms || Date.now() - ms > validMs)) {
      if (r.get('_recheck') !== 1) { r.set('OFZA確認', ''); r.set('OFZA確認日時', ''); r.set('_recheck', 1); r.set('理由・メモ', 'OFZA に記載する前に、OFZA で確認し直し中'); rech++; }
      return;
    }
    if (rowOf[id] != null) want[id] = true;
  });
  if (rech) applyRecheck_(mt);
  var on = [], off = [];
  ids.forEach(function (x, i) {
    var id = String(x[0] || '').trim();
    var cur = String(tgt[i][0] || '').trim();
    if (want[id] && cur !== '記載OK' && dn[i][0] !== true) on.push(OFZA.target + (OFZA.dataRow + i));
    if (!want[id] && cur === '記載OK' && dn[i][0] !== true) off.push(OFZA.target + (OFZA.dataRow + i));
  });
  setCells_(o, on, '記載OK');
  setCells_(o, off, null);
  var parts = [];
  if (on.length) parts.push('OFZA 記載待ち ' + on.length + '件');
  if (rech) parts.push('記載前の確認し直し ' + rech + '件');
  return parts.join('・');
}

// OFZA に記載できた「送付まで」の行を、待たせていた送信ツールから送信に回す
function releaseRecorded_(mt, ctx) {
  if (yes_(ctx.cfg['送付を止める（一括停止）'])) return '';
  var groups = {}, order = [];
  mt.rows.forEach(function (r) {
    if (r.get('状況') !== '送付中' || r.get('流し方') === '準備まで' || r.get('流し方') === '記載まで') return;
    if (RECORD_GATE && r.get('OFZA記載完了') !== true) return;
    if (ofzaStale_(r, ctx.cfg)) { if (Object.keys(CH).some(function (k) { return r.get(CH[k].cell) === HOLD + '（本文あり）'; })) holdStaleRecorded_(r, ctx.cfg); return; }
    Object.keys(CH).forEach(function (k) {
      if (r.get(CH[k].cell) !== HOLD + '（本文あり）') return;
      var t = toolForRow_(ctx, k, r);
      if (!t) return;
      if (!groups[t.key]) { groups[t.key] = { tool: t, ids: [] }; order.push(t.key); }
      groups[t.key].ids.push({ id: r.get('管理ID') + (k === 'DM' ? '#DM' : ''), row: r, k: k });
    });
  });
  var done = 0;
  order.forEach(function (key) {
    var g = groups[key];
    var ok = g.tool.release(g.ids.map(function (x) { return x.id; }), g.ids.length);
    g.ids.forEach(function (x) { if (ok[x.id]) { x.row.set(CH[x.k].cell, '送付待ち'); x.row.set('最終更新', new Date()); done++; } });
  });
  return done ? 'OFZA 記載済みを送付に回した ' + done + '件' : '';
}

// リストの送る手段を、あとから切り替える（v1.12）。apply=false なら件数だけ数える
// ・まだ流していない会社：希望の手段を書くだけ（流すときにその手段を先にする）
// ・流し中で、どの手段もまだ送っていない会社：その手段を先頭にし直す。先に配っていたフォームの行は「中止（切り替え）」にして送らない
// ・どれかの手段で送った・送信中の会社、その手段の宛先がない会社：変えない
function setListPrefer_(mt, ctx, list, prefer, apply) {
  list = String(list || '').trim().replace(LIST_PREFIX, '');
  var want = wantChannel_(prefer);
  var out = { ok: true, list: list, prefer: want, notYet: 0, switched: 0, already: 0, sent: 0, noAddress: 0, excluded: 0 };
  if (!list) return { ok: false, error: 'リストを選んでください' };
  var waitingCell = function (v) { v = String(v || ''); return v.indexOf(HOLD) === 0 || v === '配布済み'; };
  var cand = [], cancel = {};
  mt.rows.forEach(function (r) {
    if (String(r.get('リスト') || '').trim() !== list) return;
    var st = r.get('状況');
    if (/除外|対象外|完了|送付できず|重複/.test(st)) { out.excluded++; return; }
    if (want && want !== 'フォーム' && !(want === 'メール' ? r.get('メールアドレス') : r.get('Instagram'))) { out.noAddress++; return; }
    var chs = String(r.get('送る手段') || '').split('→').filter(function (k) { return CH[k]; });
    if (!chs.length) { out.notYet++; if (apply) { r.set('希望の手段', want); r.set('最終更新', new Date()); } return; }
    if (!want || chs[0] === want) { out.already++; if (apply && want) r.set('希望の手段', want); return; }
    if (chs.indexOf(want) < 0) { out.noAddress++; return; }
    // どの手段もまだ送っていない（予定・送信待ち・配っただけ）会社だけ
    var busy = chs.some(function (k) { var v = String(r.get(CH[k].cell) || ''); return v && v !== '予定' && v !== '—' && !waitingCell(v); });
    if (busy) { out.sent++; return; }
    var c = { r: r, chs: chs, ids: [] };
    chs.forEach(function (k) { if (waitingCell(r.get(CH[k].cell))) { var t = toolForRow_(ctx, k, r); var id = r.get('管理ID') + (k === 'DM' ? '#DM' : ''); if (!t || !t.cancel) { c.bad = true; return; } (cancel[t.key] = cancel[t.key] || { t: t, ids: [] }).ids.push(id); c.ids.push(id); } });
    if (c.bad) { out.sent++; return; }
    cand.push(c);
  });
  if (!apply) { out.switched = cand.length; return out; }
  // 送付ブックの行を先に止める。止められた（まだ送信待ちだった）会社だけ切り替える
  var stopped = {};
  Object.keys(cancel).forEach(function (k) { var ok = cancel[k].t.cancel(cancel[k].ids, want + 'に切り替え'); Object.keys(ok).forEach(function (id) { stopped[id] = 1; }); });
  cand.forEach(function (c) {
    if (c.ids.some(function (id) { return !stopped[id]; })) { out.sent++; return; }
    var r = c.r;
    c.chs.forEach(function (k) { r.set(CH[k].cell, '予定'); });
    r.set('送る手段', [want].concat(c.chs.filter(function (k) { return k !== want; })).join('→'));
    r.set('希望の手段', want);
    r.set('理由・メモ', 'リスト「' + list + '」の送る手段を「' + want + '」に切り替えました（まだ送っていなかったので、' + want + 'を先にします）');
    r.set('最終更新', new Date());
    out.switched++;
  });
  return out;
}

// OFZA照合ツールの記載が終わったあと（管理ツールから）：「記載OK」を付けたのに記載されなかった行は送らずに止める
function recordDone_(mt) {
  var o = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.ofza);
  if (!o || o.getLastRow() < OFZA.dataRow) return 0;
  var n0 = o.getLastRow() - OFZA.dataRow + 1;
  var tgt = o.getRange(OFZA.dataRow, colIndex_(OFZA.target), n0, 1).getValues();
  var ids = o.getRange(OFZA.dataRow, colIndex_(OFZA.caseId), n0, 1).getDisplayValues();
  var dn = o.getRange(OFZA.dataRow, colIndex_(OFZA.done), n0, 1).getValues();
  var byId = {}; mt.rows.forEach(function (r) { if (r.get('管理ID')) byId[r.get('管理ID')] = r; });
  var off = [], n = 0;
  ids.forEach(function (x, i) {
    var id = String(x[0] || '').trim();
    if (String(tgt[i][0] || '').trim() !== '記載OK') return;
    if (dn[i][0] === true) { if (byId[id]) byId[id].set('OFZA記載完了', true); return; }
    off.push(OFZA.target + (OFZA.dataRow + i));
    var r = byId[id];
    if (!r || r.get('状況') !== '送付中') return;
    Object.keys(CH).forEach(function (k) { if (String(r.get(CH[k].cell)).indexOf(HOLD) === 0) r.set(CH[k].cell, '中止'); });
    r.set('状況', '要確認');
    r.set('理由・メモ', 'OFZA に記載できなかったので送っていません（OFZA照合ツールの記録の結果を確かめてください）');
    r.set('最終更新', new Date());
    n++;
  });
  setCells_(o, off, null);
  return n;
}

function releasePrepared_(mt, ctx, anken, n, list, order) {
  if (!(n > 0)) return '件数が 0 なので送りませんでした';
  var all = !anken || anken === 'すべて';
  var allL = !list || list === 'すべて';
  var groups = {}; // ツールのタブごとに、候補の管理ID を（指定の順で）
  var sortBy = order, order = [];
  ordered_(mt.rows, sortBy).forEach(function (r) {
    if (r.get('状況') !== '送付中' || r.get('流し方') !== '準備まで') return;
    if (!all && r.get('案件') !== anken) return;
    if (!allL && r.get('リスト') !== list) return;
    Object.keys(CH).forEach(function (k) {
      if (String(r.get(CH[k].cell)).indexOf(HOLD) !== 0 && r.get(CH[k].cell) !== '配布済み') return;
      var t = toolForRow_(ctx, k, r);
      if (!t) return;
      if (!groups[t.key]) { groups[t.key] = { tool: t, ids: [] }; order.push(t.key); }
      groups[t.key].ids.push({ id: r.get('管理ID') + (k === 'DM' ? '#DM' : ''), row: r, k: k });
    });
  });
  var validMs = num_(ctx.cfg['OFZA確認の有効日数'], 3) * 86400000, stale = 0;
  order.forEach(function (key) {
    groups[key].ids = groups[key].ids.filter(function (x) {
      var at = x.row.get('OFZA確認日時');
      var ms = at instanceof Date ? at.getTime() : (at ? new Date(at).getTime() : 0);
      if (validMs > 0 && (!ms || Date.now() - ms > validMs)) {
        if (x.row.get('OFZA記載完了') === true) { if (x.row.get('状況') === '送付中') holdStaleRecorded_(x.row, ctx.cfg); return false; }
        if (x.row.get('_recheck') !== 1) { x.row.set('OFZA確認', ''); x.row.set('OFZA確認日時', ''); x.row.set('_recheck', 1); x.row.set('理由・メモ', '送付の前に OFZA で確認し直し中'); stale++; }
        return false;
      }
      return true;
    });
  });
  if (stale) applyRecheck_(mt);
  var left = n, done = 0, queued = 0;
  // OFZA にまだ記載していない行は「送付まで」に切り替えるだけ（次の回で OFZA に記載 → 記載できたら送る）
  if (RECORD_GATE) order.forEach(function (key) {
    groups[key].ids = groups[key].ids.filter(function (x) {
      if (x.row.get('OFZA記載完了') === true) return true;
      if (left > 0 && x.row.get(CH[x.k].cell) === HOLD + '（本文あり）' && x.row.get('流し方') === '準備まで') { x.row.set('流し方', '送付まで'); x.row.set('最終更新', new Date()); queued++; done++; left--; }
      return false;
    });
  });
  order.forEach(function (key) {
    if (left <= 0) return;
    var g = groups[key];
    if (!g.ids.length) return;
    var ok = g.tool.release(g.ids.map(function (x) { return x.id; }), left);
    g.ids.forEach(function (x) {
      if (ok[x.id]) { x.row.set('流し方', '送付まで'); x.row.set(CH[x.k].cell, '送付待ち'); x.row.set('最終更新', new Date()); done++; left--; }
    });
  });
  LAST_RELEASED = done;
  return (all ? 'すべての案件' : '案件「' + anken + '」') + 'の準備済みから ' + done + '件を送付に回しました' + (queued ? '（うち ' + queued + '件は OFZA に記載してから送ります）' : '') + (done < n ? '（本文ができている行が ' + n + '件に足りませんでした）' : '') + (stale ? '。OFZA の確認が古い ' + stale + '件は確認し直してから送れるようにします' : '');
}

// 案件ごとの件数（ダッシュボードとツール連携で使う）
function countsByAnken_(mt, ctx) {
  var ankens = ankens_(ctx);
  var names = Object.keys(ankens);
  var by = {};
  var blank = function () { var o = {}; STAGES.forEach(function (k) { o[k] = 0; }); return o; };
  names.forEach(function (n) { by[n] = blank(); });
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID')) return;
    var an = r.get('案件') || '（案件なし）';
    if (!by[an]) by[an] = blank();
    var k = stage_(r);
    if (k === 'OFZA問題なし・本文作成中') k = '送付中';
    if (by[an][k] != null) by[an][k]++;
    // 各ツールの仕事の残り（管理ツールが、空いたツールから並行に動かすのに使う）（v1.10）
    if (r.get('状況') !== '送付中') return;
    var w = by[an];
    Object.keys(CH).forEach(function (ch) {
      var v = String(r.get(CH[ch].cell) || '');
      var key = ch === 'メール' ? 'Mail' : ch === 'DM' ? 'Dm' : 'Form';
      if (v === HOLD) w['_compose' + key] = (w['_compose' + key] || 0) + 1;
      if (v === '送付待ち' || v === '配布済み') w['_send' + key] = (w['_send' + key] || 0) + 1;
    });
    if (k === 'OFZA問題なし・記載待ち' && r.get('流し方') !== '準備まで') w._recordable = (w._recordable || 0) + 1;
  });
  var defTarget = num_(ctx.cfg['ストック目標'], null); // 空欄＝上限なし
  return Object.keys(by).map(function (an) {
    var t = ankens[an] && String(ankens[an].target || '').trim() !== '' ? num_(ankens[an].target, defTarget) : defTarget;
    var o = by[an];
    var work = {}; Object.keys(o).forEach(function (x) { if (x.charAt(0) === '_') { work[x.slice(1)] = o[x]; delete o[x]; } });
    return { name: an, counts: o, work: work, target: t, shortage: t == null ? 0 : Math.max(0, t - o['未対応']), followupDue: o['追撃対象'] || 0 };
  });
}

function updateDash_(mt, ctx) {
  var d = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.dash);
  if (!d) return;
  var list = countsByAnken_(mt, ctx);
  var rows = list.map(function (x) { return [x.name].concat(DASH_COUNT_KEYS.map(function (k) { return x.counts[k]; })).concat([x.target == null ? '上限なし' : x.target, x.target == null ? '' : x.shortage]); });
  // 1.4 までのダッシュボード（表の見出しが9行目）を、リストを選ぶ行（8行目）のある形に直す
  if (String(d.getRange('A8').getValue()).trim() !== 'リスト') {
    var lr0 = Math.max(d.getLastRow(), 9);
    d.getRange(8, 1, lr0 - 7, Math.max(DASH_COLS.length, 3)).clearContent().setFontWeight('normal').setBackground(null);
    d.getRange('A8').setValue('リスト');
    d.getRange(DASH.list).setValue('すべて');
    d.getRange('C8').setValue('← どのリスト（「リスト：名前」のタブ）から流すか。すべて＝リストを問わず古い順');
  }
  // 1.6 までのダッシュボードに「順番」の行（9行目）を足す
  if (String(d.getRange('A9').getValue()).trim() !== '順番') {
    d.getRange('A9').setValue('順番');
    d.getRange(DASH.order).setValue(ORDERS[0]).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ORDERS, true).setAllowInvalid(false).build());
    d.getRange('C9').setValue('← 古い順＝管理ID の小さい順／新しい順＝管理ID の大きい順（最近取り込んだ会社から）');
    d.getRange(DASH.mode).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(MODES, true).setAllowInvalid(false).build());
  }
  // 1.12：流し方の名前を変えた。前の名前のままなら新しい名前に書き換え、選択肢も入れ直す
  var rawMode = String(d.getRange(DASH.mode).getDisplayValue() || '').trim();
  if (MODES.indexOf(rawMode) < 0) {
    d.getRange(DASH.mode).clearDataValidations().setValue(normMode_(rawMode) || MODES[0]);
    d.getRange(DASH.mode).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(MODES, true).setAllowInvalid(false).build());
  }
  d.getRange(DASH.tableRow, 1, 1, DASH_COLS.length).setValues([DASH_COLS]).setFontWeight('bold').setBackground('#e8eaed');
  var old2 = Math.max(d.getLastRow() - DASH.tableRow, 0);
  if (old2) d.getRange(DASH.tableRow + 1, 1, old2, Math.max(DASH_COLS.length, LIST_COLS.length)).clearContent().setFontWeight('normal').setBackground(null);
  if (rows.length) d.getRange(DASH.tableRow + 1, 1, rows.length, DASH_COLS.length).setValues(rows);
  var ls = listStats_(mt);
  var lr = DASH.tableRow + rows.length + 2;
  d.getRange(lr, 1, 1, LIST_COLS.length).setValues([LIST_COLS]).setFontWeight('bold').setBackground('#e8eaed');
  if (ls.length) d.getRange(lr + 1, 1, ls.length, LIST_COLS.length).setValues(ls.map(function (x) { return [x.name, x.rows, x.stock, x.flowing, x.done, x.dup]; }));
  d.getRange(DASH.list).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['すべて'].concat(ls.map(function (x) { return x.name; })), true).setAllowInvalid(true).build());
  d.getRange(DASH.updated).setValue(fmt_(new Date()));
  var names = ['すべて'].concat(Object.keys(ankens_(ctx)));
  d.getRange(DASH.anken).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(names, true).setAllowInvalid(false).build());
}

// 「実行する」に印を付けたら、10分を待たずにすぐ流す（このブックの中だけで終わる処理）
function onEdit(e) {
  try {
    if (!e || !e.range || e.range.getSheet().getName() !== SH.dash || e.range.getA1Notation() !== DASH.go || e.range.getValue() !== true) return;
    withLock_(function () {
      var mt = masterTable_();
      releaseFromDash_(mt, { cfg: readCfg_() });
      mt.flush();
      updateDash_(mt, { cfg: readCfg_() });
      return 'ok';
    });
  } catch (err) { /* 失敗しても印は残るので、次の自動実行で流れます */ }
}
function releaseNow() {
  var r = withLock_(function () {
    var d = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.dash);
    d.getRange(DASH.go).setValue(true);
    var mt = masterTable_();
    var ctx = { cfg: readCfg_(), t0: Date.now(), fetches: 0, full: true };
    var res = releaseFromDash_(mt, ctx);
    mt.flush();
    updateDash_(mt, { cfg: readCfg_() });
    return res;
  });
  toast_(r || '他の処理が動いています。少し待ってください');
}

/* ---------------------------------------------------------------- リスト作成ツールとの連携（ウェブアプリ） */

// GET ?action=status&token=… → 案件ごとのストック・目標・不足件数
function doGet(e) {
  var p = (e && e.parameter) || {};
  return json_(api_(p));
}
// POST {token, action:'import', anken, rows:[{見出し: 値}]} → 重複を除いてストックに足す
function doPost(e) {
  var p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: '送られた内容を読めません' }); }
  return json_(api_(p));
}
function api_(p) {
  TPL_CACHE = null; ANKEN_CACHE = null;
  var cfg = readCfg_();
  var token = String(cfg['合言葉（ツール連携）'] || '').trim();
  if (!token || String(p.token || '') !== token) return { ok: false, error: '合言葉が違います（統合ブックの設定タブ「合言葉（ツール連携）」を入れてください）' };
  if (p.action === 'run') return { ok: true, result: run_() }; // 10分を待たずに1回まわす（run_ が自分でロックを取る）
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return { ok: false, error: '統合ブックが処理中です。少し待ってもう一度送ってください' };
  try {
    if (p.action === 'status') {
      var mt = masterTable_();
      var ctx = { cfg: cfg };
      var ss0 = SpreadsheetApp.getActiveSpreadsheet();
      return { ok: true, version: HUB_VERSION, lists: listStats_(mt), bookId: ss0.getId(), bookUrl: ss0.getUrl ? ss0.getUrl() : '', modes: MODES, orders: ORDERS, sheets: sheetsFor_(ctx, 'すべて'), stopped: yes_(cfg['送付を止める（一括停止）']), ankens: countsByAnken_(mt, ctx).map(function (x) { return { name: x.name, stock: x.counts['未対応'], stages: x.counts, prepared: x.counts['OFZA問題なし・記載待ち'] + x.counts['OFZA記録済み・送付前'], unrecorded: x.counts['OFZA問題なし・記載待ち'], recorded: x.counts['OFZA記録済み・送付前'], waiting: x.counts['OFZA確認中'], sending: x.counts['送付中'], drafts: x.counts['下書き'], done: x.counts['送付済み'] + x.counts['追撃候補'] + x.counts['追撃対象'] + x.counts['追撃済み'], target: x.target, shortage: x.shortage, followupDue: x.followupDue, composeForm: x.work.composeForm || 0, composeMail: x.work.composeMail || 0, composeDm: x.work.composeDm || 0, sendForm: x.work.sendForm || 0, sendMail: x.work.sendMail || 0, sendDm: x.work.sendDm || 0, recordable: x.work.recordable || 0, sheets: sheetsFor_(ctx, x.name === '（案件なし）' ? '' : x.name), compose: composeMode_(cfg, x.name === '（案件なし）' ? '' : x.name) }; }), compose: composeMode_(cfg, ''), assign: assignStats_(), templates: Object.keys(templates_().byName), listTemplates: templates_().byList, tabs: tabWork_(mt, ctx), first: FIRST_ON, firstCounts: firstCounts_(mt), cases: caseRows_(mt, cfg), autoPipe: yes_(cfg['通しの自動（営業オート）']) };
    }
    // 管理ツールから：案件・件数・流し方を指定して流す（ダッシュボードの「実行する」と同じ）
    if (p.action === 'release') {
      var mode = normMode_(p.mode) || MODES[0];
      var n = Math.floor(num_(p.count, 0));
      var anken = String(p.anken || '').trim() || 'すべて';
      var mt3 = masterTable_();
      var ctx3 = { cfg: cfg, t0: Date.now(), fetches: 0, full: true };
      var list = String(p.list || '').trim();
      var order = ORDERS.indexOf(String(p.order || '')) >= 0 ? String(p.order) : ORDERS[0];
      // 貼ったばかりのリストの取込が終わっていなければ、流さずに知らせる（取込の続きはすぐ動かす）
      if (mode === MODES[0] || mode === MODES[1] || mode === MODES[5]) {
        var pend = pendingListRows_(list);
        if (pend > 0) { scheduleContinue_(); return { ok: false, error: (list && list !== 'すべて' ? 'リスト「' + list + '」' : 'リスト') + 'の取込がまだ途中です（残り ' + pend + '行）。取込は自動で続けているので、1〜3分たってからもう一度「実行」を押してください', pending: pend }; }
      }
      var text = releaseByMode_(mt3, ctx3, mode, anken, n, list, order);
      setStages_(mt3);
      mt3.flush();
      updateDash_(mt3, ctx3);
      var d = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.dash);
      if (d) d.getRange(DASH.last).setValue(fmt_(new Date()) + '　' + text + '（管理ツールから）');
      log_('実行', text + '（管理ツールから）');
      return { ok: true, result: text, released: LAST_RELEASED, sheets: sheetsFor_(ctx3, anken), compose: composeMode_(cfg, anken === 'すべて' ? '' : anken), autoPipe: yes_(cfg['通しの自動（営業オート）']) };
    }
    // メール送信ツールで Gmail の下書きに入れた行（{sheet, row}）→ マスターの「メール」を「下書き」にする
    if (p.action === 'drafts') {
      var items = Array.isArray(p.items) ? p.items : [];
      var mtD = masterTable_();
      var byIdD = {}; mtD.rows.forEach(function (r) { if (r.get('管理ID')) byIdD[r.get('管理ID')] = r; });
      var mb = SpreadsheetApp.openById(bookId_(cfg['メール送信ブックID']));
      var nD = 0, bySheet = {};
      items.forEach(function (it) { (bySheet[it.sheet || ''] = bySheet[it.sheet || ''] || []).push(it); });
      Object.keys(bySheet).forEach(function (tab) {
        var sh = mb.getSheetByName(tab);
        if (!sh) return;
        bySheet[tab].forEach(function (it) {
          var rowN = Number(it.row);
          if (!(rowN >= MAIL.dataRow)) return;
          var id = String(sh.getRange(rowN, MAIL.hubId).getValue() || '').trim();
          var r = byIdD[id];
          if (!r || r.get('メール') === '送信済み') return;
          r.set('メール', '下書き');
          r.set('メール日時', it.at ? new Date(it.at) : new Date());
          r.set('最終更新', new Date());
          nD++;
        });
      });
      setStages_(mtD);
      mtD.flush();
      if (nD) log_('ツール連携', 'Gmail の下書きに入れた ' + nD + '件を「下書き」にしました');
      return { ok: true, marked: nD };
    }
    if (p.action === 'recordDone') {
      var mtR = masterTable_();
      var nR = recordDone_(mtR);
      setStages_(mtR);
      mtR.flush();
      if (nR) log_('ツール連携', 'OFZA に記載できなかった ' + nR + '件を「要確認」にしました（送っていません）');
      return { ok: true, failed: nR };
    }
    // 雛形（v1.11）：名前の一覧とリストごとの選択／リストの雛形を変える
    if (p.action === 'templates') {
      setupTemplateTabs_(SpreadsheetApp.getActiveSpreadsheet());
      var T = templates_();
      return { ok: true, names: Object.keys(T.byName), byList: T.byList, def: String(cfg['既定の雛形'] || '') };
    }
    // 一次確認（v1.13）：OFZA照合ツールが全件ナビで確かめる行を取り、結果を返す。全件ナビは読むだけ
    if (p.action === 'firstTodo' || p.action === 'firstResult') {
      var lockF = LockService.getScriptLock();
      if (!lockF.tryLock(20000)) return { ok: false, busy: true, error: 'いま統合ブックが動いています。少し待ってからもう一度' };
      try { return p.action === 'firstTodo' ? firstTodo_(p, cfg) : firstResult_(p, cfg); } finally { lockF.releaseLock(); }
    }
    if (p.action === 'navMeta') { var nm = navParts_(cfg); return { ok: true, parts: nm.parts, updated: nm.updated, navId: navId_(cfg) }; }
    if (p.action === 'navPart') return navPart_(p, cfg);
    if (p.action === 'navRows') return navRows_(p, cfg);
    if (p.action === 'navCols') return navCols_(cfg);
    if (p.action === 'cases') { var mtC = masterTable_(); return { ok: true, first: FIRST_ON, counts: firstCounts_(mtC), cases: caseRows_(mtC, cfg), months: firstMonths_(cfg) }; }
    if (p.action === 'setListPrefer') {
      var lock2 = LockService.getScriptLock();
      if (!lock2.tryLock(20000)) return { ok: false, error: 'いま統合ブックが動いています。少し待ってからもう一度' };
      try {
        var mtP = masterTable_(), ctxP = { cfg: readCfg_() };
        var resP = setListPrefer_(mtP, ctxP, p.list, p.prefer, p.apply === true);
        if (p.apply === true) { mtP.flush(); log_('設定', 'リスト「' + resP.list + '」の送る手段を「' + resP.prefer + '」に：まだ流していない ' + resP.notYet + '件・流し中を切り替え ' + resP.switched + '件'); }
        return resP;
      } finally { lock2.releaseLock(); }
    }
    if (p.action === 'setListTemplate') {
      var T2 = templates_();
      if (p.template && !T2.byName[p.template]) return { ok: false, error: '雛形「' + p.template + '」が「雛形」タブにありません' };
      var ln = setListTemplate_(p.list, p.template || '');
      log_('設定', 'リスト「' + ln + '」の雛形を「' + (p.template || '（なし）') + '」にしました（本文がまだの会社から使います）');
      return { ok: true, list: ln, template: p.template || '' };
    }
    if (p.action === 'addList') {
      var t2 = ensureListTab_(p.name);
      return { ok: true, list: t2.name };
    }
    if (p.action === 'addAnken') {
      var nm = String(p.name || '').trim();
      if (!nm) return { ok: false, error: '案件の名前が空です' };
      // 送り先のタブ：p.tab（既存のタブ名）か、p.newTab（新しく作るタブ名）。どちらもなければ設定タブの送り先
      var tabName = String(p.newTab || p.tab || '').trim();
      var made = [];
      if (p.newTab) made = ensureToolTabs_(Object.assign({}, cfg, { 'フォーム送信タブ': tabName, 'DM送信タブ': tabName, 'メール送信シート': tabName }));
      if (!readAnken_()[nm]) {
        var ak = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.anken);
        ak.appendRow([nm, String(p.order || 'フォーム,メール,DM'), '', tabName, tabName, tabName, '', '', '', '管理画面から追加']);
      }
      return { ok: true, anken: nm, tab: tabName, made: made };
    }
    // 送付ブックにあるタブの名前（新規案件で「既存のタブに足す」を選ぶとき）
    if (p.action === 'tabs') {
      var names = function (id) { try { return SpreadsheetApp.openById(bookId_(id)).getSheets().map(function (x) { return x.getName(); }); } catch (e) { return []; } };
      var f = names(cfg['フォーム送信ブックID']), m = names(cfg['メール送信ブックID']);
      return { ok: true, form: f, mail: m, both: f.filter(function (x) { return m.indexOf(x) >= 0; }) };
    }
    if (p.action === 'import') {
      var rows = Array.isArray(p.rows) ? p.rows : [];
      if (!rows.length) return { ok: false, error: '送る行がありません' };
      if (rows.length > 5000) return { ok: false, error: '1回に送れるのは 5000 行までです' };
      var heads = [];
      rows.forEach(function (o) { Object.keys(o || {}).forEach(function (k) { if (heads.indexOf(k) < 0) heads.push(k); }); });
      var map = mapImportHeader_(heads);
      if (map['会社名'] == null && map['HP'] == null) return { ok: false, error: '会社名・URL の項目がありません' };
      var today = fmtDate_(new Date());
      var lname = String(p.list || '').trim() || 'スクレイピング';
      var an = String(p.anken || '').trim();
      if (an && !readAnken_()[an]) return { ok: false, error: '案件「' + an + '」が案件タブにありません' };
      if (an && heads.indexOf('案件') < 0) { heads.push('案件'); rows.forEach(function (o) { o['案件'] = an; }); }
      var lt = appendToList_(lname, heads, rows);
      var before = lt.sheet.getLastRow();
      var text = importListTabs_({ cfg: cfg, t0: Date.now(), only: lt.name });
      var res = { added: 0, skipped: 0, text: text };
      var mm = String(text).match(/取込 (\d+)件(?:（重複・除外 (\d+)件）)?/);
      if (mm) { res.added = Number(mm[1]); res.skipped = Number(mm[2] || 0); }
      if (/案件「/.test(text) && !mm) return { ok: false, error: text };
      var mt2 = masterTable_();
      updateDash_(mt2, { cfg: cfg });
      log_('ツール連携', res.text);
      return { ok: true, added: res.added, skipped: res.skipped, list: lname, text: res.text };
    }
    return { ok: false, error: '知らない操作です：' + p.action };
  } catch (err) {
    log_('エラー', 'ツール連携：' + (err && err.stack || err));
    return { ok: false, error: String(err && err.message || err) };
  } finally { lock.releaseLock(); }
}
// 案件の送り先（管理ツールが、各ツールでどのタブ・シートを動かすか決めるのに使う）
function sheetsFor_(ctx, anken) {
  var names = !anken || anken === 'すべて' ? [''].concat(Object.keys(ankens_(ctx))) : [anken];
  var out = { form: [], dm: [], mail: [] };
  names.forEach(function (an) {
    var a = ankenOf_(ctx, an);
    if (a.formTab && out.form.indexOf(a.formTab) < 0) out.form.push(a.formTab);
    if (a.dmTab && out.dm.indexOf(a.dmTab) < 0) out.dm.push(a.dmTab);
    if (a.mailTab && out.mail.indexOf(a.mailTab) < 0) out.mail.push(a.mailTab);
  });
  return out;
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------------------------------------------------------------- ② OFZA */

function syncOfza_(mt, ctx) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var o = ss.getSheetByName(SH.ofza);
  if (!o) return 'OFZA確認タブがありません（初期設定を実行してください）';
  var last = o.getLastRow();
  var maxCol = colIndex_(OFZA.done);
  var vals = last >= OFZA.dataRow ? o.getRange(OFZA.dataRow, 1, last - OFZA.dataRow + 1, maxCol).getValues() : [];
  var byId = {};
  var c = function (L) { return colIndex_(L) - 1; };
  vals.forEach(function (v, i) { var id = String(v[c(OFZA.caseId)] || '').trim(); if (id) byId[id] = { row: OFZA.dataRow + i, i: i, v: v }; });
  // OFZA照合ツールは上の行から順に照合する。下の行に、この行を渡した後の結果があるのにこの行だけ結果がなければ、ツールが飛ばした（保留した）とみる（v1.10）
  var tms = function (x) { return x instanceof Date ? x.getTime() : (x ? new Date(x).getTime() || 0 : 0); };
  var sufMax = new Array(vals.length + 1); sufMax[vals.length] = 0;
  for (var q = vals.length - 1; q >= 0; q--) sufMax[q] = Math.max(sufMax[q + 1], String(vals[q][c(OFZA.bm)] || '').trim() ? tms(vals[q][c(OFZA.at)]) : 0);
  var skRaw = String(ctx.cfg['OFZAで飛ばされた行を要確認にするまでの分'] == null ? '' : ctx.cfg['OFZAで飛ばされた行を要確認にするまでの分']).trim();
  var skipMin = skRaw === '' ? 30 : num_(skRaw, 30); // 0 にすると要確認に回さない
  var got = 0, sent = 0;
  var newRows = [];
  mt.rows.forEach(function (r) {
    var id = r.get('管理ID');
    if (!id) return;
    var o2 = byId[id];
    if (!o2) {
      if (r.get('状況') === 'OFZA待ち') {
        var ex = existingHit_(r, ctx);
        if (ex === 'wait') return; // 既存ブックの索引を作っている途中：照合が済むまで OFZA に回さない
        var age = ex ? existAge_(ctx) : null;
        if (ex && age.kind === 'wait' && FIRST_ON) {
          // 1か月以内に既存の送付シートで送った会社：OFZA に回さず、1か月待ちで未対応に戻す（v1.13）
          r.set('状況', '未対応'); r.set('一次確認', '1か月待ち'); r.set('戻り日', fmtDate_(age.back));
          r.set('一次確認メモ', '既存の送付シートで ' + fmtDate_(age.date) + ' に送付：' + ex); r.set('最終更新', new Date());
          ctx.existHits = (ctx.existHits || 0) + 1;
          return;
        }
        if (ex && age.kind === 'old' && FIRST_ON) { r.set('理由・メモ', '既存の送付シートで ' + fmtDate_(age.date) + ' に送付済み（' + firstMonths_(ctx.cfg) + 'か月以上前）：' + ex); ex = ''; }
        if (ex) {
          r.set('状況', /要確認/.test(String(ctx.cfg['既存ブックに同じ会社があったら'] || '')) ? '要確認' : '除外');
          r.set('理由・メモ', '既存の送付シートに同じ会社：' + ex);
          r.set('最終更新', new Date());
          ctx.existHits = (ctx.existHits || 0) + 1;
          return;
        }
        var url = r.get('HP') || r.get('Instagram');
        newRows.push({ id: id, company: r.get('会社名'), url: url, phone: r.get('電話番号') });
        r.set('状況', 'OFZA待ち');
        r.set('最終更新', new Date());
        sent++;
      }
      return;
    }
    var bm = String(o2.v[c(OFZA.bm)] || '').trim();
    var af = String(o2.v[c(OFZA.af)] || '').trim();
    var at = o2.v[c(OFZA.at)];
    var done = o2.v[c(OFZA.done)] === true;
    if (!bm && r.get('状況') === 'OFZA待ち' && skipMin > 0) {
      var since = tms(r.get('最終更新'));
      if (since && Date.now() - since > skipMin * 60000 && sufMax[o2.i + 1] > since) {
        r.set('状況', '要確認');
        r.set('理由・メモ', 'OFZA照合ツールが、この会社を飛ばして下の行を照合しました（OFZA確認タブ ' + o2.row + '行目）。ツールの画面の「保留」に理由が出ています。確かめて OFZA確認タブの行を直すか、手動指定してください');
        r.set('最終更新', new Date());
        ctx.ofzaSkipped = (ctx.ofzaSkipped || 0) + 1;
        return;
      }
    }
    if (r.get('OFZA記載完了') !== done) r.set('OFZA記載完了', done);
    if (bm && bm !== r.get('OFZA確認')) { r.set('OFZA確認', bm); r.set('OFZA照合メモ', af.slice(0, 500)); r.set('OFZA確認日時', at instanceof Date ? at : (at ? new Date(at) : new Date())); got++; }
  });
  // 新しい行を OFZA確認 タブへ（会社名 H・URL I・電話 C・案件ID AK）
  if (newRows.length) {
    var start = Math.max(last + 1, OFZA.dataRow);
    var width = colIndex_(OFZA.caseId);
    var block = newRows.map(function (n) {
      var row = new Array(width).fill('');
      row[c(OFZA.company)] = n.company; row[c(OFZA.url)] = n.url; row[c(OFZA.phone)] = n.phone; row[c(OFZA.caseId)] = n.id;
      return row;
    });
    o.getRange(start, 1, block.length, width).setValues(block);
  }
  var parts = [];
  if (sent) parts.push('OFZA へ ' + sent + '件');
  if (ctx.existHits) parts.push('既存の送付シートと重複 ' + ctx.existHits + '件');
  if (got) parts.push('OFZA 結果 ' + got + '件');
  if (ctx.ofzaSkipped) parts.push('OFZA照合ツールが飛ばした ' + ctx.ofzaSkipped + '件を要確認に');
  return parts.join('・');
}

/* ---------------------------------------------------------------- 既存の送付ブックとの重複照合 */

// 既存ブックの全タブから、電話・HP・メール・Instagram のキーを集めた索引（統合ブックの「既存送付の索引」タブ）。1日1回作り直す。
// 時間が足りなければ、読み終えたタブを覚えて次の回に続ける（終わるまでは新しい行を OFZA に回さない）
function existingIds_(cfg) {
  return String(cfg['重複を照合する既存ブックID'] || '').split(/[,\s、]+/).map(bookId_).filter(function (x) { return x && x.length >= 20; });
}
function existingKeys_(o) { return rowKeys_(o); }
function refreshExistingIndex_(ctx) {
  var ids = existingIds_(ctx.cfg);
  var p = PropertiesService.getScriptProperties();
  var today = fmtDate_(new Date());
  var sig = today + '|v2|' + ids.join(',');   // v2：送信日時も索引に入れる（v1.13）
  var st = {};
  try { st = JSON.parse(p.getProperty('existIndex') || '{}'); } catch (e) { st = {}; }
  if (st.sig === sig && st.done) return '';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ix = ss.getSheetByName(SH.exist);
  if (!ix) { ix = ss.insertSheet(SH.exist); }
  if (st.sig !== sig) { ix.clear(); ix.getRange(1, 1, 1, 3).setValues([['キー', 'どこにあるか', '送信日時']]).setFontWeight('bold'); st = { sig: sig, read: [], done: false }; }
  var added = 0, errs = [];
  for (var b = 0; b < ids.length; b++) {
    var book;
    try { book = SpreadsheetApp.openById(ids[b]); } catch (e) { errs.push(ids[b] + '：' + e); continue; }
    var sheets = book.getSheets();
    for (var k = 0; k < sheets.length; k++) {
      var sh = sheets[k], name = sh.getName();
      var tag = ids[b] + '|' + name;
      if (st.read.indexOf(tag) >= 0 || /^統合ブック/.test(name)) continue;
      if (late_(ctx)) { p.setProperty('existIndex', JSON.stringify(st)); ctx.more = true; return '既存ブックを照合用に読み込み中（' + st.read.length + 'タブ済み）'; }
      st.read.push(tag);
      var lr = sh.getLastRow(), lc = Math.min(sh.getLastColumn(), 40);
      if (lr < 2 || lc < 1) continue;
      var top = sh.getRange(1, 1, Math.min(3, lr), lc).getDisplayValues();
      var hr = -1, map = null;
      for (var i = 0; i < top.length; i++) { var m0 = mapImportHeader_(top[i]); if (m0['会社名'] != null || m0['HP'] != null) { hr = i; map = m0; break; } }
      if (hr < 0) continue;
      var vals = sh.getRange(hr + 2, 1, lr - hr - 1, lc).getDisplayValues();
      var where = book.getName() + '／' + name;
      var dc = -1; top[hr].forEach(function (h, i) { if (dc < 0 && /送信日時|送付日時|送信日|送付日/.test(String(h))) dc = i; });
      var out = [];
      vals.forEach(function (v) {
        var o = {};
        ['会社名', 'HP', '電話番号', 'メールアドレス', 'Instagram'].forEach(function (f) { if (map[f] != null) o[f] = v[map[f]]; });
        var sd = dc >= 0 ? String(v[dc] || '').trim() : '';
        existingKeys_(o).forEach(function (key) { out.push([key, where, sd]); });
      });
      if (out.length) { ix.getRange(ix.getLastRow() + 1, 1, out.length, 3).setValues(out); added += out.length; }
    }
  }
  // 1冊でも開けなかったら索引は未完成のまま（新しく配る分は待つ。次の回に開けなかったブックだけ読み直す）（v1.9.1）
  st.done = errs.length === 0;
  p.setProperty('existIndex', JSON.stringify(st));
  if (errs.length) { log_('注意', '既存ブックを開けなかったので、重複の照合が終わるまで新しく配るのを待っています：' + errs.join(' ／ ')); return '既存ブックの索引が未完成（開けないブック ' + errs.length + '冊）'; }
  return '既存の送付ブックの索引を作りました（' + st.read.length + 'タブ）';
}
// マスターの行が既存ブックにあるか。あれば「どこ：キー」、索引が未完成なら 'wait'
function existingHit_(r, ctx) {
  if (!existingIds_(ctx.cfg).length) return '';
  if (!ctx.existIdx) {
    var st = {};
    try { st = JSON.parse(PropertiesService.getScriptProperties().getProperty('existIndex') || '{}'); } catch (e) { st = {}; }
    if (!st.done) return 'wait';
    var ix = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.exist);
    var idx = {};
    if (ix && ix.getLastRow() > 1) ix.getRange(2, 1, ix.getLastRow() - 1, Math.min(3, ix.getLastColumn())).getDisplayValues().forEach(function (v) {
      // 同じキーが何か所にもあれば、いちばん新しい送信日時を覚える（日時のない行は日時なし）
      var d = existDate_(v[2]), cur = idx[v[0]];
      if (!cur) idx[v[0]] = { where: v[1], date: d };
      else if (d && (!cur.date || d > cur.date)) idx[v[0]] = { where: v[1], date: d };
    });
    ctx.existIdx = idx;
  }
  var ks = existingKeys_(rowObj_(r));
  ctx.existLast = null;
  for (var i = 0; i < ks.length; i++) { var h = ctx.existIdx[ks[i]]; if (h) { ctx.existLast = { where: h.where, date: h.date, key: ks[i] }; return h.where + '（' + ks[i] + '）'; } }
  return '';
}
function existDate_(v) { var s = String(v || '').trim(); if (!s) return null; return latestDateIn_(s) || toDate_(s); }
// 既存の送付シートで送った日から、何か月たったか：'wait'（まだ）／'old'（過ぎた・送ってよい）／'nodate'（日時が読めない）
function existAge_(ctx) {
  var h = ctx.existLast; if (!h || !h.date) return { kind: 'nodate' };
  var back = monthsLater_(h.date, firstMonths_(ctx.cfg));
  return { kind: back.getTime() > Date.now() ? 'wait' : 'old', date: h.date, back: back, where: h.where };
}
// 一次確認で「対応できる」になった会社を、既存の送付シート（フォーム・一括送信）の送信日時とも突き合わせる（v1.13）
//   1か月以内に送っていれば「1か月待ち」（戻り日＝送信日＋1か月）／送信日時が読めなければ、設定どおり（初期値は対応できない）
function existingFirst_(mt, ctx) {
  if (!FIRST_ON || !existingIds_(ctx.cfg).length) return '';
  var wait = 0, nodate = 0, n = 0;
  for (var i = 0; i < mt.rows.length; i++) {
    var r = mt.rows[i];
    if (r.get('状況') !== '未対応' || r.get('一次確認') !== '対応できる' || /既存/.test(String(r.get('一次確認メモ') || '').slice(0, 20))) continue;
    if (late_(ctx)) { ctx.more = true; break; }
    var ex = existingHit_(r, ctx);
    if (ex === 'wait') return '';
    if (!ex) continue;
    var a = existAge_(ctx); n++;
    if (a.kind === 'wait') { r.set('一次確認', '1か月待ち'); r.set('戻り日', fmtDate_(a.back)); r.set('一次確認メモ', '既存の送付シートで ' + fmtDate_(a.date) + ' に送付：' + ex); wait++; }
    else if (a.kind === 'nodate') { r.set('一次確認', /要確認/.test(String(ctx.cfg['既存ブックに同じ会社があったら'] || '')) ? '判定不可' : '対応できない'); r.set('一次確認メモ', '既存の送付シートに同じ会社（送信日時が読めない）：' + ex); nodate++; }
    else r.set('一次確認メモ', String(r.get('一次確認メモ') || '') + '／既存の送付シートで ' + fmtDate_(a.date) + ' に送付済み（' + firstMonths_(ctx.cfg) + 'か月以上前なので送ってよい）');
    r.set('最終更新', new Date());
  }
  ctx.existFirst = { wait: wait, nodate: nodate };
  return n ? '既存の送付シートと照合 ' + n + '社（1か月待ち ' + wait + '・送信日時が読めない ' + nodate + '）' : '';
}

/* ---------------------------------------------------------------- ③ 振り分け */

function routeRows_(mt, ctx) {
  var n = 0, cnt = {};
  for (var i = 0; i < mt.rows.length; i++) {
    if (n >= num_(ctx.cfg['1回の処理件数'], 500) || late_(ctx)) { ctx.more = true; break; }
    var r = mt.rows[i];
    var st = r.get('状況');
    var manualNew = r.get('手動指定') && !r.get('送る手段') && /^(要確認|除外|対象外)/.test(st);
    if (!(st === 'OFZA待ち' || st === '要確認（文面）' || manualNew)) continue;
    if (!r.get('管理ID')) continue;
    // 営業お断りの文面・Instagram は、OFZA が OK になってから読む（無駄に読まない）
    if (r.get('OFZA確認') === 'ofza問題なし' && !r.get('手動指定')) prepareRow_(r, ctx);
    var d = decideRoute_(rowObj_(r), ctx.cfg, ankens_(ctx));
    if (d.recheck) {
      r.set('OFZA確認', ''); r.set('OFZA確認日時', ''); r.set('OFZA確認し直し', num_(r.get('OFZA確認し直し'), 0) + 1);
      r.set('_recheck', 2); r.set('理由・メモ', d.reason); r.set('最終更新', new Date());
      ctx.recheckRoute = (ctx.recheckRoute || 0) + 1;
      cnt['OFZA 確認し直し'] = (cnt['OFZA 確認し直し'] || 0) + 1;
      n++;
      continue;
    }
    if (d.state === st && d.reason === r.get('理由・メモ')) continue;
    if (d.state === st && d.state === 'OFZA待ち') continue;
    r.set('状況', d.state);
    r.set('理由・メモ', d.reason);
    if (d.channels.length) {
      r.set('送る手段', d.channels.join('→'));
      Object.keys(CH).forEach(function (k) { r.set(CH[k].cell, d.channels.indexOf(k) >= 0 ? '予定' : '—'); });
    }
    r.set('最終更新', new Date());
    cnt[d.state] = (cnt[d.state] || 0) + 1;
    n++;
  }
  if (ctx.recheckRoute) applyRecheck_(mt);
  var parts = Object.keys(cnt).filter(function (k) { return k !== 'OFZA待ち'; }).map(function (k) { return k + ' ' + cnt[k]; });
  return parts.length ? '振り分け：' + parts.join('・') : '';
}

// HP・問い合わせページを読んで、営業お断りの文面と Instagram を確かめる
function prepareRow_(r, ctx) {
  var needRefusal = r.get('営業お断り') === 'あり' && yes_(ctx.cfg['営業お断りの文面を確認する']);
  var needIg = !r.get('Instagram') && yes_(ctx.cfg['HPからInstagramを探す']) && r.get('HP') && !igHandle_(r.get('HP'));
  if (!needRefusal && !needIg) return;
  if (ctx.fetches >= FETCH_LIMIT) return;
  var pages = [];
  var hp = fetchText_(r.get('HP'), ctx);
  if (hp) pages.push(hp);
  var cu = r.get('問い合わせURL');
  if (needRefusal && cu && /^https?:/i.test(cu) && cu !== r.get('HP')) { var cp = fetchText_(cu, ctx); if (cp) pages.push(cp); }
  if (needIg) r.set('Instagram', hp ? (findInstagram_(hp) || 'なし') : 'なし');
  if (needRefusal) {
    if (!pages.length) { r.set('営業お断り', 'あり（文面を読めず）'); return; }
    var c = classifyRefusal_(pages.map(htmlText_).join('\n'));
    r.set('営業お断り', c.kind === 'phone' ? 'あり（電話のみ）' : c.kind === 'all' ? 'あり（メール等も）' : 'あり（文面見つからず）');
    if (c.sentence) r.set('理由・メモ', '営業お断りの文面：' + c.sentence.slice(0, 200));
  }
}

/**
 * 振り分けの決まり（純粋な関数。テストでそのまま使う）
 * row: マスターの1行（見出し → 値）、cfg: 設定
 * 返り値：{state, channels, reason}
 */
function decideRoute_(row, cfg, ankens) {
  var anken = String(row['案件'] || '').trim();
  var a = anken && ankens ? ankens[anken] : null;
  if (anken && ankens && !a) return { state: '要確認', channels: [], reason: '案件「' + anken + '」が案件タブにありません' };
  var order = String((a && a.order) || cfg['手段の順番'] || 'フォーム,メール,DM').split(/[,，、→\s]+/).filter(function (x) { return CH[x]; });
  var manual = String(row['手動指定'] || '').trim();
  if (manual === '除外') return { state: '除外', channels: [], reason: '手動で除外' };
  var ofza = String(row['OFZA確認'] || '').trim();
  if (!ofza) return { state: 'OFZA待ち', channels: [], reason: '' };
  if (OFZA_NG.indexOf(ofza) >= 0) return { state: '除外', channels: [], reason: 'OFZA：' + ofza };
  // 営業お断り（メール等も）は手動指定より優先する（v1.9.1）
  if (/メール等も/.test(String(row['営業お断り'] || ''))) return { state: '除外', channels: [], reason: '営業お断り（メール・フォームも）' + (manual ? '。手動指定より優先' : '') };
  // 手動指定は OFZA が OK か「判定不可NG」（人が確かめた）のときだけ効く。成約済みなどの NG は手動でも送らない
  if (manual) {
    var m = manual.split(/[,，、→\s]+/).filter(function (x) { return CH[x]; });
    m.sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); });
    if (m.length && (ofza === 'ofza問題なし' || ofza === '判定不可NG')) return { state: '送付中', channels: m, reason: '手動で指定' };
  }
  if (ofza === '判定不可NG' && !/要確認に残す/.test(String(cfg['OFZAで判定できないとき'] || ''))) {
    // 読み込みの失敗など一時的な理由のときだけ確認し直す。「送付の記録に日付がない」など OFZA の中身が理由のときは、すぐ確認し直しても同じなので確認し直さない（v1.10）
    var memo0 = String(row['OFZA照合メモ'] || '');
    var transient = /読み込めません|接続|タイムアウト|時間切れ|エラー|応答/.test(memo0.split('\n').slice(0, 2).join(' '));
    if (transient && !(num_(row['OFZA確認し直し'], 0) >= 1)) return { state: 'OFZA待ち', channels: [], recheck: true, reason: 'OFZA の読み込みに失敗したので、確認し直し中' };
    return { state: '除外', channels: [], reason: 'OFZA：判定不可（' + (transient ? '確認し直しても判定できず' : (memo0.match(/理由：([^\n]{0,60})/) || [, 'OFZA の記録から判断できない'])[1]) + '）' };
  }
  if (ofza !== 'ofza問題なし') return { state: '要確認', channels: [], reason: 'OFZA：' + ofza + '（' + String(row['OFZA照合メモ'] || '').slice(0, 80) + '）' };
  var refusal = String(row['営業お断り'] || '');
  if (/メール等も/.test(refusal)) return { state: '除外', channels: [], reason: '営業お断り（メール・フォームも）' };
  if (/文面を読めず|文面見つからず/.test(refusal)) {
    var why0 = '営業お断りの記載あり。' + (/読めず/.test(refusal) ? 'サイトを読めず' : 'お断りの文面が見つからず') + '、電話だけか確かめられない';
    var pol = String(cfg['お断りの文面が判断できないとき'] || '除外する');
    if (/要確認/.test(pol)) return { state: '要確認（文面）', channels: [], reason: why0 };
    if (!/電話のみ/.test(pol)) return { state: '除外', channels: [], reason: why0 + '（設定：除外する）' };
    refusal = 'あり（電話のみとみなす）';
  }
  if (refusal === 'あり' && yes_(cfg['営業お断りの文面を確認する'])) return { state: 'OFZA待ち', channels: [], reason: '営業お断りの文面を確認中' };
  var avail = availableChannels_(row);
  var ch = order.filter(function (k) { return avail[k]; });
  // リストで「連絡方法」を指定した会社は、その手段を先にする（使えないときは案件の順番どおり）（v1.10）
  var want = wantChannel_(row['希望の手段']);
  if (want && avail[want]) ch = [want].concat(ch.filter(function (k) { return k !== want; }));
  if (!ch.length) return { state: '対象外（送れる手段なし）', channels: [], reason: (a ? '案件「' + anken + '」の手段（' + order.join('・') + '）' : order.join('・')) + 'に使える連絡先が見つからない' };
  var why = ch.map(function (k) { return k + '（' + avail[k] + '）'; }).join('・');
  if (/電話のみ/.test(refusal)) why += '。営業お断りは電話のみ';
  return { state: '送付中', channels: ch, reason: why };
}

// 使える手段と、その根拠
var NO_FORM_TYPES = /メールのみ|LINE|予約|採用|相談窓口|取材|取得失敗|問い合わせページのみ/;
// リストに問い合わせフォームの URL が入っていれば、それを使う（フォーム送信ツールの L列「問い合わせ先指定URL」へ）。
// 種類の列が空でも使う。種類が「メールのみ」などフォームでないと分かっているとき・Instagram などの URL は使わない
function formUrl_(cu, ct) {
  cu = String(cu || '').trim(); ct = String(ct || '').trim();
  if (!/^https?:/i.test(cu) || igHandle_(cu)) return '';
  if (/(^|\.)(facebook\.com|x\.com|twitter\.com|tiktok\.com|line\.me|lin\.ee)$/i.test(domain_(cu))) return '';
  if (!ct) return cu;
  return /フォーム/.test(ct) && !NO_FORM_TYPES.test(ct.replace(/フォーム（[^）]*）/, '')) ? cu : '';
}
function availableChannels_(row) {
  var out = {};
  var hp = String(row['HP'] || '').trim(), cu = String(row['問い合わせURL'] || '').trim(), ct = String(row['問い合わせの種類'] || '').trim();
  var snsHp = !!igHandle_(hp) || /(^|\.)(facebook\.com|x\.com|twitter\.com|tiktok\.com|line\.me|lin\.ee)$/i.test(domain_(hp));
  if (formUrl_(cu, ct)) out['フォーム'] = ct ? 'フォーム確認済み' : 'フォームの URL あり';
  else if (/^https?:/i.test(hp) && !snsHp && !NO_FORM_TYPES.test(ct)) out['フォーム'] = ct ? 'HP から探す（' + ct + '）' : 'HP から探す';
  var mail = String(row['メールアドレス'] || '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) out['メール'] = mail;
  var ig = igHandle_(row['Instagram']);
  if (ig) out['DM'] = '@' + ig;
  return out;
}

/* ---------------------------------------------------------------- ④ 配布 */

function dispatchRows_(mt, ctx) {
  if (yes_(ctx.cfg['送付を止める（一括停止）'])) return '送付を止めています（設定）';
  var day = fmtDate_(new Date());
  var used = dailyUsed_(day);
  var caps = {};
  Object.keys(CH).forEach(function (k) { caps[k] = num_(ctx.cfg[CH[k].cap], 0); });
  var interval = num_(ctx.cfg['次の手段までの日数'], 0) * 86400000;
  var validMs = num_(ctx.cfg['OFZA確認の有効日数'], 3) * 86400000;
  var banPol = String(ctx.cfg['フォームで営業禁止が出たら'] || '除外する');
  var stopOnBan = !/次の手段/.test(banPol);
  var banExclude = /除外/.test(banPol);
  var plan = {}, planned = { 'フォーム': 0, 'メール': 0, 'DM': 0 };
  var n = 0, done = 0, rech = 0, stopped = 0;
  for (var i = 0; i < mt.rows.length; i++) {
    if (n >= num_(ctx.cfg['1回の処理件数'], 500) || late_(ctx)) { ctx.more = true; break; }
    var r = mt.rows[i];
    if (r.get('状況') !== '送付中') continue;
    var halt = haltReason_(rowObj_(r));
    if (halt === 'wait') continue;
    if (halt) {
      Object.keys(CH).forEach(function (k2) { if (r.get(CH[k2].cell) === '予定') r.set(CH[k2].cell, '中止'); });
      r.set('状況', /要確認/.test(halt) ? '要確認' : '除外');
      r.set('理由・メモ', halt);
      r.set('最終更新', new Date());
      stopped++;
      continue;
    }
    var a = ankenOf_(ctx, r.get('案件'));
    var onlyIfFailed = /送れなかった/.test(String(a.mode || ''));
    var next = nextStep_(rowObj_(r), { onlyIfFailed: onlyIfFailed, stopOnBan: stopOnBan, interval: interval, now: Date.now() });
    if (next.action === 'wait') continue;
    if (next.action === 'hold') {
      Object.keys(CH).forEach(function (k2) { if (r.get(CH[k2].cell) === '予定') r.set(CH[k2].cell, '中止'); });
      r.set('状況', '要確認'); r.set('理由・メモ', next.reason); r.set('最終更新', new Date());
      stopped++;
      continue;
    }
    if (next.action === 'finish' || next.action === 'stop') {
      next.cancel.forEach(function (k) { r.set(CH[k].cell, next.action === 'stop' ? '中止' : '不要（送付済み）'); });
      r.set('状況', next.action === 'stop' ? (banExclude ? '除外' : '要確認') : next.delivered === false ? '送付できず' : '完了');
      if (next.action === 'stop' && banExclude) r.set('理由・メモ', next.channelBan + 'で営業禁止の記載（設定：除外する。ほかの手段も送りません）');
      else if (next.reason) r.set('理由・メモ', next.reason);
      else if (next.delivered === false) r.set('理由・メモ', '使える手段をすべて試したが届かず（' + Object.keys(CH).filter(function (k) { return r.get(CH[k].cell) && r.get(CH[k].cell) !== '—'; }).map(function (k) { return k + '：' + r.get(CH[k].cell); }).join('・') + '）');
      r.set('最終更新', new Date());
      next.action === 'stop' ? stopped++ : done++;
      continue;
    }
    // next.action === 'send'
    var k = next.channel;
    var tool = toolForRow_(ctx, k, r);
    if (!tool) continue;
    if (used[k] + planned[k] >= caps[k]) continue;
    // OFZA の確認が古ければ、配る前に確認し直す（自分たちの送付記録による「送付1月以内NG」は除く）
    var at = r.get('OFZA確認日時');
    var atMs = at instanceof Date ? at.getTime() : (at ? new Date(at).getTime() : 0);
    if (validMs > 0 && (!atMs || Date.now() - atMs > validMs)) {
      r.set('OFZA確認', ''); r.set('OFZA確認日時', ''); r.set('_recheck', 1);
      r.set('理由・メモ', 'OFZA の確認から ' + num_(ctx.cfg['OFZA確認の有効日数'], 3) + '日を過ぎたので確認し直し中');
      rech++;
      continue;
    }
    var pk = k + '|' + tool.key;
    if (!plan[pk]) plan[pk] = { k: k, tool: tool, rows: [] };
    plan[pk].rows.push(r);
    planned[k]++;
    n++;
  }
  var sent = {};
  Object.keys(plan).forEach(function (pk) {
    var p = plan[pk], k = p.k;
    p.rows.forEach(function (r) { r._dispatch = k; });
    var ok = p.tool.append(p.rows);
    p.rows.slice(0, ok).forEach(function (r) { r.set(CH[k].cell, '配布済み'); r.set(CH[k].at, new Date()); r.set('送付タブ', p.tool.tab || ''); r.set('最終更新', new Date()); });
    mt.flush(); // 配った印はすぐ残す（この後で止まっても、同じ行を2回配らない）
    used[k] += ok;
    sent[k] = (sent[k] || 0) + ok;
  });
  var parts = Object.keys(sent).map(function (k) { return k + ' ' + sent[k] + '件'; });
  saveDailyUsed_(day, used);
  // 確認し直しの依頼を OFZA確認タブへ（次の回の syncOfza_ でも拾えるよう、この場で消す）
  if (rech) applyRecheck_(mt);
  var out = [];
  if (parts.length) out.push('配布：' + parts.join('・'));
  if (done) out.push('完了 ' + done + '件');
  if (stopped) out.push('止めた ' + stopped + '件');
  if (rech) out.push('OFZA 確認し直し ' + rech + '件');
  return out.join('・');
}

/**
 * 送付中の行を止めるか（純粋な関数）。'' ＝ 進めてよい、'wait' ＝ OFZA の確認し直し待ち、それ以外 ＝ 止める理由
 */
function haltReason_(row) {
  if (String(row['手動指定'] || '').trim() === '除外') return '手動で除外';
  var ofza = String(row['OFZA確認'] || '').trim();
  if (!ofza) return 'wait';
  if (ofza === 'ofza問題なし') return '';
  if (ofza === '判定不可NG' && String(row['手動指定'] || '').trim()) return '';
  // 自分たちが送った（OFZA に記録した）後の「送付1月以内NG」は、この仕組みの記録なので止めない
  var sentAlready = Object.keys(CH).some(function (k) { var v = String(row[CH[k].cell] || '').trim(); return RESULT_OK.indexOf(v) >= 0 || RESULT_NG.indexOf(v) >= 0 || v === 'エラー'; });
  if (ofza === '送付1月以内NG' && (sentAlready || row['OFZA記載完了'] === true)) return '';
  return 'OFZA 確認し直しで ' + ofza + (OFZA_NG.indexOf(ofza) >= 0 ? '' : '（要確認）');
}

/**
 * 次に何をするか（純粋な関数。テストでそのまま使う）
 * row の「送る手段」の順に、各手段の欄（予定／配布済み／ツールの結果）を見る
 */
function nextStep_(row, opt) {
  var chs = String(row['送る手段'] || '').split('→').filter(function (k) { return CH[k]; });
  var anyOk = false, lastAt = 0, remaining = [];
  for (var i = 0; i < chs.length; i++) {
    var k = chs[i];
    var v = String(row[CH[k].cell] || '').trim();
    if (v === STOP_WORD && opt.stopOnBan) {
      return { action: 'stop', channelBan: k, cancel: chs.slice(i + 1).filter(function (x) { return String(row[CH[x].cell] || '') === '予定'; }), reason: k + 'で営業禁止の記載が見つかりました。ほかの手段も送ってよいか確かめてください' };
    }
    if (v === '予定') {
      if (anyOk && opt.onlyIfFailed) { remaining = chs.slice(i).filter(function (x) { return String(row[CH[x].cell] || '') === '予定'; }); return { action: 'finish', cancel: remaining, reason: '' }; }
      if (lastAt && opt.interval && opt.now - lastAt < opt.interval) return { action: 'wait' };
      return { action: 'send', channel: k };
    }
    if (isPending_(v)) return { action: 'wait' }; // 配布済み・送信待ち・処理中・送信中
    if (RESULT_OK.indexOf(v) >= 0) anyOk = true;
    else if (RESULT_NG.indexOf(v) < 0 && v !== '—' && v !== '中止' && !/^不要/.test(v)) {
      // 重複・知らない結果：届いたかどうか分からないので、次の手段には回さずに止める
      return { action: 'hold', reason: k + 'の結果が「' + v + '」' + (RESULT_HOLD.indexOf(v) >= 0 ? '（同じ会社へすでに送っている可能性）' : '（知らない結果）') + 'なので、ほかの手段には回していません。確かめてください' };
    }
    var at = row[CH[k].at];
    var ms = at instanceof Date ? at.getTime() : (at ? new Date(at).getTime() : 0);
    if (ms) lastAt = Math.max(lastAt, ms);
  }
  return { action: 'finish', cancel: [], reason: '', delivered: anyOk };
}

/* ---------------------------------------------------------------- ⑤ 結果の回収 */

function collectResults_(mt, ctx) {
  var byId = {};
  mt.rows.forEach(function (r) { if (r.get('管理ID')) byId[r.get('管理ID')] = r; });
  var n = 0, seen = {};
  // 案件なし（設定タブの送り先）と、案件タブのすべての送り先から回収する
  [''].concat(Object.keys(ankens_(ctx))).forEach(function (an) {
    Object.keys(CH).forEach(function (k) {
      var t = toolFor_(ctx, k, an);
      if (!t || seen[t.key]) return;
      seen[t.key] = 1;
      n += t.collect(byId, ctx);
    });
  });
  usedTabs_(mt).forEach(function (tab) {
    Object.keys(CH).forEach(function (k) {
      var t = toolFor_(ctx, k, '', tab);
      if (!t || seen[t.key]) return;
      seen[t.key] = 1;
      n += t.collect(byId, ctx);
    });
  });
  return n ? '結果 ' + n + '件' : '';
}

// 送付シートの OFZA状況 列を、マスターに合わせて書き直す
function labelTools_(mt, ctx) {
  var byId = {};
  mt.rows.forEach(function (r) { if (r.get('管理ID')) byId[r.get('管理ID')] = r; });
  var seen = {}, n = 0;
  ASSIGN_STATS = { open: 0, overdue: 0 }; ANKEN_CACHE = null; TPL_CACHE = null;
  [''].concat(Object.keys(ankens_(ctx))).forEach(function (an) {
    Object.keys(CH).forEach(function (k) {
      var t = toolFor_(ctx, k, an);
      if (!t || seen[t.key] || !t.label) return;
      seen[t.key] = 1;
      try { n += t.label(byId, ctx.cfg); } catch (e) { log_('エラー', 'OFZA状況の列を書けませんでした：' + e); }
    });
  });
  usedTabs_(mt).forEach(function (tab) {
    Object.keys(CH).forEach(function (k) {
      var t = toolFor_(ctx, k, '', tab);
      if (!t || seen[t.key] || !t.label) return;
      seen[t.key] = 1;
      try { n += t.label(byId, ctx.cfg); } catch (e) { log_('エラー', 'OFZA状況の列を書けませんでした：' + e); }
    });
  });
  try { PropertiesService.getScriptProperties().setProperty('assignStats', JSON.stringify({ open: ASSIGN_STATS.open, overdue: ASSIGN_STATS.overdue, at: new Date().getTime() })); } catch (e) {}
  if (ASSIGN_STATS.overdue > 0) log_('注意', '本文の期限を過ぎた行が ' + ASSIGN_STATS.overdue + ' 件あります（送付シートの「本文の担当」「本文の期限」）');
  return n;
}

/* ================================================================ 各ツールのブック */

// 案件タブを読む（案件名 → 設定）
function readAnken_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.anken);
  var out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  var v = sh.getRange(1, 1, sh.getLastRow(), Math.max(sh.getLastColumn(), ANKEN_HEADERS.length)).getDisplayValues();
  var h = v[0].map(function (x) { return String(x).trim(); });
  // 新しい版で増えた列の見出しを足す（中身は空＝設定タブの値）
  ANKEN_HEADERS.forEach(function (name) {
    if (h.indexOf(name) >= 0) return;
    var c = h.length + 1; while (c > 1 && !h[c - 2]) c--;
    try { if (sh.getMaxColumns() < c) sh.insertColumnsAfter(sh.getMaxColumns(), c - sh.getMaxColumns()); sh.getRange(1, c).setValue(name).setFontWeight('bold').setBackground('#e8eaed'); h[c - 1] = name; } catch (e) {}
  });
  var g = function (row, name) { var i = h.indexOf(name); return i < 0 ? '' : String(row[i] || '').trim(); };
  for (var i = 1; i < v.length; i++) {
    var name = g(v[i], '案件名');
    if (!name) continue;
    out[name] = { order: g(v[i], '手段の順番'), mode: g(v[i], '送り方'), formTab: g(v[i], 'フォーム送信タブ'), dmTab: g(v[i], 'DM送信タブ'), mailTab: g(v[i], 'メール送信シート'), target: g(v[i], 'ストック目標'), followup: g(v[i], 'メールの追撃'), followupDays: g(v[i], '追撃までの営業日'), compose: g(v[i], '本文の作り方'), composer: g(v[i], '本文の担当'), tpl: g(v[i], '雛形') };
  }
  return out;
}
function ankens_(ctx) { if (!ctx.ankens) ctx.ankens = readAnken_(); return ctx.ankens; }
// 案件の設定（空欄は設定タブの値）
function ankenOf_(ctx, name) {
  var a = (name && ankens_(ctx)[name]) || {};
  var c = ctx.cfg;
  var formTab = a.formTab || String(c['フォーム送信タブ'] || '').trim();
  return {
    order: a.order || String(c['手段の順番'] || ''),
    mode: a.mode || String(c['送り方'] || ''),
    formTab: formTab,
    dmTab: a.dmTab || (a.formTab ? a.formTab : String(c['DM送信タブ'] || formTab).trim()),
    mailTab: a.mailTab || String(c['メール送信シート'] || '').trim(),
    followup: yes_(a.followup || c['メールの追撃']),
    followupDays: num_(a.followupDays !== '' && a.followupDays != null ? a.followupDays : c['追撃までの営業日'], 4)
  };
}
// 手段と案件から、送り先のツールのタブを開く（同じタブは1回だけ開く）
// その会社を配る（配った）タブ：配ったタブが残っていればそれ。まだ配っていなければ、リストのタブ（設定が「はい」のとき）→ 案件の送り先
function tabFor_(ctx, r, k) {
  var rec = String(r.get('送付タブ') || '').trim();
  var cell = String(r.get(CH[k].cell) || '').trim();
  if (rec && cell !== '予定') return rec;
  if (cell && cell !== '予定' && cell !== '—') return ''; // 前の版で配った会社：案件の送り先のまま
  var list = String(r.get('リスト') || '').trim();
  if (list === SH.imp) list = ''; // 「取込」タブに貼った会社は、リストではないので案件の送り先へ
  if (list && yes_(ctx.cfg['送付タブをリストごとに分ける'] == null ? 'はい' : ctx.cfg['送付タブをリストごとに分ける'])) return safeTab_(list);
  return '';
}
function safeTab_(name) { return String(name).replace(/[\[\]\*\?\/\\:]/g, '_').slice(0, 90); }
function toolForRow_(ctx, k, r) { return toolFor_(ctx, k, r.get('案件'), tabFor_(ctx, r, k)); }
// 回収・ラベル書きで見るタブ：案件の送り先＋マスターに残った「送付タブ」
// タブごとの仕事の数（管理ツールが、仕事のあるタブにだけ本文作成・送信を指示する）
function tabWork_(mt, ctx) {
  var out = { form: {}, dm: {}, mail: {} }, key = { 'フォーム': 'form', 'DM': 'dm', 'メール': 'mail' };
  mt.rows.forEach(function (r) {
    if (r.get('状況') !== '送付中') return;
    Object.keys(CH).forEach(function (k) {
      var v = String(r.get(CH[k].cell) || '');
      var kind = v === HOLD ? 'compose' : (v === '送付待ち' || v === '配布済み') ? 'send' : '';
      if (!kind) return;
      var rec = String(r.get('送付タブ') || '').trim();
      var a = ankenOf_(ctx, r.get('案件'));
      var tab = rec || (k === 'フォーム' ? a.formTab : k === 'DM' ? a.dmTab : a.mailTab) || '統合ブック';
      var o = out[key[k]][tab] = out[key[k]][tab] || { compose: 0, send: 0 };
      o[kind]++;
    });
  });
  return out;
}
function usedTabs_(mt) {
  var seen = {}, out = [];
  mt.rows.forEach(function (r) { var t = String(r.get('送付タブ') || '').trim(); if (t && !seen[t]) { seen[t] = 1; out.push(t); } });
  return out;
}
function toolFor_(ctx, k, anken, tabOverride) {
  var a = ankenOf_(ctx, anken);
  var isMail = k === 'メール';
  var id = bookId_(ctx.cfg[isMail ? 'メール送信ブックID' : 'フォーム送信ブックID']);
  var tab = tabOverride || (k === 'フォーム' ? a.formTab : k === 'DM' ? a.dmTab : a.mailTab);
  if (!id || !tab) return null;
  var key = (isMail ? 'メール|' : 'フォーム|') + id + '|' + tab;
  ctx.toolCache = ctx.toolCache || {};
  if (!(key in ctx.toolCache)) {
    var t = isMail ? mailTool_(id, tab) : formTool_(id, tab);
    // 案件タブに新しいタブ名を書いたときは、送付ブックにそのタブを作る（見出しは雛形から）
    if (t.error && /がありません/.test(t.error) && (tabOverride || yes_(ctx.cfg['送付タブがなければ作る']))) {
      try {
        var o2 = {}; o2[isMail ? 'メール送信シート' : (k === 'DM' ? 'DM送信タブ' : 'フォーム送信タブ')] = tab;
        if (!isMail) { o2['フォーム送信タブ'] = tab; o2['DM送信タブ'] = tab; o2['メール送信シート'] = ''; } else { o2['フォーム送信タブ'] = ''; o2['DM送信タブ'] = ''; }
        ensureToolTabs_(Object.assign({}, ctx.cfg, o2));
        t = isMail ? mailTool_(id, tab) : formTool_(id, tab);
      } catch (e) { t = { error: 'タブ「' + tab + '」を作れませんでした：' + e }; }
    }
    if (t.error) { log_('エラー', t.error); t = null; } else { t.key = key; t.tab = tab; }
    ctx.toolCache[key] = t;
  }
  return ctx.toolCache[key];
}

// フォーム送信ツールのタブ（1行目見出し、A会社名 B HP C電話 … G状態 H日時 I理由 L送り先指定 M管理ID）
function formTool_(bookId, tab) {
  var sh;
  try { sh = SpreadsheetApp.openById(bookId).getSheetByName(tab); } catch (e) { return { error: 'フォーム送信のブックを開けません（このスクリプトの持ち主に編集の権限があるか確かめてください）：' + e }; }
  if (!sh) return { error: 'フォーム送信のブックにタブ「' + tab + '」がありません' };
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), FORM.hubId)).getDisplayValues()[0];
  var bad = [];
  if (nz_(head[FORM.company - 1]).indexOf('会社名') < 0) bad.push('A列「会社名」');
  if (nz_(head[FORM.url - 1]).indexOf('hp') < 0) bad.push('B列「HP」');
  if (nz_(head[FORM.status - 1]).indexOf('ステータス') < 0) bad.push('G列「ステータス」');
  if (nz_(head[FORM.target - 1]).indexOf('問い合わせ先') < 0) bad.push('L列「問い合わせ先指定URL」（フォーム送信ツールの Apps Script を 1.8.0 以降にしてください）');
  var hubHead = String(head[FORM.hubId - 1] || '').trim();
  if (hubHead && hubHead !== HUB_ID_HEADER) bad.push('M列に別の見出し「' + hubHead + '」があります');
  if (bad.length) return { error: 'フォーム送信のタブ「' + tab + '」の見出しが想定と違うので、何も書きません：' + bad.join('、') };
  if (!hubHead) sh.getRange(1, FORM.hubId).setValue(HUB_ID_HEADER).setFontWeight('bold');
  return {
    append: function (rows) {
      var start = lastDataRow_(sh, [FORM.company, FORM.url], 2) + 1;
      var need = start + rows.length - 1;
      if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
      // A〜C と L・M だけを書く（F のチェック、G〜I の状態、J の数式には触らない）
      var ac = rows.map(function (r) {
        var dm = r._dispatch === 'DM';
        var ig = r.get('Instagram');
        return [r.get('会社名'), dm ? ig : (r.get('HP') || r.get('問い合わせURL')), r.get('電話番号')];
      });
      var lm = rows.map(function (r) {
        var dm = r._dispatch === 'DM';
        var cu = r.get('問い合わせURL');
        var target = dm ? r.get('Instagram') : formUrl_(cu, r.get('問い合わせの種類'));
        return [target, r.get('管理ID') + (dm ? '#DM' : '')];
      });
      sh.getRange(start, 1, rows.length, 3).setNumberFormat('@').setValues(ac);
      sh.getRange(start, FORM.target, rows.length, 2).setValues(lm);
      // 「本文作成まで」の行は G を「送信待ち」にする（本文は作られるが、送信の対象にならない）
      // OFZA にまだ記載していない行も同じく待たせる（記載できたら releaseRecorded_ が G を空にして送信に回す）
      rows.forEach(function (r, i) { if (mustHold_(r)) sh.getRange(start + i, FORM.status).setValue(HOLD); });
      return rows.length;
    },
    collect: function (byId) {
      var last = lastDataRow_(sh, [FORM.company, FORM.url, FORM.hubId], 2);
      if (last < 2) return 0;
      var v = sh.getRange(2, 1, last - 1, FORM.hubId).getValues();
      var n = 0;
      v.forEach(function (x) {
        var key = String(x[FORM.hubId - 1] || '').trim();
        if (!key) return;
        var dm = /#DM$/.test(key);
        var r = byId[key.replace(/#DM$/, '')];
        if (!r) return;
        var k = dm ? 'DM' : 'フォーム';
        var st = String(x[FORM.status - 1] || '').trim();
        if (!st || st.indexOf(CANCEL_WORD) === 0) return; // 統合ブックが止めた行（手段の切り替えなど）は読まない
        if (st === HOLD && x[FORM.ready - 1] === true) {
          var bp = dm ? (String(x[FORM.body - 1] || '').trim() ? '' : '本文が空') : bodyProblem_(x[FORM.subject - 1], x[FORM.body - 1], false);
          if (bp) { if (r.get('理由・メモ') !== k + '：本文を確かめてください（' + bp + '）') { r.set('理由・メモ', k + '：本文を確かめてください（' + bp + '）'); r.set('最終更新', new Date()); n++; } }
          else st = HOLD + '（本文あり）';
        }
        var cur = r.get(CH[k].cell);
        if (cur === st || cur === '中止' || /^不要/.test(cur)) return;
        r.set(CH[k].cell, st);
        var at = x[FORM.sentAt - 1];
        if (at) r.set(CH[k].at, at instanceof Date ? at : new Date(at));
        var why = String(x[FORM.reason - 1] || '').trim();
        if (why && RESULT_OK.indexOf(st) < 0) r.set('理由・メモ', k + '：' + why.slice(0, 200));
        r.set('最終更新', new Date());
        n++;
      });
      return n;
    },
    label: function (byId, cfg) { var n = writeOfzaStates_(sh, 2, FORM.hubId, FORM.ofza, byId, OFZA_STATE_HEADER, 1); writeAssignees_(sh, 2, FORM.hubId, byId, 1, cfg || {}); writeTemplateNames_(sh, 2, FORM.hubId, byId, 1, cfg || {}); return n; },
    // 送信待ちで本文ができている行の G を空にして、送信の対象に戻す（古い順に最大 limit 件）
    release: function (keys, limit) {
      var want = {}; keys.forEach(function (k, i) { want[k] = i; });
      var last = lastDataRow_(sh, [FORM.company, FORM.url, FORM.hubId], 2);
      var ok = {};
      if (last < 2) return ok;
      var v = sh.getRange(2, 1, last - 1, FORM.hubId).getValues();
      var cand = [];
      v.forEach(function (x, i) {
        var key = String(x[FORM.hubId - 1] || '').trim();
        if (want[key] == null) return;
        if (String(x[FORM.status - 1]).trim() === HOLD && x[FORM.ready - 1] === true) cand.push({ key: key, row: i + 2, ord: want[key] });
      });
      var pickF = cand.sort(function (a, b) { return a.ord - b.ord; }).slice(0, limit);
      pickF.forEach(function (c) { ok[c.key] = true; });
      setCells_(sh, pickF.map(function (c) { return 'G' + c.row; }), ''); // まとめて1回で書く
      // フォーム送信ツールは OFZA状況が「記載済み（送付許可）」の行だけ送るので、送りに回した行はここで書いておく
      var lc = sh.getLastColumn(), oc = lc ? sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (x) { return String(x).trim(); }).indexOf(OFZA_STATE_HEADER) : -1;
      if (oc >= 0 && pickF.length) setCells_(sh, pickF.map(function (c) { return colLetter_(oc + 1) + c.row; }), OFZA_STATE.ok);
      return ok;
    },
    // まだ送っていない行（G が「送信待ち」）を止める。止めた行の管理IDを返す（送った・送信中の行は触らない）
    cancel: function (keys, why) {
      var want = {}; keys.forEach(function (k) { want[k] = 1; });
      var last = lastDataRow_(sh, [FORM.company, FORM.url, FORM.hubId], 2);
      var ok = {};
      if (last < 2) return ok;
      var v = sh.getRange(2, 1, last - 1, FORM.hubId).getValues();
      var cells = [];
      v.forEach(function (x, i) {
        var key = String(x[FORM.hubId - 1] || '').trim();
        if (!want[key]) return;
        if (String(x[FORM.status - 1]).trim() !== HOLD) return;
        cells.push('G' + (i + 2)); ok[key] = true;
      });
      if (cells.length) setCells_(sh, cells, CANCEL_WORD + '（' + (why || '切り替え') + '）');
      return ok;
    }
  };
}

// 一括送信ツールの案件シート（2行目見出し、A店舗名 B電話 C HP D メール E フォーム … J済み K日時 L エラー、S管理ID）
function mailTool_(bookId, tab) {
  var sh;
  try { sh = SpreadsheetApp.openById(bookId).getSheetByName(tab); } catch (e) { return { error: 'メール送信のブックを開けません（このスクリプトの持ち主に編集の権限があるか確かめてください）：' + e }; }
  if (!sh) return { error: 'メール送信のブックにシート「' + tab + '」がありません' };
  if (sh.getMaxColumns() < MAIL.hubId) sh.insertColumnsAfter(sh.getMaxColumns(), MAIL.hubId - sh.getMaxColumns());
  var head = sh.getRange(MAIL.headerRow, 1, 1, MAIL.hubId).getDisplayValues()[0];
  var bad = [];
  if (nz_(head[MAIL.name - 1]) !== nz_('店舗名')) bad.push('A2「店舗名」');
  if (nz_(head[MAIL.email - 1]).indexOf('メール') < 0) bad.push('D2「メールアドレス」');
  if (nz_(head[MAIL.done - 1]).indexOf('下書き') < 0 && nz_(head[MAIL.done - 1]).indexOf('済') < 0) bad.push('J2「下書き（済み）」');
  if (nz_(head[MAIL.sentAt - 1]).indexOf('送信日時') < 0) bad.push('K2「送信日時」');
  var hubHead = String(head[MAIL.hubId - 1] || '').trim();
  if (hubHead && hubHead !== HUB_ID_HEADER) bad.push('S列に別の見出し「' + hubHead + '」があります');
  if (bad.length) return { error: 'メール送信のシート「' + tab + '」の見出しが想定と違うので、何も書きません：' + bad.join('、') };
  if (!hubHead) sh.getRange(MAIL.headerRow, MAIL.hubId).setValue(HUB_ID_HEADER).setFontWeight('bold');
  sh.__mail = true;
  return {
    label: function (byId, cfg) { var n = writeOfzaStates_(sh, MAIL.dataRow, MAIL.hubId, MAIL.ofza, byId, OFZA_STATE_HEADER, MAIL.headerRow); writeAssignees_(sh, MAIL.dataRow, MAIL.hubId, byId, MAIL.headerRow, cfg || {}); writeTemplateNames_(sh, MAIL.dataRow, MAIL.hubId, byId, MAIL.headerRow, cfg || {}); return n; },
    append: function (rows) {
      var start = Math.max(lastDataRow_(sh, [MAIL.name, MAIL.email], MAIL.dataRow) + 1, MAIL.dataRow);
      var need = start + rows.length - 1;
      if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
      var ae = rows.map(function (r) {
        var cu = r.get('問い合わせURL');
        return [r.get('会社名'), r.get('電話番号'), r.get('HP'), r.get('メールアドレス'), /^https?:/i.test(cu) ? cu : ''];
      });
      sh.getRange(start, 1, rows.length, 5).setValues(ae);
      sh.getRange(start, 2, rows.length, 1).setNumberFormat('@');
      sh.getRange(start, MAIL.hubId, rows.length, 1).setValues(rows.map(function (r) { return [r.get('管理ID')]; }));
      // 送付まで流す行は I「承認」を入れる。本文作成まで（送付は待つ）の行は空のまま
      // （一括送信ツールで「I列が承認の行だけ送る」をオンにしておくこと）
      sh.getRange(start, MAIL.approve, rows.length, 1).setValues(rows.map(function (r) { return [mustHold_(r) ? '' : '承認']; }));
      // N列「状況」の「送信の2日後に未返信」の式は消す（追撃の日は統合ブックが営業日で決める）
      sh.getRange(start, MAIL.state, rows.length, 1).clearContent();
      return rows.length;
    },
    collect: function (byId, ctx) {
      var last = lastDataRow_(sh, [MAIL.name, MAIL.email, MAIL.hubId], MAIL.dataRow);
      if (last < MAIL.dataRow) return 0;
      var v = sh.getRange(MAIL.dataRow, 1, last - MAIL.dataRow + 1, MAIL.hubId).getValues();
      var n = 0;
      v.forEach(function (x, i) {
        var r = byId[String(x[MAIL.hubId - 1] || '').trim()];
        if (!r) return;
        // 追撃の書き込みは1回に300行まで（残りは次の回。6分の上限の対策）
        if (ctx && (ctx.fuWrites || 0) < 300 && !late_(ctx)) { if (followup_(sh, bookId, MAIL.dataRow + i, x, r, ctx)) { n++; ctx.fuWrites = (ctx.fuWrites || 0) + 1; } }
        else if (ctx && !r.get('追撃') && String(x[MAIL.done - 1] || '').trim() === '済み') ctx.more = true;
        var done = String(x[MAIL.done - 1] || '').trim() === '済み';
        var err = String(x[MAIL.error - 1] || '').trim();
        var held = !done && !err && String(x[MAIL.approve - 1] || '').trim() !== '承認';
        var bpm = held && String(x[MAIL.body - 1] || '').trim() ? bodyProblem_(x[MAIL.subject - 1], x[MAIL.body - 1], true) : '';
        if (bpm && r.get('理由・メモ') !== 'メール：本文を確かめてください（' + bpm + '）') { r.set('理由・メモ', 'メール：本文を確かめてください（' + bpm + '）'); r.set('最終更新', new Date()); n++; }
        var st = done ? '送信済み' : err ? 'エラー' : held && String(x[MAIL.body - 1] || '').trim() && !bpm ? HOLD + '（本文あり）' : '';
        if (!st) return;
        var cur = r.get('メール');
        if (cur === st || cur === '中止' || /^不要/.test(cur)) return;
        r.set('メール', st);
        var at = x[MAIL.sentAt - 1];
        if (at) r.set('メール日時', at instanceof Date ? at : new Date(at));
        if (err && !done) r.set('理由・メモ', 'メール：' + err.slice(0, 200));
        r.set('最終更新', new Date());
        n++;
      });
      return n;
    },
    // 本文ができていて未送付の行に I「承認」を入れて、送れる状態にする（古い順に最大 limit 件）
    release: function (keys, limit) {
      var want = {}; keys.forEach(function (k, i) { want[k] = i; });
      var last = lastDataRow_(sh, [MAIL.name, MAIL.email, MAIL.hubId], MAIL.dataRow);
      var ok = {};
      if (last < MAIL.dataRow) return ok;
      var v = sh.getRange(MAIL.dataRow, 1, last - MAIL.dataRow + 1, MAIL.hubId).getValues();
      var cand = [];
      v.forEach(function (x, i) {
        var key = String(x[MAIL.hubId - 1] || '').trim();
        if (want[key] == null) return;
        if (String(x[MAIL.body - 1] || '').trim() && String(x[MAIL.done - 1] || '').trim() !== '済み' && String(x[MAIL.approve - 1] || '').trim() !== '承認') cand.push({ key: key, row: MAIL.dataRow + i, ord: want[key] });
      });
      var pickM = cand.sort(function (a, b) { return a.ord - b.ord; }).slice(0, limit);
      pickM.forEach(function (c) { ok[c.key] = true; });
      setCells_(sh, pickM.map(function (c) { return 'I' + c.row; }), '承認');
      return ok;
    }
  };
}

/* ================================================================ 各ツールのブックに統合ブック用のタブを作る */

// フォーム送信ブック：「送信リスト 雛形」の見出しで新しいタブを作る（1行目見出し・F列チェックボックス）
// 一括送信ブック：「全ジャンル」の1・2行目（説明と見出し）で新しいシートを作る（行のデータは写さない）
function ensureToolTabs_(cfg) {
  var out = [];
  var fid = bookId_(cfg['フォーム送信ブックID']);
  [String(cfg['フォーム送信タブ'] || '').trim(), String(cfg['DM送信タブ'] || '').trim()].filter(function (t, i, a) { return t && a.indexOf(t) === i; }).forEach(function (tab) {
    if (!fid) return;
    var book = SpreadsheetApp.openById(fid);
    if (book.getSheetByName(tab)) return;
    var tpl = book.getSheetByName('送信リスト 雛形');
    var head = tpl ? tpl.getRange(1, 1, 1, 12).getDisplayValues()[0] : FORM_HEADERS;
    if (String(head[0] || '').trim() === '') head[0] = '会社名';
    var sh = book.insertSheet(tab);
    sh.getRange(1, 1, 1, 12).setValues([head.slice(0, 12)]).setFontWeight('bold');
    sh.getRange(1, FORM.hubId).setValue(HUB_ID_HEADER).setFontWeight('bold');
    sh.getRange(2, FORM.ready, 999, 1).insertCheckboxes();
    sh.setFrozenRows(1);
    out.push('フォーム送信ブックにタブ「' + tab + '」を作りました');
  });
  var mid = bookId_(cfg['メール送信ブックID']);
  var mtab = String(cfg['メール送信シート'] || '').trim();
  if (mid && mtab) {
    var mb = SpreadsheetApp.openById(mid);
    if (!mb.getSheetByName(mtab)) {
      var src = mb.getSheetByName('全ジャンル');
      var top = src ? src.getRange(1, 1, 2, 18).getDisplayValues() : [[''].concat(new Array(17).fill('')), MAIL_HEADERS];
      var ms = mb.insertSheet(mtab);
      ms.getRange(1, 1, 2, 18).setValues(top);
      ms.getRange(MAIL.headerRow, 1, 1, 18).setFontWeight('bold');
      ms.getRange(MAIL.headerRow, MAIL.hubId).setValue(HUB_ID_HEADER).setFontWeight('bold');
      ms.getRange(MAIL.dataRow, 18, 998, 1).insertCheckboxes();
      ms.setFrozenRows(2);
      out.push('一括送信ブックにシート「' + mtab + '」を作りました');
    }
  }
  out.forEach(function (t) { log_('初期設定', t); });
  return out;
}
var FORM_HEADERS = ['会社名', 'HP（トップURL）', '電話番号（管理用）', '件名', '本文', '本文作成済み', 'ステータス', '送信日時', '理由（要手動など）', '本文文字数', '③ジャンル指定（任意）', '問い合わせ先指定URL（任意・Instagram可）'];
var MAIL_HEADERS = ['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）', '急ぎ'];

/* ================================================================ メールの追撃 */

// メールを送った行に、追撃の日（土日祝を除いて◯営業日後）を決めて、一括送信ツールのシートに残す。
// 一括送信ツールの「追撃」モードは N列「未返信」・O/P列（追撃の件名・本文）がある・Q列が空の行を送る。
// N列には「追撃の日になったら未返信」になる式を入れる（返信が来た行は N列を手で「返信あり」などに書き換えれば送りません）
function followup_(sh, bookId, row, x, r, ctx) {
  var cur = String(r.get('追撃') || '');
  if (String(x[MAIL.fuDone - 1] || '').trim() === '済み') {
    if (cur === '済み') return false;
    r.set('追撃', '済み'); r.set('最終更新', new Date());
    return true;
  }
  // 返信が来て N列が「返信あり」などに書き換えられたら、追撃はしない
  var nv = String(x[MAIL.state - 1] == null ? '' : x[MAIL.state - 1]).trim();
  if (cur === '予定' && nv && nv !== '未返信' && nv.charAt(0) !== '=') {
    r.set('追撃', 'しない（' + nv.slice(0, 20) + '）'); r.set('最終更新', new Date());
    return true;
  }
  var at = toDate_(x[MAIL.sentAt - 1]);
  if (cur || String(x[MAIL.done - 1] || '').trim() !== '済み' || !at) return false;
  // 追撃を決める前に、N列にすでに返信などが書かれていたら上書きしない（v1.9.1）
  if (nv && nv !== '未返信' && nv.charAt(0) !== '=') {
    r.set('追撃', 'しない（' + nv.slice(0, 20) + '）'); r.set('最終更新', new Date());
    return true;
  }
  var a = ankenOf_(ctx, r.get('案件'));
  if (!a.followup) {
    if (!nv || nv.charAt(0) === '=') sh.getRange(row, MAIL.state).clearContent();
    r.set('追撃', 'しない'); r.set('最終更新', new Date());
    return true;
  }
  var due = addBusinessDays_(at, a.followupDays, extraHolidays_(ctx));
  var ymd = ymdTokyo_(due);
  sh.getRange(row, MAIL.state).setFormula('=IF(AND(Q' + row + '<>"済み",TODAY()>=DATE(' + ymd.y + ',' + ymd.m + ',' + ymd.d + ')),"未返信","")');
  var st = '予定';
  var subj = String(x[MAIL.fuSubject - 1] || '').trim(), body = String(x[MAIL.fuBody - 1] || '').trim();
  if (!subj || !body) {
    var tpl = fuTemplate_(ctx, bookId);
    var fill = function (t) {
      return String(t || '').replace(/①/g, String(x[MAIL.name - 1] || '').trim()).replace(/②/g, addressee_(x[MAIL.body - 1]));
    };
    if (!subj) subj = tpl.subject ? fill(tpl.subject) : (String(x[MAIL.subject - 1] || '').trim() ? 'Re: ' + String(x[MAIL.subject - 1]).trim() : '');
    if (!body && tpl.body) body = fill(tpl.body);
    if (!body || /[③④]/.test(subj + body)) st = '要確認（追撃文を入れてください）';
    else sh.getRange(row, MAIL.fuSubject, 1, 2).setValues([[subj, body]]);
  }
  r.set('追撃予定日', due); r.set('追撃', st); r.set('最終更新', new Date());
  return true;
}

// 一括送信ツールの「雛形_投入」から追撃の件名・本文の雛形を読む
function fuTemplate_(ctx, bookId) {
  ctx.fuTpl = ctx.fuTpl || {};
  if (ctx.fuTpl[bookId]) return ctx.fuTpl[bookId];
  var out = { subject: '', body: '' };
  try {
    var t = SpreadsheetApp.openById(bookId).getSheetByName('雛形_投入');
    if (t && t.getLastRow() >= 1) t.getRange(1, 1, t.getLastRow(), 2).getValues().forEach(function (v) {
      var k = String(v[0] || '').trim();
      if (/^追撃の件名/.test(k)) out.subject = String(v[1] || '').trim();
      if (/^追撃本文の雛形/.test(k)) out.body = String(v[1] || '').trim();
    });
  } catch (e) { /* 読めなければ雛形なし */ }
  return (ctx.fuTpl[bookId] = out);
}

// 初回の本文の頭から宛名（「◯◯様」の行）を拾う。無ければ「ご担当者 様」
function addressee_(body) {
  var lines = String(body || '').split(/\r?\n/).slice(0, 6).map(function (l) { return l.trim(); });
  for (var i = 0; i < lines.length; i++) if (/様$/.test(lines[i]) && lines[i].length <= 20) return lines[i];
  return 'ご担当者 様';
}

// 土日祝（と設定の休み）を除いて n 営業日後の日（東京の 0時）
function addBusinessDays_(date, n, extra) {
  var t = ymdTokyo_(date);
  var d = new Date(Date.UTC(t.y, t.m - 1, t.d));
  var hol = {};
  var count = 0;
  while (count < n) {
    d = new Date(d.getTime() + 86400000);
    var y = d.getUTCFullYear();
    if (!hol[y]) hol[y] = jpHolidays_(y);
    var key = (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
    var w = d.getUTCDay();
    if (w === 0 || w === 6 || hol[y][key] || (extra && (extra[key] || extra[y + '/' + key]))) continue;
    count++;
  }
  return new Date(d.getTime() - 9 * 3600000);
}

// 日本の祝日（振替休日・国民の休日を含む。1980〜2099年）。{ '月/日': 名前 }
function jpHolidays_(y) {
  var h = {};
  var put = function (m, d, name) { h[m + '/' + d] = name; };
  var nthMonday = function (m, n) { var first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
  var base = Math.floor((y - 1980) / 4);
  put(1, 1, '元日'); put(1, nthMonday(1, 2), '成人の日'); put(2, 11, '建国記念の日'); put(2, 23, '天皇誕生日');
  put(3, Math.floor(20.8431 + 0.242194 * (y - 1980) - base), '春分の日');
  put(4, 29, '昭和の日'); put(5, 3, '憲法記念日'); put(5, 4, 'みどりの日'); put(5, 5, 'こどもの日');
  put(7, nthMonday(7, 3), '海の日'); put(8, 11, '山の日'); put(9, nthMonday(9, 3), '敬老の日');
  put(9, Math.floor(23.2488 + 0.242194 * (y - 1980) - base), '秋分の日');
  put(10, nthMonday(10, 2), 'スポーツの日'); put(11, 3, '文化の日'); put(11, 23, '勤労感謝の日');
  var day = function (k) { var p = k.split('/'); return new Date(Date.UTC(y, +p[0] - 1, +p[1])); };
  var keyOf = function (d) { return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
  // 国民の休日（祝日に挟まれた平日）
  Object.keys(h).forEach(function (k) {
    var mid = new Date(day(k).getTime() + 86400000), next = new Date(mid.getTime() + 86400000);
    if (h[keyOf(next)] && !h[keyOf(mid)] && mid.getUTCDay() !== 0 && mid.getUTCFullYear() === y) h[keyOf(mid)] = '国民の休日';
  });
  // 振替休日（日曜の祝日の次の、祝日でない日）
  Object.keys(h).filter(function (k) { return day(k).getUTCDay() === 0 && h[k] !== '振替休日'; }).forEach(function (k) {
    var d = new Date(day(k).getTime() + 86400000);
    while (h[keyOf(d)]) d = new Date(d.getTime() + 86400000);
    if (d.getUTCFullYear() === y) h[keyOf(d)] = '振替休日';
  });
  return h;
}

function extraHolidays_(ctx) {
  if (ctx.extraHol) return ctx.extraHol;
  var o = {};
  String(ctx.cfg['追撃で休みにする日'] || '').split(/[,、\s]+/).forEach(function (s) {
    var m = s.trim().replace(/-/g, '/').match(/^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})$/);
    if (m) o[(m[1] ? m[1] + '/' : '') + (+m[2]) + '/' + (+m[3])] = 1;
  });
  return (ctx.extraHol = o);
}

function ymdTokyo_(d) {
  var p = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy-MM-dd').split('-');
  return { y: +p[0], m: +p[1], d: +p[2] };
}
function toDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  var s = String(v || '').trim();
  if (!s) return null;
  var d = new Date(s.replace(/-/g, '/'));
  return isNaN(d.getTime()) ? null : d;
}
function endOfToday_() {
  var t = ymdTokyo_(new Date());
  return Date.UTC(t.y, t.m - 1, t.d + 1) - 9 * 3600000 - 1;
}
function lastHeaderCol_(head) {
  for (var i = head.length - 1; i >= 0; i--) if (String(head[i] || '').trim()) return i + 1;
  return 0;
}

/* ================================================================ マスターの読み書き */

function masterTable_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.master);
  if (!sh) throw new Error('マスタータブがありません（メニュー「統合ブック > 初期設定」を実行してください）');
  var lastCol = Math.max(sh.getLastColumn(), MASTER_HEADERS.length);
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var missing = MASTER_HEADERS.filter(function (h) { return head.indexOf(h) < 0; });
  // 版が上がって増えた列（追撃予定日・追撃など）は右端に足す。それ以外が無いときは止める
  var added = ['追撃予定日', '追撃', 'OFZA確認し直し', 'リスト', '段階', '希望の手段', '送付タブ', '一次確認', '一次確認メモ', '一次確認日時', '戻り日', '次の回'];
  var addable = missing.filter(function (h) { return added.indexOf(h) >= 0; });
  missing = missing.filter(function (h) { return added.indexOf(h) < 0; });
  if (missing.length) throw new Error('マスターの見出しが足りません：' + missing.join('、') + '（見出しの名前を変えないでください）');
  if (addable.length) {
    var at0 = lastHeaderCol_(head) + 1;
    if (sh.getMaxColumns() < at0 + addable.length - 1) sh.insertColumnsAfter(sh.getMaxColumns(), at0 + addable.length - 1 - sh.getMaxColumns());
    sh.getRange(1, at0, 1, addable.length).setValues([addable]).setFontWeight('bold').setBackground('#e8eaed');
    addable.forEach(function (h, i) { head[at0 - 1 + i] = h; });
    lastCol = Math.max(lastCol, at0 + addable.length - 1);
  }
  var hm = {};
  head.forEach(function (h, i) { if (h && hm[h] == null) hm[h] = i; });
  var last = lastDataRow_(sh, [hm['管理ID'] + 1, hm['会社名'] + 1], 2);
  var vals = last >= 2 ? sh.getRange(2, 1, last - 1, lastCol).getValues() : [];
  var dirty = {};
  var rows = vals.map(function (v, i) {
    var extra = {};
    return {
      idx: i,
      get: function (h) { if (hm[h] == null) return extra[h] == null ? '' : extra[h]; var x = v[hm[h]]; return x instanceof Date || typeof x === 'boolean' ? x : String(x == null ? '' : x).trim(); },
      set: function (h, x) { if (hm[h] == null) { extra[h] = x; return; } if (v[hm[h]] === x) return; v[hm[h]] = x; dirty[i] = 1; }
    };
  });
  var appended = [];
  return {
    rows: rows,
    keySet: function () {
      var k = {};
      rows.forEach(function (r) { var v = (r.get('会社名') || '') + '（' + r.get('管理ID') + '）'; rowKeys_(rowObj_(r)).forEach(function (x) { if (!k[x]) k[x] = v; }); });
      return k;
    },
    append: function (recs) {
      recs.forEach(function (rec) { appended.push(head.map(function (h) { return rec[h] == null ? '' : rec[h]; })); });
      if (!appended.length) return;
      var start = Math.max(last + 1, 2);
      if (sh.getMaxRows() < start + appended.length - 1) sh.insertRowsAfter(sh.getMaxRows(), start + appended.length - 1 - sh.getMaxRows());
      sh.getRange(start, 1, appended.length, lastCol).setValues(appended);
      last += appended.length;
      appended = [];
    },
    flush: function () {
      // 変わった行だけ、続いている範囲ごとにまとめて書く（人が同時に編集していても、触っていない行には書かない）
      var idx = Object.keys(dirty).map(Number).sort(function (a, b) { return a - b; });
      var i = 0;
      while (i < idx.length) {
        var j = i;
        while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
        sh.getRange(idx[i] + 2, 1, j - i + 1, lastCol).setValues(vals.slice(idx[i], idx[j] + 1));
        i = j + 1;
      }
      dirty = {};
    }
  };
}

function rowObj_(r) {
  var o = {};
  MASTER_HEADERS.forEach(function (h) { o[h] = r.get(h); });
  return o;
}

function applyRecheck_(mt) {
  var o = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.ofza);
  if (!o || o.getLastRow() < OFZA.dataRow) return;
  var ids = o.getRange(OFZA.dataRow, colIndex_(OFZA.caseId), o.getLastRow() - OFZA.dataRow + 1, 1).getDisplayValues();
  var rowOf = {};
  ids.forEach(function (x, i) { if (x[0]) rowOf[String(x[0]).trim()] = OFZA.dataRow + i; });
  var cells = [];
  mt.rows.forEach(function (r) {
    var rc = r.get('_recheck');
    if (rc !== 1 && rc !== 2) return;
    var row = rowOf[r.get('管理ID')];
    if (row) [OFZA.bm, OFZA.af, OFZA.at, OFZA.status].forEach(function (L) { cells.push(L + row); });
    r.set('_recheck', 0);
    r.set('状況', rc === 1 ? '送付中' : 'OFZA待ち');
  });
  setCells_(o, cells, null); // まとめて消す
}

// 離れたセルに同じ値を入れる（value が null なら消す）。1000セルずつ1回の呼び出しで書く
function setCells_(sh, a1s, value) {
  for (var i = 0; i < a1s.length; i += 1000) {
    var rl = sh.getRangeList(a1s.slice(i, i + 1000));
    if (value === null) rl.clearContent(); else rl.setValue(value);
  }
}

/* ================================================================ 各ツールのブックを確かめる（メニュー） */

function checkConnections() {
  var ctx = { cfg: readCfg_(), t0: Date.now(), fetches: 0 };
  var lines = [];
  [''].concat(Object.keys(ankens_(ctx))).forEach(function (an) {
    lines.push((an ? '案件「' + an + '」' : '設定タブ') + '：' + Object.keys(CH).map(function (k) { return k + (toolFor_(ctx, k, an) ? ' OK' : ' ×'); }).join('・'));
  });
  var msg = lines.join('／') + '（× は実行ログに理由があります）';
  log_('確認', msg);
  toast_(msg);
}

/* ================================================================ 営業お断り・Instagram（純粋な関数） */

var REFUSAL_SUBJ = /(営業|セールス|勧誘|売り込み|売込み|広告掲載|業者)/;
var REFUSAL_NEG = /(お断り|お断わり|ご遠慮|遠慮願|お控え|禁止|受け付けて(お|い)りません|受付(け)?て?(お|い)りません|対応(いた)?しかね|対応(いた)?(し|でき)ません|返信(いた)?しかね|返信(は)?(いた)?(し|でき)ません|お答え(いた)?しかね|一切お受け)/;
var NOT_SALES = /(24時間営業|二十四時間営業|深夜営業|年中無休営業|営業時間|営業日|営業中|営業時|営業カレンダー|営業案内|通常営業|臨時休業|休業|営業所|営業部|営業本部|営業担当|営業品目|営業エリア|営業地域)/g;
var PHONE_WORD = /(電話|ＴＥＬ|TEL|tel|架電|テレアポ)/;
var OTHER_WORD = /(メール|mail|フォーム|問い?合わ?せ|お問合|DM|メッセージ|ご連絡|連絡|一切|すべて|全て|いかなる|FAX|ファックス|郵送|訪問|飛び込み)/i;

function classifyRefusal_(text) {
  var t = String(text || '').normalize('NFKC');
  var sents = t.split(/[。\n！!？?]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  var hits = sents.filter(function (s) {
    var s2 = s.replace(NOT_SALES, '');
    return s.length <= 200 && REFUSAL_SUBJ.test(s2) && REFUSAL_NEG.test(s2);
  });
  if (!hits.length) return { kind: 'none', sentence: '' };
  var phoneOnly = hits.every(function (s) {
    var s2 = s.replace(NOT_SALES, '').replace(/(お?電話|TEL|ＴＥＬ)(で|での|による|によるご)?(の)?(ご)?連絡/gi, '電話');
    return PHONE_WORD.test(s2) && !OTHER_WORD.test(s2);
  });
  return { kind: phoneOnly ? 'phone' : 'all', sentence: hits[0] };
}

var IG_RESERVED = /^(p|reel|reels|tv|explore|accounts|stories|direct|about|developer|legal|web|static|share|tags|locations|_u|_n)$/i;
function igHandle_(s) {
  s = String(s || '').trim();
  var m = s.match(/^@([A-Za-z0-9._]{1,30})$/);
  if (m) return m[1].toLowerCase();
  m = s.match(/^(?:https?:)?(?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
  if (!m || IG_RESERVED.test(m[1]) || /^\.|\.$/.test(m[1])) return '';
  return m[1].toLowerCase();
}
function igUrl_(s) { var h = igHandle_(s); return h ? 'https://www.instagram.com/' + h + '/' : ''; }

// HTML のリンクから Instagram のアカウントを1つ（いちばん多くリンクされているもの）
function findInstagram_(html) {
  var count = {}, first = {}, i = 0;
  var re = /href\s*=\s*["']([^"']+)["']/gi, m;
  while ((m = re.exec(String(html || '')))) {
    var h = igHandle_(m[1].replace(/&amp;/g, '&'));
    if (!h) continue;
    count[h] = (count[h] || 0) + 1;
    if (first[h] == null) first[h] = i++;
  }
  var best = '';
  Object.keys(count).forEach(function (h) { if (!best || count[h] > count[best] || (count[h] === count[best] && first[h] < first[best])) best = h; });
  return best ? 'https://www.instagram.com/' + best + '/' : '';
}

function htmlText_(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|dd|dt|td|th|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ');
}

/* ================================================================ 小さな道具 */

// ドメイン（www. を除く。共用のドメインは最初のフォルダまで）。フォーム送信ツールと同じ考え方
var SHARED_HOSTS = /(^|\.)(github\.io|sites\.google\.com|ameblo\.jp|note\.com|peraichi\.com|instagram\.com|facebook\.com|hotpepper\.jp|tabelog\.com|stores\.jp|base\.shop|lit\.link|linktr\.ee|crayonsite\.net|wixsite\.com|jimdofree\.com|fc2\.com|blogspot\.com|hatenablog\.com|netlify\.app)$/;
function domain_(url) {
  var u = String(url || '').normalize('NFKC').trim().toLowerCase();
  var m = u.match(/^(?:https?:\/\/)?([^\/?#:\s]+\.[^\/?#:\s]+)(?::\d+)?(\/[^?#]*)?/);
  if (!m) return '';
  var host = m[1].replace(/\.$/, '').replace(/^(www|m|sp)\./, '');
  if (SHARED_HOSTS.test(host)) {
    var seg = String(m[2] || '').split('/').filter(function (x) { return x; });
    if (/sites\.google\.com|peraichi\.com/.test(host)) return host + '/' + seg.slice(0, 2).join('/');
    if (seg.length && !/\.(html?|php)$/.test(seg[0])) return host + '/' + seg[0];
  }
  return host;
}

function fetchText_(url, ctx) {
  if (!/^https?:\/\//i.test(String(url || ''))) return '';
  if (ctx.fetches >= FETCH_LIMIT) return '';
  ctx.fetches++;
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HubCheck/1.0)' } });
    if (res.getResponseCode() >= 400) return '';
    var blob = res.getBlob();
    var raw = blob.getDataAsString('UTF-8');
    var cs = (raw.slice(0, 3000).match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1] || '';
    if (/shift_jis|sjis|x-sjis|windows-31j|cp932/i.test(cs)) return blob.getDataAsString('Shift_JIS');
    if (/euc-jp/i.test(cs)) return blob.getDataAsString('EUC-JP');
    return raw;
  } catch (e) { return ''; }
}

function lastDataRow_(sh, cols, firstRow) {
  var max = sh.getLastRow();
  if (max < firstRow) return firstRow - 1;
  var last = firstRow - 1;
  cols.forEach(function (c) {
    var v = sh.getRange(firstRow, c, max - firstRow + 1, 1).getValues();
    for (var i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim() !== '') { last = Math.max(last, firstRow + i); break; }
  });
  return last;
}

function readCfg_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.cfg);
  var cfg = {};
  CFG_DEFAULTS.forEach(function (d) { cfg[d[0]] = d[1]; });
  var have = {};
  if (sh && sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) { var k = String(r[0]).trim(); if (k) { cfg[k] = r[1]; have[k] = 1; } });
  // 新しい版で増えた設定は、設定タブの下に自動で足す（値は初期値）
  if (sh && sh.getLastRow() >= 1) CFG_DEFAULTS.forEach(function (d) { if (!have[d[0]] && d[0] !== '最終実行') { try { sh.appendRow(d); } catch (e) {} } });
  RECORD_GATE = String(cfg['OFZAに記載してから送る'] == null ? 'はい' : cfg['OFZAに記載してから送る']).trim() !== 'いいえ';
  FIRST_ON = String(cfg['一次確認（全件ナビ）を使う'] == null ? 'はい' : cfg['一次確認（全件ナビ）を使う']).trim() !== 'いいえ';
  return cfg;
}
function setCfg_(key, val) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.cfg);
  if (!sh || sh.getLastRow() < 2) return;
  var keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < keys.length; i++) if (String(keys[i][0]).trim() === key) { sh.getRange(i + 2, 2).setValue(val); return; }
}

function dailyUsed_(day) {
  var p = PropertiesService.getScriptProperties();
  var o = {};
  Object.keys(CH).forEach(function (k) { o[k] = Number(p.getProperty('used_' + day + '_' + k) || 0); });
  return o;
}
function saveDailyUsed_(day, used) {
  var p = PropertiesService.getScriptProperties();
  var all = p.getProperties();
  Object.keys(all).forEach(function (k) { if (/^used_/.test(k) && k.indexOf('used_' + day + '_') !== 0) p.deleteProperty(k); });
  Object.keys(used).forEach(function (k) { p.setProperty('used_' + day + '_' + k, String(used[k])); });
}

function nextIds_(n) {
  var p = PropertiesService.getScriptProperties();
  var seq = Number(p.getProperty('seq') || 0);
  var out = [];
  for (var i = 0; i < n; i++) { seq++; out.push('H' + ('000000' + seq).slice(-6)); }
  if (n) p.setProperty('seq', String(seq));
  return out;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return null;
  try { return fn(); }
  catch (e) { log_('エラー', String(e && e.stack || e)); return 'エラー：' + e; }
  finally { lock.releaseLock(); }
}

function log_(kind, text) {
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH.log);
    if (!sh) return;
    sh.insertRowAfter(1);
    sh.getRange(2, 1, 1, 3).setValues([[new Date(), kind, String(text).slice(0, 5000)]]);
    if (sh.getLastRow() > 1000) sh.deleteRows(1001, sh.getLastRow() - 1000);
  } catch (e) { /* ログが書けなくても本体は止めない */ }
}

function sheet_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name); }
function toast_(msg) { try { SpreadsheetApp.getActiveSpreadsheet().toast(String(msg).slice(0, 300), '統合ブック', 8); } catch (e) {} }
function late_(ctx) { return Date.now() - ctx.t0 > TIME_BUDGET_MS; }
function yes_(v) { return v === true || /^(はい|yes|true|on|オン|する)$/i.test(String(v || '').trim()); }
function num_(v, d) { if (v == null) return d; var n = Number(String(v).replace(/[^\d.]/g, '')); return String(v).trim() === '' || isNaN(n) ? d : n; }
function nz_(s) { return String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase(); }
function bookId_(s) { var m = String(s || '').match(/\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : String(s || '').trim(); }
function headerMap_(h) { var o = {}; h.forEach(function (x, i) { o[x] = i + 1; }); return o; }
function colIndex_(L) { var n = 0; String(L).toUpperCase().split('').forEach(function (c) { n = n * 26 + (c.charCodeAt(0) - 64); }); return n; }
function fmt_(d) { return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'); }
function fmtDate_(d) { return Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd'); }

/* ---------------------------------------------------------------- 一次確認（全件ナビ）・案件管理（v1.13） */
// 取り込んだ会社を、OFZA照合ツールが全件ナビ（OFZA の写し）で先に確かめ、マスターの「一次確認」にラベルを付ける。
//   対応できる：送ってよい（流す対象）／1か月待ち：送付1か月以内。戻り日を過ぎたら確かめ直す
//   対応できない：成約済み・商談済み・画面誘導など／判定不可：人が見る
//   確認中：OFZA照合ツールが取った行（30分で取り直せる。2台で同じ会社を処理しないため）
// 状況（未対応など）は変えないので、「一次確認（全件ナビ）を使う」を「いいえ」にすれば今までどおりに戻る。
var FIRST_ON = true;
var FIRST_LABELS = ['対応できる', '1か月待ち', '対応できない', '判定不可'];
var FIRST_CLAIM = '確認中';
var FIRST_CLAIM_MS = 30 * 60000;
var CASES_SHEET = '案件管理';

function firstLabelOf_(bm, reason) {
  var b = String(bm || '');
  if (/問題なし/.test(b)) return '対応できる';
  if (/送付1月以内/.test(b)) return '1か月待ち';
  if (/判定不可/.test(b) || !b) return '判定不可';
  return '対応できない';
}
function monthsLater_(d, m) { var x = new Date(d.getTime()); x.setMonth(x.getMonth() + Math.max(1, Math.floor(m || 1))); return x; }
// 理由の文から、いちばん新しい日付（2026/11/30・2026年11月30日・2026-11-30）
function latestDateIn_(text) {
  var best = null, re = /(20\d\d)\s*[\/年\-.]\s*(\d{1,2})\s*[\/月\-.]\s*(\d{1,2})/g, m;
  while ((m = re.exec(String(text || '')))) {
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (!isNaN(d.getTime()) && (!best || d > best)) best = d;
  }
  return best;
}
function firstMonths_(cfg) { return Math.max(1, Math.floor(num_(cfg['送付から次の回までの月数'], 1))); }

function firstTodo_(p, cfg) {
  var limit = Math.max(1, Math.min(200, Math.floor(num_(p.limit, 30))));
  var who = String(p.worker || '').slice(0, 40);
  var anken = String(p.anken || '').trim(), list = String(p.list || '').trim();
  var mt = masterTable_();
  var now = Date.now(), out = [];
  for (var i = 0; i < mt.rows.length && out.length < limit; i++) {
    var r = mt.rows[i];
    if (!r.get('管理ID') || r.get('状況') !== '未対応') continue;
    if (anken && anken !== 'すべて' && r.get('案件') !== anken) continue;
    if (list && list !== 'すべて' && r.get('リスト') !== list) continue;
    var lab = r.get('一次確認');
    if (lab === FIRST_CLAIM) { var at = toDate_(r.get('一次確認日時')); if (at && now - at.getTime() < FIRST_CLAIM_MS) continue; }
    else if (lab) continue;
    r.set('一次確認', FIRST_CLAIM); r.set('一次確認日時', new Date(now)); r.set('一次確認メモ', who ? '確認中：' + who : '確認中');
    out.push({ id: r.get('管理ID'), company: r.get('会社名') || r.get('法人名'), url: r.get('HP'), phone: r.get('電話番号'), address: r.get('所在地'), mail: r.get('メールアドレス'), anken: r.get('案件'), list: r.get('リスト') });
  }
  mt.flush();
  return { ok: true, items: out, left: firstCounts_(mt).unchecked };
}

function firstResult_(p, cfg) {
  var res = (p.results || []).filter(function (x) { return x && x.id; });
  var mt = masterTable_();
  var by = {}; mt.rows.forEach(function (r) { var id = r.get('管理ID'); if (id) by[id] = r; });
  var months = firstMonths_(cfg), now = new Date(), n = { done: 0, hold: 0, skip: 0 };
  res.forEach(function (x) {
    var r = by[String(x.id)];
    if (!r || r.get('一次確認') !== FIRST_CLAIM) { n.skip++; return; }   // 取っていない行・取り直された行は書かない
    if (x.hold) { r.set('一次確認', ''); r.set('一次確認メモ', '保留（次の回にやり直し）：' + String(x.hold.reason || x.hold || '').slice(0, 300)); n.hold++; return; }
    var lab = firstLabelOf_(x.bm, x.reason);
    r.set('一次確認', lab);
    r.set('一次確認メモ', (String(x.bm || '') + '：' + String(x.reason || '')).slice(0, 1000) + (x.ofzaId ? '（OFZA ID ' + x.ofzaId + '）' : ''));
    r.set('一次確認日時', now);
    if (lab === '1か月待ち') { var last = latestDateIn_(x.reason) || now; r.set('戻り日', fmtDate_(monthsLater_(last, months))); }
    else r.set('戻り日', '');
    r.set('最終更新', now);
    n.done++;
  });
  mt.flush();
  return { ok: true, done: n.done, hold: n.hold, skipped: n.skip };
}

// 1か月待ちの戻り日を過ぎた会社を確かめ直しへ。送った会社には「次の回」の日を付け、その日が来たら新しい行として未対応に戻す
// （送付は自動では始めない。戻った会社も一次確認を通ってから「対応できる」に入る）
function nextRound_(mt, ctx) {
  var cfg = ctx.cfg, months = firstMonths_(cfg);
  var today = endOfToday_(), back = 0, again = [], seeded = 0;
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID')) return;
    if (r.get('一次確認') === '1か月待ち' && r.get('状況') === '未対応') {
      var d = toDate_(r.get('戻り日'));
      if (d && d.getTime() <= today) { r.set('一次確認', ''); r.set('一次確認メモ', '戻り日（' + fmtDate_(d) + '）を過ぎたので確かめ直し'); r.set('戻り日', ''); back++; }
    }
    var st = stage_(r);
    if (['送付済み', '追撃候補', '追撃対象', '追撃済み'].indexOf(st) < 0) return;
    var nx = String(r.get('次の回') || '');
    if (/^→/.test(nx)) return;
    if (!nx) {
      var last = null;
      Object.keys(CH).forEach(function (c) { if (r.get(CH[c].cell) === '送信済み') { var t = toDate_(r.get(CH[c].at)); if (t && (!last || t > last)) last = t; } });
      if (last) { r.set('次の回', fmtDate_(monthsLater_(last, months))); seeded++; }
      return;
    }
    var due = toDate_(nx);
    if (!due || due.getTime() > today) return;
    if (r.get('営業お断り')) return;
    again.push(r);
  });
  if (again.length) {
    var ids = nextIds_(again.length), recs = [];
    again.forEach(function (r, i) {
      var rec = {};
      ['案件', '会社名', '法人名', '種類', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '問い合わせの種類', 'Instagram', '所在地', 'リスト', '希望の手段', '送付タブ'].forEach(function (h) { rec[h] = r.get(h); });
      rec['管理ID'] = ids[i]; rec['取込日'] = fmtDate_(new Date()); rec['状況'] = '未対応'; rec['段階'] = '未対応';
      rec['理由・メモ'] = '次の回：前回 ' + r.get('管理ID') + '（' + r.get('次の回') + ' に戻る日）'; rec['最終更新'] = new Date();
      recs.push(rec);
      r.set('次の回', '→ ' + ids[i]);
    });
    mt.append(recs);
    log_('次の回', '送付から ' + months + 'か月たった ' + again.length + '社を、新しい行で未対応に戻しました（一次確認を通ってから対応できるに入ります）');
  }
  var parts = [];
  if (back) parts.push('1か月待ちの ' + back + '社を確かめ直しへ');
  if (again.length) parts.push('次の回 ' + again.length + '社を未対応に');
  return parts.join('・');
}

function firstCounts_(mt) {
  var c = { unchecked: 0, checking: 0, ok: 0, wait: 0, ng: 0, unknown: 0, nextBack: '' };
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID') || r.get('状況') !== '未対応') return;
    var l = r.get('一次確認');
    if (!l) c.unchecked++;
    else if (l === FIRST_CLAIM) c.checking++;
    else if (l === '対応できる') c.ok++;
    else if (l === '1か月待ち') { c.wait++; var d = String(r.get('戻り日') instanceof Date ? fmtDate_(r.get('戻り日')) : r.get('戻り日')); if (d && (!c.nextBack || d < c.nextBack)) c.nextBack = d; }
    else if (l === '対応できない') c.ng++;
    else c.unknown++;
  });
  return c;
}

// 案件 × リストごとの数（案件管理タブ・管理画面）
var CASE_COLS = ['案件', 'リスト', '会社の数', '一次確認まだ', '確認中', '対応できる（確認済み・有効な営業対象）', '1か月待ち', '次の戻り日', '対応できない', '判定不可', '流し中', '送付済み', '最後の送付日', '次の回の予定'];
function caseRows_(mt, cfg) {
  var by = {}, order = [];
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID')) return;
    var a = r.get('案件') || '（案件なし）', l = r.get('リスト') || '（リストなし）', k = a + '\u0001' + l;
    if (!by[k]) { by[k] = { anken: a, list: l, total: 0, unchecked: 0, checking: 0, ok: 0, wait: 0, nextBack: '', ng: 0, unknown: 0, flowing: 0, sent: 0, lastSent: '', nextRound: 0 }; order.push(k); }
    var x = by[k], st = r.get('状況'), lab = r.get('一次確認');
    x.total++;
    if (st === '未対応') {
      if (!lab) x.unchecked++; else if (lab === FIRST_CLAIM) x.checking++; else if (lab === '対応できる') x.ok++;
      else if (lab === '1か月待ち') { x.wait++; var d = r.get('戻り日'); d = d instanceof Date ? fmtDate_(d) : String(d || ''); if (d && (!x.nextBack || d < x.nextBack)) x.nextBack = d; }
      else if (lab === '対応できない') x.ng++; else x.unknown++;
    }
    var sg = stage_(r);
    if (['送付済み', '追撃候補', '追撃対象', '追撃済み'].indexOf(sg) >= 0) {
      x.sent++;
      Object.keys(CH).forEach(function (c) { if (r.get(CH[c].cell) === '送信済み') { var t = toDate_(r.get(CH[c].at)); if (t) { var s = fmtDate_(t); if (s > x.lastSent) x.lastSent = s; } } });
      if (r.get('次の回') && !/^→/.test(String(r.get('次の回')))) x.nextRound++;
    } else if (st === 'OFZA待ち' || st === '送付中') x.flowing++;
  });
  return order.map(function (k) { return by[k]; });
}
function updateCases_(mt, ctx) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(CASES_SHEET) || ss.insertSheet(CASES_SHEET);
  var rows = caseRows_(mt, ctx.cfg);
  var vals = [CASE_COLS].concat(rows.map(function (x) { return [x.anken, x.list, x.total, x.unchecked, x.checking, x.ok, x.wait, x.nextBack, x.ng, x.unknown, x.flowing, x.sent, x.lastSent, x.nextRound ? x.nextRound + '社（送付から' + firstMonths_(ctx.cfg) + 'か月で未対応に戻ります）' : '']; }));
  // 合計
  var tot = ['合計', ''].concat([2, 3, 4, 5, 6].map(function (i) { return rows.reduce(function (s, x) { return s + [x.total, x.unchecked, x.checking, x.ok, x.wait][i - 2]; }, 0); }))
    .concat(['', rows.reduce(function (s, x) { return s + x.ng; }, 0), rows.reduce(function (s, x) { return s + x.unknown; }, 0), rows.reduce(function (s, x) { return s + x.flowing; }, 0), rows.reduce(function (s, x) { return s + x.sent; }, 0), '', '']);
  vals.push(tot);
  sh.clearContents();
  sh.getRange(1, 1, vals.length, CASE_COLS.length).setValues(vals);
  sh.getRange(1, 1, 1, CASE_COLS.length).setFontWeight('bold');
  sh.getRange(vals.length, 1, 1, CASE_COLS.length).setFontWeight('bold');
  sh.getRange(vals.length + 2, 1).setValue('最終更新 ' + Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy/MM/dd HH:mm") + '　／　流すのは「対応できる」の会社だけです（一次確認（全件ナビ）を使う＝' + (FIRST_ON ? 'はい' : 'いいえ') + '）。送る直前の OFZA の確認と記載は今までどおり');
}

/* 全件ナビ（OFZA の写し）を OFZA照合ツールに渡す。読むだけ。ナビのブックと、そこからリンクされた分割ブック以外は開かない */
function navId_(cfg) { return bookId_(String(cfg['全件ナビID'] || '').trim()); }
function navParts_(cfg) {
  var cache = CacheService.getScriptCache(), key = 'navParts:' + navId_(cfg);
  var hit = cache.get(key); if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var nav = SpreadsheetApp.openById(navId_(cfg)).getSheetByName('全件ナビ');
  if (!nav) throw new Error('全件ナビのタブが見つかりません');
  var rng = nav.getRange('A6:H20'), rich = rng.getRichTextValues(), disp = rng.getDisplayValues(), parts = [];
  for (var i = 0; i < rich.length; i++) {
    for (var j = 0; j < rich[i].length; j++) {
      var u = rich[i][j] && rich[i][j].getLinkUrl(); var m = u && /\/d\/([A-Za-z0-9_-]{30,})/.exec(u);
      if (m && parts.every(function (p) { return p.id !== m[1]; })) { parts.push({ id: m[1], label: disp[i].filter(String).join(' ').slice(0, 80) }); break; }
    }
  }
  var upd = '';
  try { upd = nav.getRange('A1:H5').getDisplayValues().map(function (r) { return r.join(' '); }).join(' ').match(/20\d\d[\/\-年]\d{1,2}[\/\-月]\d{1,2}[^\s]*\s*\d{1,2}:\d{2}/); upd = upd ? upd[0] : ''; } catch (e) {}
  var out = { parts: parts, updated: upd };
  cache.put(key, JSON.stringify(out), 600);
  return out;
}
var NAV_INDEX_COLS = ['ID', '名前', '店舗名', 'Phone_1', 'Phone_2', 'Phone_3', 'Phone_4', 'データフォルダID', 'URL_1'];
function navPart_(p, cfg) {
  var meta = navParts_(cfg);
  var part = meta.parts.filter(function (x) { return x.id === String(p.partId || ''); })[0];
  if (!part) return { ok: false, error: '全件ナビのリンクにない ID です' };
  var sh = SpreadsheetApp.openById(part.id).getSheets()[0];
  var last = sh.getLastRow(), lc = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0];
  var cols = NAV_INDEX_COLS.map(function (h) { return head.indexOf(h); });
  var off = Math.max(0, Math.floor(num_(p.offset, 0))), lim = Math.max(1, Math.min(20000, Math.floor(num_(p.limit, 10000))));
  var from = 2 + off, n = Math.min(lim, last - from + 1);
  if (n <= 0) return { ok: true, cols: NAV_INDEX_COLS, rows: [], next: null, total: Math.max(0, last - 1) };
  var maxCol = Math.max.apply(null, cols) + 1;
  var vals = sh.getRange(from, 1, n, maxCol).getDisplayValues();
  var rows = vals.map(function (v, i) { return [from + i].concat(cols.map(function (c) { return c < 0 ? '' : v[c]; })); });
  return { ok: true, cols: ['行'].concat(NAV_INDEX_COLS), rows: rows, next: from + n - 2 < last - 1 ? off + n : null, total: last - 1 };
}
function navRows_(p, cfg) {
  var meta = navParts_(cfg), out = [];
  var items = (p.items || []).slice(0, 30);
  var byPart = {};
  items.forEach(function (x) { (byPart[x.partId] = byPart[x.partId] || []).push(x); });
  Object.keys(byPart).forEach(function (pid) {
    if (!meta.parts.some(function (x) { return x.id === pid; })) return;
    var sh = SpreadsheetApp.openById(pid).getSheets()[0], lc = sh.getLastColumn();
    var head = sh.getRange(1, 1, 1, lc).getDisplayValues()[0];
    byPart[pid].forEach(function (x) {
      var row = Math.floor(num_(x.row, 0)); if (row < 2) return;
      var v = sh.getRange(row, 1, 1, lc).getDisplayValues()[0];
      if (String(v[0]) !== String(x.id)) return;   // ID が違えば渡さない（並びが変わった）
      var o = {}; head.forEach(function (h, i) { if (h) o[h] = v[i]; });
      out.push({ partId: pid, row: row, id: String(x.id), rec: o });
    });
  });
  return { ok: true, rows: out };
}
function navCols_(cfg) {
  var sh = SpreadsheetApp.openById(navId_(cfg)).getSheetByName('項目対応表');
  if (!sh) return { ok: false, error: '項目対応表のタブがありません' };
  var v = sh.getDataRange().getDisplayValues(), map = [];
  v.forEach(function (r) { var a = String(r[0] || '').trim(), b = String(r[1] || '').trim(); if (/^[a-z_0-9]+$/.test(a) && b) map.push([a, b]); });
  return { ok: true, map: map };
}

// 営業対象タブ（v1.14）：追加したリストごとに「営業対象：リスト名」を1枚。一次確認で「対応できる」になった会社と、
// そこから流してまだ送っていない会社を並べる。状態の正本はマスターだけ。ここはマスターから作り直す一覧なので、手で直すのはマスターで
var TARGET_PREFIX = '営業対象：';
var TARGET_COLS = ['管理ID', '案件', '会社名', '電話番号', 'HP', 'メールアドレス', '問い合わせURL', '一次確認日時', '一次確認メモ', '状況', '段階', '送る手段', '最後の送付日', '次の回'];
function updateTargets_(mt, ctx) {
  if (!FIRST_ON) return '';
  var by = {};
  mt.rows.forEach(function (r) {
    if (!r.get('管理ID')) return;
    var st = r.get('状況');
    // 送った会社は外す（送付から1か月で新しい行が未対応に戻り、一次確認を通ればまた入る）
    var flowing = (st === 'OFZA待ち' || st === '送付中') && ['送付済み', '追撃候補', '追撃対象', '追撃済み'].indexOf(stage_(r)) < 0;
    if (!(st === '未対応' && r.get('一次確認') === '対応できる') && !flowing) return;   // 流し中は一次確認の前に流した会社（OFZA で確認済み）も入れる
    var l = r.get('リスト') || '取込タブ';
    var last = '';
    Object.keys(CH).forEach(function (c) { if (r.get(CH[c].cell) === '送信済み') { var t = toDate_(r.get(CH[c].at)); if (t) { var x = fmtDate_(t); if (x > last) last = x; } } });
    var d1 = r.get('一次確認日時');
    (by[l] = by[l] || []).push([r.get('管理ID'), r.get('案件'), r.get('会社名'), r.get('電話番号'), r.get('HP'), r.get('メールアドレス'), r.get('問い合わせURL'),
      d1 instanceof Date ? Utilities.formatDate(d1, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') : String(d1 || ''), String(r.get('一次確認メモ') || '').slice(0, 200), st, r.get('段階'), r.get('送る手段'), last,
      r.get('次の回') instanceof Date ? fmtDate_(r.get('次の回')) : String(r.get('次の回') || '')]);
  });
  var ss = SpreadsheetApp.getActiveSpreadsheet(), p = PropertiesService.getScriptProperties(), n = 0;
  var sig = {}; try { sig = JSON.parse(p.getProperty('targetSig') || '{}'); } catch (e) { sig = {}; }
  // リストのタブがあるのに対象がまだ0社でも、営業対象タブは作っておく（1つのリストに1枚）
  listTabs_().forEach(function (sh) { var l = listName_(sh); if (!by[l]) by[l] = []; });
  Object.keys(by).forEach(function (l) {
    var rows = by[l], h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(rows)));
    var name = (TARGET_PREFIX + l).slice(0, 99);
    var sh = ss.getSheetByName(name);
    if (sh && sig[l] === h) return;
    if (!sh) sh = ss.insertSheet(name);
    sh.clearContents();
    var vals = [TARGET_COLS].concat(rows);
    if (sh.getMaxRows() < vals.length) sh.insertRowsAfter(sh.getMaxRows(), vals.length - sh.getMaxRows());
    sh.getRange(1, 1, vals.length, TARGET_COLS.length).setValues(vals);
    sh.getRange(1, 1, 1, TARGET_COLS.length).setFontWeight('bold');
    sig[l] = h; n++;
  });
  p.setProperty('targetSig', JSON.stringify(sig));
  return n ? '営業対象タブを ' + n + '枚 更新' : '';
}

// 計上（v1.15）：OFZA に記載できた会社を、送付ツールに入る途中で1社1行だけ残す（同じ管理IDは2回書かない）。送付は止めない
var LEDGER_SHEET = '計上';
var LEDGER_COLS = ['計上日時', '案件', 'リスト', '管理ID', '会社名', '送る手段', '送付タブ'];
function recordLedger_(mt, ctx) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(LEDGER_SHEET);
  if (!sh) { sh = ss.insertSheet(LEDGER_SHEET); sh.getRange(1, 1, 1, LEDGER_COLS.length).setValues([LEDGER_COLS]).setFontWeight('bold'); }
  var last = sh.getLastRow(), have = {};
  if (last > 1) sh.getRange(2, 4, last - 1, 1).getDisplayValues().forEach(function (v) { if (v[0]) have[v[0]] = 1; });
  var now = new Date(), add = [];
  mt.rows.forEach(function (r) {
    var id = r.get('管理ID');
    if (!id || have[id] || r.get('OFZA記載完了') !== true) return;
    have[id] = 1;
    add.push([now, r.get('案件'), r.get('リスト'), id, r.get('会社名'), String(r.get('送る手段') || '').split('→')[0], r.get('送付タブ')]);
  });
  if (!add.length) return '';
  if (sh.getMaxRows() < last + add.length) sh.insertRowsAfter(sh.getMaxRows(), last + add.length - sh.getMaxRows());
  sh.getRange(last + 1, 1, add.length, LEDGER_COLS.length).setValues(add);
  return '計上 ' + add.length + '社';
}
