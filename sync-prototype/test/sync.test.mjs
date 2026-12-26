// Run: node --test sync-prototype/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../dampy-sync.js');

// Simulates one device: its workspace and journal, with file transfer as JSON text.
function device(name) { return { ws: {}, j: S.newJournal(name) }; }
async function send(from, to, opts = {}) {
  const bundle = JSON.parse(JSON.stringify(await S.exportBundle(from.j, from.ws, { peerId: opts.full ? undefined : to.j.deviceId, full: opts.full })));
  const plan = await S.planImport(to.j, to.ws, bundle);
  to.ws = await S.applyImport(to.j, to.ws, bundle, plan);
  return { bundle, plan };
}
const kinds = (plan) => Object.fromEntries(plan.changes.filter((c) => c.kind !== 'note').map((c) => [c.id, c.kind]));

test('first sync copies the whole workspace and adopts its id', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'Chapter 1\n\nTides.', 'sources/src-1': { id: 'src-1', title: 'Log' }, 'images/cover': { dataUrl: 'data:image/jpeg;base64,AAAA' } };
  const { plan } = await send(pc, phone, { full: true });
  assert.deepEqual(phone.ws, pc.ws);
  assert.equal(phone.j.workspaceId, pc.j.workspaceId);
  assert.equal(plan.summary.add, 3);
});

test('one-sided edits flow both ways and later files only carry changes', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'A\n\nB', 'plan/pkg': { title: 'Tides' } };
  await send(pc, phone, { full: true });
  phone.ws['draft/manuscript'] = 'A\n\nB\n\nC (written on the bus)';
  const back = await send(phone, pc);
  assert.equal(pc.ws['draft/manuscript'], 'A\n\nB\n\nC (written on the bus)');
  assert.deepEqual(Object.keys(back.bundle.records), ['draft/manuscript'], 'delta file holds only the edited record');
  await send(pc, phone); // any file back tells the phone what the PC now has
  const again = await send(phone, pc);
  assert.equal(Object.keys(again.bundle.records).length, 0, 'nothing to send when both are in step');
});

test('different paragraphs edited on both devices merge cleanly', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'Intro\n\nMiddle\n\nEnd' };
  await send(pc, phone, { full: true });
  pc.ws['draft/manuscript'] = 'Intro, revised on the PC\n\nMiddle\n\nEnd';
  phone.ws['draft/manuscript'] = 'Intro\n\nMiddle\n\nEnd, revised on the phone';
  const { plan } = await send(phone, pc);
  assert.equal(kinds(plan)['draft/manuscript'], 'merge');
  assert.equal(pc.ws['draft/manuscript'], 'Intro, revised on the PC\n\nMiddle\n\nEnd, revised on the phone');
  await send(pc, phone);
  assert.equal(phone.ws['draft/manuscript'], pc.ws['draft/manuscript'], 'both devices end with the merged text');
});

test('same paragraph edited on both devices keeps the newer and saves a conflict copy', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'One\n\nTwo' };
  await send(pc, phone, { full: true });
  phone.ws['draft/manuscript'] = 'One\n\nTwo (phone)';
  await S.refresh(phone.j, phone.ws);
  await new Promise((r) => setTimeout(r, 5));
  pc.ws['draft/manuscript'] = 'One\n\nTwo (pc, newer)';
  await S.refresh(pc.j, pc.ws);
  const { plan } = await send(phone, pc);
  assert.equal(kinds(plan)['draft/manuscript'], 'conflict');
  assert.equal(pc.ws['draft/manuscript'], 'One\n\nTwo (pc, newer)');
  const copy = Object.entries(pc.ws).find(([k]) => k.startsWith('conflict/'));
  assert.ok(copy, 'conflict copy exists');
  assert.equal(copy[1].value, 'One\n\nTwo (phone)');
  await send(pc, phone);
  assert.equal(phone.ws['draft/manuscript'], 'One\n\nTwo (pc, newer)');
  assert.ok(Object.keys(phone.ws).some((k) => k.startsWith('conflict/')), 'phone gets the conflict copy too, so nothing is lost');
});

test('independent first drafts on two devices never overwrite each other silently', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'PC book' };
  phone.ws = { 'draft/manuscript': 'Phone book' };
  const { plan } = await send(phone, pc, { full: true });
  assert.equal(kinds(plan)['draft/manuscript'], 'conflict');
  const texts = [pc.ws['draft/manuscript'], ...Object.entries(pc.ws).filter(([k]) => k.startsWith('conflict/')).map(([, v]) => v.value)];
  assert.deepEqual(texts.sort(), ['PC book', 'Phone book']);
});

test('a source deleted on one device is deleted on the other', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'sources/a': { id: 'a' }, 'sources/b': { id: 'b' } };
  await send(pc, phone, { full: true });
  delete phone.ws['sources/b'];
  const { plan } = await send(phone, pc);
  assert.equal(kinds(plan)['sources/b'], 'delete');
  assert.deepEqual(Object.keys(pc.ws), ['sources/a']);
});

test('importing the same file twice changes nothing the second time', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/references': '1 | Log, 1715 | https://example.org/log' };
  const bundle = JSON.parse(JSON.stringify(await S.exportBundle(pc.j, pc.ws, { full: true })));
  phone.ws = await S.applyImport(phone.j, phone.ws, bundle, await S.planImport(phone.j, phone.ws, bundle));
  const snapshot = JSON.stringify(phone.ws);
  const plan2 = await S.planImport(phone.j, phone.ws, bundle);
  assert.equal(plan2.changes.filter((c) => c.kind !== 'note').length, 0);
  phone.ws = await S.applyImport(phone.j, phone.ws, bundle, plan2);
  assert.equal(JSON.stringify(phone.ws), snapshot);
});

test('damaged or foreign files are refused before anything changes', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'Text' };
  const bundle = JSON.parse(JSON.stringify(await S.exportBundle(pc.j, pc.ws, { full: true })));
  const tampered = JSON.parse(JSON.stringify(bundle)); tampered.records['draft/manuscript'].value = 'Changed in transit';
  await assert.rejects(S.planImport(phone.j, phone.ws, tampered), /damaged/);
  const evil = JSON.parse(JSON.stringify(bundle)); evil.records['../../x'] = evil.records['draft/manuscript']; evil.checksum = await S.sha256(S.stable({ records: evil.records, state: evil.state }));
  await assert.rejects(S.planImport(phone.j, phone.ws, evil), /Unexpected record name/);
  await assert.rejects(S.planImport(phone.j, phone.ws, { format: 'other' }), /not a DAMPY sync file/);
  assert.deepEqual(phone.ws, {});
});

test('an edit made after sending is never lost when the other device replies', async () => {
  const pc = device('PC'), phone = device('Phone');
  pc.ws = { 'draft/manuscript': 'One\n\nTwo\n\nThree' };
  await send(pc, phone, { full: true });
  pc.ws['draft/manuscript'] = 'One\n\nTwo\n\nThree, PC edit after sending';
  await S.exportBundle(pc.j, pc.ws, { peerId: phone.j.deviceId }); // a second file is made but never carried over
  phone.ws['draft/manuscript'] = 'One, phone edit\n\nTwo\n\nThree';
  await send(phone, pc);
  assert.equal(pc.ws['draft/manuscript'], 'One, phone edit\n\nTwo\n\nThree, PC edit after sending');
});

test('three devices converge', async () => {
  const pc = device('PC'), phone = device('Phone'), tablet = device('Tablet');
  pc.ws = { 'draft/manuscript': 'P1\n\nP2\n\nP3' };
  await send(pc, phone, { full: true }); await send(pc, tablet, { full: true });
  phone.ws['draft/manuscript'] = 'P1 phone\n\nP2\n\nP3';
  tablet.ws['plan/pkg'] = { title: 'From tablet' };
  await send(phone, pc); await send(tablet, pc); await send(pc, phone); await send(pc, tablet);
  assert.deepEqual(phone.ws, pc.ws); assert.deepEqual(tablet.ws, pc.ws);
});

test('merge3 edge cases', () => {
  assert.deepEqual(S.merge3('a\n\nb', 'a\n\nb\n\nc', 'z\n\na\n\nb'), { ok: true, text: 'z\n\na\n\nb\n\nc' });
  assert.equal(S.merge3('a\n\nb', 'a\n\nX', 'a\n\nY').ok, false);
  assert.deepEqual(S.merge3('a\n\nb', 'a\n\nX', 'a\n\nX'), { ok: true, text: 'a\n\nX' });
  assert.equal(S.merge3('a', 'a\n\nnew A', 'a\n\nnew B').ok, false, 'two different insertions at the same spot are a conflict');
});
