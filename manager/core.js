// 営業オート管理：決まりごと（画面・裏方・テストのどれからも使う。chrome API は使わない）
'use strict';

var MGR = (function () {
  // 4つのツール（chrome://extensions の名前で探す）
  const TOOLS = {
    list: { name: 'リスト全件取得', label: 'リスト作成', min: '4.9.0' },
    ofza: { name: 'OFZA 照合・送付記録', label: 'OFZA 照合', min: '1.6.0' },
    form: { name: '問い合わせフォーム送信ツール', label: 'フォーム・DM 送信', min: '1.9.0' },
    mail: { name: '一括送信ツール（Gmail画面操作）', label: 'メール送信', min: '2.5.0' },
  };
  // 貼った表（タブ区切り＝スプレッドシートからのコピー、またはカンマ区切りの CSV）→ [{見出し: 値}]
  function parseTable(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const sep = first.includes('\t') ? '\t' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
      if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const ne = rows.filter((r) => r.some((x) => String(x).trim() !== ''));
    if (ne.length < 2) return [];
    const head = ne[0].map((h) => String(h).trim());
    return ne.slice(1).map((r) => { const o = {}; head.forEach((h, i) => { if (h) o[h] = String(r[i] == null ? '' : r[i]).trim(); }); return o; });
  }

  // 貼ったリストの列の対応付け：統合ブックの項目と、見出しから推測するための別名（統合ブックの IMPORT_ALIASES と同じ考え方）
  const FIELDS = ['会社名', 'HP', '電話番号', 'メールアドレス', '問い合わせURL', '最優先の連絡先', '連絡方法', '問い合わせの種類', 'Instagram', '所在地', '種類', '法人名', '営業お断り', '案件'];
  const FIELD_ALIASES = {
    '会社名': ['クリニック名・会社名', '会社名', '店舗名', '店名', '名前', '顧客名', '施設名', '医院名'],
    'HP': ['URL', 'HP', 'ホームページ', '公式サイト', 'HP（トップURL）', 'サイト'],
    '電話番号': ['電話番号', '電話', 'TEL', '電話番号（管理用）'],
    'メールアドレス': ['メールアドレス', 'メール', 'mail', 'email', 'e-mail'],
    '問い合わせURL': ['問い合わせURL', '問い合わせフォーム', '問い合わせ先URL', '問い合わせ先指定URL', 'お問い合わせURL', 'フォームURL', '問い合わせフォームURL', '問い合わせ先'],
    '問い合わせの種類': ['問い合わせの種類'],
    'Instagram': ['Instagram', 'インスタ', 'インスタグラム'],
    '所在地': ['所在地', '住所'],
    '種類': ['種類（判定）', '種類', '業種', 'ジャンル'],
    '法人名': ['法人名'],
    '営業お断り': ['営業お断り'],
    '案件': ['案件'],
    '最優先の連絡先': ['最優先の連絡先', '優先連絡先', '優先の連絡先'],
    '連絡方法': ['連絡方法', 'アプローチ方法', '送る手段', '希望の手段'],
  };
  const nzh = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  function guessField(header) {
    const h = nzh(header);
    if (!h) return '';
    for (const f of FIELDS) if (FIELD_ALIASES[f].some((a) => nzh(a) === h)) return f;
    for (const f of FIELDS) if (FIELD_ALIASES[f].some((a) => nzh(a).length >= 2 && h.includes(nzh(a)))) return f;
    return '';
  }
  // 見出しの並び全体から推測（同じ項目は1つの列にだけ：名前がそのまま同じ列 → 含む列の順。v2.8）
  function guessAll(headers) {
    const out = {}, used = new Set();
    for (const h of headers) { const n = nzh(h); const f = FIELDS.find((x) => !used.has(x) && FIELD_ALIASES[x].some((a) => nzh(a) === n)); if (n && f) { out[h] = f; used.add(f); } }
    for (const h of headers) { if (out[h] != null) continue; const n = nzh(h); const f = n ? FIELDS.find((x) => !used.has(x) && FIELD_ALIASES[x].some((a) => nzh(a).length >= 2 && n.includes(nzh(a)))) : ''; out[h] = f || ''; if (f) used.add(f); }
    return out;
  }
  // 「連絡方法」の値 → 送る手段（フォーム／メール／DM）。統合ブックの wantChannel_ と同じ
  function wantChannel(v) {
    v = String(v || '').trim();
    if (!v) return '';
    if (/メール|mail/i.test(v)) return 'メール';
    if (/DM|インスタ|instagram/i.test(v)) return 'DM';
    if (/問い?合わ?せ|フォーム|form/i.test(v)) return 'フォーム';
    return '';
  }
  // このリストの送る手段：'列' ＝連絡方法の列どおり／'メール' ＝メールアドレスがある会社はメールを先に／'フォーム'／'' ＝案件の順番どおり
  const PREFERS = [['', '案件の手段の順番どおり'], ['列', '「連絡方法」の列どおり'], ['メール', 'メールアドレスがある会社はメールを先に'], ['フォーム', '問い合わせフォームを先に']];
  function guessPrefer(mapping) {
    const fs = Object.values(mapping || {});
    if (fs.includes('連絡方法')) return '列';
    if (fs.includes('メールアドレス') || fs.includes('最優先の連絡先')) return 'メール';
    return '';
  }
  // 表（1行目が見出し）を、列ごとの対応（{見出し: 項目 か ''}）で、統合ブックの項目名の行に直す
  function applyMapping(rows, mapping, prefer) {
    return rows.map((r) => {
      const o = {}; Object.keys(mapping).forEach((h) => { const f = mapping[h]; if (f && r[h] != null && String(r[h]).trim() !== '') o[f] = o[f] ? o[f] : String(r[h]).trim(); });
      // 最優先の連絡先：メールならメールアドレス、URL なら問い合わせURL（Instagram の URL は Instagram）へ（入っていない欄にだけ）
      const pc = o['最優先の連絡先']; delete o['最優先の連絡先'];
      if (pc) {
        const em = pc.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
        if (em && !/^https?:/i.test(pc)) { if (!o['メールアドレス']) o['メールアドレス'] = em[0]; }
        else if (/^https?:\/\//i.test(pc)) { if (/instagram\.com\//i.test(pc)) { if (!o['Instagram']) o['Instagram'] = pc; } else if (!o['問い合わせURL']) o['問い合わせURL'] = pc; }
      }
      // 送る手段：列どおり／メール優先／フォーム優先（使える連絡先がある会社だけ）
      const col = wantChannel(o['連絡方法']); delete o['連絡方法'];
      let want = '';
      if (prefer === '列') want = col;
      else if (prefer === 'メール') want = o['メールアドレス'] ? 'メール' : col;
      else if (prefer === 'フォーム') want = (o['問い合わせURL'] || o['HP']) ? 'フォーム' : col;
      if (want) o['希望の手段'] = want;
      return o;
    }).filter((o) => o['会社名'] || o['HP']);
  }
  // 対応付けの確認：会社名か HP がない・空きが多い列を知らせる
  function checkMapping(rows, mapping) {
    const fs = Object.values(mapping).filter(Boolean);
    const warn = [];
    if (!fs.includes('会社名') && !fs.includes('HP')) warn.push('「会社名」か「HP」の列を選んでください');
    const dupF = fs.filter((f, i) => fs.indexOf(f) !== i);
    if (dupF.length) warn.push('同じ項目を2つの列に選んでいます：' + [...new Set(dupF)].join('・') + '（左の列を優先します）');
    Object.keys(mapping).forEach((h) => {
      const f = mapping[h];
      if (!f || !rows.length) return;
      const empty = rows.filter((r) => !String(r[h] || '').trim()).length / rows.length;
      if ((f === '会社名' || f === 'HP') && empty > 0.3) warn.push(`「${h}」（${f}）の ${Math.round(empty * 100)}% が空です。列の選び間違いではないか確かめてください`);
      if (f === 'HP' && rows.slice(0, 20).filter((r) => String(r[h] || '').trim() && !/^(https?:\/\/|www\.)|\.[a-z]{2,}/i.test(r[h])).length > 5) warn.push(`「${h}」は URL に見えない値が多いです`);
      if (f === 'メールアドレス' && rows.slice(0, 20).filter((r) => String(r[h] || '').trim() && !/@/.test(r[h])).length > 5) warn.push(`「${h}」はメールアドレスに見えない値が多いです`);
    });
    return warn;
  }

  // 版の比較（'1.5.35' と '1.5.4' など）。a が新しければ正
  function cmpVer(a, b) {
    const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
    return 0;
  }
  // 同じ名前の拡張機能が複数入っているとき：オンのもの → 新しい版の順に並べる
  function pickTools(all, name) {
    return (all || []).filter((x) => x.name === name && x.type === 'extension')
      .sort((a, b) => (b.enabled - a.enabled) || cmpVer(b.version, a.version));
  }

  // 統合ブックの流し方（統合ブックの MODES と同じ文字）
  // 画面に出す順（工程「確認→本文→記載→送付」のどこからどこまでか）。追撃だけは統合ブックには送らず、管理ツールが追撃を始める
  const MODES = ['全部まとめて（確認→本文→記載→送付）', '確認だけ（記載しない）', '確認→本文まで（記載・送付しない）', '記載のみ（本文済みの会社・送付しない）', '記載・送付のみ（本文済みの会社・実際に送ります）', '送付のみ', '追撃だけ（未返信の会社にメール）'];
  const KIND = { [MODES[0]]: 'all', [MODES[1]]: 'check', [MODES[2]]: 'prep', [MODES[3]]: 'record', [MODES[4]]: 'send', [MODES[5]]: 'sendonly', [MODES[6]]: 'followup' };
  // 前の名前（実行中の指示・古い画面）も同じ意味に読む
  const OLD_MODES = { 'OFZA〜送付まで（一括）': MODES[0], 'OFZA〜本文作成まで（送付は待つ）': MODES[2], '準備済みを送付': MODES[4], 'OFZAに記載のみ（送付は待つ）': MODES[3], '記載済みを送付': MODES[5] };
  const normMode = (m) => (KIND[m] ? m : OLD_MODES[m] || '');
  // 動く工程（図に色を付ける）と、実際に送るか
  const STEPS_OF = { all: ['確認', '本文', '記載', '送付'], check: ['確認'], prep: ['確認', '本文'], record: ['記載'], send: ['記載', '送付'], sendonly: ['送付'], followup: ['追撃'] };
  const SENDS = { all: true, send: true, sendonly: true, followup: true };
  const ORDERS = ['古い順', '新しい順'];
  const CMD_LABEL = { composeThenSend: '本文作成 → 送信', both: '本文作成 → 送付', compose: '本文作成', send: '送信', dm: 'Instagram DM（入力のみ・送信は人が押す）', followup: '追撃メールの送付', record: 'OFZA への送付の記載', runNow: 'OFZA 照合' };

  // 各ツールにやってもらう順番
  // all ＝ 本文作成 → OFZA に記載 → 記載できた会社だけ送信、prep ＝ 本文作成だけ、send ＝ OFZA に記載 → 送信（本文はできている）
  // 統合ブックは、OFZA に記載するまで各ツールの行を「送信待ち」（フォーム G）・承認なし（メール I）で止めている
  function buildSteps(kind, sheets, opts) {
    sheets = sheets || {};
    opts = opts || {};
    const uniq = (a) => [...new Set((a || []).filter(Boolean))];
    const steps = [];
    // 本文を人に頼む案件では、ツールに本文を作らせない（担当が書いて F列にチェックしたものだけ記載・送付へ進む）
    if ((kind === 'all' || kind === 'prep') && !opts.noCompose) {
      uniq(sheets.form).forEach((sheet) => steps.push({ tool: 'form', cmd: 'compose', sheet }));
      uniq(sheets.mail).forEach((sheet) => steps.push({ tool: 'mail', cmd: 'compose', sheet }));
    }
    if (kind === 'prep') return steps;
    if (kind !== 'sendonly') steps.push({ tool: 'ofza', cmd: 'record', sheet: '統合ブック' });
    if (kind === 'record') return steps;
    uniq(sheets.form).forEach((sheet) => steps.push({ tool: 'form', cmd: 'send', sheet }));
    uniq(sheets.mail).forEach((sheet) => steps.push({ tool: 'mail', cmd: 'send', sheet }));
    // Instagram DM は「入力のみ」（送信ボタンは人が押す）なので、始めるだけで終わりを待たない
    uniq(sheets.dm).forEach((sheet) => steps.push({ tool: 'form', cmd: 'dm', sheet, noWait: true }));
    return steps;
  }

  // 追撃：一括送信ツールの「追撃」モードで、メールの案件シートを順に送る
  function followupSteps(sheets) {
    return [...new Set(((sheets || {}).mail || []).filter(Boolean))].map((sheet) => ({ tool: 'mail', cmd: 'followup', sheet }));
  }

  // 今日、自動の追撃を始める時刻か（hour 時を過ぎていて、今日まだ始めていない）
  function followupTime(now, hour, lastAt) {
    const d = new Date(now);
    if (d.getHours() < hour) return false;
    if (!lastAt) return true;
    const l = new Date(lastAt);
    return !(l.getFullYear() === d.getFullYear() && l.getMonth() === d.getMonth() && l.getDate() === d.getDate());
  }

  // 手順が終わったか（status はそのツールが返した状態）
  function stepDone(step, status, now) {
    if (step.noWait) return true;
    if (!status || !status.ok) return false;
    const since = now - (step.startedAt != null ? step.startedAt : now);
    if (step.tool === 'form') return since > 15000 && !status.sending && !status.composing && !status.chainSend && !status.dm;
    if (step.tool === 'mail') return !!(status.last && status.last.state === 'done' && status.last.at >= (step.startedAt || 0) - 5000);
    if (step.tool === 'ofza' && step.cmd === 'runNow') return since > 10000 && !status.running;
    if (step.tool === 'ofza' && step.cmd === 'record') {
      const r = status.record;
      if (r && r.at >= (step.recordAt || 0) && /^(done|error|busy)$/.test(r.state)) return true;
      // 画面が記載を始めないまま（OFZA 照合ツールの画面が開けない・別の画面で止まっている）：3分で見切る。記載はしていないので、会社は記載待ちのまま次の回に回る
      return !!(r && r.state === 'starting' && now - (r.at || 0) > RECORD_START_MS);
    }
    return true;
  }

  // ---- 並行に進める（v2.8）：全員の確認を待たず、空いたツールから、その時できる仕事をする ----
  // 流し方 → やる仕事（OFZA の確認は、確認中の会社がいれば常にする）
  const WANTS = { all: { compose: 1, record: 1, send: 1 }, check: {}, prep: { compose: 1 }, send: { record: 1, send: 1 }, record: { record: 1 }, sendonly: { send: 1 } };
  function mergeWants(a, b) { const o = Object.assign({}, a || {}); Object.keys(b || {}).forEach((k) => { if (b[k]) o[k] = 1; }); return o; }
  // 統合ブックの件数（案件ごと）から、仕事の残り
  function workOf(ankens, anken) {
    const k = ['waiting', 'composeForm', 'composeMail', 'composeDm', 'recordable', 'sendForm', 'sendMail', 'sendDm'];
    const o = {}; k.forEach((x) => { o[x] = sumOf(ankens, anken, x); });
    return o;
  }
  const RECORD_START_MS = 3 * 60000; // OFZA の記載を頼んでから、画面が始めるまで待つ時間
  // ツールが手を空けているか。active は管理ツールが出した最後の指示
  function toolBusy(tool, status, active, now) {
    if (active && !active.done && now - (active.startedAt || 0) < 20000) return true; // 出したばかり（まだ状態に出ていない）
    if (!status || !status.ok) return true; // 届かないツールには指示を出さない
    if (tool === 'form') return !!(status.sending || status.composing || status.chainSend || status.dm);
    if (tool === 'mail') return !!(status.last && status.last.state === 'running' && now - (status.last.at || 0) < 3 * 3600000);
    if (tool === 'ofza') {
      const r = status.record;
      return !!(status.running || (r && ((r.state === 'running' && now - (r.updatedAt || r.at || 0) < 2 * 3600000) || (r.state === 'starting' && now - (r.at || 0) < RECORD_START_MS))));
    }
    return false;
  }
  // 仕事ごとの「進まない」の判定：同じ仕事を終えても件数が減らなければ、件数が変わるまで出さない（同じ指示を繰り返さない）
  const STUCK_KEY = { 'ofza:runNow': 'waiting', 'ofza:record': 'recordable', 'form:compose': ['composeForm', 'composeDm'], 'form:send': 'sendForm', 'mail:compose': 'composeMail', 'mail:send': 'sendMail' };
  function countFor(key, work) { const k = STUCK_KEY[key]; return (Array.isArray(k) ? k : [k]).reduce((n, x) => n + (Number(work[x]) || 0), 0); }
  function isStuck(job, key, work) { const s = (job.stuck || {})[key]; return !!(s && s.count === countFor(key, work)); }
  // 次に出す指示（ツールごとに最大1つ）。sheets は各ツールの案件シート
  function planPipe(job, work, busy, now) {
    const w = job.wants || {};
    const out = [];
    const pick = (tool, cmd, sheet, extra) => { const key = tool + ':' + cmd; if (STUCK_KEY[key] && isStuck(job, key, work)) return false; out.push(Object.assign({ tool, cmd, sheet, key }, extra || {})); return true; };
    // 仕事のあるタブ（リストごとのタブ）を先に。統合ブックが古くてタブの数がなければ、案件の送り先
    const sheet = (k, kind) => { const t = (job.tabs || {})[k] || {}; const hit = Object.keys(t).find((n) => (t[n][kind || 'send'] || 0) > 0); return hit || ((job.sheets || {})[k] || [])[0] || '統合ブック'; };
    if (!busy.ofza) {
      const canCheck = work.waiting > 0 && !isStuck(job, 'ofza:runNow', work);
      const canRecord = w.record && work.recordable > 0 && !isStuck(job, 'ofza:record', work);
      // 確認と記載はどちらも OFZA の画面を使うので1つずつ。両方あるときは交互（記載が後回しにならないよう、確認は1回分ずつ）
      if (canRecord && (!canCheck || job.lastOfza === 'runNow')) pick('ofza', 'record', '統合ブック');
      else if (canCheck) pick('ofza', 'runNow', '', { maxRounds: canRecord ? 1 : 100 });
    }
    if (!busy.form) {
      if (w.compose && !job.noCompose && work.composeForm + work.composeDm > 0 && pick('form', 'compose', sheet('form', 'compose'))) { /* 本文作成 */ }
      else if (w.send && work.sendForm > 0 && pick('form', 'send', sheet('form', 'send'))) { /* 送信 */ }
      else if (w.send && work.sendDm > 0 && now - (job.dmAt || 0) > 30 * 60000) out.push({ tool: 'form', cmd: 'dm', sheet: sheet('dm', 'send'), key: 'form:dm', noWait: true });
    }
    if (!busy.mail) {
      if (w.compose && !job.noCompose && work.composeMail > 0 && pick('mail', 'compose', sheet('mail', 'compose'))) { /* 本文作成 */ }
      else if (w.send && work.sendMail > 0) pick('mail', 'send', sheet('mail', 'send'));
    }
    return out;
  }
  // 残っている仕事（進まなくなった仕事は、長く進まなければ数えない）
  function pendingWork(job, work, now, stuckMs) {
    const w = job.wants || {};
    const live = (key) => { const s = (job.stuck || {})[key]; return countFor(key, work) > 0 && !(s && s.count === countFor(key, work) && now - s.since > stuckMs); };
    const left = [];
    if (live('ofza:runNow')) left.push('ofza:runNow');
    if (w.compose && !job.noCompose) { if (live('form:compose')) left.push('form:compose'); if (live('mail:compose')) left.push('mail:compose'); }
    if (w.record && live('ofza:record')) left.push('ofza:record');
    if (w.send) { if (live('form:send')) left.push('form:send'); if (live('mail:send')) left.push('mail:send'); }
    return left;
  }

  // 見張り：進み具合（統合ブックの段階の件数と、いまの手順）が変わらないまま limitMs たったら true
  function stalled(prev, sig, now, limitMs) {
    if (!prev || prev.sig !== sig) return { sig, since: now, stalled: false };
    return { sig, since: prev.since, stalled: now - prev.since > limitMs, notifiedAt: prev.notifiedAt };
  }

  // 統合ブックの件数から、対象の案件の合計
  function sumOf(ankens, anken, key) {
    return (ankens || []).filter((a) => !anken || anken === 'すべて' || a.name === anken).reduce((n, a) => n + (Number(a[key]) || 0), 0);
  }

  // 補充を頼む案件（不足がある・最近頼んでいない）。いちばん不足の多い案件から
  function refillTarget(ankens, lastAt, now, gapMs) {
    const list = (ankens || []).filter((a) => a.name !== '（案件なし）' && a.shortage > 0 && now - ((lastAt || {})[a.name] || 0) > gapMs);
    list.sort((a, b) => b.shortage - a.shortage);
    return list[0] || null;
  }

  return { guessAll, wantChannel, PREFERS, guessPrefer, WANTS, mergeWants, workOf, toolBusy, planPipe, pendingWork, countFor, STUCK_KEY, FIELDS, guessField, applyMapping, checkMapping, TOOLS, MODES, KIND, OLD_MODES, normMode, STEPS_OF, SENDS, ORDERS, stalled, CMD_LABEL, buildSteps, followupSteps, followupTime, stepDone, sumOf, refillTarget, cmpVer, pickTools, parseTable };
})();
if (typeof module !== 'undefined') module.exports = MGR;
