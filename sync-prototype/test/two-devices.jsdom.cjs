// Needs: npm i --no-save jsdom@26 fake-indexeddb@6, then serve the repo (npx http-server -p 8768 .)
// and run: node sync-prototype/test/two-devices.jsdom.cjs http://127.0.0.1:8768/sync-prototype/index.html
// Two "devices": a Windows browser with main's storage format, and the Android app with PR #21's IndexedDB draft.
const { JSDOM, VirtualConsole, ResourceLoader } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const url = process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; const check = (c, m) => out.push((c ? 'ok   ' : 'FAIL ') + m);
async function device(ua) {
  const html = await (await fetch(url)).text();
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', (e) => { if (!/navigation/.test(e.message)) errors.push(e.message); });
  const blobs = [];
  const dom = new JSDOM(html, { url, runScripts: 'dangerously', resources: new ResourceLoader({ userAgent: ua }), virtualConsole: vc, beforeParse(w) {
    w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange;
    Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
    w.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
    w.TextEncoder = TextEncoder;
    // Real browsers store Blobs in IndexedDB; jsdom's Blob can't be cloned by fake-indexeddb, so use Node's.
    w.Blob = globalThis.Blob; w.File = globalThis.File;
    w.FileReader = class { readAsDataURL(b) { b.arrayBuffer().then((buf) => { this.result = 'data:' + b.type + ';base64,' + Buffer.from(buf).toString('base64'); this.onload && this.onload(); }, (e) => { this.error = e; this.onerror && this.onerror(); }); }
      readAsText(b) { b.text().then((s) => { this.result = s; this.onload && this.onload(); }); } };
  } });
  const w = dom.window; await new Promise((r) => w.addEventListener('load', r)); await wait(200);
  return { w, errors, blobs };
}
const text = (w, blob) => new Promise((r) => { const f = new w.FileReader(); f.onload = () => r(f.result); f.readAsText(blob); });
function idbGet(w) { return new Promise((res, rej) => { const q = w.indexedDB.open('dampy_publishing_draft', 1); q.onupgradeneeded = () => q.result.createObjectStore('drafts'); q.onsuccess = () => { const d = q.result; const g = d.transaction('drafts', 'readonly').objectStore('drafts').get('current'); g.onsuccess = () => { d.close(); res(g.result); }; g.onerror = () => rej(g.error); }; }); }
function idbPut(w, v) { return new Promise((res, rej) => { const q = w.indexedDB.open('dampy_publishing_draft', 1); q.onupgradeneeded = () => q.result.createObjectStore('drafts'); q.onsuccess = () => { const d = q.result; const tx = d.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put(v, 'current'); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error); }; }); }

(async () => {
  const pc = await device('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131');
  const phone = await device('Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile');
  const cover = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-cover-bytes').toString('base64');
  const aplus = 'data:image/png;base64,' + Buffer.from('fake-png-aplus').toString('base64');
  pc.w.localStorage.setItem('dampy_kdp_studio_v1', JSON.stringify({ pkg: { title: 'Atlas of Tides' }, sim: { ebookPrice: 6.99 }, sources: [{ id: 'src-1', title: 'Ship log' }, { id: 'custom 2', title: 'Museum page' }], checklist: { 'chk-1': true }, activeWeekNumber: 2 }));
  pc.w.localStorage.setItem('dampy_pub_inputs', JSON.stringify({ manuscript: 'Chapter 1\n\nThe harbour.', references: '1 | Log, 1715 | https://example.org/log', cover, aplusAssets: [{ name: 'a.png', data: aplus, module: '1', alt: 'map', layout: '' }] }));
  pc.w.localStorage.setItem('dampy_launch_shortlist_v1', JSON.stringify({ market: 'US' }));
  check(pc.w.document.getElementById('deviceName').value === 'Windows PC' && phone.w.document.getElementById('deviceName').value === 'Android phone', 'page names each device');

  // PC: click "Create sync file"
  pc.w.document.getElementById('exportBtn').click(); await wait(500);
  check(pc.blobs.length === 1, 'PC created a sync file');
  const file1 = await text(pc.w, pc.blobs[0]);
  // Phone: import it through the page
  const input = phone.w.document.getElementById('importFile');
  Object.defineProperty(input, 'files', { value: [new File([file1], 'sync.json')], configurable: true });
  input.dispatchEvent(new phone.w.Event('change')); await wait(500);
  const summary = phone.w.document.getElementById('planSummary').textContent;
  check(/From Windows PC: \d+ change/.test(summary), 'phone shows a preview before applying: ' + summary);
  phone.w.document.getElementById('applyBtn').click(); await wait(500);
  check(/Applied/.test(phone.w.document.getElementById('status').textContent), 'phone applied the changes');
  const draft = await idbGet(phone.w);
  check(draft && draft.manuscript === 'Chapter 1\n\nThe harbour.', 'manuscript stored in the phone app\'s IndexedDB draft');
  check(draft && draft.cover instanceof phone.w.Blob && draft.cover.type === 'image/jpeg' && await text(phone.w, draft.cover) === 'fake-jpeg-cover-bytes', 'cover arrives as an image Blob with the same bytes');
  check(draft && draft.aplusAssets.length === 1 && draft.aplusAssets[0].alt === 'map' && draft.aplusAssets[0].blob.type === 'image/png', 'A+ image and its details arrive');
  const studio = JSON.parse(phone.w.localStorage.getItem('dampy_kdp_studio_v1'));
  check(studio.pkg.title === 'Atlas of Tides' && studio.sources.map((s) => s.id).join() === 'src-1,custom 2' && studio.activeWeekNumber === 2, 'book plan, sources (in order) and settings arrive');
  check(phone.w.localStorage.getItem('dampy_launch_shortlist_v1') !== null, 'research shortlist arrives');

  // Phone edits the manuscript in the app (PR #21 format) and sends changes back.
  await idbPut(phone.w, { ...draft, manuscript: 'Chapter 1\n\nThe harbour.\n\nWritten on the phone.' });
  const sel = phone.w.document.getElementById('peer');
  check(sel.options.length === 2, 'phone now offers "only what changed" for the PC');
  sel.value = sel.options[1].value;
  phone.w.document.getElementById('exportBtn').click(); await wait(500);
  const file2 = JSON.parse(await text(phone.w, phone.blobs[0]));
  check(Object.keys(file2.records).join() === 'draft/manuscript', 'reply file carries only the edited manuscript (' + Object.keys(file2.records).length + ' item)');
  const input2 = pc.w.document.getElementById('importFile');
  Object.defineProperty(input2, 'files', { value: [new File([JSON.stringify(file2)], 'sync.json')], configurable: true });
  input2.dispatchEvent(new pc.w.Event('change')); await wait(500);
  pc.w.document.getElementById('applyBtn').click(); await wait(500);
  const pcDraft = JSON.parse(pc.w.localStorage.getItem('dampy_pub_inputs'));
  check(/Written on the phone/.test(pcDraft.manuscript) && pcDraft.cover === cover, 'PC (localStorage format) gets the phone edit and keeps its cover');
  check(pc.errors.length + phone.errors.length === 0, 'no script errors' + (pc.errors.concat(phone.errors).length ? ': ' + pc.errors.concat(phone.errors).join(' | ') : ''));
  console.log(out.join('\n')); process.exit(0);
})().catch((e) => { console.log(out.join('\n') + '\nERROR ' + e.stack); process.exit(1); });
