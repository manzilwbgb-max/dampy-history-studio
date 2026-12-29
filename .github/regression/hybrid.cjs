'use strict';
// Run from app root. Only the bundled synthetic V2 example is read.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const W=require('../../vendor/dampy-weekly.js'),B=require('../../vendor/dampy-bookrun.js'),H=require('../../vendor/dampy-hybrid.js'),R=require('../../vendor/dampy-result.js');
const x=require('../../docs/weekly-assistant/sample-book-package.json');
const text=fs.readFileSync('index.html','utf8');
const zip=vm.runInNewContext(text.slice(text.indexOf('const CRC32_TABLE'),text.indexOf('    function dataUriToBytes('))+'\ncreateZipBlob',{Blob,Uint8Array,ArrayBuffer,DataView,TextEncoder,Uint32Array});
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
let n=0;
const pass=t=>console.log('PASS',++n,t);
const get=()=>structuredClone(x);
(async()=>{
 const a=await H.build(get,zip);
 const doc=a.files[0], b=await H.build(get,zip);
 assert.equal(sha(doc.data),sha(b.files[0].data));
 assert.equal(a.result.manuscriptSha256,sha(W.snapshot(x)));
 assert.equal(a.result.files[0].role,'other');
 assert.equal(a.result.files[0].sha256,sha(doc.data));
 assert.equal(a.result.files[0].bytes,doc.data.length);
 pass('consistent DOCX bytes and SHA from V2 snapshot');
 const receipt=new Blob([JSON.stringify(a.result)]);
 const file=new File([doc.data],'Manuscript.docx');
 const v=await R.verify(get,receipt,[file]);
 assert.equal(v.aiGeneratedText,'yes');assert.deepEqual(a.result.disclosure,x.disclosure);pass('V2 result importer verifies optional DOCX and disclosure');
 const bad=async(name,fn)=>{await assert.rejects(fn);pass(name);};
 for(const [name,edit] of [['stale chapter',q=>q.chapters[0].text+='x'],['draft',q=>q.status='draft'],['order',q=>q.chapters.reverse()],['AI suppression',q=>q.disclosure.aiGeneratedText='none-recorded'],['partial',q=>q.chapters[0].status='partial'],['unfinished checks',q=>q.chapters[0].toCheck=1],['stale origins',q=>q.chapters[1].origins[0].parts[0].edited=false],['v1',q=>q.version=1]]){
   const p=get(); edit(p); await bad(name,()=>H.build(()=>p,zip));
 }
 let calls=0;
 await bad('changed credits during hashing',()=>H.build(()=>{let p=get();if(calls++)p.sources[0].title+='x';return p;},zip));
 await bad('same length modified DOCX',()=>R.verify(get,receipt,[new File([new Uint8Array(file.size)],file.name)]));
 const s={...x.book,manuscript:B.manuscript({chapters:x.chapters.map(c=>({...c,name:c.title}))}),chapters:x.chapters.map(c=>({body:c.text.trim()}))};
 await H.build(get,zip,[],()=>s);pass('Production linked to exact book');
 await bad('edited Production text',()=>H.build(get,zip,[],()=>({...s,manuscript:s.manuscript+' '})));
 await bad('stale desktop receipt',()=>H.build(get,zip,[new File(['{"desktopOriginConfirmed":true,"version":2}'],'desktop-return.json')]));
 await bad('no receipt',()=>H.build(get,zip,[file]));
 await bad('arbitrary file',()=>H.desktopFiles([file]));
 await bad('over limit before reading',()=>H.desktopFiles([{size:81*1024*1024,name:'backup.zip'}]));
 await bad('renamed DOCX cannot be used as project ZIP',()=>H.desktopFiles([new File([file],'folder.zip')]));
 await bad('renamed DOCX cannot be used as KPF',()=>H.desktopFiles([{name:'renamed.kpf',size:file.size,arrayBuffer:()=>file.arrayBuffer()}]));
 await bad('no desktop files',()=>H.desktopFiles([]));
 const advanced=get();advanced.chapters[0].text='River & <bell> \t tide\nবাংলা ✦\n  Indent';advanced.manuscript.sha256=sha(W.snapshot(advanced));
 const kit=await H.build(()=>advanced,zip);
 if(process.argv[2]){fs.writeFileSync(process.argv[2],new Uint8Array(await zip(kit.files).arrayBuffer()));}
 assert.equal(kit.result.files.length,1);pass('non-Latin, tabs, XML escaping. No invented Kindle Create binary');
 console.log(n+' passed');
 // A fresh timestamp is allowed. References and author are outside the V2
 // manuscript digest but do change the exported DOCX.
 const changed = mut => { const p=get();mut(p);return p; };
 await R.verify(()=>changed(p=>p.createdAt='2026-02-02T00:00:00Z'),receipt,[file]);
 await assert.rejects(()=>R.verify(()=>changed(p=>p.book.author+='x'),receipt,[file]),/Hybrid source/);
 let read=0;
 await assert.rejects(()=>R.verify(()=>++read===1?get():changed(p=>p.sources[0].title+='x'),receipt,[file]),/Hybrid source/);
 const missing=structuredClone(a.result);delete missing.sourceSHA256;
 await assert.rejects(()=>R.verify(get,new Blob([JSON.stringify(missing)]),[file]),/Hybrid source/);
 const spoofed=structuredClone(a.result);spoofed.disclosure.aiGeneratedText='none-recorded';
 await assert.rejects(()=>R.verify(get,new Blob([JSON.stringify(spoofed)]),[file]),/Hybrid disclosure/);
 console.log('Additional Hybrid checks: 5/5 (timestamp, author, changed source, missing digest, disclosure)');
})().catch(e=>{console.error(e);process.exitCode=1});
