package com.dampy.history;

import android.app.ActivityManager;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Pure Android SDK 1080x1920 H.264/AVC + AAC-LC MP4 Shorts encoder (MediaCodec + MediaMuxer).
 *
 * IMP05 upgrade:
 * - Default 1080x1920 (9:16) or 1920x1080 (16:9) full HD for 15/30/60s cuts.
 * - Rights-cleared staged historical plates/cover with low-RAM inSampleSize decoding + Ken Burns motion.
 * - Synchronized burned-in captions inside configurable safe zones + attribution pill + AI tag.
 * - Real AAC-LC audio track muxed cleanly via two-stage encode + lossless MediaExtractor/MediaMuxer remux.
 * - Automatic low-RAM / OOM safe fallback to 720x1280 reported honestly in EncodeResult.
 */
final class DampyMp4Encoder {

    static final String MIME_AVC = "video/avc";
    private static final String TAG = "DampyMp4Encoder";
    private static final int TIMEOUT_US = 10_000;
    private static final long LOW_RAM_AVAIL_BYTES = 120L * 1024L * 1024L;
    private static final long LOW_RAM_HEAP_BYTES = 160L * 1024L * 1024L;

    private DampyMp4Encoder() { }

    interface ProgressListener {
        void onProgress(int pct, int frame, int totalFrames, String phase);
    }

    static final class Shot {
        final String caption;
        final String narration;
        final String epistemicTag;
        final int durationSec;
        final String motion; // zoom-in | zoom-out | pan-left | pan-right | static
        final String assetId; // optional staged image key
        final String creditLine;
        final boolean isAi;

        Shot(String caption, String narration, String epistemicTag, int durationSec,
             String motion, String assetId, String creditLine, boolean isAi) {
            this.caption = caption == null ? "" : caption;
            this.narration = narration == null ? "" : narration;
            this.epistemicTag = (epistemicTag == null || epistemicTag.isEmpty()) ? "FACT" : epistemicTag.toUpperCase(Locale.ROOT);
            this.durationSec = Math.max(1, durationSec);
            this.motion = (motion == null || motion.isEmpty()) ? "zoom-in" : motion.toLowerCase(Locale.ROOT);
            this.assetId = sanitizeAssetId(assetId);
            this.creditLine = creditLine == null ? "" : creditLine.trim();
            this.isAi = isAi;
        }
    }

    static final class Spec {
        final int width;
        final int height;
        final int fps;
        final int durationSec;
        final int bitrate;
        final String title;
        final String subtitle;
        final String epistemicTag;
        final boolean aiDisclosure;
        final boolean published;
        final boolean badgeTopRight;
        final boolean includeAudio;
        final boolean ambientBed;
        final String narrationMode; // "auto" | "tts" | "cue-bed"
        final String narrationLang;
        final String coverAssetId;
        final String audioAssetId;
        final boolean forceLowRam;
        final List<Shot> shots;

        Spec(int width, int height, int fps, int durationSec, int bitrate,
             String title, String subtitle, String epistemicTag,
             boolean aiDisclosure, boolean published, boolean badgeTopRight,
             boolean includeAudio, boolean ambientBed,
             String narrationMode, String narrationLang,
             String coverAssetId, String audioAssetId, boolean forceLowRam,
             List<Shot> shots) {
            this.width = Math.max(320, Math.min(1920, width)) & ~1;
            this.height = Math.max(320, Math.min(1920, height)) & ~1;
            this.fps = Math.max(10, Math.min(30, fps));
            this.durationSec = Math.max(1, Math.min(60, durationSec));
            this.bitrate = bitrate > 0 ? bitrate : (this.width * this.height >= 1920 * 1080 ? 4_500_000 : 2_000_000);
            this.title = (title == null || title.trim().isEmpty()) ? "DAMPY Draft Book" : title.trim();
            this.subtitle = subtitle == null ? "" : subtitle.trim();
            this.epistemicTag = (epistemicTag == null || epistemicTag.trim().isEmpty()) ? "FACT" : epistemicTag.trim().toUpperCase(Locale.ROOT);
            this.aiDisclosure = aiDisclosure;
            this.published = published;
            this.badgeTopRight = badgeTopRight;
            this.includeAudio = includeAudio;
            this.ambientBed = ambientBed;
            this.narrationMode = (narrationMode == null || narrationMode.isEmpty()) ? "auto" : narrationMode;
            this.narrationLang = (narrationLang == null || narrationLang.isEmpty()) ? "en" : narrationLang;
            this.coverAssetId = sanitizeAssetId(coverAssetId);
            this.audioAssetId = sanitizeAssetId(audioAssetId);
            this.forceLowRam = forceLowRam;
            this.shots = shots;
        }

        static Spec fromJson(String json) throws Exception {
            JSONObject obj = new JSONObject(json == null || json.trim().isEmpty() ? "{}" : json);
            int width = obj.optInt("width", 1080);
            int height = obj.optInt("height", 1920);
            int fps = obj.optInt("fps", 24);
            int durationSec = obj.optInt("durationSec", 15);
            int bitrate = obj.optInt("bitrate", 0);
            String title = obj.optString("title", "DAMPY Draft Book");
            String subtitle = obj.optString("subtitle", "");
            String tag = obj.optString("epistemicTag", "FACT");
            boolean ai = obj.optBoolean("aiDisclosure", false);
            boolean pub = obj.optBoolean("published", false);
            boolean right = "top-right".equals(obj.optString("badgeCorner", "top-left"));
            boolean includeAudio = obj.optBoolean("includeAudio", true);
            boolean ambientBed = obj.optBoolean("ambientBed", true);
            String narrationMode = obj.optString("narrationMode", "auto");
            String narrationLang = obj.optString("narrationLang", "en");
            String coverAssetId = obj.optString("coverAssetId", "");
            String audioAssetId = obj.optString("audioAssetId", "");
            boolean forceLowRam = obj.optBoolean("forceLowRam", false);
            List<Shot> shots = new ArrayList<>();
            JSONArray arr = obj.optJSONArray("shots");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject s = arr.optJSONObject(i);
                    if (s == null) continue;
                    shots.add(new Shot(
                            s.optString("caption", ""),
                            s.optString("narration", ""),
                            s.optString("epistemicTag", tag),
                            s.optInt("durationSec", 5),
                            s.optString("motion", "zoom-in"),
                            s.optString("assetId", ""),
                            s.optString("creditLine", ""),
                            s.optBoolean("isAi", false)));
                }
            }
            if (shots.isEmpty()) {
                shots.add(new Shot(
                        subtitle.isEmpty() ? "Draft preview — verify sources before release." : subtitle,
                        subtitle, tag, durationSec, "zoom-in", coverAssetId, "", ai));
            }
            return new Spec(width, height, fps, durationSec, bitrate, title, subtitle, tag,
                    ai, pub, right, includeAudio, ambientBed, narrationMode, narrationLang,
                    coverAssetId, audioAssetId, forceLowRam, shots);
        }
    }

    static final class EncodeResult {
        final File file;
        final long bytes;
        final String sha256;
        final int width;
        final int height;
        final int requestedWidth;
        final int requestedHeight;
        final int fps;
        final long durationMs;
        final String codecName;
        final String audioCodecName;
        final String audioSource;
        final boolean narrationSynthesized;
        final String narrationStatus;
        final boolean hasAudio;
        final boolean lowRamFallback;
        final String fallbackReason;
        final int visualShotsUsed;
        final String mimeType;
        final int colorFormat;

        static String classifyNarrationStatus(String audioSource, boolean narrationSynthesized) {
            if (narrationSynthesized && "tts-offline".equals(audioSource)) return "spoken-offline-tts";
            if ("user-audio".equals(audioSource)) return "user-provided-audio";
            if ("ambient-cue-bed".equals(audioSource)) return "ambient-only-no-narration";
            return "none";
        }

        EncodeResult(File file, long bytes, String sha256, int width, int height,
                     int requestedWidth, int requestedHeight, int fps, long durationMs,
                     String codecName, String audioCodecName, String audioSource,
                     boolean narrationSynthesized, boolean hasAudio,
                     boolean lowRamFallback, String fallbackReason, int visualShotsUsed, int colorFormat) {
            this.file = file;
            this.bytes = bytes;
            this.sha256 = sha256;
            this.width = width;
            this.height = height;
            this.requestedWidth = requestedWidth;
            this.requestedHeight = requestedHeight;
            this.fps = fps;
            this.durationMs = durationMs;
            this.codecName = codecName;
            this.audioCodecName = audioCodecName;
            this.audioSource = audioSource;
            this.narrationSynthesized = narrationSynthesized;
            this.narrationStatus = classifyNarrationStatus(audioSource, narrationSynthesized);
            this.hasAudio = hasAudio;
            this.lowRamFallback = lowRamFallback;
            this.fallbackReason = fallbackReason;
            this.visualShotsUsed = visualShotsUsed;
            this.mimeType = "video/mp4";
            this.colorFormat = colorFormat;
        }

        JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("ok", true);
                obj.put("bytes", bytes);
                obj.put("sha256", sha256);
                obj.put("width", width);
                obj.put("height", height);
                obj.put("requestedWidth", requestedWidth);
                obj.put("requestedHeight", requestedHeight);
                obj.put("fps", fps);
                obj.put("durationMs", durationMs);
                obj.put("codecName", codecName);
                obj.put("audioCodecName", audioCodecName == null ? JSONObject.NULL : audioCodecName);
                obj.put("audioSource", audioSource == null ? "none" : audioSource);
                obj.put("narrationSynthesized", narrationSynthesized);
                obj.put("narrationStatus", narrationStatus);
                obj.put("hasAudio", hasAudio);
                obj.put("lowRamFallback", lowRamFallback);
                obj.put("fallbackReason", fallbackReason == null ? JSONObject.NULL : fallbackReason);
                obj.put("visualShotsUsed", visualShotsUsed);
                obj.put("mimeType", mimeType);
                obj.put("colorFormat", colorFormat);
            } catch (Exception ignored) { }
            return obj;
        }
    }

    static String sanitizeAssetId(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.matches("^[a-zA-Z0-9_-]{1,40}$")) return trimmed;
        return "";
    }

    static boolean isAvcEncoderAvailable() {
        return findEncoderInfo() != null;
    }

    private static MediaCodecInfo findEncoderInfo() {
        MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
        for (MediaCodecInfo info : list.getCodecInfos()) {
            if (!info.isEncoder()) continue;
            for (String type : info.getSupportedTypes()) {
                if (MIME_AVC.equalsIgnoreCase(type)) return info;
            }
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static int chooseColorFormat(MediaCodecInfo info) {
        MediaCodecInfo.CodecCapabilities caps = info.getCapabilitiesForType(MIME_AVC);
        for (int fmt : caps.colorFormats) {
            if (fmt == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible) return fmt;
        }
        for (int fmt : caps.colorFormats) {
            if (fmt == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar) return fmt;
        }
        for (int fmt : caps.colorFormats) {
            if (fmt == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar) return fmt;
        }
        throw new IllegalStateException("No supported YUV420 color format on encoder " + info.getName());
    }

    static int[] resolveSafeDimensions(Context context, int reqW, int reqH, boolean forceLowRam) {
        boolean isWide = reqW > reqH;
        if (forceLowRam) {
            return isWide ? new int[]{1280, 720, 1} : new int[]{720, 1280, 1};
        }
        if (context != null && (reqW >= 1080 || reqH >= 1080)) {
            ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                long maxHeap = Runtime.getRuntime().maxMemory();
                if (mi.lowMemory || mi.availMem < LOW_RAM_AVAIL_BYTES || maxHeap < LOW_RAM_HEAP_BYTES) {
                    return isWide ? new int[]{1280, 720, 1} : new int[]{720, 1280, 1};
                }
            }
        }
        return new int[]{reqW & ~1, reqH & ~1, 0};
    }

    /** Backwards-compatible overload (silent / no staged media). */
    static EncodeResult encode(Spec spec, File outputFile, AtomicBoolean cancelled, ProgressListener listener) throws Exception {
        return encode(null, spec, null, outputFile, cancelled, listener);
    }

    static EncodeResult encode(Context context,
                               Spec spec,
                               Map<String, File> stagedAssets,
                               File outputFile,
                               AtomicBoolean cancelled,
                               ProgressListener listener) throws Exception {
        int[] dims = resolveSafeDimensions(context, spec.width, spec.height, spec.forceLowRam);
        boolean lowRamFallback = dims[2] == 1;
        String fallbackReason = lowRamFallback ? (spec.forceLowRam ? "FORCED_LOW_RAM_TEST" : "LOW_DEVICE_MEMORY") : null;
        try {
            return encodeAtResolution(context, spec, dims[0], dims[1], stagedAssets, outputFile,
                    cancelled, listener, lowRamFallback, fallbackReason);
        } catch (OutOfMemoryError oom) {
            Log.w(TAG, "OOM during " + dims[0] + "x" + dims[1] + " encode; retrying once at 720p safe mode", oom);
            if (dims[0] <= 720 && dims[1] <= 1280) throw oom;
            System.gc();
            int safeW = spec.width > spec.height ? 1280 : 720;
            int safeH = spec.width > spec.height ? 720 : 1280;
            return encodeAtResolution(context, spec, safeW, safeH, stagedAssets, outputFile,
                    cancelled, listener, true, "OOM_RECOVERY");
        }
    }

    private static EncodeResult encodeAtResolution(Context context,
                                                   Spec spec,
                                                   int targetW,
                                                   int targetH,
                                                   Map<String, File> stagedAssets,
                                                   File outputFile,
                                                   AtomicBoolean cancelled,
                                                   ProgressListener listener,
                                                   boolean lowRamFallback,
                                                   String fallbackReason) throws Exception {
        MediaCodecInfo info = findEncoderInfo();
        if (info == null) {
            throw new IllegalStateException("No video/avc encoder available on this device.");
        }
        int colorFormat = chooseColorFormat(info);
        String videoCodecName = info.getName();
        int bitrate = targetW * targetH >= 1920 * 1080 ? Math.max(spec.bitrate, 4_500_000) : Math.min(spec.bitrate, 2_200_000);

        File cacheDir = outputFile.getParentFile();
        File tmpVideo = File.createTempFile("dampy-v-", ".mp4", cacheDir);
        File tmpAudio = File.createTempFile("dampy-a-", ".m4a", cacheDir);
        boolean succeeded = false;

        try {
            // Stage 1: Audio track (offline TTS, user audio, or documentary cue bed) -> AAC-LC .m4a
            DampyNarrationEngine.AudioResult audioRes = null;
            if (spec.includeAudio && DampyNarrationEngine.isAacEncoderAvailable()) {
                if (listener != null) listener.onProgress(5, 0, spec.durationSec * spec.fps, "Preparing audio track");
                File userAudio = (stagedAssets != null && !spec.audioAssetId.isEmpty())
                        ? stagedAssets.get(spec.audioAssetId) : null;
                audioRes = DampyNarrationEngine.encodeAudioTrack(context, spec, userAudio, tmpAudio, cancelled);
            }
            if (cancelled != null && cancelled.get()) throw new IOException("MP4 encode cancelled.");

            // Stage 2: H.264/AVC video track with rights-cleared visuals, Ken Burns motion & synced captions
            int visualShotsUsed = encodeVideoOnly(spec, targetW, targetH, bitrate, videoCodecName, colorFormat,
                    stagedAssets, tmpVideo, cancelled, listener);
            if (cancelled != null && cancelled.get()) throw new IOException("MP4 encode cancelled.");

            // Stage 3: Lossless MediaExtractor -> MediaMuxer combine into final MP4
            if (listener != null) listener.onProgress(96, spec.durationSec * spec.fps, spec.durationSec * spec.fps, "Muxing A/V MP4");
            if (audioRes != null && audioRes.m4aFile.isFile() && audioRes.m4aFile.length() > 16) {
                remuxAudioVideo(tmpVideo, audioRes.m4aFile, outputFile, cancelled);
            } else {
                copyFile(tmpVideo, outputFile);
            }

            verifyFtypBox(outputFile);
            long size = outputFile.length();
            String sha = sha256File(outputFile);
            if (listener != null) listener.onProgress(100, spec.durationSec * spec.fps, spec.durationSec * spec.fps, "Complete");
            succeeded = true;
            return new EncodeResult(
                    outputFile, size, sha, targetW, targetH, spec.width, spec.height,
                    spec.fps, spec.durationSec * 1000L, videoCodecName,
                    audioRes == null ? null : audioRes.codecName,
                    audioRes == null ? "none" : audioRes.audioSource,
                    audioRes != null && audioRes.narrationSynthesized,
                    audioRes != null,
                    lowRamFallback, fallbackReason, visualShotsUsed, colorFormat);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmpVideo.delete();
            //noinspection ResultOfMethodCallIgnored
            tmpAudio.delete();
            if (!succeeded && outputFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputFile.delete();
            }
        }
    }

    private static int encodeVideoOnly(Spec spec,
                                       int w,
                                       int h,
                                       int bitrate,
                                       String codecName,
                                       int colorFormat,
                                       Map<String, File> stagedAssets,
                                       File tmpVideo,
                                       AtomicBoolean cancelled,
                                       ProgressListener listener) throws Exception {
        MediaFormat format = MediaFormat.createVideoFormat(MIME_AVC, w, h);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat);
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, spec.fps);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);

        MediaCodec codec = null;
        MediaMuxer muxer = null;
        Bitmap frameBitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        int[] argb = new int[w * h];
        // Cached YUV420 bytes for fast reuse during unchanged motion steps (low CPU & zero GC churn).
        byte[] yCache = new byte[w * h];
        byte[] uCache = new byte[(w * h) / 4];
        byte[] vCache = new byte[(w * h) / 4];
        boolean cacheValid = false;

        Map<String, Bitmap> decodedShots = new HashMap<>();
        int visualShotsUsed = 0;
        boolean muxerStarted = false;
        int trackIndex = -1;
        int totalFrames = Math.max(1, spec.durationSec * spec.fps);
        long frameDurationUs = 1_000_000L / spec.fps;
        MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();

        try {
            // Track how many shots actually resolve to a staged rights-cleared visual.
            if (stagedAssets != null) {
                for (Shot s : spec.shots) {
                    String aid = !s.assetId.isEmpty() ? s.assetId : spec.coverAssetId;
                    if (!aid.isEmpty() && stagedAssets.containsKey(aid)) visualShotsUsed++;
                }
            }

            codec = MediaCodec.createByCodecName(codecName);
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            muxer = new MediaMuxer(tmpVideo.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

            Canvas canvas = new Canvas(frameBitmap);
            boolean inputDone = false;
            boolean outputDone = false;
            int framesQueued = 0;
            int lastShotKey = -1;
            int lastMotionStep = -1;
            String activeDecodedKey = "";

            while (!outputDone) {
                if (cancelled != null && cancelled.get()) throw new IOException("MP4 encode cancelled.");
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(TIMEOUT_US);
                    if (inIdx >= 0) {
                        if (framesQueued >= totalFrames) {
                            codec.queueInputBuffer(inIdx, 0, 0, framesQueued * frameDurationUs,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            int shotIdx = shotIndexAt(spec, framesQueued, totalFrames);
                            Shot active = spec.shots.get(shotIdx);
                            float shotLocal = shotLocalProgress(spec, shotIdx, framesQueued, totalFrames);
                            // Quantize Ken Burns + progress bar updates (~4 updates/sec) for fast smooth HD encoding on CPU.
                            int motionSteps = Math.max(2, spec.durationSec * 3);
                            int motionStep = (framesQueued * motionSteps) / totalFrames;

                            if (shotIdx != lastShotKey || motionStep != lastMotionStep || !cacheValid) {
                                String aid = !active.assetId.isEmpty() ? active.assetId : spec.coverAssetId;
                                Bitmap bg = null;
                                if (stagedAssets != null && !aid.isEmpty() && stagedAssets.containsKey(aid)) {
                                    if (!aid.equals(activeDecodedKey)) {
                                        // Release previous shot bitmap immediately to stay low-RAM safe.
                                        recycleAll(decodedShots);
                                        bg = decodeBoundedBitmap(stagedAssets.get(aid), w, h);
                                        if (bg != null) decodedShots.put(aid, bg);
                                        activeDecodedKey = aid;
                                    } else {
                                        bg = decodedShots.get(aid);
                                    }
                                }
                                drawEditorialFrame(canvas, spec, active, bg, shotIdx + 1, spec.shots.size(),
                                        shotLocal, (framesQueued + 1) / (float) totalFrames);
                                frameBitmap.getPixels(argb, 0, w, 0, 0, w, h);
                                convertArgbToYuv420(argb, yCache, uCache, vCache, w, h);
                                cacheValid = true;
                                lastShotKey = shotIdx;
                                lastMotionStep = motionStep;
                            }
                            int bytesWritten = writeYuvToCodec(codec, inIdx, yCache, uCache, vCache, w, h, colorFormat);
                            codec.queueInputBuffer(inIdx, 0, bytesWritten, framesQueued * frameDurationUs, 0);
                            framesQueued++;
                            if (listener != null && (framesQueued == 1 || framesQueued == totalFrames || framesQueued % Math.max(1, spec.fps / 2) == 0)) {
                                int pct = 10 + Math.round((framesQueued * 84f) / totalFrames);
                                listener.onProgress(Math.min(94, pct), framesQueued, totalFrames,
                                        "Encoding " + w + "×" + h + " H.264");
                            }
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(bufferInfo, TIMEOUT_US);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (muxerStarted) throw new IllegalStateException("MediaCodec output format changed twice.");
                    trackIndex = muxer.addTrack(codec.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                } else if (outIdx >= 0) {
                    ByteBuffer encoded = codec.getOutputBuffer(outIdx);
                    if (encoded == null) throw new IllegalStateException("Encoder output buffer was null.");
                    if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) bufferInfo.size = 0;
                    if (bufferInfo.size > 0) {
                        if (!muxerStarted) throw new IllegalStateException("Muxer has not started.");
                        encoded.position(bufferInfo.offset);
                        encoded.limit(bufferInfo.offset + bufferInfo.size);
                        muxer.writeSampleData(trackIndex, encoded, bufferInfo);
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outputDone = true;
                }
            }
            if (muxerStarted) {
                muxer.stop();
                muxerStarted = false;
            }
            return visualShotsUsed;
        } finally {
            recycleAll(decodedShots);
            frameBitmap.recycle();
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) { }
                try { codec.release(); } catch (Exception ignored) { }
            }
            if (muxer != null) {
                if (muxerStarted) {
                    try { muxer.stop(); } catch (Exception ignored) { }
                }
                try { muxer.release(); } catch (Exception ignored) { }
            }
        }
    }

    private static void recycleAll(Map<String, Bitmap> map) {
        for (Bitmap b : map.values()) {
            if (b != null && !b.isRecycled()) b.recycle();
        }
        map.clear();
    }

    private static Bitmap decodeBoundedBitmap(File file, int reqW, int reqH) {
        if (file == null || !file.isFile() || file.length() == 0) return null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            int inSample = 1;
            int halfW = bounds.outWidth / 2;
            int halfH = bounds.outHeight / 2;
            while ((halfW / inSample) >= reqW && (halfH / inSample) >= reqH) {
                inSample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = inSample;
            opts.inPreferredConfig = Bitmap.Config.RGB_565; // half memory of ARGB_8888 for backgrounds!
            return BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
        } catch (OutOfMemoryError | RuntimeException e) {
            Log.w(TAG, "Skipping visual decode due to memory/format", e);
            return null;
        }
    }

    private static void remuxAudioVideo(File videoMp4, File audioM4a, File outMp4, AtomicBoolean cancelled) throws Exception {
        MediaExtractor vEx = new MediaExtractor();
        MediaExtractor aEx = new MediaExtractor();
        MediaMuxer muxer = null;
        boolean started = false;
        try {
            vEx.setDataSource(videoMp4.getAbsolutePath());
            aEx.setDataSource(audioM4a.getAbsolutePath());
            int vSrc = findTrackByPrefix(vEx, "video/");
            int aSrc = findTrackByPrefix(aEx, "audio/");
            if (vSrc < 0) throw new IOException("Encoded video track missing.");
            if (aSrc < 0) throw new IOException("Encoded audio track missing.");

            muxer = new MediaMuxer(outMp4.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int vDst = muxer.addTrack(vEx.getTrackFormat(vSrc));
            int aDst = muxer.addTrack(aEx.getTrackFormat(aSrc));
            vEx.selectTrack(vSrc);
            aEx.selectTrack(aSrc);
            muxer.start();
            started = true;

            ByteBuffer buf = ByteBuffer.allocate(512 * 1024);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            copySamples(vEx, vDst, muxer, buf, info, cancelled);
            copySamples(aEx, aDst, muxer, buf, info, cancelled);

            muxer.stop();
            started = false;
        } finally {
            vEx.release();
            aEx.release();
            if (muxer != null) {
                if (started) {
                    try { muxer.stop(); } catch (Exception ignored) { }
                }
                try { muxer.release(); } catch (Exception ignored) { }
            }
        }
    }

    private static int findTrackByPrefix(MediaExtractor ex, String prefix) {
        for (int i = 0; i < ex.getTrackCount(); i++) {
            String mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(prefix)) return i;
        }
        return -1;
    }

    private static void copySamples(MediaExtractor ex, int dstTrack, MediaMuxer muxer,
                                    ByteBuffer buf, MediaCodec.BufferInfo info,
                                    AtomicBoolean cancelled) throws IOException {
        while (true) {
            if (cancelled != null && cancelled.get()) throw new IOException("MP4 remux cancelled.");
            buf.clear();
            int size = ex.readSampleData(buf, 0);
            if (size < 0) break;
            info.offset = 0;
            info.size = size;
            info.presentationTimeUs = Math.max(0, ex.getSampleTime());
            int sampleFlags = ex.getSampleFlags();
            info.flags = (sampleFlags & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
            muxer.writeSampleData(dstTrack, buf, info);
            ex.advance();
        }
    }

    private static void copyFile(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src);
             java.io.FileOutputStream out = new java.io.FileOutputStream(dst)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
    }

    private static int shotIndexAt(Spec spec, int frame, int totalFrames) {
        int totalUnits = 0;
        for (Shot s : spec.shots) totalUnits += s.durationSec;
        if (totalUnits <= 0) return 0;
        float pos = (frame / (float) totalFrames) * totalUnits;
        int acc = 0;
        for (int i = 0; i < spec.shots.size(); i++) {
            acc += spec.shots.get(i).durationSec;
            if (pos < acc) return i;
        }
        return spec.shots.size() - 1;
    }

    private static float shotLocalProgress(Spec spec, int shotIdx, int frame, int totalFrames) {
        int totalUnits = 0;
        int beforeUnits = 0;
        for (int i = 0; i < spec.shots.size(); i++) {
            if (i < shotIdx) beforeUnits += spec.shots.get(i).durationSec;
            totalUnits += spec.shots.get(i).durationSec;
        }
        if (totalUnits <= 0) return 0f;
        float pos = (frame / (float) totalFrames) * totalUnits;
        float dur = Math.max(1f, spec.shots.get(shotIdx).durationSec);
        return Math.max(0f, Math.min(1f, (pos - beforeUnits) / dur));
    }

    private static void convertArgbToYuv420(int[] argb, byte[] yOut, byte[] uOut, byte[] vOut, int w, int h) {
        int uvIdx = 0;
        for (int row = 0; row < h; row++) {
            int rowOff = row * w;
            boolean writeUv = (row & 1) == 0;
            for (int col = 0; col < w; col++) {
                int c = argb[rowOff + col];
                int r = (c >> 16) & 0xFF;
                int g = (c >> 8) & 0xFF;
                int b = c & 0xFF;
                int y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
                yOut[rowOff + col] = (byte) (y < 0 ? 0 : (y > 255 ? 255 : y));
                if (writeUv && (col & 1) == 0) {
                    int u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                    int v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                    uOut[uvIdx] = (byte) (u < 0 ? 0 : (u > 255 ? 255 : u));
                    vOut[uvIdx] = (byte) (v < 0 ? 0 : (v > 255 ? 255 : v));
                    uvIdx++;
                }
            }
        }
    }

    @SuppressWarnings("deprecation")
    private static int writeYuvToCodec(MediaCodec codec, int index, byte[] yData, byte[] uData, byte[] vData,
                                       int w, int h, int colorFormat) {
        Image image = null;
        try {
            image = codec.getInputImage(index);
        } catch (IllegalStateException ignored) { }
        if (image != null) {
            try {
                Image.Plane[] planes = image.getPlanes();
                ByteBuffer yBuf = planes[0].getBuffer();
                ByteBuffer uBuf = planes[1].getBuffer();
                ByteBuffer vBuf = planes[2].getBuffer();
                int yRow = planes[0].getRowStride();
                int yPix = planes[0].getPixelStride();
                int uRow = planes[1].getRowStride();
                int uPix = planes[1].getPixelStride();
                int vRow = planes[2].getRowStride();
                int vPix = planes[2].getPixelStride();
                int yBase = yBuf.position();
                int uBase = uBuf.position();
                int vBase = vBuf.position();

                if (yPix == 1 && yRow == w) {
                    yBuf.position(yBase);
                    yBuf.put(yData, 0, w * h);
                } else {
                    for (int row = 0; row < h; row++) {
                        int srcOff = row * w;
                        int dstOff = yBase + row * yRow;
                        if (yPix == 1) {
                            yBuf.position(dstOff);
                            yBuf.put(yData, srcOff, w);
                        } else {
                            for (int col = 0; col < w; col++) yBuf.put(dstOff + col * yPix, yData[srcOff + col]);
                        }
                    }
                }
                int halfW = w >> 1;
                int halfH = h >> 1;
                if (uPix == 1 && vPix == 1 && uRow == halfW && vRow == halfW) {
                    uBuf.position(uBase);
                    uBuf.put(uData, 0, halfW * halfH);
                    vBuf.position(vBase);
                    vBuf.put(vData, 0, halfW * halfH);
                } else {
                    for (int row = 0; row < halfH; row++) {
                        int srcOff = row * halfW;
                        int uDst = uBase + row * uRow;
                        int vDst = vBase + row * vRow;
                        for (int col = 0; col < halfW; col++) {
                            uBuf.put(uDst + col * uPix, uData[srcOff + col]);
                            vBuf.put(vDst + col * vPix, vData[srcOff + col]);
                        }
                    }
                }
                int minRequired = (w * h * 3) / 2;
                int computed = yRow * h + (uPix == 2 ? uRow * halfH : uRow * halfH + vRow * halfH);
                return Math.max(minRequired, computed);
            } finally {
                image.close();
            }
        }

        // Raw buffer fallback (I420 planar or NV12 semi-planar).
        ByteBuffer buf = codec.getInputBuffer(index);
        if (buf == null) throw new IllegalStateException("Input buffer was null.");
        buf.clear();
        buf.put(yData);
        boolean semiPlanar = colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar;
        if (semiPlanar) {
            for (int i = 0; i < uData.length; i++) {
                buf.put(uData[i]);
                buf.put(vData[i]);
            }
        } else {
            buf.put(uData);
            buf.put(vData);
        }
        return (w * h * 3) / 2;
    }

    private static void drawEditorialFrame(Canvas canvas, Spec spec, Shot shot, Bitmap bg,
                                           int shotNumber, int totalShots,
                                           float shotProgress, float totalProgress) {
        int w = canvas.getWidth();
        int h = canvas.getHeight();
        boolean isWide = w > h;

        // 1. Deep Emerald editorial base gradient
        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setShader(new LinearGradient(0, 0, w, h,
                new int[]{Color.parseColor("#054135"), Color.parseColor("#012820"), Color.parseColor("#00130f")},
                new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, w, h, bgPaint);

        // 2. Rights-cleared historical visual with smooth Ken Burns pan/zoom OR archival cartographic contour motif
        if (bg != null && !bg.isRecycled() && bg.getWidth() > 0 && bg.getHeight() > 0) {
            drawKenBurnsImage(canvas, bg, w, h, shot.motion, shotProgress);
            Paint scrim = new Paint();
            scrim.setShader(new LinearGradient(0, 0, 0, h,
                    new int[]{0xB8011A14, 0x70012820, 0xD800130F},
                    new float[]{0f, 0.48f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, w, h, scrim);
        } else {
            drawCartographicMotif(canvas, w, h, totalProgress);
        }

        // 3. Antique gold outer frame
        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setColor(0x88E5B35D);
        stroke.setStrokeWidth(Math.max(2f, w * 0.0038f));
        canvas.drawRect(w * 0.03f, h * 0.025f, w * 0.97f, h * 0.975f, stroke);
        stroke.setColor(0x40E5B35D);
        stroke.setStrokeWidth(Math.max(1f, w * 0.0018f));
        canvas.drawRect(w * 0.042f, h * 0.034f, w * 0.958f, h * 0.966f, stroke);

        float padX = w * (isWide ? 0.06f : 0.09f);
        float topSafe = h * (isWide ? 0.08f : 0.115f);
        float botSafe = h * (isWide ? 0.10f : 0.20f);
        float rightSafe = isWide ? padX : w * 0.13f;
        float safeLeft = padX;
        float safeRight = w - Math.max(padX, rightSafe);
        float safeW = Math.max(160f, safeRight - safeLeft);
        float centerX = safeLeft + safeW / 2f;

        // 4. DAMPY badge + shot counter
        float badgeW = w * (isWide ? 0.14f : 0.24f);
        float badgeH = badgeW * 0.36f;
        float bx = spec.badgeTopRight ? safeRight - badgeW : safeLeft;
        float by = topSafe + h * 0.012f;
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(0xEB012820);
        canvas.drawRect(bx, by, bx + badgeW, by + badgeH, fill);
        stroke.setColor(0xFFE5B35D);
        stroke.setStrokeWidth(Math.max(2f, w * 0.0028f));
        canvas.drawRect(bx, by, bx + badgeW, by + badgeH, stroke);

        Paint badgeText = new Paint(Paint.ANTI_ALIAS_FLAG);
        badgeText.setColor(0xFFF4D186);
        badgeText.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        badgeText.setTextSize(badgeH * 0.48f);
        badgeText.setTextAlign(Paint.Align.CENTER);
        canvas.drawText("DAMPY", bx + badgeW / 2f, by + badgeH * 0.67f, badgeText);

        Paint shotCounter = new Paint(Paint.ANTI_ALIAS_FLAG);
        shotCounter.setColor(0xCCA8D5C5);
        shotCounter.setTypeface(Typeface.MONOSPACE);
        shotCounter.setTextSize(Math.min(w, h) * 0.022f);
        shotCounter.setTextAlign(spec.badgeTopRight ? Paint.Align.LEFT : Paint.Align.RIGHT);
        canvas.drawText(String.format(Locale.ROOT, "%02d / %02d", shotNumber, totalShots),
                spec.badgeTopRight ? safeLeft : safeRight, by + badgeH * 0.64f, shotCounter);

        // 5. Epistemic tag chip
        String tag = shot.epistemicTag.isEmpty() ? spec.epistemicTag : shot.epistemicTag;
        String tagLabel = ("RECONSTRUCTION".equals(tag) || shot.isAi) ? "[RECONSTRUCTION · AI/ART]" : "[" + tag + "]";
        Paint tagPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        tagPaint.setColor(0xFFFFF2CB);
        tagPaint.setTypeface(Typeface.DEFAULT_BOLD);
        tagPaint.setTextSize(Math.min(w, h) * 0.028f);
        tagPaint.setTextAlign(Paint.Align.CENTER);
        float tagW = tagPaint.measureText(tagLabel) + 48f;
        float tagH = tagPaint.getTextSize() * 1.9f;
        float tagY = by + badgeH + h * 0.036f;
        int chipColor = "FICTION".equals(tag) ? 0xD45B21B6
                : (("RECONSTRUCTION".equals(tag) || shot.isAi) ? 0xE69A5B04 : 0xE60B6B43);
        fill.setColor(chipColor);
        canvas.drawRoundRect(new RectF(centerX - tagW / 2f, tagY, centerX + tagW / 2f, tagY + tagH), 12f, 12f, fill);
        canvas.drawText(tagLabel, centerX, tagY + tagH * 0.68f, tagPaint);

        // 6. Title block (serif uppercase editorial look)
        TextPaint titlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(0xFFFFF2CB);
        titlePaint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        titlePaint.setShadowLayer(8f, 0f, 3f, 0xCC00130F);
        titlePaint.setTextSize(Math.min(safeW * 0.082f, isWide ? 66f : 62f));
        StaticLayout titleLayout = StaticLayout.Builder.obtain(
                        spec.title, 0, spec.title.length(), titlePaint, Math.round(safeW * 0.96f))
                .setAlignment(Layout.Alignment.ALIGN_CENTER)
                .setMaxLines(4)
                .build();
        float titleY = tagY + tagH + h * 0.04f;
        canvas.save();
        canvas.translate(safeLeft + safeW * 0.02f, titleY);
        titleLayout.draw(canvas);
        canvas.restore();

        // Gold hairline divider under title
        float ruleY = titleY + titleLayout.getHeight() + h * 0.02f;
        fill.setColor(0xFFE5B35D);
        canvas.drawRect(centerX - safeW * 0.16f, ruleY, centerX + safeW * 0.16f, ruleY + Math.max(2f, h * 0.0022f), fill);

        // 7. Synchronized high-contrast caption pill inside safe zone
        String caption = shot.caption.isEmpty() ? spec.subtitle : shot.caption;
        if (!caption.isEmpty()) {
            TextPaint capPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
            capPaint.setColor(0xFFFAF7F0);
            capPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
            capPaint.setTextSize(Math.min(safeW * 0.048f, isWide ? 36f : 38f));
            StaticLayout capLayout = StaticLayout.Builder.obtain(
                            caption, 0, caption.length(), capPaint, Math.round(safeW * 0.86f))
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .setMaxLines(5)
                    .setLineSpacing(6f, 1.25f)
                    .build();
            float pillPadX = safeW * 0.05f;
            float pillPadY = h * 0.018f;
            float pillH = capLayout.getHeight() + pillPadY * 2f;
            float capPillTop = h - botSafe - h * 0.088f - pillH;
            float minTop = ruleY + h * 0.03f;
            if (capPillTop < minTop) capPillTop = minTop;
            fill.setColor(0xCC011D17);
            canvas.drawRoundRect(new RectF(safeLeft + safeW * 0.02f, capPillTop,
                    safeRight - safeW * 0.02f, capPillTop + pillH), 20f, 20f, fill);
            stroke.setColor(0x70E5B35D);
            stroke.setStrokeWidth(Math.max(1.5f, w * 0.0018f));
            canvas.drawRoundRect(new RectF(safeLeft + safeW * 0.02f, capPillTop,
                    safeRight - safeW * 0.02f, capPillTop + pillH), 20f, 20f, stroke);
            canvas.save();
            canvas.translate(safeLeft + safeW * 0.02f + pillPadX, capPillTop + pillPadY);
            capLayout.draw(canvas);
            canvas.restore();
        }

        // 8. Optional rights attribution credit line
        if (!shot.creditLine.isEmpty()) {
            Paint creditPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            creditPaint.setColor(0xD8D7E5DE);
            creditPaint.setTextSize(Math.min(w, h) * 0.019f);
            creditPaint.setTextAlign(Paint.Align.CENTER);
            String credit = shot.creditLine.length() > 70 ? shot.creditLine.substring(0, 69) + "…" : shot.creditLine;
            canvas.drawText("Source: " + credit, centerX, h - botSafe - h * 0.068f, creditPaint);
        }

        // 9. Progress bar + honest footer metadata
        float barY = h - botSafe - h * 0.044f;
        float barH = Math.max(5f, h * 0.005f);
        fill.setColor(0x45E5B35D);
        canvas.drawRoundRect(new RectF(safeLeft, barY, safeRight, barY + barH), barH, barH, fill);
        fill.setColor(0xFFE5B35D);
        float fillRight = safeLeft + safeW * Math.max(0.02f, Math.min(1f, totalProgress));
        canvas.drawRoundRect(new RectF(safeLeft, barY, fillRight, barY + barH), barH, barH, fill);

        String foot = spec.durationSec + "s " + (isWide ? "16:9 Promo" : "9:16 Shorts")
                + " · " + w + "×" + h
                + " · " + (spec.published ? "Published" : "Draft")
                + (spec.aiDisclosure ? " · AI Disclosure" : "");
        Paint footPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        footPaint.setColor(0xFFA8D5C5);
        footPaint.setTypeface(Typeface.MONOSPACE);
        footPaint.setTextSize(Math.min(w, h) * 0.021f);
        footPaint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(foot, centerX, h - botSafe - h * 0.014f, footPaint);
    }

    private static void drawKenBurnsImage(Canvas canvas, Bitmap bg, int w, int h, String motion, float p) {
        float iw = bg.getWidth();
        float ih = bg.getHeight();
        float baseScale = Math.max(w / iw, h / ih);
        float zoom = 1.08f;
        float panX = 0f;
        switch (motion) {
            case "zoom-out":
                zoom = 1.14f - 0.12f * p;
                break;
            case "pan-right":
                zoom = 1.12f;
                panX = (p - 0.5f) * w * 0.06f;
                break;
            case "pan-left":
                zoom = 1.12f;
                panX = (0.5f - p) * w * 0.06f;
                break;
            case "static":
                zoom = 1.02f;
                break;
            default: // zoom-in
                zoom = 1.02f + 0.12f * p;
                break;
        }
        float dw = iw * baseScale * zoom;
        float dh = ih * baseScale * zoom;
        float left = (w - dw) / 2f + panX;
        float top = (h - dh) / 2f;
        Paint pImg = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        pImg.setAlpha(205);
        canvas.drawBitmap(bg, new Rect(0, 0, bg.getWidth(), bg.getHeight()),
                new RectF(left, top, left + dw, top + dh), pImg);
    }

    private static void drawCartographicMotif(Canvas canvas, int w, int h, float progress) {
        Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setStyle(Paint.Style.STROKE);
        line.setColor(0x20E5B35D);
        line.setStrokeWidth(Math.max(1.5f, w * 0.002f));
        float cx = w * 0.5f;
        float cy = h * 0.52f;
        float r0 = Math.min(w, h) * 0.24f;
        for (int i = 0; i < 4; i++) {
            float r = r0 + i * Math.min(w, h) * 0.11f;
            canvas.drawCircle(cx, cy, r + progress * 12f, line);
        }
        canvas.drawLine(w * 0.08f, cy, w * 0.92f, cy, line);
        canvas.drawLine(cx, h * 0.08f, cx, h * 0.92f, line);
    }

    static void verifyFtypBox(File mp4) throws IOException {
        if (mp4 == null || !mp4.isFile() || mp4.length() < 16) {
            throw new IOException("MP4 output is empty or truncated.");
        }
        byte[] header = new byte[12];
        try (FileInputStream in = new FileInputStream(mp4)) {
            int read = in.read(header);
            if (read < 12) throw new IOException("MP4 header shorter than 12 bytes.");
        }
        String boxType = new String(header, 4, 4, StandardCharsets.US_ASCII);
        if (!"ftyp".equals(boxType)) {
            throw new IOException("Output missing ISO MP4 ftyp header (found: " + boxType + ").");
        }
    }

    static String sha256File(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[32 * 1024];
        try (FileInputStream in = new FileInputStream(file)) {
            int n;
            while ((n = in.read(buf)) != -1) md.update(buf, 0, n);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) sb.append(String.format(Locale.ROOT, "%02x", b & 0xFF));
        return sb.toString();
    }
}
