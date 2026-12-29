package com.dampy.history;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import java.util.concurrent.TimeUnit;

/**
 * Schedules the single unique weekly background research job using WorkManager.
 * Duplicate jobs are prevented at both periodic (KEEP) and retry (KEEP) layers,
 * plus per-run cooldown tracking before any WebView or network call is started.
 */
final class WeeklyResearchScheduler {
    static final String PERIODIC_WORK_NAME = "dampy_weekly_research_periodic";
    static final String RETRY_WORK_NAME = "dampy_weekly_research_retry";
    static final String PREFS_NAME = "dampy-weekly-bg";
    static final String CHANNEL_ID = "dampy_weekly_research";
    static final String KEY_NEXT_ALLOWED_MS = "next_allowed_ms";
    static final String KEY_LAST_OUTCOME = "last_outcome";
    static final String KEY_LAST_WEEK = "last_week";
    static final String KEY_LAST_RUN_ID = "last_run_id";
    static final String KEY_LAST_NOTIFIED = "last_notified_key";
    static final long DEFAULT_RETRY_MS = 3_600_000L; // 1 hour fallback per background-runs.md
    static final long MIN_RETRY_MS = 60_000L;
    static final String TAG = "DampyBgResearch";

    private WeeklyResearchScheduler() {}

    static void ensureScheduled(Context context) {
        try {
            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build();
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                    WeeklyResearchWorker.class, 7, TimeUnit.DAYS)
                    .setConstraints(constraints)
                    .addTag(PERIODIC_WORK_NAME)
                    .build();
            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniquePeriodicWork(
                            PERIODIC_WORK_NAME,
                            ExistingPeriodicWorkPolicy.KEEP,
                            request);
        } catch (RuntimeException e) {
            // Never crash launcher/editor if WorkManager initialization is unavailable in a restricted host.
            Log.w(TAG, "DAMPY_BG_SCHEDULE_SKIPPED: " + e.getClass().getSimpleName());
        }
    }

    static boolean shouldSkipForCooldown(Context context, long nowMs) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return nowMs < prefs.getLong(KEY_NEXT_ALLOWED_MS, 0L);
    }

    /** Returns wait duration in ms (> 0 to retry, 0 if no retry is needed for this week). */
    static long computeRetryMs(String outcome, long rawRetryAfterMs) {
        if (outcome == null) return Math.max(MIN_RETRY_MS, rawRetryAfterMs > 0 ? rawRetryAfterMs : DEFAULT_RETRY_MS);
        switch (outcome) {
            case "finished":
            case "done":
            case "off":
            case "clock":
                return 0L;
            case "time":
            case "changed":
                return Math.max(MIN_RETRY_MS, rawRetryAfterMs > 0 ? rawRetryAfterMs : MIN_RETRY_MS);
            case "busy":
                return Math.max(MIN_RETRY_MS, rawRetryAfterMs > 0 ? rawRetryAfterMs : 90_000L);
            case "quota":
            case "waiting":
            case "offline":
            case "storage":
            case "empty":
            case "failed":
            default:
                // Unknown outcomes are treated like failed per background-runs.md.
                return Math.max(MIN_RETRY_MS, rawRetryAfterMs > 0 ? rawRetryAfterMs : DEFAULT_RETRY_MS);
        }
    }

    static boolean shouldNotify(String lastNotifiedKey, String week, String needsPerson) {
        if (week == null || week.isEmpty() || needsPerson == null || needsPerson.isEmpty()) return false;
        if (!"choose-topic".equals(needsPerson)
                && !"write-outline".equals(needsPerson)
                && !"approve-outline".equals(needsPerson)) {
            return false;
        }
        String nextKey = week + "|" + needsPerson;
        return !nextKey.equals(lastNotifiedKey);
    }

    static void recordOutcomeAndScheduleRetry(Context context, String runId, String week,
                                              String outcome, long retryMs, long nowMs) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit()
                .putString(KEY_LAST_RUN_ID, runId == null ? "" : runId)
                .putString(KEY_LAST_WEEK, week == null ? "" : week)
                .putString(KEY_LAST_OUTCOME, outcome == null ? "failed" : outcome);
        if (retryMs > 0L) {
            editor.putLong(KEY_NEXT_ALLOWED_MS, nowMs + retryMs);
            editor.apply();
            enqueueRetry(context, retryMs);
        } else {
            editor.putLong(KEY_NEXT_ALLOWED_MS, 0L);
            editor.apply();
        }
    }

    private static void enqueueRetry(Context context, long delayMs) {
        try {
            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build();
            OneTimeWorkRequest retry = new OneTimeWorkRequest.Builder(WeeklyResearchWorker.class)
                    .setConstraints(constraints)
                    .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                    .addTag(RETRY_WORK_NAME)
                    .build();
            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniqueWork(RETRY_WORK_NAME, ExistingWorkPolicy.KEEP, retry);
        } catch (RuntimeException e) {
            Log.w(TAG, "DAMPY_BG_RETRY_SKIPPED: " + e.getClass().getSimpleName());
        }
    }
}
