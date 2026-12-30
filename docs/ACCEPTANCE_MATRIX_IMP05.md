# DAMPY History Studio — IMP05 Consolidated 78-Case Acceptance Matrix

Branch: `work/shorts-1080p-audio-imp05` (branched from frozen PR #32 checkpoint `cd77c7e04f9024636dfed489d658d0c766410259`).
Scope: **Design V3** (`50` cases) + **DAMPY Guide V3** (`12` cases) + **Research & Revenue V3** (`16` cases) = **78 cases**, upgraded with **genuine 1080×1920 H.264 + AAC-LC MP4 Shorts (`15/30/60s`)**, rights-cleared staged historical visuals, offline narration/ambient cue-bed audio, synchronized burned-in captions + `.SRT`/`.VTT`, premium cover-backed thumbnails, YouTube chapters/SEO separation, and low-RAM `720p` safe fallback.

> Status legend:
> - **Actual PASS** = executed against real production code in Node, Chromium, or Android 14 KVM emulator.
> - **SIMULATED / MOCK** = explicitly labeled local dry-run/mock with zero external API calls.
> - **PENDING** = requires physical Android hardware (biometric sensor, physical Gallery/speaker playback, real low-RAM phone), owner production signing key, official Windows/macOS Kindle Create, or live YouTube OAuth approval.

## Summary Counts (78 Total — Pre-CI Checkpoint)

| Category | Count | Notes |
|---|---|---|
| Local Actual PASS (Node / Security QA / SW) | 56+ | `test-sw.cjs` 17/17 (`v14-shorts-1080p-audio`, 36 entries), `security-qa.py` PASS, `v3-78-node-tests.cjs` 30/30 (`AC-01–12`, `RRI-01–16`, `MKT-01–02`), `hybrid.cjs` 22/22 + 5/5, `india-transition-tests.cjs` 16/16, `lab-backup.cjs` 7/7 |
| Pending CI Verification (Draft PR #33 Browser / KVM) | 13 | Includes `U13` / `M07` (`NativeSecurityAndMp4Test` 4/4 tests) and Playwright browser suites pending actual PR #33 workflow completion |
| SIMULATED / MOCK (Explicit Local Dry-Run) | 4 | `M17`, `M18`, `M19`, `M20` |
| PENDING (Hardware / Key / Desktop / OAuth Required) | 5 | `B10`, `M16`, `M22`, `R02`, `R03` |

## IMP05 Upgrades (Implemented — Awaiting Draft PR #33 CI Verification)
- **Full-HD `1080×1920` Shorts (`M07`, `M03`, `M08`):** `DampyMp4Encoder.java` upgraded from 720p silent demo to `1080×1920` (`9:16`) / `1920×1080` (`16:9`) `24 fps` H.264/AVC (`4.5 Mbps` for 1080p) supporting `15/30/60s` cuts, rights-cleared staged cover/plates with low-RAM `inSampleSize` decoding + `RGB_565` backgrounds + Ken Burns motion (`zoom-in`, `zoom-out`, `pan-left`, `pan-right`, `static`), synchronized safe-zone caption pills, source attribution line, and `[RECONSTRUCTION · AI/ART]` badge.
- **Audio & Narration (`M07`):** `DampyNarrationEngine.java` encodes genuine `audio/mp4a-latm` (`AAC-LC`, `44.1 kHz`, `96 kbps`, mono) muxed via lossless two-stage `MediaExtractor` → `MediaMuxer` remux. Supports authorized user audio, **strictly offline-only** Android `TextToSpeech` (`isNetworkConnectionRequired() == false`), or streaming warm documentary harmonic cue bed (`audioSource: "ambient-cue-bed"`, `narrationSynthesized: false` honestly reported when no offline TTS voice pack is installed on device/emulator).
- **Thumbnails, Captions & SEO (`M01`, `M05`, `M10`, `M14`):** Canvas `1080×1920` (`9:16`) and `1920×1080` (`16:9`) thumbnails composite the rights-cleared cover image when loaded, with cartographic motif + double antique-gold frame. `SEO_Copy.txt` and `seo.json` now include auto-generated **YouTube Chapters** timestamps kept strictly separate from Amazon KDP's 7 backend keyword slots.
- **Offline Operation & Low-RAM Safety:** Staged promo media lives strictly in app-private `cacheDir/dampy-mp4-media/` (`8 MiB` per asset, `24 MiB` total, path-sanitized `^[a-zA-Z0-9_-]{1,40}$`), cleaned on finish/cancel/`onDestroy`. `resolveSafeDimensions()` and `OutOfMemoryError` recovery automatically fall back to `720×1280` and report `lowRamFallback: true` + `fallbackReason` honestly.
- **KVM Test Suite (`NativeSecurityAndMp4Test` — 4 tests queued for Draft PR #33):** Preserves `nativeSecurityKeystoreAndLockout` & `nativeOverlayAndActivityBridge`, adds `nativeShorts1080pWithVisualsAudioAndPlayback` (`1080×1920`, `15s`, 2 distinct synthetic plates, `MediaExtractor` video/avc + audio/mp4a-latm tracks, `MediaMetadataRetriever` shot-transition frame diff, `MediaPlayer` prepare/track check, cancel cleanup), and `nativeLowRamFallbackProduces720pAv`.

## Unchanged Pending Items (Honest Boundaries)
- `B10`: Official Windows/macOS Kindle Create round-trip (`.kcb` remains backup-only).
- `M16`: Physical-phone hardware playback, speaker audio check, and Gallery/YouTube Shorts import check.
- `M22`: Live YouTube OAuth and channel upload (deliberately disabled; zero secrets).
- `R02`: Physical Android phone QA (biometric sensor prompt, offline TTS voice packs, real low-RAM memory pressure, 3 cold launches).
- `R03`: Owner-controlled production signing key (debug/disposable QA signing only).

See [ACCEPTANCE_MATRIX_IMP04.md](ACCEPTANCE_MATRIX_IMP04.md) for the complete item-by-item table of all 78 cases (`U01–U13`, `B01–B10`, `M01–M24`, `R01–R03`, `AC-01–AC-12`, `RRI-01–RRI-16`).
