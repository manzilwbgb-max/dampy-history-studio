/*
 * DAMPY offline sync — reads and writes the app's own on-device storage as sync records.
 * Understands both draft formats:
 *   - main:   localStorage 'dampy_pub_inputs' (images as data URLs)
 *   - PR #21: IndexedDB 'dampy_publishing_draft' / store 'drafts' / key 'current' (images as Blobs)
 * Prototype only: not loaded by index.html or bundled into the Android app.
 */
(function (root) {
  'use strict';
  const STUDIO_KEY = 'dampy_kdp_studio_v1';
  const LEGACY_DRAFT_KEY = 'dampy_pub_inputs';
  const SHORTLIST_KEY = 'dampy_launch_shortlist_v1';
  const JOURNAL_KEY = 'dampy_sync_journal_v1';
  const DB = 'dampy_publishing_draft', STORE = 'drafts', DRAFT_ID = 'current';
  const TEXT_FIELDS = ['manuscript', 'references', 'storyDescription', 'storyKeywords', 'aplus', 'pages', 'interior', 'plateTarget', 'hcW', 'hcH', 'trimW', 'trimH', 'placementMap', 'editionLayout', 'editionScope'];
  const safeId = (s) => String(s).replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120) || '_';

  function idb(mode, value) {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return resolve(undefined);
      const open = root.indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(STORE, mode), store = tx.objectStore(STORE);
          const req = mode === 'readonly' ? store.get(DRAFT_ID) : store.put(value, DRAFT_ID);
          tx.oncomplete = () => { db.close(); resolve(req.result); };
          tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
        } catch (e) { db.close(); reject(e); }
      };
    });
  }
  const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  function dataUrlToBlob(url) {
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(url || '');
    if (!m) throw new Error('Invalid image data.');
    const bin = atob(m[2]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] });
  }
  const parse = (k) => { try { return JSON.parse(root.localStorage.getItem(k) || 'null'); } catch (e) { return null; } };

  async function readDraft() {
    let draft = null, format = 'none';
    try {
      const stored = await idb('readonly');
      if (stored) {
        format = 'indexeddb';
        draft = { ...stored, cover: stored.cover ? await blobToDataUrl(stored.cover) : '', aplusAssets: [] };
        for (const a of stored.aplusAssets || []) { const { blob, ...rest } = a; if (blob) draft.aplusAssets.push({ ...rest, data: await blobToDataUrl(blob) }); }
      }
    } catch (e) { /* fall back to the older format */ }
    if (!draft) { draft = parse(LEGACY_DRAFT_KEY); if (draft) format = 'localstorage'; }
    return { draft: draft || {}, format };
  }

  /** Workspace records from this device's storage. */
  async function readWorkspace(sync) {
    const ws = {};
    const studio = parse(STUDIO_KEY) || {};
    if (studio.pkg) ws['plan/pkg'] = studio.pkg;
    if (studio.sim) ws['plan/sim'] = studio.sim;
    if (studio.checklist) ws['plan/checklist'] = studio.checklist;
    const settings = {};
    for (const k of ['selectedTrendId', 'activeWeekNumber', 'completedWeeks', 'mockupMode']) if (studio[k] !== undefined) settings[k] = studio[k];
    if (Object.keys(settings).length) ws['plan/settings'] = settings;
    if (Array.isArray(studio.sources)) {
      ws['plan/sourceOrder'] = studio.sources.map((s) => safeId(s.id));
      for (const s of studio.sources) ws['sources/' + safeId(s.id)] = s;
    }
    const { draft, format } = await readDraft();
    for (const f of TEXT_FIELDS) if (draft[f] !== undefined && draft[f] !== null) ws['draft/' + f] = String(draft[f]);
    if (typeof draft.coverPassthrough === 'boolean') ws['draft/coverPassthrough'] = draft.coverPassthrough;
    if (draft.cover) ws['images/cover'] = { dataUrl: draft.cover };
    if (Array.isArray(draft.aplusAssets)) {
      const order = [];
      for (const a of draft.aplusAssets) {
        const id = 'images/aplus/' + (await sync.sha256(a.data || '')).slice(0, 24);
        order.push(id);
        ws[id] = a;
      }
      ws['draft/aplusOrder'] = order;
    }
    const shortlist = parse(SHORTLIST_KEY);
    if (shortlist) ws['research/shortlist'] = shortlist;
    for (let i = 0; i < root.localStorage.length; i++) {
      const k = root.localStorage.key(i);
      if (/^dampy_[a-z0-9_]+$/.test(k) && ![STUDIO_KEY, LEGACY_DRAFT_KEY, SHORTLIST_KEY, JOURNAL_KEY].includes(k)) ws['extra/' + k] = root.localStorage.getItem(k);
    }
    // Conflict copies: the version that lost a conflict, kept (encrypted) until the person removes it.
    for (const [id, value] of Object.entries(await readConflictCopies())) ws[id] = value;
    return { workspace: ws, draftFormat: format };
  }

  /** Writes records back in the format this device already uses. */
  async function writeWorkspace(ws, draftFormat) {
    const studio = parse(STUDIO_KEY) || {};
    if (ws['plan/pkg']) studio.pkg = ws['plan/pkg'];
    if (ws['plan/sim']) studio.sim = ws['plan/sim'];
    if (ws['plan/checklist']) studio.checklist = ws['plan/checklist'];
    Object.assign(studio, ws['plan/settings'] || {});
    const order = ws['plan/sourceOrder'] || [];
    const byId = Object.keys(ws).filter((k) => k.startsWith('sources/'));
    const sorted = byId.sort((a, b) => (order.indexOf(a.slice(8)) + 1 || 1e9) - (order.indexOf(b.slice(8)) + 1 || 1e9));
    if (sorted.length) studio.sources = sorted.map((k) => ws[k]);
    root.localStorage.setItem(STUDIO_KEY, JSON.stringify(studio));

    const draft = {};
    for (const f of TEXT_FIELDS) if (ws['draft/' + f] !== undefined) draft[f] = ws['draft/' + f];
    if (typeof ws['draft/coverPassthrough'] === 'boolean') draft.coverPassthrough = ws['draft/coverPassthrough'];
    const cover = ws['images/cover'] ? ws['images/cover'].dataUrl : '';
    const aplus = (ws['draft/aplusOrder'] || []).map((id) => ws[id]).filter(Boolean);
    if (draftFormat === 'indexeddb' || (draftFormat === 'none' && root.indexedDB && !root.localStorage.getItem(LEGACY_DRAFT_KEY))) {
      await idb('readwrite', { ...draft, cover: cover ? dataUrlToBlob(cover) : null, aplusAssets: aplus.map(({ data, ...rest }) => ({ ...rest, blob: dataUrlToBlob(data) })) });
    } else {
      root.localStorage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ ...draft, cover, aplusAssets: aplus }));
    }
    if (ws['research/shortlist']) root.localStorage.setItem(SHORTLIST_KEY, JSON.stringify(ws['research/shortlist']));
    for (const [k, v] of Object.entries(ws)) if (k.startsWith('extra/') && typeof v === 'string') root.localStorage.setItem(k.slice(6), v);
    await writeConflictCopies(ws);
  }

  // ---------- private sync storage (encrypted at rest) ----------
  // The journal holds the last synced text of the manuscript, so it is kept encrypted with a
  // device key that page code cannot read out. Half-received transfers and a pending import
  // live in the same store, also encrypted.
  const PRIVATE_DB = 'dampy_sync_private', KV = 'kv';
  function kv(mode, fn) {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return reject(new Error('This browser has no IndexedDB, so sync data cannot be kept safely.'));
      const open = root.indexedDB.open(PRIVATE_DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(KV);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(KV, mode), req = fn(tx.objectStore(KV));
          tx.oncomplete = () => { db.close(); resolve(req && req.result); };
          tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
        } catch (e) { db.close(); reject(e); }
      };
    });
  }
  const privateStore = {
    get: (k) => kv('readonly', (s) => s.get(k)).then((v) => (v === undefined ? null : v)),
    put: (k, v) => kv('readwrite', (s) => s.put(v, k)),
    del: (k) => kv('readwrite', (s) => s.delete(k)),
    keys: (p) => kv('readonly', (s) => s.getAllKeys()).then((all) => all.filter((k) => String(k).startsWith(p))),
  };
  const sealLib = () => {
    if (!root.DampySyncSeal) throw new Error('dampy-sync-seal.js must be loaded before adapter-browser.js is used.');
    return root.DampySyncSeal;
  };
  async function readConflictCopies() {
    if (!root.indexedDB) return {};
    const seal = sealLib(), key = await deviceKey(seal), out = {};
    for (const id of await privateStore.keys('conflict/')) out[id] = JSON.parse(seal.text(await seal.openWithKey(await privateStore.get(id), key, id)));
    return out;
  }
  async function writeConflictCopies(ws) {
    if (!root.indexedDB) return;
    const seal = sealLib(), key = await deviceKey(seal);
    const wanted = Object.keys(ws).filter((k) => k.startsWith('conflict/'));
    for (const id of await privateStore.keys('conflict/')) if (!wanted.includes(id)) await privateStore.del(id);
    for (const id of wanted) await privateStore.put(id, await seal.sealWithKey(JSON.stringify(ws[id]), key, id));
  }
  async function deviceKey(seal) {
    let key = await privateStore.get('device-key');
    if (!key) { key = await seal.deviceKey(); await privateStore.put('device-key', key); }
    return key;
  }
  async function loadJournal(sync, seal, deviceName) {
    const key = await deviceKey(seal);
    const sealed = await privateStore.get('journal');
    if (sealed) return JSON.parse(seal.text(await seal.openWithKey(sealed, key, 'journal')));
    // A journal from the first prototype was kept as plain text: move it, then remove the plain copy.
    let plain = null;
    try { plain = JSON.parse(root.localStorage.getItem(JOURNAL_KEY) || 'null'); } catch (e) { plain = null; }
    const journal = plain && plain.deviceId ? plain : sync.newJournal(deviceName);
    await saveJournal(seal, journal);
    root.localStorage.removeItem(JOURNAL_KEY);
    return journal;
  }
  async function saveJournal(seal, journal) {
    const key = await deviceKey(seal);
    await privateStore.put('journal', await seal.sealWithKey(JSON.stringify(journal), key, 'journal'));
  }
  // Writes an import so that an app stopped half way finishes it on the next start (see dampy-sync-transfer.js).
  async function applySafely(seal, transfer, next, journal, draftFormat) {
    const key = await deviceKey(seal);
    const writes = { workspace: (ws) => writeWorkspace(ws, draftFormat), journal: (j) => saveJournal(seal, j) };
    await transfer.applyWithRecovery({ store: privateStore, key }, writes, { workspace: next, journal });
  }
  async function recoverPendingImport(seal, transfer) {
    const key = await deviceKey(seal);
    const { draftFormat } = await readDraft();
    const writes = { workspace: (ws) => writeWorkspace(ws, draftFormat), journal: (j) => saveJournal(seal, j) };
    return transfer.recoverPendingImport({ store: privateStore, key }, writes);
  }
  async function transferReceiver(seal, transfer) {
    return new transfer.Receiver({ store: privateStore, key: await deviceKey(seal) });
  }

  root.DampySyncBrowser = { readWorkspace, writeWorkspace, loadJournal, saveJournal, applySafely, recoverPendingImport, transferReceiver, privateStore, JOURNAL_KEY };
})(typeof self !== 'undefined' ? self : this);
