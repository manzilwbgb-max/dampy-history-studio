// Offline reconciliation, tested with random edits on two or three devices.
// Every edit writes a unique marker. After the devices exchange files until nothing changes:
//   - all devices hold the same workspace (convergence),
//   - every marker is still present somewhere (a record or a conflict copy), unless an edit by a
//     device that had that marker in front of it replaced it (no silent loss),
//   - importing the same file again changes nothing (idempotence).
// Run: node --test sync-prototype/test/reconcile.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../dampy-sync.js');

function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const copy = (v) => JSON.parse(JSON.stringify(v));

function world(names) {
  const devices = names.map((n) => ({ name: n, ws: {}, j: S.newJournal(n) }));
  const created = new Set(), superseded = new Set();
  let n = 0;
  const marker = (d) => `[${d.name}-${++n}]`;
  const markersIn = (v) => (JSON.stringify(v ?? '').match(/\[[A-Za-z]+-\d+\]/g) || []);
  return { devices, created, superseded, marker, markersIn };
}

// Edits: change one paragraph, add a paragraph, replace a settings object, delete or re-add a record.
function randomEdit(w, d, r) {
  const ids = ['draft/manuscript', 'draft/references', 'plan/pkg', 'images/cover'];
  const id = pick(r, ids);
  const before = d.ws[id];
  const m = w.marker(d); w.created.add(m);
  const supersede = (removed) => { for (const x of removed) w.superseded.add(x); };
  if (id.startsWith('draft/')) {
    const paras = typeof before === 'string' && before ? before.split('\n\n') : [];
    const op = paras.length === 0 ? 'add' : pick(r, ['change', 'change', 'add', 'delete-record']);
    if (op === 'add') paras.splice(Math.floor(r() * (paras.length + 1)), 0, 'Para ' + m);
    if (op === 'change') { const k = Math.floor(r() * paras.length); supersede(w.markersIn(paras[k])); paras[k] = 'Para ' + m; }
    if (op === 'delete-record') { supersede(w.markersIn(before)); delete d.ws[id]; w.created.delete(m); return; }
    d.ws[id] = paras.join('\n\n');
  } else {
    supersede(w.markersIn(before));
    d.ws[id] = id === 'plan/pkg' ? { title: 'Title ' + m, trim: '6x9' } : { dataUrl: 'data:image/png;base64,' + Buffer.from(m).toString('base64'), note: m };
  }
}

async function transfer(from, to, { full = false } = {}) {
  const bundle = copy(await S.exportBundle(from.j, from.ws, { peerId: full ? undefined : to.j.deviceId, full }));
  return bundle;
}
async function receive(to, bundle) {
  const plan = await S.planImport(to.j, to.ws, bundle);
  to.ws = await S.applyImport(to.j, to.ws, bundle, plan);
  return plan;
}
const changed = (plan) => plan.changes.filter((c) => c.kind !== 'note' && c.kind !== 'same').length;

async function settle(w) {
  // Full mesh, one direction at a time, until a whole pass changes nothing.
  for (let pass = 0; pass < 12; pass++) {
    let any = 0;
    for (const a of w.devices) for (const b of w.devices) if (a !== b) any += changed(await receive(b, await transfer(a, b)));
    if (!any) return pass;
  }
  throw new Error('devices did not settle after 12 passes');
}

function checkWorld(w, label) {
  const [first, ...rest] = w.devices;
  for (const d of rest) assert.deepEqual(d.ws, first.ws, `${label}: ${d.name} differs from ${first.name}`);
  const present = new Set(w.markersIn(first.ws));
  const lost = [...w.created].filter((m) => !w.superseded.has(m) && !present.has(m));
  assert.deepEqual(lost, [], `${label}: edits lost without a trace`);
  const copies = Object.entries(first.ws).filter(([k]) => k.startsWith('conflict/')).map(([, v]) => JSON.stringify(v.value));
  assert.equal(new Set(copies).size, copies.length, `${label}: the same conflict copy was saved more than once`);
}

async function scenario(seed, names, rounds, { crossing }) {
  const r = rng(seed);
  const w = world(names);
  const [origin] = w.devices;
  origin.ws = { 'draft/manuscript': 'Start', 'plan/pkg': { title: 'Start' } };
  for (const d of w.devices.slice(1)) await receive(d, await transfer(origin, d, { full: true }));
  for (let round = 0; round < rounds; round++) {
    for (const d of w.devices) { const edits = Math.floor(r() * 3); for (let i = 0; i < edits; i++) randomEdit(w, d, r); }
    if (crossing) {
      // Both devices write their files first, then both import: the usual "swap files" flow.
      const [a, b] = [pick(r, w.devices), pick(r, w.devices)];
      if (a !== b) { const ab = await transfer(a, b), ba = await transfer(b, a); await receive(b, ab); await receive(a, ba); }
    } else {
      const [a, b] = [pick(r, w.devices), pick(r, w.devices)];
      if (a !== b) await receive(b, await transfer(a, b));
    }
    // Now and then a stale or repeated file is imported again.
    if (r() < 0.2) { const [a, b] = [w.devices[0], w.devices[w.devices.length - 1]]; const old = await transfer(a, b, { full: true }); await receive(b, old); await receive(b, old); }
  }
  await settle(w);
  checkWorld(w, `seed ${seed}`);
  // Idempotence: a repeated full file changes nothing.
  for (const a of w.devices) for (const b of w.devices) if (a !== b) {
    const f = await transfer(a, b, { full: true });
    assert.equal(changed(await receive(b, f)), 0, `seed ${seed}: re-import changed ${b.name}`);
  }
  return w;
}

test('two devices, one-way exchanges, 40 random histories', async () => {
  for (let seed = 1; seed <= 40; seed++) await scenario(seed, ['PC', 'Phone'], 8, { crossing: false });
});

test('two devices swapping files at the same time (crossing exchanges), 40 random histories', async () => {
  for (let seed = 101; seed <= 140; seed++) await scenario(seed, ['PC', 'Phone'], 8, { crossing: true });
});

test('three devices (PC, phone, tablet), mixed exchanges, 30 random histories', async () => {
  for (let seed = 201; seed <= 230; seed++) await scenario(seed, ['PC', 'Phone', 'Tablet'], 10, { crossing: seed % 2 === 0 });
});

test('crossing conflict with equal clocks picks the same winner on both sides and one conflict copy', async () => {
  const w = world(['PC', 'Phone']);
  const [pc, phone] = w.devices;
  pc.ws = { 'plan/pkg': { title: 'Start' } };
  await receive(phone, await transfer(pc, phone, { full: true }));
  pc.ws['plan/pkg'] = { title: 'PC title' };
  phone.ws['plan/pkg'] = { title: 'Phone title' };
  await S.refresh(pc.j, pc.ws); await S.refresh(phone.j, phone.ws);
  pc.j.records['plan/pkg'].time = phone.j.records['plan/pkg'].time = 1700000000000; // same clock reading
  const a = await transfer(pc, phone), b = await transfer(phone, pc);
  await receive(phone, a); await receive(pc, b);
  await settle(w);
  assert.deepEqual(pc.ws, phone.ws);
  const copies = Object.keys(pc.ws).filter((k) => k.startsWith('conflict/'));
  assert.equal(copies.length, 1, 'exactly one conflict copy: ' + copies.join(', '));
  const titles = [pc.ws['plan/pkg'].title, pc.ws[copies[0]].value.title].sort();
  assert.deepEqual(titles, ['PC title', 'Phone title'], 'both versions kept');
});
