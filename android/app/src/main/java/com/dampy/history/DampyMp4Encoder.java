package com.dampy.history;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Pure Android SDK H.264/AVC MP4 encoder using MediaCodec + MediaMuxer (zero external FFmpeg bloat).
 * Renders DAMPY's Deep Emerald / Antique Gold editorial frame and writes real playable video/mp4
 * output with BT.601 YUV420 encoding via getInputImage() (supporting I420/NV12/NV21 strides)
 * or raw planar/semi-planar fallback.
 */
final class DampyMp4Encoder {

    static final String MIME_AVC = "video/avc";
    private static final int TIMEOUT_US = 10_000;

    private DampyMp4Encoder() { }

    interface ProgressListener {
        void onProgress(int pct, int frame, int totalFrames, String phase);
    }

    static final class Shot {
        final String caption;
        final String epistemicTag;
        final int durationSec;

        Shot(String caption, String epistemicTag, int durationSec) {
            this.caption = caption == null ? "" : caption;
            this.epistemicTag = (epistemicTag == null || epistemicTag.isEmpty()) ? "FACT" : epistemicTag.toUpperCase(Locale.ROOT);
            this.durationSec = Math.max(1, durationSec);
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
        final List<Shot> shots;

        Spec(int width, int height, int fps, int durationSec, int bitrate,
             String title, String subtitle, String epistemicTag,
             boolean aiDisclosure, boolean published, boolean badgeTopRight, List<Shot> shots) {
            this.width = Math.max(320, Math.min(1920, width)) & ~1;
            this.height = Math.max(320, Math.min(1920, height)) & ~1;
            this.fps = Math.max(10, Math.min(30, fps));
            this.durationSec = Math.max(1, Math.min(60, durationSec));
            this.bitrate = bitrate > 0 ? bitrate : (this.width * this.height >= 1920 * 1080 ? 3_200_000 : 1_800_000);
            this.title = (title == null || title.trim().isEmpty()) ? "DAMPY Draft Book" : title.trim();
            this.subtitle = subtitle == null ? "" : subtitle.trim();
            this.epistemicTag = (epistemicTag == null || epistemicTag.trim().isEmpty()) ? "FACT" : epistemicTag.trim().toUpperCase(Locale.ROOT);
            this.aiDisclosure = aiDisclosure;
            this.published = published;
            this.badgeTopRight = badgeTopRight;
            this.shots = shots;
        }

        static Spec fromJson(String json) throws Exception {
            JSONObject obj = new JSONObject(json == null || json.trim().isEmpty() ? "{}" : json);
            int width = obj.optInt("width", 720);
            int height = obj.optInt("height", 1280);
            int fps = obj.optInt("fps", 24);
            int durationSec = obj.optInt("durationSec", 3);
            int bitrate = obj.optInt("bitrate", 0);
            String title = obj.optString("title", "DAMPY Draft Book");
            String subtitle = obj.optString("subtitle", "");
            String tag = obj.optString("epistemicTag", "FACT");
            boolean ai = obj.optBoolean("aiDisclosure", false);
            boolean pub = obj.optBoolean("published", false);
            boolean right = "top-right".equals(obj.optString("badgeCorner", "top-left"));
            List<Shot> shots = new ArrayList<>();
            JSONArray arr = obj.optJSONArray("shots");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject s = arr.optJSONObject(i);
                    if (s == null) continue;
                    shots.add(new Shot(
                            s.optString("caption", ""),
                            s.optString("epistemicTag", tag),
                            s.optInt("durationSec", 1)));
                }
            }
            if (shots.isEmpty()) {
                shots.add(new Shot(subtitle.isEmpty() ? "Draft preview — verify sources before release." : subtitle, tag, durationSec));
            }
            return new Spec(width, height, fps, durationSec, bitrate, title, subtitle, tag, ai, pub, right, shots);
        }
    }

    static final class EncodeResult {
        final File file;
        final long bytes;
        final String sha256;
        final int width;
        final int height;
        final int fps;
        final long durationMs;
        final String codecName;
        final String mimeType;
        final int colorFormat;

        EncodeResult(File file, long bytes, String sha256, int width, int height, int fps,
                     long durationMs, String codecName, int colorFormat) {
            this.file = file;
            this.bytes = bytes;
            this.sha256 = sha256;
            this.width = width;
            this.height = height;
            this.fps = fps;
            this.durationMs = durationMs;
            this.codecName = codecName;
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
                obj.put("fps", fps);
                obj.put("durationMs", durationMs);
                obj.put("codecName", codecName);
                obj.put("mimeType", mimeType);
                obj.put("colorFormat", colorFormat);
            } catch (Exception ignored) { }
            return obj;
        }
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

    static EncodeResult encode(Spec spec, File outputFile, AtomicBoolean cancelled, ProgressListener listener) throws Exception {
        MediaCodecInfo info = findEncoderInfo();
        if (info == null) {
            throw new IllegalStateException("No video/avc encoder available on this device.");
        }
        int colorFormat = chooseColorFormat(info);
        String codecName = info.getName();
        MediaFormat format = MediaFormat.createVideoFormat(MIME_AVC, spec.width, spec.height);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat);
        format.setInteger(MediaFormat.KEY_BIT_RATE, spec.bitrate);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, spec.fps);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1);

        MediaCodec codec = null;
        MediaMuxer muxer = null;
        Bitmap frameBitmap = Bitmap.createBitmap(spec.width, spec.height, Bitmap.Config.ARGB_8888);
        int[] argb = new int[spec.width * spec.height];
        boolean muxerStarted = false;
        boolean succeeded = false;
        int trackIndex = -1;

        int totalFrames = Math.max(1, spec.durationSec * spec.fps);
        long frameDurationUs = 1_000_000L / spec.fps;
        MediaCodec.BufferInfo bufferInfo = new MediaCodec.BufferInfo();

        try {
            codec = MediaCodec.createByCodecName(codecName);
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            muxer = new MediaMuxer(outputFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

            // Cache rendered shot pixels so static beats skip redrawing text every frame.
            int lastShotKey = -1;
            int lastBarStep = -1;
            Canvas canvas = new Canvas(frameBitmap);
            boolean inputDone = false;
            boolean outputDone = false;
            int framesQueued = 0;

            while (!outputDone) {
                if (cancelled != null && cancelled.get()) {
                    throw new IOException("MP4 encode cancelled.");
                }
                if (!inputDone) {
                    int inIdx = codec.dequeueInputBuffer(TIMEOUT_US);
                    if (inIdx >= 0) {
                        if (framesQueued >= totalFrames) {
                            codec.queueInputBuffer(inIdx, 0, 0, framesQueued * frameDurationUs,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            int shotIdx = shotIndexAt(spec, framesQueued, totalFrames);
                            int barStep = (framesQueued * 100) / totalFrames;
                            if (shotIdx != lastShotKey || barStep != lastBarStep) {
                                Shot active = spec.shots.get(shotIdx);
                                drawEditorialFrame(canvas, spec, active, (framesQueued + 1) / (float) totalFrames);
                                frameBitmap.getPixels(argb, 0, spec.width, 0, 0, spec.width, spec.height);
                                lastShotKey = shotIdx;
                                lastBarStep = barStep;
                            }
                            int bytesWritten = fillInputBuffer(codec, inIdx, argb, spec.width, spec.height, colorFormat);
                            codec.queueInputBuffer(inIdx, 0, bytesWritten, framesQueued * frameDurationUs, 0);
                            framesQueued++;
                            if (listener != null && (framesQueued == 1 || framesQueued == totalFrames || framesQueued % Math.max(1, spec.fps / 2) == 0)) {
                                int pct = Math.min(95, Math.round((framesQueued * 95f) / totalFrames));
                                listener.onProgress(pct, framesQueued, totalFrames, "Encoding H.264");
                            }
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(bufferInfo, TIMEOUT_US);
                if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    // loop until EOS
                } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (muxerStarted) throw new IllegalStateException("MediaCodec output format changed twice.");
                    MediaFormat outFmt = codec.getOutputFormat();
                    trackIndex = muxer.addTrack(outFmt);
                    muxer.start();
                    muxerStarted = true;
                } else if (outIdx >= 0) {
                    ByteBuffer encoded = codec.getOutputBuffer(outIdx);
                    if (encoded == null) {
                        throw new IllegalStateException("Encoder output buffer was null.");
                    }
                    if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        bufferInfo.size = 0;
                    }
                    if (bufferInfo.size > 0) {
                        if (!muxerStarted) throw new IllegalStateException("Muxer has not started.");
                        encoded.position(bufferInfo.offset);
                        encoded.limit(bufferInfo.offset + bufferInfo.size);
                        muxer.writeSampleData(trackIndex, encoded, bufferInfo);
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((bufferInfo.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true;
                    }
                }
            }

            if (listener != null) listener.onProgress(98, totalFrames, totalFrames, "Finalizing MP4");
            if (muxerStarted) {
                muxer.stop();
                muxerStarted = false;
            }
            verifyFtypBox(outputFile);
            long size = outputFile.length();
            String sha = sha256File(outputFile);
            if (listener != null) listener.onProgress(100, totalFrames, totalFrames, "Complete");
            succeeded = true;
            return new EncodeResult(outputFile, size, sha, spec.width, spec.height, spec.fps,
                    spec.durationSec * 1000L, codecName, colorFormat);
        } finally {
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
            if (!succeeded && outputFile.exists()) {
                // Remove incomplete or cancelled temp file cleanly.
                //noinspection ResultOfMethodCallIgnored
                outputFile.delete();
            }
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

    @SuppressWarnings("deprecation")
    private static int fillInputBuffer(MediaCodec codec, int index, int[] argb, int w, int h, int colorFormat) {
        Image image = null;
        try {
            image = codec.getInputImage(index);
        } catch (IllegalStateException ignored) { }
        if (image != null) {
            try {
                Image.Plane[] planes = image.getPlanes();
                Image.Plane yPlane = planes[0];
                Image.Plane uPlane = planes[1];
                Image.Plane vPlane = planes[2];
                ByteBuffer yBuf = yPlane.getBuffer();
                ByteBuffer uBuf = uPlane.getBuffer();
                ByteBuffer vBuf = vPlane.getBuffer();
                int yRow = yPlane.getRowStride();
                int yPix = yPlane.getPixelStride();
                int uRow = uPlane.getRowStride();
                int uPix = uPlane.getPixelStride();
                int vRow = vPlane.getRowStride();
                int vPix = vPlane.getPixelStride();
                int yBase = yBuf.position();
                int uBase = uBuf.position();
                int vBase = vBuf.position();

                for (int row = 0; row < h; row++) {
                    int rowOff = row * w;
                    int yOut = yBase + row * yRow;
                    boolean writeUv = (row & 1) == 0;
                    int uOut = uBase + (row >> 1) * uRow;
                    int vOut = vBase + (row >> 1) * vRow;
                    for (int col = 0; col < w; col++) {
                        int c = argb[rowOff + col];
                        int r = (c >> 16) & 0xFF;
                        int g = (c >> 8) & 0xFF;
                        int b = c & 0xFF;
                        int y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
                        yBuf.put(yOut + col * yPix, (byte) clamp(y));
                        if (writeUv && (col & 1) == 0) {
                            int u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                            int v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                            int chromaCol = col >> 1;
                            uBuf.put(uOut + chromaCol * uPix, (byte) clamp(u));
                            vBuf.put(vOut + chromaCol * vPix, (byte) clamp(v));
                        }
                    }
                }
                int minRequired = (w * h * 3) / 2;
                int computed = yRow * h + (uPix == 2 ? uRow * (h / 2) : uRow * (h / 2) + vRow * (h / 2));
                return Math.max(minRequired, computed);
            } finally {
                image.close();
            }
        }

        // Raw buffer fallback (I420 planar or NV12 semi-planar).
        ByteBuffer buf = codec.getInputBuffer(index);
        if (buf == null) throw new IllegalStateException("Input buffer was null.");
        buf.clear();
        int frameSize = w * h;
        boolean semiPlanar = colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar;
        int yIndex = 0;
        int uIndex = frameSize;
        int vIndex = frameSize + (frameSize / 4);
        byte[] out = new byte[(frameSize * 3) / 2];
        for (int row = 0; row < h; row++) {
            for (int col = 0; col < w; col++) {
                int c = argb[row * w + col];
                int r = (c >> 16) & 0xFF;
                int g = (c >> 8) & 0xFF;
                int b = c & 0xFF;
                out[yIndex++] = (byte) clamp(((66 * r + 129 * g + 25 * b + 128) >> 8) + 16);
                if ((row & 1) == 0 && (col & 1) == 0) {
                    byte u = (byte) clamp(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
                    byte v = (byte) clamp(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
                    if (semiPlanar) {
                        out[uIndex++] = u;
                        out[uIndex++] = v;
                    } else {
                        out[uIndex++] = u;
                        out[vIndex++] = v;
                    }
                }
            }
        }
        buf.put(out);
        return out.length;
    }

    private static int clamp(int v) {
        return v < 0 ? 0 : (Math.min(v, 255));
    }

    private static void drawEditorialFrame(Canvas canvas, Spec spec, Shot shot, float progress) {
        int w = spec.width;
        int h = spec.height;
        boolean isWide = w > h;

        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setShader(new LinearGradient(0, 0, w, h,
                new int[]{Color.parseColor("#04392e"), Color.parseColor("#012820"), Color.parseColor("#00130f")},
                new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, w, h, bgPaint);

        // Antique gold outer frame
        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setColor(0x80E5B35D);
        stroke.setStrokeWidth(Math.max(2f, w * 0.004f));
        canvas.drawRect(w * 0.03f, h * 0.025f, w * 0.97f, h * 0.975f, stroke);

        float padX = w * (isWide ? 0.06f : 0.09f);
        float topSafe = h * (isWide ? 0.08f : 0.115f);
        float botSafe = h * (isWide ? 0.10f : 0.19f);
        float rightSafe = isWide ? padX : w * 0.13f;
        float safeLeft = padX;
        float safeRight = w - Math.max(padX, rightSafe);
        float safeW = Math.max(160f, safeRight - safeLeft);
        float centerX = safeLeft + safeW / 2f;

        // DAMPY badge
        float badgeW = w * (isWide ? 0.14f : 0.25f);
        float badgeH = badgeW * 0.36f;
        float bx = spec.badgeTopRight ? safeRight - badgeW : safeLeft;
        float by = topSafe + h * 0.015f;
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(0xEB012820);
        canvas.drawRect(bx, by, bx + badgeW, by + badgeH, fill);
        stroke.setColor(0xFFE5B35D);
        stroke.setStrokeWidth(Math.max(2f, w * 0.003f));
        canvas.drawRect(bx, by, bx + badgeW, by + badgeH, stroke);

        Paint badgeText = new Paint(Paint.ANTI_ALIAS_FLAG);
        badgeText.setColor(0xFFF4D186);
        badgeText.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        badgeText.setTextSize(badgeH * 0.50f);
        badgeText.setTextAlign(Paint.Align.CENTER);
        canvas.drawText("DAMPY", bx + badgeW / 2f, by + badgeH * 0.67f, badgeText);

        // Epistemic tag chip
        String tag = shot.epistemicTag.isEmpty() ? spec.epistemicTag : shot.epistemicTag;
        String tagLabel = "RECONSTRUCTION".equals(tag) ? "[RECONSTRUCTION · AI/ART]" : "[" + tag + "]";
        Paint tagPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        tagPaint.setColor(0xFFFFF2CB);
        tagPaint.setTypeface(Typeface.DEFAULT_BOLD);
        tagPaint.setTextSize(Math.min(w, h) * 0.032f);
        tagPaint.setTextAlign(Paint.Align.CENTER);
        float tagW = tagPaint.measureText(tagLabel) + 40f;
        float tagH = tagPaint.getTextSize() * 1.9f;
        float tagY = by + badgeH + h * 0.045f;
        int chipColor = "FICTION".equals(tag) ? 0xCC5B21B6
                : ("RECONSTRUCTION".equals(tag) ? 0xE09A5B04 : 0xE00B6B43);
        fill.setColor(chipColor);
        canvas.drawRoundRect(new RectF(centerX - tagW / 2f, tagY, centerX + tagW / 2f, tagY + tagH), 10f, 10f, fill);
        canvas.drawText(tagLabel, centerX, tagY + tagH * 0.68f, tagPaint);

        // Title block
        TextPaint titlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(0xFFFFF2CB);
        titlePaint.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        titlePaint.setTextSize(Math.min(safeW * 0.082f, isWide ? 64f : 56f));
        StaticLayout titleLayout = StaticLayout.Builder.obtain(
                        spec.title, 0, spec.title.length(), titlePaint, Math.round(safeW * 0.96f))
                .setAlignment(Layout.Alignment.ALIGN_CENTER)
                .setMaxLines(4)
                .build();
        float titleY = tagY + tagH + h * 0.055f;
        canvas.save();
        canvas.translate(safeLeft + safeW * 0.02f, titleY);
        titleLayout.draw(canvas);
        canvas.restore();

        // Active caption
        String caption = shot.caption.isEmpty() ? spec.subtitle : shot.caption;
        if (!caption.isEmpty()) {
            TextPaint capPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
            capPaint.setColor(0xFFFAF7F0);
            capPaint.setTextSize(Math.min(safeW * 0.052f, isWide ? 34f : 32f));
            StaticLayout capLayout = StaticLayout.Builder.obtain(
                            caption, 0, caption.length(), capPaint, Math.round(safeW * 0.92f))
                    .setAlignment(Layout.Alignment.ALIGN_CENTER)
                    .setMaxLines(5)
                    .setLineSpacing(6f, 1.25f)
                    .build();
            float capY = Math.min(h - botSafe - capLayout.getHeight() - h * 0.06f,
                    titleY + titleLayout.getHeight() + h * 0.045f);
            canvas.save();
            canvas.translate(safeLeft + safeW * 0.04f, Math.max(titleY + titleLayout.getHeight() + 18f, capY));
            capLayout.draw(canvas);
            canvas.restore();
        }

        // Subtle gold progress bar above footer
        float barY = h - botSafe - h * 0.055f;
        float barH = Math.max(4f, h * 0.005f);
        fill.setColor(0x40E5B35D);
        canvas.drawRoundRect(new RectF(safeLeft, barY, safeRight, barY + barH), barH, barH, fill);
        fill.setColor(0xFFE5B35D);
        float fillRight = safeLeft + safeW * Math.max(0.02f, Math.min(1f, progress));
        canvas.drawRoundRect(new RectF(safeLeft, barY, fillRight, barY + barH), barH, barH, fill);

        // Footer metadata
        String foot = spec.durationSec + "s " + (isWide ? "16:9 Promo" : "9:16 Shorts")
                + " · " + (spec.published ? "Published" : "Unpublished Draft")
                + (spec.aiDisclosure ? " · AI Disclosure" : "");
        Paint footPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        footPaint.setColor(0xFFA8D5C5);
        footPaint.setTypeface(Typeface.MONOSPACE);
        footPaint.setTextSize(Math.min(w, h) * 0.024f);
        footPaint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(foot, centerX, h - botSafe - h * 0.02f, footPaint);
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
