// 設定・一覧の読み取り・OFZA との照合と記録
'use strict';

// ------------------------------------------------------------------ 設定
const AFFILIATIONS = {MV: '備考【MV】', AP: '備考【AP】', FS: '備考【FS】', RF: '備考【RF】', SSS: '情報'};
const DEFAULT_SETTINGS = {
  ofza_base: 'https://apexline.ofza.biz',
  affiliation: 'AP',          // 送付記録を書く所属（MV / AP / FS / RF / SSS）。v1.5.28 で初期値を AP（備考【AP】）に
  resend_value: 1,            // この期間内に送付記録があれば「送付済み」
  resend_unit: 'month',       // month（か月）/ day（日）
  phone_all_site: true,       // v1.5.31：電話番号は、公式サイトに載っている番号（支店・お客様用・フリーダイヤルも）をすべて登録する（OFZA の電話番号1〜4の空いている欄に。FAX は除く）
  moved_phone_update: true,   // v1.5.28：電話番号だけが合う別の業種の登録（番号が移った登録）に、最新の情報（今の名前・URL・所在地）も足して記録する
  phone_only_record: false,   // 電話番号だけ一致（1件）の登録にも記録する（既定オフ。オンのときは結果に明示）
  rep_search: 'search',          // 代表者名の検索：off（未実施として記録し、代表者が分かる会社は未登録と断定しない）/ search（OFZA の検索欄で代表者名も検索）
  workspace_id: 2,            // OFZA のワークスペース（デフォルト）
  group_id: 1,                // 新規登録先のリスト（全リスト）
  create_missing: true,       // 未登録の会社は新規登録してから追記する
  contract_field: '契約状況',
  contracted_value: '契約済み',
  url_field: 'URL_1',
  // v1.5.30：最初からつながるように、スプレッドシート連携のウェブアプリ（k.sakai@sss-web.jp の「無題のプロジェクト」・第4版）と合言葉を初期値にする
  gas_url: 'https://script.google.com/macros/s/AKfycbyU3mOtmHHMlWn2uh1ukxueDXWtC5_T90eo-QUlq4B0itxpB_fIz433IGD_LPsA-_rA/exec',
  gas_token: 'aa05a9df54da4c8da0ee7c1f',
  gas_spreadsheet: 'https://docs.google.com/spreadsheets/d/1P9YV3mEK_K0hQU075Q83ZgGOpHM1Y_efTy-v6QOyiB8/edit',   // 読み込むスプレッドシート（v1.5.28 で初期値を全件ナビに。空ならスクリプトを入れたシート）
  write_cols_off: [],         // シートに書き戻さない列の名前
  record_field: '',           // 送付記録を書く欄（OFZA の項目名）。空なら所属の欄
  record_text: '{日付} リスト送付済み',  // 書く内容（{日付} が送付日になる）
  record_date_format: 'yyyy/mm/dd',     // {日付} の書き方
  sent_keywords: '送付済,送信済,追撃済,メール,送付,追撃', // v1.5.28 で初期値に「メール・送付・追撃」を追加。 日付と一緒にこの言葉がある行を「送付済み」とみなす（照合）
  detail_url_template: '',    // 顧客の詳細ページの URL（{id} を顧客 ID に置き換える）。空なら ID だけ記録
  // ---- 対象ブック固定モード（v1.5.0）
  fixed_record_gate: false,   // オンのとき（統合ブックとつないだとき）、記録は B 列に「記載OK」がある行だけ（本文ができて、送る会社だけを OFZA に書く）
  fixed_mode: false,          // オンにすると、下のブック・シートを固定で使い、自動で未処理の行を照合して書き戻す
  fixed_spreadsheet: '16hOUunkHLfDu0EsryDWSDd7GIZxW3x0o9P0YaWfzxDg',   // 赤塚送付_別施策用_20261116
  fixed_sheet: 'しゅん送付リスト',
  fixed_header_row: 18,
  fixed_data_row: 19,
  fixed_cols: {company: 'H', url: 'I', phone: 'C', caseId: 'AK', bm: 'BM', af: 'AF', status: 'D', at: 'AH', target: 'B'},
  // 書く前に確かめる見出し（見出しにこの言葉が入っていること。空白・全角半角は区別しない）
  fixed_expect: {company: '会社名', url: 'URL', phone: '登録番号', caseId: '案件ID', bm: 'OFZA確認', af: '照合', status: '登録状況', at: '準備確認'},
  poll_enabled: true,         // 定期的に未処理の行を探して照合する（固定モードのとき）
  poll_minutes: 5,            // その間隔（分）
  screen_keywords: '画面誘導',            // この言葉と日付がある行を「画面誘導」の記録とみなす
  meeting_keywords: 'Zoom,商談',          // この言葉と日付がある行を「Zoom・商談」の記録とみなす（英字の大小は区別しない）
  // 記録の種類ごとに見る期間（v1.5.3）。単位は month（か月）か day（日）。0 ならその記録は見ない
  meeting_period_value: 12, meeting_period_unit: 'month',   // Zoom・商談
  screen_period_value: 12, screen_period_unit: 'month',     // 画面誘導
  inquiry_period_value: 1, inquiry_period_unit: 'month',    // 問い合わせ
  // 記録を探す欄（v1.5.3）。null なら全部の備考と Memo（自動）。{sent, screen, meeting, inquiry} にそれぞれ欄の名前の一覧（'Memo' は顧客の Memo）
  history_fields: null,
  inquiry_keywords: '問い合わせ,問合せ,問い合せ,問合わせ',   // この言葉と日付がある行を「問い合わせ」の履歴とみなす（v1.5.1）
  // 電話番号を公開していない会社（公式サイトを開けて、番号が載っていない）は、電話番号1に仮の番号を入れて新規登録する（v1.5.1）
  no_phone_create: true,
  // ToDo タブの読み取り（v1.5.2）：OFZA が ToDo タブを表示するときの通信。設定の「ToDo タブの読み取りを設定する」で覚える
  todo_api: null,             // {method, url（{id} を顧客 ID に置き換える）, body（JSON の文字・{id} を含む）, learned}
  // 処理の速さ（v1.5.6）：同時に調べる社数、OFZA への同時の問い合わせ数、問い合わせを出す間隔（ミリ秒）
  parallel_companies: 6,      // v1.5.11：3 → 6（ページの読み込みを待つ会社がいても、ほかの会社の検索が進むように。OFZA への負担は下の2つで抑える）
  ofza_max_inflight: 4,
  ofza_min_gap_ms: 150,
  ofza_tabs: 1,               // v1.5.25：OFZA のタブを何枚使うか（1〜4。2枚以上は試し。問い合わせを受け持ちの少ないタブに送る）
  mirror_enabled: true,       // v1.5.27：OFZA の写し（全件ナビ）で、当たりの無い検索を省く（スプレッドシート連携の第4版が必要。古い版なら全部 OFZA で検索）
  mirror_nav_id: 'https://docs.google.com/spreadsheets/d/1P9YV3mEK_K0hQU075Q83ZgGOpHM1Y_efTy-v6QOyiB8/edit',   // v1.5.27：写し（全件ナビ）
  same_ratio: 50,             // v1.5.24：同じ事業者と見なす一致率（％）。これ未満で電話・URL・住所のどれかが違えば別の事業者と見なす
  record_parallel: 3,         // v1.5.22：OFZA に記録（書き込み）するとき、同時に何社まで進めるか（同じ登録への書き込みは1つずつ）
  site_parallel: 6,           // v1.5.14：公式サイトを同時にいくつ先読みするか（OFZA の検索とは別に進める）
  ofza_auto_inflight: true,   // v1.5.15：同時の問い合わせ数を、OFZA の応答の速さを見て自動で増減する（上は ofza_inflight_cap まで）
  ofza_inflight_cap: 10,      // v1.5.15：自動で増やすときの上限（v1.5.26 で 8 → 10。OFZA との通信が HTTP/1.1 のときは、ブラウザーの決まりで 6 まで）
  ofza_timeout_sec: 45,       // v1.5.14（v1.5.15 で 25 → 45：遅いだけの応答を打ち切ってやり直すと、OFZA の負担が増えるため）：OFZA の読むだけの問い合わせを何秒で打ち切ってやり直すか（書く問い合わせは打ち切らない）
  render_parallel: 1,         // 見えないタブで表示して読むページ（Google マップなど）を同時にいくつまで開くか（v1.5.9。v1.5.11 で 3 → 1：重いページを同時に開くと1件ずつも遅くなり、実測で1件ずつのほうが速かった）
  portal_skip_with_phone: false, // v1.5.11：一覧に会社名と電話番号がある行は、Google マップなどの掲載サイトのページを読まない（速い）。
                              // ただし掲載サイトにだけ出ている別の電話番号での登録は探さなくなるため、初期値はオフ（誤送付0 を優先）
};
// OFZA への問い合わせの全体の速度制限（同時に何本まで・前の問い合わせから何ミリ秒あけるか）。並べて調べても OFZA に負担をかけすぎない
const ofzaGate = {active: 0, last: 0, limit: 0, win: [], base: 0, cutAt: 0, auto: false, cap: 8};
// 同時の問い合わせ数の自動調整（v1.5.15）：OFZA の応答が速いまま順番待ちがあれば1本ずつ増やし、
// 時間切れ・一時エラー・応答が大きく遅くなったら減らす（OFZA に負担をかけすぎないため）
// OFZA との通信の方式（v1.5.26）：HTTP/1.1 ならブラウザーは同じサーバーへ同時に 6 本までしか送らない（タブを増やしても同じ）。
// HTTP/2・HTTP/3 なら1本の通信の中で同時に多く送れる。方式が分かったら、自動で増やす上限をそれに合わせる
const H1_MAX = 6;
function ofzaGateCap() {
  const set = ofzaGate.capSet || 10;
  return /^http\/1/i.test(ofzaGate.proto || '') ? Math.min(set, H1_MAX) : set;
}
function ofzaSetProto(proto) {
  if (!proto || ofzaGate.proto === proto) return;
  ofzaGate.proto = proto;
  const from = ofzaGate.limit;
  ofzaGate.cap = Math.max(1, ofzaGateCap());
  if (ofzaGate.limit > ofzaGate.cap) ofzaGate.limit = ofzaGate.cap;
  dbgEvent('通信', `OFZA との通信は ${protoLabel(proto)}。自動で増やす上限を ${ofzaGate.cap} 本にします`);
  if (from !== ofzaGate.limit) dbg.gate.push({t: Date.now(), from, to: ofzaGate.limit, why: `通信が ${protoLabel(proto)} のため上限 ${ofzaGate.cap} 本`});
}
const protoLabel = (p) => /^h2/i.test(p) ? 'HTTP/2' : /^h3/i.test(p) ? 'HTTP/3' : /^http\/1\.1/i.test(p) ? 'HTTP/1.1' : String(p || '不明');
function ofzaGateStart(s, keep) {
  const auto = s.ofza_auto_inflight !== false;
  // keep：記録（書き込み）のときなど、前の段階で覚えた本数をそのまま使う
  if (!(keep && auto && ofzaGate.limit)) ofzaGate.limit = Math.max(1, s.ofza_max_inflight || 4);
  ofzaGate.auto = auto;
  ofzaGate.capSet = Math.max(ofzaGate.limit, s.ofza_inflight_cap || 10);
  ofzaGate.cap = ofzaGateCap();
  ofzaGate.win = []; ofzaGate.cutAt = keep ? ofzaGate.cutAt : 0;
  if (!keep) { ofzaGate.tput = new Map(); ofzaGate.worse = new Map(); ofzaGate.prev = 0; }
}
// 自動調整（v1.5.22）：「1秒あたりに返ってきた問い合わせの数」を見て、順番待ちがある間は1本ずつ増やして試し、
// 増やしても数が増えなければ（1割以上減ったら）戻す。時間切れ・一時エラーは半分。
// （v1.5.15〜21 は「応答が、今までで一番速いときの 2.5 倍より遅い」と減らしていたため、検索の重さの違いだけで 2 本まで減っていた）
const GATE_WIN = 16;
function ofzaFeedback(ms, wait, bad) {
  if (!ofzaGate.auto || !ofzaGate.limit) return;
  const now = Date.now();
  if (!ofzaGate.tput) { ofzaGate.tput = new Map(); ofzaGate.worse = new Map(); }
  const log = (from, why) => { if (from !== ofzaGate.limit) dbg.gate.push({t: now, from, to: ofzaGate.limit, why}); if (ofzaGate.limit > perf.maxLimit) perf.maxLimit = ofzaGate.limit; };
  if (bad) {   // 時間切れ・429・5xx：半分にする（10 秒に1回まで）
    if (now - ofzaGate.cutAt > 10000) { const from = ofzaGate.limit; ofzaGate.limit = Math.max(1, Math.floor(ofzaGate.limit / 2)); ofzaGate.cutAt = now; perf.cutN++; ofzaGate.prev = 0; log(from, '時間切れ・一時エラーのため半分'); }
    ofzaGate.win = [];
    return;
  }
  ofzaGate.win.push([now, ms, wait]);
  if (ofzaGate.win.length < GATE_WIN) return;
  const w = ofzaGate.win; ofzaGate.win = [];
  const span = Math.max(1, w[w.length - 1][0] - w[0][0]);
  const T = (w.length - 1) * 1000 / span;                       // 1秒あたりに返ってきた数
  const qavg = w.reduce((a, x) => a + x[2], 0) / w.length;
  const avg = w.reduce((a, x) => a + x[1], 0) / w.length;
  const L = ofzaGate.limit, from = L;
  const old = ofzaGate.tput.get(L);
  ofzaGate.tput.set(L, old ? old * 0.5 + T * 0.5 : T);
  const f = (x) => x.toFixed(2);
  // 直前に増やしたばかり：増やす前より1割以上減ったら戻し、しばらく（2分）その本数は試さない
  if (ofzaGate.prev && ofzaGate.prev < L) {
    const before = ofzaGate.tput.get(ofzaGate.prev) || 0;
    if (before && T < before * 0.9) { ofzaGate.worse.set(L, now); ofzaGate.limit = ofzaGate.prev; ofzaGate.prev = 0; log(from, `増やしても速くならなかったため戻す（${L} 本：1秒あたり ${f(T)} 回／${from - 1} 本：${f(before)} 回）`); return; }
    ofzaGate.prev = 0;
  }
  // 順番待ちがあり、エラーから 30 秒たっていれば、1本増やして試す（上限まで。2分以内に「遅くなった」本数は飛ばす）
  const next = L + 1;
  if (qavg > 300 && L < ofzaGate.cap && now - ofzaGate.cutAt > 30000 && !(ofzaGate.worse.get(next) && now - ofzaGate.worse.get(next) < 120000)) {
    ofzaGate.prev = L; ofzaGate.limit = next;
    log(from, `順番待ちがあるため増やして試す（応答 平均 ${(avg / 1000).toFixed(1)} 秒・待ち 平均 ${(qavg / 1000).toFixed(1)} 秒・1秒あたり ${f(T)} 回）`);
  }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// ------------------------------------------------------------------ ログイン（v1.5.20）
// パスワードはそのまま書かず、PBKDF2（SHA-256・12万回）でかき混ぜた値だけを持つ。ログインの状態は chrome.storage.local に置き、
// 自分でログアウトするまで切らない（ブラウザーを閉じても続く）。ログアウト中は画面を開けず、自動処理も動かさない
const AUTH_SALT = 'ofza-tool-lock-v1', AUTH_ITER = 120000;
const AUTH_HASH = '6c7916434b7f8a8bba12b9756c0fdc33ebd8fd4ca411e43e80130a96b8d141d9';
async function authDerive(pw) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(String(pw || '')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(AUTH_SALT), iterations: AUTH_ITER}, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function authCheck(pw) { return (await authDerive(pw)) === AUTH_HASH; }
async function authLoggedIn() {
  const a = (await chrome.storage.local.get('auth')).auth;
  return !!(a && a.ok && a.mark === AUTH_HASH.slice(0, 16));
}
async function authLogin(pw) {
  if (!(await authCheck(pw))) return false;
  await chrome.storage.local.set({auth: {ok: true, mark: AUTH_HASH.slice(0, 16), at: Date.now()}});
  return true;
}
async function authLogout() { await chrome.storage.local.set({auth: {ok: false, at: Date.now()}}); }
// 画面のロック（v1.5.23）：ログインしたまま、処理は止めずに、ツールの画面だけをパスワードで閉じる（すべてのタブ・再読み込みでも）
async function screenLocked() { const v = (await chrome.storage.local.get('screen_lock')).screen_lock; return !!(v && v.on); }
async function screenLock() { await chrome.storage.local.set({screen_lock: {on: true, at: Date.now()}}); }
async function screenUnlock(pw) { if (!(await authCheck(pw))) return false; await chrome.storage.local.set({screen_lock: {on: false, at: Date.now()}}); return true; }
async function authLogoutAll() { await chrome.storage.local.set({auth: {ok: false, at: Date.now()}, screen_lock: {on: false, at: Date.now()}}); }

// ------------------------------------------------------------------ デバッグの記録（v1.5.16）
// OFZA への問い合わせ1回ごと（種類・中身・順番待ち・応答時間・結果）、会社ごとの時間、同時の数の変化、タブの取り直しなどを
// 実行ごとに覚えておき、画面で見る・ファイルに書き出す。記録は拡張機能の中だけ（どこにも送らない）
const dbg = {t0: 0, label: '', calls: [], inflight: new Map(), events: [], gate: [], companies: new Map(), seq: 0, dropped: 0};
const DBG_MAX_CALLS = 6000;
function dbgReset(label) {
  Object.assign(dbg, {t0: Date.now(), label: label || '', calls: [], events: [], gate: [], companies: new Map(), seq: 0, dropped: 0, tabCalls: new Map()});
  dbg.inflight.clear();
}
function dbgEvent(kind, msg, tag) { dbg.events.push({t: Date.now(), kind, msg: String(msg).slice(0, 300), tag}); if (dbg.events.length > 2000) dbg.events.shift(); }
function dbgCompany(tag) {
  if (tag == null) return null;
  let c = dbg.companies.get(tag);
  if (!c) { c = {tag, name: '', t0: 0, t1: 0, siteMs: 0, siteUrl: '', siteWaitMs: 0, render: 0, result: ''}; dbg.companies.set(tag, c); }
  return c;
}
// 問い合わせの種類と中身（検索した言葉・読んだ ID）
function dbgKind(method, path, body) {
  if (/\/api\/search-customer/.test(path)) return ['検索', String(body && body.nameOrPhone || '')];
  if (/\/api\/customers-in-contact\/search\/(\d+)/.test(path)) return ['登録の読み込み', 'ID ' + RegExp.$1];
  if (method === 'POST' && /^\/api\/customers$/.test(path)) return ['新規登録', String(body && body.name || '')];
  if (method === 'PUT' && /^\/api\/customers$/.test(path)) return ['更新（追記）', 'ID ' + (body && body.id || '')];
  if (/todo/i.test(path)) return ['ToDo', path.replace(/^.*\//, '')];
  if (/column|field|header/i.test(path)) return ['項目の読み込み', ''];
  return [method, path.slice(0, 60)];
}
// 会社名・電話番号を伏せる（書き出すとき、選べる）
function dbgMask(t) {
  const str = String(t || '');
  if (!str) return str;
  // 番号：はじめの2桁だけ残す。名前：はじめの1文字だけ残す（ID・URL はそのまま）
  if (/^ID \d+$/.test(str) || /^https?:/.test(str)) return str;
  if (/^[\d\-‐－() ]+$/.test(str)) return str.replace(/\d{3,}/g, (m) => m.slice(0, 2) + '*'.repeat(m.length - 2));
  return str.slice(0, 1) + '○'.repeat(Math.min(6, Math.max(1, str.length - 1)));
}
// 出来事の文の中の「」だけ伏せる
function dbgMaskMsg(t) { return String(t || '').replace(/「([^」]*)」/g, (m, x) => `「${dbgMask(x)}」`).replace(/\d{6,}/g, (m) => m.slice(0, 2) + '*'.repeat(m.length - 2)); }
function dbgText(opts = {}) {
  const mask = opts.mask ? dbgMask : (x) => x;
  const now = Date.now(), rel = (t) => { const x = Math.max(0, Math.round((t - dbg.t0) / 1000)); return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const sec = (ms) => (ms / 1000).toFixed(1);
  const L = [];
  L.push(`OFZA照合・送付記録 デバッグ情報（v${opts.version || ''}）`);
  L.push(`書き出し：${new Date(now).toLocaleString('ja-JP')}　実行：${dbg.label || '（なし）'}　始めてから ${sec(now - dbg.t0)} 秒`);
  if (opts.status) L.push(`進み具合：${opts.status}`);
  if (opts.settings) { const st = opts.settings; L.push(`設定：同時に調べる社数 ${st.parallel_companies}・同時の問い合わせ はじめ ${st.ofza_max_inflight}（自動 ${st.ofza_auto_inflight !== false ? 'オン' : 'オフ'}・上限 ${st.ofza_inflight_cap}）・間隔 ${st.ofza_min_gap_ms}ms・応答を待つ ${st.ofza_timeout_sec}秒・サイトの先読み ${st.site_parallel}・見えないタブ ${st.render_parallel}・掲載サイトを読まない ${st.portal_skip_with_phone ? 'オン' : 'オフ'}`); }
  const ps = perfSummary(); if (ps) L.push('内訳：' + ps + (perfHint() ? `　→ ${perfHint()}` : ''));
  if (dbg.tabCalls && dbg.tabCalls.size > 1) L.push(`OFZA のタブごとの問い合わせ：${[...dbg.tabCalls.values()].map((n, i) => `${i + 1}枚目 ${n} 回`).join('・')}`);
  L.push('');
  L.push(`■ いま返っていない OFZA の問い合わせ（${dbg.inflight.size} 件）`);
  const inf = [...dbg.inflight.values()].sort((a, b) => a.t - b.t);
  if (!inf.length) L.push('  なし');
  for (const c of inf) L.push(`  #${c.id} ${c.kind}「${mask(c.q)}」 ${c.started ? `応答待ち ${sec(now - c.started)} 秒` : `順番待ち ${sec(now - c.t)} 秒`}${c.tag != null ? `（No.${c.tag + 1}）` : ''}`);
  L.push('');
  // 種類ごと
  const by = new Map();
  for (const c of dbg.calls) { const k = by.get(c.kind) || {n: 0, ms: 0, max: 0, wait: 0, err: 0}; k.n++; k.ms += c.ms; k.wait += c.wait; k.max = Math.max(k.max, c.ms); if (c.err) k.err++; by.set(c.kind, k); }
  L.push(`■ 問い合わせの種類ごと（記録 ${dbg.calls.length} 回${dbg.dropped ? `・古い ${dbg.dropped} 回は省略` : ''}）`);
  for (const [k, v] of [...by].sort((a, b) => b[1].ms - a[1].ms)) L.push(`  ${k}：${v.n} 回・応答 平均 ${sec(v.ms / v.n)} 秒（最長 ${sec(v.max)} 秒）・順番待ち 平均 ${sec(v.wait / v.n)} 秒${v.err ? `・失敗 ${v.err} 回` : ''}`);
  // 時間帯ごと（1分ごと）
  const mins = new Map();
  for (const c of dbg.calls) { const m = Math.floor((c.t - dbg.t0) / 60000); const k = mins.get(m) || {n: 0, ms: 0, err: 0}; k.n++; k.ms += c.ms; if (c.err) k.err++; mins.set(m, k); }
  if (mins.size) {
    L.push(''); L.push('■ 1分ごとの問い合わせ（回数・応答の平均）');
    for (const [m, v] of [...mins].sort((a, b) => a[0] - b[0])) L.push(`  ${String(m).padStart(3)} 分目：${v.n} 回・平均 ${sec(v.ms / v.n)} 秒${v.err ? `・失敗 ${v.err} 回` : ''}`);
  }
  L.push(''); L.push('■ 応答が遅かった問い合わせ（上位 20）');
  for (const c of [...dbg.calls].sort((a, b) => b.ms - a.ms).slice(0, 20)) L.push(`  #${c.id} ${rel(c.t)} ${c.kind}「${mask(c.q)}」 応答 ${sec(c.ms)} 秒・順番待ち ${sec(c.wait)} 秒・${c.st || ''}${c.err ? ` ${c.err}` : ''}${c.tag != null ? `（No.${c.tag + 1}）` : ''}`);
  // 会社ごと
  const comp = [...dbg.companies.values()];
  if (comp.length) {
    const agg = new Map();
    for (const c of dbg.calls) if (c.tag != null) { const a = agg.get(c.tag) || {n: 0, ms: 0, wait: 0}; a.n++; a.ms += c.ms; a.wait += c.wait; agg.set(c.tag, a); }
    const done = comp.filter(c => c.t1);
    L.push(''); L.push(`■ 会社ごと（終わった ${done.length} 社のうち時間のかかった順に上位 30。OFZA の時間は問い合わせの合計で、同時に進むため所要時間より長くなることがあります）`);
    for (const c of done.sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0)).slice(0, 30)) {
      const a = agg.get(c.tag) || {n: 0, ms: 0, wait: 0};
      L.push(`  No.${c.tag + 1} ${mask(c.name)}：所要 ${sec(c.t1 - c.t0)} 秒・OFZA ${a.n} 回（応答 合計 ${sec(a.ms)} 秒・順番待ち 合計 ${sec(a.wait)} 秒）・サイト ${sec(c.siteMs)} 秒${c.render ? '（見えないタブ）' : ''}・サイト待ち ${sec(c.siteWaitMs)} 秒・結果 ${c.result}`);
    }
    const running = comp.filter(c => c.t0 && !c.t1);
    if (running.length) { L.push(`  調べている途中：${running.map(c => `No.${c.tag + 1}（${sec(now - c.t0)} 秒）`).join('、')}`); }
  }
  if (dbg.gate.length) { L.push(''); L.push('■ 同時の問い合わせ数の変化'); for (const g of dbg.gate.slice(-60)) L.push(`  ${rel(g.t)} ${g.from} → ${g.to} 本（${g.why}）`); }
  if (dbg.events.length) { L.push(''); L.push('■ 出来事（タブの取り直し・時間切れ・エラーなど。新しい 80 件）'); for (const e of dbg.events.slice(-80)) L.push(`  ${rel(e.t)} [${e.kind}] ${opts.mask ? dbgMaskMsg(e.msg) : e.msg}${e.tag != null ? `（No.${e.tag + 1}）` : ''}`); }
  return L.join('\n');
}
// 会社ごとの記録をとるための、同じ OFZA の窓口に「何社目か」の札を付けたもの（中身は元と共有）
function dbgTagged(ofza, tag) {
  return new Proxy(ofza, {
    get(t, k) { return k === 'dbgTag' ? tag : t[k]; },
    set(t, k, v) { t[k] = v; return true; },
  });
}

// 読むだけの問い合わせか（やり直し・時間切れの対象）
function readOnlyCall(s, method, path) {
  return method === 'GET' || /^\/api\/(search-customer|customers-in-contact\/search)/.test(path) || !!(s.todo_api && method === s.todo_api.method && !/^\/api\/customers$/.test(path) && method !== 'PUT');
}
// 時間の内訳を測る（v1.5.14）：OFZA の順番待ち・応答、公式サイトの読み込み、見えないタブ
const perf = {invN: 0, cacheN: 0, cutN: 0, maxLimit: 0, ofzaN: 0, ofzaMs: 0, ofzaMax: 0, waitMs: 0, ofzaErr: 0, slowN: 0, timeoutN: 0, siteN: 0, siteMs: 0, renderN: 0, renderMs: 0, renderWaitMs: 0, siteWaitMs: 0, siteWaitN: 0};
function perfReset(s, keep) { for (const k of Object.keys(perf)) perf[k] = 0; if (s) { ofzaGateStart(s, keep); perf.gapMs = Math.max(0, s.ofza_min_gap_ms ?? 150); } }
function perfSummary() {
  const sec = (ms) => (ms / 1000).toFixed(1);
  const parts = [];
  if (perf.ofzaN) parts.push(`OFZA の応答 平均 ${sec(perf.ofzaMs / perf.ofzaN)} 秒（最長 ${sec(perf.ofzaMax)} 秒・${perf.ofzaN} 回${perf.invN ? `・1社あたり ${(perf.ofzaN / perf.invN).toFixed(1)} 回` : ''}${perf.cacheN ? `・同じ問い合わせを省いた ${perf.cacheN} 回` : ''}${perf.mirrorSkip ? `・写しで省いた ${perf.mirrorSkip} 回` : ''}${perf.timeoutN ? `・時間切れ ${perf.timeoutN} 回` : ''}${perf.ofzaErr ? `・一時エラー ${perf.ofzaErr} 回` : ''}）・順番待ち 平均 ${sec(perf.waitMs / perf.ofzaN)} 秒・同時の問い合わせ ${ofzaGate.auto ? `いま ${ofzaGate.limit} 本（自動・上限 ${ofzaGate.cap} 本）` : `${ofzaGate.limit} 本`}${ofzaGate.proto ? `・通信 ${protoLabel(ofzaGate.proto)}${/^http\/1/i.test(ofzaGate.proto) ? '（同時は 6 本まで）' : ''}` : ''}${perf.tabsUsed > 1 ? `・OFZA のタブ ${perf.tabsUsed} 枚` : ''}`);
  if (perf.siteN) parts.push(`サイトの読み込み 平均 ${sec(perf.siteMs / perf.siteN)} 秒`);
  if (perf.renderN) parts.push(`見えないタブ 平均 ${sec(perf.renderMs / perf.renderN)} 秒（順番待ち 平均 ${sec(perf.renderWaitMs / perf.renderN)} 秒）`);
  if (perf.siteWaitN) parts.push(`OFZA の検索がサイトを待った時間 平均 ${sec(perf.siteWaitMs / perf.siteWaitN)} 秒`);
  return parts.join('／');
}
// いちばん時間を取っているところ（画面に一言で出す）
function perfHint() {
  if (!perf.ofzaN) return '';
  const resp = perf.ofzaMs / perf.ofzaN, wait = perf.waitMs / perf.ofzaN;
  const siteWait = perf.siteWaitN ? perf.siteWaitMs / perf.siteWaitN : 0;
  if (wait >= 5000 && /^http\/1/i.test(ofzaGate.proto || '') && ofzaGate.limit >= ofzaGate.cap) return `OFZA との通信が HTTP/1.1 のため、ブラウザーの決まりで同時は ${H1_MAX} 本までです（タブを増やしても変わりません）。速くするには、問い合わせの回数を減らすか、OFZA 側の応答が速くなる必要があります`;
  if (wait >= 5000 && resp < 3000 && ofzaGate.auto && ofzaGate.limit < ofzaGate.cap) return `順番待ちが長いため、同時の問い合わせを自動で増やして試しています（いま ${ofzaGate.limit} 本。増やして速くならなければ戻します）`;
  if (resp >= 3000) return 'OFZA の応答が遅くなっています（OFZA 側の混雑の可能性。同時の問い合わせを増やすと、かえって遅くなることがあります）';
  if (wait >= 2000 && resp < 1500) {
    // 応答が速いのに待つ：間隔（1回ごとの最短の間）と同時の数のどちらで止まっているか
    const gap = Math.max(1, perf.gapMs || 150);
    if (resp / Math.max(1, ofzaGate.limit) < gap) return `OFZA の応答は速いので、設定の「問い合わせの間隔」（いま ${gap} ミリ秒）を短くすると速くなる見込みです`;
    return ofzaGate.auto && ofzaGate.limit < ofzaGate.cap ? 'OFZA の応答は速いので、同時の問い合わせを自動で増やしています' : 'OFZA の応答は速いので、設定の「同時の問い合わせの上限」を上げると速くなる見込みです';
  }
  if (siteWait >= 5000) return '公式サイトの読み込み待ちが長くなっています';
  return '';
}
async function ofzaAcquire(s) {
  const gap = Math.max(0, s.ofza_min_gap_ms ?? 150);
  for (;;) {
    const maxIn = ofzaGate.limit || Math.max(1, s.ofza_max_inflight || 4);
    const now = Date.now();
    if (ofzaGate.active < maxIn && now - ofzaGate.last >= gap) { ofzaGate.active++; ofzaGate.last = now; return; }
    await sleep(Math.max(10, gap - (now - ofzaGate.last)));
  }
}
const ofzaRelease = () => { ofzaGate.active = Math.max(0, ofzaGate.active - 1); };
// n 件を、同時に最大 k 件ずつ処理する（stop() が true になったら新しく始めない）
async function mapPool(k, n, worker, stop) {
  let next = 0;
  const run = async () => { for (;;) { if (stop && stop()) return; const i = next++; if (i >= n) return; await worker(i); } };
  await Promise.all(Array.from({length: Math.max(1, Math.min(k, n))}, run));
}
// 仮の番号：「000」＋8桁（11桁）。本物の電話番号は 00 で始まらないので、実在の番号とぶつからない
// 仮の番号は、電話番号として検索・突き合わせ・重複の確認に使わない（v1.5.1 の 00000000000 も仮の番号として扱う）
const isDummyPhone = (v) => /^000\d{7,8}$/.test(String(v || '').normalize('NFKC').replace(/\D/g, ''));
function makeDummyPhone() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return '000' + String(a[0] % 100000000).padStart(8, '0');
}
const HISTORY_KEYS = ['sent', 'screen', 'meeting', 'inquiry'];
const FIXED_COL_KEYS = ['company', 'url', 'phone', 'caseId', 'bm', 'af', 'status', 'at', 'target'];

async function loadSettings() {
  const r = await chrome.storage.local.get('settings');
  const st = {...DEFAULT_SETTINGS, ...(r.settings || {})};
  st.fixed_cols = {...DEFAULT_SETTINGS.fixed_cols, ...((r.settings && r.settings.fixed_cols) || {})};
  st.fixed_expect = {...DEFAULT_SETTINGS.fixed_expect, ...((r.settings && r.settings.fixed_expect) || {})};
  // v1.3.5：代表者名は省略せず検索する（OFZA に代表者名が登録されていなくても問題ない）を既定にする
  if (!st.settings_rev || st.settings_rev < 2) { st.rep_search = 'search'; st.settings_rev = 2; }
  // v1.5.11：前の初期値のままなら、新しい初期値に切り替える（同時に調べる社数 3 → 6、見えないタブ 3 → 2）
  // v1.5.28：初期設定の変更（前の初期値のまま・空のときだけ新しい初期値にする。自分で変えた値はそのまま）
  if (st.settings_rev < 6) {
    if (!st.affiliation) st.affiliation = DEFAULT_SETTINGS.affiliation;
    if (st.sent_keywords === '送付済,送信済,追撃済') st.sent_keywords = DEFAULT_SETTINGS.sent_keywords;
    if (!st.gas_spreadsheet) st.gas_spreadsheet = DEFAULT_SETTINGS.gas_spreadsheet;
  }
  // v1.5.30：ウェブアプリの URL が空か、URL でない値（スクリプト ID など）のときは、初期値の URL と合言葉にする（正しい URL を自分で入れている人はそのまま）
  if (st.settings_rev < 7 && (!st.gas_url || gasUrlProblem(normalizeGasUrl(st.gas_url)))) { st.gas_url = DEFAULT_SETTINGS.gas_url; st.gas_token = DEFAULT_SETTINGS.gas_token; }
  st.gas_url = normalizeGasUrl(st.gas_url);
  if (st.settings_rev < 5) { if (st.ofza_inflight_cap === 8) st.ofza_inflight_cap = 10; }
  if (st.settings_rev < 4) { if (st.ofza_timeout_sec === 25) st.ofza_timeout_sec = 45; }
  if (st.settings_rev < 3) { if (st.parallel_companies === 3) st.parallel_companies = 6; if (st.render_parallel === 3) st.render_parallel = 1; st.settings_rev = 3; }
  renderMax = Math.min(4, Math.max(1, parseInt(st.render_parallel, 10) || DEFAULT_SETTINGS.render_parallel));
  return st;
}
async function saveSettings(s) {
  const clean = {...DEFAULT_SETTINGS, ...s};
  clean.ofza_base = String(clean.ofza_base || '').trim().replace(/\/+$/, '');
  clean.resend_value = Math.max(0, parseInt(clean.resend_value, 10) || 0);
  clean.resend_unit = clean.resend_unit === 'day' ? 'day' : 'month';
  delete clean.resend_days;
  clean.workspace_id = parseInt(clean.workspace_id, 10) || DEFAULT_SETTINGS.workspace_id;
  clean.group_id = parseInt(clean.group_id, 10) || DEFAULT_SETTINGS.group_id;
  clean.create_missing = !!clean.create_missing;
  clean.gas_url = normalizeGasUrl(clean.gas_url);
  clean.gas_token = String(clean.gas_token || '').trim();
  clean.gas_spreadsheet = String(clean.gas_spreadsheet || '').trim();
  clean.write_cols_off = Array.isArray(clean.write_cols_off) ? clean.write_cols_off.map(String) : [];
  clean.record_field = String(clean.record_field || '').trim();
  clean.record_text = String(clean.record_text || '').replace(/[\r\n]+/g, ' ').trim() || DEFAULT_SETTINGS.record_text;
  clean.phone_only_record = !!clean.phone_only_record;
  clean.moved_phone_update = clean.moved_phone_update !== false;
  clean.phone_all_site = clean.phone_all_site !== false;
  clean.rep_search = clean.rep_search === 'off' ? 'off' : 'search';
  clean.settings_rev = 7;   // v1.5.11：保存した値は利用者が選んだ値（読み込み時に初期値の切り替えをしない）
  clean.sent_keywords = String(clean.sent_keywords ?? DEFAULT_SETTINGS.sent_keywords).split(/[,、，\n]+/).map(t => t.trim()).filter(Boolean).join(',');
  delete clean.record_date;   // 書き込む日付はその場で選ぶもの（保存しない）
  if (!DATE_FORMATS[clean.record_date_format]) clean.record_date_format = DEFAULT_SETTINGS.record_date_format;
  clean.detail_url_template = String(clean.detail_url_template || '').trim();
  if (clean.detail_url_template && !clean.detail_url_template.includes('{id}')) clean.detail_url_template = '';
  clean.fixed_mode = !!clean.fixed_mode;
  clean.fixed_spreadsheet = String(clean.fixed_spreadsheet || '').trim();
  clean.fixed_sheet = String(clean.fixed_sheet || '').trim();
  clean.fixed_header_row = Math.max(1, parseInt(clean.fixed_header_row, 10) || DEFAULT_SETTINGS.fixed_header_row);
  clean.fixed_data_row = Math.max(clean.fixed_header_row + 1, parseInt(clean.fixed_data_row, 10) || clean.fixed_header_row + 1);
  const fc = {...DEFAULT_SETTINGS.fixed_cols, ...(clean.fixed_cols || {})};
  for (const k of FIXED_COL_KEYS) { const v = String(fc[k] || '').trim().toUpperCase(); fc[k] = /^[A-Z]{1,3}$/.test(v) ? v : DEFAULT_SETTINGS.fixed_cols[k]; }
  clean.fixed_cols = fc;
  const fe = {...DEFAULT_SETTINGS.fixed_expect, ...(clean.fixed_expect || {})};
  for (const k of Object.keys(DEFAULT_SETTINGS.fixed_expect)) fe[k] = String(fe[k] || '').trim() || DEFAULT_SETTINGS.fixed_expect[k];
  clean.fixed_expect = fe;
  clean.poll_enabled = !!clean.poll_enabled;
  clean.poll_minutes = Math.min(1440, Math.max(1, parseInt(clean.poll_minutes, 10) || DEFAULT_SETTINGS.poll_minutes));
  for (const k of ['screen_keywords', 'meeting_keywords']) clean[k] = String(clean[k] ?? DEFAULT_SETTINGS[k]).split(/[,、，\n]+/).map(t => t.trim()).filter(Boolean).join(',');
  for (const k of ['meeting', 'screen', 'inquiry']) {
    const v = parseInt(clean[k + '_period_value'], 10);
    clean[k + '_period_value'] = Number.isFinite(v) ? Math.min(3650, Math.max(0, v)) : DEFAULT_SETTINGS[k + '_period_value'];
    clean[k + '_period_unit'] = clean[k + '_period_unit'] === 'day' ? 'day' : 'month';
  }
  delete clean.history_months;
  const hf = clean.history_fields;
  clean.history_fields = hf && typeof hf === 'object' ? Object.fromEntries(HISTORY_KEYS.map(k => [k, Array.isArray(hf[k]) ? hf[k].map(String).filter(Boolean) : []])) : null;
  clean.inquiry_keywords = String(clean.inquiry_keywords ?? DEFAULT_SETTINGS.inquiry_keywords).split(/[,、，\n]+/).map(t => t.trim()).filter(Boolean).join(',');
  clean.no_phone_create = !!clean.no_phone_create;
  clean.mirror_enabled = !!clean.mirror_enabled;
  clean.mirror_nav_id = String(clean.mirror_nav_id || '').trim();
  clean.portal_skip_with_phone = !!clean.portal_skip_with_phone;
  const iv = (k, lo, hi) => { const v = parseInt(clean[k], 10); clean[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : DEFAULT_SETTINGS[k]; };
  iv('parallel_companies', 1, 10);
  iv('site_parallel', 1, 12);
  iv('record_parallel', 1, 6);
  iv('same_ratio', 20, 90);
  iv('ofza_tabs', 1, 4);
  iv('ofza_timeout_sec', 5, 120);
  iv('ofza_inflight_cap', 1, 16);
  clean.ofza_auto_inflight = clean.ofza_auto_inflight !== false; iv('ofza_max_inflight', 1, 8); iv('ofza_min_gap_ms', 0, 2000); iv('render_parallel', 1, 4);
  renderMax = clean.render_parallel;
  delete clean.dummy_phone;
  const ta = clean.todo_api;
  clean.todo_api = ta && typeof ta === 'object' && /^(GET|POST)$/.test(ta.method) && typeof ta.url === 'string' && (ta.url.includes('{id}') || String(ta.body || '').includes('{id}')) ? {method: ta.method, url: ta.url, body: String(ta.body || ''), dateKey: String(ta.dateKey || ''), learned: ta.learned || ''} : null;
  await chrome.storage.local.set({settings: clean});
  return clean;
}
function settingsProblems(s, forRecord) {
  const p = [];
  if (!/^https?:\/\/[^/]+/.test(s.ofza_base)) p.push('OFZA のアドレスを入力してください');
  if (forRecord && !recordField(s)) p.push('送付記録を書く欄を選んでください');
  if (forRecord && !String(s.record_text || '').includes('{日付}')) p.push('書き込む内容に {日付} を入れてください（同じ日に二重に書かないための目印になります）');
  return p;
}
const recordField = (s) => s.record_field || AFFILIATIONS[s.affiliation] || '';

// ------------------------------------------------------------------ 文字・日付
const digits = (s) => String(s || '').normalize('NFKC').replace(/\D/g, '');
const pad = (n) => String(n).padStart(2, '0');
function todaySlash(d = new Date()) { return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`; }
function parseDate(s) {
  const m = String(s || '').normalize('NFKC').match(/(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  if (isNaN(d) || d.getMonth() !== +m[2] - 1) return null;
  return d;
}
// {日付} の書き方。re は書いた行を読み戻すための形（y＝年 m＝月 d＝日 の順に取り出す）
const DATE_FORMATS = {
  'yyyy/mm/dd': {label: '2026/11/16', f: (d) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`, re: '(\\d{4})/(\\d{1,2})/(\\d{1,2})', order: 'ymd'},
  'yy/mm/dd':   {label: '26/11/16',   f: (d) => `${pad(d.getFullYear() % 100)}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`, re: '(\\d{2})/(\\d{1,2})/(\\d{1,2})', order: 'ymd'},
  'mm/dd':      {label: '11/16',      f: (d) => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`, re: '(\\d{1,2})/(\\d{1,2})', order: 'md'},
  'm/d':        {label: '11/6（0を付けない）', f: (d) => `${d.getMonth() + 1}/${d.getDate()}`, re: '(\\d{1,2})/(\\d{1,2})', order: 'md'},
  'yyyy-mm-dd': {label: '2026-11-16', f: (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, re: '(\\d{4})-(\\d{1,2})-(\\d{1,2})', order: 'ymd'},
  'yyyy年m月d日': {label: '2026年11月16日', f: (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`, re: '(\\d{4})年(\\d{1,2})月(\\d{1,2})日', order: 'ymd'},
  'm月d日':     {label: '11月16日',   f: (d) => `${d.getMonth() + 1}月${d.getDate()}日`, re: '(\\d{1,2})月(\\d{1,2})日', order: 'md'},
  'yyyymmdd':   {label: '20261116',   f: (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`, re: '(\\d{4})(\\d{2})(\\d{2})', order: 'ymd'},
};
const formatDate = (d, fmt) => (DATE_FORMATS[fmt] || DATE_FORMATS['yyyy/mm/dd']).f(d);
const recordLine = (date, tpl, fmt) => String(tpl || '{日付} リスト送付済み').split('{日付}').join(formatDate(date, fmt));
// 年が書かれていない日付は、今日以前でいちばん近い日とみなす
function dateFromParts(fmt, a, b, c, now = new Date()) {
  const def = DATE_FORMATS[fmt];
  let y, m, d;
  if (def.order === 'ymd') { y = +a; m = +b; d = +c; if (y < 100) y += 2000; }
  else { m = +a; d = +b; y = now.getFullYear(); if (new Date(y, m - 1, d) > now) y -= 1; }
  const dt = new Date(y, m - 1, d);
  return (isNaN(dt) || dt.getMonth() !== m - 1) ? null : dt;
}
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 書く内容の形（{日付} 以外の部分の空白は多少ずれても可）に合う行を探し、日付を返す
function findTemplateDates(text, tpl, fmt, now = new Date()) {
  const def = DATE_FORMATS[fmt]; const t = String(tpl || '');
  if (!def || !t.includes('{日付}')) return [];
  const src = t.split('{日付}').map(part => part.trim().split(/\s+/).filter(Boolean).map(escRe).join('\\s*')).join('\\s*' + def.re + '\\s*');
  const out = [];
  for (const m of String(text || '').normalize('NFKC').matchAll(new RegExp(src, 'g'))) {
    const dt = dateFromParts(fmt, m[1], m[2], m[3], now);
    if (dt) out.push(dt);
  }
  return out;
}
// 備考の各行から「日付＋送付済みを表す言葉」の行を探す（人が手で書いた行の書きぶりの違いにも対応）
function findSentLines(text, keywords, now = new Date()) {
  const kws = String(keywords || '').split(',').map(k => k.trim().normalize('NFKC')).filter(Boolean);
  if (!kws.length) return [];
  const pats = [
    ['ymd', /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/], ['ymd', /(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/],
    ['ymd', /(?<!\d)(\d{2})[\/.](\d{1,2})[\/.](\d{1,2})(?!\d)/], ['md', /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日/],
    ['md', /(?<![\d\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/], ['ymd', /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/],
  ];
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.normalize('NFKC');
    if (!kws.some(k => line.includes(k))) continue;
    for (const [order, re] of pats) {
      const m = line.match(re);
      if (!m) continue;
      const dt = dateFromParts(order === 'ymd' ? 'yyyy/mm/dd' : 'mm/dd', m[1], m[2], m[3], now);
      if (dt) { out.push({date: dt, line: raw.trim()}); break; }
    }
  }
  return out;
}
// 内容に日付がそのまま書かれていたら {日付} に置き換え、その書き方を返す
function templatizeDate(text) {
  const t = String(text || '');
  if (t.includes('{日付}')) return null;
  const tries = [
    ['yyyy年m月d日', /\d{4}年\d{1,2}月\d{1,2}日/], ['m月d日', /\d{1,2}月\d{1,2}日/],
    ['yyyy/mm/dd', /\d{4}\/\d{1,2}\/\d{1,2}/], ['yyyy-mm-dd', /\d{4}-\d{1,2}-\d{1,2}/],
    ['yy/mm/dd', /\d{2}\/\d{1,2}\/\d{1,2}/], ['yyyymmdd', /\b20\d{6}\b/],
    ['mm/dd', /\b\d{2}\/\d{2}\b/], ['m/d', /\b\d{1,2}\/\d{1,2}\b/],
  ];
  for (const [fmt, re] of tries) { const m = t.match(re); if (m) return {fmt, text: t.replace(m[0], '{日付}')}; }
  return null;
}

// 送付済みとみなす期間（基準日から さかのぼって N か月／N 日）
const periodLabel = (s) => `${s.resend_value}${s.resend_unit === 'day' ? '日' : 'か月'}`;
function periodStart(s, base = new Date()) {
  const n = Number(s.resend_value) || 0;
  if (!n) return null;
  const b = new Date(base); b.setHours(0, 0, 0, 0);
  if (s.resend_unit === 'day') return b.getTime() - n * 86400000;
  const y = b.getFullYear(), m = b.getMonth() - n;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(b.getDate(), last)).getTime();
}

// ------------------------------------------------------------------ 一覧の読み取り
// 1行に1社。タブ・カンマ区切り（Excel・スプレッドシートのコピー）や空白区切りに対応。
// 電話番号・URL・日付を見分け、残りを会社名とする
// 会社名の欄の末尾に「姓 名」の代表者名が付いている場合だけ分ける（例「大井建設株式会社 大井 慎一郎」）
// 前の部分に法人格かカッコがあるときに限る（「肉料理 ほの火」のような店名は分けない）
const tidy = (s) => String(s || '').replace(/^[\s　]+|[\s　]+$/g, '').replace(/[ \t]+/g, ' ');
function splitRep(text) {
  const t = tidy(text);
  const m = t.match(/^(.*\S)[\s　]+([一-龯々ヶ]{1,4})[\s　]+([一-龯々ぁ-んァ-ヶー]{1,5})$/);
  // v1.5.28：「医療法人　西尾会　西尾歯科」のように、前が法人格だけ・後ろが「○○会」「○○歯科」などの名前のときは分けない
  const shopLike = (v) => /(会|団|科|院|所|局|店|堂|室|館|園|部|センター|クリニック|デンタル|オフィス|ファミリー)$/.test(v);
  if (m && (new RegExp(LEGAL).test(m[1]) || /[（(）)]/.test(m[1])) && !legalOnly(m[1]) && !shopLike(m[2]) && !shopLike(m[3])) return {company: m[1].trim(), rep: `${m[2]} ${m[3]}`};
  return {company: t, rep: ''};
}
// 人の名前らしいか（「姓 名」、または法人格のある会社名の隣の 2〜5 文字の漢字・かな）
const SHOP_END = /(店|屋|院|堂|社|館|亭|会|所|園|室|舎|房|庵|家|処|坊|苑|ク|ン|ス|ム|ト|ル)$/;
function looksLikePerson(v, companyHasLegal) {
  const t = cleanName(v);
  if (/^[一-龯々ヶ]{1,4}\s[一-龯々ぁ-んァ-ヶー]{1,5}$/.test(t)) return true;
  return companyHasLegal && /^[一-龯々ヶ]{2,5}$/.test(t) && !SHOP_END.test(t);
}
function parseList(text) {
  const items = [], skipped = [];
  const lines = String(text || '').split(/\r?\n/);
  const first = lines.find(l => l.trim());
  if (first && /\t/.test(first)) {
    const head = first.split('\t').map(h => h.trim());
    const cols = detectColumns(head);
    const known = ['company', 'phone', 'url', 'yago', 'rep'].filter(k => cols[k] >= 0).length;
    if (known >= 2 && !digits(first).length) {
      for (const raw of lines.slice(lines.indexOf(first) + 1)) {
        if (!raw.trim()) continue;
        const c = raw.split('\t');
        const g = (k) => (cols[k] >= 0 ? String(c[cols[k]] || '').trim() : '');
        const it = {company: g('company'), yago: g('yago'), rep: g('rep'), phone: g('phone'), url: g('url'), date: '', line: raw};
        if (it.rep && nospace(it.company).endsWith(nospace(it.rep)) && nospace(it.company) !== nospace(it.rep)) it.company = tidy(it.company).replace(new RegExp('[\\s　]*' + cleanName(it.rep).split(' ').map(escRe).join('[\\s　]*') + '$'), '').trim();
        if (!it.rep) { const sp = splitRep(it.company); it.company = sp.company; it.rep = sp.rep; }
        if (it.url && !/^https?:\/\//i.test(it.url)) it.url = 'https://' + it.url;
        if (cols.date >= 0 && parseDate(g('date'))) it.date = todaySlash(parseDate(g('date')));
        if (!it.company && !it.yago && !it.phone && !it.url) { skipped.push(raw); continue; }
        items.push(it);
      }
      return {items, skipped, header: head};
    }
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.includes('\t') ? line.split('\t') : line.includes(',') ? line.split(',') : line.split(/[ 　]+/);
    const it = {company: '', yago: '', rep: '', phone: '', url: '', date: '', line: raw};
    const rest = [];
    for (let p of parts) {
      p = p.trim().replace(/^"|"$/g, '');
      if (!p) continue;
      const n = p.normalize('NFKC');
      if (!it.url && /^(https?:\/\/|www\.)\S+$/i.test(n)) { it.url = /^https?:/i.test(n) ? n : 'https://' + n; continue; }
      if (!it.date && parseDate(n) && /^\s*\d{4}\s*[\/\-.年]/.test(n) && digits(n).length <= 8) { it.date = todaySlash(parseDate(n)); continue; }
      if (!it.phone && /^[+()\d\s\-ー－‐]+$/.test(n) && digits(n).length >= 9 && digits(n).length <= 13) { it.phone = n.trim(); continue; }
      if (!it.url && /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+(\/\S*)?$/i.test(n)) { it.url = 'https://' + n; continue; }
      rest.push(p);
    }
    if (line.includes('\t') && rest.length >= 2) {
      // 見出しなしのタブ区切り：1つ目＝会社名、2つ目＝人の名前らしければ代表者、そうでなければ屋号
      const legal = new RegExp(LEGAL).test(rest[0]);
      it.company = tidy(rest[0]);
      const others = rest.slice(1).map(tidy).filter(Boolean);
      const pi = others.findIndex(o => looksLikePerson(o, legal));
      if (pi >= 0) it.rep = others.splice(pi, 1)[0];
      it.yago = others.join(' ');
    } else it.company = rest.join(' ').trim();
    if (!it.rep) { const sp = splitRep(it.company); it.company = sp.company; it.rep = sp.rep; }
    const headerWords = (it.company.match(/会社名|社名|企業名|電話番号|電話|tel|url|住所|担当/gi) || []).length;
    if (!it.phone && headerWords >= 1 && it.company.replace(/会社名|社名|企業名|電話番号|電話|tel|url|住所|担当者?|no\.?|[\s\d]/gi, '') === '') continue;  // 見出し行
    if (!it.phone && !it.company && !it.url) { skipped.push(raw); continue; }
    items.push(it);
  }
  return {items, skipped};
}

// ------------------------------------------------------------------ 列分け（スプレッドシートからのコピー・シートの読み込み共通）
const FIELD_DEFS = [['ignore', '使わない'], ['company', '会社名'], ['yago', '屋号・店名'], ['rep', '代表者'], ['phone', '電話番号'], ['url', 'URL'], ['url2', 'URL2'], ['lp', 'LP'], ['date', '送付日'], ['address', '住所（同一性確認の補助）']];
// タブ区切りの文字を表に分ける。スプレッドシートからのコピーで、改行を含むセルは "…" で囲まれるのでそれも扱う
function parseTSV(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n');
  const rows = []; let row = [], cell = '', i = 0, quoted = false, atStart = true;
  while (i < t.length) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (ch === '"' && (t[i + 1] === '\t' || t[i + 1] === '\n' || i + 1 === t.length)) { quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (atStart && ch === '"') { quoted = true; atStart = false; i++; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; atStart = true; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; atStart = true; i++; continue; }
    cell += ch; atStart = false; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}
const isUrlCell = (v) => { const n = String(v || '').trim().normalize('NFKC'); return /^(https?:\/\/|www\.)\S+$/i.test(n) || /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+(\/\S*)?$/i.test(n); };
const isPhoneCell = (v) => { const n = String(v || '').normalize('NFKC').replace(/[（(].*?[）)]/g, '').trim(); return /^[+()\d\s\-ー－‐]+$/.test(n) && digits(n).length >= 9 && digits(n).length <= 13; };
const isDateCell = (v) => { const n = String(v || '').normalize('NFKC').trim(); return !!parseDate(n) && /^\d{2,4}\s*[\/\-.年]\s*\d{1,2}/.test(n) && digits(n).length <= 8; };
const PREF = '(北海道|東京都|京都府|大阪府|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)';
const isAddressCell = (v) => { const n = String(v || '').normalize('NFKC').trim(); return /〒?\s?\d{3}-\d{4}/.test(n) || new RegExp('^\\s*(〒?\\s?\\d{3}-?\\d{4}\\s*)?' + PREF).test(n) || /^[^\s]{1,6}[市区郡][^\s]{1,10}[町村丁目番地]/.test(n); };
const isEmailCell = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
// 見出しの言葉から列の意味を決める（分からなければ null。役割ではない列と分かれば 'ignore'）
function headerField(h) {
  const t = String(h || '').normalize('NFKC').replace(/\s/g, '');
  if (!t) return null;
  if (/^(住所|所在地|所在|本社所在地|店舗住所)/.test(t)) return 'address';
  if (/^(no\.?|番号|#|連番|メール|e-?mail|mail|業種|業態|ジャンル|メモ|備考|担当|担当者|ステータス|結果|判定|郵便番号|〒)$|^ofza|^サイトから読んだ|fax/i.test(t)) return 'ignore';
  if (/^(代表者|代表者名|代表|代表取締役|オーナー)$/.test(t)) return 'rep';
  if (/^(屋号|店舗名|店名|事業所名|医院名|事務所名|サロン名|施設名)/.test(t)) return 'yago';
  if (/^(会社名|社名|企業名|法人名|会社|名称|顧客名|取引先名?)/.test(t)) return 'company';
  if (/fax/i.test(t)) return null;
  if (/電話|^tel|phone|携帯/i.test(t)) return 'phone';
  // v1.5.13：LP・2つ目の URL（問い合わせフォームなど）
  if (/^lp|ランディング|^(売却|査定)?lp(url)?$/i.test(t) || /lp(url|のurl|ページ)?$/i.test(t)) return 'lp';
  if (/^(url|hp|ホームページ|サイト)[2２②]$|^(第?2|２|②)(つ目の)?url|フォーム|問い?合わ?せ(先)?(url|ページ)?$/i.test(t)) return 'url2';
  if (/url|ホームページ|^hp$|サイト|webサイト|リンク|gmap|マップ/i.test(t)) return 'url';
  if (/送付日|送信日|送付した日|日付/.test(t)) return 'date';
  return null;
}
// 列ごとの意味を推測する。見出しがあれば見出し、無ければ中身（URL・電話番号・日付・人名の割合）で決める
// 何の列か分からない文字の列は「使わない」にする（勝手に会社名へまとめない）
function guessMapping(grid, forceHeader) {
  const width = Math.max(0, ...grid.map(r => r.length));
  const first = grid[0] || [];
  const headerHits = first.filter(h => headerField(h)).length;
  const firstLooksData = first.some(c => isUrlCell(c) || isPhoneCell(c) || isEmailCell(c));
  const hasHeader = forceHeader === undefined ? (headerHits >= 1 && !firstLooksData) : !!forceHeader;
  const body = (hasHeader ? grid.slice(1) : grid).slice(0, 80);
  const map = new Array(width).fill('ignore');
  const decided = new Array(width).fill(false);
  const used = new Set();
  const take = (i, f) => { decided[i] = true; if (f === 'ignore') return; if (!used.has(f)) { map[i] = f; used.add(f); } };
  // 1) 見出しから
  if (hasHeader) first.forEach((h, i) => { const f = headerField(h); if (f) take(i, f); });
  // 2) 見出しが無い・分からない列は、列全体の中身の傾向から（1セルずつ会社名へ寄せない）
  const cellsOf = (i) => body.map(r => r[i]).filter(c => String(c || '').trim());
  const ratio = (i, test) => { const cells = cellsOf(i); return cells.length ? cells.filter(test).length / cells.length : 0; };
  const isSeq = (i) => { const c = cellsOf(i); return c.length >= 2 && c.every(v => /^\d{1,6}$/.test(String(v).trim())); };
  for (let i = 0; i < width; i++) {
    if (decided[i]) continue;
    if (!cellsOf(i).length) { decided[i] = true; continue; }
    // URL の列が2つ以上あれば、2つ目を URL2、3つ目を LP にする（見出しで決まった役割は使わない）
    if (ratio(i, isUrlCell) >= 0.5) take(i, ['url', 'url2', 'lp'].find(f => !used.has(f)) || 'ignore');
    else if (ratio(i, isEmailCell) >= 0.5) take(i, 'ignore');
    else if (ratio(i, isPhoneCell) >= 0.5) take(i, 'phone');
    else if (ratio(i, isDateCell) >= 0.5) take(i, 'date');
    else if (ratio(i, isAddressCell) >= 0.5) take(i, 'address');
    else if (isSeq(i)) take(i, 'ignore');
  }
  // 3) 残りの文字の列：最初の1列を会社名、法人格のある会社名の隣で人の名前らしい列を代表者。それ以外は「使わない」
  for (let i = 0; i < width; i++) {
    if (decided[i]) continue;
    const textRatio = ratio(i, c => !isUrlCell(c) && !isPhoneCell(c) && !isDateCell(c) && !isAddressCell(c) && !isEmailCell(c) && String(c).trim().length >= 2);
    if (textRatio < 0.5) continue;
    if (!used.has('company') && !(hasHeader && String(first[i] || '').trim())) { take(i, 'company'); continue; }
    const ci = map.indexOf('company');
    const legal = ci >= 0 && body.some(r => new RegExp(LEGAL).test(String(r[ci] || '')));
    if (!used.has('rep') && ratio(i, c => looksLikePerson(c, legal)) >= 0.6) take(i, 'rep');
  }
  return {hasHeader, map, width};
}
// 同じ役割が2列以上に付いていないか（会社名と屋号は別の役割なので共存可）／必要な列があるか
function mappingProblems(mapping) {
  const out = [];
  const count = {};
  mapping.map.forEach(f => { if (f !== 'ignore') count[f] = (count[f] || 0) + 1; });
  const dup = Object.keys(count).filter(f => count[f] > 1);
  const label = Object.fromEntries(FIELD_DEFS);
  if (dup.length) out.push(`同じ役割が2つ以上の列に付いています：${dup.map(f => label[f]).join('、')}（1列にしてください）`);
  if (!mapping.map.some(f => f === 'company' || f === 'yago' || f === 'url' || f === 'url2' || f === 'lp')) out.push('会社名（または屋号・店名）か URL の列を選んでください');
  return {problems: out, dup};
}
// 決めた列分けで会社の一覧を作る（rowNumbers があればシートの行番号を付ける）
function itemsFromGrid(grid, mapping, rowNumbers) {
  const {hasHeader, map} = mapping;
  const items = [], skipped = [];
  const start = hasHeader ? 1 : 0;
  for (let r = start; r < grid.length; r++) {
    const cells = grid[r];
    const g = (f) => { const i = map.indexOf(f); return i >= 0 ? tidy(String(cells[i] ?? '').replace(/\n+/g, ' ')) : ''; };
    const it = {company: g('company'), yago: g('yago'), rep: g('rep'), phone: g('phone'), url: g('url'), url2: g('url2'), lp: g('lp'), date: '', address: g('address'), line: cells.join('\t')};
    if (rowNumbers) it.row = rowNumbers[r];
    for (const k of ['url', 'url2', 'lp']) if (it[k]) { const n = it[k].normalize('NFKC'); it[k] = isUrlCell(n) ? (/^https?:/i.test(n) ? n : 'https://' + n) : ''; }
    if (!it.url2) delete it.url2;
    if (!it.lp) delete it.lp;
    if (it.phone && !isPhoneCell(it.phone)) { const m = it.phone.normalize('NFKC').match(/0\d{1,4}[\s\-ー－‐]?\d{1,4}[\s\-ー－‐]?\d{3,4}/); it.phone = m ? m[0] : ''; }
    const dv = g('date'); if (dv && parseDate(dv)) it.date = todaySlash(parseDate(dv));
    if (it.rep && nospace(it.company).endsWith(nospace(it.rep)) && nospace(it.company) !== nospace(it.rep)) it.company = it.company.replace(new RegExp('[\\s　]*' + cleanName(it.rep).split(' ').map(escRe).join('[\\s　]*') + '$'), '').trim();
    if (!it.rep && map.indexOf('rep') < 0) { const sp = splitRep(it.company); it.company = sp.company; it.rep = sp.rep; }
    if (!it.company && !it.yago && !it.phone && !it.url && !it.url2 && !it.lp) { skipped.push(cells.join('\t')); continue; }
    items.push(it);
  }
  return {items, skipped};
}
// 列分けを覚えておく鍵：見出しがあれば見出しの並び、無ければ列数＋先頭行の中身の型（URL・電話・日付・住所・文字・空）
const cellType = (c) => { const v = String(c || '').trim(); return !v ? '_' : isUrlCell(v) ? 'u' : isPhoneCell(v) ? 'p' : isDateCell(v) ? 'd' : isEmailCell(v) ? 'm' : isAddressCell(v) ? 'a' : /^\d+$/.test(v) ? 'n' : 't'; };
const mappingKey = (grid, hasHeader) => hasHeader ? 'h:' + (grid[0] || []).map(h => String(h || '').normalize('NFKC').replace(/\s/g, '')).join('|') : 'n:' + Math.max(0, ...grid.map(r => r.length)) + ':' + (grid[0] || []).map(cellType).join('');
const parseTsv = parseTSV;
const applyColumnMap = (rows, mapping, rowNumbers) => itemsFromGrid(rows, mapping, rowNumbers);

// スプレッドシートの見出しから列を見つける
function detectColumns(header) {
  const find = (re) => header.findIndex(h => re.test(String(h || '').normalize('NFKC').replace(/\s/g, '')));
  return {
    company: find(/^(会社名|社名|企業名|法人名|会社|名称)/),
    yago: find(/^(屋号|店舗名|店名|事業所名|医院名|事務所名)/),
    rep: find(/^(代表者|代表)/),
    phone: find(/電話|^tel|phone/i),
    url: find(/url|ホームページ|サイト|hp$/i),
    date: find(/送付日|送信日|日付/),
  };
}

// ------------------------------------------------------------------ OFZA への接続
// ログイン済みの OFZA のタブの中から、OFZA の画面が使っている通信を呼ぶ（OFZA の公開 API ではない）
class Ofza {
  // opts.noOpen：OFZA のタブが無くても開かない（自動処理用。タブが無ければ code 'tab' のエラー）
  constructor(settings, log, opts) {
    this.s = settings;
    this.base = settings.ofza_base;
    this.log = log || (() => {});
    this.cols = null;
    this.tabId = null;
    this.noOpen = !!(opts && opts.noOpen);
  }

  async findTab() {
    const tabs = await chrome.tabs.query({url: this.base + '/*'});
    // 読み込みが終わっていて、ブラウザーに休止させられていないタブを優先する（v1.5.12）
    const t = tabs.find(x => x.status === 'complete' && !x.discarded) || tabs.find(x => !x.discarded) || tabs[0];
    if (t) { this.tabId = t.id; this.keepAlive(t.id); return t; }
    return null;
  }
  // OFZA のページで、拡張機能の処理が動くか（ページが壊れていないか）
  async pageAlive() {
    try { const [r] = await chrome.scripting.executeScript({target: {tabId: this.tabId}, world: 'MAIN', func: () => !!document.body}); return !!(r && r.result); }
    catch (e) { return false; }
  }
  // 長い処理の途中で、ブラウザーの省メモリ機能に OFZA のタブを休止させられないようにする（v1.5.12）
  keepAlive(id) { try { const r = chrome.tabs.update(id, {autoDiscardable: false}); if (r && r.catch) r.catch(() => {}); } catch (e) {} }

  // OFZA のタブで処理できなかったとき（タブを閉じた・別のページに移った・休止された等）に、使えるタブを取り直す（v1.5.12）
  // 同時に処理している会社が一度に失敗しても、更新は1回だけ（直前に直したばかりなら、もう一度は更新しない）
  recoverTab() {
    if (this.recoverP) return this.recoverP;
    if (this.recoveredAt && Date.now() - this.recoveredAt < 5000) return Promise.resolve();
    this.recoverP = this.recoverTabOnce().finally(() => { this.recoveredAt = Date.now(); this.recoverP = null; });
    return this.recoverP;
  }
  async recoverTabOnce() {
    this.poolP = null;
    dbgEvent('タブ', 'OFZA のタブで処理できなかったため、タブを取り直します', this.dbgTag);
    const t = this.tabId ? await chrome.tabs.get(this.tabId).catch(() => null) : null;
    const onOfza = t && String(t.url || t.pendingUrl || '').startsWith(this.base + '/');
    if (!t || !onOfza) { this.tabId = null; await this.openTab(false); return; }
    // 休止されていたら更新する。ページが切り替わっただけ（読み込み中）なら、読み込みが終わるのを待つ。
    // 10 秒待っても読み込みが終わらない・画面が壊れているときは更新する（v1.5.12 → v1.5.14：毎回は更新しない。作業中の画面を消さないため）
    if (t.discarded) { dbgEvent('タブ', 'OFZA のタブが休止されていたため更新しました'); await chrome.tabs.reload(t.id).catch(() => {}); await sleep(300); }
    else {
      let ok = false;
      for (let i = 0; i < 40; i++) {
        const x = await chrome.tabs.get(this.tabId).catch(() => null);
        if (!x) break;
        if (x.status === 'complete') { ok = await this.pageAlive(); break; }
        await sleep(250);
      }
      if (!ok) { dbgEvent('タブ', 'OFZA のページの読み込みが終わらない・画面が動かないため更新しました'); await chrome.tabs.reload(t.id).catch(() => {}); await sleep(300); }
    }
    for (let i = 0; i < 60; i++) {
      const x = await chrome.tabs.get(this.tabId).catch(() => null);
      if (!x) { this.tabId = null; await this.openTab(false); return; }
      if (x.status === 'complete' && !x.discarded) break;
      await sleep(250);
    }
    this.keepAlive(this.tabId);
  }

  async openTab(active = false) {
    let tab = await this.findTab();
    if (!tab && this.noOpen) throw Object.assign(new Error('OFZA のタブが開いていません'), {code: 'tab'});
    if (!tab) {
      tab = await chrome.tabs.create({url: this.base + '/contact', active});
      this.tabId = tab.id;
    } else if (active) {
      await chrome.tabs.update(tab.id, {active: true});
      await chrome.windows.update(tab.windowId, {focused: true});
    }
    for (let i = 0; i < 60; i++) {
      const t = await chrome.tabs.get(this.tabId).catch(() => null);
      if (!t) throw Object.assign(new Error('OFZA のタブが閉じられました'), {code: 'tab'});
      if (t.status === 'complete') break;
      await new Promise(r => setTimeout(r, 250));
    }
    return tab;
  }

  // ログインしているか（OFZA のタブの中の保存領域にログインの印があるか）
  async loggedIn() {
    await this.openTab(false);
    const [res] = await chrome.scripting.executeScript({
      target: {tabId: this.tabId}, world: 'MAIN',
      func: () => !!localStorage.getItem('user-token'),
    });
    return !!(res && res.result);
  }

  // 読むだけの問い合わせ（検索・読込み・項目一覧・ToDo タブ）は、混み合いの一時エラー（429・5xx・通信エラー）なら少し待って1回だけやり直す
  // 書く問い合わせ（新規登録・更新）はやり直さない（二重に書かないため）
  async api(method, path, body) {
    const readOnly = readOnlyCall(this.s, method, path);
    try { return await this.apiOnce(method, path, body); }
    catch (e) {
      // タブで処理できなかったら、使えるタブを取り直す。読むだけの問い合わせは1回だけやり直す。
      // 書く問い合わせはやり直さない（途中まで届いていたかもしれないため。記録の画面の「再開」で、登録を確かめ直してから書く）
      if (e.code === 'tab') {
        await this.recoverTab().catch(() => {});
        if (!readOnly) throw e;
        return this.apiOnce(method, path, body);
      }
      if (!readOnly || e.code !== 'transient') throw e;
      await sleep(1200 + Math.floor(Math.random() * 800));
      return this.apiOnce(method, path, body);
    }
  }
  async apiOnce(method, path, body) {
    if (!this.tabId || !(await chrome.tabs.get(this.tabId).catch(() => null))) await this.openTab(false);
    const q0 = Date.now();
    let bad = false;
    const [kind, q] = dbgKind(method, path, body);
    const d = {id: ++dbg.seq, kind, q: String(q).slice(0, 80), tag: this.dbgTag, t: q0, started: 0, wait: 0, ms: 0, st: '', err: ''};
    dbg.inflight.set(d.id, d);
    await ofzaAcquire(this.s);
    const t0 = Date.now();
    d.started = t0;
    try { const r = await this.apiCall(method, path, body); d.st = 'OK'; return r; }
    catch (e) {
      if (e.code === 'transient') { perf.ofzaErr++; bad = true; }
      if (e.timeout) perf.timeoutN++;
      d.st = e.code || 'エラー'; d.err = String(e.message || e).slice(0, 120);
      dbgEvent(e.timeout ? '時間切れ' : (e.code || 'エラー'), `${kind}「${d.q}」：${d.err}`, this.dbgTag);
      throw e;
    }
    finally {
      ofzaRelease();
      const ms = Date.now() - t0;
      perf.ofzaN++; perf.ofzaMs += ms; perf.waitMs += t0 - q0; if (ms > perf.ofzaMax) perf.ofzaMax = ms;
      ofzaFeedback(ms, t0 - q0, bad);
      d.wait = t0 - q0; d.ms = ms;
      // はじめの数回の問い合わせのあとで、通信の方式を一度だけ調べる（同時の上限を合わせる）
      if (!ofzaGate.proto && !ofzaGate.protoAsked && perf.ofzaN >= 2 && d.st === 'OK') { ofzaGate.protoAsked = true; this.detectProto().then(p => { if (p) ofzaSetProto(p); else ofzaGate.protoAsked = false; }); }
      dbg.inflight.delete(d.id);
      dbg.calls.push(d); if (dbg.calls.length > DBG_MAX_CALLS) { dbg.calls.shift(); dbg.dropped++; }
    }
  }
  // OFZA との通信の方式を調べる（v1.5.26）：OFZA のページが記録している通信の情報（nextHopProtocol）を読む
  async detectProto() {
    try {
      const [r] = await chrome.scripting.executeScript({target: {tabId: this.tabId}, world: 'MAIN', args: [this.base], func: (base) => {
        const es = performance.getEntriesByType('resource').filter(e => String(e.name).startsWith(base + '/api'));
        const ps = es.map(e => e.nextHopProtocol).filter(Boolean);
        const nav = (performance.getEntriesByType('navigation')[0] || {}).nextHopProtocol || '';
        return ps.length ? ps[ps.length - 1] : nav;
      }});
      return (r && r.result) || '';
    } catch (e) { return ''; }
  }
  // OFZA のタブを複数使う（v1.5.25）：設定の枚数まで、開いている OFZA のタブを使い、足りなければ見えないタブで開く。
  // 問い合わせは、そのとき受け持ちのいちばん少ないタブに送る（書く・読むの決まりはタブが1枚のときと同じ）
  async tabPool() {
    const want = Math.max(1, Math.min(4, this.s.ofza_tabs || 1));
    if (want <= 1 || !this.tabId) return [this.tabId];
    if (this.poolP) return this.poolP;
    this.poolP = (async () => {
      const tabs = (await chrome.tabs.query({url: this.base + '/*'})).filter(t => !t.discarded);
      const ids = [this.tabId, ...tabs.map(t => t.id).filter(id => id !== this.tabId)].slice(0, want);
      if (!this.noOpen) {
        const first = await chrome.tabs.get(this.tabId).catch(() => null);
        const url = first && String(first.url || '').startsWith(this.base + '/') ? first.url : this.base + '/contact';
        while (ids.length < want) {
          const t = await chrome.tabs.create({url, active: false});
          for (let i = 0; i < 60; i++) { const x = await chrome.tabs.get(t.id).catch(() => null); if (!x || x.status === 'complete') break; await sleep(250); }
          this.keepAlive(t.id); ids.push(t.id);
          dbgEvent('タブ', `OFZA のタブを増やしました（${ids.length} 枚目）`);
        }
      }
      for (const id of ids) this.keepAlive(id);
      return ids;
    })();
    this.poolP.catch(() => { this.poolP = null; });
    return this.poolP;
  }
  async pickTab() {
    const ids = await this.tabPool();
    if (ids.length <= 1) return ids[0];
    this.tabLoad = this.tabLoad || new Map();
    let best = ids[0];
    for (const id of ids) if ((this.tabLoad.get(id) || 0) < (this.tabLoad.get(best) || 0)) best = id;
    return best;
  }
  async apiCall(method, path, body) {
    let res;
    const tabId = await this.pickTab();
    this.tabLoad = this.tabLoad || new Map();
    this.tabLoad.set(tabId, (this.tabLoad.get(tabId) || 0) + 1);
    perf.tabsUsed = Math.max(perf.tabsUsed || 0, (await this.tabPool()).length);
    dbg.tabCalls = dbg.tabCalls || new Map(); dbg.tabCalls.set(tabId, (dbg.tabCalls.get(tabId) || 0) + 1);
    const limitMs = readOnlyCall(this.s, method, path) ? Math.max(5, this.s.ofza_timeout_sec || 25) * 1000 : 0;
    let outer = 0;
    try {
      const run = chrome.scripting.executeScript({
        target: {tabId}, world: 'MAIN',
        args: [this.base, method, path, body || null, limitMs],
        func: async (base, method, path, body, limitMs) => {
          const tok = localStorage.getItem('user-token');
          if (!tok) return {st: 401};
          const x = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
          // 読むだけの問い合わせは、応答が返らないまま枠をふさがないよう時間を区切る（書く問い合わせは区切らない）。v1.5.14
          const ac = limitMs ? new AbortController() : null;
          const tm = ac ? setTimeout(() => ac.abort(), limitMs) : 0;
          try {
            const r = await fetch(/^https?:/.test(path) ? path : base + path, {
              method, credentials: 'include', signal: ac ? ac.signal : undefined,
              headers: {Accept: 'application/json', 'Content-Type': 'application/json', authorization: 'Bearer ' + tok, 'X-XSRF-TOKEN': x},
              body: body ? JSON.stringify(body) : undefined,
            });
            let j = null; try { j = await r.json(); } catch (e) {}
            return {st: r.status, j};
          } catch (e) { return {st: 0, err: String(e), timeout: !!(ac && ac.signal.aborted)}; }
          finally { if (tm) clearTimeout(tm); }
        },
      });
      // v1.5.28：タブが止まっている（裏のタブの一時停止・読み込み直し中など）と、ページの中の時間切れが働かず枠をふさぎ続けるため、
      // 読むだけの問い合わせは外側でも時間を区切る（書く問い合わせは、書けたか分からなくなるので区切らない）
      if (limitMs) {
        const OUTER = '__ofza_outer_timeout__', outerMs = limitMs + (this.s.ofza_outer_margin_ms != null ? this.s.ofza_outer_margin_ms : 15000);
        const r0 = await Promise.race([run, new Promise(ok => { outer = setTimeout(() => ok(OUTER), outerMs); })]);
        if (r0 === OUTER) {
          run.catch(() => {});
          if (tabId !== this.tabId) this.poolP = null;
          dbgEvent('タブ', `OFZA のタブが ${Math.round(outerMs / 1000)} 秒応答しないため打ち切ってやり直します（${tabId === this.tabId ? '1枚目' : '2枚目以降'}のタブ）`);
          throw Object.assign(new Error(`OFZA のタブが ${Math.round(outerMs / 1000)} 秒応答しませんでした`), {code: 'transient', timeout: true, outerTimeout: true});
        }
        [res] = r0;
      } else [res] = await run;
    } catch (e) {
      if (e && e.outerTimeout) throw e;
      // 増やしたタブ（1枚目以外）が使えなくなったら、次からは使わない（タブを数え直す）
      if (tabId !== this.tabId) { this.poolP = null; dbgEvent('タブ', 'OFZA のタブ（2枚目以降）が使えなくなったため、タブを数え直します'); }
      throw Object.assign(new Error('OFZA のタブで処理できませんでした（タブを閉じた・ページが切り替わった等）'), {code: 'tab'});
    } finally {
      if (outer) clearTimeout(outer);
      this.tabLoad.set(tabId, Math.max(0, (this.tabLoad.get(tabId) || 1) - 1));
    }
    const r = res && res.result;
    if (!r) throw Object.assign(new Error('OFZA から応答がありません'), {code: 'transient'});
    if (r.st === 401 || r.st === 419) { const e = new Error('OFZA のログインが切れています。OFZA にログインしてからやり直してください'); e.code = 'login'; throw e; }
    if (r.st === 0) throw Object.assign(new Error(r.timeout ? `OFZA の応答が ${Math.max(5, this.s.ofza_timeout_sec || 25)} 秒以内に返りませんでした` : 'OFZA に接続できません（通信エラー）'), {code: 'transient', timeout: !!r.timeout});
    if (r.st === 429 || r.st >= 500) throw Object.assign(new Error(`OFZA の応答が一時的なエラーです（${path} ${r.st}）`), {code: 'transient', status: r.st});
    if (r.st >= 400) throw Object.assign(new Error(`OFZA の応答がエラーです（${path} ${r.st}）`), {code: 'http', status: r.st});
    return r.j;
  }

  async columns() {
    if (this.cols) return this.cols;
    if (!this.colsP) this.colsP = (async () => {
      const j = await this.api('GET', '/api/customers/get-columns-search?workspace_id=' + this.s.workspace_id);
      const arr = Array.isArray(j) ? j : ((j && j.data) || []);
      this.cols = Object.fromEntries(arr.map(c => [String(c.display_name || '').trim(), c.column_name]));
      return this.cols;
    })().finally(() => { this.colsP = null; });
    return this.colsP;
  }
  async col(name) {
    const cols = await this.columns();
    if (!cols[name]) throw new Error(`OFZA に「${name}」の項目が見つかりません（設定の項目名を確認してください）`);
    return cols[name];
  }

  // ToDo タブと同じデータを読む（設定で覚えた通信に顧客 ID を入れて呼ぶ）。設定が無ければ null
  async todoTab(id) {
    const t = this.s.todo_api;
    if (!t) return null;
    const put = (v) => String(v).split('{id}').join(String(id));
    let body = null;
    if (t.method !== 'GET' && t.body) {
      try { body = JSON.parse(put(t.body)); } catch (e) { throw Object.assign(new Error('ToDo タブの読み取りの設定が正しくありません（設定し直してください）'), {code: 'http'}); }
    }
    return this.api(t.method, put(t.url), body);
  }
  async rawSearch(query) {
    return this.cached('s:' + query, async () => {
      const j = await this.api('POST', '/api/search-customer', {nameOrPhone: query, searchInput: ['name', 'tel'], searchOutput: ['tel', 'workspace', 'dataTable', 'todo']});
      return (j && j.data) || [];
    });
  }
  // 同じ実行の中で、同じ検索・同じ登録の読み込みを2回しない（v1.5.15）。読むだけの段階（照合・記録の準備）でだけ使い、
  // 書き込みの前後の読み直しには使わない（this.cache は照合・記録の準備のときだけ用意する）。結果は写しを返す
  async cached(key, fn) {
    if (!this.cache) return fn();
    let p = this.cache.get(key);
    if (p) perf.cacheN++;
    else { p = fn(); this.cache.set(key, p); p.catch(() => this.cache.delete(key)); }
    const v = await p;
    return v == null ? v : JSON.parse(JSON.stringify(v));
  }
  async findCol(re) {
    const cols = await this.columns();
    const k = Object.keys(cols).find(n => re.test(n));
    return k ? cols[k] : null;
  }

  async search(phoneDigits) {
    const j = await this.api('POST', '/api/search-customer', {nameOrPhone: phoneDigits, searchInput: ['name', 'tel'], searchOutput: ['tel', 'workspace', 'dataTable', 'todo']});
    const rows = (j && j.data) || [];
    const hits = rows.filter(c => [c.tel_1, c.tel_2, c.tel_3, c.tel_4].some(t => digits(t) === phoneDigits));
    return {rows, hits};
  }

  async read(id, groupId) {
    return this.cached(`r:${id}:${groupId || this.s.group_id}`, () => this.readNow(id, groupId));
  }
  async readNow(id, groupId) {
    const j = await this.api('POST', '/api/customers-in-contact/search/' + id, {conditionSearch: null, sortSearch: null, id_customer_group: groupId || this.s.group_id, workspace_id: this.s.workspace_id, type_value: null, isRandom: false, page: 1, per_page: 1, groupsChoose: []});
    const rec = ((j && j.data) || []).find(d => Number(d.id) === Number(id));
    if (!rec) throw new Error(`OFZA の顧客（ID ${id}）を読み込めません`);
    return rec;
  }

  // どの所属の備考にでも、期間内の「YYYY/MM/DD リスト送付済み」か、記録の画面で決めた形の行があれば返す（他の営業の送付とも重ならないように）
  async recentSend(rec, base = new Date()) {
    const limit = periodStart(this.s, base);
    if (limit === null) return null;
    let hit = null;
    const cols = await this.columns();
    const fields = new Set(memoFieldNames(cols, this.s, 'sent'));
    const affOf = (f) => Object.keys(AFFILIATIONS).find(k => AFFILIATIONS[k] === f) || f;
    for (const field of fields) {
      const aff = affOf(field);
      const c = cols[field];
      if (!c) continue;
      const text = String(rec[c] || '');
      const found = [];
      for (const m of text.matchAll(/(\d{4})\/(\d{1,2})\/(\d{1,2})\s*リスト送付済み/g)) found.push({date: new Date(+m[1], +m[2] - 1, +m[3]), line: m[0]});
      for (const dt of findTemplateDates(text, this.s.record_text, this.s.record_date_format)) found.push({date: dt, line: recordLine(dt, this.s.record_text, this.s.record_date_format)});
      found.push(...findSentLines(text, this.s.sent_keywords));
      for (const f of found) {
        const at = f.date.getTime();
        if (at >= limit && (!hit || at > hit.at)) hit = {at, text: todaySlash(f.date), aff: field, line: f.line};
      }
    }
    return hit;
  }
}

// ------------------------------------------------------------------ 公式サイトから情報を集める
// 会社名の中心部分（「株式会社」等やサイト名の飾りを除く）。突き合わせの補助にだけ使う
const LEGAL = '株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|社会福祉法人|医療法人社団|医療法人財団|医療法人|学校法人|特定非営利活動法人|NPO法人';
// 法人格だけの名前（「医療法人」「株式会社」など）は、会社名として使わない（v1.5.28）
// 名前から分かる業種（v1.5.28）。両方に業種の言葉があり、重なりが無ければ別の事業者
const INDUSTRY = [
  ['医療', /歯科|デンタル|dental|医院|クリニック|clinic|診療所|病院|矯正|口腔|内科|外科|眼科|皮膚科|耳鼻|小児科|医療法人|ドクター/i],
  ['飲食', /膳|食堂|居酒屋|レストラン|カフェ|cafe|ラーメン|らーめん|寿司|鮨|焼肉|焼鳥|焼き鳥|酒場|ダイニング|料理|そば|蕎麦|うどん|弁当|ビストロ|ベーカリー|喫茶|定食|串|鉄板|お好み焼|ピザ|バーガー|酒房|割烹|料亭/i],
  ['理美容', /美容室|ヘアサロン|ヘアー|hair|ネイル|エステ|理容|バーバー|まつげ/i],
  ['建設・不動産', /不動産|建設|工務店|リフォーム|住宅|ハウス/],
];
function industryOf(name) { const v = String(name || '').normalize('NFKC'); return new Set(INDUSTRY.filter(([, re]) => re.test(v)).map(([k]) => k)); }
function industryConflict(a, b) {
  const x = industryOf(a), y = industryOf(b);
  if (!x.size || !y.size) return '';
  for (const k of x) if (y.has(k)) return '';
  return `${[...x].join('・')} と ${[...y].join('・')}`;
}
function legalOnly(t) { const v = cleanName(String(t || '').normalize('NFKC')); return !!v && !companyCore(v); }
// 一覧の会社名・屋号が法人格だけなら空にした写しを返す（元の値は companyNote / yagoNote に残す）。変わらなければ同じものを返す
function nameNormalized(item) {
  if (!item) return item;
  const c = legalOnly(item.company), y = legalOnly(item.yago);
  if (!c && !y) return item;
  return {...item, company: c ? '' : item.company, yago: y ? '' : item.yago, companyNote: c ? item.company : '', yagoNote: y ? item.yago : '', __orig: item};
}
// 「医療法人○○会 △△歯科」のような名前から、医院の名前（△△歯科）と、支院名を除いた名前（三嶋歯科医院７条医院 → 三嶋歯科医院）を取り出す（v1.5.28）
// 法人格で始まる名前だけ。OFZA には医院名だけで登録されていることがあるため、追加の検索に使う
function clinicNames(name) {
  const v = cleanName(String(name || '').normalize('NFKC'));
  const m0 = v.match(new RegExp('^(' + LEGAL + ')\\s*(.+)$'));
  if (!m0) return [];
  const rest = m0[2].trim(), out = [];
  const toks = rest.split(/\s+/);
  let clinic = '';
  if (toks.length >= 2 && /[会団]$/.test(toks[0])) clinic = toks.slice(1).join(' ');
  else { const m = rest.match(/^(.{1,12}?会)(.{3,})$/); if (m) clinic = m[2].trim(); }
  if (clinic) out.push(clinic);
  const base = clinic || rest;
  // いちばん手前で医院名が終わる所で切る（「上田歯科医院」はそのまま、「三嶋歯科医院7条医院」→「三嶋歯科医院」）
  const m2 = base.match(/^(.+?(?:歯科医院|歯科クリニック|デンタルクリニック|デンタルオフィス|歯科|医院|クリニック))(.*)$/);
  if (m2 && m2[2].trim() && nameKey(m2[1]).length >= 3) out.push(m2[1]);
  return Array.from(new Set(out.map(x => cleanName(x)))).filter(x => nameKey(x).length >= 3 && nameKey(x) !== nameKey(v) && nameKey(x) !== nameKey(rest));
}
// 英語の法人格（v1.5.19）：「9CROSS Co.,Ltd.」「ABC Inc.」なども、法人格を除いた名前で比べる
const EN_LEGAL_RE = /[\s,]*\b(co\.?\s*,?\s*ltd\.?|company\s+limited|co\.?,?\s*inc\.?|inc\.?|incorporated|ltd\.?|limited|llc|l\.l\.c\.|corp\.?|corporation|k\.k\.|gk|g\.k\.)(?=[\s)）]*$)/gi;   // 名前の終わりにあるときだけ（「Ltd Partners」の Ltd は除かない）
function companyCore(name) {
  let s = String(name || '').normalize('NFKC');
  s = s.split(/\s*[|｜│]\s*|\s+[-–—:：]\s+/)[0];
  s = s.replace(new RegExp('(' + LEGAL + '|\\(株\\)|\\(有\\)|㈱|㈲)', 'g'), '').replace(EN_LEGAL_RE, '');
  return s.replace(/[\s・,.、。()（）]/g, '').toLowerCase();
}
const nospace = (s) => String(s || '').normalize('NFKC').replace(/[\s　]+/g, '');
const cleanName = (s) => String(s || '').normalize('NFKC').replace(/[　]/g, ' ').replace(/\s+/g, ' ').trim();

// 文章から日本の電話番号らしいものを拾う（FAX と書かれた番号は除く）
function extractPhones(text, telLinks) {
  const found = new Map();
  const add = (raw, score, ctx) => {
    let d = digits(raw);
    if (d.startsWith('81') && d.length >= 11 && /^\+?81/.test(String(raw).trim())) d = '0' + d.slice(2);
    if (!/^0\d{9,10}$/.test(d)) return;
    if (/^0(120|800|570)/.test(d)) score -= 1;
    if (/fax|ファックス|ファクス/i.test(ctx || '') && !/tel|電話|☎|📞/i.test((ctx || '').slice(-8))) return;
    const shown = /^\+?81/.test(String(raw).trim()) ? d : String(raw).trim();
    const cur = found.get(d) || {digits: d, display: shown, score: 0, count: 0};
    cur.score += score; cur.count += 1;
    found.set(d, cur);
  };
  for (const t of telLinks || []) add(t, 4, 'tel');
  const T = String(text || '').normalize('NFKC');
  const re = /(\+81[-\s]?\d{1,4}|0\d{1,4})[-\s(]{0,2}\)?\d{1,4}[-\s)]{0,2}\d{3,4}/g;
  let m;
  while ((m = re.exec(T))) {
    const ctx = T.slice(Math.max(0, m.index - 14), m.index);
    const label = /(tel|電話|☎|📞|代表|本社|本店|お問い?合わ?せ|フリーダイヤル)/i.test(ctx) ? 2 : 0;
    add(m[0], 1 + label, ctx);
  }
  return Array.from(found.values()).sort((a, b) => b.score - a.score || b.count - a.count).slice(0, 12);   // v1.5.31：全部の番号を登録するため3件→12件まで
}

// 会社概要の表などから「代表者・正式名・所在地」を拾う（担当者名は代表者として扱わない）
const REP_LABEL = /^(代表者(名|氏名)?|代表取締役(社長|会長)?|代表社員|代表理事|理事長|院長|所長|代表弁護士|代表税理士|代表司法書士|代表行政書士|代表)$/;
const NAME_LABEL = /^(会社名|商号|社名|法人名|名称|正式名称|事業者名|屋号|店舗名|店名|医院名|事務所名|運営会社)$/;
const ADDR_LABEL = /^(所在地|住所|本社所在地|本店所在地|本社|所在|事業所所在地)$/;
function cleanRep(v) {
  let s = cleanName(v).split(/\n|\/|／|、|,/)[0];
  s = s.replace(/[（(][^）)]*[）)]/g, ' ');
  s = s.replace(/^(代表取締役(社長|会長)?|取締役社長|代表社員|代表理事|理事長|院長|所長|社長|会長|代表弁護士|代表税理士|代表|オーナー)\s*[:：]?\s*/, '');
  s = s.replace(/\s*(様|氏)$/, '').trim();
  if (!s || s.length > 20 || /[0-9@]|株式会社|有限会社|担当|未定|非公開/.test(s)) return '';
  return s;
}
function profileFromDoc(doc) {
  const out = {rep: '', officialName: '', address: ''};
  const pairs = [];
  for (const th of doc.querySelectorAll('th, dt, td')) {
    const lab = cleanName(th.textContent).replace(/[：:]$/, '');
    if (!lab || lab.length > 14) continue;
    let val = null;
    if (th.tagName === 'DT') { let dd = th.nextElementSibling; while (dd && dd.tagName !== 'DD') dd = dd.nextElementSibling; if (dd) val = dd.textContent; }
    else { const n = th.nextElementSibling; if (n && (n.tagName === 'TD' || n.tagName === 'TH')) val = n.textContent; }
    if (val) pairs.push([lab, val]);
  }
  const text = doc.body ? doc.body.textContent : '';
  for (const line of String(text).split(/\n/)) {
    const m = cleanName(line).match(/^(代表者(名)?|代表取締役(社長)?|代表|院長|会社名|商号|社名|所在地|住所)\s*[:：]\s*(.{1,60})$/);
    if (m) pairs.push([m[1], m[4]]);
  }
  for (const [lab, val] of pairs) {
    if (!out.rep && REP_LABEL.test(lab)) out.rep = cleanRep(lab.startsWith('代表取締役') ? val : val);
    if (!out.officialName && NAME_LABEL.test(lab)) { const v = cleanName(val).split(/\n/)[0].replace(/[（(][ァ-ヶーぁ-ゖ・\s]+[）)]/g, '').trim(); if (v && v.length <= 60 && !/https?:|@/.test(v)) out.officialName = v; }
    if (!out.address && ADDR_LABEL.test(lab)) { const v = cleanName(val).replace(/〒?\s*\d{3}-?\d{4}\s*/, '').trim(); if (v && v.length <= 80) out.address = v; }
  }
  return out;
}

async function fetchHtml(url, timeout = 9000) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    const r = await fetch(url, {signal: ctl.signal, credentials: 'omit', redirect: 'follow'});
    clearTimeout(t);
    if (!r.ok) return null;
    const type = r.headers.get('content-type') || '';
    if (type && !/html|text/i.test(type)) return null;
    return {html: (await r.text()).slice(0, 3000000), url: r.url || url};
  } catch (e) { return null; }
}
// ページに書かれた事業者名（JSON-LD・og:site_name・タイトル・コピーライト）。推測で作らず、書かれている文字だけを使う
const ORG_TYPES = /Organization|Corporation|LocalBusiness|Store|Restaurant|FoodEstablishment|MedicalBusiness|MedicalClinic|Dentist|Physician|LegalService|Attorney|AccountingService|ProfessionalService|HomeAndConstructionBusiness|HealthAndBeautyBusiness|AutomotiveBusiness|LodgingBusiness|RealEstateAgent|EducationalOrganization|SportsActivityLocation|BeautySalon|HairSalon|DaySpa/;
function pageMeta(doc) {
  const meta = {ldNames: [], ldTels: [], ldAddr: '', ogName: '', title: '', copyright: ''};
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    const t = [].concat(o['@type'] || []).join(' ');
    if (ORG_TYPES.test(t)) {
      if (typeof o.name === 'string') meta.ldNames.push(o.name);
      for (const tel of [].concat(o.telephone || [])) if (typeof tel === 'string') meta.ldTels.push(tel);
      const a = o.address;
      if (!meta.ldAddr && a) meta.ldAddr = typeof a === 'string' ? a : [a.addressRegion, a.addressLocality, a.streetAddress].filter(Boolean).join('');
    }
    for (const k of Object.keys(o)) if (k !== 'address' && typeof o[k] === 'object') walk(o[k]);
  };
  for (const sc of doc.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(sc.textContent)); } catch (e) { /* 壊れた JSON-LD は使わない */ } }
  const og = doc.querySelector('meta[property="og:site_name"]');
  meta.ogName = og ? cleanName(og.getAttribute('content')) : '';
  const ogt = doc.querySelector('meta[property="og:title"]');
  meta.ogTitle = ogt ? cleanName(ogt.getAttribute('content')) : '';
  meta.title = doc.title ? cleanName(doc.title) : '';
  const txt = (doc.body ? doc.body.textContent : '').normalize('NFKC');
  const cm = txt.match(/(?:©|\(c\)|copyright)\s*(?:(?:19|20)\d{2}(?:\s*[-–]\s*(?:19|20)\d{2})?\s*)?([^\n©]{2,40}?)\s*(?:\.?\s*all\s+rights|\.?\s*$|\n)/im);
  if (cm) meta.copyright = cleanName(cm[1]).replace(/^(?:(?:19|20)\d{2}\s*)/, '').replace(/[.,。]\s*$/, '');
  // v1.5.21：名前の手がかりをもっと集める（1つだけでは使わず、2か所以上で同じときに使う。siteNameVotes）
  const short = (t) => { t = cleanName(String(t || '').normalize('NFKC')); return t.length >= 2 && t.length <= 40 ? t : ''; };
  const LOGOISH = /logo|brand|site[-_]?(title|name)|header[-_]?(title|name)|^title$|^h-logo/i;
  const isLogoish = (el) => { for (let e = el, i = 0; e && i < 4; e = e.parentElement, i++) { const c = (e.getAttribute && ((e.getAttribute('class') || '') + ' ' + (e.getAttribute('id') || ''))) || ''; if (LOGOISH.test(c) || e.tagName === 'HEADER') return true; if (e.tagName === 'A' && /^(\/|\.\/|index\.html?|https?:\/\/[^/]+\/?)$/i.test(e.getAttribute('href') || '')) return true; } return false; };
  meta.logoAlts = [];
  for (const img of doc.querySelectorAll('img[alt]')) { const a = short(img.getAttribute('alt')); if (a && isLogoish(img) && !meta.logoAlts.includes(a)) meta.logoAlts.push(a); if (meta.logoAlts.length >= 4) break; }
  meta.siteTitles = [];
  for (const el of doc.querySelectorAll('[class*="logo"],[id*="logo"],[class*="site-title"],[class*="site_title"],[class*="sitename"],[class*="site-name"],[id*="site-title"],[id*="sitename"],[class*="brand"]')) { const t = short(el.textContent); if (t && !meta.siteTitles.includes(t)) meta.siteTitles.push(t); if (meta.siteTitles.length >= 4) break; }
  meta.h1s = [...doc.querySelectorAll('h1')].slice(0, 3).map(h => short(h.textContent)).filter(Boolean);
  // フッター：「2017-小林歯科医院」「小林歯科医院 All Rights Reserved.」のような書き方（© が無いもの）
  const foot = doc.querySelector('footer, #footer, .footer, [class*="footer"], [id*="footer"]');
  const ft = (foot ? foot.textContent : txt.slice(-800)).normalize('NFKC');
  meta.footerNames = [];
  for (const re of [/(?:19|20)\d{2}\s*[-–~〜]\s*(?:(?:19|20)\d{2}\s*)?([^\n\d©|｜]{2,40}?)\s*(?:\.?\s*all\s+rights|\n|$)/gim, /([^\n©|｜]{2,40}?)\s*\.?\s*all\s+rights\s+reserved/gim]) {
    for (const m of ft.matchAll(re)) { const v = short(m[1].replace(/^[\s.,:：-]+|[\s.,。:：-]+$/g, '').replace(/^(?:©|\(c\)|copyright)\s*/i, '')); if (v && !meta.footerNames.includes(v)) meta.footerNames.push(v); }
  }
  return meta;
}
// 名前の候補になりにくい言葉（見出しやメニューによく出るもの）
const NOT_NAME_RE = /^(home|top|トップ(ページ)?|ホーム|ホームページ|公式(サイト|ホームページ)?|オフィシャル(サイト)?|ようこそ.*|診療案内|新着情報|お知らせ|ニュース|ブログ|アクセス|お問い?合わ?せ.*|ご予約.*|予約|会社概要|会社案内|企業情報|サービス.*|事業内容|採用情報|メニュー|menu|logo|ロゴ|ロゴ画像|header|ヘッダー|サイトマップ|プライバシーポリシー|個人情報.*|contact|about( us)?|company|news|blog|access|recruit|service)$/i;
// ページの名前の手がかり（タイトル・ロゴ・サイト名の表示・見出し・フッター）から、2か所以上で同じ名前を選ぶ（v1.5.21）
// タイトルは「｜」などの区切りとスペースで分け、ロゴなどと同じ語があれば、それを名前とする。1か所だけの名前は使わない
function siteNameVotes(metas) {
  const votes = new Map();   // nameKey → {value, sources:Set}
  const ok = (v) => { v = cleanName(String(v || '').normalize('NFKC')); return v.length >= 2 && v.length <= 40 && !NOT_NAME_RE.test(v) && !isPlaceName(v) && !/https?:|@|www\.|駅|徒歩|分$|^\d+$/.test(v) ? v : ''; };
  const add = (src, v) => { v = ok(v); if (!v) return; const k = nameKey(v); const e = votes.get(k) || {value: v, sources: new Set()}; e.sources.add(src); votes.set(k, e); };
  const splitTitle = (t) => {
    const out = new Set();
    for (const seg of String(t || '').normalize('NFKC').split(/\s*[|｜\-–—:：\/／【】「」『』〈〉<>]\s*/)) {
      const c = cleanName(seg); if (!c) continue;
      out.add(c);
      for (const w of c.split(/[\s　]+/)) out.add(w);   // 「小林歯科医院 東京都中野区…」→「小林歯科医院」
    }
    return [...out];
  };
  for (const m of metas || []) {
    if (!m) continue;
    for (const t of new Set([...splitTitle(m.title), ...splitTitle(m.ogTitle)])) add('ページタイトル', t);
    for (const a of m.logoAlts || []) { add('ロゴ', a); for (const w of splitTitle(a)) if (w !== a) add('ロゴ', w); }
    for (const a of m.siteTitles || []) { add('サイト名の表示', a); for (const w of splitTitle(a)) if (w !== a) add('サイト名の表示', w); }
    for (const a of m.h1s || []) { add('見出し', a); for (const w of splitTitle(a)) if (w !== a) add('見出し', w); }
    for (const a of m.footerNames || []) add('フッター', a);
    if (m.copyright) add('コピーライト', m.copyright);
    if (m.ogName) add('サイト名', m.ogName);
  }
  return [...votes.values()].filter(e => e.sources.size >= 2)
    .sort((a, b) => b.sources.size - a.sources.size || (new RegExp(LEGAL).test(b.value) ? 1 : 0) - (new RegExp(LEGAL).test(a.value) ? 1 : 0) || b.value.length - a.value.length)
    .map(e => ({value: e.value, sources: [...e.sources]}));
}
// タイトルから事業者名らしい区切りを最大2つ（法人格を含むもの優先・なければ先頭と末尾）
function titleNames(title) {
  const parts = String(title || '').split(/\s*[|｜\-–—:：\/／【】「」『』〈〉<>]\s*/).map(cleanName).filter(p => p.length >= 2 && p.length <= 30 && !/ホーム|トップ|top|home|公式|ホームページ|サイト|website/i.test(p));
  if (!parts.length) return [];
  const legal = parts.filter(p => new RegExp(LEGAL).test(p));
  return Array.from(new Set(legal.length ? legal : [parts[0], parts[parts.length - 1]])).slice(0, 2);
}
// 読み込んだページの HTML から、動く部分（onclick などの属性・スクリプト・iframe 等）を取り除いてから読む。
// 何かが動くことはありませんが、ブラウザーが「インラインのイベント処理を止めました」というエラーを残さないようにする
function inertHtml(html) {
  return String(html || '')
    .replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<(iframe|object|frameset|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(iframe|object|embed|frame|frameset|base|meta\s+http-equiv)\b[^>]*>/gi, '')
    .replace(/\s(on[a-z]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action|formaction)\s*=\s*(["']?)\s*javascript:[^"'>\s]*\2/gi, '$1=$2#$2');
}
// service worker には DOMParser が無いので、そこでは offscreen の文書に解析を頼む（pageParser を background が設定する）
let pageParser = null;
function setPageParser(fn) { pageParser = fn; }
async function parsePageAny(html, baseUrl) {
  if (typeof DOMParser !== 'undefined') return parsePage(html, baseUrl);
  if (!pageParser) throw new Error('ページを解析できません（解析の仕組みがありません）');
  return pageParser(html, baseUrl);
}
function parsePage(html, baseUrl) {
  const doc = new DOMParser().parseFromString(inertHtml(html), 'text/html');
  const meta = pageMeta(doc);
  doc.querySelectorAll('script, style, noscript').forEach(e => e.remove());
  const tels = Array.from(doc.querySelectorAll('a[href^="tel:"]')).map(a => decodeURIComponent(a.getAttribute('href').slice(4)));
  const subs = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    const text = (a.textContent || '').replace(/\s+/g, '');
    let href;
    try { href = new URL(a.getAttribute('href'), baseUrl).href.split('#')[0]; } catch (e) { continue; }
    if (!/^https?:/.test(href)) continue;
    if (/会社概要|会社情報|企業情報|企業概要|会社案内|店舗情報|店舗案内|店舗一覧|支店|営業所|事業所|拠点|各院|医院一覧|クリニック一覧|アクセス|所在地|お問い?合わ?せ|特定商取引|運営会社|医院案内|院内紹介|事務所概要|代表挨拶|ごあいさつ/.test(text) ||
        /\/(company|about|corporate|profile|outline|gaiyou?|access|contact|inquiry|info|shop|shops|store|stores|branch|branches|office|offices|locations?|tokushoho|law|greeting|message)(\/|\.html?|$)/i.test(new URL(href).pathname)) subs.push(href);
  }
  return {text: doc.body ? doc.body.textContent : '', tels: tels.concat(meta.ldTels), subs: Array.from(new Set(subs)), profile: profileFromDoc(doc), meta};
}

// Google マップ・食べログ・Instagram などの掲載ページ（公式サイトではない）
const PORTALS = [
  {name: 'Googleマップ', re: /(^|\.)google\.[a-z.]+$|(^|\.)goo\.gl$|^g\.page$|^maps\.app\.goo\.gl$/, path: /^\/maps|^\/[a-z0-9]|^\/$/i, wait: 4500},
  {name: '食べログ', re: /(^|\.)tabelog\.com$/},
  {name: 'ホットペッパー', re: /(^|\.)hotpepper\.jp$/},
  {name: 'Instagram', re: /(^|\.)instagram\.com$/, wait: 3000},
  {name: 'Facebook', re: /(^|\.)facebook\.com$/, wait: 3000},
  {name: 'X（Twitter）', re: /(^|\.)(twitter|x)\.com$/, wait: 3000},
  {name: 'ぐるなび', re: /(^|\.)gnavi\.co\.jp$/},
  {name: 'Retty', re: /(^|\.)retty\.me$/},
  {name: 'エキテン', re: /(^|\.)ekiten\.jp$/},
  {name: 'EPARK', re: /(^|\.)epark\.jp$/},
  {name: 'LINE', re: /(^|\.)line\.me$/},
  {name: 'Yahoo!マップ', re: /(^|\.)map\.yahoo\.co\.jp$|(^|\.)loco\.yahoo\.co\.jp$/},
  {name: 'アメブロ', re: /(^|\.)ameblo\.jp$/},
  {name: 'ペライチ', re: /(^|\.)peraichi\.com$/},
  {name: 'リットリンク', re: /(^|\.)lit\.link$|(^|\.)linktr\.ee$/},
];
function portalOf(url) {
  try {
    const u = new URL(/^https?:/i.test(url) ? url : 'https://' + url);
    const h = u.hostname.replace(/^www\./, '');
    return PORTALS.find(p => p.re.test(h)) || null;
  } catch (e) { return null; }
}
// 同じ URL かを比べるための鍵。掲載サイトはドメインが共通なので、ドメインだけで比べず「ドメイン＋パス」で比べる
function urlKey(url) {
  try {
    const u = new URL(/^https?:/i.test(url) ? url : 'https://' + url);
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    // IP アドレスや localhost で動いているページは、1つのホストに複数のサイトがありうるのでパスまで比べる
    if (!portalOf(url) && !/^(\d{1,3}(\.\d{1,3}){3}|localhost|\[.*\])$/.test(h)) return h;
    // 掲載サイトは「?」の後ろ（Google マップの q・query・place_id など）でお店が決まることがあるので、識別に効く項目だけ含める
    // （utm_*・gclid・entry など共有のたびに変わる項目は含めない）。値は％エンコードを戻し、空白・英字の大小をそろえる
    const KEEP = ['q', 'query', 'place_id', 'query_place_id', 'cid', 'ftid'];
    const qs = KEEP.map(k => [k, u.searchParams.get(k)]).filter(([, v]) => v && v.trim()).map(([k, v]) => `${k}=${v.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()}`).join('&');
    let path = u.pathname; try { path = decodeURIComponent(path); } catch (e) { /* 壊れたエンコードはそのまま */ }
    return h + path.normalize('NFKC').replace(/\/+$/, '').toLowerCase() + (qs ? '?' + qs : '');
  } catch (e) { return ''; }
}
// 同じページかを、ドメインだけでなくパスまで比べる鍵（URL2・LP 用。フォームや LP は共通のサービス〔Google フォーム・LP 作成サービス等〕に
// 置かれることがあり、ドメインだけで比べると別の会社と同じに見えるため）。v1.5.13
function urlKeyStrict(url) {
  try {
    const u = new URL(/^https?:/i.test(url) ? url : 'https://' + url);
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    let path = u.pathname; try { path = decodeURIComponent(path); } catch (e) {}
    path = path.normalize('NFKC').replace(/\/(index\.(html?|php))?$/i, '').replace(/\/+$/, '').toLowerCase();
    return h + path;
  } catch (e) { return ''; }
}
// 公式サイトとして読むページ：URL → URL2 → LP の順で、最初にあるもの（v1.5.13）
function siteUrlOf(item) { return item.url || item.url2 || item.lp || ''; }
// 公式サイトの読み込みを始める。先読み（OFZA の検索より先に、次の会社のサイトを読んでおく）にも使う（v1.5.14）
const sitePre = new WeakMap();
function startSite(item, s, tag) {
  if (sitePre.has(item)) return sitePre.get(item);
  const siteUrl = siteUrlOf(item);
  const t0 = Date.now();
  const rn0 = perf.renderN;
  const p = siteUrl ? siteInfo(siteUrl, {allPhones: s.phone_all_site !== false, skipPortal: !!(s.portal_skip_with_phone && cleanName(item.company || item.yago) && digits(item.phone).length >= 9 && !isDummyPhone(item.phone))})
    .then(r => {
      perf.siteN++; perf.siteMs += Date.now() - t0;
      const c = dbgCompany(tag); if (c) { c.siteMs = Date.now() - t0; c.siteUrl = siteUrl; c.render = r && r.rendered ? 1 : 0; }
      if (Date.now() - t0 > 20000) dbgEvent('サイト', `サイトの読み込みに ${((Date.now() - t0) / 1000).toFixed(1)} 秒：${siteUrl}`, tag);
      return r;
    }) : Promise.resolve(null);
  p.catch(() => {});
  sitePre.set(item, p);
  return p;
}
// 先読み：items の from 番目から、ahead 社先まで、同時に最大 k 社のサイトを読み始める（すでに始めたものは読まない）
function prefetchSites(items, s, from, ahead) {
  const k = Math.max(1, s.site_parallel || 6);
  let running = 0;
  for (let i = from; i < Math.min(items.length, from + ahead); i++) {
    const it = items[i];
    if (!it || sitePre.has(it) || !siteUrlOf(it)) continue;
    if (prefetchSites.active >= k) break;
    prefetchSites.active++; running++;
    startSite(it, s, i).finally(() => { prefetchSites.active--; });
  }
  return running;
}
prefetchSites.active = 0;
// 掲載ページのタイトルから店名だけを取り出す（「店名 (地域/ジャンル) - 食べログ」「店名 - Google マップ」「店名 (@id) • Instagram…」）
function portalTitleName(title) {
  let t = cleanName(title);
  if (!t) return '';
  t = t.replace(/\s*[-–—|｜•·]\s*(Google\s*マップ|Google\s*Maps|食べログ|ホットペッパー.*|HOT PEPPER.*|ぐるなび.*|Retty.*|エキテン.*|EPARK.*|Yahoo!.*|Instagram.*|Facebook.*|X|Twitter|LINE.*|Ameba.*|アメーバブログ.*|lit\.link.*|Linktree.*)$/i, '');
  t = t.replace(/\s*\(@[^)]*\).*$/, '').replace(/\s*on Instagram.*$/i, '').replace(/\s*[·•]\s*.*$/, '');
  t = t.replace(/\s*[（(][^（）()]*[/／][^（）()]*[）)]\s*$/, '').trim();   // 末尾の「(地域/ジャンル)」
  if (/^(Google\s*マップ|Google\s*Maps|Instagram|ログイン|Login|食べログ)$/i.test(t)) return '';
  return t.length >= 2 && t.length <= 40 ? t : '';
}

// 地名だけの文字（「東京都中央区」「大阪市」など）は、ページのタイトルに入っていても会社名として検索しない（v1.5.1）
const isPlaceName = (v) => { const t = nospace(v); return !!t && !new RegExp(LEGAL).test(t) && (new RegExp('^' + PREF + '([^\\s]{1,5}?(市|区|町|村|郡)){0,2}$').test(t) || /^[^\s]{1,4}(市|区)$/.test(t)); };
// 公式サイトから電話番号の候補・代表者・正式名・所在地を集める
async function siteInfo(url, opts = {}) {
  const info = {phones: [], rep: '', officialName: '', address: '', pages: [], ok: false, names: []};
  const addName = (source, v) => { v = cleanName(v); if (isPlaceName(v)) return; if (v && v.length >= 2 && v.length <= 40 && !/https?:|@|www\./i.test(v) && !/^(google.*|.*google\s*(マップ|maps)|yahoo!?.*|食べログ.*|tabelog.*|ホットペッパー.*|hot\s*pepper.*|instagram.*|facebook.*|twitter|x|ぐるなび.*|retty.*|jimdo.*|wix.*|ペライチ.*|peraichi.*|ameba.*|wordpress.*|line)$/i.test(v) && !info.names.some(n => nospace(n.value) === nospace(v))) info.names.push({source, value: v}); };
  if (!url) return info;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const portal = portalOf(url);
  info.portal = portal ? portal.name : '';
  info.notes = [];
  // 設定「一覧に電話がある行は掲載サイトを読まない」がオンのときだけ、掲載サイト（Google マップなど）のページを読まない（v1.5.11・速さのため。初期値オフ）
  // 掲載サイトから分かるのは店名と電話番号くらいで、一覧の会社名・電話番号で必須の検索ができる。登録済みの URL との照合は一覧の URL で行う
  // ただし掲載サイトにだけ出ている別の電話番号での登録は探さなくなる（そのためオフが初期値）
  if (portal && opts.skipPortal) { info.ok = true; info.skipped = true; info.notes.push(`設定により、一覧に会社名と電話番号がある行のため${portal.name}のページは読んでいません（一覧の会社名・電話番号で検索し、登録済みの URL とも照合します。${portal.name}にだけ出ている別の電話番号では探していません）`); return info; }
  const texts = [], tels = [];
  const metas = [];
  const merge = (p, u) => {
    texts.push(p.text); tels.push(...p.tels); info.pages.push(u); metas.push(p.meta);
    for (const k of ['rep', 'officialName', 'address']) if (!info[k] && p.profile[k]) info[k] = p.profile[k];
    if (!info.address && p.meta.ldAddr) info.address = cleanName(p.meta.ldAddr);
  };
  const top = await fetchHtml(url);
  let subs = [];
  if (top) {
    info.ok = true;
    const p = await parsePageAny(top.html, top.url);
    merge(p, top.url);
    // 掲載サイトは他の店のページにつながっているので、下の階層は読まない
    subs = portal ? [] : p.subs.filter(h => { try { return new URL(h).origin === new URL(top.url).origin; } catch (e) { return false; } });
  }
  const enough = () => info.rep && info.officialName && extractPhones(texts.join('\n'), tels).some(c => c.score >= 4);
  if (!enough()) {
    const pages = await Promise.all(subs.slice(0, 4).map(h => fetchHtml(h)));
    for (const pg of pages) {
      if (enough()) break;
      if (!pg) continue;
      merge(await parsePageAny(pg.html, pg.url), pg.url);
    }
  }
  // v1.5.31：全部の番号を登録するときは、支店・店舗一覧・アクセス・お問い合わせ・会社概要のページを優先して5ページまで読み、番号だけを集める
  // （検索や名前・代表者の読み取りには使わない＝同じ事業者かの判断は今までと同じ）
  const extraTexts = [], extraTels = [];
  if (opts.allPhones && subs.length) {
    const rank = (h) => { try { const t = decodeURIComponent(new URL(h).pathname); return /branch|office|location|shops|stores|支店|営業所|店舗|拠点/i.test(t) ? 0 : /access|contact|inquiry|お問/i.test(t) ? 1 : /company|about|corporate|profile|outline|gaiyo/i.test(t) ? 2 : 3; } catch (e) { return 3; } };
    const pick = [...subs].filter(h => !info.pages.includes(h)).sort((a, b) => rank(a) - rank(b)).slice(0, Math.max(0, 5 - (info.pages.length - 1)));
    const pages = await Promise.all(pick.map(h => fetchHtml(h)));
    for (const pg of pages) if (pg) { const pp = await parsePageAny(pg.html, pg.url); extraTexts.push(pp.text); extraTels.push(...pp.tels); info.phonePages = [...(info.phonePages || []), pg.url]; }
  }
  // 掲載サイトの 050 番号は、掲載サイトの予約・転送用番号のことが多いので使わない
  const portalPhones = (list) => {
    if (!portal) return list;
    const drop = list.filter(c => /^050/.test(c.digits));
    if (drop.length) info.notes.push(`${portal.name}の 050 番号（${drop.map(c => c.display).join('、')}）は予約・転送用の番号の可能性があるため使いません`);
    return list.filter(c => !/^050/.test(c.digits));
  };
  info.phones = portalPhones(extractPhones(texts.join('\n'), tels));
  if (opts.allPhones) info.allPhones = portalPhones(extractPhones(texts.concat(extraTexts).join('\n'), tels.concat(extraTels)));
  const collectNames = () => {
    if (portal) {
      if (info.officialName) addName(`${portal.name}の店名欄`, info.officialName);
      for (const m of metas) for (const n of m.ldNames) addName(`${portal.name}の構造化データ`, n);
      for (const m of metas) for (const t of [m.ogTitle, m.title]) { const n = portalTitleName(t); if (n) addName(`${portal.name}の店名`, n); }
      return;
    }
    if (info.officialName) addName('会社概要', info.officialName);
    for (const m of metas) for (const n of m.ldNames) addName('構造化データ', n);
    for (const m of metas) if (m.ogName) addName('サイト名', m.ogName);
    for (const m of metas) if (m.copyright) addName('コピーライト', m.copyright);
    // タイトル・ロゴ・サイト名の表示・見出し・フッターのうち2か所以上で同じ名前（v1.5.21）
    for (const v of siteNameVotes(metas)) addName(v.sources.join('・') + 'で一致', v.value);
    if (metas[0]) for (const n of titleNames(metas[0].title)) addName('ページタイトル', n);
  };
  collectNames();
  // 静的に読めない（表示してから中身が出る）サイトは、表示後のページから番号・名前を読む
  if ((!info.phones.length || !info.names.length) && (top || url)) {
    info.rendered = true;   // 見えないタブで読んだ（デバッグの記録用）
    const r = await renderedPage(top ? top.url : url, portal && portal.wait);
    if (r) {
      info.ok = true;
      if (!info.phones.length) info.phones = portalPhones(extractPhones(r.text, r.tels));
      if (!info.names.length && r.html) {
        const p = await parsePageAny(r.html, r.url || url);
        if (r.title) p.meta.title = cleanName(r.title);
        merge(p, (r.url || url) + '（表示後）'); collectNames();
        if (!info.phones.length) info.phones = portalPhones(extractPhones(p.text, p.tels));
      }
    }
  }
  // 並び：トップ・会社概要などの番号（今までの読み方の番号）→ 支店・店舗一覧などのページで増えた番号
  if (opts.allPhones) { const all = [...info.phones]; for (const c of (info.allPhones || [])) if (!all.some(x => x.digits === c.digits)) all.push(c); info.allPhones = all; }
  return info;
}

// 見えないタブでページを表示し、表示後の文章を読む（表示してから番号が出るサイト向け）
// 見えないタブで表示して読むのは、同時に renderMax 件まで（タブを一度に何枚も開かない）。初期値は1件（v1.5.11。重いページを同時に開くとかえって遅い）
let renderMax = 1, renderActive = 0;
const renderWait = [];
async function renderedPage(url, extraWait) {
  const q0 = Date.now();
  if (renderActive >= renderMax) await new Promise(r => renderWait.push(r));
  renderActive++;
  const t0 = Date.now();
  try { return await renderedPageOnce(url, extraWait); }
  finally { renderActive--; perf.renderN++; perf.renderMs += Date.now() - t0; perf.renderWaitMs += t0 - q0; const next = renderWait.shift(); if (next) next(); }
}
async function renderedPageOnce(url, extraWait) {
  let tab = null;
  try {
    tab = await chrome.tabs.create({url, active: false});
    // 読み込みが終わってから最大 extraWait だけ待つ。ただし、電話番号や店名が出た時点で待つのをやめる（v1.5.11）
    const wait = extraWait || 1500, t0 = Date.now();
    let doneAt = 0;
    for (;;) {
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      if (!t) break;
      if (t.status === 'complete' && !doneAt) doneAt = Date.now();
      let ready = false;
      try {
        const [chk] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => {
          const tx = document.body ? document.body.innerText : '';
          const title = String(document.title || '').replace(/\s*-\s*Google\s*(マップ|Maps)\s*$/i, '').trim();
          return !!(document.querySelector('a[href^="tel:"]') || /0\d{1,4}[-‐－ ]?\d{1,4}[-‐－ ]?\d{3,4}/.test(tx)) && title.length > 0 && !/^google\s*(マップ|maps)$/i.test(title);
        }});
        ready = !!(chk && chk.result);
      } catch (e) {}
      if (ready && (doneAt || Date.now() - t0 > 2500)) break;
      if (doneAt && Date.now() - doneAt >= wait) break;
      if (Date.now() - t0 > 15000 + wait) break;
      await new Promise(r => setTimeout(r, 400));
    }
    const [res] = await chrome.scripting.executeScript({
      target: {tabId: tab.id},
      func: () => ({title: document.title, url: location.href, html: document.documentElement.outerHTML.slice(0, 3000000), text: document.body ? document.body.innerText : '', tels: Array.from(document.querySelectorAll('a[href^="tel:"]')).map(a => decodeURIComponent(a.getAttribute('href').slice(4)))}),
    });
    return (res && res.result) || null;
  } catch (e) { return null; }
  finally { if (tab) chrome.tabs.remove(tab.id).catch(() => {}); }
}

// ------------------------------------------------------------------ 検索語（スペースあり／なし）
// 公式情報に無い位置に空白を作らない。作るのは「空白を除いたもの」と「法人格と名前の間」だけ
function nameVariants(name) {
  const base = cleanName(name);
  if (!base) return [];
  // 書かれたとおりの表記（全角のカッコ・英数字もそのまま）→ 半角にそろえた表記 → それぞれの空白なし
  const orig = tidy(name);
  const out = [orig, base];
  const nso = String(orig).replace(/[\s　]+/g, '');
  if (nso !== orig) out.push(nso);
  const ns = nospace(base);
  if (ns !== base) out.push(ns);
  const m1 = ns.match(new RegExp('^(' + LEGAL + ')(.+)$'));
  const m2 = ns.match(new RegExp('^(.+?)(' + LEGAL + ')$'));
  if (m1) out.push(m1[1] + ' ' + m1[2]);
  if (m2) out.push(m2[1] + ' ' + m2[2]);
  return Array.from(new Set(out));
}
function phoneVariants(raw) {
  const s = cleanName(raw).normalize('NFKC');
  const d = digits(s);
  if (d.length < 9) return [];
  const out = [d];                                                // 数字だけ（先頭の0は残す）
  if (/[-‐－ー]/.test(s)) out.push(s.replace(/[‐－ー]/g, '-').replace(/\s/g, ''));   // 公式の区切りのハイフン
  if (/[\s]/.test(s)) out.push(s);                                 // 公式に空白区切りがあればそのまま
  if (/-/.test(out[out.length - 1]) && !/\s/.test(s)) out.push(out[out.length - 1].replace(/-/g, ' ')); // ハイフン位置の空白
  return Array.from(new Set(out));
}
function repVariants(rep) {
  const base = cleanName(rep);
  if (!base) return {list: [], note: ''};
  const ns = nospace(base);
  if (ns === base) return {list: [base], note: '姓と名の区切りが公式情報に無いため、スペースありは検索していません'};
  return {list: [base, ns], note: ''};
}

// OFZA の顧客名が「肉料理 ほの火　/　はなもんや」のように複数の名前を区切って登録されている場合の各名前
function nameParts(name) {
  const whole = cleanName(name);
  const parts = whole.split(/\s*[\/／|｜]\s*/).map(cleanName).filter(Boolean);
  return Array.from(new Set([whole, ...parts]));
}

const hasCJK = (t) => /[\u3040-\u30ff\u3400-\u9fff]/.test(t);
// 登録名の中の名前：「/」「|」の区切り（nameParts）に加えて、全角スペースなどの区切り（nameTokens）でも分ける（v1.5.18）
// 例：「株式会社LbyT　株式会社Ｌ　ｂｙ　Ｔ　岡田健史」→ 岡田健史 も1つの名前として扱う（代表者名の確認に使う）
function regParts(name) { return Array.from(new Set([...nameParts(name), ...nameTokens(name)])); }
// 比べるための形（全角・半角をそろえ、空白を除き、英字は小文字）
const nameKey = (t) => nospace(String(t || '').normalize('NFKC')).toLowerCase();
// 登録名を「名前のまとまり」に分ける（v1.5.7）。「代表者名＋会社名」「別名＋会社名」のような登録名に使う
// 区切り：全角スペース・「/」「|」「、」「,」・タブ・2つ以上続く空白、それと漢字・かなの隣の半角スペース
// 英字の名前の途中の半角スペース（「APEX CAPITAL REAL ESTATE LLC」）では区切らない（1つの会社名なので）
function nameTokens(name) {
  // 「(9CROSS Co.,Ltd.)」のようなカッコ書きは別の名前として分け、「Co.,Ltd.」の途中のカンマでは区切らない（v1.5.19）
  const t = String(name || '').replace(/[\u3000\t]/g, '\u0001').normalize('NFKC')
    .replace(/\b(co)\.?\s*,\s*(ltd|inc)/gi, '$1.\u0002$2').replace(/\s*[()]\s*/g, '\u0001').trim();
  const cjk = /[\u3040-\u30ff\u3400-\u9fff]/;
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === ' ' && (cjk.test(t[i - 1] || '') || cjk.test(t[i + 1] || '') || t[i + 1] === ' ' || t[i - 1] === ' ')) { out += '\u0001'; continue; }
    out += ch;
  }
  return out.split(/[\u0001　\/／|｜、，,]+/).map(x => cleanName(x.replace(/\u0002/g, ','))).filter(Boolean);
}
// 名前の一致の強さ（v1.5.4）。大きいほど強い
//   4：完全一致（登録名そのもの・「/」区切りの名前）
//   3：法人格の有無だけ違う／登録名の語の並びが同じ（例「kiten.kyoto 株式会社 加藤健旗店」の「株式会社 加藤健旗店」）
//   2：登録名の語の並びが、法人格の有無だけ違う
//   1：部分一致（法人格を除いた名前（漢字・かなを含む4文字以上）が登録名に含まれる）。候補を集めるのには使わず、突き合わせの根拠にだけ使う
function nameMatch(regName, name) {
  const n = nospace(name), core = companyCore(name);
  if (!n) return {tier: 0};
  const parts = nameParts(regName);
  if (parts.some(p => nospace(p) === n)) return {tier: 4, label: nospace(regName) === n ? '会社名・屋号' : '会社名・屋号（登録名の「/」区切りの一つ）'};
  if (core.length >= 2 && parts.some(p => companyCore(p) === core)) return {tier: 3, label: '会社名（法人格の有無のみ違う）'};
  const tk = nameTokens(regName);
  let coreSeq = false;
  for (let i = 0; i < tk.length; i++) for (let j = i; j < Math.min(tk.length, i + 4); j++) {
    const seq = tk.slice(i, j + 1).join('');
    if (nospace(seq) === n) return {tier: 3, label: '会社名・屋号（登録名の語の並び）'};
    if (core.length >= 3 && companyCore(seq) === core) coreSeq = true;
  }
  if (coreSeq) return {tier: 2, label: '会社名（登録名の語の並び・法人格の有無のみ違う）'};
  if (core.length >= 4 && hasCJK(core) && nospace(String(regName).normalize('NFKC').toLowerCase()).replace(/[・,.、。]/g, '').includes(core)) return {tier: 1, label: '会社名（部分一致）'};
  return {tier: 0};
}

// ------------------------------------------------------------------ 登録確認（調査）
// 会社名・屋号、電話、代表者をそれぞれ検索し、検索語と結果をすべて記録する
async function investigate(ofza, item) {
  const s = ofza.s;
  const inv = {searches: [], skips: [], candidates: [], confirmed: [], errors: [], incomplete: [], site: null, phones: [], names: [], reps: [], todoTabSet: !!ofza.s.todo_api};
  // 一覧にある名前・電話・代表者の検索と、公式サイトの読み込みを同時に始める（v1.5.6）
  // 検索の記録は、今までと同じ順番（会社名・屋号 → 電話 → 代表者、それぞれ一覧の分 → サイトの分）で並べる
  const siteUrl = siteUrlOf(item);
  if (!item.url && siteUrl) { inv.siteFrom = item.url2 ? 'URL2' : 'LP'; inv.siteUrl = siteUrl; }   // URL の列が空で、URL2・LP のページを読んだとき（v1.5.13）
  const sitePromise = startSite(item.__orig || item, s, ofza.dbgTag);   // 先読みで始まっていれば、それを使う
  const cand = new Map();  // id -> {id, group, via: Set}
  const slots = {name: [], phone: [], rep: []};   // 記録の並び（グループごと）
  const runSearch = async (slot, kind, query, exactTest, nearTest) => {
    const entry = {kind, query};
    slot.push(entry);
    try {
      const rows = await ofza.rawSearch(query);
      const exact = rows.filter(r => exactTest(r));
      // 完全一致ではないが、法人格の有無だけが違う名前（同じ事業者とは断定せず、候補として確認に回す）
      const near = nearTest ? rows.filter(r => !exact.includes(r) && nearTest(r)) : [];
      for (const r of exact.concat(near)) {
        const c = cand.get(r.id) || {id: r.id, group: r.customer_group_id, name: r.name, via: new Set(), row: r};
        c.via.add(kind);
        cand.set(r.id, c);
        // 候補が見つかった時点で登録の読み込みを始める（ほかの検索が終わるのを待たない）。v1.5.15
        if (!c.readP) c.readP = ofza.read(c.id, c.group).then(rec => ({rec}), e => ({e}));
      }
      const rest = rows.filter(r => !exact.includes(r) && !near.includes(r));
      Object.assign(entry, {exact: exact.map(r => r.id), near: near.map(r => r.id), others: rest.length, otherList: rest.slice(0, 3).map(r => `ID ${r.id}「${r.name}」`)});
    } catch (e) {
      entry.error = e.message;
      inv.errors.push(e);
      if (e.code === 'login' || e.code === 'tab') throw e;
    }
  };
  const repColS = await ofza.findCol(/代表者/);
  // 写しで当たりの無い検索は OFZA に送らない（v1.5.27）。must の検索（会社名そのもの・電話の数字だけ）は必ず送る
  const useMirror = mirrorReady(s) && !item.__full;   // 番号が移った登録が見つかったときの検索し直しは、写しを使わず全部 OFZA で（v1.5.28）
  inv.mirror = useMirror ? {label: mirrorLabel(), skipped: 0, sent: 0} : null;
  const viaMirror = (must, type, slot, kind, q, ...rest) => {
    if (useMirror && !must) {
      const hit = type === 'phone' ? mirrorHasPhone(q) && (q === digits(q) || mirror.sep.has(digits(q))) : mirrorHasName(q);
      if (!hit) { slot.push({kind, query: q, notRun: `写しに当たりが無いため OFZA では検索しませんでした`}); inv.mirror.skipped++; perf.mirrorSkip = (perf.mirrorSkip || 0) + 1; return Promise.resolve(); }
    }
    if (useMirror) inv.mirror.sent++;
    return runSearch(slot, kind, q, ...rest);
  };
  // 1) 会社名・屋号（完全一致。スペースあり／なし）＋ 法人格を除いた名前
  const nameTasks = (n) => {
    const t = [];
    if (!/[\s　]/.test(n.value)) slots.name.push({kind: n.kind, query: '', note: `「${cleanName(n.value)}」は空白を含まないため、スペースあり／なしは同じ文字列です`});
    const core = companyCore(n.value);
    // 完全一致＝登録名そのもの、または登録名を「/」で区切った名前のどれかと、検索した文字列が同じ
    const vars = nameVariants(n.value);
    vars.forEach((q, vi) => t.push(viaMirror(n.must && vi === 0, 'name', slots.name, n.kind, q, r => nameParts(r.name).includes(cleanName(q)) || nameMatch(r.name, q).tier === 3, r => core.length >= 2 && (nameParts(r.name).some(p => companyCore(p) === core) || nameMatch(r.name, n.value).tier >= 2))));
    // 法人格を除いた名前でも検索する（「代表者名＋会社名」「会社名（株）」のような登録名も候補に出すため）
    // 候補にするのは強い一致（完全一致・法人格の有無だけ違う・名前のまとまりが同じ）だけ。英字だけの短い名前（4文字以下）では検索しない
    const bare = cleanName(String(n.value).normalize('NFKC').replace(new RegExp('(' + LEGAL + '|\\(株\\)|\\(有\\)|㈱|㈲)', 'g'), ' ').replace(EN_LEGAL_RE, ' '));   // 英語の法人格（Inc. など）も除く（v1.5.19）
    const shortAscii = !hasCJK(bare) && nospace(bare).length <= 4;
    if (bare.length >= 2 && core.length >= 2 && !shortAscii && !vars.some(v => nospace(v) === nospace(bare))) t.push(viaMirror(false, 'name', slots.name, `${n.kind}（法人格を除いた名前）`, bare, r => nameMatch(r.name, n.value).tier >= 3));
    return t;
  };
  // 2) 電話（完全一致。ハイフン・スペースあり／なし。先頭の0は残す）
  const phoneTasks = (p) => {
    const d = digits(p.value);
    if (phoneVariants(p.value).length === 1) slots.phone.push({kind: p.kind, query: '', note: `「${p.value}」は表記に区切り（ハイフン・空白）が無いため、数字だけで検索しました（区切り位置は推測で作りません）`});
    return phoneVariants(p.value).map((q, vi) => viaMirror(p.must && vi === 0, 'phone', slots.phone, p.kind, q, r => [r.tel_1, r.tel_2, r.tel_3, r.tel_4].some(t => digits(t) === d)));
  };
  // 3) 代表者（完全一致。姓名のスペースあり／なし）
  // OFZA の検索欄（顧客名・電話番号が対象）に代表者名を入れて検索し、顧客名（「/」区切りの各名前を含む）
  // または「代表者」の項目が、検索した文字列と同じものを完全一致とする
  const repTasks = (rp) => {
    const v = repVariants(rp.value);
    if (s.rep_search !== 'search') {
      for (const q of v.list) slots.rep.push({kind: rp.kind, query: q, notRun: '代表者名の検索は未実施（設定「代表者名の検索」が未実施）'});
      inv.incomplete.push('代表者検索が未実施');
      return [];
    }
    if (v.note) slots.rep.push({kind: rp.kind, query: '', note: v.note});
    return v.list.map(q => viaMirror(false, 'name', slots.rep, rp.kind, q, r => regParts(r.name).some(p => nameKey(p) === nameKey(q)) || (repColS && nameKey(r[repColS]) === nameKey(q))));
  };
  const names = [], phones = [], reps = [];
  // must：写しに当たりが無くても必ず OFZA で検索する（会社名そのもの〔無ければ屋号〕・一覧の電話の数字だけ）
  if (item.companyNote) inv.skips.push(`一覧の会社名「${item.companyNote}」は法人格だけなので、会社名として使いません（屋号・サイトの名前を使います）`);
  if (item.yagoNote) inv.skips.push(`一覧の屋号「${item.yagoNote}」は法人格だけなので、屋号として使いません`);
  if (item.company) names.push({kind: '会社名', value: item.company, must: true});
  if (item.yago) names.push({kind: '屋号', value: item.yago, must: !item.company});
  // 「医療法人○○会 △△歯科」→「△△歯科」など、医院の名前でも検索する（写しで当たったときだけ OFZA へ）
  for (const base of [item.company, item.yago]) for (const cn of clinicNames(base)) if (!names.some(x => nameKey(x.value) === nameKey(cn))) names.push({kind: '医院名（法人名を除く）', value: cn});
  if (digits(item.phone).length >= 9 && !isDummyPhone(item.phone)) phones.push({kind: '電話（一覧）', value: item.phone, must: true});
  if (item.rep) reps.push({kind: '代表者（一覧）', value: item.rep});
  // 一覧の分（サイトの読み込みと同時に）
  const first = [...names.flatMap(nameTasks), ...phones.flatMap(phoneTasks), ...reps.flatMap(repTasks)];
  await Promise.all(first);
  const w0 = Date.now();
  const siteRes = await sitePromise;   // 一覧の分の検索が終わってから、サイトを待った時間を測る
  if (siteUrlOf(item)) { perf.siteWaitN++; perf.siteWaitMs += Date.now() - w0; const dc = dbgCompany(ofza.dbgTag); if (dc) dc.siteWaitMs = Date.now() - w0; }
  sitePre.delete(item.__orig || item);
  inv.site = siteRes;
  const site = inv.site || {phones: []};
  // 公式サイトに書かれた事業者名（会社概要の表 → 構造化データ → サイト名 → コピーライト → タイトルの順に最大3つ）・電話・代表者
  const more = [];
  let added = 0;
  for (const n of (site.names || [])) {
    if (added >= 3) break;
    if (names.some(x => nospace(x.value) === nospace(n.value))) continue;
    // 一覧に会社名・屋号が無いときは、サイトの1つ目の名前を「会社名そのもの」として必ず OFZA で検索する（写しの有無にかかわらず）
    const nn = {kind: n.source === '会社概要' ? '正式名（サイト）' : `名前（サイトの${n.source}）`, value: n.value, must: !item.company && !item.yago && added === 0};
    names.push(nn); more.push(...nameTasks(nn)); added++;
  }
  const listHadPhone = phones.length > 0;
  for (const c of site.phones.filter(c => !isDummyPhone(c.digits)).slice(0, 2)) if (!phones.some(p => digits(p.value) === c.digits)) {
    // 一覧に電話が無いときは、サイトの1つ目の電話（数字だけ）を必ず OFZA で検索する
    const pp = {kind: '電話（サイト）', value: c.display, must: !listHadPhone && !phones.some(p => p.kind === '電話（サイト）')};
    phones.push(pp); more.push(...phoneTasks(pp));
  }
  if (site.rep && !reps.some(r => nospace(r.value) === nospace(site.rep))) { const rr = {kind: '代表者（サイト）', value: site.rep}; reps.push(rr); more.push(...repTasks(rr)); }
  await Promise.all(more);
  inv.names = names; inv.phones = phones; inv.reps = reps;
  if (!names.length) inv.skips.push('会社名・屋号なし・検索省略');
  if (!phones.length) inv.skips.push('電話なし・検索省略');
  if (!reps.length) inv.skips.push('代表者不明・検索省略');
  inv.searches.push(...slots.name, ...slots.phone, ...slots.rep);
  // 4) 候補の突き合わせ：会社・屋号、電話、代表者、URL、所在地のうち2つ以上が合うときだけ同じ事業者とみなす
  const knownNames = names.map(n => n.value);
  const knownPhones = phones.map(p => digits(p.value));
  const knownReps = reps.map(r => r.value);
  const urlCol = await ofza.findCol(new RegExp('^' + (s.url_field || 'URL_1') + '$'));
  const repCol = await ofza.findCol(/代表者/);
  const addrCol = await ofza.findCol(/住所|所在地/);
  const allCols = await ofza.columns();
  const shopName = Object.keys(allCols).find(k => /^(店舗名|屋号|店名)$/.test(k));
  const shopCol = shopName ? allCols[shopName] : null;
  // 候補の登録は同時に読み込む（読み込んだ後の突き合わせは、見つかった順に行う）
  const recs = await Promise.all([...cand.values()].map(c => c.readP || ofza.read(c.id, c.group).then(rec => ({rec}), e => ({e}))));
  perf.invN++;
  let ci = 0;
  for (const c of cand.values()) {
    const got = recs[ci++];
    if (got.e && (got.e.code === 'login' || got.e.code === 'tab')) throw got.e;
    if (got.e) { inv.errors.push(got.e); c.readError = got.e.message; inv.candidates.push(c); continue; }
    const rec = got.rec;
    const ev = [];
    const parts = Array.from(new Set([...nameParts(rec.name), ...(shopCol && rec[shopCol] ? nameParts(rec[shopCol]) : [])]));
    // 名前：登録名と店舗名欄のそれぞれで、いちばん強い一致を根拠にする
    let nm = {tier: 0};
    for (const nobj of names) {
      const n = nobj.value, fromList = nobj.kind === '会社名' || nobj.kind === '屋号';
      const a = nameMatch(rec.name, n);
      if (a.tier > nm.tier || (a.tier && a.tier === nm.tier && fromList && !nm.fromList)) nm = {...a, fromList, by: n};
      if (shopCol && rec[shopCol]) { const b = nameMatch(rec[shopCol], n); if (b.tier > nm.tier) nm = {...b, fromList, by: n, label: b.tier === 4 ? `会社名・屋号（OFZA の「${shopName}」欄）` : `${b.label}（OFZA の「${shopName}」欄）`}; }
    }
    if (nm.tier) ev.push(nm.label);
    c.nameTier = nm.tier;
    c.nameFromList = !!nm.fromList;
    c.nameBy = nm.by || '';
    if ([rec.tel_1, rec.tel_2, rec.tel_3, rec.tel_4].some(t => knownPhones.includes(digits(t)) && digits(t).length >= 9 && !isDummyPhone(t))) ev.push('電話');
    const rparts = regParts(rec.name).concat(shopCol && rec[shopCol] ? regParts(rec[shopCol]) : []);
    if ((repCol && rec[repCol] && knownReps.some(r => nameKey(r) === nameKey(rec[repCol]))) || knownReps.some(r => nameKey(r).length >= 2 && rparts.some(p => nameKey(p) === nameKey(r)))) ev.push('代表者');
    // 顧客の Memo タブに、代表者名がひとまとまりで書かれている（「木島 康平　TEL1」など）（v1.5.19）
    // 3文字以上の漢字・かなを含む名前だけ。文の途中の一部分では見ない（行頭・空白・行末で区切られているとき）
    else if (typeof rec.memo === 'string' && rec.memo && knownReps.some(r => {
      const k = nameKey(r);
      if (k.length < 3 || !hasCJK(k)) return false;
      return String(rec.memo).normalize('NFKC').split(/\r?\n/).some(line => nameTokens(line).some(tok => nameKey(tok) === k) || line.replace(/[\s　]+/g, ' ').split(' ').map(nameKey).some((w, i, ws) => w === k || (i + 1 < ws.length && w + ws[i + 1] === k)));
    })) ev.push('代表者（OFZA の Memo）');
    if (urlCol && rec[urlCol] && item.url && urlKey(rec[urlCol]) && urlKey(rec[urlCol]) === urlKey(item.url)) ev.push(portalOf(item.url) ? `URL（${portalOf(item.url).name}のページが同じ）` : 'URL');
    // URL2・LP：登録の URL とパスまで同じときだけ根拠にする（URL と合わせて1つの根拠。v1.5.13）
    else if (urlCol && rec[urlCol] && urlKeyStrict(rec[urlCol])) {
      const hit = [['url2', 'URL2'], ['lp', 'LP']].find(([k]) => item[k] && urlKeyStrict(item[k]) === urlKeyStrict(rec[urlCol]));
      if (hit) ev.push(`URL（一覧の${hit[1]}と同じ）`);
    }
    // 所在地：一覧の住所列・サイトの所在地の先頭12文字が、OFZA の住所の先頭と同じとき（短すぎる住所は根拠にしない）
    const knownAddrs = [item.address, inv.site && inv.site.address].filter(a => a && nospace(a).length >= 10);
    if (addrCol && rec[addrCol] && knownAddrs.some(a => nospace(rec[addrCol]).startsWith(nospace(a).slice(0, 12)))) ev.push('所在地');
    // 一致率（v1.5.24）：会社名・電話・URL・代表者・住所のうち、両方に値がある項目だけで比べ、重みを付けて割合を出す
    c.match = matchScore({nm, ev, rec, knownPhones, knownReps, knownAddrs, item, inv, urlCol, repCol, addrCol});
    const sameRatio = Math.max(0, Math.min(100, s.same_ratio ?? 50)) / 100;
    c.rec = rec; c.evidence = ev; c.same = ev.length >= 2 && c.match.ratio >= sameRatio;
    const lowMatch = !c.same && ev.length <= 1 && c.match.ratio < sameRatio;
    // 弱い候補（v1.5.7）：名前だけの一致で、その名前がサイトから読んだ名前（略称など）・英字4文字以下・部分一致などの弱い一致のもの
    // 同じ事業者とは見なさず、「確認できない候補」としても扱わない（止めない）。検索の記録には参考として残す
    const shortAscii = (t) => { const k = companyCore(t); return !!k && !hasCJK(k) && k.length <= 4; };
    // ただし、一覧の会社名（法人格を含む）そのものが登録名の中の名前と同じなら、英字が短くても弱い候補にしない（v1.5.18。
    // 「株式会社LbyT」のような会社を、別の登録と見なして新規登録・送付OKにしないため）
    const fullHit = names.some(nobj => (nobj.kind === '会社名' || nobj.kind === '屋号') && (new RegExp(LEGAL).test(String(nobj.value).normalize('NFKC')) || new RegExp(EN_LEGAL_RE.source, 'i').test(String(nobj.value).normalize('NFKC'))) && rparts.some(p => nameKey(p) === nameKey(nobj.value)));
    c.fullNameHit = fullHit;
    c.weak = !c.same && ev.length === 1 && c.nameTier > 0 && !fullHit && (!c.nameFromList || shortAscii(c.nameBy) || c.nameTier <= 2);
    // 別の事業者（v1.5.24）：一致は1項目以下・一致率が基準より低く、住所か URL が違う、または（法人格の無い店名などで）電話が違う
    // ありきたりな店名（そらいろ歯科・鈴木歯科医院など）の別の店で、成約済みなどを理由に止めないため。
    // 「株式会社LbyT」のように法人格まで含めて会社名そのものが同じ登録は、電話が違うだけでは別の事業者にしない（住所か URL が違うときだけ）
    const conflicts = c.match.fields.filter(f => f.result === 'conflict' && f.strong).map(f => f.name);
    // 法人どうし（両方に法人格があり、法人格を除いた名前が同じ）も、電話が違うだけでは別の事業者にしない
    const hasLegal = (t) => { const v = String(t || '').normalize('NFKC'); return new RegExp(LEGAL).test(v) || /\(株\)|\(有\)|㈱|㈲/.test(v) || new RegExp(EN_LEGAL_RE.source, 'i').test(v); };
    const legalCoreHit = names.some(nobj => (nobj.kind === '会社名' || nobj.kind === '屋号') && hasLegal(nobj.value) && companyCore(nobj.value)
      && rparts.some(p => hasLegal(p) && companyCore(p) === companyCore(nobj.value)));
    c.diff = lowMatch && (conflicts.includes('住所') || conflicts.includes('URL') || (conflicts.includes('電話') && !fullHit && !legalCoreHit));
    c.diffBy = conflicts;
    if (c.diff) c.weak = true;   // 判定に使わない扱いは弱い候補と同じ
    c.url = s.detail_url_template ? s.detail_url_template.replace('{id}', String(c.id)) : '';
    inv.candidates.push(c);
    if (c.same) inv.confirmed.push(c);
  }
  // 電話番号が移った登録（v1.5.28）：電話番号だけが合い、ほかの項目（名前の業種・URL・所在地）が違う登録
  // （歯科の番号で飲食店の登録、URL も所在地も別の登録など）は、番号が別の事業者に移ったものとみなし、同じ事業者とは見なさない。
  // 名前・URL・所在地・代表者のどれか1つでも合えば、電話番号と合わせて2項目なので、今までどおり同じ事業者の判定（一致率）に回る。そのときは今の情報（一覧・公式サイトの名前・電話）で、
  // 写しで省いた検索も含めて全部 OFZA で検索し直し、今の事業者の登録が別にないか確かめる
  const curNames = names.map(n => n.value).join(' ');
  for (const c of inv.candidates) {
    if (!c.rec || c.same || !c.evidence || c.evidence.length !== 1 || c.evidence[0] !== '電話') continue;
    const ic = industryConflict(curNames, [c.rec.name, shopCol && c.rec[shopCol]].filter(Boolean).join(' '));
    const other = (c.diffBy || []).filter(x => x === 'URL' || x === '住所');   // 一致率で「別の事業者」になった理由（URL・住所が違う）
    if (!ic && !(c.diff && other.length)) continue;
    c.moved = [ic ? `名前の業種が違う（${ic}）` : '', ...other.map(x => `${x === '住所' ? '所在地' : x}が違う`)].filter(Boolean).join('・');
    c.diff = true; c.weak = true; if (ic) c.diffBy = [...(c.diffBy || []), `名前の業種（${ic}）`];
  }
  inv.moved = inv.candidates.filter(c => c.moved);
  inv.shopName = shopName || '';
  if (inv.moved.length) {
    if (!item.__full && inv.mirror && inv.mirror.skipped) return investigate(ofza, {...item, __full: true, __orig: item.__orig || item});
    inv.skips.push(`電話番号が同じ登録（${inv.moved.map(c => `ID ${c.id}「${c.rec.name}」`).join('、')}）は${inv.moved[0].moved}ため、番号が別の事業者に移ったものとみなし、同じ事業者とは見なしません` + (item.__full ? '。今の情報で、写しを使わずに全部の検索を OFZA で行い直しました' : ''));
  }
  // 同じ事業者の登録が複数あるときの優先順位：名前の一致の強さ → 一致した項目の数 → 電話・URL の一致
  // 1位が1件に決まれば、その登録に書く（成約済み・禁止・ToDo・履歴・送付記録は、全部の登録で確かめる）
  if (inv.confirmed.length > 1) {
    const score = (c) => [c.nameTier || 0, c.evidence.length, c.evidence.some(e => e === '電話') ? 1 : 0, c.evidence.some(e => e.startsWith('URL')) ? 1 : 0];
    const cmp = (a, b) => { const x = score(a), y = score(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
    inv.confirmed.sort(cmp);
    if (cmp(inv.confirmed[0], inv.confirmed[1]) < 0) inv.primary = inv.confirmed[0];
  }
  return inv;
}
// ------------------------------------------------------------------ OFZA の写し（v1.5.27）
// 「OFZA API 全件ナビ」（OFZA の全件を写したスプレッドシート）の ID・名前・電話だけを、ブラウザーの中（IndexedDB）に持つ。
// 検索の前に写しで確かめ、写しに当たりの無い検索は OFZA で行わない（ただし会社名そのもの・電話の数字だけは必ず OFZA で検索する）。
// 写しはあくまで「どの検索を OFZA に送るか」を決めるためだけに使い、同じ事業者かどうか・成約済みかどうかは、必ず OFZA の登録を読んで決める
const MIRROR_GAS_VERSION = 4;
const mirror = {ready: false, date: '', count: 0, names: '', phones: null, sep: new Set(), syncedAt: 0, navId: ''};
const phoneKey = (d) => d.length * 1e11 + Number(d);   // 先頭の0の有無を区別するため桁数も入れる
function mirrorReady(s) { return !!(s && s.mirror_enabled && mirror.ready && mirror.count > 0); }
// 名前：写しの名前（全角半角・大小・空白をそろえた形）のどれかに、検索する言葉が含まれるか（OFZA の検索〔部分一致〕で何か出るか）
function mirrorHasName(q) {
  const k = nameKey(q);
  if (k.length < 2) return true;   // 短すぎる言葉は判断しない（OFZA で検索する）
  return mirror.names.indexOf(k) !== -1;
}
// 電話：写しの Phone_1〜4（数字だけにした形）に、同じ番号があるか
function mirrorHasPhone(q) {
  const d = digits(q);
  if (d.length < 9) return true;
  const a = mirror.phones, x = phoneKey(d);
  let lo = 0, hi = a.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] === x) return true; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return false;
}
// 写しを作る（rows：[ID, 名前, Phone_1, Phone_2, Phone_3, Phone_4]）
function mirrorBuild(rows, date) {
  const names = [], ph = [], sep = new Set();
  for (const r of rows) {
    const k = nameKey(r[1]); if (k) names.push(k);
    for (let i = 2; i < 6; i++) {
      const raw = String(r[i] || ''); const d = digits(raw);
      if (d.length >= 9 && d.length <= 15) { ph.push(phoneKey(d)); if (/[^\d]/.test(raw.trim())) sep.add(d); }
    }
  }
  const phones = Float64Array.from(ph).sort();
  return {names: '\n' + names.join('\n') + '\n', phones, sep, count: rows.length, date};
}
function mirrorSet(m) { Object.assign(mirror, {ready: true, date: m.date, count: m.count, names: m.names, phones: m.phones, sep: m.sep, syncedAt: m.syncedAt || Date.now(), navId: m.navId || ''}); }
// IndexedDB（拡張機能の中の保存場所）
function mirrorDb() {
  return new Promise((res, rej) => { const r = indexedDB.open('ofza-mirror', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function mirrorSave(m) {
  const db = await mirrorDb();
  await new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put({date: m.date, count: m.count, names: m.names, phones: m.phones.buffer, sep: [...m.sep], syncedAt: m.syncedAt, navId: m.navId}, 'v1'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
}
async function mirrorLoad() {
  if (mirror.ready) return true;
  try {
    const db = await mirrorDb();
    const v = await new Promise((res, rej) => { const tx = db.transaction('kv', 'readonly'); const g = tx.objectStore('kv').get('v1'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); });
    db.close();
    if (!v) return false;
    mirrorSet({...v, phones: new Float64Array(v.phones), sep: new Set(v.sep || [])});
    return true;
  } catch (e) { return false; }
}
// 写しを新しくする：全件ナビの「今回更新日」が、持っている写しと同じなら読み直さない
async function mirrorSync(s, progress = () => {}, force = false) {
  const navId = String(s.mirror_nav_id || '').trim();
  if (!navId) throw new Error('写し（全件ナビ）の URL か ID が設定されていません');
  await mirrorLoad();
  const meta = await gasCall(s, {action: 'mirrorMeta', navId});
  if (!meta.scriptVersion || meta.scriptVersion < MIRROR_GAS_VERSION) throw new Error('スプレッドシート側のスクリプトが古い版です（写しは第4版が必要）。「スクリプトをコピー」で写した中身に貼り直し、「デプロイを管理」→ 新バージョンでデプロイしてください');
  const stamp = `${meta.updated}／${meta.latestCall}／${meta.total}`;
  if (!force && mirror.ready && mirror.date === stamp && mirror.navId === navId) return {same: true, count: mirror.count, date: stamp};
  const rows = [];
  let n = 0;
  for (const part of meta.parts) {
    n++;
    for (let offset = 0; ; ) {
      progress(`写しを読み込んでいます（${n}/${meta.parts.length}：${part.name}・${rows.length.toLocaleString()} 件）`);
      const r = await gasCall(s, {action: 'mirrorPart', navId, partId: part.id, offset, limit: 25000});
      for (const x of r.rows || []) rows.push(x);
      offset += (r.rows || []).length;
      if (r.done || !(r.rows || []).length) break;
    }
  }
  const m = {...mirrorBuild(rows, stamp), syncedAt: Date.now(), navId};
  mirrorSet(m);
  await mirrorSave(m);
  return {same: false, count: m.count, date: stamp};
}
const mirrorLabel = () => mirror.ready ? `写し（${String(mirror.date).split('／')[0] || '日付不明'} 時点・${mirror.count.toLocaleString()} 件）` : '写し（未読み込み）';

// ------------------------------------------------------------------ 一致率（v1.5.24）
// 項目ごとに「一致（○）／一部一致（△）／違う（×）／比べられない（数えない）」を出し、重みの合計で割合を出す
// 重み：電話 3・URL 3・住所 3・会社名 2・代表者 2（電話・URL・住所は「強い項目」：違えば別の事業者の決め手になる）
const MATCH_W = {name: 2, phone: 3, url: 3, rep: 2, addr: 3};
// ドメインが違っても別の事業者とは言えない URL（掲載サイト・SNS・共通のサービス）
const SHARED_HOST_RE = /(^|\.)(instagram\.com|facebook\.com|fb\.com|x\.com|twitter\.com|tiktok\.com|youtube\.com|line\.me|lin\.ee|ameblo\.jp|ameba\.jp|note\.com|google\.com|goo\.gl|g\.page|business\.site|sites\.google\.com|wixsite\.com|jimdofree\.com|jimdo\.com|peraichi\.com|fc2\.com|livedoor\.(jp|blog)|hatenablog\.com|stores\.jp|base\.shop|thebase\.in|shopinfo\.jp|hotpepper\.jp|epark\.jp|tabelog\.com|gnavi\.co\.jp|yahoo\.co\.jp|rakuten\.co\.jp|doctorsfile\.jp|caloo\.jp|haisha-yoyaku\.jp|minkou\.jp|ekiten\.jp)$/i;
const hostOf = (u) => { try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
// 住所から「都道府県」「市区町村」を取り出す
function addrParts(a) {
  const t = nospace(String(a || '').normalize('NFKC')).replace(/^〒?\d{3}-?\d{4}/, '');
  const m = t.match(/^(北海道|東京都|京都府|大阪府|.{2,3}県)?(.+?(?:市|区|町|村|郡))?/);
  return {pref: m && m[1] || '', city: m && m[2] ? m[2].replace(/^(.+?郡)(.+?[町村])$/, '$1$2') : ''};
}
function matchScore({nm, ev, rec, knownPhones, knownReps, knownAddrs, item, inv, urlCol, repCol, addrCol}) {
  const fields = [];
  const push = (name, key, result, strong) => fields.push({name, result, w: MATCH_W[key], strong: !!strong});
  // 会社名：強い一致（完全一致・法人格の違い・区切りの並び）は○、部分一致は△、名前が分かっていて一致しなければ×
  if (nm && nm.tier >= 3) push('会社名', 'name', 'match');
  else if (nm && nm.tier > 0) push('会社名', 'name', 'partial');
  else if (rec.name && (item.company || item.yago)) push('会社名', 'name', 'conflict');
  // 電話：両方に番号があるとき
  const recPhones = [rec.tel_1, rec.tel_2, rec.tel_3, rec.tel_4].map(digits).filter(t => t.length >= 9 && !isDummyPhone(t));
  if (recPhones.length && knownPhones.length) push('電話', 'phone', ev.includes('電話') ? 'match' : 'conflict', true);
  // URL：両方に URL があるとき。掲載サイト・SNS・共通のサービスのドメインは、違っても×にしない
  const recUrl = urlCol && rec[urlCol] ? String(rec[urlCol]) : '';
  const myUrls = [item.url, item.url2, item.lp].filter(Boolean);
  if (recUrl && myUrls.length) {
    if (ev.some(e => e.startsWith('URL'))) push('URL', 'url', 'match', true);
    else {
      const rh = hostOf(recUrl), mh = myUrls.map(hostOf).filter(Boolean);
      const own = (h) => h && !SHARED_HOST_RE.test(h) && !portalOf('https://' + h + '/');
      if (own(rh) && mh.some(own) && !mh.includes(rh)) push('URL', 'url', 'conflict', true);
    }
  }
  // 代表者：両方に代表者名があるとき（OFZA の代表者欄。登録名・Memo の中に見つかったときは○）
  if (ev.some(e => e.startsWith('代表者'))) push('代表者', 'rep', 'match');
  else if (knownReps.length && repCol && rec[repCol] && nameKey(rec[repCol]).length >= 2) push('代表者', 'rep', 'conflict');
  // 住所：両方に住所があるとき。先頭が同じなら○、都道府県か市区町村が違えば×（同じ市区町村で番地だけ違うときは数えない）
  const recAddr = addrCol && rec[addrCol] ? String(rec[addrCol]) : '';
  if (recAddr && knownAddrs.length) {
    if (ev.includes('所在地')) push('住所', 'addr', 'match', true);
    else {
      const r = addrParts(recAddr);
      const diff = knownAddrs.map(addrParts).some(a => (a.pref && r.pref && a.pref !== r.pref) || (a.pref === r.pref && a.city && r.city && a.city !== r.city));
      if (diff) push('住所', 'addr', 'conflict', true);
    }
  }
  const total = fields.reduce((a, f) => a + f.w, 0);
  const got = fields.reduce((a, f) => a + (f.result === 'match' ? f.w : f.result === 'partial' ? f.w / 2 : 0), 0);
  return {fields, ratio: total ? got / total : 0, total};
}

// 同じ事業者の登録のうち、書く・判定に使う登録（1件だけ、または優先順位の1位）。決められなければ null
const primaryOf = (inv) => (inv.confirmed.length === 1 ? inv.confirmed[0] : inv.primary || null);
// 同じ事業者の全部の登録の ToDo・履歴をまとめる（どれか1件にあれば止める）
async function leadStatusAll(ofza, list, now = new Date()) {
  const out = {todo: {items: [], future: [], past: [], unknown: false, text: ''}, hist: null};
  for (const c of list) {
    const ls = await leadStatus(ofza, c, now);
    const tag = (x) => (list.length > 1 ? {...x, field: `ID ${c.id}・${x.field || ''}`, text: `ID ${c.id}：${x.text}`} : x);
    out.todo.items.push(...ls.todo.items); out.todo.future.push(...ls.todo.future.map(tag)); out.todo.past.push(...ls.todo.past);
    if (ls.todo.unknown) { out.todo.unknown = true; out.todo.text = (list.length > 1 ? `ID ${c.id}：` : '') + ls.todo.text; }
    if (!out.hist) out.hist = Object.fromEntries(Object.entries(ls.hist).map(([k, h]) => [k, {...h, hits: [], amb: []}]));
    for (const [k, h] of Object.entries(ls.hist)) { out.hist[k].hits.push(...h.hits.map(tag)); out.hist[k].amb.push(...h.amb.map(tag)); }
  }
  if (out.todo.future.length) out.todo.unknown = false;
  return out;
}
const othersNote = (inv, c) => (inv.confirmed.length > 1 ? `／同じ事業者の登録が ${inv.confirmed.length} 件あり、一致がいちばん強い ID ${c.id} を使います（ほか：${inv.confirmed.filter(x => x !== c).map(x => `ID ${x.id}「${x.rec.name}」一致：${x.evidence.join('・')}`).join('、')}）` : '');

function searchLog(inv) {
  const lines = [];
  for (const x of inv.searches) {
    if (x.note) { lines.push(`［${x.kind}］${x.note}`); continue; }
    if (x.notRun) { lines.push(`［${x.kind}］「${x.query}」→ ${x.notRun}`); continue; }
    if (x.error) { lines.push(`［${x.kind}］「${x.query}」→ 検索できませんでした（${x.error}）`); continue; }
    lines.push(`［${x.kind}］「${x.query}」→ 完全一致 ${x.exact.length} 件${x.exact.length ? '（ID ' + x.exact.join(', ') + '）' : ''}` +
      (x.near && x.near.length ? `／法人格の有無だけ違う ${x.near.length} 件（ID ${x.near.join(', ')}）` : '') + (x.others ? `／それ以外の検索結果 ${x.others} 件（${x.otherList.join('、')}${x.others > 3 ? ' ほか' : ''}）` : ''));
  }
  if (inv.mirror) lines.push(`［写し］${inv.mirror.label}で事前に確かめ、当たりの無い検索 ${inv.mirror.skipped} 件は OFZA で行っていません（会社名そのもの・電話の数字だけは必ず OFZA で検索。見つかった登録は OFZA で読んで確かめます）`);
  for (const k of inv.skips) lines.push(`［省略］${k}`);
  for (const c of inv.candidates) {
    if (c.readError) { lines.push(`［候補］ID ${c.id}：読み込めませんでした（${c.readError}）`); continue; }
    const mt = c.match ? `／一致率 ${Math.round(c.match.ratio * 100)}%（${c.match.fields.map(f => `${f.name}${f.result === 'match' ? '○' : f.result === 'partial' ? '△' : '×'}`).join('・') || '比べられる項目なし'}）` : '';
    lines.push(`［候補］ID ${c.id}「${c.rec.name}」一致：${c.evidence.length ? c.evidence.join('・') : 'なし'}${mt} → ${c.same ? '同じ事業者と判断' : c.diff ? `別の事業者と判断（一致率が基準より低く、${(c.diffBy || []).join('・')}が違う。成約済みなどの判定にも使いません）` : c.weak ? '参考（名前だけの弱い一致：サイトから読んだ名前・短い英字・部分一致。同じ事業者とは見なさず、判定にも使いません）' : '同じ事業者とは確認できず'}${c.url ? '　' + c.url : ''}`);
    const td = todoInfo([c.row, c.rec]);
    if (!inv.todoTabSet) lines.push(`［ToDo（検索結果）］ID ${c.id}：${td.future.length ? '当日以降 ' + fmtTodo(td) : td.unknown ? '日時の読めない ToDo の情報あり（' + td.text + '）' : td.items.length ? '当日以降のものなし（' + td.text + '）' : 'なし'}／ToDo タブの読み取りは未設定`);
  }
  if (inv.siteFrom) lines.push(`［サイト］URL の列が空のため、一覧の${inv.siteFrom}のページ（${inv.siteUrl || ''}）を公式サイトとして読みました`);
  if (inv.site && inv.site.portal && !inv.site.skipped) lines.push(`［サイト］${inv.site.portal}のページです（公式サイトではありません）。下の階層は読まず、このページの店名・電話番号だけを使います`);
  if (inv.site && inv.site.notes) for (const n of inv.site.notes) lines.push(`［サイト］${n}`);
  if (inv.site) lines.push(inv.site.ok ? `［サイト］読み取り：電話 ${inv.site.phones.map(p => p.display).join('、') || 'なし'}／代表者 ${inv.site.rep || '不明'}／正式名 ${inv.site.officialName || '不明'}／ページに書かれた名前 ${(inv.site.names || []).map(n => `${n.value}（${n.source}）`).join('、') || 'なし'}／所在地 ${inv.site.address || '不明'}` : '［サイト］開けませんでした');
  return lines.join('\n');
}

// ------------------------------------------------------------------ 画面誘導・商談・問い合わせ・送付の記録（年が分からない記録は判定不可）
const HISTORY_DATE_PATS = [
  ['ymd', /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/], ['ymd', /(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/],
  ['ymd', /(?<!\d)(\d{2})[\/.](\d{1,2})[\/.](\d{1,2})(?!\d)/], ['md', /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日/],
  ['md', /(?<![\d\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/], ['ymd', /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/],
];
// 行の中の最初の日付。年が書かれていれば certain、無ければ「今日以前でいちばん近い日」と「その1年前」の両方を返す
function historyLineDate(line, now = new Date()) {
  for (const [order, re] of HISTORY_DATE_PATS) {
    const m = line.match(re);
    if (!m) continue;
    if (order === 'ymd') {
      let y = +m[1]; if (y < 100) y += 2000;
      const d = new Date(y, +m[2] - 1, +m[3]);
      if (isNaN(d) || d.getMonth() !== +m[2] - 1) continue;
      return {date: d, certain: true};
    }
    const d0 = dateFromParts('mm/dd', m[1], m[2], null, now);
    if (!d0) continue;
    const d1 = new Date(d0.getFullYear() - 1, d0.getMonth(), d0.getDate());
    return {date: d0, alt: d1, certain: false};
  }
  return null;
}
const monthsAgo = (n, now) => periodStart({resend_value: n, resend_unit: 'month'}, now);
const splitKw = (t) => String(t || '').split(/[,、，\n]+/).map(k => k.trim().normalize('NFKC')).filter(Boolean);
// 記録の種類ごとの期間（設定の値と単位。古い設定の history_months があればそれを使う）
function catPeriod(s, k, now) {
  const d = DEFAULT_SETTINGS;
  const v = s[k + '_period_value'] ?? (s.history_months ?? d[k + '_period_value']);
  const u = s[k + '_period_unit'] || (s[k + '_period_value'] === undefined && s.history_months ? 'month' : d[k + '_period_unit']);
  return {start: periodStart({resend_value: v, resend_unit: u}, now), period: `${v}${u === 'day' ? '日' : 'か月'}`};
}
// 送付の期間：sent_rule（{from, months}）があれば、その日から後の記録だけ months か月で見る（送付ハブの決まり。前の記録は今までどおり）
function sentPeriod(s, now) {
  const start = periodStart(s, now), rule = s.sent_rule, from = rule && Date.parse(String(rule.from || '').replace(/\//g, '-') + 'T00:00:00');
  if (start === null || !from || !(rule.months > 0)) return {start, period: periodLabel(s)};
  const start2 = Math.max(monthsAgo(rule.months, now), from);
  return start2 < start ? {start: start2, period: `${rule.months}か月`} : {start, period: periodLabel(s)};
}
function historyCats(s, now) {
  const core = String(s.record_text || '').split('{日付}').join(' ').replace(/\s+/g, ' ').trim();
  return [
    {key: 'meeting', label: 'Zoom・商談', bm: '商談済みNG', kws: splitKw(s.meeting_keywords), ...catPeriod(s, 'meeting', now)},
    {key: 'screen', label: '画面誘導', bm: '画面誘導NG', kws: splitKw(s.screen_keywords), ...catPeriod(s, 'screen', now)},
    {key: 'inquiry', label: '問い合わせ', bm: '判定不可NG', kws: splitKw(s.inquiry_keywords), ...catPeriod(s, 'inquiry', now)},
    {key: 'sent', label: '送付', bm: '送付1月以内NG', kws: Array.from(new Set([...splitKw(s.sent_keywords), 'リスト送付済み', ...(core.length >= 2 ? [core.normalize('NFKC')] : [])])), ...sentPeriod(s, now)},
  ];
}
// texts：[{field, text}]。言葉のある行ごとに、期間内か（hits）・年が分からず期間内か決められないか（amb）を返す
// 行の中の日付を全部（位置つき）。重なるものは、先に見つかった書き方を使う
function historyDatesIn(line, now = new Date()) {
  const out = [];
  for (const [order, re0] of HISTORY_DATE_PATS) {
    const re = new RegExp(re0.source, 'g');
    let m;
    while ((m = re.exec(line))) {
      const st = m.index, en = m.index + m[0].length;
      if (out.some(o => st < o.end && en > o.start)) continue;
      const d = historyLineDate(m[0], now);
      if (d) out.push({...d, start: st, end: en, text: m[0]});
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
// 言葉の位置に対応する日付：言葉より前でいちばん近い日付、無ければ言葉より後でいちばん近い日付
function dateForKeyword(dates, pos, len) {
  const before = dates.filter(d => d.end <= pos);
  if (before.length) return before[before.length - 1];
  const after = dates.filter(d => d.start >= pos + len);
  return after.length ? after[0] : null;
}
// 長い行は、言葉のまわりだけを見せる
const snippetAt = (line, pos, len) => (line.length <= 90 ? line.trim() : (pos > 40 ? '…' : '') + line.slice(Math.max(0, pos - 40), pos + len + 40).trim() + (pos + len + 40 < line.length ? '…' : ''));
function historyScan(texts, s, now = new Date()) {
  const cats = historyCats(s, now);
  const out = {};
  for (const c of cats) out[c.key] = {label: c.label, bm: c.bm, period: c.period, hits: [], amb: []};
  for (const {field, text} of texts) {
    // 日付だけの行の下に記録を書く形（例：「2026/12/04 GMAP MV新山」の次の行に「メール送付済み」）：
    // 日付のない行は、すぐ上（3行以内）の日付のある行の、いちばん後ろの日付で判定する（赤塚さんの決定 12/22）
    let carry = null, ln = -1;
    for (const raw of String(text || '').split(/\r?\n/)) {
      ln++;
      const line = raw.normalize('NFKC');
      const low = line.toLowerCase();
      const own = historyDatesIn(line, now);
      if (own.length) carry = {d: own[own.length - 1], ln};
      let dates = own.length ? own : (carry && ln - carry.ln <= 3 ? [{...carry.d, start: -1, end: -1, carried: true}] : own);
      for (const c of cats) {
        if (c.start === null || !c.kws.some(k => low.includes(k.toLowerCase()))) continue;
        if (s.history_fields && !(s.history_fields[c.key] || []).includes(field)) continue;   // この種類で見ない欄
        // 言葉が出てくる所ごとに、そのすぐ前の日付で判断する（1行に何件も書かれた備考のため）
        // 同じ日付の記録は1回だけ数える（「zoom商談」「リスト送付済み」のように言葉が重なっても1件）
        const seenD = new Set();
        for (const k of c.kws) {
          const kl = k.toLowerCase();
          for (let pos = low.indexOf(kl); pos >= 0; pos = low.indexOf(kl, pos + kl.length)) {
            const d = dateForKeyword(dates, pos, kl.length);
            const dk = d ? d.start : 'none';
            if (seenD.has(dk)) continue;
            seenD.add(dk);
            const rec = {field, line: snippetAt(line, pos, kl.length) + (d && d.carried ? `（日付は上の行の ${d.text}）` : '')};
            if (!d) { out[c.key].amb.push({...rec, why: '日付が書かれていない'}); continue; }
            if (d.certain) { if (d.date.getTime() >= c.start) out[c.key].hits.push({...rec, date: d.date}); continue; }
            const in0 = d.date.getTime() >= c.start, in1 = d.alt.getTime() >= c.start;
            if (in0 && in1) out[c.key].hits.push({...rec, date: d.date});
            else if (in0) out[c.key].amb.push({...rec, why: `年が書かれていないため（${d.text}）、期間内か決められない`});
          }
        }
      }
    }
  }
  return out;
}
// 履歴を探す欄：全部の備考（各所属の備考・情報・課・メモ・記録・履歴・問い合わせ の付く項目、書き込む欄）と、顧客の Memo
const MEMO_FIELD_RE = /備考|情報|課|メモ|記録|履歴|問い?合わ?せ|memo|note/i;
function memoFieldNames(cols, s, kind) {
  // 欄を選んでいれば、その欄（kind を指定すればその種類の欄、無ければ全種類の欄）
  if (s.history_fields) {
    const pick = kind ? (s.history_fields[kind] || []) : HISTORY_KEYS.flatMap(k => s.history_fields[k] || []);
    return [...new Set(pick)].filter(f => cols[f]);
  }
  const fields = new Set(Object.values(AFFILIATIONS));
  for (const n of Object.keys(cols)) if (MEMO_FIELD_RE.test(n)) fields.add(n);
  if (s.record_field) fields.add(s.record_field);
  return [...fields].filter(f => cols[f]);
}
async function memoTexts(ofza, rec) {
  const cols = await ofza.columns();
  const out = memoFieldNames(cols, ofza.s).map(f => ({field: f, text: String(rec[cols[f]] || '')}));
  // 項目の一覧に無い Memo（顧客の Memo タブなど）も見る（欄を選んでいるときは、Memo を選んだ種類があるときだけ）
  const wantMemo = !ofza.s.history_fields || HISTORY_KEYS.some(k => (ofza.s.history_fields[k] || []).includes('Memo'));
  if (wantMemo) for (const k of Object.keys(rec || {})) if (/^(memo|memos|note|notes|remarks?)$/i.test(k) && typeof rec[k] === 'string' && rec[k].trim()) out.push({field: 'Memo', text: rec[k]});
  return out;
}

// ToDo：日時が当日以降なら「ToDo予約中」（当日より前の ToDo は昔の残りとして、送付・提案してよい）
// 検索結果・顧客の情報では名前に todo を含む項目を、ToDo タブのデータ（all）では全部の項目を見る。作成・更新・削除の日時は見ない
// 日時が読めない ToDo の情報（件数など）があれば「確かめられない」として要確認にする
function todoInfo(objs, now = new Date(), opts = {}) {
  const items = [];
  const walk = (v, path, depth) => {
    if (v === null || v === undefined || depth > 6) return;
    if (typeof v === 'object') { for (const k of Object.keys(v)) walk(v[k], path ? path + '.' + k : k, depth + 1); return; }
    const t = String(v).trim();
    if (t && !/^(0|false|null|undefined|\[\]|\{\})$/i.test(t)) items.push({path, text: t});
  };
  for (const o of objs) {
    if (!o || typeof o !== 'object') continue;
    if (opts.all) walk(o, '', 0);
    else for (const k of Object.keys(o)) if (/todo/i.test(k)) walk(o[k], k, 0);
  }
  // 予定の日時として見る項目：設定で覚えた項目（画面の ToDo の日時と同じ値の項目）。覚えていなければ、名前から推し量る
  // 作成・更新・削除・有効期限・ロックなど、予定ではない日時は見ない
  const NOT_PLAN = /created|updated|deleted|expire|lock|limit|last|login|token|read|seen|notif|server|now|登録日|更新日/i;
  const keyRe = opts.dateKey ? new RegExp('^' + opts.dateKey.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\d+') + '$') : null;
  const isPlan = (p) => (keyRe ? keyRe.test(p) : !NOT_PLAN.test(p));
  // 送付日（記録の画面では送付日、照合・自動処理では今日）より前の ToDo は見ない（昔の残り）
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const future = [], past = [];
  for (const it of items) {
    if (!isPlan(it.path)) continue;
    const m = it.text.normalize('NFKC').match(/(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2}))?/);
    if (!m) continue;
    const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
    if (isNaN(d)) continue;
    (d.getTime() >= since ? future : past).push({...it, date: d});
  }
  // ToDo の行はあるのに予定の日時が1つも読めない → 確かめられない
  const META = /^(status|message|success|code|total|count|page|per_page|current_page|last_page|from|to|path|first_page_url|last_page_url|next_page_url|prev_page_url)$/i;
  const rowItems = items.filter(i => !META.test(i.path.split('.').pop()) && !NOT_PLAN.test(i.path));
  const hasRows = opts.all ? (keyRe ? items.some(i => /\.\d+\./.test(i.path) || /^\d+\./.test(i.path)) : rowItems.length > 0) : rowItems.length > 0;
  const unknown = !future.length && !past.length && hasRows;
  return {items, future, past, unknown, text: (rowItems.length ? rowItems : items).slice(0, 6).map(i => `${i.path}=${i.text}`).join('、')};
}
// 設定で ToDo タブの通信を覚える：画面の顧客 ID と、そのとき OFZA が送った通信から、顧客 ID を {id} に置き換えたひな形を作る
const OWN_API = /\/api\/(search-customer|customers-in-contact|customers\/get-columns-search)|\/api\/customers(\?|$)/;
function todoCapturePick(caps, screenText, base) {
  const m = String(screenText || '').normalize('NFKC').match(/ID\s*[:：]\s*(\d{3,})/);
  const id = m ? m[1] : '';
  if (!id) return {ok: false, reason: 'OFZA の画面で顧客の ID が読めません。ToDo のある顧客の画面を開いてください'};
  const ok = (caps || []).filter(e => e.status >= 200 && e.status < 300 && !OWN_API.test(e.url) && e.method !== 'PUT' && e.method !== 'DELETE');
  const dated = (e) => /\d{4}[-\/]\d{1,2}[-\/]\d{1,2}/.test(e.text || '');
  const hasId = (e) => new RegExp('(?<!\\d)' + id + '(?!\\d)').test(e.url + ' ' + (e.body || ''));
  const pick = ok.filter(e => /todo/i.test(e.url) && hasId(e)).at(-1) || ok.filter(e => hasId(e) && dated(e)).at(-1);
  if (!pick) return {ok: false, id, reason: `顧客 ID ${id} の ToDo の通信が見つかりません。右側の「ToDo」タブを押してください（反応が無ければ、顧客を開き直してから押してください）`};
  const re = new RegExp('(?<!\\d)' + id + '(?!\\d)', 'g');
  let url = pick.url.replace(re, '{id}');
  const body = String(pick.body || '').replace(re, '{id}');
  if (!url.includes('{id}') && !body.includes('{id}')) return {ok: false, id, reason: '通信に顧客 ID が含まれていないため使えません'};
  if (base && url.startsWith(base)) url = url.slice(base.length);
  let data = null; try { data = JSON.parse(pick.text); } catch (e) {}
  // 予定の日時の項目：画面に出ている ToDo の日時（例「2026-11-09 22:37」）と同じ値が入っている項目を探す
  const shown = new Set([...String(screenText || '').normalize('NFKC').matchAll(/(\d{4})[-\/](\d{2})[-\/](\d{2})\s+(\d{2}):(\d{2})/g)].map(m => `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`));
  const hits = new Map();
  const walk = (v, path) => {
    if (v === null || v === undefined) return;
    if (typeof v === 'object') { for (const k of Object.keys(v)) walk(v[k], path ? path + '.' + k : k); return; }
    const m = String(v).normalize('NFKC').match(/^(\d{4})[-\/](\d{2})[-\/](\d{2})[ T](\d{2}):(\d{2})/);
    if (m && shown.has(`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`)) { const key = path.replace(/(^|\.)\d+(?=\.|$)/g, '$1*'); hits.set(key, (hits.get(key) || 0) + 1); }
  };
  if (data) walk(data, '');
  const dateKey = [...hits.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]).find(k => !/created|updated|deleted/i.test(k)) || '';
  return {ok: true, id, tpl: {method: pick.method, url, body: pick.method === 'GET' ? '' : body, dateKey}, data, raw: pick, dateKey};
}
// 1件の登録の「いま送ってはいけない理由」：ToDo予約中・画面誘導・商談・問い合わせ（・送付）の記録
async function leadStatus(ofza, c, now = new Date()) {
  // ToDo タブの読み取りを設定していれば、ToDo タブの中身（覚えた予定の日時の項目）だけを見る。読めなかったときはエラー
  // 設定していなければ、検索結果・顧客の情報にある ToDo の項目から推し量る
  let todo;
  const tab = await ofza.todoTab(c.id);
  if (tab !== null) { todo = todoInfo([tab], now, {all: true, dateKey: (ofza.s.todo_api && ofza.s.todo_api.dateKey) || ''}); todo.tab = true; }
  else todo = todoInfo([c.row, c.rec], now);
  const hist = historyScan(await memoTexts(ofza, c.rec), ofza.s, now);
  return {todo, hist};
}
const fmtTodo = (t) => t.future.map(f => f.text).slice(0, 2).join('／');

// ------------------------------------------------------------------ 照合
// 区分：ok（送付OK）/ exclude（除外）/ review（要確認）/ error（接続不良・検索未完了）
async function checkOne(ofza, item) {
  item = nameNormalized(item);
  const inv = await investigate(ofza, item);
  const res = await checkFromInv(ofza, item, inv);
  Object.defineProperty(res, 'inv', {value: inv, enumerable: false});   // 固定モードの判定で使う（画面・CSV には出さない）
  return res;
}
async function checkFromInv(ofza, item, inv) {
  const log = searchLog(inv);
  const base = {log, found_name: inv.names[0] ? inv.names[0].value : '', found_phone: inv.phones[0] ? inv.phones[0].value : ''};
  if (inv.errors.length) return {...base, kind: 'error', label: '検索未完了', detail: '接続不良などで検索を終えられませんでした（未登録とは判断していません）'};
  if (!inv.names.length && !inv.phones.length) return {...base, kind: 'review', label: '要確認', detail: '会社名も電話番号も無いため検索できません'};
  {
    const b = await blockedAmong(ofza, inv.confirmed);
    const others = (x) => inv.confirmed.filter(c => !x.includes(c));
    if (b.contracted.length) return {...base, kind: 'exclude', label: '成約済み', reason: '成約済み', detail: `OFZA で成約済み（契約状況「${ofza.s.contracted_value}」）：${idList(b.contracted)}（一致：${b.contracted[0].evidence.join('・')}）` + (others(b.contracted).length ? `／同じ事業者の他の登録：${idList(others(b.contracted))}` : ''), ofza_id: inv.confirmed.map(c => c.id).join(', '), ofza_url: b.contracted[0].url};
    if (b.prohibited.length) return {...base, kind: 'exclude', label: '禁止', reason: '禁止', detail: `OFZA で禁止に設定済み：${idList(b.prohibited)}（一致：${b.prohibited[0].evidence.join('・')}）` + (others(b.prohibited).length ? `／同じ事業者の他の登録：${idList(others(b.prohibited))}` : ''), ofza_id: inv.confirmed.map(c => c.id).join(', '), ofza_url: b.prohibited[0].url};
  }
  if (inv.confirmed.length > 1 && !inv.primary) return {...base, kind: 'review', label: '要確認', detail: `同じ事業者と判断できる登録が ${inv.confirmed.length} 件あり、一致の強さが同じため、どれか決められません（${inv.confirmed.map(c => `ID ${c.id}「${c.rec.name}」一致：${c.evidence.join('・')}`).join('、')}）`, ofza_id: inv.confirmed.map(c => c.id).join(', ')};
  if (primaryOf(inv)) {
    const c = primaryOf(inv);
    const st = await recordStatus(ofza, c.rec);
    const tail = `（ID ${c.id}「${c.rec.name}」一致：${c.evidence.join('・')}${othersNote(inv, c)}）`;
    for (const o of inv.confirmed) if (o !== c && !st.recent) { const so = await recordStatus(ofza, o.rec); if (so.recent) st.recent = {...so.recent, aff: `ID ${o.id}・${so.recent.aff}`}; }
    if (st.contracted) return {...base, kind: 'exclude', label: '除外', reason: '契約済み', detail: 'OFZA で契約済み' + tail, ofza_id: c.id, ofza_url: c.url};
    if (st.prohibited) return {...base, kind: 'exclude', label: '除外', reason: '禁止', detail: 'OFZA で禁止に設定済み' + tail, ofza_id: c.id, ofza_url: c.url};
    const lead = leadVerdict(await leadStatusAll(ofza, inv.confirmed), ofza.s);
    if (lead) return {...base, kind: lead.kind, label: lead.label, reason: lead.label, detail: lead.detail + tail, ofza_id: c.id, ofza_url: c.url};
    if (st.recent) return {...base, kind: 'exclude', label: '送付済み', reason: '送付済み', detail: `${periodLabel(ofza.s)}以内に送付済み：${st.recent.aff}「${st.recent.line}」` + tail, ofza_id: c.id, ofza_url: c.url};
    return {...base, kind: 'ok', label: '送付OK', reason: '登録あり', detail: 'OFZA に登録あり' + tail, ofza_id: c.id, ofza_url: c.url, group: c.group};
  }
  const unsure = inv.candidates.filter(c => !c.same && !c.weak);
  const ub = await blockedAmong(ofza, unsure);
  if (ub.contracted.length) return {...base, kind: 'review', label: '要確認（候補に成約済み）', detail: `同じ事業者か確認できない候補に、成約済みの登録があります：${idList(ub.contracted)}（一致：${(ub.contracted[0].evidence || []).join('・') || 'なし'}）。送付しないでください。OFZA で確認してください`, ofza_id: unsure.map(c => c.id).join(', ')};
  if (unsure.length) return {...base, kind: 'review', label: '要確認', detail: `検索で見つかった登録が、同じ事業者か確認できません（${unsure.map(c => `ID ${c.id}「${c.rec ? c.rec.name : ''}」一致：${(c.evidence || []).join('・') || 'なし'}`).join('／')}）`, ofza_id: unsure.map(c => c.id).join(', ')};
  if (inv.incomplete.length) return {...base, kind: 'review', label: '要確認', detail: `会社名・電話では登録が見つかりませんでしたが、${inv.incomplete.join('・')}のため「未登録」とは判断していません`};
  // 番号が移った登録に、期間内の送付記録があれば送らない（今の事業者への送付をその登録に書いた可能性があるため。v1.5.28）
  for (const m of (inv.moved || [])) {
    const so = await recordStatus(ofza, m.rec);
    if (so.recent) return {...base, kind: 'exclude', label: '送付済み', reason: '送付済み', detail: `${periodLabel(ofza.s)}以内に送付済み：${so.recent.aff}「${so.recent.line}」（電話番号が同じ ID ${m.id}「${m.rec.name}」。番号が移った先への送付の記録の可能性があるため送りません）`, ofza_id: m.id, ofza_url: m.url};
  }
  if (inv.moved && inv.moved.length) return {...base, kind: 'ok', label: '送付OK', reason: '未登録', detail: `必要な検索をすべて行い、今の事業者の登録は見つかりませんでした（未登録）。電話番号は ${idList(inv.moved)} にもありますが、${inv.moved[0].moved}ため、番号が移った別の事業者と判断しました`};
  return {...base, kind: 'ok', label: '送付OK', reason: '未登録', detail: '必要な検索をすべて行い、同じ事業者の登録は見つかりませんでした（未登録）'};
}

// ToDo予約中・商談・画面誘導・問い合わせの記録があれば、送付しない／記録しない理由を返す（送付の記録は別に見る）
const LEAD_LABEL = {meeting: '商談済み', screen: '画面誘導済み', inquiry: '問い合わせ履歴あり'};
function leadVerdict(ls, s) {
  if (ls.todo.future.length) return {kind: 'exclude', label: 'ToDo予約中', detail: `OFZA に送付日以降の ToDo があります（${fmtTodo(ls.todo)}）。担当者が対応中のため送付・記録しません`};
  if (ls.todo.unknown) return {kind: 'review', label: '要確認', detail: `ToDo の情報がありますが、日時を読み取れません（${ls.todo.text}）。OFZA で確認してください`};
  for (const k of ['meeting', 'screen', 'inquiry']) {
    const h = ls.hist[k];
    if (h.hits.length) return {kind: 'exclude', label: LEAD_LABEL[k], detail: `${h.period}以内に${h.label}の記録があります：${h.hits[0].field}「${h.hits[0].line}」`};
  }
  const amb = ['meeting', 'screen', 'inquiry'].flatMap(k => ls.hist[k].amb.map(a => ({...a, label: ls.hist[k].label})));
  if (amb.length) return {kind: 'review', label: '要確認', detail: `${amb.map(a => `${a.label}の記録「${a.line}」（${a.field}）は${a.why}`).join('／')}。OFZA で確認してください`};
  return null;
}

// 成約済み（契約状況＝契約済み／契約フラグ）と禁止。照合・記録のどちらでも最初に確かめる
async function contractInfo(ofza, rec) {
  const contractCol = await ofza.col(ofza.s.contract_field);
  return {
    contracted: String(rec[contractCol] || '').trim() === ofza.s.contracted_value || Number(rec.contract_flag) === 1,
    prohibited: Number(rec.prohibit_flag) === 1,
    text: String(rec[contractCol] || '').trim(),
  };
}
// 候補（同じ事業者と確定したもの・確定できないもの）のうち、成約済み・禁止のもの
async function blockedAmong(ofza, list) {
  const out = {contracted: [], prohibited: []};
  for (const c of list) {
    if (!c.rec) continue;
    const ci = await contractInfo(ofza, c.rec);
    if (ci.contracted) out.contracted.push(c);
    else if (ci.prohibited) out.prohibited.push(c);
  }
  return out;
}
const idList = (list) => list.map(c => `ID ${c.id}「${c.rec.name}」`).join('、');
async function recordStatus(ofza, rec) {
  const contractCol = await ofza.col(ofza.s.contract_field);
  return {
    contracted: String(rec[contractCol] || '').trim() === ofza.s.contracted_value || Number(rec.contract_flag) === 1,
    prohibited: Number(rec.prohibit_flag) === 1,
    recent: await ofza.recentSend(rec),
  };
}

// ------------------------------------------------------------------ 送付記録
// 下準備：書き込む前に、各社をどう扱うかを決める（ここでは何も書かない）
async function planRecord(ofza, item) {
  item = nameNormalized(item);
  const inv = await investigate(ofza, item);
  const r = await planFromInv(ofza, item, inv);
  const out = {...r, found_name: inv.names[0] ? inv.names[0].value : '', found_phone: inv.phones[0] ? inv.phones[0].value : ''};
  // v1.5.31：公式サイトにある電話番号をすべて登録する（一覧の番号 → サイトの番号の順。登録の直前に1つずつ OFZA で確かめ、ほかの登録にある番号は入れない）
  if (ofza.s.phone_all_site !== false && (r.action === 'append' || (r.action === 'create' && !r.dummy))) {
    const list = [];
    for (const v of [item.phone, ...((inv.site && (inv.site.allPhones || inv.site.phones)) || []).map(c => c.digits)]) { const d = digits(v); if (/^0\d{9,10}$/.test(d) && !isDummyPhone(d) && !list.includes(d)) list.push(d); }
    if (list.length > (r.action === 'create' ? 1 : 0)) {
      // v1.5.32：OFZA の電話番号の欄は4つまで。入れる番号が欄に収まらないときは、要確認として保留（登録も記録もしない）
      const cand = r.action === 'append' ? inv.candidates.find(c => String(c.id) === String(r.ofza_id)) : null;
      const have = cand && cand.rec ? [cand.rec.tel_1, cand.rec.tel_2, cand.rec.tel_3, cand.rec.tel_4].map(digits).filter(Boolean) : [];
      // 写しにある番号は、ほかの登録に入っている番号なので入れない（数に入れない。最後は登録の直前に OFZA で確かめる）
      const fresh = list.filter(d => !have.includes(d) && !(r.action === 'create' && d === digits(r.newPhone)) && !(mirrorReady(ofza.s) && mirrorHasPhone(d)));
      const total = (r.action === 'create' ? 1 : have.length) + fresh.length;
      if (total > 4) return {...out, action: 'skip', label: '要確認（電話番号が5つ以上・保留）', detail: `電話番号が ${total} つになり、OFZA の電話番号の欄（4つまで）に入りきらないため、登録も記録もせず保留にします。${r.action === 'append' ? `登録（ID ${r.ofza_id}）に入っている番号：${have.map(fmtPhone).join('、') || 'なし'}。` : ''}公式サイトの番号：${list.map(fmtPhone).join('、')}。どの番号を入れるか決めて、OFZA で直してください`, allPhones: list};
      out.allPhones = list;
      out.detail += `。電話番号は、公式サイトにある番号（${list.map(fmtPhone).join('、')}）を、電話番号1〜4の空いている欄に入れます（登録の直前に OFZA で確かめ、ほかの登録にある番号は入れません。入りきらないときは書かずに保留します）`;
    }
  }
  return out;
}
// 電話番号の表示用（数字だけの番号を 0X-XXXX-XXXX の形に。分けられないときは数字のまま）
function fmtPhone(d) {
  d = digits(d);
  if (/^0(120|800)\d{6,7}$/.test(d)) return d.replace(/^(0\d{3})(\d{3})(\d+)$/, '$1-$2-$3');
  if (/^0[5789]0\d{8}$/.test(d)) return d.replace(/^(0\d0)(\d{4})(\d{4})$/, '$1-$2-$3');
  if (/^0[36]\d{8}$/.test(d)) return d.replace(/^(0\d)(\d{4})(\d{4})$/, '$1-$2-$3');
  return d.length === 10 ? d.replace(/^(0\d{2})(\d{3})(\d{4})$/, '$1-$2-$3') : d;
}
// 登録の直前：入れる番号を1つずつ OFZA で確かめる。ほかの登録（id 以外）にある番号は入れない
async function phonesToAdd(ofza, list, id, existing) {
  const add = [], skipped = [];
  for (const d of list) {
    if (existing.includes(d)) continue;
    const hit = new Map();
    for (const q of phoneVariants(d)) for (const r of await ofza.rawSearch(q)) if (String(r.id) !== String(id) && [r.tel_1, r.tel_2, r.tel_3, r.tel_4].some(t => digits(t) === d)) hit.set(r.id, r);
    if (hit.size) skipped.push(`${fmtPhone(d)}（ID ${[...hit.values()].map(r => `${r.id}「${r.name}」`).join('、')}に登録済み）`);
    else add.push(d);
  }
  return {add, skipped};
}
async function planFromInv(ofza, item, inv) {
  const log = searchLog(inv);
  const field = recordField(ofza.s);
  const sendDate = item.date ? parseDate(item.date) : (parseDate(ofza.s.record_date) || new Date());
  const line = recordLine(sendDate, ofza.s.record_text, ofza.s.record_date_format);
  if (inv.errors.length) return {action: 'skip', label: '記録しない', detail: '接続不良などで検索を終えられなかったため書きません', log};
  {
    const b = await blockedAmong(ofza, inv.candidates.filter(c => !c.weak));
    if (b.contracted.length) return {action: 'skip', label: '成約済み', detail: `OFZA で成約済み（契約状況「${ofza.s.contracted_value}」）のため書きません：${idList(b.contracted)}（一致：${(b.contracted[0].evidence || []).join('・') || 'なし'}${b.contracted[0].same ? '' : '・同じ事業者かは未確定'}）`, ofza_id: b.contracted[0].id, log};
    if (b.prohibited.length) return {action: 'skip', label: '禁止', detail: `OFZA で禁止に設定済みのため書きません：${idList(b.prohibited)}（一致：${(b.prohibited[0].evidence || []).join('・') || 'なし'}${b.prohibited[0].same ? '' : '・同じ事業者かは未確定'}）`, ofza_id: b.prohibited[0].id, log};
  }
  if (inv.confirmed.length > 1 && !inv.primary) return {action: 'skip', label: '記録しない', detail: `同じ事業者と判断できる登録が ${inv.confirmed.length} 件あり、一致の強さが同じため、どれに書くか決められません（${inv.confirmed.map(c => `ID ${c.id}「${c.rec.name}」一致：${c.evidence.join('・')}`).join('、')}）`, log};
  if (primaryOf(inv)) {
    const c = primaryOf(inv);
    const memoCol = await ofza.col(field);
    for (const o of inv.confirmed) if (String(o.rec[memoCol] || '').includes(line)) return {action: 'skip', label: '記録済み', detail: `「${field}」に「${line}」が既にあります（ID ${o.id}）`, ofza_id: o.id, line, log};
    const lead = leadVerdict(await leadStatusAll(ofza, inv.confirmed, sendDate), ofza.s);
    if (lead) return {action: 'skip', label: lead.kind === 'exclude' ? lead.label : '記録しない', detail: lead.detail + `（ID ${c.id}「${c.rec.name}」${othersNote(inv, c)}）`, ofza_id: c.id, log};
    for (const o of inv.confirmed) {
      const recent = await ofza.recentSend(o.rec, sendDate);
      if (recent) return {action: 'skip', label: '送付済み', detail: `送付日から${periodLabel(ofza.s)}以内に送付済みのため書きません：${recent.aff}「${recent.line}」（ID ${o.id}「${o.rec.name}」）`, ofza_id: o.id, log};
    }
    return {action: 'append', label: '追記する', detail: `「${field}」の末尾に「${line}」を足します（ID ${c.id}「${c.rec.name}」一致：${c.evidence.join('・')}${othersNote(inv, c)}）`, ofza_id: c.id, group: c.group, line, log};
  }
  const unsure = inv.candidates.filter(c => !c.same && !c.weak);
  const phoneOnly = unsure.filter(c => c.evidence && c.evidence.length === 1 && c.evidence[0] === '電話');
  if (ofza.s.phone_only_record && unsure.length === 1 && phoneOnly.length === 1) {
    const c = phoneOnly[0];
    const ic = industryConflict([item.company, item.yago, inv.siteName].filter(Boolean).join(' '), c.rec ? c.rec.name : '');
    if (ic) return {action: 'skip', label: '記録しない', detail: `電話番号だけが合う登録（ID ${c.id}「${c.rec.name}」）は業種が違う名前（${ic}）のため、同じ事業者とは見なさず書きません`, log};
    const memoCol = await ofza.col(field);
    if (String(c.rec[memoCol] || '').includes(line)) return {action: 'skip', label: '記録済み', detail: `「${field}」に「${line}」が既にあります（ID ${c.id}）`, ofza_id: c.id, line, log};
    const lead = leadVerdict(await leadStatus(ofza, c), ofza.s);
    if (lead) return {action: 'skip', label: lead.kind === 'exclude' ? lead.label : '記録しない', detail: lead.detail + `（ID ${c.id}「${c.rec.name}」）`, ofza_id: c.id, log};
    const recent = await ofza.recentSend(c.rec, sendDate);
    if (recent) return {action: 'skip', label: '送付済み', detail: `送付日から${periodLabel(ofza.s)}以内に送付済みのため書きません：${recent.aff}「${recent.line}」（ID ${c.id}「${c.rec.name}」）`, ofza_id: c.id, log};
    return {action: 'append', label: '追記する（電話のみ一致）', detail: `【電話番号だけの一致・設定で許可】「${field}」の末尾に「${line}」を足します（ID ${c.id}「${c.rec.name}」）`, ofza_id: c.id, group: c.group, line, log};
  }
  // 番号が移った登録（v1.5.28）：今の事業者の登録が別に無ければ、その登録に最新の情報（今の名前を「店舗名」欄の末尾に、
  // 今の名前・URL・所在地を1行）も足して記録する。OFZA は同じ電話番号を2つ登録できないため、新規登録はしない
  if (!unsure.length && inv.moved && inv.moved.length) {
    const ms = inv.moved;
    if (inv.incomplete.length) return {action: 'skip', label: '記録しない', detail: `${inv.incomplete.join('・')}のため、今の事業者が未登録とは判断できず書きません`, log};
    if (ms.length > 1 || !ofza.s.moved_phone_update) return {action: 'skip', label: '記録しない', detail: `電話番号が同じ登録（${idList(ms)}）は${ms[0].moved}ため、番号が移ったとみなしました。` + (ms.length > 1 ? 'そのような登録が2件以上あるため、どれに書くか決められません' : '設定で「番号が移った登録に最新の情報を足して記録する」をオフにしています') + '。OFZA で確認してください', log};
    const c = ms[0];
    const siteName0 = ((inv.site && inv.site.names) || []).find(n => n.source !== 'ページタイトル');
    const nowName = item.company || item.yago || (siteName0 ? siteName0.value : '');
    if (!nowName) return {action: 'skip', label: '記録しない', detail: `電話番号が同じ ID ${c.id}「${c.rec.name}」は番号が移った別の業種の登録とみなしましたが、今の名前が分からないため書きません`, log};
    const memoCol = await ofza.col(field);
    if (String(c.rec[memoCol] || '').includes(line)) return {action: 'skip', label: '記録済み', detail: `「${field}」に「${line}」が既にあります（ID ${c.id}）`, ofza_id: c.id, line, log};
    const st = await recordStatus(ofza, c.rec);
    if (st.contracted || st.prohibited) return {action: 'skip', label: '記録しない', detail: `電話番号が同じ ID ${c.id}「${c.rec.name}」（番号が移ったとみなした登録）が${st.contracted ? '成約済み' : '禁止'}のため書きません。前の事業者の状態の可能性があります。OFZA で確認してください`, ofza_id: c.id, log};
    if (st.recent) return {action: 'skip', label: '送付済み', detail: `送付日から${periodLabel(ofza.s)}以内に送付済みのため書きません：${st.recent.aff}「${st.recent.line}」（ID ${c.id}「${c.rec.name}」。番号が移ったとみなした登録）`, ofza_id: c.id, log};
    const addr = item.address || (inv.site && inv.site.address) || '';
    const infoLine = `${formatDate(sendDate, ofza.s.record_date_format)} 最新の情報：${cleanName(nowName)}${item.url ? `／${item.url}` : ''}${addr ? `／${cleanName(addr)}` : ''}（電話番号が「${cleanName(c.rec.name)}」から移ったとみなして追記）`;
    const shop = inv.shopName && !nameParts(c.rec[await ofza.col(inv.shopName)] || '').some(p => nospace(p) === nospace(nowName)) ? {field: inv.shopName, value: cleanName(nowName)} : null;
    return {action: 'append', label: '追記する（番号が移った登録に最新の情報も）', detail: `電話番号が同じ ID ${c.id}「${c.rec.name}」は${c.moved}ため、番号が移ったとみなしました。今の情報で全部の検索をし直しても今の事業者の登録は無いため、この登録に${shop ? `「${shop.field}」欄の末尾へ「${shop.value}」、` : ''}「${field}」の末尾へ「${infoLine}」と「${line}」を足します（元の文章は消しません）`, ofza_id: c.id, group: c.group, line, moved: {infoLine, shop}, log};
  }
  if (unsure.length) return {action: 'skip', label: '記録しない', detail: `検索で見つかった登録が同じ事業者か確認できないため書きません（ID ${unsure.map(c => `${c.id}「${c.rec ? c.rec.name : ''}」一致：${(c.evidence || []).join('・') || 'なし'}`).join('／')}。番号だけ・名前だけの一致では結び付けません）` + (phoneOnly.length ? '。電話番号だけの一致でも書く場合は、記録の画面の「電話番号だけで一致した登録にも記録する」をオンにします' : ''), log};
  if (inv.incomplete.length) return {action: 'skip', label: '記録しない', detail: `${inv.incomplete.join('・')}のため未登録と判断できず、新規登録しません`, log};
  if (!ofza.s.create_missing) return {action: 'skip', label: '記録しない', detail: 'OFZA に未登録のため記録しません（設定で新規登録をオフにしています）', log};
  const phone = inv.phones.length ? digits(inv.phones[0].value) : '';
  // 新規登録の顧客名：一覧の会社名 → 公式サイトの会社概要・構造化データ・サイト名・コピーライト（ページタイトルだけからは作らない）
  const siteName = ((inv.site && inv.site.names) || []).find(n => n.source !== 'ページタイトル');
  let name = item.company || item.yago || (siteName ? siteName.value : '');
  if (item.rep && nospace(name).endsWith(nospace(item.rep)) && nospace(name) !== nospace(item.rep)) return {action: 'skip', label: '記録しない', detail: `顧客名「${name}」に代表者名「${item.rep}」が含まれているため、新規登録しません（会社名と代表者名を分けて貼ってください）`, log};
  const titleOnly = !name && ((inv.site && inv.site.names) || []).find(n => n.source === 'ページタイトル');
  if (titleOnly) return {action: 'skip', label: '記録しない', detail: `未登録ですが、公式サイトで会社名を確認できたのがページタイトル（「${titleOnly.value}」）だけのため、新規登録しません。一覧に会社名を入れてください`, log};
  // 電話番号を公開していない会社：公式サイトを開けて番号が載っていなければ、電話番号1に仮の番号を入れて登録する
  const siteOk = !!(siteUrlOf(item) && inv.site && inv.site.ok);
  if (name && !phone && ofza.s.no_phone_create && siteOk) {
    return {action: 'create', label: '新規登録して追記（電話番号なし）', detail: `公式サイトに電話番号が載っていないため、電話番号1に仮の番号（000 で始まる11桁。登録の直前に作り、OFZA に登録が無い番号か確かめます）を入れて新規登録（顧客名「${name}」・リスト ID ${ofza.s.group_id}・${ofza.s.url_field}「${item.url}」）し、「${field}」に「${line}」を書きます`, line, newName: name, newPhone: '', dummy: true, knownDiff: inv.candidates.filter(c => c.weak || c.diff).map(c => c.id), log};
  }
  if (!name || !phone) return {action: 'skip', label: '記録しない（情報不足）', need: !name ? 'name' : 'phone', detail: !name
    ? (item.companyNote ? `一覧の会社名「${item.companyNote}」は法人格だけで、公式サイトでも名前を確かめられなかったため、` : '') + '未登録ですが、会社名が分からないため新規登録しません（電話番号だけでは別の会社として登録してしまうおそれがあるため）。「Googleで探す」で確かめ、一覧に会社名か公式サイトの URL を入れてからもう一度準備してください'
    : '未登録ですが、電話番号が分からないため新規登録しません。「Googleで探す」で確かめ、一覧に電話番号か公式サイトの URL を入れてからもう一度準備してください', log};
  const nameFrom = !item.company && !item.yago && siteName ? `（顧客名は${item.companyNote ? `、一覧の会社名「${item.companyNote}」が法人格だけのため` : '一覧に無いため'}、公式サイトの${siteName.source}の名前を使います）` : '';
  return {action: 'create', label: '新規登録して追記', nameFrom: nameFrom ? siteName.source : '', detail: nameFrom + `新規登録（顧客名「${name}」・電話番号1「${phone}」・リスト ID ${ofza.s.group_id}${item.url ? `・${ofza.s.url_field}「${item.url}」` : ''}）し、「${field}」に「${line}」を書きます`, line, newName: name, newPhone: phone, knownDiff: inv.candidates.filter(c => c.weak || c.diff).map(c => c.id), log};
}

// 実行：追記だけを行い、元の文章は消さない・変えない。書く直前と書いた後に読み直して確かめる
async function recordOne(ofza, item, plan) {
  if (plan.action === 'skip') return {kind: 'skip', label: plan.label, detail: plan.detail, ofza_id: plan.ofza_id || '', log: plan.log};
  const field = recordField(ofza.s);
  let id = plan.ofza_id, groupId = plan.group, created = false;
  let dummyTel = '', phoneNote = '';
  if (plan.action === 'create') {
    // 直前にもう一度、電話番号で登録が無いか確かめる（下準備のあとに誰かが登録していたら書かない）
    // 直前にもう一度、電話番号と会社名（スペースあり／なし）で登録が無いか確かめる。1件でも見つかれば登録しない（重複登録を作らない）
    const again = new Map();
    if (!plan.dummy) for (const q of phoneVariants(plan.newPhone)) for (const r of await ofza.rawSearch(q)) if ([r.tel_1, r.tel_2, r.tel_3, r.tel_4].some(t => digits(t) === plan.newPhone)) again.set(r.id, r);
    // 名前だけが同じ登録：下準備で別の事業者と判断した登録と、電話番号も URL もどちらも違う登録（同じ名前の別の医院・店）は止めない（v1.5.28）
    const known = new Set((plan.knownDiff || []).map(String));
    const urlColP = item.url ? await ofza.col(ofza.s.url_field).catch(() => null) : null;
    for (const q of nameVariants(plan.newName)) for (const r of await ofza.rawSearch(q)) {
      if (again.has(r.id) || !nameParts(r.name).some(p => nospace(p) === nospace(q))) continue;
      if (known.has(String(r.id))) continue;
      const rr = await ofza.read(r.id, r.customer_group_id).catch(() => null);
      const tels = rr ? [rr.tel_1, rr.tel_2, rr.tel_3, rr.tel_4].map(digits).filter(t => t.length >= 9 && !isDummyPhone(t)) : [];
      const ru = rr && urlColP ? urlKey(rr[urlColP] || '') : '';
      if (rr && !plan.dummy && tels.length && !tels.includes(plan.newPhone) && ru && item.url && urlKey(item.url) && ru !== urlKey(item.url)) continue;
      again.set(r.id, r);
    }
    if (again.size) return {kind: 'skip', label: '記録しない', detail: `登録の直前の確認で、同じ電話番号または会社名の登録が見つかったため、登録も記録もしませんでした（${[...again.values()].map(r => `ID ${r.id}「${r.name}」`).join('、')}）。重複を作らないため止めています。OFZA で確認してください`, log: plan.log};
    // 仮の番号：作るたびに OFZA で検索し、どの登録にも無い番号だけを使う（同じ番号は登録できないため）
    let tel = plan.newPhone;
    if (plan.dummy) {
      tel = '';
      for (let i = 0; i < 5 && !tel; i++) {
        const n = makeDummyPhone();
        const hits = (await ofza.rawSearch(n)).filter(r => [r.tel_1, r.tel_2, r.tel_3, r.tel_4].some(t => digits(t) === n));
        if (!hits.length) tel = n;
      }
      if (!tel) return {kind: 'error', label: '記録できませんでした', detail: '仮の番号を5回作りましたが、どれも OFZA に登録がありました。時間をおいてやり直してください', log: plan.log};
    }
    dummyTel = plan.dummy ? tel : '';
    // v1.5.31：公式サイトにあるほかの番号も、ほかの登録に無いものだけ電話番号2〜4に入れる
    let extra = [];
    if (!plan.dummy && plan.allPhones) {
      const pa = await phonesToAdd(ofza, plan.allPhones, '', [digits(tel)]);
      if (pa.add.length > 3) return {kind: 'skip', label: '要確認（電話番号が5つ以上・保留）', detail: `登録の直前の確認で、入れる電話番号が ${1 + pa.add.length} つになり、OFZA の電話番号の欄（4つまで）に入りきらないため、登録も記録もせず保留にしました（${[digits(tel), ...pa.add].map(fmtPhone).join('、')}）`, log: plan.log};
      extra = pa.add; phoneNote = phoneResult(extra, pa.skipped);
    }
    const c = await ofza.api('POST', '/api/customers', {name: plan.newName, tel_1: tel, tel_2: extra[0] || '', tel_3: extra[1] || '', tel_4: extra[2] || '', workspace_id: ofza.s.workspace_id, customer_group_id: ofza.s.group_id});
    id = c && c.data && c.data.id;
    groupId = ofza.s.group_id;
    created = true;
    if (!id) throw new Error('OFZA に新規登録できませんでした');
  }
  const memoCol = await ofza.col(field);
  const urlCol = item.url ? await ofza.col(ofza.s.url_field).catch(() => null) : null;
  const rec = await ofza.read(id, groupId);
  const values = Object.fromEntries(Object.entries(rec).filter(([k]) => /^list_item_\d+$/.test(k)).map(([k, v]) => [k, v ?? '']));
  const before = String(values[memoCol] || '');
  if (before.includes(plan.line)) return {kind: 'skip', label: '記録済み', detail: `「${field}」に「${plan.line}」が既にありました`, ofza_id: id, log: plan.log};
  // v1.5.32：既存の登録に足す電話番号は、書く前に OFZA で確かめる。欄（4つまで）に入りきらないときは、何も書かずに保留
  let paPre = null;
  if (!created && plan.allPhones) {
    const have0 = [rec.tel_1, rec.tel_2, rec.tel_3, rec.tel_4].map(digits).filter(Boolean);
    paPre = await phonesToAdd(ofza, plan.allPhones, id, have0);
    if (have0.length + paPre.add.length > 4) return {kind: 'skip', label: '要確認（電話番号が5つ以上・保留）', detail: `電話番号が ${have0.length + paPre.add.length} つになり、OFZA の電話番号の欄（4つまで）に入りきらないため、記録も番号も書かずに保留にしました（入っている番号：${have0.map(fmtPhone).join('、') || 'なし'}／足す番号：${paPre.add.map(fmtPhone).join('、')}）。顧客 ID ${id}`, ofza_id: id, log: plan.log};
  }
  const mv = plan.moved && !created ? plan.moved : null;
  let shopCol = null, shopBefore = '';
  values[memoCol] = before + (before && !before.endsWith('\n') ? '\n' : '') + (mv && mv.infoLine && !before.includes(mv.infoLine) ? mv.infoLine + '\n' : '') + plan.line;
  // 番号が移った登録：今の名前を「店舗名」欄の末尾に「 / 」で足す（元の名前は消さない。v1.5.28）
  if (mv && mv.shop) {
    shopCol = await ofza.col(mv.shop.field).catch(() => null);
    if (shopCol) { shopBefore = String(values[shopCol] || ''); if (!shopBefore.includes(mv.shop.value)) values[shopCol] = shopBefore ? `${shopBefore} / ${mv.shop.value}` : mv.shop.value; else shopCol = null; }
  }
  if (created && urlCol) values[urlCol] = item.url;  // URL は新規登録したときだけ（既存の顧客の欄は触らない）
  await ofza.api('PUT', '/api/customers', {id, info_flag: false, ...values});
  const recAfter = await ofza.read(id, groupId);
  const after = String(recAfter[memoCol] || '');
  if (shopCol) { const sa = String(recAfter[shopCol] || ''); if (!sa.startsWith(shopBefore) || !sa.includes(plan.moved.shop.value)) return {kind: 'error', label: '要確認', detail: `「${plan.moved.shop.field}」への追記を確認できませんでした。OFZA の画面で確認してください（顧客 ID ${id}）`, ofza_id: id, log: plan.log}; }
  if (!after.startsWith(before) || !after.includes(plan.line)) {
    return {kind: 'error', label: '要確認', detail: `「${field}」への追記を確認できませんでした。OFZA の画面で確認してください（顧客 ID ${id}）`, ofza_id: id, log: plan.log};
  }
  // v1.5.31：既存の登録には、記録を書いて確かめた後で、公式サイトの番号を電話番号1〜4の空いている欄にだけ足す（入っている番号は変えない）
  if (!created && plan.allPhones) {
    try {
      const cur = [recAfter.tel_1, recAfter.tel_2, recAfter.tel_3, recAfter.tel_4].map(v => String(v || ''));
      const have = cur.map(digits).filter(Boolean);
      const empty = [0, 1, 2, 3].filter(i => !digits(cur[i]));
      const pa = {add: paPre.add.filter(d => !have.includes(d)), skipped: paPre.skipped};
      const put = pa.add.slice(0, empty.length);
      if (put.length) {
        // OFZA の画面の「顧客情報を更新」と同じ形（id・名前・info_flag: true と、変える電話番号の欄だけ）で送る
        const tv = {};
        put.forEach((d, i) => { tv['tel_' + (empty[i] + 1)] = d; });
        await ofza.api('PUT', '/api/customers', {id, name: recAfter.name, info_flag: true, ...tv});
        const chk = await ofza.read(id, groupId);
        const now = [chk.tel_1, chk.tel_2, chk.tel_3, chk.tel_4].map(digits);
        const kept = have.every(d => now.includes(d)) && String(chk[memoCol] || '').includes(plan.line);
        if (!kept) return {kind: 'error', label: '要確認', detail: `記録は書けましたが、電話番号を足した後の読み直しで、前からの番号か記録が見当たりません。OFZA の画面で確認してください（顧客 ID ${id}）`, ofza_id: id, log: plan.log};
        const ok = put.filter(d => now.includes(d));
        phoneNote = phoneResult(ok, pa.skipped, pa.add.slice(empty.length), put.filter(d => !now.includes(d)));
      } else phoneNote = phoneResult([], pa.skipped, pa.add);
    } catch (e) { phoneNote = `。電話番号は足せませんでした（${e.message || e}）。記録は書けています`; }
  }
  const url = ofza.s.detail_url_template ? ofza.s.detail_url_template.replace('{id}', String(id)) : '';
  // 出力用：この登録の電話番号1〜4（書いた後の OFZA の値。v1.5.32）
  let tels = [recAfter.tel_1, recAfter.tel_2, recAfter.tel_3, recAfter.tel_4].map(digits);
  if (!created && plan.allPhones && /電話番号を足しました/.test(phoneNote)) { const c2 = await ofza.read(id, groupId).catch(() => null); if (c2) tels = [c2.tel_1, c2.tel_2, c2.tel_3, c2.tel_4].map(digits); }
  return {kind: 'done', label: '記載済み', created, tels, line: plan.line, detail: (created ? `OFZA に新規登録し${dummyTel ? `（電話番号1は仮の番号「${dummyTel}」）` : ''}、` : '') + (mv ? `番号が移った登録に最新の情報（${shopCol ? `「${plan.moved.shop.field}」欄に「${plan.moved.shop.value}」・` : ''}「${mv.infoLine}」）と、` : '') + `「${field}」に「${plan.line}」を追記しました（書いた後に読み直して確認済み）` + phoneNote, ofza_id: id, ofza_url: url, dummy_tel: dummyTel, log: plan.log};
}
function phoneResult(added, skipped, noRoom, failed) {
  const parts = [];
  if (added.length) parts.push(`電話番号を足しました：${added.map(fmtPhone).join('、')}`);
  if (skipped.length) parts.push(`ほかの登録にあるため入れなかった番号：${skipped.join('、')}`);
  if (noRoom && noRoom.length) parts.push(`電話番号の欄（1〜4）に空きが無いため入れなかった番号：${noRoom.map(fmtPhone).join('、')}`);
  if (failed && failed.length) parts.push(`OFZA に入らなかった番号：${failed.map(fmtPhone).join('、')}`);
  return parts.length ? '。' + parts.join('。') : '';
}

// 一覧の中の重複（同じ登録 ID・電話番号・URL・会社名）。2行目以降は書かない／送付OKにしない
function batchKeys(item, res) {
  const keys = [];
  if (res && res.ofza_id) for (const id of String(res.ofza_id).split(/,\s*/)) if (id) keys.push(['OFZA の登録 ID', String(id)]);
  for (const p of [item.phone, res && res.found_phone]) if (digits(p).length >= 9 && !isDummyPhone(p)) keys.push(['電話番号', digits(p)]);
  if (item.url && urlKey(item.url)) keys.push(['URL', urlKey(item.url)]);
  // URL2・LP はパスまで同じときだけ同じと見なす（共通のフォーム・LP サービスで別の会社をまとめないため）。v1.5.13
  for (const [k, label] of [['url2', 'URL2'], ['lp', 'LP']]) if (item[k] && urlKeyStrict(item[k])) keys.push([label + '（パスまで同じ）', urlKeyStrict(item[k])]);
  for (const n of [item.company, item.yago, res && res.found_name]) if (n && nospace(n).length >= 2 && !legalOnly(n)) keys.push(['会社名', nospace(n)]);
  return keys;
}
// 会社名だけが同じで、電話番号も URL も両方にあってどちらも違う行は、同じ名前の別の医院・店として扱う（v1.5.28：「木村歯科医院」が別の県に2つ等）
function batchIdent(item, res) {
  const ph = new Set(), url = new Set();
  for (const p of [item.phone, res && res.found_phone]) if (digits(p).length >= 9 && !isDummyPhone(p)) ph.add(digits(p));
  for (const u of [item.url, item.url2, item.lp]) if (u && urlKey(u)) url.add(urlKey(u));
  return {ph, url};
}
function findBatchDuplicate(seen, item, res) {
  const me = batchIdent(item, res);
  for (const [k, v] of batchKeys(item, res)) {
    const hit = seen.get(k + ':' + v); if (!hit) continue;
    if (k === '会社名') {
      const other = seen.get('#ident:' + hit);
      if (other && me.ph.size && other.ph.size && me.url.size && other.url.size && ![...me.ph].some(x => other.ph.has(x)) && ![...me.url].some(x => other.url.has(x))) continue;
    }
    return {no: hit, key: k};
  }
  return null;
}
function rememberBatch(seen, no, item, res) {
  for (const [k, v] of batchKeys(item, res)) if (!seen.has(k + ':' + v)) seen.set(k + ':' + v, no);
  if (!seen.has('#ident:' + no)) seen.set('#ident:' + no, batchIdent(item, res));
}

// スプレッドシートの URL（…/spreadsheets/d/<ID>/edit#gid=…）または ID だけの入力から ID を取り出す。分からなければ ''
function extractSpreadsheetId(input) {
  const t = String(input || '').trim();
  if (!t) return '';
  const m = t.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(t)) return t;
  return '';
}
// 途中の書き戻し：結果が出ていてまだ書いていない行。final でなければ n 社たまったときだけ返す
function pendingWriteIndexes(items, results, written, final, n = 20) {
  const idx = items.map((it, i) => i).filter(i => results[i] && items[i].row && !written.has(i));
  return (final || idx.length >= n) ? idx : [];
}

// ------------------------------------------------------------------ スプレッドシート（Apps Script 経由）
// ウェブアプリの URL の欄：URL のほか、デプロイ ID（AKfy… で始まる）だけでも受け付ける（v1.5.28）
function normalizeGasUrl(v) {
  const t = String(v || '').trim().replace(/^["'<\s]+|["'>\s]+$/g, '');
  if (!t) return '';
  const m = t.match(/^https:\/\/script\.google\.com\/(macros|a\/macros\/[^/]+)\/s\/([\w-]+)\/(exec|dev)\b/);   // Google Workspace の「/a/macros/ドメイン/」の形もそのまま
  if (m) return `https://script.google.com/${m[1]}/s/${m[2]}/${m[3]}`;
  if (/^AKfy[\w-]{20,}$/.test(t)) return `https://script.google.com/macros/s/${t}/exec`;
  return t;
}
// 入れた値がウェブアプリの URL でないときの説明（スクリプト ID・エディタの URL・スプレッドシートの URL など）
function gasUrlProblem(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  if (/^https:\/\/script\.google\.com\/(macros|a\/macros\/[^/]+)\/s\/[\w-]+\/(exec|dev)$/.test(t)) return '';
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(t)) return '';   // 自分のパソコンの中の試験用
  const how = 'Apps Script の画面右上の「デプロイ」→「デプロイを管理」で、ウェブアプリの URL（https://script.google.com/macros/s/AKfy…/exec）をコピーして入れてください';
  if (/^1[\w-]{40,70}$/.test(t) || /script\.google\.com\/(home\/projects|d)\//.test(t)) return `入っているのはスクリプト ID（スクリプトの名札）で、ウェブアプリの URL ではありません。${how}`;
  if (/docs\.google\.com\/spreadsheets/.test(t)) return `入っているのはスプレッドシートの URL です（それは下の「スプレッドシートの URL」の欄に入れます）。${how}`;
  return `ウェブアプリの URL の形ではありません。${how}`;
}
async function gasCall(s, payload) {
  if (!s.gas_url) throw new Error('スプレッドシートの連携が設定されていません（設定 → スプレッドシート連携）');
  const bad = gasUrlProblem(normalizeGasUrl(s.gas_url));
  if (bad) throw new Error(bad);
  let r;
  try {
    r = await fetch(s.gas_url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({...payload, token: s.gas_token}), redirect: 'follow'});
  } catch (e) { throw new Error('スプレッドシートに接続できません（URL を確認してください）'); }
  let j = null;
  try { j = await r.json(); } catch (e) { throw new Error('スプレッドシートの応答を読めません（URL が「ウェブアプリ」のものか、アクセスできる人が「全員」かを確認してください）'); }
  if (j && j.error) throw new Error('スプレッドシート：' + j.error);
  return j;
}

if (typeof module !== 'undefined') module.exports = {fmtPhone, phonesToAdd, normalizeGasUrl, gasUrlProblem, industryConflict, industryOf, batchIdent, legalOnly, nameNormalized, clinicNames, mirror, mirrorReady, mirrorHasName, mirrorHasPhone, mirrorBuild, mirrorSet, mirrorSync, mirrorLoad, mirrorLabel, ofzaSetProto, ofzaGateCap, protoLabel, matchScore, addrParts, MATCH_W, screenLocked, screenLock, screenUnlock, siteNameVotes, authDerive, authCheck, authLoggedIn, authLogin, authLogout, AUTH_HASH, regParts, nameKey, dbg, dbgReset, dbgEvent, dbgCompany, dbgText, dbgTagged, dbgMask, dbgKind, ofzaGate, ofzaGateStart, ofzaFeedback, perf, perfReset, perfSummary, perfHint, startSite, prefetchSites, readOnlyCall, urlKeyStrict, siteUrlOf, nameMatch, nameTokens, historyDatesIn, primaryOf, makeDummyPhone, catPeriod, memoFieldNames, todoCapturePick, isDummyPhone, isPlaceName, todoInfo, leadVerdict, DEFAULT_SETTINGS, FIXED_COL_KEYS, Ofza, investigate, checkOne, checkFromInv, contractInfo, blockedAmong, searchLog, planRecord, recordOne, siteInfo, setPageParser, parsePageAny, dateFromParts, LEGAL, nospace, cleanName, extractSpreadsheetId, pendingWriteIndexes, mappingProblems, parseTsv, applyColumnMap, isAddressCell, isEmailCell, findBatchDuplicate, rememberBatch, FIELD_DEFS, parseTSV, guessMapping, itemsFromGrid, mappingKey, headerField, inertHtml, splitRep, looksLikePerson, portalOf, urlKey, portalTitleName, batchKeys, nameParts, periodStart, nameVariants, phoneVariants, repVariants, cleanRep, extractPhones, companyCore, parseList, detectColumns, digits, parseDate, todaySlash, recordLine, formatDate, findTemplateDates, findSentLines, templatizeDate, DATE_FORMATS, AFFILIATIONS};
