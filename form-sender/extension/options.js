const DEFAULT_KEYWORDS = [
  '営業禁止', '営業お断り', '営業目的のお問い合わせはご遠慮', 'セールスお断り', '売り込み',
  '営業メール', '営業・勧誘', '勧誘目的', '営業のご連絡はご遠慮', '営業目的での利用', '営業目的のご連絡はお断り'
];
const $ = (id) => document.getElementById(id);

let profiles = [];
let current = 0;

async function load() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = Object.assign({ source: FS_DEFAULTS.source, gasUrl: FS_DEFAULTS.gasUrl, apiKey: FS_DEFAULTS.apiKey, mode: 'auto', intervalSec: 10, speed: 'normal', captchaWaitSec: 20, parallelTabs: 3, platformGapMin: 10, skipCaptcha: false, keywords: DEFAULT_KEYWORDS.join('\n'), profiles: [] }, settings || {});
  $('source').value = s.source;
  if (self.FS_OLD_GAS && s.gasUrl === self.FS_OLD_GAS) s.gasUrl = FS_DEFAULTS.gasUrl;
  $('gasUrl').value = /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(s.gasUrl || '') ? s.gasUrl : FS_DEFAULTS.gasUrl;
  $('apiKey').value = s.apiKey || FS_DEFAULTS.apiKey;
  $('mode').value = s.mode;
  $('intervalSec').value = s.intervalSec;
  $('speed').value = s.speed || 'normal';
  $('skipCaptcha').checked = !!s.skipCaptcha;
  $('captchaWaitSec').value = s.captchaWaitSec || 20;
  $('parallelTabs').value = s.parallelTabs || 3;
  $('platformGapMin').value = s.platformGapMin == null ? 10 : s.platformGapMin;
  $('keywords').value = s.keywords;
  const ig = Object.assign({}, FS_IG.DEFAULTS, settings || {});
  $('dmEnabled').checked = !!ig.dmEnabled;
  $('dmMode').value = ig.dmMode === 'auto' ? 'auto' : 'fill';
  $('dmMinSec').value = ig.dmMinSec; $('dmMaxSec').value = ig.dmMaxSec; $('dmDailyLimit').value = ig.dmDailyLimit;
  profiles = FS_profiles(s);
  current = Math.max(0, profiles.findIndex((p) => p.id === s.profileId));
  renderProfiles();
  toggle();
  checkUrl();
}

let tplIdx = 0;

function readTpl() {
  const p = profiles[current];
  if (!p || !p.templates[tplIdx]) return;
  const t = p.templates[tplIdx];
  t.name = $('tplName').value.trim() || t.name;
  t.subject = $('tplSubject').value;
  t.body = $('tplBody').value.replace(/\r\n/g, '\n');
}

function readForm() {
  readTpl();
  const old = profiles[current] || {};
  const p = { templates: old.templates || [], templateName: old.templateName };
  document.querySelectorAll('[data-sender]').forEach((el) => { p[el.dataset.sender] = el.value.trim(); });
  if (!p.id) p.id = `送信者${current + 1}`;
  if (!p.templates.some((t) => t.name === p.templateName)) p.templateName = p.templates[0] ? p.templates[0].name : '';
  profiles[current] = p;
}

function renderTpl() {
  const p = profiles[current];
  const list = p.templates;
  const has = list.length > 0;
  $('tplSel').innerHTML = has ? list.map((t, i) => `<option value="${i}">${String(t.name).replace(/</g, '&lt;')}</option>`).join('') : '<option value="">（雛形なし：＋ 新しい雛形 で追加）</option>';
  if (tplIdx >= list.length) tplIdx = 0;
  $('tplSel').value = has ? String(tplIdx) : '';
  const t = list[tplIdx] || { name: '', subject: '', body: '' };
  $('tplName').value = t.name; $('tplSubject').value = t.subject; $('tplBody').value = t.body;
  ['tplName', 'tplSubject', 'tplBody', 'tplCopy', 'tplDel', 'tplReset'].forEach((id) => { $(id).disabled = !has; });
}

function nextTplName(list) {
  for (let i = 0; i < 26; i++) { const n = String.fromCharCode(65 + i); if (!list.some((t) => t.name === n)) return n; }
  return '雛形' + (list.length + 1);
}

function renderProfiles() {
  $('profileSel').innerHTML = profiles.map((p, i) => `<option value="${i}">${(p.id || '送信者' + (i + 1)).replace(/</g, '&lt;')}</option>`).join('');
  $('profileSel').value = String(current);
  const p = profiles[current] || {};
  document.querySelectorAll('[data-sender]').forEach((el) => { el.value = p[el.dataset.sender] || ''; });
  tplIdx = Math.max(0, (p.templates || []).findIndex((t) => t.name === p.templateName));
  renderTpl();
}

function toggle() {
  const sheet = $('source').value === 'sheet';
  document.querySelectorAll('.only-sheet').forEach((el) => { el.style.display = sheet ? '' : 'none'; });
}

async function save() {
  readForm();
  for (const p of profiles) {
    const names = p.templates.map((t) => t.name);
    if (new Set(names).size !== names.length) { $('saved').style.color = '#c5221f'; $('saved').textContent = `✕ 送信者「${p.id}」の雛形の名前が重複しています`; return; }
    const bad = p.templates.find((t) => !(t.subject + t.body).includes('{会社名}') || !(t.subject + t.body).includes('{ジャンル}'));
    if (bad) { $('saved').style.color = '#c5221f'; $('saved').textContent = `✕ 送信者「${p.id}」の雛形「${bad.name}」に {会社名} と {ジャンル} が必要です`; return; }
  }
  const ids = profiles.map((p) => p.id);
  if (new Set(ids).size !== ids.length) { $('saved').textContent = '送信者名が重複しています'; return; }
  const url = $('gasUrl').value.trim();
  if ($('source').value === 'sheet' && url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url)) {
    $('saved').textContent = '✕ Apps Script のURLは https://script.google.com/macros/s/…/exec の形です（スプレッドシートのURLではありません）';
    $('saved').style.color = '#c5221f';
    return;
  }
  $('saved').style.color = '#188038';
  const { settings } = await chrome.storage.local.get('settings');
  const next = Object.assign({}, settings || {}, {
    source: $('source').value,
    gasUrl: $('gasUrl').value.trim(),
    apiKey: $('apiKey').value.trim(),
    mode: $('mode').value,
    intervalSec: Number($('intervalSec').value) || 0,
    speed: $('speed').value,
    skipCaptcha: $('skipCaptcha').checked,
    captchaWaitSec: Math.max(5, Number($('captchaWaitSec').value) || 20),
    parallelTabs: Math.min(6, Math.max(1, Number($('parallelTabs').value) || 3)),
    platformGapMin: Math.max(0, Number($('platformGapMin').value) || 0),
    keywords: $('keywords').value,
    dmEnabled: $('dmEnabled').checked,
    dmMode: $('dmMode').value === 'auto' ? 'auto' : 'fill',
    dmMinSec: Math.max(30, Number($('dmMinSec').value) || FS_IG.DEFAULTS.dmMinSec),
    dmMaxSec: Math.max(Math.max(30, Number($('dmMinSec').value) || FS_IG.DEFAULTS.dmMinSec), Number($('dmMaxSec').value) || FS_IG.DEFAULTS.dmMaxSec),
    dmDailyLimit: Math.min(FS_IG.DAILY_MAX, Math.max(1, Number($('dmDailyLimit').value) || FS_IG.DEFAULTS.dmDailyLimit)),
    profiles,
    profileId: (settings && settings.profileId && ids.includes(settings.profileId)) ? settings.profileId : profiles[current].id
  });
  delete next.sender; delete next.template;
  await chrome.storage.local.set({ settings: next });
  renderProfiles();
  $('saved').textContent = '保存しました';
  setTimeout(() => { $('saved').textContent = ''; }, 2000);
}

$('tplReset').addEventListener('click', () => { $('tplSubject').value = FS_TEMPLATE.subject; $('tplBody').value = FS_TEMPLATE.body; });
$('tplSel').addEventListener('change', () => { readTpl(); tplIdx = Number($('tplSel').value) || 0; renderTpl(); });
$('tplAdd').addEventListener('click', () => {
  readTpl();
  const list = profiles[current].templates;
  list.push({ name: nextTplName(list), subject: '', body: '' });
  tplIdx = list.length - 1; renderTpl(); $('tplBody').focus();
});
$('tplCopy').addEventListener('click', () => {
  readTpl();
  const list = profiles[current].templates;
  const t = list[tplIdx];
  list.push({ name: nextTplName(list), subject: t.subject, body: t.body });
  tplIdx = list.length - 1; renderTpl();
});
$('tplDel').addEventListener('click', () => {
  const list = profiles[current].templates;
  list.splice(tplIdx, 1); tplIdx = 0; renderTpl();
});
$('profileSel').addEventListener('change', () => { readForm(); current = Number($('profileSel').value); renderProfiles(); });
$('addProfile').addEventListener('click', () => {
  readForm();
  // 別会社の担当でも使えるよう、新しい送信者は空の状態から作る
  const base = {};
  base.id = `送信者${profiles.length + 1}`;
  base.templates = []; base.templateName = '';
  profiles.push(base);
  current = profiles.length - 1;
  renderProfiles();
});
$('delProfile').addEventListener('click', () => {
  if (profiles.length <= 1) return;
  profiles.splice(current, 1);
  current = 0;
  renderProfiles();
});
$('testConn').addEventListener('click', async () => {
  $('connStatus').textContent = '確認中…';
  $('connStatus').style.color = '#555';
  const r = await new Promise((res) => chrome.runtime.sendMessage({ type: 'ping', override: { source: $('source').value, gasUrl: $('gasUrl').value.trim(), apiKey: $('apiKey').value.trim() } }, res));
  $('connStatus').textContent = (r && r.ok ? '● ' : '✕ ') + ((r && r.message) || '応答がありません');
  $('connStatus').style.color = r && r.ok ? '#188038' : '#c5221f';
});
function checkUrl() {
  const u = $('gasUrl').value.trim();
  $('urlWarn').textContent = !u ? '' : /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(u) ? ''
    : /docs\.google\.com\/spreadsheets/.test(u) ? 'これはスプレッドシートのURLです。Apps Script でデプロイしたときに表示される「ウェブアプリURL」（…/exec）を入れてください'
    : 'https://script.google.com/macros/s/…/exec の形のURLを入れてください';
}
$('gasUrl').addEventListener('input', checkUrl);
$('source').addEventListener('change', toggle);
$('save').addEventListener('click', save);
$('dmEnabled').addEventListener('change', () => {
  if ($('dmEnabled').checked && !confirm('Instagram は自動での DM 送信を規約で禁止しています。アカウントが制限・停止されるおそれがあります。オンにしますか？（保存を押すと反映されます）')) $('dmEnabled').checked = false;
});
$('pwChange').addEventListener('click', async () => {
  const e = await FS_changePassword($('pwOld').value, $('pwNew').value);
  $('pwMsg').style.color = e ? '#c5221f' : '#188038';
  $('pwMsg').textContent = e || 'パスワードを変更しました';
  if (!e) { $('pwOld').value = ''; $('pwNew').value = ''; }
});
$('lockNow').addEventListener('click', () => FS_lockNow());
load();
