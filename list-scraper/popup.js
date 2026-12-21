const $ = (id) => document.getElementById(id);

async function show() {
  const ok = await LOCK.isUnlocked();
  $('login').hidden = ok;
  $('menu').hidden = !ok;
  $('logout').hidden = !(ok && (await LOCK.hasPassword()));
  if (!ok) setTimeout(() => $('pw').focus(), 50);
}

async function login() {
  $('go').disabled = true;
  const ok = await LOCK.unlock($('pw').value);
  $('go').disabled = false;
  if (!ok) { $('err').textContent = 'パスワードが違います'; $('pw').select(); return; }
  $('err').textContent = '';
  show();
}
$('go').onclick = login;
$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
$('logout').onclick = async () => { await LOCK.logout(); show(); };

$('app').onclick = () => {
  chrome.runtime.sendMessage({ type: 'openApp' });
  window.close();
};
$('panel').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.runtime.sendMessage({ type: 'openPanel', tabId: tab.id });
  window.close();
};
show();
