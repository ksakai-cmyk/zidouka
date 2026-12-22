// Apps Script の SpreadsheetApp などを、テスト用にメモリ上でまねる（統合ブックのテスト専用・最小限）
'use strict';

function colIndex(L) { let n = 0; for (const c of String(L).toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64); return n; }

class FakeSheet {
  constructor(name, book) { this.name = name; this.book = book; this.data = []; this.maxRows = 1000; this.maxCols = 26; }
  getName() { return this.name; }
  cell(r, c) { return (this.data[r - 1] || [])[c - 1]; }
  put(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
    if (r > this.maxRows) this.maxRows = r;
    if (c > this.maxCols) this.maxCols = c;
  }
  getLastRow() {
    for (let r = this.data.length; r >= 1; r--) if ((this.data[r - 1] || []).some((v) => v !== '' && v != null)) return r;
    return 0;
  }
  getLastColumn() {
    let m = 0;
    this.data.forEach((row) => { for (let c = row.length; c >= 1; c--) if (row[c - 1] !== '' && row[c - 1] != null) { m = Math.max(m, c); break; } });
    return m;
  }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertRowsAfter(_, n) { this.maxRows += n; }
  insertColumnsAfter(_, n) { this.maxCols += n; }
  insertColumnBefore(c) { this.data.forEach((row) => { if (row.length >= c) row.splice(c - 1, 0, ''); }); this.maxCols += 1; }
  setFrozenRows() {} setFrozenColumns() {} setColumnWidth() {}
  insertRowAfter(after) { this.data.splice(after, 0, []); this.maxRows++; }
  deleteRows(r, n) { this.data.splice(r - 1, n); }
  clear() { this.data = []; return this; }
  clearContents() { this.data = []; return this; }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, i) => this.put(r, i + 1, v)); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = a.match(/^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/);
      const c1 = colIndex(m[1]), r1 = m[2] ? +m[2] : 1, c2 = m[3] ? colIndex(m[3]) : c1, r2 = m[4] ? +m[4] : (m[2] && !m[3] ? r1 : this.maxRows);
      return new FakeRange(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    return new FakeRange(this, a, b, c || 1, d || 1);
  }
  getRangeList(a1s) {
    const rs = a1s.map((a) => this.getRange(a));
    const sh = this;
    return { __count: rs.length, setValue(v) { if (sh.__onList) sh.__onList(rs.length); rs.forEach((r) => sh.put(r.r, r.c, v)); return this; }, clearContent() { if (sh.__onList) sh.__onList(rs.length); rs.forEach((r) => { if (sh.cell(r.r, r.c) != null) sh.put(r.r, r.c, ''); }); return this; } };
  }
  setFrozenRows() {} setFrozenColumns() {} setColumnWidth() {}
}

const fmtDisp = (v) => (v instanceof Date ? v.toISOString() : v === true ? 'TRUE' : v === false ? 'FALSE' : v == null ? '' : String(v));

class FakeRange {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = this.sh.cell(this.r + i, this.c + j); row.push(v == null ? '' : v); } out.push(row); } return out; }
  getDisplayValues() { return this.getValues().map((row) => row.map(fmtDisp)); }
  getValue() { return this.getValues()[0][0]; }
  getDisplayValue() { return fmtDisp(this.getValue()); }
  setValues(v) {
    if (v.length !== this.nr || v.some((row) => row.length !== this.nc)) throw new Error(`setValues の大きさが合いません ${v.length}x${v[0] && v[0].length} → ${this.nr}x${this.nc}`);
    v.forEach((row, i) => row.forEach((x, j) => this.sh.put(this.r + i, this.c + j, x)));
    return this;
  }
  setValue(x) { this.sh.put(this.r, this.c, x); return this; }
  setFormula(f) { this.sh.put(this.r, this.c, f); return this; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) if (this.sh.cell(this.r + i, this.c + j) != null) this.sh.put(this.r + i, this.c + j, ''); return this; }
  insertCheckboxes() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { const v = this.sh.cell(this.r + i, this.c + j); if (v === '' || v == null) this.sh.put(this.r + i, this.c + j, false); } return this; }
  setNumberFormat() { return this; } setFontWeight() { return this; } setBackground() { return this; } setNote() { return this; }
  setDataValidation() { return this; } clearDataValidations() { return this; } setWrapStrategy() { return this; } setVerticalAlignment() { return this; }
}

class FakeBook {
  constructor(id, name) { this.id = id; this.name = name || id; this.sheets = []; }
  getId() { return this.id; }
  getName() { return this.name; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  insertSheet(n) { const s = new FakeSheet(n, this); this.sheets.push(s); return s; }
  setSpreadsheetTimeZone() {} setActiveSheet() {} moveActiveSheet() {} rename(n) { this.name = n; }
  toast(msg) { this.toasts = (this.toasts || []).concat(msg); }
}

function makeGlobals(opts) {
  const books = {};
  const active = new FakeBook('HUB', '統合ブック');
  books.HUB = active;
  const props = {};
  const chain = () => { const o = {}; ['requireValueInList', 'setAllowInvalid', 'requireCheckbox'].forEach((k) => { o[k] = () => o; }); o.build = () => ({}); return o; };
  const g = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => active,
      openById: (id) => { if (!books[id]) throw new Error('Exception: No item with the given ID could be found'); return books[id]; },
      newDataValidation: chain,
      WrapStrategy: { CLIP: 'CLIP' },
      getUi: () => ({ createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return m; } }),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
      getProperties: () => Object.assign({}, props), deleteProperty: (k) => { delete props[k]; },
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: { createTextOutput: (t) => ({ text: t, setMimeType() { return this; }, getContent() { return t; } }), MimeType: { JSON: 'json' } },
    Utilities: { DigestAlgorithm: { MD5: 'md5' }, computeDigest: (a, t) => Array.from(require('crypto').createHash('md5').update(String(t)).digest()), base64Encode: (b) => Buffer.from(b.map((x) => x & 255)).toString('base64'), getUuid: () => 'aaaaaaaa-bbbb-cccc-dddd-' + Math.random().toString(16).slice(2, 14), formatDate: (d, tz, f) => { const j = new Date(d.getTime() + 9 * 3600000); const p = (n) => String(n).padStart(2, '0'); return f.replace('yyyy', j.getUTCFullYear()).replace('MM', p(j.getUTCMonth() + 1)).replace('dd', p(j.getUTCDate())).replace('HH', p(j.getUTCHours())).replace('mm', p(j.getUTCMinutes())); } },
    UrlFetchApp: { fetch: (url) => {
      const body = (opts && opts.pages && opts.pages[url]);
      g.__fetched.push(url);
      if (body == null) return { getResponseCode: () => 404, getBlob: () => ({ getDataAsString: () => '' }) };
      return { getResponseCode: () => 200, getBlob: () => ({ getDataAsString: () => body }) };
    } },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => { const t = { timeBased: () => t, everyMinutes: () => t, after: () => t, create: () => t }; return t; }, deleteTrigger: () => {} },
    Logger: { log: () => {} },
    console,
    __fetched: [],
    __books: books,
    __props: props,
  };
  return g;
}

module.exports = { FakeBook, FakeSheet, makeGlobals, colIndex };
