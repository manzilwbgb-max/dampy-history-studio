# DAMPY offline sync — prototype

Moves a DAMPY workspace between a Windows PC (the studio in Edge or Chrome) and the Android app, or between any two devices, **with a file**: USB cable, Quick Share / Nearby Share, a memory card or a pen drive. No account, no cloud, no network.

**Status: prototype, not part of the Android release.** Nothing here is loaded by `index.html`, cached by `sw.js` or copied into the APK (`build.gradle` copies only `index.html`, the icons and `vendor/`).

## What it syncs
| Record | Source on the device |
|---|---|
| `plan/pkg`, `plan/sim`, `plan/checklist`, `plan/settings` | `localStorage` `dampy_kdp_studio_v1` |
| `sources/<id>` + `plan/sourceOrder` | research sources in the same key, one record each |
| `draft/manuscript`, `draft/references`, other text fields | editor draft: IndexedDB `dampy_publishing_draft` (PR #21) or `localStorage` `dampy_pub_inputs` (main) |
| `images/cover`, `images/aplus/<hash>` + `draft/aplusOrder` | cover and A+ images from the draft |
| `research/shortlist` | `dampy_launch_shortlist_v1` |
| `extra/<key>` | any other `dampy_*` key |

Interior plates and cover PDFs are not synced: the app keeps them only for the session.

## How it works
- Each device keeps a small journal (`dampy_sync_journal_v1`): for every record a SHA-256 of its value and a **version vector** (`{deviceId: counter}`), plus the last synced text of text records.
- **Create sync file** writes the records the other device may not have yet. The first file to a new device holds everything; later files hold only changes. Every file also lists the version of every record the sender has, so the receiver learns what not to send back.
- **Import** checks the file's checksum and every record's hash, shows a preview, and only then applies:
  - newer on the other device → replaced; older → kept; same content → nothing to do;
  - edited on both devices → paragraphs are merged three-way when the edits touch different paragraphs;
  - same paragraph edited on both → the newer edit is kept and the other is saved as a `conflict/...` record, so no text is ever thrown away.
- Deleting a research source on one device deletes it on the other.

## Try it (after this branch is merged or served)
1. On the PC, open `<your DAMPY site>/sync-prototype/` in the same browser you use for the studio (the page can only see work saved on the same address).
2. Tap **Create sync file** and copy the file to the phone.
3. Inside the Android app the page is not available yet (see "Next steps"). For a phone test, use the website in Chrome on Android at the same address.
4. On the other device, choose the file under **Receive changes**, read the preview, tap **Apply changes**, then reopen the studio.
5. Send changes back the same way, choosing the PC under **Send to** so the file holds only what changed.

## Tests
- Core (no dependencies): `node --test sync-prototype/test/sync.test.mjs` → 11 tests: first sync, delta files, clean paragraph merge, same-paragraph conflict with a copy kept, independent first drafts, deletions, repeated import, damaged and foreign files refused, an edit made after sending is never lost, three devices converge, merge edge cases.
- Two devices in a browser simulation (Windows with main's `localStorage` draft ↔ Android with PR #21's IndexedDB draft, images included): see the header of `test/two-devices.jsdom.cjs`.

## Limits of the prototype
- The sync file is **not encrypted**. It contains the manuscript and images, so treat it like the book itself and delete it after importing. Next step: optional passphrase encryption (AES-GCM through Web Crypto).
- Text merges work on paragraphs (blank-line separated). Two edits to the same paragraph always become a conflict copy.
- Applying writes the book plan and the draft in two steps; a storage error between them can leave a partial result. A release version should snapshot first and roll back.
- Conflict copies are stored as records but the studio does not show them yet.
- The newer-edit rule uses each device's clock.

## Next steps to integrate (each needs a decision)
1. Add a "Sync with another device" card to the studio (Home or Production) that uses these two files, and bundle them in the APK.
2. In the Android app, the export already works through the file-saving bridge; import works through the file picker.
3. Optional later: direct Wi-Fi transfer between PC and phone. That needs a local-network permission and a CSP/network-security change in the app, so it should be a separate, reviewed step.
