// WG rota service worker: shows push notifications only. No fetch handler (the page and its updates are never cached here).
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("push",e=>{
 let j={};try{j=e.data?e.data.json():{}}catch(x){try{j={body:e.data.text()}}catch(y){}}
 const d=j.data||j.notification||j||{};
 e.waitUntil(self.registration.showNotification(d.title||"WG rota",{body:d.body||"",icon:"icon-192.png?v=3",badge:"icon-192.png?v=3",tag:d.tag||undefined,data:{url:d.url||"./"}}));
});
self.addEventListener("notificationclick",e=>{
 e.notification.close();
 const url=new URL((e.notification.data&&e.notification.data.url)||"./",self.registration.scope).href;
 e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(ws=>{
  for(const w of ws)if(w.url.startsWith(self.registration.scope)&&"focus" in w)return w.focus();
  return self.clients.openWindow(url);
 }));
});
