// Encryption, interrupted transfers and interrupted imports.
// Run: node --test sync-prototype/test/secure-transfer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../dampy-sync.js');
const Seal = require('../dampy-sync-seal.js');
const T = require('../dampy-sync-transfer.js');

const PASS = 'harbour lantern 1907';
const FAST = { iterations: 100000 }; // the default (600,000) is checked once below
const SECRET = 'Chapter 9: The unpublished ending nobody has seen.';
const copy = (v) => JSON.parse(JSON.stringify(v));
const device = (name) => ({ ws: {}, j: S.newJournal(name) });

test('a sealed file opens with the passphrase and hides the text', async () => {
  const env = await Seal.seal(SECRET, PASS, FAST);
  const asFile = JSON.stringify(env);
  assert.ok(!asFile.includes('unpublished'), 'plain text must not appear in the sealed file');
  assert.equal(Seal.text(await Seal.open(JSON.parse(asFile), PASS)), SECRET);
});

test('the default key derivation uses 600,000 PBKDF2 iterations', async () => {
  const t0 = Date.now();
  const env = await Seal.seal('x', PASS);
  assert.equal(env.kdf.iterations, 600000);
  assert.equal(Seal.text(await Seal.open(env, PASS)), 'x');
  console.log(`  seal + open at 600,000 iterations took ${Date.now() - t0} ms on this machine`);
});

test('a wrong passphrase, a changed byte, a changed header and a cut-off file are all refused', async () => {
  const env = await Seal.seal(SECRET, PASS, FAST);
  await assert.rejects(Seal.open(env, 'harbour lantern 1908'), /Wrong passphrase/);
  const flipped = copy(env); const ct = Seal.unb64(flipped.ct); ct[5] ^= 1; flipped.ct = Seal.b64(ct);
  await assert.rejects(Seal.open(flipped, PASS), /Wrong passphrase|damaged/);
  const header = copy(env); header.label = 'other';
  await assert.rejects(Seal.open(header, PASS), /Wrong passphrase|damaged/);
  const weaker = copy(env); weaker.kdf.iterations = 1000;
  await assert.rejects(Seal.open(weaker, PASS), /settings/);
  const text = JSON.stringify(env);
  assert.throws(() => JSON.parse(text.slice(0, Math.floor(text.length * 0.6))));
  const truncated = copy(env); truncated.ct = truncated.ct.slice(0, 40);
  await assert.rejects(Seal.open(truncated, PASS), /Wrong passphrase|damaged/);
  await assert.rejects(Seal.seal(SECRET, 'short'), /at least 10/);
});

test('device-key data cannot be read with another key or under another label, and the key cannot be exported', async () => {
  const k1 = await Seal.deviceKey(), k2 = await Seal.deviceKey();
  const env = await Seal.sealWithKey(SECRET, k1, 'journal');
  assert.equal(Seal.text(await Seal.openWithKey(env, k1, 'journal')), SECRET);
  await assert.rejects(Seal.openWithKey(env, k2, 'journal'), /could not be decrypted/);
  await assert.rejects(Seal.openWithKey(env, k1, 'pending-import'), /something else/);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', k1));
});

test('a transfer cut off part way resumes after a restart and fetches only the missing parts', async () => {
  const data = new Uint8Array(1_000_000).map((_, i) => (i * 7 + 3) & 255);
  const { manifest, chunks } = await T.split(data, 64 * 1024);
  const store = T.memoryStore(), key = await Seal.deviceKey();
  let rx = new T.Receiver({ store, key });
  assert.equal((await rx.begin(manifest)).length, manifest.count);
  for (let i = 0; i < 7; i++) assert.deepEqual(await rx.accept(manifest.id, i, chunks[i]), { ok: true });
  // The app is closed. A new receiver with the same store picks up where it stopped.
  rx = new T.Receiver({ store, key });
  const resumed = await rx.resume();
  assert.deepEqual(resumed.missing, Array.from({ length: manifest.count - 7 }, (_, i) => i + 7));
  // The rest arrive out of order, one twice, and one damaged on the way and sent again.
  const rest = resumed.missing.slice().reverse();
  for (const i of rest) {
    if (i === rest[2]) { const bad = chunks[i].slice(); bad[0] ^= 255; assert.deepEqual(await rx.accept(manifest.id, i, bad), { ok: false, reason: 'damaged' }); }
    await rx.accept(manifest.id, i, chunks[i]);
  }
  await rx.accept(manifest.id, 3, chunks[3]);
  assert.deepEqual(await rx.missing(), []);
  assert.deepEqual(await rx.assemble(), data);
  await rx.discard();
  assert.equal(store.map.size, 0, 'nothing is left behind once the transfer is done');
});

test('a part damaged while stored is noticed on resume and asked for again; parts of another transfer are refused', async () => {
  const { manifest, chunks } = await T.split('x'.repeat(5000), 1024);
  const store = T.memoryStore(), key = await Seal.deviceKey();
  let rx = new T.Receiver({ store, key });
  await rx.begin(manifest);
  for (let i = 0; i < manifest.count; i++) await rx.accept(manifest.id, i, chunks[i]);
  const stored = JSON.parse(store.map.get('transfer/chunk/2')); stored.ct = stored.ct.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
  store.map.set('transfer/chunk/2', JSON.stringify(stored));
  rx = new T.Receiver({ store, key });
  assert.deepEqual((await rx.resume()).missing, [2]);
  await assert.rejects(rx.accept('0'.repeat(24), 2, chunks[2]), /another transfer/);
  await rx.accept(manifest.id, 2, chunks[2]);
  assert.equal(Seal.text(await rx.assemble()), 'x'.repeat(5000));
  // A different transfer replaces the old one rather than mixing parts.
  const other = await T.split('y'.repeat(3000), 1024);
  assert.deepEqual(await rx.begin(other.manifest), [0, 1, 2]);
});

test('an import stopped between the workspace write and the journal write is completed on restart', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'Intro\n\nMiddle', 'plan/pkg': { title: 'Tides' } };
  const first = copy(await S.exportBundle(pc.j, pc.ws, { full: true }));
  phone.ws = await S.applyImport(phone.j, phone.ws, first, await S.planImport(phone.j, phone.ws, first));
  pc.ws['draft/manuscript'] = 'Intro, revised\n\nMiddle';
  phone.ws['plan/pkg'] = { title: 'Tides (phone)' };
  await S.refresh(phone.j, phone.ws);
  const bundle = copy(await S.exportBundle(pc.j, pc.ws, { peerId: phone.j.deviceId }));

  // What an uninterrupted import produces.
  const ref = { ws: copy(phone.ws), j: copy(phone.j) };
  const refWs = await S.applyImport(ref.j, ref.ws, bundle, await S.planImport(ref.j, ref.ws, bundle));

  // The real device: stored workspace and journal, and the app stops after the workspace write.
  const disk = { ws: copy(phone.ws), j: copy(phone.j) };
  const store = T.memoryStore(), key = await Seal.deviceKey();
  const j = copy(disk.j);
  const next = await S.applyImport(j, copy(disk.ws), bundle, await S.planImport(j, copy(disk.ws), bundle));
  const crashing = { workspace: async (w) => { disk.ws = copy(w); }, journal: async () => { throw new Error('app stopped'); } };
  await assert.rejects(T.applyWithRecovery({ store, key }, crashing, { workspace: next, journal: j }), /app stopped/);
  assert.notDeepEqual(disk.j, j, 'the journal write did not happen');
  assert.ok(!JSON.stringify([...store.map.values()]).includes('revised'), 'the pending import is stored encrypted');

  const writes = { workspace: async (w) => { disk.ws = copy(w); }, journal: async (jj) => { disk.j = copy(jj); } };
  assert.equal(await T.recoverPendingImport({ store, key }, writes), true);
  assert.deepEqual(disk.ws, refWs);
  assert.deepEqual(Object.keys(disk.j.records).sort(), Object.keys(ref.j.records).sort());
  for (const id of Object.keys(ref.j.records)) assert.deepEqual(disk.j.records[id].vv, ref.j.records[id].vv, id);
  assert.equal(await T.recoverPendingImport({ store, key }, writes), false, 'nothing pending after recovery');
  // Importing the same file again changes nothing.
  const again = await S.planImport(disk.j, disk.ws, bundle);
  assert.deepEqual(again.changes.filter((c) => !['note', 'same'].includes(c.kind)), []);
});

test('end to end: PC to phone, sealed, split, cut off, resumed, imported, stopped once, recovered', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'Chapter 1\n\n' + SECRET, 'images/cover': { dataUrl: 'data:image/png;base64,' + Buffer.alloc(200000, 7).toString('base64') } };
  const bundle = await S.exportBundle(pc.j, pc.ws, { full: true });
  const sealed = await Seal.seal(JSON.stringify(bundle), PASS, FAST);
  const { manifest, chunks } = await T.split(JSON.stringify(sealed), 32 * 1024);
  assert.ok(manifest.count > 4);

  const store = T.memoryStore(), key = await Seal.deviceKey();
  let rx = new T.Receiver({ store, key });
  await rx.begin(copy(manifest));
  for (let i = 0; i < 3; i++) await rx.accept(manifest.id, i, chunks[i]);
  rx = new T.Receiver({ store, key });
  for (const i of (await rx.resume()).missing) await rx.accept(manifest.id, i, chunks[i]);
  const received = JSON.parse(Seal.text(await Seal.open(JSON.parse(Seal.text(await rx.assemble())), PASS)));
  await rx.discard();
  assert.ok(![...store.map.values()].some((v) => v.includes('unpublished')), 'nothing readable was kept during the transfer');

  const plan = await S.planImport(phone.j, phone.ws, received);
  const next = await S.applyImport(phone.j, phone.ws, received, plan);
  let stops = 1;
  const disk = {};
  const writes = { workspace: async (w) => { disk.ws = copy(w); if (stops-- > 0) throw new Error('app stopped'); }, journal: async (jj) => { disk.j = copy(jj); } };
  await assert.rejects(T.applyWithRecovery({ store, key }, writes, { workspace: next, journal: phone.j }), /app stopped/);
  assert.equal(await T.recoverPendingImport({ store, key }, writes), true);
  assert.deepEqual(disk.ws, pc.ws);
  assert.equal(store.map.size, 0);
});

test('without a device key, a stored part that changed is still caught by its hash', async () => {
  const { manifest, chunks } = await T.split('z'.repeat(4096), 1024);
  const store = T.memoryStore();
  let rx = new T.Receiver({ store });
  await rx.begin(manifest);
  for (let i = 0; i < manifest.count; i++) await rx.accept(manifest.id, i, chunks[i]);
  const raw = JSON.parse(store.map.get('transfer/chunk/1')); raw[0] = (raw[0] + 1) & 255;
  store.map.set('transfer/chunk/1', JSON.stringify(raw));
  rx = new T.Receiver({ store });
  assert.deepEqual((await rx.resume()).missing, [1]);
});
