/*
 * DAMPY offline sync — prototype core (no DOM, no network).
 *
 * Moves a DAMPY workspace between devices (Windows browser <-> Android app) with a file,
 * e.g. over USB, Quick Share or a memory card. Nothing is uploaded anywhere.
 *
 * Model
 *  - A workspace is a flat map of records: id -> JSON value (null = deleted).
 *  - Each device keeps a journal: per record a SHA-256 of the value, a version vector
 *    {deviceId: counter} and, for text records, the last synced text (merge base).
 *  - Export writes the records the other device may not have (or all of them).
 *  - Import compares version vectors per record:
 *      remote newer  -> take it;   local newer -> keep;   same content -> merge vectors;
 *      concurrent    -> 3-way paragraph merge for text, otherwise keep the newer edit
 *                       and save the other one as a conflict copy record.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DampySync = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 'dampy-sync';
  const VERSION = 1;
  const MAX_BASE_CHARS = 2 * 1024 * 1024; // text kept as merge base

  // ---------- helpers ----------
  function stable(value) {
    // Deterministic JSON so the same value always hashes the same.
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  }
  async function sha256(text) {
    const subtle = (globalThis.crypto && globalThis.crypto.subtle) || null;
    if (!subtle) throw new Error('This browser cannot compute SHA-256 here (it needs https or the app).');
    const bytes = new TextEncoder().encode(text);
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const hashValue = (v) => sha256(stable(v === undefined ? null : v));
  function newId() {
    const a = new Uint8Array(8);
    globalThis.crypto.getRandomValues(a);
    return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const isText = (v) => typeof v === 'string';

  // ---------- version vectors ----------
  function compareVV(a = {}, b = {}) {
    let aBigger = false, bBigger = false;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[k] || 0, y = b[k] || 0;
      if (x > y) aBigger = true;
      if (y > x) bBigger = true;
    }
    if (aBigger && bBigger) return 'concurrent';
    if (aBigger) return 'a';
    if (bBigger) return 'b';
    return 'equal';
  }
  function maxVV(a = {}, b = {}) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] || 0, v);
    return out;
  }
  const dominates = (a, b) => { const c = compareVV(a, b); return c === 'a' || c === 'equal'; };

  // ---------- paragraph 3-way merge ----------
  const paragraphs = (t) => String(t || '').replace(/\r/g, '').split(/\n[ \t]*\n/);
  function diffHunks(base, other) {
    // LCS on paragraphs -> hunks {start, end, lines} meaning base[start..end) becomes lines.
    const n = base.length, m = other.length;
    if (n * m > 25e6) return null; // too big to align; caller treats as conflict
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      dp[i][j] = base[i] === other[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const hunks = [];
    let i = 0, j = 0, cur = null;
    while (i < n || j < m) {
      if (i < n && j < m && base[i] === other[j]) {
        if (cur) { hunks.push(cur); cur = null; }
        i++; j++;
      } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
        cur = cur || { start: i, end: i, lines: [] };
        cur.lines.push(other[j++]);
      } else {
        cur = cur || { start: i, end: i, lines: [] };
        i++; cur.end = i;
      }
    }
    if (cur) hunks.push(cur);
    return hunks;
  }
  function merge3(baseText, aText, bText) {
    if (aText === bText) return { ok: true, text: aText };
    if (aText === baseText) return { ok: true, text: bText };
    if (bText === baseText) return { ok: true, text: aText };
    const base = paragraphs(baseText);
    const ha = diffHunks(base, paragraphs(aText)), hb = diffHunks(base, paragraphs(bText));
    if (!ha || !hb) return { ok: false };
    const all = ha.map((h) => ({ ...h, side: 'a' })).concat(hb.map((h) => ({ ...h, side: 'b' })))
      .sort((x, y) => x.start - y.start || x.end - y.end);
    const out = [];
    let pos = 0;
    for (let k = 0; k < all.length; k++) {
      const h = all[k], next = all[k + 1];
      if (next) {
        const overlap = next.start < h.end || (next.start === h.start && (next.end === h.end || h.start === h.end || next.start === next.end));
        if (overlap) {
          const same = next.start === h.start && next.end === h.end && next.lines.join('\u0000') === h.lines.join('\u0000');
          if (!same) return { ok: false };
          k++; // identical edit on both sides
        }
      }
      out.push(...base.slice(pos, h.start), ...h.lines);
      pos = h.end;
    }
    out.push(...base.slice(pos));
    return { ok: true, text: out.join('\n\n') };
  }

  // ---------- journal ----------
  function newJournal(deviceName) {
    return { format: FORMAT + '-journal', v: VERSION, deviceId: newId(), deviceName: deviceName || 'Device', workspaceId: newId(), records: {}, peers: {} };
  }
  // Notes local edits made since the last sync (hash changed -> bump our counter).
  async function refresh(journal, workspace) {
    const ids = new Set([...Object.keys(workspace), ...Object.keys(journal.records)]);
    for (const id of ids) {
      const value = Object.prototype.hasOwnProperty.call(workspace, id) ? workspace[id] : null;
      const hash = await hashValue(value);
      const rec = journal.records[id];
      if (!rec) {
        if (value === null) continue;
        journal.records[id] = { hash, vv: { [journal.deviceId]: 1 }, time: Date.now() }; // no base until first synced
      } else if (rec.hash !== hash) {
        rec.vv = { ...rec.vv, [journal.deviceId]: (rec.vv[journal.deviceId] || 0) + 1 };
        rec.hash = hash;
        rec.time = Date.now();
        // base stays: it is the last *synced* text, needed for a later 3-way merge
      }
    }
    return journal;
  }

  async function exportBundle(journal, workspace, options = {}) {
    await refresh(journal, workspace);
    const peerKnows = (options.peerId && journal.peers[options.peerId]) || {};
    const records = {};
    for (const [id, rec] of Object.entries(journal.records)) {
      if (!options.full && peerKnows[id] && dominates(peerKnows[id], rec.vv)) continue;
      const value = Object.prototype.hasOwnProperty.call(workspace, id) ? workspace[id] : null;
      const out = { vv: rec.vv, hash: rec.hash, time: rec.time, value };
      // The sender's last synced text lets the receiver find a common ancestor for a merge.
      if (isText(rec.base) && rec.base !== value) { out.base = rec.base; out.baseVV = rec.baseVV; }
      records[id] = out;
    }
    // Version vectors of everything the sender has: tells the receiver what not to send back.
    const state = {};
    for (const [id, rec] of Object.entries(journal.records)) state[id] = rec.vv;
    const body = { format: FORMAT, v: VERSION, workspaceId: journal.workspaceId, from: { id: journal.deviceId, name: journal.deviceName }, createdAt: new Date().toISOString(), full: !!options.full || !options.peerId, state, records };
    body.checksum = await sha256(stable({ records, state }));
    return body;
  }

  async function validateBundle(bundle) {
    if (!bundle || bundle.format !== FORMAT || bundle.v !== VERSION || typeof bundle.records !== 'object' || !bundle.from || !bundle.from.id)
      throw new Error('This file is not a DAMPY sync file.');
    if (typeof bundle.state !== 'object' || bundle.state === null) throw new Error('This file is not a DAMPY sync file.');
    if (bundle.checksum !== await sha256(stable({ records: bundle.records, state: bundle.state }))) throw new Error('The sync file is damaged (checksum mismatch).');
    for (const [id, r] of Object.entries(bundle.records)) {
      if (!/^[a-z]+(\/[A-Za-z0-9_.:-]{1,120}){0,3}$/.test(id)) throw new Error('Unexpected record name: ' + id.slice(0, 60));
      if (!r || typeof r.vv !== 'object' || await hashValue(r.value) !== r.hash) throw new Error('Record ' + id + ' is damaged.');
      if (r.base !== undefined && (!isText(r.base) || typeof r.baseVV !== 'object')) throw new Error('Record ' + id + ' is damaged.');
    }
    return bundle;
  }

  // A text both sides descend from: the local or the remote last-synced text, whichever is valid and newest.
  function commonBase(rec, r) {
    const candidates = [];
    if (isText(rec.base) && rec.baseVV) candidates.push({ text: rec.base, vv: rec.baseVV });
    if (isText(r.base) && r.baseVV) candidates.push({ text: r.base, vv: r.baseVV });
    const valid = candidates.filter((c) => dominates(rec.vv, c.vv) && dominates(r.vv, c.vv));
    valid.sort((x, y) => (compareVV(x.vv, y.vv) === 'a' ? -1 : compareVV(x.vv, y.vv) === 'b' ? 1 : 0));
    return valid.length ? valid[0].text : null;
  }

  // Works out what importing would change, without touching anything.
  async function planImport(journal, workspace, bundle) {
    await validateBundle(bundle);
    await refresh(journal, workspace);
    const changes = [];
    for (const [id, r] of Object.entries(bundle.records)) {
      const rec = journal.records[id];
      const local = Object.prototype.hasOwnProperty.call(workspace, id) ? workspace[id] : null;
      if (!rec) { if (r.value !== null) changes.push({ id, kind: 'add', value: r.value, remote: r }); else changes.push({ id, kind: 'note', remote: r }); continue; }
      const cmp = compareVV(r.vv, rec.vv);
      if (cmp === 'equal' || cmp === 'b') { changes.push({ id, kind: 'note', remote: r }); continue; }
      if (cmp === 'a') { changes.push({ id, kind: r.value === null ? 'delete' : 'update', value: r.value, remote: r }); continue; }
      // concurrent edits
      if (rec.hash === r.hash) { changes.push({ id, kind: 'same', remote: r }); continue; }
      const base = commonBase(rec, r);
      if (isText(local) && isText(r.value) && base !== null) {
        const m = merge3(base, local, r.value);
        if (m.ok) { changes.push({ id, kind: 'merge', value: m.text, remote: r }); continue; }
      }
      // Newer edit wins; equal clocks fall back to the device id, so both devices pick the same winner
      // even when they import each other's files at the same time.
      const remoteWins = (r.time || 0) > (rec.time || 0) || ((r.time || 0) === (rec.time || 0) && String(bundle.from.id) > String(journal.deviceId));
      changes.push({ id, kind: 'conflict', value: remoteWins ? r.value : local, loser: remoteWins ? local : r.value, loserFrom: remoteWins ? journal.deviceName : bundle.from.name, remote: r });
    }
    return {
      from: bundle.from, sameWorkspace: bundle.workspaceId === journal.workspaceId || Object.keys(journal.records).length === 0, changes,
      summary: changes.reduce((s, c) => (s[c.kind] = (s[c.kind] || 0) + 1, s), {})
    };
  }

  // Applies a plan to a copy of the workspace and updates the journal.
  async function applyImport(journal, workspace, bundle, plan) {
    const next = { ...workspace };
    if (Object.keys(journal.records).length === 0) journal.workspaceId = bundle.workspaceId;
    const known = journal.peers[bundle.from.id] = journal.peers[bundle.from.id] || {};
    for (const [id, vv] of Object.entries(bundle.state || {})) known[id] = maxVV(known[id], vv);
    for (const c of plan.changes) {
      const r = c.remote;
      known[c.id] = maxVV(known[c.id], r.vv);
      const rec = journal.records[c.id];
      const setValue = (v) => { if (v === null) delete next[c.id]; else next[c.id] = v; };
      if (c.kind === 'add' || c.kind === 'update' || c.kind === 'delete') {
        setValue(c.kind === 'delete' ? null : c.value);
        const keep = isText(c.value) && c.value.length <= MAX_BASE_CHARS;
        journal.records[c.id] = { hash: r.hash, vv: { ...r.vv }, time: r.time, base: keep ? c.value : undefined, baseVV: keep ? { ...r.vv } : undefined };
      } else if (c.kind === 'same' || (c.kind === 'note' && rec)) {
        if (rec) {
          if (c.kind === 'same' && isText(next[c.id])) { rec.vv = maxVV(rec.vv, r.vv); rec.base = next[c.id]; rec.baseVV = { ...rec.vv }; }
          else if (compareVV(r.vv, rec.vv) === 'equal' && isText(next[c.id])) { rec.base = next[c.id]; rec.baseVV = { ...rec.vv }; }
          else rec.vv = maxVV(rec.vv, r.vv);
        }
      } else if (c.kind === 'merge' || c.kind === 'conflict') {
        setValue(c.value);
        if (c.kind === 'conflict' && c.loser !== null && c.loser !== undefined) {
          // Named after the content, so two devices that save the same losing version (files swapped
          // at the same time) create one copy, not two.
          const copyId = 'conflict/' + c.id.replace(/\//g, '.') + '/' + (await hashValue(c.loser)).slice(0, 16);
          if (!Object.prototype.hasOwnProperty.call(next, copyId)) next[copyId] = { from: c.loserFrom, value: c.loser };
        }
        const vv = maxVV(rec.vv, r.vv);
        vv[journal.deviceId] = (vv[journal.deviceId] || 0) + 1; // the result is a new local version
        // The sender still has its own version, so that is the shared ancestor from now on.
        const keep = isText(r.value) && r.value.length <= MAX_BASE_CHARS;
        journal.records[c.id] = { hash: await hashValue(c.value), vv, time: Date.now(), base: keep ? r.value : undefined, baseVV: keep ? { ...r.vv } : undefined };
      }
    }
    await refresh(journal, next); // picks up conflict copies as new local records
    return next;
  }

  return { FORMAT, VERSION, stable, sha256, hashValue, compareVV, maxVV, merge3, newJournal, refresh, exportBundle, validateBundle, planImport, applyImport };
});
