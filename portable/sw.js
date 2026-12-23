const APP = 'ps1portable-app-v2';
const CDN = 'ps1player-cdn-v1';   // エミュレーター本体はPS1プレイヤーと共用
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'shared.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', '../disccheck.js', '../gamestore.js', '../openbios.bin', '../selftest.zip'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
// 同じ場所で公開しているほかのアプリのデータには触らない
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ps1portable-app-') && k !== APP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const q = e.request; if (q.method !== 'GET') return;
  const u = new URL(q.url);
  if (u.hostname === 'cdn.emulatorjs.org') {
    e.respondWith(caches.open(CDN).then((c) => c.match(q).then((h) => h || fetch(q).then((r) => { if (r.ok || r.type === 'opaque') c.put(q, r.clone()); return r; }))));
  } else if (u.origin === location.origin) {
    e.respondWith(fetch(q).then((r) => { if (r.ok) { const k = r.clone(); caches.open(APP).then((c) => c.put(q, k)); } return r; })
      .catch(() => caches.open(APP).then((c) => c.match(q, {ignoreSearch: true}).then((h) => h || (q.mode === 'navigate' ? c.match('index.html') : Response.error())))));
  }
});
