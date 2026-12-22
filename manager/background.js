// 営業オート管理 - 裏方：統合ブックと4つのツールに指示を出し、1分ごとに様子を見て次へ進める
importScripts('core.js', 'config.js');

const ALARM = 'mgr-tick';
const LOG_MAX = 300;
const REFILL_GAP_MS = 6 * 3600000;      // 同じ案件の補充は6時間あける
const REFILL_CHECK_MS = 30 * 60000;     // 補充が要るかは30分ごとに見る
const OFZA_TIMEOUT_MS = 6 * 3600000;    // OFZA 照合を待つのは6時間まで
const STEP_TIMEOUT_MS = 12 * 3600000;   // 1つのツールの手順を待つのは12時間まで

// 統合ブックの合言葉の初期値（統合ブックの設定タブ・リスト作成ツールと同じ）と、ウェブアプリの URL の初期値
// config.js に入れておけば、画面で入れなくてよい（リポジトリには空の config.js だけを置き、値は配る zip にだけ入れる）
const DEFAULT_TOKEN = (self.MGR_CONFIG && self.MGR_CONFIG.hubToken) || '';
const DEFAULT_HUB_URL = (self.MGR_CONFIG && self.MGR_CONFIG.hubUrl) || '';

const get = async (k) => (await chrome.storage.local.get(k))[k];
const set = (o) => chrome.storage.local.set(o);

// デバッグ用の詳細な記録（統合ブック・ツールへの指示と返事、かかった時間）。画面の「デバッグ情報」でコピー・保存できる
const DEBUG_MAX = 3000;
async function dbg(kind, data) {
  const list = (await get('mgr_debug')) || [];
  list.push({ at: Date.now(), kind, data });
  await set({ mgr_debug: list.slice(-DEBUG_MAX) });
}

async function log(text, warn) {
  const logs = (await get('mgr_log')) || [];
  logs.unshift({ at: Date.now(), text: String(text), warn: !!warn });
  await set({ mgr_log: logs.slice(0, LOG_MAX) });
}

// ---------- 統合ブック ----------
async function hub(body) {
  const s = (await get('mgr_settings')) || {};
  const url = String(s.hubUrl || DEFAULT_HUB_URL).trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/.test(url)) throw new Error('統合ブックのウェブアプリURLを設定してください');
  const t0 = Date.now();
  const short = (x) => { const o = Object.assign({}, x); if (Array.isArray(o.rows)) o.rows = o.rows.length + '行'; if (Array.isArray(o.items)) o.items = o.items.length + '件'; return o; };
  let r, j;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: s.hubToken || DEFAULT_TOKEN }, body)), redirect: 'follow' });
    j = await r.json().catch(() => null);
  } catch (e) { await dbg('hub', { req: short(body), ms: Date.now() - t0, error: String(e && e.message || e) }); throw e; }
  await dbg('hub', { req: short(body), ms: Date.now() - t0, http: r.status, ok: j && j.ok, result: j && (j.result || j.error), released: j && j.released });
  if (!j) throw new Error(`統合ブックから返事がありません（HTTP ${r.status}）`);
  if (!j.ok) throw new Error(j.error || '統合ブックでエラー');
  return j;
}

// ---------- 4つのツール ----------
async function findTools() {
  const all = await chrome.management.getAll();
  const out = {};
  for (const [key, t] of Object.entries(MGR.TOOLS)) {
    const c = MGR.pickTools(all, t.name);
    const e = c[0];
    out[key] = e ? { id: e.id, enabled: e.enabled, version: e.version, old: MGR.cmpVer(e.version, t.min) < 0, copies: c.length, others: c.slice(1).map((x) => ({ id: x.id, enabled: x.enabled, version: x.version })) } : null;
  }
  return out;
}
async function tool(key, cmd, extra) {
  const T = MGR.TOOLS[key];
  const all = await chrome.management.getAll();
  const c = MGR.pickTools(all, T.name).filter((x) => x.enabled);
  if (!MGR.pickTools(all, T.name).length) return { ok: false, error: `${T.label}（${T.name}）が入っていません` };
  if (!c.length) return { ok: false, error: `${T.label} が無効になっています（chrome://extensions でオンに）` };
  let last = '';
  // 同じ名前が複数入っていても、窓口のある（新しい版の）ものに届くまで順に試す
  for (const e of c) {
    try {
      const t0 = Date.now();
      const r = await chrome.runtime.sendMessage(e.id, Object.assign({ cmd }, extra || {}));
      if (cmd !== 'status' && cmd !== 'drafts') await dbg('tool', { tool: key, cmd, extra, ms: Date.now() - t0, reply: r });
      if (r) return r;
      last = '返事がありません';
    } catch (err) { last = err.message; }
  }
  const v = c.map((x) => 'v' + x.version).join('・');
  const old = c.every((x) => MGR.cmpVer(x.version, T.min) < 0);
  return { ok: false, error: old
    ? `${T.label} は古い版（${v}）が入っています。配った zip の新しい版（v${T.min}）のフォルダを「パッケージ化されていない拡張機能を読み込む」で入れ直してください（古い方は削除）`
    : `${T.label}（${v}）に届きません。chrome://extensions でこのツールの再読み込みボタンを押してください：${last}` };
}

// 統合ブックにつながったら、リスト作成ツールと OFZA 照合ツールにつなぎ先を配る（変わったときだけ）
async function syncTools(st) {
  const s = (await get('mgr_settings')) || {};
  const url = String(s.hubUrl || DEFAULT_HUB_URL).trim(), token = s.hubToken || DEFAULT_TOKEN;
  const out = [];
  const l = await tool('list', 'status');
  if (l.ok && !l.hubReady) {
    const r = await tool('list', 'config', { hubUrl: url, hubToken: token });
    out.push(r.ok ? 'リスト作成ツールに統合ブックのつなぎ先を入れました' : 'リスト作成ツールにつなぎ先を入れられません：' + r.error);
  }
  if (st && st.bookId) {
    const o = await tool('ofza', 'status');
    if (o.ok && (!o.fixedMode || o.sheet !== 'OFZA確認' || o.spreadsheet !== st.bookId)) {
      const r = await tool('ofza', 'config', { spreadsheet: st.bookId, sheet: 'OFZA確認', headerRow: 1, dataRow: 2 });
      out.push(r.ok ? (r.changed ? 'OFZA 照合ツールの固定モードを、統合ブックの「OFZA確認」タブに向けました（前の設定は残してあります）' : '') : 'OFZA 照合ツールの設定を変えられません：' + r.error);
    }
  }
  for (const t of out.filter(Boolean)) await log(t, /られません/.test(t));
  return out.filter(Boolean);
}

// ---------- 実行（案件・件数・流し方） ----------
// v2.8：全員の OFZA 確認を待たず、終わった会社から本文作成・記載・送付へ進める（空いたツールから並行に）。
// 実行中でも次の指示を足せる（統合ブックが会社ごとに流し方を覚えているので、指示はまとめて1つの流れで進める）
async function startJob({ anken, list, count, mode, order }) {
  mode = MGR.normMode(mode);
  const kind = MGR.KIND[mode];
  if (!kind) return { ok: false, error: '流し方を選んでください' };
  if (kind === 'followup') return startFollowup(false);
  const cur = await get('mgr_job');
  const running = cur && cur.phase !== 'done';
  if (running && !cur.pipe) return { ok: false, error: '追撃メールの送付中です。終わってから始めてください' };
  let r;
  try { r = await hub({ action: 'release', anken, list: list || 'すべて', count, mode, order: order || '古い順' }); }
  catch (e) { await log('実行できません：' + e.message, true); return { ok: false, error: e.message }; }
  await log(`統合ブック：${r.result}`);
  // 1件も流れなかったら、ツールは動かさない（「終わりました」と出て何もしていない、を防ぐ）
  if (r.released === 0) return { ok: false, error: '流せる会社が 0件でした：' + r.result };
  // 通しの自動がオフ（統合ブックの設定）：統合ブックに流すだけ。各ツールには指示を出さない（v2.11。通しの自動は「はい」に戻せばまた使える）
  if (r.autoPipe === false) {
    await log('通しの自動はオフなので、各ツールには指示を出していません。OFZA の確認・記載・送付は、各ツールの画面で始めてください');
    return { ok: true, result: r.result + '（通しの自動はオフ：各ツールの画面で始めてください）' };
  }
  let job;
  if (running) {
    job = cur;
    job.wants = MGR.mergeWants(job.wants, MGR.WANTS[kind]);
    if (job.anken !== anken) job.anken = 'すべて';
    if ((job.list || '') !== (list && list !== 'すべて' ? list : '')) job.list = '';
    job.count = Number(job.count || 0) + Number(count || 0);
    job.released = Number(job.released || 0) + Number(r.released || 0);
    job.mode = job.mode === mode ? mode : '複数の指示';
    job.orders = (job.orders || []).concat([{ at: Date.now(), anken, list: list || 'すべて', count, mode, released: r.released }]);
    job.stuck = {};
    if (r.sheets) job.sheets = r.sheets;
    await log(`実行中の流れに足しました（${anken}・${mode}・${r.released}件）`);
  } else {
    job = { pipe: true, anken, list: list && list !== 'すべて' ? list : '', count, released: r.released, mode, kind, wants: Object.assign({}, MGR.WANTS[kind]), sheets: r.sheets || {},
      noCompose: kind === 'check' || (r.compose ? r.compose !== 'AI（ツールで作る）' : false), startedAt: Date.now(), phase: 'pipe', active: {}, stuck: {}, orders: [{ at: Date.now(), anken, list: list || 'すべて', count, mode, released: r.released }] };
  }
  await set({ mgr_job: job, mgr_watch: null });
  await ensureAlarm();
  tick();
  return { ok: true, result: r.result + (running ? '（実行中の流れに足しました）' : '') };
}

// 追撃：統合ブックで「追撃の日を過ぎた」行があれば、一括送信ツールの追撃モードで送る
async function startFollowup(auto) {
  const cur = await get('mgr_job');
  if (cur && cur.phase !== 'done') return { ok: false, error: '実行中の指示があります。終わってから追撃を送ります' };
  await hubRun(null);
  const st = await hub({ action: 'status' });
  const due = MGR.sumOf(st.ankens, 'すべて', 'followupDue');
  if (!due) { if (!auto) await log('追撃の日を過ぎた会社はありません'); return { ok: true, result: '追撃の対象なし' }; }
  const steps = MGR.followupSteps(st.sheets);
  if (!steps.length) return { ok: false, error: 'メールの案件シートが分かりません' };
  const job = { anken: 'すべて', count: due, mode: '追撃メール', kind: 'followup', sheets: st.sheets, startedAt: Date.now(), round: 0, phase: 'tools', steps, i: 0 };
  await set({ mgr_job: job });
  await log(`追撃の日を過ぎた ${due.toLocaleString()}件に、追撃メールを送ります${auto ? '（毎日の自動）' : ''}`);
  await ensureAlarm();
  tick();
  return { ok: true, result: `追撃 ${due}件` };
}

async function stopJob() {
  const job = await get('mgr_job');
  if (job && job.phase !== 'done') {
    job.phase = 'done'; job.endedAt = Date.now(); job.stopped = true;
    await set({ mgr_job: job });
    await tool('form', 'stop');
    await log('止めました（フォーム送信ツールも止めました。一括送信ツールは操作画面の「停止」で止めてください）', true);
  }
  return { ok: true };
}

let ticking = false;
let LAST_AUTO = null;   // 統合ブックの「通しの自動（営業オート）」（status で更新）
async function autoPipeNow() { if (LAST_AUTO === null) { try { LAST_AUTO = (await hub({ action: 'status' })).autoPipe; } catch (e) {} } return LAST_AUTO; }
async function tick() {
  if (ticking) return;
  ticking = true;
  try { await tickSync(); await tickJob(); await tickDrafts(); await tickFollowup(); await tickRefill(); }
  catch (e) { await log('エラー：' + e.message, true); }
  finally { ticking = false; }
}

async function hubRun(job) {
  try {
    const r = await hub({ action: 'run' });
    if (/配布/.test(r.result || '')) { if (job) job.dispatched = true; await log('統合ブック：' + r.result); }
    return r;
  } catch (e) { await log('統合ブックを動かせません：' + e.message, true); return null; }
}

// OFZA への記載が終わったら：記載できた会社だけ送信に回す（統合ブックが止めを外す）。
// 記載できなかった会社は統合ブックが「要確認」にして送らない。記載が終わらなかったとき（エラー・ほかの処理中）は、何も送らない
// 一括送信ツールで Gmail の下書きに入れた行を、統合ブックに「下書き」として伝える（伝えられなかった分は次に回す）
async function tickDrafts() {
  const r = await tool('mail', 'drafts').catch(() => null);
  const pending = ((await get('mgr_drafts')) || []).concat(r && r.ok && Array.isArray(r.items) ? r.items : []);
  if (!pending.length) return;
  try {
    const h = await hub({ action: 'drafts', items: pending.slice(0, 2000) });
    await set({ mgr_drafts: pending.slice(2000) });
    if (h.marked) await log(`Gmail の下書きに入れた ${h.marked}件を、統合ブックで「下書き」にしました`);
  } catch (e) { await set({ mgr_drafts: pending.slice(-10000) }); }
}

async function afterRecord(rec) {
  if (rec && rec.state === 'done') {
    const parts = [`記載 ${rec.recorded || 0}件`];
    if (rec.failed) parts.push(`失敗 ${rec.failed}件`);
    if (rec.held) parts.push(`電話番号だけ一致で保留 ${rec.held}件`);
    await log('OFZA への送付の記載が終わりました（' + parts.join('・') + '）');
    try {
      const r = await hub({ action: 'recordDone' });
      if (r.failed) await log(`OFZA に記載できなかった ${r.failed}件は送らずに「要確認」にしました`, true);
    } catch (e) { await log('統合ブックに記載の結果を伝えられません：' + e.message, true); }
  } else {
    const why = rec && rec.message ? '：' + rec.message : rec && rec.state === 'starting' ? '：OFZA 照合ツールの画面が記載を始めませんでした（OFZA 照合ツールのタブが開いているか、ログインしているか、確認の画面で止まっていないかを見てください）' : '';
    await log('OFZA への送付の記載ができませんでした' + why + '。記載していない会社には送らず、記載待ちのままにしました（OFZA 照合ツールを確かめてから、もう一度流すと頼み直します）', true);
  }
  await hubRun(null);
}

// 見張り：30分たっても進み具合が変わらなければ知らせる（その後も30分ごと）
const STALL_MS = 30 * 60000;
async function watch(job, now) {
  let st = null;
  try { st = await hub({ action: 'status' }); } catch (e) { st = null; }
  const a = st ? (st.ankens || []).filter((x) => job.anken === 'すべて' || x.name === job.anken).map((x) => x.stages || {}) : 'つながらない';
  const sig = JSON.stringify([job.phase, job.i, job.round, a]);
  const w = MGR.stalled(await get('mgr_watch'), sig, now, STALL_MS);
  if (w.stalled && (!w.notifiedAt || now - w.notifiedAt > STALL_MS)) {
    const step = job.steps && job.steps[job.i];
    const where = job.phase === 'ofza' ? 'OFZA 照合' : step ? `${MGR.TOOLS[step.tool].label}「${step.sheet}」の${MGR.CMD_LABEL[step.cmd]}` : '次の手順';
    const msg = `${Math.round((now - w.since) / 60000)}分、進んでいません（${where}）。PC のスリープ・ログイン切れ・ツールの画面が閉じていないか確かめてください`;
    await log(msg, true);
    await dbg('watch', { msg, sig });
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon48.png', title: '営業オート管理：止まっていませんか', message: msg });
    w.notifiedAt = now;
  }
  await set({ mgr_watch: w });
}

async function tickJob() {
  const job = await get('mgr_job');
  if (!job || job.phase === 'done') return;
  const now = Date.now();
  await watch(job, now).catch(() => {});
  if (job.pipe) return tickPipe(job, now);
  if (job.phase === 'ofza') {
    await hubRun(job);
    const st = await hub({ action: 'status' });
    const waiting = MGR.sumOf(st.ankens, job.anken, 'waiting');
    const o = await tool('ofza', 'status');
    if (o.ok && !o.running && waiting > 0) await tool('ofza', 'runNow');
    if (o.ok && o.loggedIn === false) await log('OFZA にログインしていません。ログインした OFZA のタブを開いてください', true);
    if (waiting > 0 && now - job.ofzaSince < OFZA_TIMEOUT_MS) { job.waitingLeft = waiting; await set({ mgr_job: job }); return; }
    if (waiting > 0) await log(`OFZA 照合が ${waiting}件残ったまま6時間たちました。照合が終わった分だけ先へ進めます`, true);
    else await log('OFZA 照合が終わりました。振り分けて各ツールに配ります');
    await hubRun(job);
    job.phase = 'tools'; job.steps = MGR.buildSteps(job.kind, job.sheets, { noCompose: job.noCompose }); job.i = 0; job.dispatched = false;
    await set({ mgr_job: job });
  }
  if (job.phase === 'tools') {
    await hubRun(job);
    const step = job.steps[job.i];
    if (!step) {
      // 送れなかった会社が次の手段（メール・DM）に回ったら、もう一巡する（最大3巡）
      if (!['prep', 'followup', 'record'].includes(job.kind) && job.dispatched && job.round < 3) {
        job.round++; job.dispatched = false; job.steps = MGR.buildSteps('all', job.sheets, { noCompose: job.noCompose }); job.i = 0;
        await log(`次の手段に回った会社があるので、もう一巡します（${job.round}巡目）`);
        await set({ mgr_job: job });
        return;
      }
      job.phase = 'done'; job.endedAt = now;
      await set({ mgr_job: job });
      const msg = `終わりました：${job.anken}・${job.mode}・依頼 ${job.count}件のうち流したのは ${job.released != null ? job.released : '？'}件（送れたかどうかは統合ブックの段階で確かめてください）`;
      await log(msg);
      chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon48.png', title: '営業オート管理', message: msg });
      return;
    }
    const label = `${MGR.TOOLS[step.tool].label}「${step.sheet}」の${MGR.CMD_LABEL[step.cmd]}`;
    if (!step.startedAt) {
      const r = await tool(step.tool, step.cmd, { sheet: step.sheet });
      step.startedAt = now;
      if (r && r.at) step.recordAt = r.at;
      if (!r.ok) { await log(`${label}を始められません：${r.error}`, true); step.done = true; job.i++; }
      else await log(`${label}を始めました`);
      await set({ mgr_job: job });
      return;
    }
    const st = await tool(step.tool, 'status');
    if (MGR.stepDone(step, st, now) || now - step.startedAt > STEP_TIMEOUT_MS) {
      if (step.tool === 'ofza' && step.cmd === 'record') await afterRecord(st && st.record);
      else if (!step.noWait) await log(`${label}が終わりました`);
      step.done = true; job.i++;
      await set({ mgr_job: job });
    }
  }
}

const STUCK_END_MS = 45 * 60000; // 進まない仕事は、45分たったら「残り」に数えない（統合ブックが30分で要確認に回すのを待ってから）
const PIPE_KEYS = ['ofza', 'form', 'mail'];
async function tickPipe(job, now) {
  await hubRun(job);
  const st = await hub({ action: 'status' });
  if (st.autoPipe === false) {
    // 通しの自動をオフにした：動いていた流れはここで止める（送付シートの行はそのまま。各ツールの画面で続けられる）
    job.phase = 'done'; job.endedAt = now;
    await set({ mgr_job: job });
    await log('通しの自動がオフになったので、営業オートからの指示を止めました（送付シートの行はそのままです。続きは各ツールの画面で）');
    return;
  }
  if (st.sheets) job.sheets = Object.assign({}, job.sheets, st.sheets);
  if (st.tabs) job.tabs = st.tabs;
  const work = MGR.workOf(st.ankens, job.anken);
  job.work = work;
  job.active = job.active || {}; job.stuck = job.stuck || {};
  // 各ツールの様子
  const status = {}, busy = {};
  for (const t of PIPE_KEYS) {
    status[t] = await tool(t, 'status').catch(() => null);
    busy[t] = MGR.toolBusy(t, status[t], job.active[t], now);
  }
  if (status.ofza && status.ofza.ok && status.ofza.loggedIn === false && work.waiting + work.recordable > 0) await log('OFZA にログインしていません。ログインした OFZA のタブを開いてください', true);
  // 終わった指示の後始末：件数が減らなければ「進まない」にして、同じ指示を繰り返さない
  for (const t of PIPE_KEYS) {
    const a = job.active[t];
    if (!a || a.done) continue;
    if (!(MGR.stepDone(a, status[t], now) || now - a.startedAt > STEP_TIMEOUT_MS)) continue;
    a.done = true;
    const label = `${MGR.TOOLS[t].label}の${MGR.CMD_LABEL[a.cmd] || a.cmd}`;
    if (a.key === 'ofza:record') await afterRecord(status.ofza && status.ofza.record);
    const after = MGR.STUCK_KEY[a.key] ? MGR.countFor(a.key, work) : 0;
    if (MGR.STUCK_KEY[a.key] && after >= a.before) {
      if (!job.stuck[a.key] || job.stuck[a.key].count !== after) job.stuck[a.key] = { count: after, since: now };
      const why = t === 'ofza' && a.cmd === 'runNow' && status.ofza && status.ofza.status && (status.ofza.status.holds || []).length
        ? '。OFZA 照合ツールの保留：' + status.ofza.status.holds.slice(0, 3).map((h) => `${h.company || h.caseId || h.row + '行目'}（${String(h.reason || '').slice(0, 60)}）`).join('、')
        : '';
      await log(`${label}が終わりましたが、残り ${after}件が減りませんでした。件数が変わるまでこの仕事は出しません${why}`, true);
    } else {
      delete job.stuck[a.key];
      if (!a.noWait) await log(`${label}が終わりました`);
    }
  }
  // 件数が変わった仕事は、また出せる
  Object.keys(job.stuck).forEach((k) => { if (job.stuck[k].count !== MGR.countFor(k, work)) delete job.stuck[k]; });
  // 空いたツールに、いまできる仕事を出す（ツールごとに1つ。OFZA の確認と記載は1つずつ）
  const plan = MGR.planPipe(job, work, busy, now);
  for (const p of plan) {
    const label = `${MGR.TOOLS[p.tool].label}「${p.sheet || '統合ブック'}」の${MGR.CMD_LABEL[p.cmd] || p.cmd}`;
    const r = await tool(p.tool, p.cmd, p.tool === 'ofza' ? { maxRounds: p.maxRounds } : { sheet: p.sheet });
    if (!r || !r.ok) {
      const after = MGR.STUCK_KEY[p.key] ? MGR.countFor(p.key, work) : 0;
      if (MGR.STUCK_KEY[p.key]) job.stuck[p.key] = { count: after, since: (job.stuck[p.key] || {}).since || now };
      await log(`${label}を始められません：${(r && r.error) || 'ツールから返事がありません'}`, true);
      continue;
    }
    job.active[p.tool] = { tool: p.tool, cmd: p.cmd, key: p.key, sheet: p.sheet, startedAt: now, recordAt: r.at, noWait: p.noWait, before: MGR.STUCK_KEY[p.key] ? MGR.countFor(p.key, work) : 0 };
    if (p.tool === 'ofza') job.lastOfza = p.cmd;
    if (p.cmd === 'dm') job.dmAt = now;
    if (!(p.tool === 'ofza' && p.cmd === 'runNow' && r.already)) await log(`${label}を始めました`);
  }
  // いま何をしているか（画面に出す）
  job.doing = PIPE_KEYS.map((t) => {
    const a = job.active[t];
    return { tool: t, label: MGR.TOOLS[t].label, busy: !!busy[t] || plan.some((p) => p.tool === t), cmd: a && !a.done ? MGR.CMD_LABEL[a.cmd] || a.cmd : '' };
  });
  job.stuckNote = Object.keys(job.stuck).map((k) => `${k}：${job.stuck[k].count}件が進んでいません`).join('／');
  // 終わり：どのツールも空いていて、残りの仕事がない（進まない仕事は45分で数えない）
  const left = MGR.pendingWork(job, work, now, STUCK_END_MS);
  const idle = PIPE_KEYS.every((t) => !busy[t] && !plan.some((p) => p.tool === t));
  job.idleTicks = idle && !left.length ? (job.idleTicks || 0) + 1 : 0;
  if (job.idleTicks >= 2) {
    job.phase = 'done'; job.endedAt = now;
    await set({ mgr_job: job });
    const stuck = Object.keys(job.stuck).length ? `。進まなかった仕事：${job.stuckNote}（統合ブックの「要確認」と各ツールの画面で理由を確かめてください）` : '';
    const msg = `終わりました：${job.anken}・${job.mode}・依頼 ${job.count}件のうち流したのは ${job.released != null ? job.released : '？'}件${stuck}`;
    await log(msg, !!stuck);
    chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon48.png', title: '営業オート管理', message: msg });
    return;
  }
  await set({ mgr_job: job });
}

// つなぎ先が入っていれば（config.js か画面）、1時間に1回、リスト作成・OFZA にも配っておく（入れ直し・再インストールに備える）
async function tickSync() {
  const s = (await get('mgr_settings')) || {};
  if (!String(s.hubUrl || DEFAULT_HUB_URL).trim() || !(s.hubToken || DEFAULT_TOKEN)) return;
  const last = (await get('mgr_sync_at')) || 0;
  if (Date.now() - last < 3600000) return;
  await set({ mgr_sync_at: Date.now() });
  try { await syncTools(await hub({ action: 'status' })); } catch (e) { await log('統合ブックにつながりません：' + e.message, true); }
}

// 毎日決まった時刻に、追撃の日を過ぎた分を送る（設定でオンのとき）
async function tickFollowup() {
  const s = (await get('mgr_settings')) || {};
  if (!s.autoFollowup) return;
  if ((await autoPipeNow()) === false) return;   // 通しの自動がオフのときは、追撃も自動では送らない（「追撃だけ」は画面から）
  const job = await get('mgr_job');
  if (job && job.phase !== 'done') return;
  const last = await get('mgr_followup_at');
  if (!MGR.followupTime(Date.now(), Number(s.followupHour) || 10, last)) return;
  await set({ mgr_followup_at: Date.now() });
  const r = await startFollowup(true);
  if (!r.ok) await log('追撃を始められません：' + r.error, true);
}

// ストックが目標より少ない案件があれば、リスト作成ツールに補充を頼む（設定でオンのとき）
async function tickRefill() {
  const s = (await get('mgr_settings')) || {};
  if (!s.autoRefill) return;
  if ((await autoPipeNow()) === false) return;
  const last = (await get('mgr_refill_check')) || 0;
  if (Date.now() - last < REFILL_CHECK_MS) return;
  await set({ mgr_refill_check: Date.now() });
  const st = await hub({ action: 'status' });
  const l = await tool('list', 'status');
  if (!l.ok || l.searching || l.waiting) return;
  const lastAt = (await get('mgr_refill_at')) || {};
  const t = MGR.refillTarget(st.ankens, lastAt, Date.now(), REFILL_GAP_MS);
  if (!t) return;
  const r = await tool('list', 'refill', { anken: t.name });
  lastAt[t.name] = Date.now();
  await set({ mgr_refill_at: lastAt });
  await log(r.ok ? `案件「${t.name}」のストックが ${t.shortage.toLocaleString()}件足りないので、リスト作成ツールに補充を頼みました` : '補充を頼めません：' + r.error, !r.ok);
}

async function ensureAlarm() {
  const a = await chrome.alarms.get(ALARM);
  if (!a) await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) tick(); });
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('manager.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) { await chrome.tabs.update(tabs[0].id, { active: true }); await chrome.windows.update(tabs[0].windowId, { focused: true }); }
  else chrome.tabs.create({ url });
});

// 画面からの頼みごと
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  (async () => {
    if (m.type === 'tools') {
      const found = await findTools();
      const out = {};
      for (const k of Object.keys(MGR.TOOLS)) out[k] = { found: found[k], status: found[k] && found[k].enabled ? await tool(k, 'status') : null };
      return { ok: true, tools: out };
    }
    if (m.type === 'hubStatus') { const st = await hub({ action: 'status' }); LAST_AUTO = st.autoPipe; if (m.sync) st.synced = await syncTools(st); return st; }
    if (m.type === 'firstNow') return tool('ofza', 'firstRun');
    if (m.type === 'start') return startJob(m);
    if (m.type === 'hub' && ['addList', 'addAnken', 'import', 'setListTemplate', 'templates', 'setListPrefer'].includes(m.action)) { const b = Object.assign({}, m); delete b.type; return hub(b); }
    if (m.type === 'stop') return stopJob();
    if (m.type === 'followup') return startFollowup(false);
    if (m.type === 'refill') {
      const r = await tool('list', 'refill', { anken: m.anken });
      await log(r.ok ? `案件「${m.anken}」の補充をリスト作成ツールに頼みました` : '補充を頼めません：' + r.error, !r.ok);
      return r;
    }
    if (m.type === 'ofzaNow') return tool('ofza', 'runNow');
    if (m.type === 'hubRun') return hub({ action: 'run' });
    return { ok: false, error: '知らない操作です' };
  })().then(reply, (e) => reply({ ok: false, error: e.message }));
  return true;
});
ensureAlarm();
tickSync().catch(() => {});
