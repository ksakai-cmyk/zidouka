// 公式サイトの HTML の解析だけを受け持つ（OFZA・スプレッドシート・保存には触らない。ここでは chrome.runtime しか使えない）
'use strict';
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.target !== 'offscreen' || m.type !== 'parse') return;
  try { reply({page: parsePage(m.html, m.url)}); }
  catch (e) { reply({error: String(e && e.message || e)}); }
});
