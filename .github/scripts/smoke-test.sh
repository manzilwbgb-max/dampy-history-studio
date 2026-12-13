#!/usr/bin/env bash
# Require a live process and a drawable local dashboard on each cold launch.
set -euo pipefail
APK="$1"
PKG=com.dampy.history
OUT=smoke-test
mkdir -p "$OUT"
adb install -r "$APK"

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
  for ((i=0; i<30; i++)); do
    adb logcat -d -s DampyWeb:I > "$app_log" 2>&1 || true
    if grep -q 'DAMPY_DASHBOARD_READY' "$app_log" && app_running; then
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
      grep -Fq DAMPY_UNCAUGHT_SCRIPT_ERROR "$full_log" ||
      awk -v pkg="$PKG" '$0 ~ /FATAL EXCEPTION/ { left=10 } left > 0 { if (index($0,"Process: "pkg",")>0) found=1; left-- } END {exit !found}' "$full_log"; then
    echo "FAIL: $label did not show a stable DAMPY dashboard. See emulator artifacts."
    return 1
  fi
  echo "PASS: $label showed the DAMPY dashboard."
}

status=0
check_launch 01-home || status=1
check_launch 02-reopen || status=1
exit "$status"
