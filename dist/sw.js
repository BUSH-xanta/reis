/* Only the app shell is cached here: never uploads, forms, session pages or external requests. */
const CACHE='reis-shell-0c25b1a25b6d057a',ROOT=new URL('./',self.location.href).href,FILES=["app.js", "catalog-format.js", "catalog.json", "commerce.css", "commerce.js", "core.js", "icon-192.png", "icon-512.png", "icon.svg", "icons.js", "index.html", "manifest.webmanifest", "route-map.css", "route-map.js", "route-math.js", "schedule-lookup.js", "styles.css", "sync-client.js"],url=n=>new URL(n,ROOT).href,ALLOWED=new Set(FILES.map(url));
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);
 try{for(const n of FILES){const r=await fetch(new Request(url(n),{credentials:'same-origin',cache:'reload'}));if(!r.ok||r.redirected)throw Error('Asset unavailable');const typ=r.headers.get('Content-Type')||'';if(n==='index.html'){if(!(await r.clone().text()).includes('app.js'))throw Error('Not the app shell')}else if(typ.toLowerCase().includes('text/html'))throw Error('Unexpected HTML response');await cache.put(url(n),r)}}
 catch(err){await caches.delete(CACHE);throw err}
 await self.skipWaiting()})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('reis-shell-')&&k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',event=>{const r=event.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==self.location.origin)return;
 const navigation=r.mode==='navigate'&&(u.pathname===new URL(ROOT).pathname||u.pathname===new URL(url('index.html')).pathname);
 if(navigation){event.respondWith((async()=>{try{const r=await fetch(event.request);return r}catch{const c=await caches.open(CACHE);return (await c.match(url('index.html')))||Response.error()}})());return}
 if(ALLOWED.has(u.href)){event.respondWith((async()=>{const c=await caches.open(CACHE);return (await c.match(u.href))||fetch(r)})())}
});
