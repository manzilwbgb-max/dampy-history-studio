// Offline Chromium regression test for interior plate persistence, WeakMap blob caching,
// provenance-only work detection, backup/restore/Undo, 200-plate cap, and concurrent imports.
'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = process.env.TEST_ORIGIN || 'http://127.0.0.1:8080';

async function makeFixtures(page) {
  return page.evaluate(() => {
    function makeJpegBytes(w, h, r, g, b, q) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f5e8c4';
      ctx.fillRect(4, 4, Math.max(8, Math.floor(w / 4)), Math.max(8, Math.floor(h / 4)));
      const url = c.toDataURL('image/jpeg', q);
      const bin = atob(url.slice(url.indexOf(',') + 1));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    window.__makeJpegFile = (name, w, h, idx, q = 0.55) => {
      const r = (idx * 37 + 40) % 256;
      const g = (idx * 71 + 80) % 256;
      const b = (idx * 109 + 120) % 256;
      return new File([makeJpegBytes(w, h, r, g, b, q)], name, { type: 'image/jpeg' });
    };
    return true;
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dampy-plate-qa-'));
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--disable-dev-shm-usage']
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    await page.goto(root + '/');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const cacheNames = await page.evaluate(async () => caches.keys());
    assert(cacheNames.includes('dampy-history-shell-v12-easy-pro-marketing-v3'), 'Expected v12-easy-pro-marketing-v3 cache');
    console.log('PASS SW v12-easy-pro-marketing-v3 active');

    await context.setOffline(true);
    await page.goto(root + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    await page.evaluate(() => switchTab('production'));
    await makeFixtures(page);

    // 1. Provenance-only work detection.
    const provWork = await page.evaluate(() => {
      const el = document.getElementById('pubPlateProvenance');
      const before = pubEditorHasWork();
      el.value = 'Archival source note only';
      const during = pubEditorHasWork();
      el.value = '';
      const after = pubEditorHasWork();
      return { before, during, after };
    });
    assert.deepEqual(provWork, { before: false, during: true, after: false });
    console.log('PASS provenance-only pubEditorHasWork detection');

    // 2. Import 60 distinct 1200x800 plates, verify zero Base64->Blob decoding on first and subsequent saves.
    const saveStats = await page.evaluate(async () => {
      const input = document.getElementById('pubPlateUpload');
      const dt = new DataTransfer();
      for (let i = 1; i <= 60; i++) {
        dt.items.add(window.__makeJpegFile(`plate-${String(i).padStart(2, '0')}.jpg`, 1200, 800, i, 0.5));
      }
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        await pubPlateQueue;
        if (pubPlateAssets.length === 60 && pubPendingDraftImages === 0 && pubPendingPlateSlots === 0) break;
        await new Promise(r => setTimeout(r, 100));
      }
      if (pubPlateAssets.length !== 60) throw Error('Expected 60 plates, got ' + pubPlateAssets.length);
      document.getElementById('pubPlateProvenance').value = 'Synthetic 60-plate provenance log';
      pubPlateAssets.forEach((p, idx) => {
        p.caption = `Synthetic Plate #${idx + 1}`;
        p.origin = idx % 2 === 0 ? 'original' : 'ai';
        p.credit = `QA Credit #${idx + 1}`;
      });
      pubRenderPlates();

      let blobCalls = 0;
      const origBlob = pubDraftImageBlob;
      pubDraftImageBlob = (...args) => { blobCalls++; return origBlob(...args); };
      try {
        await pubWriteDraft();
        const firstSaveCalls = blobCalls;
        pubPlateAssets[0].caption = 'Synthetic Plate #1 edited';
        pubSetUnsaved(true);
        await pubWriteDraft();
        const editSaveCalls = blobCalls;
        const firstData = pubPlateAssets[0].data;
        const lastData = pubPlateAssets[59].data;
        return { firstSaveCalls, editSaveCalls, firstDataLen: firstData.length, lastDataLen: lastData.length, firstDataHead: firstData.slice(0, 64), lastDataHead: lastData.slice(0, 64), firstName: pubPlateAssets[0].name, lastName: pubPlateAssets[59].name, pendingSlots: pubPendingPlateSlots, pendingBytes: pubPendingPlateBytes };
      } finally {
        pubDraftImageBlob = origBlob;
      }
    });
    assert.equal(saveStats.firstSaveCalls, 0, 'First autosave after upload should reuse cached Blobs');
    assert.equal(saveStats.editSaveCalls, 0, 'Subsequent autosave after caption edit should reuse cached Blobs');
    assert.equal(saveStats.pendingSlots, 0);
    assert.equal(saveStats.pendingBytes, 0);
    console.log('PASS 60 plates imported and saved twice with 0 Base64->Blob decodes');

    // 3. Offline reload: verify 0 atob calls on plate restore, all 60 plates + credits + provenance restored.
    await page.addInitScript(() => {
      window.__atobCalls = 0;
      const origAtob = window.atob.bind(window);
      window.atob = (...args) => { window.__atobCalls++; return origAtob(...args); };
    });
    await page.goto(root + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const restored = await page.evaluate(async () => {
      await pubDraftWrite;
      let blobCalls = 0;
      const origBlob = pubDraftImageBlob;
      pubDraftImageBlob = (...args) => { blobCalls++; return origBlob(...args); };
      try {
        const count = pubPlateAssets.length;
        const first = pubPlateAssets[0];
        const last = pubPlateAssets[59];
        const prov = document.getElementById('pubPlateProvenance').value;
        const hasWork = pubEditorHasWork();
        const lazyAll = Array.from(document.querySelectorAll('#pubPlateList img')).every(im => im.getAttribute('loading') === 'lazy' && im.getAttribute('decoding') === 'async');
        first.caption = 'Synthetic Plate #1 post-reload';
        await pubWriteDraft();
        return {
          count,
          atobCalls: window.__atobCalls || 0,
          blobCalls,
          prov,
          hasWork,
          lazyAll,
          firstName: first?.name,
          firstCaption: first?.caption,
          firstOrigin: first?.origin,
          firstCredit: first?.credit,
          firstDataLen: first?.data?.length,
          lastName: last?.name,
          lastOrigin: last?.origin,
          lastCredit: last?.credit,
          lastDataLen: last?.data?.length
        };
      } finally {
        pubDraftImageBlob = origBlob;
      }
    });
    assert.equal(restored.count, 60);
    assert.equal(restored.atobCalls, 0, 'Restore should validate plate Blob bytes directly without atob/dataUriToBytes');
    assert.equal(restored.blobCalls, 0, 'Post-reload autosave should reuse cached plate Blobs');
    assert.equal(restored.prov, 'Synthetic 60-plate provenance log');
    assert.equal(restored.hasWork, true);
    assert.equal(restored.lazyAll, true);
    assert.equal(restored.firstName, 'plate-01.jpg');
    assert.equal(restored.firstOrigin, 'original');
    assert.equal(restored.firstCredit, 'QA Credit #1');
    assert.equal(restored.firstDataLen, saveStats.firstDataLen);
    assert.equal(restored.lastName, 'plate-60.jpg');
    assert.equal(restored.lastOrigin, 'ai');
    assert.equal(restored.lastCredit, 'QA Credit #60');
    assert.equal(restored.lastDataLen, saveStats.lastDataLen);
    console.log('PASS offline reload restored all 60 plates/credits/provenance with 0 atob calls and 0 post-reload Base64->Blob decodes');

    // 4. Backup export (with 60 plates), corrupt-dimension refusal, valid restore, and Undo.
    await page.evaluate(() => switchTab('home'));
    const backupWait = page.waitForEvent('download', { timeout: 30000 });
    await page.locator('#backupExport').click();
    const dl = await backupWait;
    const backupPath = path.join(tmpDir, 'backup-60.json');
    await dl.saveAs(backupPath);
    const backupJson = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    assert.equal(backupJson.draft.plateAssets.length, 60);
    assert.equal(backupJson.draft.plateProvenance, 'Synthetic 60-plate provenance log');
    const badBackup = structuredClone(backupJson);
    badBackup.draft.plateAssets[0].width = 9999;
    const badRejected = await page.evaluate(txt => {
      try { dampyBackupValidate(txt); return 'accepted'; } catch (e) { return 'rejected:' + e.message; }
    }, JSON.stringify(badBackup));
    assert(badRejected.startsWith('rejected:'), 'Corrupt plate dimensions must be refused: ' + badRejected);
    const restoreOk = await page.evaluate(async txt => {
      const b = dampyBackupValidate(txt);
      b.draft.plateAssets[0].caption = 'Restored caption';
      b.draft.plateProvenance = 'Restored provenance';
      await dampyBackupApply(b);
      return true;
    }, JSON.stringify(backupJson));
    assert.equal(restoreOk, true);
    await page.goto(root + '/?source=pwa');
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const afterRestore = await page.evaluate(() => ({
      count: pubPlateAssets.length,
      caption0: pubPlateAssets[0]?.caption,
      prov: document.getElementById('pubPlateProvenance').value
    }));
    assert.deepEqual(afterRestore, { count: 60, caption0: 'Restored caption', prov: 'Restored provenance' });
    await page.evaluate(() => switchTab('home'));
    const undoBtn = page.locator('#backupUndo');
    await undoBtn.waitFor({ state: 'visible', timeout: 10000 });
    await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), undoBtn.click()]);
    await page.waitForFunction(() => !document.getElementById('pubSaveInputs').disabled);
    const afterUndo = await page.evaluate(() => ({
      count: pubPlateAssets.length,
      caption0: pubPlateAssets[0]?.caption,
      prov: document.getElementById('pubPlateProvenance').value
    }));
    assert.equal(afterUndo.count, 60);
    assert.equal(afterUndo.caption0, 'Synthetic Plate #1 post-reload');
    assert.equal(afterUndo.prov, 'Synthetic 60-plate provenance log');
    console.log('PASS 60-plate backup export, corrupt-dimension refusal, restore, and Undo');

    // 5. 201-file single batch capped to 200 + overlapping 120+100 deterministic cap + unreadable file cleanup.
    await page.evaluate(() => switchTab('production'));
    await makeFixtures(page);
    const single201 = await page.evaluate(async () => {
      pubPlateAssets = [];
      pubRenderPlates();
      const input = document.getElementById('pubPlateUpload');
      const dt = new DataTransfer();
      for (let i = 1; i <= 201; i++) dt.items.add(window.__makeJpegFile(`s-${String(i).padStart(3, '0')}.jpg`, 80, 60, i, 0.4));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await pubPlateQueue;
        if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0 && pubPlateAssets.length >= 200) break;
        await new Promise(r => setTimeout(r, 100));
      }
      return {
        count: pubPlateAssets.length,
        first: pubPlateAssets[0]?.name,
        last: pubPlateAssets[pubPlateAssets.length - 1]?.name,
        pendingSlots: pubPendingPlateSlots,
        pendingBytes: pubPendingPlateBytes
      };
    });
    assert.deepEqual(single201, { count: 200, first: 's-001.jpg', last: 's-200.jpg', pendingSlots: 0, pendingBytes: 0 });
    console.log('PASS 201-file single batch capped strictly at 200');

    const overlap = await page.evaluate(async () => {
      pubPlateAssets = [];
      pubRenderPlates();
      const input = document.getElementById('pubPlateUpload');
      const dt1 = new DataTransfer();
      for (let i = 1; i <= 120; i++) dt1.items.add(window.__makeJpegFile(`a-${String(i).padStart(3, '0')}.jpg`, 80, 60, i, 0.4));
      const dt2 = new DataTransfer();
      for (let i = 1; i <= 100; i++) dt2.items.add(window.__makeJpegFile(`b-${String(i).padStart(3, '0')}.jpg`, 80, 60, 120 + i, 0.4));
      input.files = dt1.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.files = dt2.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        await pubPlateQueue;
        if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0 && pubPlateAssets.length >= 200) break;
        await new Promise(r => setTimeout(r, 100));
      }
      const names = pubPlateAssets.map(p => p.name);
      const want = [
        ...Array.from({ length: 120 }, (_, i) => `a-${String(i + 1).padStart(3, '0')}.jpg`),
        ...Array.from({ length: 80 }, (_, i) => `b-${String(i + 1).padStart(3, '0')}.jpg`)
      ];
      return { count: names.length, exactOrder: JSON.stringify(names) === JSON.stringify(want), pendingSlots: pubPendingPlateSlots, pendingBytes: pubPendingPlateBytes };
    });
    assert.deepEqual(overlap, { count: 200, exactOrder: true, pendingSlots: 0, pendingBytes: 0 });
    console.log('PASS overlapping 120+100 concurrent batches capped at 200 in deterministic order');

    // 6. Corrupt/unreadable file clears pending reservations; low-res print & A+ rejected.
    const neg = await page.evaluate(async () => {
      pubPlateAssets = [];
      pubAplusAssets = [];
      pubRenderPlates();
      const input = document.getElementById('pubPlateUpload');
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x00, 0x00])], 'broken.jpg', { type: 'image/jpeg' }));
      dt.items.add(window.__makeJpegFile('tiny.jpg', 64, 64, 1, 0.5));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        await pubPlateQueue;
        if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0) break;
        await new Promise(r => setTimeout(r, 100));
      }
      let printErr = '';
      try {
        document.getElementById('pubManuscript').value = 'A synthetic test passage. No real manuscript.';
        document.getElementById('pubPrintRights').checked = true;
        document.getElementById('pubPlateTarget').value = '60';
        pubCheckedPrintConfig(pubReadInputs(), true);
      } catch (e) { printErr = e.message; }
      const ap = document.getElementById('pubAplusUpload');
      const dtA = new DataTransfer();
      dtA.items.add(window.__makeJpegFile('tiny-aplus.jpg', 64, 64, 2, 0.5));
      ap.files = dtA.files;
      ap.dispatchEvent(new Event('change', { bubbles: true }));
      const apDeadline = Date.now() + 10000;
      while (Date.now() < apDeadline && (pubPendingDraftImages > 0 || pubAplusAssets.length === 0)) {
        await new Promise(r => setTimeout(r, 100));
      }
      let apErr = '';
      try {
        Object.assign(pubAplusAssets[0], { layout: 'overlay', module: '1', alt: 'Synthetic example' });
        await pubPrepareAplus('Synthetic QA');
      } catch (e) { apErr = e.message; }
      return {
        pendingSlots: pubPendingPlateSlots,
        pendingBytes: pubPendingPlateBytes,
        printErr,
        apErr
      };
    });
    assert.equal(neg.pendingSlots, 0);
    assert.equal(neg.pendingBytes, 0);
    assert(/1200\s*×\s*720/.test(neg.printErr), 'Expected low-res print rejection, got: ' + neg.printErr);
    assert(/970\s*×\s*300/.test(neg.apErr), 'Expected low-res A+ rejection, got: ' + neg.apErr);
    console.log('PASS broken file reservation cleanup, low-res print rejection, and low-res A+ rejection');

    assert.deepEqual(errors, [], 'Unexpected page errors: ' + errors.join(' | '));
    console.log('ALL PLATE PERSISTENCE BROWSER CHECKS PASSED!');
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
