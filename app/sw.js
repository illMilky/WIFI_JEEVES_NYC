'use strict';
const PREFIX='wifi-jeeves-';
const CACHE=PREFIX+'__VERSION__';
const ROOT=new URL('./',self.registration.scope);
const ASSETS=['./','./index.html','./style.css','./map.js','./manifest.webmanifest','./logo.png','./atlas.json.gz','./hotspots.json'];
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    try{
      await cache.addAll(ASSETS.map(p=>new Request(new URL(p,ROOT),{cache:'reload'})));
      await self.skipWaiting();
    }catch(error){await caches.delete(CACHE);throw error}
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
  if(event.request.mode==='navigate'){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(new URL('./index.html',ROOT))).then(r=>r||fetch(event.request)));
    return;
  }
  if(ASSETS.some(p=>new URL(p,ROOT).pathname===url.pathname)){
    event.respondWith(caches.open(CACHE).then(cache=>cache.match(event.request,{ignoreSearch:true})).then(r=>r||fetch(event.request)));
  }
});
