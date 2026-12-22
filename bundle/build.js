// 営業オート：4つのツールと管理ツールを、1つの Chrome 拡張機能にまとめる
// 使い方：node bundle/build.js [出力先]   （既定：dist/eigyo-auto）
// 各ツールのファイルは書き換えずにフォルダごと入れ、仕切り（scope.js）でツールごとに見せ分ける。
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'eigyo-auto'));
const TOOLS = [
  { key: 'manager', src: 'manager', label: '営業オート管理', page: 'manager.html' },
  { key: 'list', src: 'list-scraper', label: 'リスト作成（リスト全件取得）', page: 'app.html' },
  { key: 'ofza', src: 'ofza-tool', label: 'OFZA 照合・送付記録', page: 'app.html' },
  { key: 'form', src: 'form-sender/extension', label: '問い合わせフォーム送信・Instagram DM', page: 'popup.html' },
  { key: 'mail', src: 'mail-tool/extension', label: 'メール一括送信（Gmail）', page: 'control.html' },
];
const SKIP = new Set(['tests', 'manifest.json', 'README.md', 'node_modules', '.DS_Store']);
const VERSION = require(path.join(__dirname, 'version.json')).version;

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const n of fs.readdirSync(src)) {
    if (SKIP.has(n)) continue;
    const s = path.join(src, n), d = path.join(dst, n);
    if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
const read = (p) => fs.readFileSync(p, 'utf8');

// 統合専用のフォーム送信ブックのウェブアプリURL（公開リポジトリには置かず、bundle/local.json か環境変数で渡す）
const LOCAL = (() => { if (process.env.NO_LOCAL) return {}; try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'local.json'), 'utf8')); } catch (e) { return {}; } })();
const HUB_FORM_GAS = process.env.HUB_FORM_GAS || LOCAL.formGasUrl || '';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const scope = read(path.join(__dirname, 'scope.js'));
fs.writeFileSync(path.join(OUT, 'scope.js'), scope);

const manifests = {};
const perms = new Set(), hosts = new Set(), war = [], cscripts = [];
for (const t of TOOLS) {
  const src = path.join(ROOT, t.src), dst = path.join(OUT, t.key);
  const m = JSON.parse(read(path.join(src, 'manifest.json')));
  manifests[t.key] = m;
  copyDir(src, dst);
  // 営業オートの中のフォーム送信は、統合専用のフォーム送信ブックにつなぐ（個別のツールは今までのブックのまま）
  // 統合ブックのつなぎ先（bundle/local.json に hubUrl・hubToken があれば組み込む）
  if (LOCAL.hubUrl && LOCAL.hubToken) {
    const cfg = { hubUrl: LOCAL.hubUrl, hubToken: LOCAL.hubToken };
    if (t.key === 'manager') fs.writeFileSync(path.join(dst, 'config.js'), `// 統合ブックのつなぎ先（配る zip にだけ入れています）\nself.MGR_CONFIG = ${JSON.stringify(cfg)};\n`);
    if (t.key === 'list') fs.writeFileSync(path.join(dst, 'hub-config.js'), `// 統合ブックのつなぎ先（配る zip にだけ入れています）\nself.LS_HUB = ${JSON.stringify(cfg)};\n`);
    if (t.key === 'ofza') fs.writeFileSync(path.join(dst, 'hub-config.js'), `// 統合ブックのつなぎ先（配る zip にだけ入れています）\nself.OFZA_HUB = ${JSON.stringify(cfg)};\n`);
  }
  // 営業オートの中のメール送信は、統合専用のメール送付ブックにつなぐ（個別のツールは今までの管理シートのまま）
  if (t.key === 'mail' && LOCAL.mailGasUrl && LOCAL.mailToken) {
    const dp = path.join(dst, 'defaults.js');
    fs.writeFileSync(dp, read(dp) + `\n// 営業オート：統合専用ブック\nself.BULK_OLD_URL = self.BULK_DEFAULTS.url;\nself.BULK_DEFAULTS = { url: ${JSON.stringify(LOCAL.mailGasUrl)}, token: ${JSON.stringify(LOCAL.mailToken)} };\n`);
  }
  if (t.key === 'form' && HUB_FORM_GAS) {
    const dp = path.join(dst, 'defaults.js');
    fs.writeFileSync(dp, read(dp) + `\n// 営業オート：統合専用ブック\nself.FS_OLD_GAS = self.FS_DEFAULTS.gasUrl;\nself.FS_DEFAULTS.gasUrl = ${JSON.stringify(HUB_FORM_GAS)};\n`);
  }
  (m.permissions || []).forEach((p) => { if (p !== 'management') perms.add(p); });
  (m.host_permissions || []).forEach((h) => hosts.add(h));
  (m.web_accessible_resources || []).forEach((w) => war.push(Object.assign({}, w, { resources: w.resources.map((r) => t.key + '/' + r) })));
  (m.content_scripts || []).forEach((c) => cscripts.push(Object.assign({}, c, { js: [t.key + '/__scope.js'].concat((c.js || []).map((j) => t.key + '/' + j)), css: c.css && c.css.map((j) => t.key + '/' + j) })));
  // 画面・コンテンツスクリプト用の仕切り（このツールの名前と manifest を入れたもの）
  fs.writeFileSync(path.join(dst, '__scope.js'), scope + `\n;__SCOPE.page(${JSON.stringify(t.key)}, ${JSON.stringify(m)});\n`);
  // 画面（.html）：最初に仕切りを読む
  for (const f of fs.readdirSync(dst).filter((n) => n.endsWith('.html'))) {
    let h = read(path.join(dst, f));
    if (!/<script/i.test(h)) continue;
    h = h.replace(/<script\b/i, '<script src="__scope.js"></script>\n<script');
    fs.writeFileSync(path.join(dst, f), h);
  }
  // 裏方：importScripts で読むファイルも含めて、1つの関数の中にまとめる（ツールどうしで名前がぶつからないように）
  const bg = m.background && m.background.service_worker;
  if (bg) {
    const inline = (file, seen) => {
      const code = read(path.join(dst, file));
      return code.replace(/^[ \t]*importScripts\(([^)]*)\);?[ \t]*$/mg, (all, args) => {
        const files = args.split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, ''));
        return files.map((f) => {
          if (seen.has(f)) return `/* ${f} は読み込み済み */`;
          seen.add(f);
          return `/* ---- ${f} ---- */\n` + inline(f, seen);
        }).join('\n');
      });
    };
    const body = inline(bg, new Set([bg]));
    fs.writeFileSync(path.join(dst, '__sw.js'),
      `// ${t.label} の裏方（${bg} と、その importScripts を1つにまとめたもの。元のファイルは書き換えていません）\n` +
      `(function (chrome) {\n${body}\n}).call(self, __SCOPE.sw(${JSON.stringify(t.key)}, self.chrome, __ENV));\n`);
  }
}

// 1つの Service Worker：仕切り → 各ツールの裏方
const sw = `// 営業オート：1つにまとめた拡張機能の裏方
importScripts('scope.js');
var __ENV = __SCOPE.swEnv(self.chrome, ${JSON.stringify(Object.fromEntries(Object.entries(manifests).map(([k, m]) => [k, { name: m.name, version: m.version, options_page: m.options_page }])))});
${TOOLS.filter((t) => manifests[t.key].background).map((t) => `try { importScripts(${JSON.stringify(t.key + '/__sw.js')}); } catch (e) { console.error(${JSON.stringify(t.label)} + ' を起動できません', e); }`).join('\n')}
`;
fs.writeFileSync(path.join(OUT, 'sw.js'), sw);

// 入口（アイコンを押したときの小さな画面）
const launcher = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>営業オート</title>
<style>body{font:14px system-ui,sans-serif;margin:0;width:300px}h1{font-size:15px;margin:10px 12px}a img{width:20px;height:20px;vertical-align:-5px;margin-right:8px}a{display:block;padding:10px 12px;border-top:1px solid #eee;color:#111;text-decoration:none}a:hover{background:#f3f6fb}.v{color:#888;font-size:12px;margin:8px 12px}</style></head>
<body><h1>営業オート</h1>
${TOOLS.map((t) => `<a href="#" data-page="${t.key}/${t.page}">${fs.existsSync(path.join(OUT, t.key, 'icons', 'icon32.png')) ? `<img src="${t.key}/icons/icon32.png" alt="">` : ''}${t.label}</a>`).join('\n')}
<div class="v">v${VERSION}</div>
<script src="launcher.js"></script></body></html>`;
fs.writeFileSync(path.join(OUT, 'launcher.html'), launcher);
fs.writeFileSync(path.join(OUT, 'launcher.js'), `document.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-page]');
  if (!a) return;
  e.preventDefault();
  const url = chrome.runtime.getURL(a.dataset.page);
  const tabs = await chrome.tabs.query({ url: url.split('#')[0] + '*' });
  if (tabs.length) { await chrome.tabs.update(tabs[0].id, { active: true }); await chrome.windows.update(tabs[0].windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
  window.close();
});
`);
// アイコンは管理ツールのものを使う
copyDir(path.join(ROOT, 'bundle', 'icons'), path.join(OUT, 'icons'));

const manifest = {
  manifest_version: 3,
  name: '営業オート',
  version: VERSION,
  description: 'リスト作成・OFZA 照合・問い合わせフォーム/Instagram DM 送信・メール一括送信と、まとめて動かす管理画面を1つにした拡張機能',
  minimum_chrome_version: '116',
  icons: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' },
  action: { default_title: '営業オート', default_popup: 'launcher.html', default_icon: { 16: 'icons/icon16.png', 32: 'icons/icon32.png', 48: 'icons/icon48.png' } },
  background: { service_worker: 'sw.js' },
  permissions: [...perms].sort(),
  host_permissions: [...hosts].sort(),
  options_page: 'manager/manager.html',
};
if (cscripts.length) manifest.content_scripts = cscripts.map((c) => { const o = Object.assign({}, c); if (!o.css) delete o.css; return o; });
if (war.length) manifest.web_accessible_resources = war;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('作りました：' + OUT + '（v' + VERSION + '）');
console.log('  ' + TOOLS.map((t) => `${t.key} v${manifests[t.key].version}`).join('・'));
