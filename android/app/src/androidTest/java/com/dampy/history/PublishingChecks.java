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
}
