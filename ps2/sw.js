// PS2エミュレーターはマルチスレッドを使うため、ページに「分離」の設定(COOP/COEP)が要る。
// GitHub Pagesでは設定できないので、ここで付け足す。
const APP = 'ps2trial-app-v13';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'engine.js', 'store.js', 'copy.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'gltest.js', 'tier2.js', 'audio.js', 'codes.json', 'Play.js', 'Play.wasm', 'test.elf', '../portable/shared.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('ps2trial-app-') && x !== APP).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
const wrap = (r) => { if (!r || r.type === 'opaque' || r.status === 0) return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, {status: r.status, statusText: r.statusText, headers: h}); };
self.addEventListener('fetch', (e) => {
  const q = e.request; if (q.method !== 'GET' || new URL(q.url).origin !== location.origin) return;
  e.respondWith(fetch(q, {cache:'no-cache'}).then((r) => { if (r.ok) { const k = r.clone(); caches.open(APP).then((c) => c.put(q, k)); } return wrap(r); })
    .catch(() => caches.open(APP).then((c) => c.match(q, {ignoreSearch: true})).then((h) => h ? wrap(h) : Response.error())));
});
