package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.util.Log;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Checks added for the current release (Research/Royalties/Pipeline tabs, runResult API,
 * WorkManager unique periodic job deduplication, and Brand Assets v2 launcher icon).
 * Kept in its own class so older APKs (main v4 / 1.1.0) instrumented during upgrade-seed
 * and legacy-export never need to verify or resolve these newer classes or resources.
 */
final class PublishingChecks {
    private PublishingChecks() {}

    static void verifyOnReopen(ActivityScenario<MainActivity> screen) throws Exception {
        assertEquals("Research/Royalties/Pipeline tabs or runResult API failed", "true", NativeExportTest.eval(screen, """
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
                  const hasRunResult = Boolean(window.DampyPublishing && typeof window.DampyPublishing.runResult === 'function');
                  const hasIndia = Boolean(window.DampyRoyalty && typeof window.DampyRoyalty.estimate === 'function');
                  return r1 && r2 && r3 && hasRunResult && hasIndia;
                })()
                """));
        Log.i("DampyQA", "PASS: Research, Royalties, and Pipeline tabs opened cleanly inside WebView with DampyPublishing.runResult and DampyRoyalty.estimate.");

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
}
