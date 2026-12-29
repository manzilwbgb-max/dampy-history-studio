// Tests for the Lab tab (citation check, writing check, timeline) and the workspace backup on Home.
// Backup and restore can replace someone's work, so these check that restoring asks first, that a
// damaged, cut-short or foreign file changes nothing, that A+ images come back in the same order,
// that a failed write keeps the current workspace, and that Undo brings the earlier one back.
// All book content is invented for the test.
//   node lab-backup.cjs [page under test, default ../../index.html]
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { JSDOM, VirtualConsole } = require('jsdom');

const pageFile = path.resolve(process.argv[2] || path.join(__dirname, '../../index.html'));
const assetRoot = path.resolve(__dirname, '../..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
// Distinct small PNGs, one per A+ image, so their order can be told apart.
function png(seed) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (~c) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, seed * 20 % 256, seed, 255 - seed]))), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = (type, b) => 'data:' + type + ';base64,' + b.toString('base64');
const MANUSCRIPT = `Introduction

The Great Fire of London began on 2 September 1666 in a bakery on Pudding Lane. It burned for four days. It is said that the the fire destroyed 13,200 houses. Historians say the city was rebuilt quickly. TODO add map.

Chapter 1: Older times

Dinosaurs vanished 66 million years ago. Rome was founded in 753 BC, according to legend. In the 19th century, fossil hunting became popular, and in March 1858 a find was undoubtedly the greatest ever. "An open quote here.

Chapter 2: Modern era

The museum opened in 1881 with 500 people attending and a long sentence that goes on and on and on with many many clauses because the writer wanted to include every detail they could find about the building, the architect, the stone, the weather, the visitors, and the speeches.`;
const REFERENCES = `1 | Tinniswood, By Permission of Heaven, 2003, p. 4 | https://example.org/fire
2 | Bad line without url
2 | Some web page | http://insecure.example.org/x
2 | Natural History Museum, dinosaur extinction page | https://bit.ly/abc
5 | Wrong chapter, 2001 | https://example.org/y`;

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
const tests = [];
const test = (id, name, fn) => tests.push({ id, name, fn });
const ok = (c, m) => { if (!c) throw Error(m); };

// Fills device A with a workspace: text fields, cover, twelve distinct A+ images, a plan title,
// a research list and a timeline edit. Returns the backup file text and what went in.
async function makeWorkspace(dev, label) {
  const s = await dev.open();
  const { w, d } = s;
  w.eval('window.__saved=[]; saveBlob=(blob,name)=>{window.__saved.push({blob,name});};');
  type(w, d.getElementById('pubManuscript'), MANUSCRIPT + '\n\n' + label);
  type(w, d.getElementById('pubReferences'), REFERENCES);
  type(w, d.getElementById('pubStoryDescription'), 'Description ' + label);
  const sel = d.getElementById('pubEditionLayout'); if (sel && sel.options.length > 1) { sel.value = sel.options[1].value; sel.dispatchEvent(new w.Event('change', { bubbles: true })); }
  const pass = d.getElementById('pubCoverPassthrough'); if (pass) { pass.checked = true; pass.dispatchEvent(new w.Event('change', { bubbles: true })); }
  const aplus = Array.from({ length: 12 }, (_, i) => ({ name: label + '-aplus-' + String(i + 1).padStart(2, '0') + '.png', data: dataUrl('image/png', png(i + 1)), layout: i % 2 ? 'left' : 'overlay', module: String(i % 5 + 1), alt: 'Alt ' + (i + 1) }));
  w.__aplus = aplus; w.__cover = dataUrl('image/jpeg', JPEG);
  w.eval('pubCoverDataUrl=window.__cover; pubAplusAssets=window.__aplus.map(a=>({...a})); pubRenderAplus(); pubSetUnsaved(true);');
  d.getElementById('pubCoverOrigin').value = 'authentic';
  type(w, d.getElementById('pubCoverCreator'), 'Studio test ' + label);
  type(w, d.getElementById('pubCoverLicence'), 'CC BY 4.0');
  type(w, d.getElementById('pubCoverSource'), 'https://example.org/test/' + label);
  w.eval("state.pkg.title = 'The Hidden Harbour (" + label + ")'; saveState();");
  w.localStorage.setItem('dampy_launch_shortlist_v1', JSON.stringify({ market: 'US', US: [{ topic: 'Harbour ' + label }] }));
  await w.eval('pubWriteDraft()');
  return s;
}
async function exportBackup(s) {
  const { w, d } = s;
  const before = w.__saved.length;
  d.getElementById('backupExport').click(); await wait(100);
  ok(w.__saved.length === before + 1, 'Download backup made no file: ' + d.getElementById('backupStatus').textContent);
  return await w.__saved[w.__saved.length - 1].blob.text();
}
async function pickFile(s, text) {
  const { w, d } = s;
  const input = d.getElementById('backupImport');
  Object.defineProperty(input, 'files', { value: [new w.File([text], 'backup.json', { type: 'application/json' })], configurable: true });
  input.dispatchEvent(new w.Event('change')); await wait(150);
}
async function snapshot(dev, s) {
  const keys = {}; const names = []; for (let i = 0; i < s.w.localStorage.length; i++) names.push(s.w.localStorage.key(i)); for (const k of names.sort()) keys[k] = s.w.localStorage.getItem(k);
  const draft = await dev.readDraft();
  const flat = draft ? { ...draft, cover: draft.cover ? Buffer.from(await draft.cover.arrayBuffer()).toString('base64') : null, aplusAssets: await Promise.all((draft.aplusAssets || []).map(async ({ blob, ...f }) => ({ ...f, bytes: Buffer.from(await blob.arrayBuffer()).toString('base64') }))) } : null;
  return JSON.stringify({ keys, draft: flat });
}
function diff(before, after) {
  if (before === after) return '';
  const A = JSON.parse(before), B = JSON.parse(after), out = [];
  for (const k of new Set([...Object.keys(A.keys), ...Object.keys(B.keys)])) if (A.keys[k] !== B.keys[k]) out.push('storage ' + k + ' ' + String(A.keys[k]).slice(0, 80) + ' => ' + String(B.keys[k]).slice(0, 80));
  for (const k of new Set([...Object.keys(A.draft || {}), ...Object.keys(B.draft || {})])) if (JSON.stringify((A.draft || {})[k]) !== JSON.stringify((B.draft || {})[k])) out.push('draft ' + k);
  return out.join(', ') || 'draft presence';
}
async function reloadAfter(dev, s) { await wait(600); s.close(); return dev.open(); }

test('L1', 'every tab opens, and the Lab checks citations, writing and dates from the Production text', async (base) => {
  const dev = device(base, pageFile);
  const { w, d, close, errors } = await dev.open();
  const tabs = [...d.querySelectorAll('.tab-pill')].map((b) => b.dataset.tab);
  ok(tabs.includes('lab'), 'no Lab tab in ' + tabs.join(','));
  for (const t of tabs) {
    d.querySelector('.tab-pill[data-tab="' + t + '"]').click(); await wait(20);
    const id = (x) => x === 'production' ? 'publishing-production-studio' : 'view-' + x;
    ok(!d.getElementById(id(t)).classList.contains('hidden'), 'tab ' + t + ' did not open');
    ok(tabs.filter((x) => x !== t).every((x) => d.getElementById(id(x)).classList.contains('hidden')), 'tab ' + t + ' left another section open');
  }
  d.querySelector('.tab-pill[data-tab="home"]').click();
  d.querySelector('[data-dampy-go="lab"]').click(); await wait(20);
  ok(!d.getElementById('view-lab').classList.contains('hidden'), 'Home tile did not open the Lab');
  type(w, d.getElementById('pubManuscript'), MANUSCRIPT);
  type(w, d.getElementById('pubReferences'), REFERENCES);
  d.getElementById('labRunBtn').click(); await wait(30);
  const cit = d.getElementById('labCitationIssues').textContent, wri = d.getElementById('labWritingIssues').textContent;
  for (const [re, what] of [[/line 2 is not in the format/, 'bad source line'], [/line 3 needs a public https/, 'http source'], [/line 4 uses a short link/, 'short link'], [/line 5 points to section 5/, 'wrong section number'], [/has no source/, 'section without a source'], [/Vague attribution/, 'vague attribution']]) ok(re.test(cit), 'citation check missed: ' + what);
  for (const [re, what] of [[/Doubled word/, 'doubled word'], [/placeholder/, 'placeholder'], [/past 35 words/, 'long sentence'], [/Quotation marks/, 'unpaired quote'], [/Absolute claim/, 'absolute claim']]) ok(re.test(wri), 'writing check missed: ' + what);
  const dates = [...d.querySelectorAll('#labTimeline .dampy-event-date')].map((x) => x.textContent);
  ok(dates[0] === '66 million years ago' && dates[1] === '753 BC', 'timeline not oldest first: ' + dates.join(' | '));
  ok(['2 September 1666', 'March 1858', '1881', '19th century'].every((x) => dates.includes(x)), 'timeline missed a date: ' + dates.join(' | '));
  const ev = d.querySelectorAll('#labTimeline .dampy-event');
  ev[1].querySelector('input[type=checkbox]').click();
  const txt = ev[0].querySelector('input[type=text]'); txt.value = 'Dinosaurs die out'; txt.dispatchEvent(new w.Event('input', { bubbles: true }));
  w.navigator.clipboard && (w.navigator.clipboard.writeText = (t) => { w.__clip = t; return Promise.resolve(); });
  ok(/Dinosaurs die out/.test(w.localStorage.getItem('dampy_lab_timeline_v1') || ''), 'timeline edit was not kept on the device');
  close();
  ok(!errors.length, 'page errors: ' + errors.join(' / '));
});

test('B1', 'a backup restores on another device after asking first, with the twelve A+ images in the same order', async (base) => {
  const a = device(base, pageFile);
  const sa = await makeWorkspace(a, 'A');
  const text = await exportBackup(sa);
  const b = JSON.parse(text);
  ok(b.kind === 'dampy-workspace-backup' && b.version === 2, 'wrong backup header');
  ok(!('dampy_pub_inputs' in b.keys), 'backup carried the old dampy_pub_inputs copy');
  const wantNames = sa.w.__aplus.map((x) => x.name), wantData = sa.w.__aplus.map((x) => x.data);
  sa.close();
  const dev = device(base, pageFile);
  let s = await makeWorkspace(dev, 'B');
  const before = await snapshot(dev, s);
  await pickFile(s, text);
  ok(!s.d.getElementById('backupReview').classList.contains('hidden'), 'restore did not ask first');
  ok(/12 A\+ images/.test(s.d.getElementById('backupSummary').textContent), 'summary: ' + s.d.getElementById('backupSummary').textContent);
  await wait(2500);
  ok(before === await snapshot(dev, s), 'the workspace changed before Replace was pressed');
  s.w.eval('location.reload=()=>{}');
  // Unsaved typing just before Replace: autosave must not write it over the restored draft.
  type(s.w, s.d.getElementById('pubManuscript'), 'Typed just before restoring');
  s.d.getElementById('backupApply').click();
  await wait(3500);
  ok((await dev.readDraft()).manuscript === MANUSCRIPT + '\n\nA', 'autosave wrote the old editor text over the restored draft');
  s = await reloadAfter(dev, s);
  const { w, d } = s;
  ok(d.getElementById('pubManuscript').value === MANUSCRIPT + '\n\nA', 'manuscript not restored');
  ok(d.getElementById('pubStoryDescription').value === 'Description A', 'description not restored');
  ok(d.getElementById('pubCoverPassthrough')?.checked === true, 'cover passthrough not restored');
  ok(d.getElementById('pubCoverOrigin').value === 'authentic' &&
    d.getElementById('pubCoverCreator').value === 'Studio test A' &&
    d.getElementById('pubCoverLicence').value === 'CC BY 4.0' &&
    d.getElementById('pubCoverSource').value === 'https://example.org/test/A', 'cover credit missing after restore');
  const got = w.eval('pubAplusAssets.map(a=>a.name)');
  ok(JSON.stringify(Array.from(got)) === JSON.stringify(wantNames), 'A+ order changed: ' + Array.from(got).join(','));
  const gotData = Array.from(w.eval('pubAplusAssets.map(a=>a.data)'));
  ok(gotData.every((x, i) => x === wantData[i]), 'an A+ image changed');
  ok(w.eval('state.pkg.title') === 'The Hidden Harbour (A)', 'plan title not restored');
  ok(/Harbour A/.test(w.localStorage.getItem('dampy_launch_shortlist_v1') || ''), 'research list not restored');
  ok(!d.getElementById('backupUndo').classList.contains('hidden'), 'Undo is not offered');
  s.close();
});

test('B5', 'rejecting an over-limit backup also drops the previous selection', async (base) => {
  const dev = device(base, pageFile), s = await makeWorkspace(dev, 'Pending');
  try {
    const good = await exportBackup(s);
    const before = await snapshot(dev, s);
    await pickFile(s, good);
    const hidden = () => s.d.getElementById('backupReview').classList.contains('hidden');
    ok(!hidden(), 'good backup should ask first');
    const input = s.d.getElementById('backupImport');
    Object.defineProperty(input, 'files', { value: [{ size: 80 * 1024 * 1024 + 1 }], configurable: true });
    input.dispatchEvent(new s.w.Event('change'));
    ok(hidden() && !s.w.eval('dampyPendingBackup'), 'stale backup can still be restored');
    ok(before === await snapshot(dev, s), 'changed the current draft');
  } finally { s.close(); }
});

test('B6', 'an old picture check finishing late cannot reopen a refused backup', async (base) => {
  const dev = device(base, pageFile), s = await makeWorkspace(dev, 'Delayed');
  try {
    const good = await exportBackup(s), input = s.d.getElementById('backupImport');
    const select = file => {
      Object.defineProperty(input, 'files', {value: [file], configurable: true});
      input.dispatchEvent(new s.w.Event('change', {bubbles:true}));
    };
    let finish;
    const slow = new s.w.File([good], 'slow.json', {type:'application/json'});
    slow.arrayBuffer = () => new Promise(resolve => { finish = resolve; });
    select(slow);
    for (let i=0; i<100 && !finish; i++) await wait(5);
    ok(finish, 'picture preflight did not start');
    select({size: 80 * 1024 * 1024 + 1});
    const status = s.d.getElementById('backupStatus');
    ok(/larger than 80/.test(status.textContent), 'new choice was not refused');
    finish(new s.w.TextEncoder().encode(good).buffer);
    await wait(150);
    ok(!s.w.eval('dampyPendingBackup') && s.d.getElementById('backupReview').classList.contains('hidden') &&
      /larger than 80/.test(status.textContent), 'late picture preflight replaced the refusal');
    await pickFile(s, good);
    ok(s.w.eval('dampyPendingBackup'), 'next good file did not reach review');
  } finally { s.close(); }
});

test('B2', 'damaged, cut-short or foreign files are refused and change nothing', async (base) => {
  const a = device(base, pageFile);
  const sa = await makeWorkspace(a, 'A'); const text = await exportBackup(sa); sa.close();
  const good = JSON.parse(text);
  const variant = (f) => { const b = JSON.parse(text); f(b); return JSON.stringify(b); };
  const cases = [
    ['not JSON', 'hello'],
    ['cut short', text.slice(0, Math.floor(text.length * 0.6))],
    ['another kind of file', JSON.stringify({ kind: 'something-else', version: 2 })],
    ['another version', variant((b) => { b.version = 1; })],
    ['a foreign storage key', variant((b) => { b.keys.evil_key = '1'; })],
    ['the old inputs key', variant((b) => { b.keys.dampy_pub_inputs = '{}'; })],
    ['a damaged plan', variant((b) => { b.keys.dampy_kdp_studio_v1 = '{broken'; })],
    ['no draft', variant((b) => { delete b.draft; })],
    ['a damaged cover', variant((b) => { b.draft.cover = 'data:image/png;base64,@@@'; })],
    ['an A+ image without data', variant((b) => { delete b.draft.aplusAssets[5].data; })],
    ['a script instead of an image', variant((b) => { b.draft.aplusAssets[0].data = 'data:text/html;base64,PHNjcmlwdD4='; })],
    ...[[8001,8000],[16385,1],[0,12]].map(([w,h]) => ['bad cover dimensions '+w, variant(b=>{
      const raw=png(7); raw.writeUInt32BE(w,16); raw.writeUInt32BE(h,20); b.draft.cover=dataUrl('image/png',raw);
    })]),
    ['A+ dimensions', variant(b=>{const raw=png(8); raw.writeUInt32BE(15000,16); raw.writeUInt32BE(12000,20); b.draft.aplusAssets[4].data=dataUrl('image/png',raw);})],
    ['wrong A+ type', variant(b=>{b.draft.aplusAssets[5].data=dataUrl('image/png',JPEG);})],
    ['a damaged field', variant((b) => { b.draft.manuscript = 42; })],
  ];
  ok(good.draft.aplusAssets.length === 12, 'fixture');
  const dev = device(base, pageFile);
  const s = await makeWorkspace(dev, 'B');
  for (const [label, bad] of cases) {
    const before = await snapshot(dev, s);
    await pickFile(s, bad);
    const msg = s.d.getElementById('backupStatus').textContent;
    ok(s.d.getElementById('backupReview').classList.contains('hidden'), label + ': the Replace step was offered');
    ok(/Nothing was changed/.test(msg), label + ': message was "' + msg + '"');
    ok(before === await snapshot(dev, s), label + ': the workspace changed');
  }
  // Cancel after a good file changes nothing either.
  const before = await snapshot(dev, s);
  await pickFile(s, text);
  s.d.getElementById('backupCancel').click(); await wait(50);
  ok(/Nothing changed/.test(s.d.getElementById('backupStatus').textContent) && before === await snapshot(dev, s), 'Cancel changed the workspace');
  s.close();
});

test('B3', 'a restore that cannot be written keeps the current workspace', async (base) => {
  const a = device(base, pageFile);
  const sa = await makeWorkspace(a, 'A'); const text = await exportBackup(sa); sa.close();
  const dev = device(base, pageFile);
  const s = await makeWorkspace(dev, 'B');
  await wait(2500);
  const before = await snapshot(dev, s);
  await pickFile(s, text);
  // Storage fills up halfway: the research list from the backup cannot be written.
  s.w.eval("(()=>{const o=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='dampy_launch_shortlist_v1'&&String(v).includes('Harbour A'))throw new DOMException('full','QuotaExceededError');return o.call(this,k,v);};})()");
  s.w.eval('location.reload=()=>{}');
  s.d.getElementById('backupApply').click(); await wait(800);
  ok(/current workspace was kept/.test(s.d.getElementById('backupStatus').textContent), 'message: ' + s.d.getElementById('backupStatus').textContent);
  { const d2 = diff(before, await snapshot(dev, s)); ok(!d2, 'the workspace changed after a failed restore: ' + d2); }
  // Autosave still works afterwards.
  type(s.w, s.d.getElementById('pubManuscript'), 'After the failed restore');
  await wait(3000);
  ok((await dev.readDraft()).manuscript === 'After the failed restore', 'autosave stopped after a failed restore');
  s.close();
});

test('B4', 'Undo brings back the workspace that was replaced, A+ order included', async (base) => {
  const a = device(base, pageFile);
  const sa = await makeWorkspace(a, 'A'); const text = await exportBackup(sa); sa.close();
  const dev = device(base, pageFile);
  let s = await makeWorkspace(dev, 'B');
  const wantNames = s.w.__aplus.map((x) => x.name);
  await wait(2500);
  s = await reloadAfter(dev, s); // the page tidies some stored lists when it opens
  const before = await snapshot(dev, s);
  await pickFile(s, text);
  s.w.eval('location.reload=()=>{}');
  s.d.getElementById('backupApply').click();
  s = await reloadAfter(dev, s);
  ok(s.d.getElementById('pubManuscript').value.endsWith('\n\nA'), 'restore did not happen');
  s.w.eval('location.reload=()=>{}');
  s.d.getElementById('backupUndo').click();
  s = await reloadAfter(dev, s);
  ok(s.d.getElementById('pubManuscript').value === MANUSCRIPT + '\n\nB', 'Undo did not bring the manuscript back');
  ok(JSON.stringify(Array.from(s.w.eval('pubAplusAssets.map(a=>a.name)'))) === JSON.stringify(wantNames), 'Undo changed the A+ order');
  ok(s.w.eval('state.pkg.title') === 'The Hidden Harbour (B)', 'Undo did not bring the plan back');
  { const d2 = diff(before, await snapshot(dev, s)); ok(!d2, 'Undo did not restore the workspace exactly: ' + d2); }
  ok(s.d.getElementById('backupUndo').classList.contains('hidden'), 'Undo is still offered');
  s.close();
});

(async () => {
  const server = await serve(pageFile);
  const base = 'http://127.0.0.1:' + server.address().port;
  let failed = 0;
  console.log('Page under test: ' + pageFile);
  for (const t of tests) {
    let error = null;
    try { await t.fn(base); } catch (e) { error = e; }
    if (error) failed++;
    console.log(`${error ? 'FAIL' : 'PASS'}  [${t.id}] ${t.name}${error ? ' :: ' + error.message : ''}`);
  }
  server.close();
  console.log(failed ? 'RESULT: FAILED' : 'RESULT: OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
