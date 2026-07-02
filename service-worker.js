const CACHE_NAME = 'theory-naeem-github-pages-v43-remote-images-20260702';
const CORE = [
  "./",
  "index.html",
  "manifest.json",
  "static/style.css?v=43remoteimg",
  "static/app.js?v=43remoteimg",
  "static/welcome-poster.png?v=43remoteimg",
  "static/1.png",
  "data/theory_questions.json",
  "data/tree_structure.json",
  "data/read_me.json",
  "data/sentences.json",
  "static/icons/icon-192.png",
  "static/icons/icon-512.png",
  "static/help/01_welcome.svg",
  "static/help/02_header_progress.svg",
  "static/help/03_tree_material.svg",
  "static/help/04_material_view.svg",
  "static/help/05_exam_setup.svg",
  "static/help/06_exam_question.svg",
  "static/help/07_register_license.svg"

];

function scopedUrl(path) {
  return new URL(path, self.registration.scope).toString();
}

async function cacheAllSafe(cache, list) {
  await Promise.allSettled(list.map(path => cache.add(scopedUrl(path))));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cacheAllSafe(cache, CORE);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.includes('/api/')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok && url.origin === self.location.origin) cache.put(req, fresh.clone()).catch(()=>{});
      return fresh;
    } catch (err) {
      const cached = await cache.match(req);
      if (cached) return cached;
      if (req.mode === 'navigate') return cache.match(scopedUrl('index.html'));
      return Response.error();
    }
  })());
});
