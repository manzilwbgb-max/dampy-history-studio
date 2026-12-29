package com.dampy.history;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Runs at most one free public-source weekly research step inside the app's own WebView
 * profile and origin (https://appassets.androidplatform.net/index.html), correlated by
 * a unique runId via window.DampyPublishing.runDue({maxMs, runId}) and runResult(runId).
 *
 * Strictly never approves outlines, runs AI, writes chapters, loads Book plans, confirms
 * KDP Select, or creates/uploads files.
 */
public final class WeeklyResearchWorker extends Worker {
    private static final String TAG = WeeklyResearchScheduler.TAG;
    private static final long MAX_RUN_MS = 420_000L; // 7 min, leaving margin before WorkManager 10 min cap
    private static final long READY_TIMEOUT_MS = 30_000L;
    private static final long POLL_INTERVAL_MS = 2_000L;
    private static final long TOTAL_TIMEOUT_MS = 450_000L;
    private static final int NOTIFICATION_ID = 4210;

    public WeeklyResearchWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        long now = System.currentTimeMillis();
        if (WeeklyResearchScheduler.shouldSkipForCooldown(context, now)) {
            Log.i(TAG, "DAMPY_BG_COOLDOWN_SKIP");
            return Result.success();
        }
        final String runId = "wm-" + UUID.randomUUID();
        final Handler mainHandler = new Handler(Looper.getMainLooper());
        final AtomicReference<WebView> viewRef = new AtomicReference<>();
        final AtomicBoolean pageReady = new AtomicBoolean(false);
        final CountDownLatch readyLatch = new CountDownLatch(1);
        final AtomicReference<JSONObject> reportRef = new AtomicReference<>();

        try {
            mainHandler.post(() -> {
                if (isStopped()) {
                    readyLatch.countDown();
                    return;
                }
                try {
                    WebView view = createHeadlessWebView(context, pageReady, readyLatch);
                    viewRef.set(view);
                    view.loadUrl(MainActivity.START_URL);
                } catch (RuntimeException e) {
                    Log.w(TAG, "DAMPY_BG_WEBVIEW_UNAVAILABLE: " + e.getClass().getSimpleName());
                    readyLatch.countDown();
                }
            });

            if (!readyLatch.await(READY_TIMEOUT_MS, TimeUnit.MILLISECONDS) || !pageReady.get() || isStopped()) {
                WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                        context, runId, "", "failed", WeeklyResearchScheduler.DEFAULT_RETRY_MS, System.currentTimeMillis());
                return Result.success();
            }

            if (!waitForApi(mainHandler, viewRef, READY_TIMEOUT_MS)) {
                WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                        context, runId, "", "failed", WeeklyResearchScheduler.DEFAULT_RETRY_MS, System.currentTimeMillis());
                return Result.success();
            }

            String quotedId = JSONObject.quote(runId);
            String startJs = "(function(){try{window.DampyPublishing.runDue({maxMs:" + MAX_RUN_MS
                    + ",runId:" + quotedId + "});return 'started';}catch(e){return 'error';}})()";
            String started = evalSync(mainHandler, viewRef, startJs, 5_000L);
            if (!"\"started\"".equals(started)) {
                WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                        context, runId, "", "failed", WeeklyResearchScheduler.DEFAULT_RETRY_MS, System.currentTimeMillis());
                return Result.success();
            }

            String pollJs = "(function(){var r=window.DampyPublishing.runResult(" + quotedId
                    + ");return r?JSON.stringify(r):null;})()";
            long deadline = System.currentTimeMillis() + TOTAL_TIMEOUT_MS;
            while (System.currentTimeMillis() < deadline && !isStopped()) {
                Thread.sleep(POLL_INTERVAL_MS);
                String raw = evalSync(mainHandler, viewRef, pollJs, 5_000L);
                if (raw != null && !"null".equals(raw)) {
                    String unwrapped = new org.json.JSONArray("[" + raw + "]").getString(0);
                    JSONObject report = new JSONObject(unwrapped);
                    if (runId.equals(report.optString("runId", ""))) {
                        reportRef.set(report);
                        break;
                    }
                }
            }

            JSONObject report = reportRef.get();
            if (report == null) {
                WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                        context, runId, "", "time", WeeklyResearchScheduler.MIN_RETRY_MS, System.currentTimeMillis());
                return Result.success();
            }

            String outcome = report.optString("outcome", "failed");
            String week = report.optString("week", "");
            long rawRetry = report.isNull("retryAfterMs") ? 0L : report.optLong("retryAfterMs", 0L);
            long retryMs = WeeklyResearchScheduler.computeRetryMs(outcome, rawRetry);
            WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                    context, runId, week, outcome, retryMs, System.currentTimeMillis());

            String needsPerson = report.isNull("needsPerson") ? null : report.optString("needsPerson", null);
            maybeNotify(context, week, needsPerson);
            Log.i(TAG, "DAMPY_BG_DONE outcome=" + outcome + " week=" + week);
            return Result.success();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                    context, runId, "", "time", WeeklyResearchScheduler.MIN_RETRY_MS, System.currentTimeMillis());
            return Result.success();
        } catch (JSONException | RuntimeException e) {
            Log.w(TAG, "DAMPY_BG_ERROR: " + e.getClass().getSimpleName());
            WeeklyResearchScheduler.recordOutcomeAndScheduleRetry(
                    context, runId, "", "failed", WeeklyResearchScheduler.DEFAULT_RETRY_MS, System.currentTimeMillis());
            return Result.success();
        } finally {
            final CountDownLatch destroyLatch = new CountDownLatch(1);
            mainHandler.post(() -> {
                WebView view = viewRef.getAndSet(null);
                if (view != null) {
                    try {
                        view.stopLoading();
                        view.destroy();
                    } catch (RuntimeException ignored) { }
                }
                destroyLatch.countDown();
            });
            try { destroyLatch.await(3_000L, TimeUnit.MILLISECONDS); }
            catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        }
    }

    private boolean waitForApi(Handler mainHandler, AtomicReference<WebView> viewRef, long timeoutMs)
            throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        String checkJs = "Boolean(window.DampyPublishing && typeof window.DampyPublishing.runDue==='function'"
                + " && typeof window.DampyPublishing.runResult==='function')";
        while (System.currentTimeMillis() < deadline && !isStopped()) {
            String answer = evalSync(mainHandler, viewRef, checkJs, 5_000L);
            if ("true".equals(answer)) return true;
            Thread.sleep(500L);
        }
        return false;
    }

    private String evalSync(Handler mainHandler, AtomicReference<WebView> viewRef, String js, long timeoutMs)
            throws InterruptedException {
        final AtomicReference<String> out = new AtomicReference<>(null);
        final CountDownLatch latch = new CountDownLatch(1);
        mainHandler.post(() -> {
            WebView view = viewRef.get();
            if (view == null || isStopped()) {
                latch.countDown();
                return;
            }
            view.evaluateJavascript(js, value -> {
                out.set(value);
                latch.countDown();
            });
        });
        latch.await(timeoutMs, TimeUnit.MILLISECONDS);
        return out.get();
    }

    private WebView createHeadlessWebView(Context context, AtomicBoolean pageReady, CountDownLatch readyLatch) {
        WebView view = new WebView(context);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                return true; // Never log manuscript text, titles or URLs from background worker.
            }
        });
        view.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                if (MainActivity.START_URL.equals(url)) {
                    pageReady.set(true);
                    readyLatch.countDown();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return true; // Headless worker never navigates away or opens external browsers.
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                return MainActivity.interceptLocalAsset(context, request);
            }
        });
        return view;
    }

    private void maybeNotify(Context context, String week, String needsPerson) {
        SharedPreferences prefs = context.getSharedPreferences(WeeklyResearchScheduler.PREFS_NAME, Context.MODE_PRIVATE);
        String lastKey = prefs.getString(WeeklyResearchScheduler.KEY_LAST_NOTIFIED, "");
        if (!WeeklyResearchScheduler.shouldNotify(lastKey, week, needsPerson)) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    WeeklyResearchScheduler.CHANNEL_ID,
                    "Weekly research ready",
                    NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Notifies when weekly public-source research needs your review.");
            manager.createNotificationChannel(channel);
        }
        String text;
        switch (needsPerson) {
            case "choose-topic":
                text = "Weekly research found leads for you to review.";
                break;
            case "write-outline":
                text = "Your topic is ready for an outline.";
                break;
            default:
                text = "Your weekly outline is ready for your approval.";
                break;
        }
        Intent open = new Intent(context, MainActivity.class);
        open.putExtra(MainActivity.EXTRA_OPEN_TAB, "trends");
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent tap = PendingIntent.getActivity(context, NOTIFICATION_ID, open, flags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, WeeklyResearchScheduler.CHANNEL_ID)
                : new Notification.Builder(context);
        builder.setSmallIcon(R.mipmap.dampy_brand_launcher)
                .setContentTitle("DAMPY Research Ready")
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(tap);
        manager.notify(NOTIFICATION_ID, builder.build());
        prefs.edit().putString(WeeklyResearchScheduler.KEY_LAST_NOTIFIED, week + "|" + needsPerson).apply();
    }
}
