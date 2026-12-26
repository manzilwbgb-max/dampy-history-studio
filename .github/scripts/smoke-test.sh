#!/usr/bin/env bash
# Require a live process and a drawable local dashboard on each cold launch.
set -euo pipefail
APK="$1"
PKG=com.dampy.history
OUT="${SMOKE_OUT_DIR:-smoke-test}"
mkdir -p "$OUT"
# Fail on existing installations by default so stale drafts cannot mask clean-install regressions.
if [[ "${UPGRADE_MODE:-0}" == "1" ]]; then
  adb install -r "$APK"
else
  adb install "$APK"
fi

app_running() {
  local p
  p=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r' || true)
  if [[ "$p" =~ ^[0-9]+([[:space:]][0-9]+)*$ ]]; then return 0; fi
  adb shell ps -A 2>/dev/null | tr -d '\r' | awk -v pkg="$PKG" '$NF == pkg {found=1} END {exit !found}'
}

check_launch() {
  local label="$1" ready=1 i app_log="$OUT/$1-app.txt" full_log="$OUT/$1-logcat.txt"
  adb shell am force-stop "$PKG"
  adb logcat -c
  adb shell am start -W -n "$PKG/.MainActivity" > "$OUT/$label-start.txt" 2>&1 || true
  cat "$OUT/$label-start.txt"
  # The real launcher now starts in the native library. Exercise its Studio button.
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$app_log" 2>&1 || true
    if grep -q DAMPY_LIBRARY_READY "$app_log" && app_running; then break; fi
    sleep 1
  done
  if ! grep -q DAMPY_LIBRARY_READY "$app_log"; then echo "Library unavailable"; return 1; fi
  adb exec-out screencap -p > "$OUT/$label-library.png"
  adb shell uiautomator dump "/sdcard/dampy-library.xml" >/dev/null
  adb pull "/sdcard/dampy-library.xml" "$OUT/$label-library.xml" >/dev/null
  local point
  point=$(python3 - "$OUT/$label-library.xml" <<'PYTHON'
import re, sys, xml.etree.ElementTree as ET
button = ET.parse(sys.argv[1]).find(".//node[@text='Studio']")
assert button is not None and button.get("clickable")=="true"
x1,y1,x2,y2=map(int,re.findall(r"\d+",button.get("bounds")))
print((x1+x2)//2,(y1+y2)//2)
PYTHON
  ) || return 1
  adb shell input tap $point
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$app_log" 2>&1 || true
    if grep -q 'DAMPY_EDITOR_READY' "$app_log" && app_running; then
      ready=0
      break
    fi
    sleep 2
  done
  sleep 2
  adb exec-out screencap -p > "$OUT/$label.png" || true
  adb logcat -d > "$full_log" 2>&1 || true
  adb shell dumpsys activity activities > "$OUT/$label-activities.txt" 2>&1 || true
  adb shell uiautomator dump "/sdcard/dampy-$label.xml" > /dev/null 2>&1 || true
  adb pull "/sdcard/dampy-$label.xml" "$OUT/$label-ui.xml" > /dev/null 2>&1 || true
  if ! grep -Fxq 'Status: ok' <(tr -d '\r' < "$OUT/$label-start.txt") ||
      (( ready != 0 )) || ! app_running ||
      grep -Eq "DAMPY_UNCAUGHT_SCRIPT_ERROR|DAMPY_RENDERER_GONE" "$full_log" ||
      awk -v pkg="$PKG" '$0 ~ /FATAL EXCEPTION/ { left=10 } left > 0 { if (index($0,"Process: "pkg",")>0) found=1; left-- } END {exit !found}' "$full_log"; then
    echo "FAIL: $label did not show a stable DAMPY editor. See emulator artifacts."
    return 1
  fi
  echo "PASS: $label showed the DAMPY editor."
}

status=0
check_launch 01-home || status=1
check_launch 02-reopen || status=1
exit "$status"
