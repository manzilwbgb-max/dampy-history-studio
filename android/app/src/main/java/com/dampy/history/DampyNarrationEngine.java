package com.dampy.history;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Offline-only narration and documentary audio track encoder producing AAC-LC (audio/mp4a-latm)
 * inside a temporary MP4/M4A container for lossless remuxing into DAMPY Shorts MP4s.
 *
 * Strictly zero cloud audio: TextToSpeech is only used when an installed local voice reports
 * isNetworkConnectionRequired() == false. When no offline voice pack is available, emits a clean
 * documentary ambient harmonic pad + shot-transition chimes and honestly reports
 * audioSource="ambient-cue-bed", narrationSynthesized=false.
 */
final class DampyNarrationEngine {

    static final String MIME_AAC = "audio/mp4a-latm";
    static final int SAMPLE_RATE = 44_100;
    static final int CHANNEL_COUNT = 1;
    static final int BIT_RATE = 96_000;
    private static final int TIMEOUT_US = 10_000;
    private static final int CHUNK_SAMPLES = 2048;
    private static final String TAG = "DampyNarration";

    private DampyNarrationEngine() { }

    static final class AudioResult {
        final File m4aFile;
        final String audioSource; // "user-audio" | "tts-offline" | "ambient-cue-bed"
        final boolean narrationSynthesized;
        final String codecName;
        final long durationMs;
        final String detail;

        AudioResult(File m4aFile, String audioSource, boolean narrationSynthesized,
                    String codecName, long durationMs, String detail) {
            this.m4aFile = m4aFile;
            this.audioSource = audioSource;
            this.narrationSynthesized = narrationSynthesized;
            this.codecName = codecName;
            this.durationMs = durationMs;
            this.detail = detail;
        }
    }

    static boolean isAacEncoderAvailable() {
        return findAacEncoderName() != null;
    }

    private static String findAacEncoderName() {
        MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
        for (MediaCodecInfo info : list.getCodecInfos()) {
            if (!info.isEncoder()) continue;
            for (String type : info.getSupportedTypes()) {
                if (MIME_AAC.equalsIgnoreCase(type)) return info.getName();
            }
        }
        return null;
    }

    /** Returns true when a verified offline-only TTS voice is available for the given language tag. */
    static String probeOfflineVoice(Context context, String langTag) {
        if (context == null) return null;
        final CountDownLatch initLatch = new CountDownLatch(1);
        final AtomicBoolean initOk = new AtomicBoolean(false);
        final TextToSpeech[] holder = new TextToSpeech[1];
        try {
            holder[0] = new TextToSpeech(context.getApplicationContext(), status -> {
                initOk.set(status == TextToSpeech.SUCCESS);
                initLatch.countDown();
            });
            if (!initLatch.await(3, TimeUnit.SECONDS) || !initOk.get()) return null;
            Voice v = findOfflineVoice(holder[0], langTag);
            return v == null ? null : v.getName();
        } catch (Exception e) {
            return null;
        } finally {
            if (holder[0] != null) {
                try { holder[0].shutdown(); } catch (Exception ignored) { }
            }
        }
    }

    private static Voice findOfflineVoice(TextToSpeech tts, String langTag) {
        Set<Voice> voices;
        try {
            voices = tts.getVoices();
        } catch (Exception e) {
            return null;
        }
        if (voices == null || voices.isEmpty()) return null;
        String wantLang = (langTag == null || langTag.trim().isEmpty())
                ? "en" : langTag.trim().toLowerCase(Locale.ROOT).split("[-_]")[0];
        Voice fallbackEn = null;
        for (Voice v : voices) {
            if (v == null || v.getLocale() == null) continue;
            if (v.isNetworkConnectionRequired()) continue;
            Set<String> features = v.getFeatures();
            if (features != null && (features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
                    || features.contains(TextToSpeech.Engine.KEY_FEATURE_NETWORK_SYNTHESIS))) {
                continue;
            }
            String vLang = v.getLocale().getLanguage().toLowerCase(Locale.ROOT);
            if (vLang.equals(wantLang)) return v;
            if ("en".equals(vLang) && fallbackEn == null) fallbackEn = v;
        }
        return "en".equals(wantLang) ? fallbackEn : null;
    }

    static AudioResult encodeAudioTrack(Context context,
                                        DampyMp4Encoder.Spec spec,
                                        File userAudioFile,
                                        File outputM4a,
                                        AtomicBoolean cancelled) throws Exception {
        String codecName = findAacEncoderName();
        if (codecName == null) {
            throw new IllegalStateException("No audio/mp4a-latm (AAC) encoder available on this device.");
        }
        if (cancelled != null && cancelled.get()) {
            throw new IOException("Audio encode cancelled.");
        }
        int totalSamples = spec.durationSec * SAMPLE_RATE;
        int[] shotStartSamples = computeShotStarts(spec.shots, totalSamples);

        // 1. User-supplied authorized local audio file (decoded to mono 44.1 kHz PCM).
        if (userAudioFile != null && userAudioFile.isFile() && userAudioFile.length() > 0) {
            short[] pcm = decodeLocalAudioToMonoPcm(userAudioFile, totalSamples, cancelled);
            if (cancelled != null && cancelled.get()) {
                throw new IOException("Audio decode cancelled.");
            }
            if (pcm != null && pcm.length > 0) {
                encodePcmArrayToAac(codecName, pcm, totalSamples, outputM4a, cancelled);
                return new AudioResult(outputM4a, "user-audio", false, codecName,
                        spec.durationSec * 1000L, "Authorized user-supplied local audio track muxed as AAC-LC.");
            }
        }

        // 2. Offline-only Android TextToSpeech narration (only if explicitly installed offline voice exists).
        if (context != null && !"cue-bed".equalsIgnoreCase(spec.narrationMode)) {
            short[] ttsMix = trySynthesizeOfflineTts(context, spec, totalSamples, shotStartSamples, cancelled);
            if (cancelled != null && cancelled.get()) {
                throw new IOException("Audio narration cancelled.");
            }
            if (ttsMix != null) {
                encodePcmArrayToAac(codecName, ttsMix, totalSamples, outputM4a, cancelled);
                return new AudioResult(outputM4a, "tts-offline", true, codecName,
                        spec.durationSec * 1000L, "Offline on-device TTS narration muxed with subtle documentary bed (no cloud audio).");
            }
        }

        // 3. Guaranteed streaming low-RAM documentary ambient harmonic pad + beat transition chimes.
        if (cancelled != null && cancelled.get()) {
            throw new IOException("Audio encode cancelled.");
        }
        encodeAmbientCueBedToAac(codecName, spec.durationSec, shotStartSamples, outputM4a, cancelled);
        return new AudioResult(outputM4a, "ambient-cue-bed", false, codecName,
                spec.durationSec * 1000L, "Offline ambient cue bed synthesized (no offline TTS voice pack installed on device).");
    }

    private static int[] computeShotStarts(List<DampyMp4Encoder.Shot> shots, int totalSamples) {
        int[] starts = new int[Math.max(1, shots.size())];
        int totalUnits = 0;
        for (DampyMp4Encoder.Shot s : shots) totalUnits += Math.max(1, s.durationSec);
        if (totalUnits <= 0) return starts;
        int acc = 0;
        for (int i = 0; i < shots.size(); i++) {
            starts[i] = (int) (((long) acc * totalSamples) / totalUnits);
            acc += Math.max(1, shots.get(i).durationSec);
        }
        return starts;
    }

    private static short[] trySynthesizeOfflineTts(Context context,
                                                   DampyMp4Encoder.Spec spec,
                                                   int totalSamples,
                                                   int[] shotStarts,
                                                   AtomicBoolean cancelled) {
        final CountDownLatch initLatch = new CountDownLatch(1);
        final AtomicBoolean initOk = new AtomicBoolean(false);
        final TextToSpeech[] holder = new TextToSpeech[1];
        File tmpDir = context.getCacheDir();
        try {
            holder[0] = new TextToSpeech(context.getApplicationContext(), status -> {
                initOk.set(status == TextToSpeech.SUCCESS);
                initLatch.countDown();
            });
            if (!initLatch.await(4, TimeUnit.SECONDS) || !initOk.get()) return null;
            TextToSpeech tts = holder[0];
            Voice offlineVoice = findOfflineVoice(tts, spec.narrationLang);
            if (offlineVoice == null) return null;
            tts.setVoice(offlineVoice);
            tts.setSpeechRate(0.96f);

            // Start with subtle ambient bed (-20 dB) underneath spoken narration when requested.
            short[] mixed = new short[totalSamples];
            if (spec.ambientBed) {
                for (int i = 0; i < totalSamples; i++) {
                    mixed[i] = ambientSample(i, totalSamples, shotStarts, 0.22f);
                }
            }

            boolean synthesizedAny = false;
            for (int i = 0; i < spec.shots.size(); i++) {
                if (cancelled != null && cancelled.get()) throw new IOException("Audio narration cancelled.");
                String text = spec.shots.get(i).narration;
                if (text == null || text.trim().isEmpty()) {
                    text = spec.shots.get(i).caption;
                }
                if (text == null || text.trim().isEmpty()) continue;

                File wav = File.createTempFile("dampy-tts-", ".wav", tmpDir);
                try {
                    final String uttId = "dampy_utt_" + i + "_" + System.nanoTime();
                    final CountDownLatch doneLatch = new CountDownLatch(1);
                    final AtomicBoolean ok = new AtomicBoolean(false);
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String utteranceId) { }
                        @Override public void onDone(String utteranceId) {
                            if (uttId.equals(utteranceId)) { ok.set(true); doneLatch.countDown(); }
                        }
                        @SuppressWarnings("deprecation")
                        @Override public void onError(String utteranceId) {
                            if (uttId.equals(utteranceId)) { ok.set(false); doneLatch.countDown(); }
                        }
                        @Override public void onError(String utteranceId, int errorCode) {
                            if (uttId.equals(utteranceId)) { ok.set(false); doneLatch.countDown(); }
                        }
                    });
                    Bundle params = new Bundle();
                    params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, uttId);
                    int rc = tts.synthesizeToFile(text.trim(), params, wav, uttId);
                    if (rc != TextToSpeech.SUCCESS || !doneLatch.await(12, TimeUnit.SECONDS) || !ok.get()) {
                        continue;
                    }
                    short[] voicePcm = readWavMono44100(wav);
                    if (voicePcm != null && voicePcm.length > 0) {
                        int offset = shotStarts[i];
                        int endLimit = (i + 1 < shotStarts.length) ? shotStarts[i + 1] : totalSamples;
                        int copyLen = Math.min(voicePcm.length, Math.max(0, endLimit - offset));
                        for (int j = 0; j < copyLen; j++) {
                            int sum = mixed[offset + j] + voicePcm[j];
                            if (sum > 32767) sum = 32767;
                            else if (sum < -32768) sum = -32768;
                            mixed[offset + j] = (short) sum;
                        }
                        synthesizedAny = true;
                    }
                } finally {
                    //noinspection ResultOfMethodCallIgnored
                    wav.delete();
                }
            }
            return synthesizedAny ? mixed : null;
        } catch (IOException e) {
            return null;
        } catch (Exception e) {
            Log.w(TAG, "Offline TTS unavailable; using cue bed fallback", e);
            return null;
        } finally {
            if (holder[0] != null) {
                try { holder[0].shutdown(); } catch (Exception ignored) { }
            }
        }
    }

    static short[] readWavMono44100(File wav) {
        if (wav == null || !wav.isFile() || wav.length() < 44) return null;
        byte[] data;
        try (FileInputStream in = new FileInputStream(wav);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (out.size() > 16 * 1024 * 1024) return null; // safety cap
                out.write(buf, 0, n);
            }
            data = out.toByteArray();
        } catch (IOException e) {
            return null;
        }
        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        if (bb.getInt(0) != 0x46464952 || bb.getInt(8) != 0x45564157) return null; // RIFF/WAVE
        int channels = 1;
        int srcRate = SAMPLE_RATE;
        int bitsPerSample = 16;
        int dataOffset = -1;
        int dataLen = 0;
        int pos = 12;
        while (pos + 8 <= data.length) {
            int chunkId = bb.getInt(pos);
            long chunkSize = bb.getInt(pos + 4) & 0xFFFFFFFFL;
            pos += 8;
            if (chunkSize > (long) (data.length - pos)) return null; // malformed/truncated chunk
            int safeChunkSize = (int) chunkSize;
            if (chunkId == 0x20746d66 && safeChunkSize >= 16) { // "fmt "
                int audioFormat = bb.getShort(pos) & 0xFFFF;
                if (audioFormat != 1) return null; // PCM only
                channels = bb.getShort(pos + 2) & 0xFFFF;
                srcRate = bb.getInt(pos + 4);
                bitsPerSample = bb.getShort(pos + 14) & 0xFFFF;
            } else if (chunkId == 0x61746164) { // "data"
                dataOffset = pos;
                dataLen = safeChunkSize;
                break;
            }
            long nextPos = (long) pos + safeChunkSize + (safeChunkSize & 1);
            if (nextPos <= pos || nextPos > data.length) break;
            pos = (int) nextPos;
        }
        if (dataOffset < 0 || bitsPerSample != 16 || channels < 1 || srcRate < 8000) return null;
        int frameBytes = channels * 2;
        int srcFrames = dataLen / frameBytes;
        short[] mono = new short[srcFrames];
        for (int i = 0; i < srcFrames; i++) {
            int sum = 0;
            for (int c = 0; c < channels; c++) {
                sum += bb.getShort(dataOffset + i * frameBytes + c * 2);
            }
            mono[i] = (short) (sum / channels);
        }
        return resampleLinear(mono, srcRate, SAMPLE_RATE);
    }

    private static short[] decodeLocalAudioToMonoPcm(File file, int maxSamples, AtomicBoolean cancelled) {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec decoder = null;
        try {
            extractor.setDataSource(file.getAbsolutePath());
            int audioTrack = -1;
            MediaFormat fmt = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    audioTrack = i;
                    fmt = f;
                    break;
                }
            }
            if (audioTrack < 0 || fmt == null) return null;
            extractor.selectTrack(audioTrack);
            String mime = fmt.getString(MediaFormat.KEY_MIME);
            int srcRate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : SAMPLE_RATE;
            int srcCh = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 1;
            int pcmEncoding = fmt.containsKey(MediaFormat.KEY_PCM_ENCODING)
                    ? fmt.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;

            decoder = MediaCodec.createDecoderByType(mime);
            decoder.configure(fmt, null, null, 0);
            decoder.start();

            ByteArrayOutputStream pcmBytes = new ByteArrayOutputStream();
            int maxSrcSamples = (int) (((long) maxSamples * srcRate) / SAMPLE_RATE) + srcRate;
            int bytesPerSample = pcmBytesPerSample(pcmEncoding);
            int maxBytes = Math.min(20 * 1024 * 1024, maxSrcSamples * Math.max(1, srcCh) * bytesPerSample);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inDone = false;
            boolean outDone = false;
            while (!outDone && pcmBytes.size() < maxBytes) {
                if (cancelled != null && cancelled.get()) return null;
                if (!inDone) {
                    int inIdx = decoder.dequeueInputBuffer(TIMEOUT_US);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = decoder.getInputBuffer(inIdx);
                        int read = inBuf == null ? -1 : extractor.readSampleData(inBuf, 0);
                        if (read < 0) {
                            decoder.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inDone = true;
                        } else {
                            decoder.queueInputBuffer(inIdx, 0, read, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }
                int outIdx = decoder.dequeueOutputBuffer(info, TIMEOUT_US);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFmt = decoder.getOutputFormat();
                    if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        srcRate = Math.max(8000, outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE));
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        srcCh = Math.max(1, outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                        pcmEncoding = outFmt.getInteger(MediaFormat.KEY_PCM_ENCODING);
                        bytesPerSample = pcmBytesPerSample(pcmEncoding);
                        maxSrcSamples = (int) (((long) maxSamples * srcRate) / SAMPLE_RATE) + srcRate;
                        maxBytes = Math.min(20 * 1024 * 1024, maxSrcSamples * srcCh * bytesPerSample);
                    }
                } else if (outIdx >= 0) {
                    ByteBuffer outBuf = decoder.getOutputBuffer(outIdx);
                    if (outBuf != null && info.size > 0) {
                        byte[] chunk = new byte[info.size];
                        outBuf.position(info.offset);
                        outBuf.limit(info.offset + info.size);
                        outBuf.get(chunk);
                        pcmBytes.write(chunk);
                    }
                    decoder.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                }
            }
            byte[] raw = pcmBytes.toByteArray();
            bytesPerSample = pcmBytesPerSample(pcmEncoding);
            int frameBytes = Math.max(1, srcCh) * bytesPerSample;
            int frames = raw.length / frameBytes;
            ByteBuffer bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN);
            short[] mono = new short[frames];
            for (int i = 0; i < frames; i++) {
                float sum = 0f;
                for (int c = 0; c < srcCh; c++) {
                    int off = i * frameBytes + c * bytesPerSample;
                    if (pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT) {
                        float sample = Math.max(-1f, Math.min(1f, bb.getFloat(off)));
                        sum += sample * 32767f;
                    } else if (pcmEncoding == AudioFormat.ENCODING_PCM_8BIT) {
                        sum += ((raw[off] & 0xFF) - 128) * 256f;
                    } else {
                        sum += bb.getShort(off);
                    }
                }
                int mixed = Math.round(sum / Math.max(1, srcCh));
                if (mixed > 32767) mixed = 32767;
                else if (mixed < -32768) mixed = -32768;
                mono[i] = (short) mixed;
            }
            return resampleLinear(mono, srcRate, SAMPLE_RATE);
        } catch (Exception e) {
            Log.w(TAG, "Could not decode user audio file; falling back", e);
            return null;
        } finally {
            if (decoder != null) {
                try { decoder.stop(); } catch (Exception ignored) { }
                try { decoder.release(); } catch (Exception ignored) { }
            }
            extractor.release();
        }
    }

    private static int pcmBytesPerSample(int pcmEncoding) {
        if (pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT) return 4;
        if (pcmEncoding == AudioFormat.ENCODING_PCM_8BIT) return 1;
        return 2;
    }

    private static short[] resampleLinear(short[] src, int srcRate, int dstRate) {
        if (srcRate == dstRate || src.length == 0) return src;
        int outLen = Math.max(1, (int) (((long) src.length * dstRate) / srcRate));
        short[] out = new short[outLen];
        double ratio = (double) srcRate / dstRate;
        for (int i = 0; i < outLen; i++) {
            double pos = i * ratio;
            int idx = (int) pos;
            if (idx >= src.length - 1) {
                out[i] = src[src.length - 1];
            } else {
                double frac = pos - idx;
                out[i] = (short) Math.round(src[idx] * (1.0 - frac) + src[idx + 1] * frac);
            }
        }
        return out;
    }

    /** Generates a warm, non-clipping documentary harmonic drone (D2/A2/F3/D4) + subtle beat cues. */
    private static short ambientSample(int idx, int totalSamples, int[] shotStarts, float gain) {
        double t = idx / (double) SAMPLE_RATE;
        // Fade in 350ms, fade out 550ms
        double env = 1.0;
        int fadeIn = SAMPLE_RATE * 35 / 100;
        int fadeOut = SAMPLE_RATE * 55 / 100;
        if (idx < fadeIn) env = idx / (double) fadeIn;
        else if (idx > totalSamples - fadeOut) env = Math.max(0.0, (totalSamples - idx) / (double) fadeOut);

        // Slow warm emerald chord swell
        double swell = 0.72 + 0.28 * Math.sin(2.0 * Math.PI * 0.12 * t);
        double pad = 0.42 * Math.sin(2.0 * Math.PI * 146.83 * t)
                + 0.28 * Math.sin(2.0 * Math.PI * 220.00 * t)
                + 0.18 * Math.sin(2.0 * Math.PI * 293.66 * t)
                + 0.12 * Math.sin(2.0 * Math.PI * 349.23 * t) * (0.5 + 0.5 * Math.sin(2.0 * Math.PI * 0.08 * t));

        // Soft bell chime at each shot transition
        double chime = 0.0;
        for (int start : shotStarts) {
            int dt = idx - start;
            if (dt >= 0 && dt < SAMPLE_RATE) {
                double ct = dt / (double) SAMPLE_RATE;
                double cEnv = Math.exp(-5.5 * ct) * Math.min(1.0, ct * 80.0);
                chime += cEnv * (0.55 * Math.sin(2.0 * Math.PI * 587.33 * ct)
                        + 0.25 * Math.sin(2.0 * Math.PI * 880.00 * ct));
            }
        }
        double val = (pad * swell * 0.45 + chime * 0.35) * env * gain;
        int pcm = (int) Math.round(val * 32767.0);
        if (pcm > 32767) pcm = 32767;
        else if (pcm < -32768) pcm = -32768;
        return (short) pcm;
    }

    private static void encodeAmbientCueBedToAac(String codecName,
                                                 int durationSec,
                                                 int[] shotStarts,
                                                 File outputM4a,
                                                 AtomicBoolean cancelled) throws Exception {
        int totalSamples = durationSec * SAMPLE_RATE;
        short[] chunk = new short[CHUNK_SAMPLES];
        encodeStreamingToAac(codecName, totalSamples, outputM4a, cancelled, (offset, len) -> {
            for (int i = 0; i < len; i++) {
                chunk[i] = ambientSample(offset + i, totalSamples, shotStarts, 0.72f);
            }
            return chunk;
        });
    }

    private static void encodePcmArrayToAac(String codecName,
                                            short[] pcm,
                                            int totalSamples,
                                            File outputM4a,
                                            AtomicBoolean cancelled) throws Exception {
        short[] chunk = new short[CHUNK_SAMPLES];
        encodeStreamingToAac(codecName, totalSamples, outputM4a, cancelled, (offset, len) -> {
            for (int i = 0; i < len; i++) {
                int idx = offset + i;
                chunk[i] = idx < pcm.length ? pcm[idx] : 0;
            }
            return chunk;
        });
    }

    private interface PcmProducer {
        short[] produce(int offsetSamples, int countSamples);
    }

    private static void encodeStreamingToAac(String codecName,
                                             int totalSamples,
                                             File outputM4a,
                                             AtomicBoolean cancelled,
                                             PcmProducer producer) throws Exception {
        MediaFormat fmt = MediaFormat.createAudioFormat(MIME_AAC, SAMPLE_RATE, CHANNEL_COUNT);
        fmt.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        fmt.setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE);
        fmt.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, CHUNK_SAMPLES * 4);

        MediaCodec codec = null;
        MediaMuxer muxer = null;
        boolean muxerStarted = false;
        boolean succeeded = false;
        int trackIdx = -1;
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

        try {
            codec = MediaCodec.createByCodecName(codecName);
            codec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            codec.start();
            muxer = new MediaMuxer(outputM4a.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);

            int samplesQueued = 0;
            boolean inDone = false;
            boolean outDone = false;

            while (!outDone) {
                if (cancelled != null && cancelled.get()) throw new IOException("AAC encode cancelled.");
                if (!inDone) {
                    int inIdx = codec.dequeueInputBuffer(TIMEOUT_US);
                    if (inIdx >= 0) {
                        if (samplesQueued >= totalSamples) {
                            codec.queueInputBuffer(inIdx, 0, 0,
                                    (samplesQueued * 1_000_000L) / SAMPLE_RATE,
                                    MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inDone = true;
                        } else {
                            ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                            if (inBuf == null) throw new IllegalStateException("Audio input buffer null.");
                            inBuf.clear();
                            int maxSamples = Math.min(CHUNK_SAMPLES, Math.min(totalSamples - samplesQueued, inBuf.remaining() / 2));
                            short[] data = producer.produce(samplesQueued, maxSamples);
                            inBuf.order(ByteOrder.LITTLE_ENDIAN);
                            for (int i = 0; i < maxSamples; i++) inBuf.putShort(data[i]);
                            long ptsUs = (samplesQueued * 1_000_000L) / SAMPLE_RATE;
                            codec.queueInputBuffer(inIdx, 0, maxSamples * 2, ptsUs, 0);
                            samplesQueued += maxSamples;
                        }
                    }
                }
                int outIdx = codec.dequeueOutputBuffer(info, TIMEOUT_US);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (muxerStarted) throw new IllegalStateException("Audio format changed twice.");
                    trackIdx = muxer.addTrack(codec.getOutputFormat());
                    muxer.start();
                    muxerStarted = true;
                } else if (outIdx >= 0) {
                    ByteBuffer enc = codec.getOutputBuffer(outIdx);
                    if (enc != null) {
                        if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) info.size = 0;
                        if (info.size > 0) {
                            if (!muxerStarted) throw new IllegalStateException("Audio muxer not started.");
                            enc.position(info.offset);
                            enc.limit(info.offset + info.size);
                            muxer.writeSampleData(trackIdx, enc, info);
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) outDone = true;
                }
            }
            if (muxerStarted) {
                muxer.stop();
                muxerStarted = false;
            }
            DampyMp4Encoder.verifyFtypBox(outputM4a);
            succeeded = true;
        } finally {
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
            if (!succeeded && outputM4a.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputM4a.delete();
            }
        }
    }
}
