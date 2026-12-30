package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

@RunWith(AndroidJUnit4.class)
public class NativeSecurityAndMp4Test {

    private static final String TAG = "DampyQA";

    @Test
    public void nativeSecurityKeystoreAndLockout() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        DampySecurityManager sec = new DampySecurityManager(ctx);
        sec.removePin();
        sec.setSecureScreenEnabled(false);
        try {
            assertFalse("Clean install PIN must default OFF", sec.isPinConfigured());
            assertFalse("Clean install must start unlocked", sec.isLocked());
            assertTrue("AndroidKeyStore must be ready", sec.isKeystoreReady());

            // Reject invalid PIN formats
            for (String bad : new String[]{"", "12", "123", "abcd", "123456789"}) {
                try {
                    sec.configurePin(bad);
                    fail("Expected IllegalArgumentException for PIN: " + bad);
                } catch (IllegalArgumentException expected) {
                    // ok
                }
            }

            // Configure valid 6-digit PIN and verify zero plaintext storage
            final String secretPin = "246810";
            sec.configurePin(secretPin);
            assertTrue(sec.isPinConfigured());
            SharedPreferences prefs = ctx.getSharedPreferences(DampySecurityManager.PREFS_NAME, Context.MODE_PRIVATE);
            String allPrefs = prefs.getAll().toString();
            assertFalse("Raw PIN must NEVER be stored in SharedPreferences", allPrefs.contains(secretPin));
            assertTrue(prefs.contains("wrapped_iv"));
            assertTrue(prefs.contains("wrapped_ct"));

            // Cold start must lock when PIN is configured
            sec.resetSessionForColdStart();
            assertTrue("Cold start with configured PIN must be locked", sec.isLocked());

            // Lockout backoff after 5 consecutive wrong attempts
            long t0 = 1_790_000_000_000L;
            for (int i = 1; i <= 4; i++) {
                DampySecurityManager.VerifyResult r = sec.verifyPin("000000", t0 + i);
                assertFalse(r.ok);
                assertFalse("Should not lock before 5th failure", r.lockedOut);
                assertEquals(5 - i, r.attemptsRemaining);
            }
            DampySecurityManager.VerifyResult locked = sec.verifyPin("000000", t0 + 5);
            assertFalse(locked.ok);
            assertTrue("5th failure must trigger lockout", locked.lockedOut);
            assertTrue("Expected >= 29s lockout", locked.retryAfterSec >= 29);

            // Even the right PIN is rejected during active lockout
            DampySecurityManager.VerifyResult duringLock = sec.verifyPin(secretPin, t0 + 10_000L);
            assertFalse(duringLock.ok);
            assertTrue(duringLock.lockedOut);

            // After lockout expires, right PIN succeeds and resets failure counter
            DampySecurityManager.VerifyResult unlocked = sec.verifyPin(secretPin, t0 + 35_000L);
            assertTrue("Correct PIN should unlock after backoff", unlocked.ok);
            assertFalse(sec.isLocked());
            assertEquals(0, sec.getFailedAttempts());

            // Background timeout relocks; manual lockNow relocks immediately
            sec.markPaused(t0 + 40_000L);
            sec.onForeground(t0 + 45_000L, false);
            assertFalse("Short pause < 30s must not relock", sec.isLocked());
            sec.onForeground(t0 + 40_000L + DampySecurityManager.BACKGROUND_RELOCK_MS + 1000L, true);
            assertFalse("Active file picker/export must bypass background relock", sec.isLocked());
            sec.onForeground(t0 + 40_000L + DampySecurityManager.BACKGROUND_RELOCK_MS + 1000L, false);
            assertTrue("Background pause >= 30s must relock", sec.isLocked());

            // Status JSON reflects honest engine details
            JSONObject status = new JSONObject(sec.getStatusJson());
            assertTrue(status.getBoolean("native"));
            assertTrue(status.getBoolean("pinConfigured"));
            assertTrue(status.getBoolean("locked"));
            assertEquals("AES/GCM/NoPadding", status.getString("cipher"));
            assertEquals("PBKDF2WithHmacSHA256", status.getString("kdf"));

            // FLAG_SECURE preference persists across new manager instance
            sec.setSecureScreenEnabled(true);
            assertTrue(new DampySecurityManager(ctx).isSecureScreenEnabled());

            Log.i(TAG, "NATIVE_SECURITY_PASS kdf=PBKDF2WithHmacSHA256 cipher=AES/GCM/NoPadding lockout=5->30s");
        } finally {
            sec.removePin();
            sec.setSecureScreenEnabled(false);
            assertFalse(sec.isPinConfigured());
            assertFalse(sec.isLocked());
        }
    }

    @Test
    public void nativeMp4EncoderProducesValidPlayableH264() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertTrue("Device/emulator must expose a video/avc encoder", DampyMp4Encoder.isAvcEncoderAvailable());

        String payload = "{"
                + "\"width\":720,\"height\":1280,\"fps\":24,\"durationSec\":2,"
                + "\"title\":\"The Invented River Chart\","
                + "\"subtitle\":\"Synthetic QA Promo\","
                + "\"epistemicTag\":\"RECONSTRUCTION\","
                + "\"aiDisclosure\":true,"
                + "\"published\":false,"
                + "\"badgeCorner\":\"top-left\","
                + "\"shots\":["
                + "  {\"caption\":\"Beat 1: Verified archival note\",\"epistemicTag\":\"FACT\",\"durationSec\":1},"
                + "  {\"caption\":\"Beat 2: Clearly labeled reconstruction\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":1}"
                + "]}";
        DampyMp4Encoder.Spec spec = DampyMp4Encoder.Spec.fromJson(payload);
        File out = File.createTempFile("dampy-qa-mp4-", ".mp4", ctx.getCacheDir());
        File cancelledOut = File.createTempFile("dampy-qa-cancel-", ".mp4", ctx.getCacheDir());
        try {
            // 1. Cancel semantics must abort and delete incomplete temp output
            try {
                DampyMp4Encoder.encode(spec, cancelledOut, new AtomicBoolean(true), null);
                fail("Pre-cancelled encode should throw IOException");
            } catch (IOException expected) {
                assertFalse("Cancelled temp MP4 must be deleted", cancelledOut.exists());
            }

            // 2. Real H.264 encode
            AtomicInteger maxPct = new AtomicInteger(0);
            DampyMp4Encoder.EncodeResult res = DampyMp4Encoder.encode(
                    spec, out, new AtomicBoolean(false),
                    (pct, frame, total, phase) -> {
                        if (pct > maxPct.get()) maxPct.set(pct);
                    });
            assertTrue("MP4 must be non-trivial size", res.bytes > 8_000);
            assertTrue("Valid SHA-256 hex", res.sha256.matches("^[0-9a-f]{64}$"));
            assertEquals(720, res.width);
            assertEquals(1280, res.height);
            assertEquals(100, maxPct.get());
            DampyMp4Encoder.verifyFtypBox(out);

            // 3. Verify container & video/avc track via MediaExtractor
            MediaExtractor extractor = new MediaExtractor();
            try {
                extractor.setDataSource(out.getAbsolutePath());
                int avcTrack = -1;
                MediaFormat trackFmt = null;
                for (int i = 0; i < extractor.getTrackCount(); i++) {
                    MediaFormat f = extractor.getTrackFormat(i);
                    String mime = f.getString(MediaFormat.KEY_MIME);
                    if (DampyMp4Encoder.MIME_AVC.equalsIgnoreCase(mime)) {
                        avcTrack = i;
                        trackFmt = f;
                        break;
                    }
                }
                assertTrue("MP4 must contain a video/avc track", avcTrack >= 0 && trackFmt != null);
                assertEquals(720, trackFmt.getInteger(MediaFormat.KEY_WIDTH));
                assertEquals(1280, trackFmt.getInteger(MediaFormat.KEY_HEIGHT));
                long durUs = trackFmt.getLong(MediaFormat.KEY_DURATION);
                assertTrue("Track duration must be >= 1.5s, got " + durUs, durUs >= 1_500_000L);
                extractor.selectTrack(avcTrack);
                ByteBuffer sample = ByteBuffer.allocate(256 * 1024);
                int sampleSize = extractor.readSampleData(sample, 0);
                assertTrue("Must read non-empty H.264 sample", sampleSize > 0);
            } finally {
                extractor.release();
            }

            // 4. Verify decoded frame via MediaMetadataRetriever (proves playable emerald frame)
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(out.getAbsolutePath());
                assertEquals("yes", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO));
                assertEquals("720", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                assertEquals("1280", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                Bitmap frame = retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                assertNotNull("Decoded frame 0 must not be null", frame);
                try {
                    assertEquals(720, frame.getWidth());
                    assertEquals(1280, frame.getHeight());
                    // Corner background pixel should be dark emerald (green >= red && green >= blue && not white)
                    int corner = frame.getPixel(40, 40);
                    int r = Color.red(corner);
                    int g = Color.green(corner);
                    int b = Color.blue(corner);
                    assertTrue("Expected dark emerald background pixel, got RGB(" + r + "," + g + "," + b + ")",
                            g > r && g >= b && g > 15 && g < 140);
                } finally {
                    frame.recycle();
                }
            } finally {
                retriever.release();
            }

            Log.i(TAG, "NATIVE_MP4_PASS codec=" + res.codecName + " bytes=" + res.bytes
                    + " sha256=" + res.sha256 + " w=" + res.width + " h=" + res.height
                    + " durMs=" + res.durationMs + " colorFmt=" + res.colorFormat);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            //noinspection ResultOfMethodCallIgnored
            cancelledOut.delete();
        }
    }

    @Test
    public void nativeOverlayAndActivityBridge() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        DampySecurityManager sec = new DampySecurityManager(ctx);
        sec.removePin();
        sec.setSecureScreenEnabled(false);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                try {
                    sec.configurePin("1357");
                    sec.lockNow();
                    activity.refreshLockUi();
                    // Verify FLAG_SECURE applied while locked
                    int flags = activity.getWindow().getAttributes().flags;
                    assertTrue("FLAG_SECURE must be active while locked",
                            (flags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
                    View overlay = sec.buildLockOverlay(activity, () -> { });
                    assertNotNull("Lock overlay view must be constructed", overlay);
                    // Unlock and verify clean flag removal
                    sec.unlockSession();
                    sec.removePin();
                    activity.refreshLockUi();
                    int clearedFlags = activity.getWindow().getAttributes().flags;
                    assertFalse("FLAG_SECURE must clear when unlocked and opt-out",
                            (clearedFlags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
                    Log.i(TAG, "NATIVE_OVERLAY_PASS flag_secure=toggle_verified");
                } catch (Exception e) {
                    throw new AssertionError("Overlay/bridge check failed", e);
                }
            });
            // Ensure UI thread updates posted by refreshLockUi execute cleanly
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        } finally {
            sec.removePin();
            sec.setSecureScreenEnabled(false);
        }
    }
}
