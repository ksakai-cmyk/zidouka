// ログイン / ログアウト（ツール画面・メニュー・ページのパネルで共通）
// ログインした状態は、自分でログアウトするまで保つ（Chrome を閉じても・時間がたっても切らない）
// パスワードはそのまま保存せず、PBKDF2（SHA-256・20万回）でハッシュにして保存する
/* eslint-disable no-unused-vars */
var LOCK = (function () {
  const ITER = 200000;
  const enc = new TextEncoder();
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  async function derive(pw, saltB64, iter) {
    const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: iter || ITER }, key, 256);
    return b64(bits);
  }
  // 時間差で中身を推測されないよう、最後まで比べる
  function same(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }

  // 初期パスワード（パスワードそのものではなく、ハッシュだけを持つ）
  const DEFAULT_LOCK = { salt: 'xRnhHgkzU2q5WEhlSQHuaw==', hash: 'TIfrjODHS95iwK09wtBEJb0CgrH01XonCzQWZsINNbs=', iter: 200000 };

  async function getLock() {
    const got = await chrome.storage.local.get(['lock', 'lockInit']);
    if (got.lock) return got.lock;
    if (!got.lockInit) { // 初めて使うとき（または初期化したあと）は初期パスワードを設定する
      await chrome.storage.local.set({ lock: DEFAULT_LOCK, lockInit: true });
      return DEFAULT_LOCK;
    }
    return null; // 利用者がパスワードを外した
  }
  async function hasPassword() { return !!(await getLock()); }

  async function isUnlocked() {
    const lock = await getLock();
    if (!lock) return true;
    return !!(await chrome.storage.local.get('login')).login;
  }

  async function unlock(pw) {
    const lock = await getLock();
    if (!lock) return true;
    const h = await derive(pw, lock.salt, lock.iter);
    if (!same(h, lock.hash)) return false;
    await chrome.storage.local.set({ login: { at: Date.now() } });
    return true;
  }

  async function touch() {}
  async function lockNow() { await chrome.storage.local.remove('login'); } // ログアウト

  async function setPassword(newPw, currentPw) {
    if (!newPw || newPw.length < 4) return { ok: false, error: 'パスワードは4文字以上にしてください' };
    const lock = await getLock();
    if (lock && !(await unlockCheck(currentPw, lock))) return { ok: false, error: '今のパスワードが違います' };
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await derive(newPw, salt, ITER);
    await chrome.storage.local.set({ lock: { salt, hash, iter: ITER }, login: { at: Date.now() } });
    return { ok: true };
  }
  async function unlockCheck(pw, lock) {
    if (!pw) return false;
    return same(await derive(pw, lock.salt, lock.iter), lock.hash);
  }
  async function removePassword(currentPw) {
    const lock = await getLock();
    if (!lock) return { ok: true };
    if (!(await unlockCheck(currentPw, lock))) return { ok: false, error: '今のパスワードが違います' };
    await chrome.storage.local.remove(['lock', 'login']);
    return { ok: true };
  }
  // パスワードを忘れたとき: 集めたデータと設定を消してからロックを外す（データを守るため）
  async function resetAll() {
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all));
    await chrome.storage.session.clear();
  }

  return { hasPassword, isUnlocked, unlock, touch, lockNow, logout: lockNow, setPassword, removePassword, resetAll, getLock };
})();
