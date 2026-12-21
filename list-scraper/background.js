// リスト全件取得 - background service worker
importScripts('lib.js', 'lock.js', 'hub-config.js');

const keyOf = (id) => `tab_${id}`;
const APP_URL = chrome.runtime.getURL('app.html');

async function inject(tabId, files) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files });
    return true;
  } catch (e) {
    return false;
  }
}

async function openApp() {
  try {
    const ctxs = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [APP_URL] });
    if (ctxs.length && ctxs[0].tabId >= 0) {
      const t = await chrome.tabs.update(ctxs[0].tabId, { active: true });
      if (t && t.windowId) chrome.windows.update(t.windowId, { focused: true });
      return;
    }
  } catch (e) {}
  chrome.tabs.create({ url: APP_URL });
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const k = keyOf(tabId);
  const got = await chrome.storage.local.get([k, 'lead_search']);
  const s = got[k];
  if (s && (s.panelOpen || s.running)) inject(tabId, ['content.js']);
  const ls = got.lead_search;
  if (ls && ls.tabId === tabId && (ls.phase === 'search' || (ls.phase === 'searchPaused' && ls.awaitingHuman))) inject(tabId, ['lib.js', 'areas.js', 'search.js', 'maps.js']);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const k = keyOf(tabId);
  const got = await chrome.storage.local.get([k, 'lead_search']);
  const s = got[k];
  if (s && s.rows && s.rows.length) {
    s.running = false;
    s.panelOpen = false;
    await chrome.storage.local.set({ last_closed: s });
  }
  chrome.storage.local.remove(k);
  const ls = got.lead_search;
  if (ls && ls.tabId === tabId && ls.phase === 'search') {
    ls.phase = 'searchPaused';
    ls.message = '検索用のタブが閉じられたため一時停止しました。「再開」で続きから検索します。';
    chrome.storage.local.set({ lead_search: ls });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'isUnlocked') {
    LOCK.isUnlocked().then((ok) => sendResponse({ ok }));
    return true;
  }
  if (msg.type === 'whoami') {
    sendResponse({ tabId: sender.tab ? sender.tab.id : null });
    return;
  }
  if (msg.type === 'fetch') {
    LS.fetchPage(msg.url).then(sendResponse);
    return true;
  }
  if (msg.type === 'pfetch') {
    // サイト確認の読み込みと、同じサイトへの間隔の管理はここで行う
    // （ツール画面を裏のタブにすると Chrome がタイマーを大幅に遅らせ、1社に数十秒かかっていたため）
    politeFetchBg(msg.url, msg.timeout, msg.gap, msg.credentials).then(sendResponse);
    return true;
  }
  if (msg.type === 'notify') {
    notify(msg);
    return;
  }
  if (msg.type === 'focusMe' && sender.tab) {
    focusTab(sender.tab.id);
    return;
  }
  if (msg.type === 'searchNext' && sender.tab) {
    const tabId = sender.tab.id;
    setTimeout(async () => {
      const { lead_search: s, lead_config: cfg0 } = await chrome.storage.local.get(['lead_search', 'lead_config']);
      const cfg = (s && s.cfg) || cfg0;
      if (s && cfg && s.phase === 'search' && s.tabId === tabId && s.queryIndex < s.queries.length) {
        chrome.tabs.update(tabId, { url: LS.searchURL(cfg, s) }).catch(() => {});
      }
      sendResponse({ ok: true });
    }, Math.min(msg.delayMs || 8000, 25000));
    return true; // 応答するまで service worker を起こしておく
  }
  if (msg.type === 'render') {
    renderPage(msg.url, msg.wait).then(sendResponse);
    return true;
  }
  if (msg.type === 'renderClose') {
    closeRender();
    return;
  }
  if (msg.type === 'openApp') {
    openApp();
    return;
  }
  if (msg.type === 'openPanel') {
    (async () => {
      if (await inject(msg.tabId, ['content.js'])) chrome.tabs.sendMessage(msg.tabId, { type: 'toggle' }).catch(() => {});
    })();
    return;
  }
});

// ---------------------------------------------------------------- 通知とタブの前面表示
async function focusTab(tabId) {
  try {
    const t = await chrome.tabs.update(tabId, { active: true });
    const w = await chrome.windows.get(t.windowId);
    await chrome.windows.update(t.windowId, Object.assign({ focused: true, drawAttention: true }, w.state === 'minimized' ? { state: 'normal' } : {}));
    return true;
  } catch (e) {
    return false;
  }
}

async function notify(msg) {
  if (msg.focus && msg.tabId != null) await focusTab(msg.tabId);
  if (msg.notify === false) return;
  const id = 'ls-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const opt = {
    type: 'basic', iconUrl: 'icons/icon128.png', title: msg.title || 'リスト全件取得', message: msg.message || '',
    priority: 2, requireInteraction: !!msg.sticky,
  };
  if (msg.tabId != null) opt.buttons = [{ title: msg.button || 'このタブを開く' }];
  if (msg.tabId != null) await chrome.storage.session.set({ ['n_' + id]: msg.tabId });
  chrome.notifications.create(id, opt);
}

async function onNotificationOpen(id) {
  const k = 'n_' + id;
  const tabId = (await chrome.storage.session.get(k))[k];
  if (tabId != null) focusTab(tabId);
  chrome.notifications.clear(id);
  chrome.storage.session.remove(k);
}
chrome.notifications.onClicked.addListener(onNotificationOpen);
chrome.notifications.onButtonClicked.addListener(onNotificationOpen);

// ---------------------------------------------------------------- サイト確認の読み込み（同じサイトへは間隔を空ける）
const gates = new Map();
function politeFetchBg(url, timeoutMs, gap, credentials) {
  const host = LS.domainKey(url);
  const prev = gates.get(host) || Promise.resolve(0);
  const turn = prev.then(async (last) => {
    const wait = last + (gap || 1000) - Date.now();
    if (wait > 0) await LS.sleep(wait);
    return Date.now();
  });
  gates.set(host, turn.catch(() => Date.now()));
  if (gates.size > 3000) gates.clear();
  return turn.then(() => LS.fetchPage(url, timeoutMs, credentials ? { credentials } : undefined));
}

// ---------------------------------------------------------------- フォームの確認用にページを表示して読む
// 静的なHTMLで入力フォームが見つからないページ（Wix・STUDIO・埋め込みフォームなど）だけを、
// 小さな別ウィンドウで実際に表示して、表示後の入力欄を数える。1ページずつ順番に行う。
let renderTab = null, renderWin = null, renderChain = Promise.resolve(), renderIdle = null;
function closeRender() {
  clearTimeout(renderIdle);
  if (renderWin != null) chrome.windows.remove(renderWin).catch(() => {});
  renderWin = null; renderTab = null;
}
function waitLoaded(tabId, ms) {
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); resolve(v); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') fin(true); };
    const t = setTimeout(() => fin(false), ms);
    chrome.tabs.onUpdated.addListener(on);
  });
}
function pageExtras() {
  const T = (el) => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  const links = [...document.querySelectorAll('a[href], [data-href], [onclick*="location"]')].slice(0, 400).map((a) => {
    let href = a.href || a.getAttribute('data-href') || ((a.getAttribute('onclick') || '').match(/location(?:\.href)?\s*=\s*['"]([^'"]+)/) || [])[1] || '';
    try { href = new URL(href, location.href).href; } catch (e) {}
    const img = a.querySelector && a.querySelector('img[alt]');
    return { href, raw: href, text: T(a).slice(0, 60) || (img ? img.getAttribute('alt') : '') || '', title: a.getAttribute('title') || a.getAttribute('aria-label') || '' };
  });
  return { url: location.href, links, text: String(document.body ? document.body.innerText : '').slice(0, 20000) };
}
function renderPage(url, wait) {
  // 1ページごとに小さなウィンドウを開いて閉じる（同じタブで別のサイトへ移ると不安定になることがあるため）
  const job = renderChain.then(async () => {
    clearTimeout(renderIdle);
    let winId = null;
    try {
      const w = await chrome.windows.create({ url, type: 'popup', width: 520, height: 420, left: 0, top: 0, focused: false });
      winId = w.id; renderWin = w.id;
      const tabId = w.tabs[0].id; renderTab = tabId;
      const t = await chrome.tabs.get(tabId).catch(() => null);
      const ok = (t && t.status === 'complete') ? true : await waitLoaded(tabId, 25000);
      await LS.sleep(wait || 2500);
      const frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: LS.formFacts }).catch(() => []);
      const main = await chrome.scripting.executeScript({ target: { tabId }, func: pageExtras }).catch(() => []);
      const facts = { forms: [], iframes: [], scripts: [], heads: [], title: '' };
      for (const f of frames) {
        const r = f && f.result; if (!r) continue;
        facts.forms.push(...r.forms.map((x) => Object.assign(x, { frame: f.frameId || 0 })));
        facts.iframes.push(...r.iframes); facts.scripts.push(...r.scripts);
        if (!f.frameId) { facts.heads = r.heads; facts.title = r.title; }
      }
      const ex = (main[0] && main[0].result) || {};
      return { ok: !!ok || facts.forms.length > 0, url: ex.url || url, facts, links: ex.links || [], text: ex.text || '' };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    } finally {
      if (winId != null) await chrome.windows.remove(winId).catch(() => {});
      renderWin = null; renderTab = null;
    }
  });
  renderChain = job.catch(() => {});
  return job;
}

// ---------- 管理ツール（営業オート管理）からの指示（v4.7） ----------
// 「案件の不足分を集めて統合ブックへ送る」：保存してある条件で集め、終わったら一致の行をその案件へ送る（処理はツール画面の中で動く）
const MANAGER_ID = 'efegmjjnimbfnklhkeobcjgjnnhdngje';
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== MANAGER_ID || !msg) return;
  (async () => {
    if (msg.cmd === 'status') {
      const got = await chrome.storage.local.get(['lead_search', 'hub_refill', 'hub_refill_req', 'hub_refill_last', 'lead_config']);
      const s = got.lead_search;
      const c = got.lead_config || {};
      return { ok: true, tool: 'list', version: chrome.runtime.getManifest().version, searching: !!(s && /^search/.test(s.phase || '') && s.phase !== 'searchDone'),
        waiting: got.hub_refill || got.hub_refill_req || null, last: got.hub_refill_last || null, hubReady: !!((c.hubUrl || (self.LS_HUB || {}).hubUrl) && (c.hubToken || (self.LS_HUB || {}).hubToken)), keywords: String(c.keywords || '').split('\n').filter(Boolean).slice(0, 5) };
    }
    // 営業オート管理から、統合ブックのつなぎ先（URL・合言葉）を受け取る
    if (msg.cmd === 'config') {
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/.test(String(msg.hubUrl || ''))) return { ok: false, error: '統合ブックの URL が正しくありません' };
      const { lead_config: c = {} } = await chrome.storage.local.get('lead_config');
      if (!msg.hubToken) return { ok: false, error: '合言葉がありません' };
      c.hubUrl = String(msg.hubUrl); c.hubToken = String(msg.hubToken);
      await chrome.storage.local.set({ lead_config: c });
      return { ok: true };
    }
    if (msg.cmd === 'refill') {
      if (!msg.anken) return { ok: false, error: '案件がありません' };
      await chrome.storage.local.set({ hub_refill_req: { anken: String(msg.anken), at: Date.now() } });
      await openApp();
      return { ok: true };
    }
    return { ok: false, error: '知らない指示です：' + msg.cmd };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
