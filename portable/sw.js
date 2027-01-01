const APP = 'ps1portable-app-v5';
const CDN = 'ps1player-cdn-v1';   // エミュレーター本体はPS1プレイヤーと共用
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'shared.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', '../disccheck.js', '../gamestore.js', '../openbios.bin', '../selftest.zip'];
// 返事が遅い(つながっているのに通信できない)ときは、待たずに保存分を使う。一度遅かったら、しばらくは最初から保存分
let slow = 0;
const quick = (q, hit) => { if (!hit) return fetch(q); if (Date.now() < slow || self.navigator.onLine === false) return Promise.reject(); let t; return Promise.race([fetch(q), new Promise((_, no) => { t = setTimeout(() => { slow = Date.now() + 60000; no(); }, 2500); })]).finally(() => clearTimeout(t)); };
self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
// 同じ場所で公開しているほかのアプリのデータには触らない
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('ps1portable-app-') && k !== APP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const q = e.request; if (q.method !== 'GET') return;
  const u = new URL(q.url);
  if (u.hostname === 'cdn.emulatorjs.org') {
    e.respondWith(caches.open(CDN).then((c) => c.match(q).then((h) => h || fetch(q).then((r) => { if (r.ok || r.type === 'opaque') c.put(q, r.clone()); return r; }))));
  } else if (u.origin === location.origin) {
    e.respondWith(caches.open(APP).then((c) => c.match(q, {ignoreSearch:true, ignoreVary:true}).then((h) => h || (q.mode === 'navigate' ? c.match('index.html') : null)).then((h) => quick(q, h).then((r) => { if (r.ok) c.put(q, r.clone()); return r; }).catch(() => h || Response.error()))));
  }
});
