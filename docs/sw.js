// Service worker: solo guarda los archivos de la propia app para que abra rápido y sin conexión.
// Nunca guarda datos: las llamadas a Supabase (otro dominio) no pasan por aquí.
const CACHE = 'rgv-app-v19'; // súbelo (v2, v3…) si cambia la lista SHELL
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest',
  'vendor/supabase-2.120.1.js', 'vendor/xlsx-0.18.5.full.min.js', 'vendor/fflate-0.8.2.js', 'matriz.js', 'noframe.js', 'icons/icon-192.png', 'brand/logo-rgv-salud.svg', 'brand/simbolo-rgv.svg'];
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

// Notificaciones push: se muestran aunque la app esté cerrada. Al pulsarlas, se abre la app.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'RGV Salud', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'RGV Salud', { body: d.body || '', tag: d.tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    const w = ws.find((x) => x.url.startsWith(self.registration.scope));
    return w ? w.focus() : clients.openWindow(e.notification.data && e.notification.data.url ? e.notification.data.url : './');
  }));
});
