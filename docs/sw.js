// Service worker: solo guarda los archivos de la propia app para que abra rápido y sin conexión.
// Nunca guarda datos: las llamadas a Supabase (otro dominio) no pasan por aquí.
const CACHE = 'rgv-app-v1'; // súbelo (v2, v3…) si cambia la lista SHELL
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest',
  'vendor/supabase-2.120.1.js', 'vendor/xlsx-0.18.5.full.min.js', 'icons/icon-192.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Red primero (así cada cambio publicado llega al momento); si no hay conexión, la copia guardada.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
