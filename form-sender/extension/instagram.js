// Instagram DM 送付の共通部品（拡張機能の裏側・テストの両方で使う。画面には触らない）
(function (g) {
  // アカウント名にならない Instagram のパス
  const RESERVED = /^(p|reel|reels|stories|explore|accounts|direct|tv|about|legal|developer)$/i;

  // L列「問い合わせ先指定URL」やB列のHPが Instagram か（@アカウント名も Instagram とみなす）
  function isInstagram(v) {
    const s = String(v || '').normalize('NFKC').trim();
    return /^@[A-Za-z0-9._]+$/.test(s) || /^(?:https?:\/\/)?(?:[a-z]+\.)?(?:instagram\.com|instagr\.am)(?:[\/?#]|$)/i.test(s);
  }

  // URL・@xxx からアカウント名を取り出す。読めなければ ''
  function handle(v) {
    const s = String(v || '').normalize('NFKC').trim();
    let m = s.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
    if (m && !RESERVED.test(m[1])) return m[1].toLowerCase();
    m = s.match(/^@([A-Za-z0-9._]{1,30})$/);
    return m ? m[1].toLowerCase() : '';
  }

  // 1日の上限を数えるための日付（日本時間）
  function today(now) {
    const d = new Date((now || Date.now()) + 9 * 3600000);
    return d.toISOString().slice(0, 10);
  }

  // 次の DM までの待ち時間（最短〜最長秒のあいだでランダム）
  function waitMs(minSec, maxSec, rand) {
    const lo = Math.max(30, Number(minSec) || 0);
    const hi = Math.max(lo, Number(maxSec) || 0);
    return Math.round((lo + (hi - lo) * (rand == null ? Math.random() : rand)) * 1000);
  }

  // 設定の初期値（DM は初期オフ）
  const DEFAULTS = {
    dmEnabled: false,      // true にするまで DM は送らない（ポップアップの開始ボタンも押せない）
    dmMode: 'fill',        // 'fill'＝文面を入れるだけ（送信は自分で押す） / 'auto'＝送信ボタンまで押す
    dmMinSec: 120,         // 次の DM までの最短秒数
    dmMaxSec: 300,         // 次の DM までの最長秒数
    dmDailyLimit: 20       // 1日に送る上限（日本時間で日付が変わると0に戻る）
  };
  // DM の本文はフォームと同じ：E列の本文（①本文作成で作ったもの）を、フォーム送信と同じ差し込み（personalize）にかけて使う

  g.FS_IG = { isInstagram, handle, today, waitMs, DEFAULTS, DAILY_MAX: 50 };
  if (typeof module !== 'undefined') module.exports = g.FS_IG;
})(typeof self !== 'undefined' ? self : globalThis);
