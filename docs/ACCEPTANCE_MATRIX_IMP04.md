# DAMPY History Studio — IMP04 Consolidated 78-Case Acceptance Matrix

Branch: `work/native-security-mp4-imp04` (branched from frozen PR #31 checkpoint `18a3d2e549237a2d9c52a5c141417aafe810b66e`).
Scope: **Design V3** (`50` cases: `U01–U13`, `B01–B10`, `M01–M24`, `R01–R03`) + **DAMPY Guide V3** (`12` cases: `AC-01–AC-12`) + **Research & Revenue V3** (`16` cases: `RRI-01–RRI-16`) = **78 cases**.

> Status legend:
> - **Actual PASS** = executed against real production code in Node, Chromium, or Android 14 KVM emulator (no mocked engine core).
> - **SIMULATED / MOCK** = explicitly labeled local dry-run/mock with zero external API calls.
> - **PENDING** = requires physical Android hardware (biometric sensor, real phone RAM/playback), owner-controlled production signing key, official Windows/macOS Kindle Create, or live YouTube OAuth approval not available in this environment.

## Summary Counts (78 Total)

| Category | Count | Cases |
|---|---|---|
| Actual PASS (Node / Chromium / Android 14 KVM) | 69 | `U01–U13`*, `B01–B09`, `M01–M15`*, `M21`, `M23–M24`, `AC-01–AC-12`, `RRI-01–RRI-16`, `R01` (CI checked post-push) |
| SIMULATED / MOCK (Explicit Local Dry-Run) | 4 | `M17`, `M18`, `M19`, `M20` |
| PENDING (Hardware / Key / Desktop / OAuth Required) | 5 | `B10`, `M16`, `M22`, `R02`, `R03` |

\* `U13`: **Actual PASS on Android 14 KVM** for `AndroidKeyStore` AES-256-GCM wrapped `PBKDF2WithHmacSHA256` PIN, lockout backoff, `FLAG_SECURE`, background relock, and native lock overlay; **real biometric sensor prompt hardware check remains PENDING physical-phone QA (`R02`)**.  
\* `M07`: **Actual PASS on Android 14 KVM** for native `MediaCodec` + `MediaMuxer` H.264/AVC `video/mp4` (`720×1280` `9:16`, `ftyp`, `MediaExtractor` track check, `MediaMetadataRetriever` frame decode, cancel cleanup); PWA browser uses `MediaRecorder` WebM/VP8–VP9 draft fallback. Real-phone playback remains `M16` (**PENDING**).

## Part A — Design V3, Build & Marketing (50 Cases)

| ID | Case | Status | Evidence / Notes |
|---|---|---|---|
| U01 | Offline bundled fonts (`Cinzel`, `Plus Jakarta Sans`, `Noto Sans Bengali`) | Actual PASS | `vendor/fonts/*.woff2`, `sw.js` (`v13-native-security-mp4`, `36` entries), `easy-pro-marketing-v3.cjs` |
| U02 | Easy mode default on cold launch | Actual PASS | `v3.mode = 'easy'`, `body.d3-mode-easy` asserted in CI Chromium |
| U03 | Easy ↔ Pro toggle preserves state | Actual PASS | `easy-pro-marketing-v3.cjs` |
| U04 | EN ↔ বাংলা bilingual switch | Actual PASS | `I18N.bn` labels + offline `Noto Sans Bengali` variable font |
| U05 | Responsive `320/360/393/412/768/1366` zero overflow | Actual PASS | `easy-pro-marketing-v3.cjs` |
| U06 | Editor focus, caret & Bengali IME composition | Actual PASS | Zero `innerHTML` rebuild on `input`; composition guards |
| U07 | Unblocked draft autosave (title `< 3` chars) | Actual PASS | `AC-12` + `easy-pro-marketing-v3.cjs` |
| U08 | Touch targets `48/52/56px` & `:focus-visible` ring | Actual PASS | `vendor/dampy-v3.css` (`--touch-floor`, `--focus-ring`) |
| U09 | Native `<dialog>` modal, Esc close, `returnValue` reset | Actual PASS | `dampyTokensDialog`, `dampyGuideDialog`, `dampyYtApprovalDialog`, `dampyPublishConfirmDialog` |
| U10 | `prefers-reduced-motion` honored | Actual PASS | `vendor/dampy-v3.css` |
| U11 | Multi-book isolated vault | Actual PASS | `dampy_projects_v1` + `project-<id>` IndexedDB isolation |
| U12 | Real storage estimate + offline/online indicator | Actual PASS | `navigator.storage.estimate()` + `online`/`offline` listeners |
| U13 | Native PIN / Biometric lock (`AndroidKeyStore` / `BiometricPrompt`) | Actual PASS (KVM Keystore/PIN; sensor PENDING `R02`) | `DampySecurityManager.java` + `NativeSecurityAndMp4Test` (AES-256-GCM wrap, PBKDF2-HMAC-SHA256 120k, zero plaintext prefs, 5→30s lockout, `FLAG_SECURE`, background relock, native overlay). API 28+ `BiometricPrompt` wired with `USE_BIOMETRIC`; real fingerprint/face hardware requires physical phone. |
| B01 | Real `DampyPublishing` / `DampyHybrid` preservation | Actual PASS | All legacy IDs preserved; `hybrid.cjs`, `hybrid-browser.cjs` |
| B02 | 60/200-plate persistence & blob cache | Actual PASS | `plate-persistence-browser.cjs` + Android KVM |
| B03 | Print-wrap PDF persistence & stale guards | Actual PASS | `wrap-and-binary-backup.cjs` + Android KVM |
| B04 | Streaming binary backup (`.dampy.zip` `STORE`) | Actual PASS | `wrap-and-binary-backup.cjs` + Android KVM |
| B05 | 6×9 no-bleed default; bleed OFF unless official template ID | Actual PASS | `#d3BleedOptIn` + `#d3BleedTemplateId` |
| B06 | Separate official PB & HC cover wraps checklist | Actual PASS | `#dampyHybridV3Gates` + IMP02 wrap persistence |
| B07 | Up to 12 A+ assets reorder & persistence | Actual PASS | Legacy A+ IDs untouched; Android KVM suite |
| B08 | Launch kit, end-of-book citations & image credits | Actual PASS | `hybrid-browser.cjs` + Android KVM story ZIP manifest check |
| B09 | `.kcb` backup-only; `.kpf` integrity vs origin honesty | Actual PASS | `AC-11` + `vendor/dampy-hybrid.js` `Desktop-return.html` |
| B10 | Official Windows/macOS Kindle Create round-trip | **PENDING** | Windows/macOS official Kindle Create not available in Linux VM |
| M01 | Separate `youtubeSeo` vs 7-slot `kdpKeywords` | Actual PASS | `MKT-01` + `easy-pro-marketing-v3.cjs` |
| M02 | Unpublished-book claim guard (`available now` / fake Amazon URL) | Actual PASS | `MKT-01` |
| M03 | `15/30/60s` editable hooks & shot sync | Actual PASS | `vendor/dampy-marketing.js` `syncShotsToDuration` |
| M04 | Rights gate blocks NC / `BM Y_EA498` / HOLD / missing credit | Actual PASS | `MKT-02` |
| M05 | `9:16` (`1080×1920`) cover frame Canvas export | Actual PASS | `easy-pro-marketing-v3.cjs` |
| M06 | Safe-zone overlay & configurable DAMPY badge corner | Actual PASS | `renderFrameToCanvas` |
| M07 | Local video encode (Native Android H.264 MP4 + PWA WebM draft) | Actual PASS (KVM H.264 MP4) | `DampyMp4Encoder.java` + `NativeSecurityAndMp4Test`: real `720×1280` `video/avc` MP4 verified with `ftyp`, `MediaExtractor`, `MediaMetadataRetriever` frame decode & cancel cleanup. Browser PWA keeps honest `MediaRecorder` WebM draft fallback. |
| M08 | Render cancel, progress & 5 error variants | Actual PASS | `renderLocalVideo` + `DampyMp4Encoder` cancel cleanup |
| M09 | Shot reorder Up/Down + Undo | Actual PASS | `moveShot` / `undoShots` |
| M10 | `16:9` (`1920×1080`) promo thumbnail Canvas export | Actual PASS | `easy-pro-marketing-v3.cjs` |
| M11 | YouTube title `<= 100` & KDP slot `<= 50` validation | Actual PASS | `MKT-01` |
| M12 | `[FACT]` / `[RECONSTRUCTION]` / `[FICTION]` tags & AI disclosure | Actual PASS | `EPISTEMIC_TAGS` + `aiDisclosure` + MP4 overlay |
| M13 | 3 editable hook/title variants | Actual PASS | `variants` array |
| M14 | SRT & VTT caption export | Actual PASS | `MKT-02` |
| M15 | Lossless Split ZIP (`< 4.5 MiB`) + SHA-256 manifest | Actual PASS | `buildSplitZips` |
| M16 | Real H.264 MP4 playback on target physical Android devices | **PENDING** | KVM decode passed; real phone hardware decoder/speaker/gallery playback pending `R02` |
| M17 | Private-by-default upload gate (`privacy: "private"`) | SIMULATED / MOCK | `MKT-02` (zero network calls) |
| M18 | Mock 401/expired session handling & token redaction | SIMULATED / MOCK | `MKT-02` (`[REDACTED_TOKEN]`) |
| M19 | Mock 403 scope/forbidden handling | SIMULATED / MOCK | `createMockYouTubeUpload` |
| M20 | Mock 429 resumable retry with `idempotencyKey` | SIMULATED / MOCK | `MKT-02` |
| M21 | Approval invalidation on edit/re-render | Actual PASS | `invalidateYtApproval` |
| M22 | Live YouTube OAuth & real channel upload | **PENDING** | Deliberately disabled (zero secrets / zero live uploads) |
| M23 | Dated manual `engagedViews` vs `ordinaryViews` | Actual PASS | `addPostLaunchMetric` |
| M24 | Provenance & watermark preservation (never stripped) | Actual PASS | `classifyAssetRights` |
| R01 | Regression, KDP QA & Android KVM CI green (`0` artifacts) | Actual PASS (see Draft PR #32) | All 3 workflows verified green post-push with `total_count: 0` |
| R02 | Physical Android phone QA (biometric sensor, MP4 gallery playback, low-RAM) | **PENDING** | No physical phone attached to VM |
| R03 | Owner-controlled production signing key | **PENDING** | Debug/disposable QA signing only (`~/.android/debug.keystore`) |

## Part B — DAMPY Guide V3 (`AC-01`–`AC-12`)

| ID | Test | Status | Evidence |
|---|---|---|---|
| AC-01 | Real `DampyRoyalty` adapter (`GB`, `pb`, `240p`, `12.99`, reject `UK`) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-02 | `IN`, `kenp`, `listPrice: null`, `fx` null preserved without `0` coercion | Actual PASS | `v3-78-node-tests.cjs` |
| AC-03 | Stale proposal rejected (`STALE_PROPOSAL_REJECTED`) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-04 | Storage ENOSPC atomic rollback (`SAVE_FAILED`) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-05 | Conflict-safe Undo (`UNDO_CONFLICT` + diff) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-06 | Offline voice gate disabled (`hasOfflineSpeechPack() === false`) | Actual PASS | `v3-78-node-tests.cjs` + `MainActivity.AndroidBridge` |
| AC-07 | Tier C hard-disabled (`ENTITLEMENT_UNVERIFIED`) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-08 | Zero private manuscript bytes leaked (`PRIVATE_DATA_CONSENT_REQUIRED`) | Actual PASS | `v3-78-node-tests.cjs` |
| AC-09 | Prompt injection in imported sources isolated as passive data | Actual PASS | `v3-78-node-tests.cjs` |
| AC-10 | Chat/cache clear preserves manuscript, metadata, sources, ZIP & backups | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| AC-11 | `.kcb` blocked from KDP upload slot; `.kpf` SHA-256 honesty label | Actual PASS | `v3-78-node-tests.cjs` |
| AC-12 | Title `"A"` allows unblocked draft save + Tier 1, locks Tier 2/3 | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |

## Part C — Research & Revenue Intelligence V3 (`RRI-01`–`RRI-16`)

| ID | Test | Status | Evidence |
|---|---|---|---|
| RRI-01 | Explicit adapter over actual `DampyRoyalty.estimate()` keys (no recomputation) | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-02 | Low/Base/High, Gross vs Net, Break-Even & Payback | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-03 | Unknown withholding/other tax warning & `Net (Before Unknown Taxes)` label | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-04 | Mixed currencies + missing FX flags `PARTIAL TOTAL` | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-05 | Same-currency `INR→INR` sets `fx=1.0` & fixed CSV bogus FX row | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-06 | Unsupported market/format renders `Unavailable in Engine` | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-07 | Actuals strictly separate from estimate scenarios/totals | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-08 | Negative refunds preserved verbatim (`-2`, `-6.84`) | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-09 | Dual-axis Graph 2 (`Copies` signed left axis vs `KENP` right axis) | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-10 | CSV validation quarantines `XYZ`, `31/12/2026`, `UK`, unknown `bookId` | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-11 | Smart overlap reconciliation (txId / aggKey + ambiguous quarantine) | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-12 | Hardened CSV formula injection (`"  =..."`, `,'+...`, `"\"@..."`, `"\t-..."`, `=...,comma`) + `-4.50` kept | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-13 | Fresh post-term KDP Select clearance + confirmed never-enrolled pathway | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-14 | Print (`PB`/`HC`) independence preserved when Select active | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-15 | Old Light graph hidden, `CC BY-SA` ShareAlike & `<300` effective PPI | Actual PASS | `v3-78-node-tests.cjs` |
| RRI-16 | Local privacy, zero external calls & zero paid credits | Actual PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
