// Instagram の画面で動かす部分（拡張機能が DM のタブにだけ差し込む）
// Instagram の画面は予告なく変わるため、クラス名には頼らず、ボタンの文字・aria-label・入力欄の種類で探す。
(function () {
  if (window.__FSIG) return;
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const txt = (el) => String((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, ' ').trim();
  const label = (el) => [txt(el), el.getAttribute('aria-label') || '', el.getAttribute('title') || ''].join(' ').trim();
  const buttons = () => Array.from(document.querySelectorAll('button, [role="button"], a')).filter(vis);

  const LOGIN_RE = /^\/accounts\/(login|emailsignup)/;
  const NOT_FOUND_RE = /このページはご利用いただけません|ページが見つかりません|Sorry, this page isn't available|Page not found|ユーザーが見つかりません|User not found/i;
  const BLOCK_RE = /後でもう一度実行してください|しばらくしてから(もう一度)?(実行|お試し)|アクションがブロック|一時的にブロック|機能が制限|利用を制限|Try Again Later|Action Blocked|We restrict certain activity|temporarily blocked|You can't send messages|メッセージを送信できません/i;
  const MESSAGE_BTN_RE = /^(メッセージを送信|メッセージ|Message|Send message)$/i;
  const SEND_BTN_RE = /^(送信|Send)$/i;
  const LATER_RE = /^(後で|後で行う|今はしない|Not Now)$/i;

  function composer() {
    const list = Array.from(document.querySelectorAll('[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea')).filter(vis);
    return list.find((el) => /メッセージ|Message/i.test(el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')) || list[0] || null;
  }
  const readComposer = (el) => (el ? ('value' in el && el.tagName === 'TEXTAREA' ? el.value : (el.innerText || el.textContent || '')) : '').replace(/\u00a0/g, ' ').replace(/\n+$/, '');

  // 今の画面の状態（ログイン画面・存在しないアカウント・制限のお知らせ・メッセージボタン・入力欄）
  function state() {
    const body = txt(document.body).slice(0, 20000);
    const login = LOGIN_RE.test(location.pathname) || !!(document.querySelector('input[name="username"]') && document.querySelector('input[name="password"]'));
    const blockMatch = body.match(BLOCK_RE);
    return {
      url: location.href,
      login,
      notFound: !login && NOT_FOUND_RE.test(body),
      blocked: blockMatch ? blockMatch[0] : '',
      messageButton: !!buttons().find((b) => MESSAGE_BTN_RE.test(txt(b)) || MESSAGE_BTN_RE.test(b.getAttribute('aria-label') || '')),
      composer: !!composer()
    };
  }

  // 「通知をオンにする」などのお知らせを「後で」で閉じる（送信には関係しないもの）
  function dismiss() {
    const b = Array.from(document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="button"]')).filter(vis).find((x) => LATER_RE.test(txt(x)));
    if (b) { b.click(); return true; }
    return false;
  }

  // プロフィールの「メッセージ」ボタンを押す
  function openMessage() {
    const b = buttons().find((x) => MESSAGE_BTN_RE.test(txt(x)) || MESSAGE_BTN_RE.test(x.getAttribute('aria-label') || ''));
    if (!b) return { ok: false };
    b.click();
    return { ok: true, label: txt(b) || b.getAttribute('aria-label') };
  }

  // 入力欄に文面を入れる。改行は「改行」として入れる（Enter は送信になるため押さない）
  function fill(text) {
    const el = composer();
    if (!el) return { ok: false, error: 'メッセージの入力欄が見つかりません' };
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      set.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      String(text).split('\n').forEach((line, i) => {
        if (i) document.execCommand('insertLineBreak', false, null);
        if (line) document.execCommand('insertText', false, line);
      });
    }
    const now = readComposer(el);
    const norm = (s) => String(s).replace(/\s+/g, '');
    return { ok: norm(now) === norm(text), text: now };
  }

  // 送信ボタンを押す（見つからなければ入力欄で Enter）
  function send() {
    const el = composer();
    if (!el || !readComposer(el).trim()) return { ok: false, error: '入力欄が空です' };
    const scope = el.closest('form, [role="main"], section') || document;
    const b = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(vis)
      .find((x) => SEND_BTN_RE.test(txt(x)) || SEND_BTN_RE.test(x.getAttribute('aria-label') || ''));
    if (b) { b.click(); return { ok: true, how: 'button' }; }
    el.focus();
    for (const type of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    return { ok: true, how: 'enter' };
  }

  // 送れたか：入力欄が空になり、会話の中に文面の先頭が表示されている
  function sent(text) {
    const el = composer();
    const empty = !el || !readComposer(el).trim();
    const head = String(text).split('\n').map((s) => s.trim()).find(Boolean) || '';
    const probe = head.replace(/\s+/g, '').slice(0, 20);
    const shown = Array.from(document.querySelectorAll('[role="row"], [role="gridcell"], [role="listitem"], div, span'))
      .filter((n) => n !== el && !(el && el.contains(n)) && !n.querySelector('div, span') && vis(n))
      .some((n) => txt(n).replace(/\s+/g, '').includes(probe));
    return { empty, shown, blocked: (txt(document.body).match(BLOCK_RE) || [''])[0] };
  }

  // 「入力のみ」モードの案内（利用者が自分で送信を押して、どちらかのボタンを押すと次へ進む）
  function banner(token, company) {
    const old = document.getElementById('fsig-banner'); if (old) old.remove();
    const host = document.createElement('div'); host.id = 'fsig-banner';
    host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<div style="font:13px/1.5 sans-serif;background:#fff;border:2px solid #1a73e8;border-radius:8px;padding:10px 12px;width:280px;box-shadow:0 4px 16px rgba(0,0,0,.2)">
      <b>DM の文面を入れました</b><div style="margin:4px 0 8px;color:#555"></div>
      <div style="color:#555;margin-bottom:8px">内容を確かめて、Instagram の送信ボタンを自分で押してください。終わったら下のボタンで次へ進みます。</div>
      <button id="sent" style="width:100%;padding:6px;margin-bottom:4px;background:#1a73e8;color:#fff;border:0;border-radius:4px">送った → 次へ</button>
      <button id="skip" style="width:100%;padding:6px;background:#fff;color:#1a73e8;border:1px solid #1a73e8;border-radius:4px">送らない → 次へ</button></div>`;
    root.querySelector('div > div').textContent = company || '';
    root.getElementById('sent').onclick = () => { host.remove(); chrome.runtime.sendMessage({ type: 'dmConfirm', action: 'sent', token }); };
    root.getElementById('skip').onclick = () => { host.remove(); chrome.runtime.sendMessage({ type: 'dmConfirm', action: 'skip', token }); };
    document.documentElement.appendChild(host);
    return true;
  }

  try {
    chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'dmBannerRemove') { const b = document.getElementById('fsig-banner'); if (b) b.remove(); } });
  } catch (e) { /* テスト（拡張機能の外）では使わない */ }

  window.__FSIG = { state, dismiss, openMessage, fill, send, sent, banner, composerText: () => readComposer(composer()) };
})();
