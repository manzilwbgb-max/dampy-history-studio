// Tests for restoring work from DAMPY 1.1.0 (the public debug-signed APKs, versionCode 2), which
// no later build can update in place. The files are made by the 1.1.0 page itself (its own
// "Generate Complete KDP ZIP" and "Export .JSON Spec" code, from commit 0eb0b74), then read back
// by this version's page. All book content is invented for the test.
//   node legacy-restore.cjs <1.1.0 index.html> [page under test, default ../../index.html]
// jsdom has no canvas, so the 1.1.0 cover renderings are replaced by a fixed tiny JPEG; those
// renderings are not restored anyway (they carry the title drawn over a darkened cover).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { JSDOM, VirtualConsole } = require('jsdom');

const legacyPage = path.resolve(process.argv[2] || '');
const pageFile = path.resolve(process.argv[3] || path.join(__dirname, '../../index.html'));
const assetRoot = path.resolve(__dirname, '../..');
if (!fs.existsSync(legacyPage)) { console.error('Give the 1.1.0 index.html as the first argument.'); process.exit(2); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Tiny but real images: a 1x1 JPEG, a 2x2 PNG and a GIF (which 1.1.0 accepted and this version does not).
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
function png() {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (~c) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const raw = Buffer.from([0, 200, 30, 30, 30, 200, 30, 0, 30, 30, 200, 250, 250, 250]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png();
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
const dataUrl = (type, b) => 'data:' + type + ';base64,' + b.toString('base64');

// Invented test book. Single blank lines between paragraphs, a line break inside one, XML
// special characters and Bengali text, all of which 1.1.0 writes into its EPUB.
const MANUSCRIPT = 'Chapter 1: The Lantern Ferry\n\nThe ferry left at dawn & the river was "quiet" <for once>.\nA second line in the same paragraph.\n\nনদীর ধারে একটি ছোট গ্রাম।\n\nChapter 2: Salt Roads\n\nTraders crossed the marsh at low tide.';
const APLUS = 'Module 1: The ferry route.\nModule 2: The salt roads.';
const PLAN = { title: 'The Lantern Ferry (test book)', subtitle: 'An invented history', author: 'Test Author', chapters: [['The Lantern Ferry', 'Dawn crossing'], ['Salt Roads', 'Marsh trade']], keywords: ['ferry', 'river trade'], categories: ['History / Test'] };

function serve(page) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = url.pathname === '/' || url.pathname === '/index.html' ? page : path.join(assetRoot, path.normalize(url.pathname));
    if (!file.startsWith(assetRoot) && file !== page) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function fakeCanvas(w) {
  const make = () => new Proxy({}, {
    get(t, p) {
      if (p in t) return t[p];
      if (p === 'measureText') return (s) => ({ width: String(s).length * 10 });
      if (p === 'createLinearGradient') return () => ({ addColorStop() {} });
      return () => undefined;
    },
    set(t, p, v) { t[p] = v; return true; }
  });
  w.HTMLCanvasElement.prototype.getContext = function () { return make(); };
  w.HTMLCanvasElement.prototype.toDataURL = () => dataUrl('image/jpeg', JPEG);
}

// One "device": IndexedDB and localStorage survive page reloads, like an app restart.
function device(base, page) {
  const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
  const indexedDB = new IDBFactory();
  let stored = {};
  async function open() {
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => { if (!/Not implemented|canvas|getContext|Could not load|Chart/i.test(String(e.message))) errors.push(String(e.message)); });
    const dom = new JSDOM(fs.readFileSync(page, 'utf8'), {
      url: base + '/index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        w.indexedDB = indexedDB; w.IDBKeyRange = IDBKeyRange;
        for (const [k, v] of Object.entries(stored)) w.localStorage.setItem(k, v);
        const realFetch = globalThis.fetch;
        w.fetch = (u, o) => String(u).startsWith(base) ? realFetch(u, o) : Promise.reject(new Error('offline'));
        w.scrollTo = () => {};
        w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {} });
        fakeCanvas(w);
        // jsdom has no TextEncoder/TextDecoder in the page; give it ones that return the page's own Uint8Array.
        if (!w.TextEncoder) w.TextEncoder = class { encode(str) { const b = Buffer.from(String(str), 'utf8'); const u = new w.Uint8Array(b.length); u.set(b); return u; } };
        if (!w.TextDecoder) w.TextDecoder = class { decode(v) { if (!v) return ''; const u = v.buffer ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v); return u.toString('utf8'); } };
        // fake-indexeddb can only store Blobs that Node can clone, and jsdom's own Blob is not one, so
        // the page gets Node's Blob (as a browser's IndexedDB stores its own). jsdom's FileReader
        // reads only jsdom Blobs, so Node Blobs are copied into one first. jsdom's File (from the
        // file picker) keeps working and gains arrayBuffer() and text(), which Android WebView has.
        const JsdomBlob = w.Blob;
        const read = (blob, how) => new Promise((ok, no) => { const r = new w.FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r[how](blob); });
        if (!JsdomBlob.prototype.arrayBuffer) JsdomBlob.prototype.arrayBuffer = function () { return read(this, 'readAsArrayBuffer'); };
        if (!JsdomBlob.prototype.text) JsdomBlob.prototype.text = function () { return read(this, 'readAsText'); };
        for (const how of ['readAsDataURL', 'readAsArrayBuffer', 'readAsText']) {
          const orig = w.FileReader.prototype[how];
          w.FileReader.prototype[how] = function (blob, ...rest) {
            if (blob instanceof JsdomBlob || !blob || typeof blob.arrayBuffer !== 'function') return orig.call(this, blob, ...rest);
            blob.arrayBuffer().then((buf) => orig.call(this, new JsdomBlob([new w.Uint8Array(buf)], { type: blob.type }), ...rest));
          };
        }
        w.Blob = globalThis.Blob;
      }
    });
    const w = dom.window;
    await new Promise((r) => w.addEventListener('load', r));
    for (let i = 0; i < 80 && w.document.getElementById('publishing-production-studio')?.inert; i++) await wait(100);
    for (let i = 0; i < 50 && !w.DampyLegacyRestore && page === pageFile; i++) await wait(100);
    await wait(300);
    const close = () => { stored = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); stored[k] = w.localStorage.getItem(k); } w.close(); };
    return { w, d: w.document, errors, close };
  }
  function idb(key) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('dampy_publishing_draft', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('drafts');
      req.onsuccess = () => { const db = req.result; const g = db.transaction('drafts', 'readonly').objectStore('drafts').get(key); g.onsuccess = () => { db.close(); resolve(g.result || null); }; g.onerror = () => reject(g.error); };
      req.onerror = () => reject(req.error);
    });
  }
  return { open, readDraft: () => idb('current'), readStash: () => idb('before-restore') };
}

function type(w, el, value) { el.value = value; el.dispatchEvent(new w.Event('input', { bubbles: true })); }
async function blobBytes(w, blob) { return Buffer.from(await blob.arrayBuffer()); }

// Runs the 1.1.0 page and captures what its two export buttons write.
async function makeLegacyExports(base, route = PNG) {
  const dev = device(base, legacyPage);
  const { w, d, close } = await dev.open();
  const out = {};
  w.eval('window.__saved={}; saveBlob=(blob,name,done)=>{window.__saved[name]=blob; if(done)done();}; downloadFile=(name,content,mime)=>{window.__saved[name]=new Blob([content],{type:mime});};');
  w.eval('Object.assign(state.pkg,' + JSON.stringify(PLAN) + '); state.sources.push({id:"src-test",title:"Invented ferry ledger",url:"https://example.org/ledger",category:"Archive",chapter:"Chapter 1",note:"Test source",included:true,custom:true}); state.sim.ebookPrice=4.99;');
  type(w, d.getElementById('pubManuscript'), MANUSCRIPT);
  type(w, d.getElementById('pubAplusCopy'), APLUS);
  type(w, d.getElementById('pubPageCount'), '180');
  type(w, d.getElementById('pubPlateTarget'), '48');
  type(w, d.getElementById('pubHcWidth'), '13.250');
  type(w, d.getElementById('pubHcHeight'), '10.125');
  w.eval('pubAplusAssets=' + JSON.stringify([
    { name: 'ferry route.png', data: dataUrl('image/png', route) },
    { name: 'salt-map.jpg', data: dataUrl('image/jpeg', JPEG) },
    { name: 'spinner.gif', data: dataUrl('image/gif', GIF) }
  ]) + ';');
  d.getElementById('pubGenerateZip').click();
  for (let i = 0; i < 100 && !Object.keys(w.__saved).some((n) => n.endsWith('.zip')); i++) await wait(100);
  d.getElementById('downloadJsonBtn').click();
  await wait(200);
  for (const [name, blob] of Object.entries(w.__saved)) out[name] = await blobBytes(w, blob);
  const status = d.getElementById('pubStatus').textContent;
  close();
  const zipName = Object.keys(out).find((n) => n.endsWith('-complete-kdp-publishing-package.zip'));
  const jsonName = Object.keys(out).find((n) => n.endsWith('-spec.json'));
  if (!zipName) throw Error('1.1.0 did not produce its Complete KDP ZIP (status: ' + status + ')');
  if (!jsonName) throw Error('1.1.0 did not produce its .JSON Spec');
  return { zip: out[zipName], zipName, json: out[jsonName], jsonName };
}

async function choose(w, d, files) {
  const input = d.getElementById('pubLegacyFiles');
  Object.defineProperty(input, 'files', { configurable: true, value: files.map(([name, bytes, type]) => new w.File([bytes], name, { type })) });
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
  for (let i = 0; i < 100; i++) { await wait(100); if (!d.getElementById('pubLegacySummary').classList.contains('hidden')) break; }
  await wait(100);
  return d.getElementById('pubLegacySummary').textContent;
}
async function settle(d, done) { for (let i = 0; i < 100 && !done(); i++) await wait(100); await wait(200); }
const state = (w) => JSON.parse(w.eval('JSON.stringify({pkg:state.pkg,sources:state.sources,sim:state.sim})'));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
let legacy, legacyBase;

test('1.1.0 exports restore in full: manuscript, A+ copy and images, target, hardcover size, plan', async (base) => {
  const dev = device(base, pageFile);
  let s = await dev.open();
  const summary = await choose(s.w, s.d, [[legacy.zipName, legacy.zip, 'application/zip'], [legacy.jsonName, legacy.json, 'application/json']]);
  for (const want of ['Manuscript:', 'A+ images: 2', 'Illustration target: 48', 'Hardcover size: 13.250 × 10.125 in', 'The original cover picture is not in this file', '"spinner.gif" is not a JPG or PNG', 'Checklist ticks and weekly progress are not in this file'])
    if (!summary.includes(want)) throw Error('summary is missing "' + want + '": ' + summary);
  if (s.d.getElementById('pubManuscript').value) throw Error('the editor changed before Restore was pressed');
  s.d.getElementById('pubLegacyApply').click();
  await settle(s.d, () => /Restored and saved/.test(s.d.getElementById('pubLegacySummary').textContent));
  const v = (id) => s.d.getElementById(id).value;
  if (v('pubManuscript') !== MANUSCRIPT) throw Error('manuscript differs after restore:\n' + JSON.stringify(v('pubManuscript')));
  if (v('pubAplusCopy') !== APLUS) throw Error('A+ copy differs');
  if (v('pubPlateTarget') !== '48' || v('pubHcWidth') !== '13.250' || v('pubHcHeight') !== '10.125') throw Error('target or hardcover size differs');
  const assets = JSON.parse(s.w.eval('JSON.stringify(pubAplusAssets)'));
  if (assets.length !== 2 || assets[0].name !== 'ferry_route.png' || assets[0].data !== dataUrl('image/png', PNG) || assets[1].name !== 'salt-map.jpg' || assets[1].data !== dataUrl('image/jpeg', JPEG))
    throw Error('A+ images differ: ' + assets.map((a) => a.name).join(', '));
  const plan = state(s.w);
  for (const k of Object.keys(PLAN)) if (JSON.stringify(plan.pkg[k]) !== JSON.stringify(PLAN[k])) throw Error('plan field ' + k + ' differs');
  if (!plan.sources.some((x) => x.id === 'src-test' && x.title === 'Invented ferry ledger') || plan.sim.ebookPrice !== 4.99) throw Error('sources or revenue figures differ');
  s.close();
  // Next start of the app: everything is still there, from on-device storage.
  s = await dev.open();
  const draft = await dev.readDraft();
  if (s.d.getElementById('pubManuscript').value !== MANUSCRIPT || !draft || draft.manuscript !== MANUSCRIPT || draft.aplusAssets.length !== 2) throw Error('restore was not saved on the device: editor=' + JSON.stringify(s.d.getElementById('pubManuscript').value.slice(0, 40)) + ' draft=' + JSON.stringify(draft && {m: String(draft.manuscript).slice(0, 40), a: (draft.aplusAssets || []).length}) + ' errors=' + s.errors.join(' / ') + ' warn=' + s.d.getElementById('pubDraftWarning').textContent + ' blob=' + (draft && draft.aplusAssets[0] && Object.prototype.toString.call(draft.aplusAssets[0].blob)));
  if (state(s.w).pkg.title !== PLAN.title) throw Error('restored plan was not saved on the device');
  s.close();
});

test('legacy restore refuses a valid PNG over 64 MP before offering any replacement', async (base) => {
  // A solid, one-bit 8001 by 8000 PNG. Only its packed rows and header are needed.
  const chunk = (kind, bytes) => {
    const out = Buffer.alloc(bytes.length + 12);
    out.writeUInt32BE(bytes.length);
    out.write(kind, 4); bytes.copy(out, 8);
    out.writeUInt32BE(s.w.DampyLegacyRestore.crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  };
  const dev = device(base, pageFile);
  const s = await dev.open();
  try {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(8001); ihdr.writeUInt32BE(8000, 4); ihdr[8] = 1;
    const large = Buffer.concat([PNG.subarray(0,8), chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(Buffer.alloc(8000 * (1 + Math.ceil(8001 / 8))))), chunk('IEND', Buffer.alloc(0))]);
    const exported = await makeLegacyExports(legacyBase, large);
    const before = JSON.stringify(state(s.w));
    const text = await choose(s.w, s.d, [[exported.zipName, exported.zip, 'application/zip']]);
    if (!/Nothing was changed/.test(text) || !/pixel|dimension|megapixel/i.test(text) ||
        !s.d.getElementById('pubLegacyActions').classList.contains('hidden')) throw Error('Oversized legacy file reached preview: ' + text.slice(0,90));
    if (JSON.stringify(state(s.w)) !== before || await dev.readDraft()) throw Error('Unexpected write');
  } finally { s.close(); }
});

test('a damaged, cut-short or foreign file changes nothing', async (base) => {
  const dev = device(base, pageFile);
  const s = await dev.open();
  type(s.w, s.d.getElementById('pubManuscript'), 'Chapter 1: Current\n\nWork already in the editor.');
  s.d.getElementById('pubSaveInputs').click();
  await settle(s.d, () => false);
  const flipped = Buffer.from(legacy.zip); flipped[Math.floor(flipped.length / 2)] ^= 0xff;
  const foreign = Buffer.from(await s.w.eval('createZipBlob([{name:"notes.txt",data:"hello"}])').arrayBuffer());
  const cases = [
    ['cut short', [['package.zip', legacy.zip.subarray(0, Math.floor(legacy.zip.length * 0.6)), 'application/zip']], /cut short|damaged/],
    ['one byte changed', [['package.zip', flipped, 'application/zip']], /damaged|checksum/],
    ['another ZIP', [['other.zip', foreign, 'application/zip']], /not made by DAMPY 1\.1\.0/],
    ['not a ZIP', [['photo.zip', JPEG, 'application/zip']], /not a ZIP/],
    ['cut-short JSON', [['spec.json', legacy.json.subarray(0, 40), 'application/json']], /damaged or cut short/],
    ['another JSON', [['spec.json', Buffer.from('{"hello":1}'), 'application/json']], /not a DAMPY 1\.1\.0 spec/]
  ];
  const planBefore = JSON.stringify(state(s.w));
  for (const [label, files, message] of cases) {
    const text = await choose(s.w, s.d, files);
    if (!message.test(text) || !/Nothing was changed/.test(text)) throw Error(label + ': unexpected message: ' + text);
    if (!s.d.getElementById('pubLegacyActions').classList.contains('hidden')) throw Error(label + ': Restore was offered for a bad file');
  }
  const draft = await dev.readDraft();
  const ok = s.d.getElementById('pubManuscript').value.includes('Work already in the editor.') && draft && draft.manuscript.includes('Work already in the editor.') && JSON.stringify(state(s.w)) === planBefore;
  s.close();
  if (!ok) throw Error('a bad file changed the editor, the saved draft or the plan');
});

test('restoring over a draft asks first, keeps a copy, and Undo brings it back', async (base) => {
  const dev = device(base, pageFile);
  const s = await dev.open();
  const mine = 'Chapter 1: Mine\n\nA draft written in the new app.';
  type(s.w, s.d.getElementById('pubManuscript'), mine);
  type(s.w, s.d.getElementById('pubAplusCopy'), 'My own A+ copy.');
  s.w.eval('pubCoverDataUrl=' + JSON.stringify(dataUrl('image/png', PNG)) + ';');
  s.d.getElementById('pubSaveInputs').click();
  await settle(s.d, () => false);
  const titleBefore = state(s.w).pkg.title;
  const summary = await choose(s.w, s.d, [[legacy.zipName, legacy.zip, 'application/zip'], [legacy.jsonName, legacy.json, 'application/json']]);
  if (!/Restoring replaces the manuscript, A\+ copy and A\+ images in the editor now/.test(summary) || !/Undo restore brings it back/.test(summary)) throw Error('no warning before replacing a draft: ' + summary);
  if (s.d.getElementById('pubLegacyApply').textContent !== 'Replace current draft and restore') throw Error('the button does not say that the draft will be replaced');
  if (s.d.getElementById('pubManuscript').value !== mine || (await dev.readDraft()).manuscript !== mine) throw Error('the draft changed before confirming');
  s.d.getElementById('pubLegacyApply').click();
  await settle(s.d, () => /Restored and saved/.test(s.d.getElementById('pubLegacySummary').textContent));
  const stash = await dev.readStash();
  if (!stash || stash.fields.manuscript !== mine || !stash.cover) throw Error('the earlier draft was not kept before restoring');
  if (s.d.getElementById('pubManuscript').value !== MANUSCRIPT) throw Error('restore did not apply after confirming');
  if (s.w.eval('pubCoverDataUrl') !== dataUrl('image/png', PNG)) throw Error('restore removed the cover already in the editor');
  if (s.d.getElementById('pubLegacyUndo').classList.contains('hidden')) throw Error('Undo restore is not offered');
  s.d.getElementById('pubLegacyUndo').click();
  await settle(s.d, () => /from before the restore are back/.test(s.d.getElementById('pubLegacySummary').textContent));
  const draft = await dev.readDraft();
  const ok = s.d.getElementById('pubManuscript').value === mine && draft.manuscript === mine && draft.aplus === 'My own A+ copy.' && state(s.w).pkg.title === titleBefore && !(await dev.readStash());
  s.close();
  if (!ok) throw Error('Undo restore did not bring back the earlier draft and plan');
});

test('reader handles deflate-compressed ZIPs and refuses a wrong checksum', async () => {
  const mod = {};
  new Function('window', fs.readFileSync(path.join(assetRoot, 'vendor/dampy-legacy-restore.js'), 'utf8'))(mod);
  const R = mod.DampyLegacyRestore;
  const body = Buffer.from('compressed text '.repeat(200));
  const packed = zlib.deflateRawSync(body);
  const name = Buffer.from('a.txt');
  const crc = R.crc32(body);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(body.length, 22); lh.writeUInt16LE(name.length, 26);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(body.length, 24); ch.writeUInt16LE(name.length, 28);
  const cdOff = lh.length + name.length + packed.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(ch.length + name.length, 12); eocd.writeUInt32LE(cdOff, 16);
  const zip = Buffer.concat([lh, name, packed, ch, name, eocd]);
  const files = await R.readZip(zip);
  if (Buffer.from(files.get('a.txt')).toString() !== body.toString()) throw Error('deflated entry read back wrong');
  const bad = Buffer.from(zip); bad.writeUInt32LE((crc ^ 1) >>> 0, cdOff + 16);
  let refused = false;
  try { await R.readZip(bad); } catch (e) { refused = e instanceof R.RestoreError && /checksum/.test(e.message); }
  if (!refused) throw Error('a wrong checksum was not refused');
});

(async () => {
  const server = await serve(pageFile);
  const legacyServer = await serve(legacyPage);
  const base = 'http://127.0.0.1:' + server.address().port;
  legacyBase = 'http://127.0.0.1:' + legacyServer.address().port;
  let failed = 0;
  try {
    legacy = await makeLegacyExports(legacyBase);
    console.log('1.1.0 exported ' + legacy.zipName + ' (' + legacy.zip.length + ' bytes) and ' + legacy.jsonName + ' (' + legacy.json.length + ' bytes)');
  } catch (e) { console.log('FAIL  could not make the 1.1.0 exports :: ' + e.message); failed++; }
  if (!failed) for (const t of tests) {
    try { await t.fn(base); console.log('PASS  ' + t.name); }
    catch (e) { failed++; console.log('FAIL  ' + t.name + ' :: ' + e.message); }
  }
  server.close(); legacyServer.close();
  console.log(failed ? 'RESULT: ' + failed + ' failed' : 'RESULT: OK');
  process.exit(failed ? 1 : 0);
})();
