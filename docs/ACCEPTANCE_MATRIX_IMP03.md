# DAMPY History Studio — IMP03 Consolidated 78-Case Acceptance Matrix

Branch: `work/easy-pro-marketing-v3` (branched from frozen PR #30 checkpoint `d2499565523c260d7423a697c0700bbb7946f03c`).
Scope: **Design V3** (`50` cases: `U01–U13`, `B01–B10`, `M01–M24`, `R01–R03`) + **DAMPY Guide V3** (`12` cases: `AC-01–AC-12`) + **Research & Revenue V3** (`16` cases: `RRI-01–RRI-16`) = **78 cases**.

> Status legend: `PASS` = executed against real code; `PASS (SIMULATED/MOCK)` = explicitly labeled local dry-run/mock, no external API; `PENDING` = requires hardware, owner signing key, official desktop Kindle Create, or live OAuth not present in this environment.

## Part A — Design V3, Build & Marketing (50 Cases)

| ID | Case | Status | Evidence / Notes |
|---|---|---|---|
| U01 | Offline bundled fonts (`Cinzel`, `Plus Jakarta Sans`, `Noto Sans Bengali`) | PASS (CI Chromium) | `vendor/fonts/*.woff2`, `vendor/dampy-fonts.css`, `test-sw.cjs`, `easy-pro-marketing-v3.cjs` |
| U02 | Easy mode default on cold launch | PASS (CI Chromium) | `v3.mode = 'easy'`, `body.d3-mode-easy` asserted |
| U03 | Easy ↔ Pro toggle preserves state | PASS (CI Chromium) | `easy-pro-marketing-v3.cjs` |
| U04 | EN ↔ বাংলা bilingual switch | PASS | `I18N.bn` labels + offline `Noto Sans Bengali` variable font |
| U05 | Responsive `320/360/393/412/768/1366` zero overflow | PASS (CI Chromium) | `easy-pro-marketing-v3.cjs` |
| U06 | Editor focus, caret & Bengali IME composition | PASS (CI Chromium) | Zero `innerHTML` rebuild on `input`; composition guards |
| U07 | Unblocked draft autosave (title `< 3` chars) | PASS | `AC-12` + `easy-pro-marketing-v3.cjs` |
| U08 | Touch targets `48/52/56px` & `:focus-visible` ring | PASS | `vendor/dampy-v3.css` (`--touch-floor`, `--focus-ring`) |
| U09 | Native `<dialog>` modal, Esc close, `returnValue` reset | PASS (CI Chromium) | `dampyTokensDialog`, `dampyGuideDialog`, `dampyYtApprovalDialog`, `dampyPublishConfirmDialog` |
| U10 | `prefers-reduced-motion` honored | PASS | `vendor/dampy-v3.css` |
| U11 | Multi-book isolated vault | PASS (CI Chromium) | `dampy_projects_v1` + `project-<id>` IndexedDB isolation |
| U12 | Real storage estimate + offline/online indicator | PASS | `navigator.storage.estimate()` + `online`/`offline` listeners |
| U13 | Native PIN / Biometric lock (Android Keystore / BiometricPrompt) | **PENDING** | Spec forbids JS-only UI hiding; requires native Android implementation & physical phone test |
| B01 | Real `DampyPublishing` / `DampyHybrid` preservation | PASS | All legacy IDs preserved; `hybrid.cjs`, `hybrid-browser.cjs` |
| B02 | 60/200-plate persistence & blob cache | PASS | `plate-persistence-browser.cjs` (CI) |
| B03 | Print-wrap PDF persistence & stale guards | PASS | `wrap-and-binary-backup.cjs` (CI, IMP02 preserved) |
| B04 | Streaming binary backup (`.dampy.zip` `STORE`) | PASS | `wrap-and-binary-backup.cjs` + Android KVM |
| B05 | 6×9 no-bleed default; bleed OFF unless official template ID | PASS | `#d3BleedOptIn` + `#d3BleedTemplateId` |
| B06 | Separate official PB & HC cover wraps checklist | PASS | `#dampyHybridV3Gates` + IMP02 wrap persistence |
| B07 | Up to 12 A+ assets reorder & persistence | PASS | Legacy A+ IDs untouched; Android KVM suite |
| B08 | Launch kit, end-of-book citations & image credits | PASS | `hybrid-browser.cjs` story ZIP manifest check |
| B09 | `.kcb` backup-only; `.kpf` integrity vs origin honesty | PASS | `AC-11` + `vendor/dampy-hybrid.js` `Desktop-return.html` |
| B10 | Official Windows/macOS Kindle Create round-trip | **PENDING** | Windows/macOS official Kindle Create not available in headless Linux VM |
| M01 | Separate `youtubeSeo` vs 7-slot `kdpKeywords` | PASS | `MKT-01` + `easy-pro-marketing-v3.cjs` |
| M02 | Unpublished-book claim guard (`available now` / fake Amazon URL) | PASS | `MKT-01` |
| M03 | `15/30/60s` editable hooks & shot sync | PASS | `vendor/dampy-marketing.js` `syncShotsToDuration` |
| M04 | Rights gate blocks NC / `BM Y_EA498` / HOLD / missing credit | PASS | `MKT-02` |
| M05 | `9:16` (`1080×1920`) cover frame Canvas export | PASS (CI Chromium) | `easy-pro-marketing-v3.cjs` |
| M06 | Safe-zone overlay & configurable DAMPY badge corner | PASS | `renderFrameToCanvas` |
| M07 | Local video encode (`captureStream` + `MediaRecorder`) | PASS (WEBM DRAFT / ENV-DEPENDENT) | Headless Chromium may expose VP8/VP9 WebM only; H.264 MP4 hardware encode on real Android phone is **PENDING** |
| M08 | Render cancel, progress & 5 error variants | PASS | `renderLocalVideo` (`rights`, `codec`, `storage`, `audio`, `interrupted`) |
| M09 | Shot reorder Up/Down + Undo | PASS | `moveShot` / `undoShots` |
| M10 | `16:9` (`1920×1080`) promo thumbnail Canvas export | PASS (CI Chromium) | `easy-pro-marketing-v3.cjs` |
| M11 | YouTube title `<= 100` & KDP slot `<= 50` validation | PASS | `MKT-01` |
| M12 | `[FACT]` / `[RECONSTRUCTION]` / `[FICTION]` tags & AI disclosure | PASS | `EPISTEMIC_TAGS` + `aiDisclosure` |
| M13 | 3 editable hook/title variants | PASS | `variants` array |
| M14 | SRT & VTT caption export | PASS | `MKT-02` |
| M15 | Lossless Split ZIP (`< 4.5 MiB`) + SHA-256 manifest | PASS | `buildSplitZips` |
| M16 | Real H.264 MP4 playback on target Android devices | **PENDING** | Requires real Android phone QA |
| M17 | Private-by-default upload gate (`privacy: "private"`) | PASS (SIMULATED/MOCK) | `MKT-02` |
| M18 | Mock 401/expired session handling & token redaction | PASS (SIMULATED/MOCK) | `MKT-02` (`[REDACTED_TOKEN]`) |
| M19 | Mock 403 scope/forbidden handling | PASS (SIMULATED/MOCK) | `createMockYouTubeUpload` |
| M20 | Mock 429 resumable retry with idempotencyKey | PASS (SIMULATED/MOCK) | `MKT-02` |
| M21 | Approval invalidation on edit/re-render | PASS | `invalidateYtApproval` |
| M22 | Live YouTube OAuth & real channel upload | **PENDING** | Deliberately disabled (zero secrets / zero live uploads) |
| M23 | Dated manual `engagedViews` vs `ordinaryViews` | PASS | `addPostLaunchMetric` |
| M24 | Provenance & watermark preservation (never stripped) | PASS | `classifyAssetRights` |
| R01 | Regression, KDP QA & Android KVM CI green (`0` artifacts) | IN PROGRESS (see PR #31) | Updated below after CI completes |
| R02 | Physical Android phone QA (normal + low-RAM cold restart) | **PENDING** | No physical phone attached to VM |
| R03 | Owner-controlled production signing key | **PENDING** | Debug/disposable QA signing only (`~/.android/debug.keystore`) |

## Part B — DAMPY Guide V3 (`AC-01`–`AC-12`)

| ID | Test | Status | Evidence |
|---|---|---|---|
| AC-01 | Real `DampyRoyalty` adapter (`GB`, `pb`, `240p`, `12.99`, reject `UK`) | PASS | `v3-78-node-tests.cjs` |
| AC-02 | `IN`, `kenp`, `listPrice: null`, `fx` null preserved without `0` coercion | PASS | `v3-78-node-tests.cjs` |
| AC-03 | Stale proposal rejected (`STALE_PROPOSAL_REJECTED`) | PASS | `v3-78-node-tests.cjs` |
| AC-04 | Storage ENOSPC atomic rollback (`SAVE_FAILED`) | PASS | `v3-78-node-tests.cjs` |
| AC-05 | Conflict-safe Undo (`UNDO_CONFLICT` + diff) | PASS | `v3-78-node-tests.cjs` |
| AC-06 | Offline voice gate disabled even with `webkitSpeechRecognition` | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| AC-07 | Tier C hard-disabled (`ENTITLEMENT_UNVERIFIED`) | PASS | `v3-78-node-tests.cjs` |
| AC-08 | Zero private manuscript bytes leaked (`PRIVATE_DATA_CONSENT_REQUIRED`) | PASS | `v3-78-node-tests.cjs` |
| AC-09 | Prompt injection in imported sources isolated as passive data | PASS | `v3-78-node-tests.cjs` |
| AC-10 | Chat/cache clear preserves manuscript, metadata, sources, ZIP & backups | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| AC-11 | `.kcb` blocked from KDP upload slot; `.kpf` SHA-256 honesty label | PASS | `v3-78-node-tests.cjs` |
| AC-12 | Title `"A"` allows unblocked draft save + Tier 1, locks Tier 2/3 | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |

## Part C — Research & Revenue Intelligence V3 (`RRI-01`–`RRI-16`)

| ID | Test | Status | Evidence |
|---|---|---|---|
| RRI-01 | Explicit adapter over actual `DampyRoyalty.estimate()` keys (no recomputation) | PASS | `v3-78-node-tests.cjs` |
| RRI-02 | Low/Base/High, Gross vs Net, Break-Even & Payback | PASS | `v3-78-node-tests.cjs` |
| RRI-03 | Unknown withholding/other tax warning & `Net (Before Unknown Taxes)` label | PASS | `v3-78-node-tests.cjs` |
| RRI-04 | Mixed currencies + missing FX flags `PARTIAL TOTAL` | PASS | `v3-78-node-tests.cjs` |
| RRI-05 | Same-currency `INR→INR` sets `fx=1.0` & fixed CSV bogus FX row | PASS | `v3-78-node-tests.cjs` |
| RRI-06 | Unsupported market/format renders `Unavailable in Engine` | PASS | `v3-78-node-tests.cjs` |
| RRI-07 | Actuals strictly separate from estimate scenarios/totals | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-08 | Negative refunds preserved verbatim (`-2`, `-6.84`) | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-09 | Dual-axis Graph 2 (`Copies` signed left axis vs `KENP` right axis) | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-10 | CSV validation quarantines `XYZ`, `31/12/2026`, `UK`, unknown `bookId` | PASS | `v3-78-node-tests.cjs` |
| RRI-11 | Smart overlap reconciliation (txId / aggKey + ambiguous quarantine) | PASS | `v3-78-node-tests.cjs` |
| RRI-12 | Hardened CSV formula injection (`"  =..."`, `,'+...`, `"\"@..."`, `"\t-..."`, `=...,comma`) + `-4.50` kept | PASS | `v3-78-node-tests.cjs` |
| RRI-13 | Fresh post-term KDP Select clearance + confirmed never-enrolled pathway | PASS | `v3-78-node-tests.cjs` |
| RRI-14 | Print (`PB`/`HC`) independence preserved when Select active | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
| RRI-15 | Old Light graph hidden, `CC BY-SA` ShareAlike & `<300` effective PPI | PASS | `v3-78-node-tests.cjs` |
| RRI-16 | Local privacy, zero external calls & zero paid credits | PASS | `v3-78-node-tests.cjs` + `easy-pro-marketing-v3.cjs` |
