const CACHE = 'oreloop-v2';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'js/main.js', 'js/sim.js', 'js/levels.js', 'js/bgm.js',
  'lib/three.module.js', 'lib/three.core.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
// 新しい版を確実に取る：ブラウザに残った古いファイルを使わず、毎回サーバーに確かめる
function fresh(req) {
  return req.mode === 'navigate'
    ? fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }))
    : fetch(req, { cache: 'no-cache' });
}
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// 通信できるときは最新を取り、だめならキャッシュ
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fresh(e.request).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
