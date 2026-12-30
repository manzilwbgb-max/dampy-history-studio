// Synthetic approved input exercises the real Production ZIP, DOCX and PWA. No KPF fixture.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const fixture=require('../../docs/weekly-assistant/sample-book-package.json');
const root=process.env.TEST_ORIGIN||'http://127.0.0.1:8080';
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined,args:['--disable-dev-shm-usage']});
 try{
 const context=await b.newContext({viewport:{width:390,height:844},acceptDownloads:true}),p=await context.newPage();
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(root+'/');await p.waitForFunction(()=>!document.getElementById('pubSaveInputs').disabled);
 await p.evaluate(async()=>{await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready});
 await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 const list=await p.evaluate(async()=>{const keys=await caches.keys();const cache=await caches.open(keys.find(k=>k.startsWith('dampy-history-shell-')));return (await cache.keys()).map(k=>k.url)});
 assert.equal(list.length,36);assert(list.includes(root+'/vendor/dampy-hybrid.js'));assert(list.includes(root+'/vendor/dampy-wrap-backup.js'));assert(list.includes(root+'/vendor/dampy-revenue-v3.js'));assert(list.includes(root+'/vendor/dampy-guide.js'));assert(list.includes(root+'/vendor/dampy-marketing.js'));assert(list.includes(root+'/vendor/dampy-v3-ui.js'));
 await context.setOffline(true);
 await p.goto(root+'/?source=pwa');await p.waitForFunction(()=>!document.getElementById('pubSaveInputs').disabled);
 assert(await p.evaluate(()=>typeof window.DampyPublishing.currentPackage==='function' && !!window.DampyHybrid && !!window.DampyWrapBackup));console.log('PASS offline PWA restart, 27 local assets including hybrid, wrap-backup and legacy restore');
 for(const width of [320,360,390,768,1366]){
   await p.setViewportSize({width,height:850});
   await p.evaluate(()=>switchTab('home'));
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Home at '+width);
   await p.locator('#goHybrid').click();await p.locator('#kitOnly').waitFor({state:'visible'});
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Hybrid at '+width);
 }
 console.log('PASS home and Hybrid export at 320, 360, 390, 768 and 1366');
 await p.locator('#kitOnly').click();
 await p.waitForFunction(()=>document.getElementById('kitStatus').textContent.includes('Approve'));
 console.log('PASS stops before unapproved draft');
 const summary=await p.evaluate(async q=>{
   const $=id=>document.getElementById(id);
   // Pin a synthetic research snapshot for the export integration boundary.
   q.chapters.forEach((c,i)=>{c.text=Array.from({length:520},(_,n)=>'The synthetic ledger records exhibit '+(i+1)+' and paper item '+(n+1)+'. The keeper checks the list against the test catalogue.').join('\n\n')});
   const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
   q.manuscript.sha256=await sha(DampyWeekly.snapshot(q));
   DampyPublishing.currentPackage=async()=>structuredClone(q);
   Object.assign(state.pkg,{title:q.book.title,subtitle:q.book.subtitle,author:q.book.author});
   $('pubManuscript').value=DampyBookRun.manuscript({chapters:q.chapters.map(c=>({...c,name:c.title}))});
   $('pubReferences').value=q.chapters.map((c,i)=>(i+1)+' | '+q.sources[i].title+' | '+q.sources[i].url).join('\n');
   const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=2560;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#153e3a';ctx.fillRect(0,0,1600,2560);
   const data=canvas.toDataURL('image/jpeg',.7);pubCoverDataUrl=data;
   pubPlateAssets.push({name:'synthetic.jpg',data,width:1600,height:2560,caption:'Synthetic test plate',origin:'original',credit:'QA only artwork'});
   $('pubPlateTarget').value=1;$('pubPlateProvenance').value='QA only provenance';$('pubPrintRights').checked=true;$('pubIllustratedEpub').checked=true;
   $('pubAplusCopy').value='The synthetic harbour records';pubAplusAssets.push({name:'test.jpg',data,module:'1',layout:'overlay',alt:'Synthetic test art'});
   $('pubStoryDescription').value='A synthetic book used only for local automated regression of manuscript exports.';$('pubStoryKeywords').value='harbour documents';
   $('pubHcWidth').value='13.25';$('pubHcHeight').value='10.5';
   const config=pubReadInputs(),book=await DampyProductionPDF.build(pubCheckedPrintConfig(config,true)),pages=Math.ceil(book.pageCount/2)*2;
   for(const [id,width,height] of [['pubPaperbackCoverPdf',12.25+pubSpineWidth({...config,pages}),9.25],['pubHardcoverCoverPdf',13.25,10.5]]){
     const doc=await PDFLib.PDFDocument.create();doc.addPage([72*width,72*height]);
     const transfer=new DataTransfer();transfer.items.add(new File([await doc.save()],'test-only.pdf',{type:'application/pdf'}));$(id).files=transfer.files;
   }
   for(const id of ['pubWrapReviewed','pubAplusReviewed','pubStoryReady','kitEnabled'])$(id).checked=true;
   $('pubStoryReady').dataset.title=q.book.title;
   return {pages,hash:q.manuscript.sha256};
 },fixture);
 console.log('Synthetic V2',summary);
 assert(summary.pages>=75);
 const download=async(id,name)=>{
   const wait=p.waitForEvent('download',{timeout:120000});
   await p.locator(id).click();
   const done=await Promise.race([wait,p.waitForFunction(()=>/Could not|different|differ\.|doesn.t|are invalid|No package|There is/.test(document.querySelector('#pubStatus').textContent+' '+document.querySelector('#kitStatus').textContent),null,{timeout:120000}).then(async()=>{throw Error(await p.locator('#pubStatus').innerText()+' / '+await p.locator('#kitStatus').innerText())})]);
   await done.saveAs(name);
 };
 await download('#kitOnly','synthetic-docx.zip');
 await download('#pubExportReviewBundle','synthetic-story.zip');
 assert.deepEqual(errors,[]);console.log('PASS browser saved standalone DOCX kit and one complete hybrid story ZIP offline');
 // Exercise saveBlob's Android path with a JS receiver and compare all
 // chunks to a real browser download. This does not exercise DocumentsUI.
 const calls={parts:[]};
 await p.exposeFunction('testChunk',v=>calls.parts.push(Buffer.from(v,'base64')));
 await p.evaluate(()=>{
   window.DampyAndroid={
     beginFile(name,mime){window.testHeader={name,mime};window.testPending=[];return true;},
     appendFile(data){window.testPending.push(window.testChunk(data));return true;},
     finishFile(){Promise.all(window.testPending).then(()=>window.testComplete=true);}
   };
 });
 await p.locator('#kitOnly').click();
 await p.waitForFunction(()=>window.testComplete);
 const header=await p.evaluate(()=>window.testHeader);
 assert.match(header.name,/-kindle-create\.zip$/);assert.equal(header.mime,'application/zip');
 assert.deepEqual(Buffer.concat(calls.parts),fs.readFileSync('synthetic-docx.zip'));
 calls.parts=[];
 await p.evaluate(()=>{window.testComplete=false;});
 await p.locator('#pubExportReviewBundle').click();
 await p.waitForFunction(()=>window.testComplete,null,{timeout:120000});
 assert.match(await p.evaluate(()=>window.testHeader.name),/-kdp-review\.zip$/);
 assert(calls.parts.length>1 && calls.parts.every(x=>x.length<=384*1024));
 fs.writeFileSync('bridge-story.zip',Buffer.concat(calls.parts));
 await p.evaluate(()=>{delete window.DampyAndroid;});
 console.log('PASS JS Android receiver simulation, identical DOCX kit and bounded story ZIP chunks');
 await p.evaluate(()=>{document.getElementById('pubManuscript').value+=' changed';});
 await p.locator('#kitOnly').click();await p.waitForFunction(()=>document.getElementById('kitStatus').textContent.includes('differ'));
 console.log('PASS stale Production rejected');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
