// Gmail の画面上で 1 通作成して送信するスクリプト
// 「作成」→ 宛先・件名・本文を入力 → 入力内容を読み戻して確認 → 送信 → 送信完了を確認
(() => {
  // 拡張機能を更新したときも新しい版がきちんと動くよう、版ごとに1回だけ読み込む
  const VER = '2.4.0';
  if (window.__bulkSenderVer === VER) return;
  window.__bulkSenderVer = VER;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 15000, step = 250) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { const v = fn(); if (v) return v; } catch (e) { /* 続行 */ }
      await sleep(step);
    }
    return null;
  }

  function currentAccount() {
    const m = document.title.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
    return m ? m[0].toLowerCase() : '';
  }


  // 本文を Gmail の作成欄と同じ形（1行=1つの div、空行は <div><br></div>、URLはリンク）で組み立てる
  function fillBody(el, text) {
    while (el.firstChild) el.removeChild(el.firstChild);
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    for (const line of lines) {
      const div = document.createElement('div');
      if (line === '') {
        div.appendChild(document.createElement('br'));
      } else {
        const parts = line.split(/(https?:\/\/[^\s\u3000<>"]+)/);
        parts.forEach((p, i) => {
          if (!p) return;
          // 連続した半角スペースが潰れないように NBSP にする（見た目の文字は変わらない）
          const t = p.replace(/ {2}/g, ' \u00a0').replace(/^ /, '\u00a0').replace(/ $/, '\u00a0');
          if (i % 2 === 1) {
            const a = document.createElement('a');
            a.href = p;
            a.textContent = t;
            div.appendChild(a);
          } else {
            div.appendChild(document.createTextNode(t));
          }
        });
      }
      el.appendChild(div);
    }
  }

  // 作成欄の本文を読み戻す（1行=1つの div。innerText は空行を二重に数えるため使わない）
  function readBody(el) {
    const kids = [...el.childNodes].filter((n) => !(n.nodeType === 3 && n.textContent === ''));
    if (kids.length && kids.every((n) => n.nodeType === 1 && n.tagName === 'DIV')) {
      return kids.map((d) => d.textContent).join('\n');
    }
    return el.innerText;
  }

  const norm = (s) => String(s).replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n')
    .split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/^\n+|\n+$/g, '');

  // 「作成」ボタン（Gmailの表示の違いに備えて複数の方法で探す）
  function findComposeButton() {
    return document.querySelector('div[gh="cm"]') ||
      [...document.querySelectorAll('[role="button"], button')].find((b) => /^(作成|Compose)$/.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
  }

  // Gmail が送信できる状態かと、できない理由
  function gmailState() {
    const url = location.href;
    if (!/^https:\/\/mail\.google\.com\/mail\//.test(url)) return { ready: false, reason: 'Gmailの受信トレイではないページです（' + url.slice(0, 80) + '）' };
    if (document.visibilityState !== 'visible' && !findComposeButton()) return { ready: false, reason: 'Gmailのタブが表示されていません' };
    if (!findComposeButton()) return { ready: false, reason: '「作成」ボタンがまだ表示されていません（読み込み中）' };
    return { ready: true, reason: '' };
  }

  function findSendButton(root) {
    const btns = [...root.querySelectorAll('div[role="button"]')];
    return btns.find((b) => /^(送信|Send)$/.test((b.innerText || '').trim())) ||
      root.querySelector('div[role="button"][data-tooltip^="送信"], div[role="button"][data-tooltip^="Send"]');
  }

  function findComposeRoot(subj) {
    let el = subj;
    while (el && el !== document.body) {
      if (el.querySelector && el.querySelector('div[contenteditable="true"]') && findSendButton(el)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function discard(root) {
    const b = root && root.querySelector('[aria-label*="下書きを破棄"], [aria-label*="Discard draft"], [data-tooltip*="下書きを破棄"], [data-tooltip*="Discard draft"]');
    if (b) b.click();
  }

  function alertText() {
    const a = document.querySelector('div[role="alertdialog"]');
    return a && a.offsetParent !== null ? (a.innerText || '').trim() : '';
  }

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function sendMail(msg) {
    const t0 = Date.now();
    const marks = [];
    const mark = (name) => marks.push(`${name} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const r = await sendMailInner(msg, mark);
    r.steps = marks;
    // 送信ボタンを押したかどうか（押した後の失敗は、二重送信を防ぐため自動で送り直さない）
    r.clicked = marks.some((m) => m.startsWith('読み戻し確認OK'));
    return r;
  }

  // Gmail のメニューは座標付きのポインタ操作でないと開かない
  function fire(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, view: window };
    for (const t of ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, o) : new MouseEvent(t, o));
    }
  }
  const visible = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null);
  const pad = (n) => String(n).padStart(2, '0');

  // 送信日時を設定（予約送信）。at はミリ秒の時刻
  async function scheduleSend(root, at, mark) {
    const more = root.querySelector('[aria-label="その他の送信オプション"], [aria-label="More send options"]');
    if (!more) throw new Error('「その他の送信オプション」が見つかりません');
    fire(more);
    const item = await waitFor(() => visible('[role="menuitem"]').find((e) => /^(送信日時を設定|Schedule send)$/.test(e.textContent.trim())), 5000);
    if (!item) throw new Error('「送信日時を設定」メニューが見つかりません');
    fire(item);
    const pick = await waitFor(() => visible('[role="menuitem"]').find((e) => /日付と時刻を選択|Pick date & time/.test(e.textContent)), 8000);
    if (!pick) throw new Error('「日付と時刻を選択」が見つかりません');
    fire(pick);
    const di = await waitFor(() => visible('input[aria-label="日付"], input[aria-label="Date"]')[0], 8000);
    const ti = visible('input[aria-label="時間"], input[aria-label="Time"]')[0];
    if (!di || !ti) throw new Error('日付・時刻の入力欄が見つかりません');
    const d = new Date(at);
    const ds = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const ts = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    for (const [el, v] of [[di, ds], [ti, ts]]) {
      el.focus(); el.select();
      document.execCommand('insertText', false, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(200);
      el.blur();
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await sleep(300);
    }
    if (di.value !== ds || ti.value !== ts) throw new Error(`予約日時が入りませんでした（${di.value} ${ti.value}）`);
    const dlg = di.closest('[role="dialog"]') || document;
    const ok = [...dlg.querySelectorAll('[role="button"], button')].find((b) => /^(送信日時を設定|Schedule send)$/.test((b.innerText || '').trim()));
    if (!ok) throw new Error('予約の確定ボタンが見つかりません');
    mark('予約日時入力 ' + ds + ' ' + ts);
    return { ok, ts, cancel: () => { const c = [...dlg.querySelectorAll('[role="button"], button')].find((b) => /^(キャンセル|Cancel)$/.test((b.innerText || '').trim())); if (c) fire(c); } };
  }

  // 左メニューの「下書き N」の数（下書き保存の確認に使う）
  function draftCount() {
    const a = document.querySelector('a[href$="#drafts"]');
    if (!a) return null;
    const box = a.closest('div[data-tooltip], div.aim') || a.parentElement;
    const m = (box ? box.innerText : a.innerText).match(/(\d[\d,]*)\s*$/);
    return m ? Number(m[1].replace(/,/g, '')) : 0;
  }

  async function sendMailInner({ to, subject, body, scheduleAt, draftOnly }, mark) {
    const pre = alertText();
    if (pre) return { ok: false, error: 'Gmailにエラー表示が出ています: ' + pre.slice(0, 200), fatal: true };

    const before = new Set(document.querySelectorAll('input[name="subjectbox"]'));
    const composeBtn = await waitFor(() => findComposeButton(), 15000);
    if (!composeBtn) return { ok: false, error: '「作成」ボタンが見つかりません（Gmailが開ききっていない可能性）' };
    composeBtn.click();
    mark('作成ボタン');

    const subj = await waitFor(() => [...document.querySelectorAll('input[name="subjectbox"]')].find((x) => !before.has(x)), 15000);
    if (!subj) return { ok: false, error: '作成画面が開きませんでした' };
    await sleep(800);
    mark('作成画面表示');
    const root = findComposeRoot(subj);
    if (!root) return { ok: false, error: '作成画面の枠が特定できませんでした' };

    try {
      // 宛先
      const toInput = root.querySelector('input[name="to"], textarea[name="to"], div[name="to"] input, input[aria-label*="宛先"], input[aria-label^="To"], input[peoplekit-id]');
      if (!toInput) throw new Error('宛先欄が見つかりません');
      // 1件ずつ入力して Enter で確定（宛先の「チップ」にする）
      // 候補リストの読み込みが遅いと Enter が効かないため、宛先が確定するまで 0.5 秒ごとに Enter を送り直す（最大約6秒）
      const chipList = () => [...root.querySelectorAll('[email], [data-hovercard-id]')]
        .map((e) => (e.getAttribute('email') || e.getAttribute('data-hovercard-id') || '').toLowerCase());
      for (const addr of to) {
        toInput.focus();
        document.execCommand('insertText', false, addr);
        let fixed = false;
        for (let k = 0; k < 12 && !fixed; k++) {
          await sleep(500);
          if (chipList().includes(addr.toLowerCase())) { fixed = true; break; }
          toInput.focus();
          if (!(toInput.value || '').trim()) document.execCommand('insertText', false, addr);
          for (const t of ['keydown', 'keypress', 'keyup']) {
            toInput.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          }
        }
        await sleep(300);
      }

      // 件名
      subj.focus();
      setInputValue(subj, subject);
      await sleep(300);

      // 本文（署名の自動挿入があっても置き換える）
      const bodyEl = root.querySelector('div[aria-label="メッセージ本文"], div[aria-label="Message Body"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"][g_editable="true"]');
      if (!bodyEl) throw new Error('本文欄が見つかりません');
      bodyEl.focus();
      // Gmail は TrustedHTML 必須のため innerHTML は使わず、要素を組み立てて入れる
      fillBody(bodyEl, body);
      bodyEl.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await sleep(800);

      mark('入力');
      // 読み戻し確認
      const chips = [...root.querySelectorAll('[email], [data-hovercard-id]')]
        .map((e) => (e.getAttribute('email') || e.getAttribute('data-hovercard-id') || '').toLowerCase());
      const want = to.map((a) => a.toLowerCase());
      const got = [...new Set(chips.filter(Boolean))];
      const missing = want.filter((a) => !got.includes(a));
      if (missing.length) throw new Error('宛先が入りませんでした: ' + missing.join(', '));
      const extra = got.filter((a) => !want.includes(a));
      if (extra.length) throw new Error('シートにない宛先が入りました: ' + extra.join(', '));
      if ((toInput.value || '').trim()) throw new Error('宛先欄に確定していない文字が残っています');
      if (subj.value !== subject) throw new Error('件名が一致しません');
      const got2 = readBody(bodyEl);
      if (norm(got2) !== norm(body)) throw new Error('本文が一致しません（入力後の読み戻しで差分あり）');
    } catch (e) {
      discard(root);
      return { ok: false, error: e.message };
    }

    // 下書きまでで止める：保存して閉じる → 下書きの数が増えたことを確認
    if (draftOnly) {
      let box = root;
      while (box && !box.querySelector('button[aria-label="保存して閉じる"], button[aria-label="Save & close"]')) box = box.parentElement;
      const closeBtn = box && box.querySelector('button[aria-label="保存して閉じる"], button[aria-label="Save & close"]');
      if (!closeBtn) { discard(root); return { ok: false, error: '「保存して閉じる」ボタンが見つかりません' }; }
      const before = draftCount();
      mark('読み戻し確認OK（下書き）');
      closeBtn.click();
      const closed = await waitFor(() => !document.contains(subj) || subj.offsetParent === null, 15000);
      if (!closed) return { ok: false, error: '作成画面が閉じませんでした', fatal: true };
      const saved = before === null ? null : await waitFor(() => { const n = draftCount(); return n !== null && n > before; }, 15000);
      mark(saved ? '下書き保存を確認' : '下書き数の増加を確認できず');
      if (before !== null && !saved) return { ok: false, error: '下書きが保存されたことを確認できませんでした（Gmailの下書きを確認してください）', fatal: true };
      return { ok: true, draft: true };
    }

    // 送信（予約の場合は送信日時を設定）
    const sendBtn = findSendButton(root);
    if (!sendBtn) { discard(root); return { ok: false, error: '送信ボタンが見つかりません' }; }
    let sched = null;
    if (scheduleAt) {
      if (scheduleAt < Date.now() + 60000) { discard(root); return { ok: false, error: '予約日時が過去か直近すぎます' }; }
      try { sched = await scheduleSend(root, scheduleAt, mark); }
      catch (e) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
        await sleep(500); discard(root);
        return { ok: false, error: e.message };
      }
    }
    mark('読み戻し確認OK');
    if (sched) fire(sched.ok); else sendBtn.click();

    // 作成画面が閉じる or エラー表示 を待つ
    const result = await waitFor(() => {
      const a = alertText();
      if (a) return { alert: a };
      if (!document.contains(root) || !document.contains(subj) || subj.offsetParent === null) return { closed: true };
      return null;
    }, 30000);

    mark('送信後の画面');
    if (!result) return { ok: false, error: '送信後に作成画面が閉じませんでした（送信されていない可能性）', fatal: true };
    if (result.alert) {
      const limit = /上限|limit|一時的|temporar/i.test(result.alert);
      return { ok: false, error: 'Gmailのエラー: ' + result.alert.slice(0, 200), fatal: limit };
    }
    // 「メッセージを送信しました」を確認（出なくても画面が閉じていれば送信済みとみなし、注記を返す）
    const doneRe = sched ? /送信予定日時|Send scheduled|Scheduled for/i : /送信しました|Message sent/i;
    const toast = await waitFor(() => [...document.querySelectorAll('[role="alert"], .bAq, .vh')]
      .some((e) => doneRe.test(e.textContent || '')), 15000);
    if (sched) {
      mark(toast ? '予約完了表示' : '予約完了表示なし');
      return { ok: true, scheduled: true, note: toast ? '' : '予約完了の表示は確認できませんでしたが、作成画面は閉じました' };
    }
    mark(toast ? '送信完了表示' : '送信完了表示なし');
    return { ok: true, note: toast ? '' : '送信完了の表示は確認できませんでしたが、作成画面は閉じました' };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'ping') { const st = gmailState(); sendResponse({ ok: true, account: currentAccount(), ready: st.ready, reason: st.reason, url: location.href }); return; }
    if (msg && msg.type === 'send') {
      sendMail(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
      return true;
    }
  });
})();
