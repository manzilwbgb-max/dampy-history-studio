#!/usr/bin/env bash
set -Eeuo pipefail
release="$1"
debug="$2"
tests="$3"
out=smoke-test
mkdir -p "$out"
capture_failure() {
  adb exec-out screencap -p > "$out/native-export-failure.png" || true
  adb shell uiautomator dump /sdcard/dampy-native-failure.xml >/dev/null 2>&1 || true
  adb pull /sdcard/dampy-native-failure.xml "$out/native-export-ui.xml" >/dev/null 2>&1 || true
  adb logcat -b crash -d > "$out/native-crash.txt" || true
  adb logcat -d -s DampyWeb:V AndroidRuntime:E chromium:V libc:F > "$out/native-export-logcat.txt" || true
}
trap capture_failure ERR
# This script runs only on the disposable CI emulator.
echo "=== SYNTHETIC ANDROID QA (NOT THE ATLAS OF BORROWED TIDES; NOT AMAZON PREVIEWER) ==="
adb shell svc wifi disable
adb shell svc data disable
adb shell cmd connectivity airplane-mode enable
test "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1
adb shell dumpsys webviewupdate > "$out/webview-provider.txt"
if [[ -n "${UPGRADE_BASE_APK:-}" ]]; then
  if [[ ! -f "${UPGRADE_BASE_APK}" ]]; then
    echo "FAIL: UPGRADE_BASE_APK is set but missing: ${UPGRADE_BASE_APK}" >&2
    exit 1
  fi
  if [[ -z "${UPGRADE_TARGET_APK:-}" || ! -f "${UPGRADE_TARGET_APK}" ]]; then
    echo "FAIL: UPGRADE_TARGET_APK must be set to an existing file when UPGRADE_BASE_APK is set." >&2
    exit 1
  fi
  echo "=== UPGRADE PATH CHECK ($UPGRADE_BASE_APK -> $UPGRADE_TARGET_APK via adb install -r; versionCode bump & launch only) ==="
  adb install "$UPGRADE_BASE_APK"
  base_vc="$(adb shell dumpsys package com.dampy.history | awk -F= '/versionCode=/{print $2; exit}' | awk '{print $1}' | tr -d '\r')"
  test -n "$base_vc"
  # Exercise the baseline APK (e.g., origin/main v4 emits DAMPY_DASHBOARD_READY) before upgrading.
  base_out="$out-upgrade-base"
  mkdir -p "$base_out"
  adb logcat -c
  adb shell am start -W -n com.dampy.history/.MainActivity > "$base_out/start.txt" 2>&1
  grep -Fxq 'Status: ok' <(tr -d '\r' < "$base_out/start.txt")
  base_ready=0
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$base_out/logcat.txt" 2>&1 || true
    if grep -Eq 'DAMPY_DASHBOARD_READY|DAMPY_LIBRARY_READY' "$base_out/logcat.txt"; then
      base_ready=1
      break
    fi
    sleep 1
  done
  if (( base_ready != 1 )); then
    base_pid="$(adb shell pidof com.dampy.history 2>/dev/null | tr -d '\r' || true)"
    if [[ ! "$base_pid" =~ ^[0-9]+([[:space:]][0-9]+)*$ ]]; then
      echo "FAIL: Upgrade baseline APK ($UPGRADE_BASE_APK) did not become ready or stay running." >&2
      exit 1
    fi
    echo "NOTICE: Upgrade baseline APK running (pid=$base_pid) without readiness log marker."
  fi
  SMOKE_OUT_DIR="$out-upgrade" UPGRADE_MODE=1 bash .github/scripts/smoke-test.sh "$UPGRADE_TARGET_APK"
  new_vc="$(adb shell dumpsys package com.dampy.history | awk -F= '/versionCode=/{print $2; exit}' | awk '{print $1}' | tr -d '\r')"
  echo "Upgrade versionCode: $base_vc -> $new_vc"
  test "$new_vc" -gt "$base_vc"
  adb uninstall com.dampy.history >/dev/null
fi
bash .github/scripts/smoke-test.sh "$release"

# The instrumentation APK targets the debug-signed build, not the production APK.
adb uninstall com.dampy.history >/dev/null
adb install "$debug"
adb install "$tests"
run_offline_phase() {
  local phase="$1" report="$out/$1-instrumentation.txt" log="$out/$1-logcat.txt"
  test "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1
  adb logcat -c
  adb shell am instrument -w -r -e dampyPhase "$phase" com.dampy.history.test/androidx.test.runner.AndroidJUnitRunner \
    | tr -d '\r' | tee "$report"
  grep -Eq 'OK \(1 test\)' "$report"
  adb logcat -d -s DampyWeb:V chromium:E libc:F > "$log"
  if grep -Eq 'DAMPY_RENDERER_GONE|DAMPY_UNCAUGHT_SCRIPT_ERROR|SIGTRAP' "$log"; then
    echo "WebView failed during $phase"
    return 1
  fi
}
if [[ -n "${UPGRADE_DATA_BASE_APK:-}" ]]; then
  # Draft carried across an update: the previous release (debug build, same runner key as this
  # debug build) saves a draft its own way, then this version is installed over it with adb install -r.
  test -f "$UPGRADE_DATA_BASE_APK"
  echo "=== UPGRADE DATA CHECK ($UPGRADE_DATA_BASE_APK -> $debug, same signer, adb install -r) ==="
  adb uninstall com.dampy.history >/dev/null
  adb install "$UPGRADE_DATA_BASE_APK"
  run_offline_phase upgrade-seed
  adb shell am force-stop com.dampy.history
  adb install -r "$debug"
  run_offline_phase upgrade-data-verify
  echo "PASS: A draft saved by the previous release opened intact after adb install -r, and moved to the new storage on save."
  adb uninstall com.dampy.history >/dev/null
  adb install "$debug"
fi
if [[ -n "${LEGACY_V110_APK:-}" ]]; then
  # DAMPY 1.1.0 (the public APKs' code, debug build with this runner's key so the test can drive it)
  # exports its work to Downloads; it is uninstalled, as it must be on a phone, and this version
  # restores both files through Android's picker.
  test -f "$LEGACY_V110_APK"
  echo "=== DAMPY 1.1.0 RESTORE CHECK ($LEGACY_V110_APK exports, uninstall, $debug restores) ==="
  adb shell rm -f /sdcard/Download/dampy-v110-qa.zip /sdcard/Download/dampy-v110-qa-spec.json
  adb uninstall com.dampy.history >/dev/null
  adb install "$LEGACY_V110_APK"
  run_offline_phase legacy-export
  adb uninstall com.dampy.history >/dev/null
  adb install "$debug"
  run_offline_phase legacy-restore
  echo "PASS: Work exported by DAMPY 1.1.0 was restored after uninstalling it: manuscript, A+ copy and images, target, hardcover size and plan."
  adb uninstall com.dampy.history >/dev/null
  adb install "$debug"
fi
run_offline_phase native-export
adb shell input keyevent KEYCODE_HOME
sleep 2
adb shell am force-stop com.dampy.history
run_offline_phase aplus-save
adb shell input keyevent KEYCODE_HOME
sleep 3
adb shell am force-stop com.dampy.history
run_offline_phase aplus-reopen
adb shell am force-stop com.dampy.history
run_offline_phase reopen
if [[ "${RUN_UPLOAD_PICKER_PHASE:-0}" == "1" ]]; then
  adb shell am force-stop com.dampy.history
  run_offline_phase upload-picker
else
  echo "NOTICE: RUN_UPLOAD_PICKER_PHASE is not set to 1; real onShowFileChooser DocumentsUI upload-picker test was not run."
fi
# Regression phases for verified defects (D1 autosave, V2 full storage, D3 damaged saved edition).
adb shell am force-stop com.dampy.history
run_offline_phase autosave-edit
adb shell am force-stop com.dampy.history
run_offline_phase autosave-reopen
adb shell am force-stop com.dampy.history
run_offline_phase storage-full
adb shell am force-stop com.dampy.history
run_offline_phase corrupt-save-arm
adb shell am force-stop com.dampy.history
run_offline_phase corrupt-save-check
grep -h 'storage-full' "$out/storage-full-instrumentation.txt" "$out/storage-full-logcat.txt" 2>/dev/null | head -n 3 || true
echo "PASS: Unsaved typing survived backgrounding, full storage was reported, and a damaged saved edition did not lock the library."
if [[ "${UPGRADE_VERIFY_PHASE:-0}" == "1" ]]; then
  echo "NOTICE: UPGRADE_VERIFY_PHASE expects a pre-populated same-signer dampy-reader install prior to adb install -r (distinct from the origin/main v4 -> v6 release-upgrade install/launch test)."
  adb shell am force-stop com.dampy.history
  run_offline_phase upgrade-verify
else
  echo "NOTICE: UPGRADE_VERIFY_PHASE is not set to 1; same-signer dampy-reader upgrade-verify phase was not run (distinct from the v4 -> v6 release-upgrade install/launch test)."
fi
echo "PASS: Offline editor, reader and story ZIP survived a process restart."
for name in dampy-cold-copy.zip dampy-cold-copy.epub dampy-cold-copy.pdf dampy-offline-qa.zip dampy-offline-qa.epub dampy-offline-qa.pdf "dampy-android-offline-copy.zip" dampy-android-export-qa.epub dampy-android-export-qa-6x9-no-bleed-interior.pdf dampy-android-export-qa-kdp-review.zip dampy-native-stream-fixture.zip; do
  remote="$(adb shell find /sdcard/Download /sdcard/Documents -type f -name "$name" 2>/dev/null | tr -d '\r' | head -n 1 || true)"
  test -n "$remote" || { echo "DocumentsUI did not persist $name in shared storage"; adb shell ls -la /sdcard/Download /sdcard/Documents || true; capture_failure; exit 1; }
  adb pull "$remote" "$out/$name"
done
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile
from io import BytesIO
import hashlib,json,re
base=Path("smoke-test")
with ZipFile(base/"dampy-offline-qa.zip") as sample:
    assert sample.testzip() is None
    assert sample.read("01_KINDLE/Book.epub") == (base/"dampy-offline-qa.epub").read_bytes()
    assert sample.read("02_PAPERBACK/Interior_6x9_No_Bleed.pdf") == (base/"dampy-offline-qa.pdf").read_bytes()
    assert (base/"dampy-offline-qa.pdf").read_bytes().startswith(b"%PDF-")
    with ZipFile(base/"dampy-offline-qa.epub") as epub:
        assert epub.testzip() is None
        assert b"The beacon" in epub.read("OEBPS/chapter02.xhtml")
print("PASS: Offline library persisted matching ZIP, EPUB and PDF in airplane mode.")
with ZipFile(base/"dampy-android-export-qa.epub") as z:
    assert z.testzip() is None
    assert z.read("mimetype") == b"application/epub+zip"
    assert b"Native Save" in z.read("OEBPS/nav.xhtml")
    assert any(b"https://example.org/qa" in z.read(n) for n in z.namelist() if n.endswith(".xhtml"))
pdf=(base/"dampy-android-export-qa-6x9-no-bleed-interior.pdf").read_bytes()
assert pdf.startswith(b"%PDF-") and pdf.rstrip().endswith(b"%%EOF")
assert re.search(rb"/MediaBox\s*\[\s*0\s+0\s+432\s+648\s*\]",pdf)
assert b"/FontFile2" in pdf
print("PASS: Both Android document-picker saves persisted complete EPUB and 6 x 9 embedded-font PDF files.")
bundle=base/"dampy-android-export-qa-kdp-review.zip"
for copy in ("dampy-android-offline-copy.zip", "dampy-cold-copy.zip"):
    assert bundle.read_bytes() == (base/copy).read_bytes(), f"Saved review ZIP changed in {copy}"
assert bundle.stat().st_size>384*1024,"Native bundle must exercise multiple bridge chunks"
with ZipFile(bundle) as review:
    assert review.testzip() is None
    assert len(review.namelist())==len(set(review.namelist()))
    assert review.read("01_KINDLE/Book.epub")==(base/"dampy-cold-copy.epub").read_bytes()
    assert review.read("02_PAPERBACK/Interior_6x9_No_Bleed.pdf")==(base/"dampy-cold-copy.pdf").read_bytes()
    assert b"Android bundle 6" in review.read("06_EDITORIAL_SOURCE/Master_Manuscript.txt")
    assert b"https://example.org/native-fixture/5" in review.read("06_EDITORIAL_SOURCE/Chapter_Sources.txt")
    status=json.loads(review.read("PACKAGE_REVIEW.json"))
    assert status["status"]=="FILES_ASSEMBLED_MANUAL_KDP_REVIEW_REQUIRED" and status["amazonSubmitted"] is False
    assert status["print"]["plates"]==60 and status["kindle"]["plates"]==60
    assert status["print"]["trim"]=="6x9" and status["print"]["bleed"] is False
    manifest_name="00_START_HERE/FILE_MANIFEST.json"
    manifest=json.loads(review.read(manifest_name))
    assert manifest["schema"]=="DAMPY_STORY_REVIEW_V1" and manifest["sharedPlateCount"]==60
    assert {x["path"] for x in manifest["entries"]}==set(review.namelist())-{manifest_name}
    for entry in manifest["entries"]:
        raw=review.read(entry["path"])
        assert len(raw)==entry["bytes"] and hashlib.sha256(raw).hexdigest()==entry["sha256"]
    metadata=json.loads(review.read("05_METADATA/Book_Metadata.json"))
    assert review.read("05_METADATA/KDP_Description.html").decode()==metadata["descriptionHtml"]
    assert b"KU eligible" in review.read("07_LAUNCH/Market_and_KU_Scenarios.csv")
    assert len(json.loads(review.read("05_METADATA/Bibliography.json")))>=6
    assert len(json.loads(review.read("05_METADATA/Illustration_Credits.json")))==60
    assert review.read("04_A_PLUS/Copy.txt")==b"Synthetic A+ editorial layout."
    specs=json.loads(review.read("04_A_PLUS/Image_Specs_and_Alt_Text.json"))
    assert len(specs)==12
    images={name for name in review.namelist() if name.startswith("04_A_PLUS/") and name.endswith(".jpg")}
    assert len(images)==12 and images=={"04_A_PLUS/"+a["file"] for a in specs}
    hashes=set()
    for i,a in enumerate(specs):
        assert a["alt"]==f"Synthetic illustration {i}"
        assert a["module"]==1+i//3 and a["width"]==980 and a["height"]==720
        img=review.read("04_A_PLUS/"+a["file"])
        assert len(img)==a["bytes"] and len(img)<2000000 and img.startswith(b"\xff\xd8")
        hashes.add(hashlib.sha256(img).digest())
    assert len(hashes)==12, "A+ export duplicated artwork"
    print("PASS: All 12 restored images, alt text, module order and copy are in the complete story ZIP.")
    for edition in ("02_PAPERBACK","03_HARDCOVER"):
        interior=review.read(edition+"/Interior_6x9_No_Bleed.pdf")
        assert interior.startswith(b"%PDF-") and b"/FontFile2" in interior
        assert review.read(edition+"/Cover_Full_Wrap.pdf").startswith(b"%PDF-")
        (base/f"android-{edition.lower()}-interior.pdf").write_bytes(interior)
    with ZipFile(BytesIO(review.read("01_KINDLE/Book.epub"))) as epub:
        assert epub.testzip() is None
        assert epub.read("OEBPS/cover.jpg")==review.read("01_KINDLE/Front_Cover.jpg")
        assert len([n for n in epub.namelist() if n.startswith("OEBPS/images/plate-")])==60
print(f"PASS: Native Android multi-chunk review ZIP persisted intact ({bundle.stat().st_size} bytes).")
with ZipFile(base/"dampy-native-stream-fixture.zip") as streamed:
    assert streamed.testzip() is None
    actual=streamed.read("fixture.bin")
    expected=bytes((i*31+7)&255 for i in range(256))*(16*1024*1024//256)
    assert len(actual)==len(expected) and hashlib.sha256(actual).digest()==hashlib.sha256(expected).digest()
print("PASS: Android persisted the exact 16 MiB streaming payload.")
PY

echo "=== OPTIONAL EXTERNAL VALIDATION OF ANDROID-SAVED SYNTHETIC OUTPUTS ==="
epubs=("$out/dampy-android-export-qa.epub" "$out/dampy-cold-copy.epub")
pdfs=("$out/dampy-android-export-qa-6x9-no-bleed-interior.pdf" "$out/dampy-cold-copy.pdf" "$out/android-02_paperback-interior.pdf" "$out/android-03_hardcover-interior.pdf")
if command -v epubcheck >/dev/null 2>&1; then
  for epub in "${epubs[@]}"; do epubcheck --failonwarnings "$epub"; done
  echo "PASS: epubcheck validated Android-saved synthetic EPUBs."
elif [[ -n "${EPUBCHECK_JAR:-}" && -f "${EPUBCHECK_JAR}" ]]; then
  for epub in "${epubs[@]}"; do java -jar "$EPUBCHECK_JAR" --failonwarnings "$epub"; done
  echo "PASS: EPUBCHECK_JAR validated Android-saved synthetic EPUBs."
else
  echo "NOTICE: epubcheck not installed (and EPUBCHECK_JAR not set); skipping EPUBCheck on Android-saved EPUBs."
fi
if command -v qpdf >/dev/null 2>&1; then
  for pdf in "${pdfs[@]}"; do
    qpdf_rc=0
    qpdf_out="$(qpdf --check "$pdf" 2>&1)" || qpdf_rc=$?
    if (( qpdf_rc == 0 )); then
      printf '%s\n' "$qpdf_out"
    elif (( qpdf_rc == 3 )); then
      echo "WARNING: qpdf reported warnings (rc=3) for $pdf:" >&2
      printf '%s\n' "$qpdf_out" >&2
    else
      echo "FAIL: qpdf check failed (rc=$qpdf_rc) for $pdf:" >&2
      printf '%s\n' "$qpdf_out" >&2
      exit "$qpdf_rc"
    fi
  done
  echo "PASS: qpdf validated Android-saved synthetic PDFs."
else
  echo "NOTICE: qpdf not installed; skipping qpdf integrity checks on Android-saved PDFs."
fi
if command -v pdffonts >/dev/null 2>&1; then
  for pdf in "${pdfs[@]}"; do
    font_table="$(pdffonts "$pdf")"
    printf '%s\n' "$font_table"
    awk '
      NR==1 {
        if (match($0, /(^|[[:space:]])emb([[:space:]]|$)/)) {
          emb_pos = RSTART + (substr($0, RSTART, 1) ~ /[[:space:]]/ ? 1 : 0)
        }
        next
      }
      NR==2 {
        if (emb_pos > 0 && substr($0, emb_pos, 3) == "---") {
          use_col = 1
        }
        next
      }
      NF>0 {
        found = 1
        emb = ""
        if (use_col && length($0) >= emb_pos + 2) {
          left_ok = (emb_pos == 1 || substr($0, emb_pos - 1, 1) ~ /[[:space:]]/)
          right_ok = (length($0) == emb_pos + 2 || substr($0, emb_pos + 3, 1) ~ /[[:space:]]/)
          if (left_ok && right_ok) {
            emb = substr($0, emb_pos, 3)
            gsub(/[[:space:]]+/, "", emb)
          }
        }
        if (emb != "yes" && emb != "no") {
          if (NF < 5) exit 2
          emb = $(NF - 4)
        }
        if (emb != "yes") exit 2
      }
      END { if (!found) exit 3 }
    ' <<< "$font_table" || {
      echo "FAIL: Unembedded or missing fonts detected in $pdf" >&2
      exit 1
    }
  done
  echo "PASS: pdffonts confirmed embedded fonts in Android-saved synthetic PDFs."
else
  echo "NOTICE: pdffonts not installed; skipping pdffonts verification on Android-saved PDFs."
fi
echo "=== COMPLETE: SYNTHETIC ANDROID QA (REAL ATLAS & AMAZON PREVIEWER REMAIN SEPARATE) ==="
