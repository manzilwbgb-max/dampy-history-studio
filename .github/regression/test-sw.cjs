const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(process.argv[2], 'utf8');
const origin = 'https://dampy.test';
const app = origin + '/';
const api = origin + '/api/research?topic=private';
function setup(offline = false) {
  const cache = new Map(), handlers = {}, calls = [], deleted = [];
  const self = { location: { origin, href: app+'sw.js' }, addEventListener(n, f) { handlers[n]=f; }, skipWaiting(){}, clients:{claim(){}} };
  const normalize = x => new URL(typeof x === 'string' ? x : x.url, app).href;
  const response = x => ({ok:true, text:x, clone(){return response(x)}});
  const box = {
    async addAll(files){files.forEach(x => cache.set(normalize(x),response('static:'+normalize(x))))},
    async match(x){return cache.get(normalize(x))},
    async put(x,r){calls.push(['put',normalize(x)]); cache.set(normalize(x),r)}
  };
  const caches = {async open(){return box}, async keys(){return ['dampy-history-shell-v4','dampy-history-shell-v5','dampy-history-shell-v6-restore','dampy-history-shell-v7','dampy-history-shell-v8-emerald','dampy-history-shell-v8','dampy-history-shell-v9-emerald-hybrid','dampy-history-shell-v10-plate-drafts','dampy-history-shell-v11-wrap-streaming-backup','dampy-history-shell-v12-easy-pro-marketing-v3','dampy-history-shell-v13-native-security-mp4','dampy-history-shell-v14-shorts-1080p-audio','dampy-history-shell-v15-imp06-chapters-tts','dampy-history-shell-v16-imp07-audio-ui','unrelated-other-app']},
    async delete(x){deleted.push(x);return true}, async match(x){return box.match(x)}};
  const fetch = async req => {const u=normalize(req); calls.push(['fetch',u]); if(offline)throw Error('offline'); return response('net:'+u)};
  vm.runInNewContext(source,{self,caches,fetch,URL,Promise,Set});
  return {cache,calls,deleted,async event(n){let p; handlers[n]({waitUntil(x){p=x}});await p}, async req(url,method='GET',mode='cors'){
    let p; handlers.fetch({request:{url,method,mode},respondWith(x){p=x}});if(!p)return {intercept:false}; try{return {intercept:true,result:(await p)?.text}}catch(e){return {intercept:true,error:e.message}}}};
}
(async()=>{
  const checks=[];
  async function check(name,fn){try{await fn(); checks.push(true);console.log('PASS '+name)}catch(e){checks.push(false);console.log('FAIL '+name+': '+e.message)}}
  const s=setup(), o=setup(true); await s.event('install'); await o.event('install');
  await check('all 36 shell entries are precached',()=>assert.equal(s.cache.size,36));
  await check('standalone start URL works offline',async()=>assert.equal((await o.req(app+'?source=pwa','GET','navigate')).result,'static:'+app));
  await check('Hybrid Export works from the installed shell',async()=>assert.equal((await o.req(app+'vendor/dampy-hybrid.js')).result,'static:'+app+'vendor/dampy-hybrid.js'));
  await check('Streaming backup module works from the installed shell',async()=>assert.equal((await o.req(app+'vendor/dampy-wrap-backup.js')).result,'static:'+app+'vendor/dampy-wrap-backup.js'));
  await check('V3 CSS, fonts, Marketing, Guide, Revenue & UI work offline',async()=>{
    for (const rel of ['vendor/dampy-fonts.css','vendor/dampy-v3.css','vendor/fonts/cinzel-latin-wght-normal.woff2','vendor/fonts/plus-jakarta-sans-latin-wght-normal.woff2','vendor/fonts/noto-sans-bengali-bengali-wght-normal.woff2','vendor/dampy-revenue-v3.js','vendor/dampy-marketing.js','vendor/dampy-guide.js','vendor/dampy-v3-ui.js']) {
      assert.equal((await o.req(app+rel)).result,'static:'+app+rel, rel);
    }
  });
  await check('known script works offline',async()=>assert.equal((await o.req(app+'vendor/dampy-weekly.js')).result,'static:'+app+'vendor/dampy-weekly.js'));
  await check('known offline index uses installed shell',async()=>assert.equal((await o.req(app+'index.html','GET','navigate')).result,'static:'+app+'index.html'));
  await check('private GET API not intercepted',async()=>assert.equal((await s.req(api)).intercept,false));
  await check('private GET API not cached',async()=>{await s.req(api);assert.equal(s.cache.has(api),false)});
  await check('offline API not replaced by index.html',async()=>assert.equal((await o.req(api)).intercept,false));
  await check('non shell URL not intercepted',async()=>assert.equal((await s.req(app+'user/private-manuscript.pdf')).intercept,false));
  await check('POST not intercepted',async()=>assert.equal((await s.req(api,'POST')).intercept,false));
  await check('cross origin not intercepted',async()=>assert.equal((await s.req('https://example.com/asset')).intercept,false));
  await check('arbitrary query never normalized',async()=>assert.equal((await s.req(app+'index.html?private=1')).intercept,false));
  await check('missing shell script offline fails rather than serving HTML',async()=>{o.cache.delete(app+'vendor/dampy-weekly.js');assert.equal((await o.req(app+'vendor/dampy-weekly.js')).error,'offline')});
  await check('other applications cache survives activation',async()=>{await s.event('activate');assert(!s.deleted.includes('unrelated-other-app'));assert(!s.deleted.includes('dampy-history-shell-v16-imp07-audio-ui') && s.deleted.includes('dampy-history-shell-v15-imp06-chapters-tts') && s.deleted.includes('dampy-history-shell-v14-shorts-1080p-audio') && s.deleted.includes('dampy-history-shell-v13-native-security-mp4') && s.deleted.includes('dampy-history-shell-v12-easy-pro-marketing-v3') && s.deleted.includes('dampy-history-shell-v11-wrap-streaming-backup') && s.deleted.includes('dampy-history-shell-v10-plate-drafts') && s.deleted.includes('dampy-history-shell-v9-emerald-hybrid') && s.deleted.includes('dampy-history-shell-v7'));assert(s.deleted.includes('dampy-history-shell-v4'));assert(s.deleted.includes('dampy-history-shell-v5'));assert(s.deleted.includes('dampy-history-shell-v6-restore'))});
  await check('online cached shell keeps matched version',async()=>assert.equal((await s.req(app+'vendor/dampy-weekly.js')).result,'static:'+app+'vendor/dampy-weekly.js'));
  console.log(checks.filter(Boolean).length+'/'+checks.length+' PASS (mock service worker environment; not actual device)');
  if(checks.includes(false))process.exitCode=1;
})();
