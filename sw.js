// Offline support. Raise the number when fonts or icons change.
const NAME='price-watchlist-v3',FILES=["./", "manifest.webmanifest", "icons/180.png", "icons/192.png", "icons/512.png", "fonts/barlow-400.woff2", "fonts/barlow-500.woff2", "fonts/barlow-600.woff2", "fonts/barlow-condensed-600.woff2"];
self.addEventListener('install',e=>e.waitUntil(caches.open(NAME).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
// Other apps share this web address, so only this app's old caches are removed.
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('price-watchlist-v')&&n!==NAME).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET'||!r.url.startsWith(self.registration.scope))return;
 if(r.mode==='navigate')e.respondWith(fetch(r).then(x=>{if(x.ok){const y=x.clone();e.waitUntil(caches.open(NAME).then(c=>c.put('./',y)))}return x}).catch(()=>caches.open(NAME).then(c=>c.match('./'))));
 else e.respondWith(caches.open(NAME).then(c=>c.match(r)).then(x=>x||fetch(r)));
});
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch{}
 e.waitUntil(self.registration.showNotification(d.title||'Price update',{body:d.body||'Open the watchlist to see it.',tag:d.tag||'watch',icon:'icons/192.png',badge:'icons/192.png'}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(self.clients.matchAll({type:'window'}).then(c=>{const w=c.find(x=>x.url.startsWith(self.registration.scope));return w?w.focus():self.clients.openWindow('./')}))});
