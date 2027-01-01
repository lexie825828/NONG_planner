const CACHE='nong-v14-sync';const ASSETS=['/sync-core.js','/kit.js','/space.js','/ipad.css','/batch-core.js','/feedback.js','/overview.js','/','/app.js','/planning-ui.js','/scroll-chain.js','/coach-response.js','/planner-core.js','/native-boot.js','/android-runtime.js','/coach-context.js','/calendar.js','/chat-core.js','/chat-ui.js','/storage.js','/chat.css','/style.css','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('nong-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
// Serve the tested bundle as one version. Never cache user records, API calls or calendars.
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(e.request.method!=='GET'||url.origin!==location.origin)return;
 const asset=url.pathname==='/index.html'?'/':url.pathname;
 if(!ASSETS.includes(asset))return;
 e.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(asset))||fetch(e.request)));
});
