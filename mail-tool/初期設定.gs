/**
 * 管理シートの初期設定（最初に1回だけ実行）
 * 案件シート「全ジャンル」・担当・雛形_投入・プロンプト_汎用・マニュアル_導入手順 を用意し、
 * 見出し・列幅・プルダウン・N列の数式・合言葉（TOKEN）を設定します。
 * 雛形_投入／プロンプト_汎用／マニュアル_導入手順 は、元のブックから写します（開ける場合）。
 */
const ORIGINAL_BOOK_ID = '1svKJyHVOSq2bL0nVoHOsGjR69FWavqO41riZULRzyng';

function 初期設定() {
  const ss = SS_();
  ss.rename('一括送信ツール 管理シート');
  ss.setSpreadsheetTimeZone('Asia/Tokyo');

  // 元のブックから3シートを写す（中身・書式そのまま）
  let copied = [];
  try {
    const src = SpreadsheetApp.openById(ORIGINAL_BOOK_ID);
    ['雛形_投入', 'プロンプト_汎用', 'マニュアル_導入手順'].forEach(function (name) {
      if (ss.getSheetByName(name)) return;
      const s = src.getSheetByName(name);
      if (!s) return;
      s.copyTo(ss).setName(name);
      copied.push(name);
    });
  } catch (e) {
    Logger.log('元のブックを開けませんでした: ' + e);
  }
  if (!ss.getSheetByName('雛形_投入')) buildTemplateSheet_(ss);

  // 案件シート
  let main = ss.getSheetByName('全ジャンル');
  if (!main) {
    const first = ss.getSheets()[0];
    main = (first.getName() === 'シート1' || first.getName() === 'Sheet1') && first.getLastRow() === 0 ? first.setName('全ジャンル') : ss.insertSheet('全ジャンル', 0);
  }
  ss.setActiveSheet(main); ss.moveActiveSheet(1);
  main.getRange('A1').setValue('既存施策とは別の施策です｜会社名・電話番号・HPは依頼者が入力します。H列（本文）が空の行は本文作成、本文があってD列にメールアドレスがある行は送付します（ツール設定でI列「承認」を必須にもできます）。送付が終わった行はJ列に「済み」、K列に送信日時が入ります。列幅・行の高さは固定です。変更しないでください。本文の雛形は全ジャンル共通の1種類です。');
  const headers = ['店舗名', '電話番号', 'HP', 'メールアドレス', '問い合わせフォーム', '特集名', '件名', '本文', '送信承認', '下書き', '送信日時', 'エラー内容', '本文パターン', '状況', '追撃件名', '追撃文', '下書き（追撃）'];
  main.getRange(2, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8eaed');
  main.setFrozenRows(2);
  const widths = [200, 120, 240, 230, 240, 150, 280, 460, 90, 90, 140, 260, 110, 110, 200, 300, 100];
  widths.forEach(function (w, i) { main.setColumnWidth(i + 1, w); });
  if (main.getMaxRows() < 1000) main.insertRowsAfter(main.getMaxRows(), 1000 - main.getMaxRows());
  const list = function (v) { return SpreadsheetApp.newDataValidation().requireValueInList([v], true).setAllowInvalid(false).build(); };
  main.getRange('I3:I1000').setDataValidation(list('承認'));
  main.getRange('J3:J1000').setDataValidation(list('済み'));
  main.getRange('Q3:Q1000').setDataValidation(list('済み'));
  main.getRange('K3:K1000').setNumberFormat('yyyy/mm/dd hh:mm');
  const f = [];
  for (let r = 3; r <= 1000; r++) f.push(['=IF(AND(K' + r + '<>"",NOW()>=K' + r + '+2),"未返信","")']);
  main.getRange('N3:N1000').setFormulas(f);

  // 担当シート（ツールで担当を選ぶと、送信者のGmailアカウントと対象シートが決まる）
  let staff = ss.getSheetByName('担当');
  if (!staff) {
    staff = ss.insertSheet('担当');
    staff.getRange(1, 1, 1, 4).setValues([['担当名', '送信者メールアドレス', '対象シート（空欄なら雛形_投入の対象シート名）', '備考']]).setFontWeight('bold').setBackground('#e8eaed');
    staff.setFrozenRows(1);
    staff.setColumnWidth(1, 160); staff.setColumnWidth(2, 260); staff.setColumnWidth(3, 320); staff.setColumnWidth(4, 300);
    const tplSheet = ss.getSheetByName('雛形_投入');
    let senderName = '', senderMail = '';
    if (tplSheet) tplSheet.getDataRange().getDisplayValues().forEach(function (r) {
      const k = String(r[0]).replace(/\s/g, '');
      if (k.indexOf('送信者名') === 0) senderName = String(r[1]).trim();
      if (k.indexOf('送信者メールアドレス') === 0) senderMail = String(r[1]).trim();
    });
    if (senderName || senderMail) staff.getRange(2, 1, 1, 2).setValues([[senderName || '担当1', senderMail]]);
  }

  // シートの並び
  ['全ジャンル', '担当', '雛形_投入', 'プロンプト_汎用', 'マニュアル_導入手順'].forEach(function (n, i) {
    const s = ss.getSheetByName(n);
    if (s) { ss.setActiveSheet(s); ss.moveActiveSheet(i + 1); }
  });
  ss.setActiveSheet(main);

  // 合言葉
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) { token = Utilities.getUuid().replace(/-/g, ''); props.setProperty('TOKEN', token); }
  Logger.log('写したシート: ' + (copied.join('、') || 'なし'));
  Logger.log('TOKEN: ' + token);
  セルサイズ固定();
  return { copied: copied, token: token };
}

// 元のブックを開けないとき用の「雛形_投入」（B列は空欄。依頼者が埋める）
function buildTemplateSheet_(ss) {
  const sh = ss.insertSheet('雛形_投入');
  const rows = [
    ['項目', '入力欄（B列に記入）', '説明・記入例'],
    ['施策名（業界・会社種別）', '', 'この施策の呼び名。例：美容クリニック／税理士事務所／中古車販売'],
    ['対象シート名', '全ジャンル', '案件を並べるシートの名前そのまま。シート名と完全一致させること'],
    ['販促する会社名（自社）', '', '提供側の会社名'],
    ['送信者名', '', 'メールの差出人になる担当者名'],
    ['送信者メールアドレス', '', '送信・返信確認に使うメールアカウント'],
    ['扱う商材・施策名', '', '販促する商材の名前。件名・本文の雛形の表記と揃えること'],
    ['件名の雛形', '', '固定文そのまま。差し替え位置に ①②③ を置く。例：【商材名】【③】特集について'],
    ['本文の雛形', '', '固定文そのまま。差し替え位置に ①②③ を置く。署名・日程調整URLまで含めた完成形'],
    ['差し替え①', '①会社名＝A列の表記そのまま', ''],
    ['差し替え②', '②宛名＝代表名（苗字のみ）様。確定しない場合は「ご担当者 様」', ''],
    ['差し替え③', '③ジャンル＝その会社が実際に集客しているサービスを、一般ユーザーが検索するキーワードで', ''],
    ['差し替え④（任意）', '', '使う場合だけ書く'],
    ['ジャンル・KW選定ルール（業界用）', '', ''],
    ['拡張確認で使う公式情報源', '', ''],
    ['追撃の件名（任意）', '', ''],
    ['追撃本文の雛形（任意）', '', ''],
    ['追撃の差し替え（任意）', '', ''],
    ['備考（この業界だけの注意）', '', ''],
  ];
  sh.getRange(1, 1, rows.length, 3).setValues(rows);
  sh.getRange(1, 1, 1, 3).setFontWeight('bold').setBackground('#e8eaed');
  sh.setColumnWidth(1, 220); sh.setColumnWidth(2, 520); sh.setColumnWidth(3, 420);
  sh.getRange(1, 1, rows.length, 3).setWrap(true).setVerticalAlignment('top');
}


/**
 * 案件シートのセルサイズを固定する（何度実行しても同じ結果）。
 * 3行目以降を「切り詰め」表示にし、行の高さを 21px に固定する。
 * 列幅は変えない。改行入りの本文を書き込んでも行が伸びなくなる。
 */
function セルサイズ固定() {
  const ss = SS_();
  ss.getSheets().forEach(function (sh) {
    if (sh.getLastRow() < 2 || String(sh.getRange(2, 1).getDisplayValue()).trim() !== '店舗名') return;
    const last = Math.max(sh.getMaxRows(), 3);
    const n = last - 2;
    sh.getRange(3, 1, n, CONFIG.LAST_COL).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
    sh.setRowHeightsForced(3, n, 21);
    Logger.log(sh.getName() + '：3〜' + last + '行目を固定しました');
  });
}

/* R列に「急ぎ」列（チェックボックス）を用意する。R列が空の案件シートだけに入れる（入っていれば触らない） */
function 急ぎ列を追加() {
  SS_().getSheets().forEach(function (sh) {
    if (sh.getLastRow() < 2 || String(sh.getRange(2, 1).getDisplayValue()).trim() !== '店舗名') return;
    if (sh.getMaxColumns() < 18) sh.insertColumnsAfter(sh.getMaxColumns(), 18 - sh.getMaxColumns());
    const n = Math.max(sh.getMaxRows(), 3) - 2;
    const head = String(sh.getRange(2, 18).getDisplayValue()).trim();
    if (head === '急ぎ') { Logger.log(sh.getName() + '：急ぎ列はあります'); return; }
    const used = sh.getRange(2, 18, n + 1, 1).getDisplayValues().some(function (v) { return String(v[0]).trim() !== ''; });
    if (used) { Logger.log(sh.getName() + '：R列に値があるため追加しませんでした'); return; }
    sh.getRange(2, 18).setValue('急ぎ').setFontWeight('bold');
    sh.getRange(3, 18, n, 1).insertCheckboxes();
    sh.setColumnWidth(18, 60);
    Logger.log(sh.getName() + '：R列に急ぎ列を追加しました');
  });
}
