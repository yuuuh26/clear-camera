const CACHE='clear-camera-v1.1.0';
const ASSETS=['./','./index.html','./style.css?v=1.1.0','./manifest.webmanifest','./assets/icon-192.png?v=1.1.0','./assets/icon-512.png?v=1.1.0','./assets/maskable-192.png?v=1.1.0','./assets/maskable-512.png?v=1.1.0','./js/app.js?v=1.1.0','./js/utils.js?v=1.1.0','./js/settings.js?v=1.1.0','./js/camera.js?v=1.1.0','./js/db.js','./js/images.js?v=1.1.0','./js/pixels.js','./js/image-worker.js','./js/viewer.js','./js/compression.js?v=1.1.0','./js/utils.js'];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)));});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{const names=await caches.keys();await Promise.all(names.filter(name=>name.startsWith('clear-camera-')&&name!==CACHE).map(name=>caches.delete(name)));await self.clients.claim();})());});
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE_UPDATE')self.skipWaiting();});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url),scope=new URL(self.registration.scope);
  if(event.request.method!=='GET'||url.origin!==scope.origin||!url.pathname.startsWith(scope.pathname))return;
  if(event.request.mode==='navigate'){
    event.respondWith((async()=>{try{return await fetch(event.request);}catch{return (await caches.open(CACHE)).match('./index.html');}})());
    return;
  }
  event.respondWith((async()=>{const cache=await caches.open(CACHE),hit=await cache.match(event.request);if(hit)return hit;return fetch(event.request);})());
});
