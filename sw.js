// Macht das Kochbuch auch ohne Internet startbar. Mit Internet kommt immer die neueste Fassung.
const V = 'kochbuch-v2';
const CORE = ['./', 'index.html', 'store.js', 'foto.js', 'config.js', 'manifest.webmanifest', 'bg.jpg', 'vendor/firebase.js',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('kochbuch-') && k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  const cached = () => caches.match(r, {ignoreSearch: true}).then((m) => m || (r.mode === 'navigate' ? caches.match('index.html') : undefined));
  const net = fetch(r).then(async (res) => {
    if (res.ok) { const cp = res.clone(); await caches.open(V).then((c) => c.put(r, cp)); }
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  // Bei schlechtem Netz nach 4 Sekunden die gespeicherte Fassung zeigen
  const slow = new Promise((ok) => setTimeout(ok, 4000)).then(cached).then((m) => m || net);
  e.respondWith(Promise.race([net.catch(() => cached().then((m) => m || Response.error())), slow]));
});
