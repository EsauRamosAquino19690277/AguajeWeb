// /public/qrcheckin/sw.js
const CACHE = 'qrcheckin-v1';
const ASSETS = [
  '/qrcheckin/checkin.html',
  '/qrcheckin/checkin.js',
  '/qrcheckin/manifest.json',
  '/qrcheckin/styles.css',
  '/qrcheckin/config.json'
];

self.addEventListener('install', (e)=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));
});

self.addEventListener('activate', (e)=>{
  e.waitUntil(
    caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
  );
});

self.addEventListener('fetch', (e)=>{
  const url = new URL(e.request.url);
  if(url.pathname.startsWith('/qrcheckin/')){
    e.respondWith(
      caches.match(e.request).then(r => r || fetch(e.request).then(resp=>{
        const copy = resp.clone();
        caches.open(CACHE).then(c=>c.put(e.request, copy));
        return resp;
      }).catch(()=> caches.match('/qrcheckin/checkin.html')))
    );
  }
});
