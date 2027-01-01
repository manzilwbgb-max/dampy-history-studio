package com.dampy.history;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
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
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;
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

            for (String bad : new String[]{"", "12", "123", "abcd", "123456789"}) {
                try {
                    sec.configurePin(bad);
                    fail("Expected IllegalArgumentException for PIN: " + bad);
                } catch (IllegalArgumentException expected) {
                    // ok
                }
            }

            final String secretPin = "246810";
            sec.configurePin(secretPin);
            assertTrue(sec.isPinConfigured());
            SharedPreferences prefs = ctx.getSharedPreferences(DampySecurityManager.PREFS_NAME, Context.MODE_PRIVATE);
            String allPrefs = prefs.getAll().toString();
            assertFalse("Raw PIN must NEVER be stored in SharedPreferences", allPrefs.contains(secretPin));
            assertTrue(prefs.contains("wrapped_iv"));
            assertTrue(prefs.contains("wrapped_ct"));

            sec.resetSessionForColdStart();
            assertTrue("Cold start with configured PIN must be locked", sec.isLocked());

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

            DampySecurityManager.VerifyResult duringLock = sec.verifyPin(secretPin, t0 + 10_000L);
            assertFalse(duringLock.ok);
            assertTrue(duringLock.lockedOut);

            DampySecurityManager.VerifyResult unlocked = sec.verifyPin(secretPin, t0 + 35_000L);
            assertTrue("Correct PIN should unlock after backoff", unlocked.ok);
            assertFalse(sec.isLocked());
            assertEquals(0, sec.getFailedAttempts());

            sec.markPaused(t0 + 40_000L);
            sec.onForeground(t0 + 45_000L, false);
            assertFalse("Short pause < 30s must not relock", sec.isLocked());
            sec.onForeground(t0 + 40_000L + DampySecurityManager.BACKGROUND_RELOCK_MS + 1000L, true);
            assertFalse("Active file picker/export must bypass background relock", sec.isLocked());
            sec.onForeground(t0 + 40_000L + DampySecurityManager.BACKGROUND_RELOCK_MS + 1000L, false);
            assertTrue("Background pause >= 30s must relock", sec.isLocked());

            JSONObject status = new JSONObject(sec.getStatusJson());
            assertTrue(status.getBoolean("native"));
            assertTrue(status.getBoolean("pinConfigured"));
            assertTrue(status.getBoolean("locked"));
            assertEquals("AES/GCM/NoPadding", status.getString("cipher"));
            assertEquals("PBKDF2WithHmacSHA256", status.getString("kdf"));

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
    public void nativeShorts1080pWithVisualsAudioAndPlayback() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertTrue("Device/emulator must expose video/avc encoder", DampyMp4Encoder.isAvcEncoderAvailable());
        assertTrue("Device/emulator must expose audio/mp4a-latm encoder", DampyNarrationEngine.isAacEncoderAvailable());

        File img1 = writeSyntheticPlateJpeg(ctx.getCacheDir(), "dampy-qa-plate1-", 0xFF0A4D5E, 0xFFE5B35D);
        File img2 = writeSyntheticPlateJpeg(ctx.getCacheDir(), "dampy-qa-plate2-", 0xFF4B2B16, 0xFFF4CA82);
        Map<String, File> staged = new HashMap<>();
        staged.put("plate-1", img1);
        staged.put("plate-2", img2);

        String payload = "{"
                + "\"width\":1080,\"height\":1920,\"fps\":24,\"durationSec\":15,"
                + "\"title\":\"The Invented River Chart\","
                + "\"subtitle\":\"15s Synthetic Shorts QA\","
                + "\"epistemicTag\":\"FACT\","
                + "\"aiDisclosure\":true,"
                + "\"published\":false,"
                + "\"badgeCorner\":\"top-left\","
                + "\"includeAudio\":true,"
                + "\"ambientBed\":true,"
                + "\"narrationMode\":\"auto\","
                + "\"narrationLang\":\"en\","
                + "\"coverAssetId\":\"plate-1\","
                + "\"shots\":["
                + "  {\"caption\":\"Beat 1: Verified archival map note\",\"narration\":\"Beat one: verified archival map note.\",\"epistemicTag\":\"FACT\",\"durationSec\":5,\"motion\":\"zoom-in\",\"assetId\":\"plate-1\",\"creditLine\":\"Synthetic PD Archive Test\",\"isAi\":false},"
                + "  {\"caption\":\"Beat 2: Clearly labeled reconstruction\",\"narration\":\"Beat two: clearly labeled reconstruction.\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":5,\"motion\":\"pan-right\",\"assetId\":\"plate-2\",\"creditLine\":\"Synthetic AI QA Plate\",\"isAi\":true},"
                + "  {\"caption\":\"Beat 3: Draft preview — sources pending\",\"narration\":\"Beat three: draft preview, verify sources before release.\",\"epistemicTag\":\"FACT\",\"durationSec\":5,\"motion\":\"zoom-out\",\"assetId\":\"plate-1\",\"creditLine\":\"Synthetic PD Archive Test\",\"isAi\":false}"
                + "]}";
        DampyMp4Encoder.Spec spec = DampyMp4Encoder.Spec.fromJson(payload);
        File out = File.createTempFile("dampy-qa-1080p-", ".mp4", ctx.getCacheDir());
        File cancelledOut = File.createTempFile("dampy-qa-cancel-", ".mp4", ctx.getCacheDir());
        try {
            // 1. Cancellation must abort cleanly and leave no output file
            try {
                DampyMp4Encoder.encode(ctx, spec, staged, cancelledOut, new AtomicBoolean(true), null);
                fail("Pre-cancelled encode should throw IOException");
            } catch (IOException expected) {
                assertFalse("Cancelled temp MP4 must be deleted", cancelledOut.exists());
            }

            // 2. Genuine 1080x1920 15s H.264 + AAC-LC encode with staged rights-cleared plates
            AtomicInteger maxPct = new AtomicInteger(0);
            DampyMp4Encoder.EncodeResult res = DampyMp4Encoder.encode(
                    ctx, spec, staged, out, new AtomicBoolean(false),
                    (pct, frame, total, phase) -> {
                        if (pct > maxPct.get()) maxPct.set(pct);
                    });
            assertEquals(1080, res.width);
            assertEquals(1920, res.height);
            assertEquals(15_000L, res.durationMs);
            assertTrue("Must contain real audio track", res.hasAudio);
            assertFalse("Normal KVM RAM must NOT trigger 720p fallback", res.lowRamFallback);
            assertEquals(3, res.visualShotsUsed);
            assertTrue("15s 1080p MP4 must be substantial size", res.bytes > 100_000);
            assertTrue("Valid SHA-256 hex", res.sha256.matches("^[0-9a-f]{64}$"));
            assertEquals(100, maxPct.get());
            DampyMp4Encoder.verifyFtypBox(out);

            // 3. Verify BOTH video/avc AND audio/mp4a-latm tracks via MediaExtractor
            MediaExtractor extractor = new MediaExtractor();
            try {
                extractor.setDataSource(out.getAbsolutePath());
                int avcTrack = -1;
                int aacTrack = -1;
                MediaFormat vFmt = null;
                MediaFormat aFmt = null;
                for (int i = 0; i < extractor.getTrackCount(); i++) {
                    MediaFormat f = extractor.getTrackFormat(i);
                    String mime = f.getString(MediaFormat.KEY_MIME);
                    if (DampyMp4Encoder.MIME_AVC.equalsIgnoreCase(mime)) {
                        avcTrack = i;
                        vFmt = f;
                    } else if (DampyNarrationEngine.MIME_AAC.equalsIgnoreCase(mime)) {
                        aacTrack = i;
                        aFmt = f;
                    }
                }
                assertTrue("MP4 must contain video/avc track", avcTrack >= 0 && vFmt != null);
                assertTrue("MP4 must contain audio/mp4a-latm track", aacTrack >= 0 && aFmt != null);
                assertEquals(1080, vFmt.getInteger(MediaFormat.KEY_WIDTH));
                assertEquals(1920, vFmt.getInteger(MediaFormat.KEY_HEIGHT));
                long vDurUs = vFmt.getLong(MediaFormat.KEY_DURATION);
                long aDurUs = aFmt.getLong(MediaFormat.KEY_DURATION);
                assertTrue("Video duration must be >= 14.5s, got " + vDurUs, vDurUs >= 14_500_000L);
                assertTrue("Audio duration must be >= 14.5s, got " + aDurUs, aDurUs >= 14_500_000L);
                assertEquals(DampyNarrationEngine.SAMPLE_RATE, aFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE));

                ByteBuffer sample = ByteBuffer.allocate(512 * 1024);
                extractor.selectTrack(avcTrack);
                assertTrue("Must read non-empty video sample", extractor.readSampleData(sample, 0) > 0);
                extractor.unselectTrack(avcTrack);
                sample.clear();
                extractor.selectTrack(aacTrack);
                assertTrue("Must read non-empty AAC audio sample", extractor.readSampleData(sample, 0) > 0);
            } finally {
                extractor.release();
            }

            // 4. Verify decoded frames across shot transition (0s vs 7s) via MediaMetadataRetriever
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(out.getAbsolutePath());
                assertEquals("yes", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO));
                assertEquals("yes", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
                assertEquals("1080", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                assertEquals("1920", retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                long metaDur = Long.parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                assertTrue("Retriever duration >= 14500ms, got " + metaDur, metaDur >= 14_500L);

                Bitmap f0 = retriever.getFrameAtTime(500_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                Bitmap f7 = retriever.getFrameAtTime(7_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                assertNotNull("Decoded frame at 0.5s must not be null", f0);
                assertNotNull("Decoded frame at 7.0s must not be null", f7);
                try {
                    assertEquals(1080, f0.getWidth());
                    assertEquals(1920, f0.getHeight());
                    // Shot 1 uses teal plate; shot 2 uses warm sepia plate -> mid-edge pixels must differ.
                    int p0 = f0.getPixel(180, 960);
                    int p7 = f7.getPixel(180, 960);
                    int colorDiff = Math.abs(Color.red(p0) - Color.red(p7))
                            + Math.abs(Color.green(p0) - Color.green(p7))
                            + Math.abs(Color.blue(p0) - Color.blue(p7));
                    assertTrue("Expected distinct plate frames across shot change (diff=" + colorDiff + ")", colorDiff > 20);
                } finally {
                    f0.recycle();
                    f7.recycle();
                }
            } finally {
                retriever.release();
            }

            // 5. Verify Android MediaPlayer prepares and reads both tracks cleanly (real playback demux path)
            MediaPlayer mp = new MediaPlayer();
            try {
                mp.setDataSource(out.getAbsolutePath());
                mp.prepare();
                assertEquals(1080, mp.getVideoWidth());
                assertEquals(1920, mp.getVideoHeight());
                assertTrue("MediaPlayer duration >= 14500ms", mp.getDuration() >= 14_500);
                MediaPlayer.TrackInfo[] tracks = mp.getTrackInfo();
                boolean hasVideoInfo = false;
                boolean hasAudioInfo = false;
                for (MediaPlayer.TrackInfo ti : tracks) {
                    if (ti.getTrackType() == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_VIDEO) hasVideoInfo = true;
                    if (ti.getTrackType() == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO) hasAudioInfo = true;
                }
                assertTrue("MediaPlayer must see video track", hasVideoInfo);
                assertTrue("MediaPlayer must see audio track", hasAudioInfo);
            } finally {
                mp.release();
            }

            Log.i(TAG, "NATIVE_SHORTS_1080P_PASS codec=" + res.codecName
                    + " audioCodec=" + res.audioCodecName
                    + " audioSource=" + res.audioSource
                    + " narrationSynthesized=" + res.narrationSynthesized
                    + " bytes=" + res.bytes
                    + " sha256=" + res.sha256
                    + " w=" + res.width + " h=" + res.height
                    + " durMs=" + res.durationMs
                    + " visuals=" + res.visualShotsUsed
                    + " hasAudio=" + res.hasAudio);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
            //noinspection ResultOfMethodCallIgnored
            cancelledOut.delete();
            //noinspection ResultOfMethodCallIgnored
            img1.delete();
            //noinspection ResultOfMethodCallIgnored
            img2.delete();
        }
    }

    @Test
    public void nativeLowRamFallbackProduces720pAv() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String payload = "{"
                + "\"width\":1080,\"height\":1920,\"fps\":24,\"durationSec\":2,"
                + "\"title\":\"Low RAM Fallback Check\","
                + "\"includeAudio\":true,\"narrationMode\":\"cue-bed\","
                + "\"forceLowRam\":true"
                + "}";
        DampyMp4Encoder.Spec spec = DampyMp4Encoder.Spec.fromJson(payload);
        File out = File.createTempFile("dampy-qa-lowram-", ".mp4", ctx.getCacheDir());
        try {
            DampyMp4Encoder.EncodeResult res = DampyMp4Encoder.encode(ctx, spec, null, out, new AtomicBoolean(false), null);
            assertTrue("Expected lowRamFallback=true", res.lowRamFallback);
            assertEquals("FORCED_LOW_RAM_TEST", res.fallbackReason);
            assertEquals(720, res.width);
            assertEquals(1280, res.height);
            assertEquals(1080, res.requestedWidth);
            assertEquals(1920, res.requestedHeight);
            assertTrue("Low-RAM fallback must retain audio track", res.hasAudio);
            assertEquals("ambient-cue-bed", res.audioSource);
            assertFalse(res.narrationSynthesized);
            DampyMp4Encoder.verifyFtypBox(out);

            MediaMetadataRetriever ret = new MediaMetadataRetriever();
            try {
                ret.setDataSource(out.getAbsolutePath());
                assertEquals("720", ret.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                assertEquals("1280", ret.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                assertEquals("yes", ret.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
            } finally {
                ret.release();
            }
            Log.i(TAG, "NATIVE_LOW_RAM_PASS req=1080x1920 actual=720x1280 reason=" + res.fallbackReason
                    + " bytes=" + res.bytes + " hasAudio=" + res.hasAudio);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            out.delete();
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
                    int flags = activity.getWindow().getAttributes().flags;
                    assertTrue("FLAG_SECURE must be active while locked",
                            (flags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
                    View overlay = sec.buildLockOverlay(activity, () -> { });
                    assertNotNull("Lock overlay view must be constructed", overlay);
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
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        } finally {
            sec.removePin();
            sec.setSecureScreenEnabled(false);
        }
    }

    @Test
    public void nativeShorts30sAnd60sWithCaptionsThumbTtsAndCancelRecovery() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String offlineVoice = DampyNarrationEngine.probeOfflineVoice(ctx, "en");
        boolean hasOfflineVoice = offlineVoice != null && !offlineVoice.isEmpty();
        Log.i(TAG, "OFFLINE_TTS_VOICE=" + (hasOfflineVoice ? offlineVoice : "NONE_INSTALLED"));

        File img1 = writeSyntheticPlateJpeg(ctx.getCacheDir(), "dampy-qa30-p1-", 0xFF0B3552, 0xFFE5B35D);
        File img2 = writeSyntheticPlateJpeg(ctx.getCacheDir(), "dampy-qa30-p2-", 0xFF3E2614, 0xFFF2D28E);
        Map<String, File> staged = new HashMap<>();
        staged.put("plate-1", img1);
        staged.put("plate-2", img2);

        File out30 = File.createTempFile("dampy-qa-30s-", ".mp4", ctx.getCacheDir());
        File out60 = File.createTempFile("dampy-qa-60s-", ".mp4", ctx.getCacheDir());
        File outMidCancel = File.createTempFile("dampy-qa-midcancel-", ".mp4", ctx.getCacheDir());
        File outRecovery = File.createTempFile("dampy-qa-recovery-", ".mp4", ctx.getCacheDir());
        File thumbPng = File.createTempFile("dampy-qa-thumb-", ".png", ctx.getCacheDir());
        try {
            // A. Real 30s 1080x1920 H.264+AAC encode (3 x 10s beats)
            String payload30 = "{"
                    + "\"width\":1080,\"height\":1920,\"fps\":24,\"durationSec\":30,"
                    + "\"title\":\"Atlas 30s KVM Verification\","
                    + "\"includeAudio\":true,\"ambientBed\":true,\"narrationMode\":\"auto\",\"narrationLang\":\"en\","
                    + "\"shots\":["
                    + "  {\"caption\":\"Chapter One: 1906 river map\",\"narration\":\"Chapter one: the nineteen oh six river map.\",\"epistemicTag\":\"FACT\",\"durationSec\":10,\"motion\":\"zoom-in\",\"assetId\":\"plate-1\",\"isAi\":false},"
                    + "  {\"caption\":\"Chapter Two: Bookbindery receipt\",\"narration\":\"Chapter two: the fresh rent receipt.\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":10,\"motion\":\"pan-right\",\"assetId\":\"plate-2\",\"isAi\":true},"
                    + "  {\"caption\":\"Chapter Three: Midnight lanterns\",\"narration\":\"Chapter three: lantern boats at the crossing.\",\"epistemicTag\":\"FACT\",\"durationSec\":10,\"motion\":\"zoom-out\",\"assetId\":\"plate-1\",\"isAi\":false}"
                    + "]}";
            DampyMp4Encoder.EncodeResult r30 = DampyMp4Encoder.encode(
                    ctx, DampyMp4Encoder.Spec.fromJson(payload30), staged, out30, new AtomicBoolean(false), null);
            assertEquals(1080, r30.width);
            assertEquals(1920, r30.height);
            assertEquals(30_000L, r30.durationMs);
            assertTrue("30s MP4 must contain audio", r30.hasAudio);
            if (hasOfflineVoice) {
                assertTrue("With offline TTS voice installed, narration must synthesize", r30.narrationSynthesized);
                assertEquals("spoken-offline-tts", r30.narrationStatus);
            } else {
                assertFalse("Ambient cue bed must NEVER claim spoken narration", r30.narrationSynthesized);
                assertEquals("ambient-only-no-narration", r30.narrationStatus);
            }
            verifyTracksAndThumb(out30, 29_500_000L, thumbPng, true);
            Log.i(TAG, "NATIVE_SHORTS_30S_PASS bytes=" + r30.bytes + " audioSource=" + r30.audioSource
                    + " narrationStatus=" + r30.narrationStatus + " narrationSynthesized=" + r30.narrationSynthesized
                    + " sha256=" + r30.sha256);

            // B. Real 60s 1080x1920 H.264+AAC encode (6 x 10s beats)
            String payload60 = "{"
                    + "\"width\":1080,\"height\":1920,\"fps\":24,\"durationSec\":60,"
                    + "\"title\":\"Atlas 60s KVM Verification\","
                    + "\"includeAudio\":true,\"ambientBed\":true,\"narrationMode\":\"auto\",\"narrationLang\":\"en\","
                    + "\"shots\":["
                    + "  {\"caption\":\"Beat 1: Shifting delta\",\"narration\":\"Beat one.\",\"epistemicTag\":\"FACT\",\"durationSec\":10,\"motion\":\"zoom-in\",\"assetId\":\"plate-1\",\"isAi\":false},"
                    + "  {\"caption\":\"Beat 2: Admiralty chart\",\"narration\":\"Beat two.\",\"epistemicTag\":\"FACT\",\"durationSec\":10,\"motion\":\"pan-left\",\"assetId\":\"plate-2\",\"isAi\":true},"
                    + "  {\"caption\":\"Beat 3: Bindery ledger\",\"narration\":\"Beat three.\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":10,\"motion\":\"pan-right\",\"assetId\":\"plate-1\",\"isAi\":false},"
                    + "  {\"caption\":\"Beat 4: Clock tower boal\",\"narration\":\"Beat four.\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":10,\"motion\":\"zoom-in\",\"assetId\":\"plate-2\",\"isAi\":true},"
                    + "  {\"caption\":\"Beat 5: Estate crossing\",\"narration\":\"Beat five.\",\"epistemicTag\":\"FACT\",\"durationSec\":10,\"motion\":\"pan-left\",\"assetId\":\"plate-1\",\"isAi\":false},"
                    + "  {\"caption\":\"Beat 6: Printing press\",\"narration\":\"Beat six.\",\"epistemicTag\":\"RECONSTRUCTION\",\"durationSec\":10,\"motion\":\"zoom-out\",\"assetId\":\"plate-2\",\"isAi\":true}"
                    + "]}";
            DampyMp4Encoder.EncodeResult r60 = DampyMp4Encoder.encode(
                    ctx, DampyMp4Encoder.Spec.fromJson(payload60), staged, out60, new AtomicBoolean(false), null);
            assertEquals(1080, r60.width);
            assertEquals(1920, r60.height);
            assertEquals(60_000L, r60.durationMs);
            assertTrue("60s MP4 must contain audio", r60.hasAudio);
            verifyTracksAndThumb(out60, 59_500_000L, null, false);
            Log.i(TAG, "NATIVE_SHORTS_60S_PASS bytes=" + r60.bytes + " audioSource=" + r60.audioSource
                    + " narrationStatus=" + r60.narrationStatus + " narrationSynthesized=" + r60.narrationSynthesized
                    + " sha256=" + r60.sha256);

            // C. Mid-encode cancellation + temp cleanup + immediate low-RAM recovery encode
            AtomicBoolean cancelFlag = new AtomicBoolean(false);
            AtomicBoolean sawCancelException = new AtomicBoolean(false);
            try {
                DampyMp4Encoder.encode(ctx, DampyMp4Encoder.Spec.fromJson(payload30), staged, outMidCancel, cancelFlag,
                        (pct, frame, total, phase) -> {
                            if (pct >= 10) cancelFlag.set(true);
                        });
                fail("Mid-encode cancelled job must throw IOException");
            } catch (IOException expected) {
                sawCancelException.set(true);
                assertFalse("Mid-cancelled output file must be cleaned up", outMidCancel.exists());
            }
            assertTrue(sawCancelException.get());

            String recoveryPayload = "{\"width\":1080,\"height\":1920,\"fps\":24,\"durationSec\":2,"
                    + "\"title\":\"Post-Cancel Recovery\",\"includeAudio\":true,\"narrationMode\":\"cue-bed\",\"forceLowRam\":true}";
            DampyMp4Encoder.EncodeResult rec = DampyMp4Encoder.encode(
                    ctx, DampyMp4Encoder.Spec.fromJson(recoveryPayload), null, outRecovery, new AtomicBoolean(false), null);
            assertTrue(rec.lowRamFallback);
            assertEquals(720, rec.width);
            assertEquals(1280, rec.height);
            assertEquals("ambient-only-no-narration", rec.narrationStatus);
            DampyMp4Encoder.verifyFtypBox(outRecovery);
            // IMP07 regression checks: BN offline probe, malformed WAV chunkSize guard, and pre-cancelled audio abort.
            String bnVoice = DampyNarrationEngine.probeOfflineVoice(ctx, "bn");
            Log.i(TAG, "OFFLINE_TTS_VOICE_BN=" + (bnVoice == null ? "NONE_INSTALLED" : bnVoice));
            File badWav = File.createTempFile("dampy-bad-wav-", ".wav", ctx.getCacheDir());
            try (FileOutputStream fos = new FileOutputStream(badWav)) {
                byte[] header = new byte[48];
                // RIFF....WAVEfmt <0xFFFFFFFF> (would previously overflow/loop on signed int chunkSize)
                header[0]='R'; header[1]='I'; header[2]='F'; header[3]='F';
                header[4]=40;
                header[8]='W'; header[9]='A'; header[10]='V'; header[11]='E';
                header[12]='f'; header[13]='m'; header[14]='t'; header[15]=' ';
                header[16]=(byte)0xFF; header[17]=(byte)0xFF; header[18]=(byte)0xFF; header[19]=(byte)0xFF;
                fos.write(header);
                fos.flush();
                assertNull("Malformed WAV with unsigned 0xFFFFFFFF chunkSize must be rejected",
                        DampyNarrationEngine.readWavMono44100(badWav));
            } finally {
                //noinspection ResultOfMethodCallIgnored
                badWav.delete();
            }
            File preCancelM4a = File.createTempFile("dampy-precancel-", ".m4a", ctx.getCacheDir());
            try {
                boolean threwCancel = false;
                try {
                    DampyNarrationEngine.encodeAudioTrack(ctx, DampyMp4Encoder.Spec.fromJson(payload30),
                            null, preCancelM4a, new AtomicBoolean(true));
                } catch (IOException expected) {
                    threwCancel = true;
                }
                assertTrue("Pre-cancelled encodeAudioTrack must abort without falling back to cue bed", threwCancel);
                assertTrue("Pre-cancelled audio file must remain empty/absent", !preCancelM4a.exists() || preCancelM4a.length() == 0);
            } finally {
                //noinspection ResultOfMethodCallIgnored
                preCancelM4a.delete();
            }
            Log.i(TAG, "NATIVE_CANCEL_RECOVERY_PASS midCancelCleaned=true preCancelAborted=true badWavRejected=true recoveryBytes=" + rec.bytes);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            out30.delete();
            //noinspection ResultOfMethodCallIgnored
            out60.delete();
            //noinspection ResultOfMethodCallIgnored
            outMidCancel.delete();
            //noinspection ResultOfMethodCallIgnored
            outRecovery.delete();
            //noinspection ResultOfMethodCallIgnored
            thumbPng.delete();
            //noinspection ResultOfMethodCallIgnored
            img1.delete();
            //noinspection ResultOfMethodCallIgnored
            img2.delete();
        }
    }

    private static void verifyTracksAndThumb(File mp4, long minDurUs, File thumbPngOut, boolean checkCaptionDiff) throws Exception {
        DampyMp4Encoder.verifyFtypBox(mp4);
        MediaExtractor ex = new MediaExtractor();
        try {
            ex.setDataSource(mp4.getAbsolutePath());
            MediaFormat vFmt = null;
            MediaFormat aFmt = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat f = ex.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (DampyMp4Encoder.MIME_AVC.equalsIgnoreCase(mime)) vFmt = f;
                else if (DampyNarrationEngine.MIME_AAC.equalsIgnoreCase(mime)) aFmt = f;
            }
            assertNotNull("Missing video/avc track", vFmt);
            assertNotNull("Missing audio/mp4a-latm track", aFmt);
            assertEquals(1080, vFmt.getInteger(MediaFormat.KEY_WIDTH));
            assertEquals(1920, vFmt.getInteger(MediaFormat.KEY_HEIGHT));
            assertTrue("Video duration short: " + vFmt.getLong(MediaFormat.KEY_DURATION), vFmt.getLong(MediaFormat.KEY_DURATION) >= minDurUs);
            assertTrue("Audio duration short: " + aFmt.getLong(MediaFormat.KEY_DURATION), aFmt.getLong(MediaFormat.KEY_DURATION) >= minDurUs);
        } finally {
            ex.release();
        }

        MediaMetadataRetriever ret = new MediaMetadataRetriever();
        try {
            ret.setDataSource(mp4.getAbsolutePath());
            assertEquals("yes", ret.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO));
            assertEquals("yes", ret.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
            Bitmap f1 = ret.getFrameAtTime(1_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            assertNotNull(f1);
            try {
                assertEquals(1080, f1.getWidth());
                assertEquals(1920, f1.getHeight());
                if (thumbPngOut != null) {
                    try (FileOutputStream os = new FileOutputStream(thumbPngOut)) {
                        assertTrue(f1.compress(Bitmap.CompressFormat.PNG, 100, os));
                    }
                    assertTrue("Rendered thumbnail PNG must be non-empty", thumbPngOut.length() > 10_000);
                }
                if (checkCaptionDiff) {
                    Bitmap f2 = ret.getFrameAtTime(12_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    assertNotNull(f2);
                    try {
                        int diff = 0;
                        for (int x = 180; x <= 900; x += 60) {
                            int p1 = f1.getPixel(x, 1450);
                            int p2 = f2.getPixel(x, 1450);
                            diff += Math.abs(Color.red(p1) - Color.red(p2))
                                    + Math.abs(Color.green(p1) - Color.green(p2))
                                    + Math.abs(Color.blue(p1) - Color.blue(p2));
                        }
                        assertTrue("Expected synchronized caption/plate delta across 10s boundary (diff=" + diff + ")", diff > 100);
                    } finally {
                        f2.recycle();
                    }
                }
            } finally {
                f1.recycle();
            }
        } finally {
            ret.release();
        }

        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setDataSource(mp4.getAbsolutePath());
            mp.prepare();
            assertEquals(1080, mp.getVideoWidth());
            assertEquals(1920, mp.getVideoHeight());
            assertTrue(mp.getDuration() >= (minDurUs / 1000L));
        } finally {
            mp.release();
        }
    }

    private static File writeSyntheticPlateJpeg(File dir, String prefix, int colorA, int colorB) throws IOException {
        Bitmap bm = Bitmap.createBitmap(720, 960, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bm);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setShader(new LinearGradient(0, 0, 720, 960, colorA, colorB, Shader.TileMode.CLAMP));
        c.drawRect(0, 0, 720, 960, p);
        p.setShader(null);
        p.setStyle(Paint.Style.STROKE);
        p.setColor(0xAAF4CA82);
        p.setStrokeWidth(6f);
        c.drawCircle(360, 480, 220, p);
        File f = File.createTempFile(prefix, ".jpg", dir);
        try (FileOutputStream out = new FileOutputStream(f)) {
            bm.compress(Bitmap.CompressFormat.JPEG, 88, out);
        } finally {
            bm.recycle();
        }
        return f;
    }
}
