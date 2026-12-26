import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';

// Exercise the actual app's guide, manifest and ZIP functions with synthetic
// bytes. This does not test EPUB/PDF contents, Android, or KDP Previewers.
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
function slice(a,b) {
  const start=html.indexOf(a),end=html.indexOf(b,start+1);
  assert(start>=0&&end>start);
  return html.slice(start,end);
}
const appCode = [
  slice('const CRC32_TABLE', '    function dataUriToBytes('),
  slice('function pubSplitChapters(', '    function pubParseSources('),
  slice('function reviewMarkets(', '    function pubShowInputChecklist('),
].join('\n');
const state={pkg:{}}, launchMarkets={US:{name:'United States'},CA:{name:'Canada'},IN:{name:'India'}};
const ctx=vm.createContext({state,launchMarkets,crypto:webcrypto,TextEncoder,Uint8Array,ArrayBuffer,DataView,Blob});
const {pubStoryIndex,createZipBlob}=vm.runInContext(appCode+'\n({pubStoryIndex,createZipBlob});',ctx);
const meta={title:'QA Waterways',author:'DAMPY',subtitle:'Test book',description:'Review fixture only.',keywords:['ancient canals']};
const inputs={manuscript:'# First\n\nThis is a synthetic manuscript.\n',references:'1 | Test archive | https://example.com/test',aplus:'Sample alt-text copy'};
const ready={plates:[{}]}, review={status:'FILES_ASSEMBLED_MANUAL_KDP_REVIEW_REQUIRED',print:{pdfPages:78},kindle:{kdpSelect:'NOT_REQUESTED'}};
const media=[{module:1,layout:'test',file:'fixture.jpg',width:600,height:600,alt:'Synthetic test image',bytes:4,data:new Uint8Array([255,216,255,217])}];
const names=['01_KINDLE/Book.epub','01_KINDLE/Front_Cover.jpg',
  '02_PAPERBACK/Interior_6x9_No_Bleed.pdf','02_PAPERBACK/Cover_Full_Wrap.pdf',
  '03_HARDCOVER/Interior_6x9_No_Bleed.pdf','03_HARDCOVER/Cover_Full_Wrap.pdf',
  '04_A_PLUS/Copy.txt',
  '05_METADATA/Book_Metadata.json','05_METADATA/KDP_Description.html','05_METADATA/Bibliography.json',
  '05_METADATA/Illustration_Credits.json','PACKAGE_REVIEW.json'];
const fixture=()=>names.map(name=>({name,data:'QA fixture, not publication content: '+name}));
const files=fixture();
const manifest=await pubStoryIndex(inputs,meta,ready,review,media,files);
assert.equal(manifest.amazonSubmitted,false);
assert.equal(manifest.title,meta.title);
const [{data,...details}]=media;
assert.deepEqual(files.find(x=>x.name==='04_A_PLUS/fixture.jpg').data,data);
assert.deepEqual(JSON.parse(files.find(x=>x.name==='04_A_PLUS/Image_Specs_and_Alt_Text.json').data),[details]);
for(const broken of [{data:undefined},{bytes:1},{alt:'  '}]){
  await assert.rejects(pubStoryIndex(inputs,meta,ready,review,[{...media[0],...broken}],fixture()),/Incomplete A\+ artwork/);
}
await assert.rejects(pubStoryIndex(inputs,meta,ready,review,[...media,...media],fixture()),/Unsafe duplicate path/);
assert.equal(manifest.entries.length,files.length);
const guide='07_LAUNCH/Revenue_Audit_30_60_Days.md';
const sheet='07_LAUNCH/Revenue_Audit_Tracker.csv';
for(const name of [guide,sheet]) assert(manifest.entries.some(x=>x.path===name&&x.sha256.length===64));
assert.match(files.find(x=>x.name===guide).data,/Book: QA Waterways/);
assert.match(files.find(x=>x.name===sheet).data,/Day 60/);
await assert.rejects(pubStoryIndex(inputs,meta,ready,review,media,fixture().slice(1)),/missing/);
await assert.rejects(pubStoryIndex(inputs,meta,ready,review,media,[...fixture(),{name:'../bad',data:'synthetic'}]),/Unsafe duplicate path/);
await assert.rejects(pubStoryIndex(inputs,meta,ready,review,media,[...fixture(),{name:names[0],data:'duplicate'}]),/Unsafe duplicate path/);
for(const name of ['..\\outside.txt','C:/outside.txt','folder/AUX.txt','folder/name.','01_kindLe/Book.EPUB']){
  await assert.rejects(pubStoryIndex(inputs,meta,ready,review,media,[...fixture(),{name,data:'unsafe fixture'}]),/Unsafe duplicate path/);
}
await assert.rejects(pubStoryIndex(inputs,meta,ready,review,media,fixture().map(x=>x.name===names[0]?{...x,data:''}:x)),/Empty required file/);
files.push({name:'00_START_HERE/FILE_MANIFEST.json',data:JSON.stringify(manifest,null,2)});
const zip=createZipBlob(files);
assert.equal(zip.type,'application/zip');
if(process.argv[2])writeFileSync(process.argv[2],new Uint8Array(await zip.arrayBuffer()));
console.log('Review assembly passed: audit and tracker present, file manifest populated, missing/duplicate/empty/unsafe paths rejected.');
