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
  echo "PASS: Upgrade v4 -> v6 installed and launched (versionCode $base_vc -> $new_vc)."
  adb uninstall com.dampy.history >/dev/null
fi
if adb shell pm list packages com.dampy.history | tr -d '\r' | grep -Fxq "package:com.dampy.history"; then
  adb uninstall com.dampy.history >/dev/null
fi
test -z "$(adb shell pm list packages com.dampy.history | tr -d '\r')"
echo "=== CLEAN INSTALL CHECK (com.dampy.history absent before fresh install) ==="
bash .github/scripts/smoke-test.sh "$release"
echo "PASS: Clean install launched fresh library (DAMPY_LIBRARY_READY) and editor with zero pre-existing state."

# The instrumentation APK targets the debug-signed build, not the production APK.
adb uninstall com.dampy.history >/dev/null
adb install "$debug"
adb install "$tests"
run_offline_phase() {
  local phase="$1" report="$out/$1-instrumentation.txt" log="$out/$1-logcat.txt"
  shift
  local apm wifi_on data_on
  apm="$(adb shell settings get global airplane_mode_on | tr -d '\r')"
  test "$apm" = 1
  wifi_on="$(adb shell settings get global wifi_on 2>/dev/null | tr -d '\r' || echo unknown)"
  data_on="$(adb shell settings get global mobile_data 2>/dev/null | tr -d '\r' || echo unknown)"
  echo "OFFLINE CHECK [$phase]: airplane_mode_on=$apm wifi_on=$wifi_on mobile_data=$data_on"
  adb logcat -c
  adb shell am instrument -w -r -e dampyPhase "$phase" "$@" com.dampy.history.test/androidx.test.runner.AndroidJUnitRunner \
    | tr -d '\r' | tee "$report"
  grep -Eq 'OK \(1 test\)' "$report"
  adb logcat -d -s DampyWeb:V chromium:E libc:F DampyQA:I > "$log"
  if grep -Eq 'DAMPY_RENDERER_GONE|DAMPY_UNCAUGHT_SCRIPT_ERROR|SIGTRAP' "$log"; then
    echo "WebView failed during $phase"
    return 1
  fi
  grep 'DampyQA' "$log" || true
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
echo "PASS: Offline airplane-mode cold reopen verified explicit Save inputs draft persistence (manuscript, references, description, keywords, A+ copy, cover, 12 A+ images, plateTarget=48, pageCount=140, interior=cream, hcWidth=13.800, hcHeight=10.400)."
adb shell am force-stop com.dampy.history
run_offline_phase reopen
echo "PASS: Offline airplane-mode cold reopen verified saved book ZIP, reader, offline re-exports, and explicit draft persistence across second restart."
if [[ "${RUN_UPLOAD_PICKER_PHASE:-0}" == "1" ]]; then
  picker_name="dampy-qa-picker.jpg"
  picker_local="$out/$picker_name"
  python3 - "$picker_local" <<'PY'
import base64, hashlib, sys
from io import BytesIO
from pathlib import Path

FALLBACK_JPEG_B64 = """
/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEP
ERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4e
Hh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAB4AKADASIA
AhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQA
AAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3
ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWm
p6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEA
AwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSEx
BhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElK
U1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3
uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwWiii
vWPnwooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA774RfDn/hP/wC1P+Jz
/Zv2Dyv+Xbzd+/f/ALa4xs9+td9/wzn/ANTj/wCUz/7bR+yL/wAzP/26f+1q97r4zNs2xeHxc6dO
dkrdF2XkfVZbluGrYaM5xu3fq+78zwT/AIZz/wCpx/8AKZ/9to/4Zz/6nH/ymf8A22ve6K87+3cf
/wA/PwX+R3f2Pg/5Pxf+Z4J/wzn/ANTj/wCUz/7bR/wzn/1OP/lM/wDtte90Uf27j/8An5+C/wAg
/sfB/wAn4v8AzPBP+Gc/+px/8pn/ANto/wCGc/8Aqcf/ACmf/ba97oo/t3H/APPz8F/kH9j4P+T8
X/meCf8ADOf/AFOP/lM/+20f8M5/9Tj/AOUz/wC2173RR/buP/5+fgv8g/sfB/yfi/8AM8E/4Zz/
AOpx/wDKZ/8AbaP+Gc/+px/8pn/22ve6KP7dx/8Az8/Bf5B/Y+D/AJPxf+Z4J/wzn/1OP/lM/wDt
tH/DOf8A1OP/AJTP/tte90Uf27j/APn5+C/yD+x8H/J+L/zPBP8AhnP/AKnH/wApn/22uQ+K3wo/
4QXw7b6v/b/9oeddrbeV9j8rGUdt2d7f3MYx3r6qryL9qz/knlh/2Fo//RM1duXZxjK2KhTnO6b7
L/I5cdleFpYec4Rs0u7/AMz5looor7c+RCiiigD3z9kX/mZ/+3T/ANrV73Xgn7Iv/Mz/APbp/wC1
q97r87z3/f6ny/JH3GT/AO5w+f5sKKKK8g9MKKKKACiiigAooooAKKKKACiiigAryL9qz/knlh/2
Fo//AETNXrteRftWf8k8sP8AsLR/+iZq9HKf99p+pw5n/uk/Q+ZaKKK/Sj4IKKKKAPfP2Rf+Zn/7
dP8A2tXvdeCfsi/8zP8A9un/ALWr3uvzvPf9/qfL8kfcZP8A7nD5/mwoooryD0wooooAKKKKACii
igAooooAKKKKACvIv2rP+SeWH/YWj/8ARM1eu15F+1Z/yTyw/wCwtH/6Jmr0cp/32n6nDmf+6T9D
5looor9KPggooooA98/ZF/5mf/t0/wDa1e914J+yL/zM/wD26f8Atave6/O89/3+p8vyR9xk/wDu
cPn+bCiiivIPTCiiigAooooAKKKKACiiigAooooAK8i/as/5J5Yf9haP/wBEzV67XkX7Vn/JPLD/
ALC0f/omavRyn/fafqcOZ/7pP0PmWiiiv0o+CCiiigD3z9kX/mZ/+3T/ANrV73Xgn7Iv/Mz/APbp
/wC1q97r87z3/f6ny/JH3GT/AO5w+f5sKKKK8g9MKKKKACiiigAooooAKKKKACiiigAryL9qz/kn
lh/2Fo//AETNXrteRftWf8k8sP8AsLR/+iZq9HKf99p+pw5n/uk/Q+ZaKKK/Sj4IKKKKAPTfgX8Q
NG8C/wBs/wBr21/P9u8jyvssaNjZ5mc7mX++Ome9em/8NA+Df+gZr/8A34h/+O18y0V5WJybC4mq
6tRO78/kelh81xFCmqcGrLyPpr/hoHwb/wBAzX/+/EP/AMdo/wCGgfBv/QM1/wD78Q//AB2vmWis
P9XcF2f3mv8AbmL7r7j6a/4aB8G/9AzX/wDvxD/8do/4aB8G/wDQM1//AL8Q/wDx2vmWij/V3Bdn
94f25i+6+4+mv+GgfBv/AEDNf/78Q/8Ax2j/AIaB8G/9AzX/APvxD/8AHa+ZaKP9XcF2f3h/bmL7
r7j6a/4aB8G/9AzX/wDvxD/8do/4aB8G/wDQM1//AL8Q/wDx2vmWij/V3Bdn94f25i+6+4+mv+Gg
fBv/AEDNf/78Q/8Ax2j/AIaB8G/9AzX/APvxD/8AHa+ZaKP9XcF2f3h/bmL7r7j6a/4aB8G/9AzX
/wDvxD/8do/4aB8G/wDQM1//AL8Q/wDx2vmWij/V3Bdn94f25i+6+4+mv+GgfBv/AEDNf/78Q/8A
x2uG+NfxR0Dxt4VttK0qz1OGeK+S4ZrmNFUqEkXA2uxzlx29a8eorWhkmFoVFUgndeZnWzfE1oOE
mrPyCiiivXPMCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD//2Q==
"""

out = Path(sys.argv[1])
try:
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (160, 120), (24, 62, 78))
    ImageDraw.Draw(img).rectangle((20, 20, 140, 100), fill=(244, 202, 130))
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=85, subsampling=2)
    raw = buf.getvalue()
    source = "PIL"
except Exception:
    raw = base64.b64decode(FALLBACK_JPEG_B64)
    source = "base64-fallback"

assert raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"), "Invalid synthetic JPEG bytes"
out.write_bytes(raw)
print(f"Prepared synthetic picker JPEG ({source}, {len(raw)} bytes, sha256={hashlib.sha256(raw).hexdigest()})")
PY
  picker_sha256="$(sha256sum "$picker_local" | awk '{print $1}')"
  adb shell rm -f "/sdcard/Download/$picker_name" "/sdcard/Pictures/$picker_name" >/dev/null 2>&1 || true
  adb push "$picker_local" "/sdcard/Download/$picker_name"
  adb push "$picker_local" "/sdcard/Pictures/$picker_name"
  for picker_remote in "/storage/emulated/0/Download/$picker_name" "/storage/emulated/0/Pictures/$picker_name"; do
    adb shell content call --uri content://media --method scan_file --arg "$picker_remote" >/dev/null 2>&1 || true
    adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$picker_remote" >/dev/null 2>&1 || true
  done
  media_indexed=0
  for ((i=0; i<15; i++)); do
    media_rows="$(adb shell content query --uri content://media/external/images/media --projection '_id:_display_name:relative_path:mime_type:width:height' 2>/dev/null | tr -d '\r' || true)"
    if grep -q "$picker_name" <<< "$media_rows"; then
      echo "MediaStore indexed $picker_name:"
      grep "$picker_name" <<< "$media_rows"
      media_indexed=1
      break
    fi
    sleep 1
  done
  if (( media_indexed != 1 )); then
    echo "NOTICE: MediaStore query did not yet list $picker_name; DocumentsUI Downloads copy remains available."
  fi
  adb shell am force-stop com.dampy.history
  run_offline_phase upload-picker -e dampyPickerFile "$picker_name" -e dampyPickerSha256 "$picker_sha256"
  adb shell rm -f "/sdcard/Download/$picker_name" "/sdcard/Pictures/$picker_name" >/dev/null 2>&1 || true
  echo "PASS: Real onShowFileChooser picker cancel guard and real image selection verified."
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
# The full-storage phase can leave its 5 MB filler behind: the app is stopped before the removal is on disk.
# These checks need an app that can save, so they start from cleared app data.
adb shell pm clear com.dampy.history
run_offline_phase picked-files
adb shell am force-stop com.dampy.history
run_offline_phase picked-files-reopen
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
