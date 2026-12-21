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
  const MODES = ['OFZA〜送付まで（一括）', 'OFZA〜本文作成まで（送付は待つ）', '準備済みを送付', 'OFZAに記載のみ（送付は待つ）', '記載済みを送付'];
  const KIND = { [MODES[0]]: 'all', [MODES[1]]: 'prep', [MODES[2]]: 'send', [MODES[3]]: 'record', [MODES[4]]: 'sendonly' };
  const ORDERS = ['古い順', '新しい順'];
  const CMD_LABEL = { composeThenSend: '本文作成 → 送信', both: '本文作成 → 送付', compose: '本文作成', send: '送信', dm: 'Instagram DM（入力のみ・送信は人が押す）', followup: '追撃メールの送付', record: 'OFZA への送付の記載' };

  // 各ツールにやってもらう順番
  // all ＝ 本文作成 → OFZA に記載 → 記載できた会社だけ送信、prep ＝ 本文作成だけ、send ＝ OFZA に記載 → 送信（本文はできている）
  // 統合ブックは、OFZA に記載するまで各ツールの行を「送信待ち」（フォーム G）・承認なし（メール I）で止めている
  function buildSteps(kind, sheets) {
    sheets = sheets || {};
    const uniq = (a) => [...new Set((a || []).filter(Boolean))];
    const steps = [];
    if (kind === 'all' || kind === 'prep') {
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
    if (step.tool === 'ofza' && step.cmd === 'record') {
      const r = status.record;
      return !!(r && r.at >= (step.recordAt || 0) && /^(done|error|busy)$/.test(r.state));
    }
    return true;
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

  return { TOOLS, MODES, KIND, ORDERS, stalled, CMD_LABEL, buildSteps, followupSteps, followupTime, stepDone, sumOf, refillTarget, cmpVer, pickTools, parseTable };
})();
if (typeof module !== 'undefined') module.exports = MGR;
