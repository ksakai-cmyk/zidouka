// ツールバーのアイコンを押したら、操作画面を別ウィンドウで開く（既に開いていれば前に出す）
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('control.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) {
    await chrome.windows.update(tabs[0].windowId, { focused: true });
    return;
  }
  await chrome.windows.create({ url, type: 'popup', width: 760, height: 860 });
});

// 管理ツール（営業オート管理）からの指示（v2.5）：操作画面を開いて、本文作成・送付を始める
const MANAGER_ID = 'efegmjjnimbfnklhkeobcjgjnnhdngje';
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== MANAGER_ID || !msg) return;
  (async () => {
    const url = chrome.runtime.getURL('control.html');
    if (msg.cmd === 'status') {
      const tabs = await chrome.tabs.query({ url });
      const { mgrMail, settings } = await chrome.storage.local.get(['mgrMail', 'settings']);
      return { ok: true, tool: 'mail', version: chrome.runtime.getManifest().version, open: tabs.length > 0, last: mgrMail || null, sheet: (settings && settings.sheet) || '', requireApproval: !!(settings && settings.requireApproval) };
    }
    // Gmail の下書きに入れた行（統合ブックへ伝える分）を渡して、控えを消す
    if (msg.cmd === 'drafts') {
      const { hubDrafts } = await chrome.storage.local.get('hubDrafts');
      const items = hubDrafts || [];
      if (items.length) await chrome.storage.local.set({ hubDrafts: [] });
      return { ok: true, items };
    }
    if (['both', 'compose', 'send', 'followup'].includes(msg.cmd)) {
      const hash = '#auto=' + msg.cmd + (msg.sheet ? '&sheet=' + encodeURIComponent(msg.sheet) : '');
      const tabs = await chrome.tabs.query({ url });
      if (tabs.length) {
        await chrome.tabs.update(tabs[0].id, { url: url + hash });
        await chrome.windows.update(tabs[0].windowId, { focused: true });
      } else {
        await chrome.windows.create({ url: url + hash, type: 'popup', width: 760, height: 860 });
      }
      return { ok: true };
    }
    return { ok: false, error: '知らない指示です：' + msg.cmd };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
