import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
const html=readFileSync(new URL('../../index.html',import.meta.url),'utf8');
function slice(a,b){const start=html.indexOf(a),end=html.indexOf(b,start+1);assert(start>=0&&end>start);return html.slice(start,end);}
const [, ,imagePath,epubPath]=process.argv;
const fixture=readFileSync(imagePath);
const state={pkg:{title:'Sources placement test',author:'DAMPY'}};
const scope=vm.createContext({state,crypto:webcrypto,TextEncoder,Uint8Array,Blob,ArrayBuffer,DataView,URL,
  pubPreparePrintJpeg:async()=>new Uint8Array(fixture)});
vm.runInContext([
  slice('const CRC32_TABLE', '    function dataUriToBytes('),
  html.match(/    const pubEsc = [^\n]+/)[0],
  slice('function pubSplitChapters(', '    function pubSaveLocal(')
].join('\n'),scope);
const p={manuscript:'# The Survey\n\nA synthetic chapter.\n\n# The Waterworks\n\nMore synthetic text.',
  references:'1 | Archive source | https://example.org/a\n2 | Museum source | https://example.org/b'};
const plates=[{caption:'Synthetic test plate',credit:'Fixture museum CC0'}];
const coverage=scope.pubSourceCoverage(p.manuscript,p.references);
assert(coverage.ok && coverage.label.includes('2/2'));
assert.match(scope.pubSourceCoverage(p.manuscript,p.references.split('\n')[0]).label,/1\/2.*add sources for 2/);
assert(!scope.pubSourceCoverage(p.manuscript,'0 | Not a source | http://example.org').ok);
const parts=scope.pubPrintChapters(p,true,plates);
assert.deepEqual(Array.from(parts,q=>q.title),['The Survey','The Waterworks','Sources']);
assert(parts.slice(0,-1).every(q=>!q.body.includes('https:')));
assert.match(parts.at(-1).body,/Section 1.*example\.org\/a/);
assert.match(parts.at(-1).body,/Plate 1.*Fixture museum/);
const epub=await scope.pubBuildEpub(p.manuscript,new Uint8Array(fixture),plates,p.references,true);
writeFileSync(epubPath,new Uint8Array(await epub.arrayBuffer()));
console.log('Source coverage, chapter order and print back matter passed.');
