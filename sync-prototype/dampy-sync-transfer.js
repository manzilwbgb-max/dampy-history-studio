/*
 * DAMPY offline sync — interrupted transfers and interrupted imports (prototype).
 *
 * Transfer: a sealed sync file is sent in numbered chunks with a manifest (size, chunk
 * hashes, whole-file SHA-256). The receiver keeps each verified chunk in a store that
 * survives the app being closed, so a transfer cut off part way (cable pulled, app killed,
 * phone asleep) resumes with only the missing chunks. Chunks are re-verified on resume.
 *
 * Import: applying a sync file writes the workspace and the journal, which live in
 * different places in DAMPY (localStorage and IndexedDB), so they cannot share one
 * transaction. applyWithRecovery first stores the complete result as a pending import,
 * then writes both, then clears it. If the app stops in between, recoverPendingImport
 * writes the same result again. Writes are whole values, so repeating them is safe.
 *
 * A store is any object with async get(key), put(key, value), del(key), keys(prefix).
 * With a device key, everything kept in the store is encrypted (see dampy-sync-seal.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dampy-sync-seal.js'));
  else root.DampySyncTransfer = factory(root.DampySyncSeal);
})(typeof self !== 'undefined' ? self : this, function (Seal) {
  'use strict';
  const FORMAT = 'dampy-sync-transfer';
  const VERSION = 1;
  const MAX_CHUNKS = 4096;
  const MAX_SIZE = 512 * 1024 * 1024;

  async function sha256(bytes) {
    const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function newId() {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12))).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const toBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));

  async function split(data, chunkSize = 256 * 1024) {
    const bytes = toBytes(data);
    if (bytes.length === 0 || bytes.length > MAX_SIZE) throw new Error('Nothing to send, or the file is too large.');
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) chunks.push(bytes.slice(i, i + chunkSize));
    if (chunks.length > MAX_CHUNKS) throw new Error('Use larger chunks for a file this size.');
    const manifest = { format: FORMAT, v: VERSION, id: newId(), size: bytes.length, chunkSize, count: chunks.length, sha256: await sha256(bytes), chunks: [] };
    for (const c of chunks) manifest.chunks.push(await sha256(c));
    return { manifest, chunks };
  }

  function checkManifest(m) {
    if (!m || m.format !== FORMAT || m.v !== VERSION || typeof m.id !== 'string' || !/^[0-9a-f]{24}$/.test(m.id))
      throw new Error('This is not a DAMPY transfer.');
    if (!Number.isInteger(m.size) || m.size < 1 || m.size > MAX_SIZE || !Number.isInteger(m.chunkSize) || m.chunkSize < 1024 ||
        !Number.isInteger(m.count) || m.count !== Math.ceil(m.size / m.chunkSize) || m.count > MAX_CHUNKS ||
        !Array.isArray(m.chunks) || m.chunks.length !== m.count || !m.chunks.every((h) => /^[0-9a-f]{64}$/.test(h)) || !/^[0-9a-f]{64}$/.test(m.sha256))
      throw new Error('The transfer description is damaged.');
  }

  // Values kept in the store are sealed with the device key when one is given.
  function vault(store, key) {
    return {
      async get(k, label) {
        const v = await store.get(k);
        if (v == null || !key) return v;
        return JSON.parse(Seal.text(await Seal.openWithKey(v, key, label)));
      },
      async getBytes(k, label) {
        const v = await store.get(k);
        if (v == null) return null;
        return key ? Seal.openWithKey(v, key, label) : new Uint8Array(v);
      },
      async put(k, value, label) { return store.put(k, key ? await Seal.sealWithKey(JSON.stringify(value), key, label) : value); },
      async putBytes(k, bytes, label) { return store.put(k, key ? await Seal.sealWithKey(bytes, key, label) : Array.from(bytes)); },
      del: (k) => store.del(k),
      keys: (p) => store.keys(p),
    };
  }

  class Receiver {
    constructor({ store, key }) { this.v = vault(store, key); this.manifest = null; }

    // Starts a transfer, or picks up the one already in progress with the same id.
    async begin(manifest) {
      checkManifest(manifest);
      const current = await this.v.get('transfer/manifest', 'manifest');
      if (current && current.id !== manifest.id) await this.discard();
      if (current && current.id === manifest.id && JSON.stringify(current) !== JSON.stringify(manifest))
        throw new Error('The transfer changed while it was in progress. Start again.');
      await this.v.put('transfer/manifest', manifest, 'manifest');
      this.manifest = manifest;
      return this.missing();
    }

    // Reopens the transfer in progress after the app restarts, if there is one.
    async resume() {
      const m = await this.v.get('transfer/manifest', 'manifest');
      if (!m) return null;
      checkManifest(m);
      this.manifest = m;
      return { manifest: m, missing: await this.missing() };
    }

    async accept(transferId, index, data) {
      const m = this.manifest;
      if (!m || transferId !== m.id) throw new Error('This chunk belongs to another transfer.');
      if (!Number.isInteger(index) || index < 0 || index >= m.count) throw new Error('Chunk number out of range.');
      const bytes = toBytes(data);
      if (await sha256(bytes) !== m.chunks[index]) return { ok: false, reason: 'damaged' };
      await this.v.putBytes('transfer/chunk/' + index, bytes, m.id + ':' + index);
      return { ok: true };
    }

    // Chunks still needed. A stored chunk that no longer matches its hash is dropped and asked for again.
    async missing() {
      const m = this.manifest, out = [];
      for (let i = 0; i < m.count; i++) {
        let bytes = null;
        try { bytes = await this.v.getBytes('transfer/chunk/' + i, m.id + ':' + i); } catch (e) { bytes = null; }
        if (!bytes || await sha256(bytes) !== m.chunks[i]) { if (bytes) await this.v.del('transfer/chunk/' + i); out.push(i); }
      }
      return out;
    }

    async assemble() {
      const m = this.manifest;
      const missing = await this.missing();
      if (missing.length) throw new Error(missing.length + ' part(s) of the transfer are still missing.');
      const out = new Uint8Array(m.size);
      for (let i = 0, at = 0; i < m.count; i++) { const c = await this.v.getBytes('transfer/chunk/' + i, m.id + ':' + i); out.set(c, at); at += c.length; }
      if (await sha256(out) !== m.sha256) throw new Error('The received file does not match what was sent.');
      return out;
    }

    async discard() {
      for (const k of await this.v.keys('transfer/')) await this.v.del(k);
      this.manifest = null;
    }
  }

  // Writes an import so that stopping at any point leaves either the old state or, after
  // recoverPendingImport, the complete new state. Never a mix.
  async function applyWithRecovery({ store, key }, write, result) {
    const v = vault(store, key);
    await v.put('import/pending', result, 'pending-import');
    await write.workspace(result.workspace);
    await write.journal(result.journal);
    await v.del('import/pending');
  }

  async function recoverPendingImport({ store, key }, write) {
    const v = vault(store, key);
    const pending = await v.get('import/pending', 'pending-import');
    if (!pending) return false;
    await write.workspace(pending.workspace);
    await write.journal(pending.journal);
    await v.del('import/pending');
    return true;
  }

  // A store in memory, for tests and for the demo page when IndexedDB is unavailable.
  function memoryStore(initial) {
    const m = initial || new Map();
    return {
      map: m,
      async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
      async put(k, v) { m.set(k, JSON.stringify(v)); },
      async del(k) { m.delete(k); },
      async keys(p) { return [...m.keys()].filter((k) => k.startsWith(p)); },
    };
  }

  return { FORMAT, VERSION, split, Receiver, applyWithRecovery, recoverPendingImport, memoryStore, sha256 };
});
