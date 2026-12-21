// 送信中だけページに入れる小さなスクリプト（ページ本体の側で動く）。
// alert / confirm が出るとツールが止まってしまうため、表示はせずに内容を記録し、confirm は「OK」として進める。
// 「ページを離れますか？」の確認も出さないようにする。
(() => {
  if (window.__fsDialogs) return;
  window.__fsDialogs = true;
  const note = (m) => { try { document.documentElement.setAttribute('data-fs-dialog', String(m || '').slice(0, 300)); } catch (e) { /* noop */ } };
  window.alert = (m) => { note(m); };
  window.confirm = (m) => { note(m); return true; };
  window.prompt = (m, d) => { note(m); return d || ''; };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    if (type === 'beforeunload' && this === window) return;
    return add.call(this, type, fn, opt);
  };
  try { Object.defineProperty(window, 'onbeforeunload', { get: () => null, set: () => {}, configurable: false }); } catch (e) { /* noop */ }
})();
