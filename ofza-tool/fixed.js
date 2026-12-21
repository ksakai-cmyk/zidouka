// 対象ブック固定モード（v1.5.0）：未処理の行の検出・判定（BM の値）・書き戻しの組み立て・定期処理の本体
// background（service worker）・画面・テストのどれからも使う。logic.js の後に読み込む
'use strict';

const FIXED_BM = {ok: 'ofza問題なし', contracted: '成約済みNG', screen: '画面誘導NG', meeting: '商談済みNG', sent: '送付1月以内NG', unknown: '判定不可NG'};
const FIXED_REG = {yes: '登録済み', no: '未登録'};
const FIXED_TOOL_MARK = '【OFZAツール】';   // AF に書く印（GAS 側と同じ）
const FIXED_POLL_LIMIT = 30;                // 1回の処理の上限
const FIXED_WRITE_BATCH = 20;               // 書き戻しのまとまり
const FIXED_FAIL_ALERT = 3;                 // この回数続けて一時失敗したら「連続失敗」
const FIXED_GAS_VERSION = 3;

// ------------------------------------------------------------------ 列・見出し
function fixedReadLetters(s) {
  const c = s.fixed_cols;
  return Array.from(new Set(FIXED_COL_KEYS.map(k => c[k])));
}
// 見出しの確認に使う言葉（列の文字 → 言葉）
function fixedExpect(s, keys) {
  const out = {};
  for (const k of keys || Object.keys(s.fixed_expect)) if (s.fixed_expect[k]) out[s.fixed_cols[k]] = s.fixed_expect[k];
  return out;
}
function fixedIds(s) {
  const c = s.fixed_cols;
  return {caseId: c.caseId, company: c.company, url: c.url, target: c.target};
}
function fixedBase(s) {
  return {spreadsheetId: extractSpreadsheetId(s.fixed_spreadsheet), sheet: s.fixed_sheet, headerRow: s.fixed_header_row, dataRow: s.fixed_data_row, ids: fixedIds(s)};
}
function fixedProblems(s) {
  const p = [];
  if (!s.gas_url) p.push('スプレッドシート連携（ウェブアプリの URL・合言葉）が設定されていません');
  if (!extractSpreadsheetId(s.fixed_spreadsheet)) p.push('対象ブックの ID（または URL）を入れてください');
  if (!s.fixed_sheet) p.push('対象のシート名を入れてください');
  return p;
}
// GAS が返した1行を、役割の名前で読めるようにする（値は前後の空白を除く）
function fixedRowView(s, r) {
  const c = s.fixed_cols, g = (L) => String((r.v && r.v[L]) ?? '').trim();
  return {row: r.row, target: g(c.target), phone: g(c.phone), status: g(c.status), company: g(c.company), url: g(c.url), af: g(c.af), at: g(c.at), caseId: g(c.caseId), bm: g(c.bm), done: String((r.v && r.v.__done) || '').trim()};
}
// 失敗回数などを覚える鍵：案件ID、無ければ会社名＋URL
const fixedRowKey = (v) => (v.caseId ? 'ak:' + v.caseId : 'hi:' + v.company + '|' + v.url);
const fixedIsOut = (v) => v.target.includes('対象外');
const fixedIsMine = (v) => v.af.startsWith(FIXED_TOOL_MARK);

// ------------------------------------------------------------------ 未処理の行
// 会社名（H）と公式URL（I）が入っていて、OFZA確認（BM）が空で、B が「対象外」でない行
// 書く先（AF・AH）に人が入れた値がある行は、照合せずに保留（上書きしないため）
// シートの上の方に同じ会社名・URL の行があるときは、下の行を「判定不可NG（シート内で重複）」にする
function fixedDetect(views) {
  const pending = [], preHeld = [], dup = new Map();
  const firstBy = new Map();
  for (const v of views) {
    if (fixedIsOut(v) || (!v.company && !v.url)) continue;
    const keys = [];
    if (nospace(v.company).length >= 2) keys.push(['会社名', 'c:' + nospace(v.company)]);
    if (v.url && urlKey(v.url)) keys.push(['URL', 'u:' + urlKey(v.url)]);
    for (const [label, k] of keys) {
      const first = firstBy.get(k);
      if (first && first !== v.row && !dup.has(v.row)) dup.set(v.row, {row: first, key: label});
      if (!first) firstBy.set(k, v.row);
    }
  }
  for (const v of views) {
    if (!v.company || !v.url || v.bm || fixedIsOut(v)) continue;
    if (v.af && !fixedIsMine(v)) { preHeld.push({v, reason: 'AF に既に値があるため、照合せずに保留しています（上書きしません）'}); continue; }
    if (v.at && !fixedIsMine(v)) { preHeld.push({v, reason: 'AH（準備確認日時）に既に値があるため、照合せずに保留しています（上書きしません）'}); continue; }
    pending.push(v);
  }
  pending.sort((a, b) => a.row - b.row);
  return {pending, preHeld, dup};
}
function fixedItem(v) {
  const n = String(v.url || '').normalize('NFKC').trim();
  const url = isUrlCell(n) ? (/^https?:/i.test(n) ? n : 'https://' + n) : '';
  return {company: v.company, yago: '', rep: '', phone: isPhoneCell(v.phone) ? v.phone : '', url, date: '', address: '', row: v.row, line: ''};
}

// ------------------------------------------------------------------ 1社の判定
// 返り値：{hold:{reason}}（BM に書かない＝保留）または {bm, d, c, reason, ofzaId, log}
// 優先順：成約済みNG ＞ 判定不可NG ＞ 商談済みNG ＞ 画面誘導NG ＞ 送付1月以内NG ＞ ofza問題なし
async function fixedJudge(ofza, item, now = new Date()) {
  const res = await checkOne(ofza, item);
  const inv = res.inv;
  const log = res.log || '';
  const ids = res.ofza_id ? String(res.ofza_id) : '';
  // 検索を終えられなかった（通信エラー・タイムアウト・429/5xx 等）→ 判定しない。BM に書かず保留して次回やり直す
  if (res.kind === 'error') return {hold: {reason: res.detail || '検索を終えられませんでした'}, log};
  // 公式サイトを開けず、電話番号も無い → 電話番号の検索ができないので、一時的な失敗として保留
  if (item.url && inv && inv.site && !inv.site.ok && !digits(item.phone)) return {hold: {reason: '公式サイトを開けませんでした（一時的な不調の可能性。電話番号を確かめられないため保留）'}, log};
  const unknown = (reason) => ({bm: FIXED_BM.unknown, reason, ofzaId: ids, log});
  const telOf = (rec) => { const t = String((rec && rec.tel_1) || '').trim(); return t && !isDummyPhone(t) ? t : '記載なし'; };   // 仮の番号は「記載なし」
  if (res.reason === '成約済み' || res.reason === '契約済み') {
    let rec = null;
    for (const c of (inv ? inv.confirmed : [])) if (c.rec && (await contractInfo(ofza, c.rec)).contracted) { rec = c.rec; break; }
    return {bm: FIXED_BM.contracted, d: FIXED_REG.yes, c: telOf(rec), reason: res.detail, ofzaId: ids, log};
  }
  if (res.reason === '禁止') return unknown('OFZA禁止：' + res.detail);
  if (res.kind === 'review') return unknown(`${res.label}：${res.detail}`);
  if (res.kind === 'exclude' && !['送付済み', 'ToDo予約中', '商談済み', '画面誘導済み', '問い合わせ履歴あり'].includes(res.reason)) return unknown(`${res.label}：${res.detail}`);
  if (res.kind === 'ok' && res.reason === '未登録') {
    const ph = inv && inv.phones[0] ? String(inv.phones[0].value).trim() : '';
    return {bm: FIXED_BM.ok, d: FIXED_REG.no, c: ph || '記載なし', reason: res.detail, ofzaId: '', log};
  }
  // 同じ事業者の登録が1件：画面誘導・商談・送付の記録を見る
  const c = inv ? primaryOf(inv) : null;   // 1件だけ、または優先順位の1位
  if (!c || !c.rec) return unknown('判定に必要な登録を読み込めませんでした：' + (res.detail || ''));
  // 同じ事業者と確定できなかった別の候補に、成約済み・禁止の登録があれば送付OKにしない（固定モードは迷ったら判定不可）
  const ub = await blockedAmong(ofza, inv.candidates.filter(x => !x.same && !x.weak));
  if (ub.contracted.length || ub.prohibited.length) {
    const list = ub.contracted.length ? ub.contracted : ub.prohibited;
    return unknown(`同じ事業者か確認できない候補に、${ub.contracted.length ? '成約済み' : '禁止'}の登録があります：${list.map(x => `ID ${x.id}「${x.rec.name}」一致：${(x.evidence || []).join('・') || 'なし'}`).join('、')}（確定した登録：ID ${c.id}）。OFZA で確認してください`);
  }
  const ls = await leadStatusAll(ofza, inv.confirmed, now);   // 同じ事業者の全部の登録の ToDo・履歴
  const hist = ls.hist;
  const tail = `（ID ${c.id}「${c.rec.name}」一致：${c.evidence.join('・')}${othersNote(inv, c)}）`;
  const amb = ['meeting', 'screen', 'inquiry', 'sent'].flatMap(k => hist[k].amb.map(a => ({...a, label: hist[k].label})));
  const base = {d: FIXED_REG.yes, c: telOf(c.rec), ofzaId: String(c.id), log};
  // ToDo予約中（担当者が対応中）→ 判定不可NG（理由を AF に書く）
  if (ls.todo.future.length) return {...base, bm: FIXED_BM.unknown, reason: `ToDo予約中：${fmtTodo(ls.todo)}（担当者が対応中）` + tail, d: undefined, c: undefined};
  if (ls.todo.unknown) return {...base, bm: FIXED_BM.unknown, reason: `ToDo の情報がありますが日時を読み取れません（${ls.todo.text}）` + tail, d: undefined, c: undefined};
  if (amb.length) return {...base, bm: FIXED_BM.unknown, reason: `判定不可：${amb.map(a => `${a.label}の記録「${a.line}」（${a.field}）は${a.why}`).join('／')}` + tail, d: undefined, c: undefined};
  for (const k of ['meeting', 'screen', 'sent']) {
    const h = hist[k];
    if (h.hits.length) return {...base, bm: h.bm, reason: `${h.period}以内に${h.label}の記録：${h.hits[0].field}「${h.hits[0].line}」` + tail};
  }
  // 問い合わせの履歴 → 判定不可NG（プルダウンに専用の値が無いため。理由を AF に書く）
  if (hist.inquiry.hits.length) return {...base, bm: FIXED_BM.unknown, reason: `${hist.inquiry.period}以内に問い合わせの履歴：${hist.inquiry.hits[0].field}「${hist.inquiry.hits[0].line}」` + tail, d: undefined, c: undefined};
  return {...base, bm: FIXED_BM.ok, reason: 'OFZA に登録あり・ToDo予約なし・期間内の送付／画面誘導／商談／問い合わせの記録なし' + tail};
}

// ------------------------------------------------------------------ 書き戻す値
const fmtStamp = (d) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
function fixedMemo(j, v, now) {
  const head = [`${FIXED_TOOL_MARK}判定：${j.bm}`, `OFZA ID：${j.ofzaId || 'なし'}`, `照合：${fmtStamp(now)}`];
  if (!v.caseId) head.push('AKなし・H／Iで確認');
  const memo = head.join('／') + '\n理由：' + (j.reason || '') + '\n照合メモ：\n' + String(j.log || '');
  return memo.length > 4500 ? memo.slice(0, 4480) + '\n…（以下省略）' : memo;
}
function fixedValues(s, j, v, now) {
  const c = s.fixed_cols;
  const out = {[c.af]: fixedMemo(j, v, now), [c.at]: now.getTime()};
  if (j.c !== undefined) out[c.phone] = String(j.c);
  if (j.d !== undefined) out[c.status] = j.d;
  out[c.bm] = j.bm;
  return out;
}
function fixedWritePayload(s, entries) {
  const keys = ['company', 'url', 'caseId'];
  const letters = new Set();
  for (const e of entries) for (const L of Object.keys(e.values || {})) letters.add(L);
  const byLetter = Object.fromEntries(Object.entries(s.fixed_cols).map(([k, L]) => [L, k]));
  for (const L of letters) if (byLetter[L] && !keys.includes(byLetter[L])) keys.push(byLetter[L]);
  return {action: 'fixedWrite', ...fixedBase(s), expect: fixedExpect(s, keys), rows: entries.map(e => ({row: e.row, key: e.key, values: e.values || {}, ...(e.done ? {done: true} : {})}))};
}
const fixedKeyOf = (v) => ({AK: v.caseId, H: v.company, I: v.url});

// ------------------------------------------------------------------ 定期処理の本体
// env：{settings, gas(payload) → 応答, makeOfza(settings) → Ofza（タブを開かない）, judge, store:{get,set}, now() → Date, keepAlive()}
async function runFixedPoll(env) {
  const s = env.settings;
  const now = env.now ? env.now() : new Date();
  const judge = env.judge || fixedJudge;
  const st = {at: now.getTime(), state: 'running', message: '', detected: 0, processed: 0, held: 0, deferred: 0, holds: [], written: []};
  const fails = (await env.store.get('fixed_fails')) || {};
  const parked = (await env.store.get('fixed_parked')) || {};
  const holdRow = (v, kind, reason, extra) => {
    const key = fixedRowKey(v);
    const h = {row: v.row, company: v.company, caseId: v.caseId, kind, reason, ...(extra || {})};
    if (fails[key]) { h.fails = fails[key].count; h.alert = fails[key].count >= FIXED_FAIL_ALERT; }
    st.holds.push(h);
  };
  const failRow = (v, reason) => {
    const key = fixedRowKey(v);
    const f = fails[key] || {count: 0};
    fails[key] = {count: f.count + 1, reason, at: now.getTime(), row: v.row, company: v.company};
    holdRow(v, 'transient', reason);
  };
  const finish = async (state, message) => {
    st.state = state; if (message) st.message = message;
    st.held = st.holds.length;
    await env.store.set('fixed_fails', fails);
    await env.store.set('fixed_parked', parked);
    return st;
  };
  const probs = fixedProblems(s);
  if (probs.length) return finish('error', '設定が必要です：' + probs.join('、'));
  // 1) シートを読む
  let read;
  try { read = await env.gas({action: 'fixedRead', ...fixedBase(s), read: fixedReadLetters(s), expect: fixedExpect(s)}); }
  catch (e) { return finish('error', 'スプレッドシートを読めませんでした（' + e.message + '）。何も書いていません。次回やり直します'); }
  if (!read || !read.scriptVersion || read.scriptVersion < FIXED_GAS_VERSION) return finish('error', 'スプレッドシート側のスクリプトが古い版です（第3版が必要）。貼り直して再デプロイしてください。何も書いていません');
  if ((read.headerProblems || []).length) return finish('error', '見出しが想定と違うため、何もしていません：' + read.headerProblems.join('／'));
  const views = (read.rows || []).map(r => fixedRowView(s, r));
  const det = fixedDetect(views);
  st.detected = det.pending.length + det.preHeld.length;
  for (const {v, reason} of det.preHeld) holdRow(v, 'conflict', reason);
  // 前回、書く先に別の値があって保留した行は、C の値が変わるまで照合し直さない
  const queue = [];
  for (const v of det.pending) {
    const p = parked[fixedRowKey(v)];
    if (p && p.sig === v.phone + '|' + v.status) { holdRow(v, 'conflict', p.reason + '（値を直すと次回照合します）'); continue; }
    if (p) delete parked[fixedRowKey(v)];
    queue.push(v);
  }
  st.deferred = Math.max(0, queue.length - FIXED_POLL_LIMIT);
  const work = queue.slice(0, FIXED_POLL_LIMIT);
  if (!work.length) return finish('done', st.detected ? '' : '未処理の行はありません');
  // 2) OFZA のタブ・ログイン（開いていなければ照合せずに保留。「未登録」とは扱わない）
  const ofza = env.makeOfza(s);
  let offline = '';
  try {
    const tab = await ofza.findTab();
    if (!tab) offline = 'OFZA のタブが開いていないため照合していません（保留）';
    else if (!(await ofza.loggedIn())) offline = 'OFZA にログインしていないため照合していません（保留）';
  } catch (e) { offline = 'OFZA の状態を確かめられないため照合していません（保留）：' + e.message; }
  if (offline) { for (const v of work) holdRow(v, 'offline', offline); return finish('offline', offline); }
  // 3) 1行ずつ判定し、20件ごとに書き戻す
  const queueW = [];
  const flush = async () => {
    if (!queueW.length) return;
    const batch = queueW.splice(0);
    let j;
    try { j = await env.gas(fixedWritePayload(s, batch)); }
    catch (e) { for (const b of batch) failRow(b.v, 'スプレッドシートに書き戻せませんでした（' + e.message + '）'); return; }
    if (!j || j.scriptVersion < FIXED_GAS_VERSION) { for (const b of batch) failRow(b.v, 'スプレッドシート側のスクリプトが古い版です'); return; }
    const byRow = new Map((j.results || []).map(r => [Number(r.row), r]));
    for (const b of batch) {
      const r = byRow.get(b.row);
      const key = fixedRowKey(b.v);
      if (r && r.ok) {
        delete fails[key]; delete parked[key];
        st.processed++;
        st.written.push({row: b.row, company: b.v.company, caseId: b.v.caseId, bm: b.j.bm, akless: !b.v.caseId});
      } else {
        const reason = (r && r.reason) || '書き戻しの結果が返ってきませんでした';
        if (/上書きしません/.test(reason)) parked[key] = {sig: b.v.phone + '|' + b.v.status, reason};
        holdRow(b.v, /上書きしません/.test(reason) ? 'conflict' : 'identity', reason);
      }
    }
  };
  const seen = new Map();
  let stopped = '';
  // 複数の行を同時に調べる（v1.5.6）。一覧内の重複の確認・20件ごとの書戻しは、元の行の順番で行う
  const pre = work.map(() => null);
  let done = 0;
  if (typeof dbgReset === 'function') { dbgReset(`自動処理 ${work.length} 行（No. はシートの行番号）`); if (typeof perfReset === 'function') perfReset(s); }
  await mapPool(s.parallel_companies || 1, work.length, async (n) => {
    const v = work[n];
    if (stopped) { pre[n] = {offline: true}; return; }
    if (env.keepAlive) env.keepAlive();
    const item = fixedItem(v);
    let j;
    if (det.dup.has(v.row)) { const d = det.dup.get(v.row); j = {bm: FIXED_BM.unknown, reason: `シート内で重複：${d.row}行目と${d.key}が同じです（同じ会社に2回送らないため）`, ofzaId: '', log: ''}; }
    else if (!item.url) j = {bm: FIXED_BM.unknown, reason: `公式URL（I列）「${v.url}」が URL の形ではないため、判定できません`, ofzaId: '', log: ''};
    else {
      const tagged = typeof dbgTagged === 'function' ? dbgTagged(ofza, v.row - 1) : ofza;   // デバッグの記録：No. はシートの行番号
      const dc = typeof dbgCompany === 'function' ? dbgCompany(v.row - 1) : null;
      if (dc) { dc.name = item.company || item.url || ''; dc.t0 = Date.now(); }
      try { j = await judge(tagged, item, now); }
      catch (e) {
        if (e.code === 'login' || e.code === 'tab') { if (!stopped) stopped = (e.code === 'login' ? 'OFZA のログインが切れた' : 'OFZA のタブが閉じられた') + 'ため、この行から先は照合していません（保留）'; pre[n] = {offline: true}; return; }
        j = {hold: {reason: e.message || String(e)}};
      }
      finally { if (dc) { dc.t1 = Date.now(); dc.result = j ? (j.bm || (j.hold ? '保留' : '')) : '保留'; } }
    }
    pre[n] = {j, item};
    done++;
    if (env.onProgress) env.onProgress(done, work.length, v);
  }, () => !!stopped);
  // ログインが切れた・タブが閉じられた行から先は、同時に調べ終わっていても書かずに保留（決まり：その行から先は保留）
  const cut = pre.findIndex(x => !x || x.offline);
  for (let n = 0; n < work.length; n++) {
    const v = work[n];
    const got = pre[n];
    if (!got || got.offline || (cut >= 0 && n > cut)) { holdRow(v, 'offline', stopped || 'OFZA に接続できないため保留'); continue; }
    let j = got.j;
    const item = got.item;
    if (j.hold) { failRow(v, j.hold.reason); continue; }
    // 同じ回の中で同じ会社（登録ID・電話・URL・会社名）が出てきたら、2回目は判定不可（同じ会社に2回送らない）
    const res = {ofza_id: j.ofzaId, found_phone: j.c && j.c !== '記載なし' ? j.c : ''};
    const dupB = findBatchDuplicate(seen, item, res);
    if (dupB && j.bm !== FIXED_BM.unknown) j = {...j, bm: FIXED_BM.unknown, d: undefined, c: undefined, reason: `同じ回の${work[dupB.no - 1].row}行目と${dupB.key}が同じです（同じ会社に2回送らないため）。元の判定：${j.bm}・${j.reason || ''}`};
    rememberBatch(seen, n + 1, item, res);
    queueW.push({row: v.row, v, j, key: fixedKeyOf(v), values: fixedValues(s, j, v, now)});
    if (queueW.length >= FIXED_WRITE_BATCH) await flush();
  }
  await flush();
  return finish('done', stopped || '');
}

// ------------------------------------------------------------------ 記録タブ（固定ブック）：OFZA に書けた行に「OFZA記載完了」を付ける
// 対象：BM が「ofza問題なし」で、完了チェックがまだ無く、対象外でない行（行の範囲を指定できる）
function fixedRecordTargets(s, read, from, to) {
  const views = (read.rows || []).map(r => fixedRowView(s, r));
  return views.filter(v => v.bm === FIXED_BM.ok && v.company && !fixedIsOut(v) && (!s.fixed_record_gate || v.target.includes('記載OK')) && v.done.toUpperCase() !== 'TRUE' && (!from || v.row >= from) && (!to || v.row <= to));
}
function fixedRecordItem(v) {
  return {...fixedItem(v), key: fixedKeyOf(v), view: v};
}
function fixedDonePayload(s, items) {
  return fixedWritePayload(s, items.map(it => ({row: it.row, key: it.key, values: {}, done: true})));
}

if (typeof module !== 'undefined') module.exports = {FIXED_BM, FIXED_REG, FIXED_TOOL_MARK, FIXED_POLL_LIMIT, FIXED_WRITE_BATCH, FIXED_FAIL_ALERT, FIXED_GAS_VERSION, fixedReadLetters, fixedExpect, fixedBase, fixedProblems, fixedRowView, fixedRowKey, fixedDetect, fixedItem, historyLineDate, historyScan, fixedJudge, fixedMemo, fixedValues, fixedWritePayload, runFixedPoll, fixedRecordTargets, fixedRecordItem, fixedDonePayload};
