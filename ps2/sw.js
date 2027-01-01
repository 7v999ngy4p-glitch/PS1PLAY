// PS2エミュレーターはマルチスレッドを使うため、ページに「分離」の設定(COOP/COEP)が要る。
// GitHub Pagesでは設定できないので、ここで付け足す。
const APP = 'ps2trial-app-v16';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'engine.js', 'store.js', 'sync.js', 'copy.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'gltest.js', 'tier2.js', 'audio.js', 'codes.json', 'Play.js', 'Play.wasm', 'test.elf', '../portable/shared.js'];
// 版ごとに全部のファイルをそろえてから使う。遊んでいる途中で入れ替わらないよう、切り替えはページから頼まれたときだけ
self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL.map((u) => new Request(u, {cache:'reload'}))))));
self.addEventListener('message', (e) => { if (e.data === 'go') self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('ps2trial-app-') && x !== APP).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
const wrap = (r) => { if (!r) return null; if (r.type === 'opaque' || r.status === 0) return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, {status: r.status, statusText: r.statusText, headers: h}); };
// 保存してあるファイルを必ず先に使う(ネットの返事を待たないので、つながりが悪くても固まらない)
self.addEventListener('fetch', (e) => {
  const q = e.request; if (q.method !== 'GET' || new URL(q.url).origin !== location.origin) return;
  e.respondWith(caches.open(APP).then((c) => c.match(q, {ignoreSearch:true, ignoreVary:true}).then((h) => h || (q.mode === 'navigate' ? c.match('index.html') : null))).then((h) => wrap(h) || fetch(q, {cache:'no-cache'}).then(wrap)));
});
