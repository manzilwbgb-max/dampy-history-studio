// Regression tests for verified defects in the web editor's on-device storage.
// Each test names the defect it guards. Run against the current page, and against an
// older page to show that the test catches the defect:
//   node web-regressions.cjs ../../index.html            (expects every test to pass)
//   node web-regressions.cjs /tmp/old-index.html --expect-fail=D1,D2,V2
// The page is served from a local server with the repository's vendor files, in jsdom,
// with an in-memory IndexedDB. Nothing leaves the machine.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const pageFile = path.resolve(process.argv[2] || path.join(__dirname, '../../index.html'));
const assetRoot = path.resolve(__dirname, '../..');
const expectFailArg = process.argv.find((a) => a.startsWith('--expect-fail='));
const expectFail = new Set(expectFailArg ? expectFailArg.split('=')[1].split(',').filter(Boolean) : []);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/json' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let file = url.pathname === '/' || url.pathname === '/index.html' ? pageFile : path.join(assetRoot, path.normalize(url.pathname));
    if (!file.startsWith(assetRoot) && file !== pageFile) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// One "device": the same IndexedDB and localStorage survive page reloads, like an app restart.
function device(base) {
  const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
  const indexedDB = new IDBFactory();
  let stored = {};
  async function open(setup) {
    const html = fs.readFileSync(pageFile, 'utf8');
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e) => { if (!/Not implemented|canvas|getContext|Could not load/i.test(String(e.message))) errors.push(String(e.message)); });
    const dom = new JSDOM(html, {
      url: base + '/index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        w.indexedDB = indexedDB; w.IDBKeyRange = IDBKeyRange;
        for (const [k, v] of Object.entries(stored)) w.localStorage.setItem(k, v);
        const realFetch = globalThis.fetch;
        w.fetch = (u, o) => String(u).startsWith(base) ? realFetch(u, o) : Promise.reject(new Error('offline'));
        w.scrollTo = () => {};
        w.HTMLCanvasElement.prototype.getContext = () => null;
        w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {} });
        w.__bridgeDirty = [];
        w.DampyAndroid = { setUnsavedEdits: (d) => w.__bridgeDirty.push(d) };
        if (setup) setup(w);
      }
    });
    const w = dom.window;
    await new Promise((r) => w.addEventListener('load', r));
    for (let i = 0; i < 80 && w.document.getElementById('publishing-production-studio')?.inert; i++) await wait(100);
    await wait(300);
    const close = () => { stored = { ...w.localStorage }; for (const k of Object.keys(stored)) stored[k] = w.localStorage.getItem(k); w.close(); };
    return { w, d: w.document, errors, close };
  }
  function readDraft() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('dampy_publishing_draft', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('drafts');
      req.onsuccess = () => { const db = req.result; const g = db.transaction('drafts', 'readonly').objectStore('drafts').get('current'); g.onsuccess = () => { db.close(); resolve(g.result || null); }; g.onerror = () => reject(g.error); };
      req.onerror = () => reject(req.error);
    });
  }
  return { open, readDraft, indexedDB };
}

function type(w, el, value, ev = 'input') { el.value = value; el.dispatchEvent(new w.Event(ev, { bubbles: true })); }

const tests = [];
const test = (id, name, fn) => tests.push({ id, name, fn });

test('D1', 'typed text is saved within 3 s without pressing Save, and the back-guard is told', async (base) => {
  const dev = device(base);
  const { w, d, close } = await dev.open();
  type(w, d.getElementById('pubManuscript'), 'Chapter 1: Tides\n\nTyped but never saved by hand.');
  await wait(3000);
  const draft = await dev.readDraft();
  close();
  if (!draft || !/never saved by hand/.test(draft.manuscript || '')) throw Error('typed manuscript was not in the saved draft after 3 s');
  if (w.__bridgeDirty[w.__bridgeDirty.length - 1] !== false) throw Error('the Android back-guard still reports unsaved edits');
});

test('D1', 'Android onPause flush stores the newest text at once', async (base) => {
  const dev = device(base);
  const { w, d, close } = await dev.open();
  type(w, d.getElementById('pubManuscript'), 'Chapter 1: Tides\n\nLine typed just before the app was backgrounded.');
  if (typeof w.dampyFlushDraft !== 'function') { close(); throw Error('window.dampyFlushDraft is missing, so onPause cannot save'); }
  w.dampyFlushDraft();
  await wait(500);
  const draft = await dev.readDraft();
  close();
  if (!draft || !/just before the app was backgrounded/.test(draft.manuscript || '')) throw Error('flush did not store the newest text');
});

test('D1', 'an unreadable saved draft is never overwritten by autosave', async (base) => {
  const dev = device(base);
  // First session: save a real draft.
  let s = await dev.open();
  type(s.w, s.d.getElementById('pubManuscript'), 'Chapter 1: Kept\n\nThe newer draft that must survive.');
  s.d.getElementById('pubSaveInputs').click();
  await wait(800);
  s.close();
  // Second session: IndexedDB reads fail, so the page falls back and pauses saving.
  s = await dev.open((w) => {
    const realOpen = w.indexedDB.open.bind(w.indexedDB);
    let reads = 0;
    w.indexedDB = Object.create(w.indexedDB);
    w.indexedDB.open = (...a) => { if (reads++ === 0) { const r = {}; setTimeout(() => { r.error = new Error('read failure'); r.onerror && r.onerror(); }, 0); return r; } return realOpen(...a); };
  });
  const paused = !s.d.getElementById('pubDraftWarning')?.classList.contains('hidden');
  type(s.w, s.d.getElementById('pubManuscript'), 'Stale text shown after a failed read.');
  if (typeof s.w.dampyFlushDraft === 'function') s.w.dampyFlushDraft();
  await wait(3000);
  const draft = await dev.readDraft();
  s.close();
  if (!paused) throw Error('setup did not make the saved draft unreadable');
  if (!draft || !/must survive/.test(draft.manuscript || '')) throw Error('the newer saved draft was overwritten');
});

test('D2', 'edition layout, scope, plate placement map and cover passthrough survive Save and reload', async (base) => {
  const dev = device(base);
  let { w, d, close } = await dev.open();
  const layout = d.getElementById('pubEditionLayout'), scope = d.getElementById('pubEditionScope');
  const layoutValue = [...layout.options].map((o) => o.value).find((v) => v !== layout.value);
  const scopeValue = [...scope.options].map((o) => o.value).find((v) => v !== scope.value);
  type(w, layout, layoutValue, 'change');
  type(w, scope, scopeValue, 'change');
  type(w, d.getElementById('pubPlacementMap'), '[{"plateIndex":0,"chapterIndex":0,"afterParagraph":1}]');
  const box = d.getElementById('pubCoverPassthrough'); box.checked = true; box.dispatchEvent(new w.Event('change', { bubbles: true }));
  d.getElementById('pubSaveInputs').click();
  await wait(800);
  close();
  ({ w, d, close } = await dev.open());
  const lost = [];
  if (d.getElementById('pubEditionLayout').value !== layoutValue) lost.push('edition layout');
  if (d.getElementById('pubEditionScope').value !== scopeValue) lost.push('edition scope');
  if (!/plateIndex/.test(d.getElementById('pubPlacementMap').value)) lost.push('plate placement map');
  if (d.getElementById('pubCoverPassthrough').checked !== true) lost.push('cover passthrough');
  close();
  if (lost.length) throw Error('lost after reload: ' + lost.join(', '));
});

test('V2', 'a full device storage is reported, not ignored, when plan changes cannot be saved', async (base) => {
  const dev = device(base);
  const { w, d, close } = await dev.open();
  // Fill storage the way an older version's saved draft with images can: as one legacy entry.
  const keep = w.localStorage.getItem('dampy_pub_inputs');
  let lo = 0, hi = 6000000;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); try { w.localStorage.setItem('dampy_pub_inputs', 'x'.repeat(mid)); lo = mid; } catch { hi = mid - 1; } }
  w.localStorage.setItem('dampy_pub_inputs', 'x'.repeat(lo));
  w.eval("state.pkg.title = 'A title that cannot be stored'; saveState();");
  const saved = (w.localStorage.getItem('dampy_kdp_studio_v1') || '').includes('A title that cannot be stored');
  const alert = d.getElementById('stateSaveWarning');
  const shown = Boolean(alert && /not being saved/i.test(alert.textContent));
  if (keep == null) w.localStorage.removeItem('dampy_pub_inputs'); else w.localStorage.setItem('dampy_pub_inputs', keep);
  w.eval('saveState();');
  const cleared = !d.getElementById('stateSaveWarning');
  close();
  if (saved) throw Error('setup did not fill storage (' + lo + ' characters fitted)');
  if (!shown) throw Error('the plan change was lost with no warning on screen');
  if (!cleared) throw Error('the warning stayed after storage was freed and the save succeeded');
});

(async () => {
  const server = await serve();
  const base = 'http://127.0.0.1:' + server.address().port;
  const failedIds = new Set();
  let unexpected = 0;
  console.log('Page under test: ' + pageFile);
  for (const t of tests) {
    let error = null;
    try { await t.fn(base); } catch (e) { error = e; }
    if (error) failedIds.add(t.id);
    const expected = expectFail.has(t.id);
    const mark = error ? (expected ? 'FAIL (expected on the old page)' : 'FAIL') : 'PASS';
    console.log(`${mark}  [${t.id}] ${t.name}${error ? ' :: ' + error.message : ''}`);
  }
  // Without --expect-fail every test must pass. With it, each named defect must make at least one
  // of its tests fail (proving the test catches it) and every other test must pass.
  for (const id of new Set(tests.map((t) => t.id))) {
    if (expectFail.has(id) && !failedIds.has(id)) { console.log(`UNEXPECTED: no [${id}] test failed on this page, so it would not catch the defect`); unexpected++; }
    if (!expectFail.has(id) && failedIds.has(id)) unexpected++;
  }
  server.close();
  console.log(unexpected ? 'RESULT: FAILED' : 'RESULT: OK');
  process.exit(unexpected ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
