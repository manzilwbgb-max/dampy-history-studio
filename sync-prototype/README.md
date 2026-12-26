# DAMPY offline sync — prototype

Moves a DAMPY workspace between a Windows PC (the studio in Edge or Chrome) and the Android app, or between any two devices, **with an encrypted file**: USB cable, Quick Share / Nearby Share, a memory card or a pen drive. No account, no cloud, no network.

**Status: prototype, not part of the Android release.** Nothing here is loaded by `index.html`, cached by `sw.js` or copied into the APK (`build.gradle` copies only `index.html`, the icons and `vendor/`).

## Files
| File | What it does |
|---|---|
| `dampy-sync.js` | Records, version vectors, delta files, three-way paragraph merge, conflict copies. No DOM, no network. |
| `dampy-sync-seal.js` | Encryption with Web Crypto: passphrase files (PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM) and a non-extractable device key for data kept on the device. |
| `dampy-sync-transfer.js` | Transfers in verified chunks that resume after an interruption, and imports that finish after the app stops half way. |
| `adapter-browser.js` | Reads and writes the studio's own storage (main's `localStorage` draft or PR #21's IndexedDB draft) and the encrypted sync store. |
| `index.html` | Demo page: passphrase, create file, preview, apply, conflict copies. |

## What it syncs
| Record | Source on the device |
|---|---|
| `plan/pkg`, `plan/sim`, `plan/checklist`, `plan/settings` | `localStorage` `dampy_kdp_studio_v1` |
| `sources/<id>` + `plan/sourceOrder` | research sources in the same key, one record each |
| `draft/manuscript`, `draft/references`, other text fields | editor draft: IndexedDB `dampy_publishing_draft` (PR #21) or `localStorage` `dampy_pub_inputs` (main) |
| `images/cover`, `images/aplus/<hash>` + `draft/aplusOrder` | cover and A+ images from the draft |
| `research/shortlist` | `dampy_launch_shortlist_v1` |
| `conflict/<record>/<hash>` | versions that lost a conflict, kept encrypted in IndexedDB `dampy_sync_private` |
| `extra/<key>` | any other `dampy_*` key |

Interior plates and cover PDFs are not synced: the app keeps them only for the session.

## How it works
- **Encryption.** Every sync file is sealed with a passphrase typed on both devices (at least 10 characters; never stored). The header (format, version, key-derivation settings) is authenticated with the data, so a changed header, a changed byte, a cut-off copy or a wrong passphrase are all refused before anything is shown. On the device, the sync journal (which holds the last synced manuscript text), conflict copies, half-received transfers and a pending import are kept in IndexedDB `dampy_sync_private`, encrypted with a device key that page code cannot export. The first prototype's plain-text journal in `localStorage` is moved there and removed.
- **Version vectors.** For every record the journal keeps a SHA-256 of its value, a version vector (`{deviceId: counter}`) and, for text, the last synced text as a merge base. The first file to a new device holds everything; later files hold only changes, plus the versions of everything the sender has, so the receiver learns what not to send back.
- **Conflicts: both versions are kept.** Newer on the other device: replaced; older: kept; same content: nothing to do. Edited on both: paragraphs are merged three-way when the edits touch different paragraphs. Otherwise the newer edit is used and the other is saved as a conflict copy, on both devices, until the person removes it (the page lists them with **Save as file** and **Remove**). Equal clocks fall back to the device id, and copies are named after their content, so two devices that import each other's files at the same time choose the same winner and keep one copy, not two. An edit against a delete is never dropped.
- **Interrupted transfers.** A file sent in chunks (for a later Wi-Fi or USB channel) comes with a manifest of chunk hashes and a whole-file SHA-256. Each verified chunk is stored at once; after the app restarts only missing chunks are requested, stored chunks are checked again, and damaged or foreign chunks are refused.
- **Interrupted imports.** The workspace and the journal live in different storage, so an import first stores its complete result as a pending import (encrypted), then writes both, then clears it. If the app stops in between, the page finishes the same import the next time it opens. Writes are whole values, so repeating them is safe.

## Tests (all run in CI by `.github/workflows/sync-prototype-tests.yml`)
| Command | What it proves |
|---|---|
| `node --test sync-prototype/test/sync.test.mjs` | 11 tests: first sync, delta files, clean paragraph merge, same-paragraph conflict with a copy, independent first drafts, deletions, repeated import, damaged and foreign files refused, an edit made after sending is kept, three devices converge, merge edge cases. |
| `node --test sync-prototype/test/reconcile.test.mjs` | Offline reconciliation over 110 random edit histories on 2 and 3 devices, one-way and crossing exchanges, stale and repeated files: every device ends identical, no edit disappears unless a device that had it in front of it replaced it, no conflict copy is saved twice, and re-importing changes nothing. |
| `node --test sync-prototype/test/secure-transfer.test.mjs` | 9 tests: sealed file hides the text and opens with the passphrase; 600,000 iterations by default; wrong passphrase, changed byte, changed header, weaker settings and cut-off file refused; device-key data unreadable with another key or label, key not exportable; transfer cut off and resumed after a restart; chunk damaged in transit or in storage asked for again; foreign chunk refused; import stopped between its two writes completed on restart with the same result as an uninterrupted one; end to end PC to phone. |
| `npm ci --prefix sync-prototype/test && node sync-prototype/test/two-devices.jsdom.cjs` | The demo page on two simulated devices (Windows with main's draft and Android with PR #21's draft, images included): short passphrase refused, file and journal encrypted, wrong passphrase and half-copied file refused with nothing written, conflicting edits swapped at the same time, the app stopped half way through an import and completed on restart, both devices converge, both conflicting versions kept and listed. |

What these tests do not cover: a real Android phone, a real Windows browser, real USB or Quick Share copies, and storage that fills up during an import. They run in Node and jsdom with an in-memory IndexedDB.

## Limits of the prototype
- Encryption cannot protect against code running in the studio page itself, or against a weak passphrase. GCM cannot tell a wrong passphrase from a damaged file, so the message covers both.
- Text merges work on paragraphs (blank-line separated). Two edits to the same paragraph become a conflict copy.
- The newer-edit rule uses each device's clock; both versions are kept either way.
- The chunked transfer has no transport yet: the demo moves one file. The receiver is ready for a Wi-Fi or USB channel.
- An import computes its result from the storage read at preview time. If the studio is changed in another tab between preview and apply, that change is overwritten. A release version should re-read before applying.

## Next steps to integrate (each needs a decision)
1. Add a "Sync with another device" card to the studio and bundle these files in the APK.
2. In the Android app, export already works through the file-saving bridge; import works through the file picker.
3. Optional later: direct Wi-Fi transfer between PC and phone. That needs a local-network permission and a CSP/network-security change in the app, so it should be a separate, reviewed step.
