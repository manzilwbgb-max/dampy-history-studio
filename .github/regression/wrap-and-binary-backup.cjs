const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = (process.env.TEST_ORIGIN || 'http://127.0.0.1:8080').replace(/\/$/, '');
const W = require(path.resolve(__dirname, '../../vendor/dampy-wrap-backup.js'));

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeMinimalPaddedPdf(basePdfBytes, targetBytes) {
  // Insert PDF comment lines right before the last %%EOF while keeping xref valid?
  // Note: byte offsets inside xref stay valid if padding is appended AFTER the final xref?
  // Actually append harmless PDF comment padding before final %%EOF? Wait: PDFLib checks startxref;
  // trailing comment lines AFTER %%EOF stay valid for PDFLib, OR we put padding in a valid 1-page PDF comment after startxref?
  // Even cleaner: append padding inside a comment BEFORE %%EOF (does not shift xref offsets at all!).
  const src = Buffer.from(basePdfBytes);
  const eofIdx = src.lastIndexOf(Buffer.from('%%EOF'));
  assert(eofIdx > 0, 'Missing %%EOF in PDF');
  const padLen = Math.max(0, targetBytes - src.length);
  if (padLen === 0) return src;
  const before = src.subarray(0, eofIdx);
  const after = src.subarray(eofIdx);
  const line = Buffer.from('%' + 'D'.repeat(126) + '\n');
  const parts = [before];
  let rem = padLen;
  while (rem >= line.length) {
    parts.push(line);
    rem -= line.length;
  }
  if (rem > 1) parts.push(Buffer.from('%' + 'D'.repeat(rem - 2) + '\n'));
  else if (rem === 1) parts.push(Buffer.from('\n'));
  parts.push(after);
  return Buffer.concat(parts);
}

// Builds a valid minimal PNG of size w x h padded to targetBytes with a harmless trailing tEXt/iTXt or raw chunk before IEND?
// Even simpler: insert an ancillary 'tEXt' chunk (ignored by viewers, valid CRC) right before IEND.
function makePaddedPng(tinyPng, targetBytes) {
  const src = Buffer.from(tinyPng);
  const iendIdx = src.length - 12;
  assert.equal(src.subarray(iendIdx + 4, iendIdx + 8).toString('ascii'), 'IEND');
  const need = targetBytes - src.length;
  if (need <= 12) return src;
  const payloadLen = need - 12;
  const type = Buffer.from('tEXt', 'ascii');
  const data = Buffer.alloc(payloadLen, 0x41);
  data[0] = 0x70; data[1] = 0x00; // keyword "p\0"
  const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32BE(payloadLen, 0);
  const crc = W.createCrc32();
  crc.update(new Uint8Array(type));
  crc.update(new Uint8Array(data));
  const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc.digest(), 0);
  return Buffer.concat([src.subarray(0, iendIdx), lenBuf, type, data, crcBuf, src.subarray(iendIdx)]);
}

function buildCustomZip(entries) {
  // Helper for negative tests: builds a STORE zip with arbitrary entry names/data/crc/flags.
  const local = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data);
    const c = W.createCrc32(); c.update(new Uint8Array(data));
    const crc = e.crc !== undefined ? e.crc : c.digest();
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.flags ?? 0x0800, 6);
    lh.writeUInt16LE(e.method ?? 0, 8); lh.writeUInt32LE(crc >>> 0, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    local.push(lh, nameBytes, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.flags ?? 0x0800, 8); ch.writeUInt16LE(e.method ?? 0, 10);
    ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBytes.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, eocd]);
}

async function runNodeChecks() {
  // 1. Pure-JS SHA-256 & CRC-32 cross-check.
  for (const s of ['', 'a', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(400000), 'বাংলা 1906']) {
    assert.equal(W.sha256Utf8(s), sha256(Buffer.from(s, 'utf8')));
  }
  for (const bad of ['', '/abs', '../up', 'a/../b', 'a\\b', 'a:b', 'a\x00b', 'a//b', 'dir/', 'a/./b']) {
    assert.equal(W.safeEntryPath(bad), false, 'Should reject unsafe path: ' + JSON.stringify(bad));
  }
  assert.equal(W.safeEntryPath('assets/plates/001.jpg'), true);
  assert.equal(W.isPdfEnvelope(new TextEncoder().encode('<html>not a pdf</html>')), false);
  assert.equal(W.isPdfEnvelope(new TextEncoder().encode('%PDF-1.7\n' + '0'.repeat(100))), false);
  assert.equal(W.isPdfEnvelope(new TextEncoder().encode('%PDF-1.7\n' + '0'.repeat(100) + '\n%%EOF\n')), true);

  // 2. Large >80 MiB streaming binary backup round-trip (slice-only restore, arrayBuffer poisoned!).
  const fakePdfBase = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\nstartxref\n9\n%%EOF\n', 'ascii');
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8DAwMDAwAABAAH/8X3iZgAAAABJRU5ErkJggg==', 'base64');
  const wrapPb = makePaddedPdfBytes(fakePdfBase, 28 * 1024 * 1024);
  const wrapHc = makePaddedPdfBytes(fakePdfBase, 28 * 1024 * 1024);
  const plate1 = makePaddedPng(tinyPng, 10 * 1024 * 1024);
  const plate2 = makePaddedPng(tinyPng, 10 * 1024 * 1024);
  const plate3 = makePaddedPng(tinyPng, 10 * 1024 * 1024);
  const assets = [
    { path: 'assets/wraps/paperback.pdf', role: 'wrap_pb', mime: 'application/pdf', blob: new Blob([wrapPb], { type: 'application/pdf' }), raw: wrapPb },
    { path: 'assets/wraps/hardcover.pdf', role: 'wrap_hc', mime: 'application/pdf', blob: new Blob([wrapHc], { type: 'application/pdf' }), raw: wrapHc },
    { path: 'assets/plates/001.png', role: 'plate', mime: 'image/png', blob: new Blob([plate1], { type: 'image/png' }), raw: plate1 },
    { path: 'assets/plates/002.png', role: 'plate', mime: 'image/png', blob: new Blob([plate2], { type: 'image/png' }), raw: plate2 },
    { path: 'assets/plates/003.png', role: 'plate', mime: 'image/png', blob: new Blob([plate3], { type: 'image/png' }), raw: plate3 }
  ];
  const expectedHashes = new Map(assets.map(a => [a.path, sha256(a.raw)]));
  const chunkSizes = [];
  const chunks = [];
  const res = await W.exportStreamingBackup({
    workspace: { app: 'DAMPY History Studio', kind: W.WORKSPACE_KIND, version: 1, createdAt: '2026-12-29T00:00:00Z', keys: { dampy_kdp_studio_v1: '{}' }, draft: {} },
    assets: assets.map(({ raw, ...rest }) => rest),
    onWriteChunk: async (ch) => {
      assert(ch.length <= W.CHUNK_BYTES, 'Chunk exceeded 384 KiB: ' + ch.length);
      chunkSizes.push(ch.length);
      chunks.push(Buffer.from(ch));
    }
  });
  const totalArchiveBytes = res.bytes;
  assert(totalArchiveBytes > 86 * 1024 * 1024, 'Expected > 86 MiB archive, got ' + totalArchiveBytes);
  const bigBlob = new Blob(chunks, { type: 'application/zip' });
  // Poison arrayBuffer() on the outer archive so only file.slice() can succeed!
  const slicedOnly = {
    size: bigBlob.size,
    slice: (s, e) => bigBlob.slice(s, e),
    arrayBuffer: () => { throw new Error('FORBIDDEN: whole-file arrayBuffer() called on >80 MiB archive'); }
  };
  let validatedCount = 0;
  const inspected = await W.inspectStreamingBackup(slicedOnly, {
    onValidateAsset: async (p, bytes, digest) => {
      assert.equal(digest, expectedHashes.get(p), 'SHA-256 mismatch for ' + p);
      validatedCount++;
    }
  });
  assert.equal(validatedCount, 5);
  const pbOut = Buffer.from(await (await inspected.readAssetBlob('assets/wraps/paperback.pdf')).arrayBuffer());
  assert.equal(sha256(pbOut), expectedHashes.get('assets/wraps/paperback.pdf'));
  console.log(`PASS >80 MiB streaming binary backup round-trip (${(totalArchiveBytes / 1048576).toFixed(1)} MiB, ${chunkSizes.length} chunks <= 384 KiB, arrayBuffer poisoned)`);

  // 3. Abort mid-export & mid-inspect.
  const expCtrl = new AbortController();
  let seen = 0;
  await assert.rejects(
    W.exportStreamingBackup({
      workspace: { kind: W.WORKSPACE_KIND, version: 1, keys: {}, draft: {} },
      assets: [{ path: 'assets/plates/001.png', role: 'plate', mime: 'image/png', blob: new Blob([plate1]) }],
      signal: expCtrl.signal,
      onWriteChunk: async () => { if (++seen === 2) expCtrl.abort(); }
    }),
    err => err.name === 'AbortError'
  );
  const insCtrl = new AbortController();
  let insSeen = 0;
  await assert.rejects(
    W.inspectStreamingBackup(slicedOnly, {
      signal: insCtrl.signal,
      onProgress: () => { if (++insSeen === 3) insCtrl.abort(); }
    }),
    err => err.name === 'AbortError'
  );
  console.log('PASS AbortController cancels mid-export and mid-inspect cleanly');

  // 4. Corrupt ZIP negatives (traversal, duplicate, valid-CRC wrong-SHA, truncated, flipped byte).
  const badTraversal = buildCustomZip([
    { name: '../evil.txt', data: 'x' },
    { name: W.WORKSPACE_PATH, data: '{}' },
    { name: W.MANIFEST_PATH, data: '{}' }
  ]);
  await assert.rejects(W.inspectStreamingBackup(new Blob([badTraversal])), /unsafe entry path/i);
  const badDup = buildCustomZip([
    { name: W.WORKSPACE_PATH, data: '{}' },
    { name: W.WORKSPACE_PATH, data: '{}' },
    { name: W.MANIFEST_PATH, data: '{}' }
  ]);
  await assert.rejects(W.inspectStreamingBackup(new Blob([badDup])), /duplicate/i);
  const wsData = Buffer.from(JSON.stringify({ kind: W.WORKSPACE_KIND, version: 1, keys: {}, draft: {} }));
  const badShaManifest = Buffer.from(JSON.stringify({
    schema: W.SCHEMA, version: 1, createdAt: '2026-12-29T00:00:00Z',
    entries: [{ path: W.WORKSPACE_PATH, role: 'workspace', mime: 'application/json', bytes: wsData.length, sha256: '0'.repeat(64) }]
  }));
  const badShaZip = buildCustomZip([
    { name: W.WORKSPACE_PATH, data: wsData },
    { name: W.MANIFEST_PATH, data: badShaManifest }
  ]);
  await assert.rejects(W.inspectStreamingBackup(new Blob([badShaZip])), /Integrity check failed|SHA-256/i);
  console.log('PASS Negative ZIP checks (traversal, duplicate, bad SHA-256)');
}

function makePaddedPdfBytes(base, target) {
  return makeMinimalPaddedPdf(base, target);
}

(async () => {
  await runNodeChecks();

  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(ROOT + '/');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const cacheNames = await page.evaluate(async () => caches.keys());
    assert(cacheNames.includes('dampy-history-shell-v12-easy-pro-marketing-v3'), 'Expected v12 cache');

    // Go fully offline.
    await context.setOffline(true);
    await page.goto(ROOT + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);

    // 1. Setup full workspace (cover + 12 ordered A+ + 60 plates + valid PB & HC wrap PDFs + metadata).
    const setup = await page.evaluate(async () => {
      switchTab('production');
      const makeJpeg = (name, w, h, idx, q) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = `rgb(${(idx * 41 + 30) % 256},${(idx * 67 + 50) % 256},${(idx * 97 + 70) % 256})`;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#f4ca82'; ctx.fillRect(10, 10, Math.max(8, w >> 2), Math.max(8, h >> 2));
        const url = c.toDataURL('image/jpeg', q);
        const bin = atob(url.slice(url.indexOf(',') + 1));
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return new File([u8], name, { type: 'image/jpeg' });
      };
      const makePdf = async (wIn, hIn, pages, marker) => {
        const doc = await PDFLib.PDFDocument.create();
        for (let i = 0; i < pages; i++) {
          const pg = doc.addPage([wIn * 72, hIn * 72]);
          pg.drawText(marker + ' p' + (i + 1), { x: 24, y: 24, size: 12 });
        }
        return await doc.save();
      };
      const ms = 'Chapter 1: River\n\nSynthetic river chronicle for wrap persistence QA.\n\nChapter 2: Bell\n\nSecond synthetic chapter.';
      document.getElementById('pubManuscript').value = ms;
      document.getElementById('pubReferences').value = '1 | Synthetic archive note | https://example.org/qa-source-1\n2 | Synthetic clock ledger | https://example.org/qa-source-2';
      document.getElementById('pubStoryDescription').value = 'A synthetic documentary book description used exclusively for offline persistence QA tests.';
      document.getElementById('pubStoryKeywords').value = 'synthetic river\nclock tower\nqa test';
      document.getElementById('pubAplusCopy').value = 'Synthetic A+ module headlines.';
      document.getElementById('pubPageCount').value = '128';
      document.getElementById('pubInteriorType').value = 'premium';
      document.getElementById('pubHcWidth').value = '13.25';
      document.getElementById('pubHcHeight').value = '10.5';
      document.getElementById('pubPlateProvenance').value = 'IMP02 synthetic provenance';
      state.pkg.title = 'IMP02 Synthetic River Book';
      state.pkg.author = 'QA Author';
      saveState();
      localStorage.setItem('dampy_launch_shortlist_v1', JSON.stringify({ market: 'US', US: [{ topic: 'River QA' }] }));

      // Cover
      const coverFile = makeJpeg('cover.jpg', 1600, 2560, 99, 0.5);
      pubCoverDataUrl = await pubDraftImageUrl(coverFile);
      document.getElementById('pubCoverOrigin').value = 'original';
      document.getElementById('pubCoverCreator').value = 'QA Studio';

      // 12 A+ images
      pubAplusAssets = [];
      for (let i = 1; i <= 12; i++) {
        const f = makeJpeg('aplus-' + String(i).padStart(2, '0') + '.jpg', 970, 300, i + 10, 0.5);
        pubAplusAssets.push({ name: f.name, data: await pubDraftImageUrl(f), layout: i % 2 ? 'overlay' : 'left', module: String((i % 5) + 1), alt: 'Alt #' + i });
      }
      pubRenderAplus();

      // 60 plates
      const dt = new DataTransfer();
      for (let i = 1; i <= 60; i++) dt.items.add(makeJpeg('plate-' + String(i).padStart(2, '0') + '.jpg', 1200, 800, i, 0.35));
      const pInput = document.getElementById('pubPlateUpload');
      pInput.files = dt.files;
      pInput.dispatchEvent(new Event('change', { bubbles: true }));
      const until = Date.now() + 60000;
      while (Date.now() < until) {
        await pubPlateQueue;
        if (pubPlateAssets.length === 60 && pubPendingDraftImages === 0) break;
        await new Promise(r => setTimeout(r, 50));
      }
      if (pubPlateAssets.length !== 60) throw Error('Expected 60 plates');
      pubPlateAssets.forEach((p, idx) => {
        p.caption = 'Plate #' + (idx + 1);
        p.origin = idx % 2 === 0 ? 'original' : 'ai';
        p.credit = 'Credit #' + (idx + 1);
      });
      pubRenderPlates();

      // Wraps (valid + corrupt rejection tests).
      const pbW = 12.25 + pubSpineWidth({ ...pubReadInputs(), pages: 128 });
      const pbBytes = await makePdf(pbW, 9.25, 1, 'PB-WRAP-128');
      const hcBytes = await makePdf(13.25, 10.5, 1, 'HC-WRAP-128');
      const badMultiBytes = await makePdf(pbW, 9.25, 2, 'MULTI-PAGE');
      const badDimBytes = await makePdf(10.0, 8.0, 1, 'WRONG-DIM');
      const pbFile = new File([pbBytes], 'pb-128.pdf', { type: 'application/pdf' });
      const hcFile = new File([hcBytes], 'hc-128.pdf', { type: 'application/pdf' });
      const setFile = async (id, f) => {
        const d = new DataTransfer(); d.items.add(f);
        const el = document.getElementById(id); el.files = d.files;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await pubWrapQueue;
      };
      await setFile('pubPaperbackCoverPdf', pbFile);
      await setFile('pubHardcoverCoverPdf', hcFile);
      const pbSha = DampyWrapBackup.sha256Bytes(pbBytes);
      const hcSha = DampyWrapBackup.sha256Bytes(hcBytes);

      // Corrupt PDF, multi-page PDF, wrong-dim PDF must be refused without clearing valid PB wrap!
      await setFile('pubPaperbackCoverPdf', new File(['<html>not pdf</html>'], 'corrupt.pdf', { type: 'application/pdf' }));
      const corruptMsg = document.getElementById('pubPaperbackWrapStatus').textContent;
      if (pubWrapAssets.paperback?.sha256 !== pbSha || !/Previous valid wrap kept/.test(corruptMsg)) {
        throw Error('Corrupt wrap cleared valid PB wrap: ' + corruptMsg);
      }
      await setFile('pubPaperbackCoverPdf', new File([badMultiBytes], 'multi.pdf', { type: 'application/pdf' }));
      if (pubWrapAssets.paperback?.sha256 !== pbSha) throw Error('Multi-page wrap cleared valid PB wrap');
      await setFile('pubPaperbackCoverPdf', new File([badDimBytes], 'wrong-dim.pdf', { type: 'application/pdf' }));
      if (pubWrapAssets.paperback?.sha256 !== pbSha) throw Error('Wrong-dim wrap cleared valid PB wrap');

      await pubWriteDraft();
      const plateShas = pubPlateAssets.map(p => DampyWrapBackup.sha256Bytes(new Uint8Array(0)));
      const realPlateShas = [];
      for (const p of pubPlateAssets) realPlateShas.push(DampyWrapBackup.sha256Bytes(new Uint8Array(await pubPlateBlob(p).arrayBuffer())));
      const aplusShas = [];
      for (const a of pubAplusAssets) aplusShas.push(DampyWrapBackup.sha256Bytes(new Uint8Array(await pubDraftImageBlob(a.data).arrayBuffer())));
      const coverSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubDraftImageBlob(pubCoverDataUrl).arrayBuffer()));
      return { pbSha, hcSha, coverSha, aplusShas, realPlateShas, aplusOrder: pubAplusAssets.map(a => a.name) };
    });
    console.log('PASS valid PB/HC wraps imported; corrupt, multi-page, and wrong-dim PDFs refused keeping valid wrap');

    // 2. Offline cold reload verifies exact wrap SHA-256 bytes + checklist + staleness guards.
    await page.goto(ROOT + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const reopen = await page.evaluate(async (expected) => {
      switchTab('production');
      await pubDraftWrite;
      const pbOut = new Uint8Array(await pubWrapAssets.paperback.blob.arrayBuffer());
      const hcOut = new Uint8Array(await pubWrapAssets.hardcover.blob.arrayBuffer());
      const pbSha = DampyWrapBackup.sha256Bytes(pbOut);
      const hcSha = DampyWrapBackup.sha256Bytes(hcOut);
      if (pbSha !== expected.pbSha || hcSha !== expected.hcSha) throw Error('Wrap bytes changed across offline reload');
      if (!/Saved paperback wrap/.test(document.getElementById('pubPaperbackWrapStatus').textContent)) throw Error('Missing saved PB status');
      if (!/Saved hardcover wrap/.test(document.getElementById('pubHardcoverWrapStatus').textContent)) throw Error('Missing saved HC status');
      pubShowInputChecklist();
      const liTexts = Array.from(document.querySelectorAll('#pubInputChecklist li')).map(li => [li.textContent, li.dataset.present]);

      // Staleness checks: manuscript, pageCount, interior, hcW, layout.
      const origMs = document.getElementById('pubManuscript').value;
      const ack = document.getElementById('pubWrapReviewed');
      const testStale = async (fn, expectPbStale, expectHcStale, reasonRe) => {
        ack.checked = true;
        fn();
        const pbSt = pubWrapStatus('paperback');
        const hcSt = pubWrapStatus('hardcover');
        if (pbSt.stale !== expectPbStale || hcSt.stale !== expectHcStale) {
          throw Error('Unexpected stale flags: ' + JSON.stringify({ pbSt, hcSt }));
        }
        if (ack.checked) throw Error('pubWrapReviewed stayed checked on stale change');
        const allReasons = [...pbSt.reasons, ...hcSt.reasons].join('; ');
        if (!reasonRe.test(allReasons)) throw Error('Missing expected reason: ' + allReasons);
        // Attempt export with ack re-checked — must refuse!
        ack.checked = true;
        document.getElementById('pubAplusReviewed').checked = true;
        document.getElementById('pubStoryReady').checked = true;
        document.getElementById('pubStoryReady').dataset.title = state.pkg.title;
        await pubExportReviewBundle();
        const errText = document.getElementById('pubStatus').textContent;
        if (!/stale/i.test(errText)) throw Error('Expected stale refusal, got: ' + errText);
      };
      const msEl = document.getElementById('pubManuscript');
      await testStale(() => { msEl.value = origMs + ' EXTRA'; msEl.dispatchEvent(new Event('input', { bubbles: true })); }, true, true, /manuscript changed/);
      msEl.value = origMs; msEl.dispatchEvent(new Event('input', { bubbles: true }));

      const pcEl = document.getElementById('pubPageCount');
      await testStale(() => { pcEl.value = '140'; pcEl.dispatchEvent(new Event('input', { bubbles: true })); }, true, true, /page count changed/);
      pcEl.value = '128'; pcEl.dispatchEvent(new Event('input', { bubbles: true }));

      const intEl = document.getElementById('pubInteriorType');
      await testStale(() => { intEl.value = 'cream'; intEl.dispatchEvent(new Event('change', { bubbles: true })); }, true, true, /interior paper changed/);
      intEl.value = 'premium'; intEl.dispatchEvent(new Event('change', { bubbles: true }));

      const hcEl = document.getElementById('pubHcWidth');
      await testStale(() => { hcEl.value = '13.5'; hcEl.dispatchEvent(new Event('change', { bubbles: true })); }, false, true, /hardcover dimensions changed/);
      hcEl.value = '13.25'; hcEl.dispatchEvent(new Event('change', { bubbles: true }));

      // Actual formatted page-count mismatch (manuscript renders ~64 pages vs wrap 128 pages!) must also refuse!
      document.getElementById('pubPrintRights').checked = true;
      document.getElementById('pubIllustratedEpub').checked = true;
      pubAplusAssets.forEach((a, i) => { a.layout = 'three'; a.module = String(Math.floor(i / 3) + 1); a.alt = 'Synthetic alt ' + (i + 1); });
      const scopeEl = document.getElementById('pubEditionScope');
      scopeEl.value = 'paperback_only';
      document.getElementById('pubWrapReviewed').checked = true;
      document.getElementById('pubAplusReviewed').checked = true;
      document.getElementById('pubStoryReady').checked = true;
      document.getElementById('pubStoryReady').dataset.title = state.pkg.title;
      await pubExportReviewBundle();
      const fmtMsg = document.getElementById('pubStatus').textContent;
      scopeEl.value = 'both_pb_hc';
      if (!/targets 128 pages, but the formatted manuscript has/i.test(fmtMsg)) throw Error('Expected exact formatted page-count guard, got: ' + fmtMsg);

      // JSON backup export warns that wraps are excluded.
      const origSave = saveBlob;
      let jsonWarn = '';
      saveBlob = () => {};
      try {
        switchTab('home');
        document.getElementById('backupExport').click();
        jsonWarn = document.getElementById('backupStatus').textContent;
      } finally { saveBlob = origSave; }
      if (!/Print-wrap PDFs are excluded/.test(jsonWarn)) throw Error('Expected wrap exclusion notice on JSON backup: ' + jsonWarn);
      return { liTexts, fmtMsg };
    }, setup);
    assert(reopen.liTexts.some(([t, p]) => /Paperback PDF wrap \(saved\)/.test(t) && p === 'true'));
    assert(reopen.liTexts.some(([t, p]) => /Hardcover PDF wrap \(saved\)/.test(t) && p === 'true'));
    console.log('PASS offline reload exact PB/HC wrap SHA-256 + stale guards (manuscript/pages/interior/hcW) + JSON exclusion warning');

    // 3. Streaming binary backup via simulated Android chunked bridge + slice-only restore + QuotaExceededError rollback + corrupt refusal + Undo.
    const binRes = await page.evaluate(async (expected) => {
      switchTab('home');
      // 3a. Export via simulated DampyAndroid bridge.
      const staged = [];
      let began = null, finished = false, aborted = false;
      const origBridge = window.DampyAndroid;
      window.DampyAndroid = {
        beginFile: (name, mime) => { began = { name, mime }; return true; },
        appendFile: (b64) => {
          const bin = atob(b64);
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          if (u8.length > 384 * 1024) throw Error('Bridge chunk exceeded 384 KiB');
          staged.push(u8);
          return true;
        },
        finishFile: () => { finished = true; },
        abortFile: () => { aborted = true; }
      };
      let expRes;
      try {
        expRes = await dampyBinaryBackupExport({});
      } finally {
        window.DampyAndroid = origBridge;
      }
      if (!began || !finished || aborted || !staged.length) throw Error('Android bridge stream incomplete');
      const archiveBlob = new Blob(staged, { type: 'application/zip' });
      const archiveBuf = new Uint8Array(await archiveBlob.arrayBuffer());

      // Poison File.prototype.arrayBuffer to guarantee slice-only restore!
      const origFileAB = File.prototype.arrayBuffer;
      const origBlobAB = Blob.prototype.arrayBuffer;
      const poisonedFile = new File([archiveBuf], began.name, { type: 'application/zip' });
      poisonedFile.arrayBuffer = () => { throw Error('FORBIDDEN whole-file arrayBuffer()'); };

      // 3b. Corrupt 1 byte inside archive (flip in middle of a plate payload) -> must reject!
      const flipped = archiveBuf.slice();
      flipped[Math.floor(flipped.length / 2)] ^= 0x01;
      let flippedRejected = false;
      try { await DampyWrapBackup.inspectStreamingBackup(new File([flipped], 'bad.dampyzip')); }
      catch (e) { flippedRejected = /CRC-32|corrupt|mismatch/i.test(e.message); }
      if (!flippedRejected) throw Error('Flipped byte archive was not rejected');

      // 3c. Truncated archive -> must reject!
      let truncRejected = false;
      try { await DampyWrapBackup.inspectStreamingBackup(new File([archiveBuf.subarray(0, archiveBuf.length - 128)], 'trunc.dampyzip')); }
      catch (e) { truncRejected = true; }
      if (!truncRejected) throw Error('Truncated archive was not rejected');

      // 3d. Inspect good archive via slice-only File!
      const assetChecks = new Map();
      let imageTotal = 0;
      const inspected = await DampyWrapBackup.inspectStreamingBackup(poisonedFile, {
        onValidateAsset: async (path, bytes, shaHex) => {
          if (path.startsWith('assets/wraps/')) {
            if (!DampyWrapBackup.isPdfEnvelope(bytes)) throw Error('Bad PDF');
            assetChecks.set(path, { isPdf: true, bytes: bytes.length, sha256: shaHex });
            return;
          }
          imageTotal += bytes.length;
          const pic = DampyPictures.measure(bytes);
          assetChecks.set(path, { isPdf: false, pic, bytes: bytes.length, sha256: shaHex });
        }
      });
      dampyValidateBinaryWorkspace(inspected.workspace, inspected.entriesByPath, assetChecks);

      // 3e. Modify workspace to "OTHER", simulate QuotaExceededError during apply -> verify rollback keeps "OTHER"!
      state.pkg.title = 'OTHER WORKSPACE';
      document.getElementById('pubManuscript').value = 'OTHER MANUSCRIPT';
      saveState();
      await pubWriteDraft();
      const origSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'dampy_launch_shortlist_v1' && String(v).includes('River QA')) throw new DOMException('full', 'QuotaExceededError');
        return origSet.call(this, k, v);
      };
      let quotaMsg = '';
      try { await dampyBinaryBackupApply(inspected); }
      catch (e) { quotaMsg = e.message; }
      finally { Storage.prototype.setItem = origSet; }
      if (!/current workspace was kept/.test(quotaMsg)) throw Error('Expected quota rollback msg, got: ' + quotaMsg);
      if (!pubDraftReadable || document.getElementById('pubManuscript').value !== 'OTHER MANUSCRIPT') {
        throw Error('Quota rollback did not preserve state or pubDraftReadable');
      }
      const stashAfterFail = await dampyDraftStore('readonly', DAMPY_BACKUP_STASH);
      if (stashAfterFail) throw Error('Undo stash should be cleared after failed apply');

      // 3f. Real cancel mid-apply leaves workspace untouched!
      const applyCtrl = new AbortController();
      let cancelSteps = 0;
      let cancelErr = null;
      try {
        await dampyBinaryBackupApply(inspected, applyCtrl.signal, () => {
          if (++cancelSteps === 5) applyCtrl.abort();
        });
      } catch (e) { cancelErr = e; }
      if (!cancelErr || cancelErr.name !== 'AbortError') throw Error('Expected AbortError mid-apply');
      if (document.getElementById('pubManuscript').value !== 'OTHER MANUSCRIPT') throw Error('Mid-apply cancel changed workspace');

      // 3g. Real full apply!
      await dampyBinaryBackupApply(inspected);
      File.prototype.arrayBuffer = origFileAB;
      Blob.prototype.arrayBuffer = origBlobAB;
      return { bytes: expRes.bytes, entries: expRes.entryCount, chunks: staged.length };
    }, setup);
    console.log(`PASS Android bridge stream (${binRes.chunks} chunks, ${binRes.entries} entries), corrupt/trunc refusal, slice-only restore, quota rollback & mid-apply cancel`);

    // 4. Reload offline after binary restore -> verify exact byte-for-byte SHA-256 of EVERY asset + Undo back to OTHER!
    await page.goto(ROOT + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const verified = await page.evaluate(async (expected) => {
      switchTab('production');
      await pubDraftWrite;
      if (state.pkg.title !== 'IMP02 Synthetic River Book') throw Error('Title mismatch: ' + state.pkg.title);
      if (document.getElementById('pubPlateProvenance').value !== 'IMP02 synthetic provenance') throw Error('Provenance mismatch');
      if (pubPlateAssets.length !== 60 || pubAplusAssets.length !== 12) throw Error('Count mismatch');
      const pbSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubWrapAssets.paperback.blob.arrayBuffer()));
      const hcSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubWrapAssets.hardcover.blob.arrayBuffer()));
      const coverSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubDraftImageBlob(pubCoverDataUrl).arrayBuffer()));
      if (pbSha !== expected.pbSha || hcSha !== expected.hcSha || coverSha !== expected.coverSha) {
        throw Error('Wrap/cover SHA-256 mismatch after binary restore');
      }
      for (let i = 0; i < 12; i++) {
        if (pubAplusAssets[i].name !== expected.aplusOrder[i]) throw Error('A+ order mismatch at ' + i);
        const s = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubDraftImageBlob(pubAplusAssets[i].data).arrayBuffer()));
        if (s !== expected.aplusShas[i]) throw Error('A+ SHA mismatch at ' + i);
      }
      for (let i = 0; i < 60; i++) {
        const p = pubPlateAssets[i];
        const s = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubPlateBlob(p).arrayBuffer()));
        if (s !== expected.realPlateShas[i]) throw Error('Plate SHA mismatch at ' + i);
        if (p.caption !== 'Plate #' + (i + 1) || p.credit !== 'Credit #' + (i + 1)) throw Error('Plate metadata mismatch at ' + i);
      }
      // Undo restores OTHER WORKSPACE (including its own cleared wraps).
      await dampyBackupUndo();
      return true;
    }, setup);
    assert(verified);
    await page.goto(ROOT + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const undone = await page.evaluate(() => ({ title: state.pkg.title, ms: document.getElementById('pubManuscript').value }));
    assert.equal(undone.title, 'OTHER WORKSPACE');
    assert.equal(undone.ms, 'OTHER MANUSCRIPT');

    // 5. Corrupt IndexedDB wrap PDF pauses saving and protects stored draft.
    await page.evaluate(async () => {
      const d = await dampyDraftStore('readonly', 'current');
      d.wrapPdfs = { paperback: { name: 'corrupt.pdf', blob: new Blob(['NOT_A_PDF'], { type: 'application/pdf' }), bytes: 9, sha256: '0'.repeat(64), manuscriptSha256: '0'.repeat(64) }, hardcover: null };
      await dampyDraftStore('readwrite', 'current', d);
    });
    await page.goto(ROOT + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const corruptProtected = await page.evaluate(() => ({
      readable: pubDraftReadable,
      warnHidden: document.getElementById('pubDraftWarning').classList.contains('hidden')
    }));
    assert.equal(corruptProtected.readable, false);
    assert.equal(corruptProtected.warnHidden, false);

    assert.equal(errors.length, 0, 'Uncaught page errors: ' + errors.join(' | '));
    console.log('ALL PASSED: wrap persistence, staleness refusal, 80+ MiB streaming backup, slice-only restore, bridge chunking, corrupt/trunc/traversal refusal, cancellation, quota rollback, Undo, and corrupt IDB guard.');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
