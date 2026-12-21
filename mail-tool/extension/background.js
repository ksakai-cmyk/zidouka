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
