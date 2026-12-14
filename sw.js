// Cache only public app-shell assets; book data and other URLs are not handled here.
const CACHE_PREFIX='dampy-studio-shell-';
const CACHE=CACHE_PREFIX+'v3';
const APP_FILES=['index.html','manifest.webmanifest','icon.svg','brand-logo.svg','icon-192.png','icon-512.png',
  'vendor/tailwind.css','vendor/chart.umd.js','vendor/lucide.min.js','vendor/pdf-lib.min.js','vendor/fontkit.umd.min.js',
  'vendor/dampy-print-font.js','vendor/dampy-production-pdf.js'];
const key=name=>new URL(name,self.registration.scope).href;
const paths=new Map(APP_FILES.map(name=>[new URL(key(name)).pathname,key(name)]));
const isHTML=r=>r.ok&&!r.redirected&&/text\/html/i.test(r.headers.get('content-type')||'');
async function correctShell(r){return isHTML(r)&&(await r.clone().text()).includes('id="dampySectionTitle"');}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    const shell=await fetch(key('index.html'),{cache:'reload',redirect:'error'});
    if(!await correctShell(shell))throw Error('The DAMPY app shell was not returned.');
    await Promise.all(APP_FILES.filter(n=>n!=='index.html').map(async name=>{
      const url=key(name),r=await fetch(url,{cache:'reload',redirect:'error'});
      if(!r.ok||r.redirected||/text\/html/i.test(r.headers.get('content-type')||''))throw Error('Invalid DAMPY asset '+name);
      await cache.put(url,r);
    }));
    await cache.put(key('index.html'),shell);
    await self.skipWaiting();
  })().catch(async error=>{await caches.delete(CACHE);throw error;}));
});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>(k.startsWith(CACHE_PREFIX)||k.startsWith('dampy-history-shell-'))&&k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url),root=new URL(self.registration.scope);
  if(request.method!=='GET'||url.origin!==root.origin)return;
  const home=request.mode==='navigate'&&(url.pathname===root.pathname||url.pathname===new URL(key('index.html')).pathname);
  const fixed=home?key('index.html'):paths.get(url.pathname);
  if(!fixed)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    if(home){
      try{
        const online=await fetch(request);
        // Pass through real authorization failures; do not replace them with cached pages.
        if(online.status<500)return online;
      }catch(e){}
      return (await cache.match(fixed))||Response.error();
    }
    return (await cache.match(fixed))||fetch(request);
  })());
});
