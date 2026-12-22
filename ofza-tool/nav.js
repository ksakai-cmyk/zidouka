// 一次確認（v1.7.0）：全件ナビ（OFZA の写し・約86万件）で、統合ブックが取り込んだ会社を先に確かめる
//
// ・全件ナビは統合ブック（ハブ）経由で読む（読むだけ）。名前・店舗名・電話・ID の索引をこの拡張機能の中（IndexedDB）に持つ
// ・判定は固定モードと同じ fixedJudge（同じ照合・同じ履歴の読み方）。OFZA の検索・読み込みの代わりに、写しを使う
// ・ToDo タブ・OFZA への書き込みは使わない（写しにないため）。送る直前の OFZA の確認と記載は今までどおり OFZA で行う
// ・どの会社を確かめるかは統合ブックが配る（2台で同じ会社を取らない）。結果は統合ブックの「一次確認」列に返す

const NAV_DB = 'ofza-nav';
const navIndex = {ready: false, date: '', count: 0, names: '', starts: null, ids: null, part: null, row: null, group: null, groups: [], parts: [], phK: null, phI: null, syncedAt: 0};

function navHub() {
  const c = (typeof self !== 'undefined' && self.OFZA_HUB) || {};
  return {url: String(c.hubUrl || ''), token: String(c.hubToken || '')};
}
async function navHubCall(payload, tries = 3) {
  const h = navHub();
  if (!h.url || !h.token) throw new Error('統合ブックのつなぎ先が入っていません（営業オートの zip で入れ直してください）');
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(h.url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({...payload, token: h.token}), redirect: 'follow'});
      const j = await r.json();
      if (j && j.ok === false && j.busy && i < tries - 1) { await new Promise(r2 => setTimeout(r2, 3000 * (i + 1))); continue; }
      if (j && j.ok === false) throw new Error('統合ブック：' + (j.error || '失敗'));
      return j;
    } catch (e) { last = e; if (/統合ブック：/.test(String(e && e.message))) throw e; await new Promise(r2 => setTimeout(r2, 2000 * (i + 1))); }
  }
  throw last || new Error('統合ブックに接続できません');
}

// ------------------------------------------------------------------ 索引
function navBuild(chunks, date) {
  // chunks：[{partNo, rows:[[行, ID, 名前, 店舗名, P1, P2, P3, P4, データフォルダID, URL_1], ...]}]
  let n = 0; for (const c of chunks) n += c.rows.length;
  const ids = new Float64Array(n), part = new Uint8Array(n), row = new Int32Array(n), group = new Int32Array(n), starts = new Int32Array(n);
  const groups = [], gIx = new Map(), names = [], phK = [], phI = [];
  let i = 0, off = 0;
  for (const c of chunks) for (const r of c.rows) {
    ids[i] = Number(r[1]) || 0; part[i] = c.partNo; row[i] = Number(r[0]) || 0;
    const g = String(r[8] || ''); if (!gIx.has(g)) { gIx.set(g, groups.length); groups.push(g); } group[i] = gIx.get(g);
    const seg = '\n' + nameKey(r[2]) + '\t' + nameKey(r[3]);
    starts[i] = off; off += seg.length; names.push(seg);
    for (let k = 4; k < 8; k++) { const d = digits(r[k]); if (d.length >= 9 && d.length <= 15) { phK.push(phoneKey(d)); phI.push(i); } }
    i++;
  }
  const order = Uint32Array.from(phK.keys()).sort((a, b) => phK[a] - phK[b]);
  return {date, count: n, names: names.join('') + '\n', starts, ids, part, row, group, groups, phK: Float64Array.from(order, x => phK[x]), phI: Int32Array.from(order, x => phI[x]), syncedAt: Date.now()};
}
function navSet(m, parts) { Object.assign(navIndex, m, {ready: true, parts: parts || m.parts || []}); }
function navDb() {
  return new Promise((res, rej) => { const r = indexedDB.open(NAV_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function navSave(m) {
  const db = await navDb();
  const v = {date: m.date, count: m.count, names: m.names, starts: m.starts.buffer, ids: m.ids.buffer, part: m.part.buffer, row: m.row.buffer, group: m.group.buffer, groups: m.groups, parts: m.parts, phK: m.phK.buffer, phI: m.phI.buffer, syncedAt: m.syncedAt};
  await new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, 'v1'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
}
async function navLoad() {
  if (navIndex.ready) return true;
  try {
    const db = await navDb();
    const v = await new Promise((res, rej) => { const tx = db.transaction('kv', 'readonly'); const g = tx.objectStore('kv').get('v1'); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); });
    db.close();
    if (!v) return false;
    navSet({...v, starts: new Int32Array(v.starts), ids: new Float64Array(v.ids), part: new Uint8Array(v.part), row: new Int32Array(v.row), group: new Int32Array(v.group), phK: new Float64Array(v.phK), phI: new Int32Array(v.phI)}, v.parts);
    return true;
  } catch (e) { return false; }
}
// 全件ナビの更新日時が同じなら読み直さない
async function navSync(progress = () => {}, force = false) {
  await navLoad();
  const meta = await navHubCall({action: 'navMeta'});
  const stamp = `${meta.updated || ''}／${(meta.parts || []).length}`;
  if (!force && navIndex.ready && navIndex.date === stamp && navIndex.count > 0) return {same: true, count: navIndex.count, date: stamp};
  const chunks = [];
  let total = 0;
  for (let p = 0; p < meta.parts.length; p++) {
    const part = meta.parts[p], rows = [];
    for (let offset = 0; offset != null;) {
      progress(`全件ナビを読み込んでいます（${p + 1}/${meta.parts.length}・${(total + rows.length).toLocaleString()} 件）`);
      const r = await navHubCall({action: 'navPart', partId: part.id, offset, limit: 10000}, 4);
      for (const x of r.rows || []) rows.push(x);
      offset = r.next;
      if (!(r.rows || []).length) break;
    }
    chunks.push({partNo: p, rows}); total += rows.length;
  }
  const m = {...navBuild(chunks, stamp), parts: meta.parts.map(x => x.id)};
  navSet(m, m.parts);
  try { await navSave(m); } catch (e) {}   // 保存できなくても、この回は使える
  return {same: false, count: m.count, date: stamp};
}
const navLabel = () => navIndex.ready ? `全件ナビ（${String(navIndex.date).split('／')[0] || '日付不明'} 時点・${navIndex.count.toLocaleString()} 件）` : '全件ナビ（未読み込み）';

// 名前（部分一致・全角半角や空白をそろえて）または電話（数字が同じ）で探す。OFZA の検索と同じく、上限まで
function navFind(query, cap = 200) {
  const q = String(query || ''), d = digits(q), out = [];
  const phoneLike = d.length >= 9 && !/[^\d\s\-‐－ー()（）+＋]/.test(q.normalize('NFKC'));
  if (phoneLike) {
    const a = navIndex.phK, x = phoneKey(d);
    let lo = 0, hi = a.length - 1, at = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else { if (a[m] === x) at = m; hi = m - 1; } }
    if (at >= 0) for (let j = at; j < a.length && a[j] === x && out.length < cap; j++) if (!out.includes(navIndex.phI[j])) out.push(navIndex.phI[j]);
    return out;
  }
  const k = nameKey(q).replace(/[\n\t]/g, '');
  if (k.length < 1) return out;
  const s = navIndex.names, st = navIndex.starts;
  let pos = s.indexOf(k);
  while (pos !== -1 && out.length < cap) {
    let lo = 0, hi = st.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st[m] <= pos) lo = m; else hi = m - 1; }
    if (!out.includes(lo)) out.push(lo);
    const next = lo + 1 < st.length ? st[lo + 1] : s.length;
    pos = s.indexOf(k, Math.max(pos + 1, next));
  }
  return out;
}
function navIdx(id) {
  const n = Number(id), a = navIndex.ids;
  for (let i = 0; i < a.length; i++) if (a[i] === n) return i;
  return -1;
}

// ------------------------------------------------------------------ OFZA の代わり（読むだけ）
const NAV_EXTRA_COLS = {'ID': 'id', '名前': 'name', 'データフォルダID': 'customer_group_id', '契約フラグ': 'contract_flag', '架電禁止フラグ': 'prohibit_flag', '次回ToDo': 'next_todo', 'Memo': 'memo', '最終架電日時': 'last_call_at'};
const navFlag = (v) => /^(true|1|はい|on|✓|☑)$/i.test(String(v || '').trim()) ? 1 : 0;
class NavOfza extends Ofza {
  constructor(settings) {
    super({...settings, mirror_enabled: false}, null, {noOpen: true});
    this.cache = new Map();
    this.byId = new Map();
    this.colMap = null;
    this.pending = [];
    this.timer = null;
  }
  async columns() {
    if (this.cols) return this.cols;
    if (!this.colsP) this.colsP = (async () => {
      let map = (await store.get('nav_cols')) || null;
      if (!map || !map.at || Date.now() - map.at > 24 * 3600e3) { const j = await navHubCall({action: 'navCols'}); map = {at: Date.now(), map: j.map || []}; await store.set('nav_cols', map); }
      const cols = {};
      for (const [col, disp] of map.map) cols[disp] = col;
      for (const [disp, col] of Object.entries(NAV_EXTRA_COLS)) if (!cols[disp]) cols[disp] = col;
      this.cols = cols;
      return cols;
    })().finally(() => { this.colsP = null; });
    return this.colsP;
  }
  async findTab() { return {id: 0}; }
  async loggedIn() { return true; }
  async todoTab() { return null; }   // 写しに ToDo タブはない（検索結果・登録の「次回ToDo」で見る）
  async api() { throw Object.assign(new Error('一次確認では OFZA に接続しません'), {code: 'http'}); }
  async rawSearch(query) {
    return this.cached('s:' + query, async () => navFind(query).map(i => {
      const id = String(navIndex.ids[i]);
      this.byId.set(id, i);
      return {id: Number(id), name: '', customer_group_id: navIndex.groups[navIndex.group[i]], __i: i};
    })).then(async rows => {
      // 名前と電話は登録から読む（一覧の段階でも OFZA の検索結果と同じ項目をそろえる）
      const recs = await Promise.all(rows.map(r => this.read(r.id, r.customer_group_id).catch(() => null)));
      return rows.map((r, k) => recs[k] ? {...r, name: recs[k].name, tel_1: recs[k].tel_1, tel_2: recs[k].tel_2, tel_3: recs[k].tel_3, tel_4: recs[k].tel_4, next_todo: recs[k].next_todo} : r);
    });
  }
  async read(id, groupId) { return this.cached(`r:${id}`, () => this.readNow(id, groupId)); }
  readNow(id) {
    const key = String(id);
    let i = this.byId.has(key) ? this.byId.get(key) : navIdx(id);
    if (i < 0) return Promise.reject(new Error(`全件ナビに ID ${id} がありません`));
    return new Promise((res, rej) => {
      this.pending.push({partId: navIndex.parts[navIndex.part[i]], row: navIndex.row[i], id: key, res, rej});
      if (this.pending.length >= 25) this.flush();
      else if (!this.timer) this.timer = setTimeout(() => this.flush(), 40);
    });
  }
  async flush() {
    clearTimeout(this.timer); this.timer = null;
    const batch = this.pending.splice(0, 25);
    if (!batch.length) return;
    try {
      const cols = await this.columns();
      const j = await navHubCall({action: 'navRows', items: batch.map(b => ({partId: b.partId, row: b.row, id: b.id}))}, 4);
      const got = new Map((j.rows || []).map(x => [x.id, x.rec]));
      for (const b of batch) {
        const src = got.get(b.id);
        if (!src) { b.rej(new Error(`全件ナビの ID ${b.id} を読めません（並びが変わった可能性。全件ナビを読み直します）`)); continue; }
        const rec = {};
        for (const [disp, v] of Object.entries(src)) { const c = cols[disp]; if (c) rec[c] = v; }
        rec.id = Number(src['ID']); rec.name = src['名前'] || ''; rec.customer_group_id = src['データフォルダID'] || '';
        rec.contract_flag = navFlag(src['契約フラグ']); rec.prohibit_flag = navFlag(src['架電禁止フラグ']);
        b.res(rec);
      }
    } catch (e) { for (const b of batch) b.rej(e); }
    if (this.pending.length) this.flush();
  }
}

// ------------------------------------------------------------------ 一次確認を回す（統合ブックから受け取り → 判定 → 返す）
async function firstRunOnce(settings, opts = {}) {
  const t0 = Date.now(), budget = opts.budgetMs || 4 * 60e3, out = {done: 0, ok: 0, ng: 0, hold: 0, errors: []};
  const progress = opts.progress || (() => {});
  const sync = await navSync(progress);
  out.nav = navLabel(); out.synced = !sync.same;
  const worker = opts.worker || 'OFZA照合ツール';
  while (Date.now() - t0 < budget) {
    const todo = await navHubCall({action: 'firstTodo', limit: opts.limit || 15, worker});
    const items = todo.items || [];
    out.left = todo.left;
    if (!items.length) break;
    const results = [];
    const nav = new NavOfza(todo.sentRule ? {...settings, sent_rule: todo.sentRule} : settings);
    let k = 0;
    const one = async () => {
      while (k < items.length) {
        const x = items[k++];
        progress(`一次確認中：${x.company || x.id}（${out.done + results.length + 1}件目）`);
        try {
          const item = fixedItem({company: x.company, url: x.url, phone: x.phone, row: 0});
          item.address = x.address || '';
          if (!item.company && !item.url && !digits(item.phone)) { results.push({id: x.id, bm: FIXED_BM.unknown, reason: '会社名・URL・電話のどれもないため判定できません'}); continue; }
          const j = await fixedJudge(nav, item);
          results.push(j.hold ? {id: x.id, hold: j.hold} : {id: x.id, bm: j.bm, reason: j.reason, ofzaId: j.ofzaId || ''});
        } catch (e) { results.push({id: x.id, hold: {reason: String(e && e.message || e).slice(0, 200)}}); out.errors.push(String(e && e.message || e)); }
      }
    };
    await Promise.all([one(), one(), one()]);
    const r = await navHubCall({action: 'firstResult', results, nav: navIndex.date}, 4);
    out.done += r.done || 0; out.hold += r.hold || 0;
    for (const x of results) { if (x.hold) continue; if (/問題なし/.test(x.bm)) out.ok++; else out.ng++; }
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = {navIndex, navBuild, navSet, navFind, navIdx, NavOfza, firstRunOnce, navLabel, navFlag};
