const APP = 'ps1player-app-v14';
const CDN = 'ps1player-cdn-v1';
const SHELL = ['./', 'index.html', 'disccheck.js', 'gamestore.js', 'openbios.bin', 'selftest.zip', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

// 返事が遅い(つながっているのに通信できない)ときは、待たずに保存分を使う。一度遅かったら、しばらくは最初から保存分
let slow = 0;
const quick = (q, hit) => { if (!hit) return fetch(q); if (Date.now() < slow || self.navigator.onLine === false) return Promise.reject(); let t; return Promise.race([fetch(q), new Promise((_, no) => { t = setTimeout(() => { slow = Date.now() + 60000; no(); }, 2500); })]).finally(() => clearTimeout(t)); };

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ps1player-app-') && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // エミュレーター本体(CDN): 一度取れたら端末に残して、オフラインでも使えるようにする
  if (url.hostname === 'cdn.emulatorjs.org') {
    e.respondWith(
      caches.open(CDN).then((cache) =>
        cache.match(req).then((hit) => hit || fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        }))
      )
    );
    return;
  }

  // アプリ本体: ネット優先、だめならキャッシュ(成功した応答だけ保存)
  if (url.origin === location.origin) {
    e.respondWith(caches.open(APP).then((c) => c.match(req, {ignoreSearch:true, ignoreVary:true}).then((h) => h || (req.mode === 'navigate' ? c.match('index.html') : null)).then((h) => quick(req, h).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => h || Response.error()))));
  }
});
