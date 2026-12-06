/* Nota TJ service worker — cache app shell, offline fallback ke halaman
 * yang sudah di-cache, baru ke '/'.
 *
 * Yang DI-CACHE (same-origin, setelah kunjungan pertama):
 * - App shell: '/', manifest, ikon (192/512 + apple-touch), dan SEMUA aset
 *   statis same-origin yang pernah dimuat (JS/CSS hasil build Next.js,
 *   halaman yang pernah dibuka) — handler aset di bawah menyimpan setiap
 *   respons GET same-origin yang sukses ke cache.
 * - Aset OCR self-hosted (/tesseract/worker.min.js + 4 varian core WASM +
 *   /tessdata/*.traineddata): ikut ter-cache oleh handler aset saat
 *   pertama dimuat, jadi scan OCR bisa jalan offline pada kunjungan
 *   berikutnya (tesseract.js sendiri juga menyimpan traineddata di
 *   IndexedDB-nya setelah unduhan pertama).
 * - Semua data aplikasi (nota, ledger, foto) tinggal di IndexedDB (Dexie),
 *   BUKAN di SW — data tetap tersedia offline selama database lokal ada.
 *
 * Yang TIDAK di-cache (jujur — bukan offline penuh):
 * - Kunjungan offline PERTAMA ke halaman yang belum pernah dibuka tetap
 *   jatuh ke '/' (tidak ada di cache). OCR pada kunjungan offline pertama
 *   (sebelum aset /tesseract + /tessdata sempat dimuat sekali saat online)
 *   juga masih gagal — seluruh fitur lain (lihat nota, ledger, laporan,
 *   penutupan) tetap jalan offline.
 */
const CACHE = 'nota-tj-v3';
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

/** Simpan respons ke cache hanya bila sukses (jangan cache 404/500). */
function putIfOk(cacheName, request, response) {
  if (!response || !response.ok) return;
  const copy = response.clone();
  caches.open(cacheName).then((c) => c.put(request, copy)).catch(() => undefined);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // hanya same-origin
  if (request.mode === 'navigate') {
    // Navigasi: network dulu; saat offline coba halaman yang diminta dari
    // cache DULU (halaman yang sudah dikunjungi tersimpan via putIfOk),
    // baru jatuh ke '/' bila halaman itu belum pernah di-cache.
    event.respondWith(
      fetch(request)
        .then((res) => {
          putIfOk(CACHE, request, res);
          return res;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/'))),
    );
    return;
  }
  // Aset statis: cache dulu, isi dari network bila belum ada.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          putIfOk(CACHE, request, res);
          return res;
        }),
    ),
  );
});
