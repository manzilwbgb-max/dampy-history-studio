package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.util.Log;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.UiDevice;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Checks added for the current release (Research/Royalties/Pipeline tabs, runResult API,
 * Hybrid DOCX handoff UI/API, WorkManager unique periodic job deduplication, and Brand Assets v2 launcher icon).
 * Kept in its own class so older APKs (main v4 / 1.1.0) instrumented during upgrade-seed
 * and legacy-export never need to verify or resolve these newer classes or resources.
 */
final class PublishingChecks {
    private PublishingChecks() {}

    static void verifyOnReopen(ActivityScenario<MainActivity> screen) throws Exception {
        assertEquals("Research/Royalties/Pipeline tabs or runResult/Hybrid API failed", "true", NativeExportTest.eval(screen, """
                (() => {
                  const okTab = (tab, id) => {
                    const btn = document.querySelector('[data-tab="' + tab + '"]');
                    const sec = document.getElementById(id);
                    if (!btn || !sec) return false;
                    btn.click();
                    return !sec.classList.contains('hidden') && sec.textContent.trim().length > 80;
                  };
                  const r1 = okTab('trends', 'view-trends');
                  const r2 = okTab('revenue', 'view-revenue');
                  const r3 = okTab('weekly', 'view-weekly');
                  const hasRunResult = Boolean(window.DampyPublishing && typeof window.DampyPublishing.runResult === 'function'
                    && typeof window.DampyPublishing.currentPackage === 'function');
                  const hasIndia = Boolean(window.DampyRoyalty && typeof window.DampyRoyalty.estimate === 'function');
                  const hasHybrid = Boolean(window.DampyHybrid && typeof window.DampyHybrid.build === 'function'
                    && document.getElementById('goHybrid') && document.getElementById('kitOnly'));
                  return r1 && r2 && r3 && hasRunResult && hasIndia && hasHybrid;
                })()
                """));
        Log.i("DampyQA", "PASS: Research, Royalties, and Pipeline tabs opened cleanly inside WebView with DampyPublishing.runResult, DampyRoyalty.estimate, and DampyHybrid.build.");

        Context appCtx = InstrumentationRegistry.getInstrumentation().getTargetContext().getApplicationContext();
        WeeklyResearchScheduler.ensureScheduled(appCtx);
        List<WorkInfo> infos = WorkManager.getInstance(appCtx)
                .getWorkInfosForUniqueWork(WeeklyResearchScheduler.PERIODIC_WORK_NAME)
                .get(10, TimeUnit.SECONDS);
        assertEquals("Expected exactly one unique periodic weekly research job", 1, infos.size());
        WorkInfo.State workState = infos.get(0).getState();
        assertTrue("Unexpected weekly research WorkManager state: " + workState,
                workState == WorkInfo.State.ENQUEUED
                        || workState == WorkInfo.State.RUNNING
                        || workState == WorkInfo.State.BLOCKED);
        assertEquals("Expected Brand Assets v2 launcher icon",
                R.mipmap.dampy_brand_launcher, appCtx.getApplicationInfo().icon);
        Log.i("DampyQA", "PASS: WorkManager periodic job deduplicated (count=1, state=" + workState + ") and Brand v2 launcher icon active.");
    }

    static void verifyHybridDocx(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Studio button unavailable for Hybrid DOCX check",
                NativeExportTest.tapFresh(dev, 20_000, androidx.test.uiautomator.By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        assertEquals("Hybrid shortcut did not open Production #kitOnly", "true", NativeExportTest.eval(screen, """
                (() => {
                  switchTab('home');
                  document.getElementById('goHybrid').click();
                  const prod = document.getElementById('publishing-production-studio');
                  return Boolean(prod && !prod.classList.contains('hidden') && document.getElementById('kitOnly'));
                })()
                """));
        // Unapproved draft must refuse export before invoking Android save bridge.
        NativeExportTest.eval(screen, "document.getElementById('kitOnly').click(); true");
        NativeExportTest.waitForJs(screen, "document.getElementById('kitStatus').textContent.includes('Approve') || document.getElementById('kitStatus').textContent.includes('Finish')");
        Log.i("DampyQA", "PASS: Hybrid DOCX export refused unapproved draft inside Android WebView.");

        // Pin synthetic approved V2 snapshot (exact schema of docs/weekly-assistant/sample-book-package.json),
        // matching Production fields, and save the editable DOCX kit through Android DocumentsUI.
        assertEquals("\"started\"", NativeExportTest.eval(screen, """
                (() => {
                  window.__dampyHybridQa = 'preparing';
                  window.__dampyOrigCurrentPkg = DampyPublishing.currentPackage;
                  (async () => {
                    const q = {
                      format: 'dampy.book-package',
                      version: 2,
                      createdAt: '2027-01-09T10:00:00.000Z',
                      id: 'dampy-android-hybrid-qa-001',
                      status: 'ready',
                      manuscript: { sha256: '', covers: 'dampy.manuscript/2' },
                      book: {
                        title: 'Bells of the Invented Lake',
                        subtitle: 'A made-up history for testing',
                        outlineOrigins: [{ kind: 'rules', tool: '', parts: [] }],
                        author: 'A. Writer',
                        language: 'en',
                        topic: 'Invented ferries',
                        description: 'A made-up description for Android QA testing.',
                        keywords: ['invented ferries', 'harbour bells'],
                        subjects: ['History']
                      },
                      approval: { outlineApprovedAt: '2027-01-05T08:30:00.000Z', searchWordsChecked: true },
                      disclosure: {
                        aiGeneratedText: 'yes',
                        rule: {
                          text: 'KDP requires AI-generated text to be disclosed, even after it was edited.',
                          givenBy: 'the project owner',
                          givenOn: '2026-12-27'
                        }
                      },
                      chapters: [
                        {
                          number: 1,
                          title: 'The first bell',
                          summary: 'How the invented harbour got its bell',
                          text: 'The harbour was small and the water was still.\\n\\nNobody on the shore had heard a bell before. বাংলা & <test>',
                          status: 'done',
                          toCheck: 0,
                          origins: [{ kind: 'author', tool: '', parts: [] }],
                          sources: ['src-1', 'src-2']
                        },
                        {
                          number: 2,
                          title: 'The quiet winter',
                          summary: 'Why the invented ferries stopped',
                          text: 'Ice closed the lake early that year.\\n\\nThe ferries waited for spring.',
                          status: 'done',
                          toCheck: 0,
                          origins: [
                            { kind: 'ai', tool: 'built-in', parts: [
                              { name: 'opening', edited: true },
                              { name: 'middle', edited: false },
                              { name: 'closing', edited: false }
                            ]},
                            { kind: 'author', tool: '', parts: [] }
                          ],
                          sources: ['src-2']
                        }
                      ],
                      sources: [
                        { id: 'src-1', title: 'B. Scholar, A made-up study of bells, 2024', url: 'https://example.edu/made-up-study', recordConfirmed: true },
                        { id: 'src-2', title: 'Invented Museum, Ferries', url: 'https://museum.example.edu/ferries', recordConfirmed: true }
                      ]
                    };
                    const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');
                    q.manuscript.sha256 = await sha(DampyWeekly.snapshot(q));
                    DampyPublishing.currentPackage = async () => JSON.parse(JSON.stringify(q));
                    Object.assign(state.pkg, { title: q.book.title, subtitle: q.book.subtitle, author: q.book.author });
                    document.getElementById('pubManuscript').value = DampyBookRun.manuscript({ chapters: q.chapters.map(c => ({ ...c, name: c.title })) });
                    window.__dampyHybridQa = 'ready';
                  })().catch(e => { window.__dampyHybridQa = 'error: ' + e.message; });
                  return 'started';
                })()
                """));
        try {
            NativeExportTest.waitForJs(screen, "window.__dampyHybridQa && window.__dampyHybridQa !== 'preparing'");
            assertEquals("Hybrid QA fixture failed", "\"ready\"", NativeExportTest.eval(screen, "window.__dampyHybridQa"));
            NativeExportTest.eval(screen, "document.getElementById('kitOnly').click(); true");
            NativeExportTest.saveInDownloads(dev, "Hybrid DOCX kit", "dampy-hybrid-qa-kindle-create.zip");
            NativeExportTest.waitForPersistedExports(1);
            NativeExportTest.eval(screen, "document.getElementById('pubManuscript').value += ' changed'; document.getElementById('kitOnly').click(); true");
            NativeExportTest.waitForJs(screen, "document.getElementById('kitStatus').textContent.includes('differ')");
            Log.i("DampyQA", "PASS: Android WebView saved Hybrid DOCX kit via DocumentsUI and rejected stale Production edit.");
        } finally {
            NativeExportTest.eval(screen, "if (window.__dampyOrigCurrentPkg) { DampyPublishing.currentPackage = window.__dampyOrigCurrentPkg; delete window.__dampyOrigCurrentPkg; } true");
        }
    }

    static void verifyPlatePersistence(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Studio button unavailable for plate-persistence check",
                NativeExportTest.tapFresh(dev, 20_000, androidx.test.uiautomator.By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        assertEquals("Plate persistence setup failed", "\"started\"", NativeExportTest.eval(screen, """
                (() => {
                  switchTab('production');
                  window.__plateQa = 'running';
                  (async () => {
                    const provEl = document.getElementById('pubPlateProvenance');
                    const w0 = pubEditorHasWork();
                    provEl.value = 'Provenance-only check';
                    const w1 = pubEditorHasWork();
                    provEl.value = '';
                    const w2 = pubEditorHasWork();
                    if (w0 !== false || w1 !== true || w2 !== false) {
                      throw Error('pubEditorHasWork provenance check failed: ' + JSON.stringify({ w0, w1, w2 }));
                    }
                    const makeJpeg = (name, w, h, idx, q) => {
                      const c = document.createElement('canvas');
                      c.width = w; c.height = h;
                      const ctx = c.getContext('2d');
                      ctx.fillStyle = `rgb(${(idx*37+40)%256},${(idx*71+80)%256},${(idx*109+120)%256})`;
                      ctx.fillRect(0, 0, w, h);
                      ctx.fillStyle = '#f5e8c4';
                      ctx.fillRect(4, 4, Math.max(8, w >> 2), Math.max(8, h >> 2));
                      const url = c.toDataURL('image/jpeg', q);
                      const bin = atob(url.slice(url.indexOf(',') + 1));
                      const out = new Uint8Array(bin.length);
                      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                      return new File([out], name, { type: 'image/jpeg' });
                    };
                    const input = document.getElementById('pubPlateUpload');
                    const dt = new DataTransfer();
                    for (let i = 1; i <= 60; i++) {
                      dt.items.add(makeJpeg('plate-' + String(i).padStart(2, '0') + '.jpg', 1200, 800, i, 0.45));
                    }
                    input.files = dt.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    const until = Date.now() + 90000;
                    while (Date.now() < until) {
                      await pubPlateQueue;
                      if (pubPlateAssets.length === 60 && pubPendingDraftImages === 0 && pubPendingPlateSlots === 0) break;
                      await new Promise(r => setTimeout(r, 100));
                    }
                    if (pubPlateAssets.length !== 60) throw Error('Expected 60 plates, got ' + pubPlateAssets.length);
                    provEl.value = 'Android 60-plate provenance log';
                    pubPlateAssets.forEach((p, idx) => {
                      p.caption = 'Android Plate #' + (idx + 1);
                      p.origin = idx % 2 === 0 ? 'original' : 'ai';
                      p.credit = 'Android Credit #' + (idx + 1);
                    });
                    pubRenderPlates();

                    let blobCalls = 0;
                    const origBlob = pubDraftImageBlob;
                    pubDraftImageBlob = (...args) => { blobCalls++; return origBlob(...args); };
                    try {
                      await pubWriteDraft();
                      const firstCalls = blobCalls;
                      pubPlateAssets[0].caption = 'Android Plate #1 edited';
                      pubSetUnsaved(true);
                      await pubWriteDraft();
                      const editCalls = blobCalls;
                      if (firstCalls !== 0 || editCalls !== 0) {
                        throw Error('Expected 0 Base64->Blob decodes, got first=' + firstCalls + ' edit=' + editCalls);
                      }
                    } finally {
                      pubDraftImageBlob = origBlob;
                    }
                    const backup = dampyBackupCollect();
                    if (backup.draft.plateAssets.length !== 60 || backup.draft.plateProvenance !== 'Android 60-plate provenance log') {
                      throw Error('Backup missing 60 plates or provenance');
                    }
                    const bad = JSON.parse(JSON.stringify(backup));
                    bad.draft.plateAssets[0].width = 9999;
                    let badRejected = false;
                    try { dampyBackupValidate(JSON.stringify(bad)); } catch (e) { badRejected = true; }
                    if (!badRejected) throw Error('Corrupt plate dimensions accepted by dampyBackupValidate');
                    if (pubPendingPlateSlots !== 0 || pubPendingPlateBytes !== 0) {
                      throw Error('Non-zero pending plate reservation after save');
                    }
                    window.__plateQa = 'ok';
                  })().catch(e => { window.__plateQa = 'error: ' + e.message; });
                  return 'started';
                })()
                """));
        long deadline = android.os.SystemClock.elapsedRealtime() + 180_000;
        String res;
        do {
            res = NativeExportTest.eval(screen, "window.__plateQa");
            if (!"\"running\"".equals(res)) break;
            android.os.SystemClock.sleep(500);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        assertEquals("Android 60-plate persistence failed", "\"ok\"", res);
        Log.i("DampyQA", "PASS: Android WebView provenance-only work detection, 60-plate import, 0 Base64->Blob decodes on two saves, and backup corrupt-dimension refusal verified.");
    }

    static void verifyPlatePersistenceReopen(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Studio button unavailable for plate-persistence-reopen check",
                NativeExportTest.tapFresh(dev, 20_000, androidx.test.uiautomator.By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        assertEquals("Plate reopen check failed to start", "\"started\"", NativeExportTest.eval(screen, """
                (() => {
                  switchTab('production');
                  window.__plateReopenQa = 'running';
                  (async () => {
                    await pubDraftWrite;
                    if (pubPlateAssets.length !== 60) throw Error('Expected 60 restored plates, got ' + pubPlateAssets.length);
                    if (document.getElementById('pubPlateProvenance').value !== 'Android 60-plate provenance log') {
                      throw Error('Restored provenance mismatch');
                    }
                    const p0 = pubPlateAssets[0], p59 = pubPlateAssets[59];
                    if (p0.name !== 'plate-01.jpg' || p0.caption !== 'Android Plate #1 edited' || p0.origin !== 'original' || p0.credit !== 'Android Credit #1') {
                      throw Error('Restored plate #1 metadata mismatch: ' + JSON.stringify({ n: p0.name, c: p0.caption, o: p0.origin, cr: p0.credit }));
                    }
                    if (p59.name !== 'plate-60.jpg' || p59.origin !== 'ai' || p59.credit !== 'Android Credit #60') {
                      throw Error('Restored plate #60 metadata mismatch');
                    }
                    const imgs = Array.from(document.querySelectorAll('#pubPlateList img'));
                    if (imgs.length !== 60 || !imgs.every(im => im.getAttribute('loading') === 'lazy' && im.getAttribute('decoding') === 'async')) {
                      throw Error('Expected 60 lazy async plate thumbnails');
                    }
                    let blobCalls = 0;
                    const origBlob = pubDraftImageBlob;
                    pubDraftImageBlob = (...args) => { blobCalls++; return origBlob(...args); };
                    try {
                      p0.caption = 'Android Plate #1 post-restart';
                      pubSetUnsaved(true);
                      await pubWriteDraft();
                      if (blobCalls !== 0) throw Error('Expected 0 Base64->Blob decodes after cold restart, got ' + blobCalls);
                    } finally {
                      pubDraftImageBlob = origBlob;
                    }

                    // 201-file cap + overlapping 120+100 deterministic cap + corrupt-file cleanup using tiny 80x60 JPEGs.
                    const makeTiny = (name, idx) => {
                      const c = document.createElement('canvas');
                      c.width = 80; c.height = 60;
                      const ctx = c.getContext('2d');
                      ctx.fillStyle = `rgb(${(idx*37+40)%256},${(idx*71+80)%256},${(idx*109+120)%256})`;
                      ctx.fillRect(0, 0, 80, 60);
                      const url = c.toDataURL('image/jpeg', 0.4);
                      const bin = atob(url.slice(url.indexOf(',') + 1));
                      const out = new Uint8Array(bin.length);
                      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                      return new File([out], name, { type: 'image/jpeg' });
                    };
                    const input = document.getElementById('pubPlateUpload');
                    pubPlateAssets = []; pubRenderPlates();
                    const dt201 = new DataTransfer();
                    for (let i = 1; i <= 201; i++) dt201.items.add(makeTiny('s-' + String(i).padStart(3, '0') + '.jpg', i));
                    input.files = dt201.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    let until = Date.now() + 120000;
                    while (Date.now() < until) {
                      await pubPlateQueue;
                      if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0 && pubPlateAssets.length >= 200) break;
                      await new Promise(r => setTimeout(r, 100));
                    }
                    if (pubPlateAssets.length !== 200 || pubPlateAssets[0].name !== 's-001.jpg' || pubPlateAssets[199].name !== 's-200.jpg') {
                      throw Error('201-batch cap failed: count=' + pubPlateAssets.length);
                    }
                    if (pubPendingPlateSlots !== 0 || pubPendingPlateBytes !== 0) throw Error('Pending reservation leaked after 201-batch');

                    pubPlateAssets = []; pubRenderPlates();
                    const dt1 = new DataTransfer(), dt2 = new DataTransfer();
                    for (let i = 1; i <= 120; i++) dt1.items.add(makeTiny('a-' + String(i).padStart(3, '0') + '.jpg', i));
                    for (let i = 1; i <= 100; i++) dt2.items.add(makeTiny('b-' + String(i).padStart(3, '0') + '.jpg', 120 + i));
                    input.files = dt1.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    input.files = dt2.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    until = Date.now() + 120000;
                    while (Date.now() < until) {
                      await pubPlateQueue;
                      if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0 && pubPlateAssets.length >= 200) break;
                      await new Promise(r => setTimeout(r, 100));
                    }
                    const got = pubPlateAssets.map(p => p.name);
                    if (got.length !== 200 || got[119] !== 'a-120.jpg' || got[120] !== 'b-001.jpg' || got[199] !== 'b-080.jpg') {
                      throw Error('Overlapping 120+100 cap/order failed: len=' + got.length + ' [119]=' + got[119] + ' [120]=' + got[120] + ' [199]=' + got[199]);
                    }

                    pubPlateAssets = []; pubRenderPlates();
                    const dtBad = new DataTransfer();
                    dtBad.items.add(new File([new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x00, 0x00])], 'broken.jpg', { type: 'image/jpeg' }));
                    input.files = dtBad.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    until = Date.now() + 20000;
                    while (Date.now() < until) {
                      await pubPlateQueue;
                      if (pubPendingDraftImages === 0 && pubPendingPlateSlots === 0) break;
                      await new Promise(r => setTimeout(r, 100));
                    }
                    if (pubPendingPlateSlots !== 0 || pubPendingPlateBytes !== 0) throw Error('Pending reservation leaked after broken file');
                    window.__plateReopenQa = 'ok';
                  })().catch(e => { window.__plateReopenQa = 'error: ' + e.message; });
                  return 'started';
                })()
                """));
        long deadline = android.os.SystemClock.elapsedRealtime() + 240_000;
        String res;
        do {
            res = NativeExportTest.eval(screen, "window.__plateReopenQa");
            if (!"\"running\"".equals(res)) break;
            android.os.SystemClock.sleep(500);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        assertEquals("Android plate-persistence-reopen failed", "\"ok\"", res);
        Log.i("DampyQA", "PASS: Offline cold restart retained 60 plates/credits/provenance/lazy thumbnails with 0 Base64->Blob decodes; 201->200 cap, overlapping 120+100 order, and broken-file reservation cleanup verified.");
    }

    static void verifyWrapAndStreamingBackup(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        assertTrue("Studio button unavailable for wrap-streaming-backup check",
                NativeExportTest.tapFresh(dev, 20_000, androidx.test.uiautomator.By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        assertEquals("Wrap setup failed to start", "\"started\"", NativeExportTest.eval(screen, """
                (() => {
                  switchTab('production');
                  window.__wrapQa = 'running';
                  (async () => {
                    const makeJpeg = (name, w, h, idx, q) => {
                      const c = document.createElement('canvas'); c.width = w; c.height = h;
                      const ctx = c.getContext('2d');
                      ctx.fillStyle = `rgb(${(idx*37+25)%256},${(idx*71+55)%256},${(idx*109+85)%256})`;
                      ctx.fillRect(0, 0, w, h);
                      ctx.fillStyle = '#f4ca82'; ctx.fillRect(8, 8, Math.max(8, w >> 2), Math.max(8, h >> 2));
                      const url = c.toDataURL('image/jpeg', q);
                      const bin = atob(url.slice(url.indexOf(',') + 1));
                      const out = new Uint8Array(bin.length);
                      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                      return new File([out], name, { type: 'image/jpeg' });
                    };
                    const makePdf = async (wIn, hIn, pages, marker) => {
                      const doc = await PDFLib.PDFDocument.create();
                      for (let i = 0; i < pages; i++) {
                        const pg = doc.addPage([wIn * 72, hIn * 72]);
                        pg.drawText(marker + ' p' + (i + 1), { x: 24, y: 24, size: 12 });
                      }
                      return await doc.save();
                    };
                    const ms = 'Chapter 1: Tide\\n\\nAndroid wrap QA synthetic river chronicle.\\n\\nChapter 2: Press\\n\\nSecond synthetic chapter.';
                    document.getElementById('pubManuscript').value = ms;
                    document.getElementById('pubReferences').value = '1. Synthetic archive note.';
                    document.getElementById('pubStoryDescription').value = 'Synthetic Android QA book description for print-wrap persistence and streaming backup verification.';
                    document.getElementById('pubStoryKeywords').value = 'android qa\\nwrap persistence';
                    document.getElementById('pubAplusCopy').value = 'Synthetic Android A+ copy';
                    document.getElementById('pubPageCount').value = '128';
                    document.getElementById('pubInteriorType').value = 'premium';
                    document.getElementById('pubHcWidth').value = '13.25';
                    document.getElementById('pubHcHeight').value = '10.5';
                    document.getElementById('pubPlateProvenance').value = 'Android wrap QA provenance';
                    state.pkg.title = 'IMP02 Android Wrap QA';
                    state.pkg.author = 'QA Author';
                    saveState();
                    localStorage.setItem('dampy_launch_shortlist_v1', JSON.stringify({ market: 'US', US: [{ topic: 'IMP02 Android QA' }] }));

                    pubCoverDataUrl = await pubDraftImageUrl(makeJpeg('cover.jpg', 1600, 2560, 99, 0.45));
                    pubAplusAssets = [];
                    for (let i = 1; i <= 12; i++) {
                      const f = makeJpeg('aplus-' + String(i).padStart(2, '0') + '.jpg', 320, 240, i + 10, 0.45);
                      pubAplusAssets.push({ name: f.name, data: await pubDraftImageUrl(f), layout: i % 2 ? 'overlay' : 'left', module: String((i % 5) + 1), alt: 'Android Alt ' + i });
                    }
                    pubRenderAplus();

                    const dtP = new DataTransfer();
                    for (let i = 1; i <= 20; i++) dtP.items.add(makeJpeg('plate-' + String(i).padStart(2, '0') + '.jpg', 1200, 800, i, 0.38));
                    const pIn = document.getElementById('pubPlateUpload');
                    pIn.files = dtP.files; pIn.dispatchEvent(new Event('change', { bubbles: true }));
                    const until = Date.now() + 60000;
                    while (Date.now() < until) {
                      await pubPlateQueue;
                      if (pubPlateAssets.length === 20 && pubPendingDraftImages === 0) break;
                      await new Promise(r => setTimeout(r, 80));
                    }
                    if (pubPlateAssets.length !== 20) throw Error('Expected 20 plates, got ' + pubPlateAssets.length);
                    pubPlateAssets.forEach((p, idx) => { p.caption = 'Wrap Plate ' + (idx + 1); p.origin = idx % 2 === 0 ? 'original' : 'ai'; p.credit = 'Wrap Credit ' + (idx + 1); });
                    pubRenderPlates();

                    const pbW = 12.25 + pubSpineWidth({ ...pubReadInputs(), pages: 128 });
                    const pbBytes = await makePdf(pbW, 9.25, 1, 'ANDROID-PB-128');
                    const hcBytes = await makePdf(13.25, 10.5, 1, 'ANDROID-HC-128');
                    const badMulti = await makePdf(pbW, 9.25, 2, 'MULTI');
                    const setWrap = async (id, file) => {
                      const d = new DataTransfer(); d.items.add(file);
                      const el = document.getElementById(id); el.files = d.files;
                      el.dispatchEvent(new Event('change', { bubbles: true }));
                      await pubWrapQueue;
                    };
                    await setWrap('pubPaperbackCoverPdf', new File([pbBytes], 'android-pb-128.pdf', { type: 'application/pdf' }));
                    await setWrap('pubHardcoverCoverPdf', new File([hcBytes], 'android-hc-128.pdf', { type: 'application/pdf' }));
                    const pbSha = DampyWrapBackup.sha256Bytes(pbBytes);
                    const hcSha = DampyWrapBackup.sha256Bytes(hcBytes);

                    // Corrupt & multi-page PDF must be refused without clearing valid wrap.
                    await setWrap('pubPaperbackCoverPdf', new File(['<html>bad</html>'], 'bad.pdf', { type: 'application/pdf' }));
                    if (pubWrapAssets.paperback?.sha256 !== pbSha) throw Error('Corrupt PDF cleared PB wrap');
                    await setWrap('pubPaperbackCoverPdf', new File([badMulti], 'multi.pdf', { type: 'application/pdf' }));
                    if (pubWrapAssets.paperback?.sha256 !== pbSha) throw Error('Multi-page PDF cleared PB wrap');

                    // Stale guard check.
                    const ack = document.getElementById('pubWrapReviewed');
                    const msEl = document.getElementById('pubManuscript');
                    ack.checked = true;
                    msEl.value = ms + ' EDIT';
                    msEl.dispatchEvent(new Event('input', { bubbles: true }));
                    if (ack.checked || !pubWrapStatus('paperback').stale || !pubWrapStatus('hardcover').stale) {
                      throw Error('Manuscript edit did not mark wraps stale and uncheck ack');
                    }
                    ack.checked = true;
                    document.getElementById('pubAplusReviewed').checked = true;
                    document.getElementById('pubStoryReady').checked = true;
                    document.getElementById('pubStoryReady').dataset.title = state.pkg.title;
                    await pubExportReviewBundle();
                    if (!/stale/i.test(document.getElementById('pubStatus').textContent)) {
                      throw Error('Stale export was not refused: ' + document.getElementById('pubStatus').textContent);
                    }
                    msEl.value = ms;
                    msEl.dispatchEvent(new Event('input', { bubbles: true }));

                    const pcEl = document.getElementById('pubPageCount');
                    ack.checked = true;
                    pcEl.value = '144';
                    pcEl.dispatchEvent(new Event('input', { bubbles: true }));
                    if (ack.checked || !pubWrapStatus('paperback').stale) throw Error('Page count edit did not mark wraps stale');
                    pcEl.value = '128';
                    pcEl.dispatchEvent(new Event('input', { bubbles: true }));

                    await pubWriteDraft();
                    const plate0Sha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubPlateBlob(pubPlateAssets[0]).arrayBuffer()));
                    window.__wrapHashes = JSON.stringify({ pbSha, hcSha, plate0Sha });
                    window.__wrapQa = 'ok';
                  })().catch(e => { window.__wrapQa = 'error: ' + e.message; });
                  return 'started';
                })()
                """));
        long deadline = android.os.SystemClock.elapsedRealtime() + 180_000;
        String res;
        do {
            res = NativeExportTest.eval(screen, "window.__wrapQa");
            if (!"\"running\"".equals(res)) break;
            android.os.SystemClock.sleep(500);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        assertEquals("Android wrap setup/stale checks failed", "\"ok\"", res);

        String expectedJson = NativeExportTest.eval(screen, "JSON.parse(window.__wrapHashes)");
        Context appCtx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        java.io.File out = new java.io.File(appCtx.getCacheDir(), "imp02_hashes.json");
        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
            fos.write(expectedJson.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }

        // Export real streaming binary backup via DampyAndroid chunked bridge + DocumentsUI Save!
        NativeExportTest.eval(screen, "switchTab('home'); document.getElementById('backupBinExport').click(); true");
        NativeExportTest.saveInDownloads(dev, "Streaming binary backup", "dampy-workspace-backup-imp02.dampy.zip");
        NativeExportTest.waitForPersistedExports(1);
        Log.i("DampyQA", "PASS: Android WebView persisted PB/HC wraps, refused corrupt/multi-page/stale exports, and saved DAMPY_BIN_BACKUP_V1 via chunked bridge + DocumentsUI.");
    }

    static void verifyWrapAndStreamingBackupReopen(ActivityScenario<MainActivity> screen, UiDevice dev) throws Exception {
        Context appCtx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        java.io.File hashFile = new java.io.File(appCtx.getCacheDir(), "imp02_hashes.json");
        assertTrue("Missing imp02_hashes.json from wrap-streaming-backup phase", hashFile.isFile());
        String expectedJson = new String(java.nio.file.Files.readAllBytes(hashFile.toPath()), java.nio.charset.StandardCharsets.UTF_8);

        assertTrue("Studio button unavailable for wrap-streaming-backup-reopen check",
                NativeExportTest.tapFresh(dev, 20_000, androidx.test.uiautomator.By.text("Studio")));
        NativeExportTest.awaitEditor(screen);
        assertEquals("Wrap reopen check failed to start", "\"started\"", NativeExportTest.eval(screen,
                "(() => { window.__expectedWrapJson = " + expectedJson + "; switchTab('production'); window.__wrapReopenQa = 'running'; (async () => {"
                + "  await pubDraftWrite;"
                + "  const exp = window.__expectedWrapJson;"
                + "  if (!pubWrapAssets.paperback || !pubWrapAssets.hardcover) throw Error('Missing persisted wraps after cold restart');"
                + "  const pbSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubWrapAssets.paperback.blob.arrayBuffer()));"
                + "  const hcSha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubWrapAssets.hardcover.blob.arrayBuffer()));"
                + "  if (pbSha !== exp.pbSha || hcSha !== exp.hcSha) throw Error('Wrap SHA-256 mismatch after cold restart');"
                + "  if (pubPlateAssets.length !== 20 || pubAplusAssets.length !== 12) throw Error('Asset count mismatch after restart');"
                + "  const p0Sha = DampyWrapBackup.sha256Bytes(new Uint8Array(await pubPlateBlob(pubPlateAssets[0]).arrayBuffer()));"
                + "  if (p0Sha !== exp.plate0Sha) throw Error('Plate #1 SHA-256 mismatch after restart');"
                + "  const archiveParts = [];"
                + "  const W = DampyWrapBackup;"
                + "  const payload = await dampyCollectBinaryBackupPayloadExact();"
                + "  await W.exportStreamingBackup({ workspace: payload.workspace, assets: payload.assets, createdAt: payload.createdAt, onWriteChunk: async c => archiveParts.push(c.slice()) });"
                + "  const rawArchive = new Blob(archiveParts, { type: 'application/zip' });"
                + "  const rawU8 = new Uint8Array(await rawArchive.arrayBuffer());"
                + "  const slicedOnly = new File([rawU8], 'android.dampyzip', { type: 'application/zip' });"
                + "  slicedOnly.arrayBuffer = () => { throw Error('FORBIDDEN whole-file arrayBuffer()'); };"
                + "  const bad = rawU8.slice(); bad[Math.floor(bad.length / 2)] ^= 1;"
                + "  let badRefused = false;"
                + "  try { await W.inspectStreamingBackup(new File([bad], 'bad.dampyzip')); } catch (e) { badRefused = true; }"
                + "  if (!badRefused) throw Error('Corrupt archive accepted on Android');"
                + "  const ctrl = new AbortController(); let cSteps = 0; let cancelled = false;"
                + "  try { await W.inspectStreamingBackup(slicedOnly, { signal: ctrl.signal, onProgress: () => { if (++cSteps === 2) ctrl.abort(); } }); } catch (e) { cancelled = e.name === 'AbortError'; }"
                + "  if (!cancelled) throw Error('Cancel did not abort inspectStreamingBackup');"
                + "  const checks = new Map();"
                + "  const inspected = await W.inspectStreamingBackup(slicedOnly, { onValidateAsset: async (path, bytes, sha) => {"
                + "    if (path.startsWith('assets/wraps/')) checks.set(path, { isPdf: W.isPdfEnvelope(bytes), bytes: bytes.length, sha256: sha });"
                + "    else checks.set(path, { isPdf: false, pic: DampyPictures.measure(bytes), bytes: bytes.length, sha256: sha });"
                + "  }});"
                + "  dampyValidateBinaryWorkspace(inspected.workspace, inspected.entriesByPath, checks);"
                + "  document.getElementById('pubManuscript').value = 'OTHER ANDROID MS';"
                + "  state.pkg.title = 'OTHER ANDROID';"
                + "  saveState(); await pubWriteDraft();"
                + "  const origSet = Storage.prototype.setItem;"
                + "  Storage.prototype.setItem = function(k, v) { if (k === 'dampy_launch_shortlist_v1' && String(v).includes('IMP02 Android QA')) throw new DOMException('full', 'QuotaExceededError'); return origSet.call(this, k, v); };"
                + "  let quotaMsg = '';"
                + "  try { await dampyBinaryBackupApply(inspected); } catch (e) { quotaMsg = e.message; } finally { Storage.prototype.setItem = origSet; }"
                + "  if (!/current workspace was kept/.test(quotaMsg) || document.getElementById('pubManuscript').value !== 'OTHER ANDROID MS') throw Error('Quota rollback failed: ' + quotaMsg);"
                + "  await dampyBinaryBackupApply(inspected);"
                + "  const restored = await dampyDraftStore('readonly', 'current');"
                + "  const rPbSha = W.sha256Bytes(new Uint8Array(await restored.wrapPdfs.paperback.blob.arrayBuffer()));"
                + "  const rHcSha = W.sha256Bytes(new Uint8Array(await restored.wrapPdfs.hardcover.blob.arrayBuffer()));"
                + "  if (rPbSha !== exp.pbSha || rHcSha !== exp.hcSha) throw Error('Restored wrap SHA mismatch');"
                + "  window.__wrapReopenQa = 'ok';"
                + "})().catch(e => { window.__wrapReopenQa = 'error: ' + e.message; }); return 'started'; })()"));
        long deadline = android.os.SystemClock.elapsedRealtime() + 180_000;
        String res;
        do {
            res = NativeExportTest.eval(screen, "window.__wrapReopenQa");
            if (!"\"running\"".equals(res)) break;
            android.os.SystemClock.sleep(500);
        } while (android.os.SystemClock.elapsedRealtime() < deadline);
        assertEquals("Android wrap-streaming-backup-reopen failed", "\"ok\"", res);
        Log.i("DampyQA", "PASS: Android offline cold restart verified exact PB/HC wrap & plate SHA-256s, corrupt archive refusal, cancellation, slice-only inspect, quota rollback, and binary restore.");
    }
}
