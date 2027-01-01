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
  local rc=0
  local class_args=()
  if [[ " $* " != *" -e class "* ]]; then
    class_args=(-e class com.dampy.history.NativeExportTest)
  fi
  timeout --foreground 300 adb shell am instrument -w -r -e dampyPhase "$phase" "${class_args[@]}" "$@" com.dampy.history.test/androidx.test.runner.AndroidJUnitRunner \
    | tr -d '\r' | tee "$report" || rc=$?
  adb logcat -d -s DampyWeb:V AndroidRuntime:E chromium:E libc:F DampyQA:I > "$log" || true
  if (( rc == 124 )); then
    echo "FAIL: instrumentation phase [$phase] timed out after 300s" >&2
  fi
  if ! grep -Eq 'OK \(1 test\)' "$report"; then
    echo "=== FAILURE LOGCAT [$phase] (rc=$rc) ==="
    cat "$log" || true
    echo "=== CRASH BUFFER [$phase] ==="
    adb logcat -b crash -d || true
    if (( rc == 0 )); then rc=1; fi
    return "$rc"
  fi
  if grep -Eq 'DAMPY_RENDERER_GONE|DAMPY_UNCAUGHT_SCRIPT_ERROR|SIGTRAP' "$log"; then
    echo "WebView failed during $phase"
    cat "$log" || true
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
  if [[ -n "${LEGACY_FIXTURES_TEST_APK:-}" && -f "${LEGACY_FIXTURES_TEST_APK}" ]]; then
    adb install -r "$LEGACY_FIXTURES_TEST_APK"
    run_offline_phase upgrade-seed -e class com.dampy.history.LegacyFixtureTest
    adb install -r "$tests"
  else
    run_offline_phase upgrade-seed
  fi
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
  if [[ -n "${LEGACY_FIXTURES_TEST_APK:-}" && -f "${LEGACY_FIXTURES_TEST_APK}" ]]; then
    adb install -r "$LEGACY_FIXTURES_TEST_APK"
    run_offline_phase legacy-export -e class com.dampy.history.LegacyFixtureTest
    adb install -r "$tests"
  else
    run_offline_phase legacy-export
  fi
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
  adb shell -n rm -f "/sdcard/Download/$picker_name" "/sdcard/Pictures/$picker_name" >/dev/null 2>&1 || true
  adb shell -n "content delete --uri content://media/external/images/media --where \"_display_name='$picker_name'\"" >/dev/null 2>&1 || true
  for picker_remote in "/storage/emulated/0/Download/$picker_name" "/storage/emulated/0/Pictures/$picker_name"; do
    adb shell -n content call --uri content://media --method scan_file --arg "$picker_remote" >/dev/null 2>&1 || true
  done
  for ((i=0; i<10; i++)); do
    stale_rows="$(adb shell -n content query --uri content://media/external/images/media --projection _id:_display_name 2>/dev/null | tr -d '\r' || true)"
    if ! grep -q "$picker_name" <<< "$stale_rows"; then
      break
    fi
    sleep 1
  done
  if grep -q "$picker_name" <<< "${stale_rows:-}"; then
    echo "NOTICE: MediaStore still listed $picker_name after cleanup:" >&2
    printf '%s\n' "$stale_rows" >&2
  fi
  echo "PASS: Real onShowFileChooser picker cancellation, image selection, and autosave verified."

  echo "=== SEEDING 12 DISTINCT SYNTHETIC A+ JPEGs FOR REAL MULTI-SELECT PICKER QA ==="
  aplus_dir="$out/aplus-picker-fixtures"
  rm -rf "$aplus_dir"
  mkdir -p "$aplus_dir"
  aplus_manifest="$out/aplus-picker-manifest.tsv"
  python3 - "$aplus_dir" "$aplus_manifest" <<'PY'
import hashlib, os, struct, sys, time
from pathlib import Path

STD_Q_LUMA = [
    16,11,10,16,24,40,51,61, 12,12,14,19,26,58,60,55,
    14,13,16,24,40,57,69,56, 14,17,22,29,51,87,80,62,
    18,22,37,56,68,109,103,77, 24,35,55,64,81,104,113,92,
    49,64,78,87,103,121,120,101, 72,92,95,98,112,100,103,99,
]
STD_Q_CHROMA = [
    17,18,24,47,99,99,99,99, 18,21,26,66,99,99,99,99,
    24,26,56,99,99,99,99,99, 47,66,99,99,99,99,99,99,
    99,99,99,99,99,99,99,99, 99,99,99,99,99,99,99,99,
    99,99,99,99,99,99,99,99, 99,99,99,99,99,99,99,99,
]
DC_LUMA_BITS = [0,1,5,1,1,1,1,1,1,0,0,0,0,0,0,0]
DC_LUMA_VALS = list(range(12))
DC_CHROMA_BITS = [0,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0]
DC_CHROMA_VALS = list(range(12))
AC_LUMA_BITS = [0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,0x7d]
AC_LUMA_VALS = [
    0x01,0x02,0x03,0x00,0x04,0x11,0x05,0x12,0x21,0x31,0x41,0x06,0x13,0x51,0x61,0x07,
    0x22,0x71,0x14,0x32,0x81,0x91,0xa1,0x08,0x23,0x42,0xb1,0xc1,0x15,0x52,0xd1,0xf0,
    0x24,0x33,0x62,0x72,0x82,0x09,0x0a,0x16,0x17,0x18,0x19,0x1a,0x25,0x26,0x27,0x28,
    0x29,0x2a,0x34,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,
    0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,
    0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x83,0x84,0x85,0x86,0x87,0x88,0x89,
    0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,
    0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,
    0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe1,0xe2,
    0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf1,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,
    0xf9,0xfa,
]
AC_CHROMA_BITS = [0,2,1,2,4,4,3,4,7,5,4,4,0,1,2,0x77]
AC_CHROMA_VALS = [
    0x00,0x01,0x02,0x03,0x11,0x04,0x05,0x21,0x31,0x06,0x12,0x41,0x51,0x07,0x61,0x71,
    0x13,0x22,0x32,0x81,0x08,0x14,0x42,0x91,0xa1,0xb1,0xc1,0x09,0x23,0x33,0x52,0xf0,
    0x15,0x62,0x72,0xd1,0x0a,0x16,0x24,0x34,0xe1,0x25,0xf1,0x17,0x18,0x19,0x1a,0x26,
    0x27,0x28,0x29,0x2a,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,
    0x49,0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,
    0x69,0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x82,0x83,0x84,0x85,0x86,0x87,
    0x88,0x89,0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,
    0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,
    0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,
    0xe2,0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,
    0xf9,0xfa,
]

def build_huff(bits, vals):
    table, code, idx = {}, 0, 0
    for length, count in enumerate(bits, 1):
        for _ in range(count):
            table[vals[idx]] = (code, length)
            code += 1
            idx += 1
        code <<= 1
    return table

DC_LT, DC_CT = build_huff(DC_LUMA_BITS, DC_LUMA_VALS), build_huff(DC_CHROMA_BITS, DC_CHROMA_VALS)
AC_LT, AC_CT = build_huff(AC_LUMA_BITS, AC_LUMA_VALS), build_huff(AC_CHROMA_BITS, AC_CHROMA_VALS)

def encode_solid_block_jpeg(width, height, color_at_block):
    bit_buf = bytearray()
    acc = 0
    acc_len = 0
    def put(code, length):
        nonlocal acc, acc_len
        acc = (acc << length) | (code & ((1 << length) - 1))
        acc_len += length
        while acc_len >= 8:
            acc_len -= 8
            b = (acc >> acc_len) & 0xff
            bit_buf.append(b)
            if b == 0xff:
                bit_buf.append(0x00)
    def encode_dc(val, prev, dc_t, ac_t):
        diff = val - prev
        cat = abs(diff).bit_length()
        put(*dc_t[cat])
        if cat:
            put(diff if diff > 0 else diff + (1 << cat) - 1, cat)
        put(*ac_t[0x00])
        return val
    prev_y = prev_cb = prev_cr = 0
    for by in range(height // 8):
        for bx in range(width // 8):
            r, g, b = color_at_block(bx, by)
            y = 0.299 * r + 0.587 * g + 0.114 * b - 128.0
            cb = -0.168736 * r - 0.331264 * g + 0.5 * b
            cr = 0.5 * r - 0.418688 * g - 0.081312 * b
            prev_y = encode_dc(round(8.0 * y / STD_Q_LUMA[0]), prev_y, DC_LT, AC_LT)
            prev_cb = encode_dc(round(8.0 * cb / STD_Q_CHROMA[0]), prev_cb, DC_CT, AC_CT)
            prev_cr = encode_dc(round(8.0 * cr / STD_Q_CHROMA[0]), prev_cr, DC_CT, AC_CT)
    if acc_len:
        put((1 << (8 - acc_len)) - 1, 8 - acc_len)
    seg = lambda marker, payload: marker + struct.pack(">H", len(payload) + 2) + payload
    dht = lambda tc_th, bits, vals: seg(b"\xff\xc4", bytes([tc_th]) + bytes(bits) + bytes(vals))
    return b"".join([
        b"\xff\xd8",
        seg(b"\xff\xe0", b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"),
        seg(b"\xff\xdb", b"\x00" + bytes(STD_Q_LUMA)),
        seg(b"\xff\xdb", b"\x01" + bytes(STD_Q_CHROMA)),
        seg(b"\xff\xc0", struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x11\x00\x02\x11\x01\x03\x11\x01"),
        dht(0x00, DC_LUMA_BITS, DC_LUMA_VALS),
        dht(0x10, AC_LUMA_BITS, AC_LUMA_VALS),
        dht(0x01, DC_CHROMA_BITS, DC_CHROMA_VALS),
        dht(0x11, AC_CHROMA_BITS, AC_CHROMA_VALS),
        seg(b"\xff\xda", b"\x03\x01\x00\x02\x11\x03\x11\x00\x3f\x00"),
        bytes(bit_buf),
        b"\xff\xd9",
    ])

out_dir = Path(sys.argv[1])
manifest_path = Path(sys.argv[2])
palette = [
    (200, 50, 50), (220, 120, 30), (210, 190, 40), (60, 170, 70),
    (30, 160, 160), (40, 100, 210), (110, 60, 200), (190, 50, 160),
    (120, 70, 40), (60, 90, 120), (180, 110, 120), (50, 120, 80),
]
base_ts = int(time.time()) - 12 * 60
rows = []
seen = set()
for idx in range(1, 13):
    bg = palette[idx - 1]
    def color_at(bx, by, idx=idx, bg=bg):
        if by < 4 or by >= 41 or bx < 4 or bx >= 56:
            return (24, 30, 40)
        if 14 <= by <= 30 and 8 <= bx < 8 + idx * 4 and (bx - 8) % 4 < 2:
            return (245, 232, 196)
        if 34 <= by <= 37 and bx < 8 + ((idx * 3) % 44):
            return (255 - bg[0], 255 - bg[1], 255 - bg[2])
        return bg
    raw = encode_solid_block_jpeg(480, 360, color_at)
    assert raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9")
    name = f"dampy-aplus-{idx:02d}.jpg"
    p = out_dir / name
    p.write_bytes(raw)
    ts = base_ts + idx * 60
    os.utime(p, (ts, ts))
    h = hashlib.sha256(raw).hexdigest()
    assert h not in seen
    seen.add(h)
    rows.append(f"{name}\t{h}\t{len(raw)}\t{ts}")
manifest_path.write_text("\n".join(rows) + "\n")
print(f"Prepared 12 distinct pure-Python synthetic A+ JPEGs (480x360) in {out_dir}")
PY
  adb shell -n "rm -f /sdcard/Pictures/dampy-aplus-*.jpg" >/dev/null 2>&1 || true
  adb shell -n "content delete --uri content://media/external/images/media --where \"_display_name LIKE 'dampy-aplus-%.jpg'\"" >/dev/null 2>&1 || true
  aplus_names=""
  aplus_hashes=""
  while IFS=$'\t' read -r fname fhash fbytes fts <&3; do
    aplus_names="${aplus_names:+$aplus_names,}$fname"
    aplus_hashes="${aplus_hashes:+$aplus_hashes,}$fhash"
    remote="/storage/emulated/0/Pictures/$fname"
    adb push "$aplus_dir/$fname" "/sdcard/Pictures/$fname" >/dev/null
    adb shell -n "touch -d @$fts /sdcard/Pictures/$fname" >/dev/null 2>&1 || true
    adb shell -n content call --uri content://media --method scan_file --arg "$remote" >/dev/null 2>&1 || true
    adb shell -n am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$remote" >/dev/null 2>&1 || true
    indexed=0
    row_check=""
    for ((i=0; i<20; i++)); do
      row_check="$(adb shell -n content query --uri content://media/external/images/media --projection _id:_display_name:date_modified 2>&1 | tr -d '\r' || true)"
      if grep -q "$fname" <<< "$row_check"; then
        indexed=1
        break
      fi
      sleep 1
    done
    if (( indexed != 1 )); then
      echo "FAIL: MediaStore did not index $fname" >&2
      echo "Last MediaStore query output: $row_check" >&2
      adb shell -n ls -la /sdcard/Pictures >&2 || true
      exit 1
    fi
    echo "Seeded $fname ($fbytes bytes, ts=$fts, sha256=${fhash:0:12}...)"
  done 3< "$aplus_manifest"
  echo "MediaStore images (DESC by date_modified, _id):"
  media_all="$(adb shell -n "content query --uri content://media/external/images/media --projection _id:_display_name:date_modified:relative_path:width:height --sort \"date_modified DESC, _id DESC\"" 2>&1 | tr -d '\r' || true)"
  printf '%s\n' "$media_all"
  media_count="$(printf '%s\n' "$media_all" | grep -c 'dampy-aplus-' || true)"
  test "$media_count" -eq 12 || { echo "FAIL: Expected exactly 12 MediaStore A+ rows, got $media_count" >&2; exit 1; }
  adb shell -n am force-stop com.dampy.history
  run_offline_phase aplus-picker -e dampyAplusNames "$aplus_names" -e dampyAplusSha256s "$aplus_hashes"
  adb shell -n am force-stop com.dampy.history
  run_offline_phase aplus-picker-reopen -e dampyAplusSha256s "$aplus_hashes"
  reordered_remote="$(adb shell -n find /sdcard/Download /sdcard/Documents -type f -name "dampy-aplus-reordered-kdp-review.zip" 2>/dev/null | tr -d '\r' | head -n 1 || true)"
  test -n "$reordered_remote" || { echo "FAIL: DocumentsUI did not persist dampy-aplus-reordered-kdp-review.zip" >&2; adb shell -n ls -la /sdcard/Download /sdcard/Documents >&2 || true; capture_failure; exit 1; }
  adb pull "$reordered_remote" "$out/dampy-aplus-reordered-kdp-review.zip"
  python3 - "$out" <<'PY'
import hashlib, json, re, subprocess, sys, tempfile
from pathlib import Path
from zipfile import ZipFile

PALETTE = [
    (200, 50, 50), (220, 120, 30), (210, 190, 40), (60, 170, 70),
    (30, 160, 160), (40, 100, 210), (110, 60, 200), (190, 50, 160),
    (120, 70, 40), (60, 90, 120), (180, 110, 120), (50, 120, 80),
]

out = Path(sys.argv[1])
picker_log = (out / "aplus-picker-logcat.txt").read_text(errors="replace")
reopen_log = (out / "aplus-picker-reopen-logcat.txt").read_text(errors="replace")
m = re.search(r"APLUS_REORDER deliveredFixtureOrder=(\[[^\]]+\]) chosenFixtureOrder=(\[[^\]]+\])", picker_log)
assert m, f"Missing APLUS_REORDER log line in {out / 'aplus-picker-logcat.txt'}"
delivered_order = json.loads(m.group(1))
chosen_order = json.loads(m.group(2))
assert len(chosen_order) == 12 and set(chosen_order) == set(range(12)), f"Invalid chosen order: {chosen_order}"
assert chosen_order != delivered_order, f"Chosen order must differ from delivered order: {chosen_order}"
m_exp = re.search(r"APLUS_REORDER_EXPORTED chosenFixtureOrder=(\[[^\]]+\])", reopen_log)
assert m_exp, f"Missing APLUS_REORDER_EXPORTED log line in {out / 'aplus-picker-reopen-logcat.txt'}"
exported_order = json.loads(m_exp.group(1))
assert exported_order == chosen_order, f"Exported order {exported_order} != chosen order {chosen_order}"

bundle = out / "dampy-aplus-reordered-kdp-review.zip"
def decode_sample_rgb(jpg_bytes):
    try:
        from PIL import Image
        from io import BytesIO
        im = Image.open(BytesIO(jpg_bytes)).convert("RGB")
        # Sample clean background area away from dark border (4 blocks=32px) and bars (by 14..37 -> y 112..296).
        pts = [(64, 64), (240, 64), (416, 64), (64, 312), (416, 312)]
        return tuple(round(sum(im.getpixel(p)[c] for p in pts) / len(pts)) for c in range(3))
    except ImportError:
        with tempfile.TemporaryDirectory() as td:
            jp = Path(td) / "s.jpg"
            jp.write_bytes(jpg_bytes)
            jv = Path(td) / "SampleRgb.java"
            jv.write_text(
                "import javax.imageio.ImageIO;import java.awt.image.BufferedImage;import java.io.File;"
                "public class SampleRgb{public static void main(String[] a)throws Exception{"
                "BufferedImage im=ImageIO.read(new File(a[0]));"
                "int[][] pts={{64,64},{240,64},{416,64},{64,312},{416,312}};"
                "long r=0,g=0,b=0;for(int[] p:pts){int rgb=im.getRGB(p[0],p[1]);r+=(rgb>>16)&255;g+=(rgb>>8)&255;b+=rgb&255;}"
                "System.out.println((r/5)+\",\"+(g/5)+\",\"+(b/5));}}"
            )
            res = subprocess.check_output(["java", str(jv), str(jp)], text=True).strip()
            return tuple(int(x) for x in res.split(","))

def nearest_palette_index(rgb):
    return min(range(len(PALETTE)), key=lambda idx: sum((rgb[c] - PALETTE[idx][c]) ** 2 for c in range(3)))

with ZipFile(bundle) as z:
    assert z.testzip() is None, "CRC error in dampy-aplus-reordered-kdp-review.zip"
    assert len(z.namelist()) == len(set(z.namelist())), "Duplicate entries in reordered ZIP"
    manifest_name = "00_START_HERE/FILE_MANIFEST.json"
    manifest = json.loads(z.read(manifest_name))
    assert manifest["schema"] == "DAMPY_STORY_REVIEW_V1" and manifest["amazonSubmitted"] is False
    assert {x["path"] for x in manifest["entries"]} == set(z.namelist()) - {manifest_name}
    for entry in manifest["entries"]:
        raw = z.read(entry["path"])
        assert len(raw) == entry["bytes"] and hashlib.sha256(raw).hexdigest() == entry["sha256"], f"Hash mismatch: {entry['path']}"

    specs = json.loads(z.read("04_A_PLUS/Image_Specs_and_Alt_Text.json"))
    assert len(specs) == 12, f"Expected 12 A+ specs, got {len(specs)}"
    guide = z.read("04_A_PLUS/Module_Upload_Guide.txt").decode("utf-8")
    seen_imgs = set()
    pixel_order = []
    for i, spec in enumerate(specs):
        fx = chosen_order[i]
        expect_file = f"Module_{1 + i // 3}_Image_{i + 1}.jpg"
        assert spec["order"] == i + 1, f"Spec order mismatch at {i}: {spec}"
        assert spec["file"] == expect_file, f"Spec file mismatch at {i}: {spec}"
        assert spec["module"] == 1 + i // 3, f"Spec module mismatch at {i}: {spec}"
        assert spec["alt"] == f"Reordered A+ slot {i + 1} fixture {fx}", f"Spec alt mismatch at {i}: {spec}"
        assert f"#{i + 1} · Module {1 + i // 3} · " in guide, f"Missing #{i + 1} guide line"
        raw = z.read("04_A_PLUS/" + expect_file)
        assert len(raw) == spec["bytes"] and len(raw) < 2_000_000 and raw.startswith(b"\xff\xd8")
        rgb = decode_sample_rgb(raw)
        matched_fx = nearest_palette_index(rgb)
        dist = sum((rgb[c] - PALETTE[fx][c]) ** 2 for c in range(3)) ** 0.5
        assert matched_fx == fx and dist < 25.0, f"Slot {i+1} pixel mismatch: got rgb={rgb} (nearest={matched_fx}, dist={dist:.1f}), expected fx={fx} {PALETTE[fx]}"
        pixel_order.append(matched_fx)
        seen_imgs.add(hashlib.sha256(raw).digest())
    assert len(seen_imgs) == 12, "Duplicate exported A+ images in reordered ZIP"
    assert pixel_order == chosen_order, f"ZIP pixel order {pixel_order} != chosen {chosen_order}"
print(f"PASS: Exported ZIP dampy-aplus-reordered-kdp-review.zip verified 12/12 reordered A+ pixels match chosen order {chosen_order} (delivered was {delivered_order}).")
PY
  adb shell -n "rm -f /sdcard/Pictures/dampy-aplus-*.jpg" >/dev/null 2>&1 || true
  adb shell -n "content delete --uri content://media/external/images/media --where \"_display_name LIKE 'dampy-aplus-%.jpg'\"" >/dev/null 2>&1 || true
  echo "PASS: Real system picker selected 12 distinct A+ images, accessible Move up/down reordered them, and the chosen order survived cold restart and ZIP export."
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
adb shell am force-stop com.dampy.history
run_offline_phase hybrid-docx
hybrid_remote="$(adb shell -n find /sdcard/Download /sdcard/Documents -type f -name "dampy-hybrid-qa-kindle-create.zip" 2>/dev/null | tr -d '\r' | head -n 1 || true)"
test -n "$hybrid_remote" || { echo "FAIL: DocumentsUI did not persist dampy-hybrid-qa-kindle-create.zip" >&2; adb shell -n ls -la /sdcard/Download /sdcard/Documents >&2 || true; capture_failure; exit 1; }
adb pull "$hybrid_remote" "$out/dampy-hybrid-qa-kindle-create.zip"
python3 - "$out/dampy-hybrid-qa-kindle-create.zip" <<'PY'
import hashlib, json, sys, xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

p = Path(sys.argv[1])
with ZipFile(p) as z:
    assert z.testzip() is None, "CRC error in Android Hybrid DOCX kit ZIP"
    assert set(z.namelist()) == {
        "07_KINDLE_CREATE/Manuscript.docx",
        "07_KINDLE_CREATE/result.json",
        "07_KINDLE_CREATE/Desktop-return.html",
        "07_KINDLE_CREATE/Read-me.txt",
    }, f"Unexpected Hybrid kit members: {z.namelist()}"
    doc = z.read("07_KINDLE_CREATE/Manuscript.docx")
    res = json.loads(z.read("07_KINDLE_CREATE/result.json"))
    html = z.read("07_KINDLE_CREATE/Desktop-return.html").decode("utf-8")
assert res["version"] == 2 and res["kdpReady"] is False and res["outcome"] == "ok"
assert res["files"][0]["role"] == "other" and res["files"][0]["name"] == "Manuscript.docx"
assert res["files"][0]["bytes"] == len(doc) and res["files"][0]["sha256"] == hashlib.sha256(doc).hexdigest()
assert res["disclosure"]["aiGeneratedText"] == "yes" and res["sourceSHA256"]
assert "Content-Security-Policy" in html and res["sourceSHA256"] in html
with ZipFile(BytesIO(doc)) as docx:
    assert docx.testzip() is None, "CRC error in Android-exported Manuscript.docx"
    for part in ("[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/styles.xml", "word/document.xml"):
        ET.fromstring(docx.read(part))
    body = docx.read("word/document.xml").decode("utf-8")
    assert "Bells of the Invented Lake" in body
    assert "The first bell" in body and "The quiet winter" in body
    assert "বাংলা &amp; &lt;test&gt;" in body, "UTF-8/XML escaping missing in DOCX"
    assert "Chapter references" in body and "https://example.edu/made-up-study" in body
print(f"PASS: Android DocumentsUI Hybrid DOCX kit verified ({len(doc)} B DOCX, sha256={hashlib.sha256(doc).hexdigest()}).")
PY
adb shell pm clear com.dampy.history
run_offline_phase plate-persistence
adb shell am force-stop com.dampy.history
run_offline_phase plate-persistence-reopen
echo "PASS: Android offline 60-plate cold-restart persistence, cached zero-decode autosave, 201->200 cap, and overlapping 120+100 deterministic imports verified."
adb shell pm clear com.dampy.history
adb shell -n rm -f /sdcard/Download/dampy-workspace-backup-imp02.dampy.zip /sdcard/Documents/dampy-workspace-backup-imp02.dampy.zip /sdcard/Download/dampy-workspace-backup-imp02.dampyzip /sdcard/Documents/dampy-workspace-backup-imp02.dampyzip
run_offline_phase wrap-streaming-backup
adb shell am force-stop com.dampy.history
run_offline_phase wrap-streaming-backup-reopen
imp02_remote="$(adb shell -n find /sdcard/Download /sdcard/Documents -type f -name 'dampy-workspace-backup-imp02.dampy.zip' 2>/dev/null | tr -d '\r' | head -n 1 || true)"
test -n "$imp02_remote" || { echo "DocumentsUI did not persist dampy-workspace-backup-imp02.dampy.zip"; adb shell -n ls -la /sdcard/Download /sdcard/Documents >&2 || true; capture_failure; exit 1; }
adb pull "$imp02_remote" "$out/dampy-workspace-backup-imp02.dampy.zip"
python3 - "$out/dampy-workspace-backup-imp02.dampy.zip" <<'PY'
import hashlib, json, sys
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED

p = Path(sys.argv[1])
assert p.is_file() and p.stat().st_size > 0
with ZipFile(p) as z:
    assert z.testzip() is None, "CRC error in Android binary backup"
    names = z.namelist()
    assert len(names) == len(set(names)), "Duplicate entry in Android binary backup"
    for info in z.infolist():
        assert info.compress_type == ZIP_STORED, f"Expected STORE entry: {info.filename}"
    manifest = json.loads(z.read("00_MANIFEST.json"))
    assert manifest["schema"] == "DAMPY_BIN_BACKUP_V1" and manifest["version"] == 1
    assert {e["path"] for e in manifest["entries"]} == set(names) - {"00_MANIFEST.json"}
    for e in manifest["entries"]:
        raw = z.read(e["path"])
        h = hashlib.sha256(raw).hexdigest()
        assert len(raw) == e["bytes"] and h == e["sha256"], f"Digest mismatch: {e['path']}"
    pb = z.read("assets/wraps/paperback.pdf")
    hc = z.read("assets/wraps/hardcover.pdf")
    assert pb.startswith(b"%PDF-") and b"%%EOF" in pb[-2048:]
    assert hc.startswith(b"%PDF-") and b"%%EOF" in hc[-2048:]
    assert len([n for n in names if n.startswith("assets/plates/")]) == 20
    assert len([n for n in names if n.startswith("assets/aplus/")]) == 12
print(f"PASS: Android DocumentsUI DAMPY_BIN_BACKUP_V1 verified ({p.stat().st_size} B, {len(names)} STORE entries, PB/HC wraps + 20 plates + 12 A+ + cover).")
PY
adb shell pm clear com.dampy.history
adb logcat -c
timeout --foreground 480 adb shell am instrument -w -r -e class com.dampy.history.NativeSecurityAndMp4Test com.dampy.history.test/androidx.test.runner.AndroidJUnitRunner \
  | tr -d '\r' | tee "$out/security-mp4-instrumentation.txt"
if ! grep -Eq 'OK \(5 tests\)' "$out/security-mp4-instrumentation.txt"; then
  echo "=== FAILURE LOGCAT [NativeSecurityAndMp4Test] ==="
  adb logcat -d -s DampyWeb:V DampySecurity:V DampyMp4Encoder:V DampyNarration:V DampyQA:I AndroidRuntime:E libc:F || true
  exit 1
fi
adb logcat -d -s DampyWeb:V DampySecurity:V DampyMp4Encoder:V DampyNarration:V DampyQA:I AndroidRuntime:E libc:F > "$out/security-mp4-logcat.txt" || true
grep 'DampyQA' "$out/security-mp4-logcat.txt" || true
echo "PASS: Native Keystore/PIN/FLAG_SECURE + 1080x1920 15s H.264+AAC Shorts (visuals, captions, playback, cancel, low-RAM 720p fallback) verified on KVM."
adb shell pm clear com.dampy.history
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
