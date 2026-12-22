// 営業オート（1つにまとめた拡張機能）：ツールごとの「仕切り」
// 4つのツールと管理ツールを1つの拡張機能に入れても、それぞれが前と同じように動くように、
// chrome.* をツールごとに見せ分ける。
//   ・保存（chrome.storage）：キーの頭に「ツール名:」を付けて、ツールどうしで混ざらないようにする
//   ・ファイルの場所（getURL・executeScript など）：ツールのフォルダ（list/ など）を頭に付ける
//   ・メッセージ：送るときにツール名の札（__t）を付け、受けるときは自分あての札だけ受ける
//   ・管理ツール → 各ツールの指示（前は拡張機能どうしの onMessageExternal）：中で直接渡す
(function (G) {
  'use strict';
  if (G.__SCOPE) return;
  const MANAGER_ID = 'efegmjjnimbfnklhkeobcjgjnnhdngje'; // 各ツールが「管理ツールからの指示か」を見る値（前の管理ツールの ID）
  const TOOLS = ['list', 'ofza', 'form', 'mail', 'manager'];
  const hasScheme = (u) => /^[a-z][a-z0-9+.-]*:/i.test(u);

  function wrapNs(target, over) {
    return new Proxy(target || {}, {
      get(t, k) {
        if (Object.prototype.hasOwnProperty.call(over, k)) return over[k];
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  }
  // コールバックの形でも Promise の形でも呼べるように
  function cbOr(p, f) { if (typeof f === 'function') { p.then((v) => f(v), () => f()); return undefined; } return p; }

  function makeEvent(real, wrapFn) {
    const map = new Map();
    return {
      addListener(fn) { const w = wrapFn(fn); map.set(fn, w); if (real) real.addListener(w); },
      removeListener(fn) { const w = map.get(fn); if (w && real) real.removeListener(w); map.delete(fn); },
      hasListener(fn) { return map.has(fn); },
      hasListeners() { return map.size > 0; },
    };
  }

  function strip(m) {
    if (m && typeof m === 'object' && !Array.isArray(m) && '__t' in m) { const o = Object.assign({}, m); delete o.__t; return o; }
    return m;
  }
  function tag(m, tool) {
    return m && typeof m === 'object' && !Array.isArray(m) ? Object.assign({}, m, { __t: tool }) : m;
  }

  function storageArea(a, P) {
    if (!a) return a;
    const k = (x) => P + x, un = (x) => x.slice(P.length);
    const over = {
      get(keys, f) {
        if (typeof keys === 'function') { f = keys; keys = null; }
        let p;
        if (keys == null) p = a.get(null).then((all) => { const o = {}; for (const x in all) if (x.startsWith(P)) o[un(x)] = all[x]; return o; });
        else if (typeof keys === 'string') p = a.get(k(keys)).then((r) => { const o = {}; if (k(keys) in r) o[keys] = r[k(keys)]; return o; });
        else if (Array.isArray(keys)) p = a.get(keys.map(k)).then((r) => { const o = {}; keys.forEach((x) => { if (k(x) in r) o[x] = r[k(x)]; }); return o; });
        else { const ks = Object.keys(keys); p = a.get(ks.map(k)).then((r) => { const o = {}; ks.forEach((x) => { o[x] = k(x) in r ? r[k(x)] : keys[x]; }); return o; }); }
        return cbOr(p, f);
      },
      set(items, f) { const o = {}; for (const x in items) o[k(x)] = items[x]; return cbOr(a.set(o), f); },
      remove(keys, f) { return cbOr(a.remove([].concat(keys).map(k)), f); },
      clear(f) { return cbOr(a.get(null).then((all) => a.remove(Object.keys(all).filter((x) => x.startsWith(P)))), f); },
      getBytesInUse(keys, f) { if (typeof keys === 'function') { f = keys; keys = null; } return cbOr(keys == null ? a.get(null).then((all) => a.getBytesInUse(Object.keys(all).filter((x) => x.startsWith(P)))) : a.getBytesInUse([].concat(keys).map(k)), f); },
    };
    if (a.onChanged) over.onChanged = makeEvent(a.onChanged, (fn) => (ch) => { const c = filterChanges(ch, P); if (c) fn(c); });
    return wrapNs(a, over);
  }
  function filterChanges(ch, P) {
    let c = null;
    for (const x in ch) if (x.startsWith(P)) { c = c || {}; c[x.slice(P.length)] = ch[x]; }
    return c;
  }

  // real：本物の chrome、mode：'sw'（裏方）か 'page'（画面・コンテンツスクリプト）
  function make(tool, manifest, real, mode, env) {
    const P = tool + ':';
    const dir = tool + '/';
    const prefixPath = (p) => { p = String(p || ''); if (hasScheme(p)) return p; p = p.replace(/^\/+/, ''); return p.startsWith(dir) ? p : dir + p; };
    const swUrl = (u) => (typeof u === 'string' && u && !hasScheme(u) ? real.runtime.getURL(prefixPath(u)) : u);
    const out = {};
    // ---- runtime
    if (real.runtime) {
      const rt = real.runtime;
      const ro = {
        getURL: (p) => rt.getURL(prefixPath(p)),
        getManifest: () => { const m = JSON.parse(JSON.stringify(manifest)); try { m.bundleVersion = rt.getManifest().version; } catch (e) { /* 単独で入れたとき */ } return m; },
        sendMessage(...args) {
          let cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
          if (typeof args[0] === 'string' && args.length >= 2) {
            const id = args[0], msg = args[1];
            if (id.startsWith('internal:') && env && env.callExternal) return cbOr(env.callExternal(id.slice(9), msg), cb);
            return cb ? rt.sendMessage(id, msg, cb) : rt.sendMessage(id, msg);
          }
          const msg = tag(args[0], tool);
          return cb ? rt.sendMessage(msg, cb) : rt.sendMessage(msg);
        },
        openOptionsPage(cb) {
          const opt = manifest.options_page || (manifest.options_ui && manifest.options_ui.page);
          const p = real.tabs.create({ url: rt.getURL(prefixPath(opt || 'options.html')) });
          return cbOr(p, cb);
        },
      };
      if (mode === 'sw') {
        ro.onMessage = { addListener(fn) { (env.listeners[tool] = env.listeners[tool] || []).push(fn); }, removeListener(fn) { const a = env.listeners[tool] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }, hasListener(fn) { return (env.listeners[tool] || []).includes(fn); } };
        ro.onMessageExternal = { addListener(fn) { (env.external[tool] = env.external[tool] || []).push(fn); }, removeListener(fn) { const a = env.external[tool] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }, hasListener(fn) { return (env.external[tool] || []).includes(fn); } };
      } else {
        ro.onMessage = makeEvent(rt.onMessage, (fn) => (msg, sender, send) => {
          if (msg && typeof msg === 'object' && msg.__t && msg.__t !== tool) return undefined;
          return fn(strip(msg), sender, send);
        });
      }
      out.runtime = wrapNs(rt, ro);
    }
    // ---- storage
    if (real.storage) {
      out.storage = wrapNs(real.storage, {
        local: storageArea(real.storage.local, P),
        session: storageArea(real.storage.session, P),
        sync: storageArea(real.storage.sync, P),
        onChanged: makeEvent(real.storage.onChanged, (fn) => (ch, area) => { const c = filterChanges(ch, P); if (c) fn(c, area); }),
      });
    }
    // ---- scripting：ファイルはツールのフォルダから。先に仕切り（__scope.js）を入れる
    if (real.scripting) {
      const sc = real.scripting;
      out.scripting = wrapNs(sc, {
        executeScript(inj, cb) {
          const i = Object.assign({}, inj);
          if (Array.isArray(i.files) && i.files.length) {
            i.files = [dir + '__scope.js'].concat(i.files.map(prefixPath));
            if (env && env.tabTool && i.target && i.target.tabId != null) env.tabTool[i.target.tabId] = tool;
          }
          return cbOr(sc.executeScript(i), cb);
        },
        insertCSS(inj, cb) { const i = Object.assign({}, inj); if (Array.isArray(i.files)) i.files = i.files.map(prefixPath); return cbOr(sc.insertCSS(i), cb); },
      });
    }
    // ---- tabs・windows・offscreen・notifications（裏方では、相対の URL がツールのフォルダを指すように）
    if (real.tabs) {
      const tb = real.tabs;
      const to = { sendMessage(tabId, msg, ...rest) { return tb.sendMessage(tabId, tag(msg, tool), ...rest); } };
      if (mode === 'sw') {
        to.create = (props, cb) => cbOr(tb.create(Object.assign({}, props, props && props.url ? { url: swUrl(props.url) } : {})), cb);
        to.update = (...a) => {
          const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null;
          const i = typeof a[0] === 'object' && a[0] ? 0 : 1;
          if (a[i] && a[i].url) a[i] = Object.assign({}, a[i], { url: swUrl(a[i].url) });
          return cbOr(tb.update(...a), cb);
        };
      }
      out.tabs = wrapNs(tb, to);
    }
    if (real.windows && mode === 'sw') {
      const w = real.windows;
      out.windows = wrapNs(w, { create: (props, cb) => cbOr(w.create(Object.assign({}, props, props && typeof props.url === 'string' ? { url: swUrl(props.url) } : props && Array.isArray(props.url) ? { url: props.url.map(swUrl) } : {})), cb) });
    }
    if (real.offscreen && mode === 'sw') {
      const o = real.offscreen;
      out.offscreen = wrapNs(o, { createDocument: (p, cb) => cbOr(o.createDocument(Object.assign({}, p, { url: prefixPath(p.url) })), cb) });
    }
    if (real.notifications) {
      const n = real.notifications;
      const fix = (o) => (o && o.iconUrl && !hasScheme(o.iconUrl) ? Object.assign({}, o, { iconUrl: real.runtime.getURL(prefixPath(o.iconUrl)) }) : o);
      out.notifications = wrapNs(n, {
        create(...a) { const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null; if (typeof a[0] === 'object') a[0] = fix(a[0]); else a[1] = fix(a[1]); return cbOr(n.create(...a), cb); },
        update(id, o, cb) { return cbOr(n.update(id, fix(o)), cb); },
      });
    }
    // ---- 管理ツールが4つのツールを探すとき（前は chrome.management）：中のツールを返す
    if (tool === 'manager' && env && env.manifests) {
      out.management = {
        getAll: (cb) => cbOr(Promise.resolve(TOOLS.filter((t) => t !== 'manager').map((t) => ({ id: 'internal:' + t, name: env.manifests[t].name, version: env.manifests[t].version, enabled: true, type: 'extension' }))), cb),
      };
    }
    return new Proxy(real, { get(t, k) { if (Object.prototype.hasOwnProperty.call(out, k)) return out[k]; return Reflect.get(t, k); } });
  }

  // 裏方（1つの Service Worker）：メッセージをツールごとに振り分ける
  function swEnv(real, manifests) {
    const env = { listeners: {}, external: {}, tabTool: {}, manifests };
    const origin = real.runtime.getURL('');
    real.runtime.onMessage.addListener((msg, sender, send) => {
      let t = msg && typeof msg === 'object' && msg.__t;
      if (!t && sender && sender.url && sender.url.startsWith(origin)) { const seg = sender.url.slice(origin.length).split('/')[0]; if (TOOLS.includes(seg)) t = seg; }
      if (!t && sender && sender.tab) t = env.tabTool[sender.tab.id];
      const targets = t ? [t] : Object.keys(env.listeners);
      const m = strip(msg);
      let keep = false;
      for (const tt of targets) for (const fn of (env.listeners[tt] || []).slice()) { try { if (fn(m, sender, send) === true) keep = true; } catch (e) { console.error(e); } }
      return keep;
    });
    real.tabs && real.tabs.onRemoved.addListener((id) => { delete env.tabTool[id]; });
    // 管理ツール → ツール（前の onMessageExternal と同じ形で渡す）
    env.callExternal = (tool, msg) => new Promise((res, rej) => {
      const ls = env.external[tool] || [];
      if (!ls.length) { rej(new Error('Could not establish connection. Receiving end does not exist.')); return; }
      let done = false, keep = false;
      const reply = (v) => { if (!done) { done = true; res(v === undefined ? undefined : JSON.parse(JSON.stringify(v))); } };
      const m = JSON.parse(JSON.stringify(msg));
      for (const fn of ls) { try { if (fn(m, { id: MANAGER_ID }, reply) === true) keep = true; } catch (e) { rej(e); return; } }
      if (!keep && !done) res(undefined);
    });
    return env;
  }

  G.__SCOPE = {
    TOOLS,
    sw(tool, real, env) { return make(tool, env.manifests[tool], real, 'sw', env); },
    swEnv,
    // 画面・コンテンツスクリプト：このページの chrome をツール用に差し替える
    page(tool, manifest) {
      if (G.__scopeTool) return; // 同じページに2回入っても、差し替えは1回だけ
      const real = G.chrome;
      if (!real) return;
      G.__scopeTool = tool;
      const scoped = make(tool, manifest, real, 'page', null);
      try { Object.defineProperty(G, 'chrome', { value: scoped, configurable: true, writable: true }); }
      catch (e) { console.error('仕切りを入れられません', e); }
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
