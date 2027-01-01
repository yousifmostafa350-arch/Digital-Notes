/* Digital Notes service worker — generated at build time */
const CACHE = 'dn-myd9fbe3';
const PRECACHE = ["./assets/c034074a3515fe70f836ce77372beccb-DBVVvTh6.jpg","./assets/caveat-cyrillic-500-normal-r6wEB5rY.woff2","./assets/caveat-cyrillic-700-normal-DfQVGZRY.woff2","./assets/caveat-cyrillic-ext-500-normal-DDLByf89.woff2","./assets/caveat-cyrillic-ext-700-normal-BFTI8LZr.woff2","./assets/caveat-extra-500-normal-BzgMEWJN.woff2","./assets/caveat-extra-700-normal-WlpS40gP.woff2","./assets/caveat-latin-500-normal-CaM3YEHv.woff2","./assets/caveat-latin-700-normal-yP9URLHn.woff2","./assets/caveat-latin-ext-500-normal-BCrnWou9.woff2","./assets/caveat-latin-ext-700-normal-BWbOr61S.woff2","./assets/html2canvas-w2WdrZFG.js","./assets/ibm-plex-sans-arabic-arabic-400-normal-DUqkFsRK.woff2","./assets/ibm-plex-sans-arabic-arabic-500-normal-DV3rcU5r.woff2","./assets/ibm-plex-sans-arabic-arabic-600-normal-COZ7JPaS.woff2","./assets/ibm-plex-sans-arabic-arabic-700-normal-BfVqDLNx.woff2","./assets/ibm-plex-sans-arabic-extra-400-normal-Cm475XXy.woff2","./assets/ibm-plex-sans-arabic-extra-500-normal-ay6rlHQI.woff2","./assets/ibm-plex-sans-arabic-extra-600-normal-B0Lu14uo.woff2","./assets/ibm-plex-sans-arabic-extra-700-normal-CZ5K1RNi.woff2","./assets/ibm-plex-sans-arabic-latin-400-normal-BBG_2nX4.woff2","./assets/ibm-plex-sans-arabic-latin-500-normal-BYrKjHgg.woff2","./assets/ibm-plex-sans-arabic-latin-600-normal-D_NW1riL.woff2","./assets/ibm-plex-sans-arabic-latin-700-normal-D1aZeHhN.woff2","./assets/ibm-plex-sans-arabic-latin-ext-400-normal-LqEj9j5b.woff2","./assets/ibm-plex-sans-arabic-latin-ext-500-normal-DdcjWhdg.woff2","./assets/ibm-plex-sans-arabic-latin-ext-600-normal-BDbVg3W2.woff2","./assets/ibm-plex-sans-arabic-latin-ext-700-normal-Df_R7iJy.woff2","./assets/icon-BxTKt7PD.png","./assets/index-DM81jeGD.js","./assets/index-NAmMiFry.css","./assets/index.es-CwUePxk4.js","./assets/inter-cyrillic-ext-wght-normal-BG0jYTdU.woff2","./assets/inter-cyrillic-wght-normal-D0yUc97B.woff2","./assets/inter-extra-wght-normal-dNoCuWtW.woff2","./assets/inter-greek-ext-wght-normal-C3crNfvN.woff2","./assets/inter-greek-wght-normal-BtSaepdR.woff2","./assets/inter-latin-ext-wght-normal-CF-CbOKD.woff2","./assets/inter-latin-wght-normal-CKz6SPC4.woff2","./assets/inter-vietnamese-wght-normal-BnELliOh.woff2","./assets/jspdf-DvG8bm6S.js","./assets/pdf-DGUc1yyK.js","./assets/pdf.worker.min-yatZIOMy.mjs","./assets/purify.es-tjoRqKlB.js","./assets/rolldown-runtime-9C0vUP4u.js","./assets/supabase-DWYPFQVV.js","./c034074a3515fe70f836ce77372beccb.jpg","./icon.png","./index.html","./manifest.json"];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k.startsWith('dn-')).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('message', event => { if (event.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/config.json') || url.pathname.endsWith('config.json')) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html', { ignoreSearch: true }))
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => cached || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => cached || Response.error()))
  );
});
