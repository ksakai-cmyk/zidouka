// 画面ロック：ポップアップと設定画面はパスワードを入れるまで使えない
// ・パスワードは最初に開いたときに自分で決める（ハッシュ化して保存。元のパスワードは保存しない）
// ・解除はブラウザを閉じるまで有効。30分操作がないと自動でロックに戻る
(function () {
  const IDLE_MS = 30 * 60 * 1000;
  // 初期パスワード（ハッシュのみ。設定画面で変更できます）
  const DEFAULT_LOCK = { salt: '3306016819-1193166051-770055-2045467557', hash: '5224ae7dcf59b06397d915ead7cfeb00ff627f0caed120c89286464a79f145dd' };
  const enc = new TextEncoder();
  async function hash(pw, salt) {
    let h = enc.encode(salt + ':' + pw);
    for (let i = 0; i < 20000; i++) h = new Uint8Array(await crypto.subtle.digest('SHA-256', h));
    return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const css = `#fsLock{position:fixed;inset:0;background:#fff;z-index:99999;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}
#fsLock .box{width:260px;text-align:center}#fsLock input{width:100%;box-sizing:border-box;padding:8px;margin:6px 0;font-size:14px}
#fsLock button{width:100%;padding:8px;background:#1a73e8;color:#fff;border:none;border-radius:4px;font-size:14px;cursor:pointer}
#fsLock .err{color:#c5221f;font-size:12px;min-height:16px}`;
  function overlay(setup) {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const d = document.createElement('div'); d.id = 'fsLock';
    d.innerHTML = `<form class="box"><div style="font-size:28px">🔒</div>
      <div style="font-weight:bold;margin:6px 0">${setup ? 'パスワードを設定してください' : 'パスワードを入力してください'}</div>
      <input type="password" id="fsPw" placeholder="パスワード" autocomplete="${setup ? 'new-password' : 'current-password'}">
      ${setup ? '<input type="password" id="fsPw2" placeholder="もう一度入力" autocomplete="new-password">' : ''}
      <div class="err" id="fsErr"></div><button type="submit">${setup ? '設定してひらく' : 'ひらく'}</button>
      ${setup ? '<div style="font-size:11px;color:#555;margin-top:8px">4文字以上。忘れると拡張機能の入れ直しが必要です</div>' : ''}</form>`;
    document.body.appendChild(d);
    setTimeout(() => d.querySelector('#fsPw').focus(), 50);
    return d;
  }
  async function touch() { await chrome.storage.session.set({ fsUnlockedAt: Date.now() }); }
  async function check() {
    const fsLock = (await chrome.storage.local.get('fsLock')).fsLock || DEFAULT_LOCK;
    const { fsUnlockedAt } = await chrome.storage.session.get('fsUnlockedAt');
    if (fsLock && fsUnlockedAt && Date.now() - fsUnlockedAt < IDLE_MS) { await touch(); return; }
    const setup = false;
    const d = overlay(setup);
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const pw = d.querySelector('#fsPw').value;
      const err = d.querySelector('#fsErr');
      if (setup) {
        if (pw.length < 4) { err.textContent = '4文字以上にしてください'; return; }
        if (pw !== d.querySelector('#fsPw2').value) { err.textContent = '2回の入力が一致しません'; return; }
        const salt = crypto.getRandomValues(new Uint32Array(4)).join('-');
        await chrome.storage.local.set({ fsLock: { salt, hash: await hash(pw, salt) } });
      } else {
        err.textContent = '確認中…';
        if (await hash(pw, fsLock.salt) !== fsLock.hash) { err.textContent = 'パスワードが違います'; d.querySelector('#fsPw').select(); return; }
      }
      await touch();
      d.remove();
    };
  }
  // 操作があるたびに自動ロックまでの時間をのばす
  let last = 0;
  ['click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (!document.getElementById('fsLock') && Date.now() - last > 10000) { last = Date.now(); touch(); } }, true));
  // パスワード変更（設定画面から呼ぶ）
  window.FS_changePassword = async (oldPw, newPw) => {
    const fsLock = (await chrome.storage.local.get('fsLock')).fsLock || DEFAULT_LOCK;
    if (fsLock && await hash(oldPw, fsLock.salt) !== fsLock.hash) return '今のパスワードが違います';
    if (!newPw || newPw.length < 4) return '新しいパスワードは4文字以上にしてください';
    const salt = crypto.getRandomValues(new Uint32Array(4)).join('-');
    await chrome.storage.local.set({ fsLock: { salt, hash: await hash(newPw, salt) } });
    return '';
  };
  window.FS_lockNow = async () => { await chrome.storage.session.remove('fsUnlockedAt'); location.reload(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
})();
