// Two "devices" using the demo page: a Windows browser with main's storage format, and the
// Android app with PR #21's IndexedDB draft. Each device keeps its storage across page reloads,
// so an app closed part way through can be simulated.
// Needs: npm i --no-save jsdom@26 fake-indexeddb@6, then run from the repository root:
//   node sync-prototype/test/two-devices.jsdom.cjs
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole, ResourceLoader } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const Seal = require('../dampy-sync-seal.js');
const root = path.resolve(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; let failed = 0;
const check = (c, m) => { out.push((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const PASS = 'harbour lantern 1907';

function serve() {
  const server = http.createServer((req, res) => {
    const file = path.join(root, path.normalize(new URL(req.url, 'http://x').pathname.replace(/^\/sync-prototype\//, '/')));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html' : 'text/javascript' }); res.end(b); });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}
async function until(fn, ms = 8000) { const t = Date.now() + ms; while (Date.now() < t) { if (await fn()) return true; await wait(50); } return false; }

// One device: its IndexedDB and localStorage survive a page reload, like an app restart.
function device(url, ua) {
  const idb = new IDBFactory();
  let stored = {};
  let page = null;
  async function open() {
    const html = await (await fetch(url)).text();
    const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', (e) => { if (!/navigation/.test(e.message)) errors.push(e.message); });
    const blobs = [];
    const dom = new JSDOM(html, { url, runScripts: 'dangerously', resources: new ResourceLoader({ userAgent: ua }), virtualConsole: vc, beforeParse(w) {
      w.indexedDB = idb; w.IDBKeyRange = IDBKeyRange;
      for (const [k, v] of Object.entries(stored)) w.localStorage.setItem(k, v);
      Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
      w.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
      w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder;
      // Real browsers store Blobs in IndexedDB; jsdom's Blob can't be cloned by fake-indexeddb, so use Node's.
      w.Blob = globalThis.Blob; w.File = globalThis.File;
      w.FileReader = class { readAsDataURL(b) { b.arrayBuffer().then((buf) => { this.result = 'data:' + b.type + ';base64,' + Buffer.from(buf).toString('base64'); this.onload && this.onload(); }, (e) => { this.error = e; this.onerror && this.onerror(); }); }
        readAsText(b) { b.text().then((s) => { this.result = s; this.onload && this.onload(); }); } };
    } });
    const w = dom.window; await new Promise((r) => w.addEventListener('load', r));
    await until(() => w.document.getElementById('deviceName').value || /cannot start/.test(w.document.getElementById('status').textContent));
    page = { w, d: w.document, errors, blobs };
    return page;
  }
  function close() {
    const w = page.w; stored = {};
    for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); stored[k] = w.localStorage.getItem(k); }
    w.close();
  }
  return { open, close };
}
const text = (blob) => blob.text();
function idbGet(w) { return new Promise((res, rej) => { const q = w.indexedDB.open('dampy_publishing_draft', 1); q.onupgradeneeded = () => q.result.createObjectStore('drafts'); q.onsuccess = () => { const d = q.result; const g = d.transaction('drafts', 'readonly').objectStore('drafts').get('current'); g.onsuccess = () => { d.close(); res(g.result); }; g.onerror = () => rej(g.error); }; }); }
function idbPut(w, v) { return new Promise((res, rej) => { const q = w.indexedDB.open('dampy_publishing_draft', 1); q.onupgradeneeded = () => q.result.createObjectStore('drafts'); q.onsuccess = () => { const d = q.result; const tx = d.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put(v, 'current'); tx.oncomplete = () => { d.close(); res(); }; tx.onerror = () => rej(tx.error); }; }); }
function privateDump(w) { return new Promise((res) => { const q = w.indexedDB.open('dampy_sync_private', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => { const d = q.result; const g = d.transaction('kv').objectStore('kv').getAll(); g.onsuccess = () => { d.close(); res(g.result); }; }; }); }
async function pickFile(p, content, name = 'sync.dampysync') {
  const input = p.d.getElementById('importFile');
  Object.defineProperty(input, 'files', { value: [new File([content], name)], configurable: true });
  input.dispatchEvent(new p.w.Event('change'));
}
const status = (p) => p.d.getElementById('status').textContent;
const previewShown = (p) => !p.d.getElementById('planBox').classList.contains('hidden');
const setPass = (p, v = PASS) => { p.d.getElementById('passphrase').value = v; };
const pickPeer = (p) => { const sel = p.d.getElementById('peer'); sel.value = sel.options[sel.options.length - 1].value; return sel.options.length; };

(async () => {
  const server = await serve();
  const url = 'http://127.0.0.1:' + server.address().port + '/sync-prototype/index.html';
  const PC = device(url, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131');
  const PHONE = device(url, 'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile');
  let pc = await PC.open();
  const phone = await PHONE.open();
  const cover = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-cover-bytes').toString('base64');
  const aplus = 'data:image/png;base64,' + Buffer.from('fake-png-aplus').toString('base64');
  pc.w.localStorage.setItem('dampy_kdp_studio_v1', JSON.stringify({ pkg: { title: 'Atlas of Tides' }, sim: { ebookPrice: 6.99 }, sources: [{ id: 'src-1', title: 'Ship log' }, { id: 'custom 2', title: 'Museum page' }], checklist: { 'chk-1': true }, activeWeekNumber: 2 }));
  pc.w.localStorage.setItem('dampy_pub_inputs', JSON.stringify({ manuscript: 'Chapter 1\n\nThe harbour at night.', references: '1 | Log, 1715 | https://example.org/log', cover, aplusAssets: [{ name: 'a.png', data: aplus, module: '1', alt: 'map', layout: '' }] }));
  pc.w.localStorage.setItem('dampy_launch_shortlist_v1', JSON.stringify({ market: 'US' }));
  check(pc.d.getElementById('deviceName').value === 'Windows PC' && phone.d.getElementById('deviceName').value === 'Android phone', 'page names each device');

  // Encryption: a short passphrase is refused; a good one produces a file with no readable text.
  setPass(pc, 'short');
  pc.d.getElementById('exportBtn').click();
  await until(() => /at least 10/.test(status(pc)));
  check(/at least 10/.test(status(pc)) && pc.blobs.length === 0, 'a passphrase under 10 characters is refused');
  setPass(pc);
  pc.d.getElementById('exportBtn').click();
  await until(() => pc.blobs.length === 1);
  const file1 = await text(pc.blobs[0]);
  check(!/harbour|Atlas of Tides|Ship log/.test(file1) && JSON.parse(file1).kdf.iterations === 600000, 'the sync file is encrypted (no title, text or source names readable; PBKDF2 600,000)');
  const kept1 = await privateDump(pc.w);
  check(pc.w.localStorage.getItem('dampy_sync_journal_v1') === null && kept1.length >= 2 && !JSON.stringify(kept1.filter((v) => v && v.format)).includes('harbour'),
    'the sync journal is kept encrypted, not as plain text in localStorage');

  // A wrong passphrase and a half-copied file are refused, and nothing changes.
  setPass(phone, 'harbour lantern 1908');
  await pickFile(phone, file1);
  await until(() => /Wrong passphrase/.test(status(phone)));
  check(/Wrong passphrase/.test(status(phone)) && !previewShown(phone), 'a wrong passphrase is refused before any preview');
  setPass(phone);
  await pickFile(phone, file1.slice(0, Math.floor(file1.length / 2)));
  await until(() => /incomplete/.test(status(phone)));
  check(/incomplete/.test(status(phone)), 'a half-copied file is reported as incomplete');
  check(!(await idbGet(phone.w)), 'nothing was written by the refused files');

  // The phone imports the whole file.
  await pickFile(phone, file1);
  await until(() => previewShown(phone));
  check(/From Windows PC: \d+ change/.test(phone.d.getElementById('planSummary').textContent), 'phone shows a preview before applying');
  phone.d.getElementById('applyBtn').click();
  await until(() => /Applied/.test(status(phone)));
  const draft = await idbGet(phone.w);
  check(draft && draft.manuscript === 'Chapter 1\n\nThe harbour at night.', "manuscript stored in the phone app's IndexedDB draft");
  check(draft && draft.cover instanceof Blob && draft.cover.type === 'image/jpeg' && await text(draft.cover) === 'fake-jpeg-cover-bytes', 'cover arrives as an image Blob with the same bytes');
  check(draft && draft.aplusAssets.length === 1 && draft.aplusAssets[0].alt === 'map' && draft.aplusAssets[0].blob.type === 'image/png', 'A+ image and its details arrive');
  const studio = JSON.parse(phone.w.localStorage.getItem('dampy_kdp_studio_v1'));
  check(studio.pkg.title === 'Atlas of Tides' && studio.sources.map((s) => s.id).join() === 'src-1,custom 2' && studio.activeWeekNumber === 2, 'book plan, sources (in order) and settings arrive');

  // Both devices change the same paragraph while apart, and both write a file before either imports.
  await idbPut(phone.w, { ...draft, manuscript: 'Chapter 1\n\nThe harbour at dawn (phone).' });
  const legacy = JSON.parse(pc.w.localStorage.getItem('dampy_pub_inputs'));
  pc.w.localStorage.setItem('dampy_pub_inputs', JSON.stringify({ ...legacy, manuscript: 'Chapter 1\n\nThe harbour at dusk (PC).' }));
  check(pickPeer(phone) === 2, 'phone offers "only what changed" for the PC');
  phone.d.getElementById('exportBtn').click(); await until(() => phone.blobs.length === 1);
  const fromPhone = await text(phone.blobs[0]);
  const inner = JSON.parse(Seal.text(await Seal.open(JSON.parse(fromPhone), PASS)));
  check(Object.keys(inner.records).join() === 'draft/manuscript', 'reply file carries only the edited manuscript');
  pc.d.getElementById('peer').value = '';
  pc.d.getElementById('exportBtn').click(); await until(() => pc.blobs.length === 2);
  const fromPc = await text(pc.blobs[1]);

  // The PC imports, and the app stops after writing the workspace but before the journal.
  await pickFile(pc, fromPhone);
  await until(() => previewShown(pc));
  check(/1 change/.test(pc.d.getElementById('planSummary').textContent), 'PC preview lists the conflicting manuscript');
  const store = pc.w.DampySyncBrowser.privateStore, realPut = store.put;
  store.put = async (k, v) => { if (k === 'journal') throw new Error('app stopped'); return realPut(k, v); };
  pc.d.getElementById('applyBtn').click();
  await until(() => /Not applied/.test(status(pc)));
  check(/Not applied: app stopped/.test(status(pc)), 'the stopped import is reported');
  PC.close();
  pc = await PC.open();
  await until(() => /interrupted last time has been completed/.test(status(pc)));
  check(/interrupted last time has been completed/.test(status(pc)), 'on the next start the interrupted import is completed');
  check(/at (dawn|dusk)/.test(JSON.parse(pc.w.localStorage.getItem('dampy_pub_inputs')).manuscript), 'PC keeps one version as the manuscript');

  // The phone imports the PC's earlier full file; then one more round each way.
  await pickFile(phone, fromPc);
  await until(() => previewShown(phone));
  phone.d.getElementById('applyBtn').click(); await until(() => /Applied/.test(status(phone)));
  setPass(pc);
  pickPeer(pc); pc.d.getElementById('exportBtn').click(); await until(() => pc.blobs.length === 1);
  phone.d.getElementById('status').textContent = '';
  await pickFile(phone, await text(pc.blobs[0]));
  await until(() => previewShown(phone));
  phone.d.getElementById('applyBtn').click(); await until(() => /Applied/.test(status(phone)));
  phone.d.getElementById('exportBtn').click(); await until(() => phone.blobs.length === 2);
  await pickFile(pc, await text(phone.blobs[1]));
  await until(() => previewShown(pc));
  pc.d.getElementById('applyBtn').click(); await until(() => /Applied/.test(status(pc)));

  const finalPc = JSON.parse(pc.w.localStorage.getItem('dampy_pub_inputs')).manuscript;
  const finalPhone = (await idbGet(phone.w)).manuscript;
  check(finalPc === finalPhone, 'both devices end with the same manuscript');
  const S = pc.w.DampySync, B = pc.w.DampySyncBrowser;
  const pcWorkspace = JSON.stringify((await B.readWorkspace(S)).workspace);
  check(/at dawn \(phone\)/.test(pcWorkspace) && /at dusk \(PC\)/.test(pcWorkspace), 'both conflicting versions are still on the PC (manuscript + conflict copy)');
  const phoneWorkspace = JSON.stringify((await phone.w.DampySyncBrowser.readWorkspace(phone.w.DampySync)).workspace);
  check(/at dawn \(phone\)/.test(phoneWorkspace) && /at dusk \(PC\)/.test(phoneWorkspace), 'and on the phone');
  await until(() => /Text: manuscript/.test(pc.d.getElementById('conflictRows').textContent));
  check(/Text: manuscript \(version from /.test(pc.d.getElementById('conflictRows').textContent), 'the PC page lists the conflict copy so it can be saved or removed');
  check(pc.errors.length + phone.errors.length === 0, 'no script errors' + (pc.errors.concat(phone.errors).length ? ': ' + pc.errors.concat(phone.errors).join(' | ') : ''));
  server.close();
  console.log(out.join('\n'));
  console.log(failed ? `RESULT: ${failed} check(s) failed` : 'RESULT: OK');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(out.join('\n') + '\nERROR ' + e.stack); process.exit(1); });
